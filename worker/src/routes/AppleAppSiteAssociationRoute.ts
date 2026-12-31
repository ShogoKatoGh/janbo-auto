import type { WorkerConfig } from '../config/WorkerConfig.js';
import { ApiError } from '../errors/ApiError.js';

const INVITE_UNIVERSAL_LINK_PATH = '/invite/*';
const AASA_CACHE_CONTROL = 'public, max-age=3600';

/**
 * Apple Universal Links 用の `/.well-known/apple-app-site-association` JSON 配信を担うルートクラス。
 * 招待リンク（`/invite/*`）を iOS ネイティブアプリで直接起動する関連付けを返し、閲覧共有（`/s/*`）はブラウザ閲覧のまま維持する。
 */
export class AppleAppSiteAssociationRoute {
  private readonly config: WorkerConfig;

  /**
   * Apple Team ID および Bundle ID を参照する設定保持クラスを受け取りルートを生成する。
   *
   * @param config Workers 実行環境設定
   */
  constructor(config: WorkerConfig) {
    this.config = config;
  }

  /**
   * `GET /.well-known/apple-app-site-association` リクエストを処理して AASA JSON を返す。
   * `APPLE_TEAM_ID` または `APPLE_BUNDLE_ID` 未設定時は暗黙補完せず 500 CONFIG_MISSING を送出する。
   *
   * @param request 受信 HTTP リクエスト
   * @param baseHeaders 共通セキュリティヘッダおよび CORS ヘッダ
   * @returns AASA JSON レスポンス
   */
  handle(request: Request, baseHeaders: Headers): Response {
    if (request.method !== 'GET') {
      baseHeaders.set('Allow', 'GET, OPTIONS');
      throw new ApiError(
        405,
        'METHOD_NOT_ALLOWED',
        'このエンドポイントでは指定された HTTP メソッドを使用できません。',
      );
    }

    const teamId = this.config.requireAppleTeamId();
    const bundleId = this.config.requireAppleBundleId();
    const appId = `${teamId}.${bundleId}`;

    const body = {
      applinks: {
        details: [
          {
            appIDs: [appId],
            components: [
              {
                '/': INVITE_UNIVERSAL_LINK_PATH,
                comment: '対局招待リンクを iOS アプリで直接起動する',
              },
            ],
          },
        ],
      },
    };

    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');
    headers.set('Cache-Control', AASA_CACHE_CONTROL);

    return new Response(JSON.stringify(body), {
      status: 200,
      headers,
    });
  }
}
