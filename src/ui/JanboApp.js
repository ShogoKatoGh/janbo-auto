import {
  HalfGame,
  JanboStore,
  RawScore,
  ScoringRule,
  YenAmount,
} from '../domain/index.js';

/** @type {ReadonlyArray<{ fu: string, h1: { ron: string, tsumo: string }|null, h2: { ron: string, tsumo: string }|null, h3: { ron: string, tsumo: string }|null, h4: { ron: string, tsumo: string }|null }>} */
const CHILD_SCORE_TABLE = Object.freeze([
  {
    fu: '20符',
    h1: null,
    h2: { ron: '—', tsumo: '400/700' },
    h3: { ron: '—', tsumo: '700/1300' },
    h4: { ron: '—', tsumo: '1300/2600' },
  },
  {
    fu: '25符',
    h1: null,
    h2: { ron: '1600', tsumo: '—' },
    h3: { ron: '3200', tsumo: '800/1600' },
    h4: { ron: '6400', tsumo: '1600/3200' },
  },
  {
    fu: '30符',
    h1: { ron: '1000', tsumo: '300/500' },
    h2: { ron: '2000', tsumo: '500/1000' },
    h3: { ron: '3900', tsumo: '1000/2000' },
    h4: { ron: '7700', tsumo: '2000/3900' },
  },
  {
    fu: '40符',
    h1: { ron: '1300', tsumo: '400/700' },
    h2: { ron: '2600', tsumo: '700/1300' },
    h3: { ron: '5200', tsumo: '1300/2600' },
    h4: { ron: '満貫', tsumo: '2000/4000' },
  },
  {
    fu: '50符',
    h1: { ron: '1600', tsumo: '400/800' },
    h2: { ron: '3200', tsumo: '800/1600' },
    h3: { ron: '6400', tsumo: '1600/3200' },
    h4: { ron: '満貫', tsumo: '2000/4000' },
  },
  {
    fu: '60符',
    h1: { ron: '2000', tsumo: '500/1000' },
    h2: { ron: '3900', tsumo: '1000/2000' },
    h3: { ron: '7700', tsumo: '2000/3900' },
    h4: { ron: '満貫', tsumo: '2000/4000' },
  },
  {
    fu: '70符',
    h1: { ron: '2300', tsumo: '600/1200' },
    h2: { ron: '4500', tsumo: '1200/2300' },
    h3: { ron: '満貫', tsumo: '2000/4000' },
    h4: { ron: '満貫', tsumo: '2000/4000' },
  },
]);

/** @type {ReadonlyArray<{ fu: string, h1: { ron: string, tsumo: string }|null, h2: { ron: string, tsumo: string }|null, h3: { ron: string, tsumo: string }|null, h4: { ron: string, tsumo: string }|null }>} */
const DEALER_SCORE_TABLE = Object.freeze([
  {
    fu: '20符',
    h1: null,
    h2: { ron: '—', tsumo: '700全' },
    h3: { ron: '—', tsumo: '1300全' },
    h4: { ron: '—', tsumo: '2600全' },
  },
  {
    fu: '25符',
    h1: null,
    h2: { ron: '2400', tsumo: '—' },
    h3: { ron: '4800', tsumo: '1600全' },
    h4: { ron: '9600', tsumo: '3200全' },
  },
  {
    fu: '30符',
    h1: { ron: '1500', tsumo: '500全' },
    h2: { ron: '2900', tsumo: '1000全' },
    h3: { ron: '5800', tsumo: '2000全' },
    h4: { ron: '11600', tsumo: '3900全' },
  },
  {
    fu: '40符',
    h1: { ron: '2000', tsumo: '700全' },
    h2: { ron: '3900', tsumo: '1300全' },
    h3: { ron: '7700', tsumo: '2600全' },
    h4: { ron: '満貫', tsumo: '4000全' },
  },
  {
    fu: '50符',
    h1: { ron: '2400', tsumo: '800全' },
    h2: { ron: '4800', tsumo: '1600全' },
    h3: { ron: '9600', tsumo: '3200全' },
    h4: { ron: '満貫', tsumo: '4000全' },
  },
  {
    fu: '60符',
    h1: { ron: '2900', tsumo: '1000全' },
    h2: { ron: '5800', tsumo: '2000全' },
    h3: { ron: '11600', tsumo: '3900全' },
    h4: { ron: '満貫', tsumo: '4000全' },
  },
  {
    fu: '70符',
    h1: { ron: '3400', tsumo: '1200全' },
    h2: { ron: '6800', tsumo: '2300全' },
    h3: { ron: '満貫', tsumo: '4000全' },
    h4: { ron: '満貫', tsumo: '4000全' },
  },
]);

/** @type {ReadonlyArray<{ label: string, han: string, childRon: string, childTsumo: string, dealerRon: string, dealerTsumo: string }>} */
const MANGAN_SCORE_TABLE = Object.freeze([
  { label: '満貫', han: '5飜', childRon: '8,000', childTsumo: '2,000/4,000', dealerRon: '12,000', dealerTsumo: '4,000オール' },
  { label: '跳満', han: '6〜7飜', childRon: '12,000', childTsumo: '3,000/6,000', dealerRon: '18,000', dealerTsumo: '6,000オール' },
  { label: '倍満', han: '8〜10飜', childRon: '16,000', childTsumo: '4,000/8,000', dealerRon: '24,000', dealerTsumo: '8,000オール' },
  { label: '三倍満', han: '11〜12飜', childRon: '24,000', childTsumo: '6,000/12,000', dealerRon: '36,000', dealerTsumo: '12,000オール' },
  { label: '役満', han: '13飜〜', childRon: '32,000', childTsumo: '8,000/16,000', dealerRon: '48,000', dealerTsumo: '16,000オール' },
]);

/** @type {ReadonlyArray<{ category: string, condition: string, fu: string }>} */
const FU_RULE_ROWS = Object.freeze([
  { category: '基本符', condition: '副底（全員共通）', fu: '+20符' },
  { category: 'アガリ方', condition: '門前ロン', fu: '+10符' },
  { category: 'アガリ方', condition: 'ツモ（平和ツモ除く）', fu: '+2符' },
  { category: '待ち', condition: '単騎・辺張・嵌張', fu: '+2符' },
  { category: '雀頭', condition: '役牌（三元・場風・自風）', fu: '+2符' },
  { category: '中張牌(2〜8)', condition: '明刻 / 暗刻', fu: '+2 / +4符' },
  { category: '中張牌(2〜8)', condition: '明槓 / 暗槓', fu: '+8 / +16符' },
  { category: '么九牌(1・9・字)', condition: '明刻 / 暗刻', fu: '+4 / +8符' },
  { category: '么九牌(1・9・字)', condition: '明槓 / 暗槓', fu: '+16 / +32符' },
]);

/** @type {ReadonlyArray<{ group: '1'|'2'|'36'|'yakuman', name: string, hanLabel: string, desc: string }>} */
const YAKU_LIST_ITEMS = Object.freeze([
  { group: '1', name: '立直（リーチ）', hanLabel: '1飜・門前', desc: '門前で聴牌し1,000点供託して宣言' },
  { group: '1', name: '一発', hanLabel: '1飜・門前', desc: 'リーチ後、鳴きなしで1巡以内に和了' },
  { group: '1', name: '門前清自摸和', hanLabel: '1飜・門前', desc: '門前でツモ和了' },
  { group: '1', name: '平和（ピンフ）', hanLabel: '1飜・門前', desc: '4順子＋非役牌の雀頭＋両面待ち' },
  { group: '1', name: '一盃口', hanLabel: '1飜・門前', desc: '同種同数の順子を2組' },
  { group: '1', name: '断么九（タンヤオ）', hanLabel: '1飜・鳴き可', desc: '2〜8の数牌のみで構成' },
  { group: '1', name: '役牌', hanLabel: '1飜・鳴き可', desc: '三元牌・場風・自風の刻子または槓子' },
  { group: '1', name: '嶺上開花', hanLabel: '1飜・鳴き可', desc: '槓の補充牌でツモ和了' },
  { group: '1', name: '槍槓', hanLabel: '1飜・鳴き可', desc: '他家の加槓牌でロン和了' },
  { group: '1', name: '海底摸月 / 河底撈魚', hanLabel: '1飜・鳴き可', desc: '局の最後のツモ牌・捨て牌で和了' },
  { group: '2', name: 'ダブル立直', hanLabel: '2飜・門前', desc: '第1ツモで鳴きなしのままリーチ宣言' },
  { group: '2', name: '七対子（チートイツ）', hanLabel: '2飜・門前', desc: '異なる7種の対子で構成（固定25符）' },
  { group: '2', name: '対々和（トイトイ）', hanLabel: '2飜・鳴き可', desc: '4面子すべてを刻子または槓子で構成' },
  { group: '2', name: '三暗刻', hanLabel: '2飜・鳴き可', desc: '暗刻または暗槓を3組' },
  { group: '2', name: '三色同順', hanLabel: '2飜・鳴き1飜', desc: '萬・筒・索で同じ数字の順子' },
  { group: '2', name: '一気通貫', hanLabel: '2飜・鳴き1飜', desc: '同種で123・456・789の順子' },
  { group: '2', name: '混全帯么九（チャンタ）', hanLabel: '2飜・鳴き1飜', desc: '全面子と雀頭に1・9・字牌を含む' },
  { group: '2', name: '三色同刻', hanLabel: '2飜・鳴き可', desc: '萬・筒・索で同じ数字の刻子' },
  { group: '2', name: '三槓子', hanLabel: '2飜・鳴き可', desc: '槓子を3組' },
  { group: '2', name: '混老頭', hanLabel: '2飜・鳴き可', desc: '1・9・字牌のみで構成（対々和か七対子が複合）' },
  { group: '2', name: '小三元', hanLabel: '2飜・鳴き可', desc: '三元牌の2刻子＋1雀頭（役牌2飜と複合）' },
  { group: '36', name: '二盃口', hanLabel: '3飜・門前', desc: '一盃口を2組' },
  { group: '36', name: '純全帯么九（ジュンチャン）', hanLabel: '3飜・鳴き2飜', desc: '全面子と雀頭に1・9牌を含む（字牌なし）' },
  { group: '36', name: '混一色（ホンイツ）', hanLabel: '3飜・鳴き2飜', desc: '1種類の数牌と字牌のみで構成' },
  { group: '36', name: '清一色（チンイツ）', hanLabel: '6飜・鳴き5飜', desc: '1種類の数牌のみで構成' },
  { group: 'yakuman', name: '国士無双', hanLabel: '役満・門前', desc: '1・9・字牌13種すべて各1枚＋いずれか1枚' },
  { group: 'yakuman', name: '四暗刻', hanLabel: '役満・門前', desc: '暗刻または暗槓を4組' },
  { group: 'yakuman', name: '大三元', hanLabel: '役満・鳴き可', desc: '白・發・中すべての刻子または槓子' },
  { group: 'yakuman', name: '字一色', hanLabel: '役満・鳴き可', desc: '字牌のみで構成' },
  { group: 'yakuman', name: '小四喜 / 大四喜', hanLabel: '役満・鳴き可', desc: '風牌の3刻子＋1雀頭 / 4種すべての刻子・槓子' },
  { group: 'yakuman', name: '緑一色', hanLabel: '役満・鳴き可', desc: '索子の2・3・4・6・8と發のみで構成' },
  { group: 'yakuman', name: '清老頭', hanLabel: '役満・鳴き可', desc: '1・9の数牌のみで構成' },
  { group: 'yakuman', name: '四槓子', hanLabel: '役満・鳴き可', desc: '槓子を4組' },
  { group: 'yakuman', name: '九蓮宝燈', hanLabel: '役満・門前', desc: '同色1112345678999＋同色1枚' },
  { group: 'yakuman', name: '天和 / 地和', hanLabel: '役満・門前', desc: '親の配牌和了 / 子の鳴きなし第1ツモ和了' },
]);

