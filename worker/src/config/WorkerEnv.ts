/**
 * Cloudflare Workers のバインディング（D1・Durable Objects・公開変数・Secret）契約。
 */
export interface WorkerEnv {
  readonly DB?: D1Database;
  readonly GAME_SESSION_ROOM?: DurableObjectNamespace;
  readonly APP_PUBLIC_BASE_URL?: string;
  readonly ALLOWED_CORS_ORIGINS?: string;
  readonly APPLE_BUNDLE_ID?: string;
  readonly APPLE_SERVICE_ID?: string;
  readonly RESEND_FROM_ADDRESS?: string;
  readonly JWT_SIGNING_SECRET?: string;
  readonly TOKEN_ENCRYPTION_KEY?: string;
  readonly RESEND_API_KEY?: string;
  readonly APPLE_TEAM_ID?: string;
  readonly APPLE_KEY_ID?: string;
  readonly APPLE_PRIVATE_KEY?: string;
}
