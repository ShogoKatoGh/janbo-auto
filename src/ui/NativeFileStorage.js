import { JanboStore } from '../domain/index.js';

/**
 * Capacitor Filesystem (`directory: 'DATA'`, `encoding: 'utf8'`) を用いて論理データストア一式を永続ファイルへ保存するストレージクラスである。
 * 起動時の既存ファイル読込、未作成時の `fallbackStorage` からの検証付きデータ引き継ぎ、読込・移行異常時の `bootError` 停止連携、および非同期書込失敗の明示通知を担う。
 */
export class NativeFileStorage {
  /** @type {{ Plugins?: { Filesystem?: object }, nativePromise?: Function }|null} */
  #capacitor;
  /** @type {{ readFile?: Function, writeFile?: Function, deleteFile?: Function }|null} */
  #filesystem;
  /** @type {{ getItem?: Function }|null} */
  #fallbackStorage;
  /** @type {unknown} */
  #fallbackAccessError;
  /** @type {string} */
  #storageKey;
  /** @type {string} */
  #filePath;
  /** @type {string} */
  #directory;
  /** @type {string} */
  #encoding;
  /** @type {((error: Error) => void)|null} */
  #onWriteError;
  /** @type {((error: Error) => void)|null} */
  #appWriteErrorHandler;
  /** @type {boolean} */
  #initialized;
  /** @type {string|null} */
  #cachedValue;
  /** @type {Error|null} */
  #initError;
  /** @type {string|null} */
  #brokenRawData;
  /** @type {Error|null} */
  #lastWriteError;
  /** @type {Promise<void>} */
  #writeQueue;

  /**
   * Capacitorブリッジ・引き継ぎ元ローカルストレージ・保存ファイル設定・書込異常通知コールバックを受け取り永続ストレージを生成する。
   * 生成後に `initialize()` を完了させてから `JanboStore` の同期 `getItem` / `setItem` 契約として使用する。
   * @param {{
   *   capacitor?: { Plugins?: { Filesystem?: object }, nativePromise?: Function }|null,
   *   filesystem?: { readFile?: Function, writeFile?: Function, deleteFile?: Function }|null,
   *   fallbackStorage?: { getItem?: Function }|null,
   *   fallbackAccessError?: unknown,
   *   storageKey?: string,
   *   filePath?: string,
   *   directory?: string,
   *   encoding?: string,
   *   onWriteError?: ((error: Error) => void)|null
   * }} [options] 永続ストレージ構成オプション
   */
  constructor(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('NativeFileStorage の設定オプションはオブジェクトである必要がある');
    }
    const {
      capacitor = typeof globalThis !== 'undefined' && globalThis.Capacitor
        ? globalThis.Capacitor
        : null,
      filesystem = null,
      fallbackStorage = null,
      fallbackAccessError = null,
      storageKey = 'janbo_auto_state_v1',
      filePath = 'janbo_auto_state_v1.json',
      directory = 'DATA',
      encoding = 'utf8',
      onWriteError = null,
    } = options;

    if (typeof storageKey !== 'string' || storageKey.trim().length === 0) {
      throw new Error('ストレージキーは非空文字列である必要がある');
    }
    if (typeof filePath !== 'string' || filePath.trim().length === 0) {
      throw new Error('永続ファイルパスは非空文字列である必要がある');
    }
    if (typeof directory !== 'string' || directory.trim().length === 0) {
      throw new Error('保存先ディレクトリ区分は非空文字列である必要がある');
    }
    if (typeof encoding !== 'string' || encoding.trim().length === 0) {
      throw new Error('文字エンコーディングは非空文字列である必要がある');
    }
    if (onWriteError !== null && typeof onWriteError !== 'function') {
      throw new Error('onWriteError は関数または null である必要がある');
    }

