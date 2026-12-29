import { AverageRank } from './AverageRank.js';
import { PercentageRate } from './PercentageRate.js';
import { PointValue } from './PointValue.js';
import { RankCounts } from './RankCounts.js';
import { YenAmount } from './YenAmount.js';

/**
 * 通算成績ランキングにおける1プレイヤー分の集計結果を表す不変結果クラスである。
 * 順位番号・プレイヤー識別情報・規定半荘数を満たす通算7指標の保持、決定論的タイブレーク比較、および指標別の書式・表示トーン整形を担う。
 */
export class PlayerRankingEntry {
  /** @type {number} */
  #rank;
  /** @type {string} */
  #playerId;
  /** @type {string} */
  #playerName;
  /** @type {boolean} */
  #isSelf;
  /** @type {number} */
  #registrationIndex;
  /** @type {number} */
  #gamesPlayed;
  /** @type {YenAmount} */
  #netProfit;
  /** @type {PointValue} */
  #totalPoints;
  /** @type {AverageRank} */
  #averageRank;
  /** @type {RankCounts} */
  #rankCounts;
  /** @type {PercentageRate} */
  #topRate;
  /** @type {PercentageRate} */
  #rentaiRate;
  /** @type {PercentageRate} */
  #lastAvoidanceRate;

