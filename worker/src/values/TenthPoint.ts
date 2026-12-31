import { ApiError } from '../errors/ApiError.js';

const TENTH_TOLERANCE = 1e-9;

/**
 * 0.1pt 単位のスコア値を 10 倍した整数（*_TENTH）として厳格管理する不変小粒クラス。
 */
export class TenthPoint {
  private readonly tenthValue: number;

  /**
   * 0.1pt 単位の数値を検証し、10倍整数へ正規化して生成する（-0 は 0 に正規化）。
   *
   * @param pointValue pt 単位の有限数値（小数第1位まで）
   * @param fieldLabel エラー表示用項目名
   */
  constructor(pointValue: number, fieldLabel: string = 'ポイント値') {
    if (typeof pointValue !== 'number' || !Number.isFinite(pointValue)) {
      throw new ApiError(400, 'INVALID_POINT_VALUE', `${fieldLabel}は有限数値で指定してください。`);
    }
    const scaled = pointValue * 10;
    const rounded = Math.round(scaled);
    if (Math.abs(scaled - rounded) > TENTH_TOLERANCE || !Number.isSafeInteger(rounded)) {
      throw new ApiError(400, 'INVALID_POINT_VALUE', `${fieldLabel}は 0.1pt 単位で指定してください。`);
    }
    this.tenthValue = rounded === 0 ? 0 : rounded;
  }

  /**
   * D1 格納用の 0.1pt 単位整数（10倍整数）を返す。
   *
   * @returns 10倍整数値
   */
  toTenthInteger(): number {
    return this.tenthValue;
  }

  /**
   * pt 単位の数値表現を返す。
   *
   * @returns pt 数値
   */
  toPointNumber(): number {
    return this.tenthValue / 10;
  }
}
