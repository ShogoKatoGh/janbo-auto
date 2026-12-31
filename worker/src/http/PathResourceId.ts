import { ApiError } from '../errors/ApiError.js';

/**
 * REST API パスの単一識別子セグメント（例: /api/v1/guests/:guestPlayerId）を解析・URL デコードして保持する小粒クラス。
 */
export class PathResourceId {
  private readonly value: string;

  /**
   * コレクションパス配下の単一セグメントを抽出し、URL デコードおよび非空検証を行って生成する。
   *
   * @param pathname リクエストパス全体
   * @param collectionPath コレクションのベースパス（末尾スラッシュなし）
   */
  constructor(pathname: string, collectionPath: string) {
    const prefix = `${collectionPath}/`;
    if (!pathname.startsWith(prefix)) {
      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }
    const rawSegment = pathname.slice(prefix.length);
    if (rawSegment.length === 0 || rawSegment.includes('/')) {
      throw new ApiError(404, 'NOT_FOUND', '指定されたエンドポイントは見つかりません。');
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSegment);
    } catch {
      throw new ApiError(
        400,
        'INVALID_PATH_PARAMETER',
        'パスパラメータの URL エンコード形式が不正です。',
      );
    }
    const trimmed = decoded.trim();
    if (trimmed.length === 0) {
      throw new ApiError(400, 'INVALID_PATH_PARAMETER', 'パスパラメータの識別子が空です。');
    }
    this.value = trimmed;
  }

  /**
   * 検証・デコード済みの識別子文字列を返す。
   *
   * @returns リソース識別子
   */
  toString(): string {
    return this.value;
  }
}
