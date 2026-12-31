import type { Clock } from '../clock/Clock.js';
import type { WorkerConfig } from '../config/WorkerConfig.js';
import type { GameSessionRoomGateway } from '../durable/GameSessionRoomGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { FriendRelationRepository } from '../repositories/FriendRelationRepository.js';
import type { GameSessionRepository } from '../repositories/GameSessionRepository.js';
import type { SessionInviteRepository } from '../repositories/SessionInviteRepository.js';
import type { UserRecord } from '../repositories/UserRepository.js';
import type { IdempotencyStore } from '../security/IdempotencyStore.js';
import { OpaqueToken } from '../security/OpaqueToken.js';
import type { RateLimiter } from '../security/RateLimiter.js';
import type { SecretHasher } from '../security/SecretHasher.js';
import type { FriendStatus } from '../values/FriendRelationRecord.js';
import type { BootstrapSessionItem } from '../values/GameSessionSnapshot.js';
import type { ParticipantSlotNo } from '../values/ParticipantSlotNo.js';

const INVITE_TTL_SECONDS = 24 * 60 * 60;
const INVITE_ISSUE_USER_LIMIT = 20;
const INVITE_ISSUE_USER_WINDOW_SECONDS = 900;
const INVITE_ISSUE_IP_LIMIT = 30;
const INVITE_ISSUE_IP_WINDOW_SECONDS = 900;

/**
 * 招待応答へ含める発行者とのフレンド状態区分（被ブロック時は 'NONE'）。
 */
export type InviteFriendStatus = FriendStatus | 'NONE' | 'SELF';

/**
 * 招待応答へ含める発行ユーザープロフィール構造。
 */
export interface InviteIssuerProfile {
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
}

/**
 * POST /api/v1/sessions/:id/invites の応答データ構造。
 */
export interface IssueSessionInviteOutcome {
  readonly invite: {
    readonly gameSessionId: string;
    readonly slotNo: number;
    readonly issuedUserId: string;
    readonly inviteStatus: 'OPEN';
    readonly expiresDatetime: string;
    readonly lockVersion: number;
    readonly inviteToken: string;
    readonly inviteUrl: string;
    readonly guestDisplayName: string;
  };
}

/**
 * DELETE /api/v1/sessions/:id/invites/:slotNo の応答データ構造。
 */
export interface RevokeSessionInviteOutcome {
  readonly revoked: true;
  readonly gameSessionId: string;
  readonly slotNo: number;
  readonly inviteStatus: 'REVOKED';
  readonly lockVersion: number;
}

/**
 * GET /api/v1/invites/:inviteToken/claim の応答データ構造。
 */
export interface InspectSessionInviteOutcome {
  readonly invite: {
    readonly gameSessionId: string;
    readonly gameDate: string;
    readonly slotNo: number;
    readonly guestDisplayName: string;
    readonly guestOwnerUserId: string | null;
    readonly guestPlayerId: string | null;
    readonly issuedUser: InviteIssuerProfile;
    readonly inviteStatus: 'OPEN';
    readonly expiresDatetime: string;
    readonly lockVersion: number;
    readonly alreadyParticipating: boolean;
    readonly friendStatus: InviteFriendStatus;
    readonly unclaimedPastSessionCount: number;
  };
}

/**
 * POST /api/v1/invites/:inviteToken/claim の応答データ構造。
 */
export interface ClaimSessionInviteOutcome {
  readonly mutationId: string;
  readonly claimedSlotNo: number;
  readonly inviteStatus: 'CLAIMED';
  readonly claimedDatetime: string;
  readonly session: BootstrapSessionItem;
  readonly issuedUser: InviteIssuerProfile;
  readonly friendStatus: InviteFriendStatus;
  readonly unclaimedPastSessionCount: number;
}

/**
 * 対局招待 URL／QR の発行・取消・内容確認・受取確定を担うプログラムクラス。
 */
export class SessionInviteService {
  private readonly config: WorkerConfig;
  private readonly gameSessionRepository: GameSessionRepository;
  private readonly sessionInviteRepository: SessionInviteRepository;
  private readonly friendRelationRepository: FriendRelationRepository;
  private readonly secretHasher: SecretHasher;
  private readonly rateLimiter: RateLimiter;
  private readonly idempotencyStore: IdempotencyStore;
  private readonly clock: Clock;
  private readonly roomGateway: GameSessionRoomGateway;

