import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { WorkerRouter } from '../../src/router/WorkerRouter.js';
import { InMemoryIdempotencyStore } from '../../src/security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import type { BootstrapFreeSessionItem } from '../../src/values/FreeSessionSnapshot.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { RecordingEmailSender } from '../fakes/RecordingEmailSender.js';
import { StubAppleIdentityClient } from '../fakes/StubAppleIdentityClient.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

describe('フリー対局 CRUD・更新 Mutations API（/api/v1/free-sessions、DO不使用）実 SQLite 結合テスト', () => {
  let db: SqliteD1Database;
  let gateway: D1DatabaseGateway;
  let clock: FixedClock;
  let emailSender: RecordingEmailSender;
  let appleClient: StubAppleIdentityClient;
  let rateLimiter: InMemoryRateLimiter;
  let idempotencyStore: InMemoryIdempotencyStore;
  let env: WorkerEnv;
  let router: WorkerRouter;

  const callApi = async (
    method: string,
    path: string,
    body?: unknown,
    bearerToken?: string,
  ): Promise<Response> => {
    const headers: Record<string, string> = {
      'CF-Connecting-IP': '203.0.113.55',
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
    const idToken = `apple-fsess-${suffix}`;
    const subjectId = `sub-fsess-${suffix}`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email: `fsess-${suffix}@example.com`,
      isPrivateEmail: false,
      refreshToken: `rt-fsess-${suffix}`,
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

  const createFreeRule = async (
    accessToken: string,
    freeRuleId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<void> => {
    const res = await callApi(
      'POST',
      '/api/v1/free-rules',
      {
        freeRuleId,
        ruleName: 'フリー4人 (点5)',
        tablePlayerCount: 4,
        isPreset: false,
        pointRateAmount: 50,
        chipRateAmount: 100,
        gameFeeAmount: 400,
        topPrizeFeeAmount: 200,
        ...overrides,
      },
      accessToken,
    );
    expect(res.status).toBe(201);
  };

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applyMigrationsDirectory();
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-07T10:00:00.000Z');
    emailSender = new RecordingEmailSender();
    appleClient = new StubAppleIdentityClient();
    rateLimiter = new InMemoryRateLimiter();
    idempotencyStore = new InMemoryIdempotencyStore();
    // GAME_SESSION_ROOM 未バインドでもフリー対局 API 全操作が完遂することを保証（DO 不使用）
    env = {
      DB: db,
      GAME_SESSION_ROOM: undefined,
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
    db.close();
  });

  it('認証(401)・所有者認可(403)・不在(404)・作成時ルール凍結・mutationId冪等・DO不使用・一覧整列を検証する', async () => {
    // 未認証は全エンドポイント 401
    expect((await callApi('GET', '/api/v1/free-sessions')).status).toBe(401);
    expect(
      (
        await callApi('POST', '/api/v1/free-sessions', {
          mutationId: 'm-0',
          gameDate: '2026-04-07',
          freeRuleId: 'fr-4',
        })
      ).status,
    ).toBe(401);
    expect((await callApi('GET', '/api/v1/free-sessions/fs-1')).status).toBe(401);
    expect(
      (
        await callApi('POST', '/api/v1/free-sessions/fs-1/mutations', {
          mutationId: 'm-1',
          baseVersion: 1,
          commandType: 'DELETE_SESSION',
        })
      ).status,
    ).toBe(401);

    const owner = await registerUser('owner', 'オーナー太郎');
    const other = await registerUser('other', '他者花子');

    await createFreeRule(owner.accessToken, 'fr-4', {
      ruleName: 'マーチャオ点5',
      tablePlayerCount: 4,
      pointRateAmount: 50,
      chipRateAmount: 100,
      gameFeeAmount: 400,
      topPrizeFeeAmount: 200,
    });
    await createFreeRule(owner.accessToken, 'fr-3', {
      ruleName: '三麻点5',
      tablePlayerCount: 3,
      pointRateAmount: 50,
      chipRateAmount: 200,
      gameFeeAmount: 300,
      topPrizeFeeAmount: 200,
    });

    // 不正メソッド・不正パス・不正入力（405/404/400）
    const m405Col = await callApi('DELETE', '/api/v1/free-sessions', undefined, owner.accessToken);
    expect(m405Col.status).toBe(405);
    expect(m405Col.headers.get('Allow')).toBe('GET, POST, OPTIONS');
    const m405Item = await callApi('PATCH', '/api/v1/free-sessions/fs-1', {}, owner.accessToken);
    expect(m405Item.status).toBe(405);
    expect(m405Item.headers.get('Allow')).toBe('GET, OPTIONS');
    const m405Mut = await callApi(
      'GET',
      '/api/v1/free-sessions/fs-1/mutations',
      undefined,
      owner.accessToken,
    );
    expect(m405Mut.status).toBe(405);
    expect(m405Mut.headers.get('Allow')).toBe('POST, OPTIONS');
    expect((await callApi('GET', '/api/v1/free-sessions/fs-1/unknown', undefined, owner.accessToken)).status).toBe(404);
    expect((await callApi('GET', '/api/v1/free-sessions/not-found', undefined, owner.accessToken)).status).toBe(404);

    // 作成バリデーション 400
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-sessions',
          { mutationId: 'm-bad-date', gameDate: '2026-02-30', freeRuleId: 'fr-4' },
          owner.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-sessions',
          { mutationId: 'm-bad-rule', gameDate: '2026-04-07', freeRuleId: 'no-such-rule' },
          owner.accessToken,
        )
      ).status,
    ).toBe(400);

    // 正常作成（4人フリー、M_FREE_RULE 参照凍結）
    const createPayload = {
      mutationId: 'm-create-1',
      freeSessionId: 'fs-1',
      gameDate: '2026-04-07',
      freeRuleId: 'fr-4',
      memoText: '渋谷店',
    };
    const createRes = await callApi('POST', '/api/v1/free-sessions', createPayload, owner.accessToken);
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      mutationId: string;
      freeSession: BootstrapFreeSessionItem;
    };
    expect(created).toEqual({
      mutationId: 'm-create-1',
      freeSession: {
        freeSessionId: 'fs-1',
        ownerUserId: owner.userId,
        gameDate: '2026-04-07',
        freeRuleId: 'fr-4',
        appliedRuleName: 'マーチャオ点5',
        appliedTablePlayerCount: 4,
        pointRateAmount: 50,
        chipRateAmount: 100,
        gameFeeAmount: 400,
        topPrizeFeeAmount: 200,
        chipDeltaCount: 0,
        manualTotalFeeAmount: null,
        memoText: '渋谷店',
        sessionStatus: 'ACTIVE',
        deletedDatetime: null,
        lockVersion: 1,
        games: [],
      },
    });

    // 同一 mutationId 再送は冪等返却（二重登録なし）
    const replayRes = await callApi('POST', '/api/v1/free-sessions', createPayload, owner.accessToken);
    expect(replayRes.status).toBe(201);
    expect(await replayRes.json()).toEqual(created);

    // 別 mutationId で重複 freeSessionId -> 409 FREE_SESSION_ID_ALREADY_EXISTS
    const dupRes = await callApi(
      'POST',
      '/api/v1/free-sessions',
      { ...createPayload, mutationId: 'm-create-dup' },
      owner.accessToken,
    );
    expect(dupRes.status).toBe(409);
    expect(((await dupRes.json()) as { error: { code: string } }).error.code).toBe(
      'FREE_SESSION_ID_ALREADY_EXISTS',
    );

    // M_FREE_RULE を後から編集しても既存 fs-1 の凍結単価・名称は不変
    expect(
      (
        await callApi(
          'PATCH',
          '/api/v1/free-rules/fr-4',
          {
            baseVersion: 1,
            ruleName: '改名後マーチャオ',
            tablePlayerCount: 4,
            pointRateAmount: 100,
            chipRateAmount: 500,
            gameFeeAmount: 600,
            topPrizeFeeAmount: 300,
          },
          owner.accessToken,
        )
      ).status,
    ).toBe(200);
    const getAfterRuleEdit = (await (
      await callApi('GET', '/api/v1/free-sessions/fs-1', undefined, owner.accessToken)
    ).json()) as { freeSession: BootstrapFreeSessionItem };
    expect(getAfterRuleEdit.freeSession.appliedRuleName).toBe('マーチャオ点5');
    expect(getAfterRuleEdit.freeSession.gameFeeAmount).toBe(400);

    // 2件目作成（3人フリー、翌日日付）
    clock.advanceSeconds(10);
    const create2Res = await callApi(
      'POST',
      '/api/v1/free-sessions',
      {
        mutationId: 'm-create-2',
        freeSessionId: 'fs-2',
        gameDate: '2026-04-08',
        freeRuleId: 'fr-3',
      },
      owner.accessToken,
    );
    expect(create2Res.status).toBe(201);

    // 一覧は対局日降順（fs-2, fs-1）かつ他者一覧は 0 件
    const ownerList = (await (
      await callApi('GET', '/api/v1/free-sessions', undefined, owner.accessToken)
    ).json()) as { freeSessions: BootstrapFreeSessionItem[] };
    expect(ownerList.freeSessions.map((s) => s.freeSessionId)).toEqual(['fs-2', 'fs-1']);
    const otherList = (await (
      await callApi('GET', '/api/v1/free-sessions', undefined, other.accessToken)
    ).json()) as { freeSessions: BootstrapFreeSessionItem[] };
    expect(otherList.freeSessions).toEqual([]);

    // 他者ユーザーによる詳細取得・更新は 403 FREE_SESSION_FORBIDDEN（AUTH-CLD-008）
    const otherGet = await callApi('GET', '/api/v1/free-sessions/fs-1', undefined, other.accessToken);
    expect(otherGet.status).toBe(403);
    expect(((await otherGet.json()) as { error: { code: string } }).error.code).toBe(
      'FREE_SESSION_FORBIDDEN',
    );
    const otherMut = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-1/mutations',
      {
        mutationId: 'm-other-1',
        baseVersion: 1,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: 5 },
      },
      other.accessToken,
    );
    expect(otherMut.status).toBe(403);
    expect(((await otherMut.json()) as { error: { code: string } }).error.code).toBe(
      'FREE_SESSION_FORBIDDEN',
    );
  });

  it('全 mutations コマンド（設定・半荘登録済卓人数変更禁止・換算・チップ・手動ゲーム代・半荘追加/編集/削除再採番・3人着順制約・楽観ロック409 latestSnapshot・冪等性・状態遷移410/409/403）を検証する', async () => {
    const owner = await registerUser('mut-owner', '編集太郎');
    const other = await registerUser('mut-other', '部外者');

    await createFreeRule(owner.accessToken, 'fr-4-a', {
      ruleName: 'フリー4人点5',
      tablePlayerCount: 4,
      pointRateAmount: 50,
      chipRateAmount: 100,
      gameFeeAmount: 400,
      topPrizeFeeAmount: 200,
    });
    await createFreeRule(owner.accessToken, 'fr-4-b', {
      ruleName: 'フリー4人点ピン',
      tablePlayerCount: 4,
      pointRateAmount: 100,
      chipRateAmount: 500,
      gameFeeAmount: 600,
      topPrizeFeeAmount: 200,
    });
    await createFreeRule(owner.accessToken, 'fr-3-a', {
      ruleName: 'フリー3人点5',
      tablePlayerCount: 3,
      pointRateAmount: 50,
      chipRateAmount: 200,
      gameFeeAmount: 300,
      topPrizeFeeAmount: 200,
    });

    const createRes = await callApi(
      'POST',
      '/api/v1/free-sessions',
      {
        mutationId: 'm-s-create',
        freeSessionId: 'fs-mut',
        gameDate: '2026-04-07',
        freeRuleId: 'fr-4-a',
      },
      owner.accessToken,
    );
    expect(createRes.status).toBe(201);

    // 1. 半荘0件時は 4人→3人 ルール変更が可能（v1 -> v2）
    const switchTo3Res = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-to-3p',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-08',
          freeRuleId: 'fr-3-a',
          gameFeeAmount: 350,
          topPrizeFeeAmount: 250,
          memoText: '三麻へ変更',
        },
      },
      owner.accessToken,
    );
    expect(switchTo3Res.status).toBe(200);
    const afterSwitch3 = (await switchTo3Res.json()) as {
      lockVersion: number;
      freeSession: BootstrapFreeSessionItem;
    };
    expect(afterSwitch3.lockVersion).toBe(2);
    expect(afterSwitch3.freeSession.appliedRuleName).toBe('フリー3人点5');
    expect(afterSwitch3.freeSession.appliedTablePlayerCount).toBe(3);
    expect(afterSwitch3.freeSession.pointRateAmount).toBe(50);
    expect(afterSwitch3.freeSession.chipRateAmount).toBe(200);
    expect(afterSwitch3.freeSession.gameFeeAmount).toBe(350);
    expect(afterSwitch3.freeSession.topPrizeFeeAmount).toBe(250);
    expect(afterSwitch3.freeSession.memoText).toBe('三麻へ変更');

    // 2. 3人フリーで着順 4 は 400 INVALID_FINISH_RANK で拒否
    const badRank3p = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-bad-rank-3p',
        baseVersion: 2,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-bad', finishRankNo: 4, directPointTenth: -300 },
      },
      owner.accessToken,
    );
    expect(badRank3p.status).toBe(400);
    expect(((await badRank3p.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_FINISH_RANK',
    );

    // 3. 半荘3件追加（v2 -> v3 -> v4 -> v5）
    const addG1 = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-add-1',
        baseVersion: 2,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-1', finishRankNo: 1, directPointTenth: 325 },
      },
      owner.accessToken,
    );
    expect(addG1.status).toBe(200);
    const addG2 = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-add-2',
        baseVersion: 3,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-2', finishRankNo: 3, directPointTenth: -215 },
      },
      owner.accessToken,
    );
    expect(addG2.status).toBe(200);
    const addG3 = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-add-3',
        baseVersion: 4,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-3', finishRankNo: 2, directPointTenth: 0 },
      },
      owner.accessToken,
    );
    expect(addG3.status).toBe(200);

    // 重複 freeGameId は 409 FREE_GAME_ID_ALREADY_EXISTS
    const dupGame = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-add-dup',
        baseVersion: 5,
        commandType: 'ADD_FREE_GAME',
        payload: { freeGameId: 'fg-1', finishRankNo: 1, directPointTenth: 100 },
      },
      owner.accessToken,
    );
    expect(dupGame.status).toBe(409);
    expect(((await dupGame.json()) as { error: { code: string } }).error.code).toBe(
      'FREE_GAME_ID_ALREADY_EXISTS',
    );

    // 4. 半荘1件以上登録済み時は卓人数が異なるルール（3人 -> 4人）への変更を 400 で拒否（STATE-T_FREE_SESSION-002 / RULE-FREE-003）
    const forbidTableChange = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-forbid-4p',
        baseVersion: 5,
        commandType: 'UPDATE_SETTINGS',
        payload: { freeRuleId: 'fr-4-b' },
      },
      owner.accessToken,
    );
    expect(forbidTableChange.status).toBe(400);
    expect(((await forbidTableChange.json()) as { error: { code: string } }).error.code).toBe(
      'TABLE_PLAYER_COUNT_CHANGE_FORBIDDEN',
    );

    // 5. 半荘編集（fg-2: 3着 -> 1着, -215 -> 450, v5 -> v6）
    const updG2 = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-upd-2',
        baseVersion: 5,
        commandType: 'UPDATE_FREE_GAME',
        payload: { freeGameId: 'fg-2', finishRankNo: 1, directPointTenth: 450 },
      },
      owner.accessToken,
    );
    expect(updG2.status).toBe(200);
    const afterUpdG2 = (await updG2.json()) as {
      lockVersion: number;
      freeSession: BootstrapFreeSessionItem;
    };
    expect(afterUpdG2.lockVersion).toBe(6);
    expect(afterUpdG2.freeSession.games[1]).toEqual({
      halfGameNo: 2,
      freeGameId: 'fg-2',
      finishRankNo: 1,
      directPointTenth: 450,
      lockVersion: 2,
    });

    // 不在半荘編集・削除は 404 FREE_GAME_NOT_FOUND
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-sessions/fs-mut/mutations',
          {
            mutationId: 'm-upd-missing',
            baseVersion: 6,
            commandType: 'UPDATE_FREE_GAME',
            payload: { freeGameId: 'no-game', finishRankNo: 1, directPointTenth: 100 },
          },
          owner.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-sessions/fs-mut/mutations',
          {
            mutationId: 'm-del-missing',
            baseVersion: 6,
            commandType: 'DELETE_FREE_GAME',
            payload: { freeGameId: 'no-game' },
          },
          owner.accessToken,
        )
      ).status,
    ).toBe(404);

    // 6. 中間半荘削除（fg-2 削除 -> fg-3 が halfGameNo=2 へ昇順連番再採番、v6 -> v7）
    const delG2 = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-del-2',
        baseVersion: 6,
        commandType: 'DELETE_FREE_GAME',
        payload: { freeGameId: 'fg-2' },
      },
      owner.accessToken,
    );
    expect(delG2.status).toBe(200);
    const afterDelG2 = (await delG2.json()) as {
      lockVersion: number;
      freeSession: BootstrapFreeSessionItem;
    };
    expect(afterDelG2.lockVersion).toBe(7);
    expect(afterDelG2.freeSession.games.map((g) => [g.halfGameNo, g.freeGameId])).toEqual([
      [1, 'fg-1'],
      [2, 'fg-3'],
    ]);

    // 7. UPDATE_RATES（v7 -> v8）・UPDATE_CHIPS（v8 -> v9）・UPDATE_MANUAL_TOTAL_FEE 設定/解除（v9 -> v10 -> v11）
    const updRates = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-rates',
        baseVersion: 7,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 100, chipRateAmount: 300 },
      },
      owner.accessToken,
    );
    expect(updRates.status).toBe(200);
    expect(((await updRates.json()) as { freeSession: BootstrapFreeSessionItem }).freeSession.pointRateAmount).toBe(100);

    const updChips = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-chips',
        baseVersion: 8,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: -4 },
      },
      owner.accessToken,
    );
    expect(updChips.status).toBe(200);
    const afterChips = (await updChips.json()) as {
      lockVersion: number;
      freeSession: BootstrapFreeSessionItem;
    };
    expect(afterChips.lockVersion).toBe(9);
    expect(afterChips.freeSession.chipDeltaCount).toBe(-4);

    // 同一 mutationId（m-chips）の再送は v9 確定結果を冪等返却（競合しない）
    const replayChips = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-chips',
        baseVersion: 8,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: -4 },
      },
      owner.accessToken,
    );
    expect(replayChips.status).toBe(200);
    expect(await replayChips.json()).toEqual(afterChips);

    // 手動ゲーム代合計の設定と null 解除（負値・キー欠落は 400）
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-sessions/fs-mut/mutations',
          {
            mutationId: 'm-fee-neg',
            baseVersion: 9,
            commandType: 'UPDATE_MANUAL_TOTAL_FEE',
            payload: { manualTotalFeeAmount: -100 },
          },
          owner.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/free-sessions/fs-mut/mutations',
          {
            mutationId: 'm-fee-empty',
            baseVersion: 9,
            commandType: 'UPDATE_MANUAL_TOTAL_FEE',
            payload: {},
          },
          owner.accessToken,
        )
      ).status,
    ).toBe(400);

    const setManualFee = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-fee-set',
        baseVersion: 9,
        commandType: 'UPDATE_MANUAL_TOTAL_FEE',
        payload: { manualTotalFeeAmount: 1500 },
      },
      owner.accessToken,
    );
    expect(setManualFee.status).toBe(200);
    expect(
      ((await setManualFee.json()) as { freeSession: BootstrapFreeSessionItem }).freeSession
        .manualTotalFeeAmount,
    ).toBe(1500);

    const clearManualFee = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-fee-clear',
        baseVersion: 10,
        commandType: 'UPDATE_MANUAL_TOTAL_FEE',
        payload: { manualTotalFeeAmount: null },
      },
      owner.accessToken,
    );
    expect(clearManualFee.status).toBe(200);
    const afterClearFee = (await clearManualFee.json()) as {
      lockVersion: number;
      freeSession: BootstrapFreeSessionItem;
    };
    expect(afterClearFee.lockVersion).toBe(11);
    expect(afterClearFee.freeSession.manualTotalFeeAmount).toBeNull();

    // 8. 楽観ロック競合（古い baseVersion=9）-> 409 VERSION_CONFLICT + details.latestSnapshot
    const conflictRes = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-stale',
        baseVersion: 9,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: 99 },
      },
      owner.accessToken,
    );
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as {
      error: {
        code: string;
        details: {
          currentVersion: number;
          latestSnapshot: BootstrapFreeSessionItem;
        };
      };
    };
    expect(conflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(conflictBody.error.details.currentVersion).toBe(11);
    expect(conflictBody.error.details.latestSnapshot).toEqual(afterClearFee.freeSession);

    // 9. 論理削除（STATE-T_FREE_SESSION-003: v11 -> v12）
    const delRes = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-delete-1',
        baseVersion: 11,
        commandType: 'DELETE_SESSION',
      },
      owner.accessToken,
    );
    expect(delRes.status).toBe(200);
    const deletedBody = (await delRes.json()) as {
      mutationId: string;
      commandType: string;
      deleted: true;
      freeSessionId: string;
      sessionStatus: 'DELETED';
      lockVersion: number;
      deletedDatetime: string;
    };
    expect(deletedBody).toEqual({
      mutationId: 'm-delete-1',
      commandType: 'DELETE_SESSION',
      deleted: true,
      freeSessionId: 'fs-mut',
      sessionStatus: 'DELETED',
      lockVersion: 12,
      deletedDatetime: clock.now().toIsoString(),
    });

    // 論理削除済への GET -> 410 FREE_SESSION_DELETED（他者は 403 のまま）
    expect((await callApi('GET', '/api/v1/free-sessions/fs-mut', undefined, owner.accessToken)).status).toBe(
      410,
    );
    expect((await callApi('GET', '/api/v1/free-sessions/fs-mut', undefined, other.accessToken)).status).toBe(
      403,
    );

    // 論理削除済への通常更新 -> 410 Gone（STATE-T_FREE_SESSION-004）
    const editDeleted = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-edit-after-del',
        baseVersion: 12,
        commandType: 'UPDATE_CHIPS',
        payload: { chipDeltaCount: 1 },
      },
      owner.accessToken,
    );
    expect(editDeleted.status).toBe(410);
    expect(((await editDeleted.json()) as { error: { code: string } }).error.code).toBe(
      'FREE_SESSION_DELETED',
    );

    // 論理削除済への同一 mutationId 再送 -> 200 冪等返却（STATE-T_FREE_SESSION-005 例外）
    const replayDel = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-delete-1',
        baseVersion: 11,
        commandType: 'DELETE_SESSION',
      },
      owner.accessToken,
    );
    expect(replayDel.status).toBe(200);
    expect(await replayDel.json()).toEqual(deletedBody);

    // 論理削除済への別 mutationId 再削除 -> 409 Conflict（STATE-T_FREE_SESSION-005）
    const reDelete = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-delete-2',
        baseVersion: 12,
        commandType: 'DELETE_SESSION',
      },
      owner.accessToken,
    );
    expect(reDelete.status).toBe(409);
    expect(((await reDelete.json()) as { error: { code: string } }).error.code).toBe(
      'FREE_SESSION_ALREADY_DELETED',
    );

    // ACTIVE 復帰要求 -> 403 Forbidden（STATE-T_FREE_SESSION-006）
    const restoreRes = await callApi(
      'POST',
      '/api/v1/free-sessions/fs-mut/mutations',
      {
        mutationId: 'm-restore',
        baseVersion: 12,
        commandType: 'RESTORE_SESSION',
      },
      owner.accessToken,
    );
    expect(restoreRes.status).toBe(403);
    expect(((await restoreRes.json()) as { error: { code: string } }).error.code).toBe(
      'FREE_SESSION_RESTORE_FORBIDDEN',
    );

    // 物理削除ではなく論理削除として DB に DELETED 状態で保持されていること
    const row = await gateway.queryFirst<{ SESSION_STATUS: string; LOCK_VERSION: number }>(
      `SELECT SESSION_STATUS, LOCK_VERSION FROM T_FREE_SESSION WHERE FREE_SESSION_ID = 'fs-mut'`,
    );
    expect(row).toEqual({ SESSION_STATUS: 'DELETED', LOCK_VERSION: 12 });
  });
});
