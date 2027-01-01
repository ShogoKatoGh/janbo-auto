import type { Clock } from '../clock/Clock.js';
import type { WorkerConfig } from '../config/WorkerConfig.js';
import type { GameSessionRoomGateway } from '../durable/GameSessionRoomGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { FriendRelationRepository } from '../repositories/FriendRelationRepository.js';
import type { GameSessionRepository } from '../repositories/GameSessionRepository.js';
import type { SessionPublicShareRepository } from '../repositories/SessionPublicShareRepository.js';
import type { UserRecord, UserRepository } from '../repositories/UserRepository.js';
import { OpaqueToken } from '../security/OpaqueToken.js';
import type { RateLimiter } from '../security/RateLimiter.js';
import type { FriendStatus } from '../values/FriendRelationRecord.js';
import type {
  BootstrapSessionItem,
  ClaimableGuestSlotItem,
  PublicShareViewSessionItem,
  SessionPublicShareItem,
} from '../values/GameSessionSnapshot.js';
import { ParticipantSlotNo } from '../values/ParticipantSlotNo.js';
import { PublicSharePageHtml } from '../values/PublicSharePageHtml.js';
import { PublicShareToken } from '../values/PublicShareToken.js';
import { UtcTimestamp } from '../values/UtcTimestamp.js';

const PUBLIC_VIEW_IP_LIMIT = 60;
const PUBLIC_VIEW_IP_WINDOW_SECONDS = 60;
const PUBLIC_SHARE_MANAGE_USER_LIMIT = 30;
const PUBLIC_SHARE_MANAGE_USER_WINDOW_SECONDS = 900;
const PUBLIC_SHARE_MANAGE_IP_LIMIT = 60;
const PUBLIC_SHARE_MANAGE_IP_WINDOW_SECONDS = 900;
const PUBLIC_SHARE_CLAIM_USER_LIMIT = 20;
const PUBLIC_SHARE_CLAIM_USER_WINDOW_SECONDS = 900;
const PUBLIC_SHARE_CLAIM_IP_LIMIT = 30;
const PUBLIC_SHARE_CLAIM_IP_WINDOW_SECONDS = 900;

/**
 * ゲスト枠参加確定応答へ含める対象ゲスト所有者（または作成者）とのフレンド状態区分（被ブロック時は 'NONE'）。
 */
export type PublicShareFriendStatus = FriendStatus | 'NONE' | 'SELF';

/**
 * ゲスト枠参加確定応答へ含める対象ゲスト所有者（または作成者）プロフィール構造。
 */
export interface PublicShareIssuerProfile {
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
}

/**
 * PUT /api/v1/sessions/:id/public-share および POST /api/v1/sessions/:id/public-share/rotate の応答データ構造。
 */
export interface PublicShareMutationOutcome {
  readonly publicShare: SessionPublicShareItem;
  readonly shareUrl: string;
}

/**
 * GET /api/v1/public-shares/:publicToken の応答データ構造（個人情報非露出・任意 Bearer 参加判定付き）。
 */
export interface InspectPublicShareOutcome {
  readonly publicShare: {
    readonly publicEnabled: true;
    readonly guestJoinEnabled: boolean;
    readonly expiresDatetime: string | null;
  };
  readonly session: PublicShareViewSessionItem;
  readonly claimableGuestSlots: readonly ClaimableGuestSlotItem[];
  readonly isParticipant: boolean;
  readonly alreadyParticipating: boolean;
  readonly participantSlotNo: number | null;
}

/**
 * POST /api/v1/public-shares/:publicToken/claim の応答データ構造。
 */
export interface ClaimPublicShareOutcome {
  readonly mutationId: string;
  readonly claimedSlotNo: number;
  readonly claimedDatetime: string;
  readonly session: BootstrapSessionItem;
  readonly issuedUser: PublicShareIssuerProfile;
  readonly friendStatus: PublicShareFriendStatus;
  readonly unclaimedPastSessionCount: number;
}

