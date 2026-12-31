import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { DisplayName } from '../values/DisplayName.js';
import {
  type GuestPlayerItem,
  GuestPlayerRecord,
  type RawGuestPlayerRow,
} from '../values/GuestPlayerRecord.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const SELECT_GUEST_COLUMNS =
  'GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION';

/**
 * ゲストプレイヤーへの外部テーブル参照状態構造。
 */
export interface GuestReferenceStatus {
  readonly referencedByParticipant: boolean;
  readonly referencedByClaimRequest: boolean;
}

/**
 * M_GUEST_PLAYER テーブルの永続化アクセスと参照整合性検査を担うリポジトリクラス。
 */
export class GuestPlayerRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持するゲスト台帳リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 指定ユーザーが所有するゲスト台帳一覧を登録日時昇順で取得する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @returns ゲスト台帳一覧
   */
  async listByOwner(ownerUserId: string): Promise<GuestPlayerItem[]> {
    const rows = await this.gateway.queryAll<RawGuestPlayerRow>(
      `SELECT ${SELECT_GUEST_COLUMNS}
         FROM M_GUEST_PLAYER
        WHERE OWNER_USER_ID = ?
        ORDER BY SYS_CREATED_DATETIME ASC, GUEST_PLAYER_ID ASC`,
      [ownerUserId],
    );
    const items: GuestPlayerItem[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      items.push(new GuestPlayerRecord(rows[i]!).toResponseItem());
    }
    return items;
  }

  /**
   * 所有者ユーザー ID とゲストプレイヤー ID の複合主キーで1件取得する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @returns ゲストレコード（不在時は null）
   */
  async findById(ownerUserId: string, guestPlayerId: string): Promise<GuestPlayerItem | null> {
    const row = await this.gateway.queryFirst<RawGuestPlayerRow>(
      `SELECT ${SELECT_GUEST_COLUMNS}
         FROM M_GUEST_PLAYER
        WHERE OWNER_USER_ID = ?
          AND GUEST_PLAYER_ID = ?`,
      [ownerUserId, guestPlayerId],
    );
    if (row === null) {
      return null;
    }
    return new GuestPlayerRecord(row).toResponseItem();
  }

  /**
   * ゲスト台帳へ新規レコードを1件登録する。所有者内の ID または名前重複時は 409 Conflict を送出する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @param playerName 検証済み表示名
   * @param now 登録基準 UTC 日時
   * @returns 作成されたゲストレコード
   */
  async create(
    ownerUserId: string,
    guestPlayerId: string,
    playerName: DisplayName,
    now: UtcTimestamp,
  ): Promise<GuestPlayerItem> {
    const nowIso = now.toIsoString();
    const validatedName = playerName.toString();
    try {
      await this.gateway.execute(
        `INSERT INTO M_GUEST_PLAYER (
           OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME,
           LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION,
           SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
         ) VALUES (?, ?, ?, NULL, NULL, 1, ?, ?)`,
        [ownerUserId, guestPlayerId, validatedName, nowIso, nowIso],
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
        if (message.includes('M_GUEST_PLAYER.PLAYER_NAME')) {
          throw new ApiError(
            409,
            'GUEST_NAME_ALREADY_EXISTS',
            '同じ名前のゲストが既に登録されています。',
          );
        }
        throw new ApiError(
          409,
          'GUEST_ID_ALREADY_EXISTS',
          '同じ ID のゲストが既に登録されています。',
        );
      }
      throw error;
    }
    return {
      guestPlayerId,
      playerName: validatedName,
      linkedUserId: null,
      linkedDatetime: null,
      lockVersion: 1,
    };
  }

  /**
   * 楽観ロック（LOCK_VERSION）でゲスト名を更新する。所有者内の同名重複時は 409 Conflict を送出する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @param playerName 検証済み表示名
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @param now 更新基準 UTC 日時
   * @returns 更新成功時は true、対象不在またはバージョン不一致時は false
   */
  async updateNameWithLock(
    ownerUserId: string,
    guestPlayerId: string,
    playerName: DisplayName,
    baseVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    try {
      const result = await this.gateway.execute(
        `UPDATE M_GUEST_PLAYER
            SET PLAYER_NAME = ?,
                LOCK_VERSION = LOCK_VERSION + 1,
                SYS_UPDATED_DATETIME = ?
          WHERE OWNER_USER_ID = ?
            AND GUEST_PLAYER_ID = ?
            AND LOCK_VERSION = ?`,
        [playerName.toString(), now.toIsoString(), ownerUserId, guestPlayerId, baseVersion],
      );
      return result.meta.changes === 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE')) {
        throw new ApiError(
          409,
          'GUEST_NAME_ALREADY_EXISTS',
          '同じ名前のゲストが既に登録されています。',
        );
      }
      throw error;
    }
  }

  /**
   * 指定ゲストが T_GAME_PARTICIPANT または T_GUEST_CLAIM_REQUEST から参照されているかを検査する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @returns 外部参照状態
   */
  async findReferenceStatus(
    ownerUserId: string,
    guestPlayerId: string,
  ): Promise<GuestReferenceStatus> {
    const row = await this.gateway.queryFirst<{
      HAS_PARTICIPANT_REF: number;
      HAS_CLAIM_REF: number;
    }>(
      `SELECT
         EXISTS (
           SELECT 1
             FROM T_GAME_PARTICIPANT
            WHERE OWNER_USER_ID = ?
              AND GUEST_PLAYER_ID = ?
         ) AS HAS_PARTICIPANT_REF,
         EXISTS (
           SELECT 1
             FROM T_GUEST_CLAIM_REQUEST
            WHERE OWNER_USER_ID = ?
              AND GUEST_PLAYER_ID = ?
         ) AS HAS_CLAIM_REF`,
      [ownerUserId, guestPlayerId, ownerUserId, guestPlayerId],
    );
    return {
      referencedByParticipant: row?.HAS_PARTICIPANT_REF === 1,
      referencedByClaimRequest: row?.HAS_CLAIM_REF === 1,
    };
  }

  /**
   * 楽観ロック条件付きでゲスト台帳レコードを物理削除する。外部キー参照が残存する場合は 409 Conflict を送出する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param guestPlayerId ゲストプレイヤー ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @returns 削除成功時は true、対象不在またはバージョン不一致時は false
   */
  async deleteWithLock(
    ownerUserId: string,
    guestPlayerId: string,
    expectedLockVersion: number,
  ): Promise<boolean> {
    try {
      const result = await this.gateway.execute(
        `DELETE FROM M_GUEST_PLAYER
          WHERE OWNER_USER_ID = ?
            AND GUEST_PLAYER_ID = ?
            AND LOCK_VERSION = ?`,
        [ownerUserId, guestPlayerId, expectedLockVersion],
      );
      return result.meta.changes === 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('FOREIGN KEY')) {
        throw new ApiError(
          409,
          'GUEST_IN_USE',
          '対局または引き継ぎ申請から参照されているゲストは削除できません。',
        );
      }
      throw error;
    }
  }
}
