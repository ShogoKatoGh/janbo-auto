import { TileKind } from './TileKind.js';

/**
 * 複数枚の麻雀牌（門前手牌・ドラ表示牌・裏ドラ表示牌・面子構成牌・全構成牌）を保持する不変一覧クラスである。
 * 牌種別枚数集計、赤ドラ枚数算出、4枚上限検証、および色・么九・緑一色の全牌判定を一覧内部へ集約する。
 */
export class TileKindList {
  /** @type {ReadonlyArray<TileKind>} */
  #tiles;

  /**
   * 牌コードまたは TileKind 配列から不変の牌一覧を生成する。
   * 配列以外の入力や未定義牌コードは即例外を送出して停止する。
   * @param {Array<TileKind|string>} [tiles] 牌一覧
   */
  constructor(tiles = []) {
    if (!Array.isArray(tiles)) {
      throw new Error('牌一覧の初期データは配列である必要がある');
    }
    this.#tiles = Object.freeze(tiles.map((item) => TileKind.of(item)));
    Object.freeze(this);
  }

  /**
   * 保持している牌を順方向で走査する反復子を返す。
   * @returns {Iterator<TileKind>} 牌反復子
   */
  [Symbol.iterator]() {
    return this.#tiles[Symbol.iterator]();
  }

  /**
   * 保持している牌の総枚数を返す。
   * @returns {number} 総枚数
   */
  count() {
    return this.#tiles.length;
  }

  /**
   * 牌が0枚であるかを判定する。
   * @returns {boolean} 0枚であれば `true`
   */
  isEmpty() {
    return this.#tiles.length === 0;
  }