/**
 * 雀簿Autoの2階層画面（対局一覧・1日の対局・設定）と共通モーダル・トーストを統括する単独完結UIクラスである。
 * ドメインモデルへ全計算と検証を委譲し、帳簿調シンプルUIと固定高さアプリ内数値キーパッドによるポップアップ入力を提供する。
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
  /** @type {'00500'|'00100'|'00200'|'00400'} */
  #activeScreen;
  /** @type {number|null} */
  #lockedScrollY;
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
  /** @type {string} */
  #playerLedgerQuery;
  /** @type {number} */
  #playerLedgerLimit;
  /** @type {string|null} */
  #keypadActivePlayerId;
  /** @type {boolean} */
  #keypadOverwriteNext;
  /** @type {number} */
  #idCounter;

  /**
   * 描画先DOM要素群とローカルストレージ接続を受け取りアプリケーションオブジェクトを生成する。
   * 画面状態・スクロール固定状態・段階表示状態・アプリ内数値キーパッド状態・インラインドラフト状態を初期化してイベント委譲を待機する。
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
    this.#activeScreen = '00500';
    this.#lockedScrollY = null;
    this.#bootError = null;
    this.#inlineBannerError = null;
    this.#isSubmitting = false;
    this.#toastTimer = null;
    this.#activeModal = null;
    this.#inlineDraft = null;
    this.#editingGameId = null;
    this.#inlineDraftSessionId = null;
    this.#playerLedgerQuery = '';
    this.#playerLedgerLimit = 20;
    this.#keypadActivePlayerId = null;
    this.#keypadOverwriteNext = false;
    this.#idCounter = 1;
  }

  /**
   * アプリケーションを起動し、イベントリスナ登録・保存データ読込・初回描画を実行する。
   * 保存データ破損検知時は暗黙上書きせずエラー画面で停止する。
   */
  mount() {
    this.bindEvents();
    try {
      this.#store.load();
      this.#bootError = null;
      this.resetInlineDraftForCurrentSession();
    } catch (err) {
      this.#bootError = err instanceof Error ? err.message : String(err);
    }
    this.render();
  }

  /**
   * ルート要素・モーダル要素・キーボードイベントへ操作ハンドラを登録する。
   * イベント委譲により画面遷移・入力文字制御・アプリ内数値キーパッド操作・精算更新・モーダル操作を一元処理する。
   */
  bindEvents() {
    this.#root.addEventListener('click', (event) => this.handleRootClick(event));
    this.#root.addEventListener('keydown', (event) => this.handleNumericKeyDown(event));
    this.#root.addEventListener('input', (event) => this.handleRootInput(event));
    this.#root.addEventListener('change', (event) => this.handleRootChange(event));
    this.#root.addEventListener('submit', (event) => this.handleRootSubmit(event));

    this.#modalRoot.addEventListener('mousedown', (event) => this.handleModalMouseDown(event));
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
  }

  /**
   * モーダル内のアプリ内数値キーパッド押下時に、選択中の数値入力欄からフォーカスが外れることを防ぐ。
   * キーパッドボタン押下による不要な `blur` と再フォーカス発火を抑止し、物理キーボード併用時の入力位置を維持する。
   * @param {MouseEvent} event マウス押下イベント
   */
  handleModalMouseDown(event) {
    if (event.target?.closest?.('[data-numeric-keypad]')) {
      event.preventDefault();
    }
  }

  /**
   * モーダル表示中に背面ページのスクロールを固定する。
   * 現在の縦スクロール位置を保持したまま `body` を固定し、iOS Safari での入力フォーカス時スクロール競合を防ぐ。
   */
  lockBodyScroll() {
    if (this.#lockedScrollY !== null) return;
    if (typeof document === 'undefined' || !document.body) return;
    const scrollY = typeof window !== 'undefined' && typeof window.scrollY === 'number' ? window.scrollY : 0;
    this.#lockedScrollY = scrollY;
    document.body.classList.add('is-modal-open');
    document.body.style.top = `-${scrollY}px`;
  }

  /**
   * モーダル終了時に背面ページのスクロール固定を解除し、元のスクロール位置を復元する。
   * 固定中のみ解除処理を実行して不要なスクロール移動を防ぐ。
   */
  unlockBodyScroll() {
    if (this.#lockedScrollY === null) return;
    const restoreY = this.#lockedScrollY;
    this.#lockedScrollY = null;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.remove('is-modal-open');
      document.body.style.top = '';
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo(0, restoreY);
    }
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
   * 整数入力欄での `keydown` イベントを検証し、物理キーボード併用時の1打鍵目上書き・確定および許可外キー抑止を実行する。
   * キーパッド対象の素点・チップ入力欄では選択直後の1打鍵目で既存値を上書きし、全数値欄で許可外の文字入力を `preventDefault` で遮断する。
   * @param {KeyboardEvent} event キー押下イベント
   */
  handleNumericKeyDown(event) {
    const target = event.target;
    const mode = target?.dataset?.numericMode;
    if (!mode) return;

    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const keypadPlayerId = target?.dataset?.inlineScore || target?.dataset?.chipInput || null;
    const isKeypadField =
      keypadPlayerId !== null &&
      (this.#activeModal?.type === 'halfGame' || this.#activeModal?.type === 'chip');

    if (isKeypadField) {
      if (this.#keypadActivePlayerId !== keypadPlayerId) {
        this.activateKeypadField(keypadPlayerId, { triggerAutoFill: true, focusDom: false });
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        this.handleKeypadPress('submit');
        return;
      }
      if (/^[0-9]$/.test(event.key) && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.handleKeypadPress(event.key);
        if (typeof target.setSelectionRange === 'function') {
          const len = String(target.value ?? '').length;
          target.setSelectionRange(len, len);
        }
        return;
      }
      if (mode === 'signed-int' && event.key === '-' && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.#keypadOverwriteNext = false;
        this.applyKeypadFieldValue(keypadPlayerId, '-');
        if (typeof target.setSelectionRange === 'function') {
          target.setSelectionRange(1, 1);
        }
        return;
      }
      if (
        ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
      ) {
        this.#keypadOverwriteNext = false;
        return;
      }
    }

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
   * メイン画面領域の `input` イベントでプレイヤー台帳検索のDOM差分更新および数値入力欄の許可外文字除外を実行する。
   * 検索時は画面全体の再描画を避けてフォーカスを維持し、数値欄ではペースト・IME確定由来の不正文字を直ちに取り除く。
   * @param {Event} event 入力イベント
   */
  handleRootInput(event) {
    const target = event.target;
    if (target?.dataset?.action === 'search-ledger-players') {
      this.#playerLedgerQuery = String(target.value ?? '');
      this.#playerLedgerLimit = 20;
      this.syncLedgerPlayerListDom();
      return;
    }
    const mode = target?.dataset?.numericMode;
    if (!mode) return;
    const sanitized = this.sanitizeIntegerInput(target.value, mode);
    if (target.value !== sanitized) {
      target.value = sanitized;
    }
  }

  /**
   * 現在開いているキーパッド対象ポップアップの入力欄プレイヤーID配列をスコア帳の列順で返す。
   * 前後欄移動キー `◀` / `▶` の移動順序および初期選択欄の決定に用いる。
   * @returns {string[]} 入力対象プレイヤーID配列
   */
  keypadFieldPlayerIds() {
    if (this.#activeModal?.type === 'halfGame' && this.#inlineDraft) {
      return [...this.#inlineDraft.participantIds];
    }
    if (this.#activeModal?.type === 'chip') {
      const session = this.#store.currentSession();
      return session ? [...session.participantIdsIterable()] : [];
    }
    return [];
  }

  /**
   * キーパッド選択中の入力欄ラッパー要素へ寸法不変の選択ハイライトクラスを同期する。
   * 線幅や余白を変えずに選択中の1枠のみを強調し、項目切替時のモーダル寸法変化を防ぐ。
   */
  syncKeypadHighlightDom() {
    const activePid = this.#keypadActivePlayerId;
    for (const el of this.#modalRoot.querySelectorAll('[data-inline-wrap]')) {
      el.classList.toggle('is-keypad-active', el.dataset.inlineWrap === activePid);
    }
    for (const el of this.#modalRoot.querySelectorAll('[data-chip-wrap]')) {
      el.classList.toggle('is-keypad-active', el.dataset.chipWrap === activePid);
    }
  }

  /**
   * 半荘またはチップポップアップ内の指定プレイヤー入力欄を選択状態にし、1打鍵上書き待機と自動計算を連動実行する。
   * ネイティブ `select()` を呼ばずにフォーカスと選択ハイライトを更新し、差分発生時の欄移動では残り素点または合計0枚チップを自動入力する。
   * @param {string} playerId 選択対象のプレイヤーID
   * @param {{ triggerAutoFill?: boolean, focusDom?: boolean }} [options] 自動計算・DOMフォーカス制御オプション
   */
  activateKeypadField(playerId, options = {}) {
    const { triggerAutoFill = true, focusDom = true } = options;
    const fieldIds = this.keypadFieldPlayerIds();
    if (!playerId || !fieldIds.includes(playerId)) return;

    const previousPlayerId = this.#keypadActivePlayerId;
    this.#keypadActivePlayerId = playerId;
    this.#keypadOverwriteNext = true;
    if (this.#inlineDraft && previousPlayerId !== playerId) {
      this.#inlineDraft.activelyClearedPlayerId = null;
    }
    this.syncKeypadHighlightDom();

    if (triggerAutoFill && this.#activeModal?.type === 'chip') {
      const session = this.#store.currentSession();
      if (
        session &&
        this.#activeModal.autoCalc &&
        session.hasParticipant(playerId) &&
        this.#activeModal.lastEditedPlayerId !== playerId
      ) {
        const draftChips = this.#activeModal.draftChips;
        const targetText = String(draftChips[playerId] ?? '').trim();
        let canAutoFill = targetText !== '-';
        if (canAutoFill) {
          for (const memberId of session.participantIdsIterable()) {
            const text = String(draftChips[memberId] ?? '').trim();
            if (memberId !== playerId && !/^-?\d+$/.test(text)) {
              canAutoFill = false;
              break;
            }
            if (memberId === playerId && text !== '' && !/^-?\d+$/.test(text)) {
              canAutoFill = false;
              break;
            }
          }
        }
        if (canAutoFill) {
          const filledRes = session.fillFocusedChipDraftSlot(draftChips, playerId, {
            lastEditedPlayerId: this.#activeModal.lastEditedPlayerId,
          });
          if (filledRes.filled) {
            this.#activeModal.draftChips = filledRes.chips;
            this.#activeModal.lastEditedPlayerId = null;
            const inputEl = this.#modalRoot.querySelector(`#modal-chip-${CSS.escape(playerId)}`);
            if (inputEl) {
              inputEl.value = filledRes.chips[playerId];
            }
            this.syncChipModalDom();
          }
        }
      }
    }

    if (triggerAutoFill && this.#activeModal?.type === 'halfGame' && this.#inlineDraft) {
      const session = this.#store.currentSession();
      const draft = this.#inlineDraft;
      if (
        session &&
        draft.participantIds.length === 4 &&
        draft.participantIds.includes(playerId) &&
        draft.lastEditedPlayerId !== playerId
      ) {
        const targetEntry = draft.entriesByPlayer.get(playerId);
        const targetText = targetEntry?.hundredsInput === null ? '' : String(targetEntry?.hundredsInput ?? '').trim();
        if (targetEntry && targetText !== '-') {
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
              item.playerId !== playerId &&
              (item.hundredsInput === null || item.hundredsInput === '-' || !/^-?\d+$/.test(item.hundredsInput))
          );
          if (!hasInvalidOther && (targetText === '' || /^-?\d+$/.test(targetText))) {
            const rule = this.#store.rules().getById(session.ruleId());
            const filledRes = session.fillFocusedDraftSlot(draftInputs, playerId, rule, {
              lastEditedPlayerId: draft.lastEditedPlayerId,
            });
            if (filledRes.filled) {
              const updatedTarget = filledRes.entries.find((item) => item.playerId === playerId);
              if (updatedTarget) {
                targetEntry.hundredsInput = updatedTarget.hundredsInput;
                targetEntry.autoFilled = updatedTarget.autoFilled;
                targetEntry.manuallyEdited = updatedTarget.manuallyEdited;
                draft.lastEditedPlayerId = null;
                const inputEl = this.#modalRoot.querySelector(`[data-inline-score="${CSS.escape(playerId)}"]`);
                if (inputEl) {
                  inputEl.value = updatedTarget.hundredsInput ?? '';
                }
                const wrapEl = this.#modalRoot.querySelector(`[data-inline-wrap="${CSS.escape(playerId)}"]`);
                if (wrapEl) {
                  wrapEl.classList.toggle('is-autofilled', updatedTarget.autoFilled && !updatedTarget.manuallyEdited);
                }
                this.syncInlineDraftDom();
              }
            }
          }
        }
      }
    }

    if (focusDom) {
      const selector =
        this.#activeModal?.type === 'halfGame'
          ? `[data-inline-score="${CSS.escape(playerId)}"]`
          : `#modal-chip-${CSS.escape(playerId)}`;
      const inputEl = this.#modalRoot.querySelector(selector);
      if (inputEl && document.activeElement !== inputEl && typeof inputEl.focus === 'function') {
        inputEl.focus({ preventScroll: true });
      }
    }
  }

  /**
   * アプリ内数値キーパッドまたは物理キーボード1打鍵目上書きによって算出した文字列を選択中ドラフトへ反映する。
   * 許可文字サニタイズ後にDOM入力値と内部ドラフト状態を同期し、再描画を行わず差分更新する。
   * @param {string} playerId 対象プレイヤーID
   * @param {string} rawNextValue 反映する入力文字列
   */
  applyKeypadFieldValue(playerId, rawNextValue) {
    const sanitized = this.sanitizeIntegerInput(rawNextValue, 'signed-int');
    if (this.#activeModal?.type === 'halfGame' && this.#inlineDraft) {
      const entry = this.#inlineDraft.entriesByPlayer.get(playerId);
      if (!entry) return;
      const inputEl = this.#modalRoot.querySelector(`[data-inline-score="${CSS.escape(playerId)}"]`);
      if (inputEl) {
        inputEl.value = sanitized;
      }
      if (sanitized === '') {
        entry.hundredsInput = null;
        entry.autoFilled = false;
        entry.manuallyEdited = false;
        this.#inlineDraft.lastEditedPlayerId = null;
        this.#inlineDraft.activelyClearedPlayerId = playerId;
      } else {
        entry.hundredsInput = sanitized;
        entry.manuallyEdited = true;
        this.#inlineDraft.lastEditedPlayerId = playerId;
        this.#inlineDraft.activelyClearedPlayerId = null;
      }
      this.syncInlineDraftDom();
      return;
    }

    if (this.#activeModal?.type === 'chip') {
      const inputEl = this.#modalRoot.querySelector(`#modal-chip-${CSS.escape(playerId)}`);
      if (inputEl) {
        inputEl.value = sanitized;
      }
      this.#activeModal.draftChips[playerId] = sanitized;
      this.#activeModal.lastEditedPlayerId = playerId;
      this.syncChipModalDom();
    }
  }

  /**
   * アプリ内数値キーパッドの各キー（数字・符号切替・1文字削除・欄クリア・前後移動・確定）押下を処理する。
   * 選択直後の1打鍵目数字入力で既存値を上書きし、2打鍵目以降は末尾へ桁を追加する。
   * @param {string} key 押下されたキー識別子
   */
  handleKeypadPress(key) {
    if (!this.#activeModal) return;
    if (key === 'submit') {
      if (this.#activeModal.type === 'halfGame') {
        this.submitInlineGame();
      } else if (this.#activeModal.type === 'chip') {
        this.submitChipModal();
      }
      return;
    }

    const fieldIds = this.keypadFieldPlayerIds();
    if (fieldIds.length === 0) return;
    if (!this.#keypadActivePlayerId || !fieldIds.includes(this.#keypadActivePlayerId)) {
      this.#keypadActivePlayerId = fieldIds[0];
      this.#keypadOverwriteNext = true;
      this.syncKeypadHighlightDom();
    }

    if (key === 'prev' || key === 'next') {
      const currentIdx = fieldIds.indexOf(this.#keypadActivePlayerId);
      const delta = key === 'next' ? 1 : -1;
      const nextIdx = (currentIdx + delta + fieldIds.length) % fieldIds.length;
      this.activateKeypadField(fieldIds[nextIdx], { triggerAutoFill: true, focusDom: true });
      return;
    }

    const pid = this.#keypadActivePlayerId;
    const current =
      this.#activeModal.type === 'halfGame'
        ? String(this.#inlineDraft?.entriesByPlayer.get(pid)?.hundredsInput ?? '').trim()
        : String(this.#activeModal.draftChips?.[pid] ?? '').trim();

    let nextVal = current;
    if (/^[0-9]$/.test(key)) {
      if (this.#keypadOverwriteNext) {
        nextVal = key;
        this.#keypadOverwriteNext = false;
      } else if (current === '' || current === '0') {
        nextVal = key;
      } else if (current === '-' || current === '-0') {
        nextVal = key === '0' ? '-0' : `-${key}`;
      } else {
        nextVal = `${current}${key}`;
      }
    } else if (key === 'sign') {
      this.#keypadOverwriteNext = false;
      if (current === '' || current === '0') {
        nextVal = '-';
      } else if (current === '-' || current === '-0') {
        nextVal = '';
      } else if (current.startsWith('-')) {
        nextVal = current.slice(1);
      } else {
        nextVal = `-${current}`;
      }
    } else if (key === 'backspace') {
      this.#keypadOverwriteNext = false;
      nextVal = current.length > 0 ? current.slice(0, -1) : '';
    } else if (key === 'clear') {
      this.#keypadOverwriteNext = false;
      nextVal = '';
    } else {
      throw new Error(`未定義のキーパッドキーである: ${String(key)}`);
    }

    this.applyKeypadFieldValue(pid, nextVal);
  }

  /**
   * 入力ポップアップ（半荘素点・チップ）内の入力欄へフォーカスが入った際の欄選択と自動計算連動を処理する。
   * 別メンバー欄へフォーカスが移った時点で選択ハイライト・1打鍵上書き待機・自動計算補完を一括適用する。
   * @param {FocusEvent} event フォーカスインイベント
   */
  handleModalFocusIn(event) {
    const target = event.target;
    const pid = target?.dataset?.inlineScore || target?.dataset?.chipInput || null;
    if (!pid) return;
    if (this.#activeModal?.type !== 'halfGame' && this.#activeModal?.type !== 'chip') return;
    if (this.#keypadActivePlayerId !== pid) {
      this.activateKeypadField(pid, { triggerAutoFill: true, focusDom: false });
    }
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
   * 共通モーダルを開いて背面スクロールを固定し、モーダルを描画する。
   * 確認ダイアログ・対局設定・ルール編集・改名・テキストコピー・半荘追加編集・チップ入力の各モーダルを統一管理する。
   * @param {object} modalState モーダル定義状態
   */
  openModal(modalState) {
    this.#activeModal = modalState;
    this.lockBodyScroll();
    this.renderModal();
  }

  /**
   * 現在開いている共通モーダルを閉じ、キーパッド選択状態と背面ページのスクロール固定を解除する。
   * キャンセル操作や `Escape` キー押下時に用いる。
   */
  closeModal() {
    this.#activeModal = null;
    this.#keypadActivePlayerId = null;
    this.#keypadOverwriteNext = false;
    this.#modalRoot.innerHTML = '';
    this.#editingGameId = null;
    this.unlockBodyScroll();
  }

  /**
   * 現在選択中の対局セッション向けに新規半荘入力ドラフトを初期化する。
   * 入力枠の並び順と既定の同点優先順はいずれもスコア帳列順の参加4人で初期化する。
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
      seatOrderIds: [...participantIds],
      entriesByPlayer,
      lastEditedPlayerId: null,
      activelyClearedPlayerId: null,
      lastAuxSignature: '',
      lastTieGroups: [],
    };
  }

  /**
   * 既存の半荘データを編集ドラフトへ読み込み、先頭参加者をキーパッド初期選択として半荘編集ポップアップを開く。
   * 素点入力4枠の並び順はスコア帳の列順で固定し、保存済みの同点優先順は `seatOrderIds` へ別保持する。
   * @param {string} gameId 編集対象の半荘ID
   */
  startInlineEditGame(gameId) {
    const session = this.#store.currentSession();
    if (!session) return;
    const game = session.gameById(gameId);
    const participantIds = [...session.participantIdsIterable()].filter((pid) => game.hasPlayer(pid));
    const seatOrderIds = [];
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
      seatOrderIds.push(entry.playerId());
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
      seatOrderIds,
      entriesByPlayer,
      lastEditedPlayerId: null,
      activelyClearedPlayerId: null,
      lastAuxSignature: '',
      lastTieGroups: [],
    };
    this.#keypadActivePlayerId = participantIds[0] ?? null;
    this.#keypadOverwriteNext = true;
    this.openModal({
      type: 'halfGame',
      mode: 'edit',
      gameId: game.id(),
      title: `#${game.gameNumber()} 半荘編集`,
    });
  }

  /**
   * 新規半荘の半荘追加ポップアップを開く。
   * 参加4人初期選択と空欄ドラフトを用意し、先頭参加者をキーパッド選択状態としてモーダル表示する。
   */
  openNewHalfGameModal() {
    const session = this.#store.currentSession();
    if (!session) return;
    this.resetInlineDraftForCurrentSession();
    this.#keypadActivePlayerId = this.#inlineDraft?.participantIds[0] ?? null;
    this.#keypadOverwriteNext = true;
    this.openModal({
      type: 'halfGame',
      mode: 'create',
      gameId: null,
      title: `#${session.gameCount() + 1} 半荘追加`,
    });
  }

  /**
   * チップ増減を表形式で一括入力するポップアップを開く。
   * 現在の保存済み枚数をドラフトへ複写し、指定メンバーまたは先頭参加者をキーパッド選択状態にしてモーダルを表示する。
   * @param {string|null} [focusPlayerId] 初期選択対象のプレイヤーID
   */
  openChipModal(focusPlayerId = null) {
    const session = this.#store.currentSession();
    if (!session) return;
    /** @type {Record<string, string>} */
    const draftChips = {};
    const participantIds = [...session.participantIdsIterable()];
    for (const pid of participantIds) {
      draftChips[pid] = String(session.chipOf(pid));
    }
    this.#keypadActivePlayerId =
      focusPlayerId && session.hasParticipant(focusPlayerId) ? focusPlayerId : participantIds[0] ?? null;
    this.#keypadOverwriteNext = true;
    this.openModal({
      type: 'chip',
      autoCalc: true,
      draftChips,
      lastEditedPlayerId: null,
    });
  }

  /**
   * 表示対象の画面IDを切り替え、遷移先画面の段階表示上限を初期値へ一元リセットする。
   * 設定画面（`00400`）へ遷移した際はプレイヤー台帳の表示上限を初期値 `20` 件へ戻す。
   * @param {'00500'|'00100'|'00200'|'00400'} screenId 遷移先の画面ID
   */
  setActiveScreen(screenId) {
    if (!['00500', '00100', '00200', '00400'].includes(screenId)) {
      throw new Error(`未定義の画面IDである: ${String(screenId)}`);
    }
    this.#activeScreen = screenId;
    if (screenId === '00400') {
      this.#playerLedgerLimit = 20;
    }
  }

  /**
   * 画面全体を描画する。
   * 起動時または描画時のデータ不整合エラー検知時は暗黙上書きせず専用エラー画面で停止し、正常時は共通ヘッダーと現在画面を描画する。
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

    let headerHtml = '';
    let bodyHtml = '';
    try {
      const session = this.#store.currentSession();
      if (session && this.#inlineDraftSessionId !== session.id()) {
        this.resetInlineDraftForCurrentSession();
      } else if (!session) {
        this.#inlineDraft = null;
        this.#inlineDraftSessionId = null;
        if (this.#activeScreen === '00100' || this.#activeScreen === '00200') {
          this.setActiveScreen('00500');
        }
      }

      if (this.#activeScreen === '00500') {
        bodyHtml = this.renderSessionListScreen();
      } else if (this.#activeScreen === '00100') {
        bodyHtml = this.renderScoreLedgerScreen();
      } else if (this.#activeScreen === '00200') {
        bodyHtml = this.renderSettlementScreen();
      } else if (this.#activeScreen === '00400') {
        bodyHtml = this.renderLedgerScreen();
      } else {
        throw new Error(`未定義の画面IDである: ${String(this.#activeScreen)}`);
      }
      headerHtml = this.renderHeader();
    } catch (err) {
      this.#bootError = err instanceof Error ? err.message : String(err);
      this.#root.innerHTML = this.renderBootErrorScreen();
      if (!skipModal) {
        this.renderModal();
      }
      return;
    }

    const errorBannerHtml = this.#inlineBannerError
      ? `<div class="banner banner-error" role="alert"><span>${this.escapeHtml(this.#inlineBannerError)}</span><button type="button" class="btn btn-ghost" data-action="clear-error">閉じる</button></div>`
      : '';

    this.#root.innerHTML = `
      <div class="app-shell">
        ${headerHtml}
        ${errorBannerHtml}
        <main class="main-content" id="main-content">
          ${bodyHtml}
        </main>
        <button type="button" class="btn scroll-top-btn" data-action="scroll-to-top" aria-label="ページのトップへ戻る">↑ トップへ戻る</button>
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
   * 現在の画面階層に応じた単一 `<h1>` を含む共通ヘッダーHTMLを組み立てる。
   * 対局一覧画面（`00500`）は `＋ 新規対局`・`設定`、1日の対局画面（`00100`・`00200`）は主見出しを対局日として左上 `← 対局一覧`・右上 `対局設定` と半荘数・現在ルール名・2タブ、設定画面（`00400`）は `← 対局一覧` のみを配置する。
   * @returns {string} 共通ヘッダーHTML
   */
  renderHeader() {
    if (this.#activeScreen === '00500') {
      return `
        <header class="app-header">
          <div class="header-top">
            <h1 class="app-title">雀簿Auto</h1>
            <div class="header-actions">
              <button type="button" class="btn btn-primary" data-action="open-new-session">＋ 新規対局</button>
              <button type="button" class="btn" data-action="switch-screen" data-screen="00400">設定</button>
            </div>
          </div>
        </header>
      `;
    }

    if (this.#activeScreen === '00400') {
      return `
        <header class="app-header">
          <div class="header-top">
            <button type="button" class="btn" data-action="switch-screen" data-screen="00500">← 対局一覧</button>
            <h1 class="app-title">設定・台帳管理</h1>
          </div>
        </header>
      `;
    }

    const session = this.#store.currentSession();
    if (!session) {
      throw new Error('選択中の対局セッションが存在しない状態で1日の対局ヘッダーを描画できない');
    }
    const rule = this.#store.rules().getById(session.ruleId());

    const navItems = [
      { id: '00100', label: 'スコア帳' },
      { id: '00200', label: '精算' },
    ];

    return `
      <header class="app-header">
        <div class="header-top">
          <button type="button" class="btn" data-action="switch-screen" data-screen="00500">← 対局一覧</button>
          <div class="header-actions">
            <button type="button" class="btn" data-action="open-edit-session">対局設定</button>
          </div>
        </div>
        <div class="session-header-info">
          <h1 class="app-title session-header-title num">${this.escapeHtml(session.date())}</h1>
          <span class="muted num session-header-sub">${session.gameCount()}半荘 / ${this.escapeHtml(rule.name())}</span>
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
   * 対局一覧画面（`00500`）のHTMLを1対局1独立カード一覧と参加対局別の「自分」成績表示または未設定案内で組み立てる。
   * 同日複数対局を含め1対局ごとに独立カードとして新しい日付順・同日は新しい登録順で並べ、「自分」未設定時は設定画面を開く単一案内導線を表示する。
   * @returns {string} 画面 `00500` HTML
   */
  renderSessionListScreen() {
    const selfPlayer = this.#store.selfPlayer();
    const sortedSessions = this.#store.sessions().sortByDateDesc();
    const unsetGuideHtml =
      selfPlayer === null
        ? `
          <div class="banner self-unset-banner" data-self-unset-guide>
            <span class="self-unset-text">「自分」を設定すると参加対局ごとの成績を表示します。</span>
            <button type="button" class="btn flat-row-btn" data-action="switch-screen" data-screen="00400">設定を開く</button>
          </div>
        `
        : '';

    if (sortedSessions.count() === 0) {
      return `
        ${unsetGuideHtml}
        <section class="empty-state">
          <h2 class="card-title">対局がありません</h2>
          <p>「＋ 新規対局」から対局を作成してください。</p>
        </section>
      `;
    }

    const sessionsHtml = [...sortedSessions]
      .map((session) => this.renderSessionCardHtml(session))
      .join('');

    return `${unsetGuideHtml}${sessionsHtml}`;
  }

  /**
   * 対局一覧画面（`00500`）の1対局分の独立カードHTMLを組み立てる。
   * 上部に対局日、下部に多重枠なしの左右2カラム（左カラムに参加メンバー名と自分参加時の平均着順・実質収支、右カラムに半荘数と自分参加時の縦4行着順獲得回数）を描画する。
   * @param {import('../domain/GameSession.js').GameSession} session 描画対象の対局セッション
   * @returns {string} 1対局独立カードのHTML
   */
  renderSessionCardHtml(session) {
    const memberNames = [...session.participantIdsIterable()]
      .map((pid) => this.#store.players().getById(pid).name())
      .join('・');
    const gameCount = session.gameCount();
    const gamesTone = gameCount > 0 ? 'tone-positive' : 'tone-zero';
    const selfStat = this.#store.selfSessionStat(session.id());

    let leftSelfHtml = '';
    let rightSelfHtml = '';
    if (selfStat !== null) {
      const avgRankTone = selfStat.averageRank
        ? `tone-${selfStat.averageRank.displayTone('unsigned')}`
        : 'tone-zero';
      const netYen = selfStat.netProfitAmount;
      const netTone = `tone-${netYen.displayTone('signed')}`;
      const rankCounts = selfStat.rankCounts;
      rankCounts.validateTotalGames(selfStat.gamesPlayed);

      leftSelfHtml = `
        <span class="session-self-metrics" data-session-self>
          <span class="session-self-metric-row">
            <span class="session-self-label muted">平均着順</span>
            <strong class="session-self-value num ${avgRankTone}" data-session-self-avg>${this.escapeHtml(selfStat.averageRankText)}</strong>
          </span>
          <span class="session-self-metric-row">
            <span class="session-self-label muted">実質収支</span>
            <strong class="session-self-value num ${netTone}" data-session-self-profit>${this.escapeHtml(netYen.format({ signed: true, withUnit: true }))}</strong>
          </span>
        </span>
      `;

      const rankRowsHtml = [1, 2, 3, 4]
        .map((rank) => {
          const rankTone = `tone-${rankCounts.displayToneOf(rank, 'unsigned')}`;
          const rankCountText = rankCounts.formatOf(rank);
          return `
            <span class="session-rank-row" data-session-self-rank-row="${rank}">
              <span class="session-rank-label muted num">${rank}着</span>
              <strong class="session-rank-count num ${rankTone}" data-session-self-rank="${rank}">${this.escapeHtml(rankCountText)}</strong>
              <span class="session-rank-unit muted">回</span>
            </span>
          `;
        })
        .join('');

      rightSelfHtml = `
        <span class="session-self-ranks" data-session-self-ranks>${rankRowsHtml}</span>
      `;
    }

    return `
      <article class="card session-card" data-session-card="${this.escapeHtml(session.id())}">
        <button
          type="button"
          class="session-card-body"
          data-action="open-session"
          data-session-id="${this.escapeHtml(session.id())}"
        >
          <span class="session-card-date num" data-session-date>${this.escapeHtml(session.date())}</span>
          <span class="session-card-columns">
            <span class="session-card-left">
              <span class="session-card-members ellipsis-text" title="${this.escapeHtml(memberNames)}">${this.escapeHtml(memberNames)}</span>
              ${leftSelfHtml}
            </span>
            <span class="session-card-right">
              <span class="session-card-games"><strong class="session-card-games-num num ${gamesTone}">${gameCount}</strong><span class="session-card-games-unit muted">半荘</span></span>
              ${rightSelfHtml}
            </span>
          </span>
        </button>
      </article>
    `;
  }

  /**
   * 対局スコア帳画面（`00100`）のHTMLを組み立てる。
   * 重複見出しとルール切替バーを省き、操作バーと計算後ポイント・素点の2項目のみを表示するスコア帳を構成する。
   * @returns {string} 画面 `00100` HTML
   */
  renderScoreLedgerScreen() {
    const session = this.#store.currentSession();
    if (!session) {
      return `
        <section class="empty-state">
          <h2 class="card-title">表示対象の対局が選択されていません</h2>
          <p>対局一覧から対象の対局を選択してください。</p>
          <button type="button" class="btn" data-action="switch-screen" data-screen="00500">← 対局一覧へ戻る</button>
        </section>
      `;
    }

    const rule = this.#store.rules().getById(session.ruleId());
    const settlement = session.settle(rule);
    const participantIds = [...session.participantIdsIterable()];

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
      <section class="card score-card" aria-label="対局スコア帳">
        <div class="score-card-toolbar">
          <div class="score-card-actions">
            <button type="button" class="btn" data-action="open-chip-modal">チップ</button>
            <button type="button" class="btn btn-primary" data-action="open-new-game-modal">＋ 半荘追加</button>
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
              ${gameRowsHtml || `<tr><td colspan="${participantIds.length + 1}" class="score-empty-row muted">「＋ 半荘追加」から記録してください</td></tr>`}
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
      <div class="score-guide-actions" data-score-guide-actions>
        <button type="button" class="btn" data-action="open-fu-guide">符計算</button>
        <button type="button" class="btn" data-action="open-yaku-guide">役一覧</button>
      </div>
    `;
  }

  /**
   * 半荘素点入力・編集ポップアップの内部HTMLを組み立てる。
   * OSソフトキーボードを起動しない `inputmode="none"` の2列×2行グリッドと固定高さ差分行で構成し、主操作は下部固定キーパッドの `確定` 1箇所へ集約する。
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
        const activeClass = this.#keypadActivePlayerId === pid ? 'is-keypad-active' : '';
        return `
          <div class="inline-score-card">
            <label class="inline-score-name" for="inline-score-${this.escapeHtml(pid)}" title="${this.escapeHtml(playerName)}">${this.escapeHtml(playerName)}</label>
            <div class="hundreds-wrap ${autoClass} ${activeClass}" data-inline-wrap="${this.escapeHtml(pid)}" data-action="select-keypad-field" data-player-id="${this.escapeHtml(pid)}">
              <input
                id="inline-score-${this.escapeHtml(pid)}"
                type="text"
                inputmode="none"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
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
        `;
      })
      .join('');

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">${this.escapeHtml(modal.title)}</h2>
        <div class="modal-header-actions">
          ${
            isEditing
              ? `<button type="button" class="btn btn-danger flat-row-btn" data-action="confirm-delete-game" data-game-id="${this.escapeHtml(modal.gameId)}">削除</button>`
              : ''
          }
          <button type="button" class="btn flat-row-btn" data-action="close-modal">キャンセル</button>
        </div>
      </div>
      <div class="inline-popup-body">
        <div class="inline-score-grid">
          ${scoreItems}
        </div>
        <div class="inline-aux-container" data-inline-aux></div>
        <div class="inline-diff-status num" data-inline-diff role="status" aria-live="polite"></div>
      </div>
    `;
  }

  /**
   * チップ増減入力ポップアップの内部HTMLを表形式で組み立てる。
   * ヘッダー（タイトル・自動計算切替・キャンセル）、全参加メンバー横1列の現在・変更後表（`inputmode="none"`）、および固定高さの合計ズレ行で構成する。
   * @param {object} modal チップモーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderChipModalContent(modal) {
    const session = this.#store.currentSession();
    if (!session) return '';
    const participantIds = [...session.participantIdsIterable()];
    const draftChips = modal.draftChips ?? {};

    const memberCols = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        return `
          <th scope="col" class="chip-sheet-member-col" title="${this.escapeHtml(name)}">
            <span class="chip-member-name">${this.escapeHtml(name)}</span>
          </th>
        `;
      })
      .join('');

    const currentCells = participantIds
      .map((pid) => {
        const saved = session.chipOf(pid);
        const tone = this.chipToneClass(saved);
        const text = saved > 0 ? `+${saved}` : String(saved);
        return `<td class="chip-sheet-current num ${tone}">${this.escapeHtml(text)}</td>`;
      })
      .join('');

    const draftCells = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        const raw = draftChips[pid] ?? String(session.chipOf(pid));
        const tone = this.chipToneClass(raw);
        const activeClass = this.#keypadActivePlayerId === pid ? 'is-keypad-active' : '';
        return `
          <td class="chip-sheet-edit-cell">
            <div class="chip-sheet-input-wrap ${activeClass}" data-chip-wrap="${this.escapeHtml(pid)}" data-action="select-keypad-field" data-player-id="${this.escapeHtml(pid)}">
              <input
                id="modal-chip-${this.escapeHtml(pid)}"
                type="text"
                inputmode="none"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
                data-numeric-mode="signed-int"
                data-chip-input="${this.escapeHtml(pid)}"
                class="chip-sheet-input num ${tone}"
                aria-label="${this.escapeHtml(name)}の変更後チップ枚数"
                value="${this.escapeHtml(raw)}"
              />
            </div>
          </td>
        `;
      })
      .join('');

    return `
      <div class="modal-header chip-sheet-header">
        <h2 id="janbo-modal-title" class="modal-title">チップ</h2>
        <div class="modal-header-actions">
          <label class="chip-auto-toggle">
            <input type="checkbox" data-action="toggle-chip-autocalc" ${modal.autoCalc ? 'checked' : ''} />
            <span>自動計算</span>
          </label>
          <button type="button" class="btn flat-row-btn" data-action="close-modal">キャンセル</button>
        </div>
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
      <div class="chip-sum-line num tone-negative" data-chip-sum-status role="status" aria-live="polite"></div>
    `;
  }

  /**
   * 画面下部に固定高さで常時表示するポップアップ専用アプリ内数値キーパッドHTMLを生成する。
   * 数字 `0`〜`9`、符号切替 `±`、1文字削除、欄クリア、前後欄移動 `◀` / `▶`、およびモーダル内唯一の主操作ボタン `確定` を4列×4行で配置する。
   * @returns {string} アプリ内数値キーパッドHTML
   */
  renderNumericKeypadHtml() {
    const submitBusyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    return `
      <div class="numeric-keypad-dock" data-numeric-keypad role="group" aria-label="数値入力キーパッド">
        <div class="numeric-keypad-grid">
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="7" aria-label="7">7</button>
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="8" aria-label="8">8</button>
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="9" aria-label="9">9</button>
          <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="backspace" aria-label="1文字削除">⌫</button>
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="4" aria-label="4">4</button>
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="5" aria-label="5">5</button>
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="6" aria-label="6">6</button>
          <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="clear" aria-label="欄クリア">クリア</button>
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="1" aria-label="1">1</button>
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="2" aria-label="2">2</button>
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="3" aria-label="3">3</button>
          <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="sign" aria-label="符号切替">±</button>
          <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="0" aria-label="0">0</button>
          <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="prev" aria-label="前の入力欄へ移動">◀</button>
          <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="next" aria-label="次の入力欄へ移動">▶</button>
          <button type="button" class="keypad-btn btn-primary" data-action="keypad-press" data-keypad-key="submit" ${submitBusyAttr}>確定</button>
        </div>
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
   * 半荘入力ポップアップ内の計算結果・自動計算値・固定高さ差分表示・条件付き補助入力領域をDOM差分更新する。
   * ポップアップ全体の再描画を避け、選択ハイライトおよびモーダル表示位置と縦サイズを維持する。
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
    const submitBtn = container.querySelector('[data-keypad-key="submit"]');
    const auxEl = container.querySelector('[data-inline-aux]');
    if (!diffEl || !auxEl) return;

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

            if (
              draft.activelyClearedPlayerId === item.playerId &&
              item.autoFilled &&
              !item.manuallyEdited
            ) {
              stateEntry.hundredsInput = null;
              stateEntry.autoFilled = false;
              stateEntry.manuallyEdited = false;
              if (inputEl) {
                inputEl.value = '';
              }
              if (wrapEl) {
                wrapEl.classList.remove('is-autofilled');
              }
              draftResult = {
                ...draftResult,
                rawSum: null,
                diff: null,
                isReady: false,
              };
              continue;
            }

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

    // 固定高さの差分ステータスおよび二重送信抑止状態を更新する
    if (inputErrorText) {
      diffEl.textContent = inputErrorText;
      diffEl.className = 'inline-diff-status num tone-negative';
    } else if (waitingSignNumber) {
      diffEl.textContent = '数値を入力してください';
      diffEl.className = 'inline-diff-status num tone-zero';
    } else if (draftResult && draftResult.rawSum !== null) {
      if (draftResult.diff === 0) {
        diffEl.textContent = '';
        diffEl.className = 'inline-diff-status num';
      } else {
        const sign = draftResult.diff > 0 ? `+${draftResult.diff.toLocaleString('en-US')}` : draftResult.diff.toLocaleString('en-US');
        diffEl.textContent = `合計差 ${sign}点`;
        diffEl.className = 'inline-diff-status num tone-negative';
      }
    } else {
      diffEl.textContent = '';
      diffEl.className = 'inline-diff-status num';
    }
    if (submitBtn) {
      submitBtn.disabled = this.#isSubmitting;
      if (this.#isSubmitting) {
        submitBtn.setAttribute('aria-busy', 'true');
      } else {
        submitBtn.removeAttribute('aria-busy');
      }
    }

    // トビ・同点・焼き鳥・5〜6人参加切替の条件判定および無効な飛ばし相手指定の正規化
    const bustedIds = [];
    const nonBustedIds = [];
    const scoreByPlayer = new Map();
    if (draftResult) {
      for (const item of draftResult.entries) {
        const stateEntry = draft.entriesByPlayer.get(item.playerId);
        if (item.rawScore !== null && stateEntry?.hundredsInput !== null) {
          scoreByPlayer.set(item.playerId, item.rawScore);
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

    const tieGroups =
      selectedIds.length === 4 && draft.seatOrderIds.length === 4 && draftResult
        ? session.detectTieGroups(
            draft.seatOrderIds.map((pid) => ({
              playerId: pid,
              rawScore: scoreByPlayer.get(pid) ?? null,
              bustedBy: draft.entriesByPlayer.get(pid)?.bustedBy ?? null,
            })),
            rule
          )
        : [];
    draft.lastTieGroups = tieGroups;

    const tieSignature = tieGroups.map((g) => `${g.score.value()}:${g.playerIds.join(',')}`).join(';');
    const auxSignature = [
      session.participantCount(),
      selectedIds.join(','),
      rule.showsTobiInput() ? `tobi-on:${bustedIds.join(',')}` : 'tobi-off',
      nonBustedIds.join(','),
      tieSignature,
      rule.tieRule(),
      rule.showsYakitoriInput() ? 'yaki-on' : 'yaki-off',
    ].join('|');

    if (forceAuxRender || auxSignature !== draft.lastAuxSignature) {
      draft.lastAuxSignature = auxSignature;
      auxEl.innerHTML = this.renderInlineAuxControls(session, rule, bustedIds, nonBustedIds, tieGroups);
    }
    this.syncKeypadHighlightDom();
  }

  /**
   * 該当条件発生時のみ展開するインライン補助入力（参加4人切替・飛ばし相手・同点優先選択・焼き鳥）のHTMLを組み立てる。
   * 5人以上対局時のみ参加4人選択を表示し、トビONかつマイナス素点発生時のみ飛ばし相手選択を表示し、同点優先はルールが席順優先かつ同点発生時のみ同点メンバー同士の上下選択を表示する。
   * @param {import('../domain/GameSession.js').GameSession} session 対象対局セッション
   * @param {ScoringRule} rule 適用計算ルール
   * @param {string[]} bustedIds トビ該当プレイヤーID一覧
   * @param {string[]} nonBustedIds 非トビプレイヤーID一覧
   * @param {Array<{ score: RawScore, playerIds: readonly string[] }>} tieGroups 同点グループ一覧
   * @returns {string} 補助入力HTML
   */
  renderInlineAuxControls(session, rule, bustedIds, nonBustedIds, tieGroups) {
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

    // 同点優先選択はルールが席順優先かつ同点発生時のみ、同点メンバー同士の上下選択のみ表示する
    if (rule.showsSeatOrderInput(tieGroups.length > 0) && draft.participantIds.length === 4) {
      const groupHtmlList = tieGroups.map((group, groupIndex) => {
        const scoreLabel = `${group.score.format()}点`;
        if (group.playerIds.length === 2) {
          const displayPair = draft.participantIds.filter((pid) => group.playerIds.includes(pid));
          const winnerId = group.playerIds[0];
          const buttons = displayPair
            .map((pid) => {
              const name = this.#store.players().getById(pid).name();
              const isWinner = pid === winnerId;
              return `<button type="button" class="btn tie-choice-btn" data-action="set-tie-winner" data-tie-group="${groupIndex}" data-player-id="${this.escapeHtml(pid)}" aria-pressed="${isWinner ? 'true' : 'false'}" title="${this.escapeHtml(name)}が上"><span class="ellipsis-text">${this.escapeHtml(name)}</span><span class="tie-choice-suffix">が上</span></button>`;
            })
            .join('');
          return `
            <div class="inline-aux-block tie-priority-block" data-tie-section data-tie-group="${groupIndex}">
              <span class="inline-aux-label">同点優先（${this.escapeHtml(scoreLabel)}）:</span>
              <div class="tie-choice-row">${buttons}</div>
            </div>
          `;
        }

        const rows = group.playerIds
          .map((pid, idx) => {
            const name = this.#store.players().getById(pid).name();
            const isFirst = idx === 0;
            const isLast = idx === group.playerIds.length - 1;
            return `
              <div class="tie-rank-row">
                <span class="tie-rank-num num">${idx + 1}.</span>
                <span class="tie-player-name ellipsis-text" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</span>
                <div class="tie-move-btns">
                  <button type="button" class="btn tie-move-btn" data-action="move-tie-player" data-tie-group="${groupIndex}" data-player-id="${this.escapeHtml(pid)}" data-direction="up" aria-label="${this.escapeHtml(name)}を1つ上へ" ${isFirst ? 'disabled' : ''}>↑</button>
                  <button type="button" class="btn tie-move-btn" data-action="move-tie-player" data-tie-group="${groupIndex}" data-player-id="${this.escapeHtml(pid)}" data-direction="down" aria-label="${this.escapeHtml(name)}を1つ下へ" ${isLast ? 'disabled' : ''}>↓</button>
                </div>
              </div>
            `;
          })
          .join('');
        return `
          <div class="inline-aux-block tie-priority-block" data-tie-section data-tie-group="${groupIndex}">
            <span class="inline-aux-label">同点優先（${this.escapeHtml(scoreLabel)}・上位順）:</span>
            <div class="tie-rank-list">${rows}</div>
          </div>
        `;
      });
      blocks.push(...groupHtmlList);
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
   * 対局精算画面（`00200`）における1精算区分分の独立送金リストカードHTMLを組み立てる。
   * カード内部の多重枠入れ子を省き、区分別の不一致解消案内・0件表示・完了チェック付き送金明細を描画し、先頭カードのみに単一主操作ボタン `精算テキストをコピー` を配置する。
   * @param {import('../domain/CategorySettlement.js').CategorySettlement} categoryResult 区分別送金精算結果
   * @param {{ showCopyButton?: boolean, copySuppressed?: boolean }} [options] コピーボタン配置・抑止オプション
   * @returns {string} 1区分分の独立精算カードHTML
   */
  renderCategorySettlementCardHtml(categoryResult, options = {}) {
    const { showCopyButton = false, copySuppressed = false } = options;
    const code = categoryResult.category();
    let bodyHtml = '';

    if (categoryResult.isSuppressed()) {
      bodyHtml = `
        <div class="banner banner-warning" role="status" data-transfer-suppressed="${this.escapeHtml(code)}">
          <span>${this.escapeHtml(categoryResult.warningMessage())} 不一致を解消すると送金リストが算出されます。</span>
        </div>
      `;
    } else if (categoryResult.transferCount() === 0) {
      bodyHtml = `<p class="transfer-empty muted" data-transfer-empty="${this.escapeHtml(code)}">送金はありません（全員の差額が0円です）。</p>`;
    } else {
      const rowsHtml = [...categoryResult]
        .map((item) => {
          const fromName = this.#store.players().getById(item.fromPlayerId()).name();
          const toName = this.#store.players().getById(item.toPlayerId()).name();
          return `
            <div class="flat-row-wrap">
              <button
                type="button"
                class="transfer-row ${item.isSettled() ? 'is-settled' : ''}"
                data-action="toggle-transfer-settled"
                data-category="${this.escapeHtml(item.category())}"
                data-from-id="${this.escapeHtml(item.fromPlayerId())}"
                data-to-id="${this.escapeHtml(item.toPlayerId())}"
                aria-pressed="${item.isSettled() ? 'true' : 'false'}"
              >
                <span class="transfer-label">${item.isSettled() ? '\u2611' : '\u2610'} ${this.escapeHtml(fromName)} → ${this.escapeHtml(toName)}</span>
                <span class="transfer-amount num">${this.escapeHtml(item.yenAmount().format({ withUnit: true }))}</span>
              </button>
            </div>
          `;
        })
        .join('');
      bodyHtml = `<div class="flat-list" data-transfer-list="${this.escapeHtml(code)}">${rowsHtml}</div>`;
    }

    const copyButtonHtml = showCopyButton
      ? `
        <button type="button" class="btn btn-primary" data-action="copy-settlement-text" ${copySuppressed ? 'disabled' : ''}>
          精算テキストをコピー
        </button>
      `
      : '';

    return `
      <section class="card" data-settlement-card="${this.escapeHtml(code)}">
        <div class="card-header">
          <h2 class="card-title">${this.escapeHtml(categoryResult.title())}</h2>
          ${copyButtonHtml}
        </div>
        ${bodyHtml}
      </section>
    `;
  }

  /**
   * 対局精算画面（`00200`）のHTMLを組み立てる。
   * 単価設定、立替場代5方式、3区分（合計・点数・場代）独立送金リストカード・完了チェック・単一コピーボタン、および `場代精算` を含む収支内訳一覧で構成する。
   * @returns {string} 画面 `00200` HTML
   */
  renderSettlementScreen() {
    const session = this.#store.currentSession();
    if (!session) {
      return `
        <section class="empty-state">
          <h2 class="card-title">精算対象の対局が選択されていません</h2>
          <p>対局一覧から対象の対局を選択してください。</p>
          <button type="button" class="btn btn-primary" data-action="switch-screen" data-screen="00500">← 対局一覧へ戻る</button>
        </section>
      `;
    }

    const rule = this.#store.rules().getById(session.ruleId());
    const settlement = session.settle(rule);
    const feeCategory = settlement.categorySettlement('fee');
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
                ? `<div class="banner banner-warning" role="status">${this.escapeHtml(feeCategory.warningMessage())}</div>`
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

    const settlementCardsHtml = [...settlement]
      .map((categoryResult) =>
        this.renderCategorySettlementCardHtml(categoryResult, {
          showCopyButton: categoryResult.category() === 'total',
          copySuppressed: settlement.isShareTextSuppressed(),
        })
      )
      .join('');

    const desktopBreakdownRows = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        const st = settlement.memberStat(pid);
        const avgRankTone = st.averageRank ? `tone-${st.averageRank.displayTone('unsigned')}` : 'tone-zero';
        const gameBal = st.gameBalanceAmount;
        const feeShare = st.feeShareAmount;
        const feePaid = st.feePaidAmount;
        const feeSettlement = st.feeSettlementAmount;
        return `
          <tr>
            <th scope="row" class="sticky-col" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</th>
            <td class="num">${st.gamesPlayed}戦</td>
            <td class="num ${avgRankTone}" data-settlement-avg-rank="${this.escapeHtml(pid)}">${this.escapeHtml(st.averageRankText)}</td>
            <td class="num tone-${st.totalPoints.displayTone('signed')}">${this.escapeHtml(st.totalPoints.format({ signed: true }))}</td>
            <td class="num tone-${gameBal.displayTone('signed')}">${this.escapeHtml(gameBal.format({ signed: true, withUnit: true }))}</td>
            <td class="num">${this.escapeHtml(feeShare.format({ withUnit: true }))}</td>
            <td class="num">${this.escapeHtml(feePaid.format({ withUnit: true }))}</td>
            <td class="num tone-${feeSettlement.displayTone('signed')}" data-settlement-fee-settlement="${this.escapeHtml(pid)}">${this.escapeHtml(feeSettlement.format({ signed: true, withUnit: true }))}</td>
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
        const avgRankTone = st.averageRank ? `tone-${st.averageRank.displayTone('unsigned')}` : 'tone-zero';
        const gameBal = st.gameBalanceAmount;
        const feeShare = st.feeShareAmount;
        const feePaid = st.feePaidAmount;
        const feeSettlement = st.feeSettlementAmount;
        return `
          <article class="flat-breakdown-row">
            <div class="flat-breakdown-head">
              <span class="flat-breakdown-name ellipsis-text" title="${this.escapeHtml(name)}">${this.escapeHtml(name)} <span class="muted">(${st.gamesPlayed}戦)</span></span>
              <span class="flat-breakdown-metric num tone-${st.settlementNetAmount.displayTone('signed')}">精算 ${this.escapeHtml(st.settlementNetAmount.format({ signed: true, withUnit: true }))}</span>
            </div>
            <div class="flat-breakdown-grid">
              <div class="kv-pair"><span class="muted">平均着順</span><span class="num ${avgRankTone}" data-mobile-avg-rank="${this.escapeHtml(pid)}">${this.escapeHtml(st.averageRankText)}</span></div>
              <div class="kv-pair"><span class="muted">合計pt</span><span class="num tone-${st.totalPoints.displayTone('signed')}">${this.escapeHtml(st.totalPoints.format({ signed: true }))}</span></div>
              <div class="kv-pair"><span class="muted">点棒+チップ</span><span class="num tone-${gameBal.displayTone('signed')}">${this.escapeHtml(gameBal.format({ signed: true, withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">場代負担</span><span class="num">${this.escapeHtml(feeShare.format({ withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">場代立替</span><span class="num">${this.escapeHtml(feePaid.format({ withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">場代精算</span><span class="num tone-${feeSettlement.displayTone('signed')}" data-mobile-fee-settlement="${this.escapeHtml(pid)}">${this.escapeHtml(feeSettlement.format({ signed: true, withUnit: true }))}</span></div>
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

      ${settlementCardsHtml}

      <section class="card">
        <h2 class="card-title">メンバー別収支・精算内訳</h2>
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col" class="sticky-col">プレイヤー</th>
                <th scope="col">参加半荘</th>
                <th scope="col">平均着順</th>
                <th scope="col">合計pt</th>
                <th scope="col">点棒+チップ</th>
                <th scope="col">場代負担</th>
                <th scope="col">場代立替</th>
                <th scope="col">場代精算</th>
                <th scope="col">実質収支</th>
                <th scope="col">精算受取/支払</th>
              </tr>
            </thead>
            <tbody>${desktopBreakdownRows}</tbody>
          </table>
        </div>
        <div class="mobile-breakdown-list flat-list">${mobileBreakdownCards}</div>
      </section>
    `;
  }

  /**
   * 設定・台帳管理画面（`00400`）のプレイヤー台帳一覧HTMLを現在の検索語と表示上限で絞り込んで生成する。
   * 1人1行のフラット構成とし、初期上限20件を超過する分は `さらに表示` ボタンで20件ずつ追加表示する。
   * @returns {string} プレイヤー台帳一覧HTML
   */
  renderLedgerPlayerItems() {
    const filteredPlayers = this.#store.players().filterByName(this.#playerLedgerQuery);
    if (filteredPlayers.count() === 0) {
      return `
        <div class="empty-state">
          <p>「${this.escapeHtml(this.#playerLedgerQuery.trim())}」に一致するプレイヤーがいません。</p>
        </div>
      `;
    }
    const visiblePlayers = filteredPlayers.takeFirst(this.#playerLedgerLimit);
    const remainingCount = Math.max(0, filteredPlayers.count() - visiblePlayers.count());
    const rowsHtml = [...visiblePlayers]
      .map((player) => {
        const referenced = this.#store.sessions().isPlayerReferenced(player.id());
        const isSelf = this.#store.players().isSelf(player.id());
        return `
          <div class="flat-row" data-ledger-player-row="${this.escapeHtml(player.id())}">
            <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(player.name())}">${this.escapeHtml(player.name())}</span>
            <div class="flat-row-actions">
              <button
                type="button"
                class="btn flat-row-btn ledger-self-btn"
                data-action="toggle-self-player"
                data-player-id="${this.escapeHtml(player.id())}"
                aria-pressed="${isSelf ? 'true' : 'false'}"
                aria-label="${this.escapeHtml(player.name())}を${isSelf ? '自分から解除' : '自分に設定'}"
              >自分</button>
              <button type="button" class="btn flat-row-btn" data-action="open-rename-player" data-player-id="${this.escapeHtml(player.id())}">改名</button>
              ${
                referenced
                  ? ''
                  : `<button type="button" class="btn btn-danger flat-row-btn" data-action="confirm-delete-player" data-player-id="${this.escapeHtml(player.id())}">削除</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');
    const loadMoreHtml =
      remainingCount > 0
        ? `<div class="flat-list-footer"><button type="button" class="btn load-more-btn" data-action="load-more-ledger-players">さらに表示（残り ${remainingCount}人）</button></div>`
        : '';
    return `<div class="flat-list">${rowsHtml}</div>${loadMoreHtml}`;
  }

  /**
   * プレイヤー台帳の件数表示ラベルを返す。
   * 検索語が空欄のときは総登録人数、絞り込み時は「一致件数 / 総人数」を返す。
   * @returns {string} 件数表示文字列
   */
  formatLedgerPlayerCountText() {
    const totalCount = this.#store.players().count();
    const trimmed = this.#playerLedgerQuery.trim();
    if (trimmed.length === 0) {
      return `全${totalCount}人`;
    }
    const matchedCount = this.#store.players().filterByName(trimmed).count();
    return `${matchedCount} / ${totalCount}人`;
  }

  /**
   * プレイヤー台帳の検索絞り込み結果・件数・クリアボタンのみをDOM差分更新する。
   * 画面全体の再描画を避け、検索入力欄のフォーカスおよびIME変換状態を維持する。
   */
  syncLedgerPlayerListDom() {
    const listEl = this.#root.querySelector('[data-ledger-player-list]');
    if (listEl) {
      listEl.innerHTML = this.renderLedgerPlayerItems();
    }
    const countEl = this.#root.querySelector('[data-ledger-player-count]');
    if (countEl) {
      countEl.textContent = this.formatLedgerPlayerCountText();
    }
    const clearBtn = this.#root.querySelector('[data-action="clear-ledger-player-search"]');
    if (clearBtn) {
      clearBtn.disabled = this.#playerLedgerQuery.trim().length === 0;
    }
  }

  /**
   * 設定・台帳管理画面（`00400`）のHTMLを組み立てる。
   * 1人1行の段階表示付きプレイヤー台帳、ルール名のみの計算ルール台帳、およびJSONバックアップ・初期化セクションを構成する。
   * @returns {string} 画面 `00400` HTML
   */
  renderLedgerScreen() {
    const rulesHtml = [...this.#store.rules()]
      .map((r) => {
        return `
          <div class="flat-row">
            <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(r.name())}">${this.escapeHtml(r.name())}</span>
            <div class="flat-row-actions">
              ${
                r.isPreset()
                  ? `<button type="button" class="btn flat-row-btn" data-action="open-view-rule" data-rule-id="${this.escapeHtml(r.id())}">詳細</button>
                     <button type="button" class="btn flat-row-btn" data-action="open-duplicate-rule" data-rule-id="${this.escapeHtml(r.id())}">複製</button>`
                  : `<button type="button" class="btn flat-row-btn" data-action="open-edit-rule" data-rule-id="${this.escapeHtml(r.id())}">編集</button>
                     <button type="button" class="btn flat-row-btn" data-action="open-duplicate-rule" data-rule-id="${this.escapeHtml(r.id())}">複製</button>
                     <button type="button" class="btn btn-danger flat-row-btn" data-action="confirm-delete-rule" data-rule-id="${this.escapeHtml(r.id())}">削除</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">プレイヤー台帳</h2>
          <span class="muted num" data-ledger-player-count>${this.escapeHtml(this.formatLedgerPlayerCountText())}</span>
        </div>
        <form data-form="add-player" class="form-grid">
          <div class="field">
            <label for="new-player-name" class="field-label">新規メンバー名</label>
            <div class="preset-row">
              <input id="new-player-name" name="name" type="text" maxlength="16" placeholder="例: 山田" required />
              <button type="submit" class="btn" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>追加</button>
            </div>
          </div>
        </form>
        <div class="field">
          <label for="ledger-player-search" class="field-label">プレイヤー検索</label>
          <div class="ledger-search-row">
            <input
              id="ledger-player-search"
              type="search"
              data-action="search-ledger-players"
              value="${this.escapeHtml(this.#playerLedgerQuery)}"
              placeholder="名前で検索"
              autocomplete="off"
            />
            <button type="button" class="btn" data-action="clear-ledger-player-search" ${this.#playerLedgerQuery.trim().length === 0 ? 'disabled' : ''}>クリア</button>
          </div>
        </div>
        <div data-ledger-player-list>${this.renderLedgerPlayerItems()}</div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">計算ルール台帳</h2>
          <button type="button" class="btn" data-action="open-new-rule">カスタムルール作成</button>
        </div>
        <div class="flat-list">${rulesHtml}</div>
      </section>

      <section class="card">
        <h2 class="card-title">ローカル保存・JSONバックアップ</h2>
        <div class="preset-row">
          <button type="button" class="btn" data-action="export-json" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>JSONエクスポート</button>
          <label class="btn" for="ledger-json-import" ${this.#isSubmitting ? 'aria-disabled="true" aria-busy="true"' : ''}>JSONインポート復元</label>
          <input id="ledger-json-import" type="file" accept=".json,application/json" class="sr-only" data-action="import-json-file" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''} />
        </div>
        <div class="preset-row">
          <button type="button" class="btn" data-action="open-confirm-sample">サンプルデータ復元</button>
          <button type="button" class="btn btn-danger" data-action="open-confirm-init">全データ初期化</button>
        </div>
      </section>
      <div class="score-guide-actions" data-score-guide-actions>
        <button type="button" class="btn" data-action="open-fu-guide">符計算</button>
        <button type="button" class="btn" data-action="open-yaku-guide">役一覧</button>
      </div>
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
        <textarea rows="10" readonly data-copy-textarea aria-label="${this.escapeHtml(modal.title)}">${this.escapeHtml(modal.text)}</textarea>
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
            <label for="rename-player-input" class="field-label">新しいプレイヤー名</label>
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
    } else if (modal.type === 'fuGuide') {
      innerHtml = this.renderFuGuideModalContent(modal);
    } else if (modal.type === 'yakuGuide') {
      innerHtml = this.renderYakuGuideModalContent(modal);
    }

    const isInputModal = modal.type === 'halfGame' || modal.type === 'chip';
    const panelClass = [
      'modal-panel',
      isInputModal ? 'modal-panel-input' : '',
      modal.type === 'halfGame' ? 'modal-panel-halfgame' : '',
      modal.type === 'chip' ? 'modal-panel-chip' : '',
      modal.type === 'fuGuide' || modal.type === 'yakuGuide' ? 'modal-panel-guide' : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (isInputModal) {
      this.#modalRoot.innerHTML = `
        <div class="modal-backdrop modal-backdrop-keypad" data-action="modal-backdrop">
          <div class="modal-keypad-dialog" role="dialog" aria-modal="true" aria-labelledby="janbo-modal-title" data-action="modal-backdrop">
            <div class="${panelClass}" data-modal-card>
              ${innerHtml}
            </div>
            ${this.renderNumericKeypadHtml()}
          </div>
        </div>
      `;
    } else {
      this.#modalRoot.innerHTML = `
        <div class="modal-backdrop" data-action="modal-backdrop">
          <div class="${panelClass}" role="dialog" aria-modal="true" aria-labelledby="janbo-modal-title">
            ${innerHtml}
          </div>
        </div>
      `;
    }

    if (modal.type === 'rule') {
      this.updateRuleModalPreview();
    } else if (modal.type === 'halfGame') {
      this.syncInlineDraftDom({ forceAuxRender: true });
      if (this.#keypadActivePlayerId) {
        this.activateKeypadField(this.#keypadActivePlayerId, { triggerAutoFill: false, focusDom: true });
      }
    } else if (modal.type === 'chip') {
      this.syncChipModalDom();
      if (this.#keypadActivePlayerId) {
        this.activateKeypadField(this.#keypadActivePlayerId, { triggerAutoFill: false, focusDom: true });
      }
    }
  }

  /**
   * 符計算・点数早見表モーダルの内部HTMLを組み立てる。
   * 子の点数・親の点数・符の数え方の3タブ構成とし、満貫以上の点数表と符の切り上げ基本ルールを併記する。
   * @param {{ tab: 'child'|'dealer'|'fu' }} modal 符計算モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderFuGuideModalContent(modal) {
    const activeTab = modal.tab ?? 'child';
    const tabs = [
      { id: 'child', label: '子の点数' },
      { id: 'dealer', label: '親の点数' },
      { id: 'fu', label: '符の数え方' },
    ];

    const renderScoreCell = (cell) => {
      if (!cell) {
        return '<td class="guide-score-cell muted">—</td>';
      }
      return `
        <td class="guide-score-cell num">
          <div class="guide-score-ron">${this.escapeHtml(cell.ron)}</div>
          <div class="guide-score-tsumo muted">${this.escapeHtml(cell.tsumo)}</div>
        </td>
      `;
    };

    let tabBodyHtml = '';
    if (activeTab === 'child' || activeTab === 'dealer') {
      const isDealer = activeTab === 'dealer';
      const rows = isDealer ? DEALER_SCORE_TABLE : CHILD_SCORE_TABLE;
      const rowsHtml = rows
        .map(
          (row) => `
            <tr>
              <th scope="row" class="guide-fu-col num">${this.escapeHtml(row.fu)}</th>
              ${renderScoreCell(row.h1)}
              ${renderScoreCell(row.h2)}
              ${renderScoreCell(row.h3)}
              ${renderScoreCell(row.h4)}
            </tr>
          `
        )
        .join('');

      const manganRowsHtml = MANGAN_SCORE_TABLE.map(
        (m) => `
          <tr>
            <th scope="row" class="guide-mangan-name">${this.escapeHtml(m.label)} <span class="muted num">${this.escapeHtml(m.han)}</span></th>
            <td class="num">${this.escapeHtml(isDealer ? m.dealerRon : m.childRon)}</td>
            <td class="num muted">${this.escapeHtml(isDealer ? m.dealerTsumo : m.childTsumo)}</td>
          </tr>
        `
      ).join('');

      tabBodyHtml = `
        <p class="guide-note muted">上段: ロン / 下段: ツモ（${isDealer ? '全＝オール' : '子払い/親払い'}）</p>
        <div class="guide-table-wrap">
          <table class="guide-score-table" data-fu-score-table="${activeTab}">
            <thead>
              <tr>
                <th scope="col" class="guide-fu-col">符</th>
                <th scope="col">1飜</th>
                <th scope="col">2飜</th>
                <th scope="col">3飜</th>
                <th scope="col">4飜</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        <h3 class="section-subtitle">満貫以上（${isDealer ? '親' : '子'}）</h3>
        <div class="guide-table-wrap">
          <table class="guide-mangan-table">
            <thead>
              <tr>
                <th scope="col">区分</th>
                <th scope="col">ロン</th>
                <th scope="col">ツモ</th>
              </tr>
            </thead>
            <tbody>${manganRowsHtml}</tbody>
          </table>
        </div>
      `;
    } else {
      const fuRowsHtml = FU_RULE_ROWS.map(
        (item) => `
          <div class="flat-row guide-fu-row">
            <div class="guide-fu-main">
              <span class="guide-fu-cat">${this.escapeHtml(item.category)}</span>
              <span class="guide-fu-cond muted">${this.escapeHtml(item.condition)}</span>
            </div>
            <strong class="guide-fu-val num">${this.escapeHtml(item.fu)}</strong>
          </div>
        `
      ).join('');

      tabBodyHtml = `
        <p class="guide-note muted">合計符は1の位を切り上げ（例: 32符→40符）。平和ツモは20符、七対子は25符固定。</p>
        <div class="flat-list" data-fu-rule-list>${fuRowsHtml}</div>
      `;
    }

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">符計算・点数表</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
      </div>
      <div class="guide-tabs" role="tablist" aria-label="符計算表示切替">
        ${tabs
          .map(
            (tab) =>
              `<button type="button" class="tab-btn" role="tab" data-action="switch-fu-tab" data-fu-tab="${tab.id}" aria-selected="${activeTab === tab.id ? 'true' : 'false'}" ${activeTab === tab.id ? 'aria-current="page"' : ''}>${this.escapeHtml(tab.label)}</button>`
          )
          .join('')}
      </div>
      <div class="guide-body">${tabBodyHtml}</div>
      <div class="modal-footer">
        <button type="button" class="btn" data-action="close-modal">閉じる</button>
      </div>
    `;
  }

  /**
   * 役一覧モーダルの内部HTMLを組み立てる。
   * 飜数フィルタボタンとフラットな水平区切り線一覧で、門前・鳴き区分および成立条件を表示する。
   * @param {{ group: 'all'|'1'|'2'|'36'|'yakuman' }} modal 役一覧モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderYakuGuideModalContent(modal) {
    const activeGroup = modal.group ?? 'all';
    const filters = [
      { id: 'all', label: 'すべて' },
      { id: '1', label: '1飜' },
      { id: '2', label: '2飜' },
      { id: '36', label: '3・6飜' },
      { id: 'yakuman', label: '役満' },
    ];
    const items =
      activeGroup === 'all'
        ? YAKU_LIST_ITEMS
        : YAKU_LIST_ITEMS.filter((item) => item.group === activeGroup);

    const rowsHtml = items
      .map(
        (item) => `
          <div class="flat-row-wrap guide-yaku-row" data-yaku-item>
            <div class="guide-yaku-head">
              <strong class="guide-yaku-name">${this.escapeHtml(item.name)}</strong>
              <span class="guide-yaku-han muted num">${this.escapeHtml(item.hanLabel)}</span>
            </div>
            <div class="guide-yaku-desc muted">${this.escapeHtml(item.desc)}</div>
          </div>
        `
      )
      .join('');

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">役一覧</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
      </div>
      <div class="preset-row" role="group" aria-label="飜数絞り込み">
        ${filters
          .map(
            (f) =>
              `<button type="button" class="toggle-pill" data-action="filter-yaku-han" data-yaku-group="${f.id}" aria-pressed="${activeGroup === f.id ? 'true' : 'false'}">${this.escapeHtml(f.label)}</button>`
          )
          .join('')}
      </div>
      <div class="flat-list guide-yaku-list" data-yaku-list>${rowsHtml}</div>
      <div class="modal-footer">
        <button type="button" class="btn" data-action="close-modal">閉じる</button>
      </div>
    `;
  }

  /**
   * ページの最上部へスクロールする。
   * 視差・モーション軽減設定（`prefers-reduced-motion`）を尊重し、軽減指定時および非対応環境では即時スクロールを行う。
   */
  scrollToTop() {
    if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
    const hasMatchMedia = typeof window.matchMedia === 'function';
    const prefersReduced =
      hasMatchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (hasMatchMedia && !prefersReduced) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo(0, 0);
    }
  }

  /**
   * 対局設定モーダル内の選択済みメンバー固定表示エリアHTMLを生成する。
   * 選択中の0〜6人を上部に表示し、タップで選択解除できるようにする。
   * @param {object} modal セッションモーダル状態
   * @returns {string} 選択済みメンバーHTML
   */
  renderSessionSelectedMembersHtml(modal) {
    if (!modal.playerIds || modal.playerIds.length === 0) {
      return '<p class="muted member-picker-empty">未選択です</p>';
    }
    return `
      <div class="preset-row">
        ${modal.playerIds
          .map((pid) => {
            const p = this.#store.players().getById(pid);
            return `
              <button type="button" class="toggle-pill" data-action="toggle-modal-player" data-player-id="${this.escapeHtml(p.id())}" aria-pressed="true" title="${this.escapeHtml(p.name())}を選択解除">
                <span class="ellipsis-text">${this.escapeHtml(p.name())}</span>
                <span aria-hidden="true">×</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }

  /**
   * 対局設定モーダル内のメンバー候補エリアHTMLを検索語・直近参加履歴に基づき生成する。
   * 空欄時は直近参加優先で上限8人＋他N件案内、検索時は部分一致上限12件＋残り件数案内を表示する。
   * @param {object} modal セッションモーダル状態
   * @returns {string} 候補エリアHTML
   */
  renderSessionCandidateAreaHtml(modal) {
    const result = this.#store.searchPlayerCandidates({ query: modal.memberQuery ?? '' });
    const hasRecentHistory = this.#store.sessions().recentParticipantIds().length > 0;
    const selectedSet = new Set(modal.playerIds ?? []);

    let hintText = '';
    if (result.isQueryEmpty) {
      const baseLabel = hasRecentHistory ? '直近の対局メンバー' : '登録メンバー';
      hintText =
        result.remainingCount > 0 ? `${baseLabel}（他 ${result.remainingCount}人）` : baseLabel;
    } else if (result.totalMatched === 0) {
      hintText = `「${result.query}」に一致なし`;
    } else if (result.remainingCount > 0) {
      hintText = `一致 ${result.totalMatched}人（上位${result.limit}件を表示）`;
    } else {
      hintText = `一致 ${result.totalMatched}人`;
    }

    const candidatesHtml =
      result.players.count() === 0
        ? '<p class="muted member-picker-empty">一致するメンバーがいません。</p>'
        : `
          <div class="preset-row">
            ${[...result.players]
              .map((p) => {
                const selected = selectedSet.has(p.id());
                return `
                  <button type="button" class="toggle-pill" data-action="toggle-modal-player" data-player-id="${this.escapeHtml(p.id())}" aria-pressed="${selected ? 'true' : 'false'}" title="${this.escapeHtml(p.name())}">
                    <span class="ellipsis-text">${this.escapeHtml(p.name())}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        `;

    return `
      <div class="member-picker-hint muted num">${this.escapeHtml(hintText)}</div>
      ${candidatesHtml}
    `;
  }

  /**
   * 対局設定モーダル内の選択済みメンバー・件数・検索候補のみをDOM差分更新する。
   * モーダル全体の再描画を避け、検索入力欄のフォーカスおよび他フォーム項目の入力状態を維持する。
   */
  syncSessionMemberPickerDom() {
    const modal = this.#activeModal;
    if (!modal || modal.type !== 'session') return;

    const countEl = this.#modalRoot.querySelector('[data-session-selected-count]');
    if (countEl) {
      countEl.textContent = `参加メンバー（${modal.playerIds.length}人）`;
    }
    const selectedEl = this.#modalRoot.querySelector('[data-session-selected-list]');
    if (selectedEl) {
      selectedEl.innerHTML = this.renderSessionSelectedMembersHtml(modal);
    }
    const candidateEl = this.#modalRoot.querySelector('[data-session-candidate-area]');
    if (candidateEl) {
      candidateEl.innerHTML = this.renderSessionCandidateAreaHtml(modal);
    }
    const clearBtn = this.#modalRoot.querySelector('[data-action="clear-session-member-search"]');
    if (clearBtn) {
      clearBtn.disabled = String(modal.memberQuery ?? '').trim().length === 0;
    }
  }

  /**
   * 対局セッション新規作成・設定編集モーダルの内部HTMLを組み立てる。
   * 日付・計算ルール・参加メンバー選択（検索・直近候補・即時追加）・メモおよび編集時の対局削除を提供し、単価設定は精算画面（`00200`）へ集約する。
   * @param {object} modal セッションモーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderSessionModalContent(modal) {
    const isEdit = modal.mode === 'edit';
    const memberQuery = modal.memberQuery ?? '';

    const ruleOptions = [...this.#store.rules()]
      .map(
        (r) =>
          `<option value="${this.escapeHtml(r.id())}" ${r.id() === modal.ruleId ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
      )
      .join('');

    return `
      <form data-modal-form="session" class="form-grid">
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">${isEdit ? '対局設定' : '新規対局'}</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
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
          <span class="field-label" data-session-selected-count>参加メンバー（${modal.playerIds.length}人）</span>
          <div class="member-picker-selected" data-session-selected-list>
            ${this.renderSessionSelectedMembersHtml(modal)}
          </div>
          <div class="field">
            <label for="session-member-search" class="field-label">メンバー検索</label>
            <div class="member-picker-search-row">
              <input
                id="session-member-search"
                type="search"
                data-session-member-search
                value="${this.escapeHtml(memberQuery)}"
                placeholder="名前で検索"
                autocomplete="off"
              />
              <button type="button" class="btn" data-action="clear-session-member-search" ${memberQuery.trim().length === 0 ? 'disabled' : ''}>クリア</button>
            </div>
          </div>
          <div class="member-picker-candidates" data-session-candidate-area>
            ${this.renderSessionCandidateAreaHtml(modal)}
          </div>
          <div class="field">
            <label for="session-quick-add-member" class="field-label">新規メンバー追加</label>
            <div class="preset-row">
              <input id="session-quick-add-member" type="text" data-inline-new-member maxlength="16" placeholder="例: 山田" />
              <button type="button" class="btn" data-action="quick-add-member">追加</button>
            </div>
          </div>
        </div>
        <div class="field">
          <label for="session-memo-input" class="field-label">メモ</label>
          <textarea id="session-memo-input" name="memo" rows="2">${this.escapeHtml(modal.memo)}</textarea>
        </div>
        <div class="modal-footer">
          ${isEdit ? `<button type="button" class="btn btn-danger" data-action="confirm-delete-session" data-session-id="${this.escapeHtml(modal.sessionId)}" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>対局を削除</button>` : ''}
          <button type="button" class="btn" data-action="close-modal">キャンセル</button>
          <button type="submit" class="btn btn-primary" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>${isEdit ? '保存' : '作成'}</button>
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
      view: '計算ルール詳細',
      create: 'カスタム計算ルール作成',
      duplicate: '計算ルール複製',
      edit: '計算ルール編集',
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
            <label for="rule-start-input" class="field-label">持ち点</label>
            <input id="rule-start-input" name="startPoints" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${d.startPoints}" ${disabledAttr} required />
          </div>
          <div class="field">
            <label for="rule-return-input" class="field-label">返し点</label>
            <input id="rule-return-input" name="returnPoints" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${d.returnPoints}" ${disabledAttr} required />
          </div>
        </div>
        <div class="field">
          <span class="field-label">ウマ（1位〜4位）</span>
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
              <option value="none" ${d.roundingMethod === 'none' ? 'selected' : ''}>丸めなし</option>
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
   * JSONバックアップ出力に用いる。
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
   * タブ切替・ポップアップ起動・精算操作・台帳保守・バックアップ操作を委譲する。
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
        this.setActiveScreen(target.dataset.screen);
        this.render();
      } else if (action === 'open-session') {
        this.#store.selectSession(target.dataset.sessionId);
        this.resetInlineDraftForCurrentSession();
        this.setActiveScreen('00100');
        this.render();
      } else if (action === 'open-new-session') {
        const draft = this.#store.createDefaultSessionDraft();
        this.openModal({
          type: 'session',
          mode: 'create',
          sessionId: null,
          memberQuery: '',
          ...draft,
        });
      } else if (action === 'open-edit-session') {
        const session = this.#store.currentSession();
        if (!session) return;
        this.openModal({
          type: 'session',
          mode: 'edit',
          sessionId: session.id(),
          memberQuery: '',
          date: session.date(),
          memo: session.memo(),
          ruleId: session.ruleId(),
          playerIds: [...session.participantIdsIterable()],
        });
      } else if (action === 'open-new-game-modal') {
        this.openNewHalfGameModal();
      } else if (action === 'open-chip-modal') {
        this.openChipModal(target.dataset.playerId || null);
      } else if (action === 'open-fu-guide') {
        this.openModal({ type: 'fuGuide', tab: 'child' });
      } else if (action === 'open-yaku-guide') {
        this.openModal({ type: 'yakuGuide', group: 'all' });
      } else if (action === 'scroll-to-top') {
        this.scrollToTop();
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
      } else if (action === 'toggle-transfer-settled') {
        const session = this.#store.currentSession();
        this.#store.toggleTransferSettled(
          session.id(),
          target.dataset.category,
          target.dataset.fromId,
          target.dataset.toId
        );
        this.render();
      } else if (action === 'copy-settlement-text') {
        const session = this.#store.currentSession();
        const text = this.#store.settleSession(session.id()).formatShareText(this.#store.players());
        this.copyTextWithFallback(text, '精算テキスト');
      } else if (action === 'clear-ledger-player-search') {
        this.#playerLedgerQuery = '';
        this.#playerLedgerLimit = 20;
        const searchInput = this.#root.querySelector('#ledger-player-search');
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        this.syncLedgerPlayerListDom();
      } else if (action === 'load-more-ledger-players') {
        this.#playerLedgerLimit += 20;
        this.syncLedgerPlayerListDom();
      } else if (action === 'toggle-self-player') {
        const player = this.#store.players().getById(target.dataset.playerId);
        const nextSelfId = this.#store.toggleSelfPlayer(player.id());
        this.syncLedgerPlayerListDom();
        if (nextSelfId === null) {
          this.showToast(`「${player.name()}」の自分設定を解除しました。`);
        } else {
          this.showToast(`「${player.name()}」を自分に設定しました。`);
        }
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
          message: '現在の保存データを上書きし、プリセット5種・初期メンバー5人（祥吾・ふじ・亀井・恵一・黒瀬／自分: 祥吾）・サンプル対局1件を復元します。よろしいですか？',
          confirmLabel: 'サンプル復元する',
          danger: true,
          onConfirm: () => {
            const wasBootError = this.#bootError !== null;
            this.#store.resetToSample({ confirmed: true });
            this.#bootError = null;
            this.#playerLedgerQuery = '';
            this.#playerLedgerLimit = 20;
            this.resetInlineDraftForCurrentSession();
            if (wasBootError) {
              this.setActiveScreen('00500');
            }
            this.showToast('サンプルデータを復元しました。');
            this.render();
          },
        });
      } else if (action === 'open-confirm-init') {
        this.openModal({
          type: 'confirm',
          title: '全データ初期化',
          message: 'すべての対局・カスタムルール・追加メンバーを削除し、プリセット5種と初期メンバー5人（祥吾・ふじ・亀井・恵一・黒瀬／自分: 祥吾）・対局0件へ初期化します。よろしいですか？',
          confirmLabel: '全データを初期化',
          danger: true,
          onConfirm: () => {
            const wasBootError = this.#bootError !== null;
            this.#store.initializeEmpty({ confirmed: true });
            this.#bootError = null;
            this.#playerLedgerQuery = '';
            this.#playerLedgerLimit = 20;
            this.resetInlineDraftForCurrentSession();
            if (wasBootError) {
              this.setActiveScreen('00500');
            }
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

      if (action === 'change-rate') {
        const raw = String(target.value).trim();
        const num = /^\d+$/.test(raw) ? Number(raw) : NaN;
        this.#store.updateSessionRate(session.id(), num);
        this.render();
      } else if (action === 'change-chip-price') {
        const raw = String(target.value).trim();
        const num = /^\d+$/.test(raw) ? Number(raw) : NaN;
        this.#store.updateSessionChipPrice(session.id(), num);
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
                const wasBootError = this.#bootError !== null;
                this.#store.importJson(jsonText, { confirmed: true });
                this.#bootError = null;
                this.#playerLedgerQuery = '';
                this.#playerLedgerLimit = 20;
                this.resetInlineDraftForCurrentSession();
                if (wasBootError) {
                  this.setActiveScreen('00500');
                }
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
      });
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
   * 5〜6人対局時のインライン参加4人トグル操作を処理する。
   * 入力枠の並び順および既定の同点優先順はいずれも常にスコア帳の列順で揃え、5人目を追加しようとした場合は人数超過エラーを通知して拒否する。
   * @param {string} playerId 切替対象のプレイヤーID
   */
  handleInlineParticipantToggle(playerId) {
    const session = this.#store.currentSession();
    const draft = this.#inlineDraft;
    if (!session || !draft) return;
    const selectedSet = new Set(draft.participantIds);
    if (selectedSet.has(playerId)) {
      selectedSet.delete(playerId);
      const entry = draft.entriesByPlayer.get(playerId);
      entry.hundredsInput = null;
      entry.autoFilled = false;
      entry.manuallyEdited = false;
      entry.bustedBy = null;
      entry.yakitori = false;
    } else {
      if (selectedSet.size >= 4) {
        this.showToast('半荘の参加メンバーは4人までです。先に1人解除してください。', { isError: true });
        return;
      }
      selectedSet.add(playerId);
    }
    draft.participantIds = [...session.participantIdsIterable()].filter((pid) => selectedSet.has(pid));
    draft.seatOrderIds = [...draft.participantIds];
    draft.lastEditedPlayerId = null;
    draft.activelyClearedPlayerId = null;
    if (!draft.participantIds.includes(this.#keypadActivePlayerId)) {
      this.#keypadActivePlayerId = draft.participantIds[0] ?? null;
      this.#keypadOverwriteNext = true;
    }
    this.renderModal();
  }

  /**
   * 半荘追加・編集ポップアップの半荘データを検証して新規登録または既存更新を実行する。
   * 二重送信を抑止し、検証エラー時はモーダルを維持したままエラーを通知し、確定成功時は同点優先順（`seatOrderIds`）で保存してスコア帳を再描画する。
   */
  submitInlineGame() {
    if (this.#isSubmitting) return;
    const session = this.#store.currentSession();
    const draft = this.#inlineDraft;
    if (!session || !draft) return;
    if (draft.participantIds.length !== 4 || draft.seatOrderIds.length !== 4) {
      const msg = '参加メンバーを4人選択してください。';
      const diffEl = this.#modalRoot.querySelector('[data-inline-diff]');
      if (diffEl) {
        diffEl.textContent = msg;
        diffEl.className = 'inline-diff-status num tone-negative';
      }
      this.showToast(msg, { isError: true });
      return;
    }

    this.#isSubmitting = true;
    this.syncInlineDraftDom();
    try {
      const rule = this.#store.rules().getById(session.ruleId());
      const entries = draft.seatOrderIds.map((pid, seatOrder) => {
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
      const diffEl = this.#modalRoot.querySelector('[data-inline-diff]');
      if (diffEl) {
        diffEl.textContent = msg;
        diffEl.className = 'inline-diff-status num tone-negative';
      }
      const submitBtn = this.#modalRoot.querySelector('[data-keypad-key="submit"]');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.removeAttribute('aria-busy');
      }
      this.showToast(msg, { isError: true });
    } finally {
      this.#isSubmitting = false;
    }
  }

  /**
   * チップ入力ポップアップの変更後チップ枚数一式を検証して一括保存を実行する。
   * 二重送信を抑止し、未入力や不正形式がある場合はモーダルを維持したままエラーを表示して確定を拒否する。
   */
  submitChipModal() {
    if (this.#isSubmitting) return;
    const session = this.#store.currentSession();
    if (!session || this.#activeModal?.type !== 'chip') return;
    this.#isSubmitting = true;
    const submitBtn = this.#modalRoot.querySelector('[data-keypad-key="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
    }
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
    } catch (err) {
      this.#isSubmitting = false;
      const msg = err instanceof Error ? err.message : String(err);
      const sumEl = this.#modalRoot.querySelector('[data-chip-sum-status]');
      if (sumEl) {
        sumEl.textContent = msg;
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.removeAttribute('aria-busy');
      }
      this.showToast(msg, { isError: true });
    } finally {
      this.#isSubmitting = false;
    }
  }

  /**
   * 共通モーダル内のクリックイベントを処理する。
   * 確認実行、背景クリック・閉じるボタン、アプリ内数値キーパッド操作、対局モーダルのメンバー切替・即時追加、およびテキスト全選択コピーを担う。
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
      } else if (action === 'switch-fu-tab' && this.#activeModal.type === 'fuGuide') {
        const nextTab = target.dataset.fuTab;
        if (!['child', 'dealer', 'fu'].includes(nextTab)) {
          throw new Error(`未定義の符計算タブである: ${String(nextTab)}`);
        }
        this.#activeModal.tab = nextTab;
        this.renderModal();
      } else if (action === 'filter-yaku-han' && this.#activeModal.type === 'yakuGuide') {
        const nextGroup = target.dataset.yakuGroup;
        if (!['all', '1', '2', '36', 'yakuman'].includes(nextGroup)) {
          throw new Error(`未定義の役一覧区分である: ${String(nextGroup)}`);
        }
        this.#activeModal.group = nextGroup;
        this.renderModal();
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
      } else if (
        action === 'select-keypad-field' &&
        (this.#activeModal.type === 'halfGame' || this.#activeModal.type === 'chip')
      ) {
        const pid = target.dataset.playerId;
        if (pid && this.#keypadActivePlayerId !== pid) {
          this.activateKeypadField(pid, { triggerAutoFill: true, focusDom: true });
        }
      } else if (
        action === 'keypad-press' &&
        (this.#activeModal.type === 'halfGame' || this.#activeModal.type === 'chip')
      ) {
        this.handleKeypadPress(target.dataset.keypadKey);
      } else if (action === 'toggle-inline-participant' && this.#activeModal.type === 'halfGame') {
        this.handleInlineParticipantToggle(target.dataset.playerId);
      } else if (action === 'set-tie-winner' && this.#activeModal.type === 'halfGame') {
        const session = this.#store.currentSession();
        const groupIndex = Number(target.dataset.tieGroup);
        const winnerPid = target.dataset.playerId;
        const group = this.#inlineDraft?.lastTieGroups?.[groupIndex];
        if (session && group && group.playerIds.includes(winnerPid)) {
          const nextOrder = [winnerPid, ...group.playerIds.filter((id) => id !== winnerPid)];
          this.#inlineDraft.seatOrderIds = session.applyTieGroupOrder(
            this.#inlineDraft.seatOrderIds,
            group.playerIds,
            nextOrder
          );
          this.syncInlineDraftDom({ forceAuxRender: true });
        }
      } else if (action === 'move-tie-player' && this.#activeModal.type === 'halfGame') {
        const session = this.#store.currentSession();
        const groupIndex = Number(target.dataset.tieGroup);
        const pid = target.dataset.playerId;
        const direction = target.dataset.direction;
        const group = this.#inlineDraft?.lastTieGroups?.[groupIndex];
        if (session && group) {
          const idx = group.playerIds.indexOf(pid);
          const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
          if (idx !== -1 && swapIdx >= 0 && swapIdx < group.playerIds.length) {
            const nextOrder = [...group.playerIds];
            const temp = nextOrder[swapIdx];
            nextOrder[swapIdx] = nextOrder[idx];
            nextOrder[idx] = temp;
            this.#inlineDraft.seatOrderIds = session.applyTieGroupOrder(
              this.#inlineDraft.seatOrderIds,
              group.playerIds,
              nextOrder
            );
            this.syncInlineDraftDom({ forceAuxRender: true });
          }
        }
      } else if (action === 'toggle-inline-yakitori' && this.#activeModal.type === 'halfGame') {
        const pid = target.dataset.playerId;
        const entry = this.#inlineDraft.entriesByPlayer.get(pid);
        entry.yakitori = !entry.yakitori;
        this.syncInlineDraftDom({ forceAuxRender: true });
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
      } else if (action === 'clear-session-member-search' && this.#activeModal.type === 'session') {
        this.#activeModal.memberQuery = '';
        const searchInput = this.#modalRoot.querySelector('[data-session-member-search]');
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        this.syncSessionMemberPickerDom();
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
        this.syncSessionMemberPickerDom();
      } else if (action === 'quick-add-member' && this.#activeModal.type === 'session') {
        const input = this.#modalRoot.querySelector('[data-inline-new-member]');
        const name = input ? input.value : '';
        const added = this.#store.addPlayer({
          id: this.generateId('p'),
          name,
        });
        if (this.#activeModal.playerIds.length < 6) {
          this.#activeModal.playerIds.push(added.id());
        }
        if (input) {
          input.value = '';
        }
        this.showToast(`「${added.name()}」を追加しました。`);
        this.syncSessionMemberPickerDom();
      } else if (action === 'confirm-delete-session') {
        const sessionId = target.dataset.sessionId;
        const session = this.#store.sessions().getById(sessionId);
        this.openModal({
          type: 'confirm',
          title: '対局セッションを削除',
          message: `「${session.date()}」の対局とすべての半荘・精算記録を削除します。よろしいですか？`,
          confirmLabel: '対局を削除する',
          danger: true,
          onConfirm: () => {
            this.#store.removeSession(sessionId);
            this.resetInlineDraftForCurrentSession();
            this.setActiveScreen('00500');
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
   * 日付・計算ルール・メモの入力状態を保持する。
   */
  syncSessionModalFieldsFromDom() {
    const form = this.#modalRoot.querySelector('form[data-modal-form="session"]');
    if (!form || !this.#activeModal || this.#activeModal.type !== 'session') return;
    const fd = new FormData(form);
    this.#activeModal.date = String(fd.get('date') ?? '');
    this.#activeModal.ruleId = String(fd.get('ruleId') ?? '');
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
    if (this.#activeModal?.type === 'session' && target?.hasAttribute?.('data-session-member-search')) {
      this.#activeModal.memberQuery = String(target.value ?? '');
      this.syncSessionMemberPickerDom();
      return;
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
        this.#keypadActivePlayerId = pid;
        this.#keypadOverwriteNext = false;
        const val = target.value.trim();
        if (val === '') {
          entry.hundredsInput = null;
          entry.autoFilled = false;
          entry.manuallyEdited = false;
          this.#inlineDraft.lastEditedPlayerId = null;
          this.#inlineDraft.activelyClearedPlayerId = pid;
        } else {
          entry.hundredsInput = val;
          entry.manuallyEdited = true;
          this.#inlineDraft.lastEditedPlayerId = pid;
          this.#inlineDraft.activelyClearedPlayerId = null;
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
        this.#keypadActivePlayerId = pid;
        this.#keypadOverwriteNext = false;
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
        const basePayload = {
          date: modal.date,
          memo: modal.memo,
          ruleId: modal.ruleId,
          playerIds: [...modal.playerIds],
        };
        if (modal.mode === 'create') {
          this.#store.createSession({
            id: this.generateId('sess'),
            ...basePayload,
            rate: modal.rate,
            chipPrice: modal.chipPrice,
          });
          this.resetInlineDraftForCurrentSession();
          this.setActiveScreen('00100');
          this.closeModal();
          this.showToast('新しい対局セッションを作成しました。');
          this.render();
        } else {
          this.#store.updateSessionSettings(modal.sessionId, basePayload);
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
          this.#store.addRule({ id: this.generateId('rule'), ...params });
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
