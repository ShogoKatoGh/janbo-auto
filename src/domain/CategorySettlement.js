import { SettlementCategory } from './SettlementCategory.js';
import { TransferItem } from './TransferItem.js';
import { YenAmount } from './YenAmount.js';

/**
 * 対局精算における1精算区分分の最小送金明細一覧と抑止状態を表す結果・一覧クラスである。
 * 区分別の不一致抑止管理、債権債務の最小送金回数算出、完了済み明細との照合、および共有テキスト整形を担う。
 */
export class CategorySettlement {
  /** @type {SettlementCategory} */
  #category;
  /** @type {boolean} */
  #suppressed;
  /** @type {string|null} */
  #warningMessage;
  /** @type {TransferItem[]} */
  #transfers;

  /**
   * 指定された精算区分のメンバー別差額から最小送金明細一覧を算出してオブジェクトを生成する。
   * 抑止中は空の送金一覧を保持し、整合時はゼロサム検証のうえ最小送金回数・最大送金額降順・登録順昇順で一意に算出する。
   * @param {{
   *   category: SettlementCategory|'total'|'score'|'fee',
   *   playerIds: Iterable<string>,
   *   balanceByPlayerId: Map<string, YenAmount>,
   *   settledTransfers?: Iterable<TransferItem>,
   *   suppressed?: boolean,
   *   warningMessage?: string|null
   * }} params 区分別精算算出パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('区分別精算パラメータが必須である');
    }
    const {
      category,
      playerIds,
      balanceByPlayerId,
      settledTransfers = [],
      suppressed = false,
      warningMessage = null,
    } = params;

    const parsedCategory = SettlementCategory.of(category);
    if (typeof suppressed !== 'boolean') {
      throw new Error('送金抑止状態は真偽値である必要がある');
    }
    if (warningMessage !== null && (typeof warningMessage !== 'string' || warningMessage.trim().length === 0)) {
      throw new Error('不一致案内メッセージは非空文字列または null である必要がある');
    }
    if (suppressed && warningMessage === null) {
      throw new Error(`送金抑止時は不一致案内メッセージが必須である: ${parsedCategory.code()}`);
    }
    if (!(balanceByPlayerId instanceof Map)) {
      throw new Error('メンバー別差額マップは Map インスタンスである必要がある');
    }
    if (!playerIds || typeof playerIds[Symbol.iterator] !== 'function') {
      throw new Error('参加メンバーID一覧は反復可能である必要がある');
    }
    if (!settledTransfers || typeof settledTransfers[Symbol.iterator] !== 'function') {
      throw new Error('完了済み送金明細一覧は反復可能である必要がある');
    }

    const orderedPlayerIds = [...playerIds];
    const orderIndexMap = new Map();
    for (let idx = 0; idx < orderedPlayerIds.length; idx += 1) {
      orderIndexMap.set(orderedPlayerIds[idx], idx);
    }

    const savedTransfers = [...settledTransfers];
    for (const saved of savedTransfers) {
      if (!(saved instanceof TransferItem)) {
        throw new Error('完了済み送金明細は TransferItem インスタンスである必要がある');
      }
    }

    this.#category = parsedCategory;
    this.#suppressed = suppressed;
    this.#warningMessage = suppressed ? warningMessage : null;

    if (this.#suppressed) {
      this.#transfers = [];
      Object.freeze(this);
      return;
    }

    let balanceSum = new YenAmount(0);
    const nonZeroBalances = [];
    for (const pid of orderedPlayerIds) {
      const amount = balanceByPlayerId.get(pid);
      if (!(amount instanceof YenAmount)) {
        throw new Error(`メンバー ${String(pid)} の差額が YenAmount ではない`);
      }
      balanceSum = balanceSum.add(amount);
      if (!amount.isZero()) {
        nonZeroBalances.push({ playerId: pid, amount: amount.value() });
      }
    }

    if (!balanceSum.isZero()) {
      throw new Error(`${parsedCategory.title()}の全員差額合計が0円と一致しない: 合計=${balanceSum.value()}円`);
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
        throw new Error(`${parsedCategory.title()}の最小送金明細の算出に失敗した`);
      }
      this.#transfers = bestState.transfers.map((entry) => {
        const candidate = new TransferItem({
          category: parsedCategory,
          fromPlayerId: entry.fromPlayerId,
          toPlayerId: entry.toPlayerId,
          amount: entry.amount,
          settled: false,
        });
        const isAlreadySettled = savedTransfers.some((saved) => saved.matches(candidate));
        return isAlreadySettled ? candidate.withSettled(true) : candidate;
      });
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
   * 算出された本区分の送金明細を順方向で走査する反復子を返す。
   * 送金抑止時は0件の反復子を返す。
   * @returns {Iterator<TransferItem>} 送金明細反復子
   */
  [Symbol.iterator]() {
    return this.#transfers[Symbol.iterator]();
  }

