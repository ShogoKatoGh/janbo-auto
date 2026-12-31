/**
 * iOS Capacitor ネイティブプラグイン（`SignInWithApple`）および Web 版 Apple JS SDK（`AppleID.auth`）から
 * Sign in with Apple の資格情報（`idToken`・`authorizationCode`・`displayName`）を取得するブリッジクラスである。
 * 認証プロバイダが利用できない環境や必須トークン欠落時は暗黙補完せず明示エラーを送出する。
 */
export class AppleAuthBridge {
  /** @type {{ isNativePlatform?: Function, Plugins?: { SignInWithApple?: { authorize?: Function } }, nativePromise?: Function }|null} */
  #capacitor;
  /** @type {{ auth?: { signIn?: Function } }|null} */
  #appleIdGlobal;
  /** @type {string} */
  #scopes;

  /**
   * Capacitor ブリッジと Web 用 AppleID グローバル参照を受け取り認証ブリッジを生成する。
   * @param {{
   *   capacitor?: { isNativePlatform?: Function, Plugins?: { SignInWithApple?: { authorize?: Function } }, nativePromise?: Function }|null,
   *   appleIdGlobal?: { auth?: { signIn?: Function } }|null,
   *   scopes?: string
   * }} [options] 初期化オプション
   */
  constructor(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('AppleAuthBridge の設定オプションはオブジェクトである必要がある');
    }
    const {
      capacitor = typeof globalThis !== 'undefined' && globalThis.Capacitor
        ? globalThis.Capacitor
        : null,
      appleIdGlobal = typeof globalThis !== 'undefined' && globalThis.AppleID
        ? globalThis.AppleID
        : null,
      scopes = 'email name',
    } = options;

    if (typeof scopes !== 'string' || scopes.trim().length === 0) {
      throw new Error('AppleAuthBridge の scopes は非空文字列である必要がある');
    }

