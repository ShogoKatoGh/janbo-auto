import type { Clock } from '../clock/Clock.js';
import type { WorkerConfig } from '../config/WorkerConfig.js';
import { ApiError } from '../errors/ApiError.js';
import type { AppleIdentityClient } from '../external/AppleIdentityClient.js';
import type { EmailSender } from '../external/EmailSender.js';
import type { EmailOtpRepository } from '../repositories/EmailOtpRepository.js';
import type { RefreshTokenRepository } from '../repositories/RefreshTokenRepository.js';
import type { AuthProviderType, UserRecord, UserRepository } from '../repositories/UserRepository.js';
import type { AesGcmCipher } from '../security/AesGcmCipher.js';
import type { JwtTokenSigner } from '../security/JwtTokenSigner.js';
import { OpaqueToken } from '../security/OpaqueToken.js';
import type { RateLimiter } from '../security/RateLimiter.js';
import type { SecretHasher } from '../security/SecretHasher.js';
import { AppleRefreshCredential } from '../values/AppleRefreshCredential.js';
import { DisplayName } from '../values/DisplayName.js';
import { EmailAddress } from '../values/EmailAddress.js';
import { OtpCode } from '../values/OtpCode.js';
import { UtcTimestamp } from '../values/UtcTimestamp.js';

const OTP_TTL_SECONDS = 600;
const OTP_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
const OTP_EMAIL_COOLDOWN_SECONDS = 60;
const OTP_EMAIL_HOURLY_LIMIT = 5;
const OTP_EMAIL_HOURLY_WINDOW_SECONDS = 3600;
const OTP_IP_LIMIT = 10;
const OTP_IP_WINDOW_SECONDS = 900;
const OTP_VERIFY_IP_LIMIT = 20;
const OTP_VERIFY_IP_WINDOW_SECONDS = 900;

/**
 * 応答へ含める利用者プロフィール構造。
 */
export interface PublicUserProfile {
  readonly userId: string;
  readonly friendCode: string;
  readonly displayName: string;
  readonly userStatus: 'ACTIVE' | 'DELETED';
}

/**
 * ログイン・トークン更新の応答データ構造。
 */
export interface AuthTokenOutcome {
  readonly accessToken: string;
  readonly accessTokenExpiresAt: string;
  readonly refreshToken: string;
  readonly refreshTokenExpiresAt: string;
  readonly isNewUser?: boolean;
  readonly user: PublicUserProfile;
}

/**
 * 明示的追加認証手段連携の応答データ構造。
 */
export interface AuthLinkOutcome {
  readonly linked: true;
  readonly provider: AuthProviderType;
  readonly user: PublicUserProfile;
}

/**
 * OTP 検証または Sign in with Apple の処理結果ユニオン。
 */
export type AuthOutcome = AuthTokenOutcome | AuthLinkOutcome;

/**
 * メール OTP・Sign in with Apple・追加連携・トークンローテーション・ログアウトを担う認証サービスプログラムクラス。
 */
export class AuthService {
  private readonly config: WorkerConfig;
  private readonly userRepository: UserRepository;
  private readonly otpRepository: EmailOtpRepository;
  private readonly refreshTokenRepository: RefreshTokenRepository;
  private readonly secretHasher: SecretHasher;
  private readonly aesGcmCipher: AesGcmCipher;
  private readonly jwtTokenSigner: JwtTokenSigner;
  private readonly emailSender: EmailSender;
  private readonly appleIdentityClient: AppleIdentityClient;
  private readonly rateLimiter: RateLimiter;
  private readonly clock: Clock;

  /**
   * 認証処理に必要なリポジトリ・暗号器・外部クライアント・レート制限器・時計を保持するサービスを生成する。
   */
  constructor(dependencies: {
    readonly config: WorkerConfig;
    readonly userRepository: UserRepository;
    readonly otpRepository: EmailOtpRepository;
    readonly refreshTokenRepository: RefreshTokenRepository;
    readonly secretHasher: SecretHasher;
    readonly aesGcmCipher: AesGcmCipher;
    readonly jwtTokenSigner: JwtTokenSigner;
    readonly emailSender: EmailSender;
    readonly appleIdentityClient: AppleIdentityClient;
    readonly rateLimiter: RateLimiter;
    readonly clock: Clock;
  }) {
    this.config = dependencies.config;
    this.userRepository = dependencies.userRepository;
    this.otpRepository = dependencies.otpRepository;
    this.refreshTokenRepository = dependencies.refreshTokenRepository;
    this.secretHasher = dependencies.secretHasher;
    this.aesGcmCipher = dependencies.aesGcmCipher;
    this.jwtTokenSigner = dependencies.jwtTokenSigner;
    this.emailSender = dependencies.emailSender;
    this.appleIdentityClient = dependencies.appleIdentityClient;
    this.rateLimiter = dependencies.rateLimiter;
    this.clock = dependencies.clock;
  }

