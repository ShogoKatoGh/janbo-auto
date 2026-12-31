import { GameSession } from './GameSession.js';
import { PlayerList } from './PlayerList.js';
import { ScoringRule } from './ScoringRule.js';
import { ScoringRuleList } from './ScoringRuleList.js';
import { SessionImportPlan } from './SessionImportPlan.js';

/**
 * 複数対局セッション（バックアップJSONからのマージまたは複数JSONファイルの同時選択）の一括検証結果と解決計画を保持する結果クラスである。
 * 選択ファイル順・各ファイル内の対局配列順で検証済み対局群を保持し、衝突解決方式（`add` / `skip` / `overwrite` / `duplicate`）に応じた実取込対象のプレイヤー・計算ルール・対局セッションおよび重複回避済みIDの再構築を一元的に担う。
 */
export class BatchSessionImportPlan {
  /** @type {'backup'|'files'} */
  #sourceKind;
  /** @type {number} */
  #fileCount;
  /** @type {Array<{ session: GameSession, sourcePlayers: PlayerList, sourceRule: ScoringRule|null, existingConflictSession: GameSession|null }>} */
  #entries;
  /** @type {PlayerList} */
  #existingPlayers;
  /** @type {ScoringRuleList} */
  #existingRules;
  /** @type {(kind: 'player'|'rule'|'session'|'game', options?: object) => string} */
  #allocateUniqueId;
  /** @type {((prefix: string) => string)|null} */
  #idGenerator;
  /** @type {number} */
  #totalGameCount;
  /** @type {number} */
  #conflictSessionCount;

  /**
   * 検証済み複数対局の抽出結果と現行台帳スナップショットを受け取り、一括マージ計画オブジェクトを生成する。
   * 引数の型・整合性およびバッチ内対局セッションIDの一意性を検証し、外部からの不変参照を保証する。
   * @param {{
   *   sourceKind: 'backup'|'files',
   *   fileCount: number,
   *   entries: Array<{
   *     session: GameSession,
   *     sourcePlayers: PlayerList,
   *     sourceRule: ScoringRule|null,
   *     existingConflictSession?: GameSession|null
   *   }>,
   *   existingPlayers: PlayerList,
   *   existingRules: ScoringRuleList,
   *   allocateUniqueId: (kind: 'player'|'rule'|'session'|'game', options?: object) => string,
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
      entries,
      existingPlayers,
      existingRules,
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
    if (!(existingPlayers instanceof PlayerList)) {
      throw new Error('既存プレイヤー台帳は PlayerList インスタンスである必要がある');
    }
    if (!(existingRules instanceof ScoringRuleList)) {
      throw new Error('既存計算ルール台帳は ScoringRuleList インスタンスである必要がある');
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

    this.#sourceKind = sourceKind;
    this.#fileCount = fileCount;
    this.#entries = frozenEntries;
    this.#existingPlayers = existingPlayers;
    this.#existingRules = existingRules;
    this.#allocateUniqueId = allocateUniqueId;
    this.#idGenerator = idGenerator;
    this.#totalGameCount = totalGameCount;
    this.#conflictSessionCount = conflictSessionCount;
    Object.freeze(this);
  }

  /**
   * 複数対局インポートの入力元種別（`backup`: 単一バックアップJSON / `files`: 複数ファイル同時選択）を返す。
   * 確認モーダルの見出しおよび操作ボタン構成の切替に用いる。
   * @returns {'backup'|'files'} 入力元種別
   */
  sourceKind() {
    return this.#sourceKind;
  }

  /**
   * 検証対象として読み込んだJSONファイル件数を返す。
   * 確認モーダルの対象ファイル数表示に用いる。
   * @returns {number} 入力ファイル件数
   */
  fileCount() {
    return this.#fileCount;
  }

  /**
   * 選択ファイル群から抽出された総対局セッション件数を返す。
   * 確認モーダルの概要表示およびマージ可否判定に用いる。
   * @returns {number} 抽出総対局件数
   */
  totalSessionCount() {
    return this.#entries.length;
  }

  /**
   * 抽出された全対局セッションに含まれる合計半荘数を返す。
   * 確認モーダルの概要表示に用いる。
   * @returns {number} 抽出合計半荘数
   */
  totalGameCount() {
    return this.#totalGameCount;
  }

  /**
   * 端末内の既存対局セッション一覧と同一対局IDが衝突している対局件数を返す。
   * 確認モーダルの重複案内および衝突解決方式選択の表示判定に用いる。
   * @returns {number} 衝突対局件数
   */
  conflictSessionCount() {
    return this.#conflictSessionCount;
  }

