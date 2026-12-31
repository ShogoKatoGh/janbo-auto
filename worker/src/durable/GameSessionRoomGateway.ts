import { ApiError, type ApiErrorStatus } from '../errors/ApiError.js';
import type { SessionMutationOutcome } from '../services/GameSessionService.js';
import type {
  ClaimSessionInviteOutcome,
  IssueSessionInviteOutcome,
  RevokeSessionInviteOutcome,
} from '../services/SessionInviteService.js';
import type { PublicShareMutationOutcome } from '../services/SessionPublicShareService.js';
import { RoomMutationOutcomePacket } from './RoomMutationOutcomePacket.js';

const ROOM_INTERNAL_ORIGIN = 'https://game-session-room.internal';

/**
 * DO 内部通信で共有するエンドポイントパス定義。
 */
export const ROOM_INTERNAL_PATHS = {
  WS: '/internal/ws',
  MUTATE: '/internal/mutate',
  PUBLIC_SHARE_UPSERT: '/internal/public-share',
  PUBLIC_SHARE_ROTATE: '/internal/public-share/rotate',
  INVITE_ISSUE: '/internal/invites/issue',
  INVITE_REVOKE: '/internal/invites/revoke',
  INVITE_CLAIM: '/internal/invites/claim',
  BROADCAST_REFRESH: '/internal/broadcast-refresh',
  USER_WITHDRAWN: '/internal/user-withdrawn',
} as const;

/**
 * DO 内部通信で共有する HTTP ヘッダ名定義。
 */
export const ROOM_INTERNAL_HEADERS = {
  GAME_SESSION_ID: 'X-Internal-Game-Session-Id',
  USER_ID: 'X-Internal-User-Id',
  WS_TICKET_JTI: 'X-Internal-Ws-Ticket-Jti',
} as const;

const KNOWN_ERROR_STATUSES = new Set<number>([
  400, 401, 403, 404, 405, 409, 410, 426, 429, 500, 503,
]);

/**
 * GameSessionRoom Durable Object 名前空間への接続・直列更新転送・再配信通知・退会切断通知を1箇所に集約する外部接続先ゲートウェイクラス。
 */
export class GameSessionRoomGateway {
  private readonly namespace: DurableObjectNamespace;

  /**
   * DurableObjectNamespace バインディングを保持するゲートウェイを生成する。
   *
   * @param namespace GameSessionRoom 用 DurableObjectNamespace
   */
  constructor(namespace: DurableObjectNamespace) {
    this.namespace = namespace;
  }

  /**
   * 指定対局セッション ID に対応する Durable Object スタブを取得する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @returns Durable Object スタブ
   */
  stubForSession(gameSessionId: string): DurableObjectStub {
    const id = this.namespace.idFromName(gameSessionId);
    return this.namespace.get(id);
  }

  /**
   * 認証済みの WebSocket 接続要求を対象対局の GameSessionRoom へ内部転送し、101 応答を返す。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param userId 認証済みユーザー ID
   * @param ticketJti ワンタイムチケット利用時の jti（Bearer 認証時は null）
   * @returns HTTP 101 Switching Protocols レスポンス
   */
  async connectWebSocket(
    gameSessionId: string,
    userId: string,
    ticketJti: string | null,
  ): Promise<Response> {
    const headers = new Headers({
      Upgrade: 'websocket',
      [ROOM_INTERNAL_HEADERS.GAME_SESSION_ID]: gameSessionId,
      [ROOM_INTERNAL_HEADERS.USER_ID]: userId,
    });
    if (ticketJti !== null) {
      headers.set(ROOM_INTERNAL_HEADERS.WS_TICKET_JTI, ticketJti);
    }
    const stub = this.stubForSession(gameSessionId);
    const response = await stub.fetch(
      new Request(`${ROOM_INTERNAL_ORIGIN}${ROOM_INTERNAL_PATHS.WS}`, {
        method: 'GET',
        headers,
      }),
    );
    if (response.status === 101) {
      return response;
    }
    throw await this.parseErrorResponse(response);
  }

