import { HandDecomposition } from './HandDecomposition.js';
import { HandDecompositionList } from './HandDecompositionList.js';
import { HandLocalRule } from './HandLocalRule.js';
import { HandScoreResult } from './HandScoreResult.js';
import { Meld } from './Meld.js';
import { MeldList } from './MeldList.js';
import { TileKind } from './TileKind.js';
import { TileKindList } from './TileKindList.js';
import { WinCondition } from './WinCondition.js';

/**
 * 1回の和了点計算の入力全体（門前手牌・和了牌・副露・ドラ表示牌・裏ドラ表示牌・対局条件・ローカルルール）を表す最上位物クラスである。
 * 枚数整合・同一牌種4枚上限・赤ドラ各1枚上限・状況役制約の検証、和了形全分解、および高点法点数算出を統括する（RULE-00100-019〜026）。
 */
export class WinningHand {
  /** @type {TileKindList} */
  #closedTiles;
  /** @type {TileKind} */
  #winningTile;
  /** @type {MeldList} */
  #melds;
  /** @type {TileKindList} */
  #doraIndicators;
  /** @type {TileKindList} */
  #uraDoraIndicators;
  /** @type {WinCondition} */
  #condition;
  /** @type {HandLocalRule} */
  #localRule;

  /**
   * 和了点計算の入力一式を検証してオブジェクトを生成する。
   * 枚数不足・超過、同一牌種5枚以上、赤ドラ各2枚以上、立直OFF時の裏ドラ表示牌指定、および状況役前提違反は即例外を送出して停止する。
   * @param {{
   *   closedTiles: TileKindList|Array<TileKind|string>,
   *   winningTile: TileKind|string,
   *   melds?: MeldList|Array<Meld|{ type: 'chi'|'pon'|'minkan'|'ankan', tiles: TileKindList|Array<TileKind|string> }>,
   *   doraIndicators?: TileKindList|Array<TileKind|string>,
   *   uraDoraIndicators?: TileKindList|Array<TileKind|string>,
   *   condition?: WinCondition|object,
   *   localRule?: HandLocalRule|object
   * }} params 和了手牌入力パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('和了手牌の入力パラメータはオブジェクトである必要がある');
    }
    const {
      closedTiles,
      winningTile,
      melds = [],
      doraIndicators = [],
      uraDoraIndicators = [],
      condition = new WinCondition(),
      localRule = new HandLocalRule(),
    } = params;

    const resolvedClosed = closedTiles instanceof TileKindList ? closedTiles : new TileKindList(closedTiles);
    const resolvedWinning = TileKind.of(winningTile);
    const resolvedMelds = melds instanceof MeldList ? melds : new MeldList(melds);
    const resolvedDora = doraIndicators instanceof TileKindList ? doraIndicators : new TileKindList(doraIndicators);
    const resolvedUraDora =
      uraDoraIndicators instanceof TileKindList ? uraDoraIndicators : new TileKindList(uraDoraIndicators);
    const resolvedCondition = condition instanceof WinCondition ? condition : new WinCondition(condition);
    const resolvedLocalRule = localRule instanceof HandLocalRule ? localRule : new HandLocalRule(localRule);

    resolvedMelds.assertDeclaredMax4();
    resolvedClosed.assertAllFaceTiles('門前手牌');
    if (resolvedWinning.isBack()) {
      throw new Error('和了牌に裏牌（back）は指定できない');
    }
    resolvedDora.assertAllFaceTiles('ドラ表示牌');
    resolvedUraDora.assertAllFaceTiles('裏ドラ表示牌');

    const expectedClosedCount = 13 - 3 * resolvedMelds.count();
    if (resolvedClosed.count() !== expectedClosedCount) {
      throw new Error(
        `門前手牌の枚数が不正である（副露${resolvedMelds.count()}組時は${expectedClosedCount}枚必須、入力${resolvedClosed.count()}枚）`
      );
    }
    if (resolvedDora.count() > 5) {
      throw new Error(`ドラ表示牌は最大5枚まで指定可能である: ${resolvedDora.count()}枚`);
    }
    if (resolvedUraDora.count() > 5) {
      throw new Error(`裏ドラ表示牌は最大5枚まで指定可能である: ${resolvedUraDora.count()}枚`);
    }
    if (resolvedUraDora.count() > 0 && !resolvedCondition.hasAnyRiichi()) {
      throw new Error('裏ドラ表示牌は立直またはダブル立直がONのときのみ指定できる');
    }

    resolvedCondition.validateAgainstMelds(resolvedMelds);

    const visibleAll = resolvedClosed
      .append(resolvedWinning)
      .concat(resolvedMelds.allTiles())
      .concat(resolvedDora)
      .concat(resolvedUraDora);
    visibleAll.assertWithinFourTileLimit();

    this.#closedTiles = resolvedClosed;
    this.#winningTile = resolvedWinning;
    this.#melds = resolvedMelds;
    this.#doraIndicators = resolvedDora;
    this.#uraDoraIndicators = resolvedUraDora;
    this.#condition = resolvedCondition;
    this.#localRule = resolvedLocalRule;
    Object.freeze(this);
  }

  /**
   * 門前手牌一覧を返す。
   * @returns {TileKindList} 門前手牌一覧
   */
  closedTiles() {
    return this.#closedTiles;
  }

