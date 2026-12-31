import { ScoringRuleList } from '../domain/index.js';

/**
 * 雀卓のクラウド認証・アカウント管理・初期同期（initial-upload / bootstrap）を担う通信クライアントクラスである。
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
  /** @type {Promise<object>|null} */
  #refreshPromise;
  /** @type {number} */
  #mutationSeq;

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
    this.#refreshPromise = null;
    this.#mutationSeq = 1;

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
   * メモリ上に有効な Access Token とアカウント情報を保持してログイン済みであるかを返す。
   * @returns {boolean} ログイン済みであれば `true`
   */
  isAuthenticated() {
    return this.#accessToken !== null && this.#accountDetails !== null;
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
   * メモリ上の認証トークン・アカウント情報・承認待ち件数およびストレージ上の Refresh Token を即時破棄する。
   */
  clearSession() {
    this.#accessToken = null;
    this.#accessTokenExpiresAt = null;
    this.#refreshTokenExpiresAt = null;
    this.#accountDetails = null;
    this.#pendingApprovalCount = 0;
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
   * 認証必須リクエストで `401 Unauthorized` を受け取った場合は、Refresh Token による1回限りのリフレッシュ後に元のリクエストを再試行する。
   * @param {{
   *   method: 'GET'|'POST'|'PATCH'|'DELETE',
   *   pathname: string,
   *   body?: unknown,
   *   bodyFactory?: (() => unknown)|null,
   *   requiresAuth?: boolean,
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

    const headers = {
      Accept: 'application/json',
    };
    if (requiresAuth && this.#accessToken !== null) {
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

    if (response.status === 401 && requiresAuth && !retriedAfterRefresh) {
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
   * 5段階アカウント削除（`DELETE /api/v1/account`）を実行し、確定後にローカル認証・同期状態を即時破棄する。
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
   * 初回ローカルデータ一式を `POST /api/v1/sync/initial-upload` へ冪等アップロードする。
   * @param {import('../domain/JanboStore.js').JanboStore} store 送信元ローカルストア
   * @param {{ mutationId?: string }} [options] アップロードオプション
   * @returns {Promise<{ mutationId: string, uploaded: { guestCount: number, ruleCount: number, sessionCount: number, halfGameCount: number } }>} アップロード結果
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
    this.#pendingApprovalCount = result.pendingApprovalCount;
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
   * 端末内のローカルストアに初回ログイン統合確認が必要な既存データ（プレイヤー・対局・初期プリセット以外のルール変更）が存在するかを判定する。
   * 初期状態（プレイヤー0人・対局0件・プリセット5種そのまま）のときのみ `false` を返す（`RULE-CLD-003`）。
   * @param {import('../domain/JanboStore.js').JanboStore} store 判定対象のローカルストア
   * @returns {boolean} 既存ローカルデータが存在すれば `true`
   */
  hasLocalUserData(store) {
    if (!store || typeof store.players !== 'function' || typeof store.rules !== 'function' || typeof store.sessions !== 'function') {
      throw new Error('ローカルデータ判定対象の JanboStore が不正である');
    }
    if (store.players().count() > 0 || store.sessions().count() > 0) {
      return true;
    }
    const defaultRules = new ScoringRuleList();
    defaultRules.loadPresets();
    const currentRuleRecords = store.rules().toRecords();
    const defaultRuleRecords = defaultRules.toRecords();
    if (currentRuleRecords.length !== defaultRuleRecords.length) {
      return true;
    }
    return JSON.stringify(currentRuleRecords) !== JSON.stringify(defaultRuleRecords);
  }

  /**
   * ローカルの `JanboStore` 一式を `POST /api/v1/sync/initial-upload`（`InitialUploadPayload`）契約のリクエスト JSON へ変換する。
   * @param {import('../domain/JanboStore.js').JanboStore} store 変換元ローカルストア
   * @param {string} [mutationId] 冪等更新識別子（省略時は自動採番）
   * @returns {object} `InitialUploadPayload` 互換オブジェクト
   */
  buildInitialUploadPayload(store, mutationId) {
    if (!store || typeof store.players !== 'function' || typeof store.rules !== 'function' || typeof store.sessions !== 'function') {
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

    return {
      mutationId: resolvedMutationId,
      selfPlayerId: store.selfPlayerId(),
      players,
      rules,
      sessions,
    };
  }

  /**
   * クラウド `GET /api/v1/sync/bootstrap` の応答一式を、ローカル `JanboStore.importJson` の2段階整合性検証へ適合する JSON 文字列へ変換する。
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
      !Array.isArray(bootstrap.guests) ||
      !Array.isArray(bootstrap.rules) ||
      !Array.isArray(bootstrap.sessions)
    ) {
      throw new Error('bootstrap データの必須構造が欠落している');
    }

    const accountUser = bootstrap.account.user;
    const isCompletelyEmpty =
      bootstrap.guests.length === 0 &&
      bootstrap.rules.length === 0 &&
      bootstrap.sessions.length === 0;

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
    const ruleRecords = bootstrap.rules.map((r) => ({
      id: r.scoringRuleId,
      name: r.ruleName,
      isPreset: Boolean(r.isPreset),
      startPoints: r.startScoreAmount,
      returnPoints: r.returnScoreAmount,
      uma: [
        requireTenthPointNumber(r.uma1stTenth, '計算ルール ウマ1位'),
        requireTenthPointNumber(r.uma2ndTenth, '計算ルール ウマ2位'),
        requireTenthPointNumber(r.uma3rdTenth, '計算ルール ウマ3位'),
        requireTenthPointNumber(r.uma4thTenth, '計算ルール ウマ4位'),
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
    }));

    if (ruleRecords.length === 0) {
      const presetRules = new ScoringRuleList();
      presetRules.loadPresets();
      ruleRecords.push(...presetRules.toRecords());
    }

    const ruleById = new Map();
    for (const r of ruleRecords) {
      ruleById.set(r.id, r);
    }

    if (isCompletelyEmpty) {
      return JSON.stringify(
        {
          version: 1,
          currentSessionId: null,
          selfPlayerId: null,
          players: [],
          rules: ruleRecords,
          sessions: [],
          sessionParticipants: [],
          halfGames: [],
          halfGameEntries: [],
          settledTransfers: [],
        },
        null,
        2
      );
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

    const selfParticipatesInSession = bootstrap.sessions.some((s) =>
      Array.isArray(s.participants) &&
      s.participants.some((p) => p.participantType === 'USER' && p.userId === accountUser.userId)
    );
    const trimmedAccountName = String(accountUser.displayName ?? '').trim();
    const guestHasSameNameAsAccount = bootstrap.guests.some(
      (g) => String(g.playerName ?? '').trim() === trimmedAccountName
    );

    let selfPlayerId = null;
    if (selfParticipatesInSession || !guestHasSameNameAsAccount) {
      selfPlayerId = accountUser.userId;
      playerById.set(accountUser.userId, {
        id: accountUser.userId,
        name: allocateUniqueName(accountUser.displayName),
      });
    }

    for (const guest of bootstrap.guests) {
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
      if (s.inputModeType !== 'raw' && s.inputModeType !== 'point') {
        throw new Error(`未定義の入力方式である: ${String(s.inputModeType)}`);
      }
      let resolvedRuleId = null;
      let resolvedRuleAdjustment = null;

      if (s.inputModeType === 'raw') {
        if (!s.appliedRule || typeof s.appliedRule !== 'object') {
          throw new Error(`素点入力対局に凍結ルールスナップショットが欠落している: ${s.gameSessionId}`);
        }
        const applied = s.appliedRule;
        const appliedUma = [
          requireTenthPointNumber(applied.uma1stTenth, '凍結ルール ウマ1位'),
          requireTenthPointNumber(applied.uma2ndTenth, '凍結ルール ウマ2位'),
          requireTenthPointNumber(applied.uma3rdTenth, '凍結ルール ウマ3位'),
          requireTenthPointNumber(applied.uma4thTenth, '凍結ルール ウマ4位'),
        ];
        const appliedTobiBonus = requireTenthPointNumber(applied.tobiBonusTenth, '凍結ルール トビ賞');
        const appliedYakitoriPenalty = requireTenthPointNumber(
          applied.yakitoriPenaltyTenth,
          '凍結ルール 焼き鳥ペナルティ'
        );
        const baseRule = s.scoringRuleId ? ruleById.get(s.scoringRuleId) ?? null : null;
        const canAttachToBase =
          baseRule !== null &&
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
          const frozenRuleId = `frozen_${s.gameSessionId}`;
          if (!ruleById.has(frozenRuleId)) {
            const frozenRule = {
              id: frozenRuleId,
              name: applied.ruleName,
              isPreset: false,
              startPoints: applied.startScoreAmount,
              returnPoints: applied.returnScoreAmount,
              uma: appliedUma,
              roundingUnit: applied.roundingUnitAmount,
              roundingMethod:
                applied.roundingUnitAmount === 100 ? 'none' : applied.roundingMethodType,
              tieRule: applied.tieRuleType,
              tobiEnabled: Boolean(applied.tobiEnabled),
              tobiBonus: appliedTobiBonus,
              hakoshita: Boolean(applied.hakoshita),
              yakitoriEnabled: Boolean(applied.yakitoriEnabled),
              yakitoriPenalty: appliedYakitoriPenalty,
              yakitoriMode: applied.yakitoriModeType,
            };
            ruleRecords.push(frozenRule);
            ruleById.set(frozenRuleId, frozenRule);
          }
          resolvedRuleId = frozenRuleId;
          resolvedRuleAdjustment = null;
        }
      }

      sessionRecords.push({
        id: s.gameSessionId,
        date: s.gameDate,
        memo: typeof s.memoText === 'string' ? s.memoText : '',
        inputMode: s.inputModeType,
        ruleId: resolvedRuleId,
        ruleAdjustment: resolvedRuleAdjustment,
        rate: s.pointRateAmount,
        chipPrice: s.chipRateAmount,
        feeSplitMode: s.tableFeeSplitType,
      });

      const slotToPlayerId = new Map();
      const sortedParticipants = [...s.participants].sort((a, b) => a.slotNo - b.slotNo);
      for (let idx = 0; idx < sortedParticipants.length; idx += 1) {
        const part = sortedParticipants[idx];
        let localPlayerId;
        if (part.participantType === 'USER' && typeof part.userId === 'string' && part.userId.length > 0) {
          localPlayerId = part.userId;
          if (!playerById.has(localPlayerId)) {
            playerById.set(localPlayerId, {
              id: localPlayerId,
              name: allocateUniqueName(part.displayName),
            });
          }
        } else if (
          part.participantType === 'GUEST' &&
          part.ownerUserId === accountUser.userId &&
          typeof part.guestPlayerId === 'string' &&
          part.guestPlayerId.length > 0 &&
          playerById.has(part.guestPlayerId)
        ) {
          localPlayerId = part.guestPlayerId;
        } else if (part.participantType === 'GUEST') {
          if (
            typeof part.ownerUserId !== 'string' ||
            part.ownerUserId.trim().length === 0 ||
            typeof part.guestPlayerId !== 'string' ||
            part.guestPlayerId.trim().length === 0
          ) {
            throw new Error(
              `ゲスト参加者の所有者IDまたはゲストIDが欠落している: session=${s.gameSessionId}, slot=${String(part.slotNo)}`
            );
          }
          localPlayerId = `guest_${part.ownerUserId}_${part.guestPlayerId}`;
          if (!playerById.has(localPlayerId)) {
            playerById.set(localPlayerId, {
              id: localPlayerId,
              name: allocateUniqueName(part.displayName),
            });
          }
        } else if (part.participantType === 'WITHDRAWN') {
          localPlayerId = `withdrawn_${s.gameSessionId}_s${part.slotNo}`;
          if (!playerById.has(localPlayerId)) {
            playerById.set(localPlayerId, {
              id: localPlayerId,
              name: allocateUniqueName(part.displayName),
            });
          }
        } else {
          throw new Error(`未定義の参加者区分である: ${String(part.participantType)}`);
        }

        slotToPlayerId.set(part.slotNo, localPlayerId);
        sessionParticipants.push({
          sessionId: s.gameSessionId,
          playerId: localPlayerId,
          orderIndex: idx,
          chips: part.chipDeltaCount,
          feePaid: part.tableFeePaidAmount,
          manualFeeShare: part.manualTableFeeAmount,
        });
      }

      const sortedHalfGames = [...s.halfGames].sort((a, b) => a.halfGameNo - b.halfGameNo);
      for (const hg of sortedHalfGames) {
        halfGames.push({
          id: hg.halfGameId,
          sessionId: s.gameSessionId,
          gameNumber: hg.halfGameNo,
        });
        for (const entry of hg.entries) {
          const entryPlayerId = slotToPlayerId.get(entry.slotNo);
          if (!entryPlayerId) {
            throw new Error(`半荘明細のスロット番号が参加者に存在しない: slot=${String(entry.slotNo)}`);
          }
          if (s.inputModeType === 'raw') {
            const bustedBy =
              entry.tobiTargetSlotNo !== null && entry.tobiTargetSlotNo !== undefined
                ? slotToPlayerId.get(entry.tobiTargetSlotNo) ?? null
                : null;
            if (
              entry.tobiTargetSlotNo !== null &&
              entry.tobiTargetSlotNo !== undefined &&
              bustedBy === null
            ) {
              throw new Error(`飛ばし相手のスロット番号が参加者に存在しない: slot=${String(entry.tobiTargetSlotNo)}`);
            }
            halfGameEntries.push({
              halfGameId: hg.halfGameId,
              playerId: entryPlayerId,
              seatOrder: entry.tiePriorityOrder,
              rawScore: entry.rawScoreAmount,
              bustedBy,
              yakitori: Boolean(entry.yakitori),
            });
          } else {
            halfGameEntries.push({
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

      for (const tr of s.settledTransfers ?? []) {
        const fromPlayerId = slotToPlayerId.get(tr.fromSlotNo);
        const toPlayerId = slotToPlayerId.get(tr.toSlotNo);
        if (!fromPlayerId || !toPlayerId) {
          throw new Error(
            `ポイント移動完了のスロット番号が参加者に存在しない: ${String(tr.fromSlotNo)}->${String(tr.toSlotNo)}`
          );
        }
        settledTransfers.push({
          sessionId: s.gameSessionId,
          fromPlayerId,
          toPlayerId,
          amount: tr.transferAmount,
        });
      }
    }

    return JSON.stringify(
      {
        version: 1,
        currentSessionId: sessionRecords.length > 0 ? sessionRecords[0].id : null,
        selfPlayerId,
        players: [...playerById.values()],
        rules: ruleRecords,
        sessions: sessionRecords,
        sessionParticipants,
        halfGames,
        halfGameEntries,
        settledTransfers,
      },
      null,
      2
    );
  }
}
