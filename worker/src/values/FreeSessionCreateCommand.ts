import { FreeSession as DomainFreeSession } from '../../../src/domain/FreeSession.js';
import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import { FreeRuleSpec } from './FreeRuleSpec.js';
import { GameDate } from './GameDate.js';

/**
 * POST /api/v1/free-sessions の新規フリー対局作成入力を検証・保持し、ルール凍結および D1 登録 SQL 生成を担うコマンド結果クラス。
 */
export class FreeSessionCreateCommand {
  readonly mutationId: string;
  readonly freeSessionId: string;
  readonly gameDate: string;
  readonly freeRuleId: string;
  readonly inlineBaseRule: FreeRuleSpec | null;
  readonly pointRateOverride: number | null;
  readonly chipRateOverride: number | null;
  readonly gameFeeOverride: number | null;
  readonly topPrizeFeeOverride: number | null;
  readonly memoText: string;

  /**
   * リクエストボディから新規フリー対局作成の全入力制約を検証して生成する。
   *
   * @param body 入力 JsonRequestBody
   */
  constructor(body: JsonRequestBody) {
    this.mutationId = body.requireString('mutationId');
    this.freeSessionId = body.optionalString('freeSessionId') ?? crypto.randomUUID();
    this.gameDate = new GameDate(body.requireString('gameDate')).toString();
    this.freeRuleId = body.requireString('freeRuleId');

    const baseRuleBody = body.optionalObject('baseRule');
    this.inlineBaseRule =
      baseRuleBody === null
        ? null
        : new FreeRuleSpec(baseRuleBody, {
            inputSource: 'api',
            overrideRuleId: this.freeRuleId,
            defaultIsPreset: false,
            displayOrder: 0,
          });

    this.pointRateOverride = body.hasDefined('pointRateAmount')
      ? body.requireInteger('pointRateAmount', 0)
      : null;
    this.chipRateOverride = body.hasDefined('chipRateAmount')
      ? body.requireInteger('chipRateAmount', 0)
      : null;
    this.gameFeeOverride = body.hasDefined('gameFeeAmount')
      ? body.requireInteger('gameFeeAmount', 0)
      : null;
    this.topPrizeFeeOverride = body.hasDefined('topPrizeFeeAmount')
      ? body.requireInteger('topPrizeFeeAmount', 0)
      : null;
    this.memoText = body.optionalTextAllowEmpty('memoText');
  }

  /**
   * 本人所有の M_FREE_RULE からの参照取得が必要かを判定する。
   *
   * @returns M_FREE_RULE 参照が必要な場合 true
   */
  needsOwnedRuleLookup(): boolean {
    return this.inlineBaseRule === null;
  }

  /**
   * 凍結保存する適用ルール仕様を確定し、共有ドメイン層（FreeSession）で生成整合性を検証して返す。
   *
   * @param ownedRuleSpec 本人所有の M_FREE_RULE から取得した仕様（不要または不在時は null）
   * @returns 凍結適用ルール仕様
   */
  resolveFrozenRule(ownedRuleSpec: FreeRuleSpec | null): FreeRuleSpec {
    const baseSpec = this.inlineBaseRule ?? ownedRuleSpec;
    if (baseSpec === null) {
      throw new ApiError(
        400,
        'FREE_RULE_NOT_FOUND',
        `指定されたフリー計算ルールが台帳に存在しません: ${this.freeRuleId}`,
      );
    }

    const frozenSpec = new FreeRuleSpec({
      freeRuleId: this.freeRuleId,
      ruleName: baseSpec.ruleName,
      tablePlayerCount: baseSpec.tablePlayerCount,
      isPreset: baseSpec.isPreset,
      pointRateAmount: this.pointRateOverride ?? baseSpec.pointRateAmount,
      chipRateAmount: this.chipRateOverride ?? baseSpec.chipRateAmount,
      gameFeeAmount: this.gameFeeOverride ?? baseSpec.gameFeeAmount,
      topPrizeFeeAmount: this.topPrizeFeeOverride ?? baseSpec.topPrizeFeeAmount,
      displayOrder: baseSpec.displayOrder,
      lockVersion: baseSpec.lockVersion,
    });

    try {
      new DomainFreeSession({
        id: this.freeSessionId,
        date: this.gameDate,
        freeRuleId: this.freeRuleId,
        appliedRuleName: frozenSpec.ruleName,
        tablePlayerCount: frozenSpec.tablePlayerCount,
        rate: frozenSpec.pointRateAmount,
        chipPrice: frozenSpec.chipRateAmount,
        gameFee: frozenSpec.gameFeeAmount,
        topPrizeFee: frozenSpec.topPrizeFeeAmount,
        chipDelta: 0,
        manualTotalFee: null,
        memo: this.memoText,
        games: [],
      });
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : 'フリー対局の作成入力が不正です。';
      throw new ApiError(400, 'DOMAIN_VALIDATION_ERROR', detail);
    }

    return frozenSpec;
  }

  /**
   * T_FREE_SESSION 登録用の D1 SQL ステートメントを生成して返す。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param frozenRule 凍結適用ルール仕様
   * @param nowIso 登録基準 UTC 日時文字列
   * @returns INSERT ステートメント
   */
  toInsertStatement(
    ownerUserId: string,
    frozenRule: FreeRuleSpec,
    nowIso: string,
  ): SqlStatementInput {
    return {
      sql: `INSERT INTO T_FREE_SESSION (
              FREE_SESSION_ID, OWNER_USER_ID, GAME_DATE, FREE_RULE_ID,
              APPLIED_RULE_NAME, APPLIED_TABLE_PLAYER_COUNT,
              POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT,
              CHIP_DELTA_COUNT, MANUAL_TOTAL_FEE_AMOUNT, MEMO_TEXT,
              SESSION_STATUS, DELETED_DATETIME, LOCK_VERSION,
              SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, 'ACTIVE', NULL, 1, ?, ?)`,
      bindings: [
        this.freeSessionId,
        ownerUserId,
        this.gameDate,
        this.freeRuleId,
        frozenRule.ruleName,
        frozenRule.tablePlayerCount,
        frozenRule.pointRateAmount,
        frozenRule.chipRateAmount,
        frozenRule.gameFeeAmount,
        frozenRule.topPrizeFeeAmount,
        this.memoText,
        nowIso,
        nowIso,
      ],
    };
  }
}
