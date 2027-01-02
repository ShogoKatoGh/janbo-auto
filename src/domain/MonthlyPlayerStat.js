import { AverageRank } from './AverageRank.js';
import { GameDate } from './GameDate.js';
import { GameFormat } from './GameFormat.js';
import { PointValue } from './PointValue.js';
import { PointAmount } from './PointAmount.js';

/**
 * 通算成績画面における対局年月（`YYYY-MM`）1か月分の月別集計および累積合計Pを表す不変結果クラスである。
 * 月内の参加対局数・対局数・平均着順・総スコア・単月合計P・期間先頭対象月からの累積合計Pを保持し、年月昇順および降順の比較を担う。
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
  /** @type {PointAmount} */
  #balance;
  /** @type {PointAmount} */
  #cumulativeBalance;

  /**
   * 1か月分のプレイヤー月別集計項目と累積合計Pを検証してオブジェクトを生成する。
   * 実在する `YYYY-MM` 年月書式、参加対局数1以上、および月内0回時と1回以上時の平均着順・総スコアの整合性を検証する。
   * @param {{
   *   yearMonth: string,
   *   sessionsPlayed: number,
   *   gamesPlayed: number,
   *   averageRank?: number|AverageRank|null,
   *   totalPoints: number|PointValue,
   *   balance: number|PointAmount,
   *   cumulativeBalance: number|PointAmount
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
      balance,
      cumulativeBalance,
    } = params;
    const format = Object.prototype.hasOwnProperty.call(params, 'gameFormat')
      ? GameFormat.of(params.gameFormat)
      : averageRank instanceof AverageRank
        ? averageRank.gameFormat()
        : GameFormat.FOUR_PLAYER;

    if (typeof yearMonth !== 'string' || !/^\d{4}-\d{2}$/.test(yearMonth)) {
      throw new Error(`対局年月は YYYY-MM 形式である必要がある: ${String(yearMonth)}`);
    }
    const validatedMonthStart = new GameDate(`${yearMonth}-01`);

    if (typeof sessionsPlayed !== 'number' || !Number.isSafeInteger(sessionsPlayed) || sessionsPlayed < 1) {
      throw new Error(`月別集計の参加対局数は1以上の整数である必要がある: ${String(sessionsPlayed)}`);
    }
    if (typeof gamesPlayed !== 'number' || !Number.isSafeInteger(gamesPlayed) || gamesPlayed < 0) {
      throw new Error(`月別集計の対局数は0以上の整数である必要がある: ${String(gamesPlayed)}`);
    }

    const parsedPoints = totalPoints instanceof PointValue ? totalPoints : new PointValue(totalPoints);
    const parsedBalance =
      balance instanceof PointAmount ? balance : new PointAmount(balance, { label: '単月合計P' });
    const parsedCumulativeBalance =
      cumulativeBalance instanceof PointAmount
        ? cumulativeBalance
        : new PointAmount(cumulativeBalance, { label: '累積合計P' });

    let parsedAverageRank = null;
    if (gamesPlayed === 0) {
      if (averageRank !== null && averageRank !== undefined) {
        throw new Error('月内の対局数が0回のとき平均着順は指定できない');
      }
      if (!parsedPoints.isZero()) {
        throw new Error(`月内の対局数が0回のとき総スコアは0である必要がある: ${parsedPoints.value()}`);
      }
    } else {
      if (averageRank === null || averageRank === undefined) {
        throw new Error('月内の対局数が1回以上のとき平均着順が必須である');
      }
      parsedAverageRank =
        averageRank instanceof AverageRank
          ? new AverageRank(averageRank.hundredths(), { unit: 'hundredths', gameFormat: format })
          : new AverageRank(averageRank, { gameFormat: format });
    }

    this.#yearMonth = validatedMonthStart.toYearMonthString();
    this.#sessionsPlayed = sessionsPlayed;
    this.#gamesPlayed = Object.is(gamesPlayed, -0) ? 0 : gamesPlayed;
    this.#averageRank = parsedAverageRank;
    this.#totalPoints = parsedPoints;
    this.#balance = parsedBalance;
    this.#cumulativeBalance = parsedCumulativeBalance;
    Object.freeze(this);
  }

  /**
   * 対局年月（`YYYY-MM` 形式）を返す。
   * 月別集計一覧の年月識別列表示および複合グラフの横軸ラベル表示に用いる。
   * @returns {string} 対局年月文字列
   */
  yearMonth() {
    return this.#yearMonth;
  }

  /**
   * 対局年月の年部分（`YYYY` 形式）を返す。
   * 選択対象年の月別集計抽出および年別集計との整合検証に用いる。
   * @returns {string} 対局年文字列
   */
  year() {
    return this.#yearMonth.slice(0, 4);
  }

  /**
   * 当該月における表示対象プレイヤーの参加対局数を返す。
   * 抜け番0回の対局を含む月内参加セッション件数の表示に用いる。
   * @returns {number} 月内の参加対局数
   */
  sessionsPlayed() {
    return this.#sessionsPlayed;
  }

  /**
   * 参加対局数に対する非損益文字色トーン区分を返す。
   * 参加対局数は1以上のため標準文字色 `positive` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'} 標準文字色トーン区分
   */
  sessionsPlayedTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('参加対局数は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return 'positive';
  }

  /**
   * 当該月における表示対象プレイヤーの対局数（実参加半荘数）を返す。
   * 月内の対局数表示および0回判定に用いる。
   * @returns {number} 月内の対局数
   */
  gamesPlayed() {
    return this.#gamesPlayed;
  }

  /**
   * 非損益項目の表示規則に従い、月内の対局数を先頭符号なしの文字列へ整形して返す。
   * `withUnit: true` 指定時は末尾に単位 `回` を付与する。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みの対局数文字列
   */
  formatGamesPlayed(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('対局数の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? false;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return `${this.#gamesPlayed}${withUnit ? '回' : ''}`;
  }

  /**
   * 当該月の対局数に対する非損益文字色トーン区分を返す。
   * 1回以上は標準文字色 `positive`、0回は補助文字色 `zero` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  gamesPlayedTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('対局数は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#gamesPlayed > 0 ? 'positive' : 'zero';
  }

  /**
   * 当該月の平均着順オブジェクトを返す。
   * 月内の対局数が0回の場合は `null` を返す。
   * @returns {AverageRank|null} 平均着順または `null`
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 当該月の平均着順を表示用文字列として返す。
   * 1回以上の月は小数第2位固定・符号なし文字列、0回の月は `—` を返す。
   * @returns {string} 平均着順表示文字列
   */
  averageRankText() {
    return this.#averageRank !== null ? this.#averageRank.format() : '—';
  }

  /**
   * 当該月の平均着順に対する文字色トーン区分を返す。
   * 1回以上の月は `RULE-CMN-003` に従い中央値超過（4人 `2.51` 以上・3人 `2.01` 以上）を `negative`、それ以下を `positive` とし、0回の月（`—` 表示）は補助文字色 `zero` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'negative'|'zero'} 表示トーン区分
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
   * 当該月の総スコア（実参加半荘最終pt合計）オブジェクトを返す。
   * 月別総スコアの符号・トーン付き表示に用いる。
   * @returns {PointValue} 月内の総スコア
   */
  totalPoints() {
    return this.#totalPoints;
  }

  /**
   * 場代を含まない当該月の単月合計P（`スコア換算分 + チップ換算分`）オブジェクトを返す。
   * 月別集計一覧の合計P表示および複合グラフの上下棒グラフ描画に用いる。
   * @returns {PointAmount} 単月合計P
   */
  balance() {
    return this.#balance;
  }

  /**
   * 期間先頭対象月からの場代を含まない累積合計Pオブジェクトを返す。
   * 複合グラフにおける期間内累積合計P推移の折れ線グラフ描画に用いる。
   * @returns {PointAmount} 期間内累積合計P
   */
  cumulativeBalance() {
    return this.#cumulativeBalance;
  }

  /**
   * 別の月別集計オブジェクトと対局年月の新しい順（降順）で比較する。
   * 月別集計一覧の降順整列に用い、自身が新しい年月であれば負数、同月であれば `0`、古い年月であれば正数を返す。
   * @param {MonthlyPlayerStat} other 比較対象の月別集計オブジェクト
   * @returns {number} 降順比較結果
   */
  compareByYearMonthDesc(other) {
    if (!(other instanceof MonthlyPlayerStat)) {
      throw new Error('比較対象は MonthlyPlayerStat インスタンスである必要がある');
    }
    return other.yearMonth().localeCompare(this.#yearMonth);
  }

  /**
   * 別の月別集計オブジェクトと対局年月の古い順（昇順）で比較する。
   * 複合グラフの時系列昇順整列に用い、自身が古い年月であれば負数、同月であれば `0`、新しい年月であれば正数を返す。
   * @param {MonthlyPlayerStat} other 比較対象の月別集計オブジェクト
   * @returns {number} 昇順比較結果
   */
  compareByYearMonthAsc(other) {
    if (!(other instanceof MonthlyPlayerStat)) {
      throw new Error('比較対象は MonthlyPlayerStat インスタンスである必要がある');
    }
    return this.#yearMonth.localeCompare(other.yearMonth());
  }
}
