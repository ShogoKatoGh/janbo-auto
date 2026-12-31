import type { GameFormatCode } from '../../../src/domain/GameFormat.js';
import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import type {
  SettledTransferKey,
  ToggleTransferDecision,
} from '../domain/CloudSessionDomainModel.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import type {
  GameSessionSnapshot,
  SessionHalfGameItem,
  SessionParticipantItem,
} from './GameSessionSnapshot.js';
import type { ScoringRuleSpec } from './ScoringRuleSpec.js';
import { ParticipantSlotNo } from './ParticipantSlotNo.js';
import { SessionHalfGameInput } from './SessionHalfGameInput.js';
import type { ResolvedParticipantAllocation } from './SessionParticipantInputList.js';

const ACTIVE_SESSION_LOCK_GUARD = `EXISTS (
  SELECT 1
    FROM T_GAME_SESSION guard_s
   WHERE guard_s.GAME_SESSION_ID = ?
     AND guard_s.SESSION_STATUS = 'ACTIVE'
     AND guard_s.LOCK_VERSION = ?
)`;

const ALLOWED_FEE_SPLIT_TYPES = new Set<'equal' | 'games' | 'last' | 'top' | 'manual'>([
  'equal',
  'games',
  'last',
  'top',
  'manual',
]);

/**
 * 対局更新コマンド1件分の検証・共有ドメイン精算（RULE-00100-015）および D1 原子的バッチ SQL 群（全ステートメントに ACTIVE かつ LOCK_VERSION 前提ガード付与）を構築する結果クラス。
 */
export class SessionMutationPlan {
  private readonly gameSessionId: string;
  private readonly expectedLockVersion: number;
  private readonly nowIso: string;
  private readonly sqlStatements: SqlStatementInput[];

  /**
   * 対象対局 ID・期待楽観ロックバージョン・監査日時を保持する更新計画を生成する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param nowIso 更新基準 UTC 日時文字列
   */
  constructor(gameSessionId: string, expectedLockVersion: number, nowIso: string) {
    this.gameSessionId = gameSessionId;
    this.expectedLockVersion = expectedLockVersion;
    this.nowIso = nowIso;
    this.sqlStatements = [];
  }

  /**
   * RULE-00100-015 により失効したポイント移動完了レコードの削除 SQL 群を追記する。
   *
   * @param obsoleteKeys 削除対象の移動ペア一覧
   */
  appendObsoleteSettledTransferDeletions(obsoleteKeys: readonly SettledTransferKey[]): void {
    for (let i = 0; i < obsoleteKeys.length; i += 1) {
      const key = obsoleteKeys[i]!;
      this.sqlStatements.push({
        sql: `DELETE FROM T_SETTLED_TRANSFER
               WHERE ${ACTIVE_SESSION_LOCK_GUARD}
                 AND GAME_SESSION_ID = ?
                 AND FROM_SLOT_NO = ?
                 AND TO_SLOT_NO = ?`,
        bindings: [
          this.gameSessionId,
          this.expectedLockVersion,
          this.gameSessionId,
          key.fromSlotNo,
          key.toSlotNo,
        ],
      });
    }
  }

  /**
   * UPDATE_SETTINGS の参加者除外（関連招待削除後に枠削除）および新規参加者追加の SQL 群を追記する。
   *
   * @param removedSlotNos 除外対象枠番号一覧
   * @param addedParticipants 追加対象参加者一覧
   */
  appendParticipantDiff(
    removedSlotNos: readonly number[],
    addedParticipants: readonly ResolvedParticipantAllocation[],
  ): void {
    for (let i = 0; i < removedSlotNos.length; i += 1) {
      const slotNo = removedSlotNos[i]!;
      this.sqlStatements.push({
        sql: `DELETE FROM T_SESSION_INVITE
               WHERE ${ACTIVE_SESSION_LOCK_GUARD}
                 AND GAME_SESSION_ID = ?
                 AND PARTICIPANT_SLOT_NO = ?`,
        bindings: [this.gameSessionId, this.expectedLockVersion, this.gameSessionId, slotNo],
      });
      this.sqlStatements.push({
        sql: `DELETE FROM T_GAME_PARTICIPANT
               WHERE ${ACTIVE_SESSION_LOCK_GUARD}
                 AND GAME_SESSION_ID = ?
                 AND PARTICIPANT_SLOT_NO = ?`,
        bindings: [this.gameSessionId, this.expectedLockVersion, this.gameSessionId, slotNo],
      });
    }

    for (let i = 0; i < addedParticipants.length; i += 1) {
      const p = addedParticipants[i]!;
      this.sqlStatements.push({
        sql: `INSERT INTO T_GAME_PARTICIPANT (
                GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE,
                USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID,
                PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT,
                TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              )
              SELECT ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?
               WHERE ${ACTIVE_SESSION_LOCK_GUARD}`,
        bindings: [
          this.gameSessionId,
          p.slotNo,
          p.participantType,
          p.userId,
          p.ownerUserId,
          p.guestPlayerId,
          p.displayName,
          this.nowIso,
          this.nowIso,
          this.gameSessionId,
          this.expectedLockVersion,
        ],
      });
    }
  }

