import { FreeRule } from './FreeRule.js';
import { FreeRuleList } from './FreeRuleList.js';
import { FreeSession } from './FreeSession.js';
import { FreeSessionImportPlan } from './FreeSessionImportPlan.js';
import { GameSession } from './GameSession.js';
import { PlayerList } from './PlayerList.js';
import { ScoringRule } from './ScoringRule.js';
import { ScoringRuleList } from './ScoringRuleList.js';
import { SessionImportPlan } from './SessionImportPlan.js';

/**
 * 複数対局セッション（バックアップJSONからのマージまたは複数JSONファイルの同時選択・セットおよびフリー混在可）の一括検証結果と解決計画を保持する結果クラスである。
 * 選択ファイル順・各ファイル内の対局配列順で検証済み対局群を保持し、衝突解決方式（`add` / `skip` / `overwrite` / `duplicate`）に応じた実取込対象のプレイヤー・計算ルール・フリー計算ルール・セットおよびフリー対局セッションと重複回避済みIDの再構築を一元的に担う。
 */
export class BatchSessionImportPlan {
  /** @type {'backup'|'files'} */
  #sourceKind;
  /** @type {number} */
  #fileCount;
  /** @type {Array<{ session: GameSession, sourcePlayers: PlayerList, sourceRule: ScoringRule|null, existingConflictSession: GameSession|null }>} */
  #entries;
  /** @type {Array<{ session: FreeSession, sourceFreeRule: FreeRule, existingConflictSession: FreeSession|null }>} */
  #freeEntries;
  /** @type {PlayerList} */
  #existingPlayers;
  /** @type {ScoringRuleList} */
  #existingRules;
  /** @type {FreeRuleList} */
  #existingFreeRules;
  /** @type {(kind: 'player'|'rule'|'session'|'game'|'freeRule'|'freeSession'|'freeGame', options?: object) => string} */
  #allocateUniqueId;
  /** @type {((prefix: string) => string)|null} */
  #idGenerator;
  /** @type {number} */
  #totalGameCount;
  /** @type {number} */
  #conflictSessionCount;

