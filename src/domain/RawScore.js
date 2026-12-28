/**
 * 百点単位の麻雀素点を表す小粒クラスである。
 * 素点の単位検証、百点単位文字列変換、符号反転、数直線上の端数丸め、および表示整形を担う。
 */
export class RawScore {
  /** @type {number} */
  #points;

  /**
   * 素点値または百点単位入力値から素点オブジェクトを生成する。
   * 単位が `points` の場合は100点単位の整数を検証し、`hundreds` の場合は数字と先頭マイナス記号のみの百点単位入力を100倍して検証する。
   * @param {number|string} value 素点数または百点単位の入力値
   * @param {{ unit?: 'points'|'hundreds' }} [options] 入力単位オプション
   */
  constructor(value, options = {}) {
    const unit = options?.unit ?? 'points';
    if (unit === 'hundreds') {
      if (typeof value === 'string') {
        if (!/^-?\d+$/.test(value)) {
          throw new Error(`素点の百点単位入力が不正である: ${value}`);
        }
        const parsed = Number(value);
        if (!Number.isSafeInteger(parsed)) {
          throw new Error(`素点の百点単位入力が許容範囲外である: ${value}`);
        }
        const points = parsed * 100;
        if (!Number.isSafeInteger(points)) {
          throw new Error(`素点が許容範囲外である: ${value}`);
        }
        this.#points = Object.is(points, -0) ? 0 : points;
      } else if (typeof value === 'number' && Number.isSafeInteger(value)) {
        const points = value * 100;
        if (!Number.isSafeInteger(points)) {
          throw new Error(`素点が許容範囲外である: ${value}`);
        }
        this.#points = Object.is(points, -0) ? 0 : points;
      } else {
        throw new Error(`素点の百点単位入力が不正である: ${String(value)}`);
      }
    } else if (unit === 'points') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value % 100 !== 0) {
        throw new Error(`素点は100点単位の整数である必要がある: ${String(value)}`);
      }
      this.#points = Object.is(value, -0) ? 0 : value;
    } else {
      throw new Error(`未定義の素点入力単位である: ${String(unit)}`);
    }
    Object.freeze(this);
  }

  /**
   * 保持している素点値（100点単位の整数）を返す。
   * 計算や永続化出力のために内部の整数点数を取得する。
   * @returns {number} 素点値
   */
  value() {
    return this.#points;
  }

  /**
   * 素点を百点単位の整数値として返す。
   * インライン入力欄の百点単位数値表示と編集に用いる。
   * @returns {number} 百点単位の整数値
   */
  hundredsValue() {
    const val = this.#points / 100;
    return Object.is(val, -0) ? 0 : val;
  }

  /**
   * 素点が負数（トビ該当条件）かを判定する。
   * 入力素点が0点未満であれば `true` を返す。
   * @returns {boolean} 負数であれば `true`
   */
  isNegative() {
    return this.#points < 0;
  }

  /**
   * 素点が0点かを判定する。
   * 符号や文字色区分の判定に用いる。
   * @returns {boolean} 0点であれば `true`
   */
  isZero() {
    return this.#points === 0;
  }

  /**
   * 素点の正負符号を反転した新しい素点オブジェクトを返す。
   * インライン入力の `±` 符号切替操作に用いる。ただし `0` は `0` のまま返す。
   * @returns {RawScore} 符号反転後の素点オブジェクト
   */
  negate() {
    return new RawScore(this.#points === 0 ? 0 : -this.#points);
  }

  /**
   * 別の素点オブジェクトを加算した新しい素点オブジェクトを返す。
   * 箱下清算時の超過分加算や4人合計算出に用いる。
   * @param {RawScore} other 加算する素点オブジェクト
   * @returns {RawScore} 加算後の素点オブジェクト
   */
  add(other) {
    if (!(other instanceof RawScore)) {
      throw new Error('加算対象は RawScore インスタンスである必要がある');
    }
    return new RawScore(this.#points + other.value());
  }

  /**
   * 別の素点オブジェクトを減算した新しい素点オブジェクトを返す。
   * 素点合計の差分算出や4人目自動計算に用いる。
   * @param {RawScore} other 減算する素点オブジェクト
   * @returns {RawScore} 減算後の素点オブジェクト
   */
  subtract(other) {
    if (!(other instanceof RawScore)) {
      throw new Error('減算対象は RawScore インスタンスである必要がある');
    }
    return new RawScore(this.#points - other.value());
  }

  /**
   * 指定された端数対象位と丸め方式に従い、数直線上で端数丸めした素点オブジェクトを返す。
   * 対象位が100点の場合は丸めを行わず、500/1000/5000/10000点の場合は整数剰余演算で五捨六入・四捨五入・切り捨て・切り上げを行う。
   * @param {number} unit 端数対象位（100, 500, 1000, 5000, 10000）
   * @param {'none'|'goshya'|'round'|'floor'|'ceil'} method 丸め方式
   * @returns {RawScore} 丸め後の素点オブジェクト
   */
  round(unit, method) {
    const validUnits = [100, 500, 1000, 5000, 10000];
    if (!validUnits.includes(unit)) {
      throw new Error(`未定義の端数対象位である: ${String(unit)}`);
    }
    if (unit === 100) {
      const allowedForHundred = ['none', 'goshya', 'round', 'floor', 'ceil'];
      if (!allowedForHundred.includes(method)) {
        throw new Error(`未定義の丸め方式である: ${String(method)}`);
      }
      return this;
    }

    const half = unit / 2;
    const score = this.#points;
    let rounded;

    if (method === 'goshya') {
      const numerator = score - half;
      const negNumerator = -numerator;
      const negRem = ((negNumerator % unit) + unit) % unit;
      const quot = -((negNumerator - negRem) / unit);
      rounded = quot * unit;
    } else if (method === 'round') {
      const numerator = score + half;
      const rem = ((numerator % unit) + unit) % unit;
      const quot = (numerator - rem) / unit;
      rounded = quot * unit;
    } else if (method === 'floor') {
      const rem = ((score % unit) + unit) % unit;
      const quot = (score - rem) / unit;
      rounded = quot * unit;
    } else if (method === 'ceil') {
      const negScore = -score;
      const negRem = ((negScore % unit) + unit) % unit;
      const quot = -((negScore - negRem) / unit);
      rounded = quot * unit;
    } else {
      throw new Error(`未定義の丸め方式である: ${String(method)}`);
    }

    return new RawScore(Object.is(rounded, -0) ? 0 : rounded);
  }

  /**
   * 別の素点オブジェクトと大小比較する。
   * 自身の素点が大きければ正数、等しければ `0`、小さければ負数を返す。
   * @param {RawScore} other 比較対象の素点オブジェクト
   * @returns {number} 比較結果
   */
  compareTo(other) {
    if (!(other instanceof RawScore)) {
      throw new Error('比較対象は RawScore インスタンスである必要がある');
    }
    return this.#points - other.value();
  }

  /**
   * 別の素点オブジェクトと点数が一致するかを判定する。
   * 持ち点一致や同点判定に用いる。
   * @param {RawScore} other 比較対象の素点オブジェクト
   * @returns {boolean} 点数が等しければ `true`
   */
  equals(other) {
    return other instanceof RawScore && this.#points === other.value();
  }

  /**
   * 百点単位の整数文字列を返す。
   * 下2桁 `00` 固定のインライン入力欄の初期値・表示値に用いる。
   * @returns {string} 百点単位の整数文字列
   */
  toHundredsString() {
    return String(this.hundredsValue());
  }

  /**
   * 3桁カンマ区切りの素点文字列を返す。
   * スコア帳セルの素点表示に用いる。
   * @returns {string} 桁区切り付き素点文字列
   */
  format() {
    return this.#points.toLocaleString('en-US');
  }

  /**
   * 素点の表示色トーン区分を返す。
   * 正数は標準文字色、0は補助文字色、負数は赤字とする業務ルールに従う。
   * @param {'unsigned'|'signed'} [kind] 表示区分
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  displayTone(kind = 'unsigned') {
    if (kind !== 'unsigned' && kind !== 'signed') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    if (this.#points > 0) return 'positive';
    if (this.#points < 0) return 'negative';
    return 'zero';
  }
}
