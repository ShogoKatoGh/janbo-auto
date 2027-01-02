import { AverageRank } from './AverageRank.js';
import { EffectiveRank } from './EffectiveRank.js';
import { GameFormat } from './GameFormat.js';
import { GameSessionList } from './GameSessionList.js';
import { MonthlyPlayerStat } from './MonthlyPlayerStat.js';
import { MonthlyPlayerStatList } from './MonthlyPlayerStatList.js';
import { OpponentStat } from './OpponentStat.js';
import { OpponentStatList } from './OpponentStatList.js';
import { PercentageRate } from './PercentageRate.js';
import { PlayerList } from './PlayerList.js';
import { PointAmount } from './PointAmount.js';
import { PointValue } from './PointValue.js';
import { RankCounts } from './RankCounts.js';
import { ScoringRuleList } from './ScoringRuleList.js';
import { YearlyPlayerStat } from './YearlyPlayerStat.js';
import { YearlyPlayerStatList } from './YearlyPlayerStatList.js';

/**
 * 通算成績画面および対戦相手別成績画面で表示する1プレイヤーの対局形式別通算成績を集約保持する不変結果クラスである。
 * 4人戦成績（1〜4着）または3人戦成績（1〜3着）の着順獲得回数と構成比・連対率・平均着順・総チップ・総スコア・対局数・飛び率、期間内合計P、年別・月別集計一覧、および対戦相手別直接差一覧を一括算出・整合検証する。
 */
export class PlayerCareerDetail {
  /** @type {string} */
  #playerId;
  /** @type {string} */
  #playerName;
  /** @type {GameFormat} */
  #gameFormat;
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
  /** @type {number} */
  #totalChips;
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
  /** @type {number} */
  #tobiCount;
  /** @type {PercentageRate|null} */
  #tobiRate;
  /** @type {MonthlyPlayerStatList} */
  #monthlyStats;
  /** @type {YearlyPlayerStatList} */
  #yearlyStats;
  /** @type {OpponentStatList} */
  #opponentStats;

  /**
   * 絞り込み済みの対局セッション一覧と台帳、または構築済み集計値からプレイヤー通算成績オブジェクトを生成する。
   * 対象プレイヤーの実在、着順獲得回数合計と対局数の一致、0回時の `—` 補助文字色状態、単年・単月合計Pの合計と期間内合計Pの一致、年別・月別間の対象年集合・年間合計P整合、および対戦相手別一覧の整合性を検証する。
   * @param {{
   *   playerId: string,
   *   sessions?: GameSessionList,
   *   players?: PlayerList,
   *   rules?: ScoringRuleList,
   *   playerName?: string,
   *   isSelf?: boolean,
   *   filteredSessionCount?: number,
   *   sessionsPlayed?: number,
   *   gamesPlayed?: number,
   *   totalPoints?: number|PointValue,
   *   totalChips?: number,
   *   totalBalance?: number|PointAmount,
   *   averageRank?: number|AverageRank|null,
   *   rankCounts?: RankCounts|{ first?: number, second?: number, third?: number, fourth?: number },
   *   tobiCount?: number,
   *   monthlyStats?: MonthlyPlayerStatList,
   *   yearlyStats?: YearlyPlayerStatList,
   *   opponentStats?: OpponentStatList
   * }} params 通算成績集計パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('プレイヤー通算詳細の生成パラメータはオブジェクトである必要がある');
    }

    const resolvedGameFormat = GameFormat.resolveCompatibleFrom(params);

    let resolvedPlayerId;
    let resolvedPlayerName;
    let resolvedIsSelf;
    let resolvedFilteredSessionCount;
    let resolvedSessionsPlayed;
    let resolvedGamesPlayed;
    let resolvedTotalPoints;
    let resolvedTotalChips;
    let resolvedTotalBalance;
    let resolvedAverageRank;
    let resolvedRankCounts;
    let resolvedTobiCount;
    let resolvedMonthlyStats;
    let resolvedYearlyStats;
    let resolvedOpponentStats;

    if (params.sessions !== undefined) {
      const { playerId, sessions, players, rules } = params;
      if (!(sessions instanceof GameSessionList)) {
        throw new Error('通算成績集計の対象セッション一覧は GameSessionList インスタンスである必要がある');
      }
      if (!(players instanceof PlayerList)) {
        throw new Error('通算成績集計のプレイヤー台帳は PlayerList インスタンスである必要がある');
      }
      if (!(rules instanceof ScoringRuleList)) {
        throw new Error('通算成績集計の計算ルール台帳は ScoringRuleList インスタンスである必要がある');
      }
      if (typeof playerId !== 'string' || playerId.trim().length === 0) {
        throw new Error('表示対象のプレイヤーIDは非空文字列である必要がある');
      }

      players.selfPlayer();
      const targetPlayer = players.getById(playerId.trim());
      const targetId = targetPlayer.id();

      /** @type {Map<string, { player: import('./Player.js').Player, registrationIndex: number }>} */
      const playerCatalog = new Map();
      let regIdx = 0;
      for (const player of players) {
        playerCatalog.set(player.id(), {
          player,
          registrationIndex: regIdx,
        });
        regIdx += 1;
      }