  /**
   * 検証済み複数対局（セット対局およびフリー対局）の抽出結果と現行台帳スナップショットを受け取り、一括マージ計画オブジェクトを生成する。
   * 引数の型・整合性およびバッチ内対局セッションIDの一意性を検証し、外部からの不変参照を保証する。
   * @param {{
   *   sourceKind: 'backup'|'files',
   *   fileCount: number,
   *   entries?: Array<{
   *     session: GameSession,
   *     sourcePlayers: PlayerList,
   *     sourceRule: ScoringRule|null,
   *     existingConflictSession?: GameSession|null
   *   }>,
   *   freeEntries?: Array<{
   *     session: FreeSession,
   *     sourceFreeRule: FreeRule,
   *     existingConflictSession?: FreeSession|null
   *   }>,
   *   existingPlayers: PlayerList,
   *   existingRules: ScoringRuleList,
   *   existingFreeRules?: FreeRuleList,
   *   allocateUniqueId: (kind: 'player'|'rule'|'session'|'game'|'freeRule'|'freeSession'|'freeGame', options?: object) => string,
   *   idGenerator?: ((prefix: string) => string)|null
   * }} params 一括マージ計画パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('複数対局インポート計画パラメータが必須である');
    }
    const {
      sourceKind,
      fileCount,
      entries = [],
      freeEntries = [],
      existingPlayers,
      existingRules,
      existingFreeRules = new FreeRuleList(),
      allocateUniqueId,
      idGenerator = null,
    } = params;

    if (sourceKind !== 'backup' && sourceKind !== 'files') {
      throw new Error(`未定義の複数対局インポート元種別である: ${String(sourceKind)}`);
    }
    if (typeof fileCount !== 'number' || !Number.isSafeInteger(fileCount) || fileCount < 1) {
      throw new Error(`インポート対象ファイル数が不正である: ${String(fileCount)}`);
    }
    if (!Array.isArray(entries)) {
      throw new Error('検証済み対局一覧は配列である必要がある');
    }
    if (!Array.isArray(freeEntries)) {
      throw new Error('検証済みフリー対局一覧は配列である必要がある');
    }
    if (!(existingPlayers instanceof PlayerList)) {
      throw new Error('既存プレイヤー台帳は PlayerList インスタンスである必要がある');
    }
    if (!(existingRules instanceof ScoringRuleList)) {
      throw new Error('既存計算ルール台帳は ScoringRuleList インスタンスである必要がある');
    }
    if (!(existingFreeRules instanceof FreeRuleList)) {
      throw new Error('既存フリー計算ルール台帳は FreeRuleList インスタンスである必要がある');
    }
    if (typeof allocateUniqueId !== 'function') {
      throw new Error('一意ID採番関数が必須である');
    }
    if (idGenerator !== null && typeof idGenerator !== 'function') {
      throw new Error('ID採番関数は関数または null である必要がある');
    }

    const seenSourceSessionIds = new Set();
    let totalGameCount = 0;
    let conflictSessionCount = 0;
    const frozenEntries = entries.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error('複数対局インポート計画の対局要素が不正である');
      }
      const {
        session,
        sourcePlayers,
        sourceRule = null,
        existingConflictSession = null,
      } = entry;
      if (!(session instanceof GameSession)) {
        throw new Error('検証済み対局セッションは GameSession インスタンスである必要がある');
      }
      if (!(sourcePlayers instanceof PlayerList)) {
        throw new Error('元対局のプレイヤー一覧は PlayerList インスタンスである必要がある');
      }
      if (session.isPointInput()) {
        if (sourceRule !== null) {
          throw new Error('ポイント入力の対局に計算ルールは設定できない');
        }
      } else {
        if (!(sourceRule instanceof ScoringRule)) {
          throw new Error('素点入力の対局には計算ルール ScoringRule が必須である');
        }
        if (!sourceRule.gameFormat().equals(session.gameFormat())) {
          throw new Error('素点入力の対局と計算ルールの対局形式が一致しない');
        }
      }
      if (existingConflictSession !== null && !(existingConflictSession instanceof GameSession)) {
        throw new Error('衝突先の既存対局セッションは GameSession または null である必要がある');
      }
      if (seenSourceSessionIds.has(session.id())) {
        throw new Error(`選択されたファイル内に同一の対局セッションIDが重複している: ${session.id()}`);
      }
      seenSourceSessionIds.add(session.id());
      totalGameCount += session.gameCount();
      if (existingConflictSession !== null) {
        conflictSessionCount += 1;
      }
      return Object.freeze({
        session,
        sourcePlayers,
        sourceRule,
        existingConflictSession,
      });
    });

    const seenSourceFreeSessionIds = new Set();
    const frozenFreeEntries = freeEntries.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error('複数対局インポート計画のフリー対局要素が不正である');
      }
      const { session, sourceFreeRule, existingConflictSession = null } = entry;
      if (!(session instanceof FreeSession)) {
        throw new Error('検証済みフリー対局セッションは FreeSession インスタンスである必要がある');
      }
      if (!(sourceFreeRule instanceof FreeRule)) {
        throw new Error('フリー対局にはフリー計算ルール FreeRule が必須である');
      }
      if (existingConflictSession !== null && !(existingConflictSession instanceof FreeSession)) {
        throw new Error('衝突先の既存フリー対局セッションは FreeSession または null である必要がある');
      }
      if (seenSourceFreeSessionIds.has(session.id())) {
        throw new Error(`選択されたファイル内に同一のフリー対局セッションIDが重複している: ${session.id()}`);
      }
      seenSourceFreeSessionIds.add(session.id());
      totalGameCount += session.gameCount();
      if (existingConflictSession !== null) {
        conflictSessionCount += 1;
      }
      return Object.freeze({
        session,
        sourceFreeRule,
        existingConflictSession,
      });
    });

    this.#sourceKind = sourceKind;
    this.#fileCount = fileCount;
    this.#entries = frozenEntries;
    this.#freeEntries = frozenFreeEntries;
    this.#existingPlayers = existingPlayers;
    this.#existingRules = existingRules;
    this.#existingFreeRules = existingFreeRules;
    this.#allocateUniqueId = allocateUniqueId;
    this.#idGenerator = idGenerator;
    this.#totalGameCount = totalGameCount;
    this.#conflictSessionCount = conflictSessionCount;
    Object.freeze(this);
  }

  /**
   * 複数対局インポートの入力元種別（`backup`: 単一バックアップJSON / `files`: 複数ファイル同時選択）を返す。
   * @returns {'backup'|'files'} 入力元種別
   */
  sourceKind() {
    return this.#sourceKind;
  }

