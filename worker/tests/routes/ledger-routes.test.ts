import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { ScoringRuleRepository } from '../../src/repositories/ScoringRuleRepository.js';
import { WorkerRouter } from '../../src/router/WorkerRouter.js';
import { InMemoryIdempotencyStore } from '../../src/security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import type { GuestPlayerItem } from '../../src/values/GuestPlayerRecord.js';
import { type ScoringRuleItem, ScoringRuleSpec } from '../../src/values/ScoringRuleSpec.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { RecordingEmailSender } from '../fakes/RecordingEmailSender.js';
import { StubAppleIdentityClient } from '../fakes/StubAppleIdentityClient.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';
import { SqliteDurableObjectNamespace } from '../harness/SqliteDurableObjectNamespace.js';

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(
  resolve(CURRENT_DIR, '../../migrations/0001_initial.sql'),
  'utf-8',
);

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

describe('ゲスト台帳・計算ルール台帳 CRUD API 実 SQLite 結合テスト', () => {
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
      'CF-Connecting-IP': '203.0.113.40',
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

  const registerAppleUser = async (
    suffix: string,
    displayName: string,
  ): Promise<{ accessToken: string; userId: string }> => {
    const idToken = `apple-ledger-${suffix}`;
    const subjectId = `sub-ledger-${suffix}`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email: `ledger-${suffix}@example.com`,
      isPrivateEmail: false,
      refreshToken: `rt-ledger-${suffix}`,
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

  const createRuleInput = (overrides: Record<string, unknown> = {}) => ({
    name: '定番ワンスリー (10-30)',
    gameFormatType: 'FOUR_PLAYER',
    isPreset: false,
    startPoints: 25000,
    returnPoints: 30000,
    uma: [30, 10, -10, -30],
    roundingUnit: 1000,
    roundingMethod: 'goshya',
    tieRule: 'split',
    tobiEnabled: true,
    tobiBonus: 10,
    hakoshita: true,
    yakitoriEnabled: false,
    yakitoriPenalty: 0,
    yakitoriMode: 'top',
    ...overrides,
  });

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applySql(MIGRATION_SQL);
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-02T10:00:00.000Z');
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

  it('ゲスト台帳 CRUD は認証必須・所有者分離・DisplayName検証・重複409・楽観ロック競合409・参照中削除409を厳格制御し bootstrap 項目名と完全統一される', async () => {
    // 1. 未認証は全エンドポイント 401
    expect((await callApi('GET', '/api/v1/guests')).status).toBe(401);
    expect((await callApi('POST', '/api/v1/guests', { playerName: '花子' })).status).toBe(401);
    expect(
      (await callApi('PATCH', '/api/v1/guests/g-1', { playerName: '花子改', baseVersion: 1 }))
        .status,
    ).toBe(401);
    expect((await callApi('DELETE', '/api/v1/guests/g-1')).status).toBe(401);

    const userA = await registerAppleUser('guest-a', '所有者A');
    const userB = await registerAppleUser('guest-b', '所有者B');

    // 2. 不正メソッド・不正パス・不正 JSON の拒否
    const method405Collection = await callApi('DELETE', '/api/v1/guests', undefined, userA.accessToken);
    expect(method405Collection.status).toBe(405);
    expect(method405Collection.headers.get('Allow')).toBe('GET, POST, OPTIONS');
    const method405Item = await callApi('GET', '/api/v1/guests/g-1', undefined, userA.accessToken);
    expect(method405Item.status).toBe(405);
    expect(method405Item.headers.get('Allow')).toBe('PATCH, DELETE, OPTIONS');
    expect((await callApi('PATCH', '/api/v1/guests/', { playerName: 'X', baseVersion: 1 }, userA.accessToken)).status).toBe(404);
    expect((await callApi('PATCH', '/api/v1/guests/g-1/extra', { playerName: 'X', baseVersion: 1 }, userA.accessToken)).status).toBe(404);
    expect((await callApi('DELETE', '/api/v1/guests/%E0%A4%A', undefined, userA.accessToken)).status).toBe(400);
    expect((await callApi('DELETE', '/api/v1/guests/%20%20', undefined, userA.accessToken)).status).toBe(400);
    const badJsonRes = await router.handle(
      new Request('https://jantaku.app/api/v1/guests', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userA.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '{invalid',
      }),
    );
    expect(badJsonRes.status).toBe(400);

    // 3. DisplayName 検証（空・17文字・制御文字は 400）
    expect((await callApi('POST', '/api/v1/guests', { playerName: '   ' }, userA.accessToken)).status).toBe(400);
    expect(
      (await callApi('POST', '/api/v1/guests', { playerName: '12345678901234567' }, userA.accessToken))
        .status,
    ).toBe(400);
    expect(
      (await callApi('POST', '/api/v1/guests', { playerName: '花子\u0007' }, userA.accessToken))
        .status,
    ).toBe(400);

    // 4. POST 新規登録（指定 ID と UUID 自動採番、前後空白除去）
    const create1 = await callApi(
      'POST',
      '/api/v1/guests',
      { guestPlayerId: 'g-hanako', playerName: '  ゲスト花子  ' },
      userA.accessToken,
    );
    expect(create1.status).toBe(201);
    const created1 = (await create1.json()) as { guest: GuestPlayerItem };
    expect(created1.guest).toEqual({
      guestPlayerId: 'g-hanako',
      playerName: 'ゲスト花子',
      linkedUserId: null,
      linkedDatetime: null,
      lockVersion: 1,
    });

    clock.advanceSeconds(5);
    const create2 = await callApi(
      'POST',
      '/api/v1/guests',
      { playerName: 'ゲスト次郎' },
      userA.accessToken,
    );
    expect(create2.status).toBe(201);
    const created2 = (await create2.json()) as { guest: GuestPlayerItem };
    expect(created2.guest.guestPlayerId.length).toBeGreaterThan(0);
    expect(created2.guest.playerName).toBe('ゲスト次郎');
    expect(created2.guest.lockVersion).toBe(1);

    // 同一所有者内の名前重複・ID 重複は 409
    const dupName = await callApi(
      'POST',
      '/api/v1/guests',
      { guestPlayerId: 'g-another', playerName: 'ゲスト花子' },
      userA.accessToken,
    );
    expect(dupName.status).toBe(409);
    expect(((await dupName.json()) as { error: { code: string } }).error.code).toBe(
      'GUEST_NAME_ALREADY_EXISTS',
    );
    const dupId = await callApi(
      'POST',
      '/api/v1/guests',
      { guestPlayerId: 'g-hanako', playerName: 'ゲスト三郎' },
      userA.accessToken,
    );
    expect(dupId.status).toBe(409);
    expect(((await dupId.json()) as { error: { code: string } }).error.code).toBe(
      'GUEST_ID_ALREADY_EXISTS',
    );

    // 別ユーザー B は同一 ID・同一名でも登録可能（所有者分離）
    const createB = await callApi(
      'POST',
      '/api/v1/guests',
      { guestPlayerId: 'g-hanako', playerName: 'ゲスト花子' },
      userB.accessToken,
    );
    expect(createB.status).toBe(201);
    const createBOnly = await callApi(
      'POST',
      '/api/v1/guests',
      { guestPlayerId: 'g-b-secret', playerName: 'B専用ゲスト' },
      userB.accessToken,
    );
    expect(createBOnly.status).toBe(201);

    // 5. GET 一覧は本人所有のみ返却し、GET /api/v1/sync/bootstrap の guests と完全一致する
    const listA = (await (
      await callApi('GET', '/api/v1/guests', undefined, userA.accessToken)
    ).json()) as { guests: GuestPlayerItem[] };
    const bootA = (await (
      await callApi('GET', '/api/v1/sync/bootstrap', undefined, userA.accessToken)
    ).json()) as { guests: GuestPlayerItem[] };
    expect(listA.guests).toEqual(bootA.guests);
    expect(listA.guests.map((g) => g.guestPlayerId)).toEqual([
      'g-hanako',
      created2.guest.guestPlayerId,
    ]);

    // 6. PATCH 更新（正常・baseVersion 必須・バージョン競合 409・名前重複 409・不在/他者所有 404）
    expect(
      (await callApi('PATCH', '/api/v1/guests/g-hanako', { playerName: '花子改' }, userA.accessToken))
        .status,
    ).toBe(400);
    const patchOk = await callApi(
      'PATCH',
      '/api/v1/guests/g-hanako',
      { playerName: '花子改', baseVersion: 1 },
      userA.accessToken,
    );
    expect(patchOk.status).toBe(200);
    const patched = (await patchOk.json()) as { guest: GuestPlayerItem };
    expect(patched.guest).toEqual({
      guestPlayerId: 'g-hanako',
      playerName: '花子改',
      linkedUserId: null,
      linkedDatetime: null,
      lockVersion: 2,
    });

    // 古い baseVersion=1 で PATCH → 409 VERSION_CONFLICT（最新ゲスト同梱）
    const patchConflict = await callApi(
      'PATCH',
      '/api/v1/guests/g-hanako',
      { playerName: '花子競合', baseVersion: 1 },
      userA.accessToken,
    );
    expect(patchConflict.status).toBe(409);
    const patchConflictBody = (await patchConflict.json()) as {
      error: { code: string; details: { currentVersion: number; guest: GuestPlayerItem } };
    };
    expect(patchConflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(patchConflictBody.error.details.currentVersion).toBe(2);
    expect(patchConflictBody.error.details.guest).toEqual(patched.guest);

    // 同一所有者の別ゲスト名と重複する PATCH → 409 GUEST_NAME_ALREADY_EXISTS
    const patchDupName = await callApi(
      'PATCH',
      '/api/v1/guests/g-hanako',
      { playerName: 'ゲスト次郎', baseVersion: 2 },
      userA.accessToken,
    );
    expect(patchDupName.status).toBe(409);
    expect(((await patchDupName.json()) as { error: { code: string } }).error.code).toBe(
      'GUEST_NAME_ALREADY_EXISTS',
    );

    // 他者所有 ID・存在しない ID への PATCH / DELETE は 404 かつ他者データ無傷
    expect(
      (
        await callApi(
          'PATCH',
          '/api/v1/guests/g-b-secret',
          { playerName: '乗っ取り', baseVersion: 1 },
          userA.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (await callApi('DELETE', '/api/v1/guests/g-b-secret', { baseVersion: 1 }, userA.accessToken))
        .status,
    ).toBe(404);
    const bCheck = (await (
      await callApi('GET', '/api/v1/guests', undefined, userB.accessToken)
    ).json()) as { guests: GuestPlayerItem[] };
    expect(bCheck.guests.find((g) => g.guestPlayerId === 'g-b-secret')?.playerName).toBe(
      'B専用ゲスト',
    );

    // 7. DELETE 検証（baseVersion 不一致 409、T_GAME_PARTICIPANT 参照中 409、T_GUEST_CLAIM_REQUEST 参照中 409、未参照削除 200）
    const delConflict = await callApi(
      'DELETE',
      '/api/v1/guests/g-hanako',
      { baseVersion: 1 },
      userA.accessToken,
    );
    expect(delConflict.status).toBe(409);
    const delConflictBody = (await delConflict.json()) as {
      error: { code: string; details: { currentVersion: number; guest: GuestPlayerItem } };
    };
    expect(delConflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(delConflictBody.error.details.currentVersion).toBe(2);
    expect(delConflictBody.error.details.guest.playerName).toBe('花子改');

    // 参照検証用に3人目ゲストを作成し、2人目を対局参照・3人目を引き継ぎ申請参照へ紐づける
    const create3 = await callApi(
      'POST',
      '/api/v1/guests',
      { guestPlayerId: 'g-claimed', playerName: '申請中ゲスト' },
      userA.accessToken,
    );
    expect(create3.status).toBe(201);

    const nowIso = clock.now().toIsoString();
    await gateway.executeBatch([
      {
        sql: `INSERT INTO T_GAME_SESSION (
                GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID,
                POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT,
                SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME,
                LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES ('sess-ref-guest', '2026-04-02', 'FOUR_PLAYER', NULL, 'point', NULL, 50, 0, 'equal', '', 'PRIVATE', 'ACTIVE', ?, NULL, NULL, 1, ?, ?)`,
        bindings: [userA.userId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (
                GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID,
                PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES ('sess-ref-guest', 1, 'GUEST', NULL, ?, ?, 'ゲスト次郎', 0, 0, 0, ?, ?)`,
        bindings: [userA.userId, created2.guest.guestPlayerId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (
                CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS,
                REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES ('claim-ref-1', ?, 'g-claimed', ?, 'PENDING', ?, NULL, 1, ?, ?)`,
        bindings: [userA.userId, userB.userId, nowIso, nowIso, nowIso],
      },
    ]);

    const delInUseParticipant = await callApi(
      'DELETE',
      `/api/v1/guests/${created2.guest.guestPlayerId}`,
      undefined,
      userA.accessToken,
    );
    expect(delInUseParticipant.status).toBe(409);
    const delPartBody = (await delInUseParticipant.json()) as {
      error: {
        code: string;
        details: { referencedByParticipant: boolean; referencedByClaimRequest: boolean };
      };
    };
    expect(delPartBody.error.code).toBe('GUEST_IN_USE');
    expect(delPartBody.error.details.referencedByParticipant).toBe(true);

    const delInUseClaim = await callApi(
      'DELETE',
      '/api/v1/guests/g-claimed',
      undefined,
      userA.accessToken,
    );
    expect(delInUseClaim.status).toBe(409);
    const delClaimBody = (await delInUseClaim.json()) as {
      error: {
        code: string;
        details: { referencedByParticipant: boolean; referencedByClaimRequest: boolean };
      };
    };
    expect(delClaimBody.error.code).toBe('GUEST_IN_USE');
    expect(delClaimBody.error.details.referencedByClaimRequest).toBe(true);

    // 未参照の g-hanako は baseVersion=2 指定で正常削除
    const delOk = await callApi(
      'DELETE',
      '/api/v1/guests/g-hanako',
      { baseVersion: 2 },
      userA.accessToken,
    );
    expect(delOk.status).toBe(200);
    expect(await delOk.json()).toEqual({ deleted: true, guestPlayerId: 'g-hanako' });

    // 削除済み ID の再削除は 404、一方でユーザー B の同名・同 ID ゲストは無傷
    expect((await callApi('DELETE', '/api/v1/guests/g-hanako', undefined, userA.accessToken)).status).toBe(
      404,
    );
    const userBGuestStill = await gateway.queryFirst<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT FROM M_GUEST_PLAYER WHERE OWNER_USER_ID = ? AND GUEST_PLAYER_ID = 'g-hanako'`,
      [userB.userId],
    );
    expect(userBGuestStill?.CNT).toBe(1);

    // 退会済みユーザーのアクセスは 401
    expect((await callApi('DELETE', '/api/v1/account', undefined, userB.accessToken)).status).toBe(200);
    expect((await callApi('GET', '/api/v1/guests', undefined, userB.accessToken)).status).toBe(401);
  });

  it('計算ルール台帳 CRUD は先頭配置・ScoringRuleSpec検証・重複409ロールバック・楽観ロック409・最終1件保護409・ACTIVE対局参照保護409を厳格制御し bootstrap 項目名と完全統一される', async () => {
    // 1. 未認証は全エンドポイント 401
    expect((await callApi('GET', '/api/v1/rules')).status).toBe(401);
    expect((await callApi('POST', '/api/v1/rules', createRuleInput())).status).toBe(401);
    expect(
      (await callApi('PATCH', '/api/v1/rules/r-1', createRuleInput({ baseVersion: 1 }))).status,
    ).toBe(401);
    expect((await callApi('DELETE', '/api/v1/rules/r-1')).status).toBe(401);

    const userA = await registerAppleUser('rule-a', 'ルール所有者A');
    const userB = await registerAppleUser('rule-b', 'ルール所有者B');

    // 2. 不正メソッド・不正パス
    const method405Collection = await callApi('PATCH', '/api/v1/rules', {}, userA.accessToken);
    expect(method405Collection.status).toBe(405);
    expect(method405Collection.headers.get('Allow')).toBe('GET, POST, OPTIONS');
    const method405Item = await callApi('POST', '/api/v1/rules/r-1', {}, userA.accessToken);
    expect(method405Item.status).toBe(405);
    expect(method405Item.headers.get('Allow')).toBe('PATCH, DELETE, OPTIONS');
    expect((await callApi('DELETE', '/api/v1/rules/', undefined, userA.accessToken)).status).toBe(404);
    expect((await callApi('DELETE', '/api/v1/rules/r-1/sub', undefined, userA.accessToken)).status).toBe(404);
    expect((await callApi('DELETE', '/api/v1/rules/%E0%A4%A', undefined, userA.accessToken)).status).toBe(400);

    // 3. ScoringRuleSpec バリデーション検証（不正値はすべて 400）
    expect(
      (await callApi('POST', '/api/v1/rules', createRuleInput({ startPoints: 25500 }), userA.accessToken))
        .status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/rules',
          createRuleInput({ startPoints: 30000, returnPoints: 25000 }),
          userA.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (await callApi('POST', '/api/v1/rules', createRuleInput({ uma: [30, 10, -10, -20] }), userA.accessToken))
        .status,
    ).toBe(400);
    expect(
      (await callApi('POST', '/api/v1/rules', createRuleInput({ uma: [10, 30, -10, -30] }), userA.accessToken))
        .status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/rules',
          createRuleInput({ roundingUnit: 100, roundingMethod: 'goshya' }),
          userA.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (await callApi('POST', '/api/v1/rules', createRuleInput({ tobiBonus: -5 }), userA.accessToken))
        .status,
    ).toBe(400);
    expect(
      (await callApi('POST', '/api/v1/rules', createRuleInput({ yakitoriMode: 'invalid' }), userA.accessToken))
        .status,
    ).toBe(400);

    // gameFormatType の省略・予約区分 'FREE_SOLO'・未知文字列・null は 400 UNSUPPORTED_GAME_FORMAT で拒否
    for (const invalidFormat of [undefined, 'FREE_SOLO', 'UNKNOWN_FORMAT', null]) {
      const payload = createRuleInput({ gameFormatType: invalidFormat });
      if (invalidFormat === undefined) {
        delete (payload as Record<string, unknown>).gameFormatType;
      }
      const badFormatRes = await callApi('POST', '/api/v1/rules', payload, userA.accessToken);
      expect(badFormatRes.status).toBe(400);
      expect(((await badFormatRes.json()) as { error: { code: string } }).error.code).toBe(
        'UNSUPPORTED_GAME_FORMAT',
      );
    }

    // 4. POST 先頭配置（DISPLAY_ORDER = 0、既存行を +1、既存 LOCK_VERSION は不変）
    const r1Res = await callApi(
      'POST',
      '/api/v1/rules',
      createRuleInput({
        scoringRuleId: 'rule-1',
        name: 'ルール1',
        gameFormatType: 'FOUR_PLAYER',
        isPreset: true,
      }),
      userA.accessToken,
    );
    expect(r1Res.status).toBe(201);
    const r1 = ((await r1Res.json()) as { rule: ScoringRuleItem }).rule;
    expect(r1).toEqual({
      scoringRuleId: 'rule-1',
      ruleName: 'ルール1',
      gameFormatType: 'FOUR_PLAYER',
      isPreset: true,
      startScoreAmount: 25000,
      returnScoreAmount: 30000,
      uma1stTenth: 300,
      uma2ndTenth: 100,
      uma3rdTenth: -100,
      uma4thTenth: -300,
      roundingUnitAmount: 1000,
      roundingMethodType: 'goshya',
      tieRuleType: 'split',
      tobiEnabled: true,
      tobiBonusTenth: 100,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenaltyTenth: 0,
      yakitoriModeType: 'top',
      displayOrder: 0,
      lockVersion: 1,
    });

    // 2件目（同名許容・UUID 自動採番・isPreset 省略時は false）
    const r2Res = await callApi(
      'POST',
      '/api/v1/rules',
      createRuleInput({ name: 'ルール1', isPreset: undefined, yakitoriEnabled: true, yakitoriPenalty: 15.5, yakitoriMode: 'split' }),
      userA.accessToken,
    );
    expect(r2Res.status).toBe(201);
    const r2 = ((await r2Res.json()) as { rule: ScoringRuleItem }).rule;
    expect(r2.scoringRuleId.length).toBeGreaterThan(0);
    expect(r2.isPreset).toBe(false);
    expect(r2.displayOrder).toBe(0);
    expect(r2.yakitoriPenaltyTenth).toBe(155);

    // 3件目（指定 ID）
    const r3Res = await callApi(
      'POST',
      '/api/v1/rules',
      createRuleInput({ scoringRuleId: 'rule-3', name: 'ルール3' }),
      userA.accessToken,
    );
    expect(r3Res.status).toBe(201);

    // 既存 ID 重複は 409 かつロールバックにより既存行の DISPLAY_ORDER がズレないこと
    const dupRuleRes = await callApi(
      'POST',
      '/api/v1/rules',
      createRuleInput({ scoringRuleId: 'rule-1', name: '重複ID' }),
      userA.accessToken,
    );
    expect(dupRuleRes.status).toBe(409);
    expect(((await dupRuleRes.json()) as { error: { code: string } }).error.code).toBe(
      'RULE_ID_ALREADY_EXISTS',
    );

    // 別ユーザー B は同一 ID で登録可能（所有者分離）
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/rules',
          createRuleInput({ scoringRuleId: 'rule-1', name: 'Bのルール1' }),
          userB.accessToken,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/rules',
          createRuleInput({ scoringRuleId: 'rule-b-only', name: 'B専用ルール' }),
          userB.accessToken,
        )
      ).status,
    ).toBe(201);

    // 5. GET 一覧の順序（DISPLAY_ORDER 0, 1, 2）・LOCK_VERSION 維持・bootstrap との完全一致を検証
    const listA = (await (
      await callApi('GET', '/api/v1/rules', undefined, userA.accessToken)
    ).json()) as { rules: ScoringRuleItem[] };
    const bootA = (await (
      await callApi('GET', '/api/v1/sync/bootstrap', undefined, userA.accessToken)
    ).json()) as { rules: ScoringRuleItem[] };
    expect(listA.rules).toEqual(bootA.rules);
    expect(listA.rules.map((r) => [r.scoringRuleId, r.displayOrder, r.lockVersion])).toEqual([
      ['rule-3', 0, 1],
      [r2.scoringRuleId, 1, 1],
      ['rule-1', 2, 1],
    ]);

    // 6. PATCH 更新（正常・baseVersion 必須・競合 409・isPreset 省略時は既存値維持・不在/他者所有 404）
    expect(
      (await callApi('PATCH', '/api/v1/rules/rule-1', createRuleInput({ name: '更新' }), userA.accessToken))
        .status,
    ).toBe(400);
    const patchRuleOk = await callApi(
      'PATCH',
      '/api/v1/rules/rule-1',
      createRuleInput({
        name: 'ルール1改',
        isPreset: undefined,
        uma: [20, 10, -10, -20],
        roundingUnit: 100,
        roundingMethod: 'none',
        tieRule: 'seat',
        tobiBonus: 12.5,
        baseVersion: 1,
      }),
      userA.accessToken,
    );
    expect(patchRuleOk.status).toBe(200);
    const patchedRule = ((await patchRuleOk.json()) as { rule: ScoringRuleItem }).rule;
    expect(patchedRule).toEqual({
      scoringRuleId: 'rule-1',
      ruleName: 'ルール1改',
      gameFormatType: 'FOUR_PLAYER',
      isPreset: true,
      startScoreAmount: 25000,
      returnScoreAmount: 30000,
      uma1stTenth: 200,
      uma2ndTenth: 100,
      uma3rdTenth: -100,
      uma4thTenth: -200,
      roundingUnitAmount: 100,
      roundingMethodType: 'none',
      tieRuleType: 'seat',
      tobiEnabled: true,
      tobiBonusTenth: 125,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenaltyTenth: 0,
      yakitoriModeType: 'top',
      displayOrder: 2,
      lockVersion: 2,
    });

    // 古い baseVersion=1 で PATCH → 409 VERSION_CONFLICT（最新ルール同梱）
    const patchConflict = await callApi(
      'PATCH',
      '/api/v1/rules/rule-1',
      createRuleInput({ name: '競合更新', baseVersion: 1 }),
      userA.accessToken,
    );
    expect(patchConflict.status).toBe(409);
    const patchConflictBody = (await patchConflict.json()) as {
      error: { code: string; details: { currentVersion: number; rule: ScoringRuleItem } };
    };
    expect(patchConflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(patchConflictBody.error.details.currentVersion).toBe(2);
    expect(patchConflictBody.error.details.rule).toEqual(patchedRule);

    // PATCH 時の未対応 gameFormatType は 400 UNSUPPORTED_GAME_FORMAT、既存ルールの別形式指定は 400 GAME_FORMAT_CHANGE_FORBIDDEN で拒否
    for (const invalidFormat of ['FREE_SOLO', 'UNKNOWN_FORMAT', null]) {
      const badPatchFormat = await callApi(
        'PATCH',
        '/api/v1/rules/rule-1',
        createRuleInput({ gameFormatType: invalidFormat, baseVersion: 2 }),
        userA.accessToken,
      );
      expect(badPatchFormat.status).toBe(400);
      expect(((await badPatchFormat.json()) as { error: { code: string } }).error.code).toBe(
        'UNSUPPORTED_GAME_FORMAT',
      );
    }
    const changeFormatRes = await callApi(
      'PATCH',
      '/api/v1/rules/rule-1',
      createRuleInput({
        gameFormatType: 'THREE_PLAYER',
        uma: [20, 0, -20, null],
        baseVersion: 2,
      }),
      userA.accessToken,
    );
    expect(changeFormatRes.status).toBe(400);
    expect(((await changeFormatRes.json()) as { error: { code: string } }).error.code).toBe(
      'GAME_FORMAT_CHANGE_FORBIDDEN',
    );

    // 他者所有ルールへの PATCH / DELETE は 404 かつ無傷
    expect(
      (
        await callApi(
          'PATCH',
          '/api/v1/rules/rule-b-only',
          createRuleInput({ name: '乗っ取り', baseVersion: 1 }),
          userA.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (await callApi('DELETE', '/api/v1/rules/rule-b-only', undefined, userA.accessToken)).status,
    ).toBe(404);

    // 7. DELETE 検証（baseVersion 不一致 409・ACTIVE 対局参照中 409・DELETED/他者対局は削除可・最終1件保護 409）
    const delConflict = await callApi(
      'DELETE',
      '/api/v1/rules/rule-1',
      { baseVersion: 1 },
      userA.accessToken,
    );
    expect(delConflict.status).toBe(409);
    const delConflictBody = (await delConflict.json()) as {
      error: { code: string; details: { currentVersion: number; rule: ScoringRuleItem } };
    };
    expect(delConflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(delConflictBody.error.details.currentVersion).toBe(2);
    expect(delConflictBody.error.details.rule.ruleName).toBe('ルール1改');

    const nowIso = clock.now().toIsoString();
    // - sess-a-created: 本人作成 PRIVATE ACTIVE（rule-1 参照）→ rule-1 削除不可
    // - sess-shared-part: 他者 B 作成 SHARED ACTIVE に本人 A 参加（r2 参照）→ r2 削除不可
    // - sess-other-only: 他者 B 作成・本人未参加 ACTIVE（rule-3 参照）→ A の rule-3 削除を阻害しない
    // - sess-a-deleted: 本人作成 DELETED（rule-3 参照）→ A の rule-3 削除を阻害しない
    await gateway.executeBatch([
      {
        sql: `INSERT INTO T_GAME_SESSION (
                GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID,
                APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT,
                APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH,
                APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE,
                APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG,
                APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE,
                POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT,
                SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME,
                LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (
                'sess-a-created', '2026-04-02', 'FOUR_PLAYER', NULL, 'raw', 'rule-1',
                'ルール1改', 25000, 30000, 200, 100, -100, -200, 100, 'none', 'seat', 1, 125, 1, 0, 0, 'top',
                50, 0, 'equal', '', 'PRIVATE', 'ACTIVE', ?, NULL, NULL, 1, ?, ?
              )`,
        bindings: [userA.userId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_SESSION (
                GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID,
                APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT,
                APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH,
                APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE,
                APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG,
                APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE,
                POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT,
                SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME,
                LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (
                'sess-shared-part', '2026-04-02', 'FOUR_PLAYER', NULL, 'raw', ?,
                'ルール1', 25000, 30000, 300, 100, -100, -300, 1000, 'goshya', 'split', 1, 100, 1, 1, 155, 'split',
                50, 0, 'equal', '', 'SHARED', 'ACTIVE', ?, NULL, NULL, 1, ?, ?
              )`,
        bindings: [r2.scoringRuleId, userB.userId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (
                GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID,
                PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES ('sess-shared-part', 1, 'USER', ?, NULL, NULL, 'ルール所有者A', 0, 0, 0, ?, ?)`,
        bindings: [userA.userId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_SESSION (
                GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID,
                APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT,
                APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH,
                APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE,
                APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG,
                APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE,
                POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT,
                SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME,
                LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (
                'sess-other-only', '2026-04-02', 'FOUR_PLAYER', NULL, 'raw', 'rule-3',
                'ルール3', 25000, 30000, 300, 100, -100, -300, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top',
                50, 0, 'equal', '', 'PRIVATE', 'ACTIVE', ?, NULL, NULL, 1, ?, ?
              )`,
        bindings: [userB.userId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_SESSION (
                GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID,
                APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT,
                APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH,
                APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE,
                APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG,
                APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE,
                POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT,
                SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME,
                LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (
                'sess-a-deleted', '2026-04-02', 'FOUR_PLAYER', NULL, 'raw', 'rule-3',
                'ルール3', 25000, 30000, 300, 100, -100, -300, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top',
                50, 0, 'equal', '', 'PRIVATE', 'DELETED', ?, ?, ?, 2, ?, ?
              )`,
        bindings: [userA.userId, userA.userId, nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_HALF_GAME (GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-a-deleted', 1, 'hg-deleted-1', 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
    ]);

    // 7.5 持ち点変更禁止ガード（RULE-00400-004）検証:
    // - 0半荘 ACTIVE 対局（sess-a-created）参照中の rule-1 は持ち点変更 200 許可
    const patchStartZeroGames = await callApi(
      'PATCH',
      '/api/v1/rules/rule-1',
      createRuleInput({
        name: 'ルール1改',
        startPoints: 30000,
        returnPoints: 30000,
        baseVersion: 2,
      }),
      userA.accessToken,
    );
    expect(patchStartZeroGames.status).toBe(200);
    expect(
      ((await patchStartZeroGames.json()) as { rule: ScoringRuleItem }).rule.startScoreAmount,
    ).toBe(30000);

    // - DELETED 対局（半荘登録済みの sess-a-deleted）および他者未参加 ACTIVE 対局のみの rule-3 も持ち点変更 200 許可
    const patchStartDeletedRef = await callApi(
      'PATCH',
      '/api/v1/rules/rule-3',
      createRuleInput({
        name: 'ルール3改',
        startPoints: 30000,
        returnPoints: 30000,
        baseVersion: 1,
      }),
      userA.accessToken,
    );
    expect(patchStartDeletedRef.status).toBe(200);
    expect(
      ((await patchStartDeletedRef.json()) as { rule: ScoringRuleItem }).rule.startScoreAmount,
    ).toBe(30000);

    // - 半荘を登録した ACTIVE 対局（本人作成 sess-a-created・本人参加 sess-shared-part）では持ち点変更 409 RULE_START_SCORE_IN_USE で拒否
    await gateway.executeBatch([
      {
        sql: `INSERT INTO T_HALF_GAME (GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-a-created', 1, 'hg-created-1', 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_HALF_GAME (GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-shared-part', 1, 'hg-shared-1', 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
    ]);

    // baseVersion 不一致と持ち点変更が同時に起きた場合は VERSION_CONFLICT（最新ルール同梱）を優先返却
    const patchVersionPriority = await callApi(
      'PATCH',
      '/api/v1/rules/rule-1',
      createRuleInput({
        name: '競合持ち点変更',
        startPoints: 25000,
        returnPoints: 30000,
        baseVersion: 2,
      }),
      userA.accessToken,
    );
    expect(patchVersionPriority.status).toBe(409);
    const patchVersionPriorityBody = (await patchVersionPriority.json()) as {
      error: { code: string; details: { currentVersion: number; rule: ScoringRuleItem } };
    };
    expect(patchVersionPriorityBody.error.code).toBe('VERSION_CONFLICT');
    expect(patchVersionPriorityBody.error.details.currentVersion).toBe(3);

    // 最新 baseVersion での持ち点変更は本人作成・本人参加いずれも 409 RULE_START_SCORE_IN_USE で拒否
    const patchStartCreatedBlocked = await callApi(
      'PATCH',
      '/api/v1/rules/rule-1',
      createRuleInput({
        name: '持ち点変更不可',
        startPoints: 25000,
        returnPoints: 30000,
        baseVersion: 3,
      }),
      userA.accessToken,
    );
    expect(patchStartCreatedBlocked.status).toBe(409);
    expect(
      ((await patchStartCreatedBlocked.json()) as { error: { code: string } }).error.code,
    ).toBe('RULE_START_SCORE_IN_USE');

    const patchStartSharedBlocked = await callApi(
      'PATCH',
      `/api/v1/rules/${r2.scoringRuleId}`,
      createRuleInput({
        name: '共有参加持ち点変更不可',
        startPoints: 30000,
        returnPoints: 30000,
        baseVersion: 1,
      }),
      userA.accessToken,
    );
    expect(patchStartSharedBlocked.status).toBe(409);
    expect(
      ((await patchStartSharedBlocked.json()) as { error: { code: string } }).error.code,
    ).toBe('RULE_START_SCORE_IN_USE');

    // リポジトリ層の原子的 TOCTOU ガード（UPDATE WHERE 句）も直接検証
    const ruleRepo = new ScoringRuleRepository(gateway);
    const atomicBlocked = await ruleRepo.updateWithLock(
      userA.userId,
      new ScoringRuleSpec({
        scoringRuleId: 'rule-1',
        ruleName: 'TOCTOU直接変更',
        gameFormatType: 'FOUR_PLAYER',
        isPreset: true,
        startScoreAmount: 25000,
        returnScoreAmount: 30000,
        uma1stTenth: 300,
        uma2ndTenth: 100,
        uma3rdTenth: -100,
        uma4thTenth: -300,
        roundingUnitAmount: 1000,
        roundingMethodType: 'goshya',
        tieRuleType: 'split',
        tobiEnabled: true,
        tobiBonusTenth: 100,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenaltyTenth: 0,
        yakitoriModeType: 'top',
        displayOrder: 2,
        lockVersion: 3,
      }),
      3,
      clock.now(),
    );
    expect(atomicBlocked).toBe(false);

    // 持ち点据置（30000 のまま）での他項目更新は 200 許可
    const patchSameStartAllowed = await callApi(
      'PATCH',
      '/api/v1/rules/rule-1',
      createRuleInput({
        name: '持ち点据置更新OK',
        startPoints: 30000,
        returnPoints: 35000,
        baseVersion: 3,
      }),
      userA.accessToken,
    );
    expect(patchSameStartAllowed.status).toBe(200);
    const sameStartBody = (await patchSameStartAllowed.json()) as { rule: ScoringRuleItem };
    expect(sameStartBody.rule.ruleName).toBe('持ち点据置更新OK');
    expect(sameStartBody.rule.startScoreAmount).toBe(30000);
    expect(sameStartBody.rule.returnScoreAmount).toBe(35000);
    expect(sameStartBody.rule.lockVersion).toBe(4);

    const delRefCreated = await callApi('DELETE', '/api/v1/rules/rule-1', undefined, userA.accessToken);
    expect(delRefCreated.status).toBe(409);
    expect(((await delRefCreated.json()) as { error: { code: string } }).error.code).toBe(
      'RULE_IN_USE',
    );

    const delRefParticipated = await callApi(
      'DELETE',
      `/api/v1/rules/${r2.scoringRuleId}`,
      undefined,
      userA.accessToken,
    );
    expect(delRefParticipated.status).toBe(409);
    expect(((await delRefParticipated.json()) as { error: { code: string } }).error.code).toBe(
      'RULE_IN_USE',
    );

    // 他者対局・DELETED 対局のみの rule-3 は削除成功（持ち点変更により lockVersion=2）
    const delRule3 = await callApi(
      'DELETE',
      '/api/v1/rules/rule-3',
      { baseVersion: 2 },
      userA.accessToken,
    );
    expect(delRule3.status).toBe(200);
    expect(await delRule3.json()).toEqual({ deleted: true, scoringRuleId: 'rule-3' });

    // ユーザー B は2件保有 → 1件目削除成功 → 残1件（最後）の削除は 409 LAST_RULE_CANNOT_BE_DELETED
    const delB1 = await callApi('DELETE', '/api/v1/rules/rule-b-only', undefined, userB.accessToken);
    expect(delB1.status).toBe(200);
    const delBLast = await callApi('DELETE', '/api/v1/rules/rule-1', undefined, userB.accessToken);
    expect(delBLast.status).toBe(409);
    expect(((await delBLast.json()) as { error: { code: string } }).error.code).toBe(
      'LAST_RULE_CANNOT_BE_DELETED',
    );

    // 退会済みユーザーのアクセスは 401
    expect((await callApi('DELETE', '/api/v1/account', undefined, userB.accessToken)).status).toBe(200);
    expect((await callApi('GET', '/api/v1/rules', undefined, userB.accessToken)).status).toBe(401);
  });

  it('3人麻雀セット（THREE_PLAYER）計算ルール CRUD は uma4thTenth: null・3順位ウマ制約・形式変更禁止・形式別最後の1件削除不可を厳格制御する', async () => {
    const userA = await registerAppleUser('sanma-rule-a', '三麻ルール所有者');

    const createSanmaRuleInput = (overrides: Record<string, unknown> = {}) => ({
      name: '三麻定番 (0-20)',
      gameFormatType: 'THREE_PLAYER',
      isPreset: false,
      startPoints: 35000,
      returnPoints: 40000,
      uma: [20, 0, -20, null],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'split',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
      ...overrides,
    });

    // 1. THREE_PLAYER バリデーション拒否: 4位ウマ非null・3要素配列・undefined要素・小数第2位・3順位降順違反・3順位合計非0・roundingUnit=100 かつ roundingMethod!=='none'
    for (const { overrides, expectedCode } of [
      { overrides: { uma: [20, 0, -20, 0] }, expectedCode: 'INVALID_RULES' },
      { overrides: { uma: [20, 0, -20] }, expectedCode: 'INVALID_REQUEST_FIELD' },
      { overrides: { uma: [20, undefined, -20, null] }, expectedCode: 'INVALID_RULES' },
      { overrides: { uma: [20.05, 0, -20.05, null] }, expectedCode: 'INVALID_POINT_VALUE' },
      { overrides: { uma: [0, 20, -20, null] }, expectedCode: 'INVALID_RULES' },
      { overrides: { uma: [20, 10, -20, null] }, expectedCode: 'INVALID_RULES' },
      { overrides: { roundingUnit: 100, roundingMethod: 'goshya' }, expectedCode: 'INVALID_RULES' },
      { overrides: { roundingUnit: 1000, roundingMethod: 'none' }, expectedCode: 'INVALID_RULES' },
    ]) {
      const badRes = await callApi(
        'POST',
        '/api/v1/rules',
        createSanmaRuleInput(overrides),
        userA.accessToken,
      );
      expect(badRes.status).toBe(400);
      expect(((await badRes.json()) as { error: { code: string } }).error.code).toBe(expectedCode);
    }

    // 2. FOUR_PLAYER 1件 + THREE_PLAYER 2件を作成
    const fourRes = await callApi(
      'POST',
      '/api/v1/rules',
      createRuleInput({ scoringRuleId: 'r-four-only', name: '四麻唯一のルール' }),
      userA.accessToken,
    );
    expect(fourRes.status).toBe(201);

    const sanma1Res = await callApi(
      'POST',
      '/api/v1/rules',
      createSanmaRuleInput({ scoringRuleId: 'r-sanma-1', name: '三麻定番 (0-20)', isPreset: true }),
      userA.accessToken,
    );
    expect(sanma1Res.status).toBe(201);
    const sanma1 = ((await sanma1Res.json()) as { rule: ScoringRuleItem }).rule;
    expect(sanma1).toEqual({
      scoringRuleId: 'r-sanma-1',
      ruleName: '三麻定番 (0-20)',
      gameFormatType: 'THREE_PLAYER',
      isPreset: true,
      startScoreAmount: 35000,
      returnScoreAmount: 40000,
      uma1stTenth: 200,
      uma2ndTenth: 0,
      uma3rdTenth: -200,
      uma4thTenth: null,
      roundingUnitAmount: 1000,
      roundingMethodType: 'goshya',
      tieRuleType: 'split',
      tobiEnabled: true,
      tobiBonusTenth: 100,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenaltyTenth: 0,
      yakitoriModeType: 'top',
      displayOrder: 0,
      lockVersion: 1,
    });

    const sanma2Res = await callApi(
      'POST',
      '/api/v1/rules',
      createSanmaRuleInput({
        scoringRuleId: 'r-sanma-2',
        name: '三麻定番 (0-30)',
        uma: [30, 0, -30, null],
      }),
      userA.accessToken,
    );
    expect(sanma2Res.status).toBe(201);

    // 3. PATCH: THREE_PLAYER ルールを gameFormatType 省略で更新可能・FOUR_PLAYER へ形式変更は 400 GAME_FORMAT_CHANGE_FORBIDDEN
    const patchSanmaOmitFormat = await callApi(
      'PATCH',
      '/api/v1/rules/r-sanma-1',
      {
        name: '三麻定番改',
        startPoints: 35000,
        returnPoints: 40000,
        uma: [25, 0, -25, null],
        roundingUnit: 100,
        roundingMethod: 'none',
        tieRule: 'seat',
        tobiEnabled: true,
        tobiBonus: 10,
        hakoshita: false,
        yakitoriEnabled: true,
        yakitoriPenalty: 10,
        yakitoriMode: 'split',
        baseVersion: 1,
      },
      userA.accessToken,
    );
    expect(patchSanmaOmitFormat.status).toBe(200);
    const patchedSanma = ((await patchSanmaOmitFormat.json()) as { rule: ScoringRuleItem }).rule;
    expect(patchedSanma.gameFormatType).toBe('THREE_PLAYER');
    expect(patchedSanma.uma1stTenth).toBe(250);
    expect(patchedSanma.uma2ndTenth).toBe(0);
    expect(patchedSanma.uma3rdTenth).toBe(-250);
    expect(patchedSanma.uma4thTenth).toBeNull();
    expect(patchedSanma.isPreset).toBe(true);
    expect(patchedSanma.lockVersion).toBe(2);

    const changeToFourRes = await callApi(
      'PATCH',
      '/api/v1/rules/r-sanma-1',
      createRuleInput({ gameFormatType: 'FOUR_PLAYER', baseVersion: 2 }),
      userA.accessToken,
    );
    expect(changeToFourRes.status).toBe(400);
    expect(((await changeToFourRes.json()) as { error: { code: string } }).error.code).toBe(
      'GAME_FORMAT_CHANGE_FORBIDDEN',
    );

    // PATCH での THREE_PLAYER 4位ウマ非 null は 400 INVALID_RULES で拒否
    const patchSanmaNonNullU4 = await callApi(
      'PATCH',
      '/api/v1/rules/r-sanma-1',
      createSanmaRuleInput({ uma: [20, 0, -20, 0], baseVersion: 2 }),
      userA.accessToken,
    );
    expect(patchSanmaNonNullU4.status).toBe(400);
    expect(((await patchSanmaNonNullU4.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_RULES',
    );

    // THREE_PLAYER 半荘登録済み ACTIVE 対局から参照中の計算ルールの持ち点変更は 409 RULE_START_SCORE_IN_USE で拒否
    const nowIso = clock.now().toIsoString();
    await gateway.executeBatch([
      {
        sql: `INSERT INTO T_GAME_SESSION (
                GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID,
                APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT,
                APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH,
                APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE,
                APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG,
                APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE,
                POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT,
                SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME,
                LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (
                'sess-sanma-in-use', '2026-04-02', 'THREE_PLAYER', NULL, 'raw', 'r-sanma-1',
                '三麻定番改', 35000, 40000, 250, 0, -250, NULL, 100, 'none', 'seat', 1, 100, 0, 1, 100, 'split',
                50, 0, 'equal', '', 'PRIVATE', 'ACTIVE', ?, NULL, NULL, 1, ?, ?
              )`,
        bindings: [userA.userId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_HALF_GAME (GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-sanma-in-use', 1, 'hg-sanma-in-use-1', 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
    ]);
    const patchSanmaStartBlocked = await callApi(
      'PATCH',
      '/api/v1/rules/r-sanma-1',
      createSanmaRuleInput({ startPoints: 40000, returnPoints: 40000, baseVersion: 2 }),
      userA.accessToken,
    );
    expect(patchSanmaStartBlocked.status).toBe(409);
    expect(((await patchSanmaStartBlocked.json()) as { error: { code: string } }).error.code).toBe(
      'RULE_START_SCORE_IN_USE',
    );
    // テスト後続の削除検証へ影響させないよう DELETED 化
    await gateway.execute(
      `UPDATE T_GAME_SESSION SET SESSION_STATUS = 'DELETED', DELETED_USER_ID = ?, DELETED_DATETIME = ? WHERE GAME_SESSION_ID = 'sess-sanma-in-use'`,
      [userA.userId, nowIso],
    );

    // 4. DELETE: 各対局形式の最後の1件は削除不可（THREE_PLAYER が2件あっても FOUR_PLAYER 唯一の1件は削除不可）
    const delFourLast = await callApi(
      'DELETE',
      '/api/v1/rules/r-four-only',
      undefined,
      userA.accessToken,
    );
    expect(delFourLast.status).toBe(409);
    expect(((await delFourLast.json()) as { error: { code: string } }).error.code).toBe(
      'LAST_RULE_CANNOT_BE_DELETED',
    );

    // THREE_PLAYER は2件あるため1件目削除成功 -> 残1件（最後）の削除は 409 LAST_RULE_CANNOT_BE_DELETED
    const delSanma2 = await callApi('DELETE', '/api/v1/rules/r-sanma-2', undefined, userA.accessToken);
    expect(delSanma2.status).toBe(200);
    expect(await delSanma2.json()).toEqual({ deleted: true, scoringRuleId: 'r-sanma-2' });

    const delSanmaLast = await callApi(
      'DELETE',
      '/api/v1/rules/r-sanma-1',
      undefined,
      userA.accessToken,
    );
    expect(delSanmaLast.status).toBe(409);
    expect(((await delSanmaLast.json()) as { error: { code: string } }).error.code).toBe(
      'LAST_RULE_CANNOT_BE_DELETED',
    );

    // 5. リポジトリ層の原子的 deleteWithGuard でも形式別最後の1件保護が動作する
    const ruleRepo = new ScoringRuleRepository(gateway);
    expect(await ruleRepo.deleteWithGuard(userA.userId, 'r-sanma-1', 2)).toBe(false);
    expect(await ruleRepo.deleteWithGuard(userA.userId, 'r-four-only', 1)).toBe(false);
  });
});
