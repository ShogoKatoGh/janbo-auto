import { ApiError } from '../errors/ApiError.js';
import { Base64UrlBytes } from '../values/Base64UrlBytes.js';
import { EmailAddress } from '../values/EmailAddress.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';
import type { AppleIdentityClient, VerifiedAppleIdentity } from './AppleIdentityClient.js';

const APPLE_ISSUER = 'https://appleid.apple.com';
const DEFAULT_APPLE_JWKS_URL = 'https://appleid.apple.com/auth/keys';
const DEFAULT_APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
const DEFAULT_APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const MAX_CLOCK_SKEW_SECONDS = 60;
const CLIENT_SECRET_TTL_SECONDS = 300;

interface AppleJwk {
  readonly kty?: string;
  readonly kid?: string;
  readonly alg?: string;
  readonly n?: string;
  readonly e?: string;
}

/**
 * Apple Identity Service（JWKS RS256 署名検証・ES256 client_secret 署名・認可コード交換）の外部接続先クラス。
 */
export class LiveAppleIdentityClient implements AppleIdentityClient {
  private readonly teamId: string;
  private readonly keyId: string;
  private readonly privateKeyPem: string;
  private readonly jwksUrl: string;
  private readonly tokenUrl: string;
  private readonly revokeUrl: string;
  private readonly fetcher: typeof fetch;

  /**
   * Apple Identity 連携用の資格情報および接続先を保持するクライアントを生成する。
   *
   * @param teamId Apple Team ID
   * @param keyId Apple Key ID
   * @param privateKeyPem PKCS#8 PEM 形式の Apple 秘密鍵（P-256）
   * @param jwksUrl Apple JWKS エンドポイント URL
   * @param tokenUrl Apple トークン交換エンドポイント URL
   * @param fetcher HTTP 実行関数
   * @param revokeUrl Apple トークン失効エンドポイント URL
   */
  constructor(
    teamId: string,
    keyId: string,
    privateKeyPem: string,
    jwksUrl: string = DEFAULT_APPLE_JWKS_URL,
    tokenUrl: string = DEFAULT_APPLE_TOKEN_URL,
    fetcher: typeof fetch = (input, init) => fetch(input, init),
    revokeUrl: string = DEFAULT_APPLE_REVOKE_URL,
  ) {
    if (teamId.trim().length === 0 || keyId.trim().length === 0 || privateKeyPem.trim().length === 0) {
      throw new ApiError(500, 'CONFIG_MISSING', 'Apple 認証の必須設定が未設定です。');
    }
    this.teamId = teamId.trim();
    this.keyId = keyId.trim();
    this.privateKeyPem = privateKeyPem.trim();
    this.jwksUrl = jwksUrl;
    this.tokenUrl = tokenUrl;
    this.revokeUrl = revokeUrl;
    this.fetcher = fetcher;
  }

