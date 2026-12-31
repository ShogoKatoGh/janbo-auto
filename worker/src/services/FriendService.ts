import type { Clock } from '../clock/Clock.js';
import { ApiError } from '../errors/ApiError.js';
import type { FriendRelationRepository } from '../repositories/FriendRelationRepository.js';
import type { UserRecord, UserRepository } from '../repositories/UserRepository.js';
import { DisplayName } from '../values/DisplayName.js';
import { FriendCode } from '../values/FriendCode.js';
import type { BootstrapFriendItem } from '../values/FriendRelationList.js';
import type { FriendCounterpartProfile, FriendStatus } from '../values/FriendRelationRecord.js';

/**
 * フレンド申請に対する応答操作区分。
 */
export type FriendRespondAction = 'APPROVE' | 'REJECT';

/**
 * GET /api/v1/friends の一覧応答データ構造。
 */
export interface FriendListOutcome {
  readonly friends: readonly BootstrapFriendItem[];
  readonly pendingIncomingCount: number;
}

/**
 * GET /api/v1/friends?friendCode=... の検索応答データ構造。
 */
export interface FriendSearchOutcome {
  readonly user: FriendCounterpartProfile;
  readonly isSelf: boolean;
  readonly relationStatus: FriendStatus | null;
  readonly relation: BootstrapFriendItem | null;
}

/**
 * DELETE /api/v1/friends/:userId の応答データ構造。
 */
export interface FriendDeletionOutcome {
  readonly deleted: true;
  readonly counterpartUserId: string;
}

/**
 * POST /api/v1/friends/:userId/block の応答データ構造。
 */
export interface FriendBlockOutcome {
  readonly friend: BootstrapFriendItem;
  readonly cancelledGuestClaimCount: number;
}

/**
 * フレンド一覧取得・フレンドコード検索・申請/再申請・承認/拒否・取り下げ/解除・ブロック/解除を担うプログラムクラス。
 */
export class FriendService {
  private readonly userRepository: UserRepository;
  private readonly friendRelationRepository: FriendRelationRepository;
  private readonly clock: Clock;

  /**
   * ユーザーリポジトリ・フレンド関係リポジトリ・時計を保持するサービスを生成する。
   *
   * @param dependencies 依存リポジトリおよび時計
   */
  constructor(dependencies: {
    readonly userRepository: UserRepository;
    readonly friendRelationRepository: FriendRelationRepository;
    readonly clock: Clock;
  }) {
    this.userRepository = dependencies.userRepository;
    this.friendRelationRepository = dependencies.friendRelationRepository;
    this.clock = dependencies.clock;
  }

  /**
   * ログイン本人が関与する全フレンド関係一覧と自己宛て承認待ち件数を返す。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns フレンド一覧および承認待ち件数
   */
  async listFriends(authenticatedUser: UserRecord): Promise<FriendListOutcome> {
    const relations = await this.friendRelationRepository.listByUser(authenticatedUser.userId);
    return {
      friends: relations.toResponseItems(),
      pendingIncomingCount: relations.pendingIncomingCount(authenticatedUser.userId),
    };
  }

  /**
   * フレンドコード完全一致で ACTIVE ユーザーを検索し、プロフィールと現在の関係ステータスを返す。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param rawFriendCode 入力フレンドコード
   * @returns 相手プロフィールと現在の関係状態
   */
  async searchByFriendCode(
    authenticatedUser: UserRecord,
    rawFriendCode: string,
  ): Promise<FriendSearchOutcome> {
    const friendCode = new FriendCode(rawFriendCode);
    const targetUser = await this.userRepository.findByFriendCode(friendCode);
    if (targetUser === null || targetUser.userStatus !== 'ACTIVE') {
      throw new ApiError(
        404,
        'USER_NOT_FOUND',
        '指定されたフレンドコードのユーザーが見つかりません。',
      );
    }

    const isSelf = targetUser.userId === authenticatedUser.userId;
    const relation = isSelf
      ? null
      : await this.friendRelationRepository.findBetweenUsers(
          authenticatedUser.userId,
          targetUser.userId,
        );
    if (relation !== null && relation.isBlockedByCounterpart(authenticatedUser.userId)) {
      throw new ApiError(
        404,
        'USER_NOT_FOUND',
        '指定されたフレンドコードのユーザーが見つかりません。',
      );
    }

    return {
      user: {
        userId: targetUser.userId,
        friendCode: targetUser.friendCode,
        displayName: targetUser.displayName,
        userStatus: targetUser.userStatus,
      },
      isSelf,
      relationStatus: relation === null ? null : relation.friendStatus,
      relation: relation === null ? null : relation.toResponseItem(),
    };
  }

