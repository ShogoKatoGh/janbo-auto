import { OpponentStat } from './OpponentStat.js';

/**
 * 対戦相手別成績画面における相手別直接差カード一覧を4段階決定論的順序で封入する不変一覧クラスである。
 * 相手プレイヤーの一意性保証、対局数・合計P・スコア・台帳登録順による整列、相手ID検索、および反復走査を担う。
 */
export class OpponentStatList {
  /** @type {OpponentStat[]} */
  #items;

  /**
   * 対戦相手別同卓成績配列を検証し、4段階の決定論的順序で整列して一覧オブジェクトを生成する。
   * 要素の型、相手プレイヤーIDの重複禁止、および台帳登録順インデックスの重複禁止を検証する。
   * @param {OpponentStat[]} [items] 対戦相手別同卓成績配列
   */
  constructor(items = []) {
    if (!Array.isArray(items)) {
      throw new Error('対戦相手別同卓成績一覧の初期データは配列である必要がある');
    }
    const seenOpponentIds = new Set();
    const seenRegIndices = new Set();
    const validated = [];
    for (const item of items) {
      if (!(item instanceof OpponentStat)) {
        throw new Error('対戦相手別同卓成績要素は OpponentStat インスタンスである必要がある');
      }
      if (seenOpponentIds.has(item.opponentId())) {
        throw new Error(`対戦相手別同卓成績の相手プレイヤーIDが重複している: ${item.opponentId()}`);
      }
      if (seenRegIndices.has(item.registrationIndex())) {
        throw new Error(
          `対戦相手別同卓成績の台帳登録順インデックスが重複している: ${item.registrationIndex()}`
        );
      }
      seenOpponentIds.add(item.opponentId());
      seenRegIndices.add(item.registrationIndex());
      validated.push(item);
    }
    validated.sort((a, b) => a.compareForDisplay(b));
    this.#items = validated;
    Object.freeze(this);
  }

  /**
   * 4段階決定論的整列順で対戦相手別成績を走査する反復子を返す。
   * 対戦相手別成績画面 `00700` の直接差カード一覧描画に用いる。
   * @returns {Iterator<OpponentStat>} 対戦相手別成績反復子
   */
  [Symbol.iterator]() {
    return this.#items[Symbol.iterator]();
  }

  /**
   * 同一半荘で1戦以上同卓した対戦相手の人数を返す。
   * 同卓相手人数確認に用いる。
   * @returns {number} 同卓相手人数
   */
  count() {
    return this.#items.length;
  }

  /**
   * 同一半荘で1戦以上同卓した相手が0人かを判定する。
   * 同卓相手0人時のデータなし案内表示判定に用いる。
   * @returns {boolean} 0人であれば `true`
   */
  isEmpty() {
    return this.#items.length === 0;
  }

  /**
   * 指定インデックス（0始まり、整列順）の対戦相手別同卓成績を取得する。
   * 範囲外のインデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりのインデックス
   * @returns {OpponentStat} 該当相手の同卓成績
   */
  at(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#items.length) {
      throw new Error(`対戦相手別同卓成績インデックスが範囲外である: ${String(index)}`);
    }
    return this.#items[index];
  }

  /**
   * 指定された相手プレイヤーIDの同卓成績を検索して返す。
   * 同卓実績がない場合または未登録の場合は `null` を返す。
   * @param {string} opponentId 対戦相手プレイヤーID
   * @returns {OpponentStat|null} 該当相手の同卓成績または `null`
   */
  findByOpponentId(opponentId) {
    if (typeof opponentId !== 'string' || opponentId.trim().length === 0) {
      return null;
    }
    const trimmed = opponentId.trim();
    return this.#items.find((item) => item.opponentId() === trimmed) ?? null;
  }
}
