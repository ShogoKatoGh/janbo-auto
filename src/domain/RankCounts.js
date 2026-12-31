import { GameFormat } from './GameFormat.js';
import { PercentageRate } from './PercentageRate.js';

/**
 * 対局セッションまたは通算集計における各着順（4人セット `1着〜4着` / 3人セット `1着〜3着`）の獲得回数を表す不変小粒クラスである。
 * 各順位獲得回数の非負整数制約、順位合計と参加半荘数の一致検証、複数対局合算、着順構成比・連対率の導出、および非損益書式整形を担う。
 */
export class RankCounts {
  /** @type {GameFormat} */
  #gameFormat;
  /** @type {number} */
  #first;
  /** @type {number} */
  #second;
  /** @type {number} */
  #third;
  /** @type {number} */
  #fourth;

  /**
   * 順位別獲得回数および任意の参加半荘数・対局形式から着順獲得回数オブジェクトを生成する。
   * 各順位の獲得回数が0以上の安全な整数であることを検証し、3人セットで非ゼロの4着が指定された場合はエラーを送出する。
   * @param {{
   *   gameFormat?: GameFormat|'FOUR_PLAYER'|'THREE_PLAYER',
   *   first?: number,
   *   second?: number,
   *   third?: number,
   *   fourth?: number,
   *   gamesPlayed?: number
   * }} [params] 順位別獲得回数と参加半荘数
   */
  constructor(params = {}) {
    if (params === null || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('着順獲得回数の定義はオブジェクトである必要がある');
    }
    const { first = 0, second = 0, third = 0, fourth = 0, gamesPlayed } = params;
    const format = GameFormat.resolveCompatibleFrom(params);
    if (format.isThreePlayer() && fourth !== 0) {
      throw new Error(`3人セットの着順獲得回数に4着は指定できない: ${String(fourth)}`);
    }
    const entries = [
      ['1着', first],
      ['2着', second],
      ['3着', third],
      ['4着', fourth],
    ];
    for (const [label, val] of entries) {
      if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0) {
        throw new Error(`${label}の獲得回数は0以上の整数である必要がある: ${String(val)}`);
      }
    }

    const f1 = Object.is(first, -0) ? 0 : first;
    const f2 = Object.is(second, -0) ? 0 : second;
    const f3 = Object.is(third, -0) ? 0 : third;
    const f4 = Object.is(fourth, -0) ? 0 : fourth;
    const total = f1 + f2 + f3 + f4;
    if (!Number.isSafeInteger(total)) {
      throw new Error('着順獲得回数の合計が安全な整数範囲を超過している');
    }

    this.#gameFormat = format;
    this.#first = f1;
    this.#second = f2;
    this.#third = f3;
    this.#fourth = f4;

    if (gamesPlayed !== undefined) {
      this.validateTotalGames(gamesPlayed);
    }