/**
 * 対局共有 URL の公開/ゲスト参加許可制御・トークン再発行・アプリ内閲覧 JSON API・ゲスト枠参加確定・対局閲覧共有画面 00900 を担うプログラムクラス。
 */
export class SessionPublicShareService {
  private readonly config: WorkerConfig;
  private readonly gameSessionRepository: GameSessionRepository;
  private readonly sessionPublicShareRepository: SessionPublicShareRepository;
  private readonly friendRelationRepository: FriendRelationRepository;
  private readonly userRepository: UserRepository;
  private readonly rateLimiter: RateLimiter;
  private readonly clock: Clock;
  private readonly roomGateway: GameSessionRoomGateway;

  /**
   * 対局共有制御に必要な設定・リポジトリ・レート制限器・時計・DO ルームゲートウェイを保持するサービスを生成する。
   *
   * @param dependencies 依存コンポーネント一式
   */
  constructor(dependencies: {
    readonly config: WorkerConfig;
    readonly gameSessionRepository: GameSessionRepository;
    readonly sessionPublicShareRepository: SessionPublicShareRepository;
    readonly friendRelationRepository: FriendRelationRepository;
    readonly userRepository: UserRepository;
    readonly rateLimiter: RateLimiter;
    readonly clock: Clock;
    readonly roomGateway: GameSessionRoomGateway;
  }) {
    this.config = dependencies.config;
    this.gameSessionRepository = dependencies.gameSessionRepository;
    this.sessionPublicShareRepository = dependencies.sessionPublicShareRepository;
    this.friendRelationRepository = dependencies.friendRelationRepository;
    this.userRepository = dependencies.userRepository;
    this.rateLimiter = dependencies.rateLimiter;
    this.clock = dependencies.clock;
    this.roomGateway = dependencies.roomGateway;
  }

  /**
   * 閲覧・受取者視点での対象ユーザーとのフレンド状態（被ブロック時は 'NONE'）を解決する。
   *
   * @param viewerUserId 受取を実行するユーザー ID
   * @param counterpartUserId 対象ゲスト所有者（または対局作成者）のユーザー ID
   * @returns フレンド状態区分
   */
  async resolveFriendStatus(
    viewerUserId: string,
    counterpartUserId: string,
  ): Promise<PublicShareFriendStatus> {
    if (viewerUserId === counterpartUserId) {
      return 'SELF';
    }
    const relation = await this.friendRelationRepository.findBetweenUsers(
      viewerUserId,
      counterpartUserId,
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
   * 参加ログインメンバーによる対局共有設定の初回作成または公開状態・ゲスト参加許可・有効期限更新を実行する（AUTH-CLD-011 / RULE-CLD-012）。
   * レート制限および対象対局の存在・権限検証後、PRIVATE・SHARED 双方を GameSessionRoom DO 経由で直列実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param body 入力 JsonRequestBody
   * @param clientIp レート制限用クライアント IP
   * @returns 更新済み対局共有情報および共有 URL
   */
  async upsertPublicShare(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    body: JsonRequestBody,
    clientIp: string,
  ): Promise<PublicShareMutationOutcome> {
    const now = this.clock.now();
    this.rateLimiter.checkAndConsume(
      `public-share:manage:user:${authenticatedUser.userId}`,
      PUBLIC_SHARE_MANAGE_USER_LIMIT,
      PUBLIC_SHARE_MANAGE_USER_WINDOW_SECONDS,
      now,
    );
    this.rateLimiter.checkAndConsume(
      `public-share:manage:ip:${clientIp}`,
      PUBLIC_SHARE_MANAGE_IP_LIMIT,
      PUBLIC_SHARE_MANAGE_IP_WINDOW_SECONDS,
      now,
    );

    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot === null) {
      throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
    }
    if (!snapshot.isAuthorizedUser(authenticatedUser.userId)) {
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局の共有設定を操作する権限がありません。');
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の共有設定は操作できません。');
    }

    return this.roomGateway.upsertPublicShare(
      gameSessionId,
      authenticatedUser.userId,
      body.toPlainObject(),
    );
  }

  /**
   * 対局共有設定の初回作成または公開状態・ゲスト参加許可・有効期限更新を D1 へ直接実行する（DO runSerialized 内専用）。
   *
   * @param authenticatedUser 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param body 入力 JsonRequestBody
   * @returns 更新済み対局共有情報および共有 URL
   */
  async executeUpsertPublicShareDirect(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    body: JsonRequestBody,
  ): Promise<PublicShareMutationOutcome> {
    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot === null) {
      throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
    }
    if (!snapshot.isAuthorizedUser(authenticatedUser.userId)) {
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局の共有設定を操作する権限がありません。');
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の共有設定は操作できません。');
    }

    const publicEnabled = body.requireBoolean('publicEnabled');
    const existing = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);