      // 表示対象プレイヤーが対局参加者ストアに含まれるセッションを対局日昇順・同日登録順昇順に整列する（異なる形式の混在を禁止）
      const joinedSessions = [];
      for (const session of sessions) {
        if (!session.gameFormat().equals(resolvedGameFormat)) {
          throw new Error(
            `通算成績集計に異なる対局形式のセッションが混在している: 期待=${resolvedGameFormat.code()}, 実際=${session.gameFormat().code()}`
          );
        }
        if (session.hasParticipant(targetId)) {
          joinedSessions.push(session);
        }
      }
      joinedSessions.sort((a, b) => a.gameDate().compareTo(b.gameDate()));

      let sessionsPlayed = 0;
      let gamesPlayed = 0;
      let totalPoints = new PointValue(0);
      let totalChips = 0;
      let totalBalance = new PointAmount(0);
      let effectiveRankSum = new EffectiveRank(0);
      let rankCounts = new RankCounts({ gameFormat: resolvedGameFormat });
      let tobiCount = 0;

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
      /** @type {Map<string, {
       *   player: import('./Player.js').Player,
       *   registrationIndex: number,
       *   coGamesPlayed: number,
       *   directPointDiff: PointValue,
       *   directChipDiff: number,
       *   directBalanceDiff: PointAmount
       * }>} */
      const opponentBuckets = new Map();

