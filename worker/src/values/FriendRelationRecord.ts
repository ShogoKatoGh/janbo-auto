import { ApiError } from '../errors/ApiError.js';
import type { UserStatus } from '../repositories/UserRepository.js';
import type { BootstrapFriendItem } from './FriendRelationList.js';

/**
 * T_FRIEND_RELATION.FRIEND_STATUS の状態区分値。
 */
export type FriendStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'BLOCKED';

/**
 * フレンド関係に対する再申請の方向区分。
 */
export type FriendReapplyDirection = 'SAME_DIRECTION' | 'REVERSE_DIRECTION';

/**
 * フレンド関係に対するブロック遷移元区分。
 */
export type FriendBlockTransitionSource = 'FROM_PENDING' | 'FROM_ACCEPTED';

/**
 * フレンド自分専用別名の更新対象側（申請元または申請先）区分。
 */
export type FriendAliasOwnerSide = 'REQUESTER' | 'ADDRESSEE';

/**
 * フレンド相手ユーザーの公開プロフィール構造。
 */
export interface FriendCounterpartProfile {
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
  readonly userStatus: UserStatus;
}

/**
 * T_FRIEND_RELATION と相手 M_USER 結合クエリの生結果行構造。
 */
export interface RawFriendRelationRow {
  readonly REQUESTER_USER_ID: string;
  readonly ADDRESSEE_USER_ID: string;
  readonly FRIEND_STATUS: FriendStatus;
  readonly BLOCKED_BY_USER_ID: string | null;
  readonly REQUESTED_DATETIME: string;
  readonly RESPONDED_DATETIME: string | null;
  readonly COUNTERPART_ALIAS_NAME: string | null;
  readonly LOCK_VERSION: number;
  readonly COUNTERPART_USER_ID: string;
  readonly COUNTERPART_FRIEND_CODE: string;
  readonly COUNTERPART_DISPLAY_NAME: string;
  readonly COUNTERPART_USER_STATUS: UserStatus;
}

/**
 * T_FRIEND_RELATION の永続レコード1件を保持し、状態遷移（STATE-T_FRIEND_RELATION-001〜013）および排他判定を担う物クラス。
 */
export class FriendRelationRecord {
  readonly requesterUserId: string;
  readonly addresseeUserId: string;
  readonly friendStatus: FriendStatus;
  readonly blockedByUserId: string | null;
  readonly requestedDatetime: string;
  readonly respondedDatetime: string | null;
  readonly counterpartAliasName: string | null;
  readonly lockVersion: number;
  readonly counterpartUser: FriendCounterpartProfile;

  /**
   * D1 結合クエリ結果行からフレンド関係レコードを生成する。
   *
   * @param row T_FRIEND_RELATION と M_USER の結合クエリ結果行
   */
  constructor(row: RawFriendRelationRow) {
    this.requesterUserId = row.REQUESTER_USER_ID;
    this.addresseeUserId = row.ADDRESSEE_USER_ID;
    this.friendStatus = row.FRIEND_STATUS;
    this.blockedByUserId = row.BLOCKED_BY_USER_ID;
    this.requestedDatetime = row.REQUESTED_DATETIME;
    this.respondedDatetime = row.RESPONDED_DATETIME;
    this.counterpartAliasName = row.COUNTERPART_ALIAS_NAME;
    this.lockVersion = row.LOCK_VERSION;
    this.counterpartUser = {
      userId: row.COUNTERPART_USER_ID,
      friendCode: row.COUNTERPART_FRIEND_CODE,
      displayName: row.COUNTERPART_DISPLAY_NAME,
      userStatus: row.COUNTERPART_USER_STATUS,
    };
  }

  /**
   * フレンド API・bootstrap 共通の応答項目オブジェクトを返す。
   * 閲覧者本人側が設定した別名（counterpartAliasName）のみを返し、相手側別名は露出しない。
   *
   * @returns フレンド関係1件応答構造
   */
  toResponseItem(): BootstrapFriendItem {
    return {
      requesterUserId: this.requesterUserId,
      addresseeUserId: this.addresseeUserId,
      friendStatus: this.friendStatus,
      blockedByUserId: this.blockedByUserId,
      requestedDatetime: this.requestedDatetime,
      respondedDatetime: this.respondedDatetime,
      counterpartAliasName: this.counterpartAliasName,
      lockVersion: this.lockVersion,
      counterpartUser: {
        userId: this.counterpartUser.userId,
        friendCode: this.counterpartUser.friendCode,
        displayName: this.counterpartUser.displayName,
        userStatus: this.counterpartUser.userStatus,
      },
    };
  }

  /**
   * 相手ユーザーからブロックされている状態（STATE-T_FRIEND_RELATION-010 の被ブロック側）かを判定する。
   *
   * @param actorUserId 判定対象ユーザー ID
   * @returns 相手からブロックされている場合 true
   */
  isBlockedByCounterpart(actorUserId: string): boolean {
    return this.friendStatus === 'BLOCKED' && this.blockedByUserId !== actorUserId;
  }

