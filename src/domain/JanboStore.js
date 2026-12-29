import { GameDate } from './GameDate.js';
import { GameSession } from './GameSession.js';
import { GameSessionList } from './GameSessionList.js';
import { HalfGame } from './HalfGame.js';
import { HalfGameEntry } from './HalfGameEntry.js';
import { PlayerList } from './PlayerList.js';
import { PlayerCareerDetail } from './PlayerCareerDetail.js';
import { PlayerRankingList } from './PlayerRankingList.js';
import { ScoringRule } from './ScoringRule.js';
import { ScoringRuleList } from './ScoringRuleList.js';
import { SettlementCategory } from './SettlementCategory.js';
import { TransferItem } from './TransferItem.js';

/**
 * 雀簿Autoの7つの論理データストアと永続化・バックアップ復元を統合管理するルートストアである。
 * ローカルストレージ読込・即時保存、横断参照整合性保護、JSON一括検証復元、サンプルデータ復元、および全データ初期化を担う。
 */
export class JanboStore {
  /** @type {{ getItem: Function, setItem: Function, removeItem?: Function }|null} */
  #storage;
  /** @type {string} */
  #storageKey;
  /** @type {PlayerList} */
  #players;
  /** @type {ScoringRuleList} */
  #rules;
  /** @type {GameSessionList} */
  #sessions;
  /** @type {string|null} */
  #currentSessionId;

