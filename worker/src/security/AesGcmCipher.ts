import { ApiError } from '../errors/ApiError.js';
import { Base64UrlBytes } from '../values/Base64UrlBytes.js';

const KEY_BYTE_LENGTH = 32;
const IV_BYTE_LENGTH = 12;
const MIN_CIPHERTEXT_BYTE_LENGTH = 17;
const CIPHER_VERSION = 'v1';
const STANDARD_BASE64_KEY_PATTERN = /^[A-Za-z0-9+/]{43}=$/;
const BASE64URL_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * AES-256-GCM による機密トークン（Apple リフレッシュトークン等）の暗号化・復号を担うクラス。
 */
export class AesGcmCipher {
  private readonly keyBytes: Base64UrlBytes;

  /**
   * 256bit 暗号化鍵（Base64 または Base64url 表現の 32 バイト）を検証して暗号器を生成する。
   *
   * @param encodedKey 32バイト鍵の Base64（44文字）または Base64url（43文字）文字列
   */
  constructor(encodedKey: string) {
    const trimmed = encodedKey.trim();
    let normalizedBase64Url: string;
    if (STANDARD_BASE64_KEY_PATTERN.test(trimmed)) {
      normalizedBase64Url = trimmed
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
    } else if (BASE64URL_KEY_PATTERN.test(trimmed)) {
      normalizedBase64Url = trimmed;
    } else {
      throw new ApiError(
        500,
        'INVALID_ENCRYPTION_KEY',
        '暗号化鍵は 32 バイトの Base64 または Base64url 形式で設定してください。',
      );
    }
    let decoded: Base64UrlBytes;
    try {
      decoded = new Base64UrlBytes(normalizedBase64Url);
    } catch {
      throw new ApiError(
        500,
        'INVALID_ENCRYPTION_KEY',
        '暗号化鍵のデコードに失敗しました。',
      );
    }
    if (decoded.byteLength() !== KEY_BYTE_LENGTH) {
      throw new ApiError(
        500,
        'INVALID_ENCRYPTION_KEY',
        '暗号化鍵は 32 バイト（256bit）である必要があります。',
      );
    }
    this.keyBytes = decoded;
  }

  /**
   * 平文文字列をランダム IV 付き AES-256-GCM で暗号化する。
   *
   * @param plaintext 暗号化対象の非空平文文字列
   * @returns `v1:<ivBase64Url>:<cipherAndTagBase64Url>` 形式の暗号文
   */
  async encrypt(plaintext: string): Promise<string> {
    if (plaintext.length === 0) {
      throw new ApiError(400, 'INVALID_PLAINTEXT', '暗号化対象の文字列は空にできません。');
    }
    const ivRaw = new Uint8Array(IV_BYTE_LENGTH);
    crypto.getRandomValues(ivRaw);
    const iv = new Base64UrlBytes(ivRaw);
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      this.keyBytes.toArrayBuffer(),
      { name: 'AES-GCM' },
      false,
      ['encrypt'],
    );
    const plaintextBytes = new Base64UrlBytes(new TextEncoder().encode(plaintext));
    const encryptedBuffer = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv.toArrayBuffer() },
      cryptoKey,
      plaintextBytes.toArrayBuffer(),
    );
    const cipherBytes = new Base64UrlBytes(new Uint8Array(encryptedBuffer));
    return `${CIPHER_VERSION}:${iv.toBase64Url()}:${cipherBytes.toBase64Url()}`;
  }

  /**
   * `v1:<ivBase64Url>:<cipherAndTagBase64Url>` 形式の暗号文を検証・復号する。
   *
   * @param ciphertext 暗号文文字列
   * @returns 復号済み平文文字列
   */
  async decrypt(ciphertext: string): Promise<string> {
    const parts = ciphertext.split(':');
    if (parts.length !== 3 || parts[0] !== CIPHER_VERSION) {
      throw new ApiError(500, 'DECRYPTION_FAILED', '暗号文のバージョンまたは形式が不正です。');
    }
    const ivPart = parts[1];
    const cipherPart = parts[2];
    if (ivPart === undefined || cipherPart === undefined) {
      throw new ApiError(500, 'DECRYPTION_FAILED', '暗号文の形式が不正です。');
    }
    let ivBytes: Base64UrlBytes;
    let cipherBytes: Base64UrlBytes;
    try {
      ivBytes = new Base64UrlBytes(ivPart);
      cipherBytes = new Base64UrlBytes(cipherPart);
    } catch {
      throw new ApiError(500, 'DECRYPTION_FAILED', '暗号文のエンコード形式が不正です。');
    }
    if (
      ivBytes.byteLength() !== IV_BYTE_LENGTH ||
      cipherBytes.byteLength() < MIN_CIPHERTEXT_BYTE_LENGTH
    ) {
      throw new ApiError(500, 'DECRYPTION_FAILED', '暗号文の IV またはデータ長が不正です。');
    }
    try {
      const cryptoKey = await crypto.subtle.importKey(
        'raw',
        this.keyBytes.toArrayBuffer(),
        { name: 'AES-GCM' },
        false,
        ['decrypt'],
      );
      const decryptedBuffer = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: ivBytes.toArrayBuffer() },
        cryptoKey,
        cipherBytes.toArrayBuffer(),
      );
      return new Base64UrlBytes(new Uint8Array(decryptedBuffer)).toUtf8String();
    } catch {
      throw new ApiError(500, 'DECRYPTION_FAILED', '暗号化データの復号または認証検証に失敗しました。');
    }
  }
}
