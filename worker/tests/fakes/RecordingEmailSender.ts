import { ApiError } from '../../src/errors/ApiError.js';
import type { EmailSender } from '../../src/external/EmailSender.js';
import type { EmailAddress } from '../../src/values/EmailAddress.js';
import type { OtpCode } from '../../src/values/OtpCode.js';

/**
 * 送信された OTP メールの記録構造。
 */
export interface SentOtpMail {
  readonly recipient: string;
  readonly otpCode: string;
  readonly expiresInMinutes: number;
}

/**
 * テスト用に送信 OTP を記録し、送信障害を再現できる EmailSender 実装クラス。
 */
export class RecordingEmailSender implements EmailSender {
  private readonly sent: SentOtpMail[] = [];
  private shouldFail: boolean = false;

  /**
   * 送信失敗シミュレーションを切り替える。
   *
   * @param fail true で送信時に 503 エラーを送出
   */
  setFail(fail: boolean): void {
    this.shouldFail = fail;
  }

  /**
   * OTP メール送信を記録する（障害設定時は 503 を送出）。
   *
   * @param recipient 送信先メールアドレス
   * @param otpCode 6桁 OTP コード
   * @param expiresInMinutes 有効期限（分）
   */
  async sendOtpEmail(
    recipient: EmailAddress,
    otpCode: OtpCode,
    expiresInMinutes: number,
  ): Promise<void> {
    if (this.shouldFail) {
      throw new ApiError(
        503,
        'EMAIL_DELIVERY_FAILED',
        '認証コードメールの送信に失敗しました。',
      );
    }
    this.sent.push({
      recipient: recipient.toString(),
      otpCode: otpCode.toString(),
      expiresInMinutes,
    });
  }

  /**
   * 直近に送信された OTP メールを返す。
   *
   * @returns 直近送信記録（未送信時は null）
   */
  lastSent(): SentOtpMail | null {
    return this.sent[this.sent.length - 1] ?? null;
  }

  /**
   * 送信済み件数を返す。
   *
   * @returns 送信件数
   */
  count(): number {
    return this.sent.length;
  }
}
