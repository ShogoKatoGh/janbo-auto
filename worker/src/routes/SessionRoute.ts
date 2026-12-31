import type { Clock } from '../clock/Clock.js';
import type { GameSessionRoomGateway } from '../durable/GameSessionRoomGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { PathResourceId } from '../http/PathResourceId.js';
import type { UserRecord, UserRepository } from '../repositories/UserRepository.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { JwtTokenSigner } from '../security/JwtTokenSigner.js';
import type { GameSessionService } from '../services/GameSessionService.js';

const SESSIONS_COLLECTION_PATH = '/api/v1/sessions';
const MUTATIONS_SUFFIX = '/mutations';
const WS_TICKET_SUFFIX = '/ws-ticket';
const WS_SUFFIX = '/ws';

/**
 * クラウド対局 CRUD・更新・WebSocket チケット発行・WebSocket 接続エンドポイントの HTTP 入口プログラムクラス。
 */
export class SessionRoute {
  private readonly gameSessionService: GameSessionService;
  private readonly bearerAuthenticator: BearerAuthenticator;
  private readonly jwtTokenSigner: JwtTokenSigner;
  private readonly userRepository: UserRepository;
  private readonly clock: Clock;
  private readonly roomGateway: GameSessionRoomGateway;

  /**
   * 対局サービス・認証器・JWT/チケット署名器・ユーザーリポジトリ・時計・DO ルームゲートウェイを保持するルートを生成する。
   *
   * @param dependencies 依存コンポーネント一式
   */
  constructor(dependencies: {
    readonly gameSessionService: GameSessionService;
    readonly bearerAuthenticator: BearerAuthenticator;
    readonly jwtTokenSigner: JwtTokenSigner;
    readonly userRepository: UserRepository;
    readonly clock: Clock;
    readonly roomGateway: GameSessionRoomGateway;
  }) {
    this.gameSessionService = dependencies.gameSessionService;
    this.bearerAuthenticator = dependencies.bearerAuthenticator;
    this.jwtTokenSigner = dependencies.jwtTokenSigner;
    this.userRepository = dependencies.userRepository;
    this.clock = dependencies.clock;
    this.roomGateway = dependencies.roomGateway;
  }

  /**
   * WebSocket 接続要求の認証（Authorization: Bearer またはクエリ ?ticket=）と M_USER ACTIVE 検証を実行する。
   *
   * @param request 受信 HTTP リクエスト
   * @param gameSessionId 接続先対局セッション ID
   * @returns 認証済みユーザーおよびチケット使用時の jti
   */
  async authenticateWebSocketRequest(
    request: Request,
    gameSessionId: string,
  ): Promise<{ readonly user: UserRecord; readonly ticketJti: string | null }> {
    const authHeader = request.headers.get('Authorization');
    if (authHeader !== null) {
      const user = await this.bearerAuthenticator.authenticateRequired(request);
      return { user, ticketJti: null };
    }

    const url = new URL(request.url);
    const rawTicket = url.searchParams.get('ticket');
    if (rawTicket === null || rawTicket.trim().length === 0) {
      throw new ApiError(401, 'UNAUTHORIZED', 'WebSocket 接続には認証が必要です。');
    }

    const verified = await this.jwtTokenSigner.verifyWsTicket(
      rawTicket.trim(),
      gameSessionId,
      this.clock.now(),
    );
    const user = await this.userRepository.findById(verified.userId);
    if (user === null || user.userStatus !== 'ACTIVE') {
      throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
    }
    return {
      user,
      ticketJti: verified.jti,
    };
  }

