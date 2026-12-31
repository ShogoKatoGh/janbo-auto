import type { Clock } from '../clock/Clock.js';
import type { WorkerConfig } from '../config/WorkerConfig.js';
import type { GameSessionRoomGateway } from '../durable/GameSessionRoomGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { GameSessionRepository } from '../repositories/GameSessionRepository.js';
import type { SessionPublicShareRepository } from '../repositories/SessionPublicShareRepository.js';
import type { UserRecord } from '../repositories/UserRepository.js';
import { OpaqueToken } from '../security/OpaqueToken.js';
import type { RateLimiter } from '../security/RateLimiter.js';
import type { SessionPublicShareItem } from '../values/GameSessionSnapshot.js';
import { PublicSharePageHtml } from '../values/PublicSharePageHtml.js';
import { UtcTimestamp } from '../values/UtcTimestamp.js';

const PUBLIC_VIEW_IP_LIMIT = 60;
const PUBLIC_VIEW_IP_WINDOW_SECONDS = 60;
const MIN_PUBLIC_TOKEN_LENGTH = 22;
const MAX_PUBLIC_TOKEN_LENGTH = 128;
const PUBLIC_TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * PUT /api/v1/sessions/:id/public-share および POST /api/v1/sessions/:id/public-share/rotate の応答データ構造。
 */
export interface PublicShareMutationOutcome {
  readonly publicShare: SessionPublicShareItem;
  readonly shareUrl: string;
}

/**
 * 閲覧共有 URL の公開制御（ON／OFF・有効期限設定・トークン再発行）および対局閲覧共有画面 00900 の描画データ解決を担うプログラムクラス。
 */
export class SessionPublicShareService {
  private readonly config: WorkerConfig;
  private readonly gameSessionRepository: GameSessionRepository;
  private readonly sessionPublicShareRepository: SessionPublicShareRepository;
  private readonly rateLimiter: RateLimiter;
  private readonly clock: Clock;
  private readonly roomGateway: GameSessionRoomGateway;

  /**
   * 閲覧共有制御に必要な設定・リポジトリ・レート制限器・時計・DO ルームゲートウェイを保持するサービスを生成する。
   *
   * @param dependencies 依存コンポーネント一式
   */
  constructor(dependencies: {
    readonly config: WorkerConfig;
    readonly gameSessionRepository: GameSessionRepository;
    readonly sessionPublicShareRepository: SessionPublicShareRepository;
    readonly rateLimiter: RateLimiter;
    readonly clock: Clock;
    readonly roomGateway: GameSessionRoomGateway;
  }) {
    this.config = dependencies.config;
    this.gameSessionRepository = dependencies.gameSessionRepository;
    this.sessionPublicShareRepository = dependencies.sessionPublicShareRepository;
    this.rateLimiter = dependencies.rateLimiter;
    this.clock = dependencies.clock;
    this.roomGateway = dependencies.roomGateway;
  }

