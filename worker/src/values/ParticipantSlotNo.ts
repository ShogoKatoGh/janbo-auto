import { ApiError } from '../errors/ApiError.js';

const SLOT_NO_PATTERN = /^[1-6]$/;

/**
 * 対局参加枠番号（1〜6 の整数）の解析・範囲検証を担う不変小粒クラス。
 */
export class ParticipantSlotNo {
  static readonly MIN_SLOT_NO = 1;
  static readonly MAX_SLOT_NO = 6;

  private readonly value: number;

  /**
   * 数値またはパス文字列から 1〜6 の参加枠番号を検証して生成する。
   *
   * @param raw 入力整数またはパスセグメント文字列
   */
  constructor(raw: number | string) {
    if (typeof raw === 'number') {
      if (
        !Number.isSafeInteger(raw) ||
        raw < ParticipantSlotNo.MIN_SLOT_NO ||
        raw > ParticipantSlotNo.MAX_SLOT_NO
      ) {
        throw new ApiError(
          400,
          'INVALID_SLOT_NO',
          '参加枠番号（slotNo）は1〜6の整数で指定してください。',
          { field: 'slotNo' },
        );
      }
      this.value = raw;
      return;
    }

    const trimmed = raw.trim();
    if (!SLOT_NO_PATTERN.test(trimmed)) {
      throw new ApiError(
        400,
        'INVALID_SLOT_NO',
        '参加枠番号（slotNo）は1〜6の整数で指定してください。',
        { field: 'slotNo' },
      );
    }
    this.value = Number(trimmed);
  }

  /**
   * 検証済みの参加枠番号整数を返す。
   *
   * @returns 1〜6 の整数
   */
  toNumber(): number {
    return this.value;
  }
}
