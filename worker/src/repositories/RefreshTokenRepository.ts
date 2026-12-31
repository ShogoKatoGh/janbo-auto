import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

/**
 * T_REFRESH_TOKEN の取得レコード構造。
 */
export interface RefreshTokenRecord {
  readonly tokenHash: string;
  readonly userId: string;
  readonly deviceName: string;
  readonly expiresDatetime: string;
  readonly revokedDatetime: string | null;
}

interface RawRefreshTokenRow {
  TOKEN_HASH: string;
  USER_ID: string;
  DEVICE_NAME: string;
  EXPIRES_DATETIME: string;
  REVOKED_DATETIME: string | null;
}

/**
 * T_REFRESH_TOKEN テーブルの永続化・ローテーション・強制全失効を担うリポジトリクラス。
 */
export class RefreshTokenRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持するリフレッシュトークンリポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 新しいリフレッシュトークンハッシュを登録する。
   *
   * @param input 登録情報
   */
  async create(input: {
    readonly tokenHash: string;
    readonly userId: string;
    readonly deviceName: string;
    readonly expiresAt: UtcTimestamp;
    readonly now: UtcTimestamp;
  }): Promise<void> {
    const nowIso = input.now.toIsoString();
    await this.gateway.execute(
      `INSERT INTO T_REFRESH_TOKEN (
         TOKEN_HASH, USER_ID, DEVICE_NAME, EXPIRES_DATETIME,
         REVOKED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
       ) VALUES (?, ?, ?, ?, NULL, ?, ?)`,
      [
        input.tokenHash,
        input.userId,
        input.deviceName,
        input.expiresAt.toIsoString(),
        nowIso,
        nowIso,
      ],
    );
  }

  /**
   * トークンハッシュでリフレッシュトークンレコードを取得する。
   *
   * @param tokenHash SHA-256 ハッシュ文字列
   * @returns レコード（不在時は null）
   */
  async findByTokenHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const row = await this.gateway.queryFirst<RawRefreshTokenRow>(
      `SELECT TOKEN_HASH, USER_ID, DEVICE_NAME, EXPIRES_DATETIME, REVOKED_DATETIME
         FROM T_REFRESH_TOKEN
        WHERE TOKEN_HASH = ?`,
      [tokenHash],
    );
    if (row === null) {
      return null;
    }
    return {
      tokenHash: row.TOKEN_HASH,
      userId: row.USER_ID,
      deviceName: row.DEVICE_NAME,
      expiresDatetime: row.EXPIRES_DATETIME,
      revokedDatetime: row.REVOKED_DATETIME,
    };
  }

  /**
   * 有効な旧トークンを条件付き失効（REVOKED_DATETIME IS NULL）できたか返す。
   *
   * @param tokenHash 旧トークンハッシュ
   * @param revokedAt 失効日時
   * @returns 1件失効できた場合 true（既に失効済みまたは競合時は false）
   */
  async revokeIfActive(tokenHash: string, revokedAt: UtcTimestamp): Promise<boolean> {
    const iso = revokedAt.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_REFRESH_TOKEN
          SET REVOKED_DATETIME = ?,
              SYS_UPDATED_DATETIME = ?
        WHERE TOKEN_HASH = ?
          AND REVOKED_DATETIME IS NULL`,
      [iso, iso, tokenHash],
    );
    return result.meta.changes === 1;
  }

  /**
   * 対象ユーザーの全有効リフレッシュトークンを即時失効する（再利用検知時の乗っ取り対策）。
   *
   * @param userId 対象ユーザー ID
   * @param revokedAt 失効日時
   * @returns 失効したレコード件数
   */
  async revokeAllActiveByUserId(userId: string, revokedAt: UtcTimestamp): Promise<number> {
    const iso = revokedAt.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_REFRESH_TOKEN
          SET REVOKED_DATETIME = ?,
              SYS_UPDATED_DATETIME = ?
        WHERE USER_ID = ?
          AND REVOKED_DATETIME IS NULL`,
      [iso, iso, userId],
    );
    return result.meta.changes;
  }
}
