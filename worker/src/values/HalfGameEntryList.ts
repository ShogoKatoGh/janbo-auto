import type { GameFormat } from '../../../src/domain/GameFormat.js';
import { ApiError } from '../errors/ApiError.js';
import type { SessionHalfGameEntryItem } from './GameSessionSnapshot.js';
import { ParticipantSlotNo } from './ParticipantSlotNo.js';

/**
 * 1半荘明細の入力候補（REST 更新・初回アップロード共通の中間検証構造）。
 */
export interface HalfGameEntryCandidate {
  readonly slotNo: number;
  readonly tiePriorityOrder: number;
  readonly rawScoreAmount: number | null;
  readonly directPointTenth: number | null;
  readonly tobiTargetSlotNo: number | null;
  readonly yakitori: boolean;
  readonly hasForbiddenDirectPoint?: boolean;
  readonly hasForbiddenRawScore?: boolean;
  readonly hasForbiddenTobiTarget?: boolean;
}

interface HalfGameEntryValidationBaseContext {
  readonly gameFormat: GameFormat;
  readonly hasParticipantSlot: (slotNo: number) => boolean;
  readonly seatOrderErrorCode: 'INVALID_TIE_PRIORITY_ORDER' | 'INVALID_SEAT_ORDER';
  readonly seatOrderFieldLabel: string;
}

/**
 * 半荘明細一覧の検証条件コンテキスト（入力方式ごとの判別共用体型）。
 */
export type HalfGameEntryValidationContext =
  | (HalfGameEntryValidationBaseContext & {
      readonly inputModeType: 'raw';
      readonly startScoreAmount: number;
    })
  | (HalfGameEntryValidationBaseContext & {
      readonly inputModeType: 'point';
      readonly startScoreAmount: null;
    });

/**
 * 1半荘分の明細（4人セット: 4件 / 3人セット: 3件）の業務制約検証を1箇所へ集約し保持する一覧クラス。
 */
export class HalfGameEntryList implements Iterable<SessionHalfGameEntryItem> {
  private readonly items: readonly SessionHalfGameEntryItem[];

  /**
   * 候補明細配列と対局条件から、人数・枠存在・重複・席順範囲・入力方式相互排他・100点単位・合計一致・トビ対象・焼き鳥の全業務制約を検証して生成する。
   *
   * @param candidates 明細候補配列
   * @param context 対象対局の形式・入力方式・持ち点・参加枠判定
   */
  constructor(
    candidates: readonly HalfGameEntryCandidate[],
    context: HalfGameEntryValidationContext,
  ) {
    if (
      context.inputModeType === 'raw' &&
      (typeof context.startScoreAmount !== 'number' ||
        !Number.isSafeInteger(context.startScoreAmount) ||
        context.startScoreAmount <= 0 ||
        context.startScoreAmount % 1000 !== 0)
    ) {
      throw new ApiError(
        500,
        'INTERNAL_SERVER_ERROR',
        '素点入力対局の適用持ち点が不正です。',
      );
    }

    const tableSize = context.gameFormat.tableSize();
    const maxSeatOrder = context.gameFormat.maxSeatOrder();

    const entrySlotSet = new Set<number>();
    const seatOrderSet = new Set<number>();
    const rawScoreBySlot = new Map<number, number>();
    const pendingTobiChecks: Array<{ slotNo: number; rawScore: number; targetSlotNo: number }> = [];
    let rawScoreSum = 0;
    let directPointTenthSum = 0;
    const validated: SessionHalfGameEntryItem[] = [];

    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i]!;
      const slotNo = candidate.slotNo;
      if (
        !Number.isSafeInteger(slotNo) ||
        slotNo < ParticipantSlotNo.MIN_SLOT_NO ||
        slotNo > ParticipantSlotNo.MAX_SLOT_NO ||
        !context.hasParticipantSlot(slotNo)
      ) {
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

      const tiePriorityOrder = candidate.tiePriorityOrder;
      if (
        !Number.isSafeInteger(tiePriorityOrder) ||
        tiePriorityOrder < 0 ||
        tiePriorityOrder > maxSeatOrder ||
        seatOrderSet.has(tiePriorityOrder)
      ) {
        throw new ApiError(
          400,
          context.seatOrderErrorCode,
          `同点優先順（${context.seatOrderFieldLabel}）は 0〜${maxSeatOrder} で重複なく指定してください。`,
        );
      }
      seatOrderSet.add(tiePriorityOrder);

      if (context.inputModeType === 'raw') {
        if (candidate.hasForbiddenDirectPoint === true || candidate.directPointTenth !== null) {
          throw new ApiError(
            400,
            'INVALID_HALF_GAME_ENTRIES',
            '素点入力対局に直接入力ポイントは指定できません。',
          );
        }
        if (
          candidate.rawScoreAmount === null ||
          !Number.isSafeInteger(candidate.rawScoreAmount) ||
          candidate.rawScoreAmount % 100 !== 0
        ) {
          throw new ApiError(
            400,
            'INVALID_RAW_SCORE',
            '入力素点は 100 点単位の整数で指定してください。',
          );
        }
        rawScoreSum += candidate.rawScoreAmount;
        rawScoreBySlot.set(slotNo, candidate.rawScoreAmount);

        const tobiTargetSlotNo = candidate.tobiTargetSlotNo;
        if (tobiTargetSlotNo !== null) {
          if (
            !Number.isSafeInteger(tobiTargetSlotNo) ||
            tobiTargetSlotNo < ParticipantSlotNo.MIN_SLOT_NO ||
            tobiTargetSlotNo > ParticipantSlotNo.MAX_SLOT_NO ||
            !context.hasParticipantSlot(tobiTargetSlotNo)
          ) {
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
            rawScore: candidate.rawScoreAmount,
            targetSlotNo: tobiTargetSlotNo,
          });
        }

        validated.push({
          slotNo,
          tiePriorityOrder,
          rawScoreAmount: candidate.rawScoreAmount,
          directPointTenth: null,
          tobiTargetSlotNo,
          yakitori: candidate.yakitori,
        });
        continue;
      }

