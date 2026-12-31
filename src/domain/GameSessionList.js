import { GameDate } from './GameDate.js';
import { GameFormat } from './GameFormat.js';
import { GameSession } from './GameSession.js';
import { PlayerList } from './PlayerList.js';
import { ScoringRuleList } from './ScoringRuleList.js';

/**
 * 対局セッション一覧を封入し、共通絞り込み抽出・参照整合性判定・直近対局ルールおよび直近参加メンバー抽出を担う一覧クラスである。
 * セッションの追加・検索・削除、期間・計算ルール・同卓参加メンバーによる絞り込み、ルール更新時の移動完了状態同期、および対局履歴からの直近ルール・参加順抽出を一元管理する。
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
   * 同一IDの既存対局セッションを同じ登録順位置で差し替える。
   * 対局JSONインポートで同一対局IDの上書きが選択された際に用い、対象セッションが存在しない場合はエラーを送出する。
   * @param {GameSession|object} candidate 差し替え後の対局セッション
   * @returns {GameSession} 差し替えられた対局セッション
   */
  replace(candidate) {
    const session = candidate instanceof GameSession ? candidate : new GameSession(candidate);
    const index = this.#sessions.findIndex((existing) => existing.id() === session.id());
    if (index === -1) {
      throw new Error(`上書き対象の対局セッションが存在しない: ${session.id()}`);
    }
    this.#sessions[index] = session;
    return session;
  }

  /**
   * 指定IDの半荘がいずれかの対局セッション（除外指定セッションを除く）に存在するかを判定する。
   * 対局JSONインポートおよび複数対局一括マージ時に全セッション横断での半荘ID一意性を維持するための衝突判定に用いる。
   * @param {string} gameId 半荘ID
   * @param {string|Set<string>|null} [excludeSessionId=null] 判定から除外するセッションIDまたはID集合（上書き対象セッション等）
   * @returns {boolean} 既存セッションに同一半荘IDが存在すれば `true`
   */
  hasHalfGameId(gameId, excludeSessionId = null) {
    return this.#sessions.some((session) => {
      if (excludeSessionId instanceof Set) {
        if (excludeSessionId.has(session.id())) return false;
      } else if (session.id() === excludeSessionId) {
        return false;
      }
      return session.hasGameId(gameId);
    });
  }

  /**
   * 指定IDの対局セッションを削除する。
   * 当該セッションに紐づく参加者・半荘・半荘明細・ポイント移動完了状態が一括削除される。不在時はエラーを送出する。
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
   * 指定計算ルールを適用している全セッションのポイント移動完了状態を最新移動明細と同期する。
   * カスタム計算ルールの更新に伴う移動ペア・移動ポイント変化または不一致抑止時の完了状態クリアに用いる。
   * @param {import('./ScoringRule.js').ScoringRule} rule 更新後の計算ルール
   */
  syncSettledTransfersForRule(rule) {
    for (const session of this.#sessions) {
      if (session.ruleId() === rule.id()) {
        const effectiveRule = session.hasRuleAdjustment() ? session.ruleAdjustment().applyTo(rule) : rule;
        session.syncSettledTransfers(effectiveRule);
      }
    }
  }

  /**
   * 対局セッションを対局日の新しい日付順・同日は新しい登録順で整列した新しい対局セッション一覧を返す。
   * 対局一覧画面（`00500`）の1対局1独立カード一覧描画、直近対局の適用計算ルール引き継ぎ、および直近参加メンバー抽出の共通基準として用いる。
   * @returns {GameSessionList} 日付降順・同日新登録順の対局セッション一覧
   */
  sortByDateDesc() {
    const ordered = this.#sessions
      .map((session, regIdx) => ({ session, regIdx }))
      .sort((a, b) => {
        const dateCmp = b.session.gameDate().compareTo(a.session.gameDate());
        return dateCmp !== 0 ? dateCmp : b.regIdx - a.regIdx;
      })
      .map((item) => item.session);
    return new GameSessionList(ordered);
  }

  /**
   * 対局日の新しい日付順・同日は新しい登録順の先頭である直近対局の対局形式区分を返す。
   * 新規対局作成時の対局形式初期値引き継ぎに用い、対局セッションが0件のときは `null` を返す。
   * @returns {GameFormat|null} 直近対局の対局形式区分または `null`
   */
  latestGameFormatOrNull() {
    const latest = this.sortByDateDesc().firstOrNull();
    return latest !== null ? latest.gameFormat() : null;
  }

  /**
   * 対局日の新しい日付順・同日は新しい登録順の先頭である直近対局の入力方式を返す。
   * 新規対局作成時の入力方式初期値引き継ぎに用い、対局セッションが0件のときは `null` を返す。
   * @returns {'raw'|'point'|null} 直近対局の入力方式または `null`
   */
  latestInputModeOrNull() {
    const latest = this.sortByDateDesc().firstOrNull();
    return latest !== null ? latest.inputMode() : null;
  }

  /**
   * 対局日の新しい日付順・同日は新しい登録順の先頭である直近対局の換算（P/pt）を返す。
   * 新規対局作成時の換算初期値引き継ぎに用い、対局セッションが0件のときは `null` を返す。
   * @returns {number|null} 直近対局の換算（P/pt）または `null`
   */
  latestRateOrNull() {
    const latest = this.sortByDateDesc().firstOrNull();
    return latest !== null ? latest.rate() : null;
  }

  /**
   * 対局日の新しい日付順・同日は新しい登録順の先頭である直近対局のチップ（P/枚）を返す。
   * 新規対局作成時のチップ初期値引き継ぎに用い、対局セッションが0件のときは `null` を返す。
   * @returns {number|null} 直近対局のチップ（P/枚）または `null`
   */
  latestChipPriceOrNull() {
    const latest = this.sortByDateDesc().firstOrNull();
    return latest !== null ? latest.chipPrice() : null;
  }

  /**
   * 対局日の新しい日付順・同日は新しい登録順で最新の素点入力対局セッションを返す。
   * 対局形式が指定された場合は当該対局形式に一致する最新の素点入力対局のみを対象とし、該当が0件のときは `null` を返す。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} [gameFormat] 絞り込み対象の対局形式区分
   * @returns {GameSession|null} 最新素点入力対局セッションまたは `null`
   */
  latestRawSessionOrNull(gameFormat) {
    const targetFormat = gameFormat === undefined ? null : GameFormat.of(gameFormat);
    for (const session of this.sortByDateDesc()) {
      if (session.isPointInput()) {
        continue;
      }
      if (targetFormat !== null && !session.gameFormat().equals(targetFormat)) {
        continue;
      }
      return session;
    }
    return null;
  }

  /**
   * 対局日の新しい日付順・同日は新しい登録順で最新の素点入力対局の適用計算ルールIDを返す。
   * 対局形式が指定された場合は当該対局形式の最新素点入力対局から取得し、該当が0件のときは `null` を返す。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} [gameFormat] 絞り込み対象の対局形式区分
   * @returns {string|null} 最新素点入力対局の計算ルールIDまたは `null`
   */
  latestRuleIdOrNull(gameFormat) {
    const latestRaw = this.latestRawSessionOrNull(gameFormat);
    return latestRaw !== null ? latestRaw.ruleId() : null;
  }

  /**
   * 対局日の新しい日付順・同日は新しい登録順で最新の素点入力対局の対局別ルール調整を返す。
   * 対局形式が指定された場合は当該対局形式の最新素点入力対局から取得し、該当が0件または未調整のときは `null` を返す。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} [gameFormat] 絞り込み対象の対局形式区分
   * @returns {import('./RuleAdjustment.js').RuleAdjustment|null} 最新素点入力対局の対局別ルール調整または `null`
   */
  latestRuleAdjustmentOrNull(gameFormat) {
    const latestRaw = this.latestRawSessionOrNull(gameFormat);
    return latestRaw !== null ? latestRaw.ruleAdjustment() : null;
  }

  /**
   * 対局日降順・新しいセッション順で参加プレイヤーIDを重複除去して返す。
   * 新規対局および対局設定モーダルでの直近参加メンバー優先表示に用いる。
   * @returns {string[]} 直近参加順のプレイヤーID配列
   */
  recentParticipantIds() {
    const seen = new Set();
    const result = [];
    for (const session of this.sortByDateDesc()) {
      for (const pid of session.participantIdsIterable()) {
        if (!seen.has(pid)) {
          seen.add(pid);
          result.push(pid);
        }
      }
    }
    return result;
  }

  /**
   * 対局形式・期間区分・適用計算ルール・同卓参加メンバー・メンバー検索語の条件すべてを満たす対局セッション一覧を登録順を維持して抽出する。
   * 未定義の対局形式区分、対局形式と一致しない特定計算ルールID、期間指定の開始日・終了日逆転、不正日付、未定義の期間区分、および台帳に存在しない計算ルールID・プレイヤーIDは入力検証エラーを送出する。
   * @param {{
   *   gameFormat?: 'all'|'FOUR_PLAYER'|'THREE_PLAYER'|GameFormat,
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null,
   *   ruleId?: string|null,
   *   participantIds?: string[],
   *   memberQuery?: string,
   *   referenceDate?: string|Date|GameDate
   * }} [criteria] 対局セッション共通絞り込み条件
   * @param {{
   *   rules: ScoringRuleList,
   *   players: PlayerList
   * }} [catalog] 参照整合性検証用の計算ルール台帳およびプレイヤー台帳
   * @returns {GameSessionList} 条件を満たす対局セッション一覧
   */
  filter(criteria = {}, catalog = {}) {
    if (criteria === null || typeof criteria !== 'object' || Array.isArray(criteria)) {
      throw new Error('対局セッションの絞り込み条件はオブジェクトである必要がある');
    }
    if (catalog === null || typeof catalog !== 'object' || Array.isArray(catalog)) {
      throw new Error('絞り込み検証用の台帳指定はオブジェクトである必要がある');
    }
    const { rules, players } = catalog;
    if (!(rules instanceof ScoringRuleList)) {
      throw new Error('絞り込み検証には ScoringRuleList インスタンスが必須である');
    }
    if (!(players instanceof PlayerList)) {
      throw new Error('絞り込み検証には PlayerList インスタンスが必須である');
    }

    const {
      period = 'all',
      startDate = null,
      endDate = null,
      ruleId = null,
      participantIds = [],
      memberQuery = '',
      referenceDate = new Date(),
    } = criteria;
    /** @type {GameFormat|null} */
    const targetFormat = !Object.prototype.hasOwnProperty.call(criteria, 'gameFormat')
      ? null
      : criteria.gameFormat === 'all'
        ? null
        : GameFormat.of(criteria.gameFormat);
    if (typeof memberQuery !== 'string') {
      throw new Error('メンバー検索語は文字列である必要がある');
    }
    const queryTokens = memberQuery
      .trim()
      .split(/[\s\u3000]+/)
      .filter((token) => token.length > 0)
      .map((token) => token.toLowerCase());

    const baseDate = new GameDate(referenceDate);
    const range = baseDate.resolvePeriodRange({ period, startDate, endDate });

    let targetRuleId = null;
    let filterPointOnly = false;
    if (ruleId !== null && ruleId !== undefined && ruleId !== '') {
      if (typeof ruleId !== 'string' || ruleId.trim().length === 0) {
        throw new Error(`絞り込み対象の計算ルールIDが不正である: ${String(ruleId)}`);
      }
      const trimmedRuleId = ruleId.trim();
      if (trimmedRuleId === GameSession.POINT_INPUT_FILTER_ID) {
        filterPointOnly = true;
      } else {
        const foundRule = rules.getById(trimmedRuleId);
        if (targetFormat !== null && !foundRule.gameFormat().equals(targetFormat)) {
          throw new Error(
            `選択中の対局形式と計算ルールの対局形式が一致しない: 対局形式=${targetFormat.code()}, ルール=${foundRule.gameFormat().code()}`
          );
        }
        targetRuleId = foundRule.id();
      }
    }

    if (!Array.isArray(participantIds)) {
      throw new Error('同卓参加メンバーID一覧は配列である必要がある');
    }
    const normalizedParticipantIds = participantIds.map((pid) => {
      if (typeof pid !== 'string' || pid.trim().length === 0) {
        throw new Error(`同卓参加メンバーIDが不正である: ${String(pid)}`);
      }
      return pid.trim();
    });
    players.selectByIds(normalizedParticipantIds);

    const matched = this.#sessions.filter((session) => {
      if (targetFormat !== null && !session.gameFormat().equals(targetFormat)) {
        return false;
      }
      if (!session.gameDate().isWithinRange(range.startDate, range.endDate)) {
        return false;
      }
      if (filterPointOnly && !session.isPointInput()) {
        return false;
      }
      if (targetRuleId !== null && session.ruleId() !== targetRuleId) {
        return false;
      }
      for (const pid of normalizedParticipantIds) {
        if (!session.hasParticipant(pid)) {
          return false;
        }
      }
      if (queryTokens.length > 0) {
        const participantNames = [];
        for (const pid of session.participantIdsIterable()) {
          participantNames.push(players.getById(pid).name().toLowerCase());
        }
        for (const token of queryTokens) {
          if (!participantNames.some((name) => name.includes(token))) {
            return false;
          }
        }
      }
      return true;
    });

    return new GameSessionList(matched);
  }

  /**
   * 永続化およびJSON出力用に全セッション分の5論理データストアレコードを集約して返す。
   * セッション・参加者・半荘・半荘明細・ポイント移動完了の各配列を返す。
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
