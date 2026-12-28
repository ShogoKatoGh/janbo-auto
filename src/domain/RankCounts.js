/**
 * 対局セッション内の1着〜4着の獲得回数を表す不変小粒クラスである。
 * 各順位獲得回数の非負整数制約、4順位合計と参加半荘数の一致検証、非損益項目の符号なし書式整形、および文字色トーン判定を担う。
 */
export class RankCounts {
  /** @type {number} */
  #first;
  /** @type {number} */
  #second;
  /** @type {number} */
  #third;
  /** @type {number} */
  #fourth;

  /**
   * 1着〜4着の獲得回数および任意の参加半荘数から着順獲得回数オブジェクトを生成する。
   * 各順位の獲得回数が0以上の安全な整数であることを検証し、`gamesPlayed` 指定時は4順位合計との一致を検証する。
   * @param {{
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
   * 指定した順位番号（1〜4）の獲得回数を返す。
   * 1〜4以外の順位番号が指定された場合は入力検証エラーを送出する。
   * @param {1|2|3|4} rank 順位番号（1〜4）
   * @returns {number} 該当順位の獲得回数
   */
  countOf(rank) {
    if (rank === 1) return this.#first;
    if (rank === 2) return this.#second;
    if (rank === 3) return this.#third;
    if (rank === 4) return this.#fourth;
    throw new Error(`順位番号は1〜4の整数である必要がある: ${String(rank)}`);
  }

  /**
   * 1着〜4着の獲得回数合計を返す。
   * 参加半荘数との整合性検証に用いる。
   * @returns {number} 4順位の獲得回数合計
   */
  totalGames() {
    return this.#first + this.#second + this.#third + this.#fourth;
  }

  /**
   * 指定した順位番号（1〜4）の獲得回数を1回加算した新しい着順獲得回数オブジェクトを返す。
   * 半荘計算結果の順位番号をメンバー別成績へ累積集計するために用いる。
   * @param {1|2|3|4} rank 獲得した順位番号（1〜4）
   * @returns {RankCounts} 加算後の着順獲得回数オブジェクト
   */
  addRank(rank) {
    this.countOf(rank);
    return new RankCounts({
      first: rank === 1 ? this.#first + 1 : this.#first,
      second: rank === 2 ? this.#second + 1 : this.#second,
      third: rank === 3 ? this.#third + 1 : this.#third,
      fourth: rank === 4 ? this.#fourth + 1 : this.#fourth,
    });
  }

  /**
   * 1着〜4着の獲得回数合計が指定された参加半荘数と一致することを検証する。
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
        `1着〜4着の獲得回数合計が参加半荘数と一致しない: 合計=${total}, 参加半荘数=${gamesPlayed}`
      );
    }
  }

  /**
   * 非損益項目の表示規則に従い、指定順位（1〜4）の獲得回数を先頭符号なしの文字列へ整形して返す。
   * `withUnit: true` 指定時は末尾に `回` を付与する。
   * @param {1|2|3|4} rank 順位番号（1〜4）
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 符号なしの獲得回数文字列
   */
  formatOf(rank, options = {}) {
    if (options === null || typeof options !== 'object') {
      throw new Error('着順獲得回数の書式オプションはオブジェクトである必要がある');
    }
    const count = this.countOf(rank);
    const suffix = options.withUnit ? '回' : '';
    return `${count}${suffix}`;
  }

  /**
   * 非損益項目の表示区分値を検証し、指定順位（1〜4）の獲得回数に対する文字色トーン区分を返す。
   * 非損益区分 `unsigned` のみを受け付けて1回以上は `positive`、0回は `zero` を返し、損益区分や未知区分はエラーを送出する。
   * @param {1|2|3|4} rank 順位番号（1〜4）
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
   * 別の着順獲得回数オブジェクトと1着〜4着すべての回数が一致するかを判定する。
   * 集計結果の同値比較およびテスト検証に用いる。
   * @param {RankCounts} other 比較対象の着順獲得回数オブジェクト
   * @returns {boolean} 全順位の回数が等しければ `true`
   */
  equals(other) {
    return (
      other instanceof RankCounts &&
      this.#first === other.first() &&
      this.#second === other.second() &&
      this.#third === other.third() &&
      this.#fourth === other.fourth()
    );
  }
}
