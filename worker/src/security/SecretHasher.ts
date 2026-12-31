import { ApiError } from '../errors/ApiError.js';
import { Base64UrlBytes } from '../values/Base64UrlBytes.js';

const OTP_CODE_PATTERN = /^\d{6}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const SALTED_HASH_PATTERN = /^([0-9a-f]{32}):([0-9a-f]{64})$/;
const MIN_PEPPER_LENGTH = 16;

/**
 * OTP コード・リフレッシュトークン・招待トークンの SHA-256 ハッシュ化および定数時間照合を担うクラス。
 */
export class SecretHasher {
  private readonly pepper: string;

  /**
   * サーバー側ペッパーを保持するハッシュ器を生成する。
   *
   * @param pepper 16文字以上の非空ペッパー文字列
   */
  constructor(pepper: string) {
    const trimmed = pepper.trim();
    if (trimmed.length < MIN_PEPPER_LENGTH) {
      throw new ApiError(
        500,
        'INVALID_CRYPTO_CONFIG',
        'ハッシュ用シークレットは16文字以上で設定してください。',
      );
    }
    this.pepper = trimmed;
  }

  /**
   * リフレッシュトークンまたは招待トークンを決定的な SHA-256 16進文字列へ変換する。
   *
   * @param rawToken 平文トークン
   * @returns 64文字小文字16進 SHA-256 ハッシュ
   */
  async hashToken(rawToken: string): Promise<string> {
    if (rawToken.trim().length === 0) {
      throw new ApiError(400, 'INVALID_TOKEN', 'ハッシュ対象のトークンが空です。');
    }
    const payload = new TextEncoder().encode(`token:${this.pepper}:${rawToken}`);
    const digest = await crypto.subtle.digest('SHA-256', payload);
    return new Base64UrlBytes(new Uint8Array(digest)).toHex();
  }

  /**
   * 平文トークンと保存済みトークンハッシュを定数時間で照合する。
   *
   * @param rawToken 平文トークン
   * @param storedHash 保存済み 64 文字 16 進ハッシュ
   * @returns 一致する場合 true
   */
  async verifyTokenHash(rawToken: string, storedHash: string): Promise<boolean> {
    if (!SHA256_HEX_PATTERN.test(storedHash)) {
      throw new ApiError(500, 'INVALID_HASH_FORMAT', '保存済みトークンハッシュの形式が不正です。');
    }
    if (rawToken.trim().length === 0) {
      return false;
    }
    const computedHex = await this.hashToken(rawToken);
    const computedBytes = new Base64UrlBytes(new TextEncoder().encode(computedHex));
    const storedBytes = new Base64UrlBytes(new TextEncoder().encode(storedHash));
    return computedBytes.constantTimeEquals(storedBytes);
  }

  /**
   * 6桁 OTP コードにランダム16バイトソルトを付与して SHA-256 ハッシュ化する。
   *
   * @param otpCode 6桁数字のワンタイムコード
   * @param challengeId OTP 検証 ID
   * @returns `<saltHex>:<digestHex>` 形式のハッシュ文字列
   */
  async hashOtpCode(otpCode: string, challengeId: string): Promise<string> {
    if (!OTP_CODE_PATTERN.test(otpCode)) {
      throw new ApiError(400, 'INVALID_OTP_CODE', 'OTP コードは6桁の数字で指定してください。');
    }
    if (challengeId.trim().length === 0) {
      throw new ApiError(400, 'INVALID_CHALLENGE_ID', 'OTP 検証 ID が空です。');
    }
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    const saltHex = new Base64UrlBytes(salt).toHex();
    const payload = new TextEncoder().encode(
      `otp:${this.pepper}:${challengeId}:${saltHex}:${otpCode}`,
    );
    const digest = await crypto.subtle.digest('SHA-256', payload);
    const digestHex = new Base64UrlBytes(new Uint8Array(digest)).toHex();
    return `${saltHex}:${digestHex}`;
  }

  /**
   * 入力された OTP コードを保存済みソルト付きハッシュと定数時間で照合する。
   *
   * @param otpCode 入力 OTP コード
   * @param challengeId OTP 検証 ID
   * @param storedHash 保存済み `<saltHex>:<digestHex>` 文字列
   * @returns 一致する場合 true
   */
  async verifyOtpCode(
    otpCode: string,
    challengeId: string,
    storedHash: string,
  ): Promise<boolean> {
    const matched = SALTED_HASH_PATTERN.exec(storedHash);
    if (matched === null) {
      throw new ApiError(500, 'INVALID_HASH_FORMAT', '保存済み OTP ハッシュの形式が不正です。');
    }
    const saltHex = matched[1];
    const expectedDigestHex = matched[2];
    if (saltHex === undefined || expectedDigestHex === undefined) {
      throw new ApiError(500, 'INVALID_HASH_FORMAT', '保存済み OTP ハッシュの形式が不正です。');
    }
    if (!OTP_CODE_PATTERN.test(otpCode) || challengeId.trim().length === 0) {
      return false;
    }
    const payload = new TextEncoder().encode(
      `otp:${this.pepper}:${challengeId}:${saltHex}:${otpCode}`,
    );
    const digest = await crypto.subtle.digest('SHA-256', payload);
    const actualDigestHex = new Base64UrlBytes(new Uint8Array(digest)).toHex();
    const actualBytes = new Base64UrlBytes(new TextEncoder().encode(actualDigestHex));
    const expectedBytes = new Base64UrlBytes(new TextEncoder().encode(expectedDigestHex));
    return actualBytes.constantTimeEquals(expectedBytes);
  }
}
