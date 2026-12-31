import type { UtcTimestamp } from '../values/UtcTimestamp.js';

/**
 * 過剰リクエストを抑止するレート制限の役割 Interface。
 */
export interface RateLimiter {
  /**
   * 指定バケットのウィンドウ内リクエスト回数を検査し、上限超過時は 429 ApiError を送出する。
   * 上限未満であれば現在時刻を記録する。
   *
   * @param bucketKey 制限単位キー（例: otp:email:... / otp:ip:...）
   * @param limit ウィンドウ内最大許可回数
   * @param windowSeconds 判定ウィンドウ秒数
   * @param now 判定基準 UTC 日時
   */
  checkAndConsume(
    bucketKey: string,
    limit: number,
    windowSeconds: number,
    now: UtcTimestamp,
  ): void;
}
