import { FreeGame as DomainFreeGame } from '../../../src/domain/FreeGame.js';
import { FreeSession as DomainFreeSession } from '../../../src/domain/FreeSession.js';
import { PointValue } from '../../../src/domain/PointValue.js';
import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { GameDate } from './GameDate.js';
import { TenthPoint } from './TenthPoint.js';

interface ValidatedUploadFreeGame {
  readonly freeGameId: string;
  readonly halfGameNo: number;
  readonly finishRankNo: number;
  readonly directPointTenth: number;
}

/**
 * 初回アップロード対象の1フリー対局セッション（凍結ルール・チップ・手動ゲーム代・配下フリー半荘群）を検証・保持し、SQL 生成を担うヘッダ結果クラス。
 */
export class UploadFreeSession {
  readonly freeSessionId: string;
  private readonly gameDate: string;
  private readonly freeRuleId: string;
  private readonly appliedRuleName: string;
  private readonly appliedTablePlayerCount: 3 | 4;
  private readonly pointRateAmount: number;
  private readonly chipRateAmount: number;
  private readonly gameFeeAmount: number;
  private readonly topPrizeFeeAmount: number;
  private readonly chipDeltaCount: number;
  private readonly manualTotalFeeAmount: number | null;
  private readonly memoText: string;
  private readonly games: readonly ValidatedUploadFreeGame[];

  /**
   * フリー対局 JSON から共有ドメイン層（FreeSession / FreeGame）と整合した全業務制約を検証して生成する。
   *
   * @param body フリー対局 JsonRequestBody
   * @param seenFreeGameIds 全フリー対局横断のフリー半荘 ID 一意性確認集合
   */
  constructor(body: JsonRequestBody, seenFreeGameIds: Set<string>) {
    this.freeSessionId = body.requireString('id');
    this.gameDate = new GameDate(body.requireString('date')).toString();
    this.freeRuleId = body.requireString('freeRuleId');
    this.appliedRuleName = body.requireString('appliedRuleName');

    const rawTablePlayerCount = body.requireInteger('tablePlayerCount');
    if (rawTablePlayerCount !== 3 && rawTablePlayerCount !== 4) {
      throw new ApiError(
        400,
        'INVALID_FREE_SESSIONS',
        'フリー対局の卓人数は 3 または 4 で指定してください。',
        { field: 'tablePlayerCount' },
      );
    }
    this.appliedTablePlayerCount = rawTablePlayerCount;
    this.pointRateAmount = body.requireInteger('rate', 0);
    this.chipRateAmount = body.requireInteger('chipPrice', 0);
    this.gameFeeAmount = body.requireInteger('gameFee', 0);
    this.topPrizeFeeAmount = body.requireInteger('topPrizeFee', 0);

    const rawChipDelta = body.hasDefined('chipDelta') ? body.requireInteger('chipDelta') : 0;
    this.chipDeltaCount = Object.is(rawChipDelta, -0) ? 0 : rawChipDelta;
    this.manualTotalFeeAmount = body.optionalInteger('manualTotalFee', 0);
    this.memoText = body.optionalTextAllowEmpty('memo');

    const parsedGames: ValidatedUploadFreeGame[] = [
      ...body.requireMappedArray('games', (rawGame, index) => {
        const gBody = new JsonRequestBody(rawGame);
        const freeGameId = gBody.requireString('id');
        if (seenFreeGameIds.has(freeGameId)) {
          throw new ApiError(
            400,
            'DUPLICATE_FREE_GAME_ID',
            `フリー半荘 ID が重複しています: ${freeGameId}`,
          );
        }
        seenFreeGameIds.add(freeGameId);

        const halfGameNo = gBody.hasDefined('gameNumber')
          ? gBody.requireInteger('gameNumber', 1)
          : index + 1;
        const finishRankNo = gBody.requireInteger('finishRank', 1);
        if (finishRankNo > this.appliedTablePlayerCount) {
          throw new ApiError(
            400,
            'INVALID_FINISH_RANK',
            `${this.appliedTablePlayerCount}人フリーの着順は 1〜${this.appliedTablePlayerCount} の整数で指定してください。`,
          );
        }
        const directPointTenth = new TenthPoint(
          gBody.requireNumber('point'),
          'フリー半荘スコア',
        ).toTenthInteger();

        return {
          freeGameId,
          halfGameNo,
          finishRankNo,
          directPointTenth,
        };
      }),
    ];

    parsedGames.sort((a, b) => a.halfGameNo - b.halfGameNo);
    try {
      const domainGames = parsedGames.map(
        (g) =>
          new DomainFreeGame({
            id: g.freeGameId,
            gameNumber: g.halfGameNo,
            tablePlayerCount: this.appliedTablePlayerCount,
            finishRank: g.finishRankNo,
            point: new PointValue(g.directPointTenth, { unit: 'tenths' }),
          }),
      );
      const domainSession = new DomainFreeSession({
        id: this.freeSessionId,
        date: this.gameDate,
        freeRuleId: this.freeRuleId,
        appliedRuleName: this.appliedRuleName,
        tablePlayerCount: this.appliedTablePlayerCount,
        rate: this.pointRateAmount,
        chipPrice: this.chipRateAmount,
        gameFee: this.gameFeeAmount,
        topPrizeFee: this.topPrizeFeeAmount,
        chipDelta: this.chipDeltaCount,
        manualTotalFee: this.manualTotalFeeAmount,
        memo: this.memoText,
        games: domainGames,
      });
      domainSession.settle();
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : 'フリー対局の業務制約に違反しています。';
      throw new ApiError(400, 'INVALID_FREE_SESSIONS', detail);
    }

    this.games = parsedGames;
  }

