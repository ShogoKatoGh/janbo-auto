import { ApiError } from '../errors/ApiError.js';
import { Base64UrlBytes } from '../values/Base64UrlBytes.js';

const MIN_TOKEN_BYTES = 16;
const MAX_TOKEN_BYTES = 64;

/**
 * 暗号学的乱数から生成する URL 安全ランダムトークンを表す不変小粒クラス。
 */
export class OpaqueToken {
  private readonly value: string;

  /**
   * 指定バイト長のランダムトークン（Base64url）を生成する。
   *
   * @param byteLength 生成バイト長（16〜64バイト、既定 32 バイト＝256bit）
   */
  constructor(byteLength: number = 32) {
    if (!Number.isInteger(byteLength) || byteLength < MIN_TOKEN_BYTES || byteLength > MAX_TOKEN_BYTES) {
      throw new ApiError(
        500,
        'INVALID_TOKEN_LENGTH',
        'ランダムトークンのバイト長は16〜64の整数で指定してください。',
      );
    }
    const raw = new Uint8Array(byteLength);
    crypto.getRandomValues(raw);
    this.value = new Base64UrlBytes(raw).toBase64Url();
  }

  /**
   * Base64url 形式の平文トークン文字列を返す。
   *
   * @returns 平文トークン文字列
   */
  toString(): string {
    return this.value;
  }
}
