import type { WorkerConfig } from '../config/WorkerConfig.js';
import { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { HealthRoute } from '../routes/HealthRoute.js';

const HEALTH_PATH = '/api/v1/health';
const ALLOWED_CORS_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_CORS_HEADERS = 'Authorization, Content-Type';
const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

/**
 * 全 HTTP リクエストのセキュリティヘッダ・CORS 検証・ルーティング・統一エラー応答を担う入口プログラムクラス。
 */
export class WorkerRouter {
  private readonly config: WorkerConfig;

  /**
   * 設定保持クラスを受け取りルーターを生成する。
   *
   * @param config Workers 実行環境設定
   */
  constructor(config: WorkerConfig) {
    this.config = config;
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