    this.#capacitor = capacitor;
    this.#appleIdGlobal = appleIdGlobal;
    this.#scopes = scopes.trim();
  }

  /**
   * 現在の実行環境が Capacitor ネイティブアプリ環境であるかを判定する。
   * @returns {boolean} ネイティブ環境であれば `true`
   */
  isNativePlatform() {
    return Boolean(
      this.#capacitor &&
        typeof this.#capacitor.isNativePlatform === 'function' &&
        this.#capacitor.isNativePlatform() === true
    );
  }

  /**
   * Capacitor ネイティブの `SignInWithApple` プラグインが利用可能かを判定する。
   * @returns {boolean} ネイティブプラグイン呼び出し可能であれば `true`
   */
  hasNativePlugin() {
    if (!this.isNativePlatform()) {
      return false;
    }
    const plugin = this.#capacitor?.Plugins?.SignInWithApple;
    if (plugin && typeof plugin.authorize === 'function') {
      return true;
    }
    return typeof this.#capacitor?.nativePromise === 'function';
  }

  /**
   * Web 環境の `AppleID.auth.signIn` が利用可能かを判定する。
   * @returns {boolean} Web Apple JS SDK が利用可能であれば `true`
   */
  hasWebAppleId() {
    return Boolean(
      !this.isNativePlatform() &&
        this.#appleIdGlobal &&
        typeof this.#appleIdGlobal === 'object' &&
        this.#appleIdGlobal.auth &&
        typeof this.#appleIdGlobal.auth.signIn === 'function'
    );
  }

  /**
   * いずれかの Sign in with Apple 実行手段が利用可能であるかを判定する。
   * @returns {boolean} 利用可能であれば `true`
   */
  isAvailable() {
    return this.hasNativePlugin() || this.hasWebAppleId();
  }

  /**
   * `CloudSyncClient` の `appleAuthProvider` へ渡すコールバック関数を返す。
   * 利用可能な実行手段が存在しない環境では `null` を返し、`CloudSyncClient` 側の未提供エラー契約を維持する。
   * @returns {(() => Promise<{ idToken: string, authorizationCode: string, displayName: string|null }>)|null} 認証プロバイダ関数または `null`
   */
  toProviderFunction() {
    if (!this.isAvailable()) {
      return null;
    }
    return () => this.authorize();
  }

  /**
   * 実行環境に応じた Sign in with Apple 認証を実行し、正規化済みの資格情報を返す。
   * トークン欠落や不正応答を検知した場合は暗黙補完せず明示エラーを送出する。
   * @returns {Promise<{ idToken: string, authorizationCode: string, displayName: string|null }>} 正規化済み Apple 資格情報
   */
  async authorize() {
    if (this.hasNativePlugin()) {
      const payload = { scopes: this.#scopes };
      const plugin = this.#capacitor?.Plugins?.SignInWithApple;
      const rawResult =
        plugin && typeof plugin.authorize === 'function'
          ? await plugin.authorize(payload)
          : await this.#capacitor.nativePromise('SignInWithApple', 'authorize', payload);
      return this.normalizeNativeResponse(rawResult);
    }

    if (this.hasWebAppleId()) {
      const rawResult = await this.#appleIdGlobal.auth.signIn();
      return this.normalizeWebResponse(rawResult);
    }

    throw new Error('Sign in with Apple はこの環境では利用できません（認証プロバイダ未設定）。');
  }

  /**
   * Capacitor ネイティブプラグイン応答から `idToken`・`authorizationCode`・`displayName` を抽出・検証する。
   * @param {unknown} rawResult ネイティブプラグイン応答
   * @returns {{ idToken: string, authorizationCode: string, displayName: string|null }} 正規化済み資格情報
   */
  normalizeNativeResponse(rawResult) {
    const body =
      rawResult && typeof rawResult === 'object' && rawResult.response && typeof rawResult.response === 'object'
        ? rawResult.response
        : rawResult;
    if (!body || typeof body !== 'object') {
      throw new Error('Sign in with Apple から有効な認証応答を取得できませんでした。');
    }
    const idToken =
      typeof body.identityToken === 'string' && body.identityToken.trim().length > 0
        ? body.identityToken.trim()
        : typeof body.idToken === 'string' && body.idToken.trim().length > 0
          ? body.idToken.trim()
          : '';
    const authorizationCode =
      typeof body.authorizationCode === 'string' && body.authorizationCode.trim().length > 0
        ? body.authorizationCode.trim()
        : '';
    if (idToken.length === 0 || authorizationCode.length === 0) {
      throw new Error('Sign in with Apple から有効な認証トークンを取得できませんでした。');
    }
    const displayName = this.buildDisplayName(body.familyName, body.givenName);
    return {
      idToken,
      authorizationCode,
      displayName,
    };
  }

  /**
   * Web Apple JS SDK 応答から `idToken`・`authorizationCode`・`displayName` を抽出・検証する。
   * @param {unknown} rawResult AppleID.auth.signIn 応答
   * @returns {{ idToken: string, authorizationCode: string, displayName: string|null }} 正規化済み資格情報
   */
  normalizeWebResponse(rawResult) {
    const auth =
      rawResult && typeof rawResult === 'object' && rawResult.authorization && typeof rawResult.authorization === 'object'
        ? rawResult.authorization
        : null;
    if (!auth) {
      throw new Error('Sign in with Apple から有効な認証応答を取得できませんでした。');
    }
    const idToken = typeof auth.id_token === 'string' ? auth.id_token.trim() : '';
    const authorizationCode = typeof auth.code === 'string' ? auth.code.trim() : '';
    if (idToken.length === 0 || authorizationCode.length === 0) {
      throw new Error('Sign in with Apple から有効な認証トークンを取得できませんでした。');
    }
    const nameObj =
      rawResult.user && typeof rawResult.user === 'object' && rawResult.user.name && typeof rawResult.user.name === 'object'
        ? rawResult.user.name
        : null;
    const displayName = this.buildDisplayName(nameObj?.lastName, nameObj?.firstName);
    return {
      idToken,
      authorizationCode,
      displayName,
    };
  }

  /**
   * 姓・名の情報から初回ログイン時の既定表示名（前後空白除去・最大16文字）を組み立てる。
   * 双方未提供の場合は `null` を返す。
   * @param {unknown} familyName 姓
   * @param {unknown} givenName 名
   * @returns {string|null} 結合済み表示名または `null`
   */
  buildDisplayName(familyName, givenName) {
    const parts = [];
    if (typeof familyName === 'string' && familyName.trim().length > 0) {
      parts.push(familyName.trim());
    }
    if (typeof givenName === 'string' && givenName.trim().length > 0) {
      parts.push(givenName.trim());
    }
    if (parts.length === 0) {
      return null;
    }
    const combined = parts.join(' ').trim();
    return combined.length > 16 ? combined.slice(0, 16) : combined;
  }
}
