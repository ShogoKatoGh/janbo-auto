import { EffectiveRank } from './EffectiveRank.js';
import { GameDate } from './GameDate.js';
import { GameFormat } from './GameFormat.js';
import { PlayerList } from './PlayerList.js';
import { PointAmount } from './PointAmount.js';
import { PointValue } from './PointValue.js';
import { RankCounts } from './RankCounts.js';
import { ScoringRule } from './ScoringRule.js';
import { TransferItem } from './TransferItem.js';

/**
 * 対局セッション1件分のポイント移動リストおよびメンバー別集計内訳を表す不変結果クラスである。
 * 全半荘集計、スコア換算分・チップ換算分・場代を含まない合計P・場代5方式配分・差引・最小移動明細の算出、不一致抑止、および共有テキスト出力を担う。
 */
export class SettlementResult {
  /** @type {string} */
  #sessionId;
  /** @type {string} */
  #sessionDate;
  /** @type {GameFormat} */
  #gameFormat;
  /** @type {string[]} */
  #playerIds;
  /** @type {Map<string, object>} */
  #memberStats;
  /** @type {Map<string, object>} */
  #calculatedGames;
  /** @type {PointAmount} */
  #totalFee;
  /** @type {PointAmount} */
  #feeShareSum;
  /** @type {number} */
  #chipSum;
  /** @type {PointAmount} */
  #gameBalanceSum;
  /** @type {PointAmount} */
  #settlementSum;
  /** @type {boolean} */
  #negativeTotalFee;
  /** @type {boolean} */
  #chipMismatch;
  /** @type {boolean} */
  #manualFeeMismatch;
  /** @type {string|null} */
  #negativeTotalFeeWarning;
  /** @type {string|null} */
  #chipWarning;
  /** @type {string|null} */
  #manualFeeWarning;
  /** @type {string[]} */
  #warnings;
  /** @type {boolean} */
  #transfersSuppressed;
  /** @type {TransferItem[]} */
  #transfers;

