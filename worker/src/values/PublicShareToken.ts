import { ApiError } from '../errors/ApiError.js';

const MIN_PUBLIC_TOKEN_LENGTH = 22;
const MAX_PUBLIC_TOKEN_LENGTH = 128;
const PUBLIC_TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * 対局共有 URL（/s/:publicToken・/api/v1/public-shares/:publicToken*）の公開トークンの
 * URL デコード・長さ（22〜128文字）・文字種（URL 安全英数字・ハイフン・アンダースコア）検証を担う不変小粒クラス。
 */
export class PublicShareToken {
  private readonly value: string;

  /**
   * 生の URL パスセグメントまたはトークン文字列を URL デコードおよび形式検証して生成する。
   * 空文字・スラッシュ混入・不正パーセントエンコード・長さ不足/超過・許可外文字はいずれも 404 PUBLIC_SHARE_NOT_FOUND を送出する。
   *
   * @param rawSegment 生のトークンパスセグメントまたはトークン文字列
   */
  constructor(rawSegment: string) {
    if (rawSegment.length === 0 || rawSegment.includes('/')) {
      throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSegment);
    } catch {
      throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
    }

    if (
      decoded.length < MIN_PUBLIC_TOKEN_LENGTH ||
      decoded.length > MAX_PUBLIC_TOKEN_LENGTH ||
      !PUBLIC_TOKEN_PATTERN.test(decoded)
    ) {
      throw new ApiError(404, 'PUBLIC_SHARE_NOT_FOUND', 'この対局は閲覧できません。');
    }

    this.value = decoded;
  }

  /**
   * 検証・デコード済みの公開トークン文字列を返す。
   *
   * @returns 公開トークン文字列
   */
  toString(): string {
    return this.value;
  }
}
