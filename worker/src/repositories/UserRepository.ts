import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { DisplayName } from '../values/DisplayName.js';
import type { EmailAddress } from '../values/EmailAddress.js';
import { FriendCode } from '../values/FriendCode.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

/**
 * 認証プロバイダ種別区分値。
 */
export type AuthProviderType = 'EMAIL_OTP' | 'APPLE';

/**
 * ユーザー状態区分値。
 */
export type UserStatus = 'ACTIVE' | 'DELETED';

/**
 * M_USER の取得レコード構造。
 */
export interface UserRecord {
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
  readonly userStatus: UserStatus;
  readonly registeredDatetime: string;
  readonly deletedDatetime: string | null;
  readonly lockVersion: number;
}

/**
 * M_USER_AUTH の取得レコード構造。
 */
export interface UserAuthRecord {
  readonly authProviderType: AuthProviderType;
  readonly providerSubjectId: string;
  readonly userId: string;
  readonly emailAddress: string | null;
  readonly appleRefreshTokenEnc: string | null;
  readonly linkedDatetime: string;
}

interface RawUserRow {
  USER_ID: string;
  FRIEND_CODE: string;
  DISPLAY_NAME: string;
  USER_STATUS: UserStatus;
  REGISTERED_DATETIME: string;
  DELETED_DATETIME: string | null;
  LOCK_VERSION: number;
}

interface RawUserAuthRow {
  AUTH_PROVIDER_TYPE: AuthProviderType;
  PROVIDER_SUBJECT_ID: string;
  USER_ID: string;
  EMAIL_ADDRESS: string | null;
  APPLE_REFRESH_TOKEN_ENC: string | null;
  LINKED_DATETIME: string;
}

const MAX_FRIEND_CODE_ATTEMPTS = 5;

/**
 * M_USER および M_USER_AUTH テーブルの永続化アクセスを担うリポジトリクラス。
 */