    this.#capacitor = capacitor;
    this.#filesystem = filesystem;
    this.#fallbackStorage = fallbackStorage;
    this.#fallbackAccessError = fallbackAccessError ?? null;
    this.#storageKey = storageKey.trim();
    this.#filePath = filePath.trim();
    this.#directory = directory.trim();
    this.#encoding = encoding.trim();
    this.#onWriteError = onWriteError;
    this.#appWriteErrorHandler = null;
    this.#initialized = false;
    this.#cachedValue = null;
    this.#initError = null;
    this.#brokenRawData = null;
    this.#lastWriteError = null;
    this.#writeQueue = Promise.resolve();
  }

  /**
   * 対象とする論理データストア保存キー名を返す。
   * `JanboStore` との接続キー一致検証に用いる。
   * @returns {string} 保存キー名
   */
  storageKey() {
    return this.#storageKey;
  }

  /**
   * アプリ専用永続領域内の保存ファイルパスを返す。
   * 保存先ファイル名の参照およびテスト検証に用いる。
   * @returns {string} 永続ファイルパス
   */
  filePath() {
    return this.#filePath;
  }

  /**
   * Capacitor Filesystem の保存先ディレクトリ区分（既定 `'DATA'`）を返す。
   * OSの空き容量確保で自動消去されない永続領域指定の確認に用いる。
   * @returns {string} ディレクトリ区分文字列
   */
  directory() {
    return this.#directory;
  }

  /**
   * ファイル入出力の文字エンコーディング（既定 `'utf8'`）を返す。
   * UTF-8 JSON入出力設定の確認に用いる。
   * @returns {string} エンコーディング名
   */
  encoding() {
    return this.#encoding;
  }

  /**
   * `initialize()` による起動初期化が完了しているかを返す。
   * 未初期化状態でのアクセス防止判定に用いる。
   * @returns {boolean} 初期化完了済みであれば `true`
   */
  isInitialized() {
    return this.#initialized;
  }

  /**
   * 起動初期化時に検知された読込障害・移行失敗・データ不整合エラーを返す。
   * 正常初期化時は `null` を返す。
   * @returns {Error|null} 起動初期化エラーまたは `null`
   */
  initError() {
    return this.#initError;
  }

  /**
   * 起動検証で不整合または移行失敗となった生データ文字列を返す。
   * `bootError` 停止画面での生データ退避コピーに用いる。
   * @returns {string|null} 破損・移行失敗時の生データ文字列または `null`
   */
  brokenRawData() {
    return this.#brokenRawData;
  }

  /**
   * 直近の非同期書込または削除で発生したエラーを返す。
   * 書込成功時または未発生時は `null` を返す。
   * @returns {Error|null} 直近の書込エラーまたは `null`
   */
  lastWriteError() {
    return this.#lastWriteError;
  }

  /**
   * UIアプリケーション側の書込エラー通知ハンドラを登録する。
   * `JanboApp` インスタンス生成後にエラーバナーおよびエラートースト通知へ接続するために用いる。
   * @param {((error: Error) => void)|null} handler 書込エラー通知コールバック
   */
  setWriteErrorHandler(handler) {
    if (handler !== null && typeof handler !== 'function') {
      throw new Error('書込エラー通知ハンドラは関数または null である必要がある');
    }
    this.#appWriteErrorHandler = handler;
  }

  /**
   * Capacitor Filesystem の例外が「ファイル未作成（不在）」を表すかを判定する。
   * iOS ネイティブのエラーコード `OS-PLUG-FILE-0008` および `does not exist` メッセージのみを不在と判定し、権限・I/O障害と厳密に区別する。
   * @param {unknown} error 判定対象のエラー
   * @returns {boolean} ファイル不在エラーであれば `true`
   */
  isFileNotFoundError(error) {
    if (!error) return false;
    const code = typeof error === 'object' && 'code' in error ? String(error.code ?? '') : '';
    if (code === 'OS-PLUG-FILE-0008') {
      return true;
    }
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'object' && 'message' in error
          ? String(error.message ?? '')
          : String(error);
    return /OS-PLUG-FILE-0008/i.test(message) || /does not exist/i.test(message);
  }

  /**
   * Capacitor Filesystem プラグインメソッドを `Plugins.Filesystem` または `nativePromise('Filesystem', ...)` 経由で呼び出す。
   * いずれのブリッジも利用できない環境では暗黙フォールバックせず直ちに例外を送出する。
   * @param {'readFile'|'writeFile'|'deleteFile'} methodName Filesystem メソッド名
   * @param {Record<string, unknown>} payload 呼び出しパラメータ
   * @returns {Promise<any>} ネイティブ呼び出し結果Promise
   */
  async invokeFilesystem(methodName, payload) {
    if (this.#filesystem && typeof this.#filesystem[methodName] === 'function') {
      return await this.#filesystem[methodName](payload);
    }
    const plugin = this.#capacitor?.Plugins?.Filesystem;
    if (plugin && typeof plugin[methodName] === 'function') {
      return await plugin[methodName](payload);
    }
    if (this.#capacitor && typeof this.#capacitor.nativePromise === 'function') {
      return await this.#capacitor.nativePromise('Filesystem', methodName, payload);
    }
    throw new Error('Capacitor Filesystem ブリッジが利用できない');
  }

  /**
   * 起動時の永続ファイル読込と、ファイル不在時の `fallbackStorage` からの検証付きデータ引き継ぎを実行する。
   * 読込障害・不正データ・移行書込失敗を検知した場合は暗黙初期化せず内部エラーとして保持し、`getItem` 呼び出し時に送出して `JanboApp` を `bootError` 停止させる。
   * @returns {Promise<{ status: 'loaded'|'migrated'|'empty'|'error', migrated: boolean, error: Error|null }>} 初期化結果
   */
  async initialize() {
    this.#cachedValue = null;
    this.#initError = null;
    this.#brokenRawData = null;

    let readResult;
    try {
      readResult = await this.invokeFilesystem('readFile', {
        path: this.#filePath,
        directory: this.#directory,
        encoding: this.#encoding,
      });
    } catch (readErr) {
      if (!this.isFileNotFoundError(readErr)) {
        const reason = readErr instanceof Error ? readErr.message : String(readErr);
        this.#initError = new Error(`永続ファイルの読込に失敗した: ${reason}`);
        this.#initialized = true;
        return { status: 'error', migrated: false, error: this.#initError };
      }

      if (this.#fallbackAccessError !== null && this.#fallbackAccessError !== undefined) {
        const reason =
          this.#fallbackAccessError instanceof Error
            ? this.#fallbackAccessError.message
            : String(this.#fallbackAccessError);
        this.#initError = new Error(`既存ローカルストレージの読込に失敗した: ${reason}`);
        this.#initialized = true;
        return { status: 'error', migrated: false, error: this.#initError };
      }

      let fallbackRaw = null;
      if (this.#fallbackStorage && typeof this.#fallbackStorage.getItem === 'function') {
        try {
          fallbackRaw = this.#fallbackStorage.getItem(this.#storageKey);
        } catch (fbErr) {
          const reason = fbErr instanceof Error ? fbErr.message : String(fbErr);
          this.#initError = new Error(`既存ローカルストレージの読込に失敗した: ${reason}`);
          this.#initialized = true;
          return { status: 'error', migrated: false, error: this.#initError };
        }
      }

      if (fallbackRaw === null || fallbackRaw === undefined) {
        this.#cachedValue = null;
        this.#initError = null;
        this.#initialized = true;
        return { status: 'empty', migrated: false, error: null };
      }

      const rawText = String(fallbackRaw);
      try {
        const validator = new JanboStore();
        validator.importJson(rawText, { confirmed: false });
      } catch (valErr) {
        this.#brokenRawData = rawText;
        this.#initError = valErr instanceof Error ? valErr : new Error(String(valErr));
        this.#initialized = true;
        return { status: 'error', migrated: false, error: this.#initError };
      }

      try {
        await this.invokeFilesystem('writeFile', {
          path: this.#filePath,
          data: rawText,
          directory: this.#directory,
          encoding: this.#encoding,
          recursive: true,
        });
      } catch (writeErr) {
        const reason = writeErr instanceof Error ? writeErr.message : String(writeErr);
        this.#brokenRawData = rawText;
        this.#initError = new Error(`永続ファイルへのデータ引き継ぎ保存に失敗した: ${reason}`);
        this.#initialized = true;
        return { status: 'error', migrated: false, error: this.#initError };
      }

      this.#cachedValue = rawText;
      this.#initError = null;
      this.#initialized = true;
      return { status: 'migrated', migrated: true, error: null };
    }

    if (!readResult || typeof readResult.data !== 'string') {
      this.#initError = new Error('永続ファイルの読込結果が文字列ではない');
      this.#initialized = true;
      return { status: 'error', migrated: false, error: this.#initError };
    }

    try {
      const validator = new JanboStore();
      validator.importJson(readResult.data, { confirmed: false });
    } catch (valErr) {
      this.#brokenRawData = readResult.data;
      this.#initError = valErr instanceof Error ? valErr : new Error(String(valErr));
      this.#initialized = true;
      return { status: 'error', migrated: false, error: this.#initError };
    }

    this.#cachedValue = readResult.data;
    this.#initError = null;
    this.#initialized = true;
    return { status: 'loaded', migrated: false, error: null };
  }

  /**
   * 初期化済みのメモリキャッシュから指定キーの保存文字列を同期取得する。
   * 未初期化時、未対応キー指定時、または起動時の読込・移行・整合性エラー保持時は暗黙初期化を防いで例外を送出する。
   * @param {string} key 保存キー
   * @returns {string|null} 保存済みJSON文字列または初回不在時の `null`
   */
  getItem(key) {
    if (!this.#initialized) {
      throw new Error('NativeFileStorage が初期化されていない');
    }
    if (key !== this.#storageKey) {
      throw new Error(`未対応のストレージキーである: ${String(key)}`);
    }
    if (this.#initError !== null) {
      throw this.#initError;
    }
    return this.#cachedValue;
  }

  /**
   * 非同期の永続ファイル書込・削除で発生したエラーを保持し、登録済みの通知ハンドラへ伝達する。
   * 例外を握り潰さず `JanboApp` のインラインエラーバナーおよびエラートーストへ通知するために用いる。
   * @param {unknown} rawError 発生した書込エラー
   */
  notifyWriteFailure(rawError) {
    const reason = rawError instanceof Error ? rawError.message : String(rawError);
    const wrapped = new Error(`永続ファイルへの保存に失敗しました: ${reason}`);
    this.#lastWriteError = wrapped;
    if (this.#onWriteError) {
      this.#onWriteError(wrapped);
    }
    if (this.#appWriteErrorHandler && this.#appWriteErrorHandler !== this.#onWriteError) {
      this.#appWriteErrorHandler(wrapped);
    }
  }

  /**
   * 指定キーのJSON文字列でメモリキャッシュを即時更新し、アプリ専用永続ファイル領域（`directory: 'DATA'`）へ直列化してUTF-8保存する。
   * 非同期書込に失敗した場合は `onWriteError` およびアプリ側ハンドラへ明示通知する。
   * @param {string} key 保存キー
   * @param {string} value 保存するJSON文字列
   */
  setItem(key, value) {
    if (!this.#initialized) {
      throw new Error('NativeFileStorage が初期化されていない');
    }
    if (key !== this.#storageKey) {
      throw new Error(`未対応のストレージキーである: ${String(key)}`);
    }
    const text = String(value);
    this.#cachedValue = text;
    this.#initError = null;
    this.#brokenRawData = null;

    this.#writeQueue = this.#writeQueue.then(async () => {
      try {
        await this.invokeFilesystem('writeFile', {
          path: this.#filePath,
          data: text,
          directory: this.#directory,
          encoding: this.#encoding,
          recursive: true,
        });
        this.#lastWriteError = null;
      } catch (writeErr) {
        this.notifyWriteFailure(writeErr);
      }
    });
  }

  /**
   * 指定キーのメモリキャッシュを消去し、アプリ専用永続ファイル領域からファイルを削除する。
   * ファイル不在以外の削除障害が発生した場合は通知ハンドラへ明示通知する。
   * @param {string} key 保存キー
   */
  removeItem(key) {
    if (!this.#initialized) {
      throw new Error('NativeFileStorage が初期化されていない');
    }
    if (key !== this.#storageKey) {
      throw new Error(`未対応のストレージキーである: ${String(key)}`);
    }
    this.#cachedValue = null;
    this.#initError = null;
    this.#brokenRawData = null;

    this.#writeQueue = this.#writeQueue.then(async () => {
      try {
        await this.invokeFilesystem('deleteFile', {
          path: this.#filePath,
          directory: this.#directory,
        });
        this.#lastWriteError = null;
      } catch (delErr) {
        if (!this.isFileNotFoundError(delErr)) {
          this.notifyWriteFailure(delErr);
        }
      }
    });
  }

  /**
   * キューイングされた非同期のファイル書込・削除処理がすべて完了するまで待機する。
   * 書込完了および書込失敗通知の待機検証に用いる。
   * @returns {Promise<void>} 書込待機完了Promise
   */
  async flush() {
    await this.#writeQueue;
  }
}