      for (const session of joinedSessions) {
        const rule = session.resolveRule(rules);
        const settlement = session.settle(rule);
        const selfStat = settlement.memberStat(targetId);

        sessionsPlayed += 1;
        const sessBalanceAmount = selfStat.gameBalanceAmount;

        totalBalance = totalBalance.add(sessBalanceAmount);
        totalChips += selfStat.chips;
        gamesPlayed += selfStat.gamesPlayed;
        totalPoints = totalPoints.add(selfStat.totalPoints);
        effectiveRankSum = effectiveRankSum.add(selfStat.effectiveRankSum);
        rankCounts = rankCounts.add(selfStat.rankCounts);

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
        mBucket.gamesPlayed += selfStat.gamesPlayed;
        mBucket.effectiveRankSum = mBucket.effectiveRankSum.add(selfStat.effectiveRankSum);
        mBucket.totalPoints = mBucket.totalPoints.add(selfStat.totalPoints);
        mBucket.balance = mBucket.balance.add(sessBalanceAmount);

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
        yBucket.gamesPlayed += selfStat.gamesPlayed;
        yBucket.effectiveRankSum = yBucket.effectiveRankSum.add(selfStat.effectiveRankSum);
        yBucket.totalPoints = yBucket.totalPoints.add(selfStat.totalPoints);
        yBucket.balance = yBucket.balance.add(sessBalanceAmount);

        /** @type {Map<string, {
         *   oppMeta: { player: import('./Player.js').Player, registrationIndex: number },
         *   coGames: number,
         *   selfSessionPoints: PointValue,
         *   oppSessionPoints: PointValue
         * }>} */
        const sessionOpponentCoMap = new Map();

        for (const game of session.gamesIterable()) {
          const calc = settlement.gameCalculation(game.id());
          const selfEntry = calc.entryResultFor(targetId);
          if (selfEntry === null) {
            continue;
          }
          if (selfEntry.isBusted) {
            tobiCount += 1;
          }

          for (const entryResult of calc) {
            if (entryResult.playerId === targetId) {
              continue;
            }
            const oppMeta = playerCatalog.get(entryResult.playerId);
            if (!oppMeta) {
              throw new Error(`半荘明細の対戦相手がプレイヤー台帳に存在しない: ${String(entryResult.playerId)}`);
            }
            let sOpp = sessionOpponentCoMap.get(entryResult.playerId);
            if (!sOpp) {
              sOpp = {
                oppMeta,
                coGames: 0,
                selfSessionPoints: new PointValue(0),
                oppSessionPoints: new PointValue(0),
              };
              sessionOpponentCoMap.set(entryResult.playerId, sOpp);
            }
            sOpp.coGames += 1;
            sOpp.selfSessionPoints = sOpp.selfSessionPoints.add(selfEntry.totalPoint);
            sOpp.oppSessionPoints = sOpp.oppSessionPoints.add(entryResult.totalPoint);
          }
        }

        // 同一半荘で1回以上同卓したセッションに限り相手別の直接差（スコア・チップ・合計P・対局数）を加算する（RULE-00700-001）
        const sessionRate = session.rate();
        const selfChipAmount = new PointAmount(selfStat.chipAmount);
        for (const sOpp of sessionOpponentCoMap.values()) {
          const oppId = sOpp.oppMeta.player.id();
          const oppSessionStat = settlement.memberStat(oppId);
          const sessionPointDiff = sOpp.selfSessionPoints.subtract(sOpp.oppSessionPoints);
          const sessionChipDiff = selfStat.chips - oppSessionStat.chips;
          const selfCoPtAmount = sOpp.selfSessionPoints.multiplyToPointAmount(sessionRate);
          const oppCoPtAmount = sOpp.oppSessionPoints.multiplyToPointAmount(sessionRate);
          const oppChipAmount = new PointAmount(oppSessionStat.chipAmount);
          const sessionBalanceDiff = selfCoPtAmount
            .subtract(oppCoPtAmount)
            .add(selfChipAmount.subtract(oppChipAmount));

          let oBucket = opponentBuckets.get(oppId);
          if (!oBucket) {
            oBucket = {
              player: sOpp.oppMeta.player,
              registrationIndex: sOpp.oppMeta.registrationIndex,
              coGamesPlayed: 0,
              directPointDiff: new PointValue(0),
              directChipDiff: 0,
              directBalanceDiff: new PointAmount(0),
            };
            opponentBuckets.set(oppId, oBucket);
          }
          oBucket.coGamesPlayed += sOpp.coGames;
          oBucket.directPointDiff = oBucket.directPointDiff.add(sessionPointDiff);
          oBucket.directChipDiff += sessionChipDiff;
          oBucket.directBalanceDiff = oBucket.directBalanceDiff.add(sessionBalanceDiff);
        }
      }

      const sortedMonthBuckets = [...monthlyBuckets.values()].sort((a, b) =>
        a.yearMonth.localeCompare(b.yearMonth)
      );
      const monthlyItems = [];
      let runningCumulativeBalance = new PointAmount(0);
      for (const mBucket of sortedMonthBuckets) {
        runningCumulativeBalance = runningCumulativeBalance.add(mBucket.balance);
        const monthlyAvgRank =
          mBucket.gamesPlayed >= 1
            ? mBucket.effectiveRankSum.toAverageRank(mBucket.gamesPlayed, resolvedGameFormat)
            : null;
        monthlyItems.push(
          new MonthlyPlayerStat({
            yearMonth: mBucket.yearMonth,
            gameFormat: resolvedGameFormat,
            sessionsPlayed: mBucket.sessionsPlayed,
            gamesPlayed: mBucket.gamesPlayed,
            averageRank: monthlyAvgRank,
            totalPoints: mBucket.totalPoints,
            balance: mBucket.balance,
            cumulativeBalance: runningCumulativeBalance,
          })
        );
      }

      const sortedYearBuckets = [...yearlyBuckets.values()].sort((a, b) => a.year.localeCompare(b.year));
      const yearlyItems = [];
      let runningYearlyCumulativeBalance = new PointAmount(0);
      for (const yBucket of sortedYearBuckets) {
        runningYearlyCumulativeBalance = runningYearlyCumulativeBalance.add(yBucket.balance);
        const yearlyAvgRank =
          yBucket.gamesPlayed >= 1
            ? yBucket.effectiveRankSum.toAverageRank(yBucket.gamesPlayed, resolvedGameFormat)
            : null;
        yearlyItems.push(
          new YearlyPlayerStat({
            year: yBucket.year,
            gameFormat: resolvedGameFormat,
            sessionsPlayed: yBucket.sessionsPlayed,
            gamesPlayed: yBucket.gamesPlayed,
            averageRank: yearlyAvgRank,
            totalPoints: yBucket.totalPoints,
            balance: yBucket.balance,
            cumulativeBalance: runningYearlyCumulativeBalance,
          })
        );
      }

