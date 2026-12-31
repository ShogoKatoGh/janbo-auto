import { ApiError } from '../../src/errors/ApiError.js';
import type {
  AppleIdentityClient,
  VerifiedAppleIdentity,
} from '../../src/external/AppleIdentityClient.js';
import { EmailAddress } from '../../src/values/EmailAddress.js';
import type { UtcTimestamp } from '../../src/values/UtcTimestamp.js';

/**
 * テスト用の Apple 認可応答登録構造。
 */
export interface StubAppleAccount {
  readonly idToken: string;
  readonly subjectId: string;
  readonly audience: string;
  readonly email: string | null;
  readonly isPrivateEmail: boolean;
  readonly refreshToken: string;
}

/**
 * テスト用に登録済み Apple ID Token と認可コード交換を再現する AppleIdentityClient 実装クラス。
 */
export class StubAppleIdentityClient implements AppleIdentityClient {
  private readonly accountsByToken: Map<string, StubAppleAccount>;

  /**
   * 空の登録マップでスタブクライアントを生成する。
   */
  constructor() {
    this.accountsByToken = new Map<string, StubAppleAccount>();
  }

  /**
   * テスト用 Apple ID Token の検証結果を登録する。
   *
   * @param account 登録アカウント定義
   */
  register(account: StubAppleAccount): void {
    this.accountsByToken.set(account.idToken, account);
  }

  /**
   * 登録済み Apple ID Token を検証して利用者情報を返す。
   */
  async verifyIdToken(
    idToken: string,
    allowedAudiences: readonly string[],
    _now: UtcTimestamp,
  ): Promise<VerifiedAppleIdentity> {
    const found = this.accountsByToken.get(idToken);
    if (found === undefined || !allowedAudiences.includes(found.audience)) {
      throw new ApiError(401, 'INVALID_APPLE_ID_TOKEN', 'Apple ID トークンが無効です。');
    }
    return {
      subjectId: found.subjectId,
      audience: found.audience,
      email: found.email === null ? null : new EmailAddress(found.email),
      isPrivateEmail: found.isPrivateEmail,
    };
  }

  /**
   * 登録済みアカウントに対応する Apple リフレッシュトークンを返す。
   */
  async exchangeAuthorizationCode(
    authorizationCode: string,
    _clientId: string,
    _now: UtcTimestamp,
  ): Promise<string> {
    for (const account of this.accountsByToken.values()) {
      if (authorizationCode === `code:${account.subjectId}`) {
        return account.refreshToken;
      }
    }
    throw new ApiError(401, 'INVALID_APPLE_AUTH_CODE', 'Apple 認可コードが無効です。');
  }
}
