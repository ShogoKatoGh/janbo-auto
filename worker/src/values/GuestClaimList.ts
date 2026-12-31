/**
 * bootstrap・引き継ぎ申請 API 共通の過去ゲスト一括引き継ぎ申請 1 件レコード構造。
 */
export interface BootstrapGuestClaimItem {
  readonly claimRequestId: string;
  readonly ownerUserId: string;
  readonly guestPlayerId: string;
  readonly targetUserId: string;
  readonly claimStatus: string;
  readonly requestedDatetime: string;
  readonly respondedDatetime: string | null;
  readonly lockVersion: number;
  readonly guestPlayerName: string;
  readonly ownerDisplayName: string;
  readonly targetDisplayName: string;
}

/**
 * 過去ゲスト一括引き継ぎ申請一覧を保持し、反復および自己宛て承認待ち件数集計を担う一覧クラス。
 */
export class GuestClaimList implements Iterable<BootstrapGuestClaimItem> {
  private readonly items: readonly BootstrapGuestClaimItem[];

  /**
   * 引き継ぎ申請項目配列から一覧クラスを生成する。
   *
   * @param items 引き継ぎ申請一覧
   */
  constructor(items: readonly BootstrapGuestClaimItem[] = []) {
    this.items = [...items];
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<BootstrapGuestClaimItem> {
    return this.items[Symbol.iterator]();
  }

  /**
   * 指定ユーザー宛ての承認待ち（PENDING）引き継ぎ申請件数を集計して返す。
   *
   * @param userId 対象ユーザー ID
   * @returns 自己宛て承認待ち件数
   */
  pendingIncomingCount(userId: string): number {
    let count = 0;
    for (let i = 0; i < this.items.length; i += 1) {
      const claim = this.items[i]!;
      if (claim.targetUserId === userId && claim.claimStatus === 'PENDING') {
        count += 1;
      }
    }
    return count;
  }

  /**
   * API 応答シリアライズ用の読み取り専用配列を返す。
   *
   * @returns 引き継ぎ申請一覧配列
   */
  toResponseItems(): readonly BootstrapGuestClaimItem[] {
    return [...this.items];
  }
}
