import { FreeCareerDetail } from './FreeCareerDetail.js';
import { FreeGame } from './FreeGame.js';
import { FreeRule } from './FreeRule.js';
import { FreeRuleList } from './FreeRuleList.js';
import { FreeSession } from './FreeSession.js';
import { FreeSessionImportPlan } from './FreeSessionImportPlan.js';
import { FreeSessionList } from './FreeSessionList.js';
import { GameDate } from './GameDate.js';
import { GameFormat } from './GameFormat.js';
import { GameSession } from './GameSession.js';
import { GameSessionList } from './GameSessionList.js';
import { HalfGame } from './HalfGame.js';
import { HalfGameEntry } from './HalfGameEntry.js';
import { PlayerList } from './PlayerList.js';
import { PlayerCareerDetail } from './PlayerCareerDetail.js';
import { RuleAdjustment } from './RuleAdjustment.js';
import { ScoringRule } from './ScoringRule.js';
import { ScoringRuleList } from './ScoringRuleList.js';
import { SessionImportPlan } from './SessionImportPlan.js';
import { BatchSessionImportPlan } from './BatchSessionImportPlan.js';

/**
 * 雀卓の10の論理データストア（セット関連7ストアおよびフリー関連3ストア）と永続化・バックアップ復元を統合管理するルートストアである。
 * ローカルストレージ読込・即時保存、横断参照整合性保護、初回自分登録、JSON一括検証復元、および全データ初期化を担う。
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
  /** @type {FreeRuleList} */
  #freeRules;
  /** @type {FreeSessionList} */
  #freeSessions;
  /** @type {string|null} */
  #currentFreeSessionId;
  /** @type {number} */
  #sessionOrderSeq;
  /** @type {Map<string, number>} */
  #sessionOrderByKey;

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
    this.#freeRules = new FreeRuleList();
    this.#freeSessions = new FreeSessionList();
    this.#currentFreeSessionId = null;
    this.#sessionOrderSeq = 0;
    this.#sessionOrderByKey = new Map();
  }

  /**
   * ローカルストレージからデータを読み込む。
   * 保存データが存在しない初回起動時のみプリセット計算ルール8種（4人用5種・3人用3種）とプレイヤー0人・対局0件の状態を生成・保存し、既存データ破損時は初期データで暗黙上書きせずエラーを送出する。
   * @returns {{ initialized: boolean }} 読込結果（初回生成時は `initialized: true`）
   */
  load() {
    const raw = this.#storage ? this.#storage.getItem(this.#storageKey) : null;
    if (raw === null || raw === undefined) {
      this.initializeEmpty({ confirmed: true });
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
   * フリー計算ルール台帳一覧オブジェクトを返す。
   * @returns {FreeRuleList} フリー計算ルール台帳一覧
   */
  freeRules() {
    return this.#freeRules;
  }

  /**
   * フリー対局セッション一覧オブジェクトを返す。
   * @returns {FreeSessionList} フリー対局セッション一覧
   */
  freeSessions() {
    return this.#freeSessions;
  }

  /**
   * 現在選択中のフリー対局セッションIDを返す（0件または未選択時は `null`）。
   * @returns {string|null} 選択中フリー対局セッションID
   */
  currentFreeSessionId() {
    return this.#currentFreeSessionId;
  }

  /**
   * 現在選択中のフリー対局セッションオブジェクトを返す（未選択時は `null`）。
   * @returns {FreeSession|null} 選択中フリー対局セッション
   */
  currentFreeSession() {
    if (this.#currentFreeSessionId === null) {
      return null;
    }
    return this.#freeSessions.getById(this.#currentFreeSessionId);
  }

  /**
   * 選択中のフリー対局セッションを切り替え、保存する。不在時は対象不在エラーを送出する。
   * @param {string} freeSessionId 選択対象のフリー対局セッションID
   * @returns {FreeSession} 選択されたフリー対局セッション
   */
  selectFreeSession(freeSessionId) {
    const session = this.#freeSessions.getById(freeSessionId);
    this.#currentFreeSessionId = session.id();
    this.save();
    return session;
  }

  /**
   * フリー計算ルールを台帳の先頭（1件目）へ新規追加し、即時保存する（`RULE-FREE-002`）。
   * @param {object} params フリー計算ルール定義
   * @returns {FreeRule} 追加されたフリー計算ルール
   */
  addFreeRule(params) {
    const added = this.#freeRules.add({ ...params, isPreset: false });
    this.save();
    return added;
  }

  /**
   * 指定IDのフリー計算ルールを更新し、即時保存する（`RULE-FREE-002`）。
   * 過去フリー対局は凍結スナップショットを持つため影響を受けない。
   * @param {string} freeRuleId 更新対象のフリー計算ルールID
   * @param {object} params 更新パラメータ
   * @returns {FreeRule} 更新後のフリー計算ルール
   */
  updateFreeRule(freeRuleId, params) {
    const updated = this.#freeRules.update(freeRuleId, params);
    this.save();
    return updated;
  }

  /**
   * 指定フリー計算ルールを複製し、新しいカスタムルールとして台帳の先頭（1件目）へ追加して即時保存する。
   * @param {string} sourceFreeRuleId 複製元のフリー計算ルールID
   * @param {string} newId 新規フリー計算ルールID
   * @param {string} [newName] 新規フリー計算ルール名
   * @returns {FreeRule} 複製されたフリー計算ルール
   */
  duplicateFreeRule(sourceFreeRuleId, newId, newName) {
    const duplicated = this.#freeRules.duplicate(sourceFreeRuleId, newId, newName);
    this.save();
    return duplicated;
  }

  /**
   * 指定IDのフリー計算ルールが削除可能か（フリー対局未参照かつ台帳全体が2件以上）を判定する（`RULE-FREE-002`）。
   * @param {string} freeRuleId 判定対象のフリー計算ルールID
   * @returns {boolean} 削除可能であれば `true`
   */
  canRemoveFreeRule(freeRuleId) {
    this.#freeRules.getById(freeRuleId);
    return this.#freeRules.count() > 1 && !this.#freeSessions.isRuleReferenced(freeRuleId);
  }

  /**
   * 指定IDのフリー計算ルールを台帳から削除し、即時保存する（`RULE-FREE-002`）。
   * 存在しないID・フリー対局から参照中・最後の1件の削除はエラーで拒否する。
   * @param {string} freeRuleId 削除対象のフリー計算ルールID
   */
  removeFreeRule(freeRuleId) {
    const target = this.#freeRules.getById(freeRuleId);
    if (this.#freeSessions.isRuleReferenced(freeRuleId)) {
      throw new Error(`フリー対局から参照中のフリー計算ルールは削除できない: ${target.name()}`);
    }
    this.#freeRules.remove(freeRuleId);
    this.save();
  }

  /**
   * セット対局とフリー対局を混在させて日付降順・同日新登録順で並べた先頭の対局形式区分を返す（`RULE-00100-002`）。
   * 対局履歴が0件の場合は `'FOUR_PLAYER'` を返す。
   * @returns {'FOUR_PLAYER'|'THREE_PLAYER'|'FREE'} 新規対局作成時の初期対局形式
   */
  defaultNewSessionKind() {
    const mixed = this.listMixedSessions();
    if (mixed.length === 0) {
      return 'FOUR_PLAYER';
    }
    const latest = mixed[0];
    return latest.kind === 'free' ? 'FREE' : latest.session.gameFormatCode();
  }

  /**
   * 新規フリー対局作成時の初期候補となるフリー計算ルールIDを返す（`RULE-FREE-003`）。
   * 直近フリー対局の適用ルールが台帳に存在すればそれを返し、該当履歴がない場合は台帳先頭ルールIDを返す。
   * @returns {string} 初期候補のフリー計算ルールID
   */
  defaultFreeRuleId() {
    const recentId = this.#freeSessions.latestFreeRuleIdOrNull();
    if (recentId !== null && this.#freeRules.has(recentId)) {
      return recentId;
    }
    return this.#freeRules.first().id();
  }

  /**
   * 新規フリー対局作成モーダル用の初期値ドラフトを生成する（`RULE-FREE-003`）。
   * @param {Date|GameDate|string} [referenceDate] 基準日
   * @returns {{
   *   date: string,
   *   freeRuleId: string,
   *   appliedRuleName: string,
   *   tablePlayerCount: 4|3,
   *   rate: number,
   *   chipPrice: number,
   *   gameFee: number,
   *   topPrizeFee: number,
   *   memo: string
   * }} 新規フリー対局初期値ドラフト
   */
  createDefaultFreeSessionDraft(referenceDate = new Date()) {
    const today = new GameDate(referenceDate);
    const rule = this.#freeRules.getById(this.defaultFreeRuleId());
    return {
      date: today.toIsoString(),
      freeRuleId: rule.id(),
      appliedRuleName: rule.name(),
      tablePlayerCount: rule.tablePlayerCount(),
      rate: rule.rate(),
      chipPrice: rule.chipPrice(),
      gameFee: rule.gameFee(),
      topPrizeFee: rule.topPrizeFee(),
      memo: '',
    };
  }

  /**
   * 新しいフリー対局セッションを作成して選択状態にし、即時保存する（`RULE-FREE-003`）。
   * 選択フリー計算ルールの名称・卓人数・単価群を凍結保存し、チップ増減枚数 `0`・手動ゲーム代合計 `null` で作成する。
   * @param {{
   *   id: string,
   *   date: string|Date|GameDate,
   *   freeRuleId: string,
   *   memo?: string
   * }} params フリー対局セッション作成パラメータ
   * @returns {FreeSession} 作成されたフリー対局セッション
   */
  createFreeSession(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー対局セッション作成パラメータが必須である');
    }
    const rule = this.#freeRules.getById(params.freeRuleId);
    const session = new FreeSession({
      id: params.id,
      date: params.date,
      freeRuleId: rule.id(),
      appliedRuleName: rule.name(),
      tablePlayerCount: rule.tablePlayerCount(),
      rate: rule.rate(),
      chipPrice: rule.chipPrice(),
      gameFee: rule.gameFee(),
      topPrizeFee: rule.topPrizeFee(),
      chipDelta: 0,
      manualTotalFee: null,
      memo: params.memo ?? '',
      games: [],
    });
    this.#freeSessions.add(session);
    this.#sessionOrderSeq += 1;
    this.#sessionOrderByKey.set(`free:${session.id()}`, this.#sessionOrderSeq);
    this.#currentFreeSessionId = session.id();
    this.save();
    return session;
  }

  /**
   * 指定フリー対局セッションの設定を更新し、即時保存する（`RULE-FREE-003`）。
   * 半荘1件以上登録済みのフリー対局では卓人数が異なるルールへの変更をエラーで拒否する。
   * @param {string} freeSessionId 対象フリー対局セッションID
   * @param {object} params 更新パラメータ
   * @returns {FreeSession} 更新後のフリー対局セッション
   */
  updateFreeSessionSettings(freeSessionId, params) {
    const session = this.#freeSessions.getById(freeSessionId);
    session.updateSettings(params, this.#freeRules);
    this.save();
    return session;
  }

  /**
   * 指定フリー対局セッションと配下フリー半荘を一括削除し、即時保存する（`RULE-FREE-003`）。
   * @param {string} freeSessionId 削除対象のフリー対局セッションID
   */
  removeFreeSession(freeSessionId) {
    this.#freeSessions.remove(freeSessionId);
    this.#sessionOrderByKey.delete(`free:${freeSessionId}`);
    if (this.#currentFreeSessionId === freeSessionId) {
      const next = this.#freeSessions.firstOrNull();
      this.#currentFreeSessionId = next ? next.id() : null;
    }
    this.save();
  }

  /**
   * 指定フリー対局セッションへフリー半荘を1件追加し、即時保存する（`RULE-FREE-004`）。
   * 全フリー対局横断でのフリー半荘ID重複を検証する。
   * @param {string} freeSessionId 対象フリー対局セッションID
   * @param {{ id: string, finishRank: number, point: number|import('./PointValue.js').PointValue }} params フリー半荘入力
   * @returns {FreeGame} 追加されたフリー半荘
   */
  addFreeGame(freeSessionId, params) {
    const session = this.#freeSessions.getById(freeSessionId);
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー半荘追加パラメータが必須である');
    }
    if (typeof params.id === 'string' && this.#freeSessions.hasFreeGameId(params.id.trim())) {
      throw new Error(`フリー半荘IDが重複している: ${params.id.trim()}`);
    }
    const added = session.addGame(params);
    this.save();
    return added;
  }

  /**
   * 指定フリー対局セッションの既存フリー半荘を更新し、即時保存する（`RULE-FREE-004`）。
   * @param {string} freeSessionId 対象フリー対局セッションID
   * @param {string} freeGameId 更新対象のフリー半荘ID
   * @param {{ finishRank: number, point: number|import('./PointValue.js').PointValue }} params 更新パラメータ
   * @returns {FreeGame} 更新後のフリー半荘
   */
  updateFreeGame(freeSessionId, freeGameId, params) {
    const session = this.#freeSessions.getById(freeSessionId);
    const updated = session.updateGame(freeGameId, params);
    this.save();
    return updated;
  }

  /**
   * 指定フリー対局セッションからフリー半荘を削除して残存半荘を1から昇順連番再採番し、即時保存する（`RULE-FREE-004`）。
   * @param {string} freeSessionId 対象フリー対局セッションID
   * @param {string} freeGameId 削除対象のフリー半荘ID
   */
  removeFreeGame(freeSessionId, freeGameId) {
    const session = this.#freeSessions.getById(freeSessionId);
    session.removeGame(freeGameId);
    this.save();
  }

  /**
   * 指定フリー対局セッションの換算（`P/pt`）を更新し、即時保存する。
   * @param {string} freeSessionId 対象フリー対局セッションID
   * @param {number} rate 新しい換算値
   */
  updateFreeSessionRate(freeSessionId, rate) {
    const session = this.#freeSessions.getById(freeSessionId);
    session.updateRate(rate);
    this.save();
  }

  /**
   * 指定フリー対局セッションのチップ換算（`P/枚`）を更新し、即時保存する。
   * @param {string} freeSessionId 対象フリー対局セッションID
   * @param {number} chipPrice 新しいチップ換算値
   */
  updateFreeSessionChipPrice(freeSessionId, chipPrice) {
    const session = this.#freeSessions.getById(freeSessionId);
    session.updateChipPrice(chipPrice);
    this.save();
  }

  /**
   * 指定フリー対局セッションのセッション合計チップ増減枚数を更新し、即時保存する（`RULE-FREE-004`）。
   * @param {string} freeSessionId 対象フリー対局セッションID
   * @param {number} chipDelta チップ増減枚数（符号付き整数）
   */
  updateFreeSessionChipDelta(freeSessionId, chipDelta) {
    const session = this.#freeSessions.getById(freeSessionId);
    session.updateChipDelta(chipDelta);
    this.save();
  }

  /**
   * 指定フリー対局セッションのゲーム代合計手動上書き値を更新し、即時保存する（`RULE-FREE-005`）。
   * `null` 指定時は自動計算へ戻す。
   * @param {string} freeSessionId 対象フリー対局セッションID
   * @param {number|null} amountOrNull 手動上書きゲーム代合計（0P以上整数）または `null`
   */
  updateFreeSessionManualTotalFee(freeSessionId, amountOrNull) {
    const session = this.#freeSessions.getById(freeSessionId);
    session.updateManualTotalFee(amountOrNull);
    this.save();
  }

  /**
   * 指定フリー対局セッションの個人収支集計結果を算出して返す（`RULE-FREE-005`）。
   * @param {string} freeSessionId 対象フリー対局セッションID
   * @returns {import('./FreeSettlementResult.js').FreeSettlementResult} フリー対局集計結果
   */
  settleFreeSession(freeSessionId) {
    const session = this.#freeSessions.getById(freeSessionId);
    return session.settle();
  }

  /**
   * プレイヤー台帳が0人のときに自分のプレイヤーを新規登録すると同時に「自分」へ設定し、即時保存する。
   * 登録プレイヤー0人時の初回自分登録モーダルに用い、既に1人以上登録済みの状態での呼び出しや名称制約違反はエラーを送出して拒否する。
   * @param {{ id: string, name: string }} params 初回登録する自分プレイヤー定義
   * @returns {import('./Player.js').Player} 登録され「自分」に設定されたプレイヤー
   */
  registerInitialSelfPlayer(params) {
    const added = this.#players.registerInitialSelf(params);
    this.save();
    return added;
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
   * カスタム計算ルールを台帳の先頭（1件目）へ新規追加し、即時保存する。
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
   * 指定IDの計算ルールを更新し、参照セッションのポイント移動完了状態を同期して即時保存する。
   * 初期生成プリセットを含む全計算ルールを編集対象とし、既存ルールの対局形式変更および半荘登録済みセッション参照中の持ち点変更はエラーで拒否する。
   * @param {string} ruleId 更新対象の計算ルールID
   * @param {object} params 更新パラメータ
   * @returns {ScoringRule} 更新後の計算ルール
   */
  updateRule(ruleId, params) {
    const existing = this.#rules.getById(ruleId);
    if (params && typeof params === 'object' && Object.prototype.hasOwnProperty.call(params, 'gameFormat')) {
      const requestedFormat = GameFormat.of(params.gameFormat);
      if (!requestedFormat.equals(existing.gameFormat())) {
        throw new Error(
          `既存計算ルールの対局形式は変更できない: 現在=${existing.gameFormat().code()}, 指定=${requestedFormat.code()}`
        );
      }
    }
    const candidate = new ScoringRule({
      ...params,
      id: ruleId,
      gameFormat: existing.gameFormat(),
      isPreset: existing.isPreset(),
    });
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
   * 指定計算ルールを複製して新しいカスタム計算ルールを台帳の先頭（1件目）へ追加し、即時保存する。
   * 既存ルールから同一対局形式の編集用カスタムルールを生成する。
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
   * 指定IDの計算ルールが現在削除可能か（対局セッション未参照かつ同一対局形式内に2件以上残っているか）を判定する。
   * 計算ルール編集モーダルにおける削除ボタンの表示判定に用い、存在しないID時は対象不在エラーを送出する。
   * @param {string} ruleId 判定対象の計算ルールID
   * @returns {boolean} 削除可能であれば `true`
   */
  canRemoveRule(ruleId) {
    const target = this.#rules.getById(ruleId);
    return this.#rules.countByFormat(target.gameFormat()) > 1 && !this.#sessions.isRuleReferenced(ruleId);
  }

  /**
   * 指定IDの計算ルールを台帳から削除し、即時保存する。
   * 初期生成プリセットを含む全計算ルールを削除対象とし、対局セッションから参照中または当該対局形式最後の1件の削除はエラーで拒否する。
   * @param {string} ruleId 削除対象の計算ルールID
   */
  removeRule(ruleId) {
    const target = this.#rules.getById(ruleId);
    if (this.#sessions.isRuleReferenced(ruleId)) {
      throw new Error(`対局セッションから参照中の計算ルールは削除できない: ${target.name()}`);
    }
    this.#rules.remove(ruleId);
    this.save();
  }

  /**
   * 新規対局作成時の対局形式初期値を返す。
   * 直近対局（対局日の新しい日付順・同日は新しい登録順の先頭）が存在する場合はその対局形式、対局履歴が0件の場合は `FOUR_PLAYER` を返す。
   * @returns {GameFormat} 初期対局形式区分
   */
  defaultGameFormat() {
    return this.#sessions.latestGameFormatOrNull() ?? GameFormat.FOUR_PLAYER;
  }

  /**
   * 指定された対局形式における素点入力の初期候補となる計算ルールIDを返す。
   * 当該対局形式の過去最新の素点入力対局が存在する場合は当該計算ルールID、存在しない場合は計算ルール台帳内の当該対局形式先頭ルールIDを返す。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} [gameFormat] 対局形式区分（省略時は直近対局の形式または4人セット）
   * @returns {string} 初期候補の計算ルールID
   */
  defaultRuleIdForRawInput(gameFormat) {
    const format = gameFormat === undefined ? this.defaultGameFormat() : GameFormat.of(gameFormat);
    const recentRuleId = this.#sessions.latestRuleIdOrNull(format);
    return recentRuleId !== null
      ? this.#rules.getById(recentRuleId).id()
      : this.#rules.firstByFormat(format).id();
  }

  /**
   * 指定された対局形式における素点入力の初期候補となる対局別ルール調整を返す。
   * 当該対局形式の過去最新の素点入力対局にルール調整がある場合はベースルール基準で正規化して返し、該当なし時は `null` を返す。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} [gameFormat] 対局形式区分（省略時は直近対局の形式または4人セット）
   * @returns {RuleAdjustment|null} 初期候補の対局別ルール調整または `null`
   */
  defaultRuleAdjustmentForRawInput(gameFormat) {
    const format = gameFormat === undefined ? this.defaultGameFormat() : GameFormat.of(gameFormat);
    const latestAdjustment = this.#sessions.latestRuleAdjustmentOrNull(format);
    if (latestAdjustment === null) {
      return null;
    }
    const baseRule = this.#rules.getById(this.defaultRuleIdForRawInput(format));
    return latestAdjustment.normalizeFor(baseRule);
  }

  /**
   * 指定された対局形式における計算ルールIDおよび対局別ルール調整の初期候補組を返す。
   * 新規対局作成モーダルおよび0半荘対局設定モーダルでの対局形式切替時に用いる。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} gameFormat 対局形式区分
   * @returns {{ gameFormat: 'FOUR_PLAYER'|'THREE_PLAYER', ruleId: string, ruleAdjustment: RuleAdjustment|null }} 初期候補組
   */
  defaultRuleCandidateForFormat(gameFormat) {
    const format = GameFormat.of(gameFormat);
    return Object.freeze({
      gameFormat: format.code(),
      ruleId: this.defaultRuleIdForRawInput(format),
      ruleAdjustment: this.defaultRuleAdjustmentForRawInput(format),
    });
  }

  /**
   * 新規対局セッション作成モーダル用の初期値ドラフトを生成する。
   * 登録プレイヤーが最小必要人数未満でも生成でき、対局形式・入力方式・換算（P/pt）・チップ（P/枚）は直近対局の設定値（0件時は `FOUR_PLAYER`・`raw`・`50`・`100`）、計算ルールおよび対局別ルール調整の初期候補は選択対局形式に一致する過去最新の素点入力対局の設定（該当なし時は当該形式の台帳先頭ルール・調整なし）を引き継ぐ。
   * 参加メンバーは「自分」設定時は「自分」を先頭に含め登録順で最大1半荘人数（4人または3人）、未設定時は登録順で最大1半荘人数を初期選択する。
   * @param {Date|GameDate|string} [referenceDate] 基準日
   * @param {{ gameFormat?: GameFormat|'FOUR_PLAYER'|'THREE_PLAYER' }} [options] 対局形式指定オプション
   * @returns {{
   *   date: string,
   *   gameFormat: 'FOUR_PLAYER'|'THREE_PLAYER',
   *   memo: string,
   *   inputMode: 'raw'|'point',
   *   ruleId: string,
   *   ruleAdjustment: RuleAdjustment|null,
   *   playerIds: string[],
   *   rate: number,
   *   chipPrice: number,
   *   feeSplitMode: 'equal'|'games'
   * }} 新規対局初期値ドラフト
   */
  createDefaultSessionDraft(referenceDate = new Date(), options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('新規対局初期値ドラフトのオプションはオブジェクトである必要がある');
    }
    const today = new GameDate(referenceDate);
    const format = Object.prototype.hasOwnProperty.call(options, 'gameFormat')
      ? GameFormat.of(options.gameFormat)
      : this.defaultGameFormat();
    const inputMode = this.#sessions.latestInputModeOrNull() ?? 'raw';
    const ruleId = this.defaultRuleIdForRawInput(format);
    const ruleAdjustment = this.defaultRuleAdjustmentForRawInput(format);
    const rate = this.#sessions.latestRateOrNull() ?? 50;
    const chipPrice = this.#sessions.latestChipPriceOrNull() ?? 100;
    const playerIds = [];
    for (const player of this.#players.defaultSessionParticipants(format.tableSize())) {
      playerIds.push(player.id());
    }
    return {
      date: today.toIsoString(),
      gameFormat: format.code(),
      memo: '',
      inputMode,
      ruleId,
      ruleAdjustment,
      playerIds,
      rate,
      chipPrice,
      feeSplitMode: format.defaultFeeSplitMode(playerIds.length),
    };
  }

  /**
   * 新しい対局セッションを作成して選択状態にし、即時保存する。
   * 対局形式に応じた参加メンバー人数（4人セット 4〜6人 / 3人セット 3〜5人）の存在・重複検証、および入力方式・対局形式に応じた適用計算ルールの整合検証を実施する。
   * @param {object} params 対局セッション作成パラメータ
   * @returns {GameSession} 作成された対局セッション
   */
  createSession(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('対局セッション作成パラメータが必須である');
    }
    const format = GameFormat.resolveCompatibleFrom(params);
    const inputMode = params.inputMode === undefined ? 'raw' : params.inputMode;
    if (inputMode !== 'raw' && inputMode !== 'point') {
      throw new Error(`未定義の入力方式である: ${String(inputMode)}`);
    }
    if (inputMode === 'raw') {
      const baseRule = this.#rules.getById(params.ruleId);
      if (!baseRule.gameFormat().equals(format)) {
        throw new Error(
          `選択中の対局形式と計算ルールの対局形式が一致しない: 対局形式=${format.code()}, ルール=${baseRule.gameFormat().code()}`
        );
      }
      const rawAdjustment = params.ruleAdjustment;
      const candidateAdjustment =
        rawAdjustment === null || rawAdjustment === undefined
          ? null
          : rawAdjustment instanceof RuleAdjustment
            ? rawAdjustment
            : new RuleAdjustment(rawAdjustment);
      const normalizedAdjustment =
        candidateAdjustment !== null ? candidateAdjustment.normalizeFor(baseRule) : null;
      this.#players.selectByIds(params.playerIds);
      const session = new GameSession({
        ...params,
        gameFormat: format,
        ruleAdjustment: normalizedAdjustment,
      });
      this.#sessions.add(session);
      this.#sessionOrderSeq += 1;
      this.#sessionOrderByKey.set(`set:${session.id()}`, this.#sessionOrderSeq);
      this.#currentSessionId = session.id();
      this.save();
      return session;
    }
    this.#players.selectByIds(params.playerIds);
    const session = new GameSession({
      ...params,
      gameFormat: format,
    });
    this.#sessions.add(session);
    this.#sessionOrderSeq += 1;
    this.#sessionOrderByKey.set(`set:${session.id()}`, this.#sessionOrderSeq);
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
    this.#sessionOrderByKey.delete(`set:${sessionId}`);
    if (this.#currentSessionId === sessionId) {
      const next = this.#sessions.firstOrNull();
      this.#currentSessionId = next ? next.id() : null;
    }
    this.save();
  }

  /**
   * 指定対局セッションへ半荘を追加し、即時保存する。
   * 半荘の対局形式別参加人数（4人または3人）検証、合計一致検証、トビ検証、およびポイント移動完了状態同期を実行する。
   * @param {string} sessionId 対象セッションID
   * @param {{ id: string, entries: Array<object> }} params 半荘入力
   * @returns {HalfGame} 追加された半荘
   */
  addHalfGame(sessionId, params) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    const added = session.addHalfGame(params, rule);
    this.save();
    return added;
  }

  /**
   * 指定対局セッションの既存半荘を更新し、即時保存する。
   * 検証通過後に差し替え、ポイント移動完了状態を同期する。
   * @param {string} sessionId 対象セッションID
   * @param {string} gameId 更新対象の半荘ID
   * @param {{ entries: Array<object> }} params 更新パラメータ
   * @returns {HalfGame} 更新後の半荘
   */
  updateHalfGame(sessionId, gameId, params) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    const updated = session.updateHalfGame(gameId, params, rule);
    this.save();
    return updated;
  }

  /**
   * 指定対局セッションから半荘を削除して残存半荘を再採番し、即時保存する。
   * 削除後にポイント移動完了状態を同期する。
   * @param {string} sessionId 対象セッションID
   * @param {string} gameId 削除対象の半荘ID
   */
  removeHalfGame(sessionId, gameId) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    session.removeHalfGame(gameId, rule);
    this.save();
  }

  /**
   * 指定対局セッションの換算（P/pt）を更新し、即時保存する。
   * 移動明細変化時の移動完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {number} rate 新しい換算値（P/pt）
   */
  updateSessionRate(sessionId, rate) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    session.updateRate(rate, rule);
    this.save();
  }

  /**
   * 指定対局セッションのチップ換算（P/枚）を更新し、即時保存する。
   * 移動明細変化時の移動完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {number} chipPrice 新しいチップ換算値（P/枚）
   */
  updateSessionChipPrice(sessionId, chipPrice) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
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
   * 指定対局セッションの全参加メンバーのチップ増減枚数を一括検証・更新し、1回の保存とポイント移動完了状態同期を実行する。
   * チップ入力ポップアップの確定操作に用いる。
   * @param {string} sessionId 対象セッションID
   * @param {Record<string, number>} chipMap 全参加メンバーのチップ枚数マップ
   */
  updateSessionChips(sessionId, chipMap) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    session.updateAllChips(chipMap, rule);
    this.save();
  }

  /**
   * 指定対局セッションの全参加メンバーの場代立替を一括検証・更新し、1回の保存とポイント移動完了状態同期を実行する。
   * 対局集計画面の場代立替キーパッド確定操作に用いる。
   * @param {string} sessionId 対象セッションID
   * @param {Record<string, number>} feePaymentMap 全参加メンバーの場代立替マップ（P、符号付き整数）
   */
  updateSessionFeePayments(sessionId, feePaymentMap) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    session.updateAllFeePayments(feePaymentMap, rule);
    this.save();
  }

  /**
   * 指定対局セッションのメンバー別場代立替を更新し、即時保存する。
   * 移動明細変化時の移動完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {string} playerId 対象プレイヤーID
   * @param {number} amount 場代立替（P、符号付き整数）
   */
  updateSessionFeePayment(sessionId, playerId, amount) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    session.updateFeePayment(playerId, amount, rule);
    this.save();
  }

  /**
   * 指定対局セッションの場代割り勘方法を更新し、即時保存する。
   * 移動明細変化時の移動完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {'equal'|'games'|'last'|'top'|'manual'} mode 場代割り勘方法
   */
  updateSessionFeeSplitMode(sessionId, mode) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    session.updateFeeSplitMode(mode, rule);
    this.save();
  }

  /**
   * 指定対局セッションの各自の場代負担（手動指定）を更新し、即時保存する。
   * 移動明細変化時の移動完了状態クリアを連動実行する。
   * @param {string} sessionId 対象セッションID
   * @param {string} playerId 対象プレイヤーID
   * @param {number} amount 各自の場代負担（P）
   */
  updateSessionManualFeeShare(sessionId, playerId, amount) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    session.updateManualFeeShare(playerId, amount, rule);
    this.save();
  }

  /**
   * 指定対局セッションにおけるポイント移動リストの移動明細完了チェックを切り替え、即時保存する。
   * 参照先セッション不在、不一致による移動抑止中、または対象移動ペア不在時はエラーを送出して停止する。
   * @param {string} sessionId 対象セッションID
   * @param {string} fromPlayerId 移動元ID
   * @param {string} toPlayerId 移動先ID
   * @returns {boolean} 切替後の完了状態
   */
  toggleTransferSettled(sessionId, fromPlayerId, toPlayerId) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    const settled = session.toggleTransferSettled(fromPlayerId, toPlayerId, rule);
    this.save();
    return settled;
  }

  /**
   * 指定対局セッションの集計結果を算出して返す。
   * メンバー別集計内訳・不一致警告・最小移動明細を取得する。
   * @param {string} sessionId 対象セッションID
   * @returns {import('./SettlementResult.js').SettlementResult} 集計結果オブジェクト
   */
  settleSession(sessionId) {
    const session = this.#sessions.getById(sessionId);
    const rule = session.resolveRule(this.#rules);
    return session.settle(rule);
  }

  /**
   * 指定対局セッションにおける「自分」プレイヤーの対局内成績（平均着順・場代を含まない合計P・着順獲得回数）を算出して返す。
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
    const rule = session.resolveRule(this.#rules);
    const settlement = session.settle(rule);
    return settlement.memberStat(selfPlayer.id());
  }

  /**
   * 対局セッション単位の共通絞り込み条件を満たすセッション一覧を抽出して返す。
   * 通算成績画面 `00600` および対戦相手別成績画面 `00700` で共通の期間・計算ルール・同卓参加メンバー抽出と入力検証を実行する。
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
   * フリー対局セッションを卓人数・期間区分・フリー計算ルールで絞り込んで返す。
   * @param {{
   *   tablePlayerCount?: 'all'|4|3,
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null,
   *   freeRuleId?: string|null,
   *   referenceDate?: string|Date|GameDate
   * }} [criteria] 絞り込み条件
   * @returns {FreeSessionList} 条件を満たすフリー対局セッション一覧
   */
  filterFreeSessions(criteria = {}) {
    return this.#freeSessions.filter(criteria, {
      freeRules: this.#freeRules,
    });
  }

  /**
   * 対局一覧画面（`00500`）向けにセット対局およびフリー対局を混在絞り込みし、対局日の新しい日付順・同日は新しい登録順で整列した一覧を返す（`RULE-00500-001`・`004`・`RULE-FREE-006`）。
   * メンバー検索語入力時はフリー対局を非一致とし、`selfOnly: true`（自分設定済み時）は自分参加のセット対局とフリー対局を含める。
   * @param {{
   *   formatFilter?: 'all'|'FOUR_PLAYER'|'THREE_PLAYER'|'FREE',
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null,
   *   ruleId?: string|null,
   *   memberQuery?: string,
   *   selfOnly?: boolean,
   *   referenceDate?: string|Date|GameDate
   * }} [criteria] 混在対局一覧絞り込み条件
   * @returns {Array<{ kind: 'set', session: GameSession }|{ kind: 'free', session: FreeSession }>} 整列済み混在対局配列
   */
  listMixedSessions(criteria = {}) {
    if (criteria === null || typeof criteria !== 'object' || Array.isArray(criteria)) {
      throw new Error('混在対局一覧の絞り込み条件はオブジェクトである必要がある');
    }
    const {
      formatFilter = 'all',
      period = 'all',
      startDate = null,
      endDate = null,
      ruleId = null,
      memberQuery = '',
      selfOnly = false,
      referenceDate = new Date(),
    } = criteria;

    if (!['all', 'FOUR_PLAYER', 'THREE_PLAYER', 'FREE'].includes(formatFilter)) {
      throw new Error(`未定義の対局形式区分である: ${String(formatFilter)}`);
    }
    if (typeof memberQuery !== 'string') {
      throw new Error('メンバー検索語は文字列である必要がある');
    }
    if (typeof selfOnly !== 'boolean') {
      throw new Error('自分のみ絞り込みフラグは真偽値である必要がある');
    }

    const baseDate = new GameDate(referenceDate);
    baseDate.resolvePeriodRange({ period, startDate, endDate });

    const hasMemberTokens = memberQuery
      .trim()
      .split(/[\s\u3000]+/)
      .some((token) => token.length > 0);

    let includeSet = formatFilter !== 'FREE';
    let includeFree = formatFilter === 'all' || formatFilter === 'FREE';
    let setRuleIdFilter = null;
    let freeRuleIdFilter = null;

    if (ruleId !== null && ruleId !== undefined && ruleId !== '') {
      if (typeof ruleId !== 'string' || ruleId.trim().length === 0) {
        throw new Error(`絞り込み対象の計算ルールIDが不正である: ${String(ruleId)}`);
      }
      const trimmedRuleId = ruleId.trim();
      if (trimmedRuleId === GameSession.POINT_INPUT_FILTER_ID) {
        if (formatFilter === 'FREE') {
          throw new Error('フリー対局絞り込みにポイント入力ルールは指定できない');
        }
        setRuleIdFilter = trimmedRuleId;
        includeFree = false;
      } else {
        const inSetRules = this.#rules.has(trimmedRuleId);
        const inFreeRules = this.#freeRules.has(trimmedRuleId);
        if (!inSetRules && !inFreeRules) {
          throw new Error(`絞り込み対象の計算ルールが存在しない: ${trimmedRuleId}`);
        }
        if (formatFilter === 'FREE') {
          if (!inFreeRules) {
            throw new Error(`フリー対局絞り込みにセット計算ルールは指定できない: ${trimmedRuleId}`);
          }
          freeRuleIdFilter = trimmedRuleId;
          includeSet = false;
        } else if (formatFilter === 'FOUR_PLAYER' || formatFilter === 'THREE_PLAYER') {
          if (!inSetRules) {
            throw new Error(`セット対局絞り込みにフリー計算ルールは指定できない: ${trimmedRuleId}`);
          }
          setRuleIdFilter = trimmedRuleId;
          includeFree = false;
        } else {
          if (inSetRules && !inFreeRules) {
            setRuleIdFilter = trimmedRuleId;
            includeFree = false;
          } else if (!inSetRules && inFreeRules) {
            freeRuleIdFilter = trimmedRuleId;
            includeSet = false;
          } else {
            setRuleIdFilter = trimmedRuleId;
            freeRuleIdFilter = trimmedRuleId;
          }
        }
      }
    }

    if (hasMemberTokens) {
      includeFree = false;
    }

    const selfId = selfOnly ? this.selfPlayerId() : null;
    const participantIds = selfId !== null ? [selfId] : [];

    const combined = [];
    if (includeSet) {
      const setFormat = formatFilter === 'all' ? 'all' : formatFilter;
      const filteredSet = this.filterSessions({
        gameFormat: setFormat,
        period,
        startDate,
        endDate,
        ruleId: setRuleIdFilter,
        participantIds,
        memberQuery,
        referenceDate,
      });
      for (const session of filteredSet) {
        combined.push({
          kind: /** @type {'set'} */ ('set'),
          session,
          order: this.#sessionOrderByKey.get(`set:${session.id()}`) ?? 0,
        });
      }
    }
    if (includeFree) {
      const filteredFree = this.filterFreeSessions({
        tablePlayerCount: 'all',
        period,
        startDate,
        endDate,
        freeRuleId: freeRuleIdFilter,
        referenceDate,
      });
      for (const session of filteredFree) {
        combined.push({
          kind: /** @type {'free'} */ ('free'),
          session,
          order: this.#sessionOrderByKey.get(`free:${session.id()}`) ?? 0,
        });
      }
    }

    combined.sort((a, b) => {
      const dateCmp = b.session.gameDate().compareTo(a.session.gameDate());
      return dateCmp !== 0 ? dateCmp : b.order - a.order;
    });

    return combined.map((item) => Object.freeze({ kind: item.kind, session: item.session }));
  }

  /**
   * 卓人数（4人フリー / 3人フリー）および期間・フリー用ルール絞り込みに基づき、フリー通算成績（総ゲーム代および純収支ベースの年別・月別推移を含む）を分離集計して返す（`RULE-FREE-007`）。
   * 未定義の卓人数・卓人数不一致のルールID・期間逆転時はエラーを送出して停止する。
   * @param {{
   *   tablePlayerCount?: 4|3,
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null,
   *   freeRuleId?: string|null,
   *   referenceDate?: string|Date|GameDate
   * }} [options] フリー通算成績集計条件
   * @returns {FreeCareerDetail} フリー通算成績オブジェクト
   */
  freeCareerDetail(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('フリー通算成績の集計条件はオブジェクトである必要がある');
    }
    const {
      tablePlayerCount = 4,
      period = 'all',
      startDate = null,
      endDate = null,
      freeRuleId = null,
      referenceDate = new Date(),
    } = options;
    if (
      typeof tablePlayerCount !== 'number' ||
      !Number.isSafeInteger(tablePlayerCount) ||
      (tablePlayerCount !== 4 && tablePlayerCount !== 3)
    ) {
      throw new Error(`未定義のフリー卓人数区分である: ${String(tablePlayerCount)}`);
    }

    const filteredSessions = this.filterFreeSessions({
      tablePlayerCount,
      period,
      startDate,
      endDate,
      freeRuleId,
      referenceDate,
    });

    return new FreeCareerDetail({
      tablePlayerCount,
      sessions: filteredSessions,
    });
  }

  /**
   * 通算成績画面および対戦相手別成績画面の表示対象プレイヤーを解決して返す。
   * プレイヤーID指定時は台帳内の実在を検証して返し、未指定時は「自分」→台帳先頭→0人時 `null` の順で解決する。
   * @param {string|null} [playerId=null] 指定プレイヤーID（未指定時は `null`）
   * @returns {import('./Player.js').Player|null} 解決された表示対象プレイヤーまたは0人時の `null`
   */
  resolveCareerTargetPlayer(playerId = null) {
    return this.#players.resolveCareerTargetPlayer(playerId);
  }

  /**
   * 対局形式および共通絞り込み条件に基づき、表示対象プレイヤーの4人戦成績または3人戦成績・期間内合計P・年別/月別集計・対戦相手別成績を分離集計して返す。
   * 対局形式省略時は `FOUR_PLAYER` とし、`'all'`・`null`・未定義の対局形式や存在しないプレイヤーID・形式不一致ルールID・期間逆転時はエラーを送出して停止する。
   * @param {{
   *   playerId?: string|null,
   *   gameFormat?: GameFormat|'FOUR_PLAYER'|'THREE_PLAYER',
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null,
   *   ruleId?: string|null,
   *   participantIds?: string[],
   *   referenceDate?: string|Date|GameDate
   * }} [options] 対象プレイヤーID・対局形式・共通絞り込み条件オプション
   * @returns {PlayerCareerDetail} プレイヤー通算成績オブジェクト
   */
  playerCareerDetail(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('プレイヤー通算詳細の集計条件はオブジェクトである必要がある');
    }
    const {
      playerId = null,
      period = 'all',
      startDate = null,
      endDate = null,
      ruleId = null,
      participantIds = [],
      referenceDate = new Date(),
    } = options;
    const format = GameFormat.resolveCompatibleFrom(options);

    const targetPlayer = this.resolveCareerTargetPlayer(playerId);
    if (targetPlayer === null) {
      throw new Error('プレイヤー台帳にプレイヤーが登録されていない');
    }

    const filteredSessions = this.filterSessions({
      gameFormat: format,
      period,
      startDate,
      endDate,
      ruleId,
      participantIds,
      referenceDate,
    });

    return new PlayerCareerDetail({
      playerId: targetPlayer.id(),
      gameFormat: format,
      sessions: filteredSessions,
      players: this.#players,
      rules: this.#rules,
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
   * 単一対局セッションの対局JSONファイル名とUTF-8 JSON文字列を生成して返す。
   * 対局設定モーダルからの対局単位JSONエクスポートに用いる。
   * @param {string} sessionId 出力対象の対局セッションID
   * @returns {{ fileName: string, content: string }} 対局JSONファイル名とJSON本体
   */
  exportSessionBackup(sessionId) {
    const session = this.#sessions.getById(sessionId);
    return {
      fileName: session.gameDate().toSessionExportFileName(session.id()),
      content: this.exportSessionJson(session.id()),
    };
  }

  /**
   * 単一対局セッション・参加メンバー・適用計算ルール（素点入力時のみ）・半荘・半荘明細・ポイント移動完了状態一式をUTF-8向け対局JSON文字列へシリアライズして返す。
   * 対局単位のエクスポート出力および他端末への共有に用いる。
   * @param {string} sessionId 出力対象の対局セッションID
   * @returns {string} 単一対局セッション一式のJSON文字列
   */
  exportSessionJson(sessionId) {
    const session = this.#sessions.getById(sessionId);
    const records = session.toStoreRecords();
    const players = [];
    for (const pid of session.participantIdsIterable()) {
      players.push(this.#players.getById(pid).toRecord());
    }
    const rule = session.isPointInput() ? null : this.#rules.getById(session.ruleId()).toRecord();
    const payload = {
      exportType: 'session',
      version: 1,
      session: records.sessionRecord,
      players,
      rule,
      sessionParticipants: records.participantRecords,
      halfGames: records.halfGameRecords,
      halfGameEntries: records.halfGameEntryRecords,
      settledTransfers: records.settledTransferRecords,
    };
    return JSON.stringify(payload, null, 2);
  }

  /**
   * 単一フリー対局セッションのフリー対局JSONファイル名とUTF-8 JSON文字列を生成して返す（`RULE-FREE-008`）。
   * @param {string} freeSessionId 出力対象のフリー対局セッションID
   * @returns {{ fileName: string, content: string }} フリー対局JSONファイル名とJSON本体
   */
  exportFreeSessionBackup(freeSessionId) {
    const session = this.#freeSessions.getById(freeSessionId);
    return {
      fileName: session.gameDate().toFreeSessionExportFileName(session.id()),
      content: this.exportFreeSessionJson(session.id()),
    };
  }

  /**
   * 単一フリー対局セッション・適用フリー計算ルール・フリー半荘一式をUTF-8向けフリー対局JSON文字列へシリアライズして返す（`RULE-FREE-008`）。
   * @param {string} freeSessionId 出力対象のフリー対局セッションID
   * @returns {string} 単一フリー対局セッション一式のJSON文字列
   */
  exportFreeSessionJson(freeSessionId) {
    const session = this.#freeSessions.getById(freeSessionId);
    const records = session.toStoreRecords();
    const refRule =
      this.#freeRules.has(session.freeRuleId()) &&
      this.#freeRules.getById(session.freeRuleId()).tablePlayerCount() === session.tablePlayerCount()
        ? this.#freeRules.getById(session.freeRuleId())
        : session.toFreeRuleSnapshot();
    const payload = {
      exportType: 'free-session',
      version: 1,
      freeSession: records.freeSessionRecord,
      freeRule: refRule.toRecord(),
      freeGames: records.freeGameRecords,
    };
    return JSON.stringify(payload, null, 2);
  }

  /**
   * 取込対象JSON文字列のルート `exportType` を検証し、全バックアップJSON（`'backup'`）・対局JSON（`'session'`）・フリー対局JSON（`'free-session'`）へ自動判別する。
   * 構文不正・ルート非オブジェクト・未定義の `exportType` 値は既定値へ補完せず直ちにエラーを送出して停止する。
   * @param {string} jsonText 判別対象のJSON文字列
   * @returns {'backup'|'session'|'free-session'} 判別されたJSON種別
   */
  detectImportJsonType(jsonText) {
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
    if (!Object.prototype.hasOwnProperty.call(parsed, 'exportType') || parsed.exportType === undefined) {
      return 'backup';
    }
    if (
      parsed.exportType === 'backup' ||
      parsed.exportType === 'session' ||
      parsed.exportType === 'free-session'
    ) {
      return parsed.exportType;
    }
    throw new Error(`未定義のJSONエクスポート種別である: ${String(parsed.exportType)}`);
  }

  /**
   * 自身の台帳・対局セッション一覧および指定済み予約ID集合と衝突しない一意IDを採番して返す。
   * 対局JSON・フリー対局JSONインポート時の衝突回避に用い、未定義の種別が指定された場合はエラーを送出する。
   * @param {'player'|'rule'|'session'|'game'|'freeRule'|'freeSession'|'freeGame'} kind 採番対象エンティティ種別
   * @param {{
   *   preferredId?: string|null,
   *   forceRegenerate?: boolean,
   *   excludeSessionId?: string|Set<string>|null,
   *   reservedIds?: Set<string>|null,
   *   idGenerator?: ((prefix: string) => string)|null
   * }} [options] 採番オプション
   * @returns {string} 重複しない一意ID
   */
  allocateUniqueId(kind, options = {}) {
    if (!['player', 'rule', 'session', 'game', 'freeRule', 'freeSession', 'freeGame'].includes(kind)) {
      throw new Error(`未定義のID採番種別である: ${String(kind)}`);
    }
    const {
      preferredId = null,
      forceRegenerate = false,
      excludeSessionId = null,
      reservedIds = null,
      idGenerator = null,
    } = options;
    const isUsed = (candidate) => {
      if (reservedIds !== null && reservedIds.has(candidate)) {
        return true;
      }
      if (kind === 'player') {
        return this.#players.has(candidate);
      }
      if (kind === 'rule') {
        return this.#rules.has(candidate);
      }
      if (kind === 'session') {
        return this.#sessions.has(candidate);
      }
      if (kind === 'game') {
        return this.#sessions.hasHalfGameId(candidate, excludeSessionId);
      }
      if (kind === 'freeRule') {
        return this.#freeRules.has(candidate);
      }
      if (kind === 'freeSession') {
        return this.#freeSessions.has(candidate);
      }
      return this.#freeSessions.hasFreeGameId(candidate, excludeSessionId);
    };

    if (!forceRegenerate && typeof preferredId === 'string' && preferredId.trim().length > 0) {
      const trimmed = preferredId.trim();
      if (!isUsed(trimmed)) {
        return trimmed;
      }
    }
    if (typeof idGenerator === 'function') {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const generated = idGenerator(kind);
        if (typeof generated === 'string' && generated.trim().length > 0 && !isUsed(generated.trim())) {
          return generated.trim();
        }
      }
    }
    let seq = 1;
    while (true) {
      const candidate = `${kind}-imp-${seq}`;
      if (!isUsed(candidate)) {
        return candidate;
      }
      seq += 1;
    }
  }

  /**
   * 単一対局JSON文字列を2段階検証し、検証済みの対局セッション・参加プレイヤー一覧・適用計算ルールを抽出して返す。
   * 単一対局インポート計画（`planSessionImport`）および複数対局一括マージ計画（`planBatchSessionImport`）の共通検証基盤として用いる。
   * @param {string} jsonText 検証対象の対局JSON文字列
   * @returns {{ validatedSession: GameSession, sourcePlayers: PlayerList, sourceRule: ScoringRule|null }} 検証済み対局データ一式
   */
  parseValidatedSessionJson(jsonText) {
    const detectedType = this.detectImportJsonType(jsonText);
    if (detectedType !== 'session') {
      throw new Error(`対局JSONではないファイルが指定された: exportType=${detectedType}`);
    }
    const parsed = JSON.parse(jsonText);

    if (parsed.version !== 1) {
      throw new Error(`未対応の対局JSONバージョンである: ${String(parsed.version)}`);
    }
    if (!parsed.session || typeof parsed.session !== 'object' || Array.isArray(parsed.session)) {
      throw new Error('対局JSONの session 項目が欠落またはオブジェクトではない');
    }
    const requiredArrays = [
      'players',
      'sessionParticipants',
      'halfGames',
      'halfGameEntries',
      'settledTransfers',
    ];
    for (const key of requiredArrays) {
      if (!Array.isArray(parsed[key])) {
        throw new Error(`対局JSONの必須配列が欠落または配列ではない: ${key}`);
      }
    }

    const sourcePlayers = new PlayerList(parsed.players);
    const sessionRec = parsed.session;
    if (typeof sessionRec.id !== 'string' || sessionRec.id.trim().length === 0) {
      throw new Error('対局セッションレコードのIDが不正である');
    }
    const sid = sessionRec.id.trim();
    const resolvedGameFormat = GameFormat.resolveCompatibleFrom(sessionRec);
    const hasInputMode = Object.prototype.hasOwnProperty.call(sessionRec, 'inputMode');
    const resolvedInputMode = hasInputMode ? sessionRec.inputMode : 'raw';
    if (resolvedInputMode !== 'raw' && resolvedInputMode !== 'point') {
      throw new Error(`未定義の入力方式である: ${String(resolvedInputMode)}`);
    }
    if (
      typeof sessionRec.date !== 'string' ||
      typeof sessionRec.memo !== 'string' ||
      typeof sessionRec.rate !== 'number' ||
      typeof sessionRec.chipPrice !== 'number' ||
      typeof sessionRec.feeSplitMode !== 'string'
    ) {
      throw new Error(`対局セッションレコードの必須項目が欠落または型不正である: ${sid}`);
    }

    /** @type {ScoringRule|null} */
    let sourceRule = null;
    if (resolvedInputMode === 'raw') {
      if (typeof sessionRec.ruleId !== 'string' || sessionRec.ruleId.trim().length === 0) {
        throw new Error(`対局セッションレコードの必須項目が欠落または型不正である: ${sid}`);
      }
      if (!parsed.rule || typeof parsed.rule !== 'object' || Array.isArray(parsed.rule)) {
        throw new Error('素点入力の対局JSONには計算ルール rule が必須である');
      }
      if (typeof parsed.rule.isPreset !== 'boolean') {
        throw new Error(`計算ルールレコードのプリセット区分が欠落または型不正である: ${String(parsed.rule.id)}`);
      }
      sourceRule = new ScoringRule(parsed.rule);
      if (sourceRule.id() !== sessionRec.ruleId.trim()) {
        throw new Error(
          `対局セッションの計算ルールIDと添付ルールIDが一致しない: session=${sessionRec.ruleId}, rule=${sourceRule.id()}`
        );
      }
      if (!sourceRule.gameFormat().equals(resolvedGameFormat)) {
        throw new Error(
          `対局セッションと添付計算ルールの対局形式が一致しない: session=${resolvedGameFormat.code()}, rule=${sourceRule.gameFormat().code()}`
        );
      }
    } else {
      if (sessionRec.ruleId !== null) {
        throw new Error(`ポイント入力の対局セッションに計算ルールIDは指定できない: ${String(sessionRec.ruleId)}`);
      }
      if (parsed.rule !== null) {
        throw new Error('ポイント入力の対局JSONに計算ルールは保持できない');
      }
    }

    const parts = [];
    for (const part of parsed.sessionParticipants) {
      if (!part || typeof part !== 'object' || Array.isArray(part)) {
        throw new Error('対局参加者レコードが不正である');
      }
      if (typeof part.sessionId !== 'string' || part.sessionId.trim() !== sid) {
        throw new Error(`対局参加者が参照するセッションIDが一致しない: ${String(part.sessionId)}`);
      }
      if (!sourcePlayers.has(part.playerId)) {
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
        throw new Error(`対局参加者レコードの必須数値項目が欠落または型不正である: ${sid}:${part.playerId}`);
      }
      parts.push(part);
    }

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

    if (sourcePlayers.count() !== playerIds.length) {
      throw new Error(
        `対局JSONのプレイヤー一覧と対局参加人数が一致しない: players=${sourcePlayers.count()}, participants=${playerIds.length}`
      );
    }

    /** @type {Map<string, object>} */
    const halfGameRecById = new Map();
    const halfGameRecs = [];
    for (const gameRec of parsed.halfGames) {
      if (!gameRec || typeof gameRec !== 'object' || typeof gameRec.id !== 'string' || gameRec.id.trim().length === 0) {
        throw new Error('半荘レコードのIDが不正である');
      }
      if (typeof gameRec.gameNumber !== 'number') {
        throw new Error(`半荘レコードの必須項目が欠落している: ${gameRec.id}`);
      }
      if (typeof gameRec.sessionId !== 'string' || gameRec.sessionId.trim() !== sid) {
        throw new Error(`半荘が参照するセッションIDが一致しない: ${String(gameRec.sessionId)}`);
      }
      const gid = gameRec.id.trim();
      if (halfGameRecById.has(gid)) {
        throw new Error(`半荘IDが重複している: ${gid}`);
      }
      halfGameRecById.set(gid, gameRec);
      halfGameRecs.push(gameRec);
    }

    /** @type {Map<string, Array<HalfGameEntry>>} */
    const entriesByHalfGame = new Map();
    for (const gid of halfGameRecById.keys()) {
      entriesByHalfGame.set(gid, []);
    }
    for (const entryRec of parsed.halfGameEntries) {
      if (!entryRec || typeof entryRec !== 'object' || Array.isArray(entryRec)) {
        throw new Error('半荘明細レコードが不正である');
      }
      if (!halfGameRecById.has(entryRec.halfGameId)) {
        throw new Error(`半荘明細が参照する半荘が存在しない: ${String(entryRec.halfGameId)}`);
      }
      if (!sourcePlayers.has(entryRec.playerId)) {
        throw new Error(`半荘明細が参照するプレイヤーが存在しない: ${String(entryRec.playerId)}`);
      }
      if (typeof entryRec.yakitori !== 'boolean' || !('bustedBy' in entryRec)) {
        throw new Error(`半荘明細レコードの必須項目が欠落または型不正である: ${entryRec.halfGameId}:${entryRec.playerId}`);
      }
      if (resolvedInputMode === 'point') {
        if (entryRec.rawScore !== null && entryRec.rawScore !== undefined) {
          throw new Error(`ポイント入力の半荘明細に入力素点は保持できない: ${entryRec.halfGameId}:${entryRec.playerId}`);
        }
        if (typeof entryRec.directPoint !== 'number') {
          throw new Error(`ポイント入力の半荘明細に直接入力ポイントが必須である: ${entryRec.halfGameId}:${entryRec.playerId}`);
        }
        entriesByHalfGame.get(entryRec.halfGameId).push(
          new HalfGameEntry({
            playerId: entryRec.playerId,
            seatOrder: entryRec.seatOrder,
            gameFormat: resolvedGameFormat,
            rawScore: null,
            directPoint: entryRec.directPoint,
            bustedBy: entryRec.bustedBy,
            yakitori: entryRec.yakitori,
          })
        );
      } else {
        if (entryRec.directPoint !== undefined && entryRec.directPoint !== null) {
          throw new Error(`素点入力の半荘明細に直接入力ポイントは保持できない: ${entryRec.halfGameId}:${entryRec.playerId}`);
        }
        entriesByHalfGame.get(entryRec.halfGameId).push(
          new HalfGameEntry({
            playerId: entryRec.playerId,
            seatOrder: entryRec.seatOrder,
            gameFormat: resolvedGameFormat,
            rawScore: entryRec.rawScore,
            bustedBy: entryRec.bustedBy,
            yakitori: entryRec.yakitori,
          })
        );
      }
    }

    const games = halfGameRecs.map(
      (gRec) =>
        new HalfGame({
          id: gRec.id,
          gameNumber: gRec.gameNumber,
          gameFormat: resolvedGameFormat,
          entries: entriesByHalfGame.get(gRec.id.trim()),
        })
    );

    const rawRuleAdjustment = Object.prototype.hasOwnProperty.call(sessionRec, 'ruleAdjustment')
      ? sessionRec.ruleAdjustment
      : null;
    const normalizedRuleAdjustment =
      resolvedInputMode === 'raw' && rawRuleAdjustment !== null && rawRuleAdjustment !== undefined
        ? (rawRuleAdjustment instanceof RuleAdjustment
            ? rawRuleAdjustment
            : new RuleAdjustment(rawRuleAdjustment)
          ).normalizeFor(sourceRule)
        : rawRuleAdjustment;
    const validatedSession = new GameSession({
      id: sid,
      date: sessionRec.date,
      gameFormat: resolvedGameFormat,
      memo: sessionRec.memo,
      inputMode: resolvedInputMode,
      ruleId: resolvedInputMode === 'point' ? null : sourceRule.id(),
      ruleAdjustment: normalizedRuleAdjustment,
      playerIds,
      rate: sessionRec.rate,
      chipPrice: sessionRec.chipPrice,
      chips,
      feePayments,
      feeSplitMode: sessionRec.feeSplitMode,
      manualFeeShares,
      games,
      settledTransfers: [],
    });

    const effectiveRule =
      sourceRule !== null && validatedSession.hasRuleAdjustment()
        ? validatedSession.ruleAdjustment().applyTo(sourceRule)
        : sourceRule;

    for (const game of validatedSession.gamesIterable()) {
      game.calculate(effectiveRule);
    }

    const activeTransfers = [];
    for (const trRec of parsed.settledTransfers) {
      if (!trRec || typeof trRec !== 'object' || Array.isArray(trRec)) {
        throw new Error('ポイント移動完了レコードが不正である');
      }
      if (typeof trRec.sessionId !== 'string' || trRec.sessionId.trim() !== sid) {
        throw new Error(`ポイント移動完了レコードが参照するセッションIDが一致しない: ${String(trRec.sessionId)}`);
      }
      const validated = validatedSession.validateSettledTransferRecord(trRec, sourcePlayers);
      if (validated.keep) {
        activeTransfers.push(validated.transfer);
      }
    }
    validatedSession.restoreSettledTransfers(activeTransfers);
    validatedSession.settle(effectiveRule);

    return { validatedSession, sourcePlayers, sourceRule };
  }

  /**
   * 対局JSON文字列を2段階検証し、現行台帳へのプレイヤー名前一致紐付け・計算ルール一致紐付け・未登録自動追加・同一対局ID衝突有無を解決した `SessionImportPlan` を返す。
   * 既存データを一切変更せず、構文不正・未対応バージョン・名前制約違反・参照不整合・計算不整合を1箇所でも検知した場合は即座にエラーを送出して中止する。
   * @param {string} jsonText 取込対象の対局JSON文字列
   * @param {{ idGenerator?: ((prefix: string) => string)|null }} [options] 衝突時ID採番オプション
   * @returns {SessionImportPlan} 検証・解決済みの対局インポート計画
   */
  planSessionImport(jsonText, options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('対局インポート計画オプションはオブジェクトである必要がある');
    }
    const { idGenerator = null } = options;
    if (idGenerator !== null && typeof idGenerator !== 'function') {
      throw new Error('ID採番関数は関数または null である必要がある');
    }

    const { validatedSession, sourcePlayers, sourceRule } = this.parseValidatedSessionJson(jsonText);

    const matchedPlayers = [];
    const newPlayers = [];
    const usedPlayerIds = new Set();
    for (const srcPid of validatedSession.participantIdsIterable()) {
      const srcPlayer = sourcePlayers.getById(srcPid);
      const existing = this.#players.findByName(srcPlayer.name());
      if (existing !== null) {
        matchedPlayers.push({
          sourceId: srcPlayer.id(),
          resolvedId: existing.id(),
          name: existing.name(),
        });
        usedPlayerIds.add(existing.id());
      } else {
        const resolvedId = this.allocateUniqueId('player', {
          preferredId: srcPlayer.id(),
          reservedIds: usedPlayerIds,
          idGenerator,
        });
        usedPlayerIds.add(resolvedId);
        newPlayers.push({
          sourceId: srcPlayer.id(),
          resolvedId,
          name: srcPlayer.name(),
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
    if (sourceRule !== null) {
      const matchedRule = this.#rules.findMatchingRule(sourceRule);
      if (matchedRule !== null) {
        ruleAction = 'existing';
        resolvedRuleId = matchedRule.id();
        resolvedRuleName = matchedRule.name();
      } else {
        ruleAction = 'new';
        resolvedRuleId = this.allocateUniqueId('rule', {
          preferredId: sourceRule.id(),
          idGenerator,
        });
        resolvedRuleName = sourceRule.name();
        newRuleCandidate = new ScoringRule({
          ...sourceRule.toRecord(),
          id: resolvedRuleId,
          isPreset: false,
        });
      }
    }

    const existingConflictSession = this.#sessions.has(validatedSession.id())
      ? this.#sessions.getById(validatedSession.id())
      : null;

    return new SessionImportPlan({
      validatedSourceSession: validatedSession,
      matchedPlayers,
      newPlayers,
      ruleAction,
      resolvedRuleId,
      resolvedRuleName,
      newRuleCandidate,
      existingConflictSession,
    });
  }

  /**
   * 対局JSON文字列を検証し、承認時のみプレイヤー自動紐付け・未登録プレイヤーおよびカスタムルール自動追加・対局追加または上書きを実行して即時保存する。
   * 同一対局IDが既存にある場合は `conflictMode`（`'overwrite'` または `'duplicate'`）の明示指定を必須とし、未指定や不整合時は既存データを変更せずエラーを送出して停止する。
   * @param {string} jsonText 取込対象の対局JSON文字列
   * @param {{
   *   confirmed?: boolean,
   *   conflictMode?: 'add'|'overwrite'|'duplicate'|null,
   *   idGenerator?: ((prefix: string) => string)|null
   * }} [options] 承認・衝突解決・ID採番オプション
   * @returns {{
   *   validated: boolean,
   *   imported: boolean,
   *   plan: SessionImportPlan,
   *   sessionId: string|null,
   *   action: 'added'|'overwritten'|'duplicated'|null
   * }} 検証・取込結果
   */
  importSessionJson(jsonText, options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('対局インポートオプションはオブジェクトである必要がある');
    }
    const { confirmed = false, conflictMode = null, idGenerator = null } = options;
    const plan = this.planSessionImport(jsonText, { idGenerator });

    if (!confirmed) {
      return {
        validated: true,
        imported: false,
        plan,
        sessionId: null,
        action: null,
      };
    }

    if (plan.hasSessionIdConflict()) {
      if (conflictMode !== 'overwrite' && conflictMode !== 'duplicate') {
        throw new Error(
          `同一対局IDが既に存在するため、衝突解決方式（overwrite または duplicate）の指定が必須である: ${String(conflictMode)}`
        );
      }
    } else if (conflictMode !== null && conflictMode !== undefined && conflictMode !== 'add') {
      throw new Error(`未定義の対局インポート衝突解決方式である: ${String(conflictMode)}`);
    }

    const isOverwrite = plan.hasSessionIdConflict() && conflictMode === 'overwrite';
    const isDuplicate = plan.hasSessionIdConflict() && conflictMode === 'duplicate';
    const targetSessionId = isDuplicate
      ? this.allocateUniqueId('session', { forceRegenerate: true, idGenerator })
      : plan.sourceSessionId();
    const excludeSessionIdForGames = isOverwrite ? plan.sourceSessionId() : null;

    const allocatedGameIds = new Set();
    const targetSession = plan.buildTargetSession({
      targetSessionId,
      allocateHalfGameId: (srcGameId) => {
        const nextId = this.allocateUniqueId('game', {
          preferredId: srcGameId,
          forceRegenerate: isDuplicate,
          excludeSessionId: excludeSessionIdForGames,
          reservedIds: allocatedGameIds,
          idGenerator,
        });
        allocatedGameIds.add(nextId);
        return nextId;
      },
    });

    const resolvedBaseRule =
      plan.ruleAction() === 'none'
        ? null
        : plan.ruleAction() === 'new'
          ? plan.newRuleCandidate()
          : this.#rules.getById(plan.resolvedRuleId());
    const effectiveRule =
      resolvedBaseRule !== null && targetSession.hasRuleAdjustment()
        ? targetSession.ruleAdjustment().applyTo(resolvedBaseRule)
        : resolvedBaseRule;

    for (const game of targetSession.gamesIterable()) {
      game.calculate(effectiveRule);
    }
    targetSession.settle(effectiveRule);

    for (const spec of plan.newPlayerSpecsIterable()) {
      this.#players.add(spec);
    }
    if (plan.ruleAction() === 'new') {
      this.#rules.add(plan.newRuleCandidate());
    }
    if (isOverwrite) {
      this.#sessions.replace(targetSession);
    } else {
      this.#sessions.add(targetSession);
      this.#sessionOrderSeq += 1;
      this.#sessionOrderByKey.set(`set:${targetSession.id()}`, this.#sessionOrderSeq);
    }
    this.#currentSessionId = targetSession.id();
    this.save();

    return {
      validated: true,
      imported: true,
      plan,
      sessionId: targetSession.id(),
      action: isOverwrite ? 'overwritten' : isDuplicate ? 'duplicated' : 'added',
    };
  }

  /**
   * 単一フリー対局JSON文字列（`exportType: "free-session"`, `version: 1`）を検証し、検証済みのフリー対局セッションと適用フリー計算ルールを抽出して返す（`RULE-FREE-008`）。
   * @param {string} jsonText 検証対象のフリー対局JSON文字列
   * @returns {{ validatedFreeSession: FreeSession, sourceFreeRule: FreeRule }} 検証済みフリー対局データ一式
   */
  parseValidatedFreeSessionJson(jsonText) {
    const detectedType = this.detectImportJsonType(jsonText);
    if (detectedType !== 'free-session') {
      throw new Error(`フリー対局JSONではないファイルが指定された: exportType=${detectedType}`);
    }
    const parsed = JSON.parse(jsonText);

    if (parsed.version !== 1) {
      throw new Error(`未対応のフリー対局JSONバージョンである: ${String(parsed.version)}`);
    }
    if (!parsed.freeSession || typeof parsed.freeSession !== 'object' || Array.isArray(parsed.freeSession)) {
      throw new Error('フリー対局JSONの freeSession 項目が欠落またはオブジェクトではない');
    }
    if (!parsed.freeRule || typeof parsed.freeRule !== 'object' || Array.isArray(parsed.freeRule)) {
      throw new Error('フリー対局JSONの freeRule 項目が欠落またはオブジェクトではない');
    }
    if (!Array.isArray(parsed.freeGames)) {
      throw new Error('フリー対局JSONの freeGames 項目が欠落または配列ではない');
    }

    if (typeof parsed.freeRule.isPreset !== 'boolean') {
      throw new Error(
        `フリー計算ルールレコードのプリセット区分が欠落または型不正である: ${String(parsed.freeRule.id)}`
      );
    }
    const sourceFreeRule = new FreeRule(parsed.freeRule);

    const rec = parsed.freeSession;
    if (typeof rec.id !== 'string' || rec.id.trim().length === 0) {
      throw new Error('フリー対局セッションレコードのIDが不正である');
    }
    const sid = rec.id.trim();
    if (
      typeof rec.date !== 'string' ||
      typeof rec.freeRuleId !== 'string' ||
      typeof rec.appliedRuleName !== 'string' ||
      typeof rec.tablePlayerCount !== 'number' ||
      typeof rec.rate !== 'number' ||
      typeof rec.chipPrice !== 'number' ||
      typeof rec.gameFee !== 'number' ||
      typeof rec.topPrizeFee !== 'number' ||
      typeof rec.chipDelta !== 'number' ||
      typeof rec.memo !== 'string' ||
      !('manualTotalFee' in rec)
    ) {
      throw new Error(`フリー対局セッションレコードの必須項目が欠落または型不正である: ${sid}`);
    }
    if (rec.freeRuleId.trim() !== sourceFreeRule.id()) {
      throw new Error(
        `フリー対局セッションのルールIDと添付フリー計算ルールIDが一致しない: session=${rec.freeRuleId}, rule=${sourceFreeRule.id()}`
      );
    }
    if (rec.tablePlayerCount !== sourceFreeRule.tablePlayerCount()) {
      throw new Error(
        `フリー対局セッションと添付フリー計算ルールの卓人数が一致しない: session=${rec.tablePlayerCount}, rule=${sourceFreeRule.tablePlayerCount()}`
      );
    }

    const freeGames = [];
    for (const gRec of parsed.freeGames) {
      if (!gRec || typeof gRec !== 'object' || Array.isArray(gRec)) {
        throw new Error('フリー半荘レコードが不正である');
      }
      if (typeof gRec.freeSessionId !== 'string' || gRec.freeSessionId.trim() !== sid) {
        throw new Error(`フリー半荘が参照するフリー対局セッションIDが一致しない: ${String(gRec.freeSessionId)}`);
      }
      if (
        typeof gRec.id !== 'string' ||
        typeof gRec.gameNumber !== 'number' ||
        typeof gRec.finishRank !== 'number' ||
        typeof gRec.point !== 'number'
      ) {
        throw new Error(`フリー半荘レコードの必須項目が欠落または型不正である: ${String(gRec.id)}`);
      }
      freeGames.push(
        new FreeGame({
          id: gRec.id,
          gameNumber: gRec.gameNumber,
          tablePlayerCount: rec.tablePlayerCount,
          finishRank: gRec.finishRank,
          point: gRec.point,
        })
      );
    }

    const validatedFreeSession = new FreeSession({
      id: sid,
      date: rec.date,
      freeRuleId: sourceFreeRule.id(),
      appliedRuleName: rec.appliedRuleName,
      tablePlayerCount: rec.tablePlayerCount,
      rate: rec.rate,
      chipPrice: rec.chipPrice,
      gameFee: rec.gameFee,
      topPrizeFee: rec.topPrizeFee,
      chipDelta: rec.chipDelta,
      manualTotalFee: rec.manualTotalFee,
      memo: rec.memo,
      games: freeGames,
    });
    validatedFreeSession.settle();

    return { validatedFreeSession, sourceFreeRule };
  }

  /**
   * 単一フリー対局JSON文字列を検証し、現行台帳へのフリー計算ルール自動紐付け・未登録追加・同一フリー対局ID衝突有無を解決した `FreeSessionImportPlan` を返す（`RULE-FREE-008`）。
   * 既存データを変更せず、不整合を1箇所でも検知した場合は即座にエラーを送出して中止する。
   * @param {string} jsonText 取込対象のフリー対局JSON文字列
   * @param {{ idGenerator?: ((prefix: string) => string)|null }} [options] 衝突時ID採番オプション
   * @returns {FreeSessionImportPlan} 検証・解決済みのフリー対局インポート計画
   */
  planFreeSessionImport(jsonText, options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('フリー対局インポート計画オプションはオブジェクトである必要がある');
    }
    const { idGenerator = null } = options;
    if (idGenerator !== null && typeof idGenerator !== 'function') {
      throw new Error('ID採番関数は関数または null である必要がある');
    }

    const { validatedFreeSession, sourceFreeRule } = this.parseValidatedFreeSessionJson(jsonText);

    /** @type {'existing'|'new'} */
    let ruleAction;
    /** @type {string} */
    let resolvedRuleId;
    /** @type {string} */
    let resolvedRuleName;
    /** @type {FreeRule|null} */
    let newRuleCandidate = null;

    const matchedRule = this.#freeRules.findMatchingRule(sourceFreeRule);
    if (matchedRule !== null) {
      ruleAction = 'existing';
      resolvedRuleId = matchedRule.id();
      resolvedRuleName = matchedRule.name();
    } else {
      ruleAction = 'new';
      resolvedRuleId = this.allocateUniqueId('freeRule', {
        preferredId: sourceFreeRule.id(),
        idGenerator,
      });
      resolvedRuleName = sourceFreeRule.name();
      newRuleCandidate = new FreeRule({
        ...sourceFreeRule.toRecord(),
        id: resolvedRuleId,
        isPreset: false,
      });
    }

    const existingConflictSession = this.#freeSessions.has(validatedFreeSession.id())
      ? this.#freeSessions.getById(validatedFreeSession.id())
      : null;

    return new FreeSessionImportPlan({
      validatedSourceSession: validatedFreeSession,
      ruleAction,
      resolvedRuleId,
      resolvedRuleName,
      newRuleCandidate,
      existingConflictSession,
    });
  }

  /**
   * 単一フリー対局JSON文字列を検証し、承認時のみフリー計算ルール自動紐付け/先頭追加およびフリー対局追加・上書きを実行して即時保存する（`RULE-FREE-008`）。
   * 同一フリー対局IDが既存にある場合は `conflictMode`（`'overwrite'` または `'duplicate'`）の明示指定を必須とする。
   * @param {string} jsonText 取込対象のフリー対局JSON文字列
   * @param {{
   *   confirmed?: boolean,
   *   conflictMode?: 'add'|'overwrite'|'duplicate'|null,
   *   idGenerator?: ((prefix: string) => string)|null
   * }} [options] 承認・衝突解決・ID採番オプション
   * @returns {{
   *   validated: boolean,
   *   imported: boolean,
   *   plan: FreeSessionImportPlan,
   *   sessionId: string|null,
   *   action: 'added'|'overwritten'|'duplicated'|null
   * }} 検証・取込結果
   */
  importFreeSessionJson(jsonText, options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('フリー対局インポートオプションはオブジェクトである必要がある');
    }
    const { confirmed = false, conflictMode = null, idGenerator = null } = options;
    const plan = this.planFreeSessionImport(jsonText, { idGenerator });

    if (!confirmed) {
      return {
        validated: true,
        imported: false,
        plan,
        sessionId: null,
        action: null,
      };
    }

    if (plan.hasSessionIdConflict()) {
      if (conflictMode !== 'overwrite' && conflictMode !== 'duplicate') {
        throw new Error(
          `同一フリー対局IDが既に存在するため、衝突解決方式（overwrite または duplicate）の指定が必須である: ${String(conflictMode)}`
        );
      }
    } else if (conflictMode !== null && conflictMode !== undefined && conflictMode !== 'add') {
      throw new Error(`未定義のフリー対局インポート衝突解決方式である: ${String(conflictMode)}`);
    }

    const isOverwrite = plan.hasSessionIdConflict() && conflictMode === 'overwrite';
    const isDuplicate = plan.hasSessionIdConflict() && conflictMode === 'duplicate';
    const targetSessionId = isDuplicate
      ? this.allocateUniqueId('freeSession', { forceRegenerate: true, idGenerator })
      : plan.sourceSessionId();
    const excludeSessionIdForGames = isOverwrite ? plan.sourceSessionId() : null;

    const allocatedGameIds = new Set();
    const targetSession = plan.buildTargetSession({
      targetSessionId,
      allocateFreeGameId: (srcGameId) => {
        const nextId = this.allocateUniqueId('freeGame', {
          preferredId: srcGameId,
          forceRegenerate: isDuplicate,
          excludeSessionId: excludeSessionIdForGames,
          reservedIds: allocatedGameIds,
          idGenerator,
        });
        allocatedGameIds.add(nextId);
        return nextId;
      },
    });
    targetSession.settle();

    if (plan.ruleAction() === 'new') {
      this.#freeRules.add(plan.newRuleCandidate());
    }
    if (isOverwrite) {
      this.#freeSessions.replace(targetSession);
    } else {
      this.#freeSessions.add(targetSession);
      this.#sessionOrderSeq += 1;
      this.#sessionOrderByKey.set(`free:${targetSession.id()}`, this.#sessionOrderSeq);
    }
    this.#currentFreeSessionId = targetSession.id();
    this.save();

    return {
      validated: true,
      imported: true,
      plan,
      sessionId: targetSession.id(),
      action: isOverwrite ? 'overwritten' : isDuplicate ? 'duplicated' : 'added',
    };
  }

  /**
   * 1件以上のJSON文字列（単一バックアップJSONまたは複数JSONファイル）を2段階検証し、選択ファイル順・各ファイル内の対局配列順で抽出した複数対局一括マージ計画（`BatchSessionImportPlan`）を返す。
   * 既存データを変更せず、構文不正・未定義の `exportType`・整合性検証エラー・選択ファイル内での同一対局ID重複・複数ファイル選択時の抽出対局0件を検知した場合は直ちにエラーを送出して中止する。
   * @param {string[]} jsonTexts 取込対象のJSON文字列配列（選択ファイル順）
   * @param {{
   *   sourceKind?: 'backup'|'files',
   *   idGenerator?: ((prefix: string) => string)|null
   * }} [options] 入力元種別・衝突時ID採番オプション
   * @returns {BatchSessionImportPlan} 検証・解決済みの複数対局一括マージ計画
   */
  planBatchSessionImport(jsonTexts, options = {}) {
    if (!Array.isArray(jsonTexts) || jsonTexts.length === 0) {
      throw new Error('一括マージ対象のJSONデータ配列には1件以上の文字列が必要である');
    }
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('複数対局インポート計画オプションはオブジェクトである必要がある');
    }
    const { sourceKind, idGenerator = null } = options;
    if (idGenerator !== null && typeof idGenerator !== 'function') {
      throw new Error('ID採番関数は関数または null である必要がある');
    }
    if (sourceKind !== undefined && sourceKind !== 'backup' && sourceKind !== 'files') {
      throw new Error(`未定義の複数対局インポート元種別である: ${String(sourceKind)}`);
    }

    const detectedTypes = jsonTexts.map((jsonText) => this.detectImportJsonType(jsonText));
    const resolvedSourceKind =
      sourceKind ?? (jsonTexts.length === 1 && detectedTypes[0] === 'backup' ? 'backup' : 'files');

    const entries = [];
    const freeEntries = [];
    for (let idx = 0; idx < jsonTexts.length; idx += 1) {
      const jsonText = jsonTexts[idx];
      const detectedType = detectedTypes[idx];
      if (detectedType === 'session') {
        const { validatedSession, sourcePlayers, sourceRule } = this.parseValidatedSessionJson(jsonText);
        const existingConflictSession = this.#sessions.has(validatedSession.id())
          ? this.#sessions.getById(validatedSession.id())
          : null;
        entries.push({
          session: validatedSession,
          sourcePlayers,
          sourceRule,
          existingConflictSession,
        });
      } else if (detectedType === 'free-session') {
        const { validatedFreeSession, sourceFreeRule } = this.parseValidatedFreeSessionJson(jsonText);
        const existingConflictSession = this.#freeSessions.has(validatedFreeSession.id())
          ? this.#freeSessions.getById(validatedFreeSession.id())
          : null;
        freeEntries.push({
          session: validatedFreeSession,
          sourceFreeRule,
          existingConflictSession,
        });
      } else {
        const { nextPlayers, nextRules, nextSessions, nextFreeRules, nextFreeSessions } =
          this.parseValidatedBackupJson(jsonText);
        for (const session of nextSessions) {
          const participantIds = [...session.participantIdsIterable()];
          const sourcePlayers = nextPlayers.selectByIds(participantIds);
          const sourceRule = session.isPointInput() ? null : nextRules.getById(session.ruleId());
          const existingConflictSession = this.#sessions.has(session.id())
            ? this.#sessions.getById(session.id())
            : null;
          entries.push({
            session,
            sourcePlayers,
            sourceRule,
            existingConflictSession,
          });
        }
        for (const freeSession of nextFreeSessions) {
          const sourceFreeRule =
            nextFreeRules.has(freeSession.freeRuleId()) &&
            nextFreeRules.getById(freeSession.freeRuleId()).tablePlayerCount() ===
              freeSession.tablePlayerCount()
              ? nextFreeRules.getById(freeSession.freeRuleId())
              : freeSession.toFreeRuleSnapshot();
          const existingConflictSession = this.#freeSessions.has(freeSession.id())
            ? this.#freeSessions.getById(freeSession.id())
            : null;
          freeEntries.push({
            session: freeSession,
            sourceFreeRule,
            existingConflictSession,
          });
        }
      }
    }

    if (resolvedSourceKind === 'files' && entries.length === 0 && freeEntries.length === 0) {
      throw new Error('選択されたファイルに取り込み対象の対局が含まれていない');
    }

    return new BatchSessionImportPlan({
      sourceKind: resolvedSourceKind,
      fileCount: jsonTexts.length,
      entries,
      freeEntries,
      existingPlayers: this.#players,
      existingRules: this.#rules,
      existingFreeRules: this.#freeRules,
      allocateUniqueId: (kind, allocOpts) => this.allocateUniqueId(kind, allocOpts),
      idGenerator,
    });
  }

  /**
   * 複数対局（単一バックアップJSONのマージまたは複数JSONファイル同時選択・セット/フリー混在可）を検証し、承認時のみ実取込対象対局のプレイヤー・カスタムルール・フリー計算ルール・対局を一括反映して1回保存する。
   * 既存の `自分` プレイヤー指定は維持し、重複スキップ時はスキップ対象対局のみに登場するプレイヤー・ルールを追加しない。全件検算通過後にのみ台帳を更新するため、1件でも異常がある場合は既存データを変更せず停止する。
   * @param {string[]} jsonTexts 取込対象のJSON文字列配列（選択ファイル順）
   * @param {{
   *   confirmed?: boolean,
   *   conflictMode?: 'add'|'skip'|'overwrite'|'duplicate'|null,
   *   sourceKind?: 'backup'|'files',
   *   idGenerator?: ((prefix: string) => string)|null
   * }} [options] 承認・衝突解決・種別・ID採番オプション
   * @returns {{
   *   validated: boolean,
   *   imported: boolean,
   *   plan: BatchSessionImportPlan,
   *   resolved: ReturnType<BatchSessionImportPlan['resolveForMode']>|null,
   *   importedSessionIds: string[],
   *   importedFreeSessionIds: string[]
   * }} 検証・一括マージ結果
   */
  importBatchSessions(jsonTexts, options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('複数対局インポートオプションはオブジェクトである必要がある');
    }
    const {
      confirmed = false,
      conflictMode = null,
      sourceKind,
      idGenerator = null,
    } = options;
    const plan = this.planBatchSessionImport(jsonTexts, { sourceKind, idGenerator });

    if (!confirmed) {
      return {
        validated: true,
        imported: false,
        plan,
        resolved: null,
        importedSessionIds: [],
        importedFreeSessionIds: [],
      };
    }

    if (!plan.canMerge()) {
      throw new Error('取り込み対象の対局が0件のためマージできない');
    }

    const resolved = plan.resolveForMode(conflictMode);
    if (resolved.targetSessionCount === 0) {
      return {
        validated: true,
        imported: true,
        plan,
        resolved,
        importedSessionIds: [],
        importedFreeSessionIds: [],
      };
    }

    const builtTargets = resolved.buildTargetSessions();
    const builtFreeTargets = resolved.buildTargetFreeSessions();

    /** @type {Map<string, ScoringRule>} 反映前検算用の計算ルール参照マップ */
    const ruleMapForValidation = new Map();
    for (const existingRule of this.#rules) {
      ruleMapForValidation.set(existingRule.id(), existingRule);
    }
    for (const newRule of resolved.newRuleCandidates) {
      ruleMapForValidation.set(newRule.id(), newRule);
    }

    for (const target of builtTargets) {
      const baseRule = target.ruleId === null ? null : ruleMapForValidation.get(target.ruleId);
      if (target.ruleId !== null && !baseRule) {
        throw new Error(`解決先の計算ルールが存在しない: ${target.ruleId}`);
      }
      const effectiveRule =
        baseRule !== null && target.session.hasRuleAdjustment()
          ? target.session.ruleAdjustment().applyTo(baseRule)
          : baseRule;
      for (const game of target.session.gamesIterable()) {
        game.calculate(effectiveRule);
      }
      target.session.settle(effectiveRule);
    }

    for (const freeTarget of builtFreeTargets) {
      freeTarget.session.settle();
    }

    for (const spec of resolved.newPlayerSpecs) {
      this.#players.add(spec);
    }
    for (let idx = resolved.newRuleCandidates.length - 1; idx >= 0; idx -= 1) {
      this.#rules.add(resolved.newRuleCandidates[idx]);
    }
    for (let idx = resolved.newFreeRuleCandidates.length - 1; idx >= 0; idx -= 1) {
      this.#freeRules.add(resolved.newFreeRuleCandidates[idx]);
    }
    for (const target of builtTargets) {
      if (target.action === 'overwrite') {
        this.#sessions.replace(target.session);
      } else {
        this.#sessions.add(target.session);
        this.#sessionOrderSeq += 1;
        this.#sessionOrderByKey.set(`set:${target.targetSessionId}`, this.#sessionOrderSeq);
      }
    }
    for (const freeTarget of builtFreeTargets) {
      if (freeTarget.action === 'overwrite') {
        this.#freeSessions.replace(freeTarget.session);
      } else {
        this.#freeSessions.add(freeTarget.session);
        this.#sessionOrderSeq += 1;
        this.#sessionOrderByKey.set(`free:${freeTarget.targetSessionId}`, this.#sessionOrderSeq);
      }
    }
    if (builtTargets.length > 0) {
      this.#currentSessionId = builtTargets[builtTargets.length - 1].targetSessionId;
    }
    if (builtFreeTargets.length > 0) {
      this.#currentFreeSessionId = builtFreeTargets[builtFreeTargets.length - 1].targetSessionId;
    }
    this.save();

    return {
      validated: true,
      imported: true,
      plan,
      resolved,
      importedSessionIds: builtTargets.map((target) => target.targetSessionId),
      importedFreeSessionIds: builtFreeTargets.map((target) => target.targetSessionId),
    };
  }

  /**
   * 10の論理データストア一式をUTF-8向けJSON文字列へシリアライズして返す。
   * ローカルストレージ保存およびJSONバックアップ出力に用いる。
   * @returns {string} 10論理データストア一式のJSON文字列
   */
  exportJson() {
    const txRecords = this.#sessions.toStoreRecords();
    const freeTxRecords = this.#freeSessions.toStoreRecords();
    const payload = {
      version: 1,
      currentSessionId: this.#currentSessionId,
      currentFreeSessionId: this.#currentFreeSessionId,
      selfPlayerId: this.#players.selfPlayerId(),
      players: this.#players.toRecords(),
      rules: this.#rules.toRecords(),
      sessions: txRecords.sessions,
      sessionParticipants: txRecords.sessionParticipants,
      halfGames: txRecords.halfGames,
      halfGameEntries: txRecords.halfGameEntries,
      settledTransfers: txRecords.settledTransfers,
      freeRules: this.#freeRules.toRecords(),
      freeSessions: freeTxRecords.freeSessions,
      freeGames: freeTxRecords.freeGames,
    };
    return JSON.stringify(payload, null, 2);
  }

  /**
   * 全バックアップJSON文字列を2段階検証（第1段階: 構文・`exportType`・7論理データストア構造・プレイヤー名制約・区分値・参照整合性・半荘合計一致、第2段階: 廃止区分除外後の同一セッション内移動ペア一意性）し、復元済みデータストア一式を返す。
   * 全バックアップ上書き復元（`importJson`）およびバックアップJSONからの複数対局マージ（`planBatchSessionImport`）の共通検証基盤として用いる。
   * @param {string} jsonText 検証対象の全バックアップJSON文字列
   * @returns {{ nextPlayers: PlayerList, nextRules: ScoringRuleList, nextSessions: GameSessionList, nextCurrentSessionId: string|null }} 検証済み論理データストア一式
   */
  parseValidatedBackupJson(jsonText) {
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
    if (
      Object.prototype.hasOwnProperty.call(parsed, 'exportType') &&
      parsed.exportType !== undefined &&
      parsed.exportType !== 'backup'
    ) {
      throw new Error(`全バックアップJSONではないファイルが指定された: exportType=${String(parsed.exportType)}`);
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
    /** @type {Map<string, 'raw'|'point'>} */
    const sessionInputModeById = new Map();
    /** @type {Map<string, GameFormat>} */
    const sessionGameFormatById = new Map();
    for (const rec of parsed.sessions) {
      if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || rec.id.trim().length === 0) {
        throw new Error('対局セッションレコードのIDが不正である');
      }
      const resolvedGameFormat = GameFormat.resolveCompatibleFrom(rec);
      const hasInputMode = Object.prototype.hasOwnProperty.call(rec, 'inputMode');
      const resolvedInputMode = hasInputMode ? rec.inputMode : 'raw';
      if (resolvedInputMode !== 'raw' && resolvedInputMode !== 'point') {
        throw new Error(`未定義の入力方式である: ${String(resolvedInputMode)}`);
      }
      if (
        typeof rec.date !== 'string' ||
        typeof rec.memo !== 'string' ||
        typeof rec.rate !== 'number' ||
        typeof rec.chipPrice !== 'number' ||
        typeof rec.feeSplitMode !== 'string'
      ) {
        throw new Error(`対局セッションレコードの必須項目が欠落または型不正である: ${rec.id}`);
      }
      if (resolvedInputMode === 'raw') {
        if (typeof rec.ruleId !== 'string') {
          throw new Error(`対局セッションレコードの必須項目が欠落または型不正である: ${rec.id}`);
        }
        if (!nextRules.has(rec.ruleId)) {
          throw new Error(`対局セッションが参照する計算ルールが存在しない: ${String(rec.ruleId)}`);
        }
        const referencedRule = nextRules.getById(rec.ruleId);
        if (!referencedRule.gameFormat().equals(resolvedGameFormat)) {
          throw new Error(
            `対局セッションと参照計算ルールの対局形式が一致しない: session=${resolvedGameFormat.code()}, rule=${referencedRule.gameFormat().code()}`
          );
        }
      } else if (rec.ruleId !== null) {
        throw new Error(`ポイント入力の対局セッションに計算ルールIDは指定できない: ${String(rec.ruleId)}`);
      }
      const sid = rec.id.trim();
      if (sessionIdSet.has(sid)) {
        throw new Error(`対局セッションIDが重複している: ${sid}`);
      }
      sessionIdSet.add(sid);
      sessionInputModeById.set(sid, resolvedInputMode);
      sessionGameFormatById.set(sid, resolvedGameFormat);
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
      const parentGameRec = halfGameRecById.get(entryRec.halfGameId);
      const parentInputMode = sessionInputModeById.get(parentGameRec.sessionId);
      const parentGameFormat = sessionGameFormatById.get(parentGameRec.sessionId);
      if (parentInputMode === 'point') {
        if (entryRec.rawScore !== null && entryRec.rawScore !== undefined) {
          throw new Error(`ポイント入力の半荘明細に入力素点は保持できない: ${entryRec.halfGameId}:${entryRec.playerId}`);
        }
        if (typeof entryRec.directPoint !== 'number') {
          throw new Error(`ポイント入力の半荘明細に直接入力ポイントが必須である: ${entryRec.halfGameId}:${entryRec.playerId}`);
        }
        entriesByHalfGame.get(entryRec.halfGameId).push(
          new HalfGameEntry({
            playerId: entryRec.playerId,
            seatOrder: entryRec.seatOrder,
            gameFormat: parentGameFormat,
            rawScore: null,
            directPoint: entryRec.directPoint,
            bustedBy: entryRec.bustedBy,
            yakitori: entryRec.yakitori,
          })
        );
      } else {
        if (entryRec.directPoint !== undefined && entryRec.directPoint !== null) {
          throw new Error(`素点入力の半荘明細に直接入力ポイントは保持できない: ${entryRec.halfGameId}:${entryRec.playerId}`);
        }
        entriesByHalfGame.get(entryRec.halfGameId).push(
          new HalfGameEntry({
            playerId: entryRec.playerId,
            seatOrder: entryRec.seatOrder,
            gameFormat: parentGameFormat,
            rawScore: entryRec.rawScore,
            bustedBy: entryRec.bustedBy,
            yakitori: entryRec.yakitori,
          })
        );
      }
    }

    const nextSessions = new GameSessionList();
    for (const sessionRec of parsed.sessions) {
      const sid = sessionRec.id.trim();
      const inputMode = sessionInputModeById.get(sid);
      const gameFormat = sessionGameFormatById.get(sid);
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

      const games = halfGamesBySession.get(sid).map(
        (gRec) =>
          new HalfGame({
            id: gRec.id,
            gameNumber: gRec.gameNumber,
            gameFormat,
            entries: entriesByHalfGame.get(gRec.id.trim()),
          })
      );

      const rawRuleAdjustment = Object.prototype.hasOwnProperty.call(sessionRec, 'ruleAdjustment')
        ? sessionRec.ruleAdjustment
        : null;
      const normalizedRuleAdjustment =
        inputMode === 'raw' && rawRuleAdjustment !== null && rawRuleAdjustment !== undefined
          ? (rawRuleAdjustment instanceof RuleAdjustment
              ? rawRuleAdjustment
              : new RuleAdjustment(rawRuleAdjustment)
            ).normalizeFor(nextRules.getById(sessionRec.ruleId))
          : rawRuleAdjustment;
      const session = new GameSession({
        id: sid,
        date: sessionRec.date,
        gameFormat,
        memo: sessionRec.memo ?? '',
        inputMode,
        ruleId: inputMode === 'point' ? null : sessionRec.ruleId,
        ruleAdjustment: normalizedRuleAdjustment,
        playerIds,
        rate: sessionRec.rate,
        chipPrice: sessionRec.chipPrice,
        chips,
        feePayments,
        feeSplitMode: sessionRec.feeSplitMode,
        manualFeeShares,
        games,
        settledTransfers: [],
      });

      const rule = session.resolveRule(nextRules);
      for (const game of session.gamesIterable()) {
        game.calculate(rule);
      }
      nextSessions.add(session);
    }

    // 第1段階: ポイント移動完了ストア全レコードの必須構造・参照先セッションID/プレイヤーID存在・旧category許容値・正整数移動ポイントを一括検証する
    /** @type {Map<string, Array<import('./TransferItem.js').TransferItem>>} */
    const activeSettledBySession = new Map();
    for (const sid of sessionIdSet) {
      activeSettledBySession.set(sid, []);
    }
    for (const trRec of parsed.settledTransfers) {
      if (!trRec || typeof trRec !== 'object' || Array.isArray(trRec)) {
        throw new Error('ポイント移動完了レコードが不正である');
      }
      if (typeof trRec.sessionId !== 'string' || !sessionIdSet.has(trRec.sessionId)) {
        throw new Error(`ポイント移動完了レコードが参照するセッションが存在しない: ${String(trRec.sessionId)}`);
      }
      const targetSession = nextSessions.getById(trRec.sessionId);
      const validated = targetSession.validateSettledTransferRecord(trRec, nextPlayers);
      if (validated.keep) {
        activeSettledBySession.get(trRec.sessionId).push(validated.transfer);
      }
    }

    // 第2段階: 廃止区分 score / fee 除外後の完了レコードに対して同一セッション内の移動ペア一意性を検証し集計結果を検算する
    for (const session of nextSessions) {
      const rule = session.resolveRule(nextRules);
      session.restoreSettledTransfers(activeSettledBySession.get(session.id()));
      session.settle(rule);
    }

    let nextCurrentSessionId = parsed.currentSessionId ?? null;
    if (nextCurrentSessionId !== null) {
      if (typeof nextCurrentSessionId !== 'string' || !nextSessions.has(nextCurrentSessionId)) {
        throw new Error(`選択中セッションIDが存在しない: ${String(nextCurrentSessionId)}`);
      }
    } else if (nextSessions.count() > 0) {
      nextCurrentSessionId = nextSessions.firstOrNull().id();
    }

    // フリー雀荘モード3ストア（旧形式バックアップJSONで不在時は空配列互換読込、存在時は厳格検証）
    const freeStoreKeys = ['freeRules', 'freeSessions', 'freeGames'];
    for (const key of freeStoreKeys) {
      if (Object.prototype.hasOwnProperty.call(parsed, key) && !Array.isArray(parsed[key])) {
        throw new Error(`フリー雀荘モードのデータストアが配列ではない: ${key}`);
      }
    }
    const rawFreeRules = Object.prototype.hasOwnProperty.call(parsed, 'freeRules') ? parsed.freeRules : [];
    const rawFreeSessions = Object.prototype.hasOwnProperty.call(parsed, 'freeSessions')
      ? parsed.freeSessions
      : [];
    const rawFreeGames = Object.prototype.hasOwnProperty.call(parsed, 'freeGames') ? parsed.freeGames : [];

    for (const frRec of rawFreeRules) {
      if (!frRec || typeof frRec !== 'object' || typeof frRec.isPreset !== 'boolean') {
        throw new Error(
          `フリー計算ルールレコードのプリセット区分が欠落または型不正である: ${String(frRec?.id)}`
        );
      }
    }
    const nextFreeRules = new FreeRuleList(rawFreeRules);

    const freeSessionIdSet = new Set();
    /** @type {Map<string, 4|3>} */
    const freeSessionTableSizeById = new Map();
    for (const fsRec of rawFreeSessions) {
      if (!fsRec || typeof fsRec !== 'object' || typeof fsRec.id !== 'string' || fsRec.id.trim().length === 0) {
        throw new Error('フリー対局セッションレコードのIDが不正である');
      }
      const fsid = fsRec.id.trim();
      if (freeSessionIdSet.has(fsid)) {
        throw new Error(`フリー対局セッションIDが重複している: ${fsid}`);
      }
      if (
        typeof fsRec.date !== 'string' ||
        typeof fsRec.freeRuleId !== 'string' ||
        typeof fsRec.appliedRuleName !== 'string' ||
        typeof fsRec.tablePlayerCount !== 'number' ||
        typeof fsRec.rate !== 'number' ||
        typeof fsRec.chipPrice !== 'number' ||
        typeof fsRec.gameFee !== 'number' ||
        typeof fsRec.topPrizeFee !== 'number' ||
        typeof fsRec.chipDelta !== 'number' ||
        typeof fsRec.memo !== 'string' ||
        !('manualTotalFee' in fsRec)
      ) {
        throw new Error(`フリー対局セッションレコードの必須項目が欠落または型不正である: ${fsid}`);
      }
      if (fsRec.tablePlayerCount !== 4 && fsRec.tablePlayerCount !== 3) {
        throw new Error(`フリー対局の卓人数は4または3である必要がある: ${String(fsRec.tablePlayerCount)}`);
      }
      freeSessionIdSet.add(fsid);
      freeSessionTableSizeById.set(fsid, fsRec.tablePlayerCount);
    }

    /** @type {Map<string, FreeGame[]>} */
    const freeGamesBySession = new Map();
    for (const fsid of freeSessionIdSet) {
      freeGamesBySession.set(fsid, []);
    }
    const seenFreeGameIds = new Set();
    for (const fgRec of rawFreeGames) {
      if (!fgRec || typeof fgRec !== 'object' || typeof fgRec.id !== 'string' || fgRec.id.trim().length === 0) {
        throw new Error('フリー半荘レコードのIDが不正である');
      }
      const fgid = fgRec.id.trim();
      if (seenFreeGameIds.has(fgid)) {
        throw new Error(`フリー半荘IDが重複している: ${fgid}`);
      }
      if (typeof fgRec.freeSessionId !== 'string' || !freeSessionIdSet.has(fgRec.freeSessionId.trim())) {
        throw new Error(`フリー半荘が参照するフリー対局セッションが存在しない: ${String(fgRec.freeSessionId)}`);
      }
      if (
        typeof fgRec.gameNumber !== 'number' ||
        typeof fgRec.finishRank !== 'number' ||
        typeof fgRec.point !== 'number'
      ) {
        throw new Error(`フリー半荘レコードの必須項目が欠落または型不正である: ${fgid}`);
      }
      const parentSessionId = fgRec.freeSessionId.trim();
      const parentTableSize = freeSessionTableSizeById.get(parentSessionId);
      seenFreeGameIds.add(fgid);
      freeGamesBySession.get(parentSessionId).push(
        new FreeGame({
          id: fgid,
          gameNumber: fgRec.gameNumber,
          tablePlayerCount: parentTableSize,
          finishRank: fgRec.finishRank,
          point: fgRec.point,
        })
      );
    }

    const nextFreeSessions = new FreeSessionList();
    for (const fsRec of rawFreeSessions) {
      const fsid = fsRec.id.trim();
      const freeSession = new FreeSession({
        id: fsid,
        date: fsRec.date,
        freeRuleId: fsRec.freeRuleId,
        appliedRuleName: fsRec.appliedRuleName,
        tablePlayerCount: fsRec.tablePlayerCount,
        rate: fsRec.rate,
        chipPrice: fsRec.chipPrice,
        gameFee: fsRec.gameFee,
        topPrizeFee: fsRec.topPrizeFee,
        chipDelta: fsRec.chipDelta,
        manualTotalFee: fsRec.manualTotalFee,
        memo: fsRec.memo,
        games: freeGamesBySession.get(fsid),
      });
      freeSession.settle();
      nextFreeSessions.add(freeSession);
    }

    let nextCurrentFreeSessionId = Object.prototype.hasOwnProperty.call(parsed, 'currentFreeSessionId')
      ? parsed.currentFreeSessionId
      : null;
    if (nextCurrentFreeSessionId !== null && nextCurrentFreeSessionId !== undefined) {
      if (
        typeof nextCurrentFreeSessionId !== 'string' ||
        !nextFreeSessions.has(nextCurrentFreeSessionId)
      ) {
        throw new Error(`選択中フリー対局セッションIDが存在しない: ${String(nextCurrentFreeSessionId)}`);
      }
    } else if (nextFreeSessions.count() > 0) {
      nextCurrentFreeSessionId = nextFreeSessions.firstOrNull().id();
    } else {
      nextCurrentFreeSessionId = null;
    }

    return {
      nextPlayers,
      nextRules,
      nextSessions,
      nextCurrentSessionId,
      nextFreeRules,
      nextFreeSessions,
      nextCurrentFreeSessionId,
    };
  }

  /**
   * JSON文字列を2段階検証（第1段階: 構文・10論理データストア構造・区分値・参照整合性・半荘合計一致、第2段階: 廃止区分除外後の同一セッション内移動ペア一意性）のうえ、確認承認時のみ一括上書き復元する。
   * 旧形式データに残存するプレイヤー識別色項目や対局セッション旧タイトル項目は読込時に無視し、フリー関連3ストア不在時は空配列互換読込のうえフリー計算ルール0件時にプリセット3種を末尾補充する。
   * @param {string} jsonText 取込対象のJSON文字列
   * @param {{ confirmed?: boolean }} [options] 上書き確認承認オプション
   * @returns {{ validated: boolean, restored: boolean }} 検証・復元結果
   */
  importJson(jsonText, options = {}) {
    const { confirmed = false } = options;
    const {
      nextPlayers,
      nextRules,
      nextSessions,
      nextCurrentSessionId,
      nextFreeRules,
      nextFreeSessions,
      nextCurrentFreeSessionId,
    } = this.parseValidatedBackupJson(jsonText);

    if (!confirmed) {
      return { validated: true, restored: false };
    }

    // 2段階検証通過後に3人用計算ルールが0件の場合のみ三麻プリセット3種を末尾へ補充する（RULE-CMN-001, RULE-00400-006, RULE-00400-013）
    nextRules.appendThreePlayerPresetsIfMissing();
    // 2段階検証通過後にフリー計算ルールが0件の場合のみフリー用プリセット3種を末尾へ補充する（RULE-CMN-001, RULE-00400-006, RULE-FREE-001）
    nextFreeRules.appendPresetsIfMissing();

    this.#players = nextPlayers;
    this.#rules = nextRules;
    this.#sessions = nextSessions;
    this.#currentSessionId = nextCurrentSessionId;
    this.#freeRules = nextFreeRules;
    this.#freeSessions = nextFreeSessions;
    this.#currentFreeSessionId = nextCurrentFreeSessionId;
    this.#sessionOrderSeq = 0;
    this.#sessionOrderByKey = new Map();
    for (const s of this.#sessions) {
      this.#sessionOrderSeq += 1;
      this.#sessionOrderByKey.set(`set:${s.id()}`, this.#sessionOrderSeq);
    }
    for (const fs of this.#freeSessions) {
      this.#sessionOrderSeq += 1;
      this.#sessionOrderByKey.set(`free:${fs.id()}`, this.#sessionOrderSeq);
    }
    this.save();
    return { validated: true, restored: true };
  }

  /**
   * 確認承認後にセット用プリセット計算ルール8種（4人用5種・3人用3種）およびフリー用プリセット計算ルール3種のみを生成し、プレイヤー台帳0人（`自分` 未設定 `null`）・セットおよびフリー対局セッション0件の状態へ全データ初期化する。
   * 確認がキャンセル（`confirmed !== true`）された場合は既存データを変更せず中止する。
   * @param {{ confirmed?: boolean }} [options] 確認承認オプション
   * @returns {boolean} 初期化を実行した場合は `true`、キャンセル時は `false`
   */
  initializeEmpty(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('初期化オプションはオブジェクトである必要がある');
    }
    const { confirmed = false } = options;
    if (!confirmed) {
      return false;
    }

    const rules = new ScoringRuleList();
    rules.loadPresets();
    const freeRules = new FreeRuleList();
    freeRules.loadPresets();

    this.#players = new PlayerList();
    this.#rules = rules;
    this.#sessions = new GameSessionList();
    this.#currentSessionId = null;
    this.#freeRules = freeRules;
    this.#freeSessions = new FreeSessionList();
    this.#currentFreeSessionId = null;
    this.#sessionOrderSeq = 0;
    this.#sessionOrderByKey = new Map();
    this.save();
    return true;
  }
}