      if (candidate.hasForbiddenRawScore === true || candidate.rawScoreAmount !== null) {
        throw new ApiError(
          400,
          'INVALID_HALF_GAME_ENTRIES',
          'ポイント入力対局に入力素点は指定できません。',
        );
      }
      if (candidate.hasForbiddenTobiTarget === true || candidate.tobiTargetSlotNo !== null) {
        throw new ApiError(
          400,
          'INVALID_TOBI_TARGET',
          'ポイント入力対局に飛ばし相手は指定できません。',
        );
      }
      if (candidate.yakitori) {
        throw new ApiError(
          400,
          'INVALID_HALF_GAME_ENTRIES',
          'ポイント入力対局に焼き鳥該当は指定できません。',
        );
      }
      if (candidate.directPointTenth === null || !Number.isSafeInteger(candidate.directPointTenth)) {
        throw new ApiError(
          400,
          'INVALID_POINT_VALUE',
          '直接入力ポイントは 0.1pt 単位の整数で指定してください。',
        );
      }
      directPointTenthSum += candidate.directPointTenth;
      validated.push({
        slotNo,
        tiePriorityOrder,
        rawScoreAmount: null,
        directPointTenth: candidate.directPointTenth,
        tobiTargetSlotNo: null,
        yakitori: false,
      });
    }

    if (validated.length !== tableSize) {
      throw new ApiError(
        400,
        'INVALID_HALF_GAME_ENTRIES',
        `各半荘の明細はちょうど${tableSize}件である必要があります。`,
      );
    }

    if (context.inputModeType === 'raw') {
      const expectedSum = context.startScoreAmount * tableSize;
      if (rawScoreSum !== expectedSum) {
        throw new ApiError(
          400,
          'RAW_SCORE_SUM_MISMATCH',
          `半荘${tableSize}人の素点合計が持ち点×${tableSize}（${expectedSum}）と一致しません。`,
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
        `ポイント入力半荘の${tableSize}人合計は 0.0pt である必要があります。`,
      );
    }

    this.items = validated;
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<SessionHalfGameEntryItem> {
    return this.items[Symbol.iterator]();
  }

  /**
   * 検証済み半荘明細一覧の読み取り専用配列を返す（スナップショット生成境界用）。
   *
   * @returns 検証済み半荘明細配列
   */
  toItems(): readonly SessionHalfGameEntryItem[] {
    return this.items;
  }
}
