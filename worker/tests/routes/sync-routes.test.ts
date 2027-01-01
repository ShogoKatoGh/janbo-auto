import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { WorkerRouter } from '../../src/router/WorkerRouter.js';
import { InMemoryIdempotencyStore } from '../../src/security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { RecordingEmailSender } from '../fakes/RecordingEmailSender.js';
import { StubAppleIdentityClient } from '../fakes/StubAppleIdentityClient.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';
import { SqliteDurableObjectNamespace } from '../harness/SqliteDurableObjectNamespace.js';

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

describe('初回ローカル統合（initial-upload）および初期取得（bootstrap）API 実 SQLite 結合テスト', () => {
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
      'CF-Connecting-IP': '203.0.113.30',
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

  const createSampleInitialPayload = (mutationId: string) => ({
    mutationId,
    selfPlayerId: 'p-self',
    players: [
      { id: 'p-self', name: '自分太郎' },
      { id: 'p-2', name: 'ゲスト花子' },
      { id: 'p-3', name: 'ゲスト次郎' },
      { id: 'p-4', name: 'ゲスト三郎' },
    ],
    rules: [
      {
        id: 'rule-1030',
        name: '定番ワンスリー (10-30)',
        isPreset: true,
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
      },
    ],
    sessions: [
      {
        id: 'sess-raw-1',
        date: '2026-03-28',
        memo: '週末セット',
        inputMode: 'raw',
        ruleId: 'rule-1030',
        ruleAdjustment: {
          yakitoriEnabled: true,
          yakitoriPenalty: 15.5,
          yakitoriMode: 'split',
        },
        playerIds: ['p-self', 'p-2', 'p-3', 'p-4'],
        rate: 50,
        chipPrice: 100,
        chips: { 'p-self': 2, 'p-2': -2, 'p-3': 0, 'p-4': 0 },
        feePayments: { 'p-self': 4000, 'p-2': 0, 'p-3': 0, 'p-4': 0 },
        feeSplitMode: 'equal',
        manualFeeShares: {},
        games: [
          {
            id: 'hg-raw-1',
            entries: [
              { playerId: 'p-self', seatOrder: 0, rawScore: 45000, directPoint: null, bustedBy: null, yakitori: false },
              { playerId: 'p-2', seatOrder: 1, rawScore: 30000, directPoint: null, bustedBy: null, yakitori: false },
              { playerId: 'p-3', seatOrder: 2, rawScore: 27000, directPoint: null, bustedBy: null, yakitori: false },
              { playerId: 'p-4', seatOrder: 3, rawScore: -2000, directPoint: null, bustedBy: 'p-self', yakitori: true },
            ],
          },
        ],
        settledTransfers: [{ fromPlayerId: 'p-4', toPlayerId: 'p-self', amount: 3500 }],
      },
      {
        id: 'sess-point-1',
        date: '2026-03-29',
        memo: 'ポイント直接入力',
        inputMode: 'point',
        ruleId: null,
        ruleAdjustment: null,
        playerIds: ['p-self', 'p-2', 'p-3', 'p-4'],
        rate: 100,
        chipPrice: 0,
        chips: {},
        feePayments: {},
        feeSplitMode: 'equal',
        manualFeeShares: {},
        games: [
          {
            id: 'hg-point-1',
            entries: [
              { playerId: 'p-self', seatOrder: 0, rawScore: null, directPoint: 42.5, bustedBy: null, yakitori: false },
              { playerId: 'p-2', seatOrder: 1, rawScore: null, directPoint: 10.5, bustedBy: null, yakitori: false },
              { playerId: 'p-3', seatOrder: 2, rawScore: null, directPoint: -18.0, bustedBy: null, yakitori: false },
              { playerId: 'p-4', seatOrder: 3, rawScore: null, directPoint: -35.0, bustedBy: null, yakitori: false },
            ],
          },
        ],
        settledTransfers: [],
      },
    ],
  });

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applyMigrationsDirectory();
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-01T12:00:00.000Z');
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

  it('POST /api/v1/sync/initial-upload は実効ルール凍結・selfPlayerId 紐付け・mutationId 冪等・バリデーション拒否を厳格実行する', async () => {
    expect((await callApi('POST', '/api/v1/sync/initial-upload', createSampleInitialPayload('m-0'))).status).toBe(
      401,
    );

    appleClient.register({
      idToken: 'apple-sync-1',
      subjectId: 'sub-sync-1',
      audience: 'io.github.shogokatogh.tenbako',
      email: 'sync@example.com',
      isPrivateEmail: false,
      refreshToken: 'rt-sync-1',
    });
    const login = (await (
      await callApi('POST', '/api/v1/auth/apple', {
        idToken: 'apple-sync-1',
        authorizationCode: 'code:sub-sync-1',
        deviceName: 'iOS App',
        displayName: '同期太郎',
      })
    ).json()) as { accessToken: string; user: { userId: string } };

    // バリデーションエラー時は 400 で DB に1行も書かれないこと（素点合計不一致・不正日付・ポイント入力時焼き鳥・ウマ合計非0・ポイント合計非0・未知ルール調整キー・重複移動ペア・mutationId欠落）
    const badRawPayload = createSampleInitialPayload('m-bad-1');
    badRawPayload.sessions[0]!.games[0]!.entries[0]!.rawScore = 46000;
    expect((await callApi('POST', '/api/v1/sync/initial-upload', badRawPayload, login.accessToken)).status).toBe(
      400,
    );
    const badDatePayload = createSampleInitialPayload('m-bad-2');
    badDatePayload.sessions[0]!.date = '2026-02-30';
    expect((await callApi('POST', '/api/v1/sync/initial-upload', badDatePayload, login.accessToken)).status).toBe(
      400,
    );
    const badPointPayload = createSampleInitialPayload('m-bad-3');
    badPointPayload.sessions[1]!.games[0]!.entries[0]!.yakitori = true;
    expect((await callApi('POST', '/api/v1/sync/initial-upload', badPointPayload, login.accessToken)).status).toBe(
      400,
    );
    const badUmaPayload = createSampleInitialPayload('m-bad-4');
    badUmaPayload.rules[0]!.uma = [30, 10, -10, -20];
    expect((await callApi('POST', '/api/v1/sync/initial-upload', badUmaPayload, login.accessToken)).status).toBe(
      400,
    );
    const badPointSumPayload = createSampleInitialPayload('m-bad-5');
    badPointSumPayload.sessions[1]!.games[0]!.entries[0]!.directPoint = 43.0;
    expect(
      (await callApi('POST', '/api/v1/sync/initial-upload', badPointSumPayload, login.accessToken)).status,
    ).toBe(400);
    const badAdjPayload = createSampleInitialPayload('m-bad-6');
    (badAdjPayload.sessions[0]!.ruleAdjustment as Record<string, unknown>).unknownKey = true;
    expect((await callApi('POST', '/api/v1/sync/initial-upload', badAdjPayload, login.accessToken)).status).toBe(
      400,
    );
    const dupTransferPayload = createSampleInitialPayload('m-bad-7');
    dupTransferPayload.sessions[0]!.settledTransfers = [
      { fromPlayerId: 'p-4', toPlayerId: 'p-self', amount: 3500 },
      { fromPlayerId: 'p-4', toPlayerId: 'p-self', amount: 1000 },
    ];
    expect(
      (await callApi('POST', '/api/v1/sync/initial-upload', dupTransferPayload, login.accessToken)).status,
    ).toBe(400);
    const missingMutPayload = createSampleInitialPayload('');
    expect(
      (await callApi('POST', '/api/v1/sync/initial-upload', missingMutPayload, login.accessToken)).status,
    ).toBe(400);
    expect((await callApi('GET', '/api/v1/sync/initial-upload', undefined, login.accessToken)).status).toBe(
      405,
    );
    expect((await callApi('POST', '/api/v1/sync/bootstrap', {}, login.accessToken)).status).toBe(405);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_GAME_SESSION`))?.cnt,
    ).toBe(0);

    // 正常アップロード
    const payload = createSampleInitialPayload('mut-initial-001');
    const uploadRes = await callApi('POST', '/api/v1/sync/initial-upload', payload, login.accessToken);
    expect(uploadRes.status).toBe(200);
    const uploadBody = (await uploadRes.json()) as {
      mutationId: string;
      uploaded: {
        guestCount: number;
        ruleCount: number;
        sessionCount: number;
        halfGameCount: number;
        freeRuleCount: number;
        freeSessionCount: number;
        freeGameCount: number;
      };
    };
    expect(uploadBody).toEqual({
      mutationId: 'mut-initial-001',
      uploaded: {
        guestCount: 3,
        ruleCount: 1,
        sessionCount: 2,
        halfGameCount: 2,
        freeRuleCount: 0,
        freeSessionCount: 0,
        freeGameCount: 0,
      },
    });

    // ruleAdjustment 適用後の実効ルールが T_GAME_SESSION.APPLIED_* へ凍結保存されていること
    const storedRawSession = await gateway.queryFirst<{
      APPLIED_YAKITORI_ENABLED_FLG: number;
      APPLIED_YAKITORI_PENALTY_TENTH: number;
      APPLIED_YAKITORI_MODE_TYPE: string;
    }>(
      `SELECT APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE
         FROM T_GAME_SESSION WHERE GAME_SESSION_ID = 'sess-raw-1'`,
    );
    expect(storedRawSession).toEqual({
      APPLIED_YAKITORI_ENABLED_FLG: 1,
      APPLIED_YAKITORI_PENALTY_TENTH: 155,
      APPLIED_YAKITORI_MODE_TYPE: 'split',
    });

    // selfPlayerId は USER 枠・他3名は GUEST 枠へ紐づけられていること
    const slots = await gateway.queryAll<{
      PARTICIPANT_SLOT_NO: number;
      PARTICIPANT_TYPE: string;
      USER_ID: string | null;
      GUEST_PLAYER_ID: string | null;
    }>(
      `SELECT PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, GUEST_PLAYER_ID
         FROM T_GAME_PARTICIPANT WHERE GAME_SESSION_ID = 'sess-raw-1' ORDER BY PARTICIPANT_SLOT_NO`,
    );
    expect(slots).toEqual([
      { PARTICIPANT_SLOT_NO: 1, PARTICIPANT_TYPE: 'USER', USER_ID: login.user.userId, GUEST_PLAYER_ID: null },
      { PARTICIPANT_SLOT_NO: 2, PARTICIPANT_TYPE: 'GUEST', USER_ID: null, GUEST_PLAYER_ID: 'p-2' },
      { PARTICIPANT_SLOT_NO: 3, PARTICIPANT_TYPE: 'GUEST', USER_ID: null, GUEST_PLAYER_ID: 'p-3' },
      { PARTICIPANT_SLOT_NO: 4, PARTICIPANT_TYPE: 'GUEST', USER_ID: null, GUEST_PLAYER_ID: 'p-4' },
    ]);

    // 同一 mutationId 再送時は冪等返却（200 かつ二重登録されない）
    const replayRes = await callApi('POST', '/api/v1/sync/initial-upload', payload, login.accessToken);
    expect(replayRes.status).toBe(200);
    expect(await replayRes.json()).toEqual(uploadBody);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_GAME_SESSION`))?.cnt,
    ).toBe(2);

    // 別 mutationId で重複 ID を送信した場合は 409 Conflict
    const conflictRes = await callApi(
      'POST',
      '/api/v1/sync/initial-upload',
      createSampleInitialPayload('mut-initial-002'),
      login.accessToken,
    );
    expect(conflictRes.status).toBe(409);
    expect(((await conflictRes.json()) as { error: { code: string } }).error.code).toBe(
      'INITIAL_UPLOAD_CONFLICT',
    );
  });

  it('GET /api/v1/sync/bootstrap は自己可視 ACTIVE 対局・承認待ち合算件数のみ返し、他者未参加対局・DELETED 対局・暗号化トークンを厳格除外する', async () => {
    expect((await callApi('GET', '/api/v1/sync/bootstrap')).status).toBe(401);

    const nowIso = clock.now().toIsoString();
    appleClient.register({
      idToken: 'apple-boot-1',
      subjectId: 'sub-boot-1',
      audience: 'io.github.shogokatogh.tenbako',
      email: 'boot@example.com',
      isPrivateEmail: false,
      refreshToken: 'rt-boot-secret-never-leak',
    });
    const login = (await (
      await callApi('POST', '/api/v1/auth/apple', {
        idToken: 'apple-boot-1',
        authorizationCode: 'code:sub-boot-1',
        deviceName: 'iOS App',
        displayName: '初期取得太郎',
      })
    ).json()) as { accessToken: string; user: { userId: string } };
    const meId = login.user.userId;

    // 初回統合で2対局（sess-raw-1, sess-point-1）を登録
    await callApi(
      'POST',
      '/api/v1/sync/initial-upload',
      createSampleInitialPayload('mut-boot-1'),
      login.accessToken,
    );

    // 他者ユーザー・他者未参加対局・自己参加 DELETED 対局・自己作成 PRIVATE（本人未参加）対局・フレンド申請・引き継ぎ申請を投入
    await gateway.executeBatch([
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('u-friend-1', 'FRND2345', '申請花子', 'ACTIVE', ?, NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('u-friend-2', 'FRND6789', '既友次郎', 'ACTIVE', ?, NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('u-friend-3', 'FRND7892', '別名三郎', 'ACTIVE', ?, NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('u-friend-2', 'g-f2-1', '初期取得太郎ゲスト', NULL, NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      // 1) 自分宛て PENDING フレンド申請（承認待ちカウント +1）
      {
        sql: `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, REQUESTER_ALIAS_NAME, ADDRESSEE_ALIAS_NAME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('u-friend-1', ?, 'PENDING', NULL, ?, NULL, NULL, NULL, 1, ?, ?)`,
        bindings: [meId, nowIso, nowIso, nowIso],
      },
      // 2) 自分から送信した PENDING フレンド申請（自分宛てでないためカウント対象外）
      {
        sql: `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, REQUESTER_ALIAS_NAME, ADDRESSEE_ALIAS_NAME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, 'u-friend-2', 'PENDING', NULL, ?, NULL, NULL, NULL, 1, ?, ?)`,
        bindings: [meId, nowIso, nowIso, nowIso],
      },
      // 3) 成立済み ACCEPTED フレンド（申請先側=自分のみ別名返却、申請元側=相手が付けた別名は非露出）
      {
        sql: `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, REQUESTER_ALIAS_NAME, ADDRESSEE_ALIAS_NAME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('u-friend-3', ?, 'ACCEPTED', NULL, ?, ?, '相手秘密別名絶対に非露出', '自分専用三郎メモ', 2, ?, ?)`,
        bindings: [meId, nowIso, nowIso, nowIso, nowIso],
      },
      // 3) 自分宛て PENDING 引き継ぎ申請（承認待ちカウント +1 → 合計 2）
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('claim-to-me', 'u-friend-2', 'g-f2-1', ?, 'PENDING', ?, NULL, 1, ?, ?)`,
        bindings: [meId, nowIso, nowIso, nowIso],
      },
      // 他者未参加対局（除外必須）
      {
        sql: `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-other-secret', '2026-04-01', 'FOUR_PLAYER', NULL, 'point', NULL, 50, 0, 'equal', '他者秘密対局', 'PRIVATE', 'ACTIVE', 'u-friend-1', NULL, NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-other-secret', 1, 'USER', 'u-friend-1', NULL, NULL, '申請花子', 0, 0, 0, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      // 自己参加だが DELETED 状態の対局（除外必須）
      {
        sql: `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-my-deleted', '2026-04-01', 'FOUR_PLAYER', NULL, 'point', NULL, 50, 0, 'equal', '削除済対局', 'PRIVATE', 'DELETED', ?, ?, ?, 2, ?, ?)`,
        bindings: [meId, meId, nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-my-deleted', 1, 'USER', ?, NULL, NULL, '初期取得太郎', 0, 0, 0, ?, ?)`,
        bindings: [meId, nowIso, nowIso],
      },
      // 自己作成 PRIVATE（self 未参加でも可視対象）
      {
        sql: `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-my-priv-no-self', '2026-03-30', 'FOUR_PLAYER', NULL, 'point', NULL, 50, 0, 'equal', '記録専任対局', 'PRIVATE', 'ACTIVE', ?, NULL, NULL, 1, ?, ?)`,
        bindings: [meId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('sess-my-priv-no-self', 1, 'GUEST', NULL, ?, 'p-2', 'ゲスト花子', 0, 0, 0, ?, ?)`,
        bindings: [meId, nowIso, nowIso],
      },
    ]);

    const res = await callApi('GET', '/api/v1/sync/bootstrap', undefined, login.accessToken);
    expect(res.status).toBe(200);
    const rawText = await res.text();
    expect(rawText).not.toContain('rt-boot-secret-never-leak');
    expect(rawText).not.toContain('appleRefreshTokenEnc');
    expect(rawText).not.toContain('sess-other-secret');
    expect(rawText).not.toContain('sess-my-deleted');
    expect(rawText).not.toContain('相手秘密別名絶対に非露出');
    expect(rawText).not.toContain('requesterAliasName');
    expect(rawText).not.toContain('addresseeAliasName');

    const body = JSON.parse(rawText) as {
      account: { user: { userId: string }; authProviders: unknown[] };
      guests: unknown[];
      rules: unknown[];
      sessions: Array<{ gameSessionId: string; halfGames: unknown[] }>;
      friends: Array<{
        friendStatus: string;
        counterpartAliasName: string | null;
        counterpartUser: { userId: string };
      }>;
      guestClaims: unknown[];
      pendingApprovalCount: number;
    };

    expect(body.account.user.userId).toBe(meId);
    expect(body.account.authProviders).toHaveLength(1);
    expect(body.guests).toHaveLength(3);
    expect(body.rules).toHaveLength(1);
    expect(body.sessions.map((s) => s.gameSessionId)).toEqual([
      'sess-my-priv-no-self',
      'sess-point-1',
      'sess-raw-1',
    ]);
    expect(body.friends).toHaveLength(3);
    const acceptedFriend = body.friends.find((f) => f.counterpartUser.userId === 'u-friend-3');
    expect(acceptedFriend?.friendStatus).toBe('ACCEPTED');
    expect(acceptedFriend?.counterpartAliasName).toBe('自分専用三郎メモ');
    const pendingFriends = body.friends.filter((f) => f.friendStatus === 'PENDING');
    expect(pendingFriends.every((f) => f.counterpartAliasName === null)).toBe(true);
    expect(body.guestClaims).toHaveLength(1);
    expect(body.pendingApprovalCount).toBe(2);
  });

  it('initial-upload と bootstrap がローカル形式 gameFormat（FOUR_PLAYER/THREE_PLAYER・3〜5人参加・uma4thTenth: null・3人半荘）を往復保持し不正形式を拒否する', async () => {
    appleClient.register({
      idToken: 'apple-sync-sanma',
      subjectId: 'sub-sync-sanma',
      audience: 'io.github.shogokatogh.tenbako',
      email: 'sync-sanma@example.com',
      isPrivateEmail: false,
      refreshToken: 'rt-sync-sanma',
    });
    const login = (await (
      await callApi('POST', '/api/v1/auth/apple', {
        idToken: 'apple-sync-sanma',
        authorizationCode: 'code:sub-sync-sanma',
        deviceName: 'iOS App',
        displayName: '三麻同期太郎',
      })
    ).json()) as { accessToken: string; user: { userId: string } };

    const buildSanmaUploadPayload = (mutationId: string) => ({
      mutationId,
      selfPlayerId: 'p-self',
      players: [
        { id: 'p-self', name: '自分太郎' },
        { id: 'p-2', name: '三麻花子' },
        { id: 'p-3', name: '三麻次郎' },
        { id: 'p-4', name: '三麻三郎' },
        { id: 'p-5', name: '三麻四郎' },
        { id: 'p-6', name: '三麻五郎' },
      ],
      rules: [
        {
          id: 'rule-four-1',
          name: '定番ワンスリー (10-30)',
          gameFormat: 'FOUR_PLAYER',
          isPreset: true,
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
        },
        {
          id: 'rule-sanma-1',
          name: '三麻定番 (0-20)',
          gameFormat: 'THREE_PLAYER',
          isPreset: true,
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
        },
      ],
      sessions: [
        {
          id: 'sess-sanma-raw',
          date: '2026-04-05',
          gameFormat: 'THREE_PLAYER',
          memo: '三麻4人回し',
          inputMode: 'raw',
          ruleId: 'rule-sanma-1',
          ruleAdjustment: null,
          playerIds: ['p-self', 'p-2', 'p-3', 'p-4'],
          rate: 100,
          chipPrice: 0,
          chips: { 'p-self': 0, 'p-2': 0, 'p-3': 0, 'p-4': 0 },
          feePayments: { 'p-self': 3000, 'p-2': 0, 'p-3': 0, 'p-4': 0 },
          feeSplitMode: 'games',
          manualFeeShares: {},
          games: [
            {
              id: 'hg-sanma-up-1',
              entries: [
                { playerId: 'p-self', seatOrder: 0, rawScore: 50000, directPoint: null, bustedBy: null, yakitori: false },
                { playerId: 'p-2', seatOrder: 1, rawScore: 35000, directPoint: null, bustedBy: null, yakitori: false },
                { playerId: 'p-3', seatOrder: 2, rawScore: 20000, directPoint: null, bustedBy: null, yakitori: false },
              ],
            },
          ],
          settledTransfers: [{ fromPlayerId: 'p-3', toPlayerId: 'p-self', amount: 5000 }],
        },
        {
          id: 'sess-sanma-rotate5',
          date: '2026-04-06',
          gameFormat: 'THREE_PLAYER',
          memo: '三麻5人回しポイント入力',
          inputMode: 'point',
          ruleId: null,
          ruleAdjustment: null,
          playerIds: ['p-self', 'p-2', 'p-3', 'p-4', 'p-5'],
          rate: 50,
          chipPrice: 0,
          chips: {},
          feePayments: {},
          feeSplitMode: 'games',
          manualFeeShares: {},
          games: [
            {
              id: 'hg-sanma-up-2',
              entries: [
                { playerId: 'p-self', seatOrder: 0, rawScore: null, directPoint: 32.5, bustedBy: null, yakitori: false },
                { playerId: 'p-2', seatOrder: 1, rawScore: null, directPoint: -10.0, bustedBy: null, yakitori: false },
                { playerId: 'p-5', seatOrder: 2, rawScore: null, directPoint: -22.5, bustedBy: null, yakitori: false },
              ],
            },
          ],
          settledTransfers: [],
        },
      ],
    });

    // 1. 不正検証: FREE_SOLO / null / 誤キー gameFormatType の拒否
    for (const invalidVal of ['FREE_SOLO', null]) {
      const badFmt = buildSanmaUploadPayload(`m-up-bad-${String(invalidVal)}`);
      (badFmt.sessions[0] as Record<string, unknown>).gameFormat = invalidVal;
      const res = await callApi('POST', '/api/v1/sync/initial-upload', badFmt, login.accessToken);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'UNSUPPORTED_GAME_FORMAT',
      );
    }

    const wrongKeyRule = buildSanmaUploadPayload('m-up-wrongkey-rule');
    delete (wrongKeyRule.rules[1] as Record<string, unknown>).gameFormat;
    (wrongKeyRule.rules[1] as Record<string, unknown>).gameFormatType = 'THREE_PLAYER';
    const resWrongKeyRule = await callApi(
      'POST',
      '/api/v1/sync/initial-upload',
      wrongKeyRule,
      login.accessToken,
    );
    expect(resWrongKeyRule.status).toBe(400);
    expect(((await resWrongKeyRule.json()) as { error: { code: string } }).error.code).toBe(
      'UNSUPPORTED_GAME_FORMAT',
    );

    const wrongKeySession = buildSanmaUploadPayload('m-up-wrongkey-session');
    delete (wrongKeySession.sessions[0] as Record<string, unknown>).gameFormat;
    (wrongKeySession.sessions[0] as Record<string, unknown>).gameFormatType = 'THREE_PLAYER';
    const resWrongKeySession = await callApi(
      'POST',
      '/api/v1/sync/initial-upload',
      wrongKeySession,
      login.accessToken,
    );
    expect(resWrongKeySession.status).toBe(400);
    expect(((await resWrongKeySession.json()) as { error: { code: string } }).error.code).toBe(
      'UNSUPPORTED_GAME_FORMAT',
    );

    // 2. 3人用ルールの uma[3] 非 null・3順位合計非0・降順違反拒否
    for (const badUma of [
      [20, 0, -20, 0],
      [20, 10, -20, null],
      [0, 20, -20, null],
    ]) {
      const badRuleUma = buildSanmaUploadPayload(`m-up-bad-uma-${badUma.join('_')}`);
      (badRuleUma.rules[1] as Record<string, unknown>).uma = badUma;
      const res = await callApi('POST', '/api/v1/sync/initial-upload', badRuleUma, login.accessToken);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('INVALID_RULES');
    }

    // 3. 3人セットの参加人数2人・6人拒否
    for (const badPlayerIds of [
      ['p-self', 'p-2'],
      ['p-self', 'p-2', 'p-3', 'p-4', 'p-5', 'p-6'],
    ]) {
      const badCnt = buildSanmaUploadPayload(`m-up-bad-cnt-${badPlayerIds.length}`);
      badCnt.sessions[1]!.playerIds = badPlayerIds;
      const res = await callApi('POST', '/api/v1/sync/initial-upload', badCnt, login.accessToken);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'INVALID_PARTICIPANTS',
      );
    }

    // 4. ルール形式不一致・席順3・4人明細拒否
    const badRuleMismatch = buildSanmaUploadPayload('m-up-bad-rulefmt');
    badRuleMismatch.sessions[0]!.ruleId = 'rule-four-1';
    const resRuleMismatch = await callApi(
      'POST',
      '/api/v1/sync/initial-upload',
      badRuleMismatch,
      login.accessToken,
    );
    expect(resRuleMismatch.status).toBe(400);
    expect(((await resRuleMismatch.json()) as { error: { code: string } }).error.code).toBe(
      'RULE_GAME_FORMAT_MISMATCH',
    );

    const badSeat3 = buildSanmaUploadPayload('m-up-bad-seat3');
    badSeat3.sessions[0]!.games[0]!.entries[2]!.seatOrder = 3;
    const resSeat3 = await callApi('POST', '/api/v1/sync/initial-upload', badSeat3, login.accessToken);
    expect(resSeat3.status).toBe(400);
    expect(((await resSeat3.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_SEAT_ORDER',
    );

    const badEntries4 = buildSanmaUploadPayload('m-up-bad-4entries');
    (badEntries4.sessions[0]!.games[0]!.entries as Array<Record<string, unknown>>).push({
      playerId: 'p-4',
      seatOrder: 2,
      rawScore: 0,
      directPoint: null,
      bustedBy: null,
      yakitori: false,
    });
    expect(
      (await callApi('POST', '/api/v1/sync/initial-upload', badEntries4, login.accessToken)).status,
    ).toBe(400);

    // 5. 正常アップロード（3人用4人回し + 5人回し） -> bootstrap 往復検証
    const uploadRes = await callApi(
      'POST',
      '/api/v1/sync/initial-upload',
      buildSanmaUploadPayload('m-up-sanma-ok'),
      login.accessToken,
    );
    expect(uploadRes.status).toBe(200);

    const bootRes = await callApi('GET', '/api/v1/sync/bootstrap', undefined, login.accessToken);
    expect(bootRes.status).toBe(200);
    const bootBody = (await bootRes.json()) as {
      rules: Array<{ scoringRuleId: string; gameFormatType: string; uma4thTenth: number | null }>;
      sessions: Array<{
        gameSessionId: string;
        gameFormatType: string;
        appliedRule: { uma4thTenth: number | null } | null;
        participants: unknown[];
        halfGames: Array<{ entries: unknown[] }>;
      }>;
    };

    const sanmaRule = bootBody.rules.find((r) => r.scoringRuleId === 'rule-sanma-1');
    expect(sanmaRule?.gameFormatType).toBe('THREE_PLAYER');
    expect(sanmaRule?.uma4thTenth).toBeNull();

    const sanmaRawSession = bootBody.sessions.find((s) => s.gameSessionId === 'sess-sanma-raw');
    expect(sanmaRawSession?.gameFormatType).toBe('THREE_PLAYER');
    expect(sanmaRawSession?.appliedRule?.uma4thTenth).toBeNull();
    expect(sanmaRawSession?.participants).toHaveLength(4);
    expect(sanmaRawSession?.halfGames[0]?.entries).toHaveLength(3);

    const sanmaRotate5Session = bootBody.sessions.find(
      (s) => s.gameSessionId === 'sess-sanma-rotate5',
    );
    expect(sanmaRotate5Session?.gameFormatType).toBe('THREE_PLAYER');
    expect(sanmaRotate5Session?.appliedRule).toBeNull();
    expect(sanmaRotate5Session?.participants).toHaveLength(5);
    expect(sanmaRotate5Session?.halfGames[0]?.entries).toHaveLength(3);
  });

  it('initial-upload と bootstrap がフリー雀荘モード（freeRules・freeSessions・T_FREE_GAME）のアップロード・バリデーション・所有者分離・DELETED除外を厳格制御する', async () => {
    const nowIso = clock.now().toIsoString();
    appleClient.register({
      idToken: 'apple-sync-free',
      subjectId: 'sub-sync-free',
      audience: 'io.github.shogokatogh.tenbako',
      email: 'sync-free@example.com',
      isPrivateEmail: false,
      refreshToken: 'rt-sync-free',
    });
    const login = (await (
      await callApi('POST', '/api/v1/auth/apple', {
        idToken: 'apple-sync-free',
        authorizationCode: 'code:sub-sync-free',
        deviceName: 'iOS App',
        displayName: 'フリー同期太郎',
      })
    ).json()) as { accessToken: string; user: { userId: string } };
    const meId = login.user.userId;

    const buildFreeUploadPayload = (mutationId: string) => ({
      mutationId,
      selfPlayerId: null,
      players: [],
      rules: [],
      sessions: [],
      freeRules: [
        {
          id: 'fr-up-4',
          name: 'フリー4人 (点5)',
          tablePlayerCount: 4,
          isPreset: true,
          rate: 50,
          chipPrice: 100,
          gameFee: 400,
          topPrizeFee: 200,
        },
        {
          id: 'fr-up-3',
          name: 'フリー3人 (点5)',
          tablePlayerCount: 3,
          isPreset: false,
          rate: 50,
          chipPrice: 200,
          gameFee: 300,
          topPrizeFee: 200,
        },
      ],
      freeSessions: [
        {
          id: 'fs-up-4',
          date: '2026-04-05',
          freeRuleId: 'fr-up-4',
          appliedRuleName: 'フリー4人 (点5)',
          tablePlayerCount: 4,
          rate: 50,
          chipPrice: 100,
          gameFee: 400,
          topPrizeFee: 200,
          chipDelta: 3,
          manualTotalFee: null,
          memo: '渋谷フリー',
          games: [
            { id: 'fg-up-1', gameNumber: 1, finishRank: 1, point: 42.5 },
            { id: 'fg-up-2', gameNumber: 2, finishRank: 4, point: -31.0 },
          ],
        },
        {
          id: 'fs-up-3',
          date: '2026-04-06',
          freeRuleId: 'fr-up-3',
          appliedRuleName: 'フリー3人 (点5)',
          tablePlayerCount: 3,
          rate: 50,
          chipPrice: 200,
          gameFee: 300,
          topPrizeFee: 200,
          chipDelta: -2,
          manualTotalFee: 800,
          memo: '',
          games: [{ id: 'fg-up-3', finishRank: 3, point: -18.5 }],
        },
      ],
    });

    // 不正型・不正値バリデーション（400 かつ DB 無変更）
    const nullFreeRules = { ...buildFreeUploadPayload('m-f-bad-1'), freeRules: null };
    expect((await callApi('POST', '/api/v1/sync/initial-upload', nullFreeRules, login.accessToken)).status).toBe(400);

    const badFreeSessionsType = { ...buildFreeUploadPayload('m-f-bad-2'), freeSessions: 'invalid' };
    expect(
      (await callApi('POST', '/api/v1/sync/initial-upload', badFreeSessionsType, login.accessToken))
        .status,
    ).toBe(400);

    const bad3pRank4 = buildFreeUploadPayload('m-f-bad-3');
    bad3pRank4.freeSessions[1]!.games[0]!.finishRank = 4;
    expect((await callApi('POST', '/api/v1/sync/initial-upload', bad3pRank4, login.accessToken)).status).toBe(400);

    const badPointPrecision = buildFreeUploadPayload('m-f-bad-4');
    badPointPrecision.freeSessions[0]!.games[0]!.point = 12.34;
    expect(
      (await callApi('POST', '/api/v1/sync/initial-upload', badPointPrecision, login.accessToken))
        .status,
    ).toBe(400);

    const badDupGameId = buildFreeUploadPayload('m-f-bad-5');
    badDupGameId.freeSessions[1]!.games[0]!.id = 'fg-up-1';
    expect((await callApi('POST', '/api/v1/sync/initial-upload', badDupGameId, login.accessToken)).status).toBe(400);

    const badNegManual = buildFreeUploadPayload('m-f-bad-6');
    badNegManual.freeSessions[1]!.manualTotalFee = -10;
    expect((await callApi('POST', '/api/v1/sync/initial-upload', badNegManual, login.accessToken)).status).toBe(400);

    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_FREE_SESSION`))?.cnt,
    ).toBe(0);

    // 正常アップロード
    const okPayload = buildFreeUploadPayload('m-f-ok-1');
    const upRes = await callApi('POST', '/api/v1/sync/initial-upload', okPayload, login.accessToken);
    expect(upRes.status).toBe(200);
    expect(await upRes.json()).toEqual({
      mutationId: 'm-f-ok-1',
      uploaded: {
        guestCount: 0,
        ruleCount: 0,
        sessionCount: 0,
        halfGameCount: 0,
        freeRuleCount: 2,
        freeSessionCount: 2,
        freeGameCount: 3,
      },
    });

    // 他者所有フリーデータおよび本人所有 DELETED フリー対局を投入し、bootstrap から除外されることを検証
    await gateway.executeBatch([
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('u-free-other', 'FOTH2345', '他者太郎', 'ACTIVE', ?, NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO M_FREE_RULE (OWNER_USER_ID, FREE_RULE_ID, RULE_NAME, TABLE_PLAYER_COUNT, PRESET_FLG, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('u-free-other', 'fr-other', '他者フリールール', 4, 0, 100, 500, 600, 200, 0, 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FREE_SESSION (FREE_SESSION_ID, OWNER_USER_ID, GAME_DATE, FREE_RULE_ID, APPLIED_RULE_NAME, APPLIED_TABLE_PLAYER_COUNT, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT, CHIP_DELTA_COUNT, MANUAL_TOTAL_FEE_AMOUNT, MEMO_TEXT, SESSION_STATUS, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('fs-other-secret', 'u-free-other', '2026-04-07', 'fr-other', '他者フリールール', 4, 100, 500, 600, 200, 0, NULL, '秘密', 'ACTIVE', NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FREE_SESSION (FREE_SESSION_ID, OWNER_USER_ID, GAME_DATE, FREE_RULE_ID, APPLIED_RULE_NAME, APPLIED_TABLE_PLAYER_COUNT, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT, CHIP_DELTA_COUNT, MANUAL_TOTAL_FEE_AMOUNT, MEMO_TEXT, SESSION_STATUS, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('fs-my-deleted', ?, '2026-04-07', 'fr-up-4', 'フリー4人 (点5)', 4, 50, 100, 400, 200, 0, NULL, '削除済', 'DELETED', ?, 2, ?, ?)`,
        bindings: [meId, nowIso, nowIso, nowIso],
      },
    ]);

    const bootRes = await callApi('GET', '/api/v1/sync/bootstrap', undefined, login.accessToken);
    expect(bootRes.status).toBe(200);
    const rawBootText = await bootRes.text();
    expect(rawBootText).not.toContain('fr-other');
    expect(rawBootText).not.toContain('fs-other-secret');
    expect(rawBootText).not.toContain('fs-my-deleted');

    const bootBody = JSON.parse(rawBootText) as {
      freeRules: Array<{ freeRuleId: string; displayOrder: number; tablePlayerCount: number }>;
      freeSessions: Array<{
        freeSessionId: string;
        appliedTablePlayerCount: number;
        manualTotalFeeAmount: number | null;
        games: Array<{ halfGameNo: number; freeGameId: string; finishRankNo: number; directPointTenth: number }>;
      }>;
    };
    expect(bootBody.freeRules.map((r) => [r.freeRuleId, r.displayOrder, r.tablePlayerCount])).toEqual([
      ['fr-up-4', 0, 4],
      ['fr-up-3', 1, 3],
    ]);
    expect(bootBody.freeSessions.map((s) => s.freeSessionId)).toEqual(['fs-up-3', 'fs-up-4']);
    expect(bootBody.freeSessions[0]?.manualTotalFeeAmount).toBe(800);
    expect(bootBody.freeSessions[0]?.games).toEqual([
      { halfGameNo: 1, freeGameId: 'fg-up-3', finishRankNo: 3, directPointTenth: -185, lockVersion: 1 },
    ]);
    expect(bootBody.freeSessions[1]?.games).toEqual([
      { halfGameNo: 1, freeGameId: 'fg-up-1', finishRankNo: 1, directPointTenth: 425, lockVersion: 1 },
      { halfGameNo: 2, freeGameId: 'fg-up-2', finishRankNo: 4, directPointTenth: -310, lockVersion: 1 },
    ]);
  });
});
