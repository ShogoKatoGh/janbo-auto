import type { GameFormat, GameFormatCode } from '../../../src/domain/GameFormat.js';
import {
  CloudSessionDomainModel,
  type CloudSessionDomainState,
} from '../domain/CloudSessionDomainModel.js';
import { ApiError } from '../errors/ApiError.js';
import { GameFormatType } from './GameFormatType.js';
import { ScoringRuleSpec } from './ScoringRuleSpec.js';

/**
 * T_GAME_SESSION テーブルのクエリ結果行構造。
 */
export interface RawGameSessionRow {
  readonly GAME_SESSION_ID: string;
  readonly GAME_DATE: string;
  readonly GAME_FORMAT_TYPE: string;
  readonly VENUE_NAME: string | null;
  readonly INPUT_MODE_TYPE: 'raw' | 'point';
  readonly SCORING_RULE_ID: string | null;
  readonly APPLIED_RULE_NAME: string | null;
  readonly APPLIED_START_SCORE_AMOUNT: number | null;
  readonly APPLIED_RETURN_SCORE_AMOUNT: number | null;
  readonly APPLIED_UMA_1ST_TENTH: number | null;
  readonly APPLIED_UMA_2ND_TENTH: number | null;
  readonly APPLIED_UMA_3RD_TENTH: number | null;
  readonly APPLIED_UMA_4TH_TENTH: number | null;
  readonly APPLIED_ROUNDING_UNIT_AMOUNT: number | null;
  readonly APPLIED_ROUNDING_METHOD_TYPE: string | null;
  readonly APPLIED_TIE_RULE_TYPE: string | null;
  readonly APPLIED_TOBI_ENABLED_FLG: number | null;
  readonly APPLIED_TOBI_BONUS_TENTH: number | null;
  readonly APPLIED_HAKOSHITA_FLG: number | null;
  readonly APPLIED_YAKITORI_ENABLED_FLG: number | null;
  readonly APPLIED_YAKITORI_PENALTY_TENTH: number | null;
  readonly APPLIED_YAKITORI_MODE_TYPE: string | null;
  readonly POINT_RATE_AMOUNT: number;
  readonly CHIP_RATE_AMOUNT: number;
  readonly TABLE_FEE_SPLIT_TYPE: 'equal' | 'games' | 'last' | 'top' | 'manual';
  readonly MEMO_TEXT: string;
  readonly SHARE_SCOPE_TYPE: 'PRIVATE' | 'SHARED';
  readonly SESSION_STATUS: 'ACTIVE' | 'DELETED';
  readonly CREATED_USER_ID: string;
  readonly DELETED_USER_ID: string | null;
  readonly DELETED_DATETIME: string | null;
  readonly LOCK_VERSION: number;
}

/**
 * T_GAME_PARTICIPANT テーブルのクエリ結果行構造。
 */
export interface RawGameParticipantRow {
  readonly GAME_SESSION_ID: string;
  readonly PARTICIPANT_SLOT_NO: number;
  readonly PARTICIPANT_TYPE: 'USER' | 'GUEST' | 'WITHDRAWN';
  readonly USER_ID: string | null;
  readonly OWNER_USER_ID: string | null;
  readonly GUEST_PLAYER_ID: string | null;
  readonly PARTICIPANT_DISPLAY_NAME: string;
  readonly CHIP_DELTA_COUNT: number;
  readonly TABLE_FEE_PAID_AMOUNT: number;
  readonly MANUAL_TABLE_FEE_AMOUNT: number;
}

/**
 * T_HALF_GAME テーブルのクエリ結果行構造。
 */
export interface RawHalfGameRow {
  readonly GAME_SESSION_ID: string;
  readonly HALF_GAME_NO: number;
  readonly HALF_GAME_ID: string;
  readonly LOCK_VERSION: number;
}

/**
 * T_HALF_GAME_ENTRY テーブルのクエリ結果行構造。
 */
export interface RawHalfGameEntryRow {
  readonly GAME_SESSION_ID: string;
  readonly HALF_GAME_NO: number;
  readonly PARTICIPANT_SLOT_NO: number;
  readonly TIE_PRIORITY_ORDER: number;
  readonly RAW_SCORE_AMOUNT: number | null;
  readonly DIRECT_POINT_TENTH: number | null;
  readonly TOBI_TARGET_SLOT_NO: number | null;
  readonly YAKITORI_FLG: number;
}

