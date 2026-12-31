import { ApiError } from '../errors/ApiError.js';
import type { SessionMutationOutcome } from '../services/GameSessionService.js';
import type { ClaimSessionInviteOutcome } from '../services/SessionInviteService.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';
import { RoomMutationOutcomePacket } from './RoomMutationOutcomePacket.js';

/**
 * processed_mutations テーブルから復元した処理済み更新レコード構造。
 */
export interface ProcessedRoomMutation {
  readonly userId: string;
  readonly mutationId: string;
  readonly outcome: SessionMutationOutcome;
  readonly processedAt: string;
}

interface RawProcessedMutationRow extends Record<string, SqlStorageValue> {
  readonly user_id: string;
  readonly mutation_id: string;
  readonly response_json: string;
  readonly processed_at: string;
}

interface RawProcessedInviteClaimRow extends Record<string, SqlStorageValue> {
  readonly response_json: string;
}

interface RawConsumedTicketRow extends Record<string, SqlStorageValue> {
  readonly ticket_jti: string;
}

/**
 * GameSessionRoom 付設 SQLite（ctx.storage.sql）に処理済み (user_id, mutation_id)・招待受取冪等・消費済み WebSocket チケット jti を永続保持するストアクラス。
 */
export class RoomSqlIdempotencyStore {
  private readonly sql: SqlStorage;
  private initialized: boolean = false;

  /**
   * Durable Object の SQLite ストレージハンドルを保持するストアを生成する。
   *
   * @param sql Durable Object 付設 SqlStorage
   */
  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  /**
   * ルーム付設 SQLite の冪等管理テーブルおよびチケット消費テーブルを初期化する。
   */
  ensureSchema(): void {
    if (this.initialized) {
      return;
    }
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS processed_mutations (
        user_id TEXT NOT NULL,
        mutation_id TEXT NOT NULL,
        response_json TEXT NOT NULL,
        processed_at TEXT NOT NULL,
        PRIMARY KEY (user_id, mutation_id)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS processed_invite_claims (
        user_id TEXT NOT NULL,
        invite_token_hash TEXT NOT NULL,
        mutation_id TEXT NOT NULL,
        response_json TEXT NOT NULL,
        processed_at TEXT NOT NULL,
        PRIMARY KEY (user_id, invite_token_hash, mutation_id)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS consumed_ws_tickets (
        ticket_jti TEXT PRIMARY KEY,
        consumed_at TEXT NOT NULL
      )
    `);
    this.initialized = true;
  }

  /**
   * 指定 (userId, mutationId) の処理済み更新結果を検索・構造検証して返す。未処理の場合は null を返す。
   *
   * @param userId 操作ユーザー ID
   * @param mutationId 冪等キー（mutationId）
   * @returns 処理済み更新レコードまたは null
   */
  findProcessedMutation(userId: string, mutationId: string): ProcessedRoomMutation | null {
    this.ensureSchema();
    const rows = this.sql
      .exec<RawProcessedMutationRow>(
        'SELECT user_id, mutation_id, response_json, processed_at FROM processed_mutations WHERE user_id = ? AND mutation_id = ?',
        userId,
        mutationId,
      )
      .toArray();
    const row = rows[0];
    if (row === undefined) {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.response_json);
    } catch {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        'ルーム内冪等キャッシュの JSON 解析に失敗しました。',
      );
    }
    const outcome = new RoomMutationOutcomePacket(parsed).toOutcome();
    return {
      userId: row.user_id,
      mutationId: row.mutation_id,
      outcome,
      processedAt: row.processed_at,
    };
  }

  /**
   * 確定した更新結果を (userId, mutationId) 複合主キーでローカル SQLite へ永続記録する。
   *
   * @param userId 実行ユーザー ID
   * @param mutationId 冪等キー（mutationId）
   * @param outcome 確定結果オブジェクト
   * @param processedAt 確定日時（UTC）
   */
  saveProcessedMutation(
    userId: string,
    mutationId: string,
    outcome: SessionMutationOutcome,
    processedAt: UtcTimestamp,
  ): void {
    this.ensureSchema();
    this.sql.exec(
      'INSERT OR IGNORE INTO processed_mutations (user_id, mutation_id, response_json, processed_at) VALUES (?, ?, ?, ?)',
      userId,
      mutationId,
      JSON.stringify(outcome),
      processedAt.toIsoString(),
    );
  }

  /**
   * 指定 (userId, inviteTokenHash, mutationId) の処理済み招待受取結果を検索・検証して返す。未処理時は null を返す。
   *
   * @param userId 受取ユーザー ID
   * @param inviteTokenHash 招待トークンハッシュ
   * @param mutationId 冪等キー（mutationId）
   * @returns 初回確定結果または null
   */
  findProcessedInviteClaim(
    userId: string,
    inviteTokenHash: string,
    mutationId: string,
  ): ClaimSessionInviteOutcome | null {
    this.ensureSchema();
    const rows = this.sql
      .exec<RawProcessedInviteClaimRow>(
        'SELECT response_json FROM processed_invite_claims WHERE user_id = ? AND invite_token_hash = ? AND mutation_id = ?',
        userId,
        inviteTokenHash,
        mutationId,
      )
      .toArray();
    const row = rows[0];
    if (row === undefined) {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.response_json);
    } catch {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        'ルーム内招待受取キャッシュの JSON 解析に失敗しました。',
      );
    }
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
        'ルーム内招待受取キャッシュのデータ構造が破損しています。',
      );
    }
    return parsed as ClaimSessionInviteOutcome;
  }

  /**
   * 確定した招待受取結果をローカル SQLite へ永続記録する。
   *
   * @param userId 受取ユーザー ID
   * @param inviteTokenHash 招待トークンハッシュ
   * @param mutationId 冪等キー（mutationId）
   * @param outcome 受取確定結果
   * @param processedAt 確定日時（UTC）
   */
  saveProcessedInviteClaim(
    userId: string,
    inviteTokenHash: string,
    mutationId: string,
    outcome: ClaimSessionInviteOutcome,
    processedAt: UtcTimestamp,
  ): void {
    this.ensureSchema();
    this.sql.exec(
      'INSERT OR IGNORE INTO processed_invite_claims (user_id, invite_token_hash, mutation_id, response_json, processed_at) VALUES (?, ?, ?, ?, ?)',
      userId,
      inviteTokenHash,
      mutationId,
      JSON.stringify(outcome),
      processedAt.toIsoString(),
    );
  }

  /**
   * ワンタイム WebSocket チケット jti を消費記録する。未消費なら記録して true、既に消費済みなら false を返す。
   *
   * @param ticketJti チケット一意識別子（jti）
   * @param consumedAt 消費日時（UTC）
   * @returns 初回消費成功時 true、再利用検知時 false
   */
  consumeWsTicket(ticketJti: string, consumedAt: UtcTimestamp): boolean {
    this.ensureSchema();
    const existing = this.sql
      .exec<RawConsumedTicketRow>(
        'SELECT ticket_jti FROM consumed_ws_tickets WHERE ticket_jti = ?',
        ticketJti,
      )
      .toArray();
    if (existing.length > 0) {
      return false;
    }
    this.sql.exec(
      'INSERT INTO consumed_ws_tickets (ticket_jti, consumed_at) VALUES (?, ?)',
      ticketJti,
      consumedAt.toIsoString(),
    );
    return true;
  }
}
