import { ApiError } from '../errors/ApiError.js';
import { Base64UrlBytes } from '../values/Base64UrlBytes.js';
import { UtcTimestamp } from '../values/UtcTimestamp.js';

const MIN_SECRET_BYTE_LENGTH = 32;
const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = 900;
const DEFAULT_WS_TICKET_TTL_SECONDS = 60;
const MAX_CLOCK_SKEW_SECONDS = 60;
const ACCESS_TOKEN_TYP = 'JWT';
const WS_TICKET_TYP = 'ws_ticket';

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
 * 署名済み WebSocket ワンタイム接続チケットの発行結果。
 */
export interface SignedWsTicket {
  readonly ticket: string;
  readonly gameSessionId: string;
  readonly expiresAt: UtcTimestamp;
  readonly expiresInSeconds: number;
  readonly jti: string;
}

/**
 * 検証済み WebSocket ワンタイム接続チケットのクレーム情報。
 */
export interface VerifiedWsTicket {
  readonly userId: string;
  readonly gameSessionId: string;
  readonly issuer: string;
  readonly issuedAt: UtcTimestamp;
  readonly expiresAt: UtcTimestamp;
  readonly jti: string;
}

/**
 * HS256 による短期 JWT Access Token（既定15分）および WebSocket ワンタイム接続チケット（既定60秒）の署名・検証を担う単一署名基盤クラス。
 */
export class JwtTokenSigner {
  private readonly secretBytes: Base64UrlBytes;
  private readonly issuer: string;
  private readonly accessTokenTtlSeconds: number;
  private readonly wsTicketTtlSeconds: number;

  /**
   * JWT 署名鍵・発行者・有効期限を検証して署名器を生成する。
   *
   * @param signingSecret 32バイト以上の HMAC-SHA256 署名鍵
   * @param issuer トークン発行者識別子（iss）
   * @param accessTokenTtlSeconds Access Token 有効期限秒数（仕様標準: 900秒＝15分）
   * @param wsTicketTtlSeconds WebSocket ワンタイムチケット有効期限秒数（仕様標準: 60秒）
   */
  constructor(
    signingSecret: string,
    issuer: string,
    accessTokenTtlSeconds: number = DEFAULT_ACCESS_TOKEN_TTL_SECONDS,
    wsTicketTtlSeconds: number = DEFAULT_WS_TICKET_TTL_SECONDS,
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
    if (!Number.isInteger(wsTicketTtlSeconds) || wsTicketTtlSeconds <= 0) {
      throw new ApiError(
        500,
        'INVALID_JWT_TTL',
        'WebSocket チケット有効期限秒数は正の整数で設定してください。',
      );
    }
    this.secretBytes = new Base64UrlBytes(secretEncoded);
    this.issuer = trimmedIssuer;
    this.accessTokenTtlSeconds = accessTokenTtlSeconds;
    this.wsTicketTtlSeconds = wsTicketTtlSeconds;
  }

