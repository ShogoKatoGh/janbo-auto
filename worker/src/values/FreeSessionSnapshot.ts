import { FreeGame as DomainFreeGame } from '../../../src/domain/FreeGame.js';
import { FreeSession as DomainFreeSession } from '../../../src/domain/FreeSession.js';
import { PointValue } from '../../../src/domain/PointValue.js';
import { ApiError } from '../errors/ApiError.js';

/**
 * T_FREE_SESSION テーブルのクエリ結果行構造。
 */
export interface RawFreeSessionRow {
  readonly FREE_SESSION_ID: string;
  readonly OWNER_USER_ID: string;
  readonly GAME_DATE: string;
  readonly FREE_RULE_ID: string;
  readonly APPLIED_RULE_NAME: string;
  readonly APPLIED_TABLE_PLAYER_COUNT: number;
  readonly POINT_RATE_AMOUNT: number;
  readonly CHIP_RATE_AMOUNT: number;
  readonly GAME_FEE_AMOUNT: number;
  readonly TOP_PRIZE_FEE_AMOUNT: number;
  readonly CHIP_DELTA_COUNT: number;
  readonly MANUAL_TOTAL_FEE_AMOUNT: number | null;
  readonly MEMO_TEXT: string;
  readonly SESSION_STATUS: 'ACTIVE' | 'DELETED';
  readonly DELETED_DATETIME: string | null;
  readonly LOCK_VERSION: number;
}

/**
 * T_FREE_GAME テーブルのクエリ結果行構造。
 */
export interface RawFreeGameRow {
  readonly FREE_SESSION_ID: string;
  readonly HALF_GAME_NO: number;
  readonly FREE_GAME_ID: string;
  readonly FINISH_RANK_NO: number;
  readonly DIRECT_POINT_TENTH: number;
  readonly LOCK_VERSION: number;
}

/**
 * フリー半荘1件の応答構造。
 */
export interface FreeGameItem {
  readonly halfGameNo: number;
  readonly freeGameId: string;
  readonly finishRankNo: number;
  readonly directPointTenth: number;
  readonly lockVersion: number;
}

/**
 * フリー対局 API および bootstrap 応答共通のフリー対局1件構造。
 */
export interface BootstrapFreeSessionItem {
  readonly freeSessionId: string;
  readonly ownerUserId: string;
  readonly gameDate: string;
  readonly freeRuleId: string;
  readonly appliedRuleName: string;
  readonly appliedTablePlayerCount: 3 | 4;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly gameFeeAmount: number;
  readonly topPrizeFeeAmount: number;
  readonly chipDeltaCount: number;
  readonly manualTotalFeeAmount: number | null;
  readonly memoText: string;
  readonly sessionStatus: 'ACTIVE' | 'DELETED';
  readonly deletedDatetime: string | null;
  readonly lockVersion: number;
  readonly games: readonly FreeGameItem[];
}

/**
 * 変更後状態の共有ドメイン検証用上書きパラメータ。
 */
export interface FreeSessionDomainOverrides {
  readonly gameDate?: string;
  readonly freeRuleId?: string;
  readonly appliedRuleName?: string;
  readonly appliedTablePlayerCount?: 3 | 4;
  readonly pointRateAmount?: number;
  readonly chipRateAmount?: number;
  readonly gameFeeAmount?: number;
  readonly topPrizeFeeAmount?: number;
  readonly chipDeltaCount?: number;
  readonly manualTotalFeeAmount?: number | null;
  readonly memoText?: string;
  readonly games?: readonly FreeGameItem[];
}

/**
 * 1件のフリー対局セッション（T_FREE_SESSION + T_FREE_GAME）の読み取りスナップショットを保持し、所有者判定・状態判定・共有ドメイン検証・応答変換を担うヘッダ結果クラス。
 */
