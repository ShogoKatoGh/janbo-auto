import type { Clock } from '../clock/Clock.js';
import { SystemClock } from '../clock/SystemClock.js';
import type { WorkerConfig } from '../config/WorkerConfig.js';
import { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { GameSessionRoomGateway } from '../durable/GameSessionRoomGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { AppleIdentityClient } from '../external/AppleIdentityClient.js';
import type { EmailSender } from '../external/EmailSender.js';
import { LiveAppleIdentityClient } from '../external/LiveAppleIdentityClient.js';
import { ResendEmailSender } from '../external/ResendEmailSender.js';
import { AccountDeletionRepository } from '../repositories/AccountDeletionRepository.js';
import { EmailOtpRepository } from '../repositories/EmailOtpRepository.js';
import { FreeRuleRepository } from '../repositories/FreeRuleRepository.js';
import { FreeSessionRepository } from '../repositories/FreeSessionRepository.js';
import { FriendRelationRepository } from '../repositories/FriendRelationRepository.js';
import { GameSessionRepository } from '../repositories/GameSessionRepository.js';
import { GuestClaimRepository } from '../repositories/GuestClaimRepository.js';
import { GuestPlayerRepository } from '../repositories/GuestPlayerRepository.js';
import { RefreshTokenRepository } from '../repositories/RefreshTokenRepository.js';
import { ScoringRuleRepository } from '../repositories/ScoringRuleRepository.js';
import { SessionPublicShareRepository } from '../repositories/SessionPublicShareRepository.js';
import { SyncRepository } from '../repositories/SyncRepository.js';
import { UserRepository } from '../repositories/UserRepository.js';
import { AccountRoute } from '../routes/AccountRoute.js';
import { AppleAppSiteAssociationRoute } from '../routes/AppleAppSiteAssociationRoute.js';
import { AuthRoute } from '../routes/AuthRoute.js';
import { FreeRuleRoute } from '../routes/FreeRuleRoute.js';
import { FreeSessionRoute } from '../routes/FreeSessionRoute.js';
import { FriendRoute } from '../routes/FriendRoute.js';
import { GuestClaimRoute } from '../routes/GuestClaimRoute.js';
import { GuestRoute } from '../routes/GuestRoute.js';
import { HealthRoute } from '../routes/HealthRoute.js';
import { RuleRoute } from '../routes/RuleRoute.js';
import { SessionPublicShareRoute } from '../routes/SessionPublicShareRoute.js';
import { SessionRoute } from '../routes/SessionRoute.js';
import { SyncRoute } from '../routes/SyncRoute.js';
import { AesGcmCipher } from '../security/AesGcmCipher.js';
import { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { IdempotencyStore } from '../security/IdempotencyStore.js';
import { InMemoryIdempotencyStore } from '../security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from '../security/InMemoryRateLimiter.js';
import { JwtTokenSigner } from '../security/JwtTokenSigner.js';
import type { RateLimiter } from '../security/RateLimiter.js';
import { SecretHasher } from '../security/SecretHasher.js';
import { AccountService } from '../services/AccountService.js';
import { AuthService } from '../services/AuthService.js';
import { FreeRuleService } from '../services/FreeRuleService.js';
import { FreeSessionService } from '../services/FreeSessionService.js';
import { FriendService } from '../services/FriendService.js';
import { GameSessionService } from '../services/GameSessionService.js';
import { GuestClaimService } from '../services/GuestClaimService.js';
import { GuestPlayerService } from '../services/GuestPlayerService.js';
import { ScoringRuleService } from '../services/ScoringRuleService.js';
import { SessionPublicShareService } from '../services/SessionPublicShareService.js';
import { SyncService } from '../services/SyncService.js';

const HEALTH_PATH = '/api/v1/health';
const APPLE_APP_SITE_ASSOCIATION_PATH = '/.well-known/apple-app-site-association';
const ACCOUNT_PATH = '/api/v1/account';
const GUESTS_PATH = '/api/v1/guests';
const GUEST_CLAIMS_PATH = '/api/v1/guest-claims';
const RULES_PATH = '/api/v1/rules';
const FREE_RULES_PATH = '/api/v1/free-rules';
const SESSIONS_PATH = '/api/v1/sessions';
const FREE_SESSIONS_PATH = '/api/v1/free-sessions';
const PUBLIC_SHARES_API_PATH = '/api/v1/public-shares';
const FRIENDS_PATH = '/api/v1/friends';
const PUBLIC_SHARE_VIEW_PATH = '/s';
const AUTH_PATHS = new Set<string>([
  '/api/v1/auth/otp/request',
  '/api/v1/auth/otp/verify',
  '/api/v1/auth/apple',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
]);
const SYNC_PATHS = new Set<string>([
  '/api/v1/sync/initial-upload',
  '/api/v1/sync/bootstrap',
]);
const ALLOWED_CORS_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_CORS_HEADERS = 'Authorization, Content-Type';
const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

/**
 * WorkerRouter へ外部連携クライアント・レート制限器・冪等ストア・時計を差し替えるための依存注入オプション。
 */
export interface WorkerRouterDependencies {
  readonly emailSender?: EmailSender;
  readonly appleIdentityClient?: AppleIdentityClient;
  readonly rateLimiter?: RateLimiter;
  readonly idempotencyStore?: IdempotencyStore;
  readonly clock?: Clock;
}

/**
 * 全 HTTP リクエストのセキュリティヘッダ・CORS 検証・ルーティング・統一エラー応答を担う入口プログラムクラス。
 */
export class WorkerRouter {
  private readonly config: WorkerConfig;
  private readonly dependencies: WorkerRouterDependencies;

  /**
   * 設定保持クラスおよび任意の差し替え依存を受け取りルーターを生成する。
   *
   * @param config Workers 実行環境設定
   * @param dependencies 外部クライアント・レート制限器・冪等ストア・時計の任意差し替え依存
   */
  constructor(config: WorkerConfig, dependencies: WorkerRouterDependencies = {}) {
    this.config = config;
    this.dependencies = dependencies;
  }

  /**
   * 共通セキュリティヘッダを構築し、Origin ヘッダが存在する場合は CORS 許可判定を適用する。
   *
   * @param request 受信 HTTP リクエスト
   * @returns 共通レスポンスヘッダ
   */
  buildResponseHeaders(request: Request): Headers {
    const headers = new Headers(SECURITY_HEADERS);

    const origin = request.headers.get('Origin');
    if (origin !== null) {
      headers.set('Vary', 'Origin');
      if (this.config.isOriginAllowed(origin)) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Access-Control-Allow-Methods', ALLOWED_CORS_METHODS);
        headers.set('Access-Control-Allow-Headers', ALLOWED_CORS_HEADERS);
        headers.set('Access-Control-Max-Age', '86400');
      }
    }
    return headers;
  }

  /**
   * 認証ルート（/api/v1/auth/*）処理用の AuthRoute インスタンスを構成して返す。
   *
   * @returns 構成済み AuthRoute
   */
  createAuthRoute(): AuthRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const otpRepository = new EmailOtpRepository(gateway);
    const refreshTokenRepository = new RefreshTokenRepository(gateway);
    const jwtSecret = this.config.requireJwtSigningSecret();
    const secretHasher = new SecretHasher(jwtSecret);
    const aesGcmCipher = new AesGcmCipher(this.config.requireTokenEncryptionKey());
    const jwtTokenSigner = new JwtTokenSigner(jwtSecret, this.config.requirePublicBaseUrl());
    const clock = this.dependencies.clock ?? new SystemClock();
    const rateLimiter = this.dependencies.rateLimiter ?? new InMemoryRateLimiter();
    const emailSender =
      this.dependencies.emailSender ??
      new ResendEmailSender(
        this.config.requireResendApiKey(),
        this.config.requireResendFromAddress(),
      );
    const appleIdentityClient =
      this.dependencies.appleIdentityClient ??
      new LiveAppleIdentityClient(
        this.config.requireAppleTeamId(),
        this.config.requireAppleKeyId(),
        this.config.requireApplePrivateKey(),
      );

    const authService = new AuthService({
      config: this.config,
      userRepository,
      otpRepository,
      refreshTokenRepository,
      secretHasher,
      aesGcmCipher,
      jwtTokenSigner,
      emailSender,
      appleIdentityClient,
      rateLimiter,
      clock,
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new AuthRoute(authService, bearerAuthenticator);
  }

  /**
   * アカウント管理ルート（/api/v1/account）処理用の AccountRoute インスタンスを構成して返す。
   *
   * @returns 構成済み AccountRoute
   */
  createAccountRoute(): AccountRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const deletionRepository = new AccountDeletionRepository(gateway);
    const jwtTokenSigner = new JwtTokenSigner(
      this.config.requireJwtSigningSecret(),
      this.config.requirePublicBaseUrl(),
    );
    const aesGcmCipher = new AesGcmCipher(this.config.requireTokenEncryptionKey());
    const clock = this.dependencies.clock ?? new SystemClock();
    const appleIdentityClient =
      this.dependencies.appleIdentityClient ??
      new LiveAppleIdentityClient(
        this.config.requireAppleTeamId(),
        this.config.requireAppleKeyId(),
        this.config.requireApplePrivateKey(),
      );
    const accountService = new AccountService({
      config: this.config,
      userRepository,
      deletionRepository,
      aesGcmCipher,
      appleIdentityClient,
      clock,
      roomGateway: this.createRequiredRoomGateway(),
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new AccountRoute(accountService, bearerAuthenticator);
  }

  /**
   * 初期同期ルート（/api/v1/sync/*）処理用の SyncRoute インスタンスを構成して返す。
   *
   * @returns 構成済み SyncRoute
   */
  createSyncRoute(): SyncRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const guestPlayerRepository = new GuestPlayerRepository(gateway);
    const scoringRuleRepository = new ScoringRuleRepository(gateway);
    const gameSessionRepository = new GameSessionRepository(gateway);
    const freeRuleRepository = new FreeRuleRepository(gateway);
    const freeSessionRepository = new FreeSessionRepository(gateway);
    const friendRelationRepository = new FriendRelationRepository(gateway);
    const guestClaimRepository = new GuestClaimRepository(gateway);
    const syncRepository = new SyncRepository(gateway);
    const jwtTokenSigner = new JwtTokenSigner(
      this.config.requireJwtSigningSecret(),
      this.config.requirePublicBaseUrl(),
    );
    const clock = this.dependencies.clock ?? new SystemClock();
    const idempotencyStore = this.dependencies.idempotencyStore ?? new InMemoryIdempotencyStore();
    const syncService = new SyncService({
      userRepository,
      guestPlayerRepository,
      scoringRuleRepository,
      gameSessionRepository,
      freeRuleRepository,
      freeSessionRepository,
      friendRelationRepository,
      guestClaimRepository,
      syncRepository,
      idempotencyStore,
      clock,
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new SyncRoute(syncService, bearerAuthenticator);
  }

  /**
   * 必須バインディング GAME_SESSION_ROOM から GameSessionRoomGateway を生成する。未バインド時は即 500 CONFIG_MISSING を送出する。
   *
   * @returns GameSessionRoomGateway
   */
  createRequiredRoomGateway(): GameSessionRoomGateway {
    return new GameSessionRoomGateway(this.config.requireGameSessionRoomNamespace());
  }

  /**
   * クラウド対局ルート（/api/v1/sessions*）処理用の SessionRoute インスタンスを構成して返す。
   *
   * @returns 構成済み SessionRoute
   */
  createSessionRoute(): SessionRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const guestPlayerRepository = new GuestPlayerRepository(gateway);
    const scoringRuleRepository = new ScoringRuleRepository(gateway);
    const gameSessionRepository = new GameSessionRepository(gateway);
    const jwtSecret = this.config.requireJwtSigningSecret();
    const issuer = this.config.requirePublicBaseUrl();
    const jwtTokenSigner = new JwtTokenSigner(jwtSecret, issuer);
    const clock = this.dependencies.clock ?? new SystemClock();
    const idempotencyStore = this.dependencies.idempotencyStore ?? new InMemoryIdempotencyStore();
    const gameSessionService = new GameSessionService({
      gameSessionRepository,
      guestPlayerRepository,
      scoringRuleRepository,
      idempotencyStore,
      clock,
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new SessionRoute({
      gameSessionService,
      bearerAuthenticator,
      jwtTokenSigner,
      userRepository,
      clock,
      roomGateway: this.createRequiredRoomGateway(),
    });
  }

  /**
   * ゲスト台帳ルート（/api/v1/guests*）処理用の GuestRoute インスタンスを構成して返す。
   *
   * @returns 構成済み GuestRoute
   */
  createGuestRoute(): GuestRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const guestPlayerRepository = new GuestPlayerRepository(gateway);
    const jwtTokenSigner = new JwtTokenSigner(
      this.config.requireJwtSigningSecret(),
      this.config.requirePublicBaseUrl(),
    );
    const clock = this.dependencies.clock ?? new SystemClock();
    const guestPlayerService = new GuestPlayerService({
      guestPlayerRepository,
      clock,
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new GuestRoute(guestPlayerService, bearerAuthenticator);
  }

  /**
   * 計算ルール台帳ルート（/api/v1/rules*）処理用の RuleRoute インスタンスを構成して返す。
   *
   * @returns 構成済み RuleRoute
   */
  createRuleRoute(): RuleRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const scoringRuleRepository = new ScoringRuleRepository(gateway);
    const jwtTokenSigner = new JwtTokenSigner(
      this.config.requireJwtSigningSecret(),
      this.config.requirePublicBaseUrl(),
    );
    const clock = this.dependencies.clock ?? new SystemClock();
    const scoringRuleService = new ScoringRuleService({
      scoringRuleRepository,
      clock,
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new RuleRoute(scoringRuleService, bearerAuthenticator);
  }

  /**
   * フリー計算ルール台帳ルート（/api/v1/free-rules*）処理用の FreeRuleRoute インスタンスを構成して返す。
   *
   * @returns 構成済み FreeRuleRoute
   */
  createFreeRuleRoute(): FreeRuleRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const freeRuleRepository = new FreeRuleRepository(gateway);
    const jwtTokenSigner = new JwtTokenSigner(
      this.config.requireJwtSigningSecret(),
      this.config.requirePublicBaseUrl(),
    );
    const clock = this.dependencies.clock ?? new SystemClock();
    const freeRuleService = new FreeRuleService({
      freeRuleRepository,
      clock,
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new FreeRuleRoute(freeRuleService, bearerAuthenticator);
  }

  /**
   * フリー対局ルート（/api/v1/free-sessions*）処理用の FreeSessionRoute インスタンスを構成して返す（DO 不使用）。
   *
   * @returns 構成済み FreeSessionRoute
   */
  createFreeSessionRoute(): FreeSessionRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const freeRuleRepository = new FreeRuleRepository(gateway);
    const freeSessionRepository = new FreeSessionRepository(gateway);
    const jwtTokenSigner = new JwtTokenSigner(
      this.config.requireJwtSigningSecret(),
      this.config.requirePublicBaseUrl(),
    );
    const clock = this.dependencies.clock ?? new SystemClock();
    const idempotencyStore = this.dependencies.idempotencyStore ?? new InMemoryIdempotencyStore();
    const freeSessionService = new FreeSessionService({
      freeSessionRepository,
      freeRuleRepository,
      idempotencyStore,
      clock,
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new FreeSessionRoute(freeSessionService, bearerAuthenticator);
  }

  /**
   * フレンド管理・ブロックルート（/api/v1/friends*）処理用の FriendRoute インスタンスを構成して返す。
   *
   * @returns 構成済み FriendRoute
   */
  createFriendRoute(): FriendRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const friendRelationRepository = new FriendRelationRepository(gateway);
    const jwtTokenSigner = new JwtTokenSigner(
      this.config.requireJwtSigningSecret(),
      this.config.requirePublicBaseUrl(),
    );
    const clock = this.dependencies.clock ?? new SystemClock();
    const friendService = new FriendService({
      userRepository,
      friendRelationRepository,
      clock,
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new FriendRoute(friendService, bearerAuthenticator);
  }

  /**
   * 過去ゲスト一括引き継ぎルート（/api/v1/guest-claims*）処理用の GuestClaimRoute インスタンスを構成して返す。
   *
   * @returns 構成済み GuestClaimRoute
   */
  createGuestClaimRoute(): GuestClaimRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const guestPlayerRepository = new GuestPlayerRepository(gateway);
    const friendRelationRepository = new FriendRelationRepository(gateway);
    const guestClaimRepository = new GuestClaimRepository(gateway);
    const jwtTokenSigner = new JwtTokenSigner(
      this.config.requireJwtSigningSecret(),
      this.config.requirePublicBaseUrl(),
    );
    const clock = this.dependencies.clock ?? new SystemClock();
    const idempotencyStore = this.dependencies.idempotencyStore ?? new InMemoryIdempotencyStore();
    const guestClaimService = new GuestClaimService({
      guestClaimRepository,
      guestPlayerRepository,
      friendRelationRepository,
      userRepository,
      idempotencyStore,
      clock,
      roomGateway: this.createRequiredRoomGateway(),
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new GuestClaimRoute(guestClaimService, bearerAuthenticator);
  }

  /**
   * 対局共有制御 API・アプリ内閲覧 JSON API・ゲスト枠参加確定 API および対局閲覧共有画面 00900（/s/:publicToken）処理用の SessionPublicShareRoute インスタンスを構成して返す。
   *
   * @returns 構成済み SessionPublicShareRoute
   */
  createSessionPublicShareRoute(): SessionPublicShareRoute {
    const gateway = new D1DatabaseGateway(this.config.requireDb());
    const userRepository = new UserRepository(gateway);
    const gameSessionRepository = new GameSessionRepository(gateway);
    const sessionPublicShareRepository = new SessionPublicShareRepository(gateway);
    const friendRelationRepository = new FriendRelationRepository(gateway);
    const jwtTokenSigner = new JwtTokenSigner(
      this.config.requireJwtSigningSecret(),
      this.config.requirePublicBaseUrl(),
    );
    const clock = this.dependencies.clock ?? new SystemClock();
    const rateLimiter = this.dependencies.rateLimiter ?? new InMemoryRateLimiter();
    const sessionPublicShareService = new SessionPublicShareService({
      config: this.config,
      gameSessionRepository,
      sessionPublicShareRepository,
      friendRelationRepository,
      userRepository,
      rateLimiter,
      clock,
      roomGateway: this.createRequiredRoomGateway(),
    });
    const bearerAuthenticator = new BearerAuthenticator(jwtTokenSigner, userRepository, clock);
    return new SessionPublicShareRoute(sessionPublicShareService, bearerAuthenticator);
  }

  /**
   * HTTP リクエストを処理し、正常応答または統一エラー JSON 応答を返す。
   *
   * @param request 受信 HTTP リクエスト
   * @returns HTTP レスポンス
   */
  async handle(request: Request): Promise<Response> {
    let responseHeaders = new Headers(SECURITY_HEADERS);
    try {
      responseHeaders = this.buildResponseHeaders(request);

      if (request.method === 'OPTIONS') {
        const origin = request.headers.get('Origin');
        if (origin !== null && !responseHeaders.has('Access-Control-Allow-Origin')) {
          throw new ApiError(
            403,
            'CORS_ORIGIN_FORBIDDEN',
            '許可されていないオリジンからのリクエストです。',
          );
        }
        return new Response(null, {
          status: 204,
          headers: responseHeaders,
        });
      }

      const url = new URL(request.url);
      if (url.pathname === APPLE_APP_SITE_ASSOCIATION_PATH) {
        return new AppleAppSiteAssociationRoute(this.config).handle(request, responseHeaders);
      }

      if (url.pathname === HEALTH_PATH) {
        if (request.method !== 'GET') {
          responseHeaders.set('Allow', 'GET, OPTIONS');
          throw new ApiError(
            405,
            'METHOD_NOT_ALLOWED',
            'このエンドポイントでは指定された HTTP メソッドを使用できません。',
          );
        }
        const gateway = new D1DatabaseGateway(this.config.requireDb());
        return await new HealthRoute(gateway).handle(responseHeaders);
      }

      if (AUTH_PATHS.has(url.pathname)) {
        return await this.createAuthRoute().handle(request, url.pathname, responseHeaders);
      }

      if (url.pathname === ACCOUNT_PATH) {
        return await this.createAccountRoute().handle(request, responseHeaders);
      }

      if (SYNC_PATHS.has(url.pathname)) {
        return await this.createSyncRoute().handle(request, url.pathname, responseHeaders);
      }

      if (url.pathname === GUESTS_PATH || url.pathname.startsWith(`${GUESTS_PATH}/`)) {
        return await this.createGuestRoute().handle(request, url.pathname, responseHeaders);
      }

      if (
        url.pathname === GUEST_CLAIMS_PATH ||
        url.pathname.startsWith(`${GUEST_CLAIMS_PATH}/`)
      ) {
        return await this.createGuestClaimRoute().handle(request, url.pathname, responseHeaders);
      }

      if (url.pathname === RULES_PATH || url.pathname.startsWith(`${RULES_PATH}/`)) {
        return await this.createRuleRoute().handle(request, url.pathname, responseHeaders);
      }

      if (url.pathname === FREE_RULES_PATH || url.pathname.startsWith(`${FREE_RULES_PATH}/`)) {
        return await this.createFreeRuleRoute().handle(request, url.pathname, responseHeaders);
      }

      if (url.pathname === FREE_SESSIONS_PATH || url.pathname.startsWith(`${FREE_SESSIONS_PATH}/`)) {
        return await this.createFreeSessionRoute().handle(request, url.pathname, responseHeaders);
      }

      if (url.pathname === SESSIONS_PATH || url.pathname.startsWith(`${SESSIONS_PATH}/`)) {
        if (url.pathname.startsWith(`${SESSIONS_PATH}/`)) {
          const remainder = url.pathname.slice(`${SESSIONS_PATH}/`.length);
          const slashIndex = remainder.indexOf('/');
          const subPath = slashIndex >= 0 ? remainder.slice(slashIndex) : '';
          if (subPath === '/public-share' || subPath.startsWith('/public-share/')) {
            return await this.createSessionPublicShareRoute().handle(
              request,
              url.pathname,
              responseHeaders,
            );
          }
        }
        return await this.createSessionRoute().handle(request, url.pathname, responseHeaders);
      }

      if (
        url.pathname === PUBLIC_SHARES_API_PATH ||
        url.pathname.startsWith(`${PUBLIC_SHARES_API_PATH}/`) ||
        url.pathname === PUBLIC_SHARE_VIEW_PATH ||
        url.pathname.startsWith(`${PUBLIC_SHARE_VIEW_PATH}/`)
      ) {
        return await this.createSessionPublicShareRoute().handle(
          request,
          url.pathname,
          responseHeaders,
        );
      }

      if (url.pathname === FRIENDS_PATH || url.pathname.startsWith(`${FRIENDS_PATH}/`)) {
        return await this.createFriendRoute().handle(request, url, responseHeaders);
      }

      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    } catch (error) {
      if (error instanceof ApiError) {
        return error.toResponse(responseHeaders);
      }
      return new ApiError(
        500,
        'INTERNAL_SERVER_ERROR',
        'サーバー内部エラーが発生しました。',
      ).toResponse(responseHeaders);
    }
  }
}