  /**
   * UPDATE_SETTINGS 用の T_GAME_SESSION 設定列更新＋LOCK_VERSION インクリメント SQL を最終ステートメントとして追記する。
   *
   * @param settings 更新後の対局設定値群
   */
  appendSettingsHeaderUpdate(settings: {
    readonly gameDate: string;
    readonly gameFormatType: GameFormatCode;
    readonly memoText: string;
    readonly inputModeType: 'raw' | 'point';
    readonly scoringRuleId: string | null;
    readonly appliedRule: ScoringRuleSpec | null;
    readonly shareScopeType: 'PRIVATE' | 'SHARED';
  }): void {
    const r = settings.appliedRule;
    this.sqlStatements.push({
      sql: `UPDATE T_GAME_SESSION
               SET GAME_DATE = ?,
                   GAME_FORMAT_TYPE = ?,
                   MEMO_TEXT = ?,
                   INPUT_MODE_TYPE = ?,
                   SCORING_RULE_ID = ?,
                   APPLIED_RULE_NAME = ?,
                   APPLIED_START_SCORE_AMOUNT = ?,
                   APPLIED_RETURN_SCORE_AMOUNT = ?,
                   APPLIED_UMA_1ST_TENTH = ?,
                   APPLIED_UMA_2ND_TENTH = ?,
                   APPLIED_UMA_3RD_TENTH = ?,
                   APPLIED_UMA_4TH_TENTH = ?,
                   APPLIED_ROUNDING_UNIT_AMOUNT = ?,
                   APPLIED_ROUNDING_METHOD_TYPE = ?,
                   APPLIED_TIE_RULE_TYPE = ?,
                   APPLIED_TOBI_ENABLED_FLG = ?,
                   APPLIED_TOBI_BONUS_TENTH = ?,
                   APPLIED_HAKOSHITA_FLG = ?,
                   APPLIED_YAKITORI_ENABLED_FLG = ?,
                   APPLIED_YAKITORI_PENALTY_TENTH = ?,
                   APPLIED_YAKITORI_MODE_TYPE = ?,
                   SHARE_SCOPE_TYPE = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE GAME_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [
        settings.gameDate,
        settings.gameFormatType,
        settings.memoText,
        settings.inputModeType,
        settings.scoringRuleId,
        r === null ? null : r.ruleName,
        r === null ? null : r.startScoreAmount,
        r === null ? null : r.returnScoreAmount,
        r === null ? null : r.uma1stTenth,
        r === null ? null : r.uma2ndTenth,
        r === null ? null : r.uma3rdTenth,
        r === null ? null : r.uma4thTenth,
        r === null ? null : r.roundingUnitAmount,
        r === null ? null : r.roundingMethodType,
        r === null ? null : r.tieRuleType,
        r === null ? null : r.tobiEnabled ? 1 : 0,
        r === null ? null : r.tobiBonusTenth,
        r === null ? null : r.hakoshita ? 1 : 0,
        r === null ? null : r.yakitoriEnabled ? 1 : 0,
        r === null ? null : r.yakitoriPenaltyTenth,
        r === null ? null : r.yakitoriModeType,
        settings.shareScopeType,
        this.nowIso,
        this.gameSessionId,
        this.expectedLockVersion,
      ],
    });
  }

  /**
   * UPDATE_RATES（換算単価・チップ単価更新および RULE-00100-015 移動完了同期）の更新計画を構築する。
   *
   * @param current 更新前の対局スナップショット
   * @param payload コマンドペイロード
   */
  planUpdateRates(current: GameSessionSnapshot, payload: JsonRequestBody): void {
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

    const obsoleteTransfers = current
      .toDomainModel({
        pointRateAmount: nextPointRate,
        chipRateAmount: nextChipRate,
      })
      .findObsoleteSettledTransfers();

    this.appendObsoleteSettledTransferDeletions(obsoleteTransfers);
    this.sqlStatements.push({
      sql: `UPDATE T_GAME_SESSION
               SET POINT_RATE_AMOUNT = ?,
                   CHIP_RATE_AMOUNT = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE GAME_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [
        nextPointRate,
        nextChipRate,
        this.nowIso,
        this.gameSessionId,
        this.expectedLockVersion,
      ],
    });
  }

