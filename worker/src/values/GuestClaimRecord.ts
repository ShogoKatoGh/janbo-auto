import { ApiError } from '../errors/ApiError.js';
import type { BootstrapGuestClaimItem } from './GuestClaimList.js';

/**
 * T_GUEST_CLAIM_REQUEST.CLAIM_STATUS の状態区分値。
 */
export type GuestClaimStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

/**
 * T_GUEST_CLAIM_REQUEST と M_GUEST_PLAYER・M_USER 結合クエリの生結果行構造。
 */
export interface RawGuestClaimRow {
  readonly CLAIM_REQUEST_ID: string;
  readonly OWNER_USER_ID: string;
  readonly GUEST_PLAYER_ID: string;
  readonly TARGET_USER_ID: string;
  readonly CLAIM_STATUS: GuestClaimStatus;
  readonly REQUESTED_DATETIME: string;
  readonly RESPONDED_DATETIME: string | null;
  readonly LOCK_VERSION: number;
  readonly GUEST_PLAYER_NAME: string;
  readonly OWNER_DISPLAY_NAME: string;
  readonly TARGET_DISPLAY_NAME: string;
}

/**
 * T_GUEST_CLAIM_REQUEST の永続レコード1件を保持し、状態遷移（STATE-T_GUEST_CLAIM_REQUEST-001〜008）・認可・排他判定を担う物クラス。
 */
export class GuestClaimRecord {
  readonly claimRequestId: string;
  readonly ownerUserId: string;
  readonly guestPlayerId: string;
  readonly targetUserId: string;
  readonly claimStatus: GuestClaimStatus;
  readonly requestedDatetime: string;
  readonly respondedDatetime: string | null;
  readonly lockVersion: number;
  readonly guestPlayerName: string;
  readonly ownerDisplayName: string;
  readonly targetDisplayName: string;

  /**
   * D1 結合クエリ結果行から過去ゲスト一括引き継ぎ申請レコードを生成する。
   *
   * @param row T_GUEST_CLAIM_REQUEST と関連マスタの結合クエリ結果行
   */
  constructor(row: RawGuestClaimRow) {
    this.claimRequestId = row.CLAIM_REQUEST_ID;
    this.ownerUserId = row.OWNER_USER_ID;
    this.guestPlayerId = row.GUEST_PLAYER_ID;
    this.targetUserId = row.TARGET_USER_ID;
    this.claimStatus = row.CLAIM_STATUS;
    this.requestedDatetime = row.REQUESTED_DATETIME;
    this.respondedDatetime = row.RESPONDED_DATETIME;
    this.lockVersion = row.LOCK_VERSION;
    this.guestPlayerName = row.GUEST_PLAYER_NAME;
    this.ownerDisplayName = row.OWNER_DISPLAY_NAME;
    this.targetDisplayName = row.TARGET_DISPLAY_NAME;
  }

  /**
   * bootstrap・引き継ぎ申請 API 共通の応答項目オブジェクトを返す。
   *
   * @returns 引き継ぎ申請1件応答構造
   */
  toResponseItem(): BootstrapGuestClaimItem {
    return {
      claimRequestId: this.claimRequestId,
      ownerUserId: this.ownerUserId,
      guestPlayerId: this.guestPlayerId,
      targetUserId: this.targetUserId,
      claimStatus: this.claimStatus,
      requestedDatetime: this.requestedDatetime,
      respondedDatetime: this.respondedDatetime,
      lockVersion: this.lockVersion,
      guestPlayerName: this.guestPlayerName,
      ownerDisplayName: this.ownerDisplayName,
      targetDisplayName: this.targetDisplayName,
    };
  }

  /**
   * 最新申請スナップショットを同梱した楽観ロック競合（409 VERSION_CONFLICT）エラーを生成する。
   *
   * @returns 409 Conflict ApiError
   */
  toVersionConflictError(): ApiError {
    return new ApiError(
      409,
      'VERSION_CONFLICT',
      '過去ゲスト一括引き継ぎ申請が他の端末で更新されています。最新状態を確認してください。',
      {
        currentVersion: this.lockVersion,
        claim: this.toResponseItem(),
      },
    );
  }

  /**
   * 確定済み申請に対する不正再遷移（409 INVALID_GUEST_CLAIM_STATE）エラーを生成する（STATE-T_GUEST_CLAIM_REQUEST-006〜008）。
   *
   * @returns 409 Conflict ApiError
   */
  toInvalidStateError(): ApiError {
    return new ApiError(
      409,
      'INVALID_GUEST_CLAIM_STATE',
      '既に確定済みの過去ゲスト一括引き継ぎ申請は変更できません。',
      {
        currentStatus: this.claimStatus,
        currentVersion: this.lockVersion,
        claim: this.toResponseItem(),
      },
    );
  }

  /**
   * クライアント指定の baseVersion が現在レコードの LOCK_VERSION と一致するかを検証する。
   *
   * @param baseVersion 期待する楽観ロックバージョン
   */
  assertLockVersion(baseVersion: number): void {
    if (this.lockVersion !== baseVersion) {
      throw this.toVersionConflictError();
    }
  }

  /**
   * 承認者本人による承認操作の認可・状態・楽観ロックを検証する（STATE-T_GUEST_CLAIM_REQUEST-002 / 005〜008）。
   *
   * @param actorUserId 操作を実行するログインユーザー ID
   * @param baseVersion 期待する楽観ロックバージョン
   */
  validateApproveBy(actorUserId: string, baseVersion: number): void {
    if (this.targetUserId !== actorUserId) {
      throw new ApiError(
        403,
        'GUEST_CLAIM_FORBIDDEN',
        'この引き継ぎ申請を承認できるのは承認対象ユーザー本人のみです。',
      );
    }
    if (this.claimStatus !== 'PENDING') {
      throw this.toInvalidStateError();
    }
    this.assertLockVersion(baseVersion);
  }

  /**
   * 承認者本人による拒否操作の認可・状態・楽観ロックを検証する（STATE-T_GUEST_CLAIM_REQUEST-003 / 005〜008）。
   *
   * @param actorUserId 操作を実行するログインユーザー ID
   * @param baseVersion 期待する楽観ロックバージョン
   */
  validateRejectBy(actorUserId: string, baseVersion: number): void {
    if (this.targetUserId !== actorUserId) {
      throw new ApiError(
        403,
        'GUEST_CLAIM_FORBIDDEN',
        'この引き継ぎ申請を拒否できるのは承認対象ユーザー本人のみです。',
      );
    }
    if (this.claimStatus !== 'PENDING') {
      throw this.toInvalidStateError();
    }
    this.assertLockVersion(baseVersion);
  }

  /**
   * 申請者本人による取消操作の認可・状態・楽観ロックを検証する（STATE-T_GUEST_CLAIM_REQUEST-004 / 005〜008）。
   *
   * @param actorUserId 操作を実行するログインユーザー ID
   * @param baseVersion 期待する楽観ロックバージョン
   */
  validateCancelBy(actorUserId: string, baseVersion: number): void {
    if (this.ownerUserId !== actorUserId) {
      throw new ApiError(
        403,
        'GUEST_CLAIM_FORBIDDEN',
        'この引き継ぎ申請を取り消せるのは申請者本人のみです。',
      );
    }
    if (this.claimStatus !== 'PENDING') {
      throw this.toInvalidStateError();
    }
    this.assertLockVersion(baseVersion);
  }
}
