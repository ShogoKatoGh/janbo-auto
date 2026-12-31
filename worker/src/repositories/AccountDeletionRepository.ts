import type { D1DatabaseGateway, SqlStatementInput } from '../db/D1DatabaseGateway.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const WITHDRAWN_USER_DISPLAY_NAME = '退会済みユーザー';
const ACTIVE_LOCK_GUARD = `EXISTS (
  SELECT 1
    FROM M_USER
   WHERE USER_ID = ?
     AND USER_STATUS = 'ACTIVE'
     AND LOCK_VERSION = ?
)`;

const OWNED_PRIVATE_SESSION_SUBQUERY = `SELECT s.GAME_SESSION_ID
  FROM T_GAME_SESSION s
 WHERE s.SHARE_SCOPE_TYPE = 'PRIVATE'
   AND s.CREATED_USER_ID = ?
   AND NOT EXISTS (
     SELECT 1
       FROM T_GAME_PARTICIPANT p2
      WHERE p2.GAME_SESSION_ID = s.GAME_SESSION_ID
        AND p2.USER_ID IS NOT NULL
        AND p2.USER_ID <> ?
   )`;

/**
 * 正本5段階アカウント削除（STATE-M_USER-002）を固定バインド数かつ全ステップ楽観ロック前提ガード付きで原子実行するリポジトリクラス。
 */
