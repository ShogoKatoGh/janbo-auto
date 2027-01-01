import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { FreeGameItem, FreeSessionSnapshot } from './FreeSessionSnapshot.js';

const ACTIVE_FREE_SESSION_LOCK_GUARD = `EXISTS (
  SELECT 1
    FROM T_FREE_SESSION guard_fs
   WHERE guard_fs.FREE_SESSION_ID = ?
     AND guard_fs.SESSION_STATUS = 'ACTIVE'
     AND guard_fs.LOCK_VERSION = ?
)`;

/**
 * フリー対局更新コマンド1件分の検証・共有ドメイン検証および D1 原子的バッチ SQL 群（全ステートメントに ACTIVE かつ LOCK_VERSION 前提ガード付与）を構築する結果クラス。
 */
export class FreeSessionMutationPlan {
  private readonly freeSessionId: string;
  private readonly expectedLockVersion: number;
  private readonly nowIso: string;
  private readonly sqlStatements: SqlStatementInput[];

  /**
   * 対象フリー対局 ID・期待楽観ロックバージョン・監査日時を保持する更新計画を生成する。
   *
   * @param freeSessionId 対象フリー対局セッション ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param nowIso 更新基準 UTC 日時文字列
   */
  constructor(freeSessionId: string, expectedLockVersion: number, nowIso: string) {
    this.freeSessionId = freeSessionId;
    this.expectedLockVersion = expectedLockVersion;
    this.nowIso = nowIso;
    this.sqlStatements = [];
  }

  /**
   * UPDATE_SETTINGS 用の T_FREE_SESSION 設定列更新＋LOCK_VERSION インクリメント SQL を最終ステートメントとして追記する。
   *
   * @param settings 更新後のフリー対局設定値群
   */
  appendSettingsHeaderUpdate(settings: {
    readonly gameDate: string;
    readonly freeRuleId: string;
    readonly appliedRuleName: string;
    readonly appliedTablePlayerCount: 3 | 4;
    readonly pointRateAmount: number;
    readonly chipRateAmount: number;
    readonly gameFeeAmount: number;
    readonly topPrizeFeeAmount: number;
    readonly memoText: string;
  }): void {
    this.sqlStatements.push({
      sql: `UPDATE T_FREE_SESSION
               SET GAME_DATE = ?,
                   FREE_RULE_ID = ?,
                   APPLIED_RULE_NAME = ?,
                   APPLIED_TABLE_PLAYER_COUNT = ?,
                   POINT_RATE_AMOUNT = ?,
                   CHIP_RATE_AMOUNT = ?,
                   GAME_FEE_AMOUNT = ?,
                   TOP_PRIZE_FEE_AMOUNT = ?,
                   MEMO_TEXT = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE FREE_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [
        settings.gameDate,
        settings.freeRuleId,
        settings.appliedRuleName,
        settings.appliedTablePlayerCount,
        settings.pointRateAmount,
        settings.chipRateAmount,
        settings.gameFeeAmount,
        settings.topPrizeFeeAmount,
        settings.memoText,
        this.nowIso,
        this.freeSessionId,
        this.expectedLockVersion,
      ],
    });
  }

  /**
   * UPDATE_RATES（換算単価・チップ単価更新）の更新計画を構築する。
   *
   * @param current 更新前のフリー対局スナップショット
   * @param payload コマンドペイロード
   */
  planUpdateRates(current: FreeSessionSnapshot, payload: JsonRequestBody): void {
    const hasPointRate = payload.hasDefined('pointRateAmount');
    const hasChipRate = payload.hasDefined('chipRateAmount');
    if (!hasPointRate && !hasChipRate) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        'pointRateAmount または chipRateAmount のいずれかを指定してください。',
      );
    }
    const nextPointRate = hasPointRate
      ? payload.requireInteger('pointRateAmount', 0)
      : current.pointRateAmount;
    const nextChipRate = hasChipRate
      ? payload.requireInteger('chipRateAmount', 0)
      : current.chipRateAmount;

    current.validateWithDomain({
      pointRateAmount: nextPointRate,
      chipRateAmount: nextChipRate,
    });

    this.sqlStatements.push({
      sql: `UPDATE T_FREE_SESSION
               SET POINT_RATE_AMOUNT = ?,
                   CHIP_RATE_AMOUNT = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE FREE_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [
        nextPointRate,
        nextChipRate,
        this.nowIso,
        this.freeSessionId,
        this.expectedLockVersion,
      ],
    });
  }

