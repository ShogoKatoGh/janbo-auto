import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JanboStore } from '../src/domain/index.js';
import { CloudSyncClient } from '../src/ui/CloudSyncClient.js';
import { PendingMutationQueue } from '../src/ui/PendingMutationQueue.js';

const currentDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(currentDir, '..');
const workerDirUrl = pathToFileURL(resolve(rootDir, 'worker')).href;

// worker/ 配下の TypeScript ソース（.js 拡張子相対インポート）を実 WorkerRouter＋実 SQLite D1 ハーネスとして直接実行する
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL &&
      context.parentURL.startsWith(workerDirUrl) &&
      specifier.startsWith('.') &&
      specifier.endsWith('.js')
    ) {
      const candidateJs = new URL(specifier, context.parentURL);
      if (!existsSync(fileURLToPath(candidateJs))) {
        const candidateTs = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
        if (existsSync(fileURLToPath(candidateTs))) {
          return { url: candidateTs.href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.ts') && url.startsWith(workerDirUrl)) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const transformed = stripTypeScriptTypes(source, { mode: 'transform' });
      return { format: 'module', source: transformed, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const [
  { WorkerConfig },
  { WorkerRouter },
  { InMemoryIdempotencyStore },
  { InMemoryRateLimiter },
  { FixedClock },
  { RecordingEmailSender },
  { StubAppleIdentityClient },
  { SqliteD1Database },
  { SqliteDurableObjectNamespace },
] = await Promise.all([
  import('../worker/src/config/WorkerConfig.ts'),
  import('../worker/src/router/WorkerRouter.ts'),
  import('../worker/src/security/InMemoryIdempotencyStore.ts'),
  import('../worker/src/security/InMemoryRateLimiter.ts'),
  import('../worker/tests/fakes/FixedClock.ts'),
  import('../worker/tests/fakes/RecordingEmailSender.ts'),
  import('../worker/tests/fakes/StubAppleIdentityClient.ts'),
  import('../worker/tests/harness/SqliteD1Database.ts'),
  import('../worker/tests/harness/SqliteDurableObjectNamespace.ts'),
]);

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

/**
 * テスト用のインメモリストレージアダプタである。
 */
class MemoryStorage {
  #map = new Map();

  getItem(key) {
    return this.#map.has(key) ? this.#map.get(key) : null;
  }

  setItem(key, value) {
    this.#map.set(key, String(value));
  }

  removeItem(key) {
    this.#map.delete(key);
  }
}

/**
 * 実 WorkerRouter とインメモリ SQLite D1（全マイグレーション適用済み）を束ねる結合テスト環境を生成する。
 * @returns {{
 *   db: any,
 *   router: any,
 *   clock: any,
 *   appleClient: any,
 *   createClient: (options?: {
 *     offline?: () => boolean,
 *     onFetch?: (url: string, init: RequestInit) => Response|null,
 *     tokenStorage?: MemoryStorage,
 *     location?: { protocol: string, origin?: string },
 *     uuidGenerator?: () => string
 *   }) => CloudSyncClient,
 *   registerAndLogin: (suffix: string, displayName: string, clientOptions?: object) => Promise<{ client: CloudSyncClient, userId: string, tokenStorage: MemoryStorage }>,
 *   close: () => void
 * }} 結合テスト環境
 */
function createWorkerHarness() {
  const db = new SqliteD1Database(':memory:');
  db.applyMigrationsDirectory();
  const clock = new FixedClock('2026-08-10T10:00:00.000Z');
  const emailSender = new RecordingEmailSender();
  const appleClient = new StubAppleIdentityClient();
  const rateLimiter = new InMemoryRateLimiter();
  const idempotencyStore = new InMemoryIdempotencyStore();
  let env;
  const roomNamespace = new SqliteDurableObjectNamespace(() => env, clock);
  env = {
    DB: db,
    GAME_SESSION_ROOM: roomNamespace,
    APP_PUBLIC_BASE_URL: 'https://jantaku.app',
    ALLOWED_CORS_ORIGINS: 'https://jantaku.app,http://localhost:8080',
    APPLE_BUNDLE_ID: 'io.github.shogokatogh.tenbako',
    APPLE_SERVICE_ID: 'io.github.shogokatogh.tenbako.web',
    RESEND_FROM_ADDRESS: 'noreply@mail.jantaku.app',
    JWT_SIGNING_SECRET: 'jwt-signing-secret-must-be-at-least-32-bytes',
    TOKEN_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    RESEND_API_KEY: 're_test_key',
    APPLE_TEAM_ID: 'TEAM123456',
    APPLE_KEY_ID: 'KEY1234567',
    APPLE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
  };
  const router = new WorkerRouter(new WorkerConfig(env), {
    emailSender,
    appleIdentityClient: appleClient,
    rateLimiter,
    idempotencyStore,
    clock,
  });

  let ipSeq = 1;
  const createClient = (options = {}) => {
    const tokenStorage = options.tokenStorage ?? new MemoryStorage();
    const clientIp = `203.0.113.${(ipSeq++ % 200) + 1}`;
    const fetchAdapter = async (url, init = {}) => {
      if (typeof options.offline === 'function' && options.offline()) {
        throw new TypeError('Failed to fetch (simulated offline)');
      }
      if (typeof options.onFetch === 'function') {
        const intercepted = await options.onFetch(url, init);
        if (intercepted) {
          return intercepted;
        }
      }
      const headers = new Headers(init.headers ?? {});
      headers.set('CF-Connecting-IP', clientIp);
      const req = new Request(url, {
        method: init.method ?? 'GET',
        headers,
        body: init.body,
      });
      return router.handle(req);
    };
    return new CloudSyncClient({
      apiBaseUrl: 'https://jantaku.app',
      fetch: fetchAdapter,
      tokenStorage,
      location: options.location ?? { protocol: 'https:', origin: 'https://jantaku.app' },
      uuidGenerator: options.uuidGenerator ?? null,
    });
  };

  const registerAndLogin = async (suffix, displayName, clientOptions = {}) => {
    const tokenStorage = clientOptions.tokenStorage ?? new MemoryStorage();
    const idToken = `apple-free-sync-${suffix}`;
    const subjectId = `sub-free-sync-${suffix}`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email: `free-sync-${suffix}@example.com`,
      isPrivateEmail: false,
      refreshToken: `rt-free-sync-${suffix}`,
    });
    const client = createClient({ ...clientOptions, tokenStorage });
    const loginRes = await client.authenticateWithApple({
      idToken,
      authorizationCode: `code:${subjectId}`,
      displayName,
    });
    return {
      client,
      userId: loginRes.user.userId,
      tokenStorage,
    };
  };

  return {
    db,
    router,
    clock,
    appleClient,
    createClient,
    registerAndLogin,
    close() {
      db.close();
    },
  };
}

describe('フリー雀荘モード クライアント・実 Worker 結合同期テスト (RULE-FREE-009 / RULE-CLD-001/003/008/009)', () => {
  it('フリー計算ルール CRUD（一覧・先頭追加・楽観ロック更新・409メタデータ同期・削除保護・入力検証）を実 Worker と検証する', async () => {
    const harness = createWorkerHarness();
    try {
      const { client } = await harness.registerAndLogin('u1', 'フリー太郎');

      // 初期一覧は 0 件
      const initialList = await client.listFreeRules();
      assert.deepEqual(initialList.freeRules, []);
      assert.deepEqual(client.freeRulesMeta(), []);

      // 入力検証違反は通信前に拒否
      await assert.rejects(
        () =>
          client.createFreeRule({
            ruleName: '不正卓人数',
            tablePlayerCount: 5,
            pointRateAmount: 50,
            chipRateAmount: 100,
            gameFeeAmount: 400,
            topPrizeFeeAmount: 200,
          }),
        /tablePlayerCount/
      );
      await assert.rejects(
        () =>
          client.createFreeRule({
            ruleName: '負の単価',
            tablePlayerCount: 4,
            pointRateAmount: -10,
            chipRateAmount: 100,
            gameFeeAmount: 400,
            topPrizeFeeAmount: 200,
          }),
        /0 以上の整数/
      );

      // 2件登録して先頭配置（DISPLAY_ORDER ASC）を確認
      const created1 = await client.createFreeRule({
        freeRuleId: 'fr-4p-ten5',
        ruleName: 'フリー4人 (点5)',
        tablePlayerCount: 4,
        isPreset: true,
        pointRateAmount: 50,
        chipRateAmount: 100,
        gameFeeAmount: 400,
        topPrizeFeeAmount: 200,
      });
      assert.equal(created1.freeRule.freeRuleId, 'fr-4p-ten5');
      assert.equal(created1.freeRule.displayOrder, 0);
      assert.equal(created1.freeRule.lockVersion, 1);

      const created2 = await client.createFreeRule({
        freeRuleId: 'fr-3p-ten5',
        ruleName: 'フリー3人 (点5)',
        tablePlayerCount: 3,
        isPreset: false,
        pointRateAmount: 50,
        chipRateAmount: 200,
        gameFeeAmount: 300,
        topPrizeFeeAmount: 200,
      });
      assert.equal(created2.freeRule.displayOrder, 0);
      assert.deepEqual(
        client.freeRulesMeta().map((r) => [r.freeRuleId, r.displayOrder]),
        [
          ['fr-3p-ten5', 0],
          ['fr-4p-ten5', 1],
        ]
      );

      // 楽観ロック更新成功（LOCK_VERSION: 1 -> 2）
      const updated = await client.updateFreeRule('fr-3p-ten5', {
        baseVersion: 1,
        ruleName: '渋谷フリー3人',
        tablePlayerCount: 3,
        pointRateAmount: 100,
        chipRateAmount: 300,
        gameFeeAmount: 350,
        topPrizeFeeAmount: 200,
      });
      assert.equal(updated.freeRule.lockVersion, 2);
      assert.equal(updated.freeRule.ruleName, '渋谷フリー3人');
      assert.equal(client.freeRuleMeta('fr-3p-ten5').lockVersion, 2);

      // 旧 baseVersion=1 で更新すると 409 Conflict を返し最新メタデータを同期する
      await assert.rejects(
        () =>
          client.updateFreeRule('fr-3p-ten5', {
            baseVersion: 1,
            ruleName: '古い更新',
            tablePlayerCount: 3,
            pointRateAmount: 50,
            chipRateAmount: 100,
            gameFeeAmount: 300,
            topPrizeFeeAmount: 200,
          }),
        (err) => {
          assert.equal(err.status, 409);
          assert.equal(err.code, 'VERSION_CONFLICT');
          assert.equal(err.details.currentVersion, 2);
          assert.equal(err.details.freeRule.ruleName, '渋谷フリー3人');
          return true;
        }
      );

      // 削除成功（2件 -> 1件）
      const deleted = await client.deleteFreeRule('fr-3p-ten5', 2);
      assert.deepEqual(deleted, { deleted: true, freeRuleId: 'fr-3p-ten5' });
      assert.equal(client.freeRuleMeta('fr-3p-ten5'), null);

      // 最後の1件の削除は 409 LAST_FREE_RULE_CANNOT_BE_DELETED で拒否される
      await assert.rejects(
        () => client.deleteFreeRule('fr-4p-ten5', 1),
        (err) => {
          assert.equal(err.status, 409);
          assert.equal(err.code, 'LAST_FREE_RULE_CANNOT_BE_DELETED');
          return true;
        }
      );

      // 2件目を追加したうえで fr-4p-ten5 を ACTIVE フリー対局から参照させると 409 FREE_RULE_IN_USE で削除保護される
      await client.createFreeRule({
        freeRuleId: 'fr-extra',
        ruleName: '予備フリー',
        tablePlayerCount: 4,
        pointRateAmount: 50,
        chipRateAmount: 100,
        gameFeeAmount: 400,
        topPrizeFeeAmount: 200,
      });
      await client.createFreeSession({
        mutationId: 'mut-use-fr-4p',
        freeSessionId: 'fs-ref-check',
        gameDate: '2026-08-10',
        freeRuleId: 'fr-4p-ten5',
      });
      await assert.rejects(
        () => client.deleteFreeRule('fr-4p-ten5', 1),
        (err) => err.status === 409 && err.code === 'FREE_RULE_IN_USE'
      );

      // 再取得一覧とも完全一致
      const finalList = await client.listFreeRules();
      assert.equal(finalList.freeRules.length, 2);
      assert.deepEqual(
        finalList.freeRules.map((r) => r.freeRuleId),
        ['fr-extra', 'fr-4p-ten5']
      );
    } finally {
      harness.close();
    }
  });

  it('フリー対局 CRUD・全更新コマンド（半荘追加/編集/削除/設定変更/単価/チップ/手動ゲーム代/論理削除）・410 Gone・他者403を実 Worker と検証する', async () => {
    const harness = createWorkerHarness();
    try {
      const { client } = await harness.registerAndLogin('u-sess', '雀荘ユーザー');
      const { client: otherClient } = await harness.registerAndLogin('u-other', '別ユーザー');

      await client.createFreeRule({
        freeRuleId: 'fr-4p',
        ruleName: '新宿点5',
        tablePlayerCount: 4,
        pointRateAmount: 50,
        chipRateAmount: 100,
        gameFeeAmount: 400,
        topPrizeFeeAmount: 200,
      });
      await client.createFreeRule({
        freeRuleId: 'fr-4p-pin',
        ruleName: '新宿点ピン',
        tablePlayerCount: 4,
        pointRateAmount: 100,
        chipRateAmount: 500,
        gameFeeAmount: 600,
        topPrizeFeeAmount: 200,
      });
      await client.createFreeRule({
        freeRuleId: 'fr-3p',
        ruleName: '三麻フリー',
        tablePlayerCount: 3,
        pointRateAmount: 50,
        chipRateAmount: 200,
        gameFeeAmount: 300,
        topPrizeFeeAmount: 200,
      });

      // 1. 新規フリー対局作成（mutationId 冪等含む）
      const created = await client.createFreeSession({
        mutationId: 'mut-create-fs-1',
        freeSessionId: 'fs-100',
        gameDate: '2026-08-10',
        freeRuleId: 'fr-4p',
        memoText: '夜のフリー',
      });
      assert.equal(created.mutationId, 'mut-create-fs-1');
      assert.equal(created.freeSession.freeSessionId, 'fs-100');
      assert.equal(created.freeSession.lockVersion, 1);
      assert.equal(created.freeSession.appliedRuleName, '新宿点5');
      assert.equal(client.freeSessionMeta('fs-100').lockVersion, 1);

      // 同一 mutationId 再送は冪等に同一結果を返す
      const createdRetry = await client.createFreeSession({
        mutationId: 'mut-create-fs-1',
        freeSessionId: 'fs-100',
        gameDate: '2026-08-10',
        freeRuleId: 'fr-4p',
        memoText: '夜のフリー',
      });
      assert.equal(createdRetry.freeSession.freeSessionId, 'fs-100');

      // 他者アクセスは 403 Forbidden
      await assert.rejects(
        () => otherClient.getFreeSession('fs-100'),
        (err) => err.status === 403 && err.code === 'FREE_SESSION_FORBIDDEN'
      );

      // 2. ADD_FREE_GAME 2戦追加（v1 -> v2 -> v3）
      const add1 = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-add-1',
        baseVersion: 1,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-1', finishRankNo: 1, directPointTenth: 455 },
      });
      assert.equal(add1.lockVersion, 2);
      assert.equal(add1.freeSession.games.length, 1);

      const add2 = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-add-2',
        baseVersion: 2,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-2', finishRankNo: 3, directPointTenth: -125 },
      });
      assert.equal(add2.lockVersion, 3);
      assert.equal(add2.freeSession.games.length, 2);

      // 3. UPDATE_FREE_GAME（fg-2 の着順・スコア修正、v3 -> v4）
      const updGame = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-upd-g2',
        baseVersion: 3,
        commandType: 'UPDATE_FREE_GAME',
        payload: { freeGameId: 'fg-2', finishRankNo: 2, directPointTenth: 105 },
      });
      assert.equal(updGame.lockVersion, 4);
      assert.equal(updGame.freeSession.games[1].finishRankNo, 2);
      assert.equal(updGame.freeSession.games[1].directPointTenth, 105);

      // 4. UPDATE_RATES（v4 -> v5）
      const updRates = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-rates',
        baseVersion: 4,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 100, chipRateAmount: 200 },
      });
      assert.equal(updRates.lockVersion, 5);
      assert.equal(updRates.freeSession.pointRateAmount, 100);
      assert.equal(updRates.freeSession.chipRateAmount, 200);

      // 5. UPDATE_CHIPS（v5 -> v6）
      const updChips = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-chips',
        baseVersion: 5,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: -3 },
      });
      assert.equal(updChips.lockVersion, 6);
      assert.equal(updChips.freeSession.chipDeltaCount, -3);

      // 6. UPDATE_MANUAL_TOTAL_FEE（手動上書き設定 v6 -> v7、null 解除 v7 -> v8）
      const updFeeSet = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-fee-set',
        baseVersion: 6,
        commandType: 'UPDATE_MANUAL_TOTAL_FEE',
        payload: { manualTotalFeeAmount: 1500 },
      });
      assert.equal(updFeeSet.lockVersion, 7);
      assert.equal(updFeeSet.freeSession.manualTotalFeeAmount, 1500);

      const updFeeClear = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-fee-clear',
        baseVersion: 7,
        commandType: 'UPDATE_MANUAL_TOTAL_FEE',
        payload: { manualTotalFeeAmount: null },
      });
      assert.equal(updFeeClear.lockVersion, 8);
      assert.equal(updFeeClear.freeSession.manualTotalFeeAmount, null);

      // 7. UPDATE_SETTINGS（半荘登録済み時の卓人数変更は 400、同卓人数ルール変更＋単価調整は成功 v8 -> v9）
      await assert.rejects(
        () =>
          client.mutateFreeSession('fs-100', {
            mutationId: 'mut-settings-bad-table',
            baseVersion: 8,
            commandType: 'UPDATE_SETTINGS',
            payload: { freeRuleId: 'fr-3p' },
          }),
        (err) => err.status === 400 && err.code === 'TABLE_PLAYER_COUNT_CHANGE_FORBIDDEN'
      );

      const updSettings = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-settings-ok',
        baseVersion: 8,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-08-11',
          freeRuleId: 'fr-4p-pin',
          gameFeeAmount: 550,
          topPrizeFeeAmount: 250,
          memoText: '更新メモ',
        },
      });
      assert.equal(updSettings.lockVersion, 9);
      assert.equal(updSettings.freeSession.appliedRuleName, '新宿点ピン');
      assert.equal(updSettings.freeSession.gameFeeAmount, 550);
      assert.equal(updSettings.freeSession.topPrizeFeeAmount, 250);
      assert.equal(updSettings.freeSession.memoText, '更新メモ');

      // 8. DELETE_FREE_GAME（1戦目削除で2戦目が halfGameNo=1 へ連番再採番、v9 -> v10）
      const delGame = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-del-g1',
        baseVersion: 9,
        commandType: 'DELETE_FREE_GAME',
        payload: { freeGameId: 'fg-1' },
      });
      assert.equal(delGame.lockVersion, 10);
      assert.equal(delGame.freeSession.games.length, 1);
      assert.equal(delGame.freeSession.games[0].freeGameId, 'fg-2');
      assert.equal(delGame.freeSession.games[0].halfGameNo, 1);

      // 9. listFreeSessions / getFreeSession とローカルストア反映整合
      const listed = await client.listFreeSessions({ syncMetadata: true });
      assert.equal(listed.freeSessions.length, 1);
      const detail = await client.getFreeSession('fs-100');
      assert.equal(detail.freeSession.lockVersion, 10);

      const store = new JanboStore({ storage: new MemoryStorage() });
      store.initializeEmpty({ confirmed: true });
      client.applyFreeSessionSnapshotToStore(store, detail.freeSession);
      const localFs = store.freeSessions().getById('fs-100');
      assert.equal(localFs.appliedRuleName(), '新宿点ピン');
      assert.equal(localFs.gameCount(), 1);
      assert.equal(localFs.chipDelta(), -3);
      assert.equal(localFs.settle().appliedTotalFee().value(), 550);

      // 10. DELETE_SESSION（論理削除 v10 -> v11、#freeSessionsMeta 除去、以降の GET/更新は 410 Gone、RESTORE_SESSION は 403）
      const deletedRes = await client.mutateFreeSession('fs-100', {
        mutationId: 'mut-del-session',
        baseVersion: 10,
        commandType: 'DELETE_SESSION',
        payload: null,
      });
      assert.equal(deletedRes.deleted, true);
      assert.equal(deletedRes.sessionStatus, 'DELETED');
      assert.equal(client.freeSessionMeta('fs-100'), null);

      await assert.rejects(
        () => client.getFreeSession('fs-100'),
        (err) => err.status === 410 && err.code === 'FREE_SESSION_DELETED'
      );
      await assert.rejects(
        () =>
          client.mutateFreeSession('fs-100', {
            mutationId: 'mut-after-del',
            baseVersion: 11,
            commandType: 'UPDATE_CHIPS',
            payload: { chipDeltaCount: 1 },
          }),
        (err) => err.status === 410 && err.code === 'FREE_SESSION_DELETED'
      );
      await assert.rejects(
        () =>
          client.mutateFreeSession('fs-100', {
            mutationId: 'mut-restore-forbidden',
            baseVersion: 11,
            commandType: 'RESTORE_SESSION',
            payload: null,
          }),
        (err) => err.status === 403 && err.code === 'FREE_SESSION_RESTORE_FORBIDDEN'
      );

      // ローカルストアからも除去できる
      assert.equal(client.removeFreeSessionFromStore(store, 'fs-100'), true);
      assert.equal(store.freeSessions().has('fs-100'), false);
    } finally {
      harness.close();
    }
  });

  it('initial-upload・bootstrap（セット＋フリー混在）・件数サマリー・未送信キュー保持中フリー対局保護・clearSession を実 Worker と検証する', async () => {
    const harness = createWorkerHarness();
    try {
      const { client } = await harness.registerAndLogin('u-sync', '同期ユーザー');

      // 初期ストアは hasLocalUserData === false
      const emptyStore = new JanboStore({ storage: new MemoryStorage() });
      emptyStore.initializeEmpty({ confirmed: true });
      assert.equal(client.hasLocalUserData(emptyStore), false);
      assert.deepEqual(client.summarizeLocalData(emptyStore), {
        playerCount: 0,
        ruleCount: 8,
        sessionCount: 0,
        freeRuleCount: 3,
        freeSessionCount: 0,
        totalSessionCount: 0,
      });

      // フリー計算ルール編集のみでも hasLocalUserData === true となる
      const customFreeRuleOnlyStore = new JanboStore({ storage: new MemoryStorage() });
      customFreeRuleOnlyStore.initializeEmpty({ confirmed: true });
      customFreeRuleOnlyStore.addFreeRule({
        id: 'fr-custom-only',
        name: '池袋フリー',
        tablePlayerCount: 4,
        rate: 50,
        chipPrice: 100,
        gameFee: 400,
        topPrizeFee: 200,
      });
      assert.equal(client.hasLocalUserData(customFreeRuleOnlyStore), true);

      // セット対局1件＋フリー対局2件（4人・3人）を持つローカルストアを構築
      const localStore = new JanboStore({ storage: new MemoryStorage() });
      localStore.initializeEmpty({ confirmed: true });
      localStore.addPlayer({ id: 'p-self', name: '同期ユーザー' });
      localStore.addPlayer({ id: 'p-b', name: '同卓B' });
      localStore.addPlayer({ id: 'p-c', name: '同卓C' });
      localStore.addPlayer({ id: 'p-d', name: '同卓D' });
      localStore.setSelfPlayer('p-self');
      localStore.createSession({
        id: 'set-1',
        date: '2026-08-08',
        gameFormat: 'FOUR_PLAYER',
        ruleId: 'rule-one-three',
        playerIds: ['p-self', 'p-b', 'p-c', 'p-d'],
        rate: 50,
        chipPrice: 100,
      });
      localStore.addHalfGame('set-1', {
        id: 'hg-set-1',
        entries: [
          { playerId: 'p-self', seatOrder: 0, rawScore: 40000 },
          { playerId: 'p-b', seatOrder: 1, rawScore: 25000 },
          { playerId: 'p-c', seatOrder: 2, rawScore: 20000 },
          { playerId: 'p-d', seatOrder: 3, rawScore: 15000 },
        ],
      });

      localStore.addFreeRule({
        id: 'fr-shibuya',
        name: '渋谷マーチャオ',
        tablePlayerCount: 4,
        rate: 50,
        chipPrice: 100,
        gameFee: 400,
        topPrizeFee: 200,
      });
      localStore.createFreeSession({
        id: 'fs-up-1',
        date: '2026-08-09',
        freeRuleId: 'fr-shibuya',
        memo: '点5フリー',
      });
      localStore.addFreeGame('fs-up-1', { id: 'fg-up-1', finishRank: 1, point: 38.5 });
      localStore.addFreeGame('fs-up-1', { id: 'fg-up-2', finishRank: 4, point: -42.0 });
      localStore.updateFreeSessionChipDelta('fs-up-1', 2);

      localStore.createFreeSession({
        id: 'fs-up-2',
        date: '2026-08-10',
        freeRuleId: 'free-rule-3p-ten5',
        memo: '三麻フリー',
      });
      localStore.addFreeGame('fs-up-2', { id: 'fg-up-3', finishRank: 2, point: 5.5 });
      localStore.updateFreeSessionManualTotalFee('fs-up-2', 500);

      assert.equal(client.hasLocalUserData(localStore), true);
      assert.deepEqual(client.summarizeLocalData(localStore), {
        playerCount: 4,
        ruleCount: 8,
        sessionCount: 1,
        freeRuleCount: 4,
        freeSessionCount: 2,
        totalSessionCount: 3,
      });

      // initial-upload 実行（実 Worker D1 永続化）
      const uploadOutcome = await client.initialUpload(localStore, {
        mutationId: 'mut-init-upload-free',
      });
      assert.equal(uploadOutcome.mutationId, 'mut-init-upload-free');
      assert.equal(uploadOutcome.uploaded.sessionCount, 1);
      assert.equal(uploadOutcome.uploaded.freeRuleCount, 4);
      assert.equal(uploadOutcome.uploaded.freeSessionCount, 2);
      assert.equal(uploadOutcome.uploaded.freeGameCount, 3);

      // bootstrap 取得でセット＋フリー一式とメタデータ・件数サマリーが一致する
      const bootstrap = await client.getBootstrap();
      assert.equal(bootstrap.sessions.length, 1);
      assert.equal(bootstrap.freeRules.length, 4);
      assert.equal(bootstrap.freeSessions.length, 2);
      assert.equal(client.freeRulesMeta().length, 4);
      assert.equal(client.freeRuleMeta('fr-shibuya').displayOrder, 0);
      assert.equal(client.freeSessionsMeta().length, 2);
      assert.equal(client.freeSessionMeta('fs-up-1').gameCount, 2);
      assert.deepEqual(client.summarizeBootstrapData(bootstrap), {
        guestCount: 3,
        ruleCount: 8,
        sessionCount: 1,
        freeRuleCount: 4,
        freeSessionCount: 2,
        totalSessionCount: 3,
      });

      // 別端末ストアへ bootstrap を完全反映して全件一致確認
      const device2Store = new JanboStore({ storage: new MemoryStorage() });
      device2Store.initializeEmpty({ confirmed: true });
      const applyRes = client.applyBootstrapToStore(device2Store, bootstrap);
      assert.equal(applyRes.sessionCount, 1);
      assert.equal(applyRes.freeRuleCount, 4);
      assert.equal(applyRes.freeSessionCount, 2);
      assert.deepEqual(applyRes.protectedFreeSessionIds, []);
      assert.equal(device2Store.sessions().has('set-1'), true);
      assert.equal(device2Store.freeRules().has('fr-shibuya'), true);
      assert.equal(device2Store.freeSessions().getById('fs-up-1').chipDelta(), 2);
      assert.equal(device2Store.freeSessions().getById('fs-up-2').manualTotalFee(), 500);

      // 未送信キュー保持中のフリー対局（fs-up-1）は bootstrap 反映でローカル変更が保護され、
      // キュー外の他フリー対局（fs-up-2）とセット対局（set-1）は最新クラウド状態へ更新される
      device2Store.addFreeGame('fs-up-1', { id: 'fg-local-offline', finishRank: 2, point: 12.0 });
      device2Store.updateFreeSessionChipDelta('fs-up-1', 9);
      const pendingQueue = new PendingMutationQueue({ storage: new MemoryStorage() });
      pendingQueue.enqueue({
        targetType: 'free-session',
        mutationId: 'mut-protect-1',
        sessionId: 'fs-up-1',
        baseVersion: 1,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-local-offline', finishRankNo: 2, directPointTenth: 120 },
      });

      // サーバー側で fs-up-2 を更新して新しい bootstrap を取得
      await client.mutateFreeSession('fs-up-2', {
        mutationId: 'mut-remote-fs2',
        baseVersion: 1,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: -4 },
      });
      const latestBootstrap = await client.getBootstrap();

      const protectedApply = client.applyBootstrapToStore(device2Store, latestBootstrap, {
        pendingMutationQueue: pendingQueue,
        preserveCurrentSelections: true,
      });
      assert.deepEqual(protectedApply.protectedFreeSessionIds, ['fs-up-1']);
      // 保護された fs-up-1 はローカルの 3戦目・チップ9枚を維持
      assert.equal(device2Store.freeSessions().getById('fs-up-1').gameCount(), 3);
      assert.equal(device2Store.freeSessions().getById('fs-up-1').chipDelta(), 9);
      // 保護対象外の fs-up-2 はサーバー最新（チップ -4）が反映され、セット対局も整合維持
      assert.equal(device2Store.freeSessions().getById('fs-up-2').chipDelta(), -4);
      assert.equal(device2Store.sessions().has('set-1'), true);

      // 不正な pendingMutationQueue は暗黙補完せず即例外停止する
      assert.throws(
        () =>
          client.applyBootstrapToStore(device2Store, latestBootstrap, {
            pendingMutationQueue: {},
          }),
        /pendingMutationQueue/
      );

      // 未送信 DELETE_SESSION キュー保持中のローカル削除済みフリー対局（fs-up-2）は bootstrap 反映で復活しない
      device2Store.removeFreeSession('fs-up-2');
      assert.equal(device2Store.freeSessions().has('fs-up-2'), false);
      pendingQueue.enqueue({
        targetType: 'free-session',
        mutationId: 'mut-protect-delete-fs2',
        sessionId: 'fs-up-2',
        baseVersion: 2,
        commandType: 'DELETE_SESSION',
        payload: null,
      });
      const deleteProtectedApply = client.applyBootstrapToStore(device2Store, latestBootstrap, {
        pendingMutationQueue: pendingQueue,
        preserveCurrentSelections: true,
      });
      assert.deepEqual(deleteProtectedApply.protectedFreeSessionIds.sort(), ['fs-up-1', 'fs-up-2']);
      assert.equal(device2Store.freeSessions().has('fs-up-2'), false);
      assert.equal(device2Store.freeSessions().getById('fs-up-1').gameCount(), 3);

      // セット＋フリー共存ストアに対する applySessionSnapshotToStore / applyFreeSessionSnapshotToStore 双方の非消失検証
      const updatedSetRes = await client.mutateSession('set-1', {
        mutationId: 'mut-set-coexist-1',
        baseVersion: 1,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 100, chipRateAmount: 200 },
      });
      client.applySessionSnapshotToStore(device2Store, updatedSetRes.session);
      assert.equal(device2Store.sessions().getById('set-1').rate(), 100);
      assert.equal(device2Store.freeRules().has('fr-shibuya'), true);
      assert.equal(device2Store.freeSessions().getById('fs-up-1').gameCount(), 3);

      const updatedFreeRes = await client.mutateFreeSession('fs-up-1', {
        mutationId: 'mut-free-coexist-1',
        baseVersion: 1,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: 6 },
      });
      client.applyFreeSessionSnapshotToStore(device2Store, updatedFreeRes.freeSession);
      assert.equal(device2Store.freeSessions().getById('fs-up-1').chipDelta(), 6);
      assert.equal(device2Store.sessions().getById('set-1').rate(), 100);
      assert.equal(device2Store.sessions().getById('set-1').gameCount(), 1);

      // clearSession（ログアウト／リセット）で #freeRulesMeta・#freeSessionsMeta も完全クリアされる
      client.clearSession();
      assert.deepEqual(client.freeRulesMeta(), []);
      assert.deepEqual(client.freeSessionsMeta(), []);
    } finally {
      harness.close();
    }
  });

  it('オフライン未送信キュー蓄積（セット＋フリー混在・永続復元・旧レコード互換）→ オンライン復帰同期 → 409 Conflict 2択解決を実 Worker と検証する', async () => {
    const harness = createWorkerHarness();
    let isOffline = false;
    let genSeq = 1;
    try {
      const { client } = await harness.registerAndLogin('u-queue', 'キュー太郎', {
        offline: () => isOffline,
        uuidGenerator: () => `mut-gen-${genSeq++}`,
      });

      // セット対局1件とフリー対局1件をオンラインで作成
      await client.createGuest({ guestPlayerId: 'g-1', playerName: 'B' });
      await client.createGuest({ guestPlayerId: 'g-2', playerName: 'C' });
      await client.createGuest({ guestPlayerId: 'g-3', playerName: 'D' });
      await client.createFreeRule({
        freeRuleId: 'fr-q-1',
        ruleName: 'キュー用フリー',
        tablePlayerCount: 4,
        pointRateAmount: 50,
        chipRateAmount: 100,
        gameFeeAmount: 400,
        topPrizeFeeAmount: 200,
      });
      const createdFree = await client.createFreeSession({
        mutationId: 'mut-q-fs-init',
        freeSessionId: 'fs-q-1',
        gameDate: '2026-08-10',
        freeRuleId: 'fr-q-1',
      });
      assert.equal(createdFree.freeSession.lockVersion, 1);

      const createdSet = await client.createSession({
        mutationId: 'mut-q-set-init',
        gameSessionId: 'set-q-1',
        gameDate: '2026-08-10',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: client.currentUser().userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
        ],
      });
      assert.equal(createdSet.session.lockVersion, 1);

      // 既存セット対局の旧形式レコード（targetType 省略）の後方互換読込を検証
      const queueStorage = new MemoryStorage();
      queueStorage.setItem(
        'janbo_auto_cloud_pending_mutations_v1',
        JSON.stringify([
          {
            mutationId: 'mut-legacy-set-1',
            sessionId: 'set-q-1',
            baseVersion: 1,
            commandType: 'UPDATE_RATES',
            payload: { pointRateAmount: 100, chipRateAmount: 200 },
            enqueuedAt: '2026-08-10T10:01:00.000Z',
          },
        ])
      );

      const queue = new PendingMutationQueue({ storage: queueStorage });
      assert.equal(queue.count(), 1);
      assert.equal(queue.peek().targetType, 'session');

      // 不正な targetType や対象不整合コマンドは明示拒否
      assert.throws(
        () =>
          queue.enqueue({
            targetType: 'invalid-target',
            mutationId: 'mut-bad-target',
            sessionId: 'fs-q-1',
            baseVersion: 1,
            commandType: 'UPDATE_CHIPS',
            payload: { chipDeltaCount: 1 },
          }),
        /targetType が未定義/
      );
      assert.throws(
        () =>
          queue.enqueue({
            targetType: 'free-session',
            mutationId: 'mut-bad-cmd-for-free',
            sessionId: 'fs-q-1',
            baseVersion: 1,
            commandType: 'ADD_HALF_GAME',
            payload: {},
          }),
        /commandType が未定義/
      );
      assert.throws(
        () =>
          queue.enqueue({
            targetType: 'session',
            mutationId: 'mut-bad-cmd-for-set',
            sessionId: 'set-q-1',
            baseVersion: 1,
            commandType: 'ADD_FREE_GAME',
            payload: {},
          }),
        /commandType が未定義/
      );
      assert.throws(
        () =>
          queue.enqueue({
            targetType: 'free-session',
            mutationId: 'mut-empty-fsid',
            sessionId: 'fs-q-1',
            freeSessionId: '   ',
            baseVersion: 1,
            commandType: 'UPDATE_CHIPS',
            payload: { chipDeltaCount: 1 },
          }),
        /freeSessionId は非空文字列/
      );
      assert.throws(
        () =>
          queue.enqueue({
            targetType: 'free-session',
            mutationId: 'mut-mismatch-fsid',
            sessionId: 'fs-q-1',
            freeSessionId: 'fs-other',
            baseVersion: 1,
            commandType: 'UPDATE_CHIPS',
            payload: { chipDeltaCount: 1 },
          }),
        /一致しません/
      );

      // オフライン中にフリー対局へ2操作をキューイング（baseVersion=1 のまま積込）
      isOffline = true;
      queue.enqueue({
        targetType: 'free-session',
        mutationId: 'mut-off-fs-1',
        freeSessionId: 'fs-q-1',
        baseVersion: 1,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-off-1', finishRankNo: 1, directPointTenth: 320 },
      });
      queue.enqueue({
        targetType: 'free-session',
        mutationId: 'mut-off-fs-2',
        sessionId: 'fs-q-1',
        baseVersion: 1,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: 4 },
      });
      assert.equal(queue.count(), 3);
      assert.equal(queue.countForFreeSession('fs-q-1'), 2);
      assert.equal(queue.countForSession('set-q-1', 'session'), 1);

      // 端末リロード相当の再生成でも FIFO 順序・targetType を復元する
      const reloadedQueue = new PendingMutationQueue({ storage: queueStorage });
      assert.deepEqual(
        reloadedQueue.list().map((m) => [m.targetType, m.mutationId]),
        [
          ['session', 'mut-legacy-set-1'],
          ['free-session', 'mut-off-fs-1'],
          ['free-session', 'mut-off-fs-2'],
        ]
      );

      // オフライン中に flush すると NETWORK_ERROR で deferred（破棄せず保持）
      const offlineRes = await reloadedQueue.flush(client);
      assert.equal(offlineRes.status, 'deferred');
      assert.equal(offlineRes.flushedCount, 0);
      assert.equal(reloadedQueue.count(), 3);
      assert.equal(reloadedQueue.lastError().code, 'NETWORK_ERROR');

      // オンライン復帰 → セット1件＋フリー2件（2件目の baseVersion が 1->2 自動繰り上げ）が全件順次確定
      isOffline = false;
      const appliedIds = [];
      const onlineRes = await reloadedQueue.flush(client, {
        onApplied: (_outcome, item) => appliedIds.push(item.mutationId),
      });
      assert.equal(onlineRes.status, 'completed');
      assert.equal(onlineRes.flushedCount, 3);
      assert.deepEqual(appliedIds, ['mut-legacy-set-1', 'mut-off-fs-1', 'mut-off-fs-2']);
      assert.equal(reloadedQueue.count(), 0);
      assert.equal(client.freeSessionMeta('fs-q-1').lockVersion, 3);

      // --- 409 Conflict 検知と2択解決（①自分の変更で上書き / ②最新を取り込む） ---
      // サーバー側で別端末が更新した想定（lockVersion: 3 -> 4）
      const remoteUpdate = await client.mutateFreeSession('fs-q-1', {
        mutationId: 'mut-other-device-v4',
        baseVersion: 3,
        commandType: 'UPDATE_MANUAL_TOTAL_FEE',
        payload: { manualTotalFeeAmount: 900 },
      });
      assert.equal(remoteUpdate.lockVersion, 4);

      // 旧 baseVersion=3 のフリー更新2件をキューへ積んで flush → 409 Conflict で自動停止
      reloadedQueue.enqueue({
        targetType: 'free-session',
        mutationId: 'mut-conflict-1',
        sessionId: 'fs-q-1',
        baseVersion: 3,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: -5 },
      });
      reloadedQueue.enqueue({
        targetType: 'free-session',
        mutationId: 'mut-conflict-2',
        sessionId: 'fs-q-1',
        baseVersion: 3,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 100, chipRateAmount: 300 },
      });

      const conflictRes = await reloadedQueue.flush(client);
      assert.equal(conflictRes.status, 'conflict');
      assert.equal(reloadedQueue.hasConflict(), true);
      assert.equal(reloadedQueue.conflict().targetType, 'free-session');
      assert.equal(reloadedQueue.conflict().serverVersion, 4);
      assert.equal(reloadedQueue.conflict().latestFreeSession.manualTotalFeeAmount, 900);
      assert.equal(reloadedQueue.conflict().latestSession.lockVersion, 4);

      // 解決①「自分の変更で上書き」→ baseVersion=4・新 mutationId で再送確定（v4 -> v5）し後続 mut-conflict-2 も baseVersion=5 へ繰り上げ
      const overwriteRes = await reloadedQueue.resolveConflictByOverwriting(client);
      assert.equal(overwriteRes.status, 'applied');
      assert.equal(overwriteRes.updatedMutation.baseVersion, 4);
      assert.equal(overwriteRes.outcome.lockVersion, 5);
      assert.equal(overwriteRes.outcome.freeSession.chipDeltaCount, -5);
      assert.equal(reloadedQueue.hasConflict(), false);
      assert.equal(reloadedQueue.count(), 1);
      assert.equal(reloadedQueue.peek().mutationId, 'mut-conflict-2');
      assert.equal(reloadedQueue.peek().baseVersion, 5);

      // もう一度サーバー側で別端末更新（v5 -> v6）を起こし、mut-conflict-2 を flush して再競合 → 解決②「最新を取り込む」
      await client.mutateFreeSession('fs-q-1', {
        mutationId: 'mut-other-device-v6',
        baseVersion: 5,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-remote-v6', finishRankNo: 2, directPointTenth: 150 },
      });
      const secondConflict = await reloadedQueue.flush(client);
      assert.equal(secondConflict.status, 'conflict');
      assert.equal(reloadedQueue.conflict().serverVersion, 6);

      const accepted = reloadedQueue.resolveConflictByAcceptingServer();
      assert.equal(accepted.targetType, 'free-session');
      assert.equal(accepted.freeSessionId, 'fs-q-1');
      assert.equal(accepted.discardedCount, 1);
      assert.equal(accepted.serverVersion, 6);
      assert.equal(accepted.latestFreeSession.games.length, 2);
      assert.equal(reloadedQueue.countForFreeSession('fs-q-1'), 0);

      // 取り込んだ最新スナップショットをローカルストアへ反映
      const localStore = new JanboStore({ storage: new MemoryStorage() });
      localStore.initializeEmpty({ confirmed: true });
      client.applyFreeSessionSnapshotToStore(localStore, accepted.latestFreeSession);
      assert.equal(localStore.freeSessions().getById('fs-q-1').gameCount(), 2);
      assert.equal(client.freeSessionMeta('fs-q-1').lockVersion, 6);

      // サーバー側で論理削除されたフリー対局に対する未送信キュー flush は 410 Gone 永久エラーで停止し、discardFreeSession で明示破棄できる
      await client.mutateFreeSession('fs-q-1', {
        mutationId: 'mut-remote-delete-fs',
        baseVersion: 6,
        commandType: 'DELETE_SESSION',
        payload: null,
      });
      reloadedQueue.enqueue({
        targetType: 'free-session',
        mutationId: 'mut-gone-fs',
        sessionId: 'fs-q-1',
        baseVersion: 6,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: 1 },
      });
      const goneRes = await reloadedQueue.flush(client);
      assert.equal(goneRes.status, 'error');
      assert.equal(reloadedQueue.hasPermanentError(), true);
      assert.equal(reloadedQueue.lastError().status, 410);
      assert.equal(reloadedQueue.lastError().targetType, 'free-session');
      assert.equal(reloadedQueue.discardFreeSession('fs-q-1'), 1);
      assert.equal(reloadedQueue.hasPermanentError(), false);
      assert.equal(reloadedQueue.count(), 0);
    } finally {
      harness.close();
    }
  });

  it('409 Conflict 応答にスナップショット未同梱時の自動 GET 補完および file: 環境のフリー API 完全遮断を検証する (RULE-CLD-001 / RULE-CLD-009)', async () => {
    // 1. file: 環境では全フリー API が外部 fetch を一切呼び出さず即エラー停止する
    let fileFetchCount = 0;
    const fileClient = new CloudSyncClient({
      location: { protocol: 'file:', origin: 'null' },
      fetch: async () => {
        fileFetchCount += 1;
        throw new Error('should never be called');
      },
    });
    assert.equal(fileClient.isFileProtocol(), true);
    assert.equal(fileClient.isCloudAvailable(), false);

    const freeCalls = [
      () => fileClient.listFreeRules(),
      () =>
        fileClient.createFreeRule({
          ruleName: 'テスト',
          tablePlayerCount: 4,
          pointRateAmount: 50,
          chipRateAmount: 100,
          gameFeeAmount: 400,
          topPrizeFeeAmount: 200,
        }),
      () =>
        fileClient.updateFreeRule('fr-1', {
          baseVersion: 1,
          ruleName: 'テスト',
          tablePlayerCount: 4,
          pointRateAmount: 50,
          chipRateAmount: 100,
          gameFeeAmount: 400,
          topPrizeFeeAmount: 200,
        }),
      () => fileClient.deleteFreeRule('fr-1', 1),
      () => fileClient.listFreeSessions(),
      () => fileClient.getFreeSession('fs-1'),
      () =>
        fileClient.createFreeSession({
          gameDate: '2026-08-10',
          freeRuleId: 'fr-1',
        }),
      () =>
        fileClient.mutateFreeSession('fs-1', {
          baseVersion: 1,
          commandType: 'UPDATE_CHIPS',
          payload: { chipDeltaCount: 1 },
        }),
    ];
    for (const invoke of freeCalls) {
      await assert.rejects(invoke, /file: 環境ではオフライン専用モード/);
    }
    assert.equal(fileFetchCount, 0);

    // 2. 別端末相当（lockVersion=1 保持）で 409 Conflict を受けた際、#freeSessionsMeta は v1 のまま自動上書きせず、
    //    応答未同梱フォールバック GET では取得した最新 snapshotCopy.lockVersion を currentVersion へ一致させ、
    //    フォールバック GET が 410 Gone を返した場合は #freeSessionsMeta から除去する
    const harness = createWorkerHarness();
    let stripConflictSnapshotForMutationId = null;
    let getFallbackCount = 0;
    try {
      const { client: clientA } = await harness.registerAndLogin('u-fallback', 'フォールバック太郎');
      // 同一ユーザーで別端末（clientB）としてログイン
      const clientB = harness.createClient({
        onFetch: async (url, init) => {
          const path = new URL(url).pathname;
          if (
            stripConflictSnapshotForMutationId !== null &&
            init.method === 'POST' &&
            path === '/api/v1/free-sessions/fs-fb-1/mutations'
          ) {
            const parsedBody = JSON.parse(init.body);
            if (parsedBody.mutationId === stripConflictSnapshotForMutationId) {
              stripConflictSnapshotForMutationId = null;
              return new Response(
                JSON.stringify({
                  error: {
                    code: 'VERSION_CONFLICT',
                    message: 'バージョン競合（詳細スナップショット省略応答模擬）',
                    details: { currentVersion: 2 },
                  },
                }),
                { status: 409, headers: { 'Content-Type': 'application/json' } }
              );
            }
          }
          if (init.method === 'GET' && path === '/api/v1/free-sessions/fs-fb-1') {
            getFallbackCount += 1;
          }
          return null;
        },
      });
      await clientB.authenticateWithApple({
        idToken: 'apple-free-sync-u-fallback',
        authorizationCode: 'code:sub-free-sync-u-fallback',
        displayName: 'フォールバック太郎',
      });

      await clientA.createFreeRule({
        freeRuleId: 'fr-fb',
        ruleName: 'フォールバックフリー',
        tablePlayerCount: 4,
        pointRateAmount: 50,
        chipRateAmount: 100,
        gameFeeAmount: 400,
        topPrizeFeeAmount: 200,
      });
      await clientA.createFreeSession({
        mutationId: 'mut-fb-create',
        freeSessionId: 'fs-fb-1',
        gameDate: '2026-08-10',
        freeRuleId: 'fr-fb',
      });

      // 端末Bは lockVersion=1 の時点で同期済み
      await clientB.getFreeSession('fs-fb-1');
      assert.equal(clientB.freeSessionMeta('fs-fb-1').lockVersion, 1);
      getFallbackCount = 0;

      // 端末Aがサーバーを v1 -> v2 -> v3 まで進める
      await clientA.mutateFreeSession('fs-fb-1', {
        mutationId: 'mut-fb-v2',
        baseVersion: 1,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: 5 },
      });
      await clientA.mutateFreeSession('fs-fb-1', {
        mutationId: 'mut-fb-v3',
        baseVersion: 2,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: 7 },
      });

      // 端末Bが baseVersion=1 で通常 409 を受ける: 最新 v3 を返却しつつ #freeSessionsMeta は v1 のまま維持
      await assert.rejects(
        () =>
          clientB.mutateFreeSession('fs-fb-1', {
            mutationId: 'mut-stale-normal-409',
            baseVersion: 1,
            commandType: 'UPDATE_CHIPS',
            payload: { chipDeltaCount: 1 },
          }),
        (err) => {
          assert.equal(err.status, 409);
          assert.equal(err.code, 'VERSION_CONFLICT');
          assert.equal(err.details.currentVersion, 3);
          assert.equal(err.details.freeSession.lockVersion, 3);
          assert.equal(err.details.freeSession.chipDeltaCount, 7);
          return true;
        }
      );
      assert.equal(clientB.freeSessionMeta('fs-fb-1').lockVersion, 1);
      assert.equal(getFallbackCount, 0);

      // 409 応答にスナップショット未同梱（かつ旧 currentVersion: 2）の場合、フォールバック GET で最新 v3 を取得し
      // err.details.currentVersion も取得した snapshotCopy.lockVersion (3) へ一致させ、#freeSessionsMeta は v1 のまま維持する
      stripConflictSnapshotForMutationId = 'mut-stale-fb';
      await assert.rejects(
        () =>
          clientB.mutateFreeSession('fs-fb-1', {
            mutationId: 'mut-stale-fb',
            baseVersion: 1,
            commandType: 'UPDATE_CHIPS',
            payload: { chipDeltaCount: 1 },
          }),
        (err) => {
          assert.equal(err.status, 409);
          assert.equal(err.code, 'VERSION_CONFLICT');
          assert.equal(err.details.currentVersion, 3);
          assert.equal(err.details.freeSession.chipDeltaCount, 7);
          assert.equal(err.details.latestSnapshot.lockVersion, 3);
          return true;
        }
      );
      assert.equal(getFallbackCount, 1);
      assert.equal(clientB.freeSessionMeta('fs-fb-1').lockVersion, 1);

      // 端末Aが論理削除した後、フォールバック GET が 410 Gone を返した場合は #freeSessionsMeta から除去して 410 を送出する
      await clientA.mutateFreeSession('fs-fb-1', {
        mutationId: 'mut-fb-del-v4',
        baseVersion: 3,
        commandType: 'DELETE_SESSION',
        payload: null,
      });
      stripConflictSnapshotForMutationId = 'mut-stale-fb-410';
      await assert.rejects(
        () =>
          clientB.mutateFreeSession('fs-fb-1', {
            mutationId: 'mut-stale-fb-410',
            baseVersion: 1,
            commandType: 'UPDATE_CHIPS',
            payload: { chipDeltaCount: 2 },
          }),
        (err) => err.status === 410 && err.code === 'FREE_SESSION_DELETED'
      );
      assert.equal(getFallbackCount, 2);
      assert.equal(clientB.freeSessionMeta('fs-fb-1'), null);
    } finally {
      harness.close();
    }
  });
});
