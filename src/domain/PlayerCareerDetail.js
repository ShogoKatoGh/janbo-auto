import { AverageRank } from './AverageRank.js';
import { CumulativeTrendList } from './CumulativeTrendList.js';
import { CumulativeTrendPoint } from './CumulativeTrendPoint.js';
import { EffectiveRank } from './EffectiveRank.js';
import { GameSessionList } from './GameSessionList.js';
import { MonthlyPlayerStat } from './MonthlyPlayerStat.js';
import { MonthlyPlayerStatList } from './MonthlyPlayerStatList.js';
import { OpponentStat } from './OpponentStat.js';
import { OpponentStatList } from './OpponentStatList.js';
import { PercentageRate } from './PercentageRate.js';
import { PlayerList } from './PlayerList.js';
import { PointValue } from './PointValue.js';
import { RankCounts } from './RankCounts.js';
import { RawScore } from './RawScore.js';
import { ScoringRuleList } from './ScoringRuleList.js';
import { YenAmount } from './YenAmount.js';

/**
 * 選択した1プレイヤーの通算詳細成績を集約保持する不変結果クラスである。
 * 通算サマリー・収支3内訳・着順構成比・各率・トビ回数/トビ率・最高素点、ならびに累積推移一覧・月別集計一覧・対戦相手別同卓成績一覧を一括算出して整合検証する。
 */
export class PlayerCareerDetail {
  /** @type {string} */
  #playerId;
  /** @type {string} */
  #playerName;
  /** @type {boolean} */
  #isSelf;
  /** @type {number} */
  #filteredSessionCount;
  /** @type {number} */
  #sessionsPlayed;
  /** @type {number} */
  #gamesPlayed;
  /** @type {PointValue} */
  #totalPoints;
  /** @type {YenAmount} */
  #pointMoney;
  /** @type {YenAmount} */
  #chipMoney;
  /** @type {YenAmount} */
  #feeShare;
  /** @type {YenAmount} */
  #netProfit;
  /** @type {number} */
  #totalChips;
  /** @type {AverageRank|null} */
  #averageRank;
  /** @type {RankCounts} */
  #rankCounts;
  /** @type {Map<number, PercentageRate|null>} */
  #rankShareRates;
  /** @type {PercentageRate|null} */
  #topRate;
  /** @type {PercentageRate|null} */
  #rentaiRate;
  /** @type {PercentageRate|null} */
  #lastAvoidanceRate;
  /** @type {number} */
  #tobiCount;
  /** @type {PercentageRate|null} */
  #tobiRate;
  /** @type {RawScore|null} */
  #highestRawScore;
  /** @type {CumulativeTrendList} */
  #cumulativeTrends;
  /** @type {MonthlyPlayerStatList} */
  #monthlyStats;
  /** @type {OpponentStatList} */
  #opponentStats;

  /**
   * 絞り込み済みの対局セッション一覧と台帳、または構築済み集計値からプレイヤー通算詳細オブジェクトを生成する。
   * 対象プレイヤーの実在、収支3内訳と実質収支の一致、着順獲得回数合計と参加半荘数の一致、0戦時の `—` 補助文字色状態、および3種の一覧クラスの整合性を検証する。
   * @param {{
   *   playerId: string,
   *   sessions?: GameSessionList,
   *   players?: PlayerList,
   *   rules?: ScoringRuleList,
   *   trendMetric?: 'netProfit'|'totalPoints',
   *   playerName?: string,
   *   isSelf?: boolean,
   *   filteredSessionCount?: number,
   *   sessionsPlayed?: number,
   *   gamesPlayed?: number,
   *   totalPoints?: number|PointValue,
   *   pointMoney?: number|YenAmount,
   *   chipMoney?: number|YenAmount,
   *   feeShare?: number|YenAmount,
   *   netProfit?: number|YenAmount,
   *   totalChips?: number,
   *   averageRank?: number|AverageRank|null,
   *   rankCounts?: RankCounts|{ first?: number, second?: number, third?: number, fourth?: number },
   *   tobiCount?: number,
   *   highestRawScore?: number|RawScore|null,
   *   cumulativeTrends?: CumulativeTrendList,
   *   monthlyStats?: MonthlyPlayerStatList,
   *   opponentStats?: OpponentStatList
   * }} params 通算詳細集計パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('プレイヤー通算詳細の生成パラメータはオブジェクトである必要がある');
    }

    let resolvedPlayerId;
    let resolvedPlayerName;
    let resolvedIsSelf;
    let resolvedFilteredSessionCount;
    let resolvedSessionsPlayed;
    let resolvedGamesPlayed;
    let resolvedTotalPoints;
    let resolvedPointMoney;
    let resolvedChipMoney;
    let resolvedFeeShare;
    let resolvedNetProfit;
    let resolvedTotalChips;
    let resolvedAverageRank;
    let resolvedRankCounts;
    let resolvedTobiCount;
    let resolvedHighestRawScore;
    let resolvedTrends;
    let resolvedMonthlyStats;
    let resolvedOpponentStats;

    if (params.sessions !== undefined) {
      const { playerId, sessions, players, rules, trendMetric = 'netProfit' } = params;
      if (trendMetric !== 'netProfit' && trendMetric !== 'totalPoints') {
        throw new Error(`未定義の推移グラフ指標区分である: ${String(trendMetric)}`);
      }
      if (!(sessions instanceof GameSessionList)) {
        throw new Error('通算詳細集計の対象セッション一覧は GameSessionList インスタンスである必要がある');
      }
      if (!(players instanceof PlayerList)) {
        throw new Error('通算詳細集計のプレイヤー台帳は PlayerList インスタンスである必要がある');
      }
      if (!(rules instanceof ScoringRuleList)) {
        throw new Error('通算詳細集計の計算ルール台帳は ScoringRuleList インスタンスである必要がある');
      }
      if (typeof playerId !== 'string' || playerId.trim().length === 0) {
        throw new Error('表示対象のプレイヤーIDは非空文字列である必要がある');
      }

      players.selfPlayer();
      const targetPlayer = players.getById(playerId.trim());
      const targetId = targetPlayer.id();

      /** @type {Map<string, { player: import('./Player.js').Player, registrationIndex: number, isSelf: boolean }>} */
      const playerCatalog = new Map();
      let regIdx = 0;
      for (const player of players) {
        playerCatalog.set(player.id(), {
          player,
          registrationIndex: regIdx,
          isSelf: players.isSelf(player.id()),
        });
        regIdx += 1;
      }