  /**
   * 和了牌を返す。
   * @returns {TileKind} 和了牌
   */
  winningTile() {
    return this.#winningTile;
  }

  /**
   * 宣言副露一覧を返す。
   * @returns {MeldList} 宣言副露一覧
   */
  melds() {
    return this.#melds;
  }

  /**
   * 表ドラ表示牌一覧を返す。
   * @returns {TileKindList} 表ドラ表示牌一覧
   */
  doraIndicators() {
    return this.#doraIndicators;
  }

  /**
   * 裏ドラ表示牌一覧を返す。
   * @returns {TileKindList} 裏ドラ表示牌一覧
   */
  uraDoraIndicators() {
    return this.#uraDoraIndicators;
  }

  /**
   * 対局条件を返す。
   * @returns {WinCondition} 対局条件
   */
  condition() {
    return this.#condition;
  }

  /**
   * ローカルルール設定を返す。
   * @returns {HandLocalRule} ローカルルール設定
   */
  localRule() {
    return this.#localRule;
  }

  /**
   * 門前手牌・和了牌・副露構成牌を合算した手牌全体の牌一覧（赤ドラ保持）を返す。
   * @returns {TileKindList} 手牌全体の牌一覧
   */
  allHandTiles() {
    return this.#closedTiles.append(this.#winningTile).concat(this.#melds.allTiles());
  }

