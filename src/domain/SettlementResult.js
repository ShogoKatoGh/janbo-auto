import { EffectiveRank } from './EffectiveRank.js';
import { GameDate } from './GameDate.js';
import { PlayerList } from './PlayerList.js';
import { PointValue } from './PointValue.js';
import { RankCounts } from './RankCounts.js';
import { ScoringRule } from './ScoringRule.js';
import { TransferItem } from './TransferItem.js';
import { YenAmount } from './YenAmount.js';

/**
 * 対局セッション1件分の単一送金精算およびメンバー別収支内訳を表す不変結果クラスである。
 * 全半荘集計、ポイント・チップ・場代を含まない収支・場代5方式配分・単一精算差額・最小送金明細の算出、不一致抑止、および共有テキスト出力を担う。
 */
export class SettlementResult {
  /** @type {string} */
  #sessionId;
  /** @type {string} */
  #sessionDate;
  /** @type {string[]} */
  #playerIds;
  /** @type {Map<string, object>} */
  #memberStats;
  /** @type {Map<string, object>} */
  #calculatedGames;
  /** @type {YenAmount} */
  #totalFee;
  /** @type {YenAmount} */
  #feeShareSum;
  /** @type {number} */
  #chipSum;
  /** @type {YenAmount} */
  #gameBalanceSum;
  /** @type {YenAmount} */
  #settlementSum;
  /** @type {boolean} */
  #chipMismatch;
  /** @type {boolean} */
  #manualFeeMismatch;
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
   * 対局セッション情報と適用計算ルールから単一送金精算結果を算出してオブジェクトを生成する。
   * 全半荘ポイント計算、ポイント収支端数調整、場代5方式配分、整合性検証、不一致抑止判定、および最小送金回数算出を一貫実行する。
   * @param {{
   *   sessionId: string,
   *   sessionDate: string|Date|GameDate,
   *   playerIds: string[],
   *   rate: YenAmount|number,
   *   chipPrice: YenAmount|number,
   *   chipsByPlayerId: Map<string, number>,
   *   feePaymentsByPlayerId: Map<string, YenAmount>,
   *   feeSplitMode: 'equal'|'games'|'last'|'top'|'manual',
   *   manualFeeSharesByPlayerId: Map<string, YenAmount>,
   *   games: import('./HalfGame.js').HalfGame[],
   *   settledTransfers?: Iterable<TransferItem>,
   *   rule: ScoringRule
   * }} params 精算計算入力
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('精算計算パラメータが必須である');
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

    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('精算計算の対象セッションIDは非空文字列である必要がある');
    }
    if (rule !== null && !(rule instanceof ScoringRule)) {
      throw new Error('精算計算の適用ルールは ScoringRule インスタンスである必要がある');
    }
    if (!Array.isArray(playerIds) || playerIds.length === 0) {
      throw new Error('精算計算の参加メンバーID一覧は非空配列である必要がある');
    }
    if (!(chipsByPlayerId instanceof Map)) {
      throw new Error('チップ枚数マップは Map インスタンスである必要がある');
    }
    if (!(feePaymentsByPlayerId instanceof Map)) {
      throw new Error('立替場代支払額マップは Map インスタンスである必要がある');
    }
    if (!(manualFeeSharesByPlayerId instanceof Map)) {
      throw new Error('手動場代負担額マップは Map インスタンスである必要がある');
    }
    if (!Array.isArray(games)) {
      throw new Error('精算計算の半荘一覧は配列である必要がある');
    }
    if (!settledTransfers || typeof settledTransfers[Symbol.iterator] !== 'function') {
      throw new Error('完了済み送金明細一覧は反復可能である必要がある');
    }

    const savedList = [...settledTransfers];
    for (const saved of savedList) {
      if (!(saved instanceof TransferItem)) {
        throw new Error('完了済み送金明細は TransferItem インスタンスである必要がある');
      }
    }

    const parsedSessionDate = new GameDate(sessionDate);
    const rateYen = rate instanceof YenAmount ? rate : new YenAmount(rate, { nonNegative: true, label: 'レート' });
    const chipPriceYen =
      chipPrice instanceof YenAmount
        ? chipPrice
        : new YenAmount(chipPrice, { nonNegative: true, label: 'チップ単価' });

    const normalizedPlayerIds = [];
    const orderIndexMap = new Map();
    for (let idx = 0; idx < playerIds.length; idx += 1) {
      const pid = playerIds[idx];
      if (typeof pid !== 'string' || pid.trim().length === 0) {
        throw new Error(`精算計算の参加メンバーIDが不正である: ${String(pid)}`);
      }
      const trimmedPid = pid.trim();
      if (orderIndexMap.has(trimmedPid)) {
        throw new Error(`精算計算の参加メンバーが重複している: ${trimmedPid}`);
      }
      orderIndexMap.set(trimmedPid, idx);
      normalizedPlayerIds.push(trimmedPid);
    }

    this.#sessionId = sessionId.trim();
    this.#sessionDate = parsedSessionDate.toIsoString();
    this.#playerIds = normalizedPlayerIds;
    this.#memberStats = new Map();
    this.#calculatedGames = new Map();

    for (let idx = 0; idx < this.#playerIds.length; idx += 1) {
      const pid = this.#playerIds[idx];
      const feePaidRaw = feePaymentsByPlayerId.get(pid);
      const feePaidYen =
        feePaidRaw instanceof YenAmount ? feePaidRaw : new YenAmount(feePaidRaw ?? 0, { nonNegative: true });
      const chipVal = chipsByPlayerId.get(pid) ?? 0;
      if (typeof chipVal !== 'number' || !Number.isSafeInteger(chipVal)) {
        throw new Error(`チップ枚数は1枚単位の整数である必要がある: ${pid}=${String(chipVal)}`);
      }
      this.#memberStats.set(pid, {
        playerId: pid,
        orderIndex: idx,
        gamesPlayed: 0,
        rankCounts: new RankCounts(),
        effectiveRankSum: new EffectiveRank(0),
        averageRank: null,
        averageRankText: '—',
        totalPoints: new PointValue(0),
        chips: Object.is(chipVal, -0) ? 0 : chipVal,
        pointMoney: new YenAmount(0),
        chipMoney: new YenAmount(0),
        gameBalance: new YenAmount(0),
        feePaid: feePaidYen,
        feeShare: new YenAmount(0),
        settlementNet: new YenAmount(0),
      });
    }

    // 全半荘のポイント計算・実効着順集計とメンバー別平均着順算出（RULE-00100-008, RULE-00200-007）
    for (const game of games) {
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
        stat.averageRank = stat.effectiveRankSum.toAverageRank(stat.gamesPlayed);
        stat.averageRankText = stat.averageRank.format();
      }
    }

    // ポイント収支（端数は通算合計pt最下位者・同点時は参加登録順末尾で調整）・チップ収支・場代除外の収支（RULE-00200-002）
    let pointMoneySum = new YenAmount(0);
    for (const pid of this.#playerIds) {
      const stat = this.#memberStats.get(pid);
      stat.pointMoney = stat.totalPoints.multiplyRateToYen(rateYen);
      pointMoneySum = pointMoneySum.add(stat.pointMoney);
    }

    if (!pointMoneySum.isZero() && this.#playerIds.length > 0) {
      const sortedForLowest = [...this.#playerIds].sort((a, b) => {
        const diff = this.#memberStats.get(a).totalPoints.compareTo(this.#memberStats.get(b).totalPoints);
        if (diff !== 0) return diff;
        return orderIndexMap.get(b) - orderIndexMap.get(a);
      });
      const lowestStat = this.#memberStats.get(sortedForLowest[0]);
      lowestStat.pointMoney = lowestStat.pointMoney.subtract(pointMoneySum);
    }

    let chipSum = 0;
    let gameBalanceSum = new YenAmount(0);
    for (const pid of this.#playerIds) {
      const stat = this.#memberStats.get(pid);
      stat.chipMoney = chipPriceYen.multiply(stat.chips);
      stat.gameBalance = stat.pointMoney.add(stat.chipMoney);
      chipSum += stat.chips;
      gameBalanceSum = gameBalanceSum.add(stat.gameBalance);
    }
    this.#chipSum = Object.is(chipSum, -0) ? 0 : chipSum;
    this.#gameBalanceSum = gameBalanceSum;

    if ((this.#chipSum === 0 || chipPriceYen.isZero()) && !gameBalanceSum.isZero()) {
      throw new Error(`全員の収支合計が0円と一致しない: 合計=${gameBalanceSum.value()}円`);
    }

    // 立替場代総額と割り勘5方式による負担額配分（RULE-00200-003, RULE-00200-004）
    let totalFee = new YenAmount(0);
    for (const pid of this.#playerIds) {
      totalFee = totalFee.add(this.#memberStats.get(pid).feePaid);
    }
    this.#totalFee = totalFee;

    if (feeSplitMode === 'manual') {
      for (const pid of this.#playerIds) {
        const stat = this.#memberStats.get(pid);
        const manualRaw = manualFeeSharesByPlayerId.get(pid);
        stat.feeShare =
          manualRaw instanceof YenAmount ? manualRaw : new YenAmount(manualRaw ?? 0, { nonNegative: true });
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
        const remainderYen = totalFee.value() - floorSum;
        const rankedByRemainder = [...allocations].sort((a, b) => {
          const diff = b.remainderPart - a.remainderPart;
          return diff !== 0 ? diff : a.orderIndex - b.orderIndex;
        });
        for (let idx = 0; idx < remainderYen; idx += 1) {
          rankedByRemainder[idx].floorAmount += 1;
        }
        for (const item of allocations) {
          this.#memberStats.get(item.pid).feeShare = new YenAmount(item.floorAmount, { nonNegative: true });
        }
      }
    } else {
      throw new Error(`未定義の場代割り勘方式である: ${String(feeSplitMode)}`);
    }

    // 単一送金精算の精算差額（収支 + 立替場代支払額 - 場代負担額）算出（RULE-00200-005）
    let feeShareSum = new YenAmount(0);
    let settlementSum = new YenAmount(0);
    for (const pid of this.#playerIds) {
      const stat = this.#memberStats.get(pid);
      feeShareSum = feeShareSum.add(stat.feeShare);
      stat.settlementNet = stat.gameBalance.add(stat.feePaid).subtract(stat.feeShare);
      settlementSum = settlementSum.add(stat.settlementNet);
    }
    this.#feeShareSum = feeShareSum;
    this.#settlementSum = settlementSum;

    if (feeSplitMode !== 'manual' && !this.#feeShareSum.equals(this.#totalFee)) {
      throw new Error(
        `場代負担額の全員合計が場代総額と一致しない: 負担計=${this.#feeShareSum.value()}円, 場代総額=${this.#totalFee.value()}円`
      );
    }

    // 不一致検知・ゼロサム整合性検証・最小送金回数算出（RULE-00200-004, RULE-00200-005, RULE-00200-006）
    this.#chipMismatch = chipPriceYen.isPositive() && this.#chipSum !== 0;
    this.#manualFeeMismatch = feeSplitMode === 'manual' && !this.#feeShareSum.equals(this.#totalFee);
    this.#transfersSuppressed = this.#chipMismatch || this.#manualFeeMismatch;

    if (this.#chipMismatch) {
      const sign = this.#chipSum > 0 ? `+${this.#chipSum}` : String(this.#chipSum);
      this.#chipWarning = `チップ合計が0枚と一致しない（現在: ${sign}枚）。合計を0枚に調整する必要がある。`;
    } else {
      this.#chipWarning = null;
    }

    if (this.#manualFeeMismatch) {
      const diff = this.#feeShareSum.subtract(this.#totalFee);
      this.#manualFeeWarning = `手動場代負担額の合計が場代総額と一致しない（負担計: ${this.#feeShareSum.format({ withUnit: true })}, 場代総額: ${this.#totalFee.format({ withUnit: true })}, 差額: ${diff.format({ signed: true, withUnit: true })}）。`;
    } else {
      this.#manualFeeWarning = null;
    }

    this.#warnings = [this.#chipWarning, this.#manualFeeWarning].filter((msg) => msg !== null);

    if (!this.#chipMismatch && !this.#manualFeeMismatch && !this.#settlementSum.isZero()) {
      throw new Error(`全員の精算差額合計が0円と一致しない: 合計=${this.#settlementSum.value()}円`);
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
          throw new Error('最終精算送金リストの最小送金明細算出に失敗した');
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
   * 最小送金回数探索の再帰本体である。
   * 非ゼロ残高の債務者・債権者ペアすべてに対して相殺送金を試行し、下界枝刈りとタイブレーク比較で最適解を一意決定する。
   * @param {Array<{ playerId: string, amount: number }>} workingBalances 作業用残高配列
   * @param {number} remainingNonZero 残存非ゼロ人数
   * @param {Array<{ fromPlayerId: string, toPlayerId: string, amount: number }>} currentPath 現在の送金経路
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
        const debt = -workingBalances[dIdx].amount;
        const credit = workingBalances[cIdx].amount;
        const pay = debt < credit ? debt : credit;

        workingBalances[dIdx].amount += pay;
        workingBalances[cIdx].amount -= pay;
        let cleared = 0;
        if (workingBalances[dIdx].amount === 0) cleared += 1;
        if (workingBalances[cIdx].amount === 0) cleared += 1;

        currentPath.push({
          fromPlayerId: workingBalances[dIdx].playerId,
          toPlayerId: workingBalances[cIdx].playerId,
          amount: pay,
        });

        this.#searchMinTransfers(
          workingBalances,
          remainingNonZero - cleared,
          currentPath,
          bestState,
          orderIndexMap
        );

        currentPath.pop();
        workingBalances[dIdx].amount -= pay;
        workingBalances[cIdx].amount += pay;
      }
    }
  }

  /**
   * 算出された単一の最終精算送金明細を順方向で走査する反復子を返す。
   * 不一致抑止時および全員差額0円時は0件の反復子を返す。
   * @returns {Iterator<TransferItem>} 送金明細反復子
   */
  [Symbol.iterator]() {
    return this.#transfers[Symbol.iterator]();
  }

  /**
   * 精算対象の対局セッションIDを返す。
   * 結果とセッションの紐付け確認に用いる。
   * @returns {string} セッションID
   */
  sessionId() {
    return this.#sessionId;
  }

  /**
   * 場代総額（立替場代支払額の全員合計）を返す。
   * 精算画面の合計表示および手動負担額の一致検証に用いる。
   * @returns {number} 場代総額（円）
   */
  totalFee() {
    return this.#totalFee.value();
  }

  /**
   * 場代負担額の全員合計を返す。
   * 手動負担指定時の差額検証に用いる。
   * @returns {number} 場代負担額合計（円）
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
   * 全員の場代を含まない収支（ポイント収支＋チップ収支）合計を返す。
   * チップ整合時は常に `0` となる。
   * @returns {number} 収支合計（円）
   */
  gameBalanceSum() {
    return this.#gameBalanceSum.value();
  }

  /**
   * 全員の単一精算差額合計を返す。
   * 全整合時は常に `0` となる。
   * @returns {number} 精算差額合計（円）
   */
  settlementSum() {
    return this.#settlementSum.value();
  }

  /**
   * チップ単価が正かつチップ合計が0枚不一致の状態かを返す。
   * チップ不一致警告および単一送金精算の抑止判定に用いる。
   * @returns {boolean} チップ不一致であれば `true`
   */
  hasChipMismatch() {
    return this.#chipMismatch;
  }

  /**
   * 手動場代指定時に負担額合計が場代総額と不一致の状態かを返す。
   * 手動場代不一致警告および単一送金精算の抑止判定に用いる。
   * @returns {boolean} 手動場代不一致であれば `true`
   */
  hasManualFeeMismatch() {
    return this.#manualFeeMismatch;
  }

  /**
   * チップ合計不一致または手動場代負担額の合計不一致により、送金算出・完了チェック・精算テキスト出力が抑止中かを返す。
   * 最終精算送金リストの不一致案内表示およびコピーボタン活性制御に用いる。
   * @returns {boolean} 抑止中であれば `true`
   */
  isTransferSuppressed() {
    return this.#transfersSuppressed;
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
   * 手動場代負担額の合計不一致に関する解消案内メッセージを返す。
   * 場代負担額が整合している場合は `null` を返す。
   * @returns {string|null} 手動場代不一致案内メッセージまたは `null`
   */
  manualFeeWarningMessage() {
    return this.#manualFeeWarning;
  }

  /**
   * セッション全体で発生中の不一致解消案内メッセージを返す。
   * すべての金額が整合している場合は `null` を返す。
   * @returns {string|null} 不一致解消案内メッセージまたは `null`
   */
  warningMessage() {
    if (this.#warnings.length === 0) {
      return null;
    }
    return this.#warnings.join(' ');
  }

  /**
   * 算出された単一送金精算の送金明細件数を返す。
   * 不一致抑止時および全員精算差額0円時は `0` を返す。
   * @returns {number} 送金明細件数
   */
  transferCount() {
    return this.#transfers.length;
  }

  /**
   * 指定インデックス（0始まり）の送金明細を取得して返す。
   * 範囲外または非整数のインデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりのインデックス
   * @returns {TransferItem} 該当送金明細
   */
  transferAt(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#transfers.length) {
      throw new Error(`送金明細インデックスが範囲外である: ${String(index)}`);
    }
    return this.#transfers[index];
  }

  /**
   * 指定された支払者・受取者ペアの送金明細を検索して返す。
   * 該当ペアが存在しない場合または不一致抑止中の場合は `null` を返す。
   * @param {string} fromPlayerId 支払者ID
   * @param {string} toPlayerId 受取者ID
   * @returns {TransferItem|null} 該当送金明細または `null`
   */
  findTransfer(fromPlayerId, toPlayerId) {
    return (
      this.#transfers.find(
        (item) => item.fromPlayerId() === fromPlayerId && item.toPlayerId() === toPlayerId
      ) ?? null
    );
  }

  /**
   * 保存済みの完了送金明細が現在の単一送金リスト内で同一ペア・同一金額のまま維持されているかを判定する。
   * 不一致抑止中または送金ペア・送金額が変化した場合は `false` を返す。
   * @param {TransferItem} savedTransfer 保存済みの完了送金明細
   * @returns {boolean} 同一ペア・同一金額で維持されていれば `true`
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
   * 指定メンバーの収支・単一精算内訳を取得する。
   * 存在しないメンバーIDが指定された場合は対象不在エラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {object} メンバー別収支・精算内訳
   */
  memberStat(playerId) {
    const stat = this.#memberStats.get(playerId);
    if (!stat) {
      throw new Error(`指定プレイヤーの精算内訳が存在しない: ${String(playerId)}`);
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
      pointMoney: stat.pointMoney.value(),
      chipMoney: stat.chipMoney.value(),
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
   * 対局日を見出しとし、単一の最終精算送金リストと各メンバーの平均着順・合計pt・場代を含まない収支を含む精算テキストを生成する。
   * チップまたは手動場代の不一致による送金抑止中はエラーを送出して出力を抑止する。
   * @param {PlayerList} playerList プレイヤー台帳
   * @returns {string} 整形済み精算共有テキスト
   */
  formatShareText(playerList) {
    if (!(playerList instanceof PlayerList)) {
      throw new Error('プレイヤー台帳は PlayerList インスタンスである必要がある');
    }
    if (this.#transfersSuppressed) {
      throw new Error(`不一致が未解消のため精算テキストを出力できない: ${this.warningMessage()}`);
    }
    const lines = [`【雀簿Auto 精算】${this.#sessionDate}`, '■ 最終精算送金リスト'];
    if (this.#transfers.length === 0) {
      lines.push('・送金なし');
    } else {
      for (const item of this.#transfers) {
        lines.push(`・${item.formatLine(playerList)}`);
      }
    }
    lines.push('■ メンバー収支');
    for (const pid of this.#playerIds) {
      const name = playerList.getById(pid).name();
      const st = this.#memberStats.get(pid);
      lines.push(
        `・${name}: 平均着順 ${st.averageRankText} / ${st.totalPoints.format()}pt / 収支 ${st.gameBalance.format({ signed: true, withUnit: true })}`
      );
    }
    return lines.join('\n');
  }
}
