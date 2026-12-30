import { Meld } from './Meld.js';
import { TileKind } from './TileKind.js';
import { TileKindList } from './TileKindList.js';

/**
 * 複数組の面子（宣言副露一覧・門前分解面子一覧・全面子一覧）を保持する不変一覧クラスである。
 * 副露4組上限検証、門前判定、面子符合計、および面子構成に依存する役条件の集計を一覧内部へ集約する。
 */
export class MeldList {
  /** @type {ReadonlyArray<Meld>} */
  #melds;

  /**
   * Meld 配列から不変の面子一覧を生成する。
   * @param {Array<Meld|{ type: 'chi'|'pon'|'minkan'|'ankan'|'shuntsu'|'anko'|'ron_minko', tiles: TileKindList|Array<TileKind|string> }>} [melds] 面子一覧
   */
  constructor(melds = []) {
    if (!Array.isArray(melds)) {
      throw new Error('面子一覧の初期データは配列である必要がある');
    }
    this.#melds = Object.freeze(melds.map((item) => (item instanceof Meld ? item : new Meld(item))));
    Object.freeze(this);
  }

  /**
   * 保持している面子を走査する反復子を返す。
   * @returns {Iterator<Meld>} 面子反復子
   */
  [Symbol.iterator]() {
    return this.#melds[Symbol.iterator]();
  }

  /**
   * 面子組数を返す。
   * @returns {number} 組数
   */
  count() {
    return this.#melds.length;
  }

  /**
   * 面子が0組であるかを判定する。
   * @returns {boolean} 0組であれば `true`
   */
  isEmpty() {
    return this.#melds.length === 0;
  }