  /**
   * 検証対象として読み込んだJSONファイル件数を返す。
   * @returns {number} 入力ファイル件数
   */
  fileCount() {
    return this.#fileCount;
  }

  /**
   * 選択ファイル群から抽出された総対局セッション件数（セット＋フリー合算）を返す。
   * @returns {number} 抽出総対局件数
   */
  totalSessionCount() {
    return this.#entries.length + this.#freeEntries.length;
  }

  /**
   * 選択ファイル群から抽出されたセット対局セッション件数を返す。
   * @returns {number} セット対局件数
   */
  setSessionCount() {
    return this.#entries.length;
  }

  /**
   * 選択ファイル群から抽出されたフリー対局セッション件数を返す。
   * @returns {number} フリー対局件数
   */
  freeSessionCount() {
    return this.#freeEntries.length;
  }

  /**
   * 抽出された全対局セッション（セット＋フリー）に含まれる合計半荘数を返す。
   * @returns {number} 抽出合計半荘数
   */
  totalGameCount() {
    return this.#totalGameCount;
  }

  /**
   * 端末内の既存対局一覧と同一IDが衝突している対局件数（セット＋フリー合算）を返す。
   * @returns {number} 衝突対局件数
   */
  conflictSessionCount() {
    return this.#conflictSessionCount;
  }

  /**
   * 既存対局IDと衝突しない新規対局件数（セット＋フリー合算）を返す。
   * @returns {number} 新規対局件数
   */
  newSessionCount() {
    return this.totalSessionCount() - this.#conflictSessionCount;
  }

  /**
   * 既存対局IDと衝突する対局が1件以上存在するかを返す。
   * @returns {boolean} 衝突対局が1件以上あれば `true`
   */
  hasAnyConflict() {
    return this.#conflictSessionCount > 0;
  }

  /**
   * マージ対象の対局（セットまたはフリー）が1件以上存在し、マージ実行可能であるかを返す。
   * @returns {boolean} 対局が1件以上あれば `true`
   */
  canMerge() {
    return this.totalSessionCount() > 0;
  }

  /**
   * 既存対局と同一IDで衝突する対局の概要一覧をバッチ内出現順で走査する反復子を返す。
   * @returns {Iterator<{ sessionKind: 'set'|'free', sessionId: string, date: string, gameCount: number, existingDate: string, existingGameCount: number }>} 衝突概要反復子
   */
  conflictSummariesIterable() {
    const summaries = [];
    for (const entry of this.#entries) {
      if (entry.existingConflictSession !== null) {
        summaries.push(
          Object.freeze({
            sessionKind: 'set',
            sessionId: entry.session.id(),
            date: entry.session.date(),
            gameCount: entry.session.gameCount(),
            existingDate: entry.existingConflictSession.date(),
            existingGameCount: entry.existingConflictSession.gameCount(),
          })
        );
      }
    }
    for (const entry of this.#freeEntries) {
      if (entry.existingConflictSession !== null) {
        summaries.push(
          Object.freeze({
            sessionKind: 'free',
            sessionId: entry.session.id(),
            date: entry.session.date(),
            gameCount: entry.session.gameCount(),
            existingDate: entry.existingConflictSession.date(),
            existingGameCount: entry.existingConflictSession.gameCount(),
          })
        );
      }
    }
    return summaries[Symbol.iterator]();
  }

