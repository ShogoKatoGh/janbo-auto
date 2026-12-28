import { GameDate } from './GameDate.js';
import { GameSession } from './GameSession.js';
import { PointValue } from './PointValue.js';

/**
 * 対局セッション一覧を封入し、期間別累計成績・推移グラフ・着順分布の集計を担う一覧クラスである。
 * セッションの追加・検索・削除、参照整合性判定、およびランキング整列を一元管理する。
 */
export class GameSessionList {
  /** @type {GameSession[]} */
  #sessions;

  /**
   * 対局セッション一覧オブジェクトを生成する。
   * 初期セッション配列が渡された場合は各要素を検証し、ID重複がないことを確認して登録する。
   * @param {Array<GameSession|object>} [initialSessions] 初期対局セッション一覧
   */
  constructor(initialSessions = []) {
    if (!Array.isArray(initialSessions)) {
      throw new Error('対局セッション一覧の初期データは配列である必要がある');
    }
    this.#sessions = [];
    for (const item of initialSessions) {
      const session = item instanceof GameSession ? item : new GameSession(item);
      this.add(session);
    }
  }

  /**
   * 登録順で対局セッションを走査する反復子を返す。
   * セッション切替一覧描画や永続化出力に用いる。
   * @returns {Iterator<GameSession>} 対局セッション反復子
   */
  [Symbol.iterator]() {
    return this.#sessions[Symbol.iterator]();
  }

  /**
   * 登録済み対局セッション数を返す。
   * 履歴件数の確認に用いる。
   * @returns {number} セッション数
   */
  count() {
    return this.#sessions.length;
  }

  /**
   * 指定IDの対局セッションが存在するかを判定する。
   * 選択中セッションの整合確認に用いる。
   * @param {string} sessionId 対局セッションID
   * @returns {boolean} 存在すれば `true`
   */
  has(sessionId) {
    return this.#sessions.some((session) => session.id() === sessionId);
  }

  /**
   * 指定IDの対局セッションを取得する。
   * 該当セッションが存在しない場合は対象不在エラーを送出する。
   * @param {string} sessionId 対局セッションID
   * @returns {GameSession} 該当対局セッション
   */
  getById(sessionId) {
    const found = this.#sessions.find((session) => session.id() === sessionId);
    if (!found) {
      throw new Error(`指定された対局セッションが存在しない: ${String(sessionId)}`);
    }
    return found;
  }

  /**
   * 登録先頭の対局セッションを返す。
   * セッションが0件の場合は `null` を返す。
   * @returns {GameSession|null} 先頭セッションまたは `null`
   */
  firstOrNull() {
    return this.#sessions.length > 0 ? this.#sessions[0] : null;
  }

  /**
   * 対局セッションを一覧へ追加する。
   * ID重複がある場合は入力検証エラーを送出する。
   * @param {GameSession|object} candidate 追加する対局セッション
   * @returns {GameSession} 追加された対局セッション
   */
  add(candidate) {
    const session = candidate instanceof GameSession ? candidate : new GameSession(candidate);
    if (this.has(session.id())) {
      throw new Error(`対局セッションIDが重複している: ${session.id()}`);
    }
    this.#sessions.push(session);
    return session;
  }

  /**
   * 指定IDの対局セッションを削除する。
   * 当該セッションに紐づく参加者・半荘・半荘明細・送金精算完了状態が一括削除される。不在時はエラーを送出する。
   * @param {string} sessionId 削除対象の対局セッションID
   */
  remove(sessionId) {
    const index = this.#sessions.findIndex((session) => session.id() === sessionId);
    if (index === -1) {
      throw new Error(`削除対象の対局セッションが存在しない: ${String(sessionId)}`);
    }
    this.#sessions.splice(index, 1);
  }

  /**
   * 指定プレイヤーがいずれかのセッション参加者または半荘明細から参照されているかを判定する。
   * プレイヤー台帳の削除保護チェックに用いる。
   * @param {string} playerId プレイヤーID
   * @returns {boolean} 参照されていれば `true`
   */
  isPlayerReferenced(playerId) {
    return this.#sessions.some((session) => session.referencesPlayer(playerId));
  }