export class FreeSessionSnapshot {
  readonly freeSessionId: string;
  readonly ownerUserId: string;
  readonly gameDate: string;
  readonly freeRuleId: string;
  readonly appliedRuleName: string;
  readonly appliedTablePlayerCount: 3 | 4;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly gameFeeAmount: number;
  readonly topPrizeFeeAmount: number;
  readonly chipDeltaCount: number;
  readonly manualTotalFeeAmount: number | null;
  readonly memoText: string;
  readonly sessionStatus: 'ACTIVE' | 'DELETED';
  readonly deletedDatetime: string | null;
  readonly lockVersion: number;
  readonly games: readonly FreeGameItem[];

  /**
   * D1 の T_FREE_SESSION 行および T_FREE_GAME 行一覧からスナップショットを構築する。
   *
   * @param sessionRow T_FREE_SESSION クエリ結果行
   * @param gameRows T_FREE_GAME クエリ結果行配列
   */
  constructor(sessionRow: RawFreeSessionRow, gameRows: readonly RawFreeGameRow[]) {
    if (
      sessionRow.APPLIED_TABLE_PLAYER_COUNT !== 3 &&
      sessionRow.APPLIED_TABLE_PLAYER_COUNT !== 4
    ) {
      throw new ApiError(
        500,
        'INTERNAL_SERVER_ERROR',
        `DB 上のフリー対局卓人数が不正です: ${sessionRow.APPLIED_TABLE_PLAYER_COUNT}`,
      );
    }

    this.freeSessionId = sessionRow.FREE_SESSION_ID;
    this.ownerUserId = sessionRow.OWNER_USER_ID;
    this.gameDate = sessionRow.GAME_DATE;
    this.freeRuleId = sessionRow.FREE_RULE_ID;
    this.appliedRuleName = sessionRow.APPLIED_RULE_NAME;
    this.appliedTablePlayerCount = sessionRow.APPLIED_TABLE_PLAYER_COUNT;
    this.pointRateAmount = sessionRow.POINT_RATE_AMOUNT;
    this.chipRateAmount = sessionRow.CHIP_RATE_AMOUNT;
    this.gameFeeAmount = sessionRow.GAME_FEE_AMOUNT;
    this.topPrizeFeeAmount = sessionRow.TOP_PRIZE_FEE_AMOUNT;
    this.chipDeltaCount = sessionRow.CHIP_DELTA_COUNT;
    this.manualTotalFeeAmount = sessionRow.MANUAL_TOTAL_FEE_AMOUNT;
    this.memoText = sessionRow.MEMO_TEXT;
    this.sessionStatus = sessionRow.SESSION_STATUS;
    this.deletedDatetime = sessionRow.DELETED_DATETIME;
    this.lockVersion = sessionRow.LOCK_VERSION;

    const sortedGames: FreeGameItem[] = [...gameRows]
      .sort((a, b) => a.HALF_GAME_NO - b.HALF_GAME_NO)
      .map((row) => ({
        halfGameNo: row.HALF_GAME_NO,
        freeGameId: row.FREE_GAME_ID,
        finishRankNo: row.FINISH_RANK_NO,
        directPointTenth: row.DIRECT_POINT_TENTH,
        lockVersion: row.LOCK_VERSION,
      }));
    this.games = sortedGames;
  }

  /**
   * 指定ユーザー ID が本フリー対局の所有者（OWNER_USER_ID）であるかを判定する（AUTH-CLD-008）。
   *
   * @param userId 判定対象ユーザー ID
   * @returns 所有者本人であれば true
   */
  isOwner(userId: string): boolean {
    return this.ownerUserId === userId;
  }

  /**
   * 本フリー対局が論理削除済み（DELETED）であるかを判定する。
   *
   * @returns DELETED であれば true
   */
  isDeleted(): boolean {
    return this.sessionStatus === 'DELETED';
  }

  /**
   * フリー半荘が1件以上登録されているかを判定する。
   *
   * @returns 1件以上あれば true
   */
  hasGames(): boolean {
    return this.games.length > 0;
  }

