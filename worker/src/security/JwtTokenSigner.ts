import { ApiError } from '../errors/ApiError.js';
import { Base64UrlBytes } from '../values/Base64UrlBytes.js';
import { UtcTimestamp } from '../values/UtcTimestamp.js';

const MIN_SECRET_BYTE_LENGTH = 32;
const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = 900;
const MAX_CLOCK_SKEW_SECONDS = 60;

/**
 * 署名済み Access Token の発行結果。
 */
export interface SignedAccessToken {
  readonly token: string;
  readonly expiresAt: UtcTimestamp;
  readonly jti: string;
}

/**
 * 検証済み Access Token のクレーム情報。
 */
export interface VerifiedAccessToken {
  readonly userId: string;
  readonly issuer: string;
  readonly issuedAt: UtcTimestamp;
  readonly expiresAt: UtcTimestamp;
  readonly jti: string;
}

/**
 * HS256 による短期 JWT Access Token（既定有効期限15分）の署名および検証を担うクラス。
 */
export class JwtTokenSigner {
  private readonly secretBytes: Base64UrlBytes;
  private readonly issuer: string;
  private readonly accessTokenTtlSeconds: number;

  /**
   * JWT 署名鍵・発行者・有効期限を検証して署名器を生成する。
   *
   * @param signingSecret 32バイト以上の HMAC-SHA256 署名鍵
   * @param issuer トークン発行者識別子（iss）
   * @param accessTokenTtlSeconds Access Token 有効期限秒数（仕様標準: 900秒＝15分）
   */
  constructor(
    signingSecret: string,
    issuer: string,
    accessTokenTtlSeconds: number = DEFAULT_ACCESS_TOKEN_TTL_SECONDS,
  ) {
    const secretEncoded = new TextEncoder().encode(signingSecret);
    if (secretEncoded.length < MIN_SECRET_BYTE_LENGTH) {
      throw new ApiError(
        500,
        'INVALID_JWT_SECRET',
        'JWT 署名鍵は 32 バイト以上で設定してください。',
      );
    }
    const trimmedIssuer = issuer.trim();
    if (trimmedIssuer.length === 0) {
      throw new ApiError(500, 'INVALID_JWT_ISSUER', 'JWT 発行者（iss）が空です。');
    }
    if (!Number.isInteger(accessTokenTtlSeconds) || accessTokenTtlSeconds <= 0) {
      throw new ApiError(500, 'INVALID_JWT_TTL', 'JWT 有効期限秒数は正の整数で設定してください。');
    }
    this.secretBytes = new Base64UrlBytes(secretEncoded);
    this.issuer = trimmedIssuer;
    this.accessTokenTtlSeconds = accessTokenTtlSeconds;
  }

