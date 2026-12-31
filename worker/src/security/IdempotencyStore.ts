/**
 * API 冪等キー（mutationId）ごとの初回確定結果を保持・参照する役割 Interface。
 */
export interface IdempotencyStore {
  /**
   * 処理済みキーに対応する初回確定結果を返す。未処理の場合は null を返す。
   *
   * @param key ユーザー・操作・mutationId で構成する冪等キー
   * @returns 初回確定結果（未処理時は null）
   */
  get<T>(key: string): T | null;

  /**
   * 処理済みキーと確定結果を記録する。
   *
   * @param key 冪等キー
   * @param result 確定結果
   */
  set<T>(key: string, result: T): void;
}