  /**
   * ADD_HALF_GAME（半荘追加・共有ドメイン検証・RULE-00100-015 移動完了同期）の更新計画を構築する。
   *
   * @param current 更新前の対局スナップショット
   * @param payload コマンドペイロード
   */
  planAddHalfGame(current: GameSessionSnapshot, payload: JsonRequestBody): void {
    const halfGameInput = new SessionHalfGameInput(payload, current, false);
    if (current.findHalfGameById(halfGameInput.halfGameId) !== null) {
      throw new ApiError(
        409,
        'HALF_GAME_ID_ALREADY_EXISTS',
        `同じ ID の半荘が既に登録されています: ${halfGameInput.halfGameId}`,
      );
    }
    const nextHalfGameNo = current.halfGames.length + 1;
    const nextHalfGames = [
      ...current.halfGames,
      halfGameInput.toSessionHalfGameItem(nextHalfGameNo, 1),
    ];
    const obsoleteTransfers = current
      .toDomainModel({ halfGames: nextHalfGames })
      .findObsoleteSettledTransfers();

    this.sqlStatements.push({
      sql: `INSERT INTO T_HALF_GAME (
              GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION,
              SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
            )
            SELECT ?, ?, ?, 1, ?, ?
             WHERE ${ACTIVE_SESSION_LOCK_GUARD}`,
      bindings: [
        this.gameSessionId,
        nextHalfGameNo,
        halfGameInput.halfGameId,
        this.nowIso,
        this.nowIso,
        this.gameSessionId,
        this.expectedLockVersion,
      ],
    });
    this.appendHalfGameEntryInserts(nextHalfGameNo, halfGameInput);
    this.appendObsoleteSettledTransferDeletions(obsoleteTransfers);
    this.appendSessionVersionBump();
  }

  /**
   * UPDATE_HALF_GAME（既存半荘編集・共有ドメイン検証・RULE-00100-015 移動完了同期）の更新計画を構築する。
   *
   * @param current 更新前の対局スナップショット
   * @param payload コマンドペイロード
   */
  planUpdateHalfGame(current: GameSessionSnapshot, payload: JsonRequestBody): void {
    const halfGameInput = new SessionHalfGameInput(payload, current, true);
    const target = current.findHalfGameById(halfGameInput.halfGameId);
    if (target === null) {
      throw new ApiError(404, 'HALF_GAME_NOT_FOUND', '指定された半荘が見つかりません。');
    }

    const nextHalfGames: SessionHalfGameItem[] = [];
    for (let i = 0; i < current.halfGames.length; i += 1) {
      const hg = current.halfGames[i]!;
      nextHalfGames.push(
        hg.halfGameId === target.halfGameId
          ? halfGameInput.toSessionHalfGameItem(target.halfGameNo, target.lockVersion + 1)
          : hg,
      );
    }
    const obsoleteTransfers = current
      .toDomainModel({ halfGames: nextHalfGames })
      .findObsoleteSettledTransfers();

    this.sqlStatements.push({
      sql: `DELETE FROM T_HALF_GAME_ENTRY
             WHERE ${ACTIVE_SESSION_LOCK_GUARD}
               AND GAME_SESSION_ID = ?
               AND HALF_GAME_NO = ?`,
      bindings: [
        this.gameSessionId,
        this.expectedLockVersion,
        this.gameSessionId,
        target.halfGameNo,
      ],
    });
    this.appendHalfGameEntryInserts(target.halfGameNo, halfGameInput);
    this.sqlStatements.push({
      sql: `UPDATE T_HALF_GAME
               SET LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE ${ACTIVE_SESSION_LOCK_GUARD}
               AND GAME_SESSION_ID = ?
               AND HALF_GAME_NO = ?`,
      bindings: [
        this.nowIso,
        this.gameSessionId,
        this.expectedLockVersion,
        this.gameSessionId,
        target.halfGameNo,
      ],
    });
    this.appendObsoleteSettledTransferDeletions(obsoleteTransfers);
    this.appendSessionVersionBump();
  }