  /**
   * プレイヤー1人分の通算成績ランキング項目を検証してオブジェクトを生成する。
   * 参加半荘数1戦以上、着順獲得回数合計と参加半荘数の一致、平均着順1.00〜4.00、および各率0.0%〜100.0%と着順獲得回数からの導出整合性を検証する。
   * @param {{
   *   rank: number,
   *   playerId: string,
   *   playerName: string,
   *   isSelf?: boolean,
   *   registrationIndex: number,
   *   gamesPlayed: number,
   *   netProfit: number|YenAmount,
   *   totalPoints: number|PointValue,
   *   averageRank: number|AverageRank,
   *   rankCounts: RankCounts|{ first?: number, second?: number, third?: number, fourth?: number },
   *   topRate?: number|PercentageRate,
   *   rentaiRate?: number|PercentageRate,
   *   lastAvoidanceRate?: number|PercentageRate
   * }} params ランキング1件の定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('ランキング明細の定義はオブジェクトである必要がある');
    }
    const {
      rank,
      playerId,
      playerName,
      isSelf = false,
      registrationIndex,
      gamesPlayed,
      netProfit,
      totalPoints,
      averageRank,
      rankCounts,
      topRate,
      rentaiRate,
      lastAvoidanceRate,
    } = params;

    if (typeof rank !== 'number' || !Number.isSafeInteger(rank) || rank < 1) {
      throw new Error(`ランキング順位番号は1以上の整数である必要がある: ${String(rank)}`);
    }
    if (typeof playerId !== 'string' || playerId.trim().length === 0) {
      throw new Error('ランキング明細のプレイヤーIDは非空文字列である必要がある');
    }
    if (typeof playerName !== 'string' || playerName.trim().length === 0) {
      throw new Error('ランキング明細のプレイヤー名は非空文字列である必要がある');
    }
    if (typeof isSelf !== 'boolean') {
      throw new Error(`自分プレイヤー該当区分は真偽値である必要がある: ${String(isSelf)}`);
    }
    if (
      typeof registrationIndex !== 'number' ||
      !Number.isSafeInteger(registrationIndex) ||
      registrationIndex < 0
    ) {
      throw new Error(`プレイヤー台帳登録順インデックスは0以上の整数である必要がある: ${String(registrationIndex)}`);
    }
    if (typeof gamesPlayed !== 'number' || !Number.isSafeInteger(gamesPlayed) || gamesPlayed < 1) {
      throw new Error(`ランキング対象の参加半荘数は1以上の整数である必要がある: ${String(gamesPlayed)}`);
    }

    const parsedNetProfit = netProfit instanceof YenAmount ? netProfit : new YenAmount(netProfit);
    const parsedTotalPoints = totalPoints instanceof PointValue ? totalPoints : new PointValue(totalPoints);
    const parsedAverageRank = averageRank instanceof AverageRank ? averageRank : new AverageRank(averageRank);
    const parsedRankCounts = rankCounts instanceof RankCounts ? rankCounts : new RankCounts(rankCounts);
    parsedRankCounts.validateTotalGames(gamesPlayed);

    const derivedTopRate = parsedRankCounts.topRate(gamesPlayed);
    const derivedRentaiRate = parsedRankCounts.rentaiRate(gamesPlayed);
    const derivedLastAvoidanceRate = parsedRankCounts.lastAvoidanceRate(gamesPlayed);

    const resolvedTopRate =
      topRate === undefined
        ? derivedTopRate
        : topRate instanceof PercentageRate
          ? topRate
          : new PercentageRate(topRate);
    const resolvedRentaiRate =
      rentaiRate === undefined
        ? derivedRentaiRate
        : rentaiRate instanceof PercentageRate
          ? rentaiRate
          : new PercentageRate(rentaiRate);
    const resolvedLastAvoidanceRate =
      lastAvoidanceRate === undefined
        ? derivedLastAvoidanceRate
        : lastAvoidanceRate instanceof PercentageRate
          ? lastAvoidanceRate
          : new PercentageRate(lastAvoidanceRate);

    if (!resolvedTopRate.equals(derivedTopRate)) {
      throw new Error(
        `トップ率が1着獲得回数と整合しない: 指定=${resolvedTopRate.format()}, 期待=${derivedTopRate.format()}`
      );
    }
    if (!resolvedRentaiRate.equals(derivedRentaiRate)) {
      throw new Error(
        `連対率が1着・2着獲得回数と整合しない: 指定=${resolvedRentaiRate.format()}, 期待=${derivedRentaiRate.format()}`
      );
    }
    if (!resolvedLastAvoidanceRate.equals(derivedLastAvoidanceRate)) {
      throw new Error(
        `ラス回避率が4着獲得回数と整合しない: 指定=${resolvedLastAvoidanceRate.format()}, 期待=${derivedLastAvoidanceRate.format()}`
      );
    }

    this.#rank = rank;
    this.#playerId = playerId.trim();
    this.#playerName = playerName.trim();
    this.#isSelf = isSelf;
    this.#registrationIndex = registrationIndex;
    this.#gamesPlayed = gamesPlayed;
    this.#netProfit = parsedNetProfit;
    this.#totalPoints = parsedTotalPoints;
    this.#averageRank = parsedAverageRank;
    this.#rankCounts = parsedRankCounts;
    this.#topRate = resolvedTopRate;
    this.#rentaiRate = resolvedRentaiRate;
    this.#lastAvoidanceRate = resolvedLastAvoidanceRate;
    Object.freeze(this);
  }

  /**
   * 選択指標における最上位順位番号（1始まり）を返す。
   * 同値プレイヤーへの同一順位番号表示に用いる。
   * @returns {number} 順位番号
   */
  rank() {
    return this.#rank;
  }

  /**
   * プレイヤー識別子を返す。
   * プレイヤー行選択からプレイヤー通算詳細画面 `00700` へ遷移する対象特定に用いる。
   * @returns {string} プレイヤーID
   */
  playerId() {
    return this.#playerId;
  }

  /**
   * プレイヤー名を返す。
   * ランキング一覧のプレイヤー識別表示に用いる。
   * @returns {string} プレイヤー名
   */
  playerName() {
    return this.#playerName;
  }

  /**
   * 当該プレイヤーが「自分」に設定されているかを返す。
   * ランキング行での「自分」テキスト識別併記の判定に用いる。
   * @returns {boolean} 自分プレイヤーであれば `true`
   */
  isSelf() {
    return this.#isSelf;
  }

  /**
   * プレイヤー台帳ストアにおける登録順インデックス（0始まり）を返す。
   * 全成績指標が同値となった際の最終タイブレーク判定に用いる。
   * @returns {number} 台帳登録順インデックス
   */
  registrationIndex() {
    return this.#registrationIndex;
  }

