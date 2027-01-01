/**
 * `PendingMutationQueue` が扱う更新対象区分（セット対局またはフリー対局）である。
 * 既存永続データで省略されている場合は既定値 `'session'` として後方互換読込する。
 * @type {ReadonlySet<string>}
 */
const PENDING_MUTATION_ALLOWED_TARGET_TYPES = Object.freeze(new Set(['session', 'free-session']));

/**
 * `POST /api/v1/sessions/:id/mutations` へキューイング可能なセット対局更新コマンド種別一覧である。
 * @type {ReadonlySet<string>}
 */
const PENDING_MUTATION_ALLOWED_COMMAND_TYPES = Object.freeze(
  new Set([
    'UPDATE_SETTINGS',
    'UPDATE_RATES',
    'ADD_HALF_GAME',
    'UPDATE_HALF_GAME',
    'DELETE_HALF_GAME',
    'UPDATE_CHIPS',
    'UPDATE_TABLE_FEES',
    'TOGGLE_SETTLED_TRANSFER',
    'DELETE_SESSION',
  ])
);

/**
 * `POST /api/v1/free-sessions/:id/mutations` へキューイング可能なフリー対局更新コマンド種別一覧である。
 * @type {ReadonlySet<string>}
 */
const PENDING_FREE_MUTATION_ALLOWED_COMMAND_TYPES = Object.freeze(
  new Set([
    'UPDATE_SETTINGS',
    'UPDATE_RATES',
    'UPDATE_CHIPS',
    'UPDATE_MANUAL_TOTAL_FEE',
    'ADD_FREE_GAME',
    'UPDATE_FREE_GAME',
    'DELETE_FREE_GAME',
    'DELETE_SESSION',
  ])
);

/**
 * セット対局およびフリー対局のオフライン未送信変更コマンド（`pendingMutations`）を端末内永続ストアへ FIFO 順序保持し、
 * 再接続時の順次送信・一時障害時の未同期保持・`409 Conflict` 自動送信停止および2択競合解決を担うキュー一覧クラスである。
 * `RULE-CLD-008`・`RULE-CLD-009`・`RULE-FREE-009`・`RULE-CMN-005` に従い、読込破損・書込失敗・永久エラーを暗黙補完や握り潰しせず明示エラーとして扱う。
 */
export class PendingMutationQueue {
  /** @type {{ getItem: Function, setItem: Function, removeItem?: Function }|null} */
  #storage;
  /** @type {string} */
  #storageKey;
  /** @type {() => string} */
  #clock;
  /** @type {Array<{ targetType: 'session'|'free-session', mutationId: string, sessionId: string, baseVersion: number, commandType: string, payload: object|null, enqueuedAt: string }>} */
  #items;
  /** @type {{ targetType: 'session'|'free-session', mutation: object, serverVersion: number, latestSession: object, latestFreeSession?: object, message: string, code: string }|null} */
  #conflict;
  /** @type {{ targetType: 'session'|'free-session', mutation: object, status: number, code: string, message: string, details: unknown, permanent: boolean }|null} */
  #lastError;
  /** @type {boolean} */
  #flushing;

  /**
   * 永続ストレージ・保存キー・時刻関数を受け取り未送信キューを生成し、既存保存データを厳格検証付きで読み込む。
   * 保存データが破損している場合は空配列で暗黙初期化せず即座に例外を送出する。
   * @param {{
   *   storage?: { getItem: Function, setItem: Function, removeItem?: Function }|null,
   *   storageKey?: string,
   *   clock?: (() => string)|null
   * }} [options] キュー初期化オプション
   */
  constructor(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('PendingMutationQueue の設定オプションはオブジェクトである必要がある');
    }
    const {
      storage = null,
      storageKey = 'janbo_auto_cloud_pending_mutations_v1',
      clock = null,
    } = options;

    if (
      storage !== null &&
      (typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function')
    ) {
      throw new Error('storage は getItem および setItem メソッドを持つ必要がある');
    }
    if (typeof storageKey !== 'string' || storageKey.trim().length === 0) {
      throw new Error('storageKey は非空文字列である必要がある');
    }
    if (clock !== null && typeof clock !== 'function') {
      throw new Error('clock は関数または null である必要がある');
    }

    this.#storage = storage;
    this.#storageKey = storageKey.trim();
    this.#clock = clock ?? (() => new Date().toISOString());
    this.#items = [];
    this.#conflict = null;
    this.#lastError = null;
    this.#flushing = false;

    this.load();
  }

  /**
   * 端末内永続ストアから未送信変更コマンド一覧を読み込み、構文・必須項目・区分値・重複 `mutationId` を厳格検証する。
   * 初回未保存（`null` / `undefined`）時のみ空配列とし、破損データや読込失敗時は暗黙初期化せず例外を送出する。
   * @returns {number} 読み込んだ未送信コマンド件数
   */
  load() {
    if (this.#storage === null) {
      return this.#items.length;
    }
    const raw = this.#storage.getItem(this.#storageKey);
    if (raw === null || raw === undefined) {
      this.#items = [];
      return 0;
    }
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new Error('未送信キュー保存データが破損しています（空文字列または非文字列）。');
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('未送信キュー保存データの JSON 構文が破損しています。');
    }
    if (!Array.isArray(parsed)) {
      throw new Error('未送信キュー保存データのルート構造が配列ではありません。');
    }

