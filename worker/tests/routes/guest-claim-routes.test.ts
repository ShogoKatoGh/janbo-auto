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
import type { BootstrapGuestClaimItem } from '../../src/values/GuestClaimList.js';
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

interface RegisteredTestUser {
  readonly accessToken: string;
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
}

describe('過去ゲスト一括引き継ぎ API 実 SQLite 結合テスト', () => {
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
      'CF-Connecting-IP': '203.0.113.60',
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
    const idToken = `apple-claim-${suffix}`;
    const subjectId = `sub-claim-${suffix}`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email: `claim-${suffix}@example.com`,
      isPrivateEmail: false,
      refreshToken: `rt-claim-${suffix}`,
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

  const makeFriends = async (
    requester: RegisteredTestUser,
    addressee: RegisteredTestUser,
  ): Promise<void> => {
    const reqRes = await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: addressee.friendCode },
      requester.accessToken,
    );
    expect(reqRes.status).toBe(201);
    const approveRes = await callApi(
      'POST',
      `/api/v1/friends/requests/${requester.userId}/respond`,
      { action: 'APPROVE', baseVersion: 1 },
      addressee.accessToken,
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

  const createPointSession = async (
    creator: RegisteredTestUser,
    input: {
      readonly mutationId: string;
      readonly gameSessionId: string;
      readonly gameDate: string;
      readonly participants: readonly (
        | { readonly participantType: 'USER'; readonly userId: string }
        | { readonly participantType: 'GUEST'; readonly guestPlayerId: string }
      )[];
    },
  ): Promise<BootstrapSessionItem> => {
    const res = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: input.mutationId,
        gameSessionId: input.gameSessionId,
        gameDate: input.gameDate,
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 50,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        participants: input.participants,
      },
      creator.accessToken,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { session: BootstrapSessionItem };
    return body.session;
  };

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applySql(MIGRATION_SQL);
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-04T10:00:00.000Z');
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

  it('GET/POST /api/v1/guest-claims: 認証・自己宛400・不在404・未フレンド403・作成201・mutationId冪等・PENDING重複409・一覧およびbootstrap統合を制御する', async () => {
    const owner = await registerAppleUser('owner-1', 'ホスト太郎');
    const target = await registerAppleUser('target-1', '花子');
    const outsider = await registerAppleUser('outsider-1', '無関係三郎');

    await createGuest(owner, 'g-hanako', 'ゲスト花子');

    // 未認証は 401（AUTH-CLD-004）
    const unauthList = await callApi('GET', '/api/v1/guest-claims');
    expect(unauthList.status).toBe(401);
    const unauthCreate = await callApi('POST', '/api/v1/guest-claims', {
      guestPlayerId: 'g-hanako',
      targetUserId: target.userId,
      mutationId: 'mut-unauth',
    });
    expect(unauthCreate.status).toBe(401);

    // メソッド不正 405 + Allow ヘッダ
    const badMethod = await callApi('DELETE', '/api/v1/guest-claims', undefined, owner.accessToken);
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('Allow')).toBe('GET, POST, OPTIONS');

    // 自己宛 400
    const selfRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-hanako',
        targetUserId: owner.userId,
        mutationId: 'mut-self',
      },
      owner.accessToken,
    );
    expect(selfRes.status).toBe(400);
    expect(((await selfRes.json()) as { error: { code: string } }).error.code).toBe(
      'SELF_GUEST_CLAIM',
    );

    // ゲスト不在 404 / 他人ゲスト 404
    const missingGuestRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-missing',
        targetUserId: target.userId,
        mutationId: 'mut-missing-guest',
      },
      owner.accessToken,
    );
    expect(missingGuestRes.status).toBe(404);
    expect(((await missingGuestRes.json()) as { error: { code: string } }).error.code).toBe(
      'GUEST_NOT_FOUND',
    );

    const otherGuestRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-hanako',
        targetUserId: owner.userId,
        mutationId: 'mut-other-guest',
      },
      target.accessToken,
    );
    expect(otherGuestRes.status).toBe(404);

    // 対象ユーザー不在 404
    const missingTargetRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-hanako',
        targetUserId: 'user-does-not-exist',
        mutationId: 'mut-missing-target',
      },
      owner.accessToken,
    );
    expect(missingTargetRes.status).toBe(404);
    expect(((await missingTargetRes.json()) as { error: { code: string } }).error.code).toBe(
      'USER_NOT_FOUND',
    );

    // 未フレンド相手 403
    const notFriendRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-hanako',
        targetUserId: target.userId,
        mutationId: 'mut-not-friend',
      },
      owner.accessToken,
    );
    expect(notFriendRes.status).toBe(403);
    expect(((await notFriendRes.json()) as { error: { code: string } }).error.code).toBe(
      'FRIEND_REQUIRED',
    );

    // フレンド申請中（PENDING）でも 403
    await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: target.friendCode },
      owner.accessToken,
    );
    const pendingFriendRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-hanako',
        targetUserId: target.userId,
        mutationId: 'mut-pending-friend',
      },
      owner.accessToken,
    );
    expect(pendingFriendRes.status).toBe(403);

    // フレンド承認（ACCEPTED）後に申請作成 201
    await callApi(
      'POST',
      `/api/v1/friends/requests/${owner.userId}/respond`,
      { action: 'APPROVE', baseVersion: 1 },
      target.accessToken,
    );

    const createRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-hanako',
        targetUserId: target.userId,
        mutationId: 'mut-create-1',
      },
      owner.accessToken,
    );
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as {
      mutationId: string;
      claim: BootstrapGuestClaimItem;
    };
    expect(createdBody.mutationId).toBe('mut-create-1');
    expect(createdBody.claim.ownerUserId).toBe(owner.userId);
    expect(createdBody.claim.guestPlayerId).toBe('g-hanako');
    expect(createdBody.claim.targetUserId).toBe(target.userId);
    expect(createdBody.claim.claimStatus).toBe('PENDING');
    expect(createdBody.claim.respondedDatetime).toBeNull();
    expect(createdBody.claim.lockVersion).toBe(1);
    expect(createdBody.claim.guestPlayerName).toBe('ゲスト花子');
    expect(createdBody.claim.ownerDisplayName).toBe('ホスト太郎');
    expect(createdBody.claim.targetDisplayName).toBe('花子');

    // 同一 mutationId 再送は冪等応答 201（DB 行増加なし）
    const idempotentRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-hanako',
        targetUserId: target.userId,
        mutationId: 'mut-create-1',
      },
      owner.accessToken,
    );
    expect(idempotentRes.status).toBe(201);
    const idempotentBody = (await idempotentRes.json()) as {
      claim: BootstrapGuestClaimItem;
    };
    expect(idempotentBody.claim.claimRequestId).toBe(createdBody.claim.claimRequestId);

    // 別 mutationId での PENDING 重複は 409
    const dupRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-hanako',
        targetUserId: target.userId,
        mutationId: 'mut-create-2',
      },
      owner.accessToken,
    );
    expect(dupRes.status).toBe(409);
    expect(((await dupRes.json()) as { error: { code: string } }).error.code).toBe(
      'GUEST_CLAIM_ALREADY_PENDING',
    );

    // 一覧取得（申請者・承認者双方で参照可、無関係第三者は 0 件）
    const ownerListRes = await callApi('GET', '/api/v1/guest-claims', undefined, owner.accessToken);
    expect(ownerListRes.status).toBe(200);
    const ownerListBody = (await ownerListRes.json()) as {
      guestClaims: BootstrapGuestClaimItem[];
      pendingIncomingCount: number;
    };
    expect(ownerListBody.guestClaims).toHaveLength(1);
    expect(ownerListBody.pendingIncomingCount).toBe(0);

    const targetListRes = await callApi(
      'GET',
      '/api/v1/guest-claims',
      undefined,
      target.accessToken,
    );
    expect(targetListRes.status).toBe(200);
    const targetListBody = (await targetListRes.json()) as {
      guestClaims: BootstrapGuestClaimItem[];
      pendingIncomingCount: number;
    };
    expect(targetListBody.guestClaims).toHaveLength(1);
    expect(targetListBody.pendingIncomingCount).toBe(1);

    const outsiderListRes = await callApi(
      'GET',
      '/api/v1/guest-claims',
      undefined,
      outsider.accessToken,
    );
    expect(outsiderListRes.status).toBe(200);
    const outsiderListBody = (await outsiderListRes.json()) as {
      guestClaims: BootstrapGuestClaimItem[];
      pendingIncomingCount: number;
    };
    expect(outsiderListBody.guestClaims).toHaveLength(0);
    expect(outsiderListBody.pendingIncomingCount).toBe(0);

    // bootstrap でも専用リポジトリ経由で同一一覧・pendingApprovalCount が返却される
    const bootstrapRes = await callApi(
      'GET',
      '/api/v1/sync/bootstrap',
      undefined,
      target.accessToken,
    );
    expect(bootstrapRes.status).toBe(200);
    const bootstrapBody = (await bootstrapRes.json()) as {
      guestClaims: BootstrapGuestClaimItem[];
      pendingApprovalCount: number;
    };
    expect(bootstrapBody.guestClaims).toHaveLength(1);
    expect(bootstrapBody.guestClaims[0]?.guestPlayerName).toBe('ゲスト花子');
    expect(bootstrapBody.pendingApprovalCount).toBe(1);
  });

  it('POST /api/v1/guest-claims/:claimId/approve: 単一バッチで全対象ACTIVE対局スロットUSER化・付随OPEN招待REVOKED化・SHARED化＆LOCK_VERSION+1・M_GUEST_PLAYER更新・他PENDING取消・冪等・確定後再遷移409を原子実行する', async () => {
    const owner = await registerAppleUser('owner-2', '記録者A');
    const target = await registerAppleUser('target-2', '承認者B');
    const otherFriend = await registerAppleUser('other-2', '別フレンドC');

    await makeFriends(owner, target);
    await makeFriends(owner, otherFriend);

    await createGuest(owner, 'g-target', 'ゲストB');
    await createGuest(owner, 'g-2', 'ゲスト2');
    await createGuest(owner, 'g-3', 'ゲスト3');
    await createGuest(owner, 'g-4', 'ゲスト4');

    // 対局1（ACTIVE, g-target 参加, 半荘あり, OPEN 招待あり）
    await createPointSession(owner, {
      mutationId: 'mut-s1',
      gameSessionId: 'sess-claim-1',
      gameDate: '2026-04-01',
      participants: [
        { participantType: 'USER', userId: owner.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-target' },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-3' },
      ],
    });
    const hgRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-claim-1/mutations',
      {
        mutationId: 'mut-s1-hg1',
        baseVersion: 1,
        commandType: 'ADD_HALF_GAME',
        payload: {
          halfGameId: 'hg-claim-1',
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 300 },
            { slotNo: 2, tiePriorityOrder: 1, directPointTenth: 100 },
            { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -100 },
            { slotNo: 4, tiePriorityOrder: 3, directPointTenth: -300 },
          ],
        },
      },
      owner.accessToken,
    );
    expect(hgRes.status).toBe(200);

    // 対局1の slot 2（g-target）へ OPEN 招待を発行
    const inviteRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-claim-1/invites',
      { slotNo: 2 },
      owner.accessToken,
    );
    expect(inviteRes.status).toBe(201);
    const inviteToken = ((await inviteRes.json()) as { invite: { inviteToken: string } }).invite
      .inviteToken;

    // 対局2（ACTIVE, g-target 参加）
    await createPointSession(owner, {
      mutationId: 'mut-s2',
      gameSessionId: 'sess-claim-2',
      gameDate: '2026-04-02',
      participants: [
        { participantType: 'USER', userId: owner.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-target' },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-4' },
      ],
    });

    // 対局3（DELETED, g-target 参加 — 承認対象外）
    await createPointSession(owner, {
      mutationId: 'mut-s3',
      gameSessionId: 'sess-claim-3-deleted',
      gameDate: '2026-04-03',
      participants: [
        { participantType: 'USER', userId: owner.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-target' },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-3' },
      ],
    });
    const delRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-claim-3-deleted/mutations',
      {
        mutationId: 'mut-s3-del',
        baseVersion: 1,
        commandType: 'DELETE_SESSION',
      },
      owner.accessToken,
    );
    expect(delRes.status).toBe(200);

    // 対局4（ACTIVE, g-target 不参加 — 無関係対局）
    await createPointSession(owner, {
      mutationId: 'mut-s4',
      gameSessionId: 'sess-claim-4-unrelated',
      gameDate: '2026-04-04',
      participants: [
        { participantType: 'USER', userId: owner.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-3' },
        { participantType: 'GUEST', guestPlayerId: 'g-4' },
      ],
    });

    // 同一ゲストに対して B 宛と C 宛の2件の PENDING 申請を作成
    const claimBRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-target',
        targetUserId: target.userId,
        mutationId: 'mut-claim-b',
      },
      owner.accessToken,
    );
    expect(claimBRes.status).toBe(201);
    const claimBId = ((await claimBRes.json()) as { claim: BootstrapGuestClaimItem }).claim
      .claimRequestId;

    const claimCRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-target',
        targetUserId: otherFriend.userId,
        mutationId: 'mut-claim-c',
      },
      owner.accessToken,
    );
    expect(claimCRes.status).toBe(201);
    const claimCId = ((await claimCRes.json()) as { claim: BootstrapGuestClaimItem }).claim
      .claimRequestId;

    // 権限外アクター（申請者 owner / 第三者 otherFriend）による approve は 403（STATE-T_GUEST_CLAIM_REQUEST-005）
    const ownerApproveRes = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimBId}/approve`,
      { baseVersion: 1, mutationId: 'mut-owner-approve' },
      owner.accessToken,
    );
    expect(ownerApproveRes.status).toBe(403);

    const otherApproveRes = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimBId}/approve`,
      { baseVersion: 1, mutationId: 'mut-other-approve' },
      otherFriend.accessToken,
    );
    expect(otherApproveRes.status).toBe(403);

    // baseVersion 不一致は最新 claim 同梱で 409 VERSION_CONFLICT
    const staleRes = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimBId}/approve`,
      { baseVersion: 99, mutationId: 'mut-stale-approve' },
      target.accessToken,
    );
    expect(staleRes.status).toBe(409);
    const staleBody = (await staleRes.json()) as {
      error: { code: string; details: { currentVersion: number; claim: BootstrapGuestClaimItem } };
    };
    expect(staleBody.error.code).toBe('VERSION_CONFLICT');
    expect(staleBody.error.details.currentVersion).toBe(1);
    expect(staleBody.error.details.claim.claimRequestId).toBe(claimBId);

    // 正当な承認実行（STATE-T_GUEST_CLAIM_REQUEST-002）
    clock.advanceSeconds(60);
    const approveRes = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimBId}/approve`,
      { baseVersion: 1, mutationId: 'mut-approve-b-1' },
      target.accessToken,
    );
    expect(approveRes.status).toBe(200);
    const approveBody = (await approveRes.json()) as {
      mutationId: string;
      claim: BootstrapGuestClaimItem;
      transferredSlotCount: number;
      updatedSessionCount: number;
      revokedInviteCount: number;
      cancelledOtherClaimCount: number;
    };
    expect(approveBody.mutationId).toBe('mut-approve-b-1');
    expect(approveBody.claim.claimStatus).toBe('APPROVED');
    expect(approveBody.claim.lockVersion).toBe(2);
    expect(approveBody.claim.respondedDatetime).toBe('2026-04-04T10:01:00.000Z');
    expect(approveBody.transferredSlotCount).toBe(2);
    expect(approveBody.updatedSessionCount).toBe(2);
    expect(approveBody.revokedInviteCount).toBe(1);
    expect(approveBody.cancelledOtherClaimCount).toBe(1);

    // D1 実データ全件検証
    const s1Row = await gateway.queryFirst<{
      SHARE_SCOPE_TYPE: string;
      LOCK_VERSION: number;
    }>(`SELECT SHARE_SCOPE_TYPE, LOCK_VERSION FROM T_GAME_SESSION WHERE GAME_SESSION_ID = 'sess-claim-1'`);
    expect(s1Row).toEqual({ SHARE_SCOPE_TYPE: 'SHARED', LOCK_VERSION: 3 });

    const s2Row = await gateway.queryFirst<{
      SHARE_SCOPE_TYPE: string;
      LOCK_VERSION: number;
    }>(`SELECT SHARE_SCOPE_TYPE, LOCK_VERSION FROM T_GAME_SESSION WHERE GAME_SESSION_ID = 'sess-claim-2'`);
    expect(s2Row).toEqual({ SHARE_SCOPE_TYPE: 'SHARED', LOCK_VERSION: 2 });

    const s3Slot = await gateway.queryFirst<{
      PARTICIPANT_TYPE: string;
      GUEST_PLAYER_ID: string | null;
    }>(
      `SELECT PARTICIPANT_TYPE, GUEST_PLAYER_ID FROM T_GAME_PARTICIPANT
        WHERE GAME_SESSION_ID = 'sess-claim-3-deleted' AND PARTICIPANT_SLOT_NO = 2`,
    );
    expect(s3Slot).toEqual({ PARTICIPANT_TYPE: 'GUEST', GUEST_PLAYER_ID: 'g-target' });

    const s4Row = await gateway.queryFirst<{
      SHARE_SCOPE_TYPE: string;
      LOCK_VERSION: number;
    }>(
      `SELECT SHARE_SCOPE_TYPE, LOCK_VERSION FROM T_GAME_SESSION WHERE GAME_SESSION_ID = 'sess-claim-4-unrelated'`,
    );
    expect(s4Row).toEqual({ SHARE_SCOPE_TYPE: 'PRIVATE', LOCK_VERSION: 1 });

    const s1Slot2 = await gateway.queryFirst<{
      PARTICIPANT_TYPE: string;
      USER_ID: string | null;
      OWNER_USER_ID: string | null;
      GUEST_PLAYER_ID: string | null;
      PARTICIPANT_DISPLAY_NAME: string;
    }>(
      `SELECT PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME
         FROM T_GAME_PARTICIPANT
        WHERE GAME_SESSION_ID = 'sess-claim-1' AND PARTICIPANT_SLOT_NO = 2`,
    );
    expect(s1Slot2).toEqual({
      PARTICIPANT_TYPE: 'USER',
      USER_ID: target.userId,
      OWNER_USER_ID: null,
      GUEST_PLAYER_ID: null,
      PARTICIPANT_DISPLAY_NAME: 'ゲストB',
    });

    // 付随 OPEN 招待が REVOKED 化されていること
    const inspectRevoked = await callApi(
      'GET',
      `/api/v1/invites/${inviteToken}/claim`,
      undefined,
      otherFriend.accessToken,
    );
    expect(inspectRevoked.status).toBe(410);
    expect(((await inspectRevoked.json()) as { error: { code: string } }).error.code).toBe(
      'INVITE_REVOKED',
    );

    // M_GUEST_PLAYER.LINKED_USER_ID / LINKED_DATETIME 更新
    const guestRow = await gateway.queryFirst<{
      LINKED_USER_ID: string | null;
      LINKED_DATETIME: string | null;
      LOCK_VERSION: number;
    }>(
      `SELECT LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION
         FROM M_GUEST_PLAYER
        WHERE OWNER_USER_ID = ? AND GUEST_PLAYER_ID = 'g-target'`,
      [owner.userId],
    );
    expect(guestRow).toEqual({
      LINKED_USER_ID: target.userId,
      LINKED_DATETIME: '2026-04-04T10:01:00.000Z',
      LOCK_VERSION: 2,
    });

    // 同一ゲストの他 PENDING 申請（C 宛）が CANCELLED 化されていること
    const claimCRow = await gateway.queryFirst<{
      CLAIM_STATUS: string;
      RESPONDED_DATETIME: string | null;
      LOCK_VERSION: number;
    }>(
      `SELECT CLAIM_STATUS, RESPONDED_DATETIME, LOCK_VERSION
         FROM T_GUEST_CLAIM_REQUEST
        WHERE CLAIM_REQUEST_ID = ?`,
      [claimCId],
    );
    expect(claimCRow).toEqual({
      CLAIM_STATUS: 'CANCELLED',
      RESPONDED_DATETIME: '2026-04-04T10:01:00.000Z',
      LOCK_VERSION: 2,
    });

    // 承認者 B の対局一覧に対局1・2 が含まれ、半荘明細も参照できること
    const targetSessionsRes = await callApi(
      'GET',
      '/api/v1/sessions',
      undefined,
      target.accessToken,
    );
    expect(targetSessionsRes.status).toBe(200);
    const targetSessionsBody = (await targetSessionsRes.json()) as {
      sessions: BootstrapSessionItem[];
    };
    expect(targetSessionsBody.sessions.map((s) => s.gameSessionId)).toEqual([
      'sess-claim-2',
      'sess-claim-1',
    ]);
    const fetchedS1 = targetSessionsBody.sessions.find((s) => s.gameSessionId === 'sess-claim-1');
    expect(fetchedS1?.halfGames).toHaveLength(1);
    expect(fetchedS1?.openInvites).toHaveLength(0);

    // 同一 mutationId の再承認は冪等応答 200
    const idempotentApprove = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimBId}/approve`,
      { baseVersion: 1, mutationId: 'mut-approve-b-1' },
      target.accessToken,
    );
    expect(idempotentApprove.status).toBe(200);
    expect(((await idempotentApprove.json()) as { transferredSlotCount: number }).transferredSlotCount).toBe(2);

    // 別 mutationId での再承認・拒否・取消は 409（STATE-T_GUEST_CLAIM_REQUEST-006）
    const reApprove = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimBId}/approve`,
      { baseVersion: 2, mutationId: 'mut-approve-b-2' },
      target.accessToken,
    );
    expect(reApprove.status).toBe(409);

    const reReject = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimBId}/reject`,
      { baseVersion: 2 },
      target.accessToken,
    );
    expect(reReject.status).toBe(409);

    const reCancel = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimBId}/cancel`,
      { baseVersion: 2 },
      owner.accessToken,
    );
    expect(reCancel.status).toBe(409);

    // 引き継ぎ済みゲストへの新規申請は 409 GUEST_ALREADY_LINKED
    const linkedCreate = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-target',
        targetUserId: otherFriend.userId,
        mutationId: 'mut-after-linked',
      },
      owner.accessToken,
    );
    expect(linkedCreate.status).toBe(409);
    expect(((await linkedCreate.json()) as { error: { code: string } }).error.code).toBe(
      'GUEST_ALREADY_LINKED',
    );
  });

  it('POST /api/v1/guest-claims/:claimId/approve: 重複参加ガード検知時は DB 無変更で 409（details.conflictSessions）を返し、DELETED 対局の同居は競合扱いしない', async () => {
    const owner = await registerAppleUser('owner-3', 'ホストA');
    const target = await registerAppleUser('target-3', 'フレンドB');

    await makeFriends(owner, target);
    await createGuest(owner, 'g-dup', '重複ゲストB');
    await createGuest(owner, 'g-x1', 'ゲストX1');
    await createGuest(owner, 'g-x2', 'ゲストX2');

    // 対局1（ACTIVE, 重複なし）
    await createPointSession(owner, {
      mutationId: 'mut-dup-s1',
      gameSessionId: 'sess-ok-1',
      gameDate: '2026-04-01',
      participants: [
        { participantType: 'USER', userId: owner.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-dup' },
        { participantType: 'GUEST', guestPlayerId: 'g-x1' },
        { participantType: 'GUEST', guestPlayerId: 'g-x2' },
      ],
    });

    // 対局2（ACTIVE, target 本人が slot 2、g-dup が slot 3 の重複参加）
    await createPointSession(owner, {
      mutationId: 'mut-dup-s2',
      gameSessionId: 'sess-conflict-2',
      gameDate: '2026-04-02',
      participants: [
        { participantType: 'USER', userId: owner.userId },
        { participantType: 'USER', userId: target.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-dup' },
        { participantType: 'GUEST', guestPlayerId: 'g-x1' },
      ],
    });

    const claimRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-dup',
        targetUserId: target.userId,
        mutationId: 'mut-dup-claim',
      },
      owner.accessToken,
    );
    expect(claimRes.status).toBe(201);
    const claimId = ((await claimRes.json()) as { claim: BootstrapGuestClaimItem }).claim
      .claimRequestId;

    // 承認試行 → 重複参加ガードで 409 停止
    const conflictRes = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimId}/approve`,
      { baseVersion: 1, mutationId: 'mut-dup-approve-1' },
      target.accessToken,
    );
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as {
      error: {
        code: string;
        details: {
          conflictSessions: Array<{
            gameSessionId: string;
            gameDate: string;
            guestSlotNo: number;
            existingUserSlotNo: number;
          }>;
        };
      };
    };
    expect(conflictBody.error.code).toBe('GUEST_CLAIM_DUPLICATE_PARTICIPANT');
    expect(conflictBody.error.details.conflictSessions).toEqual([
      {
        gameSessionId: 'sess-conflict-2',
        gameDate: '2026-04-02',
        guestSlotNo: 3,
        existingUserSlotNo: 2,
      },
    ]);

    // DB 無変更確認（競合のなかった対局1・ゲスト台帳・申請いずれも一切変更なし）
    const s1Check = await gateway.queryFirst<{
      SHARE_SCOPE_TYPE: string;
      LOCK_VERSION: number;
    }>(`SELECT SHARE_SCOPE_TYPE, LOCK_VERSION FROM T_GAME_SESSION WHERE GAME_SESSION_ID = 'sess-ok-1'`);
    expect(s1Check).toEqual({ SHARE_SCOPE_TYPE: 'PRIVATE', LOCK_VERSION: 1 });

    const s1Slot2Check = await gateway.queryFirst<{ PARTICIPANT_TYPE: string }>(
      `SELECT PARTICIPANT_TYPE FROM T_GAME_PARTICIPANT
        WHERE GAME_SESSION_ID = 'sess-ok-1' AND PARTICIPANT_SLOT_NO = 2`,
    );
    expect(s1Slot2Check?.PARTICIPANT_TYPE).toBe('GUEST');

    const guestCheck = await gateway.queryFirst<{ LINKED_USER_ID: string | null }>(
      `SELECT LINKED_USER_ID FROM M_GUEST_PLAYER
        WHERE OWNER_USER_ID = ? AND GUEST_PLAYER_ID = 'g-dup'`,
      [owner.userId],
    );
    expect(guestCheck?.LINKED_USER_ID).toBeNull();

    const claimCheck = await gateway.queryFirst<{ CLAIM_STATUS: string; LOCK_VERSION: number }>(
      `SELECT CLAIM_STATUS, LOCK_VERSION FROM T_GUEST_CLAIM_REQUEST WHERE CLAIM_REQUEST_ID = ?`,
      [claimId],
    );
    expect(claimCheck).toEqual({ CLAIM_STATUS: 'PENDING', LOCK_VERSION: 1 });

    // 競合対局2を論理削除（DELETED）すれば ACTIVE 重複は解消され、承認が通過する
    const delConflict = await callApi(
      'POST',
      '/api/v1/sessions/sess-conflict-2/mutations',
      {
        mutationId: 'mut-del-conflict',
        baseVersion: 1,
        commandType: 'DELETE_SESSION',
      },
      owner.accessToken,
    );
    expect(delConflict.status).toBe(200);

    const retryApprove = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimId}/approve`,
      { baseVersion: 1, mutationId: 'mut-dup-approve-2' },
      target.accessToken,
    );
    expect(retryApprove.status).toBe(200);
    const retryBody = (await retryApprove.json()) as {
      transferredSlotCount: number;
      claim: BootstrapGuestClaimItem;
    };
    expect(retryBody.transferredSlotCount).toBe(1);
    expect(retryBody.claim.claimStatus).toBe('APPROVED');
  });

  it('reject / cancel: 権限外403・ロック不一致409・正常遷移・REJECTED/CANCELLED後の再遷移409および再申請許可を制御する（STATE-T_GUEST_CLAIM_REQUEST-003〜008）', async () => {
    const owner = await registerAppleUser('owner-4', '申請者A');
    const target = await registerAppleUser('target-4', '承認者B');
    const outsider = await registerAppleUser('outsider-4', '部外者C');

    await makeFriends(owner, target);
    await createGuest(owner, 'g-rc', '対象ゲスト');

    // 不在 ID への操作は 404
    const notFoundReject = await callApi(
      'POST',
      '/api/v1/guest-claims/claim-does-not-exist/reject',
      { baseVersion: 1 },
      target.accessToken,
    );
    expect(notFoundReject.status).toBe(404);

    // 申請作成 #1
    const c1Res = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-rc',
        targetUserId: target.userId,
        mutationId: 'mut-rc-1',
      },
      owner.accessToken,
    );
    expect(c1Res.status).toBe(201);
    const claim1Id = ((await c1Res.json()) as { claim: BootstrapGuestClaimItem }).claim
      .claimRequestId;

    // 権限外操作はすべて 403
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim1Id}/reject`,
          { baseVersion: 1 },
          owner.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim1Id}/reject`,
          { baseVersion: 1 },
          outsider.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim1Id}/cancel`,
          { baseVersion: 1 },
          target.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim1Id}/cancel`,
          { baseVersion: 1 },
          outsider.accessToken,
        )
      ).status,
    ).toBe(403);

    // ロック不一致 409
    const rejectStale = await callApi(
      'POST',
      `/api/v1/guest-claims/${claim1Id}/reject`,
      { baseVersion: 5 },
      target.accessToken,
    );
    expect(rejectStale.status).toBe(409);

    // 承認者 B が拒否（PENDING → REJECTED）
    const rejectRes = await callApi(
      'POST',
      `/api/v1/guest-claims/${claim1Id}/reject`,
      { baseVersion: 1 },
      target.accessToken,
    );
    expect(rejectRes.status).toBe(200);
    const rejectedClaim = ((await rejectRes.json()) as { claim: BootstrapGuestClaimItem }).claim;
    expect(rejectedClaim.claimStatus).toBe('REJECTED');
    expect(rejectedClaim.lockVersion).toBe(2);
    expect(rejectedClaim.respondedDatetime).not.toBeNull();

    // REJECTED 後の再遷移はすべて 409（STATE-T_GUEST_CLAIM_REQUEST-007）
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim1Id}/approve`,
          { baseVersion: 2, mutationId: 'mut-after-rej' },
          target.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim1Id}/reject`,
          { baseVersion: 2 },
          target.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim1Id}/cancel`,
          { baseVersion: 2 },
          owner.accessToken,
        )
      ).status,
    ).toBe(409);

    // 拒否後に新規申請を再作成可能（申請 #2）
    const c2Res = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-rc',
        targetUserId: target.userId,
        mutationId: 'mut-rc-2',
      },
      owner.accessToken,
    );
    expect(c2Res.status).toBe(201);
    const claim2Id = ((await c2Res.json()) as { claim: BootstrapGuestClaimItem }).claim
      .claimRequestId;

    // 申請者 A のロック不一致取消は 409
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim2Id}/cancel`,
          { baseVersion: 3 },
          owner.accessToken,
        )
      ).status,
    ).toBe(409);

    // 申請者 A が取消（PENDING → CANCELLED）
    const cancelRes = await callApi(
      'POST',
      `/api/v1/guest-claims/${claim2Id}/cancel`,
      { baseVersion: 1 },
      owner.accessToken,
    );
    expect(cancelRes.status).toBe(200);
    const cancelledClaim = ((await cancelRes.json()) as { claim: BootstrapGuestClaimItem }).claim;
    expect(cancelledClaim.claimStatus).toBe('CANCELLED');
    expect(cancelledClaim.lockVersion).toBe(2);

    // CANCELLED 後の再遷移はすべて 409（STATE-T_GUEST_CLAIM_REQUEST-008）
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim2Id}/approve`,
          { baseVersion: 2, mutationId: 'mut-after-cancel' },
          target.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim2Id}/reject`,
          { baseVersion: 2 },
          target.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/guest-claims/${claim2Id}/cancel`,
          { baseVersion: 2 },
          owner.accessToken,
        )
      ).status,
    ).toBe(409);
  });
});
