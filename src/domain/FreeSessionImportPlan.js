import { FreeGame } from './FreeGame.js';
import { FreeRule } from './FreeRule.js';
import { FreeSession } from './FreeSession.js';

/**
 * 単一フリー対局JSON（`exportType: "free-session"`, `version: 1`）の検証結果と現行台帳への解決計画を保持する結果クラスである。
 * フリー計算ルールの自動紐付け／新規追加内訳・同一フリー対局ID衝突有無の参照、および全ID置換済みの取込用 `FreeSession` 再構築を担う（`RULE-FREE-008`）。
 */
export class FreeSessionImportPlan {
  /** @type {FreeSession} */
  #validatedSourceSession;
  /** @type {'existing'|'new'} */
  #ruleAction;
  /** @type {string} */
  #resolvedRuleId;
  /** @type {string} */
  #resolvedRuleName;
  /** @type {FreeRule|null} */
  #newRuleCandidate;
  /** @type {boolean} */
  #hasSessionIdConflict;
  /** @type {string|null} */
  #existingConflictSessionDate;
  /** @type {number|null} */
  #existingConflictGameCount;

  /**
   * 検証済みの元フリー対局セッションとフリー計算ルール・重複衝突の解決情報を保持して計画オブジェクトを生成する。
   * @param {{
   *   validatedSourceSession: FreeSession,
   *   ruleAction: 'existing'|'new',
   *   resolvedRuleId: string,
   *   resolvedRuleName: string,
   *   newRuleCandidate: FreeRule|null,
   *   existingConflictSession?: FreeSession|null
   * }} params 解決計画パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー対局インポート計画パラメータが必須である');
    }
    const {
      validatedSourceSession,
      ruleAction,
      resolvedRuleId,
      resolvedRuleName,
      newRuleCandidate = null,
      existingConflictSession = null,
    } = params;

    if (!(validatedSourceSession instanceof FreeSession)) {
      throw new Error('検証済み元フリー対局セッションは FreeSession インスタンスである必要がある');
    }
    if (ruleAction !== 'existing' && ruleAction !== 'new') {
      throw new Error(`未定義のフリー計算ルール解決区分である: ${String(ruleAction)}`);
    }
    if (typeof resolvedRuleId !== 'string' || resolvedRuleId.trim().length === 0) {
      throw new Error('解決先フリー計算ルールIDが必須である');
    }
    if (typeof resolvedRuleName !== 'string' || resolvedRuleName.trim().length === 0) {
      throw new Error('解決先フリー計算ルール名が必須である');
    }
    if (ruleAction === 'new') {
      if (!(newRuleCandidate instanceof FreeRule)) {
        throw new Error('新規追加するフリー計算ルール候補が必須である');
      }
      if (newRuleCandidate.id() !== resolvedRuleId.trim()) {
        throw new Error('新規追加するフリー計算ルール候補のIDが解決先ルールIDと一致しない');
      }
    } else if (newRuleCandidate !== null) {
      throw new Error('既存フリー計算ルール紐付け時に新規ルール候補は設定できない');
    }
    if (existingConflictSession !== null && !(existingConflictSession instanceof FreeSession)) {
      throw new Error('衝突先の既存フリー対局セッションは FreeSession または null である必要がある');
    }

    this.#validatedSourceSession = validatedSourceSession;
    this.#ruleAction = ruleAction;
    this.#resolvedRuleId = resolvedRuleId.trim();
    this.#resolvedRuleName = resolvedRuleName.trim();
    this.#newRuleCandidate = newRuleCandidate;
    this.#hasSessionIdConflict = existingConflictSession !== null;
    this.#existingConflictSessionDate = existingConflictSession ? existingConflictSession.date() : null;
    this.#existingConflictGameCount = existingConflictSession ? existingConflictSession.gameCount() : null;
    Object.freeze(this);
  }

  /**
   * 元のフリー対局セッションIDを返す。
   * @returns {string} 元のフリー対局セッションID
   */
  sourceSessionId() {
    return this.#validatedSourceSession.id();
  }

  /**
   * 取り込み対象フリー対局の対局日（`YYYY-MM-DD` 文字列）を返す。
   * @returns {string} 対局日文字列
   */
  date() {
    return this.#validatedSourceSession.date();
  }

