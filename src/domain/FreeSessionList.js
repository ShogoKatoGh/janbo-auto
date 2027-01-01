import { FreeRuleList } from './FreeRuleList.js';
import { FreeSession } from './FreeSession.js';
import { GameDate } from './GameDate.js';

/**
 * フリー対局セッション一覧を封入し、日付降順整列・絞り込み抽出・参照整合性判定・半荘ID横断一意性確認を担う一覧クラスである。
 */
export class FreeSessionList {
  /** @type {FreeSession[]} */
  #sessions;

  /**
   * フリー対局セッション一覧オブジェクトを生成する。
   * 初期配列が渡された場合は全件を検証し、ID重複がないことを確認して登録する。
   * @param {Array<FreeSession|object>} [initialSessions] 初期フリー対局セッション一覧
   */
  constructor(initialSessions = []) {
    if (!Array.isArray(initialSessions)) {
      throw new Error('フリー対局セッション一覧の初期データは配列である必要がある');
    }
    this.#sessions = [];
    for (const item of initialSessions) {
      const session = item instanceof FreeSession ? item : new FreeSession(item);
      this.add(session);
    }
  }

  /**
   * 登録順でフリー対局セッションを走査する反復子を返す。
   * @returns {Iterator<FreeSession>} フリー対局セッション反復子
   */
  [Symbol.iterator]() {
    return this.#sessions[Symbol.iterator]();
  }

  /**
   * 登録済みフリー対局セッション数を返す。
   * @returns {number} セッション数
   */
  count() {
    return this.#sessions.length;
  }

  /**
   * 指定IDのフリー対局セッションが存在するかを判定する。
   * @param {string} sessionId フリー対局セッションID
   * @returns {boolean} 存在すれば `true`
   */
  has(sessionId) {
    return this.#sessions.some((session) => session.id() === sessionId);
  }

  /**
   * 指定IDのフリー対局セッションを取得する。不在時は対象不在エラーを送出する。
   * @param {string} sessionId フリー対局セッションID
   * @returns {FreeSession} 該当フリー対局セッション
   */
  getById(sessionId) {
    const found = this.#sessions.find((session) => session.id() === sessionId);
    if (!found) {
      throw new Error(`指定されたフリー対局セッションが存在しない: ${String(sessionId)}`);
    }
    return found;
  }

  /**
   * 登録先頭のフリー対局セッションを返す（0件時は `null`）。
   * @returns {FreeSession|null} 先頭セッションまたは `null`
   */
  firstOrNull() {
    return this.#sessions.length > 0 ? this.#sessions[0] : null;
  }

  /**
   * フリー対局セッションを一覧へ追加する。ID重複時はエラーを送出する。
   * @param {FreeSession|object} candidate 追加するフリー対局セッション
   * @returns {FreeSession} 追加されたフリー対局セッション
   */
  add(candidate) {
    const session = candidate instanceof FreeSession ? candidate : new FreeSession(candidate);
    if (this.has(session.id())) {
      throw new Error(`フリー対局セッションIDが重複している: ${session.id()}`);
    }
    this.#sessions.push(session);
    return session;
  }

  /**
   * 同一IDの既存フリー対局セッションを同じ登録順位置で差し替える。
   * 対象が存在しない場合はエラーを送出する。
   * @param {FreeSession|object} candidate 差し替え後のフリー対局セッション
   * @returns {FreeSession} 差し替えられたフリー対局セッション
   */
  replace(candidate) {
    const session = candidate instanceof FreeSession ? candidate : new FreeSession(candidate);
    const index = this.#sessions.findIndex((existing) => existing.id() === session.id());
    if (index === -1) {
      throw new Error(`上書き対象のフリー対局セッションが存在しない: ${session.id()}`);
    }
    this.#sessions[index] = session;
    return session;
  }

  /**
   * 指定IDのフリー対局セッションと配下フリー半荘を削除する。不在時はエラーを送出する。
   * @param {string} sessionId 削除対象のフリー対局セッションID
   */
  remove(sessionId) {
    const index = this.#sessions.findIndex((session) => session.id() === sessionId);
    if (index === -1) {
      throw new Error(`削除対象のフリー対局セッションが存在しない: ${String(sessionId)}`);
    }
    this.#sessions.splice(index, 1);
  }

