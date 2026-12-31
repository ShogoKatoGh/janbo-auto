import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import type {
  GameSessionSnapshot,
  SessionHalfGameEntryItem,
  SessionHalfGameItem,
} from './GameSessionSnapshot.js';
import {
  type HalfGameEntryCandidate,
  HalfGameEntryList,
  type HalfGameEntryValidationContext,
} from './HalfGameEntryList.js';

/**
 * ADD_HALF_GAME および UPDATE_HALF_GAME の半荘明細（4人セット: 4件 / 3人セット: 3件）を検証・保持する結果クラス。
 */
export class SessionHalfGameInput {
  readonly halfGameId: string;
  readonly entries: readonly SessionHalfGameEntryItem[];

  /**
   * 対局スナップショットと入力ペイロードから対局形式に応じた半荘明細の全業務制約を検証して生成する。
   *
   * @param payload コマンドペイロード JsonRequestBody
   * @param session 対象対局スナップショット
   * @param requireHalfGameId UPDATE_HALF_GAME 時は true（halfGameId 必須）、ADD_HALF_GAME 時は false（未指定時 UUID 採番）
   */
  constructor(
    payload: JsonRequestBody,
    session: GameSessionSnapshot,
    requireHalfGameId: boolean,
  ) {
    this.halfGameId = requireHalfGameId
      ? payload.requireString('halfGameId')
      : (payload.optionalString('halfGameId') ?? crypto.randomUUID());

    const candidates: readonly HalfGameEntryCandidate[] = payload.requireMappedArray(
      'entries',
      (rawEntry) => {
        const eBody = new JsonRequestBody(rawEntry);
        const slotNo = eBody.requireInteger('slotNo', 1);
        const tiePriorityOrder = eBody.requireInteger('tiePriorityOrder', 0);
        const yakitori = eBody.optionalBoolean('yakitori', false);

        if (session.inputModeType === 'raw') {
          const hasForbiddenDirectPoint = eBody.hasNonNull('directPointTenth');
          return {
            slotNo,
            tiePriorityOrder,
            rawScoreAmount: hasForbiddenDirectPoint ? null : eBody.requireInteger('rawScoreAmount'),
            directPointTenth: null,
            tobiTargetSlotNo: hasForbiddenDirectPoint
              ? null
              : eBody.optionalInteger('tobiTargetSlotNo', 1),
            yakitori,
            hasForbiddenDirectPoint,
          };
        }

        const hasForbiddenRawScore = eBody.hasNonNull('rawScoreAmount');
        const hasForbiddenTobiTarget = eBody.hasNonNull('tobiTargetSlotNo');
        const hasForbiddenPointExtras = hasForbiddenRawScore || hasForbiddenTobiTarget || yakitori;
        return {
          slotNo,
          tiePriorityOrder,
          rawScoreAmount: null,
          directPointTenth: hasForbiddenPointExtras
            ? null
            : eBody.requireInteger('directPointTenth'),
          tobiTargetSlotNo: null,
          yakitori,
          hasForbiddenRawScore,
          hasForbiddenTobiTarget,
        };
      },
    );

    let context: HalfGameEntryValidationContext;
    if (session.inputModeType === 'raw') {
      if (session.appliedRule === null) {
        throw new ApiError(
          500,
          'INTERNAL_SERVER_ERROR',
          '素点入力対局の適用計算ルールが設定されていません。',
        );
      }
      context = {
        gameFormat: session.gameFormat,
        inputModeType: 'raw',
        startScoreAmount: session.appliedRule.startScoreAmount,
        hasParticipantSlot: (slotNo) => session.hasParticipantSlot(slotNo),
        seatOrderErrorCode: 'INVALID_TIE_PRIORITY_ORDER',
        seatOrderFieldLabel: 'tiePriorityOrder',
      };
    } else {
      context = {
        gameFormat: session.gameFormat,
        inputModeType: 'point',
        startScoreAmount: null,
        hasParticipantSlot: (slotNo) => session.hasParticipantSlot(slotNo),
        seatOrderErrorCode: 'INVALID_TIE_PRIORITY_ORDER',
        seatOrderFieldLabel: 'tiePriorityOrder',
      };
    }

    this.entries = new HalfGameEntryList(candidates, context).toItems();
  }

  /**
   * 検証済み入力をドメイン計算・スナップショット構築用の SessionHalfGameItem へ変換する。
   *
   * @param halfGameNo 半荘順番号（1始まり）
   * @param lockVersion 半荘楽観ロックバージョン
   * @returns 半荘項目構造
   */
  toSessionHalfGameItem(halfGameNo: number, lockVersion: number): SessionHalfGameItem {
    return {
      halfGameNo,
      halfGameId: this.halfGameId,
      lockVersion,
      entries: this.entries,
    };
  }
}
