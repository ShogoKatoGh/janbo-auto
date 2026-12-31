import type { GameFormat } from '../../../src/domain/GameFormat.js';
import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import {
  type HalfGameEntryCandidate,
  HalfGameEntryList,
  type HalfGameEntryValidationContext,
} from './HalfGameEntryList.js';
import { TenthPoint } from './TenthPoint.js';

/**
 * アップロード対象の1半荘と対局形式別明細（4人セット: 4件 / 3人セット: 3件）の業務制約検証および SQL 生成を担う結果クラス。
 */
export class UploadHalfGame {
  readonly halfGameNo: number;
  readonly halfGameId: string;
  private readonly entries: HalfGameEntryList;

  /**
   * 半荘 JSON と対局条件から対局形式に応じた全明細の整合性を検証して生成する。
   *
   * @param body 半荘 JsonRequestBody
   * @param halfGameNo 連番（1始まり）
   * @param gameFormat 対象対局の対局形式区分
   * @param inputMode 対局入力方式（raw / point）
   * @param startScoreAmount 素点入力時の実効持ち点（point 時は null）
   * @param slotNoByPlayerId ローカルプレイヤー ID → 枠番号マップ
   */
  constructor(
    body: JsonRequestBody,
    halfGameNo: number,
    gameFormat: GameFormat,
    inputMode: 'raw' | 'point',
    startScoreAmount: number | null,
    slotNoByPlayerId: ReadonlyMap<string, number>,
  ) {
    this.halfGameNo = halfGameNo;
    this.halfGameId = body.requireString('id');

    const candidates: readonly HalfGameEntryCandidate[] = body.requireMappedArray(
      'entries',
      (rawEntry) => {
        const eBody = new JsonRequestBody(rawEntry);
        const playerId = eBody.requireString('playerId');
        const slotNo = slotNoByPlayerId.get(playerId);
        if (slotNo === undefined) {
          throw new ApiError(
            400,
            'INVALID_HALF_GAME_ENTRIES',
            '半荘明細のプレイヤーが対局参加者に存在しません。',
          );
        }
        const seatOrder = eBody.requireInteger('seatOrder', 0);
        const yakitori = eBody.optionalBoolean('yakitori', false);

        if (inputMode === 'raw') {
          const hasForbiddenDirectPoint = eBody.hasNonNull('directPoint');
          let rawScoreAmount: number | null = null;
          let tobiTargetSlotNo: number | null = null;
          if (!hasForbiddenDirectPoint) {
            rawScoreAmount = eBody.requireInteger('rawScore');
            const bustedBy = eBody.optionalString('bustedBy');
            if (bustedBy !== null) {
              const targetSlot = slotNoByPlayerId.get(bustedBy);
              if (targetSlot === undefined) {
                throw new ApiError(400, 'INVALID_TOBI_TARGET', '飛ばし相手が対局参加者に存在しません。');
              }
              tobiTargetSlotNo = targetSlot;
            }
          }
          return {
            slotNo,
            tiePriorityOrder: seatOrder,
            rawScoreAmount,
            directPointTenth: null,
            tobiTargetSlotNo,
            yakitori,
            hasForbiddenDirectPoint,
          };
        }

        const hasForbiddenRawScore = eBody.hasNonNull('rawScore');
        const hasForbiddenTobiTarget = eBody.hasNonNull('bustedBy');
        const hasForbiddenPointExtras = hasForbiddenRawScore || hasForbiddenTobiTarget || yakitori;
        const directPointTenth = hasForbiddenPointExtras
          ? null
          : new TenthPoint(eBody.requireNumber('directPoint'), '直接入力ポイント').toTenthInteger();
        return {
          slotNo,
          tiePriorityOrder: seatOrder,
          rawScoreAmount: null,
          directPointTenth,
          tobiTargetSlotNo: null,
          yakitori,
          hasForbiddenRawScore,
          hasForbiddenTobiTarget,
        };
      },
    );

    const validSlotNos = new Set<number>(slotNoByPlayerId.values());
    let context: HalfGameEntryValidationContext;
    if (inputMode === 'raw') {
      if (startScoreAmount === null) {
        throw new ApiError(
          500,
          'INTERNAL_SERVER_ERROR',
          '素点入力対局の適用持ち点が設定されていません。',
        );
      }
      context = {
        gameFormat,
        inputModeType: 'raw',
        startScoreAmount,
        hasParticipantSlot: (slotNo) => validSlotNos.has(slotNo),
        seatOrderErrorCode: 'INVALID_SEAT_ORDER',
        seatOrderFieldLabel: 'seatOrder',
      };
    } else {
      context = {
        gameFormat,
        inputModeType: 'point',
        startScoreAmount: null,
        hasParticipantSlot: (slotNo) => validSlotNos.has(slotNo),
        seatOrderErrorCode: 'INVALID_SEAT_ORDER',
        seatOrderFieldLabel: 'seatOrder',
      };
    }

    this.entries = new HalfGameEntryList(candidates, context);
  }

  /**
   * T_HALF_GAME および T_HALF_GAME_ENTRY 登録用の SQL ステートメント群を追記する。
   *
   * @param gameSessionId 所属対局セッション ID
   * @param nowIso 監査日時文字列
   * @param target 追記先ステートメント配列
   */
  appendInsertStatements(
    gameSessionId: string,
    nowIso: string,
    target: SqlStatementInput[],
  ): void {
    target.push({
      sql: `INSERT INTO T_HALF_GAME (
              GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION,
              SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
            ) VALUES (?, ?, ?, 1, ?, ?)`,
      bindings: [gameSessionId, this.halfGameNo, this.halfGameId, nowIso, nowIso],
    });
    for (const entry of this.entries) {
      target.push({
        sql: `INSERT INTO T_HALF_GAME_ENTRY (
                GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO,
                TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH,
                TOBI_TARGET_SLOT_NO, YAKITORI_FLG,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: [
          gameSessionId,
          this.halfGameNo,
          entry.slotNo,
          entry.tiePriorityOrder,
          entry.rawScoreAmount,
          entry.directPointTenth,
          entry.tobiTargetSlotNo,
          entry.yakitori ? 1 : 0,
          nowIso,
          nowIso,
        ],
      });
    }
  }
}