  /**
   * フレンドコード指定で新規フレンド申請（STATE-T_FRIEND_RELATION-001）または REJECTED からの再申請（006）を実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param rawFriendCode 相手フレンドコード
   * @returns 登録または再申請されたフレンド関係
   */
  async sendRequest(
    authenticatedUser: UserRecord,
    rawFriendCode: string,
  ): Promise<{ readonly friend: BootstrapFriendItem }> {
    const friendCode = new FriendCode(rawFriendCode);
    const targetUser = await this.userRepository.findByFriendCode(friendCode);
    if (targetUser === null || targetUser.userStatus !== 'ACTIVE') {
      throw new ApiError(
        404,
        'USER_NOT_FOUND',
        '指定されたフレンドコードのユーザーが見つかりません。',
      );
    }
    if (targetUser.userId === authenticatedUser.userId) {
      throw new ApiError(
        400,
        'SELF_FRIEND_REQUEST',
        '自分自身にフレンド申請することはできません。',
      );
    }

    const now = this.clock.now();
    const existing = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      targetUser.userId,
    );

    if (existing === null) {
      const created = await this.friendRelationRepository.createPendingIfAbsent(
        authenticatedUser.userId,
        targetUser.userId,
        now,
      );
      if (!created) {
        const latest = await this.friendRelationRepository.findBetweenUsers(
          authenticatedUser.userId,
          targetUser.userId,
        );
        if (latest !== null) {
          if (latest.isBlockedByCounterpart(authenticatedUser.userId)) {
            throw latest.toBlockedError();
          }
          latest.validateReapplyBy(authenticatedUser.userId);
          throw latest.toVersionConflictError();
        }
        throw new ApiError(
          503,
          'DB_UNAVAILABLE',
          'フレンド申請の登録状態を確認できませんでした。',
        );
      }
    } else {
      const direction = existing.validateReapplyBy(authenticatedUser.userId);
      const updated =
        direction === 'SAME_DIRECTION'
          ? await this.friendRelationRepository.reapplySameDirectionWithLock(
              existing.requesterUserId,
              existing.addresseeUserId,
              existing.lockVersion,
              now,
            )
          : await this.friendRelationRepository.reapplyReverseDirectionWithLock(
              existing.requesterUserId,
              existing.addresseeUserId,
              existing.lockVersion,
              now,
            );
      if (!updated) {
        const latest = await this.friendRelationRepository.findBetweenUsers(
          authenticatedUser.userId,
          targetUser.userId,
        );
        if (latest !== null) {
          if (latest.isBlockedByCounterpart(authenticatedUser.userId)) {
            throw latest.toBlockedError();
          }
          throw latest.toVersionConflictError();
        }
        throw new ApiError(
          409,
          'VERSION_CONFLICT',
          'フレンド関係が他の端末で更新されています。最新状態を確認してください。',
        );
      }
    }

