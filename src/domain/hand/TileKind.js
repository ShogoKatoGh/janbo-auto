/**
 * リーチ麻雀の牌38種（通常牌34種・赤ドラ3種・裏牌1種）を表す不変区分クラスである。
 * 将来のONNX画像認識と共通の38種牌コード体系の解決、通常牌種同一性判定、么九・中張・風・三元・緑一色判定、およびドラ次位牌解決を担う。
 */
export class TileKind {
  /** @type {boolean} */
  static #allowConstruct = false;
  /** @type {Map<string, TileKind>} */
  static #BY_CODE;
  /** @type {ReadonlyArray<TileKind>} */
  static #BASE_TILES;
  /** @type {ReadonlyArray<TileKind>} */
  static #TERMINAL_OR_HONOR_BASE_TILES;

  /** @type {string} */
  #code;
  /** @type {string} */
  #baseCode;
  /** @type {'m'|'p'|'s'|'z'|'back'} */
  #suit;
  /** @type {number|null} */
  #number;
  /** @type {boolean} */
  #isRedDora;
  /** @type {boolean} */
  #isBack;
  /** @type {number} */
  #orderIndex;

  /**
   * 定義済みの牌区分インスタンスを初期化する。
   * 外部からの任意生成を禁止し、静的初期化ブロックでのみ38種を生成する。
   * @param {{ code: string, baseCode: string, suit: 'm'|'p'|'s'|'z'|'back', number: number|null, isRedDora: boolean, isBack: boolean, orderIndex: number }} params 牌定義パラメータ
   */
  constructor(params) {
    if (!TileKind.#allowConstruct) {
      throw new Error('TileKind は TileKind.of から取得する必要がある');
    }
    this.#code = params.code;
    this.#baseCode = params.baseCode;
    this.#suit = params.suit;
    this.#number = params.number;
    this.#isRedDora = params.isRedDora;
    this.#isBack = params.isBack;
    this.#orderIndex = params.orderIndex;
    Object.freeze(this);
  }