  /**
   * 招待処理に必要な設定・リポジトリ・ハッシュ器・レート制限器・冪等ストア・時計・DO ルームゲートウェイを保持するサービスを生成する。
   *
   * @param dependencies 依存コンポーネント一式
   */
  constructor(dependencies: {
    readonly config: WorkerConfig;
    readonly gameSessionRepository: GameSessionRepository;
    readonly sessionInviteRepository: SessionInviteRepository;
    readonly friendRelationRepository: FriendRelationRepository;
    readonly secretHasher: SecretHasher;
    readonly rateLimiter: RateLimiter;
    readonly idempotencyStore: IdempotencyStore;
    readonly clock: Clock;
    readonly roomGateway: GameSessionRoomGateway;
  }) {
    this.config = dependencies.config;
    this.gameSessionRepository = dependencies.gameSessionRepository;
    this.sessionInviteRepository = dependencies.sessionInviteRepository;
    this.friendRelationRepository = dependencies.friendRelationRepository;
    this.secretHasher = dependencies.secretHasher;
    this.rateLimiter = dependencies.rateLimiter;
    this.idempotencyStore = dependencies.idempotencyStore;
    this.clock = dependencies.clock;
    this.roomGateway = dependencies.roomGateway;
  }

  /**
   * 閲覧者視点での発行者とのフレンド状態（被ブロック時は 'NONE'）を解決する。
   *
   * @param viewerUserId 閲覧・受取を実行するユーザー ID
   * @param issuedUserId 招待を発行したユーザー ID
   * @returns フレンド状態区分
   */
  async resolveFriendStatus(
    viewerUserId: string,
    issuedUserId: string,
  ): Promise<InviteFriendStatus> {
    if (viewerUserId === issuedUserId) {
      return 'SELF';
    }
    const relation = await this.friendRelationRepository.findBetweenUsers(
      viewerUserId,
      issuedUserId,
    );
    if (relation === null) {
      return 'NONE';
    }
    if (relation.isBlockedByCounterpart(viewerUserId)) {
      return 'NONE';
    }
    return relation.friendStatus;
  }

