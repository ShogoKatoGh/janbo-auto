import { ApiError } from '../errors/ApiError.js';
import { ClientIp } from '../http/ClientIp.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { PathResourceId } from '../http/PathResourceId.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { SessionInviteService } from '../services/SessionInviteService.js';
import { ParticipantSlotNo } from '../values/ParticipantSlotNo.js';

const SESSIONS_COLLECTION_PATH = '/api/v1/sessions';
const INVITES_COLLECTION_PATH = '/api/v1/invites';
const INVITES_SUBPATH = '/invites';
const CLAIM_SUFFIX = '/claim';

/**
 * 対局招待 URL／QR エンドポイント（POST /api/v1/sessions/:id/invites・DELETE /api/v1/sessions/:id/invites/:slotNo・GET/POST /api/v1/invites/:inviteToken/claim）の HTTP 入口プログラムクラス。
 */
export class SessionInviteRoute {
  private readonly sessionInviteService: SessionInviteService;
  private readonly bearerAuthenticator: BearerAuthenticator;

  /**
   * 対局招待サービスと Bearer 認証器を保持するルートを生成する。
   *
   * @param sessionInviteService 対局招待サービス
   * @param bearerAuthenticator Bearer 認証器
   */
  constructor(
    sessionInviteService: SessionInviteService,
    bearerAuthenticator: BearerAuthenticator,
  ) {
    this.sessionInviteService = sessionInviteService;
    this.bearerAuthenticator = bearerAuthenticator;
  }

  /**
   * 対局招待系リクエストを処理して JSON レスポンスを返す。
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

    // 1. /api/v1/sessions/:id/invites および /api/v1/sessions/:id/invites/:slotNo
    const sessionPrefix = `${SESSIONS_COLLECTION_PATH}/`;
    if (pathname.startsWith(sessionPrefix)) {
      const remainder = pathname.slice(sessionPrefix.length);
      const slashIndex = remainder.indexOf('/');
      if (slashIndex < 0) {
        throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
      }
      const sessionPath = `${SESSIONS_COLLECTION_PATH}/${remainder.slice(0, slashIndex)}`;
      const subPath = remainder.slice(slashIndex);
      const gameSessionId = new PathResourceId(sessionPath, SESSIONS_COLLECTION_PATH).toString();

      // 1a. POST /api/v1/sessions/:id/invites
      if (subPath === INVITES_SUBPATH) {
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
        const slotNo = new ParticipantSlotNo(body.requireInteger('slotNo'));
        const clientIp = new ClientIp(request).toString();

        const result = await this.sessionInviteService.issueInvite(
          authenticatedUser,
          gameSessionId,
          slotNo,
          clientIp,
        );
        return new Response(JSON.stringify(result), {
          status: 201,
          headers,
        });
      }

      // 1b. DELETE /api/v1/sessions/:id/invites/:slotNo
      if (subPath.startsWith(`${INVITES_SUBPATH}/`)) {
        const rawSlotSegment = new PathResourceId(subPath, INVITES_SUBPATH).toString();
        if (request.method !== 'DELETE') {
          baseHeaders.set('Allow', 'DELETE, OPTIONS');
          throw new ApiError(
            405,
            'METHOD_NOT_ALLOWED',
            'このエンドポイントでは指定された HTTP メソッドを使用できません。',
          );
        }
        const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
        const slotNo = new ParticipantSlotNo(rawSlotSegment);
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
        const result = await this.sessionInviteService.revokeInvite(
          authenticatedUser,
          gameSessionId,
          slotNo,
          baseVersion,
        );
        return new Response(JSON.stringify(result), {
          status: 200,
          headers,
        });
      }

      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }

    // 2. GET / POST /api/v1/invites/:inviteToken/claim
    const invitePrefix = `${INVITES_COLLECTION_PATH}/`;
    if (pathname.startsWith(invitePrefix) && pathname.endsWith(CLAIM_SUFFIX)) {
      const tokenPath = pathname.slice(0, -CLAIM_SUFFIX.length);
      const inviteToken = new PathResourceId(tokenPath, INVITES_COLLECTION_PATH).toString();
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
        const result = await this.sessionInviteService.inspectInvite(
          authenticatedUser,
          inviteToken,
        );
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
      const result = await this.sessionInviteService.claimInvite(
        authenticatedUser,
        inviteToken,
        body,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

    throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
  }
}
