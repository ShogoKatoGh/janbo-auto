import type { WebSocketUpgradeFactory } from '../../src/durable/WebSocketUpgradeFactory.js';
import { LoopbackWebSocket } from './LoopbackWebSocket.js';

/**
 * Node.js テスト環境で LoopbackWebSocket ペアおよび 101 応答互換オブジェクトを生成する WebSocketUpgradeFactory 実装クラス。
 */
export class LoopbackWebSocketUpgradeFactory implements WebSocketUpgradeFactory {
  private readonly status: number = 101;

  /**
   * 相互接続済みのクライアント側・サーバー側 LoopbackWebSocket ペアを生成する。
   *
   * @returns WebSocket ペア
   */
  createPair(): { readonly client: WebSocket; readonly server: WebSocket } {
    const client = new LoopbackWebSocket();
    const server = new LoopbackWebSocket();
    client.pairWith(server);
    return {
      client: client as unknown as WebSocket,
      server: server as unknown as WebSocket,
    };
  }

  /**
   * status 101 と webSocket プロパティを保持する Cloudflare Workers 互換応答オブジェクトを生成する。
   *
   * @param clientSocket クライアント側 WebSocket
   * @returns HTTP 101 互換レスポンス
   */
  createUpgradeResponse(clientSocket: WebSocket): Response {
    const upgradeResponse = {
      status: this.status,
      statusText: 'Switching Protocols',
      ok: false,
      headers: new Headers({ Upgrade: 'websocket' }),
      webSocket: clientSocket,
    };
    return upgradeResponse as unknown as Response;
  }
}
