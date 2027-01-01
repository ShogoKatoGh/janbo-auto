import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { GameSessionRoomGateway } from '../../src/durable/GameSessionRoomGateway.js';
import { WorkerRouter } from '../../src/router/WorkerRouter.js';
import { InMemoryIdempotencyStore } from '../../src/security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import { JwtTokenSigner } from '../../src/security/JwtTokenSigner.js';
import type { BootstrapSessionItem } from '../../src/values/GameSessionSnapshot.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { RecordingEmailSender } from '../fakes/RecordingEmailSender.js';
import { StubAppleIdentityClient } from '../fakes/StubAppleIdentityClient.js';
import type { LoopbackWebSocket } from '../harness/LoopbackWebSocket.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';
import { SqliteDurableObjectNamespace } from '../harness/SqliteDurableObjectNamespace.js';

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';
const TEST_JWT_SECRET = 'jwt-signing-secret-must-be-at-least-32-bytes';

interface RegisteredUser {
  readonly accessToken: string;
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
}

describe('GameSessionRoom Durable Object・WebSocket 認証・SQLite 冪等・REST 連動結合テスト', () => {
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
    extraHeaders?: Record<string, string>,
    targetRouter: WorkerRouter = router,
  ): Promise<Response> => {
    const headers: Record<string, string> = {
      'CF-Connecting-IP': '203.0.113.70',
      ...extraHeaders,
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (bearerToken !== undefined) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
    return targetRouter.handle(
      new Request(`https://jantaku.app${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  };

  const connectWs = async (
    path: string,
    options: {
      readonly bearerToken?: string;
      readonly ticket?: string;
      readonly targetRouter?: WorkerRouter;
    } = {},
  ): Promise<{ readonly response: Response; readonly socket: LoopbackWebSocket | null }> => {
    const query =
      options.ticket !== undefined ? `?ticket=${encodeURIComponent(options.ticket)}` : '';
    const response = await callApi(
      'GET',
      `${path}${query}`,
      undefined,
      options.bearerToken,
      { Upgrade: 'websocket' },
      options.targetRouter ?? router,
    );
    const upgradedSocket =
      response.status === 101
        ? ((response as unknown as { readonly webSocket: LoopbackWebSocket }).webSocket ?? null)
        : null;
    return { response, socket: upgradedSocket };
  };

  const registerUser = async (suffix: string, displayName: string): Promise<RegisteredUser> => {
    const idToken = `apple-room-${suffix}`;
    const subjectId = `sub-room-${suffix}`;
    appleClient.register({
      idToken,
      subjectId,
      audience: 'io.github.shogokatogh.tenbako',
      email: `room-${suffix}@example.com`,
      isPrivateEmail: false,
      refreshToken: `rt-room-${suffix}`,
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

  const makeFriends = async (userA: RegisteredUser, userB: RegisteredUser): Promise<void> => {
    const reqRes = await callApi(
      'POST',
      '/api/v1/friends/requests',
      { friendCode: userB.friendCode },
      userA.accessToken,
    );
    expect(reqRes.status).toBe(201);
    const respondRes = await callApi(
      'POST',
      `/api/v1/friends/requests/${userA.userId}/respond`,
      { action: 'APPROVE', baseVersion: 1 },
      userB.accessToken,
    );
    expect(respondRes.status).toBe(200);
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

  const createSharedPointSession = async (
    owner: RegisteredUser,
    friends: readonly RegisteredUser[],
    gameSessionId: string,
    mutationId: string,
    extraGuests: readonly { readonly guestPlayerId: string }[] = [],
  ): Promise<BootstrapSessionItem> => {
    const participants: unknown[] = [{ participantType: 'USER', userId: owner.userId }];
    for (let i = 0; i < friends.length; i += 1) {
      participants.push({ participantType: 'USER', userId: friends[i]!.userId });
    }
    for (let i = 0; i < extraGuests.length; i += 1) {
      participants.push({
        participantType: 'GUEST',
        guestPlayerId: extraGuests[i]!.guestPlayerId,
      });
    }
    const res = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId,
        gameSessionId,
        gameDate: '2026-04-04',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 100,
        chipRateAmount: 500,
        tableFeeSplitType: 'equal',
        memoText: '共有対局テスト',
        participants,
      },
      owner.accessToken,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { session: BootstrapSessionItem };
    expect(body.session.shareScopeType).toBe('SHARED');
    return body.session;
  };

  const createPrivatePointSession = async (
    owner: RegisteredUser,
    gameSessionId: string,
    mutationId: string,
    guestIds: readonly string[],
  ): Promise<BootstrapSessionItem> => {
    const participants: unknown[] = [{ participantType: 'USER', userId: owner.userId }];
    for (let i = 0; i < guestIds.length; i += 1) {
      participants.push({
        participantType: 'GUEST',
        guestPlayerId: guestIds[i]!,
      });
    }
    const res = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId,
        gameSessionId,
        gameDate: '2026-04-04',
        gameFormatType: 'FOUR_PLAYER',
        inputModeType: 'point',
        pointRateAmount: 100,
        chipRateAmount: 500,
        tableFeeSplitType: 'equal',
        memoText: '単独対局テスト',
        participants,
      },
      owner.accessToken,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { session: BootstrapSessionItem };
    expect(body.session.shareScopeType).toBe('PRIVATE');
    return body.session;
  };

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applyMigrationsDirectory();
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-04T12:00:00.000Z');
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
      JWT_SIGNING_SECRET: TEST_JWT_SECRET,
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

  it('ws-ticket と WebSocket 接続の認証・認可・PRIVATE 409・426・パス優先 404・改ざん/iss不一致/クロスユース拒否・未消費保護・GAME_SESSION_ROOM 未バインド 500 を制御する', async () => {
    const userA = await registerUser('a', '東家太郎');
    const userB = await registerUser('b', '南家花子');
    const outsider = await registerUser('out', '第三者');
    await makeFriends(userA, userB);
    await createGuest(userA.accessToken, 'g-b', 'ゲストB');
    await createGuest(userA.accessToken, 'g-c', 'ゲストC');
    await createGuest(userA.accessToken, 'g-d', 'ゲストD');

    await createSharedPointSession(userA, [userB], 'sess-ws-1', 'mut-create-1', [
      { guestPlayerId: 'g-c' },
      { guestPlayerId: 'g-d' },
    ]);
    await createSharedPointSession(userA, [userB], 'sess-ws-2', 'mut-create-2', [
      { guestPlayerId: 'g-c' },
      { guestPlayerId: 'g-d' },
    ]);
    await createPrivatePointSession(userA, 'sess-ws-private', 'mut-create-priv', [
      'g-b',
      'g-c',
      'g-d',
    ]);

    // 1. 不正パスはメソッドに関わらず 404（PathResourceId 先行検証）
    expect((await callApi('POST', '/api/v1/sessions/a/b/ws', undefined, userA.accessToken)).status).toBe(404);
    expect((await callApi('GET', '/api/v1/sessions/a/b/ws-ticket', undefined, userA.accessToken)).status).toBe(404);
    expect((await callApi('GET', '/api/v1/sessions/a/b/mutations', undefined, userA.accessToken)).status).toBe(404);

    // 2. 未認証は 401、HTTP メソッド不正は 405、非 Upgrade は 426
    expect((await callApi('POST', '/api/v1/sessions/sess-ws-1/ws-ticket')).status).toBe(401);
    expect((await callApi('GET', '/api/v1/sessions/sess-ws-1/ws-ticket')).status).toBe(405);
    expect((await callApi('POST', '/api/v1/sessions/sess-ws-1/ws')).status).toBe(405);

    const nonUpgradeRes = await callApi(
      'GET',
      '/api/v1/sessions/sess-ws-1/ws',
      undefined,
      userA.accessToken,
    );
    expect(nonUpgradeRes.status).toBe(426);
    expect(nonUpgradeRes.headers.get('Upgrade')).toBe('websocket');
    expect(((await nonUpgradeRes.json()) as { error: { code: string } }).error.code).toBe(
      'UPGRADE_REQUIRED',
    );
    expect((await connectWs('/api/v1/sessions/sess-ws-1/ws')).response.status).toBe(401);

    // 3. PRIVATE 対局への ws-ticket / ws 接続は 409 SESSION_NOT_SHARED
    const privTicketRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-ws-private/ws-ticket',
      undefined,
      userA.accessToken,
    );
    expect(privTicketRes.status).toBe(409);
    expect(((await privTicketRes.json()) as { error: { code: string } }).error.code).toBe(
      'SESSION_NOT_SHARED',
    );
    const privWsRes = await connectWs('/api/v1/sessions/sess-ws-private/ws', {
      bearerToken: userA.accessToken,
    });
    expect(privWsRes.response.status).toBe(409);
    expect(((await privWsRes.response.json()) as { error: { code: string } }).error.code).toBe(
      'SESSION_NOT_SHARED',
    );

    // 4. 不在 404・未参加 403
    expect(
      (await callApi('POST', '/api/v1/sessions/missing-sess/ws-ticket', undefined, userA.accessToken))
        .status,
    ).toBe(404);
    expect(
      (await callApi('POST', '/api/v1/sessions/sess-ws-1/ws-ticket', undefined, outsider.accessToken))
        .status,
    ).toBe(403);
    expect(
      (await connectWs('/api/v1/sessions/missing-sess/ws', { bearerToken: userA.accessToken }))
        .response.status,
    ).toBe(404);
    expect(
      (await connectWs('/api/v1/sessions/sess-ws-1/ws', { bearerToken: outsider.accessToken }))
        .response.status,
    ).toBe(403);

    // 5. Access Token との双方向クロスユース拒否・署名改ざん・iss 不一致
    const accessAsTicket = await connectWs('/api/v1/sessions/sess-ws-1/ws', {
      ticket: userA.accessToken,
    });
    expect(accessAsTicket.response.status).toBe(401);
    expect(((await accessAsTicket.response.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_WS_TICKET',
    );

    const ticketRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-ws-1/ws-ticket',
      undefined,
      userA.accessToken,
    );
    expect(ticketRes.status).toBe(200);
    const ticketBody = (await ticketRes.json()) as {
      ticket: string;
      gameSessionId: string;
      expiresAt: string;
      expiresInSeconds: number;
    };
    expect(ticketBody.gameSessionId).toBe('sess-ws-1');
    expect(ticketBody.expiresInSeconds).toBe(60);
    expect(ticketBody.expiresAt).toBe('2026-04-04T12:01:00.000Z');

    // WS チケットを Authorization: Bearer として流用しても 401 INVALID_ACCESS_TOKEN
    const ticketAsBearer = await callApi('GET', '/api/v1/sessions', undefined, ticketBody.ticket);
    expect(ticketAsBearer.status).toBe(401);
    expect(((await ticketAsBearer.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_ACCESS_TOKEN',
    );

    // 署名改ざんチケットは 401
    const tamperedTicket = `${ticketBody.ticket.slice(0, -4)}AAAA`;
    expect(
      (await connectWs('/api/v1/sessions/sess-ws-1/ws', { ticket: tamperedTicket })).response.status,
    ).toBe(401);

    // iss 不一致チケットは 401
    const wrongIssuerSigner = new JwtTokenSigner(TEST_JWT_SECRET, 'https://evil.example.com');
    const wrongIssuerTicket = (
      await wrongIssuerSigner.signWsTicket(userA.userId, 'sess-ws-1', clock.now())
    ).ticket;
    expect(
      (await connectWs('/api/v1/sessions/sess-ws-1/ws', { ticket: wrongIssuerTicket })).response
        .status,
    ).toBe(401);

    // 別対局への流用拒否
    const wrongSessionWs = await connectWs('/api/v1/sessions/sess-ws-2/ws', {
      ticket: ticketBody.ticket,
    });
    expect(wrongSessionWs.response.status).toBe(401);
    expect(((await wrongSessionWs.response.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_WS_TICKET',
    );

    // 6. チケット初回接続成功 → 再利用拒否（DO 再起動後も拒否）
    const firstConn = await connectWs('/api/v1/sessions/sess-ws-1/ws', {
      ticket: ticketBody.ticket,
    });
    expect(firstConn.response.status).toBe(101);
    expect(
      roomNamespace.queryRoomSql<{ ticket_jti: string }>(
        'sess-ws-1',
        'SELECT ticket_jti FROM consumed_ws_tickets',
      ),
    ).toHaveLength(1);

    expect(
      (await connectWs('/api/v1/sessions/sess-ws-1/ws', { ticket: ticketBody.ticket })).response
        .status,
    ).toBe(401);

    roomNamespace.evictRoomInstance('sess-ws-1');
    const replayAfterEvict = await connectWs('/api/v1/sessions/sess-ws-1/ws', {
      ticket: ticketBody.ticket,
    });
    expect(replayAfterEvict.response.status).toBe(401);
    expect(
      ((await replayAfterEvict.response.json()) as { error: { code: string } }).error.code,
    ).toBe('WS_TICKET_REUSED');

    // 7. 退会済みユーザーの有効チケットは 401 拒否かつチケット未消費（DO 内部検証失敗時も含め未消費）
    const userBTicketRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-ws-1/ws-ticket',
      undefined,
      userB.accessToken,
    );
    const userBTicket = ((await userBTicketRes.json()) as { ticket: string }).ticket;

    await gateway.execute(
      "UPDATE M_USER SET USER_STATUS = 'DELETED', DELETED_DATETIME = ? WHERE USER_ID = ?",
      [clock.now().toIsoString(), userB.userId],
    );
    const deletedUserTicketConn = await connectWs('/api/v1/sessions/sess-ws-1/ws', {
      ticket: userBTicket,
    });
    expect(deletedUserTicketConn.response.status).toBe(401);
    expect(
      ((await deletedUserTicketConn.response.json()) as { error: { code: string } }).error.code,
    ).toBe('ACCOUNT_DELETED');

    // DO 直接呼び出しで退会ユーザー検証失敗してもチケットが消費されていないことを確認
    const directGateway = new GameSessionRoomGateway(roomNamespace);
    await expect(
      directGateway.connectWebSocket('sess-ws-1', userB.userId, 'unconsumed-jti-1'),
    ).rejects.toMatchObject({ status: 401, code: 'ACCOUNT_DELETED' });
    expect(
      roomNamespace.queryRoomSql<{ ticket_jti: string }>(
        'sess-ws-1',
        'SELECT ticket_jti FROM consumed_ws_tickets WHERE ticket_jti = ?',
        'unconsumed-jti-1',
      ),
    ).toEqual([]);

    // 8. 60 秒経過後の期限切れチケット拒否
    const expiringTicketRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-ws-1/ws-ticket',
      undefined,
      userA.accessToken,
    );
    const expiringTicket = ((await expiringTicketRes.json()) as { ticket: string }).ticket;
    clock.advanceSeconds(60);
    const expiredConn = await connectWs('/api/v1/sessions/sess-ws-1/ws', {
      ticket: expiringTicket,
    });
    expect(expiredConn.response.status).toBe(401);
    expect(((await expiredConn.response.json()) as { error: { code: string } }).error.code).toBe(
      'WS_TICKET_EXPIRED',
    );

    // 9. GAME_SESSION_ROOM 未バインド時はフォールバックせず即 500 CONFIG_MISSING
    const envWithoutRoom: WorkerEnv = { ...env };
    delete (envWithoutRoom as Record<string, unknown>).GAME_SESSION_ROOM;
    const missingRoomRouter = new WorkerRouter(new WorkerConfig(envWithoutRoom), {
      emailSender,
      appleIdentityClient: appleClient,
      rateLimiter,
      idempotencyStore,
      clock,
    });
    const missingRoomRes = await callApi(
      'GET',
      '/api/v1/sessions',
      undefined,
      userA.accessToken,
      undefined,
      missingRoomRouter,
    );
    expect(missingRoomRes.status).toBe(500);
    expect(await missingRoomRes.json()).toMatchObject({
      error: {
        code: 'CONFIG_MISSING',
        details: { missingKey: 'GAME_SESSION_ROOM' },
      },
    });

    await firstConn.socket!.closeAndWait();
  });

  it('2端末同時接続・並列直列化・複合主キー SQLite 冪等・正本 conflict/error 契約・RESTORE_SESSION/除外後403・論理削除配信と破損 JSON 検知を検証する', async () => {
    const userA = await registerUser('a2', '東家太郎');
    const userB = await registerUser('b2', '南家花子');
    const userC = await registerUser('c2', '西家三郎');
    await makeFriends(userA, userB);
    await makeFriends(userA, userC);
    await createGuest(userA.accessToken, 'g-d', 'ゲストD');
    await createSharedPointSession(userA, [userB, userC], 'sess-sync-1', 'mut-create-sync', [
      { guestPlayerId: 'g-d' },
    ]);

    const wsA1 = (
      await connectWs('/api/v1/sessions/sess-sync-1/ws', { bearerToken: userA.accessToken })
    ).socket!;
    const wsB = (
      await connectWs('/api/v1/sessions/sess-sync-1/ws', { bearerToken: userB.accessToken })
    ).socket!;
    const wsA2 = (
      await connectWs('/api/v1/sessions/sess-sync-1/ws', { bearerToken: userA.accessToken })
    ).socket!;
    expect(wsA1.drainJsonMessages()).toEqual([
      expect.objectContaining({ type: 'snapshot', lockVersion: 1, onlineCount: 1 }),
      { type: 'presence', onlineCount: 2 },
      { type: 'presence', onlineCount: 2 },
    ]);
    wsB.drainJsonMessages();
    wsA2.drainJsonMessages();

    // 1. ping/pong および不正メッセージの details 含む統一 error 契約
    await wsA1.sendJson({ type: 'ping' });
    expect(wsA1.drainJsonMessages()).toEqual([
      { type: 'pong', timestamp: '2026-04-04T12:00:00.000Z' },
    ]);
    await wsA1.sendRawAndWait('{not-json');
    expect(wsA1.drainJsonMessages()).toEqual([
      expect.objectContaining({
        type: 'error',
        mutationId: null,
        status: 400,
        code: 'INVALID_JSON',
        details: null,
      }),
    ]);

    // 2. Promise.all による同時更新要求の直列化（同一 baseVersion=1 → 片方 ack、片方正本 conflict 契約）
    await Promise.all([
      wsA1.sendJson({
        type: 'mutate',
        mutationId: 'mut-race-a',
        baseVersion: 1,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 200, chipRateAmount: 500 },
      }),
      wsB.sendJson({
        type: 'mutate',
        mutationId: 'mut-race-b',
        baseVersion: 1,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 300, chipRateAmount: 500 },
      }),
    ]);
    const aRaceMsgs = wsA1.drainJsonMessages();
    const bRaceMsgs = wsB.drainJsonMessages();
    wsA2.drainJsonMessages();
    expect(aRaceMsgs).toEqual([
      expect.objectContaining({ type: 'ack', mutationId: 'mut-race-a', lockVersion: 2 }),
    ]);
    expect(bRaceMsgs).toEqual([
      expect.objectContaining({ type: 'session_updated', lockVersion: 2 }),
      expect.objectContaining({
        type: 'conflict',
        mutationId: 'mut-race-b',
        serverVersion: 2,
        latestSnapshot: expect.objectContaining({ lockVersion: 2 }),
        error: expect.objectContaining({
          code: 'VERSION_CONFLICT',
          details: expect.objectContaining({ currentVersion: 2 }),
        }),
      }),
    ]);

    // 3. 同一 mutationId 同時二重送信（Promise.all）→ D1 は 1 回のみ更新（lockVersion=3）、他端末配信は 1 回のみ
    const addHalfGameMsg = {
      type: 'mutate',
      mutationId: 'mut-dup-concurrent',
      baseVersion: 2,
      commandType: 'ADD_HALF_GAME',
      payload: {
        halfGameId: 'hg-ws-1',
        entries: [
          { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 300 },
          { slotNo: 2, tiePriorityOrder: 1, directPointTenth: 100 },
          { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -100 },
          { slotNo: 4, tiePriorityOrder: 3, directPointTenth: -300 },
        ],
      },
    };
    await Promise.all([wsA1.sendJson(addHalfGameMsg), wsA1.sendJson(addHalfGameMsg)]);
    const aDupMsgs = wsA1.drainJsonMessages();
    const bDupMsgs = wsB.drainJsonMessages();
    wsA2.drainJsonMessages();
    expect(aDupMsgs).toHaveLength(2);
    expect(aDupMsgs[0]).toMatchObject({ type: 'ack', mutationId: 'mut-dup-concurrent', lockVersion: 3 });
    expect(aDupMsgs[1]).toMatchObject({ type: 'ack', mutationId: 'mut-dup-concurrent', lockVersion: 3 });
    expect(bDupMsgs).toHaveLength(1);
    expect(bDupMsgs[0]).toMatchObject({ type: 'session_updated', lockVersion: 3 });

    // 4. DO 再起動後の同一 mutationId 再送 → SQLite 冪等で ack のみ返却、他端末配信なし
    roomNamespace.evictRoomInstance('sess-sync-1');
    await wsA1.sendJson(addHalfGameMsg);
    expect(wsA1.drainJsonMessages()).toEqual([
      expect.objectContaining({ type: 'ack', mutationId: 'mut-dup-concurrent', lockVersion: 3 }),
    ]);
    expect(wsB.drainJsonMessages()).toEqual([]);

    // 5. 複合主キー (user_id, mutation_id) により別ユーザー B の同 mutationId が A のキャッシュを漏洩・衝突させない
    await wsB.sendJson({
      type: 'mutate',
      mutationId: 'mut-dup-concurrent',
      baseVersion: 3,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 250, chipRateAmount: 500 },
    });
    expect(wsB.drainJsonMessages()).toEqual([
      expect.objectContaining({ type: 'ack', mutationId: 'mut-dup-concurrent', lockVersion: 4 }),
    ]);
    expect(wsA1.drainJsonMessages()).toEqual([
      expect.objectContaining({ type: 'session_updated', lockVersion: 4 }),
    ]);
    wsA2.drainJsonMessages();

    // 6. WS 経由 RESTORE_SESSION は 403 SESSION_RESTORE_FORBIDDEN
    await wsA1.sendJson({
      type: 'mutate',
      mutationId: 'mut-restore-ws',
      baseVersion: 4,
      commandType: 'RESTORE_SESSION',
    });
    expect(wsA1.drainJsonMessages()).toEqual([
      expect.objectContaining({
        type: 'error',
        mutationId: 'mut-restore-ws',
        status: 403,
        code: 'SESSION_RESTORE_FORBIDDEN',
      }),
    ]);

    // 7. 破損 JSON がローカル SQLite に存在する場合、黙殺せず 500 ROOM_STATE_CORRUPTED で即エラー
    roomNamespace.execRoomSql(
      'sess-sync-1',
      "INSERT INTO processed_mutations (user_id, mutation_id, response_json, processed_at) VALUES (?, ?, ?, ?)",
      userA.userId,
      'mut-corrupted',
      '{"broken":true}',
      clock.now().toIsoString(),
    );
    await wsA1.sendJson({
      type: 'mutate',
      mutationId: 'mut-corrupted',
      baseVersion: 4,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 100, chipRateAmount: 500 },
    });
    expect(wsA1.drainJsonMessages()).toEqual([
      expect.objectContaining({
        type: 'error',
        mutationId: 'mut-corrupted',
        status: 500,
        code: 'ROOM_STATE_CORRUPTED',
      }),
    ]);

    // 8. 参加者除外後の mutate は 403 SESSION_FORBIDDEN（5人対局から C を除外して4人へ）
    await createGuest(userA.accessToken, 'g-e', 'ゲストE');
    await createSharedPointSession(userA, [userB, userC], 'sess-remove-1', 'mut-create-rem', [
      { guestPlayerId: 'g-d' },
      { guestPlayerId: 'g-e' },
    ]);
    const wsC = (
      await connectWs('/api/v1/sessions/sess-remove-1/ws', { bearerToken: userC.accessToken })
    ).socket!;
    wsC.drainJsonMessages();
    const removeCRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-remove-1/mutations',
      {
        mutationId: 'mut-remove-c',
        baseVersion: 1,
        commandType: 'UPDATE_SETTINGS',
        payload: {
          gameDate: '2026-04-04',
          participants: [
            { participantType: 'USER', userId: userA.userId },
            { participantType: 'USER', userId: userB.userId },
            { participantType: 'GUEST', guestPlayerId: 'g-d' },
            { participantType: 'GUEST', guestPlayerId: 'g-e' },
          ],
        },
      },
      userA.accessToken,
    );
    expect(removeCRes.status).toBe(200);
    wsC.drainJsonMessages();
    await wsC.sendJson({
      type: 'mutate',
      mutationId: 'mut-c-after-remove',
      baseVersion: 2,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 500, chipRateAmount: 500 },
    });
    expect(wsC.drainJsonMessages()).toEqual([
      expect.objectContaining({
        type: 'error',
        mutationId: 'mut-c-after-remove',
        status: 403,
        code: 'SESSION_FORBIDDEN',
      }),
    ]);
    await wsC.closeAndWait();

    // 9. REST 経由の DELETE_SESSION → 全接続端末へ session_deleted 配信 ＋ 1000 クローズ ＋ broadcast-refresh(deleted:true)
    const restDeleteRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-sync-1/mutations',
      {
        mutationId: 'mut-rest-delete-1',
        baseVersion: 4,
        commandType: 'DELETE_SESSION',
      },
      userA.accessToken,
    );
    expect(restDeleteRes.status).toBe(200);
    expect(await restDeleteRes.json()).toMatchObject({
      mutationId: 'mut-rest-delete-1',
      deleted: true,
      lockVersion: 5,
    });
    expect(wsA1.drainJsonMessages()).toEqual([
      {
        type: 'session_deleted',
        gameSessionId: 'sess-sync-1',
        lockVersion: 5,
        deletedDatetime: '2026-04-04T12:00:00.000Z',
      },
    ]);
    expect(wsA2.drainJsonMessages()).toEqual([
      {
        type: 'session_deleted',
        gameSessionId: 'sess-sync-1',
        lockVersion: 5,
        deletedDatetime: '2026-04-04T12:00:00.000Z',
      },
    ]);
    expect(wsB.drainJsonMessages()).toEqual([
      {
        type: 'session_deleted',
        gameSessionId: 'sess-sync-1',
        lockVersion: 5,
        deletedDatetime: '2026-04-04T12:00:00.000Z',
      },
    ]);
    expect(wsA1.closeInfo()).toEqual({ code: 1000, reason: 'SESSION_DELETED' });
    expect(wsA2.closeInfo()).toEqual({ code: 1000, reason: 'SESSION_DELETED' });
    expect(wsB.closeInfo()).toEqual({ code: 1000, reason: 'SESSION_DELETED' });

    // 論理削除済み対局への broadcast-refresh で deleted: true 分岐を通ることを確認
    const refreshAfterDeleteRes = await roomNamespace
      .getByName('sess-sync-1')
      .fetch(
        new Request('https://game-session-room.internal/internal/broadcast-refresh', {
          method: 'POST',
          headers: { 'X-Internal-Game-Session-Id': 'sess-sync-1' },
          body: '{}',
        }),
      );
    expect(refreshAfterDeleteRes.status).toBe(200);
    expect(await refreshAfterDeleteRes.json()).toEqual({
      broadcasted: true,
      deleted: true,
      lockVersion: 5,
    });
  });

  it('アカウント削除（DELETE /api/v1/account）および WS 401 検知時に同一ユーザーの全タブを 4001 クローズし他参加者へ session_updated と presence を配信する', async () => {
    const userA = await registerUser('a3', '退会予定');
    const userB = await registerUser('b3', '残存ユーザー');
    await makeFriends(userA, userB);
    await createGuest(userA.accessToken, 'g-c', 'ゲストC');
    await createGuest(userA.accessToken, 'g-d', 'ゲストD');
    await createSharedPointSession(userA, [userB], 'sess-withdraw-1', 'mut-create-wd-1', [
      { guestPlayerId: 'g-c' },
      { guestPlayerId: 'g-d' },
    ]);

    // 1. ユーザーAが2タブ同時接続した状態で DELETE /api/v1/account を実行
    const wsA1 = (
      await connectWs('/api/v1/sessions/sess-withdraw-1/ws', { bearerToken: userA.accessToken })
    ).socket!;
    const wsA2 = (
      await connectWs('/api/v1/sessions/sess-withdraw-1/ws', { bearerToken: userA.accessToken })
    ).socket!;
    const wsB = (
      await connectWs('/api/v1/sessions/sess-withdraw-1/ws', { bearerToken: userB.accessToken })
    ).socket!;
    wsA1.drainJsonMessages();
    wsA2.drainJsonMessages();
    wsB.drainJsonMessages();

    const deleteAccRes = await callApi('DELETE', '/api/v1/account', undefined, userA.accessToken);
    expect(deleteAccRes.status).toBe(200);

    // 退会ユーザーAの全タブが 4001 クローズされ、B へ WITHDRAWN 化済み session_updated と onlineCount=1 が届く
    expect(wsA1.closeInfo()).toEqual({ code: 4001, reason: 'ACCOUNT_DELETED' });
    expect(wsA2.closeInfo()).toEqual({ code: 4001, reason: 'ACCOUNT_DELETED' });
    const bMsgs = wsB.drainJsonMessages();
    expect(bMsgs).toHaveLength(2);
    expect(bMsgs[0]).toMatchObject({ type: 'session_updated', lockVersion: 1 });
    const withdrawnSlot1 = (bMsgs[0]!.session as BootstrapSessionItem).participants.find(
      (p) => p.slotNo === 1,
    );
    expect(withdrawnSlot1?.participantType).toBe('WITHDRAWN');
    expect(withdrawnSlot1?.userId).toBeNull();
    expect(bMsgs[1]).toEqual({ type: 'presence', onlineCount: 1 });
    await wsB.closeAndWait();

    // 2. DB 上で退会状態になったユーザーが WS 経由 mutate した際も同一ユーザーの全タブが 4001 クローズされる
    const userC = await registerUser('c3', '別退会予定');
    await makeFriends(userB, userC);
    await createGuest(userB.accessToken, 'g-x', 'ゲストX');
    await createGuest(userB.accessToken, 'g-y', 'ゲストY');
    await createSharedPointSession(userB, [userC], 'sess-withdraw-2', 'mut-create-wd-2', [
      { guestPlayerId: 'g-x' },
      { guestPlayerId: 'g-y' },
    ]);

    const wsC1 = (
      await connectWs('/api/v1/sessions/sess-withdraw-2/ws', { bearerToken: userC.accessToken })
    ).socket!;
    const wsC2 = (
      await connectWs('/api/v1/sessions/sess-withdraw-2/ws', { bearerToken: userC.accessToken })
    ).socket!;
    const wsB2 = (
      await connectWs('/api/v1/sessions/sess-withdraw-2/ws', { bearerToken: userB.accessToken })
    ).socket!;
    wsC1.drainJsonMessages();
    wsC2.drainJsonMessages();
    wsB2.drainJsonMessages();

    await gateway.execute(
      "UPDATE M_USER SET USER_STATUS = 'DELETED', DELETED_DATETIME = ? WHERE USER_ID = ?",
      [clock.now().toIsoString(), userC.userId],
    );
    await wsC1.sendJson({
      type: 'mutate',
      mutationId: 'mut-c-401',
      baseVersion: 1,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 200, chipRateAmount: 500 },
    });

    expect(wsC1.drainJsonMessages()).toEqual([
      expect.objectContaining({
        type: 'error',
        mutationId: 'mut-c-401',
        status: 401,
        code: 'ACCOUNT_DELETED',
      }),
    ]);
    expect(wsC1.closeInfo()).toEqual({ code: 4001, reason: 'ACCOUNT_DELETED' });
    expect(wsC2.closeInfo()).toEqual({ code: 4001, reason: 'ACCOUNT_DELETED' });
    expect(wsB2.drainJsonMessages()).toEqual([{ type: 'presence', onlineCount: 1 }]);
    await wsB2.closeAndWait();
  });

  it('対局共有設定・再発行・共有 URL ゲスト枠参加確定（同時競合・SQLite 冪等・破損検知）および複数共有対局の一括引き継ぎ承認が DO 直列化＋即時配信で連動する', async () => {
    const userA = await registerUser('a4', '記録者A');
    const userB = await registerUser('b4', 'フレンドB');
    const userC = await registerUser('c4', 'フレンドC');
    const userD = await registerUser('d4', '参加確定D');
    const userE = await registerUser('e4', '競合参加E');
    await makeFriends(userA, userB);
    await makeFriends(userA, userC);
    await createGuest(userA.accessToken, 'g-c', 'ゲストC');
    await createGuest(userA.accessToken, 'g-d', 'ゲストD');

    await createSharedPointSession(userA, [userB], 'sess-ops-1', 'mut-ops-create-1', [
      { guestPlayerId: 'g-c' },
      { guestPlayerId: 'g-d' },
    ]);
    await createSharedPointSession(userA, [userB], 'sess-ops-2', 'mut-ops-create-2', [
      { guestPlayerId: 'g-c' },
      { guestPlayerId: 'g-d' },
    ]);

    const wsB1 = (
      await connectWs('/api/v1/sessions/sess-ops-1/ws', { bearerToken: userB.accessToken })
    ).socket!;
    const wsB2 = (
      await connectWs('/api/v1/sessions/sess-ops-2/ws', { bearerToken: userB.accessToken })
    ).socket!;
    wsB1.drainJsonMessages();
    wsB2.drainJsonMessages();

    // 1. 対局共有 ON（guestJoinEnabled = true） / トークン再発行（DO runSerialized 内実行＋即時配信）
    const putShareRes = await callApi(
      'PUT',
      '/api/v1/sessions/sess-ops-1/public-share',
      { publicEnabled: true, guestJoinEnabled: true },
      userA.accessToken,
    );
    expect(putShareRes.status).toBe(200);
    const putShareBody = (await putShareRes.json()) as {
      publicShare: { publicToken: string; guestJoinEnabled: boolean; lockVersion: number };
    };
    expect(putShareBody.publicShare.guestJoinEnabled).toBe(true);
    const shareMsgs1 = wsB1.drainJsonMessages();
    expect(shareMsgs1).toHaveLength(1);
    expect(shareMsgs1[0]!.type).toBe('session_updated');
    expect(shareMsgs1[0]!.lockVersion).toBe(1);
    expect((shareMsgs1[0]!.session as BootstrapSessionItem).publicShare?.publicToken).toBe(
      putShareBody.publicShare.publicToken,
    );
    expect((shareMsgs1[0]!.session as BootstrapSessionItem).publicShare?.guestJoinEnabled).toBe(
      true,
    );

    const rotateRes = await callApi(
      'POST',
      '/api/v1/sessions/sess-ops-1/public-share/rotate',
      { baseVersion: putShareBody.publicShare.lockVersion },
      userA.accessToken,
    );
    expect(rotateRes.status).toBe(200);
    const rotateBody = (await rotateRes.json()) as {
      publicShare: { publicToken: string; guestJoinEnabled: boolean };
    };
    expect(rotateBody.publicShare.guestJoinEnabled).toBe(true);
    const shareMsgs2 = wsB1.drainJsonMessages();
    expect(shareMsgs2).toHaveLength(1);
    expect(shareMsgs2[0]!.type).toBe('session_updated');
    expect(shareMsgs2[0]!.lockVersion).toBe(1);
    expect((shareMsgs2[0]!.session as BootstrapSessionItem).publicShare?.publicToken).toBe(
      rotateBody.publicShare.publicToken,
    );

    // 2. 共有 URL からの同一ゲスト枠（slot 4）同時参加確定競合（Promise.all）: DO 直列化で片方 200・片方 409 SLOT_NOT_GUEST、session_updated.lockVersion が +1（1→2）で配信
    const publicToken = rotateBody.publicShare.publicToken;
    const [concurrentClaimD, concurrentClaimE] = await Promise.all([
      callApi(
        'POST',
        `/api/v1/public-shares/${publicToken}/claim`,
        { slotNo: 4, mutationId: 'mut-claim-d-1' },
        userD.accessToken,
      ),
      callApi(
        'POST',
        `/api/v1/public-shares/${publicToken}/claim`,
        { slotNo: 4, mutationId: 'mut-claim-e-1' },
        userE.accessToken,
      ),
    ]);
    const statuses = [concurrentClaimD.status, concurrentClaimE.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winnerRes = concurrentClaimD.status === 200 ? concurrentClaimD : concurrentClaimE;
    const loserRes = concurrentClaimD.status === 200 ? concurrentClaimE : concurrentClaimD;
    const winnerUser = concurrentClaimD.status === 200 ? userD : userE;
    const winnerMutationId =
      concurrentClaimD.status === 200 ? 'mut-claim-d-1' : 'mut-claim-e-1';

    const loserBody = (await loserRes.json()) as { error: { code: string } };
    expect(loserBody.error.code).toBe('SLOT_NOT_GUEST');

    const claimBody = (await winnerRes.json()) as {
      mutationId: string;
      claimedSlotNo: number;
      session: BootstrapSessionItem;
      issuedUser: { userId: string; friendCode: string; displayName: string };
      friendStatus: string;
      unclaimedPastSessionCount: number;
    };
    expect(claimBody.mutationId).toBe(winnerMutationId);
    expect(claimBody.claimedSlotNo).toBe(4);
    expect(claimBody.session.lockVersion).toBe(2);
    expect(claimBody.issuedUser.userId).toBe(userA.userId);
    expect(claimBody.friendStatus).toBe('NONE');
    expect(claimBody.unclaimedPastSessionCount).toBe(1);

    const claimMsgs = wsB1.drainJsonMessages();
    expect(claimMsgs).toHaveLength(1);
    expect(claimMsgs[0]!.type).toBe('session_updated');
    expect(claimMsgs[0]!.lockVersion).toBe(2);
    expect(
      (claimMsgs[0]!.session as BootstrapSessionItem).participants.find((p) => p.slotNo === 4)
        ?.userId,
    ).toBe(winnerUser.userId);

    // DO 再起動後も同一 mutationId 再送は SQLite 冪等キャッシュから 200 を返し再配信しない
    roomNamespace.evictRoomInstance('sess-ops-1');
    const claimReplayRes = await callApi(
      'POST',
      `/api/v1/public-shares/${publicToken}/claim`,
      { slotNo: 4, mutationId: winnerMutationId },
      winnerUser.accessToken,
    );
    expect(claimReplayRes.status).toBe(200);
    expect(await claimReplayRes.json()).toEqual(claimBody);
    expect(wsB1.drainJsonMessages()).toEqual([]);

    // processed_public_share_claims のキャッシュ破損（不正 JSON および必須項目欠落）時は握り潰さず 500 ROOM_STATE_CORRUPTED を送出
    roomNamespace.execRoomSql(
      'sess-ops-1',
      `UPDATE processed_public_share_claims SET response_json = '{corrupted' WHERE user_id = ? AND public_token = ? AND mutation_id = ?`,
      winnerUser.userId,
      publicToken,
      winnerMutationId,
    );
    const corruptedJsonRes = await callApi(
      'POST',
      `/api/v1/public-shares/${publicToken}/claim`,
      { slotNo: 4, mutationId: winnerMutationId },
      winnerUser.accessToken,
    );
    expect(corruptedJsonRes.status).toBe(500);
    expect(((await corruptedJsonRes.json()) as { error: { code: string } }).error.code).toBe(
      'ROOM_STATE_CORRUPTED',
    );

    roomNamespace.execRoomSql(
      'sess-ops-1',
      `UPDATE processed_public_share_claims SET response_json = ? WHERE user_id = ? AND public_token = ? AND mutation_id = ?`,
      JSON.stringify({
        mutationId: winnerMutationId,
        claimedSlotNo: 4,
        claimedDatetime: '2026-04-04T12:00:00.000Z',
        session: claimBody.session,
        issuedUser: claimBody.issuedUser,
        friendStatus: 'UNKNOWN_STATUS',
        unclaimedPastSessionCount: 0,
      }),
      winnerUser.userId,
      publicToken,
      winnerMutationId,
    );
    const corruptedShapeRes = await callApi(
      'POST',
      `/api/v1/public-shares/${publicToken}/claim`,
      { slotNo: 4, mutationId: winnerMutationId },
      winnerUser.accessToken,
    );
    expect(corruptedShapeRes.status).toBe(500);
    expect(((await corruptedShapeRes.json()) as { error: { code: string } }).error.code).toBe(
      'ROOM_STATE_CORRUPTED',
    );

    // 3. 過去ゲスト一括引き継ぎ承認 → 影響する2つの共有対局双方へ session_updated 即時配信
    const createClaimRes = await callApi(
      'POST',
      '/api/v1/guest-claims',
      {
        guestPlayerId: 'g-c',
        targetUserId: userC.userId,
        mutationId: 'mut-gc-create-1',
      },
      userA.accessToken,
    );
    expect(createClaimRes.status).toBe(201);
    const claimId = (
      (await createClaimRes.json()) as { claim: { claimRequestId: string } }
    ).claim.claimRequestId;

    const approveClaimRes = await callApi(
      'POST',
      `/api/v1/guest-claims/${claimId}/approve`,
      { baseVersion: 1, mutationId: 'mut-gc-approve-1' },
      userC.accessToken,
    );
    expect(approveClaimRes.status).toBe(200);
    const ops1Update = wsB1.drainJsonMessages();
    const ops2Update = wsB2.drainJsonMessages();
    expect(ops1Update).toHaveLength(1);
    expect(ops2Update).toHaveLength(1);
    expect(
      (ops1Update[0]!.session as BootstrapSessionItem).participants.find((p) => p.slotNo === 3)
        ?.userId,
    ).toBe(userC.userId);
    expect(
      (ops2Update[0]!.session as BootstrapSessionItem).participants.find((p) => p.slotNo === 3)
        ?.userId,
    ).toBe(userC.userId);

    await wsB1.closeAndWait();
    await wsB2.closeAndWait();
  });

  it('3人麻雀セット（THREE_PLAYER）共有対局で WebSocket snapshot・3人半荘 mutate・ack・session_updated・競合 409 が正常動作する', async () => {
    const userA = await registerUser('sanma-ws-a', '三麻WS太郎');
    const userB = await registerUser('sanma-ws-b', '三麻WS花子');
    await makeFriends(userA, userB);
    await createGuest(userA.accessToken, 'g-ws-s1', '三麻ゲスト1');

    const ruleRes = await callApi(
      'POST',
      '/api/v1/rules',
      {
        scoringRuleId: 'rule-ws-sanma',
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
      },
      userA.accessToken,
    );
    expect(ruleRes.status).toBe(201);

    const createRes = await callApi(
      'POST',
      '/api/v1/sessions',
      {
        mutationId: 'mut-ws-sanma-create',
        gameSessionId: 'sess-ws-sanma',
        gameDate: '2026-04-06',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'raw',
        scoringRuleId: 'rule-ws-sanma',
        pointRateAmount: 100,
        chipRateAmount: 0,
        participants: [
          { participantType: 'USER', userId: userA.userId },
          { participantType: 'USER', userId: userB.userId },
          { participantType: 'GUEST', guestPlayerId: 'g-ws-s1' },
        ],
      },
      userA.accessToken,
    );
    expect(createRes.status).toBe(201);

    const wsA = (
      await connectWs('/api/v1/sessions/sess-ws-sanma/ws', { bearerToken: userA.accessToken })
    ).socket!;
    const wsB = (
      await connectWs('/api/v1/sessions/sess-ws-sanma/ws', { bearerToken: userB.accessToken })
    ).socket!;

    const initialA = wsA.drainJsonMessages();
    expect(initialA[0]).toMatchObject({
      type: 'snapshot',
      lockVersion: 1,
      session: {
        gameSessionId: 'sess-ws-sanma',
        gameFormatType: 'THREE_PLAYER',
        tableFeeSplitType: 'equal',
        appliedRule: { uma4thTenth: null },
      },
    });
    wsB.drainJsonMessages();

    // 3人半荘を WS mutate で登録 -> 送信元へ ack、相手へ session_updated が即時配信
    await wsA.sendJson({
      type: 'mutate',
      mutationId: 'mut-ws-sanma-hg1',
      baseVersion: 1,
      commandType: 'ADD_HALF_GAME',
      payload: {
        halfGameId: 'hg-ws-sanma-1',
        entries: [
          { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 55000 },
          { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000 },
          { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 15000 },
        ],
      },
    });
    const ackA = wsA.drainJsonMessages();
    expect(ackA).toHaveLength(1);
    expect(ackA[0]).toMatchObject({
      type: 'ack',
      mutationId: 'mut-ws-sanma-hg1',
      lockVersion: 2,
      session: {
        gameFormatType: 'THREE_PLAYER',
        halfGames: [{ halfGameId: 'hg-ws-sanma-1' }],
      },
    });
    const updateB = wsB.drainJsonMessages();
    expect(updateB).toHaveLength(1);
    expect(updateB[0]).toMatchObject({
      type: 'session_updated',
      lockVersion: 2,
      session: { gameFormatType: 'THREE_PLAYER' },
    });

    // 古い baseVersion=1 での競合 mutate -> conflict 返却
    await wsB.sendJson({
      type: 'mutate',
      mutationId: 'mut-ws-sanma-conflict',
      baseVersion: 1,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 200, chipRateAmount: 0 },
    });
    const conflictB = wsB.drainJsonMessages();
    expect(conflictB).toHaveLength(1);
    expect(conflictB[0]).toMatchObject({
      type: 'conflict',
      mutationId: 'mut-ws-sanma-conflict',
      serverVersion: 2,
      latestSnapshot: { gameFormatType: 'THREE_PLAYER' },
    });

    await wsA.closeAndWait();
    await wsB.closeAndWait();
  });
});
