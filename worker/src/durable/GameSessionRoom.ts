import type { Clock } from '../clock/Clock.js';
import { SystemClock } from '../clock/SystemClock.js';
import { WorkerConfig } from '../config/WorkerConfig.js';
import type { WorkerEnv } from '../config/WorkerEnv.js';
import { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { FriendRelationRepository } from '../repositories/FriendRelationRepository.js';
import { GameSessionRepository } from '../repositories/GameSessionRepository.js';
import { GuestPlayerRepository } from '../repositories/GuestPlayerRepository.js';
import { ScoringRuleRepository } from '../repositories/ScoringRuleRepository.js';
import { SessionInviteRepository } from '../repositories/SessionInviteRepository.js';
import { SessionPublicShareRepository } from '../repositories/SessionPublicShareRepository.js';
import { UserRepository } from '../repositories/UserRepository.js';
import { InMemoryIdempotencyStore } from '../security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from '../security/InMemoryRateLimiter.js';
import { SecretHasher } from '../security/SecretHasher.js';
import {
  GameSessionService,
  type SessionMutationOutcome,
} from '../services/GameSessionService.js';
import { SessionInviteService } from '../services/SessionInviteService.js';
import { SessionPublicShareService } from '../services/SessionPublicShareService.js';
import { ParticipantSlotNo } from '../values/ParticipantSlotNo.js';
import { SessionMutationCommand } from '../values/SessionMutationCommand.js';
import { CloudflareWebSocketUpgradeFactory } from './CloudflareWebSocketUpgradeFactory.js';
import {
  GameSessionRoomGateway,
  ROOM_INTERNAL_HEADERS,
  ROOM_INTERNAL_PATHS,
} from './GameSessionRoomGateway.js';
import { RoomPresenceRegistry } from './RoomPresenceRegistry.js';
import { RoomSqlIdempotencyStore } from './RoomSqlIdempotencyStore.js';
import type { WebSocketUpgradeFactory } from './WebSocketUpgradeFactory.js';

const WS_CLOSE_NORMAL = 1000;
const WS_CLOSE_UNAUTHORIZED = 4001;

/**
 * GameSessionRoom へテスト用時計・WebSocket 生成器を差し替えるための依存注入オプション。
 */
export interface GameSessionRoomDependencies {
  readonly clock?: Clock;
  readonly webSocketFactory?: WebSocketUpgradeFactory;
}

/**
 * 直列更新の実行結果（新規確定か冪等再送かを含む）。
 */
export interface SerializedRoomMutationResult {
  readonly outcome: SessionMutationOutcome;
  readonly replayed: boolean;
}

/**
 * 1共有対局＝1ルームで WebSocket 接続管理・全単一対局操作の直列化・ローカル SQLite 冪等・D1 永続化・ブロードキャスト配信を担う Durable Object クラス。
 */
export class GameSessionRoom implements DurableObject {
  private readonly ctx: DurableObjectState;
  private readonly env: WorkerEnv;
  private readonly clock: Clock;
  private readonly webSocketFactory: WebSocketUpgradeFactory;
  private readonly sqlStore: RoomSqlIdempotencyStore;
  private readonly presence: RoomPresenceRegistry;
  private serializationChain: Promise<void> = Promise.resolve();

  /**
   * Durable Object コンテキスト・環境バインディングを受け取りルームインスタンスを初期化する。
   *
   * @param ctx Durable Object 状態コンテキスト（SQLite ストレージおよび Hibernation API を含む）
   * @param env Workers 環境バインディング
   * @param dependencies テスト用の任意差し替え依存
   */
  constructor(
    ctx: DurableObjectState,
    env: WorkerEnv,
    dependencies: GameSessionRoomDependencies = {},
  ) {
    this.ctx = ctx;
    this.env = env;
    this.clock = dependencies.clock ?? new SystemClock();
    this.webSocketFactory =
      dependencies.webSocketFactory ?? new CloudflareWebSocketUpgradeFactory();
    this.sqlStore = new RoomSqlIdempotencyStore(this.ctx.storage.sql);
    this.sqlStore.ensureSchema();
    this.presence = new RoomPresenceRegistry(this.ctx);
  }

  /**
   * ルーム内の更新・接続・招待・閲覧共有・再配信・退会切断処理を単一チェーン上で厳格に直列実行する。
   *
   * @param task 直列実行する非同期処理
   * @returns タスク実行結果
   */
  runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const execution = this.serializationChain.then(task, task);
    this.serializationChain = execution.then(
      () => undefined,
      () => undefined,
    );
    return execution;
  }

  /**
   * 現在の環境バインディングから WorkerConfig を生成して返す。
   *
   * @returns WorkerConfig
   */
  createConfig(): WorkerConfig {
    return new WorkerConfig(this.env);
  }

  /**
   * 現在の環境バインディングから D1 データベースゲートウェイを生成する。
   *
   * @returns D1 データベースゲートウェイ
   */
  createDatabaseGateway(): D1DatabaseGateway {
    return new D1DatabaseGateway(this.createConfig().requireDb());
  }

  /**
   * D1 ゲートウェイから対局サービスを生成する。DO 内の冪等正本は RoomSqlIdempotencyStore が担う。
   *
   * @param gateway D1 データベースゲートウェイ
   * @returns 対局サービス
   */
  createGameSessionService(gateway: D1DatabaseGateway): GameSessionService {
    return new GameSessionService({
      gameSessionRepository: new GameSessionRepository(gateway),
      guestPlayerRepository: new GuestPlayerRepository(gateway),
      scoringRuleRepository: new ScoringRuleRepository(gateway),
      idempotencyStore: new InMemoryIdempotencyStore(),
      clock: this.clock,
    });
  }

  /**
   * DO runSerialized 内の D1 直接実行用に閲覧共有サービスを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   * @returns 閲覧共有サービス
   */
  createSessionPublicShareService(gateway: D1DatabaseGateway): SessionPublicShareService {
    const config = this.createConfig();
    return new SessionPublicShareService({
      config,
      gameSessionRepository: new GameSessionRepository(gateway),
      sessionPublicShareRepository: new SessionPublicShareRepository(gateway),
      rateLimiter: new InMemoryRateLimiter(),
      clock: this.clock,
      roomGateway: new GameSessionRoomGateway(config.requireGameSessionRoomNamespace()),
    });
  }

  /**
   * DO runSerialized 内の D1 直接実行用に対局招待サービスを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   * @returns 対局招待サービス
   */
  createSessionInviteService(gateway: D1DatabaseGateway): SessionInviteService {
    const config = this.createConfig();
    return new SessionInviteService({
      config,
      gameSessionRepository: new GameSessionRepository(gateway),
      sessionInviteRepository: new SessionInviteRepository(gateway),
      friendRelationRepository: new FriendRelationRepository(gateway),
      secretHasher: new SecretHasher(config.requireJwtSigningSecret()),
      rateLimiter: new InMemoryRateLimiter(),
      idempotencyStore: new InMemoryIdempotencyStore(),
      clock: this.clock,
      roomGateway: new GameSessionRoomGateway(config.requireGameSessionRoomNamespace()),
    });
  }

  /**
   * Worker 本体からの内部 HTTP リクエストを各ハンドラへ振り分ける。
   *
   * @param request 内部 HTTP リクエスト
   * @returns HTTP レスポンス（101 / 200 / 統一エラー JSON）
   */
  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.pathname === ROOM_INTERNAL_PATHS.WS && request.method === 'GET') {
        return await this.handleInternalWebSocketUpgrade(request);
      }
      if (url.pathname === ROOM_INTERNAL_PATHS.MUTATE && request.method === 'POST') {
        return await this.handleInternalMutate(request);
      }
      if (url.pathname === ROOM_INTERNAL_PATHS.PUBLIC_SHARE_UPSERT && request.method === 'POST') {
        return await this.handleInternalPublicShareUpsert(request);
      }
      if (url.pathname === ROOM_INTERNAL_PATHS.PUBLIC_SHARE_ROTATE && request.method === 'POST') {
        return await this.handleInternalPublicShareRotate(request);
      }
      if (url.pathname === ROOM_INTERNAL_PATHS.INVITE_ISSUE && request.method === 'POST') {
        return await this.handleInternalInviteIssue(request);
      }
      if (url.pathname === ROOM_INTERNAL_PATHS.INVITE_REVOKE && request.method === 'POST') {
        return await this.handleInternalInviteRevoke(request);
      }
      if (url.pathname === ROOM_INTERNAL_PATHS.INVITE_CLAIM && request.method === 'POST') {
        return await this.handleInternalInviteClaim(request);
      }
      if (url.pathname === ROOM_INTERNAL_PATHS.BROADCAST_REFRESH && request.method === 'POST') {
        return await this.handleInternalBroadcastRefresh(request);
      }
      if (url.pathname === ROOM_INTERNAL_PATHS.USER_WITHDRAWN && request.method === 'POST') {
        return await this.handleInternalUserWithdrawn(request);
      }
      throw new ApiError(404, 'NOT_FOUND', '指定されたルーム内部エンドポイントは見つかりません。');
    } catch (error) {
      if (error instanceof ApiError) {
        return error.toResponse();
      }
      return new ApiError(
        500,
        'INTERNAL_SERVER_ERROR',
        '共有対局ルーム内で内部エラーが発生しました。',
      ).toResponse();
    }
  }

  /**
   * 内部リクエストから必須ヘッダ値を取り出す。欠落・空文字時は 400 ApiError を送出する。
   *
   * @param request 内部 HTTP リクエスト
   * @param headerName ヘッダ名
   * @returns 非空ヘッダ値
   */
  requireInternalHeader(request: Request, headerName: string): string {
    const value = (request.headers.get(headerName) ?? '').trim();
    if (value.length === 0) {
      throw new ApiError(
        400,
        'INVALID_INTERNAL_REQUEST',
        `内部リクエストヘッダ ${headerName} が不足しています。`,
      );
    }
    return value;
  }

  /**
   * 指定対局の最新スナップショットを D1 から再読込し、接続中全クライアントへ最新状態を配信する。
   *
   * @param gateway D1 データベースゲートウェイ
   * @param gameSessionId 対象対局セッション ID
   * @returns 配信結果サマリ
   */
  async broadcastLatestSessionState(
    gateway: D1DatabaseGateway,
    gameSessionId: string,
    excludedUserId?: string,
  ): Promise<{ readonly broadcasted: boolean; readonly deleted: boolean; readonly lockVersion: number | null }> {
    const gameSessionRepository = new GameSessionRepository(gateway);
    const snapshot = await gameSessionRepository.findById(gameSessionId);
    if (snapshot === null) {
      return { broadcasted: false, deleted: false, lockVersion: null };
    }
    if (snapshot.isDeleted()) {
      this.presence.broadcastJson(
        {
          type: 'session_deleted',
          gameSessionId: snapshot.gameSessionId,
          lockVersion: snapshot.lockVersion,
          deletedDatetime: snapshot.deletedDatetime,
        },
        undefined,
        excludedUserId,
      );
      this.presence.closeAll(WS_CLOSE_NORMAL, 'SESSION_DELETED');
      return { broadcasted: true, deleted: true, lockVersion: snapshot.lockVersion };
    }
    this.presence.broadcastJson(
      {
        type: 'session_updated',
        lockVersion: snapshot.lockVersion,
        session: snapshot.toResponseItem(),
      },
      undefined,
      excludedUserId,
    );
    return { broadcasted: true, deleted: false, lockVersion: snapshot.lockVersion };
  }

  /**
   * WebSocket 接続要求を受諾し、全権限・状態検証の通過直後にワンタイムチケットを消費して接続確立・初期スナップショット送信・プレゼンス配信を行う。
   *
   * @param request 内部 WebSocket アップグレードリクエスト
   * @returns HTTP 101 Switching Protocols レスポンス
   */
  async handleInternalWebSocketUpgrade(request: Request): Promise<Response> {
    const upgradeHeader = request.headers.get('Upgrade');
    if (upgradeHeader === null || upgradeHeader.toLowerCase() !== 'websocket') {
      throw new ApiError(
        426,
        'UPGRADE_REQUIRED',
        'WebSocket 接続には Upgrade: websocket ヘッダが必要です。',
      );
    }
    const gameSessionId = this.requireInternalHeader(
      request,
      ROOM_INTERNAL_HEADERS.GAME_SESSION_ID,
    );
    const userId = this.requireInternalHeader(request, ROOM_INTERNAL_HEADERS.USER_ID);
    const rawTicketJti = request.headers.get(ROOM_INTERNAL_HEADERS.WS_TICKET_JTI);
    const ticketJti =
      rawTicketJti !== null && rawTicketJti.trim().length > 0 ? rawTicketJti.trim() : null;

    return this.runSerialized(async () => {
      const now = this.clock.now();
      const gateway = this.createDatabaseGateway();
      const userRepository = new UserRepository(gateway);
      const user = await userRepository.findById(userId);
      if (user === null || user.userStatus !== 'ACTIVE') {
        throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
      }

      const gameSessionRepository = new GameSessionRepository(gateway);
      const snapshot = await gameSessionRepository.findById(gameSessionId);
      if (snapshot === null) {
        throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
      }
      if (!snapshot.isAuthorizedUser(user.userId)) {
        throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局へ接続する権限がありません。');
      }
      if (snapshot.isDeleted()) {
        throw new ApiError(410, 'SESSION_DELETED', 'この対局は既に削除されています。');
      }
      if (snapshot.shareScopeType !== 'SHARED') {
        throw new ApiError(
          409,
          'SESSION_NOT_SHARED',
          'リアルタイム同期は共有対局でのみ利用できます。',
        );
      }

      // 全認証・参加権限・状態・共有範囲検証を通過した直後（presence.accept 直前）でワンタイムチケットを消費する
      if (ticketJti !== null) {
        const consumed = this.sqlStore.consumeWsTicket(ticketJti, now);
        if (!consumed) {
          throw new ApiError(
            401,
            'WS_TICKET_REUSED',
            'この WebSocket 接続チケットは既に使用されています。',
          );
        }
      }

      const pair = this.webSocketFactory.createPair();
      this.presence.accept(pair.server, {
        userId: user.userId,
        gameSessionId,
        connectedAt: now.toIsoString(),
      });

      const onlineCount = this.presence.countOnlineUsers();
      this.presence.sendJson(pair.server, {
        type: 'snapshot',
        lockVersion: snapshot.lockVersion,
        onlineCount,
        session: snapshot.toResponseItem(),
      });
      this.presence.broadcastJson(
        {
          type: 'presence',
          onlineCount,
        },
        pair.server,
      );

      return this.webSocketFactory.createUpgradeResponse(pair.client);
    });
  }

  /**
   * REST API（POST /api/v1/sessions/:id/mutations）からの更新要求を直列実行し JSON レスポンスを返す。
   *
   * @param request 内部更新リクエスト
   * @returns 確定結果の HTTP 200 レスポンス
   */
  async handleInternalMutate(request: Request): Promise<Response> {
    const gameSessionId = this.requireInternalHeader(
      request,
      ROOM_INTERNAL_HEADERS.GAME_SESSION_ID,
    );
    const userId = this.requireInternalHeader(request, ROOM_INTERNAL_HEADERS.USER_ID);

    let parsedJson: unknown;
    try {
      parsedJson = await request.json();
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
    }

    const { outcome } = await this.executeSerializedMutation(
      gameSessionId,
      userId,
      parsedJson,
      null,
    );
    return new Response(JSON.stringify(outcome), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
    });
  }

  /**
   * 共有対局の閲覧共有作成・更新（PUT /api/v1/sessions/:id/public-share）を runSerialized 内で原子実行・即時配信する。
   *
   * @param request 内部閲覧共有更新リクエスト
   * @returns HTTP 200 レスポンス
   */
  async handleInternalPublicShareUpsert(request: Request): Promise<Response> {
    const gameSessionId = this.requireInternalHeader(
      request,
      ROOM_INTERNAL_HEADERS.GAME_SESSION_ID,
    );
    const userId = this.requireInternalHeader(request, ROOM_INTERNAL_HEADERS.USER_ID);
    let parsedJson: unknown;
    try {
      parsedJson = await request.json();
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
    }

    const outcome = await this.runSerialized(async () => {
      const gateway = this.createDatabaseGateway();
      const user = await new UserRepository(gateway).findById(userId);
      if (user === null || user.userStatus !== 'ACTIVE') {
        throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
      }
      const service = this.createSessionPublicShareService(gateway);
      const result = await service.executeUpsertPublicShareDirect(
        user,
        gameSessionId,
        new JsonRequestBody(parsedJson),
      );
      await this.broadcastLatestSessionState(gateway, gameSessionId);
      return result;
    });

    return new Response(JSON.stringify(outcome), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  /**
   * 共有対局の閲覧共有トークン再発行（POST /api/v1/sessions/:id/public-share/rotate）を runSerialized 内で原子実行・即時配信する。
   *
   * @param request 内部トークン再発行リクエスト
   * @returns HTTP 200 レスポンス
   */
  async handleInternalPublicShareRotate(request: Request): Promise<Response> {
    const gameSessionId = this.requireInternalHeader(
      request,
      ROOM_INTERNAL_HEADERS.GAME_SESSION_ID,
    );
    const userId = this.requireInternalHeader(request, ROOM_INTERNAL_HEADERS.USER_ID);
    let parsedJson: unknown;
    try {
      parsedJson = await request.json();
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
    }

    const outcome = await this.runSerialized(async () => {
      const gateway = this.createDatabaseGateway();
      const user = await new UserRepository(gateway).findById(userId);
      if (user === null || user.userStatus !== 'ACTIVE') {
        throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
      }
      const service = this.createSessionPublicShareService(gateway);
      const result = await service.executeRotatePublicShareDirect(
        user,
        gameSessionId,
        new JsonRequestBody(parsedJson),
      );
      await this.broadcastLatestSessionState(gateway, gameSessionId);
      return result;
    });

    return new Response(JSON.stringify(outcome), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  /**
   * 共有対局のゲスト枠招待発行（POST /api/v1/sessions/:id/invites）を runSerialized 内で原子実行・即時配信する。
   *
   * @param request 内部招待発行リクエスト
   * @returns HTTP 200 レスポンス
   */
  async handleInternalInviteIssue(request: Request): Promise<Response> {
    const gameSessionId = this.requireInternalHeader(
      request,
      ROOM_INTERNAL_HEADERS.GAME_SESSION_ID,
    );
    const userId = this.requireInternalHeader(request, ROOM_INTERNAL_HEADERS.USER_ID);
    let parsedJson: unknown;
    try {
      parsedJson = await request.json();
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
    }
    const body = new JsonRequestBody(parsedJson);
    const slotNo = new ParticipantSlotNo(body.requireInteger('slotNo'));

    const outcome = await this.runSerialized(async () => {
      const gateway = this.createDatabaseGateway();
      const user = await new UserRepository(gateway).findById(userId);
      if (user === null || user.userStatus !== 'ACTIVE') {
        throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
      }
      const service = this.createSessionInviteService(gateway);
      const result = await service.executeIssueInviteDirect(user, gameSessionId, slotNo);
      await this.broadcastLatestSessionState(gateway, gameSessionId);
      return result;
    });

    return new Response(JSON.stringify(outcome), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  /**
   * 共有対局のゲスト枠招待取消（DELETE /api/v1/sessions/:id/invites/:slotNo）を runSerialized 内で原子実行・即時配信する。
   *
   * @param request 内部招待取消リクエスト
   * @returns HTTP 200 レスポンス
   */
  async handleInternalInviteRevoke(request: Request): Promise<Response> {
    const gameSessionId = this.requireInternalHeader(
      request,
      ROOM_INTERNAL_HEADERS.GAME_SESSION_ID,
    );
    const userId = this.requireInternalHeader(request, ROOM_INTERNAL_HEADERS.USER_ID);
    let parsedJson: unknown;
    try {
      parsedJson = await request.json();
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
    }
    const body = new JsonRequestBody(parsedJson);
    const slotNo = new ParticipantSlotNo(body.requireInteger('slotNo'));
    const baseVersion = body.optionalInteger('baseVersion', 1);

    const outcome = await this.runSerialized(async () => {
      const gateway = this.createDatabaseGateway();
      const user = await new UserRepository(gateway).findById(userId);
      if (user === null || user.userStatus !== 'ACTIVE') {
        throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
      }
      const service = this.createSessionInviteService(gateway);
      const result = await service.executeRevokeInviteDirect(
        user,
        gameSessionId,
        slotNo,
        baseVersion,
      );
      await this.broadcastLatestSessionState(gateway, gameSessionId);
      return result;
    });

    return new Response(JSON.stringify(outcome), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  /**
   * 対局招待受取確定（POST /api/v1/invites/:inviteToken/claim）を runSerialized 内で SQLite 冪等付き原子実行・即時配信する。
   *
   * @param request 内部招待受取リクエスト
   * @returns HTTP 200 レスポンス
   */
  async handleInternalInviteClaim(request: Request): Promise<Response> {
    const userId = this.requireInternalHeader(request, ROOM_INTERNAL_HEADERS.USER_ID);
    let parsedJson: unknown;
    try {
      parsedJson = await request.json();
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
    }
    const wrapper = new JsonRequestBody(parsedJson);
    const inviteToken = wrapper.requireString('inviteToken');
    const claimBody = wrapper.requireObject('body');
    const mutationId = claimBody.requireString('mutationId');

    const outcome = await this.runSerialized(async () => {
      const gateway = this.createDatabaseGateway();
      const user = await new UserRepository(gateway).findById(userId);
      if (user === null || user.userStatus !== 'ACTIVE') {
        throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
      }
      const config = this.createConfig();
      const secretHasher = new SecretHasher(config.requireJwtSigningSecret());
      const inviteTokenHash = await secretHasher.hashToken(inviteToken);

      const cached = this.sqlStore.findProcessedInviteClaim(
        user.userId,
        inviteTokenHash,
        mutationId,
      );
      if (cached !== null) {
        return cached;
      }

      const service = this.createSessionInviteService(gateway);
      const result = await service.executeClaimInviteDirect(user, inviteToken, claimBody, true);
      this.sqlStore.saveProcessedInviteClaim(
        user.userId,
        inviteTokenHash,
        mutationId,
        result,
        this.clock.now(),
      );
      this.presence.broadcastJson({
        type: 'session_updated',
        lockVersion: result.session.lockVersion,
        session: result.session,
      });
      return result;
    });

    return new Response(JSON.stringify(outcome), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  /**
   * 複数対局横断更新（過去ゲスト一括引き継ぎ承認）の確定後に D1 最新状態を読み込み全接続クライアントへ即時配信する。
   *
   * @param request 内部再配信通知リクエスト
   * @returns HTTP 200 レスポンス
   */
  async handleInternalBroadcastRefresh(request: Request): Promise<Response> {
    const gameSessionId = this.requireInternalHeader(
      request,
      ROOM_INTERNAL_HEADERS.GAME_SESSION_ID,
    );

    const summary = await this.runSerialized(async () => {
      const gateway = this.createDatabaseGateway();
      return this.broadcastLatestSessionState(gateway, gameSessionId);
    });

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  /**
   * アカウント削除確定後に退会ユーザーの全接続ソケットを 4001 クローズし、残存クライアントへ最新の匿名化スナップショットおよびプレゼンス人数を配信する。
   *
   * @param request 内部退会通知リクエスト
   * @returns HTTP 200 レスポンス
   */
  async handleInternalUserWithdrawn(request: Request): Promise<Response> {
    const gameSessionId = this.requireInternalHeader(
      request,
      ROOM_INTERNAL_HEADERS.GAME_SESSION_ID,
    );
    const withdrawnUserId = this.requireInternalHeader(request, ROOM_INTERNAL_HEADERS.USER_ID);

    const summary = await this.runSerialized(async () => {
      const closedCount = this.presence.closeUserSockets(
        withdrawnUserId,
        WS_CLOSE_UNAUTHORIZED,
        'ACCOUNT_DELETED',
      );
      const gateway = this.createDatabaseGateway();
      const broadcastResult = await this.broadcastLatestSessionState(
        gateway,
        gameSessionId,
        withdrawnUserId,
      );
      if (closedCount > 0 && !broadcastResult.deleted) {
        const onlineCount = this.presence.countOnlineUsers(undefined, withdrawnUserId);
        this.presence.broadcastJson(
          {
            type: 'presence',
            onlineCount,
          },
          undefined,
          withdrawnUserId,
        );
      }
      return {
        closedCount,
        ...broadcastResult,
      };
    });

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  /**
   * 対局更新を直列実行し、複合主キー (user_id, mutation_id) ローカル SQLite 冪等検査・D1 永続化・SQLite 記録・WebSocket 配信を一貫して処理する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param userId 操作実行ユーザー ID
   * @param rawBody 未加工の更新コマンド JSON
   * @param sourceSocket WebSocket 経由時の送信元ソケット（REST 経由時は null）
   * @returns 確定結果および冪等再送フラグ
   */
  async executeSerializedMutation(
    gameSessionId: string,
    userId: string,
    rawBody: unknown,
    sourceSocket: WebSocket | null,
  ): Promise<SerializedRoomMutationResult> {
    return this.runSerialized(async () => {
      const gateway = this.createDatabaseGateway();
      const userRepository = new UserRepository(gateway);
      const user = await userRepository.findById(userId);
      if (user === null || user.userStatus !== 'ACTIVE') {
        throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
      }

      const body = new JsonRequestBody(rawBody);
      const command = new SessionMutationCommand(body);

      const gameSessionRepository = new GameSessionRepository(gateway);
      const current = await gameSessionRepository.findById(gameSessionId);
      if (current === null) {
        throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
      }
      if (!current.isAuthorizedUser(user.userId)) {
        throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局を編集する権限がありません。');
      }

      const processed = this.sqlStore.findProcessedMutation(user.userId, command.mutationId);
      if (processed !== null) {
        if (sourceSocket !== null) {
          this.sendAckMessage(sourceSocket, processed.outcome);
        }
        return {
          outcome: processed.outcome,
          replayed: true,
        };
      }

      const service = this.createGameSessionService(gateway);
      const outcome = await service.mutateSession(user, gameSessionId, body, {
        preloadedSnapshot: current,
        parsedCommand: command,
        skipIdempotencyStore: true,
      });
      this.sqlStore.saveProcessedMutation(
        user.userId,
        command.mutationId,
        outcome,
        this.clock.now(),
      );

      if (outcome.commandType === 'DELETE_SESSION') {
        if (sourceSocket !== null) {
          this.sendAckMessage(sourceSocket, outcome);
        }
        this.presence.broadcastJson({
          type: 'session_deleted',
          gameSessionId: outcome.gameSessionId,
          lockVersion: outcome.lockVersion,
          deletedDatetime: outcome.deletedDatetime,
        });
        this.presence.closeAll(WS_CLOSE_NORMAL, 'SESSION_DELETED');
      } else {
        if (sourceSocket !== null) {
          this.sendAckMessage(sourceSocket, outcome);
          this.presence.broadcastJson(
            {
              type: 'session_updated',
              lockVersion: outcome.lockVersion,
              session: outcome.session,
            },
            sourceSocket,
          );
        } else {
          this.presence.broadcastJson({
            type: 'session_updated',
            lockVersion: outcome.lockVersion,
            session: outcome.session,
          });
        }
      }

      return {
        outcome,
        replayed: false,
      };
    });
  }

  /**
   * 確定した更新結果を送信元 WebSocket へ ack メッセージとして送信する。
   *
   * @param socket 送信先 WebSocket
   * @param outcome 確定した更新結果
   */
  sendAckMessage(socket: WebSocket, outcome: SessionMutationOutcome): void {
    if (outcome.commandType === 'DELETE_SESSION') {
      this.presence.sendJson(socket, {
        type: 'ack',
        mutationId: outcome.mutationId,
        deleted: true,
        gameSessionId: outcome.gameSessionId,
        lockVersion: outcome.lockVersion,
        deletedDatetime: outcome.deletedDatetime,
      });
      return;
    }
    this.presence.sendJson(socket, {
      type: 'ack',
      mutationId: outcome.mutationId,
      lockVersion: outcome.lockVersion,
      session: outcome.session,
    });
  }

  /**
   * WebSocket クライアントからのメッセージ（ping・mutate）を処理する Hibernation API ハンドラ。
   *
   * @param ws 送信元 WebSocket
   * @param message 受信ペイロード
   */
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') {
      this.presence.sendJson(ws, {
        type: 'error',
        mutationId: null,
        status: 400,
        code: 'INVALID_MESSAGE',
        message: 'テキスト形式の JSON メッセージを送信してください。',
        details: null,
      });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(message);
    } catch {
      this.presence.sendJson(ws, {
        type: 'error',
        mutationId: null,
        status: 400,
        code: 'INVALID_JSON',
        message: 'メッセージの JSON 構文が不正です。',
        details: null,
      });
      return;
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      this.presence.sendJson(ws, {
        type: 'error',
        mutationId: null,
        status: 400,
        code: 'INVALID_MESSAGE',
        message: 'メッセージは JSON オブジェクトで送信してください。',
        details: null,
      });
      return;
    }

    const record = parsed as Record<string, unknown>;
    const messageType = record.type;
    if (messageType === 'ping') {
      this.presence.sendJson(ws, {
        type: 'pong',
        timestamp: this.clock.now().toIsoString(),
      });
      return;
    }

    if (messageType !== 'mutate') {
      this.presence.sendJson(ws, {
        type: 'error',
        mutationId: null,
        status: 400,
        code: 'INVALID_MESSAGE_TYPE',
        message: '未対応の WebSocket メッセージ種別です。',
        details: null,
      });
      return;
    }

    const rawMutationId =
      typeof record.mutationId === 'string' && record.mutationId.trim().length > 0
        ? record.mutationId.trim()
        : null;

    let resolvedUserId: string | null = null;
    try {
      const attachment = this.presence.readAttachment(ws);
      resolvedUserId = attachment.userId;
      await this.executeSerializedMutation(
        attachment.gameSessionId,
        attachment.userId,
        record,
        ws,
      );
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 409 && error.code === 'VERSION_CONFLICT') {
          const details =
            typeof error.details === 'object' && error.details !== null
              ? (error.details as Record<string, unknown>)
              : {};
          this.presence.sendJson(ws, {
            type: 'conflict',
            mutationId: rawMutationId,
            serverVersion: details.currentVersion,
            latestSnapshot: details.session,
            error: {
              code: error.code,
              message: error.message,
              details: error.details ?? null,
            },
          });
          return;
        }
        this.presence.sendJson(ws, {
          type: 'error',
          mutationId: rawMutationId,
          status: error.status,
          code: error.code,
          message: error.message,
          details: error.details ?? null,
        });
        if (error.status === 401) {
          if (resolvedUserId !== null) {
            this.presence.closeUserSockets(resolvedUserId, WS_CLOSE_UNAUTHORIZED, error.code);
          } else {
            ws.close(WS_CLOSE_UNAUTHORIZED, error.code);
          }
          const remainingOnline = this.presence.countOnlineUsers(ws, resolvedUserId ?? undefined);
          this.presence.broadcastJson(
            {
              type: 'presence',
              onlineCount: remainingOnline,
            },
            ws,
            resolvedUserId ?? undefined,
          );
        }
        return;
      }

      this.presence.sendJson(ws, {
        type: 'error',
        mutationId: rawMutationId,
        status: 500,
        code: 'INTERNAL_SERVER_ERROR',
        message: 'サーバー内部エラーが発生しました。',
        details: null,
      });
    }
  }

  /**
   * WebSocket 切断時に残存クライアントへ最新のオンライン参加人数を配信する Hibernation API ハンドラ。
   *
   * @param ws 切断された WebSocket
   * @param _code クローズコード
   * @param _reason クローズ理由
   * @param _wasClean 正常切断フラグ
   */
  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    const onlineCount = this.presence.countOnlineUsers(ws);
    this.presence.broadcastJson(
      {
        type: 'presence',
        onlineCount,
      },
      ws,
    );
  }

  /**
   * WebSocket エラー発生時に異常ソケットを切断し残存クライアントへ最新のオンライン参加人数を配信する Hibernation API ハンドラ。
   *
   * @param ws エラーが発生した WebSocket
   * @param _error 発生エラー
   */
  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    try {
      ws.close(1011, 'WEBSOCKET_ERROR');
    } catch {
      // 既にクローズ済みのソケットに対する close 例外は無視する
    }
    const onlineCount = this.presence.countOnlineUsers(ws);
    this.presence.broadcastJson(
      {
        type: 'presence',
        onlineCount,
      },
      ws,
    );
  }
}
