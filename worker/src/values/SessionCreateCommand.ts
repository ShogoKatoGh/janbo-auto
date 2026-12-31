import type { GameFormat, GameFormatCode } from '../../../src/domain/GameFormat.js';
import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import { GameDate } from './GameDate.js';
import type { ScoringRuleSpec } from './ScoringRuleSpec.js';
import {
  type CreateParticipantResolution,
  SessionParticipantInputList,
} from './SessionParticipantInputList.js';
import { SessionRuleSelection } from './SessionRuleSelection.js';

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
  readonly gameFormat: GameFormat;
  readonly gameFormatType: GameFormatCode;
  readonly memoText: string;
  readonly inputModeType: 'raw' | 'point';
  readonly scoringRuleId: string | null;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly tableFeeSplitType: 'equal' | 'games' | 'last' | 'top' | 'manual';
  readonly participants: SessionParticipantInputList;
  private readonly ruleSelection: SessionRuleSelection;

  /**
   * リクエストボディから新規対局作成の全入力制約（gameFormatType 必須・baseRule.gameFormatType 必須）を検証して生成する。
   *
   * @param body 入力 JsonRequestBody
   */
  constructor(body: JsonRequestBody) {
    this.mutationId = body.requireString('mutationId');
    this.gameSessionId = body.optionalString('gameSessionId') ?? crypto.randomUUID();
    this.gameDate = new GameDate(body.requireString('gameDate')).toString();
    this.gameFormat = body.requireGameFormat('gameFormatType');
    this.gameFormatType = this.gameFormat.code();
    this.memoText = body.optionalTextAllowEmpty('memoText');
    this.inputModeType = body.requireAllowedString(
      'inputModeType',
      ALLOWED_INPUT_MODES,
      'INVALID_INPUT_MODE',
      '入力方式は raw または point を指定してください。',
    );
    this.pointRateAmount = body.requireInteger('pointRateAmount', 0);
    this.chipRateAmount = body.requireInteger('chipRateAmount', 0);
    this.participants = new SessionParticipantInputList(body, false, this.gameFormat);
    this.tableFeeSplitType = body.hasDefined('tableFeeSplitType')
      ? body.requireAllowedString(
          'tableFeeSplitType',
          ALLOWED_FEE_SPLIT_TYPES,
          'INVALID_FEE_SPLIT_MODE',
          '場代割り勘方式が不正です。',
        )
      : this.gameFormat.defaultFeeSplitMode(this.participants.count());
    this.ruleSelection = new SessionRuleSelection(body, this.inputModeType, false);
    this.scoringRuleId = this.ruleSelection.scoringRuleId;
  }

  /**
   * 本人所有の M_SCORING_RULE からの参照取得が必要かを判定する。
   *
   * @returns M_SCORING_RULE 参照が必要な場合 true
   */
  needsOwnedRuleLookup(): boolean {
    return this.ruleSelection.needsOwnedRuleLookup();
  }

  /**
   * 凍結保存する実効計算ルール（ruleAdjustment 適用済み・形式一致検証済み）を確定して返す。point 時は null を返す。
   *
   * @param ownedRuleSpec 本人所有の M_SCORING_RULE から取得した計算ルール仕様（不要または不在時は null）
   * @returns 凍結適用ルール仕様または null
   */
  resolveAppliedRule(ownedRuleSpec: ScoringRuleSpec | null): ScoringRuleSpec | null {
    return this.ruleSelection.resolveAppliedRule(this.gameFormat, ownedRuleSpec).appliedRuleSpec;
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
