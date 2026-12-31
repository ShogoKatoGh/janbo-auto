import { ApiError } from '../errors/ApiError.js';
import { EmailAddress } from '../values/EmailAddress.js';
import type { WorkerEnv } from './WorkerEnv.js';

/**
 * テキスト系環境設定・Secret キー名型。
 */
export type WorkerTextConfigKey = Exclude<keyof WorkerEnv, 'DB' | 'GAME_SESSION_ROOM'>;

const ALLOWED_LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1']);

/**
 * Cloudflare Workers の環境変数・Secret 名定義および必須検証を担う設定保持クラス。
 */
export class WorkerConfig {
  private readonly rawEnv: WorkerEnv;

  /**
   * 実行環境バインディングを保持する設定インスタンスを生成する。
   *
   * @param rawEnv Workers の環境バインディング
   */
  constructor(rawEnv: WorkerEnv) {
    this.rawEnv = rawEnv;
  }

  /**
   * 必須の文字列設定値を取得する。未設定または空白のみの場合は即エラーを送出する。
   *
   * @param key 環境変数または Secret のキー名
   * @returns 前後空白除去済みの非空文字列
   */
  requireText(key: WorkerTextConfigKey): string {
    const rawValue = this.rawEnv[key];
    if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
      throw new ApiError(500, 'CONFIG_MISSING', `必須設定 ${key} が未設定です。`, {
        missingKey: key,
      });
    }
    return rawValue.trim();
  }

  /**
   * D1 データベースバインディングを取得する。未バインドの場合は即エラーを送出する。
   *
   * @returns Cloudflare D1 バインディング
   */
  requireDb(): D1Database {
    if (this.rawEnv.DB === undefined) {
      throw new ApiError(500, 'CONFIG_MISSING', '必須設定 DB が未設定です。', {
        missingKey: 'DB',
      });
    }
    return this.rawEnv.DB;
  }

  /**
   * GameSessionRoom Durable Object 名前空間バインディングを取得する。未バインドの場合は即エラーを送出する。
   *
   * @returns DurableObjectNamespace バインディング
   */
  requireGameSessionRoomNamespace(): DurableObjectNamespace {
    if (this.rawEnv.GAME_SESSION_ROOM === undefined) {
      throw new ApiError(500, 'CONFIG_MISSING', '必須設定 GAME_SESSION_ROOM が未設定です。', {
        missingKey: 'GAME_SESSION_ROOM',
      });
    }
    return this.rawEnv.GAME_SESSION_ROOM;
  }

  /**
   * 公開ベース URL（APP_PUBLIC_BASE_URL）を検証して返す。
   *
   * @returns 末尾スラッシュなしのベース URL
   */
  requirePublicBaseUrl(): string {
    const rawUrl = this.requireText('APP_PUBLIC_BASE_URL');
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new ApiError(500, 'INVALID_CONFIG', '設定 APP_PUBLIC_BASE_URL の URL 形式が不正です。');
    }
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp = parsed.protocol === 'http:' && ALLOWED_LOCAL_HOSTNAMES.has(parsed.hostname);
    if (!isHttps && !isLocalHttp) {
      throw new ApiError(
        500,
        'INVALID_CONFIG',
        '設定 APP_PUBLIC_BASE_URL は https またはローカル開発用 http のみ許可されます。',
      );
    }
    if (parsed.pathname !== '/' || parsed.search.length > 0 || parsed.hash.length > 0) {
      throw new ApiError(
        500,
        'INVALID_CONFIG',
        '設定 APP_PUBLIC_BASE_URL にパス・クエリ・フラグメントは指定できません。',
      );
    }
    return parsed.origin;
  }

  /**
   * 指定された Origin ヘッダ値が ALLOWED_CORS_ORIGINS に完全一致で含まれるかを判定する。
   *
   * @param origin リクエストの Origin ヘッダ値
   * @returns 許可オリジンに一致する場合 true
   */
  isOriginAllowed(origin: string): boolean {
    const rawList = this.requireText('ALLOWED_CORS_ORIGINS');
    const tokens = rawList.split(',');
    const allowedOrigins = new Set<string>();
    for (let i = 0; i < tokens.length; i += 1) {
      const item = tokens[i]?.trim() ?? '';
      if (item.length === 0) {
        throw new ApiError(
          500,
          'INVALID_CONFIG',
          '設定 ALLOWED_CORS_ORIGINS に空の要素が含まれています。',
        );
      }
      let parsed: URL;
      try {
        parsed = new URL(item);
      } catch {
        throw new ApiError(
          500,
          'INVALID_CONFIG',
          `設定 ALLOWED_CORS_ORIGINS に不正なオリジンが含まれています: ${item}`,
        );
      }
      const isHttpScheme = parsed.protocol === 'https:' || parsed.protocol === 'http:';
      const isAppScheme = parsed.protocol === 'capacitor:' || parsed.protocol === 'ionic:';
      const hasNoExtraPath = isHttpScheme
        ? parsed.pathname === '/'
        : isAppScheme && (parsed.pathname === '' || parsed.pathname === '/');
      if (
        (!isHttpScheme && !isAppScheme) ||
        parsed.host.length === 0 ||
        !hasNoExtraPath ||
        parsed.search.length > 0 ||
        parsed.hash.length > 0
      ) {
        throw new ApiError(
          500,
          'INVALID_CONFIG',
          `設定 ALLOWED_CORS_ORIGINS の形式が不正です: ${item}`,
        );
      }
      allowedOrigins.add(`${parsed.protocol}//${parsed.host}`);
    }
    return allowedOrigins.has(origin);
  }

  /**
   * iOS アプリ Bundle ID（APPLE_BUNDLE_ID）を取得する。
   *
   * @returns Apple Bundle ID
   */
  requireAppleBundleId(): string {
    return this.requireText('APPLE_BUNDLE_ID');
  }

  /**
   * Web 用 Sign in with Apple Service ID（APPLE_SERVICE_ID）を取得する。
   *
   * @returns Apple Service ID
   */
  requireAppleServiceId(): string {
    return this.requireText('APPLE_SERVICE_ID');
  }

  /**
   * Resend OTP 送信元メールアドレス（RESEND_FROM_ADDRESS）を検証して返す。
   *
   * @returns 送信元メールアドレス
   */
  requireResendFromAddress(): EmailAddress {
    const rawAddress = this.requireText('RESEND_FROM_ADDRESS');
    try {
      return new EmailAddress(rawAddress);
    } catch {
      throw new ApiError(
        500,
        'INVALID_CONFIG',
        '設定 RESEND_FROM_ADDRESS のメールアドレス形式が不正です。',
      );
    }
  }

  /**
   * JWT 署名鍵（Secret: JWT_SIGNING_SECRET）を取得する。
   *
   * @returns JWT 署名鍵文字列
   */
  requireJwtSigningSecret(): string {
    return this.requireText('JWT_SIGNING_SECRET');
  }

  /**
   * トークン暗号化鍵（Secret: TOKEN_ENCRYPTION_KEY）を取得する。
   *
   * @returns 暗号化鍵文字列
   */
  requireTokenEncryptionKey(): string {
    return this.requireText('TOKEN_ENCRYPTION_KEY');
  }

  /**
   * Resend API キー（Secret: RESEND_API_KEY）を取得する。
   *
   * @returns Resend API キー
   */
  requireResendApiKey(): string {
    return this.requireText('RESEND_API_KEY');
  }

  /**
   * Apple Team ID（Secret: APPLE_TEAM_ID）を取得する。
   *
   * @returns Apple Team ID
   */
  requireAppleTeamId(): string {
    return this.requireText('APPLE_TEAM_ID');
  }

  /**
   * Apple Key ID（Secret: APPLE_KEY_ID）を取得する。
   *
   * @returns Apple Key ID
   */
  requireAppleKeyId(): string {
    return this.requireText('APPLE_KEY_ID');
  }

  /**
   * Apple 秘密鍵（Secret: APPLE_PRIVATE_KEY）を取得する。
   *
   * @returns Apple 秘密鍵 PEM 文字列
   */
  requireApplePrivateKey(): string {
    return this.requireText('APPLE_PRIVATE_KEY');
  }

  /**
   * すべての必須公開設定・D1・Secret が揃い、形式が正当であることを一括検証する。
   */
  validateAllRequired(): void {
    this.requireDb();
    this.requireGameSessionRoomNamespace();
    this.requirePublicBaseUrl();
    this.isOriginAllowed('https://validation-check.invalid');
    this.requireAppleBundleId();
    this.requireAppleServiceId();
    this.requireResendFromAddress();
    this.requireJwtSigningSecret();
    this.requireTokenEncryptionKey();
    this.requireResendApiKey();
    this.requireAppleTeamId();
    this.requireAppleKeyId();
    this.requireApplePrivateKey();
  }
}
