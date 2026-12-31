import { ApiError } from '../errors/ApiError.js';

/**
 * 紛らわしい文字（0, O, 1, I, L）を除外した31文字の許容文字集合。
 */
const FRIEND_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const FRIEND_CODE_LENGTH = 8;
const FRIEND_CODE_PATTERN = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;
const UNBIASED_BYTE_LIMIT = Math.floor(256 / FRIEND_CODE_ALPHABET.length) * FRIEND_CODE_ALPHABET.length;

/**
 * フレンド検索用の8文字大文字英数字コードを表す不変小粒クラス。
 */
export class FriendCode {
  private readonly value: string;

  /**
   * フレンドコードを検証・大文字正規化して生成する。
   * 引数省略時は暗号学的乱数を用いて一様分布で8文字を新規採番する。
   *
   * @param raw 入力フレンドコード（省略時は新規採番）
   */
  constructor(raw?: string) {
    if (raw === undefined) {
      const chars: string[] = [];
      const buffer = new Uint8Array(16);
      while (chars.length < FRIEND_CODE_LENGTH) {
        crypto.getRandomValues(buffer);
        for (let i = 0; i < buffer.length && chars.length < FRIEND_CODE_LENGTH; i += 1) {
          const byte = buffer[i] ?? 255;
          if (byte < UNBIASED_BYTE_LIMIT) {
            const index = byte % FRIEND_CODE_ALPHABET.length;
            chars.push(FRIEND_CODE_ALPHABET.charAt(index));
          }
        }
      }
      this.value = chars.join('');
      return;
    }
    const normalized = raw.trim().toUpperCase();
    if (!FRIEND_CODE_PATTERN.test(normalized)) {
      throw new ApiError(
        400,
        'INVALID_FRIEND_CODE',
        'フレンドコードは紛らわしい文字（0, O, 1, I, L）を除く8文字の英数字で指定してください。',
      );
    }
    this.value = normalized;
  }

  /**
   * 8文字大文字英数字のフレンドコードを返す。
   *
   * @returns フレンドコード文字列
   */
  toString(): string {
    return this.value;
  }

  /**
   * 表示用のハイフン区切り形式（XXXX-XXXX）を返す。
   *
   * @returns 書式付きフレンドコード
   */
  formatted(): string {
    return `${this.value.slice(0, 4)}-${this.value.slice(4)}`;
  }

  /**
   * 別のフレンドコードと一致するかを判定する。
   *
   * @param other 比較対象
   * @returns 一致する場合 true
   */
  equals(other: FriendCode): boolean {
    return this.value === other.value;
  }
}
