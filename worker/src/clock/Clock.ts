import type { UtcTimestamp } from '../values/UtcTimestamp.js';

/**
 * 現在 UTC 日時を取得する役割 Interface。
 */
export interface Clock {
  /**
   * 現在の UTC 日時を返す。
   *
   * @returns 現在 UTC 日時
   */
  now(): UtcTimestamp;
}
