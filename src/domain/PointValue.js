import { PointAmount } from './PointAmount.js';

/**
 * 0.1pt単位の麻雀ポイントを表す小粒クラスである。
 * 浮動小数点誤差を防ぐため内部を0.1pt単位の整数で保持し、加減算・均等割の0.1pt端数調整・ポイント換算・表示整形を担う。
 */
export class PointValue {
  /** @type {number} */
  #tenths;

  /**
   * ポイント数値・0.1pt単位整数・または0.1pt単位入力文字列からポイントオブジェクトを生成する。
   * 単位が `point` の場合は0.1pt刻みの有限数値、`tenths` の場合は整数、`input` の場合は半角数字・先頭マイナス・小数第1位までの文字列を検証して `-0` を `0` に正規化する。
   * @param {number|string} value ポイント数値、0.1pt単位の整数、または入力文字列
   * @param {{ unit?: 'point'|'tenths'|'input' }} [options] 入力単位オプション
   */
  constructor(value, options = {}) {
    const unit = options?.unit ?? 'point';
    if (unit === 'input') {
      if (typeof value !== 'string' || !/^-?\d+(\.\d)?$/.test(value)) {
        throw new Error(`ポイントの0.1pt単位入力が不正である: ${String(value)}`);
      }
      const isNeg = value.startsWith('-');
      const unsigned = isNeg ? value.slice(1) : value;
      const [intPart, decPart = '0'] = unsigned.split('.');
      const absTenths = Number(intPart) * 10 + Number(decPart);
      if (!Number.isSafeInteger(absTenths)) {
        throw new Error(`ポイントの0.1pt単位入力が許容範囲外である: ${value}`);
      }
      const signedTenths = isNeg ? -absTenths : absTenths;
      this.#tenths = Object.is(signedTenths, -0) || signedTenths === 0 ? 0 : signedTenths;
      Object.freeze(this);
      return;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`ポイント値が不正である: ${String(value)}`);
    }
    if (unit === 'tenths') {
      if (!Number.isSafeInteger(value)) {
        throw new Error(`0.1pt単位のポイント整数値が不正である: ${String(value)}`);
      }
      this.#tenths = Object.is(value, -0) ? 0 : value;
    } else if (unit === 'point') {
      const scaled = value * 10;
      const rounded = Math.round(scaled);
      if (Math.abs(scaled - rounded) > 1e-9 || !Number.isSafeInteger(rounded)) {
        throw new Error(`ポイントは0.1pt単位の数値である必要がある: ${String(value)}`);
      }
      this.#tenths = Object.is(rounded, -0) ? 0 : rounded;
    } else {
      throw new Error(`未定義のポイント単位である: ${String(unit)}`);
    }
    Object.freeze(this);
  }

  /**
   * ポイント値（0.1pt単位の数値）を返す。
   * `-0` は `0` に正規化して返す。
   * @returns {number} ポイント数値
   */
  value() {
    const val = this.#tenths / 10;
    return Object.is(val, -0) ? 0 : val;
  }

  /**
   * 内部の0.1pt単位整数を返す。
   * 誤差のないゼロサム検証や端数調整に用いる。
   * @returns {number} 0.1pt単位の整数値
   */
  tenths() {
    return this.#tenths;
  }

  /**
   * ポイントが0.0ptかを判定する。
   * ゼロサム検証や表示色判定に用いる。
   * @returns {boolean} 0.0ptであれば `true`
   */
  isZero() {
    return this.#tenths === 0;
  }

  /**
   * ポイントが正の値かを判定する。
   * 表示符号やトーン判定に用いる。
   * @returns {boolean} 正の値であれば `true`
   */
  isPositive() {
    return this.#tenths > 0;
  }

  /**
   * ポイントが負の値かを判定する。
   * 赤字強調や入力制約判定に用いる。
   * @returns {boolean} 負の値であれば `true`
   */
  isNegative() {
    return this.#tenths < 0;
  }

  /**
   * 別のポイントオブジェクトを加算した新しいポイントオブジェクトを返す。
   * 半荘内訳の合算やセッション合計ポイントの合算に用いる。
   * @param {PointValue} other 加算するポイントオブジェクト
   * @returns {PointValue} 加算後のポイントオブジェクト
   */
  add(other) {
    if (!(other instanceof PointValue)) {
      throw new Error('加算対象は PointValue インスタンスである必要がある');
    }
    return new PointValue(this.#tenths + other.tenths(), { unit: 'tenths' });
  }

  /**
   * 別のポイントオブジェクトを減算した新しいポイントオブジェクトを返す。
   * ポイント差分の算出に用いる。
   * @param {PointValue} other 減算するポイントオブジェクト
   * @returns {PointValue} 減算後のポイントオブジェクト
   */
  subtract(other) {
    if (!(other instanceof PointValue)) {
      throw new Error('減算対象は PointValue インスタンスである必要がある');
    }
    return new PointValue(this.#tenths - other.tenths(), { unit: 'tenths' });
  }

  /**
   * 正負符号を反転した新しいポイントオブジェクトを返す。
   * 1位逆算プールの算出やペナルティ減算に用いる。
   * @returns {PointValue} 符号反転後のポイントオブジェクト
   */
  negate() {
    return new PointValue(this.#tenths === 0 ? 0 : -this.#tenths, { unit: 'tenths' });
  }

  /**
   * 自身のポイントを配分人数で均等割し、指定席順位置の配分ポイントを返す。
   * 各人の配分を0.1pt単位で四捨五入し、ゼロサムからの端数差分を配分対象グループ内の席順先頭者（index 0）で調整する。
   * @param {number} count 配分対象人数（1以上の整数）
   * @param {number} index 配分対象グループ内の席順位置（0始まり）
   * @returns {PointValue} 端数調整済みの配分ポイント
   */
  distributeShareAt(count, index) {
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new Error(`均等割の配分人数が不正である: ${String(count)}`);
    }
    if (!Number.isSafeInteger(index) || index < 0 || index >= count) {
      throw new Error(`均等割の席順位置が範囲外である: ${String(index)}`);
    }
    const baseTenths = Math.round(this.#tenths / count);
    const diffTenths = this.#tenths - baseTenths * count;
    const allocatedTenths = index === 0 ? baseTenths + diffTenths : baseTenths;
    return new PointValue(allocatedTenths, { unit: 'tenths' });
  }

  /**
   * 1ptあたりの換算値（P/pt）を乗じて1P単位に四捨五入したポイント量オブジェクトを返す。
   * 対局集計のスコア換算分算出に用いる。
   * @param {number|PointAmount} rate 1ptあたりの換算値（0P以上の整数）
   * @returns {PointAmount} 1P単位に四捨五入したポイント量オブジェクト
   */
  multiplyToPointAmount(rate) {
    const rateAmount = rate instanceof PointAmount ? rate : new PointAmount(rate, { nonNegative: true, label: '換算' });
    if (rateAmount.isNegative()) {
      throw new Error(`換算は0P以上の整数である必要がある: ${rateAmount.value()}`);
    }
    const raw = (this.#tenths * rateAmount.value()) / 10;
    return new PointAmount(Math.round(raw));
  }

  /**
   * 別のポイントオブジェクトと大小比較する。
   * 自身が大きければ正数、等しければ `0`、小さければ負数を返す。
   * @param {PointValue} other 比較対象のポイントオブジェクト
   * @returns {number} 比較結果
   */
  compareTo(other) {
    if (!(other instanceof PointValue)) {
      throw new Error('比較対象は PointValue インスタンスである必要がある');
    }
    return this.#tenths - other.tenths();
  }

  /**
   * 別のポイントオブジェクトと同値かを判定する。
   * テストや状態比較に用いる。
   * @param {PointValue} other 比較対象のポイントオブジェクト
   * @returns {boolean} 等しければ `true`
   */
  equals(other) {
    return other instanceof PointValue && this.#tenths === other.tenths();
  }

  /**
   * 表示規則に従いポイントを文字列整形して返す。
   * 整数値の場合は小数部を省略し、損益表示では正数に先頭 `+` を付与し、`-0` は `0` として表示する。
   * @param {{ signed?: boolean }} [options] 先頭 `+` 付与オプション
   * @returns {string} 整形済みポイント文字列
   */
  format(options = {}) {
    const signed = options?.signed ?? true;
    if (this.#tenths === 0) {
      return '0';
    }
    const isWhole = this.#tenths % 10 === 0;
    const absText = isWhole
      ? String(Math.abs(this.#tenths) / 10)
      : (Math.abs(this.#tenths) / 10).toFixed(1);
    if (this.#tenths < 0) {
      return `-${absText}`;
    }
    return signed ? `+${absText}` : absText;
  }

  /**
   * 入力欄向けの符号なし（負数のみ `-` 付与）0.1pt単位文字列を返す。
   * ポイント直接入力ポップアップの初期値・自動計算表示に用いる。
   * @returns {string} 入力欄向けポイント文字列
   */
  toInputString() {
    return this.format({ signed: false });
  }

  /**
   * 表示区分値に基づきポイントの文字色トーン区分を返す。
   * 正数は標準文字色、0は補助文字色、負数は赤字とし、未定義の表示区分値の場合はエラーを送出する。
   * @param {'signed'|'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  displayTone(kind = 'signed') {
    if (kind !== 'signed' && kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    if (this.#tenths > 0) return 'positive';
    if (this.#tenths < 0) return 'negative';
    return 'zero';
  }
}
