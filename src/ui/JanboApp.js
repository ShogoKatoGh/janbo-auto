import {
  GameDate,
  HalfGame,
  JanboStore,
  PointValue,
  RawScore,
  ScoringRule,
  YenAmount,
} from '../domain/index.js';

/**
 * 雀簿Autoの4画面・共通モーダル・トースト・オフラインHTML出力を統括する単独完結UIクラスである。
 * ドメインモデルへ全計算と検証を委譲し、帳簿調シンプルUIとフォーカス維持ポップアップ入力を提供する。
 */
export class JanboApp {
  /** @type {HTMLElement} */
  #root;
  /** @type {HTMLElement} */
  #modalRoot;
  /** @type {HTMLElement} */
  #toastRoot;
  /** @type {Storage|null} */
  #storage;
  /** @type {JanboStore} */
  #store;
  /** @type {'00100'|'00200'|'00300'|'00400'} */
  #activeScreen;
  /** @type {string|null} */
  #bootError;
  /** @type {string|null} */
  #inlineBannerError;
  /** @type {boolean} */
  #isSubmitting;
  /** @type {number|null} */
  #toastTimer;
  /** @type {object|null} */
  #activeModal;
  /** @type {object|null} */
  #inlineDraft;
  /** @type {string|null} */
  #editingGameId;
  /** @type {string|null} */
  #inlineDraftSessionId;
  /** @type {'all'|'year'|'month'|'current'} */
  #statsPeriod;
  /** @type {'totalPoints'|'netProfit'|'gamesPlayed'|'averageRank'|'topRate'|'rentaiRate'|'avoidLastRate'} */
  #statsSortKey;
  /** @type {'asc'|'desc'} */
  #statsSortDirection;
  /** @type {Set<string>} */
  #hiddenGraphPlayerIds;
  /** @type {number} */
  #newPlayerColorIdx;
  /** @type {number} */
  #idCounter;

  /**
   * 描画先DOM要素群とローカルストレージ接続を受け取りアプリケーションオブジェクトを生成する。
   * 画面状態・集計条件・インラインドラフト状態を初期化してイベント委譲を待機する。
   * @param {{
   *   root: HTMLElement,
   *   modalRoot: HTMLElement,
   *   toastRoot: HTMLElement,
   *   storage?: Storage|null
   * }} options アプリケーション初期化オプション
   */
  constructor(options) {
    if (!options || !options.root || !options.modalRoot || !options.toastRoot) {
      throw new Error('描画先の root・modalRoot・toastRoot 要素が必須である');
    }
    this.#root = options.root;
    this.#modalRoot = options.modalRoot;
    this.#toastRoot = options.toastRoot;
    this.#storage = options.storage ?? null;
    this.#store = new JanboStore({ storage: this.#storage });
    this.#activeScreen = '00100';
    this.#bootError = null;
    this.#inlineBannerError = null;
    this.#isSubmitting = false;
    this.#toastTimer = null;
    this.#activeModal = null;
    this.#inlineDraft = null;
    this.#editingGameId = null;
    this.#inlineDraftSessionId = null;
    this.#statsPeriod = 'all';
    this.#statsSortKey = 'totalPoints';
    this.#statsSortDirection = 'desc';
    this.#hiddenGraphPlayerIds = new Set();
    this.#newPlayerColorIdx = 0;
    this.#idCounter = 1;
  }

  /**
   * アプリケーションを起動し、イベントリスナ登録・保存データ読込・初回描画を実行する。
   * ローカルストレージが空かつ埋め込みJSONデータが存在する場合は検証復元し、破損検知時は暗黙上書きせずエラー画面で停止する。
   */
  mount() {
    this.bindEvents();
    try {
      const existingRaw = this.#storage ? this.#storage.getItem('janbo_auto_state_v1') : null;
      const embeddedEl = document.getElementById('janbo-embedded-state');
      const embeddedText = embeddedEl ? embeddedEl.textContent.trim() : '';

      if ((existingRaw === null || existingRaw === undefined) && embeddedText.length > 0) {
        this.#store.importJson(embeddedText, { confirmed: true });
      } else {
        this.#store.load();
      }
      this.#bootError = null;
      this.resetInlineDraftForCurrentSession();
    } catch (err) {
      this.#bootError = err instanceof Error ? err.message : String(err);
    }
    this.render();
  }

