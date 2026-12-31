import { ApiError } from '../errors/ApiError.js';
import { UtcTimestamp } from './UtcTimestamp.js';

const GAME_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 対局実施日（実在する YYYY-MM-DD 形式の業務日付）を表す不変小粒クラス。
 */
export class GameDate {
  private readonly value: string;

  /**
   * YYYY-MM-DD 文字列を実在日付として検証して生成する。
   *
   * @param raw 対局日文字列
   */
  constructor(raw: string) {
    const trimmed = raw.trim();
    if (!GAME_DATE_PATTERN.test(trimmed)) {
      throw new ApiError(400, 'INVALID_GAME_DATE', '対局日は YYYY-MM-DD 形式で指定してください。');
    }
    try {
      new UtcTimestamp(`${trimmed}T00:00:00.000Z`);
    } catch {
      throw new ApiError(400, 'INVALID_GAME_DATE', `存在しない対局日が指定されました: ${trimmed}`);
    }
    this.value = trimmed;
  }

  /**
   * YYYY-MM-DD 形式の業務日付文字列を返す。
   *
   * @returns 業務日付文字列
   */
  toString(): string {
    return this.value;
  }

  /**
   * 別の業務日付と一致するかを判定する。
   *
   * @param other 比較対象
   * @returns 一致する場合 true
   */
  equals(other: GameDate): boolean {
    return this.value === other.value;
  }
}
