import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { SyncService } from '../services/SyncService.js';

const INITIAL_UPLOAD_PATH = '/api/v1/sync/initial-upload';
const BOOTSTRAP_PATH = '/api/v1/sync/bootstrap';

/**
 * 初期同期エンドポイント（POST /api/v1/sync/initial-upload・GET /api/v1/sync/bootstrap）の HTTP 入口プログラムクラス。
 */
export class SyncRoute {
  private readonly syncService: SyncService;
  private readonly bearerAuthenticator: BearerAuthenticator;

  /**
   * 同期サービスと Bearer 認証器を保持するルートを生成する。
   *
   * @param syncService 同期サービス
   * @param bearerAuthenticator Bearer 認証器
   */
  constructor(syncService: SyncService, bearerAuthenticator: BearerAuthenticator) {
    this.syncService = syncService;
    this.bearerAuthenticator = bearerAuthenticator;
  }

  /**
   * /api/v1/sync/initial-upload および /api/v1/sync/bootstrap を処理して JSON レスポンスを返す。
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

    if (pathname === INITIAL_UPLOAD_PATH) {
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
      const result = await this.syncService.initialUpload(authenticatedUser, body);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    if (pathname === BOOTSTRAP_PATH) {
      if (request.method !== 'GET') {
        baseHeaders.set('Allow', 'GET, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      const result = await this.syncService.getBootstrap(authenticatedUser);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
  }
}