/**
 * T_SETTLED_TRANSFER テーブルのクエリ結果行構造。
 */
export interface RawSettledTransferRow {
  readonly GAME_SESSION_ID: string;
  readonly FROM_SLOT_NO: number;
  readonly TO_SLOT_NO: number;
  readonly TRANSFER_AMOUNT: number;
  readonly COMPLETED_DATETIME: string;
}

/**
 * T_SESSION_PUBLIC_SHARE テーブルのクエリ結果行構造。
 */
export interface RawSessionPublicShareRow {
  readonly GAME_SESSION_ID: string;
  readonly PUBLIC_TOKEN: string;
  readonly PUBLIC_ENABLED_FLG: number;
  readonly GUEST_JOIN_ENABLED_FLG: number;
  readonly TOKEN_ROTATED_DATETIME: string;
  readonly EXPIRES_DATETIME: string | null;
  readonly LOCK_VERSION: number;
}

/**
 * 対局時点ルールスナップショット応答構造。
 */
export interface AppliedRuleItem {
  readonly ruleName: string;
  readonly startScoreAmount: number;
  readonly returnScoreAmount: number;
  readonly uma1stTenth: number;
  readonly uma2ndTenth: number;
  readonly uma3rdTenth: number;
  readonly uma4thTenth: number | null;
  readonly roundingUnitAmount: number;
  readonly roundingMethodType: string;
  readonly tieRuleType: string;
  readonly tobiEnabled: boolean;
  readonly tobiBonusTenth: number;
  readonly hakoshita: boolean;
  readonly yakitoriEnabled: boolean;
  readonly yakitoriPenaltyTenth: number;
  readonly yakitoriModeType: string;
}

/**
 * 対局参加者1件の応答構造。
 */
export interface SessionParticipantItem {
  readonly slotNo: number;
  readonly participantType: 'USER' | 'GUEST' | 'WITHDRAWN';
  readonly userId: string | null;
  readonly ownerUserId: string | null;
  readonly guestPlayerId: string | null;
  readonly displayName: string;
  readonly chipDeltaCount: number;
  readonly tableFeePaidAmount: number;
  readonly manualTableFeeAmount: number;
}

/**
 * 半荘明細1件の応答構造。
 */
export interface SessionHalfGameEntryItem {
  readonly slotNo: number;
  readonly tiePriorityOrder: number;
  readonly rawScoreAmount: number | null;
  readonly directPointTenth: number | null;
  readonly tobiTargetSlotNo: number | null;
  readonly yakitori: boolean;
}

/**
 * 半荘1件の応答構造。
 */
export interface SessionHalfGameItem {
  readonly halfGameNo: number;
  readonly halfGameId: string;
  readonly lockVersion: number;
  readonly entries: readonly SessionHalfGameEntryItem[];
}

/**
 * ポイント移動完了1件の応答構造。
 */
export interface SettledTransferItem {
  readonly fromSlotNo: number;
  readonly toSlotNo: number;
  readonly transferAmount: number;
  readonly completedDatetime: string;
}

/**
 * 対局共有 URL 情報の応答構造。
 */
export interface SessionPublicShareItem {
  readonly publicToken: string;
  readonly publicEnabled: boolean;
  readonly guestJoinEnabled: boolean;
  readonly tokenRotatedDatetime: string;
  readonly expiresDatetime: string | null;
  readonly lockVersion: number;
}

/**
 * 公開閲覧 JSON API（GET /api/v1/public-shares/:publicToken）向けの個人情報非露出参加者構造。
 */
export interface PublicShareViewParticipantItem {
  readonly slotNo: number;
  readonly participantType: 'USER' | 'GUEST' | 'WITHDRAWN';
  readonly displayName: string;
  readonly chipDeltaCount: number;
  readonly tableFeePaidAmount: number;
  readonly manualTableFeeAmount: number;
}

/**
 * 公開閲覧 JSON API（GET /api/v1/public-shares/:publicToken）向けの個人情報非露出対局スナップショット構造。
 */
