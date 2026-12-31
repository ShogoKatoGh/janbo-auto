import type { WebSocketUpgradeFactory } from './WebSocketUpgradeFactory.js';

/**
 * Cloudflare Workers ランタイムの WebSocketPair および Response(101) を用いる WebSocketUpgradeFactory 実装クラス。
 */
export class CloudflareWebSocketUpgradeFactory implements WebSocketUpgradeFactory {
  private readonly upgradeStatus: number = 101;

  /**
   * Cloudflare Workers 標準の WebSocketPair からクライアント・サーバーの組を生成する。
   *
   * @returns クライアント側・サーバー側 WebSocket の組
   */
  createPair(): { readonly client: WebSocket; readonly server: WebSocket } {
    const pair = new WebSocketPair();
    return {
      client: pair[0],
      server: pair[1],
    };
  }

  /**
   * Cloudflare Workers 標準の 101 Switching Protocols レスポンスを生成する。
   *
   * @param clientSocket クライアント側 WebSocket
   * @returns HTTP 101 アップグレード応答
   */
  createUpgradeResponse(clientSocket: WebSocket): Response {
    return new Response(null, {
      status: this.upgradeStatus,
      webSocket: clientSocket,
    });
  }
}
