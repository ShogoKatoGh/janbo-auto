import { ApiError } from '../errors/ApiError.js';
import type { EmailAddress } from '../values/EmailAddress.js';
import type { OtpCode } from '../values/OtpCode.js';
import type { EmailSender } from './EmailSender.js';

const DEFAULT_RESEND_ENDPOINT = 'https://api.resend.com/emails';

/**
 * Resend API を呼び出して OTP メールを送信する外部接続先クラス。
 */
export class ResendEmailSender implements EmailSender {
  private readonly apiKey: string;
  private readonly fromAddress: EmailAddress;
  private readonly endpointUrl: string;
  private readonly fetcher: typeof fetch;

  /**
   * Resend API 接続情報を保持する送信クラスを生成する。
   *
   * @param apiKey Resend API キー
   * @param fromAddress 送信元メールアドレス
   * @param endpointUrl Resend API エンドポイント URL
   * @param fetcher HTTP 実行関数
   */
  constructor(
    apiKey: string,
    fromAddress: EmailAddress,
    endpointUrl: string = DEFAULT_RESEND_ENDPOINT,
    fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {
    const trimmedKey = apiKey.trim();
    if (trimmedKey.length === 0) {
      throw new ApiError(500, 'CONFIG_MISSING', '必須設定 RESEND_API_KEY が未設定です。');
    }
    this.apiKey = trimmedKey;
    this.fromAddress = fromAddress;
    this.endpointUrl = endpointUrl;
    this.fetcher = fetcher;
  }

  /**
   * Resend API 経由で 6 桁 OTP メールを送信する。
   *
   * @param recipient 送信先メールアドレス
   * @param otpCode 6桁ワンタイムコード
   * @param expiresInMinutes 有効期限（分）
   */
  async sendOtpEmail(
    recipient: EmailAddress,
    otpCode: OtpCode,
    expiresInMinutes: number,
  ): Promise<void> {
    let response: Response;
    const executeFetch = this.fetcher;
    try {
      response = await executeFetch(this.endpointUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `雀卓 <${this.fromAddress.toString()}>`,
          to: [recipient.toString()],
          subject: '【雀卓】ログイン認証コードのご案内',
          text: [
            '雀卓のログイン認証コードは以下のとおりです。',
            '',
            `認証コード: ${otpCode.toString()}`,
            `有効期限: ${expiresInMinutes}分`,
            '',
            '心当たりがない場合は本メールを破棄してください。',
          ].join('\n'),
        }),
      });
    } catch {
      throw new ApiError(
        503,
        'EMAIL_DELIVERY_FAILED',
        '認証コードメールの送信に失敗しました。しばらくしてからお試しください。',
      );
    }

    if (!response.ok) {
      throw new ApiError(
        503,
        'EMAIL_DELIVERY_FAILED',
        '認証コードメールの送信に失敗しました。しばらくしてからお試しください。',
        { upstreamStatus: response.status },
      );
    }
  }
}
