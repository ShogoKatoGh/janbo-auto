import { PointAmount } from './PointAmount.js';
import { YearlyPlayerStat } from './YearlyPlayerStat.js';

/**
 * 通算成績画面における年別集計および年別複合グラフ推移データを封入する不変一覧クラスである。
 * 対局年の一意性・累積合計P連続性・期間内合計Pとの一致検証、年降順反復（年別一覧用）・年昇順反復（年別複合グラフ用）、対象年の前後探索、初期粒度判定、および複合縦軸最小最大値算出を担う。
 */
export class YearlyPlayerStatList {
  /** @type {YearlyPlayerStat[]} */
  #itemsDesc;
  /** @type {YearlyPlayerStat[]} */
  #itemsAsc;
  /** @type {PointAmount} */
  #totalBalance;

  /**
   * 年別集計配列を検証し、年降順および年昇順の双方で整列・検算して一覧オブジェクトを生成する。
   * 対局年の重複禁止、先頭対象年からの単年合計P累計と各年累積合計Pの一致、および指定時の期間内合計Pとの一致を検証する。
   * @param {YearlyPlayerStat[]} [items] 年別集計配列
   * @param {{ expectedTotalBalance?: number|PointAmount }} [options] 期間内合計Pの整合検証オプション
   */
  constructor(items = [], options = {}) {
    if (!Array.isArray(items)) {
      throw new Error('年別集計一覧の初期データは配列である必要がある');
    }
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('年別集計一覧の生成オプションはオブジェクトである必要がある');
    }

    const seenYears = new Set();
    const validated = [];
    for (const item of items) {
      if (!(item instanceof YearlyPlayerStat)) {
        throw new Error('年別集計要素は YearlyPlayerStat インスタンスである必要がある');
      }
      if (seenYears.has(item.year())) {
        throw new Error(`年別集計の対局年が重複している: ${item.year()}`);
      }
      seenYears.add(item.year());
      validated.push(item);
    }

    const itemsAsc = [...validated].sort((a, b) => a.compareByYearAsc(b));
    const itemsDesc = [...validated].sort((a, b) => a.compareByYearDesc(b));

