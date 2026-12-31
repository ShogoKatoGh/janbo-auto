/**
 * 1共有対局（`SHARE_SCOPE_TYPE = 'SHARED'`）に対する `GameSessionRoom` Durable Object への WebSocket 接続、
 * ハートビート（`ping`/`pong`）、指数バックオフ再接続、および `mutate` コマンドの応答待機を担うリアルタイム同期クライアントクラスである。
 * 正本アーキテクチャ設計書第7.2節・`RULE-CLD-007`・`RULE-CLD-009` に従い、明示切断・削除通知・`4001` 切断・権限/状態エラー時は自動再接続を抑止する。
 */
export class SessionRoomConnection {
  /** @type {{ issueWsTicket: Function, buildSessionWebSocketUrl: Function, applyRemoteSessionSnapshot: Function, removeSessionMeta: Function }} */
  #cloudClient;
  /** @type {(url: string) => any} */
  #webSocketFactory;
  /** @type {number} */
  #heartbeatIntervalMs;
  /** @type {number} */
  #reconnectBaseDelayMs;
  /** @type {number} */
  #reconnectMaxDelayMs;
  /** @type {number} */
  #mutationTimeoutMs;
  /** @type {Function} */
  #setTimeoutFn;
  /** @type {Function} */
  #clearTimeoutFn;
  /** @type {Function} */
  #setIntervalFn;
  /** @type {Function} */
  #clearIntervalFn;
  /** @type {{
   *   onSnapshot?: Function,
   *   onSessionUpdated?: Function,
   *   onPresence?: Function,
   *   onAck?: Function,
   *   onConflict?: Function,
   *   onSessionDeleted?: Function,
   *   onError?: Function,
   *   onStateChange?: Function
   * }} */
  #handlers;
  /** @type {string|null} */
  #activeSessionId;
  /** @type {any|null} */
  #socket;
  /** @type {'disconnected'|'connecting'|'connected'|'reconnecting'} */
  #connectionState;
  /** @type {number} */
  #onlineCount;
  /** @type {number|null} */
  #lockVersion;
  /** @type {string|null} */
  #lastPongAt;
  /** @type {number} */
  #reconnectAttempt;
  /** @type {unknown} */
  #reconnectTimerId;
  /** @type {unknown} */
  #heartbeatTimerId;
  /** @type {boolean} */
  #manualDisconnect;
  /** @type {boolean} */
  #reconnectSuppressed;
  /** @type {number} */
  #connectGeneration;
  /** @type {Map<string, { resolve: Function, reject: Function, timerId: unknown, mutationId: string }>} */
  #pendingMutations;

  /**
   * クラウドクライアント・WebSocket 生成器・タイマー関数群・各種イベントハンドラを受け取り接続管理インスタンスを生成する。
   * 必須依存の欠落や不正な間隔設定が渡された場合は直ちに例外を送出する。
   * @param {{
   *   cloudClient: {
   *     issueWsTicket: Function,
   *     buildSessionWebSocketUrl: Function,
   *     applyRemoteSessionSnapshot: Function,
   *     removeSessionMeta: Function
   *   },
   *   webSocketFactory?: (url: string) => any,
   *   heartbeatIntervalMs?: number,
   *   reconnectBaseDelayMs?: number,
   *   reconnectMaxDelayMs?: number,
   *   mutationTimeoutMs?: number,
   *   setTimeoutFn?: Function,
   *   clearTimeoutFn?: Function,
   *   setIntervalFn?: Function,
   *   clearIntervalFn?: Function,
   *   handlers?: {
   *     onSnapshot?: Function,
   *     onSessionUpdated?: Function,
   *     onPresence?: Function,
   *     onAck?: Function,
   *     onConflict?: Function,
   *     onSessionDeleted?: Function,
   *     onError?: Function,
   *     onStateChange?: Function
   *   }
   * }} options 接続初期化オプション
   */
  constructor(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('SessionRoomConnection の設定オプションはオブジェクトである必要があります。');
    }
    const {
      cloudClient,
      webSocketFactory = (url) => {
        if (typeof globalThis === 'undefined' || typeof globalThis.WebSocket !== 'function') {
          throw new Error('この実行環境では WebSocket が利用できません。');
        }
        return new globalThis.WebSocket(url);
      },
      heartbeatIntervalMs = 25000,
      reconnectBaseDelayMs = 1000,
      reconnectMaxDelayMs = 30000,
      mutationTimeoutMs = 15000,
      setTimeoutFn = (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeoutFn = (id) => globalThis.clearTimeout(id),
      setIntervalFn = (fn, ms) => globalThis.setInterval(fn, ms),
      clearIntervalFn = (id) => globalThis.clearInterval(id),
      handlers = {},
    } = options;

    if (
      !cloudClient ||
      typeof cloudClient !== 'object' ||
      typeof cloudClient.issueWsTicket !== 'function' ||
      typeof cloudClient.buildSessionWebSocketUrl !== 'function' ||
      typeof cloudClient.applyRemoteSessionSnapshot !== 'function' ||
      typeof cloudClient.removeSessionMeta !== 'function'
    ) {
      throw new Error(
        'SessionRoomConnection には issueWsTicket・buildSessionWebSocketUrl・applyRemoteSessionSnapshot・removeSessionMeta を持つ cloudClient が必要です。'
      );
    }
    if (typeof webSocketFactory !== 'function') {
      throw new Error('webSocketFactory は関数である必要があります。');
    }
    if (!Number.isSafeInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 1) {
      throw new Error('heartbeatIntervalMs は 1 以上の整数である必要があります。');
    }
    if (!Number.isSafeInteger(reconnectBaseDelayMs) || reconnectBaseDelayMs < 1) {
      throw new Error('reconnectBaseDelayMs は 1 以上の整数である必要があります。');
    }
    if (!Number.isSafeInteger(reconnectMaxDelayMs) || reconnectMaxDelayMs < reconnectBaseDelayMs) {
      throw new Error('reconnectMaxDelayMs は reconnectBaseDelayMs 以上の整数である必要があります。');
    }
    if (!Number.isSafeInteger(mutationTimeoutMs) || mutationTimeoutMs < 1) {
      throw new Error('mutationTimeoutMs は 1 以上の整数である必要があります。');
    }
    if (
      typeof setTimeoutFn !== 'function' ||
      typeof clearTimeoutFn !== 'function' ||
      typeof setIntervalFn !== 'function' ||
      typeof clearIntervalFn !== 'function'
    ) {
      throw new Error('タイマー関数オプションはすべて関数である必要があります。');
    }
    if (handlers === null || typeof handlers !== 'object' || Array.isArray(handlers)) {
      throw new Error('handlers はオブジェクトである必要があります。');
    }
    const handlerNames = [
      'onSnapshot',
      'onSessionUpdated',
      'onPresence',
      'onAck',
      'onConflict',
      'onSessionDeleted',
      'onError',
      'onStateChange',
    ];
    for (let i = 0; i < handlerNames.length; i += 1) {
      const key = handlerNames[i];
      if (handlers[key] !== undefined && typeof handlers[key] !== 'function') {
        throw new Error(`handlers.${key} は関数である必要があります。`);
      }
    }

    this.#cloudClient = cloudClient;
    this.#webSocketFactory = webSocketFactory;
    this.#heartbeatIntervalMs = heartbeatIntervalMs;
    this.#reconnectBaseDelayMs = reconnectBaseDelayMs;
    this.#reconnectMaxDelayMs = reconnectMaxDelayMs;
    this.#mutationTimeoutMs = mutationTimeoutMs;
    this.#setTimeoutFn = setTimeoutFn;
    this.#clearTimeoutFn = clearTimeoutFn;
    this.#setIntervalFn = setIntervalFn;
    this.#clearIntervalFn = clearIntervalFn;
    this.#handlers = { ...handlers };

    this.#activeSessionId = null;
    this.#socket = null;
    this.#connectionState = 'disconnected';
    this.#onlineCount = 0;
    this.#lockVersion = null;
    this.#lastPongAt = null;
    this.#reconnectAttempt = 0;
    this.#reconnectTimerId = null;
    this.#heartbeatTimerId = null;
    this.#manualDisconnect = false;
    this.#reconnectSuppressed = false;
    this.#connectGeneration = 0;
    this.#pendingMutations = new Map();
  }

