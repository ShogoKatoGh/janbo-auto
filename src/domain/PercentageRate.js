/**
 * 0.1%単位の百分率を表す不変小粒クラスである。
 * 分子・分母からの小数第2位四捨五入、0.0%〜100.0%の範囲整合検証、0.1%単位の大小比較、先頭符号なし小数第1位固定表記、および非損益文字色トーン判定を担う。
 */
export class PercentageRate {
  /** @type {number} */
  #tenths;

  /**
   * 分子・分母の比率定義、百分率数値、または0.1%単位の10倍整数値から百分率オブジェクトを生成する。
   * 比率指定時は整数演算で小数第2位を四捨五入し、0.0%以上100.0%以下の許容範囲外や不正な入力形式の場合はエラーを送出する。
   * @param {number|{ numerator: number, denominator: number }} value 百分率数値・0.1%単位整数または分子分母オブジェクト
   * @param {{ unit?: 'percent'|'tenths' }} [options] 数値指定時の入力単位オプション
   */
  constructor(value, options = {}) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const { numerator, denominator } = value;
      if (typeof denominator !== 'number' || !Number.isSafeInteger(denominator) || denominator < 1) {
        throw new Error(`百分率算出の分母は1以上の整数である必要がある: ${String(denominator)}`);
      }
      if (typeof numerator !== 'number' || !Number.isSafeInteger(numerator) || numerator < 0) {
        throw new Error(`百分率算出の分子は0以上の整数である必要がある: ${String(numerator)}`);
      }
      if (numerator > denominator) {
        throw new Error(
          `百分率が0.0%〜100.0%の許容範囲外である: 分子=${numerator}, 分母=${denominator}`
        );
      }
      const scaledNumerator = numerator * 2000 + denominator;
      const scaledDenominator = 2 * denominator;
      if (!Number.isSafeInteger(scaledNumerator) || !Number.isSafeInteger(scaledDenominator)) {
        throw new Error('百分率算出の整数演算が安全範囲を超過している');
      }
      this.#tenths = Math.floor(scaledNumerator / scaledDenominator);
      Object.freeze(this);
      return;
    }

    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('百分率の生成オプションはオブジェクトである必要がある');
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`百分率の値が不正である: ${String(value)}`);
    }

    const unit = options.unit ?? 'percent';
    let tenths;
    if (unit === 'tenths') {
      if (!Number.isSafeInteger(value)) {
        throw new Error(`0.1%単位の百分率整数値が不正である: ${String(value)}`);
      }
      tenths = Object.is(value, -0) ? 0 : value;
    } else if (unit === 'percent') {
      const scaled = value * 10;
      const rounded = Math.round(scaled);
      if (Math.abs(scaled - rounded) > 1e-9 || !Number.isSafeInteger(rounded)) {
        throw new Error(`百分率は0.1%単位の数値である必要がある: ${String(value)}`);
      }
      tenths = Object.is(rounded, -0) ? 0 : rounded;
    } else {
      throw new Error(`未定義の百分率単位である: ${String(unit)}`);
    }

    if (tenths < 0 || tenths > 1000) {
      throw new Error(`百分率が0.0%〜100.0%の許容範囲外である: ${(tenths / 10).toFixed(1)}%`);
    }

    this.#tenths = tenths;
    Object.freeze(this);
  }

  /**
   * 0.1%単位の百分率数値（0〜100）を返す。
   * 数値検算や外部テスト突合で実数値を取得する用途に用いる。
   * @returns {number} 百分率数値
   */
  value() {
    const val = this.#tenths / 10;
    return Object.is(val, -0) ? 0 : val;
  }

  /**
   * 内部保持している0.1%単位の整数値（0〜1000）を返す。
   * 浮動小数点誤差のない厳密な同値判定およびランキング整列に用いる。
   * @returns {number} 0.1%単位の整数値
   */
  tenths() {
    return this.#tenths;
  }

  /**
   * 別の百分率オブジェクトと0.1%単位で大小比較する。
   * 自身が小さければ負数、同値であれば `0`、大きければ正数を返す。
   * @param {PercentageRate} other 比較対象の百分率オブジェクト
   * @returns {number} 比較結果
   */
  compareTo(other) {
    if (!(other instanceof PercentageRate)) {
      throw new Error('比較対象は PercentageRate インスタンスである必要がある');
    }
    return this.#tenths - other.tenths();
  }

  /**
   * 別の百分率オブジェクトと0.1%単位で同値かを判定する。
   * 表示値基準の同値比較およびテスト検証に用いる。
   * @param {PercentageRate} other 比較対象の百分率オブジェクト
   * @returns {boolean} 等しければ `true`
   */
  equals(other) {
    return other instanceof PercentageRate && this.#tenths === other.tenths();
  }

  /**
   * 非損益項目の表示規則に従い、先頭符号なしの小数第1位固定文字列へ整形して返す。
   * 既定では末尾に `%` を付与し、`withUnit: false` 指定時は数値部のみを返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 小数第1位固定の百分率文字列
   */
  format(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('百分率の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? true;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    const whole = Math.floor(this.#tenths / 10);
    const fraction = String(this.#tenths % 10);
    return `${whole}.${fraction}${withUnit ? '%' : ''}`;
  }

  /**
   * 非損益項目の表示区分値を検証し、0.0%を含め標準文字色に対応する表示トーン区分を返す。
   * 非損益区分 `unsigned` のみを受け付けて `positive` を返し、損益区分や未知の表示区分値が指定された場合はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'} 標準文字色トーン区分
   */
  displayTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('百分率は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#tenths >= 0 ? 'positive' : 'negative';
  }
}