      const opponentItems = [];
      for (const oBucket of opponentBuckets.values()) {
        opponentItems.push(
          new OpponentStat({
            opponentId: oBucket.player.id(),
            opponentName: oBucket.player.name(),
            registrationIndex: oBucket.registrationIndex,
            coGamesPlayed: oBucket.coGamesPlayed,
            directPointDiff: oBucket.directPointDiff,
            directChipDiff: oBucket.directChipDiff,
            directBalanceDiff: oBucket.directBalanceDiff,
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
      resolvedTotalChips = totalChips;
      resolvedTotalBalance = totalBalance;
      resolvedAverageRank =
        gamesPlayed >= 1 ? effectiveRankSum.toAverageRank(gamesPlayed, resolvedGameFormat) : null;
      resolvedRankCounts = rankCounts;
      resolvedTobiCount = tobiCount;
      resolvedMonthlyStats = new MonthlyPlayerStatList(monthlyItems, { expectedTotalBalance: totalBalance });
      resolvedYearlyStats = new YearlyPlayerStatList(yearlyItems, { expectedTotalBalance: totalBalance });
      resolvedOpponentStats = new OpponentStatList(opponentItems);
    } else {
      resolvedPlayerId = params.playerId;
      resolvedPlayerName = params.playerName;
      resolvedIsSelf = params.isSelf ?? false;
      resolvedFilteredSessionCount = params.filteredSessionCount ?? params.sessionsPlayed ?? 0;
      resolvedSessionsPlayed = params.sessionsPlayed ?? 0;
      resolvedGamesPlayed = params.gamesPlayed ?? 0;
      resolvedTotalPoints = params.totalPoints ?? 0;
      resolvedTotalChips = params.totalChips ?? 0;
      resolvedTotalBalance = params.totalBalance ?? 0;
      resolvedAverageRank = params.averageRank ?? null;
      resolvedRankCounts = params.rankCounts ?? new RankCounts({ gameFormat: resolvedGameFormat });
      resolvedTobiCount = params.tobiCount ?? 0;
      resolvedMonthlyStats = params.monthlyStats ?? new MonthlyPlayerStatList();
      resolvedYearlyStats = params.yearlyStats ?? new YearlyPlayerStatList();
      resolvedOpponentStats = params.opponentStats ?? new OpponentStatList();
    }

    // 横断整合性・境界制約の一括検証（RULE-CMN-002/003, RULE-00600-003/004, RULE-00700-001/002）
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
      throw new Error(`対局数は0以上の整数である必要がある: ${String(resolvedGamesPlayed)}`);
    }
    if (typeof resolvedTotalChips !== 'number' || !Number.isSafeInteger(resolvedTotalChips)) {
      throw new Error(`総チップは1枚単位の整数である必要がある: ${String(resolvedTotalChips)}`);
    }
    if (
      typeof resolvedTobiCount !== 'number' ||
      !Number.isSafeInteger(resolvedTobiCount) ||
      resolvedTobiCount < 0 ||
      resolvedTobiCount > resolvedGamesPlayed
    ) {
      throw new Error(
        `トビ該当半荘数が対局数の範囲外である: トビ回数=${String(resolvedTobiCount)}, 対局数=${resolvedGamesPlayed}`
      );
    }

    const parsedTotalPoints =
      resolvedTotalPoints instanceof PointValue ? resolvedTotalPoints : new PointValue(resolvedTotalPoints);
    const parsedTotalBalance =
      resolvedTotalBalance instanceof PointAmount
        ? resolvedTotalBalance
        : new PointAmount(resolvedTotalBalance, { label: '期間内合計P' });

    let parsedRankCounts;
    if (resolvedRankCounts instanceof RankCounts) {
      if (!resolvedRankCounts.gameFormat().equals(resolvedGameFormat)) {
        throw new Error(
          `着順獲得回数の対局形式が通算成績と一致しない: 期待=${resolvedGameFormat.code()}, 実際=${resolvedRankCounts.gameFormat().code()}`
        );
      }
      parsedRankCounts = resolvedRankCounts;
    } else {
      parsedRankCounts = new RankCounts({ ...resolvedRankCounts, gameFormat: resolvedGameFormat });
    }
    parsedRankCounts.validateTotalGames(resolvedGamesPlayed);

    let parsedAverageRank = null;
    /** @type {Map<number, PercentageRate|null>} */
    const shareRateMap = new Map();
    let derivedRentaiRate = null;
    let derivedTobiRate = null;

    if (resolvedGamesPlayed === 0) {
      if (resolvedAverageRank !== null && resolvedAverageRank !== undefined) {
        throw new Error('対局数が0回のとき平均着順は指定できない');
      }
      if (!parsedTotalPoints.isZero()) {
        throw new Error(`対局数が0回のとき総スコアは0である必要がある: ${parsedTotalPoints.value()}`);
      }
      for (const rank of resolvedGameFormat.ranksIterable()) {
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
              gameFormat: resolvedGameFormat,
            })
          : new AverageRank(resolvedAverageRank, { gameFormat: resolvedGameFormat });
      for (const rank of resolvedGameFormat.ranksIterable()) {
        shareRateMap.set(rank, parsedRankCounts.shareRateOf(rank, resolvedGamesPlayed));
      }
      derivedRentaiRate = parsedRankCounts.rentaiRate(resolvedGamesPlayed);
      derivedTobiRate = new PercentageRate({
        numerator: resolvedTobiCount,
        denominator: resolvedGamesPlayed,
      });
    }

    if (!(resolvedMonthlyStats instanceof MonthlyPlayerStatList)) {
      throw new Error('月別集計は MonthlyPlayerStatList インスタンスである必要がある');
    }
    if (resolvedSessionsPlayed === 0 && !resolvedMonthlyStats.isEmpty()) {
      throw new Error('参加対局数が0件のとき月別集計は空である必要がある');
    }
    resolvedMonthlyStats.validateTotalBalance(parsedTotalBalance);

    if (!(resolvedYearlyStats instanceof YearlyPlayerStatList)) {
      throw new Error('年別集計は YearlyPlayerStatList インスタンスである必要がある');
    }
    if (resolvedSessionsPlayed === 0 && !resolvedYearlyStats.isEmpty()) {
      throw new Error('参加対局数が0件のとき年別集計は空である必要がある');
    }
    resolvedYearlyStats.validateTotalBalance(parsedTotalBalance);
    resolvedMonthlyStats.validateMatchesYearlyStats(resolvedYearlyStats);

    if (!(resolvedOpponentStats instanceof OpponentStatList)) {
      throw new Error('対戦相手別成績は OpponentStatList インスタンスである必要がある');
    }
    const normalizedId = resolvedPlayerId.trim();
    if (resolvedOpponentStats.findByOpponentId(normalizedId) !== null) {
      throw new Error(`表示対象プレイヤー自身が対戦相手別成績に含まれている: ${normalizedId}`);
    }

    this.#playerId = normalizedId;
    this.#playerName = resolvedPlayerName.trim();
    this.#gameFormat = resolvedGameFormat;
    this.#isSelf = resolvedIsSelf;
    this.#filteredSessionCount = resolvedFilteredSessionCount;
    this.#sessionsPlayed = resolvedSessionsPlayed;
    this.#gamesPlayed = Object.is(resolvedGamesPlayed, -0) ? 0 : resolvedGamesPlayed;
    this.#totalPoints = parsedTotalPoints;
    this.#totalChips = Object.is(resolvedTotalChips, -0) ? 0 : resolvedTotalChips;
    this.#totalBalance = parsedTotalBalance;
    this.#averageRank = parsedAverageRank;
    this.#rankCounts = parsedRankCounts;
    this.#rankShareRates = shareRateMap;
    this.#rentaiRate = derivedRentaiRate;
    this.#tobiCount = Object.is(resolvedTobiCount, -0) ? 0 : resolvedTobiCount;
    this.#tobiRate = derivedTobiRate;
    this.#monthlyStats = resolvedMonthlyStats;
    this.#yearlyStats = resolvedYearlyStats;
    this.#opponentStats = resolvedOpponentStats;
    Object.freeze(this);
  }

