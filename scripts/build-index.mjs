import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 雀卓のドメインモデル・UI・スタイルシートを単一の外部依存ゼロHTMLへ結合し、Web/PWA資産およびCapacitor用の `www/` ディレクトリを構築するビルダーである。
 * GitHub Pages公開、オフライン単一ファイル実行、およびiOSネイティブアプリ同梱のすべてに対応する資産を生成する。
 */
export class SingleFileHtmlBuilder {
  /** @type {string} */
  #rootDir;
  /** @type {string[]} */
  #modulePaths;

  /**
   * プロジェクトルートディレクトリと依存順モジュール一覧を設定してビルダーを生成する。
   * @param {string} rootDir プロジェクトルート絶対パス
   */
  constructor(rootDir) {
    this.#rootDir = rootDir;
    this.#modulePaths = [
      'src/domain/GameDate.js',
      'src/domain/GameFormat.js',
      'src/domain/PointAmount.js',
      'src/domain/RawScore.js',
      'src/domain/PointValue.js',
      'src/domain/AverageRank.js',
      'src/domain/EffectiveRank.js',
      'src/domain/PercentageRate.js',
      'src/domain/RankCounts.js',
      'src/domain/Player.js',
      'src/domain/PlayerList.js',
      'src/domain/ScoringRule.js',
      'src/domain/RuleAdjustment.js',
      'src/domain/ScoringRuleList.js',
      'src/domain/HalfGameEntry.js',
      'src/domain/HalfGame.js',
      'src/domain/TransferItem.js',
      'src/domain/SettlementResult.js',
      'src/domain/GameSession.js',
      'src/domain/GameSessionList.js',
      'src/domain/SessionImportPlan.js',
      'src/domain/FreeRule.js',
      'src/domain/FreeRuleList.js',
      'src/domain/FreeGame.js',
      'src/domain/FreeSettlementResult.js',
      'src/domain/FreeSession.js',
      'src/domain/FreeSessionList.js',
      'src/domain/FreeSessionImportPlan.js',
      'src/domain/BatchSessionImportPlan.js',
      'src/domain/YearlyPlayerStat.js',
      'src/domain/YearlyPlayerStatList.js',
      'src/domain/MonthlyPlayerStat.js',
      'src/domain/MonthlyPlayerStatList.js',
      'src/domain/OpponentStat.js',
      'src/domain/OpponentStatList.js',
      'src/domain/PlayerCareerDetail.js',
      'src/domain/FreeCareerDetail.js',
      'src/domain/JanboStore.js',
      'src/ui/MahjongTile.js',
      'src/ui/MahjongHandDiagram.js',
      'src/ui/NativeFileStorage.js',
      'src/ui/BackupFileExporter.js',
      'src/ui/QrCodeSvg.js',
      'src/ui/AppleAuthBridge.js',
      'src/ui/CloudSyncClient.js',
      'src/ui/SessionRoomConnection.js',
      'src/ui/PendingMutationQueue.js',
      'src/ui/JanboApp.js',
    ];
  }

  /**
   * 依存順のES Modulesソースからローカル `import` 文と `export` 修飾子を除去して単一スクリプト本文を生成する。
   * Web/`file:` 環境では同期マウントを維持し、Capacitorネイティブ環境では `NativeFileStorage` の非同期初期化完了後にマウントするIIFE起動コードを末尾へ結合する。
   * @returns {string} 結合済みJavaScriptコード
   */
  buildBundleScript() {
    const chunks = [];
    for (const relPath of this.#modulePaths) {
      const absPath = resolve(this.#rootDir, relPath);
      const source = readFileSync(absPath, 'utf8');
      const stripped = source
        .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '')
        .replace(/^export\s+(class\s+)/gm, '$1')
        .trim();
      chunks.push(`// --- ${relPath} ---\n${stripped}`);
    }

    const bootstrap = [
      'const DEFAULT_CLOUD_API_BASE_URL = "https://jantaku.app";',
      'function resolveDefaultCloudApiBaseUrl(isNative, loc) {',
      '  const protocol = loc && typeof loc.protocol === "string" ? loc.protocol : "";',
      '  const hostname = loc && typeof loc.hostname === "string" ? loc.hostname.toLowerCase() : "";',
      '  if (protocol === "file:") return "";',
      '  if (isNative || protocol === "capacitor:" || protocol === "ionic:") {',
      '    return DEFAULT_CLOUD_API_BASE_URL;',
      '  }',
      '  if (protocol === "https:" && hostname !== "localhost" && hostname !== "127.0.0.1") {',
      '    return DEFAULT_CLOUD_API_BASE_URL;',
      '  }',
      '  return "";',
      '}',
      'function mountJanboAppWithStorage(root, modalRoot, toastRoot, storage, capacitor, cloudTokenStorage, cloudQueueStorage, cloudApiBaseUrl) {',
      '  const app = new JanboApp({',
      '    root,',
      '    modalRoot,',
      '    toastRoot,',
      '    storage,',
      '    capacitor,',
      '    cloudApiBaseUrl,',
      '    cloudTokenStorage,',
      '    cloudQueueStorage,',
      '    location: window.location,',
      '    navigator: window.navigator,',
      '  });',
      '  app.mount();',
      '  return app;',
      '}',
      'function startJanboApp() {',
      '  const root = document.getElementById("app");',
      '  const modalRoot = document.getElementById("modal-root");',
      '  const toastRoot = document.getElementById("toast-root");',
      '  if (!root || !modalRoot || !toastRoot) return;',
      '  const capacitor = typeof window !== "undefined" && window.Capacitor ? window.Capacitor : null;',
      '  const isNative = Boolean(capacitor && typeof capacitor.isNativePlatform === "function" && capacitor.isNativePlatform() === true);',
      '  const cloudApiBaseUrl = resolveDefaultCloudApiBaseUrl(isNative, window.location);',
      '  let localStore = null;',
      '  let localStoreError = null;',
      '  try {',
      '    localStore = window.localStorage;',
      '  } catch (err) {',
      '    localStoreError = err;',
      '  }',
      '  if (isNative) {',
      '    const nativeStorage = new NativeFileStorage({',
      '      capacitor,',
      '      fallbackStorage: localStore,',
      '      fallbackAccessError: localStoreError,',
      '    });',
      '    void nativeStorage.initialize().then(',
      '      () => {',
      '        mountJanboAppWithStorage(root, modalRoot, toastRoot, nativeStorage, capacitor, localStore, localStore, cloudApiBaseUrl);',
      '      },',
      '      (initErr) => {',
      '        const failedStorage = {',
      '          getItem() { throw initErr instanceof Error ? initErr : new Error(String(initErr)); },',
      '          setItem() { throw initErr instanceof Error ? initErr : new Error(String(initErr)); },',
      '        };',
      '        mountJanboAppWithStorage(root, modalRoot, toastRoot, failedStorage, capacitor, localStore, localStore, cloudApiBaseUrl);',
      '      }',
      '    );',
      '    return;',
      '  }',
      '  const webStorage = localStoreError !== null',
      '    ? {',
      '        getItem() { throw localStoreError; },',
      '        setItem() { throw localStoreError; },',
      '      }',
      '    : localStore;',
      '  mountJanboAppWithStorage(root, modalRoot, toastRoot, webStorage, capacitor, localStore, localStore, cloudApiBaseUrl);',
      '}',
      'if (document.readyState === "loading") {',
      '  document.addEventListener("DOMContentLoaded", startJanboApp);',
      '} else {',
      '  startJanboApp();',
      '}',
    ].join('\n');

    return `(function () {\n'use strict';\n\n${chunks.join('\n\n')}\n\n${bootstrap}\n})();`;
  }

  /**
   * CSS・JS・PWAメタタグ・セーフエリア `viewport-fit=cover`・HTMLシェルを結合し、外部スクリプト依存ゼロの単一HTML文字列を生成して返す。
   * 生成前に相対パス基準の公開資産の存在、外部 `<script src=...>` 参照の不在、および `</script` の不整合がないことを検証する。
   * @returns {string} 生成された単一HTML文字列
   */
  buildHtmlString() {
    const requiredAssets = ['manifest.webmanifest', 'icon.png', 'sw.js', 'privacy.html'];
    for (const assetName of requiredAssets) {
      const assetPath = resolve(this.#rootDir, assetName);
      if (!existsSync(assetPath)) {
        throw new Error(`必須の公開資産ファイルが存在しない: ${assetName}`);
      }
    }

    const cssPath = resolve(this.#rootDir, 'src/ui/styles.css');
    const cssContent = readFileSync(cssPath, 'utf8').trim();
    const bundleScript = this.buildBundleScript();

    if (/<\/script/i.test(bundleScript)) {
      throw new Error('結合済みスクリプトに未エスケープの </script タグが含まれている');
    }

    const html = [
      '<!DOCTYPE html>',
      '<html lang="ja">',
      '<head>',
      '  <meta charset="UTF-8" />',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />',
      '  <meta name="description" content="4人麻雀・3人麻雀（三麻）のセット対局における素点記録・ポイント計算・最小移動集計・通算成績管理を単一端末で完結させるWebアプリ" />',
      '  <meta name="theme-color" content="#14171c" media="(prefers-color-scheme: dark)" />',
      '  <meta name="theme-color" content="#f5f6f8" media="(prefers-color-scheme: light)" />',
      '  <meta name="mobile-web-app-capable" content="yes" />',
      '  <meta name="apple-mobile-web-app-capable" content="yes" />',
      '  <meta name="apple-mobile-web-app-status-bar-style" content="default" />',
      '  <meta name="apple-mobile-web-app-title" content="雀卓" />',
      '  <link rel="manifest" href="./manifest.webmanifest" />',
      '  <link rel="icon" href="./icon.png" type="image/png" />',
      '  <link rel="apple-touch-icon" href="./icon.png" />',
      '  <title>雀卓 — 麻雀スコア・集計スコア帳</title>',
      `  <style id="janbo-app-styles">\n${cssContent}\n  </style>`,
      '</head>',
      '<body>',
      '  <div id="app"></div>',
      '  <div id="modal-root"></div>',
      '  <div id="toast-root" class="toast-root"></div>',
      `  <script id="janbo-app-bundle">\n${bundleScript}\n  </script>`,
      '</body>',
      '</html>',
      '',
    ].join('\n');

    if (/<script[^>]+src\s*=/i.test(html)) {
      throw new Error('生成された index.html に外部 script src 参照が含まれている');
    }

    return html;
  }

  /**
   * 単一HTML文字列およびプリキャッシュ対象のPWA資産（`manifest.webmanifest`・`icon.png`）から決定論的なキャッシュ名を算出する。
   * テキスト資産は改行コード差異（CRLF / LF）をLFへ正規化し、バイナリ画像資産はバイト列そのままをハッシュ化して資産内容の変化時にService Worker更新を確実に発火させる。
   * @param {string} htmlContent 生成された `index.html` 文字列
   * @returns {string} `janbo-auto-shell-<12桁SHA-256ハッシュ>` 形式のキャッシュ名
   */
  computeCacheName(htmlContent) {
    if (typeof htmlContent !== 'string' || htmlContent.length === 0) {
      throw new Error('キャッシュ名算出対象のHTML文字列が空である');
    }
    const hash = createHash('sha256');
    hash.update('index.html\0', 'utf8');
    hash.update(htmlContent.replace(/\r\n/g, '\n'), 'utf8');
    for (const asset of [
      { name: 'manifest.webmanifest', binary: false },
      { name: 'icon.png', binary: true },
    ]) {
      const assetPath = resolve(this.#rootDir, asset.name);
      if (!existsSync(assetPath)) {
        throw new Error(`キャッシュ名算出に必要なPWA資産が存在しない: ${asset.name}`);
      }
      hash.update(`\0${asset.name}\0`, 'utf8');
      if (asset.binary) {
        hash.update(readFileSync(assetPath));
      } else {
        const normalizedAsset = readFileSync(assetPath, 'utf8').replace(/\r\n/g, '\n');
        hash.update(normalizedAsset, 'utf8');
      }
    }
    const digest = hash.digest('hex').slice(0, 12);
    return `janbo-auto-shell-${digest}`;
  }

  /**
   * `sw.js` 内の `CACHE_NAME` 定数宣言を指定されたキャッシュ名へ更新したスクリプト文字列を生成して返す。
   * 対象定数宣言が存在しない場合や不正なキャッシュ名が渡された場合は例外を送出して停止する。
   * @param {string} cacheName 適用するキャッシュ名（`janbo-auto-shell-<12桁hex>`）
   * @param {string} [swSource] 検証用のService Worker元ソース（省略時は `sw.js` を読み込む）
   * @returns {string} `CACHE_NAME` 更新済みの `sw.js` 文字列
   */
  buildServiceWorkerString(cacheName, swSource) {
    if (typeof cacheName !== 'string' || !/^janbo-auto-shell-[0-9a-f]{12}$/.test(cacheName)) {
      throw new Error(`不正なService Workerキャッシュ名形式である: ${String(cacheName)}`);
    }
    let source = swSource;
    if (source === undefined) {
      const swPath = resolve(this.#rootDir, 'sw.js');
      if (!existsSync(swPath)) {
        throw new Error('必須のPWA資産ファイルが存在しない: sw.js');
      }
      source = readFileSync(swPath, 'utf8');
    }
    if (typeof source !== 'string' || source.length === 0) {
      throw new Error('sw.js のソース文字列が空である');
    }
    const normalized = source.replace(/\r\n/g, '\n');
    const pattern = /^const CACHE_NAME = 'janbo-auto-shell-[a-z0-9-]+';$/gm;
    const matches = normalized.match(pattern);
    if (!matches || matches.length !== 1) {
      throw new Error('sw.js 内に単一の CACHE_NAME 定数宣言が見つからない');
    }
    return normalized.replace(pattern, `const CACHE_NAME = '${cacheName}';`);
  }

  /**
   * 結合済みの単一HTMLを `index.html` として書き出し、`sw.js` の `CACHE_NAME` を更新するとともに、Capacitor同梱用の `www/` ディレクトリへ公開資産4件（`index.html`・`manifest.webmanifest`・`icon.png`・`privacy.html`）を出力する。
   * @returns {{ outputPath: string, byteLength: number, swPath: string, cacheName: string, wwwDir: string, wwwAssets: string[] }} 出力結果
   */
  build() {
    const html = this.buildHtmlString();
    const cacheName = this.computeCacheName(html);
    const swContent = this.buildServiceWorkerString(cacheName);
    const outputPath = resolve(this.#rootDir, 'index.html');
    const swPath = resolve(this.#rootDir, 'sw.js');
    writeFileSync(outputPath, html, 'utf8');
    writeFileSync(swPath, swContent, 'utf8');

    const wwwDir = resolve(this.#rootDir, 'www');
    rmSync(wwwDir, { recursive: true, force: true });
    mkdirSync(wwwDir, { recursive: true });
    writeFileSync(resolve(wwwDir, 'index.html'), html, 'utf8');
    const copiedAssets = ['manifest.webmanifest', 'icon.png', 'privacy.html'];
    for (const assetName of copiedAssets) {
      copyFileSync(resolve(this.#rootDir, assetName), resolve(wwwDir, assetName));
    }

    return {
      outputPath,
      byteLength: Buffer.byteLength(html, 'utf8'),
      swPath,
      cacheName,
      wwwDir,
      wwwAssets: ['index.html', ...copiedAssets],
    };
  }
}

const currentFile = fileURLToPath(import.meta.url);
const rootDir = resolve(dirname(currentFile), '..');
if (process.argv[1] && resolve(process.argv[1]) === currentFile) {
  const result = new SingleFileHtmlBuilder(rootDir).build();
  console.log(`Built ${result.outputPath} (${result.byteLength} bytes, cache=${result.cacheName})`);
}