  /**
   * 本精算結果の精算区分コード（`total` / `score` / `fee`）を返す。
   * カード識別および完了チェック更新時の区分指定に用いる。
   * @returns {'total'|'score'|'fee'} 精算区分コード
   */
  category() {
    return this.#category.code();
  }

  /**
   * 本精算区分の表示見出し名を返す。
   * 精算カード見出しおよび共有テキストのセクション見出しに用いる。
   * @returns {string} 精算区分表示名
   */
  title() {
    return this.#category.title();
  }

  /**
   * 不一致発生により本区分の送金算出・完了チェックが抑止されているかを返す。
   * カード単位の不一致案内表示および完了チェック操作ガードに用いる。
   * @returns {boolean} 送金抑止中であれば `true`
   */
  isSuppressed() {
    return this.#suppressed;
  }

  /**
   * 本区分の送金算出を抑止している不一致解消案内メッセージを返す。
   * 整合している場合は `null` を返す。
   * @returns {string|null} 不一致解消案内メッセージまたは `null`
   */
  warningMessage() {
    return this.#warningMessage;
  }

  /**
   * 本区分で算出された送金明細の件数を返す。
   * 送金抑止時および全員差額0円時は `0` を返す。
   * @returns {number} 送金明細件数
   */
  transferCount() {
    return this.#transfers.length;
  }

  /**
   * 指定インデックスの送金明細を取得する。
   * 範囲外のインデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりのインデックス
   * @returns {TransferItem} 該当送金明細
   */
  transferAt(index) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.#transfers.length) {
      throw new Error(`送金明細インデックスが範囲外である: ${String(index)}`);
    }
    return this.#transfers[index];
  }

  /**
   * 本区分内で指定された支払者・受取者ペアの送金明細を検索して返す。
   * 該当ペアが存在しない場合または抑止中の場合は `null` を返す。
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
   * 保存済みの完了送金明細と区分・ペア・金額が完全一致する明細が本区分に維持されているかを判定する。
   * 抑止中または金額・ペアが変化した場合は `false` を返す。
   * @param {TransferItem} savedTransfer 保存済みの完了送金明細
   * @returns {boolean} 同一区分・同一ペア・同一金額で維持されていれば `true`
   */
  hasMatchingTransfer(savedTransfer) {
    if (this.#suppressed) {
      return false;
    }
    return this.#transfers.some((current) => current.matches(savedTransfer));
  }

  /**
   * 精算共有テキスト用に本区分の見出しと送金明細リストを整形して返す。
   * 本区分が不一致抑止中の場合はエラーを送出して出力を抑止する。
   * @param {import('./PlayerList.js').PlayerList} playerList プレイヤー台帳
   * @returns {string} 本区分の整形済みテキストブロック
   */
  formatShareSection(playerList) {
    if (this.#suppressed) {
      throw new Error(`不一致が未解消のため${this.#category.title()}を出力できない: ${this.#warningMessage}`);
    }
    const lines = [`■ ${this.#category.title()}`];
    if (this.#transfers.length === 0) {
      lines.push('・送金なし');
    } else {
      for (const item of this.#transfers) {
        lines.push(`・${item.formatLine(playerList)}`);
      }
    }
    return lines.join('\n');
  }
}
