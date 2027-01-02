import { AverageRank } from './AverageRank.js';
import { EffectiveRank } from './EffectiveRank.js';
import { FreeSessionList } from './FreeSessionList.js';
import { GameFormat } from './GameFormat.js';
import { MonthlyPlayerStat } from './MonthlyPlayerStat.js';
import { MonthlyPlayerStatList } from './MonthlyPlayerStatList.js';
import { PercentageRate } from './PercentageRate.js';
import { PointAmount } from './PointAmount.js';
import { PointValue } from './PointValue.js';
import { RankCounts } from './RankCounts.js';
import { YearlyPlayerStat } from './YearlyPlayerStat.js';
import { YearlyPlayerStatList } from './YearlyPlayerStatList.js';

/**
 * 通算成績画面（`00600`）で表示するフリー雀荘モードの卓人数別（4人フリー / 3人フリー）通算成績を集約保持する不変結果クラスである。
 * 卓人数分離、着順回数・構成比・連対率・平均着順・総チップ・総スコア・対局数・総ゲーム代・期間内純収支合計、および年別・月別純収支推移一覧を一括算出・整合検証する（`RULE-FREE-007`）。
 */
export class FreeCareerDetail {
  /** @type {4|3} */
  #tablePlayerCount;
  /** @type {GameFormat} */
  #gameFormat;
  /** @type {number} */
  #sessionsPlayed;
  /** @type {number} */
  #gamesPlayed;
  /** @type {PointValue} */
  #totalPoints;
  /** @type {number} */
  #totalChips;
  /** @type {PointAmount} */
  #totalGameFee;
  /** @type {PointAmount} */
  #totalBalance;
  /** @type {AverageRank|null} */
  #averageRank;
  /** @type {RankCounts} */
  #rankCounts;
  /** @type {Map<number, PercentageRate|null>} */
  #rankShareRates;
  /** @type {PercentageRate|null} */
  #rentaiRate;
  /** @type {MonthlyPlayerStatList} */
  #monthlyStats;
  /** @type {YearlyPlayerStatList} */
  #yearlyStats;

  /**
   * 絞り込み済みのフリー対局セッション一覧、または構築済み集計値からフリー通算成績オブジェクトを生成する。
   * 未定義の卓人数、異なる卓人数のセッション混在、着順回数合計と対局数の不一致、および年別・月別の純収支合計不一致を検知した場合はエラーを送出する。
   * @param {{
   *   tablePlayerCount: 4|3,
   *   sessions?: FreeSessionList,
   *   sessionsPlayed?: number,
   *   gamesPlayed?: number,
   *   totalPoints?: number|PointValue,
   *   totalChips?: number,
   *   totalGameFee?: number|PointAmount,
   *   totalBalance?: number|PointAmount,
   *   averageRank?: number|AverageRank|null,
   *   rankCounts?: RankCounts|{ first?: number, second?: number, third?: number, fourth?: number },
   *   monthlyStats?: MonthlyPlayerStatList,
   *   yearlyStats?: YearlyPlayerStatList
   * }} params フリー通算成績集計パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー通算成績の生成パラメータはオブジェクトである必要がある');
    }
    const { tablePlayerCount } = params;
    if (
      typeof tablePlayerCount !== 'number' ||
      !Number.isSafeInteger(tablePlayerCount) ||
      (tablePlayerCount !== 4 && tablePlayerCount !== 3)
    ) {
      throw new Error(`未定義のフリー卓人数区分である: ${String(tablePlayerCount)}`);
    }
    const format = tablePlayerCount === 4 ? GameFormat.FOUR_PLAYER : GameFormat.THREE_PLAYER;

    let resolvedSessionsPlayed;
    let resolvedGamesPlayed;
    let resolvedTotalPoints;
    let resolvedTotalChips;
    let resolvedTotalGameFee;
    let resolvedTotalBalance;
    let resolvedAverageRank;
    let resolvedRankCounts;
    let resolvedMonthlyStats;
    let resolvedYearlyStats;

    if (params.sessions !== undefined) {
      const { sessions } = params;
      if (!(sessions instanceof FreeSessionList)) {
        throw new Error('フリー通算成績集計の対象セッション一覧は FreeSessionList インスタンスである必要がある');
      }

      const orderedSessions = [];
      for (const session of sessions) {
        if (session.tablePlayerCount() !== tablePlayerCount) {
          throw new Error(
            `フリー通算成績集計に異なる卓人数のセッションが混在している: 期待=${tablePlayerCount}人, 実際=${session.tablePlayerCount()}人`
          );
        }
        orderedSessions.push(session);
      }
      orderedSessions.sort((a, b) => a.gameDate().compareTo(b.gameDate()));

      let sessionsPlayed = 0;
      let gamesPlayed = 0;
      let totalPoints = new PointValue(0);
      let totalChips = 0;
      let totalGameFee = new PointAmount(0, { nonNegative: true, label: '総ゲーム代' });
      let totalBalance = new PointAmount(0);
      let effectiveRankSum = new EffectiveRank(0);
      let rankCounts = new RankCounts({ gameFormat: format });

      /** @type {Map<string, {
       *   yearMonth: string,
       *   sessionsPlayed: number,
       *   gamesPlayed: number,
       *   effectiveRankSum: EffectiveRank,
       *   totalPoints: PointValue,
       *   balance: PointAmount
       * }>} */
      const monthlyBuckets = new Map();
      /** @type {Map<string, {
       *   year: string,
       *   sessionsPlayed: number,
       *   gamesPlayed: number,
       *   effectiveRankSum: EffectiveRank,
       *   totalPoints: PointValue,
       *   balance: PointAmount
       * }>} */
      const yearlyBuckets = new Map();