export class AccountDeletionRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持するアカウント削除リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 退会処理により招待失効・WITHDRAWN 匿名化変換が発生する全 ACTIVE 共有対局のセッション ID 一覧を取得する。
   *
   * @param userId 退会対象ユーザー ID
   * @returns 影響を受ける ACTIVE 共有対局 ID 一覧
   */
  async listAffectedSharedSessionIds(userId: string): Promise<readonly string[]> {
    const rows = await this.gateway.queryAll<{ readonly GAME_SESSION_ID: string }>(
      `SELECT DISTINCT s.GAME_SESSION_ID
         FROM T_GAME_SESSION s
        INNER JOIN T_GAME_PARTICIPANT p
           ON p.GAME_SESSION_ID = s.GAME_SESSION_ID
        WHERE s.SHARE_SCOPE_TYPE = 'SHARED'
          AND s.SESSION_STATUS = 'ACTIVE'
          AND (p.USER_ID = ? OR p.OWNER_USER_ID = ?)
        ORDER BY s.GAME_SESSION_ID ASC`,
      [userId, userId],
    );
    const sessionIds: string[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (row !== undefined) {
        sessionIds.push(row.GAME_SESSION_ID);
      }
    }
    return sessionIds;
  }

  /**
   * 5段階アカウント削除手順①〜⑤を単一 D1 バッチトランザクションで原子実行する。
   * 全ステートメントに M_USER(ACTIVE かつ expectedLockVersion 一致) の前提ガードを付与し、競合・既削除時は DB 無変更を担保する。
   *
   * @param input 退会ユーザー ID・期待楽観ロックバージョン・削除日時
   * @returns M_USER の ACTIVE → DELETED 更新が1件確定した場合 true
   */
  async executeFiveStageDeletion(input: {
    readonly userId: string;
    readonly expectedLockVersion: number;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    const { userId, expectedLockVersion } = input;
    const statements: SqlStatementInput[] = [];

    // ① 共有対局に残る退会者所有の未引き継ぎゲスト枠の OPEN 招待を REVOKED 化（STATE-T_SESSION_INVITE-003）
    statements.push({
      sql: `UPDATE T_SESSION_INVITE
               SET INVITE_STATUS = 'REVOKED',
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE ${ACTIVE_LOCK_GUARD}
               AND INVITE_STATUS = 'OPEN'
               AND EXISTS (
                 SELECT 1
                   FROM T_GAME_PARTICIPANT p
                  INNER JOIN T_GAME_SESSION s
                     ON s.GAME_SESSION_ID = p.GAME_SESSION_ID
                  WHERE p.GAME_SESSION_ID = T_SESSION_INVITE.GAME_SESSION_ID
                    AND p.PARTICIPANT_SLOT_NO = T_SESSION_INVITE.PARTICIPANT_SLOT_NO
                    AND s.SHARE_SCOPE_TYPE = 'SHARED'
                    AND p.PARTICIPANT_TYPE = 'GUEST'
                    AND p.OWNER_USER_ID = ?
               )`,
      bindings: [nowIso, userId, expectedLockVersion, userId],
    });

    // ② 共有対局の退会者本人枠・退会者所有ゲスト枠を WITHDRAWN へ匿名化変換（参加時点表示名を維持）
    statements.push({
      sql: `UPDATE T_GAME_PARTICIPANT
               SET PARTICIPANT_TYPE = 'WITHDRAWN',
                   USER_ID = NULL,
                   OWNER_USER_ID = NULL,
                   GUEST_PLAYER_ID = NULL,
                   SYS_UPDATED_DATETIME = ?
             WHERE ${ACTIVE_LOCK_GUARD}
               AND GAME_SESSION_ID IN (
                 SELECT GAME_SESSION_ID
                   FROM T_GAME_SESSION
                  WHERE SHARE_SCOPE_TYPE = 'SHARED'
               )
               AND (USER_ID = ? OR OWNER_USER_ID = ?)`,
      bindings: [nowIso, userId, expectedLockVersion, userId, userId],
    });

    // ③ 退会者単独の PRIVATE 対局（ACTIVE・DELETED 双方）を固定バインド相関サブクエリで子6テーブル→親 T_GAME_SESSION の順に物理削除
    const privateChildTables = [
      'T_SESSION_INVITE',
      'T_SESSION_PUBLIC_SHARE',
      'T_SETTLED_TRANSFER',
      'T_HALF_GAME_ENTRY',
      'T_HALF_GAME',
      'T_GAME_PARTICIPANT',
    ];
    for (let i = 0; i < privateChildTables.length; i += 1) {
      const tableName = privateChildTables[i]!;
      statements.push({
        sql: `DELETE FROM ${tableName}
               WHERE ${ACTIVE_LOCK_GUARD}
                 AND GAME_SESSION_ID IN (${OWNED_PRIVATE_SESSION_SUBQUERY})`,
        bindings: [userId, expectedLockVersion, userId, userId],
      });
    }
    statements.push({
      sql: `DELETE FROM T_GAME_SESSION
             WHERE ${ACTIVE_LOCK_GUARD}
               AND SHARE_SCOPE_TYPE = 'PRIVATE'
               AND CREATED_USER_ID = ?
               AND NOT EXISTS (
                 SELECT 1
                   FROM T_GAME_PARTICIPANT p
                  WHERE p.GAME_SESSION_ID = T_GAME_SESSION.GAME_SESSION_ID
               )`,
      bindings: [userId, expectedLockVersion, userId],
    });

    // ④ TARGET_USER_ID = 退会者の PENDING 引き継ぎ申請を CANCELLED へ連動更新し、OWNER_USER_ID = 退会者の申請を状態問わず全件物理削除
    statements.push({
      sql: `UPDATE T_GUEST_CLAIM_REQUEST
               SET CLAIM_STATUS = 'CANCELLED',
                   RESPONDED_DATETIME = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE ${ACTIVE_LOCK_GUARD}
               AND TARGET_USER_ID = ?
               AND CLAIM_STATUS = 'PENDING'`,
      bindings: [nowIso, nowIso, userId, expectedLockVersion, userId],
    });
    statements.push({
      sql: `DELETE FROM T_GUEST_CLAIM_REQUEST
             WHERE ${ACTIVE_LOCK_GUARD}
               AND OWNER_USER_ID = ?`,
      bindings: [userId, expectedLockVersion, userId],
    });

    // ⑤ 所有台帳・認証・社交データ・退会者メールアドレスの T_EMAIL_OTP を物理削除し、M_USER を DELETED へ確定更新
    statements.push({
      sql: `DELETE FROM M_GUEST_PLAYER
             WHERE ${ACTIVE_LOCK_GUARD}
               AND OWNER_USER_ID = ?`,
      bindings: [userId, expectedLockVersion, userId],
    });
    statements.push({
      sql: `DELETE FROM M_SCORING_RULE
             WHERE ${ACTIVE_LOCK_GUARD}
               AND OWNER_USER_ID = ?`,
      bindings: [userId, expectedLockVersion, userId],
    });
    statements.push({
      sql: `DELETE FROM T_EMAIL_OTP
             WHERE ${ACTIVE_LOCK_GUARD}
               AND EMAIL_ADDRESS IN (
                 SELECT EMAIL_ADDRESS
                   FROM M_USER_AUTH
                  WHERE USER_ID = ?
                    AND EMAIL_ADDRESS IS NOT NULL
               )`,
      bindings: [userId, expectedLockVersion, userId],
    });
    statements.push({
      sql: `DELETE FROM M_USER_AUTH
             WHERE ${ACTIVE_LOCK_GUARD}
               AND USER_ID = ?`,
      bindings: [userId, expectedLockVersion, userId],
    });
    statements.push({
      sql: `DELETE FROM T_REFRESH_TOKEN
             WHERE ${ACTIVE_LOCK_GUARD}
               AND USER_ID = ?`,
      bindings: [userId, expectedLockVersion, userId],
    });
    statements.push({
      sql: `DELETE FROM T_FRIEND_RELATION
             WHERE ${ACTIVE_LOCK_GUARD}
               AND (REQUESTER_USER_ID = ? OR ADDRESSEE_USER_ID = ?)`,
      bindings: [userId, expectedLockVersion, userId, userId],
    });
    statements.push({
      sql: `UPDATE M_USER
               SET USER_STATUS = 'DELETED',
                   DISPLAY_NAME = ?,
                   DELETED_DATETIME = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE USER_ID = ?
               AND USER_STATUS = 'ACTIVE'
               AND LOCK_VERSION = ?`,
      bindings: [WITHDRAWN_USER_DISPLAY_NAME, nowIso, nowIso, userId, expectedLockVersion],
    });

    const results = await this.gateway.executeBatch(statements);
    const userUpdateResult = results[results.length - 1];
    return userUpdateResult?.meta.changes === 1;
  }
}