  /**
   * 指定計算ルールがいずれかの対局セッションから参照されているかを判定する。
   * カスタム計算ルールの削除保護チェックに用いる。
   * @param {string} ruleId 計算ルールID
   * @returns {boolean} 参照されていれば `true`
   */
  isRuleReferenced(ruleId) {
    return this.#sessions.some((session) => session.ruleId() === ruleId);
  }

  /**
   * 指定計算ルールを参照し、かつ半荘が1件以上登録済みの対局セッションが存在するかを判定する。
   * 半荘登録済みセッションから参照中のカスタムルール持ち点変更禁止チェックに用いる。
   * @param {string} ruleId 計算ルールID
   * @returns {boolean} 半荘登録済みセッションが参照していれば `true`
   */
  hasGamesUsingRule(ruleId) {
    return this.#sessions.some((session) => session.ruleId() === ruleId && session.gameCount() > 0);
  }

  /**
   * 指定計算ルールを適用している全セッションの精算完了状態を最新送金明細と同期する。
   * カスタム計算ルールの更新に伴う送金変化時の完了状態クリアに用いる。
   * @param {import('./ScoringRule.js').ScoringRule} rule 更新後の計算ルール
   */
  syncSettledTransfersForRule(rule) {
    for (const session of this.#sessions) {
      if (session.ruleId() === rule.id()) {
        session.syncSettledTransfers(rule);
      }
    }
  }

  /**
   * 指定期間の対局実績を集計し、ランキング一覧・累計ポイント推移グラフ・着順分布データを生成する。
   * 期間区分4種・ソート対象7項目・平均順位未対局者末尾配置・同値時台帳登録順・構成比14%以上ラベル規則を適用する。
   * @param {{
   *   period: 'all'|'year'|'month'|'current',
   *   currentSessionId?: string|null,
   *   referenceDate?: Date|GameDate|string,
   *   playerList: import('./PlayerList.js').PlayerList,
   *   ruleList: import('./ScoringRuleList.js').ScoringRuleList,
   *   sortKey?: 'totalPoints'|'netProfit'|'gamesPlayed'|'averageRank'|'topRate'|'rentaiRate'|'avoidLastRate',
   *   sortDirection?: 'asc'|'desc'|null,
   *   hiddenPlayerIds?: string[]
   * }} params 集計条件
   * @returns {object} 期間別累計成績集計結果
   */
  aggregateStats(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('累計成績集計パラメータが必須である');
    }
    const {
      period,
      currentSessionId = null,
      referenceDate = new Date(),
      playerList,
      ruleList,
      sortKey = 'totalPoints',
      sortDirection = null,
      hiddenPlayerIds = [],
    } = params;

    if (!['all', 'year', 'month', 'current'].includes(period)) {
      throw new Error(`未定義の集計期間区分である: ${String(period)}`);
    }
    const validSortKeys = [
      'totalPoints',
      'netProfit',
      'gamesPlayed',
      'averageRank',
      'topRate',
      'rentaiRate',
      'avoidLastRate',
    ];
    if (!validSortKeys.includes(sortKey)) {
      throw new Error(`未定義のソート項目キーである: ${String(sortKey)}`);
    }
    if (sortDirection !== null && sortDirection !== 'asc' && sortDirection !== 'desc') {
      throw new Error(`未定義のソート方向である: ${String(sortDirection)}`);
    }
    const resolvedDirection = sortDirection ?? (sortKey === 'averageRank' ? 'asc' : 'desc');
    const refGameDate = new GameDate(referenceDate);

    const indexedSessions = this.#sessions.map((session, regIdx) => ({ session, regIdx }));
    const filtered = indexedSessions.filter(({ session }) => {
      if (period === 'all') return true;
      if (period === 'year') return session.gameDate().isSameYear(refGameDate);
      if (period === 'month') return session.gameDate().isSameYearMonth(refGameDate);
      return currentSessionId !== null && session.id() === currentSessionId;
    });

    filtered.sort((a, b) => {
      const dateCmp = a.session.gameDate().compareTo(b.session.gameDate());
      return dateCmp !== 0 ? dateCmp : a.regIdx - b.regIdx;
    });

