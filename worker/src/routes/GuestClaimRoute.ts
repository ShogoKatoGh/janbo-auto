import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { PathResourceId } from '../http/PathResourceId.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { GuestClaimService } from '../services/GuestClaimService.js';

const GUEST_CLAIMS_COLLECTION_PATH = '/api/v1/guest-claims';
const APPROVE_SUFFIX = '/approve';
const REJECT_SUFFIX = '/reject';
const CANCEL_SUFFIX = '/cancel';

/**
 * 過去ゲスト一括引き継ぎエンドポイント（GET/POST /api/v1/guest-claims・POST /api/v1/guest-claims/:claimId/{approve,reject,cancel}）の HTTP 入口プログラムクラス。
 */
export class GuestClaimRoute {
  private readonly guestClaimService: GuestClaimService;
  private readonly bearerAuthenticator: BearerAuthenticator;

  /**
   * 引き継ぎサービスと Bearer 認証器を保持するルートを生成する。
   *
   * @param guestClaimService 過去ゲスト一括引き継ぎサービス
   * @param bearerAuthenticator Bearer 認証器
   */
  constructor(
    guestClaimService: GuestClaimService,
    bearerAuthenticator: BearerAuthenticator,
  ) {
    this.guestClaimService = guestClaimService;
    this.bearerAuthenticator = bearerAuthenticator;
  }

  /**
   * /api/v1/guest-claims 配下のリクエストを処理して JSON レスポンスを返す。
   *
   * @param request 受信 HTTP リクエスト
   * @param pathname リクエストパス
   * @param baseHeaders 共通セキュリティヘッダおよび CORS ヘッダ
   * @returns HTTP レスポンス
   */
  async handle(
    request: Request,
    pathname: string,
    baseHeaders: Headers,
  ): Promise<Response> {
    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');

    // 1. GET / POST /api/v1/guest-claims
    if (pathname === GUEST_CLAIMS_COLLECTION_PATH) {
      if (request.method !== 'GET' && request.method !== 'POST') {
        baseHeaders.set('Allow', 'GET, POST, OPTIONS');
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          'このエンドポイントでは指定された HTTP メソッドを使用できません。',
        );
      }

      const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
      if (request.method === 'GET') {
        const result = await this.guestClaimService.listClaims(authenticatedUser);
        return new Response(JSON.stringify(result), {
          status: 200,
          headers,
        });
      }

      let parsedJson: unknown;
      try {
        parsedJson = await request.json();
      } catch {
        throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
      }
      const body = new JsonRequestBody(parsedJson);
      const result = await this.guestClaimService.createClaim(authenticatedUser, body);
      return new Response(JSON.stringify(result), {
        status: 201,
        headers,
      });
    }

    // 2. POST /api/v1/guest-claims/:claimId/{approve,reject,cancel}
    const prefix = `${GUEST_CLAIMS_COLLECTION_PATH}/`;
    if (!pathname.startsWith(prefix)) {
      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }

    let action: 'approve' | 'reject' | 'cancel' | null = null;
    let claimPath = '';
    if (pathname.endsWith(APPROVE_SUFFIX)) {
      action = 'approve';
      claimPath = pathname.slice(0, -APPROVE_SUFFIX.length);
    } else if (pathname.endsWith(REJECT_SUFFIX)) {
      action = 'reject';
      claimPath = pathname.slice(0, -REJECT_SUFFIX.length);
    } else if (pathname.endsWith(CANCEL_SUFFIX)) {
      action = 'cancel';
      claimPath = pathname.slice(0, -CANCEL_SUFFIX.length);
    }

    if (action === null) {
      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }

    const claimId = new PathResourceId(claimPath, GUEST_CLAIMS_COLLECTION_PATH).toString();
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

    if (action === 'approve') {
      const result = await this.guestClaimService.approveClaim(authenticatedUser, claimId, body);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }
    if (action === 'reject') {
      const result = await this.guestClaimService.rejectClaim(authenticatedUser, claimId, body);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }
    const result = await this.guestClaimService.cancelClaim(authenticatedUser, claimId, body);
    return new Response(JSON.stringify(result), {
      status: 200,
      headers,
    });
  }
}