      // 選択プレイヤーが対局参加者ストアに含まれるセッションを対局日昇順・同日登録順昇順へ整列する
      const joinedSessions = [];
      let sessionRegIdx = 0;
      for (const session of sessions) {
        if (session.hasParticipant(targetId)) {
          joinedSessions.push({ session, regIdx: sessionRegIdx });
        }
        sessionRegIdx += 1;
      }
      joinedSessions.sort((a, b) => {
        const dateCmp = a.session.gameDate().compareTo(b.session.gameDate());
        return dateCmp !== 0 ? dateCmp : a.regIdx - b.regIdx;
      });

      let sessionsPlayed = 0;
      let gamesPlayed = 0;
      let totalPoints = new PointValue(0);
      let pointMoney = new YenAmount(0);
      let chipMoney = new YenAmount(0);
      let feeShare = new YenAmount(0);
      let netProfit = new YenAmount(0);
      let totalChips = 0;
      let effectiveRankSum = new EffectiveRank(0);
      let rankCounts = new RankCounts();
      let tobiCount = 0;
      /** @type {RawScore|null} */
      let highestRawScore = null;

      /** @type {CumulativeTrendPoint[]} */
      const trendPoints = [];
      /** @type {Map<string, {
       *   yearMonth: string,
       *   sessionsPlayed: number,
       *   gamesPlayed: number,
       *   effectiveRankSum: EffectiveRank,
       *   totalPoints: PointValue,
       *   netProfit: YenAmount
       * }>} */
      const monthlyBuckets = new Map();
      /** @type {Map<string, {
       *   player: import('./Player.js').Player,
       *   registrationIndex: number,
       *   isSelf: boolean,
       *   coGamesPlayed: number,
       *   selfEffectiveRankSum: EffectiveRank,
       *   selfPoints: PointValue,
       *   oppPoints: PointValue,
       *   aheadCount: number
       * }>} */
      const opponentBuckets = new Map();