  /**
   * 当該フリー対局に含まれる半荘件数を返す。
   *
   * @returns フリー半荘件数
   */
  freeGameCount(): number {
    return this.games.length;
  }

  /**
   * T_FREE_SESSION および T_FREE_GAME 登録用の SQL ステートメント群を指定配列へ追記する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param nowIso 監査日時文字列
   * @param target 追記先ステートメント配列
   */
  appendInsertStatements(
    ownerUserId: string,
    nowIso: string,
    target: SqlStatementInput[],
  ): void {
    target.push({
      sql: `INSERT INTO T_FREE_SESSION (
              FREE_SESSION_ID, OWNER_USER_ID, GAME_DATE, FREE_RULE_ID,
              APPLIED_RULE_NAME, APPLIED_TABLE_PLAYER_COUNT,
              POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT,
              CHIP_DELTA_COUNT, MANUAL_TOTAL_FEE_AMOUNT, MEMO_TEXT,
              SESSION_STATUS, DELETED_DATETIME, LOCK_VERSION,
              SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', NULL, 1, ?, ?)`,
      bindings: [
        this.freeSessionId,
        ownerUserId,
        this.gameDate,
        this.freeRuleId,
        this.appliedRuleName,
        this.appliedTablePlayerCount,
        this.pointRateAmount,
        this.chipRateAmount,
        this.gameFeeAmount,
        this.topPrizeFeeAmount,
        this.chipDeltaCount,
        this.manualTotalFeeAmount,
        this.memoText,
        nowIso,
        nowIso,
      ],
    });

    for (let i = 0; i < this.games.length; i += 1) {
      const g = this.games[i]!;
      target.push({
        sql: `INSERT INTO T_FREE_GAME (
                FREE_SESSION_ID, HALF_GAME_NO, FREE_GAME_ID,
                FINISH_RANK_NO, DIRECT_POINT_TENTH, LOCK_VERSION,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        bindings: [
          this.freeSessionId,
          g.halfGameNo,
          g.freeGameId,
          g.finishRankNo,
          g.directPointTenth,
          nowIso,
          nowIso,
        ],
      });
    }
  }
}
