import { MonthlyPlayerStat } from './MonthlyPlayerStat.js';
import { YenAmount } from './YenAmount.js';

/**
 * 通算成績画面における月別集計および複合グラフ推移データを封入する不変一覧クラスである。
 * 対局年月の一意性・累積収支連続性・期間内収支合計との一致検証、年月降順反復（月別一覧用）・年月昇順反復（複合グラフ用）、および複合縦軸最小最大値算出を担う。
 */
export class MonthlyPlayerStatList {
  /** @type {MonthlyPlayerStat[]} */
  #itemsDesc;
  /** @type {MonthlyPlayerStat[]} */
  #itemsAsc;
  /** @type {YenAmount} */
  #totalBalance;

  /**
   * 月別集計配列を検証し、年月降順および年月昇順の双方で整列・検算して一覧オブジェクトを生成する。
   * 対局年月の重複禁止、先頭対象月からの単月収支累計と各月累積収支の一致、および指定時の期間内収支合計との一致を検証する。
   * @param {MonthlyPlayerStat[]} [items] 月別集計配列
   * @param {{ expectedTotalBalance?: number|YenAmount }} [options] 期間内収支合計の整合検証オプション
   */
  constructor(items = [], options = {}) {
    if (!Array.isArray(items)) {
      throw new Error('月別集計一覧の初期データは配列である必要がある');
    }
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('月別集計一覧の生成オプションはオブジェクトである必要がある');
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

    const itemsAsc = [...validated].sort((a, b) => a.compareByYearMonthAsc(b));
    const itemsDesc = [...validated].sort((a, b) => a.compareByYearMonthDesc(b));

    let runningBalance = new YenAmount(0);
    for (const item of itemsAsc) {
      runningBalance = runningBalance.add(item.balance());
      if (!item.cumulativeBalance().equals(runningBalance)) {
        throw new Error(
          `月別集計の累積収支が先頭対象月からの単月収支累計と一致しない: 年月=${item.yearMonth()}, 期待=${runningBalance.value()}円, 実際=${item.cumulativeBalance().value()}円`
        );
      }
    }

    this.#itemsDesc = itemsDesc;
    this.#itemsAsc = itemsAsc;
    this.#totalBalance = runningBalance;

    if (options.expectedTotalBalance !== undefined) {
      this.validateTotalBalance(options.expectedTotalBalance);
    }

    Object.freeze(this);
  }

  /**
   * 新しい年月順（降順）で月別集計を走査する反復子を返す。
   * 通算成績画面 `00600` の月別集計一覧描画に用いる。
   * @returns {Iterator<MonthlyPlayerStat>} 年月降順の月別集計反復子
   */
  [Symbol.iterator]() {
    return this.#itemsDesc[Symbol.iterator]();
  }

  /**
   * 古い年月順（昇順）で月別集計を走査する反復子を返す。
   * 通算成績画面 `00600` の単月収支・期間内累積収支複合グラフ描画に用いる。
   * @returns {IterableIterator<MonthlyPlayerStat>} 年月昇順の月別集計反復子
   */
  ascendingIterable() {
    return this.#itemsAsc[Symbol.iterator]();
  }

  /**
   * 集計対象の月数を返す。
   * 月別集計一覧および複合グラフの対象月数確認に用いる。
   * @returns {number} 月数
   */
  count() {
    return this.#itemsDesc.length;
  }

  /**
   * 月別集計データが0件かを判定する。
   * 対象データ0件時のデータなし案内表示判定に用いる。
   * @returns {boolean} 0件であれば `true`
   */
  isEmpty() {
    return this.#itemsDesc.length === 0;
  }

  /**
   * 新しい年月順（降順）における指定インデックス（0始まり）の月別集計を取得する。
   * 範囲外または非整数のインデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりの降順インデックス
   * @returns {MonthlyPlayerStat} 該当月の集計結果
   */
  at(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#itemsDesc.length) {
      throw new Error(`月別集計インデックスが範囲外である: ${String(index)}`);
    }
    return this.#itemsDesc[index];
  }

  /**
   * 古い年月順（昇順）における指定インデックス（0始まり）の月別集計を取得する。
   * 複合グラフの先頭月・最終月参照に用い、範囲外または非整数の場合はエラーを送出する。
   * @param {number} index 0始まりの昇順インデックス
   * @returns {MonthlyPlayerStat} 該当月の集計結果
   */
  atAscending(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#itemsAsc.length) {
      throw new Error(`月別集計の昇順インデックスが範囲外である: ${String(index)}`);
    }
    return this.#itemsAsc[index];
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
    return this.#itemsDesc.find((item) => item.yearMonth() === trimmed) ?? null;
  }

  /**
   * 全対象月の単月収支を合算した期間内収支合計オブジェクトを返す。
   * 複合グラフ上部の期間内収支合計表示および整合検証に用いる。
   * @returns {YenAmount} 単月収支の合計金額
   */
  totalBalance() {
    return this.#totalBalance;
  }

  /**
   * 各月の単月収支合計が指定された期間内収支合計と一致することを検証する。
   * 不一致を検知した場合はデータ整合性エラーを送出して処理を停止する。
   * @param {number|YenAmount} expectedTotalBalance 比較対象の期間内収支合計
   */
  validateTotalBalance(expectedTotalBalance) {
    const expected =
      expectedTotalBalance instanceof YenAmount
        ? expectedTotalBalance
        : new YenAmount(expectedTotalBalance, { label: '期間内収支合計' });
    if (!this.#totalBalance.equals(expected)) {
      throw new Error(
        `各月の単月収支合計が期間内収支合計と一致しない: 単月収支合計=${this.#totalBalance.value()}円, 期間内収支合計=${expected.value()}円`
      );
    }
  }

  /**
   * 単月収支と期間内累積収支の双方を含む複合グラフ用の最小値・最大値および0基準線を含む縦軸境界を算出して返す。
   * 対象月が0件の場合は `null` を返す。
   * @returns {{ min: number, max: number, axisMin: number, axisMax: number }|null} 複合縦軸の最小最大範囲または `null`
   */
  balanceRange() {
    if (this.#itemsAsc.length === 0) {
      return null;
    }
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const item of this.#itemsAsc) {
      const monthVal = item.balance().value();
      const cumVal = item.cumulativeBalance().value();
      if (monthVal < min) min = monthVal;
      if (monthVal > max) max = monthVal;
      if (cumVal < min) min = cumVal;
      if (cumVal > max) max = cumVal;
    }
    return Object.freeze({
      min,
      max,
      axisMin: Math.min(0, min),
      axisMax: Math.max(0, max),
    });
  }
}
