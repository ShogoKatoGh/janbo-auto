import { ApiError } from '../errors/ApiError.js';

const OTP_PATTERN = /^\d{6}$/;
const OTP_MODULO = 1_000_000;
const UNBIASED_UINT32_LIMIT = Math.floor(0x1_0000_0000 / OTP_MODULO) * OTP_MODULO;

/**
 * メール認証用の6桁数字ワンタイムコードを表す不変小粒クラス。
 */
export class OtpCode {
  private readonly value: string;

  /**
   * 6桁数字 OTP コードを検証して生成する。
   * 引数省略時は暗号学的乱数から一様分布で6桁コードを新規採番する。
   *
   * @param raw 6桁数字コード（省略時は新規採番）
   */
  constructor(raw?: string) {
    if (raw === undefined) {
      const buffer = new Uint32Array(1);
      let candidate = UNBIASED_UINT32_LIMIT;
      while (candidate >= UNBIASED_UINT32_LIMIT) {
        crypto.getRandomValues(buffer);
        candidate = buffer[0] ?? UNBIASED_UINT32_LIMIT;
      }
      this.value = String(candidate % OTP_MODULO).padStart(6, '0');
      return;
    }
    const trimmed = raw.trim();
    if (!OTP_PATTERN.test(trimmed)) {
      throw new ApiError(400, 'INVALID_OTP_CODE', '認証コードは6桁の数字で入力してください。');
    }
    this.value = trimmed;
  }

  /**
   * 6桁数字の文字列を返す。
   *
   * @returns 6桁 OTP コード
   */
  toString(): string {
    return this.value;
  }

  /**
   * 別の OTP コードと一致するかを判定する。
   *
   * @param other 比較対象
   * @returns 一致する場合 true
   */
  equals(other: OtpCode): boolean {
    return this.value === other.value;
  }
}
