import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import type { EmailAddress } from '../values/EmailAddress.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

/**
 * T_EMAIL_OTP の取得レコード構造。
 */
export interface EmailOtpRecord {
  readonly otpChallengeId: string;
  readonly emailAddress: string;
  readonly otpCodeHash: string;
  readonly attemptCount: number;
  readonly expiresDatetime: string;
  readonly consumedDatetime: string | null;
}

interface RawEmailOtpRow {
  OTP_CHALLENGE_ID: string;
  EMAIL_ADDRESS: string;
  OTP_CODE_HASH: string;
  ATTEMPT_COUNT: number;
  EXPIRES_DATETIME: string;
  CONSUMED_DATETIME: string | null;
}

/**
 * T_EMAIL_OTP テーブルの永続化アクセスを担うリポジトリクラス。
 */
export class EmailOtpRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する OTP リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 新しい OTP 検証チャレンジを登録する。
   *
   * @param input OTP チャレンジ登録項目
   */
  async create(input: {
    readonly challengeId: string;
    readonly emailAddress: EmailAddress;
    readonly otpCodeHash: string;
    readonly expiresAt: UtcTimestamp;
    readonly now: UtcTimestamp;
  }): Promise<void> {
    const nowIso = input.now.toIsoString();
    await this.gateway.execute(
      `INSERT INTO T_EMAIL_OTP (
         OTP_CHALLENGE_ID, EMAIL_ADDRESS, OTP_CODE_HASH, ATTEMPT_COUNT,
         EXPIRES_DATETIME, CONSUMED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
       ) VALUES (?, ?, ?, 0, ?, NULL, ?, ?)`,
      [
        input.challengeId,
        input.emailAddress.toString(),
        input.otpCodeHash,
        input.expiresAt.toIsoString(),
        nowIso,
        nowIso,
      ],
    );
  }

  /**
   * メール送信失敗時等に未使用チャレンジを削除する。
   *
   * @param challengeId OTP 検証 ID
   */
  async deleteById(challengeId: string): Promise<void> {
    await this.gateway.execute(
      `DELETE FROM T_EMAIL_OTP WHERE OTP_CHALLENGE_ID = ?`,
      [challengeId],
    );
  }

  /**
   * OTP 検証 ID でチャレンジレコードを取得する。
   *
   * @param challengeId OTP 検証 ID
   * @returns チャレンジレコード（不在時は null）
   */
  async findById(challengeId: string): Promise<EmailOtpRecord | null> {
    const row = await this.gateway.queryFirst<RawEmailOtpRow>(
      `SELECT OTP_CHALLENGE_ID, EMAIL_ADDRESS, OTP_CODE_HASH, ATTEMPT_COUNT, EXPIRES_DATETIME, CONSUMED_DATETIME
         FROM T_EMAIL_OTP
        WHERE OTP_CHALLENGE_ID = ?`,
      [challengeId],
    );
    if (row === null) {
      return null;
    }
    return {
      otpChallengeId: row.OTP_CHALLENGE_ID,
      emailAddress: row.EMAIL_ADDRESS,
      otpCodeHash: row.OTP_CODE_HASH,
      attemptCount: row.ATTEMPT_COUNT,
      expiresDatetime: row.EXPIRES_DATETIME,
      consumedDatetime: row.CONSUMED_DATETIME,
    };
  }

  /**
   * 照合失敗時に試行回数を上限 5 以下の範囲で +1 更新する。
   *
   * @param challengeId OTP 検証 ID
   * @param now 更新日時
   */
  async incrementAttemptCount(challengeId: string, now: UtcTimestamp): Promise<void> {
    await this.gateway.execute(
      `UPDATE T_EMAIL_OTP
          SET ATTEMPT_COUNT = ATTEMPT_COUNT + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE OTP_CHALLENGE_ID = ?
          AND CONSUMED_DATETIME IS NULL
          AND ATTEMPT_COUNT < 5`,
      [now.toIsoString(), challengeId],
    );
  }

  /**
   * 未使用かつ試行回数上限未満のチャレンジを原子的に使用済へ更新する。
   *
   * @param challengeId OTP 検証 ID
   * @param now 使用済日時
   * @returns 消費に成功した場合 true（競合・既使用時は false）
   */
  async consume(challengeId: string, now: UtcTimestamp): Promise<boolean> {
    const nowIso = now.toIsoString();
    const result = await this.gateway.execute(
      `UPDATE T_EMAIL_OTP
          SET CONSUMED_DATETIME = ?,
              SYS_UPDATED_DATETIME = ?
        WHERE OTP_CHALLENGE_ID = ?
          AND CONSUMED_DATETIME IS NULL
          AND ATTEMPT_COUNT < 5`,
      [nowIso, nowIso, challengeId],
    );
    return result.meta.changes === 1;
  }
}
