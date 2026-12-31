import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { PathResourceId } from '../http/PathResourceId.js';
import type { BearerAuthenticator } from '../security/BearerAuthenticator.js';
import type { ScoringRuleService } from '../services/ScoringRuleService.js';

const RULES_COLLECTION_PATH = '/api/v1/rules';

/**
 * 計算ルール台帳 CRUD エンドポイント（GET/POST /api/v1/rules・PATCH/DELETE /api/v1/rules/:scoringRuleId）の HTTP 入口プログラムクラス。
 */
export class RuleRoute {
  private readonly scoringRuleService: ScoringRuleService;
  private readonly bearerAuthenticator: BearerAuthenticator;

  /**
   * 計算ルール台帳サービスと Bearer 認証器を保持するルートを生成する。
   *
   * @param scoringRuleService 計算ルール台帳サービス
   * @param bearerAuthenticator Bearer 認証器
   */
  constructor(
    scoringRuleService: ScoringRuleService,
    bearerAuthenticator: BearerAuthenticator,
  ) {
    this.scoringRuleService = scoringRuleService;
    this.bearerAuthenticator = bearerAuthenticator;
  }

  /**
   * /api/v1/rules および /api/v1/rules/:scoringRuleId のリクエストを処理して JSON レスポンスを返す。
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

    if (pathname === RULES_COLLECTION_PATH) {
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
        const result = await this.scoringRuleService.listRules(authenticatedUser);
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
      const result = await this.scoringRuleService.createRule(authenticatedUser, body);
      return new Response(JSON.stringify(result), {
        status: 201,
        headers,
      });
    }

    const scoringRuleId = new PathResourceId(pathname, RULES_COLLECTION_PATH).toString();
    if (request.method !== 'PATCH' && request.method !== 'DELETE') {
      baseHeaders.set('Allow', 'PATCH, DELETE, OPTIONS');
      throw new ApiError(
        405,
        'METHOD_NOT_ALLOWED',
        'このエンドポイントでは指定された HTTP メソッドを使用できません。',
      );
    }

    const authenticatedUser = await this.bearerAuthenticator.authenticateRequired(request);
    if (request.method === 'PATCH') {
      let parsedJson: unknown;
      try {
        parsedJson = await request.json();
      } catch {
        throw new ApiError(400, 'INVALID_JSON', 'リクエストボディの JSON 構文が不正です。');
      }
      const body = new JsonRequestBody(parsedJson);
      const result = await this.scoringRuleService.updateRule(
        authenticatedUser,
        scoringRuleId,
        body,
      );
      return new Response(JSON.stringify(result), {
        status: 200,
        headers,
      });
    }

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

    const result = await this.scoringRuleService.deleteRule(
      authenticatedUser,
      scoringRuleId,
      baseVersion,
    );
    return new Response(JSON.stringify(result), {
      status: 200,
      headers,
    });
  }
}
