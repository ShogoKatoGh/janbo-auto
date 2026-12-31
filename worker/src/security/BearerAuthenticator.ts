import type { Clock } from '../clock/Clock.js';
import { ApiError } from '../errors/ApiError.js';
import type { UserRecord, UserRepository } from '../repositories/UserRepository.js';
import type { JwtTokenSigner } from './JwtTokenSigner.js';

const BEARER_PREFIX = 'Bearer ';

/**
 * Authorization: Bearer ヘッダの JWT 検証とユーザー照合を担う共通認証クラス。
 */
export class BearerAuthenticator {
  private readonly jwtTokenSigner: JwtTokenSigner;
  private readonly userRepository: UserRepository;
  private readonly clock: Clock;

  /**
   * JWT 署名器・ユーザーリポジトリ・時計を保持する認証器を生成する。
   *
   * @param jwtTokenSigner JWT 署名・検証器
   * @param userRepository ユーザーリポジトリ
   * @param clock 現在 UTC 日時取得時計
   */
  constructor(
    jwtTokenSigner: JwtTokenSigner,
    userRepository: UserRepository,
    clock: Clock,
  ) {
    this.jwtTokenSigner = jwtTokenSigner;
    this.userRepository = userRepository;
    this.clock = clock;
  }

  /**
   * Bearer トークンの JWT 署名・期限・ユーザー実在を検証し、ACTIVE・DELETED いずれの UserRecord も返す。
   * トークン欠落・不正・期限切れ・ユーザー不在は 401 Unauthorized を送出する（DELETE /api/v1/account の STATE-M_USER-004 判定用）。
   *
   * @param request 受信 HTTP リクエスト
   * @returns 検証済みユーザーレコード
   */
  async authenticateAllowDeleted(request: Request): Promise<UserRecord> {
    const authHeader = request.headers.get('Authorization');
    if (authHeader === null || !authHeader.startsWith(BEARER_PREFIX)) {
      throw new ApiError(401, 'UNAUTHORIZED', 'ログイン認証が必要です。');
    }
    const token = authHeader.slice(BEARER_PREFIX.length).trim();
    if (token.length === 0) {
      throw new ApiError(401, 'UNAUTHORIZED', 'アクセストークンが指定されていません。');
    }
    const verified = await this.jwtTokenSigner.verifyAccessToken(token, this.clock.now());
    const user = await this.userRepository.findById(verified.userId);
    if (user === null) {
      throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
    }
    return user;
  }

  /**
   * Bearer トークンを必須検証し、ACTIVE なログインユーザーレコードを返す。
   * トークン欠落・不正・期限切れ・ユーザー不在・DELETED ユーザーは 401 Unauthorized を送出する。
   *
   * @param request 受信 HTTP リクエスト
   * @returns 有効なログインユーザーレコード
   */
  async authenticateRequired(request: Request): Promise<UserRecord> {
    const user = await this.authenticateAllowDeleted(request);
    if (user.userStatus !== 'ACTIVE') {
      throw new ApiError(401, 'ACCOUNT_DELETED', 'このアカウントは現在利用できません。');
    }
    return user;
  }

  /**
   * Authorization ヘッダが付与されている場合のみ厳格検証し、未付与時は null を返す。
   * ヘッダ付与時にトークンが不正・期限切れ・DELETED ユーザーの場合は素通りさせず 401 を送出する。
   *
   * @param request 受信 HTTP リクエスト
   * @returns ログイン済みユーザーレコード（未付与時は null）
   */
  async authenticateOptional(request: Request): Promise<UserRecord | null> {
    const authHeader = request.headers.get('Authorization');
    if (authHeader === null) {
      return null;
    }
    return this.authenticateRequired(request);
  }
}