export interface PublicShareViewSessionItem {
  readonly gameSessionId: string;
  readonly gameDate: string;
  readonly gameFormatType: string;
  readonly venueName: string | null;
  readonly inputModeType: 'raw' | 'point';
  readonly appliedRule: AppliedRuleItem | null;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly tableFeeSplitType: 'equal' | 'games' | 'last' | 'top' | 'manual';
  readonly memoText: string;
  readonly shareScopeType: 'PRIVATE' | 'SHARED';
  readonly lockVersion: number;
  readonly participants: readonly PublicShareViewParticipantItem[];
  readonly halfGames: readonly SessionHalfGameItem[];
  readonly settledTransfers: readonly SettledTransferItem[];
}

/**
 * 公開共有 URL から参加可能な未引き継ぎゲスト枠の選択肢項目。
 */
export interface ClaimableGuestSlotItem {
  readonly slotNo: number;
  readonly displayName: string;
}

/**
 * bootstrap・対局一覧・対局詳細・対局更新・409 競合応答の単一正本となる対局一式レコード構造。
 */
export interface BootstrapSessionItem {
  readonly gameSessionId: string;
  readonly gameDate: string;
  readonly gameFormatType: GameFormatCode;
  readonly venueName: string | null;
  readonly inputModeType: 'raw' | 'point';
  readonly scoringRuleId: string | null;
  readonly appliedRule: AppliedRuleItem | null;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly tableFeeSplitType: 'equal' | 'games' | 'last' | 'top' | 'manual';
  readonly memoText: string;
  readonly shareScopeType: 'PRIVATE' | 'SHARED';
  readonly sessionStatus: 'ACTIVE';
  readonly createdUserId: string;
  readonly lockVersion: number;
  readonly participants: readonly SessionParticipantItem[];
  readonly halfGames: readonly SessionHalfGameItem[];
  readonly settledTransfers: readonly SettledTransferItem[];
  readonly publicShare: SessionPublicShareItem | null;
}

/**
 * D1 から読み取った1対局セッション一式を保持し、認可判定・活動実績判定・ドメイン連携・API 応答変換を担うヘッダ結果クラス。
 */
export class GameSessionSnapshot {
  readonly gameSessionId: string;
  readonly gameDate: string;
  readonly gameFormat: GameFormat;
  readonly gameFormatType: GameFormatCode;
  readonly venueName: string | null;
  readonly inputModeType: 'raw' | 'point';
  readonly scoringRuleId: string | null;
  readonly appliedRule: AppliedRuleItem | null;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly tableFeeSplitType: 'equal' | 'games' | 'last' | 'top' | 'manual';
  readonly memoText: string;
  readonly shareScopeType: 'PRIVATE' | 'SHARED';
  readonly sessionStatus: 'ACTIVE' | 'DELETED';
  readonly createdUserId: string;
  readonly deletedUserId: string | null;
  readonly deletedDatetime: string | null;
  readonly lockVersion: number;
  readonly participants: readonly SessionParticipantItem[];
  readonly halfGames: readonly SessionHalfGameItem[];
  readonly settledTransfers: readonly SettledTransferItem[];
  readonly publicShare: SessionPublicShareItem | null;

