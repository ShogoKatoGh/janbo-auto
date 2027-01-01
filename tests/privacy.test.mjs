import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('privacy.html クラウド共有・App Store 審査対応検証 (RULE-00400-008 / RULE-CLD-001〜012)', () => {
  const privacyHtml = readFileSync(resolve(rootDir, 'privacy.html'), 'utf8');

  it('静的HTMLのセキュリティ・オフライン互換・アクセシビリティ・セーフエリア要件を満たす', () => {
    assert.equal(/<script/i.test(privacyHtml), false, 'スクリプト依存を持たないこと');
    assert.equal(/<link[^>]+href="https?:/i.test(privacyHtml), false, '外部CSS/フォント参照を持たないこと');
    assert.equal((privacyHtml.match(/<h1\b/gi) ?? []).length, 1, 'ページ内のh1見出しが1箇所であること');
    assert.match(privacyHtml, /prefers-color-scheme:\s*dark/);
    assert.match(privacyHtml, /prefers-reduced-motion:\s*reduce/);
    for (const side of ['top', 'right', 'bottom', 'left']) {
      assert.match(
        privacyHtml,
        new RegExp(`env\\(safe-area-inset-${side}`),
        `safe-area-inset-${side} が定義されていること`
      );
    }
    assert.match(privacyHtml, /href="\.\/index\.html"/);
    assert.match(privacyHtml, /https:\/\/github\.com\/ShogoKatoGh\/janbo-auto\/issues/);
    assert.match(privacyHtml, /rel="noopener noreferrer"/);
  });

  it('任意ログイン・未ログイン端末内完結・収集データ・外部サービス・閲覧共有・アカウント削除の仕様を過不足なく記載している', () => {
    assert.match(privacyHtml, /任意ログイン/);
    assert.match(privacyHtml, /ローカルストレージ/);
    assert.match(privacyHtml, /アプリ専用永続ファイル領域/);
    assert.match(privacyHtml, /file:/);
    assert.match(privacyHtml, /初回ログイン時の確認画面/);
    assert.match(privacyHtml, /ユーザーID/);
    assert.match(privacyHtml, /メールアドレス/);
    assert.match(privacyHtml, /Sign in with Apple/);
    assert.match(privacyHtml, /非公開リレーメール/);
    assert.match(privacyHtml, /フレンドコード/);
    assert.match(privacyHtml, /Cloudflare/);
    assert.match(privacyHtml, /Resend/);
    assert.match(privacyHtml, /行動追跡（トラッキング）は使用しません/);
    assert.match(privacyHtml, /対局共有/);
    assert.match(privacyHtml, /ゲスト枠参加/);
    assert.match(privacyHtml, /閲覧専用/);
    assert.match(privacyHtml, /公開をOFF/);
    assert.match(privacyHtml, /共有URLを再発行/);
    assert.match(privacyHtml, /SHA-256/);
    assert.match(privacyHtml, /アカウント削除/);
    assert.match(privacyHtml, /4段階/);
    assert.match(privacyHtml, /トークン失効処理/);
    assert.match(privacyHtml, /退会済み枠/);
    assert.match(privacyHtml, /未承認ゲスト引き継ぎ申請/);
    assert.equal(/対局招待/.test(privacyHtml), false, '廃止した対局招待表記が残存しないこと');
    assert.equal(/有効な招待リンク/.test(privacyHtml), false, '廃止した招待リンク表記が残存しないこと');
    assert.equal(/5段階/.test(privacyHtml), false, '旧5段階削除表記が残存しないこと');
    assert.match(privacyHtml, /制定日:\s*2026年6月1日/);
  });
});