  /**
   * ストレージ接続先と保存キーを受け取り統合ストアオブジェクトを生成する。
   * 初期状態では空の台帳とセッション一覧を保持し、`load` または初期化メソッドでデータを構築する。
   * @param {{
   *   storage?: { getItem: Function, setItem: Function, removeItem?: Function }|null,
   *   storageKey?: string
   * }} [options] ストレージ接続オプション
   */
  constructor(options = {}) {
    const { storage = null, storageKey = 'janbo_auto_state_v1' } = options;
    if (storage !== null && (typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function')) {
      throw new Error('ストレージアダプタは getItem および setItem メソッドを持つ必要がある');
    }
    if (typeof storageKey !== 'string' || storageKey.trim().length === 0) {
      throw new Error('ストレージキーは非空文字列である必要がある');
    }
    this.#storage = storage;
    this.#storageKey = storageKey.trim();
    this.#players = new PlayerList();
    this.#rules = new ScoringRuleList();
    this.#sessions = new GameSessionList();
    this.#currentSessionId = null;
  }

  /**
   * ローカルストレージからデータを読み込む。
   * 保存データが存在しない初回起動時のみプリセット5種と初期サンプルデータを生成・保存し、既存データ破損時は初期データで暗黙上書きせずエラーを送出する。
   * @param {Date} [referenceDate] 初回サンプル生成時の基準日
   * @returns {{ initialized: boolean }} 読込結果（初回生成時は `initialized: true`）
   */
  load(referenceDate = new Date()) {
    const raw = this.#storage ? this.#storage.getItem(this.#storageKey) : null;
    if (raw === null || raw === undefined) {
      this.resetToSample({ confirmed: true, referenceDate });
      return { initialized: true };
    }
    this.importJson(raw, { confirmed: true });
    return { initialized: false };
  }

  /**
   * 現在の7つの論理データストア一式をJSON文字列化してローカルストレージへ即時保存する。
   * ストレージ未指定のインメモリ動作時は出力検証のみ行う。
   */
  save() {
    const jsonText = this.exportJson();
    if (this.#storage) {
      this.#storage.setItem(this.#storageKey, jsonText);
    }
  }

  /**
   * プレイヤー台帳一覧オブジェクトを返す。
   * プレイヤー一覧参照および表示名解決に用いる。
   * @returns {PlayerList} プレイヤー台帳一覧
   */
  players() {
    return this.#players;
  }

  /**
   * 現在「自分」に指定されているプレイヤーIDを返す。
   * 未設定時は `null` を返し、対局一覧画面および設定画面の「自分」状態判定に用いる。
   * @returns {string|null} 自分プレイヤーIDまたは `null`
   */
  selfPlayerId() {
    return this.#players.selfPlayerId();
  }

  /**
   * 現在「自分」に指定されているプレイヤーオブジェクトを返す。
   * 未設定時は `null` を返し、参照先プレイヤーが不在の不整合時はエラーを送出する。
   * @returns {import('./Player.js').Player|null} 自分プレイヤーまたは `null`
   */
  selfPlayer() {
    return this.#players.selfPlayer();
  }

  /**
   * 「自分」プレイヤーを指定ID（最大1人）または未設定 `null` に設定し、即時保存する。
   * 台帳に存在しないプレイヤーIDが指定された場合は参照整合性エラーを送出して拒否する。
   * @param {string|null} playerId 設定対象のプレイヤーIDまたは `null`
   * @returns {import('./Player.js').Player|null} 設定された自分プレイヤーまたは `null`
   */
  setSelfPlayer(playerId) {
    const selected = this.#players.setSelfPlayerId(playerId);
    this.save();
    return selected;
  }

  /**
   * 指定プレイヤーの「自分」設定を切り替え（未指定なら指定、指定中なら `null` 解除）、即時保存する。
   * 設定画面のプレイヤー台帳各行での単一トグル操作に用い、存在しないID時はエラーを送出する。
   * @param {string} playerId 切替対象のプレイヤーID
   * @returns {string|null} 切替後の自分プレイヤーIDまたは `null`
   */
  toggleSelfPlayer(playerId) {
    const nextId = this.#players.toggleSelfPlayer(playerId);
    this.save();
    return nextId;
  }

  /**
   * 計算ルール台帳一覧オブジェクトを返す。
   * 計算ルール参照およびルール切替に用いる。
   * @returns {ScoringRuleList} 計算ルール台帳一覧
   */
  rules() {
    return this.#rules;
  }

  /**
   * 対局セッション一覧オブジェクトを返す。
   * 対局一覧参照および参照整合性確認に用いる。
   * @returns {GameSessionList} 対局セッション一覧
   */
  sessions() {
    return this.#sessions;
  }

  /**
   * 現在選択中の対局セッションIDを返す。
   * セッションが0件の場合は `null` を返す。
   * @returns {string|null} 選択中セッションID
   */
  currentSessionId() {
    return this.#currentSessionId;
  }

  /**
   * 現在選択中の対局セッションオブジェクトを返す。
   * 未選択の場合は `null` を返す。
   * @returns {GameSession|null} 選択中対局セッション
   */
  currentSession() {
    if (this.#currentSessionId === null) {
      return null;
    }
    return this.#sessions.getById(this.#currentSessionId);
  }

  /**
   * 選択中の対局セッションを切り替え、保存する。
   * 存在しないセッションIDが指定された場合は対象不在エラーを送出する。
   * @param {string} sessionId 選択対象のセッションID
   * @returns {GameSession} 選択された対局セッション
   */
  selectSession(sessionId) {
    const session = this.#sessions.getById(sessionId);
    this.#currentSessionId = session.id();
    this.save();
    return session;
  }

  /**
   * プレイヤー台帳へ新規プレイヤーを追加し、即時保存する。
   * 名称制約および重複禁止を検証する。
   * @param {{ id: string, name: string }} params プレイヤー定義
   * @returns {import('./Player.js').Player} 追加されたプレイヤー
   */
  addPlayer(params) {
    const added = this.#players.add(params);
    this.save();
    return added;
  }

  /**
   * 指定プレイヤーの名称を変更し、即時保存する。
   * 文字数制約と他プレイヤーとの重複禁止を検証する。
   * @param {string} playerId 対象プレイヤーID
   * @param {string} newName 新しいプレイヤー名
   * @returns {import('./Player.js').Player} 改名後のプレイヤー
   */
  renamePlayer(playerId, newName) {
    const renamed = this.#players.rename(playerId, newName);
    this.save();
    return renamed;
  }

  /**
   * 指定プレイヤーを台帳から削除し、削除対象が「自分」の場合は未設定 `null` へ連動解除して即時保存する。
   * 対局参加者ストアまたは半荘明細ストアから参照されている場合は参照整合性エラーを送出して拒否する。
   * @param {string} playerId 削除対象のプレイヤーID
   */
  removePlayer(playerId) {
    this.#players.getById(playerId);
    if (this.#sessions.isPlayerReferenced(playerId)) {
      throw new Error(`対局参加履歴のあるプレイヤーは削除できない: ${playerId}`);
    }
    this.#players.remove(playerId);
    this.save();
  }

  /**
   * カスタム計算ルールを台帳へ新規追加し、即時保存する。
   * 計算ルールの全入力制約を検証する。
   * @param {object} params 計算ルール定義
   * @returns {ScoringRule} 追加された計算ルール
   */
  addRule(params) {
    const added = this.#rules.add({ ...params, isPreset: false });
    this.save();
    return added;
  }

  /**
   * カスタム計算ルールを更新し、参照セッションの精算完了状態を同期して即時保存する。
   * プリセットルールの編集および半荘登録済みセッション参照中の持ち点変更はエラーで拒否する。
   * @param {string} ruleId 更新対象の計算ルールID
   * @param {object} params 更新パラメータ
   * @returns {ScoringRule} 更新後の計算ルール
   */
  updateRule(ruleId, params) {
    const existing = this.#rules.getById(ruleId);
    if (existing.isPreset()) {
      throw new Error(`プリセット計算ルールは編集できない: ${existing.name()}`);
    }
    const candidate = new ScoringRule({ ...params, id: ruleId, isPreset: existing.isPreset() });
    if (this.#sessions.hasGamesUsingRule(ruleId) && !existing.hasSameStartPoints(candidate)) {
      throw new Error(
        `半荘登録済みセッションから参照中の計算ルールの持ち点は変更できない: ${existing.name()}`
      );
    }
    const updated = this.#rules.update(ruleId, params);
    this.#sessions.syncSettledTransfersForRule(updated);
    this.save();
    return updated;
  }

  /**
   * 指定計算ルールを複製して新しいカスタム計算ルールを追加し、即時保存する。
   * プリセットルールを含む既存ルールから編集用カスタムルールを生成する。
   * @param {string} sourceRuleId 複製元の計算ルールID
   * @param {string} newId 新規計算ルールID
   * @param {string} [newName] 新規計算ルール名
   * @returns {ScoringRule} 複製された計算ルール
   */
  duplicateRule(sourceRuleId, newId, newName) {
    const duplicated = this.#rules.duplicate(sourceRuleId, newId, newName);
    this.save();
    return duplicated;
  }

  /**
   * 指定カスタム計算ルールを台帳から削除し、即時保存する。
   * プリセットルールまたは対局セッションから参照中のカスタムルールの削除はエラーで拒否する。
   * @param {string} ruleId 削除対象の計算ルールID
   */
  removeRule(ruleId) {
    const target = this.#rules.getById(ruleId);
    if (target.isPreset()) {
      throw new Error(`プリセット計算ルールは削除できない: ${target.name()}`);
    }
    if (this.#sessions.isRuleReferenced(ruleId)) {
      throw new Error(`対局セッションから参照中の計算ルールは削除できない: ${target.name()}`);
    }
    this.#rules.remove(ruleId);
    this.save();
  }

  /**
   * 新規対局セッション作成モーダル用の初期値ドラフトを生成する。
   * 自身のプレイヤー台帳と計算ルール台帳から先頭4人と先頭ルールを選び、4人未満の場合はプレイヤー追加を促すエラーを送出する。
   * @param {Date|GameDate|string} [referenceDate] 基準日
   * @returns {{
   *   date: string,
   *   memo: string,
   *   ruleId: string,
   *   playerIds: string[],
   *   rate: number,
   *   chipPrice: number,
   *   feeSplitMode: 'equal'|'games'
   * }} 新規対局初期値ドラフト
   */
  createDefaultSessionDraft(referenceDate = new Date()) {
    if (this.#players.count() < 4) {
      throw new Error('対局を作成するにはプレイヤー台帳へ4人以上登録する必要がある');
    }
    const today = new GameDate(referenceDate);
    const playerIds = [];
    for (const player of this.#players.takeFirst(4)) {
      playerIds.push(player.id());
    }
    const previewSession = new GameSession({
      id: 'draft-preview',
      date: today,
      memo: '',
      ruleId: this.#rules.first().id(),
      playerIds,
      rate: 50,
      chipPrice: 200,
    });
    return {
      date: previewSession.date(),
      memo: previewSession.memo(),
      ruleId: previewSession.ruleId(),
      playerIds,
      rate: previewSession.rate(),
      chipPrice: previewSession.chipPrice(),
      feeSplitMode: previewSession.feeSplitMode(),
    };
  }

  /**
   * 新しい対局セッションを作成して選択状態にし、即時保存する。
   * 参加メンバー4〜6人の存在・重複検証および適用計算ルールの存在検証を実施する。
   * @param {object} params 対局セッション作成パラメータ
   * @returns {GameSession} 作成された対局セッション
   */
  createSession(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('対局セッション作成パラメータが必須である');
    }
    this.#rules.getById(params.ruleId);
    this.#players.selectByIds(params.playerIds);
    const session = new GameSession(params);
    this.#sessions.add(session);
    this.#currentSessionId = session.id();
    this.save();
    return session;
  }

