import { HandDecomposition } from './HandDecomposition.js';
import { HandLocalRule } from './HandLocalRule.js';
import { HandScoreResult } from './HandScoreResult.js';
import { TileKindList } from './TileKindList.js';
import { WinCondition } from './WinCondition.js';

/**
 * 1つの和了手牌から列挙された全和了形候補を保持する不変一覧クラスである。
 * 和了形不成立（0件）および全候補役なしのエラー停止、ならびに高点法による最適解選定を担う（RULE-00100-023・024・026）。
 */
export class HandDecompositionList {
  /** @type {ReadonlyArray<HandDecomposition>} */
  #items;

  /**
   * HandDecomposition 配列から不変の和了形候補一覧を生成する。
   * @param {Array<HandDecomposition>} [items] 和了形候補一覧
   */
  constructor(items = []) {
    if (!Array.isArray(items)) {
      throw new Error('和了形候補一覧の初期データは配列である必要がある');
    }
    for (const item of items) {
      if (!(item instanceof HandDecomposition)) {
        throw new Error('和了形候補一覧の要素は HandDecomposition である必要がある');
      }
    }
    this.#items = Object.freeze([...items]);
    Object.freeze(this);
  }

  /**
   * 保持している和了形候補を走査する反復子を返す。
   * @returns {Iterator<HandDecomposition>} 和了形候補反復子
   */
  [Symbol.iterator]() {
    return this.#items[Symbol.iterator]();
  }

  /**
   * 分解候補の件数を返す。
   * @returns {number} 候補件数
   */
  count() {
    return this.#items.length;
  }

  /**
   * 全和了形候補を評価し、高点法により単一の最適 HandScoreResult を選定して返す（RULE-00100-023・024・026）。
   * 候補が0件なら「和了形不成立」、有効な成立役を持つ候補が0件なら「役なし」エラーを送出して停止する。
   * @param {WinCondition} condition 対局条件
   * @param {TileKindList} doraIndicators 表ドラ表示牌一覧
   * @param {TileKindList} uraDoraIndicators 裏ドラ表示牌一覧
   * @param {HandLocalRule} localRule ローカルルール設定
   * @returns {HandScoreResult} 高点法による最適算出結果
   */
  selectBestScore(condition, doraIndicators, uraDoraIndicators, localRule) {
    if (this.#items.length === 0) {
      throw new Error('和了形不成立: 有効な和了形（4面子1雀頭・七対子・国士無双）に分解できない');
    }
    /** @type {HandScoreResult|null} */
    let best = null;
    for (const decomposition of this.#items) {
      const yakuList = decomposition.evaluateYaku(condition, doraIndicators, uraDoraIndicators, localRule);
      if (!yakuList.hasValidYaku()) {
        continue;
      }
      const fuBreakdown = yakuList.hasNativeYakuman()
        ? null
        : decomposition.calculateFu(condition, localRule);
      const candidate = new HandScoreResult({
        decomposition,
        yakuList,
        fuBreakdown,
        condition,
        localRule,
      });
      if (best === null || candidate.isHigherThan(best)) {
        best = candidate;
      }
    }
    if (best === null) {
      throw new Error('役なし: ドラ以外の成立役が1つも存在しないため和了できない');
    }
    return best;
  }
}
