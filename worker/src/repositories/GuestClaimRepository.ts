import type { D1DatabaseGateway, SqlStatementInput } from '../db/D1DatabaseGateway.js';
import {
  GuestClaimConflictList,
  type RawGuestClaimConflictRow,
} from '../values/GuestClaimConflictList.js';
import { GuestClaimList } from '../values/GuestClaimList.js';
import { GuestClaimRecord, type RawGuestClaimRow } from '../values/GuestClaimRecord.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const SELECT_GUEST_CLAIM_COLUMNS = `c.CLAIM_REQUEST_ID,
       c.OWNER_USER_ID,
       c.GUEST_PLAYER_ID,
       c.TARGET_USER_ID,
       c.CLAIM_STATUS,
       c.REQUESTED_DATETIME,
       c.RESPONDED_DATETIME,
       c.LOCK_VERSION,
       g.PLAYER_NAME AS GUEST_PLAYER_NAME,
       ou.DISPLAY_NAME AS OWNER_DISPLAY_NAME,
       tu.DISPLAY_NAME AS TARGET_DISPLAY_NAME`;

const GUEST_CLAIM_FROM_JOINS = `FROM T_GUEST_CLAIM_REQUEST c
        INNER JOIN M_GUEST_PLAYER g
           ON g.OWNER_USER_ID = c.OWNER_USER_ID
          AND g.GUEST_PLAYER_ID = c.GUEST_PLAYER_ID
        INNER JOIN M_USER ou
           ON ou.USER_ID = c.OWNER_USER_ID
        INNER JOIN M_USER tu
           ON tu.USER_ID = c.TARGET_USER_ID`;

const PENDING_CLAIM_GUARD = `EXISTS (
  SELECT 1
    FROM T_GUEST_CLAIM_REQUEST cr
   WHERE cr.CLAIM_REQUEST_ID = ?
     AND cr.OWNER_USER_ID = ?
     AND cr.GUEST_PLAYER_ID = ?
     AND cr.TARGET_USER_ID = ?
     AND cr.CLAIM_STATUS = 'PENDING'
     AND cr.LOCK_VERSION = ?
)`;

const UNLINKED_GUEST_GUARD = `EXISTS (
  SELECT 1
    FROM M_GUEST_PLAYER gp
   WHERE gp.OWNER_USER_ID = ?
     AND gp.GUEST_PLAYER_ID = ?
     AND gp.LINKED_USER_ID IS NULL
)`;

const NO_CONFLICT_SESSION_GUARD = `NOT EXISTS (
  SELECT 1
    FROM T_GAME_SESSION cs
   INNER JOIN T_GAME_PARTICIPANT cg
      ON cg.GAME_SESSION_ID = cs.GAME_SESSION_ID
     AND cg.PARTICIPANT_TYPE = 'GUEST'
     AND cg.OWNER_USER_ID = ?
     AND cg.GUEST_PLAYER_ID = ?
   INNER JOIN T_GAME_PARTICIPANT cu
      ON cu.GAME_SESSION_ID = cs.GAME_SESSION_ID
     AND cu.PARTICIPANT_TYPE = 'USER'
     AND cu.USER_ID = ?
   WHERE cs.SESSION_STATUS = 'ACTIVE'
)`;

/**
 * 過去ゲスト一括引き継ぎ承認バッチの実行結果構造。
 */
export interface ApproveGuestClaimResult {
  readonly approved: boolean;
  readonly transferredSlotCount: number;
  readonly updatedSessionCount: number;
  readonly revokedInviteCount: number;
  readonly cancelledOtherClaimCount: number;
}

/**
 * T_GUEST_CLAIM_REQUEST テーブルの照会・作成・重複参加ガード検査・原子一括承認・拒否・取消を担うリポジトリクラス。
 */
export class GuestClaimRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する過去ゲスト引き継ぎ申請リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 自己が申請者または承認対象者となる過去ゲスト一括引き継ぎ申請一覧を GuestClaimList として返す。
   *
   * @param userId 対象ユーザー ID
   * @returns 引き継ぎ申請一覧クラス
   */
  async listByUser(userId: string): Promise<GuestClaimList> {
    const rows = await this.gateway.queryAll<RawGuestClaimRow>(
      `SELECT ${SELECT_GUEST_CLAIM_COLUMNS}
         ${GUEST_CLAIM_FROM_JOINS}
        WHERE c.OWNER_USER_ID = ?
           OR c.TARGET_USER_ID = ?
        ORDER BY c.REQUESTED_DATETIME DESC, c.CLAIM_REQUEST_ID ASC`,
      [userId, userId],
    );
    return new GuestClaimList(rows.map((row) => new GuestClaimRecord(row).toResponseItem()));
  }

  /**
   * 引き継ぎ申請 ID で 1 件取得する。不在時は null を返す。
   *
   * @param claimRequestId 引き継ぎ申請 ID
   * @returns 引き継ぎ申請レコードまたは null
   */
  async findById(claimRequestId: string): Promise<GuestClaimRecord | null> {
    const row = await this.gateway.queryFirst<RawGuestClaimRow>(
      `SELECT ${SELECT_GUEST_CLAIM_COLUMNS}
         ${GUEST_CLAIM_FROM_JOINS}
        WHERE c.CLAIM_REQUEST_ID = ?`,
      [claimRequestId],
    );
    if (row === null) {
      return null;
    }
    return new GuestClaimRecord(row);
  }

  /**
   * 同一（所有者・ゲスト・承認対象者）の PENDING 申請を検索する。不在時は null を返す。
   *
   * @param ownerUserId ゲスト所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @param targetUserId 承認対象ユーザー ID
   * @returns 既存 PENDING 申請または null
   */
  async findPendingDuplicate(
    ownerUserId: string,
    guestPlayerId: string,
    targetUserId: string,
  ): Promise<GuestClaimRecord | null> {
    const row = await this.gateway.queryFirst<RawGuestClaimRow>(
      `SELECT ${SELECT_GUEST_CLAIM_COLUMNS}
         ${GUEST_CLAIM_FROM_JOINS}
        WHERE c.OWNER_USER_ID = ?
          AND c.GUEST_PLAYER_ID = ?
          AND c.TARGET_USER_ID = ?
          AND c.CLAIM_STATUS = 'PENDING'`,
      [ownerUserId, guestPlayerId, targetUserId],
    );
    if (row === null) {
      return null;
    }
    return new GuestClaimRecord(row);
  }

  /**
   * 未引き継ぎゲストかつフレンド ACCEPTED の前提を同一 SQL 内で検証しつつ新規 PENDING 申請を登録する（STATE-T_GUEST_CLAIM_REQUEST-001）。
   *
   * @param input 申請作成パラメータ
   * @returns 登録確定時 true、前提競合または PENDING 重複時 false
   */
  async createPending(input: {
    readonly claimRequestId: string;
    readonly ownerUserId: string;
    readonly guestPlayerId: string;
    readonly targetUserId: string;
    readonly now: UtcTimestamp;
  }): Promise<boolean> {
    const nowIso = input.now.toIsoString();
    try {
      const result = await this.gateway.execute(
        `INSERT INTO T_GUEST_CLAIM_REQUEST (
           CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID,
           CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION,
           SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
         )
         SELECT ?, ?, ?, ?, 'PENDING', ?, NULL, 1, ?, ?
          WHERE EXISTS (
            SELECT 1
              FROM M_GUEST_PLAYER g
             WHERE g.OWNER_USER_ID = ?
               AND g.GUEST_PLAYER_ID = ?
               AND g.LINKED_USER_ID IS NULL
          )
            AND EXISTS (
              SELECT 1
                FROM T_FRIEND_RELATION f
               WHERE f.FRIEND_STATUS = 'ACCEPTED'
                 AND (
                   (f.REQUESTER_USER_ID = ? AND f.ADDRESSEE_USER_ID = ?)
                   OR (f.REQUESTER_USER_ID = ? AND f.ADDRESSEE_USER_ID = ?)
                 )
            )
            AND EXISTS (
              SELECT 1
                FROM M_USER u
               WHERE u.USER_ID = ?
                 AND u.USER_STATUS = 'ACTIVE'
            )`,
        [
          input.claimRequestId,
          input.ownerUserId,
          input.guestPlayerId,
          input.targetUserId,
          nowIso,
          nowIso,
          nowIso,
          input.ownerUserId,
          input.guestPlayerId,
          input.ownerUserId,
          input.targetUserId,
          input.targetUserId,
          input.ownerUserId,
          input.targetUserId,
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
   * 対象ゲストが参加する全 ACTIVE 対局のうち、承認者本人が既に別枠で参加している重複対局一覧を取得する（RULE-CLD-010）。
   *
   * @param ownerUserId ゲスト所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @param targetUserId 承認対象ユーザー ID
   * @returns 重複参加対局一覧クラス
   */
  async findConflictingActiveSessions(
    ownerUserId: string,
    guestPlayerId: string,
    targetUserId: string,
  ): Promise<GuestClaimConflictList> {
    const rows = await this.gateway.queryAll<RawGuestClaimConflictRow>(
      `SELECT s.GAME_SESSION_ID,
              s.GAME_DATE,
              pGuest.PARTICIPANT_SLOT_NO AS GUEST_SLOT_NO,
              pUser.PARTICIPANT_SLOT_NO AS EXISTING_USER_SLOT_NO
         FROM T_GAME_SESSION s
        INNER JOIN T_GAME_PARTICIPANT pGuest
           ON pGuest.GAME_SESSION_ID = s.GAME_SESSION_ID
          AND pGuest.PARTICIPANT_TYPE = 'GUEST'
          AND pGuest.OWNER_USER_ID = ?
          AND pGuest.GUEST_PLAYER_ID = ?
        INNER JOIN T_GAME_PARTICIPANT pUser
           ON pUser.GAME_SESSION_ID = s.GAME_SESSION_ID
          AND pUser.PARTICIPANT_TYPE = 'USER'
          AND pUser.USER_ID = ?
        WHERE s.SESSION_STATUS = 'ACTIVE'
        ORDER BY s.GAME_DATE DESC, s.GAME_SESSION_ID ASC`,
      [ownerUserId, guestPlayerId, targetUserId],
    );
    return new GuestClaimConflictList(rows);
  }

  /**
   * 対象ゲストが GUEST 枠として参加している全 ACTIVE 対局セッション ID 一覧を取得する。
   *
   * @param ownerUserId ゲスト所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @returns 対象 ACTIVE 対局セッション ID 一覧
   */
  async listTargetActiveSessionIds(
    ownerUserId: string,
    guestPlayerId: string,
  ): Promise<readonly string[]> {
    const rows = await this.gateway.queryAll<{ readonly GAME_SESSION_ID: string }>(
      `SELECT DISTINCT s.GAME_SESSION_ID
         FROM T_GAME_SESSION s
        INNER JOIN T_GAME_PARTICIPANT p
           ON p.GAME_SESSION_ID = s.GAME_SESSION_ID
          AND p.PARTICIPANT_TYPE = 'GUEST'
          AND p.OWNER_USER_ID = ?
          AND p.GUEST_PLAYER_ID = ?
        WHERE s.SESSION_STATUS = 'ACTIVE'
        ORDER BY s.GAME_SESSION_ID ASC`,
      [ownerUserId, guestPlayerId],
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
   * 過去ゲスト一括引き継ぎ承認を単一 D1 バッチトランザクションで原子実行する（STATE-T_GUEST_CLAIM_REQUEST-002）。
   * 付随 OPEN 招待の REVOKED 化・対象 ACTIVE 対局の SHARED 化＆LOCK_VERSION + 1・全対象スロット USER 化・
   * 同一ゲストの他 PENDING 申請 CANCELLED 化・M_GUEST_PLAYER 連携記録・本申請 APPROVED 化を一括実行する。
   *
   * @param input 承認実行パラメータ
   * @returns 承認成否および更新件数サマリ
   */
  async approveWithLock(input: {
    readonly claimRequestId: string;
    readonly ownerUserId: string;
    readonly guestPlayerId: string;
    readonly targetUserId: string;
    readonly expectedLockVersion: number;
    readonly now: UtcTimestamp;
  }): Promise<ApproveGuestClaimResult> {
    const nowIso = input.now.toIsoString();
    const { claimRequestId, ownerUserId, guestPlayerId, targetUserId, expectedLockVersion } = input;
    const claimGuardBindings = [
      claimRequestId,
      ownerUserId,
      guestPlayerId,
      targetUserId,
      expectedLockVersion,
    ];
    const guestGuardBindings = [ownerUserId, guestPlayerId];
    const conflictGuardBindings = [ownerUserId, guestPlayerId, targetUserId];

    const statements: SqlStatementInput[] = [
      // ① 対象 ACTIVE 対局の対象ゲスト枠に付随する OPEN 招待を REVOKED 化
      {
        sql: `UPDATE T_SESSION_INVITE
                 SET INVITE_STATUS = 'REVOKED',
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE ${PENDING_CLAIM_GUARD}
                 AND ${UNLINKED_GUEST_GUARD}
                 AND ${NO_CONFLICT_SESSION_GUARD}
                 AND INVITE_STATUS = 'OPEN'
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_PARTICIPANT p
                    INNER JOIN T_GAME_SESSION s
                       ON s.GAME_SESSION_ID = p.GAME_SESSION_ID
                    WHERE p.GAME_SESSION_ID = T_SESSION_INVITE.GAME_SESSION_ID
                      AND p.PARTICIPANT_SLOT_NO = T_SESSION_INVITE.PARTICIPANT_SLOT_NO
                      AND s.SESSION_STATUS = 'ACTIVE'
                      AND p.PARTICIPANT_TYPE = 'GUEST'
                      AND p.OWNER_USER_ID = ?
                      AND p.GUEST_PLAYER_ID = ?
                 )`,
        bindings: [
          nowIso,
          ...claimGuardBindings,
          ...guestGuardBindings,
          ...conflictGuardBindings,
          ownerUserId,
          guestPlayerId,
        ],
      },
      // ② 対象ゲスト参加の全 ACTIVE 対局を SHARED 化 ＆ LOCK_VERSION + 1
      {
        sql: `UPDATE T_GAME_SESSION
                 SET SHARE_SCOPE_TYPE = 'SHARED',
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE ${PENDING_CLAIM_GUARD}
                 AND ${UNLINKED_GUEST_GUARD}
                 AND ${NO_CONFLICT_SESSION_GUARD}
                 AND SESSION_STATUS = 'ACTIVE'
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_PARTICIPANT p
                    WHERE p.GAME_SESSION_ID = T_GAME_SESSION.GAME_SESSION_ID
                      AND p.PARTICIPANT_TYPE = 'GUEST'
                      AND p.OWNER_USER_ID = ?
                      AND p.GUEST_PLAYER_ID = ?
                 )`,
        bindings: [
          nowIso,
          ...claimGuardBindings,
          ...guestGuardBindings,
          ...conflictGuardBindings,
          ownerUserId,
          guestPlayerId,
        ],
      },
      // ③ 対象 ACTIVE 対局の対象ゲストスロットを USER 化
      {
        sql: `UPDATE T_GAME_PARTICIPANT
                 SET PARTICIPANT_TYPE = 'USER',
                     USER_ID = ?,
                     OWNER_USER_ID = NULL,
                     GUEST_PLAYER_ID = NULL,
                     SYS_UPDATED_DATETIME = ?
               WHERE ${PENDING_CLAIM_GUARD}
                 AND ${UNLINKED_GUEST_GUARD}
                 AND ${NO_CONFLICT_SESSION_GUARD}
                 AND PARTICIPANT_TYPE = 'GUEST'
                 AND OWNER_USER_ID = ?
                 AND GUEST_PLAYER_ID = ?
                 AND EXISTS (
                   SELECT 1
                     FROM T_GAME_SESSION s
                    WHERE s.GAME_SESSION_ID = T_GAME_PARTICIPANT.GAME_SESSION_ID
                      AND s.SESSION_STATUS = 'ACTIVE'
                 )`,
        bindings: [
          targetUserId,
          nowIso,
          ...claimGuardBindings,
          ...guestGuardBindings,
          ...conflictGuardBindings,
          ownerUserId,
          guestPlayerId,
        ],
      },
      // ④ 同一ゲストに対する他 PENDING 申請を CANCELLED 化
      {
        sql: `UPDATE T_GUEST_CLAIM_REQUEST
                 SET CLAIM_STATUS = 'CANCELLED',
                     RESPONDED_DATETIME = ?,
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE ${PENDING_CLAIM_GUARD}
                 AND ${UNLINKED_GUEST_GUARD}
                 AND ${NO_CONFLICT_SESSION_GUARD}
                 AND OWNER_USER_ID = ?
                 AND GUEST_PLAYER_ID = ?
                 AND CLAIM_STATUS = 'PENDING'
                 AND CLAIM_REQUEST_ID <> ?`,
        bindings: [
          nowIso,
          nowIso,
          ...claimGuardBindings,
          ...guestGuardBindings,
          ...conflictGuardBindings,
          ownerUserId,
          guestPlayerId,
          claimRequestId,
        ],
      },
      // ⑤ M_GUEST_PLAYER.LINKED_USER_ID / LINKED_DATETIME を更新
      {
        sql: `UPDATE M_GUEST_PLAYER
                 SET LINKED_USER_ID = ?,
                     LINKED_DATETIME = ?,
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE ${PENDING_CLAIM_GUARD}
                 AND ${NO_CONFLICT_SESSION_GUARD}
                 AND OWNER_USER_ID = ?
                 AND GUEST_PLAYER_ID = ?
                 AND LINKED_USER_ID IS NULL`,
        bindings: [
          targetUserId,
          nowIso,
          nowIso,
          ...claimGuardBindings,
          ...conflictGuardBindings,
          ownerUserId,
          guestPlayerId,
        ],
      },
      // ⑥ 本申請を APPROVED 化（⑤の確定を前提条件に含める）
      {
        sql: `UPDATE T_GUEST_CLAIM_REQUEST
                 SET CLAIM_STATUS = 'APPROVED',
                     RESPONDED_DATETIME = ?,
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE CLAIM_REQUEST_ID = ?
                 AND OWNER_USER_ID = ?
                 AND GUEST_PLAYER_ID = ?
                 AND TARGET_USER_ID = ?
                 AND CLAIM_STATUS = 'PENDING'
                 AND LOCK_VERSION = ?
                 AND EXISTS (
                   SELECT 1
                     FROM M_GUEST_PLAYER gp
                    WHERE gp.OWNER_USER_ID = ?
                      AND gp.GUEST_PLAYER_ID = ?
                      AND gp.LINKED_USER_ID = ?
                      AND gp.LINKED_DATETIME = ?
                 )`,
        bindings: [
          nowIso,
          nowIso,
          claimRequestId,
          ownerUserId,
          guestPlayerId,
          targetUserId,
          expectedLockVersion,
          ownerUserId,
          guestPlayerId,
          targetUserId,
          nowIso,
        ],
      },
    ];

    const results = await this.gateway.executeBatch(statements);
    const approveResult = results[5];
    return {
      approved: approveResult?.meta.changes === 1,
      revokedInviteCount: results[0]?.meta.changes ?? 0,
      updatedSessionCount: results[1]?.meta.changes ?? 0,
      transferredSlotCount: results[2]?.meta.changes ?? 0,
      cancelledOtherClaimCount: results[3]?.meta.changes ?? 0,
    };
  }

  /**
   * 承認対象者本人による PENDING → REJECTED の拒否遷移を楽観ロック付きで実行する（STATE-T_GUEST_CLAIM_REQUEST-003）。
   *
   * @param claimRequestId 引き継ぎ申請 ID
   * @param targetUserId 承認対象ユーザー ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now 応答日時（UTC）
   * @returns 更新成功時は true、競合時は false
   */
  async rejectWithLock(
    claimRequestId: string,
    targetUserId: string,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_GUEST_CLAIM_REQUEST
          SET CLAIM_STATUS = 'REJECTED',
              RESPONDED_DATETIME = ?,
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE CLAIM_REQUEST_ID = ?
          AND TARGET_USER_ID = ?
          AND CLAIM_STATUS = 'PENDING'
          AND LOCK_VERSION = ?`,
      [nowIso, nowIso, claimRequestId, targetUserId, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }

  /**
   * 申請者本人による PENDING → CANCELLED の取消遷移を楽観ロック付きで実行する（STATE-T_GUEST_CLAIM_REQUEST-004）。
   *
   * @param claimRequestId 引き継ぎ申請 ID
   * @param ownerUserId 申請者（ゲスト所有）ユーザー ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now 応答日時（UTC）
   * @returns 更新成功時は true、競合時は false
   */
  async cancelWithLock(
    claimRequestId: string,
    ownerUserId: string,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_GUEST_CLAIM_REQUEST
          SET CLAIM_STATUS = 'CANCELLED',
              RESPONDED_DATETIME = ?,
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE CLAIM_REQUEST_ID = ?
          AND OWNER_USER_ID = ?
          AND CLAIM_STATUS = 'PENDING'
          AND LOCK_VERSION = ?`,
      [nowIso, nowIso, claimRequestId, ownerUserId, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }
}
