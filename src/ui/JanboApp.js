import {
  HalfGame,
  JanboStore,
  PointValue,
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

/** @type {Readonly<{ REVEAL_WIDTH: number, ACTION_OVERLAP_PX: number, HYSTERESIS_PX: number, DECELERATION_RATE: number, RUBBERBAND_CONSTANT: number, RIGHT_RUBBERBAND_CONSTANT: number, SPRING_RESPONSE: number, SPRING_DAMPING_CRITICAL: number, SPRING_DAMPING_MOMENTUM: number, MOMENTUM_VELOCITY_THRESHOLD: number, VELOCITY_WINDOW_MS: number, VELOCITY_STALE_MS: number, MAX_VELOCITY_PX_PER_SEC: number, SETTLE_DISTANCE_PX: number, SETTLE_VELOCITY_PX_PER_SEC: number, CLICK_SUPPRESS_TTL_MS: number }>} */
const SWIPE_CARD_CONFIG = Object.freeze({
  REVEAL_WIDTH: 80,
  ACTION_OVERLAP_PX: 16,
  HYSTERESIS_PX: 10,
  DECELERATION_RATE: 0.992,
  RUBBERBAND_CONSTANT: 0.55,
  RIGHT_RUBBERBAND_CONSTANT: 0.2,
  SPRING_RESPONSE: 0.32,
  SPRING_DAMPING_CRITICAL: 1.0,
  SPRING_DAMPING_MOMENTUM: 0.82,
  MOMENTUM_VELOCITY_THRESHOLD: 250,
  VELOCITY_WINDOW_MS: 100,
  VELOCITY_STALE_MS: 80,
  MAX_VELOCITY_PX_PER_SEC: 4000,
  SETTLE_DISTANCE_PX: 0.4,
  SETTLE_VELOCITY_PX_PER_SEC: 8,
  CLICK_SUPPRESS_TTL_MS: 320,
});

/**
 * 雀簿Autoの2階層画面（対局一覧・通算成績ランキング・プレイヤー通算詳細・1日の対局・設定）と共通モーダル・トーストを統括する単独完結UIクラスである。
 * ドメインモデルへ全計算と検証を委譲し、帳簿調シンプルUI・外部依存ゼロのSVGグラフ・固定高さアプリ内数値キーパッドによるポップアップ入力を提供する。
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
  /** @type {{ protocol?: string }|null} */
  #location;
  /** @type {{ serviceWorker?: { register?: Function, addEventListener?: Function } }|null} */
  #navigator;
  /** @type {boolean} */
  #swMessageBound;
  /** @type {Promise<{ status: 'registered'|'skipped-protocol'|'unsupported'|'failed', registration?: unknown, error?: Error }>|null} */
  #pwaReadyPromise;
  /** @type {JanboStore} */
  #store;
  /** @type {'00500'|'00600'|'00700'|'00100'|'00200'|'00400'} */
  #activeScreen;
  /** @type {'00500'|'00600'} */
  #lastFirstTierScreen;
  /** @type {() => Date|string} */
  #referenceDateResolver;
  /**
   * @type {{
   *   period: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate: string,
   *   endDate: string,
   *   ruleId: string,
   *   participantIds: string[],
   *   memberQuery: string,
   *   startDateBadInput: boolean,
   *   endDateBadInput: boolean
   * }}
   */
  #statsFilter;
  /** @type {1|5|10|20|50} */
  #rankingMinGames;
  /** @type {'netProfit'|'totalPoints'|'averageRank'|'topRate'|'rentaiRate'|'lastAvoidanceRate'|'gamesPlayed'} */
  #rankingMetric;
  /** @type {string|null} */
  #detailPlayerId;
  /** @type {'netProfit'|'totalPoints'} */
  #detailTrendMetric;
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
  /** @type {string|null} */
  #openSwipeSessionId;
  /** @type {Map<string, { currentX: number, velocity: number, targetX: number, rafId: number|null, lastFrameTime: number|null }>} */
  #swipeMotions;
  /**
   * @type {{
   *   pointerId: number,
   *   sessionId: string,
   *   startX: number,
   *   startY: number,
   *   startOffsetX: number,
   *   hadOpenCardAtStart: boolean,
   *   wasMidFlightInterrupt: boolean,
   *   intent: 'pending'|'horizontal'|'vertical',
   *   samples: Array<{ x: number, t: number }>,
   *   currentX: number
   * }|null}
   */
  #activeSwipeGesture;
  /** @type {{ sessionId: string, mode: 'opened'|'closed', expiresAt: number }|null} */
  #suppressOpenClick;
  /** @type {number} */
  #idCounter;

  /**
   * 描画先DOM要素群とローカルストレージ接続を受け取りアプリケーションオブジェクトを生成する。
   * 画面状態・スクロール固定状態・段階表示状態・アプリ内数値キーパッド状態・インラインドラフト状態を初期化してイベント委譲を待機する。
   * @param {{
   *   root: HTMLElement,
   *   modalRoot: HTMLElement,
   *   toastRoot: HTMLElement,
   *   storage?: Storage|null,
   *   location?: { protocol?: string }|null,
   *   navigator?: { serviceWorker?: { register?: Function, addEventListener?: Function } }|null,
   *   referenceDate?: Date|string|(() => Date|string)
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
    this.#location =
      options.location !== undefined
        ? options.location
        : typeof window !== 'undefined' && window.location
          ? window.location
          : null;
    this.#navigator =
      options.navigator !== undefined
        ? options.navigator
        : typeof navigator !== 'undefined'
          ? navigator
          : null;
    this.#swMessageBound = false;
    this.#pwaReadyPromise = null;
    this.#store = new JanboStore({ storage: this.#storage });
    this.#activeScreen = '00500';
    this.#lastFirstTierScreen = '00500';
    this.#referenceDateResolver =
      typeof options.referenceDate === 'function'
        ? options.referenceDate
        : options.referenceDate !== undefined
          ? () => options.referenceDate
          : () => new Date();
    this.#statsFilter = this.createInitialStatsFilter();
    this.#rankingMinGames = 1;
    this.#rankingMetric = 'netProfit';
    this.#detailPlayerId = null;
    this.#detailTrendMetric = 'netProfit';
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
    this.#openSwipeSessionId = null;
    this.#swipeMotions = new Map();
    this.#activeSwipeGesture = null;
    this.#suppressOpenClick = null;
    this.#idCounter = 1;
  }

  /**
   * アプリケーションを起動し、イベントリスナ登録・保存データ読込・初回描画・プロトコル判定付きService Worker登録を実行する。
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
    this.#pwaReadyPromise = this.registerPwaServiceWorker();
  }

  /**
   * 起動時のService Worker登録処理の完了Promiseを返す。
   * 非同期の登録結果またはプロトコル判定結果の待機検証に用いる。
   * @returns {Promise<{ status: 'registered'|'skipped-protocol'|'unsupported'|'failed', registration?: unknown, error?: Error }>|null} 登録処理Promise
   */
  pwaRegistrationResult() {
    return this.#pwaReadyPromise;
  }

  /**
   * PWAのService Worker登録失敗またはキャッシュ障害をインラインエラーバナーとトーストの双方で明示通知する。
   * 例外を無言で握り潰さず利用者にオフラインキャッシュ異常を伝達する。
   * @param {string} message 通知するエラーメッセージ
   */
  notifyPwaError(message) {
    this.#inlineBannerError = message;
    this.showToast(message, { isError: true });
    this.render({ skipModal: true });
  }

  /**
   * 配信プロトコルを判定し、`http:` / `https:` 環境のみ相対パス基準でService Workerを登録する。
   * `file:` 等の対象外プロトコルでは登録を行わず単一HTML動作を維持し、`http:` / `https:` かつ対応環境での登録・キャッシュ失敗時はエラーバナーとトーストで明示通知する。
   * @returns {Promise<{ status: 'registered'|'skipped-protocol'|'unsupported'|'failed', registration?: unknown, error?: Error }>} 登録結果
   */
  async registerPwaServiceWorker() {
    const protocol = String(this.#location?.protocol ?? '');
    if (protocol !== 'http:' && protocol !== 'https:') {
      return { status: 'skipped-protocol' };
    }

    const swContainer = this.#navigator?.serviceWorker;
    if (!swContainer || typeof swContainer.register !== 'function') {
      return { status: 'unsupported' };
    }

    if (typeof swContainer.addEventListener === 'function' && !this.#swMessageBound) {
      this.#swMessageBound = true;
      swContainer.addEventListener('message', (event) => {
        const data = event?.data;
        if (data && data.type === 'JANBO_SW_CACHE_ERROR') {
          const detail =
            typeof data.message === 'string' && data.message.trim().length > 0
              ? data.message.trim()
              : 'キャッシュの更新に失敗しました';
          this.notifyPwaError(`オフラインキャッシュエラー: ${detail}`);
        }
      });
    }

    try {
      const registration = await swContainer.register('./sw.js', { scope: './' });
      if (!registration) {
        throw new Error('Service Worker の登録応答が空である');
      }
      const installingWorker = registration.installing;
      if (installingWorker) {
        const handleRedundantInstall = () => {
          if (
            installingWorker.state === 'redundant' &&
            !registration.active &&
            !registration.waiting &&
            !this.#inlineBannerError
          ) {
            this.notifyPwaError('オフラインキャッシュの初期構築に失敗しました。');
          }
        };
        if (installingWorker.state === 'redundant') {
          handleRedundantInstall();
        } else if (typeof installingWorker.addEventListener === 'function') {
          installingWorker.addEventListener('statechange', handleRedundantInstall);
        }
      }
      return { status: 'registered', registration };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.notifyPwaError(`Service Worker の登録に失敗しました: ${reason}`);
      return {
        status: 'failed',
        error: err instanceof Error ? err : new Error(reason),
      };
    }
  }

  /**
   * ルート要素・モーダル要素・キーボードイベントへ操作ハンドラを登録する。
   * イベント委譲により画面遷移・入力文字制御・アプリ内数値キーパッド操作・精算更新・モーダル操作を一元処理する。
   */
  bindEvents() {
    this.#root.addEventListener('pointerdown', (event) => this.handleRootPointerDown(event));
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

    document.addEventListener('pointermove', (event) => this.handleDocumentPointerMove(event));
    document.addEventListener('pointerup', (event) => this.handleDocumentPointerUp(event));
    document.addEventListener('pointercancel', (event) => this.handleDocumentPointerCancel(event));

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.#activeModal !== null) {
        event.preventDefault();
        this.closeModal();
      } else if (
        event.key === 'Escape' &&
        this.#activeScreen === '00500' &&
        this.#openSwipeSessionId !== null
      ) {
        event.preventDefault();
        this.closeAllSwipeSessionCards();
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
    if (target?.dataset?.action === 'search-stats-members') {
      this.#statsFilter.memberQuery = String(target.value ?? '');
      this.syncStatsMemberPickerDom();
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
    if (this.#activeScreen === '00500') {
      this.#activeSwipeGesture = null;
      this.closeAllSwipeSessionCards();
    }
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
   * 通算成績・通算詳細画面で共有する対局セッション絞り込み条件の初期状態オブジェクトを生成して返す。
   * 初期表示時、条件リセット操作時、およびデータ一括初期化・復元時の共通初期値として用いる。
   * @returns {{
   *   period: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate: string,
   *   endDate: string,
   *   ruleId: string,
   *   participantIds: string[],
   *   memberQuery: string,
   *   startDateBadInput: boolean,
   *   endDateBadInput: boolean
   * }} 共通絞り込み条件の初期状態
   */
  createInitialStatsFilter() {
    return {
      period: 'all',
      startDate: '',
      endDate: '',
      ruleId: '',
      participantIds: [],
      memberQuery: '',
      startDateBadInput: false,
      endDateBadInput: false,
    };
  }

  /**
   * 通算成績・通算詳細画面の絞り込み条件と指標・選択プレイヤー状態をすべて初期値へ戻す。
   * サンプルデータ復元、全データ初期化、およびJSONバックアップ上書き復元時に呼び出す。
   */
  resetAllStatsState() {
    this.#statsFilter = this.createInitialStatsFilter();
    this.#rankingMinGames = 1;
    this.#rankingMetric = 'netProfit';
    this.#detailPlayerId = null;
    this.#detailTrendMetric = 'netProfit';
    this.resetSwipeState();
  }

  /**
   * 表示対象の画面IDを切り替え、第1階層戻り先・スワイプ露出状態・段階表示上限を更新する。
   * 第1階層画面（`00500`・`00600`）への遷移時は設定画面（`00400`）からの戻り先として記録し、`00500` 以外へ遷移する際はスワイプ露出状態をリセットし、`00400` へ遷移した際はプレイヤー台帳の表示上限を初期値 `20` 件へ戻す。
   * @param {'00500'|'00600'|'00700'|'00100'|'00200'|'00400'} screenId 遷移先の画面ID
   */
  setActiveScreen(screenId) {
    if (!['00500', '00600', '00700', '00100', '00200', '00400'].includes(screenId)) {
      throw new Error(`未定義の画面IDである: ${String(screenId)}`);
    }
    if (screenId !== '00500') {
      this.resetSwipeState();
    }
    if (screenId === '00500' || screenId === '00600') {
      this.#lastFirstTierScreen = screenId;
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
      } else if (this.#activeScreen === '00600') {
        bodyHtml = this.renderRankingScreen();
      } else if (this.#activeScreen === '00700') {
        bodyHtml = this.renderPlayerDetailScreen();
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

    if (this.#activeScreen === '00500') {
      this.syncAllSwipeCardsDom();
    }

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
   * 第1階層（`00500`・`00600`）は切替ナビゲーションと `設定`（`00500` は `＋ 新規対局` を併設）、設定画面（`00400`）は直前の第1階層画面への戻りボタン、プレイヤー通算詳細画面（`00700`）は `← 通算成績` と対象プレイヤー名見出し、1日の対局画面（`00100`・`00200`）は主見出しを対局日として `← 対局一覧`・`対局設定`・半荘数と現在ルール名・2タブを配置する。
   * @returns {string} 共通ヘッダーHTML
   */
  renderHeader() {
    if (this.#activeScreen === '00500' || this.#activeScreen === '00600') {
      const firstTierItems = [
        { id: '00500', label: '対局一覧' },
        { id: '00600', label: '通算成績' },
      ];
      return `
        <header class="app-header">
          <div class="header-top">
            <h1 class="app-title">雀簿Auto</h1>
            <div class="header-actions">
              ${
                this.#activeScreen === '00500'
                  ? '<button type="button" class="btn btn-primary" data-action="open-new-session">＋ 新規対局</button>'
                  : ''
              }
              <button type="button" class="btn" data-action="switch-screen" data-screen="00400">設定</button>
            </div>
          </div>
          <nav class="nav-tabs" aria-label="第1階層ナビゲーション">
            ${firstTierItems
              .map(
                (item) =>
                  `<button type="button" class="tab-btn" data-action="switch-screen" data-screen="${item.id}" ${this.#activeScreen === item.id ? 'aria-current="page"' : ''}>${item.label}</button>`
              )
              .join('')}
          </nav>
        </header>
      `;
    }

    if (this.#activeScreen === '00400') {
      const backScreen = this.#lastFirstTierScreen;
      const backLabel = backScreen === '00600' ? '← 通算成績' : '← 対局一覧';
      return `
        <header class="app-header">
          <div class="header-top">
            <button type="button" class="btn" data-action="switch-screen" data-screen="${backScreen}">${backLabel}</button>
            <h1 class="app-title">設定・台帳管理</h1>
          </div>
        </header>
      `;
    }

    if (this.#activeScreen === '00700') {
      if (!this.#detailPlayerId) {
        throw new Error('表示対象のプレイヤーが選択されていない状態でプレイヤー通算詳細ヘッダーを描画できない');
      }
      const targetPlayer = this.#store.players().getById(this.#detailPlayerId);
      const isSelf = this.#store.players().isSelf(targetPlayer.id());
      return `
        <header class="app-header">
          <div class="header-top">
            <button type="button" class="btn" data-action="switch-screen" data-screen="00600">← 通算成績</button>
            <h1 class="app-title detail-header-title" data-detail-player-heading>${this.escapeHtml(targetPlayer.name())}${isSelf ? '<span class="self-label-suffix">（自分）</span>' : ''}</h1>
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
    if (
      this.#openSwipeSessionId !== null &&
      !this.#store.sessions().has(this.#openSwipeSessionId)
    ) {
      this.resetSwipeState();
    }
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
   * 対局一覧画面（`00500`）の1対局分の独立カードHTMLを背面スワイプ削除ボタン付きで組み立てる。
   * 背面に非露出時は誤Tabフォーカスを抑止した `44x44px` 以上の `削除` ボタンを配置し、前面本体の上部に対局日、下部に多重枠なしの左右2カラム（左カラムに参加メンバー名と自分参加時の平均着順・実質収支、右カラムに半荘数と自分参加時の縦4行着順獲得回数）を描画する。
   * @param {import('../domain/GameSession.js').GameSession} session 描画対象の対局セッション
   * @returns {string} 1対局独立カードのHTML
   */
  renderSessionCardHtml(session) {
    const sessionId = session.id();
    const isSwipeOpen = this.#openSwipeSessionId === sessionId;
    const motion = this.#swipeMotions.get(sessionId);
    const offsetX = motion
      ? motion.currentX
      : isSwipeOpen
        ? -SWIPE_CARD_CONFIG.REVEAL_WIDTH
        : 0;
    const isDeleteVisible = isSwipeOpen || offsetX < -0.5;
    const memberNames = [...session.participantIdsIterable()]
      .map((pid) => this.#store.players().getById(pid).name())
      .join('・');
    const gameCount = session.gameCount();
    const gamesTone = gameCount > 0 ? 'tone-positive' : 'tone-zero';
    const selfStat = this.#store.selfSessionStat(sessionId);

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
      <article
        class="card session-card${isSwipeOpen ? ' is-swipe-open' : ''}"
        data-session-card="${this.escapeHtml(sessionId)}"
        data-swipe-open="${isSwipeOpen ? 'true' : 'false'}"
      >
        <div
          class="session-card-actions${isDeleteVisible ? ' is-visible' : ''}"
          data-session-card-actions="${this.escapeHtml(sessionId)}"
        >
          <button
            type="button"
            class="session-card-delete-btn"
            data-action="confirm-delete-session"
            data-session-id="${this.escapeHtml(sessionId)}"
            aria-label="${this.escapeHtml(session.date())}の対局を削除"
            tabindex="${isSwipeOpen ? '0' : '-1'}"
            ${isSwipeOpen ? '' : 'aria-hidden="true"'}
          >削除</button>
        </div>
        <button
          type="button"
          class="session-card-body"
          data-action="open-session"
          data-session-id="${this.escapeHtml(sessionId)}"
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
   * プレイヤー名に「自分」設定時の無彩色テキスト識別を併記したHTML断片を返す。
   * 最大16文字の長名でもプレイヤー名を省略表示しつつ「（自分）」識別を見切れさせずに描画する。
   * @param {string} playerName プレイヤー名
   * @param {boolean} isSelf 自分プレイヤーであれば `true`
   * @returns {string} プレイヤー名表示HTML
   */
  renderPlayerNameWithSelfHtml(playerName, isSelf) {
    const escaped = this.escapeHtml(playerName);
    const suffixHtml = isSelf ? '<span class="self-label-suffix">（自分）</span>' : '';
    return `<span class="player-label-wrap" title="${escaped}${isSelf ? '（自分）' : ''}"><span class="ellipsis-text">${escaped}</span>${suffixHtml}</span>`;
  }

  /**
   * 共通絞り込み条件（および `00600` の規定半荘数）が初期値から変更されているかを判定する。
   * 条件リセットボタンの活性・表示判定に用いる。
   * @param {{ includeMinGames?: boolean }} [options] 規定半荘数を含めるかの判定オプション
   * @returns {boolean} 初期値から変更されていれば `true`
   */
  hasActiveStatsFilter(options = {}) {
    const includeMinGames = Boolean(options?.includeMinGames);
    return (
      this.#statsFilter.period !== 'all' ||
      this.#statsFilter.ruleId !== '' ||
      this.#statsFilter.participantIds.length > 0 ||
      (includeMinGames && this.#rankingMinGames !== 1)
    );
  }

  /**
   * 現在の画面絞り込み状態から `JanboStore` の共通絞り込み条件オブジェクトを組み立てて返す。
   * `期間指定` の日付入力欄にブラウザの不正入力状態がある場合は暗黙空欄化せず入力検証エラーを送出する。
   * @returns {{
   *   period: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate: string|null,
   *   endDate: string|null,
   *   ruleId: string|null,
   *   participantIds: string[],
   *   referenceDate: Date|string
   * }} 共通絞り込み条件オブジェクト
   */
  buildStatsFilterCriteria() {
    if (
      this.#statsFilter.period === 'custom' &&
      (this.#statsFilter.startDateBadInput || this.#statsFilter.endDateBadInput)
    ) {
      throw new Error('期間指定の日付入力が不正です。実在する日付を指定してください。');
    }
    return {
      period: this.#statsFilter.period,
      startDate:
        this.#statsFilter.period === 'custom' && this.#statsFilter.startDate !== ''
          ? this.#statsFilter.startDate
          : null,
      endDate:
        this.#statsFilter.period === 'custom' && this.#statsFilter.endDate !== ''
          ? this.#statsFilter.endDate
          : null,
      ruleId: this.#statsFilter.ruleId !== '' ? this.#statsFilter.ruleId : null,
      participantIds: [...this.#statsFilter.participantIds],
      referenceDate: this.#referenceDateResolver(),
    };
  }

  /**
   * 共通絞り込み条件で選択済みの同卓参加メンバー固定表示エリアHTMLを生成する。
   * 選択中のメンバーを上部に固定表示し、タップで選択解除できるようにする。
   * @returns {string} 選択済み同卓参加メンバーHTML
   */
  renderStatsSelectedMembersHtml() {
    if (this.#statsFilter.participantIds.length === 0) {
      return '<p class="muted member-picker-empty">指定なし（全対局）</p>';
    }
    return `
      <div class="preset-row">
        ${this.#statsFilter.participantIds
          .map((pid) => {
            const label = this.#store.players().has(pid)
              ? this.#store.players().getById(pid).name()
              : pid;
            return `
              <button
                type="button"
                class="toggle-pill"
                data-action="toggle-stats-participant"
                data-player-id="${this.escapeHtml(pid)}"
                aria-pressed="true"
                title="${this.escapeHtml(label)}を絞り込みから解除"
              >
                <span class="ellipsis-text">${this.escapeHtml(label)}</span>
                <span aria-hidden="true">×</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }

  /**
   * 共通絞り込み条件の同卓参加メンバー候補エリアHTMLを検索語・直近参加履歴に基づき生成する。
   * 空欄時は直近対局メンバー優先で上限8人、検索語入力時は部分一致で上限12件を `JanboStore` へ委譲して表示する。
   * @returns {string} 同卓参加メンバー候補HTML
   */
  renderStatsCandidateAreaHtml() {
    const result = this.#store.searchPlayerCandidates({ query: this.#statsFilter.memberQuery });
    const hasRecentHistory = this.#store.sessions().recentParticipantIds().length > 0;
    const selectedSet = new Set(this.#statsFilter.participantIds);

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
                  <button
                    type="button"
                    class="toggle-pill"
                    data-action="toggle-stats-participant"
                    data-player-id="${this.escapeHtml(p.id())}"
                    aria-pressed="${selected ? 'true' : 'false'}"
                    title="${this.escapeHtml(p.name())}"
                  >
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
   * 共通絞り込み条件の同卓メンバー検索時に候補領域とクリアボタンのみをDOM差分更新する。
   * 画面全体の再描画を避け、検索入力欄のフォーカスおよびIME入力状態を維持する。
   */
  syncStatsMemberPickerDom() {
    const candidateEl = this.#root.querySelector('[data-stats-candidate-area]');
    if (candidateEl) {
      candidateEl.innerHTML = this.renderStatsCandidateAreaHtml();
    }
    const clearBtn = this.#root.querySelector('[data-action="clear-stats-member-search"]');
    if (clearBtn) {
      clearBtn.disabled = this.#statsFilter.memberQuery.trim().length === 0;
    }
  }

  /**
   * 通算成績・ランキング画面（`00600`）およびプレイヤー通算詳細画面（`00700`）で共有する対局セッション絞り込みカードHTMLを組み立てる。
   * 期間5区分（`期間指定` 時は開始日・終了日を展開）、計算ルール、同卓参加メンバー検索選択、および `00600` 固有の規定半荘数フィルタを提供する。
   * @param {{ includeMinGames: boolean }} options 規定半荘数フィルタ表示オプション
   * @returns {string} 絞り込み条件カードHTML
   */
  renderStatsFilterCard(options) {
    const includeMinGames = Boolean(options?.includeMinGames);
    const periods = [
      { id: 'all', label: '全期間' },
      { id: 'thisMonth', label: '今月' },
      { id: 'lastMonth', label: '先月' },
      { id: 'thisYear', label: '今年' },
      { id: 'custom', label: '期間指定' },
    ];
    const minGamesOptions = [1, 5, 10, 20, 50];
    const hasFilter = this.hasActiveStatsFilter({ includeMinGames });

    const ruleOptionsHtml = [
      `<option value="" ${this.#statsFilter.ruleId === '' ? 'selected' : ''}>すべてのルール</option>`,
      ...[...this.#store.rules()].map(
        (r) =>
          `<option value="${this.escapeHtml(r.id())}" ${this.#statsFilter.ruleId === r.id() ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
      ),
    ].join('');

    const customDateFieldsHtml =
      this.#statsFilter.period === 'custom'
        ? `
          <div class="form-grid form-grid-2" data-stats-custom-dates>
            <div class="field">
              <label for="stats-filter-start-date" class="field-label">開始日</label>
              <input
                id="stats-filter-start-date"
                type="date"
                data-action="change-stats-start-date"
                value="${this.escapeHtml(this.#statsFilter.startDate)}"
              />
            </div>
            <div class="field">
              <label for="stats-filter-end-date" class="field-label">終了日</label>
              <input
                id="stats-filter-end-date"
                type="date"
                data-action="change-stats-end-date"
                value="${this.escapeHtml(this.#statsFilter.endDate)}"
              />
            </div>
          </div>
        `
        : '';

    const minGamesFieldHtml = includeMinGames
      ? `
        <div class="field">
          <label for="stats-filter-min-games" class="field-label">規定半荘数</label>
          <select id="stats-filter-min-games" data-action="change-ranking-min-games">
            ${minGamesOptions
              .map(
                (count) =>
                  `<option value="${count}" ${this.#rankingMinGames === count ? 'selected' : ''}>${count}戦以上</option>`
              )
              .join('')}
          </select>
        </div>
      `
      : '';

    const selectedCountLabel =
      this.#statsFilter.participantIds.length > 0
        ? `同卓参加メンバー（${this.#statsFilter.participantIds.length}人指定）`
        : '同卓参加メンバー';

    return `
      <section class="card" aria-label="絞り込み条件" data-stats-filter-card>
        <div class="card-header">
          <h2 class="card-title">絞り込み条件</h2>
          ${
            hasFilter
              ? '<button type="button" class="btn flat-row-btn" data-action="reset-stats-filter">条件をリセット</button>'
              : ''
          }
        </div>
        <div class="form-grid ${includeMinGames ? 'form-grid-3' : 'form-grid-2'}">
          <div class="field">
            <label for="stats-filter-period" class="field-label">期間</label>
            <select id="stats-filter-period" data-action="change-stats-period">
              ${periods
                .map(
                  (p) =>
                    `<option value="${p.id}" ${this.#statsFilter.period === p.id ? 'selected' : ''}>${p.label}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="stats-filter-rule" class="field-label">計算ルール</label>
            <select id="stats-filter-rule" data-action="change-stats-rule">${ruleOptionsHtml}</select>
          </div>
          ${minGamesFieldHtml}
        </div>
        ${customDateFieldsHtml}
        <div class="stats-filter-member-box">
          <span class="field-label" data-stats-selected-count>${this.escapeHtml(selectedCountLabel)}</span>
          <div data-stats-selected-list>${this.renderStatsSelectedMembersHtml()}</div>
          <div class="field">
            <label for="stats-member-search" class="field-label">同卓メンバー検索</label>
            <div class="member-picker-search-row">
              <input
                id="stats-member-search"
                type="search"
                data-action="search-stats-members"
                value="${this.escapeHtml(this.#statsFilter.memberQuery)}"
                placeholder="名前で検索"
                autocomplete="off"
              />
              <button
                type="button"
                class="btn"
                data-action="clear-stats-member-search"
                ${this.#statsFilter.memberQuery.trim().length === 0 ? 'disabled' : ''}
              >クリア</button>
            </div>
          </div>
          <div data-stats-candidate-area>${this.renderStatsCandidateAreaHtml()}</div>
        </div>
      </section>
    `;
  }

  /**
   * 通算成績・ランキング画面（`00600`）のHTMLを組み立てる。
   * 期間逆転等の絞り込み検証エラー時はエラー通知を表示して集計描画を抑止し、正常時は7指標切替とレスポンシブランキング一覧を描画する。
   * @returns {string} 画面 `00600` HTML
   */
  renderRankingScreen() {
    const filterCardHtml = this.renderStatsFilterCard({ includeMinGames: true });

    let criteria;
    try {
      criteria = this.buildStatsFilterCriteria();
      this.#store.filterSessions(criteria);
    } catch (filterErr) {
      const msg = filterErr instanceof Error ? filterErr.message : String(filterErr);
      return `
        ${filterCardHtml}
        <div class="banner banner-error" role="alert" data-stats-filter-error>
          <span>${this.escapeHtml(msg)}</span>
        </div>
      `;
    }

    const rankingList = this.#store.playerRankings({
      ...criteria,
      minGames: this.#rankingMinGames,
      metric: this.#rankingMetric,
    });

    const metricItems = [
      { id: 'netProfit', label: '実質収支' },
      { id: 'totalPoints', label: '合計pt' },
      { id: 'averageRank', label: '平均着順' },
      { id: 'topRate', label: 'トップ率' },
      { id: 'rentaiRate', label: '連対率' },
      { id: 'lastAvoidanceRate', label: 'ラス回避率' },
      { id: 'gamesPlayed', label: '参加半荘数' },
    ];
    const activeMetricItem =
      metricItems.find((item) => item.id === this.#rankingMetric) ?? metricItems[0];

    const metricTabsHtml = `
      <div class="preset-row" role="group" aria-label="ランキング指標切替">
        ${metricItems
          .map(
            (m) =>
              `<button type="button" class="toggle-pill" data-action="select-ranking-metric" data-metric="${m.id}" aria-pressed="${this.#rankingMetric === m.id ? 'true' : 'false'}">${m.label}</button>`
          )
          .join('')}
      </div>
    `;

    let rankingBodyHtml = '';
    if (rankingList.isEmpty()) {
      rankingBodyHtml = `
        <div class="empty-state" data-ranking-empty>
          <p>条件に一致するプレイヤーがいません。</p>
        </div>
      `;
    } else {
      const desktopRowsHtml = [...rankingList]
        .map((entry) => {
          const metricCellsHtml = metricItems
            .map((m) => {
              const tone = entry.metricTone(m.id);
              const activeCls = this.#rankingMetric === m.id ? 'is-active-metric' : '';
              return `<td class="num tone-${tone} ${activeCls}" data-ranking-cell="${m.id}">${this.escapeHtml(entry.formatMetric(m.id))}</td>`;
            })
            .join('');
          return `
            <tr
              class="interactive-table-row"
              data-ranking-row="${this.escapeHtml(entry.playerId())}"
              data-action="open-player-detail"
              data-player-id="${this.escapeHtml(entry.playerId())}"
            >
              <th scope="row" class="sticky-col sticky-action-cell">
                <button
                  type="button"
                  class="table-row-link-btn"
                  data-action="open-player-detail"
                  data-player-id="${this.escapeHtml(entry.playerId())}"
                >
                  <span class="ranking-rank-badge num" data-ranking-rank>${entry.rank()}位</span>
                  ${this.renderPlayerNameWithSelfHtml(entry.playerName(), entry.isSelf())}
                </button>
              </th>
              ${metricCellsHtml}
            </tr>
          `;
        })
        .join('');

      const mobileCardsHtml = [...rankingList]
        .map((entry) => {
          const primaryTone = entry.metricTone(this.#rankingMetric);
          const primaryText = entry.formatMetric(this.#rankingMetric);
          return `
            <div class="flat-row-wrap" data-ranking-card="${this.escapeHtml(entry.playerId())}">
              <button
                type="button"
                class="flat-card-row-btn"
                data-action="open-player-detail"
                data-player-id="${this.escapeHtml(entry.playerId())}"
              >
                <div class="flat-breakdown-head">
                  <span class="flat-breakdown-player" data-mobile-player-head>
                    <span class="ranking-rank-badge num" data-mobile-ranking-rank>${entry.rank()}位</span>${this.renderPlayerNameWithSelfHtml(entry.playerName(), entry.isSelf())}<span class="player-games-suffix muted num" data-mobile-games-suffix>(${entry.gamesPlayed()}戦)</span>
                  </span>
                  <span class="flat-breakdown-metric num tone-${primaryTone}" data-ranking-primary-value>${this.escapeHtml(activeMetricItem.label)} ${this.escapeHtml(primaryText)}</span>
                </div>
                <div class="flat-breakdown-grid">
                  <div class="kv-pair"><span class="muted">実質収支</span><span class="num tone-${entry.metricTone('netProfit')}">${this.escapeHtml(entry.formatMetric('netProfit'))}</span></div>
                  <div class="kv-pair"><span class="muted">合計pt</span><span class="num tone-${entry.metricTone('totalPoints')}">${this.escapeHtml(entry.formatMetric('totalPoints'))}</span></div>
                  <div class="kv-pair"><span class="muted">平均着順</span><span class="num tone-${entry.metricTone('averageRank')}">${this.escapeHtml(entry.formatMetric('averageRank'))}</span></div>
                  <div class="kv-pair"><span class="muted">トップ率</span><span class="num tone-${entry.metricTone('topRate')}">${this.escapeHtml(entry.formatMetric('topRate'))}</span></div>
                  <div class="kv-pair"><span class="muted">連対率</span><span class="num tone-${entry.metricTone('rentaiRate')}">${this.escapeHtml(entry.formatMetric('rentaiRate'))}</span></div>
                  <div class="kv-pair"><span class="muted">ラス回避率</span><span class="num tone-${entry.metricTone('lastAvoidanceRate')}">${this.escapeHtml(entry.formatMetric('lastAvoidanceRate'))}</span></div>
                </div>
              </button>
            </div>
          `;
        })
        .join('');

      rankingBodyHtml = `
        <div class="desktop-table-wrap">
          <table class="data-table" data-ranking-desktop-table>
            <thead>
              <tr>
                <th scope="col" class="sticky-col">プレイヤー</th>
                ${metricItems
                  .map(
                    (m) =>
                      `<th scope="col" class="${this.#rankingMetric === m.id ? 'is-active-metric' : ''}">${m.label}</th>`
                  )
                  .join('')}
              </tr>
            </thead>
            <tbody>${desktopRowsHtml}</tbody>
          </table>
        </div>
        <div class="mobile-breakdown-list flat-list" data-ranking-mobile-list>${mobileCardsHtml}</div>
      `;
    }

    return `
      ${filterCardHtml}
      <section class="card" aria-label="通算成績ランキング" data-ranking-list-card>
        <div class="card-header">
          <h2 class="card-title">通算成績ランキング</h2>
          <span class="muted num" data-ranking-meta>対象 ${rankingList.sessionCount()}対局 / ${rankingList.count()}人</span>
        </div>
        ${metricTabsHtml}
        ${rankingBodyHtml}
      </section>
    `;
  }

  /**
   * 外部依存ゼロのSVG着順分布グラフHTMLを組み立てる。
   * 参加半荘数が0戦のときはデータなし案内を表示し、1戦以上のときは無彩色4階調で1着〜4着の獲得回数と構成比を描画する。
   * @param {import('../domain/PlayerCareerDetail.js').PlayerCareerDetail} detail プレイヤー通算詳細オブジェクト
   * @returns {string} 着順分布グラフまたは空状態HTML
   */
  renderRankDistributionSvgHtml(detail) {
    if (detail.gamesPlayed() === 0) {
      return `
        <div class="empty-state" data-rank-chart-empty>
          <p>表示対象の半荘データがありません。</p>
        </div>
      `;
    }

    const barStartX = 40;
    const barMaxWidth = 172;
    const rowsSvg = [1, 2, 3, 4]
      .map((rank) => {
        const rowY = 8 + (rank - 1) * 32;
        const countText = detail.rankCounts().formatOf(rank, { withUnit: true });
        const countTone = detail.rankCounts().displayToneOf(rank, 'unsigned');
        const shareRate = detail.rankShareRateOf(rank);
        const shareText = detail.rankShareTextOf(rank, { withUnit: true });
        const shareTone = detail.rankShareToneOf(rank, 'unsigned');
        const tenths = shareRate ? shareRate.tenths() : 0;
        const fillWidth = Number(((tenths / 1000) * barMaxWidth).toFixed(2));
        const fillRectSvg =
          fillWidth > 0
            ? `<rect x="${barStartX}" y="${rowY + 4}" width="${fillWidth}" height="18" rx="3" class="svg-rank-fill-${rank}" data-rank-bar="${rank}" />`
            : '';
        return `
          <g data-rank-chart-row="${rank}">
            <text x="4" y="${rowY + 17}" class="svg-axis-label">${rank}着</text>
            <rect x="${barStartX}" y="${rowY + 4}" width="${barMaxWidth}" height="18" rx="3" class="svg-bar-track" />
            ${fillRectSvg}
            <text x="316" y="${rowY + 17}" text-anchor="end" class="svg-value-label num" data-rank-chart-value="${rank}"><tspan class="tone-${countTone}">${this.escapeHtml(countText)}</tspan> <tspan class="tone-${shareTone}">(${this.escapeHtml(shareText)})</tspan></text>
          </g>
        `;
      })
      .join('');

    return `
      <div class="stats-svg-wrap">
        <svg
          class="stats-svg-chart"
          viewBox="0 0 320 138"
          role="img"
          aria-label="${this.escapeHtml(detail.playerName())}の着順分布グラフ"
          data-rank-dist-svg
        >
          ${rowsSvg}
        </svg>
      </div>
    `;
  }

  /**
   * 外部依存ゼロのSVG累積推移切替折れ線グラフHTMLを組み立てる。
   * 参加対局が0件のときはデータなし案内を表示し、1件以上のときは時系列順の累積実質収支または累積合計ptを無彩色基調と正負強調トーンで描画する。
   * @param {import('../domain/CumulativeTrendList.js').CumulativeTrendList} trends 累積推移一覧オブジェクト
   * @returns {string} 累積推移折れ線グラフまたは空状態HTML
   */
  renderCumulativeTrendSvgHtml(trends) {
    if (trends.isEmpty()) {
      return `
        <div class="empty-state" data-trend-chart-empty>
          <p>表示対象の対局推移データがありません。</p>
        </div>
      `;
    }

    const metric = trends.metric();
    const range = trends.valueRange(metric);
    const count = trends.count();
    const firstPoint = trends.at(0);
    const lastPoint = trends.at(count - 1);
    const finalTone = lastPoint.metricTone(metric);

    const plotLeft = 66;
    const plotRight = 308;
    const plotTop = 18;
    const plotBottom = 142;
    const plotWidth = plotRight - plotLeft;
    const plotHeight = plotBottom - plotTop;

    const axisMin = Math.min(0, range.min);
    const axisMax = Math.max(0, range.max);
    const toY = (val) => {
      if (axisMax === axisMin) {
        return Number(((plotTop + plotBottom) / 2).toFixed(2));
      }
      const ratio = (val - axisMin) / (axisMax - axisMin);
      return Number((plotBottom - ratio * plotHeight).toFixed(2));
    };
    const toX = (idx) => {
      if (count === 1) {
        return Number(((plotLeft + plotRight) / 2).toFixed(2));
      }
      return Number((plotLeft + (idx / (count - 1)) * plotWidth).toFixed(2));
    };

    const formatAxisTick = (val) => {
      if (metric === 'netProfit') {
        return new YenAmount(val).format({ signed: true, withUnit: false });
      }
      return `${new PointValue(val).format({ signed: true })}pt`;
    };

    const zeroY = toY(0);
    const coords = [];
    const circlesSvg = [];
    let idx = 0;
    for (const pt of trends) {
      const cx = toX(idx);
      const cy = toY(pt.metricNumericValue(metric));
      coords.push(`${cx},${cy}`);
      circlesSvg.push(
        `<circle cx="${cx}" cy="${cy}" r="3.5" class="svg-trend-dot is-${pt.metricTone(metric)}" data-trend-dot="${pt.sequenceNumber()}" />`
      );
      idx += 1;
    }

    const polylineSvg =
      coords.length >= 2
        ? `<polyline points="${coords.join(' ')}" class="svg-trend-line is-${finalTone}" data-trend-polyline />`
        : '';

    const topTickSvg =
      axisMax > 0
        ? `<text x="${plotLeft - 6}" y="${plotTop + 4}" text-anchor="end" class="svg-axis-tick num">${this.escapeHtml(formatAxisTick(axisMax))}</text>`
        : '';
    const bottomTickSvg =
      axisMin < 0
        ? `<text x="${plotLeft - 6}" y="${plotBottom + 3}" text-anchor="end" class="svg-axis-tick num">${this.escapeHtml(formatAxisTick(axisMin))}</text>`
        : '';
    const xAxisLabelsSvg =
      count === 1
        ? `<text x="${toX(0)}" y="166" text-anchor="middle" class="svg-axis-tick num">${this.escapeHtml(firstPoint.date())}</text>`
        : `
          <text x="${plotLeft}" y="166" text-anchor="start" class="svg-axis-tick num">${this.escapeHtml(firstPoint.date())}</text>
          <text x="${plotRight}" y="166" text-anchor="end" class="svg-axis-tick num">${this.escapeHtml(lastPoint.date())}</text>
        `;

    const metricLabel = metric === 'netProfit' ? '累積実質収支' : '累積合計pt';

    return `
      <div class="trend-summary-bar">
        <span class="muted num" data-trend-point-count>対象 ${count}対局</span>
        <span>
          <span class="muted">${metricLabel}</span>
          <strong class="num tone-${finalTone}" data-trend-current-value>${this.escapeHtml(lastPoint.formatMetric(metric))}</strong>
        </span>
      </div>
      <div class="stats-svg-wrap">
        <svg
          class="stats-svg-chart"
          viewBox="0 0 320 176"
          role="img"
          aria-label="${metricLabel}推移折れ線グラフ"
          data-trend-line-svg
        >
          <line x1="${plotLeft}" y1="${plotTop}" x2="${plotLeft}" y2="${plotBottom}" class="svg-frame-line" />
          <line x1="${plotLeft}" y1="${plotBottom}" x2="${plotRight}" y2="${plotBottom}" class="svg-frame-line" />
          <line x1="${plotLeft}" y1="${zeroY}" x2="${plotRight}" y2="${zeroY}" class="svg-zero-line" />
          ${topTickSvg}
          <text x="${plotLeft - 6}" y="${zeroY + 4}" text-anchor="end" class="svg-axis-tick num">0</text>
          ${bottomTickSvg}
          ${polylineSvg}
          ${circlesSvg.join('')}
          ${xAxisLabelsSvg}
        </svg>
      </div>
    `;
  }

  /**
   * プレイヤー通算詳細画面（`00700`）のHTMLを組み立てる。
   * 共通絞り込み条件、通算成績サマリー・収支3内訳・着順構成比・各率・トビ・最高素点、外部依存ゼロのSVGグラフ2種、月別集計一覧、および対戦相手別同卓成績一覧と相手切替を描画する。
   * @returns {string} 画面 `00700` HTML
   */
  renderPlayerDetailScreen() {
    if (!this.#detailPlayerId) {
      throw new Error('表示対象のプレイヤーIDが指定されていない');
    }
    this.#store.players().getById(this.#detailPlayerId);

    const filterCardHtml = this.renderStatsFilterCard({ includeMinGames: false });

    let criteria;
    try {
      criteria = this.buildStatsFilterCriteria();
      this.#store.filterSessions(criteria);
    } catch (filterErr) {
      const msg = filterErr instanceof Error ? filterErr.message : String(filterErr);
      return `
        ${filterCardHtml}
        <div class="banner banner-error" role="alert" data-stats-filter-error>
          <span>${this.escapeHtml(msg)}</span>
        </div>
      `;
    }

    const detail = this.#store.playerCareerDetail({
      ...criteria,
      playerId: this.#detailPlayerId,
      trendMetric: this.#detailTrendMetric,
    });

    const rankBreakdownItemsHtml = [1, 2, 3, 4]
      .map((rank) => {
        const countTone = detail.rankCounts().displayToneOf(rank, 'unsigned');
        const countText = detail.rankCounts().formatOf(rank, { withUnit: true });
        const shareTone = detail.rankShareToneOf(rank, 'unsigned');
        const shareText = detail.rankShareTextOf(rank, { withUnit: true });
        return `
          <div class="career-summary-item">
            <span class="muted">${rank}着</span>
            <span class="num">
              <strong class="tone-${countTone}" data-summary-rank-count="${rank}">${this.escapeHtml(countText)}</strong>
              <span class="tone-${shareTone}" data-summary-rank-share="${rank}">(${this.escapeHtml(shareText)})</span>
            </span>
          </div>
        `;
      })
      .join('');

    const summaryCardHtml = `
      <section class="card" aria-label="通算成績サマリー" data-career-summary-card>
        <h2 class="card-title">通算成績サマリー</h2>
        <div class="career-highlight-row">
          <div class="career-highlight-item">
            <span class="muted">実質収支</span>
            <span class="career-highlight-value num tone-${detail.netProfit().displayTone('signed')}" data-summary-field="netProfit">${this.escapeHtml(detail.netProfit().format({ signed: true, withUnit: true }))}</span>
          </div>
          <div class="career-highlight-item">
            <span class="muted">合計pt</span>
            <span class="career-highlight-value num tone-${detail.totalPoints().displayTone('signed')}" data-summary-field="totalPoints">${this.escapeHtml(`${detail.totalPoints().format({ signed: true })}pt`)}</span>
          </div>
          <div class="career-highlight-item">
            <span class="muted">平均着順</span>
            <span class="career-highlight-value num tone-${detail.averageRankTone('unsigned')}" data-summary-field="averageRank">${this.escapeHtml(detail.averageRankText())}</span>
          </div>
        </div>
        <div class="career-summary-grid">
          <div class="career-summary-item">
            <span class="muted">参加対局数</span>
            <strong class="num tone-${detail.sessionsPlayedTone('unsigned')}" data-summary-field="sessionsPlayed">${detail.sessionsPlayed()}対局</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">参加半荘数</span>
            <strong class="num tone-${detail.gamesPlayedTone('unsigned')}" data-summary-field="gamesPlayed">${detail.gamesPlayed()}戦</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">ポイント収支</span>
            <strong class="num tone-${detail.pointMoney().displayTone('signed')}" data-summary-field="pointMoney">${this.escapeHtml(detail.pointMoney().format({ signed: true, withUnit: true }))}</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">チップ収支</span>
            <strong class="num tone-${detail.chipMoney().displayTone('signed')}" data-summary-field="chipMoney">${this.escapeHtml(detail.chipMoney().format({ signed: true, withUnit: true }))}</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">場代負担</span>
            <strong class="num tone-${detail.feeShare().displayTone('unsigned')}" data-summary-field="feeShare">${this.escapeHtml(detail.feeShare().format({ signed: false, withUnit: true }))}</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">通算チップ枚数</span>
            <strong class="num tone-${detail.totalChipsTone('signed')}" data-summary-field="totalChips">${this.escapeHtml(detail.formatTotalChips({ withUnit: true }))}</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">トップ率</span>
            <strong class="num tone-${detail.topRateTone('unsigned')}" data-summary-field="topRate">${this.escapeHtml(detail.topRateText({ withUnit: true }))}</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">連対率</span>
            <strong class="num tone-${detail.rentaiRateTone('unsigned')}" data-summary-field="rentaiRate">${this.escapeHtml(detail.rentaiRateText({ withUnit: true }))}</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">ラス回避率</span>
            <strong class="num tone-${detail.lastAvoidanceRateTone('unsigned')}" data-summary-field="lastAvoidanceRate">${this.escapeHtml(detail.lastAvoidanceRateText({ withUnit: true }))}</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">トビ回数</span>
            <strong class="num tone-${detail.tobiCountTone('unsigned')}" data-summary-field="tobiCount">${this.escapeHtml(detail.formatTobiCount({ withUnit: true }))}</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">トビ率</span>
            <strong class="num tone-${detail.tobiRateTone('unsigned')}" data-summary-field="tobiRate">${this.escapeHtml(detail.tobiRateText({ withUnit: true }))}</strong>
          </div>
          <div class="career-summary-item">
            <span class="muted">最高素点</span>
            <strong class="num tone-${detail.highestRawScoreTone('unsigned')}" data-summary-field="highestRawScore">${this.escapeHtml(detail.highestRawScoreText())}</strong>
          </div>
        </div>
        <div class="career-rank-breakdown">${rankBreakdownItemsHtml}</div>
      </section>
    `;

    const rankChartCardHtml = `
      <section class="card" aria-label="着順分布" data-rank-chart-card>
        <h2 class="card-title">着順分布</h2>
        ${this.renderRankDistributionSvgHtml(detail)}
      </section>
    `;

    const trendMetrics = [
      { id: 'netProfit', label: '累積実質収支' },
      { id: 'totalPoints', label: '累積合計pt' },
    ];
    const trendChartCardHtml = `
      <section class="card" aria-label="累積推移" data-trend-chart-card>
        <div class="card-header">
          <h2 class="card-title">累積推移</h2>
          <div class="preset-row" role="group" aria-label="累積推移指標切替">
            ${trendMetrics
              .map(
                (tm) =>
                  `<button type="button" class="toggle-pill" data-action="select-trend-metric" data-metric="${tm.id}" aria-pressed="${this.#detailTrendMetric === tm.id ? 'true' : 'false'}">${tm.label}</button>`
              )
              .join('')}
          </div>
        </div>
        ${this.renderCumulativeTrendSvgHtml(detail.cumulativeTrends())}
      </section>
    `;

    const monthlyStats = detail.monthlyStats();
    let monthlyBodyHtml = '';
    if (monthlyStats.isEmpty()) {
      monthlyBodyHtml = `
        <div class="empty-state" data-monthly-empty>
          <p>表示対象の月別集計データがありません。</p>
        </div>
      `;
    } else {
      const monthlyDesktopRows = [...monthlyStats]
        .map((mStat) => {
          const gamesTone = mStat.averageRankTone('unsigned');
          return `
            <tr data-monthly-row="${this.escapeHtml(mStat.yearMonth())}">
              <th scope="row" class="sticky-col num">${this.escapeHtml(mStat.yearMonth())}</th>
              <td class="num tone-positive" data-monthly-sessions>${mStat.sessionsPlayed()}対局</td>
              <td class="num tone-${gamesTone}" data-monthly-games>${mStat.gamesPlayed()}戦</td>
              <td class="num tone-${mStat.averageRankTone('unsigned')}" data-monthly-avg>${this.escapeHtml(mStat.averageRankText())}</td>
              <td class="num tone-${mStat.totalPoints().displayTone('signed')}" data-monthly-points>${this.escapeHtml(`${mStat.totalPoints().format({ signed: true })}pt`)}</td>
              <td class="num tone-${mStat.netProfit().displayTone('signed')}" data-monthly-profit>${this.escapeHtml(mStat.netProfit().format({ signed: true, withUnit: true }))}</td>
            </tr>
          `;
        })
        .join('');

      const monthlyMobileCards = [...monthlyStats]
        .map((mStat) => {
          const gamesTone = mStat.averageRankTone('unsigned');
          return `
            <article class="flat-breakdown-row" data-monthly-card="${this.escapeHtml(mStat.yearMonth())}">
              <div class="flat-breakdown-head">
                <span class="flat-breakdown-name num">${this.escapeHtml(mStat.yearMonth())}</span>
                <span class="flat-breakdown-metric num tone-${mStat.netProfit().displayTone('signed')}">${this.escapeHtml(mStat.netProfit().format({ signed: true, withUnit: true }))}</span>
              </div>
              <div class="flat-breakdown-grid">
                <div class="kv-pair"><span class="muted">参加対局数</span><span class="num tone-positive">${mStat.sessionsPlayed()}対局</span></div>
                <div class="kv-pair"><span class="muted">参加半荘数</span><span class="num tone-${gamesTone}">${mStat.gamesPlayed()}戦</span></div>
                <div class="kv-pair"><span class="muted">平均着順</span><span class="num tone-${mStat.averageRankTone('unsigned')}" data-mobile-monthly-avg>${this.escapeHtml(mStat.averageRankText())}</span></div>
                <div class="kv-pair"><span class="muted">合計pt</span><span class="num tone-${mStat.totalPoints().displayTone('signed')}">${this.escapeHtml(`${mStat.totalPoints().format({ signed: true })}pt`)}</span></div>
              </div>
            </article>
          `;
        })
        .join('');

      monthlyBodyHtml = `
        <div class="desktop-table-wrap">
          <table class="data-table" data-monthly-desktop-table>
            <thead>
              <tr>
                <th scope="col" class="sticky-col">対局年月</th>
                <th scope="col">参加対局数</th>
                <th scope="col">参加半荘数</th>
                <th scope="col">平均着順</th>
                <th scope="col">合計pt</th>
                <th scope="col">実質収支</th>
              </tr>
            </thead>
            <tbody>${monthlyDesktopRows}</tbody>
          </table>
        </div>
        <div class="mobile-breakdown-list flat-list" data-monthly-mobile-list>${monthlyMobileCards}</div>
      `;
    }

    const monthlyCardHtml = `
      <section class="card" aria-label="月別集計" data-monthly-stats-card>
        <h2 class="card-title">月別集計</h2>
        ${monthlyBodyHtml}
      </section>
    `;

    const opponentStats = detail.opponentStats();
    let opponentBodyHtml = '';
    if (opponentStats.isEmpty()) {
      opponentBodyHtml = `
        <div class="empty-state" data-opponent-empty>
          <p>同卓した対戦相手のデータがありません。</p>
        </div>
      `;
    } else {
      const opponentDesktopRows = [...opponentStats]
        .map((opp) => {
          return `
            <tr
              class="interactive-table-row"
              data-opponent-row="${this.escapeHtml(opp.opponentId())}"
              data-action="switch-detail-player"
              data-player-id="${this.escapeHtml(opp.opponentId())}"
            >
              <th scope="row" class="sticky-col sticky-action-cell">
                <button
                  type="button"
                  class="table-row-link-btn"
                  data-action="switch-detail-player"
                  data-player-id="${this.escapeHtml(opp.opponentId())}"
                >
                  ${this.renderPlayerNameWithSelfHtml(opp.opponentName(), opp.opponentIsSelf())}
                </button>
              </th>
              <td class="num tone-${opp.coGamesPlayedTone('unsigned')}" data-opp-games>${opp.coGamesPlayed()}戦</td>
              <td class="num tone-${opp.averageRank().displayTone('unsigned')}" data-opp-avg>${this.escapeHtml(opp.averageRank().format())}</td>
              <td class="num tone-${opp.totalPoints().displayTone('signed')}" data-opp-points>${this.escapeHtml(`${opp.totalPoints().format({ signed: true })}pt`)}</td>
              <td class="num tone-${opp.directPointDiff().displayTone('signed')}" data-opp-diff>${this.escapeHtml(`${opp.directPointDiff().format({ signed: true })}pt`)}</td>
              <td class="num tone-${opp.aheadCountTone('unsigned')}" data-opp-ahead-count>${this.escapeHtml(opp.formatAheadCount({ withUnit: true }))}</td>
              <td class="num tone-${opp.aheadRate().displayTone('unsigned')}" data-opp-ahead-rate>${this.escapeHtml(opp.aheadRate().format({ withUnit: true }))}</td>
            </tr>
          `;
        })
        .join('');

      const opponentMobileCards = [...opponentStats]
        .map((opp) => {
          return `
            <div class="flat-row-wrap" data-opponent-card="${this.escapeHtml(opp.opponentId())}">
              <button
                type="button"
                class="flat-card-row-btn"
                data-action="switch-detail-player"
                data-player-id="${this.escapeHtml(opp.opponentId())}"
              >
                <div class="flat-breakdown-head">
                  <span class="flat-breakdown-player" data-mobile-opponent-head>${this.renderPlayerNameWithSelfHtml(opp.opponentName(), opp.opponentIsSelf())}<span class="player-games-suffix muted num" data-mobile-games-suffix>(${opp.coGamesPlayed()}戦)</span></span>
                  <span class="flat-breakdown-metric num tone-${opp.directPointDiff().displayTone('signed')}" data-mobile-opp-diff>直接pt差 ${this.escapeHtml(`${opp.directPointDiff().format({ signed: true })}pt`)}</span>
                </div>
                <div class="flat-breakdown-grid">
                  <div class="kv-pair"><span class="muted">同卓時平均着順</span><span class="num tone-${opp.averageRank().displayTone('unsigned')}">${this.escapeHtml(opp.averageRank().format())}</span></div>
                  <div class="kv-pair"><span class="muted">同卓時合計pt</span><span class="num tone-${opp.totalPoints().displayTone('signed')}">${this.escapeHtml(`${opp.totalPoints().format({ signed: true })}pt`)}</span></div>
                  <div class="kv-pair"><span class="muted">先着回数</span><span class="num tone-${opp.aheadCountTone('unsigned')}">${this.escapeHtml(opp.formatAheadCount({ withUnit: true }))}</span></div>
                  <div class="kv-pair"><span class="muted">先着率</span><span class="num tone-${opp.aheadRate().displayTone('unsigned')}">${this.escapeHtml(opp.aheadRate().format({ withUnit: true }))}</span></div>
                </div>
              </button>
            </div>
          `;
        })
        .join('');

      opponentBodyHtml = `
        <div class="desktop-table-wrap">
          <table class="data-table" data-opponent-desktop-table>
            <thead>
              <tr>
                <th scope="col" class="sticky-col">プレイヤー</th>
                <th scope="col">同卓半荘数</th>
                <th scope="col">同卓時平均着順</th>
                <th scope="col">同卓時合計pt</th>
                <th scope="col">直接pt差</th>
                <th scope="col">先着回数</th>
                <th scope="col">先着率</th>
              </tr>
            </thead>
            <tbody>${opponentDesktopRows}</tbody>
          </table>
        </div>
        <div class="mobile-breakdown-list flat-list" data-opponent-mobile-list>${opponentMobileCards}</div>
      `;
    }

    const opponentCardHtml = `
      <section class="card" aria-label="対戦相手別同卓成績" data-opponent-stats-card>
        <h2 class="card-title">対戦相手別同卓成績</h2>
        ${opponentBodyHtml}
      </section>
    `;

    return `
      ${filterCardHtml}
      ${summaryCardHtml}
      ${rankChartCardHtml}
      ${trendChartCardHtml}
      ${monthlyCardHtml}
      ${opponentCardHtml}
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

    const totalFeeYen = new YenAmount(settlement.totalFee());

    const desktopBreakdownRows = participantIds
      .map((pid) => {
        const name = this.#store.players().getById(pid).name();
        const st = settlement.memberStat(pid);
        const gamesTone = st.gamesPlayed > 0 ? 'positive' : 'zero';
        const avgRankTone = st.averageRank ? `tone-${st.averageRank.displayTone('unsigned')}` : 'tone-zero';
        const gameBal = st.gameBalanceAmount;
        const feeShare = st.feeShareAmount;
        const feePaid = st.feePaidAmount;
        const feeSettlement = st.feeSettlementAmount;
        return `
          <tr>
            <th scope="row" class="sticky-col" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</th>
            <td class="num tone-${gamesTone}" data-settlement-games="${this.escapeHtml(pid)}">${st.gamesPlayed}戦</td>
            <td class="num ${avgRankTone}" data-settlement-avg-rank="${this.escapeHtml(pid)}">${this.escapeHtml(st.averageRankText)}</td>
            <td class="num tone-${st.totalPoints.displayTone('signed')}">${this.escapeHtml(st.totalPoints.format({ signed: true }))}</td>
            <td class="num tone-${gameBal.displayTone('signed')}">${this.escapeHtml(gameBal.format({ signed: true, withUnit: true }))}</td>
            <td class="num tone-${feeShare.displayTone('unsigned')}" data-settlement-fee-share="${this.escapeHtml(pid)}">${this.escapeHtml(feeShare.format({ withUnit: true }))}</td>
            <td class="num tone-${feePaid.displayTone('unsigned')}" data-settlement-fee-paid="${this.escapeHtml(pid)}">${this.escapeHtml(feePaid.format({ withUnit: true }))}</td>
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
              <div class="kv-pair"><span class="muted">場代負担</span><span class="num tone-${feeShare.displayTone('unsigned')}" data-mobile-fee-share="${this.escapeHtml(pid)}">${this.escapeHtml(feeShare.format({ withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">場代立替</span><span class="num tone-${feePaid.displayTone('unsigned')}" data-mobile-fee-paid="${this.escapeHtml(pid)}">${this.escapeHtml(feePaid.format({ withUnit: true }))}</span></div>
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
          <strong class="num tone-${totalFeeYen.displayTone('unsigned')}" data-settlement-total-fee>場代総額: ${this.escapeHtml(totalFeeYen.format({ withUnit: true }))}</strong>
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
   * OSまたはブラウザの視差・モーション軽減設定（`prefers-reduced-motion: reduce`）が有効かを判定する。
   * スクロール動作および対局カードの横スワイプ開閉で、移動・バウンスアニメーションを抑止して即時切替へ適応させるために用いる。
   * @returns {boolean} モーション軽減が有効であれば `true`
   */
  prefersReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches)
    );
  }

  /**
   * ページの最上部へスクロールする。
   * 視差・モーション軽減設定（`prefers-reduced-motion`）を尊重し、軽減指定時および非対応環境では即時スクロールを行う。
   */
  scrollToTop() {
    if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
    const hasMatchMedia = typeof window.matchMedia === 'function';
    if (hasMatchMedia && !this.prefersReducedMotion()) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo(0, 0);
    }
  }

  /**
   * ポインタイベント間の経過時間および離脱速度を算出するための基準時刻ミリ秒を解決して返す。
   * イベントに有限数値の `timeStamp` が付与されていれば優先採用し、未設定時は `performance.now` または `Date.now` を返す。
   * @param {Event} [event] 対象イベント
   * @returns {number} 基準時刻（ミリ秒）
   */
  resolveGestureTimestamp(event) {
    if (event && typeof event.timeStamp === 'number' && Number.isFinite(event.timeStamp)) {
      return event.timeStamp;
    }
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  /**
   * 対局カードの可動範囲（`-80px`〜`0px`）を超えたドラッグに対して境界ラバーバンド抵抗を適用した表示オフセットを算出する。
   * 可動範囲内はポインタ移動量に1対1で追従させ、左端または右端を超過した領域では超過距離に応じて追従率を漸減させる。
   * @param {number} unboundedOffsetX 境界減衰前の水平オフセット（px）
   * @returns {number} ラバーバンド減衰適用後の表示オフセット（px）
   */
  computeSwipeRubberbandOffset(unboundedOffsetX) {
    const minBound = -SWIPE_CARD_CONFIG.REVEAL_WIDTH;
    if (unboundedOffsetX >= minBound && unboundedOffsetX <= 0) {
      return unboundedOffsetX;
    }
    const dim = SWIPE_CARD_CONFIG.REVEAL_WIDTH;
    if (unboundedOffsetX < minBound) {
      const overshoot = unboundedOffsetX - minBound;
      const c = SWIPE_CARD_CONFIG.RUBBERBAND_CONSTANT;
      const damped = (overshoot * dim * c) / (dim + c * Math.abs(overshoot));
      return minBound + damped;
    }
    const cRight = SWIPE_CARD_CONFIG.RIGHT_RUBBERBAND_CONSTANT;
    return (unboundedOffsetX * dim * cRight) / (dim + cRight * Math.abs(unboundedOffsetX));
  }

  /**
   * スワイプ解除時の現在位置と離脱速度から指数減衰モデルによる到達予測オフセットを算出する。
   * 短い高速フリックでも運動量方向にスナップ先を決定できるようにする。
   * @param {number} currentOffsetX 解除時点の水平オフセット（px）
   * @param {number} velocityPxPerSec 解除時点の水平速度（px/s）
   * @returns {number} 運動量投影後の予測終端オフセット（px）
   */
  projectSwipeEndpoint(currentOffsetX, velocityPxPerSec) {
    const d = SWIPE_CARD_CONFIG.DECELERATION_RATE;
    const projectedDelta = ((velocityPxPerSec / 1000) * d) / (1 - d);
    return currentOffsetX + projectedDelta;
  }

  /**
   * 指定対局セッションカードの現在の画面表示オフセット（px）を返す。
   * スプリングアニメーション途中の割り込み捕捉時に、ジャンプなく現在位置から1対1追従を再開するために用いる。
   * @param {string} sessionId 対象対局セッションID
   * @returns {number} 現在の水平表示オフセット（px）
   */
  liveSwipeOffsetOf(sessionId) {
    const motion = this.#swipeMotions.get(sessionId);
    if (motion) {
      return motion.currentX;
    }
    return this.#openSwipeSessionId === sessionId ? -SWIPE_CARD_CONFIG.REVEAL_WIDTH : 0;
  }

  /**
   * 指定対局セッションカードで進行中の `requestAnimationFrame` スプリング更新を停止する。
   * ポインタ押下による途中割り込みまたは状態リセット時にフレーム予約を解除する。
   * @param {string} sessionId 対象対局セッションID
   */
  cancelSwipeAnimationFrame(sessionId) {
    const motion = this.#swipeMotions.get(sessionId);
    if (!motion) return;
    if (
      motion.rafId !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(motion.rafId);
    }
    motion.rafId = null;
    motion.lastFrameTime = null;
  }

  /**
   * 対局カードの露出状態に合わせてカード要素および背面 `削除` ボタンのフォーカス可否・ARIA属性を同期する。
   * 非露出時は `tabindex="-1"` と `aria-hidden="true"` で誤Tabフォーカスを抑止し、露出時は `tabindex="0"` と `aria-hidden` 解除で操作可能にする。
   * @param {string} sessionId 対象対局セッションID
   */
  syncSwipeCardAccessibilityDom(sessionId) {
    const cardEl = this.#root.querySelector(`[data-session-card="${CSS.escape(sessionId)}"]`);
    if (!cardEl) return;
    const isOpen = this.#openSwipeSessionId === sessionId;
    cardEl.classList.toggle('is-swipe-open', isOpen);
    cardEl.setAttribute('data-swipe-open', isOpen ? 'true' : 'false');
    const deleteBtn = cardEl.querySelector('.session-card-delete-btn');
    if (deleteBtn) {
      deleteBtn.setAttribute('tabindex', isOpen ? '0' : '-1');
      if (isOpen) {
        deleteBtn.removeAttribute('aria-hidden');
      } else {
        deleteBtn.setAttribute('aria-hidden', 'true');
      }
    }
  }

  /**
   * 対局カード前面本体の `transform` と背面削除領域の可視クラス・幅をDOMへ反映する。
   * `0px` 静止時は `transform` を空にして背面を非表示とし、ラバーバンド超過時は背面赤色領域の幅を連動拡張して隙間を防ぐ。
   * @param {string} sessionId 対象対局セッションID
   * @param {number} offsetX 適用する水平オフセット（px）
   */
  applySwipeCardTransformDom(sessionId, offsetX) {
    const cardEl = this.#root.querySelector(`[data-session-card="${CSS.escape(sessionId)}"]`);
    if (!cardEl) return;
    const bodyEl = cardEl.querySelector('.session-card-body');
    const actionsEl = cardEl.querySelector('.session-card-actions');
    const rounded = Math.abs(offsetX) < 0.05 ? 0 : Number(offsetX.toFixed(2));
    if (bodyEl) {
      bodyEl.style.transform = rounded === 0 ? '' : `translate3d(${rounded}px, 0, 0)`;
    }
    if (actionsEl) {
      const isVisible = this.#openSwipeSessionId === sessionId || rounded < -0.5;
      actionsEl.classList.toggle('is-visible', isVisible);
      if (rounded < -SWIPE_CARD_CONFIG.REVEAL_WIDTH) {
        actionsEl.style.width = `${Math.ceil(-rounded + SWIPE_CARD_CONFIG.ACTION_OVERLAP_PX)}px`;
      } else {
        actionsEl.style.width = '';
      }
    }
  }

  /**
   * 対局一覧画面の再描画直後に、露出中またはアニメーション中の全カードへDOM変形とARIA属性を同期する。
   * HTML再構築後も現在の露出・変位状態を欠落なくDOM要素へ反映する。
   */
  syncAllSwipeCardsDom() {
    const ids = new Set(this.#swipeMotions.keys());
    if (this.#openSwipeSessionId !== null) {
      ids.add(this.#openSwipeSessionId);
    }
    for (const sessionId of ids) {
      this.syncSwipeCardAccessibilityDom(sessionId);
      this.applySwipeCardTransformDom(sessionId, this.liveSwipeOffsetOf(sessionId));
    }
  }

  /**
   * 指定対局セッションカードを目標オフセット（`-80px` 露出または `0px` 閉鎖）へ遷移させ、排他状態とスプリング物理アニメーションを更新する。
   * 新規露出時は既存の他露出カードを閉鎖して同時露出上限 `1件` を維持し、モーション軽減環境または `requestAnimationFrame` 非対応環境では即時切替を行う。
   * @param {string} sessionId 対象対局セッションID
   * @param {number} targetX 目標水平オフセット（`-80` または `0`）
   * @param {{ initialVelocity?: number, immediate?: boolean }} [options] 初速度および即時切替オプション
   */
  animateSwipeCardTo(sessionId, targetX, options = {}) {
    const { immediate = false } = options;
    const isOpening = targetX < 0;
    const wasOpen = this.#openSwipeSessionId === sessionId;

    if (isOpening) {
      if (this.#openSwipeSessionId !== null && this.#openSwipeSessionId !== sessionId) {
        const prevOpenId = this.#openSwipeSessionId;
        this.animateSwipeCardTo(prevOpenId, 0, { immediate });
      }
      this.#openSwipeSessionId = sessionId;
    } else if (wasOpen) {
      this.#openSwipeSessionId = null;
    }

    this.syncSwipeCardAccessibilityDom(sessionId);

    const existing = this.#swipeMotions.get(sessionId);
    const startX = existing
      ? existing.currentX
      : wasOpen
        ? -SWIPE_CARD_CONFIG.REVEAL_WIDTH
        : 0;
    const carriedVelocity =
      options.initialVelocity !== undefined
        ? options.initialVelocity
        : existing && existing.rafId !== null
          ? existing.velocity
          : 0;
    this.cancelSwipeAnimationFrame(sessionId);

    const canRunSpring =
      !immediate &&
      !this.prefersReducedMotion() &&
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function';

    if (
      !canRunSpring ||
      (Math.abs(startX - targetX) <= SWIPE_CARD_CONFIG.SETTLE_DISTANCE_PX &&
        Math.abs(carriedVelocity) <= SWIPE_CARD_CONFIG.SETTLE_VELOCITY_PX_PER_SEC)
    ) {
      if (targetX === 0) {
        this.#swipeMotions.delete(sessionId);
      } else {
        this.#swipeMotions.set(sessionId, {
          currentX: targetX,
          velocity: 0,
          targetX,
          rafId: null,
          lastFrameTime: null,
        });
      }
      this.applySwipeCardTransformDom(sessionId, targetX);
      return;
    }

    const hasMomentum =
      Math.abs(carriedVelocity) >= SWIPE_CARD_CONFIG.MOMENTUM_VELOCITY_THRESHOLD;
    const dampingRatio = hasMomentum
      ? SWIPE_CARD_CONFIG.SPRING_DAMPING_MOMENTUM
      : SWIPE_CARD_CONFIG.SPRING_DAMPING_CRITICAL;
    const omega = (2 * Math.PI) / SWIPE_CARD_CONFIG.SPRING_RESPONSE;

    const motionState = {
      currentX: startX,
      velocity: carriedVelocity,
      targetX,
      rafId: null,
      lastFrameTime: null,
    };
    this.#swipeMotions.set(sessionId, motionState);
    this.applySwipeCardTransformDom(sessionId, motionState.currentX);

    const step = (frameTime) => {
      const currentMotion = this.#swipeMotions.get(sessionId);
      if (!currentMotion || currentMotion !== motionState) return;

      const now =
        typeof frameTime === 'number' && Number.isFinite(frameTime)
          ? frameTime
          : this.resolveGestureTimestamp();
      const rawDtSec =
        motionState.lastFrameTime === null ? 1 / 60 : (now - motionState.lastFrameTime) / 1000;
      motionState.lastFrameTime = now;
      const dtSec = Math.min(0.064, Math.max(0.001, rawDtSec));

      const maxSubStep = 1 / 240;
      const subSteps = Math.max(1, Math.ceil(dtSec / maxSubStep));
      const h = dtSec / subSteps;
      for (let i = 0; i < subSteps; i += 1) {
        const displacement = motionState.currentX - motionState.targetX;
        const accel =
          -omega * omega * displacement - 2 * dampingRatio * omega * motionState.velocity;
        motionState.velocity += accel * h;
        motionState.currentX += motionState.velocity * h;
      }

      if (
        Math.abs(motionState.currentX - motionState.targetX) <=
          SWIPE_CARD_CONFIG.SETTLE_DISTANCE_PX &&
        Math.abs(motionState.velocity) <= SWIPE_CARD_CONFIG.SETTLE_VELOCITY_PX_PER_SEC
      ) {
        motionState.currentX = motionState.targetX;
        motionState.velocity = 0;
        motionState.rafId = null;
        motionState.lastFrameTime = null;
        if (motionState.targetX === 0) {
          this.#swipeMotions.delete(sessionId);
        }
        this.applySwipeCardTransformDom(sessionId, motionState.targetX);
        return;
      }

      this.applySwipeCardTransformDom(sessionId, motionState.currentX);
      motionState.rafId = window.requestAnimationFrame(step);
    };

    motionState.rafId = window.requestAnimationFrame(step);
  }

  /**
   * 対局一覧画面で露出中または変位中のすべての対局カードを閉鎖位置（`0px`）へ戻す。
   * 露出中カードが存在する状態でのカード選択時、右スワイプ閉鎖時、`Escape` 押下時、およびモーダル起動時に用いる。
   * @param {{ immediate?: boolean }} [options] 即時切替オプション
   */
  closeAllSwipeSessionCards(options = {}) {
    const targetIds = new Set(this.#swipeMotions.keys());
    if (this.#openSwipeSessionId !== null) {
      targetIds.add(this.#openSwipeSessionId);
    }
    for (const sessionId of targetIds) {
      this.animateSwipeCardTo(sessionId, 0, options);
    }
  }

  /**
   * 進行中の全スプリングフレーム・ポインタ追跡・露出状態・クリック抑止フラグを初期状態へ破棄する。
   * 画面切替時・対局削除完了時・データ初期化またはバックアップ復元時に呼び出す。
   */
  resetSwipeState() {
    for (const sessionId of this.#swipeMotions.keys()) {
      this.cancelSwipeAnimationFrame(sessionId);
    }
    this.#swipeMotions.clear();
    this.#openSwipeSessionId = null;
    this.#activeSwipeGesture = null;
    this.#suppressOpenClick = null;
  }

  /**
   * スワイプ終了直後または露出閉鎖タップ直後に発火したクリックが `00100` 遷移抑止対象であるかを判定し、該当時はフラグを消費する。
   * 左スワイプ露出確定直後のブラウザ互換クリック（`detail >= 1`）では露出状態を維持し、閉鎖直後の後続クリックでは `00100` 誤遷移を遮断する。
   * @param {string} sessionId クリックされた対局セッションID
   * @param {MouseEvent} event クリックイベント
   * @returns {boolean} クリックを消費して遷移を抑止すべきであれば `true`
   */
  consumeSuppressedOpenClick(sessionId, event) {
    const pending = this.#suppressOpenClick;
    if (!pending) return false;
    this.#suppressOpenClick = null;
    const now = this.resolveGestureTimestamp(event);
    if (pending.sessionId !== sessionId || now > pending.expiresAt) {
      return false;
    }
    if (pending.mode === 'opened') {
      return (event?.detail ?? 0) >= 1;
    }
    return true;
  }

  /**
   * 対局一覧画面の対局カード本体に対する `pointerdown` を捕捉し、アニメーション途中割り込みとスワイプ追跡を開始する。
   * 現在表示中のライブオフセットから捕捉することでジャンプのない割り込み・逆転操作を可能にする。
   * @param {PointerEvent} event ポインタ押下イベント
   */
  handleRootPointerDown(event) {
    this.#suppressOpenClick = null;
    if (this.#activeScreen !== '00500' || this.#activeModal !== null) return;
    if (event.isPrimary === false) return;
    if (typeof event.button === 'number' && event.button !== 0) return;
    if (this.#activeSwipeGesture !== null) return;

    const bodyEl = event.target?.closest?.('.session-card-body[data-action="open-session"]');
    if (!bodyEl) return;
    const sessionId = String(bodyEl.dataset?.sessionId ?? '').trim();
    if (!sessionId) return;

    const existingMotion = this.#swipeMotions.get(sessionId);
    const wasAnimating = Boolean(existingMotion && existingMotion.rafId !== null);
    const liveOffset = this.liveSwipeOffsetOf(sessionId);
    if (wasAnimating) {
      this.cancelSwipeAnimationFrame(sessionId);
    }

    const now = this.resolveGestureTimestamp(event);
    const startX = Number(event.clientX ?? 0);
    const startY = Number(event.clientY ?? 0);
    const hadOpenCardAtStart = this.#openSwipeSessionId !== null;
    const wasMidFlightInterrupt =
      wasAnimating || (Math.abs(liveOffset) > 1 && this.#openSwipeSessionId !== sessionId);

    this.#activeSwipeGesture = {
      pointerId: event.pointerId ?? 1,
      sessionId,
      startX,
      startY,
      startOffsetX: liveOffset,
      hadOpenCardAtStart,
      wasMidFlightInterrupt,
      intent: 'pending',
      samples: [{ x: startX, t: now }],
      currentX: liveOffset,
    };
  }

  /**
   * ポインタ移動時に `10px` ヒステリシスで水平/垂直意図を判定し、水平スワイプ時の排他閉鎖・1対1追従・ラバーバンド抵抗・速度標本記録を実行する。
   * 垂直移動優勢時は縦スクロールを一切阻害せず追跡を解放し、別カードの水平スワイプ開始時は既存の露出カードを直ちに閉鎖する。
   * @param {PointerEvent} event ポインタ移動イベント
   */
  handleDocumentPointerMove(event) {
    const gesture = this.#activeSwipeGesture;
    if (!gesture) return;
    const pointerId = event.pointerId ?? 1;
    if (pointerId !== gesture.pointerId) return;
    if (gesture.intent === 'vertical') return;

    const clientX = Number(event.clientX ?? 0);
    const clientY = Number(event.clientY ?? 0);
    const dx = clientX - gesture.startX;
    const dy = clientY - gesture.startY;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    if (gesture.intent === 'pending') {
      if (absDx < SWIPE_CARD_CONFIG.HYSTERESIS_PX && absDy < SWIPE_CARD_CONFIG.HYSTERESIS_PX) {
        return;
      }
      if (absDy >= SWIPE_CARD_CONFIG.HYSTERESIS_PX && absDy > absDx) {
        gesture.intent = 'vertical';
        if (gesture.wasMidFlightInterrupt) {
          const restTarget =
            this.#openSwipeSessionId === gesture.sessionId ? -SWIPE_CARD_CONFIG.REVEAL_WIDTH : 0;
          this.animateSwipeCardTo(gesture.sessionId, restTarget);
        }
        return;
      }
      gesture.intent = 'horizontal';
      const cardBodyEl = this.#root.querySelector(
        `.session-card-body[data-session-id="${CSS.escape(gesture.sessionId)}"]`
      );
      if (
        cardBodyEl &&
        event.isTrusted !== false &&
        typeof cardBodyEl.setPointerCapture === 'function'
      ) {
        cardBodyEl.setPointerCapture(gesture.pointerId);
      }
      if (
        this.#openSwipeSessionId !== null &&
        this.#openSwipeSessionId !== gesture.sessionId
      ) {
        this.animateSwipeCardTo(this.#openSwipeSessionId, 0);
      }
      for (const otherId of [...this.#swipeMotions.keys()]) {
        if (otherId !== gesture.sessionId) {
          this.animateSwipeCardTo(otherId, 0);
        }
      }
    }

    if (event.cancelable) {
      event.preventDefault();
    }

    const now = this.resolveGestureTimestamp(event);
    gesture.samples.push({ x: clientX, t: now });
    const cutoff = now - SWIPE_CARD_CONFIG.VELOCITY_WINDOW_MS;
    while (gesture.samples.length > 2 && gesture.samples[1].t < cutoff) {
      gesture.samples.shift();
    }

    const effectiveDx =
      absDx <= SWIPE_CARD_CONFIG.HYSTERESIS_PX
        ? 0
        : dx - Math.sign(dx) * SWIPE_CARD_CONFIG.HYSTERESIS_PX;
    const unboundedX = gesture.startOffsetX + effectiveDx;

    if (this.prefersReducedMotion()) {
      gesture.currentX = Math.max(-SWIPE_CARD_CONFIG.REVEAL_WIDTH, Math.min(0, unboundedX));
      return;
    }

    const displayX = this.computeSwipeRubberbandOffset(unboundedX);
    gesture.currentX = displayX;
    this.#swipeMotions.set(gesture.sessionId, {
      currentX: displayX,
      velocity: 0,
      targetX: displayX,
      rafId: null,
      lastFrameTime: null,
    });
    this.applySwipeCardTransformDom(gesture.sessionId, displayX);
  }

  /**
   * ポインタ解除時に離脱速度と運動量投影から露出確定または閉鎖スナップを実行し、`RULE-00500-001` の `00100` 遷移抑止を制御する。
   * 水平スワイプ未発生のタップであっても、開始時に露出中または途中変位中のカードが存在していた場合は閉鎖のみを行い `00100` 遷移を抑止する。
   * @param {PointerEvent} event ポインタ解除イベント
   */
  handleDocumentPointerUp(event) {
    const gesture = this.#activeSwipeGesture;
    if (!gesture) return;
    const pointerId = event.pointerId ?? 1;
    if (pointerId !== gesture.pointerId) return;
    this.#activeSwipeGesture = null;

    const now = this.resolveGestureTimestamp(event);

    if (gesture.intent === 'vertical') {
      this.#suppressOpenClick = {
        sessionId: gesture.sessionId,
        mode: 'closed',
        expiresAt: now + SWIPE_CARD_CONFIG.CLICK_SUPPRESS_TTL_MS,
      };
      return;
    }

    if (gesture.intent === 'pending') {
      if (
        gesture.hadOpenCardAtStart ||
        gesture.wasMidFlightInterrupt ||
        this.#openSwipeSessionId !== null
      ) {
        this.closeAllSwipeSessionCards();
        this.#suppressOpenClick = {
          sessionId: gesture.sessionId,
          mode: 'closed',
          expiresAt: now + SWIPE_CARD_CONFIG.CLICK_SUPPRESS_TTL_MS,
        };
      }
      return;
    }

    const cardBodyEl = this.#root.querySelector(
      `.session-card-body[data-session-id="${CSS.escape(gesture.sessionId)}"]`
    );
    if (
      cardBodyEl &&
      typeof cardBodyEl.hasPointerCapture === 'function' &&
      typeof cardBodyEl.releasePointerCapture === 'function' &&
      cardBodyEl.hasPointerCapture(gesture.pointerId)
    ) {
      cardBodyEl.releasePointerCapture(gesture.pointerId);
    }

    let releaseVelocity = 0;
    const lastSample = gesture.samples[gesture.samples.length - 1];
    if (lastSample && now - lastSample.t <= SWIPE_CARD_CONFIG.VELOCITY_STALE_MS) {
      const endX = Number.isFinite(event.clientX) ? Number(event.clientX) : lastSample.x;
      const cutoff = now - SWIPE_CARD_CONFIG.VELOCITY_WINDOW_MS;
      let anchorSample = gesture.samples[0];
      for (const sample of gesture.samples) {
        if (sample.t >= cutoff) {
          anchorSample = sample;
          break;
        }
        anchorSample = sample;
      }
      const dtMs = now - anchorSample.t;
      if (dtMs > 0) {
        const rawVelocity = ((endX - anchorSample.x) / dtMs) * 1000;
        releaseVelocity = Math.max(
          -SWIPE_CARD_CONFIG.MAX_VELOCITY_PX_PER_SEC,
          Math.min(SWIPE_CARD_CONFIG.MAX_VELOCITY_PX_PER_SEC, rawVelocity)
        );
      }
    }

    const midpoint = -SWIPE_CARD_CONFIG.REVEAL_WIDTH / 2;
    const startedOpen = gesture.startOffsetX <= midpoint;
    const projectedEndpoint = this.projectSwipeEndpoint(gesture.currentX, releaseVelocity);

    let shouldOpen;
    if (startedOpen && gesture.currentX > gesture.startOffsetX && releaseVelocity >= 0) {
      shouldOpen = false;
    } else {
      shouldOpen = projectedEndpoint <= midpoint;
    }

    const targetX = shouldOpen ? -SWIPE_CARD_CONFIG.REVEAL_WIDTH : 0;
    this.animateSwipeCardTo(gesture.sessionId, targetX, {
      initialVelocity: releaseVelocity,
    });
    this.#suppressOpenClick = {
      sessionId: gesture.sessionId,
      mode: shouldOpen ? 'opened' : 'closed',
      expiresAt: now + SWIPE_CARD_CONFIG.CLICK_SUPPRESS_TTL_MS,
    };
  }

  /**
   * ブラウザによる縦スクロール奪取等で `pointercancel` が発生した際にスワイプ追跡を終了し、対象カードを論理静止位置へ復帰させる。
   * キャンセル直後の誤クリック遷移もあわせて抑止する。
   * @param {PointerEvent} event ポインタキャンセルイベント
   */
  handleDocumentPointerCancel(event) {
    const gesture = this.#activeSwipeGesture;
    if (!gesture) return;
    const pointerId = event.pointerId ?? 1;
    if (pointerId !== gesture.pointerId) return;
    this.#activeSwipeGesture = null;

    const now = this.resolveGestureTimestamp(event);
    const restTarget =
      this.#openSwipeSessionId === gesture.sessionId ? -SWIPE_CARD_CONFIG.REVEAL_WIDTH : 0;
    this.animateSwipeCardTo(gesture.sessionId, restTarget);
    this.#suppressOpenClick = {
      sessionId: gesture.sessionId,
      mode: restTarget < 0 ? 'opened' : 'closed',
      expiresAt: now + SWIPE_CARD_CONFIG.CLICK_SUPPRESS_TTL_MS,
    };
  }

  /**
   * 対局セッション削除の共通確認モーダル（`RULE-00100-014`）を開き、承認時に対象対局と関連5ストアを一括削除して `00500` を再描画する。
   * 対局一覧画面 `00500` の横スワイプ `削除` ボタンと `対局設定` モーダル内 `対局を削除` ボタンの双方から呼び出され、キャンセル時は既存データを保持する。
   * @param {string} sessionId 削除対象の対局セッションID
   */
  openConfirmDeleteSessionModal(sessionId) {
    const session = this.#store.sessions().getById(sessionId);
    this.closeAllSwipeSessionCards();
    this.openModal({
      type: 'confirm',
      title: '対局セッションを削除',
      message: `「${session.date()}」の対局とすべての半荘・精算記録を削除します。よろしいですか？`,
      confirmLabel: '対局を削除する',
      danger: true,
      onConfirm: () => {
        this.resetSwipeState();
        this.#store.removeSession(sessionId);
        this.resetInlineDraftForCurrentSession();
        this.setActiveScreen('00500');
        this.showToast('対局セッションを削除しました。');
        this.render();
      },
    });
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
      } else if (action === 'reset-stats-filter') {
        this.#statsFilter = this.createInitialStatsFilter();
        if (this.#activeScreen === '00600') {
          this.#rankingMinGames = 1;
        }
        this.render();
      } else if (action === 'clear-stats-member-search') {
        this.#statsFilter.memberQuery = '';
        const searchInput = this.#root.querySelector('#stats-member-search');
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        this.syncStatsMemberPickerDom();
      } else if (action === 'toggle-stats-participant') {
        const pid = String(target.dataset.playerId ?? '').trim();
        if (!pid) return;
        const idx = this.#statsFilter.participantIds.indexOf(pid);
        if (idx !== -1) {
          this.#statsFilter.participantIds.splice(idx, 1);
        } else {
          this.#store.players().getById(pid);
          this.#statsFilter.participantIds.push(pid);
        }
        this.render();
      } else if (action === 'select-ranking-metric') {
        const nextMetric = String(target.dataset.metric ?? '');
        this.#store.playerRankings({ metric: nextMetric });
        this.#rankingMetric = nextMetric;
        this.render();
      } else if (action === 'open-player-detail') {
        const targetPlayer = this.#store.players().getById(target.dataset.playerId);
        this.#detailPlayerId = targetPlayer.id();
        this.setActiveScreen('00700');
        this.render();
      } else if (action === 'select-trend-metric') {
        const nextMetric = String(target.dataset.metric ?? '');
        if (nextMetric !== 'netProfit' && nextMetric !== 'totalPoints') {
          throw new Error(`未定義の推移グラフ指標区分である: ${nextMetric}`);
        }
        this.#detailTrendMetric = nextMetric;
        this.render();
      } else if (action === 'switch-detail-player') {
        const opponent = this.#store.players().getById(target.dataset.playerId);
        this.#detailPlayerId = opponent.id();
        this.render();
      } else if (action === 'open-session') {
        const sessionId = target.dataset.sessionId;
        if (this.#activeSwipeGesture?.intent === 'horizontal') {
          return;
        }
        if (this.consumeSuppressedOpenClick(sessionId, event)) {
          return;
        }
        if (this.#openSwipeSessionId !== null) {
          this.closeAllSwipeSessionCards();
          return;
        }
        this.#store.selectSession(sessionId);
        this.resetInlineDraftForCurrentSession();
        this.setActiveScreen('00100');
        this.render();
      } else if (action === 'confirm-delete-session') {
        const sessionId = target.dataset.sessionId;
        if (this.#openSwipeSessionId !== sessionId) {
          return;
        }
        this.openConfirmDeleteSessionModal(sessionId);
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
            this.#statsFilter.participantIds = this.#statsFilter.participantIds.filter(
              (pid) => pid !== player.id()
            );
            if (this.#detailPlayerId === player.id()) {
              this.#detailPlayerId = null;
            }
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
            if (this.#statsFilter.ruleId === rule.id()) {
              this.#statsFilter.ruleId = '';
            }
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
            this.resetAllStatsState();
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
            this.resetAllStatsState();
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

      if (action === 'change-stats-period') {
        const nextPeriod = String(target.value ?? '');
        if (!['all', 'thisMonth', 'lastMonth', 'thisYear', 'custom'].includes(nextPeriod)) {
          throw new Error(`未定義の期間区分である: ${nextPeriod}`);
        }
        this.#statsFilter.period = nextPeriod;
        if (nextPeriod !== 'custom') {
          this.#statsFilter.startDateBadInput = false;
          this.#statsFilter.endDateBadInput = false;
        }
        this.render();
      } else if (action === 'change-stats-start-date') {
        this.#statsFilter.startDateBadInput = Boolean(target.validity && target.validity.badInput);
        this.#statsFilter.startDate = String(target.value ?? '').trim();
        this.render();
      } else if (action === 'change-stats-end-date') {
        this.#statsFilter.endDateBadInput = Boolean(target.validity && target.validity.badInput);
        this.#statsFilter.endDate = String(target.value ?? '').trim();
        this.render();
      } else if (action === 'change-stats-rule') {
        const nextRuleId = String(target.value ?? '').trim();
        if (nextRuleId !== '') {
          this.#store.rules().getById(nextRuleId);
        }
        this.#statsFilter.ruleId = nextRuleId;
        this.render();
      } else if (action === 'change-ranking-min-games') {
        const raw = String(target.value ?? '').trim();
        const num = /^\d+$/.test(raw) ? Number(raw) : NaN;
        this.#store.playerRankings({ minGames: num });
        this.#rankingMinGames = num;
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
                this.resetAllStatsState();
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
        this.openConfirmDeleteSessionModal(target.dataset.sessionId);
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