  /**
   * DELETE_HALF_GAME（半荘削除・後続の昇順1件ずつ連番再採番＋ON UPDATE CASCADE・RULE-00100-015 移動完了同期）の更新計画を構築する。
   *
   * @param current 更新前の対局スナップショット
   * @param payload コマンドペイロード
   */
  planDeleteHalfGame(current: GameSessionSnapshot, payload: JsonRequestBody): void {
    const halfGameId = payload.requireString('halfGameId');
    const target = current.findHalfGameById(halfGameId);
    if (target === null) {
      throw new ApiError(404, 'HALF_GAME_NOT_FOUND', '指定された半荘が見つかりません。');
    }

    const subsequent = current.subsequentHalfGamesAfter(target.halfGameNo);
    const nextHalfGames: SessionHalfGameItem[] = [];
    for (let i = 0; i < current.halfGames.length; i += 1) {
      const hg = current.halfGames[i]!;
      if (hg.halfGameNo < target.halfGameNo) {
        nextHalfGames.push(hg);
      } else if (hg.halfGameNo > target.halfGameNo) {
        nextHalfGames.push({
          halfGameNo: hg.halfGameNo - 1,
          halfGameId: hg.halfGameId,
          lockVersion: hg.lockVersion,
          entries: hg.entries,
        });
      }
    }
    const obsoleteTransfers = current
      .toDomainModel({ halfGames: nextHalfGames })
      .findObsoleteSettledTransfers();

    this.sqlStatements.push({
      sql: `DELETE FROM T_HALF_GAME_ENTRY
             WHERE ${ACTIVE_SESSION_LOCK_GUARD}
               AND GAME_SESSION_ID = ?
               AND HALF_GAME_NO = ?`,
      bindings: [
        this.gameSessionId,
        this.expectedLockVersion,
        this.gameSessionId,
        target.halfGameNo,
      ],
    });
    this.sqlStatements.push({
      sql: `DELETE FROM T_HALF_GAME
             WHERE ${ACTIVE_SESSION_LOCK_GUARD}
               AND GAME_SESSION_ID = ?
               AND HALF_GAME_NO = ?`,
      bindings: [
        this.gameSessionId,
        this.expectedLockVersion,
        this.gameSessionId,
        target.halfGameNo,
      ],
    });
    for (let i = 0; i < subsequent.length; i += 1) {
      const hg = subsequent[i]!;
      this.sqlStatements.push({
        sql: `UPDATE T_HALF_GAME
                 SET HALF_GAME_NO = ?,
                     SYS_UPDATED_DATETIME = ?
               WHERE ${ACTIVE_SESSION_LOCK_GUARD}
                 AND GAME_SESSION_ID = ?
                 AND HALF_GAME_NO = ?`,
        bindings: [
          hg.halfGameNo - 1,
          this.nowIso,
          this.gameSessionId,
          this.expectedLockVersion,
          this.gameSessionId,
          hg.halfGameNo,
        ],
      });
    }
    this.appendObsoleteSettledTransferDeletions(obsoleteTransfers);
    this.appendSessionVersionBump();
  }