    if (filtered.length === 0) {
      return {
        period,
        sortKey,
        sortDirection: resolvedDirection,
        sessionCount: 0,
        totalGames: 0,
        isEmpty: true,
        emptyMessage: '指定期間の対局データが存在しない。',
        hasGraphData: false,
        graphEmptyMessage: '集計対象の半荘が0件のためグラフを表示できない。',
        ranking: [],
        pointTrendSeries: [],
        rankDistribution: [],
      };
    }

    /** @type {Map<string, object>} */
    const playerTotals = new Map();
    /** @type {Map<string, PointValue>} */
    const runningPoints = new Map();
    /** @type {Map<string, Array<{ step: number, sessionId: string, gameId: string, point: PointValue }>>} */
    const trendPointsByPlayer = new Map();

    for (const player of playerList) {
      const pid = player.id();
      playerTotals.set(pid, {
        playerId: pid,
        playerName: player.name(),
        colorIdx: player.colorIdx(),
        registrationOrder: playerList.indexOfId(pid),
        gamesPlayed: 0,
        totalPoints: new PointValue(0),
        netProfit: 0,
        ranks: [0, 0, 0, 0],
        bustedTimes: 0,
        bustedOthersTimes: 0,
        yakitoriTimes: 0,
      });
      runningPoints.set(pid, new PointValue(0));
      trendPointsByPlayer.set(pid, []);
    }

    let totalGames = 0;
    for (const { session } of filtered) {
      const rule = ruleList.getById(session.ruleId());
      const settlement = session.settle(rule);

      for (const pid of session.participantIdsIterable()) {
        const total = playerTotals.get(pid);
        if (!total) continue;
        const memberStat = settlement.memberStat(pid);
        total.gamesPlayed += memberStat.gamesPlayed;
        total.totalPoints = total.totalPoints.add(memberStat.totalPoints);
        total.netProfit += memberStat.netProfit;
        for (let r = 0; r < 4; r += 1) {
          total.ranks[r] += memberStat.ranks[r];
        }
        total.bustedTimes += memberStat.bustedTimes;
        total.bustedOthersTimes += memberStat.bustedOthersTimes;
        total.yakitoriTimes += memberStat.yakitoriTimes;
      }

      for (const game of session.gamesIterable()) {
        totalGames += 1;
        const calc = settlement.gameCalculation(game.id());
        for (const entryRes of calc) {
          const nextPt = runningPoints.get(entryRes.playerId).add(entryRes.totalPoint);
          runningPoints.set(entryRes.playerId, nextPt);
        }
        for (const pid of runningPoints.keys()) {
          trendPointsByPlayer.get(pid).push({
            step: totalGames,
            sessionId: session.id(),
            gameId: game.id(),
            point: runningPoints.get(pid),
          });
        }
      }
    }

    const activeRows = [];
    for (const total of playerTotals.values()) {
      if (total.gamesPlayed === 0 && total.netProfit === 0) {
        continue;
      }
      const g = total.gamesPlayed;
      let averageRank = null;
      let topRate = 0;
      let rentaiRate = 0;
      let avoidLastRate = 0;
      if (g > 0) {
        const rankWeighted =
          total.ranks[0] * 1 + total.ranks[1] * 2 + total.ranks[2] * 3 + total.ranks[3] * 4;
        averageRank = Math.round((rankWeighted / g) * 100) / 100;
        topRate = Math.round((total.ranks[0] / g) * 1000) / 10;
        rentaiRate = Math.round(((total.ranks[0] + total.ranks[1]) / g) * 1000) / 10;
        avoidLastRate = Math.round(((g - total.ranks[3]) / g) * 1000) / 10;
      }
      activeRows.push({
        playerId: total.playerId,
        playerName: total.playerName,
        colorIdx: total.colorIdx,
        registrationOrder: total.registrationOrder,
        gamesPlayed: g,
        totalPoints: total.totalPoints,
        netProfit: total.netProfit,
        ranks: [...total.ranks],
        averageRank,
        averageRankDisplay: averageRank === null ? '-' : averageRank.toFixed(2),
        topRate,
        topRateDisplay: `${topRate.toFixed(1)}%`,
        rentaiRate,
        rentaiRateDisplay: `${rentaiRate.toFixed(1)}%`,
        avoidLastRate,
        avoidLastRateDisplay: `${avoidLastRate.toFixed(1)}%`,
        bustedTimes: total.bustedTimes,
        bustedOthersTimes: total.bustedOthersTimes,
        yakitoriTimes: total.yakitoriTimes,
      });
    }