  /**
   * ルート要素・モーダル要素・キーボードイベントへ操作ハンドラを登録する。
   * イベント委譲によりタブ切替・入力文字サニタイズ・フォーカス自動入力・精算更新・モーダル操作を一元処理する。
   */
  bindEvents() {
    this.#root.addEventListener('click', (event) => this.handleRootClick(event));
    this.#root.addEventListener('keydown', (event) => this.handleNumericKeyDown(event));
    this.#root.addEventListener('input', (event) => this.handleRootInput(event));
    this.#root.addEventListener('change', (event) => this.handleRootChange(event));
    this.#root.addEventListener('submit', (event) => this.handleRootSubmit(event));

    this.#modalRoot.addEventListener('click', (event) => this.handleModalClick(event));
    this.#modalRoot.addEventListener('keydown', (event) => this.handleNumericKeyDown(event));
    this.#modalRoot.addEventListener('focusin', (event) => this.handleModalFocusIn(event));
    this.#modalRoot.addEventListener('input', (event) => this.handleModalInput(event));
    this.#modalRoot.addEventListener('change', (event) => this.handleModalInput(event));
    this.#modalRoot.addEventListener('submit', (event) => this.handleModalSubmit(event));

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.#activeModal !== null) {
        event.preventDefault();
        this.closeModal();
      }
    });

    this.syncVisualViewportMetrics();
    if (
      typeof window !== 'undefined' &&
      window.visualViewport &&
      typeof window.visualViewport.addEventListener === 'function'
    ) {
      window.visualViewport.addEventListener('resize', () => this.syncVisualViewportMetrics());
      window.visualViewport.addEventListener('scroll', () => this.syncVisualViewportMetrics());
    }
  }

  /**
   * `window.visualViewport` の可視領域オフセット・高さをCSSカスタムプロパティへ反映する。
   * モバイルのソフトキーボード展開時に入力ポップアップを見切れさせず可視領域上寄せで収容するために用いる。
   */
  syncVisualViewportMetrics() {
    const docEl = typeof document !== 'undefined' ? document.documentElement : null;
    if (!docEl || !docEl.style || typeof docEl.style.setProperty !== 'function') return;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv || typeof vv.height !== 'number' || !Number.isFinite(vv.height) || vv.height <= 0) {
      docEl.style.setProperty('--vv-top', '0px');
      docEl.style.setProperty('--vv-height', '100dvh');
      return;
    }
    const top = Math.max(0, Math.round(vv.offsetTop ?? 0));
    const height = Math.max(160, Math.round(vv.height));
    docEl.style.setProperty('--vv-top', `${top}px`);
    docEl.style.setProperty('--vv-height', `${height}px`);
  }

  /**
   * チップ入力値または保存済み枚数に対応する表示色トーンクラスを返す。
   * 負の値は赤字、0または空欄は補助色、正の値は標準文字色とする業務ルールに従う。
   * @param {string|number} rawValue チップ枚数または入力文字列
   * @returns {'tone-positive'|'tone-zero'|'tone-negative'} トーンクラス名
   */
  chipToneClass(rawValue) {
    const text = String(rawValue ?? '').trim();
    if (text === '-') return 'tone-negative';
    if (!/^-?\d+$/.test(text)) return 'tone-zero';
    const num = Number(text);
    if (num < 0) return 'tone-negative';
    if (num > 0) return 'tone-positive';
    return 'tone-zero';
  }

  /**
   * 整数入力欄の文字列から許可外文字を即時除外して正規化文字列を返す。
   * 符号付き整数欄は半角数字 `0-9` と先頭 `-` のみ、非負整数欄は半角数字 `0-9` のみ許可する。
   * @param {string} rawValue 入力文字列
   * @param {'signed-int'|'unsigned-int'} mode 数値入力モード
   * @returns {string} サニタイズ済み文字列
   */
  sanitizeIntegerInput(rawValue, mode) {
    const str = String(rawValue ?? '');
    if (mode === 'unsigned-int') {
      return str.replace(/[^0-9]/g, '');
    }
    if (mode === 'signed-int') {
      const hasLeadingMinus = str.startsWith('-');
      const digits = str.replace(/[^0-9]/g, '');
      return hasLeadingMinus ? `-${digits}` : digits;
    }
    throw new Error(`未定義の数値入力モードである: ${String(mode)}`);
  }

  /**
   * 整数入力欄での `keydown` イベントを検証し、許可外のキー入力を即時抑止する。
   * 制御キー・ショートカット・半角数字（および符号付き欄の先頭 `-`）以外の文字入力を `preventDefault` で遮断する。
   * @param {KeyboardEvent} event キー押下イベント
   */
  handleNumericKeyDown(event) {
    const target = event.target;
    const mode = target?.dataset?.numericMode;
    if (!mode) return;

    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const allowedControlKeys = [
      'Backspace',
      'Delete',
      'Tab',
      'Enter',
      'Escape',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Home',
      'End',
      'Process',
      'Unidentified',
    ];
    if (allowedControlKeys.includes(event.key)) return;
    if (/^[0-9]$/.test(event.key)) return;

    if (mode === 'signed-int' && event.key === '-') {
      const value = String(target.value ?? '');
      const start = typeof target.selectionStart === 'number' ? target.selectionStart : value.length;
      const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : value.length;
      const hasRemainingMinus = value.slice(0, start).includes('-') || value.slice(end).includes('-');
      if (start === 0 && !hasRemainingMinus) {
        return;
      }
    }

    event.preventDefault();
  }

  /**
   * メイン画面領域の `input` イベントで数値入力欄の許可外文字を即時除外する。
   * ペーストやIME確定により混入した許可外文字を直ちに取り除く。
   * @param {Event} event 入力イベント
   */
  handleRootInput(event) {
    const target = event.target;
    const mode = target?.dataset?.numericMode;
    if (!mode) return;
    const sanitized = this.sanitizeIntegerInput(target.value, mode);
    if (target.value !== sanitized) {
      target.value = sanitized;
    }
  }

  /**
   * 入力ポップアップ（半荘素点・チップ）内の入力欄へフォーカスが入った際の自動計算入力を処理する。
   * 半荘ポップアップでは差分発生時に直前編集欄以外の欄へ残り素点を、チップポップアップでは自動計算ON時に合計0枚となる値を自動入力して全選択する。
   * @param {FocusEvent} event フォーカスインイベント
   */
  handleModalFocusIn(event) {
    const target = event.target;
    if (this.#activeModal?.type === 'chip') {
      const pid = target?.dataset?.chipInput;
      if (!pid || !this.#activeModal.autoCalc) return;
      const session = this.#store.currentSession();
      if (!session || !session.hasParticipant(pid)) return;
      if (this.#activeModal.lastEditedPlayerId === pid) return;

      const draftChips = this.#activeModal.draftChips;
      const targetText = String(draftChips[pid] ?? '').trim();
      if (targetText === '-') return;
      for (const memberId of session.participantIdsIterable()) {
        const text = String(draftChips[memberId] ?? '').trim();
        if (memberId !== pid && !/^-?\d+$/.test(text)) return;
        if (memberId === pid && text !== '' && !/^-?\d+$/.test(text)) return;
      }

      const filledRes = session.fillFocusedChipDraftSlot(draftChips, pid, {
        lastEditedPlayerId: this.#activeModal.lastEditedPlayerId,
      });
      if (!filledRes.filled) return;

      this.#activeModal.draftChips = filledRes.chips;
      this.#activeModal.lastEditedPlayerId = null;
      target.value = filledRes.chips[pid];
      if (typeof target.select === 'function') {
        target.select();
      }
      this.syncChipModalDom();
      return;
    }

    if (this.#activeModal?.type !== 'halfGame' || !this.#inlineDraft) return;
    const pid = target?.dataset?.inlineScore;
    if (!pid) return;

    const session = this.#store.currentSession();
    const draft = this.#inlineDraft;
    if (!session || draft.participantIds.length !== 4) return;
    if (!draft.participantIds.includes(pid)) return;
    if (draft.lastEditedPlayerId === pid) return;

    const targetEntry = draft.entriesByPlayer.get(pid);
    if (!targetEntry) return;
    const targetText = targetEntry.hundredsInput === null ? '' : String(targetEntry.hundredsInput).trim();
    if (targetText === '-') return;

    const draftInputs = draft.participantIds.map((id) => {
      const e = draft.entriesByPlayer.get(id);
      const text = e.hundredsInput === null ? null : String(e.hundredsInput).trim();
      return {
        playerId: id,
        hundredsInput: text === '' ? null : text,
        autoFilled: e.autoFilled,
        manuallyEdited: e.manuallyEdited,
      };
    });

    const hasInvalidOther = draftInputs.some(
      (item) =>
        item.playerId !== pid &&
        (item.hundredsInput === null || item.hundredsInput === '-' || !/^-?\d+$/.test(item.hundredsInput))
    );
    if (hasInvalidOther) return;
    if (targetText !== '' && !/^-?\d+$/.test(targetText)) return;

    const rule = this.#store.rules().getById(session.ruleId());
    const filledRes = session.fillFocusedDraftSlot(draftInputs, pid, rule, {
      lastEditedPlayerId: draft.lastEditedPlayerId,
    });
    if (!filledRes.filled) return;

    const updatedTarget = filledRes.entries.find((item) => item.playerId === pid);
    if (!updatedTarget) return;

    targetEntry.hundredsInput = updatedTarget.hundredsInput;
    targetEntry.autoFilled = updatedTarget.autoFilled;
    targetEntry.manuallyEdited = updatedTarget.manuallyEdited;
    draft.lastEditedPlayerId = null;

    target.value = updatedTarget.hundredsInput ?? '';
    const wrapEl = this.#modalRoot.querySelector(`[data-inline-wrap="${CSS.escape(pid)}"]`);
    if (wrapEl) {
      wrapEl.classList.toggle('is-autofilled', updatedTarget.autoFilled && !updatedTarget.manuallyEdited);
    }
    if (typeof target.select === 'function') {
      target.select();
    }
    this.syncInlineDraftDom();
  }

  /**
   * 動的文字列のHTML特殊文字をエスケープしてXSSを防止する。
   * すべてのユーザー入力値および計算結果文字列のテンプレート埋め込みに用いる。
   * @param {unknown} value エスケープ対象の値
   * @returns {string} HTMLエスケープ済み文字列
   */
  escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * 一意なクライアントID文字列を発行する。
   * 新規プレイヤー・カスタムルール・対局セッション・半荘のID採番に用いる。
   * @param {string} prefix 接頭辞
   * @returns {string} 一意ID
   */
  generateId(prefix) {
    this.#idCounter += 1;
    return `${prefix}-${Date.now().toString(36)}-${this.#idCounter.toString(36)}`;
  }

  /**
   * 画面下部の共通トースト通知を表示する。
   * 正常通知とエラー通知を視覚的に区別し、一定時間後に自動消去する。
   * @param {string} message 表示メッセージ
   * @param {{ isError?: boolean }} [options] 表示種別オプション
   */
  showToast(message, options = {}) {
    const isError = Boolean(options?.isError);
    if (this.#toastTimer !== null) {
      window.clearTimeout(this.#toastTimer);
    }
    this.#toastRoot.innerHTML = `<div class="toast-box ${isError ? 'is-error' : ''}" role="${isError ? 'alert' : 'status'}" aria-live="polite">${this.escapeHtml(message)}</div>`;
    this.#toastTimer = window.setTimeout(() => {
      this.#toastRoot.innerHTML = '';
      this.#toastTimer = null;
    }, 3200);
  }

  /**
   * 共通モーダルを開いて描画する。
   * 確認ダイアログ・対局設定・ルール編集・改名・テキストコピーの各モーダルを統一管理する。
   * @param {object} modalState モーダル定義状態
   */
  openModal(modalState) {
    this.#activeModal = modalState;
    if (modalState?.type === 'halfGame' || modalState?.type === 'chip') {
      this.syncVisualViewportMetrics();
    }
    this.renderModal();
  }

  /**
   * 現在開いている共通モーダルを閉じる。
   * キャンセル操作や `Escape` キー押下時に用いる。
   */
  closeModal() {
    this.#activeModal = null;
    this.#modalRoot.innerHTML = '';
    this.#editingGameId = null;
  }

  /**
   * 現在選択中の対局セッション向けに新規インライン半荘入力ドラフトを初期化する。
   * 初回半荘は先頭4人、2戦目以降は直前半荘の参加4人を初期選択する。
   */
  resetInlineDraftForCurrentSession() {
    const session = this.#store.currentSession();
    this.#editingGameId = null;
    if (!session) {
      this.#inlineDraft = null;
      this.#inlineDraftSessionId = null;
      return;
    }
    const defaultPlayers = session.defaultNextParticipants(this.#store.players());
    const participantIds = [];
    for (const player of defaultPlayers) {
      participantIds.push(player.id());
    }
    const entriesByPlayer = new Map();
    for (const pid of session.participantIdsIterable()) {
      entriesByPlayer.set(pid, {
        hundredsInput: null,
        autoFilled: false,
        manuallyEdited: false,
        bustedBy: null,
        yakitori: false,
      });
    }
    this.#inlineDraftSessionId = session.id();
    this.#inlineDraft = {
      participantIds,
      entriesByPlayer,
      lastEditedPlayerId: null,
      lastAuxSignature: '',
    };
  }

  /**
   * 既存の半荘データを編集ドラフトへ読み込み、半荘編集ポップアップを開く。
   * 画面遷移なしで素点・参加4人・席順・飛ばし相手・焼き鳥を修正できるようにする。
   * @param {string} gameId 編集対象の半荘ID
   */
  startInlineEditGame(gameId) {
    const session = this.#store.currentSession();
    if (!session) return;
    const game = session.gameById(gameId);
    const participantIds = [];
    const entriesByPlayer = new Map();
    for (const pid of session.participantIdsIterable()) {
      entriesByPlayer.set(pid, {
        hundredsInput: null,
        autoFilled: false,
        manuallyEdited: false,
        bustedBy: null,
        yakitori: false,
      });
    }
    for (const entry of game) {
      participantIds.push(entry.playerId());
      entriesByPlayer.set(entry.playerId(), {
        hundredsInput: entry.rawScore().toHundredsString(),
        autoFilled: false,
        manuallyEdited: true,
        bustedBy: entry.bustedBy(),
        yakitori: entry.yakitori(),
      });
    }
    this.#editingGameId = game.id();
    this.#inlineDraftSessionId = session.id();
    this.#inlineDraft = {
      participantIds,
      entriesByPlayer,
      lastEditedPlayerId: null,
      lastAuxSignature: '',
    };
    this.openModal({
      type: 'halfGame',
      mode: 'edit',
      gameId: game.id(),
      title: `#${game.gameNumber()} 編集`,
    });
  }

  /**
   * 新規半荘の点数入力ポップアップを開く。
   * 参加4人初期選択と空欄ドラフトを用意してモーダル表示する。
   */
  openNewHalfGameModal() {
    const session = this.#store.currentSession();
    if (!session) return;
    this.resetInlineDraftForCurrentSession();
    this.openModal({
      type: 'halfGame',
      mode: 'create',
      gameId: null,
      title: `#${session.gameCount() + 1} 点数入力`,
    });
  }

  /**
   * チップ増減を表形式で一括入力するポップアップを開く。
   * 現在の保存済み枚数をドラフトへ複写し、自動計算を初期ONとしてモーダルを表示する。
   * @param {string|null} [focusPlayerId] 初期フォーカス対象のプレイヤーID
   */
  openChipModal(focusPlayerId = null) {
    const session = this.#store.currentSession();
    if (!session) return;
    /** @type {Record<string, string>} */
    const draftChips = {};
    for (const pid of session.participantIdsIterable()) {
      draftChips[pid] = String(session.chipOf(pid));
    }
    this.openModal({
      type: 'chip',
      focusPlayerId,
      autoCalc: true,
      draftChips,
      lastEditedPlayerId: null,
    });
  }

  /**
   * 画面全体を描画する。
   * 起動時データ破損エラーがある場合は暗黙上書きを行わず専用エラー画面を描画し、正常時は共通ヘッダーと現在画面を描画する。
   * @param {{ skipModal?: boolean }} [options] モーダル再描画省略オプション
   */
  render(options = {}) {
    const skipModal = Boolean(options?.skipModal);
    if (this.#bootError !== null) {
      this.#root.innerHTML = this.renderBootErrorScreen();
      if (!skipModal) {
        this.renderModal();
      }
      return;
    }

    const session = this.#store.currentSession();
    if (session && this.#inlineDraftSessionId !== session.id()) {
      this.resetInlineDraftForCurrentSession();
    } else if (!session) {
      this.#inlineDraft = null;
      this.#inlineDraftSessionId = null;
    }

    let bodyHtml = '';
    if (this.#activeScreen === '00100') {
      bodyHtml = this.renderScoreLedgerScreen();
    } else if (this.#activeScreen === '00200') {
      bodyHtml = this.renderSettlementScreen();
    } else if (this.#activeScreen === '00300') {
      bodyHtml = this.renderStatsScreen();
    } else if (this.#activeScreen === '00400') {
      bodyHtml = this.renderLedgerScreen();
    } else {
      throw new Error(`未定義の画面IDである: ${String(this.#activeScreen)}`);
    }

    const errorBannerHtml = this.#inlineBannerError
      ? `<div class="banner banner-error" role="alert"><span>${this.escapeHtml(this.#inlineBannerError)}</span><button type="button" class="btn btn-ghost" data-action="clear-error">閉じる</button></div>`
      : '';

    this.#root.innerHTML = `
      <div class="app-shell">
        ${this.renderHeader()}
        ${errorBannerHtml}
        <main class="main-content" id="main-content">
          ${bodyHtml}
        </main>
      </div>
    `;

    if (!skipModal) {
      this.renderModal();
    }
  }

  /**
   * 起動時の保存データ破損・不整合エラー画面のHTMLを組み立てる。
   * 暗黙初期化を禁止し、原因表示と明示的な確認付きリカバリ手段のみを提示する。
   * @returns {string} エラー画面HTML
   */
  renderBootErrorScreen() {
    return `
      <div class="app-shell">
        <header class="app-header">
          <div class="header-top">
            <h1 class="app-title">雀簿Auto</h1>
          </div>
        </header>
        <main class="main-content">
          <section class="card">
            <h2 class="card-title">ローカル保存データの読込を停止しました</h2>
            <div class="banner banner-error" role="alert">
              <div>
                <strong>データ整合性エラー:</strong> ${this.escapeHtml(this.#bootError)}
              </div>
            </div>
            <p class="muted">既存の保存データは保護のため自動上書きしていません。以下のいずれかの操作を選択してください。</p>
            <div class="preset-row">
              <button type="button" class="btn" data-action="copy-broken-storage">保存生データを確認・コピー</button>
              <label class="btn btn-primary" for="boot-json-import" ${this.#isSubmitting ? 'aria-disabled="true" aria-busy="true"' : ''}>バックアップJSONから復元</label>
              <input id="boot-json-import" type="file" accept=".json,application/json" class="sr-only" data-action="import-json-file" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''} />
              <button type="button" class="btn" data-action="open-confirm-sample" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>サンプルデータへ復元</button>
              <button type="button" class="btn btn-danger" data-action="open-confirm-init" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>全データを初期化</button>
            </div>
          </section>
        </main>
      </div>
    `;
  }

  /**
   * 単一 `<h1>` を含む共通ヘッダー・対局切替バー・4画面タブナビゲーションのHTMLを組み立てる。
   * 対局切替・新規対局・設定編集・スタンドアロンHTML保存の共通導線を1箇所へ集約する。
   * @returns {string} 共通ヘッダーHTML
   */
  renderHeader() {
    const sessions = [...this.#store.sessions()];
    const currentId = this.#store.currentSessionId();
    const sessionOptions =
      sessions.length === 0
        ? '<option value="">対局セッションなし</option>'
        : sessions
            .map(
              (s) =>
                `<option value="${this.escapeHtml(s.id())}" ${s.id() === currentId ? 'selected' : ''}>${this.escapeHtml(s.date())} ${this.escapeHtml(s.title())} (${s.gameCount()}戦)</option>`
            )
            .join('');

    const navItems = [
      { id: '00100', label: 'スコア帳' },
      { id: '00200', label: '対局精算' },
      { id: '00300', label: '累計成績' },
      { id: '00400', label: '台帳管理' },
    ];

    return `
      <header class="app-header">
        <div class="header-top">
          <h1 class="app-title">雀簿Auto</h1>
          <div class="header-actions">
            <button type="button" class="btn btn-primary" data-action="open-new-session">新規対局</button>
            <button type="button" class="btn" data-action="download-standalone-html">HTML保存</button>
          </div>
        </div>
        <div class="session-bar">
          <label for="session-switcher" class="sr-only">対局セッション切替</label>
          <select id="session-switcher" class="session-select" data-action="switch-session" ${sessions.length === 0 ? 'disabled' : ''}>
            ${sessionOptions}
          </select>
          <button type="button" class="btn" data-action="open-edit-session" ${currentId === null ? 'disabled' : ''}>対局設定</button>
        </div>
        <nav class="nav-tabs" aria-label="メインナビゲーション">
          ${navItems
            .map(
              (item) =>
                `<button type="button" class="tab-btn" data-action="switch-screen" data-screen="${item.id}" ${this.#activeScreen === item.id ? 'aria-current="page"' : ''}>${item.label}</button>`
            )
            .join('')}
        </nav>
      </header>
    `;
  }

  /**
   * 対局スコア帳画面（`00100`）のHTMLを組み立てる。
   * シンプルな1行ルール切替バーと、計算後ポイント＋素点の2項目のみを表示するスコア帳およびポップアップ起動導線を構成する。
   * @returns {string} 画面 `00100` HTML
   */
  renderScoreLedgerScreen() {
    const session = this.#store.currentSession();
    if (!session) {
      return `
        <section class="empty-state">
          <h2 class="card-title">対局セッションがありません</h2>
          <p>「新規対局」ボタンから4〜6人の対局セッションを作成してください。</p>
          <button type="button" class="btn btn-primary" data-action="open-new-session">新規対局を作成</button>
        </section>
      `;
    }

    const rule = this.#store.rules().getById(session.ruleId());
    const settlement = session.settle(rule);
    const participantIds = [...session.participantIdsIterable()];
    const rulesOptions = [...this.#store.rules()]
      .map(
        (r) =>
          `<option value="${this.escapeHtml(r.id())}" ${r.id() === rule.id() ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
      )
      .join('');

    const headerCols = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        return `<th scope="col" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</th>`;
      })
      .join('');

    const gameRowsHtml = [...session.gamesIterable()]
      .map((game) => {
        const calc = settlement.gameCalculation(game.id());
        const cellsHtml = participantIds
          .map((pid) => {
            const entryRes = calc.entryResultFor(pid);
            if (!entryRes) {
              return '<td class="score-cell-absent">—</td>';
            }
            const ptTone = entryRes.totalPoint.displayTone('signed');
            return `
              <td>
                <div class="score-cell-pt num tone-${ptTone}">${this.escapeHtml(entryRes.totalPoint.format({ signed: true }))}</div>
                <div class="score-cell-raw num">${this.escapeHtml(entryRes.rawScore.format())}</div>
              </td>
            `;
          })
          .join('');
        return `
          <tr class="game-row" data-action="edit-game" data-game-id="${this.escapeHtml(game.id())}">
            <th scope="row" class="sticky-col">
              <button type="button" class="game-row-trigger" data-action="edit-game" data-game-id="${this.escapeHtml(game.id())}" aria-label="${game.gameNumber()}戦目を編集">
                #${game.gameNumber()}
              </button>
            </th>
            ${cellsHtml}
          </tr>
        `;
      })
      .join('');

    const footerPtCells = participantIds
      .map((pid) => {
        const stat = settlement.memberStat(pid);
        const tone = stat.totalPoints.displayTone('signed');
        return `<td class="num tone-${tone}">${this.escapeHtml(stat.totalPoints.format({ signed: true }))}</td>`;
      })
      .join('');

    const footerChipCells = participantIds
      .map((pid) => {
        const chips = settlement.memberStat(pid).chips;
        const tone = chips > 0 ? 'positive' : chips < 0 ? 'negative' : 'zero';
        const text = chips > 0 ? `+${chips}` : String(chips);
        const name = this.#store.players().getById(pid).name();
        return `
          <td class="num tone-${tone} chip-cell-interactive">
            <button type="button" class="chip-cell-btn num tone-${tone}" data-action="open-chip-modal" data-player-id="${this.escapeHtml(pid)}" aria-label="${this.escapeHtml(name)}のチップを入力">
              ${this.escapeHtml(text)}
            </button>
          </td>
        `;
      })
      .join('');

    const footerNetCells = participantIds
      .map((pid) => {
        const netYen = settlement.memberStat(pid).netProfitAmount;
        const tone = netYen.displayTone('signed');
        return `<td class="num tone-${tone}">${this.escapeHtml(netYen.format({ signed: true }))}</td>`;
      })
      .join('');

    return `
      <section class="rule-bar" aria-label="適用計算ルール切替">
        <div class="rule-bar-main">
          <select id="active-rule-select" class="rule-bar-select" data-action="change-session-rule" aria-label="適用計算ルール">
            ${rulesOptions}
          </select>
          <button type="button" class="btn rule-bar-btn" data-action="open-active-rule-modal">
            ${rule.isPreset() ? '複製' : '設定'}
          </button>
        </div>
        <div class="rule-bar-tags" aria-label="適用計算ルール設定要約">
          <span class="rule-tag">同点処理: ${this.escapeHtml(rule.tieRuleLabel())}</span>
          <span class="rule-tag">トビ: ${rule.tobiEnabled() ? 'ON' : 'OFF'}</span>
          <span class="rule-tag">焼き鳥: ${rule.yakitoriEnabled() ? 'ON' : 'OFF'}</span>
        </div>
      </section>

      <section class="card score-card" aria-label="対局スコア帳">
        <div class="score-card-head">
          <div class="score-card-meta">
            <h2 class="card-title">${this.escapeHtml(session.title())}</h2>
            <span class="muted num score-card-sub">${this.escapeHtml(session.date())} / ${session.gameCount()}半荘</span>
          </div>
          <div class="score-card-actions">
            <button type="button" class="btn" data-action="open-chip-modal">チップ</button>
            <button type="button" class="btn btn-primary" data-action="open-new-game-modal">＋ 点数入力</button>
          </div>
        </div>
        <div class="score-table-wrap">
          <table class="score-table">
            <thead>
              <tr>
                <th scope="col" class="sticky-col">局</th>
                ${headerCols}
              </tr>
            </thead>
            <tbody>
              ${gameRowsHtml || `<tr><td colspan="${participantIds.length + 1}" class="score-empty-row muted">「＋ 点数入力」から記録してください</td></tr>`}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" class="sticky-col">合計</th>
                ${footerPtCells}
              </tr>
              <tr class="chip-row">
                <th scope="row" class="sticky-col">
                  <button type="button" class="chip-row-trigger" data-action="open-chip-modal" aria-label="チップを入力">チップ</button>
                </th>
                ${footerChipCells}
              </tr>
              <tr>
                <th scope="row" class="sticky-col">収支</th>
                ${footerNetCells}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    `;
  }

  /**
   * 半荘素点入力・編集ポップアップの内部HTMLを組み立てる。
   * 参加4人を横スクロール不要の2列×2行グリッドへ配置し、文字入力時は `syncInlineDraftDom` による差分更新のみを行ってフォーカスを維持する。
   * @param {object} modal 半荘モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderHalfGameModalContent(modal) {
    const session = this.#store.currentSession();
    const draft = this.#inlineDraft;
    if (!session || !draft) return '';
    const isEditing = modal.mode === 'edit';

    const scoreItems = draft.participantIds
      .map((pid) => {
        const playerName = this.#store.players().getById(pid).name();
        const entry = draft.entriesByPlayer.get(pid);
        const val = entry?.hundredsInput ?? '';
        const autoClass = entry?.autoFilled && !entry?.manuallyEdited ? 'is-autofilled' : '';
        return `
          <div class="inline-score-card">
            <label class="inline-score-name" for="inline-score-${this.escapeHtml(pid)}" title="${this.escapeHtml(playerName)}">${this.escapeHtml(playerName)}</label>
            <div class="inline-score-box">
              <button type="button" class="sign-btn" data-action="toggle-sign" data-player-id="${this.escapeHtml(pid)}" aria-label="${this.escapeHtml(playerName)}の符号切替">±</button>
              <div class="hundreds-wrap ${autoClass}" data-inline-wrap="${this.escapeHtml(pid)}">
                <input
                  id="inline-score-${this.escapeHtml(pid)}"
                  type="text"
                  inputmode="numeric"
                  data-numeric-mode="signed-int"
                  class="hundreds-input num"
                  data-inline-score="${this.escapeHtml(pid)}"
                  aria-label="${this.escapeHtml(playerName)}の素点（百点単位）"
                  value="${this.escapeHtml(val)}"
                  placeholder="250"
                />
                <span class="hundreds-suffix">00</span>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">${this.escapeHtml(modal.title)}</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
      </div>
      <div class="inline-popup-body">
        <div class="inline-score-grid">
          ${scoreItems}
        </div>
        <div class="inline-aux-stack" data-inline-aux-stack>
          <div data-inline-aux></div>
          <span class="inline-diff-status num" data-inline-diff></span>
        </div>
      </div>
      <div class="modal-footer">
        ${
          isEditing
            ? `<button type="button" class="btn btn-danger" data-action="confirm-delete-game" data-game-id="${this.escapeHtml(modal.gameId)}">削除</button>
               <button type="button" class="btn" data-action="close-modal">キャンセル</button>`
            : `<button type="button" class="btn" data-action="clear-inline-draft">クリア</button>`
        }
        <button type="button" class="btn btn-primary" data-action="submit-inline-game" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>
          ${isEditing ? '保存' : '記録'}
        </button>
      </div>
    `;
  }

  /**
   * チップ増減入力ポップアップの内部HTMLを表形式で組み立てる。
   * ヘッダー（タイトル＋自動計算切替）、全参加メンバー横1列の現在・変更後表、合計ズレ行、およびキャンセル・確定2等分フッターのみで構成する。
   * @param {object} modal チップモーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderChipModalContent(modal) {
    const session = this.#store.currentSession();
    if (!session) return '';
    const participantIds = [...session.participantIdsIterable()];
    const draftChips = modal.draftChips ?? {};
    const submitBusyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';

    const personSvg =
      '<svg class="chip-person-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="currentColor" /><path d="M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" fill="currentColor" /></svg>';

    const memberCols = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        return `
          <th scope="col" class="chip-sheet-member-col" title="${this.escapeHtml(name)}">
            <div class="chip-member-head">
              ${personSvg}
              <span class="chip-member-name">${this.escapeHtml(name)}</span>
            </div>
          </th>
        `;
      })
      .join('');

    const currentCells = participantIds
      .map((pid) => {
        const saved = session.chipOf(pid);
        const tone = this.chipToneClass(saved);
        const text = saved > 0 ? `+${saved}` : String(saved);
        return `<td class="chip-sheet-current num ${tone}">${this.escapeHtml(text)}<span class="chip-sheet-unit">枚</span></td>`;
      })
      .join('');

    const draftCells = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        const raw = draftChips[pid] ?? String(session.chipOf(pid));
        const tone = this.chipToneClass(raw);
        return `
          <td class="chip-sheet-edit-cell">
            <div class="chip-sheet-input-wrap">
              <input
                id="modal-chip-${this.escapeHtml(pid)}"
                type="text"
                inputmode="numeric"
                data-numeric-mode="signed-int"
                data-chip-input="${this.escapeHtml(pid)}"
                class="chip-sheet-input num ${tone}"
                aria-label="${this.escapeHtml(name)}の変更後チップ枚数"
                value="${this.escapeHtml(raw)}"
              />
              <span class="chip-sheet-unit">枚</span>
            </div>
          </td>
        `;
      })
      .join('');

    return `
      <div class="modal-header chip-sheet-header">
        <h2 id="janbo-modal-title" class="modal-title">チップ</h2>
        <label class="chip-auto-toggle">
          <input type="checkbox" data-action="toggle-chip-autocalc" ${modal.autoCalc ? 'checked' : ''} />
          <span>自動計算</span>
        </label>
      </div>
      <table class="chip-sheet-table">
        <thead>
          <tr>
            <th scope="col" class="chip-sheet-label-col"><span class="sr-only">項目</span></th>
            ${memberCols}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" class="chip-sheet-row-label">現在</th>
            ${currentCells}
          </tr>
          <tr>
            <th scope="row" class="chip-sheet-row-label">変更後</th>
            ${draftCells}
          </tr>
        </tbody>
      </table>
      <div class="chip-sum-line num tone-negative" data-chip-sum-status></div>
      <div class="modal-footer chip-sheet-footer">
        <button type="button" class="btn" data-action="close-modal">キャンセル</button>
        <button type="button" class="btn btn-primary" data-action="submit-chip-modal" ${submitBusyAttr}>確定</button>
      </div>
    `;
  }

  /**
   * チップ入力ポップアップ内の入力値色トーンおよび合計ズレ行のみをDOM差分更新する。
   * モーダル全体の再描画を避け、連続入力中のフォーカスとキーボード表示を維持する。
   */
  syncChipModalDom() {
    const session = this.#store.currentSession();
    const modal = this.#activeModal;
    if (!session || modal?.type !== 'chip') return;

    let allValid = true;
    let totalSum = 0;

    for (const pid of session.participantIdsIterable()) {
      const raw = String(modal.draftChips[pid] ?? '').trim();
      const tone = this.chipToneClass(raw);
      const inputEl = this.#modalRoot.querySelector(`#modal-chip-${CSS.escape(pid)}`);
      if (inputEl) {
        if (document.activeElement !== inputEl) {
          inputEl.value = raw;
        }
        inputEl.classList.toggle('tone-positive', tone === 'tone-positive');
        inputEl.classList.toggle('tone-zero', tone === 'tone-zero');
        inputEl.classList.toggle('tone-negative', tone === 'tone-negative');
      }
      if (/^-?\d+$/.test(raw)) {
        totalSum += Number(raw);
      } else {
        allValid = false;
      }
    }

    const sumEl = this.#modalRoot.querySelector('[data-chip-sum-status]');
    if (sumEl) {
      if (allValid && totalSum !== 0) {
        sumEl.textContent = `合計ズレ ${totalSum > 0 ? `+${totalSum}` : totalSum}枚`;
      } else {
        sumEl.textContent = '';
      }
    }
  }

  /**
   * 半荘入力ポップアップ内の計算結果・自動計算値・差分表示・条件付き補助入力領域をDOM差分更新する。
   * ポップアップ全体の再描画を避け、入力中のフォーカスとモバイルキーボード表示を維持する。
   * @param {{ forceAuxRender?: boolean }} [options] 補助領域強制再描画オプション
   */
  syncInlineDraftDom(options = {}) {
    const forceAuxRender = Boolean(options?.forceAuxRender);
    const session = this.#store.currentSession();
    const draft = this.#inlineDraft;
    if (!session || !draft) return;

    const rule = this.#store.rules().getById(session.ruleId());
    const container = this.#modalRoot;
    const diffEl = container.querySelector('[data-inline-diff]');
    const submitBtn = container.querySelector('[data-action="submit-inline-game"]');
    const auxEl = container.querySelector('[data-inline-aux]');
    if (!diffEl || !submitBtn || !auxEl) return;

    const selectedIds = draft.participantIds;
    let draftResult = null;
    let inputErrorText = null;
    let waitingSignNumber = false;

    if (selectedIds.length !== 4) {
      inputErrorText = `参加4人を選択してください（現在 ${selectedIds.length}人）`;
    } else {
      const hasInvalidChar = selectedIds.some((pid) => {
        const raw = draft.entriesByPlayer.get(pid).hundredsInput;
        if (raw === null || raw === '' || raw === '-') return false;
        return !/^-?\d+$/.test(raw);
      });
      const hasSignOnlyInput = selectedIds.some((pid) => {
        const raw = draft.entriesByPlayer.get(pid).hundredsInput;
        return raw !== null && String(raw).trim() === '-';
      });

      if (hasInvalidChar) {
        inputErrorText = '素点は数字と先頭マイナス記号のみで入力してください。';
      } else if (hasSignOnlyInput) {
        waitingSignNumber = true;
      } else {
        const draftInputs = selectedIds.map((pid) => {
          const e = draft.entriesByPlayer.get(pid);
          const text = e.hundredsInput === null ? null : String(e.hundredsInput).trim();
          return {
            playerId: pid,
            hundredsInput: text === '' ? null : text,
            autoFilled: e.autoFilled,
            manuallyEdited: e.manuallyEdited,
          };
        });

        try {
          draftResult = session.recalculateInlineDraft(draftInputs, rule);
          for (const item of draftResult.entries) {
            const stateEntry = draft.entriesByPlayer.get(item.playerId);
            const inputEl = container.querySelector(`[data-inline-score="${CSS.escape(item.playerId)}"]`);
            const wrapEl = container.querySelector(`[data-inline-wrap="${CSS.escape(item.playerId)}"]`);

            stateEntry.hundredsInput = item.hundredsInput;
            stateEntry.autoFilled = item.autoFilled;
            stateEntry.manuallyEdited = item.manuallyEdited;
            if (inputEl && document.activeElement !== inputEl) {
              inputEl.value = item.hundredsInput ?? '';
            }
            if (wrapEl) {
              wrapEl.classList.toggle('is-autofilled', item.autoFilled && !item.manuallyEdited);
            }
          }
        } catch (err) {
          inputErrorText = err instanceof Error ? err.message : String(err);
        }
      }
    }

    // 差分ステータスおよび確定ボタン更新（通常時の説明文言は表示せず、異常・不一致のみ表示する）
    if (inputErrorText) {
      diffEl.textContent = inputErrorText;
      diffEl.className = 'inline-diff-status num tone-negative';
      submitBtn.disabled = true;
    } else if (waitingSignNumber) {
      diffEl.textContent = '数値を入力してください';
      diffEl.className = 'inline-diff-status num tone-zero';
      submitBtn.disabled = true;
    } else if (draftResult && draftResult.rawSum !== null) {
      if (draftResult.diff === 0) {
        diffEl.textContent = '';
        diffEl.className = 'inline-diff-status num';
        submitBtn.disabled = this.#isSubmitting;
      } else {
        const sign = draftResult.diff > 0 ? `+${draftResult.diff.toLocaleString('en-US')}` : draftResult.diff.toLocaleString('en-US');
        diffEl.textContent = `合計差 ${sign}点`;
        diffEl.className = 'inline-diff-status num tone-negative';
        submitBtn.disabled = true;
      }
    } else {
      diffEl.textContent = '';
      diffEl.className = 'inline-diff-status num';
      submitBtn.disabled = true;
    }
    if (this.#isSubmitting) {
      submitBtn.setAttribute('aria-busy', 'true');
    } else {
      submitBtn.removeAttribute('aria-busy');
    }

    // トビ・同点・焼き鳥・5〜6人参加切替の条件判定および無効な飛ばし相手指定の正規化
    const bustedIds = [];
    const nonBustedIds = [];
    const scoreCountMap = new Map();
    const effectiveScoreCountMap = new Map();
    if (draftResult) {
      for (const item of draftResult.entries) {
        if (item.rawScore !== null) {
          const val = item.rawScore.value();
          scoreCountMap.set(val, (scoreCountMap.get(val) ?? 0) + 1);
          const effVal = rule.showsTobiInput() && !rule.hakoshita() && item.rawScore.isNegative() ? 0 : val;
          effectiveScoreCountMap.set(effVal, (effectiveScoreCountMap.get(effVal) ?? 0) + 1);
          if (rule.showsTobiInput() && item.rawScore.isNegative()) {
            bustedIds.push(item.playerId);
          } else {
            nonBustedIds.push(item.playerId);
          }
        }
      }
    }
    const bustedSet = new Set(bustedIds);
    const nonBustedSet = new Set(nonBustedIds);
    for (const pid of selectedIds) {
      const stateEntry = draft.entriesByPlayer.get(pid);
      if (!stateEntry) continue;
      if (!rule.showsTobiInput() || !bustedSet.has(pid)) {
        stateEntry.bustedBy = null;
      } else if (
        stateEntry.bustedBy !== null &&
        (stateEntry.bustedBy === pid || !nonBustedSet.has(stateEntry.bustedBy))
      ) {
        stateEntry.bustedBy = null;
      }
    }
    const hasTie =
      [...scoreCountMap.values()].some((count) => count >= 2) ||
      [...effectiveScoreCountMap.values()].some((count) => count >= 2);
    const auxSignature = [
      session.participantCount(),
      selectedIds.join(','),
      rule.showsTobiInput() ? `tobi-on:${bustedIds.join(',')}` : 'tobi-off',
      nonBustedIds.join(','),
      hasTie ? 'tie' : 'no-tie',
      rule.tieRule(),
      rule.showsYakitoriInput() ? 'yaki-on' : 'yaki-off',
    ].join('|');

    if (forceAuxRender || auxSignature !== draft.lastAuxSignature) {
      draft.lastAuxSignature = auxSignature;
      auxEl.innerHTML = this.renderInlineAuxControls(session, rule, bustedIds, nonBustedIds, hasTie);
    }

    const auxStackEl = container.querySelector('[data-inline-aux-stack]');
    if (auxStackEl) {
      const isEmptyStack = auxEl.innerHTML.trim() === '' && diffEl.textContent.trim() === '';
      auxStackEl.classList.toggle('is-empty', isEmptyStack);
    }
  }

  /**
   * 該当条件発生時のみ展開するインライン補助入力（参加4人切替・飛ばし相手・席順指定・焼き鳥）のHTMLを組み立てる。
   * 5人以上対局時のみ参加4人選択を表示し、トビONかつマイナス素点発生時のみ飛ばし相手選択を表示し、席順指定はルールが席順優先かつ同点時のみ表示する。
   * @param {import('../domain/GameSession.js').GameSession} session 対象対局セッション
   * @param {ScoringRule} rule 適用計算ルール
   * @param {string[]} bustedIds トビ該当プレイヤーID一覧
   * @param {string[]} nonBustedIds 非トビプレイヤーID一覧
   * @param {boolean} hasTie 同点有無
   * @returns {string} 補助入力HTML
   */
  renderInlineAuxControls(session, rule, bustedIds, nonBustedIds, hasTie) {
    const draft = this.#inlineDraft;
    const blocks = [];

    // 5〜6人対局時のみの参加4人切替（4人対局時は非表示）
    if (session.participantCount() > 4) {
      const selectedSet = new Set(draft.participantIds);
      const buttons = [...session.participantIdsIterable()]
        .map((pid) => {
          const name = this.#store.players().getById(pid).name();
          const pressed = selectedSet.has(pid);
          return `<button type="button" class="toggle-pill" data-action="toggle-inline-participant" data-player-id="${this.escapeHtml(pid)}" aria-pressed="${pressed ? 'true' : 'false'}" title="${this.escapeHtml(name)}"><span class="ellipsis-text">${this.escapeHtml(name)}</span></button>`;
        })
        .join('');
      blocks.push(`
        <div class="inline-aux-block" data-participant-section>
          <span class="inline-aux-label">参加4人:</span>
          <div class="inline-aux-group">${buttons}</div>
        </div>
      `);
    }

    // トビONかつマイナス素点発生時のみ飛ばし相手単一選択を表示（未発生時・OFF時は非表示）
    if (rule.showsTobiInput() && bustedIds.length > 0) {
      const tobiSelectors = bustedIds
        .map((bustedPid) => {
          const bustedName = this.#store.players().getById(bustedPid).name();
          const entry = draft.entriesByPlayer.get(bustedPid);
          const currentTarget = entry.bustedBy ?? '';
          const options = [
            `<option value="" ${currentTarget === '' ? 'selected' : ''}>なし</option>`,
            ...nonBustedIds
              .filter((pid) => pid !== bustedPid)
              .map((pid) => {
                const name = this.#store.players().getById(pid).name();
                return `<option value="${this.escapeHtml(pid)}" ${currentTarget === pid ? 'selected' : ''}>${this.escapeHtml(name)}</option>`;
              }),
          ].join('');
          return `
            <label class="tobi-select-row">
              <span class="inline-aux-label tobi-player-label" title="${this.escapeHtml(bustedName)}を飛ばした相手">${this.escapeHtml(bustedName)}を飛ばした相手:</span>
              <select class="tobi-select" data-action="change-busted-by" data-player-id="${this.escapeHtml(bustedPid)}">${options}</select>
            </label>
          `;
        })
        .join('');
      blocks.push(`<div class="inline-aux-block tobi-aux-block" data-tobi-section>${tobiSelectors}</div>`);
    }

    // 席順指定はルールが席順優先かつ同点発生時のみ表示する
    if (rule.showsSeatOrderInput(hasTie) && draft.participantIds.length === 4) {
      const seatLabels = ['東', '南', '西', '北'];
      const seatButtons = draft.participantIds
        .map((pid, idx) => {
          const name = this.#store.players().getById(pid).name();
          return `<button type="button" class="btn seat-btn" data-action="rotate-seat" data-seat-index="${idx}" title="${seatLabels[idx]}: ${this.escapeHtml(name)}"><span class="seat-prefix">${seatLabels[idx]}:</span><span class="ellipsis-text">${this.escapeHtml(name)}</span></button>`;
        })
        .join('');
      blocks.push(`
        <div class="inline-aux-block" data-seat-section>
          <span class="inline-aux-label">席順:</span>
          <div class="seat-btn-row">${seatButtons}</div>
        </div>
      `);
    }

    // 焼き鳥ON時のみの焼き鳥指定欄
    if (rule.showsYakitoriInput() && draft.participantIds.length === 4) {
      const yakiButtons = draft.participantIds
        .map((pid) => {
          const name = this.#store.players().getById(pid).name();
          const checked = Boolean(draft.entriesByPlayer.get(pid)?.yakitori);
          return `<button type="button" class="toggle-pill" data-action="toggle-inline-yakitori" data-player-id="${this.escapeHtml(pid)}" aria-pressed="${checked ? 'true' : 'false'}" title="${this.escapeHtml(name)}"><span class="ellipsis-text">${this.escapeHtml(name)}</span></button>`;
        })
        .join('');
      blocks.push(`
        <div class="inline-aux-block" data-yakitori-section>
          <span class="inline-aux-label">焼き鳥:</span>
          <div class="inline-aux-group">${yakiButtons}</div>
        </div>
      `);
    }

    return blocks.join('');
  }

  /**
   * 対局精算画面（`00200`）のHTMLを組み立てる。
   * 単価設定、チップ入力・0枚調整、立替場代5方式、最小送金リスト・完了チェック・コピー、および収支内訳一覧を構成する。
   * @returns {string} 画面 `00200` HTML
   */
  renderSettlementScreen() {
    const session = this.#store.currentSession();
    if (!session) {
      return `
        <section class="empty-state">
          <h2 class="card-title">精算対象の対局がありません</h2>
          <p>先に「新規対局」から対局セッションを作成してください。</p>
          <button type="button" class="btn btn-primary" data-action="open-new-session">新規対局を作成</button>
        </section>
      `;
    }

    const rule = this.#store.rules().getById(session.ruleId());
    const settlement = session.settle(rule);
    const participantIds = [...session.participantIdsIterable()];
    const ratePresets = [0, 20, 30, 50, 100];
    const chipPresets = [0, 100, 200, 500];
    const feeModes = [
      { id: 'equal', label: '全員で均等割り' },
      { id: 'games', label: '参加半荘数で按分' },
      { id: 'last', label: 'ラス払い' },
      { id: 'top', label: 'トップ払い' },
      { id: 'manual', label: '手動で各自の負担額を指定' },
    ];

    const chipSum = settlement.chipSum();
    const chipStatusHtml =
      chipSum === 0
        ? '<span class="banner banner-success">チップ合計: 0枚</span>'
        : `<span class="banner banner-warning" role="status">合計ズレ ${chipSum > 0 ? `+${chipSum}` : chipSum}枚</span>`;

    const chipRowsHtml = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        const chips = session.chipOf(pid);
        return `
          <div class="member-input-row">
            <span class="member-row-name" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</span>
            <div class="stepper-group">
              <button type="button" class="btn" data-action="step-chip" data-player-id="${this.escapeHtml(pid)}" data-delta="-1" aria-label="${this.escapeHtml(name)}のチップを1枚減らす">−</button>
              <input type="text" inputmode="numeric" data-numeric-mode="signed-int" class="stepper-input num" data-action="change-chip" data-player-id="${this.escapeHtml(pid)}" value="${chips}" aria-label="${this.escapeHtml(name)}のチップ枚数" />
              <button type="button" class="btn" data-action="step-chip" data-player-id="${this.escapeHtml(pid)}" data-delta="1" aria-label="${this.escapeHtml(name)}のチップを1枚増やす">＋</button>
              ${
                chipSum !== 0
                  ? `<button type="button" class="btn" data-action="adjust-chip" data-player-id="${this.escapeHtml(pid)}">調整</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    const feePaidRowsHtml = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        const paid = session.feePaidOf(pid);
        return `
          <div class="member-input-row">
            <label class="member-row-name" for="fee-paid-${this.escapeHtml(pid)}" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</label>
            <input id="fee-paid-${this.escapeHtml(pid)}" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="money-input num" data-action="change-fee-paid" data-player-id="${this.escapeHtml(pid)}" value="${paid}" />
          </div>
        `;
      })
      .join('');

    const manualFeeSectionHtml =
      session.feeSplitMode() === 'manual'
        ? `
          <div class="field">
            <h3 class="section-subtitle">各自の場代負担額（手動指定）</h3>
            ${
              settlement.hasManualFeeMismatch()
                ? `<div class="banner banner-warning" role="status">${this.escapeHtml(settlement.warningMessage())}</div>`
                : `<div class="banner banner-success">負担額合計: ${new YenAmount(settlement.feeShareSum()).format({ withUnit: true })}（場代総額と一致）</div>`
            }
            ${participantIds
              .map((pid) => {
                const name = this.#store.players().getById(pid).name();
                const manual = session.manualFeeShareOf(pid);
                return `
                  <div class="member-input-row">
                    <label class="member-row-name" for="manual-fee-${this.escapeHtml(pid)}" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</label>
                    <input id="manual-fee-${this.escapeHtml(pid)}" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="money-input num" data-action="change-manual-fee" data-player-id="${this.escapeHtml(pid)}" value="${manual}" />
                  </div>
                `;
              })
              .join('')}
          </div>
        `
        : '';

    let transferCardBodyHtml = '';
    if (settlement.isTransferSuppressed()) {
      transferCardBodyHtml = `
        <div class="banner banner-warning" role="status">
          <span>${this.escapeHtml(settlement.warningMessage())} 不一致を解消すると最小送金リストとコピー出力が有効になります。</span>
        </div>
      `;
    } else if (settlement.transferCount() === 0) {
      transferCardBodyHtml = '<div class="empty-state"><p>送金はありません（全員の精算差額が0円です）。</p></div>';
    } else {
      transferCardBodyHtml = `
        <div class="transfer-list">
          ${[...settlement]
            .map((item) => {
              const fromName = this.#store.players().getById(item.fromPlayerId()).name();
              const toName = this.#store.players().getById(item.toPlayerId()).name();
              return `
                <button
                  type="button"
                  class="transfer-row ${item.isSettled() ? 'is-settled' : ''}"
                  data-action="toggle-transfer-settled"
                  data-from-id="${this.escapeHtml(item.fromPlayerId())}"
                  data-to-id="${this.escapeHtml(item.toPlayerId())}"
                  aria-pressed="${item.isSettled() ? 'true' : 'false'}"
                >
                  <span class="transfer-label">${item.isSettled() ? '☑' : '☐'} ${this.escapeHtml(fromName)} → ${this.escapeHtml(toName)}</span>
                  <span class="transfer-amount num">${this.escapeHtml(item.yenAmount().format({ withUnit: true }))}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      `;
    }

    const desktopBreakdownRows = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        const st = settlement.memberStat(pid);
        const gameBal = new YenAmount(st.gameBalance);
        const feeShare = new YenAmount(st.feeShare);
        const feePaid = new YenAmount(st.feePaid);
        return `
          <tr>
            <th scope="row" class="sticky-col" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</th>
            <td class="num">${st.gamesPlayed}戦</td>
            <td class="num tone-${st.totalPoints.displayTone('signed')}">${this.escapeHtml(st.totalPoints.format({ signed: true }))}</td>
            <td class="num tone-${gameBal.displayTone('signed')}">${this.escapeHtml(gameBal.format({ signed: true, withUnit: true }))}</td>
            <td class="num">${this.escapeHtml(feeShare.format({ withUnit: true }))}</td>
            <td class="num">${this.escapeHtml(feePaid.format({ withUnit: true }))}</td>
            <td class="num tone-${st.netProfitAmount.displayTone('signed')}">${this.escapeHtml(st.netProfitAmount.format({ signed: true, withUnit: true }))}</td>
            <td class="num tone-${st.settlementNetAmount.displayTone('signed')}">${this.escapeHtml(st.settlementNetAmount.format({ signed: true, withUnit: true }))}</td>
          </tr>
        `;
      })
      .join('');

    const mobileBreakdownCards = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        const st = settlement.memberStat(pid);
        const gameBal = new YenAmount(st.gameBalance);
        const feeShare = new YenAmount(st.feeShare);
        const feePaid = new YenAmount(st.feePaid);
        return `
          <article class="entity-card">
            <div class="entity-card-head">
              <span class="entity-card-name" title="${this.escapeHtml(name)}">${this.escapeHtml(name)} <span class="muted">(${st.gamesPlayed}戦)</span></span>
              <span class="entity-card-metric num tone-${st.settlementNetAmount.displayTone('signed')}">精算 ${this.escapeHtml(st.settlementNetAmount.format({ signed: true, withUnit: true }))}</span>
            </div>
            <div class="entity-card-grid">
              <div class="kv-pair"><span class="muted">合計pt</span><span class="num tone-${st.totalPoints.displayTone('signed')}">${this.escapeHtml(st.totalPoints.format({ signed: true }))}</span></div>
              <div class="kv-pair"><span class="muted">点棒+チップ</span><span class="num tone-${gameBal.displayTone('signed')}">${this.escapeHtml(gameBal.format({ signed: true, withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">場代負担</span><span class="num">${this.escapeHtml(feeShare.format({ withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">場代立替</span><span class="num">${this.escapeHtml(feePaid.format({ withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">実質収支</span><span class="num tone-${st.netProfitAmount.displayTone('signed')}">${this.escapeHtml(st.netProfitAmount.format({ signed: true, withUnit: true }))}</span></div>
            </div>
          </article>
        `;
      })
      .join('');

    return `
      <section class="card">
        <h2 class="card-title">レート・チップ単価設定</h2>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="rate-input" class="field-label">レート（円 / 1pt）</label>
            <input id="rate-input" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" data-action="change-rate" value="${session.rate()}" />
            <div class="preset-row">
              ${ratePresets
                .map(
                  (val) =>
                    `<button type="button" class="toggle-pill" data-action="set-rate-preset" data-value="${val}" aria-pressed="${session.rate() === val ? 'true' : 'false'}">${val}円</button>`
                )
                .join('')}
            </div>
          </div>
          <div class="field">
            <label for="chip-price-input" class="field-label">チップ単価（円 / 1枚）</label>
            <input id="chip-price-input" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" data-action="change-chip-price" value="${session.chipPrice()}" />
            <div class="preset-row">
              ${chipPresets
                .map(
                  (val) =>
                    `<button type="button" class="toggle-pill" data-action="set-chip-price-preset" data-value="${val}" aria-pressed="${session.chipPrice() === val ? 'true' : 'false'}">${val}円</button>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </section>

      <section class="card">
        <h2 class="card-title">チップ増減入力</h2>
        ${chipStatusHtml}
        <div>${chipRowsHtml}</div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">立替場代支払・割り勘方法</h2>
          <strong class="num">場代総額: ${new YenAmount(settlement.totalFee()).format({ withUnit: true })}</strong>
        </div>
        <div>${feePaidRowsHtml}</div>
        <div class="field">
          <label for="fee-split-select" class="field-label">場代割り勘方法</label>
          <select id="fee-split-select" data-action="change-fee-split-mode">
            ${feeModes
              .map(
                (m) =>
                  `<option value="${m.id}" ${session.feeSplitMode() === m.id ? 'selected' : ''}>${m.label}</option>`
              )
              .join('')}
          </select>
        </div>
        ${manualFeeSectionHtml}
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">最終精算送金リスト</h2>
          <button type="button" class="btn btn-primary" data-action="copy-settlement-text" ${settlement.isTransferSuppressed() ? 'disabled' : ''}>
            精算テキストをコピー
          </button>
        </div>
        ${transferCardBodyHtml}
      </section>

      <section class="card">
        <h2 class="card-title">メンバー別収支・精算内訳</h2>
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col" class="sticky-col">プレイヤー</th>
                <th scope="col">参加半荘</th>
                <th scope="col">合計pt</th>
                <th scope="col">点棒+チップ</th>
                <th scope="col">場代負担</th>
                <th scope="col">場代立替</th>
                <th scope="col">実質収支</th>
                <th scope="col">精算受取/支払</th>
              </tr>
            </thead>
            <tbody>${desktopBreakdownRows}</tbody>
          </table>
        </div>
        <div class="mobile-cards">${mobileBreakdownCards}</div>
      </section>
    `;
  }

  /**
   * 累計成績画面（`00300`）のHTMLを組み立てる。
   * 期間絞込4区分、SVG累積pt推移グラフ・凡例切替、着順分布バー（14%以上ラベル）、およびソート可能ランキング一覧を構成する。
   * @returns {string} 画面 `00300` HTML
   */
  renderStatsScreen() {
    const stats = this.#store.aggregateStats({
      period: this.#statsPeriod,
      sortKey: this.#statsSortKey,
      sortDirection: this.#statsSortDirection,
      hiddenPlayerIds: [...this.#hiddenGraphPlayerIds],
    });

    const periods = [
      { id: 'all', label: '全期間' },
      { id: 'year', label: '今年' },
      { id: 'month', label: '今月' },
      { id: 'current', label: '現在の対局' },
    ];

    const sortColumns = [
      { key: 'totalPoints', label: '累計pt' },
      { key: 'netProfit', label: '実質収支' },
      { key: 'gamesPlayed', label: '半荘' },
      { key: 'averageRank', label: '平均順位' },
      { key: 'topRate', label: 'トップ率' },
      { key: 'rentaiRate', label: '連対率' },
      { key: 'avoidLastRate', label: 'ラス回避' },
    ];

    const periodBarHtml = `
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">集計期間</h2>
          <span class="muted num">${stats.sessionCount}対局 / 計${stats.totalGames}半荘</span>
        </div>
        <div class="preset-row">
          ${periods
            .map(
              (p) =>
                `<button type="button" class="toggle-pill" data-action="set-stats-period" data-period="${p.id}" aria-pressed="${this.#statsPeriod === p.id ? 'true' : 'false'}">${p.label}</button>`
            )
            .join('')}
        </div>
      </section>
    `;

    if (stats.isEmpty) {
      return `
        ${periodBarHtml}
        <section class="empty-state">
          <p>${this.escapeHtml(stats.emptyMessage ?? '対象期間の対局データがありません。')}</p>
        </section>
      `;
    }

    const graphSectionHtml = stats.hasGraphData
      ? `
        <section class="card">
          <h2 class="card-title">累計ポイント推移グラフ</h2>
          <div class="legend-row">
            ${stats.pointTrendSeries
              .map(
                (series) => `
                  <button
                    type="button"
                    class="toggle-pill"
                    data-action="toggle-graph-player"
                    data-player-id="${this.escapeHtml(series.playerId)}"
                    aria-pressed="${series.visible ? 'true' : 'false'}"
                    title="${this.escapeHtml(series.playerName)}"
                  >
                    <span class="color-swatch" style="background: var(--chart-${series.colorIdx});"></span>
                    <span class="ellipsis-text">${this.escapeHtml(series.playerName)}</span>
                  </button>
                `
              )
              .join('')}
          </div>
          <div class="chart-box">
            ${this.renderPointTrendSvg(stats.pointTrendSeries, stats.totalGames)}
          </div>
        </section>

        <section class="card">
          <h2 class="card-title">着順分布</h2>
          <div class="dist-list">
            ${stats.rankDistribution
              .map(
                (row) => `
                  <div class="dist-row">
                    <div class="dist-meta">
                      <strong class="dist-player-name" title="${this.escapeHtml(row.playerName)}">${this.escapeHtml(row.playerName)}</strong>
                      <span class="muted num dist-stats-text">${row.gamesPlayed}戦 / 平均 ${this.escapeHtml(row.averageRankDisplay)}位（${row.segments.map((s) => `${s.rank}位:${s.count}`).join(' ')}）</span>
                    </div>
                    <div class="dist-bar" role="img" aria-label="${this.escapeHtml(row.playerName)}の着順分布">
                      ${row.segments
                        .map((seg) =>
                          seg.count > 0
                            ? `<div class="dist-seg dist-seg-${seg.rank}" style="width: ${seg.percentage}%;">${seg.label ? this.escapeHtml(seg.label) : ''}</div>`
                            : ''
                        )
                        .join('')}
                    </div>
                  </div>
                `
              )
              .join('')}
          </div>
        </section>
      `
      : `
        <section class="card">
          <h2 class="card-title">累計ポイント推移グラフ・着順分布</h2>
          <div class="empty-state"><p>${this.escapeHtml(stats.graphEmptyMessage)}</p></div>
        </section>
      `;

    const sortIndicator = (key) => {
      if (this.#statsSortKey !== key) return '';
      return this.#statsSortDirection === 'asc' ? ' ▲' : ' ▼';
    };

    const desktopRankingRows = stats.ranking
      .map((row) => {
        const netYen = new YenAmount(row.netProfit);
        return `
          <tr>
            <th scope="row" class="sticky-col" title="${this.escapeHtml(row.playerName)}">${this.escapeHtml(row.playerName)}</th>
            <td class="num tone-${row.totalPoints.displayTone('signed')}">${this.escapeHtml(row.totalPoints.format({ signed: true }))}</td>
            <td class="num tone-${netYen.displayTone('signed')}">${this.escapeHtml(netYen.format({ signed: true, withUnit: true }))}</td>
            <td class="num">${row.gamesPlayed}</td>
            <td class="num">${this.escapeHtml(row.averageRankDisplay)}</td>
            <td class="num">${this.escapeHtml(row.topRateDisplay)}</td>
            <td class="num">${this.escapeHtml(row.rentaiRateDisplay)}</td>
            <td class="num">${this.escapeHtml(row.avoidLastRateDisplay)}</td>
            <td class="num">${row.bustedTimes} / ${row.bustedOthersTimes}</td>
            <td class="num">${row.yakitoriTimes}</td>
          </tr>
        `;
      })
      .join('');

    const mobileRankingCards = stats.ranking
      .map((row) => {
        const netYen = new YenAmount(row.netProfit);
        return `
          <article class="entity-card">
            <div class="entity-card-head">
              <span class="entity-card-name" title="${this.escapeHtml(row.playerName)}">${this.escapeHtml(row.playerName)} <span class="muted">(${row.gamesPlayed}戦)</span></span>
              <span class="entity-card-metric num tone-${row.totalPoints.displayTone('signed')}">${this.escapeHtml(row.totalPoints.format({ signed: true }))}pt</span>
            </div>
            <div class="entity-card-grid">
              <div class="kv-pair"><span class="muted">実質収支</span><span class="num tone-${netYen.displayTone('signed')}">${this.escapeHtml(netYen.format({ signed: true, withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">平均順位</span><span class="num">${this.escapeHtml(row.averageRankDisplay)}</span></div>
              <div class="kv-pair"><span class="muted">トップ率</span><span class="num">${this.escapeHtml(row.topRateDisplay)}</span></div>
              <div class="kv-pair"><span class="muted">連対率</span><span class="num">${this.escapeHtml(row.rentaiRateDisplay)}</span></div>
              <div class="kv-pair"><span class="muted">ラス回避</span><span class="num">${this.escapeHtml(row.avoidLastRateDisplay)}</span></div>
              <div class="kv-pair"><span class="muted">飛/飛ばし・焼鳥</span><span class="num">${row.bustedTimes}/${row.bustedOthersTimes}・${row.yakitoriTimes}</span></div>
            </div>
          </article>
        `;
      })
      .join('');

    return `
      ${periodBarHtml}
      ${graphSectionHtml}
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">累計成績ランキング</h2>
          <div class="preset-row">
            <label for="mobile-sort-select" class="sr-only">並び替え項目</label>
            <select id="mobile-sort-select" data-action="change-stats-sort-select">
              ${sortColumns
                .map(
                  (col) =>
                    `<option value="${col.key}" ${this.#statsSortKey === col.key ? 'selected' : ''}>${col.label}${sortIndicator(col.key)}</option>`
                )
                .join('')}
            </select>
            <button type="button" class="btn" data-action="toggle-stats-sort-direction">
              ${this.#statsSortDirection === 'asc' ? '昇順 ▲' : '降順 ▼'}
            </button>
          </div>
        </div>
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col" class="sticky-col">プレイヤー</th>
                ${sortColumns
                  .map(
                    (col) =>
                      `<th scope="col"><button type="button" class="sort-btn" data-action="sort-stats" data-sort-key="${col.key}">${col.label}${sortIndicator(col.key)}</button></th>`
                  )
                  .join('')}
                <th scope="col">飛/飛ばし</th>
                <th scope="col">焼鳥</th>
              </tr>
            </thead>
            <tbody>${desktopRankingRows}</tbody>
          </table>
        </div>
        <div class="mobile-cards">${mobileRankingCards}</div>
      </section>
    `;
  }

  /**
   * 累計ポイント推移折れ線グラフのSVGマークアップを生成する。
   * 外部グラフライブラリを使わず、0pt基準線・Y軸目盛・プレイヤー識別色折れ線・プロット点を描画する。
   * @param {Array<object>} seriesList プレイヤー別推移シリーズ配列
   * @param {number} totalGames 通算半荘数
   * @returns {string} SVG文字列
   */
  renderPointTrendSvg(seriesList, totalGames) {
    const visibleSeries = seriesList.filter((s) => s.visible);
    if (visibleSeries.length === 0) {
      return '<div class="empty-state"><p>表示対象のプレイヤーを凡例から選択してください。</p></div>';
    }

    const width = 640;
    const height = 240;
    const padLeft = 48;
    const padRight = 18;
    const padTop = 16;
    const padBottom = 28;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    let minVal = 0;
    let maxVal = 0;
    for (const s of visibleSeries) {
      for (const pt of s.points) {
        const v = pt.point.value();
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
    }
    const span = Math.max(20, maxVal - minVal);
    const yMin = minVal - span * 0.1;
    const yMax = maxVal + span * 0.1;
    const xPos = (step) => padLeft + (totalGames > 0 ? (step / totalGames) * plotW : 0);
    const yPos = (val) => padTop + ((yMax - val) / (yMax - yMin)) * plotH;

    const zeroY = yPos(0);
    const pathsHtml = visibleSeries
      .map((s) => {
        const coords = s.points.map((pt) => `${xPos(pt.step).toFixed(1)},${yPos(pt.point.value()).toFixed(1)}`).join(' ');
        const dots = s.points
          .map(
            (pt) =>
              `<circle cx="${xPos(pt.step).toFixed(1)}" cy="${yPos(pt.point.value()).toFixed(1)}" r="3.2" fill="var(--chart-${s.colorIdx})" />`
          )
          .join('');
        return `
          <polyline fill="none" stroke="var(--chart-${s.colorIdx})" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="${coords}" />
          ${dots}
        `;
      })
      .join('');

    return `
      <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="累計ポイント推移折れ線グラフ">
        <line x1="${padLeft}" y1="${padTop}" x2="${padLeft}" y2="${height - padBottom}" stroke="var(--border-strong)" stroke-width="1" />
        <line x1="${padLeft}" y1="${zeroY.toFixed(1)}" x2="${width - padRight}" y2="${zeroY.toFixed(1)}" stroke="var(--border-strong)" stroke-dasharray="4 4" stroke-width="1.2" />
        <text x="${padLeft - 6}" y="${(padTop + 10).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">${Math.round(yMax)}</text>
        <text x="${padLeft - 6}" y="${(zeroY + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">0</text>
        <text x="${padLeft - 6}" y="${(height - padBottom).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">${Math.round(yMin)}</text>
        <text x="${padLeft}" y="${height - 8}" text-anchor="start" font-size="11" fill="var(--muted)">0戦</text>
        <text x="${width - padRight}" y="${height - 8}" text-anchor="end" font-size="11" fill="var(--muted)">${totalGames}戦</text>
        ${pathsHtml}
      </svg>
    `;
  }

  /**
   * 台帳管理画面（`00400`）のHTMLを組み立てる。
   * プレイヤー台帳、計算ルール台帳（プリセット不変保護）、およびローカル保存・バックアップ復元カードを構成する。
   * @returns {string} 画面 `00400` HTML
   */
  renderLedgerScreen() {
    const playersHtml = [...this.#store.players()]
      .map((player) => {
        const referenced = this.#store.sessions().isPlayerReferenced(player.id());
        const paletteSwatches = [0, 1, 2, 3, 4, 5]
          .map(
            (idx) =>
              `<button type="button" class="color-choice" style="background: var(--chart-${idx});" data-action="change-player-color" data-player-id="${this.escapeHtml(player.id())}" data-color-idx="${idx}" aria-label="${this.escapeHtml(player.name())}の識別色${idx + 1}" aria-pressed="${player.colorIdx() === idx ? 'true' : 'false'}"></button>`
          )
          .join('');
        return `
          <div class="ledger-item">
            <div class="ledger-item-main">
              <div class="ledger-player-head">
                <span class="color-swatch" style="background: var(--chart-${player.colorIdx()});"></span>
                <strong class="ellipsis-text" title="${this.escapeHtml(player.name())}">${this.escapeHtml(player.name())}</strong>
                ${referenced ? '<span class="muted ledger-ref-tag">（対局履歴あり）</span>' : ''}
              </div>
              <div class="color-picker-row">${paletteSwatches}</div>
            </div>
            <div class="ledger-item-actions">
              <button type="button" class="btn" data-action="open-rename-player" data-player-id="${this.escapeHtml(player.id())}">改名</button>
              <button type="button" class="btn btn-danger" data-action="confirm-delete-player" data-player-id="${this.escapeHtml(player.id())}" ${referenced ? 'title="対局履歴があるため削除不可"' : ''}>削除</button>
            </div>
          </div>
        `;
      })
      .join('');

    const rulesHtml = [...this.#store.rules()]
      .map((r) => {
        const umaText = [0, 1, 2, 3].map((i) => r.umaAt(i).format({ signed: true })).join('/');
        const summary = `${r.startPoints().format()}持/${r.returnPoints().format()}返・ウマ ${umaText}・${r.roundingUnit()}点(${r.roundingMethod()})・同点処理:${r.tieRuleLabel()}・トビ${r.tobiEnabled() ? 'ON' : 'OFF'}・焼鳥${r.yakitoriEnabled() ? 'ON' : 'OFF'}`;
        return `
          <div class="ledger-item">
            <div class="ledger-item-main">
              <strong class="ledger-item-title">${this.escapeHtml(r.name())} ${r.isPreset() ? '<span class="muted">[プリセット]</span>' : ''}</strong>
              <span class="muted num ledger-item-summary">${this.escapeHtml(summary)}</span>
            </div>
            <div class="ledger-item-actions">
              ${
                r.isPreset()
                  ? `<button type="button" class="btn" data-action="open-view-rule" data-rule-id="${this.escapeHtml(r.id())}">詳細</button>
                     <button type="button" class="btn" data-action="open-duplicate-rule" data-rule-id="${this.escapeHtml(r.id())}">複製</button>`
                  : `<button type="button" class="btn" data-action="open-edit-rule" data-rule-id="${this.escapeHtml(r.id())}">編集</button>
                     <button type="button" class="btn" data-action="open-duplicate-rule" data-rule-id="${this.escapeHtml(r.id())}">複製</button>
                     <button type="button" class="btn btn-danger" data-action="confirm-delete-rule" data-rule-id="${this.escapeHtml(r.id())}">削除</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    const newColorChoices = [0, 1, 2, 3, 4, 5]
      .map(
        (idx) =>
          `<button type="button" class="color-choice" style="background: var(--chart-${idx});" data-action="select-new-player-color" data-color-idx="${idx}" aria-label="新規メンバー識別色${idx + 1}" aria-pressed="${this.#newPlayerColorIdx === idx ? 'true' : 'false'}"></button>`
      )
      .join('');

    const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

    return `
      <section class="card">
        <h2 class="card-title">プレイヤー台帳</h2>
        <form data-form="add-player" class="form-grid">
          <div class="field">
            <label for="new-player-name" class="field-label">新規メンバー名（1〜16文字・重複不可）</label>
            <div class="preset-row">
              <input id="new-player-name" name="name" type="text" maxlength="16" placeholder="例: 山田" required />
              <button type="submit" class="btn btn-primary" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>追加</button>
            </div>
          </div>
          <div class="color-picker-row" aria-label="新規メンバーの識別色選択">
            ${newColorChoices}
          </div>
        </form>
        <div class="ledger-list">${playersHtml}</div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">計算ルール台帳</h2>
          <button type="button" class="btn btn-primary" data-action="open-new-rule">カスタムルール作成</button>
        </div>
        <div class="ledger-list">${rulesHtml}</div>
      </section>

      <section class="card">
        <h2 class="card-title">ローカル保存・データバックアップ</h2>
        <div class="field">
          <h3 class="section-subtitle">スタンドアロンHTML出力（データ内包）</h3>
          <div class="preset-row">
            <button type="button" class="btn btn-primary" data-action="download-standalone-html" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>HTMLをダウンロード</button>
            ${canNativeShare ? `<button type="button" class="btn" data-action="share-standalone-html" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>共有シートで保存</button>` : ''}
            <button type="button" class="btn" data-action="copy-standalone-html" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>HTMLコードをコピー</button>
          </div>
        </div>
        <div class="field">
          <h3 class="section-subtitle">JSONバックアップ入出力</h3>
          <div class="preset-row">
            <button type="button" class="btn" data-action="export-json" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>JSONエクスポート</button>
            <label class="btn" for="ledger-json-import" ${this.#isSubmitting ? 'aria-disabled="true" aria-busy="true"' : ''}>JSONインポート復元</label>
            <input id="ledger-json-import" type="file" accept=".json,application/json" class="sr-only" data-action="import-json-file" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''} />
          </div>
        </div>
        <div class="field">
          <h3 class="section-subtitle">初期化・サンプル復元</h3>
          <div class="preset-row">
            <button type="button" class="btn" data-action="open-confirm-sample">サンプルデータ復元</button>
            <button type="button" class="btn btn-danger" data-action="open-confirm-init">全データ初期化</button>
          </div>
        </div>
      </section>
    `;
  }

  /**
   * アクティブな共通モーダルを描画する。
   * 確認ダイアログ・対局作成編集・計算ルール閲覧編集・プレイヤー改名・テキストコピーの各モーダルに対応する。
   */
  renderModal() {
    const modal = this.#activeModal;
    if (!modal) {
      this.#modalRoot.innerHTML = '';
      return;
    }

    const submitBusyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    let innerHtml = '';
    if (modal.type === 'confirm') {
      innerHtml = `
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">${this.escapeHtml(modal.title)}</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <p class="modal-message">${this.escapeHtml(modal.message)}</p>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal">キャンセル</button>
          <button type="button" class="btn ${modal.danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm-modal-ok" ${submitBusyAttr}>${this.escapeHtml(modal.confirmLabel ?? '実行')}</button>
        </div>
      `;
    } else if (modal.type === 'copyText') {
      innerHtml = `
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">${this.escapeHtml(modal.title)}</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <p class="muted">${this.escapeHtml(modal.description ?? '下のテキストを選択してコピーしてください。')}</p>
        <textarea rows="10" readonly data-copy-textarea>${this.escapeHtml(modal.text)}</textarea>
        <div class="modal-footer">
          <button type="button" class="btn btn-primary" data-action="select-copy-textarea">全選択してコピー</button>
          <button type="button" class="btn" data-action="close-modal">閉じる</button>
        </div>
      `;
    } else if (modal.type === 'renamePlayer') {
      innerHtml = `
        <form data-modal-form="rename-player">
          <div class="modal-header">
            <h2 id="janbo-modal-title" class="modal-title">プレイヤー改名</h2>
            <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
          </div>
          <div class="field">
            <label for="rename-player-input" class="field-label">新しいプレイヤー名（1〜16文字）</label>
            <input id="rename-player-input" name="name" type="text" maxlength="16" value="${this.escapeHtml(modal.currentName)}" required />
          </div>
          <div class="modal-footer">
            <button type="button" class="btn" data-action="close-modal">キャンセル</button>
            <button type="submit" class="btn btn-primary" ${submitBusyAttr}>保存</button>
          </div>
        </form>
      `;
    } else if (modal.type === 'session') {
      innerHtml = this.renderSessionModalContent(modal);
    } else if (modal.type === 'rule') {
      innerHtml = this.renderRuleModalContent(modal);
    } else if (modal.type === 'halfGame') {
      innerHtml = this.renderHalfGameModalContent(modal);
    } else if (modal.type === 'chip') {
      innerHtml = this.renderChipModalContent(modal);
    }

    const isInputModal = modal.type === 'halfGame' || modal.type === 'chip';
    const backdropClass = isInputModal ? 'modal-backdrop modal-backdrop-input' : 'modal-backdrop';
    const panelClass = [
      'modal-panel',
      isInputModal ? 'modal-panel-input' : '',
      modal.type === 'halfGame' ? 'modal-panel-halfgame' : '',
      modal.type === 'chip' ? 'modal-panel-chip' : '',
    ]
      .filter(Boolean)
      .join(' ');
    this.#modalRoot.innerHTML = `
      <div class="${backdropClass}" data-action="modal-backdrop">
        <div class="${panelClass}" role="dialog" aria-modal="true" aria-labelledby="janbo-modal-title">
          ${innerHtml}
        </div>
      </div>
    `;

    if (modal.type === 'rule') {
      this.updateRuleModalPreview();
    } else if (modal.type === 'halfGame') {
      this.syncInlineDraftDom({ forceAuxRender: true });
    } else if (modal.type === 'chip') {
      this.syncChipModalDom();
      if (modal.focusPlayerId) {
        const targetInput = this.#modalRoot.querySelector(`#modal-chip-${CSS.escape(modal.focusPlayerId)}`);
        if (targetInput) {
          targetInput.focus();
          targetInput.select();
        }
        modal.focusPlayerId = null;
      }
    }
  }

  /**
   * 対局セッション新規作成・設定編集モーダルの内部HTMLを組み立てる。
   * 4〜6人選択、その場での新規メンバー追加、および設定編集時の対局連動削除ボタンを提供する。
   * @param {object} modal セッションモーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderSessionModalContent(modal) {
    const isEdit = modal.mode === 'edit';
    const selectedSet = new Set(modal.playerIds);
    const playerButtons = [...this.#store.players()]
      .map((p) => {
        const selected = selectedSet.has(p.id());
        return `
          <button type="button" class="toggle-pill" data-action="toggle-modal-player" data-player-id="${this.escapeHtml(p.id())}" aria-pressed="${selected ? 'true' : 'false'}" title="${this.escapeHtml(p.name())}">
            <span class="color-swatch" style="background: var(--chart-${p.colorIdx()});"></span>
            <span class="ellipsis-text">${this.escapeHtml(p.name())}</span>
          </button>
        `;
      })
      .join('');

    const ruleOptions = [...this.#store.rules()]
      .map(
        (r) =>
          `<option value="${this.escapeHtml(r.id())}" ${r.id() === modal.ruleId ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
      )
      .join('');

    return `
      <form data-modal-form="session" class="form-grid">
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">${isEdit ? '対局設定を編集' : '新規対局セッション作成'}</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <div class="field">
          <label for="session-title-input" class="field-label">対局タイトル</label>
          <input id="session-title-input" name="title" type="text" value="${this.escapeHtml(modal.title)}" placeholder="空欄時は 無題の対局" />
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="session-date-input" class="field-label">対局日</label>
            <input id="session-date-input" name="date" type="date" value="${this.escapeHtml(modal.date)}" required />
          </div>
          <div class="field">
            <label for="session-rule-input" class="field-label">計算ルール</label>
            <select id="session-rule-input" name="ruleId">${ruleOptions}</select>
          </div>
        </div>
        <div class="field">
          <span class="field-label">参加メンバー（4〜6人選択: 現在 ${modal.playerIds.length}人）</span>
          <div class="preset-row">${playerButtons}</div>
          <div class="preset-row">
            <input type="text" data-inline-new-member maxlength="16" placeholder="その場で新規メンバー追加" aria-label="新規メンバー名" />
            <button type="button" class="btn" data-action="quick-add-member">追加</button>
          </div>
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="session-rate-input" class="field-label">レート（円/pt）</label>
            <input id="session-rate-input" name="rate" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${modal.rate}" required />
          </div>
          <div class="field">
            <label for="session-chip-input" class="field-label">チップ単価（円/枚）</label>
            <input id="session-chip-input" name="chipPrice" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${modal.chipPrice}" required />
          </div>
        </div>
        <div class="field">
          <label for="session-memo-input" class="field-label">メモ（任意）</label>
          <textarea id="session-memo-input" name="memo" rows="2">${this.escapeHtml(modal.memo)}</textarea>
        </div>
        <div class="modal-footer">
          ${isEdit ? `<button type="button" class="btn btn-danger" data-action="confirm-delete-session" data-session-id="${this.escapeHtml(modal.sessionId)}" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>対局を削除</button>` : ''}
          <button type="button" class="btn" data-action="close-modal">キャンセル</button>
          <button type="submit" class="btn btn-primary" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>${isEdit ? '設定を保存' : '対局を作成'}</button>
        </div>
      </form>
    `;
  }

  /**
   * 計算ルール閲覧・作成・複製・編集モーダルの内部HTMLを組み立てる。
   * プリセット閲覧時は入力欄を読み取り専用にし、全モードでサンプル素点によるリアルタイム検算プレビュー領域を設ける。
   * @param {object} modal ルールモーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderRuleModalContent(modal) {
    const readOnly = modal.mode === 'view';
    const d = modal.data;
    const disabledAttr = readOnly ? 'disabled' : '';
    const titleMap = {
      view: '計算ルール詳細（プリセット閲覧専用）',
      create: 'カスタム計算ルール作成',
      duplicate: 'プリセットを複製してカスタム作成',
      edit: 'カスタム計算ルール編集',
    };

    return `
      <form data-modal-form="rule" class="form-grid">
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">${titleMap[modal.mode]}</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <div class="field">
          <label for="rule-name-input" class="field-label">ルール名</label>
          <input id="rule-name-input" name="name" type="text" value="${this.escapeHtml(d.name)}" ${disabledAttr} required />
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="rule-start-input" class="field-label">持ち点（1000点単位）</label>
            <input id="rule-start-input" name="startPoints" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${d.startPoints}" ${disabledAttr} required />
          </div>
          <div class="field">
            <label for="rule-return-input" class="field-label">返し点（1000点単位・持ち点以上）</label>
            <input id="rule-return-input" name="returnPoints" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${d.returnPoints}" ${disabledAttr} required />
          </div>
        </div>
        <div class="field">
          <span class="field-label">ウマ（1位〜4位・降順かつ合計0）</span>
          <div class="form-grid form-grid-2">
            <input name="uma0" type="number" step="0.1" class="num" value="${d.uma[0]}" aria-label="1位ウマ" ${disabledAttr} required />
            <input name="uma1" type="number" step="0.1" class="num" value="${d.uma[1]}" aria-label="2位ウマ" ${disabledAttr} required />
            <input name="uma2" type="number" step="0.1" class="num" value="${d.uma[2]}" aria-label="3位ウマ" ${disabledAttr} required />
            <input name="uma3" type="number" step="0.1" class="num" value="${d.uma[3]}" aria-label="4位ウマ" ${disabledAttr} required />
          </div>
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="rule-unit-select" class="field-label">端数対象位</label>
            <select id="rule-unit-select" name="roundingUnit" ${disabledAttr}>
              ${[100, 500, 1000, 5000, 10000]
                .map((u) => `<option value="${u}" ${Number(d.roundingUnit) === u ? 'selected' : ''}>${u.toLocaleString('en-US')}点単位</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="rule-method-select" class="field-label">端数丸め方式</label>
            <select id="rule-method-select" name="roundingMethod" ${disabledAttr}>
              <option value="none" ${d.roundingMethod === 'none' ? 'selected' : ''}>丸めなし（100点単位専用）</option>
              <option value="goshya" ${d.roundingMethod === 'goshya' ? 'selected' : ''}>五捨六入</option>
              <option value="round" ${d.roundingMethod === 'round' ? 'selected' : ''}>四捨五入</option>
              <option value="floor" ${d.roundingMethod === 'floor' ? 'selected' : ''}>切り捨て</option>
              <option value="ceil" ${d.roundingMethod === 'ceil' ? 'selected' : ''}>切り上げ</option>
            </select>
          </div>
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="rule-tie-select" class="field-label">同点処理</label>
            <select id="rule-tie-select" name="tieRule" ${disabledAttr}>
              <option value="split" ${d.tieRule === 'split' ? 'selected' : ''}>同点折半</option>
              <option value="seat" ${d.tieRule === 'seat' ? 'selected' : ''}>席順優先</option>
            </select>
          </div>
          <div class="field">
            <label for="rule-hako-select" class="field-label">箱下清算</label>
            <select id="rule-hako-select" name="hakoshita" ${disabledAttr}>
              <option value="true" ${d.hakoshita ? 'selected' : ''}>箱下あり</option>
              <option value="false" ${!d.hakoshita ? 'selected' : ''}>箱下なし（0点止め）</option>
            </select>
          </div>
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="rule-tobi-select" class="field-label">トビ設定</label>
            <select id="rule-tobi-select" name="tobiEnabled" ${disabledAttr}>
              <option value="true" ${d.tobiEnabled ? 'selected' : ''}>ON</option>
              <option value="false" ${!d.tobiEnabled ? 'selected' : ''}>OFF</option>
            </select>
          </div>
          <div class="field">
            <label for="rule-tobi-bonus" class="field-label">トビ賞pt</label>
            <input id="rule-tobi-bonus" name="tobiBonus" type="number" min="0" step="0.1" class="num" value="${d.tobiBonus}" ${disabledAttr} required />
          </div>
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="rule-yaki-select" class="field-label">焼き鳥設定</label>
            <select id="rule-yaki-select" name="yakitoriEnabled" ${disabledAttr}>
              <option value="true" ${d.yakitoriEnabled ? 'selected' : ''}>ON</option>
              <option value="false" ${!d.yakitoriEnabled ? 'selected' : ''}>OFF</option>
            </select>
          </div>
          <div class="field">
            <label for="rule-yaki-pen" class="field-label">焼き鳥ペナルティpt</label>
            <input id="rule-yaki-pen" name="yakitoriPenalty" type="number" min="0" step="0.1" class="num" value="${d.yakitoriPenalty}" ${disabledAttr} required />
          </div>
        </div>
        <div class="field">
          <label for="rule-yaki-mode" class="field-label">焼き鳥分配方式</label>
          <select id="rule-yaki-mode" name="yakitoriMode" ${disabledAttr}>
            <option value="top" ${d.yakitoriMode === 'top' ? 'selected' : ''}>トップ総取り</option>
            <option value="split" ${d.yakitoriMode === 'split' ? 'selected' : ''}>非焼き鳥山分け</option>
          </select>
        </div>
        <div class="rule-preview-box" data-rule-preview></div>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal">閉じる</button>
          ${readOnly ? '' : `<button type="submit" class="btn btn-primary" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>ルールを保存</button>`}
        </div>
      </form>
    `;
  }

  /**
   * 計算ルールモーダル内のフォーム入力値からサンプル素点によるリアルタイム検算プレビューを更新する。
   * 入力制約違反がある場合はその場で検証エラー内容を表示する。
   */
  updateRuleModalPreview() {
    const form = this.#modalRoot.querySelector('form[data-modal-form="rule"]');
    const previewEl = this.#modalRoot.querySelector('[data-rule-preview]');
    if (!form || !previewEl) return;

    try {
      const params = this.readRuleFormValues(form);
      const previewRule = new ScoringRule({ ...params, id: 'preview-rule', isPreset: false });
      const base = previewRule.startPoints().value();
      const s1 = base + 17300;
      const s2 = base + 3400;
      const s3 = base - 5200;
      const s4 = base * 4 - s1 - s2 - s3;
      const sampleGame = new HalfGame({
        id: 'preview-game',
        gameNumber: 1,
        entries: [
          { playerId: 'a', seatOrder: 0, rawScore: s1, bustedBy: null, yakitori: false },
          { playerId: 'b', seatOrder: 1, rawScore: s2, bustedBy: null, yakitori: false },
          { playerId: 'c', seatOrder: 2, rawScore: s3, bustedBy: null, yakitori: false },
          { playerId: 'd', seatOrder: 3, rawScore: s4, bustedBy: s4 < 0 ? 'a' : null, yakitori: previewRule.yakitoriEnabled() },
        ],
      });
      const calc = sampleGame.calculate(previewRule);
      const summaryLines = [
        { id: 'a', label: '1位' },
        { id: 'b', label: '2位' },
        { id: 'c', label: '3位' },
        { id: 'd', label: '4位' },
      ]
        .map(({ id, label }) => {
          const r = calc.entryResultFor(id);
          return `${label}(${r.rawScore.format()}): ${r.totalPoint.format({ signed: true })}pt`;
        })
        .join(' / ');
      previewEl.innerHTML = `<strong>検算プレビュー（合計 ${calc.pointSum.format({ signed: false })}pt）:</strong><div class="num">${this.escapeHtml(summaryLines)}</div>`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      previewEl.innerHTML = `<span class="tone-negative">入力エラー: ${this.escapeHtml(msg)}</span>`;
    }
  }

  /**
   * 計算ルールフォーム要素から `ScoringRule` 構築パラメータを抽出する。
   * 空欄および `badInput` は `0` へ暗黙変換せず `NaN` としてドメイン検証へ渡す。
   * @param {HTMLFormElement} form ルールフォーム要素
   * @returns {object} `ScoringRule` 構築用パラメータ
   */
  readRuleFormValues(form) {
    const fd = new FormData(form);
    const readNum = (name) => {
      const el = form.elements.namedItem(name);
      const raw = String(fd.get(name) ?? '').trim();
      if (el && el.validity && el.validity.badInput) {
        return NaN;
      }
      if (raw === '') {
        return NaN;
      }
      return Number(raw);
    };
    const roundingUnit = readNum('roundingUnit');
    const rawMethod = String(fd.get('roundingMethod'));
    const roundingMethod = roundingUnit === 100 ? 'none' : rawMethod;
    return {
      name: String(fd.get('name') ?? ''),
      startPoints: readNum('startPoints'),
      returnPoints: readNum('returnPoints'),
      uma: [readNum('uma0'), readNum('uma1'), readNum('uma2'), readNum('uma3')],
      roundingUnit,
      roundingMethod,
      tieRule: String(fd.get('tieRule')),
      tobiEnabled: String(fd.get('tobiEnabled')) === 'true',
      tobiBonus: readNum('tobiBonus'),
      hakoshita: String(fd.get('hakoshita')) === 'true',
      yakitoriEnabled: String(fd.get('yakitoriEnabled')) === 'true',
      yakitoriPenalty: readNum('yakitoriPenalty'),
      yakitoriMode: String(fd.get('yakitoriMode')),
    };
  }

  /**
   * 現在のアプリケーション本体とローカル保存データ一式を内包したスタンドアロンHTML文字列を生成する。
   * 埋め込みJSONの `<` およびUnicode行区切り文字をエスケープし、外部依存ゼロでオフライン単一ファイル実行できるHTMLを構築する。
   * @returns {string} スタンドアロンHTML文字列
   */
  buildStandaloneHtml() {
    const styleEl = document.getElementById('janbo-app-styles');
    const bundleEl = document.getElementById('janbo-app-bundle');
    if (!styleEl || !bundleEl) {
      throw new Error('スタンドアロンHTML出力に必要なスタイルまたはスクリプト要素が見つからない');
    }
    const closeScriptTag = '<' + '/script>';
    const safeStateJson = this.#store
      .exportJson()
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    return [
      '<!DOCTYPE html>',
      '<html lang="ja">',
      '<head>',
      '  <meta charset="UTF-8" />',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
      '  <title>雀簿Auto — 麻雀スコア・精算スコア帳</title>',
      `  <style id="janbo-app-styles">${styleEl.textContent}</style>`,
      '</head>',
      '<body>',
      '  <div id="app"></div>',
      '  <div id="modal-root"></div>',
      '  <div id="toast-root" class="toast-root"></div>',
      `  <script id="janbo-embedded-state" type="application/json">${safeStateJson}${closeScriptTag}`,
      `  <script id="janbo-app-bundle">${bundleEl.textContent}${closeScriptTag}`,
      '</body>',
      '</html>',
    ].join('\n');
  }

  /**
   * 指定テキストをクリップボードへコピーし、権限不在や失敗時は選択コピー用共通モーダルを開く。
   * 無言失敗を防ぎ、全ブラウザ環境で確実にテキストをコピーできるようにする。
   * @param {string} text コピー対象テキスト
   * @param {string} title フォールバックモーダル見出し
   */
  async copyTextWithFallback(text, title) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        this.showToast(`${title}をクリップボードへコピーしました。`);
        return;
      }
      throw new Error('クリップボードAPIが利用不可である');
    } catch {
      this.openModal({
        type: 'copyText',
        title,
        description: '自動コピーできない環境のため、下のテキストを選択してコピーしてください。',
        text,
      });
    }
  }

  /**
   * 文字列データをUTF-8ファイルとしてブラウザからダウンロード出力する。
   * JSONバックアップ出力およびスタンドアロンHTML出力に用いる。
   * @param {string} content 出力ファイル本文
   * @param {string} fileName ダウンロードファイル名
   * @param {string} mimeType MIMEタイプ
   */
  downloadTextFile(content, fileName, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /**
   * メイン画面領域のクリックイベントをアクション別に処理する。
   * タブ切替・インライン操作・精算操作・累計集計操作・台帳保守・バックアップ操作を委譲する。
   * @param {MouseEvent} event クリックイベント
   */
  handleRootClick(event) {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    try {
      this.#inlineBannerError = null;

      if (action === 'clear-error') {
        this.render();
      } else if (action === 'switch-screen') {
        this.#activeScreen = target.dataset.screen;
        this.render();
      } else if (action === 'open-new-session') {
        const draft = this.#store.createDefaultSessionDraft();
        this.openModal({
          type: 'session',
          mode: 'create',
          sessionId: null,
          ...draft,
        });
      } else if (action === 'open-edit-session') {
        const session = this.#store.currentSession();
        if (!session) return;
        this.openModal({
          type: 'session',
          mode: 'edit',
          sessionId: session.id(),
          title: session.title(),
          date: session.date(),
          memo: session.memo(),
          ruleId: session.ruleId(),
          playerIds: [...session.participantIdsIterable()],
          rate: session.rate(),
          chipPrice: session.chipPrice(),
        });
      } else if (action === 'open-active-rule-modal') {
        const session = this.#store.currentSession();
        if (!session) return;
        const rule = this.#store.rules().getById(session.ruleId());
        if (rule.isPreset()) {
          this.openModal({
            type: 'rule',
            mode: 'duplicate',
            sourceRuleId: rule.id(),
            applyToCurrentSession: true,
            data: { ...rule.toRecord(), name: `${rule.name()}（カスタム）` },
          });
        } else {
          this.openModal({
            type: 'rule',
            mode: 'edit',
            ruleId: rule.id(),
            data: rule.toRecord(),
          });
        }
      } else if (action === 'open-new-game-modal') {
        this.openNewHalfGameModal();
      } else if (action === 'open-chip-modal') {
        this.openChipModal(target.dataset.playerId || null);
      } else if (action === 'edit-game') {
        this.startInlineEditGame(target.dataset.gameId);
      } else if (action === 'set-rate-preset') {
        const session = this.#store.currentSession();
        this.#store.updateSessionRate(session.id(), Number(target.dataset.value));
        this.render();
      } else if (action === 'set-chip-price-preset') {
        const session = this.#store.currentSession();
        this.#store.updateSessionChipPrice(session.id(), Number(target.dataset.value));
        this.render();
      } else if (action === 'step-chip') {
        const session = this.#store.currentSession();
        const pid = target.dataset.playerId;
        const nextVal = session.chipOf(pid) + Number(target.dataset.delta);
        this.#store.updateSessionChip(session.id(), pid, nextVal);
        this.render();
      } else if (action === 'adjust-chip') {
        const session = this.#store.currentSession();
        const pid = target.dataset.playerId;
        this.#store.adjustSessionChipToZero(session.id(), pid);
        this.showToast('チップ合計を0枚に調整しました。');
        this.render();
      } else if (action === 'toggle-transfer-settled') {
        const session = this.#store.currentSession();
        this.#store.toggleTransferSettled(session.id(), target.dataset.fromId, target.dataset.toId);
        this.render();
      } else if (action === 'copy-settlement-text') {
        const session = this.#store.currentSession();
        const text = this.#store.settleSession(session.id()).formatShareText(this.#store.players());
        this.copyTextWithFallback(text, '精算テキスト');
      } else if (action === 'set-stats-period') {
        this.#statsPeriod = target.dataset.period;
        this.render();
      } else if (action === 'toggle-graph-player') {
        const pid = target.dataset.playerId;
        if (this.#hiddenGraphPlayerIds.has(pid)) {
          this.#hiddenGraphPlayerIds.delete(pid);
        } else {
          this.#hiddenGraphPlayerIds.add(pid);
        }
        this.render();
      } else if (action === 'sort-stats') {
        const key = target.dataset.sortKey;
        if (this.#statsSortKey === key) {
          this.#statsSortDirection = this.#statsSortDirection === 'asc' ? 'desc' : 'asc';
        } else {
          this.#statsSortKey = key;
          this.#statsSortDirection = key === 'averageRank' ? 'asc' : 'desc';
        }
        this.render();
      } else if (action === 'toggle-stats-sort-direction') {
        this.#statsSortDirection = this.#statsSortDirection === 'asc' ? 'desc' : 'asc';
        this.render();
      } else if (action === 'select-new-player-color') {
        this.#newPlayerColorIdx = Number(target.dataset.colorIdx);
        this.render();
      } else if (action === 'change-player-color') {
        this.#store.changePlayerColor(target.dataset.playerId, Number(target.dataset.colorIdx));
        this.render();
      } else if (action === 'open-rename-player') {
        const player = this.#store.players().getById(target.dataset.playerId);
        this.openModal({
          type: 'renamePlayer',
          playerId: player.id(),
          currentName: player.name(),
        });
      } else if (action === 'confirm-delete-player') {
        const player = this.#store.players().getById(target.dataset.playerId);
        this.openModal({
          type: 'confirm',
          title: 'プレイヤーを削除',
          message: `「${player.name()}」を台帳から削除します。よろしいですか？`,
          confirmLabel: '削除する',
          danger: true,
          onConfirm: () => {
            this.#store.removePlayer(player.id());
            this.showToast(`「${player.name()}」を削除しました。`);
            this.render();
          },
        });
      } else if (action === 'open-new-rule') {
        const baseRule = this.#store.rules().first();
        this.openModal({
          type: 'rule',
          mode: 'create',
          data: { ...baseRule.toRecord(), name: '' },
        });
      } else if (action === 'open-view-rule') {
        const rule = this.#store.rules().getById(target.dataset.ruleId);
        this.openModal({ type: 'rule', mode: 'view', data: rule.toRecord() });
      } else if (action === 'open-duplicate-rule') {
        const rule = this.#store.rules().getById(target.dataset.ruleId);
        this.openModal({
          type: 'rule',
          mode: 'duplicate',
          sourceRuleId: rule.id(),
          applyToCurrentSession: false,
          data: { ...rule.toRecord(), name: `${rule.name()}（複製）` },
        });
      } else if (action === 'open-edit-rule') {
        const rule = this.#store.rules().getById(target.dataset.ruleId);
        this.openModal({
          type: 'rule',
          mode: 'edit',
          ruleId: rule.id(),
          data: rule.toRecord(),
        });
      } else if (action === 'confirm-delete-rule') {
        const rule = this.#store.rules().getById(target.dataset.ruleId);
        this.openModal({
          type: 'confirm',
          title: '計算ルールを削除',
          message: `カスタム計算ルール「${rule.name()}」を削除します。よろしいですか？`,
          confirmLabel: '削除する',
          danger: true,
          onConfirm: () => {
            this.#store.removeRule(rule.id());
            this.showToast(`「${rule.name()}」を削除しました。`);
            this.render();
          },
        });
      } else if (action === 'export-json') {
        const backup = this.#store.exportBackup();
        this.downloadTextFile(backup.content, backup.fileName, 'application/json;charset=utf-8');
        this.showToast(`${backup.fileName} を出力しました。`);
      } else if (action === 'download-standalone-html') {
        const html = this.buildStandaloneHtml();
        this.downloadTextFile(html, 'janbo_auto.html', 'text/html;charset=utf-8');
        this.showToast('データ内包 janbo_auto.html を出力しました。');
      } else if (action === 'share-standalone-html') {
        if (this.#isSubmitting) return;
        const html = this.buildStandaloneHtml();
        const file = new File([html], 'janbo_auto.html', { type: 'text/html;charset=utf-8' });
        if (navigator.share) {
          this.#isSubmitting = true;
          this.render();
          navigator
            .share({ title: '雀簿Auto バックアップHTML', files: [file] })
            .then(() => this.showToast('共有シートでHTMLを出力しました。'))
            .catch((err) => {
              if (err && err.name !== 'AbortError') {
                this.showToast(`共有出力に失敗しました: ${err.message}`, { isError: true });
              }
            })
            .finally(() => {
              this.#isSubmitting = false;
              this.render();
            });
        }
      } else if (action === 'copy-standalone-html') {
        const html = this.buildStandaloneHtml();
        this.copyTextWithFallback(html, 'スタンドアロンHTMLコード');
      } else if (action === 'copy-broken-storage') {
        const raw = this.#storage ? this.#storage.getItem('janbo_auto_state_v1') ?? '' : '';
        this.openModal({
          type: 'copyText',
          title: '保存中の生データ',
          description: '復元や調査のため、現在のローカル保存データを退避コピーできます。',
          text: raw,
        });
      } else if (action === 'open-confirm-sample') {
        this.openModal({
          type: 'confirm',
          title: 'サンプルデータ復元',
          message: '現在の保存データを上書きし、プリセット5種・サンプルメンバー5人・サンプル対局1件を復元します。よろしいですか？',
          confirmLabel: 'サンプル復元する',
          danger: true,
          onConfirm: () => {
            this.#store.resetToSample({ confirmed: true });
            this.#bootError = null;
            this.resetInlineDraftForCurrentSession();
            this.showToast('サンプルデータを復元しました。');
            this.render();
          },
        });
      } else if (action === 'open-confirm-init') {
        this.openModal({
          type: 'confirm',
          title: '全データ初期化',
          message: 'すべての対局・カスタムルール・メンバーを削除し、プリセット5種と初期プレイヤー4人（プレイヤー1〜4）へ初期化します。よろしいですか？',
          confirmLabel: '全データを初期化',
          danger: true,
          onConfirm: () => {
            this.#store.initializeEmpty({ confirmed: true });
            this.#bootError = null;
            this.resetInlineDraftForCurrentSession();
            this.showToast('全データを初期化しました。');
            this.render();
          },
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.#inlineBannerError = msg;
      this.showToast(msg, { isError: true });
      this.render();
    }
  }

  /**
   * メイン画面領域の `change` イベント（セレクト切替・数値確定・JSONファイル選択）を処理する。
   * 検証エラー時はドメイン拒否メッセージをインラインバナーとトーストへ表示して画面値を元へ戻す。
   * @param {Event} event 変更イベント
   */
  handleRootChange(event) {
    const target = event.target;
    const action = target?.dataset?.action;
    if (!action) return;

    try {
      this.#inlineBannerError = null;
      const session = this.#store.currentSession();

      if (action === 'switch-session') {
        if (target.value) {
          this.#store.selectSession(target.value);
          this.resetInlineDraftForCurrentSession();
          this.render();
        }
      } else if (action === 'change-session-rule') {
        this.#store.changeSessionRule(session.id(), target.value);
        this.showToast('適用計算ルールを切り替えました。');
        this.render();
      } else if (action === 'change-rate') {
        const raw = String(target.value).trim();
        const num = /^\d+$/.test(raw) ? Number(raw) : NaN;
        this.#store.updateSessionRate(session.id(), num);
        this.render();
      } else if (action === 'change-chip-price') {
        const raw = String(target.value).trim();
        const num = /^\d+$/.test(raw) ? Number(raw) : NaN;
        this.#store.updateSessionChipPrice(session.id(), num);
        this.render();
      } else if (action === 'change-chip') {
        const raw = String(target.value).trim();
        const num = /^-?\d+$/.test(raw) ? Number(raw) : NaN;
        this.#store.updateSessionChip(session.id(), target.dataset.playerId, num);
        this.render();
      } else if (action === 'change-fee-paid') {
        const raw = String(target.value).trim();
        const num = /^\d+$/.test(raw) ? Number(raw) : NaN;
        this.#store.updateSessionFeePayment(session.id(), target.dataset.playerId, num);
        this.render();
      } else if (action === 'change-fee-split-mode') {
        this.#store.updateSessionFeeSplitMode(session.id(), target.value);
        this.render();
      } else if (action === 'change-manual-fee') {
        const raw = String(target.value).trim();
        const num = /^\d+$/.test(raw) ? Number(raw) : NaN;
        this.#store.updateSessionManualFeeShare(session.id(), target.dataset.playerId, num);
        this.render();
      } else if (action === 'change-stats-sort-select') {
        const key = target.value;
        this.#statsSortKey = key;
        this.#statsSortDirection = key === 'averageRank' ? 'asc' : 'desc';
        this.render();
      } else if (action === 'import-json-file') {
        if (this.#isSubmitting) return;
        const file = target.files && target.files[0];
        target.value = '';
        if (!file) return;
        this.#isSubmitting = true;
        this.render();
        file
          .text()
          .then((jsonText) => {
            this.#store.importJson(jsonText, { confirmed: false });
            this.#isSubmitting = false;
            this.render();
            this.openModal({
              type: 'confirm',
              title: 'JSONバックアップを上書き復元',
              message: `ファイル「${file.name}」の検証に成功しました。現在のローカルデータを上書きして復元しますか？`,
              confirmLabel: '上書き復元する',
              danger: true,
              onConfirm: () => {
                this.#store.importJson(jsonText, { confirmed: true });
                this.#bootError = null;
                this.resetInlineDraftForCurrentSession();
                this.showToast('JSONバックアップを復元しました。');
                this.render();
              },
            });
          })
          .catch((err) => {
            this.#isSubmitting = false;
            const msg = err instanceof Error ? err.message : String(err);
            this.#inlineBannerError = `JSONインポート失敗: ${msg}`;
            this.showToast(`JSONインポート失敗: ${msg}`, { isError: true });
            this.render();
          });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.#inlineBannerError = msg;
      this.showToast(msg, { isError: true });
      this.render();
    }
  }

  /**
   * メイン画面領域のフォーム送信イベント（プレイヤー新規追加）を処理する。
   * 処理中フラグで二重送信を抑止しながらドメインへ登録する。
   * @param {SubmitEvent} event フォーム送信イベント
   */
  handleRootSubmit(event) {
    const form = event.target;
    if (form?.dataset?.form !== 'add-player') return;
    event.preventDefault();
    if (this.#isSubmitting) return;
    this.#isSubmitting = true;
    try {
      const fd = new FormData(form);
      const name = String(fd.get('name') ?? '');
      this.#store.addPlayer({
        id: this.generateId('p'),
        name,
        colorIdx: this.#newPlayerColorIdx,
      });
      this.#newPlayerColorIdx = (this.#newPlayerColorIdx + 1) % 6;
      this.showToast(`「${name.trim()}」を台帳へ追加しました。`);
      this.render();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.#inlineBannerError = msg;
      this.showToast(msg, { isError: true });
      this.render();
    } finally {
      this.#isSubmitting = false;
    }
  }

  /**
   * インライン素点入力欄の `±` 符号切替ボタン押下を処理する。
   * 入力中の素点符号を反転し、全体再描画せずDOM差分更新で4人目自動計算へ連動させる。
   * @param {string} playerId 対象プレイヤーID
   */
  handleInlineSignToggle(playerId) {
    const draft = this.#inlineDraft;
    if (!draft) return;
    const entry = draft.entriesByPlayer.get(playerId);
    const inputEl = this.#modalRoot.querySelector(`[data-inline-score="${CSS.escape(playerId)}"]`);
    if (!entry || !inputEl) return;

    const current = (entry.hundredsInput ?? '').trim();
    if (current === '' || current === '0') {
      entry.hundredsInput = '-';
      entry.manuallyEdited = true;
      draft.lastEditedPlayerId = playerId;
      inputEl.value = '-';
      inputEl.focus();
    } else if (current === '-') {
      entry.hundredsInput = null;
      entry.autoFilled = false;
      entry.manuallyEdited = false;
      draft.lastEditedPlayerId = null;
      inputEl.value = '';
    } else if (/^-?\d+$/.test(current)) {
      const negated = new RawScore(current, { unit: 'hundreds' }).negate().toHundredsString();
      entry.hundredsInput = negated;
      entry.manuallyEdited = true;
      draft.lastEditedPlayerId = playerId;
      inputEl.value = negated;
    }
    this.syncInlineDraftDom();
  }

  /**
   * 5〜6人対局時のインライン参加4人トグル操作を処理する。
   * 5人目を追加しようとした場合は人数超過エラーを通知して拒否する。
   * @param {string} playerId 切替対象のプレイヤーID
   */
  handleInlineParticipantToggle(playerId) {
    const draft = this.#inlineDraft;
    if (!draft) return;
    const idx = draft.participantIds.indexOf(playerId);
    if (idx !== -1) {
      draft.participantIds.splice(idx, 1);
      const entry = draft.entriesByPlayer.get(playerId);
      entry.hundredsInput = null;
      entry.autoFilled = false;
      entry.manuallyEdited = false;
      entry.bustedBy = null;
      entry.yakitori = false;
    } else {
      if (draft.participantIds.length >= 4) {
        this.showToast('半荘の参加メンバーは4人までです。先に1人解除してください。', { isError: true });
        return;
      }
      draft.participantIds.push(playerId);
    }
    draft.lastEditedPlayerId = null;
    this.renderModal();
  }

  /**
   * 半荘入力ポップアップの半荘データを検証して新規登録または既存更新を実行する。
   * 二重送信を抑止し、確定後はモーダルを閉じてスコア帳を再描画する。
   */
  submitInlineGame() {
    if (this.#isSubmitting) return;
    const session = this.#store.currentSession();
    const draft = this.#inlineDraft;
    if (!session || !draft) return;
    if (draft.participantIds.length !== 4) {
      this.showToast('参加メンバーを4人選択してください。', { isError: true });
      return;
    }

    this.#isSubmitting = true;
    try {
      const rule = this.#store.rules().getById(session.ruleId());
      const entries = draft.participantIds.map((pid, seatOrder) => {
        const e = draft.entriesByPlayer.get(pid);
        if (e.hundredsInput === null || e.hundredsInput === '') {
          throw new Error('参加4人全員の素点を入力してください。');
        }
        const rawScore = new RawScore(e.hundredsInput, { unit: 'hundreds' });
        return {
          playerId: pid,
          seatOrder,
          rawScore,
          bustedBy: rule.showsTobiInput() && rawScore.isNegative() ? e.bustedBy : null,
          yakitori: rule.showsYakitoriInput() ? Boolean(e.yakitori) : false,
        };
      });

      if (this.#editingGameId !== null) {
        this.#store.updateHalfGame(session.id(), this.#editingGameId, {
          entries,
        });
        this.showToast('半荘スコアを更新しました。');
      } else {
        this.#store.addHalfGame(session.id(), {
          id: this.generateId('g'),
          entries,
        });
        this.showToast('半荘スコアを記録しました。');
      }
      this.#isSubmitting = false;
      this.resetInlineDraftForCurrentSession();
      this.closeModal();
      this.render();
    } catch (err) {
      this.#isSubmitting = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.#inlineBannerError = msg;
      this.showToast(msg, { isError: true });
      this.render();
    } finally {
      this.#isSubmitting = false;
    }
  }

  /**
   * 共通モーダル内のクリックイベントを処理する。
   * 確認実行、背景クリック・閉じるボタン、対局モーダルのメンバー切替・即時追加、およびテキスト全選択コピーを担う。
   * @param {MouseEvent} event クリックイベント
   */
  handleModalClick(event) {
    if (event.target.dataset?.action === 'modal-backdrop') {
      this.closeModal();
      return;
    }
    const target = event.target.closest('[data-action]');
    if (!target || !this.#activeModal) return;
    const action = target.dataset.action;

    try {
      if (action === 'close-modal') {
        this.closeModal();
      } else if (action === 'confirm-modal-ok') {
        const handler = this.#activeModal.onConfirm;
        this.closeModal();
        if (typeof handler === 'function') {
          handler();
        }
      } else if (action === 'select-copy-textarea') {
        const textarea = this.#modalRoot.querySelector('[data-copy-textarea]');
        if (textarea) {
          textarea.focus();
          textarea.select();
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard
              .writeText(textarea.value)
              .then(() => this.showToast('コピーしました。'))
              .catch(() => this.showToast('テキストを選択しました。端末のコピー操作を実行してください。'));
          } else {
            this.showToast('テキストを選択しました。端末のコピー操作を実行してください。');
          }
        }
      } else if (action === 'toggle-sign' && this.#activeModal.type === 'halfGame') {
        this.handleInlineSignToggle(target.dataset.playerId);
      } else if (action === 'toggle-inline-participant' && this.#activeModal.type === 'halfGame') {
        this.handleInlineParticipantToggle(target.dataset.playerId);
      } else if (action === 'rotate-seat' && this.#activeModal.type === 'halfGame') {
        const idx = Number(target.dataset.seatIndex);
        const ids = this.#inlineDraft.participantIds;
        if (idx > 0 && idx < ids.length) {
          const temp = ids[idx - 1];
          ids[idx - 1] = ids[idx];
          ids[idx] = temp;
          this.renderModal();
        }
      } else if (action === 'toggle-inline-yakitori' && this.#activeModal.type === 'halfGame') {
        const pid = target.dataset.playerId;
        const entry = this.#inlineDraft.entriesByPlayer.get(pid);
        entry.yakitori = !entry.yakitori;
        this.syncInlineDraftDom({ forceAuxRender: true });
      } else if (action === 'clear-inline-draft' && this.#activeModal.type === 'halfGame') {
        this.resetInlineDraftForCurrentSession();
        this.renderModal();
      } else if (action === 'submit-inline-game' && this.#activeModal.type === 'halfGame') {
        this.submitInlineGame();
      } else if (action === 'confirm-delete-game' && this.#activeModal.type === 'halfGame') {
        const gameId = target.dataset.gameId;
        this.openModal({
          type: 'confirm',
          title: '半荘を削除',
          message: 'この半荘を削除し、残りの半荘番号を1から再採番します。よろしいですか？',
          confirmLabel: '削除する',
          danger: true,
          onConfirm: () => {
            const session = this.#store.currentSession();
            this.#store.removeHalfGame(session.id(), gameId);
            this.resetInlineDraftForCurrentSession();
            this.showToast('半荘を削除しました。');
            this.render();
          },
        });
      } else if (action === 'submit-chip-modal' && this.#activeModal.type === 'chip') {
        if (this.#isSubmitting) return;
        const session = this.#store.currentSession();
        if (!session) return;
        this.#isSubmitting = true;
        try {
          /** @type {Record<string, number>} */
          const chipMap = {};
          for (const pid of session.participantIdsIterable()) {
            const raw = String(this.#activeModal.draftChips[pid] ?? '').trim();
            if (!/^-?\d+$/.test(raw)) {
              throw new Error('全メンバーのチップ枚数を整数で入力してください。');
            }
            chipMap[pid] = Number(raw);
          }
          this.#store.updateSessionChips(session.id(), chipMap);
          this.#isSubmitting = false;
          this.closeModal();
          this.showToast('チップを更新しました。');
          this.render();
        } finally {
          this.#isSubmitting = false;
        }
      } else if (action === 'toggle-modal-player' && this.#activeModal.type === 'session') {
        const pid = target.dataset.playerId;
        const idx = this.#activeModal.playerIds.indexOf(pid);
        if (idx !== -1) {
          this.#activeModal.playerIds.splice(idx, 1);
        } else {
          if (this.#activeModal.playerIds.length >= 6) {
            this.showToast('参加メンバーは6人まで選択できます。', { isError: true });
            return;
          }
          this.#activeModal.playerIds.push(pid);
        }
        this.syncSessionModalFieldsFromDom();
        this.renderModal();
      } else if (action === 'quick-add-member' && this.#activeModal.type === 'session') {
        const input = this.#modalRoot.querySelector('[data-inline-new-member]');
        const name = input ? input.value : '';
        this.syncSessionModalFieldsFromDom();
        const added = this.#store.addPlayer({
          id: this.generateId('p'),
          name,
          colorIdx: this.#store.players().count() % 6,
        });
        if (this.#activeModal.playerIds.length < 6) {
          this.#activeModal.playerIds.push(added.id());
        }
        this.showToast(`「${added.name()}」を追加しました。`);
        this.renderModal();
      } else if (action === 'confirm-delete-session') {
        const sessionId = target.dataset.sessionId;
        const session = this.#store.sessions().getById(sessionId);
        this.openModal({
          type: 'confirm',
          title: '対局セッションを削除',
          message: `「${session.title()}」とすべての半荘・精算記録を削除します。よろしいですか？`,
          confirmLabel: '対局を削除する',
          danger: true,
          onConfirm: () => {
            this.#store.removeSession(sessionId);
            this.resetInlineDraftForCurrentSession();
            this.showToast('対局セッションを削除しました。');
            this.render();
          },
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.showToast(msg, { isError: true });
    }
  }

  /**
   * 対局設定モーダル内の現在入力値を再描画前にモーダル状態へ退避する。
   * 空欄および `badInput` を `0` へ暗黙補完せず、生の入力状態および厳密数値として保持する。
   */
  syncSessionModalFieldsFromDom() {
    const form = this.#modalRoot.querySelector('form[data-modal-form="session"]');
    if (!form || !this.#activeModal || this.#activeModal.type !== 'session') return;
    const fd = new FormData(form);
    const rateEl = form.elements.namedItem('rate');
    const chipEl = form.elements.namedItem('chipPrice');
    const rateRaw = String(fd.get('rate') ?? '').trim();
    const chipRaw = String(fd.get('chipPrice') ?? '').trim();
    this.#activeModal.title = String(fd.get('title') ?? '');
    this.#activeModal.date = String(fd.get('date') ?? '');
    this.#activeModal.ruleId = String(fd.get('ruleId') ?? '');
    this.#activeModal.rate = /^\d+$/.test(rateRaw) ? Number(rateRaw) : '';
    this.#activeModal.chipPrice = /^\d+$/.test(chipRaw) ? Number(chipRaw) : '';
    this.#activeModal.rateBadInput = Boolean(rateEl?.validity?.badInput) || (rateRaw !== '' && !/^\d+$/.test(rateRaw));
    this.#activeModal.chipPriceBadInput = Boolean(chipEl?.validity?.badInput) || (chipRaw !== '' && !/^\d+$/.test(chipRaw));
    this.#activeModal.memo = String(fd.get('memo') ?? '');
  }

  /**
   * モーダル内の入力変更時に整数サニタイズ・計算ルール検算プレビュー・半荘ドラフト・チップ差分更新を処理する。
   * 許可外文字を即時除外し、半荘素点およびチップのフォーカス維持差分更新を提供する。
   * @param {Event} event 入力イベント
   */
  handleModalInput(event) {
    const target = event.target;
    const numericMode = target?.dataset?.numericMode;
    if (numericMode) {
      const sanitized = this.sanitizeIntegerInput(target.value, numericMode);
      if (target.value !== sanitized) {
        target.value = sanitized;
      }
    }
    if (this.#activeModal?.type === 'rule' && target.closest('form[data-modal-form="rule"]')) {
      this.updateRuleModalPreview();
      return;
    }
    if (this.#activeModal?.type === 'halfGame') {
      const pid = target?.dataset?.inlineScore;
      if (pid && this.#inlineDraft) {
        const entry = this.#inlineDraft.entriesByPlayer.get(pid);
        if (!entry) return;
        const val = target.value.trim();
        if (val === '') {
          entry.hundredsInput = null;
          entry.autoFilled = false;
          entry.manuallyEdited = false;
          this.#inlineDraft.lastEditedPlayerId = null;
        } else {
          entry.hundredsInput = val;
          entry.manuallyEdited = true;
          this.#inlineDraft.lastEditedPlayerId = pid;
        }
        this.syncInlineDraftDom();
        return;
      }
      if (target?.dataset?.action === 'change-busted-by' && this.#inlineDraft) {
        const bustedPid = target.dataset.playerId;
        const entry = this.#inlineDraft.entriesByPlayer.get(bustedPid);
        if (entry) {
          entry.bustedBy = target.value || null;
          this.syncInlineDraftDom();
        }
        return;
      }
    }
    if (this.#activeModal?.type === 'chip') {
      if (target?.dataset?.action === 'toggle-chip-autocalc') {
        this.#activeModal.autoCalc = Boolean(target.checked);
        return;
      }
      const pid = target?.dataset?.chipInput;
      if (pid) {
        this.#activeModal.draftChips[pid] = String(target.value).trim();
        this.#activeModal.lastEditedPlayerId = pid;
        this.syncChipModalDom();
      }
    }
  }

  /**
   * 共通モーダル内のフォーム送信（対局作成/編集・ルール作成/複製/編集・プレイヤー改名）を処理する。
   * 処理中フラグで二重送信を抑止し、検証成功時のみモーダルを閉じて再描画する。
   * @param {SubmitEvent} event フォーム送信イベント
   */
  handleModalSubmit(event) {
    const form = event.target;
    const formType = form?.dataset?.modalForm;
    if (!formType || !this.#activeModal) return;
    event.preventDefault();
    if (this.#isSubmitting) return;
    this.#isSubmitting = true;

    try {
      if (formType === 'rename-player') {
        const fd = new FormData(form);
        this.#store.renamePlayer(this.#activeModal.playerId, String(fd.get('name') ?? ''));
        this.closeModal();
        this.showToast('プレイヤー名を変更しました。');
        this.render();
      } else if (formType === 'session') {
        this.syncSessionModalFieldsFromDom();
        const modal = this.#activeModal;
        const rateNum = modal.rateBadInput || modal.rate === '' ? NaN : Number(modal.rate);
        const chipNum = modal.chipPriceBadInput || modal.chipPrice === '' ? NaN : Number(modal.chipPrice);
        const payload = {
          title: modal.title,
          date: modal.date,
          memo: modal.memo,
          ruleId: modal.ruleId,
          playerIds: [...modal.playerIds],
          rate: rateNum,
          chipPrice: chipNum,
        };
        if (modal.mode === 'create') {
          this.#store.createSession({ id: this.generateId('sess'), ...payload });
          this.resetInlineDraftForCurrentSession();
          this.closeModal();
          this.showToast('新しい対局セッションを作成しました。');
          this.render();
        } else {
          this.#store.updateSessionSettings(modal.sessionId, payload);
          this.resetInlineDraftForCurrentSession();
          this.closeModal();
          this.showToast('対局設定を更新しました。');
          this.render();
        }
      } else if (formType === 'rule') {
        const modal = this.#activeModal;
        const params = this.readRuleFormValues(form);
        if (modal.mode === 'create') {
          this.#store.addRule({ id: this.generateId('rule'), ...params });
          this.closeModal();
          this.showToast('カスタム計算ルールを作成しました。');
          this.render();
        } else if (modal.mode === 'duplicate') {
          const created = this.#store.addRule({ id: this.generateId('rule'), ...params });
          if (modal.applyToCurrentSession && this.#store.currentSessionId()) {
            this.#store.changeSessionRule(this.#store.currentSessionId(), created.id());
          }
          this.closeModal();
          this.showToast('複製したカスタム計算ルールを保存しました。');
          this.render();
        } else if (modal.mode === 'edit') {
          this.#store.updateRule(modal.ruleId, params);
          this.closeModal();
          this.showToast('計算ルールを更新しました。');
          this.render();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.showToast(msg, { isError: true });
    } finally {
      this.#isSubmitting = false;
    }
  }
}
