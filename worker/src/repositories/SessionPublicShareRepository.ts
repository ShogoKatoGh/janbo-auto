import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import type { RawSessionPublicShareRow } from '../values/GameSessionSnapshot.js';
import { SessionPublicShareRecord } from '../values/SessionPublicShareRecord.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const SELECT_PUBLIC_SHARE_COLUMNS = `GAME_SESSION_ID,
       PUBLIC_TOKEN,
       PUBLIC_ENABLED_FLG,
       TOKEN_ROTATED_DATETIME,
       EXPIRES_DATETIME,
       LOCK_VERSION`;

/**
 * T_SESSION_PUBLIC_SHARE テーブルの照会・初回作成・公開切替・トークン再発行を担うリポジトリクラス。
 */
export class SessionPublicShareRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する閲覧共有リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 対局セッション ID で閲覧共有レコード 1 件を取得する。未作成時は null を返す。
   *
   * @param gameSessionId 対局セッション ID
   * @returns 閲覧共有レコードまたは null
   */
  async findBySessionId(gameSessionId: string): Promise<SessionPublicShareRecord | null> {
    const row = await this.gateway.queryFirst<RawSessionPublicShareRow>(
      `SELECT ${SELECT_PUBLIC_SHARE_COLUMNS}
         FROM T_SESSION_PUBLIC_SHARE
        WHERE GAME_SESSION_ID = ?`,
      [gameSessionId],
    );
    if (row === null) {
      return null;
    }
    return new SessionPublicShareRecord(row);
  }

  /**
   * 公開トークンで閲覧共有レコード 1 件を取得する。不在時は null を返す。
   *
   * @param publicToken 公開トークン
   * @returns 閲覧共有レコードまたは null
   */
  async findByPublicToken(publicToken: string): Promise<SessionPublicShareRecord | null> {
    const row = await this.gateway.queryFirst<RawSessionPublicShareRow>(
      `SELECT ${SELECT_PUBLIC_SHARE_COLUMNS}
         FROM T_SESSION_PUBLIC_SHARE
        WHERE PUBLIC_TOKEN = ?`,
      [publicToken],
    );
    if (row === null) {
      return null;
    }
    return new SessionPublicShareRecord(row);
  }

  /**
   * ACTIVE 対局に対して T_SESSION_PUBLIC_SHARE レコードを初回作成（LOCK_VERSION = 1）する。
   * 対局不在・論理削除済み・同時作成競合時は false を返す。
   *
   * @param input 作成パラメータ
   * @returns 作成成功時 true、競合または非 ACTIVE 時 false
   */
  async createForActiveSession(input: {
    readonly gameSessionId: string;
    readonly publicToken: string;
    readonly publicEnabled: boolean;
    readonly expiresDatetime: string | null;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    try {
      const result = await this.gateway.execute(
        `INSERT INTO T_SESSION_PUBLIC_SHARE (
           GAME_SESSION_ID, PUBLIC_TOKEN, PUBLIC_ENABLED_FLG,
           TOKEN_ROTATED_DATETIME, EXPIRES_DATETIME, LOCK_VERSION,
           SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
         )
         SELECT ?, ?, ?, ?, ?, 1, ?, ?
          WHERE EXISTS (
            SELECT 1
              FROM T_GAME_SESSION s
             WHERE s.GAME_SESSION_ID = ?
               AND s.SESSION_STATUS = 'ACTIVE'
          )`,
        [
          input.gameSessionId,
          input.publicToken,
          input.publicEnabled ? 1 : 0,
          nowIso,
          input.expiresDatetime,
          nowIso,
          nowIso,
          input.gameSessionId,
        ],
      );
      return result.meta.changes === 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
        return false;
      }
      throw error;
    }
  }

  /**
   * 既存 T_SESSION_PUBLIC_SHARE の公開有効フラグ・有効期限日時を楽観ロック付きで更新し LOCK_VERSION + 1 とする。
   *
   * @param input 更新パラメータ
   * @returns 更新成功時 true、楽観ロック競合または非 ACTIVE 時 false
   */
  async updateWithLock(input: {
    readonly gameSessionId: string;
    readonly publicEnabled: boolean;
    readonly expiresDatetime: string | null;
    readonly expectedLockVersion: number;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_SESSION_PUBLIC_SHARE
          SET PUBLIC_ENABLED_FLG = ?,
              EXPIRES_DATETIME = ?,
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE GAME_SESSION_ID = ?
          AND LOCK_VERSION = ?
          AND EXISTS (
            SELECT 1
              FROM T_GAME_SESSION s
             WHERE s.GAME_SESSION_ID = T_SESSION_PUBLIC_SHARE.GAME_SESSION_ID
               AND s.SESSION_STATUS = 'ACTIVE'
          )`,
      [
        input.publicEnabled ? 1 : 0,
        input.expiresDatetime,
        nowIso,
        input.gameSessionId,
        input.expectedLockVersion,
      ],
    );
    return result.meta.changes === 1;
  }

  /**
   * 既存 T_SESSION_PUBLIC_SHARE の PUBLIC_TOKEN を新しいトークンへ置換し、TOKEN_ROTATED_DATETIME 更新と LOCK_VERSION + 1 を楽観ロック付きで実行する。
   *
   * @param input 再発行パラメータ
   * @returns 更新成功時 true、楽観ロック競合または非 ACTIVE 時 false
   */
  async rotateTokenWithLock(input: {
    readonly gameSessionId: string;
    readonly newPublicToken: string;
    readonly expectedLockVersion: number;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_SESSION_PUBLIC_SHARE
          SET PUBLIC_TOKEN = ?,
              TOKEN_ROTATED_DATETIME = ?,
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE GAME_SESSION_ID = ?
          AND LOCK_VERSION = ?
          AND EXISTS (
            SELECT 1
              FROM T_GAME_SESSION s
             WHERE s.GAME_SESSION_ID = T_SESSION_PUBLIC_SHARE.GAME_SESSION_ID
               AND s.SESSION_STATUS = 'ACTIVE'
          )`,
      [
        input.newPublicToken,
        nowIso,
        nowIso,
        input.gameSessionId,
        input.expectedLockVersion,
      ],
    );
    return result.meta.changes === 1;
  }
}
