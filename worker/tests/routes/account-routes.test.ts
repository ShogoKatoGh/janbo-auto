import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { GameSessionRoomGateway } from '../../src/durable/GameSessionRoomGateway.js';
import { AccountDeletionRepository } from '../../src/repositories/AccountDeletionRepository.js';
import { UserRepository } from '../../src/repositories/UserRepository.js';
import { WorkerRouter } from '../../src/router/WorkerRouter.js';
import { AesGcmCipher } from '../../src/security/AesGcmCipher.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import { AccountService } from '../../src/services/AccountService.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { RecordingEmailSender } from '../fakes/RecordingEmailSender.js';
import { StubAppleIdentityClient } from '../fakes/StubAppleIdentityClient.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';
import { SqliteDurableObjectNamespace } from '../harness/SqliteDurableObjectNamespace.js';

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

describe('アカウント管理・5段階削除 API 実 SQLite 結合テスト', () => {
  let db: SqliteD1Database;
  let gateway: D1DatabaseGateway;
  let clock: FixedClock;
  let emailSender: RecordingEmailSender;
  let appleClient: StubAppleIdentityClient;
  let rateLimiter: InMemoryRateLimiter;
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
      'CF-Connecting-IP': '203.0.113.20',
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

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applyMigrationsDirectory();
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-01T12:00:00.000Z');
    emailSender = new RecordingEmailSender();
    appleClient = new StubAppleIdentityClient();
    rateLimiter = new InMemoryRateLimiter();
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
      clock,
    });
  });

  afterEach(() => {
    roomNamespace.close();
    db.close();
  });

  it('GET / PATCH /api/v1/account は認証必須・APPLE_REFRESH_TOKEN_ENC 非露出・LOCK_VERSION 楽観ロック競合 409 を厳格制御する', async () => {
    // 未認証は GET / PATCH / DELETE とも 401
    expect((await callApi('GET', '/api/v1/account')).status).toBe(401);
    expect((await callApi('PATCH', '/api/v1/account', { displayName: '太郎', baseVersion: 1 })).status).toBe(
      401,
    );
    expect((await callApi('DELETE', '/api/v1/account')).status).toBe(401);

    // Apple で登録後、EMAIL_OTP を追加連携
    appleClient.register({
      idToken: 'apple-acc-1',
      subjectId: 'sub-acc-1',
      audience: 'io.github.shogokatogh.tenbako',
      email: 'acc@privaterelay.appleid.com',
      isPrivateEmail: true,
      refreshToken: 'secret_apple_refresh_token_1',
    });
    const loginRes = await callApi('POST', '/api/v1/auth/apple', {
      idToken: 'apple-acc-1',
      authorizationCode: 'code:sub-acc-1',
      deviceName: 'iOS App',
      displayName: '初期太郎',
    });
    const loginBody = (await loginRes.json()) as {
      accessToken: string;
      user: { userId: string; friendCode: string };
    };

    const otpReq = await callApi('POST', '/api/v1/auth/otp/request', { email: 'acc@example.com' });
    const { challengeId } = (await otpReq.json()) as { challengeId: string };
    const linkRes = await callApi(
      'POST',
      '/api/v1/auth/otp/verify',
      { challengeId, code: emailSender.lastSent()?.otpCode },
      loginBody.accessToken,
    );
    expect(linkRes.status).toBe(200);

    // GET /api/v1/account: 両認証手段返却かつ暗号化トークン非露出
    const getRes = await callApi('GET', '/api/v1/account', undefined, loginBody.accessToken);
    expect(getRes.status).toBe(200);
    const getRawText = await getRes.text();
    expect(getRawText).not.toContain('appleRefreshTokenEnc');
    expect(getRawText).not.toContain('secret_apple_refresh_token_1');
    const accountBody = JSON.parse(getRawText) as {
      user: { userId: string; displayName: string; lockVersion: number };
      authProviders: Array<{ authProviderType: string; emailAddress: string | null }>;
    };
    expect(accountBody.user.displayName).toBe('初期太郎');
    expect(accountBody.user.lockVersion).toBe(1);
    expect(accountBody.authProviders).toHaveLength(2);

    // PATCH /api/v1/account 正常更新（LOCK_VERSION: 1 -> 2）
    const patchOk = await callApi(
      'PATCH',
      '/api/v1/account',
      { displayName: '更新太郎', baseVersion: 1 },
      loginBody.accessToken,
    );
    expect(patchOk.status).toBe(200);
    const patchOkBody = (await patchOk.json()) as {
      user: { displayName: string; lockVersion: number };
    };
    expect(patchOkBody.user.displayName).toBe('更新太郎');
    expect(patchOkBody.user.lockVersion).toBe(2);

    // 古い baseVersion: 1 での更新は 409 VERSION_CONFLICT と最新プロフィール同梱
    const conflictRes = await callApi(
      'PATCH',
      '/api/v1/account',
      { displayName: '競合太郎', baseVersion: 1 },
      loginBody.accessToken,
    );
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as {
      error: {
        code: string;
        details: { currentVersion: number; user: { displayName: string; lockVersion: number } };
      };
    };
    expect(conflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(conflictBody.error.details.currentVersion).toBe(2);
    expect(conflictBody.error.details.user.displayName).toBe('更新太郎');
    expect(conflictBody.error.details.user.lockVersion).toBe(2);

    // 不正表示名（17文字）は 400
    const badNameRes = await callApi(
      'PATCH',
      '/api/v1/account',
      { displayName: '12345678901234567', baseVersion: 2 },
      loginBody.accessToken,
    );
    expect(badNameRes.status).toBe(400);
    expect(((await badNameRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_DISPLAY_NAME',
    );
  });

  it('DELETE /api/v1/account は Apple /auth/revoke 失敗時に DB 無変更で 503 停止し、成功時は正本4段階削除①〜④を FK 整合維持のまま原子完遂する', async () => {
    const nowIso = clock.now().toIsoString();

    // 退会対象ユーザー（Apple + EMAIL_OTP 連携）を作成
    appleClient.register({
      idToken: 'apple-del-1',
      subjectId: 'sub-del-1',
      audience: 'io.github.shogokatogh.tenbako',
      email: 'withdraw@privaterelay.appleid.com',
      isPrivateEmail: true,
      refreshToken: 'apple_rt_withdraw_plain',
    });
    const loginRes = await callApi('POST', '/api/v1/auth/apple', {
      idToken: 'apple-del-1',
      authorizationCode: 'code:sub-del-1',
      deviceName: 'iOS App',
      displayName: '退会太郎',
    });
    const withdrawLogin = (await loginRes.json()) as {
      accessToken: string;
      user: { userId: string };
    };
    const withdrawId = withdrawLogin.user.userId;

    const otpReq = await callApi('POST', '/api/v1/auth/otp/request', { email: 'withdraw@example.com' });
    const { challengeId } = (await otpReq.json()) as { challengeId: string };
    await callApi(
      'POST',
      '/api/v1/auth/otp/verify',
      { challengeId, code: emailSender.lastSent()?.otpCode },
      withdrawLogin.accessToken,
    );
    // 退会者メールアドレスの追加未使用 OTP も投入して削除対象に含める
    clock.advanceSeconds(61);
    await callApi('POST', '/api/v1/auth/otp/request', { email: 'withdraw@example.com' });

    // 他者2名・フレンド関係・ゲスト・ルール・共有対局・PRIVATE(ACTIVE/DELETED)対局・対局共有URL・引き継ぎ申請を一式投入
    await gateway.executeBatch([
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, 'ACTIVE', ?, NULL, 1, ?, ?)`,
        bindings: ['u-other', 'OTHR2345', '同卓花子', nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, 'ACTIVE', ?, NULL, 1, ?, ?)`,
        bindings: ['u-third', 'THRD2345', '第三次郎', nowIso, nowIso, nowIso],
      },
      // フレンド関係（退会者発・他者発の両方）
      {
        sql: `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, 'ACCEPTED', NULL, ?, ?, 1, ?, ?)`,
        bindings: [withdrawId, 'u-other', nowIso, nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, 'PENDING', NULL, ?, NULL, 1, ?, ?)`,
        bindings: ['u-third', withdrawId, nowIso, nowIso, nowIso],
      },
      // 退会者所有ゲスト2件・他者所有ゲスト1件
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, NULL, NULL, 1, ?, ?)`,
        bindings: [withdrawId, 'g-w-shared', '退会側ゲスト', nowIso, nowIso],
      },
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, NULL, NULL, 1, ?, ?)`,
        bindings: [withdrawId, 'g-w-priv', '単独ゲスト', nowIso, nowIso],
      },
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, NULL, NULL, 1, ?, ?)`,
        bindings: ['u-other', 'g-o-1', '花子ゲスト', nowIso, nowIso],
      },
      // 退会者所有計算ルール
      {
        sql: `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, 'rule-w-1', 'ワンスリー', 'FOUR_PLAYER', 1, 25000, 30000, 300, 100, -100, -300, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 0, 1, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      // 退会者所有・他者所有のフリー計算ルールおよびフリー対局（ACTIVE/DELETED 双方）+ フリー半荘
      {
        sql: `INSERT INTO M_FREE_RULE (OWNER_USER_ID, FREE_RULE_ID, RULE_NAME, TABLE_PLAYER_COUNT, PRESET_FLG, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, 'frule-w-1', '退会者点5', 4, 1, 50, 100, 400, 200, 0, 1, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO M_FREE_RULE (OWNER_USER_ID, FREE_RULE_ID, RULE_NAME, TABLE_PLAYER_COUNT, PRESET_FLG, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('u-other', 'frule-o-1', '花子点5', 4, 1, 50, 100, 400, 200, 0, 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FREE_SESSION (FREE_SESSION_ID, OWNER_USER_ID, GAME_DATE, FREE_RULE_ID, APPLIED_RULE_NAME, APPLIED_TABLE_PLAYER_COUNT, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT, CHIP_DELTA_COUNT, MANUAL_TOTAL_FEE_AMOUNT, MEMO_TEXT, SESSION_STATUS, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('fs-w-active', ?, '2026-03-31', 'frule-w-1', '退会者点5', 4, 50, 100, 400, 200, 2, NULL, '有効フリー', 'ACTIVE', NULL, 1, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FREE_GAME (FREE_SESSION_ID, HALF_GAME_NO, FREE_GAME_ID, FINISH_RANK_NO, DIRECT_POINT_TENTH, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('fs-w-active', 1, 'fg-w-active-1', 1, 310, 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FREE_SESSION (FREE_SESSION_ID, OWNER_USER_ID, GAME_DATE, FREE_RULE_ID, APPLIED_RULE_NAME, APPLIED_TABLE_PLAYER_COUNT, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT, CHIP_DELTA_COUNT, MANUAL_TOTAL_FEE_AMOUNT, MEMO_TEXT, SESSION_STATUS, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('fs-w-deleted', ?, '2026-03-25', 'frule-w-1', '退会者点5', 4, 50, 100, 400, 200, 0, NULL, '削除済フリー', 'DELETED', ?, 2, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FREE_GAME (FREE_SESSION_ID, HALF_GAME_NO, FREE_GAME_ID, FINISH_RANK_NO, DIRECT_POINT_TENTH, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('fs-w-deleted', 1, 'fg-w-deleted-1', 4, -400, 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FREE_SESSION (FREE_SESSION_ID, OWNER_USER_ID, GAME_DATE, FREE_RULE_ID, APPLIED_RULE_NAME, APPLIED_TABLE_PLAYER_COUNT, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT, CHIP_DELTA_COUNT, MANUAL_TOTAL_FEE_AMOUNT, MEMO_TEXT, SESSION_STATUS, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('fs-other-keep', 'u-other', '2026-03-31', 'frule-o-1', '花子点5', 4, 50, 100, 400, 200, 0, NULL, '花子フリー', 'ACTIVE', NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_FREE_GAME (FREE_SESSION_ID, HALF_GAME_NO, FREE_GAME_ID, FINISH_RANK_NO, DIRECT_POINT_TENTH, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('fs-other-keep', 1, 'fg-other-keep-1', 2, 120, 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      // 共有対局（SHARED, ACTIVE）
      {
        sql: `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-shared', '2026-04-01', 'FOUR_PLAYER', NULL, 'point', NULL, 50, 100, 'equal', '共有対局', 'SHARED', 'ACTIVE', ?, NULL, NULL, 1, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-shared', 1, 'USER', ?, NULL, NULL, '退会太郎', 0, 0, 0, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-shared', 2, 'USER', 'u-other', NULL, NULL, '同卓花子', 0, 0, 0, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-shared', 3, 'GUEST', NULL, ?, 'g-w-shared', '退会側ゲスト', 0, 0, 0, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-shared', 4, 'GUEST', NULL, 'u-other', 'g-o-1', '花子ゲスト', 0, 0, 0, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_HALF_GAME (GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-shared', 1, 'hg-shared-1', 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_HALF_GAME_ENTRY (GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO, TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH, TOBI_TARGET_SLOT_NO, YAKITORI_FLG, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-shared', 1, 1, 0, NULL, 200, NULL, 0, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_SETTLED_TRANSFER (GAME_SESSION_ID, FROM_SLOT_NO, TO_SLOT_NO, TRANSFER_AMOUNT, COMPLETED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-shared', 2, 1, 1000, ?, ?, ?)`,
        bindings: [nowIso, nowIso, nowIso],
      },
      // 単独 PRIVATE 対局（ACTIVE、子テーブル全種あり）
      {
        sql: `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-priv-active', '2026-03-30', 'FOUR_PLAYER', NULL, 'point', NULL, 50, 100, 'equal', '単独有効', 'PRIVATE', 'ACTIVE', ?, NULL, NULL, 1, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-priv-active', 1, 'USER', ?, NULL, NULL, '退会太郎', 0, 0, 0, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-priv-active', 2, 'GUEST', NULL, ?, 'g-w-priv', '単独ゲスト', 0, 0, 0, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_HALF_GAME (GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-priv-active', 1, 'hg-priv-a-1', 1, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_HALF_GAME_ENTRY (GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO, TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH, TOBI_TARGET_SLOT_NO, YAKITORI_FLG, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-priv-active', 1, 1, 0, NULL, 100, NULL, 0, ?, ?)`,
        bindings: [nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_SETTLED_TRANSFER (GAME_SESSION_ID, FROM_SLOT_NO, TO_SLOT_NO, TRANSFER_AMOUNT, COMPLETED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-priv-active', 2, 1, 500, ?, ?, ?)`,
        bindings: [nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_SESSION_PUBLIC_SHARE (GAME_SESSION_ID, PUBLIC_TOKEN, PUBLIC_ENABLED_FLG, GUEST_JOIN_ENABLED_FLG, TOKEN_ROTATED_DATETIME, EXPIRES_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-priv-active', 'pubtoken_priv_active_001', 1, 1, ?, NULL, 1, ?, ?)`,
        bindings: [nowIso, nowIso, nowIso],
      },
      // 単独 PRIVATE 対局（DELETED）
      {
        sql: `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-priv-deleted', '2026-03-20', 'FOUR_PLAYER', NULL, 'point', NULL, 50, 100, 'equal', '単独削除済', 'PRIVATE', 'DELETED', ?, ?, ?, 2, ?, ?)`,
        bindings: [withdrawId, withdrawId, nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('s-priv-deleted', 1, 'USER', ?, NULL, NULL, '退会太郎', 0, 0, 0, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso],
      },
      // 引き継ぎ申請: TARGET_USER_ID = 退会者（PENDING → CANCELLED 対象）および OWNER_USER_ID = 退会者（全件物理削除対象）
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('claim-target-pending', 'u-other', 'g-o-1', ?, 'PENDING', ?, NULL, 1, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('claim-owner-pending', ?, 'g-w-shared', 'u-other', 'PENDING', ?, NULL, 1, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('claim-owner-rejected', ?, 'g-w-priv', 'u-third', 'REJECTED', ?, ?, 2, ?, ?)`,
        bindings: [withdrawId, nowIso, nowIso, nowIso, nowIso],
      },
    ]);

    // 0. 不正 HTTP メソッド 405 および baseVersion 不一致時は Apple revoke 前に 409 VERSION_CONFLICT で停止すること
    expect((await callApi('POST', '/api/v1/account', {}, withdrawLogin.accessToken)).status).toBe(405);
    const versionMismatchDelete = await callApi(
      'DELETE',
      '/api/v1/account',
      { baseVersion: 99 },
      withdrawLogin.accessToken,
    );
    expect(versionMismatchDelete.status).toBe(409);
    expect(((await versionMismatchDelete.json()) as { error: { code: string } }).error.code).toBe(
      'VERSION_CONFLICT',
    );
    expect(appleClient.revokedHistory()).toEqual([]);

    // 0.5 バッチ内の楽観ロック前提ガード検証: 不一致の expectedLockVersion で直接実行しても全テーブルが1行も変更されないこと
    const deletionRepo = new AccountDeletionRepository(gateway);
    const guardRejected = await deletionRepo.executeFourStageDeletion({
      userId: withdrawId,
      expectedLockVersion: 999,
      now: clock.now(),
    });
    expect(guardRejected).toBe(false);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_GAME_SESSION WHERE GAME_SESSION_ID IN ('s-priv-active', 's-priv-deleted')`))?.cnt,
    ).toBe(2);
    expect(
      (await gateway.queryFirst<{ PARTICIPANT_TYPE: string }>(`SELECT PARTICIPANT_TYPE FROM T_GAME_PARTICIPANT WHERE GAME_SESSION_ID = 's-shared' AND PARTICIPANT_SLOT_NO = 1`))?.PARTICIPANT_TYPE,
    ).toBe('USER');
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_EMAIL_OTP WHERE EMAIL_ADDRESS = 'withdraw@example.com'`))?.cnt,
    ).toBeGreaterThan(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM M_USER_AUTH WHERE USER_ID = ?`, [withdrawId]))?.cnt,
    ).toBe(2);
    expect(
      (await gateway.queryFirst<{ CLAIM_STATUS: string }>(`SELECT CLAIM_STATUS FROM T_GUEST_CLAIM_REQUEST WHERE CLAIM_REQUEST_ID = 'claim-target-pending'`))?.CLAIM_STATUS,
    ).toBe('PENDING');
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_FREE_SESSION WHERE OWNER_USER_ID = ?`, [withdrawId]))?.cnt,
    ).toBe(2);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_FREE_GAME WHERE FREE_SESSION_ID IN ('fs-w-active', 'fs-w-deleted')`))?.cnt,
    ).toBe(2);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM M_FREE_RULE WHERE OWNER_USER_ID = ?`, [withdrawId]))?.cnt,
    ).toBe(1);

    // 1. Apple /auth/revoke 失敗時は 503 で停止し DB に一切変更がないこと
    appleClient.setFailRevoke(true);
    const failedDelete = await callApi('DELETE', '/api/v1/account', undefined, withdrawLogin.accessToken);
    expect(failedDelete.status).toBe(503);
    expect(((await failedDelete.json()) as { error: { code: string } }).error.code).toBe(
      'APPLE_REVOKE_FAILED',
    );
    const userStillActive = await gateway.queryFirst<{ USER_STATUS: string }>(
      `SELECT USER_STATUS FROM M_USER WHERE USER_ID = ?`,
      [withdrawId],
    );
    expect(userStillActive?.USER_STATUS).toBe('ACTIVE');
    const privStillExists = await gateway.queryFirst<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM T_GAME_SESSION WHERE GAME_SESSION_ID IN ('s-priv-active', 's-priv-deleted')`,
    );
    expect(privStillExists?.cnt).toBe(2);

    // 2. Apple /auth/revoke 成功時は正本4段階削除①〜④を一貫完遂する
    appleClient.setFailRevoke(false);
    const deleteRes = await callApi('DELETE', '/api/v1/account', undefined, withdrawLogin.accessToken);
    expect(deleteRes.status).toBe(200);
    const deleteBody = (await deleteRes.json()) as { deleted: boolean; deletedAt: string };
    expect(deleteBody.deleted).toBe(true);
    expect(appleClient.revokedHistory()).toEqual([
      {
        refreshToken: 'apple_rt_withdraw_plain',
        clientId: 'io.github.shogokatogh.tenbako',
      },
    ]);

    // 手順①検証: 共有対局の退会者本人枠(slot 1)・退会者所有ゲスト枠(slot 3)は WITHDRAWN 化かつ表示名維持、他者枠(slot 2,4)と半荘明細は保全
    const sharedParticipants = await gateway.queryAll<{
      PARTICIPANT_SLOT_NO: number;
      PARTICIPANT_TYPE: string;
      USER_ID: string | null;
      OWNER_USER_ID: string | null;
      GUEST_PLAYER_ID: string | null;
      PARTICIPANT_DISPLAY_NAME: string;
    }>(
      `SELECT PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME
         FROM T_GAME_PARTICIPANT
        WHERE GAME_SESSION_ID = 's-shared'
        ORDER BY PARTICIPANT_SLOT_NO`,
    );
    expect(sharedParticipants).toEqual([
      {
        PARTICIPANT_SLOT_NO: 1,
        PARTICIPANT_TYPE: 'WITHDRAWN',
        USER_ID: null,
        OWNER_USER_ID: null,
        GUEST_PLAYER_ID: null,
        PARTICIPANT_DISPLAY_NAME: '退会太郎',
      },
      {
        PARTICIPANT_SLOT_NO: 2,
        PARTICIPANT_TYPE: 'USER',
        USER_ID: 'u-other',
        OWNER_USER_ID: null,
        GUEST_PLAYER_ID: null,
        PARTICIPANT_DISPLAY_NAME: '同卓花子',
      },
      {
        PARTICIPANT_SLOT_NO: 3,
        PARTICIPANT_TYPE: 'WITHDRAWN',
        USER_ID: null,
        OWNER_USER_ID: null,
        GUEST_PLAYER_ID: null,
        PARTICIPANT_DISPLAY_NAME: '退会側ゲスト',
      },
      {
        PARTICIPANT_SLOT_NO: 4,
        PARTICIPANT_TYPE: 'GUEST',
        USER_ID: null,
        OWNER_USER_ID: 'u-other',
        GUEST_PLAYER_ID: 'g-o-1',
        PARTICIPANT_DISPLAY_NAME: '花子ゲスト',
      },
    ]);
    const sharedEntries = await gateway.queryFirst<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM T_HALF_GAME_ENTRY WHERE GAME_SESSION_ID = 's-shared'`,
    );
    expect(sharedEntries?.cnt).toBe(1);

    // 手順②検証: 単独 PRIVATE 対局（ACTIVE・DELETED 双方）および退会者所有フリー対局（ACTIVE・DELETED 双方）・フリー半荘が完全物理削除され、他者所有フリー対局は保全
    const remainingPrivate = await gateway.queryFirst<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM T_GAME_SESSION WHERE GAME_SESSION_ID IN ('s-priv-active', 's-priv-deleted')`,
    );
    expect(remainingPrivate?.cnt).toBe(0);
    const remainingPublicShares = await gateway.queryFirst<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM T_SESSION_PUBLIC_SHARE WHERE GAME_SESSION_ID = 's-priv-active'`,
    );
    expect(remainingPublicShares?.cnt).toBe(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_FREE_GAME WHERE FREE_SESSION_ID IN ('fs-w-active', 'fs-w-deleted')`))?.cnt,
    ).toBe(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_FREE_SESSION WHERE OWNER_USER_ID = ?`, [withdrawId]))?.cnt,
    ).toBe(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_FREE_SESSION WHERE FREE_SESSION_ID = 'fs-other-keep'`))?.cnt,
    ).toBe(1);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_FREE_GAME WHERE FREE_GAME_ID = 'fg-other-keep-1'`))?.cnt,
    ).toBe(1);

    // 手順③検証: TARGET=退会者の PENDING 申請は CANCELLED 化、OWNER=退会者の申請は全件物理削除
    const remainingClaims = await gateway.queryAll<{
      CLAIM_REQUEST_ID: string;
      CLAIM_STATUS: string;
      RESPONDED_DATETIME: string | null;
    }>(`SELECT CLAIM_REQUEST_ID, CLAIM_STATUS, RESPONDED_DATETIME FROM T_GUEST_CLAIM_REQUEST`);
    expect(remainingClaims).toEqual([
      {
        CLAIM_REQUEST_ID: 'claim-target-pending',
        CLAIM_STATUS: 'CANCELLED',
        RESPONDED_DATETIME: clock.now().toIsoString(),
      },
    ]);

    // 手順④検証: 所有台帳・認証・社交・OTP 物理削除と M_USER の DELETED 確定
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM M_GUEST_PLAYER WHERE OWNER_USER_ID = ?`, [withdrawId]))?.cnt,
    ).toBe(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM M_GUEST_PLAYER WHERE OWNER_USER_ID = 'u-other'`))?.cnt,
    ).toBe(1);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM M_SCORING_RULE WHERE OWNER_USER_ID = ?`, [withdrawId]))?.cnt,
    ).toBe(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM M_FREE_RULE WHERE OWNER_USER_ID = ?`, [withdrawId]))?.cnt,
    ).toBe(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM M_FREE_RULE WHERE OWNER_USER_ID = 'u-other'`))?.cnt,
    ).toBe(1);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM M_USER_AUTH WHERE USER_ID = ?`, [withdrawId]))?.cnt,
    ).toBe(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_REFRESH_TOKEN WHERE USER_ID = ?`, [withdrawId]))?.cnt,
    ).toBe(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_FRIEND_RELATION WHERE REQUESTER_USER_ID = ? OR ADDRESSEE_USER_ID = ?`, [withdrawId, withdrawId]))?.cnt,
    ).toBe(0);
    expect(
      (await gateway.queryFirst<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM T_EMAIL_OTP WHERE EMAIL_ADDRESS = 'withdraw@example.com'`))?.cnt,
    ).toBe(0);

    const deletedUser = await gateway.queryFirst<{
      USER_STATUS: string;
      DISPLAY_NAME: string;
      DELETED_DATETIME: string | null;
    }>(`SELECT USER_STATUS, DISPLAY_NAME, DELETED_DATETIME FROM M_USER WHERE USER_ID = ?`, [
      withdrawId,
    ]);
    expect(deletedUser).toEqual({
      USER_STATUS: 'DELETED',
      DISPLAY_NAME: '退会済みユーザー',
      DELETED_DATETIME: clock.now().toIsoString(),
    });

    // 退会後の GET / PATCH は 401 ACCOUNT_DELETED、HTTP 経由の再削除 DELETE /api/v1/account は STATE-M_USER-004 により 409 ACCOUNT_ALREADY_DELETED
    const afterDeleteGet = await callApi('GET', '/api/v1/account', undefined, withdrawLogin.accessToken);
    expect(afterDeleteGet.status).toBe(401);
    expect(((await afterDeleteGet.json()) as { error: { code: string } }).error.code).toBe(
      'ACCOUNT_DELETED',
    );
    const afterDeletePatch = await callApi(
      'PATCH',
      '/api/v1/account',
      { displayName: '復帰不可', baseVersion: 2 },
      withdrawLogin.accessToken,
    );
    expect(afterDeletePatch.status).toBe(401);

    const afterDeleteHttpReDelete = await callApi(
      'DELETE',
      '/api/v1/account',
      undefined,
      withdrawLogin.accessToken,
    );
    expect(afterDeleteHttpReDelete.status).toBe(409);
    expect(((await afterDeleteHttpReDelete.json()) as { error: { code: string } }).error.code).toBe(
      'ACCOUNT_ALREADY_DELETED',
    );

    const directService = new AccountService({
      config: new WorkerConfig(env),
      userRepository: new UserRepository(gateway),
      deletionRepository: new AccountDeletionRepository(gateway),
      aesGcmCipher: new AesGcmCipher(TEST_ENCRYPTION_KEY),
      appleIdentityClient: appleClient,
      clock,
      roomGateway: new GameSessionRoomGateway(roomNamespace),
    });
    const deletedRecord = await new UserRepository(gateway).findById(withdrawId);
    await expect(directService.deleteAccount(deletedRecord!)).rejects.toMatchObject({
      status: 409,
      code: 'ACCOUNT_ALREADY_DELETED',
    });
  });

  it('Web 版 Sign in with Apple（APPLE_SERVICE_ID）利用者の削除で発行時と同一の APPLE_SERVICE_ID が /auth/revoke へ渡され、110件の対局もバインド上限なしで bootstrap・削除できる', async () => {
    appleClient.register({
      idToken: 'apple-web-user-1',
      subjectId: 'sub-web-user-1',
      audience: 'io.github.shogokatogh.tenbako.web',
      email: 'webuser@example.com',
      isPrivateEmail: false,
      refreshToken: 'apple_rt_web_service_id',
    });

    const loginRes = await callApi('POST', '/api/v1/auth/apple', {
      idToken: 'apple-web-user-1',
      authorizationCode: 'code:sub-web-user-1',
      deviceName: 'Web / Chrome',
      displayName: 'ウェブ太郎',
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as {
      accessToken: string;
      user: { userId: string };
    };
    const userId = loginBody.user.userId;
    const nowIso = clock.now().toIsoString();

    // D1 の 100 バインド上限を超える 110 件の PRIVATE 対局を投入
    const insertStatements = [];
    for (let i = 1; i <= 110; i += 1) {
      const sid = `sess-bulk-${String(i).padStart(3, '0')}`;
      insertStatements.push({
        sql: `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, '2026-04-01', 'FOUR_PLAYER', NULL, 'point', NULL, 50, 0, 'equal', '', 'PRIVATE', 'ACTIVE', ?, NULL, NULL, 1, ?, ?)`,
        bindings: [sid, userId, nowIso, nowIso],
      });
      insertStatements.push({
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, 1, 'USER', ?, NULL, NULL, 'ウェブ太郎', 0, 0, 0, ?, ?)`,
        bindings: [sid, userId, nowIso, nowIso],
      });
    }
    await gateway.executeBatch(insertStatements);

    // 110件の対局が存在しても GET /api/v1/sync/bootstrap がバインド上限エラーなく全件取得できること
    const bootRes = await callApi('GET', '/api/v1/sync/bootstrap', undefined, loginBody.accessToken);
    expect(bootRes.status).toBe(200);
    const bootBody = (await bootRes.json()) as { sessions: unknown[] };
    expect(bootBody.sessions).toHaveLength(110);

    // DELETE /api/v1/account で APPLE_SERVICE_ID が revoke へ渡され、110件の PRIVATE 対局も一括物理削除されること
    const deleteRes = await callApi('DELETE', '/api/v1/account', undefined, loginBody.accessToken);
    expect(deleteRes.status).toBe(200);
    expect(appleClient.revokedHistory()).toEqual([
      {
        refreshToken: 'apple_rt_web_service_id',
        clientId: 'io.github.shogokatogh.tenbako.web',
      },
    ]);
    const remainingSessions = await gateway.queryFirst<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM T_GAME_SESSION WHERE CREATED_USER_ID = ?`,
      [userId],
    );
    expect(remainingSessions?.cnt).toBe(0);
  });
});
