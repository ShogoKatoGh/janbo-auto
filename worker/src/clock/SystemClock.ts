import { UtcTimestamp } from '../values/UtcTimestamp.js';
import type { Clock } from './Clock.js';

/**
 * システム時計から現在 UTC 日時を取得する Clock 実装クラス。
 */
export class SystemClock implements Clock {
  private readonly offsetMs: number;

  /**
   * オフセットミリ秒（既定 0）を保持する時計を生成する。
   *
   * @param offsetMs 現在時刻へ加算するオフセット（ミリ秒）
   */
  constructor(offsetMs: number = 0) {
    if (!Number.isFinite(offsetMs)) {
      throw new RangeError('時計オフセットは有限数値で指定してください。');
    }
    this.offsetMs = offsetMs;
  }

  /**
   * 現在の UTC 日時を返す。
   *
   * @returns 現在 UTC 日時
   */
  now(): UtcTimestamp {
    return new UtcTimestamp(new Date(Date.now() + this.offsetMs));
  }
}