      for (const session of orderedSessions) {
        const settlement = session.settle();
        const sessionNetBalance = settlement.netBalance();

        sessionsPlayed += 1;
        gamesPlayed += settlement.gameCount();
        totalPoints = totalPoints.add(settlement.totalPoints());
        totalChips += settlement.chipDelta();
        totalGameFee = totalGameFee.add(settlement.appliedTotalFee());
        totalBalance = totalBalance.add(sessionNetBalance);
        effectiveRankSum = effectiveRankSum.add(settlement.effectiveRankSum());
        rankCounts = rankCounts.add(settlement.rankCounts());

        const yearMonth = session.gameDate().toYearMonthString();
        let mBucket = monthlyBuckets.get(yearMonth);
        if (!mBucket) {
          mBucket = {
            yearMonth,
            sessionsPlayed: 0,
            gamesPlayed: 0,
            effectiveRankSum: new EffectiveRank(0),
            totalPoints: new PointValue(0),
            balance: new PointAmount(0),
          };
          monthlyBuckets.set(yearMonth, mBucket);
        }
        mBucket.sessionsPlayed += 1;
        mBucket.gamesPlayed += settlement.gameCount();
        mBucket.effectiveRankSum = mBucket.effectiveRankSum.add(settlement.effectiveRankSum());
        mBucket.totalPoints = mBucket.totalPoints.add(settlement.totalPoints());
        mBucket.balance = mBucket.balance.add(sessionNetBalance);

        const year = yearMonth.slice(0, 4);
        let yBucket = yearlyBuckets.get(year);
        if (!yBucket) {
          yBucket = {
            year,
            sessionsPlayed: 0,
            gamesPlayed: 0,
            effectiveRankSum: new EffectiveRank(0),
            totalPoints: new PointValue(0),
            balance: new PointAmount(0),
          };
          yearlyBuckets.set(year, yBucket);
        }
        yBucket.sessionsPlayed += 1;
        yBucket.gamesPlayed += settlement.gameCount();
        yBucket.effectiveRankSum = yBucket.effectiveRankSum.add(settlement.effectiveRankSum());
        yBucket.totalPoints = yBucket.totalPoints.add(settlement.totalPoints());
        yBucket.balance = yBucket.balance.add(sessionNetBalance);
      }

