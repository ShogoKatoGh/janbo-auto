import { ApiError } from '../errors/ApiError.js';

const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;

/**
 * 利用者表示名およびゲストプレイヤー名（前後空白除去後 1〜16 文字）を表す不変小粒クラス。
 */
export class DisplayName {
  private readonly value: string;
  private readonly lengthInCodePoints: number;

  /**
   * 表示名を検証・前後空白除去して生成する。
   *
   * @param raw 入力表示名
   */
  constructor(raw: string) {
    const trimmed = raw.trim();
    if (CONTROL_CHAR_PATTERN.test(trimmed)) {
      throw new ApiError(400, 'INVALID_DISPLAY_NAME', '表示名に制御文字は使用できません。');
    }
    const codePoints = Array.from(trimmed).length;
    if (codePoints < 1 || codePoints > 16) {
      throw new ApiError(
        400,
        'INVALID_DISPLAY_NAME',
        '表示名は前後空白を除き1文字以上16文字以内で入力してください。',
      );
    }
    this.value = trimmed;
    this.lengthInCodePoints = codePoints;
  }

  /**
   * 前後空白除去済みの表示名文字列を返す。
   *
   * @returns 表示名文字列
   */
  toString(): string {
    return this.value;
  }

  /**
   * コードポイント基準の文字数を返す。
   *
   * @returns 文字数（1〜16）
   */
  characterCount(): number {
    return this.lengthInCodePoints;
  }

  /**
   * 別の表示名と完全一致するかを判定する。
   *
   * @param other 比較対象
   * @returns 一致する場合 true
   */
  equals(other: DisplayName): boolean {
    return this.value === other.value;
  }
}