  /**
   * 指定フリー半荘 ID に一致する半荘を検索して返す。不在時は null を返す。
   *
   * @param freeGameId 検索対象フリー半荘 ID
   * @returns 該当半荘または null
   */
  findGameById(freeGameId: string): FreeGameItem | null {
    for (let i = 0; i < this.games.length; i += 1) {
      const game = this.games[i]!;
      if (game.freeGameId === freeGameId) {
        return game;
      }
    }
    return null;
  }

  /**
   * 指定半荘順番号より後続の半荘一覧を半荘順番号昇順で返す（削除時の連番再採番用）。
   *
   * @param deletedHalfGameNo 削除対象半荘順番号
   * @returns 後続半荘配列（昇順）
   */
  subsequentGamesAfter(deletedHalfGameNo: number): readonly FreeGameItem[] {
    const result: FreeGameItem[] = [];
    for (let i = 0; i < this.games.length; i += 1) {
      const game = this.games[i]!;
      if (game.halfGameNo > deletedHalfGameNo) {
        result.push(game);
      }
    }
    return result;
  }

  /**
   * 任意の上書き属性を適用した状態を共有ドメイン層（src/domain/FreeSession.js・FreeGame.js）で厳格検証する。
   *
   * @param overrides 更新後の上書き属性群
   */
  validateWithDomain(overrides: FreeSessionDomainOverrides = {}): void {
    const tablePlayerCount = overrides.appliedTablePlayerCount ?? this.appliedTablePlayerCount;
    const games = overrides.games ?? this.games;
    try {
      const domainGames = games.map(
        (g) =>
          new DomainFreeGame({
            id: g.freeGameId,
            gameNumber: g.halfGameNo,
            tablePlayerCount,
            finishRank: g.finishRankNo,
            point: new PointValue(g.directPointTenth, { unit: 'tenths' }),
          }),
      );
      const domainSession = new DomainFreeSession({
        id: this.freeSessionId,
        date: overrides.gameDate ?? this.gameDate,
        freeRuleId: overrides.freeRuleId ?? this.freeRuleId,
        appliedRuleName: overrides.appliedRuleName ?? this.appliedRuleName,
        tablePlayerCount,
        rate: overrides.pointRateAmount ?? this.pointRateAmount,
        chipPrice: overrides.chipRateAmount ?? this.chipRateAmount,
        gameFee: overrides.gameFeeAmount ?? this.gameFeeAmount,
        topPrizeFee: overrides.topPrizeFeeAmount ?? this.topPrizeFeeAmount,
        chipDelta: overrides.chipDeltaCount ?? this.chipDeltaCount,
        manualTotalFee:
          overrides.manualTotalFeeAmount !== undefined
            ? overrides.manualTotalFeeAmount
            : this.manualTotalFeeAmount,
        memo: overrides.memoText ?? this.memoText,
        games: domainGames,
      });
      domainSession.settle();
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : 'フリー対局データの業務制約に違反しています。';
      throw new ApiError(400, 'DOMAIN_VALIDATION_ERROR', detail);
    }
  }

  /**
   * API・bootstrap 応答用のスナップショット構造へ変換して返す。
   *
   * @returns 応答用フリー対局項目構造
   */
  toResponseItem(): BootstrapFreeSessionItem {
    return {
      freeSessionId: this.freeSessionId,
      ownerUserId: this.ownerUserId,
      gameDate: this.gameDate,
      freeRuleId: this.freeRuleId,
      appliedRuleName: this.appliedRuleName,
      appliedTablePlayerCount: this.appliedTablePlayerCount,
      pointRateAmount: this.pointRateAmount,
      chipRateAmount: this.chipRateAmount,
      gameFeeAmount: this.gameFeeAmount,
      topPrizeFeeAmount: this.topPrizeFeeAmount,
      chipDeltaCount: this.chipDeltaCount,
      manualTotalFeeAmount: this.manualTotalFeeAmount,
      memoText: this.memoText,
      sessionStatus: this.sessionStatus,
      deletedDatetime: this.deletedDatetime,
      lockVersion: this.lockVersion,
      games: this.games.map((g) => ({ ...g })),
    };
  }
}