  /**
   * 対象対局セッション群における実参加半荘数（抜け番除外）を返す。
   * 規定半荘数フィルタ検証および参加半荘数表示・整列に用いる。
   * @returns {number} 参加半荘数
   */
  gamesPlayed() {
    return this.#gamesPlayed;
  }

  /**
   * 対象対局セッション群における通算実質収支オブジェクトを返す。
   * 実質収支ランキング整列および符号・文字色付き金額表示に用いる。
   * @returns {YenAmount} 通算実質収支
   */
  netProfit() {
    return this.#netProfit;
  }

  /**
   * 対象対局セッション群の実参加半荘における通算合計ポイントオブジェクトを返す。
   * 合計ptランキング整列・第1タイブレーク比較およびポイント表示に用いる。
   * @returns {PointValue} 通算合計pt
   */
  totalPoints() {
    return this.#totalPoints;
  }

  /**
   * 対象対局セッション群の実参加半荘における通算平均着順オブジェクトを返す。
   * 平均着順昇順ランキング・第2タイブレーク比較および小数第2位固定表示に用いる。
   * @returns {AverageRank} 通算平均着順
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 対象対局セッション群の実参加半荘における1着〜4着の通算獲得回数オブジェクトを返す。
   * 着順内訳および各率の整合確認に用いる。
   * @returns {RankCounts} 通算着順獲得回数
   */
  rankCounts() {
    return this.#rankCounts;
  }

  /**
   * 対象対局セッション群の実参加半荘におけるトップ率オブジェクトを返す。
   * トップ率ランキング整列および0.1%単位表示に用いる。
   * @returns {PercentageRate} トップ率
   */
  topRate() {
    return this.#topRate;
  }

  /**
   * 対象対局セッション群の実参加半荘における連対率オブジェクトを返す。
   * 連対率ランキング整列および0.1%単位表示に用いる。
   * @returns {PercentageRate} 連対率
   */
  rentaiRate() {
    return this.#rentaiRate;
  }

  /**
   * 対象対局セッション群の実参加半荘におけるラス回避率オブジェクトを返す。
   * ラス回避率ランキング整列および0.1%単位表示に用いる。
   * @returns {PercentageRate} ラス回避率
   */
  lastAvoidanceRate() {
    return this.#lastAvoidanceRate;
  }