  /**
   * 参加ログインメンバーによるゲスト枠招待 URL／QR を発行する（STATE-T_SESSION_INVITE-001 / AUTH-CLD-011）。
   * 共有対局（SHARED）は DO 内で直列実行＋即時配信し、単独対局（PRIVATE）は D1 へ直接実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param slotNo 対象ゲスト枠番号
   * @param clientIp レート制限用クライアント IP
   * @returns 発行された招待 URL およびトークン情報
   */
  async issueInvite(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    slotNo: ParticipantSlotNo,
    clientIp: string,
  ): Promise<IssueSessionInviteOutcome> {
    const now = this.clock.now();
    this.rateLimiter.checkAndConsume(
      `invite:issue:user:${authenticatedUser.userId}`,
      INVITE_ISSUE_USER_LIMIT,
      INVITE_ISSUE_USER_WINDOW_SECONDS,
      now,
    );
    this.rateLimiter.checkAndConsume(
      `invite:issue:ip:${clientIp}`,
      INVITE_ISSUE_IP_LIMIT,
      INVITE_ISSUE_IP_WINDOW_SECONDS,
      now,
    );

    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot !== null && snapshot.shareScopeType === 'SHARED') {
      return this.roomGateway.issueInvite(
        gameSessionId,
        authenticatedUser.userId,
        slotNo.toNumber(),
      );
    }
    return this.executeIssueInviteDirect(authenticatedUser, gameSessionId, slotNo);
  }

  /**
   * レート制限通過後のゲスト枠招待発行を D1 へ直接実行する（DO runSerialized 内および PRIVATE 対局共用）。
   *
   * @param authenticatedUser 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param slotNo 対象ゲスト枠番号
   * @returns 発行された招待 URL およびトークン情報
   */
  async executeIssueInviteDirect(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    slotNo: ParticipantSlotNo,
  ): Promise<IssueSessionInviteOutcome> {
    const now = this.clock.now();
    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot === null) {
      throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
    }
    if (!snapshot.isAuthorizedUser(authenticatedUser.userId)) {
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局の招待を発行する権限がありません。');
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局には招待を発行できません。');
    }

    const slotNumber = slotNo.toNumber();
    const participant = snapshot.findParticipantBySlot(slotNumber);
    if (participant === null) {
      throw new ApiError(
        404,
        'PARTICIPANT_SLOT_NOT_FOUND',
        '指定された参加枠は対局に存在しません。',
      );
    }
    if (participant.participantType !== 'GUEST') {
      throw new ApiError(
        409,
        'SLOT_NOT_GUEST',
        '招待リンクを発行できるのは未引き継ぎのゲスト枠のみです。',
      );
    }

    const inviteToken = new OpaqueToken(32).toString();
    const inviteTokenHash = await this.secretHasher.hashToken(inviteToken);
    const expiresAt = now.addSeconds(INVITE_TTL_SECONDS);

    const issued = await this.sessionInviteRepository.issueInvite({
      inviteTokenHash,
      gameSessionId,
      slotNo: slotNumber,
      issuedUserId: authenticatedUser.userId,
      expiresAt,
      now,
    });
    if (!issued) {
      const latest = await this.gameSessionRepository.findById(gameSessionId);
      if (latest === null) {
        throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
      }
      if (latest.isDeleted()) {
        throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局には招待を発行できません。');
      }
      throw new ApiError(
        409,
        'SLOT_NOT_GUEST',
        '対象の参加枠は既に引き継ぎ済みまたはゲスト枠ではありません。',
      );
    }

    const publicBaseUrl = this.config.requirePublicBaseUrl();
    return {
      invite: {
        gameSessionId,
        slotNo: slotNumber,
        issuedUserId: authenticatedUser.userId,
        inviteStatus: 'OPEN',
        expiresDatetime: expiresAt.toIsoString(),
        lockVersion: 1,
        inviteToken,
        inviteUrl: `${publicBaseUrl}/invite/${inviteToken}`,
        guestDisplayName: participant.displayName,
      },
    };
  }

  /**
   * 参加ログインメンバーによる指定ゲスト枠の OPEN 招待を取り消す（STATE-T_SESSION_INVITE-003 / AUTH-CLD-011）。
   * 共有対局（SHARED）は DO 内で直列実行＋即時配信し、単独対局（PRIVATE）は D1 へ直接実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param slotNo 対象参加枠番号
   * @param baseVersion 任意の期待楽観ロックバージョン
   * @returns 取消確定結果
   */
  async revokeInvite(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    slotNo: ParticipantSlotNo,
    baseVersion: number | null,
  ): Promise<RevokeSessionInviteOutcome> {
    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot !== null && snapshot.shareScopeType === 'SHARED') {
      return this.roomGateway.revokeInvite(
        gameSessionId,
        authenticatedUser.userId,
        slotNo.toNumber(),
        baseVersion,
      );
    }
    return this.executeRevokeInviteDirect(authenticatedUser, gameSessionId, slotNo, baseVersion);
  }

  /**
   * 指定ゲスト枠の OPEN 招待取消を D1 へ直接実行する（DO runSerialized 内および PRIVATE 対局共用）。
   *
   * @param authenticatedUser 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param slotNo 対象参加枠番号
   * @param baseVersion 任意の期待楽観ロックバージョン
   * @returns 取消確定結果
   */
  async executeRevokeInviteDirect(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    slotNo: ParticipantSlotNo,
    baseVersion: number | null,
  ): Promise<RevokeSessionInviteOutcome> {
    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot === null) {
      throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
    }
    if (!snapshot.isAuthorizedUser(authenticatedUser.userId)) {
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局の招待を取り消す権限がありません。');
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の招待は操作できません。');
    }

    const slotNumber = slotNo.toNumber();
    const latestInvite = await this.sessionInviteRepository.findLatestBySessionSlot(
      gameSessionId,
      slotNumber,
    );
    if (latestInvite === null) {
      throw new ApiError(
        404,
        'INVITE_NOT_FOUND',
        '指定された参加枠に招待リンクが存在しません。',
      );
    }

    const now = this.clock.now();
    const availability = latestInvite.validateRevokeAt(now, baseVersion);
    if (availability === 'NEEDS_EXPIRE') {
      await this.sessionInviteRepository.markExpiredWithLock(
        latestInvite.inviteTokenHash,
        latestInvite.lockVersion,
        now,
      );
      throw new ApiError(410, 'INVITE_EXPIRED', 'この招待リンクは有効期限が切れています。');
    }

    const revoked = await this.sessionInviteRepository.revokeOpenWithLock(
      latestInvite.inviteTokenHash,
      latestInvite.lockVersion,
      now,
    );
    if (!revoked) {
      const latest = await this.sessionInviteRepository.findByTokenHash(
        latestInvite.inviteTokenHash,
      );
      if (latest === null) {
        throw new ApiError(404, 'INVITE_NOT_FOUND', '指定された招待リンクが見つかりません。');
      }
      if (latest.inviteStatus === 'CLAIMED') {
        throw new ApiError(
          409,
          'INVITE_ALREADY_CLAIMED',
          'この招待リンクは既に受け取られているため取り消せません。',
        );
      }
      if (latest.inviteStatus === 'REVOKED') {
        throw new ApiError(410, 'INVITE_REVOKED', 'この招待リンクは既に取り消されています。');
      }
      if (latest.inviteStatus === 'EXPIRED') {
        throw new ApiError(410, 'INVITE_EXPIRED', 'この招待リンクは有効期限が切れています。');
      }
      throw latest.toVersionConflictError();
    }

    return {
      revoked: true,
      gameSessionId,
      slotNo: slotNumber,
      inviteStatus: 'REVOKED',
      lockVersion: latestInvite.lockVersion + 1,
    };
  }

  /**
   * 招待トークンの状態・期限を検証し、有効時は対局日・ゲスト表示名・発行者・既参加有無・フレンド状態・未引継過去対局件数を返す。
   * 期限超過 OPEN 招待は遅延評価で EXPIRED を確定した上で 410 Gone を返す（STATE-T_SESSION_INVITE-004）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param inviteToken 平文招待トークン
   * @returns 招待確認情報
   */
  async inspectInvite(
    authenticatedUser: UserRecord,
    inviteToken: string,
  ): Promise<InspectSessionInviteOutcome> {
    const inviteTokenHash = await this.secretHasher.hashToken(inviteToken);
    const invite = await this.sessionInviteRepository.findByTokenHash(inviteTokenHash);
    if (invite === null) {
      throw new ApiError(404, 'INVITE_NOT_FOUND', '指定された招待リンクが見つかりません。');
    }

    const now = this.clock.now();
    const availability = invite.validateAvailableForInspectOrClaim(now);
    if (availability === 'NEEDS_EXPIRE') {
      await this.sessionInviteRepository.markExpiredWithLock(
        invite.inviteTokenHash,
        invite.lockVersion,
        now,
      );
      throw new ApiError(410, 'INVITE_EXPIRED', 'この招待リンクは有効期限が切れています。');
    }

    const alreadyParticipating = await this.sessionInviteRepository.isUserParticipatingInSession(
      invite.gameSessionId,
      authenticatedUser.userId,
    );
    const friendStatus = await this.resolveFriendStatus(
      authenticatedUser.userId,
      invite.issuedUserId,
    );
    const unclaimedPastSessionCount =
      invite.guestOwnerUserId !== null && invite.guestPlayerId !== null
        ? await this.sessionInviteRepository.countUnclaimedPastActiveSessions(
            invite.guestOwnerUserId,
            invite.guestPlayerId,
            invite.gameSessionId,
          )
        : 0;

    return {
      invite: {
        gameSessionId: invite.gameSessionId,
        gameDate: invite.gameDate,
        slotNo: invite.slotNo,
        guestDisplayName: invite.participantDisplayName,
        guestOwnerUserId: invite.guestOwnerUserId,
        guestPlayerId: invite.guestPlayerId,
        issuedUser: {
          userId: invite.issuedUserId,
          friendCode: invite.issuedUserFriendCode,
          displayName: invite.issuedUserDisplayName,
        },
        inviteStatus: 'OPEN',
        expiresDatetime: invite.expiresDatetime,
        lockVersion: invite.lockVersion,
        alreadyParticipating,
        friendStatus,
        unclaimedPastSessionCount,
      },
    };
  }

  /**
   * 招待 URL／QR からの参加枠受取を対象対局の GameSessionRoom DO 経由で直列実行・SQLite 冪等・即時配信する（STATE-T_SESSION_INVITE-002 / 005 / RULE-CLD-011）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー（受取者）
   * @param inviteToken 平文招待トークン
   * @param body 入力 JsonRequestBody（mutationId 必須）
   * @returns 受取確定結果（確定 session・friendStatus・unclaimedPastSessionCount を含む）
   */
  async claimInvite(
    authenticatedUser: UserRecord,
    inviteToken: string,
    body: JsonRequestBody,
  ): Promise<ClaimSessionInviteOutcome> {
    const mutationId = body.requireString('mutationId');
    const inviteTokenHash = await this.secretHasher.hashToken(inviteToken);
    const invite = await this.sessionInviteRepository.findByTokenHash(inviteTokenHash);
    if (invite === null) {
      throw new ApiError(404, 'INVITE_NOT_FOUND', '指定された招待リンクが見つかりません。');
    }
    return this.roomGateway.claimInvite(
      invite.gameSessionId,
      authenticatedUser.userId,
      inviteToken,
      { mutationId },
    );
  }

  /**
   * DO runSerialized 内で招待受取を D1 バッチ原子実行する（冪等管理は RoomSqlIdempotencyStore が担う）。
   *
   * @param authenticatedUser 認証済み受取ユーザー
   * @param inviteToken 平文招待トークン
   * @param body 入力 JsonRequestBody（mutationId 必須）
   * @param skipIdempotencyStore DO 側 SQLite 冪等を使う場合 true
   * @returns 受取確定結果
   */
  async executeClaimInviteDirect(
    authenticatedUser: UserRecord,
    inviteToken: string,
    body: JsonRequestBody,
    skipIdempotencyStore: boolean = false,
  ): Promise<ClaimSessionInviteOutcome> {
    const mutationId = body.requireString('mutationId');
    const inviteTokenHash = await this.secretHasher.hashToken(inviteToken);
    const invite = await this.sessionInviteRepository.findByTokenHash(inviteTokenHash);
    if (invite === null) {
      throw new ApiError(404, 'INVITE_NOT_FOUND', '指定された招待リンクが見つかりません。');
    }

    const idempotencyKey = `invite-claim:${authenticatedUser.userId}:${inviteTokenHash}:${mutationId}`;
    if (!skipIdempotencyStore) {
      const cached = this.idempotencyStore.get<ClaimSessionInviteOutcome>(idempotencyKey);
      if (cached !== null) {
        return cached;
      }
    }

    const now = this.clock.now();
    const availability = invite.validateAvailableForInspectOrClaim(now);
    if (availability === 'NEEDS_EXPIRE') {
      await this.sessionInviteRepository.markExpiredWithLock(
        invite.inviteTokenHash,
        invite.lockVersion,
        now,
      );
      throw new ApiError(410, 'INVITE_EXPIRED', 'この招待リンクは有効期限が切れています。');
    }

    const alreadyParticipating = await this.sessionInviteRepository.isUserParticipatingInSession(
      invite.gameSessionId,
      authenticatedUser.userId,
    );
    if (alreadyParticipating) {
      throw new ApiError(
        409,
        'ALREADY_PARTICIPATING',
        '既にこの対局の別枠へ参加しているため招待を受け取れません。',
      );
    }

    const claimed = await this.sessionInviteRepository.claimInviteWithLock({
      inviteTokenHash: invite.inviteTokenHash,
      gameSessionId: invite.gameSessionId,
      slotNo: invite.slotNo,
      claimedUserId: authenticatedUser.userId,
      expectedLockVersion: invite.lockVersion,
      now,
    });
    if (!claimed) {
      const latest = await this.sessionInviteRepository.findByTokenHash(inviteTokenHash);
      if (latest === null) {
        throw new ApiError(404, 'INVITE_NOT_FOUND', '指定された招待リンクが見つかりません。');
      }
      const latestAvailability = latest.validateAvailableForInspectOrClaim(now);
      if (latestAvailability === 'NEEDS_EXPIRE') {
        await this.sessionInviteRepository.markExpiredWithLock(
          latest.inviteTokenHash,
          latest.lockVersion,
          now,
        );
        throw new ApiError(410, 'INVITE_EXPIRED', 'この招待リンクは有効期限が切れています。');
      }
      const latestParticipating = await this.sessionInviteRepository.isUserParticipatingInSession(
        latest.gameSessionId,
        authenticatedUser.userId,
      );
      if (latestParticipating) {
        throw new ApiError(
          409,
          'ALREADY_PARTICIPATING',
          '既にこの対局の別枠へ参加しているため招待を受け取れません。',
        );
      }
      throw latest.toVersionConflictError();
    }

    const updatedSession = await this.gameSessionRepository.findById(invite.gameSessionId);
    if (updatedSession === null || updatedSession.isDeleted()) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '招待受取後の対局データ取得に失敗しました。');
    }

    const friendStatus = await this.resolveFriendStatus(
      authenticatedUser.userId,
      invite.issuedUserId,
    );
    const unclaimedPastSessionCount =
      invite.guestOwnerUserId !== null && invite.guestPlayerId !== null
        ? await this.sessionInviteRepository.countUnclaimedPastActiveSessions(
            invite.guestOwnerUserId,
            invite.guestPlayerId,
            invite.gameSessionId,
          )
        : 0;

    const outcome: ClaimSessionInviteOutcome = {
      mutationId,
      claimedSlotNo: invite.slotNo,
      inviteStatus: 'CLAIMED',
      claimedDatetime: now.toIsoString(),
      session: updatedSession.toResponseItem(),
      issuedUser: {
        userId: invite.issuedUserId,
        friendCode: invite.issuedUserFriendCode,
        displayName: invite.issuedUserDisplayName,
      },
      friendStatus,
      unclaimedPastSessionCount,
    };
    if (!skipIdempotencyStore) {
      this.idempotencyStore.set(idempotencyKey, outcome);
    }
    return outcome;
  }
}
