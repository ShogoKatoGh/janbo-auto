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
    db.applyMigrationsDirectory();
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

    // 初回作成（PRIVATE）: guestJoinEnabled 省略時は既定 false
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
    expect(createdBody.publicShare.guestJoinEnabled).toBe(false);
    expect(createdBody.publicShare.lockVersion).toBe(1);
    expect(createdBody.publicShare.expiresDatetime).toBeNull();
    expect(createdBody.publicShare.tokenRotatedDatetime).toBe('2026-04-05T12:00:00.000Z');
    expect(createdBody.publicShare.publicToken.length).toBeGreaterThanOrEqual(43);
    expect(createdBody.shareUrl).toBe(
      `https://jantaku.app/s/${createdBody.publicShare.publicToken}`,
    );

    // guestJoinEnabled 不正型は 400
    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-ps-priv/public-share',
          { publicEnabled: true, guestJoinEnabled: 'true', baseVersion: 1 },
          host.accessToken,
        )
      ).status,
    ).toBe(400);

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

    // 既存更新（OFF 切替 + guestJoinEnabled ON + 有効期限設定）-> LOCK_VERSION = 2
    clock.advanceSeconds(30);
    const updateShareRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-priv/public-share',
      {
        publicEnabled: false,
        guestJoinEnabled: true,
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
    expect(updatedBody.publicShare.guestJoinEnabled).toBe(true);
    expect(updatedBody.publicShare.expiresDatetime).toBe('2026-04-06T12:00:00.000Z');
    expect(updatedBody.publicShare.lockVersion).toBe(2);
    expect(updatedBody.publicShare.publicToken).toBe(createdBody.publicShare.publicToken);

    // 公開 OFF 直後の GET /s/:publicToken は 404 非公開案内 HTML ＋ 全セキュリティヘッダ
    const disabledViewRes = await callApi('GET', `/s/${updatedBody.publicShare.publicToken}`);
    expect(disabledViewRes.status).toBe(404);
    assertHtmlSecurityHeaders(disabledViewRes);
    expect(await disabledViewRes.text()).toContain('この対局は閲覧できません');

    // expiresDatetime / guestJoinEnabled 省略時は既存値を維持し、明示 null 指定時は無期限へ解除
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
    expect(keepExpiresBody.publicShare.guestJoinEnabled).toBe(true);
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

    // SHARED 対局では作成者以外の参加ログインメンバー（member）も公開切替・ゲスト参加許可・再発行を実行できる（AUTH-CLD-011）
    const sharedPutByMember = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ps-shared/public-share',
      { publicEnabled: true, guestJoinEnabled: true },
      member.accessToken,
    );
    expect(sharedPutByMember.status).toBe(200);
    const sharedCreated = (await sharedPutByMember.json()) as {
      publicShare: SessionPublicShareItem;
      shareUrl: string;
    };
    expect(sharedCreated.publicShare.lockVersion).toBe(1);
    expect(sharedCreated.publicShare.guestJoinEnabled).toBe(true);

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
    expect(sharedRotated.publicShare.guestJoinEnabled).toBe(true);
    expect(sharedRotated.publicShare.publicToken).not.toBe(sharedCreated.publicShare.publicToken);

    // 対局論理削除（DELETE_SESSION）により公開共有・ゲスト参加許可は双方 0 へ無効化（404）され、以降 PUT / rotate は 410 Gone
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

    const dbShareAfterDelete = await gateway.queryFirst<{
      PUBLIC_ENABLED_FLG: number;
      GUEST_JOIN_ENABLED_FLG: number;
    }>(
      `SELECT PUBLIC_ENABLED_FLG, GUEST_JOIN_ENABLED_FLG FROM T_SESSION_PUBLIC_SHARE WHERE GAME_SESSION_ID = ?`,
      ['sess-ps-shared'],
    );
    expect(dbShareAfterDelete).toEqual({
      PUBLIC_ENABLED_FLG: 0,
      GUEST_JOIN_ENABLED_FLG: 0,
    });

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

  it('GET /api/v1/public-shares/:publicToken: 認証不要閲覧・任意 Bearer 参加判定・個人情報非露出・非公開/期限切れ/削除済/不正トークン 404・IP レート制限 429 を検証する', async () => {
    const host = await registerAppleUser('api-host', 'APIホスト');
    const member = await registerAppleUser('api-mem', 'APIメンバー');
    const outsider = await registerAppleUser('api-out', 'API部外者');
    await makeFriends(host, member);
    await createGuest(host, 'ag-1', 'ゲスト甲');
    await createGuest(host, 'ag-2', 'ゲスト乙');

    const createRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-api-share-1',
        gameSessionId: 'sess-api-share-1',
        gameDate: '2026-04-05',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: host.userId },
          { participantType: 'USER', userId: member.userId },
          { participantType: 'GUEST', guestPlayerId: 'ag-1' },
          { participantType: 'GUEST', guestPlayerId: 'ag-2' },
        ],
      },
      host.accessToken,
    );
    expect(createRes.status).toBe(201);

    // 初期作成: publicEnabled=true, guestJoinEnabled=false（閲覧のみ）
    const putRes1 = await callApi(
      'PUT',
      '/api/v1/sessions/sess-api-share-1/public-share',
      {
        publicEnabled: true,
        guestJoinEnabled: false,
        expiresDatetime: '2026-04-05T12:10:00.000Z',
      },
      host.accessToken,
    );
    expect(putRes1.status).toBe(200);
    const { publicShare: share1 } = (await putRes1.json()) as {
      publicShare: SessionPublicShareItem;
    };

    // 1. 未認証 GET は 200 OK、個人情報非露出、guestJoinEnabled=false 時は claimableGuestSlots 空
    const anonRes = await callApi(
      'GET',
      `/api/v1/public-shares/${share1.publicToken}`,
      undefined,
      undefined,
      '198.51.100.10',
    );
    expect(anonRes.status).toBe(200);
    const anonText = await anonRes.text();
    expect(anonText).not.toContain(host.email);
    expect(anonText).not.toContain(host.friendCode);
    expect(anonText).not.toContain(host.userId);
    expect(anonText).not.toContain(member.email);
    expect(anonText).not.toContain(member.friendCode);
    expect(anonText).not.toContain(member.userId);
    expect(anonText).not.toContain('ag-1');
    expect(anonText).not.toContain(share1.publicToken);

    const anonBody = JSON.parse(anonText) as {
      publicShare: { publicEnabled: boolean; guestJoinEnabled: boolean; expiresDatetime: string | null };
      session: { gameSessionId: string; participants: Array<Record<string, unknown>> };
      claimableGuestSlots: Array<{ slotNo: number; displayName: string }>;
      isParticipant: boolean;
      alreadyParticipating: boolean;
      participantSlotNo: number | null;
    };
    expect(anonBody.publicShare).toEqual({
      publicEnabled: true,
      guestJoinEnabled: false,
      expiresDatetime: '2026-04-05T12:10:00.000Z',
    });
    expect(anonBody.session.gameSessionId).toBe('sess-api-share-1');
    expect(anonBody.session.participants).toHaveLength(4);
    expect(Object.keys(anonBody.session.participants[0]!).sort()).toEqual([
      'chipDeltaCount',
      'displayName',
      'manualTableFeeAmount',
      'participantType',
      'slotNo',
      'tableFeePaidAmount',
    ]);
    expect(anonBody.claimableGuestSlots).toEqual([]);
    expect(anonBody.isParticipant).toBe(false);
    expect(anonBody.alreadyParticipating).toBe(false);
    expect(anonBody.participantSlotNo).toBeNull();

    // 2. guestJoinEnabled=true へ切替 → claimableGuestSlots にゲスト枠2件返却
    const putRes2 = await callApi(
      'PUT',
      '/api/v1/sessions/sess-api-share-1/public-share',
      { publicEnabled: true, guestJoinEnabled: true, baseVersion: 1 },
      host.accessToken,
    );
    expect(putRes2.status).toBe(200);

    // 3. 任意 Bearer: 既参加ユーザー（member）は isParticipant=true / alreadyParticipating=true / participantSlotNo=2
    const memberViewRes = await callApi(
      'GET',
      `/api/v1/public-shares/${share1.publicToken}`,
      undefined,
      member.accessToken,
      '198.51.100.11',
    );
    expect(memberViewRes.status).toBe(200);
    const memberViewBody = (await memberViewRes.json()) as {
      publicShare: { guestJoinEnabled: boolean };
      claimableGuestSlots: Array<{ slotNo: number; displayName: string }>;
      isParticipant: boolean;
      alreadyParticipating: boolean;
      participantSlotNo: number | null;
    };
    expect(memberViewBody.publicShare.guestJoinEnabled).toBe(true);
    expect(memberViewBody.claimableGuestSlots).toEqual([
      { slotNo: 3, displayName: 'ゲスト甲' },
      { slotNo: 4, displayName: 'ゲスト乙' },
    ]);
    expect(memberViewBody.isParticipant).toBe(true);
    expect(memberViewBody.alreadyParticipating).toBe(true);
    expect(memberViewBody.participantSlotNo).toBe(2);

    // 4. 任意 Bearer: 未参加ログインユーザー（outsider）は isParticipant=false / alreadyParticipating=false
    const outsiderViewRes = await callApi(
      'GET',
      `/api/v1/public-shares/${share1.publicToken}`,
      undefined,
      outsider.accessToken,
      '198.51.100.11',
    );
    expect(outsiderViewRes.status).toBe(200);
    const outsiderViewBody = (await outsiderViewRes.json()) as {
      isParticipant: boolean;
      alreadyParticipating: boolean;
      participantSlotNo: number | null;
    };
    expect(outsiderViewBody.isParticipant).toBe(false);
    expect(outsiderViewBody.alreadyParticipating).toBe(false);
    expect(outsiderViewBody.participantSlotNo).toBeNull();

    // 5. 不正 Bearer トークンは素通りさせず 401
    const badBearerRes = await callApi(
      'GET',
      `/api/v1/public-shares/${share1.publicToken}`,
      undefined,
      'invalid-jwt-token',
      '198.51.100.11',
    );
    expect(badBearerRes.status).toBe(401);

    // 6. メソッド不正 405・不正/不在パス 404
    const badMethod = await callApi('POST', `/api/v1/public-shares/${share1.publicToken}`);
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('Allow')).toBe('GET, OPTIONS');

    for (const badPath of [
      '/api/v1/public-shares',
      '/api/v1/public-shares/',
      '/api/v1/public-shares/short',
      '/api/v1/public-shares/%E0%A4%A',
      '/api/v1/public-shares/not-found-token-12345678901234567890123',
      `/api/v1/public-shares/${share1.publicToken}/unknown`,
    ]) {
      const res = await callApi('GET', badPath, undefined, undefined, '198.51.100.12');
      expect(res.status).toBe(404);
    }

    // 7. 有効期限超過 → 404
    clock.advanceSeconds(600);
    const expiredRes = await callApi(
      'GET',
      `/api/v1/public-shares/${share1.publicToken}`,
      undefined,
      undefined,
      '198.51.100.13',
    );
    expect(expiredRes.status).toBe(404);
    expect(((await expiredRes.json()) as { error: { code: string } }).error.code).toBe(
      'PUBLIC_SHARE_NOT_FOUND',
    );

    // 無期限へ戻して公開 OFF → 404、公開 ON → 200、削除済 → 404
    await callApi(
      'PUT',
      '/api/v1/sessions/sess-api-share-1/public-share',
      { publicEnabled: false, expiresDatetime: null, baseVersion: 2 },
      host.accessToken,
    );
    expect(
      (await callApi('GET', `/api/v1/public-shares/${share1.publicToken}`, undefined, undefined, '198.51.100.14')).status,
    ).toBe(404);

    await callApi(
      'PUT',
      '/api/v1/sessions/sess-api-share-1/public-share',
      { publicEnabled: true, baseVersion: 3 },
      host.accessToken,
    );
    expect(
      (await callApi('GET', `/api/v1/public-shares/${share1.publicToken}`, undefined, undefined, '198.51.100.14')).status,
    ).toBe(200);

    // IP レート制限超過 429
    for (let i = 0; i < 60; i += 1) {
      expect(
        (await callApi('GET', `/api/v1/public-shares/${share1.publicToken}`, undefined, undefined, '198.51.100.77')).status,
      ).toBe(200);
    }
    const rateLimitedApiView = await callApi(
      'GET',
      `/api/v1/public-shares/${share1.publicToken}`,
      undefined,
      undefined,
      '198.51.100.77',
    );
    expect(rateLimitedApiView.status).toBe(429);

    // 対局論理削除後は 404
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-api-share-1/mutations',
          { mutationId: 'mut-del-api-view', baseVersion: 1, commandType: 'DELETE_SESSION' },
          host.accessToken,
        )
      ).status,
    ).toBe(200);
    expect(
      (await callApi('GET', `/api/v1/public-shares/${share1.publicToken}`, undefined, undefined, '198.51.100.15')).status,
    ).toBe(404);
  });

  it('POST /api/v1/public-shares/:publicToken/claim: ゲスト枠参加確定・PRIVATE→SHARED 化・DO 冪等・401/403/404/409・friendStatus/unclaimedPastSessionCount・レート制限 429 を検証する', async () => {
    const host = await registerAppleUser('clm-host', 'ホスト一郎');
    const joiner1 = await registerAppleUser('clm-j1', '参加者A');
    const joiner2 = await registerAppleUser('clm-j2', '参加者B');
    const blockedUser = await registerAppleUser('clm-blk', '被ブロック者');

    await createGuest(host, 'cg-1', 'ゲスト太郎');
    await createGuest(host, 'cg-2', 'ゲスト花子');
    await createGuest(host, 'cg-3', 'ゲスト三郎');

    // host が blockedUser をブロックしておく（friendStatus 秘匿検証用）
    await callApi(
      'POST',
      `/api/v1/friends/${blockedUser.userId}/block`,
      {},
      host.accessToken,
    );
    // host と joiner2 はフレンド成立済みにしておく
    await makeFriends(host, joiner2);

    // 過去対局（ACTIVE × 2件、DELETED × 1件）を作成し cg-1 の未引継過去件数を検証
    for (const pastId of ['sess-past-1', 'sess-past-2', 'sess-past-deleted']) {
      expect(
        (
          await callApi(
            'POST',
            '/api/v1/sessions',
            {
              mutationId: `mut-create-${pastId}`,
              gameSessionId: pastId,
              gameDate: '2026-04-01',
              gameFormatType: 'FOUR_PLAYER',
              inputModeType: 'point',
              pointRateAmount: 50,
              chipRateAmount: 0,
              tableFeeSplitType: 'equal',
              participants: [
                { participantType: 'USER', userId: host.userId },
                { participantType: 'GUEST', guestPlayerId: 'cg-1' },
                { participantType: 'GUEST', guestPlayerId: 'cg-2' },
                { participantType: 'GUEST', guestPlayerId: 'cg-3' },
              ],
            },
            host.accessToken,
          )
        ).status,
      ).toBe(201);
    }
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-past-deleted/mutations',
          { mutationId: 'mut-del-past', baseVersion: 1, commandType: 'DELETE_SESSION' },
          host.accessToken,
        )
      ).status,
    ).toBe(200);

    // 対象 PRIVATE 対局作成
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions',
          {
            mutationId: 'mut-create-target',
            gameSessionId: 'sess-claim-target',
            gameDate: '2026-04-05',
            gameFormatType: 'FOUR_PLAYER',
            inputModeType: 'point',
            pointRateAmount: 50,
            chipRateAmount: 0,
            tableFeeSplitType: 'equal',
            participants: [
              { participantType: 'USER', userId: host.userId },
              { participantType: 'GUEST', guestPlayerId: 'cg-1' },
              { participantType: 'GUEST', guestPlayerId: 'cg-2' },
              { participantType: 'GUEST', guestPlayerId: 'cg-3' },
            ],
          },
          host.accessToken,
        )
      ).status,
    ).toBe(201);

    // 公開 ON・ゲスト参加許可 OFF で共有開始
    const putOffRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-claim-target/public-share',
      { publicEnabled: true, guestJoinEnabled: false },
      host.accessToken,
    );
    expect(putOffRes.status).toBe(200);
    const { publicShare: share } = (await putOffRes.json()) as {
      publicShare: SessionPublicShareItem;
    };

    // 未認証は 401、GET は 405
    expect(
      (
        await callApi('POST', `/api/v1/public-shares/${share.publicToken}/claim`, {
          slotNo: 2,
          mutationId: 'mut-unauth',
        })
      ).status,
    ).toBe(401);
    const badClaimMethod = await callApi(
      'GET',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      undefined,
      joiner1.accessToken,
    );
    expect(badClaimMethod.status).toBe(405);
    expect(badClaimMethod.headers.get('Allow')).toBe('POST, OPTIONS');

    // guestJoinEnabled === false は 403 GUEST_JOIN_DISABLED
    const disabledRes = await callApi(
      'POST',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      { slotNo: 2, mutationId: 'mut-disabled-1' },
      joiner1.accessToken,
    );
    expect(disabledRes.status).toBe(403);
    expect(((await disabledRes.json()) as { error: { code: string } }).error.code).toBe(
      'GUEST_JOIN_DISABLED',
    );

    // 不正入力 400・不正/不在トークン 404
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/public-shares/${share.publicToken}/claim`,
          { slotNo: 7, mutationId: 'mut-bad-slot' },
          joiner1.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/public-shares/short/claim',
          { slotNo: 2, mutationId: 'mut-short-tok' },
          joiner1.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/public-shares/non-existent-token-12345678901234567890',
          { slotNo: 2, mutationId: 'mut-missing-tok' },
          joiner1.accessToken,
        )
      ).status,
    ).toBe(405); // /claim なしは GET のみ

    // guestJoinEnabled = true へ切替
    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-claim-target/public-share',
          { publicEnabled: true, guestJoinEnabled: true, baseVersion: 1 },
          host.accessToken,
        )
      ).status,
    ).toBe(200);

    // 既参加ユーザー（host）による参加確定は 409 ALREADY_PARTICIPATING
    const hostClaimRes = await callApi(
      'POST',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      { slotNo: 2, mutationId: 'mut-host-self' },
      host.accessToken,
    );
    expect(hostClaimRes.status).toBe(409);
    expect(((await hostClaimRes.json()) as { error: { code: string } }).error.code).toBe(
      'ALREADY_PARTICIPATING',
    );

    // 非ゲスト枠（slot 1: USER）への参加確定は 409 SLOT_NOT_GUEST
    const nonGuestRes = await callApi(
      'POST',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      { slotNo: 1, mutationId: 'mut-non-guest' },
      joiner1.accessToken,
    );
    expect(nonGuestRes.status).toBe(409);
    expect(((await nonGuestRes.json()) as { error: { code: string } }).error.code).toBe(
      'SLOT_NOT_GUEST',
    );

    // 存在しない枠番号（slot 5）は 404 PARTICIPANT_SLOT_NOT_FOUND
    const missingSlotRes = await callApi(
      'POST',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      { slotNo: 5, mutationId: 'mut-missing-slot' },
      joiner1.accessToken,
    );
    expect(missingSlotRes.status).toBe(404);
    expect(((await missingSlotRes.json()) as { error: { code: string } }).error.code).toBe(
      'PARTICIPANT_SLOT_NOT_FOUND',
    );

    // 正常参加確定1: joiner1 が slot 2（cg-1）を確定 → PRIVATE → SHARED、LOCK_VERSION 1→2、unclaimedPastSessionCount=2、friendStatus=NONE
    const claim1Res = await callApi(
      'POST',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      { slotNo: 2, mutationId: 'mut-claim-j1' },
      joiner1.accessToken,
    );
    expect(claim1Res.status).toBe(200);
    const claim1Body = (await claim1Res.json()) as {
      mutationId: string;
      claimedSlotNo: number;
      claimedDatetime: string;
      session: BootstrapSessionItem;
      issuedUser: { userId: string; friendCode: string; displayName: string };
      friendStatus: string;
      unclaimedPastSessionCount: number;
    };
    expect(claim1Body.mutationId).toBe('mut-claim-j1');
    expect(claim1Body.claimedSlotNo).toBe(2);
    expect(claim1Body.claimedDatetime).toBe('2026-04-05T12:00:00.000Z');
    expect(claim1Body.session.shareScopeType).toBe('SHARED');
    expect(claim1Body.session.lockVersion).toBe(2);
    expect(claim1Body.session.participants.find((p) => p.slotNo === 2)).toEqual({
      slotNo: 2,
      participantType: 'USER',
      userId: joiner1.userId,
      ownerUserId: null,
      guestPlayerId: null,
      displayName: 'ゲスト太郎',
      chipDeltaCount: 0,
      tableFeePaidAmount: 0,
      manualTableFeeAmount: 0,
    });
    expect(claim1Body.issuedUser).toEqual({
      userId: host.userId,
      friendCode: host.friendCode,
      displayName: host.displayName,
    });
    expect(claim1Body.friendStatus).toBe('NONE');
    expect(claim1Body.unclaimedPastSessionCount).toBe(2);

    // 同一 mutationId 再送（DO 再起動後も冪等 200・LOCK_VERSION 不変）
    roomNamespace.evictRoomInstance('sess-claim-target');
    const claim1ReplayRes = await callApi(
      'POST',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      { slotNo: 2, mutationId: 'mut-claim-j1' },
      joiner1.accessToken,
    );
    expect(claim1ReplayRes.status).toBe(200);
    expect(await claim1ReplayRes.json()).toEqual(claim1Body);

    // 正常参加確定2: フレンド成立済みの joiner2 が slot 3（cg-2）を確定 → friendStatus=ACCEPTED、LOCK_VERSION 2→3
    const claim2Res = await callApi(
      'POST',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      { slotNo: 3, mutationId: 'mut-claim-j2' },
      joiner2.accessToken,
    );
    expect(claim2Res.status).toBe(200);
    const claim2Body = (await claim2Res.json()) as {
      friendStatus: string;
      session: BootstrapSessionItem;
    };
    expect(claim2Body.friendStatus).toBe('ACCEPTED');
    expect(claim2Body.session.lockVersion).toBe(3);

    // 正常参加確定3: 被ブロック中の blockedUser が slot 4（cg-3）を確定 → 被ブロック秘匿のため friendStatus=NONE
    const claim3Res = await callApi(
      'POST',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      { slotNo: 4, mutationId: 'mut-claim-blk' },
      blockedUser.accessToken,
    );
    expect(claim3Res.status).toBe(200);
    const claim3Body = (await claim3Res.json()) as { friendStatus: string };
    expect(claim3Body.friendStatus).toBe('NONE');

    // トークン再発行後、旧トークンでの claim は 404
    const rotateRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-claim-target/public-share/rotate',
      { baseVersion: 2 },
      host.accessToken,
    );
    expect(rotateRes.status).toBe(200);
    const rotatedToken = (
      (await rotateRes.json()) as { publicShare: SessionPublicShareItem }
    ).publicShare.publicToken;
    const staleClaimRes = await callApi(
      'POST',
      `/api/v1/public-shares/${share.publicToken}/claim`,
      { slotNo: 2, mutationId: 'mut-stale-token' },
      joiner1.accessToken,
    );
    expect(staleClaimRes.status).toBe(404);

    // 公開 OFF・期限切れ・削除済対局での claim はいずれも 404 PUBLIC_SHARE_NOT_FOUND
    const extraJoiner = await registerAppleUser('clm-extra', '追加検証者');
    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-claim-target/public-share',
          { publicEnabled: false, guestJoinEnabled: true, baseVersion: 3 },
          host.accessToken,
        )
      ).status,
    ).toBe(200);
    const claimWhenDisabledPublic = await callApi(
      'POST',
      `/api/v1/public-shares/${rotatedToken}/claim`,
      { slotNo: 2, mutationId: 'mut-claim-pub-off' },
      extraJoiner.accessToken,
    );
    expect(claimWhenDisabledPublic.status).toBe(404);
    expect(((await claimWhenDisabledPublic.json()) as { error: { code: string } }).error.code).toBe(
      'PUBLIC_SHARE_NOT_FOUND',
    );

    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-claim-target/public-share',
          {
            publicEnabled: true,
            guestJoinEnabled: true,
            expiresDatetime: '2026-04-05T12:00:00.000Z',
            baseVersion: 4,
          },
          host.accessToken,
        )
      ).status,
    ).toBe(200);
    const claimWhenExpired = await callApi(
      'POST',
      `/api/v1/public-shares/${rotatedToken}/claim`,
      { slotNo: 2, mutationId: 'mut-claim-expired' },
      extraJoiner.accessToken,
    );
    expect(claimWhenExpired.status).toBe(404);
    expect(((await claimWhenExpired.json()) as { error: { code: string } }).error.code).toBe(
      'PUBLIC_SHARE_NOT_FOUND',
    );

    expect(
      (
        await callApi(
          'PUT',
          '/api/v1/sessions/sess-claim-target/public-share',
          { publicEnabled: true, guestJoinEnabled: true, expiresDatetime: null, baseVersion: 5 },
          host.accessToken,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-claim-target/mutations',
          { mutationId: 'mut-del-claim-target', baseVersion: 4, commandType: 'DELETE_SESSION' },
          host.accessToken,
        )
      ).status,
    ).toBe(200);
    const claimWhenDeleted = await callApi(
      'POST',
      `/api/v1/public-shares/${rotatedToken}/claim`,
      { slotNo: 2, mutationId: 'mut-claim-deleted' },
      extraJoiner.accessToken,
    );
    expect(claimWhenDeleted.status).toBe(404);
    expect(((await claimWhenDeleted.json()) as { error: { code: string } }).error.code).toBe(
      'PUBLIC_SHARE_NOT_FOUND',
    );

    // 公開管理 API レート制限（30回/15分）超過は 429
    const rlUser = await registerAppleUser('rl-mgr', '管理制限太郎');
    await createGuest(rlUser, 'rg-1', 'G1');
    await createGuest(rlUser, 'rg-2', 'G2');
    await createGuest(rlUser, 'rg-3', 'G3');
    await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-rl-sess',
        gameSessionId: 'sess-rl-1',
        gameDate: '2026-04-05',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 0,
        tableFeeSplitType: 'equal',
        participants: [
          { participantType: 'USER', userId: rlUser.userId },
          { participantType: 'GUEST', guestPlayerId: 'rg-1' },
          { participantType: 'GUEST', guestPlayerId: 'rg-2' },
          { participantType: 'GUEST', guestPlayerId: 'rg-3' },
        ],
      },
      rlUser.accessToken,
    );
    const initShareRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-rl-1/public-share',
      { publicEnabled: true },
      rlUser.accessToken,
      '198.51.100.200',
    );
    expect(initShareRes.status).toBe(200);
    let version = 1;
    for (let i = 1; i < 30; i += 1) {
      const r = await callApi(
        'PUT',
        '/api/v1/sessions/sess-rl-1/public-share',
        { publicEnabled: i % 2 === 0, baseVersion: version },
        rlUser.accessToken,
        '198.51.100.200',
      );
      expect(r.status).toBe(200);
      version += 1;
    }
    const rateLimitedManage = await callApi(
      'POST',
      '/api/v1/sessions/sess-rl-1/public-share/rotate',
      { baseVersion: version },
      rlUser.accessToken,
      '198.51.100.200',
    );
    expect(rateLimitedManage.status).toBe(429);

    // ゲスト参加確定 API レート制限（20回/15分）超過は 429
    const rlClaimer = await registerAppleUser('rl-clm', '参加制限花子');
    for (let i = 0; i < 20; i += 1) {
      const r = await callApi(
        'POST',
        '/api/v1/public-shares/short/claim',
        { slotNo: 2, mutationId: `mut-rl-clm-${i}` },
        rlClaimer.accessToken,
        '198.51.100.201',
      );
      expect(r.status).toBe(404);
    }
    const rateLimitedClaim = await callApi(
      'POST',
      '/api/v1/public-shares/short/claim',
      { slotNo: 2, mutationId: 'mut-rl-clm-over' },
      rlClaimer.accessToken,
      '198.51.100.201',
    );
    expect(rateLimitedClaim.status).toBe(429);
  });

  it('廃止された旧招待パス（/api/v1/sessions/:id/invites・/api/v1/invites/:token/claim・/invite/:token）はいずれも 404 NOT_FOUND を返す', async () => {
    const user = await registerAppleUser('legacy-inv', '旧招待確認者');
    const legacyRequests = [
      { method: 'POST', path: '/api/v1/sessions/sess-1/invites', body: { slotNo: 2 } },
      { method: 'DELETE', path: '/api/v1/sessions/sess-1/invites/2', body: undefined },
      { method: 'GET', path: '/api/v1/invites/legacy-token-12345678901234567890/claim', body: undefined },
      {
        method: 'POST',
        path: '/api/v1/invites/legacy-token-12345678901234567890/claim',
        body: { mutationId: 'mut-legacy' },
      },
      { method: 'GET', path: '/invite/legacy-token-12345678901234567890', body: undefined },
    ];
    for (const req of legacyRequests) {
      const res = await callApi(req.method, req.path, req.body, user.accessToken);
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    }
  });
});