    const guestJoinEnabled = body.hasDefined('guestJoinEnabled')
      ? body.requireBoolean('guestJoinEnabled')
      : existing !== null
        ? existing.guestJoinEnabled
        : false;

    let nextExpiresDatetime: string | null = existing !== null ? existing.expiresDatetime : null;
    if (body.hasDefined('expiresDatetime')) {
      const rawExpires = body.optionalString('expiresDatetime');
      nextExpiresDatetime =
        rawExpires === null ? null : new UtcTimestamp(rawExpires).toIsoString();
    }

    const now = this.clock.now();
    const publicBaseUrl = this.config.requirePublicBaseUrl();

    if (existing === null) {
      const requestedBaseVersion = body.optionalInteger('baseVersion', 1);
      if (requestedBaseVersion !== null) {
        throw new ApiError(
          409,
          'VERSION_CONFLICT',
          '対局共有設定がまだ存在しないため baseVersion を指定して更新できません。',
          {
            currentVersion: 0,
            publicShare: null,
          },
        );
      }
      const publicToken = new OpaqueToken(32).toString();
      const created = await this.sessionPublicShareRepository.createForActiveSession({
        gameSessionId,
        publicToken,
        publicEnabled,
        guestJoinEnabled,
        expiresDatetime: nextExpiresDatetime,
        now,
      });
      if (!created) {
        const latestSession = await this.gameSessionRepository.findById(gameSessionId);
        if (latestSession === null) {
          throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
        }
        if (latestSession.isDeleted()) {
          throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の共有設定は操作できません。');
        }
        const latestShare = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
        if (latestShare !== null) {
          throw latestShare.toVersionConflictError();
        }
        throw new ApiError(503, 'DB_UNAVAILABLE', '対局共有設定の作成に失敗しました。');
      }

      const saved = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
      if (saved === null) {
        throw new ApiError(503, 'DB_UNAVAILABLE', '作成した対局共有設定の読み込みに失敗しました。');
      }
      return {
        publicShare: saved.toResponseItem(),
        shareUrl: saved.buildShareUrl(publicBaseUrl),
      };
    }

    const baseVersion = body.requireInteger('baseVersion', 1);
    existing.assertLockVersion(baseVersion);

    const updated = await this.sessionPublicShareRepository.updateWithLock({
      gameSessionId,
      publicEnabled,
      guestJoinEnabled,
      expiresDatetime: nextExpiresDatetime,
      expectedLockVersion: baseVersion,
      now,
    });
    if (!updated) {
      const latestSession = await this.gameSessionRepository.findById(gameSessionId);
      if (latestSession === null) {
        throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
      }
      if (latestSession.isDeleted()) {
        throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の共有設定は操作できません。');
      }
      const latestShare = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
      if (latestShare === null) {
        throw new ApiError(
          404,
          'PUBLIC_SHARE_NOT_FOUND',
          'この対局の共有設定が見つかりません。',
        );
      }
      throw latestShare.toVersionConflictError();
    }