  /**
   * 指定対局セッションの設定を更新し、即時保存する。
   * 実績保持メンバー除外禁止・半荘登録済みセッション持ち点変更禁止・完了状態同期を適用する。
   * @param {string} sessionId 対象セッションID
   * @param {object} params 更新パラメータ
   * @returns {GameSession} 更新後の対局セッション
   */
  updateSessionSettings(sessionId, params) {
    const session = this.#sessions.getById(sessionId);
    session.updateSettings(params, this.#rules, this.#players);
    this.save();
    return session;
  }

  /**
   * 指定対局セッションと関連データ一式を削除し、選択中セッションを更新して即時保存する。
   * 存在しないセッションIDが指定された場合は対象不在エラーを送出する。
   * @param {string} sessionId 削除対象のセッションID
   */
  removeSession(sessionId) {
    this.#sessions.remove(sessionId);
    if (this.#currentSessionId === sessionId) {
      const next = this.#sessions.firstOrNull();
      this.#currentSessionId = next ? next.id() : null;
    }
    this.save();
  }

  /**
   * 指定対局セッションへ半荘を追加し、即時保存する。
   * 半荘の参加4人検証、素点合計一致検証、トビ検証、および精算完了状態同期を実行する。
   * @param {string} sessionId 対象セッションID
   * @param {{ id: string, entries: Array<object> }} params 半荘入力
   * @returns {HalfGame} 追加された半荘
   */
  addHalfGame(sessionId, params) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    const added = session.addHalfGame(params, rule);
    this.save();
    return added;
  }