  /**
   * 指定ユーザーの HS256 Access Token を署名・発行する。
   *
   * @param userId 対象ユーザー ID
   * @param issuedAt 発行日時（省略時は現在 UTC 日時）
   * @returns 署名済みトークンと有効期限
   */
  async signAccessToken(
    userId: string,
    issuedAt: UtcTimestamp = new UtcTimestamp(),
  ): Promise<SignedAccessToken> {
    const trimmedUserId = userId.trim();
    if (trimmedUserId.length === 0) {
      throw new ApiError(400, 'INVALID_USER_ID', 'トークン対象のユーザー ID が空です。');
    }
    const iat = issuedAt.toEpochSeconds();
    const exp = iat + this.accessTokenTtlSeconds;
    const jti = crypto.randomUUID();
    const headerPart = new Base64UrlBytes(
      new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    ).toBase64Url();
    const payloadPart = new Base64UrlBytes(
      new TextEncoder().encode(
        JSON.stringify({
          sub: trimmedUserId,
          iss: this.issuer,
          iat,
          exp,
          jti,
        }),
      ),
    ).toBase64Url();
    const signingInput = new Base64UrlBytes(
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );
    const key = await crypto.subtle.importKey(
      'raw',
      this.secretBytes.toArrayBuffer(),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signatureBuffer = await crypto.subtle.sign(
      'HMAC',
      key,
      signingInput.toArrayBuffer(),
    );
    const signaturePart = new Base64UrlBytes(new Uint8Array(signatureBuffer)).toBase64Url();
    return {
      token: `${headerPart}.${payloadPart}.${signaturePart}`,
      expiresAt: new UtcTimestamp(new Date(exp * 1000)),
      jti,
    };
  }

  /**
   * HS256 Access Token の署名・ヘッダ・発行者・有効期限を検証する。
   *
   * @param token 検証対象の JWT 文字列
   * @param now 検証基準日時（省略時は現在 UTC 日時）
   * @returns 検証済みクレーム情報
   */
  async verifyAccessToken(
    token: string,
    now: UtcTimestamp = new UtcTimestamp(),
  ): Promise<VerifiedAccessToken> {
    const segments = token.split('.');
    if (segments.length !== 3) {
      throw new ApiError(401, 'INVALID_ACCESS_TOKEN', 'アクセストークンの形式が不正です。');
    }
    const headerSegment = segments[0];
    const payloadSegment = segments[1];
    const signatureSegment = segments[2];
    if (
      headerSegment === undefined ||
      payloadSegment === undefined ||
      signatureSegment === undefined
    ) {
      throw new ApiError(401, 'INVALID_ACCESS_TOKEN', 'アクセストークンの形式が不正です。');
    }

    let headerRaw: unknown;
    let signatureBytes: Base64UrlBytes;
    let payloadRaw: unknown;
    try {
      headerRaw = JSON.parse(new Base64UrlBytes(headerSegment).toUtf8String());
      signatureBytes = new Base64UrlBytes(signatureSegment);
      payloadRaw = JSON.parse(new Base64UrlBytes(payloadSegment).toUtf8String());
    } catch {
      throw new ApiError(401, 'INVALID_ACCESS_TOKEN', 'アクセストークンの解析に失敗しました。');
    }

    if (
      typeof headerRaw !== 'object' ||
      headerRaw === null ||
      (headerRaw as Record<string, unknown>).alg !== 'HS256' ||
      (headerRaw as Record<string, unknown>).typ !== 'JWT'
    ) {
      throw new ApiError(401, 'INVALID_ACCESS_TOKEN', 'アクセストークンの署名方式が不正です。');
    }

    const signingInput = new Base64UrlBytes(
      new TextEncoder().encode(`${headerSegment}.${payloadSegment}`),
    );
    const key = await crypto.subtle.importKey(
      'raw',
      this.secretBytes.toArrayBuffer(),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const isSignatureValid = await crypto.subtle.verify(
      'HMAC',
      key,
      signatureBytes.toArrayBuffer(),
      signingInput.toArrayBuffer(),
    );
    if (!isSignatureValid) {
      throw new ApiError(401, 'INVALID_ACCESS_TOKEN', 'アクセストークンの署名が不正です。');
    }

    if (typeof payloadRaw !== 'object' || payloadRaw === null) {
      throw new ApiError(401, 'INVALID_ACCESS_TOKEN', 'アクセストークンのペイロードが不正です。');
    }
    const claims = payloadRaw as Record<string, unknown>;
    const sub = claims.sub;
    const iss = claims.iss;
    const iat = claims.iat;
    const exp = claims.exp;
    const jti = claims.jti;
    if (
      typeof sub !== 'string' ||
      sub.trim().length === 0 ||
      typeof iss !== 'string' ||
      iss !== this.issuer ||
      typeof jti !== 'string' ||
      jti.trim().length === 0 ||
      typeof iat !== 'number' ||
      !Number.isInteger(iat) ||
      typeof exp !== 'number' ||
      !Number.isInteger(exp) ||
      exp <= iat
    ) {
      throw new ApiError(401, 'INVALID_ACCESS_TOKEN', 'アクセストークンのクレームが不正です。');
    }

    const nowSeconds = now.toEpochSeconds();
    if (nowSeconds >= exp) {
      throw new ApiError(
        401,
        'ACCESS_TOKEN_EXPIRED',
        'アクセストークンの有効期限が切れています。',
      );
    }
    if (iat > nowSeconds + MAX_CLOCK_SKEW_SECONDS) {
      throw new ApiError(401, 'INVALID_ACCESS_TOKEN', 'アクセストークンの発行時刻が不正です。');
    }

    return {
      userId: sub,
      issuer: iss,
      issuedAt: new UtcTimestamp(new Date(iat * 1000)),
      expiresAt: new UtcTimestamp(new Date(exp * 1000)),
      jti,
    };
  }
}