      const sortedMonthBuckets = [...monthlyBuckets.values()].sort((a, b) =>
        a.yearMonth.localeCompare(b.yearMonth)
      );
      const monthlyItems = [];
      let runningMonthCum = new PointAmount(0);
      for (const mBucket of sortedMonthBuckets) {
        runningMonthCum = runningMonthCum.add(mBucket.balance);
        const monthlyAvgRank =
          mBucket.gamesPlayed >= 1
            ? mBucket.effectiveRankSum.toAverageRank(mBucket.gamesPlayed, format)
            : null;
        monthlyItems.push(
          new MonthlyPlayerStat({
            yearMonth: mBucket.yearMonth,
            gameFormat: format,
            sessionsPlayed: mBucket.sessionsPlayed,
            gamesPlayed: mBucket.gamesPlayed,
            averageRank: monthlyAvgRank,
            totalPoints: mBucket.totalPoints,
            balance: mBucket.balance,
            cumulativeBalance: runningMonthCum,
          })
        );
      }

      const sortedYearBuckets = [...yearlyBuckets.values()].sort((a, b) => a.year.localeCompare(b.year));
      const yearlyItems = [];
      let runningYearCum = new PointAmount(0);
      for (const yBucket of sortedYearBuckets) {
        runningYearCum = runningYearCum.add(yBucket.balance);
        const yearlyAvgRank =
          yBucket.gamesPlayed >= 1
            ? yBucket.effectiveRankSum.toAverageRank(yBucket.gamesPlayed, format)
            : null;
        yearlyItems.push(
          new YearlyPlayerStat({
            year: yBucket.year,
            gameFormat: format,
            sessionsPlayed: yBucket.sessionsPlayed,
            gamesPlayed: yBucket.gamesPlayed,
            averageRank: yearlyAvgRank,
            totalPoints: yBucket.totalPoints,
            balance: yBucket.balance,
            cumulativeBalance: runningYearCum,
          })
        );
      }

