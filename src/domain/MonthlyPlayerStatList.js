import { GameDate } from './GameDate.js';
import { MonthlyPlayerStat } from './MonthlyPlayerStat.js';
import { PointAmount } from './PointAmount.js';
import { YearlyPlayerStatList } from './YearlyPlayerStatList.js';

/**
 * 通算成績画面における月別集計および複合グラフ推移データを封入する不変一覧クラスである。
 * 対局年月の一意性・累積合計P連続性・期間内合計Pとの一致検証、年月降順反復（月別一覧用）・年月昇順反復（複合グラフ用）、および複合縦軸最小最大値算出を担う。
 */
export class MonthlyPlayerStatList {
  /** @type {MonthlyPlayerStat[]} */
  #itemsDesc;
  /** @type {MonthlyPlayerStat[]} */
  #itemsAsc;
  /** @type {PointAmount} */
  #totalBalance;

  /**
   * 月別集計配列を検証し、年月降順および年月昇順の双方で整列・検算して一覧オブジェクトを生成する。
   * 対局年月の重複禁止、先頭対象月からの単月合計P累計と各月累積合計Pの一致、および指定時の期間内合計Pとの一致を検証する。
   * @param {MonthlyPlayerStat[]} [items] 月別集計配列
   * @param {{ expectedTotalBalance?: number|PointAmount }} [options] 期間内合計Pの整合検証オプション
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

    let runningBalance = new PointAmount(0);
    for (const item of itemsAsc) {
      runningBalance = runningBalance.add(item.balance());
      if (!item.cumulativeBalance().equals(runningBalance)) {
        throw new Error(
          `月別集計の累積合計Pが先頭対象月からの単月合計P累計と一致しない: 年月=${item.yearMonth()}, 期待=${runningBalance.value()}P, 実際=${item.cumulativeBalance().value()}P`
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
   * 通算成績画面 `00600` の単月合計P・累積合計P複合グラフ描画に用いる。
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
   * 全対象月の単月合計Pを合算した期間内合計Pオブジェクトを返す。
   * 複合グラフ上部の期間内合計P表示および整合検証に用いる。
   * @returns {PointAmount} 単月合計Pの合計
   */
  totalBalance() {
    return this.#totalBalance;
  }

  /**
   * 各月の単月合計Pの合計が指定された期間内合計Pと一致することを検証する。
   * 不一致を検知した場合はデータ整合性エラーを送出して処理を停止する。
   * @param {number|PointAmount} expectedTotalBalance 比較対象の期間内合計P
   */
  validateTotalBalance(expectedTotalBalance) {
    const expected =
      expectedTotalBalance instanceof PointAmount
        ? expectedTotalBalance
        : new PointAmount(expectedTotalBalance, { label: '期間内合計P' });
    if (!this.#totalBalance.equals(expected)) {
      throw new Error(
        `各月の単月合計Pの合計が期間内合計Pと一致しない: 単月合計P合計=${this.#totalBalance.value()}P, 期間内合計P=${expected.value()}P`
      );
    }
  }

  /**
   * 指定された対局年（`YYYY`）の月別集計のみを抽出し、選択年の先頭月から0起点で累積合計Pを再計算した一覧オブジェクトを返す。
   * 通算成績画面 `00600` の月別表示（選択年の複合グラフおよび月別集計一覧）に用い、不正年形式や期待年間合計Pとの不一致はエラーを送出する。
   * @param {string} year 抽出対象の対局年（`YYYY`）
   * @param {{ expectedYearBalance?: number|PointAmount }} [options] 選択年の年間合計P整合検証オプション
   * @returns {MonthlyPlayerStatList} 選択年の先頭月0起点で累積合計Pを再積算した月別集計一覧
   */
  forYear(year, options = {}) {
    if (typeof year !== 'string' || !/^\d{4}$/.test(year)) {
      throw new Error(`対局年は YYYY 形式である必要がある: ${String(year)}`);
    }
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('年別抽出のオプションはオブジェクトである必要がある');
    }
    new GameDate(`${year}-01-01`);

    const yearItems = [];
    let runningBalance = new PointAmount(0);
    for (const item of this.#itemsAsc) {
      if (item.year() !== year) {
        continue;
      }
      runningBalance = runningBalance.add(item.balance());
      yearItems.push(
        new MonthlyPlayerStat({
          yearMonth: item.yearMonth(),
          sessionsPlayed: item.sessionsPlayed(),
          gamesPlayed: item.gamesPlayed(),
          averageRank: item.averageRank(),
          totalPoints: item.totalPoints(),
          balance: item.balance(),
          cumulativeBalance: runningBalance,
        })
      );
    }

    return new MonthlyPlayerStatList(
      yearItems,
      options.expectedYearBalance !== undefined
        ? { expectedTotalBalance: options.expectedYearBalance }
        : {}
    );
  }

  /**
   * 年別集計一覧との対象年集合および各年の単月合計P合計と単年合計Pの一致を検証する。
   * 年別・月別間で対象年集合や年間合計Pに不整合を検知した場合はデータ整合性エラーを送出して停止する。
   * @param {YearlyPlayerStatList} yearlyStats 突合対象の年別集計一覧
   */
  validateMatchesYearlyStats(yearlyStats) {
    if (!(yearlyStats instanceof YearlyPlayerStatList)) {
      throw new Error('突合対象の年別集計は YearlyPlayerStatList インスタンスである必要がある');
    }
    for (const item of this.#itemsAsc) {
      if (!yearlyStats.hasYear(item.year())) {
        throw new Error(`月別集計の対象年が年別集計に存在しない: ${item.year()}`);
      }
    }
    for (const yStat of yearlyStats) {
      const yearMonthly = this.forYear(yStat.year());
      if (yearMonthly.isEmpty()) {
        throw new Error(`年別集計の対象年に対応する月別集計が存在しない: ${yStat.year()}`);
      }
      if (!yearMonthly.totalBalance().equals(yStat.balance())) {
        throw new Error(
          `選択年内の各月の単月合計P合計が単年合計Pと一致しない: 年=${yStat.year()}, 月合計=${yearMonthly.totalBalance().value()}P, 単年合計P=${yStat.balance().value()}P`
        );
      }
    }
  }

  /**
   * 単月合計Pと累積合計Pの双方を含む複合グラフ用の最小値・最大値および0基準線を含む縦軸境界を算出して返す。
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