  /**
   * 取り込み対象フリー対局のメモ文字列を返す。
   * @returns {string} メモ文字列
   */
  memo() {
    return this.#validatedSourceSession.memo();
  }

  /**
   * 取り込み対象フリー対局の卓人数（`4` または `3`）を返す。
   * @returns {4|3} 卓人数
   */
  tablePlayerCount() {
    return this.#validatedSourceSession.tablePlayerCount();
  }

  /**
   * 取り込み対象フリー対局の適用ルール名を返す。
   * @returns {string} 適用ルール名
   */
  appliedRuleName() {
    return this.#validatedSourceSession.appliedRuleName();
  }

  /**
   * 取り込み対象フリー対局に含まれる半荘数を返す。
   * @returns {number} 半荘数
   */
  gameCount() {
    return this.#validatedSourceSession.gameCount();
  }

  /**
   * フリー計算ルールの解決区分（`existing` または `new`）を返す。
   * @returns {'existing'|'new'} 解決区分
   */
  ruleAction() {
    return this.#ruleAction;
  }

  /**
   * 解決先のフリー計算ルールIDを返す。
   * @returns {string} 解決先フリー計算ルールID
   */
  resolvedRuleId() {
    return this.#resolvedRuleId;
  }

  /**
   * 解決先のフリー計算ルール名を返す。
   * @returns {string} 解決先フリー計算ルール名
   */
  resolvedRuleName() {
    return this.#resolvedRuleName;
  }

  /**
   * 新規追加予定のカスタムフリー計算ルール候補を返す（既存紐付け時は `null`）。
   * @returns {FreeRule|null} 新規フリー計算ルール候補または `null`
   */
  newRuleCandidate() {
    return this.#newRuleCandidate;
  }

  /**
   * 既存フリー対局一覧に同一IDの対局が存在するかを返す。
   * @returns {boolean} 同一IDが既存にあれば `true`
   */
  hasSessionIdConflict() {
    return this.#hasSessionIdConflict;
  }

  /**
   * 衝突先の既存フリー対局の対局日（`YYYY-MM-DD` 文字列）を返す（衝突なし時は `null`）。
   * @returns {string|null} 既存衝突対局の対局日または `null`
   */
  existingConflictSessionDate() {
    return this.#existingConflictSessionDate;
  }

  /**
   * 衝突先の既存フリー対局の半荘数を返す（衝突なし時は `null`）。
   * @returns {number|null} 既存衝突対局の半荘数または `null`
   */
  existingConflictGameCount() {
    return this.#existingConflictGameCount;
  }

  /**
   * 解決済みのフリー計算ルールID・対象セッションID・重複回避済みフリー半荘IDを適用した取込用 `FreeSession` を再構築して返す。
   * @param {{
   *   targetSessionId: string,
   *   allocateFreeGameId: (sourceGameId: string) => string
   * }} options 再構築オプション
   * @returns {FreeSession} 取込用の新しいフリー対局セッション
   */
  buildTargetSession(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('取込フリー対局セッションの再構築オプションが必須である');
    }
    const { targetSessionId, allocateFreeGameId } = options;
    if (typeof targetSessionId !== 'string' || targetSessionId.trim().length === 0) {
      throw new Error('取込先フリー対局セッションIDは非空文字列である必要がある');
    }
    if (typeof allocateFreeGameId !== 'function') {
      throw new Error('フリー半荘ID採番関数が必須である');
    }

    const src = this.#validatedSourceSession;
    const mappedGames = [];
    for (const game of src.gamesIterable()) {
      const nextGameId = allocateFreeGameId(game.id());
      mappedGames.push(
        new FreeGame({
          id: nextGameId,
          gameNumber: game.gameNumber(),
          tablePlayerCount: src.tablePlayerCount(),
          finishRank: game.finishRank(),
          point: game.point(),
        })
      );
    }

    return new FreeSession({
      id: targetSessionId.trim(),
      date: src.date(),
      freeRuleId: this.#resolvedRuleId,
      appliedRuleName: src.appliedRuleName(),
      tablePlayerCount: src.tablePlayerCount(),
      rate: src.rate(),
      chipPrice: src.chipPrice(),
      gameFee: src.gameFee(),
      topPrizeFee: src.topPrizeFee(),
      chipDelta: src.chipDelta(),
      manualTotalFee: src.manualTotalFee(),
      memo: src.memo(),
      games: mappedGames,
    });
  }
}