  /**
   * UPDATE_CHIPS（セッション合計チップ増減枚数更新）の更新計画を構築する。
   *
   * @param current 更新前のフリー対局スナップショット
   * @param payload コマンドペイロード
   */
  planUpdateChips(current: FreeSessionSnapshot, payload: JsonRequestBody): void {
    const rawCount = payload.requireInteger('chipDeltaCount');
    const normalizedCount = Object.is(rawCount, -0) ? 0 : rawCount;

    current.validateWithDomain({
      chipDeltaCount: normalizedCount,
    });

    this.sqlStatements.push({
      sql: `UPDATE T_FREE_SESSION
               SET CHIP_DELTA_COUNT = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE FREE_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [
        normalizedCount,
        this.nowIso,
        this.freeSessionId,
        this.expectedLockVersion,
      ],
    });
  }

  /**
   * UPDATE_MANUAL_TOTAL_FEE（ゲーム代合計の手動上書き設定または null 解除）の更新計画を構築する。
   *
   * @param current 更新前のフリー対局スナップショット
   * @param payload コマンドペイロード
   */
  planUpdateManualTotalFee(current: FreeSessionSnapshot, payload: JsonRequestBody): void {
    if (!payload.hasDefined('manualTotalFeeAmount')) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        '項目 manualTotalFeeAmount は 0 以上の整数または null で指定してください。',
        { field: 'manualTotalFeeAmount' },
      );
    }
    const nextManualFee = payload.hasNonNull('manualTotalFeeAmount')
      ? payload.requireInteger('manualTotalFeeAmount', 0)
      : null;

    current.validateWithDomain({
      manualTotalFeeAmount: nextManualFee,
    });

    this.sqlStatements.push({
      sql: `UPDATE T_FREE_SESSION
               SET MANUAL_TOTAL_FEE_AMOUNT = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE FREE_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [
        nextManualFee,
        this.nowIso,
        this.freeSessionId,
        this.expectedLockVersion,
      ],
    });
  }

  /**
   * ADD_FREE_GAME（フリー半荘追加・着順および 0.1pt スコア検証）の更新計画を構築する。
   *
   * @param current 更新前のフリー対局スナップショット
   * @param payload コマンドペイロード
   */
  planAddFreeGame(current: FreeSessionSnapshot, payload: JsonRequestBody): void {
    const freeGameId = payload.optionalString('freeGameId') ?? crypto.randomUUID();
    if (current.findGameById(freeGameId) !== null) {
      throw new ApiError(
        409,
        'FREE_GAME_ID_ALREADY_EXISTS',
        `同じ ID のフリー半荘が既に登録されています: ${freeGameId}`,
      );
    }
    const finishRankNo = payload.requireInteger('finishRankNo', 1);
    if (finishRankNo > current.appliedTablePlayerCount) {
      throw new ApiError(
        400,
        'INVALID_FINISH_RANK',
        `${current.appliedTablePlayerCount}人フリーの着順は 1〜${current.appliedTablePlayerCount} の整数で指定してください。`,
        { field: 'finishRankNo' },
      );
    }
    const rawPointTenth = payload.requireInteger('directPointTenth');
    const directPointTenth = Object.is(rawPointTenth, -0) ? 0 : rawPointTenth;
    const nextHalfGameNo = current.games.length + 1;

    const nextGames: FreeGameItem[] = [
      ...current.games,
      {
        halfGameNo: nextHalfGameNo,
        freeGameId,
        finishRankNo,
        directPointTenth,
        lockVersion: 1,
      },
    ];
    current.validateWithDomain({ games: nextGames });

    this.sqlStatements.push({
      sql: `INSERT INTO T_FREE_GAME (
              FREE_SESSION_ID, HALF_GAME_NO, FREE_GAME_ID,
              FINISH_RANK_NO, DIRECT_POINT_TENTH, LOCK_VERSION,
              SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
            )
            SELECT ?, ?, ?, ?, ?, 1, ?, ?
             WHERE ${ACTIVE_FREE_SESSION_LOCK_GUARD}`,
      bindings: [
        this.freeSessionId,
        nextHalfGameNo,
        freeGameId,
        finishRankNo,
        directPointTenth,
        this.nowIso,
        this.nowIso,
        this.freeSessionId,
        this.expectedLockVersion,
      ],
    });
    this.appendSessionVersionBump();
  }

