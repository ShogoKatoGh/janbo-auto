import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import { GameDate } from './GameDate.js';
import { RuleAdjustmentSpec } from './RuleAdjustmentSpec.js';
import { ScoringRuleSpec } from './ScoringRuleSpec.js';
import {
  type CreateParticipantResolution,
  SessionParticipantInputList,
} from './SessionParticipantInputList.js';

const ALLOWED_GAME_FORMATS = new Set<'FOUR_PLAYER'>(['FOUR_PLAYER']);
const ALLOWED_INPUT_MODES = new Set<'raw' | 'point'>(['raw', 'point']);
const ALLOWED_FEE_SPLIT_TYPES = new Set<'equal' | 'games' | 'last' | 'top' | 'manual'>([
  'equal',
  'games',
  'last',
  'top',
  'manual',
]);

/**
 * POST /api/v1/sessions の新規対局作成入力を検証・保持し、適用ルール解決および D1 登録 SQL 生成を担うコマンド結果クラス。
 */
export class SessionCreateCommand {
  readonly mutationId: string;
  readonly gameSessionId: string;
  readonly gameDate: string;
  readonly gameFormatType: 'FOUR_PLAYER';
  readonly memoText: string;
  readonly inputModeType: 'raw' | 'point';
  readonly scoringRuleId: string | null;
  readonly inlineBaseRule: ScoringRuleSpec | null;
  readonly ruleAdjustment: RuleAdjustmentSpec | null;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly tableFeeSplitType: 'equal' | 'games' | 'last' | 'top' | 'manual';
  readonly participants: SessionParticipantInputList;

  /**
   * リクエストボディから新規対局作成の全入力制約を検証して生成する。
   *
   * @param body 入力 JsonRequestBody
   */
  constructor(body: JsonRequestBody) {
    this.mutationId = body.requireString('mutationId');
    this.gameSessionId = body.optionalString('gameSessionId') ?? crypto.randomUUID();
    this.gameDate = new GameDate(body.requireString('gameDate')).toString();
    this.gameFormatType = body.hasDefined('gameFormatType')
      ? body.requireAllowedString(
          'gameFormatType',
          ALLOWED_GAME_FORMATS,
          'UNSUPPORTED_GAME_FORMAT',
          '対局形式種別は FOUR_PLAYER のみ指定可能です。',
        )
      : 'FOUR_PLAYER';
    this.memoText = body.optionalTextAllowEmpty('memoText');
    this.inputModeType = body.requireAllowedString(
      'inputModeType',
      ALLOWED_INPUT_MODES,
      'INVALID_INPUT_MODE',
      '入力方式は raw または point を指定してください。',
    );
    this.pointRateAmount = body.requireInteger('pointRateAmount', 0);
    this.chipRateAmount = body.requireInteger('chipRateAmount', 0);
    this.participants = new SessionParticipantInputList(body, false);
    this.tableFeeSplitType = body.hasDefined('tableFeeSplitType')
      ? body.requireAllowedString(
          'tableFeeSplitType',
          ALLOWED_FEE_SPLIT_TYPES,
          'INVALID_FEE_SPLIT_MODE',
          '場代割り勘方式が不正です。',
        )
      : this.participants.count() === 4
        ? 'equal'
        : 'games';

    if (this.inputModeType === 'raw') {
      const scoringRuleId = body.optionalString('scoringRuleId');
      const baseRuleBody = body.optionalObject('baseRule');
      const inlineBaseRule =
        baseRuleBody === null
          ? null
          : new ScoringRuleSpec(baseRuleBody, {
              overrideRuleId: scoringRuleId ?? '__inline__',
              defaultIsPreset: false,
              displayOrder: 0,
            });
      if (scoringRuleId === null && inlineBaseRule === null) {
        throw new ApiError(
          400,
          'INVALID_RULES',
          '素点入力対局では計算ルール ID または baseRule を指定してください。',
        );
      }
      const adjBody = body.optionalObject('ruleAdjustment');
      this.scoringRuleId = scoringRuleId;
      this.inlineBaseRule = inlineBaseRule;
      this.ruleAdjustment = adjBody === null ? null : new RuleAdjustmentSpec(adjBody);
      return;
    }

    if (body.hasNonNull('scoringRuleId') || body.hasNonNull('baseRule')) {
      throw new ApiError(
        400,
        'INVALID_RULES',
        'ポイント入力対局に計算ルール ID または baseRule は指定できません。',
      );
    }
    if (body.hasNonNull('ruleAdjustment')) {
      throw new ApiError(
        400,
        'INVALID_RULE_ADJUSTMENT',
        'ポイント入力対局に対局別ルール調整は指定できません。',
      );
    }
    this.scoringRuleId = null;
    this.inlineBaseRule = null;
    this.ruleAdjustment = null;
  }

