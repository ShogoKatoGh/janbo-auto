import { FreeRuleList, GameFormat, JanboStore, ScoringRuleList } from '../domain/index.js';

/**
 * 雀卓のクラウド認証・アカウント管理・台帳/対局/フレンド/引き継ぎ/対局共有 API 通信およびメタデータ同期を担うクライアントクラスである。
 * Access Token はメモリ上のみで保持し、Refresh Token のみを指定ストレージへ保管する。
 * `file:` プロトコル実行時は外部通信をすべて遮断し、API エラーおよび 401 リフレッシュ失敗時は暗黙補完せず明示エラーを送出する。
 */
export class CloudSyncClient {
  /** @type {string} */
  #apiBaseUrl;
  /** @type {Function|null} */
  #fetchFn;
  /** @type {{ getItem: Function, setItem: Function, removeItem?: Function }|null} */
  #tokenStorage;
  /** @type {string} */
  #refreshTokenKey;
  /** @type {{ protocol?: string, origin?: string }|null} */
  #location;
  /** @type {(() => Promise<{ idToken: string, authorizationCode: string, displayName?: string|null }>)|null} */
  #appleAuthProvider;
  /** @type {string} */
  #deviceName;
  /** @type {(() => string)|null} */
  #uuidGenerator;
  /** @type {string|null} */
  #accessToken;
  /** @type {string|null} */
  #accessTokenExpiresAt;
  /** @type {string|null} */
  #refreshToken;
  /** @type {string|null} */
  #refreshTokenExpiresAt;
  /** @type {{ user: object, authProviders: Array<object> }|null} */
  #accountDetails;
  /** @type {number} */
  #pendingApprovalCount;
  /** @type {Map<string, object>} */
  #guestsMeta;
  /** @type {Map<string, object>} */
  #rulesMeta;
  /** @type {Map<string, object>} */
  #sessionsMeta;
  /** @type {Map<string, object>} */
  #freeRulesMeta;
  /** @type {Map<string, object>} */
  #freeSessionsMeta;
  /** @type {Array<object>} */
  #friends;
  /** @type {Array<object>} */
  #guestClaims;
  /** @type {Promise<object>|null} */
  #refreshPromise;
  /** @type {number} */
  #mutationSeq;
  /** @type {number|null} */
  #lastBootstrapSyncedAt;

  /**
   * 通信設定・トークン保管先・実行ロケーション・Apple 認証プロバイダを受け取りクラウド同期クライアントを生成する。
   * 不正な API ベース URL スキームや非オブジェクトオプションが指定された場合は直ちに例外を送出する。
   * @param {{
   *   apiBaseUrl?: string,
   *   fetch?: Function|null,
   *   tokenStorage?: { getItem: Function, setItem: Function, removeItem?: Function }|null,
   *   refreshTokenKey?: string,
   *   location?: { protocol?: string, origin?: string }|null,
   *   appleAuthProvider?: (() => Promise<{ idToken: string, authorizationCode: string, displayName?: string|null }>)|null,
   *   deviceName?: string,
   *   uuidGenerator?: (() => string)|null
   * }} [options] クライアント初期化オプション
   */
  constructor(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('CloudSyncClient の設定オプションはオブジェクトである必要がある');
    }
    const {
      apiBaseUrl = '',
      fetch: fetchFn = typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
        ? globalThis.fetch.bind(globalThis)
        : null,
      tokenStorage = null,
      refreshTokenKey = 'janbo_auto_cloud_refresh_token_v1',
      location = typeof window !== 'undefined' && window.location ? window.location : null,
      appleAuthProvider = null,
      deviceName = 'Web Browser',
      uuidGenerator = null,
    } = options;

    if (typeof apiBaseUrl !== 'string') {
      throw new Error('apiBaseUrl は文字列である必要がある');
    }
    const trimmedBase = apiBaseUrl.trim().replace(/\/+$/, '');
    if (trimmedBase.length > 0 && !/^https?:\/\/[^/\s]+/i.test(trimmedBase)) {
      throw new Error(`apiBaseUrl の形式が不正である: ${trimmedBase}`);
    }
    if (fetchFn !== null && typeof fetchFn !== 'function') {
      throw new Error('fetch オプションは関数または null である必要がある');
    }
    if (
      tokenStorage !== null &&
      (typeof tokenStorage.getItem !== 'function' || typeof tokenStorage.setItem !== 'function')
    ) {
      throw new Error('tokenStorage は getItem および setItem メソッドを持つ必要がある');
    }
    if (typeof refreshTokenKey !== 'string' || refreshTokenKey.trim().length === 0) {
      throw new Error('refreshTokenKey は非空文字列である必要がある');
    }
    if (appleAuthProvider !== null && typeof appleAuthProvider !== 'function') {
      throw new Error('appleAuthProvider は関数または null である必要がある');
    }
    if (typeof deviceName !== 'string' || deviceName.trim().length === 0) {
      throw new Error('deviceName は非空文字列である必要がある');
    }
    if (uuidGenerator !== null && typeof uuidGenerator !== 'function') {
      throw new Error('uuidGenerator は関数または null である必要がある');
    }

    this.#apiBaseUrl = trimmedBase;
    this.#fetchFn = fetchFn;
    this.#tokenStorage = tokenStorage;
    this.#refreshTokenKey = refreshTokenKey.trim();
    this.#location = location;
    this.#appleAuthProvider = appleAuthProvider;
    this.#deviceName = deviceName.trim();
    this.#uuidGenerator = uuidGenerator;
    this.#accessToken = null;
    this.#accessTokenExpiresAt = null;
    this.#refreshToken = null;
    this.#refreshTokenExpiresAt = null;
    this.#accountDetails = null;
    this.#pendingApprovalCount = 0;
    this.#guestsMeta = new Map();
    this.#rulesMeta = new Map();
    this.#sessionsMeta = new Map();
    this.#freeRulesMeta = new Map();
    this.#freeSessionsMeta = new Map();
    this.#friends = [];
    this.#guestClaims = [];
    this.#refreshPromise = null;
    this.#mutationSeq = 1;
    this.#lastBootstrapSyncedAt = null;

