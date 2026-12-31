import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import type {
  GameSessionSnapshot,
  SessionHalfGameEntryItem,
  SessionHalfGameItem,
} from './GameSessionSnapshot.js';

/**
 * ADD_HALF_GAME および UPDATE_HALF_GAME の半荘4件明細を検証・保持する結果クラス。
 */
export class SessionHalfGameInput {
  readonly halfGameId: string;
  readonly entries: readonly SessionHalfGameEntryItem[];

  /**
   * 対局スナップショットと入力ペイロードから半荘4件明細の全業務制約を検証して生成する。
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

    const entrySlotSet = new Set<number>();
    const tieOrderSet = new Set<number>();
    const rawScoreBySlot = new Map<number, number>();
    const pendingTobiChecks: Array<{ slotNo: number; rawScore: number; targetSlotNo: number }> = [];
    let rawScoreSum = 0;
    let directPointTenthSum = 0;

    const entries = payload.requireMappedArray('entries', (rawEntry) => {
      const eBody = new JsonRequestBody(rawEntry);
      const slotNo = eBody.requireInteger('slotNo', 1);
      if (slotNo > 6 || !session.hasParticipantSlot(slotNo)) {
        throw new ApiError(
          400,
          'INVALID_HALF_GAME_ENTRIES',
          `半荘明細の参加枠番号が対局参加者に存在しません: ${slotNo}`,
        );
      }
      if (entrySlotSet.has(slotNo)) {
        throw new ApiError(
          400,
          'DUPLICATE_HALF_GAME_ENTRY',
          `同一半荘に参加枠が重複しています: ${slotNo}`,
        );
      }
      entrySlotSet.add(slotNo);

      const tiePriorityOrder = eBody.requireInteger('tiePriorityOrder', 0);
      if (tiePriorityOrder > 3 || tieOrderSet.has(tiePriorityOrder)) {
        throw new ApiError(
          400,
          'INVALID_TIE_PRIORITY_ORDER',
          '同点優先順（tiePriorityOrder）は 0〜3 で重複なく指定してください。',
        );
      }
      tieOrderSet.add(tiePriorityOrder);

      const yakitori = eBody.optionalBoolean('yakitori', false);

      if (session.inputModeType === 'raw') {
        if (eBody.hasNonNull('directPointTenth')) {
          throw new ApiError(
            400,
            'INVALID_HALF_GAME_ENTRIES',
            '素点入力対局に直接入力ポイントは指定できません。',
          );
        }
        const rawScoreAmount = eBody.requireInteger('rawScoreAmount');
        if (rawScoreAmount % 100 !== 0) {
          throw new ApiError(
            400,
            'INVALID_RAW_SCORE',
            '入力素点は 100 点単位の整数で指定してください。',
          );
        }
        rawScoreSum += rawScoreAmount;
        rawScoreBySlot.set(slotNo, rawScoreAmount);

        const tobiTargetSlotNo = eBody.optionalInteger('tobiTargetSlotNo', 1);
        if (tobiTargetSlotNo !== null) {
          if (tobiTargetSlotNo > 6 || !session.hasParticipantSlot(tobiTargetSlotNo)) {
            throw new ApiError(
              400,
              'INVALID_TOBI_TARGET',
              '飛ばし相手が対局参加者に存在しません。',
            );
          }
          if (tobiTargetSlotNo === slotNo) {
            throw new ApiError(
              400,
              'INVALID_TOBI_TARGET',
              '本人を飛ばし相手に指定することはできません。',
            );
          }
          pendingTobiChecks.push({
            slotNo,
            rawScore: rawScoreAmount,
            targetSlotNo: tobiTargetSlotNo,
          });
        }

        return {
          slotNo,
          tiePriorityOrder,
          rawScoreAmount,
          directPointTenth: null,
          tobiTargetSlotNo,
          yakitori,
        };
      }

      if (eBody.hasNonNull('rawScoreAmount')) {
        throw new ApiError(
          400,
          'INVALID_HALF_GAME_ENTRIES',
          'ポイント入力対局に入力素点は指定できません。',
        );
      }
      if (eBody.hasNonNull('tobiTargetSlotNo')) {
        throw new ApiError(
          400,
          'INVALID_TOBI_TARGET',
          'ポイント入力対局に飛ばし相手は指定できません。',
        );
      }
      if (yakitori) {
        throw new ApiError(
          400,
          'INVALID_HALF_GAME_ENTRIES',
          'ポイント入力対局に焼き鳥該当は指定できません。',
        );
      }
      const directPointTenth = eBody.requireInteger('directPointTenth');
      directPointTenthSum += directPointTenth;
      return {
        slotNo,
        tiePriorityOrder,
        rawScoreAmount: null,
        directPointTenth,
        tobiTargetSlotNo: null,
        yakitori: false,
      };
    });

    if (entries.length !== 4) {
      throw new ApiError(
        400,
        'INVALID_HALF_GAME_ENTRIES',
        '各半荘の明細はちょうど4件である必要があります。',
      );
    }

    if (session.inputModeType === 'raw') {
      const startScore = session.appliedRule?.startScoreAmount ?? 0;
      const expectedSum = startScore * 4;
      if (rawScoreSum !== expectedSum) {
        throw new ApiError(
          400,
          'RAW_SCORE_SUM_MISMATCH',
          `半荘4人の素点合計が持ち点×4（${expectedSum}）と一致しません。`,
        );
      }
      for (let i = 0; i < pendingTobiChecks.length; i += 1) {
        const check = pendingTobiChecks[i]!;
        const targetRawScore = rawScoreBySlot.get(check.targetSlotNo);
        if (check.rawScore >= 0 || targetRawScore === undefined || targetRawScore < 0) {
          throw new ApiError(
            400,
            'INVALID_TOBI_TARGET',
            '飛ばし相手は同半荘の素点0点以上の他参加者のみ指定できます。',
          );
        }
      }
    } else if (directPointTenthSum !== 0) {
      throw new ApiError(
        400,
        'DIRECT_POINT_SUM_MISMATCH',
        'ポイント入力半荘の4人合計は 0.0pt である必要があります。',
      );
    }

    this.entries = entries;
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
