import type { EmailAddress } from '../values/EmailAddress.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

/**
 * Apple ID Token の署名およびクレーム検証済み利用者情報。
 */
export interface VerifiedAppleIdentity {
  readonly subjectId: string;
  readonly audience: string;
  readonly email: EmailAddress | null;
  readonly emailVerified: boolean;
  readonly isPrivateEmail: boolean;
}

/**
 * Sign in with Apple（JWKS RS256 検証および認可コード交換）を担う外部連携役割 Interface。
 */
export interface AppleIdentityClient {
  /**
   * Apple ID Token の RS256 署名および iss/aud/exp/sub クレームを検証する。
   *
   * @param idToken Apple ID Token（JWT）
   * @param allowedAudiences 許可する aud 一覧（Bundle ID / Service ID）
   * @param now 検証基準 UTC 日時
   * @returns 検証済み Apple 利用者情報
   */
  verifyIdToken(
    idToken: string,
    allowedAudiences: readonly string[],
    now: UtcTimestamp,
  ): Promise<VerifiedAppleIdentity>;

  /**
   * Apple 認可コードをトークン交換し、Apple リフレッシュトークンを取得する。
   *
   * @param authorizationCode Apple 認可コード
   * @param clientId 対象クライアント ID（Bundle ID または Service ID）
   * @param now 実行基準 UTC 日時
   * @returns Apple リフレッシュトークン文字列
   */
  exchangeAuthorizationCode(
    authorizationCode: string,
    clientId: string,
    now: UtcTimestamp,
  ): Promise<string>;

  /**
   * アカウント削除時に Apple /auth/revoke を呼び出して Apple リフレッシュトークンを失効する。
   * 失敗時は例外を握り潰さず ApiError(503) を送出する。
   *
   * @param refreshToken 復号済み Apple リフレッシュトークン
   * @param clientId 対象クライアント ID（Bundle ID または Service ID）
   * @param now 実行基準 UTC 日時
   */
  revokeRefreshToken(
    refreshToken: string,
    clientId: string,
    now: UtcTimestamp,
  ): Promise<void>;
}
