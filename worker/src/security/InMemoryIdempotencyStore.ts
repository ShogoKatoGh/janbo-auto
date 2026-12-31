import { ApiError } from '../errors/ApiError.js';
import type { IdempotencyStore } from './IdempotencyStore.js';

/**
 * プロセス内で mutationId ごとの初回確定結果を保持する IdempotencyStore 実装クラス。
 */
export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly resultsByKey: Map<string, unknown>;

  /**
   * 空の記録テーブルで冪等ストアを生成する。
   */
  constructor() {
    this.resultsByKey = new Map<string, unknown>();
  }

  /**
   * 処理済みキーに対応する初回確定結果を返す。未処理時は null を返す。
   *
   * @param key 冪等キー
   * @returns 初回確定結果または null
   */
  get<T>(key: string): T | null {
    if (key.trim().length === 0) {
      throw new ApiError(400, 'INVALID_MUTATION_ID', '冪等キーが空です。');
    }
    if (!this.resultsByKey.has(key)) {
      return null;
    }
    return this.resultsByKey.get(key) as T;
  }

  /**
   * 処理済みキーと確定結果を記録する。
   *
   * @param key 冪等キー
   * @param result 確定結果
   */
  set<T>(key: string, result: T): void {
    if (key.trim().length === 0) {
      throw new ApiError(400, 'INVALID_MUTATION_ID', '冪等キーが空です。');
    }
    this.resultsByKey.set(key, result);
  }
}