  /**
   * D1 の親・子テーブル結果行群から対局スナップショットを生成する。
   *
   * @param sessionRow T_GAME_SESSION 行
   * @param participantRows T_GAME_PARTICIPANT 行一覧
   * @param halfGameRows T_HALF_GAME 行一覧
   * @param entryRows T_HALF_GAME_ENTRY 行一覧
   * @param transferRows T_SETTLED_TRANSFER 行一覧
   * @param publicShareRow T_SESSION_PUBLIC_SHARE 行（未作成時 null）
   */
  constructor(
    sessionRow: RawGameSessionRow,
    participantRows: readonly RawGameParticipantRow[],
    halfGameRows: readonly RawHalfGameRow[],
    entryRows: readonly RawHalfGameEntryRow[],
    transferRows: readonly RawSettledTransferRow[],
    publicShareRow: RawSessionPublicShareRow | null,
  ) {
    const gameFormat = new GameFormatType(sessionRow.GAME_FORMAT_TYPE).toDomainFormat();
    this.gameSessionId = sessionRow.GAME_SESSION_ID;
    this.gameDate = sessionRow.GAME_DATE;
    this.gameFormat = gameFormat;
    this.gameFormatType = gameFormat.code();
    this.venueName = sessionRow.VENUE_NAME;
    this.inputModeType = sessionRow.INPUT_MODE_TYPE;
    this.scoringRuleId = sessionRow.SCORING_RULE_ID;
    this.appliedRule =
      sessionRow.INPUT_MODE_TYPE === 'raw'
        ? {
            ruleName: sessionRow.APPLIED_RULE_NAME!,
            startScoreAmount: sessionRow.APPLIED_START_SCORE_AMOUNT!,
            returnScoreAmount: sessionRow.APPLIED_RETURN_SCORE_AMOUNT!,
            uma1stTenth: sessionRow.APPLIED_UMA_1ST_TENTH!,
            uma2ndTenth: sessionRow.APPLIED_UMA_2ND_TENTH!,
            uma3rdTenth: sessionRow.APPLIED_UMA_3RD_TENTH!,
            uma4thTenth: sessionRow.APPLIED_UMA_4TH_TENTH,
            roundingUnitAmount: sessionRow.APPLIED_ROUNDING_UNIT_AMOUNT!,
            roundingMethodType: sessionRow.APPLIED_ROUNDING_METHOD_TYPE!,
            tieRuleType: sessionRow.APPLIED_TIE_RULE_TYPE!,
            tobiEnabled: sessionRow.APPLIED_TOBI_ENABLED_FLG === 1,
            tobiBonusTenth: sessionRow.APPLIED_TOBI_BONUS_TENTH!,
            hakoshita: sessionRow.APPLIED_HAKOSHITA_FLG === 1,
            yakitoriEnabled: sessionRow.APPLIED_YAKITORI_ENABLED_FLG === 1,
            yakitoriPenaltyTenth: sessionRow.APPLIED_YAKITORI_PENALTY_TENTH!,
            yakitoriModeType: sessionRow.APPLIED_YAKITORI_MODE_TYPE!,
          }
        : null;
    this.pointRateAmount = sessionRow.POINT_RATE_AMOUNT;
    this.chipRateAmount = sessionRow.CHIP_RATE_AMOUNT;
    this.tableFeeSplitType = sessionRow.TABLE_FEE_SPLIT_TYPE;
    this.memoText = sessionRow.MEMO_TEXT;
    this.shareScopeType = sessionRow.SHARE_SCOPE_TYPE;
    this.sessionStatus = sessionRow.SESSION_STATUS;
    this.createdUserId = sessionRow.CREATED_USER_ID;
    this.deletedUserId = sessionRow.DELETED_USER_ID;
    this.deletedDatetime = sessionRow.DELETED_DATETIME;
    this.lockVersion = sessionRow.LOCK_VERSION;

    const participants: SessionParticipantItem[] = [];
    for (let i = 0; i < participantRows.length; i += 1) {
      const p = participantRows[i]!;
      participants.push({
        slotNo: p.PARTICIPANT_SLOT_NO,
        participantType: p.PARTICIPANT_TYPE,
        userId: p.USER_ID,
        ownerUserId: p.OWNER_USER_ID,
        guestPlayerId: p.GUEST_PLAYER_ID,
        displayName: p.PARTICIPANT_DISPLAY_NAME,
        chipDeltaCount: p.CHIP_DELTA_COUNT,
        tableFeePaidAmount: p.TABLE_FEE_PAID_AMOUNT,
        manualTableFeeAmount: p.MANUAL_TABLE_FEE_AMOUNT,
      });
    }
    participants.sort((a, b) => a.slotNo - b.slotNo);
    this.participants = participants;

    const entriesByHalfGameNo = new Map<number, SessionHalfGameEntryItem[]>();
    for (let i = 0; i < entryRows.length; i += 1) {
      const e = entryRows[i]!;
      let list = entriesByHalfGameNo.get(e.HALF_GAME_NO);
      if (list === undefined) {
        list = [];
        entriesByHalfGameNo.set(e.HALF_GAME_NO, list);
      }
      list.push({
        slotNo: e.PARTICIPANT_SLOT_NO,
        tiePriorityOrder: e.TIE_PRIORITY_ORDER,
        rawScoreAmount: e.RAW_SCORE_AMOUNT,
        directPointTenth: e.DIRECT_POINT_TENTH,
        tobiTargetSlotNo: e.TOBI_TARGET_SLOT_NO,
        yakitori: e.YAKITORI_FLG === 1,
      });
    }

    const halfGames: SessionHalfGameItem[] = [];
    for (let i = 0; i < halfGameRows.length; i += 1) {
      const hg = halfGameRows[i]!;
      const entries = entriesByHalfGameNo.get(hg.HALF_GAME_NO) ?? [];
      entries.sort((a, b) => a.slotNo - b.slotNo);
      halfGames.push({
        halfGameNo: hg.HALF_GAME_NO,
        halfGameId: hg.HALF_GAME_ID,
        lockVersion: hg.LOCK_VERSION,
        entries,
      });
    }
    halfGames.sort((a, b) => a.halfGameNo - b.halfGameNo);
    this.halfGames = halfGames;

    const settledTransfers: SettledTransferItem[] = [];
    for (let i = 0; i < transferRows.length; i += 1) {
      const t = transferRows[i]!;
      settledTransfers.push({
        fromSlotNo: t.FROM_SLOT_NO,
        toSlotNo: t.TO_SLOT_NO,
        transferAmount: t.TRANSFER_AMOUNT,
        completedDatetime: t.COMPLETED_DATETIME,
      });
    }
    this.settledTransfers = settledTransfers;

    this.publicShare =
      publicShareRow === null
        ? null
        : {
            publicToken: publicShareRow.PUBLIC_TOKEN,
            publicEnabled: publicShareRow.PUBLIC_ENABLED_FLG === 1,
            guestJoinEnabled: publicShareRow.GUEST_JOIN_ENABLED_FLG === 1,
            tokenRotatedDatetime: publicShareRow.TOKEN_ROTATED_DATETIME,
            expiresDatetime: publicShareRow.EXPIRES_DATETIME,
            lockVersion: publicShareRow.LOCK_VERSION,
          };
  }

