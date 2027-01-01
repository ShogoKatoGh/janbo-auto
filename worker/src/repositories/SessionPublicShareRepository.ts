import type { D1DatabaseGateway, SqlStatementInput } from '../db/D1DatabaseGateway.js';
import type { RawSessionPublicShareRow } from '../values/GameSessionSnapshot.js';
import { SessionPublicShareRecord } from '../values/SessionPublicShareRecord.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const SELECT_PUBLIC_SHARE_COLUMNS = `GAME_SESSION_ID,
       PUBLIC_TOKEN,
       PUBLIC_ENABLED_FLG,
       GUEST_JOIN_ENABLED_FLG,
       TOKEN_ROTATED_DATETIME,
       EXPIRES_DATETIME,
       LOCK_VERSION`;

const ACTIVE_GUEST_JOIN_SHARE_GUARD = `EXISTS (
  SELECT 1
    FROM T_SESSION_PUBLIC_SHARE ps
   WHERE ps.GAME_SESSION_ID = ?
     AND ps.PUBLIC_TOKEN = ?
     AND ps.PUBLIC_ENABLED_FLG = 1
     AND ps.GUEST_JOIN_ENABLED_FLG = 1
     AND (ps.EXPIRES_DATETIME IS NULL OR ps.EXPIRES_DATETIME > ?)
)`;

/**
 * T_SESSION_PUBLIC_SHARE テーブルの照会・初回作成・公開/ゲスト参加切替・トークン再発行・ゲスト枠参加確定を担うリポジトリクラス。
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
    readonly guestJoinEnabled: boolean;
    readonly expiresDatetime: string | null;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    try {
      const result = await this.gateway.execute(
        `INSERT INTO T_SESSION_PUBLIC_SHARE (
           GAME_SESSION_ID, PUBLIC_TOKEN, PUBLIC_ENABLED_FLG, GUEST_JOIN_ENABLED_FLG,
           TOKEN_ROTATED_DATETIME, EXPIRES_DATETIME, LOCK_VERSION,
           SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
         )
         SELECT ?, ?, ?, ?, ?, ?, 1, ?, ?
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
          input.guestJoinEnabled ? 1 : 0,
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
   * 既存 T_SESSION_PUBLIC_SHARE の公開有効フラグ・ゲスト参加許可フラグ・有効期限日時を楽観ロック付きで更新し LOCK_VERSION + 1 とする。
   *
   * @param input 更新パラメータ
   * @returns 更新成功時 true、楽観ロック競合または非 ACTIVE 時 false
   */
  async updateWithLock(input: {
    readonly gameSessionId: string;
    readonly publicEnabled: boolean;
    readonly guestJoinEnabled: boolean;
    readonly expiresDatetime: string | null;
    readonly expectedLockVersion: number;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_SESSION_PUBLIC_SHARE
          SET PUBLIC_ENABLED_FLG = ?,
              GUEST_JOIN_ENABLED_FLG = ?,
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
        input.guestJoinEnabled ? 1 : 0,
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

  /**
   * 当該対局以外に、同一ゲストが未引き継ぎ GUEST 枠として参加している ACTIVE 対局件数を集計する（RULE-CLD-011）。
   *
   * @param guestOwnerUserId ゲスト所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @param excludeGameSessionId 除外する今回の対局セッション ID
   * @returns 未引き継ぎ過去 ACTIVE 対局件数
   */
  async countUnclaimedPastActiveSessions(
    guestOwnerUserId: string,
    guestPlayerId: string,
    excludeGameSessionId: string,
  ): Promise<number> {
    const row = await this.gateway.queryFirst<{ SESSION_COUNT: number }>(
      `SELECT COUNT(DISTINCT s.GAME_SESSION_ID) AS SESSION_COUNT
         FROM T_GAME_SESSION s
        INNER JOIN T_GAME_PARTICIPANT p
           ON p.GAME_SESSION_ID = s.GAME_SESSION_ID
        WHERE s.SESSION_STATUS = 'ACTIVE'
          AND s.GAME_SESSION_ID <> ?
          AND p.PARTICIPANT_TYPE = 'GUEST'
          AND p.OWNER_USER_ID = ?
          AND p.GUEST_PLAYER_ID = ?`,
      [excludeGameSessionId, guestOwnerUserId, guestPlayerId],
    );
    return row?.SESSION_COUNT ?? 0;
  }

  /**
   * 共有 URL からのゲスト枠その場参加を単一 D1 バッチで原子実行する（RULE-CLD-011 / STATE-T_GAME_SESSION-002）。
   * 対象1スロットの USER 化および T_GAME_SESSION の SHARE_SCOPE_TYPE 再判定・LOCK_VERSION + 1 を前提ガード付きで一括適用する。
   *
   * @param input ゲスト枠参加確定パラメータ
   * @returns 参加確定時 true、競合・非公開・参加許可 OFF・期限切れ・既参加・非ゲスト枠・削除時 false（DB 無変更）
   */
  async claimGuestSlotWithLock(input: {
    readonly publicToken: string;
    readonly gameSessionId: string;
    readonly slotNo: number;
    readonly claimedUserId: string;
    readonly expectedSessionLockVersion: number;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    const {
      publicToken,
      gameSessionId,
      slotNo,
      claimedUserId,
      expectedSessionLockVersion,
    } = input;
    const shareGuardBindings = [gameSessionId, publicToken, nowIso];

    const statements: SqlStatementInput[] = [
      // ① 対象1スロットを USER 化（参加時点表示名を維持）
      {
        sql: `UPDATE T_GAME_PARTICIPANT
                 SET PARTICIPANT_TYPE = 'USER',
                     USER_ID = ?,
                     OWNER_USER_ID = NULL,
                     GUEST_PLAYER_ID = NULL,
                     SYS_UPDATED_DATETIME = ?
               WHERE GAME_SESSION_ID = ?
                 AND PARTICIPANT_SLOT_NO = ?
                 AND PARTICIPANT_TYPE = 'GUEST'
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_SESSION s
                    WHERE s.GAME_SESSION_ID = ?
                      AND s.SESSION_STATUS = 'ACTIVE'
                      AND s.LOCK_VERSION = ?
                 )
                 AND ${ACTIVE_GUEST_JOIN_SHARE_GUARD}
                 AND NOT EXISTS (
                   SELECT 1
                     FROM T_GAME_PARTICIPANT pu
                    WHERE pu.GAME_SESSION_ID = ?
                      AND pu.PARTICIPANT_TYPE = 'USER'
                      AND pu.USER_ID = ?
                 )`,
        bindings: [
          claimedUserId,
          nowIso,
          gameSessionId,
          slotNo,
          gameSessionId,
          expectedSessionLockVersion,
          ...shareGuardBindings,
          gameSessionId,
          claimedUserId,
        ],
      },
      // ② 対象対局の SHARE_SCOPE_TYPE 再判定 ＆ LOCK_VERSION + 1（①の USER 化確定を前提条件に含める）
      {
        sql: `UPDATE T_GAME_SESSION
                 SET SHARE_SCOPE_TYPE = CASE
                       WHEN SHARE_SCOPE_TYPE = 'SHARED'
                         OR CREATED_USER_ID <> ?
                         OR (
                           SELECT COUNT(*)
                             FROM T_GAME_PARTICIPANT p
                            WHERE p.GAME_SESSION_ID = T_GAME_SESSION.GAME_SESSION_ID
                              AND p.PARTICIPANT_TYPE = 'USER'
                         ) >= 2
                         OR EXISTS (
                           SELECT 1
                             FROM T_GAME_PARTICIPANT p
                            WHERE p.GAME_SESSION_ID = T_GAME_SESSION.GAME_SESSION_ID
                              AND p.PARTICIPANT_TYPE = 'WITHDRAWN'
                         )
                         OR EXISTS (
                           SELECT 1
                             FROM T_GAME_PARTICIPANT p
                            WHERE p.GAME_SESSION_ID = T_GAME_SESSION.GAME_SESSION_ID
                              AND p.PARTICIPANT_TYPE = 'GUEST'
                              AND p.OWNER_USER_ID <> T_GAME_SESSION.CREATED_USER_ID
                         )
                       THEN 'SHARED'
                       ELSE 'PRIVATE'
                     END,
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE GAME_SESSION_ID = ?
                 AND SESSION_STATUS = 'ACTIVE'
                 AND LOCK_VERSION = ?
                 AND ${ACTIVE_GUEST_JOIN_SHARE_GUARD}
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_PARTICIPANT p
                    WHERE p.GAME_SESSION_ID = T_GAME_SESSION.GAME_SESSION_ID
                      AND p.PARTICIPANT_SLOT_NO = ?
                      AND p.PARTICIPANT_TYPE = 'USER'
                      AND p.USER_ID = ?
                 )`,
        bindings: [
          claimedUserId,
          nowIso,
          gameSessionId,
          expectedSessionLockVersion,
          ...shareGuardBindings,
          slotNo,
          claimedUserId,
        ],
      },
    ];

    const results = await this.gateway.executeBatch(statements);
    return results[1]?.meta.changes === 1;
  }
}
