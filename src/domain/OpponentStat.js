import { PointAmount } from './PointAmount.js';
import { PointValue } from './PointValue.js';

/**
 * 対戦相手別成績画面における同一半荘同卓基準の対戦相手1人分の直接差成績を表す不変結果クラスである。
 * 対局数・スコア差・チップ差・場代を含まない合計P差の保持と表示書式・文字色トーン判定、および4段階決定論的整列比較を担う。
 */
export class OpponentStat {
  /** @type {string} */
  #opponentId;
  /** @type {string} */
  #opponentName;
  /** @type {number} */
  #registrationIndex;
  /** @type {number} */
  #coGamesPlayed;
  /** @type {PointValue} */
  #directPointDiff;
  /** @type {number} */
  #directChipDiff;
  /** @type {PointAmount} */
  #directBalanceDiff;

  /**
   * 対戦相手1人分の直接差4指標を検証してオブジェクトを生成する。
   * 相手ID・名称の非空性、台帳登録順インデックス0以上、対局数1回以上、ならびにスコア・チップ・合計Pの単位制約を検証する。
   * @param {{
   *   opponentId: string,
   *   opponentName: string,
   *   registrationIndex: number,
   *   coGamesPlayed: number,
   *   directPointDiff: number|PointValue,
   *   directChipDiff: number,
   *   directBalanceDiff: number|PointAmount
   * }} params 対戦相手別直接差成績1件の定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('対戦相手別成績の定義はオブジェクトである必要がある');
    }
    const {
      opponentId,
      opponentName,
      registrationIndex,
      coGamesPlayed,
      directPointDiff,
      directChipDiff,
      directBalanceDiff,
    } = params;

    if (typeof opponentId !== 'string' || opponentId.trim().length === 0) {
      throw new Error('対戦相手のプレイヤーIDは非空文字列である必要がある');
    }
    if (typeof opponentName !== 'string' || opponentName.trim().length === 0) {
      throw new Error('対戦相手のプレイヤー名は非空文字列である必要がある');
    }
    if (
      typeof registrationIndex !== 'number' ||
      !Number.isSafeInteger(registrationIndex) ||
      registrationIndex < 0
    ) {
      throw new Error(`対戦相手の台帳登録順インデックスは0以上の整数である必要がある: ${String(registrationIndex)}`);
    }
    if (typeof coGamesPlayed !== 'number' || !Number.isSafeInteger(coGamesPlayed) || coGamesPlayed < 1) {
      throw new Error(`対戦相手別成績の対局数は1以上の整数である必要がある: ${String(coGamesPlayed)}`);
    }
    if (typeof directChipDiff !== 'number' || !Number.isSafeInteger(directChipDiff)) {
      throw new Error(`対戦相手別成績のチップ差は1枚単位の整数である必要がある: ${String(directChipDiff)}`);
    }

    const parsedPointDiff =
      directPointDiff instanceof PointValue ? directPointDiff : new PointValue(directPointDiff);
    const parsedBalanceDiff =
      directBalanceDiff instanceof PointAmount
        ? directBalanceDiff
        : new PointAmount(directBalanceDiff, { label: '対戦相手別合計P差' });

    this.#opponentId = opponentId.trim();
    this.#opponentName = opponentName.trim();
    this.#registrationIndex = registrationIndex;
    this.#coGamesPlayed = coGamesPlayed;
    this.#directPointDiff = parsedPointDiff;
    this.#directChipDiff = Object.is(directChipDiff, -0) ? 0 : directChipDiff;
    this.#directBalanceDiff = parsedBalanceDiff;
    Object.freeze(this);
  }

  /**
   * 対戦相手のプレイヤー識別子を返す。
   * 相手別カードの識別および検索照合に用いる。
   * @returns {string} 対戦相手プレイヤーID
   */
  opponentId() {
    return this.#opponentId;
  }

  /**
   * 対戦相手のプレイヤー名を返す。
   * 対戦相手別直接差カードの見出し表示に用いる。
   * @returns {string} 対戦相手プレイヤー名
   */
  opponentName() {
    return this.#opponentName;
  }

  /**
   * 対戦相手のプレイヤー台帳登録順インデックス（0始まり）を返す。
   * 対局数・合計P・スコアがすべて同値となった際の最終タイブレーク判定に用いる。
   * @returns {number} 台帳登録順インデックス
   */
  registrationIndex() {
    return this.#registrationIndex;
  }

  /**
   * 同一半荘で同卓した対局数（抜け番除外、1回以上）を返す。
   * カードの対局数表示および第1整列キーに用いる。
   * @returns {number} 同卓対局数
   */
  coGamesPlayed() {
    return this.#coGamesPlayed;
  }