  /**
   * 現在 WebSocket 接続が確立済み（OPEN）であるかを返す。
   * @returns {boolean} 接続確立中であれば `true`
   */
  isConnected() {
    return (
      this.#connectionState === 'connected' &&
      this.#socket !== null &&
      this.#socket.readyState === 1
    );
  }

  /**
   * 現在接続対象としている共有対局セッション ID を返す。未接続時は `null` を返す。
   * @returns {string|null} 対象対局セッション ID
   */
  activeSessionId() {
    return this.#activeSessionId;
  }

  /**
   * サーバーから受信済みの最新オンライン参加人数を返す。
   * @returns {number} オンライン参加人数（0以上の整数）
   */
  onlineCount() {
    return this.#onlineCount;
  }

  /**
   * 現在の接続状態区分（`disconnected` / `connecting` / `connected` / `reconnecting`）を返す。
   * @returns {'disconnected'|'connecting'|'connected'|'reconnecting'} 接続状態
   */
  connectionState() {
    return this.#connectionState;
  }

  /**
   * サーバーから受信済みの最新 `lockVersion` を返す。未受信時は `null` を返す。
   * @returns {number|null} 最新楽観ロックバージョン
   */
  lockVersion() {
    return this.#lockVersion;
  }

  /**
   * 最後に受信した `pong` メッセージの記録日時文字列を返す。未受信時は `null` を返す。
   * @returns {string|null} 最終 `pong` 受信日時
   */
  lastPongAt() {
    return this.#lastPongAt;
  }

  /**
   * 構造化ステータス・エラーコード・詳細を付与した Error オブジェクトを生成して返す。
   * @param {number} status HTTP 相当ステータスコード
   * @param {string} code エラーコード
   * @param {string} message 利用者向けエラーメッセージ
   * @param {unknown} [details] 任意詳細オブジェクト
   * @returns {Error & { status: number, code: string, details: unknown }} 構造化エラー
   */
  createStructuredError(status, code, message, details = null) {
    const err = new Error(message);
    err.status = status;
    err.code = code;
    err.details = details ?? null;
    return err;
  }

