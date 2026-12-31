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
import type {
  BootstrapSessionItem,
  SessionPublicShareItem,
} from '../../src/values/GameSessionSnapshot.js';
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
const EXPECTED_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

interface RegisteredTestUser {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
  readonly email: string;
}

describe('閲覧共有制御 API および対局閲覧共有画面 00900 実 SQLite 結合テスト', () => {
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
    clientIp: string = '203.0.113.80',
  ): Promise<Response> => {
    const headers: Record<string, string> = {
      'CF-Connecting-IP': clientIp,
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
  ): Promise<RegisteredTestUser> => {
    const idToken = `apple-pshare-${suffix}`;
    const subjectId = `sub-pshare-${suffix}`;
    const email = `pshare-${suffix}@example.com`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email,
      isPrivateEmail: false,
      refreshToken: `rt-pshare-${suffix}`,
    });
    const res = await callApi('POST', '/api/v1/auth/apple', {
      idToken,
      authorizationCode: `code:${subjectId}`,
      deviceName: 'iOS App',
      displayName,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      accessToken: string;
      refreshToken: string;
      user: { userId: string; friendCode: string; displayName: string };
    };
    return {
      accessToken: body.accessToken,
      refreshToken: body.refreshToken,
      userId: body.user.userId,
      friendCode: body.user.friendCode,
      displayName: body.user.displayName,
      email,
    };
  };

  const makeFriends = async (a: RegisteredTestUser, b: RegisteredTestUser): Promise<void> => {
    const reqRes = await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: b.friendCode },
      a.accessToken,
    );
    expect(reqRes.status).toBe(201);
    const approveRes = await callApi(
      'POST',
      `/api/v1/friends/requests/${a.userId}/respond`,
      { action: 'APPROVE', baseVersion: 1 },
      b.accessToken,
    );
    expect(approveRes.status).toBe(200);
  };

  const createGuest = async (
    owner: RegisteredTestUser,
    guestPlayerId: string,
    playerName: string,
  ): Promise<void> => {
    const res = await callApi(
      'POST',
      '/api/v1/guests',
      { guestPlayerId, playerName },
      owner.accessToken,
    );
    expect(res.status).toBe(201);
  };

  const assertHtmlSecurityHeaders = (res: Response): void => {
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(res.headers.get('Content-Security-Policy')).toBe(EXPECTED_CSP);
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
  };

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applySql(MIGRATION_SQL);
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-05T12:00:00.000Z');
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
      JWT_SIGNING_SECRET: 'test-jwt-signing-secret-at-least-32-chars',
      TOKEN_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      RESEND_API_KEY: 're_test_key',
      APPLE_TEAM_ID: 'TEAM123456',
      APPLE_KEY_ID: 'KEY1234567',
      APPLE_PRIVATE_KEY: 'unused-in-stub',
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

  it('PUT /public-share & POST /public-share/rotate: PRIVATE/SHARED 認可・初回作成・楽観ロック 409・有効期限・トークン再発行・削除済 410 を制御する', async () => {
    const host = await registerAppleUser('host-1', 'ホスト太郎');
    const member = await registerAppleUser('mem-1', 'メンバー花子');
    const outsider = await registerAppleUser('out-1', '未参加二郎');
    await makeFriends(host, member);

    await createGuest(host, 'g-1', 'ゲスト1');
    await createGuest(host, 'g-2', 'ゲスト2');
    await createGuest(host, 'g-3', 'ゲスト3');

    // PRIVATE 対局作成
    const createPrivateRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-ps-priv-1',
        gameSessionId: 'sess-ps-priv',
        gameDate: '2026-04-05',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: host.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
        ],
      },
      host.accessToken,
    );
    expect(createPrivateRes.status).toBe(201);

    // SHARED 対局作成
    const createSharedRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-ps-shared-1',
        gameSessionId: 'sess-ps-shared',
        gameDate: '2026-04-05',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: host.userId },
          { participantType: 'USER', userId: member.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-1' },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
        ],
      },
      host.accessToken,
    );
    expect(createSharedRes.status).toBe(201);

    // 未認証は 401（AUTH-CLD-010）
    expect(
      (await callApi('PUT', '/api/v1/sessions/sess-ps-priv/public-share', { publicEnabled: true }))
        .status,
    ).toBe(401);
    expect(
      (
        await callApi('POST', '/api/v1/sessions/sess-ps-priv/public-share/rotate', {
          baseVersion: 1,
        })
      ).status,
    ).toBe(401);

    // メソッド不正は 405 + Allow
    const badPutMethod = await callApi(
      'GET',
      '/api/v1/sessions/sess-ps-priv/public-share',
      undefined,
      host.accessToken,
    );
    expect(badPutMethod.status).toBe(405);
    expect(badPutMethod.headers.get('Allow')).toBe('PUT, OPTIONS');

    const badRotateMethod = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-priv/public-share/rotate',
      { baseVersion: 1 },
      host.accessToken,
    );
    expect(badRotateMethod.status).toBe(405);
    expect(badRotateMethod.headers.get('Allow')).toBe('POST, OPTIONS');

    // 不在対局 404・未参加ユーザー 403
    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-unknown/public-share',
          { publicEnabled: true },
          host.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-ps-priv/public-share',
          { publicEnabled: true },
          outsider.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-ps-priv/public-share/rotate',
          { baseVersion: 1 },
          outsider.accessToken,
        )
      ).status,
    ).toBe(403);

    // 未作成状態での rotate は 404 PUBLIC_SHARE_NOT_FOUND
    const rotateBeforeCreate = await callApi(
      'POST',
      '/api/v1/sessions/sess-ps-priv/public-share/rotate',
      { baseVersion: 1 },
      host.accessToken,
    );
    expect(rotateBeforeCreate.status).toBe(404);
    expect(((await rotateBeforeCreate.json()) as { error: { code: string } }).error.code).toBe(
      'PUBLIC_SHARE_NOT_FOUND',
    );

    // バリデーション不正 400
    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-ps-priv/public-share',
          { publicEnabled: 'yes' },
          host.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-ps-priv/public-share',
          { publicEnabled: true, expiresDatetime: '2026-04-06' },
          host.accessToken,
        )
      ).status,
    ).toBe(400);

    // 未作成状態で baseVersion を指定した初回 PUT は 409 VERSION_CONFLICT で拒否
    const createWithBaseVersionRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-priv/public-share',
      { publicEnabled: true, baseVersion: 1 },
      host.accessToken,
    );
    expect(createWithBaseVersionRes.status).toBe(409);
    const createWithBaseVersionBody = (await createWithBaseVersionRes.json()) as {
      error: {
        code: string;
        details: { currentVersion: number; publicShare: SessionPublicShareItem | null };
      };
    };
    expect(createWithBaseVersionBody.error.code).toBe('VERSION_CONFLICT');
    expect(createWithBaseVersionBody.error.details.currentVersion).toBe(0);
    expect(createWithBaseVersionBody.error.details.publicShare).toBeNull();

    // 初回作成（PRIVATE）
    const createShareRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-priv/public-share',
      { publicEnabled: true },
      host.accessToken,
    );
    expect(createShareRes.status).toBe(200);
    const createdBody = (await createShareRes.json()) as {
      publicShare: SessionPublicShareItem;
      shareUrl: string;
    };
    expect(createdBody.publicShare.publicEnabled).toBe(true);
    expect(createdBody.publicShare.lockVersion).toBe(1);
    expect(createdBody.publicShare.expiresDatetime).toBeNull();
    expect(createdBody.publicShare.tokenRotatedDatetime).toBe('2026-04-05T12:00:00.000Z');
    expect(createdBody.publicShare.publicToken.length).toBeGreaterThanOrEqual(43);
    expect(createdBody.shareUrl).toBe(
      `https://jantaku.app/s/${createdBody.publicShare.publicToken}`,
    );

    // 既存レコード更新で baseVersion 欠落は 400
    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-ps-priv/public-share',
          { publicEnabled: false },
          host.accessToken,
        )
      ).status,
    ).toBe(400);

    // baseVersion 不一致は 409 VERSION_CONFLICT（details に最新 publicShare を同梱）
    const conflictPutRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-priv/public-share',
      { publicEnabled: false, baseVersion: 2 },
      host.accessToken,
    );
    expect(conflictPutRes.status).toBe(409);
    const conflictPutBody = (await conflictPutRes.json()) as {
      error: {
        code: string;
        details: { currentVersion: number; publicShare: SessionPublicShareItem };
      };
    };
    expect(conflictPutBody.error.code).toBe('VERSION_CONFLICT');
    expect(conflictPutBody.error.details.currentVersion).toBe(1);
    expect(conflictPutBody.error.details.publicShare.publicToken).toBe(
      createdBody.publicShare.publicToken,
    );

    // 既存更新（OFF 切替 + 有効期限設定）-> LOCK_VERSION = 2
    clock.advanceSeconds(30);
    const updateShareRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-priv/public-share',
      {
        publicEnabled: false,
        expiresDatetime: '2026-04-06T12:00:00.000Z',
        baseVersion: 1,
      },
      host.accessToken,
    );
    expect(updateShareRes.status).toBe(200);
    const updatedBody = (await updateShareRes.json()) as {
      publicShare: SessionPublicShareItem;
      shareUrl: string;
    };
    expect(updatedBody.publicShare.publicEnabled).toBe(false);
    expect(updatedBody.publicShare.expiresDatetime).toBe('2026-04-06T12:00:00.000Z');
    expect(updatedBody.publicShare.lockVersion).toBe(2);
    expect(updatedBody.publicShare.publicToken).toBe(createdBody.publicShare.publicToken);

    // 公開 OFF 直後の GET /s/:publicToken は 404 非公開案内 HTML ＋ 全セキュリティヘッダ
    const disabledViewRes = await callApi('GET', `/s/${updatedBody.publicShare.publicToken}`);
    expect(disabledViewRes.status).toBe(404);
    assertHtmlSecurityHeaders(disabledViewRes);
    expect(await disabledViewRes.text()).toContain('この対局は閲覧できません');

    // expiresDatetime 省略時は既存値を維持し、明示 null 指定時は無期限へ解除
    const keepExpiresRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-priv/public-share',
      { publicEnabled: true, baseVersion: 2 },
      host.accessToken,
    );
    expect(keepExpiresRes.status).toBe(200);
    const keepExpiresBody = (await keepExpiresRes.json()) as {
      publicShare: SessionPublicShareItem;
    };
    expect(keepExpiresBody.publicShare.expiresDatetime).toBe('2026-04-06T12:00:00.000Z');
    expect(keepExpiresBody.publicShare.lockVersion).toBe(3);

    const clearExpiresRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-priv/public-share',
      { publicEnabled: true, expiresDatetime: null, baseVersion: 3 },
      host.accessToken,
    );
    expect(clearExpiresRes.status).toBe(200);
    const clearExpiresBody = (await clearExpiresRes.json()) as {
      publicShare: SessionPublicShareItem;
    };
    expect(clearExpiresBody.publicShare.expiresDatetime).toBeNull();
    expect(clearExpiresBody.publicShare.lockVersion).toBe(4);

    // rotate で baseVersion 不一致は 409 VERSION_CONFLICT
    const conflictRotateRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-ps-priv/public-share/rotate',
      { baseVersion: 3 },
      host.accessToken,
    );
    expect(conflictRotateRes.status).toBe(409);
    const conflictRotateBody = (await conflictRotateRes.json()) as {
      error: {
        code: string;
        details: { currentVersion: number; publicShare: SessionPublicShareItem };
      };
    };
    expect(conflictRotateBody.error.code).toBe('VERSION_CONFLICT');
    expect(conflictRotateBody.error.details.currentVersion).toBe(4);
    expect(conflictRotateBody.error.details.publicShare.lockVersion).toBe(4);

    // rotate 成功: 新トークン生成・TOKEN_ROTATED_DATETIME 更新・LOCK_VERSION = 5・旧トークン即時失効
    clock.advanceSeconds(60);
    const oldToken = createdBody.publicShare.publicToken;
    const rotateRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-ps-priv/public-share/rotate',
      { baseVersion: 4 },
      host.accessToken,
    );
    expect(rotateRes.status).toBe(200);
    const rotatedBody = (await rotateRes.json()) as {
      publicShare: SessionPublicShareItem;
      shareUrl: string;
    };
    expect(rotatedBody.publicShare.publicToken).not.toBe(oldToken);
    expect(rotatedBody.publicShare.publicToken.length).toBeGreaterThanOrEqual(43);
    expect(rotatedBody.publicShare.tokenRotatedDatetime).toBe('2026-04-05T12:01:30.000Z');
    expect(rotatedBody.publicShare.lockVersion).toBe(5);
    expect(rotatedBody.shareUrl).toBe(
      `https://jantaku.app/s/${rotatedBody.publicShare.publicToken}`,
    );

    const oldViewRes = await callApi('GET', `/s/${oldToken}`);
    expect(oldViewRes.status).toBe(404);
    assertHtmlSecurityHeaders(oldViewRes);

    const newViewRes = await callApi('GET', `/s/${rotatedBody.publicShare.publicToken}`);
    expect(newViewRes.status).toBe(200);
    assertHtmlSecurityHeaders(newViewRes);

    // SHARED 対局では作成者以外の参加ログインメンバー（member）も公開切替・再発行を実行できる（AUTH-CLD-011）
    const sharedPutByMember = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-shared/public-share',
      { publicEnabled: true },
      member.accessToken,
    );
    expect(sharedPutByMember.status).toBe(200);
    const sharedCreated = (await sharedPutByMember.json()) as {
      publicShare: SessionPublicShareItem;
      shareUrl: string;
    };
    expect(sharedCreated.publicShare.lockVersion).toBe(1);

    const sharedRotateByMember = await callApi(
      'POST',
      '/api/v1/sessions/sess-ps-shared/public-share/rotate',
      { baseVersion: 1 },
      member.accessToken,
    );
    expect(sharedRotateByMember.status).toBe(200);
    const sharedRotated = (await sharedRotateByMember.json()) as {
      publicShare: SessionPublicShareItem;
    };
    expect(sharedRotated.publicShare.lockVersion).toBe(2);
    expect(sharedRotated.publicShare.publicToken).not.toBe(sharedCreated.publicShare.publicToken);

    // 対局論理削除（DELETE_SESSION）により公開共有は即時無効化（404）され、以降 PUT / rotate は 410 Gone
    const deleteSessionRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-ps-shared/mutations',
      {
        mutationId: 'mut-del-shared',
        baseVersion: 1,
        commandType: 'DELETE_SESSION',
        payload: {},
      },
      host.accessToken,
    );
    expect(deleteSessionRes.status).toBe(200);

    const dbShareAfterDelete = await gateway.queryFirst<{ PUBLIC_ENABLED_FLG: number }>(
      `SELECT PUBLIC_ENABLED_FLG FROM T_SESSION_PUBLIC_SHARE WHERE GAME_SESSION_ID = ?`,
      ['sess-ps-shared'],
    );
    expect(dbShareAfterDelete?.PUBLIC_ENABLED_FLG).toBe(0);

    const viewDeletedRes = await callApi('GET', `/s/${sharedRotated.publicShare.publicToken}`);
    expect(viewDeletedRes.status).toBe(404);
    assertHtmlSecurityHeaders(viewDeletedRes);

    const putDeletedRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-shared/public-share',
      { publicEnabled: true, baseVersion: 3 },
      host.accessToken,
    );
    expect(putDeletedRes.status).toBe(410);
    expect(((await putDeletedRes.json()) as { error: { code: string } }).error.code).toBe(
      'SESSION_DELETED',
    );

    const rotateDeletedRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-ps-shared/public-share/rotate',
      { baseVersion: 3 },
      host.accessToken,
    );
    expect(rotateDeletedRes.status).toBe(410);
    expect(((await rotateDeletedRes.json()) as { error: { code: string } }).error.code).toBe(
      'SESSION_DELETED',
    );
  });

  it('GET /s/:publicToken（素点入力 5人対局）: スコア帳・抜け番・合計P・最小移動リスト完了状態・メンバー別集計内訳を算出し、全動的文字列エスケープと個人情報・更新UI遮断を保証する', async () => {
    // HTML 特殊文字を含む表示名（1〜16文字）
    const host = await registerAppleUser('xss-host', '<b>太郎&"1\'</b>');
    await createGuest(host, 'g-2', '花子<2>');
    await createGuest(host, 'g-3', '次郎"3"');
    await createGuest(host, 'g-4', "三郎'4'");
    await createGuest(host, 'g-5', '五郎&5');

    // HTML 特殊文字を含む計算ルール名
    const ruleName = 'Mリーグ<A&B>"\'';
    const createSessionRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-raw-5p-create',
        gameSessionId: 'sess-raw-5p',
        gameDate: '2026-04-05',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-mleague-xss',
        baseRule: {
          name: ruleName,
          gameFormatType: 'FOUR_PLAYER',
          startPoints: 25000,
          returnPoints: 30000,
          uma: [30, 10, -10, -30],
          roundingUnit: 100,
          roundingMethod: 'none',
          tieRule: 'split',
          tobiEnabled: false,
          tobiBonus: 0,
          hakoshita: true,
          yakitoriEnabled: false,
          yakitoriPenalty: 0,
          yakitoriMode: 'top',
        },
        pointRateAmount: 50,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: host.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', guestPlayerId: 'g-3' },
          { participantType: 'GUEST', guestPlayerId: 'g-4' },
          { participantType: 'GUEST', guestPlayerId: 'g-5' },
        ],
      },
      host.accessToken,
    );
    expect(createSessionRes.status).toBe(201);

    // #1: slot 1〜4 参加、slot 5 抜け番
    // 45000 (+15+20+30=+65), 30000 (0+10=+10), 15000 (-15-10=-25), 10000 (-20-30=-50)
    const hg1Res = await callApi(
      'POST',
      '/api/v1/sessions/sess-raw-5p/mutations',
      {
        mutationId: 'mut-raw-hg1',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-raw-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 45000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 15000 },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 10000 },
          ],
        },
      },
      host.accessToken,
    );
    expect(hg1Res.status).toBe(200);

    // #2: slot 2〜5 参加、slot 1 抜け番
    // slot5: 40000 (+60), slot2: 30000 (+10), slot3: 20000 (-20), slot4: 10000 (-50)
    const hg2Res = await callApi(
      'POST',
      '/api/v1/sessions/sess-raw-5p/mutations',
      {
        mutationId: 'mut-raw-hg2',
        baseVersion: 2,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-raw-2',
          entries: [
            { slotNo: 2, tiePriorityOrder: 0, rawScoreAmount: 30000 },
            { slotNo: 3, tiePriorityOrder: 1, rawScoreAmount: 20000 },
            { slotNo: 4, tiePriorityOrder: 2, rawScoreAmount: 10000 },
            { slotNo: 5, tiePriorityOrder: 3, rawScoreAmount: 40000 },
          ],
        },
      },
      host.accessToken,
    );
    expect(hg2Res.status).toBe(200);

    // チップ設定（合計0枚）: slot1 +2, slot4 -2
    const chipRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-raw-5p/mutations',
      {
        mutationId: 'mut-raw-chips',
        baseVersion: 3,
        commandType: 'UPDATE_CHIPS',
        payload: {
          participants: [
            { slotNo: 1, chipDeltaCount: 2 },
            { slotNo: 2, chipDeltaCount: 0 },
            { slotNo: 3, chipDeltaCount: 0 },
            { slotNo: 4, chipDeltaCount: -2 },
            { slotNo: 5, chipDeltaCount: 0 },
          ],
        },
      },
      host.accessToken,
    );
    expect(chipRes.status).toBe(200);

    // 場代立替設定: slot1 が 5,000P 立替、equal で全員 1,000P 負担
    // 差引:
    //   slot1: totalPt=+65 (+3250P) + chip(+200P) = +3450P, feePaid 5000, feeShare 1000 -> net +7450P
    //   slot2: totalPt=+20 (+1000P) + chip(0) = +1000P, feePaid 0, feeShare 1000 -> net 0P
    //   slot3: totalPt=-45 (-2250P) + chip(0) = -2250P, feePaid 0, feeShare 1000 -> net -3250P
    //   slot4: totalPt=-100 (-5000P) + chip(-200P) = -5200P, feePaid 0, feeShare 1000 -> net -6200P
    //   slot5: totalPt=+60 (+3000P) + chip(0) = +3000P, feePaid 0, feeShare 1000 -> net +2000P
    // 最小移動: slot4->slot1 6200P, slot3->slot5 2000P, slot3->slot1 1250P
    const feeRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-raw-5p/mutations',
      {
        mutationId: 'mut-raw-fees',
        baseVersion: 4,
        commandType: 'UPDATE_TABLE_FEES',
        payload: {
          tableFeeSplitType: 'equal',
          participants: [{ slotNo: 1, tableFeePaidAmount: 5000 }],
        },
      },
      host.accessToken,
    );
    expect(feeRes.status).toBe(200);

    // slot4 -> slot1 の移動を完了チェック
    const toggleRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-raw-5p/mutations',
      {
        mutationId: 'mut-raw-toggle',
        baseVersion: 5,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 4, toSlotNo: 1 },
      },
      host.accessToken,
    );
    expect(toggleRes.status).toBe(200);

    // 閲覧共有 ON
    const shareRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-raw-5p/public-share',
      { publicEnabled: true },
      host.accessToken,
    );
    expect(shareRes.status).toBe(200);
    const { publicShare } = (await shareRes.json()) as {
      publicShare: SessionPublicShareItem;
    };

    // 認証なしで GET /s/:publicToken へアクセス
    const viewRes = await callApi('GET', `/s/${publicShare.publicToken}`);
    expect(viewRes.status).toBe(200);
    assertHtmlSecurityHeaders(viewRes);
    const html = await viewRes.text();

    // ヘッダ情報（対局日・エスケープ済みルール名）
    expect(html).toContain('2026-04-05');
    expect(html).toContain('Mリーグ&lt;A&amp;B&gt;&quot;&#39;');
    expect(html).not.toContain('Mリーグ<A&B>');

    // エスケープ済み参加者名（生タグ非出力）
    expect(html).toContain('&lt;b&gt;太郎&amp;&quot;1&#39;&lt;/b&gt;');
    expect(html).not.toContain('<b>太郎');
    expect(html).toContain('花子&lt;2&gt;');
    expect(html).toContain('次郎&quot;3&quot;');
    expect(html).toContain('三郎&#39;4&#39;');
    expect(html).toContain('五郎&amp;5');

    // スコア帳（各半荘行・抜け番 —・フッター 合計pt・チップ・場代を含まない合計P）
    expect(html).toContain('#1');
    expect(html).toContain('#2');
    expect(html).toContain('<td class="tone-zero">—</td>');
    expect(html).toContain('+65pt');
    expect(html).toContain('+2枚');
    expect(html).toContain('-2枚');
    expect(html).toContain('+3,450P');
    expect(html).toContain('-5,200P');

    // 最小移動リスト（全3件の移動明細＋完了状態・未完了状態）
    expect(html).toContain('ポイント移動リスト');
    expect(html).toContain(
      '三郎&#39;4&#39; → &lt;b&gt;太郎&amp;&quot;1&#39;&lt;/b&gt;</span><span><span class="transfer-amount">6,200P</span><span class="badge badge-settled">完了</span>',
    );
    expect(html).toContain(
      '次郎&quot;3&quot; → 五郎&amp;5</span><span><span class="transfer-amount">2,000P</span><span class="badge badge-pending">未完了</span>',
    );
    expect(html).toContain(
      '次郎&quot;3&quot; → &lt;b&gt;太郎&amp;&quot;1&#39;&lt;/b&gt;</span><span><span class="transfer-amount">1,250P</span><span class="badge badge-pending">未完了</span>',
    );

    // メンバー別集計内訳（RULE-00200-005 の7項目順: メンバー・参加半荘数・平均着順・合計pt・合計P・場代負担・場代立替・差引）
    expect(html).toContain('メンバー別集計内訳');
    expect(html).toContain(
      '<tr><th>メンバー</th><th>参加半荘数</th><th>平均着順</th><th>合計pt</th><th>合計P</th><th>場代負担</th><th>場代立替</th><th>差引</th></tr>',
    );
    expect(html).toContain('<td class="tone-positive">1戦</td>');
    expect(html).toContain('<td class="tone-positive">2戦</td>');
    expect(html).toContain('1.00');
    expect(html).toContain('2.00');
    expect(html).toContain('5,000P');
    expect(html).toContain('1,000P');
    expect(html).toContain('+7,450P');
    expect(html).toContain('-6,200P');

    // AUTH-CLD-014: ログイン利用者（Authorization: Bearer 付与）も GET /s/:publicToken を 200 OK で閲覧できる
    const authenticatedViewRes = await callApi(
      'GET',
      `/s/${publicShare.publicToken}`,
      undefined,
      host.accessToken,
    );
    expect(authenticatedViewRes.status).toBe(200);
    assertHtmlSecurityHeaders(authenticatedViewRes);

    // 更新 UI・他対局導線・スクリプトが一切含まれないこと
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/<form\b/i);
    expect(html).not.toMatch(/<input\b/i);
    expect(html).not.toMatch(/<button\b/i);
    expect(html).not.toMatch(/<select\b/i);
    expect(html).not.toMatch(/<textarea\b/i);
    expect(html).not.toMatch(/<a\b/i);

    // 個人情報（メールアドレス・フレンドコード・ユーザーID・公開トークン）が一切出力されないこと
    expect(html).not.toContain(host.email);
    expect(html).not.toContain(host.friendCode);
    expect(html).not.toContain(host.userId);
    expect(html).not.toContain(publicShare.publicToken);
  });

  it('GET /s/:publicToken（ポイント入力・0半荘・不一致抑止時警告）: ポイント入力表記・空半荘表示・チップ不一致警告を表示する', async () => {
    const host = await registerAppleUser('pt-host', 'ポイント太郎');
    await createGuest(host, 'pg-2', '参加者2');
    await createGuest(host, 'pg-3', '参加者3');
    await createGuest(host, 'pg-4', '参加者4');

    const createRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-pt-create',
        gameSessionId: 'sess-pt-view',
        gameDate: '2026-04-06',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: host.userId },
          { participantType: 'GUEST', guestPlayerId: 'pg-2' },
          { participantType: 'GUEST', guestPlayerId: 'pg-3' },
          { participantType: 'GUEST', guestPlayerId: 'pg-4' },
        ],
      },
      host.accessToken,
    );
    expect(createRes.status).toBe(201);
    const createdSession = ((await createRes.json()) as { session: BootstrapSessionItem }).session;
    expect(createdSession.inputModeType).toBe('point');

    const shareRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-pt-view/public-share',
      { publicEnabled: true },
      host.accessToken,
    );
    expect(shareRes.status).toBe(200);
    const { publicShare } = (await shareRes.json()) as {
      publicShare: SessionPublicShareItem;
    };

    // 0半荘時の閲覧画面（4人セットでは「三麻」バッジを表示しない）
    const emptyViewRes = await callApi('GET', `/s/${publicShare.publicToken}`);
    expect(emptyViewRes.status).toBe(200);
    const emptyHtml = await emptyViewRes.text();
    expect(emptyHtml).not.toContain('三麻');
    expect(emptyHtml).toContain('ポイント入力');
    expect(emptyHtml).toContain('半荘の記録はまだありません');
    expect(emptyHtml).toContain('移動はありません（全員の差引が0Pです）。');
    expect(emptyHtml).toContain('<td class="tone-zero">0戦</td>');

    // チップ合計不一致を設定して警告表示を検証
    const mismatchChipsRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-pt-view/mutations',
      {
        mutationId: 'mut-pt-chip-mismatch',
        baseVersion: 1,
        commandType: 'UPDATE_CHIPS',
        payload: {
          participants: [
            { slotNo: 1, chipDeltaCount: 3 },
            { slotNo: 2, chipDeltaCount: 0 },
            { slotNo: 3, chipDeltaCount: 0 },
            { slotNo: 4, chipDeltaCount: 0 },
          ],
        },
      },
      host.accessToken,
    );
    expect(mismatchChipsRes.status).toBe(200);

    const warningViewRes = await callApi('GET', `/s/${publicShare.publicToken}`);
    expect(warningViewRes.status).toBe(200);
    const warningHtml = await warningViewRes.text();
    expect(warningHtml).toContain('warning-box');
    expect(warningHtml).toContain('チップ合計が0枚と一致しない');
    expect(warningHtml).not.toContain('<ul class="transfer-list">');
  });

  it('GET /s/:publicToken: メソッド 405・不正トークン/非公開/期限超過 404・IP レート制限 429 を制御する', async () => {
    const host = await registerAppleUser('limit-host', '制限検証太郎');
    await createGuest(host, 'lg-2', '参加者B');
    await createGuest(host, 'lg-3', '参加者C');
    await createGuest(host, 'lg-4', '参加者D');

    await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-limit-create',
        gameSessionId: 'sess-limit-1',
        gameDate: '2026-04-05',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 0,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: host.userId },
          { participantType: 'GUEST', guestPlayerId: 'lg-2' },
          { participantType: 'GUEST', guestPlayerId: 'lg-3' },
          { participantType: 'GUEST', guestPlayerId: 'lg-4' },
        ],
      },
      host.accessToken,
    );

    const shareRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-limit-1/public-share',
      {
        publicEnabled: true,
        expiresDatetime: '2026-04-05T12:05:00.000Z',
      },
      host.accessToken,
    );
    expect(shareRes.status).toBe(200);
    const { publicShare } = (await shareRes.json()) as {
      publicShare: SessionPublicShareItem;
    };

    // GET 以外は 405 Method Not Allowed（AUTH-CLD-013）
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const badRes = await callApi(method, `/s/${publicShare.publicToken}`);
      expect(badRes.status).toBe(405);
      expect(badRes.headers.get('Allow')).toBe('GET, OPTIONS');
    }

    // 不正形式・不在トークン・上限長超過トークンはいずれも 404 非公開案内 HTML
    for (const badPath of [
      '/s',
      '/s/',
      '/s/short',
      `/s/${'a'.repeat(129)}`,
      '/s/not-found-token-12345678901234567890123',
      '/s/extra/segment/path',
      '/s/%E0%A4%A',
    ]) {
      const res = await callApi('GET', badPath, undefined, undefined, '198.51.100.1');
      expect(res.status).toBe(404);
      assertHtmlSecurityHeaders(res);
      const html = await res.text();
      expect(html).toContain('この対局は閲覧できません');
    }

    // 有効期限境界: 1秒前（now < EXPIRES_DATETIME）は 200 OK
    clock.advanceSeconds(299);
    const beforeExpireRes = await callApi(
      'GET',
      `/s/${publicShare.publicToken}`,
      undefined,
      undefined,
      '198.51.100.2',
    );
    expect(beforeExpireRes.status).toBe(200);

    // 有効期限ちょうど（now === EXPIRES_DATETIME）は期限切れとして 404 HTML
    clock.advanceSeconds(1);
    const exactExpireRes = await callApi(
      'GET',
      `/s/${publicShare.publicToken}`,
      undefined,
      undefined,
      '198.51.100.2',
    );
    expect(exactExpireRes.status).toBe(404);
    assertHtmlSecurityHeaders(exactExpireRes);

    // 有効期限を無期限へ更新して IP レート制限（60回/60秒）を検証
    const clearExpRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-limit-1/public-share',
      { publicEnabled: true, expiresDatetime: null, baseVersion: 1 },
      host.accessToken,
    );
    expect(clearExpRes.status).toBe(200);

    for (let i = 0; i < 60; i += 1) {
      const okRes = await callApi(
        'GET',
        `/s/${publicShare.publicToken}`,
        undefined,
        undefined,
        '198.51.100.99',
      );
      expect(okRes.status).toBe(200);
    }

    // 61回目は 429 Too Many Requests
    const rateLimitedRes = await callApi(
      'GET',
      `/s/${publicShare.publicToken}`,
      undefined,
      undefined,
      '198.51.100.99',
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(((await rateLimitedRes.json()) as { error: { code: string } }).error.code).toBe(
      'RATE_LIMIT_EXCEEDED',
    );

    // 別 IP からは引き続き 200 OK
    const otherIpRes = await callApi(
      'GET',
      `/s/${publicShare.publicToken}`,
      undefined,
      undefined,
      '198.51.100.100',
    );
    expect(otherIpRes.status).toBe(200);
  });

  it('GET /s/:publicToken（3人麻雀セット 4人回し素点入力対局）: 三麻バッジ・3人半荘スコア帳・抜け番・場代按分・最小移動リスト・メンバー別集計内訳を正確に描画する', async () => {
    const host = await registerAppleUser('sanma-pub-host', '三麻太郎');
    await createGuest(host, 'g-sp2', '三麻花子');
    await createGuest(host, 'g-sp3', '三麻次郎');
    await createGuest(host, 'g-sp4', '三麻抜け番');

    const ruleRes = await callApi(
      'POST',
      '/api/v1/rules',
      {
        scoringRuleId: 'rule-pub-sanma',
        name: '三麻定番 (0-20)',
        gameFormatType: 'THREE_PLAYER',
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
      host.accessToken,
    );
    expect(ruleRes.status).toBe(201);

    const createRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-pub-sanma-create',
        gameSessionId: 'sess-pub-sanma',
        gameDate: '2026-04-06',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-pub-sanma',
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: host.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-sp2' },
          { participantType: 'GUEST', guestPlayerId: 'g-sp3' },
          { participantType: 'GUEST', guestPlayerId: 'g-sp4' },
        ],
      },
      host.accessToken,
    );
    expect(createRes.status).toBe(201);

    // 半荘1（slot 1: 50000 -> +45pt, slot 2: 35000 -> -5pt, slot 3: 20000 -> -40pt, slot 4: 抜け番）
    const addHg = await callApi(
      'POST',
      '/api/v1/sessions/sess-pub-sanma/mutations',
      {
        mutationId: 'mut-pub-sanma-hg1',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-pub-sanma-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 50000 },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000 },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000 },
          ],
        },
      },
      host.accessToken,
    );
    expect(addHg.status).toBe(200);

    // 場代立替 slot 1 = 3000P（games 按分で slot 1..3 が各 1000P、抜け番 slot 4 が 0P）
    const setFees = await callApi(
      'POST',
      '/api/v1/sessions/sess-pub-sanma/mutations',
      {
        mutationId: 'mut-pub-sanma-fee',
        baseVersion: 2,
        commandType: 'UPDATE_TABLE_FEES',
        payload: {
          participants: [{ slotNo: 1, tableFeePaidAmount: 3000 }],
        },
      },
      host.accessToken,
    );
    expect(setFees.status).toBe(200);

    // (slot 3 -> slot 1: 5000P) のみ完了チェック
    const toggleRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-pub-sanma/mutations',
      {
        mutationId: 'mut-pub-sanma-toggle',
        baseVersion: 3,
        commandType: 'TOGGLE_SETTLED_TRANSFER',
        payload: { fromSlotNo: 3, toSlotNo: 1 },
      },
      host.accessToken,
    );
    expect(toggleRes.status).toBe(200);

    const shareRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-pub-sanma/public-share',
      { publicEnabled: true },
      host.accessToken,
    );
    expect(shareRes.status).toBe(200);
    const { publicShare } = (await shareRes.json()) as { publicShare: SessionPublicShareItem };

    const viewRes = await callApi(
      'GET',
      `/s/${publicShare.publicToken}`,
      undefined,
      undefined,
      '198.51.100.200',
    );
    expect(viewRes.status).toBe(200);
    assertHtmlSecurityHeaders(viewRes);
    const html = await viewRes.text();

    // 三麻バッジ・ルール名・場代総額・スコア帳（+45 / -5 / -40 / 抜け番 —）・最小移動リスト・メンバー別集計内訳（各自場代負担・平均着順）
    expect(html).toContain('<span class="badge">三麻</span>');
    expect(html).toContain('ルール: 三麻定番 (0-20)');
    expect(html).toContain('場代総額: <span class="tone-positive">3,000P</span>');
    expect(html).toContain('+45pt');
    expect(html).toContain('-5pt');
    expect(html).toContain('-40pt');
    expect(html).toContain('<td class="tone-zero">—</td>');
    expect(html).toContain('三麻次郎 → 三麻太郎');
    expect(html).toContain('5,000P');
    expect(html).toContain('<span class="badge badge-settled">完了</span>');
    expect(html).toContain('三麻花子 → 三麻太郎');
    expect(html).toContain('1,500P');
    expect(html).toContain('<span class="badge badge-pending">未完了</span>');
    expect(html).toContain(
      '<tr><td>三麻太郎</td><td class="tone-positive">1戦</td><td class="tone-positive">1.00</td><td class="tone-positive">+45pt</td><td class="tone-positive">+4,500P</td><td class="tone-positive">1,000P</td><td class="tone-positive">3,000P</td><td class="tone-positive">+6,500P</td></tr>',
    );
    expect(html).toContain(
      '<tr><td>三麻花子</td><td class="tone-positive">1戦</td><td class="tone-positive">2.00</td><td class="tone-negative">-5pt</td><td class="tone-negative">-500P</td><td class="tone-positive">1,000P</td><td class="tone-zero">0P</td><td class="tone-negative">-1,500P</td></tr>',
    );
    expect(html).toContain(
      '<tr><td>三麻次郎</td><td class="tone-positive">1戦</td><td class="tone-positive">3.00</td><td class="tone-negative">-40pt</td><td class="tone-negative">-4,000P</td><td class="tone-positive">1,000P</td><td class="tone-zero">0P</td><td class="tone-negative">-5,000P</td></tr>',
    );
    expect(html).toContain(
      '<tr><td>三麻抜け番</td><td class="tone-zero">0戦</td><td class="tone-zero">—</td><td class="tone-zero">0pt</td><td class="tone-zero">0P</td><td class="tone-zero">0P</td><td class="tone-zero">0P</td><td class="tone-zero">0P</td></tr>',
    );
  });
});
