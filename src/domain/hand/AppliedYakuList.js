import { AppliedYaku } from './AppliedYaku.js';

/**
 * 1通りの和了形解釈で成立した役・ドラ一覧を保持・集計する不変一覧クラスである。
 * ドラ以外の成立役有無の判定（有効和了判定）、合計飜数・数え役満判定、および固有役満倍率合計を担う（RULE-00100-024）。
 */
export class AppliedYakuList {
  /** @type {ReadonlyArray<AppliedYaku>} */
  #items;

  /**
   * AppliedYaku 配列から不変の成立役一覧を生成する。
   * 複数解釈の一部のみ役ありとなる和了を許容するため、本クラスでは役なし時の即時例外停止を行わず判定メソッドを提供する。
   * @param {Array<AppliedYaku>} [items] 成立役一覧
   */
  constructor(items = []) {
    if (!Array.isArray(items)) {
      throw new Error('成立役一覧の初期データは配列である必要がある');
    }
    for (const item of items) {
      if (!(item instanceof AppliedYaku)) {
        throw new Error('成立役一覧の要素は AppliedYaku である必要がある');
      }
    }
    this.#items = Object.freeze([...items]);
    Object.freeze(this);
  }

  /**
   * 成立役・ドラ項目を順に走査する反復子を返す。
   * @returns {Iterator<AppliedYaku>} 成立役反復子
   */
  [Symbol.iterator]() {
    return this.#items[Symbol.iterator]();
  }

  /**
   * 成立項目数を返す。
   * @returns {number} 項目数
   */
  count() {
    return this.#items.length;
  }

  /**
   * 指定コードの成立役・ドラが含まれているか判定する。
   * @param {string} code 識別コード
   * @returns {boolean} 含まれていれば `true`
   */
  hasCode(code) {
    return this.#items.some((item) => item.code() === code);
  }

  /**
   * ドラ以外の成立役（固有役満または通常役）が1件以上存在するかを判定する（RULE-00100-024）。
   * ドラのみでは和了不可とする判定に用いる。
   * @returns {boolean} 有効な和了役があれば `true`
   */
  hasValidYaku() {
    return this.#items.some((item) => !item.isDora());
  }

  /**
   * 固有役満12種のいずれかが成立しているかを判定する。
   * @returns {boolean} 固有役満成立時は `true`
   */
  hasNativeYakuman() {
    return this.#items.some((item) => item.isNativeYakuman());
  }

  /**
   * 固有役満の複合倍率合計（固有役満非成立時は `0`）を返す。
   * @returns {number} 固有役満倍率合計
   */
  nativeYakumanMultiplier() {
    let total = 0;
    for (const item of this.#items) {
      total += item.yakumanMultiplier();
    }
    return total;
  }

  /**
   * 通常役およびドラの合計飜数（固有役満成立時は `0`）を返す。
   * @returns {number} 合計飜数
   */
  totalHan() {
    if (this.hasNativeYakuman()) {
      return 0;
    }
    let total = 0;
    for (const item of this.#items) {
      total += item.han();
    }
    return total;
  }

  /**
   * 固有役満非成立かつ通常役＋ドラが13飜以上の数え役満であるか判定する。
   * @returns {boolean} 数え役満であれば `true`
   */
  isKazoeYakuman() {
    return !this.hasNativeYakuman() && this.hasValidYaku() && this.totalHan() >= 13;
  }
}
