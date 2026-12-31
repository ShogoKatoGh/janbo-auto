import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { PathResourceId } from '../http/PathResourceId.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { FriendRespondAction, FriendService } from '../services/FriendService.js';

const FRIENDS_COLLECTION_PATH = '/api/v1/friends';
const FRIEND_REQUESTS_PATH = '/api/v1/friends/requests';
const RESPOND_SUFFIX = '/respond';
const ALIAS_SUFFIX = '/alias';
const BLOCK_SUFFIX = '/block';
const ALLOWED_RESPOND_ACTIONS: ReadonlySet<FriendRespondAction> = new Set(['APPROVE', 'REJECT']);

/**
 * フレンド管理・別名・ブロックエンドポイント（/api/v1/friends 配下全7種）の HTTP 入口プログラムクラス。
 */
export class FriendRoute {
  private readonly friendService: FriendService;
  private readonly bearerAuthenticator: BearerAuthenticator;

  /**
   * フレンドサービスと Bearer 認証器を保持するルートを生成する。
   *
   * @param friendService フレンド管理サービス
   * @param bearerAuthenticator Bearer 認証器
   */
  constructor(friendService: FriendService, bearerAuthenticator: BearerAuthenticator) {
    this.friendService = friendService;
    this.bearerAuthenticator = bearerAuthenticator;
  }

  /**
   * /api/v1/friends 配下のリクエストを処理して JSON レスポンスを返す。
   *
   * @param request 受信 HTTP リクエスト
   * @param url 解析済みリクエスト URL
   * @param baseHeaders 共通セキュリティヘッダおよび CORS ヘッダ
   * @returns HTTP レスポンス
   */
  async handle(request: Request, url: URL, baseHeaders: Headers): Promise<Response> {
    const pathname = url.pathname;
    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');

    // 1. GET /api/v1/friends（一覧取得 / ?friendCode= 完全一致検索）
    if (pathname === FRIENDS_COLLECTION_PATH) {
      if (request.method !== 'GET') {
        baseHeaders.set('Allow', 'GET, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      if (url.searchParams.has('friendCode')) {
        const rawFriendCode = url.searchParams.get('friendCode') ?? '';
        const result = await this.friendService.searchByFriendCode(
          authenticatedUser,
          rawFriendCode,
        );
        return new Response(JSON.stringify(result), {
          status: 200,
          headers,
        });
      }
      const result = await this.friendService.listFriends(authenticatedUser);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    // 2. POST /api/v1/friends/requests（フレンド申請・再申請）
    if (pathname === FRIEND_REQUESTS_PATH) {
      if (request.method !== 'POST') {
        baseHeaders.set('Allow', 'POST, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      let parsedJson: unknown;
      try {
        parsedJson = await request.json();
      } catch {
        throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
      }
      const body = new JsonRequestBody(parsedJson);
      const friendCode = body.requireString('friendCode');
      const result = await this.friendService.sendRequest(authenticatedUser, friendCode);
      return new Response(JSON.stringify(result), {
        status: 201,
        headers,
      });
    }

    // 3. POST /api/v1/friends/requests/:requesterId/respond（申請承認・拒否）
    if (pathname.startsWith(`${FRIEND_REQUESTS_PATH}/`)) {
      if (!pathname.endsWith(RESPOND_SUFFIX)) {
        throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
      }
      const requesterPath = pathname.slice(0, -RESPOND_SUFFIX.length);
      const requesterId = new PathResourceId(requesterPath, FRIEND_REQUESTS_PATH).toString();
      if (request.method !== 'POST') {
        baseHeaders.set('Allow', 'POST, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      let parsedJson: unknown;
      try {
        parsedJson = await request.json();
      } catch {
        throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
      }
      const body = new JsonRequestBody(parsedJson);
      const action = body.requireAllowedString(
        'action',
        ALLOWED_RESPOND_ACTIONS,
        'INVALID_FRIEND_ACTION',
        '項目 action は APPROVE または REJECT で指定してください。',
      );
      const baseVersion = body.requireInteger('baseVersion', 1);
      const result = await this.friendService.respondToRequest(
        authenticatedUser,
        requesterId,
        action,
        baseVersion,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    const prefix = `${FRIENDS_COLLECTION_PATH}/`;
    if (!pathname.startsWith(prefix)) {
      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }

    const remainder = pathname.slice(prefix.length);

    // 4. DELETE /api/v1/friends/:userId（申請取り下げ・フレンド解除）
    if (!remainder.includes('/')) {
      const counterpartUserId = new PathResourceId(pathname, FRIENDS_COLLECTION_PATH).toString();
      if (request.method !== 'DELETE') {
        baseHeaders.set('Allow', 'DELETE, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      let baseVersion: number | null = null;
      const rawDeleteText = await request.text();
      if (rawDeleteText.trim().length > 0) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawDeleteText);
        } catch {
          throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
        }
        const body = new JsonRequestBody(parsedJson);
        baseVersion = body.optionalInteger('baseVersion', 1);
      }
      const result = await this.friendService.removeFriendOrRequest(
        authenticatedUser,
        counterpartUserId,
        baseVersion,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    // 5. PATCH /api/v1/friends/:userId/alias（成立済みフレンドの自分専用別名設定・解除）
    if (remainder.endsWith(ALIAS_SUFFIX)) {
      const userPath = pathname.slice(0, -ALIAS_SUFFIX.length);
      const counterpartUserId = new PathResourceId(userPath, FRIENDS_COLLECTION_PATH).toString();
      if (request.method !== 'PATCH') {
        baseHeaders.set('Allow', 'PATCH, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      let parsedJson: unknown;
      try {
        parsedJson = await request.json();
      } catch {
        throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
      }
      const body = new JsonRequestBody(parsedJson);
      const aliasName = body.requireNullableString('aliasName');
      const baseVersion = body.requireInteger('baseVersion', 1);
      const result = await this.friendService.updateAlias(
        authenticatedUser,
        counterpartUserId,
        aliasName,
        baseVersion,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    // 6. POST / DELETE /api/v1/friends/:userId/block（ブロック実行・解除）
    if (remainder.endsWith(BLOCK_SUFFIX)) {
      const userPath = pathname.slice(0, -BLOCK_SUFFIX.length);
      const counterpartUserId = new PathResourceId(userPath, FRIENDS_COLLECTION_PATH).toString();
      if (request.method !== 'POST' && request.method !== 'DELETE') {
        baseHeaders.set('Allow', 'POST, DELETE, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }
      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      if (request.method === 'POST') {
        let parsedJson: unknown;
        try {
          parsedJson = await request.json();
        } catch {
          throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
        }
        const body = new JsonRequestBody(parsedJson);
        const baseVersion = body.requireInteger('baseVersion', 1);
        const result = await this.friendService.blockUser(
          authenticatedUser,
          counterpartUserId,
          baseVersion,
        );
        return new Response(JSON.stringify(result), {
          status: 200,
          headers,
        });
      }

      let baseVersion: number | null = null;
      const rawText = await request.text();
      if (rawText.trim().length > 0) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
        }
        const body = new JsonRequestBody(parsedJson);
        baseVersion = body.optionalInteger('baseVersion', 1);
      }
      const result = await this.friendService.unblockUser(
        authenticatedUser,
        counterpartUserId,
        baseVersion,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
  }
}
