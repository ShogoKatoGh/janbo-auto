import type { Clock } from '../../src/clock/Clock.js';
import { UtcTimestamp } from '../../src/values/UtcTimestamp.js';

/**
 * テスト用に任意時刻を保持・進行できる Clock 実装クラス。
 */
export class FixedClock implements Clock {
  private current: UtcTimestamp;

  /**
   * 初期 UTC 日時を保持する固定時計を生成する。
   *
   * @param initialIso 初期 ISO 8601 UTC 日時
   */
  constructor(initialIso: string = '2026-04-01T12:00:00.000Z') {
    this.current = new UtcTimestamp(initialIso);
  }

  /**
   * 現在の設定 UTC 日時を返す。
   *
   * @returns 設定済み UTC 日時
   */
  now(): UtcTimestamp {
    return this.current;
  }

  /**
   * 時計を指定秒数だけ進める。
   *
   * @param seconds 進める秒数
   */
  advanceSeconds(seconds: number): void {
    this.current = this.current.addSeconds(seconds);
  }
}