  /**
   * UPDATE_CHIPS（全参加者のチップ増減枚数一括更新および RULE-00100-015 移動完了同期）の更新計画を構築する。
   *
   * @param current 更新前の対局スナップショット
   * @param payload コマンドペイロード
   */
  planUpdateChips(current: GameSessionSnapshot, payload: JsonRequestBody): void {
    const chipBySlot = new Map<number, number>();
    const updates = payload.requireMappedArray('participants', (rawItem) => {
      const itemBody = new JsonRequestBody(rawItem);
      const slotNo = itemBody.requireInteger('slotNo', ParticipantSlotNo.MIN_SLOT_NO);
      if (slotNo > ParticipantSlotNo.MAX_SLOT_NO || !current.hasParticipantSlot(slotNo)) {
        throw new ApiError(
          400,
          'INVALID_PARTICIPANTS',
          `対局未参加の枠番号が指定されました: ${slotNo}`,
        );
      }
      if (chipBySlot.has(slotNo)) {
        throw new ApiError(
          400,
          'DUPLICATE_PARTICIPANT',
          `チップ更新の枠番号が重複しています: ${slotNo}`,
        );
      }
      const rawCount = itemBody.requireInteger('chipDeltaCount');
      const normalizedCount = Object.is(rawCount, -0) ? 0 : rawCount;
      chipBySlot.set(slotNo, normalizedCount);
      return { slotNo, chipDeltaCount: normalizedCount };
    });

    if (chipBySlot.size !== current.participants.length) {
      throw new ApiError(
        400,
        'INVALID_CHIPS',
        '全参加メンバーのチップ増減枚数を過不足なく指定してください。',
      );
    }

    const nextParticipants: SessionParticipantItem[] = [];
    for (let i = 0; i < current.participants.length; i += 1) {
      const p = current.participants[i]!;
      nextParticipants.push({
        ...p,
        chipDeltaCount: chipBySlot.get(p.slotNo)!,
      });
    }

    const obsoleteTransfers = current
      .toDomainModel({ participants: nextParticipants })
      .findObsoleteSettledTransfers();

    for (let i = 0; i < updates.length; i += 1) {
      const item = updates[i]!;
      this.sqlStatements.push({
        sql: `UPDATE T_GAME_PARTICIPANT
                 SET CHIP_DELTA_COUNT = ?,
                     SYS_UPDATED_DATETIME = ?
               WHERE ${ACTIVE_SESSION_LOCK_GUARD}
                 AND GAME_SESSION_ID = ?
                 AND PARTICIPANT_SLOT_NO = ?`,
        bindings: [
          item.chipDeltaCount,
          this.nowIso,
          this.gameSessionId,
          this.expectedLockVersion,
          this.gameSessionId,
          item.slotNo,
        ],
      });
    }
    this.appendObsoleteSettledTransferDeletions(obsoleteTransfers);
    this.appendSessionVersionBump();
  }