    activeRows.sort((a, b) => {
      if (sortKey === 'averageRank') {
        const aNull = a.averageRank === null;
        const bNull = b.averageRank === null;
        if (aNull && bNull) return a.registrationOrder - b.registrationOrder;
        if (aNull) return 1;
        if (bNull) return -1;
        const diff = resolvedDirection === 'asc' ? a.averageRank - b.averageRank : b.averageRank - a.averageRank;
        return diff !== 0 ? diff : a.registrationOrder - b.registrationOrder;
      }

      let diff = 0;
      if (sortKey === 'totalPoints') {
        diff = a.totalPoints.compareTo(b.totalPoints);
      } else {
        diff = a[sortKey] - b[sortKey];
      }
      if (diff !== 0) {
        return resolvedDirection === 'asc' ? diff : -diff;
      }
      return a.registrationOrder - b.registrationOrder;
    });

    const hiddenSet = new Set(hiddenPlayerIds);
    const hasGraphData = totalGames > 0;
    const pointTrendSeries = hasGraphData
      ? activeRows
          .filter((row) => row.gamesPlayed > 0)
          .map((row) => ({
            playerId: row.playerId,
            playerName: row.playerName,
            colorIdx: row.colorIdx,
            visible: !hiddenSet.has(row.playerId),
            points: [
              { step: 0, sessionId: null, gameId: null, point: new PointValue(0) },
              ...trendPointsByPlayer.get(row.playerId),
            ],
          }))
      : [];

    const rankDistribution = hasGraphData
      ? activeRows
          .filter((row) => row.gamesPlayed >= 1)
          .map((row) => {
            const g = row.gamesPlayed;
            const segments = row.ranks.map((count, idx) => {
              const percentage = Math.round((count / g) * 1000) / 10;
              return {
                rank: idx + 1,
                count,
                percentage,
                label: percentage >= 14 ? `${Math.round(percentage)}%` : null,
              };
            });
            return {
              playerId: row.playerId,
              playerName: row.playerName,
              colorIdx: row.colorIdx,
              gamesPlayed: g,
              averageRank: row.averageRank,
              averageRankDisplay: row.averageRankDisplay,
              segments,
            };
          })
      : [];

    return {
      period,
      sortKey,
      sortDirection: resolvedDirection,
      sessionCount: filtered.length,
      totalGames,
      isEmpty: activeRows.length === 0,
      emptyMessage: activeRows.length === 0 ? '指定期間の集計対象実績が存在しない。' : null,
      hasGraphData,
      graphEmptyMessage: hasGraphData ? null : '集計対象の半荘が0件のためグラフを表示できない。',
      ranking: activeRows,
      pointTrendSeries,
      rankDistribution,
    };
  }

  /**
   * 永続化およびJSON出力用に全セッション分の5論理データストアレコードを集約して返す。
   * セッション・参加者・半荘・半荘明細・送金精算の各配列を返す。
   * @returns {{
   *   sessions: Array<object>,
   *   sessionParticipants: Array<object>,
   *   halfGames: Array<object>,
   *   halfGameEntries: Array<object>,
   *   settledTransfers: Array<object>
   * }} 集約ストアレコード束
   */
  toStoreRecords() {
    const sessions = [];
    const sessionParticipants = [];
    const halfGames = [];
    const halfGameEntries = [];
    const settledTransfers = [];

    for (const session of this.#sessions) {
      const bundle = session.toStoreRecords();
      sessions.push(bundle.sessionRecord);
      sessionParticipants.push(...bundle.participantRecords);
      halfGames.push(...bundle.halfGameRecords);
      halfGameEntries.push(...bundle.halfGameEntryRecords);
      settledTransfers.push(...bundle.settledTransferRecords);
    }

    return {
      sessions,
      sessionParticipants,
      halfGames,
      halfGameEntries,
      settledTransfers,
    };
  }
}