  /**
   * 指定対局セッションの既存半荘を更新し、即時保存する。
   * 検証通過後に差し替え、精算完了状態を同期する。
   * @param {string} sessionId 対象セッションID
   * @param {string} gameId 更新対象の半荘ID
   * @param {{ entries: Array<object> }} params 更新パラメータ
   * @returns {HalfGame} 更新後の半荘
   */
  updateHalfGame(sessionId, gameId, params) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    const updated = session.updateHalfGame(gameId, params, rule);
    this.save();
    return updated;
  }

  /**
   * 指定対局セッションから半荘を削除して残存半荘を再採番し、即時保存する。
   * 削除後に精算完了状態を同期する。
   * @param {string} sessionId 対象セッションID
   * @param {string} gameId 削除対象の半荘ID
   */
  removeHalfGame(sessionId, gameId) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    session.removeHalfGame(gameId, rule);
    this.save();
  }

  /**
   * 指定対局セッションのレート単価を更新し、即時保存する。
   * 送金変化時の精算完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {number} rate 新しいレート単価
   */
  updateSessionRate(sessionId, rate) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    session.updateRate(rate, rule);
    this.save();
  }

  /**
   * 指定対局セッションのチップ単価を更新し、即時保存する。
   * 送金変化時の精算完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {number} chipPrice 新しいチップ単価
   */
  updateSessionChipPrice(sessionId, chipPrice) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    session.updateChipPrice(chipPrice, rule);
    this.save();
  }

  /**
   * 直近参加履歴を考慮した対局メンバー選択用の候補一覧を検索して返す。
   * 検索語空欄時は直近対局の参加メンバー優先で上限8件、検索語あり時は部分一致で上限12件を既定とする。
   * @param {{ query?: string, limit?: number }} [options] 検索条件
   * @returns {{
   *   players: PlayerList,
   *   totalMatched: number,
   *   remainingCount: number,
   *   limit: number,
   *   isQueryEmpty: boolean,
   *   query: string
   * }} 候補検索結果
   */
  searchPlayerCandidates({ query = '', limit } = {}) {
    const recentPlayerIds = this.#sessions.recentParticipantIds();
    return this.#players.searchCandidates({ query, recentPlayerIds, limit });
  }

  /**
   * 指定対局セッションの全参加メンバーのチップ増減枚数を一括検証・更新し、1回の保存と精算完了状態同期を実行する。
   * チップ入力ポップアップの確定操作に用いる。
   * @param {string} sessionId 対象セッションID
   * @param {Record<string, number>} chipMap 全参加メンバーのチップ枚数マップ
   */
  updateSessionChips(sessionId, chipMap) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    session.updateAllChips(chipMap, rule);
    this.save();
  }

  /**
   * 指定対局セッションのメンバー別立替場代支払額を更新し、即時保存する。
   * 送金変化時の精算完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {string} playerId 対象プレイヤーID
   * @param {number} amount 立替場代支払額（円）
   */
  updateSessionFeePayment(sessionId, playerId, amount) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    session.updateFeePayment(playerId, amount, rule);
    this.save();
  }

  /**
   * 指定対局セッションの場代割り勘方式を更新し、即時保存する。
   * 送金変化時の精算完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {'equal'|'games'|'last'|'top'|'manual'} mode 場代割り勘方式
   */
  updateSessionFeeSplitMode(sessionId, mode) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    session.updateFeeSplitMode(mode, rule);
    this.save();
  }

  /**
   * 指定対局セッションの手動場代負担額を更新し、即時保存する。
   * 送金変化時の精算完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {string} playerId 対象プレイヤーID
   * @param {number} amount 手動場代負担額（円）
   */
  updateSessionManualFeeShare(sessionId, playerId, amount) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    session.updateManualFeeShare(playerId, amount, rule);
    this.save();
  }

  /**
   * 指定対局セッション・指定精算区分の送金明細完了チェックを切り替え、即時保存する。
   * 参照先セッション不在、未定義の精算区分値、または該当区分の送金抑止時はエラーを送出して停止する。
   * @param {string} sessionId 対象セッションID
   * @param {SettlementCategory|'total'|'score'|'fee'} category 精算区分
   * @param {string} fromPlayerId 支払者ID
   * @param {string} toPlayerId 受取者ID
   * @returns {boolean} 切替後の完了状態
   */
  toggleTransferSettled(sessionId, category, fromPlayerId, toPlayerId) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    const settled = session.toggleTransferSettled(category, fromPlayerId, toPlayerId, rule);
    this.save();
    return settled;
  }

  /**
   * 指定対局セッションの精算結果を算出して返す。
   * メンバー別収支内訳・不一致警告・最小送金明細を取得する。
   * @param {string} sessionId 対象セッションID
   * @returns {import('./SettlementResult.js').SettlementResult} 精算結果オブジェクト
   */
  settleSession(sessionId) {
    const session = this.#sessions.getById(sessionId);
    const rule = this.#rules.getById(session.ruleId());
    return session.settle(rule);
  }

  /**
   * 指定対局セッションにおける「自分」プレイヤーの対局内成績（平均着順・実質収支・着順獲得回数）を算出して返す。
   * 「自分」が未設定のとき、または当該対局の参加メンバーに「自分」が含まれないときは `null` を返す。
   * @param {string} sessionId 対象セッションID
   * @returns {object|null} 当該対局での自分の成績内訳または `null`
   */
  selfSessionStat(sessionId) {
    const selfPlayer = this.selfPlayer();
    if (selfPlayer === null) {
      return null;
    }
    const session = this.#sessions.getById(sessionId);
    if (!session.hasParticipant(selfPlayer.id())) {
      return null;
    }
    const rule = this.#rules.getById(session.ruleId());
    const settlement = session.settle(rule);
    return settlement.memberStat(selfPlayer.id());
  }

  /**
   * 対局セッション単位の共通絞り込み条件を満たすセッション一覧を抽出して返す。
   * 通算成績・ランキング画面 `00600` およびプレイヤー通算詳細画面 `00700` で共通の期間・ルール・同卓参加メンバー抽出と入力検証を実行する。
   * @param {{
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null,
   *   ruleId?: string|null,
   *   participantIds?: string[],
   *   referenceDate?: string|Date|GameDate
   * }} [criteria] 共通絞り込み条件
   * @returns {GameSessionList} 条件を満たす対局セッション一覧
   */
  filterSessions(criteria = {}) {
    return this.#sessions.filter(criteria, {
      rules: this.#rules,
      players: this.#players,
    });
  }

  /**
   * 共通絞り込み条件と規定半荘数フィルタに基づき、登録プレイヤーの通算成績ランキング一覧を集計・整列して返す。
   * 期間逆転や存在しないルールID・プレイヤーID、未定義の規定半荘数・ランキング指標区分はエラーを送出して集計を抑止する。
   * @param {{
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null,
   *   ruleId?: string|null,
   *   participantIds?: string[],
   *   referenceDate?: string|Date|GameDate,
   *   minGames?: 1|5|10|20|50,
   *   metric?: 'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'
   * }} [options] 共通絞り込み条件・規定半荘数・ランキング指標オプション
   * @returns {PlayerRankingList} 整列済みの通算成績ランキング一覧
   */
  playerRankings(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('通算成績ランキングの集計条件はオブジェクトである必要がある');
    }
    const {
      period = 'all',
      startDate = null,
      endDate = null,
      ruleId = null,
      participantIds = [],
      referenceDate = new Date(),
      minGames = 1,
      metric = 'netProfit',
    } = options;

    const filteredSessions = this.filterSessions({
      period,
      startDate,
      endDate,
      ruleId,
      participantIds,
      referenceDate,
    });

    return new PlayerRankingList({
      sessions: filteredSessions,
      players: this.#players,
      rules: this.#rules,
      minGames,
      metric,
    });
  }

  /**
   * 共通絞り込み条件に基づき、指定プレイヤーの通算詳細サマリー・累積推移・月別集計・相手別同卓成績を算出して返す。
   * 対象プレイヤーまたは切替先相手プレイヤーが台帳に存在しない場合、期間逆転、および未定義の推移グラフ指標区分はエラーを送出して停止する。
   * @param {{
   *   playerId: string,
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null,
   *   ruleId?: string|null,
   *   participantIds?: string[],
   *   referenceDate?: string|Date|GameDate,
   *   trendMetric?: 'netProfit'|'totalPoints'
   * }} options 対象プレイヤーID・共通絞り込み条件・推移グラフ指標オプション
   * @returns {PlayerCareerDetail} プレイヤー通算詳細オブジェクト
   */
  playerCareerDetail(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('プレイヤー通算詳細の集計条件はオブジェクトである必要がある');
    }
    const {
      playerId,
      period = 'all',
      startDate = null,
      endDate = null,
      ruleId = null,
      participantIds = [],
      referenceDate = new Date(),
      trendMetric = 'netProfit',
    } = options;

    if (typeof playerId !== 'string' || playerId.trim().length === 0) {
      throw new Error('表示対象のプレイヤーIDは非空文字列である必要がある');
    }
    const targetPlayer = this.#players.getById(playerId.trim());

    const filteredSessions = this.filterSessions({
      period,
      startDate,
      endDate,
      ruleId,
      participantIds,
      referenceDate,
    });

    return new PlayerCareerDetail({
      playerId: targetPlayer.id(),
      sessions: filteredSessions,
      players: this.#players,
      rules: this.#rules,
      trendMetric,
    });
  }

  /**
   * バックアップファイル名と7論理データストア一式のUTF-8 JSON文字列をまとめて生成して返す。
   * JSONエクスポート実行時のファイル出力に用いる。
   * @param {Date|GameDate|string} [referenceDate] 出力基準日
   * @returns {{ fileName: string, content: string }} バックアップファイル名とJSON本体
   */
  exportBackup(referenceDate = new Date()) {
    return {
      fileName: new GameDate(referenceDate).toBackupFileName(),
      content: this.exportJson(),
    };
  }

  /**
   * 7つの論理データストア一式をUTF-8向けJSON文字列へシリアライズして返す。
   * ローカルストレージ保存およびJSONバックアップ出力に用いる。
   * @returns {string} 7論理データストア一式のJSON文字列
   */
  exportJson() {
    const txRecords = this.#sessions.toStoreRecords();
    const payload = {
      version: 1,
      currentSessionId: this.#currentSessionId,
      selfPlayerId: this.#players.selfPlayerId(),
      players: this.#players.toRecords(),
      rules: this.#rules.toRecords(),
      sessions: txRecords.sessions,
      sessionParticipants: txRecords.sessionParticipants,
      halfGames: txRecords.halfGames,
      halfGameEntries: txRecords.halfGameEntries,
      settledTransfers: txRecords.settledTransfers,
    };
    return JSON.stringify(payload, null, 2);
  }

  /**
   * JSON文字列を構文・7論理データストア構造・区分値・参照整合性・全半荘素点合計一致まで一括検証し、確認承認時のみ一括上書き復元する。
   * 旧形式データに残存するプレイヤー識別色項目や対局セッション旧タイトル項目は読込時に無視し、検証エラーを1箇所でも検知した場合は既存データを変更せず即座にエラーを送出して中止する。
   * @param {string} jsonText 取込対象のJSON文字列
   * @param {{ confirmed?: boolean }} [options] 上書き確認承認オプション
   * @returns {{ validated: boolean, restored: boolean }} 検証・復元結果
   */
  importJson(jsonText, options = {}) {
    const { confirmed = false } = options;
    if (typeof jsonText !== 'string' || jsonText.trim().length === 0) {
      throw new Error('JSONデータが空または文字列ではない');
    }

    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (err) {
      throw new Error(`JSON構文が不正である: ${err.message}`);
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSONのルート構造はオブジェクトである必要がある');
    }

    const requiredStores = [
      'players',
      'rules',
      'sessions',
      'sessionParticipants',
      'halfGames',
      'halfGameEntries',
      'settledTransfers',
    ];
    for (const storeKey of requiredStores) {
      if (!Array.isArray(parsed[storeKey])) {
        throw new Error(`必須論理データストアが欠落または配列ではない: ${storeKey}`);
      }
    }

    const rawSelfPlayerId = Object.prototype.hasOwnProperty.call(parsed, 'selfPlayerId')
      ? parsed.selfPlayerId
      : null;
    const nextPlayers = new PlayerList(parsed.players, { selfPlayerId: rawSelfPlayerId });
    for (const ruleRec of parsed.rules) {
      if (!ruleRec || typeof ruleRec !== 'object' || typeof ruleRec.isPreset !== 'boolean') {
        throw new Error(`計算ルールレコードのプリセット区分が欠落または型不正である: ${String(ruleRec?.id)}`);
      }
    }
    const nextRules = new ScoringRuleList(parsed.rules);
    if (nextRules.count() === 0) {
      throw new Error('計算ルール台帳ストアには1件以上のルールが必要である');
    }

    const sessionIdSet = new Set();
    for (const rec of parsed.sessions) {
      if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || rec.id.trim().length === 0) {
        throw new Error('対局セッションレコードのIDが不正である');
      }
      if (
        typeof rec.date !== 'string' ||
        typeof rec.memo !== 'string' ||
        typeof rec.ruleId !== 'string' ||
        typeof rec.rate !== 'number' ||
        typeof rec.chipPrice !== 'number' ||
        typeof rec.feeSplitMode !== 'string'
      ) {
        throw new Error(`対局セッションレコードの必須項目が欠落または型不正である: ${rec.id}`);
      }
      const sid = rec.id.trim();
      if (sessionIdSet.has(sid)) {
        throw new Error(`対局セッションIDが重複している: ${sid}`);
      }
      if (!nextRules.has(rec.ruleId)) {
        throw new Error(`対局セッションが参照する計算ルールが存在しない: ${String(rec.ruleId)}`);
      }
      sessionIdSet.add(sid);
    }

    /** @type {Map<string, Array<object>>} */
    const participantsBySession = new Map();
    for (const sid of sessionIdSet) {
      participantsBySession.set(sid, []);
    }
    for (const part of parsed.sessionParticipants) {
      if (!part || typeof part !== 'object') {
        throw new Error('対局参加者レコードが不正である');
      }
      if (!sessionIdSet.has(part.sessionId)) {
        throw new Error(`対局参加者が参照するセッションが存在しない: ${String(part.sessionId)}`);
      }
      if (!nextPlayers.has(part.playerId)) {
        throw new Error(`対局参加者が参照するプレイヤーが存在しない: ${String(part.playerId)}`);
      }
      if (typeof part.orderIndex !== 'number' || !Number.isSafeInteger(part.orderIndex) || part.orderIndex < 0) {
        throw new Error(`対局参加者の登録順が不正である: ${String(part.orderIndex)}`);
      }
      if (
        typeof part.chips !== 'number' ||
        typeof part.feePaid !== 'number' ||
        typeof part.manualFeeShare !== 'number'
      ) {
        throw new Error(`対局参加者レコードの必須数値項目が欠落または型不正である: ${part.sessionId}:${part.playerId}`);
      }
      participantsBySession.get(part.sessionId).push(part);
    }

    /** @type {Map<string, object>} */
    const halfGameRecById = new Map();
    /** @type {Map<string, Array<object>>} */
    const halfGamesBySession = new Map();
    for (const sid of sessionIdSet) {
      halfGamesBySession.set(sid, []);
    }
    for (const gameRec of parsed.halfGames) {
      if (!gameRec || typeof gameRec !== 'object' || typeof gameRec.id !== 'string' || gameRec.id.trim().length === 0) {
        throw new Error('半荘レコードのIDが不正である');
      }
      if (typeof gameRec.gameNumber !== 'number') {
        throw new Error(`半荘レコードの必須項目が欠落している: ${gameRec.id}`);
      }
      const gid = gameRec.id.trim();
      if (halfGameRecById.has(gid)) {
        throw new Error(`半荘IDが重複している: ${gid}`);
      }
      if (!sessionIdSet.has(gameRec.sessionId)) {
        throw new Error(`半荘が参照するセッションが存在しない: ${String(gameRec.sessionId)}`);
      }
      halfGameRecById.set(gid, gameRec);
      halfGamesBySession.get(gameRec.sessionId).push(gameRec);
    }

    /** @type {Map<string, Array<HalfGameEntry>>} */
    const entriesByHalfGame = new Map();
    for (const gid of halfGameRecById.keys()) {
      entriesByHalfGame.set(gid, []);
    }
    for (const entryRec of parsed.halfGameEntries) {
      if (!entryRec || typeof entryRec !== 'object') {
        throw new Error('半荘明細レコードが不正である');
      }
      if (!halfGameRecById.has(entryRec.halfGameId)) {
        throw new Error(`半荘明細が参照する半荘が存在しない: ${String(entryRec.halfGameId)}`);
      }
      if (!nextPlayers.has(entryRec.playerId)) {
        throw new Error(`半荘明細が参照するプレイヤーが存在しない: ${String(entryRec.playerId)}`);
      }
      if (typeof entryRec.yakitori !== 'boolean' || !('bustedBy' in entryRec)) {
        throw new Error(`半荘明細レコードの必須項目が欠落または型不正である: ${entryRec.halfGameId}:${entryRec.playerId}`);
      }
      entriesByHalfGame.get(entryRec.halfGameId).push(
        new HalfGameEntry({
          playerId: entryRec.playerId,
          seatOrder: entryRec.seatOrder,
          rawScore: entryRec.rawScore,
          bustedBy: entryRec.bustedBy,
          yakitori: entryRec.yakitori,
        })
      );
    }

    /** @type {Map<string, Array<TransferItem>>} */
    const settledBySession = new Map();
    for (const sid of sessionIdSet) {
      settledBySession.set(sid, []);
    }
    for (const trRec of parsed.settledTransfers) {
      if (!trRec || typeof trRec !== 'object' || Array.isArray(trRec)) {
        throw new Error('送金精算レコードが不正である');
      }
      if (!sessionIdSet.has(trRec.sessionId)) {
        throw new Error(`送金精算が参照するセッションが存在しない: ${String(trRec.sessionId)}`);
      }
      const parsedCategory = SettlementCategory.fromSettledRecord(trRec);
      if (!nextPlayers.has(trRec.fromPlayerId) || !nextPlayers.has(trRec.toPlayerId)) {
        throw new Error('送金精算が参照するプレイヤーが存在しない');
      }
      settledBySession.get(trRec.sessionId).push(
        new TransferItem({
          category: parsedCategory,
          fromPlayerId: trRec.fromPlayerId,
          toPlayerId: trRec.toPlayerId,
          amount: trRec.amount,
          settled: true,
        })
      );
    }

    const nextSessions = new GameSessionList();
    for (const sessionRec of parsed.sessions) {
      const sid = sessionRec.id.trim();
      const parts = participantsBySession.get(sid);
      parts.sort((a, b) => a.orderIndex - b.orderIndex);
      const seenOrders = new Set();
      const playerIds = [];
      const chips = {};
      const feePayments = {};
      const manualFeeShares = {};
      for (const part of parts) {
        if (seenOrders.has(part.orderIndex)) {
          throw new Error(`セッション内の参加者登録順が重複している: ${sid}:${part.orderIndex}`);
        }
        seenOrders.add(part.orderIndex);
        playerIds.push(part.playerId);
        chips[part.playerId] = part.chips;
        feePayments[part.playerId] = part.feePaid;
        manualFeeShares[part.playerId] = part.manualFeeShare;
      }

      const rule = nextRules.getById(sessionRec.ruleId);
      const games = halfGamesBySession.get(sid).map(
        (gRec) =>
          new HalfGame({
            id: gRec.id,
            gameNumber: gRec.gameNumber,
            entries: entriesByHalfGame.get(gRec.id.trim()),
          })
      );

      const session = new GameSession({
        id: sid,
        date: sessionRec.date,
        memo: sessionRec.memo ?? '',
        ruleId: sessionRec.ruleId,
        playerIds,
        rate: sessionRec.rate,
        chipPrice: sessionRec.chipPrice,
        chips,
        feePayments,
        feeSplitMode: sessionRec.feeSplitMode,
        manualFeeShares,
        games,
        settledTransfers: settledBySession.get(sid),
      });

      for (const game of session.gamesIterable()) {
        game.calculate(rule);
      }
      session.settle(rule);
      nextSessions.add(session);
    }

    let nextCurrentSessionId = parsed.currentSessionId ?? null;
    if (nextCurrentSessionId !== null) {
      if (typeof nextCurrentSessionId !== 'string' || !nextSessions.has(nextCurrentSessionId)) {
        throw new Error(`選択中セッションIDが存在しない: ${String(nextCurrentSessionId)}`);
      }
    } else if (nextSessions.count() > 0) {
      nextCurrentSessionId = nextSessions.firstOrNull().id();
    }

    if (!confirmed) {
      return { validated: true, restored: false };
    }

    this.#players = nextPlayers;
    this.#rules = nextRules;
    this.#sessions = nextSessions;
    this.#currentSessionId = nextCurrentSessionId;
    this.save();
    return { validated: true, restored: true };
  }

  /**
   * 確認承認後にプリセット5種・初期サンプルメンバー5人・サンプル対局セッション1件を再生成して上書き保存する。
   * 確認がキャンセル（`confirmed !== true`）された場合は既存データを変更せず中止する。
   * @param {{ confirmed?: boolean, referenceDate?: Date }} [options] 確認承認および基準日オプション
   * @returns {boolean} 復元を実行した場合は `true`、キャンセル時は `false`
   */
  resetToSample(options = {}) {
    const { confirmed = false, referenceDate = new Date() } = options;
    if (!confirmed) {
      return false;
    }

    const players = new PlayerList();
    players.loadDefaultMembers();

    const rules = new ScoringRuleList();
    rules.loadPresets();

    const today = new GameDate(referenceDate);

    const sampleSession = new GameSession({
      id: 'sess-sample-1',
      date: today,
      memo: '5人抜け番あり・トビと焼鳥の動作サンプル',
      ruleId: 'rule-yakitori-set',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 200,
      chips: { p1: 3, p2: -2, p3: 1, p4: -3, p5: 1 },
      feePayments: { p1: 8000, p2: 4000, p3: 0, p4: 0, p5: 0 },
      feeSplitMode: 'games',
      manualFeeShares: { p1: 0, p2: 0, p3: 0, p4: 0, p5: 0 },
      games: [
        new HalfGame({
          id: 'g1',
          gameNumber: 1,
          entries: [
            { playerId: 'p1', seatOrder: 0, rawScore: 42300, bustedBy: null, yakitori: false },
            { playerId: 'p2', seatOrder: 1, rawScore: 28400, bustedBy: null, yakitori: false },
            { playerId: 'p3', seatOrder: 2, rawScore: 19800, bustedBy: null, yakitori: false },
            { playerId: 'p4', seatOrder: 3, rawScore: 9500, bustedBy: null, yakitori: true },
          ],
        }),
        new HalfGame({
          id: 'g2',
          gameNumber: 2,
          entries: [
            { playerId: 'p2', seatOrder: 0, rawScore: 51200, bustedBy: null, yakitori: false },
            { playerId: 'p3', seatOrder: 1, rawScore: 31400, bustedBy: null, yakitori: false },
            { playerId: 'p5', seatOrder: 2, rawScore: 20600, bustedBy: null, yakitori: false },
            { playerId: 'p4', seatOrder: 3, rawScore: -3200, bustedBy: 'p2', yakitori: true },
          ],
        }),
        new HalfGame({
          id: 'g3',
          gameNumber: 3,
          entries: [
            { playerId: 'p1', seatOrder: 0, rawScore: 35500, bustedBy: null, yakitori: false },
            { playerId: 'p5', seatOrder: 1, rawScore: 35500, bustedBy: null, yakitori: false },
            { playerId: 'p2', seatOrder: 2, rawScore: 18000, bustedBy: null, yakitori: false },
            { playerId: 'p3', seatOrder: 3, rawScore: 11000, bustedBy: null, yakitori: false },
          ],
        }),
      ],
      settledTransfers: [],
    });

    const sessions = new GameSessionList([sampleSession]);
    this.#players = players;
    this.#rules = rules;
    this.#sessions = sessions;
    this.#currentSessionId = sampleSession.id();
    this.save();
    return true;
  }

  /**
   * 確認承認後にプリセット計算ルール5種と初期メンバー5人（`祥吾`・`ふじ`・`亀井`・`恵一`・`黒瀬`、自分: `祥吾`）の状態へ全データ初期化する。
   * 対局セッションは0件とし、確認がキャンセルされた場合は既存データを変更せず中止する。
   * @param {{ confirmed?: boolean }} [options] 確認承認オプション
   * @returns {boolean} 初期化を実行した場合は `true`、キャンセル時は `false`
   */
  initializeEmpty(options = {}) {
    const { confirmed = false } = options;
    if (!confirmed) {
      return false;
    }

    const players = new PlayerList();
    players.loadDefaultMembers();

    const rules = new ScoringRuleList();
    rules.loadPresets();

    this.#players = players;
    this.#rules = rules;
    this.#sessions = new GameSessionList();
    this.#currentSessionId = null;
    this.save();
    return true;
  }
}