  /**
   * 表示対象プレイヤーの識別子を返す。
   * 通算成績画面と対戦相手別成績画面の表示対象引き継ぎに用いる。
   * @returns {string} プレイヤーID
   */
  playerId() {
    return this.#playerId;
  }

  /**
   * 表示対象プレイヤーの名称を返す。
   * ユーザ変更表示および対戦相手別成績画面の見出し表示に用いる。
   * @returns {string} プレイヤー名
   */
  playerName() {
    return this.#playerName;
  }

  /**
   * 本通算成績の集計対象となった対局形式区分を返す。
   * 4人戦成績・3人戦成績の見出し・順位行数切替に用いる。
   * @returns {GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#gameFormat;
  }

  /**
   * 本通算成績の対局形式区分コード文字列を返す。
   * @returns {'FOUR_PLAYER'|'THREE_PLAYER'} 対局形式区分コード
   */
  gameFormatCode() {
    return this.#gameFormat.code();
  }

  /**
   * 本通算成績で対象とする順位番号（4人セット `1..4` / 3人セット `1..3`）を昇順で走査する反復子を返す。
   * @returns {Iterator<number>} 順位番号反復子
   */
  ranksIterable() {
    return this.#gameFormat.ranksIterable();
  }

  /**
   * 表示対象プレイヤーが「自分」に設定されているかを返す。
   * 表示対象プレイヤーの「自分」該当判定に用いる。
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
   * 対象セッション群のうち表示対象プレイヤーが `対局参加者ストア` に含まれる参加対局数を返す。
   * 参加セッション有無の判定に用いる。
   * @returns {number} 参加対局数
   */
  sessionsPlayed() {
    return this.#sessionsPlayed;
  }

