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

interface RegisteredTestUser {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
}

describe('対局招待 URL／QR API 実 SQLite 結合テスト', () => {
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
    clientIp: string = '203.0.113.70',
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
    const idToken = `apple-invite-${suffix}`;
    const subjectId = `sub-invite-${suffix}`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email: `invite-${suffix}@example.com`,
      isPrivateEmail: false,
      refreshToken: `rt-invite-${suffix}`,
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
    };
  };

  const refreshAccessToken = async (refreshToken: string): Promise<{
    readonly accessToken: string;
    readonly refreshToken: string;
  }> => {
    const res = await callApi('POST', '/api/v1/auth/refresh', {
      refreshToken,
      deviceName: 'iOS App',
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { accessToken: string; refreshToken: string };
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

  it('POST /api/v1/sessions/:id/invites & DELETE /invites/:slotNo: 認可・ハッシュのみ保存・PRIVATE維持・再発行時旧REVOKED化・取消・レート制限429を制御する', async () => {
    const host = await registerAppleUser('host-1', 'ホスト太郎');
    const outsider = await registerAppleUser('out-1', '未参加二郎');

    await createGuest(host, 'g-1', 'ゲスト1');
    await createGuest(host, 'g-2', 'ゲスト2');
    await createGuest(host, 'g-3', 'ゲスト3');

    await createPointSession(host, {
      mutationId: 'mut-inv-s1',
      gameSessionId: 'sess-inv-1',
      gameDate: '2026-04-05',
      participants: [
        { participantType: 'USER', userId: host.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-1' },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-3' },
      ],
    });

    // 未認証は 401（AUTH-CLD-010）
    expect((await callApi('POST', '/api/v1/sessions/sess-inv-1/invites', { slotNo: 2 })).status).toBe(
      401,
    );
    expect((await callApi('DELETE', '/api/v1/sessions/sess-inv-1/invites/2')).status).toBe(401);

    // メソッド不正 405 + Allow
    const badMethod = await callApi(
      'GET',
      '/api/v1/sessions/sess-inv-1/invites',
      undefined,
      host.accessToken,
    );
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('Allow')).toBe('POST, OPTIONS');

    // 不在対局 404・未参加ユーザー 403
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-not-found/invites',
          { slotNo: 2 },
          host.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-inv-1/invites',
          { slotNo: 2 },
          outsider.accessToken,
        )
      ).status,
    ).toBe(403);

    // 範囲外 slotNo 400・不在スロット 404・USER 枠 409
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-inv-1/invites',
          { slotNo: 7 },
          host.accessToken,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-inv-1/invites',
          { slotNo: 5 },
          host.accessToken,
        )
      ).status,
    ).toBe(404);
    const userSlotRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-inv-1/invites',
      { slotNo: 1 },
      host.accessToken,
    );
    expect(userSlotRes.status).toBe(409);
    expect(((await userSlotRes.json()) as { error: { code: string } }).error.code).toBe(
      'SLOT_NOT_GUEST',
    );

    // 1回目発行 201
    const issue1Res = await callApi(
      'POST',
      '/api/v1/sessions/sess-inv-1/invites',
      { slotNo: 2 },
      host.accessToken,
    );
    expect(issue1Res.status).toBe(201);
    const issue1Body = (await issue1Res.json()) as {
      invite: {
        gameSessionId: string;
        slotNo: number;
        issuedUserId: string;
        inviteStatus: string;
        expiresDatetime: string;
        lockVersion: number;
        inviteToken: string;
        inviteUrl: string;
        guestDisplayName: string;
      };
    };
    expect(issue1Body.invite.gameSessionId).toBe('sess-inv-1');
    expect(issue1Body.invite.slotNo).toBe(2);
    expect(issue1Body.invite.inviteStatus).toBe('OPEN');
    expect(issue1Body.invite.expiresDatetime).toBe('2026-04-06T12:00:00.000Z');
    expect(issue1Body.invite.inviteUrl).toBe(
      `https://jantaku.app/invite/${issue1Body.invite.inviteToken}`,
    );
    expect(issue1Body.invite.guestDisplayName).toBe('ゲスト1');

    // D1 に平文トークンが保存されず 64 文字 hex ハッシュのみ保存されていること
    const storedRows = await gateway.queryAll<{
      INVITE_TOKEN_HASH: string;
      INVITE_STATUS: string;
    }>(`SELECT INVITE_TOKEN_HASH, INVITE_STATUS FROM T_SESSION_INVITE WHERE GAME_SESSION_ID = 'sess-inv-1'`);
    expect(storedRows).toHaveLength(1);
    expect(storedRows[0]?.INVITE_TOKEN_HASH).toMatch(/^[0-9a-f]{64}$/);
    expect(storedRows[0]?.INVITE_TOKEN_HASH).not.toBe(issue1Body.invite.inviteToken);

    // 発行時点では SHARE_SCOPE_TYPE が PRIVATE のまま変更されないこと
    const sessionAfterIssue = await gateway.queryFirst<{
      SHARE_SCOPE_TYPE: string;
      LOCK_VERSION: number;
    }>(`SELECT SHARE_SCOPE_TYPE, LOCK_VERSION FROM T_GAME_SESSION WHERE GAME_SESSION_ID = 'sess-inv-1'`);
    expect(sessionAfterIssue).toEqual({ SHARE_SCOPE_TYPE: 'PRIVATE', LOCK_VERSION: 1 });

    // 同一スロットへの再発行で旧 OPEN 招待が REVOKED 化・新招待が OPEN 発行されること（STATE-T_SESSION_INVITE-001）
    const issue2Res = await callApi(
      'POST',
      '/api/v1/sessions/sess-inv-1/invites',
      { slotNo: 2 },
      host.accessToken,
    );
    expect(issue2Res.status).toBe(201);
    const issue2Token = ((await issue2Res.json()) as { invite: { inviteToken: string } }).invite
      .inviteToken;
    expect(issue2Token).not.toBe(issue1Body.invite.inviteToken);

    const inspectOld = await callApi(
      'GET',
      `/api/v1/invites/${issue1Body.invite.inviteToken}/claim`,
      undefined,
      outsider.accessToken,
    );
    expect(inspectOld.status).toBe(410);
    expect(((await inspectOld.json()) as { error: { code: string } }).error.code).toBe(
      'INVITE_REVOKED',
    );

    // DELETE 取消: 未参加 403・OPEN 不在スロット 404・baseVersion 不一致 409・正常取消 200
    expect(
      (
        await callApi(
          'DELETE',
          '/api/v1/sessions/sess-inv-1/invites/2',
          undefined,
          outsider.accessToken,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await callApi(
          'DELETE',
          '/api/v1/sessions/sess-inv-1/invites/3',
          undefined,
          host.accessToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await callApi(
          'DELETE',
          '/api/v1/sessions/sess-inv-1/invites/2',
          { baseVersion: 9 },
          host.accessToken,
        )
      ).status,
    ).toBe(409);

    const revokeRes = await callApi(
      'DELETE',
      '/api/v1/sessions/sess-inv-1/invites/2',
      { baseVersion: 1 },
      host.accessToken,
    );
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toEqual({
      revoked: true,
      gameSessionId: 'sess-inv-1',
      slotNo: 2,
      inviteStatus: 'REVOKED',
      lockVersion: 2,
    });

    // 取消後のトークン確認は 410 INVITE_REVOKED、再取消も 410 INVITE_REVOKED（STATE-T_SESSION_INVITE-007）
    expect(
      (
        await callApi(
          'GET',
          `/api/v1/invites/${issue2Token}/claim`,
          undefined,
          outsider.accessToken,
        )
      ).status,
    ).toBe(410);
    const reRevokeRes = await callApi(
      'DELETE',
      '/api/v1/sessions/sess-inv-1/invites/2',
      undefined,
      host.accessToken,
    );
    expect(reRevokeRes.status).toBe(410);
    expect(((await reRevokeRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVITE_REVOKED',
    );

    // レート制限 429 検証（host は事前検査 3 回［不在対局 404・不在枠 404・USER 枠 409］＋発行 2 回＝5 回消費済みのため、残り 15 回成功し 21 回目で 429）
    for (let i = 0; i < 15; i += 1) {
      const r = await callApi(
        'POST',
        '/api/v1/sessions/sess-inv-1/invites',
        { slotNo: 2 },
        host.accessToken,
      );
      expect(r.status).toBe(201);
    }
    const rateLimitedRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-inv-1/invites',
      { slotNo: 2 },
      host.accessToken,
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(((await rateLimitedRes.json()) as { error: { code: string } }).error.code).toBe(
      'RATE_LIMIT_EXCEEDED',
    );
  });

  it('GET/POST /api/v1/invites/:inviteToken/claim: 確認・既参加409(OPEN維持)・被ブロックNONE秘匿・単一バッチ受取・冪等・再受取409・共有後メンバー招待権限を制御する', async () => {
    const host = await registerAppleUser('host-2', '記録者A');
    const receiver = await registerAppleUser('recv-2', '受取者B');
    const blockedUser = await registerAppleUser('blk-2', 'ブロック相手C');
    const fourthUser = await registerAppleUser('fourth-2', '参加者D');

    // host が blockedUser をブロックしておく
    await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: host.friendCode },
      blockedUser.accessToken,
    );
    await callApi(
      'POST',
      `/api/v1/friends/${blockedUser.userId}/block`,
      { baseVersion: 1 },
      host.accessToken,
    );

    await createGuest(host, 'g-recv', 'ゲストB');
    await createGuest(host, 'g-2', 'ゲスト2');
    await createGuest(host, 'g-3', 'ゲスト3');

    // 対局1（今回の招待対象・ACTIVE）
    await createPointSession(host, {
      mutationId: 'mut-c-s1',
      gameSessionId: 'sess-claim-target',
      gameDate: '2026-04-05',
      participants: [
        { participantType: 'USER', userId: host.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-recv' },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-3' },
      ],
    });

    // 対局2（同ゲスト g-recv の未引き継ぎ過去 ACTIVE 対局）
    await createPointSession(host, {
      mutationId: 'mut-c-s2',
      gameSessionId: 'sess-past-active',
      gameDate: '2026-04-01',
      participants: [
        { participantType: 'USER', userId: host.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-recv' },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-3' },
      ],
    });

    // 対局3（同ゲスト g-recv の DELETED 対局 — カウント対象外）
    await createPointSession(host, {
      mutationId: 'mut-c-s3',
      gameSessionId: 'sess-past-deleted',
      gameDate: '2026-03-30',
      participants: [
        { participantType: 'USER', userId: host.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-recv' },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-3' },
      ],
    });
    await callApi(
      'POST',
      '/api/v1/sessions/sess-past-deleted/mutations',
      { mutationId: 'mut-del-s3', baseVersion: 1, commandType: 'DELETE_SESSION' },
      host.accessToken,
    );

    // 招待発行
    const issueRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-claim-target/invites',
      { slotNo: 2 },
      host.accessToken,
    );
    expect(issueRes.status).toBe(201);
    const inviteToken = ((await issueRes.json()) as { invite: { inviteToken: string } }).invite
      .inviteToken;

    // 未認証は 401・未知トークンは 404
    expect((await callApi('GET', `/api/v1/invites/${inviteToken}/claim`)).status).toBe(401);
    expect(
      (await callApi('GET', '/api/v1/invites/unknown-token-xyz/claim', undefined, receiver.accessToken))
        .status,
    ).toBe(404);

    // 受取者 B による GET 確認（200）
    const inspectRes = await callApi(
      'GET',
      `/api/v1/invites/${inviteToken}/claim`,
      undefined,
      receiver.accessToken,
    );
    expect(inspectRes.status).toBe(200);
    const inspectBody = (await inspectRes.json()) as {
      invite: {
        gameSessionId: string;
        gameDate: string;
        slotNo: number;
        guestDisplayName: string;
        issuedUser: { userId: string; friendCode: string; displayName: string };
        alreadyParticipating: boolean;
        friendStatus: string;
        unclaimedPastSessionCount: number;
      };
    };
    expect(inspectBody.invite.gameSessionId).toBe('sess-claim-target');
    expect(inspectBody.invite.gameDate).toBe('2026-04-05');
    expect(inspectBody.invite.slotNo).toBe(2);
    expect(inspectBody.invite.guestDisplayName).toBe('ゲストB');
    expect(inspectBody.invite.issuedUser.userId).toBe(host.userId);
    expect(inspectBody.invite.alreadyParticipating).toBe(false);
    expect(inspectBody.invite.friendStatus).toBe('NONE');
    expect(inspectBody.invite.unclaimedPastSessionCount).toBe(1);

    // 被ブロックユーザー C が確認した場合、friendStatus は 'NONE' で秘匿される
    const blockedInspectRes = await callApi(
      'GET',
      `/api/v1/invites/${inviteToken}/claim`,
      undefined,
      blockedUser.accessToken,
    );
    expect(blockedInspectRes.status).toBe(200);
    expect(
      ((await blockedInspectRes.json()) as { invite: { friendStatus: string } }).invite
        .friendStatus,
    ).toBe('NONE');

    // 既参加ユーザー（host）による GET は alreadyParticipating: true、POST は 409 で OPEN 維持（STATE-T_SESSION_INVITE-005）
    const selfInspectRes = await callApi(
      'GET',
      `/api/v1/invites/${inviteToken}/claim`,
      undefined,
      host.accessToken,
    );
    expect(selfInspectRes.status).toBe(200);
    const selfInspectBody = (await selfInspectRes.json()) as {
      invite: { alreadyParticipating: boolean; friendStatus: string };
    };
    expect(selfInspectBody.invite.alreadyParticipating).toBe(true);
    expect(selfInspectBody.invite.friendStatus).toBe('SELF');

    const selfClaimRes = await callApi(
      'POST',
      `/api/v1/invites/${inviteToken}/claim`,
      { mutationId: 'mut-self-claim' },
      host.accessToken,
    );
    expect(selfClaimRes.status).toBe(409);
    expect(((await selfClaimRes.json()) as { error: { code: string } }).error.code).toBe(
      'ALREADY_PARTICIPATING',
    );
    const inviteStillOpen = await gateway.queryFirst<{ INVITE_STATUS: string }>(
      `SELECT INVITE_STATUS FROM T_SESSION_INVITE
        WHERE GAME_SESSION_ID = 'sess-claim-target' AND PARTICIPANT_SLOT_NO = 2`,
    );
    expect(inviteStillOpen?.INVITE_STATUS).toBe('OPEN');

    // 受取者 B による受取確定（STATE-T_SESSION_INVITE-002）
    const claimRes = await callApi(
      'POST',
      `/api/v1/invites/${inviteToken}/claim`,
      { mutationId: 'mut-claim-ok-1' },
      receiver.accessToken,
    );
    expect(claimRes.status).toBe(200);
    const claimBody = (await claimRes.json()) as {
      mutationId: string;
      claimedSlotNo: number;
      inviteStatus: string;
      session: BootstrapSessionItem;
      friendStatus: string;
      unclaimedPastSessionCount: number;
    };
    expect(claimBody.mutationId).toBe('mut-claim-ok-1');
    expect(claimBody.claimedSlotNo).toBe(2);
    expect(claimBody.inviteStatus).toBe('CLAIMED');
    expect(claimBody.friendStatus).toBe('NONE');
    expect(claimBody.unclaimedPastSessionCount).toBe(1);
    expect(claimBody.session.shareScopeType).toBe('SHARED');
    expect(claimBody.session.lockVersion).toBe(2);
    expect(claimBody.session.openInvites).toHaveLength(0);
    const slot2 = claimBody.session.participants.find((p) => p.slotNo === 2);
    expect(slot2).toMatchObject({
      participantType: 'USER',
      userId: receiver.userId,
      ownerUserId: null,
      guestPlayerId: null,
      displayName: 'ゲストB',
    });

    // 過去対局2の g-recv 枠は GUEST のまま、M_GUEST_PLAYER も未連携のまま
    const pastSlot2 = await gateway.queryFirst<{ PARTICIPANT_TYPE: string }>(
      `SELECT PARTICIPANT_TYPE FROM T_GAME_PARTICIPANT
        WHERE GAME_SESSION_ID = 'sess-past-active' AND PARTICIPANT_SLOT_NO = 2`,
    );
    expect(pastSlot2?.PARTICIPANT_TYPE).toBe('GUEST');

    const guestMaster = await gateway.queryFirst<{ LINKED_USER_ID: string | null }>(
      `SELECT LINKED_USER_ID FROM M_GUEST_PLAYER
        WHERE OWNER_USER_ID = ? AND GUEST_PLAYER_ID = 'g-recv'`,
      [host.userId],
    );
    expect(guestMaster?.LINKED_USER_ID).toBeNull();

    // 同一 mutationId 再送は冪等応答 200
    const idempotentClaim = await callApi(
      'POST',
      `/api/v1/invites/${inviteToken}/claim`,
      { mutationId: 'mut-claim-ok-1' },
      receiver.accessToken,
    );
    expect(idempotentClaim.status).toBe(200);

    // 別 mutationId または別ユーザーでの再受取・確認・取消は 409 INVITE_ALREADY_CLAIMED（STATE-T_SESSION_INVITE-006）
    expect(
      (
        await callApi(
          'POST',
          `/api/v1/invites/${inviteToken}/claim`,
          { mutationId: 'mut-claim-retry' },
          receiver.accessToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await callApi(
          'GET',
          `/api/v1/invites/${inviteToken}/claim`,
          undefined,
          fourthUser.accessToken,
        )
      ).status,
    ).toBe(409);
    const revokeClaimedRes = await callApi(
      'DELETE',
      '/api/v1/sessions/sess-claim-target/invites/2',
      undefined,
      host.accessToken,
    );
    expect(revokeClaimedRes.status).toBe(409);
    expect(((await revokeClaimedRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVITE_ALREADY_CLAIMED',
    );

    // SHARED 参加メンバーになった receiver も別ゲスト枠（slot 3）へ招待を発行・取消できる（AUTH-CLD-011）
    const memberIssue = await callApi(
      'POST',
      '/api/v1/sessions/sess-claim-target/invites',
      { slotNo: 3 },
      receiver.accessToken,
    );
    expect(memberIssue.status).toBe(201);
    const memberRevoke = await callApi(
      'DELETE',
      '/api/v1/sessions/sess-claim-target/invites/3',
      undefined,
      receiver.accessToken,
    );
    expect(memberRevoke.status).toBe(200);
  });

  it('期限超過 OPEN 招待の遅延 EXPIRED 確定（GET/POST/DELETE すべて 410）と対局論理削除連動（410）を厳格制御する（STATE-T_SESSION_INVITE-004 / 007 / 008）', async () => {
    const host = await registerAppleUser('host-3', 'ホスト3');
    const guestUser = await registerAppleUser('guest-3', 'ゲスト受取3');

    await createGuest(host, 'g-exp1', '期限ゲスト1');
    await createGuest(host, 'g-exp2', '期限ゲスト2');
    await createGuest(host, 'g-exp3', '期限ゲスト3');

    await createPointSession(host, {
      mutationId: 'mut-exp-s1',
      gameSessionId: 'sess-exp-1',
      gameDate: '2026-04-05',
      participants: [
        { participantType: 'USER', userId: host.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-exp1' },
        { participantType: 'GUEST', guestPlayerId: 'g-exp2' },
        { participantType: 'GUEST', guestPlayerId: 'g-exp3' },
      ],
    });

    const issueSlot2 = await callApi(
      'POST',
      '/api/v1/sessions/sess-exp-1/invites',
      { slotNo: 2 },
      host.accessToken,
    );
    const token2 = ((await issueSlot2.json()) as { invite: { inviteToken: string } }).invite
      .inviteToken;

    const issueSlot3 = await callApi(
      'POST',
      '/api/v1/sessions/sess-exp-1/invites',
      { slotNo: 3 },
      host.accessToken,
    );
    const token3 = ((await issueSlot3.json()) as { invite: { inviteToken: string } }).invite
      .inviteToken;

    const issueSlot4 = await callApi(
      'POST',
      '/api/v1/sessions/sess-exp-1/invites',
      { slotNo: 4 },
      host.accessToken,
    );
    expect(issueSlot4.status).toBe(201);

    // 23時間59分59秒後までは有効（200）。JWT は 15 分期限のためリフレッシュして新トークンを使用
    clock.advanceSeconds(24 * 60 * 60 - 1);
    const refreshedGuest = await refreshAccessToken(guestUser.refreshToken);
    const refreshedHost = await refreshAccessToken(host.refreshToken);

    const justBeforeRes = await callApi(
      'GET',
      `/api/v1/invites/${token2}/claim`,
      undefined,
      refreshedGuest.accessToken,
    );
    expect(justBeforeRes.status).toBe(200);

    // ちょうど24時間経過した時点で GET → 遅延 EXPIRED 確定 ＋ 410
    clock.advanceSeconds(1);
    const expiredGetRes = await callApi(
      'GET',
      `/api/v1/invites/${token2}/claim`,
      undefined,
      refreshedGuest.accessToken,
    );
    expect(expiredGetRes.status).toBe(410);
    expect(((await expiredGetRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVITE_EXPIRED',
    );
    const slot2Status = await gateway.queryFirst<{ INVITE_STATUS: string; LOCK_VERSION: number }>(
      `SELECT INVITE_STATUS, LOCK_VERSION FROM T_SESSION_INVITE
        WHERE GAME_SESSION_ID = 'sess-exp-1' AND PARTICIPANT_SLOT_NO = 2`,
    );
    expect(slot2Status).toEqual({ INVITE_STATUS: 'EXPIRED', LOCK_VERSION: 2 });

    // POST /claim でも遅延 EXPIRED 確定 ＋ 410（スロット無変更）
    const expiredPostRes = await callApi(
      'POST',
      `/api/v1/invites/${token3}/claim`,
      { mutationId: 'mut-expired-claim' },
      refreshedGuest.accessToken,
    );
    expect(expiredPostRes.status).toBe(410);
    const slot3Status = await gateway.queryFirst<{ INVITE_STATUS: string }>(
      `SELECT INVITE_STATUS FROM T_SESSION_INVITE
        WHERE GAME_SESSION_ID = 'sess-exp-1' AND PARTICIPANT_SLOT_NO = 3`,
    );
    expect(slot3Status?.INVITE_STATUS).toBe('EXPIRED');

    // DELETE /invites/:slotNo でも期限超過 OPEN を遅延 EXPIRED 確定 ＋ 410（STATE-T_SESSION_INVITE-008）
    const expiredDeleteRes = await callApi(
      'DELETE',
      '/api/v1/sessions/sess-exp-1/invites/4',
      undefined,
      refreshedHost.accessToken,
    );
    expect(expiredDeleteRes.status).toBe(410);
    const slot4Status = await gateway.queryFirst<{ INVITE_STATUS: string }>(
      `SELECT INVITE_STATUS FROM T_SESSION_INVITE
        WHERE GAME_SESSION_ID = 'sess-exp-1' AND PARTICIPANT_SLOT_NO = 4`,
    );
    expect(slot4Status?.INVITE_STATUS).toBe('EXPIRED');

    // 確定済み EXPIRED 枠への再取消も 410 INVITE_EXPIRED（STATE-T_SESSION_INVITE-008）
    const reDeleteExpiredRes = await callApi(
      'DELETE',
      '/api/v1/sessions/sess-exp-1/invites/4',
      undefined,
      refreshedHost.accessToken,
    );
    expect(reDeleteExpiredRes.status).toBe(410);
    expect(((await reDeleteExpiredRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVITE_EXPIRED',
    );

    // 期限超過済み旧 OPEN 招待がある枠へ再発行した場合、旧招待は REVOKED ではなく EXPIRED で確定される（STATE-T_SESSION_INVITE-004）
    const issueForReissueExpire = await callApi(
      'POST',
      '/api/v1/sessions/sess-exp-1/invites',
      { slotNo: 3 },
      refreshedHost.accessToken,
    );
    expect(issueForReissueExpire.status).toBe(201);
    const staleOpenToken = (
      (await issueForReissueExpire.json()) as { invite: { inviteToken: string } }
    ).invite.inviteToken;

    clock.advanceSeconds(24 * 60 * 60 + 10);
    const refreshedHost2 = await refreshAccessToken(refreshedHost.refreshToken);
    const refreshedGuest2 = await refreshAccessToken(refreshedGuest.refreshToken);

    const reissueAfterExpire = await callApi(
      'POST',
      '/api/v1/sessions/sess-exp-1/invites',
      { slotNo: 3 },
      refreshedHost2.accessToken,
    );
    expect(reissueAfterExpire.status).toBe(201);
    const newTokenAfterExpire = (
      (await reissueAfterExpire.json()) as { invite: { inviteToken: string } }
    ).invite.inviteToken;

    const staleOldCheck = await callApi(
      'GET',
      `/api/v1/invites/${staleOpenToken}/claim`,
      undefined,
      refreshedGuest2.accessToken,
    );
    expect(staleOldCheck.status).toBe(410);
    expect(((await staleOldCheck.json()) as { error: { code: string } }).error.code).toBe(
      'INVITE_EXPIRED',
    );
    const newTokenCheck = await callApi(
      'GET',
      `/api/v1/invites/${newTokenAfterExpire}/claim`,
      undefined,
      refreshedGuest2.accessToken,
    );
    expect(newTokenCheck.status).toBe(200);

    // 対局論理削除（DELETED）後の招待発行は 410、削除連動 REVOKED 招待の受取も 410
    const issueBeforeDel = await callApi(
      'POST',
      '/api/v1/sessions/sess-exp-1/invites',
      { slotNo: 2 },
      refreshedHost2.accessToken,
    );
    expect(issueBeforeDel.status).toBe(201);
    const tokenBeforeDel = ((await issueBeforeDel.json()) as { invite: { inviteToken: string } })
      .invite.inviteToken;

    const delSession = await callApi(
      'POST',
      '/api/v1/sessions/sess-exp-1/mutations',
      { mutationId: 'mut-del-exp', baseVersion: 1, commandType: 'DELETE_SESSION' },
      refreshedHost2.accessToken,
    );
    expect(delSession.status).toBe(200);

    expect(
      (
        await callApi(
          'POST',
          '/api/v1/sessions/sess-exp-1/invites',
          { slotNo: 2 },
          refreshedHost2.accessToken,
        )
      ).status,
    ).toBe(410);
    expect(
      (
        await callApi(
          'GET',
          `/api/v1/invites/${tokenBeforeDel}/claim`,
          undefined,
          refreshedGuest2.accessToken,
        )
      ).status,
    ).toBe(410);
  });

  it('一気通貫シナリオ: 経路2（対局招待その場引き継ぎ）→ フレンド成立 → 経路1（残り過去対局の一括引き継ぎ）が重複せず完走する', async () => {
    const host = await registerAppleUser('flow-host', '記録者ホスト');
    const guestUser = await registerAppleUser('flow-guest', '新メンバー花子');

    await createGuest(host, 'g-flow', '花子（ゲスト）');
    await createGuest(host, 'g-f2', '同卓者2');
    await createGuest(host, 'g-f3', '同卓者3');

    // 過去対局（対局A）＋ 本日対局（対局B）
    await createPointSession(host, {
      mutationId: 'mut-flow-a',
      gameSessionId: 'sess-flow-past',
      gameDate: '2026-03-20',
      participants: [
        { participantType: 'USER', userId: host.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-flow' },
        { participantType: 'GUEST', guestPlayerId: 'g-f2' },
        { participantType: 'GUEST', guestPlayerId: 'g-f3' },
      ],
    });
    await createPointSession(host, {
      mutationId: 'mut-flow-b',
      gameSessionId: 'sess-flow-today',
      gameDate: '2026-04-05',
      participants: [
        { participantType: 'USER', userId: host.userId },
        { participantType: 'GUEST', guestPlayerId: 'g-flow' },
        { participantType: 'GUEST', guestPlayerId: 'g-f2' },
        { participantType: 'GUEST', guestPlayerId: 'g-f3' },
      ],
    });

    // 1. 本日対局で招待発行 → 受取確定
    const issueRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-flow-today/invites',
      { slotNo: 2 },
      host.accessToken,
    );
    const token = ((await issueRes.json()) as { invite: { inviteToken: string } }).invite
      .inviteToken;

    const claimInviteRes = await callApi(
      'POST',
      `/api/v1/invites/${token}/claim`,
      { mutationId: 'mut-flow-invite-claim' },
      guestUser.accessToken,
    );
    expect(claimInviteRes.status).toBe(200);
    const claimInviteBody = (await claimInviteRes.json()) as {
      friendStatus: string;
      unclaimedPastSessionCount: number;
    };
    expect(claimInviteBody.friendStatus).toBe('NONE');
    expect(claimInviteBody.unclaimedPastSessionCount).toBe(1);

    // 2. 受取完了後の導線に従いフレンド申請・承認
    await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: host.friendCode },
      guestUser.accessToken,
    );
    await callApi(
      'POST',
      `/api/v1/friends/requests/${guestUser.userId}/respond`,
      { action: 'APPROVE', baseVersion: 1 },
      host.accessToken,
    );

    // 3. 記録者が経路1（過去ゲスト一括引き継ぎ）を申請 → 新メンバーが承認
    const createClaimRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-flow',
        targetUserId: guestUser.userId,
        mutationId: 'mut-flow-batch-create',
      },
      host.accessToken,
    );
    expect(createClaimRes.status).toBe(201);
    const claimId = ((await createClaimRes.json()) as { claim: { claimRequestId: string } }).claim
      .claimRequestId;

    const approveClaimRes = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimId}/approve`,
      { baseVersion: 1, mutationId: 'mut-flow-batch-approve' },
      guestUser.accessToken,
    );
    expect(approveClaimRes.status).toBe(200);
    const approveBody = (await approveClaimRes.json()) as {
      transferredSlotCount: number;
      updatedSessionCount: number;
    };
    // 本日対局は既に USER 化済みなので重複にならず、残る過去対局1件のみが引き継がれる
    expect(approveBody.transferredSlotCount).toBe(1);
    expect(approveBody.updatedSessionCount).toBe(1);

    // 新メンバーは過去対局・本日対局の双方を共有対局として参照可能
    const sessionsRes = await callApi('GET', '/api/v1/sessions', undefined, guestUser.accessToken);
    expect(sessionsRes.status).toBe(200);
    const sessions = ((await sessionsRes.json()) as { sessions: BootstrapSessionItem[] }).sessions;
    expect(sessions.map((s) => s.gameSessionId)).toEqual(['sess-flow-today', 'sess-flow-past']);
    expect(sessions.every((s) => s.shareScopeType === 'SHARED')).toBe(true);
  });

  it('USER 0名の PRIVATE 対局で作成者自身が招待受取した場合は PRIVATE を維持し、他者が受け取った場合は SHARED 化する（RULE-CLD-006）', async () => {
    const creator = await registerAppleUser('solo-creator', '作成者A');
    const otherUser = await registerAppleUser('solo-other', '他者B');

    await createGuest(creator, 'g-s1', 'ゲスト1');
    await createGuest(creator, 'g-s2', 'ゲスト2');
    await createGuest(creator, 'g-s3', 'ゲスト3');
    await createGuest(creator, 'g-s4', 'ゲスト4');

    // 対局1: USER 0名（ゲスト4名のみ）の PRIVATE 対局（作成者自身が受け取るケース）
    await createPointSession(creator, {
      mutationId: 'mut-solo-1',
      gameSessionId: 'sess-solo-creator-claim',
      gameDate: '2026-04-05',
      participants: [
        { participantType: 'GUEST', guestPlayerId: 'g-s1' },
        { participantType: 'GUEST', guestPlayerId: 'g-s2' },
        { participantType: 'GUEST', guestPlayerId: 'g-s3' },
        { participantType: 'GUEST', guestPlayerId: 'g-s4' },
      ],
    });

    // 対局2: USER 0名（ゲスト4名のみ）の PRIVATE 対局（他者が受け取るケース）
    await createPointSession(creator, {
      mutationId: 'mut-solo-2',
      gameSessionId: 'sess-solo-other-claim',
      gameDate: '2026-04-05',
      participants: [
        { participantType: 'GUEST', guestPlayerId: 'g-s1' },
        { participantType: 'GUEST', guestPlayerId: 'g-s2' },
        { participantType: 'GUEST', guestPlayerId: 'g-s3' },
        { participantType: 'GUEST', guestPlayerId: 'g-s4' },
      ],
    });

    const issue1Res = await callApi(
      'POST',
      '/api/v1/sessions/sess-solo-creator-claim/invites',
      { slotNo: 1 },
      creator.accessToken,
    );
    expect(issue1Res.status).toBe(201);
    const token1 = ((await issue1Res.json()) as { invite: { inviteToken: string } }).invite
      .inviteToken;

    const creatorClaimRes = await callApi(
      'POST',
      `/api/v1/invites/${token1}/claim`,
      { mutationId: 'mut-creator-self-claim' },
      creator.accessToken,
    );
    expect(creatorClaimRes.status).toBe(200);
    const creatorClaimBody = (await creatorClaimRes.json()) as {
      session: BootstrapSessionItem;
      friendStatus: string;
    };
    expect(creatorClaimBody.session.shareScopeType).toBe('PRIVATE');
    expect(creatorClaimBody.session.lockVersion).toBe(2);
    expect(creatorClaimBody.friendStatus).toBe('SELF');
    expect(creatorClaimBody.session.participants[0]).toMatchObject({
      slotNo: 1,
      participantType: 'USER',
      userId: creator.userId,
    });

    const issue2Res = await callApi(
      'POST',
      '/api/v1/sessions/sess-solo-other-claim/invites',
      { slotNo: 1 },
      creator.accessToken,
    );
    expect(issue2Res.status).toBe(201);
    const token2 = ((await issue2Res.json()) as { invite: { inviteToken: string } }).invite
      .inviteToken;

    const otherClaimRes = await callApi(
      'POST',
      `/api/v1/invites/${token2}/claim`,
      { mutationId: 'mut-other-claim' },
      otherUser.accessToken,
    );
    expect(otherClaimRes.status).toBe(200);
    const otherClaimBody = (await otherClaimRes.json()) as {
      session: BootstrapSessionItem;
    };
    expect(otherClaimBody.session.shareScopeType).toBe('SHARED');
    expect(otherClaimBody.session.lockVersion).toBe(2);
    expect(otherClaimBody.session.participants[0]).toMatchObject({
      slotNo: 1,
      participantType: 'USER',
      userId: otherUser.userId,
    });
  });
});
