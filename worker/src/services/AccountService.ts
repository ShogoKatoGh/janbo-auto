import type { Clock } from '../clock/Clock.js';
import type { WorkerConfig } from '../config/WorkerConfig.js';
import type { GameSessionRoomGateway } from '../durable/GameSessionRoomGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { AppleIdentityClient } from '../external/AppleIdentityClient.js';
import type { AccountDeletionRepository } from '../repositories/AccountDeletionRepository.js';
import type { UserRecord, UserRepository } from '../repositories/UserRepository.js';
import type { AesGcmCipher } from '../security/AesGcmCipher.js';
import {
  type AccountDetailsView,
  AccountProfileSnapshot,
  type AccountProfileView,
} from '../values/AccountProfileSnapshot.js';
import { AppleRefreshCredential } from '../values/AppleRefreshCredential.js';
import { DisplayName } from '../values/DisplayName.js';

/**
 * DELETE /api/v1/account の応答データ構造。
 */
export interface AccountDeletionOutcome {
  readonly deleted: true;
  readonly deletedAt: string;
}

/**
 * アカウント参照・表示名楽観ロック更新・Apple 失効付き4段階アカウント削除を担うプログラムクラス。
 */
export class AccountService {
  private readonly config: WorkerConfig;
  private readonly userRepository: UserRepository;
  private readonly deletionRepository: AccountDeletionRepository;
  private readonly aesGcmCipher: AesGcmCipher;
  private readonly appleIdentityClient: AppleIdentityClient;
  private readonly clock: Clock;
  private readonly roomGateway: GameSessionRoomGateway;

  /**
   * アカウント管理に必要なリポジトリ・暗号器・Apple 連携クライアント・時計・DO ルームゲートウェイを保持するサービスを生成する。
   */
  constructor(dependencies: {
    readonly config: WorkerConfig;
    readonly userRepository: UserRepository;
    readonly deletionRepository: AccountDeletionRepository;
    readonly aesGcmCipher: AesGcmCipher;
    readonly appleIdentityClient: AppleIdentityClient;
    readonly clock: Clock;
    readonly roomGateway: GameSessionRoomGateway;
  }) {
    this.config = dependencies.config;
    this.userRepository = dependencies.userRepository;
    this.deletionRepository = dependencies.deletionRepository;
    this.aesGcmCipher = dependencies.aesGcmCipher;
    this.appleIdentityClient = dependencies.appleIdentityClient;
    this.clock = dependencies.clock;
    this.roomGateway = dependencies.roomGateway;
  }

  /**
   * ログイン本人のプロフィール・lockVersion・連携認証手段一覧（秘密トークン非露出）を返す。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns アカウント詳細
   */
  async getAccount(authenticatedUser: UserRecord): Promise<AccountDetailsView> {
    const authRecords = await this.userRepository.listAuthByUserId(authenticatedUser.userId);
    return new AccountProfileSnapshot(authenticatedUser, authRecords).toAccountDetailsView();
  }

  /**
   * M_USER.LOCK_VERSION 楽観ロックで表示名を更新する。不一致時は最新プロフィール同梱の 409 Conflict を送出する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param rawDisplayName 更新後の表示名
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @returns 更新後プロフィール
   */
  async updateDisplayName(
    authenticatedUser: UserRecord,
    rawDisplayName: string,
    baseVersion: number,
  ): Promise<{ readonly user: AccountProfileView }> {
    const validatedName = new DisplayName(rawDisplayName);
    const now = this.clock.now();
    const updated = await this.userRepository.updateDisplayNameWithLock(
      authenticatedUser.userId,
      validatedName,
      baseVersion,
      now,
    );
    const latest = await this.userRepository.findById(authenticatedUser.userId);
    if (latest === null || latest.userStatus !== 'ACTIVE') {
      throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
    }
    const latestProfile = new AccountProfileSnapshot(latest).toProfileView();
    if (!updated) {
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'プロフィールが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: latest.lockVersion,
          user: latestProfile,
        },
      );
    }
    return { user: latestProfile };
  }

  /**
   * Sign in with Apple 保有時の事前 /auth/revoke 実行後、正本4段階削除（STATE-M_USER-002 / RULE-CLD-004）を原子実行する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー（DELETED 含む）
   * @param baseVersion クライアント保持の楽観ロックバージョン（指定時は事前突合）
   * @returns 削除確定結果
   */
  async deleteAccount(
    authenticatedUser: UserRecord,
    baseVersion: number | null = null,
  ): Promise<AccountDeletionOutcome> {
    const latestUser = await this.userRepository.findById(authenticatedUser.userId);
    if (latestUser === null) {
      throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは存在しません。');
    }
    if (latestUser.userStatus === 'DELETED') {
      throw new ApiError(409, 'ACCOUNT_ALREADY_DELETED', 'このアカウントは既に退会済みです。');
    }
    if (baseVersion !== null && latestUser.lockVersion !== baseVersion) {
      const latestProfile = new AccountProfileSnapshot(latestUser).toProfileView();
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'プロフィールが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: latestUser.lockVersion,
          user: latestProfile,
        },
      );
    }

    const now = this.clock.now();
    const authRecords = await this.userRepository.listAuthByUserId(latestUser.userId);
    const appleCredentials: AppleRefreshCredential[] = [];

    for (let i = 0; i < authRecords.length; i += 1) {
      const auth = authRecords[i]!;
      if (auth.authProviderType === 'APPLE' && auth.appleRefreshTokenEnc !== null) {
        const decrypted = await this.aesGcmCipher.decrypt(auth.appleRefreshTokenEnc);
        appleCredentials.push(new AppleRefreshCredential(decrypted));
      }
    }

    // Apple 連携保有時は DB 変更前に発行時と同一の clientId で /auth/revoke を実行し、失敗時は DB 無変更で 503 停止する
    const allowedAppleClientIds = new Set([
      this.config.requireAppleBundleId(),
      this.config.requireAppleServiceId(),
    ]);
    for (let i = 0; i < appleCredentials.length; i += 1) {
      const credential = appleCredentials[i]!;
      if (!allowedAppleClientIds.has(credential.clientId)) {
        throw new ApiError(
          500,
          'INVALID_APPLE_CREDENTIAL',
          '保存済み Apple 連携資格情報の clientId が許可設定と一致しません。',
        );
      }
      await this.appleIdentityClient.revokeRefreshToken(
        credential.refreshToken,
        credential.clientId,
        now,
      );
    }

    const affectedSharedSessionIds = await this.deletionRepository.listAffectedSharedSessionIds(
      latestUser.userId,
    );

    const deleted = await this.deletionRepository.executeFourStageDeletion({
      userId: latestUser.userId,
      expectedLockVersion: latestUser.lockVersion,
      now,
    });
    if (!deleted) {
      const afterUser = await this.userRepository.findById(latestUser.userId);
      if (afterUser === null || afterUser.userStatus === 'DELETED') {
        throw new ApiError(409, 'ACCOUNT_ALREADY_DELETED', 'このアカウントは既に退会済みです。');
      }
      const afterProfile = new AccountProfileSnapshot(afterUser).toProfileView();
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'プロフィールが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: afterUser.lockVersion,
          user: afterProfile,
        },
      );
    }

    for (let i = 0; i < affectedSharedSessionIds.length; i += 1) {
      const sessionId = affectedSharedSessionIds[i];
      if (sessionId !== undefined) {
        await this.roomGateway.notifyUserWithdrawn(sessionId, latestUser.userId);
      }
    }

    return {
      deleted: true,
      deletedAt: now.toIsoString(),
    };
  }
}