  /**
   * 指定ユーザーが本対局の参照・更新権限（参加 USER または PRIVATE 作成者）を持つかを判定する。
   *
   * @param userId 判定対象の認証済みユーザー ID
   * @returns 権限を持つ場合 true
   */
  isAuthorizedUser(userId: string): boolean {
    if (this.shareScopeType === 'PRIVATE' && this.createdUserId === userId) {
      return true;
    }
    for (let i = 0; i < this.participants.length; i += 1) {
      const participant = this.participants[i]!;
      if (participant.participantType === 'USER' && participant.userId === userId) {
        return true;
      }
    }
    return false;
  }

  /**
   * 本対局が論理削除済み（DELETED）かを判定する。
   *
   * @returns DELETED の場合 true
   */
  isDeleted(): boolean {
    return this.sessionStatus === 'DELETED';
  }

  /**
   * 本対局が有効状態（ACTIVE）かを判定する。
   *
   * @returns ACTIVE の場合 true
   */
  isActive(): boolean {
    return this.sessionStatus === 'ACTIVE';
  }

  /**
   * 本対局に半荘が1件以上登録されているかを判定する。
   *
   * @returns 半荘ありの場合 true
   */
  hasHalfGames(): boolean {
    return this.halfGames.length > 0;
  }

  /**
   * 指定参加枠番号が本対局に存在するかを判定する。
   *
   * @param slotNo 参加枠番号
   * @returns 存在する場合 true
   */
  hasParticipantSlot(slotNo: number): boolean {
    return this.findParticipantBySlot(slotNo) !== null;
  }

