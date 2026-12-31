import { ApiError } from '../errors/ApiError.js';

const CREDENTIAL_VERSION = 1;

/**
 * M_USER_AUTH.APPLE_REFRESH_TOKEN_ENC へ暗号化保存する Apple 連携資格情報（発行時 clientId ＋ refreshToken）の不変小粒クラス。
 */
export class AppleRefreshCredential {
  readonly clientId: string;
  readonly refreshToken: string;

  /**
   * 発行時 clientId・refreshToken の組、または復号済み JSON 文字列から生成する。
   *
   * @param source 資格情報オブジェクトまたは復号済み JSON 文字列
   */
  constructor(source: string | { readonly clientId: string; readonly refreshToken: string }) {
    if (typeof source === 'string') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(source);
      } catch {
        throw new ApiError(
          500,
          'INVALID_APPLE_CREDENTIAL',
          '保存済み Apple 連携資格情報の形式が不正です。',
        );
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new ApiError(
          500,
          'INVALID_APPLE_CREDENTIAL',
          '保存済み Apple 連携資格情報の構造が不正です。',
        );
      }
      const record = parsed as Record<string, unknown>;
      if (
        record.v !== CREDENTIAL_VERSION ||
        typeof record.clientId !== 'string' ||
        record.clientId.trim().length === 0 ||
        typeof record.refreshToken !== 'string' ||
        record.refreshToken.trim().length === 0
      ) {
        throw new ApiError(
          500,
          'INVALID_APPLE_CREDENTIAL',
          '保存済み Apple 連携資格情報の必須項目が欠落しています。',
        );
      }
      this.clientId = record.clientId.trim();
      this.refreshToken = record.refreshToken.trim();
      return;
    }

    if (source.clientId.trim().length === 0 || source.refreshToken.trim().length === 0) {
      throw new ApiError(
        500,
        'INVALID_APPLE_CREDENTIAL',
        'Apple 連携資格情報の clientId および refreshToken は空にできません。',
      );
    }
    this.clientId = source.clientId.trim();
    this.refreshToken = source.refreshToken.trim();
  }

  /**
   * AES-GCM 暗号化対象の直列化 JSON 文字列を返す。
   *
   * @returns バージョン付き JSON 文字列
   */
  toSerializedJson(): string {
    return JSON.stringify({
      v: CREDENTIAL_VERSION,
      clientId: this.clientId,
      refreshToken: this.refreshToken,
    });
  }
}
