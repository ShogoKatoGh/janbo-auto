import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { AuthService } from '../services/AuthService.js';

const OTP_REQUEST_PATH = '/api/v1/auth/otp/request';
const OTP_VERIFY_PATH = '/api/v1/auth/otp/verify';
const APPLE_AUTH_PATH = '/api/v1/auth/apple';
const REFRESH_PATH = '/api/v1/auth/refresh';
const LOGOUT_PATH = '/api/v1/auth/logout';

/**
 * 認証系 REST API 5エンドポイントの HTTP リクエスト処理を担う入口プログラムクラス。
 */
export class AuthRoute {
  private readonly authService: AuthService;
  private readonly bearerAuthenticator: BearerAuthenticator;

  /**
   * 認証サービスと Bearer 認証器を保持するルートを生成する。
   *
   * @param authService 認証サービス
   * @param bearerAuthenticator Bearer 認証器
   */
  constructor(authService: AuthService, bearerAuthenticator: BearerAuthenticator) {
    this.authService = authService;
    this.bearerAuthenticator = bearerAuthenticator;
  }

  /**
   * 認証エンドポイント5本のいずれかを処理して JSON レスポンスを返す。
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
    if (request.method !== 'POST') {
      baseHeaders.set('Allow', 'POST, OPTIONS');
      throw new ApiError(
        405,
        'METHOD_NOT_ALLOWED',
        'このエンドポイントでは指定された HTTP メソッドを使用できません。',
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = await request.json();
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
    }
    const body = new JsonRequestBody(parsedJson);
    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');

    const cfIp = request.headers.get('CF-Connecting-IP');
    const forwardedFor = request.headers.get('X-Forwarded-For');
    const clientIp =
      cfIp !== null && cfIp.trim().length > 0
        ? cfIp.trim()
        : forwardedFor !== null && forwardedFor.split(',')[0]?.trim().length
          ? (forwardedFor.split(',')[0]?.trim() ?? 'direct')
          : 'direct';

    if (pathname === OTP_REQUEST_PATH) {
      const email = body.requireString('email');
      const result = await this.authService.requestOtp(email, clientIp);
      return new Response(JSON.stringify(result), {
        status: 202,
        headers,
      });
    }

    if (pathname === OTP_VERIFY_PATH) {
      const authenticatedUser = await this.bearerAuthenticator.authenticateOptional(request);
      const result = await this.authService.verifyOtp(
        {
          challengeId: body.requireString('challengeId'),
          code: body.requireString('code'),
          deviceName: body.optionalString('deviceName'),
          displayName: body.optionalString('displayName'),
        },
        authenticatedUser,
        clientIp,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    if (pathname === APPLE_AUTH_PATH) {
      const authenticatedUser = await this.bearerAuthenticator.authenticateOptional(request);
      const result = await this.authService.authenticateWithApple(
        {
          idToken: body.requireString('idToken'),
          authorizationCode: body.requireString('authorizationCode'),
          deviceName: body.optionalString('deviceName'),
          displayName: body.optionalString('displayName'),
        },
        authenticatedUser,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    if (pathname === REFRESH_PATH) {
      const result = await this.authService.refreshSession(
        body.requireString('refreshToken'),
        body.optionalString('deviceName'),
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    if (pathname === LOGOUT_PATH) {
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      const result = await this.authService.logout(
        body.requireString('refreshToken'),
        authenticatedUser,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
  }
}
