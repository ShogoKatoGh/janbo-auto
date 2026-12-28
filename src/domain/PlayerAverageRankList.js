import { EffectiveRank } from './EffectiveRank.js';
import { GameSessionList } from './GameSessionList.js';
import { PlayerAverageRank } from './PlayerAverageRank.js';
import { PlayerList } from './PlayerList.js';
import { ScoringRuleList } from './ScoringRuleList.js';

/**
 * 全対局通算のプレイヤー別平均着順結果のコレクションを封入する一覧クラスである。
 * 5ストア間の参照整合性検証、1戦以上プレイヤーの抽出、0.01単位平均着順昇順・参加数降順・台帳登録順での整列、および10人単位の段階取得を担う。
 */
export class PlayerAverageRankList {
  /** @type {PlayerAverageRank[]} */
  #items;

  /**
   * 台帳・対局ストア一式からの集計または既存の集計項目反復子から通算平均着順一覧を生成する。
   * ストア一式が渡された場合は参照整合性と全半荘の実効着順を検証して1戦以上のプレイヤーを集計し、規定の並び順で整列して保持する。
   * @param {{
   *   players: PlayerList,
   *   sessions: GameSessionList,
   *   rules: ScoringRuleList
   * }|Iterable<PlayerAverageRank|object>} [source] 集計元ストア束または初期項目反復子
   */
  constructor(source) {
    if (source === undefined) {
      this.#items = [];
      Object.freeze(this);
      return;
    }

    if (source !== null && typeof source === 'object' && typeof source[Symbol.iterator] === 'function') {
      const parsed = [];
      const seenPlayerIds = new Set();
      for (const candidate of source) {
        const item = candidate instanceof PlayerAverageRank ? candidate : new PlayerAverageRank(candidate);
        if (seenPlayerIds.has(item.playerId())) {
          throw new Error(`通算平均着順一覧のプレイヤーIDが重複している: ${item.playerId()}`);
        }
        seenPlayerIds.add(item.playerId());
        parsed.push(item);
      }
      parsed.sort((a, b) => a.compareOrderTo(b));
      this.#items = parsed;
      Object.freeze(this);
      return;
    }

    if (source !== null && typeof source === 'object' && !Array.isArray(source)) {
      const { players, sessions, rules } = source;
      if (!(players instanceof PlayerList)) {
        throw new Error('通算平均着順集計の players は PlayerList インスタンスである必要がある');
      }
      if (!(sessions instanceof GameSessionList)) {
        throw new Error('通算平均着順集計の sessions は GameSessionList インスタンスである必要がある');
      }
      if (!(rules instanceof ScoringRuleList)) {
        throw new Error('通算平均着順集計の rules は ScoringRuleList インスタンスである必要がある');
      }

      /** @type {Map<string, { player: import('./Player.js').Player, ledgerIndex: number, gamesPlayed: number, effectiveRankSum: EffectiveRank }>} */
      const accumulatorByPlayerId = new Map();
      let ledgerIndex = 0;
      for (const player of players) {
        accumulatorByPlayerId.set(player.id(), {
          player,
          ledgerIndex,
          gamesPlayed: 0,
          effectiveRankSum: new EffectiveRank(0),
        });
        ledgerIndex += 1;
      }

      for (const session of sessions) {
        if (!rules.has(session.ruleId())) {
          throw new Error(`対局セッションが参照する計算ルールが存在しない: ${session.ruleId()}`);
        }
        const rule = rules.getById(session.ruleId());

        for (const participantId of session.participantIdsIterable()) {
          if (!accumulatorByPlayerId.has(participantId)) {
            throw new Error(`対局参加者がプレイヤー台帳に存在しない: ${participantId}`);
          }
        }

        for (const game of session.gamesIterable()) {
          for (const entry of game) {
            if (!accumulatorByPlayerId.has(entry.playerId())) {
              throw new Error(`半荘明細が参照するプレイヤーがプレイヤー台帳に存在しない: ${entry.playerId()}`);
            }
            if (!session.hasParticipant(entry.playerId())) {
              throw new Error(`半荘明細のプレイヤーが対局参加者に存在しない: ${entry.playerId()}`);
            }
          }
          const calculation = game.calculate(rule);
          for (const entryResult of calculation) {
            const acc = accumulatorByPlayerId.get(entryResult.playerId);
            if (!acc) {
              throw new Error(`半荘計算結果のプレイヤーがプレイヤー台帳に存在しない: ${entryResult.playerId}`);
            }
            acc.gamesPlayed += 1;
            acc.effectiveRankSum = acc.effectiveRankSum.add(entryResult.effectiveRank);
          }
        }
      }

      const aggregated = [];
      for (const acc of accumulatorByPlayerId.values()) {
        if (acc.gamesPlayed >= 1) {
          aggregated.push(
            new PlayerAverageRank({
              player: acc.player,
              ledgerIndex: acc.ledgerIndex,
              gamesPlayed: acc.gamesPlayed,
              effectiveRankSum: acc.effectiveRankSum,
            })
          );
        }
      }
      aggregated.sort((a, b) => a.compareOrderTo(b));
      this.#items = aggregated;
      Object.freeze(this);
      return;
    }

    throw new Error('通算平均着順一覧の生成引数が不正である');
  }

