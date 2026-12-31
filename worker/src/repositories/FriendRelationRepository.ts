import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import type { DisplayName } from '../values/DisplayName.js';
import { FriendRelationList } from '../values/FriendRelationList.js';
import {
  type FriendAliasOwnerSide,
  FriendRelationRecord,
  type RawFriendRelationRow,
} from '../values/FriendRelationRecord.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const SELECT_FRIEND_RELATION_COLUMNS = `f.REQUESTER_USER_ID,
       f.ADDRESSEE_USER_ID,
       f.FRIEND_STATUS,
       f.BLOCKED_BY_USER_ID,
       f.REQUESTED_DATETIME,
       f.RESPONDED_DATETIME,
       CASE
         WHEN f.REQUESTER_USER_ID = ? THEN f.REQUESTER_ALIAS_NAME
         WHEN f.ADDRESSEE_USER_ID = ? THEN f.ADDRESSEE_ALIAS_NAME
         ELSE NULL
       END AS COUNTERPART_ALIAS_NAME,
       f.LOCK_VERSION,
       u.USER_ID AS COUNTERPART_USER_ID,
       u.FRIEND_CODE AS COUNTERPART_FRIEND_CODE,
       u.DISPLAY_NAME AS COUNTERPART_DISPLAY_NAME,
       u.USER_STATUS AS COUNTERPART_USER_STATUS`;

/**
 * ACCEPTED 状態からのブロック＋引き継ぎ申請連動取消の実行結果構造。
 */
export interface BlockAcceptedResult {
  readonly blocked: boolean;
  readonly cancelledGuestClaimCount: number;
}

/**
 * T_FRIEND_RELATION テーブルの照会・状態遷移・ブロック連動取消トランザクションを担うリポジトリクラス。
 */
export class FriendRelationRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持するフレンド関係リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 指定ユーザーが関与する全フレンド関係を相手プロフィール結合で取得し、FriendRelationList として返す。
   *
   * @param userId 対象ユーザー ID
   * @returns フレンド関係一覧クラス
   */
  async listByUser(userId: string): Promise<FriendRelationList> {
    const rows = await this.gateway.queryAll<RawFriendRelationRow>(
      `SELECT ${SELECT_FRIEND_RELATION_COLUMNS}
         FROM T_FRIEND_RELATION f
        INNER JOIN M_USER u
           ON u.USER_ID = CASE
             WHEN f.REQUESTER_USER_ID = ? THEN f.ADDRESSEE_USER_ID
             ELSE f.REQUESTER_USER_ID
           END
        WHERE (f.REQUESTER_USER_ID = ? OR f.ADDRESSEE_USER_ID = ?)
          AND NOT (f.FRIEND_STATUS = 'BLOCKED' AND f.BLOCKED_BY_USER_ID <> ?)
        ORDER BY f.REQUESTED_DATETIME DESC, f.REQUESTER_USER_ID ASC, f.ADDRESSEE_USER_ID ASC`,
      [userId, userId, userId, userId, userId, userId],
    );
    return new FriendRelationList(
      rows.map((row) => new FriendRelationRecord(row).toResponseItem()),
    );
  }

  /**
   * 二者間（順方向・逆方向いずれか）のフレンド関係を閲覧者視点の相手プロフィール結合で1件取得する。
   *
   * @param viewerUserId 閲覧・操作を実行するユーザー ID
   * @param counterpartUserId 相手ユーザー ID
   * @returns フレンド関係レコード（不在時は null）
   */
  async findBetweenUsers(
    viewerUserId: string,
    counterpartUserId: string,
  ): Promise<FriendRelationRecord | null> {
    const row = await this.gateway.queryFirst<RawFriendRelationRow>(
      `SELECT ${SELECT_FRIEND_RELATION_COLUMNS}
         FROM T_FRIEND_RELATION f
        INNER JOIN M_USER u
           ON u.USER_ID = CASE
             WHEN f.REQUESTER_USER_ID = ? THEN f.ADDRESSEE_USER_ID
             ELSE f.REQUESTER_USER_ID
           END
        WHERE (f.REQUESTER_USER_ID = ? AND f.ADDRESSEE_USER_ID = ?)
           OR (f.REQUESTER_USER_ID = ? AND f.ADDRESSEE_USER_ID = ?)`,
      [
        viewerUserId,
        viewerUserId,
        viewerUserId,
        viewerUserId,
        counterpartUserId,
        counterpartUserId,
        viewerUserId,
      ],
    );
    if (row === null) {
      return null;
    }
    return new FriendRelationRecord(row);
  }

  /**
   * 逆方向を含む既存ペアが不在であることを同一 SQL 内で検査し、新規 PENDING フレンド申請を登録する（STATE-T_FRIEND_RELATION-001）。
   *
   * @param requesterUserId 申請元ユーザー ID
   * @param addresseeUserId 申請先ユーザー ID
   * @param now 申請日時（UTC）
   * @returns 新規登録が確定した場合 true、既存ペア競合時は false
   */
  async createPendingIfAbsent(
    requesterUserId: string,
    addresseeUserId: string,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    try {
      const result = await this.gateway.execute(
        `INSERT INTO T_FRIEND_RELATION (
           REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID,
           REQUESTED_DATETIME, RESPONDED_DATETIME, REQUESTER_ALIAS_NAME, ADDRESSEE_ALIAS_NAME,
           LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
         )
         SELECT ?, ?, 'PENDING', NULL, ?, NULL, NULL, NULL, 1, ?, ?
          WHERE NOT EXISTS (
            SELECT 1
              FROM T_FRIEND_RELATION
             WHERE (REQUESTER_USER_ID = ? AND ADDRESSEE_USER_ID = ?)
                OR (REQUESTER_USER_ID = ? AND ADDRESSEE_USER_ID = ?)
          )`,
        [
          requesterUserId,
          addresseeUserId,
          nowIso,
          nowIso,
          nowIso,
          requesterUserId,
          addresseeUserId,
          addresseeUserId,
          requesterUserId,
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
   * 元申請元からの REJECTED → PENDING 再申請を楽観ロック付きで行更新する（STATE-T_FRIEND_RELATION-006 同方向）。
   *
   * @param requesterUserId 申請元ユーザー ID
   * @param addresseeUserId 申請先ユーザー ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now 再申請日時（UTC）
   * @returns 更新成功時は true、競合時は false
   */
  async reapplySameDirectionWithLock(
    requesterUserId: string,
    addresseeUserId: string,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_FRIEND_RELATION
          SET FRIEND_STATUS = 'PENDING',
              BLOCKED_BY_USER_ID = NULL,
              REQUESTED_DATETIME = ?,
              RESPONDED_DATETIME = NULL,
              REQUESTER_ALIAS_NAME = NULL,
              ADDRESSEE_ALIAS_NAME = NULL,
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE REQUESTER_USER_ID = ?
          AND ADDRESSEE_USER_ID = ?
          AND FRIEND_STATUS = 'REJECTED'
          AND LOCK_VERSION = ?`,
      [nowIso, nowIso, requesterUserId, addresseeUserId, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }

  /**
   * 元申請先（逆方向）からの REJECTED → PENDING 再申請を単一 D1 バッチトランザクションで原子実行する（STATE-T_FRIEND_RELATION-006 逆方向）。
   *
   * @param oldRequesterUserId 既存 REJECTED 行の申請元ユーザー ID（今回の申請先）
   * @param oldAddresseeUserId 既存 REJECTED 行の申請先ユーザー ID（今回の申請元）
   * @param expectedLockVersion 既存 REJECTED 行の期待楽観ロックバージョン
   * @param now 再申請日時（UTC）
   * @returns 既存削除＋新規登録が確定した場合 true、競合時は false
   */
  async reapplyReverseDirectionWithLock(
    oldRequesterUserId: string,
    oldAddresseeUserId: string,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const newRequesterUserId = oldAddresseeUserId;
    const newAddresseeUserId = oldRequesterUserId;
    try {
      const results = await this.gateway.executeBatch([
        {
          sql: `INSERT INTO T_FRIEND_RELATION (
                  REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID,
                  REQUESTED_DATETIME, RESPONDED_DATETIME, REQUESTER_ALIAS_NAME, ADDRESSEE_ALIAS_NAME,
                  LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
                )
                SELECT ?, ?, 'PENDING', NULL, ?, NULL, NULL, NULL, 1, ?, ?
                 WHERE EXISTS (
                   SELECT 1
                     FROM T_FRIEND_RELATION
                    WHERE REQUESTER_USER_ID = ?
                      AND ADDRESSEE_USER_ID = ?
                      AND FRIEND_STATUS = 'REJECTED'
                      AND LOCK_VERSION = ?
                 )
                   AND NOT EXISTS (
                     SELECT 1
                       FROM T_FRIEND_RELATION
                      WHERE REQUESTER_USER_ID = ?
                        AND ADDRESSEE_USER_ID = ?
                   )`,
          bindings: [
            newRequesterUserId,
            newAddresseeUserId,
            nowIso,
            nowIso,
            nowIso,
            oldRequesterUserId,
            oldAddresseeUserId,
            expectedLockVersion,
            newRequesterUserId,
            newAddresseeUserId,
          ],
        },
        {
          sql: `DELETE FROM T_FRIEND_RELATION
                 WHERE REQUESTER_USER_ID = ?
                   AND ADDRESSEE_USER_ID = ?
                   AND FRIEND_STATUS = 'REJECTED'
                   AND LOCK_VERSION = ?
                   AND EXISTS (
                     SELECT 1
                       FROM T_FRIEND_RELATION
                      WHERE REQUESTER_USER_ID = ?
                        AND ADDRESSEE_USER_ID = ?
                        AND FRIEND_STATUS = 'PENDING'
                        AND LOCK_VERSION = 1
                   )`,
          bindings: [
            oldRequesterUserId,
            oldAddresseeUserId,
            expectedLockVersion,
            newRequesterUserId,
            newAddresseeUserId,
          ],
        },
      ]);
      const insertResult = results[0];
      const deleteResult = results[1];
      return insertResult?.meta.changes === 1 && deleteResult?.meta.changes === 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
        return false;
      }
      throw error;
    }
  }

  /**
   * 申請先本人による PENDING → ACCEPTED / REJECTED の状態遷移を楽観ロック付きで実行する（STATE-T_FRIEND_RELATION-002 / 003）。
   *
   * @param requesterUserId 申請元ユーザー ID
   * @param addresseeUserId 申請先ユーザー ID
   * @param nextStatus 遷移先状態（ACCEPTED または REJECTED）
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now 応答日時（UTC）
   * @returns 更新成功時は true、競合時は false
   */
  async respondPendingWithLock(
    requesterUserId: string,
    addresseeUserId: string,
    nextStatus: 'ACCEPTED' | 'REJECTED',
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_FRIEND_RELATION
          SET FRIEND_STATUS = ?,
              BLOCKED_BY_USER_ID = NULL,
              RESPONDED_DATETIME = ?,
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE REQUESTER_USER_ID = ?
          AND ADDRESSEE_USER_ID = ?
          AND FRIEND_STATUS = 'PENDING'
          AND LOCK_VERSION = ?`,
      [nextStatus, nowIso, nowIso, requesterUserId, addresseeUserId, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }

  /**
   * 申請取り下げ（PENDING）またはフレンド解除（ACCEPTED）としてレコードを楽観ロック付きで物理削除する。
   *
   * @param requesterUserId 申請元ユーザー ID
   * @param addresseeUserId 申請先ユーザー ID
   * @param expectedStatus 前提状態（PENDING または ACCEPTED）
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @returns 物理削除成功時は true、競合または不在時は false
   */
  async deleteWithLock(
    requesterUserId: string,
    addresseeUserId: string,
    expectedStatus: 'PENDING' | 'ACCEPTED',
    expectedLockVersion: number,
  ): Promise<boolean> {
    const result = await this.gateway.execute(
      `DELETE FROM T_FRIEND_RELATION
        WHERE REQUESTER_USER_ID = ?
          AND ADDRESSEE_USER_ID = ?
          AND FRIEND_STATUS = ?
          AND LOCK_VERSION = ?`,
      [requesterUserId, addresseeUserId, expectedStatus, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }

  /**
   * 申請先本人による PENDING → BLOCKED のブロック遷移を楽観ロック付きで実行する（STATE-T_FRIEND_RELATION-004）。
   *
   * @param requesterUserId 申請元ユーザー ID
   * @param addresseeUserId 申請先ユーザー ID
   * @param blockedByUserId ブロック実行者ユーザー ID（申請先本人）
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now ブロック日時（UTC）
   * @returns 更新成功時は true、競合時は false
   */
  async blockPendingWithLock(
    requesterUserId: string,
    addresseeUserId: string,
    blockedByUserId: string,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_FRIEND_RELATION
          SET FRIEND_STATUS = 'BLOCKED',
              BLOCKED_BY_USER_ID = ?,
              RESPONDED_DATETIME = ?,
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE REQUESTER_USER_ID = ?
          AND ADDRESSEE_USER_ID = ?
          AND FRIEND_STATUS = 'PENDING'
          AND LOCK_VERSION = ?`,
      [blockedByUserId, nowIso, nowIso, requesterUserId, addresseeUserId, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }

  /**
   * ACCEPTED → BLOCKED のブロック遷移と二者間 PENDING 引き継ぎ申請の CANCELLED 連動更新を単一 D1 バッチトランザクションで原子実行する（STATE-T_FRIEND_RELATION-005 / STATE-T_GUEST_CLAIM_REQUEST-004）。
   *
   * @param requesterUserId 申請元ユーザー ID
   * @param addresseeUserId 申請先ユーザー ID
   * @param blockedByUserId ブロック実行者ユーザー ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now ブロック日時（UTC）
   * @returns ブロック成否と連動取消された引き継ぎ申請件数
   */
  async blockAcceptedAndCancelClaimsWithLock(
    requesterUserId: string,
    addresseeUserId: string,
    blockedByUserId: string,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<BlockAcceptedResult> {
    const nowIso = now.toIsoString();
    const results = await this.gateway.executeBatch([
      {
        sql: `UPDATE T_GUEST_CLAIM_REQUEST
                 SET CLAIM_STATUS = 'CANCELLED',
                     RESPONDED_DATETIME = ?,
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE CLAIM_STATUS = 'PENDING'
                 AND (
                   (OWNER_USER_ID = ? AND TARGET_USER_ID = ?)
                   OR (OWNER_USER_ID = ? AND TARGET_USER_ID = ?)
                 )
                 AND EXISTS (
                   SELECT 1
                     FROM T_FRIEND_RELATION
                    WHERE REQUESTER_USER_ID = ?
                      AND ADDRESSEE_USER_ID = ?
                      AND FRIEND_STATUS = 'ACCEPTED'
                      AND LOCK_VERSION = ?
                 )`,
        bindings: [
          nowIso,
          nowIso,
          requesterUserId,
          addresseeUserId,
          addresseeUserId,
          requesterUserId,
          requesterUserId,
          addresseeUserId,
          expectedLockVersion,
        ],
      },
      {
        sql: `UPDATE T_FRIEND_RELATION
                 SET FRIEND_STATUS = 'BLOCKED',
                     BLOCKED_BY_USER_ID = ?,
                     RESPONDED_DATETIME = ?,
                     REQUESTER_ALIAS_NAME = NULL,
                     ADDRESSEE_ALIAS_NAME = NULL,
                     LOCK_VERSION = LOCK_VERSION + 1,
                     SYS_UPDATED_DATETIME = ?
               WHERE REQUESTER_USER_ID = ?
                 AND ADDRESSEE_USER_ID = ?
                 AND FRIEND_STATUS = 'ACCEPTED'
                 AND LOCK_VERSION = ?`,
        bindings: [
          blockedByUserId,
          nowIso,
          nowIso,
          requesterUserId,
          addresseeUserId,
          expectedLockVersion,
        ],
      },
    ]);
    const cancelClaimsResult = results[0];
    const blockRelationResult = results[1];
    return {
      blocked: blockRelationResult?.meta.changes === 1,
      cancelledGuestClaimCount: cancelClaimsResult?.meta.changes ?? 0,
    };
  }

  /**
   * ブロック実行者本人による BLOCKED → REJECTED のブロック解除を楽観ロック付きで実行する（STATE-T_FRIEND_RELATION-007）。
   *
   * @param requesterUserId 申請元ユーザー ID
   * @param addresseeUserId 申請先ユーザー ID
   * @param blockedByUserId ブロック実行者本人ユーザー ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now ブロック解除日時（UTC）
   * @returns 更新成功時は true、競合時は false
   */
  async unblockWithLock(
    requesterUserId: string,
    addresseeUserId: string,
    blockedByUserId: string,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_FRIEND_RELATION
          SET FRIEND_STATUS = 'REJECTED',
              BLOCKED_BY_USER_ID = NULL,
              RESPONDED_DATETIME = ?,
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE REQUESTER_USER_ID = ?
          AND ADDRESSEE_USER_ID = ?
          AND FRIEND_STATUS = 'BLOCKED'
          AND BLOCKED_BY_USER_ID = ?
          AND LOCK_VERSION = ?`,
      [nowIso, nowIso, requesterUserId, addresseeUserId, blockedByUserId, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }

  /**
   * ACCEPTED 状態のフレンド関係について、操作者本人の別名カラム（REQUESTER_ALIAS_NAME または ADDRESSEE_ALIAS_NAME）のみを楽観ロック付きで更新する（STATE-T_FRIEND_RELATION-012）。
   *
   * @param requesterUserId 申請元ユーザー ID
   * @param addresseeUserId 申請先ユーザー ID
   * @param ownerSide 更新対象側（REQUESTER または ADDRESSEE）
   * @param aliasName 設定する別名（解除時は null）
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @param now 更新日時（UTC）
   * @returns 更新成功時は true、競合または状態不一致時は false
   */
  async updateAliasWithLock(
    requesterUserId: string,
    addresseeUserId: string,
    ownerSide: FriendAliasOwnerSide,
    aliasName: DisplayName | null,
    expectedLockVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const nowIso = now.toIsoString();
    const aliasValue = aliasName === null ? null : aliasName.toString();
    const sql =
      ownerSide === 'REQUESTER'
        ? `UPDATE T_FRIEND_RELATION
              SET REQUESTER_ALIAS_NAME = ?,
                  LOCK_VERSION = LOCK_VERSION + 1,
                  SYS_UPDATED_DATETIME = ?
            WHERE REQUESTER_USER_ID = ?
              AND ADDRESSEE_USER_ID = ?
              AND FRIEND_STATUS = 'ACCEPTED'
              AND LOCK_VERSION = ?`
        : `UPDATE T_FRIEND_RELATION
              SET ADDRESSEE_ALIAS_NAME = ?,
                  LOCK_VERSION = LOCK_VERSION + 1,
                  SYS_UPDATED_DATETIME = ?
            WHERE REQUESTER_USER_ID = ?
              AND ADDRESSEE_USER_ID = ?
              AND FRIEND_STATUS = 'ACCEPTED'
              AND LOCK_VERSION = ?`;
    const result = await this.gateway.execute(sql, [
      aliasValue,
      nowIso,
      requesterUserId,
      addresseeUserId,
      expectedLockVersion,
    ]);
    return result.meta.changes === 1;
  }
}