      for (const { session } of joinedSessions) {
        const rule = rules.getById(session.ruleId());
        const settlement = session.settle(rule);
        const selfStat = settlement.memberStat(targetId);

        sessionsPlayed += 1;
        const sessPointYen = new YenAmount(selfStat.pointMoney);
        const sessChipYen = new YenAmount(selfStat.chipMoney);
        const sessFeeShareYen = new YenAmount(selfStat.feeShare, { nonNegative: true, label: '場代負担額' });
        const sessNetYen = selfStat.netProfitAmount;

        pointMoney = pointMoney.add(sessPointYen);
        chipMoney = chipMoney.add(sessChipYen);
        feeShare = feeShare.add(sessFeeShareYen);
        netProfit = netProfit.add(sessNetYen);
        totalChips += selfStat.chips;

        gamesPlayed += selfStat.gamesPlayed;
        totalPoints = totalPoints.add(selfStat.totalPoints);
        effectiveRankSum = effectiveRankSum.add(selfStat.effectiveRankSum);
        rankCounts = rankCounts.add(selfStat.rankCounts);

        trendPoints.push(
          new CumulativeTrendPoint({
            sequenceNumber: sessionsPlayed,
            sessionId: session.id(),
            sessionTitle: session.title(),
            date: session.gameDate(),
            gamesPlayed: selfStat.gamesPlayed,
            sessionNetProfit: sessNetYen,
            cumulativeNetProfit: netProfit,
            sessionPoints: selfStat.totalPoints,
            cumulativePoints: totalPoints,
          })
        );

        const yearMonth = session.gameDate().toYearMonthString();
        let mBucket = monthlyBuckets.get(yearMonth);
        if (!mBucket) {
          mBucket = {
            yearMonth,
            sessionsPlayed: 0,
            gamesPlayed: 0,
            effectiveRankSum: new EffectiveRank(0),
            totalPoints: new PointValue(0),
            netProfit: new YenAmount(0),
          };
          monthlyBuckets.set(yearMonth, mBucket);
        }
        mBucket.sessionsPlayed += 1;
        mBucket.gamesPlayed += selfStat.gamesPlayed;
        mBucket.effectiveRankSum = mBucket.effectiveRankSum.add(selfStat.effectiveRankSum);
        mBucket.totalPoints = mBucket.totalPoints.add(selfStat.totalPoints);
        mBucket.netProfit = mBucket.netProfit.add(sessNetYen);

        for (const game of session.gamesIterable()) {
          const calc = settlement.gameCalculation(game.id());
          const selfEntry = calc.entryResultFor(targetId);
          if (selfEntry === null) {
            continue;
          }
          if (selfEntry.isBusted) {
            tobiCount += 1;
          }
          if (highestRawScore === null || selfEntry.rawScore.compareTo(highestRawScore) > 0) {
            highestRawScore = selfEntry.rawScore;
          }

          for (const entryResult of calc) {
            if (entryResult.playerId === targetId) {
              continue;
            }
            const oppMeta = playerCatalog.get(entryResult.playerId);
            if (!oppMeta) {
              throw new Error(`半荘明細の対戦相手がプレイヤー台帳に存在しない: ${String(entryResult.playerId)}`);
            }
            let oBucket = opponentBuckets.get(entryResult.playerId);
            if (!oBucket) {
              oBucket = {
                player: oppMeta.player,
                registrationIndex: oppMeta.registrationIndex,
                isSelf: oppMeta.isSelf,
                coGamesPlayed: 0,
                selfEffectiveRankSum: new EffectiveRank(0),
                selfPoints: new PointValue(0),
                oppPoints: new PointValue(0),
                aheadCount: 0,
              };
              opponentBuckets.set(entryResult.playerId, oBucket);
            }
            oBucket.coGamesPlayed += 1;
            oBucket.selfEffectiveRankSum = oBucket.selfEffectiveRankSum.add(selfEntry.effectiveRank);
            oBucket.selfPoints = oBucket.selfPoints.add(selfEntry.totalPoint);
            oBucket.oppPoints = oBucket.oppPoints.add(entryResult.totalPoint);
            if (selfEntry.effectiveRank.compareTo(entryResult.effectiveRank) < 0) {
              oBucket.aheadCount += 1;
            }
          }
        }
      }

      const monthlyItems = [];
      for (const mBucket of monthlyBuckets.values()) {
        const monthlyAvgRank =
          mBucket.gamesPlayed >= 1 ? mBucket.effectiveRankSum.toAverageRank(mBucket.gamesPlayed) : null;
        monthlyItems.push(
          new MonthlyPlayerStat({
            yearMonth: mBucket.yearMonth,
            sessionsPlayed: mBucket.sessionsPlayed,
            gamesPlayed: mBucket.gamesPlayed,
            averageRank: monthlyAvgRank,
            totalPoints: mBucket.totalPoints,
            netProfit: mBucket.netProfit,
          })
        );
      }

      const opponentItems = [];
      for (const oBucket of opponentBuckets.values()) {
        opponentItems.push(
          new OpponentStat({
            opponentId: oBucket.player.id(),
            opponentName: oBucket.player.name(),
            opponentIsSelf: oBucket.isSelf,
            registrationIndex: oBucket.registrationIndex,
            coGamesPlayed: oBucket.coGamesPlayed,
            averageRank: oBucket.selfEffectiveRankSum.toAverageRank(oBucket.coGamesPlayed),
            totalPoints: oBucket.selfPoints,
            opponentTotalPoints: oBucket.oppPoints,
            aheadCount: oBucket.aheadCount,
          })
        );
      }