  /**
   * 対象セッション群における表示対象プレイヤーの対局数（抜け番除外の実参加半荘数）を返す。
   * 4人戦成績／3人戦成績カードの `対局数` 表示および0回判定に用いる。
   * @returns {number} 対局数
   */
  gamesPlayed() {
    return this.#gamesPlayed;
  }

  /**
   * 非損益項目の表示規則に従い、対局数を先頭符号なしの文字列へ整形して返す。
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
   * 対局数に対する非損益文字色トーン区分を返す。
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
   * 通算の総スコア（半荘最終pt通算合計）オブジェクトを返す。
   * 4人戦成績／3人戦成績カードの `総スコア` 表示に用いる。
   * @returns {PointValue} 総スコア
   */
  totalPoints() {
    return this.#totalPoints;
  }

  /**
   * 対象セッションにおける総チップ（チップ増減枚数合計）を返す。
   * 4人戦成績／3人戦成績カードの `総チップ` 参照に用いる。
   * @returns {number} 総チップ枚数
   */
  totalChips() {
    return this.#totalChips;
  }

  /**
   * 損益項目の表示規則に従い、総チップを正数 `+` 付与で文字列整形して返す。
   * 既定では末尾に `枚` を付与し、`withUnit: false` 指定時は数値と符号のみを返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みの総チップ文字列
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
    if (this.#totalChips === 0) {
      return `0${suffix}`;
    }
    if (this.#totalChips > 0) {
      return `+${this.#totalChips}${suffix}`;
    }
    return `${this.#totalChips}${suffix}`;
  }

  /**
   * 総チップの文字色トーン区分を返す。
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
   * 場代を含まない期間内合計P（`スコア換算分 + チップ換算分` の合計）オブジェクトを返す。
   * 複合グラフの期間内合計P表示および月別単月合計P合計との整合確認に用いる。
   * @returns {PointAmount} 期間内合計P
   */
  totalBalance() {
    return this.#totalBalance;
  }

  /**
   * 通算の平均着順オブジェクトを返す。
   * 対局数が0回の場合は `null` を返す。
   * @returns {AverageRank|null} 平均着順または `null`
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 通算の平均着順を表示用文字列として返す。
   * 1回以上は小数第2位固定・符号なし文字列、0回時は `—` を返す。
   * @returns {string} 平均着順表示文字列
   */
  averageRankText() {
    return this.#averageRank !== null ? this.#averageRank.format() : '—';
  }

  /**
   * 通算の平均着順に対する文字色トーン区分を返す。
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
   * 通算の着順獲得回数オブジェクト（4人セット `1着〜4着` / 3人セット `1着〜3着`）を返す。
   * 4人戦成績／3人戦成績カードの着順獲得回数参照に用いる。
   * @returns {RankCounts} 着順獲得回数
   */
  rankCounts() {
    return this.#rankCounts;
  }