  /**
   * 対局セッション情報と適用計算ルールから対局集計結果を算出してオブジェクトを生成する。
   * 全半荘ポイント計算、スコア換算分端数調整、場代5方式配分、整合性検証、不一致抑止判定、および最小移動回数算出を一貫実行する。
   * @param {{
   *   sessionId: string,
   *   sessionDate: string|Date|GameDate,
   *   playerIds: string[],
   *   rate: PointAmount|number,
   *   chipPrice: PointAmount|number,
   *   chipsByPlayerId: Map<string, number>,
   *   feePaymentsByPlayerId: Map<string, PointAmount>,
   *   feeSplitMode: 'equal'|'games'|'last'|'top'|'manual',
   *   manualFeeSharesByPlayerId: Map<string, PointAmount>,
   *   games: import('./HalfGame.js').HalfGame[],
   *   settledTransfers?: Iterable<TransferItem>,
   *   rule: ScoringRule|null
   * }} params 集計計算入力
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('集計計算パラメータが必須である');
    }
    const {
      sessionId,
      sessionDate,
      playerIds,
      rate,
      chipPrice,
      chipsByPlayerId,
      feePaymentsByPlayerId,
      feeSplitMode,
      manualFeeSharesByPlayerId,
      games,
      settledTransfers = [],
      rule,
    } = params;

    const format = GameFormat.resolveCompatibleFrom(params);
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('集計計算の対象セッションIDは非空文字列である必要がある');
    }
    if (rule !== null && !(rule instanceof ScoringRule)) {
      throw new Error('集計計算の適用ルールは ScoringRule インスタンスである必要がある');
    }
    if (rule !== null && !rule.gameFormat().equals(format)) {
      throw new Error(
        `集計計算の対局形式と適用計算ルールの対局形式が一致しない: 対局形式=${format.code()}, ルール=${rule.gameFormat().code()}`
      );
    }
    if (!Array.isArray(playerIds) || playerIds.length === 0) {
      throw new Error('集計計算の参加メンバーID一覧は非空配列である必要がある');
    }
    if (!(chipsByPlayerId instanceof Map)) {
      throw new Error('チップ枚数マップは Map インスタンスである必要がある');
    }
    if (!(feePaymentsByPlayerId instanceof Map)) {
      throw new Error('場代立替マップは Map インスタンスである必要がある');
    }
    if (!(manualFeeSharesByPlayerId instanceof Map)) {
      throw new Error('手動場代負担マップは Map インスタンスである必要がある');
    }
    if (!Array.isArray(games)) {
      throw new Error('集計計算の半荘一覧は配列である必要がある');
    }
    if (!settledTransfers || typeof settledTransfers[Symbol.iterator] !== 'function') {
      throw new Error('完了済み移動明細一覧は反復可能である必要がある');
    }

    const savedList = [...settledTransfers];
    for (const saved of savedList) {
      if (!(saved instanceof TransferItem)) {
        throw new Error('完了済み移動明細は TransferItem インスタンスである必要がある');
      }
    }

    const parsedSessionDate = new GameDate(sessionDate);
    const rateAmount =
      rate instanceof PointAmount
        ? new PointAmount(rate.value(), { nonNegative: true, label: '換算' })
        : new PointAmount(rate, { nonNegative: true, label: '換算' });
    const chipPriceAmount =
      chipPrice instanceof PointAmount
        ? new PointAmount(chipPrice.value(), { nonNegative: true, label: 'チップ換算' })
        : new PointAmount(chipPrice, { nonNegative: true, label: 'チップ換算' });

    const normalizedPlayerIds = [];
    const orderIndexMap = new Map();
    for (let idx = 0; idx < playerIds.length; idx += 1) {
      const pid = playerIds[idx];
      if (typeof pid !== 'string' || pid.trim().length === 0) {
        throw new Error(`集計計算の参加メンバーIDが不正である: ${String(pid)}`);
      }
      const trimmedPid = pid.trim();
      if (orderIndexMap.has(trimmedPid)) {
        throw new Error(`集計計算の参加メンバーが重複している: ${trimmedPid}`);
      }
      orderIndexMap.set(trimmedPid, idx);
      normalizedPlayerIds.push(trimmedPid);
    }

    this.#sessionId = sessionId.trim();
    this.#sessionDate = parsedSessionDate.toIsoString();
    this.#gameFormat = format;
    this.#playerIds = normalizedPlayerIds;
    this.#memberStats = new Map();
    this.#calculatedGames = new Map();

    for (let idx = 0; idx < this.#playerIds.length; idx += 1) {
      const pid = this.#playerIds[idx];
      const feePaidRaw = feePaymentsByPlayerId.get(pid);
      const feePaidAmount =
        feePaidRaw instanceof PointAmount
          ? feePaidRaw
          : new PointAmount(feePaidRaw ?? 0, { label: `場代立替(${pid})` });
      const chipVal = chipsByPlayerId.get(pid) ?? 0;
      if (typeof chipVal !== 'number' || !Number.isSafeInteger(chipVal)) {
        throw new Error(`チップ枚数は1枚単位の整数である必要がある: ${pid}=${String(chipVal)}`);
      }
      this.#memberStats.set(pid, {
        playerId: pid,
        orderIndex: idx,
        gamesPlayed: 0,
        rankCounts: new RankCounts({ gameFormat: format }),
        effectiveRankSum: new EffectiveRank(0),
        averageRank: null,
        averageRankText: '—',
        totalPoints: new PointValue(0),
        chips: Object.is(chipVal, -0) ? 0 : chipVal,
        pointAmount: new PointAmount(0),
        chipAmount: new PointAmount(0),
        gameBalance: new PointAmount(0),
        feePaid: feePaidAmount,
        feeShare: new PointAmount(0),
        settlementNet: new PointAmount(0),
      });
    }

    // 全半荘のポイント計算・実効着順集計とメンバー別平均着順算出（RULE-00100-008, RULE-00200-007）
    for (const game of games) {
      if (!game.gameFormat().equals(format)) {
        throw new Error(
          `集計計算の半荘対局形式がセッションと一致しない: 半荘=${game.gameFormat().code()}, セッション=${format.code()}`
        );
      }
      const calc = game.calculate(rule);
      this.#calculatedGames.set(game.id(), calc);
      for (const entryResult of calc) {
        const stat = this.#memberStats.get(entryResult.playerId);
        if (!stat) {
          throw new Error(`半荘明細のプレイヤーがセッション参加者に存在しない: ${entryResult.playerId}`);
        }
        stat.gamesPlayed += 1;
        stat.rankCounts = stat.rankCounts.addRank(entryResult.rank);
        stat.effectiveRankSum = stat.effectiveRankSum.add(entryResult.effectiveRank);
        stat.totalPoints = stat.totalPoints.add(entryResult.totalPoint);
      }
    }

    for (const pid of this.#playerIds) {
      const stat = this.#memberStats.get(pid);
      stat.rankCounts.validateTotalGames(stat.gamesPlayed);
      if (stat.gamesPlayed >= 1) {
        stat.averageRank = stat.effectiveRankSum.toAverageRank(stat.gamesPlayed, format);
        stat.averageRankText = stat.averageRank.format();
      }
    }

    // スコア換算分（端数は通算合計pt最下位者・同点時は参加登録順末尾で調整）・チップ換算分・場代除外の合計P（RULE-00200-002）
    let pointAmountSum = new PointAmount(0);
    for (const pid of this.#playerIds) {
      const stat = this.#memberStats.get(pid);
      stat.pointAmount = stat.totalPoints.multiplyToPointAmount(rateAmount);
      pointAmountSum = pointAmountSum.add(stat.pointAmount);
    }

    if (!pointAmountSum.isZero() && this.#playerIds.length > 0) {
      const sortedForLowest = [...this.#playerIds].sort((a, b) => {
        const diff = this.#memberStats.get(a).totalPoints.compareTo(this.#memberStats.get(b).totalPoints);
        if (diff !== 0) return diff;
        return orderIndexMap.get(b) - orderIndexMap.get(a);
      });
      const lowestStat = this.#memberStats.get(sortedForLowest[0]);
      lowestStat.pointAmount = lowestStat.pointAmount.subtract(pointAmountSum);
    }

    let chipSum = 0;
    let gameBalanceSum = new PointAmount(0);
    for (const pid of this.#playerIds) {
      const stat = this.#memberStats.get(pid);
      stat.chipAmount = chipPriceAmount.multiply(stat.chips);
      stat.gameBalance = stat.pointAmount.add(stat.chipAmount);
      chipSum += stat.chips;
      gameBalanceSum = gameBalanceSum.add(stat.gameBalance);
    }
    this.#chipSum = Object.is(chipSum, -0) ? 0 : chipSum;
    this.#gameBalanceSum = gameBalanceSum;

    if ((this.#chipSum === 0 || chipPriceAmount.isZero()) && !gameBalanceSum.isZero()) {
      throw new Error(`全員の合計Pの合計が0Pと一致しない: 合計=${gameBalanceSum.value()}P`);
    }

    // 場代総額と場代割り勘方法5方式による場代負担配分（RULE-00200-003, RULE-00200-004）
    let totalFee = new PointAmount(0);
    for (const pid of this.#playerIds) {
      totalFee = totalFee.add(this.#memberStats.get(pid).feePaid);
    }
    this.#totalFee = totalFee;
    this.#negativeTotalFee = totalFee.isNegative();

    if (feeSplitMode === 'manual') {
      for (const pid of this.#playerIds) {
        const stat = this.#memberStats.get(pid);
        const manualRaw = manualFeeSharesByPlayerId.get(pid);
        stat.feeShare =
          manualRaw instanceof PointAmount
            ? new PointAmount(manualRaw.value(), { nonNegative: true, label: `各自の場代負担(${pid})` })
            : new PointAmount(manualRaw ?? 0, { nonNegative: true, label: `各自の場代負担(${pid})` });
      }
    } else if (feeSplitMode === 'last') {
      if (totalFee.isPositive() && this.#playerIds.length > 0) {
        const sortedForLast = [...this.#playerIds].sort((a, b) => {
          const diff = this.#memberStats.get(a).totalPoints.compareTo(this.#memberStats.get(b).totalPoints);
          if (diff !== 0) return diff;
          return orderIndexMap.get(b) - orderIndexMap.get(a);
        });
        this.#memberStats.get(sortedForLast[0]).feeShare = totalFee;
      }
    } else if (feeSplitMode === 'top') {
      if (totalFee.isPositive() && this.#playerIds.length > 0) {
        const sortedForTop = [...this.#playerIds].sort((a, b) => {
          const diff = this.#memberStats.get(b).totalPoints.compareTo(this.#memberStats.get(a).totalPoints);
          if (diff !== 0) return diff;
          return orderIndexMap.get(a) - orderIndexMap.get(b);
        });
        this.#memberStats.get(sortedForTop[0]).feeShare = totalFee;
      }
    } else if (feeSplitMode === 'equal' || feeSplitMode === 'games') {
      if (totalFee.isPositive() && this.#playerIds.length > 0) {
        const rawWeights = this.#playerIds.map((pid) =>
          feeSplitMode === 'games' ? this.#memberStats.get(pid).gamesPlayed : 1
        );
        const totalRawWeight = rawWeights.reduce((acc, w) => acc + w, 0);
        const weights = totalRawWeight > 0 ? rawWeights : this.#playerIds.map(() => 1);
        const weightSum = weights.reduce((acc, w) => acc + w, 0);

        const allocations = this.#playerIds.map((pid, idx) => {
          const numerator = totalFee.value() * weights[idx];
          const floorAmount = Math.floor(numerator / weightSum);
          const remainderPart = numerator % weightSum;
          return { pid, orderIndex: idx, floorAmount, remainderPart };
        });

        let floorSum = 0;
        for (const item of allocations) {
          floorSum += item.floorAmount;
        }
        const remainderPoints = totalFee.value() - floorSum;
        const rankedByRemainder = [...allocations].sort((a, b) => {
          const diff = b.remainderPart - a.remainderPart;
          return diff !== 0 ? diff : a.orderIndex - b.orderIndex;
        });
        for (let idx = 0; idx < remainderPoints; idx += 1) {
          rankedByRemainder[idx].floorAmount += 1;
        }
        for (const item of allocations) {
          this.#memberStats.get(item.pid).feeShare = new PointAmount(item.floorAmount, { nonNegative: true });
        }
      }
    } else {
      throw new Error(`未定義の場代割り勘方法である: ${String(feeSplitMode)}`);
    }

    // 一括相殺の差引（合計P + 場代立替 - 場代負担）算出（RULE-00200-005）
    let feeShareSum = new PointAmount(0);
    let settlementSum = new PointAmount(0);
    for (const pid of this.#playerIds) {
      const stat = this.#memberStats.get(pid);
      feeShareSum = feeShareSum.add(stat.feeShare);
      stat.settlementNet = stat.gameBalance.add(stat.feePaid).subtract(stat.feeShare);
      settlementSum = settlementSum.add(stat.settlementNet);
    }
    this.#feeShareSum = feeShareSum;
    this.#settlementSum = settlementSum;

    if (feeSplitMode !== 'manual' && !this.#negativeTotalFee && !this.#feeShareSum.equals(this.#totalFee)) {
      throw new Error(
        `場代負担の全員合計が場代総額と一致しない: 負担合計=${this.#feeShareSum.value()}P, 場代総額=${this.#totalFee.value()}P`
      );
    }

    // 不一致検知・ゼロサム整合性検証・最小移動回数算出（RULE-00200-003, RULE-00200-004, RULE-00200-005, RULE-00200-006）
    this.#chipMismatch = chipPriceAmount.isPositive() && this.#chipSum !== 0;
    this.#manualFeeMismatch = feeSplitMode === 'manual' && !this.#feeShareSum.equals(this.#totalFee);
    this.#transfersSuppressed = this.#negativeTotalFee || this.#chipMismatch || this.#manualFeeMismatch;

    if (this.#negativeTotalFee) {
      this.#negativeTotalFeeWarning = `場代総額が0P未満になっている（現在: ${this.#totalFee.format({ withUnit: true })}）。場代立替を調整し、場代総額を0P以上にする必要がある。`;
    } else {
      this.#negativeTotalFeeWarning = null;
    }

    if (this.#chipMismatch) {
      const sign = this.#chipSum > 0 ? `+${this.#chipSum}` : String(this.#chipSum);
      this.#chipWarning = `チップ合計が0枚と一致しない（現在: ${sign}枚）。合計を0枚に調整する必要がある。`;
    } else {
      this.#chipWarning = null;
    }

    if (this.#manualFeeMismatch) {
      const diff = this.#feeShareSum.subtract(this.#totalFee);
      this.#manualFeeWarning = `各自の場代負担（手動指定）の合計が場代総額と一致しない（負担合計: ${this.#feeShareSum.format({ withUnit: true })}, 場代総額: ${this.#totalFee.format({ withUnit: true })}, 差分: ${diff.format({ signed: true, withUnit: true })}）。`;
    } else {
      this.#manualFeeWarning = null;
    }

    this.#warnings = [this.#negativeTotalFeeWarning, this.#chipWarning, this.#manualFeeWarning].filter(
      (msg) => msg !== null
    );

    if (!this.#negativeTotalFee && !this.#chipMismatch && !this.#manualFeeMismatch && !this.#settlementSum.isZero()) {
      throw new Error(`全員の差引合計が0Pと一致しない: 合計=${this.#settlementSum.value()}P`);
    }

    if (this.#transfersSuppressed) {
      this.#transfers = [];
    } else {
      const nonZeroBalances = [];
      for (const pid of this.#playerIds) {
        const net = this.#memberStats.get(pid).settlementNet;
        if (!net.isZero()) {
          nonZeroBalances.push({ playerId: pid, amount: net.value() });
        }
      }
      if (nonZeroBalances.length === 0) {
        this.#transfers = [];
      } else {
        const bestState = {
          bestCount: nonZeroBalances.length,
          transfers: null,
        };
        this.#searchMinTransfers(nonZeroBalances, nonZeroBalances.length, [], bestState, orderIndexMap);
        if (!bestState.transfers) {
          throw new Error('ポイント移動リストの最小移動明細算出に失敗した');
        }
        this.#transfers = bestState.transfers.map((entry) => {
          const candidate = new TransferItem({
            fromPlayerId: entry.fromPlayerId,
            toPlayerId: entry.toPlayerId,
            amount: entry.amount,
            settled: false,
          });
          const isAlreadySettled = savedList.some((saved) => saved.matches(candidate));
          return isAlreadySettled ? candidate.withSettled(true) : candidate;
        });
      }
    }

    Object.freeze(this);
  }

  /**
   * 最小移動回数探索の再帰本体である。
   * 非ゼロ差引の移動元・移動先ペアすべてに対して相殺移動を試行し、下界枝刈りとタイブレーク比較で最適解を一意決定する。
   * @param {Array<{ playerId: string, amount: number }>} workingBalances 作業用差引配列
   * @param {number} remainingNonZero 残存非ゼロ人数
   * @param {Array<{ fromPlayerId: string, toPlayerId: string, amount: number }>} currentPath 現在の移動経路
   * @param {{ bestCount: number, transfers: Array<{ fromPlayerId: string, toPlayerId: string, amount: number }>|null }} bestState 最良解状態
   * @param {Map<string, number>} orderIndexMap 参加登録順マップ
   */
  #searchMinTransfers(workingBalances, remainingNonZero, currentPath, bestState, orderIndexMap) {
    if (remainingNonZero === 0) {
      const sortedPath = [...currentPath].sort((a, b) => {
        if (b.amount !== a.amount) return b.amount - a.amount;
        const fromDiff = (orderIndexMap.get(a.fromPlayerId) ?? 0) - (orderIndexMap.get(b.fromPlayerId) ?? 0);
        if (fromDiff !== 0) return fromDiff;
        return (orderIndexMap.get(a.toPlayerId) ?? 0) - (orderIndexMap.get(b.toPlayerId) ?? 0);
      });

      if (bestState.transfers === null || sortedPath.length < bestState.bestCount) {
        bestState.bestCount = sortedPath.length;
        bestState.transfers = sortedPath;
        return;
      }

      if (sortedPath.length === bestState.bestCount) {
        for (let idx = 0; idx < sortedPath.length; idx += 1) {
          const cand = sortedPath[idx];
          const best = bestState.transfers[idx];
          if (cand.amount !== best.amount) {
            if (cand.amount > best.amount) {
              bestState.transfers = sortedPath;
            }
            return;
          }
          const candFrom = orderIndexMap.get(cand.fromPlayerId) ?? 0;
          const bestFrom = orderIndexMap.get(best.fromPlayerId) ?? 0;
          if (candFrom !== bestFrom) {
            if (candFrom < bestFrom) {
              bestState.transfers = sortedPath;
            }
            return;
          }
          const candTo = orderIndexMap.get(cand.toPlayerId) ?? 0;
          const bestTo = orderIndexMap.get(best.toPlayerId) ?? 0;
          if (candTo !== bestTo) {
            if (candTo < bestTo) {
              bestState.transfers = sortedPath;
            }
            return;
          }
        }
      }
      return;
    }