    const saved = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
    if (saved === null) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '更新後の対局共有設定の読み込みに失敗しました。');
    }
    return {
      publicShare: saved.toResponseItem(),
      shareUrl: saved.buildShareUrl(publicBaseUrl),
    };
  }

  /**
   * 参加ログインメンバーによる公開トークン再発行を実行し、旧トークンを即時失効させる（AUTH-CLD-011 / RULE-CLD-012）。
   * レート制限および対象対局の存在・権限検証後、PRIVATE・SHARED 双方を GameSessionRoom DO 経由で直列実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param body 入力 JsonRequestBody（baseVersion 必須）
   * @param clientIp レート制限用クライアント IP
   * @returns 再発行後の対局共有情報および新共有 URL
   */
  async rotatePublicShare(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    body: JsonRequestBody,
    clientIp: string,
  ): Promise<PublicShareMutationOutcome> {
    const now = this.clock.now();
    this.rateLimiter.checkAndConsume(
      `public-share:manage:user:${authenticatedUser.userId}`,
      PUBLIC_SHARE_MANAGE_USER_LIMIT,
      PUBLIC_SHARE_MANAGE_USER_WINDOW_SECONDS,
      now,
    );
    this.rateLimiter.checkAndConsume(
      `public-share:manage:ip:${clientIp}`,
      PUBLIC_SHARE_MANAGE_IP_LIMIT,
      PUBLIC_SHARE_MANAGE_IP_WINDOW_SECONDS,
      now,
    );

    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot === null) {
      throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
    }
    if (!snapshot.isAuthorizedUser(authenticatedUser.userId)) {
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局の共有設定を操作する権限がありません。');
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の共有設定は操作できません。');
    }

    return this.roomGateway.rotatePublicShare(
      gameSessionId,
      authenticatedUser.userId,
      body.toPlainObject(),
    );
  }

  /**
   * 公開トークン再発行を D1 へ直接実行する（DO runSerialized 内専用）。
   *
   * @param authenticatedUser 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param body 入力 JsonRequestBody（baseVersion 必須）
   * @returns 再発行後の対局共有情報および新共有 URL
   */
  async executeRotatePublicShareDirect(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    body: JsonRequestBody,
  ): Promise<PublicShareMutationOutcome> {
    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot === null) {
      throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
    }
    if (!snapshot.isAuthorizedUser(authenticatedUser.userId)) {
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局の共有設定を操作する権限がありません。');
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の共有設定は操作できません。');
    }

    const existing = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
    if (existing === null) {
      throw new ApiError(
        404,
        'PUBLIC_SHARE_NOT_FOUND',
        'この対局の共有設定はまだ作成されていません。',
      );
    }

    const baseVersion = body.requireInteger('baseVersion', 1);
    existing.assertLockVersion(baseVersion);

    const newPublicToken = new OpaqueToken(32).toString();
    const now = this.clock.now();
    const rotated = await this.sessionPublicShareRepository.rotateTokenWithLock({
      gameSessionId,
      newPublicToken,
      expectedLockVersion: baseVersion,
      now,
    });
    if (!rotated) {
      const latestSession = await this.gameSessionRepository.findById(gameSessionId);
      if (latestSession === null) {
        throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
      }
      if (latestSession.isDeleted()) {
        throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の共有設定は操作できません。');
      }
      const latestShare = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
      if (latestShare === null) {
        throw new ApiError(
          404,
          'PUBLIC_SHARE_NOT_FOUND',
          'この対局の共有設定が見つかりません。',
        );
      }
      throw latestShare.toVersionConflictError();
    }

    const saved = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
    if (saved === null) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '再発行後の対局共有設定の読み込みに失敗しました。');
    }
    const publicBaseUrl = this.config.requirePublicBaseUrl();
    return {
      publicShare: saved.toResponseItem(),
      shareUrl: saved.buildShareUrl(publicBaseUrl),
    };
  }

  /**
   * 認証不要・任意 Bearer 対応のアプリ内閲覧専用 JSON API（GET /api/v1/public-shares/:publicToken）を IP レート制限付きで処理する（AUTH-CLD-013〜015 / RULE-00900-001）。
   * 公開 OFF・再発行後旧トークン・期限超過・削除済対局・不正トークンはいずれも 404 Not Found を送出する。
   *
   * @param publicToken 公開トークン（不正形式・空時は null）
   * @param authenticatedUser 任意 Bearer 認証済みユーザー（未認証時は null）
   * @param clientIp レート制限用クライアント IP
   * @returns 個人情報非露出の閲覧専用対局データおよび参加判定
   */
  async inspectPublicShare(
    rawTokenSegment: string,
    authenticatedUser: UserRecord | null,
    clientIp: string,
  ): Promise<InspectPublicShareOutcome> {
    const now = this.clock.now();
    this.rateLimiter.checkAndConsume(
      `public-share:view:ip:${clientIp}`,
      PUBLIC_VIEW_IP_LIMIT,
      PUBLIC_VIEW_IP_WINDOW_SECONDS,
      now,
    );

    const token = new PublicShareToken(rawTokenSegment);
    const shareRecord = await this.sessionPublicShareRepository.findByPublicToken(
      token.toString(),
    );
    if (shareRecord === null || !shareRecord.isViewableAt(now)) {
      throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
    }

    const snapshot = await this.gameSessionRepository.findById(shareRecord.gameSessionId);
    if (snapshot === null || !snapshot.isActive()) {
      throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
    }

    const selfParticipant =
      authenticatedUser === null
        ? null
        : snapshot.findParticipantByUserId(authenticatedUser.userId);
    const isParticipant =
      authenticatedUser !== null && snapshot.isAuthorizedUser(authenticatedUser.userId);
    const alreadyParticipating = selfParticipant !== null;

    return {
      publicShare: {
        publicEnabled: true,
        guestJoinEnabled: shareRecord.guestJoinEnabled,
        expiresDatetime: shareRecord.expiresDatetime,
      },
      session: snapshot.toPublicViewItem(),
      claimableGuestSlots: shareRecord.guestJoinEnabled
        ? snapshot.listClaimableGuestSlots()
        : [],
      isParticipant,
      alreadyParticipating,
      participantSlotNo: selfParticipant?.slotNo ?? null,
    };
  }

  /**
   * 共有 URL からのゲスト枠参加確定（POST /api/v1/public-shares/:publicToken/claim）をレート制限・トークン解決後に GameSessionRoom DO 経由で直列実行する（AUTH-CLD-011 / RULE-CLD-011）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー（受取者）
   * @param publicToken 公開トークン（不正形式・空時は null）
   * @param body 入力 JsonRequestBody（slotNo・mutationId 必須）
   * @param clientIp レート制限用クライアント IP
   * @returns ゲスト枠参加確定結果
   */
  async claimPublicShare(
    authenticatedUser: UserRecord,
    rawTokenSegment: string,
    body: JsonRequestBody,
    clientIp: string,
  ): Promise<ClaimPublicShareOutcome> {
    const now = this.clock.now();
    this.rateLimiter.checkAndConsume(
      `public-share:claim:user:${authenticatedUser.userId}`,
      PUBLIC_SHARE_CLAIM_USER_LIMIT,
      PUBLIC_SHARE_CLAIM_USER_WINDOW_SECONDS,
      now,
    );
    this.rateLimiter.checkAndConsume(
      `public-share:claim:ip:${clientIp}`,
      PUBLIC_SHARE_CLAIM_IP_LIMIT,
      PUBLIC_SHARE_CLAIM_IP_WINDOW_SECONDS,
      now,
    );

    const slotNo = new ParticipantSlotNo(body.requireInteger('slotNo'));
    const mutationId = body.requireString('mutationId');
    const token = new PublicShareToken(rawTokenSegment);
    const decodedToken = token.toString();

    const shareRecord = await this.sessionPublicShareRepository.findByPublicToken(decodedToken);
    if (shareRecord === null) {
      throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
    }

    return this.roomGateway.claimPublicShare(
      shareRecord.gameSessionId,
      authenticatedUser.userId,
      decodedToken,
      {
        slotNo: slotNo.toNumber(),
        mutationId,
      },
    );
  }

  /**
   * DO runSerialized 内で共有 URL からのゲスト枠参加確定を D1 バッチ原子実行する（冪等管理は RoomSqlIdempotencyStore が担う）。
   *
   * @param authenticatedUser 認証済み受取ユーザー
   * @param rawPublicToken 公開トークン
   * @param body 入力 JsonRequestBody（slotNo・mutationId 必須）
   * @returns ゲスト枠参加確定結果
   */
  async executeClaimPublicShareDirect(
    authenticatedUser: UserRecord,
    rawPublicToken: string,
    body: JsonRequestBody,
  ): Promise<ClaimPublicShareOutcome> {
    const slotNo = new ParticipantSlotNo(body.requireInteger('slotNo'));
    const mutationId = body.requireString('mutationId');
    const now = this.clock.now();
    const publicToken = new PublicShareToken(rawPublicToken).toString();

    const shareRecord = await this.sessionPublicShareRepository.findByPublicToken(publicToken);
    if (shareRecord === null || !shareRecord.isViewableAt(now)) {
      throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
    }

    const snapshot = await this.gameSessionRepository.findById(shareRecord.gameSessionId);
    if (snapshot === null || !snapshot.isActive()) {
      throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
    }

    if (!shareRecord.guestJoinEnabled) {
      throw new ApiError(
        403,
        'GUEST_JOIN_DISABLED',
        'この共有 URL ではゲスト枠からの参加が許可されていません。',
      );
    }

    if (snapshot.findParticipantByUserId(authenticatedUser.userId) !== null) {
      throw new ApiError(
        409,
        'ALREADY_PARTICIPATING',
        '既にこの対局の別枠へ参加しているためゲスト枠を引き継げません。',
      );
    }

    const slotNumber = slotNo.toNumber();
    const targetSlot = snapshot.findParticipantBySlot(slotNumber);
    if (targetSlot === null) {
      throw new ApiError(
        404,
        'PARTICIPANT_SLOT_NOT_FOUND',
        '指定された参加枠は対局に存在しません。',
      );
    }
    if (targetSlot.participantType !== 'GUEST') {
      throw new ApiError(
        409,
        'SLOT_NOT_GUEST',
        '参加確定できるのは未引き継ぎのゲスト枠のみです。',
      );
    }

    const guestOwnerUserId = targetSlot.ownerUserId;
    const guestPlayerId = targetSlot.guestPlayerId;
    const counterpartUserId = guestOwnerUserId ?? snapshot.createdUserId;

    const claimed = await this.sessionPublicShareRepository.claimGuestSlotWithLock({
      publicToken,
      gameSessionId: snapshot.gameSessionId,
      slotNo: slotNumber,
      claimedUserId: authenticatedUser.userId,
      expectedSessionLockVersion: snapshot.lockVersion,
      now,
    });
    if (!claimed) {
      const latestShare = await this.sessionPublicShareRepository.findByPublicToken(publicToken);
      if (latestShare === null || !latestShare.isViewableAt(now)) {
        throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
      }
      const latestSession = await this.gameSessionRepository.findById(latestShare.gameSessionId);
      if (latestSession === null || !latestSession.isActive()) {
        throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
      }
      if (!latestShare.guestJoinEnabled) {
        throw new ApiError(
          403,
          'GUEST_JOIN_DISABLED',
          'この共有 URL ではゲスト枠からの参加が許可されていません。',
        );
      }
      if (latestSession.findParticipantByUserId(authenticatedUser.userId) !== null) {
        throw new ApiError(
          409,
          'ALREADY_PARTICIPATING',
          '既にこの対局の別枠へ参加しているためゲスト枠を引き継げません。',
        );
      }
      const latestSlot = latestSession.findParticipantBySlot(slotNumber);
      if (latestSlot === null) {
        throw new ApiError(
          404,
          'PARTICIPANT_SLOT_NOT_FOUND',
          '指定された参加枠は対局に存在しません。',
        );
      }
      if (latestSlot.participantType !== 'GUEST') {
        throw new ApiError(
          409,
          'SLOT_NOT_GUEST',
          '参加確定できるのは未引き継ぎのゲスト枠のみです。',
        );
      }
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        '対局状態が他の端末で更新されました。最新状態を確認して再試行してください。',
      );
    }

    const updatedSession = await this.gameSessionRepository.findById(snapshot.gameSessionId);
    if (updatedSession === null || updatedSession.isDeleted()) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '参加確定後の対局データ取得に失敗しました。');
    }

    const issuedUserRecord =
      (await this.userRepository.findById(counterpartUserId)) ??
      (counterpartUserId !== snapshot.createdUserId
        ? await this.userRepository.findById(snapshot.createdUserId)
        : null);
    if (issuedUserRecord === null) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '対局共有元のユーザー情報取得に失敗しました。');
    }

    const friendStatus = await this.resolveFriendStatus(
      authenticatedUser.userId,
      issuedUserRecord.userId,
    );
    const unclaimedPastSessionCount =
      guestOwnerUserId !== null && guestPlayerId !== null
        ? await this.sessionPublicShareRepository.countUnclaimedPastActiveSessions(
            guestOwnerUserId,
            guestPlayerId,
            snapshot.gameSessionId,
          )
        : 0;

    return {
      mutationId,
      claimedSlotNo: slotNumber,
      claimedDatetime: now.toIsoString(),
      session: updatedSession.toResponseItem(),
      issuedUser: {
        userId: issuedUserRecord.userId,
        friendCode: issuedUserRecord.friendCode,
        displayName: issuedUserRecord.displayName,
      },
      friendStatus,
      unclaimedPastSessionCount,
    };
  }

  /**
   * 認証不要の対局閲覧共有画面 00900（GET /s/:publicToken）を IP レート制限付きで検証し HTML 結果オブジェクトを返す（AUTH-CLD-013〜015 / RULE-00900-001）。
   * 公開 OFF・再発行後旧トークン・期限超過・削除済対局・不正トークンはいずれも 404 非公開案内 HTML を返す。
   *
   * @param publicToken 公開トークン（不正形式・空時は null）
   * @param clientIp レート制限用クライアント IP
   * @returns 対局閲覧共有画面 HTML 結果クラス（200 または 404）
   */
  async renderPublicViewPage(
    rawTokenSegment: string,
    clientIp: string,
  ): Promise<PublicSharePageHtml> {
    const now = this.clock.now();
    this.rateLimiter.checkAndConsume(
      `public-share:view:ip:${clientIp}`,
      PUBLIC_VIEW_IP_LIMIT,
      PUBLIC_VIEW_IP_WINDOW_SECONDS,
      now,
    );

    let token: PublicShareToken;
    try {
      token = new PublicShareToken(rawTokenSegment);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        return new PublicSharePageHtml(null);
      }
      throw error;
    }

    const shareRecord = await this.sessionPublicShareRepository.findByPublicToken(
      token.toString(),
    );
    if (shareRecord === null || !shareRecord.isViewableAt(now)) {
      return new PublicSharePageHtml(null);
    }

    const snapshot = await this.gameSessionRepository.findById(shareRecord.gameSessionId);
    if (snapshot === null || !snapshot.isActive()) {
      return new PublicSharePageHtml(null);
    }

    return new PublicSharePageHtml(snapshot);
  }
}
