import { ApiError } from '../errors/ApiError.js';

const UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * ISO 8601 UTC 日時（YYYY-MM-DDTHH:MM:SS.SSSZ）を表す不変小粒クラス。
 */
export class UtcTimestamp {
  private readonly epochMs: number;

  /**
   * ISO 8601 UTC 文字列または Date から不変日時を生成する。
   * 引数省略時は現在 UTC 日時を生成する。
   *
   * @param source ISO 8601 UTC 文字列または Date
   */
  constructor(source: string | Date = new Date()) {
    if (source instanceof Date) {
      const ms = source.getTime();
      if (!Number.isFinite(ms)) {
        throw new ApiError(400, 'INVALID_TIMESTAMP', '日時の値が不正です。');
      }
      this.epochMs = ms;
      return;
    }
    if (!UTC_TIMESTAMP_PATTERN.test(source)) {
      throw new ApiError(
        400,
        'INVALID_TIMESTAMP',
        '日時は ISO 8601 UTC 形式（YYYY-MM-DDTHH:MM:SS.SSSZ）で指定してください。',
      );
    }
    const parsed = new Date(source);
    const ms = parsed.getTime();
    if (!Number.isFinite(ms) || parsed.toISOString() !== source) {
      throw new ApiError(400, 'INVALID_TIMESTAMP', '存在しない日時が指定されました。');
    }
    this.epochMs = ms;
  }

  /**
   * ISO 8601 UTC 形式（YYYY-MM-DDTHH:MM:SS.SSSZ）で返す。
   *
   * @returns UTC 日時文字列
   */
  toIsoString(): string {
    return new Date(this.epochMs).toISOString();
  }

  /**
   * UTC 基準の業務日付文字列（YYYY-MM-DD）を返す。
   *
   * @returns 日付文字列
   */
  toDateString(): string {
    return this.toIsoString().slice(0, 10);
  }

  /**
   * UNIX エポック秒（整数切り捨て）を返す。
   *
   * @returns UNIX エポック秒
   */
  toEpochSeconds(): number {
    return Math.floor(this.epochMs / 1000);
  }

  /**
   * UNIX エポックミリ秒を返す。
   *
   * @returns UNIX エポックミリ秒
   */
  toEpochMilliseconds(): number {
    return this.epochMs;
  }

  /**
   * 指定秒数を加算した新しい UtcTimestamp を返す。
   *
   * @param seconds 加算する有限整数秒
   * @returns 加算後の日時
   */
  addSeconds(seconds: number): UtcTimestamp {
    if (!Number.isInteger(seconds)) {
      throw new ApiError(400, 'INVALID_DURATION', '加算秒数は整数で指定してください。');
    }
    return new UtcTimestamp(new Date(this.epochMs + seconds * 1000));
  }

  /**
   * 対象日時より前であるかを判定する。
   *
   * @param other 比較対象日時
   * @returns 自身が other より前の場合 true
   */
  isBefore(other: UtcTimestamp): boolean {
    return this.epochMs < other.epochMs;
  }

  /**
   * 対象日時より後であるかを判定する。
   *
   * @param other 比較対象日時
   * @returns 自身が other より後の場合 true
   */
  isAfter(other: UtcTimestamp): boolean {
    return this.epochMs > other.epochMs;
  }

  /**
   * 対象日時以降（同値含む）であるかを判定する。
   *
   * @param other 比較対象日時
   * @returns 自身が other 以降の場合 true
   */
  isAtOrAfter(other: UtcTimestamp): boolean {
    return this.epochMs >= other.epochMs;
  }

  /**
   * 対象日時と同一時点であるかを判定する。
   *
   * @param other 比較対象日時
   * @returns 同一エポックミリ秒の場合 true
   */
  equals(other: UtcTimestamp): boolean {
    return this.epochMs === other.epochMs;
  }
}