  /**
   * 被ブロック側への詳細非露出の 403 Forbidden（FRIEND_BLOCKED）エラーを生成する。
   *
   * @returns 403 Forbidden ApiError（details なし）
   */
  toBlockedError(): ApiError {
    return new ApiError(
      403,
      'FRIEND_BLOCKED',
      'ブロックされているためこの操作は実行できません。',
    );
  }

  /**
   * 最新フレンド関係スナップショットを同梱した楽観ロック競合（409 VERSION_CONFLICT）エラーを生成する。
   *
   * @returns 409 Conflict ApiError
   */
  toVersionConflictError(): ApiError {
    return new ApiError(
      409,
      'VERSION_CONFLICT',
      'フレンド関係が他の端末で更新されています。最新状態を確認してください。',
      {
        currentVersion: this.lockVersion,
        friend: this.toResponseItem(),
      },
    );
  }

  /**
   * クライアント指定の baseVersion が現在レコードの LOCK_VERSION と一致するかを検証する。
   *
   * @param baseVersion 任意の期待バージョン（null の場合は検証省略）
   */
  assertLockVersion(baseVersion: number | null): void {
    if (baseVersion !== null && this.lockVersion !== baseVersion) {
      throw this.toVersionConflictError();
    }
  }

  /**
   * 既存関係が存在する相手に対するフレンド再申請の可否と再申請方向を検証する（STATE-T_FRIEND_RELATION-006 / 010）。
   *
   * @param actorUserId 申請を実行するログインユーザー ID
   * @returns 同方向再申請か逆方向再申請かの区分
   */
  validateReapplyBy(actorUserId: string): FriendReapplyDirection {
    if (this.friendStatus === 'PENDING') {
      throw new ApiError(
        409,
        'FRIEND_REQUEST_ALREADY_PENDING',
        'このユーザーとは既にフレンド申請中です。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.friendStatus === 'ACCEPTED') {
      throw new ApiError(
        409,
        'ALREADY_FRIENDS',
        'このユーザーとは既にフレンド登録済みです。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.friendStatus === 'BLOCKED') {
      if (this.isBlockedByCounterpart(actorUserId)) {
        throw new ApiError(
          403,
          'FRIEND_BLOCKED',
          'このユーザーへのフレンド申請は許可されていません。',
        );
      }
      throw new ApiError(
        409,
        'FRIEND_BLOCKED_BY_SELF',
        'ブロック中のユーザーへはフレンド申請できません。先にブロックを解除してください。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.requesterUserId === actorUserId) {
      return 'SAME_DIRECTION';
    }
    return 'REVERSE_DIRECTION';
  }

  /**
   * フレンド申請への承認・拒否操作の可否および楽観ロックを検証する（STATE-T_FRIEND_RELATION-002 / 003 / 008 / 009 / 010 / 011）。
   *
   * @param actorUserId 応答を実行するログインユーザー ID
   * @param baseVersion 期待する楽観ロックバージョン
   */
  validateRespondBy(actorUserId: string, baseVersion: number): void {
    if (this.friendStatus === 'ACCEPTED') {
      throw new ApiError(
        409,
        'INVALID_FRIEND_STATE_TRANSITION',
        '既にフレンド成立済みのため承認・拒否操作は実行できません。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.friendStatus === 'REJECTED') {
      throw new ApiError(
        409,
        'INVALID_FRIEND_STATE_TRANSITION',
        '拒否済みの申請に対して承認・拒否操作は実行できません。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.friendStatus === 'BLOCKED') {
      if (this.isBlockedByCounterpart(actorUserId)) {
        throw this.toBlockedError();
      }
      throw new ApiError(
        409,
        'INVALID_FRIEND_STATE_TRANSITION',
        'ブロック中の関係に対して承認・拒否操作は実行できません。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.addresseeUserId !== actorUserId) {
      throw new ApiError(
        403,
        'FRIEND_RESPONSE_FORBIDDEN',
        '申請元本人は自身のフレンド申請を承認または拒否できません。',
      );
    }
    this.assertLockVersion(baseVersion);
  }

  /**
   * 申請取り下げ（PENDING・申請元本人）またはフレンド解除（ACCEPTED・双方いずれか）の可否および楽観ロックを検証する。
   *
   * @param actorUserId 削除を実行するログインユーザー ID
   * @param baseVersion 任意の期待楽観ロックバージョン
   * @returns 削除前提となる現在状態（PENDING または ACCEPTED）
   */
  validateDeleteBy(actorUserId: string, baseVersion: number | null): 'PENDING' | 'ACCEPTED' {
    if (this.friendStatus === 'BLOCKED') {
      if (this.isBlockedByCounterpart(actorUserId)) {
        throw this.toBlockedError();
      }
      throw new ApiError(
        409,
        'INVALID_FRIEND_STATE_TRANSITION',
        'ブロック中の関係は削除できません。ブロック解除を実行してください。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.friendStatus === 'REJECTED') {
      throw new ApiError(
        409,
        'INVALID_FRIEND_STATE_TRANSITION',
        '拒否済みのフレンド関係は削除できません。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.friendStatus === 'PENDING') {
      if (this.requesterUserId !== actorUserId) {
        throw new ApiError(
          403,
          'FRIEND_DELETE_FORBIDDEN',
          '申請先からは申請を取り下げられません。拒否またはブロックを実行してください。',
        );
      }
      this.assertLockVersion(baseVersion);
      return 'PENDING';
    }
    this.assertLockVersion(baseVersion);
    return 'ACCEPTED';
  }

  /**
   * ブロック実行の可否・遷移元区分および楽観ロックを検証する（STATE-T_FRIEND_RELATION-004 / 005 / 010）。
   *
   * @param actorUserId ブロックを実行するログインユーザー ID
   * @param baseVersion 期待する楽観ロックバージョン
   * @returns 遷移元区分（FROM_PENDING または FROM_ACCEPTED）
   */
  validateBlockBy(actorUserId: string, baseVersion: number): FriendBlockTransitionSource {
    if (this.friendStatus === 'BLOCKED') {
      if (this.isBlockedByCounterpart(actorUserId)) {
        throw this.toBlockedError();
      }
      throw new ApiError(
        409,
        'ALREADY_BLOCKED',
        'このユーザーは既にブロック済みです。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.friendStatus === 'REJECTED') {
      throw new ApiError(
        409,
        'INVALID_FRIEND_STATE_TRANSITION',
        '拒否済みの関係はブロックへ遷移できません。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.friendStatus === 'PENDING') {
      if (this.addresseeUserId !== actorUserId) {
        throw new ApiError(
          403,
          'FRIEND_BLOCK_FORBIDDEN',
          '申請中の相手をブロックできるのは申請先ユーザー本人のみです。',
        );
      }
      this.assertLockVersion(baseVersion);
      return 'FROM_PENDING';
    }
    this.assertLockVersion(baseVersion);
    return 'FROM_ACCEPTED';
  }

  /**
   * ブロック解除の可否および楽観ロックを検証する（STATE-T_FRIEND_RELATION-007 / 010）。
   *
   * @param actorUserId ブロック解除を実行するログインユーザー ID
   * @param baseVersion 任意の期待楽観ロックバージョン
   */
  validateUnblockBy(actorUserId: string, baseVersion: number | null): void {
    if (this.friendStatus !== 'BLOCKED') {
      throw new ApiError(
        409,
        'INVALID_FRIEND_STATE_TRANSITION',
        'ブロック状態ではないためブロック解除できません。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.isBlockedByCounterpart(actorUserId)) {
      throw new ApiError(
        403,
        'FRIEND_UNBLOCK_FORBIDDEN',
        'ブロックを実行したユーザー本人のみがブロックを解除できます。',
      );
    }
    this.assertLockVersion(baseVersion);
  }

  /**
   * 成立済みフレンドに対する自分専用別名の設定・解除可否、更新対象側および楽観ロックを検証する（STATE-T_FRIEND_RELATION-010 / 012 / 013）。
   *
   * @param actorUserId 別名更新を実行するログインユーザー ID
   * @param baseVersion 期待する楽観ロックバージョン
   * @returns 更新対象カラムに対応する役割側（REQUESTER または ADDRESSEE）
   */
  validateUpdateAliasBy(actorUserId: string, baseVersion: number): FriendAliasOwnerSide {
    if (this.friendStatus === 'BLOCKED') {
      if (this.isBlockedByCounterpart(actorUserId)) {
        throw this.toBlockedError();
      }
      throw new ApiError(
        409,
        'INVALID_FRIEND_STATE_TRANSITION',
        'ブロック中の関係には別名を設定または解除できません。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.friendStatus !== 'ACCEPTED') {
      throw new ApiError(
        409,
        'INVALID_FRIEND_STATE_TRANSITION',
        'フレンド成立済み以外の関係には別名を設定または解除できません。',
        {
          currentStatus: this.friendStatus,
          currentVersion: this.lockVersion,
          friend: this.toResponseItem(),
        },
      );
    }
    if (this.requesterUserId !== actorUserId && this.addresseeUserId !== actorUserId) {
      throw new ApiError(
        403,
        'FRIEND_ALIAS_FORBIDDEN',
        '当事者以外のフレンド関係に別名を設定または解除できません。',
      );
    }
    this.assertLockVersion(baseVersion);
    return this.requesterUserId === actorUserId ? 'REQUESTER' : 'ADDRESSEE';
  }
}
