import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { TenthPoint } from './TenthPoint.js';

interface ValidatedHalfGameEntry {
  readonly slotNo: number;
  readonly tiePriorityOrder: number;
  readonly rawScoreAmount: number | null;
  readonly directPointTenth: number | null;
  readonly tobiTargetSlotNo: number | null;
  readonly yakitori: boolean;
}

/**
 * アップロード対象の1半荘と4件明細の業務制約検証および SQL 生成を担う結果クラス。
 */
export class UploadHalfGame {
  readonly halfGameNo: number;
  readonly halfGameId: string;
  private readonly entries: readonly ValidatedHalfGameEntry[];

  /**
   * 半荘 JSON と対局条件から全4件明細の整合性を検証して生成する。
   *
   * @param body 半荘 JsonRequestBody
   * @param halfGameNo 連番（1始まり）
   * @param inputMode 対局入力方式（raw / point）
   * @param startScoreAmount 素点入力時の実効持ち点（point 時は null）
   * @param slotNoByPlayerId ローカルプレイヤー ID → 枠番号マップ
   */
  constructor(
    body: JsonRequestBody,
    halfGameNo: number,
    inputMode: 'raw' | 'point',
    startScoreAmount: number | null,
    slotNoByPlayerId: ReadonlyMap<string, number>,
  ) {
    this.halfGameNo = halfGameNo;
    this.halfGameId = body.requireString('id');

    const entrySlotSet = new Set<number>();
    const seatOrderSet = new Set<number>();
    const rawScoreBySlot = new Map<number, number>();
    const pendingBustedChecks: Array<{ slotNo: number; rawScore: number; targetSlotNo: number }> =
      [];
    let rawScoreSum = 0;
    let directPointTenthSum = 0;

    const entries = body.requireMappedArray('entries', (rawEntry) => {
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
      if (entrySlotSet.has(slotNo)) {
        throw new ApiError(
          400,
          'DUPLICATE_HALF_GAME_ENTRY',
          '同一半荘に同一プレイヤーが重複しています。',
        );
      }
      entrySlotSet.add(slotNo);

      const seatOrder = eBody.requireInteger('seatOrder', 0);
      if (seatOrder > 3 || seatOrderSet.has(seatOrder)) {
        throw new ApiError(
          400,
          'INVALID_SEAT_ORDER',
          '同点優先順（seatOrder）は 0〜3 で重複なく指定してください。',
        );
      }
      seatOrderSet.add(seatOrder);

      const yakitori = eBody.optionalBoolean('yakitori', false);

      if (inputMode === 'raw') {
        if (eBody.hasNonNull('directPoint')) {
          throw new ApiError(
            400,
            'INVALID_HALF_GAME_ENTRIES',
            '素点入力対局に直接入力ポイントは指定できません。',
          );
        }
        const rawScore = eBody.requireInteger('rawScore');
        if (rawScore % 100 !== 0) {
          throw new ApiError(400, 'INVALID_RAW_SCORE', '入力素点は 100 点単位の整数で指定してください。');
        }
        rawScoreSum += rawScore;
        rawScoreBySlot.set(slotNo, rawScore);

        let tobiTargetSlotNo: number | null = null;
        const bustedBy = eBody.optionalString('bustedBy');
        if (bustedBy !== null) {
          const targetSlot = slotNoByPlayerId.get(bustedBy);
          if (targetSlot === undefined) {
            throw new ApiError(400, 'INVALID_TOBI_TARGET', '飛ばし相手が対局参加者に存在しません。');
          }
          if (targetSlot === slotNo) {
            throw new ApiError(400, 'INVALID_TOBI_TARGET', '本人を飛ばし相手に指定することはできません。');
          }
          tobiTargetSlotNo = targetSlot;
          pendingBustedChecks.push({ slotNo, rawScore, targetSlotNo: targetSlot });
        }

        return {
          slotNo,
          tiePriorityOrder: seatOrder,
          rawScoreAmount: rawScore,
          directPointTenth: null,
          tobiTargetSlotNo,
          yakitori,
        };
      }

      if (eBody.hasNonNull('rawScore')) {
        throw new ApiError(
          400,
          'INVALID_HALF_GAME_ENTRIES',
          'ポイント入力対局に入力素点は指定できません。',
        );
      }
      if (eBody.hasNonNull('bustedBy')) {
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
      const directTenth = new TenthPoint(
        eBody.requireNumber('directPoint'),
        '直接入力ポイント',
      ).toTenthInteger();
      directPointTenthSum += directTenth;
      return {
        slotNo,
        tiePriorityOrder: seatOrder,
        rawScoreAmount: null,
        directPointTenth: directTenth,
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

    if (inputMode === 'raw') {
      const expectedSum = (startScoreAmount ?? 0) * 4;
      if (rawScoreSum !== expectedSum) {
        throw new ApiError(
          400,
          'RAW_SCORE_SUM_MISMATCH',
          `半荘4人の素点合計が持ち点×4（${expectedSum}）と一致しません。`,
        );
      }
      for (let i = 0; i < pendingBustedChecks.length; i += 1) {
        const check = pendingBustedChecks[i]!;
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
    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i]!;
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
