import { ApiError } from '../errors/ApiError.js';

/**
 * HTTP リクエストの JSON オブジェクトボディを保持し、型安全な項目抽出と検証を担うクラス。
 */
export class JsonRequestBody {
  private readonly fields: Record<string, unknown>;

  /**
   * 解析済み JSON 値がオブジェクトであることを検証して保持する。
   *
   * @param parsed JSON.parse 済みの値
   */
  constructor(parsed: unknown) {
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new ApiError(400, 'INVALID_REQUEST_BODY', 'リクエストボディは JSON オブジェクトで指定してください。');
    }
    this.fields = parsed as Record<string, unknown>;
  }

  /**
   * 必須の非空文字列項目を取得する。
   *
   * @param fieldName 項目物理名
   * @returns 前後空白除去済みの非空文字列
   */
  requireString(fieldName: string): string {
    const raw = this.fields[fieldName];
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', `項目 ${fieldName} は必須です。`, {
        field: fieldName,
      });
    }
    return raw.trim();
  }

  /**
   * 任意の文字列項目を取得する。未定義または null は null を返し、文字列以外または空白のみは拒否する。
   *
   * @param fieldName 項目物理名
   * @returns 前後空白除去済みの文字列または null
   */
  optionalString(fieldName: string): string | null {
    const raw = this.fields[fieldName];
    if (raw === undefined || raw === null) {
      return null;
    }
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', `項目 ${fieldName} の形式が不正です。`, {
        field: fieldName,
      });
    }
    return raw.trim();
  }
}
