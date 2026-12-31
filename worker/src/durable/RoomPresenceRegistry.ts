import { ApiError } from '../errors/ApiError.js';

const SOCKET_READY_STATE_CLOSING = 2;
const SOCKET_READY_STATE_CLOSED = 3;

/**
 * Hibernation API で各 WebSocket へ永続シリアライズする接続属性データ構造。
 */
export interface RoomSocketAttachment {
  readonly userId: string;
  readonly gameSessionId: string;
  readonly connectedAt: string;
}

/**
 * GameSessionRoom 内の接続中 WebSocket 一覧を保持・走査し、オンライン人数集計・配信・一括切断を担う一覧クラス。
 */
export class RoomPresenceRegistry {
  private readonly ctx: DurableObjectState;

  /**
   * Durable Object 状態を保持するプレゼンス一覧クラスを生成する。
   *
   * @param ctx Durable Object コンテキスト
   */
  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
  }

  /**
   * サーバー側 WebSocket を Hibernation API で受諾し、ユーザー・対局属性をシリアライズ保存する。
   *
   * @param serverSocket サーバー側 WebSocket
   * @param attachment 接続属性
   */
  accept(serverSocket: WebSocket, attachment: RoomSocketAttachment): void {
    this.ctx.acceptWebSocket(serverSocket, [`user:${attachment.userId}`]);
    serverSocket.serializeAttachment(attachment);
  }

  /**
   * WebSocket に紐づく接続属性を読み出して検証する。欠落・破損時は 401 ApiError を送出する。
   *
   * @param socket 対象 WebSocket
   * @returns 検証済み接続属性
   */
  readAttachment(socket: WebSocket): RoomSocketAttachment {
    const raw: unknown = socket.deserializeAttachment();
    if (typeof raw !== 'object' || raw === null) {
      throw new ApiError(401, 'UNAUTHORIZED', 'WebSocket 接続の認証情報が無効です。');
    }
    const record = raw as Record<string, unknown>;
    const userId = record.userId;
    const gameSessionId = record.gameSessionId;
    const connectedAt = record.connectedAt;
    if (
      typeof userId !== 'string' ||
      userId.trim().length === 0 ||
      typeof gameSessionId !== 'string' ||
      gameSessionId.trim().length === 0 ||
      typeof connectedAt !== 'string' ||
      connectedAt.trim().length === 0
    ) {
      throw new ApiError(401, 'UNAUTHORIZED', 'WebSocket 接続の認証情報が無効です。');
    }
    return {
      userId,
      gameSessionId,
      connectedAt,
    };
  }

  /**
   * 現在接続中のユニーク参加ユーザー数を算出する。切断処理中のソケットや除外対象ユーザーを除外できる。
   * 各アクティブソケットのアタッチメント検証に readAttachment を共用し、破損・欠落時は即例外を送出する。
   *
   * @param excludedSocket 集計対象から除外するソケット（任意）
   * @param excludedUserId 集計対象から除外するユーザー ID（任意）
   * @returns ユニーク参加ユーザー数
   */
  countOnlineUsers(excludedSocket?: WebSocket, excludedUserId?: string): number {
    const sockets = this.ctx.getWebSockets();
    const userIds = new Set<string>();
    for (let i = 0; i < sockets.length; i += 1) {
      const socket = sockets[i];
      if (socket === undefined || socket === excludedSocket) {
        continue;
      }
      if (
        socket.readyState === SOCKET_READY_STATE_CLOSING ||
        socket.readyState === SOCKET_READY_STATE_CLOSED
      ) {
        continue;
      }
      const attachment = this.readAttachment(socket);
      if (excludedUserId !== undefined && attachment.userId === excludedUserId) {
        continue;
      }
      userIds.add(attachment.userId);
    }
    return userIds.size;
  }

  /**
   * 単一 WebSocket へ JSON メッセージを送信する。
   *
   * @param socket 送信先 WebSocket
   * @param payload JSON シリアライズ対象ペイロード
   */
  sendJson(socket: WebSocket, payload: unknown): void {
    if (
      socket.readyState === SOCKET_READY_STATE_CLOSING ||
      socket.readyState === SOCKET_READY_STATE_CLOSED
    ) {
      return;
    }
    socket.send(JSON.stringify(payload));
  }

  /**
   * 接続中の全 WebSocket（除外ソケット・除外ユーザーを除く）へ JSON メッセージを一斉配信する。
   *
   * @param payload JSON シリアライズ対象ペイロード
   * @param excludedSocket 配信対象から除外するソケット（任意）
   * @param excludedUserId 配信対象から除外するユーザー ID（任意）
   */
  broadcastJson(payload: unknown, excludedSocket?: WebSocket, excludedUserId?: string): void {
    const serialized = JSON.stringify(payload);
    const sockets = this.ctx.getWebSockets();
    for (let i = 0; i < sockets.length; i += 1) {
      const socket = sockets[i];
      if (socket === undefined || socket === excludedSocket) {
        continue;
      }
      if (
        socket.readyState === SOCKET_READY_STATE_CLOSING ||
        socket.readyState === SOCKET_READY_STATE_CLOSED
      ) {
        continue;
      }
      if (excludedUserId !== undefined) {
        const attachment = this.readAttachment(socket);
        if (attachment.userId === excludedUserId) {
          continue;
        }
      }
      try {
        socket.send(serialized);
      } catch {
        // 個別ソケットの切断競合により他クライアントへの配信が中断されないよう継続する
      }
    }
  }

  /**
   * 指定ユーザー（user:<userId> タグ）に紐づく全接続ソケットを指定コードと理由でクローズし、切断件数を返す。
   *
   * @param userId 対象ユーザー ID
   * @param code WebSocket クローズコード（例: 4001）
   * @param reason クローズ理由文字列
   * @returns クローズ対象となったソケット数
   */
  closeUserSockets(userId: string, code: number, reason: string): number {
    const sockets = this.ctx.getWebSockets(`user:${userId}`);
    let closedCount = 0;
    for (let i = 0; i < sockets.length; i += 1) {
      const socket = sockets[i];
      if (socket === undefined) {
        continue;
      }
      closedCount += 1;
      try {
        socket.close(code, reason);
      } catch {
        // 既にクローズ済みのソケットに対する close 例外は無視して残存ソケットを閉じ切る
      }
    }
    return closedCount;
  }

  /**
   * 接続中の全 WebSocket を指定コードと理由でクローズする。
   *
   * @param code WebSocket クローズコード（例: 1000）
   * @param reason クローズ理由文字列
   */
  closeAll(code: number, reason: string): void {
    const sockets = this.ctx.getWebSockets();
    for (let i = 0; i < sockets.length; i += 1) {
      const socket = sockets[i];
      if (socket === undefined) {
        continue;
      }
      try {
        socket.close(code, reason);
      } catch {
        // 既にクローズ済みのソケットに対する close 例外は無視して残存ソケットを閉じ切る
      }
    }
  }
}
