import { AverageRank } from './AverageRank.js';
import { GameDate } from './GameDate.js';
import { GameFormat } from './GameFormat.js';
import { PointValue } from './PointValue.js';
import { PointAmount } from './PointAmount.js';

/**
 * 通算成績画面における対局年（`YYYY`）1年分の年別集計および累積合計Pを表す不変結果クラスである。
 * 年内の参加対局数・対局数・平均着順・総スコア・単年合計P・期間先頭対象年からの累積合計Pを保持し、年昇順および降順の比較を担う。
 */
export class YearlyPlayerStat {
  /** @type {string} */
  #year;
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
   * 1年分のプレイヤー年別集計項目と累積合計Pを検証してオブジェクトを生成する。
   * 実在する `YYYY` 年書式、参加対局数1以上、および年内0回時と1回以上時の平均着順・総スコアの整合性を検証する。
   * @param {{
   *   year: string,
   *   sessionsPlayed: number,
   *   gamesPlayed: number,
   *   averageRank?: number|AverageRank|null,
   *   totalPoints: number|PointValue,
   *   balance: number|PointAmount,
   *   cumulativeBalance: number|PointAmount
   * }} params 年別集計1件の定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('年別集計の定義はオブジェクトである必要がある');
    }
    const {
      year,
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

    if (typeof year !== 'string' || !/^\d{4}$/.test(year)) {
      throw new Error(`対局年は YYYY 形式である必要がある: ${String(year)}`);
    }
    const validatedYearStart = new GameDate(`${year}-01-01`);

    if (typeof sessionsPlayed !== 'number' || !Number.isSafeInteger(sessionsPlayed) || sessionsPlayed < 1) {
      throw new Error(`年別集計の参加対局数は1以上の整数である必要がある: ${String(sessionsPlayed)}`);
    }
    if (typeof gamesPlayed !== 'number' || !Number.isSafeInteger(gamesPlayed) || gamesPlayed < 0) {
      throw new Error(`年別集計の対局数は0以上の整数である必要がある: ${String(gamesPlayed)}`);
    }

    const parsedPoints = totalPoints instanceof PointValue ? totalPoints : new PointValue(totalPoints);
    const parsedBalance =
      balance instanceof PointAmount ? balance : new PointAmount(balance, { label: '単年合計P' });
    const parsedCumulativeBalance =
      cumulativeBalance instanceof PointAmount
        ? cumulativeBalance
        : new PointAmount(cumulativeBalance, { label: '累積合計P' });

    let parsedAverageRank = null;
    if (gamesPlayed === 0) {
      if (averageRank !== null && averageRank !== undefined) {
        throw new Error('年内の対局数が0回のとき平均着順は指定できない');
      }
      if (!parsedPoints.isZero()) {
        throw new Error(`年内の対局数が0回のとき総スコアは0である必要がある: ${parsedPoints.value()}`);
      }
    } else {
      if (averageRank === null || averageRank === undefined) {
        throw new Error('年内の対局数が1回以上のとき平均着順が必須である');
      }
      parsedAverageRank =
        averageRank instanceof AverageRank
          ? new AverageRank(averageRank.hundredths(), { unit: 'hundredths', gameFormat: format })
          : new AverageRank(averageRank, { gameFormat: format });
    }

    this.#year = validatedYearStart.toYearMonthString().slice(0, 4);
    this.#sessionsPlayed = sessionsPlayed;
    this.#gamesPlayed = Object.is(gamesPlayed, -0) ? 0 : gamesPlayed;
    this.#averageRank = parsedAverageRank;
    this.#totalPoints = parsedPoints;
    this.#balance = parsedBalance;
    this.#cumulativeBalance = parsedCumulativeBalance;
    Object.freeze(this);
  }

  /**
   * 対局年（`YYYY` 形式）を返す。
   * 年別集計一覧の年識別列表示および年別複合グラフの横軸ラベル表示に用いる。
   * @returns {string} 対局年文字列
   */
  year() {
    return this.#year;
  }

  /**
   * 当該年における表示対象プレイヤーの参加対局数を返す。
   * 抜け番0回の対局を含む年内参加セッション件数の表示に用いる。
   * @returns {number} 年内の参加対局数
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
   * 当該年における表示対象プレイヤーの対局数（実参加半荘数）を返す。
   * 年内の対局数表示および0回判定に用いる。
   * @returns {number} 年内の対局数
   */
  gamesPlayed() {
    return this.#gamesPlayed;
  }

  /**
   * 非損益項目の表示規則に従い、年内の対局数を先頭符号なしの文字列へ整形して返す。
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
   * 当該年の対局数に対する非損益文字色トーン区分を返す。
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
   * 当該年の平均着順オブジェクトを返す。
   * 年内の対局数が0回の場合は `null` を返す。
   * @returns {AverageRank|null} 平均着順または `null`
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 当該年の平均着順を表示用文字列として返す。
   * 1回以上の年は小数第2位固定・符号なし文字列、0回の年は `—` を返す。
   * @returns {string} 平均着順表示文字列
   */
  averageRankText() {
    return this.#averageRank !== null ? this.#averageRank.format() : '—';
  }

  /**
   * 当該年の平均着順に対する文字色トーン区分を返す。
   * 1回以上の年は `RULE-CMN-003` に従い中央値超過（4人 `2.51` 以上・3人 `2.01` 以上）を `negative`、それ以下を `positive` とし、0回の年（`—` 表示）は補助文字色 `zero` を返し、損益区分や未知区分はエラーを送出する。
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
   * 当該年の総スコア（実参加半荘最終pt合計）オブジェクトを返す。
   * 年別総スコアの符号・トーン付き表示に用いる。
   * @returns {PointValue} 年内の総スコア
   */
  totalPoints() {
    return this.#totalPoints;
  }

  /**
   * 場代を含まない当該年の単年合計P（`スコア換算分 + チップ換算分`）オブジェクトを返す。
   * 年別集計一覧の合計P表示および年別複合グラフの上下棒グラフ描画に用いる。
   * @returns {PointAmount} 単年合計P
   */
  balance() {
    return this.#balance;
  }

  /**
   * 期間先頭対象年からの場代を含まない累積合計Pオブジェクトを返す。
   * 年別複合グラフにおける期間内累積合計P推移の折れ線グラフ描画に用いる。
   * @returns {PointAmount} 期間内累積合計P
   */
  cumulativeBalance() {
    return this.#cumulativeBalance;
  }

  /**
   * 別の年別集計オブジェクトと対局年の新しい順（降順）で比較する。
   * 年別集計一覧の降順整列に用い、自身が新しい年であれば負数、同年であれば `0`、古い年であれば正数を返す。
   * @param {YearlyPlayerStat} other 比較対象の年別集計オブジェクト
   * @returns {number} 降順比較結果
   */
  compareByYearDesc(other) {
    if (!(other instanceof YearlyPlayerStat)) {
      throw new Error('比較対象は YearlyPlayerStat インスタンスである必要がある');
    }
    return other.year().localeCompare(this.#year);
  }

  /**
   * 別の年別集計オブジェクトと対局年の古い順（昇順）で比較する。
   * 年別複合グラフの時系列昇順整列に用い、自身が古い年であれば負数、同年であれば `0`、新しい年であれば正数を返す。
   * @param {YearlyPlayerStat} other 比較対象の年別集計オブジェクト
   * @returns {number} 昇順比較結果
   */
  compareByYearAsc(other) {
    if (!(other instanceof YearlyPlayerStat)) {
      throw new Error('比較対象は YearlyPlayerStat インスタンスである必要がある');
    }
    return this.#year.localeCompare(other.year());
  }
}