    const validatedItems = [];
    const seenIds = new Set();
    for (let i = 0; i < parsed.length; i += 1) {
      const normalized = this.normalizeCommand(parsed[i], { requireEnqueuedAt: true });
      if (seenIds.has(normalized.mutationId)) {
        throw new Error(`未送信キュー保存データに重複した mutationId が含まれています: ${normalized.mutationId}`);
      }
      seenIds.add(normalized.mutationId);
      validatedItems.push(normalized);
    }

    this.#items = validatedItems;
    return this.#items.length;
  }

  /**
   * 現在の未送信コマンド一覧を端末内永続ストアへ即時保存する。
   * 書込失敗時は例外を握り潰さずそのまま送出する（`RULE-CMN-005` / `RULE-CLD-008`）。
   */
  save() {
    if (this.#storage === null) {
      return;
    }
    const serialized = JSON.stringify(this.#items);
    this.#storage.setItem(this.#storageKey, serialized);
  }

  /**
   * 変更コマンド1件の必須項目・型・対象区分・コマンド種別を検証し、外部参照から隔離されたディープコピーを返す。
   * `targetType` 省略時は既存セット対局互換として `'session'` を適用し、不正値や欠落がある場合は暗黙補完せず明示エラーを送出する。
   * @param {unknown} rawCommand 検証対象コマンド
   * @param {{ requireEnqueuedAt?: boolean }} [options] 検証オプション
   * @returns {{ targetType: 'session'|'free-session', mutationId: string, sessionId: string, baseVersion: number, commandType: string, payload: object|null, enqueuedAt: string }} 正規化済みコマンド
   */
  normalizeCommand(rawCommand, options = {}) {
    const { requireEnqueuedAt = false } = options;
    if (rawCommand === null || typeof rawCommand !== 'object' || Array.isArray(rawCommand)) {
      throw new Error('未送信コマンドはオブジェクトである必要があります。');
    }
    let targetType = 'session';
    if (rawCommand.targetType !== undefined) {
      if (
        typeof rawCommand.targetType !== 'string' ||
        !PENDING_MUTATION_ALLOWED_TARGET_TYPES.has(rawCommand.targetType.trim())
      ) {
        throw new Error(`未送信コマンドの targetType が未定義です: ${String(rawCommand.targetType)}`);
      }
      targetType = rawCommand.targetType.trim();
    }
    const mutationId = typeof rawCommand.mutationId === 'string' ? rawCommand.mutationId.trim() : '';
    if (mutationId.length === 0) {
      throw new Error('未送信コマンドの mutationId は非空文字列である必要があります。');
    }
    let rawSessionId = rawCommand.sessionId;
    if (targetType === 'free-session' && rawCommand.freeSessionId !== undefined) {
      if (
        typeof rawCommand.freeSessionId !== 'string' ||
        rawCommand.freeSessionId.trim().length === 0
      ) {
        throw new Error('未送信コマンドの freeSessionId は非空文字列である必要があります。');
      }
      const trimmedFreeSessionId = rawCommand.freeSessionId.trim();
      if (rawSessionId === undefined) {
        rawSessionId = trimmedFreeSessionId;
      } else if (
        typeof rawSessionId === 'string' &&
        rawSessionId.trim() !== trimmedFreeSessionId
      ) {
        throw new Error('未送信コマンドの sessionId と freeSessionId が一致しません。');
      }
    }
    const sessionId = typeof rawSessionId === 'string' ? rawSessionId.trim() : '';
    if (sessionId.length === 0) {
      throw new Error('未送信コマンドの sessionId は非空文字列である必要があります。');
    }
    if (!Number.isSafeInteger(rawCommand.baseVersion) || rawCommand.baseVersion < 1) {
      throw new Error(`未送信コマンドの baseVersion が不正です: ${String(rawCommand.baseVersion)}`);
    }
    const commandType =
      typeof rawCommand.commandType === 'string' ? rawCommand.commandType.trim() : '';
    const allowedCommands =
      targetType === 'free-session'
        ? PENDING_FREE_MUTATION_ALLOWED_COMMAND_TYPES
        : PENDING_MUTATION_ALLOWED_COMMAND_TYPES;
    if (!allowedCommands.has(commandType)) {
      throw new Error(`未送信コマンドの commandType が未定義です: ${String(rawCommand.commandType)}`);
    }

    let payload = null;
    if (commandType === 'DELETE_SESSION') {
      if (rawCommand.payload !== undefined && rawCommand.payload !== null) {
        if (typeof rawCommand.payload !== 'object' || Array.isArray(rawCommand.payload)) {
          throw new Error('DELETE_SESSION の payload はオブジェクトまたは null である必要があります。');
        }
        payload = JSON.parse(JSON.stringify(rawCommand.payload));
      }
    } else {
      if (
        rawCommand.payload === null ||
        rawCommand.payload === undefined ||
        typeof rawCommand.payload !== 'object' ||
        Array.isArray(rawCommand.payload)
      ) {
        throw new Error(`コマンド ${commandType} の payload はオブジェクトである必要があります。`);
      }
      payload = JSON.parse(JSON.stringify(rawCommand.payload));
    }

    let enqueuedAt;
    if (rawCommand.enqueuedAt === undefined || rawCommand.enqueuedAt === null) {
      if (requireEnqueuedAt) {
        throw new Error('保存済み未送信コマンドの enqueuedAt が欠落しています。');
      }
      const generatedAt = this.#clock();
      if (typeof generatedAt !== 'string' || generatedAt.trim().length === 0 || Number.isNaN(Date.parse(generatedAt))) {
        throw new Error(`clock が不正な日時文字列を返しました: ${String(generatedAt)}`);
      }
      enqueuedAt = generatedAt.trim();
    } else {
      if (
        typeof rawCommand.enqueuedAt !== 'string' ||
        rawCommand.enqueuedAt.trim().length === 0 ||
        Number.isNaN(Date.parse(rawCommand.enqueuedAt))
      ) {
        throw new Error(`未送信コマンドの enqueuedAt が不正です: ${String(rawCommand.enqueuedAt)}`);
      }
      enqueuedAt = rawCommand.enqueuedAt.trim();
    }

    return {
      targetType,
      mutationId,
      sessionId,
      baseVersion: rawCommand.baseVersion,
      commandType,
      payload,
      enqueuedAt,
    };
  }

  /**
   * 変更コマンドを検証して FIFO キュー末尾へ追加し、端末内永続ストアへ即時保存する。
   * 保存に失敗した場合はメモリ上のキューを元状態へ戻し、例外をそのまま送出する。
   * @param {{
   *   targetType?: 'session'|'free-session',
   *   mutationId: string,
   *   sessionId?: string,
   *   freeSessionId?: string,
   *   baseVersion: number,
   *   commandType: string,
   *   payload?: object|null,
   *   enqueuedAt?: string
   * }} command 追加する変更コマンド
   * @returns {{ targetType: 'session'|'free-session', mutationId: string, sessionId: string, baseVersion: number, commandType: string, payload: object|null, enqueuedAt: string }} 追加されたコマンドのコピー
   */
  enqueue(command) {
    const normalized = this.normalizeCommand(command, { requireEnqueuedAt: false });
    for (let i = 0; i < this.#items.length; i += 1) {
      if (this.#items[i].mutationId === normalized.mutationId) {
        throw new Error(`同一 mutationId のコマンドが既に未送信キューに存在します: ${normalized.mutationId}`);
      }
    }
    this.#items.push(normalized);
    try {
      this.save();
    } catch (err) {
      this.#items.pop();
      throw err;
    }
    return JSON.parse(JSON.stringify(normalized));
  }

  /**
   * 現在の未送信コマンド総件数を返す。
   * @returns {number} 未送信コマンド件数
   */
  count() {
    return this.#items.length;
  }

  /**
   * 指定対局セッションに属する未送信コマンド件数を返す。
   * `targetType` を指定した場合は対象区分（`'session'` / `'free-session'`）も一致するもののみ集計する。
   * @param {string} sessionId 対局セッション ID
   * @param {'session'|'free-session'|null} [targetType] 対象区分（省略時は全区分横断）
   * @returns {number} 該当セッションの未送信コマンド件数
   */
  countForSession(sessionId, targetType = null) {
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('sessionId は非空文字列である必要があります。');
    }
    if (targetType !== null && targetType !== undefined) {
      if (
        typeof targetType !== 'string' ||
        !PENDING_MUTATION_ALLOWED_TARGET_TYPES.has(targetType)
      ) {
        throw new Error(`targetType が未定義です: ${String(targetType)}`);
      }
    }
    const targetId = sessionId.trim();
    let total = 0;
    for (let i = 0; i < this.#items.length; i += 1) {
      const item = this.#items[i];
      if (
        item.sessionId === targetId &&
        (targetType === null || targetType === undefined || item.targetType === targetType)
      ) {
        total += 1;
      }
    }
    return total;
  }

  /**
   * 指定フリー対局セッションに属する未送信コマンド件数を返す。
   * @param {string} freeSessionId フリー対局セッション ID
   * @returns {number} 該当フリー対局の未送信コマンド件数
   */
  countForFreeSession(freeSessionId) {
    return this.countForSession(freeSessionId, 'free-session');
  }

  /**
   * FIFO キュー先頭の未送信コマンドのコピーを返す。空の場合は `null` を返す。
   * @returns {object|null} 先頭コマンドのコピーまたは `null`
   */
  peek() {
    if (this.#items.length === 0) {
      return null;
    }
    return JSON.parse(JSON.stringify(this.#items[0]));
  }

  /**
   * FIFO 順の未送信コマンド一覧のディープコピー配列を返す。
   * @returns {Array<object>} 未送信コマンド配列
   */
  list() {
    return JSON.parse(JSON.stringify(this.#items));
  }

  /**
   * 指定対象区分（`'session'` または `'free-session'`）に属する未送信コマンド一覧を FIFO 順のディープコピーで返す。
   * @param {'session'|'free-session'} targetType 対象区分
   * @returns {Array<object>} 該当区分の未送信コマンド配列
   */
  listForTargetType(targetType) {
    if (
      typeof targetType !== 'string' ||
      !PENDING_MUTATION_ALLOWED_TARGET_TYPES.has(targetType)
    ) {
      throw new Error(`targetType が未定義です: ${String(targetType)}`);
    }
    const matched = [];
    for (let i = 0; i < this.#items.length; i += 1) {
      if (this.#items[i].targetType === targetType) {
        matched.push(this.#items[i]);
      }
    }
    return JSON.parse(JSON.stringify(matched));
  }

  /**
   * 指定対局セッションに属する未送信コマンド一覧のディープコピー配列を FIFO 順で返す。
   * @param {string} sessionId 対局セッション ID
   * @param {'session'|'free-session'|null} [targetType] 対象区分（省略時は全区分横断）
   * @returns {Array<object>} 該当セッションの未送信コマンド配列
   */
  listForSession(sessionId, targetType = null) {
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('sessionId は非空文字列である必要があります。');
    }
    if (targetType !== null && targetType !== undefined) {
      if (
        typeof targetType !== 'string' ||
        !PENDING_MUTATION_ALLOWED_TARGET_TYPES.has(targetType)
      ) {
        throw new Error(`targetType が未定義です: ${String(targetType)}`);
      }
    }
    const targetId = sessionId.trim();
    const matched = [];
    for (let i = 0; i < this.#items.length; i += 1) {
      const item = this.#items[i];
      if (
        item.sessionId === targetId &&
        (targetType === null || targetType === undefined || item.targetType === targetType)
      ) {
        matched.push(item);
      }
    }
    return JSON.parse(JSON.stringify(matched));
  }

  /**
   * 指定フリー対局セッションに属する未送信コマンド一覧を FIFO 順のディープコピーで返す。
   * @param {string} freeSessionId フリー対局セッション ID
   * @returns {Array<object>} 該当フリー対局の未送信コマンド配列
   */
  listForFreeSession(freeSessionId) {
    return this.listForSession(freeSessionId, 'free-session');
  }

  /**
   * 公開反復プロトコルを提供する（要素はディープコピーで返却する）。
   * @returns {Iterator<object>} 未送信コマンド反復子
   */
  [Symbol.iterator]() {
    const snapshot = this.list();
    return snapshot[Symbol.iterator]();
  }

  /**
   * 未解決の `409 Conflict` 競合状態を保持しているかを返す。
   * @returns {boolean} 競合状態であれば `true`
   */
  hasConflict() {
    return this.#conflict !== null;
  }

  /**
   * 現在の `409 Conflict` 競合状態のコピーを返す。競合なしの場合は `null` を返す。
   * @returns {{ targetType: 'session'|'free-session', mutation: object, serverVersion: number, latestSession: object, latestFreeSession?: object, message: string, code: string }|null} 競合状態
   */
  conflict() {
    return this.#conflict === null ? null : JSON.parse(JSON.stringify(this.#conflict));
  }

  /**
   * 直近の送信エラー状態（一時障害または永久エラー）のコピーを返す。エラーなし時は `null` を返す。
   * @returns {{ targetType: 'session'|'free-session', mutation: object, status: number, code: string, message: string, details: unknown, permanent: boolean }|null} エラー状態
   */
  lastError() {
    return this.#lastError === null ? null : JSON.parse(JSON.stringify(this.#lastError));
  }

  /**
   * 未解決の永久エラー（`410 Gone` / `403 Forbidden` 等）を保持しているかを返す。
   * @returns {boolean} 永久エラー保持中であれば `true`
   */
  hasPermanentError() {
    return this.#lastError !== null && this.#lastError.permanent === true;
  }

  /**
   * 保持中の送信エラー状態（`#lastError`）を明示解除する。
   */
  clearLastError() {
    this.#lastError = null;
  }

  /**
   * 現在キュー送信処理（`flush` または競合上書き再送信）が実行中であるかを返す。
   * @returns {boolean} 送信中であれば `true`
   */
  isFlushing() {
    return this.#flushing;
  }

  /**
   * 送信失敗エラーを分類し、バージョン競合・一時障害・永久エラーのいずれかとして内部状態へ記録する。
   * @param {any} err 発生した API / ネットワークエラー
   * @param {object} item 送信対象だったコマンド
   * @returns {{ kind: 'conflict'|'temporary'|'permanent', conflict?: object, error?: object }} 分類結果
   */
  classifyAndRecordError(err, item) {
    const status = err && typeof err.status === 'number' ? err.status : 0;
    const code =
      err && typeof err.code === 'string' && err.code.trim().length > 0
        ? err.code.trim()
        : status === 0
          ? 'NETWORK_ERROR'
          : `HTTP_${status}`;
    const message =
      err instanceof Error && err.message.trim().length > 0
        ? err.message.trim()
        : 'クラウド同期の送信に失敗しました。';
    const details = err && typeof err === 'object' && 'details' in err ? err.details : null;

    const targetType = item && item.targetType === 'free-session' ? 'free-session' : 'session';

    if (status === 409 && details !== null && typeof details === 'object' && !Array.isArray(details)) {
      const serverVersion = Number.isSafeInteger(details.currentVersion)
        ? details.currentVersion
        : Number.isSafeInteger(details.serverVersion)
          ? details.serverVersion
          : null;
      const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
      const latestSession =
        targetType === 'free-session'
          ? isObj(details.freeSession)
            ? details.freeSession
            : isObj(details.latestSnapshot)
              ? details.latestSnapshot
              : isObj(details.latestFreeSession)
                ? details.latestFreeSession
                : isObj(details.latestSession)
                  ? details.latestSession
                  : isObj(details.session)
                    ? details.session
                    : null
          : isObj(details.session)
            ? details.session
            : isObj(details.latestSession)
              ? details.latestSession
              : isObj(details.latestSnapshot)
                ? details.latestSnapshot
                : null;
      if (serverVersion !== null && serverVersion >= 1 && latestSession !== null) {
        const snapshotCopy = JSON.parse(JSON.stringify(latestSession));
        this.#conflict = {
          targetType,
          mutation: JSON.parse(JSON.stringify(item)),
          serverVersion,
          latestSession: snapshotCopy,
          ...(targetType === 'free-session'
            ? { latestFreeSession: JSON.parse(JSON.stringify(snapshotCopy)) }
            : {}),
          message,
          code,
        };
        this.#lastError = null;
        return { kind: 'conflict', conflict: this.conflict() };
      }
    }

    const isTemporary = status === 0 || code === 'NETWORK_ERROR' || status >= 500;
    this.#lastError = {
      targetType,
      mutation: JSON.parse(JSON.stringify(item)),
      status,
      code,
      message,
      details: details === null || details === undefined ? null : JSON.parse(JSON.stringify(details)),
      permanent: !isTemporary,
    };
    return {
      kind: isTemporary ? 'temporary' : 'permanent',
      error: this.lastError(),
    };
  }

  /**
   * 確定した先頭コマンドと同一対象区分・同一セッションに属する後続コマンド群の `baseVersion` を確定後の最新バージョンへ繰り上げる。
   * 通常送信時は旧 `baseVersion` 一致分のみを、競合上書き解決時は確定前バージョン以下の後続分を繰り上げる。
   * @param {string} sessionId 対象対局セッション ID
   * @param {number} previousBaseVersion 確定コマンドの基準バージョン
   * @param {number} nextLockVersion サーバー確定後の最新 `lockVersion`
   * @param {{ includeOlder?: boolean, targetType?: 'session'|'free-session' }} [options] 繰り上げ範囲オプション
   */
  advanceSubsequentBaseVersions(sessionId, previousBaseVersion, nextLockVersion, options = {}) {
    const { includeOlder = false, targetType = 'session' } = options;
    if (!Number.isSafeInteger(nextLockVersion) || nextLockVersion <= previousBaseVersion) {
      return;
    }
    for (let i = 0; i < this.#items.length; i += 1) {
      if (this.#items[i].sessionId !== sessionId || this.#items[i].targetType !== targetType) {
        continue;
      }
      const shouldAdvance = includeOlder
        ? this.#items[i].baseVersion <= previousBaseVersion
        : this.#items[i].baseVersion === previousBaseVersion;
      if (shouldAdvance) {
        this.#items[i].baseVersion = nextLockVersion;
      }
    }
  }

  /**
   * コマンドの対象区分（`'session'` / `'free-session'`）に応じたクラウド更新 API メソッドを実行する。
   * @param {{ mutateSession?: Function, mutateFreeSession?: Function }} cloudClient クライアント
   * @param {{ targetType: 'session'|'free-session', sessionId: string, mutationId: string, baseVersion: number, commandType: string, payload: object|null }} item 送信対象コマンド
   * @returns {Promise<object>} サーバー確定応答
   */
  async dispatchMutation(cloudClient, item) {
    const commandPayload = {
      mutationId: item.mutationId,
      baseVersion: item.baseVersion,
      commandType: item.commandType,
      payload: item.payload,
    };
    if (item.targetType === 'free-session') {
      if (typeof cloudClient.mutateFreeSession !== 'function') {
        throw new Error('フリー対局の送信には mutateFreeSession メソッドを持つ cloudClient が必要です。');
      }
      return cloudClient.mutateFreeSession(item.sessionId, commandPayload);
    }
    if (typeof cloudClient.mutateSession !== 'function') {
      throw new Error('セット対局の送信には mutateSession メソッドを持つ cloudClient が必要です。');
    }
    return cloudClient.mutateSession(item.sessionId, commandPayload);
  }

  /**
   * 未送信キューを先頭から FIFO 順でクラウドへ順次送信する（`RULE-CLD-008` / `RULE-CLD-009` / `RULE-FREE-009`）。
   * - 既に競合状態または未解決の永久エラー状態にある場合は送信を行わず即停止する。
   * - 送信成功したコマンドのみキュー先頭から除去して永続化する。
   * - 通信断・5xx 時はコマンドを破棄せず保持し、`deferred` として一時停止する。
   * - `409 Conflict` 受信時は自動送信を即停止し、競合状態を保持して `conflict` を返す（自動上書き禁止）。
   * - `410 Gone` / `403 Forbidden` 等の永久エラー時は握り潰さず永久エラー状態を保持して `error` を返す。
   * @param {{ mutateSession?: Function, mutateFreeSession?: Function }} cloudClient `CloudSyncClient` インスタンス
   * @param {{
   *   onApplied?: (outcome: object, mutation: object) => void,
   *   onConflict?: (conflict: object) => void,
   *   onTemporaryError?: (error: object, mutation: object) => void,
   *   onPermanentError?: (error: object, mutation: object) => void
   * }} [callbacks] 各イベント通知コールバック
   * @returns {Promise<{
   *   status: 'idle'|'completed'|'conflict'|'deferred'|'error',
   *   flushedCount: number,
   *   conflict?: object,
   *   error?: object
   * }>} 送信実行結果
   */
  async flush(cloudClient, callbacks = {}) {
    if (
      !cloudClient ||
      (typeof cloudClient.mutateSession !== 'function' &&
        typeof cloudClient.mutateFreeSession !== 'function')
    ) {
      throw new Error(
        'flush には mutateSession または mutateFreeSession メソッドを持つ cloudClient が必要です。'
      );
    }
    if (callbacks === null || typeof callbacks !== 'object' || Array.isArray(callbacks)) {
      throw new Error('flush の callbacks はオブジェクトである必要があります。');
    }
    if (this.#flushing) {
      throw new Error('未送信キューの送信処理が既に実行中です。');
    }
    if (this.#conflict !== null) {
      return {
        status: 'conflict',
        flushedCount: 0,
        conflict: this.conflict(),
      };
    }
    if (this.hasPermanentError()) {
      return {
        status: 'error',
        flushedCount: 0,
        error: this.lastError(),
      };
    }
    if (this.#items.length === 0) {
      return {
        status: 'idle',
        flushedCount: 0,
      };
    }

    this.#flushing = true;
    let flushedCount = 0;
    try {
      while (this.#items.length > 0) {
        const head = this.#items[0];
        const headCopy = JSON.parse(JSON.stringify(head));
        let outcome;
        try {
          outcome = await this.dispatchMutation(cloudClient, head);
        } catch (err) {
          const classified = this.classifyAndRecordError(err, headCopy);
          if (classified.kind === 'conflict') {
            if (typeof callbacks.onConflict === 'function') {
              callbacks.onConflict(classified.conflict);
            }
            return {
              status: 'conflict',
              flushedCount,
              conflict: classified.conflict,
            };
          }
          if (classified.kind === 'temporary') {
            if (typeof callbacks.onTemporaryError === 'function') {
              callbacks.onTemporaryError(classified.error, headCopy);
            }
            return {
              status: 'deferred',
              flushedCount,
              error: classified.error,
            };
          }
          if (typeof callbacks.onPermanentError === 'function') {
            callbacks.onPermanentError(classified.error, headCopy);
          }
          return {
            status: 'error',
            flushedCount,
            error: classified.error,
          };
        }

        const backupItems = JSON.parse(JSON.stringify(this.#items));
        this.#items.shift();
        if (
          outcome &&
          typeof outcome === 'object' &&
          outcome.deleted !== true &&
          Number.isSafeInteger(outcome.lockVersion)
        ) {
          this.advanceSubsequentBaseVersions(head.sessionId, head.baseVersion, outcome.lockVersion, {
            targetType: head.targetType,
          });
        }
        try {
          this.save();
        } catch (saveErr) {
          this.#items = backupItems;
          throw saveErr;
        }
        this.#lastError = null;
        flushedCount += 1;
        if (typeof callbacks.onApplied === 'function') {
          callbacks.onApplied(outcome, headCopy);
        }
      }

      return {
        status: 'completed',
        flushedCount,
      };
    } finally {
      this.#flushing = false;
    }
  }

  /**
   * 競合解決操作①「最新を取り込む」を実行する（`RULE-CLD-009` / `RULE-FREE-009`）。
   * 競合対象セッション（同一対象区分・同一セッション ID）に属する未送信キュー全件および競合状態を破棄して永続化し、サーバー最新スナップショットを返す。
   * 競合状態が存在しない場合は明示エラーを送出する。
   * @returns {{
   *   targetType: 'session'|'free-session',
   *   sessionId: string,
   *   freeSessionId?: string,
   *   discardedCount: number,
   *   serverVersion: number,
   *   latestSession: object,
   *   latestFreeSession?: object
   * }} 取り込み用解決結果
   */
  resolveConflictByAcceptingServer() {
    if (this.#conflict === null) {
      throw new Error('解決対象の競合状態が存在しません。');
    }
    const targetType = this.#conflict.targetType;
    const targetSessionId = this.#conflict.mutation.sessionId;
    const serverVersion = this.#conflict.serverVersion;
    const latestSession = JSON.parse(JSON.stringify(this.#conflict.latestSession));

    const backupItems = JSON.parse(JSON.stringify(this.#items));
    const remaining = [];
    let discardedCount = 0;
    for (let i = 0; i < this.#items.length; i += 1) {
      if (this.#items[i].sessionId === targetSessionId && this.#items[i].targetType === targetType) {
        discardedCount += 1;
      } else {
        remaining.push(this.#items[i]);
      }
    }

    this.#items = remaining;
    try {
      this.save();
    } catch (saveErr) {
      this.#items = backupItems;
      throw saveErr;
    }

    this.#conflict = null;
    if (
      this.#lastError !== null &&
      this.#lastError.mutation.sessionId === targetSessionId &&
      this.#lastError.targetType === targetType
    ) {
      this.#lastError = null;
    }

    return {
      targetType,
      sessionId: targetSessionId,
      ...(targetType === 'free-session'
        ? {
            freeSessionId: targetSessionId,
            latestFreeSession: JSON.parse(JSON.stringify(latestSession)),
          }
        : {}),
      discardedCount,
      serverVersion,
      latestSession,
    };
  }

  /**
   * 競合解決操作②「自分の変更で上書き」を実行する（`RULE-CLD-009` / `RULE-FREE-009`）。
   * 競合コマンドの `baseVersion` を最新 `serverVersion` へ、`mutationId` を新規採番値へ差し替えて永続化したうえで再送信する。
   * 再度の `409 Conflict` 受信時は最新の競合状態へ更新し、通信断・永久エラー時も状態を握り潰さず保持する。
   * @param {{ mutateSession?: Function, mutateFreeSession?: Function, generateMutationId: Function }} cloudClient `CloudSyncClient` インスタンス
   * @param {{
   *   onApplied?: (outcome: object, mutation: object) => void,
   *   onConflict?: (conflict: object) => void,
   *   onTemporaryError?: (error: object, mutation: object) => void,
   *   onPermanentError?: (error: object, mutation: object) => void
   * }} [callbacks] 各イベント通知コールバック
   * @returns {Promise<{
   *   status: 'applied'|'conflict'|'deferred'|'error',
   *   outcome?: object,
   *   updatedMutation?: object,
   *   conflict?: object,
   *   error?: object
   * }>} 上書き再送信結果
   */
  async resolveConflictByOverwriting(cloudClient, callbacks = {}) {
    if (this.#conflict === null) {
      throw new Error('解決対象の競合状態が存在しません。');
    }
    const targetType = this.#conflict.targetType;
    const requiredMutateFn =
      targetType === 'free-session' ? cloudClient?.mutateFreeSession : cloudClient?.mutateSession;
    if (
      !cloudClient ||
      typeof requiredMutateFn !== 'function' ||
      typeof cloudClient.generateMutationId !== 'function'
    ) {
      throw new Error(
        targetType === 'free-session'
          ? 'resolveConflictByOverwriting には mutateFreeSession および generateMutationId を持つ cloudClient が必要です。'
          : 'resolveConflictByOverwriting には mutateSession および generateMutationId を持つ cloudClient が必要です。'
      );
    }
    if (callbacks === null || typeof callbacks !== 'object' || Array.isArray(callbacks)) {
      throw new Error('callbacks はオブジェクトである必要があります。');
    }
    if (this.#flushing) {
      throw new Error('未送信キューの送信処理が既に実行中です。');
    }

    const conflictSnapshot = this.#conflict;
    const targetIndex = this.#items.findIndex(
      (item) => item.mutationId === conflictSnapshot.mutation.mutationId
    );
    if (targetIndex < 0) {
      throw new Error(
        `競合対象コマンドが未送信キューに存在しません: ${conflictSnapshot.mutation.mutationId}`
      );
    }

    const newMutationId = String(cloudClient.generateMutationId()).trim();
    if (newMutationId.length === 0 || newMutationId === conflictSnapshot.mutation.mutationId) {
      throw new Error('上書き再送信用の新規 mutationId の採番に失敗しました。');
    }
    for (let i = 0; i < this.#items.length; i += 1) {
      if (this.#items[i].mutationId === newMutationId) {
        throw new Error(`採番された新規 mutationId が既存キューと重複しています: ${newMutationId}`);
      }
    }

    const previousBaseVersion = this.#items[targetIndex].baseVersion;
    const backupItems = JSON.parse(JSON.stringify(this.#items));
    const updatedItem = {
      ...this.#items[targetIndex],
      mutationId: newMutationId,
      baseVersion: conflictSnapshot.serverVersion,
    };
    this.#items[targetIndex] = updatedItem;
    try {
      this.save();
    } catch (saveErr) {
      this.#items = backupItems;
      throw saveErr;
    }

    this.#conflict = null;
    this.#lastError = null;
    this.#flushing = true;
    const updatedCopy = JSON.parse(JSON.stringify(updatedItem));

    try {
      let outcome;
      try {
        outcome = await this.dispatchMutation(cloudClient, updatedItem);
      } catch (err) {
        const classified = this.classifyAndRecordError(err, updatedCopy);
        if (classified.kind === 'conflict') {
          if (typeof callbacks.onConflict === 'function') {
            callbacks.onConflict(classified.conflict);
          }
          return {
            status: 'conflict',
            conflict: classified.conflict,
          };
        }
        if (classified.kind === 'temporary') {
          if (typeof callbacks.onTemporaryError === 'function') {
            callbacks.onTemporaryError(classified.error, updatedCopy);
          }
          return {
            status: 'deferred',
            error: classified.error,
          };
        }
        if (typeof callbacks.onPermanentError === 'function') {
          callbacks.onPermanentError(classified.error, updatedCopy);
        }
        return {
          status: 'error',
          error: classified.error,
        };
      }

      const afterSendBackup = JSON.parse(JSON.stringify(this.#items));
      this.#items.splice(targetIndex, 1);
      if (
        outcome &&
        typeof outcome === 'object' &&
        outcome.deleted !== true &&
        Number.isSafeInteger(outcome.lockVersion)
      ) {
        this.advanceSubsequentBaseVersions(
          updatedItem.sessionId,
          Math.max(previousBaseVersion, updatedItem.baseVersion),
          outcome.lockVersion,
          { includeOlder: true, targetType: updatedItem.targetType }
        );
      }
      try {
        this.save();
      } catch (saveErr) {
        this.#items = afterSendBackup;
        throw saveErr;
      }

      if (typeof callbacks.onApplied === 'function') {
        callbacks.onApplied(outcome, updatedCopy);
      }
      return {
        status: 'applied',
        outcome,
        updatedMutation: updatedCopy,
      };
    } finally {
      this.#flushing = false;
    }
  }

  /**
   * 指定対局セッションに属する未送信コマンドおよび該当セッションの競合・エラー状態をすべて破棄して永続化する。
   * `targetType` を指定した場合は対象区分（`'session'` / `'free-session'`）も一致するもののみ破棄する。
   * @param {string} sessionId 破棄対象の対局セッション ID
   * @param {'session'|'free-session'|null} [targetType] 対象区分（省略時は全区分横断）
   * @returns {number} 破棄したコマンド件数
   */
  discardSession(sessionId, targetType = null) {
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('sessionId は非空文字列である必要があります。');
    }
    if (targetType !== null && targetType !== undefined) {
      if (
        typeof targetType !== 'string' ||
        !PENDING_MUTATION_ALLOWED_TARGET_TYPES.has(targetType)
      ) {
        throw new Error(`targetType が未定義です: ${String(targetType)}`);
      }
    }
    const targetId = sessionId.trim();
    const matchesTarget = (itemTargetType) =>
      targetType === null || targetType === undefined || itemTargetType === targetType;
    const backupItems = JSON.parse(JSON.stringify(this.#items));
    const remaining = [];
    let removedCount = 0;
    for (let i = 0; i < this.#items.length; i += 1) {
      if (this.#items[i].sessionId === targetId && matchesTarget(this.#items[i].targetType)) {
        removedCount += 1;
      } else {
        remaining.push(this.#items[i]);
      }
    }
    this.#items = remaining;
    try {
      this.save();
    } catch (saveErr) {
      this.#items = backupItems;
      throw saveErr;
    }
    if (
      this.#conflict !== null &&
      this.#conflict.mutation.sessionId === targetId &&
      matchesTarget(this.#conflict.targetType)
    ) {
      this.#conflict = null;
    }
    if (
      this.#lastError !== null &&
      this.#lastError.mutation.sessionId === targetId &&
      matchesTarget(this.#lastError.targetType)
    ) {
      this.#lastError = null;
    }
    return removedCount;
  }

  /**
   * 指定フリー対局セッションに属する未送信コマンドおよび該当セッションの競合・エラー状態をすべて破棄して永続化する。
   * @param {string} freeSessionId 破棄対象のフリー対局セッション ID
   * @returns {number} 破棄したコマンド件数
   */
  discardFreeSession(freeSessionId) {
    return this.discardSession(freeSessionId, 'free-session');
  }

  /**
   * すべての未送信コマンド・競合状態・エラー状態をクリアし、永続ストアへ反映する。
   * ログアウト・アカウント削除・クラウド全上書き復元時の完全クリアに用いる。
   */
  clear() {
    const backupItems = JSON.parse(JSON.stringify(this.#items));
    this.#items = [];
    try {
      this.save();
    } catch (saveErr) {
      this.#items = backupItems;
      throw saveErr;
    }
    this.#conflict = null;
    this.#lastError = null;
  }
}
