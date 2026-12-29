import { CategorySettlement } from './CategorySettlement.js';
import { EffectiveRank } from './EffectiveRank.js';
import { GameDate } from './GameDate.js';
import { PointValue } from './PointValue.js';
import { RankCounts } from './RankCounts.js';
import { ScoringRule } from './ScoringRule.js';
import { SettlementCategory } from './SettlementCategory.js';
import { TransferItem } from './TransferItem.js';
import { YenAmount } from './YenAmount.js';

/**
 * 対局セッション1件分の3区分精算およびメンバー別収支内訳を表す結果クラスである。
 * 全半荘集計、ポイント・チップ・場代按分・実質収支・3区分差額の算出、区分別不一致抑止、および共有テキスト出力を担う。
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
  #feeSettlementSum;
  /** @type {YenAmount} */
  #settlementSum;
  /** @type {boolean} */
  #chipMismatch;
  /** @type {boolean} */
  #manualFeeMismatch;
  /** @type {string[]} */
  #warnings;
  /** @type {Map<string, CategorySettlement>} */
  #categorySettlements;

  /**
   * 対局セッション情報と適用計算ルールから3区分精算結果を算出してオブジェクトを生成する。
   * 全半荘ポイント計算、ポイント収支端数調整、場代5方式配分、3区分の整合性検証、および区分別の最小送金回数算出を一貫実行する。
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
    if (!params || typeof params !== 'object') {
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

    if (!(rule instanceof ScoringRule)) {
      throw new Error('精算計算の適用ルールは ScoringRule インスタンスである必要がある');
    }

    const parsedSessionDate = new GameDate(sessionDate);
    const rateYen = rate instanceof YenAmount ? rate : new YenAmount(rate, { nonNegative: true, label: 'レート' });
    const chipPriceYen =
      chipPrice instanceof YenAmount
        ? chipPrice
        : new YenAmount(chipPrice, { nonNegative: true, label: 'チップ単価' });

    this.#sessionId = sessionId;
    this.#sessionDate = parsedSessionDate.toIsoString();
    this.#playerIds = [...playerIds];
    this.#memberStats = new Map();
    this.#calculatedGames = new Map();

    const orderIndexMap = new Map();
    for (let idx = 0; idx < this.#playerIds.length; idx += 1) {
      const pid = this.#playerIds[idx];
      const feePaidRaw = feePaymentsByPlayerId.get(pid);
      const feePaidYen =
        feePaidRaw instanceof YenAmount ? feePaidRaw : new YenAmount(feePaidRaw ?? 0, { nonNegative: true });
      orderIndexMap.set(pid, idx);
      this.#memberStats.set(pid, {
        playerId: pid,
        orderIndex: idx,
        gamesPlayed: 0,
        rankCounts: new RankCounts(),
        effectiveRankSum: new EffectiveRank(0),
        averageRank: null,
        averageRankText: '—',
        totalPoints: new PointValue(0),
        chips: chipsByPlayerId.get(pid) ?? 0,
        pointMoney: new YenAmount(0),
        chipMoney: new YenAmount(0),
        gameBalance: new YenAmount(0),
        feePaid: feePaidYen,
        feeShare: new YenAmount(0),
        feeSettlement: new YenAmount(0),
        netProfit: new YenAmount(0),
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

    // ポイント収支（端数は通算合計pt最下位者・同点時は参加登録順末尾で調整）・チップ収支・麻雀収支（RULE-00200-002）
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
    this.#chipSum = chipSum;
    this.#gameBalanceSum = gameBalanceSum;

    if ((chipSum === 0 || chipPriceYen.isZero()) && !gameBalanceSum.isZero()) {
      throw new Error(`全員の麻雀収支合計が0円と一致しない: 合計=${gameBalanceSum.value()}円`);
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

    let feeShareSum = new YenAmount(0);
    let feeSettlementSum = new YenAmount(0);
    let settlementSum = new YenAmount(0);
    for (const pid of this.#playerIds) {
      const stat = this.#memberStats.get(pid);
      feeShareSum = feeShareSum.add(stat.feeShare);
      stat.feeSettlement = stat.feePaid.subtract(stat.feeShare);
      stat.netProfit = stat.gameBalance.subtract(stat.feeShare);
      stat.settlementNet = stat.gameBalance.add(stat.feeSettlement);
      feeSettlementSum = feeSettlementSum.add(stat.feeSettlement);
      settlementSum = settlementSum.add(stat.settlementNet);
    }
    this.#feeShareSum = feeShareSum;
    this.#feeSettlementSum = feeSettlementSum;
    this.#settlementSum = settlementSum;

    // 区分別の不一致検知とゼロサム整合性検証（RULE-00200-001, RULE-00200-004, RULE-00200-005, RULE-00200-006）
    this.#chipMismatch = chipPriceYen.isPositive() && this.#chipSum !== 0;
    this.#manualFeeMismatch = feeSplitMode === 'manual' && !this.#feeShareSum.equals(this.#totalFee);

    let chipWarning = null;
    if (this.#chipMismatch) {
      const sign = this.#chipSum > 0 ? `+${this.#chipSum}` : String(this.#chipSum);
      chipWarning = `チップ合計が0枚と一致しない（現在: ${sign}枚）。合計を0枚に調整する必要がある。`;
    }

    let manualFeeWarning = null;
    if (this.#manualFeeMismatch) {
      const diff = this.#feeShareSum.subtract(this.#totalFee);
      manualFeeWarning = `手動場代負担額の合計が場代総額と一致しない（負担計: ${this.#feeShareSum.format({ withUnit: true })}, 場代総額: ${this.#totalFee.format({ withUnit: true })}, 差額: ${diff.format({ signed: true, withUnit: true })}）。`;
    }

    this.#warnings = [chipWarning, manualFeeWarning].filter((msg) => msg !== null);

    if (!this.#manualFeeMismatch && !this.#feeSettlementSum.isZero()) {
      throw new Error(`全員の場代精算差額合計が0円と一致しない: 合計=${this.#feeSettlementSum.value()}円`);
    }
    if (!this.#chipMismatch && !this.#manualFeeMismatch && !this.#settlementSum.isZero()) {
      throw new Error(`全員の精算差額合計が0円と一致しない: 合計=${this.#settlementSum.value()}円`);
    }

    // 3区分（合計・点数・場代）の送金精算結果を同時算出する（RULE-00200-006）
    const savedList = [...settledTransfers];
    const mismatchState = {
      chipMismatch: this.#chipMismatch,
      manualFeeMismatch: this.#manualFeeMismatch,
    };
    const warningBundle = { chipWarning, manualFeeWarning };

    this.#categorySettlements = new Map();
    for (const category of SettlementCategory) {
      const balanceByPlayerId = new Map();
      for (const pid of this.#playerIds) {
        balanceByPlayerId.set(pid, category.extractBalance(this.#memberStats.get(pid)));
      }
      const catSettlement = new CategorySettlement({
        category,
        playerIds: this.#playerIds,
        balanceByPlayerId,
        settledTransfers: savedList,
        suppressed: category.isSuppressed(mismatchState),
        warningMessage: category.warningMessage(warningBundle),
      });
      this.#categorySettlements.set(category.code(), catSettlement);
    }

    Object.freeze(this);
  }

  /**
   * 画面表示順（合計の精算 → 点数の精算 → 場代の精算）で3区分の精算結果を走査する反復子を返す。
   * 精算画面の3独立カード同時描画および共有テキスト出力に用いる。
   * @returns {Iterator<CategorySettlement>} 区分別精算結果反復子
   */
  [Symbol.iterator]() {
    return this.#categorySettlements.values();
  }

  /**
   * 指定された精算区分（`total` / `score` / `fee`）の送金精算結果を取得して返す。
   * 未定義の精算区分値が指定された場合は区分値エラーを送出する。
   * @param {SettlementCategory|'total'|'score'|'fee'} category 精算区分
   * @returns {CategorySettlement} 該当区分の送金精算結果
   */
  categorySettlement(category) {
    const resolved = SettlementCategory.of(category);
    return this.#categorySettlements.get(resolved.code());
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
   * 全員の麻雀収支（点棒＋チップ）合計を返す。
   * チップ整合時は常に `0` となる。
   * @returns {number} 麻雀収支合計（円）
   */
  gameBalanceSum() {
    return this.#gameBalanceSum.value();
  }

  /**
   * 全員の場代精算差額（立替場代支払額 − 場代負担額）合計を返す。
   * 場代負担整合時は常に `0` となる。
   * @returns {number} 場代精算差額合計（円）
   */
  feeSettlementSum() {
    return this.#feeSettlementSum.value();
  }

  /**
   * 全員の合計精算差額合計を返す。
   * 全整合時は常に `0` となる。
   * @returns {number} 精算差額合計（円）
   */
  settlementSum() {
    return this.#settlementSum.value();
  }

  /**
   * チップ単価が正かつチップ合計が0枚不一致の状態かを返す。
   * チップ不一致警告および `score`・`total` の送金抑止判定に用いる。
   * @returns {boolean} チップ不一致であれば `true`
   */
  hasChipMismatch() {
    return this.#chipMismatch;
  }

  /**
   * 手動場代指定時に負担額合計が場代総額と不一致の状態かを返す。
   * 手動場代不一致警告および `fee`・`total` の送金抑止判定に用いる。
   * @returns {boolean} 手動場代不一致であれば `true`
   */
  hasManualFeeMismatch() {
    return this.#manualFeeMismatch;
  }

  /**
   * いずれかの不一致により3区分一括の精算テキストコピーが抑止されているかを返す。
   * 精算画面の単一プライマリボタン `精算テキストをコピー` の活性制御に用いる。
   * @returns {boolean} 精算テキスト出力が抑止中であれば `true`
   */
  isShareTextSuppressed() {
    return this.#chipMismatch || this.#manualFeeMismatch;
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
   * 保存済みの完了送金明細が該当する精算区分内で同一ペア・同一金額のまま維持されているかを判定する。
   * 該当区分が不一致抑止中または送金明細が変化した場合は `false` を返す。
   * @param {TransferItem} savedTransfer 保存済みの完了送金明細
   * @returns {boolean} 同一区分・同一ペア・同一金額で維持されていれば `true`
   */
  hasMatchingTransfer(savedTransfer) {
    if (!(savedTransfer instanceof TransferItem)) {
      throw new Error('照合対象は TransferItem インスタンスである必要がある');
    }
    const targetCategory = this.categorySettlement(savedTransfer.settlementCategory());
    return targetCategory.hasMatchingTransfer(savedTransfer);
  }

  /**
   * 指定メンバーの収支・3区分精算内訳を取得する。
   * 存在しないメンバーIDが指定された場合は対象不在エラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {object} メンバー別収支内訳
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
      feeSettlement: stat.feeSettlement.value(),
      netProfit: stat.netProfit.value(),
      settlementNet: stat.settlementNet.value(),
      gameBalanceAmount: stat.gameBalance,
      feePaidAmount: stat.feePaid,
      feeShareAmount: stat.feeShare,
      feeSettlementAmount: stat.feeSettlement,
      netProfitAmount: stat.netProfit,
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
   * 対局日を見出しとし、3区分すべての送金リストとメンバー収支・平均着順を含む精算テキストを生成する。
   * チップまたは手動場代のいずれかに不一致がある間はエラーを送出して出力を抑止する。
   * @param {import('./PlayerList.js').PlayerList} playerList プレイヤー台帳
   * @returns {string} 整形済み精算共有テキスト
   */
  formatShareText(playerList) {
    if (this.isShareTextSuppressed()) {
      throw new Error(`不一致が未解消のため精算テキストを出力できない: ${this.warningMessage()}`);
    }
    const sections = [`【雀簿Auto 精算】${this.#sessionDate}`];
    for (const categoryResult of this.#categorySettlements.values()) {
      sections.push(categoryResult.formatShareSection(playerList));
    }
    const memberLines = ['■ メンバー収支'];
    for (const pid of this.#playerIds) {
      const name = playerList.getById(pid).name();
      const st = this.#memberStats.get(pid);
      memberLines.push(
        `・${name}: 平均着順 ${st.averageRankText} / ${st.totalPoints.format()}pt / 実質 ${st.netProfit.format({ signed: true, withUnit: true })}`
      );
    }
    sections.push(memberLines.join('\n'));
    return sections.join('\n');
  }
}