  /**
   * 指定参加枠が半荘参加または非ゼロのチップ・場代立替・手動場代負担の実績を持つかを判定する（RULE-00100-001）。
   *
   * @param slotNo 参加枠番号
   * @returns 実績を保持している場合 true
   */
  hasParticipantActivity(slotNo: number): boolean {
    const participant = this.findParticipantBySlot(slotNo);
    if (participant === null) {
      return false;
    }
    if (
      participant.chipDeltaCount !== 0 ||
      participant.tableFeePaidAmount !== 0 ||
      participant.manualTableFeeAmount !== 0
    ) {
      return true;
    }
    for (let i = 0; i < this.halfGames.length; i += 1) {
      const hg = this.halfGames[i]!;
      for (let j = 0; j < hg.entries.length; j += 1) {
        if (hg.entries[j]!.slotNo === slotNo) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * 参加枠番号から参加者情報を検索する。
   *
   * @param slotNo 参加枠番号
   * @returns 参加者情報（不在時 null）
   */
  findParticipantBySlot(slotNo: number): SessionParticipantItem | null {
    for (let i = 0; i < this.participants.length; i += 1) {
      const participant = this.participants[i]!;
      if (participant.slotNo === slotNo) {
        return participant;
      }
    }
    return null;
  }

  /**
   * ユーザー ID から既存の USER 参加者情報を検索する。
   *
   * @param userId ユーザー ID
   * @returns 参加者情報（不在時 null）
   */
  findParticipantByUserId(userId: string): SessionParticipantItem | null {
    for (let i = 0; i < this.participants.length; i += 1) {
      const participant = this.participants[i]!;
      if (participant.participantType === 'USER' && participant.userId === userId) {
        return participant;
      }
    }
    return null;
  }

  /**
   * 所有者ユーザー ID とゲスト ID の組から既存の GUEST 参加者情報を検索する。
   *
   * @param ownerUserId ゲスト所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @returns 参加者情報（不在時 null）
   */
  findParticipantByGuest(
    ownerUserId: string,
    guestPlayerId: string,
  ): SessionParticipantItem | null {
    for (let i = 0; i < this.participants.length; i += 1) {
      const participant = this.participants[i]!;
      if (
        participant.participantType === 'GUEST' &&
        participant.ownerUserId === ownerUserId &&
        participant.guestPlayerId === guestPlayerId
      ) {
        return participant;
      }
    }
    return null;
  }

  /**
   * 半荘 ID から既存半荘を検索する。
   *
   * @param halfGameId 半荘 ID
   * @returns 半荘情報（不在時 null）
   */
  findHalfGameById(halfGameId: string): SessionHalfGameItem | null {
    for (let i = 0; i < this.halfGames.length; i += 1) {
      const hg = this.halfGames[i]!;
      if (hg.halfGameId === halfGameId) {
        return hg;
      }
    }
    return null;
  }

  /**
   * 指定半荘順番号より後続の半荘一覧を半荘順番号昇順で返す（DELETE_HALF_GAME の1件ずつ再採番用）。
   *
   * @param deletedHalfGameNo 削除対象の半荘順番号
   * @returns 後続半荘一覧（昇順）
   */
  subsequentHalfGamesAfter(deletedHalfGameNo: number): readonly SessionHalfGameItem[] {
    const result: SessionHalfGameItem[] = [];
    for (let i = 0; i < this.halfGames.length; i += 1) {
      const hg = this.halfGames[i]!;
      if (hg.halfGameNo > deletedHalfGameNo) {
        result.push(hg);
      }
    }
    return result;
  }

  /**
   * 現在の凍結適用ルールを ScoringRuleSpec として返す。ポイント入力時は null を返す。
   *
   * @returns 凍結適用ルール仕様または null
   */
  appliedRuleAsSpec(): ScoringRuleSpec | null {
    if (this.appliedRule === null) {
      return null;
    }
    const r = this.appliedRule;
    return new ScoringRuleSpec({
      scoringRuleId: this.scoringRuleId ?? '__applied__',
      ruleName: r.ruleName,
      gameFormatType: this.gameFormatType,
      isPreset: false,
      startScoreAmount: r.startScoreAmount,
      returnScoreAmount: r.returnScoreAmount,
      uma1stTenth: r.uma1stTenth,
      uma2ndTenth: r.uma2ndTenth,
      uma3rdTenth: r.uma3rdTenth,
      uma4thTenth: r.uma4thTenth,
      roundingUnitAmount: r.roundingUnitAmount,
      roundingMethodType: r.roundingMethodType as 'none' | 'goshya' | 'round' | 'floor' | 'ceil',
      tieRuleType: r.tieRuleType as 'split' | 'seat',
      tobiEnabled: r.tobiEnabled,
      tobiBonusTenth: r.tobiBonusTenth,
      hakoshita: r.hakoshita,
      yakitoriEnabled: r.yakitoriEnabled,
      yakitoriPenaltyTenth: r.yakitoriPenaltyTenth,
      yakitoriModeType: r.yakitoriModeType as 'top' | 'split',
      displayOrder: 0,
      lockVersion: 1,
    });
  }

  /**
   * 現在状態（または任意の上書き更新後状態）から共有ドメイン連携モデルを生成する。
   *
   * @param overrides 更新後状態の任意上書き項目
   * @returns 共有ドメイン連携モデル
   */
  toDomainModel(overrides: Partial<CloudSessionDomainState> = {}): CloudSessionDomainModel {
    return new CloudSessionDomainModel({
      gameSessionId: overrides.gameSessionId ?? this.gameSessionId,
      gameDate: overrides.gameDate ?? this.gameDate,
      gameFormatType: overrides.gameFormatType ?? this.gameFormatType,
      memoText: overrides.memoText ?? this.memoText,
      inputModeType: overrides.inputModeType ?? this.inputModeType,
      scoringRuleId:
        overrides.scoringRuleId !== undefined ? overrides.scoringRuleId : this.scoringRuleId,
      appliedRule: overrides.appliedRule !== undefined ? overrides.appliedRule : this.appliedRule,
      pointRateAmount: overrides.pointRateAmount ?? this.pointRateAmount,
      chipRateAmount: overrides.chipRateAmount ?? this.chipRateAmount,
      tableFeeSplitType: overrides.tableFeeSplitType ?? this.tableFeeSplitType,
      participants: overrides.participants ?? this.participants,
      halfGames: overrides.halfGames ?? this.halfGames,
      settledTransfers: overrides.settledTransfers ?? this.settledTransfers,
    });
  }

  /**
   * 対局内の未引き継ぎゲスト枠（PARTICIPANT_TYPE = 'GUEST'）を参加枠番号昇順で返す。
   *
   * @returns 参加可能な未引き継ぎゲスト枠一覧
   */
  listClaimableGuestSlots(): readonly ClaimableGuestSlotItem[] {
    const result: ClaimableGuestSlotItem[] = [];
    for (let i = 0; i < this.participants.length; i += 1) {
      const p = this.participants[i]!;
      if (p.participantType === 'GUEST') {
        result.push({
          slotNo: p.slotNo,
          displayName: p.displayName,
        });
      }
    }
    return result;
  }

  /**
   * ACTIVE 対局を公開閲覧 JSON API（GET /api/v1/public-shares/:publicToken）向けの個人情報非露出構造へ変換して返す。
   * メールアドレス・フレンドコード・ユーザー ID・所有ユーザー ID・ゲスト ID・公開トークンは一切含めない。
   *
   * @returns 公開閲覧用対局スナップショット
   */
  toPublicViewItem(): PublicShareViewSessionItem {
    if (this.sessionStatus !== 'ACTIVE') {
      throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
    }
    const publicParticipants: PublicShareViewParticipantItem[] = [];
    for (let i = 0; i < this.participants.length; i += 1) {
      const p = this.participants[i]!;
      publicParticipants.push({
        slotNo: p.slotNo,
        participantType: p.participantType,
        displayName: p.displayName,
        chipDeltaCount: p.chipDeltaCount,
        tableFeePaidAmount: p.tableFeePaidAmount,
        manualTableFeeAmount: p.manualTableFeeAmount,
      });
    }
    return {
      gameSessionId: this.gameSessionId,
      gameDate: this.gameDate,
      gameFormatType: this.gameFormatType,
      venueName: this.venueName,
      inputModeType: this.inputModeType,
      appliedRule: this.appliedRule,
      pointRateAmount: this.pointRateAmount,
      chipRateAmount: this.chipRateAmount,
      tableFeeSplitType: this.tableFeeSplitType,
      memoText: this.memoText,
      shareScopeType: this.shareScopeType,
      lockVersion: this.lockVersion,
      participants: publicParticipants,
      halfGames: this.halfGames,
      settledTransfers: this.settledTransfers,
    };
  }

  /**
   * ACTIVE 対局を bootstrap・対局 CRUD・409 競合応答共通の BootstrapSessionItem 形式へ変換して返す。
   *
   * @returns 対局一式応答構造
   */
  toResponseItem(): BootstrapSessionItem {
    if (this.sessionStatus !== 'ACTIVE') {
      throw new ApiError(410, 'SESSION_DELETED', 'この対局は既に削除されています。');
    }
    return {
      gameSessionId: this.gameSessionId,
      gameDate: this.gameDate,
      gameFormatType: this.gameFormatType,
      venueName: this.venueName,
      inputModeType: this.inputModeType,
      scoringRuleId: this.scoringRuleId,
      appliedRule: this.appliedRule,
      pointRateAmount: this.pointRateAmount,
      chipRateAmount: this.chipRateAmount,
      tableFeeSplitType: this.tableFeeSplitType,
      memoText: this.memoText,
      shareScopeType: this.shareScopeType,
      sessionStatus: 'ACTIVE',
      createdUserId: this.createdUserId,
      lockVersion: this.lockVersion,
      participants: this.participants,
      halfGames: this.halfGames,
      settledTransfers: this.settledTransfers,
      publicShare: this.publicShare,
    };
  }
}