  /**
   * 指定インデックスの牌を返す。範囲外は例外を送出する。
   * @param {number} index 0始まりインデックス
   * @returns {TileKind} 該当牌
   */
  at(index) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.#tiles.length) {
      throw new Error(`牌一覧のインデックスが範囲外である: ${String(index)}`);
    }
    return this.#tiles[index];
  }

  /**
   * 裏牌が含まれていないことを検証する。
   * 手牌・和了牌・副露・ドラ表示牌の表面牌必須制約（RULE-00100-020）の検証に用いる。
   * @param {string} contextLabel エラー通知用の対象名称
   */
  assertAllFaceTiles(contextLabel = '牌一覧') {
    for (const tile of this.#tiles) {
      if (tile.isBack()) {
        throw new Error(`${contextLabel}に裏牌（back）は指定できない`);
      }
    }
  }

  /**
   * 別の牌一覧を末尾へ結合した新しい牌一覧を返す。
   * @param {TileKindList} other 結合する牌一覧
   * @returns {TileKindList} 結合後の牌一覧
   */
  concat(other) {
    if (!(other instanceof TileKindList)) {
      throw new Error('結合対象は TileKindList である必要がある');
    }
    return new TileKindList([...this.#tiles, ...other]);
  }

  /**
   * 末尾へ1牌を追加した新しい牌一覧を返す。
   * @param {TileKind|string} tile 追加する牌
   * @returns {TileKindList} 追加後の牌一覧
   */
  append(tile) {
    return new TileKindList([...this.#tiles, TileKind.of(tile)]);
  }

  /**
   * 通常牌の自然な並び順（赤ドラ0を通常5の位置へ配置し、萬子・筒子・索子・字牌の昇順）に整列した新しい牌一覧を返す。
   * 順子構成の連続性検証および手牌の理牌表示に用いる。
   * @returns {TileKindList} 整列済み牌一覧
   */
  sortedByNaturalOrder() {
    const copy = [...this.#tiles].sort((a, b) => {
      const baseDiff = a.baseTile().orderIndex() - b.baseTile().orderIndex();
      if (baseDiff !== 0) {
        return baseDiff;
      }
      return a.orderIndex() - b.orderIndex();
    });
    return new TileKindList(copy);
  }

  /**
   * 一覧内の全牌が同一の通常牌種（赤5と通常5を同一視）で構成されているかを判定する。
   * 刻子・槓子の同一牌種検証に用いる。
   * @returns {boolean} 1枚以上かつ全牌が同一通常牌種であれば `true`
   */
  allSameBase() {
    if (this.#tiles.length === 0) {
      return false;
    }
    const first = this.#tiles[0];
    return this.#tiles.every((tile) => tile.sameBaseAs(first));
  }

  /**
   * 指定牌と同一通常牌種（赤5と通常5を合算）の枚数を返す。
   * @param {TileKind|string} tile 照合対象の牌
   * @returns {number} 該当通常牌種の枚数
   */
  countOfBase(tile) {
    const target = TileKind.of(tile);
    let total = 0;
    for (const item of this.#tiles) {
      if (item.sameBaseAs(target)) {
        total += 1;
      }
    }
    return total;
  }

  /**
   * 一覧に含まれる赤ドラ（`0m`・`0p`・`0s`）の総枚数を返す。
   * @returns {number} 赤ドラ総枚数
   */
  redDoraCount() {
    let total = 0;
    for (const item of this.#tiles) {
      if (item.isRedDora()) {
        total += 1;
      }
    }
    return total;
  }

  /**
   * 同一通常牌種4枚上限および赤ドラ各1枚上限を検証する（RULE-00100-020）。
   * 門前手牌・和了牌・副露・ドラ表示牌・裏ドラ表示牌を合算した一覧に対して呼び出す。
   */
  assertWithinFourTileLimit() {
    /** @type {Map<string, number>} */
    const baseCounts = new Map();
    /** @type {Map<string, number>} */
    const redCounts = new Map();
    for (const tile of this.#tiles) {
      if (tile.isBack()) {
        throw new Error('枚数検証対象に裏牌（back）は含められない');
      }
      const nextBase = (baseCounts.get(tile.baseCode()) ?? 0) + 1;
      if (nextBase > 4) {
        throw new Error(`同一牌種 ${tile.baseCode()} が5枚以上指定されている`);
      }
      baseCounts.set(tile.baseCode(), nextBase);
      if (tile.isRedDora()) {
        const nextRed = (redCounts.get(tile.code()) ?? 0) + 1;
        if (nextRed > 1) {
          throw new Error(`赤ドラ ${tile.code()} は最大1枚まで指定可能である`);
        }
        redCounts.set(tile.code(), nextRed);
      }
    }
  }

  /**
   * 全牌が中張牌（数牌2〜8）のみで構成されているか判定する（断么九）。
   * @returns {boolean} 全牌が中張牌であれば `true`
   */
  allSimple() {
    return this.#tiles.length > 0 && this.#tiles.every((tile) => tile.isSimple());
  }

  /**
   * 全牌が老頭牌（数牌1・9）のみで構成されているか判定する（清老頭）。
   * @returns {boolean} 全牌が老頭牌であれば `true`
   */
  allTerminal() {
    return this.#tiles.length > 0 && this.#tiles.every((tile) => tile.isTerminal());
  }

  /**
   * 全牌が字牌のみで構成されているか判定する（字一色）。
   * @returns {boolean} 全牌が字牌であれば `true`
   */
  allHonor() {
    return this.#tiles.length > 0 && this.#tiles.every((tile) => tile.isHonor());
  }

  /**
   * 全牌が么九牌のみで構成されているか判定する（混老頭・清老頭・字一色・国士無双）。
   * @returns {boolean} 全牌が么九牌であれば `true`
   */
  allTerminalOrHonor() {
    return this.#tiles.length > 0 && this.#tiles.every((tile) => tile.isTerminalOrHonor());
  }

  /**
   * 全牌が緑一色対象牌（`2s`・`3s`・`4s`・`6s`・`8s`・`6z`）のみで構成されているか判定する。
   * @returns {boolean} 全牌が緑一色対象牌であれば `true`
   */
  allGreen() {
    return this.#tiles.length > 0 && this.#tiles.every((tile) => tile.isGreen());
  }

  /**
   * 含まれる数牌の色数（0〜3）を返す。
   * 混一色・清一色・九蓮宝燈の判定に用いる。
   * @returns {number} 数牌の色数
   */
  numberSuitCount() {
    const suits = new Set();
    for (const tile of this.#tiles) {
      if (tile.isNumberTile()) {
        suits.add(tile.suit());
      }
    }
    return suits.size;
  }

  /**
   * 字牌が1枚以上含まれているか判定する。
   * @returns {boolean} 字牌が含まれていれば `true`
   */
  hasHonor() {
    return this.#tiles.some((tile) => tile.isHonor());
  }

  /**
   * 老頭牌が1枚以上含まれているか判定する。
   * @returns {boolean} 老頭牌が含まれていれば `true`
   */
  hasTerminal() {
    return this.#tiles.some((tile) => tile.isTerminal());
  }

  /**
   * 么九牌（老頭牌または字牌）が1枚以上含まれているか判定する。
   * 混全帯么九の面子検証に用いる。
   * @returns {boolean} 么九牌が含まれていれば `true`
   */
  hasTerminalOrHonor() {
    return this.#tiles.some((tile) => tile.isTerminalOrHonor());
  }

  /**
   * 指定されたドラ表示牌一覧に対応するドラ一致枚数の合計を算出する（RULE-00100-024）。
   * 同一ドラ表示牌が複数枚ある場合は表示牌ごとに重複加算する。
   * @param {TileKindList} indicators ドラ表示牌一覧
   * @returns {number} ドラ一致飜数合計
   */
  countDoraHits(indicators) {
    if (!(indicators instanceof TileKindList)) {
      throw new Error('ドラ表示牌は TileKindList である必要がある');
    }
    let total = 0;
    for (const indicator of indicators) {
      const doraBase = indicator.nextDoraBaseTile();
      total += this.countOfBase(doraBase);
    }
    return total;
  }

  /**
   * 七対子（異なる7種の通常牌がちょうど2枚ずつ、4枚使い不可）を満たすか判定する（RULE-00100-023）。
   * @returns {boolean} 七対子形を満たせば `true`
   */
  isChiitoitsuShape() {
    if (this.#tiles.length !== 14) {
      return false;
    }
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const tile of this.#tiles) {
      counts.set(tile.baseCode(), (counts.get(tile.baseCode()) ?? 0) + 1);
    }
    if (counts.size !== 7) {
      return false;
    }
    for (const count of counts.values()) {
      if (count !== 2) {
        return false;
      }
    }
    return true;
  }

  /**
   * 国士無双（么九牌13種すべて1枚以上かつ合計14枚）を満たすか判定する（RULE-00100-023）。
   * @returns {boolean} 国士無双形を満たせば `true`
   */
  isKokushiShape() {
    if (this.#tiles.length !== 14 || !this.allTerminalOrHonor()) {
      return false;
    }
    for (const required of TileKind.terminalOrHonorBaseTiles()) {
      if (this.countOfBase(required) < 1) {
        return false;
      }
    }
    return true;
  }

  /**
   * 九蓮宝燈の牌構成（同色数牌14枚で1・9が各3枚以上、2〜8が各1枚以上）を満たすか判定する（RULE-00100-024）。
   * 副露0組（暗槓不可）の前提判定は呼び出し元の解釈クラスで併せて行う。
   * @returns {boolean} 九蓮宝燈の牌構成を満たせば `true`
   */
  isChuurenpoutouShape() {
    if (this.#tiles.length !== 14 || this.hasHonor() || this.numberSuitCount() !== 1) {
      return false;
    }
    const suit = this.#tiles[0].suit();
    for (let num = 1; num <= 9; num += 1) {
      const required = num === 1 || num === 9 ? 3 : 1;
      if (this.countOfBase(`${num}${suit}`) < required) {
        return false;
      }
    }
    return true;
  }
}
