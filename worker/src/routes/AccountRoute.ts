import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { AccountService } from '../services/AccountService.js';

/**
 * アカウント管理エンドポイント（GET / PATCH / DELETE /api/v1/account）の HTTP 入口プログラムクラス。
 */
export class AccountRoute {
  private readonly accountService: AccountService;
  private readonly bearerAuthenticator: BearerAuthenticator;

  /**
   * アカウントサービスと Bearer 認証器を保持するルートを生成する。
   *
   * @param accountService アカウントサービス
   * @param bearerAuthenticator Bearer 認証器
   */
  constructor(accountService: AccountService, bearerAuthenticator: BearerAuthenticator) {
    this.accountService = accountService;
    this.bearerAuthenticator = bearerAuthenticator;
  }

  /**
   * /api/v1/account の GET / PATCH / DELETE リクエストを処理して JSON レスポンスを返す。
   *
   * @param request 受信 HTTP リクエスト
   * @param baseHeaders 共通セキュリティヘッダおよび CORS ヘッダ
   * @returns HTTP レスポンス
   */
  async handle(request: Request, baseHeaders: Headers): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'PATCH' && request.method !== 'DELETE') {
      baseHeaders.set('Allow', 'GET, PATCH, DELETE, OPTIONS');
      throw new ApiError(
        405,
        'METHOD_NOT_ALLOWED',
        'このエンドポイントでは指定された HTTP メソッドを使用できません。',
      );
    }

    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');

    if (request.method === 'GET') {
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      const result = await this.accountService.getAccount(authenticatedUser);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    if (request.method === 'PATCH') {
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      let parsedJson: unknown;
      try {
        parsedJson = await request.json();
      } catch {
        throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
      }
      const body = new JsonRequestBody(parsedJson);
      const displayName = body.requireString('displayName');
      const baseVersion = body.requireInteger('baseVersion', 1);
      const result = await this.accountService.updateDisplayName(
        authenticatedUser,
        displayName,
        baseVersion,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    const authenticatedUser = await this.bearerAuthenticator.authenticateAllowDeleted(request);
    let baseVersion: number | null = null;
    const rawDeleteText = await request.text();
    if (rawDeleteText.trim().length > 0) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawDeleteText);
      } catch {
        throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
      }
      const body = new JsonRequestBody(parsedJson);
      baseVersion = body.optionalInteger('baseVersion', 1);
    }

    const result = await this.accountService.deleteAccount(authenticatedUser, baseVersion);
    return new Response(JSON.stringify(result), {
      status: 200,
      headers,
    });
  }
}