      resolvedPlayerId = targetId;
      resolvedPlayerName = targetPlayer.name();
      resolvedIsSelf = players.isSelf(targetId);
      resolvedFilteredSessionCount = sessions.count();
      resolvedSessionsPlayed = sessionsPlayed;
      resolvedGamesPlayed = gamesPlayed;
      resolvedTotalPoints = totalPoints;
      resolvedPointMoney = pointMoney;
      resolvedChipMoney = chipMoney;
      resolvedFeeShare = feeShare;
      resolvedNetProfit = netProfit;
      resolvedTotalChips = totalChips;
      resolvedAverageRank = gamesPlayed >= 1 ? effectiveRankSum.toAverageRank(gamesPlayed) : null;
      resolvedRankCounts = rankCounts;
      resolvedTobiCount = tobiCount;
      resolvedHighestRawScore = highestRawScore;
      resolvedTrends = new CumulativeTrendList({ points: trendPoints, metric: trendMetric });
      resolvedMonthlyStats = new MonthlyPlayerStatList(monthlyItems);
      resolvedOpponentStats = new OpponentStatList(opponentItems);
    } else {
      resolvedPlayerId = params.playerId;
      resolvedPlayerName = params.playerName;
      resolvedIsSelf = params.isSelf ?? false;
      resolvedFilteredSessionCount = params.filteredSessionCount ?? params.sessionsPlayed ?? 0;
      resolvedSessionsPlayed = params.sessionsPlayed ?? 0;
      resolvedGamesPlayed = params.gamesPlayed ?? 0;
      resolvedTotalPoints = params.totalPoints ?? 0;
      resolvedPointMoney = params.pointMoney ?? 0;
      resolvedChipMoney = params.chipMoney ?? 0;
      resolvedFeeShare = params.feeShare ?? 0;
      resolvedNetProfit = params.netProfit ?? 0;
      resolvedTotalChips = params.totalChips ?? 0;
      resolvedAverageRank = params.averageRank ?? null;
      resolvedRankCounts = params.rankCounts ?? new RankCounts();
      resolvedTobiCount = params.tobiCount ?? 0;
      resolvedHighestRawScore = params.highestRawScore ?? null;
      resolvedTrends = params.cumulativeTrends ?? new CumulativeTrendList();
      resolvedMonthlyStats = params.monthlyStats ?? new MonthlyPlayerStatList();
      resolvedOpponentStats = params.opponentStats ?? new OpponentStatList();
    }

    // 横断整合性・境界制約の一括検証（RULE-CMN-002/003, RULE-00700-001〜003）
    if (typeof resolvedPlayerId !== 'string' || resolvedPlayerId.trim().length === 0) {
      throw new Error('表示対象のプレイヤーIDは非空文字列である必要がある');
    }
    if (typeof resolvedPlayerName !== 'string' || resolvedPlayerName.trim().length === 0) {
      throw new Error('表示対象のプレイヤー名は非空文字列である必要がある');
    }
    if (typeof resolvedIsSelf !== 'boolean') {
      throw new Error(`自分プレイヤー該当区分は真偽値である必要がある: ${String(resolvedIsSelf)}`);
    }
    if (
      typeof resolvedFilteredSessionCount !== 'number' ||
      !Number.isSafeInteger(resolvedFilteredSessionCount) ||
      resolvedFilteredSessionCount < 0
    ) {
      throw new Error(`対象対局セッション総数は0以上の整数である必要がある: ${String(resolvedFilteredSessionCount)}`);
    }
    if (
      typeof resolvedSessionsPlayed !== 'number' ||
      !Number.isSafeInteger(resolvedSessionsPlayed) ||
      resolvedSessionsPlayed < 0 ||
      resolvedSessionsPlayed > resolvedFilteredSessionCount
    ) {
      throw new Error(`参加対局数が不正である: ${String(resolvedSessionsPlayed)}`);
    }
    if (
      typeof resolvedGamesPlayed !== 'number' ||
      !Number.isSafeInteger(resolvedGamesPlayed) ||
      resolvedGamesPlayed < 0
    ) {
      throw new Error(`参加半荘数は0以上の整数である必要がある: ${String(resolvedGamesPlayed)}`);
    }
    if (typeof resolvedTotalChips !== 'number' || !Number.isSafeInteger(resolvedTotalChips)) {
      throw new Error(`通算チップ枚数は整数である必要がある: ${String(resolvedTotalChips)}`);
    }
    if (
      typeof resolvedTobiCount !== 'number' ||
      !Number.isSafeInteger(resolvedTobiCount) ||
      resolvedTobiCount < 0 ||
      resolvedTobiCount > resolvedGamesPlayed
    ) {
      throw new Error(
        `トビ回数が参加半荘数の範囲外である: トビ回数=${String(resolvedTobiCount)}, 参加半荘数=${resolvedGamesPlayed}`
      );
    }

    const parsedTotalPoints =
      resolvedTotalPoints instanceof PointValue ? resolvedTotalPoints : new PointValue(resolvedTotalPoints);
    const parsedPointMoney =
      resolvedPointMoney instanceof YenAmount ? resolvedPointMoney : new YenAmount(resolvedPointMoney);
    const parsedChipMoney =
      resolvedChipMoney instanceof YenAmount ? resolvedChipMoney : new YenAmount(resolvedChipMoney);
    const parsedFeeShare =
      resolvedFeeShare instanceof YenAmount
        ? new YenAmount(resolvedFeeShare.value(), { nonNegative: true, label: '場代負担額' })
        : new YenAmount(resolvedFeeShare, { nonNegative: true, label: '場代負担額' });
    const parsedNetProfit =
      resolvedNetProfit instanceof YenAmount ? resolvedNetProfit : new YenAmount(resolvedNetProfit);

    const expectedNetProfit = parsedPointMoney.add(parsedChipMoney).subtract(parsedFeeShare);
    if (!parsedNetProfit.equals(expectedNetProfit)) {
      throw new Error(
        `収支内訳の合算が実質収支と一致しない: 内訳合算=${expectedNetProfit.value()}, 実質収支=${parsedNetProfit.value()}`
      );
    }

    const parsedRankCounts =
      resolvedRankCounts instanceof RankCounts ? resolvedRankCounts : new RankCounts(resolvedRankCounts);
    parsedRankCounts.validateTotalGames(resolvedGamesPlayed);

    let parsedAverageRank = null;
    let parsedHighestScore = null;
    /** @type {Map<number, PercentageRate|null>} */
    const shareRateMap = new Map();
    let derivedTopRate = null;
    let derivedRentaiRate = null;
    let derivedLastAvoidanceRate = null;
    let derivedTobiRate = null;

    if (resolvedGamesPlayed === 0) {
      if (resolvedAverageRank !== null && resolvedAverageRank !== undefined) {
        throw new Error('参加半荘数が0戦のとき平均着順は指定できない');
      }
      if (resolvedHighestRawScore !== null && resolvedHighestRawScore !== undefined) {
        throw new Error('参加半荘数が0戦のとき最高素点は指定できない');
      }
      if (!parsedTotalPoints.isZero()) {
        throw new Error(`参加半荘数が0戦のとき合計ptは0である必要がある: ${parsedTotalPoints.value()}`);
      }
      for (const rank of [1, 2, 3, 4]) {
        shareRateMap.set(rank, null);
      }
    } else {
      if (resolvedAverageRank === null || resolvedAverageRank === undefined) {
        throw new Error('参加半荘数が1戦以上のとき平均着順が必須である');
      }
      if (resolvedHighestRawScore === null || resolvedHighestRawScore === undefined) {
        throw new Error('参加半荘数が1戦以上のとき最高素点が必須である');
      }
      parsedAverageRank =
        resolvedAverageRank instanceof AverageRank ? resolvedAverageRank : new AverageRank(resolvedAverageRank);
      parsedHighestScore =
        resolvedHighestRawScore instanceof RawScore ? resolvedHighestRawScore : new RawScore(resolvedHighestRawScore);
      for (const rank of [1, 2, 3, 4]) {
        shareRateMap.set(rank, parsedRankCounts.shareRateOf(rank, resolvedGamesPlayed));
      }
      derivedTopRate = parsedRankCounts.topRate(resolvedGamesPlayed);
      derivedRentaiRate = parsedRankCounts.rentaiRate(resolvedGamesPlayed);
      derivedLastAvoidanceRate = parsedRankCounts.lastAvoidanceRate(resolvedGamesPlayed);
      derivedTobiRate = new PercentageRate({
        numerator: resolvedTobiCount,
        denominator: resolvedGamesPlayed,
      });
    }

    if (!(resolvedTrends instanceof CumulativeTrendList)) {
      throw new Error('累積推移は CumulativeTrendList インスタンスである必要がある');
    }
    if (resolvedTrends.count() !== resolvedSessionsPlayed) {
      throw new Error(
        `累積推移の件数が参加対局数と一致しない: 推移件数=${resolvedTrends.count()}, 参加対局数=${resolvedSessionsPlayed}`
      );
    }
    if (!(resolvedMonthlyStats instanceof MonthlyPlayerStatList)) {
      throw new Error('月別集計は MonthlyPlayerStatList インスタンスである必要がある');
    }
    if (!(resolvedOpponentStats instanceof OpponentStatList)) {
      throw new Error('対戦相手別同卓成績は OpponentStatList インスタンスである必要がある');
    }
    const normalizedId = resolvedPlayerId.trim();
    if (resolvedOpponentStats.findByOpponentId(normalizedId) !== null) {
      throw new Error(`選択プレイヤー自身が対戦相手別同卓成績に含まれている: ${normalizedId}`);
    }

    this.#playerId = normalizedId;
    this.#playerName = resolvedPlayerName.trim();
    this.#isSelf = resolvedIsSelf;
    this.#filteredSessionCount = resolvedFilteredSessionCount;
    this.#sessionsPlayed = resolvedSessionsPlayed;
    this.#gamesPlayed = Object.is(resolvedGamesPlayed, -0) ? 0 : resolvedGamesPlayed;
    this.#totalPoints = parsedTotalPoints;
    this.#pointMoney = parsedPointMoney;
    this.#chipMoney = parsedChipMoney;
    this.#feeShare = parsedFeeShare;
    this.#netProfit = parsedNetProfit;
    this.#totalChips = Object.is(resolvedTotalChips, -0) ? 0 : resolvedTotalChips;
    this.#averageRank = parsedAverageRank;
    this.#rankCounts = parsedRankCounts;
    this.#rankShareRates = shareRateMap;
    this.#topRate = derivedTopRate;
    this.#rentaiRate = derivedRentaiRate;
    this.#lastAvoidanceRate = derivedLastAvoidanceRate;
    this.#tobiCount = Object.is(resolvedTobiCount, -0) ? 0 : resolvedTobiCount;
    this.#tobiRate = derivedTobiRate;
    this.#highestRawScore = parsedHighestScore;
    this.#cumulativeTrends = resolvedTrends;
    this.#monthlyStats = resolvedMonthlyStats;
    this.#opponentStats = resolvedOpponentStats;
    Object.freeze(this);
  }

  /**
   * 表示対象プレイヤーの識別子を返す。
   * 現在表示中のプレイヤー特定および相手切替判定に用いる。
   * @returns {string} プレイヤーID
   */
  playerId() {
    return this.#playerId;
  }

  /**
   * 表示対象プレイヤーの名称を返す。
   * 詳細画面ヘッダーの見出し表示に用いる。
   * @returns {string} プレイヤー名
   */
  playerName() {
    return this.#playerName;
  }

  /**
   * 表示対象プレイヤーが「自分」に設定されているかを返す。
   * 見出しの「自分」識別表示判定に用いる。
   * @returns {boolean} 自分プレイヤーであれば `true`
   */
  isSelf() {
    return this.#isSelf;
  }

  /**
   * 共通絞り込み条件を通過した対象対局セッション総数を返す。
   * 絞り込み母集団件数の確認に用いる。
   * @returns {number} 対象対局セッション総数
   */
  filteredSessionCount() {
    return this.#filteredSessionCount;
  }

  /**
   * 対象セッション群のうち選択プレイヤーが `対局参加者ストア` に含まれる参加対局数を返す。
   * サマリーの `参加対局数` 表示に用いる。
   * @returns {number} 参加対局数
   */
  sessionsPlayed() {
    return this.#sessionsPlayed;
  }

  /**
   * 参加対局数に対する非損益文字色トーン区分を返す。
   * 1戦以上は `positive`、0戦は `zero` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  sessionsPlayedTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('参加対局数は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#sessionsPlayed > 0 ? 'positive' : 'zero';
  }

  /**
   * 対象セッション群における選択プレイヤーの実参加半荘数（抜け番除外）を返す。
   * サマリーの `参加半荘数` 表示および0戦判定に用いる。
   * @returns {number} 参加半荘数
   */
  gamesPlayed() {
    return this.#gamesPlayed;
  }

  /**
   * 参加半荘数に対する非損益文字色トーン区分を返す。
   * 1戦以上は `positive`、0戦は `zero` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  gamesPlayedTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('参加半荘数は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#gamesPlayed > 0 ? 'positive' : 'zero';
  }

  /**
   * 通算の合計ポイントオブジェクトを返す。
   * サマリーの `合計pt` 表示に用いる。
   * @returns {PointValue} 通算合計pt
   */
  totalPoints() {
    return this.#totalPoints;
  }

  /**
   * 通算のポイント収支オブジェクトを返す。
   * 実質収支内訳の `ポイント収支` 表示に用いる。
   * @returns {YenAmount} 通算ポイント収支
   */
  pointMoney() {
    return this.#pointMoney;
  }

  /**
   * 通算のチップ収支オブジェクトを返す。
   * 実質収支内訳の `チップ収支` 表示に用いる。
   * @returns {YenAmount} 通算チップ収支
   */
  chipMoney() {
    return this.#chipMoney;
  }

  /**
   * 通算の場代負担額オブジェクト（0円以上、非損益項目）を返す。
   * 実質収支内訳の `場代負担` 表示に用いる。
   * @returns {YenAmount} 通算場代負担額
   */
  feeShare() {
    return this.#feeShare;
  }

  /**
   * 通算の実質収支オブジェクト（`ポイント収支 + チップ収支 - 場代負担額`）を返す。
   * サマリーの `実質収支` 表示に用いる。
   * @returns {YenAmount} 通算実質収支
   */
  netProfit() {
    return this.#netProfit;
  }

  /**
   * 通算チップ増減枚数を返す。
   * サマリーの `通算チップ枚数` 参照に用いる。
   * @returns {number} 通算チップ枚数
   */
  totalChips() {
    return this.#totalChips;
  }

  /**
   * 損益項目の表示規則に従い、通算チップ枚数を正数 `+` 付与で文字列整形して返す。
   * 既定では末尾に `枚` を付与し、`withUnit: false` 指定時は数値と符号のみを返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みの通算チップ枚数文字列
   */
  formatTotalChips(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('通算チップ枚数の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? true;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    const suffix = withUnit ? '枚' : '';
    if (this.#totalChips === 0) {
      return `0${suffix}`;
    }
    if (this.#totalChips > 0) {
      return `+${this.#totalChips}${suffix}`;
    }
    return `${this.#totalChips}${suffix}`;
  }

  /**
   * 通算チップ増減枚数の文字色トーン区分を返す。
   * 正数は標準文字色 `positive`、0は補助文字色 `zero`、負数は赤字 `negative` とし、未知区分はエラーを送出する。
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
   * 通算の平均着順オブジェクトを返す。
   * 参加半荘数が0戦の場合は `null` を返す。
   * @returns {AverageRank|null} 通算平均着順または `null`
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 通算の平均着順を表示用文字列として返す。
   * 1戦以上は小数第2位固定・符号なし文字列、0戦時は `—` を返す。
   * @returns {string} 平均着順表示文字列
   */
  averageRankText() {
    return this.#averageRank !== null ? this.#averageRank.format() : '—';
  }

  /**
   * 通算の平均着順に対する文字色トーン区分を返す。
   * 1戦以上は標準文字色 `positive`、0戦（`—` 表示）は補助文字色 `zero` を返す。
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
   * 通算の1着〜4着獲得回数オブジェクトを返す。
   * サマリーおよび着順分布グラフの獲得回数参照に用いる。
   * @returns {RankCounts} 通算着順獲得回数
   */
  rankCounts() {
    return this.#rankCounts;
  }

  /**
   * 指定順位（1〜4）の着順構成比オブジェクトを返す。
   * 参加半荘数が0戦の場合は `null` を返し、1〜4以外の順位番号はエラーを送出する。
   * @param {1|2|3|4} rank 順位番号（1〜4）
   * @returns {PercentageRate|null} 着順構成比または `null`
   */
  rankShareRateOf(rank) {
    this.#rankCounts.countOf(rank);
    return this.#rankShareRates.get(rank) ?? null;
  }

  /**
   * 指定順位（1〜4）の着順構成比を表示用文字列として返す。
   * 1戦以上は0.1%単位の小数第1位固定文字列、0戦時は `—` を返す。
   * @param {1|2|3|4} rank 順位番号（1〜4）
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
   * 指定順位（1〜4）の着順構成比に対する文字色トーン区分を返す。
   * 分母1戦以上は `0.0%` を含め標準文字色 `positive`、分母0戦（`—` 表示）は補助文字色 `zero` を返す。
   * @param {1|2|3|4} rank 順位番号（1〜4）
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
   * 通算のトップ率オブジェクトを返す。
   * 参加半荘数が0戦の場合は `null` を返す。
   * @returns {PercentageRate|null} トップ率または `null`
   */
  topRate() {
    return this.#topRate;
  }

  /**
   * 通算のトップ率を表示用文字列として返す。
   * 1戦以上は小数第1位固定文字列、0戦時は `—` を返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} トップ率文字列
   */
  topRateText(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('百分率の書式オプションはオブジェクトである必要がある');
    }
    if (options.withUnit !== undefined && typeof options.withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return this.#topRate !== null ? this.#topRate.format(options) : '—';
  }

  /**
   * 通算のトップ率に対する文字色トーン区分を返す。
   * 分母1戦以上は `0.0%` を含め標準文字色 `positive`、分母0戦は補助文字色 `zero` を返す。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  topRateTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('百分率は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#topRate !== null ? this.#topRate.displayTone('unsigned') : 'zero';
  }

  /**
   * 通算の連対率オブジェクトを返す。
   * 参加半荘数が0戦の場合は `null` を返す。
   * @returns {PercentageRate|null} 連対率または `null`
   */
  rentaiRate() {
    return this.#rentaiRate;
  }

  /**
   * 通算の連対率を表示用文字列として返す。
   * 1戦以上は小数第1位固定文字列、0戦時は `—` を返す。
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
   * 分母1戦以上は `0.0%` を含め標準文字色 `positive`、分母0戦は補助文字色 `zero` を返す。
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
   * 通算のラス回避率オブジェクトを返す。
   * 参加半荘数が0戦の場合は `null` を返す。
   * @returns {PercentageRate|null} ラス回避率または `null`
   */
  lastAvoidanceRate() {
    return this.#lastAvoidanceRate;
  }

  /**
   * 通算のラス回避率を表示用文字列として返す。
   * 1戦以上は小数第1位固定文字列、0戦時は `—` を返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} ラス回避率文字列
   */
  lastAvoidanceRateText(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('百分率の書式オプションはオブジェクトである必要がある');
    }
    if (options.withUnit !== undefined && typeof options.withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return this.#lastAvoidanceRate !== null ? this.#lastAvoidanceRate.format(options) : '—';
  }

  /**
   * 通算のラス回避率に対する文字色トーン区分を返す。
   * 分母1戦以上は `0.0%` を含め標準文字色 `positive`、分母0戦は補助文字色 `zero` を返す。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  lastAvoidanceRateTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('百分率は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#lastAvoidanceRate !== null ? this.#lastAvoidanceRate.displayTone('unsigned') : 'zero';
  }

  /**
   * 適用計算ルールのトビ設定が `ON` かつ `入力素点 < 0` となった通算トビ回数を返す。
   * サマリーの `トビ回数` 参照に用いる。
   * @returns {number} 通算トビ回数
   */
  tobiCount() {
    return this.#tobiCount;
  }

  /**
   * 非損益項目の表示規則に従い、通算トビ回数を先頭符号なしの文字列へ整形して返す。
   * `withUnit: true` 指定時は末尾に `回` を付与する。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みのトビ回数文字列
   */
  formatTobiCount(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('トビ回数の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? false;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return `${this.#tobiCount}${withUnit ? '回' : ''}`;
  }

  /**
   * 通算トビ回数に対する非損益文字色トーン区分を返す。
   * 1回以上は標準文字色 `positive`、0回は補助文字色 `zero` を返す。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  tobiCountTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('トビ回数は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#tobiCount > 0 ? 'positive' : 'zero';
  }

  /**
   * 通算のトビ率オブジェクト（`トビ回数 ÷ 参加半荘数 × 100`）を返す。
   * 参加半荘数が0戦の場合は `null` を返す。
   * @returns {PercentageRate|null} トビ率または `null`
   */
  tobiRate() {
    return this.#tobiRate;
  }

  /**
   * 通算のトビ率を表示用文字列として返す。
   * 1戦以上は小数第1位固定文字列、0戦時は `—` を返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} トビ率文字列
   */
  tobiRateText(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('百分率の書式オプションはオブジェクトである必要がある');
    }
    if (options.withUnit !== undefined && typeof options.withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return this.#tobiRate !== null ? this.#tobiRate.format(options) : '—';
  }

  /**
   * 通算のトビ率に対する文字色トーン区分を返す。
   * 分母1戦以上は `0.0%` を含め標準文字色 `positive`、分母0戦は補助文字色 `zero` を返す。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  tobiRateTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('百分率は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#tobiRate !== null ? this.#tobiRate.displayTone('unsigned') : 'zero';
  }

  /**
   * 実参加半荘における最大入力素点オブジェクトを返す。
   * 参加半荘数が0戦の場合は `null` を返す。
   * @returns {RawScore|null} 最高素点または `null`
   */
  highestRawScore() {
    return this.#highestRawScore;
  }

  /**
   * 最高素点を表示用文字列として返す。
   * 1戦以上は3桁カンマ区切り（非負は先頭符号なし・負数は先頭 `-`）、0戦時は `—` を返す。
   * @returns {string} 最高素点表示文字列
   */
  highestRawScoreText() {
    return this.#highestRawScore !== null ? this.#highestRawScore.format() : '—';
  }

  /**
   * 最高素点に対する文字色トーン区分を返す。
   * 正数は標準文字色 `positive`、0点および0戦（`—` 表示）は補助文字色 `zero`、負数は赤字 `negative` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  highestRawScoreTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('最高素点は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#highestRawScore !== null ? this.#highestRawScore.displayTone('unsigned') : 'zero';
  }

  /**
   * 時系列順の累積推移一覧オブジェクトを返す。
   * プレイヤー通算詳細画面 `00700` の累積推移折れ線グラフ描画および指標切替に用いる。
   * @returns {CumulativeTrendList} 累積推移一覧
   */
  cumulativeTrends() {
    return this.#cumulativeTrends;
  }

  /**
   * 新しい年月順（降順）の月別集計一覧オブジェクトを返す。
   * プレイヤー通算詳細画面 `00700` の月別集計一覧描画に用いる。
   * @returns {MonthlyPlayerStatList} 月別集計一覧
   */
  monthlyStats() {
    return this.#monthlyStats;
  }

  /**
   * 同一半荘同卓基準の対戦相手別同卓成績一覧オブジェクトを返す。
   * プレイヤー通算詳細画面 `00700` の相手別同卓成績一覧描画および相手切替に用いる。
   * @returns {OpponentStatList} 対戦相手別同卓成績一覧
   */
  opponentStats() {
    return this.#opponentStats;
  }
}
