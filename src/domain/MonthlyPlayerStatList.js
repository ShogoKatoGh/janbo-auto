import { MonthlyPlayerStat } from './MonthlyPlayerStat.js';

/**
 * プレイヤー通算詳細の月別集計一覧を新しい年月順（降順）で封入する不変一覧クラスである。
 * 対局年月の一意性保証・降順整列・年月検索および反復走査を担う。
 */
export class MonthlyPlayerStatList {
  /** @type {MonthlyPlayerStat[]} */
  #items;

  /**
   * 月別集計配列を検証し、新しい年月順（降順）に整列して一覧オブジェクトを生成する。
   * 要素の型および対局年月（`YYYY-MM`）の重複がないことを検証する。
   * @param {MonthlyPlayerStat[]} [items] 月別集計配列
   */
  constructor(items = []) {
    if (!Array.isArray(items)) {
      throw new Error('月別集計一覧の初期データは配列である必要がある');
    }
    const seenMonths = new Set();
    const validated = [];
    for (const item of items) {
      if (!(item instanceof MonthlyPlayerStat)) {
        throw new Error('月別集計要素は MonthlyPlayerStat インスタンスである必要がある');
      }
      if (seenMonths.has(item.yearMonth())) {
        throw new Error(`月別集計の対局年月が重複している: ${item.yearMonth()}`);
      }
      seenMonths.add(item.yearMonth());
      validated.push(item);
    }
    validated.sort((a, b) => a.compareByYearMonthDesc(b));
    this.#items = validated;
    Object.freeze(this);
  }

  /**
   * 新しい年月順（降順）で月別集計を走査する反復子を返す。
   * プレイヤー通算詳細画面 `00700` の月別集計一覧描画に用いる。
   * @returns {Iterator<MonthlyPlayerStat>} 月別集計反復子
   */
  [Symbol.iterator]() {
    return this.#items[Symbol.iterator]();
  }

  /**
   * 集計対象の月数を返す。
   * 月別集計の件数確認に用いる。
   * @returns {number} 月数
   */
  count() {
    return this.#items.length;
  }

  /**
   * 月別集計データが0件かを判定する。
   * 対象データ0件時のデータなし案内表示判定に用いる。
   * @returns {boolean} 0件であれば `true`
   */
  isEmpty() {
    return this.#items.length === 0;
  }

  /**
   * 指定インデックス（0始まり、新しい年月順）の月別集計を取得する。
   * 範囲外のインデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりのインデックス
   * @returns {MonthlyPlayerStat} 該当月の集計結果
   */
  at(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#items.length) {
      throw new Error(`月別集計インデックスが範囲外である: ${String(index)}`);
    }
    return this.#items[index];
  }

  /**
   * 指定された対局年月（`YYYY-MM`）の月別集計を検索して返す。
   * 該当する年月が存在しない場合は `null` を返す。
   * @param {string} yearMonth 対局年月文字列
   * @returns {MonthlyPlayerStat|null} 該当月の集計または `null`
   */
  findByYearMonth(yearMonth) {
    if (typeof yearMonth !== 'string' || yearMonth.trim().length === 0) {
      return null;
    }
    const trimmed = yearMonth.trim();
    return this.#items.find((item) => item.yearMonth() === trimmed) ?? null;
  }
}
