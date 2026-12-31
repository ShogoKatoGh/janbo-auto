/**
 * クライアント・サーバー間で双方向通信するテスト用 WebSocket メッセージハンドラ契約。
 */
export interface LoopbackServerHooks {
  readonly onMessage: (serverSocket: LoopbackWebSocket, payload: string | ArrayBuffer) => Promise<void>;
  readonly onClose: (
    serverSocket: LoopbackWebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ) => Promise<void>;
  readonly onError: (serverSocket: LoopbackWebSocket, error: unknown) => Promise<void>;
  readonly onServerClosed: (serverSocket: LoopbackWebSocket) => void;
}

/**
 * テスト用 WebSocket クローズ情報構造。
 */
export interface LoopbackCloseInfo {
  readonly code: number;
  readonly reason: string;
}

/**
 * Node.js テスト環境で Cloudflare Workers の WebSocketPair（client / server）と Hibernation attachment を忠実に再現するクラス。
 */
export class LoopbackWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string | null = null;
  readonly protocol: string | null = null;
  readonly extensions: string | null = null;
  binaryType: 'blob' | 'arraybuffer' = 'arraybuffer';
  readyState: number = LoopbackWebSocket.OPEN;

  private peer: LoopbackWebSocket | null = null;
  private attachmentJson: string | null = null;
  private serverHooks: LoopbackServerHooks | null = null;
  private readonly rawInbox: (string | ArrayBuffer)[] = [];
  private unreadCursor: number = 0;
  private closedBy: LoopbackCloseInfo | null = null;

  /**
   * 対になるもう一方の LoopbackWebSocket と相互接続する。
   *
   * @param other 対向ソケット
   */
  pairWith(other: LoopbackWebSocket): void {
    this.peer = other;
    other.peer = this;
  }

  /**
   * サーバー側ソケットへ DO の Hibernation ハンドラ群を紐づける。
   *
   * @param hooks メッセージ・クローズ・エラーハンドラ
   */
  bindServerHooks(hooks: LoopbackServerHooks): void {
    this.serverHooks = hooks;
  }

  /**
   * 接続受諾（Cloudflare Workers WebSocket 互換の no-op）。
   */
  accept(): void {
    // テスト環境では生成時点で OPEN 状態のため追加処理不要
  }

  /**
   * Cloudflare Workers Hibernation API 互換の添付データシリアライズ。
   *
   * @param attachment シリアライズ対象の任意オブジェクト
   */
  serializeAttachment(attachment: unknown): void {
    this.attachmentJson = JSON.stringify(attachment);
  }

  /**
   * Cloudflare Workers Hibernation API 互換の添付データデシリアライズ。
   *
   * @returns 復元されたオブジェクト（未設定時 null）
   */
  deserializeAttachment(): unknown | null {
    if (this.attachmentJson === null) {
      return null;
    }
    return JSON.parse(this.attachmentJson) as unknown;
  }

  /**
   * メッセージを対向ソケットへ送信する。サーバー側からの送信はクライアント側受信キューへ積まれる。
   *
   * @param message 送信ペイロード
   */
  send(message: string | ArrayBuffer | ArrayBufferView): void {
    if (this.readyState !== LoopbackWebSocket.OPEN) {
      throw new Error('クローズ済みの WebSocket へは送信できません。');
    }
    const peer = this.peer;
    if (peer === null || peer.readyState !== LoopbackWebSocket.OPEN) {
      throw new Error('対向 WebSocket が既にクローズされています。');
    }
    const normalized: string | ArrayBuffer =
      typeof message === 'string'
        ? message
        : message instanceof ArrayBuffer
          ? message
          : new Uint8Array(message.buffer, message.byteOffset, message.byteLength).slice().buffer;

    if (peer.serverHooks !== null) {
      void peer.serverHooks.onMessage(peer, normalized);
      return;
    }
    peer.rawInbox.push(normalized);
  }

  /**
   * クライアント側から JSON メッセージを送信し、DO 側の webSocketMessage 完了まで待機する。
   *
   * @param payload 送信する JSON オブジェクト
   */
  async sendJson(payload: unknown): Promise<void> {
    await this.sendRawAndWait(JSON.stringify(payload));
  }

  /**
   * クライアント側から生ペイロードを送信し、DO 側の webSocketMessage 完了まで待機する。
   *
   * @param payload 文字列またはバイナリペイロード
   */
  async sendRawAndWait(payload: string | ArrayBuffer): Promise<void> {
    if (this.readyState !== LoopbackWebSocket.OPEN) {
      throw new Error('クローズ済みの WebSocket へは送信できません。');
    }
    const peer = this.peer;
    if (peer === null || peer.readyState !== LoopbackWebSocket.OPEN) {
      throw new Error('対向 WebSocket が既にクローズされています。');
    }
    if (peer.serverHooks !== null) {
      await peer.serverHooks.onMessage(peer, payload);
      return;
    }
    peer.rawInbox.push(payload);
  }

  /**
   * WebSocket をクローズし、対向側へクローズ状態を反映する。
   *
   * @param code クローズコード（既定 1000）
   * @param reason クローズ理由
   */
  close(code: number = 1000, reason: string = ''): void {
    if (this.readyState === LoopbackWebSocket.CLOSED) {
      return;
    }
    this.readyState = LoopbackWebSocket.CLOSED;
    this.closedBy = { code, reason };

    if (this.serverHooks !== null) {
      this.serverHooks.onServerClosed(this);
    }

    const peer = this.peer;
    if (peer !== null && peer.readyState !== LoopbackWebSocket.CLOSED) {
      peer.readyState = LoopbackWebSocket.CLOSED;
      peer.closedBy = { code, reason };
      if (peer.serverHooks !== null) {
        peer.serverHooks.onServerClosed(peer);
        void peer.serverHooks.onClose(peer, code, reason, true);
      }
    }
  }

  /**
   * クライアント側から切断し、DO 側の webSocketClose 完了まで待機する。
   *
   * @param code クローズコード（既定 1000）
   * @param reason クローズ理由
   */
  async closeAndWait(code: number = 1000, reason: string = ''): Promise<void> {
    if (this.readyState === LoopbackWebSocket.CLOSED) {
      return;
    }
    this.readyState = LoopbackWebSocket.CLOSED;
    this.closedBy = { code, reason };

    const peer = this.peer;
    if (peer !== null && peer.readyState !== LoopbackWebSocket.CLOSED) {
      peer.readyState = LoopbackWebSocket.CLOSED;
      peer.closedBy = { code, reason };
      if (peer.serverHooks !== null) {
        peer.serverHooks.onServerClosed(peer);
        await peer.serverHooks.onClose(peer, code, reason, true);
      }
    }
  }

  /**
   * 前回読み取り以降に受信した未読 JSON メッセージをすべて取り出す。
   *
   * @returns 未読 JSON メッセージ配列
   */
  drainJsonMessages<T = Record<string, unknown>>(): T[] {
    const items: T[] = [];
    while (this.unreadCursor < this.rawInbox.length) {
      const raw = this.rawInbox[this.unreadCursor];
      this.unreadCursor += 1;
      if (typeof raw === 'string') {
        items.push(JSON.parse(raw) as T);
      }
    }
    return items;
  }

  /**
   * これまでに受信した全 JSON メッセージ履歴を返す。
   *
   * @returns 受信済み全 JSON メッセージ配列
   */
  allJsonMessages<T = Record<string, unknown>>(): readonly T[] {
    const items: T[] = [];
    for (let i = 0; i < this.rawInbox.length; i += 1) {
      const raw = this.rawInbox[i];
      if (typeof raw === 'string') {
        items.push(JSON.parse(raw) as T);
      }
    }
    return items;
  }

  /**
   * クローズ情報を返す（未クローズ時は null）。
   *
   * @returns クローズコードおよび理由
   */
  closeInfo(): LoopbackCloseInfo | null {
    return this.closedBy;
  }

  /**
   * 対向のサーバー側ソケットを返す（テストハーネス内部参照用）。
   *
   * @returns 対向ソケットまたは null
   */
  peerSocket(): LoopbackWebSocket | null {
    return this.peer;
  }
}