      resolvedSessionsPlayed = sessionsPlayed;
      resolvedGamesPlayed = gamesPlayed;
      resolvedTotalPoints = totalPoints;
      resolvedTotalChips = totalChips;
      resolvedTotalGameFee = totalGameFee;
      resolvedTotalBalance = totalBalance;
      resolvedAverageRank =
        gamesPlayed >= 1 ? effectiveRankSum.toAverageRank(gamesPlayed, format) : null;
      resolvedRankCounts = rankCounts;
      resolvedMonthlyStats = new MonthlyPlayerStatList(monthlyItems, {
        expectedTotalBalance: totalBalance,
      });
      resolvedYearlyStats = new YearlyPlayerStatList(yearlyItems, {
        expectedTotalBalance: totalBalance,
      });
    } else {
      resolvedSessionsPlayed = params.sessionsPlayed ?? 0;
      resolvedGamesPlayed = params.gamesPlayed ?? 0;
      resolvedTotalPoints = params.totalPoints ?? 0;
      resolvedTotalChips = params.totalChips ?? 0;
      resolvedTotalGameFee = params.totalGameFee ?? 0;
      resolvedTotalBalance = params.totalBalance ?? 0;
      resolvedAverageRank = params.averageRank ?? null;
      resolvedRankCounts = params.rankCounts ?? new RankCounts({ gameFormat: format });
      resolvedMonthlyStats = params.monthlyStats ?? new MonthlyPlayerStatList();
      resolvedYearlyStats = params.yearlyStats ?? new YearlyPlayerStatList();
    }

    if (
      typeof resolvedSessionsPlayed !== 'number' ||
      !Number.isSafeInteger(resolvedSessionsPlayed) ||
      resolvedSessionsPlayed < 0
    ) {
      throw new Error(`参加フリー対局数は0以上の整数である必要がある: ${String(resolvedSessionsPlayed)}`);
    }
    if (
      typeof resolvedGamesPlayed !== 'number' ||
      !Number.isSafeInteger(resolvedGamesPlayed) ||
      resolvedGamesPlayed < 0
    ) {
      throw new Error(`対局数は0以上の整数である必要がある: ${String(resolvedGamesPlayed)}`);
    }
    if (typeof resolvedTotalChips !== 'number' || !Number.isSafeInteger(resolvedTotalChips)) {
      throw new Error(`総チップは1枚単位の整数である必要がある: ${String(resolvedTotalChips)}`);
    }

    const parsedTotalPoints =
      resolvedTotalPoints instanceof PointValue ? resolvedTotalPoints : new PointValue(resolvedTotalPoints);
    const parsedTotalGameFee =
      resolvedTotalGameFee instanceof PointAmount
        ? new PointAmount(resolvedTotalGameFee.value(), { nonNegative: true, label: '総ゲーム代' })
        : new PointAmount(resolvedTotalGameFee, { nonNegative: true, label: '総ゲーム代' });
    const parsedTotalBalance =
      resolvedTotalBalance instanceof PointAmount
        ? resolvedTotalBalance
        : new PointAmount(resolvedTotalBalance, { label: '期間内純収支合計' });

    let parsedRankCounts;
    if (resolvedRankCounts instanceof RankCounts) {
      if (!resolvedRankCounts.gameFormat().equals(format)) {
        throw new Error(
          `着順獲得回数の卓人数がフリー通算成績と一致しない: 期待=${tablePlayerCount}人, 実際=${resolvedRankCounts.gameFormat().tableSize()}人`
        );
      }
      parsedRankCounts = resolvedRankCounts;
    } else {
      parsedRankCounts = new RankCounts({ ...resolvedRankCounts, gameFormat: format });
    }
    parsedRankCounts.validateTotalGames(resolvedGamesPlayed);

    let parsedAverageRank = null;
    /** @type {Map<number, PercentageRate|null>} */
    const shareRateMap = new Map();
    let derivedRentaiRate = null;

    if (resolvedGamesPlayed === 0) {
      if (resolvedAverageRank !== null && resolvedAverageRank !== undefined) {
        throw new Error('対局数が0回のとき平均着順は指定できない');
      }
      if (!parsedTotalPoints.isZero()) {
        throw new Error(`対局数が0回のとき総スコアは0である必要がある: ${parsedTotalPoints.value()}`);
      }
      for (const rank of format.ranksIterable()) {
        shareRateMap.set(rank, null);
      }
    } else {
      if (resolvedAverageRank === null || resolvedAverageRank === undefined) {
        throw new Error('対局数が1回以上のとき平均着順が必須である');
      }
      parsedAverageRank =
        resolvedAverageRank instanceof AverageRank
          ? new AverageRank(resolvedAverageRank.hundredths(), {
              unit: 'hundredths',
              gameFormat: format,
            })
          : new AverageRank(resolvedAverageRank, { gameFormat: format });
      for (const rank of format.ranksIterable()) {
        shareRateMap.set(rank, parsedRankCounts.shareRateOf(rank, resolvedGamesPlayed));
      }
      derivedRentaiRate = parsedRankCounts.rentaiRate(resolvedGamesPlayed);
    }

    if (!(resolvedMonthlyStats instanceof MonthlyPlayerStatList)) {
      throw new Error('月別集計は MonthlyPlayerStatList インスタンスである必要がある');
    }
    if (resolvedSessionsPlayed === 0 && !resolvedMonthlyStats.isEmpty()) {
      throw new Error('フリー対局数が0件のとき月別集計は空である必要がある');
    }
    resolvedMonthlyStats.validateTotalBalance(parsedTotalBalance);

    if (!(resolvedYearlyStats instanceof YearlyPlayerStatList)) {
      throw new Error('年別集計は YearlyPlayerStatList インスタンスである必要がある');
    }
    if (resolvedSessionsPlayed === 0 && !resolvedYearlyStats.isEmpty()) {
      throw new Error('フリー対局数が0件のとき年別集計は空である必要がある');
    }
    resolvedYearlyStats.validateTotalBalance(parsedTotalBalance);
    resolvedMonthlyStats.validateMatchesYearlyStats(resolvedYearlyStats);

    this.#tablePlayerCount = tablePlayerCount;
    this.#gameFormat = format;
    this.#sessionsPlayed = resolvedSessionsPlayed;
    this.#gamesPlayed = Object.is(resolvedGamesPlayed, -0) ? 0 : resolvedGamesPlayed;
    this.#totalPoints = parsedTotalPoints;
    this.#totalChips = Object.is(resolvedTotalChips, -0) ? 0 : resolvedTotalChips;
    this.#totalGameFee = parsedTotalGameFee;
    this.#totalBalance = parsedTotalBalance;
    this.#averageRank = parsedAverageRank;
    this.#rankCounts = parsedRankCounts;
    this.#rankShareRates = shareRateMap;
    this.#rentaiRate = derivedRentaiRate;
    this.#monthlyStats = resolvedMonthlyStats;
    this.#yearlyStats = resolvedYearlyStats;
    Object.freeze(this);
  }

  /**
   * 集計対象のフリー卓人数（`4` または `3`）を返す。
   * @returns {4|3} 卓人数
   */
  tablePlayerCount() {
    return this.#tablePlayerCount;
  }

  /**
   * 卓人数に対応する共通対局形式区分を返す。
   * @returns {GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#gameFormat;
  }

  /**
   * 対象順位番号（4人フリー `1..4` / 3人フリー `1..3`）を昇順で走査する反復子を返す。
   * @returns {Iterator<number>} 順位番号反復子
   */
  ranksIterable() {
    return this.#gameFormat.ranksIterable();
  }

  /**
   * 成績カード見出し（`4人フリー成績` または `3人フリー成績`）を返す。
   * @returns {'4人フリー成績'|'3人フリー成績'} 成績カード見出し
   */
  cardTitle() {
    return this.#tablePlayerCount === 4 ? '4人フリー成績' : '3人フリー成績';
  }

  /**
   * 集計対象となったフリー対局セッション数を返す。
   * @returns {number} フリー対局セッション数
   */
  sessionsPlayed() {
    return this.#sessionsPlayed;
  }

  /**
   * 対局数（半荘数合計）を返す。
   * @returns {number} 対局数
   */
  gamesPlayed() {
    return this.#gamesPlayed;
  }

  /**
   * 対局数を非損益書式で整形して返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済み対局数文字列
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
   * 対局数の文字色トーン区分を返す。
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
   * 総スコア（対象半荘スコア合計）オブジェクトを返す。
   * @returns {PointValue} 総スコア
   */
  totalPoints() {
    return this.#totalPoints;
  }

  /**
   * 総チップ（対象セッションのチップ増減枚数合計）を返す。
   * @returns {number} 総チップ枚数
   */
  totalChips() {
    return this.#totalChips;
  }

  /**
   * 総チップを損益表示規則に従い文字列整形して返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済み総チップ文字列
   */
  formatTotalChips(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('総チップの書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? true;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    const suffix = withUnit ? '枚' : '';
    if (this.#totalChips === 0) return `0${suffix}`;
    if (this.#totalChips > 0) return `+${this.#totalChips}${suffix}`;
    return `${this.#totalChips}${suffix}`;
  }

  /**
   * 総チップの文字色トーン区分を返す。
   * @param {'signed'|'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  totalChipsTone(kind = 'signed') {
    if (kind !== 'signed' && kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    if (this.#totalChips > 0) return 'positive';
    if (this.#totalChips < 0) return 'negative';
    return 'zero';
  }

  /**
   * 総ゲーム代（対象セッションの適用ゲーム代合計の合算）オブジェクトを返す。
   * @returns {PointAmount} 総ゲーム代
   */
  totalGameFee() {
    return this.#totalGameFee;
  }

  /**
   * 総ゲーム代の文字色トーン区分を返す（非損益・0P補助文字色・正の値標準文字色）。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  totalGameFeeTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('総ゲーム代は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#totalGameFee.isPositive() ? 'positive' : 'zero';
  }

  /**
   * 期間内純収支合計（ゲーム代・トップ賞控除後）オブジェクトを返す。
   * @returns {PointAmount} 期間内純収支合計
   */
  totalBalance() {
    return this.#totalBalance;
  }

  /**
   * 通算平均着順オブジェクトを返す（0回時は `null`）。
   * @returns {AverageRank|null} 平均着順または `null`
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 通算平均着順の表示用文字列（0回時は `—`）を返す。
   * @returns {string} 平均着順表示文字列
   */
  averageRankText() {
    return this.#averageRank !== null ? this.#averageRank.format() : '—';
  }

  /**
   * 通算平均着順の文字色トーン区分を返す。
   * 1回以上は `RULE-CMN-003` に従い中央値超過（4人 `2.51` 以上・3人 `2.01` 以上）を `negative`、それ以下を `positive` とし、0回（`—` 表示）は補助文字色 `zero` を返す。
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
   * 通算の着順獲得回数オブジェクトを返す。
   * @returns {RankCounts} 着順獲得回数
   */
  rankCounts() {
    return this.#rankCounts;
  }

  /**
   * 指定順位の着順構成比オブジェクトを返す（0回時は `null`）。
   * @param {number} rank 順位番号
   * @returns {PercentageRate|null} 着順構成比または `null`
   */
  rankShareRateOf(rank) {
    this.#rankCounts.countOf(rank);
    return this.#rankShareRates.get(rank) ?? null;
  }

  /**
   * 指定順位の着順構成比を表示用文字列で返す（0回時は `—`）。
   * @param {number} rank 順位番号
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 着順構成比文字列
   */
  rankShareTextOf(rank, options = {}) {
    const rate = this.rankShareRateOf(rank);
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('百分率の書式オプションはオブジェクトである必要がある');
    }
    if (options.withUnit !== undefined && typeof options.withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return rate !== null ? rate.format(options) : '—';
  }

  /**
   * 指定順位の着順構成比に対する文字色トーン区分を返す。
   * @param {number} rank 順位番号
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  rankShareToneOf(rank, kind = 'unsigned') {
    const rate = this.rankShareRateOf(rank);
    if (kind === 'signed') {
      throw new Error('百分率は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return rate !== null ? rate.displayTone('unsigned') : 'zero';
  }

  /**
   * 通算の連対率オブジェクトを返す（両卓人数とも1着＋2着率、0回時は `null`）。
   * @returns {PercentageRate|null} 連対率または `null`
   */
  rentaiRate() {
    return this.#rentaiRate;
  }

  /**
   * 通算の連対率を表示用文字列で返す（0回時は `—`）。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 連対率文字列
   */
  rentaiRateText(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('百分率の書式オプションはオブジェクトである必要がある');
    }
    if (options.withUnit !== undefined && typeof options.withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return this.#rentaiRate !== null ? this.#rentaiRate.format(options) : '—';
  }

  /**
   * 通算の連対率に対する文字色トーン区分を返す。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  rentaiRateTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('百分率は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#rentaiRate !== null ? this.#rentaiRate.displayTone('unsigned') : 'zero';
  }

  /**
   * 月別集計および複合グラフ推移データ一覧オブジェクトを返す（純収支ベース）。
   * @returns {MonthlyPlayerStatList} 月別集計一覧
   */
  monthlyStats() {
    return this.#monthlyStats;
  }

  /**
   * 年別集計および年別複合グラフ推移データ一覧オブジェクトを返す（純収支ベース）。
   * @returns {YearlyPlayerStatList} 年別集計一覧
   */
  yearlyStats() {
    return this.#yearlyStats;
  }

  /**
   * 対象年数基準に従い、初期表示および再抽出時の推移粒度区分を返す。
   * @returns {'yearly'|'monthly'} 初期推移粒度区分
   */
  defaultTrendGranularity() {
    return this.#yearlyStats.defaultGranularity();
  }

  /**
   * 指定対象年（`YYYY`）に属する月別集計を選択年先頭月0起点の累積合計Pへ再計算して返す。
   * @param {string} year 対局年（`YYYY`）
   * @returns {MonthlyPlayerStatList} 選択年の月別集計一覧
   */
  monthlyStatsForYear(year) {
    if (typeof year !== 'string' || !/^\d{4}$/.test(year)) {
      throw new Error(`対局年は YYYY 形式である必要がある: ${String(year)}`);
    }
    const targetYearStat = this.#yearlyStats.findByYear(year);
    if (targetYearStat === null) {
      throw new Error(`対象データに存在しない年が指定されている: ${year}`);
    }
    return this.#monthlyStats.forYear(year, { expectedYearBalance: targetYearStat.balance() });
  }
}
