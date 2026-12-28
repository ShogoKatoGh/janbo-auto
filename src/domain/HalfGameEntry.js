import { RawScore } from './RawScore.js';

/**
 * 半荘に参加する1プレイヤーの明細を表す結果クラスである。
 * 参加プレイヤーID、席順（0:東〜3:北）、入力素点、飛ばし相手ID、および焼き鳥該当有無を保持・検証する。
 */
export class HalfGameEntry {
  /** @type {string} */
  #playerId;
  /** @type {number} */
  #seatOrder;
  /** @type {RawScore} */
  #rawScore;
  /** @type {string|null} */
  #bustedBy;
  /** @type {boolean} */
  #yakitori;

  /**
   * 半荘明細の入力項目を検証して明細オブジェクトを生成する。
   * 席順の0〜3整数制約、素点の100点単位制約、および焼き鳥フラグの真偽値制約を検証する。
   * @param {{
   *   playerId: string,
   *   seatOrder: number,
   *   rawScore: number|RawScore,
   *   bustedBy?: string|null,
   *   yakitori?: boolean
   * }} params 半荘明細定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('半荘明細定義オブジェクトが必須である');
    }
    const { playerId, seatOrder, rawScore, bustedBy = null, yakitori = false } = params;
    if (typeof playerId !== 'string' || playerId.trim().length === 0) {
      throw new Error('半荘明細のプレイヤーIDは非空文字列である必要がある');
    }
    if (typeof seatOrder !== 'number' || !Number.isSafeInteger(seatOrder) || seatOrder < 0 || seatOrder > 3) {
      throw new Error(`席順は0〜3の整数である必要がある: ${String(seatOrder)}`);
    }
    const score = rawScore instanceof RawScore ? rawScore : new RawScore(rawScore);
    if (bustedBy !== null && (typeof bustedBy !== 'string' || bustedBy.trim().length === 0)) {
      throw new Error(`飛ばし相手IDが不正である: ${String(bustedBy)}`);
    }
    if (typeof yakitori !== 'boolean') {
      throw new Error(`焼き鳥該当有無は真偽値である必要がある: ${String(yakitori)}`);
    }

    this.#playerId = playerId.trim();
    this.#seatOrder = seatOrder;
    this.#rawScore = score;
    this.#bustedBy = bustedBy === null ? null : bustedBy.trim();
    this.#yakitori = yakitori;
    Object.freeze(this);
  }

  /**
   * 参加プレイヤーIDを返す。
   * プレイヤー台帳およびセッション参加者との紐付けに用いる。
   * @returns {string} プレイヤーID
   */
  playerId() {
    return this.#playerId;
  }

  /**
   * 半荘内の席順番号（0:東, 1:南, 2:西, 3:北）を返す。
   * 同点時の順位決定および0.1pt端数調整の先頭者判定に用いる。
   * @returns {number} 席順番号
   */
  seatOrder() {
    return this.#seatOrder;
  }

  /**
   * 入力素点オブジェクトを返す。
   * トビ判定、素点合計一致検証、および箱下清算の基準値として用いる。
   * @returns {RawScore} 入力素点
   */
  rawScore() {
    return this.#rawScore;
  }

  /**
   * 飛ばし相手プレイヤーIDを返す。
   * 指定なしの場合は `null` を返す。
   * @returns {string|null} 飛ばし相手プレイヤーID
   */
  bustedBy() {
    return this.#bustedBy;
  }

  /**
   * 焼き鳥該当有無を返す。
   * 焼き鳥ペナルティの適用対象判定に用いる。
   * @returns {boolean} 焼き鳥該当であれば `true`
   */
  yakitori() {
    return this.#yakitori;
  }

  /**
   * 指定された計算ルールの下で自身がトビ該当者かを判定する。
   * トビ設定がONかつ入力素点が0点未満のときのみ `true` を返す。
   * @param {import('./ScoringRule.js').ScoringRule} rule 適用計算ルール
   * @returns {boolean} トビ該当者であれば `true`
   */
  isBusted(rule) {
    return rule.tobiEnabled() && this.#rawScore.isNegative();
  }

  /**
   * 指定された計算ルールと解決済みの飛ばし相手明細に対して飛ばし相手指定の妥当性を検証する。
   * トビ設定ON時は、本人指定・入力素点0点未満の他トビ該当者指定・非参加者指定・非トビ者への相手指定をエラーで拒否する。
   * @param {import('./ScoringRule.js').ScoringRule} rule 適用計算ルール
   * @param {HalfGameEntry|null} targetEntry 飛ばし相手として解決された半荘明細（未指定・非参加時は `null`）
   */
  validateBustedTarget(rule, targetEntry) {
    if (!rule.tobiEnabled()) {
      return;
    }
    if (!this.#rawScore.isNegative()) {
      if (this.#bustedBy !== null) {
        throw new Error(`非トビ参加者に飛ばし相手は指定できない: ${this.#playerId}`);
      }
      return;
    }
    if (this.#bustedBy === null) {
      return;
    }
    if (this.#bustedBy === this.#playerId) {
      throw new Error(`トビ該当者本人を飛ばし相手に指定できない: ${this.#playerId}`);
    }
    if (!(targetEntry instanceof HalfGameEntry)) {
      throw new Error(`当該半荘の非参加者を飛ばし相手に指定できない: ${this.#bustedBy}`);
    }
    if (targetEntry.rawScore().isNegative()) {
      throw new Error(`入力素点が負の他トビ該当者を飛ばし相手に指定できない: ${this.#bustedBy}`);
    }
  }

  /**
   * 永続化およびJSON出力用の半荘明細レコードへ変換する。
   * 半荘明細ストアの1レコード構造を返す。
   * @param {string} halfGameId 親半荘ID
   * @returns {{ halfGameId: string, playerId: string, seatOrder: number, rawScore: number, bustedBy: string|null, yakitori: boolean }} 半荘明細レコード
   */
  toRecord(halfGameId) {
    if (typeof halfGameId !== 'string' || halfGameId.trim().length === 0) {
      throw new Error('半荘IDは非空文字列である必要がある');
    }
    return {
      halfGameId: halfGameId.trim(),
      playerId: this.#playerId,
      seatOrder: this.#seatOrder,
      rawScore: this.#rawScore.value(),
      bustedBy: this.#bustedBy,
      yakitori: this.#yakitori,
    };
  }
}