  /**
   * 本人所有の M_SCORING_RULE からの参照取得が必要かを判定する。
   *
   * @returns M_SCORING_RULE 参照が必要な場合 true
   */
  needsOwnedRuleLookup(): boolean {
    return (
      this.inputModeType === 'raw' &&
      this.inlineBaseRule === null &&
      this.scoringRuleId !== null
    );
  }

  /**
   * 凍結保存する実効計算ルール（ruleAdjustment 適用済み）を確定して返す。point 時は null を返す。
   *
   * @param ownedRuleSpec 本人所有の M_SCORING_RULE から取得した計算ルール仕様（不要または不在時は null）
   * @returns 凍結適用ルール仕様または null
   */
  resolveAppliedRule(ownedRuleSpec: ScoringRuleSpec | null): ScoringRuleSpec | null {
    if (this.inputModeType === 'point') {
      return null;
    }
    const baseSpec = this.inlineBaseRule ?? ownedRuleSpec;
    if (baseSpec === null) {
      throw new ApiError(
        400,
        'RULE_NOT_FOUND',
        `指定された計算ルールが台帳に存在しません: ${this.scoringRuleId ?? ''}`,
      );
    }
    if (this.ruleAdjustment !== null) {
      return baseSpec.applyAdjustment(this.ruleAdjustment);
    }
    return baseSpec;
  }

  /**
   * T_GAME_SESSION および T_GAME_PARTICIPANT の D1 原子的登録 SQL 群を生成する。
   *
   * @param createdUserId 作成ユーザー ID
   * @param resolution 検証・解決済み参加者一覧および共有範囲区分
   * @param appliedRule 凍結適用計算ルール仕様（point 時は null）
   * @param nowIso 登録基準 UTC 日時文字列
   * @returns SQL ステートメント一覧
   */
  buildInsertStatements(
    createdUserId: string,
    resolution: CreateParticipantResolution,
    appliedRule: ScoringRuleSpec | null,
    nowIso: string,
  ): readonly SqlStatementInput[] {
    const statements: SqlStatementInput[] = [
      {
        sql: `INSERT INTO T_GAME_SESSION (
                GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME,
                INPUT_MODE_TYPE, SCORING_RULE_ID,
                APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT,
                APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH,
                APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE,
                APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG,
                APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE,
                POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT,
                SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID,
                DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, NULL, NULL, 1, ?, ?)`,
        bindings: [
          this.gameSessionId,
          this.gameDate,
          this.gameFormatType,
          this.inputModeType,
          this.scoringRuleId,
          appliedRule === null ? null : appliedRule.ruleName,
          appliedRule === null ? null : appliedRule.startScoreAmount,
          appliedRule === null ? null : appliedRule.returnScoreAmount,
          appliedRule === null ? null : appliedRule.uma1stTenth,
          appliedRule === null ? null : appliedRule.uma2ndTenth,
          appliedRule === null ? null : appliedRule.uma3rdTenth,
          appliedRule === null ? null : appliedRule.uma4thTenth,
          appliedRule === null ? null : appliedRule.roundingUnitAmount,
          appliedRule === null ? null : appliedRule.roundingMethodType,
          appliedRule === null ? null : appliedRule.tieRuleType,
          appliedRule === null ? null : appliedRule.tobiEnabled ? 1 : 0,
          appliedRule === null ? null : appliedRule.tobiBonusTenth,
          appliedRule === null ? null : appliedRule.hakoshita ? 1 : 0,
          appliedRule === null ? null : appliedRule.yakitoriEnabled ? 1 : 0,
          appliedRule === null ? null : appliedRule.yakitoriPenaltyTenth,
          appliedRule === null ? null : appliedRule.yakitoriModeType,
          this.pointRateAmount,
          this.chipRateAmount,
          this.tableFeeSplitType,
          this.memoText,
          resolution.shareScopeType,
          createdUserId,
          nowIso,
          nowIso,
        ],
      },
    ];

    for (let i = 0; i < resolution.participants.length; i += 1) {
      const p = resolution.participants[i]!;
      statements.push({
        sql: `INSERT INTO T_GAME_PARTICIPANT (
                GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE,
                USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID,
                PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT,
                TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`,
        bindings: [
          this.gameSessionId,
          p.slotNo,
          p.participantType,
          p.userId,
          p.ownerUserId,
          p.guestPlayerId,
          p.displayName,
          nowIso,
          nowIso,
        ],
      });
    }

    return statements;
  }
}