  /**
   * 6桁 OTP を生成してソルト付き SHA-256 で保存し、Resend API 経由で送信する。
   *
   * @param emailRaw 入力メールアドレス
   * @param clientIp クライアント IP 識別子
   * @returns チャレンジ ID と有効期限
   */
  async requestOtp(
    emailRaw: string,
    clientIp: string,
  ): Promise<{ readonly challengeId: string; readonly expiresAt: string }> {
    const email = new EmailAddress(emailRaw);
    const now = this.clock.now();

    this.rateLimiter.checkAndConsume(
      `otp:request:cooldown:${email.toString()}`,
      1,
      OTP_EMAIL_COOLDOWN_SECONDS,
      now,
    );
    this.rateLimiter.checkAndConsume(
      `otp:request:email:${email.toString()}`,
      OTP_EMAIL_HOURLY_LIMIT,
      OTP_EMAIL_HOURLY_WINDOW_SECONDS,
      now,
    );
    this.rateLimiter.checkAndConsume(
      `otp:request:ip:${clientIp}`,
      OTP_IP_LIMIT,
      OTP_IP_WINDOW_SECONDS,
      now,
    );

    const otpCode = new OtpCode();
    const challengeId = crypto.randomUUID();
    const expiresAt = now.addSeconds(OTP_TTL_SECONDS);
    const otpCodeHash = await this.secretHasher.hashOtpCode(otpCode.toString(), challengeId);

    await this.otpRepository.create({
      challengeId,
      emailAddress: email,
      otpCodeHash,
      expiresAt,
      now,
    });

    try {
      await this.emailSender.sendOtpEmail(email, otpCode, OTP_TTL_MINUTES);
    } catch (error) {
      await this.otpRepository.deleteById(challengeId);
      throw error;
    }

    return {
      challengeId,
      expiresAt: expiresAt.toIsoString(),
    };
  }