    // file: 環境では起動時にリフレッシュトークンを読み出さず完全オフライン状態を維持する
    if (!this.isFileProtocol() && this.#tokenStorage) {
      const stored = this.#tokenStorage.getItem(this.#refreshTokenKey);
      if (typeof stored === 'string' && stored.trim().length > 0) {
        this.#refreshToken = stored.trim();
      }
    }
  }

  /**
   * 現在の実行環境が `file:` プロトコル（単一HTML直接実行）であるかを判定する。
   * `RULE-CLD-001` のオフライン専用モード判定に用いる。
   * @returns {boolean} `file:` プロトコル実行時であれば `true`
   */
  isFileProtocol() {
    return this.#location?.protocol === 'file:';
  }

  /**
   * クラウド通信が許可された実行環境（`file:` 以外）であるかを返す。
   * @returns {boolean} クラウド機能を利用可能であれば `true`
   */
  isCloudAvailable() {
    return !this.isFileProtocol();
  }

  /**
   * クラウド通信実行前に `file:` 環境の遮断と `fetch` 関数の存在を検証する。
   * `file:` 環境または通信関数不在時は暗黙フォールバックせず直ちに例外を送出する。
   */
  assertCloudAvailable() {
    if (this.isFileProtocol()) {
      throw new Error(
        'file: 環境ではオフライン専用モードのためクラウド同期・アカウント認証は利用できません。'
      );
    }
    if (typeof this.#fetchFn !== 'function') {
      throw new Error('クラウド通信用の fetch API が利用できません。');
    }
  }

  /**
   * アカウント情報を保持し、メモリ上の Access Token または保管済み Refresh Token によりログイン継続状態であるかを返す。
   * `401` 失効時は `clearSession()` でアカウント情報・トークン双方を破棄するため `false` となり、一時的な通信障害で Access Token のみ失効した場合はログイン継続状態（`true`）を維持する。
   * @returns {boolean} ログイン継続状態であれば `true`
   */
  isAuthenticated() {
    return (
      this.#accountDetails !== null &&
      (this.#accessToken !== null || this.hasStoredRefreshToken())
    );
  }

  /**
   * ストレージまたはメモリに Refresh Token が保管されているかを返す。
   * `file:` 環境では常に `false` を返す。
   * @returns {boolean} Refresh Token を保持していれば `true`
   */
  hasStoredRefreshToken() {
    if (this.isFileProtocol()) {
      return false;
    }
    return this.#refreshToken !== null && this.#refreshToken.length > 0;
  }

  /**
   * メモリ保持中の Access Token を返す。未ログイン時は `null` を返す。
   * @returns {string|null} Access Token
   */
  accessToken() {
    return this.#accessToken;
  }

  /**
   * 現在保持中の Refresh Token を返す。未保持時は `null` を返す。
   * @returns {string|null} Refresh Token
   */
  refreshToken() {
    return this.#refreshToken;
  }

  /**
   * 現在ログイン中アカウントの詳細（プロフィールと連携認証手段一覧）を返す。
   * @returns {{ user: object, authProviders: Array<object> }|null} アカウント詳細
   */
  accountDetails() {
    if (this.#accountDetails === null) {
      return null;
    }
    return {
      user: { ...this.#accountDetails.user },
      authProviders: this.#accountDetails.authProviders.map((provider) => ({ ...provider })),
    };
  }

  /**
   * 現在ログイン中ユーザーのプロフィール情報を返す。未ログイン時は `null` を返す。
   * @returns {object|null} ユーザープロフィール
   */
  currentUser() {
    return this.#accountDetails ? { ...this.#accountDetails.user } : null;
  }

  /**
   * 現在ログイン中ユーザーの連携済み認証手段一覧を返す。
   * @returns {Array<object>} 連携認証手段一覧
   */
  authProviders() {
    return this.#accountDetails
      ? this.#accountDetails.authProviders.map((provider) => ({ ...provider }))
      : [];
  }

  /**
   * 最新の `getBootstrap()` 完了時刻（`Date.now()` エポックミリ秒）を返す。未取得またはセッション破棄後は `null` を返す。
   * @returns {number|null} 最終 bootstrap 同期時刻（エポックミリ秒）または `null`
   */
  lastBootstrapSyncedAt() {
    return this.#lastBootstrapSyncedAt;
  }

  /**
   * 自己宛てフレンド申請および過去ゲスト引き継ぎの承認待ち合算件数を返す。
   * 未ログイン時は常に `0` を返す。
   * @returns {number} 承認待ち件数（0以上の整数）
   */
  pendingApprovalCount() {
    return this.isAuthenticated() ? this.#pendingApprovalCount : 0;
  }

  /**
   * Sign in with Apple の認証プロバイダが注入されているかを返す。
   * @returns {boolean} 利用可能であれば `true`
   */
  hasAppleAuthProvider() {
    return typeof this.#appleAuthProvider === 'function';
  }

  /**
   * 冪等更新用の `mutationId` を採番して返す。
   * 注入済みの `uuidGenerator`、標準の `crypto.randomUUID`、または決定論的な連番識別子を用いる。
   * @returns {string} 採番された `mutationId`
   */
  generateMutationId() {
    if (this.#uuidGenerator) {
      const generated = String(this.#uuidGenerator()).trim();
      if (generated.length === 0) {
        throw new Error('uuidGenerator が空の mutationId を返した');
      }
      return generated;
    }
    if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    const id = `mut_${Date.now()}_${this.#mutationSeq}`;
    this.#mutationSeq += 1;
    return id;
  }

  /**
   * Refresh Token のみをストレージへ永続化し、Access Token は一切ストレージへ保存しない。
   * @param {string|null} token 保存する Refresh Token または消去時の `null`
   */
  persistRefreshToken(token) {
    this.#refreshToken = token;
    if (!this.#tokenStorage) {
      return;
    }
    if (token === null) {
      if (typeof this.#tokenStorage.removeItem === 'function') {
        this.#tokenStorage.removeItem(this.#refreshTokenKey);
      } else {
        this.#tokenStorage.setItem(this.#refreshTokenKey, '');
      }
      return;
    }
    this.#tokenStorage.setItem(this.#refreshTokenKey, token);
  }

  /**
   * ログインまたはリフレッシュ応答から Access Token（メモリのみ）・Refresh Token（ストレージ保管）・基本プロフィールを反映する。
   * @param {object} tokenOutcome 認証トークン応答
   */
  applyTokenOutcome(tokenOutcome) {
    if (
      !tokenOutcome ||
      typeof tokenOutcome !== 'object' ||
      typeof tokenOutcome.accessToken !== 'string' ||
      tokenOutcome.accessToken.trim().length === 0 ||
      typeof tokenOutcome.refreshToken !== 'string' ||
      tokenOutcome.refreshToken.trim().length === 0 ||
      !tokenOutcome.user ||
      typeof tokenOutcome.user !== 'object'
    ) {
      throw new Error('認証応答のトークンまたはユーザー情報が欠落しています。');
    }
    this.#accessToken = tokenOutcome.accessToken;
    this.#accessTokenExpiresAt =
      typeof tokenOutcome.accessTokenExpiresAt === 'string'
        ? tokenOutcome.accessTokenExpiresAt
        : null;
    this.persistRefreshToken(tokenOutcome.refreshToken);
    this.#refreshTokenExpiresAt =
      typeof tokenOutcome.refreshTokenExpiresAt === 'string'
        ? tokenOutcome.refreshTokenExpiresAt
        : null;

    const prevProviders = this.#accountDetails ? this.#accountDetails.authProviders : [];
    const prevUser = this.#accountDetails ? this.#accountDetails.user : null;
    this.#accountDetails = {
      user: {
        ...(prevUser ?? {}),
        ...tokenOutcome.user,
      },
      authProviders: prevProviders,
    };
  }

  /**
   * メモリ上の認証トークン・アカウント情報・承認待ち件数・全クラウドメタデータおよびストレージ上の Refresh Token を即時破棄する。
   */
  clearSession() {
    this.#accessToken = null;
    this.#accessTokenExpiresAt = null;
    this.#refreshTokenExpiresAt = null;
    this.#accountDetails = null;
    this.#pendingApprovalCount = 0;
    this.#guestsMeta.clear();
    this.#rulesMeta.clear();
    this.#sessionsMeta.clear();
    this.#freeRulesMeta.clear();
    this.#freeSessionsMeta.clear();
    this.#friends = [];
    this.#guestClaims = [];
    this.#lastBootstrapSyncedAt = null;
    this.persistRefreshToken(null);
  }

  /**
   * エンドポイントパスを API ベース URL と結合してリクエスト先 URL を構築する。
   * @param {string} pathname `/api/v1/...` 形式のパス
   * @returns {string} リクエスト URL
   */
  buildUrl(pathname) {
    if (typeof pathname !== 'string' || !pathname.startsWith('/')) {
      throw new Error(`API パスが不正である: ${String(pathname)}`);
    }
    return `${this.#apiBaseUrl}${pathname}`;
  }

  /**
   * HTTP レスポンスの本文を JSON として厳格パースし、非 2xx 応答時は統一エラー契約に従って例外を送出する。
   * @param {Response} response fetch 応答オブジェクト
   * @returns {Promise<any>} パース済み JSON
   */
  async parseJsonResponse(response) {
    const rawText = await response.text();
    let parsed = null;
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw this.createApiError(
          response.status,
          'INVALID_RESPONSE_JSON',
          `サーバー応答の JSON 形式が不正です（HTTP ${response.status}）。`,
          null
        );
      }
    }

    if (!response.ok) {
      const apiErr = parsed && typeof parsed === 'object' && parsed.error && typeof parsed.error === 'object'
        ? parsed.error
        : null;
      const code =
        apiErr && typeof apiErr.code === 'string' && apiErr.code.trim().length > 0
          ? apiErr.code.trim()
          : `HTTP_${response.status}`;
      const message =
        apiErr && typeof apiErr.message === 'string' && apiErr.message.trim().length > 0
          ? apiErr.message.trim()
          : `クラウドサーバーとの通信に失敗しました（HTTP ${response.status}）。`;
      const details = apiErr && 'details' in apiErr ? apiErr.details : null;
      throw this.createApiError(response.status, code, message, details);
    }

    if (parsed === null || typeof parsed !== 'object') {
      throw this.createApiError(
        response.status,
        'EMPTY_RESPONSE',
        'サーバーから有効な応答データを受け取れませんでした。',
        null
      );
    }
    return parsed;
  }

  /**
   * HTTP ステータス・エラーコード・詳細を付与した Error オブジェクトを生成する。
   * @param {number} status HTTP ステータスコード
   * @param {string} code エラーコード
   * @param {string} message 利用者向けエラーメッセージ
   * @param {unknown} details 任意詳細（409 最新プロフィール等）
   * @returns {Error & { status: number, code: string, details: unknown }} 構造化 API エラー
   */
  createApiError(status, code, message, details) {
    const err = new Error(message);
    err.status = status;
    err.code = code;
    err.details = details ?? null;
    return err;
  }

  /**
   * 共通 JSON HTTP リクエストを実行する。
   * 認証必須リクエスト（`requiresAuth: true`）または任意認証リクエスト（`optionalAuth: true` かつ Access Token 保有時）で `401 Unauthorized` を受け取った場合は、
   * Refresh Token による1回限りのリフレッシュ後に元のリクエストを再試行する。
   * @param {{
   *   method: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE',
   *   pathname: string,
   *   body?: unknown,
   *   bodyFactory?: (() => unknown)|null,
   *   requiresAuth?: boolean,
   *   optionalAuth?: boolean,
   *   retriedAfterRefresh?: boolean
   * }} params リクエスト仕様
   * @returns {Promise<any>} 応答 JSON
   */
  async requestJson(params) {
    this.assertCloudAvailable();
    const {
      method,
      pathname,
      body,
      bodyFactory = null,
      requiresAuth = false,
      optionalAuth = false,
      retriedAfterRefresh = false,
    } = params;

    if (requiresAuth && this.#accessToken === null) {
      if (!retriedAfterRefresh && this.hasStoredRefreshToken()) {
        await this.refreshSession();
        return this.requestJson({
          method,
          pathname,
          body,
          bodyFactory,
          requiresAuth,
          optionalAuth,
          retriedAfterRefresh: true,
        });
      }
      throw this.createApiError(
        401,
        'UNAUTHORIZED',
        'ログインが必要です。アカウントタブからログインしてください。',
        null
      );
    }

    if (
      !requiresAuth &&
      optionalAuth &&
      this.#accessToken === null &&
      !retriedAfterRefresh &&
      this.hasStoredRefreshToken() &&
      this.#accountDetails !== null
    ) {
      await this.refreshSession();
      return this.requestJson({
        method,
        pathname,
        body,
        bodyFactory,
        requiresAuth,
        optionalAuth,
        retriedAfterRefresh: true,
      });
    }

    const headers = {
      Accept: 'application/json',
    };
    const shouldAttachAuth = (requiresAuth || optionalAuth) && this.#accessToken !== null;
    if (shouldAttachAuth) {
      headers.Authorization = `Bearer ${this.#accessToken}`;
    }

    const resolvedBody = typeof bodyFactory === 'function' ? bodyFactory() : body;
    /** @type {RequestInit} */
    const init = {
      method,
      headers,
    };
    if (resolvedBody !== undefined) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      init.body = JSON.stringify(resolvedBody);
    }

    let response;
    try {
      response = await this.#fetchFn(this.buildUrl(pathname), init);
    } catch (netErr) {
      const reason = netErr instanceof Error ? netErr.message : String(netErr);
      throw this.createApiError(
        0,
        'NETWORK_ERROR',
        `クラウドサーバーへ接続できませんでした: ${reason}`,
        null
      );
    }

    if (response.status === 401 && shouldAttachAuth && !retriedAfterRefresh) {
      if (!this.hasStoredRefreshToken()) {
        this.clearSession();
        return this.parseJsonResponse(response);
      }
      await this.refreshSession();
      return this.requestJson({
        method,
        pathname,
        body,
        bodyFactory,
        requiresAuth,
        optionalAuth,
        retriedAfterRefresh: true,
      });
    }

    return this.parseJsonResponse(response);
  }

  /**
   * クラウドサーバーの死活監視（`GET /api/v1/health`）を実行する。
   * @returns {Promise<object>} ヘルスチェック応答
   */
  async healthCheck() {
    return this.requestJson({
      method: 'GET',
      pathname: '/api/v1/health',
      requiresAuth: false,
    });
  }

  /**
   * 6桁メールワンタイムコード（OTP）の発行と送信（`POST /api/v1/auth/otp/request`）を実行する。
   * @param {string} email 送信先メールアドレス
   * @returns {Promise<{ challengeId: string, expiresAt: string }>} チャレンジ情報
   */
  async requestOtp(email) {
    this.assertCloudAvailable();
    const trimmedEmail = typeof email === 'string' ? email.trim() : '';
    if (trimmedEmail.length === 0) {
      throw new Error('メールアドレスを入力してください。');
    }
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/auth/otp/request',
      body: { email: trimmedEmail },
      requiresAuth: false,
    });
    if (typeof result.challengeId !== 'string' || typeof result.expiresAt !== 'string') {
      throw new Error('OTP 発行応答に必須項目が不足しています。');
    }
    return {
      challengeId: result.challengeId,
      expiresAt: result.expiresAt,
    };
  }

  /**
   * 6桁メールワンタイムコード（OTP）を検証し、ログインまたはログイン中アカウントへの明示的追加連携（`POST /api/v1/auth/otp/verify`）を実行する。
   * @param {{
   *   challengeId: string,
   *   code: string,
   *   displayName?: string|null,
   *   linkToCurrentUser?: boolean
   * }} params OTP 検証パラメータ
   * @returns {Promise<object>} ログイン結果または追加連携結果
   */
  async verifyOtp(params) {
    this.assertCloudAvailable();
    if (!params || typeof params !== 'object') {
      throw new Error('OTP 検証パラメータが必須である');
    }
    const challengeId = typeof params.challengeId === 'string' ? params.challengeId.trim() : '';
    const code = typeof params.code === 'string' ? params.code.trim() : '';
    const linkToCurrentUser = Boolean(params.linkToCurrentUser);
    if (challengeId.length === 0) {
      throw new Error('認証チャレンジIDが未設定です。先に認証コードを送信してください。');
    }
    if (!/^\d{6}$/.test(code)) {
      throw new Error('認証コードは6桁の半角数字で入力してください。');
    }

    const payload = {
      challengeId,
      code,
    };
    if (!linkToCurrentUser) {
      payload.deviceName = this.#deviceName;
      if (typeof params.displayName === 'string' && params.displayName.trim().length > 0) {
        payload.displayName = params.displayName.trim();
      }
    }

    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/auth/otp/verify',
      body: payload,
      requiresAuth: linkToCurrentUser,
    });

    if (linkToCurrentUser) {
      if (result.linked !== true || result.provider !== 'EMAIL_OTP') {
        throw new Error('メールアドレス追加連携の応答形式が不正です。');
      }
      return result;
    }

    this.applyTokenOutcome(result);
    return result;
  }

  /**
   * 注入された `appleAuthProvider` から Sign in with Apple の資格情報（`idToken`・`authorizationCode`）を取得する。
   * プロバイダ未設定環境では暗黙補完せず明示エラーを送出する。
   * @returns {Promise<{ idToken: string, authorizationCode: string, displayName: string|null }>} Apple 資格情報
   */
  async obtainAppleCredentials() {
    this.assertCloudAvailable();
    if (typeof this.#appleAuthProvider !== 'function') {
      throw new Error('Sign in with Apple はこの環境では利用できません（認証プロバイダ未設定）。');
    }
    const credentials = await this.#appleAuthProvider();
    if (
      !credentials ||
      typeof credentials !== 'object' ||
      typeof credentials.idToken !== 'string' ||
      credentials.idToken.trim().length === 0 ||
      typeof credentials.authorizationCode !== 'string' ||
      credentials.authorizationCode.trim().length === 0
    ) {
      throw new Error('Sign in with Apple から有効な認証トークンを取得できませんでした。');
    }
    const displayName =
      typeof credentials.displayName === 'string' && credentials.displayName.trim().length > 0
        ? credentials.displayName.trim()
        : null;
    return {
      idToken: credentials.idToken.trim(),
      authorizationCode: credentials.authorizationCode.trim(),
      displayName,
    };
  }

  /**
   * Sign in with Apple の認証（`POST /api/v1/auth/apple`）を実行し、ログインまたはログイン中アカウントへの明示的追加連携を行う。
   * @param {{
   *   idToken: string,
   *   authorizationCode: string,
   *   displayName?: string|null,
   *   linkToCurrentUser?: boolean
   * }} params Apple 認証パラメータ
   * @returns {Promise<object>} ログイン結果または追加連携結果
   */
  async authenticateWithApple(params) {
    this.assertCloudAvailable();
    if (!params || typeof params !== 'object') {
      throw new Error('Sign in with Apple 認証パラメータが必須である');
    }
    const idToken = typeof params.idToken === 'string' ? params.idToken.trim() : '';
    const authorizationCode =
      typeof params.authorizationCode === 'string' ? params.authorizationCode.trim() : '';
    const linkToCurrentUser = Boolean(params.linkToCurrentUser);
    if (idToken.length === 0 || authorizationCode.length === 0) {
      throw new Error('Sign in with Apple の idToken および authorizationCode は必須です。');
    }

    const payload = {
      idToken,
      authorizationCode,
    };
    if (!linkToCurrentUser) {
      payload.deviceName = this.#deviceName;
      if (typeof params.displayName === 'string' && params.displayName.trim().length > 0) {
        payload.displayName = params.displayName.trim();
      }
    }

    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/auth/apple',
      body: payload,
      requiresAuth: linkToCurrentUser,
    });

    if (linkToCurrentUser) {
      if (result.linked !== true || result.provider !== 'APPLE') {
        throw new Error('Sign in with Apple 追加連携の応答形式が不正です。');
      }
      return result;
    }

    this.applyTokenOutcome(result);
    return result;
  }

  /**
   * Refresh Token ローテーション（`POST /api/v1/auth/refresh`）を実行し、新しい Access Token と Refresh Token ペアへ更新する。
   * 同時実行時は進行中のリフレッシュ Promise を共有し、失効や再利用検知エラー時はローカルセッションを即時破棄して例外を送出する。
   * @returns {Promise<object>} 更新後のトークン応答
   */
  async refreshSession() {
    this.assertCloudAvailable();
    if (this.#refreshPromise !== null) {
      return this.#refreshPromise;
    }
    const currentRefreshToken = this.#refreshToken;
    if (currentRefreshToken === null || currentRefreshToken.length === 0) {
      this.clearSession();
      throw this.createApiError(
        401,
        'NO_REFRESH_TOKEN',
        'リフレッシュトークンが存在しません。再度ログインしてください。',
        null
      );
    }

    const runRefresh = async () => {
      try {
        const result = await this.requestJson({
          method: 'POST',
          pathname: '/api/v1/auth/refresh',
          body: {
            refreshToken: currentRefreshToken,
            deviceName: this.#deviceName,
          },
          requiresAuth: false,
        });
        this.applyTokenOutcome(result);
        return result;
      } catch (err) {
        if (err && err.status === 401) {
          this.clearSession();
        } else {
          // 通信断や 5xx 一時障害時は期限切れメモリ Access Token のみ無効化し、ストレージの Refresh Token は保持する
          this.#accessToken = null;
          this.#accessTokenExpiresAt = null;
        }
        throw err;
      } finally {
        this.#refreshPromise = null;
      }
    };

    this.#refreshPromise = runRefresh();
    return this.#refreshPromise;
  }

  /**
   * 現在の端末セッションをサーバー側で失効（`POST /api/v1/auth/logout`）し、ローカル保持トークンとアカウント情報を破棄する。
   * 401 発生時は1回リフレッシュ試行後、更新後の最新 Refresh Token でログアウトを再送する。
   * @returns {Promise<{ loggedOut: true }>} ログアウト完了結果
   */
  async logout() {
    this.assertCloudAvailable();
    if (!this.hasStoredRefreshToken()) {
      throw new Error('ログアウト対象のリフレッシュトークンが存在しません。');
    }
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/auth/logout',
      bodyFactory: () => ({ refreshToken: this.#refreshToken }),
      requiresAuth: true,
    });
    if (result.loggedOut !== true) {
      throw new Error('ログアウト応答が不正です。');
    }
    this.clearSession();
    return { loggedOut: true };
  }

  /**
   * ログイン本人のアカウント詳細（`GET /api/v1/account`）を取得し内部状態へ反映する。
   * @returns {Promise<{ user: object, authProviders: Array<object> }>} アカウント詳細
   */
  async getAccount() {
    const result = await this.requestJson({
      method: 'GET',
      pathname: '/api/v1/account',
      requiresAuth: true,
    });
    if (!result.user || typeof result.user !== 'object' || !Array.isArray(result.authProviders)) {
      throw new Error('アカウント詳細応答の形式が不正です。');
    }
    this.#accountDetails = {
      user: { ...result.user },
      authProviders: result.authProviders.map((provider) => ({ ...provider })),
    };
    return this.accountDetails();
  }

  /**
   * 楽観ロック（`baseVersion`）付きで表示名を更新（`PATCH /api/v1/account`）する。
   * `409 Conflict` 応答に最新プロフィールが同梱されている場合は内部プロフィールを最新状態へ同期したうえで明示エラーを送出する。
   * @param {string} displayName 更新後の表示名（1〜16文字）
   * @param {number} baseVersion クライアント保持の `lockVersion`
   * @returns {Promise<{ user: object }>} 更新後プロフィール
   */
  async updateDisplayName(displayName, baseVersion) {
    this.assertCloudAvailable();
    const trimmedName = typeof displayName === 'string' ? displayName.trim() : '';
    if (trimmedName.length === 0 || trimmedName.length > 16) {
      throw new Error('表示名は1文字以上16文字以下で入力してください。');
    }
    if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
      throw new Error('表示名更新の楽観ロックバージョンが不正です。');
    }

    try {
      const result = await this.requestJson({
        method: 'PATCH',
        pathname: '/api/v1/account',
        body: {
          displayName: trimmedName,
          baseVersion,
        },
        requiresAuth: true,
      });
      if (!result.user || typeof result.user !== 'object') {
        throw new Error('表示名更新応答の形式が不正です。');
      }
      if (this.#accountDetails) {
        this.#accountDetails = {
          user: { ...this.#accountDetails.user, ...result.user },
          authProviders: this.#accountDetails.authProviders,
        };
      }
      return { user: { ...result.user } };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.user) {
        if (this.#accountDetails) {
          this.#accountDetails = {
            user: { ...this.#accountDetails.user, ...err.details.user },
            authProviders: this.#accountDetails.authProviders,
          };
        }
      }
      throw err;
    }
  }

  /**
   * 4段階アカウント削除（`DELETE /api/v1/account`）を実行し、確定後にローカル認証・同期状態を即時破棄する。
   * Apple 失効失敗（503）やバージョン競合（409）時は状態を握り潰さず例外を送出する。
   * @param {number|null} [baseVersion] クライアント保持の `lockVersion`
   * @returns {Promise<{ deleted: true, deletedAt: string }>} 削除完了結果
   */
  async deleteAccount(baseVersion = null) {
    this.assertCloudAvailable();
    if (baseVersion !== null && (!Number.isSafeInteger(baseVersion) || baseVersion < 1)) {
      throw new Error('アカウント削除の楽観ロックバージョンが不正です。');
    }
    const body = baseVersion !== null ? { baseVersion } : undefined;
    try {
      const result = await this.requestJson({
        method: 'DELETE',
        pathname: '/api/v1/account',
        body,
        requiresAuth: true,
      });
      if (result.deleted !== true || typeof result.deletedAt !== 'string') {
        throw new Error('アカウント削除応答の形式が不正です。');
      }
      this.clearSession();
      return {
        deleted: true,
        deletedAt: result.deletedAt,
      };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.user) {
        if (this.#accountDetails) {
          this.#accountDetails = {
            user: { ...this.#accountDetails.user, ...err.details.user },
            authProviders: this.#accountDetails.authProviders,
          };
        }
      }
      throw err;
    }
  }

  /**
   * 初回ローカルデータ一式（セット関連およびフリー計算ルール・フリー対局を含む）を `POST /api/v1/sync/initial-upload` へ冪等アップロードする。
   * @param {import('../domain/JanboStore.js').JanboStore} store 送信元ローカルストア
   * @param {{ mutationId?: string }} [options] アップロードオプション
   * @returns {Promise<{
   *   mutationId: string,
   *   uploaded: {
   *     guestCount: number,
   *     ruleCount: number,
   *     sessionCount: number,
   *     halfGameCount: number,
   *     freeRuleCount?: number,
   *     freeSessionCount?: number,
   *     freeGameCount?: number
   *   }
   * }>} アップロード結果
   */
  async initialUpload(store, options = {}) {
    this.assertCloudAvailable();
    const mutationId =
      typeof options.mutationId === 'string' && options.mutationId.trim().length > 0
        ? options.mutationId.trim()
        : this.generateMutationId();
    const payload = this.buildInitialUploadPayload(store, mutationId);
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/sync/initial-upload',
      body: payload,
      requiresAuth: true,
    });
    if (
      typeof result.mutationId !== 'string' ||
      !result.uploaded ||
      typeof result.uploaded !== 'object'
    ) {
      throw new Error('初回アップロード応答の形式が不正です。');
    }
    return result;
  }

  /**
   * ログイン本人のクラウドデータ一式（`GET /api/v1/sync/bootstrap`）を取得し、アカウント詳細および承認待ち件数を最新化する。
   * @returns {Promise<object>} bootstrap 応答全体
   */
  async getBootstrap() {
    const result = await this.requestJson({
      method: 'GET',
      pathname: '/api/v1/sync/bootstrap',
      requiresAuth: true,
    });
    if (
      !result.account ||
      typeof result.account !== 'object' ||
      !result.account.user ||
      !Array.isArray(result.account.authProviders) ||
      !Array.isArray(result.guests) ||
      !Array.isArray(result.rules) ||
      !Array.isArray(result.sessions) ||
      (result.freeRules !== undefined && !Array.isArray(result.freeRules)) ||
      (result.freeSessions !== undefined && !Array.isArray(result.freeSessions)) ||
      !Array.isArray(result.friends) ||
      !Array.isArray(result.guestClaims) ||
      !Number.isSafeInteger(result.pendingApprovalCount) ||
      result.pendingApprovalCount < 0
    ) {
      throw new Error('クラウド初期取得（bootstrap）応答の形式が不正です。');
    }
    this.#accountDetails = {
      user: { ...result.account.user },
      authProviders: result.account.authProviders.map((provider) => ({ ...provider })),
    };
    this.applyBootstrapMetadata(result);
    this.#lastBootstrapSyncedAt = Date.now();
    return result;
  }

  /**
   * 保管済みの Refresh Token が存在する場合にセッション復元（refresh → bootstrap）を実行する。
   * `file:` 環境または Refresh Token 未保管時は外部通信を行わず即時返却する。
   * @returns {Promise<{ restored: boolean, reason?: 'file-protocol'|'no-token', bootstrap?: object }>} 復元結果
   */
  async restoreSession() {
    if (this.isFileProtocol()) {
      return { restored: false, reason: 'file-protocol' };
    }
    if (!this.hasStoredRefreshToken()) {
      return { restored: false, reason: 'no-token' };
    }
    await this.refreshSession();
    const bootstrap = await this.getBootstrap();
    return { restored: true, bootstrap };
  }

  /**
   * 端末内のローカルストアに初回ログイン統合確認が必要な既存データ（プレイヤー・セット対局・フリー対局・初期プリセット以外のルール変更）が存在するかを判定する。
   * 初期状態（プレイヤー0人・セット対局0件・フリー対局0件・セットプリセット8種およびフリープリセット2種そのまま）のときのみ `false` を返す（`RULE-CLD-003`）。
   * @param {import('../domain/JanboStore.js').JanboStore} store 判定対象のローカルストア
   * @returns {boolean} 既存ローカルデータが存在すれば `true`
   */
  hasLocalUserData(store) {
    if (
      !store ||
      typeof store.players !== 'function' ||
      typeof store.rules !== 'function' ||
      typeof store.sessions !== 'function' ||
      typeof store.freeRules !== 'function' ||
      typeof store.freeSessions !== 'function'
    ) {
      throw new Error('ローカルデータ判定対象の JanboStore が不正である');
    }
    if (
      store.players().count() > 0 ||
      store.sessions().count() > 0 ||
      store.freeSessions().count() > 0
    ) {
      return true;
    }
    const defaultRules = new ScoringRuleList();
    defaultRules.loadPresets();
    const currentRuleRecords = store.rules().toRecords();
    const defaultRuleRecords = defaultRules.toRecords();
    if (
      currentRuleRecords.length !== defaultRuleRecords.length ||
      JSON.stringify(currentRuleRecords) !== JSON.stringify(defaultRuleRecords)
    ) {
      return true;
    }
    const defaultFreeRules = new FreeRuleList();
    defaultFreeRules.loadPresets();
    const currentFreeRuleRecords = store.freeRules().toRecords();
    const defaultFreeRuleRecords = defaultFreeRules.toRecords();
    if (currentFreeRuleRecords.length !== defaultFreeRuleRecords.length) {
      return true;
    }
    return JSON.stringify(currentFreeRuleRecords) !== JSON.stringify(defaultFreeRuleRecords);
  }

  /**
   * 初回ログイン統合確認モーダル等で使用する端末内ローカルストアのデータ件数サマリーを返す（`RULE-CLD-003`）。
   * セット対局件数・フリー対局件数および合算対局件数を含める。
   * @param {import('../domain/JanboStore.js').JanboStore} store 集計対象のローカルストア
   * @returns {{
   *   playerCount: number,
   *   ruleCount: number,
   *   sessionCount: number,
   *   freeRuleCount: number,
   *   freeSessionCount: number,
   *   totalSessionCount: number
   * }} ローカル件数サマリー
   */
  summarizeLocalData(store) {
    if (
      !store ||
      typeof store.players !== 'function' ||
      typeof store.rules !== 'function' ||
      typeof store.sessions !== 'function' ||
      typeof store.freeRules !== 'function' ||
      typeof store.freeSessions !== 'function'
    ) {
      throw new Error('ローカル件数サマリー対象の JanboStore が不正である');
    }
    const sessionCount = store.sessions().count();
    const freeSessionCount = store.freeSessions().count();
    return {
      playerCount: store.players().count(),
      ruleCount: store.rules().count(),
      sessionCount,
      freeRuleCount: store.freeRules().count(),
      freeSessionCount,
      totalSessionCount: sessionCount + freeSessionCount,
    };
  }

  /**
   * `GET /api/v1/sync/bootstrap` 応答からクラウド側データ件数サマリー（セット対局・フリー対局・合算対局件数を含む）を返す（`RULE-CLD-003`）。
   * @param {object} bootstrap `getBootstrap()` 応答オブジェクト
   * @returns {{
   *   guestCount: number,
   *   ruleCount: number,
   *   sessionCount: number,
   *   freeRuleCount: number,
   *   freeSessionCount: number,
   *   totalSessionCount: number
   * }} クラウド件数サマリー
   */
  summarizeBootstrapData(bootstrap) {
    if (
      !bootstrap ||
      typeof bootstrap !== 'object' ||
      !Array.isArray(bootstrap.guests) ||
      !Array.isArray(bootstrap.rules) ||
      !Array.isArray(bootstrap.sessions) ||
      (bootstrap.freeRules !== undefined && !Array.isArray(bootstrap.freeRules)) ||
      (bootstrap.freeSessions !== undefined && !Array.isArray(bootstrap.freeSessions))
    ) {
      throw new Error('クラウド件数サマリー対象の bootstrap データが不正である');
    }
    const activeSessions = bootstrap.sessions.filter((s) => s && s.sessionStatus !== 'DELETED');
    const freeRules = bootstrap.freeRules ?? [];
    const freeSessions = (bootstrap.freeSessions ?? []).filter(
      (fs) => fs && fs.sessionStatus !== 'DELETED'
    );
    return {
      guestCount: bootstrap.guests.length,
      ruleCount: bootstrap.rules.length,
      sessionCount: activeSessions.length,
      freeRuleCount: freeRules.length,
      freeSessionCount: freeSessions.length,
      totalSessionCount: activeSessions.length + freeSessions.length,
    };
  }

  /**
   * ローカルの `JanboStore` 一式（セット関連およびフリー計算ルール・フリー対局）を `POST /api/v1/sync/initial-upload`（`InitialUploadPayload`）契約のリクエスト JSON へ変換する。
   * @param {import('../domain/JanboStore.js').JanboStore} store 変換元ローカルストア
   * @param {string} [mutationId] 冪等更新識別子（省略時は自動採番）
   * @returns {object} `InitialUploadPayload` 互換オブジェクト
   */
  buildInitialUploadPayload(store, mutationId) {
    if (
      !store ||
      typeof store.players !== 'function' ||
      typeof store.rules !== 'function' ||
      typeof store.sessions !== 'function' ||
      typeof store.freeRules !== 'function' ||
      typeof store.freeSessions !== 'function'
    ) {
      throw new Error('アップロード変換対象の JanboStore が不正である');
    }
    const resolvedMutationId =
      typeof mutationId === 'string' && mutationId.trim().length > 0
        ? mutationId.trim()
        : this.generateMutationId();

    const players = [...store.players()].map((player) => ({
      id: player.id(),
      name: player.name(),
    }));
    const rules = store.rules().toRecords();
    const sessions = [];

    for (const session of store.sessions()) {
      const bundle = session.toStoreRecords();
      const sRec = bundle.sessionRecord;
      const sortedParticipants = [...bundle.participantRecords].sort(
        (a, b) => a.orderIndex - b.orderIndex
      );
      const playerIds = [];
      const chips = {};
      const feePayments = {};
      const manualFeeShares = {};
      for (const part of sortedParticipants) {
        playerIds.push(part.playerId);
        chips[part.playerId] = part.chips;
        feePayments[part.playerId] = part.feePaid;
        manualFeeShares[part.playerId] = part.manualFeeShare;
      }

      const entriesByHalfGameId = new Map();
      for (const entryRec of bundle.halfGameEntryRecords) {
        if (!entriesByHalfGameId.has(entryRec.halfGameId)) {
          entriesByHalfGameId.set(entryRec.halfGameId, []);
        }
        if (sRec.inputMode === 'raw') {
          entriesByHalfGameId.get(entryRec.halfGameId).push({
            playerId: entryRec.playerId,
            seatOrder: entryRec.seatOrder,
            rawScore: entryRec.rawScore,
            bustedBy: entryRec.bustedBy ?? null,
            yakitori: Boolean(entryRec.yakitori),
          });
        } else {
          entriesByHalfGameId.get(entryRec.halfGameId).push({
            playerId: entryRec.playerId,
            seatOrder: entryRec.seatOrder,
            directPoint: entryRec.directPoint,
            yakitori: false,
          });
        }
      }

      const sortedGames = [...bundle.halfGameRecords].sort(
        (a, b) => a.gameNumber - b.gameNumber
      );
      const games = sortedGames.map((gRec) => ({
        id: gRec.id,
        entries: entriesByHalfGameId.get(gRec.id) ?? [],
      }));

      const settledTransfers = bundle.settledTransferRecords.map((trRec) => ({
        fromPlayerId: trRec.fromPlayerId,
        toPlayerId: trRec.toPlayerId,
        amount: trRec.amount,
      }));

      sessions.push({
        id: sRec.id,
        date: sRec.date,
        gameFormat: sRec.gameFormat,
        memo: sRec.memo,
        inputMode: sRec.inputMode,
        ruleId: sRec.inputMode === 'point' ? null : sRec.ruleId,
        ruleAdjustment: sRec.inputMode === 'point' ? null : sRec.ruleAdjustment,
        playerIds,
        rate: sRec.rate,
        chipPrice: sRec.chipPrice,
        feeSplitMode: sRec.feeSplitMode,
        chips,
        feePayments,
        manualFeeShares,
        games,
        settledTransfers,
      });
    }

    const freeRules = store.freeRules().toRecords();
    const freeSessions = [];
    for (const freeSession of store.freeSessions()) {
      const bundle = freeSession.toStoreRecords();
      const fsRec = bundle.freeSessionRecord;
      const sortedFreeGames = [...bundle.freeGameRecords].sort(
        (a, b) => a.gameNumber - b.gameNumber
      );
      freeSessions.push({
        id: fsRec.id,
        date: fsRec.date,
        freeRuleId: fsRec.freeRuleId,
        appliedRuleName: fsRec.appliedRuleName,
        tablePlayerCount: fsRec.tablePlayerCount,
        rate: fsRec.rate,
        chipPrice: fsRec.chipPrice,
        gameFee: fsRec.gameFee,
        topPrizeFee: fsRec.topPrizeFee,
        chipDelta: fsRec.chipDelta,
        manualTotalFee: fsRec.manualTotalFee,
        memo: fsRec.memo,
        games: sortedFreeGames.map((gRec) => ({
          id: gRec.id,
          gameNumber: gRec.gameNumber,
          finishRank: gRec.finishRank,
          point: gRec.point,
        })),
      });
    }

    return {
      mutationId: resolvedMutationId,
      selfPlayerId: store.selfPlayerId(),
      players,
      rules,
      sessions,
      freeRules,
      freeSessions,
    };
  }

  /**
   * クラウド `GET /api/v1/sync/bootstrap` の応答一式を、ローカル `JanboStore.importJson` の2段階整合性検証へ適合する JSON 文字列へ変換する。
   * 空アカウントを含め常に `accountUser.userId` を最優先登録して `selfPlayerId` を固定し、成立済フレンド（`ACCEPTED`）を `sessions` 展開前に
   * `counterpartAliasName ?? counterpartUser.displayName` で登録し、引き継ぎ済み旧ゲスト（`linkedUserId !== null`）は `players` から除外する。
   * 0.1pt の10倍整数（`*_TENTH`）から pt 値への変換、対局時点凍結ルールの再現、およびスロット番号からプレイヤーIDへの解決を行う。
   * @param {object} bootstrap `GET /api/v1/sync/bootstrap` 応答オブジェクト
   * @returns {string} ローカルストア復元用 JSON 文字列
   */
  buildLocalStoreJsonFromBootstrap(bootstrap) {
    if (
      !bootstrap ||
      typeof bootstrap !== 'object' ||
      !bootstrap.account ||
      !bootstrap.account.user ||
      typeof bootstrap.account.user.userId !== 'string' ||
      bootstrap.account.user.userId.trim().length === 0 ||
      !Array.isArray(bootstrap.guests) ||
      !Array.isArray(bootstrap.rules) ||
      !Array.isArray(bootstrap.sessions) ||
      (bootstrap.freeRules !== undefined && !Array.isArray(bootstrap.freeRules)) ||
      (bootstrap.freeSessions !== undefined && !Array.isArray(bootstrap.freeSessions)) ||
      !Array.isArray(bootstrap.friends)
    ) {
      throw new Error('bootstrap データの必須構造が欠落している');
    }

    const accountUser = bootstrap.account.user;

    /**
     * 0.1pt の10倍整数（*_TENTH）を厳格検証して pt 数値へ変換する。非整数・null・undefined は補完せず例外を送出する。
     * @param {unknown} value 検証対象値
     * @param {string} label エラー表示用項目名
     * @returns {number} pt 数値
     */
    const requireTenthPointNumber = (value, label) => {
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new Error(`${label} が未定義または不正な整数値である: ${String(value)}`);
      }
      return value / 10;
    };

    /** @type {Array<object>} */
    const ruleRecords = bootstrap.rules.map((r) => {
      const ruleFormat = GameFormat.of(r.gameFormatType);
      let uma4th;
      if (ruleFormat.isThreePlayer()) {
        if (r.uma4thTenth !== null) {
          throw new Error(`3人用計算ルール ウマ4位は null である必要がある: ${String(r.uma4thTenth)}`);
        }
        uma4th = null;
      } else {
        uma4th = requireTenthPointNumber(r.uma4thTenth, '計算ルール ウマ4位');
      }
      return {
        id: r.scoringRuleId,
        name: r.ruleName,
        gameFormat: ruleFormat.code(),
        isPreset: Boolean(r.isPreset),
        startPoints: r.startScoreAmount,
        returnPoints: r.returnScoreAmount,
        uma: [
          requireTenthPointNumber(r.uma1stTenth, '計算ルール ウマ1位'),
          requireTenthPointNumber(r.uma2ndTenth, '計算ルール ウマ2位'),
          requireTenthPointNumber(r.uma3rdTenth, '計算ルール ウマ3位'),
          uma4th,
        ],
        roundingUnit: r.roundingUnitAmount,
        roundingMethod: r.roundingMethodType,
        tieRule: r.tieRuleType,
        tobiEnabled: Boolean(r.tobiEnabled),
        tobiBonus: requireTenthPointNumber(r.tobiBonusTenth, '計算ルール トビ賞'),
        hakoshita: Boolean(r.hakoshita),
        yakitoriEnabled: Boolean(r.yakitoriEnabled),
        yakitoriPenalty: requireTenthPointNumber(r.yakitoriPenaltyTenth, '計算ルール 焼き鳥ペナルティ'),
        yakitoriMode: r.yakitoriModeType,
      };
    });

    if (ruleRecords.length === 0) {
      const presetRules = new ScoringRuleList();
      presetRules.loadPresets();
      ruleRecords.push(...presetRules.toRecords());
    }

    const ruleById = new Map();
    for (const r of ruleRecords) {
      ruleById.set(r.id, r);
    }

    /** @type {Map<string, { id: string, name: string }>} */
    const playerById = new Map();
    /** @type {Set<string>} */
    const usedNames = new Set();

    /**
     * 台帳内で重複しない1〜16文字のプレイヤー名を割り当てる。
     * 空文字・非文字列が渡された場合は代替補完せず直ちに例外を送出する。
     * @param {unknown} rawName 元の表示名
     * @returns {string} 一意な表示名
     */
    const allocateUniqueName = (rawName) => {
      if (typeof rawName !== 'string' || rawName.trim().length === 0) {
        throw new Error(`プレイヤー表示名が未設定または不正である: ${String(rawName)}`);
      }
      const base = rawName.trim().slice(0, 16);
      if (!usedNames.has(base)) {
        usedNames.add(base);
        return base;
      }
      let suffixNum = 2;
      while (suffixNum < 1000) {
        const suffix = `(${suffixNum})`;
        const candidate = `${base.slice(0, 16 - suffix.length)}${suffix}`;
        if (!usedNames.has(candidate)) {
          usedNames.add(candidate);
          return candidate;
        }
        suffixNum += 1;
      }
      throw new Error(`プレイヤー名の一意割り当てに失敗した: ${base}`);
    };

    // ① 空のクラウドアカウントを含め常に accountUser.userId を最優先登録し selfPlayerId を固定する (RULE-00400-001)
    const selfPlayerId = accountUser.userId;
    playerById.set(accountUser.userId, {
      id: accountUser.userId,
      name: allocateUniqueName(accountUser.displayName),
    });

    // ② 成立済フレンド（ACCEPTED）を sessions 展開前に counterpartAliasName ?? counterpartUser.displayName で登録する (RULE-CLD-005)
    for (const friend of bootstrap.friends) {
      if (!friend || typeof friend !== 'object' || friend.friendStatus !== 'ACCEPTED') {
        continue;
      }
      const cp = friend.counterpartUser;
      if (!cp || typeof cp !== 'object' || typeof cp.userId !== 'string' || cp.userId.trim().length === 0) {
        throw new Error('成立済フレンドの counterpartUser.userId が欠落または不正である');
      }
      if (!playerById.has(cp.userId)) {
        const preferredFriendName =
          friend.counterpartAliasName !== null && friend.counterpartAliasName !== undefined
            ? friend.counterpartAliasName
            : cp.displayName;
        playerById.set(cp.userId, {
          id: cp.userId,
          name: allocateUniqueName(preferredFriendName),
        });
      }
    }

    // ③ 自己所有の未引き継ぎゲストのみ登録し、引き継ぎ済み旧ゲスト（linkedUserId !== null）は除外する (RULE-00400-001)
    for (const guest of bootstrap.guests) {
      if (!guest || typeof guest !== 'object') {
        throw new Error('ゲスト台帳レコードが不正である');
      }
      if (guest.linkedUserId !== null && guest.linkedUserId !== undefined) {
        continue;
      }
      if (!playerById.has(guest.guestPlayerId)) {
        playerById.set(guest.guestPlayerId, {
          id: guest.guestPlayerId,
          name: allocateUniqueName(guest.playerName),
        });
      }
    }

    const sessionRecords = [];
    const sessionParticipants = [];
    const halfGames = [];
    const halfGameEntries = [];
    const settledTransfers = [];

    for (const s of bootstrap.sessions) {
      const converted = this.convertCloudSessionToLocalRecords(s, {
        currentUserId: accountUser.userId,
        playerById,
        usedNames,
        ruleRecords,
        ruleById,
      });
      sessionRecords.push(converted.sessionRecord);
      sessionParticipants.push(...converted.participantRecords);
      halfGames.push(...converted.halfGameRecords);
      halfGameEntries.push(...converted.halfGameEntryRecords);
      settledTransfers.push(...converted.settledTransferRecords);
    }

    const rawFreeRules = bootstrap.freeRules ?? [];
    const sortedFreeRules = [...rawFreeRules]
      .map((fr) => this.buildFreeRuleMetaRecord(fr))
      .sort((a, b) => a.displayOrder - b.displayOrder);
    const freeRuleRecords = sortedFreeRules.map((fr) => ({
      id: fr.freeRuleId,
      name: fr.ruleName,
      tablePlayerCount: fr.tablePlayerCount,
      isPreset: fr.isPreset,
      rate: fr.pointRateAmount,
      chipPrice: fr.chipRateAmount,
      gameFee: fr.gameFeeAmount,
      topPrizeFee: fr.topPrizeFeeAmount,
    }));
    if (freeRuleRecords.length === 0) {
      const presetFreeRules = new FreeRuleList();
      presetFreeRules.loadPresets();
      freeRuleRecords.push(...presetFreeRules.toRecords());
    }

    const freeSessionRecords = [];
    const freeGameRecords = [];
    const rawFreeSessions = bootstrap.freeSessions ?? [];
    for (let i = 0; i < rawFreeSessions.length; i += 1) {
      const convertedFree = this.convertCloudFreeSessionToLocalRecords(rawFreeSessions[i]);
      freeSessionRecords.push(convertedFree.freeSessionRecord);
      freeGameRecords.push(...convertedFree.freeGameRecords);
    }

    return JSON.stringify(
      {
        version: 1,
        currentSessionId: sessionRecords.length > 0 ? sessionRecords[0].id : null,
        currentFreeSessionId: freeSessionRecords.length > 0 ? freeSessionRecords[0].id : null,
        selfPlayerId,
        players: [...playerById.values()],
        rules: ruleRecords,
        sessions: sessionRecords,
        sessionParticipants,
        halfGames,
        halfGameEntries,
        settledTransfers,
        freeRules: freeRuleRecords,
        freeSessions: freeSessionRecords,
        freeGames: freeGameRecords,
      },
      null,
      2
    );
  }

  // =========================================================================
  // クラウドメタデータ保持・スロット解決・ローカル反映支援（Phase 2）
  // =========================================================================

  /**
   * クラウド側のゲスト台帳メタデータ一覧のディープコピーを返す。
   * @returns {Array<object>} ゲストメタデータ配列
   */
  guestsMeta() {
    return JSON.parse(JSON.stringify([...this.#guestsMeta.values()]));
  }

  /**
   * 指定ゲスト ID のクラウドメタデータを返す。未保持時は `null` を返す。
   * @param {string} guestPlayerId ゲストプレイヤー ID
   * @returns {object|null} ゲストメタデータまたは `null`
   */
  guestMeta(guestPlayerId) {
    if (typeof guestPlayerId !== 'string' || guestPlayerId.trim().length === 0) {
      throw new Error('guestPlayerId は非空文字列である必要があります。');
    }
    const found = this.#guestsMeta.get(guestPlayerId.trim()) ?? null;
    return found === null ? null : JSON.parse(JSON.stringify(found));
  }

  /**
   * クラウド側の計算ルール台帳メタデータ一覧を `displayOrder` 昇順のディープコピーで返す。
   * @returns {Array<object>} 計算ルールメタデータ配列
   */
  rulesMeta() {
    const items = [...this.#rulesMeta.values()].sort(
      (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0)
    );
    return JSON.parse(JSON.stringify(items));
  }

  /**
   * 指定計算ルール ID のクラウドメタデータを返す。未保持時は `null` を返す。
   * @param {string} scoringRuleId 計算ルール ID
   * @returns {object|null} 計算ルールメタデータまたは `null`
   */
  ruleMeta(scoringRuleId) {
    if (typeof scoringRuleId !== 'string' || scoringRuleId.trim().length === 0) {
      throw new Error('scoringRuleId は非空文字列である必要があります。');
    }
    const found = this.#rulesMeta.get(scoringRuleId.trim()) ?? null;
    return found === null ? null : JSON.parse(JSON.stringify(found));
  }

  /**
   * クラウド側の参加対局メタデータ一覧（`lockVersion`・`shareScopeType`・`participants` スロット対応等）を返す。
   * @returns {Array<object>} 対局メタデータ配列
   */
  sessionsMeta() {
    return JSON.parse(JSON.stringify([...this.#sessionsMeta.values()]));
  }

  /**
   * 指定対局 ID のクラウドメタデータを返す。未保持時は `null` を返す。
   * @param {string} gameSessionId 対局セッション ID
   * @returns {object|null} 対局メタデータまたは `null`
   */
  sessionMeta(gameSessionId) {
    if (typeof gameSessionId !== 'string' || gameSessionId.trim().length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    const found = this.#sessionsMeta.get(gameSessionId.trim()) ?? null;
    return found === null ? null : JSON.parse(JSON.stringify(found));
  }

  /**
   * クラウド側のフリー計算ルール台帳メタデータ一覧を `displayOrder` 昇順のディープコピーで返す。
   * @returns {Array<object>} フリー計算ルールメタデータ配列
   */
  freeRulesMeta() {
    const items = [...this.#freeRulesMeta.values()].sort(
      (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0)
    );
    return JSON.parse(JSON.stringify(items));
  }

  /**
   * 指定フリー計算ルール ID のクラウドメタデータを返す。未保持時は `null` を返す。
   * @param {string} freeRuleId フリー計算ルール ID
   * @returns {object|null} フリー計算ルールメタデータまたは `null`
   */
  freeRuleMeta(freeRuleId) {
    if (typeof freeRuleId !== 'string' || freeRuleId.trim().length === 0) {
      throw new Error('freeRuleId は非空文字列である必要があります。');
    }
    const found = this.#freeRulesMeta.get(freeRuleId.trim()) ?? null;
    return found === null ? null : JSON.parse(JSON.stringify(found));
  }

  /**
   * クラウド側のフリー対局メタデータ一覧のディープコピーを返す。
   * @returns {Array<object>} フリー対局メタデータ配列
   */
  freeSessionsMeta() {
    return JSON.parse(JSON.stringify([...this.#freeSessionsMeta.values()]));
  }

  /**
   * 指定フリー対局 ID のクラウドメタデータを返す。未保持時は `null` を返す。
   * @param {string} freeSessionId フリー対局セッション ID
   * @returns {object|null} フリー対局メタデータまたは `null`
   */
  freeSessionMeta(freeSessionId) {
    if (typeof freeSessionId !== 'string' || freeSessionId.trim().length === 0) {
      throw new Error('freeSessionId は非空文字列である必要があります。');
    }
    const found = this.#freeSessionsMeta.get(freeSessionId.trim()) ?? null;
    return found === null ? null : JSON.parse(JSON.stringify(found));
  }

  /**
   * 保持中のフレンド関係一覧のディープコピーを返す。
   * @returns {Array<object>} フレンド一覧
   */
  friends() {
    return JSON.parse(JSON.stringify(this.#friends));
  }

  /**
   * 保持中の過去ゲスト一括引き継ぎ申請一覧のディープコピーを返す。
   * @returns {Array<object>} 引き継ぎ申請一覧
   */
  guestClaims() {
    return JSON.parse(JSON.stringify(this.#guestClaims));
  }

  /**
   * 保持中の `#friends` および `#guestClaims` から自己宛て承認待ち件数を再算出し、`#pendingApprovalCount` を更新して返す。
   * @returns {number} 再算出された承認待ち件数
   */
  recalculatePendingApprovalCount() {
    const currentUserId = this.#accountDetails?.user?.userId ?? null;
    if (currentUserId === null) {
      this.#pendingApprovalCount = 0;
      return 0;
    }
    let count = 0;
    for (let i = 0; i < this.#friends.length; i += 1) {
      const f = this.#friends[i];
      if (f.friendStatus === 'PENDING' && f.addresseeUserId === currentUserId) {
        count += 1;
      }
    }
    for (let i = 0; i < this.#guestClaims.length; i += 1) {
      const c = this.#guestClaims[i];
      if (c.claimStatus === 'PENDING' && c.targetUserId === currentUserId) {
        count += 1;
      }
    }
    this.#pendingApprovalCount = count;
    return count;
  }

  /**
   * ゲスト台帳レコード1件を検証し `#guestsMeta` へ反映する。
   * @param {object} guest ゲスト応答項目
   */
  recordGuestMeta(guest) {
    if (
      !guest ||
      typeof guest !== 'object' ||
      typeof guest.guestPlayerId !== 'string' ||
      guest.guestPlayerId.trim().length === 0 ||
      typeof guest.playerName !== 'string' ||
      !Number.isSafeInteger(guest.lockVersion) ||
      guest.lockVersion < 1
    ) {
      throw new Error('ゲストメタデータの必須項目が欠落または不正です。');
    }
    this.#guestsMeta.set(guest.guestPlayerId, JSON.parse(JSON.stringify(guest)));
  }

  /**
   * 計算ルール台帳レコード1件を検証し `#rulesMeta` へ反映する。
   * @param {object} rule 計算ルール応答項目
   */
  recordRuleMeta(rule) {
    if (
      !rule ||
      typeof rule !== 'object' ||
      typeof rule.scoringRuleId !== 'string' ||
      rule.scoringRuleId.trim().length === 0 ||
      typeof rule.ruleName !== 'string' ||
      !Number.isSafeInteger(rule.lockVersion) ||
      rule.lockVersion < 1
    ) {
      throw new Error('計算ルールメタデータの必須項目が欠落または不正です。');
    }
    try {
      GameFormat.of(rule.gameFormatType);
    } catch {
      throw new Error(
        `計算ルールメタデータの gameFormatType が未定義または不正です: ${String(rule.gameFormatType)}`
      );
    }
    this.#rulesMeta.set(rule.scoringRuleId, JSON.parse(JSON.stringify(rule)));
  }

  /**
   * クラウド対局参加者1件に対応するローカル `JanboStore` プレイヤー ID を単一規則で解決する。
   * キャッシュ有無に依存せず、本人所有ゲスト（`ownerUserId === currentUserId && guestPlayerId !== currentUserId`）は常に `guestPlayerId`、
   * 他者所有ゲストまたは本人ID衝突時は `guest_<ownerUserId>_<guestPlayerId>` を返す。
   * 必須識別子が欠落している場合や未定義の参加者区分は暗黙補完せず明示エラーを送出する。
   * @param {string} gameSessionId 対象対局セッション ID
   * @param {object} participant クラウド対局参加者項目
   * @param {{ currentUserId?: string|null }} [options] 解決コンテキスト
   * @returns {string} ローカルプレイヤー ID
   */
  resolveLocalPlayerIdForParticipant(gameSessionId, participant, options = {}) {
    if (typeof gameSessionId !== 'string' || gameSessionId.trim().length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    if (!participant || typeof participant !== 'object') {
      throw new Error('参加者オブジェクトが不正です。');
    }
    const currentUserId =
      options.currentUserId !== undefined
        ? options.currentUserId
        : (this.#accountDetails?.user?.userId ?? null);

    if (participant.participantType === 'USER') {
      if (typeof participant.userId !== 'string' || participant.userId.trim().length === 0) {
        throw new Error(
          `USER 参加者の userId が欠落している: session=${gameSessionId}, slot=${String(participant.slotNo)}`
        );
      }
      return participant.userId;
    }

    if (participant.participantType === 'GUEST') {
      if (
        typeof participant.ownerUserId !== 'string' ||
        participant.ownerUserId.trim().length === 0 ||
        typeof participant.guestPlayerId !== 'string' ||
        participant.guestPlayerId.trim().length === 0
      ) {
        throw new Error(
          `ゲスト参加者の所有者IDまたはゲストIDが欠落している: session=${gameSessionId}, slot=${String(participant.slotNo)}`
        );
      }
      if (
        currentUserId !== null &&
        participant.ownerUserId === currentUserId &&
        participant.guestPlayerId !== currentUserId
      ) {
        return participant.guestPlayerId;
      }
      return `guest_${participant.ownerUserId}_${participant.guestPlayerId}`;
    }

    if (participant.participantType === 'WITHDRAWN') {
      if (!Number.isSafeInteger(participant.slotNo) || participant.slotNo < 1 || participant.slotNo > 6) {
        throw new Error(
          `WITHDRAWN 参加者のスロット番号が不正である: session=${gameSessionId}, slot=${String(participant.slotNo)}`
        );
      }
      return `withdrawn_${gameSessionId}_s${participant.slotNo}`;
    }

    throw new Error(`未定義の参加者区分である: ${String(participant.participantType)}`);
  }

  /**
   * クラウド対局スナップショット（`BootstrapSessionItem`）の全必須項目・区分値を暗黙補完なしで厳格検証し、
   * メタデータオブジェクトを構築して返す。`sessionStatus !== 'ACTIVE'` や必須項目欠落時は即座に例外を送出する。
   * @param {object} cloudSession クラウド対局スナップショット
   * @param {string|null} [currentUserIdOverride] 解決基準とするログインユーザー ID（省略時は保持中アカウント）
   * @returns {object} 検証済み対局メタデータ
   */
  buildSessionMetaRecord(cloudSession, currentUserIdOverride = undefined) {
    if (!cloudSession || typeof cloudSession !== 'object' || Array.isArray(cloudSession)) {
      throw new Error('対局メタデータの対象オブジェクトが不正です。');
    }
    if (
      typeof cloudSession.gameSessionId !== 'string' ||
      cloudSession.gameSessionId.trim().length === 0
    ) {
      throw new Error('対局メタデータの gameSessionId が欠落または不正です。');
    }
    if (typeof cloudSession.gameDate !== 'string' || cloudSession.gameDate.trim().length === 0) {
      throw new Error(`対局メタデータの gameDate が欠落または不正です: ${cloudSession.gameSessionId}`);
    }
    try {
      GameFormat.of(cloudSession.gameFormatType);
    } catch {
      throw new Error(
        `対局メタデータの gameFormatType が未定義または不正です: ${String(cloudSession.gameFormatType)}`
      );
    }
    if (cloudSession.inputModeType !== 'raw' && cloudSession.inputModeType !== 'point') {
      throw new Error(`未定義の入力方式である: ${String(cloudSession.inputModeType)}`);
    }
    if (cloudSession.sessionStatus !== 'ACTIVE') {
      throw new Error(
        `有効（ACTIVE）以外の対局スナップショットは反映できません: status=${String(cloudSession.sessionStatus)}`
      );
    }
    if (
      typeof cloudSession.createdUserId !== 'string' ||
      cloudSession.createdUserId.trim().length === 0
    ) {
      throw new Error(`対局メタデータの createdUserId が欠落または不正です: ${cloudSession.gameSessionId}`);
    }
    if (cloudSession.shareScopeType !== 'PRIVATE' && cloudSession.shareScopeType !== 'SHARED') {
      throw new Error(
        `対局メタデータの shareScopeType が未定義または不正です: ${String(cloudSession.shareScopeType)}`
      );
    }
    if (!Number.isSafeInteger(cloudSession.lockVersion) || cloudSession.lockVersion < 1) {
      throw new Error(
        `対局メタデータの lockVersion が不正です: ${String(cloudSession.lockVersion)}`
      );
    }
    if (!Array.isArray(cloudSession.participants)) {
      throw new Error(`対局メタデータの participants が配列ではありません: ${cloudSession.gameSessionId}`);
    }

    const resolveOptions =
      currentUserIdOverride !== undefined ? { currentUserId: currentUserIdOverride } : {};
    const sortedParticipants = [...cloudSession.participants]
      .sort((a, b) => a.slotNo - b.slotNo)
      .map((part) => ({
        slotNo: part.slotNo,
        participantType: part.participantType,
        userId: part.userId ?? null,
        ownerUserId: part.ownerUserId ?? null,
        guestPlayerId: part.guestPlayerId ?? null,
        displayName: part.displayName,
        localPlayerId: this.resolveLocalPlayerIdForParticipant(
          cloudSession.gameSessionId,
          part,
          resolveOptions
        ),
      }));

    return {
      gameSessionId: cloudSession.gameSessionId,
      gameDate: cloudSession.gameDate,
      gameFormatType: cloudSession.gameFormatType,
      inputModeType: cloudSession.inputModeType,
      scoringRuleId: cloudSession.scoringRuleId ?? null,
      shareScopeType: cloudSession.shareScopeType,
      sessionStatus: cloudSession.sessionStatus,
      createdUserId: cloudSession.createdUserId,
      lockVersion: cloudSession.lockVersion,
      participants: sortedParticipants,
      publicShare:
        cloudSession.publicShare && typeof cloudSession.publicShare === 'object'
          ? JSON.parse(JSON.stringify(cloudSession.publicShare))
          : null,
    };
  }

  /**
   * クラウド対局スナップショット（`BootstrapSessionItem`）からメタデータを厳格検証して抽出し `#sessionsMeta` へ反映する。
   * 各参加者には `localPlayerId` を対応付けてスロット昇順で保持する。
   * @param {object} cloudSession クラウド対局スナップショット
   * @returns {object} 記録した対局メタデータのコピー
   */
  recordSessionMeta(cloudSession) {
    const meta = this.buildSessionMetaRecord(cloudSession);
    this.#sessionsMeta.set(meta.gameSessionId, meta);
    return JSON.parse(JSON.stringify(meta));
  }

  /**
   * フレンド関係1件を `#friends` へ登録または更新し、承認待ち件数を再算出する。
   * @param {object} friend フレンド関係応答項目
   */
  upsertFriendMeta(friend) {
    if (
      !friend ||
      typeof friend !== 'object' ||
      typeof friend.requesterUserId !== 'string' ||
      typeof friend.addresseeUserId !== 'string' ||
      typeof friend.friendStatus !== 'string'
    ) {
      throw new Error('フレンドメタデータの必須項目が欠落または不正です。');
    }
    const copy = JSON.parse(JSON.stringify(friend));
    const idx = this.#friends.findIndex(
      (item) =>
        (item.requesterUserId === copy.requesterUserId &&
          item.addresseeUserId === copy.addresseeUserId) ||
        (item.requesterUserId === copy.addresseeUserId &&
          item.addresseeUserId === copy.requesterUserId)
    );
    if (idx >= 0) {
      this.#friends[idx] = copy;
    } else {
      this.#friends.push(copy);
    }
    this.recalculatePendingApprovalCount();
  }

  /**
   * 過去ゲスト一括引き継ぎ申請1件を `#guestClaims` へ登録または更新し、承認待ち件数を再算出する。
   * @param {object} claim 引き継ぎ申請応答項目
   */
  upsertGuestClaimMeta(claim) {
    if (
      !claim ||
      typeof claim !== 'object' ||
      typeof claim.claimRequestId !== 'string' ||
      claim.claimRequestId.trim().length === 0 ||
      typeof claim.claimStatus !== 'string'
    ) {
      throw new Error('過去ゲスト引き継ぎ申請メタデータの必須項目が欠落または不正です。');
    }
    const copy = JSON.parse(JSON.stringify(claim));
    const idx = this.#guestClaims.findIndex((item) => item.claimRequestId === copy.claimRequestId);
    if (idx >= 0) {
      this.#guestClaims[idx] = copy;
    } else {
      this.#guestClaims.push(copy);
    }
    this.recalculatePendingApprovalCount();
  }

  /**
   * フリー計算ルール応答項目（`FreeRuleItem`）を厳格検証しメタデータレコードを構築して返す。
   * @param {unknown} freeRule フリー計算ルール応答項目
   * @returns {object} 検証済みフリー計算ルールメタデータ
   */
  buildFreeRuleMetaRecord(freeRule) {
    if (!freeRule || typeof freeRule !== 'object' || Array.isArray(freeRule)) {
      throw new Error('フリー計算ルールメタデータの対象オブジェクトが不正です。');
    }
    if (typeof freeRule.freeRuleId !== 'string' || freeRule.freeRuleId.trim().length === 0) {
      throw new Error('フリー計算ルールメタデータの freeRuleId が欠落または不正です。');
    }
    if (typeof freeRule.ruleName !== 'string' || freeRule.ruleName.trim().length === 0) {
      throw new Error(`フリー計算ルールメタデータの ruleName が欠落または不正です: ${freeRule.freeRuleId}`);
    }
    if (freeRule.tablePlayerCount !== 3 && freeRule.tablePlayerCount !== 4) {
      throw new Error(
        `フリー計算ルールメタデータの tablePlayerCount が不正です: ${String(freeRule.tablePlayerCount)}`
      );
    }
    if (typeof freeRule.isPreset !== 'boolean') {
      throw new Error(`フリー計算ルールメタデータの isPreset が真偽値ではありません: ${freeRule.freeRuleId}`);
    }
    const nonNegativeIntFields = [
      'pointRateAmount',
      'chipRateAmount',
      'gameFeeAmount',
      'topPrizeFeeAmount',
      'displayOrder',
    ];
    for (let i = 0; i < nonNegativeIntFields.length; i += 1) {
      const key = nonNegativeIntFields[i];
      if (!Number.isSafeInteger(freeRule[key]) || freeRule[key] < 0) {
        throw new Error(
          `フリー計算ルールメタデータの ${key} が不正です: ${String(freeRule[key])}`
        );
      }
    }
    if (!Number.isSafeInteger(freeRule.lockVersion) || freeRule.lockVersion < 1) {
      throw new Error(
        `フリー計算ルールメタデータの lockVersion が不正です: ${String(freeRule.lockVersion)}`
      );
    }
    return JSON.parse(
      JSON.stringify({
        freeRuleId: freeRule.freeRuleId,
        ruleName: freeRule.ruleName,
        tablePlayerCount: freeRule.tablePlayerCount,
        isPreset: freeRule.isPreset,
        pointRateAmount: freeRule.pointRateAmount,
        chipRateAmount: freeRule.chipRateAmount,
        gameFeeAmount: freeRule.gameFeeAmount,
        topPrizeFeeAmount: freeRule.topPrizeFeeAmount,
        displayOrder: freeRule.displayOrder,
        lockVersion: freeRule.lockVersion,
      })
    );
  }

  /**
   * フリー計算ルール台帳レコード1件を厳格検証し `#freeRulesMeta` へ反映する。
   * @param {object} freeRule フリー計算ルール応答項目
   * @returns {object} 記録したフリー計算ルールメタデータのコピー
   */
  recordFreeRuleMeta(freeRule) {
    const meta = this.buildFreeRuleMetaRecord(freeRule);
    this.#freeRulesMeta.set(meta.freeRuleId, meta);
    return JSON.parse(JSON.stringify(meta));
  }

  /**
   * クラウドフリー対局スナップショット（`BootstrapFreeSessionItem`）の全必須項目・区分値・配下フリー半荘を暗黙補完なしで厳格検証し、
   * メタデータオブジェクトを構築して返す。`sessionStatus !== 'ACTIVE'` や必須項目欠落時は即座に例外を送出する。
   * @param {unknown} cloudFreeSession クラウドフリー対局スナップショット
   * @returns {object} 検証済みフリー対局メタデータ
   */
  buildFreeSessionMetaRecord(cloudFreeSession) {
    if (
      !cloudFreeSession ||
      typeof cloudFreeSession !== 'object' ||
      Array.isArray(cloudFreeSession)
    ) {
      throw new Error('フリー対局メタデータの対象オブジェクトが不正です。');
    }
    if (
      typeof cloudFreeSession.freeSessionId !== 'string' ||
      cloudFreeSession.freeSessionId.trim().length === 0
    ) {
      throw new Error('フリー対局メタデータの freeSessionId が欠落または不正です。');
    }
    if (
      typeof cloudFreeSession.ownerUserId !== 'string' ||
      cloudFreeSession.ownerUserId.trim().length === 0
    ) {
      throw new Error(
        `フリー対局メタデータの ownerUserId が欠落または不正です: ${cloudFreeSession.freeSessionId}`
      );
    }
    if (
      typeof cloudFreeSession.gameDate !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(cloudFreeSession.gameDate)
    ) {
      throw new Error(
        `フリー対局メタデータの gameDate が欠落または不正です: ${cloudFreeSession.freeSessionId}`
      );
    }
    if (
      typeof cloudFreeSession.freeRuleId !== 'string' ||
      cloudFreeSession.freeRuleId.trim().length === 0
    ) {
      throw new Error(
        `フリー対局メタデータの freeRuleId が欠落または不正です: ${cloudFreeSession.freeSessionId}`
      );
    }
    if (
      typeof cloudFreeSession.appliedRuleName !== 'string' ||
      cloudFreeSession.appliedRuleName.trim().length === 0
    ) {
      throw new Error(
        `フリー対局メタデータの appliedRuleName が欠落または不正です: ${cloudFreeSession.freeSessionId}`
      );
    }
    const tablePlayerCount = cloudFreeSession.appliedTablePlayerCount;
    if (tablePlayerCount !== 3 && tablePlayerCount !== 4) {
      throw new Error(
        `フリー対局メタデータの appliedTablePlayerCount が不正です: ${String(tablePlayerCount)}`
      );
    }
    const nonNegativeIntFields = [
      'pointRateAmount',
      'chipRateAmount',
      'gameFeeAmount',
      'topPrizeFeeAmount',
    ];
    for (let i = 0; i < nonNegativeIntFields.length; i += 1) {
      const key = nonNegativeIntFields[i];
      if (!Number.isSafeInteger(cloudFreeSession[key]) || cloudFreeSession[key] < 0) {
        throw new Error(
          `フリー対局メタデータの ${key} が不正です: ${String(cloudFreeSession[key])}`
        );
      }
    }
    if (!Number.isSafeInteger(cloudFreeSession.chipDeltaCount)) {
      throw new Error(
        `フリー対局メタデータの chipDeltaCount が不正です: ${String(cloudFreeSession.chipDeltaCount)}`
      );
    }
    if (
      cloudFreeSession.manualTotalFeeAmount !== null &&
      (!Number.isSafeInteger(cloudFreeSession.manualTotalFeeAmount) ||
        cloudFreeSession.manualTotalFeeAmount < 0)
    ) {
      throw new Error(
        `フリー対局メタデータの manualTotalFeeAmount が不正です: ${String(cloudFreeSession.manualTotalFeeAmount)}`
      );
    }
    if (typeof cloudFreeSession.memoText !== 'string') {
      throw new Error(
        `フリー対局メタデータの memoText が文字列ではありません: ${cloudFreeSession.freeSessionId}`
      );
    }
    if (cloudFreeSession.sessionStatus !== 'ACTIVE') {
      throw new Error(
        `有効（ACTIVE）以外のフリー対局スナップショットは反映できません: status=${String(cloudFreeSession.sessionStatus)}`
      );
    }
    if (
      cloudFreeSession.deletedDatetime !== undefined &&
      cloudFreeSession.deletedDatetime !== null &&
      typeof cloudFreeSession.deletedDatetime !== 'string'
    ) {
      throw new Error(
        `フリー対局メタデータの deletedDatetime が不正です: ${cloudFreeSession.freeSessionId}`
      );
    }
    if (!Number.isSafeInteger(cloudFreeSession.lockVersion) || cloudFreeSession.lockVersion < 1) {
      throw new Error(
        `フリー対局メタデータの lockVersion が不正です: ${String(cloudFreeSession.lockVersion)}`
      );
    }
    if (!Array.isArray(cloudFreeSession.games)) {
      throw new Error(
        `フリー対局メタデータの games が配列ではありません: ${cloudFreeSession.freeSessionId}`
      );
    }

    const seenGameIds = new Set();
    const seenGameNos = new Set();
    for (let i = 0; i < cloudFreeSession.games.length; i += 1) {
      const g = cloudFreeSession.games[i];
      if (
        !g ||
        typeof g !== 'object' ||
        Array.isArray(g) ||
        !Number.isSafeInteger(g.halfGameNo) ||
        g.halfGameNo < 1 ||
        typeof g.freeGameId !== 'string' ||
        g.freeGameId.trim().length === 0 ||
        !Number.isSafeInteger(g.finishRankNo) ||
        g.finishRankNo < 1 ||
        g.finishRankNo > tablePlayerCount ||
        !Number.isSafeInteger(g.directPointTenth) ||
        !Number.isSafeInteger(g.lockVersion) ||
        g.lockVersion < 1
      ) {
        throw new Error(
          `フリー対局メタデータの半荘構造が不正です: session=${cloudFreeSession.freeSessionId}, index=${i}`
        );
      }
      if (seenGameIds.has(g.freeGameId)) {
        throw new Error(`フリー対局メタデータの freeGameId が重複しています: ${g.freeGameId}`);
      }
      if (seenGameNos.has(g.halfGameNo)) {
        throw new Error(`フリー対局メタデータの halfGameNo が重複しています: ${g.halfGameNo}`);
      }
      seenGameIds.add(g.freeGameId);
      seenGameNos.add(g.halfGameNo);
    }

    return {
      freeSessionId: cloudFreeSession.freeSessionId,
      ownerUserId: cloudFreeSession.ownerUserId,
      gameDate: cloudFreeSession.gameDate,
      freeRuleId: cloudFreeSession.freeRuleId,
      appliedRuleName: cloudFreeSession.appliedRuleName,
      appliedTablePlayerCount: tablePlayerCount,
      pointRateAmount: cloudFreeSession.pointRateAmount,
      chipRateAmount: cloudFreeSession.chipRateAmount,
      gameFeeAmount: cloudFreeSession.gameFeeAmount,
      topPrizeFeeAmount: cloudFreeSession.topPrizeFeeAmount,
      chipDeltaCount: cloudFreeSession.chipDeltaCount,
      manualTotalFeeAmount: cloudFreeSession.manualTotalFeeAmount,
      memoText: cloudFreeSession.memoText,
      sessionStatus: cloudFreeSession.sessionStatus,
      lockVersion: cloudFreeSession.lockVersion,
      gameCount: cloudFreeSession.games.length,
    };
  }

  /**
   * クラウドフリー対局スナップショット（`BootstrapFreeSessionItem`）からメタデータを厳格検証して抽出し `#freeSessionsMeta` へ反映する。
   * @param {object} cloudFreeSession クラウドフリー対局スナップショット
   * @returns {object} 記録したフリー対局メタデータのコピー
   */
  recordFreeSessionMeta(cloudFreeSession) {
    const meta = this.buildFreeSessionMetaRecord(cloudFreeSession);
    this.#freeSessionsMeta.set(meta.freeSessionId, meta);
    return JSON.parse(JSON.stringify(meta));
  }

  /**
   * 論理削除確定や `410 Gone` 時に対象フリー対局のメタデータを `#freeSessionsMeta` から除去する。
   * @param {string} freeSessionId 除去対象のフリー対局セッション ID
   * @returns {boolean} メタデータが存在し除去された場合 `true`
   */
  removeFreeSessionMeta(freeSessionId) {
    if (typeof freeSessionId !== 'string' || freeSessionId.trim().length === 0) {
      throw new Error('freeSessionId は非空文字列である必要があります。');
    }
    return this.#freeSessionsMeta.delete(freeSessionId.trim());
  }

  /**
   * `GET /api/v1/sync/bootstrap` の応答一式から全クラウドメタデータを一括同期する。
   * @param {object} bootstrap `getBootstrap()` 応答オブジェクト
   */
  applyBootstrapMetadata(bootstrap) {
    this.#guestsMeta.clear();
    for (let i = 0; i < bootstrap.guests.length; i += 1) {
      this.recordGuestMeta(bootstrap.guests[i]);
    }
    this.#rulesMeta.clear();
    for (let i = 0; i < bootstrap.rules.length; i += 1) {
      this.recordRuleMeta(bootstrap.rules[i]);
    }
    this.#sessionsMeta.clear();
    for (let i = 0; i < bootstrap.sessions.length; i += 1) {
      this.recordSessionMeta(bootstrap.sessions[i]);
    }
    this.#freeRulesMeta.clear();
    const freeRules = bootstrap.freeRules ?? [];
    for (let i = 0; i < freeRules.length; i += 1) {
      this.recordFreeRuleMeta(freeRules[i]);
    }
    this.#freeSessionsMeta.clear();
    const freeSessions = bootstrap.freeSessions ?? [];
    for (let i = 0; i < freeSessions.length; i += 1) {
      this.recordFreeSessionMeta(freeSessions[i]);
    }
    this.#friends = JSON.parse(JSON.stringify(bootstrap.friends));
    this.#guestClaims = JSON.parse(JSON.stringify(bootstrap.guestClaims));
    this.#pendingApprovalCount = bootstrap.pendingApprovalCount;
  }

  /**
   * 指定対局におけるローカルプレイヤー ID に対応するクラウドスロット番号（1〜6）を返す。
   * 対象対局または参加者がメタデータに存在しない場合は暗黙補完せず明示エラーを送出する。
   * @param {string} gameSessionId 対局セッション ID
   * @param {string} localPlayerId ローカル `JanboStore` プレイヤー ID
   * @returns {number} クラウド参加枠番号（1〜6）
   */
  resolveSlotNoForLocalPlayer(gameSessionId, localPlayerId) {
    if (typeof gameSessionId !== 'string' || gameSessionId.trim().length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    if (typeof localPlayerId !== 'string' || localPlayerId.trim().length === 0) {
      throw new Error('localPlayerId は非空文字列である必要があります。');
    }
    const meta = this.#sessionsMeta.get(gameSessionId.trim());
    if (!meta) {
      throw new Error(`対局のクラウドメタデータが存在しません: ${gameSessionId}`);
    }
    const targetPlayerId = localPlayerId.trim();
    const matched = meta.participants.find((p) => p.localPlayerId === targetPlayerId);
    if (!matched) {
      throw new Error(
        `対局 ${gameSessionId} にローカルプレイヤー ${targetPlayerId} に対応するクラウドスロットが存在しません。`
      );
    }
    return matched.slotNo;
  }

  /**
   * 指定対局におけるクラウドスロット番号（1〜6）に対応するローカル `JanboStore` プレイヤー ID を返す。
   * 対象対局またはスロットがメタデータに存在しない場合は暗黙補完せず明示エラーを送出する。
   * @param {string} gameSessionId 対局セッション ID
   * @param {number} slotNo クラウド参加枠番号（1〜6）
   * @returns {string} ローカルプレイヤー ID
   */
  resolveLocalPlayerIdForSlot(gameSessionId, slotNo) {
    if (typeof gameSessionId !== 'string' || gameSessionId.trim().length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    if (!Number.isSafeInteger(slotNo) || slotNo < 1 || slotNo > 6) {
      throw new Error(`slotNo は 1〜6 の整数である必要があります: ${String(slotNo)}`);
    }
    const meta = this.#sessionsMeta.get(gameSessionId.trim());
    if (!meta) {
      throw new Error(`対局のクラウドメタデータが存在しません: ${gameSessionId}`);
    }
    const matched = meta.participants.find((p) => p.slotNo === slotNo);
    if (!matched) {
      throw new Error(`対局 ${gameSessionId} にスロット番号 ${slotNo} が存在しません。`);
    }
    return matched.localPlayerId;
  }

  /**
   * 単一のクラウド対局スナップショット（`BootstrapSessionItem`）を、ローカル `JanboStore` 互換の5ストアレコード群へ変換する。
   * `buildLocalStoreJsonFromBootstrap` および `applySessionSnapshotToStore` の双方から共用する単一変換入口である。
   * `appliedRule` のベースルール差分展開・`frozen_${gameSessionId}` の追加または既存上書き・スロット番号からローカルプレイヤー ID 解決を一貫して行う。
   * @param {object} cloudSession クラウド単一対局スナップショット
   * @param {{
   *   currentUserId?: string|null,
   *   playerById: Map<string, { id: string, name: string }>,
   *   usedNames: Set<string>,
   *   ruleRecords: Array<object>,
   *   ruleById: Map<string, object>
   * }} context 変換先の台帳・重複名追跡コンテキスト
   * @returns {{
   *   sessionRecord: object,
   *   participantRecords: Array<object>,
   *   halfGameRecords: Array<object>,
   *   halfGameEntryRecords: Array<object>,
   *   settledTransferRecords: Array<object>
   * }} 変換済みローカルレコード群
   */
  convertCloudSessionToLocalRecords(cloudSession, context) {
    if (!context || typeof context !== 'object') {
      throw new Error('クラウド対局変換コンテキストが不正です。');
    }
    const {
      currentUserId = this.#accountDetails?.user?.userId ?? null,
      playerById,
      usedNames,
      ruleRecords,
      ruleById,
    } = context;

    this.buildSessionMetaRecord(cloudSession, currentUserId);
    if (!Array.isArray(cloudSession.halfGames)) {
      throw new Error(
        `対局スナップショットの halfGames が配列ではありません: ${cloudSession.gameSessionId}`
      );
    }

    const requireTenthPointNumber = (value, label) => {
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new Error(`${label} が未定義または不正な整数値である: ${String(value)}`);
      }
      return value / 10;
    };

    const allocateUniqueName = (rawName) => {
      if (typeof rawName !== 'string' || rawName.trim().length === 0) {
        throw new Error(`プレイヤー表示名が未設定または不正である: ${String(rawName)}`);
      }
      const base = rawName.trim().slice(0, 16);
      if (!usedNames.has(base)) {
        usedNames.add(base);
        return base;
      }
      let suffixNum = 2;
      while (suffixNum < 1000) {
        const suffix = `(${suffixNum})`;
        const candidate = `${base.slice(0, 16 - suffix.length)}${suffix}`;
        if (!usedNames.has(candidate)) {
          usedNames.add(candidate);
          return candidate;
        }
        suffixNum += 1;
      }
      throw new Error(`プレイヤー名の一意割り当てに失敗した: ${base}`);
    };

    const sessionId = cloudSession.gameSessionId;
    const sessionFormat = GameFormat.of(cloudSession.gameFormatType);
    let resolvedRuleId = null;
    let resolvedRuleAdjustment = null;

    if (cloudSession.inputModeType === 'raw') {
      if (!cloudSession.appliedRule || typeof cloudSession.appliedRule !== 'object') {
        throw new Error(`素点入力対局に凍結ルールスナップショットが欠落している: ${sessionId}`);
      }
      const applied = cloudSession.appliedRule;
      let appliedUma4th;
      if (sessionFormat.isThreePlayer()) {
        if (applied.uma4thTenth !== null) {
          throw new Error(
            `3人用凍結ルール ウマ4位は null である必要がある: ${String(applied.uma4thTenth)}`
          );
        }
        appliedUma4th = null;
      } else {
        appliedUma4th = requireTenthPointNumber(applied.uma4thTenth, '凍結ルール ウマ4位');
      }
      const appliedUma = [
        requireTenthPointNumber(applied.uma1stTenth, '凍結ルール ウマ1位'),
        requireTenthPointNumber(applied.uma2ndTenth, '凍結ルール ウマ2位'),
        requireTenthPointNumber(applied.uma3rdTenth, '凍結ルール ウマ3位'),
        appliedUma4th,
      ];
      const appliedTobiBonus = requireTenthPointNumber(applied.tobiBonusTenth, '凍結ルール トビ賞');
      const appliedYakitoriPenalty = requireTenthPointNumber(
        applied.yakitoriPenaltyTenth,
        '凍結ルール 焼き鳥ペナルティ'
      );
      const baseRule = cloudSession.scoringRuleId
        ? (ruleById.get(cloudSession.scoringRuleId) ?? null)
        : null;
      const canAttachToBase =
        baseRule !== null &&
        baseRule.gameFormat === sessionFormat.code() &&
        baseRule.startPoints === applied.startScoreAmount &&
        baseRule.returnPoints === applied.returnScoreAmount &&
        baseRule.uma[0] === appliedUma[0] &&
        baseRule.uma[1] === appliedUma[1] &&
        baseRule.uma[2] === appliedUma[2] &&
        baseRule.uma[3] === appliedUma[3];

      if (canAttachToBase) {
        resolvedRuleId = baseRule.id;
        const adj = {};
        if (
          baseRule.roundingUnit !== applied.roundingUnitAmount ||
          baseRule.roundingMethod !== applied.roundingMethodType
        ) {
          adj.roundingUnit = applied.roundingUnitAmount;
          adj.roundingMethod =
            applied.roundingUnitAmount === 100 ? 'none' : applied.roundingMethodType;
        }
        if (baseRule.tieRule !== applied.tieRuleType) {
          adj.tieRule = applied.tieRuleType;
        }
        if (
          baseRule.tobiEnabled !== Boolean(applied.tobiEnabled) ||
          baseRule.tobiBonus !== appliedTobiBonus ||
          baseRule.hakoshita !== Boolean(applied.hakoshita)
        ) {
          adj.tobiEnabled = Boolean(applied.tobiEnabled);
          adj.tobiBonus = appliedTobiBonus;
          adj.hakoshita = Boolean(applied.hakoshita);
        }
        if (
          baseRule.yakitoriEnabled !== Boolean(applied.yakitoriEnabled) ||
          baseRule.yakitoriPenalty !== appliedYakitoriPenalty ||
          baseRule.yakitoriMode !== applied.yakitoriModeType
        ) {
          adj.yakitoriEnabled = Boolean(applied.yakitoriEnabled);
          adj.yakitoriPenalty = appliedYakitoriPenalty;
          adj.yakitoriMode = applied.yakitoriModeType;
        }
        resolvedRuleAdjustment = Object.keys(adj).length > 0 ? adj : null;
      } else {
        const frozenRuleId = `frozen_${sessionId}`;
        const frozenRule = {
          id: frozenRuleId,
          name: applied.ruleName,
          gameFormat: sessionFormat.code(),
          isPreset: false,
          startPoints: applied.startScoreAmount,
          returnPoints: applied.returnScoreAmount,
          uma: appliedUma,
          roundingUnit: applied.roundingUnitAmount,
          roundingMethod: applied.roundingUnitAmount === 100 ? 'none' : applied.roundingMethodType,
          tieRule: applied.tieRuleType,
          tobiEnabled: Boolean(applied.tobiEnabled),
          tobiBonus: appliedTobiBonus,
          hakoshita: Boolean(applied.hakoshita),
          yakitoriEnabled: Boolean(applied.yakitoriEnabled),
          yakitoriPenalty: appliedYakitoriPenalty,
          yakitoriMode: applied.yakitoriModeType,
        };
        const existingFrozenIdx = ruleRecords.findIndex((r) => r.id === frozenRuleId);
        if (existingFrozenIdx >= 0) {
          ruleRecords[existingFrozenIdx] = frozenRule;
        } else {
          ruleRecords.push(frozenRule);
        }
        ruleById.set(frozenRuleId, frozenRule);
        resolvedRuleId = frozenRuleId;
        resolvedRuleAdjustment = null;
      }
    }

    const sessionRecord = {
      id: sessionId,
      date: cloudSession.gameDate,
      gameFormat: sessionFormat.code(),
      memo: typeof cloudSession.memoText === 'string' ? cloudSession.memoText : '',
      inputMode: cloudSession.inputModeType,
      ruleId: resolvedRuleId,
      ruleAdjustment: resolvedRuleAdjustment,
      rate: cloudSession.pointRateAmount,
      chipPrice: cloudSession.chipRateAmount,
      feeSplitMode: cloudSession.tableFeeSplitType,
    };

    const slotToPlayerId = new Map();
    const participantRecords = [];
    const sortedParticipants = [...cloudSession.participants].sort((a, b) => a.slotNo - b.slotNo);
    for (let idx = 0; idx < sortedParticipants.length; idx += 1) {
      const part = sortedParticipants[idx];
      const localPlayerId = this.resolveLocalPlayerIdForParticipant(sessionId, part, {
        currentUserId,
      });
      if (!playerById.has(localPlayerId)) {
        let resolvedDisplayName = part.displayName;
        if (part.participantType === 'USER') {
          const matchedFriend = this.#friends.find(
            (f) =>
              f.friendStatus === 'ACCEPTED' &&
              f.counterpartUser &&
              f.counterpartUser.userId === localPlayerId
          );
          if (matchedFriend) {
            resolvedDisplayName =
              matchedFriend.counterpartAliasName !== null &&
              matchedFriend.counterpartAliasName !== undefined
                ? matchedFriend.counterpartAliasName
                : matchedFriend.counterpartUser.displayName;
          }
        }
        playerById.set(localPlayerId, {
          id: localPlayerId,
          name: allocateUniqueName(resolvedDisplayName),
        });
      }
      slotToPlayerId.set(part.slotNo, localPlayerId);
      participantRecords.push({
        sessionId,
        playerId: localPlayerId,
        orderIndex: idx,
        chips: part.chipDeltaCount,
        feePaid: part.tableFeePaidAmount,
        manualFeeShare: part.manualTableFeeAmount,
      });
    }

    const halfGameRecords = [];
    const halfGameEntryRecords = [];
    const sortedHalfGames = [...cloudSession.halfGames].sort((a, b) => a.halfGameNo - b.halfGameNo);
    for (let i = 0; i < sortedHalfGames.length; i += 1) {
      const hg = sortedHalfGames[i];
      halfGameRecords.push({
        id: hg.halfGameId,
        sessionId,
        gameNumber: hg.halfGameNo,
      });
      for (let j = 0; j < hg.entries.length; j += 1) {
        const entry = hg.entries[j];
        const entryPlayerId = slotToPlayerId.get(entry.slotNo);
        if (!entryPlayerId) {
          throw new Error(`半荘明細のスロット番号が参加者に存在しない: slot=${String(entry.slotNo)}`);
        }
        if (cloudSession.inputModeType === 'raw') {
          const bustedBy =
            entry.tobiTargetSlotNo !== null && entry.tobiTargetSlotNo !== undefined
              ? (slotToPlayerId.get(entry.tobiTargetSlotNo) ?? null)
              : null;
          if (
            entry.tobiTargetSlotNo !== null &&
            entry.tobiTargetSlotNo !== undefined &&
            bustedBy === null
          ) {
            throw new Error(
              `飛ばし相手のスロット番号が参加者に存在しない: slot=${String(entry.tobiTargetSlotNo)}`
            );
          }
          halfGameEntryRecords.push({
            halfGameId: hg.halfGameId,
            playerId: entryPlayerId,
            seatOrder: entry.tiePriorityOrder,
            rawScore: entry.rawScoreAmount,
            bustedBy,
            yakitori: Boolean(entry.yakitori),
          });
        } else {
          halfGameEntryRecords.push({
            halfGameId: hg.halfGameId,
            playerId: entryPlayerId,
            seatOrder: entry.tiePriorityOrder,
            rawScore: null,
            directPoint: requireTenthPointNumber(entry.directPointTenth, '直接入力ポイント'),
            bustedBy: null,
            yakitori: false,
          });
        }
      }
    }

    const settledTransferRecords = [];
    for (const tr of cloudSession.settledTransfers ?? []) {
      const fromPlayerId = slotToPlayerId.get(tr.fromSlotNo);
      const toPlayerId = slotToPlayerId.get(tr.toSlotNo);
      if (!fromPlayerId || !toPlayerId) {
        throw new Error(
          `ポイント移動完了のスロット番号が参加者に存在しない: ${String(tr.fromSlotNo)}->${String(tr.toSlotNo)}`
        );
      }
      settledTransferRecords.push({
        sessionId,
        fromPlayerId,
        toPlayerId,
        amount: tr.transferAmount,
      });
    }

    return {
      sessionRecord,
      participantRecords,
      halfGameRecords,
      halfGameEntryRecords,
      settledTransferRecords,
    };
  }

  /**
   * サーバーから取得した単一対局スナップショット（`BootstrapSessionItem`）を、
   * ローカル `JanboStore` へ2段階整合性検証付きで反映し、`#sessionsMeta` を最新化する。
   * @param {import('../domain/JanboStore.js').JanboStore} store 反映先ローカルストア
   * @param {object} cloudSession クラウド単一対局スナップショット
   * @returns {{ sessionId: string, lockVersion: number, shareScopeType: string }} 反映結果
   */
  applySessionSnapshotToStore(store, cloudSession) {
    if (
      !store ||
      typeof store.exportJson !== 'function' ||
      typeof store.importJson !== 'function'
    ) {
      throw new Error('反映先の JanboStore が不正です。');
    }

    const currentData = JSON.parse(store.exportJson());
    const playerById = new Map();
    const usedNames = new Set();
    for (let i = 0; i < currentData.players.length; i += 1) {
      const p = currentData.players[i];
      playerById.set(p.id, { ...p });
      usedNames.add(p.name);
    }

    const ruleRecords = currentData.rules.map((r) => JSON.parse(JSON.stringify(r)));
    const ruleById = new Map();
    for (let i = 0; i < ruleRecords.length; i += 1) {
      ruleById.set(ruleRecords[i].id, ruleRecords[i]);
    }

    const converted = this.convertCloudSessionToLocalRecords(cloudSession, {
      playerById,
      usedNames,
      ruleRecords,
      ruleById,
    });

    const sessionId = cloudSession.gameSessionId;
    const removedHalfGameIds = new Set(
      currentData.halfGames.filter((hg) => hg.sessionId === sessionId).map((hg) => hg.id)
    );
    const nextSessions = [];
    let replaced = false;
    for (let i = 0; i < currentData.sessions.length; i += 1) {
      if (currentData.sessions[i].id === sessionId) {
        nextSessions.push(converted.sessionRecord);
        replaced = true;
      } else {
        nextSessions.push(currentData.sessions[i]);
      }
    }
    if (!replaced) {
      nextSessions.unshift(converted.sessionRecord);
    }

    const nextPayload = {
      version: 1,
      currentSessionId: currentData.currentSessionId ?? sessionId,
      currentFreeSessionId: currentData.currentFreeSessionId ?? null,
      selfPlayerId: currentData.selfPlayerId ?? null,
      players: [...playerById.values()],
      rules: ruleRecords,
      sessions: nextSessions,
      sessionParticipants: [
        ...currentData.sessionParticipants.filter((p) => p.sessionId !== sessionId),
        ...converted.participantRecords,
      ],
      halfGames: [
        ...currentData.halfGames.filter((hg) => hg.sessionId !== sessionId),
        ...converted.halfGameRecords,
      ],
      halfGameEntries: [
        ...currentData.halfGameEntries.filter((e) => !removedHalfGameIds.has(e.halfGameId)),
        ...converted.halfGameEntryRecords,
      ],
      settledTransfers: [
        ...currentData.settledTransfers.filter((tr) => tr.sessionId !== sessionId),
        ...converted.settledTransferRecords,
      ],
      freeRules: currentData.freeRules ?? [],
      freeSessions: currentData.freeSessions ?? [],
      freeGames: currentData.freeGames ?? [],
    };

    store.importJson(JSON.stringify(nextPayload), { confirmed: true });
    this.recordSessionMeta(cloudSession);

    return {
      sessionId,
      lockVersion: cloudSession.lockVersion,
      shareScopeType: cloudSession.shareScopeType,
    };
  }

  /**
   * 論理削除確定や `410 Gone` 時に、対象対局をローカル `JanboStore` および `#sessionsMeta` から除去する。
   * @param {import('../domain/JanboStore.js').JanboStore} store 対象ローカルストア
   * @param {string} gameSessionId 除去対象の対局セッション ID
   * @returns {boolean} ローカルストアから削除された場合 `true`
   */
  removeSessionFromStore(store, gameSessionId) {
    if (!store || typeof store.sessions !== 'function' || typeof store.removeSession !== 'function') {
      throw new Error('操作対象の JanboStore が不正です。');
    }
    if (typeof gameSessionId !== 'string' || gameSessionId.trim().length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    const targetId = gameSessionId.trim();
    this.#sessionsMeta.delete(targetId);
    if (store.sessions().has(targetId)) {
      store.removeSession(targetId);
      return true;
    }
    return false;
  }

  /**
   * 単一のクラウドフリー対局スナップショット（`BootstrapFreeSessionItem`）を、ローカル `JanboStore` 互換の2ストアレコード群へ変換する。
   * @param {object} cloudFreeSession クラウド単一フリー対局スナップショット
   * @returns {{ freeSessionRecord: object, freeGameRecords: Array<object> }} 変換済みローカルレコード群
   */
  convertCloudFreeSessionToLocalRecords(cloudFreeSession) {
    this.buildFreeSessionMetaRecord(cloudFreeSession);
    const freeSessionId = cloudFreeSession.freeSessionId;
    const sortedGames = [...cloudFreeSession.games].sort((a, b) => a.halfGameNo - b.halfGameNo);
    const freeGameRecords = sortedGames.map((g) => ({
      id: g.freeGameId,
      freeSessionId,
      gameNumber: g.halfGameNo,
      finishRank: g.finishRankNo,
      point: g.directPointTenth === 0 ? 0 : g.directPointTenth / 10,
    }));
    const freeSessionRecord = {
      id: freeSessionId,
      date: cloudFreeSession.gameDate,
      freeRuleId: cloudFreeSession.freeRuleId,
      appliedRuleName: cloudFreeSession.appliedRuleName,
      tablePlayerCount: cloudFreeSession.appliedTablePlayerCount,
      rate: cloudFreeSession.pointRateAmount,
      chipPrice: cloudFreeSession.chipRateAmount,
      gameFee: cloudFreeSession.gameFeeAmount,
      topPrizeFee: cloudFreeSession.topPrizeFeeAmount,
      chipDelta: Object.is(cloudFreeSession.chipDeltaCount, -0)
        ? 0
        : cloudFreeSession.chipDeltaCount,
      manualTotalFee: cloudFreeSession.manualTotalFeeAmount,
      memo: cloudFreeSession.memoText,
    };
    return {
      freeSessionRecord,
      freeGameRecords,
    };
  }

  /**
   * サーバーから取得した単一フリー対局スナップショット（`BootstrapFreeSessionItem`）を、
   * 既存のセット対局データおよび他フリー対局と整合させたままローカル `JanboStore` へ2段階検証付きで反映し、`#freeSessionsMeta` を最新化する。
   * @param {import('../domain/JanboStore.js').JanboStore} store 反映先ローカルストア
   * @param {object} cloudFreeSession クラウド単一フリー対局スナップショット
   * @returns {{ freeSessionId: string, lockVersion: number }} 反映結果
   */
  applyFreeSessionSnapshotToStore(store, cloudFreeSession) {
    if (
      !store ||
      typeof store.exportJson !== 'function' ||
      typeof store.importJson !== 'function'
    ) {
      throw new Error('反映先の JanboStore が不正です。');
    }

    const currentData = JSON.parse(store.exportJson());
    const converted = this.convertCloudFreeSessionToLocalRecords(cloudFreeSession);
    const freeSessionId = cloudFreeSession.freeSessionId;

    const existingFreeSessions = Array.isArray(currentData.freeSessions)
      ? currentData.freeSessions
      : [];
    const existingFreeGames = Array.isArray(currentData.freeGames) ? currentData.freeGames : [];

    const nextFreeSessions = [];
    let replaced = false;
    for (let i = 0; i < existingFreeSessions.length; i += 1) {
      if (existingFreeSessions[i].id === freeSessionId) {
        nextFreeSessions.push(converted.freeSessionRecord);
        replaced = true;
      } else {
        nextFreeSessions.push(existingFreeSessions[i]);
      }
    }
    if (!replaced) {
      nextFreeSessions.unshift(converted.freeSessionRecord);
    }

    const nextPayload = {
      version: 1,
      currentSessionId: currentData.currentSessionId ?? null,
      currentFreeSessionId: currentData.currentFreeSessionId ?? freeSessionId,
      selfPlayerId: currentData.selfPlayerId ?? null,
      players: currentData.players,
      rules: currentData.rules,
      sessions: currentData.sessions,
      sessionParticipants: currentData.sessionParticipants,
      halfGames: currentData.halfGames,
      halfGameEntries: currentData.halfGameEntries,
      settledTransfers: currentData.settledTransfers,
      freeRules: Array.isArray(currentData.freeRules) ? currentData.freeRules : [],
      freeSessions: nextFreeSessions,
      freeGames: [
        ...existingFreeGames.filter((fg) => fg.freeSessionId !== freeSessionId),
        ...converted.freeGameRecords,
      ],
    };

    store.importJson(JSON.stringify(nextPayload), { confirmed: true });
    this.recordFreeSessionMeta(cloudFreeSession);

    return {
      freeSessionId,
      lockVersion: cloudFreeSession.lockVersion,
    };
  }

  /**
   * 論理削除確定や `410 Gone` 時に、対象フリー対局をローカル `JanboStore` および `#freeSessionsMeta` から除去する。
   * @param {import('../domain/JanboStore.js').JanboStore} store 対象ローカルストア
   * @param {string} freeSessionId 除去対象のフリー対局セッション ID
   * @returns {boolean} ローカルストアから削除された場合 `true`
   */
  removeFreeSessionFromStore(store, freeSessionId) {
    if (
      !store ||
      typeof store.freeSessions !== 'function' ||
      typeof store.removeFreeSession !== 'function'
    ) {
      throw new Error('操作対象の JanboStore が不正です。');
    }
    if (typeof freeSessionId !== 'string' || freeSessionId.trim().length === 0) {
      throw new Error('freeSessionId は非空文字列である必要があります。');
    }
    const targetId = freeSessionId.trim();
    this.#freeSessionsMeta.delete(targetId);
    if (store.freeSessions().has(targetId)) {
      store.removeFreeSession(targetId);
      return true;
    }
    return false;
  }

  /**
   * クラウド `GET /api/v1/sync/bootstrap` 応答（セット関連および `freeRules`・`freeSessions`）をローカル `JanboStore` へ整合反映し、
   * クラウドメタデータを同期する。`pendingMutationQueue` または `protectedFreeSessionIds` で未送信変更が保持されているフリー対局は、
   * クラウド値で上書きせずローカルストア側の状態（ローカル編集・ローカル削除を含む）を保護する（`RULE-FREE-009` / `RULE-CLD-008`）。
   * @param {import('../domain/JanboStore.js').JanboStore} store 反映先ローカルストア
   * @param {object} bootstrap `GET /api/v1/sync/bootstrap` 応答オブジェクト
   * @param {{
   *   pendingMutationQueue?: { listForTargetType?: Function, list?: Function }|null,
   *   protectedFreeSessionIds?: Iterable<string>|null,
   *   preserveCurrentSelections?: boolean
   * }} [options] 保護・選択維持オプション
   * @returns {{
   *   sessionCount: number,
   *   freeRuleCount: number,
   *   freeSessionCount: number,
   *   protectedFreeSessionIds: string[]
   * }} 同期反映結果
   */
  applyBootstrapToStore(store, bootstrap, options = {}) {
    if (
      !store ||
      typeof store.exportJson !== 'function' ||
      typeof store.importJson !== 'function'
    ) {
      throw new Error('反映先の JanboStore が不正です。');
    }
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('applyBootstrapToStore のオプションはオブジェクトである必要があります。');
    }
    const {
      pendingMutationQueue = null,
      protectedFreeSessionIds = null,
      preserveCurrentSelections = false,
    } = options;

    if (
      !bootstrap ||
      typeof bootstrap !== 'object' ||
      !Array.isArray(bootstrap.guestClaims) ||
      !Number.isSafeInteger(bootstrap.pendingApprovalCount) ||
      bootstrap.pendingApprovalCount < 0
    ) {
      throw new Error('bootstrap データの必須構造が欠落している');
    }

    const currentData = JSON.parse(store.exportJson());
    const nextPayload = JSON.parse(this.buildLocalStoreJsonFromBootstrap(bootstrap));

    /** @type {Set<string>} */
    const protectedFreeIdSet = new Set();
    /** @type {Set<string>} */
    const pendingDeletedFreeIdSet = new Set();

    if (pendingMutationQueue !== null && pendingMutationQueue !== undefined) {
      if (
        typeof pendingMutationQueue !== 'object' ||
        (typeof pendingMutationQueue.listForTargetType !== 'function' &&
          typeof pendingMutationQueue.list !== 'function')
      ) {
        throw new Error(
          'pendingMutationQueue は listForTargetType または list メソッドを持つオブジェクトである必要があります。'
        );
      }
      const pendingFreeItems =
        typeof pendingMutationQueue.listForTargetType === 'function'
          ? pendingMutationQueue.listForTargetType('free-session')
          : pendingMutationQueue.list().filter((item) => item.targetType === 'free-session');
      for (let i = 0; i < pendingFreeItems.length; i += 1) {
        const item = pendingFreeItems[i];
        protectedFreeIdSet.add(item.sessionId);
        if (item.commandType === 'DELETE_SESSION') {
          pendingDeletedFreeIdSet.add(item.sessionId);
        }
      }
    }

    if (protectedFreeSessionIds !== null && protectedFreeSessionIds !== undefined) {
      for (const rawId of protectedFreeSessionIds) {
        if (typeof rawId !== 'string' || rawId.trim().length === 0) {
          throw new Error('protectedFreeSessionIds には非空文字列のみ指定できます。');
        }
        protectedFreeIdSet.add(rawId.trim());
      }
    }

    if (protectedFreeIdSet.size > 0) {
      const localFreeSessions = Array.isArray(currentData.freeSessions)
        ? currentData.freeSessions
        : [];
      const localFreeGames = Array.isArray(currentData.freeGames) ? currentData.freeGames : [];
      const localFreeSessionById = new Map();
      for (let i = 0; i < localFreeSessions.length; i += 1) {
        localFreeSessionById.set(localFreeSessions[i].id, localFreeSessions[i]);
      }

      const mergedFreeSessions = nextPayload.freeSessions.filter(
        (fs) => !protectedFreeIdSet.has(fs.id)
      );
      const mergedFreeGames = nextPayload.freeGames.filter(
        (fg) => !protectedFreeIdSet.has(fg.freeSessionId)
      );

      for (const protectedId of protectedFreeIdSet) {
        const localSession = localFreeSessionById.get(protectedId) ?? null;
        if (localSession !== null) {
          mergedFreeSessions.unshift(localSession);
          for (let i = 0; i < localFreeGames.length; i += 1) {
            if (localFreeGames[i].freeSessionId === protectedId) {
              mergedFreeGames.push(localFreeGames[i]);
            }
          }
        } else if (!pendingDeletedFreeIdSet.has(protectedId)) {
          // ローカルに存在せず削除キューもない保護対象は、bootstrap 側の最新をそのまま維持しない（既に除外済み）
        }
      }

      nextPayload.freeSessions = mergedFreeSessions;
      nextPayload.freeGames = mergedFreeGames;
    }

    if (
      preserveCurrentSelections &&
      currentData.currentSessionId &&
      nextPayload.sessions.some((s) => s.id === currentData.currentSessionId)
    ) {
      nextPayload.currentSessionId = currentData.currentSessionId;
    }

    if (
      preserveCurrentSelections &&
      currentData.currentFreeSessionId &&
      nextPayload.freeSessions.some((fs) => fs.id === currentData.currentFreeSessionId)
    ) {
      nextPayload.currentFreeSessionId = currentData.currentFreeSessionId;
    } else if (
      nextPayload.currentFreeSessionId !== null &&
      !nextPayload.freeSessions.some((fs) => fs.id === nextPayload.currentFreeSessionId)
    ) {
      nextPayload.currentFreeSessionId =
        nextPayload.freeSessions.length > 0 ? nextPayload.freeSessions[0].id : null;
    }

    store.importJson(JSON.stringify(nextPayload), { confirmed: true });
    this.applyBootstrapMetadata(bootstrap);

    return {
      sessionCount: nextPayload.sessions.length,
      freeRuleCount: nextPayload.freeRules.length,
      freeSessionCount: nextPayload.freeSessions.length,
      protectedFreeSessionIds: [...protectedFreeIdSet],
    };
  }

  // =========================================================================
  // Phase 2 API: 台帳（ゲスト・計算ルール）CRUD
  // =========================================================================

  /**
   * 本人所有のゲスト台帳一覧（`GET /api/v1/guests`）を取得し `#guestsMeta` を同期する。
   * @returns {Promise<{ guests: Array<object> }>} ゲスト台帳一覧
   */
  async listGuests() {
    const result = await this.requestJson({
      method: 'GET',
      pathname: '/api/v1/guests',
      requiresAuth: true,
    });
    if (!Array.isArray(result.guests)) {
      throw new Error('ゲスト台帳一覧応答の形式が不正です。');
    }
    this.#guestsMeta.clear();
    for (let i = 0; i < result.guests.length; i += 1) {
      this.recordGuestMeta(result.guests[i]);
    }
    return { guests: this.guestsMeta() };
  }

  /**
   * 本人のゲスト台帳へ新規ゲストを1件登録（`POST /api/v1/guests`）し `#guestsMeta` へ反映する。
   * @param {{ guestPlayerId?: string|null, playerName: string }} params 登録パラメータ
   * @returns {Promise<{ guest: object }>} 作成されたゲスト
   */
  async createGuest(params) {
    this.assertCloudAvailable();
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('ゲスト登録パラメータはオブジェクトである必要があります。');
    }
    const playerName = typeof params.playerName === 'string' ? params.playerName.trim() : '';
    if (playerName.length === 0 || playerName.length > 16) {
      throw new Error('ゲスト名は1文字以上16文字以下で入力してください。');
    }
    const body = { playerName };
    if (params.guestPlayerId !== undefined && params.guestPlayerId !== null) {
      if (typeof params.guestPlayerId !== 'string' || params.guestPlayerId.trim().length === 0) {
        throw new Error('guestPlayerId は非空文字列である必要があります。');
      }
      body.guestPlayerId = params.guestPlayerId.trim();
    }
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/guests',
      body,
      requiresAuth: true,
    });
    if (!result.guest || typeof result.guest !== 'object') {
      throw new Error('ゲスト登録応答の形式が不正です。');
    }
    this.recordGuestMeta(result.guest);
    return { guest: JSON.parse(JSON.stringify(result.guest)) };
  }

  /**
   * 楽観ロック付きでゲスト名を更新（`PATCH /api/v1/guests/:guestPlayerId`）し `#guestsMeta` へ反映する。
   * @param {string} guestPlayerId 更新対象ゲスト ID
   * @param {{ playerName: string, baseVersion: number }} params 更新パラメータ
   * @returns {Promise<{ guest: object }>} 更新後ゲスト
   */
  async updateGuest(guestPlayerId, params) {
    this.assertCloudAvailable();
    const targetId = typeof guestPlayerId === 'string' ? guestPlayerId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('guestPlayerId は非空文字列である必要があります。');
    }
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('ゲスト更新パラメータはオブジェクトである必要があります。');
    }
    const playerName = typeof params.playerName === 'string' ? params.playerName.trim() : '';
    if (playerName.length === 0 || playerName.length > 16) {
      throw new Error('ゲスト名は1文字以上16文字以下で入力してください。');
    }
    if (!Number.isSafeInteger(params.baseVersion) || params.baseVersion < 1) {
      throw new Error('ゲスト更新の楽観ロックバージョンが不正です。');
    }
    try {
      const result = await this.requestJson({
        method: 'PATCH',
        pathname: `/api/v1/guests/${encodeURIComponent(targetId)}`,
        body: {
          playerName,
          baseVersion: params.baseVersion,
        },
        requiresAuth: true,
      });
      if (!result.guest || typeof result.guest !== 'object') {
        throw new Error('ゲスト更新応答の形式が不正です。');
      }
      this.recordGuestMeta(result.guest);
      return { guest: JSON.parse(JSON.stringify(result.guest)) };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.guest) {
        this.recordGuestMeta(err.details.guest);
      }
      throw err;
    }
  }

  /**
   * ゲストを台帳から物理削除（`DELETE /api/v1/guests/:guestPlayerId`）し `#guestsMeta` から除去する。
   * @param {string} guestPlayerId 削除対象ゲスト ID
   * @param {number|null} [baseVersion] 任意の楽観ロックバージョン
   * @returns {Promise<{ deleted: true, guestPlayerId: string }>} 削除確定結果
   */
  async deleteGuest(guestPlayerId, baseVersion = null) {
    this.assertCloudAvailable();
    const targetId = typeof guestPlayerId === 'string' ? guestPlayerId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('guestPlayerId は非空文字列である必要があります。');
    }
    if (baseVersion !== null && (!Number.isSafeInteger(baseVersion) || baseVersion < 1)) {
      throw new Error('ゲスト削除の楽観ロックバージョンが不正です。');
    }
    const body = baseVersion !== null ? { baseVersion } : undefined;
    try {
      const result = await this.requestJson({
        method: 'DELETE',
        pathname: `/api/v1/guests/${encodeURIComponent(targetId)}`,
        body,
        requiresAuth: true,
      });
      if (result.deleted !== true || result.guestPlayerId !== targetId) {
        throw new Error('ゲスト削除応答の形式が不正です。');
      }
      this.#guestsMeta.delete(targetId);
      return {
        deleted: true,
        guestPlayerId: targetId,
      };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.guest) {
        this.recordGuestMeta(err.details.guest);
      }
      throw err;
    }
  }

  /**
   * 本人所有の計算ルール台帳一覧（`GET /api/v1/rules`）を取得し `#rulesMeta` を同期する。
   * @returns {Promise<{ rules: Array<object> }>} 計算ルール一覧
   */
  async listRules() {
    const result = await this.requestJson({
      method: 'GET',
      pathname: '/api/v1/rules',
      requiresAuth: true,
    });
    if (!Array.isArray(result.rules)) {
      throw new Error('計算ルール一覧応答の形式が不正です。');
    }
    this.#rulesMeta.clear();
    for (let i = 0; i < result.rules.length; i += 1) {
      this.recordRuleMeta(result.rules[i]);
    }
    return { rules: this.rulesMeta() };
  }

  /**
   * クラウド REST API へ送信する計算ルールペイロード（`createRule` / `updateRule` / `baseRule`）の対局形式およびウマ配列制約を一貫検証する。
   * `FOUR_PLAYER` は4要素すべて有限数値、`THREE_PLAYER` は先頭3要素が有限数値かつ第4要素 `null` の4要素配列を必須とする。
   * `updateRule` で `gameFormatType` が省略された場合は `fallbackGameFormatType`（`#rulesMeta` から解決した既存形式）を基準に検証する。
   * @param {unknown} rulePayload 検証対象の計算ルールペイロード
   * @param {{
   *   label?: string,
   *   requireGameFormatType?: boolean,
   *   fallbackGameFormatType?: string|null
   * }} [options] 検証オプション
   * @returns {GameFormat|null} 解決された対局形式区分（形式省略かつメタデータ不在時は `null`）
   */
  validateCloudRulePayload(rulePayload, options = {}) {
    const {
      label = '計算ルール',
      requireGameFormatType = true,
      fallbackGameFormatType = null,
    } = options;
    if (!rulePayload || typeof rulePayload !== 'object' || Array.isArray(rulePayload)) {
      throw new Error(`${label} パラメータはオブジェクトである必要があります。`);
    }

    /** @type {GameFormat|null} */
    let format = null;
    if (Object.prototype.hasOwnProperty.call(rulePayload, 'gameFormatType')) {
      format = GameFormat.of(rulePayload.gameFormatType);
    } else if (requireGameFormatType) {
      format = GameFormat.of(rulePayload.gameFormatType);
    } else if (fallbackGameFormatType !== null && fallbackGameFormatType !== undefined) {
      format = GameFormat.of(fallbackGameFormatType);
    }

    if (!Array.isArray(rulePayload.uma) || rulePayload.uma.length !== 4) {
      throw new Error(`${label} のウマは4要素配列である必要があります。`);
    }
    for (let i = 0; i < 3; i += 1) {
      if (typeof rulePayload.uma[i] !== 'number' || !Number.isFinite(rulePayload.uma[i])) {
        throw new Error(`${label} のウマ${i + 1}位は有限数値である必要があります。`);
      }
    }
    if (format !== null) {
      if (format.isThreePlayer()) {
        if (rulePayload.uma[3] !== null) {
          throw new Error(`${label}（3人用）のウマは [1位, 2位, 3位, null] の4要素配列である必要があります。`);
        }
      } else if (typeof rulePayload.uma[3] !== 'number' || !Number.isFinite(rulePayload.uma[3])) {
        throw new Error(`${label}（4人用）のウマ4位は有限数値である必要があります。`);
      }
    } else if (
      rulePayload.uma[3] !== null &&
      (typeof rulePayload.uma[3] !== 'number' || !Number.isFinite(rulePayload.uma[3]))
    ) {
      throw new Error(`${label} のウマ4位は有限数値または null である必要があります。`);
    }

    return format;
  }

  /**
   * 本人の計算ルール台帳の先頭へ新規計算ルールを登録（`POST /api/v1/rules`）し `#rulesMeta` を同期する。
   * @param {object} rulePayload 計算ルール仕様オブジェクト
   * @returns {Promise<{ rule: object }>} 作成された計算ルール
   */
  async createRule(rulePayload) {
    this.assertCloudAvailable();
    this.validateCloudRulePayload(rulePayload, {
      label: '計算ルール登録',
      requireGameFormatType: true,
    });
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/rules',
      body: rulePayload,
      requiresAuth: true,
    });
    if (!result.rule || typeof result.rule !== 'object') {
      throw new Error('計算ルール登録応答の形式が不正です。');
    }
    for (const [id, existing] of this.#rulesMeta.entries()) {
      if (id !== result.rule.scoringRuleId && Number.isSafeInteger(existing.displayOrder)) {
        existing.displayOrder += 1;
      }
    }
    this.recordRuleMeta(result.rule);
    return { rule: JSON.parse(JSON.stringify(result.rule)) };
  }

  /**
   * 楽観ロック付きで計算ルールを更新（`PATCH /api/v1/rules/:scoringRuleId`）し `#rulesMeta` を同期する。
   * @param {string} scoringRuleId 更新対象計算ルール ID
   * @param {object} rulePayload 更新仕様オブジェクト（`baseVersion` 必須）
   * @returns {Promise<{ rule: object }>} 更新後計算ルール
   */
  async updateRule(scoringRuleId, rulePayload) {
    this.assertCloudAvailable();
    const targetId = typeof scoringRuleId === 'string' ? scoringRuleId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('scoringRuleId は非空文字列である必要があります。');
    }
    if (!rulePayload || typeof rulePayload !== 'object' || Array.isArray(rulePayload)) {
      throw new Error('計算ルール更新パラメータはオブジェクトである必要があります。');
    }
    if (!Number.isSafeInteger(rulePayload.baseVersion) || rulePayload.baseVersion < 1) {
      throw new Error('計算ルール更新の楽観ロックバージョンが不正です。');
    }
    const existingMeta = this.#rulesMeta.get(targetId) ?? null;
    this.validateCloudRulePayload(rulePayload, {
      label: '計算ルール更新',
      requireGameFormatType: false,
      fallbackGameFormatType: existingMeta ? existingMeta.gameFormatType : null,
    });
    try {
      const result = await this.requestJson({
        method: 'PATCH',
        pathname: `/api/v1/rules/${encodeURIComponent(targetId)}`,
        body: rulePayload,
        requiresAuth: true,
      });
      if (!result.rule || typeof result.rule !== 'object') {
        throw new Error('計算ルール更新応答の形式が不正です。');
      }
      this.recordRuleMeta(result.rule);
      return { rule: JSON.parse(JSON.stringify(result.rule)) };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.rule) {
        this.recordRuleMeta(err.details.rule);
      }
      throw err;
    }
  }

  /**
   * 計算ルールを台帳から物理削除（`DELETE /api/v1/rules/:scoringRuleId`）し `#rulesMeta` から除去する。
   * @param {string} scoringRuleId 削除対象計算ルール ID
   * @param {number|null} [baseVersion] 任意の楽観ロックバージョン
   * @returns {Promise<{ deleted: true, scoringRuleId: string }>} 削除確定結果
   */
  async deleteRule(scoringRuleId, baseVersion = null) {
    this.assertCloudAvailable();
    const targetId = typeof scoringRuleId === 'string' ? scoringRuleId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('scoringRuleId は非空文字列である必要があります。');
    }
    if (baseVersion !== null && (!Number.isSafeInteger(baseVersion) || baseVersion < 1)) {
      throw new Error('計算ルール削除の楽観ロックバージョンが不正です。');
    }
    const body = baseVersion !== null ? { baseVersion } : undefined;
    try {
      const result = await this.requestJson({
        method: 'DELETE',
        pathname: `/api/v1/rules/${encodeURIComponent(targetId)}`,
        body,
        requiresAuth: true,
      });
      if (result.deleted !== true || result.scoringRuleId !== targetId) {
        throw new Error('計算ルール削除応答の形式が不正です。');
      }
      this.#rulesMeta.delete(targetId);
      return {
        deleted: true,
        scoringRuleId: targetId,
      };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.rule) {
        this.recordRuleMeta(err.details.rule);
      }
      throw err;
    }
  }

  // =========================================================================
  // Phase 2 API: クラウド対局 CRUD・更新コマンド
  // =========================================================================

  /**
   * ログイン本人が参照可能な全 ACTIVE 対局一覧（`GET /api/v1/sessions`）を取得する。
   * `syncMetadata === true`（既定）時は全件検証後に `#sessionsMeta` を最新一覧へ同期し、
   * `syncMetadata === false` 時は `#sessionsMeta` を一切変更せず厳格検証済みのコピーのみ返却する。
   * @param {{ syncMetadata?: boolean }} [options] 取得オプション
   * @returns {Promise<{ sessions: Array<object> }>} 対局一覧
   */
  async listSessions(options = {}) {
    if (options !== null && typeof options !== 'object') {
      throw new Error('listSessions のオプションはオブジェクトである必要があります。');
    }
    const syncMetadata = options?.syncMetadata !== undefined ? options.syncMetadata : true;
    if (typeof syncMetadata !== 'boolean') {
      throw new Error(`syncMetadata は真偽値である必要があります: ${String(syncMetadata)}`);
    }
    const result = await this.requestJson({
      method: 'GET',
      pathname: '/api/v1/sessions',
      requiresAuth: true,
    });
    if (!Array.isArray(result.sessions)) {
      throw new Error('対局一覧応答の形式が不正です。');
    }
    const validatedMetas = [];
    for (let i = 0; i < result.sessions.length; i += 1) {
      validatedMetas.push(this.buildSessionMetaRecord(result.sessions[i]));
    }
    if (syncMetadata) {
      this.#sessionsMeta.clear();
      for (let i = 0; i < validatedMetas.length; i += 1) {
        this.#sessionsMeta.set(validatedMetas[i].gameSessionId, validatedMetas[i]);
      }
    }
    return { sessions: JSON.parse(JSON.stringify(result.sessions)) };
  }

  /**
   * 新規クラウド対局を `mutationId` 冪等で作成（`POST /api/v1/sessions`）し `#sessionsMeta` へ反映する。
   * @param {object} command 対局作成コマンドオブジェクト
   * @returns {Promise<{ mutationId: string, session: object }>} 作成確定結果
   */
  async createSession(command) {
    this.assertCloudAvailable();
    if (!command || typeof command !== 'object' || Array.isArray(command)) {
      throw new Error('対局作成パラメータはオブジェクトである必要があります。');
    }
    GameFormat.of(command.gameFormatType);
    if (command.baseRule !== undefined && command.baseRule !== null) {
      this.validateCloudRulePayload(command.baseRule, {
        label: 'baseRule',
        requireGameFormatType: true,
      });
    }
    const mutationId =
      typeof command.mutationId === 'string' && command.mutationId.trim().length > 0
        ? command.mutationId.trim()
        : this.generateMutationId();
    const payload = {
      ...command,
      mutationId,
    };
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/sessions',
      body: payload,
      requiresAuth: true,
    });
    if (typeof result.mutationId !== 'string' || !result.session || typeof result.session !== 'object') {
      throw new Error('対局作成応答の形式が不正です。');
    }
    this.recordSessionMeta(result.session);
    return JSON.parse(JSON.stringify(result));
  }

  /**
   * 単一対局の詳細スナップショット（`GET /api/v1/sessions/:id`）を取得し `#sessionsMeta` を最新化する。
   * @param {string} gameSessionId 対象対局セッション ID
   * @returns {Promise<{ session: object }>} 対局詳細
   */
  async getSession(gameSessionId) {
    this.assertCloudAvailable();
    const targetId = typeof gameSessionId === 'string' ? gameSessionId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    const result = await this.requestJson({
      method: 'GET',
      pathname: `/api/v1/sessions/${encodeURIComponent(targetId)}`,
      requiresAuth: true,
    });
    if (!result.session || typeof result.session !== 'object') {
      throw new Error('対局詳細応答の形式が不正です。');
    }
    this.recordSessionMeta(result.session);
    return { session: JSON.parse(JSON.stringify(result.session)) };
  }

  /**
   * 対局更新コマンド（`POST /api/v1/sessions/:id/mutations`）を `baseVersion`・`mutationId` 付きで送信する。
   * `409 Conflict` 受信時は `RULE-CLD-009` に従い `#sessionsMeta` を自動上書きせず、詳細付きエラーをそのまま送出する。
   * @param {string} gameSessionId 対象対局セッション ID
   * @param {{
   *   mutationId?: string,
   *   baseVersion: number,
   *   commandType: string,
   *   payload?: object|null
   * }} command 更新コマンド
   * @returns {Promise<object>} 更新確定結果または論理削除確定結果
   */
  async mutateSession(gameSessionId, command) {
    this.assertCloudAvailable();
    const targetId = typeof gameSessionId === 'string' ? gameSessionId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    if (!command || typeof command !== 'object' || Array.isArray(command)) {
      throw new Error('対局更新コマンドはオブジェクトである必要があります。');
    }
    const commandType =
      typeof command.commandType === 'string' ? command.commandType.trim() : '';
    if (commandType.length === 0) {
      throw new Error('commandType は非空文字列である必要があります。');
    }
    if (!Number.isSafeInteger(command.baseVersion) || command.baseVersion < 1) {
      throw new Error('対局更新の baseVersion は 1 以上の整数である必要があります。');
    }
    const mutationId =
      typeof command.mutationId === 'string' && command.mutationId.trim().length > 0
        ? command.mutationId.trim()
        : this.generateMutationId();

    const body = {
      mutationId,
      baseVersion: command.baseVersion,
      commandType,
    };
    if (command.payload !== undefined && command.payload !== null) {
      if (typeof command.payload !== 'object' || Array.isArray(command.payload)) {
        throw new Error('payload はオブジェクトまたは null である必要があります。');
      }
      if (commandType === 'UPDATE_SETTINGS') {
        if (Object.prototype.hasOwnProperty.call(command.payload, 'gameFormatType')) {
          GameFormat.of(command.payload.gameFormatType);
        }
        if (command.payload.baseRule !== undefined && command.payload.baseRule !== null) {
          this.validateCloudRulePayload(command.payload.baseRule, {
            label: 'UPDATE_SETTINGS の baseRule',
            requireGameFormatType: true,
          });
        }
      }
      body.payload = command.payload;
    }

    const result = await this.requestJson({
      method: 'POST',
      pathname: `/api/v1/sessions/${encodeURIComponent(targetId)}/mutations`,
      body,
      requiresAuth: true,
    });

    if (result.commandType === 'DELETE_SESSION' && result.deleted === true) {
      this.#sessionsMeta.delete(targetId);
      return JSON.parse(JSON.stringify(result));
    }
    if (!result.session || typeof result.session !== 'object' || !Number.isSafeInteger(result.lockVersion)) {
      throw new Error('対局更新応答の形式が不正です。');
    }
    this.recordSessionMeta(result.session);
    return JSON.parse(JSON.stringify(result));
  }

  // =========================================================================
  // Phase 2 API: フレンド管理・ブロック
  // =========================================================================

  /**
   * フレンド関係一覧（`GET /api/v1/friends`）を取得し `#friends` および `#pendingApprovalCount` を同期する。
   * @returns {Promise<{ friends: Array<object>, pendingIncomingCount: number }>} フレンド一覧応答
   */
  async listFriends() {
    const result = await this.requestJson({
      method: 'GET',
      pathname: '/api/v1/friends',
      requiresAuth: true,
    });
    if (
      !Array.isArray(result.friends) ||
      !Number.isSafeInteger(result.pendingIncomingCount) ||
      result.pendingIncomingCount < 0
    ) {
      throw new Error('フレンド一覧応答の形式が不正です。');
    }
    this.#friends = JSON.parse(JSON.stringify(result.friends));
    this.recalculatePendingApprovalCount();
    return {
      friends: this.friends(),
      pendingIncomingCount: result.pendingIncomingCount,
    };
  }

  /**
   * フレンドコード完全一致検索（`GET /api/v1/friends?friendCode=...`）を実行する。
   * @param {string} friendCode 8文字英数字のフレンドコード
   * @returns {Promise<{ user: object, isSelf: boolean, relationStatus: string|null, relation: object|null }>} 検索結果
   */
  async searchUserByFriendCode(friendCode) {
    this.assertCloudAvailable();
    const code = typeof friendCode === 'string' ? friendCode.trim() : '';
    if (code.length === 0) {
      throw new Error('フレンドコードを入力してください。');
    }
    const result = await this.requestJson({
      method: 'GET',
      pathname: `/api/v1/friends?friendCode=${encodeURIComponent(code)}`,
      requiresAuth: true,
    });
    if (!result.user || typeof result.user !== 'object' || typeof result.isSelf !== 'boolean') {
      throw new Error('フレンド検索応答の形式が不正です。');
    }
    return JSON.parse(JSON.stringify(result));
  }

  /**
   * フレンドコード指定でフレンド申請または再申請（`POST /api/v1/friends/requests`）を実行し `#friends` へ反映する。
   * @param {string} friendCode 相手のフレンドコード
   * @returns {Promise<{ friend: object }>} 登録されたフレンド関係
   */
  async sendFriendRequest(friendCode) {
    this.assertCloudAvailable();
    const code = typeof friendCode === 'string' ? friendCode.trim() : '';
    if (code.length === 0) {
      throw new Error('フレンドコードを入力してください。');
    }
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/friends/requests',
      body: { friendCode: code },
      requiresAuth: true,
    });
    if (!result.friend || typeof result.friend !== 'object') {
      throw new Error('フレンド申請応答の形式が不正です。');
    }
    this.upsertFriendMeta(result.friend);
    return { friend: JSON.parse(JSON.stringify(result.friend)) };
  }

  /**
   * 自己宛てフレンド申請の承認または拒否（`POST /api/v1/friends/requests/:requesterId/respond`）を実行する。
   * @param {string} requesterId 申請元ユーザー ID
   * @param {'APPROVE'|'REJECT'} action 応答区分
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<{ friend: object }>} 更新後フレンド関係
   */
  async respondFriendRequest(requesterId, action, baseVersion) {
    this.assertCloudAvailable();
    const targetId = typeof requesterId === 'string' ? requesterId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('requesterId は非空文字列である必要があります。');
    }
    if (action !== 'APPROVE' && action !== 'REJECT') {
      throw new Error(`フレンド申請応答区分は APPROVE または REJECT である必要があります: ${String(action)}`);
    }
    if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
      throw new Error('フレンド申請応答の楽観ロックバージョンが不正です。');
    }
    try {
      const result = await this.requestJson({
        method: 'POST',
        pathname: `/api/v1/friends/requests/${encodeURIComponent(targetId)}/respond`,
        body: { action, baseVersion },
        requiresAuth: true,
      });
      if (!result.friend || typeof result.friend !== 'object') {
        throw new Error('フレンド申請応答の結果形式が不正です。');
      }
      this.upsertFriendMeta(result.friend);
      return { friend: JSON.parse(JSON.stringify(result.friend)) };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.friend) {
        this.upsertFriendMeta(err.details.friend);
      }
      throw err;
    }
  }

  /**
   * フレンド申請取り下げまたはフレンド解除（`DELETE /api/v1/friends/:userId`）を実行し `#friends` から除去する。
   * @param {string} userId 相手ユーザー ID
   * @param {number|null} [baseVersion] 任意の楽観ロックバージョン
   * @returns {Promise<{ deleted: true, counterpartUserId: string }>} 削除確定結果
   */
  async removeFriend(userId, baseVersion = null) {
    this.assertCloudAvailable();
    const targetId = typeof userId === 'string' ? userId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('userId は非空文字列である必要があります。');
    }
    if (baseVersion !== null && (!Number.isSafeInteger(baseVersion) || baseVersion < 1)) {
      throw new Error('フレンド解除の楽観ロックバージョンが不正です。');
    }
    const body = baseVersion !== null ? { baseVersion } : undefined;
    try {
      const result = await this.requestJson({
        method: 'DELETE',
        pathname: `/api/v1/friends/${encodeURIComponent(targetId)}`,
        body,
        requiresAuth: true,
      });
      if (result.deleted !== true || result.counterpartUserId !== targetId) {
        throw new Error('フレンド解除応答の形式が不正です。');
      }
      this.#friends = this.#friends.filter(
        (item) =>
          item.requesterUserId !== targetId &&
          item.addresseeUserId !== targetId &&
          item.counterpartUser?.userId !== targetId
      );
      this.recalculatePendingApprovalCount();
      return {
        deleted: true,
        counterpartUserId: targetId,
      };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.friend) {
        this.upsertFriendMeta(err.details.friend);
      }
      throw err;
    }
  }

  /**
   * 成立済みフレンドに対する自分専用の別名を設定または解除（`PATCH /api/v1/friends/:userId/alias`）し、`#friends` を同期する（`RULE-CLD-005`）。
   * `aliasName` は `null`（解除）または前後空白除去後 1〜16 文字の文字列のみ許可し、空文字・17文字以上・不正 `baseVersion` はエラーを送出する。
   * `409 Conflict` 応答に `details.friend` が含まれる場合は最新フレンド状態を `#friends` へ同期したうえで明示エラーを送出する。
   * @param {string} userId 対象フレンドのユーザー ID
   * @param {{ aliasName: string|null, baseVersion: number }} params 別名更新パラメータ
   * @returns {Promise<{ friend: object }>} 更新後フレンド関係
   */
  async updateFriendAlias(userId, params) {
    this.assertCloudAvailable();
    const targetId = typeof userId === 'string' ? userId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('userId は非空文字列である必要があります。');
    }
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フレンド別名更新パラメータはオブジェクトである必要があります。');
    }
    let resolvedAliasName;
    if (params.aliasName === null) {
      resolvedAliasName = null;
    } else if (typeof params.aliasName === 'string') {
      const trimmed = params.aliasName.trim();
      if (trimmed.length === 0 || trimmed.length > 16) {
        throw new Error('フレンドの別名は1文字以上16文字以下で入力してください。');
      }
      resolvedAliasName = trimmed;
    } else {
      throw new Error('aliasName は1文字以上16文字以下の文字列または null で指定してください。');
    }
    if (!Number.isSafeInteger(params.baseVersion) || params.baseVersion < 1) {
      throw new Error('フレンド別名更新の楽観ロックバージョンが不正です。');
    }
    try {
      const result = await this.requestJson({
        method: 'PATCH',
        pathname: `/api/v1/friends/${encodeURIComponent(targetId)}/alias`,
        body: {
          aliasName: resolvedAliasName,
          baseVersion: params.baseVersion,
        },
        requiresAuth: true,
      });
      if (
        !result.friend ||
        typeof result.friend !== 'object' ||
        (result.friend.counterpartAliasName !== null &&
          typeof result.friend.counterpartAliasName !== 'string')
      ) {
        throw new Error('フレンド別名更新応答の形式が不正です。');
      }
      this.upsertFriendMeta(result.friend);
      return { friend: JSON.parse(JSON.stringify(result.friend)) };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.friend) {
        this.upsertFriendMeta(err.details.friend);
      }
      throw err;
    }
  }

  /**
   * 相手ユーザーをブロック（`POST /api/v1/friends/:userId/block`）し、`#friends`・連動取消された `#guestClaims`・承認待ち件数を更新する。
   * @param {string} userId ブロック対象ユーザー ID
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<{ friend: object, cancelledGuestClaimCount: number }>} ブロック結果
   */
  async blockUser(userId, baseVersion) {
    this.assertCloudAvailable();
    const targetId = typeof userId === 'string' ? userId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('userId は非空文字列である必要があります。');
    }
    if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
      throw new Error('ブロック実行の楽観ロックバージョンが不正です。');
    }
    try {
      const result = await this.requestJson({
        method: 'POST',
        pathname: `/api/v1/friends/${encodeURIComponent(targetId)}/block`,
        body: { baseVersion },
        requiresAuth: true,
      });
      if (
        !result.friend ||
        typeof result.friend !== 'object' ||
        !Number.isSafeInteger(result.cancelledGuestClaimCount)
      ) {
        throw new Error('ユーザーブロック応答の形式が不正です。');
      }
      if (result.cancelledGuestClaimCount > 0) {
        for (let i = 0; i < this.#guestClaims.length; i += 1) {
          const claim = this.#guestClaims[i];
          if (
            claim.claimStatus === 'PENDING' &&
            (claim.ownerUserId === targetId || claim.targetUserId === targetId)
          ) {
            claim.claimStatus = 'CANCELLED';
          }
        }
      }
      this.upsertFriendMeta(result.friend);
      return JSON.parse(JSON.stringify(result));
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.friend) {
        this.upsertFriendMeta(err.details.friend);
      }
      throw err;
    }
  }

  /**
   * ブロック実行者本人によるブロック解除（`DELETE /api/v1/friends/:userId/block`）を実行する。
   * @param {string} userId ブロック解除対象ユーザー ID
   * @param {number|null} [baseVersion] 任意の楽観ロックバージョン
   * @returns {Promise<{ friend: object }>} 更新後フレンド関係
   */
  async unblockUser(userId, baseVersion = null) {
    this.assertCloudAvailable();
    const targetId = typeof userId === 'string' ? userId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('userId は非空文字列である必要があります。');
    }
    if (baseVersion !== null && (!Number.isSafeInteger(baseVersion) || baseVersion < 1)) {
      throw new Error('ブロック解除の楽観ロックバージョンが不正です。');
    }
    const body = baseVersion !== null ? { baseVersion } : undefined;
    try {
      const result = await this.requestJson({
        method: 'DELETE',
        pathname: `/api/v1/friends/${encodeURIComponent(targetId)}/block`,
        body,
        requiresAuth: true,
      });
      if (!result.friend || typeof result.friend !== 'object') {
        throw new Error('ブロック解除応答の形式が不正です。');
      }
      this.upsertFriendMeta(result.friend);
      return { friend: JSON.parse(JSON.stringify(result.friend)) };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.friend) {
        this.upsertFriendMeta(err.details.friend);
      }
      throw err;
    }
  }

  // =========================================================================
  // Phase 2 API: 過去ゲスト一括引き継ぎ（経路1）
  // =========================================================================

  /**
   * 過去ゲスト一括引き継ぎ申請一覧（`GET /api/v1/guest-claims`）を取得し `#guestClaims` と承認待ち件数を同期する。
   * @returns {Promise<{ guestClaims: Array<object>, pendingIncomingCount: number }>} 申請一覧応答
   */
  async listGuestClaims() {
    const result = await this.requestJson({
      method: 'GET',
      pathname: '/api/v1/guest-claims',
      requiresAuth: true,
    });
    if (
      !Array.isArray(result.guestClaims) ||
      !Number.isSafeInteger(result.pendingIncomingCount) ||
      result.pendingIncomingCount < 0
    ) {
      throw new Error('過去ゲスト引き継ぎ申請一覧応答の形式が不正です。');
    }
    this.#guestClaims = JSON.parse(JSON.stringify(result.guestClaims));
    this.recalculatePendingApprovalCount();
    return {
      guestClaims: this.guestClaims(),
      pendingIncomingCount: result.pendingIncomingCount,
    };
  }

  /**
   * 過去ゲスト一括引き継ぎ申請を `mutationId` 冪等で作成（`POST /api/v1/guest-claims`）する。
   * @param {{ guestPlayerId: string, targetUserId: string, mutationId?: string }} params 申請パラメータ
   * @returns {Promise<{ mutationId: string, claim: object }>} 作成結果
   */
  async createGuestClaim(params) {
    this.assertCloudAvailable();
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('過去ゲスト引き継ぎ申請パラメータはオブジェクトである必要があります。');
    }
    const guestPlayerId =
      typeof params.guestPlayerId === 'string' ? params.guestPlayerId.trim() : '';
    const targetUserId =
      typeof params.targetUserId === 'string' ? params.targetUserId.trim() : '';
    if (guestPlayerId.length === 0 || targetUserId.length === 0) {
      throw new Error('guestPlayerId および targetUserId は非空文字列である必要があります。');
    }
    const mutationId =
      typeof params.mutationId === 'string' && params.mutationId.trim().length > 0
        ? params.mutationId.trim()
        : this.generateMutationId();
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/guest-claims',
      body: {
        guestPlayerId,
        targetUserId,
        mutationId,
      },
      requiresAuth: true,
    });
    if (typeof result.mutationId !== 'string' || !result.claim || typeof result.claim !== 'object') {
      throw new Error('過去ゲスト引き継ぎ申請作成応答の形式が不正です。');
    }
    this.upsertGuestClaimMeta(result.claim);
    return JSON.parse(JSON.stringify(result));
  }

  /**
   * 過去ゲスト一括引き継ぎ申請を承認（`POST /api/v1/guest-claims/:claimId/approve`）する。
   * 重複参加ガード検知（409）やバージョン競合（409）時は最新詳細付きエラーをそのまま送出する。
   * @param {string} claimId 引き継ぎ申請 ID
   * @param {{ baseVersion: number, mutationId?: string }} params 承認パラメータ
   * @returns {Promise<object>} 承認確定結果
   */
  async approveGuestClaim(claimId, params) {
    this.assertCloudAvailable();
    const targetId = typeof claimId === 'string' ? claimId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('claimId は非空文字列である必要があります。');
    }
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('引き継ぎ承認パラメータはオブジェクトである必要があります。');
    }
    if (!Number.isSafeInteger(params.baseVersion) || params.baseVersion < 1) {
      throw new Error('引き継ぎ承認の楽観ロックバージョンが不正です。');
    }
    const mutationId =
      typeof params.mutationId === 'string' && params.mutationId.trim().length > 0
        ? params.mutationId.trim()
        : this.generateMutationId();
    try {
      const result = await this.requestJson({
        method: 'POST',
        pathname: `/api/v1/guest-claims/${encodeURIComponent(targetId)}/approve`,
        body: {
          baseVersion: params.baseVersion,
          mutationId,
        },
        requiresAuth: true,
      });
      if (
        typeof result.mutationId !== 'string' ||
        !result.claim ||
        typeof result.claim !== 'object' ||
        !Number.isSafeInteger(result.transferredSlotCount)
      ) {
        throw new Error('過去ゲスト引き継ぎ承認応答の形式が不正です。');
      }
      this.upsertGuestClaimMeta(result.claim);
      return JSON.parse(JSON.stringify(result));
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.claim) {
        this.upsertGuestClaimMeta(err.details.claim);
      }
      throw err;
    }
  }

  /**
   * 過去ゲスト一括引き継ぎ申請を拒否（`POST /api/v1/guest-claims/:claimId/reject`）する。
   * @param {string} claimId 引き継ぎ申請 ID
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<{ claim: object }>} 更新後申請
   */
  async rejectGuestClaim(claimId, baseVersion) {
    this.assertCloudAvailable();
    const targetId = typeof claimId === 'string' ? claimId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('claimId は非空文字列である必要があります。');
    }
    if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
      throw new Error('引き継ぎ拒否の楽観ロックバージョンが不正です。');
    }
    try {
      const result = await this.requestJson({
        method: 'POST',
        pathname: `/api/v1/guest-claims/${encodeURIComponent(targetId)}/reject`,
        body: { baseVersion },
        requiresAuth: true,
      });
      if (!result.claim || typeof result.claim !== 'object') {
        throw new Error('過去ゲスト引き継ぎ拒否応答の形式が不正です。');
      }
      this.upsertGuestClaimMeta(result.claim);
      return { claim: JSON.parse(JSON.stringify(result.claim)) };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.claim) {
        this.upsertGuestClaimMeta(err.details.claim);
      }
      throw err;
    }
  }

  /**
   * 過去ゲスト一括引き継ぎ申請を取り消す（`POST /api/v1/guest-claims/:claimId/cancel`）。
   * @param {string} claimId 引き継ぎ申請 ID
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<{ claim: object }>} 更新後申請
   */
  async cancelGuestClaim(claimId, baseVersion) {
    this.assertCloudAvailable();
    const targetId = typeof claimId === 'string' ? claimId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('claimId は非空文字列である必要があります。');
    }
    if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
      throw new Error('引き継ぎ取消の楽観ロックバージョンが不正です。');
    }
    try {
      const result = await this.requestJson({
        method: 'POST',
        pathname: `/api/v1/guest-claims/${encodeURIComponent(targetId)}/cancel`,
        body: { baseVersion },
        requiresAuth: true,
      });
      if (!result.claim || typeof result.claim !== 'object') {
        throw new Error('過去ゲスト引き継ぎ取消応答の形式が不正です。');
      }
      this.upsertGuestClaimMeta(result.claim);
      return { claim: JSON.parse(JSON.stringify(result.claim)) };
    } catch (err) {
      if (err && err.status === 409 && err.details && typeof err.details === 'object' && err.details.claim) {
        this.upsertGuestClaimMeta(err.details.claim);
      }
      throw err;
    }
  }

  // =========================================================================
  // Phase 3 API: 対局共有 URL／QR 制御・アプリ内閲覧・ゲスト枠参加・WebSocket チケット・リアルタイム同期
  // =========================================================================

  /**
   * WebSocket で受信した最新のクラウド対局スナップショット（`BootstrapSessionItem`）を厳格検証して `#sessionsMeta` へ反映する。
   * @param {object} sessionItem 最新対局スナップショット
   * @returns {object} 反映された対局メタデータのコピー
   */
  applyRemoteSessionSnapshot(sessionItem) {
    return this.recordSessionMeta(sessionItem);
  }

  /**
   * 論理削除通知（`session_deleted`）等を受けて指定対局のメタデータを `#sessionsMeta` から除去する。
   * @param {string} gameSessionId 除去対象の対局セッション ID
   * @returns {boolean} メタデータが存在し除去された場合 `true`
   */
  removeSessionMeta(gameSessionId) {
    if (typeof gameSessionId !== 'string' || gameSessionId.trim().length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    return this.#sessionsMeta.delete(gameSessionId.trim());
  }

  /**
   * 対局共有設定更新・トークン再発行 API の応答オブジェクトを厳格検証し、安全なコピーを返す。
   * `guestJoinEnabled` を含む必須項目が欠落または不正型の場合は暗黙補完せず直ちに例外を送出する。
   * @param {unknown} result API 応答オブジェクト
   * @returns {{ publicShare: object, shareUrl: string }} 検証済み対局共有応答
   */
  validatePublicShareOutcome(result) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('閲覧共有応答の形式が不正です。');
    }
    const share = result.publicShare;
    if (
      !share ||
      typeof share !== 'object' ||
      Array.isArray(share) ||
      typeof share.publicToken !== 'string' ||
      share.publicToken.trim().length === 0 ||
      typeof share.publicEnabled !== 'boolean' ||
      typeof share.guestJoinEnabled !== 'boolean' ||
      typeof share.tokenRotatedDatetime !== 'string' ||
      share.tokenRotatedDatetime.trim().length === 0 ||
      (share.expiresDatetime !== null && typeof share.expiresDatetime !== 'string') ||
      !Number.isSafeInteger(share.lockVersion) ||
      share.lockVersion < 1
    ) {
      throw new Error('閲覧共有応答の publicShare 構造が不正です。');
    }
    if (typeof result.shareUrl !== 'string' || result.shareUrl.trim().length === 0) {
      throw new Error('閲覧共有応答の shareUrl が欠落または不正です。');
    }
    return {
      publicShare: JSON.parse(JSON.stringify(share)),
      shareUrl: result.shareUrl.trim(),
    };
  }

  /**
   * 対局の共有設定（公開 ON／OFF・ゲスト枠参加許可 ON／OFF・有効期限）を作成または更新（`PUT /api/v1/sessions/:id/public-share`）し、`#sessionsMeta` 内の `publicShare` を最新化する（`RULE-CLD-012`）。
   * `guestJoinEnabled` および `expiresDatetime` は引数オブジェクトにプロパティが存在し `undefined` でない場合のみリクエスト JSON へ含める（`expiresDatetime: null` 指定で有効期限解除）。
   * @param {string} gameSessionId 対象対局セッション ID
   * @param {{
   *   publicEnabled: boolean,
   *   guestJoinEnabled?: boolean,
   *   baseVersion?: number|null,
   *   expiresDatetime?: string|null
   * }} options 対局共有更新オプション
   * @returns {Promise<{ publicShare: object, shareUrl: string }>} 更新後の対局共有情報および共有 URL
   */
  async updatePublicShare(gameSessionId, options) {
    this.assertCloudAvailable();
    const targetId = typeof gameSessionId === 'string' ? gameSessionId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('閲覧共有更新オプションはオブジェクトである必要があります。');
    }
    if (typeof options.publicEnabled !== 'boolean') {
      throw new Error('publicEnabled は真偽値である必要があります。');
    }
    const baseVersion = options.baseVersion === undefined ? null : options.baseVersion;
    if (baseVersion !== null && (!Number.isSafeInteger(baseVersion) || baseVersion < 1)) {
      throw new Error('閲覧共有更新の baseVersion は 1 以上の整数または null である必要があります。');
    }

    /** @type {Record<string, unknown>} */
    const body = {
      publicEnabled: options.publicEnabled,
    };
    if (
      Object.prototype.hasOwnProperty.call(options, 'guestJoinEnabled') &&
      options.guestJoinEnabled !== undefined
    ) {
      if (typeof options.guestJoinEnabled !== 'boolean') {
        throw new Error('guestJoinEnabled は真偽値である必要があります。');
      }
      body.guestJoinEnabled = options.guestJoinEnabled;
    }
    if (baseVersion !== null) {
      body.baseVersion = baseVersion;
    }
    if (
      Object.prototype.hasOwnProperty.call(options, 'expiresDatetime') &&
      options.expiresDatetime !== undefined
    ) {
      if (options.expiresDatetime === null) {
        body.expiresDatetime = null;
      } else if (
        typeof options.expiresDatetime === 'string' &&
        options.expiresDatetime.trim().length > 0 &&
        !Number.isNaN(Date.parse(options.expiresDatetime.trim()))
      ) {
        body.expiresDatetime = options.expiresDatetime.trim();
      } else {
        throw new Error('expiresDatetime は有効な ISO 日時文字列または null である必要があります。');
      }
    }

    try {
      const result = await this.requestJson({
        method: 'PUT',
        pathname: `/api/v1/sessions/${encodeURIComponent(targetId)}/public-share`,
        body,
        requiresAuth: true,
      });
      const validated = this.validatePublicShareOutcome(result);
      const meta = this.#sessionsMeta.get(targetId);
      if (meta) {
        meta.publicShare = JSON.parse(JSON.stringify(validated.publicShare));
      }
      return validated;
    } catch (err) {
      if (
        err &&
        err.status === 409 &&
        err.details &&
        typeof err.details === 'object' &&
        'publicShare' in err.details
      ) {
        const meta = this.#sessionsMeta.get(targetId);
        if (meta) {
          if (err.details.publicShare === null) {
            meta.publicShare = null;
          } else if (
            typeof err.details.publicShare === 'object' &&
            !Array.isArray(err.details.publicShare)
          ) {
            meta.publicShare = JSON.parse(JSON.stringify(err.details.publicShare));
          }
        }
      }
      throw err;
    }
  }

  /**
   * 対局の共有トークンを再発行（`POST /api/v1/sessions/:id/public-share/rotate`）して旧 URL を即時失効させ、`#sessionsMeta` 内の `publicShare` を最新化する（`RULE-CLD-012`）。
   * @param {string} gameSessionId 対象対局セッション ID
   * @param {number} baseVersion 対局共有設定の楽観ロックバージョン（1以上の整数必須）
   * @returns {Promise<{ publicShare: object, shareUrl: string }>} 再発行後の対局共有情報および新共有 URL
   */
  async rotatePublicShare(gameSessionId, baseVersion) {
    this.assertCloudAvailable();
    const targetId = typeof gameSessionId === 'string' ? gameSessionId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
      throw new Error('閲覧共有トークン再発行の baseVersion は 1 以上の整数である必要があります。');
    }

    try {
      const result = await this.requestJson({
        method: 'POST',
        pathname: `/api/v1/sessions/${encodeURIComponent(targetId)}/public-share/rotate`,
        body: { baseVersion },
        requiresAuth: true,
      });
      const validated = this.validatePublicShareOutcome(result);
      const meta = this.#sessionsMeta.get(targetId);
      if (meta) {
        meta.publicShare = JSON.parse(JSON.stringify(validated.publicShare));
      }
      return validated;
    } catch (err) {
      if (
        err &&
        err.status === 409 &&
        err.details &&
        typeof err.details === 'object' &&
        err.details.publicShare &&
        typeof err.details.publicShare === 'object' &&
        !Array.isArray(err.details.publicShare)
      ) {
        const meta = this.#sessionsMeta.get(targetId);
        if (meta) {
          meta.publicShare = JSON.parse(JSON.stringify(err.details.publicShare));
        }
      }
      throw err;
    }
  }

  /**
   * 公開閲覧用対局スナップショット（`PublicShareViewSessionItem`）の全必須項目・区分値・参加者スロット整合性を暗黙補完なしで厳格検証する。
   * @param {unknown} session 検証対象の公開閲覧用対局オブジェクト
   * @returns {Map<number, object>} スロット番号→参加者マップ
   */
  validatePublicShareViewSession(session) {
    if (!session || typeof session !== 'object' || Array.isArray(session)) {
      throw new Error('公開共有の対局スナップショットが不正です。');
    }
    if (typeof session.gameSessionId !== 'string' || session.gameSessionId.trim().length === 0) {
      throw new Error('公開共有対局の gameSessionId が欠落または不正です。');
    }
    if (typeof session.gameDate !== 'string' || session.gameDate.trim().length === 0) {
      throw new Error('公開共有対局の gameDate が欠落または不正です。');
    }
    let format;
    try {
      format = GameFormat.of(session.gameFormatType);
    } catch {
      throw new Error(`公開共有対局の gameFormatType が未定義または不正です: ${String(session.gameFormatType)}`);
    }
    if (session.venueName !== null && typeof session.venueName !== 'string') {
      throw new Error('公開共有対局の venueName が不正です。');
    }
    if (session.inputModeType !== 'raw' && session.inputModeType !== 'point') {
      throw new Error(`公開共有対局の inputModeType が未定義です: ${String(session.inputModeType)}`);
    }
    if (session.inputModeType === 'raw') {
      const r = session.appliedRule;
      const uma4thValid = format.isThreePlayer()
        ? r && r.uma4thTenth === null
        : r && Number.isSafeInteger(r.uma4thTenth);
      if (
        !r ||
        typeof r !== 'object' ||
        Array.isArray(r) ||
        typeof r.ruleName !== 'string' ||
        r.ruleName.trim().length === 0 ||
        !Number.isSafeInteger(r.startScoreAmount) ||
        !Number.isSafeInteger(r.returnScoreAmount) ||
        !Number.isSafeInteger(r.uma1stTenth) ||
        !Number.isSafeInteger(r.uma2ndTenth) ||
        !Number.isSafeInteger(r.uma3rdTenth) ||
        !uma4thValid ||
        !Number.isSafeInteger(r.roundingUnitAmount) ||
        typeof r.roundingMethodType !== 'string' ||
        r.roundingMethodType.trim().length === 0 ||
        typeof r.tieRuleType !== 'string' ||
        r.tieRuleType.trim().length === 0 ||
        typeof r.tobiEnabled !== 'boolean' ||
        !Number.isSafeInteger(r.tobiBonusTenth) ||
        typeof r.hakoshita !== 'boolean' ||
        typeof r.yakitoriEnabled !== 'boolean' ||
        !Number.isSafeInteger(r.yakitoriPenaltyTenth) ||
        typeof r.yakitoriModeType !== 'string' ||
        r.yakitoriModeType.trim().length === 0
      ) {
        throw new Error('公開共有対局の appliedRule 構造が不正です。');
      }
    } else if (session.appliedRule !== null) {
      throw new Error('ポイント入力の公開共有対局に appliedRule は指定できません。');
    }
    if (!Number.isSafeInteger(session.pointRateAmount) || session.pointRateAmount < 0) {
      throw new Error('公開共有対局の pointRateAmount が不正です。');
    }
    if (!Number.isSafeInteger(session.chipRateAmount) || session.chipRateAmount < 0) {
      throw new Error('公開共有対局の chipRateAmount が不正です。');
    }
    const validSplitTypes = new Set(['equal', 'games', 'last', 'top', 'manual']);
    if (!validSplitTypes.has(session.tableFeeSplitType)) {
      throw new Error(`公開共有対局の tableFeeSplitType が未定義です: ${String(session.tableFeeSplitType)}`);
    }
    if (typeof session.memoText !== 'string') {
      throw new Error('公開共有対局の memoText が不正です。');
    }
    if (session.shareScopeType !== 'PRIVATE' && session.shareScopeType !== 'SHARED') {
      throw new Error(`公開共有対局の shareScopeType が未定義です: ${String(session.shareScopeType)}`);
    }
    if (!Number.isSafeInteger(session.lockVersion) || session.lockVersion < 1) {
      throw new Error('公開共有対局の lockVersion が不正です。');
    }
    if (
      !Array.isArray(session.participants) ||
      session.participants.length < format.minParticipants() ||
      session.participants.length > format.maxParticipants()
    ) {
      throw new Error(
        `公開共有対局の participants は${format.minParticipants()}〜${format.maxParticipants()}人の配列である必要があります。`
      );
    }

    const validParticipantTypes = new Set(['USER', 'GUEST', 'WITHDRAWN']);
    const participantBySlot = new Map();
    for (let i = 0; i < session.participants.length; i += 1) {
      const part = session.participants[i];
      if (
        !part ||
        typeof part !== 'object' ||
        Array.isArray(part) ||
        !Number.isSafeInteger(part.slotNo) ||
        part.slotNo < 1 ||
        part.slotNo > 6 ||
        !validParticipantTypes.has(part.participantType) ||
        typeof part.displayName !== 'string' ||
        part.displayName.trim().length === 0 ||
        !Number.isSafeInteger(part.chipDeltaCount) ||
        !Number.isSafeInteger(part.tableFeePaidAmount) ||
        !Number.isSafeInteger(part.manualTableFeeAmount) ||
        part.manualTableFeeAmount < 0
      ) {
        throw new Error(`公開共有対局の参加者構造が不正です: index=${i}`);
      }
      if (participantBySlot.has(part.slotNo)) {
        throw new Error(`公開共有対局の参加枠番号が重複しています: slotNo=${part.slotNo}`);
      }
      participantBySlot.set(part.slotNo, part);
    }

    if (!Array.isArray(session.halfGames)) {
      throw new Error('公開共有対局の halfGames が配列ではありません。');
    }
    for (let i = 0; i < session.halfGames.length; i += 1) {
      const hg = session.halfGames[i];
      if (
        !hg ||
        typeof hg !== 'object' ||
        Array.isArray(hg) ||
        !Number.isSafeInteger(hg.halfGameNo) ||
        hg.halfGameNo < 1 ||
        typeof hg.halfGameId !== 'string' ||
        hg.halfGameId.trim().length === 0 ||
        !Number.isSafeInteger(hg.lockVersion) ||
        hg.lockVersion < 1 ||
        !Array.isArray(hg.entries) ||
        hg.entries.length !== format.tableSize()
      ) {
        throw new Error(`公開共有対局の半荘構造が不正です: index=${i}`);
      }
      for (let j = 0; j < hg.entries.length; j += 1) {
        const entry = hg.entries[j];
        if (
          !entry ||
          typeof entry !== 'object' ||
          Array.isArray(entry) ||
          !Number.isSafeInteger(entry.slotNo) ||
          !participantBySlot.has(entry.slotNo) ||
          !Number.isSafeInteger(entry.tiePriorityOrder) ||
          entry.tiePriorityOrder < 0 ||
          entry.tiePriorityOrder > format.maxSeatOrder() ||
          typeof entry.yakitori !== 'boolean'
        ) {
          throw new Error(`公開共有対局の半荘明細構造が不正です: halfGame=${hg.halfGameId}, index=${j}`);
        }
        if (session.inputModeType === 'raw') {
          if (
            !Number.isSafeInteger(entry.rawScoreAmount) ||
            entry.directPointTenth !== null ||
            (entry.tobiTargetSlotNo !== null &&
              (!Number.isSafeInteger(entry.tobiTargetSlotNo) ||
                !participantBySlot.has(entry.tobiTargetSlotNo)))
          ) {
            throw new Error(`公開共有対局の素点入力半荘明細が不正です: halfGame=${hg.halfGameId}, slot=${entry.slotNo}`);
          }
        } else {
          if (
            entry.rawScoreAmount !== null ||
            !Number.isSafeInteger(entry.directPointTenth) ||
            entry.tobiTargetSlotNo !== null ||
            entry.yakitori !== false
          ) {
            throw new Error(`公開共有対局のポイント入力半荘明細が不正です: halfGame=${hg.halfGameId}, slot=${entry.slotNo}`);
          }
        }
      }
    }

    if (!Array.isArray(session.settledTransfers)) {
      throw new Error('公開共有対局の settledTransfers が配列ではありません。');
    }
    for (let i = 0; i < session.settledTransfers.length; i += 1) {
      const tr = session.settledTransfers[i];
      if (
        !tr ||
        typeof tr !== 'object' ||
        Array.isArray(tr) ||
        !Number.isSafeInteger(tr.fromSlotNo) ||
        !participantBySlot.has(tr.fromSlotNo) ||
        !Number.isSafeInteger(tr.toSlotNo) ||
        !participantBySlot.has(tr.toSlotNo) ||
        tr.fromSlotNo === tr.toSlotNo ||
        !Number.isSafeInteger(tr.transferAmount) ||
        tr.transferAmount < 1 ||
        typeof tr.completedDatetime !== 'string' ||
        tr.completedDatetime.trim().length === 0
      ) {
        throw new Error(`公開共有対局の settledTransfers 構造が不正です: index=${i}`);
      }
    }

    return participantBySlot;
  }

  /**
   * 共有 URL 参照 API（`GET /api/v1/public-shares/:publicToken`）の応答オブジェクトを厳格検証し、安全なコピーを返す。
   * @param {unknown} result API 応答オブジェクト
   * @returns {object} 検証済み `InspectPublicShareOutcome` 互換オブジェクト
   */
  validateInspectPublicShareOutcome(result) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('対局共有参照応答の形式が不正です。');
    }
    const share = result.publicShare;
    if (
      !share ||
      typeof share !== 'object' ||
      Array.isArray(share) ||
      share.publicEnabled !== true ||
      typeof share.guestJoinEnabled !== 'boolean' ||
      (share.expiresDatetime !== null &&
        (typeof share.expiresDatetime !== 'string' ||
          share.expiresDatetime.trim().length === 0 ||
          Number.isNaN(Date.parse(share.expiresDatetime.trim()))))
    ) {
      throw new Error('対局共有参照応答の publicShare 構造が不正です。');
    }

    const participantBySlot = this.validatePublicShareViewSession(result.session);

    if (!Array.isArray(result.claimableGuestSlots)) {
      throw new Error('対局共有参照応答の claimableGuestSlots が配列ではありません。');
    }
    if (!share.guestJoinEnabled && result.claimableGuestSlots.length > 0) {
      throw new Error('ゲスト参加不許可の対局共有応答に claimableGuestSlots が含まれています。');
    }
    const seenClaimableSlots = new Set();
    for (let i = 0; i < result.claimableGuestSlots.length; i += 1) {
      const slot = result.claimableGuestSlots[i];
      if (
        !slot ||
        typeof slot !== 'object' ||
        Array.isArray(slot) ||
        !Number.isSafeInteger(slot.slotNo) ||
        slot.slotNo < 1 ||
        slot.slotNo > 6 ||
        typeof slot.displayName !== 'string' ||
        slot.displayName.trim().length === 0
      ) {
        throw new Error(`対局共有参照応答の claimableGuestSlots 項目が不正です: index=${i}`);
      }
      if (seenClaimableSlots.has(slot.slotNo)) {
        throw new Error(`claimableGuestSlots の枠番号が重複しています: slotNo=${slot.slotNo}`);
      }
      const matchedPart = participantBySlot.get(slot.slotNo);
      if (!matchedPart || matchedPart.participantType !== 'GUEST') {
        throw new Error(`claimableGuestSlots が未引き継ぎ GUEST 枠と一致しません: slotNo=${slot.slotNo}`);
      }
      seenClaimableSlots.add(slot.slotNo);
    }

    if (typeof result.isParticipant !== 'boolean') {
      throw new Error('対局共有参照応答の isParticipant が真偽値ではありません。');
    }
    if (typeof result.alreadyParticipating !== 'boolean') {
      throw new Error('対局共有参照応答の alreadyParticipating が真偽値ではありません。');
    }
    if (
      result.participantSlotNo !== null &&
      (!Number.isSafeInteger(result.participantSlotNo) ||
        result.participantSlotNo < 1 ||
        result.participantSlotNo > 6)
    ) {
      throw new Error('対局共有参照応答の participantSlotNo が不正です。');
    }
    if (result.alreadyParticipating) {
      if (!result.isParticipant || result.participantSlotNo === null || !participantBySlot.has(result.participantSlotNo)) {
        throw new Error('対局共有参照応答の参加判定と participantSlotNo が不整合です。');
      }
    } else if (result.participantSlotNo !== null) {
      throw new Error('未参加応答に participantSlotNo が設定されています。');
    }

    return JSON.parse(
      JSON.stringify({
        publicShare: {
          publicEnabled: share.publicEnabled,
          guestJoinEnabled: share.guestJoinEnabled,
          expiresDatetime: share.expiresDatetime,
        },
        session: result.session,
        claimableGuestSlots: result.claimableGuestSlots,
        isParticipant: result.isParticipant,
        alreadyParticipating: result.alreadyParticipating,
        participantSlotNo: result.participantSlotNo,
      })
    );
  }

  /**
   * 認証不要・任意 Bearer 対応のアプリ内閲覧専用 JSON API（`GET /api/v1/public-shares/:publicToken`）を呼び出し、
   * 公開共有対局スナップショットと参加判定・参加可能ゲスト枠一覧を厳格検証して返す（`RULE-00900-001` / `RULE-CLD-011`）。
   * `file:` プロトコル環境では通信を遮断し、ログイン済み（`accessToken()` 保有）の場合は `Authorization: Bearer` を任意付与する（401 時は1回リフレッシュ試行）。
   * 未ログイン時は認証ヘッダを付与せずに呼び出し、`#sessionsMeta` やローカル永続ストアは一切変更しない。
   * @param {string} publicToken 公開共有トークン
   * @returns {Promise<{
   *   publicShare: { publicEnabled: true, guestJoinEnabled: boolean, expiresDatetime: string|null },
   *   session: object,
   *   claimableGuestSlots: Array<{ slotNo: number, displayName: string }>,
   *   isParticipant: boolean,
   *   alreadyParticipating: boolean,
   *   participantSlotNo: number|null
   * }>} 検証済み公開共有参照応答
   */
  async inspectPublicShare(publicToken) {
    this.assertCloudAvailable();
    const token = typeof publicToken === 'string' ? publicToken.trim() : '';
    if (token.length === 0) {
      throw new Error('公開共有トークンは非空文字列である必要があります。');
    }
    const result = await this.requestJson({
      method: 'GET',
      pathname: `/api/v1/public-shares/${encodeURIComponent(token)}`,
      requiresAuth: false,
      optionalAuth: true,
    });
    return this.validateInspectPublicShareOutcome(result);
  }

  /**
   * 共有 URL からのゲスト枠参加確定 API（`POST /api/v1/public-shares/:publicToken/claim`）の応答オブジェクトを厳格検証する。
   * @param {unknown} result API 応答オブジェクト
   * @param {number} expectedSlotNo 要求した参加枠番号（1〜6）
   * @returns {object} 検証済み `ClaimPublicShareOutcome` 互換オブジェクト
   */
  validateClaimPublicShareOutcome(result, expectedSlotNo) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('共有URLゲスト枠参加応答の形式が不正です。');
    }
    if (typeof result.mutationId !== 'string' || result.mutationId.trim().length === 0) {
      throw new Error('共有URLゲスト枠参加応答の mutationId が欠落または不正です。');
    }
    if (
      !Number.isSafeInteger(result.claimedSlotNo) ||
      result.claimedSlotNo < 1 ||
      result.claimedSlotNo > 6 ||
      result.claimedSlotNo !== expectedSlotNo
    ) {
      throw new Error('共有URLゲスト枠参加応答の claimedSlotNo が不正または要求枠と不一致です。');
    }
    if (
      typeof result.claimedDatetime !== 'string' ||
      result.claimedDatetime.trim().length === 0 ||
      Number.isNaN(Date.parse(result.claimedDatetime.trim()))
    ) {
      throw new Error('共有URLゲスト枠参加応答の claimedDatetime が欠落または不正です。');
    }
    if (!result.session || typeof result.session !== 'object' || Array.isArray(result.session)) {
      throw new Error('共有URLゲスト枠参加応答の session が欠落または不正です。');
    }
    this.buildSessionMetaRecord(result.session);

    const issuer = result.issuedUser;
    if (
      !issuer ||
      typeof issuer !== 'object' ||
      Array.isArray(issuer) ||
      typeof issuer.userId !== 'string' ||
      issuer.userId.trim().length === 0 ||
      typeof issuer.friendCode !== 'string' ||
      issuer.friendCode.trim().length === 0 ||
      typeof issuer.displayName !== 'string' ||
      issuer.displayName.trim().length === 0
    ) {
      throw new Error('共有URLゲスト枠参加応答の issuedUser 構造が不正です。');
    }

    const validFriendStatuses = new Set(['PENDING', 'ACCEPTED', 'REJECTED', 'BLOCKED', 'NONE', 'SELF']);
    if (!validFriendStatuses.has(result.friendStatus)) {
      throw new Error(`共有URLゲスト枠参加応答の friendStatus が未定義です: ${String(result.friendStatus)}`);
    }
    if (!Number.isSafeInteger(result.unclaimedPastSessionCount) || result.unclaimedPastSessionCount < 0) {
      throw new Error('共有URLゲスト枠参加応答の unclaimedPastSessionCount が不正です。');
    }

    return JSON.parse(
      JSON.stringify({
        mutationId: result.mutationId,
        claimedSlotNo: result.claimedSlotNo,
        claimedDatetime: result.claimedDatetime,
        session: result.session,
        issuedUser: {
          userId: issuer.userId,
          friendCode: issuer.friendCode,
          displayName: issuer.displayName,
        },
        friendStatus: result.friendStatus,
        unclaimedPastSessionCount: result.unclaimedPastSessionCount,
      })
    );
  }

  /**
   * 共有 URL からのゲスト枠その場参加・引き継ぎを確定（`POST /api/v1/public-shares/:publicToken/claim`、Bearer 必須）し、
   * 応答を厳格検証のうえ `#sessionsMeta` を最新対局状態へ更新して返す（`RULE-CLD-011`）。
   * @param {string} publicToken 公開共有トークン
   * @param {{ slotNo: number, mutationId?: string|null }} params 参加確定パラメータ
   * @returns {Promise<{
   *   mutationId: string,
   *   claimedSlotNo: number,
   *   claimedDatetime: string,
   *   session: object,
   *   issuedUser: { userId: string, friendCode: string, displayName: string },
   *   friendStatus: 'PENDING'|'ACCEPTED'|'REJECTED'|'BLOCKED'|'NONE'|'SELF',
   *   unclaimedPastSessionCount: number
   * }>} 参加確定結果
   */
  async claimPublicShare(publicToken, params) {
    this.assertCloudAvailable();
    const token = typeof publicToken === 'string' ? publicToken.trim() : '';
    if (token.length === 0) {
      throw new Error('公開共有トークンは非空文字列である必要があります。');
    }
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('共有URLゲスト枠参加パラメータはオブジェクトである必要があります。');
    }
    if (!Number.isSafeInteger(params.slotNo) || params.slotNo < 1 || params.slotNo > 6) {
      throw new Error(`slotNo は 1〜6 の整数である必要があります: ${String(params.slotNo)}`);
    }

    let resolvedMutationId;
    if (params.mutationId === undefined || params.mutationId === null) {
      resolvedMutationId = this.generateMutationId();
    } else if (typeof params.mutationId === 'string' && params.mutationId.trim().length > 0) {
      resolvedMutationId = params.mutationId.trim();
    } else {
      throw new Error('mutationId は非空文字列で指定してください。');
    }

    const result = await this.requestJson({
      method: 'POST',
      pathname: `/api/v1/public-shares/${encodeURIComponent(token)}/claim`,
      body: {
        slotNo: params.slotNo,
        mutationId: resolvedMutationId,
      },
      requiresAuth: true,
    });

    const validated = this.validateClaimPublicShareOutcome(result, params.slotNo);
    this.recordSessionMeta(validated.session);
    return validated;
  }

  /**
   * 公開閲覧用対局スナップショット（`PublicShareViewSessionItem`）から、
   * ローカル永続ストレージを一切持たない一時的な `JanboStore`（`storage: null`）を構築して返す（`RULE-00900-001`）。
   * ローカル保存データおよび `#sessionsMeta` を汚染せずに既存の `00100`／`00200` 描画・集計ロジックをそのまま流用するために使用する。
   * @param {object} publicShareSessionItem `inspectPublicShare()` が返す `session`（`PublicShareViewSessionItem`）
   * @returns {JanboStore} 永続化なしの一時閲覧専用 `JanboStore`
   */
  buildReadOnlyStoreFromPublicShare(publicShareSessionItem) {
    this.validatePublicShareViewSession(publicShareSessionItem);

    const sessionId = publicShareSessionItem.gameSessionId;
    const format = GameFormat.of(publicShareSessionItem.gameFormatType);
    /** @type {Array<object>} */
    const ruleRecords = [];
    let resolvedRuleId = null;

    if (publicShareSessionItem.inputModeType === 'raw') {
      const applied = publicShareSessionItem.appliedRule;
      const frozenRuleId = `frozen_${sessionId}`;
      ruleRecords.push({
        id: frozenRuleId,
        name: applied.ruleName,
        gameFormat: format.code(),
        isPreset: false,
        startPoints: applied.startScoreAmount,
        returnPoints: applied.returnScoreAmount,
        uma: [
          applied.uma1stTenth / 10,
          applied.uma2ndTenth / 10,
          applied.uma3rdTenth / 10,
          format.isThreePlayer() ? null : applied.uma4thTenth / 10,
        ],
        roundingUnit: applied.roundingUnitAmount,
        roundingMethod: applied.roundingUnitAmount === 100 ? 'none' : applied.roundingMethodType,
        tieRule: applied.tieRuleType,
        tobiEnabled: applied.tobiEnabled,
        tobiBonus: applied.tobiBonusTenth / 10,
        hakoshita: applied.hakoshita,
        yakitoriEnabled: applied.yakitoriEnabled,
        yakitoriPenalty: applied.yakitoriPenaltyTenth / 10,
        yakitoriMode: applied.yakitoriModeType,
      });
      resolvedRuleId = frozenRuleId;
    } else {
      const presetRules = new ScoringRuleList();
      presetRules.loadPresets();
      ruleRecords.push(...presetRules.toRecords());
    }

    const usedNames = new Set();
    const allocateUniqueName = (rawName) => {
      const base = rawName.trim().slice(0, 16);
      if (!usedNames.has(base)) {
        usedNames.add(base);
        return base;
      }
      let suffixNum = 2;
      while (suffixNum < 1000) {
        const suffix = `(${suffixNum})`;
        const candidate = `${base.slice(0, 16 - suffix.length)}${suffix}`;
        if (!usedNames.has(candidate)) {
          usedNames.add(candidate);
          return candidate;
        }
        suffixNum += 1;
      }
      throw new Error(`公開共有対局のプレイヤー名一意化に失敗しました: ${base}`);
    };

    const sortedParticipants = [...publicShareSessionItem.participants].sort(
      (a, b) => a.slotNo - b.slotNo
    );
    const slotToPlayerId = new Map();
    const players = [];
    const sessionParticipants = [];
    for (let idx = 0; idx < sortedParticipants.length; idx += 1) {
      const part = sortedParticipants[idx];
      const localPlayerId = `public_${sessionId}_s${part.slotNo}`;
      slotToPlayerId.set(part.slotNo, localPlayerId);
      players.push({
        id: localPlayerId,
        name: allocateUniqueName(part.displayName),
      });
      sessionParticipants.push({
        sessionId,
        playerId: localPlayerId,
        orderIndex: idx,
        chips: part.chipDeltaCount,
        feePaid: part.tableFeePaidAmount,
        manualFeeShare: part.manualTableFeeAmount,
      });
    }

    const sortedHalfGames = [...publicShareSessionItem.halfGames].sort(
      (a, b) => a.halfGameNo - b.halfGameNo
    );
    const halfGames = [];
    const halfGameEntries = [];
    for (let i = 0; i < sortedHalfGames.length; i += 1) {
      const hg = sortedHalfGames[i];
      halfGames.push({
        id: hg.halfGameId,
        sessionId,
        gameNumber: hg.halfGameNo,
      });
      for (let j = 0; j < hg.entries.length; j += 1) {
        const entry = hg.entries[j];
        const entryPlayerId = slotToPlayerId.get(entry.slotNo);
        if (publicShareSessionItem.inputModeType === 'raw') {
          halfGameEntries.push({
            halfGameId: hg.halfGameId,
            playerId: entryPlayerId,
            seatOrder: entry.tiePriorityOrder,
            rawScore: entry.rawScoreAmount,
            bustedBy:
              entry.tobiTargetSlotNo !== null
                ? slotToPlayerId.get(entry.tobiTargetSlotNo)
                : null,
            yakitori: entry.yakitori,
          });
        } else {
          halfGameEntries.push({
            halfGameId: hg.halfGameId,
            playerId: entryPlayerId,
            seatOrder: entry.tiePriorityOrder,
            rawScore: null,
            directPoint: entry.directPointTenth / 10,
            bustedBy: null,
            yakitori: false,
          });
        }
      }
    }

    const settledTransfers = publicShareSessionItem.settledTransfers.map((tr) => ({
      sessionId,
      fromPlayerId: slotToPlayerId.get(tr.fromSlotNo),
      toPlayerId: slotToPlayerId.get(tr.toSlotNo),
      amount: tr.transferAmount,
    }));

    const sessionRecord = {
      id: sessionId,
      date: publicShareSessionItem.gameDate,
      gameFormat: format.code(),
      memo: publicShareSessionItem.memoText,
      inputMode: publicShareSessionItem.inputModeType,
      ruleId: resolvedRuleId,
      ruleAdjustment: null,
      rate: publicShareSessionItem.pointRateAmount,
      chipPrice: publicShareSessionItem.chipRateAmount,
      feeSplitMode: publicShareSessionItem.tableFeeSplitType,
    };

    const readOnlyStore = new JanboStore({ storage: null });
    readOnlyStore.importJson(
      JSON.stringify({
        version: 1,
        currentSessionId: sessionId,
        selfPlayerId: null,
        players,
        rules: ruleRecords,
        sessions: [sessionRecord],
        sessionParticipants,
        halfGames,
        halfGameEntries,
        settledTransfers,
      }),
      { confirmed: true }
    );
    return readOnlyStore;
  }

  /**
   * 共有対局（`SHARED`）への WebSocket 接続用短期ワンタイムチケットを発行（`POST /api/v1/sessions/:id/ws-ticket`）する（`RULE-CLD-007`）。
   * @param {string} gameSessionId 対象対局セッション ID
   * @returns {Promise<{ ticket: string, expiresAt: string, gameSessionId: string }>} 発行されたワンタイムチケット情報
   */
  async issueWsTicket(gameSessionId) {
    this.assertCloudAvailable();
    const targetId = typeof gameSessionId === 'string' ? gameSessionId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }

    const result = await this.requestJson({
      method: 'POST',
      pathname: `/api/v1/sessions/${encodeURIComponent(targetId)}/ws-ticket`,
      requiresAuth: true,
    });
    if (
      !result ||
      typeof result !== 'object' ||
      typeof result.ticket !== 'string' ||
      result.ticket.trim().length === 0 ||
      typeof result.expiresAt !== 'string' ||
      result.expiresAt.trim().length === 0 ||
      Number.isNaN(Date.parse(result.expiresAt.trim())) ||
      result.gameSessionId !== targetId
    ) {
      throw new Error('WebSocket 接続チケット応答の形式が不正です。');
    }

    return {
      ticket: result.ticket.trim(),
      expiresAt: result.expiresAt.trim(),
      gameSessionId: result.gameSessionId,
    };
  }

  /**
   * 共有対局の WebSocket 接続 URL（`/api/v1/sessions/:id/ws?ticket=...`）を構築して返す。
   * `apiBaseUrl`（空文字時は `location.origin`）の `https:` を `wss:`、`http:` を `ws:` へ変換し、`file:` 環境や不正スキーム時は直ちに例外を送出する。
   * @param {string} gameSessionId 対象対局セッション ID
   * @param {string} ticket ワンタイム接続チケット
   * @returns {string} WebSocket 接続 URL
   */
  buildSessionWebSocketUrl(gameSessionId, ticket) {
    if (this.isFileProtocol()) {
      throw new Error(
        'file: 環境ではオフライン専用モードのためリアルタイム同期 WebSocket は利用できません。'
      );
    }
    const targetId = typeof gameSessionId === 'string' ? gameSessionId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('gameSessionId は非空文字列である必要があります。');
    }
    const targetTicket = typeof ticket === 'string' ? ticket.trim() : '';
    if (targetTicket.length === 0) {
      throw new Error('WebSocket 接続チケットは非空文字列である必要があります。');
    }

    const rawBase =
      this.#apiBaseUrl.length > 0
        ? this.#apiBaseUrl
        : typeof this.#location?.origin === 'string'
          ? this.#location.origin.trim()
          : '';
    if (rawBase.length === 0 || rawBase === 'null') {
      throw new Error('WebSocket 接続先のオリジンを解決できません。');
    }

    let parsed;
    try {
      parsed = new URL(rawBase);
    } catch {
      throw new Error(`WebSocket 接続先のベース URL 形式が不正です: ${rawBase}`);
    }

    let wsProtocol;
    if (parsed.protocol === 'https:') {
      wsProtocol = 'wss:';
    } else if (parsed.protocol === 'http:') {
      wsProtocol = 'ws:';
    } else {
      throw new Error(`WebSocket 接続に対応していない URL スキームです: ${parsed.protocol}`);
    }
    if (!parsed.host || parsed.host.trim().length === 0) {
      throw new Error(`WebSocket 接続先のホストが不正です: ${rawBase}`);
    }

    const basePath = parsed.pathname.replace(/\/+$/, '');
    return `${wsProtocol}//${parsed.host}${basePath}/api/v1/sessions/${encodeURIComponent(targetId)}/ws?ticket=${encodeURIComponent(targetTicket)}`;
  }

  // =========================================================================
  // Phase 5 API: フリー雀荘モード（フリー計算ルール CRUD・フリー対局 CRUD/更新）
  // =========================================================================

  /**
   * クラウド REST API へ送信するフリー計算ルールペイロード（`createFreeRule` / `updateFreeRule` / `baseRule`）の全制約を厳格検証する（`RULE-FREE-002`）。
   * 卓人数（`3` または `4`）、非空ルール名、および非負整数単価群を検証し、不正時は通信を行わず例外を送出する。
   * @param {unknown} rulePayload 検証対象のフリー計算ルールペイロード
   * @param {{ label?: string }} [options] 検証オプション
   */
  validateCloudFreeRulePayload(rulePayload, options = {}) {
    const { label = 'フリー計算ルール' } = options;
    if (!rulePayload || typeof rulePayload !== 'object' || Array.isArray(rulePayload)) {
      throw new Error(`${label} パラメータはオブジェクトである必要があります。`);
    }
    if (
      rulePayload.freeRuleId !== undefined &&
      rulePayload.freeRuleId !== null &&
      (typeof rulePayload.freeRuleId !== 'string' || rulePayload.freeRuleId.trim().length === 0)
    ) {
      throw new Error(`${label} の freeRuleId は非空文字列である必要があります。`);
    }
    if (typeof rulePayload.ruleName !== 'string' || rulePayload.ruleName.trim().length === 0) {
      throw new Error(`${label} の ruleName は非空文字列である必要があります。`);
    }
    if (rulePayload.tablePlayerCount !== 3 && rulePayload.tablePlayerCount !== 4) {
      throw new Error(
        `${label} の tablePlayerCount は 3 または 4 である必要があります: ${String(rulePayload.tablePlayerCount)}`
      );
    }
    if (
      Object.prototype.hasOwnProperty.call(rulePayload, 'isPreset') &&
      rulePayload.isPreset !== undefined &&
      typeof rulePayload.isPreset !== 'boolean'
    ) {
      throw new Error(`${label} の isPreset は真偽値である必要があります。`);
    }
    const nonNegativeIntFields = [
      ['pointRateAmount', '換算単価'],
      ['chipRateAmount', 'チップ単価'],
      ['gameFeeAmount', 'ゲーム代単価'],
      ['topPrizeFeeAmount', 'トップ賞単価'],
    ];
    for (let i = 0; i < nonNegativeIntFields.length; i += 1) {
      const [key, fieldLabel] = nonNegativeIntFields[i];
      if (!Number.isSafeInteger(rulePayload[key]) || rulePayload[key] < 0) {
        throw new Error(
          `${label} の ${fieldLabel}（${key}）は 0 以上の整数である必要があります: ${String(rulePayload[key])}`
        );
      }
    }
  }

  /**
   * 本人所有のフリー計算ルール台帳一覧（`GET /api/v1/free-rules`）を取得し `#freeRulesMeta` を同期する（`RULE-FREE-009`）。
   * @returns {Promise<{ freeRules: Array<object> }>} フリー計算ルール一覧
   */
  async listFreeRules() {
    this.assertCloudAvailable();
    const result = await this.requestJson({
      method: 'GET',
      pathname: '/api/v1/free-rules',
      requiresAuth: true,
    });
    if (!Array.isArray(result.freeRules)) {
      throw new Error('フリー計算ルール一覧応答の形式が不正です。');
    }
    const validatedMetas = [];
    for (let i = 0; i < result.freeRules.length; i += 1) {
      validatedMetas.push(this.buildFreeRuleMetaRecord(result.freeRules[i]));
    }
    this.#freeRulesMeta.clear();
    for (let i = 0; i < validatedMetas.length; i += 1) {
      this.#freeRulesMeta.set(validatedMetas[i].freeRuleId, validatedMetas[i]);
    }
    return { freeRules: this.freeRulesMeta() };
  }

  /**
   * 本人のフリー計算ルール台帳の先頭へ新規ルールを登録（`POST /api/v1/free-rules`）し `#freeRulesMeta` を同期する（`RULE-FREE-002` / `RULE-FREE-009`）。
   * @param {object} rulePayload フリー計算ルール仕様オブジェクト
   * @returns {Promise<{ freeRule: object }>} 作成されたフリー計算ルール
   */
  async createFreeRule(rulePayload) {
    this.assertCloudAvailable();
    this.validateCloudFreeRulePayload(rulePayload, { label: 'フリー計算ルール登録' });
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/free-rules',
      body: rulePayload,
      requiresAuth: true,
    });
    if (!result.freeRule || typeof result.freeRule !== 'object') {
      throw new Error('フリー計算ルール登録応答の形式が不正です。');
    }
    const validated = this.buildFreeRuleMetaRecord(result.freeRule);
    for (const [id, existing] of this.#freeRulesMeta.entries()) {
      if (id !== validated.freeRuleId && Number.isSafeInteger(existing.displayOrder)) {
        existing.displayOrder += 1;
      }
    }
    this.#freeRulesMeta.set(validated.freeRuleId, validated);
    return { freeRule: JSON.parse(JSON.stringify(validated)) };
  }

  /**
   * `LOCK_VERSION` 楽観ロック付きでフリー計算ルールを更新（`PATCH /api/v1/free-rules/:freeRuleId`）し `#freeRulesMeta` を同期する（`RULE-FREE-009`）。
   * `409 Conflict` 応答に `details.freeRule` が含まれる場合は最新メタデータを同期したうえで明示エラーを送出する。
   * @param {string} freeRuleId 更新対象フリー計算ルール ID
   * @param {object} rulePayload 更新仕様オブジェクト（`baseVersion` 必須）
   * @returns {Promise<{ freeRule: object }>} 更新後フリー計算ルール
   */
  async updateFreeRule(freeRuleId, rulePayload) {
    this.assertCloudAvailable();
    const targetId = typeof freeRuleId === 'string' ? freeRuleId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('freeRuleId は非空文字列である必要があります。');
    }
    if (!rulePayload || typeof rulePayload !== 'object' || Array.isArray(rulePayload)) {
      throw new Error('フリー計算ルール更新パラメータはオブジェクトである必要があります。');
    }
    if (!Number.isSafeInteger(rulePayload.baseVersion) || rulePayload.baseVersion < 1) {
      throw new Error('フリー計算ルール更新の楽観ロックバージョンが不正です。');
    }
    this.validateCloudFreeRulePayload(rulePayload, { label: 'フリー計算ルール更新' });
    try {
      const result = await this.requestJson({
        method: 'PATCH',
        pathname: `/api/v1/free-rules/${encodeURIComponent(targetId)}`,
        body: rulePayload,
        requiresAuth: true,
      });
      if (!result.freeRule || typeof result.freeRule !== 'object') {
        throw new Error('フリー計算ルール更新応答の形式が不正です。');
      }
      const recorded = this.recordFreeRuleMeta(result.freeRule);
      return { freeRule: recorded };
    } catch (err) {
      if (
        err &&
        err.status === 409 &&
        err.details &&
        typeof err.details === 'object' &&
        err.details.freeRule
      ) {
        this.recordFreeRuleMeta(err.details.freeRule);
      }
      throw err;
    }
  }

  /**
   * フリー計算ルールを台帳から物理削除（`DELETE /api/v1/free-rules/:freeRuleId`）し `#freeRulesMeta` から除去する（`RULE-FREE-002` / `RULE-FREE-009`）。
   * @param {string} freeRuleId 削除対象フリー計算ルール ID
   * @param {number|null} [baseVersion] 任意の楽観ロックバージョン
   * @returns {Promise<{ deleted: true, freeRuleId: string }>} 削除確定結果
   */
  async deleteFreeRule(freeRuleId, baseVersion = null) {
    this.assertCloudAvailable();
    const targetId = typeof freeRuleId === 'string' ? freeRuleId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('freeRuleId は非空文字列である必要があります。');
    }
    if (baseVersion !== null && (!Number.isSafeInteger(baseVersion) || baseVersion < 1)) {
      throw new Error('フリー計算ルール削除の楽観ロックバージョンが不正です。');
    }
    const body = baseVersion !== null ? { baseVersion } : undefined;
    try {
      const result = await this.requestJson({
        method: 'DELETE',
        pathname: `/api/v1/free-rules/${encodeURIComponent(targetId)}`,
        body,
        requiresAuth: true,
      });
      if (result.deleted !== true || result.freeRuleId !== targetId) {
        throw new Error('フリー計算ルール削除応答の形式が不正です。');
      }
      this.#freeRulesMeta.delete(targetId);
      return {
        deleted: true,
        freeRuleId: targetId,
      };
    } catch (err) {
      if (
        err &&
        err.status === 409 &&
        err.details &&
        typeof err.details === 'object' &&
        err.details.freeRule
      ) {
        this.recordFreeRuleMeta(err.details.freeRule);
      }
      throw err;
    }
  }

  /**
   * ログイン本人が所有する全 ACTIVE フリー対局一覧（`GET /api/v1/free-sessions`）を取得する（`RULE-FREE-009`）。
   * `syncMetadata === true`（既定）時は全件検証後に `#freeSessionsMeta` を最新一覧へ同期し、
   * `syncMetadata === false` 時は `#freeSessionsMeta` を変更せず厳格検証済みのコピーのみ返却する。
   * @param {{ syncMetadata?: boolean }} [options] 取得オプション
   * @returns {Promise<{ freeSessions: Array<object> }>} フリー対局一覧
   */
  async listFreeSessions(options = {}) {
    this.assertCloudAvailable();
    if (options !== null && typeof options !== 'object') {
      throw new Error('listFreeSessions のオプションはオブジェクトである必要があります。');
    }
    const syncMetadata = options?.syncMetadata !== undefined ? options.syncMetadata : true;
    if (typeof syncMetadata !== 'boolean') {
      throw new Error(`syncMetadata は真偽値である必要があります: ${String(syncMetadata)}`);
    }
    const result = await this.requestJson({
      method: 'GET',
      pathname: '/api/v1/free-sessions',
      requiresAuth: true,
    });
    if (!Array.isArray(result.freeSessions)) {
      throw new Error('フリー対局一覧応答の形式が不正です。');
    }
    const validatedMetas = [];
    for (let i = 0; i < result.freeSessions.length; i += 1) {
      validatedMetas.push(this.buildFreeSessionMetaRecord(result.freeSessions[i]));
    }
    if (syncMetadata) {
      this.#freeSessionsMeta.clear();
      for (let i = 0; i < validatedMetas.length; i += 1) {
        this.#freeSessionsMeta.set(validatedMetas[i].freeSessionId, validatedMetas[i]);
      }
    }
    return { freeSessions: JSON.parse(JSON.stringify(result.freeSessions)) };
  }

  /**
   * 単一フリー対局の詳細スナップショット（`GET /api/v1/free-sessions/:id`）を取得し `#freeSessionsMeta` を最新化する（`RULE-FREE-009`）。
   * 対象フリー対局が論理削除済み（`410 Gone`）の場合は `#freeSessionsMeta` から除去したうえで `410` エラーを送出する。
   * @param {string} freeSessionId 対象フリー対局セッション ID
   * @returns {Promise<{ freeSession: object }>} フリー対局詳細
   */
  async getFreeSession(freeSessionId) {
    this.assertCloudAvailable();
    const targetId = typeof freeSessionId === 'string' ? freeSessionId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('freeSessionId は非空文字列である必要があります。');
    }
    try {
      const result = await this.requestJson({
        method: 'GET',
        pathname: `/api/v1/free-sessions/${encodeURIComponent(targetId)}`,
        requiresAuth: true,
      });
      if (!result.freeSession || typeof result.freeSession !== 'object') {
        throw new Error('フリー対局詳細応答の形式が不正です。');
      }
      this.recordFreeSessionMeta(result.freeSession);
      return { freeSession: JSON.parse(JSON.stringify(result.freeSession)) };
    } catch (err) {
      if (err && err.status === 410) {
        this.#freeSessionsMeta.delete(targetId);
      }
      throw err;
    }
  }

  /**
   * 新規クラウドフリー対局を `mutationId` 冪等で作成（`POST /api/v1/free-sessions`）し `#freeSessionsMeta` へ反映する（`RULE-FREE-009`）。
   * @param {object} command フリー対局作成コマンドオブジェクト
   * @returns {Promise<{ mutationId: string, freeSession: object }>} 作成確定結果
   */
  async createFreeSession(command) {
    this.assertCloudAvailable();
    if (!command || typeof command !== 'object' || Array.isArray(command)) {
      throw new Error('フリー対局作成パラメータはオブジェクトである必要があります。');
    }
    if (typeof command.gameDate !== 'string' || command.gameDate.trim().length === 0) {
      throw new Error('フリー対局作成の gameDate は必須です。');
    }
    if (typeof command.freeRuleId !== 'string' || command.freeRuleId.trim().length === 0) {
      throw new Error('フリー対局作成の freeRuleId は必須です。');
    }
    if (command.baseRule !== undefined && command.baseRule !== null) {
      this.validateCloudFreeRulePayload(command.baseRule, { label: 'baseRule' });
    }
    const mutationId =
      typeof command.mutationId === 'string' && command.mutationId.trim().length > 0
        ? command.mutationId.trim()
        : this.generateMutationId();
    const payload = {
      ...command,
      mutationId,
    };
    const result = await this.requestJson({
      method: 'POST',
      pathname: '/api/v1/free-sessions',
      body: payload,
      requiresAuth: true,
    });
    if (
      typeof result.mutationId !== 'string' ||
      !result.freeSession ||
      typeof result.freeSession !== 'object'
    ) {
      throw new Error('フリー対局作成応答の形式が不正です。');
    }
    this.recordFreeSessionMeta(result.freeSession);
    return JSON.parse(JSON.stringify(result));
  }

  /**
   * フリー対局更新コマンド（`POST /api/v1/free-sessions/:id/mutations`）を `baseVersion`・`mutationId` 付きで送信する（`RULE-FREE-009`）。
   * - `409 Conflict`（バージョン競合）受信時は `RULE-CLD-009` に従い `#freeSessionsMeta` を自動上書きせず、
   *   最新スナップショット（応答未同梱時は `GET /api/v1/free-sessions/:id` で取得）を `err.details.freeSession` / `err.details.latestSnapshot` へ格納して送出する。
   * - `410 Gone`（論理削除済み）受信時は `#freeSessionsMeta` から除去したうえで `410` エラーを送出する。
   * @param {string} freeSessionId 対象フリー対局セッション ID
   * @param {{
   *   mutationId?: string,
   *   baseVersion: number,
   *   commandType: string,
   *   payload?: object|null
   * }} command 更新コマンド
   * @returns {Promise<object>} 更新確定結果または論理削除確定結果
   */
  async mutateFreeSession(freeSessionId, command) {
    this.assertCloudAvailable();
    const targetId = typeof freeSessionId === 'string' ? freeSessionId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('freeSessionId は非空文字列である必要があります。');
    }
    if (!command || typeof command !== 'object' || Array.isArray(command)) {
      throw new Error('フリー対局更新コマンドはオブジェクトである必要があります。');
    }
    const commandType =
      typeof command.commandType === 'string' ? command.commandType.trim() : '';
    if (commandType.length === 0) {
      throw new Error('commandType は非空文字列である必要があります。');
    }
    if (!Number.isSafeInteger(command.baseVersion) || command.baseVersion < 1) {
      throw new Error('フリー対局更新の baseVersion は 1 以上の整数である必要があります。');
    }
    const mutationId =
      typeof command.mutationId === 'string' && command.mutationId.trim().length > 0
        ? command.mutationId.trim()
        : this.generateMutationId();

    const body = {
      mutationId,
      baseVersion: command.baseVersion,
      commandType,
    };
    if (command.payload !== undefined && command.payload !== null) {
      if (typeof command.payload !== 'object' || Array.isArray(command.payload)) {
        throw new Error('payload はオブジェクトまたは null である必要があります。');
      }
      if (
        commandType === 'UPDATE_SETTINGS' &&
        command.payload.baseRule !== undefined &&
        command.payload.baseRule !== null
      ) {
        this.validateCloudFreeRulePayload(command.payload.baseRule, {
          label: 'UPDATE_SETTINGS の baseRule',
        });
      }
      body.payload = command.payload;
    }

    let result;
    try {
      result = await this.requestJson({
        method: 'POST',
        pathname: `/api/v1/free-sessions/${encodeURIComponent(targetId)}/mutations`,
        body,
        requiresAuth: true,
      });
    } catch (err) {
      if (err && err.status === 410) {
        this.#freeSessionsMeta.delete(targetId);
        throw err;
      }
      if (err && err.status === 409) {
        if (err.code === 'FREE_SESSION_ALREADY_DELETED') {
          this.#freeSessionsMeta.delete(targetId);
          throw err;
        }
        const details =
          err.details && typeof err.details === 'object' && !Array.isArray(err.details)
            ? err.details
            : null;
        let latestSnapshot =
          details &&
          details.freeSession &&
          typeof details.freeSession === 'object' &&
          !Array.isArray(details.freeSession)
            ? details.freeSession
            : details &&
                details.latestSnapshot &&
                typeof details.latestSnapshot === 'object' &&
                !Array.isArray(details.latestSnapshot)
              ? details.latestSnapshot
              : null;

        let fetchedFallback = false;
        if (latestSnapshot === null && err.code === 'VERSION_CONFLICT') {
          let fetched;
          try {
            fetched = await this.requestJson({
              method: 'GET',
              pathname: `/api/v1/free-sessions/${encodeURIComponent(targetId)}`,
              requiresAuth: true,
            });
          } catch (fetchErr) {
            if (fetchErr && fetchErr.status === 410) {
              this.#freeSessionsMeta.delete(targetId);
            }
            throw fetchErr;
          }
          if (!fetched || !fetched.freeSession || typeof fetched.freeSession !== 'object') {
            throw new Error('409 Conflict 後のフリー対局最新スナップショット取得応答が不正です。');
          }
          latestSnapshot = fetched.freeSession;
          fetchedFallback = true;
        }

        if (latestSnapshot !== null) {
          this.buildFreeSessionMetaRecord(latestSnapshot);
          const snapshotCopy = JSON.parse(JSON.stringify(latestSnapshot));
          err.details = {
            ...(details ?? {}),
            currentVersion: fetchedFallback
              ? snapshotCopy.lockVersion
              : details && Number.isSafeInteger(details.currentVersion)
                ? details.currentVersion
                : snapshotCopy.lockVersion,
            latestSnapshot: snapshotCopy,
            freeSession: JSON.parse(JSON.stringify(snapshotCopy)),
          };
        }
        throw err;
      }
      throw err;
    }

    if (result.commandType === 'DELETE_SESSION' && result.deleted === true) {
      if (
        result.freeSessionId !== targetId ||
        result.sessionStatus !== 'DELETED' ||
        !Number.isSafeInteger(result.lockVersion)
      ) {
        throw new Error('フリー対局論理削除応答の形式が不正です。');
      }
      this.#freeSessionsMeta.delete(targetId);
      return JSON.parse(JSON.stringify(result));
    }
    if (
      !result.freeSession ||
      typeof result.freeSession !== 'object' ||
      !Number.isSafeInteger(result.lockVersion)
    ) {
      throw new Error('フリー対局更新応答の形式が不正です。');
    }
    this.recordFreeSessionMeta(result.freeSession);
    return JSON.parse(JSON.stringify(result));
  }
}
