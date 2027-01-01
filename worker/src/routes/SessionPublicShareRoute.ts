import { ApiError } from '../errors/ApiError.js';
import { ClientIp } from '../http/ClientIp.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { PathResourceId } from '../http/PathResourceId.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { SessionPublicShareService } from '../services/SessionPublicShareService.js';

const SESSIONS_COLLECTION_PATH = '/api/v1/sessions';
const PUBLIC_SHARE_SUBPATH = '/public-share';
const PUBLIC_SHARE_ROTATE_SUBPATH = '/public-share/rotate';
const PUBLIC_SHARES_API_PREFIX = '/api/v1/public-shares';
const PUBLIC_VIEW_PREFIX = '/s';

/**
 * 対局共有制御 API（PUT /api/v1/sessions/:id/public-share・POST /api/v1/sessions/:id/public-share/rotate）、
 * アプリ内閲覧専用 JSON API（GET /api/v1/public-shares/:publicToken）、
 * 共有 URL ゲスト枠参加確定 API（POST /api/v1/public-shares/:publicToken/claim）、
 * および対局閲覧共有画面 00900（GET /s/:publicToken）の HTTP 入口プログラムクラス。
 */
export class SessionPublicShareRoute {
  private readonly sessionPublicShareService: SessionPublicShareService;
  private readonly bearerAuthenticator: BearerAuthenticator;

  /**
   * 対局共有サービスと Bearer 認証器を保持するルートを生成する。
   *
   * @param sessionPublicShareService 対局共有サービス
   * @param bearerAuthenticator Bearer 認証器
   */
  constructor(
    sessionPublicShareService: SessionPublicShareService,
    bearerAuthenticator: BearerAuthenticator,
  ) {
    this.sessionPublicShareService = sessionPublicShareService;
    this.bearerAuthenticator = bearerAuthenticator;
  }

  /**
   * 対局共有制御 API・アプリ内閲覧 JSON API・ゲスト枠参加確定 API・対局閲覧共有画面 00900 のリクエストを処理して HTTP レスポンスを返す。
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
    // 1. GET /s/:publicToken（認証不要・対局閲覧共有画面 00900 HTML）
    if (pathname === PUBLIC_VIEW_PREFIX || pathname.startsWith(`${PUBLIC_VIEW_PREFIX}/`)) {
      if (request.method !== 'GET') {
        baseHeaders.set('Allow', 'GET, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }

      const viewPrefix = `${PUBLIC_VIEW_PREFIX}/`;
      const rawTokenSegment = pathname.startsWith(viewPrefix)
        ? pathname.slice(viewPrefix.length)
        : '';

      const clientIp = new ClientIp(request).toString();
      const page = await this.sessionPublicShareService.renderPublicViewPage(
        rawTokenSegment,
        clientIp,
      );
      return page.toResponse(baseHeaders);
    }

    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');

    // 2. GET /api/v1/public-shares/:publicToken および POST /api/v1/public-shares/:publicToken/claim
    if (
      pathname === PUBLIC_SHARES_API_PREFIX ||
      pathname.startsWith(`${PUBLIC_SHARES_API_PREFIX}/`)
    ) {
      const apiPrefix = `${PUBLIC_SHARES_API_PREFIX}/`;
      if (!pathname.startsWith(apiPrefix)) {
        throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
      }
      const remainder = pathname.slice(apiPrefix.length);
      if (remainder.length === 0) {
        throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
      }
      const slashIndex = remainder.indexOf('/');

      if (slashIndex < 0) {
        // GET /api/v1/public-shares/:publicToken
        if (request.method !== 'GET') {
          baseHeaders.set('Allow', 'GET, OPTIONS');
          throw new ApiError(
            405,
            'METHOD_NOT_ALLOWED',
            'このエンドポイントでは指定された HTTP メソッドを使用できません。',
          );
        }
        const authenticatedUser = await this.bearerAuthenticator.authenticateOptional(request);
        const clientIp = new ClientIp(request).toString();
        const result = await this.sessionPublicShareService.inspectPublicShare(
          remainder,
          authenticatedUser,
          clientIp,
        );
        return new Response(JSON.stringify(result), {
          status: 200,
          headers,
        });
      }

      const rawTokenSegment = remainder.slice(0, slashIndex);
      const subPath = remainder.slice(slashIndex);
      if (subPath === '/claim') {
        // POST /api/v1/public-shares/:publicToken/claim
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
        const clientIp = new ClientIp(request).toString();
        const body = new JsonRequestBody(parsedJson);
        const result = await this.sessionPublicShareService.claimPublicShare(
          authenticatedUser,
          rawTokenSegment,
          body,
          clientIp,
        );
        return new Response(JSON.stringify(result), {
          status: 200,
          headers,
        });
      }

      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }

    // 3. PUT /api/v1/sessions/:id/public-share・POST /api/v1/sessions/:id/public-share/rotate
    const sessionPrefix = `${SESSIONS_COLLECTION_PATH}/`;
    if (!pathname.startsWith(sessionPrefix)) {
      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }

    const remainder = pathname.slice(sessionPrefix.length);
    const slashIndex = remainder.indexOf('/');
    if (slashIndex < 0) {
      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }

    const sessionPath = `${SESSIONS_COLLECTION_PATH}/${remainder.slice(0, slashIndex)}`;
    const subPath = remainder.slice(slashIndex);
    const gameSessionId = new PathResourceId(sessionPath, SESSIONS_COLLECTION_PATH).toString();

    if (subPath === PUBLIC_SHARE_SUBPATH) {
      if (request.method !== 'PUT') {
        baseHeaders.set('Allow', 'PUT, OPTIONS');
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
      const clientIp = new ClientIp(request).toString();
      const result = await this.sessionPublicShareService.upsertPublicShare(
        authenticatedUser,
        gameSessionId,
        body,
        clientIp,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    if (subPath === PUBLIC_SHARE_ROTATE_SUBPATH) {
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
      const clientIp = new ClientIp(request).toString();
      const result = await this.sessionPublicShareService.rotatePublicShare(
        authenticatedUser,
        gameSessionId,
        body,
        clientIp,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
  }
}
