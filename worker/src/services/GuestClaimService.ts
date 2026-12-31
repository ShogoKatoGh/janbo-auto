import type { Clock } from '../clock/Clock.js';
import type { GameSessionRoomGateway } from '../durable/GameSessionRoomGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { FriendRelationRepository } from '../repositories/FriendRelationRepository.js';
import type { GuestClaimRepository } from '../repositories/GuestClaimRepository.js';
import type { GuestPlayerRepository } from '../repositories/GuestPlayerRepository.js';
import type { UserRecord, UserRepository } from '../repositories/UserRepository.js';
import type { IdempotencyStore } from '../security/IdempotencyStore.js';
import type { BootstrapGuestClaimItem } from '../values/GuestClaimList.js';

/**
 * GET /api/v1/guest-claims の応答データ構造。
 */
export interface GuestClaimListOutcome {
  readonly guestClaims: readonly BootstrapGuestClaimItem[];
  readonly pendingIncomingCount: number;
}

/**
 * POST /api/v1/guest-claims の応答データ構造。
 */
export interface CreateGuestClaimOutcome {
  readonly mutationId: string;
  readonly claim: BootstrapGuestClaimItem;
}

/**
 * POST /api/v1/guest-claims/:claimId/approve の応答データ構造。
 */
export interface ApproveGuestClaimOutcome {
  readonly mutationId: string;
  readonly claim: BootstrapGuestClaimItem;
  readonly transferredSlotCount: number;
  readonly updatedSessionCount: number;
  readonly revokedInviteCount: number;
  readonly cancelledOtherClaimCount: number;
}

/**
 * POST /api/v1/guest-claims/:claimId/{reject,cancel} の応答データ構造。
 */
export interface TransitionGuestClaimOutcome {
  readonly claim: BootstrapGuestClaimItem;
}

/**
 * 過去ゲスト一括引き継ぎ申請（一覧・作成・承認・拒否・取消）の業務制御を担うプログラムクラス。
 */
export class GuestClaimService {
  private readonly guestClaimRepository: GuestClaimRepository;
  private readonly guestPlayerRepository: GuestPlayerRepository;
  private readonly friendRelationRepository: FriendRelationRepository;
  private readonly userRepository: UserRepository;
  private readonly idempotencyStore: IdempotencyStore;
  private readonly clock: Clock;
  private readonly roomGateway: GameSessionRoomGateway;

  /**
   * 引き継ぎ処理に必要なリポジトリ・冪等ストア・時計・DO ルームゲートウェイを保持するサービスを生成する。
   *
   * @param dependencies 依存リポジトリ・冪等ストア・時計・DO ルームゲートウェイ
   */
  constructor(dependencies: {
    readonly guestClaimRepository: GuestClaimRepository;
    readonly guestPlayerRepository: GuestPlayerRepository;
    readonly friendRelationRepository: FriendRelationRepository;
    readonly userRepository: UserRepository;
    readonly idempotencyStore: IdempotencyStore;
    readonly clock: Clock;
    readonly roomGateway: GameSessionRoomGateway;
  }) {
    this.guestClaimRepository = dependencies.guestClaimRepository;
    this.guestPlayerRepository = dependencies.guestPlayerRepository;
    this.friendRelationRepository = dependencies.friendRelationRepository;
    this.userRepository = dependencies.userRepository;
    this.idempotencyStore = dependencies.idempotencyStore;
    this.clock = dependencies.clock;
    this.roomGateway = dependencies.roomGateway;
  }

  /**
   * 本人が申請者または承認対象者となる過去ゲスト一括引き継ぎ申請一覧を返す（AUTH-CLD-005）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns 引き継ぎ申請一覧および自己宛て承認待ち件数
   */
  async listClaims(authenticatedUser: UserRecord): Promise<GuestClaimListOutcome> {
    const claims = await this.guestClaimRepository.listByUser(authenticatedUser.userId);
    return {
      guestClaims: claims.toResponseItems(),
      pendingIncomingCount: claims.pendingIncomingCount(authenticatedUser.userId),
    };
  }

