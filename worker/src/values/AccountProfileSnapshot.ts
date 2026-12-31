import type {
  AuthProviderType,
  UserAuthRecord,
  UserRecord,
} from '../repositories/UserRepository.js';

/**
 * アカウント参照応答の連携認証手段サマリ（APPLE_REFRESH_TOKEN_ENC 非露出）。
 */
export interface AccountAuthProviderView {
  readonly authProviderType: AuthProviderType;
  readonly emailAddress: string | null;
  readonly linkedDatetime: string;
}

/**
 * アカウント参照・更新応答のユーザープロフィール構造。
 */
export interface AccountProfileView {
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
  readonly userStatus: 'ACTIVE' | 'DELETED';
  readonly registeredDatetime: string;
  readonly lockVersion: number;
}

/**
 * GET /api/v1/account および bootstrap 共通のアカウント詳細応答構造。
 */
export interface AccountDetailsView {
  readonly user: AccountProfileView;
  readonly authProviders: readonly AccountAuthProviderView[];
}

/**
 * M_USER と M_USER_AUTH の永続レコードから秘密情報を除外した公開アカウントビューを生成する結果クラス。
 */
export class AccountProfileSnapshot {
  private readonly user: UserRecord;
  private readonly authRecords: readonly UserAuthRecord[];

  /**
   * ユーザーレコードと任意の認証手段レコード一覧からスナップショットを生成する。
   *
   * @param user ユーザーレコード
   * @param authRecords 連携認証手段レコード一覧
   */
  constructor(user: UserRecord, authRecords: readonly UserAuthRecord[] = []) {
    this.user = user;
    this.authRecords = [...authRecords];
  }

  /**
   * ユーザープロフィール公開ビューを生成して返す。
   *
   * @returns ユーザープロフィールビュー
   */
  toProfileView(): AccountProfileView {
    return {
      userId: this.user.userId,
      friendCode: this.user.friendCode,
      displayName: this.user.displayName,
      userStatus: this.user.userStatus,
      registeredDatetime: this.user.registeredDatetime,
      lockVersion: this.user.lockVersion,
    };
  }

  /**
   * ユーザープロフィールおよび秘密トークンを除外した連携認証手段一覧を返す。
   *
   * @returns アカウント詳細ビュー
   */
  toAccountDetailsView(): AccountDetailsView {
    const providers: AccountAuthProviderView[] = [];
    for (let i = 0; i < this.authRecords.length; i += 1) {
      const record = this.authRecords[i]!;
      providers.push({
        authProviderType: record.authProviderType,
        emailAddress: record.emailAddress,
        linkedDatetime: record.linkedDatetime,
      });
    }
    return {
      user: this.toProfileView(),
      authProviders: providers,
    };
  }
}
