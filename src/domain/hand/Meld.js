import { TileKind } from './TileKind.js';
import { TileKindList } from './TileKindList.js';

/**
 * 1組の面子（宣言副露4種: chi/pon/minkan/ankan、および門前分解3種: shuntsu/anko/ron_minko）を表す不変物クラスである。
 * 種別に応じた牌構成の妥当性検証、門前維持判定、および1面子あたりの符数・役判定属性を一箇所に集約する。
 */
export class Meld {
  /** @type {ReadonlySet<string>} */
  static #VALID_TYPES = new Set(['chi', 'pon', 'minkan', 'ankan', 'shuntsu', 'anko', 'ron_minko']);
  /** @type {ReadonlySet<string>} */
  static #DECLARED_TYPES = new Set(['chi', 'pon', 'minkan', 'ankan']);

  /** @type {'chi'|'pon'|'minkan'|'ankan'|'shuntsu'|'anko'|'ron_minko'} */
  #type;
  /** @type {TileKindList} */
  #tiles;
  /** @type {TileKind} */
  #firstBaseTile;

  /**
   * 面子種別と構成牌一覧を検証して面子オブジェクトを生成する。
   * 枚数不一致、連続しない順子、同一牌種でない刻子・槓子、または裏牌混入は即例外を送出する（RULE-00100-020）。
   * @param {{ type: 'chi'|'pon'|'minkan'|'ankan'|'shuntsu'|'anko'|'ron_minko', tiles: TileKindList|Array<TileKind|string> }} params 面子定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('面子定義はオブジェクトである必要がある');
    }
    const { type, tiles } = params;
    if (typeof type !== 'string' || !Meld.#VALID_TYPES.has(type)) {
      throw new Error(`未定義の面子種別である: ${String(type)}`);
    }
    const tileList = tiles instanceof TileKindList ? tiles : new TileKindList(tiles);
    tileList.assertAllFaceTiles('面子');

    if (type === 'chi' || type === 'shuntsu') {
      if (tileList.count() !== 3) {
        throw new Error(`順子（${type}）は3枚で構成する必要がある`);
      }
      const sorted = tileList.sortedByNaturalOrder();
      const first = sorted.at(0);
      const second = sorted.at(1);
      const third = sorted.at(2);
      const suit = first.suit();
      if (!first.isNumberTile() || second.suit() !== suit || third.suit() !== suit) {
        throw new Error(`順子（${type}）は同色の数牌3枚で構成する必要がある`);
      }
      const n0 = /** @type {number} */ (first.number());
      const n1 = /** @type {number} */ (second.number());
      const n2 = /** @type {number} */ (third.number());
      if (n1 !== n0 + 1 || n2 !== n1 + 1) {
        throw new Error(`順子（${type}）は連続する3枚で構成する必要がある`);
      }
      this.#tiles = sorted;
      this.#firstBaseTile = first.baseTile();
    } else if (type === 'pon' || type === 'anko' || type === 'ron_minko') {
      if (tileList.count() !== 3) {
        throw new Error(`刻子（${type}）は3枚で構成する必要がある`);
      }
      if (!tileList.allSameBase()) {
        throw new Error(`刻子（${type}）は同一通常牌種3枚で構成する必要がある`);
      }
      this.#tiles = tileList;
      this.#firstBaseTile = tileList.at(0).baseTile();
    } else {
      if (tileList.count() !== 4) {
        throw new Error(`槓子（${type}）は4枚で構成する必要がある`);
      }
      if (!tileList.allSameBase()) {
        throw new Error(`槓子（${type}）は同一通常牌種4枚で構成する必要がある`);
      }
      this.#tiles = tileList;
      this.#firstBaseTile = tileList.at(0).baseTile();
    }

    this.#type = /** @type {'chi'|'pon'|'minkan'|'ankan'|'shuntsu'|'anko'|'ron_minko'} */ (type);
    Object.freeze(this);
  }

  /**
   * 面子種別を返す。
   * @returns {'chi'|'pon'|'minkan'|'ankan'|'shuntsu'|'anko'|'ron_minko'} 面子種別
   */
  type() {
    return this.#type;
  }

  /**
   * 構成牌一覧を返す。
   * @returns {TileKindList} 構成牌一覧
   */
  tiles() {
    return this.#tiles;
  }

  /**
   * 順子の最小牌または刻子・槓子の代表通常牌を返す。
   * 三色同順・一気通貫・三色同刻・役牌刻子の判定に用いる。
   * @returns {TileKind} 代表通常牌
   */
  firstBaseTile() {
    return this.#firstBaseTile;
  }

  /**
   * プレイヤーが宣言した副露・暗槓（`chi`/`pon`/`minkan`/`ankan`）であるか判定する。
   * @returns {boolean} 宣言副露4種であれば `true`
   */
  isDeclared() {
    return Meld.#DECLARED_TYPES.has(this.#type);
  }

  /**
   * 門前状態を崩す副露（`chi`/`pon`/`minkan`）であるか判定する（RULE-00100-021）。
   * 暗槓（`ankan`）は門前を維持するため `false` を返す。
   * @returns {boolean} 門前を崩す副露であれば `true`
   */
  breaksMenzen() {
    return this.#type === 'chi' || this.#type === 'pon' || this.#type === 'minkan';
  }

  /**
   * 順子（`chi` または `shuntsu`）であるか判定する。
   * @returns {boolean} 順子であれば `true`
   */
  isSequence() {
    return this.#type === 'chi' || this.#type === 'shuntsu';
  }

  /**
   * 刻子（`pon`/`anko`/`ron_minko`）であるか判定する。
   * @returns {boolean} 刻子であれば `true`
   */
  isTriplet() {
    return this.#type === 'pon' || this.#type === 'anko' || this.#type === 'ron_minko';
  }

  /**
   * 槓子（`minkan`/`ankan`）であるか判定する。
   * @returns {boolean} 槓子であれば `true`
   */
  isKan() {
    return this.#type === 'minkan' || this.#type === 'ankan';
  }

  /**
   * 刻子または槓子であるか判定する。
   * 対々和・三色同刻・役牌・三元・四喜の判定に用いる。
   * @returns {boolean} 刻子または槓子であれば `true`
   */
  isTripletOrKan() {
    return this.isTriplet() || this.isKan();
  }

  /**
   * 暗刻または暗槓（`anko`/`ankan`）であるか判定する。
   * 三暗刻・四暗刻の判定に用いる。
   * @returns {boolean} 暗刻または暗槓であれば `true`
   */
  isClosedTripletOrKan() {
    return this.#type === 'anko' || this.#type === 'ankan';
  }

  /**
   * 構成牌に么九牌（1・9・字牌）が1枚以上含まれるか判定する。
   * 混全帯么九の判定に用いる。
   * @returns {boolean} 么九牌を含めば `true`
   */
  containsTerminalOrHonor() {
    return this.#tiles.hasTerminalOrHonor();
  }

  /**
   * 構成牌に老頭牌（数牌1・9）が1枚以上含まれるか判定する。
   * 純全帯么九の判定に用いる。
   * @returns {boolean} 老頭牌を含めば `true`
   */
  containsTerminal() {
    return this.#tiles.hasTerminal();
  }

  /**
   * 1面子単位の符数を返す（RULE-00100-025）。
   * 順子は0符、中張牌は明刻2・暗刻4・明槓8・暗槓16、么九牌はその2倍を返す。
   * @returns {number} 面子符
   */
  fu() {
    if (this.isSequence()) {
      return 0;
    }
    const factor = this.#firstBaseTile.isTerminalOrHonor() ? 2 : 1;
    if (this.#type === 'pon' || this.#type === 'ron_minko') {
      return 2 * factor;
    }
    if (this.#type === 'anko') {
      return 4 * factor;
    }
    if (this.#type === 'minkan') {
      return 8 * factor;
    }
    return 16 * factor;
  }

  /**
   * 順子比較キー（例: `m1` は一二三萬）を返す。順子以外は `null` を返す。
   * 一盃口・二盃口・三色同順・一気通貫の判定に用いる。
   * @returns {string|null} 順子キーまたは `null`
   */
  sequenceKey() {
    if (!this.isSequence()) {
      return null;
    }
    return `${this.#firstBaseTile.suit()}${this.#firstBaseTile.number()}`;
  }
}