  /**
   * 任意のヘッダおよびペイロードオブジェクトを HS256 で署名し、3セグメントのコンパクト JWS 文字列を生成する。
   *
   * @param header JWS ヘッダオブジェクト
   * @param payload JWS ペイロードオブジェクト
   * @returns 署名済み JWS 文字列
   */
  async signCompactJws(
    header: Record<string, unknown>,
    payload: Record<string, unknown>,
  ): Promise<string> {
    const headerPart = new Base64UrlBytes(
      new TextEncoder().encode(JSON.stringify(header)),
    ).toBase64Url();
    const payloadPart = new Base64UrlBytes(
      new TextEncoder().encode(JSON.stringify(payload)),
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
    return `${headerPart}.${payloadPart}.${signaturePart}`;
  }

  /**
   * 3セグメントのコンパクト JWS について、期待する typ・HS256 署名・JSON 構造を検証し、ペイロード辞書を返す。
   *
   * @param token 検証対象 JWS 文字列
   * @param expectedTyp 期待するヘッダ typ（JWT または ws_ticket）
   * @param invalidErrorCode 不正時の ApiError コード
   * @param invalidErrorMessage 不正時の利用者向けメッセージ
   * @returns 検証済みペイロード辞書
   */
  async verifyCompactJws(
    token: string,
    expectedTyp: string,
    invalidErrorCode: string,
    invalidErrorMessage: string,
  ): Promise<Record<string, unknown>> {
    const segments = token.split('.');
    if (segments.length !== 3) {
      throw new ApiError(401, invalidErrorCode, invalidErrorMessage);
    }
    const headerSegment = segments[0];
    const payloadSegment = segments[1];
    const signatureSegment = segments[2];
    if (
      headerSegment === undefined ||
      payloadSegment === undefined ||
      signatureSegment === undefined
    ) {
      throw new ApiError(401, invalidErrorCode, invalidErrorMessage);
    }

    let headerRaw: unknown;
    let signatureBytes: Base64UrlBytes;
    let payloadRaw: unknown;
    try {
      headerRaw = JSON.parse(new Base64UrlBytes(headerSegment).toUtf8String());
      signatureBytes = new Base64UrlBytes(signatureSegment);
      payloadRaw = JSON.parse(new Base64UrlBytes(payloadSegment).toUtf8String());
    } catch {
      throw new ApiError(401, invalidErrorCode, invalidErrorMessage);
    }

    if (
      typeof headerRaw !== 'object' ||
      headerRaw === null ||
      (headerRaw as Record<string, unknown>).alg !== 'HS256' ||
      (headerRaw as Record<string, unknown>).typ !== expectedTyp
    ) {
      throw new ApiError(401, invalidErrorCode, invalidErrorMessage);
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
      throw new ApiError(401, invalidErrorCode, invalidErrorMessage);
    }

    if (typeof payloadRaw !== 'object' || payloadRaw === null || Array.isArray(payloadRaw)) {
      throw new ApiError(401, invalidErrorCode, invalidErrorMessage);
    }
    return payloadRaw as Record<string, unknown>;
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
    const token = await this.signCompactJws(
      { alg: 'HS256', typ: ACCESS_TOKEN_TYP },
      {
        sub: trimmedUserId,
        iss: this.issuer,
        iat,
        exp,
        jti,
      },
    );
    return {
      token,
      expiresAt: new UtcTimestamp(new Date(exp * 1000)),
      jti,
    };
  }

  /**
   * HS256 Access Token の署名・種別（JWT）・発行者・有効期限を検証する。ws_ticket のクロスユースを拒否する。
   *
   * @param token 検証対象の JWT 文字列
   * @param now 検証基準日時（省略時は現在 UTC 日時）
   * @returns 検証済みクレーム情報
   */
  async verifyAccessToken(
    token: string,
    now: UtcTimestamp = new UtcTimestamp(),
  ): Promise<VerifiedAccessToken> {
    const claims = await this.verifyCompactJws(
      token,
      ACCESS_TOKEN_TYP,
      'INVALID_ACCESS_TOKEN',
      'アクセストークンの署名または形式が不正です。',
    );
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

  /**
   * 指定ユーザー・指定共有対局向けの HS256 ワンタイム WebSocket 接続チケット（有効期限60秒・sid・jti付き）を発行する。
   *
   * @param userId 対象ユーザー ID
   * @param gameSessionId 接続先対局セッション ID
   * @param issuedAt 発行日時（省略時は現在 UTC 日時）
   * @returns 署名済みチケットと有効期限
   */
  async signWsTicket(
    userId: string,
    gameSessionId: string,
    issuedAt: UtcTimestamp = new UtcTimestamp(),
  ): Promise<SignedWsTicket> {
    const trimmedUserId = userId.trim();
    const trimmedSessionId = gameSessionId.trim();
    if (trimmedUserId.length === 0) {
      throw new ApiError(400, 'INVALID_USER_ID', 'チケット対象のユーザー ID が空です。');
    }
    if (trimmedSessionId.length === 0) {
      throw new ApiError(400, 'INVALID_SESSION_ID', 'チケット対象の対局セッション ID が空です。');
    }
    const iat = issuedAt.toEpochSeconds();
    const exp = iat + this.wsTicketTtlSeconds;
    const jti = crypto.randomUUID();
    const ticket = await this.signCompactJws(
      { alg: 'HS256', typ: WS_TICKET_TYP },
      {
        sub: trimmedUserId,
        sid: trimmedSessionId,
        iss: this.issuer,
        iat,
        exp,
        jti,
      },
    );
    return {
      ticket,
      gameSessionId: trimmedSessionId,
      expiresAt: new UtcTimestamp(new Date(exp * 1000)),
      expiresInSeconds: this.wsTicketTtlSeconds,
      jti,
    };
  }

  /**
   * HS256 ワンタイム WebSocket 接続チケットの署名・種別（ws_ticket）・発行者・対象対局 ID・有効期限を検証する。Access Token のクロスユースを拒否する。
   *
   * @param ticket 検証対象チケット文字列
   * @param expectedGameSessionId 接続先対局セッション ID（sid 一致検証用）
   * @param now 検証基準日時（省略時は現在 UTC 日時）
   * @returns 検証済みチケットクレーム情報
   */
  async verifyWsTicket(
    ticket: string,
    expectedGameSessionId: string,
    now: UtcTimestamp = new UtcTimestamp(),
  ): Promise<VerifiedWsTicket> {
    const claims = await this.verifyCompactJws(
      ticket,
      WS_TICKET_TYP,
      'INVALID_WS_TICKET',
      'WebSocket 接続チケットの署名または形式が不正です。',
    );
    const sub = claims.sub;
    const sid = claims.sid;
    const iss = claims.iss;
    const iat = claims.iat;
    const exp = claims.exp;
    const jti = claims.jti;
    if (
      typeof sub !== 'string' ||
      sub.trim().length === 0 ||
      typeof sid !== 'string' ||
      sid.trim().length === 0 ||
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
      throw new ApiError(
        401,
        'INVALID_WS_TICKET',
        'WebSocket 接続チケットのクレームが不正です。',
      );
    }

    if (sid !== expectedGameSessionId) {
      throw new ApiError(
        401,
        'INVALID_WS_TICKET',
        'この対局セッションには使用できない WebSocket 接続チケットです。',
      );
    }

    const nowSeconds = now.toEpochSeconds();
    if (nowSeconds >= exp) {
      throw new ApiError(
        401,
        'WS_TICKET_EXPIRED',
        'WebSocket 接続チケットの有効期限が切れています。',
      );
    }
    if (iat > nowSeconds + MAX_CLOCK_SKEW_SECONDS) {
      throw new ApiError(
        401,
        'INVALID_WS_TICKET',
        'WebSocket 接続チケットの発行時刻が不正です。',
      );
    }

    return {
      userId: sub,
      gameSessionId: sid,
      issuer: iss,
      issuedAt: new UtcTimestamp(new Date(iat * 1000)),
      expiresAt: new UtcTimestamp(new Date(exp * 1000)),
      jti,
    };
  }
}
