import { ApiError } from '../errors/ApiError.js';
import type {
  ClaimPublicShareOutcome,
  PublicShareFriendStatus,
} from '../services/SessionPublicShareService.js';
import type { BootstrapSessionItem } from '../values/GameSessionSnapshot.js';

const ALLOWED_FRIEND_STATUSES = new Set<string>([
  'PENDING',
  'ACCEPTED',
  'REJECTED',
  'BLOCKED',
  'NONE',
  'SELF',
]);

/**
 * Durable Object ローカル SQLite または内部 HTTP 応答から復元した ClaimPublicShareOutcome の構造検証を担う結果クラス。
 */
export class RoomPublicShareClaimOutcomePacket {
  private readonly outcome: ClaimPublicShareOutcome;

  /**
   * 未検証の JSON 値から ClaimPublicShareOutcome の全必須項目・型・値域を厳格検証して保持する。
   * 構造破損時は 500 ROOM_STATE_CORRUPTED を即送出する。
   *
   * @param raw 未検証 JSON 値
   */
  constructor(raw: unknown) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームのゲスト枠参加結果データが破損しています。',
      );
    }
    const record = raw as Record<string, unknown>;
    const mutationId = record.mutationId;
    const claimedSlotNo = record.claimedSlotNo;
    const claimedDatetime = record.claimedDatetime;
    const friendStatus = record.friendStatus;
    const unclaimedPastSessionCount = record.unclaimedPastSessionCount;

    if (
      typeof mutationId !== 'string' ||
      mutationId.trim().length === 0 ||
      typeof claimedSlotNo !== 'number' ||
      !Number.isSafeInteger(claimedSlotNo) ||
      claimedSlotNo < 1 ||
      claimedSlotNo > 6 ||
      typeof claimedDatetime !== 'string' ||
      claimedDatetime.trim().length === 0 ||
      typeof friendStatus !== 'string' ||
      !ALLOWED_FRIEND_STATUSES.has(friendStatus) ||
      typeof unclaimedPastSessionCount !== 'number' ||
      !Number.isSafeInteger(unclaimedPastSessionCount) ||
      unclaimedPastSessionCount < 0
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームのゲスト枠参加結果ヘッダ構造が不正です。',
      );
    }

    const sessionRaw = record.session;
    if (typeof sessionRaw !== 'object' || sessionRaw === null || Array.isArray(sessionRaw)) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームのゲスト枠参加結果に正当な session オブジェクトが含まれていません。',
      );
    }
    const sessionRecord = sessionRaw as Record<string, unknown>;
    if (
      typeof sessionRecord.gameSessionId !== 'string' ||
      sessionRecord.gameSessionId.trim().length === 0 ||
      sessionRecord.sessionStatus !== 'ACTIVE' ||
      typeof sessionRecord.lockVersion !== 'number' ||
      !Number.isSafeInteger(sessionRecord.lockVersion) ||
      sessionRecord.lockVersion < 1 ||
      !Array.isArray(sessionRecord.participants) ||
      !Array.isArray(sessionRecord.halfGames) ||
      !Array.isArray(sessionRecord.settledTransfers)
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームのゲスト枠参加結果の session スナップショット構造が破損しています。',
      );
    }

    const issuedUserRaw = record.issuedUser;
    if (
      typeof issuedUserRaw !== 'object' ||
      issuedUserRaw === null ||
      Array.isArray(issuedUserRaw)
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームのゲスト枠参加結果に正当な issuedUser オブジェクトが含まれていません。',
      );
    }
    const issuedUserRecord = issuedUserRaw as Record<string, unknown>;
    if (
      typeof issuedUserRecord.userId !== 'string' ||
      issuedUserRecord.userId.trim().length === 0 ||
      typeof issuedUserRecord.friendCode !== 'string' ||
      issuedUserRecord.friendCode.trim().length === 0 ||
      typeof issuedUserRecord.displayName !== 'string' ||
      issuedUserRecord.displayName.trim().length === 0
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームのゲスト枠参加結果の issuedUser 構造が破損しています。',
      );
    }

    this.outcome = {
      mutationId,
      claimedSlotNo,
      claimedDatetime,
      session: sessionRaw as BootstrapSessionItem,
      issuedUser: {
        userId: issuedUserRecord.userId,
        friendCode: issuedUserRecord.friendCode,
        displayName: issuedUserRecord.displayName,
      },
      friendStatus: friendStatus as PublicShareFriendStatus,
      unclaimedPastSessionCount,
    };
  }

  /**
   * 検証済みの ClaimPublicShareOutcome を返す。
   *
   * @returns 検証済みゲスト枠参加確定結果
   */
  toOutcome(): ClaimPublicShareOutcome {
    return this.outcome;
  }
}
