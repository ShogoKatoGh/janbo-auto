import { MeldList } from './MeldList.js';
import { TileKind } from './TileKind.js';

/**
 * 1回の和了における対局条件と状況役トグル9種を表す不変物クラスである。
 * 親・子と自風の整合検証、本場・供託の範囲検証、および状況役の前提・排他制約検証を担う（RULE-00100-021）。
 */
export class WinCondition {
  /** @type {ReadonlySet<string>} */
  static #VALID_FLAGS = new Set([
    'riichi',
    'doubleRiichi',
    'ippatsu',
    'haitei',
    'houtei',
    'rinshan',
    'chankan',
    'tenhou',
    'chiihou',
  ]);

  /** @type {'ron'|'tsumo'} */
  #winType;
  /** @type {boolean} */
  #isDealer;
  /** @type {TileKind} */
  #roundWind;
  /** @type {TileKind} */
  #seatWind;
  /** @type {number} */
  #honbaCount;
  /** @type {number} */
  #kyotakuCount;
  /** @type {ReadonlySet<string>} */
  #situationalFlags;

  /**
   * 対局条件と状況役フラグを検証してオブジェクトを生成する。
   * 未定義区分値・範囲外数値・親と自風の矛盾・状況役の排他違反は暗黙補正せず例外を送出する（RULE-00100-021）。
   * @param {{
   *   winType?: 'ron'|'tsumo',
   *   isDealer?: boolean,
   *   roundWind?: TileKind|string,
   *   seatWind?: TileKind|string,
   *   honbaCount?: number,
   *   kyotakuCount?: number,
   *   situationalFlags?: Iterable<string>
   * }} [params] 対局条件パラメータ
   */
  constructor(params = {}) {
    if (params === null || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('対局条件はオブジェクトである必要がある');
    }
    const {
      winType = 'ron',
      isDealer = false,
      roundWind = '1z',
      seatWind = isDealer ? '1z' : '2z',
      honbaCount = 0,
      kyotakuCount = 0,
      situationalFlags = [],
    } = params;

    if (winType !== 'ron' && winType !== 'tsumo') {
      throw new Error(`和了区分は ron または tsumo である必要がある: ${String(winType)}`);
    }
    if (typeof isDealer !== 'boolean') {
      throw new Error(`親・子区分は真偽値である必要がある: ${String(isDealer)}`);
    }
    const resolvedRoundWind = TileKind.of(roundWind);
    const resolvedSeatWind = TileKind.of(seatWind);
    if (!resolvedRoundWind.isWind()) {
      throw new Error(`場風は風牌（1z〜4z）である必要がある: ${resolvedRoundWind.code()}`);
    }
    if (!resolvedSeatWind.isWind()) {
      throw new Error(`自風は風牌（1z〜4z）である必要がある: ${resolvedSeatWind.code()}`);
    }
    if (isDealer && resolvedSeatWind.code() !== '1z') {
      throw new Error('親の自風は東（1z）固定である必要がある');
    }
    if (!isDealer && resolvedSeatWind.code() === '1z') {
      throw new Error('子の自風には南（2z）・西（3z）・北（4z）のいずれかを指定する必要がある');
    }
    if (!Number.isSafeInteger(honbaCount) || honbaCount < 0 || honbaCount > 99) {
      throw new Error(`本場数は0〜99の整数である必要がある: ${String(honbaCount)}`);
    }
    if (!Number.isSafeInteger(kyotakuCount) || kyotakuCount < 0 || kyotakuCount > 99) {
      throw new Error(`供託立直棒は0〜99の整数である必要がある: ${String(kyotakuCount)}`);
    }

    const flagSet = new Set();
    if (situationalFlags !== undefined) {
      if (typeof situationalFlags[Symbol.iterator] !== 'function') {
        throw new Error('状況役フラグは反復可能オブジェクトである必要がある');
      }
      for (const flag of situationalFlags) {
        if (typeof flag !== 'string' || !WinCondition.#VALID_FLAGS.has(flag)) {
          throw new Error(`未定義の状況役フラグである: ${String(flag)}`);
        }
        flagSet.add(flag);
      }
    }

    if (flagSet.has('riichi') && flagSet.has('doubleRiichi')) {
      throw new Error('立直とダブル立直は同時に指定できない');
    }
    const hasRiichiFamily = flagSet.has('riichi') || flagSet.has('doubleRiichi');
    if (flagSet.has('ippatsu') && !hasRiichiFamily) {
      throw new Error('一発は立直またはダブル立直がONのときのみ指定できる');
    }
    if (flagSet.has('ippatsu') && (flagSet.has('rinshan') || flagSet.has('tenhou') || flagSet.has('chiihou'))) {
      throw new Error('一発は嶺上開花・天和・地和と同時に指定できない');
    }
    if ((flagSet.has('haitei') || flagSet.has('rinshan') || flagSet.has('tenhou') || flagSet.has('chiihou')) && winType !== 'tsumo') {
      throw new Error('海底摸月・嶺上開花・天和・地和はツモ和了時のみ指定できる');
    }
    if ((flagSet.has('houtei') || flagSet.has('chankan')) && winType !== 'ron') {
      throw new Error('河底撈魚・槍槓はロン和了時のみ指定できる');
    }
    const mutuallyExclusiveCount = ['haitei', 'houtei', 'rinshan', 'chankan'].filter((f) => flagSet.has(f)).length;
    if (mutuallyExclusiveCount > 1) {
      throw new Error('海底摸月・河底撈魚・嶺上開花・槍槓は相互排他である');
    }
    if (flagSet.has('tenhou')) {
      if (!isDealer) {
        throw new Error('天和は親のツモ和了時のみ指定できる');
      }
      if (flagSet.size > 1) {
        throw new Error('天和は他の状況役と同時に指定できない');
      }
    }
    if (flagSet.has('chiihou')) {
      if (isDealer) {
        throw new Error('地和は子のツモ和了時のみ指定できる');
      }
      if (flagSet.size > 1) {
        throw new Error('地和は他の状況役と同時に指定できない');
      }
    }

    this.#winType = winType;
    this.#isDealer = isDealer;
    this.#roundWind = resolvedRoundWind;
    this.#seatWind = resolvedSeatWind;
    this.#honbaCount = honbaCount;
    this.#kyotakuCount = kyotakuCount;
    this.#situationalFlags = flagSet;
    Object.freeze(this);
  }

  /**
   * 和了区分（`'ron'` または `'tsumo'`）を返す。
   * @returns {'ron'|'tsumo'} 和了区分
   */
  winType() {
    return this.#winType;
  }

  /**
   * ロン和了であるかを判定する。
   * @returns {boolean} ロン和了であれば `true`
   */
  isRon() {
    return this.#winType === 'ron';
  }

  /**
   * ツモ和了であるかを判定する。
   * @returns {boolean} ツモ和了であれば `true`
   */
  isTsumo() {
    return this.#winType === 'tsumo';
  }

  /**
   * 親の和了であるかを判定する。
   * @returns {boolean} 親であれば `true`
   */
  isDealer() {
    return this.#isDealer;
  }

  /**
   * 場風牌区分を返す。
   * @returns {TileKind} 場風牌
   */
  roundWind() {
    return this.#roundWind;
  }

  /**
   * 自風牌区分を返す。
   * @returns {TileKind} 自風牌
   */
  seatWind() {
    return this.#seatWind;
  }

  /**
   * 指定牌が場風かつ自風の連風牌であるかを判定する。
   * @param {TileKind} tile 判定対象牌
   * @returns {boolean} 連風牌であれば `true`
   */
  isDoubleWind(tile) {
    return tile.sameBaseAs(this.#roundWind) && tile.sameBaseAs(this.#seatWind);
  }

  /**
   * 本場数（0〜99）を返す。
   * @returns {number} 本場数
   */
  honbaCount() {
    return this.#honbaCount;
  }

  /**
   * 供託立直棒数（0〜99）を返す。
   * @returns {number} 供託立直棒数
   */
  kyotakuCount() {
    return this.#kyotakuCount;
  }

  /**
   * 指定した状況役フラグが有効かを判定する。
   * @param {string} flag 状況役フラグ名
   * @returns {boolean} 有効であれば `true`
   */
  hasFlag(flag) {
    return this.#situationalFlags.has(flag);
  }

  /**
   * 立直またはダブル立直が有効かを判定する。
   * 裏ドラ表示牌の入力可否および裏ドラ加算判定に用いる。
   * @returns {boolean} 立直系が有効であれば `true`
   */
  hasAnyRiichi() {
    return this.#situationalFlags.has('riichi') || this.#situationalFlags.has('doubleRiichi');
  }

  /**
   * 宣言副露一覧に対する状況役の前提制約（門前・槓子・副露0組）を検証する（RULE-00100-021）。
   * @param {MeldList} declaredMelds 宣言副露一覧
   */
  validateAgainstMelds(declaredMelds) {
    if (!(declaredMelds instanceof MeldList)) {
      throw new Error('副露検証対象は MeldList である必要がある');
    }
    if (this.hasAnyRiichi() && !declaredMelds.isMenzen()) {
      throw new Error('立直およびダブル立直は門前状態でのみ指定できる');
    }
    if (this.hasFlag('rinshan') && declaredMelds.kanCount() < 1) {
      throw new Error('嶺上開花は副露に槓子（明槓または暗槓）が1組以上ある場合のみ指定できる');
    }
    if ((this.hasFlag('tenhou') || this.hasFlag('chiihou')) && declaredMelds.count() > 0) {
      throw new Error('天和および地和は副露0組（暗槓不可）の場合のみ指定できる');
    }
  }
}
