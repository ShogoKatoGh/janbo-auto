import { ApiError } from '../errors/ApiError.js';
import type {
  RawSessionPublicShareRow,
  SessionPublicShareItem,
} from './GameSessionSnapshot.js';
import { UtcTimestamp } from './UtcTimestamp.js';

/**
 * T_SESSION_PUBLIC_SHARE の永続レコード1件を保持し、公開有効判定・ゲスト参加許可判定・有効期限判定・楽観排他検証・共有 URL 生成を担う物クラス。
 */
export class SessionPublicShareRecord {
  readonly gameSessionId: string;
  readonly publicToken: string;
  readonly publicEnabled: boolean;
  readonly guestJoinEnabled: boolean;
  readonly tokenRotatedDatetime: string;
  readonly expiresDatetime: string | null;
  readonly lockVersion: number;

  /**
   * D1 クエリ結果行から対局共有レコードを生成する。
   *
   * @param row T_SESSION_PUBLIC_SHARE 行
   */
  constructor(row: RawSessionPublicShareRow) {
    this.gameSessionId = row.GAME_SESSION_ID;
    this.publicToken = row.PUBLIC_TOKEN;
    this.publicEnabled = row.PUBLIC_ENABLED_FLG === 1;
    this.guestJoinEnabled = row.GUEST_JOIN_ENABLED_FLG === 1;
    this.tokenRotatedDatetime = row.TOKEN_ROTATED_DATETIME;
    this.expiresDatetime = row.EXPIRES_DATETIME;
    this.lockVersion = row.LOCK_VERSION;
  }

  /**
   * 指定基準時刻において公開閲覧可能（公開 ON かつ無期限または now < EXPIRES_DATETIME）かを判定する（RULE-00900-001）。
   *
   * @param now 判定基準 UTC 日時
   * @returns 閲覧可能な場合 true
   */
  isViewableAt(now: UtcTimestamp): boolean {
    if (!this.publicEnabled) {
      return false;
    }
    if (this.expiresDatetime === null) {
      return true;
    }
    return now.isBefore(new UtcTimestamp(this.expiresDatetime));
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
   * 最新 publicShare 情報を同梱した楽観ロック競合（409 VERSION_CONFLICT）エラーを生成する。
   *
   * @returns 409 Conflict ApiError
   */
  toVersionConflictError(): ApiError {
    return new ApiError(
      409,
      'VERSION_CONFLICT',
      '閲覧共有設定が他の端末で更新されています。最新状態を確認してください。',
      {
        currentVersion: this.lockVersion,
        publicShare: this.toResponseItem(),
      },
    );
  }

  /**
   * 対局スナップショット互換の公開共有情報オブジェクトを返す。
   *
   * @returns 公開共有情報項目
   */
  toResponseItem(): SessionPublicShareItem {
    return {
      publicToken: this.publicToken,
      publicEnabled: this.publicEnabled,
      guestJoinEnabled: this.guestJoinEnabled,
      tokenRotatedDatetime: this.tokenRotatedDatetime,
      expiresDatetime: this.expiresDatetime,
      lockVersion: this.lockVersion,
    };
  }

  /**
   * 公開ベース URL から閲覧共有 URL（${publicBaseUrl}/s/${publicToken}）を生成して返す。
   *
   * @param publicBaseUrl 末尾スラッシュなしの公開ベース URL
   * @returns 閲覧共有 URL
   */
  buildShareUrl(publicBaseUrl: string): string {
    return `${publicBaseUrl}/s/${this.publicToken}`;
  }
}