  /**
   * 内部 JSON POST を実行し、非 2xx 時は統一 ApiError を復元して送出する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param path 内部エンドポイントパス
   * @param userId 操作ユーザー ID（不要時は null）
   * @param body JSON 送信ボディ
   * @returns 解析済み JSON 値
   */
  async postInternalJson(
    gameSessionId: string,
    path: string,
    userId: string | null,
    body: unknown,
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      [ROOM_INTERNAL_HEADERS.GAME_SESSION_ID]: gameSessionId,
    };
    if (userId !== null) {
      headers[ROOM_INTERNAL_HEADERS.USER_ID] = userId;
    }
    const stub = this.stubForSession(gameSessionId);
    const response = await stub.fetch(
      new Request(`${ROOM_INTERNAL_ORIGIN}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    );
    if (!response.ok) {
      throw await this.parseErrorResponse(response);
    }
    try {
      return await response.json();
    } catch {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームからの JSON 応答解析に失敗しました。',
      );
    }
  }

  /**
   * 共有対局への REST 更新コマンドを GameSessionRoom の /internal/mutate へ転送し、直列実行・SQLite 冪等・WS 配信を行う。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param userId 認証済みユーザー ID
   * @param rawMutationBody 受信した未加工リクエスト JSON
   * @returns 検証済みの更新確定結果
   */
  async mutateSession(
    gameSessionId: string,
    userId: string,
    rawMutationBody: unknown,
  ): Promise<SessionMutationOutcome> {
    const parsed = await this.postInternalJson(
      gameSessionId,
      ROOM_INTERNAL_PATHS.MUTATE,
      userId,
      rawMutationBody,
    );
    return new RoomMutationOutcomePacket(parsed).toOutcome();
  }

  /**
   * 共有対局の閲覧共有設定作成・更新を DO の runSerialized 内で原子実行・即時配信する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param userId 認証済みユーザー ID
   * @param rawBody リクエストボディ JSON
   * @returns 検証済みの閲覧共有結果
   */
  async upsertPublicShare(
    gameSessionId: string,
    userId: string,
    rawBody: unknown,
  ): Promise<PublicShareMutationOutcome> {
    const parsed = await this.postInternalJson(
      gameSessionId,
      ROOM_INTERNAL_PATHS.PUBLIC_SHARE_UPSERT,
      userId,
      rawBody,
    );
    return this.validatePublicShareOutcome(parsed);
  }

  /**
   * 共有対局の閲覧共有トークン再発行を DO の runSerialized 内で原子実行・即時配信する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param userId 認証済みユーザー ID
   * @param rawBody リクエストボディ JSON
   * @returns 検証済みの閲覧共有結果
   */
  async rotatePublicShare(
    gameSessionId: string,
    userId: string,
    rawBody: unknown,
  ): Promise<PublicShareMutationOutcome> {
    const parsed = await this.postInternalJson(
      gameSessionId,
      ROOM_INTERNAL_PATHS.PUBLIC_SHARE_ROTATE,
      userId,
      rawBody,
    );
    return this.validatePublicShareOutcome(parsed);
  }

  /**
   * 共有対局のゲスト枠招待発行を DO の runSerialized 内で原子実行・即時配信する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param userId 認証済みユーザー ID
   * @param slotNo 対象参加枠番号
   * @returns 検証済みの招待発行結果
   */
  async issueInvite(
    gameSessionId: string,
    userId: string,
    slotNo: number,
  ): Promise<IssueSessionInviteOutcome> {
    const parsed = await this.postInternalJson(
      gameSessionId,
      ROOM_INTERNAL_PATHS.INVITE_ISSUE,
      userId,
      { slotNo },
    );
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed) ||
      typeof (parsed as Record<string, unknown>).invite !== 'object' ||
      (parsed as Record<string, unknown>).invite === null
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの招待発行応答構造が不正です。',
      );
    }
    const invite = (parsed as Record<string, unknown>).invite as Record<string, unknown>;
    if (
      invite.gameSessionId !== gameSessionId ||
      invite.inviteStatus !== 'OPEN' ||
      typeof invite.inviteToken !== 'string' ||
      typeof invite.inviteUrl !== 'string'
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの招待発行応答項目が破損しています。',
      );
    }
    return parsed as IssueSessionInviteOutcome;
  }

  /**
   * 共有対局のゲスト枠招待取消を DO の runSerialized 内で原子実行・即時配信する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param userId 認証済みユーザー ID
   * @param slotNo 対象参加枠番号
   * @param baseVersion 期待楽観ロックバージョン（任意）
   * @returns 検証済みの招待取消結果
   */
  async revokeInvite(
    gameSessionId: string,
    userId: string,
    slotNo: number,
    baseVersion: number | null,
  ): Promise<RevokeSessionInviteOutcome> {
    const parsed = await this.postInternalJson(
      gameSessionId,
      ROOM_INTERNAL_PATHS.INVITE_REVOKE,
      userId,
      { slotNo, baseVersion },
    );
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed) ||
      (parsed as Record<string, unknown>).revoked !== true ||
      (parsed as Record<string, unknown>).inviteStatus !== 'REVOKED' ||
      (parsed as Record<string, unknown>).gameSessionId !== gameSessionId
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの招待取消応答構造が不正です。',
      );
    }
    return parsed as RevokeSessionInviteOutcome;
  }

  /**
   * 対局招待受取確定を対象対局 DO の runSerialized 内で原子実行・SQLite 冪等・即時配信する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param userId 認証済み受取ユーザー ID
   * @param inviteToken 平文招待トークン
   * @param rawBody リクエストボディ JSON（mutationId を含む）
   * @returns 検証済みの招待受取結果
   */
  async claimInvite(
    gameSessionId: string,
    userId: string,
    inviteToken: string,
    rawBody: unknown,
  ): Promise<ClaimSessionInviteOutcome> {
    const parsed = await this.postInternalJson(
      gameSessionId,
      ROOM_INTERNAL_PATHS.INVITE_CLAIM,
      userId,
      { inviteToken, body: rawBody },
    );
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed) ||
      (parsed as Record<string, unknown>).inviteStatus !== 'CLAIMED' ||
      typeof (parsed as Record<string, unknown>).mutationId !== 'string' ||
      typeof (parsed as Record<string, unknown>).session !== 'object' ||
      (parsed as Record<string, unknown>).session === null
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの招待受取応答構造が不正です。',
      );
    }
    return parsed as ClaimSessionInviteOutcome;
  }

  /**
   * 複数対局横断更新（過去ゲスト一括引き継ぎ承認）の確定後に対象対局ルームへ最新状態の再配信を通知する。
   *
   * @param gameSessionId 対象対局セッション ID
   */
  async broadcastRefresh(gameSessionId: string): Promise<void> {
    await this.postInternalJson(
      gameSessionId,
      ROOM_INTERNAL_PATHS.BROADCAST_REFRESH,
      null,
      {},
    );
  }

  /**
   * アカウント削除確定後に対象共有対局ルームへ退会通知を送り、退会ユーザーの全接続ソケット強制切断と他参加者への最新状態・プレゼンス配信を実行する。
   *
   * @param gameSessionId 影響を受けた共有対局セッション ID
   * @param withdrawnUserId 退会したユーザー ID
   */
  async notifyUserWithdrawn(gameSessionId: string, withdrawnUserId: string): Promise<void> {
    await this.postInternalJson(
      gameSessionId,
      ROOM_INTERNAL_PATHS.USER_WITHDRAWN,
      withdrawnUserId,
      {},
    );
  }

  /**
   * 閲覧共有応答 JSON の構造を検証して型安全に返す。
   *
   * @param raw 未検証 JSON 値
   * @returns 検証済み閲覧共有応答
   */
  validatePublicShareOutcome(raw: unknown): PublicShareMutationOutcome {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの閲覧共有応答構造が不正です。',
      );
    }
    const record = raw as Record<string, unknown>;
    const shareUrl = record.shareUrl;
    const publicShare = record.publicShare;
    if (
      typeof shareUrl !== 'string' ||
      shareUrl.trim().length === 0 ||
      typeof publicShare !== 'object' ||
      publicShare === null ||
      Array.isArray(publicShare)
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの閲覧共有応答項目が破損しています。',
      );
    }
    const shareRecord = publicShare as Record<string, unknown>;
    if (
      typeof shareRecord.publicToken !== 'string' ||
      typeof shareRecord.publicEnabled !== 'boolean' ||
      typeof shareRecord.lockVersion !== 'number'
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの閲覧共有レコード構造が破損しています。',
      );
    }
    return raw as PublicShareMutationOutcome;
  }

  /**
   * Durable Object のエラー HTTP レスポンスから統一 ApiError を復元して返す。
   *
   * @param response エラー HTTP レスポンス
   * @returns 復元した ApiError
   */
  async parseErrorResponse(response: Response): Promise<ApiError> {
    const status: ApiErrorStatus = KNOWN_ERROR_STATUSES.has(response.status)
      ? (response.status as ApiErrorStatus)
      : 500;
    try {
      const parsed = (await response.json()) as {
        readonly error?: {
          readonly code?: unknown;
          readonly message?: unknown;
          readonly details?: unknown;
        };
      };
      const code =
        typeof parsed?.error?.code === 'string' && parsed.error.code.trim().length > 0
          ? parsed.error.code
          : 'ROOM_ERROR';
      const message =
        typeof parsed?.error?.message === 'string' && parsed.error.message.trim().length > 0
          ? parsed.error.message
          : '共有対局ルームの処理に失敗しました。';
      return new ApiError(status, code, message, parsed?.error?.details);
    } catch {
      return new ApiError(status, 'ROOM_ERROR', '共有対局ルームの処理に失敗しました。');
    }
  }
}