  /**
   * 参加ログインメンバーによる閲覧共有の初回作成または公開状態・有効期限更新を実行する（AUTH-CLD-011 / RULE-CLD-012）。
   * 共有対局（SHARED）は DO 内で直列実行＋即時配信し、単独対局（PRIVATE）は D1 へ直接実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param body 入力 JsonRequestBody
   * @returns 更新済み閲覧共有情報および共有 URL
   */
  async upsertPublicShare(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    body: JsonRequestBody,
  ): Promise<PublicShareMutationOutcome> {
    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot !== null && snapshot.shareScopeType === 'SHARED') {
      return this.roomGateway.upsertPublicShare(
        gameSessionId,
        authenticatedUser.userId,
        body.toPlainObject(),
      );
    }
    return this.executeUpsertPublicShareDirect(authenticatedUser, gameSessionId, body);
  }

  /**
   * 閲覧共有の初回作成または公開状態・有効期限更新を D1 へ直接実行する（DO runSerialized 内および PRIVATE 対局共用）。
   *
   * @param authenticatedUser 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param body 入力 JsonRequestBody
   * @returns 更新済み閲覧共有情報および共有 URL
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
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局の閲覧共有を操作する権限がありません。');
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の閲覧共有は操作できません。');
    }

    const publicEnabled = body.requireBoolean('publicEnabled');
    const existing = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);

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
          '閲覧共有設定がまだ存在しないため baseVersion を指定して更新できません。',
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
        expiresDatetime: nextExpiresDatetime,
        now,
      });
      if (!created) {
        const latestSession = await this.gameSessionRepository.findById(gameSessionId);
        if (latestSession === null) {
          throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
        }
        if (latestSession.isDeleted()) {
          throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の閲覧共有は操作できません。');
        }
        const latestShare = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
        if (latestShare !== null) {
          throw latestShare.toVersionConflictError();
        }
        throw new ApiError(503, 'DB_UNAVAILABLE', '閲覧共有設定の作成に失敗しました。');
      }

      const saved = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
      if (saved === null) {
        throw new ApiError(503, 'DB_UNAVAILABLE', '作成した閲覧共有設定の読み込みに失敗しました。');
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
        throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の閲覧共有は操作できません。');
      }
      const latestShare = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
      if (latestShare === null) {
        throw new ApiError(
          404,
          'PUBLIC_SHARE_NOT_FOUND',
          'この対局の閲覧共有設定が見つかりません。',
        );
      }
      throw latestShare.toVersionConflictError();
    }

    const saved = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
    if (saved === null) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '更新後の閲覧共有設定の読み込みに失敗しました。');
    }
    return {
      publicShare: saved.toResponseItem(),
      shareUrl: saved.buildShareUrl(publicBaseUrl),
    };
  }

  /**
   * 参加ログインメンバーによる公開トークン再発行を実行し、旧トークンを即時失効させる（AUTH-CLD-011 / RULE-CLD-012）。
   * 共有対局（SHARED）は DO 内で直列実行＋即時配信し、単独対局（PRIVATE）は D1 へ直接実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param body 入力 JsonRequestBody（baseVersion 必須）
   * @returns 再発行後の閲覧共有情報および新共有 URL
   */
  async rotatePublicShare(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    body: JsonRequestBody,
  ): Promise<PublicShareMutationOutcome> {
    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot !== null && snapshot.shareScopeType === 'SHARED') {
      return this.roomGateway.rotatePublicShare(
        gameSessionId,
        authenticatedUser.userId,
        body.toPlainObject(),
      );
    }
    return this.executeRotatePublicShareDirect(authenticatedUser, gameSessionId, body);
  }

  /**
   * 公開トークン再発行を D1 へ直接実行する（DO runSerialized 内および PRIVATE 対局共用）。
   *
   * @param authenticatedUser 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param body 入力 JsonRequestBody（baseVersion 必須）
   * @returns 再発行後の閲覧共有情報および新共有 URL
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
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局の閲覧共有を操作する権限がありません。');
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の閲覧共有は操作できません。');
    }

    const existing = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
    if (existing === null) {
      throw new ApiError(
        404,
        'PUBLIC_SHARE_NOT_FOUND',
        'この対局の閲覧共有設定はまだ作成されていません。',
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
        throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局の閲覧共有は操作できません。');
      }
      const latestShare = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
      if (latestShare === null) {
        throw new ApiError(
          404,
          'PUBLIC_SHARE_NOT_FOUND',
          'この対局の閲覧共有設定が見つかりません。',
        );
      }
      throw latestShare.toVersionConflictError();
    }

    const saved = await this.sessionPublicShareRepository.findBySessionId(gameSessionId);
    if (saved === null) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '再発行後の閲覧共有設定の読み込みに失敗しました。');
    }
    const publicBaseUrl = this.config.requirePublicBaseUrl();
    return {
      publicShare: saved.toResponseItem(),
      shareUrl: saved.buildShareUrl(publicBaseUrl),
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
    publicToken: string | null,
    clientIp: string,
  ): Promise<PublicSharePageHtml> {
    const now = this.clock.now();
    this.rateLimiter.checkAndConsume(
      `public-share:view:ip:${clientIp}`,
      PUBLIC_VIEW_IP_LIMIT,
      PUBLIC_VIEW_IP_WINDOW_SECONDS,
      now,
    );

    if (
      publicToken === null ||
      publicToken.length < MIN_PUBLIC_TOKEN_LENGTH ||
      publicToken.length > MAX_PUBLIC_TOKEN_LENGTH ||
      !PUBLIC_TOKEN_PATTERN.test(publicToken)
    ) {
      return new PublicSharePageHtml(null);
    }

    const shareRecord = await this.sessionPublicShareRepository.findByPublicToken(publicToken);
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
