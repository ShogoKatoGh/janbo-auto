/**
 * 動作環境（Web/`file:` または Capacitor ネイティブ）に応じた方法でバックアップJSONファイルを出力するエクスポータクラスである。
 * Web/`file:` 環境ではブラウザのファイルダウンロードを実行し、ネイティブ環境では `CACHE` 領域への一時ファイル出力後にOS標準共有シートを起動する。
 */
export class BackupFileExporter {
  /** @type {{ isNativePlatform?: Function, Plugins?: { Filesystem?: object, Share?: object }, nativePromise?: Function }|null} */
  #capacitor;
  /** @type {Document|null} */
  #document;
  /** @type {{ createObjectURL?: Function, revokeObjectURL?: Function }|null} */
  #urlApi;
  /** @type {typeof Blob|null} */
  #blobConstructor;
  /** @type {Function|null} */
  #setTimeoutFn;
  /** @type {string} */
  #cacheDirectory;
  /** @type {string} */
  #encoding;
  /** @type {string} */
  #mimeType;

  /**
   * Capacitorブリッジおよびブラウザのダウンロード用DOM/URL API接続を保持してエクスポータを生成する。
   * 各APIが未指定の場合は実行時のグローバル環境から解決する。
   * @param {{
   *   capacitor?: { isNativePlatform?: Function, Plugins?: { Filesystem?: object, Share?: object }, nativePromise?: Function }|null,
   *   document?: Document|null,
   *   urlApi?: { createObjectURL?: Function, revokeObjectURL?: Function }|null,
   *   blobConstructor?: typeof Blob|null,
   *   setTimeoutFn?: Function|null
   * }} [options] 出力先環境オプション
   */
  constructor(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('BackupFileExporter の設定オプションはオブジェクトである必要がある');
    }
    this.#capacitor =
      options.capacitor !== undefined
        ? options.capacitor
        : typeof globalThis !== 'undefined' && globalThis.Capacitor
          ? globalThis.Capacitor
          : null;
    this.#document = options.document !== undefined ? options.document : null;
    this.#urlApi = options.urlApi !== undefined ? options.urlApi : null;
    this.#blobConstructor =
      options.blobConstructor !== undefined ? options.blobConstructor : null;
    this.#setTimeoutFn = options.setTimeoutFn !== undefined ? options.setTimeoutFn : null;
    this.#cacheDirectory = 'CACHE';
    this.#encoding = 'utf8';
    this.#mimeType = 'application/json;charset=utf-8';
  }

  /**
   * 現在の実行環境が Capacitor ネイティブプラットフォーム（`isNativePlatform() === true`）であるかを判定する。
   * Web/`file:` ダウンロードとOS標準共有シートの分岐判定に用いる。
   * @returns {boolean} ネイティブ実行環境であれば `true`
   */
  isNativePlatform() {
    return Boolean(
      this.#capacitor &&
        typeof this.#capacitor.isNativePlatform === 'function' &&
        this.#capacitor.isNativePlatform() === true
    );
  }

  /**
   * OS標準共有シートからの例外が利用者自身による共有キャンセル（`Share canceled`）であるかを判定する。
   * `Share canceled` のみを正常終了とし、その他の共有起動障害やファイル出力エラーと区別する。
   * @param {unknown} error 判定対象のエラー
   * @returns {boolean} 利用者による共有キャンセルであれば `true`
   */
  isShareCanceledError(error) {
    if (!error) return false;
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'object' && 'message' in error
          ? String(error.message ?? '')
          : String(error);
    return /^share cancell?ed\.?$/i.test(message.trim());
  }

  /**
   * Capacitor ネイティブプラグイン（`Filesystem` または `Share`）のメソッドを `Plugins` または `nativePromise` 経由で呼び出す。
   * 対象プラグインが未登録の場合は例外を送出して停止する。
   * @param {'Filesystem'|'Share'} pluginName プラグイン名
   * @param {string} methodName メソッド名
   * @param {Record<string, unknown>} payload 呼び出し引数
   * @returns {Promise<any>} プラグイン応答Promise
   */
  async invokeNativePlugin(pluginName, methodName, payload) {
    const plugin = this.#capacitor?.Plugins?.[pluginName];
    if (plugin && typeof plugin[methodName] === 'function') {
      return await plugin[methodName](payload);
    }
    if (this.#capacitor && typeof this.#capacitor.nativePromise === 'function') {
      return await this.#capacitor.nativePromise(pluginName, methodName, payload);
    }
    throw new Error(`Capacitor ${pluginName} プラグインが利用できない`);
  }

  /**
   * バックアップJSON文字列を現在の環境に応じた方式で出力する。
   * ネイティブ環境では `directory: 'CACHE'` にUTF-8一時ファイルを書き出して `Share.share({ title, files: [uri] })` を起動し、Web/`file:` 環境ではファイルダウンロードを実行する。
   * @param {{ fileName: string, content: string, title?: string }} params 出力ファイル名・JSON本文・共有タイトル
   * @returns {Promise<{ mode: 'native-share'|'web-download', status: 'completed'|'canceled', fileName: string, uri?: string }>} 出力結果
   */
  async exportBackup(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('バックアップ出力パラメータが不正である');
    }
    const trimmedFileName = typeof params.fileName === 'string' ? params.fileName.trim() : '';
    if (trimmedFileName.length === 0 || /[\\/]/.test(trimmedFileName)) {
      throw new Error(`バックアップ出力ファイル名が不正である: ${String(params.fileName)}`);
    }
    if (typeof params.content !== 'string' || params.content.length === 0) {
      throw new Error('バックアップ出力データが空である');
    }
    const shareTitle =
      typeof params.title === 'string' && params.title.trim().length > 0
        ? params.title.trim()
        : trimmedFileName;

    if (this.isNativePlatform()) {
      const writeResult = await this.invokeNativePlugin('Filesystem', 'writeFile', {
        path: trimmedFileName,
        data: params.content,
        directory: this.#cacheDirectory,
        encoding: this.#encoding,
        recursive: true,
      });

      let uri =
        writeResult && typeof writeResult.uri === 'string' && writeResult.uri.trim().length > 0
          ? writeResult.uri.trim()
          : '';
      if (uri.length === 0) {
        const uriResult = await this.invokeNativePlugin('Filesystem', 'getUri', {
          path: trimmedFileName,
          directory: this.#cacheDirectory,
        });
        uri =
          uriResult && typeof uriResult.uri === 'string' && uriResult.uri.trim().length > 0
            ? uriResult.uri.trim()
            : '';
      }
      if (uri.length === 0) {
        throw new Error('一時バックアップファイルのURI取得に失敗した');
      }

      try {
        await this.invokeNativePlugin('Share', 'share', {
          title: shareTitle,
          files: [uri],
        });
        return {
          mode: 'native-share',
          status: 'completed',
          fileName: trimmedFileName,
          uri,
        };
      } catch (shareErr) {
        if (this.isShareCanceledError(shareErr)) {
          return {
            mode: 'native-share',
            status: 'canceled',
            fileName: trimmedFileName,
            uri,
          };
        }
        throw shareErr instanceof Error ? shareErr : new Error(String(shareErr));
      }
    }

    const doc =
      this.#document ?? (typeof document !== 'undefined' ? document : null);
    const urlApi =
      this.#urlApi ?? (typeof URL !== 'undefined' ? URL : null);
    const BlobCtor =
      this.#blobConstructor ?? (typeof Blob !== 'undefined' ? Blob : null);
    const scheduleTimeout =
      this.#setTimeoutFn ??
      (typeof window !== 'undefined' && typeof window.setTimeout === 'function'
        ? window.setTimeout.bind(window)
        : typeof setTimeout === 'function'
          ? setTimeout
          : null);

    if (
      !doc ||
      !doc.body ||
      typeof doc.createElement !== 'function' ||
      !urlApi ||
      typeof urlApi.createObjectURL !== 'function' ||
      typeof BlobCtor !== 'function'
    ) {
      throw new Error('ブラウザのファイルダウンロードAPIが利用できない');
    }

    const blob = new BlobCtor([params.content], { type: this.#mimeType });
    const objectUrl = urlApi.createObjectURL(blob);
    if (typeof objectUrl !== 'string' || objectUrl.length === 0) {
      throw new Error('ダウンロード用オブジェクトURLの生成に失敗した');
    }

    const link = doc.createElement('a');
    link.href = objectUrl;
    link.download = trimmedFileName;
    if (typeof link.setAttribute === 'function') {
      link.setAttribute('href', objectUrl);
      link.setAttribute('download', trimmedFileName);
    }
    doc.body.appendChild(link);
    try {
      link.click();
    } finally {
      link.remove();
      if (typeof urlApi.revokeObjectURL === 'function') {
        if (typeof scheduleTimeout === 'function') {
          scheduleTimeout(() => urlApi.revokeObjectURL(objectUrl), 1000);
        } else {
          urlApi.revokeObjectURL(objectUrl);
        }
      }
    }

    return {
      mode: 'web-download',
      status: 'completed',
      fileName: trimmedFileName,
    };
  }
}
