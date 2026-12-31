import type { D1DatabaseGateway, SqlStatementInput } from '../db/D1DatabaseGateway.js';
import {
  type RawSessionInviteDetailRow,
  SessionInviteRecord,
} from '../values/SessionInviteRecord.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const SELECT_SESSION_INVITE_COLUMNS = `inv.INVITE_TOKEN_HASH,
       inv.GAME_SESSION_ID,
       inv.PARTICIPANT_SLOT_NO,
       inv.ISSUED_USER_ID,
       inv.INVITE_STATUS,
       inv.CLAIMED_USER_ID,
       inv.EXPIRES_DATETIME,
       inv.CLAIMED_DATETIME,
       inv.LOCK_VERSION,
       s.GAME_DATE,
       s.SESSION_STATUS,
       s.SHARE_SCOPE_TYPE,
       p.PARTICIPANT_TYPE,
       p.PARTICIPANT_DISPLAY_NAME,
       p.OWNER_USER_ID AS GUEST_OWNER_USER_ID,
       p.GUEST_PLAYER_ID,
       iu.FRIEND_CODE AS ISSUED_USER_FRIEND_CODE,
       iu.DISPLAY_NAME AS ISSUED_USER_DISPLAY_NAME`;

const SESSION_INVITE_FROM_JOINS = `FROM T_SESSION_INVITE inv
        INNER JOIN T_GAME_SESSION s
           ON s.GAME_SESSION_ID = inv.GAME_SESSION_ID
        INNER JOIN T_GAME_PARTICIPANT p
           ON p.GAME_SESSION_ID = inv.GAME_SESSION_ID
          AND p.PARTICIPANT_SLOT_NO = inv.PARTICIPANT_SLOT_NO
        INNER JOIN M_USER iu
           ON iu.USER_ID = inv.ISSUED_USER_ID`;

const OPEN_INVITE_GUARD = `EXISTS (
  SELECT 1
    FROM T_SESSION_INVITE inv
   WHERE inv.INVITE_TOKEN_HASH = ?
     AND inv.GAME_SESSION_ID = ?
     AND inv.PARTICIPANT_SLOT_NO = ?
     AND inv.INVITE_STATUS = 'OPEN'
     AND inv.LOCK_VERSION = ?
     AND inv.EXPIRES_DATETIME > ?
)`;

/**
 * T_SESSION_INVITE テーブルの発行・取消・照会・遅延期限切れ確定・原子受取確定を担うリポジトリクラス。
 */
export class SessionInviteRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する対局招待リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * トークンハッシュで対局招待レコード 1 件を取得する。不在時は null を返す。
   *
   * @param inviteTokenHash 招待トークン SHA-256 ハッシュ
   * @returns 対局招待レコードまたは null
   */
  async findByTokenHash(inviteTokenHash: string): Promise<SessionInviteRecord | null> {
    const row = await this.gateway.queryFirst<RawSessionInviteDetailRow>(
      `SELECT ${SELECT_SESSION_INVITE_COLUMNS}
         ${SESSION_INVITE_FROM_JOINS}
        WHERE inv.INVITE_TOKEN_HASH = ?`,
      [inviteTokenHash],
    );
    if (row === null) {
      return null;
    }
    return new SessionInviteRecord(row);
  }

  /**
   * 指定対局・参加枠の最新招待レコード（OPEN 優先、なければ最新作成行1件）を取得する。招待履歴が一切ない場合は null を返す。
   *
   * @param gameSessionId 対局セッション ID
   * @param slotNo 参加枠番号
   * @returns 最新招待レコードまたは null
   */
  async findLatestBySessionSlot(
    gameSessionId: string,
    slotNo: number,
  ): Promise<SessionInviteRecord | null> {
    const row = await this.gateway.queryFirst<RawSessionInviteDetailRow>(
      `SELECT ${SELECT_SESSION_INVITE_COLUMNS}
         ${SESSION_INVITE_FROM_JOINS}
        WHERE inv.GAME_SESSION_ID = ?
          AND inv.PARTICIPANT_SLOT_NO = ?
        ORDER BY CASE WHEN inv.INVITE_STATUS = 'OPEN' THEN 0 ELSE 1 END ASC,
                 inv.SYS_CREATED_DATETIME DESC,
                 inv.ROWID DESC
        LIMIT 1`,
      [gameSessionId, slotNo],
    );
    if (row === null) {
      return null;
    }
    return new SessionInviteRecord(row);
  }

  /**
   * 同一ゲスト枠の既存 OPEN 招待（期限超過は EXPIRED、期限内は REVOKED）を確定した上で、新規 OPEN 招待を単一 D1 バッチで原子発行する（STATE-T_SESSION_INVITE-001 / 004）。
   * 発行時点で T_GAME_SESSION.SHARE_SCOPE_TYPE は変更しない。
   *
   * @param input 招待発行パラメータ
   * @returns 新規招待登録確定時 true、対局削除または非 GUEST 化競合時 false
   */
  async issueInvite(input: {
    readonly inviteTokenHash: string;
    readonly gameSessionId: string;
    readonly slotNo: number;
    readonly issuedUserId: string;
    readonly expiresAt: UtcTimestamp;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    const expiresIso = input.expiresAt.toIsoString();
    const statements: SqlStatementInput[] = [
      {
        sql: `UPDATE T_SESSION_INVITE
                 SET INVITE_STATUS = CASE
                       WHEN EXPIRES_DATETIME <= ? THEN 'EXPIRED'
                       ELSE 'REVOKED'
                     END,
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE GAME_SESSION_ID = ?
                 AND PARTICIPANT_SLOT_NO = ?
                 AND INVITE_STATUS = 'OPEN'
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_SESSION s
                    WHERE s.GAME_SESSION_ID = ?
                      AND s.SESSION_STATUS = 'ACTIVE'
                 )
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_PARTICIPANT p
                    WHERE p.GAME_SESSION_ID = ?
                      AND p.PARTICIPANT_SLOT_NO = ?
                      AND p.PARTICIPANT_TYPE = 'GUEST'
                 )`,
        bindings: [
          nowIso,
          nowIso,
          input.gameSessionId,
          input.slotNo,
          input.gameSessionId,
          input.gameSessionId,
          input.slotNo,
        ],
      },
      {
        sql: `INSERT INTO T_SESSION_INVITE (
                INVITE_TOKEN_HASH, GAME_SESSION_ID, PARTICIPANT_SLOT_NO,
                ISSUED_USER_ID, INVITE_STATUS, CLAIMED_USER_ID,
                EXPIRES_DATETIME, CLAIMED_DATETIME, LOCK_VERSION,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              )
              SELECT ?, ?, ?, ?, 'OPEN', NULL, ?, NULL, 1, ?, ?
               WHERE EXISTS (
                 SELECT 1
                   FROM T_GAME_SESSION s
                  WHERE s.GAME_SESSION_ID = ?
                    AND s.SESSION_STATUS = 'ACTIVE'
               )
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_PARTICIPANT p
                    WHERE p.GAME_SESSION_ID = ?
                      AND p.PARTICIPANT_SLOT_NO = ?
                      AND p.PARTICIPANT_TYPE = 'GUEST'
                 )`,
        bindings: [
          input.inviteTokenHash,
          input.gameSessionId,
          input.slotNo,
          input.issuedUserId,
          expiresIso,
          nowIso,
          nowIso,
          input.gameSessionId,
          input.gameSessionId,
          input.slotNo,
        ],
      },
    ];

    const results = await this.gateway.executeBatch(statements);
    return results[1]?.meta.changes === 1;
  }

  /**
   * 参加ログインメンバーによる OPEN 招待の REVOKED 化を楽観ロック付きで実行する（STATE-T_SESSION_INVITE-003）。
   *
   * @param inviteTokenHash 対象招待トークンハッシュ
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now 取消日時（UTC）
   * @returns 更新成功時 true、競合または状態変化時 false
   */
  async revokeOpenWithLock(
    inviteTokenHash: string,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_SESSION_INVITE
          SET INVITE_STATUS = 'REVOKED',
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE INVITE_TOKEN_HASH = ?
          AND INVITE_STATUS = 'OPEN'
          AND LOCK_VERSION = ?`,
      [nowIso, inviteTokenHash, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }

  /**
   * 期限超過 OPEN 招待を遅延評価で EXPIRED へ確定する（STATE-T_SESSION_INVITE-004）。
   *
   * @param inviteTokenHash 対象招待トークンハッシュ
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now 判定基準 UTC 日時
   * @returns 更新成功時 true
   */
  async markExpiredWithLock(
    inviteTokenHash: string,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_SESSION_INVITE
          SET INVITE_STATUS = 'EXPIRED',
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE INVITE_TOKEN_HASH = ?
          AND INVITE_STATUS = 'OPEN'
          AND EXPIRES_DATETIME <= ?
          AND LOCK_VERSION = ?`,
      [nowIso, inviteTokenHash, nowIso, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }

  /**
   * 指定ユーザーが対象対局に既に USER として参加しているかを判定する。
   *
   * @param gameSessionId 対局セッション ID
   * @param userId ユーザー ID
   * @returns 既参加の場合 true
   */
  async isUserParticipatingInSession(gameSessionId: string, userId: string): Promise<boolean> {
    const row = await this.gateway.queryFirst<{ PARTICIPATING: number }>(
      `SELECT EXISTS (
         SELECT 1
           FROM T_GAME_PARTICIPANT
          WHERE GAME_SESSION_ID = ?
            AND PARTICIPANT_TYPE = 'USER'
            AND USER_ID = ?
       ) AS PARTICIPATING`,
      [gameSessionId, userId],
    );
    return row?.PARTICIPATING === 1;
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
   * 招待受取を単一 D1 バッチで原子実行する（STATE-T_SESSION_INVITE-002）。
   * 対象対局の SHARE_SCOPE_TYPE 再判定（RULE-CLD-006 / SessionParticipantInputList 同一基準）＆LOCK_VERSION + 1、
   * 当該1枠の USER 化、招待の CLAIMED 化を一括適用する。
   *
   * @param input 受取確定パラメータ
   * @returns 受取確定時 true、競合・期限超過・既参加・削除時 false（DB 無変更）
   */
  async claimInviteWithLock(input: {
    readonly inviteTokenHash: string;
    readonly gameSessionId: string;
    readonly slotNo: number;
    readonly claimedUserId: string;
    readonly expectedLockVersion: number;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    const {
      inviteTokenHash,
      gameSessionId,
      slotNo,
      claimedUserId,
      expectedLockVersion,
    } = input;
    const openGuardBindings = [
      inviteTokenHash,
      gameSessionId,
      slotNo,
      expectedLockVersion,
      nowIso,
    ];

    const statements: SqlStatementInput[] = [
      // ① 対象対局の SHARE_SCOPE_TYPE 再判定 ＆ LOCK_VERSION + 1
      {
        sql: `UPDATE T_GAME_SESSION
                 SET SHARE_SCOPE_TYPE = CASE
                       WHEN SHARE_SCOPE_TYPE = 'SHARED'
                         OR CREATED_USER_ID <> ?
                         OR EXISTS (
                           SELECT 1
                             FROM T_GAME_PARTICIPANT p
                            WHERE p.GAME_SESSION_ID = T_GAME_SESSION.GAME_SESSION_ID
                              AND p.PARTICIPANT_TYPE = 'USER'
                         )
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
                 AND ${OPEN_INVITE_GUARD}
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_PARTICIPANT pg
                    WHERE pg.GAME_SESSION_ID = ?
                      AND pg.PARTICIPANT_SLOT_NO = ?
                      AND pg.PARTICIPANT_TYPE = 'GUEST'
                 )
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
          ...openGuardBindings,
          gameSessionId,
          slotNo,
          gameSessionId,
          claimedUserId,
        ],
      },
      // ② 対象1スロットを USER 化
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
                 )
                 AND ${OPEN_INVITE_GUARD}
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
          ...openGuardBindings,
          gameSessionId,
          claimedUserId,
        ],
      },
      // ③ 招待レコードを CLAIMED 化（①②の確定を前提条件に含める）
      {
        sql: `UPDATE T_SESSION_INVITE
                 SET INVITE_STATUS = 'CLAIMED',
                     CLAIMED_USER_ID = ?,
                     CLAIMED_DATETIME = ?,
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE INVITE_TOKEN_HASH = ?
                 AND GAME_SESSION_ID = ?
                 AND PARTICIPANT_SLOT_NO = ?
                 AND INVITE_STATUS = 'OPEN'
                 AND LOCK_VERSION = ?
                 AND EXPIRES_DATETIME > ?
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_SESSION s
                    WHERE s.GAME_SESSION_ID = ?
                      AND s.SESSION_STATUS = 'ACTIVE'
                      AND s.SYS_UPDATED_DATETIME = ?
                 )
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_PARTICIPANT p
                    WHERE p.GAME_SESSION_ID = ?
                      AND p.PARTICIPANT_SLOT_NO = ?
                      AND p.PARTICIPANT_TYPE = 'USER'
                      AND p.USER_ID = ?
                      AND p.SYS_UPDATED_DATETIME = ?
                 )`,
        bindings: [
          claimedUserId,
          nowIso,
          nowIso,
          inviteTokenHash,
          gameSessionId,
          slotNo,
          expectedLockVersion,
          nowIso,
          gameSessionId,
          nowIso,
          gameSessionId,
          slotNo,
          claimedUserId,
          nowIso,
        ],
      },
    ];

    const results = await this.gateway.executeBatch(statements);
    return results[2]?.meta.changes === 1;
  }
}