  /**
   * 整列済みの順序でプレイヤー別通算平均着順を走査する反復子を返す。
   * 対局一覧画面の行描画や集計結果検証での安全な反復アクセスに用いる。
   * @returns {Iterator<PlayerAverageRank>} 通算平均着順結果の反復子
   */
  [Symbol.iterator]() {
    return this.#items[Symbol.iterator]();
  }

  /**
   * 通算参加半荘数が1戦以上の対象プレイヤー人数を返す。
   * 一覧の総件数確認および残り表示件数の算出に用いる。
   * @returns {number} 対象プレイヤー人数
   */
  count() {
    return this.#items.length;
  }

  /**
   * 通算参加半荘数が1戦以上の実績保持者が0人かを判定する。
   * 対局一覧画面で通算平均着順一覧セクション全体を非表示とする判定に用いる。
   * @returns {boolean} 対象プレイヤーが0人であれば `true`
   */
  isEmpty() {
    return this.#items.length === 0;
  }

  /**
   * 指定IDのプレイヤーが通算1戦以上の集計結果に含まれるかを判定する。
   * プレイヤー単位の通算実績有無の確認に用いる。
   * @param {string} playerId プレイヤーID
   * @returns {boolean} 含まれていれば `true`
   */
  has(playerId) {
    return this.#items.some((item) => item.playerId() === playerId);
  }

  /**
   * 指定IDのプレイヤーの通算平均着順結果を取得する。
   * 該当プレイヤーが存在しない（未登録または通算0戦）場合は対象不在エラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {PlayerAverageRank} 該当プレイヤーの通算平均着順結果
   */
  getById(playerId) {
    const found = this.#items.find((item) => item.playerId() === playerId);
    if (!found) {
      throw new Error(`指定プレイヤーの通算平均着順実績が存在しない: ${String(playerId)}`);
    }
    return found;
  }

  /**
   * 整列後の0始まりインデックス位置にある通算平均着順結果を取得する。
   * 範囲外のインデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりの順位位置
   * @returns {PlayerAverageRank} 該当位置の通算平均着順結果
   */
  at(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#items.length) {
      throw new Error(`通算平均着順一覧のインデックスが範囲外である: ${String(index)}`);
    }
    return this.#items[index];
  }

  /**
   * 整列済み一覧の先頭から指定人数分を抽出した新しい通算平均着順一覧を返す。
   * 省略時は業務ルールの初期表示上限である `10` 人を適用する。
   * @param {number} [limit] 取得上限人数（0以上の整数、既定値10）
   * @returns {PlayerAverageRankList} 先頭から抽出された通算平均着順一覧
   */
  takeFirst(limit = 10) {
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0) {
      throw new Error(`通算平均着順一覧の取得人数が不正である: ${String(limit)}`);
    }
    return new PlayerAverageRankList(this.#items.slice(0, limit));
  }

  /**
   * 初期上限10人および10人単位の追加表示規則に従う段階表示スライス情報を返す。
   * 表示対象の通算平均着順一覧、総人数、表示人数、残り人数、追加表示有無、および次回上限人数を一括導出する。
   * @param {number} [limit] 現在の表示上限人数（1以上の整数、既定値10）
   * @returns {{
   *   items: PlayerAverageRankList,
   *   totalCount: number,
   *   visibleCount: number,
   *   remainingCount: number,
   *   hasMore: boolean,
   *   nextLimit: number
   * }} 段階表示スライス結果
   */
  paginate(limit = 10) {
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) {
      throw new Error(`段階表示の表示上限人数は1以上の整数である必要がある: ${String(limit)}`);
    }
    const visibleItems = this.takeFirst(limit);
    const totalCount = this.#items.length;
    const visibleCount = visibleItems.count();
    const remainingCount = Math.max(0, totalCount - visibleCount);
    return Object.freeze({
      items: visibleItems,
      totalCount,
      visibleCount,
      remainingCount,
      hasMore: remainingCount > 0,
      nextLimit: limit + 10,
    });
  }
}
