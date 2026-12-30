/**
 * 和了点計算で判定する全43役（通常役30種・固有役満12種・数え役満1種）の正本区分クラスである。
 * 門前・副露時の飜数（喰い下がり・門前限定）および固有役満倍率の定義を一箇所に集約する（RULE-00100-024）。
 */
export class YakuKind {
  /** @type {boolean} */
  static #allowConstruct = false;
  /** @type {Map<string, YakuKind>} */
  static #BY_ID;

  /** @type {string} */
  #id;
  /** @type {string} */
  #name;
  /** @type {number} */
  #closedHan;
  /** @type {number|null} */
  #openHan;
  /** @type {number} */
  #yakumanMultiplier;

  /**
   * 定義済みの役区分インスタンスを初期化する。
   * 外部からの任意生成を禁止し、静的初期化ブロックでのみ43種を生成する。
   * @param {{ id: string, name: string, closedHan: number, openHan: number|null, yakumanMultiplier: number }} params 役定義
   */
  constructor(params) {
    if (!YakuKind.#allowConstruct) {
      throw new Error('YakuKind は YakuKind.of から取得する必要がある');
    }
    this.#id = params.id;
    this.#name = params.name;
    this.#closedHan = params.closedHan;
    this.#openHan = params.openHan;
    this.#yakumanMultiplier = params.yakumanMultiplier;
    Object.freeze(this);
  }