  /**
   * OTP コードを検証し、未ログイン時はログインまたは新規登録、Bearer ログイン済時は明示的追加連携を実行する。
   *
   * @param input チャレンジ ID・6桁コード・端末名・初期表示名
   * @param authenticatedUser Bearer 認証済みユーザー（未ログイン時は null）
   * @param clientIp クライアント IP 識別子
   * @returns トークンペアまたは連携完了結果
   */
  async verifyOtp(
    input: {
      readonly challengeId: string;
      readonly code: string;
      readonly deviceName: string | null;
      readonly displayName: string | null;
    },
    authenticatedUser: UserRecord | null,
    clientIp: string,
  ): Promise<AuthOutcome> {
    const now = this.clock.now();
    this.rateLimiter.checkAndConsume(
      `otp:verify:ip:${clientIp}`,
      OTP_VERIFY_IP_LIMIT,
      OTP_VERIFY_IP_WINDOW_SECONDS,
      now,
    );

    if (authenticatedUser === null && input.deviceName === null) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', '項目 deviceName は必須です。', {
        field: 'deviceName',
      });
    }
    const validatedDisplayName =
      input.displayName !== null ? new DisplayName(input.displayName) : null;

    const otpRecord = await this.otpRepository.findById(input.challengeId);
    if (otpRecord === null) {
      throw new ApiError(401, 'INVALID_OTP', '認証コードが正しくないか有効期限が切れています。');
    }
    if (otpRecord.consumedDatetime !== null) {
      throw new ApiError(401, 'OTP_ALREADY_USED', 'この認証コードは既に使用されています。');
    }
    const expiresAt = new UtcTimestamp(otpRecord.expiresDatetime);
    if (now.isAtOrAfter(expiresAt)) {
      throw new ApiError(401, 'OTP_EXPIRED', '認証コードの有効期限が切れています。');
    }
    if (otpRecord.attemptCount >= OTP_MAX_ATTEMPTS) {
      throw new ApiError(401, 'OTP_ATTEMPTS_EXCEEDED', '認証コードの試行上限を超過しました。再発行してください。');
    }

    const matched = await this.secretHasher.verifyOtpCode(
      input.code,
      otpRecord.otpChallengeId,
      otpRecord.otpCodeHash,
    );
    if (!matched) {
      await this.otpRepository.incrementAttemptCount(otpRecord.otpChallengeId, now);
      throw new ApiError(401, 'INVALID_OTP', '認証コードが一致しません。');
    }

    const consumed = await this.otpRepository.consume(otpRecord.otpChallengeId, now);
    if (!consumed) {
      throw new ApiError(401, 'OTP_ALREADY_USED', 'この認証コードは既に使用されています。');
    }

    const email = new EmailAddress(otpRecord.emailAddress);
    const existingAuth = await this.userRepository.findAuth('EMAIL_OTP', email.toString());

    if (authenticatedUser !== null) {
      if (existingAuth !== null) {
        throw new ApiError(
          409,
          'AUTH_PROVIDER_ALREADY_LINKED',
          'このメールアドレスは既にアカウントへ連携されています。',
        );
      }
      await this.userRepository.linkAuth({
        userId: authenticatedUser.userId,
        providerType: 'EMAIL_OTP',
        providerSubjectId: email.toString(),
        emailAddress: email,
        appleRefreshTokenEnc: null,
        now,
      });
      return {
        linked: true,
        provider: 'EMAIL_OTP',
        user: {
          userId: authenticatedUser.userId,
          friendCode: authenticatedUser.friendCode,
          displayName: authenticatedUser.displayName,
          userStatus: authenticatedUser.userStatus,
        },
      };
    }

    const deviceName = input.deviceName;
    if (deviceName === null) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', '項目 deviceName は必須です。', {
        field: 'deviceName',
      });
    }

    if (existingAuth !== null) {
      const existingUser = await this.userRepository.findById(existingAuth.userId);
      if (existingUser === null || existingUser.userStatus !== 'ACTIVE') {
        throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは退会済みのためログインできません。');
      }
      const tokens = await this.issueSessionTokens(existingUser, deviceName, now);
      return {
        ...tokens,
        isNewUser: false,
      };
    }

    if (!email.isApplePrivateRelay()) {
      const matchedAppleUser = await this.userRepository.findActiveUserByProviderEmail('APPLE', email);
      if (matchedAppleUser !== null) {
        const linkedAuths = await this.userRepository.listAuthByUserId(matchedAppleUser.userId);
        const alreadyHasEmailOtp = linkedAuths.some((auth) => auth.authProviderType === 'EMAIL_OTP');
        if (!alreadyHasEmailOtp) {
          await this.userRepository.linkAuth({
            userId: matchedAppleUser.userId,
            providerType: 'EMAIL_OTP',
            providerSubjectId: email.toString(),
            emailAddress: email,
            appleRefreshTokenEnc: null,
            now,
          });
          const tokens = await this.issueSessionTokens(matchedAppleUser, deviceName, now);
          return {
            ...tokens,
            isNewUser: false,
          };
        }
      }
    }

    const localPartCandidate = email.toString().split('@')[0]?.slice(0, 16) ?? 'ユーザー';
    const resolvedDisplayName = validatedDisplayName ?? new DisplayName(localPartCandidate);

    const createdUser = await this.userRepository.createUserWithUniqueFriendCode({
      displayName: resolvedDisplayName,
      providerType: 'EMAIL_OTP',
      providerSubjectId: email.toString(),
      emailAddress: email,
      appleRefreshTokenEnc: null,
      now,
    });
    const tokens = await this.issueSessionTokens(createdUser, deviceName, now);
    return {
      ...tokens,
      isNewUser: true,
    };
  }

  /**
   * Sign in with Apple の ID Token 検証と認可コード交換を行い、ログイン・新規登録または明示的追加連携を実行する。
   *
   * @param input idToken・authorizationCode・端末名・初期表示名
   * @param authenticatedUser Bearer 認証済みユーザー（未ログイン時は null）
   * @returns トークンペアまたは連携完了結果
   */
  async authenticateWithApple(
    input: {
      readonly idToken: string;
      readonly authorizationCode: string;
      readonly deviceName: string | null;
      readonly displayName: string | null;
    },
    authenticatedUser: UserRecord | null,
  ): Promise<AuthOutcome> {
    if (authenticatedUser === null && input.deviceName === null) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', '項目 deviceName は必須です。', {
        field: 'deviceName',
      });
    }
    const validatedDisplayName =
      input.displayName !== null ? new DisplayName(input.displayName) : null;

    const now = this.clock.now();
    const allowedAudiences = [
      this.config.requireAppleBundleId(),
      this.config.requireAppleServiceId(),
    ];
    const verified = await this.appleIdentityClient.verifyIdToken(
      input.idToken,
      allowedAudiences,
      now,
    );
    const appleRefreshToken = await this.appleIdentityClient.exchangeAuthorizationCode(
      input.authorizationCode,
      verified.audience,
      now,
    );
    const appleCredential = new AppleRefreshCredential({
      clientId: verified.audience,
      refreshToken: appleRefreshToken,
    });
    const encryptedAppleRefreshToken = await this.aesGcmCipher.encrypt(
      appleCredential.toSerializedJson(),
    );
    const existingAuth = await this.userRepository.findAuth('APPLE', verified.subjectId);

    if (authenticatedUser !== null) {
      if (existingAuth !== null) {
        throw new ApiError(
          409,
          'AUTH_PROVIDER_ALREADY_LINKED',
          'この Apple アカウントは既に別のアカウントへ連携されています。',
        );
      }
      await this.userRepository.linkAuth({
        userId: authenticatedUser.userId,
        providerType: 'APPLE',
        providerSubjectId: verified.subjectId,
        emailAddress: verified.email,
        appleRefreshTokenEnc: encryptedAppleRefreshToken,
        now,
      });
      return {
        linked: true,
        provider: 'APPLE',
        user: {
          userId: authenticatedUser.userId,
          friendCode: authenticatedUser.friendCode,
          displayName: authenticatedUser.displayName,
          userStatus: authenticatedUser.userStatus,
        },
      };
    }

    const deviceName = input.deviceName;
    if (deviceName === null) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', '項目 deviceName は必須です。', {
        field: 'deviceName',
      });
    }

    if (existingAuth !== null) {
      const existingUser = await this.userRepository.findById(existingAuth.userId);
      if (existingUser === null || existingUser.userStatus !== 'ACTIVE') {
        throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは退会済みのためログインできません。');
      }
      await this.userRepository.updateAppleAuth(
        verified.subjectId,
        verified.email,
        encryptedAppleRefreshToken,
        now,
      );
      const tokens = await this.issueSessionTokens(existingUser, deviceName, now);
      return {
        ...tokens,
        isNewUser: false,
      };
    }

    if (verified.email !== null && verified.emailVerified && !verified.isPrivateEmail) {
      const matchedEmailUser = await this.userRepository.findActiveUserByProviderEmail(
        'EMAIL_OTP',
        verified.email,
      );
      if (matchedEmailUser !== null) {
        const linkedAuths = await this.userRepository.listAuthByUserId(matchedEmailUser.userId);
        const alreadyHasApple = linkedAuths.some((auth) => auth.authProviderType === 'APPLE');
        if (!alreadyHasApple) {
          await this.userRepository.linkAuth({
            userId: matchedEmailUser.userId,
            providerType: 'APPLE',
            providerSubjectId: verified.subjectId,
            emailAddress: verified.email,
            appleRefreshTokenEnc: encryptedAppleRefreshToken,
            now,
          });
          const tokens = await this.issueSessionTokens(matchedEmailUser, deviceName, now);
          return {
            ...tokens,
            isNewUser: false,
          };
        }
      }
    }

    const defaultNameCandidate =
      verified.email !== null && !verified.isPrivateEmail
        ? (verified.email.toString().split('@')[0]?.slice(0, 16) ?? 'ユーザー')
        : 'ユーザー';
    const resolvedDisplayName = validatedDisplayName ?? new DisplayName(defaultNameCandidate);

    const createdUser = await this.userRepository.createUserWithUniqueFriendCode({
      displayName: resolvedDisplayName,
      providerType: 'APPLE',
      providerSubjectId: verified.subjectId,
      emailAddress: verified.email,
      appleRefreshTokenEnc: encryptedAppleRefreshToken,
      now,
    });
    const tokens = await this.issueSessionTokens(createdUser, deviceName, now);
    return {
      ...tokens,
      isNewUser: true,
    };
  }

  /**
   * リフレッシュトークンをローテーションし、新しい Access Token と Refresh Token ペアを発行する。
   * 既に失効済みのリフレッシュトークン再利用を検知した場合は該当ユーザーの全有効トークンを即時失効する。
   *
   * @param refreshTokenRaw 平文リフレッシュトークン
   * @param deviceNameOverride 更新時端末名（省略時は既存端末名を継承）
   * @returns 新しいトークンペアとユーザー情報
   */
  async refreshSession(
    refreshTokenRaw: string,
    deviceNameOverride: string | null,
  ): Promise<AuthTokenOutcome> {
    const now = this.clock.now();
    const tokenHash = await this.secretHasher.hashToken(refreshTokenRaw);
    const existingRecord = await this.refreshTokenRepository.findByTokenHash(tokenHash);
    if (existingRecord === null) {
      throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'リフレッシュトークンが無効です。再度ログインしてください。');
    }

    if (existingRecord.revokedDatetime !== null) {
      await this.refreshTokenRepository.revokeAllActiveByUserId(existingRecord.userId, now);
      throw new ApiError(
        401,
        'REFRESH_TOKEN_REUSED',
        '無効化されたリフレッシュトークンの再利用を検知したため全端末のセッションを失効しました。再度ログインしてください。',
      );
    }

    const expiresAt = new UtcTimestamp(existingRecord.expiresDatetime);
    if (now.isAtOrAfter(expiresAt)) {
      throw new ApiError(401, 'REFRESH_TOKEN_EXPIRED', 'リフレッシュトークンの有効期限が切れています。再度ログインしてください。');
    }

    const user = await this.userRepository.findById(existingRecord.userId);
    if (user === null || user.userStatus !== 'ACTIVE') {
      throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは退会済みのため更新できません。');
    }

    const revoked = await this.refreshTokenRepository.revokeIfActive(tokenHash, now);
    if (!revoked) {
      await this.refreshTokenRepository.revokeAllActiveByUserId(existingRecord.userId, now);
      throw new ApiError(
        401,
        'REFRESH_TOKEN_REUSED',
        '無効化されたリフレッシュトークンの再利用を検知したため全端末のセッションを失効しました。再度ログインしてください。',
      );
    }

    const nextDeviceName = deviceNameOverride ?? existingRecord.deviceName;
    return this.issueSessionTokens(user, nextDeviceName, now);
  }

  /**
   * Bearer 認証済み本人が所有する指定リフレッシュトークンを失効する。
   * 他者所有トークン指定時は 403 Forbidden、不在時は 404 Not Found を送出する。
   *
   * @param refreshTokenRaw 平文リフレッシュトークン
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns ログアウト結果
   */
  async logout(
    refreshTokenRaw: string,
    authenticatedUser: UserRecord,
  ): Promise<{ readonly loggedOut: true }> {
    const now = this.clock.now();
    const tokenHash = await this.secretHasher.hashToken(refreshTokenRaw);
    const existingRecord = await this.refreshTokenRepository.findByTokenHash(tokenHash);
    if (existingRecord === null) {
      throw new ApiError(404, 'REFRESH_TOKEN_NOT_FOUND', '対象のリフレッシュトークンが見つかりません。');
    }
    if (existingRecord.userId !== authenticatedUser.userId) {
      throw new ApiError(403, 'FORBIDDEN', '他の利用者のセッションは操作できません。');
    }
    if (existingRecord.revokedDatetime === null) {
      await this.refreshTokenRepository.revokeIfActive(tokenHash, now);
    }
    return { loggedOut: true };
  }

  /**
   * 指定ユーザーに対する Access Token（15分）と Refresh Token（30日）のペアを発行し D1 へ永続化する。
   *
   * @param user 対象有効ユーザー
   * @param deviceName 端末識別表示名
   * @param now 発行基準日時
   * @returns 発行済みトークンペアとユーザープロフィール
   */
  async issueSessionTokens(
    user: UserRecord,
    deviceName: string,
    now: UtcTimestamp,
  ): Promise<AuthTokenOutcome> {
    const signedAccess = await this.jwtTokenSigner.signAccessToken(user.userId, now);
    const rawRefreshToken = new OpaqueToken(32).toString();
    const refreshTokenHash = await this.secretHasher.hashToken(rawRefreshToken);
    const refreshExpiresAt = now.addSeconds(REFRESH_TOKEN_TTL_SECONDS);

    await this.refreshTokenRepository.create({
      tokenHash: refreshTokenHash,
      userId: user.userId,
      deviceName,
      expiresAt: refreshExpiresAt,
      now,
    });

    return {
      accessToken: signedAccess.token,
      accessTokenExpiresAt: signedAccess.expiresAt.toIsoString(),
      refreshToken: rawRefreshToken,
      refreshTokenExpiresAt: refreshExpiresAt.toIsoString(),
      user: {
        userId: user.userId,
        friendCode: user.friendCode,
        displayName: user.displayName,
        userStatus: user.userStatus,
      },
    };
  }
}