    const saved = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      targetUser.userId,
    );
    if (saved === null) {
      throw new ApiError(
        503,
        'DB_UNAVAILABLE',
        '登録後のフレンド関係を取得できませんでした。',
      );
    }
    return { friend: saved.toResponseItem() };
  }

  /**
   * 申請先本人によるフレンド申請の承認（STATE-T_FRIEND_RELATION-002）または拒否（003）を実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param requesterUserId 申請元ユーザー ID
   * @param action 応答区分（APPROVE または REJECT）
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @returns 更新後フレンド関係
   */
  async respondToRequest(
    authenticatedUser: UserRecord,
    requesterUserId: string,
    action: FriendRespondAction,
    baseVersion: number,
  ): Promise<{ readonly friend: BootstrapFriendItem }> {
    if (requesterUserId === authenticatedUser.userId) {
      throw new ApiError(
        403,
        'FRIEND_RESPONSE_FORBIDDEN',
        '申請元本人は自身のフレンド申請を承認または拒否できません。',
      );
    }

    const existing = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      requesterUserId,
    );
    if (existing === null) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }

    existing.validateRespondBy(authenticatedUser.userId, baseVersion);

    const nextStatus = action === 'APPROVE' ? 'ACCEPTED' : 'REJECTED';
    const updated = await this.friendRelationRepository.respondPendingWithLock(
      existing.requesterUserId,
      existing.addresseeUserId,
      nextStatus,
      baseVersion,
      this.clock.now(),
    );
    const latest = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      requesterUserId,
    );
    if (latest === null) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }
    if (!updated) {
      if (latest.isBlockedByCounterpart(authenticatedUser.userId)) {
        throw latest.toBlockedError();
      }
      throw latest.toVersionConflictError();
    }
    return { friend: latest.toResponseItem() };
  }

  /**
   * 申請元本人による PENDING 申請取り下げ、または ACCEPTED 双方いずれかによるフレンド解除を物理削除で実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param counterpartUserId 相手ユーザー ID
   * @param baseVersion 任意の期待楽観ロックバージョン
   * @returns 削除確定結果
   */
  async removeFriendOrRequest(
    authenticatedUser: UserRecord,
    counterpartUserId: string,
    baseVersion: number | null,
  ): Promise<FriendDeletionOutcome> {
    const existing = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      counterpartUserId,
    );
    if (existing === null) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }

    const expectedStatus = existing.validateDeleteBy(authenticatedUser.userId, baseVersion);

    const deleted = await this.friendRelationRepository.deleteWithLock(
      existing.requesterUserId,
      existing.addresseeUserId,
      expectedStatus,
      existing.lockVersion,
    );
    if (!deleted) {
      const latest = await this.friendRelationRepository.findBetweenUsers(
        authenticatedUser.userId,
        counterpartUserId,
      );
      if (latest === null) {
        throw new ApiError(
          404,
          'FRIEND_RELATION_NOT_FOUND',
          '指定されたフレンド関係が見つかりません。',
        );
      }
      if (latest.isBlockedByCounterpart(authenticatedUser.userId)) {
        throw latest.toBlockedError();
      }
      throw latest.toVersionConflictError();
    }

    return {
      deleted: true,
      counterpartUserId,
    };
  }

  /**
   * 相手ユーザーをブロックし（STATE-T_FRIEND_RELATION-004 / 005）、ACCEPTED からの遷移時は二者間 PENDING 引き継ぎ申請を連動取消する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param counterpartUserId ブロック対象ユーザー ID
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @returns 更新後フレンド関係および連動取消された引き継ぎ申請件数
   */
  async blockUser(
    authenticatedUser: UserRecord,
    counterpartUserId: string,
    baseVersion: number,
  ): Promise<FriendBlockOutcome> {
    const existing = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      counterpartUserId,
    );
    if (existing === null) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }

    const transitionSource = existing.validateBlockBy(authenticatedUser.userId, baseVersion);
    const now = this.clock.now();

    let blocked: boolean;
    let cancelledGuestClaimCount: number;
    if (transitionSource === 'FROM_PENDING') {
      blocked = await this.friendRelationRepository.blockPendingWithLock(
        existing.requesterUserId,
        existing.addresseeUserId,
        authenticatedUser.userId,
        baseVersion,
        now,
      );
      cancelledGuestClaimCount = 0;
    } else {
      const result = await this.friendRelationRepository.blockAcceptedAndCancelClaimsWithLock(
        existing.requesterUserId,
        existing.addresseeUserId,
        authenticatedUser.userId,
        baseVersion,
        now,
      );
      blocked = result.blocked;
      cancelledGuestClaimCount = result.cancelledGuestClaimCount;
    }

    const latest = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      counterpartUserId,
    );
    if (latest === null) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }
    if (!blocked) {
      if (latest.isBlockedByCounterpart(authenticatedUser.userId)) {
        throw latest.toBlockedError();
      }
      throw latest.toVersionConflictError();
    }
    return {
      friend: latest.toResponseItem(),
      cancelledGuestClaimCount,
    };
  }

  /**
   * ブロック実行者本人によるブロック解除（STATE-T_FRIEND_RELATION-007: BLOCKED → REJECTED）を実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param counterpartUserId ブロック解除対象ユーザー ID
   * @param baseVersion 任意の期待楽観ロックバージョン
   * @returns 更新後フレンド関係
   */
  async unblockUser(
    authenticatedUser: UserRecord,
    counterpartUserId: string,
    baseVersion: number | null,
  ): Promise<{ readonly friend: BootstrapFriendItem }> {
    const existing = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      counterpartUserId,
    );
    if (existing === null) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }

    existing.validateUnblockBy(authenticatedUser.userId, baseVersion);

    const unblocked = await this.friendRelationRepository.unblockWithLock(
      existing.requesterUserId,
      existing.addresseeUserId,
      authenticatedUser.userId,
      existing.lockVersion,
      this.clock.now(),
    );
    const latest = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      counterpartUserId,
    );
    if (latest === null) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }
    if (!unblocked) {
      if (latest.isBlockedByCounterpart(authenticatedUser.userId)) {
        throw latest.toBlockedError();
      }
      throw latest.toVersionConflictError();
    }
    return { friend: latest.toResponseItem() };
  }

  /**
   * 成立済みフレンド（ACCEPTED）に対する自分専用別名の設定・解除を楽観ロック付きで実行する（STATE-T_FRIEND_RELATION-010 / 012 / 013 / RULE-CLD-005）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param counterpartUserId 相手フレンドユーザー ID
   * @param rawAliasName 設定する別名文字列（前後空白除去後 1〜16 文字）または解除時の null
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @returns 閲覧者本人側のみの別名を含む更新後フレンド関係
   */
  async updateAlias(
    authenticatedUser: UserRecord,
    counterpartUserId: string,
    rawAliasName: string | null,
    baseVersion: number,
  ): Promise<{ readonly friend: BootstrapFriendItem }> {
    const validatedAlias = rawAliasName === null ? null : new DisplayName(rawAliasName);
    if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        '項目 baseVersion は 1 以上の整数で指定してください。',
        { field: 'baseVersion' },
      );
    }
    if (counterpartUserId === authenticatedUser.userId) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }

    const existing = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      counterpartUserId,
    );
    if (existing === null) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }

    const ownerSide = existing.validateUpdateAliasBy(authenticatedUser.userId, baseVersion);

    const updated = await this.friendRelationRepository.updateAliasWithLock(
      existing.requesterUserId,
      existing.addresseeUserId,
      ownerSide,
      validatedAlias,
      baseVersion,
      this.clock.now(),
    );
    const latest = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      counterpartUserId,
    );
    if (latest === null) {
      throw new ApiError(
        404,
        'FRIEND_RELATION_NOT_FOUND',
        '指定されたフレンド関係が見つかりません。',
      );
    }
    if (!updated) {
      if (latest.isBlockedByCounterpart(authenticatedUser.userId)) {
        throw latest.toBlockedError();
      }
      if (latest.friendStatus !== 'ACCEPTED') {
        throw new ApiError(
          409,
          'INVALID_FRIEND_STATE_TRANSITION',
          'フレンド成立済み以外の関係には別名を設定または解除できません。',
          {
            currentStatus: latest.friendStatus,
            currentVersion: latest.lockVersion,
            friend: latest.toResponseItem(),
          },
        );
      }
      throw latest.toVersionConflictError();
    }
    return { friend: latest.toResponseItem() };
  }
}