  /**
   * 指定された衝突解決方式に基づき、実取込対象対局のみからプレイヤー・計算ルール・フリー計算ルール・対局ID・半荘IDの解決内訳と再構築実行関数を算出して返す。
   * @param {'add'|'skip'|'overwrite'|'duplicate'|null} [conflictMode=null] 衝突解決方式
   * @returns {{
   *   conflictMode: 'add'|'skip'|'overwrite'|'duplicate',
   *   targetSessionCount: number,
   *   targetSetSessionCount: number,
   *   targetFreeSessionCount: number,
   *   targetGameCount: number,
   *   addedCount: number,
   *   overwrittenCount: number,
   *   duplicatedCount: number,
   *   skippedCount: number,
   *   matchedPlayerNames: string[],
   *   newPlayerSpecs: Array<{ id: string, name: string }>,
   *   matchedRuleNames: string[],
   *   newRuleCandidates: ScoringRule[],
   *   matchedFreeRuleNames: string[],
   *   newFreeRuleCandidates: FreeRule[],
   *   buildTargetSessions: () => Array<{ action: 'add'|'overwrite'|'duplicate', targetSessionId: string, ruleId: string|null, session: GameSession }>,
   *   buildTargetFreeSessions: () => Array<{ action: 'add'|'overwrite'|'duplicate', targetSessionId: string, freeRuleId: string, session: FreeSession }>
   * }} 衝突解決方式ごとの解決結果
   */
  resolveForMode(conflictMode = null) {
    /** @type {'add'|'skip'|'overwrite'|'duplicate'} */
    let normalizedMode;
    if (this.hasAnyConflict()) {
      if (conflictMode !== 'skip' && conflictMode !== 'overwrite' && conflictMode !== 'duplicate') {
        throw new Error(
          `同一対局IDが既に存在するため、衝突解決方式（skip / overwrite / duplicate）の指定が必須である: ${String(conflictMode)}`
        );
      }
      normalizedMode = conflictMode;
    } else {
      if (conflictMode !== null && conflictMode !== undefined && conflictMode !== 'add') {
        throw new Error(`衝突なしの一括マージに対して未定義の衝突解決方式が指定された: ${String(conflictMode)}`);
      }
      normalizedMode = 'add';
    }

    /** @type {Map<string, string>} 既存一致プレイヤー（id -> name、出現順） */
    const matchedPlayerNamesById = new Map();
    /** @type {Map<string, { id: string, name: string }>} バッチ内新規プレイヤー（正規化名 -> spec、出現順） */
    const newPlayerByName = new Map();
    const reservedPlayerIds = new Set();

    /** @type {Map<string, string>} 既存一致セット計算ルール（id -> name、出現順） */
    const matchedRuleNamesById = new Map();
    /** @type {ScoringRule[]} バッチ内新規カスタム計算ルール候補（出現順） */
    const newRuleCandidates = [];
    const newRuleLookup = new ScoringRuleList();
    const reservedRuleIds = new Set();

    /** @type {Map<string, string>} 既存一致フリー計算ルール（id -> name、出現順） */
    const matchedFreeRuleNamesById = new Map();
    /** @type {FreeRule[]} バッチ内新規フリー計算ルール候補（出現順） */
    const newFreeRuleCandidates = [];
    const newFreeRuleLookup = new FreeRuleList();
    const reservedFreeRuleIds = new Set();

    /** @type {Set<string>} バッチ内の全元セット対局IDおよび重複追加採番済み対局IDの予約集合 */
    const reservedSessionIds = new Set(this.#entries.map((entry) => entry.session.id()));
    /** @type {Set<string>} 上書き対象となる既存セットセッションID集合 */
    const overwrittenSessionIds = new Set();

    /** @type {Set<string>} バッチ内の全元フリー対局IDおよび重複追加採番済みフリー対局IDの予約集合 */
    const reservedFreeSessionIds = new Set(this.#freeEntries.map((entry) => entry.session.id()));
    /** @type {Set<string>} 上書き対象となる既存フリーセッションID集合 */
    const overwrittenFreeSessionIds = new Set();

    let addedCount = 0;
    let overwrittenCount = 0;
    let duplicatedCount = 0;
    let skippedCount = 0;
    let targetGameCount = 0;

    /** @type {Array<{ action: 'add'|'overwrite'|'duplicate', targetSessionId: string, ruleId: string|null, sessionPlan: SessionImportPlan }>} */
    const resolvedSessionItems = [];

    for (const entry of this.#entries) {
      const isConflict = entry.existingConflictSession !== null;
      if (isConflict && normalizedMode === 'skip') {
        skippedCount += 1;
        continue;
      }

      /** @type {'add'|'overwrite'|'duplicate'} */
      let action = 'add';
      let targetSessionId = entry.session.id();
      if (isConflict && normalizedMode === 'overwrite') {
        action = 'overwrite';
        overwrittenCount += 1;
        overwrittenSessionIds.add(targetSessionId);
      } else if (isConflict && normalizedMode === 'duplicate') {
        action = 'duplicate';
        duplicatedCount += 1;
        targetSessionId = this.#allocateUniqueId('session', {
          forceRegenerate: true,
          reservedIds: reservedSessionIds,
          idGenerator: this.#idGenerator,
        });
        reservedSessionIds.add(targetSessionId);
      } else {
        addedCount += 1;
      }

      const itemMatchedPlayers = [];
      const itemNewPlayers = [];
      for (const srcPid of entry.session.participantIdsIterable()) {
        const srcPlayer = entry.sourcePlayers.getById(srcPid);
        const trimmedName = srcPlayer.name();
        const existingPlayer = this.#existingPlayers.findByName(trimmedName);
        if (existingPlayer !== null) {
          matchedPlayerNamesById.set(existingPlayer.id(), existingPlayer.name());
          itemMatchedPlayers.push({
            sourceId: srcPlayer.id(),
            resolvedId: existingPlayer.id(),
            name: existingPlayer.name(),
          });
        } else if (newPlayerByName.has(trimmedName)) {
          const batchNew = newPlayerByName.get(trimmedName);
          itemMatchedPlayers.push({
            sourceId: srcPlayer.id(),
            resolvedId: batchNew.id,
            name: batchNew.name,
          });
        } else {
          const resolvedId = this.#allocateUniqueId('player', {
            preferredId: srcPlayer.id(),
            reservedIds: reservedPlayerIds,
            idGenerator: this.#idGenerator,
          });
          reservedPlayerIds.add(resolvedId);
          const spec = Object.freeze({ id: resolvedId, name: trimmedName });
          newPlayerByName.set(trimmedName, spec);
          itemNewPlayers.push({
            sourceId: srcPlayer.id(),
            resolvedId,
            name: trimmedName,
          });
        }
      }

