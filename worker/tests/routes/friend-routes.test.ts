import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { ApiError } from '../../src/errors/ApiError.js';
import { FriendRelationRepository } from '../../src/repositories/FriendRelationRepository.js';
import { UserRepository } from '../../src/repositories/UserRepository.js';
import { WorkerRouter } from '../../src/router/WorkerRouter.js';
import { InMemoryIdempotencyStore } from '../../src/security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import { FriendService } from '../../src/services/FriendService.js';
import type { DisplayName } from '../../src/values/DisplayName.js';
import type { BootstrapFriendItem } from '../../src/values/FriendRelationList.js';
import type { FriendAliasOwnerSide } from '../../src/values/FriendRelationRecord.js';
import type { UtcTimestamp } from '../../src/values/UtcTimestamp.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { RecordingEmailSender } from '../fakes/RecordingEmailSender.js';
import { StubAppleIdentityClient } from '../fakes/StubAppleIdentityClient.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';
import { SqliteDurableObjectNamespace } from '../harness/SqliteDurableObjectNamespace.js';

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

interface RegisteredTestUser {
  readonly accessToken: string;
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
}

describe('フレンド管理・ブロック API 実 SQLite 結合テスト', () => {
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

  const registerAppleUser = async (
    suffix: string,
    displayName: string,
  ): Promise<RegisteredTestUser> => {
    const idToken = `apple-friend-${suffix}`;
    const subjectId = `sub-friend-${suffix}`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email: `friend-${suffix}@example.com`,
      isPrivateEmail: false,
      refreshToken: `rt-friend-${suffix}`,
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
      user: { userId: string; friendCode: string; displayName: string };
    };
    return {
      accessToken: body.accessToken,
      userId: body.user.userId,
      friendCode: body.user.friendCode,
      displayName: body.user.displayName,
    };
  };

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applyMigrationsDirectory();
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-03T09:00:00.000Z');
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

  it('認証必須（AUTH-CLD-004〜006）・HTTPメソッド/パス検証・非当事者遮断・退会済み拒否を厳格に制御する', async () => {
    // 1. 未認証は全エンドポイント 401
    expect((await callApi('GET', '/api/v1/friends')).status).toBe(401);
    expect((await callApi('GET', '/api/v1/friends?friendCode=ABCD2345')).status).toBe(401);
    expect((await callApi('POST', '/api/v1/friends/requests', { friendCode: 'ABCD2345' })).status).toBe(
      401,
    );
    expect(
      (
        await callApi('POST', '/api/v1/friends/requests/u-1/respond', {
          action: 'APPROVE',
          baseVersion: 1,
        })
      ).status,
    ).toBe(401);
    expect((await callApi('DELETE', '/api/v1/friends/u-1')).status).toBe(401);
    expect(
      (await callApi('PATCH', '/api/v1/friends/u-1/alias', { aliasName: '別名', baseVersion: 1 }))
        .status,
    ).toBe(401);
    expect((await callApi('POST', '/api/v1/friends/u-1/block', { baseVersion: 1 })).status).toBe(
      401,
    );
    expect((await callApi('DELETE', '/api/v1/friends/u-1/block')).status).toBe(401);

    const userA = await registerAppleUser('auth-a', '利用者A');
    const userB = await registerAppleUser('auth-b', '利用者B');
    const userC = await registerAppleUser('auth-c', '第三者C');

    // 2. 不正 HTTP メソッド（405 + Allow ヘッダ）
    const m1 = await callApi('POST', '/api/v1/friends', {}, userA.accessToken);
    expect(m1.status).toBe(405);
    expect(m1.headers.get('Allow')).toBe('GET, OPTIONS');

    const m2 = await callApi('GET', '/api/v1/friends/requests', undefined, userA.accessToken);
    expect(m2.status).toBe(405);
    expect(m2.headers.get('Allow')).toBe('POST, OPTIONS');

    const m3 = await callApi(
      'GET',
      `/api/v1/friends/requests/${userB.userId}/respond`,
      undefined,
      userA.accessToken,
    );
    expect(m3.status).toBe(405);
    expect(m3.headers.get('Allow')).toBe('POST, OPTIONS');

    const m4 = await callApi('GET', `/api/v1/friends/${userB.userId}`, undefined, userA.accessToken);
    expect(m4.status).toBe(405);
    expect(m4.headers.get('Allow')).toBe('DELETE, OPTIONS');

    const m5 = await callApi(
      'GET',
      `/api/v1/friends/${userB.userId}/block`,
      undefined,
      userA.accessToken,
    );
    expect(m5.status).toBe(405);
    expect(m5.headers.get('Allow')).toBe('POST, DELETE, OPTIONS');

    const m6 = await callApi(
      'GET',
      `/api/v1/friends/${userB.userId}/alias`,
      undefined,
      userA.accessToken,
    );
    expect(m6.status).toBe(405);
    expect(m6.headers.get('Allow')).toBe('PATCH, OPTIONS');

    // 3. 不正パス・不正 URL エンコード・不正 JSON
    expect((await callApi('DELETE', '/api/v1/friends/', undefined, userA.accessToken)).status).toBe(
      404,
    );
    expect(
      (await callApi('POST', '/api/v1/friends/requests/', {}, userA.accessToken)).status,
    ).toBe(404);
    expect(
      (await callApi('POST', `/api/v1/friends/requests/${userB.userId}`, {}, userA.accessToken))
        .status,
    ).toBe(404);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userB.userId}/extra`,
          {},
          userA.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (await callApi('POST', `/api/v1/friends/${userB.userId}/unknown`, {}, userA.accessToken))
        .status,
    ).toBe(404);
    expect(
      (await callApi('DELETE', '/api/v1/friends/%E0%A4%A', undefined, userA.accessToken)).status,
    ).toBe(400);
    expect(
      (await callApi('DELETE', '/api/v1/friends/%20%20', undefined, userA.accessToken)).status,
    ).toBe(400);

    const badJsonRes = await router.handle(
      new Request('https://jantaku.app/api/v1/friends/requests', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userA.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '{invalid',
      }),
    );
    expect(badJsonRes.status).toBe(400);
    expect(((await badJsonRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_JSON',
    );

    // 4. UserA → UserB 申請に対して非当事者 UserC は一切操作できない（404 かつ既存関係無傷）
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(201);

    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'APPROVE', baseVersion: 1 },
          userC.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (await callApi('DELETE', `/api/v1/friends/${userA.userId}`, undefined, userC.accessToken))
        .status,
    ).toBe(404);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/${userA.userId}/block`,
          { baseVersion: 1 },
          userC.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await callApi(
          'DELETE',
          `/api/v1/friends/${userA.userId}/block`,
          undefined,
          userC.accessToken,
        )
      ).status,
    ).toBe(404);

    // 5. 退会済みユーザーのアクセスは 401
    expect((await callApi('DELETE', '/api/v1/account', undefined, userC.accessToken)).status).toBe(
      200,
    );
    expect((await callApi('GET', '/api/v1/friends', undefined, userC.accessToken)).status).toBe(401);
  });

  it('GET /api/v1/friends の一覧・pendingIncomingCount・bootstrap 整合および ?friendCode= 完全一致検索が仕様どおり動作する', async () => {
    const userA = await registerAppleUser('search-a', '検索太郎');
    const userB = await registerAppleUser('search-b', '検索花子');
    const userC = await registerAppleUser('search-c', '申請次郎');
    const userDeleted = await registerAppleUser('search-del', '退会三郎');

    // userDeleted を退会させる
    expect(
      (await callApi('DELETE', '/api/v1/account', undefined, userDeleted.accessToken)).status,
    ).toBe(200);

    // 1. 不正形式の friendCode は 400 INVALID_FRIEND_CODE
    for (const invalidCode of ['', '   ', 'ABC123', 'ABCD01IL', 'ABCD23456']) {
      const res = await callApi(
        'GET',
        `/api/v1/friends?friendCode=${encodeURIComponent(invalidCode)}`,
        undefined,
        userA.accessToken,
      );
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'INVALID_FRIEND_CODE',
      );
    }

    // 2. 不在コードおよび DELETED ユーザーのコードは 404 USER_NOT_FOUND
    const notFoundRes = await callApi(
      'GET',
      '/api/v1/friends?friendCode=ZZZZ9999',
      undefined,
      userA.accessToken,
    );
    expect(notFoundRes.status).toBe(404);
    expect(((await notFoundRes.json()) as { error: { code: string } }).error.code).toBe(
      'USER_NOT_FOUND',
    );

    const deletedSearchRes = await callApi(
      'GET',
      `/api/v1/friends?friendCode=${userDeleted.friendCode}`,
      undefined,
      userA.accessToken,
    );
    expect(deletedSearchRes.status).toBe(404);

    // 3. 小文字・前後空白付き完全一致検索（未関係）および自己検索
    const lowerSearchRes = await callApi(
      'GET',
      `/api/v1/friends?friendCode=${encodeURIComponent(`  ${userB.friendCode.toLowerCase()}  `)}`,
      undefined,
      userA.accessToken,
    );
    expect(lowerSearchRes.status).toBe(200);
    expect(await lowerSearchRes.json()).toEqual({
      user: {
        userId: userB.userId,
        friendCode: userB.friendCode,
        displayName: '検索花子',
        userStatus: 'ACTIVE',
      },
      isSelf: false,
      relationStatus: null,
      relation: null,
    });

    const selfSearchRes = await callApi(
      'GET',
      `/api/v1/friends?friendCode=${userA.friendCode}`,
      undefined,
      userA.accessToken,
    );
    expect(selfSearchRes.status).toBe(200);
    expect(await selfSearchRes.json()).toEqual({
      user: {
        userId: userA.userId,
        friendCode: userA.friendCode,
        displayName: '検索太郎',
        userStatus: 'ACTIVE',
      },
      isSelf: true,
      relationStatus: null,
      relation: null,
    });

    // 4. A→B 送信申請（A視点では outgoing）、C→A 受信申請（A視点では incoming）を作成
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(201);
    clock.advanceSeconds(10);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userA.friendCode },
          userC.accessToken,
        )
      ).status,
    ).toBe(201);

    // 申請後の検索結果に現在の関係ステータスと関係レコードが含まれる
    const afterSearchRes = await callApi(
      'GET',
      `/api/v1/friends?friendCode=${userB.friendCode}`,
      undefined,
      userA.accessToken,
    );
    expect(afterSearchRes.status).toBe(200);
    const afterSearchBody = (await afterSearchRes.json()) as {
      relationStatus: string | null;
      relation: BootstrapFriendItem | null;
    };
    expect(afterSearchBody.relationStatus).toBe('PENDING');
    expect(afterSearchBody.relation?.requesterUserId).toBe(userA.userId);
    expect(afterSearchBody.relation?.addresseeUserId).toBe(userB.userId);

    // GET /api/v1/friends と GET /api/v1/sync/bootstrap の friends が完全一致し、pendingIncomingCount は 1（C→A のみ）
    const listA = (await (
      await callApi('GET', '/api/v1/friends', undefined, userA.accessToken)
    ).json()) as { friends: BootstrapFriendItem[]; pendingIncomingCount: number };
    const bootA = (await (
      await callApi('GET', '/api/v1/sync/bootstrap', undefined, userA.accessToken)
    ).json()) as { friends: BootstrapFriendItem[]; pendingApprovalCount: number };

    expect(listA.friends).toHaveLength(2);
    expect(listA.pendingIncomingCount).toBe(1);
    expect(listA.friends).toEqual(bootA.friends);
    expect(bootA.pendingApprovalCount).toBe(1);
  });

  it('STATE-T_FRIEND_RELATION-001/002/003/006/008/009/011・取り下げ・フレンド解除・楽観ロック競合を完全検証する', async () => {
    const userA = await registerAppleUser('flow-a', '対局太郎');
    const userB = await registerAppleUser('flow-b', '対局花子');
    const userDeleted = await registerAppleUser('flow-del', '退会四郎');
    expect(
      (await callApi('DELETE', '/api/v1/account', undefined, userDeleted.accessToken)).status,
    ).toBe(200);

    // 自己申請 400、不在・退会済みユーザーへの申請 404
    const selfReq = await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: userA.friendCode },
      userA.accessToken,
    );
    expect(selfReq.status).toBe(400);
    expect(((await selfReq.json()) as { error: { code: string } }).error.code).toBe(
      'SELF_FRIEND_REQUEST',
    );
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: 'ZZZZ9999' },
          userA.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userDeleted.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(404);

    // [001] 未登録 → 新規 PENDING（HTTP 201）
    const req1Res = await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: userB.friendCode.toLowerCase() },
      userA.accessToken,
    );
    expect(req1Res.status).toBe(201);
    const req1 = ((await req1Res.json()) as { friend: BootstrapFriendItem }).friend;
    expect(req1).toEqual({
      requesterUserId: userA.userId,
      addresseeUserId: userB.userId,
      friendStatus: 'PENDING',
      blockedByUserId: null,
      requestedDatetime: '2026-04-03T09:00:00.000Z',
      respondedDatetime: null,
      counterpartAliasName: null,
      lockVersion: 1,
      counterpartUser: {
        userId: userB.userId,
        friendCode: userB.friendCode,
        displayName: '対局花子',
        userStatus: 'ACTIVE',
      },
    });

    // 既存 PENDING への重複申請（順方向・逆方向とも 409）
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userA.friendCode },
          userB.accessToken,
        )
      ).status,
    ).toBe(409);

    // [008] 申請元 UserA 自身による承認・拒否は 403（相手 ID 指定・自己 ID 指定双方）
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userB.userId}/respond`,
          { action: 'APPROVE', baseVersion: 1 },
          userA.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'REJECT', baseVersion: 1 },
          userA.accessToken,
        )
      ).status,
    ).toBe(403);

    // 申請先 UserB による DELETE（取り下げ不可）は 403
    expect(
      (await callApi('DELETE', `/api/v1/friends/${userA.userId}`, undefined, userB.accessToken))
        .status,
    ).toBe(403);

    // 不正 action・baseVersion 欠落は 400、baseVersion 不一致は最新関係同梱 409
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'BLOCK', baseVersion: 1 },
          userB.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'APPROVE' },
          userB.accessToken,
        )
      ).status,
    ).toBe(400);

    const respondConflict = await callApi(
      'POST',
      `/api/v1/friends/requests/${userA.userId}/respond`,
      { action: 'REJECT', baseVersion: 99 },
      userB.accessToken,
    );
    expect(respondConflict.status).toBe(409);
    const respondConflictBody = (await respondConflict.json()) as {
      error: { code: string; details: { currentVersion: number; friend: BootstrapFriendItem } };
    };
    expect(respondConflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(respondConflictBody.error.details.currentVersion).toBe(1);
    expect(respondConflictBody.error.details.friend.friendStatus).toBe('PENDING');

    // [003] 申請先 UserB が拒否（PENDING → REJECTED, lockVersion=2）
    clock.advanceSeconds(30);
    const rejectRes = await callApi(
      'POST',
      `/api/v1/friends/requests/${userA.userId}/respond`,
      { action: 'REJECT', baseVersion: 1 },
      userB.accessToken,
    );
    expect(rejectRes.status).toBe(200);
    const rejected = ((await rejectRes.json()) as { friend: BootstrapFriendItem }).friend;
    expect(rejected.friendStatus).toBe('REJECTED');
    expect(rejected.lockVersion).toBe(2);
    expect(rejected.respondedDatetime).toBe('2026-04-03T09:00:30.000Z');
    expect(rejected.blockedByUserId).toBeNull();

    // [011] REJECTED への直接承認・拒否・DELETE・ブロックはいずれも 409
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'APPROVE', baseVersion: 2 },
          userB.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (await callApi('DELETE', `/api/v1/friends/${userB.userId}`, undefined, userA.accessToken))
        .status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/${userA.userId}/block`,
          { baseVersion: 2 },
          userB.accessToken,
        )
      ).status,
    ).toBe(409);

    // [006 同方向] 元申請元 UserA からの再申請は既存行更新（lockVersion=3, respondedDatetime=null）
    clock.advanceSeconds(30);
    const reapplySameRes = await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: userB.friendCode },
      userA.accessToken,
    );
    expect(reapplySameRes.status).toBe(201);
    const reapplySame = ((await reapplySameRes.json()) as { friend: BootstrapFriendItem }).friend;
    expect(reapplySame.requesterUserId).toBe(userA.userId);
    expect(reapplySame.addresseeUserId).toBe(userB.userId);
    expect(reapplySame.friendStatus).toBe('PENDING');
    expect(reapplySame.requestedDatetime).toBe('2026-04-03T09:01:00.000Z');
    expect(reapplySame.respondedDatetime).toBeNull();
    expect(reapplySame.lockVersion).toBe(3);

    // 再度 UserB が拒否（lockVersion=4）
    clock.advanceSeconds(30);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'REJECT', baseVersion: 3 },
          userB.accessToken,
        )
      ).status,
    ).toBe(200);

    // [006 逆方向] 元申請先 UserB からの再申請は同一トランザクションで既存削除＋新規 (B, A) PENDING 登録（lockVersion=1）
    clock.advanceSeconds(30);
    const reapplyReverseRes = await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: userA.friendCode },
      userB.accessToken,
    );
    expect(reapplyReverseRes.status).toBe(201);
    const reapplyReverse = ((await reapplyReverseRes.json()) as { friend: BootstrapFriendItem })
      .friend;
    expect(reapplyReverse.requesterUserId).toBe(userB.userId);
    expect(reapplyReverse.addresseeUserId).toBe(userA.userId);
    expect(reapplyReverse.friendStatus).toBe('PENDING');
    expect(reapplyReverse.requestedDatetime).toBe('2026-04-03T09:02:00.000Z');
    expect(reapplyReverse.respondedDatetime).toBeNull();
    expect(reapplyReverse.lockVersion).toBe(1);

    const pairRowCount = await gateway.queryFirst<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT FROM T_FRIEND_RELATION`,
    );
    expect(pairRowCount?.CNT).toBe(1);

    // 申請元 UserB による取り下げ（baseVersion 不一致 409 → 一致で物理削除 200）
    const withdrawConflict = await callApi(
      'DELETE',
      `/api/v1/friends/${userA.userId}`,
      { baseVersion: 99 },
      userB.accessToken,
    );
    expect(withdrawConflict.status).toBe(409);
    expect(
      ((await withdrawConflict.json()) as { error: { details: { currentVersion: number } } }).error
        .details.currentVersion,
    ).toBe(1);

    const withdrawOk = await callApi(
      'DELETE',
      `/api/v1/friends/${userA.userId}`,
      { baseVersion: 1 },
      userB.accessToken,
    );
    expect(withdrawOk.status).toBe(200);
    expect(await withdrawOk.json()).toEqual({
      deleted: true,
      counterpartUserId: userA.userId,
    });
    expect(
      (await gateway.queryFirst<{ CNT: number }>(`SELECT COUNT(*) AS CNT FROM T_FRIEND_RELATION`))
        ?.CNT,
    ).toBe(0);

    // 不在関係への DELETE は 404
    expect(
      (await callApi('DELETE', `/api/v1/friends/${userA.userId}`, undefined, userB.accessToken))
        .status,
    ).toBe(404);

    // [002] 再申請（A→B）後に UserB が承認（PENDING → ACCEPTED, lockVersion=2）
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(201);
    clock.advanceSeconds(30);
    const approveRes = await callApi(
      'POST',
      `/api/v1/friends/requests/${userA.userId}/respond`,
      { action: 'APPROVE', baseVersion: 1 },
      userB.accessToken,
    );
    expect(approveRes.status).toBe(200);
    const accepted = ((await approveRes.json()) as { friend: BootstrapFriendItem }).friend;
    expect(accepted.friendStatus).toBe('ACCEPTED');
    expect(accepted.lockVersion).toBe(2);
    expect(accepted.respondedDatetime).toBe('2026-04-03T09:02:30.000Z');

    // 既存 ACCEPTED への再申請 409・[009] 承認/拒否再実行 409
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'APPROVE', baseVersion: 2 },
          userB.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'REJECT', baseVersion: 2 },
          userB.accessToken,
        )
      ).status,
    ).toBe(409);

    // ACCEPTED フレンド解除: 申請先 UserB 側からも解除可能（baseVersion 競合 409 → ボディなしで解除 200）
    const unfriendConflict = await callApi(
      'DELETE',
      `/api/v1/friends/${userA.userId}`,
      { baseVersion: 1 },
      userB.accessToken,
    );
    expect(unfriendConflict.status).toBe(409);
    expect(
      (await callApi('DELETE', `/api/v1/friends/${userA.userId}`, undefined, userB.accessToken))
        .status,
    ).toBe(200);

    // 再度 ACCEPTED にして今度は申請元 UserA 側からも解除可能であることを確認
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'APPROVE', baseVersion: 1 },
          userB.accessToken,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await callApi(
          'DELETE',
          `/api/v1/friends/${userB.userId}`,
          { baseVersion: 2 },
          userA.accessToken,
        )
      ).status,
    ).toBe(200);
    expect(
      (await gateway.queryFirst<{ CNT: number }>(`SELECT COUNT(*) AS CNT FROM T_FRIEND_RELATION`))
        ?.CNT,
    ).toBe(0);
  });

  it('STATE-T_FRIEND_RELATION-004/005/007/010・ブロック解除後再申請・ACCEPTEDブロック時の引き継ぎ申請連動CANCELLEDを完全検証する', async () => {
    const userA = await registerAppleUser('blk-a', 'ブロック太郎');
    const userB = await registerAppleUser('blk-b', 'ブロック花子');
    const userC = await registerAppleUser('blk-c', '第三者三郎');

    // === ケース 1: PENDING からのブロック（004）・被ブロック拒否（010）・解除（007） ===
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(201);

    // PENDING 状態での申請元ブロックは 403、申請先ブロックの baseVersion 欠落は 400、不一致は 409
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/${userB.userId}/block`,
          { baseVersion: 1 },
          userA.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (await callApi('POST', `/api/v1/friends/${userA.userId}/block`, {}, userB.accessToken))
        .status,
    ).toBe(400);
    const blkPendingConflict = await callApi(
      'POST',
      `/api/v1/friends/${userA.userId}/block`,
      { baseVersion: 99 },
      userB.accessToken,
    );
    expect(blkPendingConflict.status).toBe(409);

    // 非 BLOCKED（PENDING）へのブロック解除は 409
    expect(
      (
        await callApi(
          'DELETE',
          `/api/v1/friends/${userA.userId}/block`,
          undefined,
          userB.accessToken,
        )
      ).status,
    ).toBe(409);

    // [004] 申請先 UserB がブロック確定（PENDING → BLOCKED, blockedByUserId=userB, lockVersion=2）
    clock.advanceSeconds(60);
    const blkPendingRes = await callApi(
      'POST',
      `/api/v1/friends/${userA.userId}/block`,
      { baseVersion: 1 },
      userB.accessToken,
    );
    expect(blkPendingRes.status).toBe(200);
    const blkPendingBody = (await blkPendingRes.json()) as {
      friend: BootstrapFriendItem;
      cancelledGuestClaimCount: number;
    };
    expect(blkPendingBody.cancelledGuestClaimCount).toBe(0);
    expect(blkPendingBody.friend.friendStatus).toBe('BLOCKED');
    expect(blkPendingBody.friend.blockedByUserId).toBe(userB.userId);
    expect(blkPendingBody.friend.lockVersion).toBe(2);
    expect(blkPendingBody.friend.respondedDatetime).toBe('2026-04-03T09:01:00.000Z');

    // [010] 被ブロック側 UserA には ?friendCode= 検索（404）・一覧・bootstrap でブロック事実と相手プロフィールを一切露出しない
    const blockedSearchByTarget = await callApi(
      'GET',
      `/api/v1/friends?friendCode=${userB.friendCode}`,
      undefined,
      userA.accessToken,
    );
    expect(blockedSearchByTarget.status).toBe(404);
    expect(((await blockedSearchByTarget.json()) as { error: { code: string } }).error.code).toBe(
      'USER_NOT_FOUND',
    );
    const listByBlockedTarget = (await (
      await callApi('GET', '/api/v1/friends', undefined, userA.accessToken)
    ).json()) as { friends: BootstrapFriendItem[]; pendingIncomingCount: number };
    expect(listByBlockedTarget.friends).toEqual([]);
    expect(listByBlockedTarget.pendingIncomingCount).toBe(0);
    const bootByBlockedTarget = (await (
      await callApi('GET', '/api/v1/sync/bootstrap', undefined, userA.accessToken)
    ).json()) as { friends: BootstrapFriendItem[]; pendingApprovalCount: number };
    expect(bootByBlockedTarget.friends).toEqual([]);
    expect(bootByBlockedTarget.pendingApprovalCount).toBe(0);

    // ブロック実行者 UserB 自身からは検索・一覧・bootstrap のいずれでも BLOCKED 関係を参照できる
    const blockedSearchByBlocker = await callApi(
      'GET',
      `/api/v1/friends?friendCode=${userA.friendCode}`,
      undefined,
      userB.accessToken,
    );
    expect(blockedSearchByBlocker.status).toBe(200);
    const blockedSearchByBlockerBody = (await blockedSearchByBlocker.json()) as {
      relationStatus: string | null;
      relation: BootstrapFriendItem | null;
    };
    expect(blockedSearchByBlockerBody.relationStatus).toBe('BLOCKED');
    expect(blockedSearchByBlockerBody.relation?.blockedByUserId).toBe(userB.userId);
    const listByBlocker = (await (
      await callApi('GET', '/api/v1/friends', undefined, userB.accessToken)
    ).json()) as { friends: BootstrapFriendItem[]; pendingIncomingCount: number };
    expect(listByBlocker.friends).toHaveLength(1);
    expect(listByBlocker.friends[0]?.friendStatus).toBe('BLOCKED');
    expect(listByBlocker.friends[0]?.blockedByUserId).toBe(userB.userId);
    const bootByBlocker = (await (
      await callApi('GET', '/api/v1/sync/bootstrap', undefined, userB.accessToken)
    ).json()) as { friends: BootstrapFriendItem[] };
    expect(bootByBlocker.friends).toEqual(listByBlocker.friends);

    // [010] ブロックされた側 UserA からの再申請・応答・ブロック・ブロック解除・削除はすべて 403
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userB.userId}/respond`,
          { action: 'APPROVE', baseVersion: 2 },
          userA.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/${userB.userId}/block`,
          { baseVersion: 2 },
          userA.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'DELETE',
          `/api/v1/friends/${userB.userId}/block`,
          undefined,
          userA.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (await callApi('DELETE', `/api/v1/friends/${userB.userId}`, undefined, userA.accessToken))
        .status,
    ).toBe(403);

    // ブロック実行者 UserB 側の不正操作（再申請・応答・再ブロック・DELETE）は 409
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userA.friendCode },
          userB.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'APPROVE', baseVersion: 2 },
          userB.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/${userA.userId}/block`,
          { baseVersion: 2 },
          userB.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (await callApi('DELETE', `/api/v1/friends/${userA.userId}`, undefined, userB.accessToken))
        .status,
    ).toBe(409);

    // [007] ブロック実行者 UserB がブロック解除（baseVersion 不一致 409 → 一致で REJECTED・blockedByUserId=null・lockVersion=3）
    const unblockConflict = await callApi(
      'DELETE',
      `/api/v1/friends/${userA.userId}/block`,
      { baseVersion: 1 },
      userB.accessToken,
    );
    expect(unblockConflict.status).toBe(409);

    clock.advanceSeconds(60);
    const unblockRes = await callApi(
      'DELETE',
      `/api/v1/friends/${userA.userId}/block`,
      { baseVersion: 2 },
      userB.accessToken,
    );
    expect(unblockRes.status).toBe(200);
    const unblocked = ((await unblockRes.json()) as { friend: BootstrapFriendItem }).friend;
    expect(unblocked.friendStatus).toBe('REJECTED');
    expect(unblocked.blockedByUserId).toBeNull();
    expect(unblocked.lockVersion).toBe(3);
    expect(unblocked.respondedDatetime).toBe('2026-04-03T09:02:00.000Z');

    // ブロック解除後（REJECTED）に逆方向 UserB から再申請（006）→ UserA が承認（002）で ACCEPTED へ復帰できる
    clock.advanceSeconds(60);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userA.friendCode },
          userB.accessToken,
        )
      ).status,
    ).toBe(201);
    clock.advanceSeconds(60);
    const reAcceptedRes = await callApi(
      'POST',
      `/api/v1/friends/requests/${userB.userId}/respond`,
      { action: 'APPROVE', baseVersion: 1 },
      userA.accessToken,
    );
    expect(reAcceptedRes.status).toBe(200);
    expect(
      ((await reAcceptedRes.json()) as { friend: BootstrapFriendItem }).friend.friendStatus,
    ).toBe('ACCEPTED');

    // === ケース 2: ACCEPTED からのブロック（005）＋ T_GUEST_CLAIM_REQUEST 連動 CANCELLED ===
    // ゲスト台帳および引き継ぎ申請4件（A→B PENDING, B→A PENDING, A→B APPROVED, A→C PENDING）を作成
    const setupIso = clock.now().toIsoString();
    await gateway.executeBatch([
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, 'g-a-1', '花子ゲスト1', NULL, NULL, 1, ?, ?)`,
        bindings: [userA.userId, setupIso, setupIso],
      },
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, 'g-a-2', '花子ゲスト済', ?, ?, 2, ?, ?)`,
        bindings: [userA.userId, userB.userId, setupIso, setupIso, setupIso],
      },
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, 'g-a-3', '三郎ゲスト', NULL, NULL, 1, ?, ?)`,
        bindings: [userA.userId, setupIso, setupIso],
      },
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, 'g-b-1', '太郎ゲスト', NULL, NULL, 1, ?, ?)`,
        bindings: [userB.userId, setupIso, setupIso],
      },
      // 1) A→B PENDING（連動 CANCELLED 対象）
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('claim-ab-pending', ?, 'g-a-1', ?, 'PENDING', ?, NULL, 1, ?, ?)`,
        bindings: [userA.userId, userB.userId, setupIso, setupIso, setupIso],
      },
      // 2) B→A PENDING（逆方向・連動 CANCELLED 対象）
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('claim-ba-pending', ?, 'g-b-1', ?, 'PENDING', ?, NULL, 1, ?, ?)`,
        bindings: [userB.userId, userA.userId, setupIso, setupIso, setupIso],
      },
      // 3) A→B APPROVED（既確定のため維持）
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('claim-ab-approved', ?, 'g-a-2', ?, 'APPROVED', ?, ?, 2, ?, ?)`,
        bindings: [userA.userId, userB.userId, setupIso, setupIso, setupIso, setupIso],
      },
      // 4) A→C PENDING（第三者宛のため維持）
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('claim-ac-pending', ?, 'g-a-3', ?, 'PENDING', ?, NULL, 1, ?, ?)`,
        bindings: [userA.userId, userC.userId, setupIso, setupIso, setupIso],
      },
    ]);

    // 誤 baseVersion=1 でブロック試行 → 409 かつ引き継ぎ申請が一切変更されないこと
    clock.advanceSeconds(60);
    const acceptedBlkConflict = await callApi(
      'POST',
      `/api/v1/friends/${userA.userId}/block`,
      { baseVersion: 1 },
      userB.accessToken,
    );
    expect(acceptedBlkConflict.status).toBe(409);

    const pendingBeforeBlock = await gateway.queryFirst<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT FROM T_GUEST_CLAIM_REQUEST WHERE CLAIM_STATUS = 'PENDING'`,
    );
    expect(pendingBeforeBlock?.CNT).toBe(3);

    // [005] 申請元 UserB（ACCEPTED 双方いずれか）が baseVersion=2 で UserA をブロック確定
    const blockTimeIso = clock.now().toIsoString();
    const blkAcceptedRes = await callApi(
      'POST',
      `/api/v1/friends/${userA.userId}/block`,
      { baseVersion: 2 },
      userB.accessToken,
    );
    expect(blkAcceptedRes.status).toBe(200);
    const blkAcceptedBody = (await blkAcceptedRes.json()) as {
      friend: BootstrapFriendItem;
      cancelledGuestClaimCount: number;
    };
    expect(blkAcceptedBody.cancelledGuestClaimCount).toBe(2);
    expect(blkAcceptedBody.friend.friendStatus).toBe('BLOCKED');
    expect(blkAcceptedBody.friend.blockedByUserId).toBe(userB.userId);
    expect(blkAcceptedBody.friend.lockVersion).toBe(3);

    // 引き継ぎ申請4件の状態を DB 直接照合
    const claimRows = await gateway.queryAll<{
      CLAIM_REQUEST_ID: string;
      CLAIM_STATUS: string;
      RESPONDED_DATETIME: string | null;
      LOCK_VERSION: number;
    }>(
      `SELECT CLAIM_REQUEST_ID, CLAIM_STATUS, RESPONDED_DATETIME, LOCK_VERSION
         FROM T_GUEST_CLAIM_REQUEST
        ORDER BY CLAIM_REQUEST_ID ASC`,
    );
    expect(claimRows).toEqual([
      {
        CLAIM_REQUEST_ID: 'claim-ab-approved',
        CLAIM_STATUS: 'APPROVED',
        RESPONDED_DATETIME: setupIso,
        LOCK_VERSION: 2,
      },
      {
        CLAIM_REQUEST_ID: 'claim-ab-pending',
        CLAIM_STATUS: 'CANCELLED',
        RESPONDED_DATETIME: blockTimeIso,
        LOCK_VERSION: 2,
      },
      {
        CLAIM_REQUEST_ID: 'claim-ac-pending',
        CLAIM_STATUS: 'PENDING',
        RESPONDED_DATETIME: null,
        LOCK_VERSION: 1,
      },
      {
        CLAIM_REQUEST_ID: 'claim-ba-pending',
        CLAIM_STATUS: 'CANCELLED',
        RESPONDED_DATETIME: blockTimeIso,
        LOCK_VERSION: 2,
      },
    ]);

    // ブロック実行者 UserB がボディ省略でブロック解除 → REJECTED, lockVersion=4
    clock.advanceSeconds(60);
    const finalUnblock = await callApi(
      'DELETE',
      `/api/v1/friends/${userA.userId}/block`,
      undefined,
      userB.accessToken,
    );
    expect(finalUnblock.status).toBe(200);
    const finalUnblockBody = (await finalUnblock.json()) as { friend: BootstrapFriendItem };
    expect(finalUnblockBody.friend.friendStatus).toBe('REJECTED');
    expect(finalUnblockBody.friend.blockedByUserId).toBeNull();
    expect(finalUnblockBody.friend.lockVersion).toBe(4);
  });

  it('FriendRelationRepository の逆方向重複防止・逆方向再申請・ACCEPTEDブロック連動取消の排他ガードが競合時にDBを破壊しない', async () => {
    const userA = await registerAppleUser('repo-a', '排他太郎');
    const userB = await registerAppleUser('repo-b', '排他花子');
    const repo = new FriendRelationRepository(gateway);
    const now = clock.now();

    // 1. A→B 作成後、逆方向 B→A の createPendingIfAbsent は false を返し1行のまま
    expect(await repo.createPendingIfAbsent(userA.userId, userB.userId, now)).toBe(true);
    expect(await repo.createPendingIfAbsent(userB.userId, userA.userId, now)).toBe(false);
    expect(
      (await gateway.queryFirst<{ CNT: number }>(`SELECT COUNT(*) AS CNT FROM T_FRIEND_RELATION`))
        ?.CNT,
    ).toBe(1);

    // 2. REJECTED 状態で誤バージョンによる逆方向再申請は false を返し既存行無傷
    expect(
      await repo.respondPendingWithLock(userA.userId, userB.userId, 'REJECTED', 1, now),
    ).toBe(true);
    expect(
      await repo.reapplyReverseDirectionWithLock(userA.userId, userB.userId, 99, now),
    ).toBe(false);
    const stillRejected = await repo.findBetweenUsers(userA.userId, userB.userId);
    expect(stillRejected?.friendStatus).toBe('REJECTED');
    expect(stillRejected?.requesterUserId).toBe(userA.userId);
    expect(stillRejected?.lockVersion).toBe(2);

    // 3. ACCEPTED 状態で誤バージョンによる blockAcceptedAndCancelClaimsWithLock は引き継ぎ申請も無傷
    expect(await repo.reapplySameDirectionWithLock(userA.userId, userB.userId, 2, now)).toBe(true);
    expect(
      await repo.respondPendingWithLock(userA.userId, userB.userId, 'ACCEPTED', 3, now),
    ).toBe(true);
    const nowIso = now.toIsoString();
    await gateway.executeBatch([
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, 'g-race-1', '競合ゲスト', NULL, NULL, 1, ?, ?)`,
        bindings: [userA.userId, nowIso, nowIso],
      },
      {
        sql: `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES ('claim-race-1', ?, 'g-race-1', ?, 'PENDING', ?, NULL, 1, ?, ?)`,
        bindings: [userA.userId, userB.userId, nowIso, nowIso, nowIso],
      },
    ]);

    const raceBlock = await repo.blockAcceptedAndCancelClaimsWithLock(
      userA.userId,
      userB.userId,
      userA.userId,
      99,
      now,
    );
    expect(raceBlock).toEqual({ blocked: false, cancelledGuestClaimCount: 0 });

    const claimAfterRace = await gateway.queryFirst<{ CLAIM_STATUS: string; LOCK_VERSION: number }>(
      `SELECT CLAIM_STATUS, LOCK_VERSION FROM T_GUEST_CLAIM_REQUEST WHERE CLAIM_REQUEST_ID = 'claim-race-1'`,
    );
    expect(claimAfterRace).toEqual({ CLAIM_STATUS: 'PENDING', LOCK_VERSION: 1 });

    // 4. 先行物理削除競合時の reapplyReverseDirectionWithLock は false を返し DB に新規行を残さない
    await gateway.execute(`DELETE FROM T_FRIEND_RELATION`);
    expect(await repo.createPendingIfAbsent(userA.userId, userB.userId, now)).toBe(true);
    expect(
      await repo.respondPendingWithLock(userA.userId, userB.userId, 'REJECTED', 1, now),
    ).toBe(true);
    await gateway.execute(
      `DELETE FROM T_FRIEND_RELATION WHERE REQUESTER_USER_ID = ? AND ADDRESSEE_USER_ID = ?`,
      [userA.userId, userB.userId],
    );
    expect(
      await repo.reapplyReverseDirectionWithLock(userA.userId, userB.userId, 2, now),
    ).toBe(false);
    expect(
      (await gateway.queryFirst<{ CNT: number }>(`SELECT COUNT(*) AS CNT FROM T_FRIEND_RELATION`))
        ?.CNT,
    ).toBe(0);
  });

  it('更新系処理の競合直前に相手からブロックへ遷移した場合、各エンドポイントのサービス再取得は details なしの 403 FRIEND_BLOCKED を返す', async () => {
    const userA = await registerAppleUser('raceblk-a', '競合ブロック太郎');
    const userB = await registerAppleUser('raceblk-b', '競合ブロック花子');
    const userRepository = new UserRepository(gateway);
    const userARecord = (await userRepository.findById(userA.userId))!;
    const now = clock.now();

    const createBlockedRaceService = (onBeforeWrite: () => Promise<void>): FriendService => {
      class BlockedRaceFriendRelationRepository extends FriendRelationRepository {
        override async reapplySameDirectionWithLock(
          requesterUserId: string,
          addresseeUserId: string,
          expectedLockVersion: number,
          timestamp: UtcTimestamp,
        ): Promise<boolean> {
          await onBeforeWrite();
          return super.reapplySameDirectionWithLock(
            requesterUserId,
            addresseeUserId,
            expectedLockVersion,
            timestamp,
          );
        }

        override async respondPendingWithLock(
          requesterUserId: string,
          addresseeUserId: string,
          nextStatus: 'ACCEPTED' | 'REJECTED',
          expectedLockVersion: number,
          timestamp: UtcTimestamp,
        ): Promise<boolean> {
          await onBeforeWrite();
          return super.respondPendingWithLock(
            requesterUserId,
            addresseeUserId,
            nextStatus,
            expectedLockVersion,
            timestamp,
          );
        }

        override async deleteWithLock(
          requesterUserId: string,
          addresseeUserId: string,
          expectedStatus: 'PENDING' | 'ACCEPTED',
          expectedLockVersion: number,
        ): Promise<boolean> {
          await onBeforeWrite();
          return super.deleteWithLock(
            requesterUserId,
            addresseeUserId,
            expectedStatus,
            expectedLockVersion,
          );
        }

        override async blockAcceptedAndCancelClaimsWithLock(
          requesterUserId: string,
          addresseeUserId: string,
          blockedByUserId: string,
          expectedLockVersion: number,
          timestamp: UtcTimestamp,
        ) {
          await onBeforeWrite();
          return super.blockAcceptedAndCancelClaimsWithLock(
            requesterUserId,
            addresseeUserId,
            blockedByUserId,
            expectedLockVersion,
            timestamp,
          );
        }

        override async unblockWithLock(
          requesterUserId: string,
          addresseeUserId: string,
          blockedByUserId: string,
          expectedLockVersion: number,
          timestamp: UtcTimestamp,
        ): Promise<boolean> {
          await onBeforeWrite();
          return super.unblockWithLock(
            requesterUserId,
            addresseeUserId,
            blockedByUserId,
            expectedLockVersion,
            timestamp,
          );
        }

        override async updateAliasWithLock(
          requesterUserId: string,
          addresseeUserId: string,
          ownerSide: FriendAliasOwnerSide,
          aliasName: DisplayName | null,
          expectedLockVersion: number,
          timestamp: UtcTimestamp,
        ): Promise<boolean> {
          await onBeforeWrite();
          return super.updateAliasWithLock(
            requesterUserId,
            addresseeUserId,
            ownerSide,
            aliasName,
            expectedLockVersion,
            timestamp,
          );
        }
      }

      return new FriendService({
        userRepository,
        friendRelationRepository: new BlockedRaceFriendRelationRepository(gateway),
        clock,
      });
    };

    const forceBlockedByB = async (): Promise<void> => {
      const nowIso = clock.now().toIsoString();
      await gateway.execute(
        `UPDATE T_FRIEND_RELATION
            SET FRIEND_STATUS = 'BLOCKED',
                BLOCKED_BY_USER_ID = ?,
                RESPONDED_DATETIME = ?,
                LOCK_VERSION = LOCK_VERSION + 1,
                SYS_UPDATED_DATETIME = ?`,
        [userB.userId, nowIso, nowIso],
      );
    };

    const expectBlocked403WithoutDetails = async (action: () => Promise<unknown>): Promise<void> => {
      let caught: unknown;
      try {
        await action();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ApiError);
      const apiError = caught as ApiError;
      expect(apiError.status).toBe(403);
      expect(apiError.code).toBe('FRIEND_BLOCKED');
      expect(apiError.details).toBeUndefined();
    };

    const baseRepo = new FriendRelationRepository(gateway);

    // 1. sendRequest（REJECTED → 再申請直前に B 側ブロックへ変化）
    await baseRepo.createPendingIfAbsent(userA.userId, userB.userId, now);
    await baseRepo.respondPendingWithLock(userA.userId, userB.userId, 'REJECTED', 1, now);
    await expectBlocked403WithoutDetails(() =>
      createBlockedRaceService(forceBlockedByB).sendRequest(userARecord, userB.friendCode),
    );

    // 2. respondToRequest（B→A PENDING の承認直前に B 側ブロックへ変化）
    await gateway.execute(`DELETE FROM T_FRIEND_RELATION`);
    await baseRepo.createPendingIfAbsent(userB.userId, userA.userId, now);
    await expectBlocked403WithoutDetails(() =>
      createBlockedRaceService(forceBlockedByB).respondToRequest(
        userARecord,
        userB.userId,
        'APPROVE',
        1,
      ),
    );

    // 3. removeFriendOrRequest（PENDING 取り下げ直前に B 側ブロックへ変化）
    await gateway.execute(`DELETE FROM T_FRIEND_RELATION`);
    await baseRepo.createPendingIfAbsent(userA.userId, userB.userId, now);
    await expectBlocked403WithoutDetails(() =>
      createBlockedRaceService(forceBlockedByB).removeFriendOrRequest(
        userARecord,
        userB.userId,
        1,
      ),
    );

    // 4. blockUser（ACCEPTED ブロック直前に B 側が先にブロック完了）
    await gateway.execute(`DELETE FROM T_FRIEND_RELATION`);
    await baseRepo.createPendingIfAbsent(userA.userId, userB.userId, now);
    await baseRepo.respondPendingWithLock(userA.userId, userB.userId, 'ACCEPTED', 1, now);
    await expectBlocked403WithoutDetails(() =>
      createBlockedRaceService(forceBlockedByB).blockUser(userARecord, userB.userId, 2),
    );

    // 5. unblockUser（A 側ブロック解除直前に B 側ブロックへ置換された競合）
    await gateway.execute(`DELETE FROM T_FRIEND_RELATION`);
    await baseRepo.createPendingIfAbsent(userA.userId, userB.userId, now);
    await baseRepo.respondPendingWithLock(userA.userId, userB.userId, 'ACCEPTED', 1, now);
    await baseRepo.blockAcceptedAndCancelClaimsWithLock(
      userA.userId,
      userB.userId,
      userA.userId,
      2,
      now,
    );
    await expectBlocked403WithoutDetails(() =>
      createBlockedRaceService(forceBlockedByB).unblockUser(userARecord, userB.userId, 3),
    );

    // 6. updateAlias（ACCEPTED 別名更新直前に B 側がブロック完了）
    await gateway.execute(`DELETE FROM T_FRIEND_RELATION`);
    await baseRepo.createPendingIfAbsent(userA.userId, userB.userId, now);
    await baseRepo.respondPendingWithLock(userA.userId, userB.userId, 'ACCEPTED', 1, now);
    await expectBlocked403WithoutDetails(() =>
      createBlockedRaceService(forceBlockedByB).updateAlias(userARecord, userB.userId, '直前別名', 2),
    );
  });

  it('PATCH /api/v1/friends/:userId/alias は自分専用別名の設定・解除・片側非露出・400/403/404/409・ブロック時クリアを厳格制御する', async () => {
    const userA = await registerAppleUser('alias-a', '別名太郎');
    const userB = await registerAppleUser('alias-b', '別名花子');
    const userC = await registerAppleUser('alias-c', '第三者三郎');

    // 1. 関係不在（未申請相手・不在ユーザー・自己指定）はすべて 404
    for (const targetId of [userB.userId, 'missing-user-id', userA.userId]) {
      const notFoundRes = await callApi(
        'PATCH',
        `/api/v1/friends/${targetId}/alias`,
        { aliasName: 'テスト別名', baseVersion: 1 },
        userA.accessToken,
      );
      expect(notFoundRes.status).toBe(404);
      expect(((await notFoundRes.json()) as { error: { code: string } }).error.code).toBe(
        'FRIEND_RELATION_NOT_FOUND',
      );
    }

    // 2. 不正入力（JSON不正・aliasName欠落・非文字列・空文字・空白のみ・17文字・制御文字・baseVersion不正）はすべて 400
    const badJson = await router.handle(
      new Request(`https://jantaku.app/api/v1/friends/${userB.userId}/alias`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${userA.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '{invalid',
      }),
    );
    expect(badJson.status).toBe(400);

    const invalidPayloads: unknown[] = [
      { baseVersion: 1 },
      { aliasName: 123, baseVersion: 1 },
      { aliasName: '', baseVersion: 1 },
      { aliasName: '   \u3000\t ', baseVersion: 1 },
      { aliasName: '12345678901234567', baseVersion: 1 },
      { aliasName: '制御\u0007文字', baseVersion: 1 },
      { aliasName: '正常別名' },
      { aliasName: '正常別名', baseVersion: 0 },
      { aliasName: '正常別名', baseVersion: -1 },
      { aliasName: '正常別名', baseVersion: 1.5 },
      { aliasName: '正常別名', baseVersion: '1' },
    ];
    for (const payload of invalidPayloads) {
      const badRes = await callApi(
        'PATCH',
        `/api/v1/friends/${userB.userId}/alias`,
        payload,
        userA.accessToken,
      );
      expect(badRes.status).toBe(400);
    }

    // 3. PENDING 状態では申請元・申請先双方とも 409（STATE-T_FRIEND_RELATION-013）
    const reqRes = await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: userB.friendCode },
      userA.accessToken,
    );
    expect(reqRes.status).toBe(201);
    const pendingFriend = ((await reqRes.json()) as { friend: BootstrapFriendItem }).friend;
    expect(pendingFriend.counterpartAliasName).toBeNull();

    const pendingAliasByA = await callApi(
      'PATCH',
      `/api/v1/friends/${userB.userId}/alias`,
      { aliasName: '申請中別名A', baseVersion: 1 },
      userA.accessToken,
    );
    expect(pendingAliasByA.status).toBe(409);
    expect(((await pendingAliasByA.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_FRIEND_STATE_TRANSITION',
    );

    const pendingAliasByB = await callApi(
      'PATCH',
      `/api/v1/friends/${userA.userId}/alias`,
      { aliasName: '申請中別名B', baseVersion: 1 },
      userB.accessToken,
    );
    expect(pendingAliasByB.status).toBe(409);
    expect(((await pendingAliasByB.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_FRIEND_STATE_TRANSITION',
    );

    // 4. REJECTED 状態では双方とも 409（STATE-T_FRIEND_RELATION-013）
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/friends/requests/${userA.userId}/respond`,
          { action: 'REJECT', baseVersion: 1 },
          userB.accessToken,
        )
      ).status,
    ).toBe(200);

    const rejectedAliasByA = await callApi(
      'PATCH',
      `/api/v1/friends/${userB.userId}/alias`,
      { aliasName: '拒否済別名', baseVersion: 2 },
      userA.accessToken,
    );
    expect(rejectedAliasByA.status).toBe(409);
    expect(((await rejectedAliasByA.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_FRIEND_STATE_TRANSITION',
    );

    const rejectedAliasByB = await callApi(
      'PATCH',
      `/api/v1/friends/${userA.userId}/alias`,
      { aliasName: '拒否済別名', baseVersion: 2 },
      userB.accessToken,
    );
    expect(rejectedAliasByB.status).toBe(409);

    // 5. 再申請 → 承認して ACCEPTED 成立（version = 4）
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(201);
    const acceptRes = await callApi(
      'POST',
      `/api/v1/friends/requests/${userA.userId}/respond`,
      { action: 'APPROVE', baseVersion: 3 },
      userB.accessToken,
    );
    expect(acceptRes.status).toBe(200);
    const accepted = ((await acceptRes.json()) as { friend: BootstrapFriendItem }).friend;
    expect(accepted.friendStatus).toBe('ACCEPTED');
    expect(accepted.lockVersion).toBe(4);
    expect(accepted.counterpartAliasName).toBeNull();

    // 第三者 C は A-B の関係を変更できない（404）
    expect(
      (
        await callApi(
          'PATCH',
          `/api/v1/friends/${userB.userId}/alias`,
          { aliasName: '第三者介入', baseVersion: 4 },
          userC.accessToken,
        )
      ).status,
    ).toBe(404);

    // 6. STATE-T_FRIEND_RELATION-012: 申請元 A が前後空白付き 16文字の別名を設定 → トリム保存 & version + 1
    const aliasA16 = 'あいうえおかきくけこさしすせそた';
    const setByA = await callApi(
      'PATCH',
      `/api/v1/friends/${userB.userId}/alias`,
      { aliasName: `  ${aliasA16}\u3000`, baseVersion: 4 },
      userA.accessToken,
    );
    expect(setByA.status).toBe(200);
    const setByABody = (await setByA.json()) as { friend: BootstrapFriendItem };
    expect(setByABody.friend.lockVersion).toBe(5);
    expect(setByABody.friend.counterpartAliasName).toBe(aliasA16);

    // 申請先 B から GET /api/v1/friends・検索・bootstrap を取得しても A が付けた別名は一切返却・露出しない
    const listByBRes = await callApi('GET', '/api/v1/friends', undefined, userB.accessToken);
    expect(listByBRes.status).toBe(200);
    const listByBText = await listByBRes.text();
    expect(listByBText).not.toContain(aliasA16);
    const listByB = JSON.parse(listByBText) as { friends: BootstrapFriendItem[] };
    expect(listByB.friends[0]?.counterpartAliasName).toBeNull();

    const searchByBRes = await callApi(
      'GET',
      `/api/v1/friends?friendCode=${userA.friendCode}`,
      undefined,
      userB.accessToken,
    );
    expect(searchByBRes.status).toBe(200);
    const searchByBText = await searchByBRes.text();
    expect(searchByBText).not.toContain(aliasA16);
    const searchByB = JSON.parse(searchByBText) as { relation: BootstrapFriendItem | null };
    expect(searchByB.relation?.counterpartAliasName).toBeNull();

    // 7. 楽観ロック競合（古い baseVersion=4 で B が更新）→ 409 VERSION_CONFLICT、details.friend は B 視点（null）で A の別名非露出
    const conflictByB = await callApi(
      'PATCH',
      `/api/v1/friends/${userA.userId}/alias`,
      { aliasName: '花子メモ', baseVersion: 4 },
      userB.accessToken,
    );
    expect(conflictByB.status).toBe(409);
    const conflictText = await conflictByB.text();
    expect(conflictText).not.toContain(aliasA16);
    const conflictBody = JSON.parse(conflictText) as {
      error: { code: string; details: { currentVersion: number; friend: BootstrapFriendItem } };
    };
    expect(conflictBody.error.code).toBe('VERSION_CONFLICT');
    expect(conflictBody.error.details.currentVersion).toBe(5);
    expect(conflictBody.error.details.friend.counterpartAliasName).toBeNull();

    // 8. 申請先 B が最新 version=5 で自分専用別名（1文字境界）を設定 → 双方の別名が独立保持され互いに非露出
    const setByB = await callApi(
      'PATCH',
      `/api/v1/friends/${userA.userId}/alias`,
      { aliasName: '太', baseVersion: 5 },
      userB.accessToken,
    );
    expect(setByB.status).toBe(200);
    const setByBText = await setByB.text();
    expect(setByBText).not.toContain(aliasA16);
    const setByBBody = JSON.parse(setByBText) as { friend: BootstrapFriendItem };
    expect(setByBBody.friend.lockVersion).toBe(6);
    expect(setByBBody.friend.counterpartAliasName).toBe('太');

    // A 視点では依然 A の別名のみ返却され、B の別名「太」は返却されない
    const listByARes = await callApi('GET', '/api/v1/friends', undefined, userA.accessToken);
    const listByA = (await listByARes.json()) as { friends: BootstrapFriendItem[] };
    expect(listByA.friends[0]?.counterpartAliasName).toBe(aliasA16);
    expect(listByA.friends[0]?.lockVersion).toBe(6);

    // 9. A が aliasName: null で自分の別名のみ解除 → A 側のみ null になり、B 側の別名「太」は維持される
    const clearByA = await callApi(
      'PATCH',
      `/api/v1/friends/${userB.userId}/alias`,
      { aliasName: null, baseVersion: 6 },
      userA.accessToken,
    );
    expect(clearByA.status).toBe(200);
    const clearByABody = (await clearByA.json()) as { friend: BootstrapFriendItem };
    expect(clearByABody.friend.lockVersion).toBe(7);
    expect(clearByABody.friend.counterpartAliasName).toBeNull();

    const afterClearListByB = (await (
      await callApi('GET', '/api/v1/friends', undefined, userB.accessToken)
    ).json()) as { friends: BootstrapFriendItem[] };
    expect(afterClearListByB.friends[0]?.counterpartAliasName).toBe('太');

    // 再度 A 側にも別名を設定してからブロック実行（STATE-T_FRIEND_RELATION-005）
    expect(
      (
        await callApi(
          'PATCH',
          `/api/v1/friends/${userB.userId}/alias`,
          { aliasName: '再設定花子', baseVersion: 7 },
          userA.accessToken,
        )
      ).status,
    ).toBe(200);

    // 10. STATE-T_FRIEND_RELATION-005: A がブロック実行 → 双方の別名が DB 上 NULL クリアされる
    const blockRes = await callApi(
      'POST',
      `/api/v1/friends/${userB.userId}/block`,
      { baseVersion: 8 },
      userA.accessToken,
    );
    expect(blockRes.status).toBe(200);
    const blockedBody = (await blockRes.json()) as { friend: BootstrapFriendItem };
    expect(blockedBody.friend.friendStatus).toBe('BLOCKED');
    expect(blockedBody.friend.lockVersion).toBe(9);
    expect(blockedBody.friend.counterpartAliasName).toBeNull();

    const dbRowAfterBlock = await gateway.queryFirst<{
      REQUESTER_ALIAS_NAME: string | null;
      ADDRESSEE_ALIAS_NAME: string | null;
    }>(
      `SELECT REQUESTER_ALIAS_NAME, ADDRESSEE_ALIAS_NAME
         FROM T_FRIEND_RELATION
        WHERE REQUESTER_USER_ID = ? AND ADDRESSEE_USER_ID = ?`,
      [userA.userId, userB.userId],
    );
    expect(dbRowAfterBlock).toEqual({
      REQUESTER_ALIAS_NAME: null,
      ADDRESSEE_ALIAS_NAME: null,
    });

    // 11. BLOCKED 状態での別名更新: ブロック実行者 A は 409（STATE-T_FRIEND_RELATION-013）、被ブロック側 B は 403（STATE-T_FRIEND_RELATION-010, details なし）
    const blockedAliasByBlocker = await callApi(
      'PATCH',
      `/api/v1/friends/${userB.userId}/alias`,
      { aliasName: 'ブロック中', baseVersion: 9 },
      userA.accessToken,
    );
    expect(blockedAliasByBlocker.status).toBe(409);
    expect(((await blockedAliasByBlocker.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_FRIEND_STATE_TRANSITION',
    );

    const blockedAliasByTarget = await callApi(
      'PATCH',
      `/api/v1/friends/${userA.userId}/alias`,
      { aliasName: '被ブロック側', baseVersion: 9 },
      userB.accessToken,
    );
    expect(blockedAliasByTarget.status).toBe(403);
    const blockedTargetErr = (await blockedAliasByTarget.json()) as {
      error: { code: string; details?: unknown };
    };
    expect(blockedTargetErr.error.code).toBe('FRIEND_BLOCKED');
    expect(blockedTargetErr.error.details).toBeUndefined();

    // 12. ブロック解除 → 再申請 → 再承認後、以前の別名が復活していないこと & フレンド解除後は 404 になること
    expect(
      (
        await callApi(
          'DELETE',
          `/api/v1/friends/${userB.userId}/block`,
          { baseVersion: 9 },
          userA.accessToken,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/friends/requests',
          { friendCode: userB.friendCode },
          userA.accessToken,
        )
      ).status,
    ).toBe(201);
    const reAcceptedRes = await callApi(
      'POST',
      `/api/v1/friends/requests/${userA.userId}/respond`,
      { action: 'APPROVE', baseVersion: 11 },
      userB.accessToken,
    );
    expect(reAcceptedRes.status).toBe(200);
    expect(
      ((await reAcceptedRes.json()) as { friend: BootstrapFriendItem }).friend.counterpartAliasName,
    ).toBeNull();

    expect(
      (
        await callApi(
          'DELETE',
          `/api/v1/friends/${userB.userId}`,
          { baseVersion: 12 },
          userA.accessToken,
        )
      ).status,
    ).toBe(200);

    const afterUnfriendAlias = await callApi(
      'PATCH',
      `/api/v1/friends/${userB.userId}/alias`,
      { aliasName: '解除後別名', baseVersion: 12 },
      userA.accessToken,
    );
    expect(afterUnfriendAlias.status).toBe(404);
    expect(((await afterUnfriendAlias.json()) as { error: { code: string } }).error.code).toBe(
      'FRIEND_RELATION_NOT_FOUND',
    );
  });
});