    let runningBalance = new PointAmount(0);
    for (const item of itemsAsc) {
      runningBalance = runningBalance.add(item.balance());
      if (!item.cumulativeBalance().equals(runningBalance)) {
        throw new Error(
          `年別集計の累積合計Pが先頭対象年からの単年合計P累計と一致しない: 年=${item.year()}, 期待=${runningBalance.value()}P, 実際=${item.cumulativeBalance().value()}P`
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
   * 新しい年順（降順）で年別集計を走査する反復子を返す。
   * 通算成績画面 `00600` の年別集計一覧描画に用いる。
   * @returns {Iterator<YearlyPlayerStat>} 年降順の年別集計反復子
   */
  [Symbol.iterator]() {
    return this.#itemsDesc[Symbol.iterator]();
  }

  /**
   * 古い年順（昇順）で年別集計を走査する反復子を返す。
   * 通算成績画面 `00600` の年別複合グラフ描画に用いる。
   * @returns {IterableIterator<YearlyPlayerStat>} 年昇順の年別集計反復子
   */
  ascendingIterable() {
    return this.#itemsAsc[Symbol.iterator]();
  }

  /**
   * 集計対象の年数を返す。
   * 粒度判定および年別複合グラフの本数確認に用いる。
   * @returns {number} 年数
   */
  count() {
    return this.#itemsDesc.length;
  }

  /**
   * 年別集計データが0件かを判定する。
   * 対象データ0件時のデータなし案内表示判定に用いる。
   * @returns {boolean} 0件であれば `true`
   */
  isEmpty() {
    return this.#itemsDesc.length === 0;
  }

  /**
   * 新しい年順（降順）における指定インデックス（0始まり）の年別集計を取得する。
   * 範囲外または非整数のインデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりの降順インデックス
   * @returns {YearlyPlayerStat} 該当年の集計結果
   */
  at(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#itemsDesc.length) {
      throw new Error(`年別集計インデックスが範囲外である: ${String(index)}`);
    }
    return this.#itemsDesc[index];
  }

  /**
   * 古い年順（昇順）における指定インデックス（0始まり）の年別集計を取得する。
   * 年別複合グラフの先頭年・最終年参照に用い、範囲外または非整数の場合はエラーを送出する。
   * @param {number} index 0始まりの昇順インデックス
   * @returns {YearlyPlayerStat} 該当年の集計結果
   */
  atAscending(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#itemsAsc.length) {
      throw new Error(`年別集計の昇順インデックスが範囲外である: ${String(index)}`);
    }
    return this.#itemsAsc[index];
  }

  /**
   * 指定された対局年（`YYYY`）の年別集計を検索して返す。
   * 該当する年が存在しない場合は `null` を返す。
   * @param {string} year 対局年文字列
   * @returns {YearlyPlayerStat|null} 該当年の集計または `null`
   */
  findByYear(year) {
    if (typeof year !== 'string' || year.trim().length === 0) {
      return null;
    }
    const trimmed = year.trim();
    return this.#itemsDesc.find((item) => item.year() === trimmed) ?? null;
  }

  /**
   * 指定された対局年（`YYYY`）が対象データに含まれるかを判定する。
   * 月別表示の対象年存在確認および年別・月別整合検証に用いる。
   * @param {string} year 対局年文字列
   * @returns {boolean} 含まれていれば `true`
   */
  hasYear(year) {
    return this.findByYear(year) !== null;
  }

  /**
   * 対象データ内の最新年（`YYYY`）を返す。
   * 月別表示の初期対象年選択に用い、対象データが0件の場合は `null` を返す。
   * @returns {string|null} 最新年文字列または `null`
   */
  latestYear() {
    return this.#itemsDesc.length > 0 ? this.#itemsDesc[0].year() : null;
  }

  /**
   * 指定された対局年（`YYYY`）より古い直近の対象年を返す。
   * 対象年切替の「前年」操作に用い、最古年が指定された場合は `null` を返し、書式不正または対象外の年が指定された場合はエラーを送出する。
   * @param {string} year 基準対局年
   * @returns {string|null} 直近の古い対象年または `null`
   */
  previousYearOf(year) {
    if (typeof year !== 'string' || !/^\d{4}$/.test(year)) {
      throw new Error(`対局年は YYYY 形式である必要がある: ${String(year)}`);
    }
    const idx = this.#itemsAsc.findIndex((item) => item.year() === year);
    if (idx === -1) {
      throw new Error(`対象データに存在しない年が指定されている: ${year}`);
    }
    return idx > 0 ? this.#itemsAsc[idx - 1].year() : null;
  }

  /**
   * 指定された対局年（`YYYY`）より新しい直近の対象年を返す。
   * 対象年切替の「次年」操作に用い、最新年が指定された場合は `null` を返し、書式不正または対象外の年が指定された場合はエラーを送出する。
   * @param {string} year 基準対局年
   * @returns {string|null} 直近の新しい対象年または `null`
   */
  nextYearOf(year) {
    if (typeof year !== 'string' || !/^\d{4}$/.test(year)) {
      throw new Error(`対局年は YYYY 形式である必要がある: ${String(year)}`);
    }
    const idx = this.#itemsAsc.findIndex((item) => item.year() === year);
    if (idx === -1) {
      throw new Error(`対象データに存在しない年が指定されている: ${year}`);
    }
    return idx < this.#itemsAsc.length - 1 ? this.#itemsAsc[idx + 1].year() : null;
  }

  /**
   * `RULE-00600-004` の対象年数基準に従い、初期表示および再抽出時の推移粒度区分を返す。
   * 対象年数が2年以上のときは `'yearly'`、1年以下（0件を含む）のときは `'monthly'` を返す。
   * @returns {'yearly'|'monthly'} 初期推移粒度区分
   */
  defaultGranularity() {
    return this.#itemsDesc.length >= 2 ? 'yearly' : 'monthly';
  }

  /**
   * 全対象年の単年合計Pを合算した期間内合計Pオブジェクトを返す。
   * 年別複合グラフ上部の期間内合計P表示および整合検証に用いる。
   * @returns {PointAmount} 単年合計Pの合計
   */
  totalBalance() {
    return this.#totalBalance;
  }

  /**
   * 全対象年の単年合計Pの合計が指定された期間内合計Pと一致することを検証する。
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
        `各年の単年合計Pの合計が期間内合計Pと一致しない: 単年合計P合計=${this.#totalBalance.value()}P, 期間内合計P=${expected.value()}P`
      );
    }
  }

  /**
   * 単年合計Pと累積合計Pの双方を含む年別複合グラフ用の最小値・最大値および0基準線を含む縦軸境界を算出して返す。
   * 対象年が0件の場合は `null` を返す。
   * @returns {{ min: number, max: number, axisMin: number, axisMax: number }|null} 複合縦軸の最小最大範囲または `null`
   */
  balanceRange() {
    if (this.#itemsAsc.length === 0) {
      return null;
    }
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const item of this.#itemsAsc) {
      const yearVal = item.balance().value();
      const cumVal = item.cumulativeBalance().value();
      if (yearVal < min) min = yearVal;
      if (yearVal > max) max = yearVal;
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
