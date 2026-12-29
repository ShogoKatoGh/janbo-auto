import { AverageRank } from './AverageRank.js';
import { GameDate } from './GameDate.js';
import { PointValue } from './PointValue.js';
import { YenAmount } from './YenAmount.js';

/**
 * プレイヤー通算詳細における対局年月（`YYYY-MM`）1か月分の月別集計結果を表す不変結果クラスである。
 * 月内の参加対局数・参加半荘数・平均着順（0戦時は `—` 補助文字色）・合計pt・実質収支の整合検証と年月降順比較を担う。
 */
export class MonthlyPlayerStat {
  /** @type {string} */
  #yearMonth;
  /** @type {number} */
  #sessionsPlayed;
  /** @type {number} */
  #gamesPlayed;
  /** @type {AverageRank|null} */
  #averageRank;
  /** @type {PointValue} */
  #totalPoints;
  /** @type {YenAmount} */
  #netProfit;

  /**
   * 1か月分のプレイヤー月別集計項目を検証してオブジェクトを生成する。
   * 実在する `YYYY-MM` 年月書式、参加対局数1以上、および月内0戦時と1戦以上時の平均着順・合計ptの整合性を検証する。
   * @param {{
   *   yearMonth: string,
   *   sessionsPlayed: number,
   *   gamesPlayed: number,
   *   averageRank?: number|AverageRank|null,
   *   totalPoints: number|PointValue,
   *   netProfit: number|YenAmount
   * }} params 月別集計1件の定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('月別集計の定義はオブジェクトである必要がある');
    }
    const {
      yearMonth,
      sessionsPlayed,
      gamesPlayed,
      averageRank = null,
      totalPoints,
      netProfit,
    } = params;

    if (typeof yearMonth !== 'string' || !/^\d{4}-\d{2}$/.test(yearMonth)) {
      throw new Error(`対局年月は YYYY-MM 形式である必要がある: ${String(yearMonth)}`);
    }
    const validatedMonthStart = new GameDate(`${yearMonth}-01`);

    if (typeof sessionsPlayed !== 'number' || !Number.isSafeInteger(sessionsPlayed) || sessionsPlayed < 1) {
      throw new Error(`月別集計の参加対局数は1以上の整数である必要がある: ${String(sessionsPlayed)}`);
    }
    if (typeof gamesPlayed !== 'number' || !Number.isSafeInteger(gamesPlayed) || gamesPlayed < 0) {
      throw new Error(`月別集計の参加半荘数は0以上の整数である必要がある: ${String(gamesPlayed)}`);
    }

    const parsedPoints = totalPoints instanceof PointValue ? totalPoints : new PointValue(totalPoints);
    const parsedNetProfit = netProfit instanceof YenAmount ? netProfit : new YenAmount(netProfit);

    let parsedAverageRank = null;
    if (gamesPlayed === 0) {
      if (averageRank !== null && averageRank !== undefined) {
        throw new Error('月内の参加半荘数が0戦のとき平均着順は指定できない');
      }
      if (!parsedPoints.isZero()) {
        throw new Error(`月内の参加半荘数が0戦のとき合計ptは0である必要がある: ${parsedPoints.value()}`);
      }
    } else {
      if (averageRank === null || averageRank === undefined) {
        throw new Error('月内の参加半荘数が1戦以上のとき平均着順が必須である');
      }
      parsedAverageRank = averageRank instanceof AverageRank ? averageRank : new AverageRank(averageRank);
    }

    this.#yearMonth = validatedMonthStart.toYearMonthString();
    this.#sessionsPlayed = sessionsPlayed;
    this.#gamesPlayed = Object.is(gamesPlayed, -0) ? 0 : gamesPlayed;
    this.#averageRank = parsedAverageRank;
    this.#totalPoints = parsedPoints;
    this.#netProfit = parsedNetProfit;
    Object.freeze(this);
  }

  /**
   * 対局年月（`YYYY-MM` 形式）を返す。
   * 月別集計一覧の年月識別列表示および降順整列に用いる。
   * @returns {string} 対局年月文字列
   */
  yearMonth() {
    return this.#yearMonth;
  }

  /**
   * 当該月における選択プレイヤーの参加対局数を返す。
   * 抜け番0戦対局を含む月内参加セッション件数の表示に用いる。
   * @returns {number} 月内の参加対局数
   */
  sessionsPlayed() {
    return this.#sessionsPlayed;
  }

  /**
   * 当該月における選択プレイヤーの実参加半荘数を返す。
   * 月内の実対局数表示および0戦判定に用いる。
   * @returns {number} 月内の参加半荘数
   */
  gamesPlayed() {
    return this.#gamesPlayed;
  }

  /**
   * 当該月の平均着順オブジェクトを返す。
   * 月内の参加半荘数が0戦の場合は `null` を返す。
   * @returns {AverageRank|null} 平均着順または `null`
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 当該月の平均着順を表示用文字列として返す。
   * 1戦以上の月は小数第2位固定・符号なし文字列、0戦の月は `—` を返す。
   * @returns {string} 平均着順表示文字列
   */
  averageRankText() {
    return this.#averageRank !== null ? this.#averageRank.format() : '—';
  }

  /**
   * 当該月の平均着順に対する文字色トーン区分を返す。
   * 1戦以上の月は標準文字色 `positive`、0戦の月（`—` 表示）は補助文字色 `zero` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  averageRankTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('平均着順は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#averageRank !== null ? this.#averageRank.displayTone('unsigned') : 'zero';
  }

  /**
   * 当該月の合計ポイントオブジェクトを返す。
   * 月別合計ptの符号・トーン付き表示に用いる。
   * @returns {PointValue} 月内の合計pt
   */
  totalPoints() {
    return this.#totalPoints;
  }

  /**
   * 当該月の実質収支オブジェクトを返す。
   * 月別実質収支の符号・トーン付き表示に用いる。
   * @returns {YenAmount} 月内の実質収支
   */
  netProfit() {
    return this.#netProfit;
  }

  /**
   * 別の月別集計オブジェクトと対局年月の新しい順（降順）で比較する。
   * 自身が新しい年月であれば負数、同月であれば `0`、古い年月であれば正数を返す。
   * @param {MonthlyPlayerStat} other 比較対象の月別集計オブジェクト
   * @returns {number} 比較結果
   */
  compareByYearMonthDesc(other) {
    if (!(other instanceof MonthlyPlayerStat)) {
      throw new Error('比較対象は MonthlyPlayerStat インスタンスである必要がある');
    }
    return other.yearMonth().localeCompare(this.#yearMonth);
  }
}