  /**
   * 内部の接続状態を更新し、変化があった場合は `handlers.onStateChange` を通知する。
   * @param {'disconnected'|'connecting'|'connected'|'reconnecting'} nextState 遷移先状態
   */
  setConnectionState(nextState) {
    const previousState = this.#connectionState;
    if (previousState === nextState) {
      return;
    }
    this.#connectionState = nextState;
    if (typeof this.#handlers.onStateChange === 'function') {
      this.#handlers.onStateChange({
        state: nextState,
        previousState,
        gameSessionId: this.#activeSessionId,
      });
    }
  }

  /**
   * 稼働中のハートビートタイマーのみを停止・クリアする。
   */
  clearHeartbeatTimer() {
    if (this.#heartbeatTimerId !== null) {
      this.#clearIntervalFn(this.#heartbeatTimerId);
      this.#heartbeatTimerId = null;
    }
  }

  /**
   * 予約済みの再接続タイマーのみを停止・クリアする。
   */
  clearReconnectTimer() {
    if (this.#reconnectTimerId !== null) {
      this.#clearTimeoutFn(this.#reconnectTimerId);
      this.#reconnectTimerId = null;
    }
  }

  /**
   * 稼働中のハートビートおよび再接続タイマーをすべて停止・クリアする。
   */
  clearTimers() {
    this.clearHeartbeatTimer();
    this.clearReconnectTimer();
  }

  /**
   * ハートビート定期送信（`ping`）を開始する。既存タイマーがあれば先に停止する。
   */
  startHeartbeat() {
    this.clearHeartbeatTimer();
    this.#heartbeatTimerId = this.#setIntervalFn(() => {
      this.sendPing();
    }, this.#heartbeatIntervalMs);
  }

  /**
   * 接続確立中の WebSocket へ `ping` フレームを1回送信する。未接続時は送信を行わない。
   * @returns {boolean} 送信した場合 `true`
   */
  sendPing() {
    if (this.#socket === null || this.#socket.readyState !== 1) {
      return false;
    }
    try {
      this.#socket.send(JSON.stringify({ type: 'ping' }));
      return true;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(
          this.createStructuredError(0, 'WS_PING_FAILED', `ハートビート送信に失敗しました: ${reason}`)
        );
      }
      return false;
    }
  }

  /**
   * 応答待機中の指定 `mutationId` に対応する Promise のタイムアウトタイマーを解除し、指定エラーで即座に reject する。
   * @param {unknown} rawMutationId 対象 `mutationId`
   * @param {Error} error 通知するエラー
   * @returns {boolean} 待機中コマンドが存在し reject した場合 `true`
   */
  rejectPendingMutationById(rawMutationId, error) {
    const mutationId = typeof rawMutationId === 'string' ? rawMutationId.trim() : '';
    if (mutationId.length === 0) {
      return false;
    }
    const pending = this.#pendingMutations.get(mutationId);
    if (!pending) {
      return false;
    }
    this.#clearTimeoutFn(pending.timerId);
    this.#pendingMutations.delete(mutationId);
    pending.reject(error);
    return true;
  }

  /**
   * 応答待機中の全 `sendMutation` Promise のタイムアウトタイマーを解除し、指定エラーで一括 reject する。
   * @param {Error} error 全待機コマンドへ通知するエラー
   */
  rejectAllPendingMutations(error) {
    if (this.#pendingMutations.size === 0) {
      return;
    }
    const entries = [...this.#pendingMutations.values()];
    this.#pendingMutations.clear();
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      this.#clearTimeoutFn(entry.timerId);
      entry.reject(error);
    }
  }

  /**
   * 指定された共有対局の `GameSessionRoom` へワンタイムチケットを取得して WebSocket 接続を開始する。
   * 同一セッションへ既に接続確立済みの場合は既存接続を維持し、別セッションへ切り替える場合は既存接続を閉じて新規接続する。
   * 初回接続時のネットワーク障害または `5xx` 一時障害では本 Promise を reject しつつ指数バックオフ再接続を自動予約する（再接続が不要な場合は `disconnect()` で停止可能）。
   * チケット取得で `400`/`401`/`403`/`404`/`409`/`410` または `file:` 環境エラーを受けた場合は自動再接続を抑止して `disconnected` へ遷移し reject する。
   * @param {string} gameSessionId 接続先の共有対局セッション ID
   * @returns {Promise<void>} 接続開始（チケット取得・ソケット生成）完了 Promise
   */
  async connect(gameSessionId) {
    const targetId = typeof gameSessionId === 'string' ? gameSessionId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }

    if (this.#activeSessionId === targetId && this.isConnected()) {
      return;
    }

    // 既存ソケット・タイマー・待機中コマンドを切り離してから新規世代で接続開始する
    this.#connectGeneration += 1;
    const generation = this.#connectGeneration;
    this.clearTimers();
    const prevSocket = this.#socket;
    this.#socket = null;
    if (prevSocket !== null) {
      try {
        prevSocket.close(1000, 'SWITCH_SESSION');
      } catch {
        // 既にクローズ済みソケットの close 例外は無視する
      }
    }
    this.rejectAllPendingMutations(
      this.createStructuredError(
        0,
        'WS_DISCONNECTED',
        'WebSocket 接続が切り替えられたため未完了コマンドが中断されました。'
      )
    );

    this.#manualDisconnect = false;
    this.#reconnectSuppressed = false;
    this.#reconnectAttempt = 0;
    this.#activeSessionId = targetId;
    this.#onlineCount = 0;
    this.#lockVersion = null;
    this.#lastPongAt = null;

    await this.openSocketForActiveSession(generation, false);
  }

  /**
   * アクティブな対象セッションについて新しいワンタイム `ws-ticket` を取得し、WebSocket を生成してイベントを結線する。
   * チケット取得で `400`/`401`/`403`/`404`/`409`/`410` または `file:` 環境エラーを受けた場合は自動再接続を抑止して `disconnected` で停止する。
   * 初回接続時（`isReconnect === false`）のネットワーク障害・`5xx` 一時障害では例外を送出（reject）しつつ指数バックオフ再接続を自動予約する（不要時は `disconnect()` で停止可能）。
   * @param {number} generation 接続世代番号
   * @param {boolean} isReconnect 自動再接続による試行であれば `true`
   * @returns {Promise<void>} ソケット生成完了 Promise
   */
  async openSocketForActiveSession(generation, isReconnect) {
    if (generation !== this.#connectGeneration || this.#manualDisconnect || this.#activeSessionId === null) {
      return;
    }
    const sessionId = this.#activeSessionId;
    this.setConnectionState(isReconnect ? 'reconnecting' : 'connecting');

    let ticketOutcome;
    try {
      ticketOutcome = await this.#cloudClient.issueWsTicket(sessionId);
    } catch (err) {
      if (generation !== this.#connectGeneration || this.#manualDisconnect) {
        return;
      }
      const status = err && typeof err.status === 'number' ? err.status : 0;
      const isNonRetryable =
        status === 400 ||
        status === 401 ||
        status === 403 ||
        status === 404 ||
        status === 409 ||
        status === 410 ||
        (typeof this.#cloudClient.isFileProtocol === 'function' && this.#cloudClient.isFileProtocol());
      if (isNonRetryable) {
        this.#reconnectSuppressed = true;
        this.clearTimers();
        this.setConnectionState('disconnected');
        if (typeof this.#handlers.onError === 'function') {
          this.#handlers.onError(err);
        }
        if (!isReconnect) {
          throw err;
        }
        return;
      }

      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(err);
      }
      if (!this.#manualDisconnect && !this.#reconnectSuppressed) {
        this.scheduleReconnect(generation);
      } else {
        this.setConnectionState('disconnected');
      }
      if (!isReconnect) {
        throw err;
      }
      return;
    }

    if (generation !== this.#connectGeneration || this.#manualDisconnect) {
      return;
    }

    let wsUrl;
    try {
      wsUrl = this.#cloudClient.buildSessionWebSocketUrl(sessionId, ticketOutcome.ticket);
    } catch (urlErr) {
      this.#reconnectSuppressed = true;
      this.clearTimers();
      this.setConnectionState('disconnected');
      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(urlErr);
      }
      if (!isReconnect) {
        throw urlErr;
      }
      return;
    }

    let socket;
    try {
      socket = this.#webSocketFactory(wsUrl);
    } catch (factoryErr) {
      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(factoryErr);
      }
      if (!this.#manualDisconnect && !this.#reconnectSuppressed) {
        this.scheduleReconnect(generation);
      } else {
        this.setConnectionState('disconnected');
      }
      if (!isReconnect) {
        throw factoryErr;
      }
      return;
    }

    if (generation !== this.#connectGeneration || this.#manualDisconnect) {
      try {
        socket.close(1000, 'CANCELLED');
      } catch {
        // 既にクローズ済みソケットの close 例外は無視する
      }
      return;
    }

    this.#socket = socket;
    this.bindSocketEvents(socket, generation);
  }

  /**
   * 生成された WebSocket インスタンスへ `open`・`message`・`error`・`close` ハンドラを登録する。
   * 標準 `addEventListener` とプロパティ代入（`onopen` 等）の双方に対応する。
   * @param {any} socket 対象 WebSocket インスタンス
   * @param {number} generation 接続世代番号
   */
  bindSocketEvents(socket, generation) {
    const onOpen = () => {
      if (generation !== this.#connectGeneration || socket !== this.#socket) {
        return;
      }
      this.#reconnectAttempt = 0;
      this.setConnectionState('connected');
      this.startHeartbeat();
    };

    const onMessage = (event) => {
      if (generation !== this.#connectGeneration || socket !== this.#socket) {
        return;
      }
      const rawData =
        event !== null && typeof event === 'object' && 'data' in event ? event.data : event;
      this.handleIncomingRawMessage(rawData);
    };

    const onError = (event) => {
      if (generation !== this.#connectGeneration || socket !== this.#socket) {
        return;
      }
      const err =
        event instanceof Error
          ? event
          : this.createStructuredError(
              0,
              'WS_ERROR',
              'リアルタイム同期 WebSocket で通信エラーが発生しました。',
              event && typeof event === 'object' && 'message' in event ? { detail: event.message } : null
            );
      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(err);
      }
    };

    const onClose = (event) => {
      if (generation !== this.#connectGeneration || socket !== this.#socket) {
        return;
      }
      this.#socket = null;
      this.clearHeartbeatTimer();

      const closeCode = event && typeof event.code === 'number' ? event.code : 1006;
      const closeReason = event && typeof event.reason === 'string' ? event.reason : '';

      this.rejectAllPendingMutations(
        this.createStructuredError(
          0,
          'WS_DISCONNECTED',
          `リアルタイム同期接続が切断されました（code=${closeCode}）。`,
          { code: closeCode, reason: closeReason }
        )
      );

      if (closeCode === 4001) {
        this.#reconnectSuppressed = true;
      }

      if (this.#manualDisconnect || this.#reconnectSuppressed) {
        this.clearTimers();
        this.setConnectionState('disconnected');
        return;
      }

      this.scheduleReconnect(generation);
    };

    if (typeof socket.addEventListener === 'function') {
      socket.addEventListener('open', onOpen);
      socket.addEventListener('message', onMessage);
      socket.addEventListener('error', onError);
      socket.addEventListener('close', onClose);
    } else {
      socket.onopen = onOpen;
      socket.onmessage = onMessage;
      socket.onerror = onError;
      socket.onclose = onClose;
    }
  }

  /**
   * 指数バックオフ遅延（`min(maxDelay, baseDelay * 2^attempt)`）で自動再接続タイマーを予約する。
   * 再接続抑止中・明示切断後・旧世代の場合は予約を行わない。
   * @param {number} generation 接続世代番号
   * @returns {number|null} 予約した遅延ミリ秒（抑止時は `null`）
   */
  scheduleReconnect(generation) {
    if (
      generation !== this.#connectGeneration ||
      this.#manualDisconnect ||
      this.#reconnectSuppressed ||
      this.#activeSessionId === null
    ) {
      return null;
    }
    this.clearReconnectTimer();
    const delayMs = Math.min(
      this.#reconnectMaxDelayMs,
      this.#reconnectBaseDelayMs * 2 ** this.#reconnectAttempt
    );
    this.#reconnectAttempt += 1;
    this.setConnectionState('reconnecting');
    this.#reconnectTimerId = this.#setTimeoutFn(() => {
      this.#reconnectTimerId = null;
      if (
        generation !== this.#connectGeneration ||
        this.#manualDisconnect ||
        this.#reconnectSuppressed
      ) {
        return;
      }
      void this.openSocketForActiveSession(generation, true);
    }, delayMs);
    return delayMs;
  }

  /**
   * WebSocket 接続を明示的に切断し、すべてのタイマー・未完了コマンド・接続状態を解放する。
   * 明示切断後は自動再接続を行わない。
   */
  disconnect() {
    this.#manualDisconnect = true;
    this.#reconnectSuppressed = true;
    this.#connectGeneration += 1;
    this.clearTimers();

    const socket = this.#socket;
    this.#socket = null;
    if (socket !== null) {
      try {
        socket.close(1000, 'CLIENT_DISCONNECT');
      } catch {
        // 既にクローズ済みソケットの close 例外は無視する
      }
    }

    this.rejectAllPendingMutations(
      this.createStructuredError(
        0,
        'WS_DISCONNECTED',
        'WebSocket 接続が明示的に切断されたため未完了コマンドが中断されました。'
      )
    );

    this.#activeSessionId = null;
    this.#onlineCount = 0;
    this.#lockVersion = null;
    this.#reconnectAttempt = 0;
    this.setConnectionState('disconnected');
  }

  /**
   * WebSocket 経由で `mutate` コマンドを送信し、サーバーからの `ack` / `conflict` / `error` 応答またはタイムアウトまで待機する。
   * 未接続時・パラメータ不正時・重複 `mutationId`・タイムアウト時は明示エラーで reject する。
   * @param {{
   *   mutationId: string,
   *   baseVersion: number,
   *   commandType: string,
   *   payload?: object|null
   * }} command 更新コマンド
   * @returns {Promise<object>} `ack` 確定応答
   */
  sendMutation(command) {
    if (command === null || typeof command !== 'object' || Array.isArray(command)) {
      return Promise.reject(new Error('sendMutation のコマンドはオブジェクトである必要があります。'));
    }
    const mutationId =
      typeof command.mutationId === 'string' ? command.mutationId.trim() : '';
    if (mutationId.length === 0) {
      return Promise.reject(new Error('sendMutation の mutationId は非空文字列である必要があります。'));
    }
    if (!Number.isSafeInteger(command.baseVersion) || command.baseVersion < 1) {
      return Promise.reject(
        new Error('sendMutation の baseVersion は 1 以上の整数である必要があります。')
      );
    }
    const commandType =
      typeof command.commandType === 'string' ? command.commandType.trim() : '';
    if (commandType.length === 0) {
      return Promise.reject(new Error('sendMutation の commandType は非空文字列である必要があります。'));
    }
    if (
      command.payload !== undefined &&
      command.payload !== null &&
      (typeof command.payload !== 'object' || Array.isArray(command.payload))
    ) {
      return Promise.reject(
        new Error('sendMutation の payload はオブジェクトまたは null である必要があります。')
      );
    }
    if (!this.isConnected()) {
      return Promise.reject(
        this.createStructuredError(
          0,
          'WS_NOT_CONNECTED',
          'WebSocket が接続されていないため更新コマンドを送信できません。'
        )
      );
    }
    if (this.#pendingMutations.has(mutationId)) {
      return Promise.reject(
        new Error(`同一 mutationId のコマンドが既に応答待機中です: ${mutationId}`)
      );
    }

    /** @type {Record<string, unknown>} */
    const frame = {
      type: 'mutate',
      mutationId,
      baseVersion: command.baseVersion,
      commandType,
    };
    if (command.payload !== undefined && command.payload !== null) {
      frame.payload = command.payload;
    }

    return new Promise((resolve, reject) => {
      const timerId = this.#setTimeoutFn(() => {
        const pending = this.#pendingMutations.get(mutationId);
        if (!pending) {
          return;
        }
        this.#pendingMutations.delete(mutationId);
        pending.reject(
          this.createStructuredError(
            0,
            'WS_MUTATION_TIMEOUT',
            `更新コマンドの応答がタイムアウトしました（mutationId=${mutationId}）。`,
            { mutationId }
          )
        );
      }, this.#mutationTimeoutMs);

      this.#pendingMutations.set(mutationId, {
        resolve,
        reject,
        timerId,
        mutationId,
      });

      try {
        this.#socket.send(JSON.stringify(frame));
      } catch (sendErr) {
        this.#clearTimeoutFn(timerId);
        this.#pendingMutations.delete(mutationId);
        const reason = sendErr instanceof Error ? sendErr.message : String(sendErr);
        reject(
          this.createStructuredError(
            0,
            'WS_SEND_FAILED',
            `WebSocket メッセージ送信に失敗しました: ${reason}`,
            { mutationId }
          )
        );
      }
    });
  }

  /**
   * WebSocket から受信した生データを JSON パースし、正本第7.2節のメッセージ種別ごとに厳格検証・状態反映・コールバック通知を実行する。
   * 破損メッセージや未知種別は握り潰さず `handlers.onError` へ明示エラーを通知する。
   * @param {unknown} rawData WebSocket 受信ペイロード
   */
  handleIncomingRawMessage(rawData) {
    if (typeof rawData !== 'string') {
      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(
          this.createStructuredError(
            400,
            'INVALID_WS_MESSAGE',
            'WebSocket から非テキスト形式のメッセージを受信しました。'
          )
        );
      }
      return;
    }

    let msg;
    try {
      msg = JSON.parse(rawData);
    } catch {
      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(
          this.createStructuredError(
            400,
            'INVALID_WS_JSON',
            'WebSocket 受信メッセージの JSON 構文が不正です。'
          )
        );
      }
      return;
    }

    if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(
          this.createStructuredError(
            400,
            'INVALID_WS_MESSAGE',
            'WebSocket 受信メッセージが JSON オブジェクトではありません。'
          )
        );
      }
      return;
    }

    try {
      if (msg.type === 'snapshot') {
        this.handleSnapshotMessage(msg);
        return;
      }
      if (msg.type === 'session_updated') {
        this.handleSessionUpdatedMessage(msg);
        return;
      }
      if (msg.type === 'presence') {
        this.handlePresenceMessage(msg);
        return;
      }
      if (msg.type === 'ack') {
        this.handleAckMessage(msg);
        return;
      }
      if (msg.type === 'conflict') {
        this.handleConflictMessage(msg);
        return;
      }
      if (msg.type === 'session_deleted') {
        this.handleSessionDeletedMessage(msg);
        return;
      }
      if (msg.type === 'error') {
        this.handleErrorMessage(msg);
        return;
      }
      if (msg.type === 'pong') {
        this.handlePongMessage(msg);
        return;
      }

      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(
          this.createStructuredError(
            400,
            'UNKNOWN_WS_MESSAGE_TYPE',
            `未対応の WebSocket メッセージ種別を受信しました: ${String(msg.type)}`
          )
        );
      }
    } catch (processingErr) {
      if (typeof this.#handlers.onError === 'function') {
        this.#handlers.onError(processingErr);
      }
    }
  }

  /**
   * `snapshot` メッセージを検証して `#cloudClient` メタデータ・`onlineCount`・`lockVersion` を更新し、`onSnapshot` を通知する。
   * 必須項目欠落・`gameSessionId` 不一致・`lockVersion` 不一致時は `INVALID_SNAPSHOT_MESSAGE` を送出する。
   * @param {Record<string, any>} msg 受信 `snapshot` メッセージ
   */
  handleSnapshotMessage(msg) {
    if (
      !msg.session ||
      typeof msg.session !== 'object' ||
      Array.isArray(msg.session) ||
      msg.session.gameSessionId !== this.#activeSessionId ||
      !Number.isSafeInteger(msg.onlineCount) ||
      msg.onlineCount < 0 ||
      !Number.isSafeInteger(msg.lockVersion) ||
      msg.lockVersion < 1 ||
      msg.session.lockVersion !== msg.lockVersion
    ) {
      throw this.createStructuredError(
        400,
        'INVALID_SNAPSHOT_MESSAGE',
        'snapshot メッセージの必須項目が欠落または不整合です。'
      );
    }
    this.#cloudClient.applyRemoteSessionSnapshot(msg.session);
    this.#onlineCount = msg.onlineCount;
    this.#lockVersion = msg.lockVersion;
    if (typeof this.#handlers.onSnapshot === 'function') {
      this.#handlers.onSnapshot({
        session: JSON.parse(JSON.stringify(msg.session)),
        lockVersion: msg.lockVersion,
        onlineCount: msg.onlineCount,
      });
    }
  }

  /**
   * `session_updated` メッセージを検証して `#cloudClient` メタデータ・`lockVersion` を更新し、`onSessionUpdated` を通知する。
   * 必須項目欠落・`gameSessionId` 不一致・`lockVersion` 不一致時は `INVALID_SESSION_UPDATED_MESSAGE` を送出する。
   * @param {Record<string, any>} msg 受信 `session_updated` メッセージ
   */
  handleSessionUpdatedMessage(msg) {
    if (
      !msg.session ||
      typeof msg.session !== 'object' ||
      Array.isArray(msg.session) ||
      msg.session.gameSessionId !== this.#activeSessionId ||
      !Number.isSafeInteger(msg.lockVersion) ||
      msg.lockVersion < 1 ||
      msg.session.lockVersion !== msg.lockVersion
    ) {
      throw this.createStructuredError(
        400,
        'INVALID_SESSION_UPDATED_MESSAGE',
        'session_updated メッセージの必須項目が欠落または不整合です。'
      );
    }
    this.#cloudClient.applyRemoteSessionSnapshot(msg.session);
    this.#lockVersion = msg.lockVersion;
    if (typeof this.#handlers.onSessionUpdated === 'function') {
      this.#handlers.onSessionUpdated({
        session: JSON.parse(JSON.stringify(msg.session)),
        lockVersion: msg.lockVersion,
      });
    }
  }

  /**
   * `presence` メッセージを検証して `onlineCount` を更新し、`onPresence` を通知する。
   * @param {Record<string, any>} msg 受信 `presence` メッセージ
   */
  handlePresenceMessage(msg) {
    if (!Number.isSafeInteger(msg.onlineCount) || msg.onlineCount < 0) {
      throw this.createStructuredError(
        400,
        'INVALID_PRESENCE_MESSAGE',
        'presence メッセージの onlineCount が不正です。'
      );
    }
    this.#onlineCount = msg.onlineCount;
    if (typeof this.#handlers.onPresence === 'function') {
      this.#handlers.onPresence({
        onlineCount: msg.onlineCount,
      });
    }
  }

  /**
   * `ack` メッセージを厳格検証し、同梱 `session` のメタデータ反映または論理削除反映・対応 `sendMutation` Promise の解決・`onAck` 通知を実行する。
   * `session`（`gameSessionId`・`lockVersion` 一致）または `deleted === true`（`gameSessionId` 一致）のいずれにも適合しない場合は `INVALID_ACK_MESSAGE` を送出し、対応する待機中コマンドを即 reject する。
   * @param {Record<string, any>} msg 受信 `ack` メッセージ
   */
  handleAckMessage(msg) {
    const mutationId = typeof msg.mutationId === 'string' ? msg.mutationId.trim() : '';
    if (mutationId.length === 0) {
      throw this.createStructuredError(
        400,
        'INVALID_ACK_MESSAGE',
        'ack メッセージの mutationId が欠落しています。'
      );
    }

    const isDeleteAck = msg.deleted === true;
    if (isDeleteAck) {
      if (
        typeof msg.gameSessionId !== 'string' ||
        msg.gameSessionId.trim() !== this.#activeSessionId
      ) {
        const invalidErr = this.createStructuredError(
          400,
          'INVALID_ACK_MESSAGE',
          '削除 ack メッセージの gameSessionId が接続中対局と一致しません。'
        );
        this.rejectPendingMutationById(mutationId, invalidErr);
        throw invalidErr;
      }
      this.#cloudClient.removeSessionMeta(msg.gameSessionId.trim());
    } else {
      const hasValidSession =
        msg.session !== null &&
        typeof msg.session === 'object' &&
        !Array.isArray(msg.session) &&
        msg.session.gameSessionId === this.#activeSessionId;
      const hasValidLockVersion =
        msg.lockVersion === undefined
          ? Number.isSafeInteger(msg.session?.lockVersion) && msg.session.lockVersion >= 1
          : Number.isSafeInteger(msg.lockVersion) &&
            msg.lockVersion >= 1 &&
            msg.session?.lockVersion === msg.lockVersion;

      if (!hasValidSession || !hasValidLockVersion) {
        const invalidErr = this.createStructuredError(
          400,
          'INVALID_ACK_MESSAGE',
          'ack メッセージの session または lockVersion が欠落・不整合です。'
        );
        this.rejectPendingMutationById(mutationId, invalidErr);
        throw invalidErr;
      }

      try {
        this.#cloudClient.applyRemoteSessionSnapshot(msg.session);
      } catch (snapshotErr) {
        this.rejectPendingMutationById(mutationId, snapshotErr);
        throw snapshotErr;
      }
      this.#lockVersion =
        msg.lockVersion !== undefined ? msg.lockVersion : msg.session.lockVersion;
    }

    const ackPayload = JSON.parse(JSON.stringify(msg));
    const pending = this.#pendingMutations.get(mutationId);
    if (pending) {
      this.#clearTimeoutFn(pending.timerId);
      this.#pendingMutations.delete(mutationId);
      pending.resolve(ackPayload);
    }

    if (typeof this.#handlers.onAck === 'function') {
      this.#handlers.onAck(ackPayload);
    }
  }

  /**
   * `conflict` メッセージを厳格検証し、対応 `sendMutation` Promise を 409 `VERSION_CONFLICT` エラーで reject して `onConflict` を通知する。
   * 必須項目欠落または `gameSessionId`/`lockVersion` 不整合時は暗黙補完せず `INVALID_CONFLICT_MESSAGE` を送出し、対応する待機中コマンドを即 reject する。
   * `RULE-CLD-009` に従い、競合受信時にローカルメタデータの自動上書きは行わない。
   * @param {Record<string, any>} msg 受信 `conflict` メッセージ
   */
  handleConflictMessage(msg) {
    const mutationId = typeof msg.mutationId === 'string' ? msg.mutationId.trim() : '';
    const hasValidVersion =
      Number.isSafeInteger(msg.serverVersion) && msg.serverVersion >= 1;
    const hasValidSnapshot =
      msg.latestSnapshot !== null &&
      typeof msg.latestSnapshot === 'object' &&
      !Array.isArray(msg.latestSnapshot) &&
      msg.latestSnapshot.gameSessionId === this.#activeSessionId &&
      msg.latestSnapshot.lockVersion === msg.serverVersion;
    const hasValidErrorMessage =
      msg.error !== null &&
      typeof msg.error === 'object' &&
      !Array.isArray(msg.error) &&
      typeof msg.error.message === 'string' &&
      msg.error.message.trim().length > 0;

    if (!hasValidVersion || !hasValidSnapshot || !hasValidErrorMessage) {
      const invalidErr = this.createStructuredError(
        400,
        'INVALID_CONFLICT_MESSAGE',
        'conflict メッセージの必須項目が欠落または不整合です。'
      );
      this.rejectPendingMutationById(mutationId, invalidErr);
      throw invalidErr;
    }

    const latestSnapshot = JSON.parse(JSON.stringify(msg.latestSnapshot));
    const conflictErr = this.createStructuredError(
      409,
      'VERSION_CONFLICT',
      msg.error.message.trim(),
      {
        currentVersion: msg.serverVersion,
        session: latestSnapshot,
      }
    );

    this.rejectPendingMutationById(mutationId, conflictErr);

    if (typeof this.#handlers.onConflict === 'function') {
      this.#handlers.onConflict({
        mutationId: mutationId.length > 0 ? mutationId : null,
        serverVersion: msg.serverVersion,
        latestSnapshot,
        error: conflictErr,
      });
    }
  }

  /**
   * `session_deleted` メッセージを検証し、対象対局メタデータの除去・再接続抑止・WebSocket クローズ・`onSessionDeleted` 通知を実行する。
   * `gameSessionId` が接続中対局と一致しない場合は `INVALID_SESSION_DELETED_MESSAGE` を送出する。
   * @param {Record<string, any>} msg 受信 `session_deleted` メッセージ
   */
  handleSessionDeletedMessage(msg) {
    const targetSessionId =
      typeof msg.gameSessionId === 'string' ? msg.gameSessionId.trim() : '';
    if (targetSessionId.length === 0 || targetSessionId !== this.#activeSessionId) {
      throw this.createStructuredError(
        400,
        'INVALID_SESSION_DELETED_MESSAGE',
        'session_deleted メッセージの gameSessionId が欠落または接続中対局と一致しません。'
      );
    }

    this.#cloudClient.removeSessionMeta(targetSessionId);

    this.#reconnectSuppressed = true;
    this.#connectGeneration += 1;
    this.clearTimers();

    const socket = this.#socket;
    this.#socket = null;
    if (socket !== null) {
      try {
        socket.close(1000, 'SESSION_DELETED');
      } catch {
        // 既にクローズ済みソケットの close 例外は無視する
      }
    }

    this.rejectAllPendingMutations(
      this.createStructuredError(410, 'SESSION_DELETED', 'この対局は削除されました。', {
        gameSessionId: targetSessionId,
      })
    );

    this.#activeSessionId = null;
    this.#onlineCount = 0;
    this.#lockVersion = null;
    this.setConnectionState('disconnected');

    if (typeof this.#handlers.onSessionDeleted === 'function') {
      this.#handlers.onSessionDeleted({
        gameSessionId: targetSessionId,
        lockVersion: Number.isSafeInteger(msg.lockVersion) ? msg.lockVersion : null,
        deletedDatetime: typeof msg.deletedDatetime === 'string' ? msg.deletedDatetime : null,
      });
    }
  }

  /**
   * `error` メッセージを厳格検証し、対応 `sendMutation` Promise の reject・`onError` 通知を実行する。
   * `status`・`code`・`message` のいずれかが欠落または不正型の場合は暗黙補完せず `INVALID_ERROR_MESSAGE` を送出し、対応する待機中コマンドを即 reject する。
   * `status === 401`/`403`/`404`/`410` 受信時は再接続を抑止し、ハートビートを停止して WebSocket を明示クローズ（`1000`）のうえ `'disconnected'` へ遷移させる。
   * @param {Record<string, any>} msg 受信 `error` メッセージ
   */
  handleErrorMessage(msg) {
    const mutationId = typeof msg.mutationId === 'string' ? msg.mutationId.trim() : '';
    const hasValidStatus = Number.isSafeInteger(msg.status);
    const hasValidCode = typeof msg.code === 'string' && msg.code.trim().length > 0;
    const hasValidMessage = typeof msg.message === 'string' && msg.message.trim().length > 0;

    if (!hasValidStatus || !hasValidCode || !hasValidMessage) {
      const invalidErr = this.createStructuredError(
        400,
        'INVALID_ERROR_MESSAGE',
        'error メッセージの status・code・message が欠落または不正です。'
      );
      this.rejectPendingMutationById(mutationId, invalidErr);
      throw invalidErr;
    }

    const status = msg.status;
    const code = msg.code.trim();
    const message = msg.message.trim();
    const details = msg.details === undefined ? null : msg.details;
    const wsErr = this.createStructuredError(status, code, message, details);

    this.rejectPendingMutationById(mutationId, wsErr);

    if (status === 401 || status === 403 || status === 404 || status === 410) {
      this.#reconnectSuppressed = true;
      this.#connectGeneration += 1;
      this.clearTimers();

      const socket = this.#socket;
      this.#socket = null;
      if (socket !== null) {
        try {
          socket.close(1000, code);
        } catch {
          // 既にクローズ済みソケットの close 例外は無視する
        }
      }

      this.rejectAllPendingMutations(wsErr);
      this.#onlineCount = 0;
      this.#lockVersion = null;
      this.setConnectionState('disconnected');
    }

    if (typeof this.#handlers.onError === 'function') {
      this.#handlers.onError(wsErr);
    }
  }

  /**
   * `pong` メッセージを受信し、最終受信日時を記録する。
   * @param {Record<string, any>} msg 受信 `pong` メッセージ
   */
  handlePongMessage(msg) {
    this.#lastPongAt =
      typeof msg.timestamp === 'string' && msg.timestamp.trim().length > 0
        ? msg.timestamp.trim()
        : new Date().toISOString();
  }
}
