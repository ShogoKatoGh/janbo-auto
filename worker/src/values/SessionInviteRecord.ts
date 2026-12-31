import { ApiError } from '../errors/ApiError.js';
import type { SessionOpenInviteItem } from './GameSessionSnapshot.js';
import { UtcTimestamp } from './UtcTimestamp.js';

/**
 * T_SESSION_INVITE.INVITE_STATUS の状態区分値。
 */
export type SessionInviteStatus = 'OPEN' | 'CLAIMED' | 'REVOKED' | 'EXPIRED';

/**
 * 招待リンクの有効性検証結果区分。
 */
export type SessionInviteAvailability = 'VALID' | 'NEEDS_EXPIRE';

/**
 * T_SESSION_INVITE と対象対局・参加枠・発行ユーザー結合クエリの生結果行構造。
 */
export interface RawSessionInviteDetailRow {
  readonly INVITE_TOKEN_HASH: string;
  readonly GAME_SESSION_ID: string;
  readonly PARTICIPANT_SLOT_NO: number;
  readonly ISSUED_USER_ID: string;
  readonly INVITE_STATUS: SessionInviteStatus;
  readonly CLAIMED_USER_ID: string | null;
  readonly EXPIRES_DATETIME: string;
  readonly CLAIMED_DATETIME: string | null;
  readonly LOCK_VERSION: number;
  readonly GAME_DATE: string;
  readonly SESSION_STATUS: 'ACTIVE' | 'DELETED';
  readonly SHARE_SCOPE_TYPE: 'PRIVATE' | 'SHARED';
  readonly PARTICIPANT_TYPE: 'USER' | 'GUEST' | 'WITHDRAWN';
  readonly PARTICIPANT_DISPLAY_NAME: string;
  readonly GUEST_OWNER_USER_ID: string | null;
  readonly GUEST_PLAYER_ID: string | null;
  readonly ISSUED_USER_FRIEND_CODE: string;
  readonly ISSUED_USER_DISPLAY_NAME: string;
}

/**
 * T_SESSION_INVITE の永続レコード1件と結合コンテキストを保持し、状態遷移（STATE-T_SESSION_INVITE-001〜008）・期限評価・排他判定を担う物クラス。
 */
export class SessionInviteRecord {
  readonly inviteTokenHash: string;
  readonly gameSessionId: string;
  readonly slotNo: number;
  readonly issuedUserId: string;
  readonly inviteStatus: SessionInviteStatus;
  readonly claimedUserId: string | null;
  readonly expiresDatetime: string;
  readonly claimedDatetime: string | null;
  readonly lockVersion: number;
  readonly gameDate: string;
  readonly sessionStatus: 'ACTIVE' | 'DELETED';
  readonly shareScopeType: 'PRIVATE' | 'SHARED';
  readonly participantType: 'USER' | 'GUEST' | 'WITHDRAWN';
  readonly participantDisplayName: string;
  readonly guestOwnerUserId: string | null;
  readonly guestPlayerId: string | null;
  readonly issuedUserFriendCode: string;
  readonly issuedUserDisplayName: string;

  /**
   * D1 結合クエリ結果行から対局招待レコードを生成する。
   *
   * @param row T_SESSION_INVITE と関連テーブルの結合クエリ結果行
   */
  constructor(row: RawSessionInviteDetailRow) {
    this.inviteTokenHash = row.INVITE_TOKEN_HASH;
    this.gameSessionId = row.GAME_SESSION_ID;
    this.slotNo = row.PARTICIPANT_SLOT_NO;
    this.issuedUserId = row.ISSUED_USER_ID;
    this.inviteStatus = row.INVITE_STATUS;
    this.claimedUserId = row.CLAIMED_USER_ID;
    this.expiresDatetime = row.EXPIRES_DATETIME;
    this.claimedDatetime = row.CLAIMED_DATETIME;
    this.lockVersion = row.LOCK_VERSION;
    this.gameDate = row.GAME_DATE;
    this.sessionStatus = row.SESSION_STATUS;
    this.shareScopeType = row.SHARE_SCOPE_TYPE;
    this.participantType = row.PARTICIPANT_TYPE;
    this.participantDisplayName = row.PARTICIPANT_DISPLAY_NAME;
    this.guestOwnerUserId = row.GUEST_OWNER_USER_ID;
    this.guestPlayerId = row.GUEST_PLAYER_ID;
    this.issuedUserFriendCode = row.ISSUED_USER_FRIEND_CODE;
    this.issuedUserDisplayName = row.ISSUED_USER_DISPLAY_NAME;
  }

