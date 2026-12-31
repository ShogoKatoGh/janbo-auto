/**
 * bootstrap 応答用のフレンド関係 1 件レコード構造。
 */
export interface BootstrapFriendItem {
  readonly requesterUserId: string;
  readonly addresseeUserId: string;
  readonly friendStatus: string;
  readonly blockedByUserId: string | null;
  readonly requestedDatetime: string;
  readonly respondedDatetime: string | null;
  readonly counterpartAliasName: string | null;
  readonly lockVersion: number;
  readonly counterpartUser: {
    readonly userId: string;
    readonly friendCode: string;
    readonly displayName: string;
    readonly userStatus: string;
  };
}

/**
 * フレンド関係一覧を保持し、反復および自己宛て承認待ち件数集計を担う一覧クラス。
 */
export class FriendRelationList implements Iterable<BootstrapFriendItem> {
  private readonly items: readonly BootstrapFriendItem[];

  /**
   * フレンド関係項目配列から一覧クラスを生成する。
   *
   * @param items フレンド関係一覧
   */
  constructor(items: readonly BootstrapFriendItem[] = []) {
    this.items = [...items];
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<BootstrapFriendItem> {
    return this.items[Symbol.iterator]();
  }

  /**
   * 指定ユーザー宛ての承認待ち（PENDING）フレンド申請件数を集計して返す。
   *
   * @param userId 対象ユーザー ID
   * @returns 自己宛て承認待ち件数
   */
  pendingIncomingCount(userId: string): number {
    let count = 0;
    for (let i = 0; i < this.items.length; i += 1) {
      const relation = this.items[i]!;
      if (relation.addresseeUserId === userId && relation.friendStatus === 'PENDING') {
        count += 1;
      }
    }
    return count;
  }

  /**
   * API 応答シリアライズ用の読み取り専用配列を返す。
   *
   * @returns フレンド関係一覧配列
   */
  toResponseItems(): readonly BootstrapFriendItem[] {
    return [...this.items];
  }
}
