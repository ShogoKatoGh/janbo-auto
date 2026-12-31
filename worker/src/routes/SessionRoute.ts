import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { PathResourceId } from '../http/PathResourceId.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { GameSessionService } from '../services/GameSessionService.js';

const SESSIONS_COLLECTION_PATH = '/api/v1/sessions';
const MUTATIONS_SUFFIX = '/mutations';

/**
 * クラウド対局 CRUD・更新エンドポイント（GET/POST /api/v1/sessions・GET /api/v1/sessions/:id・POST /api/v1/sessions/:id/mutations）の HTTP 入口プログラムクラス。
 */
export class SessionRoute {
  private readonly gameSessionService: GameSessionService;
  private readonly bearerAuthenticator: BearerAuthenticator;

  /**
   * 対局サービスと Bearer 認証器を保持するルートを生成する。
   *
   * @param gameSessionService 対局サービス
   * @param bearerAuthenticator Bearer 認証器
   */
  constructor(
    gameSessionService: GameSessionService,
    bearerAuthenticator: BearerAuthenticator,
  ) {
    this.gameSessionService = gameSessionService;
    this.bearerAuthenticator = bearerAuthenticator;
  }

  /**
   * /api/v1/sessions 配下のリクエストを処理して JSON レスポンスを返す。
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

    throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
  }
}
