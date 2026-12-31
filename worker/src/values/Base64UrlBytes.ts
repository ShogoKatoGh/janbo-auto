import { ApiError } from '../errors/ApiError.js';

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;

/**
 * バイト列と Base64url・16進文字列・UTF-8 文字列の相互変換および定数時間比較を担う小粒クラス。
 */
export class Base64UrlBytes {
  private readonly bytes: Uint8Array;

  /**
   * バイト配列または Base64url 文字列から不変インスタンスを生成する。
   *
   * @param source バイト配列またはパディングなし Base64url 文字列
   */
  constructor(source: Uint8Array | string) {
    if (source instanceof Uint8Array) {
      this.bytes = new Uint8Array(source);
      return;
    }
    if (!BASE64URL_PATTERN.test(source) || source.length % 4 === 1) {
      throw new ApiError(400, 'INVALID_BASE64URL', 'Base64url 形式が不正です。');
    }
    const remainder = source.length % 4;
    const padded =
      remainder === 0
        ? source
        : `${source}${'='.repeat(4 - remainder)}`;
    const standardBase64 = padded.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(standardBase64);
    const decoded = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      decoded[i] = binary.charCodeAt(i);
    }
    this.bytes = decoded;
    if (this.toBase64Url() !== source) {
      throw new ApiError(400, 'INVALID_BASE64URL', 'Base64url エンコードの正規形式と一致しません。');
    }
  }

  /**
   * 保持するバイト列の防御的コピーを返す。
   *
   * @returns バイト配列のコピー
   */
  toBytes(): Uint8Array {
    return new Uint8Array(this.bytes);
  }

  /**
   * 保持するバイト列を ArrayBuffer として返す。
   *
   * @returns バイト列の ArrayBuffer コピー
   */
  toArrayBuffer(): ArrayBuffer {
    const copy = new Uint8Array(this.bytes.length);
    copy.set(this.bytes);
    return copy.buffer;
  }

  /**
   * 保持するバイト数を返す。
   *
   * @returns バイト長
   */
  byteLength(): number {
    return this.bytes.length;
  }

  /**
   * パディングなし Base64url 文字列を返す。
   *
   * @returns Base64url 文字列
   */
  toBase64Url(): string {
    const chunkSize = 0x8000;
    const parts: string[] = [];
    for (let offset = 0; offset < this.bytes.length; offset += chunkSize) {
      const slice = this.bytes.subarray(offset, offset + chunkSize);
      parts.push(String.fromCharCode(...slice));
    }
    return btoa(parts.join(''))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }

  /**
   * 小文字 16 進数文字列を返す。
   *
   * @returns 16 進数文字列
   */
  toHex(): string {
    const hexParts: string[] = [];
    for (let i = 0; i < this.bytes.length; i += 1) {
      hexParts.push((this.bytes[i] ?? 0).toString(16).padStart(2, '0'));
    }
    return hexParts.join('');
  }

  /**
   * UTF-8 文字列として厳格デコードして返す。
   *
   * @returns UTF-8 文字列
   */
  toUtf8String(): string {
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(this.bytes);
    } catch {
      throw new ApiError(400, 'INVALID_UTF8', 'UTF-8 文字列として復号できません。');
    }
  }

  /**
   * 別のバイト列と定数時間で一致判定を行う。
   *
   * @param other 比較対象のバイト列
   * @returns バイト長および全バイトが一致する場合 true
   */
  constantTimeEquals(other: Base64UrlBytes): boolean {
    const otherBytes = other.toBytes();
    const maxLength = Math.max(this.bytes.length, otherBytes.length);
    let diff = this.bytes.length ^ otherBytes.length;
    for (let i = 0; i < maxLength; i += 1) {
      diff |= (this.bytes[i] ?? 0) ^ (otherBytes[i] ?? 0);
    }
    return diff === 0;
  }
}
