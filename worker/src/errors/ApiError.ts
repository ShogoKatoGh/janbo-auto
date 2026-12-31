/**
 * API 共通エラー応答で許可する HTTP ステータスコード型。
 */
export type ApiErrorStatus = 400 | 401 | 403 | 404 | 405 | 409 | 410 | 426 | 429 | 500 | 503;

/**
 * 統一エラー応答ボディの JSON 構造。
 */
export interface ApiErrorResponseBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
}

/**
 * クラウド API 共通の統一エラーを表す結果クラス。
 */
export class ApiError extends Error {
  readonly status: ApiErrorStatus;
  readonly code: string;
  readonly details: unknown;

  /**
   * 統一エラーインスタンスを生成する。
   *
   * @param status HTTP ステータスコード
   * @param code エラーコード
   * @param message 利用者向け日本語メッセージ
   * @param details 競合スナップショット等の任意詳細情報
   */
  constructor(status: ApiErrorStatus, code: string, message: string, details?: unknown) {
    const trimmedCode = code.trim();
    const trimmedMessage = message.trim();
    if (trimmedCode.length === 0) {
      throw new RangeError('エラーコードは空にできません。');
    }
    if (trimmedMessage.length === 0) {
      throw new RangeError('エラーメッセージは空にできません。');
    }
    super(trimmedMessage);
    this.name = 'ApiError';
    this.status = status;
    this.code = trimmedCode;
    this.details = details;
  }

  /**
   * 統一 JSON 応答ボディを生成して返す。
   *
   * @returns エラー応答オブジェクト
   */
  toResponseBody(): ApiErrorResponseBody {
    if (this.details === undefined) {
      return {
        error: {
          code: this.code,
          message: this.message,
        },
      };
    }
    return {
      error: {
        code: this.code,
        message: this.message,
        details: this.details,
      },
    };
  }

  /**
   * 統一 JSON 形式の HTTP レスポンスを生成して返す。
   *
   * @param baseHeaders セキュリティヘッダおよび CORS ヘッダ
   * @returns HTTP レスポンス
   */
  toResponse(baseHeaders?: Headers): Response {
    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(this.toResponseBody()), {
      status: this.status,
      headers,
    });
  }
}