    Object.freeze(this);
  }

  /**
   * 対局形式区分を返す。
   * 4人セット・3人セットの順位構成確認および合算時の形式一致検証に用いる。
   * @returns {GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#gameFormat;
  }

  /**
   * 本着順獲得回数が対象とする最大順位番号（4人セット `4` / 3人セット `3`）を返す。
   * @returns {number} 最大順位番号
   */
  maxRank() {
    return this.#gameFormat.maxRank();
  }

  /**
   * 本着順獲得回数が対象とする順位番号（4人セット `1..4` / 3人セット `1..3`）を昇順で走査する反復子を返す。
   * @returns {Iterator<number>} 順位番号反復子
   */
  ranksIterable() {
    return this.#gameFormat.ranksIterable();
  }

  /**
   * 1着の獲得回数を返す。
   * 対局別成績の参照や同値比較に用いる。
   * @returns {number} 1着獲得回数
   */
  first() {
    return this.#first;
  }

  /**
   * 2着の獲得回数を返す。
   * 対局別成績の参照や同値比較に用いる。
   * @returns {number} 2着獲得回数
   */
  second() {
    return this.#second;
  }

  /**
   * 3着の獲得回数を返す。
   * 対局別成績の参照や同値比較に用いる。
   * @returns {number} 3着獲得回数
   */
  third() {
    return this.#third;
  }

  /**
   * 4着の獲得回数を返す。
   * 対局別成績の参照や同値比較に用いる。
   * @returns {number} 4着獲得回数
   */
  fourth() {
    return this.#fourth;
  }

  /**
   * 指定した順位番号（4人セット `1〜4` / 3人セット `1〜3`）の獲得回数を返す。
   * 対局形式の範囲外の順位番号が指定された場合は入力検証エラーを送出する。
   * @param {number} rank 順位番号
   * @returns {number} 該当順位の獲得回数
   */
  countOf(rank) {
    this.#gameFormat.validateRank(rank);
    if (rank === 1) return this.#first;
    if (rank === 2) return this.#second;
    if (rank === 3) return this.#third;
    return this.#fourth;
  }

  /**
   * 対象全順位の獲得回数合計を返す。
   * 参加半荘数との整合性検証に用いる。
   * @returns {number} 獲得回数合計
   */
  totalGames() {
    return this.#first + this.#second + this.#third + this.#fourth;
  }

  /**
   * 別の着順獲得回数オブジェクトと順位ごとの回数を合算した新しい着順獲得回数オブジェクトを返す。
   * 異なる対局形式の着順獲得回数は合算不可としてエラーを送出する。
   * @param {RankCounts} other 加算対象の着順獲得回数オブジェクト
   * @returns {RankCounts} 合算後の着順獲得回数オブジェクト
   */
  add(other) {
    if (!(other instanceof RankCounts)) {
      throw new Error('加算対象は RankCounts インスタンスである必要がある');
    }
    if (!this.#gameFormat.equals(other.gameFormat())) {
      throw new Error(
        `対局形式の異なる着順獲得回数は合算できない: ${this.#gameFormat.code()} vs ${other.gameFormat().code()}`
      );
    }
    return new RankCounts({
      gameFormat: this.#gameFormat,
      first: this.#first + other.first(),
      second: this.#second + other.second(),
      third: this.#third + other.third(),
      fourth: this.#fourth + other.fourth(),
    });
  }

  /**
   * 指定した順位番号（4人セット `1〜4` / 3人セット `1〜3`）の獲得回数を1回加算した新しい着順獲得回数オブジェクトを返す。
   * 半荘計算結果の順位番号をメンバー別成績へ累積集計するために用いる。
   * @param {number} rank 獲得した順位番号
   * @returns {RankCounts} 加算後の着順獲得回数オブジェクト
   */
  addRank(rank) {
    this.countOf(rank);
    return new RankCounts({
      gameFormat: this.#gameFormat,
      first: rank === 1 ? this.#first + 1 : this.#first,
      second: rank === 2 ? this.#second + 1 : this.#second,
      third: rank === 3 ? this.#third + 1 : this.#third,
      fourth: rank === 4 ? this.#fourth + 1 : this.#fourth,
    });
  }

  /**
   * 対象順位の獲得回数合計が指定された参加半荘数と一致することを検証する。
   * 参加半荘数が不正または合計と不一致の場合はデータ整合性エラーを送出して処理を停止する。
   * @param {number} gamesPlayed 参加半荘数（0以上の整数）
   */
  validateTotalGames(gamesPlayed) {
    if (typeof gamesPlayed !== 'number' || !Number.isSafeInteger(gamesPlayed) || gamesPlayed < 0) {
      throw new Error(`参加半荘数は0以上の整数である必要がある: ${String(gamesPlayed)}`);
    }
    const total = this.totalGames();
    if (total !== gamesPlayed) {
      throw new Error(
        `1着〜${this.#gameFormat.maxRank()}着の獲得回数合計が参加半荘数と一致しない: 合計=${total}, 参加半荘数=${gamesPlayed}`
      );
    }
  }

  /**
   * 指定した順位番号（4人セット `1〜4` / 3人セット `1〜3`）の獲得回数を参加半荘数で割った構成比（`各着順回数 ÷ 参加半荘数 × 100`）を0.1%単位の百分率として返す。
   * `gamesPlayed` 指定時は対象全順位合計との一致を検証し、参加半荘数が0戦または順位番号が範囲外の場合はエラーを送出する。
   * @param {number} rank 順位番号（4人セット `1〜4` / 3人セット `1〜3`）
   * @param {number} [gamesPlayed] 検証用の参加半荘数（1以上の整数）
   * @returns {PercentageRate} 0.1%単位の着順構成比
   */
  shareRateOf(rank, gamesPlayed) {
    const count = this.countOf(rank);
    if (gamesPlayed !== undefined) {
      this.validateTotalGames(gamesPlayed);
    }
    const total = this.totalGames();
    if (total < 1) {
      throw new Error('着順構成比算出の参加半荘数は1以上の整数である必要がある: 0');
    }
    return new PercentageRate({ numerator: count, denominator: total });
  }

  /**
   * 1着と2着の獲得回数合計を参加半荘数で割った連対率（`(1着回数 + 2着回数) ÷ 参加半荘数 × 100`）を0.1%単位の百分率オブジェクトとして返す。
   * `gamesPlayed` 指定時は対象全順位合計との一致を検証し、参加半荘数が0戦の場合は算出エラーを送出する。
   * @param {number} [gamesPlayed] 検証用の参加半荘数（1以上の整数）
   * @returns {PercentageRate} 0.1%単位の連対率
   */
  rentaiRate(gamesPlayed) {
    if (gamesPlayed !== undefined) {
      this.validateTotalGames(gamesPlayed);
    }
    const total = this.totalGames();
    if (total < 1) {
      throw new Error('連対率算出の参加半荘数は1以上の整数である必要がある: 0');
    }
    return new PercentageRate({ numerator: this.#first + this.#second, denominator: total });
  }

  /**
   * 非損益項目の表示規則に従い、指定順位（4人セット `1〜4` / 3人セット `1〜3`）の獲得回数を先頭符号なしの文字列へ整形して返す。
   * 既定では数値列のみを返し、`withUnit: true` 指定時は末尾に `回` を付与する。
   * @param {number} rank 順位番号（4人セット `1〜4` / 3人セット `1〜3`）
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 符号なしの獲得回数文字列
   */
  formatOf(rank, options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('着順獲得回数の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? false;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    const count = this.countOf(rank);
    return `${count}${withUnit ? '回' : ''}`;
  }

  /**
   * 非損益項目の表示区分値を検証し、指定順位（4人セット `1〜4` / 3人セット `1〜3`）の獲得回数に対する文字色トーン区分を返す。
   * 非損益区分 `unsigned` のみを受け付けて1回以上は `positive`、0回は `zero` を返し、損益区分や未知区分はエラーを送出する。
   * @param {number} rank 順位番号（4人セット `1〜4` / 3人セット `1〜3`）
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  displayToneOf(rank, kind = 'unsigned') {
    const count = this.countOf(rank);
    if (kind === 'signed') {
      throw new Error('着順獲得回数は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return count > 0 ? 'positive' : 'zero';
  }

  /**
   * 別の着順獲得回数オブジェクトと対局形式および全順位の回数が一致するかを判定する。
   * 集計結果の同値比較およびテスト検証に用いる。
   * @param {RankCounts} other 比較対象の着順獲得回数オブジェクト
   * @returns {boolean} 対局形式と全順位の回数が等しければ `true`
   */
  equals(other) {
    return (
      other instanceof RankCounts &&
      this.#gameFormat.equals(other.gameFormat()) &&
      this.#first === other.first() &&
      this.#second === other.second() &&
      this.#third === other.third() &&
      this.#fourth === other.fourth()
    );
  }
}