  /**
   * 指定順位（4人セット `1〜4` / 3人セット `1〜3`）の着順構成比オブジェクトを返す。
   * 対局数が0回の場合は `null` を返し、対局形式の範囲外の順位番号はエラーを送出する。
   * @param {number} rank 順位番号（4人セット `1〜4` / 3人セット `1〜3`）
   * @returns {PercentageRate|null} 着順構成比または `null`
   */
  rankShareRateOf(rank) {
    this.#rankCounts.countOf(rank);
    return this.#rankShareRates.get(rank) ?? null;
  }

  /**
   * 指定順位（4人セット `1〜4` / 3人セット `1〜3`）の着順構成比を表示用文字列として返す。
   * 1回以上は0.1%単位の小数第1位固定文字列、0回時は `—` を返す。
   * @param {number} rank 順位番号（4人セット `1〜4` / 3人セット `1〜3`）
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
   * 指定順位（4人セット `1〜4` / 3人セット `1〜3`）の着順構成比に対する文字色トーン区分を返す。
   * 分母1回以上は `0.0%` を含め標準文字色 `positive`、分母0回（`—` 表示）は補助文字色 `zero` を返す。
   * @param {number} rank 順位番号（4人セット `1〜4` / 3人セット `1〜3`）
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
   * 通算の連対率オブジェクトを返す。
   * 対局数が0回の場合は `null` を返す。
   * @returns {PercentageRate|null} 連対率または `null`
   */
  rentaiRate() {
    return this.#rentaiRate;
  }

  /**
   * 通算の連対率を表示用文字列として返す。
   * 1回以上は小数第1位固定文字列、0回時は `—` を返す。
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
   * 分母1回以上は `0.0%` を含め標準文字色 `positive`、分母0回は補助文字色 `zero` を返す。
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
   * 適用計算ルールのトビ設定が `ON` かつ `入力素点 < 0` となった該当半荘数を返す。
   * 飛び率算出の分子確認および整合検証に用いる。
   * @returns {number} トビ該当半荘数
   */
  tobiCount() {
    return this.#tobiCount;
  }

  /**
   * 通算の飛び率オブジェクト（`該当半荘数 ÷ 対局数 × 100`）を返す。
   * 対局数が0回の場合は `null` を返す。
   * @returns {PercentageRate|null} 飛び率または `null`
   */
  tobiRate() {
    return this.#tobiRate;
  }

  /**
   * 通算の飛び率を表示用文字列として返す。
   * 1回以上は小数第1位固定文字列、0回時は `—` を返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 飛び率文字列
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
   * 通算の飛び率に対する文字色トーン区分を返す。
   * 分母1回以上は `0.0%` を含め標準文字色 `positive`、分母0回は補助文字色 `zero` を返す。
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
   * 月別集計および複合グラフ推移データ一覧オブジェクトを返す。
   * 通算成績画面 `00600` の月別データ参照に用いる。
   * @returns {MonthlyPlayerStatList} 月別集計一覧
   */
  monthlyStats() {
    return this.#monthlyStats;
  }

  /**
   * 年別集計および年別複合グラフ推移データ一覧オブジェクトを返す。
   * 通算成績画面 `00600` の年別複合グラフ・年別集計一覧および対象年切替に用いる。
   * @returns {YearlyPlayerStatList} 年別集計一覧
   */
  yearlyStats() {
    return this.#yearlyStats;
  }

  /**
   * `RULE-00600-004` の対象年数基準に従い、初期表示および再抽出時の推移粒度区分を返す。
   * 対象年数が2年以上のときは `'yearly'`、1年以下（0件を含む）のときは `'monthly'` を返す。
   * @returns {'yearly'|'monthly'} 初期推移粒度区分
   */
  defaultTrendGranularity() {
    return this.#yearlyStats.defaultGranularity();
  }

  /**
   * 指定された対象年（`YYYY`）に属する月別集計を、選択年先頭月0起点の累積合計Pへ再計算して返す。
   * 書式不正または対象データに存在しない年が指定された場合はエラーを送出して処理を停止する。
   * @param {string} year 表示対象の対局年（`YYYY`）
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

  /**
   * 同一半荘同卓基準の対戦相手別直接差成績一覧オブジェクトを返す。
   * 対戦相手別成績画面 `00700` の相手別直接差カード一覧描画に用いる。
   * @returns {OpponentStatList} 対戦相手別成績一覧
   */
  opponentStats() {
    return this.#opponentStats;
  }
}