  /**
   * 未引き継ぎゲストに対する過去ゲスト一括引き継ぎ申請を mutationId 冪等で作成する（STATE-T_GUEST_CLAIM_REQUEST-001 / RULE-CLD-010）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー（申請者・ゲスト所有者）
   * @param body 入力 JsonRequestBody
   * @returns 作成された申請結果
   */
  async createClaim(
    authenticatedUser: UserRecord,
    body: JsonRequestBody,
  ): Promise<CreateGuestClaimOutcome> {
    const guestPlayerId = body.requireString('guestPlayerId');
    const targetUserId = body.requireString('targetUserId');
    const mutationId = body.requireString('mutationId');

    const idempotencyKey = `guest-claim-create:${authenticatedUser.userId}:${mutationId}`;
    const cached = this.idempotencyStore.get<CreateGuestClaimOutcome>(idempotencyKey);
    if (cached !== null) {
      return cached;
    }

    if (targetUserId === authenticatedUser.userId) {
      throw new ApiError(
        400,
        'SELF_GUEST_CLAIM',
        '自分自身を過去ゲスト引き継ぎの対象に指定することはできません。',
      );
    }

    const guest = await this.guestPlayerRepository.findById(
      authenticatedUser.userId,
      guestPlayerId,
    );
    if (guest === null) {
      throw new ApiError(404, 'GUEST_NOT_FOUND', '指定されたゲストが見つかりません。');
    }
    if (guest.linkedUserId !== null) {
      throw new ApiError(
        409,
        'GUEST_ALREADY_LINKED',
        'このゲストは既に他のユーザーへ引き継ぎ済みです。',
      );
    }

    const targetUser = await this.userRepository.findById(targetUserId);
    if (targetUser === null || targetUser.userStatus !== 'ACTIVE') {
      throw new ApiError(404, 'USER_NOT_FOUND', '指定された対象ユーザーが見つかりません。');
    }

    const relation = await this.friendRelationRepository.findBetweenUsers(
      authenticatedUser.userId,
      targetUserId,
    );
    if (relation === null || relation.friendStatus !== 'ACCEPTED') {
      throw new ApiError(
        403,
        'FRIEND_REQUIRED',
        '過去ゲスト一括引き継ぎを申請できるのはフレンド登録済みの相手のみです。',
      );
    }

    const duplicate = await this.guestClaimRepository.findPendingDuplicate(
      authenticatedUser.userId,
      guestPlayerId,
      targetUserId,
    );
    if (duplicate !== null) {
      throw new ApiError(
        409,
        'GUEST_CLAIM_ALREADY_PENDING',
        '同じゲストと対象ユーザーに対する引き継ぎ申請が既に承認待ちです。',
        { claim: duplicate.toResponseItem() },
      );
    }

    const claimRequestId = crypto.randomUUID();
    const created = await this.guestClaimRepository.createPending({
      claimRequestId,
      ownerUserId: authenticatedUser.userId,
      guestPlayerId,
      targetUserId,
      now: this.clock.now(),
    });
    if (!created) {
      const latestDuplicate = await this.guestClaimRepository.findPendingDuplicate(
        authenticatedUser.userId,
        guestPlayerId,
        targetUserId,
      );
      if (latestDuplicate !== null) {
        throw new ApiError(
          409,
          'GUEST_CLAIM_ALREADY_PENDING',
          '同じゲストと対象ユーザーに対する引き継ぎ申請が既に承認待ちです。',
          { claim: latestDuplicate.toResponseItem() },
        );
      }
      const latestGuest = await this.guestPlayerRepository.findById(
        authenticatedUser.userId,
        guestPlayerId,
      );
      if (latestGuest === null) {
        throw new ApiError(404, 'GUEST_NOT_FOUND', '指定されたゲストが見つかりません。');
      }
      if (latestGuest.linkedUserId !== null) {
        throw new ApiError(
          409,
          'GUEST_ALREADY_LINKED',
          'このゲストは既に他のユーザーへ引き継ぎ済みです。',
        );
      }
      throw new ApiError(
        403,
        'FRIEND_REQUIRED',
        '過去ゲスト一括引き継ぎを申請できるのはフレンド登録済みの相手のみです。',
      );
    }

    const saved = await this.guestClaimRepository.findById(claimRequestId);
    if (saved === null) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '作成した引き継ぎ申請の取得に失敗しました。');
    }

    const outcome: CreateGuestClaimOutcome = {
      mutationId,
      claim: saved.toResponseItem(),
    };
    this.idempotencyStore.set(idempotencyKey, outcome);
    return outcome;
  }

  /**
   * 承認対象ユーザー本人による一括引き継ぎ承認を重複参加ガード・楽観ロック・mutationId 冪等で原子実行する（STATE-T_GUEST_CLAIM_REQUEST-002）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー（承認対象者）
   * @param claimId 対象引き継ぎ申請 ID
   * @param body 入力 JsonRequestBody
   * @returns 承認確定結果
   */
  async approveClaim(
    authenticatedUser: UserRecord,
    claimId: string,
    body: JsonRequestBody,
  ): Promise<ApproveGuestClaimOutcome> {
    const baseVersion = body.requireInteger('baseVersion', 1);
    const mutationId = body.requireString('mutationId');

    const claim = await this.guestClaimRepository.findById(claimId);
    if (claim === null) {
      throw new ApiError(
        404,
        'GUEST_CLAIM_NOT_FOUND',
        '指定された過去ゲスト一括引き継ぎ申請が見つかりません。',
      );
    }
    if (claim.targetUserId !== authenticatedUser.userId) {
      throw new ApiError(
        403,
        'GUEST_CLAIM_FORBIDDEN',
        'この引き継ぎ申請を承認できるのは承認対象ユーザー本人のみです。',
      );
    }

    const idempotencyKey = `guest-claim-approve:${authenticatedUser.userId}:${claimId}:${mutationId}`;
    const cached = this.idempotencyStore.get<ApproveGuestClaimOutcome>(idempotencyKey);
    if (cached !== null) {
      return cached;
    }

    claim.validateApproveBy(authenticatedUser.userId, baseVersion);

    const guest = await this.guestPlayerRepository.findById(
      claim.ownerUserId,
      claim.guestPlayerId,
    );
    if (guest === null) {
      throw new ApiError(404, 'GUEST_NOT_FOUND', '対象のゲストプレイヤーが見つかりません。');
    }
    if (guest.linkedUserId !== null) {
      throw new ApiError(
        409,
        'GUEST_ALREADY_LINKED',
        'このゲストは既に他のユーザーへ引き継ぎ済みです。',
      );
    }

    const conflicts = await this.guestClaimRepository.findConflictingActiveSessions(
      claim.ownerUserId,
      claim.guestPlayerId,
      authenticatedUser.userId,
    );
    if (!conflicts.isEmpty()) {
      throw conflicts.toConflictError();
    }

    const targetSessionIds = await this.guestClaimRepository.listTargetActiveSessionIds(
      claim.ownerUserId,
      claim.guestPlayerId,
    );

    const result = await this.guestClaimRepository.approveWithLock({
      claimRequestId: claim.claimRequestId,
      ownerUserId: claim.ownerUserId,
      guestPlayerId: claim.guestPlayerId,
      targetUserId: authenticatedUser.userId,
      expectedLockVersion: baseVersion,
      now: this.clock.now(),
    });
    if (!result.approved) {
      const latestConflicts = await this.guestClaimRepository.findConflictingActiveSessions(
        claim.ownerUserId,
        claim.guestPlayerId,
        authenticatedUser.userId,
      );
      if (!latestConflicts.isEmpty()) {
        throw latestConflicts.toConflictError();
      }
      const latestGuest = await this.guestPlayerRepository.findById(
        claim.ownerUserId,
        claim.guestPlayerId,
      );
      if (latestGuest !== null && latestGuest.linkedUserId !== null) {
        throw new ApiError(
          409,
          'GUEST_ALREADY_LINKED',
          'このゲストは既に他のユーザーへ引き継ぎ済みです。',
        );
      }
      const latestClaim = await this.guestClaimRepository.findById(claimId);
      if (latestClaim === null) {
        throw new ApiError(
          404,
          'GUEST_CLAIM_NOT_FOUND',
          '指定された過去ゲスト一括引き継ぎ申請が見つかりません。',
        );
      }
      if (latestClaim.claimStatus !== 'PENDING') {
        throw latestClaim.toInvalidStateError();
      }
      throw latestClaim.toVersionConflictError();
    }

    const updated = await this.guestClaimRepository.findById(claimId);
    if (updated === null) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '承認後の引き継ぎ申請取得に失敗しました。');
    }

    const outcome: ApproveGuestClaimOutcome = {
      mutationId,
      claim: updated.toResponseItem(),
      transferredSlotCount: result.transferredSlotCount,
      updatedSessionCount: result.updatedSessionCount,
      revokedInviteCount: result.revokedInviteCount,
      cancelledOtherClaimCount: result.cancelledOtherClaimCount,
    };
    for (let i = 0; i < targetSessionIds.length; i += 1) {
      const sessionId = targetSessionIds[i];
      if (sessionId !== undefined) {
        await this.roomGateway.broadcastRefresh(sessionId);
      }
    }
    this.idempotencyStore.set(idempotencyKey, outcome);
    return outcome;
  }

  /**
   * 承認対象ユーザー本人による引き継ぎ申請の拒否を実行する（STATE-T_GUEST_CLAIM_REQUEST-003）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー（承認対象者）
   * @param claimId 対象引き継ぎ申請 ID
   * @param body 入力 JsonRequestBody
   * @returns 更新後申請結果
   */
  async rejectClaim(
    authenticatedUser: UserRecord,
    claimId: string,
    body: JsonRequestBody,
  ): Promise<TransitionGuestClaimOutcome> {
    const baseVersion = body.requireInteger('baseVersion', 1);
    const claim = await this.guestClaimRepository.findById(claimId);
    if (claim === null) {
      throw new ApiError(
        404,
        'GUEST_CLAIM_NOT_FOUND',
        '指定された過去ゲスト一括引き継ぎ申請が見つかりません。',
      );
    }

    claim.validateRejectBy(authenticatedUser.userId, baseVersion);

    const rejected = await this.guestClaimRepository.rejectWithLock(
      claim.claimRequestId,
      authenticatedUser.userId,
      baseVersion,
      this.clock.now(),
    );
    const latest = await this.guestClaimRepository.findById(claimId);
    if (latest === null) {
      throw new ApiError(
        404,
        'GUEST_CLAIM_NOT_FOUND',
        '指定された過去ゲスト一括引き継ぎ申請が見つかりません。',
      );
    }
    if (!rejected) {
      if (latest.claimStatus !== 'PENDING') {
        throw latest.toInvalidStateError();
      }
      throw latest.toVersionConflictError();
    }
    return { claim: latest.toResponseItem() };
  }

  /**
   * 申請者本人による引き継ぎ申請の取消を実行する（STATE-T_GUEST_CLAIM_REQUEST-004）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー（申請者・ゲスト所有者）
   * @param claimId 対象引き継ぎ申請 ID
   * @param body 入力 JsonRequestBody
   * @returns 更新後申請結果
   */
  async cancelClaim(
    authenticatedUser: UserRecord,
    claimId: string,
    body: JsonRequestBody,
  ): Promise<TransitionGuestClaimOutcome> {
    const baseVersion = body.requireInteger('baseVersion', 1);
    const claim = await this.guestClaimRepository.findById(claimId);
    if (claim === null) {
      throw new ApiError(
        404,
        'GUEST_CLAIM_NOT_FOUND',
        '指定された過去ゲスト一括引き継ぎ申請が見つかりません。',
      );
    }

    claim.validateCancelBy(authenticatedUser.userId, baseVersion);

    const cancelled = await this.guestClaimRepository.cancelWithLock(
      claim.claimRequestId,
      authenticatedUser.userId,
      baseVersion,
      this.clock.now(),
    );
    const latest = await this.guestClaimRepository.findById(claimId);
    if (latest === null) {
      throw new ApiError(
        404,
        'GUEST_CLAIM_NOT_FOUND',
        '指定された過去ゲスト一括引き継ぎ申請が見つかりません。',
      );
    }
    if (!cancelled) {
      if (latest.claimStatus !== 'PENDING') {
        throw latest.toInvalidStateError();
      }
      throw latest.toVersionConflictError();
    }
    return { claim: latest.toResponseItem() };
  }
}