  /**
   * 国士無双・七対子・4面子1雀頭の3系統で可能な全和了形解釈を列挙して HandDecompositionList を返す（RULE-00100-023）。
   * @returns {HandDecompositionList} 和了形候補一覧
   */
  decompose() {
    const allHandTiles = this.allHandTiles();
    const closedWithWin = this.#closedTiles.append(this.#winningTile);
    /** @type {HandDecomposition[]} */
    const results = [];

    if (this.#melds.isEmpty()) {
      if (closedWithWin.isKokushiShape()) {
        results.push(
          new HandDecomposition({
            formType: 'kokushi',
            allTiles: allHandTiles,
            pairTile: null,
            closedMelds: new MeldList(),
            openMelds: this.#melds,
            winningTile: this.#winningTile,
            waitType: null,
          })
        );
      }
      if (closedWithWin.isChiitoitsuShape()) {
        results.push(
          new HandDecomposition({
            formType: 'chiitoitsu',
            allTiles: allHandTiles,
            pairTile: null,
            closedMelds: new MeldList(),
            openMelds: this.#melds,
            winningTile: this.#winningTile,
            waitType: 'tanki',
          })
        );
      }
    }

    // 通常形（4面子1雀頭）の全分解列挙
    /** @type {TileKind[]} */
    const baseTiles = [...TileKind.baseTiles()];
    const counts = baseTiles.map((tile) => closedWithWin.countOfBase(tile));
    const neededClosedMelds = 4 - this.#melds.count();
    const winBaseCode = this.#winningTile.baseCode();

    for (let pairIdx = 0; pairIdx < baseTiles.length; pairIdx += 1) {
      if (counts[pairIdx] < 2) {
        continue;
      }
      counts[pairIdx] -= 2;
      /** @type {Array<Array<{ kind: 'shuntsu'|'koutsu', tiles: [TileKind, TileKind, TileKind] }>>} */
      const groupSets = [];
      this.#extractClosedGroups(baseTiles, counts, 0, neededClosedMelds, [], groupSets);
      counts[pairIdx] += 2;

      const pairTile = baseTiles[pairIdx];
      for (const groups of groupSets) {
        // 1. 単騎待ち候補（和了牌が雀頭と一致）
        if (pairTile.baseCode() === winBaseCode) {
          const closedMelds = new MeldList(
            groups.map(
              (group) =>
                new Meld({
                  type: group.kind === 'shuntsu' ? 'shuntsu' : 'anko',
                  tiles: group.tiles,
                })
            )
          );
          results.push(
            new HandDecomposition({
              formType: 'standard',
              allTiles: allHandTiles,
              pairTile,
              closedMelds,
              openMelds: this.#melds,
              winningTile: this.#winningTile,
              waitType: 'tanki',
            })
          );
        }

        // 2. 各門前面子への和了牌割り当て候補（同一面子形状の重複割り当ては1回のみ生成）
        const seenGroupKeys = new Set();
        for (let gIdx = 0; gIdx < groups.length; gIdx += 1) {
          const targetGroup = groups[gIdx];
          const groupKey = `${targetGroup.kind}:${targetGroup.tiles[0].baseCode()}`;
          if (seenGroupKeys.has(groupKey)) {
            continue;
          }
          const containsWin = targetGroup.tiles.some((tile) => tile.baseCode() === winBaseCode);
          if (!containsWin) {
            continue;
          }
          seenGroupKeys.add(groupKey);

          /** @type {'ryanmen'|'shanpon'|'kanchan'|'penchan'} */
          let waitType;
          if (targetGroup.kind === 'koutsu') {
            waitType = 'shanpon';
          } else {
            const n0 = /** @type {number} */ (targetGroup.tiles[0].number());
            const winNum = /** @type {number} */ (this.#winningTile.number());
            if (winNum === n0 + 1) {
              waitType = 'kanchan';
            } else if ((n0 === 1 && winNum === 3) || (n0 === 7 && winNum === 7)) {
              waitType = 'penchan';
            } else {
              waitType = 'ryanmen';
            }
          }

          const closedMelds = new MeldList(
            groups.map((group, idx) => {
              if (group.kind === 'shuntsu') {
                return new Meld({ type: 'shuntsu', tiles: group.tiles });
              }
              const isRonCompleted = idx === gIdx && this.#condition.isRon();
              return new Meld({
                type: isRonCompleted ? 'ron_minko' : 'anko',
                tiles: group.tiles,
              });
            })
          );

          results.push(
            new HandDecomposition({
              formType: 'standard',
              allTiles: allHandTiles,
              pairTile,
              closedMelds,
              openMelds: this.#melds,
              winningTile: this.#winningTile,
              waitType,
            })
          );
        }
      }
    }

    return new HandDecompositionList(results);
  }

  /**
   * 残余牌カウント配列から指定組数の門前面子（刻子・順子）を再帰バックトラッキングで全列挙する。
   * 再帰本体のみ非公開メソッドとする（oop-fundamentals Step 9 例外④）。
   * @param {TileKind[]} baseTiles 通常牌34種配列
   * @param {number[]} counts 残余枚数配列
   * @param {number} startIndex 探索開始インデックス
   * @param {number} remainingGroups 残り必要面子組数
   * @param {Array<{ kind: 'shuntsu'|'koutsu', tiles: [TileKind, TileKind, TileKind] }>} current 構築中面子列
   * @param {Array<Array<{ kind: 'shuntsu'|'koutsu', tiles: [TileKind, TileKind, TileKind] }>>} out 出力先配列
   */
  #extractClosedGroups(baseTiles, counts, startIndex, remainingGroups, current, out) {
    if (remainingGroups === 0) {
      out.push([...current]);
      return;
    }
    let idx = startIndex;
    while (idx < counts.length && counts[idx] === 0) {
      idx += 1;
    }
    if (idx >= counts.length) {
      return;
    }
    const tile = baseTiles[idx];

    // 刻子候補
    if (counts[idx] >= 3) {
      counts[idx] -= 3;
      current.push({ kind: 'koutsu', tiles: [tile, tile, tile] });
      this.#extractClosedGroups(baseTiles, counts, idx, remainingGroups - 1, current, out);
      current.pop();
      counts[idx] += 3;
    }

    // 順子候補（数牌の1〜7開始のみ）
    if (tile.isNumberTile() && (tile.number() ?? 0) <= 7) {
      const idx1 = idx + 1;
      const idx2 = idx + 2;
      if (counts[idx1] >= 1 && counts[idx2] >= 1) {
        counts[idx] -= 1;
        counts[idx1] -= 1;
        counts[idx2] -= 1;
        current.push({ kind: 'shuntsu', tiles: [tile, baseTiles[idx1], baseTiles[idx2]] });
        this.#extractClosedGroups(baseTiles, counts, idx, remainingGroups - 1, current, out);
        current.pop();
        counts[idx] += 1;
        counts[idx1] += 1;
        counts[idx2] += 1;
      }
    }
  }

  /**
   * 入力手牌の全和了形解釈を評価し、高点法による最適な HandScoreResult を算出して返す（RULE-00100-023〜026）。
   * @returns {HandScoreResult} 最終和了点算出結果
   */
  calculateScore() {
    return this.decompose().selectBestScore(
      this.#condition,
      this.#doraIndicators,
      this.#uraDoraIndicators,
      this.#localRule
    );
  }
}
