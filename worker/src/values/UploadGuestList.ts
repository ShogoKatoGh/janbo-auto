import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { DisplayName } from './DisplayName.js';

/**
 * アップロード対象ゲストプレイヤー1件の構造。
 */
export interface UploadGuestItem {
  readonly guestPlayerId: string;
  readonly playerName: string;
}

/**
 * 初回アップロードのプレイヤー一覧を検証し、自分枠判定・ゲスト台帳一覧保持・SQL 生成を担う一覧クラス。
 */
export class UploadGuestList implements Iterable<UploadGuestItem> {
  private readonly selfPlayerId: string | null;
  private readonly displayNameById: Map<string, string>;
  private readonly guests: readonly UploadGuestItem[];

  /**
   * プレイヤー配列と selfPlayerId を一括検証して一覧クラスを生成する。
   *
   * @param body ルート JsonRequestBody
   */
  constructor(body: JsonRequestBody) {
    const selfPlayerId = body.optionalString('selfPlayerId');
    const displayNameById = new Map<string, string>();
    const usedNames = new Set<string>();
    const guests: UploadGuestItem[] = [];

    body.requireMappedArray('players', (item) => {
      const playerBody = new JsonRequestBody(item);
      const id = playerBody.requireString('id');
      if (displayNameById.has(id)) {
        throw new ApiError(400, 'DUPLICATE_PLAYER_ID', `プレイヤー ID が重複しています: ${id}`);
      }
      const displayName = new DisplayName(playerBody.requireString('name')).toString();
      if (usedNames.has(displayName)) {
        throw new ApiError(400, 'DUPLICATE_PLAYER_NAME', `プレイヤー名が重複しています: ${displayName}`);
      }
      usedNames.add(displayName);
      displayNameById.set(id, displayName);
      if (id !== selfPlayerId) {
        guests.push({ guestPlayerId: id, playerName: displayName });
      }
      return id;
    });

    if (selfPlayerId !== null && !displayNameById.has(selfPlayerId)) {
      throw new ApiError(
        400,
        'INVALID_SELF_PLAYER_ID',
        `selfPlayerId が players に存在しません: ${selfPlayerId}`,
      );
    }

    this.selfPlayerId = selfPlayerId;
    this.displayNameById = displayNameById;
    this.guests = guests;
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<UploadGuestItem> {
    return this.guests[Symbol.iterator]();
  }

  /**
   * M_GUEST_PLAYER へ登録するゲスト件数を返す。
   *
   * @returns ゲスト件数
   */
  count(): number {
    return this.guests.length;
  }

  /**
   * 指定ローカルプレイヤー ID が自分指定と一致するかを判定する。
   *
   * @param playerId ローカルプレイヤー ID
   * @returns 自分指定の場合 true
   */
  isSelf(playerId: string): boolean {
    return this.selfPlayerId !== null && this.selfPlayerId === playerId;
  }

  /**
   * 指定ローカルプレイヤー ID の表示名を返す。未登録の場合は 400 エラーを送出する。
   *
   * @param playerId ローカルプレイヤー ID
   * @returns 検証済み表示名
   */
  requireDisplayName(playerId: string): string {
    const found = this.displayNameById.get(playerId);
    if (found === undefined) {
      throw new ApiError(
        400,
        'PLAYER_NOT_FOUND',
        `参加者プレイヤー ID が players に存在しません: ${playerId}`,
      );
    }
    return found;
  }

  /**
   * M_GUEST_PLAYER 一括登録用の SQL ステートメント群を指定配列へ追記する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param nowIso 監査日時文字列
   * @param target 追記先ステートメント配列
   */
  appendInsertStatements(
    ownerUserId: string,
    nowIso: string,
    target: SqlStatementInput[],
  ): void {
    for (let i = 0; i < this.guests.length; i += 1) {
      const guest = this.guests[i]!;
      target.push({
        sql: `INSERT INTO M_GUEST_PLAYER (
                OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME,
                LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (?, ?, ?, NULL, NULL, 1, ?, ?)`,
        bindings: [ownerUserId, guest.guestPlayerId, guest.playerName, nowIso, nowIso],
      });
    }
  }
}
