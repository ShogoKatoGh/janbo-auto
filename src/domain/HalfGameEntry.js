import { GameFormat } from './GameFormat.js';
import { PointValue } from './PointValue.js';
import { RawScore } from './RawScore.js';

/**
 * 半荘に参加する1プレイヤーの明細を表す結果クラスである。
 * 参加プレイヤーID、席順（4人セット `0〜3` / 3人セット `0〜2`）、入力素点（素点入力時）または直接入力ポイント（ポイント入力時）、飛ばし相手ID、および焼き鳥該当有無を保持・検証する。
 */
export class HalfGameEntry {
  /** @type {string} */
  #playerId;
  /** @type {number} */
  #seatOrder;
  /** @type {RawScore|null} */
  #rawScore;
  /** @type {PointValue|null} */
  #directPoint;
  /** @type {string|null} */
  #bustedBy;
  /** @type {boolean} */
  #yakitori;

  /**
   * 半荘明細の入力項目を検証して明細オブジェクトを生成する。
   * 対局形式に応じた席順の整数制約（4人セット `0〜3` / 3人セット `0〜2`）、入力素点または直接入力ポイントの排他制約、およびポイント入力時の飛ばし相手・焼き鳥禁止を検証する。
   * @param {{
   *   playerId: string,
   *   seatOrder: number,
   *   gameFormat?: GameFormat|'FOUR_PLAYER'|'THREE_PLAYER',
   *   rawScore?: number|RawScore|null,
   *   directPoint?: number|PointValue|null,
   *   bustedBy?: string|null,
   *   yakitori?: boolean
   * }} params 半荘明細定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('半荘明細定義オブジェクトが必須である');
    }
    const {
      playerId,
      seatOrder,
      rawScore = null,
      directPoint = null,
      bustedBy = null,
      yakitori = false,
    } = params;
    const format = GameFormat.resolveCompatibleFrom(params);
    if (typeof playerId !== 'string' || playerId.trim().length === 0) {
      throw new Error('半荘明細のプレイヤーIDは非空文字列である必要がある');
    }
    format.validateSeatOrder(seatOrder);
    const hasRawScore = rawScore !== null && rawScore !== undefined;
    const hasDirectPoint = directPoint !== null && directPoint !== undefined;
    if (hasRawScore === hasDirectPoint) {
      throw new Error('半荘明細には入力素点または直接入力ポイントのいずれか一方のみ指定する必要がある');
    }
    if (bustedBy !== null && (typeof bustedBy !== 'string' || bustedBy.trim().length === 0)) {
      throw new Error(`飛ばし相手IDが不正である: ${String(bustedBy)}`);
    }
    if (typeof yakitori !== 'boolean') {
      throw new Error(`焼き鳥該当有無は真偽値である必要がある: ${String(yakitori)}`);
    }

    let parsedRawScore = null;
    let parsedDirectPoint = null;
    if (hasDirectPoint) {
      parsedDirectPoint = directPoint instanceof PointValue ? directPoint : new PointValue(directPoint);
      if (bustedBy !== null) {
        throw new Error(`ポイント入力の半荘明細に飛ばし相手は指定できない: ${playerId.trim()}`);
      }
      if (yakitori) {
        throw new Error(`ポイント入力の半荘明細に焼き鳥は指定できない: ${playerId.trim()}`);
      }
    } else {
      parsedRawScore = rawScore instanceof RawScore ? rawScore : new RawScore(rawScore);
    }

    this.#playerId = playerId.trim();
    this.#seatOrder = seatOrder;
    this.#rawScore = parsedRawScore;
    this.#directPoint = parsedDirectPoint;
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
   * 半荘内の席順番号（4人セット `0:東, 1:南, 2:西, 3:北` / 3人セット `0:東, 1:南, 2:西`）を返す。
   * 同点時の順位決定および0.1pt端数調整の先頭者判定に用いる。
   * @returns {number} 席順番号
   */
  seatOrder() {
    return this.#seatOrder;
  }

  /**
   * 入力素点オブジェクトを返す。
   * 素点入力時は `RawScore`、ポイント入力時は `null` を返す。
   * @returns {RawScore|null} 入力素点または `null`
   */
  rawScore() {
    return this.#rawScore;
  }

  /**
   * 直接入力ポイントオブジェクトを返す。
   * ポイント入力時は `PointValue`、素点入力時は `null` を返す。
   * @returns {PointValue|null} 直接入力ポイントまたは `null`
   */
  directPoint() {
    return this.#directPoint;
  }

  /**
   * 本明細がポイント直接入力の明細かを判定する。
   * 半荘内の入力方式統一検証および計算分岐に用いる。
   * @returns {boolean} ポイント入力明細であれば `true`
   */
  isPointEntry() {
    return this.#directPoint !== null;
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
   * 素点入力かつトビ設定がONかつ入力素点が0点未満のときのみ `true` を返す。
   * @param {import('./ScoringRule.js').ScoringRule|null} rule 適用計算ルール（ポイント入力時は `null`）
   * @returns {boolean} トビ該当者であれば `true`
   */
  isBusted(rule) {
    return rule !== null && rule.tobiEnabled() && this.#rawScore !== null && this.#rawScore.isNegative();
  }

  /**
   * 指定された計算ルールと解決済みの飛ばし相手明細に対して飛ばし相手指定の妥当性を検証する。
   * 素点入力時はトビ設定の有効有無にかかわらず飛ばし相手の参照整合性（本人指定および不在・非参加者指定の禁止）を検証し、トビ設定ON時はさらに非トビ者への相手指定および入力素点0点未満の他トビ該当者指定をエラーで拒否する。
   * @param {import('./ScoringRule.js').ScoringRule|null} rule 適用計算ルール（ポイント入力時は `null`）
   * @param {HalfGameEntry|null} targetEntry 飛ばし相手として解決された半荘明細（未指定・非参加時は `null`）
   */
  validateBustedTarget(rule, targetEntry) {
    if (this.isPointEntry()) {
      return;
    }
    if (this.#bustedBy !== null) {
      if (this.#bustedBy === this.#playerId) {
        throw new Error(`トビ該当者本人を飛ばし相手に指定できない: ${this.#playerId}`);
      }
      if (!(targetEntry instanceof HalfGameEntry)) {
        throw new Error(`当該半荘の非参加者を飛ばし相手に指定できない: ${this.#bustedBy}`);
      }
    }
    if (!rule || !rule.tobiEnabled()) {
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
    if (targetEntry.rawScore().isNegative()) {
      throw new Error(`入力素点が負の他トビ該当者を飛ばし相手に指定できない: ${this.#bustedBy}`);
    }
  }

  /**
   * 永続化およびJSON出力用の半荘明細レコードへ変換する。
   * 素点入力時は `rawScore` を保持し、ポイント入力時は `rawScore: null` と `directPoint` を保持するレコード構造を返す。
   * @param {string} halfGameId 親半荘ID
   * @returns {{ halfGameId: string, playerId: string, seatOrder: number, rawScore: number|null, directPoint?: number, bustedBy: string|null, yakitori: boolean }} 半荘明細レコード
   */
  toRecord(halfGameId) {
    if (typeof halfGameId !== 'string' || halfGameId.trim().length === 0) {
      throw new Error('半荘IDは非空文字列である必要がある');
    }
    if (this.isPointEntry()) {
      return {
        halfGameId: halfGameId.trim(),
        playerId: this.#playerId,
        seatOrder: this.#seatOrder,
        rawScore: null,
        directPoint: this.#directPoint.value(),
        bustedBy: null,
        yakitori: false,
      };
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