  /**
   * UPDATE_FREE_GAME（既存フリー半荘の着順・スコア編集）の更新計画を構築する。
   *
   * @param current 更新前のフリー対局スナップショット
   * @param payload コマンドペイロード
   */
  planUpdateFreeGame(current: FreeSessionSnapshot, payload: JsonRequestBody): void {
    const freeGameId = payload.requireString('freeGameId');
    const target = current.findGameById(freeGameId);
    if (target === null) {
      throw new ApiError(404, 'FREE_GAME_NOT_FOUND', '指定されたフリー半荘が見つかりません。');
    }

    const finishRankNo = payload.requireInteger('finishRankNo', 1);
    if (finishRankNo > current.appliedTablePlayerCount) {
      throw new ApiError(
        400,
        'INVALID_FINISH_RANK',
        `${current.appliedTablePlayerCount}人フリーの着順は 1〜${current.appliedTablePlayerCount} の整数で指定してください。`,
        { field: 'finishRankNo' },
      );
    }
    const rawPointTenth = payload.requireInteger('directPointTenth');
    const directPointTenth = Object.is(rawPointTenth, -0) ? 0 : rawPointTenth;

    const nextGames: FreeGameItem[] = [];
    for (let i = 0; i < current.games.length; i += 1) {
      const g = current.games[i]!;
      nextGames.push(
        g.freeGameId === target.freeGameId
          ? {
              halfGameNo: target.halfGameNo,
              freeGameId: target.freeGameId,
              finishRankNo,
              directPointTenth,
              lockVersion: target.lockVersion + 1,
            }
          : g,
      );
    }
    current.validateWithDomain({ games: nextGames });

    this.sqlStatements.push({
      sql: `UPDATE T_FREE_GAME
               SET FINISH_RANK_NO = ?,
                   DIRECT_POINT_TENTH = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE ${ACTIVE_FREE_SESSION_LOCK_GUARD}
               AND FREE_SESSION_ID = ?
               AND HALF_GAME_NO = ?`,
      bindings: [
        finishRankNo,
        directPointTenth,
        this.nowIso,
        this.freeSessionId,
        this.expectedLockVersion,
        this.freeSessionId,
        target.halfGameNo,
      ],
    });
    this.appendSessionVersionBump();
  }

  /**
   * DELETE_FREE_GAME（フリー半荘削除および後続半荘の1から昇順連番再採番）の更新計画を構築する。
   *
   * @param current 更新前のフリー対局スナップショット
   * @param payload コマンドペイロード
   */
  planDeleteFreeGame(current: FreeSessionSnapshot, payload: JsonRequestBody): void {
    const freeGameId = payload.requireString('freeGameId');
    const target = current.findGameById(freeGameId);
    if (target === null) {
      throw new ApiError(404, 'FREE_GAME_NOT_FOUND', '指定されたフリー半荘が見つかりません。');
    }

    const subsequent = current.subsequentGamesAfter(target.halfGameNo);
    const nextGames: FreeGameItem[] = [];
    for (let i = 0; i < current.games.length; i += 1) {
      const g = current.games[i]!;
      if (g.halfGameNo < target.halfGameNo) {
        nextGames.push(g);
      } else if (g.halfGameNo > target.halfGameNo) {
        nextGames.push({
          ...g,
          halfGameNo: g.halfGameNo - 1,
        });
      }
    }
    current.validateWithDomain({ games: nextGames });

    this.sqlStatements.push({
      sql: `DELETE FROM T_FREE_GAME
             WHERE ${ACTIVE_FREE_SESSION_LOCK_GUARD}
               AND FREE_SESSION_ID = ?
               AND HALF_GAME_NO = ?`,
      bindings: [
        this.freeSessionId,
        this.expectedLockVersion,
        this.freeSessionId,
        target.halfGameNo,
      ],
    });
    for (let i = 0; i < subsequent.length; i += 1) {
      const g = subsequent[i]!;
      this.sqlStatements.push({
        sql: `UPDATE T_FREE_GAME
                 SET HALF_GAME_NO = ?,
                     SYS_UPDATED_DATETIME = ?
               WHERE ${ACTIVE_FREE_SESSION_LOCK_GUARD}
                 AND FREE_SESSION_ID = ?
                 AND HALF_GAME_NO = ?`,
        bindings: [
          g.halfGameNo - 1,
          this.nowIso,
          this.freeSessionId,
          this.expectedLockVersion,
          this.freeSessionId,
          g.halfGameNo,
        ],
      });
    }
    this.appendSessionVersionBump();
  }

  /**
   * DELETE_SESSION（STATE-T_FREE_SESSION-003: フリー対局の論理削除）の更新計画を構築する。
   */
  planDeleteSession(): void {
    this.sqlStatements.push({
      sql: `UPDATE T_FREE_SESSION
               SET SESSION_STATUS = 'DELETED',
                   DELETED_DATETIME = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE FREE_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [
        this.nowIso,
        this.nowIso,
        this.freeSessionId,
        this.expectedLockVersion,
      ],
    });
  }

  /**
   * T_FREE_SESSION の LOCK_VERSION を +1 する最終ステートメントを追記する。
   */
  appendSessionVersionBump(): void {
    this.sqlStatements.push({
      sql: `UPDATE T_FREE_SESSION
               SET LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE FREE_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [this.nowIso, this.freeSessionId, this.expectedLockVersion],
    });
  }

  /**
   * 構築済みの SQL ステートメント一覧を返す。
   *
   * @returns D1 バッチ実行用 SQL ステートメント一覧
   */
  statements(): readonly SqlStatementInput[] {
    return this.sqlStatements;
  }
}