  static {
    YakuKind.#allowConstruct = true;
    /** @type {Array<{ id: string, name: string, closedHan: number, openHan: number|null, yakumanMultiplier: number }>} */
    const defs = [
      // 固有役満 12種
      { id: 'tenhou', name: '天和', closedHan: 0, openHan: null, yakumanMultiplier: 1 },
      { id: 'chiihou', name: '地和', closedHan: 0, openHan: null, yakumanMultiplier: 1 },
      { id: 'kokushi', name: '国士無双', closedHan: 0, openHan: null, yakumanMultiplier: 1 },
      { id: 'suuankou', name: '四暗刻', closedHan: 0, openHan: null, yakumanMultiplier: 1 },
      { id: 'daisangen', name: '大三元', closedHan: 0, openHan: 0, yakumanMultiplier: 1 },
      { id: 'tsuuiisou', name: '字一色', closedHan: 0, openHan: 0, yakumanMultiplier: 1 },
      { id: 'shousuushii', name: '小四喜', closedHan: 0, openHan: 0, yakumanMultiplier: 1 },
      { id: 'daisuushii', name: '大四喜', closedHan: 0, openHan: 0, yakumanMultiplier: 1 },
      { id: 'ryuuiisou', name: '緑一色', closedHan: 0, openHan: 0, yakumanMultiplier: 1 },
      { id: 'chinroutou', name: '清老頭', closedHan: 0, openHan: 0, yakumanMultiplier: 1 },
      { id: 'suukantsu', name: '四槓子', closedHan: 0, openHan: 0, yakumanMultiplier: 1 },
      { id: 'chuurenpoutou', name: '九蓮宝燈', closedHan: 0, openHan: null, yakumanMultiplier: 1 },
      // 数え役満 1種（固有役満倍率は0、13飜以上到達時の区分表現用）
      { id: 'kazoeYakuman', name: '数え役満', closedHan: 13, openHan: 13, yakumanMultiplier: 0 },
      // 通常役 1飜 15種
      { id: 'riichi', name: '立直', closedHan: 1, openHan: null, yakumanMultiplier: 0 },
      { id: 'ippatsu', name: '一発', closedHan: 1, openHan: null, yakumanMultiplier: 0 },
      { id: 'menzenTsumo', name: '門前清自摸和', closedHan: 1, openHan: null, yakumanMultiplier: 0 },
      { id: 'pinfu', name: '平和', closedHan: 1, openHan: null, yakumanMultiplier: 0 },
      { id: 'ipeikou', name: '一盃口', closedHan: 1, openHan: null, yakumanMultiplier: 0 },
      { id: 'tanyao', name: '断么九', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      { id: 'yakuhaiRoundWind', name: '役牌：場風', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      { id: 'yakuhaiSeatWind', name: '役牌：自風', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      { id: 'yakuhaiHaku', name: '役牌：白', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      { id: 'yakuhaiHatsu', name: '役牌：發', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      { id: 'yakuhaiChun', name: '役牌：中', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      { id: 'rinshan', name: '嶺上開花', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      { id: 'chankan', name: '槍槓', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      { id: 'haitei', name: '海底摸月', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      { id: 'houtei', name: '河底撈魚', closedHan: 1, openHan: 1, yakumanMultiplier: 0 },
      // 通常役 2飜 11種
      { id: 'doubleRiichi', name: 'ダブル立直', closedHan: 2, openHan: null, yakumanMultiplier: 0 },
      { id: 'chiitoitsu', name: '七対子', closedHan: 2, openHan: null, yakumanMultiplier: 0 },
      { id: 'toitoi', name: '対々和', closedHan: 2, openHan: 2, yakumanMultiplier: 0 },
      { id: 'sanankou', name: '三暗刻', closedHan: 2, openHan: 2, yakumanMultiplier: 0 },
      { id: 'sanshokuDoujun', name: '三色同順', closedHan: 2, openHan: 1, yakumanMultiplier: 0 },
      { id: 'ittsu', name: '一気通貫', closedHan: 2, openHan: 1, yakumanMultiplier: 0 },
      { id: 'chanta', name: '混全帯么九', closedHan: 2, openHan: 1, yakumanMultiplier: 0 },
      { id: 'sanshokuDoukou', name: '三色同刻', closedHan: 2, openHan: 2, yakumanMultiplier: 0 },
      { id: 'sankantsu', name: '三槓子', closedHan: 2, openHan: 2, yakumanMultiplier: 0 },
      { id: 'honroutou', name: '混老頭', closedHan: 2, openHan: 2, yakumanMultiplier: 0 },
      { id: 'shousangen', name: '小三元', closedHan: 2, openHan: 2, yakumanMultiplier: 0 },
      // 通常役 3飜 3種
      { id: 'ryanpeikou', name: '二盃口', closedHan: 3, openHan: null, yakumanMultiplier: 0 },
      { id: 'junchan', name: '純全帯么九', closedHan: 3, openHan: 2, yakumanMultiplier: 0 },
      { id: 'honitsu', name: '混一色', closedHan: 3, openHan: 2, yakumanMultiplier: 0 },
      // 通常役 6飜 1種
      { id: 'chinitsu', name: '清一色', closedHan: 6, openHan: 5, yakumanMultiplier: 0 },
    ];
    YakuKind.#BY_ID = new Map(defs.map((def) => [def.id, new YakuKind(def)]));
    YakuKind.#allowConstruct = false;
    Object.freeze(YakuKind);
  }

  /**
   * 全43種の役区分を定義順で走査する反復子を返す。
   * @returns {Iterator<YakuKind>} 役区分反復子
   */
  static [Symbol.iterator]() {
    return YakuKind.#BY_ID.values();
  }

  /**
   * 役ID文字列または既存インスタンスから定義済みの役区分を解決する。
   * 未定義IDは即例外を送出して停止する。
   * @param {YakuKind|string} value 役IDまたはインスタンス
   * @returns {YakuKind} 解決された役区分
   */
  static of(value) {
    if (value instanceof YakuKind) {
      return value;
    }
    if (typeof value === 'string' && YakuKind.#BY_ID.has(value)) {
      return /** @type {YakuKind} */ (YakuKind.#BY_ID.get(value));
    }
    throw new Error(`未定義の役IDである: ${String(value)}`);
  }

  /**
   * 役識別IDを返す。
   * @returns {string} 役ID
   */
  id() {
    return this.#id;
  }

  /**
   * 役の日本語名称を返す。
   * @returns {string} 役名称
   */
  name() {
    return this.#name;
  }

  /**
   * 門前成立時の飜数を返す。
   * @returns {number} 門前飜数
   */
  closedHan() {
    return this.#closedHan;
  }

  /**
   * 副露成立時の飜数（門前限定役は `null`）を返す。
   * @returns {number|null} 副露飜数または `null`
   */
  openHan() {
    return this.#openHan;
  }

  /**
   * 固有役満倍率（固有役満12種は `1`、それ以外は `0`）を返す。
   * @returns {number} 固有役満倍率
   */
  yakumanMultiplier() {
    return this.#yakumanMultiplier;
  }

  /**
   * 固有役満12種であるかを判定する。
   * @returns {boolean} 固有役満であれば `true`
   */
  isNativeYakuman() {
    return this.#yakumanMultiplier > 0;
  }

  /**
   * 門前か副露かに応じた適用飜数を返す。副露不可の門前限定役へ `isMenzen = false` を渡した場合は例外を送出する。
   * @param {boolean} isMenzen 門前状態であれば `true`
   * @returns {number} 適用飜数
   */
  hanFor(isMenzen) {
    if (isMenzen) {
      return this.#closedHan;
    }
    if (this.#openHan === null) {
      throw new Error(`門前限定の役は副露時に適用できない: ${this.#name}`);
    }
    return this.#openHan;
  }
}
