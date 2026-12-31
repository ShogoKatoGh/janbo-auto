import { ApiError } from '../errors/ApiError.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';
import type { RateLimiter } from './RateLimiter.js';

/**
 * スライディングウィンドウ方式のインメモリレート制限実装クラス。
 */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly hitsByKey: Map<string, number[]>;

  /**
   * 空の記録テーブルでレート制限器を生成する。
   */
  constructor() {
    this.hitsByKey = new Map<string, number[]>();
  }

  /**
   * 指定バケットのウィンドウ内リクエスト回数を検査し、上限超過時は 429 ApiError を送出する。
   *
   * @param bucketKey 制限単位キー
   * @param limit ウィンドウ内最大許可回数（1以上の整数）
   * @param windowSeconds 判定ウィンドウ秒数（1以上の整数）
   * @param now 判定基準 UTC 日時
   */
  checkAndConsume(
    bucketKey: string,
    limit: number,
    windowSeconds: number,
    now: UtcTimestamp,
  ): void {
    if (bucketKey.trim().length === 0 || !Number.isInteger(limit) || limit <= 0 || !Number.isInteger(windowSeconds) || windowSeconds <= 0) {
      throw new ApiError(500, 'INVALID_RATE_LIMIT_CONFIG', 'レート制限の設定値が不正です。');
    }
    const nowMs = now.toEpochMilliseconds();
    const windowMs = windowSeconds * 1000;
    const cutoffMs = nowMs - windowMs;

    const existing = this.hitsByKey.get(bucketKey) ?? [];
    const activeHits: number[] = [];
    for (let i = 0; i < existing.length; i += 1) {
      const hitMs = existing[i];
      if (hitMs !== undefined && hitMs > cutoffMs) {
        activeHits.push(hitMs);
      }
    }

    if (activeHits.length >= limit) {
      const oldestHitMs = activeHits[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestHitMs + windowMs - nowMs) / 1000));
      this.hitsByKey.set(bucketKey, activeHits);
      throw new ApiError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'リクエスト回数が上限を超えました。しばらくしてからお試しください。',
        { retryAfterSeconds },
      );
    }

    activeHits.push(nowMs);
    this.hitsByKey.set(bucketKey, activeHits);
  }
}