  /**
   * Apple JWKS を取得し、ID Token の RS256 署名および iss/aud/exp/sub/email クレームを厳格検証する。
   *
   * @param idToken Apple ID Token（JWT）
   * @param allowedAudiences 許可する aud 一覧
   * @param now 検証基準 UTC 日時
   * @returns 検証済み Apple 利用者情報
   */
  async verifyIdToken(
    idToken: string,
    allowedAudiences: readonly string[],
    now: UtcTimestamp,
  ): Promise<VerifiedAppleIdentity> {
    const segments = idToken.split('.');
    if (segments.length !== 3) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの形式が不正です。');
    }
    const headerSegment = segments[0];
    const payloadSegment = segments[1];
    const signatureSegment = segments[2];
    if (
      headerSegment === undefined ||
      payloadSegment === undefined ||
      signatureSegment === undefined
    ) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの形式が不正です。');
    }

    let headerObj: Record<string, unknown>;
    let payloadObj: Record<string, unknown>;
    let signatureBytes: Base64UrlBytes;
    try {
      const parsedHeader = JSON.parse(new Base64UrlBytes(headerSegment).toUtf8String()) as unknown;
      const parsedPayload = JSON.parse(new Base64UrlBytes(payloadSegment).toUtf8String()) as unknown;
      signatureBytes = new Base64UrlBytes(signatureSegment);
      if (
        typeof parsedHeader !== 'object' ||
        parsedHeader === null ||
        typeof parsedPayload !== 'object' ||
        parsedPayload === null
      ) {
        throw new Error('invalid json object');
      }
      headerObj = parsedHeader as Record<string, unknown>;
      payloadObj = parsedPayload as Record<string, unknown>;
    } catch {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの解析に失敗しました。');
    }

    const alg = headerObj.alg;
    const kid = headerObj.kid;
    if (alg !== 'RS256' || typeof kid !== 'string' || kid.trim().length === 0) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの署名ヘッダが不正です。');
    }

    let jwksResponse: Response;
    const executeFetch = this.fetcher;
    try {
      jwksResponse = await executeFetch(this.jwksUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
    } catch {
      throw new ApiError(
        503,
        'APPLE_IDENTITY_UNAVAILABLE',
        'Apple 公開鍵の取得に失敗しました。しばらくしてからお試しください。',
      );
    }
    if (!jwksResponse.ok) {
      throw new ApiError(
        503,
        'APPLE_IDENTITY_UNAVAILABLE',
        'Apple 公開鍵の取得に失敗しました。しばらくしてからお試しください。',
        { upstreamStatus: jwksResponse.status },
      );
    }

    let jwksBody: unknown;
    try {
      jwksBody = await jwksResponse.json();
    } catch {
      throw new ApiError(503, 'APPLE_IDENTITY_UNAVAILABLE', 'Apple 公開鍵の応答形式が不正です。');
    }
    const keys =
      typeof jwksBody === 'object' && jwksBody !== null && Array.isArray((jwksBody as Record<string, unknown>).keys)
        ? ((jwksBody as Record<string, unknown>).keys as AppleJwk[])
        : null;
    if (keys === null) {
      throw new ApiError(503, 'APPLE_IDENTITY_UNAVAILABLE', 'Apple 公開鍵一覧が取得できませんでした。');
    }

    let matchedKey: AppleJwk | null = null;
    for (let i = 0; i < keys.length; i += 1) {
      const candidate = keys[i];
      if (candidate !== undefined && candidate.kid === kid && candidate.kty === 'RSA') {
        matchedKey = candidate;
        break;
      }
    }
    if (matchedKey === null || typeof matchedKey.n !== 'string' || typeof matchedKey.e !== 'string') {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', '一致する Apple 公開鍵が見つかりません。');
    }

    let publicKey: CryptoKey;
    try {
      publicKey = await crypto.subtle.importKey(
        'jwk',
        {
          kty: 'RSA',
          n: matchedKey.n,
          e: matchedKey.e,
          alg: 'RS256',
          ext: true,
        },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
    } catch {
      throw new ApiError(503, 'APPLE_IDENTITY_UNAVAILABLE', 'Apple 公開鍵の読込に失敗しました。');
    }

    const signingInput = new Base64UrlBytes(
      new TextEncoder().encode(`${headerSegment}.${payloadSegment}`),
    );
    const signatureValid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      signatureBytes.toArrayBuffer(),
      signingInput.toArrayBuffer(),
    );
    if (!signatureValid) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの署名が不正です。');
    }

    const iss = payloadObj.iss;
    const aud = payloadObj.aud;
    const sub = payloadObj.sub;
    const exp = payloadObj.exp;
    const iat = payloadObj.iat;

    if (iss !== APPLE_ISSUER) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの発行者が不正です。');
    }
    if (typeof aud !== 'string' || !allowedAudiences.includes(aud)) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの対象アプリ識別子が不正です。');
    }
    if (typeof sub !== 'string' || sub.trim().length === 0) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの利用者識別子が不正です。');
    }
    if (typeof exp !== 'number' || !Number.isInteger(exp) || now.toEpochSeconds() >= exp) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの有効期限が切れています。');
    }
    if (
      typeof iat !== 'number' ||
      !Number.isInteger(iat) ||
      iat > now.toEpochSeconds() + MAX_CLOCK_SKEW_SECONDS
    ) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンの発行時刻が不正です。');
    }

    let email: EmailAddress | null = null;
    if (payloadObj.email !== undefined && payloadObj.email !== null) {
      if (typeof payloadObj.email !== 'string') {
        throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンのメールアドレス形式が不正です。');
      }
      try {
        email = new EmailAddress(payloadObj.email);
      } catch {
        throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンのメールアドレス形式が不正です。');
      }
    }

    const rawEmailVerified = payloadObj.email_verified;
    const emailVerified =
      email !== null && (rawEmailVerified === true || rawEmailVerified === 'true');

    const rawPrivateEmail = payloadObj.is_private_email;
    const isPrivateEmail =
      rawPrivateEmail === true ||
      rawPrivateEmail === 'true' ||
      (email !== null && email.isApplePrivateRelay());

    return {
      subjectId: sub.trim(),
      audience: aud,
      email,
      emailVerified,
      isPrivateEmail,
    };
  }

  /**
   * 保持する Apple P-256 秘密鍵（PKCS#8 PEM）から Apple トークン API 用 ES256 client_secret JWT を生成する。
   *
   * @param clientId 対象クライアント ID（Bundle ID または Service ID）
   * @param now 発行基準 UTC 日時
   * @returns ES256 署名済み client_secret JWT
   */
  async createClientSecret(clientId: string, now: UtcTimestamp): Promise<string> {
    const normalizedPem = this.privateKeyPem
      .replace(/\\n/g, '\n')
      .replace(/-----BEGIN PRIVATE KEY-----/g, '')
      .replace(/-----END PRIVATE KEY-----/g, '')
      .replace(/\s+/g, '');
    if (normalizedPem.length === 0) {
      throw new ApiError(500, 'INVALID_CONFIG', 'APPLE_PRIVATE_KEY の PEM 形式が不正です。');
    }
    const base64UrlPem = normalizedPem
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

    let privateKey: CryptoKey;
    try {
      const derBytes = new Base64UrlBytes(base64UrlPem);
      privateKey = await crypto.subtle.importKey(
        'pkcs8',
        derBytes.toArrayBuffer(),
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
      );
    } catch {
      throw new ApiError(500, 'INVALID_CONFIG', 'APPLE_PRIVATE_KEY の読込に失敗しました。');
    }

    const iat = now.toEpochSeconds();
    const exp = iat + CLIENT_SECRET_TTL_SECONDS;
    const headerPart = new Base64UrlBytes(
      new TextEncoder().encode(JSON.stringify({ alg: 'ES256', kid: this.keyId, typ: 'JWT' })),
    ).toBase64Url();
    const payloadPart = new Base64UrlBytes(
      new TextEncoder().encode(
        JSON.stringify({
          iss: this.teamId,
          iat,
          exp,
          aud: APPLE_ISSUER,
          sub: clientId,
        }),
      ),
    ).toBase64Url();
    const signingInput = new Base64UrlBytes(
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );
    const signatureBuffer = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      privateKey,
      signingInput.toArrayBuffer(),
    );
    const signaturePart = new Base64UrlBytes(new Uint8Array(signatureBuffer)).toBase64Url();
    return `${headerPart}.${payloadPart}.${signaturePart}`;
  }

  /**
   * Apple 認可コードを /auth/token で交換し、Apple リフレッシュトークンを取得する。
   *
   * @param authorizationCode Apple 認可コード
   * @param clientId 対象クライアント ID
   * @param now 実行基準 UTC 日時
   * @returns Apple リフレッシュトークン
   */
  async exchangeAuthorizationCode(
    authorizationCode: string,
    clientId: string,
    now: UtcTimestamp,
  ): Promise<string> {
    if (authorizationCode.trim().length === 0) {
      throw new ApiError(400, 'INVALID_AUTHORIZATION_CODE', 'Apple 認可コードが空です。');
    }
    const clientSecret = await this.createClientSecret(clientId, now);
    const form = new URLSearchParams();
    form.set('client_id', clientId);
    form.set('client_secret', clientSecret);
    form.set('code', authorizationCode.trim());
    form.set('grant_type', 'authorization_code');

    let response: Response;
    const executeFetch = this.fetcher;
    try {
      response = await executeFetch(this.tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
      });
    } catch {
      throw new ApiError(
        503,
        'APPLE_IDENTITY_UNAVAILABLE',
        'Apple 認証サーバーとの通信に失敗しました。しばらくしてからお試しください。',
      );
    }

    if (response.status >= 400 && response.status < 500) {
      throw new ApiError(
        401,
        'INVALID_APPLE_AUTH_CODE',
        'Apple 認可コードの検証に失敗しました。再度ログインしてください。',
      );
    }
    if (!response.ok) {
      throw new ApiError(
        503,
        'APPLE_IDENTITY_UNAVAILABLE',
        'Apple 認証サーバーが一時的に利用できません。',
        { upstreamStatus: response.status },
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ApiError(503, 'APPLE_IDENTITY_UNAVAILABLE', 'Apple トークン応答の解析に失敗しました。');
    }
    const refreshToken =
      typeof body === 'object' && body !== null
        ? (body as Record<string, unknown>).refresh_token
        : undefined;
    if (typeof refreshToken !== 'string' || refreshToken.trim().length === 0) {
      throw new ApiError(
        503,
        'APPLE_IDENTITY_UNAVAILABLE',
        'Apple リフレッシュトークンを取得できませんでした。',
      );
    }
    return refreshToken.trim();
  }

  /**
   * Apple /auth/revoke を呼び出してリフレッシュトークンを失効する。
   *
   * @param refreshToken 復号済み Apple リフレッシュトークン
   * @param clientId 対象クライアント ID
   * @param now 実行基準 UTC 日時
   */
  async revokeRefreshToken(
    refreshToken: string,
    clientId: string,
    now: UtcTimestamp,
  ): Promise<void> {
    if (refreshToken.trim().length === 0) {
      throw new ApiError(500, 'APPLE_REVOKE_FAILED', '失効対象の Apple リフレッシュトークンが空です。');
    }
    const clientSecret = await this.createClientSecret(clientId, now);
    const form = new URLSearchParams();
    form.set('client_id', clientId);
    form.set('client_secret', clientSecret);
    form.set('token', refreshToken.trim());
    form.set('token_type_hint', 'refresh_token');

    let response: Response;
    const executeFetch = this.fetcher;
    try {
      response = await executeFetch(this.revokeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
    } catch {
      throw new ApiError(
        503,
        'APPLE_REVOKE_FAILED',
        'Apple 連携の失効処理で通信エラーが発生しました。しばらくしてからお試しください。',
      );
    }

    if (!response.ok) {
      throw new ApiError(
        503,
        'APPLE_REVOKE_FAILED',
        'Apple 連携の失効処理に失敗しました。しばらくしてからお試しください。',
        { upstreamStatus: response.status },
      );
    }
  }
}