  static {
    TileKind.#allowConstruct = true;
    /** @type {Array<[string, TileKind]>} */
    const entries = [];
    let order = 0;
    for (const suit of /** @type {const} */ (['m', 'p', 's'])) {
      for (let num = 1; num <= 9; num += 1) {
        const code = `${num}${suit}`;
        entries.push([
          code,
          new TileKind({
            code,
            baseCode: code,
            suit,
            number: num,
            isRedDora: false,
            isBack: false,
            orderIndex: order++,
          }),
        ]);
      }
      const redCode = `0${suit}`;
      entries.push([
        redCode,
        new TileKind({
          code: redCode,
          baseCode: `5${suit}`,
          suit,
          number: 5,
          isRedDora: true,
          isBack: false,
          orderIndex: order++,
        }),
      ]);
    }
    for (let num = 1; num <= 7; num += 1) {
      const code = `${num}z`;
      entries.push([
        code,
        new TileKind({
          code,
          baseCode: code,
          suit: 'z',
          number: num,
          isRedDora: false,
          isBack: false,
          orderIndex: order++,
        }),
      ]);
    }
    entries.push([
      'back',
      new TileKind({
        code: 'back',
        baseCode: 'back',
        suit: 'back',
        number: null,
        isRedDora: false,
        isBack: true,
        orderIndex: order++,
      }),
    ]);

    TileKind.#BY_CODE = new Map(entries);
    TileKind.#BASE_TILES = Object.freeze(
      entries
        .map(([, tile]) => tile)
        .filter((tile) => !tile.isBack() && !tile.isRedDora())
    );
    TileKind.#TERMINAL_OR_HONOR_BASE_TILES = Object.freeze(
      TileKind.#BASE_TILES.filter((tile) => tile.isTerminalOrHonor())
    );
    TileKind.#allowConstruct = false;
    Object.freeze(TileKind);
  }

  /**
   * 全38種の牌区分を定義順（ONNX38クラス順と一致）で走査する反復子を返す。
   * パレット列挙や全種検証に用いる。
   * @returns {Iterator<TileKind>} 牌区分反復子
   */
  static [Symbol.iterator]() {
    return TileKind.#BY_CODE.values();
  }

  /**
   * 赤ドラ・裏牌を除く通常牌34種を定義順で走査する反復子を返す。
   * 面子分解や国士無双・全牌種探索に用いる。
   * @returns {Iterator<TileKind>} 通常牌34種反復子
   */
  static baseTiles() {
    return TileKind.#BASE_TILES[Symbol.iterator]();
  }

  /**
   * 么九牌13種（老頭牌6種＋字牌7種）を走査する反復子を返す。
   * 国士無双の成立判定に用いる。
   * @returns {Iterator<TileKind>} 么九牌13種反復子
   */
  static terminalOrHonorBaseTiles() {
    return TileKind.#TERMINAL_OR_HONOR_BASE_TILES[Symbol.iterator]();
  }

  /**
   * 牌コード文字列または既存インスタンスから定義済みの牌区分を解決する。
   * 未定義のコードや不正型が渡された場合は補完せず例外を送出する。
   * @param {TileKind|string} value 牌コード（例: `1m`, `0p`, `7z`, `back`）またはインスタンス
   * @returns {TileKind} 解決された牌区分
   */
  static of(value) {
    if (value instanceof TileKind) {
      return value;
    }
    if (typeof value === 'string' && TileKind.#BY_CODE.has(value)) {
      return /** @type {TileKind} */ (TileKind.#BY_CODE.get(value));
    }
    throw new Error(`未定義の麻雀牌コードである: ${String(value)}`);
  }

  /**
   * 牌識別コード（`1m`〜`9m`, `0m`, `1p`〜`9p`, `0p`, `1s`〜`9s`, `0s`, `1z`〜`7z`, `back`）を返す。
   * @returns {string} 牌識別コード
   */
  code() {
    return this.#code;
  }

  /**
   * 赤ドラを通常の5へ正規化した通常牌コード（例: `0m` → `5m`）を返す。
   * 同一牌種の枚数集計や面子構成判定に用いる。
   * @returns {string} 通常牌コード
   */
  baseCode() {
    return this.#baseCode;
  }

  /**
   * 赤ドラを通常5へ正規化した通常牌区分インスタンスを返す。
   * 面子・雀頭の代表牌種参照に用いる。
   * @returns {TileKind} 通常牌区分
   */
  baseTile() {
    return TileKind.of(this.#baseCode);
  }

  /**
   * 牌の色区分（`'m'`/`'p'`/`'s'`/`'z'`/`'back'`）を返す。
   * @returns {'m'|'p'|'s'|'z'|'back'} 色区分
   */
  suit() {
    return this.#suit;
  }

  /**
   * 数牌の数字（`1`〜`9`、赤ドラは `5`）または字牌番号（`1`〜`7`）、裏牌時は `null` を返す。
   * @returns {number|null} 牌番号
   */
  number() {
    return this.#number;
  }

  /**
   * 定義順インデックス（`0`〜`37`）を返す。
   * 決定的なソート順の保証に用いる。
   * @returns {number} 定義順インデックス
   */
  orderIndex() {
    return this.#orderIndex;
  }

  /**
   * 赤ドラ（`0m`・`0p`・`0s`）であるかを判定する。
   * @returns {boolean} 赤ドラであれば `true`
   */
  isRedDora() {
    return this.#isRedDora;
  }

  /**
   * 裏牌（`back`）であるかを判定する。
   * @returns {boolean} 裏牌であれば `true`
   */
  isBack() {
    return this.#isBack;
  }

  /**
   * 数牌（萬子・筒子・索子）であるかを判定する。
   * @returns {boolean} 数牌であれば `true`
   */
  isNumberTile() {
    return this.#suit === 'm' || this.#suit === 'p' || this.#suit === 's';
  }

  /**
   * 字牌（風牌・三元牌）であるかを判定する。
   * @returns {boolean} 字牌であれば `true`
   */
  isHonor() {
    return this.#suit === 'z';
  }

  /**
   * 風牌（`1z`〜`4z`）であるかを判定する。
   * 場風・自風・四喜和の判定に用いる。
   * @returns {boolean} 風牌であれば `true`
   */
  isWind() {
    return this.#suit === 'z' && this.#number !== null && this.#number >= 1 && this.#number <= 4;
  }

  /**
   * 三元牌（`5z`・`6z`・`7z`）であるかを判定する。
   * 役牌・小三元・大三元・雀頭符の判定に用いる。
   * @returns {boolean} 三元牌であれば `true`
   */
  isDragon() {
    return this.#suit === 'z' && this.#number !== null && this.#number >= 5 && this.#number <= 7;
  }

  /**
   * 老頭牌（数牌の1または9）であるかを判定する。
   * 清老頭・純全帯么九の判定に用いる。
   * @returns {boolean} 老頭牌であれば `true`
   */
  isTerminal() {
    return this.isNumberTile() && (this.#number === 1 || this.#number === 9);
  }

  /**
   * 么九牌（老頭牌または字牌）であるかを判定する。
   * 国士無双・混老頭・混全帯么九・刻子符の判定に用いる。
   * @returns {boolean} 么九牌であれば `true`
   */
  isTerminalOrHonor() {
    return this.isTerminal() || this.isHonor();
  }

  /**
   * 中張牌（数牌の2〜8）であるかを判定する。
   * 断么九および中張牌刻子符の判定に用いる。
   * @returns {boolean} 中張牌であれば `true`
   */
  isSimple() {
    return this.isNumberTile() && this.#number !== null && this.#number >= 2 && this.#number <= 8;
  }

  /**
   * 緑一色の対象牌（`2s`・`3s`・`4s`・`6s`・`8s`・`6z`）であるかを判定する。
   * @returns {boolean} 緑一色対象牌であれば `true`
   */
  isGreen() {
    return (
      this.#baseCode === '2s' ||
      this.#baseCode === '3s' ||
      this.#baseCode === '4s' ||
      this.#baseCode === '6s' ||
      this.#baseCode === '8s' ||
      this.#baseCode === '6z'
    );
  }

  /**
   * 赤ドラと通常5を同一視した通常牌種が別インスタンスと一致するか判定する。
   * @param {TileKind} other 比較対象の牌区分
   * @returns {boolean} 通常牌種が一致すれば `true`
   */
  sameBaseAs(other) {
    if (!(other instanceof TileKind)) {
      return false;
    }
    return this.#baseCode === other.baseCode();
  }

  /**
   * 当該牌をドラ表示牌としたときの次位ドラ通常牌を返す（RULE-00100-024）。
   * 数牌は `1→…→9→1`（赤5は5扱いで6）、風牌は `1z→2z→3z→4z→1z`、三元牌は `5z→6z→7z→5z` とする。
   * @returns {TileKind} 次位ドラの通常牌区分
   */
  nextDoraBaseTile() {
    if (this.#isBack || this.#number === null) {
      throw new Error('裏牌はドラ表示牌として指定できない');
    }
    if (this.isNumberTile()) {
      const nextNum = this.#number === 9 ? 1 : this.#number + 1;
      return TileKind.of(`${nextNum}${this.#suit}`);
    }
    if (this.isWind()) {
      const nextWind = this.#number === 4 ? 1 : this.#number + 1;
      return TileKind.of(`${nextWind}z`);
    }
    const nextDragon = this.#number === 7 ? 5 : this.#number + 1;
    return TileKind.of(`${nextDragon}z`);
  }
}
