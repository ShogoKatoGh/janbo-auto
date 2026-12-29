import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 雀簿Autoのドメインモデル・UI・スタイルシートを単一の外部依存ゼロHTMLへ結合するビルダーである。
 * GitHub Pages公開およびオフライン単一ファイル実行の両方に対応する `index.html` を生成する。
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
      'src/domain/YenAmount.js',
      'src/domain/RawScore.js',
      'src/domain/PointValue.js',
      'src/domain/AverageRank.js',
      'src/domain/EffectiveRank.js',
      'src/domain/PercentageRate.js',
      'src/domain/RankCounts.js',
      'src/domain/SettlementCategory.js',
      'src/domain/Player.js',
      'src/domain/PlayerList.js',
      'src/domain/ScoringRule.js',
      'src/domain/ScoringRuleList.js',
      'src/domain/HalfGameEntry.js',
      'src/domain/HalfGame.js',
      'src/domain/TransferItem.js',
      'src/domain/CategorySettlement.js',
      'src/domain/SettlementResult.js',
      'src/domain/GameSession.js',
      'src/domain/GameSessionList.js',
      'src/domain/PlayerRankingEntry.js',
      'src/domain/PlayerRankingList.js',
      'src/domain/CumulativeTrendPoint.js',
      'src/domain/CumulativeTrendList.js',
      'src/domain/MonthlyPlayerStat.js',
      'src/domain/MonthlyPlayerStatList.js',
      'src/domain/OpponentStat.js',
      'src/domain/OpponentStatList.js',
      'src/domain/PlayerCareerDetail.js',
      'src/domain/JanboStore.js',
      'src/ui/MahjongTile.js',
      'src/ui/MahjongHandDiagram.js',
      'src/ui/JanboApp.js',
    ];
  }

  /**
   * 依存順のES Modulesソースからローカル `import` 文と `export` 修飾子を除去して単一スクリプト本文を生成する。
   * `file://` 環境でもCORS制約を受けずに動作するIIFE形式で起動コードを末尾へ結合する。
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
      'function startJanboApp() {',
      '  const root = document.getElementById("app");',
      '  const modalRoot = document.getElementById("modal-root");',
      '  const toastRoot = document.getElementById("toast-root");',
      '  if (!root || !modalRoot || !toastRoot) return;',
      '  const app = new JanboApp({',
      '    root,',
      '    modalRoot,',
      '    toastRoot,',
      '    storage: window.localStorage,',
      '    location: window.location,',
      '    navigator: window.navigator,',
      '  });',
      '  app.mount();',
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
   * CSS・JS・PWAメタタグ・HTMLシェルを結合し、外部スクリプト依存ゼロの単一HTML文字列を生成して返す。
   * 生成前に相対パス基準のPWA資産の存在、外部 `<script src=...>` 参照の不在、および `</script` の不整合がないことを検証する。
   * @returns {string} 生成された単一HTML文字列
   */
  buildHtmlString() {
    const requiredPwaAssets = ['manifest.webmanifest', 'icon.svg', 'sw.js'];
    for (const assetName of requiredPwaAssets) {
      const assetPath = resolve(this.#rootDir, assetName);
      if (!existsSync(assetPath)) {
        throw new Error(`必須のPWA資産ファイルが存在しない: ${assetName}`);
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
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
      '  <meta name="description" content="4人麻雀のセット対局における素点記録・ポイント計算・最小送金精算・通算成績管理を単一端末で完結させるWebアプリ" />',
      '  <meta name="theme-color" content="#14171c" media="(prefers-color-scheme: dark)" />',
      '  <meta name="theme-color" content="#f5f6f8" media="(prefers-color-scheme: light)" />',
      '  <meta name="mobile-web-app-capable" content="yes" />',
      '  <meta name="apple-mobile-web-app-capable" content="yes" />',
      '  <meta name="apple-mobile-web-app-status-bar-style" content="default" />',
      '  <meta name="apple-mobile-web-app-title" content="雀簿Auto" />',
      '  <link rel="manifest" href="./manifest.webmanifest" />',
      '  <link rel="icon" href="./icon.svg" type="image/svg+xml" />',
      '  <link rel="apple-touch-icon" href="./icon.svg" />',
      '  <title>雀簿Auto — 麻雀スコア・精算スコア帳</title>',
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
   * 結合済みの単一HTMLを `index.html` として書き出し、出力パスとバイトサイズを返す。
   * @returns {{ outputPath: string, byteLength: number }} 出力結果
   */
  build() {
    const html = this.buildHtmlString();
    const outputPath = resolve(this.#rootDir, 'index.html');
    writeFileSync(outputPath, html, 'utf8');
    return { outputPath, byteLength: Buffer.byteLength(html, 'utf8') };
  }
}

const currentFile = fileURLToPath(import.meta.url);
const rootDir = resolve(dirname(currentFile), '..');
if (process.argv[1] && resolve(process.argv[1]) === currentFile) {
  const result = new SingleFileHtmlBuilder(rootDir).build();
  console.log(`Built ${result.outputPath} (${result.byteLength} bytes)`);
}
