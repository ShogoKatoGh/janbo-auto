import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { FreeRuleRepository } from '../../src/repositories/FreeRuleRepository.js';
import { WorkerRouter } from '../../src/router/WorkerRouter.js';
import { InMemoryIdempotencyStore } from '../../src/security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import type { FreeRuleItem } from '../../src/values/FreeRuleSpec.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { RecordingEmailSender } from '../fakes/RecordingEmailSender.js';
import { StubAppleIdentityClient } from '../fakes/StubAppleIdentityClient.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';
import { SqliteDurableObjectNamespace } from '../harness/SqliteDurableObjectNamespace.js';

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

describe('フリー計算ルール台帳 CRUD API（/api/v1/free-rules）実 SQLite 結合テスト', () => {
  let db: SqliteD1Database;
  let gateway: D1DatabaseGateway;
  let clock: FixedClock;
  let emailSender: RecordingEmailSender;
  let appleClient: StubAppleIdentityClient;
  let rateLimiter: InMemoryRateLimiter;
  let idempotencyStore: InMemoryIdempotencyStore;
  let roomNamespace: SqliteDurableObjectNamespace;
  let env: WorkerEnv;
  let router: WorkerRouter;

  const callApi = async (
    method: string,
    path: string,
    body?: unknown,
    bearerToken?: string,
  ): Promise<Response> => {
    const headers: Record<string, string> = {
      'CF-Connecting-IP': '203.0.113.45',
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (bearerToken !== undefined) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
    return router.handle(
      new Request(`https://jantaku.app${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  };

  const registerUser = async (
    suffix: string,
    displayName: string,
  ): Promise<{ accessToken: string; userId: string }> => {
    const idToken = `apple-frule-${suffix}`;
    const subjectId = `sub-frule-${suffix}`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email: `frule-${suffix}@example.com`,
      isPrivateEmail: false,
      refreshToken: `rt-frule-${suffix}`,
    });
    const res = await callApi('POST', '/api/v1/auth/apple', {
      idToken,
      authorizationCode: `code:${subjectId}`,
      deviceName: 'iOS App',
      displayName,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accessToken: string; user: { userId: string } };
    return { accessToken: body.accessToken, userId: body.user.userId };
  };

  const createFreeRuleInput = (overrides: Record<string, unknown> = {}) => ({
    ruleName: 'フリー4人 (点5)',
    tablePlayerCount: 4,
    isPreset: false,
    pointRateAmount: 50,
    chipRateAmount: 100,
    gameFeeAmount: 400,
    topPrizeFeeAmount: 200,
    ...overrides,
  });

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applyMigrationsDirectory();
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-06T10:00:00.000Z');
    emailSender = new RecordingEmailSender();
    appleClient = new StubAppleIdentityClient();
    rateLimiter = new InMemoryRateLimiter();
    idempotencyStore = new InMemoryIdempotencyStore();
    roomNamespace = new SqliteDurableObjectNamespace(() => env, clock);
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
    router = new WorkerRouter(new WorkerConfig(env), {
      emailSender,
      appleIdentityClient: appleClient,
      rateLimiter,
      idempotencyStore,
      clock,
    });
  });

  afterEach(() => {
    roomNamespace.close();
    db.close();
  });

  it('認証必須(401)・メソッド/パス検査(405/404/400)・先頭配置・楽観ロック(409)・所有者分離・bootstrap整合を検証する', async () => {
    // 1. 未認証は全エンドポイント 401
    expect((await callApi('GET', '/api/v1/free-rules')).status).toBe(401);
    expect((await callApi('POST', '/api/v1/free-rules', createFreeRuleInput())).status).toBe(401);
    expect(
      (await callApi('PATCH', '/api/v1/free-rules/fr-1', createFreeRuleInput({ baseVersion: 1 }))).status,
    ).toBe(401);
    expect((await callApi('DELETE', '/api/v1/free-rules/fr-1')).status).toBe(401);

    const userA = await registerUser('a', '所有者A');
    const userB = await registerUser('b', '所有者B');

    // 2. 不正メソッド・不正パス・不正 JSON
    const m405Col = await callApi('DELETE', '/api/v1/free-rules', undefined, userA.accessToken);
    expect(m405Col.status).toBe(405);
    expect(m405Col.headers.get('Allow')).toBe('GET, POST, OPTIONS');

    const m405Item = await callApi('GET', '/api/v1/free-rules/fr-1', undefined, userA.accessToken);
    expect(m405Item.status).toBe(405);
    expect(m405Item.headers.get('Allow')).toBe('PATCH, DELETE, OPTIONS');

    expect((await callApi('PATCH', '/api/v1/free-rules/', createFreeRuleInput({ baseVersion: 1 }), userA.accessToken)).status).toBe(404);
    expect((await callApi('PATCH', '/api/v1/free-rules/fr-1/extra', createFreeRuleInput({ baseVersion: 1 }), userA.accessToken)).status).toBe(404);
    expect((await callApi('DELETE', '/api/v1/free-rules/%E0%A4%A', undefined, userA.accessToken)).status).toBe(400);
    expect(
      (
        await router.handle(
          new Request('https://jantaku.app/api/v1/free-rules', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${userA.accessToken}`,
              'Content-Type': 'application/json',
            },
            body: '{broken',
          }),
        )
      ).status,
    ).toBe(400);

    // 3. 入力バリデーション（400）
    for (const badPayload of [
      createFreeRuleInput({ ruleName: '   ' }),
      createFreeRuleInput({ tablePlayerCount: 2 }),
      createFreeRuleInput({ tablePlayerCount: 5 }),
      createFreeRuleInput({ tablePlayerCount: 3.5 }),
      createFreeRuleInput({ pointRateAmount: -1 }),
      createFreeRuleInput({ chipRateAmount: -10 }),
      createFreeRuleInput({ gameFeeAmount: -1 }),
      createFreeRuleInput({ topPrizeFeeAmount: -1 }),
      createFreeRuleInput({ gameFeeAmount: 400.5 }),
      createFreeRuleInput({ isPreset: 'yes' }),
    ]) {
      expect((await callApi('POST', '/api/v1/free-rules', badPayload, userA.accessToken)).status).toBe(
        400,
      );
    }

    // 4. 新規登録（先頭配置 DISPLAY_ORDER = 0、既存は +1 シフト）
    const r1Res = await callApi(
      'POST',
      '/api/v1/free-rules',
      createFreeRuleInput({
        freeRuleId: 'fr-1',
        ruleName: '  フリー4人 (点5)  ',
        isPreset: true,
      }),
      userA.accessToken,
    );
    expect(r1Res.status).toBe(201);
    const r1 = ((await r1Res.json()) as { freeRule: FreeRuleItem }).freeRule;
    expect(r1).toEqual({
      freeRuleId: 'fr-1',
      ruleName: 'フリー4人 (点5)',
      tablePlayerCount: 4,
      isPreset: true,
      pointRateAmount: 50,
      chipRateAmount: 100,
      gameFeeAmount: 400,
      topPrizeFeeAmount: 200,
      displayOrder: 0,
      lockVersion: 1,
    });

    // 2件目（3人フリー・UUID 自動採番・isPreset 省略時 false・0P 単価境界値）
    const r2Res = await callApi(
      'POST',
      '/api/v1/free-rules',
      createFreeRuleInput({
        ruleName: 'ノーレート三麻',
        tablePlayerCount: 3,
        isPreset: undefined,
        pointRateAmount: 0,
        chipRateAmount: 0,
        gameFeeAmount: 0,
        topPrizeFeeAmount: 0,
      }),
      userA.accessToken,
    );
    expect(r2Res.status).toBe(201);
    const r2 = ((await r2Res.json()) as { freeRule: FreeRuleItem }).freeRule;
    expect(r2.freeRuleId.length).toBeGreaterThan(0);
    expect(r2.tablePlayerCount).toBe(3);
    expect(r2.isPreset).toBe(false);
    expect(r2.displayOrder).toBe(0);

    // 3件目（指定 ID）
    const r3Res = await callApi(
      'POST',
      '/api/v1/free-rules',
      createFreeRuleInput({
        freeRuleId: 'fr-3',
        ruleName: 'フリー4人 (点ピン)',
        pointRateAmount: 100,
        chipRateAmount: 500,
        gameFeeAmount: 600,
        topPrizeFeeAmount: 200,
      }),
      userA.accessToken,
    );
    expect(r3Res.status).toBe(201);

    // 同一 ID 重複登録は 409 FREE_RULE_ID_ALREADY_EXISTS かつ DISPLAY_ORDER ロールバック
    const dupRes = await callApi(
      'POST',
      '/api/v1/free-rules',
      createFreeRuleInput({ freeRuleId: 'fr-1', ruleName: '重複' }),
      userA.accessToken,
    );
    expect(dupRes.status).toBe(409);
    expect(((await dupRes.json()) as { error: { code: string } }).error.code).toBe(
      'FREE_RULE_ID_ALREADY_EXISTS',
    );

    // 別ユーザー B は同一 ID を登録可能（所有者分離）
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-rules',
          createFreeRuleInput({ freeRuleId: 'fr-1', ruleName: 'Bのルール1' }),
          userB.accessToken,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-rules',
          createFreeRuleInput({ freeRuleId: 'fr-b-only', ruleName: 'B専用ルール' }),
          userB.accessToken,
        )
      ).status,
    ).toBe(201);

    // 5. GET 一覧は DISPLAY_ORDER ASC（先頭から fr-3, r2, fr-1）かつ bootstrap.freeRules と完全一致
    const listRes = await callApi('GET', '/api/v1/free-rules', undefined, userA.accessToken);
    expect(listRes.status).toBe(200);
    const listA = (await listRes.json()) as { freeRules: FreeRuleItem[] };
    expect(listA.freeRules.map((r) => [r.freeRuleId, r.displayOrder])).toEqual([
      ['fr-3', 0],
      [r2.freeRuleId, 1],
      ['fr-1', 2],
    ]);
    const bootA = (await (
      await callApi('GET', '/api/v1/sync/bootstrap', undefined, userA.accessToken)
    ).json()) as { freeRules: FreeRuleItem[] };
    expect(bootA.freeRules).toEqual(listA.freeRules);

    // 6. PATCH 更新（baseVersion 必須、isPreset 維持、楽観ロック 409、他者所有 404）
    expect(
      (
        await callApi(
          'PATCH',
          '/api/v1/free-rules/fr-1',
          createFreeRuleInput({ ruleName: 'バージョンなし' }),
          userA.accessToken,
        )
      ).status,
    ).toBe(400);

    const patchOk = await callApi(
      'PATCH',
      '/api/v1/free-rules/fr-1',
      createFreeRuleInput({
        baseVersion: 1,
        ruleName: 'フリー4人 (点5改)',
        tablePlayerCount: 3,
        isPreset: undefined,
        pointRateAmount: 60,
        chipRateAmount: 150,
        gameFeeAmount: 450,
        topPrizeFeeAmount: 300,
      }),
      userA.accessToken,
    );
    expect(patchOk.status).toBe(200);
    const patched = ((await patchOk.json()) as { freeRule: FreeRuleItem }).freeRule;
    expect(patched).toEqual({
      freeRuleId: 'fr-1',
      ruleName: 'フリー4人 (点5改)',
      tablePlayerCount: 3,
      isPreset: true,
      pointRateAmount: 60,
      chipRateAmount: 150,
      gameFeeAmount: 450,
      topPrizeFeeAmount: 300,
      displayOrder: 2,
      lockVersion: 2,
    });

    // 古い baseVersion=1 で PATCH -> 409 VERSION_CONFLICT
    const patchConflict = await callApi(
      'PATCH',
      '/api/v1/free-rules/fr-1',
      createFreeRuleInput({ baseVersion: 1, ruleName: '競合更新' }),
      userA.accessToken,
    );
    expect(patchConflict.status).toBe(409);
    const conflictBody = (await patchConflict.json()) as {
      error: { code: string; details: { currentVersion: number; freeRule: FreeRuleItem } };
    };
    expect(conflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(conflictBody.error.details.currentVersion).toBe(2);
    expect(conflictBody.error.details.freeRule).toEqual(patched);

    // 他者所有 ID への PATCH / DELETE は 404 かつ他者データ無傷
    expect(
      (
        await callApi(
          'PATCH',
          '/api/v1/free-rules/fr-b-only',
          createFreeRuleInput({ baseVersion: 1, ruleName: '乗っ取り' }),
          userA.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (await callApi('DELETE', '/api/v1/free-rules/fr-b-only', undefined, userA.accessToken)).status,
    ).toBe(404);
    const listB = (await (
      await callApi('GET', '/api/v1/free-rules', undefined, userB.accessToken)
    ).json()) as { freeRules: FreeRuleItem[] };
    expect(listB.freeRules.find((r) => r.freeRuleId === 'fr-b-only')?.ruleName).toBe('B専用ルール');

    // 退会済みユーザーは 401
    expect((await callApi('DELETE', '/api/v1/account', undefined, userB.accessToken)).status).toBe(200);
    expect((await callApi('GET', '/api/v1/free-rules', undefined, userB.accessToken)).status).toBe(401);
  });

  it('DELETE /api/v1/free-rules/:id は baseVersion 競合 409・ACTIVE フリー対局参照中 409・DELETED 参照のみ削除可・最後の1件保護 409（RULE-FREE-002）を厳格制御する', async () => {
    const userA = await registerUser('del-a', '削除検証A');
    const nowIso = clock.now().toIsoString();

    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-rules',
          createFreeRuleInput({ freeRuleId: 'fr-active-ref', ruleName: '有効参照ルール' }),
          userA.accessToken,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-rules',
          createFreeRuleInput({ freeRuleId: 'fr-deleted-ref', ruleName: '削除済参照ルール' }),
          userA.accessToken,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-rules',
          createFreeRuleInput({ freeRuleId: 'fr-last', ruleName: '残存ルール', tablePlayerCount: 3 }),
          userA.accessToken,
        )
      ).status,
    ).toBe(201);

    // fr-active-ref を ACTIVE フリー対局から参照、fr-deleted-ref を DELETED フリー対局からのみ参照
    await gateway.executeBatch([
      {
        sql: `INSERT INTO T_FREE_SESSION (
                FREE_SESSION_ID, OWNER_USER_ID, GAME_DATE, FREE_RULE_ID,
                APPLIED_RULE_NAME, APPLIED_TABLE_PLAYER_COUNT,
                POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT,
                CHIP_DELTA_COUNT, MANUAL_TOTAL_FEE_AMOUNT, MEMO_TEXT,
                SESSION_STATUS, DELETED_DATETIME, LOCK_VERSION,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES ('fs-active', ?, '2026-04-06', 'fr-active-ref', '有効参照ルール', 4, 50, 100, 400, 200, 0, NULL, '', 'ACTIVE', NULL, 1, ?, ?)`,
        bindings: [userA.userId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FREE_SESSION (
                FREE_SESSION_ID, OWNER_USER_ID, GAME_DATE, FREE_RULE_ID,
                APPLIED_RULE_NAME, APPLIED_TABLE_PLAYER_COUNT,
                POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT,
                CHIP_DELTA_COUNT, MANUAL_TOTAL_FEE_AMOUNT, MEMO_TEXT,
                SESSION_STATUS, DELETED_DATETIME, LOCK_VERSION,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES ('fs-deleted', ?, '2026-04-05', 'fr-deleted-ref', '削除済参照ルール', 4, 50, 100, 400, 200, 0, NULL, '', 'DELETED', ?, 2, ?, ?)`,
        bindings: [userA.userId, nowIso, nowIso, nowIso],
      },
    ]);

    // 1. baseVersion 不一致 -> 409 VERSION_CONFLICT
    const delConflict = await callApi(
      'DELETE',
      '/api/v1/free-rules/fr-deleted-ref',
      { baseVersion: 99 },
      userA.accessToken,
    );
    expect(delConflict.status).toBe(409);
    expect(((await delConflict.json()) as { error: { code: string } }).error.code).toBe(
      'VERSION_CONFLICT',
    );

    // 2. ACTIVE な T_FREE_SESSION から参照中 -> 409 FREE_RULE_IN_USE
    const delInUse = await callApi(
      'DELETE',
      '/api/v1/free-rules/fr-active-ref',
      { baseVersion: 1 },
      userA.accessToken,
    );
    expect(delInUse.status).toBe(409);
    expect(((await delInUse.json()) as { error: { code: string } }).error.code).toBe(
      'FREE_RULE_IN_USE',
    );

    // 3. DELETED な T_FREE_SESSION からのみ参照されている場合は 200 削除成功
    const delDeletedRefOk = await callApi(
      'DELETE',
      '/api/v1/free-rules/fr-deleted-ref',
      { baseVersion: 1 },
      userA.accessToken,
    );
    expect(delDeletedRefOk.status).toBe(200);
    expect(await delDeletedRefOk.json()).toEqual({
      deleted: true,
      freeRuleId: 'fr-deleted-ref',
    });

    // 4. fr-last（未参照）を削除して残り1件（fr-active-ref のみ）にする -> 200 成功
    const delSecondLast = await callApi(
      'DELETE',
      '/api/v1/free-rules/fr-last',
      undefined,
      userA.accessToken,
    );
    expect(delSecondLast.status).toBe(200);

    // 5. 最後の1件は ACTIVE 参照を解除しても 409 LAST_FREE_RULE_CANNOT_BE_DELETED（RULE-FREE-002）
    await gateway.execute(
      `UPDATE T_FREE_SESSION SET SESSION_STATUS = 'DELETED', DELETED_DATETIME = ? WHERE FREE_SESSION_ID = 'fs-active'`,
      [nowIso],
    );
    const delLast = await callApi(
      'DELETE',
      '/api/v1/free-rules/fr-active-ref',
      { baseVersion: 1 },
      userA.accessToken,
    );
    expect(delLast.status).toBe(409);
    expect(((await delLast.json()) as { error: { code: string } }).error.code).toBe(
      'LAST_FREE_RULE_CANNOT_BE_DELETED',
    );

    // 6. deleteWithGuard 単一SQL原子ガードも最後の1件・バージョン不一致で false を返す
    const repo = new FreeRuleRepository(gateway);
    expect(await repo.deleteWithGuard(userA.userId, 'fr-active-ref', 1)).toBe(false);
    expect(await repo.deleteWithGuard(userA.userId, 'fr-active-ref', 99)).toBe(false);
  });
});
