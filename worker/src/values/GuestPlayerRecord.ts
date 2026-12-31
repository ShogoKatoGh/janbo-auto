/**
 * M_GUEST_PLAYER テーブルのクエリ結果行構造。
 */
export interface RawGuestPlayerRow {
  readonly GUEST_PLAYER_ID: string;
  readonly PLAYER_NAME: string;
  readonly LINKED_USER_ID: string | null;
  readonly LINKED_DATETIME: string | null;
  readonly LOCK_VERSION: number;
}

/**
 * ゲスト台帳 API および bootstrap 応答共通のゲスト1件レコード構造。
 */
export interface GuestPlayerItem {
  readonly guestPlayerId: string;
  readonly playerName: string;
  readonly linkedUserId: string | null;
  readonly linkedDatetime: string | null;
  readonly lockVersion: number;
}

/**
 * M_GUEST_PLAYER の永続レコード1件を保持し、API 応答構造への変換を担う物クラス。
 */
export class GuestPlayerRecord {
  readonly guestPlayerId: string;
  readonly playerName: string;
  readonly linkedUserId: string | null;
  readonly linkedDatetime: string | null;
  readonly lockVersion: number;

  /**
   * D1 クエリ結果行からゲスト台帳レコードを生成する。
   *
   * @param row M_GUEST_PLAYER クエリ結果行
   */
  constructor(row: RawGuestPlayerRow) {
    this.guestPlayerId = row.GUEST_PLAYER_ID;
    this.playerName = row.PLAYER_NAME;
    this.linkedUserId = row.LINKED_USER_ID;
    this.linkedDatetime = row.LINKED_DATETIME;
    this.lockVersion = row.LOCK_VERSION;
  }

  /**
   * ゲスト台帳 API・bootstrap 共通の応答項目オブジェクトを返す。
   *
   * @returns ゲスト1件応答構造
   */
  toResponseItem(): GuestPlayerItem {
    return {
      guestPlayerId: this.guestPlayerId,
      playerName: this.playerName,
      linkedUserId: this.linkedUserId,
      linkedDatetime: this.linkedDatetime,
      lockVersion: this.lockVersion,
    };
  }
}
