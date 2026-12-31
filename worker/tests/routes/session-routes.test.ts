import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { WorkerRouter } from '../../src/router/WorkerRouter.js';
import { InMemoryIdempotencyStore } from '../../src/security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import type { BootstrapSessionItem } from '../../src/values/GameSessionSnapshot.js';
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

describe('クラウド対局 CRUD・更新 Mutations API 実 SQLite 結合テスト', () => {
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
      'CF-Connecting-IP': '203.0.113.50',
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
    const idToken = `apple-sess-${suffix}`;
    const subjectId = `sub-sess-${suffix}`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email: `sess-${suffix}@example.com`,
      isPrivateEmail: false,
      refreshToken: `rt-sess-${suffix}`,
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

  const createGuest = async (
    accessToken: string,
    guestPlayerId: string,
    playerName: string,
  ): Promise<void> => {
    const res = await callApi(
      'POST',
      '/api/v1/guests',
      { guestPlayerId, playerName },
      accessToken,
    );
    expect(res.status).toBe(201);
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

  const createRule = async (
    accessToken: string,
    scoringRuleId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<void> => {
    const res = await callApi(
      'POST',
      '/api/v1/rules',
      createRuleInput({ scoringRuleId, ...overrides }),
      accessToken,
    );
    expect(res.status).toBe(201);
  };

  const insertFriendRelation = async (
    requesterUserId: string,
    addresseeUserId: string,
    status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'BLOCKED',
    blockedByUserId: string | null = null,
  ): Promise<void> => {
    const nowIso = clock.now().toIsoString();
    await gateway.execute(
      `INSERT INTO T_FRIEND_RELATION (
         REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID,
         REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION,
         SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
       ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        requesterUserId,
        addresseeUserId,
        status,
        blockedByUserId,
        nowIso,
        status === 'PENDING' ? null : nowIso,
        nowIso,
        nowIso,
      ],
    );
  };

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applySql(MIGRATION_SQL);
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-03T10:00:00.000Z');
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

  it('認証・認可（AUTH-CLD-007〜009）・HTTP メソッド・パス検証および新規対局作成（STATE-T_GAME_SESSION-001）の全制約を制御する', async () => {
    // 1. 未認証は全エンドポイント 401
    expect((await callApi('GET', '/api/v1/sessions')).status).toBe(401);
    expect((await callApi('POST', '/api/v1/sessions', {})).status).toBe(401);
    expect((await callApi('GET', '/api/v1/sessions/s-1')).status).toBe(401);
    expect((await callApi('POST', '/api/v1/sessions/s-1/mutations', {})).status).toBe(401);

    const userA = await registerUser('a', '対局太郎');
    const userB = await registerUser('b', 'フレンド花子');
    const userC = await registerUser('c', '申請中次郎');
    const userD = await registerUser('d', '未関係三郎');

    await insertFriendRelation(userA.userId, userB.userId, 'ACCEPTED');
    await insertFriendRelation(userA.userId, userC.userId, 'PENDING');
    await createGuest(userA.accessToken, 'g-1', 'ゲスト一');
    await createGuest(userA.accessToken, 'g-2', 'ゲスト二');
    await createGuest(userA.accessToken, 'g-3', 'ゲスト三');
    await createGuest(userA.accessToken, 'g-4', 'ゲスト四');
    await createGuest(userB.accessToken, 'g-b1', '他者ゲスト');
    await createRule(userA.accessToken, 'rule-a1');

    // 2. HTTP メソッド・パス・不正 JSON・不在対局 404
    const m405Col = await callApi('DELETE', '/api/v1/sessions', undefined, userA.accessToken);
    expect(m405Col.status).toBe(405);
    expect(m405Col.headers.get('Allow')).toBe('GET, POST, OPTIONS');

    const m405Item = await callApi('POST', '/api/v1/sessions/s-1', {}, userA.accessToken);
    expect(m405Item.status).toBe(405);
    expect(m405Item.headers.get('Allow')).toBe('GET, OPTIONS');

    const m405Mut = await callApi('GET', '/api/v1/sessions/s-1/mutations', undefined, userA.accessToken);
    expect(m405Mut.status).toBe(405);
    expect(m405Mut.headers.get('Allow')).toBe('POST, OPTIONS');

    expect((await callApi('GET', '/api/v1/sessions/', undefined, userA.accessToken)).status).toBe(404);
    expect((await callApi('GET', '/api/v1/sessions/s-1/unknown', undefined, userA.accessToken)).status).toBe(404);
    expect((await callApi('POST', '/api/v1/sessions/s-1/mutations/extra', {}, userA.accessToken)).status).toBe(404);
    expect((await callApi('GET', '/api/v1/sessions/%E0%A4%A', undefined, userA.accessToken)).status).toBe(400);
    expect((await callApi('GET', '/api/v1/sessions/%20%20', undefined, userA.accessToken)).status).toBe(400);
    expect((await callApi('GET', '/api/v1/sessions/non-existent', undefined, userA.accessToken)).status).toBe(404);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/non-existent/mutations',
          { mutationId: 'm-404', baseVersion: 1, commandType: 'DELETE_SESSION' },
          userA.accessToken,
        )
      ).status,
    ).toBe(404);

    // 3. 新規対局作成バリデーション（gameFormatType省略・人数不足・重複・非フレンド 403・未承認フレンド 403・他者ゲスト・point時ルール指定禁止）
    const missingFormatRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-bad-missing-format',
        gameDate: '2026-04-03',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 100,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
        ],
      },
      userA.accessToken,
    );
    expect(missingFormatRes.status).toBe(400);
    expect(((await missingFormatRes.json()) as { error: { code: string } }).error.code).toBe(
      'UNSUPPORTED_GAME_FORMAT',
    );

    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions',
          {
            mutationId: 'm-bad-count',
            gameDate: '2026-04-03',
            gameFormatType: 'FOUR_PLAYER',
            inputModeType: 'point',
            pointRateAmount: 50,
            chipRateAmount: 100,
            participants: [
              { participantType: 'USER', userId: userA.userId },
              { participantType: 'GUEST', guestPlayerId: 'g-1' },
              { participantType: 'GUEST', guestPlayerId: 'g-2' },
            ],
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions',
          {
            mutationId: 'm-bad-dup',
            gameDate: '2026-04-03',
            gameFormatType: 'FOUR_PLAYER',
            inputModeType: 'point',
            pointRateAmount: 50,
            chipRateAmount: 100,
            participants: [
              { participantType: 'USER', userId: userA.userId },
              { participantType: 'GUEST', guestPlayerId: 'g-1' },
              { participantType: 'GUEST', guestPlayerId: 'g-1' },
              { participantType: 'GUEST', guestPlayerId: 'g-2' },
            ],
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(400);

    // 未承認フレンド(PENDING)・未関係ユーザーは 403
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions',
          {
            mutationId: 'm-bad-pending-friend',
            gameDate: '2026-04-03',
            gameFormatType: 'FOUR_PLAYER',
            inputModeType: 'point',
            pointRateAmount: 50,
            chipRateAmount: 100,
            participants: [
              { participantType: 'USER', userId: userA.userId },
              { participantType: 'USER', userId: userC.userId },
              { participantType: 'GUEST', guestPlayerId: 'g-1' },
              { participantType: 'GUEST', guestPlayerId: 'g-2' },
            ],
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions',
          {
            mutationId: 'm-bad-stranger',
            gameDate: '2026-04-03',
            gameFormatType: 'FOUR_PLAYER',
            inputModeType: 'point',
            pointRateAmount: 50,
            chipRateAmount: 100,
            participants: [
              { participantType: 'USER', userId: userA.userId },
              { participantType: 'USER', userId: userD.userId },
              { participantType: 'GUEST', guestPlayerId: 'g-1' },
              { participantType: 'GUEST', guestPlayerId: 'g-2' },
            ],
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(403);

    // 作成者不在のフレンド参加は 400 CREATOR_PARTICIPATION_REQUIRED
    const missingCreatorRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-bad-no-creator',
        gameDate: '2026-04-03',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 100,
        participants: [
          { participantType: 'USER', userId: userB.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
        ],
      },
      userA.accessToken,
    );
    expect(missingCreatorRes.status).toBe(400);
    expect(((await missingCreatorRes.json()) as { error: { code: string } }).error.code).toBe(
      'CREATOR_PARTICIPATION_REQUIRED',
    );

    // 登録済み他者ゲスト g-b1 を ownerUserId 明示指定で新規作成へ追加すると 403 FOREIGN_GUEST_FORBIDDEN
    const foreignGuestCreateRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-bad-foreign-guest',
        gameDate: '2026-04-03',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 100,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', ownerUserId: userB.userId, guestPlayerId: 'g-b1' },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
        ],
      },
      userA.accessToken,
    );
    expect(foreignGuestCreateRes.status).toBe(403);
    expect(((await foreignGuestCreateRes.json()) as { error: { code: string } }).error.code).toBe(
      'FOREIGN_GUEST_FORBIDDEN',
    );

    // point 時に scoringRuleId / ruleAdjustment 指定は 400
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions',
          {
            mutationId: 'm-bad-point-rule',
            gameDate: '2026-04-03',
            gameFormatType: 'FOUR_PLAYER',
            inputModeType: 'point',
            scoringRuleId: 'rule-a1',
            pointRateAmount: 50,
            chipRateAmount: 100,
            participants: [
              { participantType: 'USER', userId: userA.userId },
              { participantType: 'GUEST', guestPlayerId: 'g-1' },
              { participantType: 'GUEST', guestPlayerId: 'g-2' },
              { participantType: 'GUEST', guestPlayerId: 'g-3' },
            ],
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(400);

    // 4. raw + 本人所有 M_SCORING_RULE 参照 + ruleAdjustment 適用凍結（USER 1名 -> PRIVATE）
    const createPrivateRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-create-priv-1',
        gameSessionId: 'sess-priv-raw',
        gameDate: '2026-04-03',
        gameFormatType: 'FOUR_PLAYER',
        memoText: '個人対局',
        inputModeType: 'raw',
        scoringRuleId: 'rule-a1',
        ruleAdjustment: {
          yakitoriEnabled: true,
          yakitoriPenalty: 12.5,
          yakitoriMode: 'split',
        },
        pointRateAmount: 50,
        chipRateAmount: 100,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
        ],
      },
      userA.accessToken,
    );
    expect(createPrivateRes.status).toBe(201);
    const createdPrivate = (await createPrivateRes.json()) as {
      mutationId: string;
      session: BootstrapSessionItem;
    };
    expect(createdPrivate.mutationId).toBe('mut-create-priv-1');
    expect(createdPrivate.session.shareScopeType).toBe('PRIVATE');
    expect(createdPrivate.session.tableFeeSplitType).toBe('equal');
    expect(createdPrivate.session.lockVersion).toBe(1);
    expect(createdPrivate.session.appliedRule?.yakitoriEnabled).toBe(true);
    expect(createdPrivate.session.appliedRule?.yakitoriPenaltyTenth).toBe(125);
    expect(createdPrivate.session.appliedRule?.yakitoriModeType).toBe('split');

    // 同一 mutationId 再送は冪等返却
    const replayRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-create-priv-1',
        gameSessionId: 'sess-priv-raw',
        gameDate: '2026-04-03',
        gameFormatType: 'FOUR_PLAYER',
        memoText: '個人対局',
        inputModeType: 'raw',
        scoringRuleId: 'rule-a1',
        ruleAdjustment: {
          yakitoriEnabled: true,
          yakitoriPenalty: 12.5,
          yakitoriMode: 'split',
        },
        pointRateAmount: 50,
        chipRateAmount: 100,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
        ],
      },
      userA.accessToken,
    );
    expect(replayRes.status).toBe(201);
    expect(await replayRes.json()).toEqual(createdPrivate);

    // 後日 M_SCORING_RULE を編集しても対局の凍結スナップショットは不変（RULE-CLD-006）
    const patchRuleRes = await callApi(
      'PATCH',
      '/api/v1/rules/rule-a1',
      createRuleInput({ name: '改訂ルール', uma: [20, 10, -10, -20], baseVersion: 1 }),
      userA.accessToken,
    );
    expect(patchRuleRes.status).toBe(200);
    const afterRuleEdit = (await (
      await callApi('GET', '/api/v1/sessions/sess-priv-raw', undefined, userA.accessToken)
    ).json()) as { session: BootstrapSessionItem };
    expect(afterRuleEdit.session.appliedRule?.ruleName).toBe('定番ワンスリー (10-30)');
    expect(afterRuleEdit.session.appliedRule?.uma1stTenth).toBe(300);

    // 未参加の他者ユーザーB は 403 Forbidden（GET・mutations 双方）
    expect(
      (await callApi('GET', '/api/v1/sessions/sess-priv-raw', undefined, userB.accessToken)).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-priv-raw/mutations',
          { mutationId: 'm-unauth', baseVersion: 1, commandType: 'UPDATE_RATES', payload: { pointRateAmount: 100 } },
          userB.accessToken,
        )
      ).status,
    ).toBe(403);

    // 5. raw + 凍結 baseRule 直接指定 + 5人参加（USER 2名 -> SHARED、初期場代方式 games）
    const createSharedRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-create-shared-1',
        gameSessionId: 'sess-shared-inline',
        gameDate: '2026-04-04',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'raw',
        baseRule: createRuleInput({ name: '独自凍結ルール', uma: [20, 10, -10, -20] }),
        ruleAdjustment: { tieRule: 'seat' },
        pointRateAmount: 100,
        chipRateAmount: 200,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'USER', userId: userB.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
        ],
      },
      userA.accessToken,
    );
    expect(createSharedRes.status).toBe(201);
    const createdShared = (await createSharedRes.json()) as { session: BootstrapSessionItem };
    expect(createdShared.session.shareScopeType).toBe('SHARED');
    expect(createdShared.session.tableFeeSplitType).toBe('games');
    expect(createdShared.session.scoringRuleId).toBeNull();
    expect(createdShared.session.appliedRule?.ruleName).toBe('独自凍結ルール');
    expect(createdShared.session.appliedRule?.tieRuleType).toBe('seat');

    // 6. point 対局作成（scoringRuleId = null, appliedRule = null）
    const createPointRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-create-point-1',
        gameSessionId: 'sess-point-1',
        gameDate: '2026-04-05',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
        ],
      },
      userA.accessToken,
    );
    expect(createPointRes.status).toBe(201);
    const createdPoint = (await createPointRes.json()) as { session: BootstrapSessionItem };
    expect(createdPoint.session.scoringRuleId).toBeNull();
    expect(createdPoint.session.appliedRule).toBeNull();

    // 7. GET /api/v1/sessions と GET /api/v1/sync/bootstrap の応答内容が完全一致すること
    const listARes = await callApi('GET', '/api/v1/sessions', undefined, userA.accessToken);
    expect(listARes.status).toBe(200);
    const listA = (await listARes.json()) as { sessions: BootstrapSessionItem[] };
    const bootA = (await (
      await callApi('GET', '/api/v1/sync/bootstrap', undefined, userA.accessToken)
    ).json()) as { sessions: BootstrapSessionItem[] };
    expect(listA.sessions).toEqual(bootA.sessions);
    expect(listA.sessions.map((s) => s.gameSessionId)).toEqual([
      'sess-point-1',
      'sess-shared-inline',
      'sess-priv-raw',
    ]);

    // userB には共有対局1件のみ可視
    const listB = (await (
      await callApi('GET', '/api/v1/sessions', undefined, userB.accessToken)
    ).json()) as { sessions: BootstrapSessionItem[] };
    expect(listB.sessions.map((s) => s.gameSessionId)).toEqual(['sess-shared-inline']);
  });

  it('半荘追加・編集・削除（昇順1件ずつ連番再採番＋ON UPDATE CASCADE）と楽観ロック競合 409（最新スナップショット同梱）・冪等再送を厳格実行する', async () => {
    const userA = await registerUser('hg-a', '太郎');
    const userB = await registerUser('hg-b', '花子');
    await insertFriendRelation(userA.userId, userB.userId, 'ACCEPTED');
    await createGuest(userA.accessToken, 'g-1', 'ゲスト一');
    await createGuest(userA.accessToken, 'g-2', 'ゲスト二');
    await createRule(userA.accessToken, 'rule-1030');

    const createRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-create-hg',
        gameSessionId: 'sess-hg',
        gameDate: '2026-04-03',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-1030',
        pointRateAmount: 50,
        chipRateAmount: 100,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'USER', userId: userB.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
        ],
      },
      userA.accessToken,
    );
    expect(createRes.status).toBe(201);

    // 素点合計不一致・非トビへの飛ばし相手指定は 400
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-hg/mutations',
          {
            mutationId: 'm-bad-sum',
            baseVersion: 1,
            commandType: 'ADD_HALF_GAME',
            payload: {
              halfGameId: 'hg-bad',
              entries: [
                { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 40000 },
                { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000 },
                { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000 },
                { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 11000 },
              ],
            },
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(400);

    const nonBustedTobiRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-hg/mutations',
      {
        mutationId: 'm-bad-non-busted-tobi',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-bad-tobi',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 40000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000 },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 10000, tobiTargetSlotNo: 1 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(nonBustedTobiRes.status).toBe(400);
    expect(((await nonBustedTobiRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_TOBI_TARGET',
    );

    // 半荘3件追加（userA・userB 双方から共同入力）
    const add1 = await callApi(
      'POST',
      '/api/v1/sessions/sess-hg/mutations',
      {
        mutationId: 'm-add-1',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 45000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 25000 },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 0 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(add1.status).toBe(200);
    const add1Body = (await add1.json()) as { lockVersion: number; session: BootstrapSessionItem };
    expect(add1Body.lockVersion).toBe(2);

    // 同一 mutationId 再送は冪等返却（lockVersion は 2 のまま増えない）
    const replayAdd1 = await callApi(
      'POST',
      '/api/v1/sessions/sess-hg/mutations',
      {
        mutationId: 'm-add-1',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 45000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 25000 },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 0 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(replayAdd1.status).toBe(200);
    expect(await replayAdd1.json()).toEqual(add1Body);

    // 古い baseVersion = 1 で userB が別 mutationId を送信 -> 409 Conflict + 最新スナップショット同梱
    const conflictRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-hg/mutations',
      {
        mutationId: 'm-stale-b',
        baseVersion: 1,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 100 },
      },
      userB.accessToken,
    );
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as {
      error: { code: string; details: { currentVersion: number; session: BootstrapSessionItem } };
    };
    expect(conflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(conflictBody.error.details.currentVersion).toBe(2);
    expect(conflictBody.error.details.session.halfGames).toHaveLength(1);

    // 半荘2・半荘3を追加（半荘3にトビ指定あり）
    const add2 = await callApi(
      'POST',
      '/api/v1/sessions/sess-hg/mutations',
      {
        mutationId: 'm-add-2',
        baseVersion: 2,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-2',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 20000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 40000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 25000 },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 15000 },
          ],
        },
      },
      userB.accessToken,
    );
    expect(add2.status).toBe(200);

    const add3 = await callApi(
      'POST',
      '/api/v1/sessions/sess-hg/mutations',
      {
        mutationId: 'm-add-3',
        baseVersion: 3,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-3',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 52000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 28000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 22000 },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: -2000, tobiTargetSlotNo: 1 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(add3.status).toBe(200);

    // UPDATE_HALF_GAME で hg-2 を編集（T_HALF_GAME.LOCK_VERSION = 2）
    const upd2 = await callApi(
      'POST',
      '/api/v1/sessions/sess-hg/mutations',
      {
        mutationId: 'm-upd-2',
        baseVersion: 4,
        commandType: 'UPDATE_HALF_GAME',
        payload: {
          halfGameId: 'hg-2',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 25000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 25000 },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 15000 },
          ],
        },
      },
      userB.accessToken,
    );
    expect(upd2.status).toBe(200);
    const upd2Body = (await upd2.json()) as { lockVersion: number; session: BootstrapSessionItem };
    expect(upd2Body.lockVersion).toBe(5);
    expect(upd2Body.session.halfGames[1]!.lockVersion).toBe(2);

    // DELETE_HALF_GAME で先頭 hg-1 を削除 -> hg-2 が #1、hg-3 が #2 へ昇順再採番され ON UPDATE CASCADE で明細も連動すること
    const del1 = await callApi(
      'POST',
      '/api/v1/sessions/sess-hg/mutations',
      {
        mutationId: 'm-del-1',
        baseVersion: 5,
        commandType: 'DELETE_HALF_GAME',
        payload: { halfGameId: 'hg-1' },
      },
      userA.accessToken,
    );
    expect(del1.status).toBe(200);
    const del1Body = (await del1.json()) as { lockVersion: number; session: BootstrapSessionItem };
    expect(del1Body.lockVersion).toBe(6);
    expect(del1Body.session.halfGames.map((g) => ({ no: g.halfGameNo, id: g.halfGameId }))).toEqual([
      { no: 1, id: 'hg-2' },
      { no: 2, id: 'hg-3' },
    ]);
    // カスケード後の #2（hg-3）のトビ指定明細が欠損なく維持されていること
    expect(del1Body.session.halfGames[1]!.entries.find((e) => e.slotNo === 4)).toEqual({
      slotNo: 4,
      tiePriorityOrder: 3,
      rawScoreAmount: -2000,
      directPointTenth: null,
      tobiTargetSlotNo: 1,
      yakitori: false,
    });
  });

  it('RULE-00100-015（src/domain 共有計算）による移動完了の同一ペア・同一金額維持と変化/不一致抑止クリア、およびチップ・場代・換算・移動完了切替を制御する', async () => {
    const userA = await registerUser('settle-a', '精算太郎');
    await createGuest(userA.accessToken, 'g-1', 'ゲスト一');
    await createGuest(userA.accessToken, 'g-2', 'ゲスト二');
    await createGuest(userA.accessToken, 'g-3', 'ゲスト三');

    // ポイント入力対局を作成（rate = 100, chipPrice = 100, equal）
    const createRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-settle-create',
        gameSessionId: 'sess-settle',
        gameDate: '2026-04-03',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 100,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
        ],
      },
      userA.accessToken,
    );
    expect(createRes.status).toBe(201);

    // point 対局での tobiTargetSlotNo / yakitori 指定は 400 拒否
    const pointTobiBad = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-point-bad-tobi',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-point-bad-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 300 },
            { slotNo: 2, tiePriorityOrder: 1, directPointTenth: 100 },
            { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -100 },
            { slotNo: 4, tiePriorityOrder: 3, directPointTenth: -300, tobiTargetSlotNo: 1 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(pointTobiBad.status).toBe(400);
    expect(((await pointTobiBad.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_TOBI_TARGET',
    );

    const pointYakiBad = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-point-bad-yaki',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-point-bad-2',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 300 },
            { slotNo: 2, tiePriorityOrder: 1, directPointTenth: 100 },
            { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -100 },
            { slotNo: 4, tiePriorityOrder: 3, directPointTenth: -300, yakitori: true },
          ],
        },
      },
      userA.accessToken,
    );
    expect(pointYakiBad.status).toBe(400);
    expect(((await pointYakiBad.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_HALF_GAME_ENTRIES',
    );

    // 半荘1: slot1=+30pt (+3000P), slot2=+10pt (+1000P), slot3=-10pt (-1000P), slot4=-30pt (-3000P)
    // 最小移動明細は (4->1: 3000P), (3->2: 1000P) の2件になる
    const addHg = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-settle-hg1',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-s1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 300 },
            { slotNo: 2, tiePriorityOrder: 1, directPointTenth: 100 },
            { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -100 },
            { slotNo: 4, tiePriorityOrder: 3, directPointTenth: -300 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(addHg.status).toBe(200);

    // 存在しない移動ペア (3->1) の完了切替は 400
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-settle/mutations',
          {
            mutationId: 'm-toggle-bad',
            baseVersion: 2,
            commandType: 'TOGGLE_SETTLED_TRANSFER',
            payload: { fromSlotNo: 3, toSlotNo: 1 },
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(400);

    // (4->1: 3000P) と (3->2: 1000P) の両方を完了にする
    const t1 = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-toggle-1',
        baseVersion: 2,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 4, toSlotNo: 1 },
      },
      userA.accessToken,
    );
    expect(t1.status).toBe(200);
    clock.advanceSeconds(60);

    const t2 = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-toggle-2',
        baseVersion: 3,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 3, toSlotNo: 2 },
      },
      userA.accessToken,
    );
    expect(t2.status).toBe(200);
    const t2Body = (await t2.json()) as { session: BootstrapSessionItem };
    expect(t2Body.session.settledTransfers).toHaveLength(2);
    const original4to1Completed = t2Body.session.settledTransfers.find(
      (t) => t.fromSlotNo === 4 && t.toSlotNo === 1,
    )!.completedDatetime;

    // チップ更新: slot2=+5, slot3=-5 (+500P / -500P)
    // 差引: slot1=+3000, slot2=+1500, slot3=-1500, slot4=-3000
    // 最小移動明細は (4->1: 3000P [金額・ペア不変→維持]) と (3->2: 1500P [金額変化→クリア]) になる！
    const chipOk = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-chip-partial',
        baseVersion: 4,
        commandType: 'UPDATE_CHIPS',
        payload: {
          participants: [
            { slotNo: 1, chipDeltaCount: 0 },
            { slotNo: 2, chipDeltaCount: 5 },
            { slotNo: 3, chipDeltaCount: -5 },
            { slotNo: 4, chipDeltaCount: 0 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(chipOk.status).toBe(200);
    const chipOkBody = (await chipOk.json()) as { session: BootstrapSessionItem };
    expect(chipOkBody.session.settledTransfers).toEqual([
      {
        fromSlotNo: 4,
        toSlotNo: 1,
        transferAmount: 3000,
        completedDatetime: original4to1Completed,
      },
    ]);

    // 場代立替マイナス（場代総額 < 0P）で不一致抑止 -> 残存していた (4->1) もクリアされ、完了切替は 400 TRANSFER_SUPPRESSED
    const negFee = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-neg-fee',
        baseVersion: 5,
        commandType: 'UPDATE_TABLE_FEES',
        payload: {
          participants: [{ slotNo: 1, tableFeePaidAmount: -1000 }],
        },
      },
      userA.accessToken,
    );
    expect(negFee.status).toBe(200);
    const negFeeBody = (await negFee.json()) as { session: BootstrapSessionItem };
    expect(negFeeBody.session.settledTransfers).toEqual([]);

    const suppressedToggle = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-toggle-suppressed',
        baseVersion: 6,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 4, toSlotNo: 1 },
      },
      userA.accessToken,
    );
    expect(suppressedToggle.status).toBe(400);
    expect(((await suppressedToggle.json()) as { error: { code: string } }).error.code).toBe(
      'TRANSFER_SUPPRESSED',
    );

    // 場代立替を正へ戻し、manual 方式＋一致する手動負担へ変更後、完了切替 ON -> OFF が正常動作すること
    const fixFee = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-fix-fee',
        baseVersion: 6,
        commandType: 'UPDATE_TABLE_FEES',
        payload: {
          tableFeeSplitType: 'manual',
          participants: [
            { slotNo: 1, tableFeePaidAmount: 4000, manualTableFeeAmount: 1000 },
            { slotNo: 2, tableFeePaidAmount: 0, manualTableFeeAmount: 1000 },
            { slotNo: 3, tableFeePaidAmount: 0, manualTableFeeAmount: 1000 },
            { slotNo: 4, tableFeePaidAmount: 0, manualTableFeeAmount: 1000 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(fixFee.status).toBe(200);

    // 差引: slot1=+6000, slot2=+500, slot3=-2500, slot4=-4000 -> (4->1: 4000), (3->1: 2000), (3->2: 500)
    const toggleOn = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-toggle-on',
        baseVersion: 7,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 4, toSlotNo: 1 },
      },
      userA.accessToken,
    );
    expect(toggleOn.status).toBe(200);
    expect(
      ((await toggleOn.json()) as { session: BootstrapSessionItem }).session.settledTransfers,
    ).toHaveLength(1);

    const toggleOff = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-toggle-off',
        baseVersion: 8,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 4, toSlotNo: 1 },
      },
      userA.accessToken,
    );
    expect(toggleOff.status).toBe(200);
    expect(
      ((await toggleOff.json()) as { session: BootstrapSessionItem }).session.settledTransfers,
    ).toHaveLength(0);

    // 再度完了にしてから UPDATE_RATES で換算を変更すると移動金額が変化し RULE-00100-015 で完了がクリアされること
    const toggleAgain = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-toggle-again',
        baseVersion: 9,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 4, toSlotNo: 1 },
      },
      userA.accessToken,
    );
    expect(toggleAgain.status).toBe(200);
    expect(
      ((await toggleAgain.json()) as { session: BootstrapSessionItem }).session.settledTransfers,
    ).toHaveLength(1);

    const updateRates = await callApi(
      'POST',
      '/api/v1/sessions/sess-settle/mutations',
      {
        mutationId: 'm-update-rates',
        baseVersion: 10,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 200, chipRateAmount: 100 },
      },
      userA.accessToken,
    );
    expect(updateRates.status).toBe(200);
    const updateRatesBody = (await updateRates.json()) as { session: BootstrapSessionItem };
    expect(updateRatesBody.session.pointRateAmount).toBe(200);
    expect(updateRatesBody.session.settledTransfers).toEqual([]);
  });

  it('UPDATE_SETTINGS の半荘あり時入力方式変更・持ち点変更禁止、実績保持メンバー除外禁止、SHARED 再判定、および DELETE_SESSION 連動と STATE-T_GAME_SESSION-003〜006 を厳格実行する', async () => {
    const userA = await registerUser('set-a', '設定太郎');
    const userB = await registerUser('set-b', '共有花子');
    const userC = await registerUser('set-c', '第三者三郎');
    await insertFriendRelation(userA.userId, userB.userId, 'ACCEPTED');
    await createGuest(userA.accessToken, 'g-1', 'ゲスト一');
    await createGuest(userA.accessToken, 'g-2', 'ゲスト二');
    await createGuest(userA.accessToken, 'g-3', 'ゲスト三');
    await createGuest(userA.accessToken, 'g-4', 'ゲスト四');
    await createRule(userA.accessToken, 'rule-25k', { startPoints: 25000, returnPoints: 30000 });
    await createRule(userA.accessToken, 'rule-30k', { startPoints: 30000, returnPoints: 30000 });

    // 1. 0半荘の PRIVATE 対局（5人: userA + g-1..g-4）を作成
    const createRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-set-create',
        gameSessionId: 'sess-settings',
        gameDate: '2026-04-03',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-25k',
        pointRateAmount: 50,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
          { participantType: 'GUEST', guestPlayerId: 'g-4' },
        ],
      },
      userA.accessToken,
    );
    expect(createRes.status).toBe(201);

    // 2. 0半荘時に UPDATE_SETTINGS でフレンド userB を追加（g-4 除外）-> PRIVATE から SHARED へ遷移
    const promoteShared = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-set-shared',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          memoText: '共有化',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'g-1' },
            { participantType: 'GUEST', guestPlayerId: 'g-2' },
            { participantType: 'GUEST', guestPlayerId: 'g-3' },
            { participantType: 'USER', userId: userB.userId },
          ],
        },
      },
      userA.accessToken,
    );
    expect(promoteShared.status).toBe(200);
    const sharedSession = (
      (await promoteShared.json()) as { session: BootstrapSessionItem }
    ).session;
    expect(sharedSession.shareScopeType).toBe('SHARED');
    expect(sharedSession.participants.find((p) => p.userId === userB.userId)?.slotNo).toBe(5);

    // 2b. SHARED 参加者の userB（作成者でないメンバー）も対局設定更新（作成者の計算ルール・ゲスト維持）を実行できること
    const sharedMemoEditByB = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-set-by-b',
        baseVersion: 2,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          memoText: '共有メンバーB更新',
          scoringRuleId: 'rule-25k',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', ownerUserId: userA.userId, guestPlayerId: 'g-1' },
            { participantType: 'GUEST', ownerUserId: userA.userId, guestPlayerId: 'g-2' },
            { participantType: 'GUEST', ownerUserId: userA.userId, guestPlayerId: 'g-3' },
            { participantType: 'USER', userId: userB.userId },
          ],
        },
      },
      userB.accessToken,
    );
    expect(sharedMemoEditByB.status).toBe(200);
    expect(
      ((await sharedMemoEditByB.json()) as { session: BootstrapSessionItem }).session.memoText,
    ).toBe('共有メンバーB更新');

    // 3. 半荘を1件追加（slot 1, 2, 3, 4 が出場、slot 5 userB は抜け番）
    const addHg = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-set-hg1',
        baseVersion: 3,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-set-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 40000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000 },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 10000 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(addHg.status).toBe(200);

    // 4. 半荘登録済みでの入力方式変更（raw -> point）は 400 INPUT_MODE_CHANGE_FORBIDDEN
    const badMode = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-bad-mode',
        baseVersion: 4,
        commandType: 'UPDATE_SETTINGS',
        payload: { gameDate: '2026-04-04', inputModeType: 'point' },
      },
      userA.accessToken,
    );
    expect(badMode.status).toBe(400);
    expect(((await badMode.json()) as { error: { code: string } }).error.code).toBe(
      'INPUT_MODE_CHANGE_FORBIDDEN',
    );

    // 5. 半荘登録済みでの持ち点変更（25000 -> 30000）は 400 START_SCORE_CHANGE_FORBIDDEN
    const badStart = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-bad-start',
        baseVersion: 4,
        commandType: 'UPDATE_SETTINGS',
        payload: { gameDate: '2026-04-04', scoringRuleId: 'rule-30k' },
      },
      userA.accessToken,
    );
    expect(badStart.status).toBe(400);
    expect(((await badStart.json()) as { error: { code: string } }).error.code).toBe(
      'START_SCORE_CHANGE_FORBIDDEN',
    );

    // 6. 半荘参加実績のある slot 4（g-3）除外は 400 PARTICIPANT_HAS_ACTIVITY
    const badRemove = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-bad-remove',
        baseVersion: 4,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'g-1' },
            { participantType: 'GUEST', guestPlayerId: 'g-2' },
            { participantType: 'USER', userId: userB.userId },
          ],
        },
      },
      userA.accessToken,
    );
    expect(badRemove.status).toBe(400);
    expect(((await badRemove.json()) as { error: { code: string } }).error.code).toBe(
      'PARTICIPANT_HAS_ACTIVITY',
    );

    // 7. 閲覧共有（PUBLIC_ENABLED_FLG = 1）および OPEN 招待を登録したうえで userB が DELETE_SESSION を実行
    const nowIso = clock.now().toIsoString();
    await gateway.executeBatch([
      {
        sql: `INSERT INTO T_SESSION_PUBLIC_SHARE (
                GAME_SESSION_ID, PUBLIC_TOKEN, PUBLIC_ENABLED_FLG,
                TOKEN_ROTATED_DATETIME, EXPIRES_DATETIME, LOCK_VERSION,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES ('sess-settings', 'public-token-12345678901234', 1, ?, NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_SESSION_INVITE (
                INVITE_TOKEN_HASH, GAME_SESSION_ID, PARTICIPANT_SLOT_NO,
                ISSUED_USER_ID, INVITE_STATUS, CLAIMED_USER_ID,
                EXPIRES_DATETIME, CLAIMED_DATETIME, LOCK_VERSION,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES ('invite-hash-open-1', 'sess-settings', 2, ?, 'OPEN', NULL, '2026-04-05T10:00:00.000Z', NULL, 1, ?, ?)`,
        bindings: [userA.userId, nowIso, nowIso],
      },
    ]);

    const delRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-delete-session-1',
        baseVersion: 4,
        commandType: 'DELETE_SESSION',
      },
      userB.accessToken,
    );
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as {
      mutationId: string;
      commandType: string;
      deleted: boolean;
      gameSessionId: string;
      sessionStatus: string;
      lockVersion: number;
      deletedDatetime: string;
    };
    expect(delBody).toEqual({
      mutationId: 'm-delete-session-1',
      commandType: 'DELETE_SESSION',
      deleted: true,
      gameSessionId: 'sess-settings',
      sessionStatus: 'DELETED',
      lockVersion: 5,
      deletedDatetime: nowIso,
    });

    // DB 連動確認: SESSION_STATUS = DELETED, PUBLIC_ENABLED_FLG = 0, INVITE_STATUS = REVOKED
    const dbCheck = await gateway.queryFirst<{
      SESSION_STATUS: string;
      DELETED_USER_ID: string;
      PUBLIC_ENABLED_FLG: number;
      INVITE_STATUS: string;
    }>(
      `SELECT s.SESSION_STATUS, s.DELETED_USER_ID, ps.PUBLIC_ENABLED_FLG, inv.INVITE_STATUS
         FROM T_GAME_SESSION s
        INNER JOIN T_SESSION_PUBLIC_SHARE ps ON ps.GAME_SESSION_ID = s.GAME_SESSION_ID
        INNER JOIN T_SESSION_INVITE inv ON inv.GAME_SESSION_ID = s.GAME_SESSION_ID
        WHERE s.GAME_SESSION_ID = 'sess-settings'`,
    );
    expect(dbCheck).toEqual({
      SESSION_STATUS: 'DELETED',
      DELETED_USER_ID: userB.userId,
      PUBLIC_ENABLED_FLG: 0,
      INVITE_STATUS: 'REVOKED',
    });

    // 8. STATE-T_GAME_SESSION-004〜006 検証
    // 同一 mutationId 再送は冪等 200
    const delReplay = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-delete-session-1',
        baseVersion: 4,
        commandType: 'DELETE_SESSION',
      },
      userB.accessToken,
    );
    expect(delReplay.status).toBe(200);
    expect(await delReplay.json()).toEqual(delBody);

    // 別 mutationId の再削除は 409 Conflict（STATE-T_GAME_SESSION-005）
    const delAgain = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-delete-session-2',
        baseVersion: 5,
        commandType: 'DELETE_SESSION',
      },
      userA.accessToken,
    );
    expect(delAgain.status).toBe(409);
    expect(((await delAgain.json()) as { error: { code: string } }).error.code).toBe(
      'SESSION_ALREADY_DELETED',
    );

    // DELETED 対局への更新は 410 Gone（STATE-T_GAME_SESSION-004）
    const editDeleted = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-edit-deleted',
        baseVersion: 5,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 100 },
      },
      userA.accessToken,
    );
    expect(editDeleted.status).toBe(410);
    expect(((await editDeleted.json()) as { error: { code: string } }).error.code).toBe(
      'SESSION_DELETED',
    );

    // DELETED 対局の GET は参加メンバーへ 410 Gone、未参加第三者へ 403 Forbidden
    expect(
      (await callApi('GET', '/api/v1/sessions/sess-settings', undefined, userA.accessToken)).status,
    ).toBe(410);
    expect(
      (await callApi('GET', '/api/v1/sessions/sess-settings', undefined, userC.accessToken)).status,
    ).toBe(403);

    // ACTIVE 復帰要求は 403 Forbidden（STATE-T_GAME_SESSION-006）
    const restoreReq = await callApi(
      'POST',
      '/api/v1/sessions/sess-settings/mutations',
      {
        mutationId: 'm-restore-deleted',
        baseVersion: 5,
        commandType: 'RESTORE_SESSION',
      },
      userA.accessToken,
    );
    expect(restoreReq.status).toBe(403);
    expect(((await restoreReq.json()) as { error: { code: string } }).error.code).toBe(
      'SESSION_RESTORE_FORBIDDEN',
    );

    // 一覧および bootstrap からも除外されていること
    expect(
      (
        (await (
          await callApi('GET', '/api/v1/sessions', undefined, userA.accessToken)
        ).json()) as { sessions: unknown[] }
      ).sessions,
    ).toHaveLength(0);
    expect(
      (
        (await (
          await callApi('GET', '/api/v1/sessions', undefined, userB.accessToken)
        ).json()) as { sessions: unknown[] }
      ).sessions,
    ).toHaveLength(0);
  });

  it('UPDATE_SETTINGS の回帰検証: 他者ゲスト 403・SHARED 維持(WITHDRAWN/他者ゲスト)・USER 0名化/作成者不在 400・除外枠の T_SETTLED_TRANSFER/T_SESSION_INVITE 削除と同枠再利用・0半荘 raw<->point 切替・memoText 省略時維持を制御する', async () => {
    const userA = await registerUser('reg-a', '回帰太郎');
    const userB = await registerUser('reg-b', '回帰花子');
    await insertFriendRelation(userA.userId, userB.userId, 'ACCEPTED');
    await createGuest(userA.accessToken, 'g-a1', 'ゲストA1');
    await createGuest(userA.accessToken, 'g-a2', 'ゲストA2');
    await createGuest(userA.accessToken, 'g-a3', 'ゲストA3');
    await createGuest(userA.accessToken, 'g-a4', 'ゲストA4');
    await createGuest(userA.accessToken, 'g-a5', 'ゲストA5');
    await createGuest(userB.accessToken, 'g-b1', 'ゲストB1');
    await createRule(userA.accessToken, 'rule-reg', { startPoints: 25000, returnPoints: 30000 });

    // 1. 0半荘 raw 対局（5人: userA + g-a1..g-a4、memoText 初期値あり）を作成
    const createRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-reg-create',
        gameSessionId: 'sess-reg',
        gameDate: '2026-04-03',
        gameFormatType: 'FOUR_PLAYER',
        memoText: '保持すべきメモ',
        inputModeType: 'raw',
        scoringRuleId: 'rule-reg',
        pointRateAmount: 50,
        chipRateAmount: 0,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-a1' },
          { participantType: 'GUEST', guestPlayerId: 'g-a2' },
          { participantType: 'GUEST', guestPlayerId: 'g-a3' },
          { participantType: 'GUEST', guestPlayerId: 'g-a4' },
        ],
      },
      userA.accessToken,
    );
    expect(createRes.status).toBe(201);

    // 2. memoText 省略時は既存値が維持され、0半荘時の raw -> point -> raw 切替が成功すること
    const toPointRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg/mutations',
      {
        mutationId: 'm-reg-to-point',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          inputModeType: 'point',
        },
      },
      userA.accessToken,
    );
    expect(toPointRes.status).toBe(200);
    const toPointBody = (await toPointRes.json()) as { session: BootstrapSessionItem };
    expect(toPointBody.session.inputModeType).toBe('point');
    expect(toPointBody.session.scoringRuleId).toBeNull();
    expect(toPointBody.session.appliedRule).toBeNull();
    expect(toPointBody.session.memoText).toBe('保持すべきメモ');

    const backToRawRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg/mutations',
      {
        mutationId: 'm-reg-to-raw',
        baseVersion: 2,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          memoText: '',
          inputModeType: 'raw',
          scoringRuleId: 'rule-reg',
        },
      },
      userA.accessToken,
    );
    expect(backToRawRes.status).toBe(200);
    const backToRawBody = (await backToRawRes.json()) as { session: BootstrapSessionItem };
    expect(backToRawBody.session.inputModeType).toBe('raw');
    expect(backToRawBody.session.scoringRuleId).toBe('rule-reg');
    expect(backToRawBody.session.appliedRule?.startScoreAmount).toBe(25000);
    expect(backToRawBody.session.memoText).toBe('');

    // 3. equal 場代立替（slot 1 が 5000P 立替）により非活動枠 slot 5（g-a4）へ (5->1: 1000P) が発生
    //    slot 5 と slot 2 を移動完了にし、さらに slot 5 へ T_SESSION_INVITE を付与した状態で slot 5 を g-a5 へ入替（同枠再利用）
    const feeRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg/mutations',
      {
        mutationId: 'm-reg-fee',
        baseVersion: 3,
        commandType: 'UPDATE_TABLE_FEES',
        payload: {
          participants: [{ slotNo: 1, tableFeePaidAmount: 5000 }],
        },
      },
      userA.accessToken,
    );
    expect(feeRes.status).toBe(200);

    const settle5 = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg/mutations',
      {
        mutationId: 'm-reg-settle-5',
        baseVersion: 4,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 5, toSlotNo: 1 },
      },
      userA.accessToken,
    );
    expect(settle5.status).toBe(200);

    const settle2 = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg/mutations',
      {
        mutationId: 'm-reg-settle-2',
        baseVersion: 5,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 2, toSlotNo: 1 },
      },
      userA.accessToken,
    );
    expect(settle2.status).toBe(200);

    const nowIso = clock.now().toIsoString();
    await gateway.execute(
      `INSERT INTO T_SESSION_INVITE (
         INVITE_TOKEN_HASH, GAME_SESSION_ID, PARTICIPANT_SLOT_NO,
         ISSUED_USER_ID, INVITE_STATUS, CLAIMED_USER_ID,
         EXPIRES_DATETIME, CLAIMED_DATETIME, LOCK_VERSION,
         SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
       ) VALUES ('invite-slot5-hash', 'sess-reg', 5, ?, 'OPEN', NULL, '2026-04-05T10:00:00.000Z', NULL, 1, ?, ?)`,
      [userA.userId, nowIso, nowIso],
    );

    // slot 5 の g-a4 を除外し同時に g-a5 を追加（slot 5 再利用）: FK 違反せず、旧 slot 5 完了と招待が削除され、slot 2 完了のみ維持されること
    const swapSlot5Res = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg/mutations',
      {
        mutationId: 'm-reg-swap-slot5',
        baseVersion: 6,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'g-a1' },
            { participantType: 'GUEST', guestPlayerId: 'g-a2' },
            { participantType: 'GUEST', guestPlayerId: 'g-a3' },
            { participantType: 'GUEST', guestPlayerId: 'g-a5' },
          ],
        },
      },
      userA.accessToken,
    );
    expect(swapSlot5Res.status).toBe(200);
    const swapSlot5Body = (await swapSlot5Res.json()) as { session: BootstrapSessionItem };
    expect(swapSlot5Body.session.participants.find((p) => p.slotNo === 5)?.guestPlayerId).toBe(
      'g-a5',
    );
    expect(swapSlot5Body.session.settledTransfers).toHaveLength(1);
    expect(swapSlot5Body.session.settledTransfers[0]!.fromSlotNo).toBe(2);
    expect(swapSlot5Body.session.openInvites).toHaveLength(0);

    // 4. UPDATE_SETTINGS での登録済み他者ゲスト g-b1 追加は 403 FOREIGN_GUEST_FORBIDDEN
    const foreignGuestUpdateRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg/mutations',
      {
        mutationId: 'm-reg-foreign-guest',
        baseVersion: 7,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'g-a1' },
            { participantType: 'GUEST', guestPlayerId: 'g-a2' },
            { participantType: 'GUEST', guestPlayerId: 'g-a3' },
            { participantType: 'GUEST', ownerUserId: userB.userId, guestPlayerId: 'g-b1' },
          ],
        },
      },
      userA.accessToken,
    );
    expect(foreignGuestUpdateRes.status).toBe(403);
    expect(((await foreignGuestUpdateRes.json()) as { error: { code: string } }).error.code).toBe(
      'FOREIGN_GUEST_FORBIDDEN',
    );

    // 5. SHARED 対局（userA + userB + g-a1 + g-a2 + g-a3）での SHARED 維持・USER 0名化 400・作成者不在 400
    const createSharedRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-reg-shared-create',
        gameSessionId: 'sess-reg-shared',
        gameDate: '2026-04-04',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'USER', userId: userB.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-a1' },
          { participantType: 'GUEST', guestPlayerId: 'g-a2' },
          { participantType: 'GUEST', guestPlayerId: 'g-a3' },
        ],
      },
      userA.accessToken,
    );
    expect(createSharedRes.status).toBe(201);

    // SHARED で USER を 0名にする変更は 400 SHARED_SESSION_REQUIRES_USER
    const zeroUserRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg-shared/mutations',
      {
        mutationId: 'm-reg-zero-user',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          participants: [
            { participantType: 'GUEST', guestPlayerId: 'g-a1' },
            { participantType: 'GUEST', guestPlayerId: 'g-a2' },
            { participantType: 'GUEST', guestPlayerId: 'g-a3' },
            { participantType: 'GUEST', guestPlayerId: 'g-a4' },
          ],
        },
      },
      userA.accessToken,
    );
    expect(zeroUserRes.status).toBe(400);
    expect(((await zeroUserRes.json()) as { error: { code: string } }).error.code).toBe(
      'SHARED_SESSION_REQUIRES_USER',
    );

    // 作成者不在のまま他 USER（userB）1名のみにする変更は 400 CREATOR_PARTICIPATION_REQUIRED
    const dropCreatorRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg-shared/mutations',
      {
        mutationId: 'm-reg-drop-creator',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          participants: [
            { participantType: 'USER', userId: userB.userId },
            { participantType: 'GUEST', guestPlayerId: 'g-a1' },
            { participantType: 'GUEST', guestPlayerId: 'g-a2' },
            { participantType: 'GUEST', guestPlayerId: 'g-a3' },
          ],
        },
      },
      userA.accessToken,
    );
    expect(dropCreatorRes.status).toBe(400);
    expect(((await dropCreatorRes.json()) as { error: { code: string } }).error.code).toBe(
      'CREATOR_PARTICIPATION_REQUIRED',
    );

    // userB が自身の所有ゲスト g-b1 を追加後、userB が抜けても他者所有ゲストが残るため SHARED が維持されること
    const addUserBGuestRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg-shared/mutations',
      {
        mutationId: 'm-reg-add-gb1',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'USER', userId: userB.userId },
            { participantType: 'GUEST', ownerUserId: userA.userId, guestPlayerId: 'g-a1' },
            { participantType: 'GUEST', ownerUserId: userA.userId, guestPlayerId: 'g-a2' },
            { participantType: 'GUEST', ownerUserId: userA.userId, guestPlayerId: 'g-a3' },
            { participantType: 'GUEST', guestPlayerId: 'g-b1' },
          ],
        },
      },
      userB.accessToken,
    );
    expect(addUserBGuestRes.status).toBe(200);

    const keepForeignGuestRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg-shared/mutations',
      {
        mutationId: 'm-reg-keep-foreign-guest',
        baseVersion: 2,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'g-a1' },
            { participantType: 'GUEST', guestPlayerId: 'g-a2' },
            { participantType: 'GUEST', guestPlayerId: 'g-a3' },
            { participantType: 'GUEST', ownerUserId: userB.userId, guestPlayerId: 'g-b1' },
          ],
        },
      },
      userA.accessToken,
    );
    expect(keepForeignGuestRes.status).toBe(200);
    expect(
      ((await keepForeignGuestRes.json()) as { session: BootstrapSessionItem }).session
        .shareScopeType,
    ).toBe('SHARED');

    // WITHDRAWN 枠が存在する SHARED 対局で g-b1 を外し USER 1名（userA）になっても SHARED が維持されること
    await gateway.execute(
      `UPDATE T_GAME_PARTICIPANT
          SET PARTICIPANT_TYPE = 'WITHDRAWN',
              USER_ID = NULL,
              OWNER_USER_ID = NULL,
              GUEST_PLAYER_ID = NULL
        WHERE GAME_SESSION_ID = 'sess-reg-shared'
          AND PARTICIPANT_SLOT_NO = 6`,
    );
    const keepWithdrawnRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-reg-shared/mutations',
      {
        mutationId: 'm-reg-keep-withdrawn',
        baseVersion: 3,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'g-a1' },
            { participantType: 'GUEST', guestPlayerId: 'g-a2' },
            { participantType: 'WITHDRAWN', slotNo: 6 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(keepWithdrawnRes.status).toBe(200);
    expect(
      ((await keepWithdrawnRes.json()) as { session: BootstrapSessionItem }).session
        .shareScopeType,
    ).toBe('SHARED');
  });

  it('3人麻雀セット（THREE_PLAYER）対局の作成・場代初期方式・半荘3人/席順0〜2・APPLIED_UMA_4TH_TENTH NULL・ルール形式一致・0半荘形式変更可/半荘後禁止を制御する', async () => {
    const userA = await registerUser('sanma-a', '三麻太郎');
    const userB = await registerUser('sanma-b', '三麻花子');
    await insertFriendRelation(userA.userId, userB.userId, 'ACCEPTED');
    await createGuest(userA.accessToken, 'g-s1', 'ゲスト一');
    await createGuest(userA.accessToken, 'g-s2', 'ゲスト二');
    await createGuest(userA.accessToken, 'g-s3', 'ゲスト三');
    await createGuest(userA.accessToken, 'g-s4', 'ゲスト四');
    await createGuest(userA.accessToken, 'g-s5', 'ゲスト五');

    await createRule(userA.accessToken, 'rule-four-std');
    await createRule(userA.accessToken, 'rule-sanma-020', {
      name: '三麻定番 (0-20)',
      gameFormatType: 'THREE_PLAYER',
      startPoints: 35000,
      returnPoints: 40000,
      uma: [20, 0, -20, null],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'split',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: true,
    });

    // 1. 予約区分 FREE_SOLO・未知区分・null は 400 UNSUPPORTED_GAME_FORMAT で拒否
    for (const badFormat of ['FREE_SOLO', 'UNKNOWN', null]) {
      const badFmtRes = await callApi(
        'POST',
        '/api/v1/sessions',
        {
          mutationId: `m-sanma-badfmt-${String(badFormat)}`,
          gameDate: '2026-04-06',
          gameFormatType: badFormat,
          inputModeType: 'point',
          pointRateAmount: 100,
          chipRateAmount: 0,
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'g-s1' },
            { participantType: 'GUEST', guestPlayerId: 'g-s2' },
          ],
        },
        userA.accessToken,
      );
      expect(badFmtRes.status).toBe(400);
      expect(((await badFmtRes.json()) as { error: { code: string } }).error.code).toBe(
        'UNSUPPORTED_GAME_FORMAT',
      );
    }

    // 2. THREE_PLAYER の参加人数範囲外（2人・6人）は 400 INVALID_PARTICIPANTS で拒否
    for (const invalidParticipants of [
      [
        { participantType: 'USER', userId: userA.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-s1' },
      ],
      [
        { participantType: 'USER', userId: userA.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-s1' },
        { participantType: 'GUEST', guestPlayerId: 'g-s2' },
        { participantType: 'GUEST', guestPlayerId: 'g-s3' },
        { participantType: 'GUEST', guestPlayerId: 'g-s4' },
        { participantType: 'GUEST', guestPlayerId: 'g-s5' },
      ],
    ]) {
      const badCountRes = await callApi(
        'POST',
        '/api/v1/sessions',
        {
          mutationId: `m-sanma-cnt-${invalidParticipants.length}`,
          gameDate: '2026-04-06',
          gameFormatType: 'THREE_PLAYER',
          inputModeType: 'point',
          pointRateAmount: 100,
          chipRateAmount: 0,
          participants: invalidParticipants,
        },
        userA.accessToken,
      );
      expect(badCountRes.status).toBe(400);
      expect(((await badCountRes.json()) as { error: { code: string } }).error.code).toBe(
        'INVALID_PARTICIPANTS',
      );
    }

    // 3. ルール形式不一致（THREE_PLAYER 対局に FOUR_PLAYER ルール、および FOUR_PLAYER 対局に THREE_PLAYER ルール）は 400 RULE_GAME_FORMAT_MISMATCH で拒否
    const mismatchSanmaToFour = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-sanma-mismatch-1',
        gameDate: '2026-04-06',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-four-std',
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-s1' },
          { participantType: 'GUEST', guestPlayerId: 'g-s2' },
        ],
      },
      userA.accessToken,
    );
    expect(mismatchSanmaToFour.status).toBe(400);
    expect(((await mismatchSanmaToFour.json()) as { error: { code: string } }).error.code).toBe(
      'RULE_GAME_FORMAT_MISMATCH',
    );

    const mismatchFourToSanma = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-sanma-mismatch-2',
        gameDate: '2026-04-06',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-sanma-020',
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-s1' },
          { participantType: 'GUEST', guestPlayerId: 'g-s2' },
          { participantType: 'GUEST', guestPlayerId: 'g-s3' },
        ],
      },
      userA.accessToken,
    );
    expect(mismatchFourToSanma.status).toBe(400);
    expect(((await mismatchFourToSanma.json()) as { error: { code: string } }).error.code).toBe(
      'RULE_GAME_FORMAT_MISMATCH',
    );

    // 4. THREE_PLAYER 3人固定対局（場代割り勘方式省略 -> equal）作成と APPLIED_UMA_4TH_TENTH IS NULL 確認
    const createFixed3 = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-sanma-create-3',
        gameSessionId: 'sess-sanma-3',
        gameDate: '2026-04-06',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-sanma-020',
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-s1' },
          { participantType: 'GUEST', guestPlayerId: 'g-s2' },
        ],
      },
      userA.accessToken,
    );
    expect(createFixed3.status).toBe(201);
    const fixed3 = ((await createFixed3.json()) as { session: BootstrapSessionItem }).session;
    expect(fixed3.gameFormatType).toBe('THREE_PLAYER');
    expect(fixed3.tableFeeSplitType).toBe('equal');
    expect(fixed3.appliedRule?.uma1stTenth).toBe(200);
    expect(fixed3.appliedRule?.uma2ndTenth).toBe(0);
    expect(fixed3.appliedRule?.uma3rdTenth).toBe(-200);
    expect(fixed3.appliedRule?.uma4thTenth).toBeNull();
    const dbUma4 = await gateway.queryFirst<{ APPLIED_UMA_4TH_TENTH: number | null }>(
      `SELECT APPLIED_UMA_4TH_TENTH FROM T_GAME_SESSION WHERE GAME_SESSION_ID = 'sess-sanma-3'`,
    );
    expect(dbUma4?.APPLIED_UMA_4TH_TENTH).toBeNull();

    // 5. THREE_PLAYER 4人回し（場代割り勘方式省略 -> games）作成
    const createRotate4 = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-sanma-create-4',
        gameSessionId: 'sess-sanma-4',
        gameDate: '2026-04-06',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-sanma-020',
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'USER', userId: userB.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-s1' },
          { participantType: 'GUEST', guestPlayerId: 'g-s2' },
        ],
      },
      userA.accessToken,
    );
    expect(createRotate4.status).toBe(201);
    const rotate4 = ((await createRotate4.json()) as { session: BootstrapSessionItem }).session;
    expect(rotate4.gameFormatType).toBe('THREE_PLAYER');
    expect(rotate4.tableFeeSplitType).toBe('games');
    expect(rotate4.shareScopeType).toBe('SHARED');

    // 6. 0半荘時 UPDATE_SETTINGS: THREE_PLAYER(4人) -> FOUR_PLAYER(4人) -> THREE_PLAYER(4人) の形式変更がルール整合付きで成功し、不整合は拒否
    // 6a. 0半荘でルールを変えず形式だけ FOUR_PLAYER へ変更しようとすると RULE_GAME_FORMAT_MISMATCH
    const badSwitchRuleMismatch = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-switch-bad-rule',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          gameFormatType: 'FOUR_PLAYER',
        },
      },
      userA.accessToken,
    );
    expect(badSwitchRuleMismatch.status).toBe(400);
    expect(((await badSwitchRuleMismatch.json()) as { error: { code: string } }).error.code).toBe(
      'RULE_GAME_FORMAT_MISMATCH',
    );

    // 6b. 0半荘の3人固定対局を参加者変更なしで FOUR_PLAYER へ変更しようとすると 3人 < 4人 で INVALID_PARTICIPANTS
    const badSwitchParticipantCount = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-3/mutations',
      {
        mutationId: 'm-sanma-switch-bad-cnt',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          gameFormatType: 'FOUR_PLAYER',
          scoringRuleId: 'rule-four-std',
        },
      },
      userA.accessToken,
    );
    expect(badSwitchParticipantCount.status).toBe(400);
    expect(
      ((await badSwitchParticipantCount.json()) as { error: { code: string } }).error.code,
    ).toBe('INVALID_PARTICIPANTS');

    // 6c. 0半荘の4人回し対局を FOUR_PLAYER + 4人用ルールへ変更成功 -> 再び THREE_PLAYER + 3人用ルールへ戻す
    const switchToFour = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-to-four',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          gameFormatType: 'FOUR_PLAYER',
          scoringRuleId: 'rule-four-std',
        },
      },
      userA.accessToken,
    );
    expect(switchToFour.status).toBe(200);
    const switchedFour = ((await switchToFour.json()) as { session: BootstrapSessionItem }).session;
    expect(switchedFour.gameFormatType).toBe('FOUR_PLAYER');
    expect(switchedFour.appliedRule?.uma4thTenth).toBe(-300);

    const switchBackThree = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-four-back-sanma',
        baseVersion: 2,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          gameFormatType: 'THREE_PLAYER',
          scoringRuleId: 'rule-sanma-020',
        },
      },
      userA.accessToken,
    );
    expect(switchBackThree.status).toBe(200);
    const backThree = ((await switchBackThree.json()) as { session: BootstrapSessionItem }).session;
    expect(backThree.gameFormatType).toBe('THREE_PLAYER');
    expect(backThree.appliedRule?.uma4thTenth).toBeNull();

    // 7. 半荘登録制約検証（4人明細拒否・席順3拒否・素点合計 != 35000*3 拒否・正常3人明細登録）
    const badEntries4 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-hg-bad4',
        baseVersion: 3,
        commandType: 'ADD_HALF_GAME',
        payload: {
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 40000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000 },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 15000 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(badEntries4.status).toBe(400);

    const badSeatOrder3 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-hg-badseat',
        baseVersion: 3,
        commandType: 'ADD_HALF_GAME',
        payload: {
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 50000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000 },
            { slotNo: 3, tiePriorityOrder: 3, rawScoreAmount: 20000 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(badSeatOrder3.status).toBe(400);
    expect(((await badSeatOrder3.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_TIE_PRIORITY_ORDER',
    );

    const badRawSum = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-hg-badsum',
        baseVersion: 3,
        commandType: 'ADD_HALF_GAME',
        payload: {
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 50000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 15000 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(badRawSum.status).toBe(400);
    expect(((await badRawSum.json()) as { error: { code: string } }).error.code).toBe(
      'RAW_SCORE_SUM_MISMATCH',
    );

    // 正常半荘登録（slot 1: 50000, slot 2: 35000, slot 3: 20000, slot 4: 抜け番）
    const addHg1 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-hg-1',
        baseVersion: 3,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-sanma-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 50000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(addHg1.status).toBe(200);
    const afterHg1 = ((await addHg1.json()) as { session: BootstrapSessionItem }).session;
    expect(afterHg1.halfGames).toHaveLength(1);
    expect(afterHg1.halfGames[0]?.entries).toHaveLength(3);

    // 8. 場代設定 + 最小移動明細の完了トグル（slot 3 -> slot 1: 5000P, slot 2 -> slot 1: 1500P）
    const setFees = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-fee-1',
        baseVersion: 4,
        commandType: 'UPDATE_TABLE_FEES',
        payload: {
          participants: [{ slotNo: 1, tableFeePaidAmount: 3000 }],
        },
      },
      userA.accessToken,
    );
    expect(setFees.status).toBe(200);

    const toggleTransfer = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-toggle-1',
        baseVersion: 5,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 3, toSlotNo: 1 },
      },
      userA.accessToken,
    );
    expect(toggleTransfer.status).toBe(200);
    const afterToggle = ((await toggleTransfer.json()) as { session: BootstrapSessionItem }).session;
    expect(afterToggle.settledTransfers).toHaveLength(1);
    expect(afterToggle.settledTransfers[0]?.transferAmount).toBe(5000);

    // 9. 1半荘登録後は対局形式変更・入力方式変更とも 400 で禁止
    const forbidFormatChange = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-forbid-fmt',
        baseVersion: 6,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          gameFormatType: 'FOUR_PLAYER',
          scoringRuleId: 'rule-four-std',
        },
      },
      userA.accessToken,
    );
    expect(forbidFormatChange.status).toBe(400);
    expect(((await forbidFormatChange.json()) as { error: { code: string } }).error.code).toBe(
      'GAME_FORMAT_CHANGE_FORBIDDEN',
    );

    const forbidModeChange = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-4/mutations',
      {
        mutationId: 'm-sanma-forbid-mode',
        baseVersion: 6,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          inputModeType: 'point',
        },
      },
      userA.accessToken,
    );
    expect(forbidModeChange.status).toBe(400);
    expect(((await forbidModeChange.json()) as { error: { code: string } }).error.code).toBe(
      'INPUT_MODE_CHANGE_FORBIDDEN',
    );
  });

  it('3人麻雀セットの5人上限・baseRule形式不一致拒否・point入力・トビ/箱下なし/焼き鳥/同点処理・半荘編集削除・RULE-00100-015・participants同時形式変更を網羅検証する', async () => {
    const userA = await registerUser('sanma-ext-a', '三麻詳細太郎');
    await createGuest(userA.accessToken, 'gs-1', '三麻G1');
    await createGuest(userA.accessToken, 'gs-2', '三麻G2');
    await createGuest(userA.accessToken, 'gs-3', '三麻G3');
    await createGuest(userA.accessToken, 'gs-4', '三麻G4');
    await createGuest(userA.accessToken, 'gs-5', '三麻G5');

    await createRule(userA.accessToken, 'rule-ext-four');
    await createRule(userA.accessToken, 'rule-ext-sanma', {
      name: '三麻盛り盛り',
      gameFormatType: 'THREE_PLAYER',
      startPoints: 35000,
      returnPoints: 40000,
      uma: [20, 0, -20, null],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'seat',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: false,
      yakitoriEnabled: true,
      yakitoriPenalty: 10,
      yakitoriMode: 'top',
    });

    // 1. baseRule の gameFormatType 省略は 400 UNSUPPORTED_GAME_FORMAT、異形式指定は 400 RULE_GAME_FORMAT_MISMATCH
    const baseRuleMissingFormat = createRuleInput({ uma: [20, 0, -20, null] });
    delete (baseRuleMissingFormat as Record<string, unknown>).gameFormatType;
    const resBaseMissing = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-ext-base-missing',
        gameDate: '2026-04-06',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'raw',
        baseRule: baseRuleMissingFormat,
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'gs-1' },
          { participantType: 'GUEST', guestPlayerId: 'gs-2' },
        ],
      },
      userA.accessToken,
    );
    expect(resBaseMissing.status).toBe(400);
    expect(((await resBaseMissing.json()) as { error: { code: string } }).error.code).toBe(
      'UNSUPPORTED_GAME_FORMAT',
    );

    const resBaseMismatch = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-ext-base-mismatch',
        gameDate: '2026-04-06',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'raw',
        baseRule: createRuleInput({ gameFormatType: 'FOUR_PLAYER' }),
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'gs-1' },
          { participantType: 'GUEST', guestPlayerId: 'gs-2' },
        ],
      },
      userA.accessToken,
    );
    expect(resBaseMismatch.status).toBe(400);
    expect(((await resBaseMismatch.json()) as { error: { code: string } }).error.code).toBe(
      'RULE_GAME_FORMAT_MISMATCH',
    );

    // 2. 3人セット5人参加上限境界（成功・場代初期方式 games）と point 入力（3人合計 0.0pt・tobi/yakitori 拒否）
    const createSanma5Point = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-ext-sanma-5p-point',
        gameSessionId: 'sess-sanma-5p-point',
        gameDate: '2026-04-06',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'gs-1' },
          { participantType: 'GUEST', guestPlayerId: 'gs-2' },
          { participantType: 'GUEST', guestPlayerId: 'gs-3' },
          { participantType: 'GUEST', guestPlayerId: 'gs-4' },
        ],
      },
      userA.accessToken,
    );
    expect(createSanma5Point.status).toBe(201);
    const sanma5Point = ((await createSanma5Point.json()) as { session: BootstrapSessionItem })
      .session;
    expect(sanma5Point.participants).toHaveLength(5);
    expect(sanma5Point.tableFeeSplitType).toBe('games');

    // point 入力 3人合計非0・tobiTargetSlotNo・yakitori 拒否
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-sanma-5p-point/mutations',
          {
            mutationId: 'm-ext-pt-badsum',
            baseVersion: 1,
            commandType: 'ADD_HALF_GAME',
            payload: {
              entries: [
                { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 200 },
                { slotNo: 2, tiePriorityOrder: 1, directPointTenth: -50 },
                { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -100 },
              ],
            },
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-sanma-5p-point/mutations',
          {
            mutationId: 'm-ext-pt-tobi',
            baseVersion: 1,
            commandType: 'ADD_HALF_GAME',
            payload: {
              entries: [
                { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 200 },
                { slotNo: 2, tiePriorityOrder: 1, directPointTenth: 0 },
                { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -200, tobiTargetSlotNo: 1 },
              ],
            },
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-sanma-5p-point/mutations',
          {
            mutationId: 'm-ext-pt-yaki',
            baseVersion: 1,
            commandType: 'ADD_HALF_GAME',
            payload: {
              entries: [
                { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 200 },
                { slotNo: 2, tiePriorityOrder: 1, directPointTenth: 0 },
                { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -200, yakitori: true },
              ],
            },
          },
          userA.accessToken,
        )
      ).status,
    ).toBe(400);

    // point 入力正常登録（slot 1, 2, 5 合計 0.0pt）
    const okSanmaPoint = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-5p-point/mutations',
      {
        mutationId: 'm-ext-pt-ok',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-sanma-pt-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 255 },
            { slotNo: 2, tiePriorityOrder: 1, directPointTenth: -55 },
            { slotNo: 5, tiePriorityOrder: 2, directPointTenth: -200 },
          ],
        },
      },
      userA.accessToken,
    );
    expect(okSanmaPoint.status).toBe(200);

    // 3. 0半荘 UPDATE_SETTINGS での participants 同時変更による 3人<->4人 形式変更と上下限境界検証
    const createFlex3 = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'm-ext-flex-create',
        gameSessionId: 'sess-sanma-flex',
        gameDate: '2026-04-06',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-ext-sanma',
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'GUEST', guestPlayerId: 'gs-1' },
          { participantType: 'GUEST', guestPlayerId: 'gs-2' },
        ],
      },
      userA.accessToken,
    );
    expect(createFlex3.status).toBe(201);

    // THREE_PLAYER -> FOUR_PLAYER へ 4人participants・4人ルール同時変更成功
    const flexTo4 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-flex-to4',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          gameFormatType: 'FOUR_PLAYER',
          scoringRuleId: 'rule-ext-four',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'gs-1' },
            { participantType: 'GUEST', guestPlayerId: 'gs-2' },
            { participantType: 'GUEST', guestPlayerId: 'gs-3' },
          ],
        },
      },
      userA.accessToken,
    );
    expect(flexTo4.status).toBe(200);
    expect(((await flexTo4.json()) as { session: BootstrapSessionItem }).session.gameFormatType).toBe(
      'FOUR_PLAYER',
    );

    // FOUR_PLAYER -> THREE_PLAYER へ 6人participants 指定は上限5人超過で 400 INVALID_PARTICIPANTS
    const flexTo3TooMany = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-flex-to3-6p',
        baseVersion: 2,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          gameFormatType: 'THREE_PLAYER',
          scoringRuleId: 'rule-ext-sanma',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'gs-1' },
            { participantType: 'GUEST', guestPlayerId: 'gs-2' },
            { participantType: 'GUEST', guestPlayerId: 'gs-3' },
            { participantType: 'GUEST', guestPlayerId: 'gs-4' },
            { participantType: 'GUEST', guestPlayerId: 'gs-5' },
          ],
        },
      },
      userA.accessToken,
    );
    expect(flexTo3TooMany.status).toBe(400);
    expect(((await flexTo3TooMany.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_PARTICIPANTS',
    );

    // FOUR_PLAYER -> THREE_PLAYER へ 3人participants・3人ルール同時変更成功
    const flexBack3 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-flex-back3',
        baseVersion: 2,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          gameFormatType: 'THREE_PLAYER',
          scoringRuleId: 'rule-ext-sanma',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'GUEST', guestPlayerId: 'gs-1' },
            { participantType: 'GUEST', guestPlayerId: 'gs-2' },
          ],
        },
      },
      userA.accessToken,
    );
    expect(flexBack3.status).toBe(200);
    const flex3Session = ((await flexBack3.json()) as { session: BootstrapSessionItem }).session;
    expect(flex3Session.gameFormatType).toBe('THREE_PLAYER');
    expect(flex3Session.participants).toHaveLength(3);

    // 4. トビ・箱下なし・焼き鳥(1人有効・3人全員無効)・席順優先/同点折半・UPDATE_HALF_GAME・DELETE_HALF_GAME・RULE-00100-015
    // 半荘1: slot 1=60000, slot 2=50000, slot 3=-5000(tobi->2, yakitori=true)
    // 箱下なし+トビ賞+焼鳥1人(top): slot1=+65pt(+6500P), slot2=+15pt(+1500P), slot3=-80pt(-8000P)
    const addHg1 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-hg1',
        baseVersion: 3,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-flex-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 60000, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 50000, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: -5000, tobiTargetSlotNo: 2, yakitori: true },
          ],
        },
      },
      userA.accessToken,
    );
    expect(addHg1.status).toBe(200);

    // (3->1: 6500P) と (3->2: 1500P) の双方を完了チェック
    const settle3to1 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-settle-3to1',
        baseVersion: 4,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 3, toSlotNo: 1 },
      },
      userA.accessToken,
    );
    expect(settle3to1.status).toBe(200);
    expect(
      ((await settle3to1.json()) as { session: BootstrapSessionItem }).session.settledTransfers[0]
        ?.transferAmount,
    ).toBe(6500);

    const settle3to2 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-settle-3to2',
        baseVersion: 5,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 3, toSlotNo: 2 },
      },
      userA.accessToken,
    );
    expect(settle3to2.status).toBe(200);
    expect(
      ((await settle3to2.json()) as { session: BootstrapSessionItem }).session.settledTransfers,
    ).toHaveLength(2);

    // 半荘2: 40000(seat0)/40000(seat1)/25000(seat2) 全員焼き鳥(=無効) -> 席順優先で slot1=+35pt, slot2=0pt, slot3=-35pt
    // 通算: slot1=+10000P, slot2=+1500P, slot3=-11500P -> (3->2: 1500P) 維持、(3->1: 6500P->10000P) クリア（RULE-00100-015）
    const addHg2 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-hg2',
        baseVersion: 6,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-flex-2',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 40000, yakitori: true },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 40000, yakitori: true },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 25000, yakitori: true },
          ],
        },
      },
      userA.accessToken,
    );
    expect(addHg2.status).toBe(200);
    const afterHg2 = ((await addHg2.json()) as { session: BootstrapSessionItem }).session;
    expect(afterHg2.settledTransfers).toHaveLength(1);
    expect(afterHg2.settledTransfers[0]).toMatchObject({
      fromSlotNo: 3,
      toSlotNo: 2,
      transferAmount: 1500,
    });

    // ルール調整で同点処理を split へ変更 -> 半荘2の1位2位が同点折半(+17.5/+17.5/-35)となり (3->2: 3250P) へ変化して完了クリア
    const adjustSplit = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-adjust-split',
        baseVersion: 7,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-06',
          ruleAdjustment: { tieRule: 'split' },
        },
      },
      userA.accessToken,
    );
    expect(adjustSplit.status).toBe(200);
    const afterSplit = ((await adjustSplit.json()) as { session: BootstrapSessionItem }).session;
    expect(afterSplit.appliedRule?.tieRuleType).toBe('split');
    expect(afterSplit.settledTransfers).toEqual([]);

    // 確認: 同点折半後の (3->2) の移動金額が 3250P であること
    const verifySplit3to2 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-verify-split',
        baseVersion: 8,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 3, toSlotNo: 2 },
      },
      userA.accessToken,
    );
    expect(verifySplit3to2.status).toBe(200);
    expect(
      ((await verifySplit3to2.json()) as { session: BootstrapSessionItem }).session
        .settledTransfers[0]?.transferAmount,
    ).toBe(3250);

    // UPDATE_HALF_GAME（半荘2で焼き鳥2人有効: slot 2 & 3 が yakitori -> 1位 slot 1 へ +20pt）
    const updateHg2 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-upd-hg2',
        baseVersion: 9,
        commandType: 'UPDATE_HALF_GAME',
        payload: {
          halfGameId: 'hg-flex-2',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 45000, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000, yakitori: true },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 25000, yakitori: true },
          ],
        },
      },
      userA.accessToken,
    );
    expect(updateHg2.status).toBe(200);
    expect(
      ((await updateHg2.json()) as { session: BootstrapSessionItem }).session.halfGames[1]
        ?.lockVersion,
    ).toBe(2);

    // DELETE_HALF_GAME（半荘1を削除し半荘2が #1 へ連番再採番されること）
    const deleteHg1 = await callApi(
      'POST',
      '/api/v1/sessions/sess-sanma-flex/mutations',
      {
        mutationId: 'm-ext-del-hg1',
        baseVersion: 10,
        commandType: 'DELETE_HALF_GAME',
        payload: { halfGameId: 'hg-flex-1' },
      },
      userA.accessToken,
    );
    expect(deleteHg1.status).toBe(200);
    const afterDelHg1 = ((await deleteHg1.json()) as { session: BootstrapSessionItem }).session;
    expect(afterDelHg1.halfGames).toHaveLength(1);
    expect(afterDelHg1.halfGames[0]?.halfGameId).toBe('hg-flex-2');
    expect(afterDelHg1.halfGames[0]?.halfGameNo).toBe(1);
  });
});