      /** @type {'none'|'existing'|'new'} */
      let ruleAction = 'none';
      /** @type {string|null} */
      let resolvedRuleId = null;
      /** @type {string|null} */
      let resolvedRuleName = null;
      /** @type {ScoringRule|null} */
      let newRuleCandidate = null;
      if (entry.sourceRule !== null) {
        const existingRule = this.#existingRules.findMatchingRule(entry.sourceRule);
        if (existingRule !== null) {
          ruleAction = 'existing';
          resolvedRuleId = existingRule.id();
          resolvedRuleName = existingRule.name();
          matchedRuleNamesById.set(existingRule.id(), existingRule.name());
        } else {
          const batchNewRule = newRuleLookup.findMatchingRule(entry.sourceRule);
          if (batchNewRule !== null) {
            ruleAction = 'existing';
            resolvedRuleId = batchNewRule.id();
            resolvedRuleName = batchNewRule.name();
          } else {
            ruleAction = 'new';
            resolvedRuleId = this.#allocateUniqueId('rule', {
              preferredId: entry.sourceRule.id(),
              reservedIds: reservedRuleIds,
              idGenerator: this.#idGenerator,
            });
            reservedRuleIds.add(resolvedRuleId);
            resolvedRuleName = entry.sourceRule.name();
            newRuleCandidate = new ScoringRule({
              ...entry.sourceRule.toRecord(),
              id: resolvedRuleId,
              isPreset: false,
            });
            newRuleCandidates.push(newRuleCandidate);
            newRuleLookup.add(newRuleCandidate);
          }
        }
      }

      const sessionPlan = new SessionImportPlan({
        validatedSourceSession: entry.session,
        matchedPlayers: itemMatchedPlayers,
        newPlayers: itemNewPlayers,
        ruleAction,
        resolvedRuleId,
        resolvedRuleName,
        newRuleCandidate,
        existingConflictSession: entry.existingConflictSession,
      });

      targetGameCount += entry.session.gameCount();
      resolvedSessionItems.push({
        action,
        targetSessionId,
        ruleId: resolvedRuleId,
        sessionPlan,
      });
    }

    /** @type {Array<{ action: 'add'|'overwrite'|'duplicate', targetSessionId: string, freeRuleId: string, freeSessionPlan: FreeSessionImportPlan }>} */
    const resolvedFreeSessionItems = [];

    for (const entry of this.#freeEntries) {
      const isConflict = entry.existingConflictSession !== null;
      if (isConflict && normalizedMode === 'skip') {
        skippedCount += 1;
        continue;
      }

      /** @type {'add'|'overwrite'|'duplicate'} */
      let action = 'add';
      let targetSessionId = entry.session.id();
      if (isConflict && normalizedMode === 'overwrite') {
        action = 'overwrite';
        overwrittenCount += 1;
        overwrittenFreeSessionIds.add(targetSessionId);
      } else if (isConflict && normalizedMode === 'duplicate') {
        action = 'duplicate';
        duplicatedCount += 1;
        targetSessionId = this.#allocateUniqueId('freeSession', {
          forceRegenerate: true,
          reservedIds: reservedFreeSessionIds,
          idGenerator: this.#idGenerator,
        });
        reservedFreeSessionIds.add(targetSessionId);
      } else {
        addedCount += 1;
      }

      /** @type {'existing'|'new'} */
      let ruleAction;
      /** @type {string} */
      let resolvedFreeRuleId;
      /** @type {string} */
      let resolvedFreeRuleName;
      /** @type {FreeRule|null} */
      let newFreeRuleCandidate = null;

      const existingFreeRule = this.#existingFreeRules.findMatchingRule(entry.sourceFreeRule);
      if (existingFreeRule !== null) {
        ruleAction = 'existing';
        resolvedFreeRuleId = existingFreeRule.id();
        resolvedFreeRuleName = existingFreeRule.name();
        matchedFreeRuleNamesById.set(existingFreeRule.id(), existingFreeRule.name());
      } else {
        const batchNewFreeRule = newFreeRuleLookup.findMatchingRule(entry.sourceFreeRule);
        if (batchNewFreeRule !== null) {
          ruleAction = 'existing';
          resolvedFreeRuleId = batchNewFreeRule.id();
          resolvedFreeRuleName = batchNewFreeRule.name();
        } else {
          ruleAction = 'new';
          resolvedFreeRuleId = this.#allocateUniqueId('freeRule', {
            preferredId: entry.sourceFreeRule.id(),
            reservedIds: reservedFreeRuleIds,
            idGenerator: this.#idGenerator,
          });
          reservedFreeRuleIds.add(resolvedFreeRuleId);
          resolvedFreeRuleName = entry.sourceFreeRule.name();
          newFreeRuleCandidate = new FreeRule({
            ...entry.sourceFreeRule.toRecord(),
            id: resolvedFreeRuleId,
            isPreset: false,
          });
          newFreeRuleCandidates.push(newFreeRuleCandidate);
          newFreeRuleLookup.add(newFreeRuleCandidate);
        }
      }

      const freeSessionPlan = new FreeSessionImportPlan({
        validatedSourceSession: entry.session,
        ruleAction,
        resolvedRuleId: resolvedFreeRuleId,
        resolvedRuleName: resolvedFreeRuleName,
        newRuleCandidate: newFreeRuleCandidate,
        existingConflictSession: entry.existingConflictSession,
      });

      targetGameCount += entry.session.gameCount();
      resolvedFreeSessionItems.push({
        action,
        targetSessionId,
        freeRuleId: resolvedFreeRuleId,
        freeSessionPlan,
      });
    }

    const allocateUniqueId = this.#allocateUniqueId;
    const idGenerator = this.#idGenerator;

    const buildTargetSessions = () => {
      const allocatedGameIds = new Set();
      const excludeSessionIds = overwrittenSessionIds.size > 0 ? overwrittenSessionIds : null;
      return resolvedSessionItems.map((item) => {
        const forceRegenerateGames = item.action === 'duplicate';
        const builtSession = item.sessionPlan.buildTargetSession({
          targetSessionId: item.targetSessionId,
          allocateHalfGameId: (srcGameId) => {
            const nextId = allocateUniqueId('game', {
              preferredId: srcGameId,
              forceRegenerate: forceRegenerateGames,
              excludeSessionId: excludeSessionIds,
              reservedIds: allocatedGameIds,
              idGenerator,
            });
            allocatedGameIds.add(nextId);
            return nextId;
          },
        });
        return Object.freeze({
          action: item.action,
          targetSessionId: item.targetSessionId,
          ruleId: item.ruleId,
          session: builtSession,
        });
      });
    };

    const buildTargetFreeSessions = () => {
      const allocatedFreeGameIds = new Set();
      const excludeFreeSessionIds =
        overwrittenFreeSessionIds.size > 0 ? overwrittenFreeSessionIds : null;
      return resolvedFreeSessionItems.map((item) => {
        const forceRegenerateGames = item.action === 'duplicate';
        const builtSession = item.freeSessionPlan.buildTargetSession({
          targetSessionId: item.targetSessionId,
          allocateFreeGameId: (srcGameId) => {
            const nextId = allocateUniqueId('freeGame', {
              preferredId: srcGameId,
              forceRegenerate: forceRegenerateGames,
              excludeSessionId: excludeFreeSessionIds,
              reservedIds: allocatedFreeGameIds,
              idGenerator,
            });
            allocatedFreeGameIds.add(nextId);
            return nextId;
          },
        });
        return Object.freeze({
          action: item.action,
          targetSessionId: item.targetSessionId,
          freeRuleId: item.freeRuleId,
          session: builtSession,
        });
      });
    };

    return Object.freeze({
      conflictMode: normalizedMode,
      targetSessionCount: resolvedSessionItems.length + resolvedFreeSessionItems.length,
      targetSetSessionCount: resolvedSessionItems.length,
      targetFreeSessionCount: resolvedFreeSessionItems.length,
      targetGameCount,
      addedCount,
      overwrittenCount,
      duplicatedCount,
      skippedCount,
      matchedPlayerNames: Object.freeze([...matchedPlayerNamesById.values()]),
      newPlayerSpecs: Object.freeze([...newPlayerByName.values()]),
      matchedRuleNames: Object.freeze([...matchedRuleNamesById.values()]),
      newRuleCandidates: Object.freeze([...newRuleCandidates]),
      matchedFreeRuleNames: Object.freeze([...matchedFreeRuleNamesById.values()]),
      newFreeRuleCandidates: Object.freeze([...newFreeRuleCandidates]),
      buildTargetSessions,
      buildTargetFreeSessions,
    });
  }
}