  /**
   * UPDATE_TABLE_FEES（場代割り勘方式・場代立替・手動場代負担更新および RULE-00100-015 移動完了同期）の更新計画を構築する。
   *
   * @param current 更新前の対局スナップショット
   * @param payload コマンドペイロード
   */
  planUpdateTableFees(current: GameSessionSnapshot, payload: JsonRequestBody): void {
    const hasSplitType = payload.hasDefined('tableFeeSplitType');
    const nextSplitType = hasSplitType
      ? payload.requireAllowedString(
          'tableFeeSplitType',
          ALLOWED_FEE_SPLIT_TYPES,
          'INVALID_FEE_SPLIT_MODE',
          '場代割り勘方式が不正です。',
        )
      : current.tableFeeSplitType;

    const hasParticipants = payload.hasDefined('participants');
    if (!hasSplitType && !hasParticipants) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        'tableFeeSplitType または participants のいずれかを指定してください。',
      );
    }

    const feeUpdateBySlot = new Map<
      number,
      { readonly tableFeePaidAmount: number; readonly manualTableFeeAmount: number }
    >();
    if (hasParticipants) {
      const parsed = payload.requireMappedArray('participants', (rawItem) => {
        const itemBody = new JsonRequestBody(rawItem);
        const slotNo = itemBody.requireInteger('slotNo', ParticipantSlotNo.MIN_SLOT_NO);
        const existing = current.findParticipantBySlot(slotNo);
        if (slotNo > ParticipantSlotNo.MAX_SLOT_NO || existing === null) {
          throw new ApiError(
            400,
            'INVALID_PARTICIPANTS',
            `対局未参加の枠番号が指定されました: ${slotNo}`,
          );
        }
        if (feeUpdateBySlot.has(slotNo)) {
          throw new ApiError(
            400,
            'DUPLICATE_PARTICIPANT',
            `場代更新の枠番号が重複しています: ${slotNo}`,
          );
        }
        const hasPaid = itemBody.hasDefined('tableFeePaidAmount');
        const hasManual = itemBody.hasDefined('manualTableFeeAmount');
        if (!hasPaid && !hasManual) {
          throw new ApiError(
            400,
            'INVALID_REQUEST_FIELD',
            'tableFeePaidAmount または manualTableFeeAmount を指定してください。',
          );
        }
        const rawPaid = hasPaid
          ? itemBody.requireInteger('tableFeePaidAmount')
          : existing.tableFeePaidAmount;
        const rawManual = hasManual
          ? itemBody.requireInteger('manualTableFeeAmount', 0)
          : existing.manualTableFeeAmount;
        const nextValues = {
          tableFeePaidAmount: Object.is(rawPaid, -0) ? 0 : rawPaid,
          manualTableFeeAmount: Object.is(rawManual, -0) ? 0 : rawManual,
        };
        feeUpdateBySlot.set(slotNo, nextValues);
        return { slotNo, ...nextValues };
      });
      if (parsed.length === 0 && !hasSplitType) {
        throw new ApiError(
          400,
          'INVALID_REQUEST_FIELD',
          '場代更新対象が1件も指定されていません。',
        );
      }
    }

    const nextParticipants: SessionParticipantItem[] = [];
    for (let i = 0; i < current.participants.length; i += 1) {
      const p = current.participants[i]!;
      const updated = feeUpdateBySlot.get(p.slotNo);
      nextParticipants.push(
        updated === undefined
          ? p
          : {
              ...p,
              tableFeePaidAmount: updated.tableFeePaidAmount,
              manualTableFeeAmount: updated.manualTableFeeAmount,
            },
      );
    }

    const obsoleteTransfers = current
      .toDomainModel({
        tableFeeSplitType: nextSplitType,
        participants: nextParticipants,
      })
      .findObsoleteSettledTransfers();

    for (const [slotNo, updated] of feeUpdateBySlot.entries()) {
      this.sqlStatements.push({
        sql: `UPDATE T_GAME_PARTICIPANT
                 SET TABLE_FEE_PAID_AMOUNT = ?,
                     MANUAL_TABLE_FEE_AMOUNT = ?,
                     SYS_UPDATED_DATETIME = ?
               WHERE ${ACTIVE_SESSION_LOCK_GUARD}
                 AND GAME_SESSION_ID = ?
                 AND PARTICIPANT_SLOT_NO = ?`,
        bindings: [
          updated.tableFeePaidAmount,
          updated.manualTableFeeAmount,
          this.nowIso,
          this.gameSessionId,
          this.expectedLockVersion,
          this.gameSessionId,
          slotNo,
        ],
      });
    }
    this.appendObsoleteSettledTransferDeletions(obsoleteTransfers);
    this.sqlStatements.push({
      sql: `UPDATE T_GAME_SESSION
               SET TABLE_FEE_SPLIT_TYPE = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE GAME_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [
        nextSplitType,
        this.nowIso,
        this.gameSessionId,
        this.expectedLockVersion,
      ],
    });
  }

  /**
   * TOGGLE_SETTLED_TRANSFER（共有ドメインの現行移動明細照合と完了登録/解除）の更新計画を構築する。
   *
   * @param current 更新前の対局スナップショット
   * @param payload コマンドペイロード
   */
  planToggleSettledTransfer(current: GameSessionSnapshot, payload: JsonRequestBody): void {
    const fromSlotNo = payload.requireInteger('fromSlotNo', ParticipantSlotNo.MIN_SLOT_NO);
    const toSlotNo = payload.requireInteger('toSlotNo', ParticipantSlotNo.MIN_SLOT_NO);
    if (
      fromSlotNo > ParticipantSlotNo.MAX_SLOT_NO ||
      toSlotNo > ParticipantSlotNo.MAX_SLOT_NO ||
      !current.hasParticipantSlot(fromSlotNo) ||
      !current.hasParticipantSlot(toSlotNo) ||
      fromSlotNo === toSlotNo
    ) {
      throw new ApiError(
        400,
        'INVALID_SETTLED_TRANSFERS',
        '移動元および移動先の参加枠番号が不正です。',
      );
    }

    const decision: ToggleTransferDecision = current
      .toDomainModel()
      .resolveToggleTransfer(fromSlotNo, toSlotNo);

    this.sqlStatements.push({
      sql: `DELETE FROM T_SETTLED_TRANSFER
             WHERE ${ACTIVE_SESSION_LOCK_GUARD}
               AND GAME_SESSION_ID = ?
               AND FROM_SLOT_NO = ?
               AND TO_SLOT_NO = ?`,
      bindings: [
        this.gameSessionId,
        this.expectedLockVersion,
        this.gameSessionId,
        fromSlotNo,
        toSlotNo,
      ],
    });

    if (decision.action === 'SET') {
      this.sqlStatements.push({
        sql: `INSERT INTO T_SETTLED_TRANSFER (
                GAME_SESSION_ID, FROM_SLOT_NO, TO_SLOT_NO,
                TRANSFER_AMOUNT, COMPLETED_DATETIME,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              )
              SELECT ?, ?, ?, ?, ?, ?, ?
               WHERE ${ACTIVE_SESSION_LOCK_GUARD}`,
        bindings: [
          this.gameSessionId,
          fromSlotNo,
          toSlotNo,
          decision.transferAmount,
          this.nowIso,
          this.nowIso,
          this.nowIso,
          this.gameSessionId,
          this.expectedLockVersion,
        ],
      });
    }

    this.appendSessionVersionBump();
  }

  /**
   * DELETE_SESSION（STATE-T_GAME_SESSION-003: 閲覧共有無効化・OPEN 招待 REVOKED 化・論理削除）の更新計画を構築する。
   *
   * @param deletedUserId 論理削除実行ユーザー ID
   */
  planDeleteSession(deletedUserId: string): void {
    this.sqlStatements.push({
      sql: `UPDATE T_SESSION_PUBLIC_SHARE
               SET PUBLIC_ENABLED_FLG = 0,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE ${ACTIVE_SESSION_LOCK_GUARD}
               AND GAME_SESSION_ID = ?
               AND PUBLIC_ENABLED_FLG = 1`,
      bindings: [
        this.nowIso,
        this.gameSessionId,
        this.expectedLockVersion,
        this.gameSessionId,
      ],
    });

    this.sqlStatements.push({
      sql: `UPDATE T_SESSION_INVITE
               SET INVITE_STATUS = 'REVOKED',
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE ${ACTIVE_SESSION_LOCK_GUARD}
               AND GAME_SESSION_ID = ?
               AND INVITE_STATUS = 'OPEN'`,
      bindings: [
        this.nowIso,
        this.gameSessionId,
        this.expectedLockVersion,
        this.gameSessionId,
      ],
    });

    this.sqlStatements.push({
      sql: `UPDATE T_GAME_SESSION
               SET SESSION_STATUS = 'DELETED',
                   DELETED_USER_ID = ?,
                   DELETED_DATETIME = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE GAME_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [
        deletedUserId,
        this.nowIso,
        this.nowIso,
        this.gameSessionId,
        this.expectedLockVersion,
      ],
    });
  }

  /**
   * 対局形式に応じた半荘明細（4人セット: 4件 / 3人セット: 3件）の楽観ロックガード付き INSERT SQL 群を追記する。
   *
   * @param halfGameNo 所属半荘順番号
   * @param halfGameInput 検証済み半荘入力
   */
  appendHalfGameEntryInserts(halfGameNo: number, halfGameInput: SessionHalfGameInput): void {
    for (let i = 0; i < halfGameInput.entries.length; i += 1) {
      const entry = halfGameInput.entries[i]!;
      this.sqlStatements.push({
        sql: `INSERT INTO T_HALF_GAME_ENTRY (
                GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO,
                TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH,
                TOBI_TARGET_SLOT_NO, YAKITORI_FLG,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              )
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
               WHERE ${ACTIVE_SESSION_LOCK_GUARD}`,
        bindings: [
          this.gameSessionId,
          halfGameNo,
          entry.slotNo,
          entry.tiePriorityOrder,
          entry.rawScoreAmount,
          entry.directPointTenth,
          entry.tobiTargetSlotNo,
          entry.yakitori ? 1 : 0,
          this.nowIso,
          this.nowIso,
          this.gameSessionId,
          this.expectedLockVersion,
        ],
      });
    }
  }

  /**
   * T_GAME_SESSION.LOCK_VERSION のみインクリメントする最終ステートメントを追記する。
   */
  appendSessionVersionBump(): void {
    this.sqlStatements.push({
      sql: `UPDATE T_GAME_SESSION
               SET LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE GAME_SESSION_ID = ?
               AND SESSION_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [this.nowIso, this.gameSessionId, this.expectedLockVersion],
    });
  }

  /**
   * 構築済みの原子バッチ実行用 SQL ステートメント一覧を返す。
   *
   * @returns SQL ステートメント一覧
   */
  statements(): readonly SqlStatementInput[] {
    return this.sqlStatements;
  }
}