  /**
   * 指定されたランキング指標の表示値のみで別のランキング明細と順位比較を行う。
   * `平均着順` は表示値の昇順、他6指標は表示値の降順で比較し、自身が上位なら負数、同値なら `0`、下位なら正数を返す。
   * @param {PlayerRankingEntry} other 比較対象のランキング明細
   * @param {'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'} metric ランキング指標区分
   * @returns {number} 表示値の比較結果
   */
  comparePrimaryMetric(other, metric) {
    if (!(other instanceof PlayerRankingEntry)) {
      throw new Error('比較対象は PlayerRankingEntry インスタンスである必要がある');
    }
    if (metric === 'netProfit') {
      return other.netProfit().compareTo(this.#netProfit);
    }
    if (metric === 'totalPoints') {
      return other.totalPoints().compareTo(this.#totalPoints);
    }
    if (metric === 'averageRank') {
      return this.#averageRank.compareTo(other.averageRank());
    }
    if (metric === 'topRate') {
      return other.topRate().compareTo(this.#topRate);
    }
    if (metric === 'rentaiRate') {
      return other.rentaiRate().compareTo(this.#rentaiRate);
    }
    if (metric === 'lastAvoidanceRate') {
      return other.lastAvoidanceRate().compareTo(this.#lastAvoidanceRate);
    }
    if (metric === 'gamesPlayed') {
      return other.gamesPlayed() - this.#gamesPlayed;
    }
    throw new Error(`未定義のランキング指標区分である: ${String(metric)}`);
  }

  /**
   * 選択指標の表示値と決定論的タイブレーク規則（合計pt降順 → 平均着順昇順 → 参加半荘数降順 → 台帳登録順昇順）で別の明細と整列比較を行う。
   * 通算成績ランキング一覧の行表示順を一意に決定するために用いる。
   * @param {PlayerRankingEntry} other 比較対象のランキング明細
   * @param {'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'} metric ランキング指標区分
   * @returns {number} 整列比較結果
   */
  compareForRanking(other, metric) {
    const primaryDiff = this.comparePrimaryMetric(other, metric);
    if (primaryDiff !== 0) {
      return primaryDiff;
    }
    const pointDiff = other.totalPoints().compareTo(this.#totalPoints);
    if (pointDiff !== 0) {
      return pointDiff;
    }
    const avgRankDiff = this.#averageRank.compareTo(other.averageRank());
    if (avgRankDiff !== 0) {
      return avgRankDiff;
    }
    const gamesDiff = other.gamesPlayed() - this.#gamesPlayed;
    if (gamesDiff !== 0) {
      return gamesDiff;
    }
    return this.#registrationIndex - other.registrationIndex();
  }

  /**
   * 確定した最上位順位番号を設定した新しいランキング明細オブジェクトを返す。
   * 整列後の同値順位番号付与に用いる。
   * @param {number} nextRank 設定する順位番号（1以上の整数）
   * @returns {PlayerRankingEntry} 順位更新後のランキング明細
   */
  withRank(nextRank) {
    return new PlayerRankingEntry({
      rank: nextRank,
      playerId: this.#playerId,
      playerName: this.#playerName,
      isSelf: this.#isSelf,
      registrationIndex: this.#registrationIndex,
      gamesPlayed: this.#gamesPlayed,
      netProfit: this.#netProfit,
      totalPoints: this.#totalPoints,
      averageRank: this.#averageRank,
      rankCounts: this.#rankCounts,
      topRate: this.#topRate,
      rentaiRate: this.#rentaiRate,
      lastAvoidanceRate: this.#lastAvoidanceRate,
    });
  }

  /**
   * 指定されたランキング指標の値を損益符号・小数桁数・単位の表示規則に従って文字列へ整形して返す。
   * 選択指標の強調表示および一覧列の共通書式出力に用いる。
   * @param {'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'} metric ランキング指標区分
   * @param {{ withUnit?: boolean }} [options] 単位付与オプション
   * @returns {string} 整形済み指標文字列
   */
  formatMetric(metric, options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('指標書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? true;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    if (metric === 'netProfit') {
      return this.#netProfit.format({ signed: true, withUnit });
    }
    if (metric === 'totalPoints') {
      const text = this.#totalPoints.format({ signed: true });
      return withUnit ? `${text}pt` : text;
    }
    if (metric === 'averageRank') {
      return this.#averageRank.format();
    }
    if (metric === 'topRate') {
      return this.#topRate.format({ withUnit });
    }
    if (metric === 'rentaiRate') {
      return this.#rentaiRate.format({ withUnit });
    }
    if (metric === 'lastAvoidanceRate') {
      return this.#lastAvoidanceRate.format({ withUnit });
    }
    if (metric === 'gamesPlayed') {
      return withUnit ? `${this.#gamesPlayed}戦` : String(this.#gamesPlayed);
    }
    throw new Error(`未定義のランキング指標区分である: ${String(metric)}`);
  }

  /**
   * 指定されたランキング指標の文字色トーン区分を返す。
   * 損益指標は正負ゼロ、非損益指標は標準文字色とし、ランキング一覧のトーン描画に用いる。
   * @param {'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'} metric ランキング指標区分
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  metricTone(metric) {
    if (metric === 'netProfit') {
      return this.#netProfit.displayTone('signed');
    }
    if (metric === 'totalPoints') {
      return this.#totalPoints.displayTone('signed');
    }
    if (metric === 'averageRank') {
      return this.#averageRank.displayTone('unsigned');
    }
    if (metric === 'topRate') {
      return this.#topRate.displayTone('unsigned');
    }
    if (metric === 'rentaiRate') {
      return this.#rentaiRate.displayTone('unsigned');
    }
    if (metric === 'lastAvoidanceRate') {
      return this.#lastAvoidanceRate.displayTone('unsigned');
    }
    if (metric === 'gamesPlayed') {
      return this.#gamesPlayed > 0 ? 'positive' : 'zero';
    }
    throw new Error(`未定義のランキング指標区分である: ${String(metric)}`);
  }
}