  /**
   * 別の面子一覧を結合した新しい面子一覧を返す。
   * @param {MeldList} other 結合する面子一覧
   * @returns {MeldList} 結合後の面子一覧
   */
  concat(other) {
    if (!(other instanceof MeldList)) {
      throw new Error('結合対象は MeldList である必要がある');
    }
    return new MeldList([...this.#melds, ...other]);
  }

  /**
   * 宣言副露4種のみで構成され、かつ最大4組以内であることを検証する（RULE-00100-020）。
   */
  assertDeclaredMax4() {
    if (this.#melds.length > 4) {
      throw new Error(`副露は最大4組まで指定可能である: ${this.#melds.length}組`);
    }
    for (const meld of this.#melds) {
      if (!meld.isDeclared()) {
        throw new Error(`副露欄に宣言副露以外の面子種別は指定できない: ${meld.type()}`);
      }
    }
  }

  /**
   * 門前状態（チー・ポン・明槓が0組）であるか判定する（RULE-00100-021）。
   * @returns {boolean} 門前であれば `true`
   */
  isMenzen() {
    return this.#melds.every((meld) => !meld.breaksMenzen());
  }

  /**
   * 槓子（明槓・暗槓）の組数を返す。
   * 嶺上開花前提・三槓子・四槓子の判定に用いる。
   * @returns {number} 槓子組数
   */
  kanCount() {
    return this.#melds.filter((meld) => meld.isKan()).length;
  }

  /**
   * 順子の組数を返す。
   * 平和・混全帯么九・純全帯么九の判定に用いる。
   * @returns {number} 順子組数
   */
  sequenceCount() {
    return this.#melds.filter((meld) => meld.isSequence()).length;
  }

  /**
   * 刻子・槓子の組数を返す。
   * 対々和の判定に用いる。
   * @returns {number} 刻子・槓子組数
   */
  tripletOrKanCount() {
    return this.#melds.filter((meld) => meld.isTripletOrKan()).length;
  }

  /**
   * 暗刻・暗槓の組数を返す。
   * 三暗刻・四暗刻の判定に用いる。
   * @returns {number} 暗刻・暗槓組数
   */
  closedTripletOrKanCount() {
    return this.#melds.filter((meld) => meld.isClosedTripletOrKan()).length;
  }

  /**
   * 全面子の符数合計を返す（RULE-00100-025）。
   * @returns {number} 面子符合計
   */
  totalFu() {
    let total = 0;
    for (const meld of this.#melds) {
      total += meld.fu();
    }
    return total;
  }

  /**
   * 全面子に含まれる全構成牌を連結した TileKindList を返す。
   * @returns {TileKindList} 全構成牌一覧
   */
  allTiles() {
    let combined = new TileKindList();
    for (const meld of this.#melds) {
      combined = combined.concat(meld.tiles());
    }
    return combined;
  }

  /**
   * 門前順子（`shuntsu`）における同一順子ペア数（0〜2）を返す。
   * 1なら一盃口、2なら二盃口の成立根拠に用いる（同一順子4組は2ペアと数える）。
   * @returns {number} 同一順子ペア数
   */
  closedIdenticalSequencePairCount() {
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const meld of this.#melds) {
      if (meld.type() !== 'shuntsu') {
        continue;
      }
      const key = meld.sequenceKey();
      if (key !== null) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    let pairs = 0;
    for (const count of counts.values()) {
      pairs += Math.floor(count / 2);
    }
    return pairs;
  }

  /**
   * 三色同順（萬子・筒子・索子で同一数字開始の順子3組）を含むか判定する。
   * @returns {boolean} 三色同順を満たせば `true`
   */
  hasSanshokuDoujun() {
    const keys = new Set();
    for (const meld of this.#melds) {
      const key = meld.sequenceKey();
      if (key !== null) {
        keys.add(key);
      }
    }
    for (let num = 1; num <= 7; num += 1) {
      if (keys.has(`m${num}`) && keys.has(`p${num}`) && keys.has(`s${num}`)) {
        return true;
      }
    }
    return false;
  }

  /**
   * 一気通貫（同色の123・456・789の順子3組）を含むか判定する。
   * @returns {boolean} 一気通貫を満たせば `true`
   */
  hasIttsu() {
    const keys = new Set();
    for (const meld of this.#melds) {
      const key = meld.sequenceKey();
      if (key !== null) {
        keys.add(key);
      }
    }
    for (const suit of ['m', 'p', 's']) {
      if (keys.has(`${suit}1`) && keys.has(`${suit}4`) && keys.has(`${suit}7`)) {
        return true;
      }
    }
    return false;
  }

  /**
   * 三色同刻（萬子・筒子・索子で同一数字の刻子・槓子3組）を含むか判定する。
   * @returns {boolean} 三色同刻を満たせば `true`
   */
  hasSanshokuDoukou() {
    const keys = new Set();
    for (const meld of this.#melds) {
      if (meld.isTripletOrKan() && meld.firstBaseTile().isNumberTile()) {
        keys.add(meld.firstBaseTile().baseCode());
      }
    }
    for (let num = 1; num <= 9; num += 1) {
      if (keys.has(`${num}m`) && keys.has(`${num}p`) && keys.has(`${num}s`)) {
        return true;
      }
    }
    return false;
  }

  /**
   * 指定通常牌の刻子または槓子が含まれているか判定する。
   * 役牌（場風・自風・白・發・中）の判定に用いる。
   * @param {TileKind|string} baseTile 判定対象の牌
   * @returns {boolean} 該当する刻子・槓子があれば `true`
   */
  hasTripletOrKanOf(baseTile) {
    const target = TileKind.of(baseTile);
    return this.#melds.some((meld) => meld.isTripletOrKan() && meld.firstBaseTile().sameBaseAs(target));
  }

  /**
   * 三元牌（白・發・中）の刻子・槓子組数（0〜3）を返す。
   * 小三元・大三元の判定に用いる。
   * @returns {number} 三元牌の刻子・槓子組数
   */
  dragonTripletOrKanCount() {
    return this.#melds.filter((meld) => meld.isTripletOrKan() && meld.firstBaseTile().isDragon()).length;
  }

  /**
   * 風牌（東・南・西・北）の刻子・槓子組数（0〜4）を返す。
   * 小四喜・大四喜の判定に用いる。
   * @returns {number} 風牌の刻子・槓子組数
   */
  windTripletOrKanCount() {
    return this.#melds.filter((meld) => meld.isTripletOrKan() && meld.firstBaseTile().isWind()).length;
  }

  /**
   * 全面子が么九牌を1枚以上含んでいるか判定する（混全帯么九）。
   * @returns {boolean} 全面子が么九牌を含めば `true`
   */
  allContainTerminalOrHonor() {
    return this.#melds.length > 0 && this.#melds.every((meld) => meld.containsTerminalOrHonor());
  }

  /**
   * 全面子が老頭牌を1枚以上含んでいるか判定する（純全帯么九）。
   * @returns {boolean} 全面子が老頭牌を含めば `true`
   */
  allContainTerminal() {
    return this.#melds.length > 0 && this.#melds.every((meld) => meld.containsTerminal());
  }
}