  /**
   * 指定基準時刻において有効期限切れ（現在日時 >= EXPIRES_DATETIME）であるかを判定する（STATE-T_SESSION_INVITE-004）。
   *
   * @param now 判定基準 UTC 日時
   * @returns 有効期限に達している場合 true
   */
  isExpiredAt(now: UtcTimestamp): boolean {
    return now.isAtOrAfter(new UtcTimestamp(this.expiresDatetime));
  }

  /**
   * 招待確認・受取時点での状態・期限・対局有効性・枠種別を検証する（STATE-T_SESSION_INVITE-002 / 004 / 006〜008）。
   * 期限超過 OPEN の場合は遅延 EXPIRED 確定を促す 'NEEDS_EXPIRE' を返す。
   *
   * @param now 判定基準 UTC 日時
   * @returns 有効なら 'VALID'、遅延期限切れ確定が必要なら 'NEEDS_EXPIRE'
   */
  validateAvailableForInspectOrClaim(now: UtcTimestamp): SessionInviteAvailability {
    if (this.inviteStatus === 'CLAIMED') {
      throw new ApiError(
        409,
        'INVITE_ALREADY_CLAIMED',
        'この招待リンクは既に受け取られています。',
      );
    }
    if (this.inviteStatus === 'REVOKED') {
      throw new ApiError(410, 'INVITE_REVOKED', 'この招待リンクは取り消されています。');
    }
    if (this.inviteStatus === 'EXPIRED') {
      throw new ApiError(410, 'INVITE_EXPIRED', 'この招待リンクは有効期限が切れています。');
    }
    if (this.isExpiredAt(now)) {
      return 'NEEDS_EXPIRE';
    }
    if (this.sessionStatus === 'DELETED') {
      throw new ApiError(410, 'SESSION_DELETED', '対象の対局は既に削除されています。');
    }
    if (this.participantType !== 'GUEST') {
      throw new ApiError(
        409,
        'SLOT_NOT_GUEST',
        '対象の参加枠は既に引き継ぎ済みまたはゲスト枠ではありません。',
      );
    }
    return 'VALID';
  }

  /**
   * 招待取消時点での状態・期限・楽観ロックを検証する（STATE-T_SESSION_INVITE-003 / 004 / 006〜008）。
   * 期限超過 OPEN の場合は遅延 EXPIRED 確定を促す 'NEEDS_EXPIRE' を返す。
   *
   * @param now 判定基準 UTC 日時
   * @param baseVersion 任意の期待楽観ロックバージョン（null 時は検証省略）
   * @returns 取消可能なら 'VALID'、遅延期限切れ確定が必要なら 'NEEDS_EXPIRE'
   */
  validateRevokeAt(now: UtcTimestamp, baseVersion: number | null): SessionInviteAvailability {
    if (this.inviteStatus === 'CLAIMED') {
      throw new ApiError(
        409,
        'INVITE_ALREADY_CLAIMED',
        'この招待リンクは既に受け取られているため取り消せません。',
      );
    }
    if (this.inviteStatus === 'REVOKED') {
      throw new ApiError(410, 'INVITE_REVOKED', 'この招待リンクは既に取り消されています。');
    }
    if (this.inviteStatus === 'EXPIRED') {
      throw new ApiError(410, 'INVITE_EXPIRED', 'この招待リンクは有効期限が切れています。');
    }
    if (this.isExpiredAt(now)) {
      return 'NEEDS_EXPIRE';
    }
    this.assertLockVersion(baseVersion);
    return 'VALID';
  }

  /**
   * クライアント指定の baseVersion が現在レコードの LOCK_VERSION と一致するかを検証する。
   *
   * @param baseVersion 任意の期待楽観ロックバージョン（null 時は検証省略）
   */
  assertLockVersion(baseVersion: number | null): void {
    if (baseVersion !== null && this.lockVersion !== baseVersion) {
      throw this.toVersionConflictError();
    }
  }

  /**
   * 最新 OPEN 招待情報を同梱した楽観ロック競合（409 VERSION_CONFLICT）エラーを生成する。
   *
   * @returns 409 Conflict ApiError
   */
  toVersionConflictError(): ApiError {
    return new ApiError(
      409,
      'VERSION_CONFLICT',
      '招待リンクが他の端末で更新されています。最新状態を確認してください。',
      {
        currentVersion: this.lockVersion,
        invite: this.toOpenInviteItem(),
      },
    );
  }

  /**
   * 対局スナップショット互換の OPEN 招待情報オブジェクトを返す。
   *
   * @returns OPEN 招待項目構造
   */
  toOpenInviteItem(): SessionOpenInviteItem {
    return {
      slotNo: this.slotNo,
      issuedUserId: this.issuedUserId,
      inviteStatus: this.inviteStatus,
      expiresDatetime: this.expiresDatetime,
      lockVersion: this.lockVersion,
    };
  }
}