  /**
   * 非損益項目の表示規則に従い、同卓対局数を先頭符号なしの文字列へ整形して返す。
   * `withUnit: true` 指定時は末尾に単位 `回` を付与する。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みの対局数文字列
   */
  formatCoGamesPlayed(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('対局数の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? false;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return `${this.#coGamesPlayed}${withUnit ? '回' : ''}`;
  }

  /**
   * 同卓対局数に対する非損益文字色トーン区分を返す。
   * 同卓1回以上のため標準文字色 `positive` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'} 標準文字色トーン区分
   */
  coGamesPlayedTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('対局数は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return 'positive';
  }

  /**
   * 全同卓半荘における直接スコア差（`対象プレイヤー同卓pt - 相手同卓pt`）オブジェクトを返す。
   * スコア表示および第3整列キーに用いる。
   * @returns {PointValue} 直接スコア差
   */
  directPointDiff() {
    return this.#directPointDiff;
  }

  /**
   * 損益項目の表示規則に従い、直接スコア差を正数 `+` 付与で文字列整形して返す。
   * 既定では末尾に `pt` を付与し、`withUnit: false` 指定時は数値と符号のみを返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みの直接スコア差文字列
   */
  formatDirectPointDiff(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('スコア差の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? true;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return `${this.#directPointDiff.format({ signed: true })}${withUnit ? 'pt' : ''}`;
  }

  /**
   * 直接スコア差に対する文字色トーン区分を返す。
   * 正数は標準文字色 `positive`、0は補助文字色 `zero`、負数は赤字 `negative` を返し、未知区分はエラーを送出する。
   * @param {'signed'|'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  directPointDiffTone(kind = 'signed') {
    return this.#directPointDiff.displayTone(kind);
  }

  /**
   * 同一半荘で1回以上同卓した対象セッションにおける直接チップ枚数差（`対象チップ枚数 - 相手チップ枚数`）を返す。
   * 相手別カードのチップ指標参照に用いる。
   * @returns {number} 直接チップ枚数差
   */
  directChipDiff() {
    return this.#directChipDiff;
  }

  /**
   * 損益項目の表示規則に従い、直接チップ枚数差を正数 `+` 付与で文字列整形して返す。
   * 既定では末尾に `枚` を付与し、`withUnit: false` 指定時は数値と符号のみを返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みの直接チップ枚数差文字列
   */
  formatDirectChipDiff(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('チップ差の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? true;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    const suffix = withUnit ? '枚' : '';
    if (this.#directChipDiff === 0) {
      return `0${suffix}`;
    }
    if (this.#directChipDiff > 0) {
      return `+${this.#directChipDiff}${suffix}`;
    }
    return `${this.#directChipDiff}${suffix}`;
  }

  /**
   * 直接チップ枚数差に対する文字色トーン区分を返す。
   * 正数は標準文字色 `positive`、0は補助文字色 `zero`、負数は赤字 `negative` を返し、未知区分はエラーを送出する。
   * @param {'signed'|'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  directChipDiffTone(kind = 'signed') {
    if (kind !== 'signed' && kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    if (this.#directChipDiff > 0) return 'positive';
    if (this.#directChipDiff < 0) return 'negative';
    return 'zero';
  }

  /**
   * 同一半荘で1回以上同卓した各対象セッションにおける場代を含まない直接合計P差の合計オブジェクトを返す。
   * 相手別カードの合計P表示および第2整列キーに用いる。
   * @returns {PointAmount} 直接合計P差
   */
  directBalanceDiff() {
    return this.#directBalanceDiff;
  }

  /**
   * 増減値の表示規則に従い、直接合計P差を3桁カンマ区切り・正数 `+` 付与で文字列整形して返す。
   * 既定では末尾に `P` を付与し、`withUnit: false` 指定時は数値と符号のみを返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みの直接合計P差文字列
   */
  formatDirectBalanceDiff(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('合計P差の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? true;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return this.#directBalanceDiff.format({ signed: true, withUnit });
  }

  /**
   * 直接合計P差に対する文字色トーン区分を返す。
   * 正数は標準文字色 `positive`、0は補助文字色 `zero`、負数は赤字 `negative` を返し、未知区分はエラーを送出する。
   * @param {'signed'|'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  directBalanceDiffTone(kind = 'signed') {
    return this.#directBalanceDiff.displayTone(kind);
  }

  /**
   * 決定論的4段階整列規則（対局数降順 → 合計P降順 → スコア降順 → 台帳登録順昇順）で別の相手成績と比較する。
   * 対戦相手別直接差カード一覧の表示順を一意に決定するために用いる。
   * @param {OpponentStat} other 比較対象の対戦相手別成績
   * @returns {number} 整列比較結果
   */
  compareForDisplay(other) {
    if (!(other instanceof OpponentStat)) {
      throw new Error('比較対象は OpponentStat インスタンスである必要がある');
    }
    const gamesDiff = other.coGamesPlayed() - this.#coGamesPlayed;
    if (gamesDiff !== 0) {
      return gamesDiff;
    }
    const balanceDiff = other.directBalanceDiff().compareTo(this.#directBalanceDiff);
    if (balanceDiff !== 0) {
      return balanceDiff;
    }
    const pointDiff = other.directPointDiff().compareTo(this.#directPointDiff);
    if (pointDiff !== 0) {
      return pointDiff;
    }
    return this.#registrationIndex - other.registrationIndex();
  }
}