export class UserRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持するユーザーリポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * USER_ID でユーザーレコードを取得する。
   *
   * @param userId ユーザー ID
   * @returns ユーザーレコード（不在時は null）
   */
  async findById(userId: string): Promise<UserRecord | null> {
    const row = await this.gateway.queryFirst<RawUserRow>(
      `SELECT USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION
         FROM M_USER
        WHERE USER_ID = ?`,
      [userId],
    );
    if (row === null) {
      return null;
    }
    return {
      userId: row.USER_ID,
      friendCode: row.FRIEND_CODE,
      displayName: row.DISPLAY_NAME,
      userStatus: row.USER_STATUS,
      registeredDatetime: row.REGISTERED_DATETIME,
      deletedDatetime: row.DELETED_DATETIME,
      lockVersion: row.LOCK_VERSION,
    };
  }

  /**
   * FRIEND_CODE 完全一致でユーザーレコードを取得する。
   *
   * @param friendCode 検証・正規化済みフレンドコード
   * @returns ユーザーレコード（不在時は null）
   */
  async findByFriendCode(friendCode: FriendCode): Promise<UserRecord | null> {
    const row = await this.gateway.queryFirst<RawUserRow>(
      `SELECT USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION
         FROM M_USER
        WHERE FRIEND_CODE = ?`,
      [friendCode.toString()],
    );
    if (row === null) {
      return null;
    }
    return {
      userId: row.USER_ID,
      friendCode: row.FRIEND_CODE,
      displayName: row.DISPLAY_NAME,
      userStatus: row.USER_STATUS,
      registeredDatetime: row.REGISTERED_DATETIME,
      deletedDatetime: row.DELETED_DATETIME,
      lockVersion: row.LOCK_VERSION,
    };
  }

  /**
   * 認証プロバイダ種別とプロバイダ主体 ID の複合主キーで認証手段レコードを取得する。
   *
   * @param providerType 認証プロバイダ種別
   * @param subjectId プロバイダ主体 ID
   * @returns 認証手段レコード（不在時は null）
   */
  async findAuth(
    providerType: AuthProviderType,
    subjectId: string,
  ): Promise<UserAuthRecord | null> {
    const row = await this.gateway.queryFirst<RawUserAuthRow>(
      `SELECT AUTH_PROVIDER_TYPE, PROVIDER_SUBJECT_ID, USER_ID, EMAIL_ADDRESS, APPLE_REFRESH_TOKEN_ENC, LINKED_DATETIME
         FROM M_USER_AUTH
        WHERE AUTH_PROVIDER_TYPE = ?
          AND PROVIDER_SUBJECT_ID = ?`,
      [providerType, subjectId],
    );
    if (row === null) {
      return null;
    }
    return {
      authProviderType: row.AUTH_PROVIDER_TYPE,
      providerSubjectId: row.PROVIDER_SUBJECT_ID,
      userId: row.USER_ID,
      emailAddress: row.EMAIL_ADDRESS,
      appleRefreshTokenEnc: row.APPLE_REFRESH_TOKEN_ENC,
      linkedDatetime: row.LINKED_DATETIME,
    };
  }

  /**
   * 指定された認証プロバイダ種別および検証済みメールアドレスに一致する有効ユーザー（ACTIVE）を検索する。
   * 検証済み同一メールアドレスによる認証手段の自動統合判定に用いる。
   *
   * @param providerType 検索対象の既存認証プロバイダ種別
   * @param email 正規化済みメールアドレス
   * @returns 一致した有効ユーザーレコード（不在時は null）
   */
  async findActiveUserByProviderEmail(
    providerType: AuthProviderType,
    email: EmailAddress,
  ): Promise<UserRecord | null> {
    const row = await this.gateway.queryFirst<RawUserRow>(
      `SELECT u.USER_ID, u.FRIEND_CODE, u.DISPLAY_NAME, u.USER_STATUS,
              u.REGISTERED_DATETIME, u.DELETED_DATETIME, u.LOCK_VERSION
         FROM M_USER_AUTH a
         JOIN M_USER u ON u.USER_ID = a.USER_ID
        WHERE a.AUTH_PROVIDER_TYPE = ?
          AND a.EMAIL_ADDRESS = ?
          AND u.USER_STATUS = 'ACTIVE'
        ORDER BY a.LINKED_DATETIME ASC
        LIMIT 1`,
      [providerType, email.toString()],
    );
    if (row === null) {
      return null;
    }
    return {
      userId: row.USER_ID,
      friendCode: row.FRIEND_CODE,
      displayName: row.DISPLAY_NAME,
      userStatus: row.USER_STATUS,
      registeredDatetime: row.REGISTERED_DATETIME,
      deletedDatetime: row.DELETED_DATETIME,
      lockVersion: row.LOCK_VERSION,
    };
  }

  /**
   * 一意なフレンドコードを採番し、M_USER と M_USER_AUTH を単一トランザクションで原子作成する。
   *
   * @param input 新規ユーザーおよび初回認証手段の登録情報
   * @returns 作成されたユーザーレコード
   */
  async createUserWithUniqueFriendCode(input: {
    readonly displayName: DisplayName;
    readonly providerType: AuthProviderType;
    readonly providerSubjectId: string;
    readonly emailAddress: EmailAddress | null;
    readonly appleRefreshTokenEnc: string | null;
    readonly now: UtcTimestamp;
  }): Promise<UserRecord> {
    const nowIso = input.now.toIsoString();
    for (let attempt = 0; attempt < MAX_FRIEND_CODE_ATTEMPTS; attempt += 1) {
      const userId = crypto.randomUUID();
      const friendCode = new FriendCode().toString();
      try {
        await this.gateway.executeBatch([
          {
            sql: `INSERT INTO M_USER (
                    USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS,
                    REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION,
                    SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
                  ) VALUES (?, ?, ?, 'ACTIVE', ?, NULL, 1, ?, ?)`,
            bindings: [userId, friendCode, input.displayName.toString(), nowIso, nowIso, nowIso],
          },
          {
            sql: `INSERT INTO M_USER_AUTH (
                    AUTH_PROVIDER_TYPE, PROVIDER_SUBJECT_ID, USER_ID,
                    EMAIL_ADDRESS, APPLE_REFRESH_TOKEN_ENC, LINKED_DATETIME,
                    SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            bindings: [
              input.providerType,
              input.providerSubjectId,
              userId,
              input.emailAddress === null ? null : input.emailAddress.toString(),
              input.appleRefreshTokenEnc,
              nowIso,
              nowIso,
              nowIso,
            ],
          },
        ]);
        return {
          userId,
          friendCode,
          displayName: input.displayName.toString(),
          userStatus: 'ACTIVE',
          registeredDatetime: nowIso,
          deletedDatetime: null,
          lockVersion: 1,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        const isUniqueConstraint =
          message.includes('UNIQUE') || message.includes('PRIMARY KEY');
        if (isUniqueConstraint && message.includes('M_USER.FRIEND_CODE')) {
          continue;
        }
        if (isUniqueConstraint && message.includes('M_USER_AUTH')) {
          throw new ApiError(
            409,
            'AUTH_PROVIDER_ALREADY_LINKED',
            'この認証手段は既に別のアカウントへ連携されています。',
          );
        }
        throw error;
      }
    }
    throw new ApiError(
      503,
      'FRIEND_CODE_ALLOCATION_FAILED',
      'フレンドコードの採番に失敗しました。再度お試しください。',
    );
  }

  /**
   * 既存の有効ユーザーへ新しい認証手段を明示的に追加連携する。
   *
   * @param input 追加連携する認証手段情報
   */
  async linkAuth(input: {
    readonly userId: string;
    readonly providerType: AuthProviderType;
    readonly providerSubjectId: string;
    readonly emailAddress: EmailAddress | null;
    readonly appleRefreshTokenEnc: string | null;
    readonly now: UtcTimestamp;
  }): Promise<void> {
    const nowIso = input.now.toIsoString();
    try {
      await this.gateway.execute(
        `INSERT INTO M_USER_AUTH (
           AUTH_PROVIDER_TYPE, PROVIDER_SUBJECT_ID, USER_ID,
           EMAIL_ADDRESS, APPLE_REFRESH_TOKEN_ENC, LINKED_DATETIME,
           SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.providerType,
          input.providerSubjectId,
          input.userId,
          input.emailAddress === null ? null : input.emailAddress.toString(),
          input.appleRefreshTokenEnc,
          nowIso,
          nowIso,
          nowIso,
        ],
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const isUniqueConstraint =
        message.includes('UNIQUE') || message.includes('PRIMARY KEY');
      if (isUniqueConstraint && message.includes('M_USER_AUTH')) {
        throw new ApiError(
          409,
          'AUTH_PROVIDER_ALREADY_LINKED',
          'この認証手段は既にアカウントへ連携されています。',
        );
      }
      throw error;
    }
  }

  /**
   * Sign in with Apple 再ログイン時に暗号化 Apple リフレッシュトークン（および取得時はメールアドレス）を更新する。
   *
   * @param subjectId Apple sub 値
   * @param emailAddress 今回取得できたメールアドレス（未取得時は既存維持）
   * @param appleRefreshTokenEnc AES-GCM 暗号化済み Apple リフレッシュトークン
   * @param now 更新日時
   */
  async updateAppleAuth(
    subjectId: string,
    emailAddress: EmailAddress | null,
    appleRefreshTokenEnc: string,
    now: UtcTimestamp,
  ): Promise<void> {
    const nowIso = now.toIsoString();
    if (emailAddress !== null) {
      await this.gateway.execute(
        `UPDATE M_USER_AUTH
            SET EMAIL_ADDRESS = ?,
                APPLE_REFRESH_TOKEN_ENC = ?,
                SYS_UPDATED_DATETIME = ?
          WHERE AUTH_PROVIDER_TYPE = 'APPLE'
            AND PROVIDER_SUBJECT_ID = ?`,
        [emailAddress.toString(), appleRefreshTokenEnc, nowIso, subjectId],
      );
      return;
    }
    await this.gateway.execute(
      `UPDATE M_USER_AUTH
          SET APPLE_REFRESH_TOKEN_ENC = ?,
              SYS_UPDATED_DATETIME = ?
        WHERE AUTH_PROVIDER_TYPE = 'APPLE'
          AND PROVIDER_SUBJECT_ID = ?`,
      [appleRefreshTokenEnc, nowIso, subjectId],
    );
  }

  /**
   * 指定ユーザーに紐づく全認証手段レコードを取得する。
   *
   * @param userId 対象ユーザー ID
   * @returns 連携済み認証手段レコード一覧
   */
  async listAuthByUserId(userId: string): Promise<UserAuthRecord[]> {
    const rows = await this.gateway.queryAll<RawUserAuthRow>(
      `SELECT AUTH_PROVIDER_TYPE, PROVIDER_SUBJECT_ID, USER_ID, EMAIL_ADDRESS, APPLE_REFRESH_TOKEN_ENC, LINKED_DATETIME
         FROM M_USER_AUTH
        WHERE USER_ID = ?
        ORDER BY LINKED_DATETIME ASC, AUTH_PROVIDER_TYPE ASC`,
      [userId],
    );
    const result: UserAuthRecord[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (row !== undefined) {
        result.push({
          authProviderType: row.AUTH_PROVIDER_TYPE,
          providerSubjectId: row.PROVIDER_SUBJECT_ID,
          userId: row.USER_ID,
          emailAddress: row.EMAIL_ADDRESS,
          appleRefreshTokenEnc: row.APPLE_REFRESH_TOKEN_ENC,
          linkedDatetime: row.LINKED_DATETIME,
        });
      }
    }
    return result;
  }

  /**
   * 楽観ロック（LOCK_VERSION）を用いて有効ユーザーの表示名を更新する。
   *
   * @param userId 対象ユーザー ID
   * @param displayName 更新後の検証済み表示名
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @param now 更新日時
   * @returns 更新成功時は true、バージョン不一致または非 ACTIVE 時は false
   */
  async updateDisplayNameWithLock(
    userId: string,
    displayName: DisplayName,
    baseVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const result = await this.gateway.execute(
      `UPDATE M_USER
          SET DISPLAY_NAME = ?,
              LOCK_VERSION = LOCK_VERSION + 1,
              SYS_UPDATED_DATETIME = ?
        WHERE USER_ID = ?
          AND USER_STATUS = 'ACTIVE'
          AND LOCK_VERSION = ?`,
      [displayName.toString(), now.toIsoString(), userId, baseVersion],
    );
    return result.meta.changes === 1;
  }
}