  /**
   * 指定IDのフリー半荘がいずれかのフリー対局セッション（除外指定セッションを除く）に存在するかを判定する。
   * 全フリー対局横断でのフリー半荘ID一意性チェックおよびインポート時の衝突回避に用いる。
   * @param {string} gameId フリー半荘ID
   * @param {string|Set<string>|null} [excludeSessionId=null] 判定から除外するセッションIDまたは集合
   * @returns {boolean} 同一フリー半荘IDが存在すれば `true`
   */
  hasFreeGameId(gameId, excludeSessionId = null) {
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
   * 指定フリー計算ルールがいずれかのフリー対局セッションから参照されているかを判定する。
   * フリー計算ルール台帳の削除保護チェック（`RULE-FREE-002`）に用いる。
   * @param {string} freeRuleId フリー計算ルールID
   * @returns {boolean} 参照されていれば `true`
   */
  isRuleReferenced(freeRuleId) {
    return this.#sessions.some((session) => session.freeRuleId() === freeRuleId);
  }

  /**
   * 対局日の新しい日付順・同日は新しい登録順で整列した新しいフリー対局セッション一覧を返す。
   * @returns {FreeSessionList} 日付降順・同日新登録順のフリー対局セッション一覧
   */
  sortByDateDesc() {
    const ordered = this.#sessions
      .map((session, regIdx) => ({ session, regIdx }))
      .sort((a, b) => {
        const dateCmp = b.session.gameDate().compareTo(a.session.gameDate());
        return dateCmp !== 0 ? dateCmp : b.regIdx - a.regIdx;
      })
      .map((item) => item.session);
    return new FreeSessionList(ordered);
  }

  /**
   * 直近のフリー対局（対局日降順・同日新登録順の先頭）が適用したフリー計算ルールIDを返す（0件時は `null`）。
   * 新規フリー対局作成時のフリー用ルール初期候補解決（`RULE-FREE-003`）に用いる。
   * @returns {string|null} 直近フリー対局のフリー計算ルールIDまたは `null`
   */
  latestFreeRuleIdOrNull() {
    const latest = this.sortByDateDesc().firstOrNull();
    return latest !== null ? latest.freeRuleId() : null;
  }

  /**
   * 卓人数・期間区分・適用フリー計算ルールの条件すべてを満たすフリー対局セッション一覧を登録順を維持して抽出する。
   * 未定義の卓人数区分、不正期間区分、期間指定の開始日・終了日逆転、不正日付、存在しないフリー計算ルールID、および卓人数と不一致のルールID指定は入力検証エラーを送出する。
   * @param {{
   *   tablePlayerCount?: 'all'|4|3,
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null,
   *   freeRuleId?: string|null,
   *   referenceDate?: string|Date|GameDate
   * }} [criteria] 絞り込み条件
   * @param {{ freeRules: FreeRuleList }} [catalog] 参照整合性検証用のフリー計算ルール台帳
   * @returns {FreeSessionList} 条件を満たすフリー対局セッション一覧
   */
  filter(criteria = {}, catalog = {}) {
    if (criteria === null || typeof criteria !== 'object' || Array.isArray(criteria)) {
      throw new Error('フリー対局の絞り込み条件はオブジェクトである必要がある');
    }
    if (catalog === null || typeof catalog !== 'object' || Array.isArray(catalog)) {
      throw new Error('絞り込み検証用の台帳指定はオブジェクトである必要がある');
    }
    const { freeRules } = catalog;
    if (!(freeRules instanceof FreeRuleList)) {
      throw new Error('絞り込み検証には FreeRuleList インスタンスが必須である');
    }

    const {
      tablePlayerCount = 'all',
      period = 'all',
      startDate = null,
      endDate = null,
      freeRuleId = null,
      referenceDate = new Date(),
    } = criteria;

    /** @type {4|3|null} */
    let targetTableSize = null;
    if (tablePlayerCount !== 'all') {
      if (
        typeof tablePlayerCount !== 'number' ||
        !Number.isSafeInteger(tablePlayerCount) ||
        (tablePlayerCount !== 4 && tablePlayerCount !== 3)
      ) {
        throw new Error(`未定義のフリー卓人数区分である: ${String(tablePlayerCount)}`);
      }
      targetTableSize = tablePlayerCount;
    }

    const baseDate = new GameDate(referenceDate);
    const range = baseDate.resolvePeriodRange({ period, startDate, endDate });

    let targetRuleId = null;
    if (freeRuleId !== null && freeRuleId !== undefined && freeRuleId !== '') {
      if (typeof freeRuleId !== 'string' || freeRuleId.trim().length === 0) {
        throw new Error(`絞り込み対象のフリー計算ルールIDが不正である: ${String(freeRuleId)}`);
      }
      const foundRule = freeRules.getById(freeRuleId.trim());
      if (targetTableSize !== null && foundRule.tablePlayerCount() !== targetTableSize) {
        throw new Error(
          `選択中のフリー卓人数とフリー計算ルールの卓人数が一致しない: 卓人数=${targetTableSize}人, ルール=${foundRule.tablePlayerCount()}人`
        );
      }
      targetRuleId = foundRule.id();
    }

    const matched = this.#sessions.filter((session) => {
      if (targetTableSize !== null && session.tablePlayerCount() !== targetTableSize) {
        return false;
      }
      if (!session.gameDate().isWithinRange(range.startDate, range.endDate)) {
        return false;
      }
      if (targetRuleId !== null && session.freeRuleId() !== targetRuleId) {
        return false;
      }
      return true;
    });

    return new FreeSessionList(matched);
  }

  /**
   * 永続化およびJSON出力用に全フリー対局セッション分の2論理データストアレコードを集約して返す。
   * @returns {{
   *   freeSessions: Array<object>,
   *   freeGames: Array<object>
   * }} 集約ストアレコード束
   */
  toStoreRecords() {
    const freeSessions = [];
    const freeGames = [];
    for (const session of this.#sessions) {
      const bundle = session.toStoreRecords();
      freeSessions.push(bundle.freeSessionRecord);
      freeGames.push(...bundle.freeGameRecords);
    }
    return {
      freeSessions,
      freeGames,
    };
  }
}
