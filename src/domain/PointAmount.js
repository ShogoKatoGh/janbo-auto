/**
 * 1P単位の整数ポイント量を表す小粒クラスである。
 * ポイント量の整数・非負・正数制約検証、加減乗算、3桁区切りおよび符号付き書式整形、ならびに文字色トーン判定を担う。
 */
export class PointAmount {
  /** @type {number} */
  #points;

  /**
   * 1P単位の整数値からポイント量オブジェクトを生成する。
   * `nonNegative` 指定時は0P以上、`positive` 指定時は1P以上の制約を検証し、`-0` を `0` に正規化する。
   * @param {number} amount ポイント量（1P単位の整数）
   * @param {{ nonNegative?: boolean, positive?: boolean, label?: string }} [options] 検証オプション
   */
  constructor(amount, options = {}) {
    const { nonNegative = false, positive = false, label = 'ポイント' } = options;
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
      throw new Error(`${label}は1P単位の整数である必要がある: ${String(amount)}`);
    }
    if (positive && amount <= 0) {
      throw new Error(`${label}は1P以上の正の整数である必要がある: ${String(amount)}`);
    }
    if (nonNegative && amount < 0) {
      throw new Error(`${label}は0P以上の整数である必要がある: ${String(amount)}`);
    }
    this.#points = Object.is(amount, -0) ? 0 : amount;
    Object.freeze(this);
  }

  /**
   * 保持しているポイント量（1P単位の整数）を返す。
   * 計算や永続化出力のために内部の整数値を取得する。
   * @returns {number} ポイント量（P）
   */
  value() {
    return this.#points;
  }

  /**
   * ポイント量が0Pかを判定する。
   * ゼロサム検証や移動対象有無判定に用いる。
   * @returns {boolean} 0Pであれば `true`
   */
  isZero() {
    return this.#points === 0;
  }

  /**
   * ポイント量が正の値かを判定する。
   * 移動先判定や先頭 `+` 付与判定に用いる。
   * @returns {boolean} 正の値であれば `true`
   */
  isPositive() {
    return this.#points > 0;
  }

  /**
   * ポイント量が負の値かを判定する。
   * 移動元判定や赤字強調判定に用いる。
   * @returns {boolean} 負の値であれば `true`
   */
  isNegative() {
    return this.#points < 0;
  }

  /**
   * 別のポイント量オブジェクトを加算した新しいポイント量オブジェクトを返す。
   * 合計Pや差引の合算に用いる。
   * @param {PointAmount} other 加算するポイント量オブジェクト
   * @returns {PointAmount} 加算後のポイント量オブジェクト
   */
  add(other) {
    if (!(other instanceof PointAmount)) {
      throw new Error('加算対象は PointAmount インスタンスである必要がある');
    }
    return new PointAmount(this.#points + other.value());
  }

  /**
   * 別のポイント量オブジェクトを減算した新しいポイント量オブジェクトを返す。
   * 場代立替からの場代負担の減算や端数差分の算出に用いる。
   * @param {PointAmount} other 減算するポイント量オブジェクト
   * @returns {PointAmount} 減算後のポイント量オブジェクト
   */
  subtract(other) {
    if (!(other instanceof PointAmount)) {
      throw new Error('減算対象は PointAmount インスタンスである必要がある');
    }
    return new PointAmount(this.#points - other.value());
  }

  /**
   * 正負符号を反転した新しいポイント量オブジェクトを返す。
   * 負差引の絶対値算出や端数差分調整に用いる。
   * @returns {PointAmount} 符号反転後のポイント量オブジェクト
   */
  negate() {
    return new PointAmount(this.#points === 0 ? 0 : -this.#points);
  }

  /**
   * 整数倍率を乗じた新しいポイント量オブジェクトを返す。
   * チップ増減枚数 × チップ換算（P/枚）の算出に用いる。
   * @param {number} factor 整数倍率
   * @returns {PointAmount} 乗算後のポイント量オブジェクト
   */
  multiply(factor) {
    if (typeof factor !== 'number' || !Number.isSafeInteger(factor)) {
      throw new Error(`乗数は整数である必要がある: ${String(factor)}`);
    }
    return new PointAmount(this.#points * factor);
  }

  /**
   * 別のポイント量オブジェクトと大小比較する。
   * 自身が大きければ正数、等しければ `0`、小さければ負数を返す。
   * @param {PointAmount} other 比較対象のポイント量オブジェクト
   * @returns {number} 比較結果
   */
  compareTo(other) {
    if (!(other instanceof PointAmount)) {
      throw new Error('比較対象は PointAmount インスタンスである必要がある');
    }
    return this.#points - other.value();
  }

  /**
   * 別のポイント量オブジェクトと同値かを判定する。
   * 移動ポイントの一致検証などに用いる。
   * @param {PointAmount} other 比較対象のポイント量オブジェクト
   * @returns {boolean} 同値であれば `true`
   */
  equals(other) {
    return other instanceof PointAmount && this.#points === other.value();
  }

  /**
   * 表示規則に従いポイント量を3桁区切り文字列へ整形する。
   * `signed: true` 指定時は正数に先頭 `+` を付与し、`withUnit: true` 指定時は末尾に `P` を付与する。
   * @param {{ signed?: boolean, withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みポイント量文字列
   */
  format(options = {}) {
    const signed = options?.signed ?? false;
    const withUnit = options?.withUnit ?? false;
    const suffix = withUnit ? 'P' : '';
    if (this.#points === 0) {
      return `0${suffix}`;
    }
    const absText = Math.abs(this.#points).toLocaleString('en-US');
    if (this.#points < 0) {
      return `-${absText}${suffix}`;
    }
    return `${signed ? '+' : ''}${absText}${suffix}`;
  }

  /**
   * 表示区分値に基づきポイント量の文字色トーン区分を返す。
   * 正数は標準文字色、0は補助文字色、負数は赤字とし、未定義の表示区分値が指定された場合はエラーを送出する。
   * @param {'signed'|'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  displayTone(kind = 'signed') {
    if (kind !== 'signed' && kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    if (this.#points > 0) return 'positive';
    if (this.#points < 0) return 'negative';
    return 'zero';
  }
}
