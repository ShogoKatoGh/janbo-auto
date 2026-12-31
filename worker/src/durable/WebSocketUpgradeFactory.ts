/**
 * WebSocket 接続ペアおよび 101 Switching Protocols アップグレード応答を生成する役割 Interface。
 */
export interface WebSocketUpgradeFactory {
  /**
   * クライアント側とサーバー側で対になる WebSocket ペアを生成する。
   *
   * @returns クライアント側・サーバー側 WebSocket の組
   */
  createPair(): { readonly client: WebSocket; readonly server: WebSocket };

  /**
   * クライアント側ソケットを伴う 101 Switching Protocols レスポンスを生成する。
   *
   * @param clientSocket クライアント側 WebSocket
   * @returns HTTP 101 アップグレード応答
   */
  createUpgradeResponse(clientSocket: WebSocket): Response;
}
