import { EffectiveRank } from './EffectiveRank.js';
import { GameSessionList } from './GameSessionList.js';
import { PlayerList } from './PlayerList.js';
import { PlayerRankingEntry } from './PlayerRankingEntry.js';
import { PointValue } from './PointValue.js';
import { RankCounts } from './RankCounts.js';
import { ScoringRuleList } from './ScoringRuleList.js';
import { YenAmount } from './YenAmount.js';

/**
 * 通算成績ランキング一覧を封入し、規定半荘数フィルタ・7指標集計・決定論的タイブレーク整列・同値最上位順位付与を担う不変一覧クラスである。
 * 内部配列を外部へ露出せず反復プロトコルを公開し、評価指標切替時の再整列を提供する。
 */
export class PlayerRankingList {
  /** @type {PlayerRankingEntry[]} */
  #entries;
  /** @type {1|5|10|20|50} */
  #minGames;
  /** @type {'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'} */
  #metric;
  /** @type {number} */
  #sessionCount;

  /**
   * 絞り込み済みの対局セッション一覧と台帳、または既存のランキング明細群から通算成績ランキング一覧を集計・整列して生成する。
   * 規定半荘数5区分とランキング7指標区分を検証し、選択指標同値時は同一最上位順位番号を付与した上で決定論的タイブレークで整列する。
   * @param {{
   *   sessions?: GameSessionList,
   *   players?: PlayerList,
   *   rules?: ScoringRuleList,
   *   entries?: PlayerRankingEntry[],
   *   sessionCount?: number,
   *   minGames?: 1|5|10|20|50,
   *   metric?: 'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'
   * }} [params] ランキング集計・整列パラメータ
   */
  constructor(params = {}) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('通算成績ランキングの生成パラメータはオブジェクトである必要がある');
    }

    const { minGames = 1, metric = 'netProfit' } = params;
    const allowedMinGames = [1, 5, 10, 20, 50];
    if (typeof minGames !== 'number' || !Number.isSafeInteger(minGames) || !allowedMinGames.includes(minGames)) {
      throw new Error(`未定義の規定半荘数区分である: ${String(minGames)}`);
    }

    const allowedMetrics = [
      'netProfit',
      'totalPoints',
      'averageRank',
      'topRate',
      'rentaiRate',
      'lastAvoidanceRate',
      'gamesPlayed',
    ];
    if (typeof metric !== 'string' || !allowedMetrics.includes(metric)) {
      throw new Error(`未定義のランキング指標区分である: ${String(metric)}`);
    }

    /** @type {PlayerRankingEntry[]} */
    const candidates = [];
    let resolvedSessionCount = 0;

    if (params.entries !== undefined) {
      if (!Array.isArray(params.entries)) {
        throw new Error('ランキング明細一覧は配列である必要がある');
      }
      const rawSessionCount = params.sessionCount ?? 0;
      if (typeof rawSessionCount !== 'number' || !Number.isSafeInteger(rawSessionCount) || rawSessionCount < 0) {
        throw new Error(`対象対局セッション件数が不正である: ${String(rawSessionCount)}`);
      }
      resolvedSessionCount = rawSessionCount;

      const seenPlayerIds = new Set();
      const seenRegIndices = new Set();
      for (const item of params.entries) {
        if (!(item instanceof PlayerRankingEntry)) {
          throw new Error('ランキング明細要素は PlayerRankingEntry インスタンスである必要がある');
        }
        if (seenPlayerIds.has(item.playerId())) {
          throw new Error(`ランキング明細のプレイヤーIDが重複している: ${item.playerId()}`);
        }
        if (seenRegIndices.has(item.registrationIndex())) {
          throw new Error(
            `ランキング明細の台帳登録順インデックスが重複している: ${item.registrationIndex()}`
          );
        }
        seenPlayerIds.add(item.playerId());
        seenRegIndices.add(item.registrationIndex());
        if (item.gamesPlayed() >= minGames) {
          candidates.push(item);
        }
      }
    } else {
      const { sessions, players, rules } = params;
      if (!(sessions instanceof GameSessionList)) {
        throw new Error('ランキング集計の対象セッション一覧は GameSessionList インスタンスである必要がある');
      }
      if (!(players instanceof PlayerList)) {
        throw new Error('ランキング集計のプレイヤー台帳は PlayerList インスタンスである必要がある');
      }
      if (!(rules instanceof ScoringRuleList)) {
        throw new Error('ランキング集計の計算ルール台帳は ScoringRuleList インスタンスである必要がある');
      }

      players.selfPlayer();
      resolvedSessionCount = sessions.count();

      /** @type {Map<string, {
       *   player: import('./Player.js').Player,
       *   registrationIndex: number,
       *   isSelf: boolean,
       *   gamesPlayed: number,
       *   netProfit: YenAmount,
       *   totalPoints: PointValue,
       *   effectiveRankSum: EffectiveRank,
       *   rankCounts: RankCounts
       * }>} */
      const bucketsByPlayerId = new Map();
      let regIdx = 0;
      for (const player of players) {
        bucketsByPlayerId.set(player.id(), {
          player,
          registrationIndex: regIdx,
          isSelf: players.isSelf(player.id()),
          gamesPlayed: 0,
          netProfit: new YenAmount(0),
          totalPoints: new PointValue(0),
          effectiveRankSum: new EffectiveRank(0),
          rankCounts: new RankCounts(),
        });
        regIdx += 1;
      }

      for (const session of sessions) {
        const rule = rules.getById(session.ruleId());
        const settlement = session.settle(rule);
        for (const pid of session.participantIdsIterable()) {
          const bucket = bucketsByPlayerId.get(pid);
          if (!bucket) {
            throw new Error(`対局セッション参加者がプレイヤー台帳に存在しない: ${String(pid)}`);
          }
          const stat = settlement.memberStat(pid);
          bucket.netProfit = bucket.netProfit.add(stat.netProfitAmount);
          if (stat.gamesPlayed > 0) {
            bucket.gamesPlayed += stat.gamesPlayed;
            bucket.totalPoints = bucket.totalPoints.add(stat.totalPoints);
            bucket.effectiveRankSum = bucket.effectiveRankSum.add(stat.effectiveRankSum);
            bucket.rankCounts = bucket.rankCounts.add(stat.rankCounts);
          }
        }
      }

      for (const bucket of bucketsByPlayerId.values()) {
        if (bucket.gamesPlayed >= minGames) {
          bucket.rankCounts.validateTotalGames(bucket.gamesPlayed);
          const averageRank = bucket.effectiveRankSum.toAverageRank(bucket.gamesPlayed);
          candidates.push(
            new PlayerRankingEntry({
              rank: 1,
              playerId: bucket.player.id(),
              playerName: bucket.player.name(),
              isSelf: bucket.isSelf,
              registrationIndex: bucket.registrationIndex,
              gamesPlayed: bucket.gamesPlayed,
              netProfit: bucket.netProfit,
              totalPoints: bucket.totalPoints,
              averageRank,
              rankCounts: bucket.rankCounts,
            })
          );
        }
      }
    }

    const sorted = [...candidates].sort((a, b) => a.compareForRanking(b, metric));
    /** @type {PlayerRankingEntry[]} */
    const rankedEntries = [];
    for (let idx = 0; idx < sorted.length; idx += 1) {
      const currentRank =
        idx > 0 && rankedEntries[idx - 1].comparePrimaryMetric(sorted[idx], metric) === 0
          ? rankedEntries[idx - 1].rank()
          : idx + 1;
      rankedEntries.push(sorted[idx].withRank(currentRank));
    }

    this.#entries = rankedEntries;
    this.#minGames = minGames;
    this.#metric = metric;
    this.#sessionCount = resolvedSessionCount;
    Object.freeze(this);
  }

  /**
   * 決定論的に整列された順位順でランキング明細を走査する反復子を返す。
   * 通算成績・ランキング画面 `00600` の一覧描画およびテスト検証に用いる。
   * @returns {Iterator<PlayerRankingEntry>} ランキング明細反復子
   */
  [Symbol.iterator]() {
    return this.#entries[Symbol.iterator]();
  }

  /**
   * 規定半荘数を満たしてランキングに含まれた該当プレイヤー人数を返す。
   * 該当0人時のデータなし案内表示判定および件数確認に用いる。
   * @returns {number} ランキング該当人数
   */
  count() {
    return this.#entries.length;
  }

  /**
   * 規定半荘数を満たす該当プレイヤーが0人かを判定する。
   * データなし案内の表示切替に用いる。
   * @returns {boolean} 0人であれば `true`
   */
  isEmpty() {
    return this.#entries.length === 0;
  }

  /**
   * 本ランキングに適用されている規定半荘数（`1 / 5 / 10 / 20 / 50`）を返す。
   * フィルタ選択状態の参照に用いる。
   * @returns {1|5|10|20|50} 規定半荘数
   */
  minGames() {
    return this.#minGames;
  }

  /**
   * 本ランキングに適用されている評価指標区分を返す。
   * 選択指標タブおよび強調列の判定に用いる。
   * @returns {'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'} ランキング指標区分
   */
  metric() {
    return this.#metric;
  }

  /**
   * 共通絞り込み条件を通過して集計母集団となった対局セッション件数を返す。
   * 対象対局件数の確認に用いる。
   * @returns {number} 対象対局セッション件数
   */
  sessionCount() {
    return this.#sessionCount;
  }

  /**
   * 整列済み一覧の指定位置（0始まり）にあるランキング明細を取得する。
   * 範囲外インデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりの行インデックス
   * @returns {PlayerRankingEntry} 該当行のランキング明細
   */
  at(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#entries.length) {
      throw new Error(`ランキング明細インデックスが範囲外である: ${String(index)}`);
    }
    return this.#entries[index];
  }

  /**
   * 指定プレイヤーIDのランキング明細を検索して返す。
   * 規定半荘数未達または対象外の場合は `null` を返す。
   * @param {string} playerId プレイヤーID
   * @returns {PlayerRankingEntry|null} 該当ランキング明細または `null`
   */
  findByPlayerId(playerId) {
    if (typeof playerId !== 'string' || playerId.trim().length === 0) {
      return null;
    }
    const trimmed = playerId.trim();
    return this.#entries.find((entry) => entry.playerId() === trimmed) ?? null;
  }

  /**
   * 集計済みの各プレイヤー指標値を維持したまま、別のランキング指標区分で再整列・同値順位再計算した新しいランキング一覧を返す。
   * 通算成績・ランキング画面での7指標タブ高速切替に用い、未定義の指標区分はエラーを送出する。
   * @param {'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'} nextMetric 切替先のランキング指標区分
   * @returns {PlayerRankingList} 再整列後のランキング一覧
   */
  withMetric(nextMetric) {
    return new PlayerRankingList({
      entries: this.#entries,
      minGames: this.#minGames,
      metric: nextMetric,
      sessionCount: this.#sessionCount,
    });
  }
}
