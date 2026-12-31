import { ApiError } from '../errors/ApiError.js';

/**
 * 過去ゲスト一括引き継ぎ承認時の重複参加競合対局 1 件の構造。
 */
export interface GuestClaimConflictSessionItem {
  readonly gameSessionId: string;
  readonly gameDate: string;
  readonly guestSlotNo: number;
  readonly existingUserSlotNo: number;
}

/**
 * 重複参加ガードクエリの生結果行構造。
 */
export interface RawGuestClaimConflictRow {
  readonly GAME_SESSION_ID: string;
  readonly GAME_DATE: string;
  readonly GUEST_SLOT_NO: number;
  readonly EXISTING_USER_SLOT_NO: number;
}

/**
 * 過去ゲスト一括引き継ぎ承認時に検知した重複参加対局一覧を保持し、競合判定および 409 エラー生成を担う一覧クラス。
 */
export class GuestClaimConflictList implements Iterable<GuestClaimConflictSessionItem> {
  private readonly items: readonly GuestClaimConflictSessionItem[];

  /**
   * 重複参加クエリ結果行配列から競合対局一覧を生成する。
   *
   * @param rows 重複参加クエリ結果行配列
   */
  constructor(rows: readonly RawGuestClaimConflictRow[] = []) {
    const mapped: GuestClaimConflictSessionItem[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]!;
      mapped.push({
        gameSessionId: row.GAME_SESSION_ID,
        gameDate: row.GAME_DATE,
        guestSlotNo: row.GUEST_SLOT_NO,
        existingUserSlotNo: row.EXISTING_USER_SLOT_NO,
      });
    }
    this.items = mapped;
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<GuestClaimConflictSessionItem> {
    return this.items[Symbol.iterator]();
  }

  /**
   * 重複参加対局が 0 件であるかを判定する。
   *
   * @returns 重複がない場合 true
   */
  isEmpty(): boolean {
    return this.items.length === 0;
  }

  /**
   * 重複参加対局件数を返す。
   *
   * @returns 重複参加対局件数
   */
  count(): number {
    return this.items.length;
  }

  /**
   * API エラー詳細用の読み取り専用配列を返す。
   *
   * @returns 重複参加対局一覧
   */
  toResponseItems(): readonly GuestClaimConflictSessionItem[] {
    return [...this.items];
  }

  /**
   * 該当対局一覧（conflictSessions）を同梱した 409 Conflict エラーを生成する（RULE-CLD-010）。
   *
   * @returns 409 Conflict ApiError
   */
  toConflictError(): ApiError {
    return new ApiError(
      409,
      'GUEST_CLAIM_DUPLICATE_PARTICIPANT',
      '引き継ぎ対象の対局に既に別枠で参加しているため一括引き継ぎを実行できません。',
      {
        conflictSessions: this.toResponseItems(),
      },
    );
  }
}
