import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';

/**
 * 死活監視エンドポイント（GET /api/v1/health）の応答を生成するプログラムクラス。
 */
export class HealthRoute {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する死活監視ルートを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * Workers 稼働および D1 疎通を検証し、正常時は 200 OK の JSON レスポンスを返す。
   *
   * @param baseHeaders 共通セキュリティヘッダおよび CORS ヘッダ
   * @returns HTTP レスポンス
   */
  async handle(baseHeaders: Headers): Promise<Response> {
    const health = await this.gateway.checkHealth();
    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(
      JSON.stringify({
        status: 'ok',
        checks: {
          database: health.database,
        },
        timestamp: health.checkedAt.toIsoString(),
      }),
      {
        status: 200,
        headers,
      },
    );
  }
}
