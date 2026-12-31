import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { FriendRelationList } from '../values/FriendRelationList.js';
import { GuestClaimList } from '../values/GuestClaimList.js';
import type { InitialUploadPayload } from '../values/InitialUploadPayload.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

/**
 * 初回ローカル統合（initial-upload）および初期一括取得用のフレンド・引き継ぎ申請照会を担うリポジトリクラス。
 */
export class SyncRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する同期リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 検証済み初回ローカルデータ一式を単一 D1 バッチトランザクションで一括登録する。
   *
   * @param ownerUserId ログイン本人ユーザー ID
   * @param payload 検証済み初回アップロードペイロード
   * @param now 登録基準 UTC 日時
   */
  async persistInitialUpload(
    ownerUserId: string,
    payload: InitialUploadPayload,
    now: UtcTimestamp,
  ): Promise<void> {
    const statements = payload.buildInsertStatements(ownerUserId, now);
    if (statements.length === 0) {
      return;
    }
    try {
      await this.gateway.executeBatch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
        throw new ApiError(
          409,
          'INITIAL_UPLOAD_CONFLICT',
          '既に登録済みのデータと ID または名前が競合しました。',
        );
      }
      throw error;
    }
  }

  /**
   * 自己が関与するフレンド関係一覧を相手プロフィール結合で取得し、FriendRelationList として返す。
   *
   * @param userId 対象ユーザー ID
   * @returns フレンド関係一覧クラス
   */
  async listFriendsByUser(userId: string): Promise<FriendRelationList> {
    const rows = await this.gateway.queryAll<{
      REQUESTER_USER_ID: string;
      ADDRESSEE_USER_ID: string;
      FRIEND_STATUS: string;
      BLOCKED_BY_USER_ID: string | null;
      REQUESTED_DATETIME: string;
      RESPONDED_DATETIME: string | null;
      LOCK_VERSION: number;
      COUNTERPART_USER_ID: string;
      COUNTERPART_FRIEND_CODE: string;
      COUNTERPART_DISPLAY_NAME: string;
      COUNTERPART_USER_STATUS: string;
    }>(
      `SELECT f.REQUESTER_USER_ID, f.ADDRESSEE_USER_ID, f.FRIEND_STATUS,
              f.BLOCKED_BY_USER_ID, f.REQUESTED_DATETIME, f.RESPONDED_DATETIME, f.LOCK_VERSION,
              u.USER_ID AS COUNTERPART_USER_ID,
              u.FRIEND_CODE AS COUNTERPART_FRIEND_CODE,
              u.DISPLAY_NAME AS COUNTERPART_DISPLAY_NAME,
              u.USER_STATUS AS COUNTERPART_USER_STATUS
         FROM T_FRIEND_RELATION f
        INNER JOIN M_USER u
           ON u.USER_ID = CASE
             WHEN f.REQUESTER_USER_ID = ? THEN f.ADDRESSEE_USER_ID
             ELSE f.REQUESTER_USER_ID
           END
        WHERE f.REQUESTER_USER_ID = ?
           OR f.ADDRESSEE_USER_ID = ?
        ORDER BY f.REQUESTED_DATETIME DESC`,
      [userId, userId, userId],
    );
    return new FriendRelationList(
      rows.map((row) => ({
        requesterUserId: row.REQUESTER_USER_ID,
        addresseeUserId: row.ADDRESSEE_USER_ID,
        friendStatus: row.FRIEND_STATUS,
        blockedByUserId: row.BLOCKED_BY_USER_ID,
        requestedDatetime: row.REQUESTED_DATETIME,
        respondedDatetime: row.RESPONDED_DATETIME,
        lockVersion: row.LOCK_VERSION,
        counterpartUser: {
          userId: row.COUNTERPART_USER_ID,
          friendCode: row.COUNTERPART_FRIEND_CODE,
          displayName: row.COUNTERPART_DISPLAY_NAME,
          userStatus: row.COUNTERPART_USER_STATUS,
        },
      })),
    );
  }

  /**
   * 自己が申請者または承認対象者となる過去ゲスト一括引き継ぎ申請一覧を GuestClaimList として返す。
   *
   * @param userId 対象ユーザー ID
   * @returns 引き継ぎ申請一覧クラス
   */
  async listGuestClaimsByUser(userId: string): Promise<GuestClaimList> {
    const rows = await this.gateway.queryAll<{
      CLAIM_REQUEST_ID: string;
      OWNER_USER_ID: string;
      GUEST_PLAYER_ID: string;
      TARGET_USER_ID: string;
      CLAIM_STATUS: string;
      REQUESTED_DATETIME: string;
      RESPONDED_DATETIME: string | null;
      LOCK_VERSION: number;
    }>(
      `SELECT CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID,
              CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION
         FROM T_GUEST_CLAIM_REQUEST
        WHERE OWNER_USER_ID = ?
           OR TARGET_USER_ID = ?
        ORDER BY REQUESTED_DATETIME DESC, CLAIM_REQUEST_ID ASC`,
      [userId, userId],
    );
    return new GuestClaimList(
      rows.map((row) => ({
        claimRequestId: row.CLAIM_REQUEST_ID,
        ownerUserId: row.OWNER_USER_ID,
        guestPlayerId: row.GUEST_PLAYER_ID,
        targetUserId: row.TARGET_USER_ID,
        claimStatus: row.CLAIM_STATUS,
        requestedDatetime: row.REQUESTED_DATETIME,
        respondedDatetime: row.RESPONDED_DATETIME,
        lockVersion: row.LOCK_VERSION,
      })),
    );
  }
}
