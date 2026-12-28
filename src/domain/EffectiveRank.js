import { AverageRank } from './AverageRank.js';

/**
 * 半荘の実効着順および複数半荘の実効着順合計を表す0.5単位の小粒クラスである。
 * 順位枠からの実効着順算出、半荘4人合計10一致検証、実効着順の累積加算、および参加半荘数除算による0.01単位平均着順への丸め変換を担う。
 */
export class EffectiveRank {
  /** @type {number} */
  #halves;

  /**
   * 順位枠オブジェクト、0.5単位の実効着順数値、または0.5単位整数から実効着順オブジェクトを生成する。
   * 順位枠指定時は1〜4位の整数順序を検証して `(開始順位 + 終了順位) / 2` を保持し、数値指定時は0以上の0.5単位制約を検証する。
   * @param {number|{ startRank: number, endRank: number }} value 実効着順数値または開始・終了順位枠
   * @param {{ unit?: 'rank'|'halves' }} [options] 数値指定時の入力単位オプション
   */
  constructor(value, options = {}) {
    if (value !== null && typeof value === 'object') {
      const { startRank, endRank } = value;
      if (
        typeof startRank !== 'number' ||
        typeof endRank !== 'number' ||
        !Number.isSafeInteger(startRank) ||
        !Number.isSafeInteger(endRank) ||
        startRank < 1 ||
        endRank > 4 ||
        startRank > endRank
      ) {
        throw new Error(`実効着順の順位枠が不正である: ${String(startRank)}..${String(endRank)}`);
      }
      this.#halves = startRank + endRank;
      Object.freeze(this);
      return;
    }

    if (options === null || typeof options !== 'object') {
      throw new Error('実効着順の生成オプションはオブジェクトである必要がある');
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`実効着順の値が不正である: ${String(value)}`);
    }

    const unit = options.unit ?? 'rank';
    if (unit === 'halves') {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`0.5単位の実効着順整数値が不正である: ${String(value)}`);
      }
      this.#halves = Object.is(value, -0) ? 0 : value;
    } else if (unit === 'rank') {
      const scaled = value * 2;
      const rounded = Math.round(scaled);
      if (Math.abs(scaled - rounded) > 1e-9 || !Number.isSafeInteger(rounded) || rounded < 0) {
        throw new Error(`実効着順は0以上の0.5単位数値である必要がある: ${String(value)}`);
      }
      this.#halves = Object.is(rounded, -0) ? 0 : rounded;
    } else {
      throw new Error(`未定義の実効着順単位である: ${String(unit)}`);
    }

    Object.freeze(this);
  }

  /**
   * 0.5単位の実効着順数値を返す。
   * 半荘単体の実効着順確認や検算に用いる。
   * @returns {number} 実効着順数値
   */
  value() {
    const val = this.#halves / 2;
    return Object.is(val, -0) ? 0 : val;
  }

  /**
   * 内部保持している0.5単位の整数値（2倍値）を返す。
   * 誤差のない実効着順合算および平均着順の整数丸め演算に用いる。
   * @returns {number} 0.5単位の整数値
   */
  halves() {
    return this.#halves;
  }

  /**
   * 別の実効着順オブジェクトを加算した新しい実効着順オブジェクトを返す。
   * 半荘4人の実効着順合計検証および対局内のメンバー別実効着順集計に用いる。
   * @param {EffectiveRank} other 加算対象の実効着順オブジェクト
   * @returns {EffectiveRank} 加算後の実効着順オブジェクト
   */
  add(other) {
    if (!(other instanceof EffectiveRank)) {
      throw new Error('加算対象は EffectiveRank インスタンスである必要がある');
    }
    return new EffectiveRank(this.#halves + other.halves(), { unit: 'halves' });
  }

  /**
   * 半荘参加4人の実効着順合計が `10` と一致することを検証する。
   * `10` と一致しない場合は計算整合性エラーを送出して半荘計算を停止する。
   */
  validateHalfGameTotal() {
    if (this.#halves !== 20) {
      throw new Error(`半荘参加4人の実効着順合計が10と一致しない: 合計=${this.value()}`);
    }
  }

  /**
   * 累積した実効着順合計を参加半荘数で割り、小数第3位を四捨五入した平均着順オブジェクトを返す。
   * 浮動小数点誤差を排除するため整数演算で小数第3位を四捨五入し、`1.00`〜`4.00` の範囲整合性を検証する。
   * @param {number} gamesPlayed 参加半荘数（1以上の整数）
   * @returns {AverageRank} 0.01単位の平均着順オブジェクト
   */
  toAverageRank(gamesPlayed) {
    if (typeof gamesPlayed !== 'number' || !Number.isSafeInteger(gamesPlayed) || gamesPlayed < 1) {
      throw new Error(`平均着順算出の参加半荘数は1以上の整数である必要がある: ${String(gamesPlayed)}`);
    }
    const numerator = this.#halves * 100 + gamesPlayed;
    const denominator = 2 * gamesPlayed;
    if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) {
      throw new Error('実効着順合計が安全な整数演算の範囲を超過している');
    }
    const hundredths = Math.floor(numerator / denominator);
    return new AverageRank(hundredths, { unit: 'hundredths' });
  }

  /**
   * 別の実効着順オブジェクトと大小比較する。
   * 自身が小さければ負数、同値であれば `0`、大きければ正数を返す。
   * @param {EffectiveRank} other 比較対象の実効着順オブジェクト
   * @returns {number} 比較結果
   */
  compareTo(other) {
    if (!(other instanceof EffectiveRank)) {
      throw new Error('比較対象は EffectiveRank インスタンスである必要がある');
    }
    return this.#halves - other.halves();
  }

  /**
   * 別の実効着順オブジェクトと同値かを判定する。
   * 実効着順の一致検証に用いる。
   * @param {EffectiveRank} other 比較対象の実効着順オブジェクト
   * @returns {boolean} 等しければ `true`
   */
  equals(other) {
    return other instanceof EffectiveRank && this.#halves === other.halves();
  }
}