    const lowerBound = currentPath.length + Math.ceil(remainingNonZero / 2);
    if (lowerBound > bestState.bestCount) {
      return;
    }

    for (let dIdx = 0; dIdx < workingBalances.length; dIdx += 1) {
      if (workingBalances[dIdx].amount >= 0) continue;
      for (let cIdx = 0; cIdx < workingBalances.length; cIdx += 1) {
        if (workingBalances[cIdx].amount <= 0) continue;
        const outgoing = -workingBalances[dIdx].amount;
        const incoming = workingBalances[cIdx].amount;
        const moveAmount = outgoing < incoming ? outgoing : incoming;

        workingBalances[dIdx].amount += moveAmount;
        workingBalances[cIdx].amount -= moveAmount;
        let cleared = 0;
        if (workingBalances[dIdx].amount === 0) cleared += 1;
        if (workingBalances[cIdx].amount === 0) cleared += 1;

        currentPath.push({
          fromPlayerId: workingBalances[dIdx].playerId,
          toPlayerId: workingBalances[cIdx].playerId,
          amount: moveAmount,
        });

        this.#searchMinTransfers(
          workingBalances,
          remainingNonZero - cleared,
          currentPath,
          bestState,
          orderIndexMap
        );

        currentPath.pop();
        workingBalances[dIdx].amount -= moveAmount;
        workingBalances[cIdx].amount += moveAmount;
      }
    }
  }

  /**
   * 算出された単一のポイント移動リストを順方向で走査する反復子を返す。
   * 不一致抑止時および全員差引0P時は0件の反復子を返す。
   * @returns {Iterator<TransferItem>} 移動明細反復子
   */
  [Symbol.iterator]() {
    return this.#transfers[Symbol.iterator]();
  }

  /**
   * 集計対象の対局セッションIDを返す。
   * 結果とセッションの紐付け確認に用いる。
   * @returns {string} セッションID
   */
  sessionId() {
    return this.#sessionId;
  }

  /**
   * 集計対象の対局形式区分を返す。
   * 形式別の表示・検証参照に用いる。
   * @returns {GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#gameFormat;
  }

  /**
   * 場代総額（場代立替の全員合計）を返す。
   * 集計画面の合計表示および手動指定時の負担合計一致検証に用いる。
   * @returns {number} 場代総額（P）
   */
  totalFee() {
    return this.#totalFee.value();
  }

  /**
   * 場代総額のポイント量小粒オブジェクトを返す。
   * 集計画面での書式整形および符号・文字色トーン判定に用いる。
   * @returns {PointAmount} 場代総額オブジェクト
   */
  totalFeeAmount() {
    return this.#totalFee;
  }

  /**
   * 場代負担の全員合計を返す。
   * 手動指定時の負担合計と場代総額の一致検証に用いる。
   * @returns {number} 場代負担合計（P）
   */
  feeShareSum() {
    return this.#feeShareSum.value();
  }

  /**
   * チップ増減枚数の全員合計を返す。
   * 0枚一致確認とズレ警告表示に用いる。
   * @returns {number} チップ合計枚数
   */
  chipSum() {
    return this.#chipSum;
  }

  /**
   * 全員の場代を含まない合計P（スコア換算分＋チップ換算分）の合計を返す。
   * チップ整合時は常に `0` となる。
   * @returns {number} 合計Pの全員合計（P）
   */
  gameBalanceSum() {
    return this.#gameBalanceSum.value();
  }

  /**
   * 全員の差引合計を返す。
   * 全整合時は常に `0` となる。
   * @returns {number} 差引合計（P）
   */
  settlementSum() {
    return this.#settlementSum.value();
  }

  /**
   * 場代総額が0P未満のマイナス状態かを返す。
   * 場代総額マイナス不一致案内およびポイント移動リスト抑止判定に用いる。
   * @returns {boolean} 場代総額が負数であれば `true`
   */
  hasNegativeTotalFee() {
    return this.#negativeTotalFee;
  }

  /**
   * チップ換算が正かつチップ合計が0枚不一致の状態かを返す。
   * チップ不一致警告およびポイント移動リストの抑止判定に用いる。
   * @returns {boolean} チップ不一致であれば `true`
   */
  hasChipMismatch() {
    return this.#chipMismatch;
  }

  /**
   * 手動指定時に負担合計が場代総額と不一致の状態かを返す。
   * 手動場代不一致警告およびポイント移動リストの抑止判定に用いる。
   * @returns {boolean} 手動場代不一致であれば `true`
   */
  hasManualFeeMismatch() {
    return this.#manualFeeMismatch;
  }

  /**
   * 場代総額マイナス、チップ合計不一致、または手動指定時の負担合計不一致により、移動明細算出・完了チェック・集計テキスト出力が抑止中かを返す。
   * ポイント移動リストの不一致案内表示およびコピーボタン活性制御に用いる。
   * @returns {boolean} 抑止中であれば `true`
   */
  isTransferSuppressed() {
    return this.#transfersSuppressed;
  }

  /**
   * 場代総額マイナスに関する解消案内メッセージを返す。
   * 場代総額が0P以上の場合は `null` を返す。
   * @returns {string|null} 場代総額マイナス不一致案内メッセージまたは `null`
   */
  negativeTotalFeeWarningMessage() {
    return this.#negativeTotalFeeWarning;
  }

  /**
   * チップ合計不一致に関する解消案内メッセージを返す。
   * チップが整合している場合は `null` を返す。
   * @returns {string|null} チップ不一致案内メッセージまたは `null`
   */
  chipWarningMessage() {
    return this.#chipWarning;
  }

  /**
   * 手動指定時の負担合計不一致に関する解消案内メッセージを返す。
   * 場代負担が整合している場合は `null` を返す。
   * @returns {string|null} 手動場代不一致案内メッセージまたは `null`
   */
  manualFeeWarningMessage() {
    return this.#manualFeeWarning;
  }

  /**
   * セッション全体で発生中の不一致解消案内メッセージを返す。
   * すべての集計値が整合している場合は `null` を返す。
   * @returns {string|null} 不一致解消案内メッセージまたは `null`
   */
  warningMessage() {
    if (this.#warnings.length === 0) {
      return null;
    }
    return this.#warnings.join(' ');
  }

  /**
   * 算出されたポイント移動リストの移動明細件数を返す。
   * 不一致抑止時および全員差引0P時は `0` を返す。
   * @returns {number} 移動明細件数
   */
  transferCount() {
    return this.#transfers.length;
  }

  /**
   * 指定インデックス（0始まり）の移動明細を取得して返す。
   * 範囲外または非整数のインデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりのインデックス
   * @returns {TransferItem} 該当移動明細
   */
  transferAt(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#transfers.length) {
      throw new Error(`移動明細インデックスが範囲外である: ${String(index)}`);
    }
    return this.#transfers[index];
  }

  /**
   * 指定された移動元・移動先ペアの移動明細を検索して返す。
   * 該当ペアが存在しない場合または不一致抑止中の場合は `null` を返す。
   * @param {string} fromPlayerId 移動元ID
   * @param {string} toPlayerId 移動先ID
   * @returns {TransferItem|null} 該当移動明細または `null`
   */
  findTransfer(fromPlayerId, toPlayerId) {
    return (
      this.#transfers.find(
        (item) => item.fromPlayerId() === fromPlayerId && item.toPlayerId() === toPlayerId
      ) ?? null
    );
  }

  /**
   * 保存済みの完了移動明細が現在のポイント移動リスト内で同一ペア・同一移動ポイントのまま維持されているかを判定する。
   * 不一致抑止中または移動ペア・移動ポイントが変化した場合は `false` を返す。
   * @param {TransferItem} savedTransfer 保存済みの完了移動明細
   * @returns {boolean} 同一ペア・同一移動ポイントで維持されていれば `true`
   */
  hasMatchingTransfer(savedTransfer) {
    if (!(savedTransfer instanceof TransferItem)) {
      throw new Error('照合対象は TransferItem インスタンスである必要がある');
    }
    if (this.#transfersSuppressed) {
      return false;
    }
    return this.#transfers.some((current) => current.matches(savedTransfer));
  }

  /**
   * 指定メンバーの集計内訳を取得する。
   * 存在しないメンバーIDが指定された場合は対象不在エラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {object} メンバー別集計内訳
   */
  memberStat(playerId) {
    const stat = this.#memberStats.get(playerId);
    if (!stat) {
      throw new Error(`指定プレイヤーの集計内訳が存在しない: ${String(playerId)}`);
    }
    return Object.freeze({
      playerId: stat.playerId,
      orderIndex: stat.orderIndex,
      gamesPlayed: stat.gamesPlayed,
      rankCounts: stat.rankCounts,
      effectiveRankSum: stat.effectiveRankSum,
      averageRank: stat.averageRank,
      averageRankText: stat.averageRankText,
      totalPoints: stat.totalPoints,
      chips: stat.chips,
      pointAmount: stat.pointAmount.value(),
      chipAmount: stat.chipAmount.value(),
      gameBalance: stat.gameBalance.value(),
      feePaid: stat.feePaid.value(),
      feeShare: stat.feeShare.value(),
      settlementNet: stat.settlementNet.value(),
      gameBalanceAmount: stat.gameBalance,
      feePaidAmount: stat.feePaid,
      feeShareAmount: stat.feeShare,
      settlementNetAmount: stat.settlementNet,
    });
  }

  /**
   * 指定半荘IDのポイント計算結果を取得する。
   * 存在しない半荘IDが指定された場合は対象不在エラーを送出する。
   * @param {string} gameId 半荘ID
   * @returns {object} 半荘計算結果
   */
  gameCalculation(gameId) {
    const calc = this.#calculatedGames.get(gameId);
    if (!calc) {
      throw new Error(`指定半荘の計算結果が存在しない: ${String(gameId)}`);
    }
    return calc;
  }

  /**
   * 対局日を見出しとし、単一のポイント移動リストと各メンバーの平均着順・合計pt・場代を含まない合計Pを含む集計テキストを生成する。
   * 場代総額マイナス、チップ合計不一致、または手動指定時の負担合計不一致による移動抑止中はエラーを送出して出力を抑止する。
   * @param {PlayerList} playerList プレイヤー台帳
   * @returns {string} 整形済み集計共有テキスト
   */
  formatShareText(playerList) {
    if (!(playerList instanceof PlayerList)) {
      throw new Error('プレイヤー台帳は PlayerList インスタンスである必要がある');
    }
    if (this.#transfersSuppressed) {
      throw new Error(`不一致が未解消のため集計テキストを出力できない: ${this.warningMessage()}`);
    }
    const lines = [`【雀卓 集計】${this.#sessionDate}`, '■ ポイント移動リスト'];
    if (this.#transfers.length === 0) {
      lines.push('・移動なし');
    } else {
      for (const item of this.#transfers) {
        lines.push(`・${item.formatLine(playerList)}`);
      }
    }
    lines.push('■ メンバー集計');
    for (const pid of this.#playerIds) {
      const name = playerList.getById(pid).name();
      const st = this.#memberStats.get(pid);
      lines.push(
        `・${name}: 平均着順 ${st.averageRankText} / ${st.totalPoints.format()}pt / 合計P ${st.gameBalance.format({ signed: true, withUnit: true })}`
      );
    }
    return lines.join('\n');
  }
}