  /**
   * 既存対局IDと衝突しない新規対局件数を返す。
   * 確認モーダルの内訳表示に用いる。
   * @returns {number} 新規対局件数
   */
  newSessionCount() {
    return this.#entries.length - this.#conflictSessionCount;
  }

  /**
   * 既存対局IDと衝突する対局が1件以上存在するかを返す。
   * 衝突解決方式の必須チェックおよびUI表示切替に用いる。
   * @returns {boolean} 衝突対局が1件以上あれば `true`
   */
  hasAnyConflict() {
    return this.#conflictSessionCount > 0;
  }

  /**
   * マージ対象の対局が1件以上存在し、マージ実行可能であるかを返す。
   * 単一バックアップJSONに対局が0件のときのマージボタン非活性判定および実行前検証に用いる。
   * @returns {boolean} 対局が1件以上あれば `true`
   */
  canMerge() {
    return this.#entries.length > 0;
  }

  /**
   * 既存対局と同一IDで衝突する対局の概要一覧をバッチ内出現順で走査する反復子を返す。
   * 確認モーダルでの重複一覧確認および検証テストに用いる。
   * @returns {Iterator<{ sessionId: string, date: string, gameCount: number, existingDate: string, existingGameCount: number }>} 衝突概要反復子
   */
  conflictSummariesIterable() {
    return this.#entries
      .filter((entry) => entry.existingConflictSession !== null)
      .map((entry) =>
        Object.freeze({
          sessionId: entry.session.id(),
          date: entry.session.date(),
          gameCount: entry.session.gameCount(),
          existingDate: entry.existingConflictSession.date(),
          existingGameCount: entry.existingConflictSession.gameCount(),
        })
      )[Symbol.iterator]();
  }

  /**
   * 指定された衝突解決方式（衝突あり時は `skip` / `overwrite` / `duplicate`、衝突なし時は `add` または未指定）に基づき、実取込対象対局のみからプレイヤー・計算ルール・対局ID・半荘IDの解決内訳と再構築実行関数を算出して返す。
   * 確認モーダルでの解決内訳プレビュー（衝突方式切替時の即時連動）と統合ストアでの一括マージ反映の双方で同一の解決規則を共用する。
   * @param {'add'|'skip'|'overwrite'|'duplicate'|null} [conflictMode=null] 衝突解決方式
   * @returns {{
   *   conflictMode: 'add'|'skip'|'overwrite'|'duplicate',
   *   targetSessionCount: number,
   *   targetGameCount: number,
   *   addedCount: number,
   *   overwrittenCount: number,
   *   duplicatedCount: number,
   *   skippedCount: number,
   *   matchedPlayerNames: string[],
   *   newPlayerSpecs: Array<{ id: string, name: string }>,
   *   matchedRuleNames: string[],
   *   newRuleCandidates: ScoringRule[],
   *   buildTargetSessions: () => Array<{ action: 'add'|'overwrite'|'duplicate', targetSessionId: string, ruleId: string|null, session: GameSession }>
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

    /** @type {Map<string, string>} 既存一致ルール（id -> name、出現順） */
    const matchedRuleNamesById = new Map();
    /** @type {ScoringRule[]} バッチ内新規カスタムルール候補（出現順） */
    const newRuleCandidates = [];
    const newRuleLookup = new ScoringRuleList();
    const reservedRuleIds = new Set();

    /** @type {Set<string>} バッチ内の全元対局IDおよび重複追加採番済み対局IDの予約集合 */
    const reservedSessionIds = new Set(this.#entries.map((entry) => entry.session.id()));
    /** @type {Set<string>} 上書き対象となる既存セッションID集合 */
    const overwrittenSessionIds = new Set();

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

    return Object.freeze({
      conflictMode: normalizedMode,
      targetSessionCount: resolvedSessionItems.length,
      targetGameCount,
      addedCount,
      overwrittenCount,
      duplicatedCount,
      skippedCount,
      matchedPlayerNames: Object.freeze([...matchedPlayerNamesById.values()]),
      newPlayerSpecs: Object.freeze([...newPlayerByName.values()]),
      matchedRuleNames: Object.freeze([...matchedRuleNamesById.values()]),
      newRuleCandidates: Object.freeze([...newRuleCandidates]),
      buildTargetSessions,
    });
  }
}