  /**
   * /api/v1/sessions 配下のリクエストを処理して HTTP レスポンス（JSON または 101 WebSocket）を返す。
   *
   * @param request 受信 HTTP リクエスト
   * @param pathname リクエストパス
   * @param baseHeaders 共通セキュリティヘッダおよび CORS ヘッダ
   * @returns HTTP レスポンス
   */
  async handle(
    request: Request,
    pathname: string,
    baseHeaders: Headers,
  ): Promise<Response> {
    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');

    if (pathname === SESSIONS_COLLECTION_PATH) {
      if (request.method !== 'GET' && request.method !== 'POST') {
        baseHeaders.set('Allow', 'GET, POST, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }

      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      if (request.method === 'GET') {
        const result = await this.gameSessionService.listSessions(authenticatedUser);
        return new Response(JSON.stringify(result), {
          status: 200,
          headers,
        });
      }

      let parsedJson: unknown;
      try {
        parsedJson = await request.json();
      } catch {
        throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
      }
      const body = new JsonRequestBody(parsedJson);
      const result = await this.gameSessionService.createSession(authenticatedUser, body);
      return new Response(JSON.stringify(result), {
        status: 201,
        headers,
      });
    }

    const prefix = `${SESSIONS_COLLECTION_PATH}/`;
    if (!pathname.startsWith(prefix)) {
      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }

    const remainder = pathname.slice(prefix.length);
    if (!remainder.includes('/')) {
      const gameSessionId = new PathResourceId(pathname, SESSIONS_COLLECTION_PATH).toString();
      if (request.method !== 'GET') {
        baseHeaders.set('Allow', 'GET, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }

      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      const result = await this.gameSessionService.getSession(authenticatedUser, gameSessionId);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    if (remainder.endsWith(MUTATIONS_SUFFIX)) {
      const sessionPath = pathname.slice(0, -MUTATIONS_SUFFIX.length);
      const gameSessionId = new PathResourceId(sessionPath, SESSIONS_COLLECTION_PATH).toString();
      if (request.method !== 'POST') {
        baseHeaders.set('Allow', 'POST, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }

      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      let parsedJson: unknown;
      try {
        parsedJson = await request.json();
      } catch {
        throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
      }

      if (await this.gameSessionService.isSharedSession(gameSessionId)) {
        const result = await this.roomGateway.mutateSession(
          gameSessionId,
          authenticatedUser.userId,
          parsedJson,
        );
        return new Response(JSON.stringify(result), {
          status: 200,
          headers,
        });
      }

      const body = new JsonRequestBody(parsedJson);
      const result = await this.gameSessionService.mutateSession(
        authenticatedUser,
        gameSessionId,
        body,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    if (remainder.endsWith(WS_TICKET_SUFFIX)) {
      const sessionPath = pathname.slice(0, -WS_TICKET_SUFFIX.length);
      const gameSessionId = new PathResourceId(sessionPath, SESSIONS_COLLECTION_PATH).toString();
      if (request.method !== 'POST') {
        baseHeaders.set('Allow', 'POST, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }

      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      const { session } = await this.gameSessionService.getSession(
        authenticatedUser,
        gameSessionId,
      );
      if (session.shareScopeType !== 'SHARED') {
        throw new ApiError(
          409,
          'SESSION_NOT_SHARED',
          'リアルタイム同期は共有対局でのみ利用できます。',
        );
      }
      const signed = await this.jwtTokenSigner.signWsTicket(
        authenticatedUser.userId,
        gameSessionId,
        this.clock.now(),
      );
      return new Response(
        JSON.stringify({
          ticket: signed.ticket,
          gameSessionId: signed.gameSessionId,
          expiresAt: signed.expiresAt.toIsoString(),
          expiresInSeconds: signed.expiresInSeconds,
        }),
        {
          status: 200,
          headers,
        },
      );
    }

    if (remainder.endsWith(WS_SUFFIX)) {
      const sessionPath = pathname.slice(0, -WS_SUFFIX.length);
      const gameSessionId = new PathResourceId(sessionPath, SESSIONS_COLLECTION_PATH).toString();
      if (request.method !== 'GET') {
        baseHeaders.set('Allow', 'GET, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }

      const upgradeHeader = request.headers.get('Upgrade');
      if (upgradeHeader === null || upgradeHeader.toLowerCase() !== 'websocket') {
        baseHeaders.set('Upgrade', 'websocket');
        throw new ApiError(
          426,
          'UPGRADE_REQUIRED',
          'WebSocket 接続には Upgrade: websocket ヘッダが必要です。',
        );
      }

      const { user, ticketJti } = await this.authenticateWebSocketRequest(request, gameSessionId);
      const { session } = await this.gameSessionService.getSession(user, gameSessionId);
      if (session.shareScopeType !== 'SHARED') {
        throw new ApiError(
          409,
          'SESSION_NOT_SHARED',
          'リアルタイム同期は共有対局でのみ利用できます。',
        );
      }
      return this.roomGateway.connectWebSocket(gameSessionId, user.userId, ticketJti);
    }

    throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
  }
}
