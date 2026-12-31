import type { EmailAddress } from '../values/EmailAddress.js';
import type { OtpCode } from '../values/OtpCode.js';

/**
 * メールワンタイムコード送信を担う外部連携役割 Interface。
 */
export interface EmailSender {
  /**
   * 指定メールアドレスへ 6 桁 OTP コードを送信する。
   * 送信失敗時は例外を握り潰さず ApiError(503) を送出する。
   *
   * @param recipient 送信先メールアドレス
   * @param otpCode 6桁ワンタイムコード
   * @param expiresInMinutes 有効期限（分）
   */
  sendOtpEmail(
    recipient: EmailAddress,
    otpCode: OtpCode,
    expiresInMinutes: number,
  ): Promise<void>;
}
