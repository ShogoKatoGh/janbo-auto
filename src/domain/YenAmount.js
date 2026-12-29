/**
 * 1円単位の整数金額を表す小粒クラスである。
 * 金額の整数・非負・正数制約検証、加減乗算、3桁区切りおよび符号付き書式整形、ならびに文字色トーン判定を担う。
 */
export class YenAmount {
  /** @type {number} */
  #yen;

  /**
   * 1円単位の整数値から金額オブジェクトを生成する。
   * `nonNegative` 指定時は0円以上、`positive` 指定時は1円以上の制約を検証し、`-0` を `0` に正規化する。
   * @param {number} amount 金額（1円単位の整数）
   * @param {{ nonNegative?: boolean, positive?: boolean, label?: string }} [options] 検証オプション
   */
  constructor(amount, options = {}) {
    const { nonNegative = false, positive = false, label = '金額' } = options;
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
      throw new Error(`${label}は1円単位の整数である必要がある: ${String(amount)}`);
    }
    if (positive && amount <= 0) {
      throw new Error(`${label}は1円以上の正の整数である必要がある: ${String(amount)}`);
    }
    if (nonNegative && amount < 0) {
      throw new Error(`${label}は0円以上の整数である必要がある: ${String(amount)}`);
    }
    this.#yen = Object.is(amount, -0) ? 0 : amount;
    Object.freeze(this);
  }

  /**
   * 保持している金額（1円単位の整数）を返す。
   * 計算や永続化出力のために内部の整数円を取得する。
   * @returns {number} 金額（円）
   */
  value() {
    return this.#yen;
  }

  /**
   * 金額が0円かを判定する。
   * ゼロサム検証や精算対象有無判定に用いる。
   * @returns {boolean} 0円であれば `true`
   */
  isZero() {
    return this.#yen === 0;
  }

  /**
   * 金額が正の値かを判定する。
   * 債権者判定や先頭 `+` 付与判定に用いる。
   * @returns {boolean} 正の値であれば `true`
   */
  isPositive() {
    return this.#yen > 0;
  }

  /**
   * 金額が負の値かを判定する。
   * 債務者判定や赤字強調判定に用いる。
   * @returns {boolean} 負の値であれば `true`
   */
  isNegative() {
    return this.#yen < 0;
  }

  /**
   * 別の金額オブジェクトを加算した新しい金額オブジェクトを返す。
   * 麻雀収支や精算差額の合算に用いる。
   * @param {YenAmount} other 加算する金額オブジェクト
   * @returns {YenAmount} 加算後の金額オブジェクト
   */
  add(other) {
    if (!(other instanceof YenAmount)) {
      throw new Error('加算対象は YenAmount インスタンスである必要がある');
    }
    return new YenAmount(this.#yen + other.value());
  }

  /**
   * 別の金額オブジェクトを減算した新しい金額オブジェクトを返す。
   * 場代精算差額（立替場代支払額 − 場代負担額）や端数差額の算出に用いる。
   * @param {YenAmount} other 減算する金額オブジェクト
   * @returns {YenAmount} 減算後の金額オブジェクト
   */
  subtract(other) {
    if (!(other instanceof YenAmount)) {
      throw new Error('減算対象は YenAmount インスタンスである必要がある');
    }
    return new YenAmount(this.#yen - other.value());
  }

  /**
   * 正負符号を反転した新しい金額オブジェクトを返す。
   * 債務額の絶対値算出や端数差額調整に用いる。
   * @returns {YenAmount} 符号反転後の金額オブジェクト
   */
  negate() {
    return new YenAmount(this.#yen === 0 ? 0 : -this.#yen);
  }

  /**
   * 整数倍率を乗じた新しい金額オブジェクトを返す。
   * チップ増減枚数 × チップ単価の算出に用いる。
   * @param {number} factor 整数倍率
   * @returns {YenAmount} 乗算後の金額オブジェクト
   */
  multiply(factor) {
    if (typeof factor !== 'number' || !Number.isSafeInteger(factor)) {
      throw new Error(`乗数は整数である必要がある: ${String(factor)}`);
    }
    return new YenAmount(this.#yen * factor);
  }

  /**
   * 別の金額オブジェクトと大小比較する。
   * 自身が大きければ正数、等しければ `0`、小さければ負数を返す。
   * @param {YenAmount} other 比較対象の金額オブジェクト
   * @returns {number} 比較結果
   */
  compareTo(other) {
    if (!(other instanceof YenAmount)) {
      throw new Error('比較対象は YenAmount インスタンスである必要がある');
    }
    return this.#yen - other.value();
  }

  /**
   * 別の金額オブジェクトと同額かを判定する。
   * 送金金額の一致検証などに用いる。
   * @param {YenAmount} other 比較対象の金額オブジェクト
   * @returns {boolean} 同額であれば `true`
   */
  equals(other) {
    return other instanceof YenAmount && this.#yen === other.value();
  }

  /**
   * 表示規則に従い金額を3桁区切り文字列へ整形する。
   * `signed: true` 指定時は正数に先頭 `+` を付与し、`withUnit: true` 指定時は末尾に `円` を付与する。
   * @param {{ signed?: boolean, withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済み金額文字列
   */
  format(options = {}) {
    const signed = options?.signed ?? false;
    const withUnit = options?.withUnit ?? false;
    const suffix = withUnit ? '円' : '';
    if (this.#yen === 0) {
      return `0${suffix}`;
    }
    const absText = Math.abs(this.#yen).toLocaleString('en-US');
    if (this.#yen < 0) {
      return `-${absText}${suffix}`;
    }
    return `${signed ? '+' : ''}${absText}${suffix}`;
  }

  /**
   * 表示区分値に基づき金額の文字色トーン区分を返す。
   * 正数は標準文字色、0は補助文字色、負数は赤字とし、未定義の表示区分値が指定された場合はエラーを送出する。
   * @param {'signed'|'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  displayTone(kind = 'signed') {
    if (kind !== 'signed' && kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    if (this.#yen > 0) return 'positive';
    if (this.#yen < 0) return 'negative';
    return 'zero';
  }
}
