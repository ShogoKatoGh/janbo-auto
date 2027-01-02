import {
  FreeRule,
  FreeSession,
  GameFormat,
  GameSession,
  HalfGame,
  JanboStore,
  PointAmount,
  PointValue,
  RawScore,
  RuleAdjustment,
  ScoringRule,
} from '../domain/index.js';
import { MahjongTile } from './MahjongTile.js';
import { MahjongHandDiagram } from './MahjongHandDiagram.js';
import { BackupFileExporter } from './BackupFileExporter.js';
import { AppleAuthBridge } from './AppleAuthBridge.js';
import { CloudSyncClient } from './CloudSyncClient.js';
import { SessionRoomConnection } from './SessionRoomConnection.js';
import { PendingMutationQueue } from './PendingMutationQueue.js';
import { QrCodeSvg } from './QrCodeSvg.js';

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

/** @type {ReadonlyArray<{ category: string, condition: string, fu: string, diagrams: ReadonlyArray<MahjongHandDiagram> }>} */
const FU_RULE_ROWS = Object.freeze([
  { category: '基本符', condition: '副底（全員共通）', fu: '+20符', diagrams: Object.freeze([]) },
  { category: 'アガリ方', condition: '門前ロン', fu: '+10符', diagrams: Object.freeze([]) },
  { category: 'アガリ方', condition: 'ツモ（平和ツモ除く）', fu: '+2符', diagrams: Object.freeze([]) },
  {
    category: '待ち',
    condition: '単騎・辺張・嵌張（両面・双碰は0符）',
    fu: '+2符',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ caption: '単騎', notation: '4z +4z' }),
      new MahjongHandDiagram({ caption: '辺張', notation: '1m 2m +3m' }),
      new MahjongHandDiagram({ caption: '嵌張', notation: '4p 6p +5p' }),
    ]),
  },
  {
    category: '雀頭',
    condition: '役牌（三元・場風・自風）',
    fu: '+2符',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ caption: '三元牌', notation: '5z 5z | 6z 6z | 7z 7z' }),
      new MahjongHandDiagram({ caption: '場風・自風', notation: '1z 1z' }),
    ]),
  },
  {
    category: '中張牌(2〜8)',
    condition: '明刻 / 暗刻',
    fu: '+2 / +4符',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ caption: '明刻 (+2符)', notation: '~4p 4p 4p' }),
      new MahjongHandDiagram({ caption: '暗刻 (+4符)', notation: '4p 4p 4p' }),
    ]),
  },
  {
    category: '中張牌(2〜8)',
    condition: '明槓 / 暗槓',
    fu: '+8 / +16符',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ caption: '明槓 (+8符)', notation: '~6s 6s 6s 6s' }),
      new MahjongHandDiagram({ caption: '暗槓 (+16符)', notation: 'back 6s 6s back' }),
    ]),
  },
  {
    category: '么九牌(1・9・字)',
    condition: '明刻 / 暗刻',
    fu: '+4 / +8符',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ caption: '明刻 (+4符)', notation: '~1m 1m 1m' }),
      new MahjongHandDiagram({ caption: '暗刻 (+8符)', notation: '1z 1z 1z' }),
    ]),
  },
  {
    category: '么九牌(1・9・字)',
    condition: '明槓 / 暗槓',
    fu: '+16 / +32符',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ caption: '明槓 (+16符)', notation: '~9p 9p 9p 9p' }),
      new MahjongHandDiagram({ caption: '暗槓 (+32符)', notation: 'back 7z 7z back' }),
    ]),
  },
]);

/** @type {{ title: string, breakdown: string, resultFu: string, diagram: MahjongHandDiagram }} */
const FU_CALC_EXAMPLE = Object.freeze({
  title: '計算例（鳴きツモ和了）',
  breakdown: '副底20 ＋ ツモ2 ＋ 嵌張2 ＋ 中張明刻2 ＋ 么九暗刻8 ＝ 34符',
  resultFu: '40符',
  diagram: new MahjongHandDiagram({
    notation: '2m 3m 4m | 5m 5m | ~7s 7s 7s | 7z 7z 7z | 4p 6p +5p',
  }),
});

/** @type {ReadonlyArray<{ group: '1'|'2'|'36'|'yakuman', name: string, hanLabel: string, desc: string, diagrams: ReadonlyArray<MahjongHandDiagram> }>} */
const YAKU_LIST_ITEMS = Object.freeze([
  { group: '1', name: '立直（リーチ）', hanLabel: '1飜・門前', desc: '門前で聴牌し1,000点供託して宣言', diagrams: Object.freeze([]) },
  { group: '1', name: '一発', hanLabel: '1飜・門前', desc: 'リーチ後、鳴きなしで1巡以内に和了', diagrams: Object.freeze([]) },
  { group: '1', name: '門前清自摸和', hanLabel: '1飜・門前', desc: '門前でツモ和了', diagrams: Object.freeze([]) },
  {
    group: '1',
    name: '平和（ピンフ）',
    hanLabel: '1飜・門前',
    desc: '4順子＋非役牌の雀頭＋両面待ち',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1m 2m 3m | 4p 5p 6p | 6s 7s 8s | 9p 9p | 2s 3s +4s' }),
    ]),
  },
  {
    group: '1',
    name: '一盃口',
    hanLabel: '1飜・門前',
    desc: '同種同数の順子を2組',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2m 3m 4m | 2m 3m 4m | 5p 6p 7p | 6s 7s 8s | 1z 1z' }),
    ]),
  },
  {
    group: '1',
    name: '断么九（タンヤオ）',
    hanLabel: '1飜・鳴き可',
    desc: '2〜8の数牌のみで構成',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2m 3m 4m | 4p 4p 4p | 3s 4s 5s | 6s 6s | ~6p 7p 8p' }),
    ]),
  },
  {
    group: '1',
    name: '役牌',
    hanLabel: '1飜・鳴き可',
    desc: '三元牌・場風・自風の刻子または槓子',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2m 3m 4m | 5p 6p 7p | 3s 4s 5s | 8p 8p | ~7z 7z 7z' }),
    ]),
  },
  { group: '1', name: '嶺上開花', hanLabel: '1飜・鳴き可', desc: '槓の補充牌でツモ和了', diagrams: Object.freeze([]) },
  { group: '1', name: '槍槓', hanLabel: '1飜・鳴き可', desc: '他家の加槓牌でロン和了', diagrams: Object.freeze([]) },
  { group: '1', name: '海底摸月 / 河底撈魚', hanLabel: '1飜・鳴き可', desc: '局の最後のツモ牌・捨て牌で和了', diagrams: Object.freeze([]) },
  { group: '2', name: 'ダブル立直', hanLabel: '2飜・門前', desc: '第1ツモで鳴きなしのままリーチ宣言', diagrams: Object.freeze([]) },
  {
    group: '2',
    name: '七対子（チートイツ）',
    hanLabel: '2飜・門前',
    desc: '異なる7種の対子で構成（固定25符）',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1m 1m | 5m 5m | 2p 2p | 8p 8p | 4s 4s | 1z 1z | 6z 6z' }),
    ]),
  },
  {
    group: '2',
    name: '対々和（トイトイ）',
    hanLabel: '2飜・鳴き可',
    desc: '4面子すべてを刻子または槓子で構成',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2m 2m 2m | 8s 8s 8s | 3z 3z | ~5p 5p 5p | ~9p 9p 9p' }),
    ]),
  },
  {
    group: '2',
    name: '三暗刻',
    hanLabel: '2飜・鳴き可',
    desc: '暗刻または暗槓を3組',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '3m 3m 3m | 6p 6p 6p | 4s 4s 4s | 7s 8s 9s | 2p 2p' }),
    ]),
  },
  {
    group: '2',
    name: '三色同順',
    hanLabel: '2飜・鳴き1飜',
    desc: '萬・筒・索で同じ数字の順子',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2m 3m 4m | 2p 3p 4p | 2s 3s 4s | 7p 8p 9p | 1z 1z' }),
    ]),
  },
  {
    group: '2',
    name: '一気通貫',
    hanLabel: '2飜・鳴き1飜',
    desc: '同種で123・456・789の順子',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1m 2m 3m | 4m 5m 6m | 7m 8m 9m | 3p 4p 5p | 2z 2z' }),
    ]),
  },
  {
    group: '2',
    name: '混全帯么九（チャンタ）',
    hanLabel: '2飜・鳴き1飜',
    desc: '全面子と雀頭に1・9・字牌を含む',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1m 2m 3m | 7p 8p 9p | 1s 1s 1s | 1z 1z 1z | 9m 9m' }),
    ]),
  },
  {
    group: '2',
    name: '三色同刻',
    hanLabel: '2飜・鳴き可',
    desc: '萬・筒・索で同じ数字の刻子',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '7m 7m 7m | 7p 7p 7p | 2s 3s 4s | 9m 9m | ~7s 7s 7s' }),
    ]),
  },
  {
    group: '2',
    name: '三槓子',
    hanLabel: '2飜・鳴き可',
    desc: '槓子を3組',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2m 3m 4m | 8p 8p | back 3p 3p back | ~6s 6s 6s 6s | ~1z 1z 1z 1z' }),
    ]),
  },
  {
    group: '2',
    name: '混老頭',
    hanLabel: '2飜・鳴き可',
    desc: '1・9・字牌のみで構成（対々和か七対子が複合）',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1m 1m 1m | 9p 9p 9p | 2z 2z | ~9s 9s 9s | ~5z 5z 5z' }),
    ]),
  },
  {
    group: '2',
    name: '小三元',
    hanLabel: '2飜・鳴き可',
    desc: '三元牌の2刻子＋1雀頭（役牌2飜と複合）',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2m 3m 4m | 4p 5p 6p | 5z 5z 5z | 6z 6z 6z | 7z 7z' }),
    ]),
  },
  {
    group: '36',
    name: '二盃口',
    hanLabel: '3飜・門前',
    desc: '一盃口を2組',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2m 3m 4m | 2m 3m 4m | 6p 7p 8p | 6p 7p 8p | 3s 3s' }),
    ]),
  },
  {
    group: '36',
    name: '純全帯么九（ジュンチャン）',
    hanLabel: '3飜・鳴き2飜',
    desc: '全面子と雀頭に1・9牌を含む（字牌なし）',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1m 2m 3m | 7m 8m 9m | 1p 1p 1p | 7s 8s 9s | 9s 9s' }),
    ]),
  },
  {
    group: '36',
    name: '混一色（ホンイツ）',
    hanLabel: '3飜・鳴き2飜',
    desc: '1種類の数牌と字牌のみで構成',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1p 2p 3p | 5p 6p 7p | 8p 8p 8p | 1z 1z 1z | 6z 6z' }),
    ]),
  },
  {
    group: '36',
    name: '清一色（チンイツ）',
    hanLabel: '6飜・鳴き5飜',
    desc: '1種類の数牌のみで構成',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1s 2s 3s | 3s 4s 5s | 5s 6s 7s | 8s 8s 8s | 9s 9s' }),
    ]),
  },
  {
    group: 'yakuman',
    name: '国士無双',
    hanLabel: '役満・門前',
    desc: '1・9・字牌13種すべて各1枚＋いずれか1枚',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1m 9m 1p 9p 1s 9s 1z 2z 3z 4z 5z 6z 7z | +7z' }),
    ]),
  },
  {
    group: 'yakuman',
    name: '四暗刻',
    hanLabel: '役満・門前',
    desc: '暗刻または暗槓を4組',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2m 2m 2m | 7m 7m 7m | 5p 5p 5p | 8s 8s 8s | 3z 3z' }),
    ]),
  },
  {
    group: 'yakuman',
    name: '大三元',
    hanLabel: '役満・鳴き可',
    desc: '白・發・中すべての刻子または槓子',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '3m 4m 5m | 2p 2p | 5z 5z 5z | 6z 6z 6z | ~7z 7z 7z' }),
    ]),
  },
  {
    group: 'yakuman',
    name: '字一色',
    hanLabel: '役満・鳴き可',
    desc: '字牌のみで構成',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1z 1z 1z | 2z 2z 2z | 5z 5z 5z | 7z 7z | ~3z 3z 3z' }),
    ]),
  },
  {
    group: 'yakuman',
    name: '小四喜 / 大四喜',
    hanLabel: '役満・鳴き可',
    desc: '風牌の3刻子＋1雀頭 / 4種すべての刻子・槓子',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ caption: '小四喜', notation: '1z 1z 1z | 2z 2z 2z | 3z 3z 3z | 4z 4z | 2m 3m 4m' }),
      new MahjongHandDiagram({ caption: '大四喜', notation: '1z 1z 1z | 2z 2z 2z | 3z 3z 3z | 4z 4z 4z | 5p 5p' }),
    ]),
  },
  {
    group: 'yakuman',
    name: '緑一色',
    hanLabel: '役満・鳴き可',
    desc: '索子の2・3・4・6・8と發のみで構成',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '2s 3s 4s | 2s 3s 4s | 6s 6s 6s | 8s 8s 8s | 6z 6z' }),
    ]),
  },
  {
    group: 'yakuman',
    name: '清老頭',
    hanLabel: '役満・鳴き可',
    desc: '1・9の数牌のみで構成',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1m 1m 1m | 9m 9m 9m | 1p 1p 1p | 1s 1s | ~9s 9s 9s' }),
    ]),
  },
  {
    group: 'yakuman',
    name: '四槓子',
    hanLabel: '役満・鳴き可',
    desc: '槓子を4組',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '5m 5m | back 2m 2m back | ~4p 4p 4p 4p | ~7s 7s 7s 7s | ~1z 1z 1z 1z' }),
    ]),
  },
  {
    group: 'yakuman',
    name: '九蓮宝燈',
    hanLabel: '役満・門前',
    desc: '同色1112345678999＋同色1枚',
    diagrams: Object.freeze([
      new MahjongHandDiagram({ notation: '1m 1m 1m 2m 3m 4m 5m 6m 7m 8m 9m 9m 9m | +5m' }),
    ]),
  },
  { group: 'yakuman', name: '天和 / 地和', hanLabel: '役満・門前', desc: '親の配牌和了 / 子の鳴きなし第1ツモ和了', diagrams: Object.freeze([]) },
]);

/** @type {Readonly<{ title: string, policyHeading: string, policyItems: ReadonlyArray<string>, supportHeading: string, supportDescription: string, supportUrl: string }>} */
const PRIVACY_SUPPORT_GUIDE = Object.freeze({
  title: 'プライバシーポリシー・サポート案内',
  policyHeading: 'データ保存方針・クラウド共有時の取り扱い（プライバシーポリシー）',
  policyItems: Object.freeze([
    '未ログイン時（単一端末完結モードおよび file: 単一HTML実行時）は、プレイヤー台帳・計算ルール・対局記録・集計記録を含むすべてのデータを外部サーバーへ送信せず、当該端末内の保存領域（Web環境ではブラウザのローカルストレージ、iOSアプリ環境ではアプリ専用永続ファイル領域）のみに保存します。',
    '任意ログインによるクラウド共有機能を利用する場合は、アカウント認証・複数端末同期・リアルタイム共同入力・対局共有（閲覧共有・ゲスト枠参加）のため、メールアドレス（Apple 非公開リレーメール含む）・ユーザーID・表示名・フレンドコードおよび同期対象の対局データ（プレイヤー・計算ルール・対局・半荘・集計記録）をクラウド基盤（Cloudflare）へ送信・保存します。初回ログイン時の端末データアップロードは確認画面で選択した場合に限り実行します。',
    '広告配信・行動追跡（トラッキング）は行わず、クラウド機能の提供に必要な範囲に限り外部サービス（Cloudflare・Resend・Apple）を利用します。URL・QRコードによる対局共有は公開ONにした単一対局のみ閲覧専用（許可時はゲスト枠参加可）で表示し、公開OFF・URL再発行・対局削除により旧URLを即時無効化します。',
    'JSONバックアップファイルの出力またはOS標準共有シートの起動は利用者が明示的に操作したときにのみ実行されます。アカウントおよびクラウド保存データは「アカウント」タブのアカウント削除からいつでも4段階手順で削除でき、Apple 連携トークンの失効と単独対局・個人情報の即時削除を行います（他者参加の共有対局は参加時点表示名のみの退会済み枠へ変換します）。',
  ]),
  supportHeading: 'サポート・お問い合わせ連絡先',
  supportDescription: '不具合の報告やご質問は、以下のサポート窓口（GitHub Issues）にて受け付けています。',
  supportUrl: 'https://github.com/ShogoKatoGh/janbo-auto/issues',
});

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
 * 雀卓の2階層画面（対局一覧・通算成績・対戦相手別成績・1日の対局・設定）と共通モーダル・トーストを統括する単独完結UIクラスである。
 * ドメインモデルへ全計算と検証を委譲し、帳簿調シンプルUI・初回自分登録・外部依存ゼロの単月合計P/累積合計P複合SVGグラフ・固定高さアプリ内数値キーパッドによるポップアップ入力を提供する。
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
  /** @type {{ isNativePlatform?: Function, Plugins?: object, nativePromise?: Function }|null} */
  #capacitor;
  /** @type {BackupFileExporter} */
  #backupExporter;
  /** @type {{ title?: string, policyHeading?: string, policyItems?: ReadonlyArray<string>, supportHeading?: string, supportDescription?: string, supportUrl?: string }|null} */
  #privacySupportGuide;
  /** @type {Promise<any>|null} */
  #lastExportPromise;
  /** @type {{ protocol?: string, reload?: Function }|null} */
  #location;
  /** @type {{ onLine?: boolean, serviceWorker?: { controller?: unknown, register?: Function, addEventListener?: Function } }|null} */
  #navigator;
  /** @type {boolean} */
  #swMessageBound;
  /** @type {boolean} */
  #pwaLifecycleBound;
  /** @type {boolean} */
  #hadInitialSwController;
  /** @type {boolean} */
  #pendingPwaReload;
  /** @type {boolean} */
  #reloadingForPwaUpdate;
  /** @type {{ update?: Function, installing?: unknown, waiting?: unknown, active?: unknown }|null} */
  #pwaRegistration;
  /** @type {Promise<{ status: 'registered'|'skipped-native'|'skipped-protocol'|'unsupported'|'failed', registration?: unknown, error?: Error }>|null} */
  #pwaReadyPromise;
  /** @type {Promise<{ status: 'updated'|'skipped-offline'|'skipped-unregistered'|'failed', error?: Error }>|null} */
  #lastPwaUpdatePromise;
  /** @type {JanboStore} */
  #store;
  /** @type {'00500'|'00600'|'00700'|'00100'|'00200'|'00400'} */
  #activeScreen;
  /** @type {'players'|'rules'|'data'|'account'} */
  #activeLedgerTab;
  /** @type {CloudSyncClient} */
  #cloudClient;
  /** @type {SessionRoomConnection} */
  #sessionRoomConnection;
  /** @type {boolean} */
  #hasCustomWebSocketFactory;
  /** @type {string|null} */
  #roomConnectBlockedSessionId;
  /** @type {Promise<any>|null} */
  #lastRoomConnectPromise;
  /** @type {Map<string, string>} */
  #publicShareUrls;
  /** @type {PendingMutationQueue} */
  #pendingMutationQueue;
  /** @type {{ email: string, challengeId: string|null, expiresAt: string|null }} */
  #accountOtpLoginState;
  /** @type {{ email: string, challengeId: string|null, expiresAt: string|null }} */
  #accountOtpLinkState;
  /** @type {string|null} */
  #accountDisplayNameDraft;
  /** @type {boolean} */
  #pendingCloudInitialSync;
  /** @type {{ guestCount: number, ruleCount: number, sessionCount: number }|null} */
  #pendingCloudSyncSummary;
  /** @type {string} */
  #friendSearchQuery;
  /** @type {object|null} */
  #friendSearchResult;
  /** @type {{ claimId: string, guestPlayerName: string, ownerDisplayName: string, message: string, conflictSessions: Array<object> }|null} */
  #guestClaimConflictState;
  /**
   * @type {{
   *   token: string,
   *   store: JanboStore,
   *   sessionId: string,
   *   publicShare: { publicEnabled: true, guestJoinEnabled: boolean, expiresDatetime: string|null },
   *   claimableGuestSlots: Array<{ slotNo: number, displayName: string }>,
   *   returnScreen: '00500'|'00600'|'00700'|'00100'|'00200'|'00400',
   *   returnLedgerTab: 'players'|'rules'|'data'|'account'
   * }|null}
   */
  #readOnlyShareState;
  /** @type {string|null} */
  #pendingShareToken;
  /** @type {boolean} */
  #pendingShareClaimAfterLogin;
  /** @type {number} */
  #autoRefreshCooldownMs;
  /** @type {Promise<any>|null} */
  #autoRefreshPromise;
  /** @type {Promise<any>|null} */
  #lastAutoRefreshPromise;
  /** @type {Promise<any>|null} */
  #lastCloudActionPromise;
  /** @type {Promise<any>|null} */
  #lastSyncFlushPromise;
  /** @type {Promise<any>|null} */
  #cloudRestorePromise;
  /** @type {boolean} */
  #isRestoringCloudSession;
  /** @type {boolean} */
  #onlineSyncBound;
  /** @type {boolean} */
  #nativeAppUrlBound;
  /** @type {{ remove?: Function }|Promise<{ remove?: Function }>|null} */
  #nativeAppUrlListenerHandle;
  /** @type {{ remove?: Function }|Promise<{ remove?: Function }>|null} */
  #nativeAppStateListenerHandle;
  /** @type {Promise<any>|null} */
  #nativeLaunchUrlPromise;
  /** @type {Promise<any>|null} */
  #lastNativeAppUrlPromise;
  /** @type {() => Date|string} */
  #referenceDateResolver;
  /**
   * @type {{
   *   memberQuery: string,
   *   period: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate: string,
   *   endDate: string,
   *   gameFormat: 'all'|'FOUR_PLAYER'|'THREE_PLAYER',
   *   ruleId: string,
   *   selfOnly: boolean,
   *   startDateBadInput: boolean,
   *   endDateBadInput: boolean
   * }}
   */
  #sessionListFilter;
  /** @type {'FOUR_PLAYER'|'THREE_PLAYER'} */
  #activeRuleFormat;
  /** @type {'FOUR_PLAYER'|'THREE_PLAYER'} */
  #statsGameFormat;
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
  /** @type {'set'|'free'} */
  #activeSessionKind;
  /** @type {4|3} */
  #statsFreeTableSize;
  /** @type {string|null} */
  #careerPlayerId;
  /** @type {'yearly'|'monthly'|null} */
  #careerTrendGranularity;
  /** @type {string|null} */
  #careerTrendYear;
  /** @type {string|null} */
  #careerTrendSelectedKey;
  /** @type {boolean} */
  #fourPlayerStatsOpen;
  /** @type {number|null} */
  #lockedScrollY;
  /** @type {string|null} */
  #bootError;
  /** @type {string|null} */
  #inlineBannerError;
  /** @type {string|null} */
  #inlineBannerNotice;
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
  /** @type {{ sessionId: string, activeField: 'rate'|'chip-price', draftRate: string, draftChipPrice: string }|null} */
  #unitPriceKeypad;
  /** @type {{ sessionId: string, activePlayerId: string, draftByPlayerId: Record<string, string> }|null} */
  #feePaidKeypad;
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
   *   capacitor?: { isNativePlatform?: Function, Plugins?: object, nativePromise?: Function }|null,
   *   backupExporter?: BackupFileExporter|null,
   *   privacySupportGuide?: object|null,
   *   cloudClient?: CloudSyncClient|null,
   *   pendingMutationQueue?: PendingMutationQueue|null,
   *   cloudApiBaseUrl?: string,
   *   cloudTokenStorage?: { getItem: Function, setItem: Function, removeItem?: Function }|null,
   *   cloudQueueStorage?: { getItem: Function, setItem: Function, removeItem?: Function }|null,
   *   fetch?: Function|null,
   *   webSocketFactory?: ((url: string) => any)|null,
   *   heartbeatIntervalMs?: number,
   *   reconnectBaseDelayMs?: number,
   *   reconnectMaxDelayMs?: number,
   *   mutationTimeoutMs?: number,
   *   setTimeoutFn?: Function,
   *   clearTimeoutFn?: Function,
   *   setIntervalFn?: Function,
   *   clearIntervalFn?: Function,
   *   appleAuthProvider?: (() => Promise<{ idToken: string, authorizationCode: string, displayName?: string|null }>)|null,
   *   deviceName?: string,
   *   autoRefreshCooldownMs?: number,
   *   location?: { protocol?: string, pathname?: string, search?: string, origin?: string, reload?: Function }|null,
   *   navigator?: { onLine?: boolean, serviceWorker?: { controller?: unknown, register?: Function, addEventListener?: Function } }|null,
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
    this.#capacitor =
      options.capacitor !== undefined
        ? options.capacitor
        : typeof globalThis !== 'undefined' && globalThis.Capacitor
          ? globalThis.Capacitor
          : null;
    this.#backupExporter =
      options.backupExporter ?? new BackupFileExporter({ capacitor: this.#capacitor });
    this.#privacySupportGuide =
      options.privacySupportGuide !== undefined
        ? options.privacySupportGuide
        : PRIVACY_SUPPORT_GUIDE;
    this.#lastExportPromise = null;
    if (this.#storage && typeof this.#storage.setWriteErrorHandler === 'function') {
      this.#storage.setWriteErrorHandler((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.notifyStorageWriteError(msg);
      });
    }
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
    this.#pwaLifecycleBound = false;
    this.#hadInitialSwController = false;
    this.#pendingPwaReload = false;
    this.#reloadingForPwaUpdate = false;
    this.#pwaRegistration = null;
    this.#pwaReadyPromise = null;
    this.#lastPwaUpdatePromise = null;
    this.#store = new JanboStore({ storage: this.#storage });
    this.#activeScreen = '00500';
    this.#activeLedgerTab = 'players';
    let resolvedCloudTokenStorage = null;
    if (options.cloudTokenStorage !== undefined) {
      resolvedCloudTokenStorage = options.cloudTokenStorage;
    } else if (
      this.#storage &&
      typeof this.#storage.storageKey !== 'function' &&
      typeof this.#storage.getItem === 'function' &&
      typeof this.#storage.setItem === 'function'
    ) {
      resolvedCloudTokenStorage = this.#storage;
    } else if (typeof window !== 'undefined' && window.localStorage) {
      resolvedCloudTokenStorage = window.localStorage;
    }
    const resolvedAppleAuthProvider =
      options.appleAuthProvider !== undefined
        ? options.appleAuthProvider
        : new AppleAuthBridge({ capacitor: this.#capacitor }).toProviderFunction();
    this.#cloudClient =
      options.cloudClient instanceof CloudSyncClient
        ? options.cloudClient
        : new CloudSyncClient({
            apiBaseUrl: options.cloudApiBaseUrl ?? '',
            fetch: options.fetch,
            tokenStorage: resolvedCloudTokenStorage,
            location: this.#location,
            appleAuthProvider: resolvedAppleAuthProvider,
            deviceName:
              options.deviceName ??
              (this.isNativePlatform() ? 'iOS App' : 'Web Browser'),
          });
    const resolvedCloudQueueStorage =
      options.cloudQueueStorage !== undefined
        ? options.cloudQueueStorage
        : resolvedCloudTokenStorage;
    this.#pendingMutationQueue =
      options.pendingMutationQueue instanceof PendingMutationQueue
        ? options.pendingMutationQueue
        : new PendingMutationQueue({
            storage: this.#cloudClient.isFileProtocol() ? null : resolvedCloudQueueStorage,
          });
    this.#hasCustomWebSocketFactory = typeof options.webSocketFactory === 'function';
    const roomOptions = {
      cloudClient: this.#cloudClient,
      handlers: {
        onSnapshot: (event) => this.handleRoomSnapshot(event),
        onSessionUpdated: (event) => this.handleRoomSessionUpdated(event),
        onPresence: (event) => this.handleRoomPresence(event),
        onSessionDeleted: (event) => this.handleRoomSessionDeleted(event),
        onError: (err) => this.handleRoomError(err),
        onStateChange: (event) => this.handleRoomStateChange(event),
      },
    };
    if (options.webSocketFactory !== undefined && options.webSocketFactory !== null) {
      roomOptions.webSocketFactory = options.webSocketFactory;
    }
    if (options.heartbeatIntervalMs !== undefined) {
      roomOptions.heartbeatIntervalMs = options.heartbeatIntervalMs;
    }
    if (options.reconnectBaseDelayMs !== undefined) {
      roomOptions.reconnectBaseDelayMs = options.reconnectBaseDelayMs;
    }
    if (options.reconnectMaxDelayMs !== undefined) {
      roomOptions.reconnectMaxDelayMs = options.reconnectMaxDelayMs;
    }
    if (options.mutationTimeoutMs !== undefined) {
      roomOptions.mutationTimeoutMs = options.mutationTimeoutMs;
    }
    if (options.setTimeoutFn !== undefined) {
      roomOptions.setTimeoutFn = options.setTimeoutFn;
    }
    if (options.clearTimeoutFn !== undefined) {
      roomOptions.clearTimeoutFn = options.clearTimeoutFn;
    }
    if (options.setIntervalFn !== undefined) {
      roomOptions.setIntervalFn = options.setIntervalFn;
    }
    if (options.clearIntervalFn !== undefined) {
      roomOptions.clearIntervalFn = options.clearIntervalFn;
    }
    this.#sessionRoomConnection = new SessionRoomConnection(roomOptions);
    this.#roomConnectBlockedSessionId = null;
    this.#lastRoomConnectPromise = null;
    this.#publicShareUrls = new Map();
    this.#accountOtpLoginState = { email: '', challengeId: null, expiresAt: null };
    this.#accountOtpLinkState = { email: '', challengeId: null, expiresAt: null };
    this.#accountDisplayNameDraft = null;
    this.#pendingCloudInitialSync = false;
    this.#pendingCloudSyncSummary = null;
    const autoRefreshCooldownMs =
      options.autoRefreshCooldownMs !== undefined ? options.autoRefreshCooldownMs : 15_000;
    if (
      typeof autoRefreshCooldownMs !== 'number' ||
      !Number.isFinite(autoRefreshCooldownMs) ||
      autoRefreshCooldownMs < 0
    ) {
      throw new Error(
        `autoRefreshCooldownMs は 0 以上の有限数値である必要がある: ${String(autoRefreshCooldownMs)}`
      );
    }
    this.#friendSearchQuery = '';
    this.#friendSearchResult = null;
    this.#guestClaimConflictState = null;
    this.#readOnlyShareState = null;
    this.#pendingShareToken = null;
    this.#pendingShareClaimAfterLogin = false;
    this.#autoRefreshCooldownMs = autoRefreshCooldownMs;
    this.#autoRefreshPromise = null;
    this.#lastAutoRefreshPromise = null;
    this.#lastCloudActionPromise = null;
    this.#lastSyncFlushPromise = null;
    this.#cloudRestorePromise = null;
    this.#isRestoringCloudSession = false;
    this.#onlineSyncBound = false;
    this.#nativeAppUrlBound = false;
    this.#nativeAppUrlListenerHandle = null;
    this.#nativeAppStateListenerHandle = null;
    this.#nativeLaunchUrlPromise = null;
    this.#lastNativeAppUrlPromise = null;
    this.#referenceDateResolver =
      typeof options.referenceDate === 'function'
        ? options.referenceDate
        : options.referenceDate !== undefined
          ? () => options.referenceDate
          : () => new Date();
    this.#sessionListFilter = this.createInitialSessionListFilter();
    this.#activeRuleFormat = GameFormat.FOUR_PLAYER.code();
    this.#statsGameFormat = GameFormat.FOUR_PLAYER.code();
    this.#statsFreeTableSize = 4;
    this.#activeSessionKind = 'set';
    this.#statsFilter = this.createInitialStatsFilter();
    this.#careerPlayerId = null;
    this.#careerTrendGranularity = null;
    this.#careerTrendYear = null;
    this.#careerTrendSelectedKey = null;
    this.#fourPlayerStatsOpen = true;
    this.#lockedScrollY = null;
    this.#bootError = null;
    this.#inlineBannerError = null;
    this.#inlineBannerNotice = null;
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
    this.#unitPriceKeypad = null;
    this.#feePaidKeypad = null;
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
    this.bindOnlineSyncListener();
    try {
      this.#store.load();
      this.#bootError = null;
      this.resetInlineDraftForCurrentSession();
    } catch (err) {
      this.#bootError = err instanceof Error ? err.message : String(err);
    }
    const bootShareToken =
      this.#bootError === null && this.#cloudClient.isCloudAvailable()
        ? this.extractPublicShareTokenFromLocation()
        : null;
    if (bootShareToken !== null) {
      this.#pendingShareToken = bootShareToken;
    } else {
      this.prepareInitialSelfModalIfEmpty();
    }
    const shouldRestoreCloudSession =
      this.#bootError === null &&
      this.#cloudClient.isCloudAvailable() &&
      this.#cloudClient.hasStoredRefreshToken();
    if (shouldRestoreCloudSession) {
      this.#isRestoringCloudSession = true;
    }
    this.render();
    this.#pwaReadyPromise = this.registerPwaServiceWorker();
    if (shouldRestoreCloudSession) {
      this.#cloudRestorePromise = this.restoreCloudSessionOnBoot();
    } else if (bootShareToken !== null) {
      void this.openPublicShareByToken(bootShareToken);
    }
    if (
      this.#bootError === null &&
      this.#cloudClient.isCloudAvailable() &&
      this.isNativePlatform()
    ) {
      this.bindNativeAppUrlListener();
    }
  }

  /**
   * クラウド同期通信クライアントインスタンスを返す。
   * 認証状態や承認待ち件数の参照・テスト検証に用いる。
   * @returns {CloudSyncClient} クラウド同期クライアント
   */
  cloudClient() {
    return this.#cloudClient;
  }

  /**
   * オフライン未送信変更コマンドキューインスタンスを返す。
   * 未同期件数・競合状態・FIFO 永続化状態の参照およびテスト検証に用いる。
   * @returns {PendingMutationQueue} 未送信同期キュー
   */
  pendingMutationQueue() {
    return this.#pendingMutationQueue;
  }

  /**
   * 共有対局リアルタイム同期 WebSocket 接続管理インスタンスを返す。
   * 接続状態・オンライン参加人数の参照およびテスト検証に用いる。
   * @returns {SessionRoomConnection} リアルタイム同期接続クライアント
   */
  sessionRoomConnection() {
    return this.#sessionRoomConnection;
  }

  /**
   * 直近の非同期クラウド操作（認証・連携・更新・同期・ログアウト・アカウント削除）の完了 Promise を返す。
   * @returns {Promise<any>|null} 直近のクラウド操作 Promise
   */
  lastCloudActionResult() {
    return this.#lastCloudActionPromise;
  }

  /**
   * 直近の未送信キュー再接続同期（`flushPendingMutations`）の完了 Promise を返す。
   * @returns {Promise<any>|null} 直近の同期フラッシュ Promise
   */
  lastSyncFlushResult() {
    return this.#lastSyncFlushPromise;
  }

  /**
   * 直近の共有対局 WebSocket 接続開始（`SessionRoomConnection.connect`）の完了 Promise を返す。
   * @returns {Promise<any>|null} 直近の接続開始 Promise
   */
  lastRoomConnectResult() {
    return this.#lastRoomConnectPromise;
  }

  /**
   * 起動時の保管済みリフレッシュトークン復元処理の完了 Promise を返す。
   * @returns {Promise<any>|null} セッション復元 Promise
   */
  cloudRestoreResult() {
    return this.#cloudRestorePromise;
  }

  /**
   * ネイティブ起動時の Universal Links（`App.getLaunchUrl`）処理の完了 Promise を返す。
   * @returns {Promise<any>|null} 起動URL処理 Promise
   */
  nativeLaunchUrlResult() {
    return this.#nativeLaunchUrlPromise;
  }

  /**
   * 直近のネイティブ `appUrlOpen` イベント処理の完了 Promise を返す。
   * @returns {Promise<any>|null} 直近の appUrlOpen 処理 Promise
   */
  lastNativeAppUrlResult() {
    return this.#lastNativeAppUrlPromise;
  }

  /**
   * 直近のイベント駆動自動再取得（`refreshCloudStateIfStale`）の完了 Promise を返す。
   * @returns {Promise<any>|null} 直近の自動再取得 Promise
   */
  lastAutoRefreshResult() {
    return this.#lastAutoRefreshPromise;
  }

  /**
   * 現在アプリ内閲覧専用モード（共有 URL 閲覧中）であるかを判定する。
   * @returns {boolean} 閲覧専用モードであれば `true`
   */
  isReadOnlyShareMode() {
    return this.#readOnlyShareState !== null;
  }

  /**
   * 現在 1日の対局画面（`00100`・`00200`）で表示中の対象がフリー対局であるかを返す。
   * 閲覧専用共有モード時は常に `false` とする（フリー雀荘モードは共有URL対象外）。
   * @returns {boolean} フリー対局表示中であれば `true`
   */
  isViewingFreeSession() {
    return (
      !this.isReadOnlyShareMode() &&
      this.#activeSessionKind === 'free' &&
      this.#store.currentFreeSession() !== null
    );
  }

  /**
   * 現在表示中のフリー対局セッションを返す（セット対局表示中または未選択時は `null`）。
   * @returns {import('../domain/FreeSession.js').FreeSession|null} 表示中のフリー対局セッション
   */
  activeFreeSession() {
    return this.isViewingFreeSession() ? this.#store.currentFreeSession() : null;
  }

  /**
   * 1日の対局画面（`00100`・`00200`）に表示可能な対局（セットまたはフリー）が選択されているかを返す。
   * @returns {boolean} 表示対象対局が存在すれば `true`
   */
  hasActiveSessionForView() {
    if (this.isReadOnlyShareMode()) {
      return this.activeDisplayStore().currentSession() !== null;
    }
    if (this.#activeSessionKind === 'free') {
      return this.#store.currentFreeSession() !== null;
    }
    return this.#store.currentSession() !== null;
  }

  /**
   * 現在の対局画面（`00100`・`00200`）で描画対象となる `JanboStore` を返す。
   * 閲覧専用モード時はローカル永続ストアを汚染しないメモリ上の一時ストアを返し、通常時は端末内ローカルストアを返す。
   * @returns {JanboStore} 表示用 `JanboStore`
   */
  activeDisplayStore() {
    return this.#readOnlyShareState !== null ? this.#readOnlyShareState.store : this.#store;
  }

  /**
   * アプリ内閲覧専用モードを終了し、元の画面（未設定時は対局一覧 `00500`）へ復帰する。
   * @param {{ targetScreen?: '00500'|'00600'|'00700'|'00100'|'00200'|'00400', ledgerTab?: 'players'|'rules'|'data'|'account', skipRender?: boolean }} [options] 終了オプション
   */
  exitReadOnlyShareMode(options = {}) {
    if (this.#readOnlyShareState === null) {
      return;
    }
    const { returnScreen, returnLedgerTab } = this.#readOnlyShareState;
    this.#readOnlyShareState = null;
    if (this.#activeModal !== null) {
      this.closeModal({ deferPwaReload: true, closeAll: true, force: true });
    }
    let nextScreen = options.targetScreen ?? returnScreen ?? '00500';
    if (
      (nextScreen === '00100' || nextScreen === '00200') &&
      this.#store.currentSession() === null
    ) {
      nextScreen = '00500';
    }
    const screenOptions =
      nextScreen === '00400'
        ? { ledgerTab: options.ledgerTab ?? returnLedgerTab ?? 'players' }
        : {};
    this.setActiveScreen(nextScreen, screenOptions);
    if (nextScreen === '00500') {
      this.prepareInitialSelfModalIfEmpty();
    }
    if (!options.skipRender) {
      this.render();
    }
  }

  /**
   * Universal Links 処理中の障害を握り潰さずエラーバナーおよびトーストへ明示通知する。
   * @param {unknown} err 発生した例外
   * @param {string} prefix エラーメッセージ接頭辞
   * @returns {{ handled: false, token: null, error: Error }} 失敗結果
   */
  reportNativeAppUrlError(err, prefix) {
    const error = err instanceof Error ? err : new Error(String(err));
    this.#inlineBannerError = `${prefix}: ${error.message}`;
    this.showToast(this.#inlineBannerError, { isError: true });
    this.render({ skipModal: true });
    return { handled: false, token: null, error };
  }

  /**
   * 任意の URL 文字列（`/s/<publicToken>` パスまたは `?share=<publicToken>` クエリ）から対局共有トークンを抽出する（`RULE-CLD-012`・`RULE-00900-001`）。
   * 共有 URL に該当しない場合は `null` を返す（旧 `/invite/` は非対応）。
   * @param {unknown} rawUrl 受信 URL 文字列
   * @returns {string|null} 抽出された公開共有トークンまたは `null`
   */
  extractPublicShareTokenFromUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
      return null;
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl.trim());
    } catch {
      return null;
    }
    const pathMatch = parsedUrl.pathname.match(/(?:^|\/)s\/([^/?#]+)/);
    if (pathMatch && pathMatch[1]) {
      try {
        const decoded = decodeURIComponent(pathMatch[1]).trim();
        if (decoded.length > 0) {
          return decoded;
        }
      } catch {
        return null;
      }
    }
    const fromQuery = String(parsedUrl.searchParams.get('share') ?? '').trim();
    return fromQuery.length > 0 ? fromQuery : null;
  }

  /**
   * Capacitor Universal Links（`appUrlOpen`・`getLaunchUrl`）で受信した URL を解釈し、共有 URL であれば `openPublicShareByToken` へ一本化して起動する。
   * @param {unknown} rawUrl 受信 URL 文字列
   * @returns {Promise<{ handled: boolean, token: string|null }>} 処理結果
   */
  async handleIncomingAppUrl(rawUrl) {
    if (this.#bootError !== null || !this.#cloudClient.isCloudAvailable()) {
      return { handled: false, token: null };
    }
    const token = this.extractPublicShareTokenFromUrl(rawUrl);
    if (token === null) {
      return { handled: false, token: null };
    }
    if (this.#readOnlyShareState !== null && this.#readOnlyShareState.token === token) {
      return { handled: true, token };
    }
    this.#pendingShareToken = token;
    if (this.#cloudRestorePromise !== null && !this.#cloudClient.isAuthenticated()) {
      await this.#cloudRestorePromise;
    }
    if (this.#pendingCloudInitialSync) {
      return { handled: true, token };
    }
    await this.openPublicShareByToken(token);
    return { handled: true, token };
  }

  /**
   * Capacitor `@capacitor/app` プラグインの `appUrlOpen`・`appStateChange` リスナ登録および起動 URL（`getLaunchUrl`）確認を1回のみ実行する。
   */
  bindNativeAppUrlListener() {
    if (this.#nativeAppUrlBound) {
      return;
    }
    const appPlugin = this.#capacitor?.Plugins?.App;
    if (!appPlugin || typeof appPlugin !== 'object') {
      return;
    }
    this.#nativeAppUrlBound = true;
    if (typeof appPlugin.addListener === 'function') {
      this.#nativeAppUrlListenerHandle = appPlugin.addListener('appUrlOpen', (event) => {
        this.#lastNativeAppUrlPromise = this.handleIncomingAppUrl(event?.url).catch((err) =>
          this.reportNativeAppUrlError(err, '共有URLの処理に失敗しました')
        );
      });
      this.#nativeAppStateListenerHandle = appPlugin.addListener('appStateChange', (state) => {
        if (state && state.isActive === true) {
          this.#roomConnectBlockedSessionId = null;
          this.syncSessionRoomConnection();
          void this.refreshCloudStateIfStale();
        } else if (state && state.isActive === false) {
          if (
            this.#sessionRoomConnection.activeSessionId() !== null ||
            this.#sessionRoomConnection.connectionState() !== 'disconnected'
          ) {
            this.#sessionRoomConnection.disconnect();
          }
        }
      });
    }
    if (typeof appPlugin.getLaunchUrl === 'function') {
      this.#nativeLaunchUrlPromise = Promise.resolve()
        .then(() => appPlugin.getLaunchUrl())
        .then((launchInfo) => {
          if (launchInfo && typeof launchInfo.url === 'string' && launchInfo.url.trim().length > 0) {
            return this.handleIncomingAppUrl(launchInfo.url);
          }
          return { handled: false, token: null };
        })
        .catch((err) => this.reportNativeAppUrlError(err, '起動URLの取得に失敗しました'));
    }
  }

  /**
   * 登録済みの Capacitor `appUrlOpen` および `appStateChange` リスナを解除する。
   * @returns {Promise<void>} 解除完了 Promise
   */
  async unbindNativeAppUrlListener() {
    const urlHandle = this.#nativeAppUrlListenerHandle;
    const stateHandle = this.#nativeAppStateListenerHandle;
    this.#nativeAppUrlListenerHandle = null;
    this.#nativeAppStateListenerHandle = null;
    this.#nativeAppUrlBound = false;
    for (const handleOrPromise of [urlHandle, stateHandle]) {
      if (!handleOrPromise) continue;
      const resolved = await Promise.resolve(handleOrPromise);
      if (resolved && typeof resolved.remove === 'function') {
        await Promise.resolve(resolved.remove());
      }
    }
  }

  /**
   * クラウド同期（台帳・対局 CRUD・キュー送信・招待）を実行可能なログイン済みかつ初回統合完了状態かを判定する。
   * @returns {boolean} クラウド同期有効状態であれば `true`
   */
  isCloudSyncActive() {
    return (
      this.#cloudClient.isCloudAvailable() &&
      this.#cloudClient.isAuthenticated() &&
      !this.#pendingCloudInitialSync
    );
  }

  /**
   * 起動時のクラウドセッション復元（保管済み Refresh Token による再認証・初期同期）が進行中かを判定する。
   * ページ再読み込み直後にログイン済み端末のクラウド操作ボタンが一時的に消失するちらつきを防ぐために用いる。
   * @returns {boolean} セッション復元中であれば `true`
   */
  isCloudSessionRestoring() {
    return (
      this.#isRestoringCloudSession &&
      this.#cloudClient.isCloudAvailable() &&
      this.#cloudClient.hasStoredRefreshToken() &&
      !this.#pendingCloudInitialSync
    );
  }

  /**
   * ブラウザまたはテスト環境がオンライン状態かを判定する。
   * `navigator.onLine === false` のときのみオフラインとみなす。
   * @returns {boolean} オンラインであれば `true`
   */
  isNavigatorOnline() {
    return this.#navigator?.onLine !== false;
  }

  /**
   * 実行ロケーション（`/s/<publicToken>` パスまたは `?share=<publicToken>` クエリ）から公開共有トークンを抽出する。
   * 該当しない場合は `null` を返す。
   * @returns {string|null} 抽出された公開共有トークンまたは `null`
   */
  extractPublicShareTokenFromLocation() {
    if (!this.#location || typeof this.#location !== 'object') {
      return null;
    }
    const pathname = typeof this.#location.pathname === 'string' ? this.#location.pathname : '';
    const search = typeof this.#location.search === 'string' ? this.#location.search : '';
    if (pathname.length === 0 && search.length === 0) {
      return null;
    }
    const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
    const normalizedSearch =
      search.length === 0 ? '' : search.startsWith('?') ? search : `?${search}`;
    return this.extractPublicShareTokenFromUrl(`https://local.invalid${normalizedPath}${normalizedSearch}`);
  }

  /**
   * 利用者が入力した共有 URL（`/s/<publicToken>`・`?share=<publicToken>`）または平文トークン文字列から公開共有トークンを抽出する。
   * 空文字・旧 `/invite/` URL・不正入力時は暗黙補完せず明示エラーを送出する。
   * @param {string} rawInput 共有 URL またはトークン文字列
   * @returns {string} 抽出された公開共有トークン
   */
  extractPublicShareTokenFromInput(rawInput) {
    const trimmed = String(rawInput ?? '').trim();
    if (trimmed.length === 0) {
      throw new Error('共有 URL または共有トークンを入力してください。');
    }
    if (/^https?:\/\//i.test(trimmed)) {
      const extracted = this.extractPublicShareTokenFromUrl(trimmed);
      if (extracted === null) {
        throw new Error('有効な対局共有 URL（/s/... または ?share=...）または共有トークンを入力してください。');
      }
      return extracted;
    }
    const pathMatch = trimmed.match(/(?:^|\/)s\/([^/?#\s]+)/);
    if (pathMatch && pathMatch[1]) {
      let decoded;
      try {
        decoded = decodeURIComponent(pathMatch[1]).trim();
      } catch {
        throw new Error('共有 URL の形式が不正です。');
      }
      if (decoded.length > 0) {
        return decoded;
      }
    }
    const queryMatch = trimmed.match(/(?:^|[?&])share=([^&#\s]+)/);
    if (queryMatch && queryMatch[1]) {
      let decoded;
      try {
        decoded = decodeURIComponent(queryMatch[1]).trim();
      } catch {
        throw new Error('共有 URL の形式が不正です。');
      }
      if (decoded.length > 0) {
        return decoded;
      }
    }
    if (/[\s/?#:&=]/.test(trimmed)) {
      throw new Error('共有 URL または共有トークンの形式が不正です。');
    }
    return trimmed;
  }

  /**
   * ISO 8601 UTC 日時文字列を画面表示用の `YYYY/MM/DD HH:MM` 形式へ整形して返す。
   * 不正な日時文字列が渡された場合は暗黙補完せず明示エラーを送出する。
   * @param {string} isoString ISO 日時文字列
   * @returns {string} 整形済み日時文字列
   */
  formatDateTimeLabel(isoString) {
    if (typeof isoString !== 'string' || Number.isNaN(Date.parse(isoString))) {
      throw new Error(`日時形式が不正である: ${String(isoString)}`);
    }
    const dt = new Date(isoString);
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    const hh = String(dt.getHours()).padStart(2, '0');
    const mi = String(dt.getMinutes()).padStart(2, '0');
    return `${yyyy}/${mm}/${dd} ${hh}:${mi}`;
  }

  /**
   * 対局更新コマンド区分（`commandType`）を競合確認モーダル向けの日本語表示名へ変換する。
   * 未定義区分が渡された場合は暗黙補完せず明示エラーを送出する。
   * @param {string} commandType 更新コマンド区分
   * @returns {string} 日本語ラベル
   */
  formatMutationCommandLabel(commandType) {
    switch (commandType) {
      case 'UPDATE_SETTINGS':
        return '対局設定の変更';
      case 'UPDATE_RATES':
        return '換算・チップ単価の更新';
      case 'ADD_HALF_GAME':
        return '半荘スコアの追加';
      case 'UPDATE_HALF_GAME':
        return '半荘スコアの編集';
      case 'DELETE_HALF_GAME':
        return '半荘の削除';
      case 'UPDATE_CHIPS':
        return 'チップ枚数の更新';
      case 'UPDATE_TABLE_FEES':
        return '場代立替・割り勘の更新';
      case 'TOGGLE_SETTLED_TRANSFER':
        return '移動完了状態の変更';
      case 'UPDATE_MANUAL_TOTAL_FEE':
        return 'ゲーム代合計（手動上書き）の更新';
      case 'ADD_FREE_GAME':
        return 'フリー半荘スコアの追加';
      case 'UPDATE_FREE_GAME':
        return 'フリー半荘スコアの編集';
      case 'DELETE_FREE_GAME':
        return 'フリー半荘の削除';
      case 'DELETE_SESSION':
        return '対局の削除';
      default:
        throw new Error(`未定義の更新コマンド区分である: ${String(commandType)}`);
    }
  }

  /**
   * ネットワーク復帰・切断イベント（`window` の `online` / `offline`）および画面可視状態変化イベント（`document` の `visibilitychange`）へ同期・WebSocket 接続制御ハンドラを1回のみ登録する（`RULE-CLD-007`・`008`・無料枠制御方針）。
   */
  bindOnlineSyncListener() {
    if (this.#onlineSyncBound) {
      return;
    }
    this.#onlineSyncBound = true;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', () => {
        this.#roomConnectBlockedSessionId = null;
        this.syncSessionRoomConnection();
        if (
          this.isCloudSyncActive() &&
          this.#pendingMutationQueue.count() > 0 &&
          !this.#pendingMutationQueue.hasConflict() &&
          !this.#pendingMutationQueue.hasPermanentError() &&
          !this.#pendingMutationQueue.isFlushing()
        ) {
          void this.flushPendingMutations();
        }
      });
      window.addEventListener('offline', () => {
        this.syncSessionRoomConnection();
        if (this.#activeScreen === '00100' || this.#activeScreen === '00200') {
          this.render({ skipModal: true });
        }
      });
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', () => {
        if (this.isDocumentVisible()) {
          this.#roomConnectBlockedSessionId = null;
          void this.refreshCloudStateIfStale();
        }
        this.syncSessionRoomConnection();
        if (this.#activeScreen === '00100' || this.#activeScreen === '00200') {
          this.render({ skipModal: true });
        }
      });
    }
  }

  /**
   * 現在のドキュメントが可視状態（`document.visibilityState !== 'hidden'`）であるかを判定する。
   * @returns {boolean} 可視状態であれば `true`
   */
  isDocumentVisible() {
    return typeof document === 'undefined' || document.visibilityState !== 'hidden';
  }

  /**
   * 現在の実行環境で `SessionRoomConnection` の WebSocket 接続先およびソケット生成手段が利用可能かを判定する。
   * @returns {boolean} WebSocket 接続を開始可能であれば `true`
   */
  canResolveSessionRoomWebSocket() {
    if (this.#hasCustomWebSocketFactory) {
      return true;
    }
    if (typeof globalThis === 'undefined' || typeof globalThis.WebSocket !== 'function') {
      return false;
    }
    try {
      this.#cloudClient.buildSessionWebSocketUrl('probe', 'probe');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 無料枠制御方針（正本第1.4節）に基づき、現在 WebSocket 接続を維持すべき共有対局セッション ID を解決する。
   * ログイン済み・非 `file:`・オンライン・可視状態・画面 `00100` または `00200`・クラウド登録済み `SHARED` 対局の全条件を満たす場合のみ対象 ID を返し、それ以外は `null` を返す。
   * @returns {string|null} 接続対象の共有対局セッション ID または `null`
   */
  resolveDesiredRoomSessionId() {
    if (
      this.#bootError !== null ||
      this.isReadOnlyShareMode() ||
      !this.isCloudSyncActive() ||
      !this.isNavigatorOnline() ||
      !this.isDocumentVisible() ||
      (this.#activeScreen !== '00100' && this.#activeScreen !== '00200') ||
      !this.canResolveSessionRoomWebSocket()
    ) {
      return null;
    }
    if (this.isViewingFreeSession()) {
      return null;
    }
    const session = this.#store.currentSession();
    if (!session) {
      return null;
    }
    const meta = this.#cloudClient.sessionMeta(session.id());
    if (!meta || meta.shareScopeType !== 'SHARED') {
      return null;
    }
    return session.id();
  }

  /**
   * 現在の画面・認証・オンライン・可視状態・選択対局に合わせて `SessionRoomConnection` の接続または即時切断を同期する。
   * 条件を満たさない状態（画面離脱・`PRIVATE` 対局・`hidden`・`offline`・ログアウト・退会）では即 `disconnect()` し、条件復帰時に自動接続する。
   */
  syncSessionRoomConnection() {
    const desiredSessionId = this.resolveDesiredRoomSessionId();
    if (desiredSessionId === null) {
      this.#roomConnectBlockedSessionId = null;
      if (
        this.#sessionRoomConnection.activeSessionId() !== null ||
        this.#sessionRoomConnection.connectionState() !== 'disconnected'
      ) {
        this.#sessionRoomConnection.disconnect();
      }
      return;
    }
    if (this.#roomConnectBlockedSessionId === desiredSessionId) {
      return;
    }
    if (
      this.#sessionRoomConnection.activeSessionId() === desiredSessionId &&
      this.#sessionRoomConnection.connectionState() !== 'disconnected'
    ) {
      return;
    }
    const connectPromise = this.#sessionRoomConnection.connect(desiredSessionId).catch(() => {});
    this.#lastRoomConnectPromise = connectPromise;
  }

  /**
   * 指定対局セッションに紐づく対局共有 URL キャッシュを一括消去する。
   * @param {string} sessionId 対象対局セッション ID
   */
  clearSessionShareCaches(sessionId) {
    const prefix = `${sessionId}:`;
    for (const key of [...this.#publicShareUrls.keys()]) {
      if (key.startsWith(prefix)) {
        this.#publicShareUrls.delete(key);
      }
    }
  }

  /**
   * サーバーから応答された閲覧共有 URL を対象対局・トークン単位でキャッシュし、同対局の旧トークンキャッシュを除去する。
   * @param {string} sessionId 対象対局セッション ID
   * @param {string} publicToken 公開トークン
   * @param {string} shareUrl 閲覧共有 URL
   */
  cachePublicShareUrl(sessionId, publicToken, shareUrl) {
    this.pruneStalePublicShareUrls(sessionId, publicToken);
    if (typeof shareUrl === 'string' && shareUrl.trim().length > 0) {
      this.#publicShareUrls.set(`${sessionId}:${publicToken}`, shareUrl.trim());
    }
  }

  /**
   * 指定対局の閲覧共有 URL キャッシュから、現在の有効トークンと一致しない旧キャッシュエントリを除去する。
   * @param {string} sessionId 対象対局セッション ID
   * @param {string|null} activeToken 現在有効な公開トークン（非公開時は `null`）
   */
  pruneStalePublicShareUrls(sessionId, activeToken) {
    const prefix = `${sessionId}:`;
    const keepKey = activeToken ? `${sessionId}:${activeToken}` : null;
    for (const key of [...this.#publicShareUrls.keys()]) {
      if (key.startsWith(prefix) && key !== keepKey) {
        this.#publicShareUrls.delete(key);
      }
    }
  }

  /**
   * 閲覧共有設定（`publicShare`）の表示・コピー・QR コード生成に用いる完全 URL を解決する。
   * サーバー応答のキャッシュ URL を優先し、未キャッシュ時は `CloudSyncClient` のベース URL または現在オリジンから `/s/<publicToken>` を組み立てる。
   * @param {string} sessionId 対象対局セッション ID
   * @param {{ publicToken: string }} publicShare 閲覧共有メタデータ
   * @returns {string} 閲覧共有 URL
   */
  resolvePublicShareUrl(sessionId, publicShare) {
    const token =
      publicShare && typeof publicShare.publicToken === 'string'
        ? publicShare.publicToken.trim()
        : '';
    if (token.length === 0) {
      throw new Error('閲覧共有トークンが未設定です。');
    }
    const cached = this.#publicShareUrls.get(`${sessionId}:${token}`);
    if (cached) {
      return cached;
    }
    const pathname = `/s/${encodeURIComponent(token)}`;
    const built = this.#cloudClient.buildUrl(pathname);
    if (/^https?:\/\//i.test(built)) {
      return built;
    }
    if (
      typeof this.#location?.origin === 'string' &&
      /^https?:\/\/[^/\s]+/i.test(this.#location.origin.trim())
    ) {
      return `${this.#location.origin.trim().replace(/\/+$/, '')}${built}`;
    }
    return built;
  }

  /**
   * WebSocket `snapshot` または `session_updated` で受信した最新対局状態をローカルストアおよび開いている閲覧共有モーダルへ反映する。
   * 対象対局に `PendingMutationQueue` の未送信コマンドが存在する場合はローカル変更を保護するため `JanboStore` 上書きを行わず、既存の再接続同期・409 競合解決へ委ねる。
   * @param {object} sessionItem 受信した最新対局スナップショット
   */
  applyIncomingRoomSessionState(sessionItem) {
    if (!sessionItem || typeof sessionItem !== 'object' || typeof sessionItem.gameSessionId !== 'string') {
      return;
    }
    const sid = sessionItem.gameSessionId;
    const latestToken =
      sessionItem.publicShare && typeof sessionItem.publicShare.publicToken === 'string'
        ? sessionItem.publicShare.publicToken
        : null;
    this.pruneStalePublicShareUrls(sid, latestToken);

    const hasPendingLocalChanges = this.#pendingMutationQueue.countForSession(sid) > 0;
    if (!hasPendingLocalChanges) {
      try {
        this.#cloudClient.applySessionSnapshotToStore(this.#store, sessionItem);
        if (
          this.#store.currentSession()?.id() === sid &&
          this.#activeModal?.type !== 'halfGame'
        ) {
          this.resetInlineDraftForCurrentSession();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.#inlineBannerError = `リアルタイム同期状態の反映に失敗しました: ${msg}`;
        this.showToast(this.#inlineBannerError, { isError: true });
      }
    }

    const isWatchingPublicShareModal =
      this.#activeModal?.type === 'publicShare' && this.#activeModal.sessionId === sid;

    if (isWatchingPublicShareModal) {
      const nextShare = sessionItem.publicShare ?? null;
      const isDisabled = !nextShare || nextShare.publicEnabled !== true;
      const tokenChanged =
        this.#activeModal.confirmRotate === true &&
        (nextShare?.publicToken ?? null) !== (this.#activeModal.confirmRotateToken ?? null);
      const versionChanged =
        this.#activeModal.confirmRotate === true &&
        (Number.isSafeInteger(nextShare?.lockVersion) ? nextShare.lockVersion : null) !==
          (this.#activeModal.confirmRotateLockVersion ?? null);
      if (isDisabled || tokenChanged || versionChanged) {
        this.#activeModal.confirmRotate = false;
        this.#activeModal.confirmRotateToken = null;
        this.#activeModal.confirmRotateLockVersion = null;
      }
      this.render();
    } else {
      this.render({ skipModal: true });
    }
  }

  /**
   * `SessionRoomConnection` の `onSnapshot` イベントを処理する。
   * @param {{ session: object, lockVersion: number, onlineCount: number }} event スナップショット受信イベント
   */
  handleRoomSnapshot(event) {
    this.applyIncomingRoomSessionState(event.session);
  }

  /**
   * `SessionRoomConnection` の `onSessionUpdated` イベントを処理する。
   * @param {{ session: object, lockVersion: number }} event 他端末確定更新イベント
   */
  handleRoomSessionUpdated(event) {
    this.applyIncomingRoomSessionState(event.session);
  }

  /**
   * `SessionRoomConnection` の `onPresence` イベントを処理し、画面 `00100`・`00200` のオンライン参加人数表示を更新する。
   * @param {{ onlineCount: number }} _event オンライン人数更新イベント
   */
  handleRoomPresence(_event) {
    if (this.#activeScreen === '00100' || this.#activeScreen === '00200') {
      this.render({ skipModal: true, skipRoomSync: true });
    }
  }

  /**
   * `SessionRoomConnection` の `onStateChange` イベントを処理し、共有状態バーの接続表示を更新する。
   * サーバー側からの非リトライ切断（`401`/`403`/`404`/`4001` 等）で `disconnected` へ遷移した直後に再入接続が発火しないよう抑止する。
   * @param {{ state: string, previousState: string, gameSessionId: string|null }} event 接続状態遷移イベント
   */
  handleRoomStateChange(event) {
    if (
      event &&
      event.state === 'disconnected' &&
      event.gameSessionId &&
      this.resolveDesiredRoomSessionId() === event.gameSessionId
    ) {
      this.#roomConnectBlockedSessionId = event.gameSessionId;
    }
    if (this.#activeScreen === '00100' || this.#activeScreen === '00200') {
      this.render({ skipModal: true, skipRoomSync: true });
    }
  }

  /**
   * `SessionRoomConnection` の `onSessionDeleted` イベントを処理する。
   * @param {{ gameSessionId: string }} event 共有対局削除通知イベント
   */
  handleRoomSessionDeleted(event) {
    const sid = typeof event?.gameSessionId === 'string' ? event.gameSessionId : '';
    if (!sid) {
      return;
    }
    this.handleRemoteSessionDeleted(sid, {
      message: '他の参加メンバーによってこの共有対局が削除されました。対局一覧へ戻ります。',
    });
  }

  /**
   * `SessionRoomConnection` の `onError` イベントを処理する。
   * `410 Gone` は削除済み対局として退避遷移し、キュー送信中の `400`/`409` はキュー側のエラー処理へ委譲する。
   * その他の非リトライ系エラー（`400`/`401`/`403`/`404`/`409`）は自動再接続を抑止して明示通知し、接続維持中の `5xx` も明示通知する。
   * @param {Error & { status?: number, code?: string }} err 受信エラー
   */
  handleRoomError(err) {
    const status = err && typeof err.status === 'number' ? err.status : 0;
    const activeSid =
      this.#sessionRoomConnection.activeSessionId() ?? this.#store.currentSession()?.id() ?? null;

    if (status === 410 && activeSid) {
      this.handleRemoteSessionDeleted(activeSid, {
        message: 'この対局は既に削除されているため、対局一覧へ戻ります。',
      });
      return;
    }

    if (this.#pendingMutationQueue.isFlushing() && (status === 400 || status === 409)) {
      return;
    }

    const isNonRetryable =
      status === 400 ||
      status === 401 ||
      status === 403 ||
      status === 404 ||
      status === 409;
    if (isNonRetryable && activeSid) {
      this.#roomConnectBlockedSessionId = activeSid;
      const msg = err instanceof Error ? err.message : String(err);
      this.#inlineBannerError = msg;
      this.showToast(msg, { isError: true });
      this.render({ skipModal: true });
      return;
    }

    if (status >= 500 && this.#sessionRoomConnection.connectionState() === 'connected') {
      const msg = err instanceof Error ? err.message : String(err);
      this.#inlineBannerError = msg;
      this.showToast(msg, { isError: true });
      this.render({ skipModal: true });
      return;
    }

    if (!this.isNavigatorOnline()) {
      this.syncSessionRoomConnection();
    }
    if (this.#activeScreen === '00100' || this.#activeScreen === '00200') {
      this.render({ skipModal: true });
    }
  }

  /**
   * 他メンバーによる削除通知（`session_deleted`）または `410 Gone` 検知時の後処理を一括実行する。
   * WebSocket 切断・対象対局の未送信キュー除去・ローカルストアからの削除＆永続化・モーダル閉鎖・`00500` 遷移・確認通知表示を行う。
   * @param {string} sessionId 削除された対局セッション ID
   * @param {{ message?: string }} [options] 通知オプション
   */
  handleRemoteSessionDeleted(sessionId, options = {}) {
    const targetId = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (targetId.length === 0) {
      return;
    }
    const message =
      options.message ?? '他の参加メンバーによってこの共有対局が削除されました。対局一覧へ戻ります。';

    if (this.#sessionRoomConnection.activeSessionId() === targetId) {
      this.#sessionRoomConnection.disconnect();
    }
    this.#roomConnectBlockedSessionId = null;
    this.#pendingMutationQueue.discardSession(targetId);
    this.clearSessionShareCaches(targetId);
    this.#cloudClient.removeSessionFromStore(this.#store, targetId);
    this.resetInlineDraftForCurrentSession();

    if (this.#unitPriceKeypad?.sessionId === targetId) {
      this.#unitPriceKeypad = null;
      this.#keypadOverwriteNext = false;
    }
    if (this.#feePaidKeypad?.sessionId === targetId) {
      this.#feePaidKeypad = null;
      this.#keypadOverwriteNext = false;
    }
    if (this.#activeModal !== null) {
      this.closeModal({ deferPwaReload: true, closeAll: true, force: true });
    }
    this.setActiveScreen('00500');
    this.#inlineBannerNotice = message;
    this.showToast(message);
    this.render();
  }

  /**
   * `PendingMutationQueue` の更新送信に用いるトランスポートアダプタを生成する。
   * 対象対局で `SessionRoomConnection` が接続確立中（`isConnected() && activeSessionId() === sessionId`）かつ `DELETE_SESSION` 以外の更新コマンドであれば WebSocket `sendMutation` で送信し、
   * `DELETE_SESSION`（画面遷移の即時切断と競合しないよう REST 経由で `GameSessionRoom` 配信）および未接続・トランスポート送信失敗時（通信断・タイムアウト・5xx）は同一 `mutationId` で既存 REST `mutateSession` へ送信・フォールバックする。
   * `409 Conflict` や `400`/`401`/`403`/`404`/`410` 等のサーバー明示応答はフォールバックせずそのまま返し、既存 409 競合解決モーダル・エラー処理へ合流させる。
   * @returns {{ mutateSession: Function, generateMutationId: Function }} 更新送信クライアントアダプタ
   */
  createMutationTransportClient() {
    return {
      generateMutationId: () => this.#cloudClient.generateMutationId(),
      mutateFreeSession: (freeSessionId, command) =>
        this.#cloudClient.mutateFreeSession(freeSessionId, command),
      mutateSession: async (sessionId, command) => {
        if (
          command.commandType !== 'DELETE_SESSION' &&
          this.#sessionRoomConnection.isConnected() &&
          this.#sessionRoomConnection.activeSessionId() === sessionId
        ) {
          try {
            const ack = await this.#sessionRoomConnection.sendMutation({
              mutationId: command.mutationId,
              baseVersion: command.baseVersion,
              commandType: command.commandType,
              payload: command.payload,
            });
            if (
              ack &&
              typeof ack === 'object' &&
              ack.deleted !== true &&
              ack.session &&
              !Number.isSafeInteger(ack.lockVersion) &&
              Number.isSafeInteger(ack.session.lockVersion)
            ) {
              return { ...ack, lockVersion: ack.session.lockVersion };
            }
            return ack;
          } catch (wsErr) {
            const status = wsErr && typeof wsErr.status === 'number' ? wsErr.status : 0;
            if (status >= 400 && status < 500) {
              throw wsErr;
            }
            // WebSocket 送信失敗・切断・タイムアウト・5xx は同一 mutationId で既存 REST mutateSession へフォールバックする
          }
        }
        return this.#cloudClient.mutateSession(sessionId, command);
      },
    };
  }

  /**
   * 起動時に保管済み Refresh Token が存在する場合にクラウドセッションを復元し、ヘッダーの承認待ち件数バッジとアカウント情報を最新化する。
   * 未送信キューが `1件` 以上ある場合はローカル未送信変更を保護するため `bootstrap` 上書きを行わず、オンライン時に `flushPendingMutations()` で先頭から順次同期（全件解消後に最新 `bootstrap` を反映）する。
   * 未送信キューが `0件` かつ初回統合待ちでない場合は、クラウド側データをローカルストアへ反映して `#store` と `#sessionsMeta` を一致させる（クラウド完全空かつ未統合ローカルデータ保持時を除く）。
   * 復元失敗時は握り潰さず明示エラーを通知する。
   * @returns {Promise<{ restored: boolean, error?: Error }>} 復元結果
   */
  async restoreCloudSessionOnBoot() {
    this.#isRestoringCloudSession = true;
    try {
      const result = await this.#cloudClient.restoreSession();
      this.#isRestoringCloudSession = false;
      if (result.restored) {
        const user = this.#cloudClient.currentUser();
        this.#accountDisplayNameDraft = user ? user.displayName : null;
        if (this.#pendingMutationQueue.count() > 0) {
          this.render({ skipModal: true });
          if (
            this.isNavigatorOnline() &&
            !this.#pendingMutationQueue.hasConflict() &&
            !this.#pendingMutationQueue.hasPermanentError()
          ) {
            const flushRes = await this.flushPendingMutations();
            if (
              flushRes &&
              flushRes.status === 'completed' &&
              this.#pendingMutationQueue.count() === 0 &&
              !this.#pendingCloudInitialSync
            ) {
              const latestBootstrap = await this.#cloudClient.getBootstrap();
              this.applyBootstrapToLocalStore(latestBootstrap);
              this.render({ skipModal: true });
            }
          }
        } else if (!this.#pendingCloudInitialSync && result.bootstrap) {
          const alreadySyncedAsCurrentUser =
            typeof result.bootstrap.account?.user?.userId === 'string' &&
            this.#store.selfPlayerId() === result.bootstrap.account.user.userId;
          const hasCloudData =
            result.bootstrap.guests.length > 0 ||
            result.bootstrap.rules.length > 0 ||
            result.bootstrap.sessions.length > 0 ||
            (result.bootstrap.freeRules ?? []).length > 0 ||
            (result.bootstrap.freeSessions ?? []).length > 0 ||
            result.bootstrap.friends.some((f) => f.friendStatus === 'ACCEPTED');
          if (
            hasCloudData ||
            alreadySyncedAsCurrentUser ||
            !this.#cloudClient.hasLocalUserData(this.#store)
          ) {
            this.applyBootstrapToLocalStore(result.bootstrap);
            if (this.#activeModal?.type === 'initialSelf') {
              this.closeModal({ deferPwaReload: true, force: true });
            }
          }
          if (this.#activeModal?.type === 'initialSelf') {
            this.render();
          } else {
            this.render({ skipModal: true });
          }
        } else {
          if (this.#activeModal?.type === 'initialSelf') {
            this.render();
          } else {
            this.render({ skipModal: true });
          }
        }
        if (
          this.#pendingShareToken !== null &&
          !this.#pendingCloudInitialSync &&
          !this.#pendingMutationQueue.hasConflict()
        ) {
          await this.resumePendingShareAfterLogin();
        }
      } else {
        this.render({ skipModal: true });
        if (this.#pendingShareToken !== null) {
          const token = this.#pendingShareToken;
          this.#pendingShareToken = null;
          this.#pendingShareClaimAfterLogin = false;
          await this.openPublicShareByToken(token);
        }
      }
      return { restored: Boolean(result.restored) };
    } catch (err) {
      this.#isRestoringCloudSession = false;
      const error = err instanceof Error ? err : new Error(String(err));
      this.#inlineBannerError = `クラウドセッション復元に失敗しました: ${error.message}`;
      this.showToast(this.#inlineBannerError, { isError: true });
      this.render({ skipModal: true });
      if (this.#pendingShareToken !== null) {
        const token = this.#pendingShareToken;
        this.#pendingShareToken = null;
        this.#pendingShareClaimAfterLogin = false;
        await this.openPublicShareByToken(token);
      }
      return { restored: false, error };
    } finally {
      this.#isRestoringCloudSession = false;
    }
  }

  /**
   * 現在の実行環境が Capacitor ネイティブアプリ環境（`isNativePlatform() === true`）であるかを判定する。
   * Service Worker 登録抑止および環境別機能制御に用いる。
   * @returns {boolean} ネイティブ実行環境であれば `true`
   */
  isNativePlatform() {
    return Boolean(
      this.#capacitor &&
        typeof this.#capacitor.isNativePlatform === 'function' &&
        this.#capacitor.isNativePlatform() === true
    );
  }

  /**
   * 起動時のService Worker登録処理の完了Promiseを返す。
   * 非同期の登録結果またはネイティブ・プロトコル非登録判定結果の待機検証に用いる。
   * @returns {Promise<{ status: 'registered'|'skipped-native'|'skipped-protocol'|'unsupported'|'failed', registration?: unknown, error?: Error }>|null} 登録処理Promise
   */
  pwaRegistrationResult() {
    return this.#pwaReadyPromise;
  }

  /**
   * 直近のフォアグラウンド復帰時PWA更新確認Promiseを返す。
   * オフラインスキップ・更新確認完了・一時通信断の待機検証に用いる。
   * @returns {Promise<{ status: 'updated'|'skipped-offline'|'skipped-unregistered'|'failed', error?: Error }>|null} 更新確認Promise
   */
  lastPwaUpdateResult() {
    return this.#lastPwaUpdatePromise;
  }

  /**
   * 入力・編集モーダル、換算キーパッド、場代立替キーパッド、または送信処理が進行中であるかを判定する。
   * 新Service Worker切替時の自動再読み込みによって未確定入力や保存処理が中断されないよう保護するために用いる（RULE-CMN-004）。
   * @returns {boolean} 再読み込みを保留すべき操作が進行中であれば `true`
   */
  hasPendingPwaInteraction() {
    return (
      this.#activeModal !== null ||
      this.#unitPriceKeypad !== null ||
      this.#feePaidKeypad !== null ||
      this.#isSubmitting === true
    );
  }

  /**
   * 保留中のPWA最新版再読み込みが存在し、かつ入力・編集・送信処理がいずれも非活性であれば画面を再読み込みする。
   * 多重再読み込みを抑止し、モーダルおよび下部固定数値キーパッド閉鎖後や送信処理完了後に安全に最新版へ切り替える（RULE-CMN-004）。
   * @returns {boolean} 再読み込みを実行した場合は `true`
   */
  applyPendingPwaReloadIfSafe() {
    if (!this.#pendingPwaReload || this.#reloadingForPwaUpdate) {
      return false;
    }
    if (this.hasPendingPwaInteraction()) {
      return false;
    }
    this.#pendingPwaReload = false;
    this.#reloadingForPwaUpdate = true;
    if (this.#location && typeof this.#location.reload === 'function') {
      this.#location.reload();
      return true;
    }
    return false;
  }

  /**
   * Service Worker の制御切替イベント（`controllerchange`）を処理し、既存制御からの更新時のみ安全な自動再読み込みを発火または保留する。
   * 初回インストール時の制御確立では再読み込みを行わず、以降のバージョン切替時のみ対象とする（RULE-CMN-004）。
   */
  handleServiceWorkerControllerChange() {
    if (this.#reloadingForPwaUpdate) {
      return;
    }
    if (!this.#hadInitialSwController) {
      this.#hadInitialSwController = true;
      return;
    }
    this.#pendingPwaReload = true;
    this.applyPendingPwaReloadIfSafe();
  }

  /**
   * 登録済み Service Worker に対しオンライン状態であれば最新版の有無を問い合わせる。
   * オフライン状態または一時的な通信断による失敗はオフライン動作を妨げないようエラーバナー対象外とし、結果オブジェクトで返す（RULE-CMN-004）。
   * @returns {Promise<{ status: 'updated'|'skipped-offline'|'skipped-unregistered'|'failed', error?: Error }>} 更新確認結果
   */
  async checkForPwaUpdate() {
    if (!this.#pwaRegistration || typeof this.#pwaRegistration.update !== 'function') {
      return { status: 'skipped-unregistered' };
    }
    if (this.#navigator && this.#navigator.onLine === false) {
      return { status: 'skipped-offline' };
    }
    try {
      await this.#pwaRegistration.update();
      return { status: 'updated' };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return { status: 'failed', error };
    }
  }

  /**
   * PWAのフォアグラウンド復帰イベント（`visibilitychange`・`pageshow`）へ更新確認ハンドラを1回のみ登録する。
   * ホーム画面からバックグラウンド復帰した際にも最新ビルドの Service Worker を自動検知できるようにする（RULE-CMN-004）。
   */
  bindPwaLifecycleListeners() {
    if (this.#pwaLifecycleBound) {
      return;
    }
    this.#pwaLifecycleBound = true;
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.#lastPwaUpdatePromise = this.checkForPwaUpdate();
        }
      });
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pageshow', (event) => {
        if (event && event.persisted) {
          this.#lastPwaUpdatePromise = this.checkForPwaUpdate();
        }
      });
    }
  }

  /**
   * 直近のJSONエクスポート実行Promiseを返す。
   * Webファイルダウンロードまたはネイティブ共有シート完了・キャンセル・異常通知の待機検証に用いる。
   * @returns {Promise<any>|null} エクスポート実行Promise
   */
  lastExportResult() {
    return this.#lastExportPromise;
  }

  /**
   * 永続ストレージへの非同期書込失敗をインラインエラーバナーとエラートーストの双方で明示通知する。
   * `RULE-CMN-005` に従い保存失敗を握り潰さず利用者へ即時伝達する。
   * @param {string} message 通知する保存エラーメッセージ
   */
  notifyStorageWriteError(message) {
    this.#inlineBannerError = message;
    this.showToast(message, { isError: true });
    this.render({ skipModal: true });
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
   * 実行形態と配信プロトコルを判定し、Webの `http:` / `https:` 配信時のみ相対パス基準でService Workerを登録する。
   * Capacitorネイティブ実行環境および `file:` プロトコル実行時は非登録とし、Web対応環境での登録・キャッシュ失敗時はエラーバナーとトーストで明示通知する。
   * @returns {Promise<{ status: 'registered'|'skipped-native'|'skipped-protocol'|'unsupported'|'failed', registration?: unknown, error?: Error }>} 登録結果
   */
  async registerPwaServiceWorker() {
    if (this.isNativePlatform()) {
      return { status: 'skipped-native' };
    }
    const protocol = String(this.#location?.protocol ?? '');
    if (protocol !== 'http:' && protocol !== 'https:') {
      return { status: 'skipped-protocol' };
    }

    const swContainer = this.#navigator?.serviceWorker;
    if (!swContainer || typeof swContainer.register !== 'function') {
      return { status: 'unsupported' };
    }

    this.#hadInitialSwController = Boolean(swContainer.controller);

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
      swContainer.addEventListener('controllerchange', () => {
        this.handleServiceWorkerControllerChange();
      });
    }

    try {
      const registration = await swContainer.register('./sw.js', {
        scope: './',
        updateViaCache: 'none',
      });
      if (!registration) {
        throw new Error('Service Worker の登録応答が空である');
      }
      this.#pwaRegistration = registration;
      this.bindPwaLifecycleListeners();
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
   * イベント委譲により画面遷移・入力文字制御・アプリ内数値キーパッド操作・集計更新・モーダル操作を一元処理する。
   */
  bindEvents() {
    this.#root.addEventListener('mousedown', (event) => this.handleRootMouseDown(event));
    this.#root.addEventListener('pointerdown', (event) => this.handleRootPointerDown(event));
    this.#root.addEventListener('click', (event) => this.handleRootClick(event));
    this.#root.addEventListener('focusin', (event) => this.handleRootFocusIn(event));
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
    document.addEventListener('click', (event) => this.handleDocumentClick(event));

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.#activeModal !== null) {
        event.preventDefault();
        this.closeModal();
      } else if (event.key === 'Escape' && this.#unitPriceKeypad !== null) {
        event.preventDefault();
        this.closeUnitPriceKeypad();
      } else if (event.key === 'Escape' && this.#feePaidKeypad !== null) {
        event.preventDefault();
        this.closeFeePaidKeypad();
      } else if (
        event.key === 'Escape' &&
        this.#activeScreen === '00500' &&
        this.#openSwipeSessionId !== null
      ) {
        event.preventDefault();
        this.closeAllSwipeSessionCards();
      } else if (
        event.key === 'Escape' &&
        this.#activeScreen === '00600' &&
        this.#careerTrendSelectedKey !== null
      ) {
        event.preventDefault();
        this.#careerTrendSelectedKey = null;
        this.render();
      }
    });
  }

  /**
   * アプリコンテナ外側の `document` 余白クリック時に、表示中の換算または場代立替キーパッドを未確定値破棄のうえ閉じる。
   * 画面下部余白や幅広画面の左右余白タップでも下部固定キーパッドを確実に閉じられるようにする（RULE-00100-016・017）。
   * @param {MouseEvent} event クリックイベント
   */
  handleDocumentClick(event) {
    if (this.#unitPriceKeypad !== null) {
      if (
        !event.target?.closest?.('[data-unit-price-keypad]') &&
        !event.target?.closest?.('[data-unit-price-box]') &&
        !event.target?.closest?.('.app-shell')
      ) {
        this.closeUnitPriceKeypad();
      }
    }
    if (this.#feePaidKeypad !== null) {
      if (
        !event.target?.closest?.('[data-fee-paid-keypad]') &&
        !event.target?.closest?.('[data-fee-paid-row]') &&
        !event.target?.closest?.('.app-shell')
      ) {
        this.closeFeePaidKeypad();
      }
    }
  }

  /**
   * メイン画面内の下部固定キーパッド押下時に、選択中の入力欄からフォーカスが外れることを防ぐ。
   * キーパッド操作による不要な `blur` を抑止し、物理キーボード併用時の入力位置を維持する。
   * @param {MouseEvent} event マウス押下イベント
   */
  handleRootMouseDown(event) {
    if (
      event.target?.closest?.('[data-unit-price-keypad]') ||
      event.target?.closest?.('[data-fee-paid-keypad]')
    ) {
      event.preventDefault();
    }
  }

  /**
   * 対局スコア帳画面のツールバー内換算入力欄および対局集計画面の場代立替入力欄へフォーカスが入った際に、モーダルなしの下部固定キーパッドを起動・切替する。
   * キーボードの Tab 移動等でキーパッド対象外の要素へフォーカスが移った場合は未確定値を破棄してキーパッドを閉じる（RULE-00100-016）。
   * @param {FocusEvent} event フォーカスインイベント
   */
  handleRootFocusIn(event) {
    if (this.#activeModal !== null || this.isReadOnlyShareMode()) return;
    const field = event.target?.dataset?.unitPriceInput;
    if ((field === 'rate' || field === 'chip-price') && this.#activeScreen === '00100') {
      if (this.#unitPriceKeypad === null || this.#unitPriceKeypad.activeField !== field) {
        this.openUnitPriceKeypad(field, { focusDom: false });
      } else {
        this.moveCaretToEnd(event.target);
      }
      return;
    }
    const feePaidPid = event.target?.dataset?.feePaidInput;
    if (feePaidPid && this.#activeScreen === '00200') {
      if (this.#feePaidKeypad === null || this.#feePaidKeypad.activePlayerId !== feePaidPid) {
        this.openFeePaidKeypad(feePaidPid, { focusDom: false });
      } else {
        this.moveCaretToEnd(event.target);
      }
      return;
    }
    if (
      this.#unitPriceKeypad !== null &&
      !event.target?.closest?.('[data-unit-price-keypad]') &&
      !event.target?.closest?.('[data-unit-price-box]')
    ) {
      this.closeUnitPriceKeypad();
    }
    if (
      this.#feePaidKeypad !== null &&
      !event.target?.closest?.('[data-fee-paid-keypad]') &&
      !event.target?.closest?.('[data-fee-paid-row]')
    ) {
      this.closeFeePaidKeypad();
    }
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
   * 符号付き整数欄は半角数字 `0-9` と先頭 `-` のみ、符号付き0.1pt小数欄は半角数字 `0-9`・先頭 `-`・小数点 `.`（小数第1位まで）、非負整数欄は半角数字 `0-9` のみ許可する。
   * @param {string} rawValue 入力文字列
   * @param {'signed-int'|'unsigned-int'|'signed-decimal-1'} mode 数値入力モード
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
    if (mode === 'signed-decimal-1') {
      const hasLeadingMinus = str.startsWith('-');
      const cleaned = str.replace(/[^0-9.]/g, '');
      const dotIndex = cleaned.indexOf('.');
      if (dotIndex === -1) {
        return hasLeadingMinus ? `-${cleaned}` : cleaned;
      }
      const intPart = cleaned.slice(0, dotIndex);
      const decPart = cleaned.slice(dotIndex + 1).replace(/\./g, '').slice(0, 1);
      const normalizedInt = intPart === '' ? '0' : intPart;
      return `${hasLeadingMinus ? '-' : ''}${normalizedInt}.${decPart}`;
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
    const hitTarget = typeof target?.closest === 'function' ? target.closest('[data-action="select-career-trend-point"]') : null;
    if (hitTarget && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        try {
          this.#inlineBannerError = null;
          this.toggleCareerTrendPointSelection(String(hitTarget.dataset.pointKey ?? '').trim());
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.#inlineBannerError = msg;
          this.showToast(msg, { isError: true });
          this.render();
        }
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        try {
          this.#inlineBannerError = null;
          const nextKey = this.stepCareerTrendPointSelection(
            String(hitTarget.dataset.pointKey ?? '').trim(),
            event.key === 'ArrowRight' ? 1 : -1
          );
          if (nextKey !== null) {
            const nextEl = this.#root.querySelector(
              `[data-action="select-career-trend-point"][data-point-key="${CSS.escape(nextKey)}"]`
            );
            nextEl?.focus?.();
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.#inlineBannerError = msg;
          this.showToast(msg, { isError: true });
          this.render();
        }
        return;
      }
    }
    if (
      event.key === 'Enter' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      this.#activeModal?.type === 'sessionMemberPicker' &&
      target?.hasAttribute?.('data-session-member-search')
    ) {
      const trimmed = String(target.value ?? '').trim();
      if (trimmed.length > 0 && this.#store.players().findByName(trimmed) === null) {
        event.preventDefault();
        this.#activeModal.memberQuery = String(target.value ?? '');
        try {
          this.quickAddSessionMemberFromSearch();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.showToast(msg, { isError: true });
        }
        return;
      }
    }

    const mode = target?.dataset?.numericMode;
    if (!mode) return;

    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const unitPriceField = target?.dataset?.unitPriceInput || null;
    if (
      (unitPriceField === 'rate' || unitPriceField === 'chip-price') &&
      this.#activeScreen === '00100' &&
      this.#activeModal === null
    ) {
      if (this.#unitPriceKeypad === null || this.#unitPriceKeypad.activeField !== unitPriceField) {
        this.openUnitPriceKeypad(unitPriceField, { focusDom: false });
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submitUnitPriceKeypad();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeUnitPriceKeypad();
        return;
      }
      if (/^[0-9]$/.test(event.key) && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.handleUnitPriceKeypadPress(event.key);
        const activeInput = this.#root.querySelector(
          unitPriceField === 'rate' ? '#rate-input' : '#chip-price-input'
        );
        if (activeInput && typeof activeInput.setSelectionRange === 'function') {
          const len = String(activeInput.value ?? '').length;
          activeInput.setSelectionRange(len, len);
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

    const feePaidPlayerId = target?.dataset?.feePaidInput || null;
    if (
      feePaidPlayerId !== null &&
      this.#activeScreen === '00200' &&
      this.#activeModal === null
    ) {
      if (this.#feePaidKeypad === null || this.#feePaidKeypad.activePlayerId !== feePaidPlayerId) {
        this.openFeePaidKeypad(feePaidPlayerId, { focusDom: false });
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submitFeePaidKeypad();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeFeePaidKeypad();
        return;
      }
      if (/^[0-9]$/.test(event.key) && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.handleFeePaidKeypadPress(event.key);
        const activeInput = this.#root.querySelector(`#fee-paid-${CSS.escape(feePaidPlayerId)}`);
        if (activeInput && typeof activeInput.setSelectionRange === 'function') {
          const len = String(activeInput.value ?? '').length;
          activeInput.setSelectionRange(len, len);
        }
        return;
      }
      if (event.key === '-' && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.#keypadOverwriteNext = false;
        this.applyFeePaidFieldValue(feePaidPlayerId, '-');
        const activeInput = this.#root.querySelector(`#fee-paid-${CSS.escape(feePaidPlayerId)}`);
        if (activeInput && typeof activeInput.setSelectionRange === 'function') {
          activeInput.setSelectionRange(1, 1);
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

    const keypadPlayerId = target?.dataset?.inlineScore || target?.dataset?.chipInput || null;
    const isKeypadField =
      keypadPlayerId !== null &&
      (this.#activeModal?.type === 'halfGame' || this.#activeModal?.type === 'chip');

    if (
      this.#activeModal?.type === 'freeHalfGame' &&
      target?.hasAttribute?.('data-free-point-input')
    ) {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submitFreeHalfGame();
        return;
      }
      if (/^[0-9]$/.test(event.key) && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.handleFreeHalfGameKeypadPress(event.key);
        if (typeof target.setSelectionRange === 'function') {
          const len = String(target.value ?? '').length;
          target.setSelectionRange(len, len);
        }
        return;
      }
      if (event.key === '-' && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.#keypadOverwriteNext = false;
        this.applyFreeHalfGamePointValue('-');
        if (typeof target.setSelectionRange === 'function') {
          target.setSelectionRange(1, 1);
        }
        return;
      }
      if (event.key === '.' && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.handleFreeHalfGameKeypadPress('.');
        if (typeof target.setSelectionRange === 'function') {
          const len = String(target.value ?? '').length;
          target.setSelectionRange(len, len);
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

    if (
      this.#activeModal?.type === 'freeChip' &&
      target?.hasAttribute?.('data-free-chip-input')
    ) {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submitFreeChipModal();
        return;
      }
      if (/^[0-9]$/.test(event.key) && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.handleFreeChipKeypadPress(event.key);
        if (typeof target.setSelectionRange === 'function') {
          const len = String(target.value ?? '').length;
          target.setSelectionRange(len, len);
        }
        return;
      }
      if (event.key === '-' && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.#keypadOverwriteNext = false;
        this.applyFreeChipValue('-');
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
      if ((mode === 'signed-int' || mode === 'signed-decimal-1') && event.key === '-' && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.#keypadOverwriteNext = false;
        this.applyKeypadFieldValue(keypadPlayerId, '-');
        if (typeof target.setSelectionRange === 'function') {
          target.setSelectionRange(1, 1);
        }
        return;
      }
      if (mode === 'signed-decimal-1' && event.key === '.' && this.#keypadOverwriteNext) {
        event.preventDefault();
        this.handleKeypadPress('.');
        if (typeof target.setSelectionRange === 'function') {
          const len = String(target.value ?? '').length;
          target.setSelectionRange(len, len);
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
    if (/^[0-9]$/.test(event.key)) {
      if (mode === 'signed-decimal-1') {
        const value = String(target.value ?? '');
        const start = typeof target.selectionStart === 'number' ? target.selectionStart : value.length;
        const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : value.length;
        const candidate = `${value.slice(0, start)}${event.key}${value.slice(end)}`;
        if (/\.\d{2,}/.test(candidate)) {
          event.preventDefault();
          return;
        }
      }
      return;
    }

    if ((mode === 'signed-int' || mode === 'signed-decimal-1') && event.key === '-') {
      const value = String(target.value ?? '');
      const start = typeof target.selectionStart === 'number' ? target.selectionStart : value.length;
      const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : value.length;
      const hasRemainingMinus = value.slice(0, start).includes('-') || value.slice(end).includes('-');
      if (start === 0 && !hasRemainingMinus) {
        return;
      }
    }

    if (mode === 'signed-decimal-1' && event.key === '.') {
      const value = String(target.value ?? '');
      const start = typeof target.selectionStart === 'number' ? target.selectionStart : value.length;
      const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : value.length;
      const hasRemainingDot = value.slice(0, start).includes('.') || value.slice(end).includes('.');
      if (!hasRemainingDot) {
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
    const unitPriceField = target?.dataset?.unitPriceInput;
    if (
      (unitPriceField === 'rate' || unitPriceField === 'chip-price') &&
      this.#activeScreen === '00100' &&
      this.#activeModal === null
    ) {
      if (this.#unitPriceKeypad === null) {
        this.openUnitPriceKeypad(unitPriceField, { focusDom: false });
      }
      if (this.#unitPriceKeypad !== null) {
        this.#keypadOverwriteNext = false;
        if (unitPriceField === 'rate') {
          this.#unitPriceKeypad.draftRate = sanitized;
        } else {
          this.#unitPriceKeypad.draftChipPrice = sanitized;
        }
        this.syncUnitPriceKeypadDom();
      }
      return;
    }
    const feePaidPlayerId = target?.dataset?.feePaidInput;
    if (
      feePaidPlayerId &&
      this.#activeScreen === '00200' &&
      this.#activeModal === null
    ) {
      if (this.#feePaidKeypad === null) {
        this.openFeePaidKeypad(feePaidPlayerId, { focusDom: false });
      }
      if (this.#feePaidKeypad !== null) {
        this.#keypadOverwriteNext = false;
        this.#feePaidKeypad.draftByPlayerId[feePaidPlayerId] = sanitized;
        this.syncFeePaidKeypadDom();
      }
    }
  }

  /**
   * 数値入力欄のキャレット（カーソル）を値末尾へ移動する。
   * 枠タップ・フォーカス遷移・キーパッド操作直後に右寄せ数値の先頭側へキャレットが残る現象を防ぎ、常に末尾へ揃える。
   * @param {HTMLInputElement|null} inputEl 対象入力要素
   */
  moveCaretToEnd(inputEl) {
    if (!inputEl || typeof inputEl.setSelectionRange !== 'function') return;
    const applyEnd = () => {
      const len = String(inputEl.value ?? '').length;
      inputEl.setSelectionRange(len, len);
    };
    applyEnd();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (document.activeElement === inputEl) {
          applyEnd();
        }
      });
    }
  }

  /**
   * 対局スコア帳画面ツールバーの換算・チップ入力欄向けに、モーダルなしの画面下部固定アプリ内数値キーパッドを起動または欄切替する。
   * 既存の `.app-shell` へ差分DOM挿入することで入力欄のフォーカスとイベント連続性を維持する（RULE-00100-016・017）。
   * @param {'rate'|'chip-price'} fieldName 選択対象の換算欄識別子
   * @param {{ focusDom?: boolean }} [options] DOMフォーカス制御オプション
   */
  openUnitPriceKeypad(fieldName, options = {}) {
    if (this.isReadOnlyShareMode()) return;
    if (fieldName !== 'rate' && fieldName !== 'chip-price') {
      throw new Error(`未定義の換算入力欄である: ${String(fieldName)}`);
    }
    const isFree = this.isViewingFreeSession();
    const session = isFree ? this.#store.currentFreeSession() : this.#store.currentSession();
    if (!session || this.#activeScreen !== '00100' || this.#activeModal !== null) return;

    const { focusDom = true } = options;
    const sessionKind = isFree ? 'free' : 'set';
    const wasOpen =
      this.#unitPriceKeypad !== null &&
      this.#unitPriceKeypad.sessionId === session.id() &&
      this.#unitPriceKeypad.sessionKind === sessionKind;
    if (!wasOpen) {
      this.#unitPriceKeypad = {
        sessionKind,
        sessionId: session.id(),
        activeField: fieldName,
        draftRate: String(session.rate()),
        draftChipPrice: String(session.chipPrice()),
      };
      this.#keypadOverwriteNext = true;
      const appShell = this.#root.querySelector('.app-shell');
      if (appShell) {
        appShell.classList.add('has-unit-price-keypad');
        if (!appShell.querySelector('[data-unit-price-keypad]')) {
          const doc = this.#root.ownerDocument || document;
          const wrapper = doc.createElement('div');
          wrapper.innerHTML = this.renderNumericKeypadHtml({ allowSign: false, isUnitPriceDock: true });
          const dockEl = wrapper.children[0];
          if (dockEl) {
            appShell.appendChild(dockEl);
          }
        }
      }
      this.syncUnitPriceKeypadDom();
    } else {
      this.#unitPriceKeypad.activeField = fieldName;
      this.#keypadOverwriteNext = true;
      this.syncUnitPriceKeypadDom();
    }

    const inputEl = this.#root.querySelector(
      fieldName === 'rate' ? '#rate-input' : '#chip-price-input'
    );
    if (focusDom && inputEl && document.activeElement !== inputEl && typeof inputEl.focus === 'function') {
      inputEl.focus({ preventScroll: true });
    }
    this.moveCaretToEnd(inputEl);
  }

  /**
   * 換算・チップ入力用の下部固定アプリ内数値キーパッドをDOM差分更新で閉じ、未確定の編集値を破棄して元の保存値へ戻す。
   * 外側タップ・`Escape` キー・他操作・モーダル起動または画面遷移時に呼び出す（RULE-00100-016・017）。
   * @param {{ deferPwaReload?: boolean }} [options] 閉鎖直後の保留中PWA再読み込みを抑止するオプション
   */
  closeUnitPriceKeypad(options = {}) {
    if (this.#unitPriceKeypad === null) return;
    const prevKind = this.#unitPriceKeypad.sessionKind;
    this.#unitPriceKeypad = null;
    this.#keypadOverwriteNext = false;

    const appShell = this.#root.querySelector('.app-shell');
    if (appShell) {
      appShell.classList.remove('has-unit-price-keypad');
      for (const dock of appShell.querySelectorAll('[data-unit-price-keypad]')) {
        dock.remove();
      }
    }
    for (const box of this.#root.querySelectorAll('[data-unit-price-box]')) {
      box.classList.remove('is-keypad-active');
    }
    const session =
      prevKind === 'free' ? this.#store.currentFreeSession() : this.#store.currentSession();
    if (session) {
      const rateInput = this.#root.querySelector('#rate-input');
      if (rateInput) {
        rateInput.value = String(session.rate());
      }
      const chipInput = this.#root.querySelector('#chip-price-input');
      if (chipInput) {
        chipInput.value = String(session.chipPrice());
      }
    }
    if (!options?.deferPwaReload) {
      this.applyPendingPwaReloadIfSafe();
    }
  }

  /**
   * ツールバー内換算枠の選択ハイライトクラスと入力値をDOM差分同期する。
   */
  syncUnitPriceKeypadDom() {
    const activeField = this.#unitPriceKeypad?.activeField ?? null;
    for (const box of this.#root.querySelectorAll('[data-unit-price-box]')) {
      box.classList.toggle('is-keypad-active', box.dataset.unitPriceBox === activeField);
    }
    if (this.#unitPriceKeypad !== null) {
      const rateInput = this.#root.querySelector('#rate-input');
      if (rateInput && rateInput.value !== this.#unitPriceKeypad.draftRate) {
        rateInput.value = this.#unitPriceKeypad.draftRate;
      }
      const chipInput = this.#root.querySelector('#chip-price-input');
      if (chipInput && chipInput.value !== this.#unitPriceKeypad.draftChipPrice) {
        chipInput.value = this.#unitPriceKeypad.draftChipPrice;
      }
    }
  }

  /**
   * 換算キーパッドからの入力文字列を非負整数サニタイズ後にドラフトおよび入力欄DOMへ反映する。
   * @param {'rate'|'chip-price'} fieldName 対象換算欄
   * @param {string} rawNextValue 反映する文字列
   */
  applyUnitPriceFieldValue(fieldName, rawNextValue) {
    if (this.#unitPriceKeypad === null) return;
    const sanitized = this.sanitizeIntegerInput(rawNextValue, 'unsigned-int');
    if (fieldName === 'rate') {
      this.#unitPriceKeypad.draftRate = sanitized;
    } else {
      this.#unitPriceKeypad.draftChipPrice = sanitized;
    }
    this.syncUnitPriceKeypadDom();
    const inputEl = this.#root.querySelector(
      fieldName === 'rate' ? '#rate-input' : '#chip-price-input'
    );
    this.moveCaretToEnd(inputEl);
  }

  /**
   * ツールバー換算入力用の下部固定アプリ内数値キーパッド押下を処理する（RULE-00100-016・017）。
   * 非負整数入力のため `±` は無効とし、数字・1文字削除・欄クリア・前後移動・確定を実行する。
   * @param {string} key 押下キー識別子
   */
  handleUnitPriceKeypadPress(key) {
    if (this.#unitPriceKeypad === null) return;
    if (key === 'submit') {
      this.submitUnitPriceKeypad();
      return;
    }
    if (key === 'sign') {
      return;
    }
    if (key === 'prev' || key === 'next') {
      const nextField = this.#unitPriceKeypad.activeField === 'rate' ? 'chip-price' : 'rate';
      this.openUnitPriceKeypad(nextField, { focusDom: true });
      return;
    }

    const field = this.#unitPriceKeypad.activeField;
    const current =
      field === 'rate'
        ? this.#unitPriceKeypad.draftRate
        : this.#unitPriceKeypad.draftChipPrice;

    let nextVal = current;
    if (/^[0-9]$/.test(key)) {
      if (this.#keypadOverwriteNext) {
        nextVal = key;
        this.#keypadOverwriteNext = false;
      } else if (current === '' || current === '0') {
        nextVal = key;
      } else {
        nextVal = `${current}${key}`;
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

    this.applyUnitPriceFieldValue(field, nextVal);
  }

  /**
   * 編集中の換算（P/pt）およびチップ換算（P/枚）ドラフトを検証し、正常時のみ保存してキーパッドを閉じる（RULE-00100-017）。
   * 空欄または不正値時はエラーを通知して確定を拒否し、再入力のためキーパッドを維持する。
   */
  submitUnitPriceKeypad() {
    if (this.#unitPriceKeypad === null) return;
    const isFree = this.#unitPriceKeypad.sessionKind === 'free';
    const session = isFree ? this.#store.currentFreeSession() : this.#store.currentSession();
    if (!session || session.id() !== this.#unitPriceKeypad.sessionId) {
      this.closeUnitPriceKeypad();
      return;
    }

    const rateRaw = String(this.#unitPriceKeypad.draftRate ?? '').trim();
    const chipRaw = String(this.#unitPriceKeypad.draftChipPrice ?? '').trim();
    if (!/^\d+$/.test(rateRaw) || !Number.isSafeInteger(Number(rateRaw))) {
      this.showToast('換算は0以上の安全な整数で入力してください。', { isError: true });
      this.openUnitPriceKeypad('rate', { focusDom: true });
      return;
    }
    if (!/^\d+$/.test(chipRaw) || !Number.isSafeInteger(Number(chipRaw))) {
      this.showToast('チップ換算は0以上の安全な整数で入力してください。', { isError: true });
      this.openUnitPriceKeypad('chip-price', { focusDom: true });
      return;
    }

    const rateNum = Number(rateRaw);
    const chipNum = Number(chipRaw);
    try {
      const rateChanged = rateNum !== session.rate();
      const chipChanged = chipNum !== session.chipPrice();
      if (isFree) {
        if (rateChanged) {
          this.#store.updateFreeSessionRate(session.id(), rateNum);
        }
        if (chipChanged) {
          this.#store.updateFreeSessionChipPrice(session.id(), chipNum);
        }
        if (rateChanged || chipChanged) {
          this.enqueueCloudFreeSessionMutation(session.id(), 'UPDATE_RATES', {
            pointRateAmount: rateNum,
            chipRateAmount: chipNum,
          });
        }
      } else {
        if (rateChanged) {
          this.#store.updateSessionRate(session.id(), rateNum);
        }
        if (chipChanged) {
          this.#store.updateSessionChipPrice(session.id(), chipNum);
        }
        if (rateChanged || chipChanged) {
          this.enqueueCloudSessionMutation(session.id(), 'UPDATE_RATES', {
            pointRateAmount: rateNum,
            chipRateAmount: chipNum,
          });
        }
      }
      this.#unitPriceKeypad = null;
      this.#keypadOverwriteNext = false;
      this.render();
      this.applyPendingPwaReloadIfSafe();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.showToast(msg, { isError: true });
    }
  }

  /**
   * 場代立替ドラフト文字列または整数値から文字色トーン区分（正数標準・0補助・負数赤字）を判定して返す。
   * 編集中ドラフトおよび確定後の `場代立替` 入力欄の文字色同期に用いる（RULE-CMN-003）。
   * @param {string|number} rawValue 判定対象の値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  resolveFeePaidTone(rawValue) {
    const text = String(rawValue ?? '').trim();
    if (text === '-') {
      return 'negative';
    }
    if (/^-?\d+$/.test(text)) {
      const num = Number(text);
      if (num > 0) return 'positive';
      if (num < 0) return 'negative';
    }
    return 'zero';
  }

  /**
   * 対局集計画面（`00200`）の場代立替入力欄向けに、モーダルなしの画面下部固定アプリ内数値キーパッドを起動または欄切替する。
   * 符号付き整数（`±` 有効）入力に対応し、既存の `.app-shell` へ差分DOM挿入することでフォーカスとイベント連続性を維持する（RULE-00100-016）。
   * @param {string} playerId 選択対象の参加メンバーID
   * @param {{ focusDom?: boolean }} [options] DOMフォーカス制御オプション
   */
  openFeePaidKeypad(playerId, options = {}) {
    if (this.isReadOnlyShareMode()) return;
    const session = this.#store.currentSession();
    if (!session || this.#activeScreen !== '00200' || this.#activeModal !== null) return;
    if (!session.hasParticipant(playerId)) {
      throw new Error(`セッション外の場代立替入力欄である: ${String(playerId)}`);
    }

    const { focusDom = true } = options;
    const wasOpen = this.#feePaidKeypad !== null && this.#feePaidKeypad.sessionId === session.id();
    if (!wasOpen) {
      /** @type {Record<string, string>} */
      const draftByPlayerId = {};
      for (const pid of session.participantIdsIterable()) {
        draftByPlayerId[pid] = String(session.feePaidOf(pid));
      }
      this.#feePaidKeypad = {
        sessionId: session.id(),
        activePlayerId: playerId,
        draftByPlayerId,
      };
      this.#keypadOverwriteNext = true;
      const appShell = this.#root.querySelector('.app-shell');
      if (appShell) {
        appShell.classList.add('has-fee-paid-keypad');
        if (!appShell.querySelector('[data-fee-paid-keypad]')) {
          const doc = this.#root.ownerDocument || document;
          const wrapper = doc.createElement('div');
          wrapper.innerHTML = this.renderNumericKeypadHtml({ allowSign: true, isFeePaidDock: true });
          const dockEl = wrapper.children[0];
          if (dockEl) {
            appShell.appendChild(dockEl);
          }
        }
      }
      this.syncFeePaidKeypadDom();
    } else {
      this.#feePaidKeypad.activePlayerId = playerId;
      this.#keypadOverwriteNext = true;
      this.syncFeePaidKeypadDom();
    }

    const inputEl = this.#root.querySelector(`#fee-paid-${CSS.escape(playerId)}`);
    if (focusDom && inputEl && document.activeElement !== inputEl && typeof inputEl.focus === 'function') {
      inputEl.focus({ preventScroll: true });
    }
    this.moveCaretToEnd(inputEl);
  }

  /**
   * 場代立替入力用の下部固定アプリ内数値キーパッドをDOM差分更新で閉じ、未確定の編集値を破棄して元の保存値へ戻す。
   * 外側タップ・`Escape` キー・他操作・モーダル起動または画面遷移時に呼び出す（RULE-00100-016）。
   * @param {{ deferPwaReload?: boolean }} [options] 閉鎖直後の保留中PWA再読み込みを抑止するオプション
   */
  closeFeePaidKeypad(options = {}) {
    if (this.#feePaidKeypad === null) return;
    this.#feePaidKeypad = null;
    this.#keypadOverwriteNext = false;

    const appShell = this.#root.querySelector('.app-shell');
    if (appShell) {
      appShell.classList.remove('has-fee-paid-keypad');
      for (const dock of appShell.querySelectorAll('[data-fee-paid-keypad]')) {
        dock.remove();
      }
    }
    for (const row of this.#root.querySelectorAll('[data-fee-paid-row]')) {
      row.classList.remove('is-keypad-active');
    }
    const session = this.#store.currentSession();
    if (session) {
      for (const pid of session.participantIdsIterable()) {
        const inputEl = this.#root.querySelector(`#fee-paid-${CSS.escape(pid)}`);
        if (inputEl) {
          const savedVal = session.feePaidOf(pid);
          inputEl.value = String(savedVal);
          const tone = this.resolveFeePaidTone(savedVal);
          inputEl.classList.remove('tone-positive', 'tone-zero', 'tone-negative');
          inputEl.classList.add(`tone-${tone}`);
        }
      }
    }
    if (!options?.deferPwaReload) {
      this.applyPendingPwaReloadIfSafe();
    }
  }

  /**
   * 場代立替行の選択ハイライトクラス・入力値・文字色トーンをDOM差分同期する。
   */
  syncFeePaidKeypadDom() {
    const activePid = this.#feePaidKeypad?.activePlayerId ?? null;
    for (const row of this.#root.querySelectorAll('[data-fee-paid-row]')) {
      row.classList.toggle('is-keypad-active', row.dataset.feePaidRow === activePid);
    }
    if (this.#feePaidKeypad !== null) {
      for (const [pid, draftVal] of Object.entries(this.#feePaidKeypad.draftByPlayerId)) {
        const inputEl = this.#root.querySelector(`#fee-paid-${CSS.escape(pid)}`);
        if (inputEl) {
          if (inputEl.value !== draftVal) {
            inputEl.value = draftVal;
          }
          const tone = this.resolveFeePaidTone(draftVal);
          inputEl.classList.remove('tone-positive', 'tone-zero', 'tone-negative');
          inputEl.classList.add(`tone-${tone}`);
        }
      }
    }
  }

  /**
   * 場代立替キーパッドからの入力文字列を符号付き整数サニタイズ後にドラフトおよび入力欄DOMへ反映する。
   * @param {string} playerId 対象メンバーID
   * @param {string} rawNextValue 反映する文字列
   */
  applyFeePaidFieldValue(playerId, rawNextValue) {
    if (this.#feePaidKeypad === null) return;
    const sanitized = this.sanitizeIntegerInput(rawNextValue, 'signed-int');
    this.#feePaidKeypad.draftByPlayerId[playerId] = sanitized;
    this.syncFeePaidKeypadDom();
    const inputEl = this.#root.querySelector(`#fee-paid-${CSS.escape(playerId)}`);
    this.moveCaretToEnd(inputEl);
  }

  /**
   * 場代立替入力用の下部固定アプリ内数値キーパッド押下を処理する（RULE-00100-016）。
   * 符号付き整数入力のため `±` を有効とし、数字・符号切替・1文字削除・欄クリア・メンバー間前後移動・確定を実行する。
   * @param {string} key 押下キー識別子
   */
  handleFeePaidKeypadPress(key) {
    if (this.#feePaidKeypad === null) return;
    if (key === 'submit') {
      this.submitFeePaidKeypad();
      return;
    }
    const session = this.#store.currentSession();
    if (!session || session.id() !== this.#feePaidKeypad.sessionId) {
      this.closeFeePaidKeypad();
      return;
    }
    const participantIds = [...session.participantIdsIterable()];
    if (participantIds.length === 0) return;

    if (key === 'prev' || key === 'next') {
      const currentIdx = participantIds.indexOf(this.#feePaidKeypad.activePlayerId);
      const delta = key === 'next' ? 1 : -1;
      const nextIdx = (currentIdx + delta + participantIds.length) % participantIds.length;
      this.openFeePaidKeypad(participantIds[nextIdx], { focusDom: true });
      return;
    }

    const pid = this.#feePaidKeypad.activePlayerId;
    const current = String(this.#feePaidKeypad.draftByPlayerId[pid] ?? '').trim();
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

    this.applyFeePaidFieldValue(pid, nextVal);
  }

  /**
   * 編集中の全メンバーの場代立替ドラフトを検証し、正常時のみ一括保存してキーパッドを閉じる（RULE-00100-016）。
   * 空欄・`-` のみ・非整数が1件でも含まれる場合はエラーを通知して確定を拒否し、対象欄を選択してキーパッドを維持する。
   */
  submitFeePaidKeypad() {
    if (this.#feePaidKeypad === null) return;
    const session = this.#store.currentSession();
    if (!session || session.id() !== this.#feePaidKeypad.sessionId) {
      this.closeFeePaidKeypad();
      return;
    }

    const participantIds = [...session.participantIdsIterable()];
    /** @type {Record<string, number>} */
    const feePaymentMap = {};
    let hasAnyChange = false;
    for (const pid of participantIds) {
      const raw = String(this.#feePaidKeypad.draftByPlayerId[pid] ?? '').trim();
      if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
        this.showToast('場代立替は1P単位の整数で入力してください。', { isError: true });
        this.openFeePaidKeypad(pid, { focusDom: true });
        return;
      }
      const parsed = Number(raw);
      const normalized = Object.is(parsed, -0) ? 0 : parsed;
      feePaymentMap[pid] = normalized;
      if (normalized !== session.feePaidOf(pid)) {
        hasAnyChange = true;
      }
    }

    try {
      if (hasAnyChange) {
        this.#store.updateSessionFeePayments(session.id(), feePaymentMap);
        if (this.isCloudSyncActive() && this.#cloudClient.sessionMeta(session.id()) !== null) {
          this.enqueueCloudSessionMutation(session.id(), 'UPDATE_TABLE_FEES', {
            participants: participantIds.map((pid) => ({
              slotNo: this.#cloudClient.resolveSlotNoForLocalPlayer(session.id(), pid),
              tableFeePaidAmount: feePaymentMap[pid],
            })),
          });
        }
      }
      this.#feePaidKeypad = null;
      this.#keypadOverwriteNext = false;
      this.render();
      this.applyPendingPwaReloadIfSafe();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.showToast(msg, { isError: true });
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
      const tableSize = session ? session.gameFormat().tableSize() : 0;
      if (
        session &&
        draft.participantIds.length === tableSize &&
        draft.participantIds.includes(playerId) &&
        draft.lastEditedPlayerId !== playerId
      ) {
        const targetEntry = draft.entriesByPlayer.get(playerId);
        const targetText = targetEntry?.hundredsInput === null ? '' : String(targetEntry?.hundredsInput ?? '').trim();
        if (session.isPointInput()) {
          if (targetEntry && targetText !== '-' && !targetText.endsWith('.')) {
            const draftInputs = draft.participantIds.map((id) => {
              const e = draft.entriesByPlayer.get(id);
              const text = e.hundredsInput === null ? null : String(e.hundredsInput).trim();
              return {
                playerId: id,
                pointInput: text === '' ? null : text,
                autoFilled: e.autoFilled,
                manuallyEdited: e.manuallyEdited,
              };
            });
            const hasInvalidOther = draftInputs.some(
              (item) =>
                item.playerId !== playerId &&
                (item.pointInput === null || !/^-?\d+(\.\d)?$/.test(item.pointInput))
            );
            if (!hasInvalidOther && (targetText === '' || /^-?\d+(\.\d)?$/.test(targetText))) {
              const filledRes = session.fillFocusedPointDraftSlot(draftInputs, playerId, {
                lastEditedPlayerId: draft.lastEditedPlayerId,
              });
              if (filledRes.filled) {
                const updatedTarget = filledRes.entries.find((item) => item.playerId === playerId);
                if (updatedTarget) {
                  targetEntry.hundredsInput = updatedTarget.pointInput;
                  targetEntry.autoFilled = updatedTarget.autoFilled;
                  targetEntry.manuallyEdited = updatedTarget.manuallyEdited;
                  draft.lastEditedPlayerId = null;
                  const inputEl = this.#modalRoot.querySelector(`[data-inline-score="${CSS.escape(playerId)}"]`);
                  if (inputEl) {
                    inputEl.value = updatedTarget.pointInput ?? '';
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
        } else if (targetEntry && targetText !== '-') {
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
            const rule = session.resolveRule(this.#store.rules());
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

    const selector =
      this.#activeModal?.type === 'halfGame'
        ? `[data-inline-score="${CSS.escape(playerId)}"]`
        : `#modal-chip-${CSS.escape(playerId)}`;
    const inputEl = this.#modalRoot.querySelector(selector);
    if (focusDom && inputEl && document.activeElement !== inputEl && typeof inputEl.focus === 'function') {
      inputEl.focus({ preventScroll: true });
    }
    this.moveCaretToEnd(inputEl);
  }

  /**
   * アプリ内数値キーパッドまたは物理キーボード1打鍵目上書きによって算出した文字列を選択中ドラフトへ反映する。
   * 許可文字サニタイズ後にDOM入力値と内部ドラフト状態を同期し、再描画を行わず差分更新する。
   * @param {string} playerId 対象プレイヤーID
   * @param {string} rawNextValue 反映する入力文字列
   */
  applyKeypadFieldValue(playerId, rawNextValue) {
    const isPointHalfGame =
      this.#activeModal?.type === 'halfGame' && Boolean(this.#store.currentSession()?.isPointInput());
    const sanitized = this.sanitizeIntegerInput(
      rawNextValue,
      isPointHalfGame ? 'signed-decimal-1' : 'signed-int'
    );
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
      this.moveCaretToEnd(inputEl);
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
      this.moveCaretToEnd(inputEl);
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
    const isPointHalfGame =
      this.#activeModal.type === 'halfGame' && Boolean(this.#store.currentSession()?.isPointInput());
    const current =
      this.#activeModal.type === 'halfGame'
        ? String(this.#inlineDraft?.entriesByPlayer.get(pid)?.hundredsInput ?? '').trim()
        : String(this.#activeModal.draftChips?.[pid] ?? '').trim();

    let nextVal = current;
    if (/^[0-9]$/.test(key)) {
      if (this.#keypadOverwriteNext) {
        nextVal = key;
        this.#keypadOverwriteNext = false;
      } else if (isPointHalfGame && current.includes('.')) {
        nextVal = /\.\d$/.test(current) ? current : `${current}${key}`;
      } else if (current === '' || current === '0') {
        nextVal = key;
      } else if (current === '-' || current === '-0') {
        nextVal = key === '0' ? '-0' : `-${key}`;
      } else {
        nextVal = `${current}${key}`;
      }
    } else if (key === '.') {
      if (!isPointHalfGame) {
        throw new Error('小数点キーはポイント入力時のみ使用できる');
      }
      if (this.#keypadOverwriteNext) {
        nextVal = '0.';
        this.#keypadOverwriteNext = false;
      } else if (current === '') {
        nextVal = '0.';
      } else if (current === '-') {
        nextVal = '-0.';
      } else if (current.includes('.')) {
        nextVal = current;
      } else {
        nextVal = `${current}.`;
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
    } else {
      this.moveCaretToEnd(target);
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
    if (this.#unitPriceKeypad !== null) {
      this.closeUnitPriceKeypad({ deferPwaReload: true });
    }
    if (this.#feePaidKeypad !== null) {
      this.closeFeePaidKeypad({ deferPwaReload: true });
    }
    if (this.#activeScreen === '00500') {
      this.#activeSwipeGesture = null;
      this.closeAllSwipeSessionCards();
    }
    this.#activeModal = modalState;
    this.lockBodyScroll();
    this.renderModal();
  }

  /**
   * クラウド同期モーダルまたはアカウント削除モーダルが通信処理中で閉鎖を抑止すべき状態かを判定する。
   * @returns {boolean} 通信中のクラウド確認モーダルであれば `true`
   */
  isCloudModalBusy() {
    return (
      this.#isSubmitting &&
      (this.#activeModal?.type === 'initialSelf' ||
        this.#activeModal?.type === 'cloudInitialSync' ||
        this.#activeModal?.type === 'deleteAccount' ||
        this.#activeModal?.type === 'syncConflict' ||
        this.#activeModal?.type === 'publicShare' ||
        this.#activeModal?.type === 'publicShareOpen' ||
        this.#activeModal?.type === 'publicShareJoin' ||
        this.#activeModal?.type === 'friendDetail' ||
        this.#activeModal?.type === 'guestClaimCreate' ||
        this.#activeModal?.type === 'duplicateSharedSession' ||
        ((this.#activeModal?.type === 'rule' || this.#activeModal?.type === 'freeRule') &&
          this.isCloudSyncActive()) ||
        (this.#activeModal?.type === 'session' &&
          this.#activeModal?.mode === 'create' &&
          this.isCloudSyncActive()))
    );
  }

  /**
   * 現在開いている共通モーダルを閉じ、サブモーダル時は親の対局設定モーダルへ復帰する。
   * クラウド通信中の確認モーダルは `force: true` が指定されない限り閉鎖を抑止し、初回統合モーダルが未選択のまま閉じられた場合は既存ローカルデータを保持したまま同期中断エラーを明示通知する（`RULE-CLD-003`）。
   * @param {{ deferPwaReload?: boolean, closeAll?: boolean, force?: boolean }} [options] 閉鎖オプション
   */
  closeModal(options = {}) {
    if (!options?.force && this.isCloudModalBusy()) {
      return;
    }
    if (
      !options?.closeAll &&
      this.#activeModal &&
      this.#activeModal.parentSessionModal
    ) {
      this.#activeModal = this.#activeModal.parentSessionModal;
      this.renderModal();
      return;
    }
    const wasPendingInitialSyncAborted =
      !options?.force &&
      this.#activeModal?.type === 'cloudInitialSync' &&
      this.#pendingCloudInitialSync;
    this.#activeModal = null;
    this.#keypadActivePlayerId = null;
    this.#keypadOverwriteNext = false;
    this.#unitPriceKeypad = null;
    this.#feePaidKeypad = null;
    this.#modalRoot.innerHTML = '';
    this.#editingGameId = null;
    this.unlockBodyScroll();
    if (wasPendingInitialSyncAborted) {
      const abortMsg =
        '初回クラウド同期の選択が未完了のため同期を中断しました。既存のローカルデータは保持されています。「アカウント」タブから同期方式を再選択できます。';
      this.#inlineBannerError = abortMsg;
      this.showToast(abortMsg, { isError: true });
      this.render({ skipModal: true });
    }
    if (!options?.deferPwaReload) {
      this.applyPendingPwaReloadIfSafe();
    }
  }

  /**
   * 現在選択中の対局セッション向けに新規半荘入力ドラフトを初期化する。
   * 入力枠の並び順と既定の同点優先順はいずれもスコア帳列順の半荘参加人数（4人セットは4人・3人セットは3人）で初期化する。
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
   * 素点・ポイント入力枠（4人セットは4枠・3人セットは3枠）の並び順はスコア帳の列順で固定し、保存済みの同点優先順は `seatOrderIds` へ別保持する。
   * @param {string} gameId 編集対象の半荘ID
   */
  startInlineEditGame(gameId) {
    if (this.isReadOnlyShareMode()) return;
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
        hundredsInput: entry.isPointEntry()
          ? entry.directPoint().toInputString()
          : entry.rawScore().toHundredsString(),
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
   * 対局形式に応じた半荘参加人数（4人または3人）の初期選択と空欄ドラフトを用意し、先頭参加者をキーパッド選択状態としてモーダル表示する。
   */
  openNewHalfGameModal() {
    if (this.isReadOnlyShareMode()) return;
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
    if (this.isReadOnlyShareMode()) return;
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
   * フリー対局の半荘追加ポップアップ（着順1タップ＋下部固定数値キーパッドによる0.1ptスコア入力）を開く（`RULE-FREE-004`）。
   */
  openNewFreeHalfGameModal() {
    const freeSession = this.#store.currentFreeSession();
    if (!freeSession) return;
    this.#keypadActivePlayerId = null;
    this.#keypadOverwriteNext = true;
    this.openModal({
      type: 'freeHalfGame',
      mode: 'create',
      gameId: null,
      title: `#${freeSession.gameCount() + 1} 半荘追加`,
      tablePlayerCount: freeSession.tablePlayerCount(),
      finishRank: null,
      pointInput: '',
    });
  }

  /**
   * フリー対局の既存半荘編集ポップアップを開く（`RULE-FREE-004`）。
   * @param {string} freeGameId 編集対象のフリー半荘ID
   */
  startEditFreeGame(freeGameId) {
    const freeSession = this.#store.currentFreeSession();
    if (!freeSession) return;
    const game = freeSession.gameById(freeGameId);
    this.#keypadActivePlayerId = null;
    this.#keypadOverwriteNext = true;
    this.openModal({
      type: 'freeHalfGame',
      mode: 'edit',
      gameId: game.id(),
      title: `#${game.gameNumber()} 半荘編集`,
      tablePlayerCount: freeSession.tablePlayerCount(),
      finishRank: game.finishRank(),
      pointInput: game.point().format({ signed: false }),
    });
  }

  /**
   * フリー対局のセッション合計チップ枚数入力ポップアップを開く（`RULE-FREE-004`）。
   */
  openFreeChipModal() {
    const freeSession = this.#store.currentFreeSession();
    if (!freeSession) return;
    this.#keypadActivePlayerId = null;
    this.#keypadOverwriteNext = true;
    this.openModal({
      type: 'freeChip',
      currentChipDelta: freeSession.chipDelta(),
      draftChipDelta: String(freeSession.chipDelta()),
    });
  }

  /**
   * フリー半荘ポップアップのスコア入力値をサニタイズしてドラフトおよび入力欄DOMへ反映する。
   * @param {string} rawNextValue 反映するスコア文字列
   */
  applyFreeHalfGamePointValue(rawNextValue) {
    if (this.#activeModal?.type !== 'freeHalfGame') return;
    const sanitized = this.sanitizeIntegerInput(rawNextValue, 'signed-decimal-1');
    this.#activeModal.pointInput = sanitized;
    const inputEl = this.#modalRoot.querySelector('#free-game-point-input');
    if (inputEl && inputEl.value !== sanitized) {
      inputEl.value = sanitized;
    }
    this.syncFreeHalfGameModalDom();
    this.moveCaretToEnd(inputEl);
  }

  /**
   * フリー半荘ポップアップ内の着順ボタン選択状態とスコア状態表示をDOM差分同期する。
   */
  syncFreeHalfGameModalDom() {
    if (this.#activeModal?.type !== 'freeHalfGame') return;
    const rank = this.#activeModal.finishRank;
    for (const btn of this.#modalRoot.querySelectorAll('[data-action="select-free-game-rank"]')) {
      btn.setAttribute('aria-pressed', Number(btn.dataset.finishRank) === rank ? 'true' : 'false');
    }
    const statusEl = this.#modalRoot.querySelector('[data-free-game-status]');
    if (statusEl) {
      const val = String(this.#activeModal.pointInput ?? '').trim();
      if (rank === null) {
        statusEl.textContent = '着順を選択し、スコア(pt)を入力してください';
        statusEl.className = 'inline-diff-status muted';
      } else if (val === '') {
        statusEl.textContent = `${rank}着 / スコア(pt)を入力してください`;
        statusEl.className = 'inline-diff-status muted';
      } else if (!/^-?\d+(\.\d)?$/.test(val)) {
        statusEl.textContent = 'スコアは0.1pt単位の数値で入力してください';
        statusEl.className = 'inline-diff-status tone-negative';
      } else {
        const pv = new PointValue(Number(val));
        statusEl.textContent = `${rank}着 / ${pv.format({ signed: true })}pt`;
        statusEl.className = `inline-diff-status num tone-${pv.displayTone('signed')}`;
      }
    }
  }

  /**
   * フリー半荘ポップアップの下部固定数値キーパッド押下を処理する（`RULE-00100-016`・`RULE-FREE-004`）。
   * @param {string} key 押下キー識別子
   */
  handleFreeHalfGameKeypadPress(key) {
    if (this.#activeModal?.type !== 'freeHalfGame') return;
    if (key === 'submit') {
      this.submitFreeHalfGame();
      return;
    }
    if (key === 'prev' || key === 'next') {
      const inputEl = this.#modalRoot.querySelector('#free-game-point-input');
      if (inputEl && typeof inputEl.focus === 'function') {
        inputEl.focus({ preventScroll: true });
      }
      this.moveCaretToEnd(inputEl);
      return;
    }

    const current = String(this.#activeModal.pointInput ?? '').trim();
    let nextVal = current;
    if (/^[0-9]$/.test(key)) {
      if (this.#keypadOverwriteNext) {
        nextVal = key;
        this.#keypadOverwriteNext = false;
      } else if (current.includes('.')) {
        nextVal = /\.\d$/.test(current) ? current : `${current}${key}`;
      } else if (current === '' || current === '0') {
        nextVal = key;
      } else if (current === '-' || current === '-0') {
        nextVal = key === '0' ? '-0' : `-${key}`;
      } else {
        nextVal = `${current}${key}`;
      }
    } else if (key === '.') {
      if (this.#keypadOverwriteNext) {
        nextVal = '0.';
        this.#keypadOverwriteNext = false;
      } else if (current === '') {
        nextVal = '0.';
      } else if (current === '-') {
        nextVal = '-0.';
      } else if (current.includes('.')) {
        nextVal = current;
      } else {
        nextVal = `${current}.`;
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

    this.applyFreeHalfGamePointValue(nextVal);
  }

  /**
   * フリー半荘の着順・スコア入力を検証し、新規追加または更新を確定保存してクラウド同期キューへ積載する（`RULE-FREE-004`・`RULE-FREE-009`）。
   */
  submitFreeHalfGame() {
    if (this.#isSubmitting || this.#activeModal?.type !== 'freeHalfGame') return;
    const freeSession = this.#store.currentFreeSession();
    if (!freeSession) return;
    const modal = this.#activeModal;
    const rank = modal.finishRank;
    const rawPoint = String(modal.pointInput ?? '').trim();

    if (
      typeof rank !== 'number' ||
      !Number.isSafeInteger(rank) ||
      rank < 1 ||
      rank > freeSession.tablePlayerCount()
    ) {
      this.showToast(`着順（1着〜${freeSession.tablePlayerCount()}着）を選択してください。`, {
        isError: true,
      });
      return;
    }
    if (rawPoint === '' || !/^-?\d+(\.\d)?$/.test(rawPoint)) {
      this.showToast('スコアは0.1pt単位の数値で入力してください。', { isError: true });
      return;
    }

    this.#isSubmitting = true;
    try {
      const pointValue = new PointValue(Number(rawPoint));
      if (modal.mode === 'edit' && modal.gameId) {
        this.#store.updateFreeGame(freeSession.id(), modal.gameId, {
          finishRank: rank,
          point: pointValue,
        });
        this.enqueueCloudFreeSessionMutation(freeSession.id(), 'UPDATE_FREE_GAME', {
          freeGameId: modal.gameId,
          finishRankNo: rank,
          directPointTenth: pointValue.tenths(),
        });
        this.#isSubmitting = false;
        this.closeModal({ deferPwaReload: true });
        this.showToast('半荘を更新しました。');
        this.render();
      } else {
        const newGameId = this.generateId('fgame');
        this.#store.addFreeGame(freeSession.id(), {
          id: newGameId,
          finishRank: rank,
          point: pointValue,
        });
        this.enqueueCloudFreeSessionMutation(freeSession.id(), 'ADD_FREE_GAME', {
          freeGameId: newGameId,
          finishRankNo: rank,
          directPointTenth: pointValue.tenths(),
        });
        this.#isSubmitting = false;
        this.closeModal({ deferPwaReload: true });
        this.showToast('半荘を追加しました。');
        this.render();
      }
    } catch (err) {
      this.#isSubmitting = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.showToast(msg, { isError: true });
    } finally {
      this.#isSubmitting = false;
      this.applyPendingPwaReloadIfSafe();
    }
  }

  /**
   * フリー対局チップポップアップの入力値をサニタイズしてドラフトおよび入力欄DOMへ反映する。
   * @param {string} rawNextValue 反映するチップ枚数文字列
   */
  applyFreeChipValue(rawNextValue) {
    if (this.#activeModal?.type !== 'freeChip') return;
    const sanitized = this.sanitizeIntegerInput(rawNextValue, 'signed-int');
    this.#activeModal.draftChipDelta = sanitized;
    const inputEl = this.#modalRoot.querySelector('#free-chip-delta-input');
    if (inputEl && inputEl.value !== sanitized) {
      inputEl.value = sanitized;
    }
    this.syncFreeChipModalDom();
    this.moveCaretToEnd(inputEl);
  }

  /**
   * フリー対局チップポップアップの入力トーン表示をDOM差分同期する。
   */
  syncFreeChipModalDom() {
    if (this.#activeModal?.type !== 'freeChip') return;
    const inputEl = this.#modalRoot.querySelector('#free-chip-delta-input');
    if (inputEl) {
      const tone = this.chipToneClass(this.#activeModal.draftChipDelta);
      inputEl.classList.remove('tone-positive', 'tone-negative', 'tone-zero');
      inputEl.classList.add(tone);
    }
  }

  /**
   * フリー対局チップポップアップの下部固定数値キーパッド押下を処理する（`RULE-00100-016`・`RULE-FREE-004`）。
   * @param {string} key 押下キー識別子
   */
  handleFreeChipKeypadPress(key) {
    if (this.#activeModal?.type !== 'freeChip') return;
    if (key === 'submit') {
      this.submitFreeChipModal();
      return;
    }
    if (key === 'prev' || key === 'next') {
      const inputEl = this.#modalRoot.querySelector('#free-chip-delta-input');
      if (inputEl && typeof inputEl.focus === 'function') {
        inputEl.focus({ preventScroll: true });
      }
      this.moveCaretToEnd(inputEl);
      return;
    }

    const current = String(this.#activeModal.draftChipDelta ?? '').trim();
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

    this.applyFreeChipValue(nextVal);
  }

  /**
   * フリー対局のセッション合計チップ増減枚数を検証して保存し、クラウド同期キューへ積載する（`RULE-FREE-004`・`RULE-FREE-009`）。
   */
  submitFreeChipModal() {
    if (this.#isSubmitting || this.#activeModal?.type !== 'freeChip') return;
    const freeSession = this.#store.currentFreeSession();
    if (!freeSession) return;
    const raw = String(this.#activeModal.draftChipDelta ?? '').trim();
    if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
      this.showToast('チップ増減枚数は1枚単位の整数で入力してください。', { isError: true });
      return;
    }
    const chipNum = Object.is(Number(raw), -0) ? 0 : Number(raw);
    this.#isSubmitting = true;
    try {
      this.#store.updateFreeSessionChipDelta(freeSession.id(), chipNum);
      this.enqueueCloudFreeSessionMutation(freeSession.id(), 'UPDATE_CHIPS', {
        chipDeltaCount: chipNum,
      });
      this.#isSubmitting = false;
      this.closeModal({ deferPwaReload: true });
      this.showToast('チップ枚数を更新しました。');
      this.render();
    } catch (err) {
      this.#isSubmitting = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.showToast(msg, { isError: true });
    } finally {
      this.#isSubmitting = false;
      this.applyPendingPwaReloadIfSafe();
    }
  }

  /**
   * 対局一覧画面（`00500`）の常時絞り込みバーの初期状態を生成する。
   * 通算成績画面（`00600`）の絞り込み状態とは独立して管理する。
   * @returns {{
   *   memberQuery: string,
   *   period: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate: string,
   *   endDate: string,
   *   ruleId: string,
   *   startDateBadInput: boolean,
   *   endDateBadInput: boolean
   * }} 対局一覧絞り込みの初期状態
   */
  createInitialSessionListFilter() {
    return {
      memberQuery: '',
      period: 'all',
      startDate: '',
      endDate: '',
      gameFormat: 'all',
      ruleId: '',
      selfOnly: false,
      startDateBadInput: false,
      endDateBadInput: false,
    };
  }

  /**
   * 通算成績画面および対戦相手別成績画面で共有する対局セッション絞り込み条件の初期状態オブジェクトを生成して返す。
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
   * 通算成績画面および対戦相手別成績画面の絞り込み条件・開閉状態・表示対象プレイヤーを初期値へ戻す。
   * 全データ初期化およびJSONバックアップ上書き復元時に呼び出す。
   */
  resetAllStatsState() {
    this.#sessionListFilter = this.createInitialSessionListFilter();
    this.#activeRuleFormat = GameFormat.FOUR_PLAYER.code();
    this.#statsGameFormat = GameFormat.FOUR_PLAYER.code();
    this.#statsFreeTableSize = 4;
    this.#activeSessionKind = 'set';
    this.#statsFilter = this.createInitialStatsFilter();
    this.#careerPlayerId = null;
    this.#careerTrendGranularity = null;
    this.#careerTrendYear = null;
    this.#careerTrendSelectedKey = null;
    this.#fourPlayerStatsOpen = true;
    this.resetSwipeState();
  }

  /**
   * 設定・台帳管理画面（`00400`）の計算ルールタブで表示する対局形式（`FOUR_PLAYER` / `THREE_PLAYER`）を切り替える。
   * 未定義の対局形式区分が指定された場合は暗黙補完せず例外を送出して停止する。
   * @param {'FOUR_PLAYER'|'THREE_PLAYER'|GameFormat} nextFormatCode 切替先の対局形式区分
   */
  setActiveRuleFormat(nextFormatCode) {
    if (nextFormatCode === 'FREE') {
      this.#activeRuleFormat = 'FREE';
      return;
    }
    const nextFormat = GameFormat.of(nextFormatCode);
    this.#activeRuleFormat = nextFormat.code();
  }

  /**
   * 通算成績画面（`00600`）および対戦相手別成績画面（`00700`）の集計対局形式（`FOUR_PLAYER` / `THREE_PLAYER` / `FREE`）を切り替える。
   * 選択中の特定計算ルールが切替先形式（フリー時は選択中卓人数）と一致しない場合は `すべてのルール`（`''`）へ戻し、推移粒度および対象年選択を再判定状態へ初期化する（`RULE-00600-001`・`004`・`RULE-FREE-007`）。
   * @param {'FOUR_PLAYER'|'THREE_PLAYER'|'FREE'|GameFormat} nextFormatCode 切替先の対局形式区分
   */
  setStatsGameFormat(nextFormatCode) {
    if (nextFormatCode === 'FREE') {
      if (this.#activeScreen === '00700') {
        throw new Error('対戦相手別成績画面はフリー雀荘モード対象外です。');
      }
      if (this.#statsGameFormat === 'FREE') {
        return;
      }
      this.#statsGameFormat = 'FREE';
      if (this.#statsFilter.ruleId !== '') {
        const ruleMatches =
          this.#store.freeRules().has(this.#statsFilter.ruleId) &&
          this.#store.freeRules().getById(this.#statsFilter.ruleId).tablePlayerCount() ===
            this.#statsFreeTableSize;
        if (!ruleMatches) {
          this.#statsFilter.ruleId = '';
        }
      }
      this.resetCareerTrendSelection();
      return;
    }
    const nextFormat = GameFormat.of(nextFormatCode);
    if (this.#statsGameFormat === nextFormat.code()) {
      return;
    }
    this.#statsGameFormat = nextFormat.code();
    if (
      this.#statsFilter.ruleId !== '' &&
      this.#statsFilter.ruleId !== GameSession.POINT_INPUT_FILTER_ID
    ) {
      const ruleMatches =
        this.#store.rules().has(this.#statsFilter.ruleId) &&
        this.#store.rules().getById(this.#statsFilter.ruleId).gameFormat().equals(nextFormat);
      if (!ruleMatches) {
        this.#statsFilter.ruleId = '';
      }
    }
    this.resetCareerTrendSelection();
  }

  /**
   * 通算成績画面（`00600`）で `フリー` 選択時の卓人数サブ切替（`4` / `3`）を切り替える（`RULE-FREE-007`）。
   * 選択中のフリー用ルールが切替先卓人数と一致しない場合は `すべてのルール`（`''`）へ戻し、推移粒度および対象年選択を再判定状態へ初期化する。
   * @param {4|3} nextTableSize 切替先のフリー卓人数
   */
  setStatsFreeTableSize(nextTableSize) {
    if (nextTableSize !== 4 && nextTableSize !== 3) {
      throw new Error(`未定義のフリー卓人数区分である: ${String(nextTableSize)}`);
    }
    if (this.#statsFreeTableSize === nextTableSize) {
      return;
    }
    this.#statsFreeTableSize = nextTableSize;
    if (this.#statsGameFormat === 'FREE' && this.#statsFilter.ruleId !== '') {
      const ruleMatches =
        this.#store.freeRules().has(this.#statsFilter.ruleId) &&
        this.#store.freeRules().getById(this.#statsFilter.ruleId).tablePlayerCount() ===
          nextTableSize;
      if (!ruleMatches) {
        this.#statsFilter.ruleId = '';
      }
    }
    this.resetCareerTrendSelection();
  }

  /**
   * 登録プレイヤーが0人の状態で対局一覧画面（`00500`）を表示する際に初回自分登録モーダルを準備する。
   * 初回起動直後・全データ初期化後・他画面から `00500` へ遷移した際の0人検知に用いる。
   */
  prepareInitialSelfModalIfEmpty() {
    if (
      this.#bootError === null &&
      this.#activeScreen === '00500' &&
      this.#store.players().count() === 0 &&
      !this.#cloudClient.isAuthenticated() &&
      this.#activeModal === null
    ) {
      this.#activeModal = {
        type: 'initialSelf',
        name: '',
        errorMessage: null,
      };
      this.lockBodyScroll();
    }
  }

  /**
   * 自分のプレイヤー名（1〜16文字）を新規登録して「自分」に設定する初回自分登録モーダルを開く。
   * 登録プレイヤーが0人のときのみ起動し、0人時案内バナーからの再起動にも対応する。
   */
  openInitialSelfModal() {
    if (this.#store.players().count() > 0) return;
    this.openModal({
      type: 'initialSelf',
      name: '',
      errorMessage: null,
    });
  }

  /**
   * 設定・台帳管理画面（`00400`）の選択中タブを検証して切り替える。
   * 未定義のタブ区分値が指定された場合は既定タブへ補完せず例外を送出して停止する。
   * @param {'players'|'rules'|'data'|'account'} tabId 切替先の設定タブ区分
   */
  setActiveLedgerTab(tabId) {
    if (!['players', 'rules', 'data', 'account'].includes(tabId)) {
      throw new Error(`未定義の設定タブである: ${String(tabId)}`);
    }
    const previousTab = this.#activeLedgerTab;
    this.#activeLedgerTab = tabId;
    if (tabId === 'players') {
      this.#playerLedgerLimit = 20;
    }
    if (tabId === 'account' && (previousTab !== 'account' || this.#activeScreen === '00400')) {
      void this.refreshCloudStateIfStale();
    }
  }

  /**
   * 表示対象の画面IDを切り替え、第1階層戻り先・スワイプ露出状態・設定タブと段階表示上限・0人時モーダル状態を更新する。
   * 第1階層画面（`00500`・`00600`）への遷移時は設定画面（`00400`）からの戻り先として記録し、`00500` 以外へ遷移する際はスワイプ露出状態をリセットし、`00400` へ遷移した際は指定タブ（未指定時は `players`）とプレイヤー台帳表示上限 `20` 件を初期化し、他画面から `00500` へ遷移した際に登録0人であれば初回自分登録モーダルを準備する。
   * @param {'00500'|'00600'|'00700'|'00100'|'00200'|'00400'} screenId 遷移先の画面ID
   * @param {{ ledgerTab?: 'players'|'rules'|'data'|'account' }} [options] 遷移オプション
   */
  setActiveScreen(screenId, options = {}) {
    if (!['00500', '00600', '00700', '00100', '00200', '00400'].includes(screenId)) {
      throw new Error(`未定義の画面IDである: ${String(screenId)}`);
    }
    const previousScreen = this.#activeScreen;
    if (screenId !== '00100' && screenId !== '00200' && this.#readOnlyShareState !== null) {
      this.#readOnlyShareState = null;
    }
    if (screenId !== '00100' && this.#unitPriceKeypad !== null) {
      this.#unitPriceKeypad = null;
      this.#keypadOverwriteNext = false;
    }
    if (screenId !== '00200' && this.#feePaidKeypad !== null) {
      this.#feePaidKeypad = null;
      this.#keypadOverwriteNext = false;
    }
    if (screenId !== '00500') {
      this.resetSwipeState();
    }
    if (screenId === '00400') {
      const targetTab = Object.prototype.hasOwnProperty.call(options, 'ledgerTab')
        ? options.ledgerTab
        : 'players';
      this.setActiveLedgerTab(targetTab);
      this.#playerLedgerLimit = 20;
    }
    if (screenId === '00600' && previousScreen !== '00600' && previousScreen !== '00700') {
      this.resetCareerTrendSelection();
    }
    this.#activeScreen = screenId;
    this.syncSessionRoomConnection();
    if (screenId === '00500' && previousScreen !== '00500') {
      this.prepareInitialSelfModalIfEmpty();
      void this.refreshCloudStateIfStale();
    }
    this.applyPendingPwaReloadIfSafe();
  }

  /**
   * 画面全体を描画する。
   * 起動時または描画時のデータ不整合エラー検知時は暗黙上書きせず専用エラー画面で停止し、正常時は共通ヘッダーと現在画面を描画する。
   * @param {{ skipModal?: boolean }} [options] モーダル再描画省略オプション
   */
  render(options = {}) {
    const skipModal = Boolean(options?.skipModal);
    if (this.#bootError !== null) {
      this.syncSessionRoomConnection();
      this.#root.innerHTML = this.renderBootErrorScreen();
      if (!skipModal) {
        this.renderModal();
      }
      return;
    }

    let headerHtml = '';
    let bodyHtml = '';
    try {
      const isReadOnly = this.isReadOnlyShareMode();
      if (!isReadOnly) {
        if (this.#activeSessionKind === 'free') {
          const freeSession = this.#store.currentFreeSession();
          this.#feePaidKeypad = null;
          if (freeSession) {
            if (
              this.#unitPriceKeypad !== null &&
              (this.#unitPriceKeypad.sessionKind !== 'free' ||
                this.#unitPriceKeypad.sessionId !== freeSession.id())
            ) {
              this.#unitPriceKeypad = null;
              this.#keypadOverwriteNext = false;
            }
          } else {
            this.#unitPriceKeypad = null;
            if (this.#activeScreen === '00100' || this.#activeScreen === '00200') {
              this.setActiveScreen('00500');
            }
          }
        } else {
          const session = this.#store.currentSession();
          if (session && this.#inlineDraftSessionId !== session.id()) {
            this.resetInlineDraftForCurrentSession();
            if (
              this.#unitPriceKeypad !== null &&
              (this.#unitPriceKeypad.sessionKind !== 'set' ||
                this.#unitPriceKeypad.sessionId !== session.id())
            ) {
              this.#unitPriceKeypad = null;
              this.#keypadOverwriteNext = false;
            }
            if (this.#feePaidKeypad !== null && this.#feePaidKeypad.sessionId !== session.id()) {
              this.#feePaidKeypad = null;
              this.#keypadOverwriteNext = false;
            }
          } else if (!session) {
            this.#inlineDraft = null;
            this.#inlineDraftSessionId = null;
            this.#unitPriceKeypad = null;
            this.#feePaidKeypad = null;
            if (this.#activeScreen === '00100' || this.#activeScreen === '00200') {
              this.setActiveScreen('00500');
            }
          }
        }
      } else {
        this.#unitPriceKeypad = null;
        this.#feePaidKeypad = null;
        if (this.#activeScreen !== '00100' && this.#activeScreen !== '00200') {
          this.#activeScreen = '00100';
        }
      }

      if (this.#activeScreen === '00500') {
        bodyHtml = this.renderSessionListScreen();
      } else if (this.#activeScreen === '00600') {
        bodyHtml = this.renderCareerStatsScreen();
      } else if (this.#activeScreen === '00700') {
        bodyHtml = this.renderOpponentStatsScreen();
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
    const noticeBannerHtml = this.#inlineBannerNotice
      ? `<div class="banner banner-warning" role="status" data-cloud-notice><span>${this.escapeHtml(this.#inlineBannerNotice)}</span><button type="button" class="btn btn-ghost" data-action="clear-notice">閉じる</button></div>`
      : '';

    const showUnitPriceKeypad =
      !this.isReadOnlyShareMode() &&
      this.#activeScreen === '00100' &&
      this.#unitPriceKeypad !== null &&
      this.#activeModal === null;
    const showFeePaidKeypad =
      !this.isReadOnlyShareMode() &&
      this.#activeScreen === '00200' &&
      this.#feePaidKeypad !== null &&
      this.#activeModal === null;
    const bottomKeypadHtml = showUnitPriceKeypad
      ? this.renderNumericKeypadHtml({ allowSign: false, isUnitPriceDock: true })
      : showFeePaidKeypad
        ? this.renderNumericKeypadHtml({ allowSign: true, isFeePaidDock: true })
        : '';
    const showSessionFab = this.#activeScreen === '00500';
    const showScoreAddFab =
      !this.isReadOnlyShareMode() &&
      this.#activeScreen === '00100' &&
      this.hasActiveSessionForView();
    const hasFloatingPrimaryFab = showSessionFab || showScoreAddFab;
    const hasFixedHeader =
      this.#activeScreen === '00500' ||
      this.#activeScreen === '00600' ||
      this.#activeScreen === '00400' ||
      this.#activeScreen === '00700' ||
      this.#activeScreen === '00100' ||
      this.#activeScreen === '00200';
    const appShellClass = [
      'app-shell',
      hasFixedHeader ? 'has-fixed-header' : '',
      showUnitPriceKeypad ? 'has-unit-price-keypad' : '',
      showFeePaidKeypad ? 'has-fee-paid-keypad' : '',
      hasFloatingPrimaryFab ? 'has-session-fab' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const sessionFabHtml = showSessionFab
      ? '<button type="button" class="btn btn-primary session-fab-btn" data-action="open-new-session" aria-label="新規対局を作成" title="新規対局">＋</button>'
      : showScoreAddFab
        ? '<button type="button" class="btn btn-primary session-fab-btn" data-action="open-new-game-modal" aria-label="半荘を追加" title="半荘追加">＋</button>'
        : '';

    this.#root.innerHTML = `
      <div class="${appShellClass}">
        ${headerHtml}
        ${errorBannerHtml}
        ${noticeBannerHtml}
        <main class="main-content" id="main-content">
          ${bodyHtml}
        </main>
        <button type="button" class="btn scroll-top-btn" data-action="scroll-to-top" aria-label="ページのトップへ戻る" title="トップへ戻る">↑</button>
        ${sessionFabHtml}
        ${bottomKeypadHtml}
      </div>
    `;

    if (this.#activeScreen === '00500') {
      this.syncAllSwipeCardsDom();
    }

    if (!skipModal) {
      this.renderModal();
    }

    if (!options?.skipRoomSync) {
      this.syncSessionRoomConnection();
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
            <h1 class="app-title">雀卓</h1>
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
              <button type="button" class="btn btn-danger" data-action="open-confirm-init" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>全データを初期化</button>
            </div>
          </section>
        </main>
      </div>
    `;
  }

  /**
   * 現在の画面階層に応じた単一 `<h1>` を含む共通ヘッダーHTMLを組み立てる。
   * 第1階層（`00500`・`00600`・`00400`）は最上段1行にアプリ名 `雀卓` と `対局一覧`・`通算成績`・`設定`（承認待ち件数バッジ付き）の横並びナビゲーションを共通配置し、対戦相手別成績画面（`00700`）は `←` 戻るボタンと対象プレイヤー名見出し、1日の対局画面（`00100`・`00200`）は `←` 戻るボタン・同幅の `スコア帳`/`集計` タブ・`対局設定` ボタンを1行固定ヘッダーへ配置する。
   * @returns {string} 共通ヘッダーHTML
   */
  renderHeader() {
    if (
      this.#activeScreen === '00500' ||
      this.#activeScreen === '00600' ||
      this.#activeScreen === '00400'
    ) {
      const firstTierItems = [
        { id: '00500', label: '対局一覧' },
        { id: '00600', label: '通算成績' },
        { id: '00400', label: '設定' },
      ];
      const pendingApprovalCount = this.#cloudClient.pendingApprovalCount();
      const pendingBadgeHtml =
        pendingApprovalCount > 0
          ? `<span class="pending-badge num" data-pending-approval-badge aria-hidden="true">${pendingApprovalCount}</span>`
          : '';
      const settingsAriaLabel =
        pendingApprovalCount > 0
          ? ` aria-label="設定（承認待ち ${pendingApprovalCount}件）"`
          : '';
      return `
        <header class="app-header app-header-first-tier app-header-fixed">
          <div class="header-top header-first-tier-row">
            <h1 class="app-title">雀卓</h1>
            <nav class="nav-tabs first-tier-nav" aria-label="第1階層ナビゲーション">
              ${firstTierItems
                .map((item) => {
                  const isSettings = item.id === '00400';
                  const ariaAttr = isSettings ? settingsAriaLabel : '';
                  const innerHtml = isSettings
                    ? `<span>${item.label}</span>${pendingBadgeHtml}`
                    : item.label;
                  return `<button type="button" class="tab-btn first-tier-nav-btn${isSettings ? ' header-settings-btn' : ''}" data-action="switch-screen" data-screen="${item.id}" ${this.#activeScreen === item.id ? 'aria-current="page"' : ''}${ariaAttr}>${innerHtml}</button>`;
                })
                .join('')}
            </nav>
          </div>
        </header>
      `;
    }

    if (this.#activeScreen === '00700') {
      const targetPlayer = this.#store.resolveCareerTargetPlayer(this.#careerPlayerId);
      if (targetPlayer === null) {
        throw new Error('表示対象のプレイヤーが存在しない状態で対戦相手別成績ヘッダーを描画できない');
      }
      const isSelf = this.#store.players().isSelf(targetPlayer.id());
      return `
        <header class="app-header app-header-fixed">
          <div class="header-top">
            <button type="button" class="btn header-back-btn" data-action="switch-screen" data-screen="00600" aria-label="通算成績へ戻る" title="通算成績へ戻る">←</button>
            <h1 class="app-title detail-header-title" data-detail-player-heading>${this.renderPlayerNameWithSelfHtml(targetPlayer.name(), isSelf)}</h1>
          </div>
        </header>
      `;
    }

    if (this.isViewingFreeSession()) {
      const freeSession = this.#store.currentFreeSession();
      if (!freeSession) {
        throw new Error('選択中のフリー対局セッションが存在しない状態で1日の対局ヘッダーを描画できない');
      }
      const navItems = [
        { id: '00100', label: 'スコア帳' },
        { id: '00200', label: '集計' },
      ];
      return `
        <header class="app-header app-header-first-tier app-header-fixed">
          <div class="header-top header-first-tier-row session-fixed-header-row">
            <button type="button" class="btn session-header-nav-btn header-back-btn" data-action="switch-screen" data-screen="00500" aria-label="対局一覧へ戻る" title="対局一覧へ戻る">←</button>
            <div class="session-header-controls">
              <nav class="nav-tabs session-header-nav" aria-label="メインナビゲーション">
                ${navItems
                  .map(
                    (item) =>
                      `<button type="button" class="tab-btn session-header-nav-btn" data-action="switch-screen" data-screen="${item.id}" ${this.#activeScreen === item.id ? 'aria-current="page"' : ''}>${item.label}</button>`
                  )
                  .join('')}
              </nav>
              <button type="button" class="btn session-header-nav-btn" data-action="open-edit-session">対局設定</button>
            </div>
          </div>
        </header>
      `;
    }

    const activeStore = this.activeDisplayStore();
    const session = activeStore.currentSession();
    if (!session) {
      throw new Error('選択中の対局セッションが存在しない状態で1日の対局ヘッダーを描画できない');
    }

    const navItems = [
      { id: '00100', label: 'スコア帳' },
      { id: '00200', label: '集計' },
    ];

    if (this.isReadOnlyShareMode()) {
      return `
        <header class="app-header app-header-first-tier app-header-fixed" data-readonly-share-header>
          <div class="header-top header-first-tier-row session-fixed-header-row">
            <button type="button" class="btn session-header-nav-btn readonly-share-close-btn" data-action="close-readonly-share" aria-label="閲覧専用表示を閉じる">← 閉じる</button>
            <div class="session-header-controls">
              <nav class="nav-tabs session-header-nav" aria-label="閲覧専用ナビゲーション">
                ${navItems
                  .map(
                    (item) =>
                      `<button type="button" class="tab-btn session-header-nav-btn" data-action="switch-screen" data-screen="${item.id}" ${this.#activeScreen === item.id ? 'aria-current="page"' : ''}>${item.label}</button>`
                  )
                  .join('')}
              </nav>
            </div>
          </div>
        </header>
      `;
    }

    return `
      <header class="app-header app-header-first-tier app-header-fixed">
        <div class="header-top header-first-tier-row session-fixed-header-row">
          <button type="button" class="btn session-header-nav-btn header-back-btn" data-action="switch-screen" data-screen="00500" aria-label="対局一覧へ戻る" title="対局一覧へ戻る">←</button>
          <div class="session-header-controls">
            <nav class="nav-tabs session-header-nav" aria-label="メインナビゲーション">
              ${navItems
                .map(
                  (item) =>
                    `<button type="button" class="tab-btn session-header-nav-btn" data-action="switch-screen" data-screen="${item.id}" ${this.#activeScreen === item.id ? 'aria-current="page"' : ''}>${item.label}</button>`
                )
                .join('')}
            </nav>
            <button type="button" class="btn session-header-nav-btn" data-action="open-edit-session">対局設定</button>
          </div>
        </div>
      </header>
    `;
  }

  /**
   * 1日の対局画面（`00100`・`00200`）の固定ヘッダー直下に配置する1行対局情報バーのHTMLを組み立てる。
   * 左端に主見出し（`<h1>`）として対局日、右端に半荘数および適用ルール名または `ポイント入力` を表示する。
   * @param {import('../domain/GameSession.js').GameSession} session 表示中の対局セッション
   * @returns {string} 対局情報バーHTML
   */
  renderSessionInfoBarHtml(session) {
    const activeStore = this.activeDisplayStore();
    const rule = session.resolveRule(activeStore.rules());
    const headerModeLabel =
      rule !== null
        ? `${rule.name()}${session.hasRuleAdjustment() ? '（調整あり）' : ''}`
        : 'ポイント入力';
    return `
      <div class="session-header-info">
        <h1 class="app-title session-header-title num">${this.escapeHtml(session.date())}</h1>
        <span class="muted num session-header-sub">${session.gameCount()}半荘 / ${this.escapeHtml(headerModeLabel)}</span>
      </div>
    `;
  }

  /**
   * フリー対局表示時の1日の対局画面（`00100`・`00200`）の固定ヘッダー直下に配置する1行対局情報バーHTMLを組み立てる。
   * 左端に主見出し（`<h1>`）として対局日と形式バッジ、右端に半荘数と適用ルール名を表示する。
   * @param {import('../domain/FreeSession.js').FreeSession} freeSession 表示中のフリー対局セッション
   * @returns {string} 対局情報バーHTML
   */
  renderFreeSessionInfoBarHtml(freeSession) {
    return `
      <div class="session-header-info" data-free-session-info-bar>
        <div class="session-card-date-group">
          <h1 class="app-title session-header-title num">${this.escapeHtml(freeSession.date())}</h1>
          <span class="session-format-badge" data-session-format-badge="FREE">${this.escapeHtml(freeSession.badgeLabel())}</span>
        </div>
        <span class="muted num session-header-sub">${freeSession.gameCount()}半荘 / ${this.escapeHtml(freeSession.appliedRuleName())}</span>
      </div>
    `;
  }

  /**
   * 対局一覧画面（`00500`）のフィルターモーダルで設定された条件件数（0〜4）を返す。
   * ツールバーの `フィルター` ボタン強調および件数バッジ表示に用いる。
   * @returns {number} 適用中のフィルターモーダル条件数
   */
  activeSessionListModalFilterCount() {
    let count = 0;
    if (this.#sessionListFilter.memberQuery.trim().length > 0) count += 1;
    if (this.#sessionListFilter.period !== 'all') count += 1;
    if (this.#sessionListFilter.gameFormat !== 'all') count += 1;
    if (this.#sessionListFilter.ruleId !== '') count += 1;
    return count;
  }

  /**
   * 対局一覧画面（`00500`）の絞り込み条件（モーダル条件または自分のみ）が1つ以上適用されているかを判定する。
   * 条件解除ボタンおよび絞り込み結果件数表示の制御に用いる。
   * @returns {boolean} 絞り込み条件が1つ以上適用されていれば `true`
   */
  hasActiveSessionListFilter() {
    const selfActive = Boolean(this.#sessionListFilter.selfOnly && this.#store.selfPlayer() !== null);
    return this.activeSessionListModalFilterCount() > 0 || selfActive;
  }

  /**
   * 対局一覧画面（`00500`）の絞り込み状態から `JanboStore.filterSessions` 用の条件オブジェクトを組み立てる。
   * `期間指定` の日付入力欄にブラウザの不正入力状態がある場合は入力検証エラーを送出する。
   * @param {object} [filterState] 検証対象の状態（省略時は現在の `#sessionListFilter`）
   * @returns {{
   *   period: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate: string|null,
   *   endDate: string|null,
   *   ruleId: string|null,
   *   participantIds: string[],
   *   memberQuery: string,
   *   referenceDate: Date|string
   * }} 対局一覧絞り込み条件
   */
  buildSessionListFilterCriteria(filterState = this.#sessionListFilter) {
    if (
      filterState.period === 'custom' &&
      (filterState.startDateBadInput || filterState.endDateBadInput)
    ) {
      throw new Error('期間指定の日付入力が不正です。実在する日付を指定してください。');
    }
    const selfPlayer = this.#store.selfPlayer();
    return {
      formatFilter: filterState.gameFormat ?? 'all',
      period: filterState.period,
      startDate:
        filterState.period === 'custom' && filterState.startDate !== ''
          ? filterState.startDate
          : null,
      endDate:
        filterState.period === 'custom' && filterState.endDate !== ''
          ? filterState.endDate
          : null,
      ruleId: filterState.ruleId !== '' ? filterState.ruleId : null,
      selfOnly: Boolean(filterState.selfOnly && selfPlayer !== null),
      memberQuery: filterState.memberQuery,
      referenceDate: this.#referenceDateResolver(),
    };
  }

  /**
   * 対局一覧画面（`00500`）の絞り込み結果リスト領域HTML（案内バナー・件数表示・セットおよびフリー混在の高密度対局カード一覧・空状態・エラー）を生成する。
   * @returns {string} 対局一覧結果HTML
   */
  renderSessionListResultsHtml() {
    if (
      this.#openSwipeSessionId !== null &&
      !this.#store.sessions().has(this.#openSwipeSessionId) &&
      !this.#store.freeSessions().has(this.#openSwipeSessionId)
    ) {
      this.resetSwipeState();
    }
    const playerCount = this.#store.players().count();
    const selfPlayer = this.#store.selfPlayer();
    const totalCount = this.#store.sessions().count() + this.#store.freeSessions().count();
    const hasFilter = this.hasActiveSessionListFilter();

    let unsetGuideHtml = '';
    if (playerCount === 0) {
      unsetGuideHtml = `
        <div class="banner self-unset-banner" data-self-unset-guide data-initial-self-guide>
          <span class="self-unset-text">自分のプレイヤー名を登録すると参加対局ごとの成績を表示します。</span>
          <button type="button" class="btn flat-row-btn" data-action="open-initial-self-modal">自分を登録</button>
        </div>
      `;
    } else if (selfPlayer === null) {
      unsetGuideHtml = `
        <div class="banner self-unset-banner" data-self-unset-guide>
          <span class="self-unset-text">「自分」を設定すると参加対局ごとの成績を表示します。</span>
          <button type="button" class="btn flat-row-btn" data-action="switch-screen" data-screen="00400">設定を開く</button>
        </div>
      `;
    }

    if (totalCount === 0) {
      return `
        ${unsetGuideHtml}
        <section class="empty-state">
          <h2 class="card-title">対局がありません</h2>
          <p>右下の「＋」ボタンから対局を作成してください。</p>
        </section>
      `;
    }

    let mixedSessions;
    try {
      const criteria = this.buildSessionListFilterCriteria();
      mixedSessions = this.#store.listMixedSessions(criteria);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return `
        ${unsetGuideHtml}
        <div class="banner banner-error" role="alert" data-session-list-filter-error>
          <span>${this.escapeHtml(msg)}</span>
          <button type="button" class="btn flat-row-btn" data-action="reset-session-list-filter">フィルター解除</button>
        </div>
      `;
    }

    const filterMetaHtml = hasFilter
      ? `
        <div class="session-filter-meta" data-session-list-filter-meta>
          <span class="muted num">フィルター結果: ${mixedSessions.length} / ${totalCount}件</span>
          <button type="button" class="btn flat-row-btn" data-action="reset-session-list-filter">フィルター解除</button>
        </div>
      `
      : '';

    if (mixedSessions.length === 0) {
      return `
        ${unsetGuideHtml}
        ${filterMetaHtml}
        <section class="empty-state" data-session-list-empty-filtered>
          <h2 class="card-title">条件に一致する対局がありません</h2>
          <button type="button" class="btn" data-action="reset-session-list-filter">フィルター解除</button>
        </section>
      `;
    }

    const sessionsHtml = mixedSessions
      .map((entry) =>
        entry.kind === 'free'
          ? this.renderFreeSessionCardHtml(entry.session)
          : this.renderSessionCardHtml(entry.session)
      )
      .join('');

    return `${unsetGuideHtml}${filterMetaHtml}${sessionsHtml}`;
  }

  /**
   * 対局一覧画面（`00500`）のHTMLを横並びツールバー（対局件数・`フィルター` ボタン・`自分のみ` チェックボックス）と高密度対局カード一覧で組み立てる。
   * 新規対局作成ボタンは画面右下の丸い `＋` フローティングボタンへ配置し、同日複数対局を含め1対局ごとに独立カードとして新しい日付順・同日は新しい登録順で並べる。
   * @returns {string} 画面 `00500` HTML
   */
  renderSessionListScreen() {
    const selfPlayer = this.#store.selfPlayer();
    const canToggleSelfOnly = selfPlayer !== null;
    const isSelfOnlyActive = canToggleSelfOnly && this.#sessionListFilter.selfOnly;
    const modalFilterCount = this.activeSessionListModalFilterCount();
    const totalCount = this.#store.sessions().count() + this.#store.freeSessions().count();

    const openShareBtnHtml = this.#cloudClient.isCloudAvailable()
      ? `<button type="button" class="btn session-list-share-btn" data-action="open-public-share-input-modal" aria-label="共有URLを開く" ${
          this.#isSubmitting || this.isCloudSessionRestoring() ? 'disabled aria-busy="true"' : ''
        }>共有URL</button>`
      : '';

    return `
      <div class="session-list-toolbar" data-session-list-toolbar>
        <span class="session-toolbar-count muted num" data-session-list-count>全${totalCount}対局</span>
        <button
          type="button"
          class="btn session-toolbar-filter-btn${modalFilterCount > 0 ? ' is-filter-active' : ''}"
          data-action="open-session-list-filter"
          aria-pressed="${modalFilterCount > 0 ? 'true' : 'false'}"
        >フィルター${modalFilterCount > 0 ? `(${modalFilterCount})` : ''}</button>
        ${openShareBtnHtml}
        <label class="session-self-only-toggle${canToggleSelfOnly ? '' : ' is-disabled'}" ${canToggleSelfOnly ? '' : 'aria-disabled="true"'}>
          <input
            id="session-list-self-only"
            type="checkbox"
            data-action="toggle-session-list-self-only"
            ${isSelfOnlyActive ? 'checked' : ''}
            ${canToggleSelfOnly ? '' : 'disabled'}
          />
          <span>自分のみ</span>
        </label>
      </div>
      <div class="session-card-list" data-session-list-results>
        ${this.renderSessionListResultsHtml()}
      </div>
    `;
  }

  /**
   * 対局一覧画面（`00500`）の1対局分の高密度独立カードHTMLを背面スワイプ削除ボタン付きで組み立てる。
   * 背面に非露出時は誤Tabフォーカスを抑止した `44x44px` 以上の `削除` ボタンを配置し、前面本体の上部1行に対局日（3人セット時は `三麻` バッジ併記）と半荘数を左右配置、下部に多重枠なしの左右2カラム（左カラムに参加メンバー名と自分参加時の平均着順・場代を含まない合計P、右カラムに自分参加時の対局形式別着順獲得回数［4人セット縦4行・3人セット縦3行］）を描画する。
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
      const balanceAmount = selfStat.gameBalanceAmount;
      const balanceTone = `tone-${balanceAmount.displayTone('signed')}`;
      const rankCounts = selfStat.rankCounts;
      rankCounts.validateTotalGames(selfStat.gamesPlayed);

      leftSelfHtml = `
        <span class="session-self-metrics" data-session-self>
          <span class="session-self-metric-row">
            <span class="session-self-label muted">平均着順</span>
            <strong class="session-self-value num ${avgRankTone}" data-session-self-avg>${this.escapeHtml(selfStat.averageRankText)}</strong>
            <span class="session-self-unit" aria-hidden="true"></span>
          </span>
          <span class="session-self-metric-row">
            <span class="session-self-label muted">合計P</span>
            <span class="session-self-balance-group ${balanceTone}" data-session-self-balance><strong class="session-self-value session-self-value-balance num ${balanceTone}">${this.escapeHtml(balanceAmount.format({ signed: true, withUnit: false }))}</strong><span class="session-self-unit muted">P</span></span>
          </span>
        </span>
      `;

      const rankRowsHtml = [...session.gameFormat().ranksIterable()]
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
        <span class="session-card-right">
          <span class="session-self-ranks" data-session-self-ranks>${rankRowsHtml}</span>
        </span>
      `;
    }

    const formatBadgeLabel = session.gameFormat().badgeLabel();
    const formatBadgeHtml =
      formatBadgeLabel !== null
        ? `<span class="session-format-badge" data-session-format-badge="${this.escapeHtml(session.gameFormatCode())}">${this.escapeHtml(formatBadgeLabel)}</span>`
        : '';

    return `
      <article
        class="card session-card${isSwipeOpen ? ' is-swipe-open' : ''}"
        data-session-card="${this.escapeHtml(sessionId)}"
        data-session-kind="set"
        data-session-game-format="${this.escapeHtml(session.gameFormatCode())}"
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
            data-session-kind="set"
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
          data-session-kind="set"
        >
          <span class="session-card-head">
            <span class="session-card-date-group">
              <span class="session-card-date num" data-session-date>${this.escapeHtml(session.date())}</span>
              ${formatBadgeHtml}
            </span>
            <span class="session-card-games"><strong class="session-card-games-num num ${gamesTone}">${gameCount}</strong><span class="session-card-games-unit muted">半荘</span></span>
          </span>
          <span class="session-card-columns${selfStat === null ? ' is-compact-only' : ''}">
            <span class="session-card-left">
              <span class="session-card-members ellipsis-text" title="${this.escapeHtml(memberNames)}">${this.escapeHtml(memberNames)}</span>
              ${leftSelfHtml}
            </span>
            ${rightSelfHtml}
          </span>
        </button>
      </article>
    `;
  }

  /**
   * 対局一覧画面（`00500`）のフリー対局1件分の高密度独立カードHTMLを背面スワイプ削除ボタン付きで組み立てる（`RULE-FREE-006`）。
   * 自分未設定時を含め常に適用ルール名・平均着順・純収支（`合計P`）・卓人数別着順回数（4人:1〜4着 / 3人:1〜3着）を表示する。
   * @param {import('../domain/FreeSession.js').FreeSession} freeSession 描画対象のフリー対局セッション
   * @returns {string} 1フリー対局独立カードのHTML
   */
  renderFreeSessionCardHtml(freeSession) {
    const sessionId = freeSession.id();
    const isSwipeOpen = this.#openSwipeSessionId === sessionId;
    const motion = this.#swipeMotions.get(sessionId);
    const offsetX = motion
      ? motion.currentX
      : isSwipeOpen
        ? -SWIPE_CARD_CONFIG.REVEAL_WIDTH
        : 0;
    const isDeleteVisible = isSwipeOpen || offsetX < -0.5;
    const settlement = freeSession.settle();
    const gameCount = settlement.gameCount();
    const gamesTone = gameCount > 0 ? 'tone-positive' : 'tone-zero';
    const avgRankTone = `tone-${settlement.averageRankTone('unsigned')}`;
    const balanceAmount = settlement.netBalance();
    const balanceTone = `tone-${balanceAmount.displayTone('signed')}`;
    const rankCounts = settlement.rankCounts();
    rankCounts.validateTotalGames(gameCount);

    const rankRowsHtml = [...settlement.gameFormat().ranksIterable()]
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

    return `
      <article
        class="card session-card${isSwipeOpen ? ' is-swipe-open' : ''}"
        data-session-card="${this.escapeHtml(sessionId)}"
        data-session-kind="free"
        data-session-game-format="FREE"
        data-free-table-size="${freeSession.tablePlayerCount()}"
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
            data-session-kind="free"
            aria-label="${this.escapeHtml(freeSession.date())}のフリー対局を削除"
            tabindex="${isSwipeOpen ? '0' : '-1'}"
            ${isSwipeOpen ? '' : 'aria-hidden="true"'}
          >削除</button>
        </div>
        <button
          type="button"
          class="session-card-body"
          data-action="open-session"
          data-session-id="${this.escapeHtml(sessionId)}"
          data-session-kind="free"
        >
          <span class="session-card-head">
            <span class="session-card-date-group">
              <span class="session-card-date num" data-session-date>${this.escapeHtml(freeSession.date())}</span>
              <span class="session-format-badge" data-session-format-badge="FREE">${this.escapeHtml(freeSession.badgeLabel())}</span>
            </span>
            <span class="session-card-games"><strong class="session-card-games-num num ${gamesTone}">${gameCount}</strong><span class="session-card-games-unit muted">半荘</span></span>
          </span>
          <span class="session-card-columns">
            <span class="session-card-left">
              <span class="session-card-members ellipsis-text" data-free-session-rule-name title="${this.escapeHtml(freeSession.appliedRuleName())}">${this.escapeHtml(freeSession.appliedRuleName())}</span>
              <span class="session-self-metrics" data-session-self>
                <span class="session-self-metric-row">
                  <span class="session-self-label muted">平均着順</span>
                  <strong class="session-self-value num ${avgRankTone}" data-session-self-avg>${this.escapeHtml(settlement.averageRankText())}</strong>
                  <span class="session-self-unit" aria-hidden="true"></span>
                </span>
                <span class="session-self-metric-row">
                  <span class="session-self-label muted">合計P</span>
                  <span class="session-self-balance-group ${balanceTone}" data-session-self-balance><strong class="session-self-value session-self-value-balance num ${balanceTone}">${this.escapeHtml(balanceAmount.format({ signed: true, withUnit: false }))}</strong><span class="session-self-unit muted">P</span></span>
                </span>
              </span>
            </span>
            <span class="session-card-right">
              <span class="session-self-ranks" data-session-self-ranks>${rankRowsHtml}</span>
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
   * 共通フィルターで適用中の条件件数（0〜3）を返す。
   * ツールバーの `フィルター` ボタン強調および件数バッジ表示に用いる。
   * @returns {number} 適用中の共通フィルター条件数
   */
  activeStatsFilterCount() {
    let count = 0;
    if (this.#statsFilter.period !== 'all') count += 1;
    if (this.#statsFilter.ruleId !== '') count += 1;
    if (this.#statsGameFormat !== 'FREE' && this.#statsFilter.participantIds.length > 0) count += 1;
    return count;
  }

  /**
   * 共通フィルター条件が初期値から変更されているかを判定する。
   * フィルター解除ボタンの表示判定に用いる。
   * @returns {boolean} 初期値から変更されていれば `true`
   */
  hasActiveStatsFilter() {
    return this.activeStatsFilterCount() > 0;
  }

  /**
   * 通算成績画面および対戦相手別成績画面に表示する現在のフィルター条件要約文字列を生成する。
   * 適用中の期間・計算ルール・同卓メンバー指定数を1行で把握できるようにする。
   * @returns {string} フィルター条件の要約文字列
   */
  formatStatsFilterSummary() {
    const periodMap = {
      all: '全期間',
      thisMonth: '今月',
      lastMonth: '先月',
      thisYear: '今年',
      custom: '期間指定',
    };
    let periodLabel = periodMap[this.#statsFilter.period] ?? '全期間';
    if (
      this.#statsFilter.period === 'custom' &&
      (this.#statsFilter.startDate !== '' || this.#statsFilter.endDate !== '')
    ) {
      periodLabel = `${this.#statsFilter.startDate || '先頭'}〜${this.#statsFilter.endDate || '末尾'}`;
    }
    let ruleLabel = '全ルール';
    if (this.#statsGameFormat === 'FREE') {
      if (this.#statsFilter.ruleId !== '' && this.#store.freeRules().has(this.#statsFilter.ruleId)) {
        ruleLabel = this.#store.freeRules().getById(this.#statsFilter.ruleId).name();
      }
    } else if (this.#statsFilter.ruleId === GameSession.POINT_INPUT_FILTER_ID) {
      ruleLabel = 'ポイント入力';
    } else if (this.#statsFilter.ruleId !== '' && this.#store.rules().has(this.#statsFilter.ruleId)) {
      ruleLabel = this.#store.rules().getById(this.#statsFilter.ruleId).name();
    }
    const parts = [periodLabel, ruleLabel];
    if (this.#statsGameFormat !== 'FREE' && this.#statsFilter.participantIds.length > 0) {
      parts.push(`同卓${this.#statsFilter.participantIds.length}人`);
    }
    return parts.join(' / ');
  }

  /**
   * 共通フィルター状態からフリー通算成績用の `JanboStore.freeCareerDetail` 条件オブジェクトを組み立てる（`RULE-FREE-007`）。
   * @param {object} [filterState] 検証対象の状態（省略時は現在の `#statsFilter`）
   * @returns {{
   *   tablePlayerCount: 4|3,
   *   period: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate: string|null,
   *   endDate: string|null,
   *   freeRuleId: string|null,
   *   referenceDate: Date|string
   * }} フリー通算成績絞り込み条件
   */
  buildFreeStatsFilterCriteria(filterState = this.#statsFilter) {
    if (
      filterState.period === 'custom' &&
      (filterState.startDateBadInput || filterState.endDateBadInput)
    ) {
      throw new Error('期間指定の日付入力が不正です。実在する日付を指定してください。');
    }
    return {
      tablePlayerCount: this.#statsFreeTableSize,
      period: filterState.period,
      startDate:
        filterState.period === 'custom' && filterState.startDate !== ''
          ? filterState.startDate
          : null,
      endDate:
        filterState.period === 'custom' && filterState.endDate !== ''
          ? filterState.endDate
          : null,
      freeRuleId: filterState.ruleId !== '' ? filterState.ruleId : null,
      referenceDate: this.#referenceDateResolver(),
    };
  }

  /**
   * 共通フィルター状態から `JanboStore` の絞り込み条件オブジェクトを組み立てて返す。
   * `期間指定` の日付入力欄にブラウザの不正入力状態がある場合は暗黙空欄化せず入力検証エラーを送出する。
   * @param {object} [filterState] 検証対象の状態（省略時は現在の `#statsFilter`）
   * @returns {{
   *   period: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate: string|null,
   *   endDate: string|null,
   *   ruleId: string|null,
   *   participantIds: string[],
   *   referenceDate: Date|string
   * }} 共通フィルター条件オブジェクト
   */
  buildStatsFilterCriteria(filterState = this.#statsFilter) {
    if (
      filterState.period === 'custom' &&
      (filterState.startDateBadInput || filterState.endDateBadInput)
    ) {
      throw new Error('期間指定の日付入力が不正です。実在する日付を指定してください。');
    }
    return {
      gameFormat: this.#statsGameFormat,
      period: filterState.period,
      startDate:
        filterState.period === 'custom' && filterState.startDate !== ''
          ? filterState.startDate
          : null,
      endDate:
        filterState.period === 'custom' && filterState.endDate !== ''
          ? filterState.endDate
          : null,
      ruleId: filterState.ruleId !== '' ? filterState.ruleId : null,
      participantIds: [...filterState.participantIds],
      referenceDate: this.#referenceDateResolver(),
    };
  }

  /**
   * 共通フィルターモーダルで選択済みの同卓参加メンバー固定表示エリアHTMLを生成する。
   * 選択中のメンバーを上部に固定表示し、タップで選択解除できるようにする。
   * @param {string[]} participantIds 選択中のプレイヤーID一覧
   * @returns {string} 選択済み同卓参加メンバーHTML
   */
  renderStatsSelectedMembersHtml(participantIds = this.#statsFilter.participantIds) {
    if (participantIds.length === 0) {
      return '<p class="muted member-picker-empty">指定なし（全対局）</p>';
    }
    return `
      <div class="preset-row">
        ${participantIds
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
                title="${this.escapeHtml(label)}をフィルターから解除"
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
   * 共通フィルターモーダルの同卓参加メンバー候補エリアHTMLを検索語・直近参加履歴に基づき生成する。
   * 空欄時は直近対局メンバー優先で上限8人、検索語入力時は部分一致で上限12件を `JanboStore` へ委譲して表示する。
   * @param {{ memberQuery: string, participantIds: string[] }} [draft] モーダル内のドラフト状態
   * @returns {string} 同卓参加メンバー候補HTML
   */
  renderStatsCandidateAreaHtml(draft = this.#statsFilter) {
    const result = this.#store.searchPlayerCandidates({ query: draft.memberQuery });
    const hasRecentHistory = this.#store.sessions().recentParticipantIds().length > 0;
    const selectedSet = new Set(draft.participantIds);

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
        ? `<p class="muted member-picker-empty">${result.isQueryEmpty ? '登録メンバーがいません。' : '一致するメンバーがいません。'}</p>`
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
   * 共通フィルターモーダル内の同卓メンバー検索時に候補領域とクリアボタンのみをDOM差分更新する。
   * モーダル全体の再描画を避け、検索入力欄のフォーカスおよびIME入力状態を維持する。
   */
  syncStatsMemberPickerDom() {
    if (this.#activeModal?.type !== 'statsFilter') return;
    const draft = this.#activeModal.draft;
    const candidateEl = this.#modalRoot.querySelector('[data-stats-candidate-area]');
    if (candidateEl) {
      candidateEl.innerHTML = this.renderStatsCandidateAreaHtml(draft);
    }
    const clearBtn = this.#modalRoot.querySelector('[data-action="clear-stats-member-search"]');
    if (clearBtn) {
      clearBtn.disabled = draft.memberQuery.trim().length === 0;
    }
  }

  /**
   * 通算成績画面（`00600`）および対戦相手別成績画面（`00700`）共通の対局形式切替コントロール（`4人セット` / `3人セット`）HTMLを組み立てる。
   * 選択状態は両画面の遷移間で引き継がれる（`RULE-00600-001`）。
   * @returns {string} 対局形式切替HTML
   */
  renderStatsGameFormatSwitchHtml(options = {}) {
    const includeFree = options?.includeFree !== false;
    const freeButtonHtml = includeFree
      ? `<button type="button" class="btn stats-format-btn" data-action="set-stats-game-format" data-game-format="FREE" aria-pressed="${this.#statsGameFormat === 'FREE' ? 'true' : 'false'}">フリー</button>`
      : '';
    const freeSubSwitchHtml =
      includeFree && this.#statsGameFormat === 'FREE'
        ? `
          <div class="stats-free-sub-switch" role="group" aria-label="フリー卓人数切替" data-stats-free-table-switch>
            <button type="button" class="btn stats-free-sub-btn" data-action="set-stats-free-table-size" data-table-size="4" aria-pressed="${this.#statsFreeTableSize === 4 ? 'true' : 'false'}">4人</button>
            <button type="button" class="btn stats-free-sub-btn" data-action="set-stats-free-table-size" data-table-size="3" aria-pressed="${this.#statsFreeTableSize === 3 ? 'true' : 'false'}">3人</button>
          </div>
        `
        : '';
    return `
      <div class="stats-format-switch${includeFree ? ' stats-format-switch-3' : ''}" role="group" aria-label="対局形式切替" data-stats-format-switch>
        ${[...GameFormat]
          .map((fmt) => {
            const code = fmt.code();
            const isSelected = this.#statsGameFormat === code;
            return `<button type="button" class="btn stats-format-btn" data-action="set-stats-game-format" data-game-format="${code}" aria-pressed="${isSelected ? 'true' : 'false'}">${this.escapeHtml(fmt.label())}</button>`;
          })
          .join('')}
        ${freeButtonHtml}
      </div>
      ${freeSubSwitchHtml}
    `;
  }

  /**
   * 通算成績画面（`00600`）で `フリー` 選択時の上部ツールバー（`ユーザ変更` 非表示、`フィルター`・形式切替・`4人`/`3人` サブ切替・条件要約）HTMLを組み立てる（`RULE-FREE-007`）。
   * @returns {string} フリー通算成績ツールバーHTML
   */
  renderFreeCareerToolbar() {
    const filterCount = this.activeStatsFilterCount();
    const filterMetaHtml =
      filterCount > 0
        ? `
          <div class="session-filter-meta" data-stats-filter-meta>
            <span class="muted num ellipsis-text" data-stats-filter-summary>${this.escapeHtml(this.formatStatsFilterSummary())}</span>
            <button type="button" class="btn flat-row-btn" data-action="reset-stats-filter">フィルター解除</button>
          </div>
        `
        : '';
    return `
      <div class="stats-toolbar stats-toolbar-free" data-career-free-toolbar>
        <span class="muted num">フリー個人成績</span>
        <button
          type="button"
          class="btn session-toolbar-filter-btn${filterCount > 0 ? ' is-filter-active' : ''}"
          data-action="open-stats-filter"
          aria-pressed="${filterCount > 0 ? 'true' : 'false'}"
        >フィルター${filterCount > 0 ? `(${filterCount})` : ''}</button>
      </div>
      ${this.renderStatsGameFormatSwitchHtml({ includeFree: true })}
      ${filterMetaHtml}
    `;
  }

  /**
   * 通算成績画面（`00600`）の上部1行ツールバー（表示対象プレイヤー切替 + `フィルター` ボタン）、対局形式切替、および条件適用時の要約バーHTMLを組み立てる。
   * 対局一覧画面（`00500`）と同じ `フィルター` ボタン構成に統一する。
   * @param {import('../domain/Player.js').Player} targetPlayer 表示対象プレイヤー
   * @param {boolean} isSelf 自分プレイヤーであれば `true`
   * @returns {string} 通算成績ツールバーHTML
   */
  renderCareerToolbar(targetPlayer, isSelf) {
    const filterCount = this.activeStatsFilterCount();
    const filterMetaHtml =
      filterCount > 0
        ? `
          <div class="session-filter-meta" data-stats-filter-meta>
            <span class="muted num ellipsis-text" data-stats-filter-summary>${this.escapeHtml(this.formatStatsFilterSummary())}</span>
            <button type="button" class="btn flat-row-btn" data-action="reset-stats-filter">フィルター解除</button>
          </div>
        `
        : '';
    return `
      <div class="stats-toolbar" data-career-user-bar>
        <button
          type="button"
          class="btn stats-user-btn"
          data-action="open-career-user-modal"
          aria-label="表示対象ユーザを変更"
        >
          <span class="stats-user-name" data-career-target-name>${this.renderPlayerNameWithSelfHtml(targetPlayer.name(), isSelf)}</span>
          <span class="stats-user-action muted">ユーザ変更</span>
        </button>
        <button
          type="button"
          class="btn session-toolbar-filter-btn${filterCount > 0 ? ' is-filter-active' : ''}"
          data-action="open-stats-filter"
          aria-pressed="${filterCount > 0 ? 'true' : 'false'}"
        >フィルター${filterCount > 0 ? `(${filterCount})` : ''}</button>
      </div>
      ${this.renderStatsGameFormatSwitchHtml({ includeFree: true })}
      ${filterMetaHtml}
    `;
  }

  /**
   * 対戦相手別成績画面（`00700`）のヘッダー直下に表示する対局形式切替および共通フィルター1行ツールバーHTMLを組み立てる。
   * 対戦相手別成績画面はセット対局専用のため `4人セット` / `3人セット` の2区分のみ表示する（`RULE-00700-001`）。
   * @returns {string} 対戦相手別成績フィルターツールバーHTML
   */
  renderOpponentFilterToolbar() {
    const filterCount = this.activeStatsFilterCount();
    return `
      ${this.renderStatsGameFormatSwitchHtml({ includeFree: false })}
      <div class="stats-toolbar stats-toolbar-opponent" data-stats-filter-toolbar>
        <span class="stats-toolbar-summary muted num ellipsis-text" data-stats-filter-summary>${this.escapeHtml(this.formatStatsFilterSummary())}</span>
        ${
          filterCount > 0
            ? '<button type="button" class="btn flat-row-btn" data-action="reset-stats-filter">フィルター解除</button>'
            : ''
        }
        <button
          type="button"
          class="btn session-toolbar-filter-btn${filterCount > 0 ? ' is-filter-active' : ''}"
          data-action="open-stats-filter"
          aria-pressed="${filterCount > 0 ? 'true' : 'false'}"
        >フィルター${filterCount > 0 ? `(${filterCount})` : ''}</button>
      </div>
    `;
  }

  /**
   * 通算成績画面（`00600`）の推移粒度および対象年選択を自動判定状態へ初期化する。
   * 画面初期遷移、共通フィルター変更、表示対象プレイヤー変更、およびデータ復元時の再抽出で呼び出す。
   */
  resetCareerTrendSelection() {
    this.#careerTrendGranularity = null;
    this.#careerTrendYear = null;
    this.#careerTrendSelectedKey = null;
  }

  /**
   * 合計P推移複合グラフの指定期間キー（`YYYY` または `YYYY-MM`）の選択状態を切り替える。
   * 現在の表示対象データに存在しないキーが指定された場合はエラーを送出する。
   * @param {string} pointKey 対象期間キー
   */
  toggleCareerTrendPointSelection(pointKey) {
    if (typeof pointKey !== 'string' || pointKey.length === 0) {
      throw new Error('合計P推移グラフの選択期間キーが未指定である');
    }
    const detail = this.computeCurrentCareerDetail();
    const trendView = this.resolveCareerTrendView(detail);
    if (trendView.isEmpty) {
      throw new Error('表示対象データが存在しないためグラフ期間を選択できない');
    }
    const isYearly = trendView.granularity === 'yearly';
    const exists = isYearly
      ? trendView.yearlyStats.findByYear(pointKey) !== null
      : trendView.activeMonthlyStats?.findByYearMonth(pointKey) !== null;
    if (!exists) {
      throw new Error(`表示対象データに存在しないグラフ期間が指定されている: ${pointKey}`);
    }
    this.#careerTrendSelectedKey = this.#careerTrendSelectedKey === pointKey ? null : pointKey;
    this.render();
  }

  /**
   * 合計P推移複合グラフで指定期間キーから前後1スロット隣へ選択を移動する。
   * @param {string} currentKey 現在の期間キー
   * @param {-1|1} delta 移動方向（`-1`: 前、 `1`: 次）
   * @returns {string|null} 移動後の期間キー（移動不可時は現在キー）
   */
  stepCareerTrendPointSelection(currentKey, delta) {
    const detail = this.computeCurrentCareerDetail();
    const trendView = this.resolveCareerTrendView(detail);
    if (trendView.isEmpty) {
      return null;
    }
    const isYearly = trendView.granularity === 'yearly';
    const ascKeys = isYearly
      ? [...trendView.yearlyStats.ascendingIterable()].map((item) => item.year())
      : [...trendView.activeMonthlyStats.ascendingIterable()].map((item) => item.yearMonth());
    const idx = ascKeys.indexOf(currentKey);
    if (idx === -1) {
      throw new Error(`表示対象データに存在しないグラフ期間が指定されている: ${currentKey}`);
    }
    const nextIdx = Math.max(0, Math.min(ascKeys.length - 1, idx + delta));
    const nextKey = ascKeys[nextIdx];
    this.#careerTrendSelectedKey = nextKey;
    this.render();
    return nextKey;
  }

  /**
   * 0基準線を含むデータ範囲から、1P単位のキリの良い等間隔縦軸目盛り（`1 / 2 / 2.5 / 5 × 10^n`）を算出する。
   * 常に `0` を目盛りに含み、整数刻みで全データ点が軸範囲内に収まる目盛り配列を返す。
   * @param {number} rawMin データ範囲の最小値（`<= 0`）
   * @param {number} rawMax データ範囲の最大値（`>= 0`）
   * @returns {{ axisMin: number, axisMax: number, step: number, ticks: number[] }} 等間隔縦軸スケール
   */
  computeNiceAxisScale(rawMin, rawMax) {
    if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax) || rawMin > 0 || rawMax < 0) {
      throw new Error(`縦軸範囲は 0 を含む有限数値である必要がある: min=${String(rawMin)}, max=${String(rawMax)}`);
    }
    if (rawMin === 0 && rawMax === 0) {
      return {
        axisMin: -1000,
        axisMax: 1000,
        step: 1000,
        ticks: [-1000, 0, 1000],
      };
    }

    const span = rawMax - rawMin;
    const targetIntervals = 5;
    const baseExp = Math.floor(Math.log10(Math.max(1, span / targetIntervals)));
    const candidateSteps = new Set();
    const minExp = Math.max(0, baseExp - 1);
    const maxExp = baseExp + 2;
    for (let exp = minExp; exp <= maxExp; exp += 1) {
      const pow10 = 10 ** exp;
      for (const mult of [1, 2, 2.5, 5]) {
        const step = mult * pow10;
        if (Number.isInteger(step) && step >= 1) {
          candidateSteps.add(step);
        }
      }
    }
    candidateSteps.add(1);

    const evaluated = [];
    for (const step of candidateSteps) {
      const niceMin = rawMin < 0 ? Math.floor(rawMin / step) * step : 0;
      const niceMax = rawMax > 0 ? Math.ceil(rawMax / step) * step : 0;
      const intervals = Math.round((niceMax - niceMin) / step);
      if (intervals < 1) continue;
      const fill = span / (niceMax - niceMin);
      evaluated.push({ axisMin: niceMin, axisMax: niceMax, step, intervals, fill });
    }

    const inPreferredRange = evaluated.filter((item) => item.intervals >= 3 && item.intervals <= 7);
    const pool = inPreferredRange.length > 0 ? inPreferredRange : evaluated;
    pool.sort((a, b) => {
      const distDiff = Math.abs(a.intervals - targetIntervals) - Math.abs(b.intervals - targetIntervals);
      if (distDiff !== 0) return distDiff;
      const compactA = a.intervals <= 6 ? 0 : 1;
      const compactB = b.intervals <= 6 ? 0 : 1;
      if (compactA !== compactB) return compactA - compactB;
      if (b.fill !== a.fill) return b.fill - a.fill;
      return a.step - b.step;
    });

    const chosen = pool[0];
    const ticks = [];
    for (let i = 0; i <= chosen.intervals; i += 1) {
      ticks.push(chosen.axisMin + i * chosen.step);
    }
    return {
      axisMin: chosen.axisMin,
      axisMax: chosen.axisMax,
      step: chosen.step,
      ticks,
    };
  }

  /**
   * 合計P推移グラフの縦軸目盛り値を軸スケール全体の最大絶対値に応じた単位（`万` / `億` / `兆`）で整形する。
   * 同一軸内の全目盛りで単位を統一し、最大絶対値が `10,000` 未満のときは通常のカンマ区切り表記を返す。
   * @param {number} value 目盛り値（整数）
   * @param {number} maxAbs 軸範囲の最大絶対値（`>= 0`）
   * @returns {string} 整形済み縦軸目盛り文字列
   */
  formatComboAxisTick(value, maxAbs) {
    if (!Number.isFinite(value) || !Number.isFinite(maxAbs) || maxAbs < 0) {
      throw new Error(`縦軸目盛りの入力値が不正である: value=${String(value)}, maxAbs=${String(maxAbs)}`);
    }
    if (value === 0) {
      return '0';
    }
    const sign = value > 0 ? '+' : '-';
    const absVal = Math.abs(Math.round(value));
    /** @type {{ divisor: number, suffix: string, pad: number } | null} */
    let unitDef = null;
    if (maxAbs >= 1_000_000_000_000) {
      unitDef = { divisor: 1_000_000_000_000, suffix: '兆', pad: 12 };
    } else if (maxAbs >= 100_000_000) {
      unitDef = { divisor: 100_000_000, suffix: '億', pad: 8 };
    } else if (maxAbs >= 10_000) {
      unitDef = { divisor: 10_000, suffix: '万', pad: 4 };
    }
    if (unitDef === null) {
      return new PointAmount(value).format({ signed: true, withUnit: false });
    }
    const intPart = Math.trunc(absVal / unitDef.divisor);
    const rem = absVal % unitDef.divisor;
    const intStr = intPart.toLocaleString('en-US');
    const fracStr =
      rem === 0
        ? ''
        : `.${String(rem).padStart(unitDef.pad, '0').replace(/0+$/, '')}`;
    return `${sign}${intStr}${fracStr}${unitDef.suffix}`;
  }

  /**
   * 縦軸目盛り文字列（10px・太さ600・等幅数字前提）の実描画に対する安全側SVG幅を推定する。
   * iOS Safari 等のフォント差でも左端欠けを起こさず、かつ不要な余白を抑えるために用いる。
   * @param {string} text 目盛り表示文字列
   * @returns {number} 推定SVGピクセル幅
   */
  estimateAxisLabelWidth(text) {
    let width = 0;
    for (const ch of String(text)) {
      if (ch === ',' || ch === '.') {
        width += 3.6;
      } else if ((ch >= '0' && ch <= '9') || ch === '+' || ch === '-') {
        width += 6.8;
      } else if (ch.codePointAt(0) > 0x7f) {
        width += 10.5;
      } else {
        width += 6.8;
      }
    }
    return width;
  }

  /**
   * 期間キー（`YYYY` または `YYYY-MM`）をグラフ詳細パネルおよびアクセシビリティ用の日本語表記へ整形する。
   * @param {string} key 期間キー
   * @param {boolean} isYearly 年別表示であれば `true`
   * @returns {string} 日本語期間表記（例: `2026年` / `2026年3月`）
   */
  formatTrendPeriodLabel(key, isYearly) {
    if (isYearly) {
      return `${key}年`;
    }
    const year = key.slice(0, 4);
    const monthNum = Number(key.slice(5, 7));
    return `${year}年${monthNum}月`;
  }

  /**
   * 現在の表示対象プレイヤーと共通フィルター条件からプレイヤー通算成績オブジェクトを算出して返す。
   * 対象年切替時の実在検証および通算成績画面描画の共通取得口として用いる。
   * @returns {import('../domain/PlayerCareerDetail.js').PlayerCareerDetail} プレイヤー通算成績オブジェクト
   */
  computeCurrentCareerDetail() {
    if (this.#statsGameFormat === 'FREE') {
      const criteria = this.buildFreeStatsFilterCriteria();
      return this.#store.freeCareerDetail(criteria);
    }
    const targetPlayer = this.#store.resolveCareerTargetPlayer(this.#careerPlayerId);
    if (targetPlayer === null) {
      throw new Error('プレイヤー台帳にプレイヤーが登録されていない');
    }
    const criteria = this.buildStatsFilterCriteria();
    this.#store.filterSessions(criteria);
    return this.#store.playerCareerDetail({
      ...criteria,
      playerId: targetPlayer.id(),
    });
  }

  /**
   * プレイヤー通算成績と現在の選択状態から、複合グラフおよび期間別集計一覧の表示モデルを解決する。
   * 未定義の推移粒度区分または対象データに存在しない年が保持されている場合はエラーを送出して描画を停止する。
   * @param {import('../domain/PlayerCareerDetail.js').PlayerCareerDetail} detail プレイヤー通算成績オブジェクト
   * @returns {{
   *   granularity: 'yearly'|'monthly',
   *   selectedYear: string|null,
   *   yearlyStats: import('../domain/YearlyPlayerStatList.js').YearlyPlayerStatList,
   *   activeMonthlyStats: import('../domain/MonthlyPlayerStatList.js').MonthlyPlayerStatList|null,
   *   isEmpty: boolean,
   *   prevYear: string|null,
   *   nextYear: string|null
   * }} 解決済みの推移・集計表示状態
   */
  resolveCareerTrendView(detail) {
    if (
      this.#careerTrendGranularity !== null &&
      this.#careerTrendGranularity !== 'yearly' &&
      this.#careerTrendGranularity !== 'monthly'
    ) {
      throw new Error(`未定義の推移粒度区分である: ${String(this.#careerTrendGranularity)}`);
    }
    const yearlyStats = detail.yearlyStats();
    const granularity = this.#careerTrendGranularity ?? detail.defaultTrendGranularity();

    if (yearlyStats.isEmpty()) {
      return {
        granularity,
        selectedYear: null,
        yearlyStats,
        activeMonthlyStats: null,
        isEmpty: true,
        prevYear: null,
        nextYear: null,
      };
    }

    const selectedYear = this.#careerTrendYear ?? yearlyStats.latestYear();
    if (granularity === 'monthly') {
      const activeMonthlyStats = detail.monthlyStatsForYear(selectedYear);
      return {
        granularity,
        selectedYear,
        yearlyStats,
        activeMonthlyStats,
        isEmpty: activeMonthlyStats.isEmpty(),
        prevYear: yearlyStats.previousYearOf(selectedYear),
        nextYear: yearlyStats.nextYearOf(selectedYear),
      };
    }

    return {
      granularity,
      selectedYear,
      yearlyStats,
      activeMonthlyStats: null,
      isEmpty: false,
      prevYear: null,
      nextYear: null,
    };
  }

  /**
   * 外部依存ゼロの合計P推移複合SVGグラフHTML（`年別` / `月別` 切替・対象年切替コントロール付き）を組み立てる。
   * `年別` 時は対局年昇順で単年合計P棒と期間内累積合計P折れ線を、`月別` 時は選択年の対局年月昇順で単月合計P棒と選択年先頭月0起点の累積合計P折れ線を描画し、表示本数に応じて棒幅・点径をスロット幅内へ動的調整する。
   * @param {import('../domain/PlayerCareerDetail.js').PlayerCareerDetail} detail プレイヤー通算成績オブジェクト
   * @param {{
   *   granularity: 'yearly'|'monthly',
   *   selectedYear: string|null,
   *   yearlyStats: import('../domain/YearlyPlayerStatList.js').YearlyPlayerStatList,
   *   activeMonthlyStats: import('../domain/MonthlyPlayerStatList.js').MonthlyPlayerStatList|null,
   *   isEmpty: boolean,
   *   prevYear: string|null,
   *   nextYear: string|null
   * }} trendView 解決済みの推移表示状態
   * @returns {string} 複合グラフおよび切替コントロール・合計P・凡例HTML（0件時はデータなし案内）
   */
  renderMonthlyBalanceComboSvgHtml(detail, trendView) {
    const { granularity, selectedYear, yearlyStats, activeMonthlyStats, isEmpty, prevYear, nextYear } = trendView;
    const isYearly = granularity === 'yearly';

    const yearNavHtml =
      !isYearly && !isEmpty && selectedYear !== null
        ? `
          <div class="trend-year-nav" data-career-year-nav>
            <button
              type="button"
              class="btn trend-year-step-btn"
              data-action="select-career-trend-year"
              data-year="${this.escapeHtml(prevYear ?? '')}"
              aria-label="前の年を表示"
              ${prevYear === null ? 'disabled' : ''}
            >◀</button>
            <select
              class="trend-year-select num"
              data-action="change-career-trend-year"
              aria-label="月別表示の対象年"
            >
              ${[...yearlyStats]
                .map((yStat) => {
                  const y = yStat.year();
                  return `<option value="${this.escapeHtml(y)}" ${y === selectedYear ? 'selected' : ''}>${this.escapeHtml(y)}年</option>`;
                })
                .join('')}
            </select>
            <button
              type="button"
              class="btn trend-year-step-btn"
              data-action="select-career-trend-year"
              data-year="${this.escapeHtml(nextYear ?? '')}"
              aria-label="次の年を表示"
              ${nextYear === null ? 'disabled' : ''}
            >▶</button>
          </div>
        `
        : '';

    const displayTotalBalance =
      !isYearly && activeMonthlyStats !== null ? activeMonthlyStats.totalBalance() : detail.totalBalance();
    const totalTone = displayTotalBalance.displayTone('signed');
    const totalLabel = !isYearly && selectedYear !== null ? `${selectedYear}年 合計P` : '期間内合計P';
    const barLegendLabel = isYearly ? '単年合計P' : '単月合計P';

    const headerHtml = `
      ${yearNavHtml}
      <div class="combo-chart-header">
        <div class="combo-total-balance">
          <span class="muted" data-career-total-balance-label>${this.escapeHtml(totalLabel)}</span>
          <strong class="combo-total-balance-val num tone-${totalTone}" data-career-total-balance>${this.escapeHtml(displayTotalBalance.format({ signed: true, withUnit: true }))}</strong>
        </div>
        <div class="combo-chart-legend" data-combo-chart-legend aria-label="グラフ凡例">
          <span class="combo-legend-item">
            <span class="combo-legend-swatch-bar" aria-hidden="true"></span>
            <span class="combo-legend-swatch-bar-neg" aria-hidden="true"></span>
            <span>${this.escapeHtml(barLegendLabel)}</span>
          </span>
          <span class="combo-legend-item">
            <span class="combo-legend-swatch-line" aria-hidden="true"></span>
            <span>累積合計P</span>
          </span>
        </div>
      </div>
    `;

    if (isEmpty) {
      return `
        ${headerHtml}
        <div class="empty-state" data-combo-chart-empty>
          <p>表示対象の合計P推移データがありません。</p>
        </div>
      `;
    }

    const ascItems = isYearly ? [...yearlyStats.ascendingIterable()] : [...activeMonthlyStats.ascendingIterable()];
    const range = isYearly ? yearlyStats.balanceRange() : activeMonthlyStats.balanceRange();
    const count = ascItems.length;
    const itemKeyOf = (item) => (isYearly ? item.year() : item.yearMonth());

    const selectedItem =
      this.#careerTrendSelectedKey !== null
        ? ascItems.find((item) => itemKeyOf(item) === this.#careerTrendSelectedKey) ?? null
        : null;
    const selectedKey = selectedItem !== null ? itemKeyOf(selectedItem) : null;

    const scale = this.computeNiceAxisScale(range.axisMin, range.axisMax);
    const axisMin = scale.axisMin;
    const axisMax = scale.axisMax;
    const maxAbsAxis = Math.max(Math.abs(axisMin), Math.abs(axisMax));
    const formatAxisTick = (val) => this.formatComboAxisTick(val, maxAbsAxis);
    const maxTickLabelWidth = scale.ticks.reduce(
      (maxW, tick) => Math.max(maxW, this.estimateAxisLabelWidth(formatAxisTick(tick))),
      0
    );

    const viewBoxWidth = 360;
    const viewBoxHeight = 284;
    const plotLeft = Math.ceil(Math.max(28, Math.min(82, maxTickLabelWidth + 10)));
    const plotRight = 356;
    const plotTop = 12;
    const plotBottom = 252;
    const plotWidth = plotRight - plotLeft;
    const plotHeight = plotBottom - plotTop;

    const toY = (val) => {
      if (axisMax === axisMin) {
        return Number(((plotTop + plotBottom) / 2).toFixed(2));
      }
      const ratio = (val - axisMin) / (axisMax - axisMin);
      return Number((plotBottom - ratio * plotHeight).toFixed(2));
    };

    const slotWidth = plotWidth / count;
    const centerX = (idx) => Number((plotLeft + (idx + 0.5) * slotWidth).toFixed(2));
    const maxBarWidth = Math.max(0.8, slotWidth * 0.72);
    const barWidth = Number(Math.max(0.8, Math.min(28, Math.min(maxBarWidth, slotWidth * 0.58))).toFixed(2));
    const dotRadius =
      slotWidth >= 14 ? 3.8 : Number(Math.max(1.0, Math.min(3.8, slotWidth * 0.24)).toFixed(2));
    const dotStrokeWidth =
      slotWidth >= 14 ? 1.5 : Number(Math.max(0.4, Math.min(1.5, dotRadius * 0.42)).toFixed(2));
    const lineStrokeWidth = count > 24 ? 1.75 : 2.25;
    const zeroY = toY(0);

    const gridLinesSvg = [];
    const yTicksSvg = [];
    for (const tick of scale.ticks) {
      const ty = toY(tick);
      if (tick === 0) {
        gridLinesSvg.push(
          `<line x1="${plotLeft}" y1="${ty}" x2="${plotRight}" y2="${ty}" class="svg-zero-line" data-combo-zero-line />`
        );
      } else {
        gridLinesSvg.push(
          `<line x1="${plotLeft}" y1="${ty}" x2="${plotRight}" y2="${ty}" class="svg-grid-line" data-combo-grid-line="${tick}" />`
        );
      }
      yTicksSvg.push(
        `<text x="${plotLeft - 6}" y="${Number((ty + 3.5).toFixed(2))}" text-anchor="end" class="svg-axis-tick num" data-combo-y-tick="${tick}">${this.escapeHtml(formatAxisTick(tick))}</text>`
      );
    }

    const selectedOverlaySvg = [];
    const barsSvg = [];
    const coords = [];
    const dotsSvg = [];
    const hitAreasSvg = [];

    for (let idx = 0; idx < count; idx += 1) {
      const item = ascItems[idx];
      const key = itemKeyOf(item);
      const isSelected = key === selectedKey;
      const slotLeft = Number((plotLeft + idx * slotWidth).toFixed(2));
      const cx = centerX(idx);
      const barX = Number((cx - barWidth / 2).toFixed(2));

      if (isSelected) {
        selectedOverlaySvg.push(
          `<rect x="${slotLeft}" y="${plotTop}" width="${Number(slotWidth.toFixed(2))}" height="${plotHeight}" class="svg-selected-band" data-combo-selected-band="${this.escapeHtml(key)}" />`
        );
        selectedOverlaySvg.push(
          `<line x1="${cx}" y1="${plotTop}" x2="${cx}" y2="${plotBottom}" class="svg-selected-guide" data-combo-selected-guide="${this.escapeHtml(key)}" />`
        );
      }

      const barVal = item.balance().value();
      const barTone = item.balance().displayTone('signed');
      let barY;
      let barH;
      let barDirection;
      if (barVal > 0) {
        barY = toY(barVal);
        barH = Number(Math.max(1.5, zeroY - barY).toFixed(2));
        barDirection = 'up';
      } else if (barVal < 0) {
        barY = zeroY;
        barH = Number(Math.max(1.5, toY(barVal) - zeroY).toFixed(2));
        barDirection = 'down';
      } else {
        barY = Number((zeroY - 0.5).toFixed(2));
        barH = 1;
        barDirection = 'zero';
      }
      barsSvg.push(
        `<rect x="${barX}" y="${barY}" width="${barWidth}" height="${barH}" rx="${Math.min(2, Number((barWidth / 2).toFixed(2)))}" class="svg-combo-bar is-${barTone}${isSelected ? ' is-selected' : ''}" data-combo-bar="${this.escapeHtml(key)}" data-bar-direction="${barDirection}" />`
      );

      const cumVal = item.cumulativeBalance().value();
      const cumTone = item.cumulativeBalance().displayTone('signed');
      const cy = toY(cumVal);
      coords.push(`${cx},${cy}`);
      if (isSelected) {
        dotsSvg.push(
          `<circle cx="${cx}" cy="${cy}" r="${Number((Math.max(dotRadius + 3, 6.5)).toFixed(2))}" class="svg-trend-dot-halo is-${cumTone}" data-combo-dot-halo="${this.escapeHtml(key)}" />`
        );
      }
      const activeDotRadius = isSelected ? Number(Math.max(dotRadius + 1, 4.6).toFixed(2)) : dotRadius;
      dotsSvg.push(
        `<circle cx="${cx}" cy="${cy}" r="${activeDotRadius}" stroke-width="${dotStrokeWidth}" class="svg-trend-dot is-${cumTone}${isSelected ? ' is-selected' : ''}" data-combo-dot="${this.escapeHtml(key)}" />`
      );

      const periodLabel = this.formatTrendPeriodLabel(key, isYearly);
      const barText = item.balance().format({ signed: true, withUnit: true });
      const cumText = item.cumulativeBalance().format({ signed: true, withUnit: true });
      const hitAriaLabel = `${periodLabel} ${barLegendLabel} ${barText} 累積合計P ${cumText}`;
      hitAreasSvg.push(
        `<rect x="${slotLeft}" y="${plotTop}" width="${Number(slotWidth.toFixed(2))}" height="${plotHeight}" class="svg-combo-hit" data-action="select-career-trend-point" data-point-key="${this.escapeHtml(key)}" role="button" tabindex="0" aria-pressed="${isSelected ? 'true' : 'false'}" aria-label="${this.escapeHtml(hitAriaLabel)}" />`
      );
    }

    const polylineSvg =
      coords.length >= 2
        ? `<polyline points="${coords.join(' ')}" stroke-width="${lineStrokeWidth}" class="svg-trend-line is-${totalTone}" data-combo-line />`
        : '';

    const xLabelMinWidth = isYearly ? 34 : 22;
    const maxXLabels = Math.max(2, Math.floor(plotWidth / xLabelMinWidth));
    /** @type {number[]} */
    const xLabelIndices = [];
    if (count <= maxXLabels) {
      for (let i = 0; i < count; i += 1) {
        xLabelIndices.push(i);
      }
    } else {
      const labelStep = Math.ceil((count - 1) / (maxXLabels - 1));
      for (let i = 0; i < count; i += labelStep) {
        xLabelIndices.push(i);
      }
      const lastIdx = count - 1;
      if (xLabelIndices[xLabelIndices.length - 1] !== lastIdx) {
        const prevIdx = xLabelIndices[xLabelIndices.length - 1];
        if ((lastIdx - prevIdx) * slotWidth < xLabelMinWidth * 0.85 && xLabelIndices.length > 1) {
          xLabelIndices[xLabelIndices.length - 1] = lastIdx;
        } else {
          xLabelIndices.push(lastIdx);
        }
      }
    }

    const formatXLabel = (item) => (isYearly ? item.year() : `${Number(item.yearMonth().slice(5, 7))}月`);
    const xAxisLabelsSvg = xLabelIndices
      .map((idx) => {
        const item = ascItems[idx];
        const key = itemKeyOf(item);
        const isSelected = key === selectedKey;
        return `<text x="${centerX(idx)}" y="${plotBottom + 18}" text-anchor="middle" class="svg-axis-tick svg-x-axis-tick num${isSelected ? ' is-selected' : ''}" data-combo-x-label="${this.escapeHtml(key)}">${this.escapeHtml(formatXLabel(item))}</text>`;
      })
      .join('');

    const detailPanelHtml =
      selectedItem !== null && selectedKey !== null
        ? (() => {
            const periodLabel = this.formatTrendPeriodLabel(selectedKey, isYearly);
            const barTone = selectedItem.balance().displayTone('signed');
            const cumTone = selectedItem.cumulativeBalance().displayTone('signed');
            const barText = selectedItem.balance().format({ signed: true, withUnit: true });
            const cumText = selectedItem.cumulativeBalance().format({ signed: true, withUnit: true });
            const metaText = `${selectedItem.sessionsPlayed()}対局 / ${selectedItem.gamesPlayed()}回`;
            return `
              <div class="combo-chart-detail is-selected" data-combo-chart-detail data-combo-detail-state="selected" data-combo-detail-key="${this.escapeHtml(selectedKey)}">
                <div class="combo-detail-head">
                  <div class="combo-detail-period-wrap">
                    <strong class="combo-detail-period num" data-combo-detail-period>${this.escapeHtml(periodLabel)}</strong>
                    <span class="combo-detail-meta num" data-combo-detail-meta>${this.escapeHtml(metaText)}</span>
                  </div>
                  <button
                    type="button"
                    class="combo-detail-close"
                    data-action="clear-career-trend-point"
                    aria-label="選択を解除"
                  >×</button>
                </div>
                <div class="combo-detail-metrics">
                  <div class="combo-detail-metric">
                    <span class="muted">${this.escapeHtml(barLegendLabel)}</span>
                    <strong class="combo-detail-val num tone-${barTone}" data-combo-detail-bar-value>${this.escapeHtml(barText)}</strong>
                  </div>
                  <div class="combo-detail-metric">
                    <span class="muted">累積合計P</span>
                    <strong class="combo-detail-val num tone-${cumTone}" data-combo-detail-cum-value>${this.escapeHtml(cumText)}</strong>
                  </div>
                </div>
              </div>
            `;
          })()
        : `
          <div class="combo-chart-detail is-idle" data-combo-chart-detail data-combo-detail-state="idle">
            <span class="muted">グラフをタップすると各${isYearly ? '年' : '月'}の詳細を表示します</span>
          </div>
        `;

    const chartSubjectLabel =
      typeof detail.playerName === 'function' ? detail.playerName() : detail.cardTitle();
    const chartAriaLabel = isYearly
      ? `${chartSubjectLabel}の年別合計P推移複合グラフ`
      : `${chartSubjectLabel}の${selectedYear}年 月別合計P推移複合グラフ`;

    return `
      ${headerHtml}
      ${detailPanelHtml}
      <div class="stats-svg-wrap">
        <svg
          class="stats-svg-chart"
          viewBox="0 0 ${viewBoxWidth} ${viewBoxHeight}"
          role="img"
          aria-label="${this.escapeHtml(chartAriaLabel)}"
          data-balance-combo-svg
          data-trend-granularity="${this.escapeHtml(granularity)}"
          data-axis-step="${scale.step}"
          data-plot-left="${plotLeft}"
          data-plot-width="${plotWidth}"
          ${!isYearly && selectedYear !== null ? `data-trend-year="${this.escapeHtml(selectedYear)}"` : ''}
        >
          ${gridLinesSvg.join('')}
          <line x1="${plotLeft}" y1="${plotTop}" x2="${plotLeft}" y2="${plotBottom}" class="svg-frame-line" />
          <line x1="${plotLeft}" y1="${plotBottom}" x2="${plotRight}" y2="${plotBottom}" class="svg-frame-line" />
          ${yTicksSvg.join('')}
          ${selectedOverlaySvg.join('')}
          ${barsSvg.join('')}
          ${polylineSvg}
          ${dotsSvg.join('')}
          ${xAxisLabelsSvg}
          ${hitAreasSvg.join('')}
        </svg>
      </div>
    `;
  }

  /**
   * 通算成績画面（`00600`）のHTMLを組み立てる。
   * 登録0人時は未登録案内を表示し、1人以上時は `ユーザ変更`・`フィルター` ツールバー、対局形式切替（`4人セット` / `3人セット`）、開閉可能な `4人戦成績` / `3人戦成績` カード、`相手毎成績を表示` ボタン、粒度切替（`月別` / `年別`）・対象年切替に連動する `合計P推移` 複合SVGグラフ、および新しい年順・年月順の年別・月別集計一覧を描画する。
   * @returns {string} 画面 `00600` HTML
   */
  renderCareerStatsScreen() {
    const isFreeStats = this.#statsGameFormat === 'FREE';
    if (!isFreeStats && this.#store.players().count() === 0) {
      return `
        ${this.renderStatsGameFormatSwitchHtml({ includeFree: true })}
        <section class="empty-state" data-career-no-player>
          <h2 class="card-title">プレイヤーが登録されていません</h2>
          <p>対局一覧または設定からプレイヤーを登録すると通算成績を表示します。</p>
          <div class="preset-row">
            <button type="button" class="btn" data-action="switch-screen" data-screen="00500">対局一覧へ</button>
            <button type="button" class="btn" data-action="switch-screen" data-screen="00400">設定を開く</button>
          </div>
        </section>
      `;
    }

    let toolbarHtml;
    let detail;
    let careerCardTitle;
    let formatAttrValue;

    if (isFreeStats) {
      toolbarHtml = this.renderFreeCareerToolbar();
      try {
        const freeCriteria = this.buildFreeStatsFilterCriteria();
        detail = this.#store.freeCareerDetail(freeCriteria);
      } catch (filterErr) {
        const msg = filterErr instanceof Error ? filterErr.message : String(filterErr);
        return `
          ${toolbarHtml}
          <div class="banner banner-error" role="alert" data-stats-filter-error>
            <span>${this.escapeHtml(msg)}</span>
          </div>
        `;
      }
      careerCardTitle = detail.cardTitle();
      formatAttrValue = `FREE_${this.#statsFreeTableSize}`;
    } else {
      const targetPlayer = this.#store.resolveCareerTargetPlayer(this.#careerPlayerId);
      if (targetPlayer === null) {
        throw new Error('プレイヤー台帳にプレイヤーが登録されていない');
      }
      const isSelf = this.#store.players().isSelf(targetPlayer.id());

      toolbarHtml = this.renderCareerToolbar(targetPlayer, isSelf);

      let criteria;
      try {
        criteria = this.buildStatsFilterCriteria();
        this.#store.filterSessions(criteria);
      } catch (filterErr) {
        const msg = filterErr instanceof Error ? filterErr.message : String(filterErr);
        return `
          ${toolbarHtml}
          <div class="banner banner-error" role="alert" data-stats-filter-error>
            <span>${this.escapeHtml(msg)}</span>
          </div>
        `;
      }

      detail = this.#store.playerCareerDetail({
        ...criteria,
        playerId: targetPlayer.id(),
      });
      const activeFormat = detail.gameFormat();
      careerCardTitle = activeFormat.careerCardTitle();
      formatAttrValue = activeFormat.code();
    }

    const rankRowsHtml = [...detail.ranksIterable()]
      .map((rank) => {
        const shareTone = detail.rankShareToneOf(rank, 'unsigned');
        const shareText = detail.rankShareTextOf(rank, { withUnit: true });
        const countTone = detail.rankCounts().displayToneOf(rank, 'unsigned');
        const countText = detail.rankCounts().formatOf(rank, { withUnit: true });
        return `
          <div class="career-rank-item" data-career-rank-row="${rank}">
            <span class="career-rank-item-label num">${rank}着</span>
            <span class="career-rank-item-rate num tone-${shareTone}" data-summary-rank-share="${rank}">${this.escapeHtml(shareText)}</span>
            <strong class="career-rank-item-count num tone-${countTone}" data-summary-rank-count="${rank}">${this.escapeHtml(countText)}</strong>
          </div>
        `;
      })
      .join('');

    const sixthSummaryItemHtml = isFreeStats
      ? `
            <div class="career-summary-item">
              <span class="muted">総ゲーム代</span>
              <strong class="num tone-${detail.totalGameFeeTone('unsigned')}" data-summary-field="totalGameFee">${this.escapeHtml(detail.totalGameFee().format({ signed: false, withUnit: true }))}</strong>
            </div>
        `
      : `
            <div class="career-summary-item">
              <span class="muted">飛び率</span>
              <strong class="num tone-${detail.tobiRateTone('unsigned')}" data-summary-field="tobiRate">${this.escapeHtml(detail.tobiRateText({ withUnit: true }))}</strong>
            </div>
        `;

    const fourPlayerBodyHtml = this.#fourPlayerStatsOpen
      ? `
        <div id="four-player-stats-body" class="collapsible-body" data-four-player-stats-body>
          <div class="career-rank-rows">${rankRowsHtml}</div>
          <div class="career-summary-grid">
            <div class="career-summary-item">
              <span class="muted">連対率</span>
              <strong class="num tone-${detail.rentaiRateTone('unsigned')}" data-summary-field="rentaiRate">${this.escapeHtml(detail.rentaiRateText({ withUnit: true }))}</strong>
            </div>
            <div class="career-summary-item">
              <span class="muted">平均着順</span>
              <strong class="num tone-${detail.averageRankTone('unsigned')}" data-summary-field="averageRank">${this.escapeHtml(detail.averageRankText())}</strong>
            </div>
            <div class="career-summary-item">
              <span class="muted">総スコア</span>
              <strong class="num tone-${detail.totalPoints().displayTone('signed')}" data-summary-field="totalPoints">${this.escapeHtml(`${detail.totalPoints().format({ signed: true })}pt`)}</strong>
            </div>
            <div class="career-summary-item">
              <span class="muted">総チップ</span>
              <strong class="num tone-${detail.totalChipsTone('signed')}" data-summary-field="totalChips">${this.escapeHtml(detail.formatTotalChips({ withUnit: true }))}</strong>
            </div>
            <div class="career-summary-item">
              <span class="muted">対局数</span>
              <strong class="num tone-${detail.gamesPlayedTone('unsigned')}" data-summary-field="gamesPlayed">${this.escapeHtml(detail.formatGamesPlayed({ withUnit: true }))}</strong>
            </div>
            ${sixthSummaryItemHtml}
          </div>
        </div>
      `
      : '';

    const fourPlayerCardHtml = `
      <section class="card" aria-label="${this.escapeHtml(careerCardTitle)}" data-four-player-stats-card data-career-format-stats-card="${this.escapeHtml(formatAttrValue)}">
        <div class="collapsible-header-row">
          <button
            type="button"
            class="collapsible-header-btn"
            data-action="toggle-four-player-stats"
            aria-expanded="${this.#fourPlayerStatsOpen ? 'true' : 'false'}"
            aria-controls="four-player-stats-body"
          >
            <span class="collapsible-header-main">
              <h2 class="card-title" data-career-stats-card-title>${this.escapeHtml(careerCardTitle)}</h2>
              <span class="collapsible-summary muted num">対局数 ${this.escapeHtml(detail.formatGamesPlayed({ withUnit: true }))}</span>
            </span>
            <span class="collapsible-chevron" aria-hidden="true">${this.#fourPlayerStatsOpen ? '▴' : '▾'}</span>
          </button>
        </div>
        ${fourPlayerBodyHtml}
      </section>
    `;

    const opponentNavBtnHtml = isFreeStats
      ? ''
      : `
      <button type="button" class="btn career-opponent-nav-btn" data-action="open-opponent-stats">相手毎成績を表示</button>
    `;

    const trendView = this.resolveCareerTrendView(detail);
    const isYearly = trendView.granularity === 'yearly';

    const comboChartCardHtml = `
      <section class="card" aria-label="合計P推移" data-balance-combo-card>
        <div class="combo-card-head">
          <h2 class="card-title">合計P推移</h2>
          <div class="trend-granularity-switch" role="group" aria-label="集計粒度切替" data-career-trend-granularity-switch>
            <button
              type="button"
              class="trend-granularity-btn"
              data-action="set-career-trend-granularity"
              data-granularity="monthly"
              aria-pressed="${!isYearly ? 'true' : 'false'}"
            >月別</button>
            <button
              type="button"
              class="trend-granularity-btn"
              data-action="set-career-trend-granularity"
              data-granularity="yearly"
              aria-pressed="${isYearly ? 'true' : 'false'}"
            >年別</button>
          </div>
        </div>
        ${this.renderMonthlyBalanceComboSvgHtml(detail, trendView)}
      </section>
    `;

    let periodListBodyHtml = '';
    const periodListTitle = isYearly ? '年別集計' : '月別集計';
    const periodListScopeHtml =
      !isYearly && trendView.selectedYear !== null
        ? `<span class="muted num" data-monthly-target-year>${this.escapeHtml(trendView.selectedYear)}年</span>`
        : '';

    if (trendView.isEmpty) {
      periodListBodyHtml = isYearly
        ? `
          <div class="empty-state" data-yearly-empty>
            <p>表示対象の年別集計データがありません。</p>
          </div>
        `
        : `
          <div class="empty-state" data-monthly-empty>
            <p>表示対象の月別集計データがありません。</p>
          </div>
        `;
    } else if (isYearly) {
      const yearlyDesktopRows = [...trendView.yearlyStats]
        .map((yStat) => {
          const year = yStat.year();
          return `
            <tr
              class="yearly-table-row"
              data-yearly-row="${this.escapeHtml(year)}"
              data-action="select-career-trend-year-from-list"
              data-year="${this.escapeHtml(year)}"
            >
              <th scope="row" class="sticky-col num">
                <button
                  type="button"
                  class="yearly-row-trigger num"
                  data-action="select-career-trend-year-from-list"
                  data-year="${this.escapeHtml(year)}"
                  aria-label="${this.escapeHtml(year)}年の月別集計を表示"
                >
                  <span>${this.escapeHtml(year)}年</span>
                  <span class="yearly-row-chevron" aria-hidden="true">›</span>
                </button>
              </th>
              <td class="num tone-${yStat.sessionsPlayedTone('unsigned')}" data-yearly-sessions>${yStat.sessionsPlayed()}対局</td>
              <td class="num tone-${yStat.gamesPlayedTone('unsigned')}" data-yearly-games>${this.escapeHtml(yStat.formatGamesPlayed({ withUnit: true }))}</td>
              <td class="num tone-${yStat.averageRankTone('unsigned')}" data-yearly-avg>${this.escapeHtml(yStat.averageRankText())}</td>
              <td class="num tone-${yStat.totalPoints().displayTone('signed')}" data-yearly-points>${this.escapeHtml(`${yStat.totalPoints().format({ signed: true })}pt`)}</td>
              <td class="num tone-${yStat.balance().displayTone('signed')}" data-yearly-balance>${this.escapeHtml(yStat.balance().format({ signed: true, withUnit: true }))}</td>
            </tr>
          `;
        })
        .join('');

      const yearlyMobileCards = [...trendView.yearlyStats]
        .map((yStat) => {
          const year = yStat.year();
          return `
            <article class="flat-breakdown-row" data-yearly-card="${this.escapeHtml(year)}">
              <button
                type="button"
                class="flat-breakdown-trigger"
                data-action="select-career-trend-year-from-list"
                data-year="${this.escapeHtml(year)}"
                aria-label="${this.escapeHtml(year)}年の月別集計を表示"
              >
                <span class="flat-breakdown-head">
                  <span class="flat-breakdown-name num">${this.escapeHtml(year)}年</span>
                  <span class="flat-breakdown-head-right">
                    <span class="flat-breakdown-metric num tone-${yStat.balance().displayTone('signed')}" data-mobile-yearly-balance>${this.escapeHtml(yStat.balance().format({ signed: true, withUnit: true }))}</span>
                    <span class="yearly-row-chevron" aria-hidden="true">›</span>
                  </span>
                </span>
                <span class="flat-breakdown-grid">
                  <span class="kv-pair"><span class="muted">参加対局数</span><span class="num tone-${yStat.sessionsPlayedTone('unsigned')}">${yStat.sessionsPlayed()}対局</span></span>
                  <span class="kv-pair"><span class="muted">対局数</span><span class="num tone-${yStat.gamesPlayedTone('unsigned')}" data-mobile-yearly-games>${this.escapeHtml(yStat.formatGamesPlayed({ withUnit: true }))}</span></span>
                  <span class="kv-pair"><span class="muted">平均着順</span><span class="num tone-${yStat.averageRankTone('unsigned')}" data-mobile-yearly-avg>${this.escapeHtml(yStat.averageRankText())}</span></span>
                  <span class="kv-pair"><span class="muted">総スコア</span><span class="num tone-${yStat.totalPoints().displayTone('signed')}">${this.escapeHtml(`${yStat.totalPoints().format({ signed: true })}pt`)}</span></span>
                </span>
              </button>
            </article>
          `;
        })
        .join('');

      periodListBodyHtml = `
        <div class="desktop-table-wrap">
          <table class="data-table data-table-monthly" data-yearly-desktop-table>
            <thead>
              <tr>
                <th scope="col" class="sticky-col">対局年</th>
                <th scope="col">参加対局数</th>
                <th scope="col">対局数</th>
                <th scope="col">平均着順</th>
                <th scope="col">総スコア</th>
                <th scope="col">合計P</th>
              </tr>
            </thead>
            <tbody>${yearlyDesktopRows}</tbody>
          </table>
        </div>
        <div class="mobile-breakdown-list flat-list" data-yearly-mobile-list>${yearlyMobileCards}</div>
      `;
    } else {
      const monthlyDesktopRows = [...trendView.activeMonthlyStats]
        .map((mStat) => {
          return `
            <tr data-monthly-row="${this.escapeHtml(mStat.yearMonth())}">
              <th scope="row" class="sticky-col num">${this.escapeHtml(mStat.yearMonth())}</th>
              <td class="num tone-${mStat.sessionsPlayedTone('unsigned')}" data-monthly-sessions>${mStat.sessionsPlayed()}対局</td>
              <td class="num tone-${mStat.gamesPlayedTone('unsigned')}" data-monthly-games>${this.escapeHtml(mStat.formatGamesPlayed({ withUnit: true }))}</td>
              <td class="num tone-${mStat.averageRankTone('unsigned')}" data-monthly-avg>${this.escapeHtml(mStat.averageRankText())}</td>
              <td class="num tone-${mStat.totalPoints().displayTone('signed')}" data-monthly-points>${this.escapeHtml(`${mStat.totalPoints().format({ signed: true })}pt`)}</td>
              <td class="num tone-${mStat.balance().displayTone('signed')}" data-monthly-balance>${this.escapeHtml(mStat.balance().format({ signed: true, withUnit: true }))}</td>
            </tr>
          `;
        })
        .join('');

      const monthlyMobileCards = [...trendView.activeMonthlyStats]
        .map((mStat) => {
          return `
            <article class="flat-breakdown-row" data-monthly-card="${this.escapeHtml(mStat.yearMonth())}">
              <div class="flat-breakdown-head">
                <span class="flat-breakdown-name num">${this.escapeHtml(mStat.yearMonth())}</span>
                <span class="flat-breakdown-metric num tone-${mStat.balance().displayTone('signed')}" data-mobile-monthly-balance>${this.escapeHtml(mStat.balance().format({ signed: true, withUnit: true }))}</span>
              </div>
              <div class="flat-breakdown-grid">
                <div class="kv-pair"><span class="muted">参加対局数</span><span class="num tone-${mStat.sessionsPlayedTone('unsigned')}">${mStat.sessionsPlayed()}対局</span></div>
                <div class="kv-pair"><span class="muted">対局数</span><span class="num tone-${mStat.gamesPlayedTone('unsigned')}" data-mobile-monthly-games>${this.escapeHtml(mStat.formatGamesPlayed({ withUnit: true }))}</span></div>
                <div class="kv-pair"><span class="muted">平均着順</span><span class="num tone-${mStat.averageRankTone('unsigned')}" data-mobile-monthly-avg>${this.escapeHtml(mStat.averageRankText())}</span></div>
                <div class="kv-pair"><span class="muted">総スコア</span><span class="num tone-${mStat.totalPoints().displayTone('signed')}">${this.escapeHtml(`${mStat.totalPoints().format({ signed: true })}pt`)}</span></div>
              </div>
            </article>
          `;
        })
        .join('');

      periodListBodyHtml = `
        <div class="desktop-table-wrap">
          <table class="data-table data-table-monthly" data-monthly-desktop-table>
            <thead>
              <tr>
                <th scope="col" class="sticky-col">対局年月</th>
                <th scope="col">参加対局数</th>
                <th scope="col">対局数</th>
                <th scope="col">平均着順</th>
                <th scope="col">総スコア</th>
                <th scope="col">合計P</th>
              </tr>
            </thead>
            <tbody>${monthlyDesktopRows}</tbody>
          </table>
        </div>
        <div class="mobile-breakdown-list flat-list" data-monthly-mobile-list>${monthlyMobileCards}</div>
      `;
    }

    const monthlyCardHtml = `
      <section class="card" aria-label="${this.escapeHtml(periodListTitle)}" data-monthly-stats-card data-period-stats-granularity="${this.escapeHtml(trendView.granularity)}">
        <div class="period-stats-card-head">
          <h2 class="card-title" data-period-stats-title>${this.escapeHtml(periodListTitle)}</h2>
          ${periodListScopeHtml}
        </div>
        ${periodListBodyHtml}
      </section>
    `;

    return `
      ${toolbarHtml}
      ${fourPlayerCardHtml}
      ${opponentNavBtnHtml}
      ${comboChartCardHtml}
      ${monthlyCardHtml}
    `;
  }

  /**
   * 対戦相手別成績画面（`00700`）のHTMLを組み立てる。
   * 通算成績画面から引き継いだ表示対象プレイヤーと開閉式の共通絞り込み条件に基づき、同一半荘に1回以上同卓（抜け番除外）した相手別の独立カード一覧（相手名・スコア・チップ・合計P・対局数）を多重枠入れ子なしで描画する。
   * @returns {string} 画面 `00700` HTML
   */
  renderOpponentStatsScreen() {
    const targetPlayer = this.#store.resolveCareerTargetPlayer(this.#careerPlayerId);
    if (targetPlayer === null) {
      throw new Error('表示対象のプレイヤーが存在しない');
    }

    const filterToolbarHtml = this.renderOpponentFilterToolbar();

    let criteria;
    try {
      criteria = this.buildStatsFilterCriteria();
      this.#store.filterSessions(criteria);
    } catch (filterErr) {
      const msg = filterErr instanceof Error ? filterErr.message : String(filterErr);
      return `
        ${filterToolbarHtml}
        <div class="banner banner-error" role="alert" data-stats-filter-error>
          <span>${this.escapeHtml(msg)}</span>
        </div>
      `;
    }

    const detail = this.#store.playerCareerDetail({
      ...criteria,
      playerId: targetPlayer.id(),
    });
    const opponentStats = detail.opponentStats();

    if (opponentStats.isEmpty()) {
      return `
        ${filterToolbarHtml}
        <section class="empty-state" data-opponent-empty>
          <p>同卓した対戦相手のデータがありません。</p>
        </section>
      `;
    }

    const cardsHtml = [...opponentStats]
      .map((opp) => {
        const oppIsSelf = this.#store.players().isSelf(opp.opponentId());
        return `
          <article class="card opponent-card" data-opponent-card="${this.escapeHtml(opp.opponentId())}">
            <div class="opponent-card-head">
              <h2 class="card-title opponent-card-name" data-opp-name>${this.renderPlayerNameWithSelfHtml(opp.opponentName(), oppIsSelf)}</h2>
            </div>
            <div class="opponent-metrics-grid">
              <div class="opponent-metric-item">
                <span class="muted">スコア</span>
                <strong class="opponent-metric-val num tone-${opp.directPointDiffTone('signed')}" data-opp-score>${this.escapeHtml(opp.formatDirectPointDiff({ withUnit: true }))}</strong>
              </div>
              <div class="opponent-metric-item">
                <span class="muted">チップ</span>
                <strong class="opponent-metric-val num tone-${opp.directChipDiffTone('signed')}" data-opp-chips>${this.escapeHtml(opp.formatDirectChipDiff({ withUnit: true }))}</strong>
              </div>
              <div class="opponent-metric-item">
                <span class="muted">合計P</span>
                <strong class="opponent-metric-val num tone-${opp.directBalanceDiffTone('signed')}" data-opp-balance>${this.escapeHtml(opp.formatDirectBalanceDiff({ withUnit: true }))}</strong>
              </div>
              <div class="opponent-metric-item">
                <span class="muted">対局数</span>
                <strong class="opponent-metric-val num tone-${opp.coGamesPlayedTone('unsigned')}" data-opp-games>${this.escapeHtml(opp.formatCoGamesPlayed({ withUnit: true }))}</strong>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    return `${filterToolbarHtml}${cardsHtml}`;
  }

  /**
   * ログインかつクラウド対局表示時のみ描画する控えめな共有状態バー HTML を組み立てる（`RULE-CLD-007`・`008`・`009`・`011`・`012`）。
   * 未ログイン時・初回統合待ち時・クラウド未同期対局時・通常の同期済み時および初回接続中（`connecting` / `reconnecting`）は空文字を返し、
   * 競合・同期エラー・同期中・未同期件数あり・他者オンライン接続中（2人以上）のみ表示する。
   * @param {import('../domain/GameSession.js').GameSession} session 現在表示中の対局セッション
   * @returns {string} 共有状態バー HTML または空文字
   */
  renderCloudSessionStatusBarHtml(session) {
    if (this.isReadOnlyShareMode() || !this.isCloudSyncActive()) {
      return '';
    }
    const meta = this.#cloudClient.sessionMeta(session.id());
    if (!meta) {
      return '';
    }
    const conflict = this.#pendingMutationQueue.conflict();
    const hasSessionConflict =
      conflict !== null && conflict.mutation.sessionId === session.id();
    const lastError = this.#pendingMutationQueue.lastError();
    const hasSessionPermanentError =
      lastError !== null &&
      lastError.permanent === true &&
      lastError.mutation.sessionId === session.id();
    const pendingCount = this.#pendingMutationQueue.countForSession(session.id());
    const isFlushing = this.#pendingMutationQueue.isFlushing();
    const busyAttr = isFlushing || this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const scopeLabel = meta.shareScopeType === 'SHARED' ? '共有対局' : 'クラウド保存';

    const isRoomActiveForSession =
      meta.shareScopeType === 'SHARED' &&
      this.#sessionRoomConnection.activeSessionId() === session.id();
    const onlineCount =
      isRoomActiveForSession && this.#sessionRoomConnection.isConnected()
        ? this.#sessionRoomConnection.onlineCount()
        : 0;
    const isOtherOnline =
      isRoomActiveForSession && this.#sessionRoomConnection.isConnected() && onlineCount >= 2;

    if (
      !hasSessionConflict &&
      !hasSessionPermanentError &&
      !isFlushing &&
      pendingCount === 0 &&
      !isOtherOnline
    ) {
      return '';
    }

    const presenceHtml = isOtherOnline
      ? `<span class="sync-presence-text muted" data-room-online-count="${onlineCount}">オンライン <span class="num">${onlineCount}</span>人</span>`
      : '';

    let statusHtml = '<span class="sync-status-text muted" data-sync-status="synced">✓ 同期済み</span>';
    let conflictActionHtml = '';
    if (hasSessionConflict) {
      statusHtml =
        '<span class="sync-status-text tone-negative" data-sync-status="conflict">⚠ 競合あり（要解決）</span>';
      conflictActionHtml = `<button type="button" class="btn btn-danger sync-bar-btn" data-action="open-conflict-modal" ${busyAttr}>競合を解決</button>`;
    } else if (hasSessionPermanentError) {
      statusHtml =
        '<span class="sync-status-text tone-negative" data-sync-status="error">⚠ 同期エラー</span>';
      conflictActionHtml = `<button type="button" class="btn sync-bar-btn" data-action="discard-session-sync-error" data-session-id="${this.escapeHtml(session.id())}" ${busyAttr}>未送信を破棄</button>`;
    } else if (isFlushing) {
      statusHtml = '<span class="sync-status-text muted" data-sync-status="syncing">同期中…</span>';
    } else if (pendingCount > 0) {
      statusHtml = `<span class="sync-status-text sync-status-warning" data-sync-status="pending">● 未同期 <span class="num">${pendingCount}</span>件</span>`;
    }

    const actionsHtml = conflictActionHtml
      ? `<div class="cloud-sync-bar-actions">${conflictActionHtml}</div>`
      : '';

    return `
      <div class="cloud-sync-bar" data-cloud-sync-bar data-share-scope="${this.escapeHtml(meta.shareScopeType)}" role="status">
        <div class="cloud-sync-bar-info">
          <span class="cloud-sync-scope">${this.escapeHtml(scopeLabel)}</span>
          ${presenceHtml}
          ${statusHtml}
        </div>
        ${actionsHtml}
      </div>
    `;
  }

  /**
   * フリー対局表示時のクラウド同期状態バーHTMLを組み立てる（`RULE-FREE-009`・`RULE-CLD-008`）。
   * フリー対局は `PRIVATE` 専用（DO不使用）のため、未同期・同期中・競合・同期エラー時のみ表示する。
   * @param {import('../domain/FreeSession.js').FreeSession} freeSession 表示中のフリー対局セッション
   * @returns {string} 同期状態バーHTML（通常同期済み時は空文字）
   */
  renderCloudFreeSessionStatusBarHtml(freeSession) {
    if (!this.isCloudSyncActive()) {
      return '';
    }
    const meta = this.#cloudClient.freeSessionMeta(freeSession.id());
    if (!meta) {
      return '';
    }
    const conflict = this.#pendingMutationQueue.conflict();
    const hasConflict =
      conflict !== null &&
      conflict.targetType === 'free-session' &&
      conflict.mutation.sessionId === freeSession.id();
    const lastError = this.#pendingMutationQueue.lastError();
    const hasPermanentError =
      lastError !== null &&
      lastError.permanent === true &&
      lastError.targetType === 'free-session' &&
      lastError.mutation.sessionId === freeSession.id();
    const pendingCount = this.#pendingMutationQueue.countForFreeSession(freeSession.id());
    const isFlushing = this.#pendingMutationQueue.isFlushing();
    const busyAttr = isFlushing || this.#isSubmitting ? 'disabled aria-busy="true"' : '';

    if (!hasConflict && !hasPermanentError && !isFlushing && pendingCount === 0) {
      return '';
    }

    let statusHtml = '<span class="sync-status-text muted" data-sync-status="synced">✓ 同期済み</span>';
    let conflictActionHtml = '';
    if (hasConflict) {
      statusHtml =
        '<span class="sync-status-text tone-negative" data-sync-status="conflict">⚠ 競合あり（要解決）</span>';
      conflictActionHtml = `<button type="button" class="btn btn-danger sync-bar-btn" data-action="open-conflict-modal" ${busyAttr}>競合を解決</button>`;
    } else if (hasPermanentError) {
      statusHtml =
        '<span class="sync-status-text tone-negative" data-sync-status="error">⚠ 同期エラー</span>';
      conflictActionHtml = `<button type="button" class="btn sync-bar-btn" data-action="discard-session-sync-error" data-session-id="${this.escapeHtml(freeSession.id())}" data-session-kind="free" ${busyAttr}>未送信を破棄</button>`;
    } else if (isFlushing) {
      statusHtml = '<span class="sync-status-text muted" data-sync-status="syncing">同期中…</span>';
    } else if (pendingCount > 0) {
      statusHtml = `<span class="sync-status-text sync-status-warning" data-sync-status="pending">● 未同期 <span class="num">${pendingCount}</span>件</span>`;
    }

    const actionsHtml = conflictActionHtml
      ? `<div class="cloud-sync-bar-actions">${conflictActionHtml}</div>`
      : '';

    return `
      <div class="cloud-sync-bar" data-cloud-sync-bar data-share-scope="PRIVATE" role="status">
        <div class="cloud-sync-bar-info">
          <span class="cloud-sync-scope">クラウド保存</span>
          ${statusHtml}
        </div>
        ${actionsHtml}
      </div>
    `;
  }

  /**
   * 共有 URL をアプリ内で閲覧専用表示しているときの上部状態バー HTML を組み立てる（`RULE-00900-001`・`RULE-CLD-011`）。
   * ゲスト参加許可 `ON` かつ未引き継ぎゲスト枠が存在する場合に限り、`自分の枠として参加`（未ログイン時は `ログインして参加`）ボタンを表示する。
   * @returns {string} 閲覧専用バー HTML（通常モード時は空文字）
   */
  renderReadOnlyShareBarHtml() {
    if (!this.isReadOnlyShareMode()) {
      return '';
    }
    const state = this.#readOnlyShareState;
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const canJoinGuestSlot =
      state.publicShare.guestJoinEnabled === true &&
      Array.isArray(state.claimableGuestSlots) &&
      state.claimableGuestSlots.length > 0;
    let joinActionHtml = '';
    if (canJoinGuestSlot) {
      if (this.isCloudSyncActive()) {
        joinActionHtml = `
          <div class="readonly-share-bar-actions">
            <button type="button" class="btn btn-primary sync-bar-btn" data-action="open-public-share-join-modal" ${busyAttr}>自分の枠として参加</button>
          </div>
        `;
      } else {
        joinActionHtml = `
          <div class="readonly-share-bar-actions">
            <button type="button" class="btn btn-primary sync-bar-btn" data-action="login-to-join-public-share" ${busyAttr}>ログインして参加</button>
          </div>
        `;
      }
    }
    return `
      <div class="readonly-share-bar" data-readonly-share-bar role="status">
        <div class="readonly-share-bar-info">
          <span class="cloud-sync-scope">閲覧専用</span>
          <span class="sync-status-text muted">端末データへは保存されません</span>
        </div>
        ${joinActionHtml}
      </div>
    `;
  }

  /**
   * 対局スコア帳画面（`00100`）のHTMLを組み立てる。
   * スコア帳テーブル上部に多重枠のない常時横並び2列の換算（P/pt）・チップ（P/枚）設定欄を集約配置する。
   * ツールバー操作は `＋ 半荘追加` の1箇所、チップ入力起動は表フッターの `チップ` 行の1箇所へ限定し、フッター `合計P` 行には場代を含まない `合計P` を表示する。
   * 閲覧専用モード時はローカル保存データを汚染せず同一レイアウトのまま全編集操作を無効化して表示する。
   * @returns {string} 画面 `00100` HTML
   */
  renderScoreLedgerScreen() {
    if (this.isViewingFreeSession()) {
      return this.renderFreeScoreLedgerScreen(this.#store.currentFreeSession());
    }
    const isReadOnly = this.isReadOnlyShareMode();
    const activeStore = this.activeDisplayStore();
    const session = activeStore.currentSession();
    if (!session) {
      return `
        <section class="empty-state">
          <h2 class="card-title">表示対象の対局が選択されていません</h2>
          <p>対局一覧から対象の対局を選択してください。</p>
          <button type="button" class="btn" data-action="switch-screen" data-screen="00500">← 対局一覧へ戻る</button>
        </section>
      `;
    }

    const rule = session.resolveRule(activeStore.rules());
    const settlement = session.settle(rule);
    const participantIds = [...session.participantIdsIterable()];

    const headerCols = participantIds
      .map((pid) => {
        const name = activeStore.players().getById(pid).name();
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
            const rawLineHtml =
              entryRes.rawScore !== null
                ? `\n                <div class="score-cell-raw num">${this.escapeHtml(entryRes.rawScore.format())}</div>`
                : '';
            return `
              <td>
                <div class="score-cell-pt num tone-${ptTone}">${this.escapeHtml(entryRes.totalPoint.format({ signed: true }))}</div>${rawLineHtml}
              </td>
            `;
          })
          .join('');
        if (isReadOnly) {
          return `
            <tr class="game-row is-readonly">
              <th scope="row" class="sticky-col score-row-head">
                <span class="game-row-trigger num">#${game.gameNumber()}</span>
              </th>
              ${cellsHtml}
            </tr>
          `;
        }
        return `
          <tr class="game-row" data-action="edit-game" data-game-id="${this.escapeHtml(game.id())}">
            <th scope="row" class="sticky-col score-row-head">
              <button type="button" class="game-row-trigger num" data-action="edit-game" data-game-id="${this.escapeHtml(game.id())}" aria-label="${game.gameNumber()}戦目を編集">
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
        return `<td class="num tone-${tone}" data-score-footer-points="${this.escapeHtml(pid)}">${this.escapeHtml(stat.totalPoints.format({ signed: true }))}</td>`;
      })
      .join('');

    const footerChipCells = participantIds
      .map((pid) => {
        const chips = settlement.memberStat(pid).chips;
        const tone = chips > 0 ? 'positive' : chips < 0 ? 'negative' : 'zero';
        const text = chips > 0 ? `+${chips}` : String(chips);
        const name = activeStore.players().getById(pid).name();
        if (isReadOnly) {
          return `
            <td class="num tone-${tone}">
              <span class="chip-cell-btn num tone-${tone}">${this.escapeHtml(text)}</span>
            </td>
          `;
        }
        return `
          <td class="num tone-${tone} chip-cell-interactive">
            <button type="button" class="chip-cell-btn num tone-${tone}" data-action="open-chip-modal" data-player-id="${this.escapeHtml(pid)}" aria-label="${this.escapeHtml(name)}のチップを入力">
              ${this.escapeHtml(text)}
            </button>
          </td>
        `;
      })
      .join('');

    const footerBalanceCells = participantIds
      .map((pid) => {
        const balanceAmount = settlement.memberStat(pid).gameBalanceAmount;
        const tone = balanceAmount.displayTone('signed');
        return `<td class="num tone-${tone}" data-score-footer-balance="${this.escapeHtml(pid)}">${this.escapeHtml(balanceAmount.format({ signed: true }))}</td>`;
      })
      .join('');

    const activeUnitField =
      !isReadOnly && this.#unitPriceKeypad && this.#unitPriceKeypad.sessionId === session.id()
        ? this.#unitPriceKeypad.activeField
        : null;
    const rateDisplayValue =
      !isReadOnly && this.#unitPriceKeypad && this.#unitPriceKeypad.sessionId === session.id()
        ? this.#unitPriceKeypad.draftRate
        : String(session.rate());
    const chipPriceDisplayValue =
      !isReadOnly && this.#unitPriceKeypad && this.#unitPriceKeypad.sessionId === session.id()
        ? this.#unitPriceKeypad.draftChipPrice
        : String(session.chipPrice());
    const rateActiveClass = activeUnitField === 'rate' ? ' is-keypad-active' : '';
    const chipActiveClass = activeUnitField === 'chip-price' ? ' is-keypad-active' : '';

    const toolbarHtml = isReadOnly
      ? `
        <div class="score-card-toolbar" data-score-toolbar>
          <div class="unit-price-group" role="group" aria-label="換算・チップ設定" data-unit-price-card>
            <div class="unit-price-box">
              <span class="unit-price-label">換算</span>
              <span class="unit-price-input num" data-readonly-rate>${this.escapeHtml(rateDisplayValue)}</span>
              <span class="unit-price-unit">P/pt</span>
            </div>
            <div class="unit-price-box">
              <span class="unit-price-label">チップ</span>
              <span class="unit-price-input num" data-readonly-chip-price>${this.escapeHtml(chipPriceDisplayValue)}</span>
              <span class="unit-price-unit">P/枚</span>
            </div>
          </div>
        </div>
      `
      : `
        <div class="score-card-toolbar" data-score-toolbar>
          <div class="unit-price-group" role="group" aria-label="換算・チップ設定" data-unit-price-card>
            <div class="unit-price-box${rateActiveClass}" data-unit-price-box="rate">
              <label for="rate-input" class="unit-price-label">換算</label>
              <input
                id="rate-input"
                type="text"
                inputmode="none"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
                data-numeric-mode="unsigned-int"
                data-unit-price-input="rate"
                class="unit-price-input num"
                aria-describedby="rate-unit"
                value="${this.escapeHtml(rateDisplayValue)}"
              />
              <span id="rate-unit" class="unit-price-unit">P/pt</span>
            </div>
            <div class="unit-price-box${chipActiveClass}" data-unit-price-box="chip-price">
              <label for="chip-price-input" class="unit-price-label">チップ</label>
              <input
                id="chip-price-input"
                type="text"
                inputmode="none"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
                data-numeric-mode="unsigned-int"
                data-unit-price-input="chip-price"
                class="unit-price-input num"
                aria-describedby="chip-price-unit"
                value="${this.escapeHtml(chipPriceDisplayValue)}"
              />
              <span id="chip-price-unit" class="unit-price-unit">P/枚</span>
            </div>
          </div>
        </div>
      `;

    const chipFooterRowHtml = isReadOnly
      ? `
              <tr class="chip-row is-readonly">
                <th scope="row" class="sticky-col score-row-head">
                  <span class="chip-row-trigger">チップ</span>
                </th>
                ${footerChipCells}
              </tr>
      `
      : `
              <tr class="chip-row" data-action="open-chip-modal">
                <th scope="row" class="sticky-col score-row-head">
                  <button type="button" class="chip-row-trigger" data-action="open-chip-modal" aria-label="チップを入力">チップ</button>
                </th>
                ${footerChipCells}
              </tr>
      `;

    const statusBarHtml = isReadOnly
      ? this.renderReadOnlyShareBarHtml()
      : this.renderCloudSessionStatusBarHtml(session);

    const emptyRowMessage = isReadOnly
      ? '半荘データがありません'
      : '右下の「＋」ボタンから記録してください';

    return `
      ${this.renderSessionInfoBarHtml(session)}
      ${statusBarHtml}
      <section class="card score-card" aria-label="対局スコア帳">
        ${toolbarHtml}
        <div class="score-table-wrap">
          <table class="score-table">
            <thead>
              <tr>
                <th scope="col" class="sticky-col">局</th>
                ${headerCols}
              </tr>
            </thead>
            <tbody>
              ${gameRowsHtml || `<tr><td colspan="${participantIds.length + 1}" class="score-empty-row muted">${emptyRowMessage}</td></tr>`}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" class="sticky-col">合計pt</th>
                ${footerPtCells}
              </tr>
              ${chipFooterRowHtml}
              <tr>
                <th scope="row" class="sticky-col">合計P</th>
                ${footerBalanceCells}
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
   * フリー対局表示時の対局スコア帳画面（`00100`）HTMLを組み立てる（`RULE-FREE-004`・`RULE-00100-017`・`019`）。
   * ツールバーは既存と同一の `[換算枠]`・`[チップ枠]`、スコア表は1行1半荘（`#`・`着順`・`スコア(pt)`）、フッターは `合計pt`・`チップ` 行とし、ガイド欄は4人フリー時のみ表示する。
   * @param {import('../domain/FreeSession.js').FreeSession} freeSession 表示中のフリー対局セッション
   * @returns {string} フリー対局スコア帳HTML
   */
  renderFreeScoreLedgerScreen(freeSession) {
    if (!freeSession) {
      return `
        <section class="empty-state">
          <h2 class="card-title">表示対象の対局が選択されていません</h2>
          <p>対局一覧から対象の対局を選択してください。</p>
          <button type="button" class="btn" data-action="switch-screen" data-screen="00500">← 対局一覧へ戻る</button>
        </section>
      `;
    }

    const settlement = freeSession.settle();
    const isUnitKeypadForThis =
      this.#unitPriceKeypad !== null &&
      this.#unitPriceKeypad.sessionKind === 'free' &&
      this.#unitPriceKeypad.sessionId === freeSession.id();
    const activeUnitField = isUnitKeypadForThis ? this.#unitPriceKeypad.activeField : null;
    const rateDisplayValue = isUnitKeypadForThis
      ? this.#unitPriceKeypad.draftRate
      : String(freeSession.rate());
    const chipPriceDisplayValue = isUnitKeypadForThis
      ? this.#unitPriceKeypad.draftChipPrice
      : String(freeSession.chipPrice());
    const rateActiveClass = activeUnitField === 'rate' ? ' is-keypad-active' : '';
    const chipActiveClass = activeUnitField === 'chip-price' ? ' is-keypad-active' : '';

    const gameRowsHtml = [...freeSession.gamesIterable()]
      .map((game) => {
        const ptTone = game.point().displayTone('signed');
        return `
          <tr class="game-row free-game-row" data-action="edit-free-game" data-free-game-id="${this.escapeHtml(game.id())}">
            <th scope="row" class="sticky-col score-row-head">
              <button type="button" class="game-row-trigger num" data-action="edit-free-game" data-free-game-id="${this.escapeHtml(game.id())}" aria-label="${game.gameNumber()}戦目を編集">#${game.gameNumber()}</button>
            </th>
            <td class="num free-rank-cell" data-free-game-rank="${this.escapeHtml(game.id())}">${game.finishRank()}着</td>
            <td class="num free-point-cell tone-${ptTone}" data-free-game-point="${this.escapeHtml(game.id())}">${this.escapeHtml(game.point().format({ signed: true }))}</td>
          </tr>
        `;
      })
      .join('');

    const guideHtml =
      freeSession.tablePlayerCount() === 4
        ? `
          <div class="score-guide-actions" data-score-guide-actions>
            <button type="button" class="btn" data-action="open-fu-guide">符計算</button>
            <button type="button" class="btn" data-action="open-yaku-guide">役一覧</button>
          </div>
        `
        : '';

    return `
      ${this.renderFreeSessionInfoBarHtml(freeSession)}
      ${this.renderCloudFreeSessionStatusBarHtml(freeSession)}
      <section class="card score-card" aria-label="フリー対局スコア帳" data-free-score-card>
        <div class="score-card-toolbar" data-score-toolbar>
          <div class="unit-price-group" role="group" aria-label="換算・チップ設定" data-unit-price-card>
            <div class="unit-price-box${rateActiveClass}" data-unit-price-box="rate">
              <label for="rate-input" class="unit-price-label">換算</label>
              <input
                id="rate-input"
                type="text"
                inputmode="none"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
                data-numeric-mode="unsigned-int"
                data-unit-price-input="rate"
                class="unit-price-input num"
                aria-describedby="rate-unit"
                value="${this.escapeHtml(rateDisplayValue)}"
              />
              <span id="rate-unit" class="unit-price-unit">P/pt</span>
            </div>
            <div class="unit-price-box${chipActiveClass}" data-unit-price-box="chip-price">
              <label for="chip-price-input" class="unit-price-label">チップ</label>
              <input
                id="chip-price-input"
                type="text"
                inputmode="none"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
                data-numeric-mode="unsigned-int"
                data-unit-price-input="chip-price"
                class="unit-price-input num"
                aria-describedby="chip-price-unit"
                value="${this.escapeHtml(chipPriceDisplayValue)}"
              />
              <span id="chip-price-unit" class="unit-price-unit">P/枚</span>
            </div>
          </div>
        </div>
        <div class="score-table-wrap">
          <table class="score-table free-score-table" data-free-score-table>
            <thead>
              <tr>
                <th scope="col" class="sticky-col">#</th>
                <th scope="col" class="free-rank-col">着順</th>
                <th scope="col">スコア(pt)</th>
              </tr>
            </thead>
            <tbody>
              ${gameRowsHtml || '<tr><td colspan="3" class="score-empty-row muted">右下の「＋」ボタンから記録してください</td></tr>'}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colspan="2">合計pt</th>
                <td class="num tone-${settlement.totalPoints().displayTone('signed')}" data-free-footer-points>${this.escapeHtml(settlement.totalPoints().format({ signed: true }))}</td>
              </tr>
              <tr class="chip-row free-chip-row" data-action="open-free-chip-modal">
                <th scope="row" colspan="2">
                  <button type="button" class="chip-row-trigger" data-action="open-free-chip-modal" aria-label="チップ枚数を入力">チップ</button>
                </th>
                <td class="num chip-cell-interactive">
                  <button type="button" class="chip-cell-btn num tone-${settlement.chipDeltaTone('signed')}" data-action="open-free-chip-modal" data-free-footer-chips aria-label="チップ枚数を入力">${this.escapeHtml(settlement.formatChipDelta({ withUnit: true }))}</button>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
      ${guideHtml}
    `;
  }

  /**
   * フリー半荘の追加・編集ポップアップ内部HTMLを組み立てる（`RULE-FREE-004`）。
   * 卓人数（4人:1〜4着 / 3人:1〜3着）に応じた1タップ着順選択と下部固定数値キーパッド連動の0.1ptスコア入力欄を備える。
   * @param {object} modal フリー半荘モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderFreeHalfGameModalContent(modal) {
    const isEditing = modal.mode === 'edit';
    const isThreePlayer = modal.tablePlayerCount === 3;
    const ranks = isThreePlayer ? [1, 2, 3] : [1, 2, 3, 4];
    const rankButtonsHtml = ranks
      .map(
        (rank) => `
          <button
            type="button"
            class="btn free-rank-choice-btn num"
            data-action="select-free-game-rank"
            data-finish-rank="${rank}"
            aria-pressed="${modal.finishRank === rank ? 'true' : 'false'}"
          >${rank}着</button>
        `
      )
      .join('');

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">${this.escapeHtml(modal.title)}</h2>
        <div class="modal-header-actions">
          ${
            isEditing
              ? `<button type="button" class="btn btn-danger flat-row-btn" data-action="confirm-delete-free-game" data-free-game-id="${this.escapeHtml(modal.gameId)}">削除</button>`
              : ''
          }
          <button type="button" class="btn flat-row-btn" data-action="close-modal">キャンセル</button>
        </div>
      </div>
      <div class="inline-popup-body">
        <div class="field">
          <span class="field-label">着順</span>
          <div class="free-rank-choice-grid${isThreePlayer ? ' is-three-player' : ''}" role="group" aria-label="着順選択" data-free-rank-choices>
            ${rankButtonsHtml}
          </div>
        </div>
        <div class="field free-point-field">
          <label class="field-label" for="free-game-point-input">スコア (pt)</label>
          <div class="hundreds-wrap is-keypad-active">
            <input
              id="free-game-point-input"
              type="text"
              inputmode="none"
              autocomplete="off"
              autocorrect="off"
              spellcheck="false"
              data-numeric-mode="signed-decimal-1"
              data-free-point-input
              class="hundreds-input num"
              aria-label="スコア（0.1pt単位）"
              value="${this.escapeHtml(modal.pointInput ?? '')}"
              placeholder="0"
            />
            <span class="hundreds-suffix">pt</span>
          </div>
        </div>
        <div class="inline-diff-status muted" data-free-game-status role="status" aria-live="polite"></div>
      </div>
    `;
  }

  /**
   * フリー対局のセッション合計チップ増減枚数入力ポップアップ内部HTMLを組み立てる（`RULE-FREE-004`）。
   * @param {{ currentChipDelta: number, draftChipDelta: string }} modal フリーチップモーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderFreeChipModalContent(modal) {
    const saved = modal.currentChipDelta ?? 0;
    const savedTone = this.chipToneClass(saved);
    const savedText = saved > 0 ? `+${saved}枚` : `${saved}枚`;
    const draftTone = this.chipToneClass(modal.draftChipDelta);
    return `
      <div class="modal-header chip-sheet-header">
        <h2 id="janbo-modal-title" class="modal-title">チップ</h2>
        <div class="modal-header-actions">
          <button type="button" class="btn flat-row-btn" data-action="close-modal">キャンセル</button>
        </div>
      </div>
      <div class="inline-popup-body free-chip-body">
        <div class="free-chip-current-row">
          <span class="muted">現在のチップ合計</span>
          <strong class="num ${savedTone}" data-free-chip-current>${this.escapeHtml(savedText)}</strong>
        </div>
        <div class="field">
          <label class="field-label" for="free-chip-delta-input">変更後（セッション合計枚数）</label>
          <div class="hundreds-wrap is-keypad-active">
            <input
              id="free-chip-delta-input"
              type="text"
              inputmode="none"
              autocomplete="off"
              autocorrect="off"
              spellcheck="false"
              data-numeric-mode="signed-int"
              data-free-chip-input
              class="hundreds-input num ${draftTone}"
              aria-label="セッション合計チップ枚数"
              value="${this.escapeHtml(modal.draftChipDelta ?? '0')}"
            />
            <span class="hundreds-suffix">枚</span>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * 半荘素点入力・編集ポップアップの内部HTMLを組み立てる。
   * OSソフトキーボードを起動しない `inputmode="none"` の入力グリッド（4人セット4枠・3人セット3枠）と固定高さ差分行で構成し、主操作は下部固定キーパッドの `確定` 1箇所へ集約する。
   * @param {object} modal 半荘モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderHalfGameModalContent(modal) {
    const session = this.#store.currentSession();
    const draft = this.#inlineDraft;
    if (!session || !draft) return '';
    const isEditing = modal.mode === 'edit';
    const isPointMode = session.isPointInput();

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
                data-numeric-mode="${isPointMode ? 'signed-decimal-1' : 'signed-int'}"
                class="hundreds-input num"
                data-inline-score="${this.escapeHtml(pid)}"
                aria-label="${this.escapeHtml(playerName)}${isPointMode ? 'のポイント（0.1pt単位）' : 'の素点（百点単位）'}"
                value="${this.escapeHtml(val)}"
                placeholder="${isPointMode ? '0' : '250'}"
              />
              <span class="hundreds-suffix">${isPointMode ? 'pt' : '00'}</span>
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
        <div class="inline-score-grid${session.isThreePlayer() ? ' is-three-player' : ''}">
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
   * 画面下部に固定高さで表示するアプリ内数値キーパッドHTMLを生成する。
   * 数字 `0`〜`9`、符号切替 `±`（非負整数入力時は無効）、小数点 `.`（ポイント直接入力時のみ）、1文字削除、欄クリア、前後欄移動 `◀` / `▶`、および `確定` を同一の固定高さ（`220px`＋セーフエリア）内に配置する。
   * @param {{ allowSign?: boolean, allowDecimal?: boolean, isUnitPriceDock?: boolean, isFeePaidDock?: boolean }} [options] キーパッド表示オプション
   * @returns {string} アプリ内数値キーパッドHTML
   */
  renderNumericKeypadHtml(options = {}) {
    const allowSign = options?.allowSign !== false;
    const allowDecimal = Boolean(options?.allowDecimal);
    const isUnitPriceDock = Boolean(options?.isUnitPriceDock);
    const isFeePaidDock = Boolean(options?.isFeePaidDock);
    const submitBusyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const signDisabledAttr = allowSign ? '' : 'disabled aria-disabled="true"';
    const dockClass = isUnitPriceDock
      ? 'numeric-keypad-dock unit-price-keypad-dock'
      : isFeePaidDock
        ? 'numeric-keypad-dock fee-paid-keypad-dock'
        : 'numeric-keypad-dock';
    const dockExtraAttr = isUnitPriceDock
      ? ' data-unit-price-keypad'
      : isFeePaidDock
        ? ' data-fee-paid-keypad'
        : '';
    if (allowDecimal) {
      return `
        <div class="${dockClass}" data-numeric-keypad${dockExtraAttr} role="group" aria-label="数値入力キーパッド">
          <div class="numeric-keypad-grid numeric-keypad-grid-decimal">
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="7" aria-label="7">7</button>
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="8" aria-label="8">8</button>
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="9" aria-label="9">9</button>
            <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="backspace" aria-label="1文字削除">⌫</button>
            <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="clear" aria-label="欄クリア">クリア</button>
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="4" aria-label="4">4</button>
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="5" aria-label="5">5</button>
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="6" aria-label="6">6</button>
            <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="prev" aria-label="前の入力欄へ移動">◀</button>
            <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="next" aria-label="次の入力欄へ移動">▶</button>
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="1" aria-label="1">1</button>
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="2" aria-label="2">2</button>
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="3" aria-label="3">3</button>
            <button type="button" class="keypad-btn keypad-btn-sub keypad-btn-span2" data-action="keypad-press" data-keypad-key="sign" aria-label="符号切替" ${signDisabledAttr}>±</button>
            <button type="button" class="keypad-btn num keypad-btn-span2" data-action="keypad-press" data-keypad-key="0" aria-label="0">0</button>
            <button type="button" class="keypad-btn num" data-action="keypad-press" data-keypad-key="." aria-label="小数点">.</button>
            <button type="button" class="keypad-btn btn-primary keypad-btn-span2" data-action="keypad-press" data-keypad-key="submit" ${submitBusyAttr}>確定</button>
          </div>
        </div>
      `;
    }
    return `
      <div class="${dockClass}" data-numeric-keypad${dockExtraAttr} role="group" aria-label="数値入力キーパッド">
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
          <button type="button" class="keypad-btn keypad-btn-sub" data-action="keypad-press" data-keypad-key="sign" aria-label="符号切替" ${signDisabledAttr}>±</button>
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

    const isPointMode = session.isPointInput();
    const rule = session.resolveRule(this.#store.rules());
    const container = this.#modalRoot;
    const diffEl = container.querySelector('[data-inline-diff]');
    const submitBtn = container.querySelector('[data-keypad-key="submit"]');
    const auxEl = container.querySelector('[data-inline-aux]');
    if (!diffEl || !auxEl) return;

    const tableSize = session.gameFormat().tableSize();
    const selectedIds = draft.participantIds;
    let draftResult = null;
    let inputErrorText = null;
    let waitingSignNumber = false;

    if (selectedIds.length !== tableSize) {
      inputErrorText = `参加${tableSize}人を選択してください（現在 ${selectedIds.length}人）`;
    } else if (isPointMode) {
      const hasInvalidChar = selectedIds.some((pid) => {
        const raw = draft.entriesByPlayer.get(pid).hundredsInput;
        if (raw === null || raw === '' || raw === '-') return false;
        return !/^-?\d+(\.\d?)?$/.test(raw);
      });
      const hasIncompleteTyping = selectedIds.some((pid) => {
        const raw = draft.entriesByPlayer.get(pid).hundredsInput;
        if (raw === null) return false;
        const trimmed = String(raw).trim();
        return trimmed === '-' || trimmed.endsWith('.');
      });

      if (hasInvalidChar) {
        inputErrorText = 'ポイントは数字・先頭マイナス・小数点（0.1pt単位）のみで入力してください。';
      } else if (hasIncompleteTyping) {
        waitingSignNumber = true;
      } else {
        const draftInputs = selectedIds.map((pid) => {
          const e = draft.entriesByPlayer.get(pid);
          const text = e.hundredsInput === null ? null : String(e.hundredsInput).trim();
          return {
            playerId: pid,
            pointInput: text === '' ? null : text,
            autoFilled: e.autoFilled,
            manuallyEdited: e.manuallyEdited,
          };
        });

        try {
          draftResult = session.recalculatePointInlineDraft(draftInputs);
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
                pointSum: null,
                isReady: false,
              };
              continue;
            }

            stateEntry.hundredsInput = item.pointInput;
            stateEntry.autoFilled = item.autoFilled;
            stateEntry.manuallyEdited = item.manuallyEdited;
            if (inputEl && document.activeElement !== inputEl) {
              inputEl.value = item.pointInput ?? '';
            }
            if (wrapEl) {
              wrapEl.classList.toggle('is-autofilled', item.autoFilled && !item.manuallyEdited);
            }
          }
        } catch (err) {
          inputErrorText = err instanceof Error ? err.message : String(err);
        }
      }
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
    } else if (isPointMode && draftResult && draftResult.pointSum !== null) {
      if (draftResult.pointSum.isZero()) {
        diffEl.textContent = '';
        diffEl.className = 'inline-diff-status num';
      } else {
        diffEl.textContent = `合計差 ${draftResult.pointSum.format({ signed: true })}pt`;
        diffEl.className = 'inline-diff-status num tone-negative';
      }
    } else if (!isPointMode && draftResult && draftResult.rawSum !== null) {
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
    if (!isPointMode && draftResult && rule !== null) {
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
      if (rule === null || !rule.showsTobiInput() || !bustedSet.has(pid)) {
        stateEntry.bustedBy = null;
      } else if (
        stateEntry.bustedBy !== null &&
        (stateEntry.bustedBy === pid || !nonBustedSet.has(stateEntry.bustedBy))
      ) {
        stateEntry.bustedBy = null;
      }
    }

    const tieGroups =
      !isPointMode &&
      rule !== null &&
      selectedIds.length === tableSize &&
      draft.seatOrderIds.length === tableSize &&
      draftResult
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
      session.inputMode(),
      session.participantCount(),
      selectedIds.join(','),
      rule !== null && rule.showsTobiInput() ? `tobi-on:${bustedIds.join(',')}` : 'tobi-off',
      nonBustedIds.join(','),
      tieSignature,
      rule !== null ? rule.tieRule() : 'point',
      rule !== null && rule.showsYakitoriInput() ? 'yaki-on' : 'yaki-off',
    ].join('|');

    if (forceAuxRender || auxSignature !== draft.lastAuxSignature) {
      draft.lastAuxSignature = auxSignature;
      auxEl.innerHTML = this.renderInlineAuxControls(session, rule, bustedIds, nonBustedIds, tieGroups);
    }
    this.syncKeypadHighlightDom();
  }

  /**
   * 該当条件発生時のみ展開するインライン補助入力（回し対局時の参加人数切替・飛ばし相手・同点優先選択・焼き鳥）のHTMLを組み立てる。
   * 回し対局時（4人セット5〜6人・3人セット4〜5人）のみ参加メンバー切替を表示し、トビONかつマイナス素点発生時のみ飛ばし相手選択を表示し、同点優先はルールが席順優先かつ同点発生時のみ同点メンバー同士の上下選択を表示する。
   * @param {import('../domain/GameSession.js').GameSession} session 対象対局セッション
   * @param {ScoringRule} rule 適用計算ルール
   * @param {string[]} bustedIds トビ該当プレイヤーID一覧
   * @param {string[]} nonBustedIds 非トビプレイヤーID一覧
   * @param {Array<{ score: RawScore, playerIds: readonly string[] }>} tieGroups 同点グループ一覧
   * @returns {string} 補助入力HTML
   */
  renderInlineAuxControls(session, rule, bustedIds, nonBustedIds, tieGroups) {
    const draft = this.#inlineDraft;
    const tableSize = session.gameFormat().tableSize();
    const blocks = [];

    // 回し対局時（4人セット5〜6人・3人セット4〜5人）のみの参加人数切替（固定人数対局時は非表示）
    if (session.participantCount() > tableSize) {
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
          <span class="inline-aux-label">参加${tableSize}人:</span>
          <div class="inline-aux-group">${buttons}</div>
        </div>
      `);
    }

    // トビONかつマイナス素点発生時のみ飛ばし相手単一選択を表示（未発生時・OFF時・ポイント入力時は非表示）
    if (rule !== null && rule.showsTobiInput() && bustedIds.length > 0) {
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

    // 同点優先選択はルールが席順優先かつ同点発生時のみ、同点メンバー同士の上下選択のみ表示する（ポイント入力時は非表示）
    if (rule !== null && rule.showsSeatOrderInput(tieGroups.length > 0) && draft.participantIds.length === tableSize) {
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

    // 焼き鳥ON時のみの焼き鳥指定欄（ポイント入力時は非表示）
    if (rule !== null && rule.showsYakitoriInput() && draft.participantIds.length === tableSize) {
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
   * 対局集計画面（`00200`）のHTMLを組み立てる。
   * 場代立替・割り勘5方式設定（`場代立替` は下部固定アプリ内数値キーパッドによる符号付き整数入力）、多重枠なしの単一 `ポイント移動リスト` カード（完了チェック・不一致抑止案内・単一プライマリボタン `集計テキストをコピー`）、およびメンバー別集計内訳7項目一覧で構成する。
   * @returns {string} 画面 `00200` HTML
   */
  renderSettlementScreen() {
    if (this.isViewingFreeSession()) {
      return this.renderFreeSettlementScreen(this.#store.currentFreeSession());
    }
    const isReadOnly = this.isReadOnlyShareMode();
    const activeStore = this.activeDisplayStore();
    const session = activeStore.currentSession();
    if (!session) {
      return `
        <section class="empty-state">
          <h2 class="card-title">集計対象の対局が選択されていません</h2>
          <p>対局一覧から対象の対局を選択してください。</p>
          <button type="button" class="btn" data-action="switch-screen" data-screen="00500">← 対局一覧へ戻る</button>
        </section>
      `;
    }

    const rule = session.resolveRule(activeStore.rules());
    const settlement = session.settle(rule);
    const participantIds = [...session.participantIdsIterable()];
    const feeModes = [
      { id: 'equal', label: '全員で均等割り' },
      { id: 'games', label: '参加半荘数で按分' },
      { id: 'last', label: 'ラス払い' },
      { id: 'top', label: 'トップ払い' },
      { id: 'manual', label: '手動で各自の負担を指定' },
    ];
    const currentFeeModeLabel =
      feeModes.find((m) => m.id === session.feeSplitMode())?.label ?? session.feeSplitMode();

    const activeFeePaidPid =
      !isReadOnly && this.#feePaidKeypad && this.#feePaidKeypad.sessionId === session.id()
        ? this.#feePaidKeypad.activePlayerId
        : null;

    const feePaidRowsHtml = participantIds
      .map((pid) => {
        const name = activeStore.players().getById(pid).name();
        const displayValue =
          !isReadOnly && this.#feePaidKeypad && this.#feePaidKeypad.sessionId === session.id()
            ? String(this.#feePaidKeypad.draftByPlayerId[pid] ?? '')
            : String(session.feePaidOf(pid));
        const feePaidTone = this.resolveFeePaidTone(displayValue);
        if (isReadOnly) {
          return `
            <div class="member-input-row fee-paid-row is-readonly">
              <span class="member-row-name" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</span>
              <span class="readonly-field-value num tone-${feePaidTone}">${this.escapeHtml(new PointAmount(session.feePaidOf(pid)).format({ withUnit: true }))}</span>
            </div>
          `;
        }
        const activeClass = activeFeePaidPid === pid ? ' is-keypad-active' : '';
        return `
          <div class="member-input-row fee-paid-row${activeClass}" data-fee-paid-row="${this.escapeHtml(pid)}">
            <label class="member-row-name" for="fee-paid-${this.escapeHtml(pid)}" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</label>
            <input
              id="fee-paid-${this.escapeHtml(pid)}"
              type="text"
              inputmode="none"
              autocomplete="off"
              autocorrect="off"
              spellcheck="false"
              data-numeric-mode="signed-int"
              data-fee-paid-input="${this.escapeHtml(pid)}"
              data-player-id="${this.escapeHtml(pid)}"
              class="money-input fee-paid-input num tone-${feePaidTone}"
              value="${this.escapeHtml(displayValue)}"
            />
          </div>
        `;
      })
      .join('');

    const negativeTotalFeeWarningHtml = settlement.hasNegativeTotalFee()
      ? `<div class="banner banner-warning" role="status" data-negative-total-fee-warning>${this.escapeHtml(settlement.negativeTotalFeeWarningMessage())}</div>`
      : '';

    const manualFeeSectionHtml =
      session.feeSplitMode() === 'manual'
        ? `
          <div class="field">
            <h3 class="section-subtitle">各自の場代負担（手動指定）</h3>
            ${
              settlement.hasManualFeeMismatch()
                ? `<div class="banner banner-warning" role="status" data-manual-fee-warning>${this.escapeHtml(settlement.manualFeeWarningMessage())}</div>`
                : `<div class="banner banner-success" data-manual-fee-ok>負担合計: ${new PointAmount(settlement.feeShareSum()).format({ withUnit: true })}（場代総額と一致）</div>`
            }
            ${participantIds
              .map((pid) => {
                const name = activeStore.players().getById(pid).name();
                const manual = session.manualFeeShareOf(pid);
                if (isReadOnly) {
                  return `
                    <div class="member-input-row">
                      <span class="member-row-name" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</span>
                      <span class="readonly-field-value num">${this.escapeHtml(new PointAmount(manual).format({ withUnit: true }))}</span>
                    </div>
                  `;
                }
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

    let transferBodyHtml = '';
    if (settlement.isTransferSuppressed()) {
      transferBodyHtml = `
        <div class="banner banner-warning" role="status" data-transfer-suppressed>
          <span>${this.escapeHtml(settlement.warningMessage())} 不一致を解消するとポイント移動リストが算出されます。</span>
        </div>
      `;
    } else if (settlement.transferCount() === 0) {
      transferBodyHtml =
        '<p class="transfer-empty muted" data-transfer-empty>移動はありません（全員の差引が0Pです）。</p>';
    } else {
      const rowsHtml = [...settlement]
        .map((item) => {
          const fromName = activeStore.players().getById(item.fromPlayerId()).name();
          const toName = activeStore.players().getById(item.toPlayerId()).name();
          if (isReadOnly) {
            return `
              <div class="flat-row-wrap">
                <div class="transfer-row is-readonly ${item.isSettled() ? 'is-settled' : ''}" data-readonly-transfer-row>
                  <span class="transfer-label">${item.isSettled() ? '\u2611' : '\u2610'} ${this.escapeHtml(fromName)} → ${this.escapeHtml(toName)}</span>
                  <span class="transfer-amount num">${this.escapeHtml(item.pointAmount().format({ withUnit: true }))}</span>
                </div>
              </div>
            `;
          }
          return `
            <div class="flat-row-wrap">
              <button
                type="button"
                class="transfer-row ${item.isSettled() ? 'is-settled' : ''}"
                data-action="toggle-transfer-settled"
                data-from-id="${this.escapeHtml(item.fromPlayerId())}"
                data-to-id="${this.escapeHtml(item.toPlayerId())}"
                aria-pressed="${item.isSettled() ? 'true' : 'false'}"
              >
                <span class="transfer-label">${item.isSettled() ? '\u2611' : '\u2610'} ${this.escapeHtml(fromName)} → ${this.escapeHtml(toName)}</span>
                <span class="transfer-amount num">${this.escapeHtml(item.pointAmount().format({ withUnit: true }))}</span>
              </button>
            </div>
          `;
        })
        .join('');
      transferBodyHtml = `<div class="flat-list" data-transfer-list>${rowsHtml}</div>`;
    }

    const finalSettlementCardHtml = `
      <section class="card" aria-label="ポイント移動リスト" data-final-settlement-card>
        <div class="card-header">
          <h2 class="card-title">ポイント移動リスト</h2>
          <button type="button" class="btn btn-primary" data-action="copy-settlement-text" ${settlement.isTransferSuppressed() ? 'disabled' : ''}>
            集計テキストをコピー
          </button>
        </div>
        ${transferBodyHtml}
      </section>
    `;

    const totalFeeAmount = settlement.totalFeeAmount();

    const desktopBreakdownRows = participantIds
      .map((pid) => {
        const name = activeStore.players().getById(pid).name();
        const st = settlement.memberStat(pid);
        const gamesTone = st.gamesPlayed > 0 ? 'positive' : 'zero';
        const avgRankTone = st.averageRank ? `tone-${st.averageRank.displayTone('unsigned')}` : 'tone-zero';
        const gameBal = st.gameBalanceAmount;
        const feeShare = st.feeShareAmount;
        const feePaid = st.feePaidAmount;
        const settlementNet = st.settlementNetAmount;
        return `
          <tr data-settlement-row="${this.escapeHtml(pid)}">
            <th scope="row" class="sticky-col" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</th>
            <td class="num tone-${gamesTone}" data-settlement-games="${this.escapeHtml(pid)}">${st.gamesPlayed}戦</td>
            <td class="num ${avgRankTone}" data-settlement-avg-rank="${this.escapeHtml(pid)}">${this.escapeHtml(st.averageRankText)}</td>
            <td class="num tone-${st.totalPoints.displayTone('signed')}" data-settlement-points="${this.escapeHtml(pid)}">${this.escapeHtml(st.totalPoints.format({ signed: true }))}</td>
            <td class="num tone-${gameBal.displayTone('signed')}" data-settlement-balance="${this.escapeHtml(pid)}">${this.escapeHtml(gameBal.format({ signed: true, withUnit: true }))}</td>
            <td class="num tone-${feeShare.displayTone('unsigned')}" data-settlement-fee-share="${this.escapeHtml(pid)}">${this.escapeHtml(feeShare.format({ withUnit: true }))}</td>
            <td class="num tone-${feePaid.displayTone('unsigned')}" data-settlement-fee-paid="${this.escapeHtml(pid)}">${this.escapeHtml(feePaid.format({ withUnit: true }))}</td>
            <td class="num tone-${settlementNet.displayTone('signed')}" data-settlement-net="${this.escapeHtml(pid)}">${this.escapeHtml(settlementNet.format({ signed: true, withUnit: true }))}</td>
          </tr>
        `;
      })
      .join('');

    const mobileBreakdownCards = participantIds
      .map((pid) => {
        const name = activeStore.players().getById(pid).name();
        const st = settlement.memberStat(pid);
        const gamesTone = st.gamesPlayed > 0 ? 'positive' : 'zero';
        const avgRankTone = st.averageRank ? `tone-${st.averageRank.displayTone('unsigned')}` : 'tone-zero';
        const gameBal = st.gameBalanceAmount;
        const feeShare = st.feeShareAmount;
        const feePaid = st.feePaidAmount;
        const settlementNet = st.settlementNetAmount;
        return `
          <article class="flat-breakdown-row" data-mobile-settlement-row="${this.escapeHtml(pid)}">
            <div class="flat-breakdown-head">
              <span class="flat-breakdown-name ellipsis-text" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</span>
              <span class="flat-breakdown-metric"><span class="flat-breakdown-metric-label muted">差引</span> <strong class="num tone-${settlementNet.displayTone('signed')}" data-mobile-net="${this.escapeHtml(pid)}">${this.escapeHtml(settlementNet.format({ signed: true, withUnit: true }))}</strong></span>
            </div>
            <div class="flat-breakdown-grid">
              <div class="kv-pair"><span class="muted">参加半荘</span><span class="num tone-${gamesTone}" data-mobile-games="${this.escapeHtml(pid)}">${st.gamesPlayed}戦</span></div>
              <div class="kv-pair"><span class="muted">平均着順</span><span class="num ${avgRankTone}" data-mobile-avg-rank="${this.escapeHtml(pid)}">${this.escapeHtml(st.averageRankText)}</span></div>
              <div class="kv-pair"><span class="muted">合計pt</span><span class="num tone-${st.totalPoints.displayTone('signed')}" data-mobile-points="${this.escapeHtml(pid)}">${this.escapeHtml(st.totalPoints.format({ signed: true }))}</span></div>
              <div class="kv-pair"><span class="muted">合計P</span><span class="num tone-${gameBal.displayTone('signed')}" data-mobile-balance="${this.escapeHtml(pid)}">${this.escapeHtml(gameBal.format({ signed: true, withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">場代負担</span><span class="num tone-${feeShare.displayTone('unsigned')}" data-mobile-fee-share="${this.escapeHtml(pid)}">${this.escapeHtml(feeShare.format({ withUnit: true }))}</span></div>
              <div class="kv-pair"><span class="muted">場代立替</span><span class="num tone-${feePaid.displayTone('unsigned')}" data-mobile-fee-paid="${this.escapeHtml(pid)}">${this.escapeHtml(feePaid.format({ withUnit: true }))}</span></div>
            </div>
          </article>
        `;
      })
      .join('');

    const statusBarHtml = isReadOnly
      ? this.renderReadOnlyShareBarHtml()
      : this.renderCloudSessionStatusBarHtml(session);

    const feeSplitControlHtml = isReadOnly
      ? `
        <div class="member-input-row">
          <span class="member-row-name muted">場代割り勘方法</span>
          <span class="readonly-field-value" data-readonly-fee-split>${this.escapeHtml(currentFeeModeLabel)}</span>
        </div>
      `
      : `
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
      `;

    return `
      ${this.renderSessionInfoBarHtml(session)}
      ${statusBarHtml}
      <section class="card" aria-label="場代立替・割り勘方法" data-fee-settings-card>
        <div class="card-header">
          <h2 class="card-title">場代立替・割り勘方法</h2>
          <strong class="num tone-${totalFeeAmount.displayTone('unsigned')}" data-settlement-total-fee>場代総額: ${this.escapeHtml(totalFeeAmount.format({ withUnit: true }))}</strong>
        </div>
        ${negativeTotalFeeWarningHtml}
        <div>${feePaidRowsHtml}</div>
        ${feeSplitControlHtml}
        ${manualFeeSectionHtml}
      </section>

      ${finalSettlementCardHtml}

      <section class="card" aria-label="メンバー別集計内訳" data-member-breakdown-card>
        <h2 class="card-title">メンバー別集計内訳</h2>
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col" class="sticky-col">プレイヤー</th>
                <th scope="col">参加半荘</th>
                <th scope="col">平均着順</th>
                <th scope="col">合計pt</th>
                <th scope="col">合計P</th>
                <th scope="col">場代負担</th>
                <th scope="col">場代立替</th>
                <th scope="col">差引</th>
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
   * フリー対局表示時の対局集計画面（`00200`）HTMLを組み立てる（`RULE-FREE-005`・`RULE-00100-016`）。
   * 場代割り勘およびポイント移動リストを非表示とし、個人収支サマリー（ゲーム代合計手動上書き欄含む）と単一プライマリボタン `集計テキストをコピー` を表示する。
   * @param {import('../domain/FreeSession.js').FreeSession} freeSession 表示中のフリー対局セッション
   * @returns {string} フリー対局集計HTML
   */
  renderFreeSettlementScreen(freeSession) {
    if (!freeSession) {
      return `
        <section class="empty-state">
          <h2 class="card-title">集計対象の対局が選択されていません</h2>
          <p>対局一覧から対象の対局を選択してください。</p>
          <button type="button" class="btn" data-action="switch-screen" data-screen="00500">← 対局一覧へ戻る</button>
        </section>
      `;
    }

    const settlement = freeSession.settle();
    const rankCounts = settlement.rankCounts();
    const rankBreakdownHtml = [...settlement.gameFormat().ranksIterable()]
      .map((rank) => {
        const tone = rankCounts.displayToneOf(rank, 'unsigned');
        return `<span class="num" data-free-rank-count="${rank}"><span class="muted">${rank}着</span> <strong class="tone-${tone}">${this.escapeHtml(rankCounts.formatOf(rank, { withUnit: true }))}</strong></span>`;
      })
      .join('');

    const manualVal = freeSession.manualTotalFee() !== null ? String(freeSession.manualTotalFee()) : '';
    const autoBreakdownText = `ゲーム代 ${freeSession.gameFee().toLocaleString('en-US')}P × ${settlement.gameCount()}戦 + トップ賞 ${freeSession.topPrizeFee().toLocaleString('en-US')}P × ${rankCounts.first()}回`;
    const appliedFeeNote = settlement.isManualTotalFeeApplied() ? '（手動上書き適用中）' : '（自動計算）';

    return `
      ${this.renderFreeSessionInfoBarHtml(freeSession)}
      ${this.renderCloudFreeSessionStatusBarHtml(freeSession)}
      <section class="card" aria-label="個人収支サマリー" data-free-settlement-card>
        <div class="card-header">
          <h2 class="card-title">個人収支サマリー</h2>
          <button type="button" class="btn btn-primary" data-action="copy-free-settlement-text">集計テキストをコピー</button>
        </div>
        <div class="free-settlement-net-row">
          <span class="free-settlement-net-label">純収支</span>
          <strong class="free-settlement-net-value num tone-${settlement.netBalance().displayTone('signed')}" data-free-net-balance>${this.escapeHtml(settlement.netBalance().format({ signed: true, withUnit: true }))}</strong>
        </div>
        <div class="free-settlement-list">
          <div class="free-settlement-row">
            <span class="free-settlement-label">半荘数</span>
            <span class="free-settlement-value num tone-${settlement.gameCount() > 0 ? 'positive' : 'zero'}" data-free-game-count>${settlement.gameCount()}戦</span>
          </div>
          <div class="free-settlement-row">
            <span class="free-settlement-label">平均着順</span>
            <span class="free-settlement-value num tone-${settlement.averageRankTone('unsigned')}" data-free-avg-rank>${this.escapeHtml(settlement.averageRankText())}</span>
          </div>
          <div class="free-settlement-row">
            <span class="free-settlement-label">着順内訳</span>
            <span class="free-settlement-value free-settlement-rank-list" data-free-rank-breakdown>${rankBreakdownHtml}</span>
          </div>
          <div class="free-settlement-row">
            <span class="free-settlement-label">合計pt</span>
            <span class="free-settlement-value num tone-${settlement.totalPoints().displayTone('signed')}" data-free-total-points>${this.escapeHtml(`${settlement.totalPoints().format({ signed: true })}pt`)}</span>
          </div>
          <div class="free-settlement-row">
            <span class="free-settlement-label">スコア換算分</span>
            <span class="free-settlement-value num tone-${settlement.scoreAmount().displayTone('signed')}" data-free-score-amount>${this.escapeHtml(settlement.scoreAmount().format({ signed: true, withUnit: true }))}</span>
          </div>
          <div class="free-settlement-row">
            <span class="free-settlement-label">チップ枚数</span>
            <span class="free-settlement-value num tone-${settlement.chipDeltaTone('signed')}" data-free-chip-delta>${this.escapeHtml(settlement.formatChipDelta({ withUnit: true }))}</span>
          </div>
          <div class="free-settlement-row">
            <span class="free-settlement-label">チップ換算分</span>
            <span class="free-settlement-value num tone-${settlement.chipAmount().displayTone('signed')}" data-free-chip-amount>${this.escapeHtml(settlement.chipAmount().format({ signed: true, withUnit: true }))}</span>
          </div>
          <div class="free-settlement-row">
            <span class="free-settlement-label">自動計算ゲーム代合計</span>
            <div class="free-settlement-value">
              <div class="num tone-${settlement.autoTotalFee().isPositive() ? 'positive' : 'zero'}" data-free-auto-fee>${this.escapeHtml(settlement.autoTotalFee().format({ signed: false, withUnit: true }))}</div>
              <div class="free-settlement-sub muted num" data-free-auto-fee-breakdown>${this.escapeHtml(autoBreakdownText)}</div>
            </div>
          </div>
          <div class="free-manual-fee-block">
            <div class="free-manual-fee-row">
              <label class="free-settlement-label" for="free-manual-total-fee-input">ゲーム代合計（手動上書き）</label>
              <input
                id="free-manual-total-fee-input"
                type="text"
                inputmode="numeric"
                data-numeric-mode="unsigned-int"
                data-action="change-free-manual-total-fee"
                class="money-input free-manual-fee-input num"
                placeholder="${this.escapeHtml(settlement.autoTotalFee().format({ withUnit: true }))}"
                value="${this.escapeHtml(manualVal)}"
              />
            </div>
          </div>
          <div class="free-settlement-row">
            <span class="free-settlement-label">適用ゲーム代合計</span>
            <span class="free-settlement-value num tone-${settlement.appliedTotalFeeTone('unsigned')}" data-free-applied-fee>${this.escapeHtml(settlement.appliedTotalFee().format({ signed: false, withUnit: true }))} <span class="muted">${appliedFeeNote}</span></span>
          </div>
        </div>
      </section>
    `;
  }

  /**
   * 指定プレイヤー ID がログイン中本人の自己所有かつ未引き継ぎゲストであるかを判定する（`RULE-00400-001`）。
   * 本人・フレンド・引き継ぎ済み旧ゲスト・他者所有ゲスト・非フレンド利用者・退会済みはすべて `false` を返す。
   * @param {string} playerId 判定対象のローカルプレイヤー ID
   * @returns {boolean} 編集・削除可能な自己所有未引き継ぎゲストであれば `true`
   */
  isEditableCloudGuest(playerId) {
    if (typeof playerId !== 'string' || playerId.trim().length === 0) {
      return false;
    }
    const targetId = playerId.trim();
    const currentUserId = this.#cloudClient.currentUser()?.userId ?? null;
    if (currentUserId !== null && targetId === currentUserId) {
      return false;
    }
    const guestMeta = this.#cloudClient.guestMeta(targetId);
    return (
      guestMeta !== null &&
      (guestMeta.linkedUserId === null || guestMeta.linkedUserId === undefined)
    );
  }

  /**
   * ログイン時（`isCloudSyncActive()`）のプレイヤー台帳行を権限区分（本人・フレンド・自己所有未引き継ぎゲスト・その他共有参加者・退会済み）へ分類し、
   * 3種類の種別バッジ（`自分`・`フレンド`・`ゲスト`）を割り当てる（`RULE-00400-001`）。
   * @param {string} playerId ローカルプレイヤー ID
   * @returns {{
   *   kind: 'self'|'friend'|'guest'|'sharedMember'|'withdrawn',
   *   badgeLabel: string,
   *   friend?: object,
   *   accountDisplayName?: string,
   *   aliasName?: string|null,
   *   guestMeta?: object
   * }} プレイヤー分類情報
   */
  classifyLedgerPlayer(playerId) {
    const currentUser = this.#cloudClient.currentUser();
    if (currentUser && playerId === currentUser.userId) {
      return { kind: 'self', badgeLabel: '自分' };
    }
    const acceptedFriend =
      this.#cloudClient
        .friends()
        .find(
          (f) =>
            f.friendStatus === 'ACCEPTED' &&
            f.counterpartUser &&
            f.counterpartUser.userId === playerId
        ) ?? null;
    if (acceptedFriend !== null) {
      const aliasName =
        typeof acceptedFriend.counterpartAliasName === 'string' &&
        acceptedFriend.counterpartAliasName.trim().length > 0
          ? acceptedFriend.counterpartAliasName.trim()
          : null;
      return {
        kind: 'friend',
        badgeLabel: 'フレンド',
        friend: acceptedFriend,
        accountDisplayName: acceptedFriend.counterpartUser.displayName,
        aliasName,
      };
    }
    const guestMeta = this.#cloudClient.guestMeta(playerId);
    if (
      guestMeta !== null &&
      (guestMeta.linkedUserId === null || guestMeta.linkedUserId === undefined)
    ) {
      return { kind: 'guest', badgeLabel: 'ゲスト', guestMeta };
    }
    if (
      playerId.startsWith('withdrawn_') ||
      this.#cloudClient
        .sessionsMeta()
        .some((sm) =>
          sm.participants.some(
            (part) => part.localPlayerId === playerId && part.participantType === 'WITHDRAWN'
          )
        )
    ) {
      return { kind: 'withdrawn', badgeLabel: 'ゲスト' };
    }
    return { kind: 'sharedMember', badgeLabel: 'ゲスト' };
  }

  /**
   * クラウド側の最新アカウント・フレンド・ゲスト・対局メタデータからローカル `JanboStore` のプレイヤー台帳および `selfPlayerId` を即時再整合する（`RULE-00400-001`・`RULE-CLD-005`）。
   * 本人最優先・成立済フレンド（`counterpartAliasName ?? counterpartUser.displayName`）・自己所有未引き継ぎゲスト・対局参照中メンバーの順で一意サフィックス付き並存を保証し、
   * 対局未参照のフレンド解除・ブロック対象や引き継ぎ済み旧ゲストを除去する。
   * @param {{ accountNameOverrides?: Map<string, string>|null }} [options] 解除直後の相手アカウント名フォールバック指定
   */
  syncLocalPlayersWithCloudState(options = {}) {
    if (!this.isCloudSyncActive()) {
      return;
    }
    const currentUser = this.#cloudClient.currentUser();
    if (!currentUser || typeof currentUser.userId !== 'string' || currentUser.userId.trim().length === 0) {
      throw new Error('ログイン中のアカウント情報が取得できません。');
    }

    const currentData = JSON.parse(this.#store.exportJson());
    const referencedIds = new Set();
    for (const part of currentData.sessionParticipants ?? []) {
      referencedIds.add(part.playerId);
    }
    for (const entry of currentData.halfGameEntries ?? []) {
      referencedIds.add(entry.playerId);
      if (entry.bustedBy) {
        referencedIds.add(entry.bustedBy);
      }
    }
    for (const tr of currentData.settledTransfers ?? []) {
      referencedIds.add(tr.fromPlayerId);
      referencedIds.add(tr.toPlayerId);
    }

    const accountNameOverrides =
      options.accountNameOverrides instanceof Map ? options.accountNameOverrides : new Map();
    const nonAcceptedCounterpartNameById = new Map();
    for (const f of this.#cloudClient.friends()) {
      if (
        f.counterpartUser &&
        typeof f.counterpartUser.userId === 'string' &&
        typeof f.counterpartUser.displayName === 'string' &&
        f.counterpartUser.displayName.trim().length > 0
      ) {
        nonAcceptedCounterpartNameById.set(
          f.counterpartUser.userId,
          f.counterpartUser.displayName.trim()
        );
      }
    }
    const sessionParticipantNameById = new Map();
    for (const sm of this.#cloudClient.sessionsMeta()) {
      for (const part of sm.participants ?? []) {
        if (
          typeof part.localPlayerId === 'string' &&
          part.localPlayerId.length > 0 &&
          typeof part.displayName === 'string' &&
          part.displayName.trim().length > 0
        ) {
          sessionParticipantNameById.set(part.localPlayerId, part.displayName.trim());
        }
      }
    }

    /** @type {Map<string, { id: string, name: string }>} */
    const playerById = new Map();
    /** @type {Set<string>} */
    const usedNames = new Set();

    const allocateUniqueName = (rawName) => {
      if (typeof rawName !== 'string' || rawName.trim().length === 0) {
        throw new Error(`プレイヤー表示名が未設定または不正である: ${String(rawName)}`);
      }
      const base = rawName.trim().slice(0, 16);
      if (!usedNames.has(base)) {
        usedNames.add(base);
        return base;
      }
      let suffixNum = 2;
      while (suffixNum < 1000) {
        const suffix = `(${suffixNum})`;
        const candidate = `${base.slice(0, 16 - suffix.length)}${suffix}`;
        if (!usedNames.has(candidate)) {
          usedNames.add(candidate);
          return candidate;
        }
        suffixNum += 1;
      }
      throw new Error(`プレイヤー名の一意割り当てに失敗した: ${base}`);
    };

    // ① 本人を最優先で登録し selfPlayerId を固定
    playerById.set(currentUser.userId, {
      id: currentUser.userId,
      name: allocateUniqueName(currentUser.displayName),
    });

    // ② 成立済フレンドを counterpartAliasName ?? counterpartUser.displayName で登録
    for (const friend of this.#cloudClient.friends()) {
      if (friend.friendStatus !== 'ACCEPTED') continue;
      const cp = friend.counterpartUser;
      if (!cp || typeof cp.userId !== 'string' || cp.userId.trim().length === 0) {
        throw new Error('成立済フレンドの counterpartUser.userId が欠落または不正である');
      }
      if (!playerById.has(cp.userId)) {
        const preferredName =
          friend.counterpartAliasName !== null && friend.counterpartAliasName !== undefined
            ? friend.counterpartAliasName
            : cp.displayName;
        playerById.set(cp.userId, {
          id: cp.userId,
          name: allocateUniqueName(preferredName),
        });
      }
    }

    // ③ 自己所有の未引き継ぎゲストを登録（linkedUserId !== null は除外）
    for (const guest of this.#cloudClient.guestsMeta()) {
      if (guest.linkedUserId !== null && guest.linkedUserId !== undefined) continue;
      if (!playerById.has(guest.guestPlayerId)) {
        playerById.set(guest.guestPlayerId, {
          id: guest.guestPlayerId,
          name: allocateUniqueName(guest.playerName),
        });
      }
    }

    // ④ 対局から参照中の既存プレイヤー（非フレンド利用者・他者ゲスト・退会済み・解除/ブロック済みの過去同卓者）を維持
    for (const p of currentData.players ?? []) {
      if (playerById.has(p.id)) continue;
      if (!referencedIds.has(p.id)) continue;
      const preferredName =
        accountNameOverrides.get(p.id) ??
        nonAcceptedCounterpartNameById.get(p.id) ??
        sessionParticipantNameById.get(p.id) ??
        p.name;
      playerById.set(p.id, {
        id: p.id,
        name: allocateUniqueName(preferredName),
      });
    }

    // ⑤ 万一 referencedIds に残る未登録 ID があればセッションメタデータから補完（不正参照防止）
    for (const refId of referencedIds) {
      if (playerById.has(refId)) continue;
      const refName =
        accountNameOverrides.get(refId) ??
        nonAcceptedCounterpartNameById.get(refId) ??
        sessionParticipantNameById.get(refId);
      playerById.set(refId, {
        id: refId,
        name: allocateUniqueName(refName),
      });
    }

    currentData.selfPlayerId = currentUser.userId;
    currentData.players = [...playerById.values()];
    this.#store.importJson(JSON.stringify(currentData), { confirmed: true });

    this.#statsFilter.participantIds = this.#statsFilter.participantIds.filter((pid) =>
      this.#store.players().has(pid)
    );
    if (this.#careerPlayerId !== null && !this.#store.players().has(this.#careerPlayerId)) {
      this.#careerPlayerId = null;
      this.resetCareerTrendSelection();
    }
  }

  /**
   * 設定・台帳管理画面（`00400`）のプレイヤー台帳一覧HTMLを現在の検索語と表示上限で絞り込んで生成する。
   * 1人1行のフラット構成とし、初期上限20件を超過する分は `さらに表示` ボタンで20件ずつ追加表示する。
   * 未ログイン時は `自分`・`編集` の2ボタン構成を維持し、ログイン時（`isCloudSyncActive()`）は `自分` 切替ボタンを非表示にして
   * 3種類の種別バッジ（`自分`・`フレンド`・`ゲスト`）を表示し、本人行はバッジと表示名のみ・フレンド行は詳細モーダル起動ボタン・自己所有未引き継ぎゲスト行は `編集` ボタンを表示する（`RULE-00400-001`）。
   * @returns {string} プレイヤー台帳一覧HTML
   */
  renderLedgerPlayerItems() {
    const trimmedQuery = this.#playerLedgerQuery.trim();
    const filteredPlayers = this.#store.players().filterByName(this.#playerLedgerQuery);
    if (filteredPlayers.count() === 0) {
      const emptyMessage =
        trimmedQuery.length === 0
          ? 'プレイヤーが登録されていません。'
          : `「${this.escapeHtml(trimmedQuery)}」に一致するプレイヤーがいません。`;
      return `
        <div class="empty-state">
          <p>${emptyMessage}</p>
        </div>
      `;
    }
    const visiblePlayers = filteredPlayers.takeFirst(this.#playerLedgerLimit);
    const remainingCount = Math.max(0, filteredPlayers.count() - visiblePlayers.count());
    const isCloudActive = this.isCloudSyncActive();
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const rowsHtml = [...visiblePlayers]
      .map((player) => {
        if (!isCloudActive) {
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
                <button type="button" class="btn flat-row-btn" data-action="open-edit-player" data-player-id="${this.escapeHtml(player.id())}">編集</button>
              </div>
            </div>
          `;
        }

        const classified = this.classifyLedgerPlayer(player.id());
        const badgeHtml = `<span class="ledger-player-badge ledger-player-badge-${classified.kind}" data-ledger-player-badge="${classified.kind}">${this.escapeHtml(classified.badgeLabel)}</span>`;
        const subnameHtml =
          classified.kind === 'friend' && classified.aliasName !== null
            ? `<span class="muted ellipsis-text ledger-player-subname" data-friend-account-name title="アカウント名: ${this.escapeHtml(classified.accountDisplayName)}">アカウント名: ${this.escapeHtml(classified.accountDisplayName)}</span>`
            : '';

        if (classified.kind === 'friend') {
          return `
            <button
              type="button"
              class="flat-row ledger-friend-row-btn"
              data-action="open-friend-detail-modal"
              data-user-id="${this.escapeHtml(player.id())}"
              data-ledger-player-row="${this.escapeHtml(player.id())}"
              data-ledger-player-kind="friend"
              aria-label="${this.escapeHtml(player.name())}のフレンド詳細を開く"
              ${busyAttr}
            >
              ${badgeHtml}
              <span class="ledger-player-main">
                <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(player.name())}">${this.escapeHtml(player.name())}</span>
                ${subnameHtml}
              </span>
              <span class="ledger-row-chevron muted" aria-hidden="true">›</span>
            </button>
          `;
        }

        const actionsHtml =
          classified.kind === 'guest'
            ? `<div class="flat-row-actions"><button type="button" class="btn flat-row-btn" data-action="open-edit-player" data-player-id="${this.escapeHtml(player.id())}" ${busyAttr}>編集</button></div>`
            : '';

        return `
          <div class="flat-row" data-ledger-player-row="${this.escapeHtml(player.id())}" data-ledger-player-kind="${classified.kind}">
            ${badgeHtml}
            <div class="ledger-player-main">
              <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(player.name())}">${this.escapeHtml(player.name())}</span>
              ${subnameHtml}
            </div>
            ${actionsHtml}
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
   * 設定・台帳管理画面（`00400`）のHTMLを選択中タブ（`players`・`rules`・`data`・`account`）に応じて組み立てる。
   * 第1階層共通1行ヘッダー直下へ4タブ（`プレイヤー`・`計算ルール`・`データ・案内`・`アカウント`）を配置し、選択中タブに対応するセクションのみを描画する。未定義タブ区分を検知した場合は補完せず例外を送出して停止する。
   * @returns {string} 画面 `00400` HTML
   */
  renderLedgerScreen() {
    const ledgerTabs = [
      { id: 'players', label: 'プレイヤー' },
      { id: 'rules', label: '計算ルール' },
      { id: 'data', label: 'データ・案内' },
      { id: 'account', label: 'アカウント' },
    ];
    const subtabsHtml = `
      <div class="nav-tabs nav-tabs-4 ledger-subtabs" role="tablist" aria-label="設定カテゴリ">
        ${ledgerTabs
          .map(
            (tab) =>
              `<button type="button" role="tab" id="ledger-tab-${tab.id}" aria-controls="ledger-panel-${tab.id}" class="tab-btn" data-action="switch-ledger-tab" data-ledger-tab="${tab.id}" aria-selected="${this.#activeLedgerTab === tab.id ? 'true' : 'false'}">${tab.label}</button>`
          )
          .join('')}
      </div>
    `;

    if (this.#activeLedgerTab === 'players') {
      return `
        ${subtabsHtml}
        <div role="tabpanel" id="ledger-panel-players" aria-labelledby="ledger-tab-players" data-ledger-panel="players">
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
        </div>
      `;
    }

    if (this.#activeLedgerTab === 'rules') {
      const isFreeTab = this.#activeRuleFormat === 'FREE';
      const activeFormat = isFreeTab ? null : GameFormat.of(this.#activeRuleFormat);
      const formatSwitchHtml = `
        <div class="rule-format-switch rule-format-switch-3" role="group" aria-label="計算ルールの対局形式切替" data-ledger-rule-format-switch>
          ${[...GameFormat]
            .map((fmt) => {
              const code = fmt.code();
              const isSelected = activeFormat !== null && activeFormat.equals(fmt);
              return `<button type="button" class="btn rule-format-btn" data-action="switch-ledger-rule-format" data-game-format="${code}" aria-pressed="${isSelected ? 'true' : 'false'}">${this.escapeHtml(fmt.ruleTabLabel())}</button>`;
            })
            .join('')}
          <button type="button" class="btn rule-format-btn" data-action="switch-ledger-rule-format" data-game-format="FREE" aria-pressed="${isFreeTab ? 'true' : 'false'}">フリー用</button>
        </div>
      `;
      const rulesHtml = isFreeTab
        ? [...this.#store.freeRules()]
            .map((r) => {
              return `
                <div class="flat-row" data-ledger-rule-row="${this.escapeHtml(r.id())}" data-ledger-free-rule-row="${this.escapeHtml(r.id())}" data-rule-game-format="FREE" data-free-table-size="${r.tablePlayerCount()}">
                  <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(r.name())}">${this.escapeHtml(r.name())}</span>
                  <div class="flat-row-actions">
                    <button type="button" class="btn flat-row-btn" data-action="open-edit-free-rule" data-free-rule-id="${this.escapeHtml(r.id())}">編集</button>
                    <button type="button" class="btn flat-row-btn" data-action="open-duplicate-free-rule" data-free-rule-id="${this.escapeHtml(r.id())}">複製</button>
                  </div>
                </div>
              `;
            })
            .join('')
        : [...this.#store.rules().filterByFormat(activeFormat)]
            .map((r) => {
              return `
                <div class="flat-row" data-ledger-rule-row="${this.escapeHtml(r.id())}" data-rule-game-format="${this.escapeHtml(r.gameFormatCode())}">
                  <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(r.name())}">${this.escapeHtml(r.name())}</span>
                  <div class="flat-row-actions">
                    <button type="button" class="btn flat-row-btn" data-action="open-edit-rule" data-rule-id="${this.escapeHtml(r.id())}">編集</button>
                    <button type="button" class="btn flat-row-btn" data-action="open-duplicate-rule" data-rule-id="${this.escapeHtml(r.id())}">複製</button>
                  </div>
                </div>
              `;
            })
            .join('');

      return `
        ${subtabsHtml}
        <div role="tabpanel" id="ledger-panel-rules" aria-labelledby="ledger-tab-rules" data-ledger-panel="rules">
          <section class="card">
            ${formatSwitchHtml}
            <div class="card-header">
              <h2 class="card-title">計算ルール台帳</h2>
              <button type="button" class="btn" data-action="open-new-rule">カスタムルール作成</button>
            </div>
            <div class="flat-list">${rulesHtml}</div>
          </section>
        </div>
      `;
    }

    if (this.#activeLedgerTab === 'data') {
      return `
        ${subtabsHtml}
        <div role="tabpanel" id="ledger-panel-data" aria-labelledby="ledger-tab-data" data-ledger-panel="data">
          <section class="card">
            <h2 class="card-title">データ管理</h2>
            <div class="data-action-grid">
              <button type="button" class="btn" data-action="export-json" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>バックアップ出力</button>
              <label class="btn" for="ledger-json-import" ${this.#isSubmitting ? 'aria-disabled="true" aria-busy="true"' : ''}>データ取込</label>
              <input id="ledger-json-import" type="file" accept=".json,application/json" multiple class="sr-only" data-action="import-json-file" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''} />
            </div>
            <div class="data-danger-row">
              <button type="button" class="btn btn-danger" data-action="open-confirm-init" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>全データ初期化</button>
            </div>
          </section>

          <section class="card" data-privacy-support-section>
            <div class="card-header">
              <h2 class="card-title">プライバシーポリシー・サポート</h2>
              <button type="button" class="btn" data-action="open-privacy-support">案内を表示</button>
            </div>
          </section>
        </div>
      `;
    }

    if (this.#activeLedgerTab === 'account') {
      return `
        ${subtabsHtml}
        ${this.renderAccountTabPanel()}
      `;
    }

    throw new Error(`未定義の設定タブである: ${String(this.#activeLedgerTab)}`);
  }

  /**
   * 設定・台帳管理画面（`00400`）の `アカウント` タブ HTML を組み立てる。
   * `file:` 環境ではオフライン専用案内のみを表示し、未ログイン時はメール OTP（および利用可能環境のみ Sign in with Apple）によるログイン導線、ログイン時はフレンドコード・表示名更新・連携認証手段（明示的追加連携）・ログアウト・アカウント削除導線を描画する。
   * @returns {string} `アカウント` タブパネル HTML
   */
  renderAccountTabPanel() {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const canUseAppleAuth = this.#cloudClient.hasAppleAuthProvider();

    if (this.#cloudClient.isFileProtocol()) {
      return `
        <div role="tabpanel" id="ledger-panel-account" aria-labelledby="ledger-tab-account" data-ledger-panel="account" class="account-section-stack">
          <section class="card" data-account-file-offline>
            <h2 class="card-title">アカウント</h2>
            <div class="banner banner-warning" role="status">
              <span>file: 環境（単一HTML直接実行）はオフライン専用モードのため、アカウント認証・クラウド同期は利用できません。単一端末での記録・集計機能はそのまま利用できます。</span>
            </div>
          </section>
        </div>
      `;
    }

    if (!this.#cloudClient.isAuthenticated()) {
      const hasLoginChallenge = this.#accountOtpLoginState.challengeId !== null;
      const otpSendBtnClass = hasLoginChallenge ? 'btn' : 'btn btn-primary';
      const verifyFormHtml = hasLoginChallenge
        ? `
          <form data-form="account-otp-verify" class="form-grid account-otp-verify-form">
            <div class="banner banner-success" role="status" data-account-otp-sent>
              <span>${this.escapeHtml(this.#accountOtpLoginState.email)} 宛てに6桁の認証コードを送信しました（有効期限10分）。</span>
            </div>
            <div class="field">
              <label for="account-otp-code" class="field-label">6桁の認証コード</label>
              <input
                id="account-otp-code"
                name="code"
                type="text"
                inputmode="numeric"
                maxlength="6"
                autocomplete="one-time-code"
                placeholder="000000"
                required
              />
            </div>
            <div class="account-action-row">
              <button type="submit" class="btn btn-primary" ${busyAttr}>ログイン</button>
              <button type="button" class="btn" data-action="cancel-account-otp-login" ${busyAttr}>やり直す</button>
            </div>
          </form>
        `
        : '';

      const appleLoginCardHtml = canUseAppleAuth
        ? `
          <section class="card" data-account-apple-card>
            <h2 class="card-title">Sign in with Apple</h2>
            <div class="account-action-row">
              <button type="button" class="btn" data-action="account-apple-login" ${busyAttr}>Sign in with Apple でログイン</button>
            </div>
          </section>
        `
        : '';

      return `
        <div role="tabpanel" id="ledger-panel-account" aria-labelledby="ledger-tab-account" data-ledger-panel="account" class="account-section-stack">
          <section class="card" data-account-otp-card>
            <h2 class="card-title">メールでログイン</h2>
            <form data-form="account-otp-request" class="form-grid">
              <div class="field">
                <label for="account-otp-email" class="field-label">メールアドレス</label>
                <div class="account-inline-form">
                  <input
                    id="account-otp-email"
                    name="email"
                    type="email"
                    autocomplete="email"
                    value="${this.escapeHtml(this.#accountOtpLoginState.email)}"
                    placeholder="example@example.com"
                    required
                  />
                  <button type="submit" class="${otpSendBtnClass}" ${busyAttr}>${hasLoginChallenge ? '再送信' : '認証コードを送信'}</button>
                </div>
              </div>
            </form>
            ${verifyFormHtml}
          </section>
          ${appleLoginCardHtml}
        </div>
      `;
    }

    const account = this.#cloudClient.accountDetails();
    const user = account.user;
    const authProviders = account.authProviders;
    const displayNameValue =
      this.#accountDisplayNameDraft !== null ? this.#accountDisplayNameDraft : user.displayName;
    const hasEmailProvider = authProviders.some((p) => p.authProviderType === 'EMAIL_OTP');
    const hasAppleProvider = authProviders.some((p) => p.authProviderType === 'APPLE');
    const pendingCount = this.#cloudClient.pendingApprovalCount();

    const providerRowsHtml =
      authProviders.length > 0
        ? authProviders
            .map((provider) => {
              const label =
                provider.authProviderType === 'EMAIL_OTP'
                  ? 'メール OTP'
                  : provider.authProviderType === 'APPLE'
                    ? 'Sign in with Apple'
                    : String(provider.authProviderType);
              const detailText = provider.emailAddress ? provider.emailAddress : '連携済み';
              return `
                <div class="flat-row" data-auth-provider-row="${this.escapeHtml(provider.authProviderType)}">
                  <span class="flat-row-name ellipsis-text">${this.escapeHtml(label)}</span>
                  <span class="muted ellipsis-text account-provider-detail" title="${this.escapeHtml(detailText)}">${this.escapeHtml(detailText)}</span>
                </div>
              `;
            })
            .join('')
        : '<div class="empty-state"><p>連携済みの認証手段はありません。</p></div>';

    const hasLinkChallenge = this.#accountOtpLinkState.challengeId !== null;
    const linkEmailSectionHtml = hasEmailProvider
      ? ''
      : `
        <div class="account-link-block" data-account-link-email>
          <form data-form="account-link-otp-request" class="form-grid">
            <div class="field">
              <label for="account-link-email-input" class="field-label">メールアドレスを追加連携</label>
              <div class="account-inline-form">
                <input
                  id="account-link-email-input"
                  name="email"
                  type="email"
                  autocomplete="email"
                  value="${this.escapeHtml(this.#accountOtpLinkState.email)}"
                  placeholder="example@example.com"
                  required
                />
                <button type="submit" class="btn" ${busyAttr}>${hasLinkChallenge ? '再送信' : 'コードを送信'}</button>
              </div>
            </div>
          </form>
          ${
            hasLinkChallenge
              ? `
                <form data-form="account-link-otp-verify" class="form-grid account-otp-verify-form">
                  <div class="field">
                    <label for="account-link-otp-code" class="field-label">連携用6桁コード</label>
                    <input
                      id="account-link-otp-code"
                      name="code"
                      type="text"
                      inputmode="numeric"
                      maxlength="6"
                      autocomplete="one-time-code"
                      placeholder="000000"
                      required
                    />
                  </div>
                  <div class="account-action-row">
                    <button type="submit" class="btn" ${busyAttr}>メール連携を確定</button>
                    <button type="button" class="btn" data-action="cancel-account-otp-link" ${busyAttr}>キャンセル</button>
                  </div>
                </form>
              `
              : ''
          }
        </div>
      `;

    const linkAppleSectionHtml =
      hasAppleProvider || !canUseAppleAuth
        ? ''
        : `
        <div class="account-link-block" data-account-link-apple>
          <button type="button" class="btn" data-action="account-apple-link" ${busyAttr}>Sign in with Apple を追加連携</button>
        </div>
      `;

    const pendingNoticeHtml =
      pendingCount > 0
        ? `<div class="account-meta-row" data-account-pending-summary><span>承認待ち件数</span><span class="num"><strong>${pendingCount}件</strong></span></div>`
        : '';

    const pendingInitialSyncHtml = this.#pendingCloudInitialSync
      ? `
        <section class="card" data-account-pending-initial-sync>
          <div class="banner banner-warning" role="status">
            <span>初回クラウド同期が未完了です。既存のローカルデータは保持されています。同期方式を選択してください。</span>
          </div>
          <div class="account-action-row">
            <button type="button" class="btn" data-action="reopen-cloud-initial-sync" ${busyAttr}>同期方式を選択する</button>
          </div>
        </section>
      `
      : '';

    const friends = this.#cloudClient.friends();
    const incomingFriendRequests = friends.filter(
      (f) => f.friendStatus === 'PENDING' && f.addresseeUserId === user.userId
    );
    const outgoingFriendRequests = friends.filter(
      (f) => f.friendStatus === 'PENDING' && f.requesterUserId === user.userId
    );
    const acceptedFriends = friends.filter((f) => f.friendStatus === 'ACCEPTED');
    const blockedFriends = friends.filter(
      (f) => f.friendStatus === 'BLOCKED' && f.blockedByUserId === user.userId
    );

    let friendSearchResultHtml = '';
    if (this.#friendSearchResult !== null) {
      const sr = this.#friendSearchResult;
      const targetUser = sr.user;
      let actionHtml = '';
      if (sr.isSelf) {
        actionHtml = '<span class="muted">自分自身です</span>';
      } else if (sr.relationStatus === 'ACCEPTED') {
        actionHtml = '<span class="muted">フレンド登録済み</span>';
      } else if (sr.relationStatus === 'PENDING') {
        const isOutgoing = sr.relation && sr.relation.requesterUserId === user.userId;
        actionHtml = `<span class="muted">${isOutgoing ? '申請送信済み' : '承認待ちの申請があります'}</span>`;
      } else if (sr.relationStatus === 'BLOCKED') {
        actionHtml = '<span class="muted">ブロック中</span>';
      } else {
        actionHtml = `<button type="button" class="btn" data-action="send-friend-request" data-friend-code="${this.escapeHtml(targetUser.friendCode)}" ${busyAttr}>フレンド申請を送信</button>`;
      }
      friendSearchResultHtml = `
        <div class="account-search-result" data-friend-search-result>
          <div class="flat-row">
            <div class="account-item-info">
              <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(targetUser.displayName)}">${this.escapeHtml(targetUser.displayName)}</span>
              <span class="muted num account-sub-code">${this.escapeHtml(targetUser.friendCode)}</span>
            </div>
            <div class="flat-row-actions">
              ${actionHtml}
              <button type="button" class="btn" data-action="clear-friend-search" ${busyAttr}>クリア</button>
            </div>
          </div>
        </div>
      `;
    }

    const incomingFriendRowsHtml =
      incomingFriendRequests.length > 0
        ? `
          <div class="account-subsection" data-friend-incoming-list>
            <h3 class="section-subtitle">承認待ちのフレンド申請（<span class="num">${incomingFriendRequests.length}</span>件）</h3>
            <div class="flat-list">
              ${incomingFriendRequests
                .map((f) => {
                  const cp = f.counterpartUser;
                  return `
                    <div class="flat-row account-social-row" data-friend-incoming-row="${this.escapeHtml(f.requesterUserId)}">
                      <div class="account-item-info">
                        <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(cp.displayName)}">${this.escapeHtml(cp.displayName)}</span>
                        <span class="muted num account-sub-code">${this.escapeHtml(cp.friendCode)}</span>
                      </div>
                      <div class="flat-row-actions">
                        <button type="button" class="btn" data-action="approve-friend-request" data-requester-id="${this.escapeHtml(f.requesterUserId)}" data-lock-version="${f.lockVersion}" ${busyAttr}>承認</button>
                        <button type="button" class="btn" data-action="reject-friend-request" data-requester-id="${this.escapeHtml(f.requesterUserId)}" data-lock-version="${f.lockVersion}" ${busyAttr}>拒否</button>
                        <button type="button" class="btn btn-danger" data-action="block-friend-user" data-user-id="${this.escapeHtml(f.requesterUserId)}" data-display-name="${this.escapeHtml(cp.displayName)}" data-lock-version="${f.lockVersion}" ${busyAttr}>ブロック</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

    const outgoingFriendRowsHtml =
      outgoingFriendRequests.length > 0
        ? `
          <div class="account-subsection" data-friend-outgoing-list>
            <h3 class="section-subtitle">送信中のフレンド申請（<span class="num">${outgoingFriendRequests.length}</span>件）</h3>
            <div class="flat-list">
              ${outgoingFriendRequests
                .map((f) => {
                  const cp = f.counterpartUser;
                  return `
                    <div class="flat-row account-social-row" data-friend-outgoing-row="${this.escapeHtml(f.addresseeUserId)}">
                      <div class="account-item-info">
                        <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(cp.displayName)}">${this.escapeHtml(cp.displayName)}</span>
                        <span class="muted num account-sub-code">${this.escapeHtml(cp.friendCode)}</span>
                      </div>
                      <div class="flat-row-actions">
                        <button type="button" class="btn" data-action="cancel-friend-request" data-user-id="${this.escapeHtml(f.addresseeUserId)}" data-lock-version="${f.lockVersion}" ${busyAttr}>申請取消</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

    const blockedFriendRowsHtml =
      blockedFriends.length > 0
        ? `
          <div class="account-subsection" data-friend-blocked-list>
            <h3 class="section-subtitle">ブロック中（<span class="num">${blockedFriends.length}</span>人）</h3>
            <div class="flat-list">
              ${blockedFriends
                .map((f) => {
                  const cp = f.counterpartUser;
                  return `
                    <div class="flat-row account-social-row" data-friend-blocked-row="${this.escapeHtml(cp.userId)}">
                      <div class="account-item-info">
                        <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(cp.displayName)}">${this.escapeHtml(cp.displayName)}</span>
                        <span class="muted num account-sub-code">${this.escapeHtml(cp.friendCode)}</span>
                      </div>
                      <div class="flat-row-actions">
                        <button type="button" class="btn" data-action="unblock-friend-user" data-user-id="${this.escapeHtml(cp.userId)}" data-lock-version="${f.lockVersion}" ${busyAttr}>ブロック解除</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

    const guestClaims = this.#cloudClient.guestClaims();
    const incomingClaims = guestClaims.filter(
      (c) => c.claimStatus === 'PENDING' && c.targetUserId === user.userId
    );
    const outgoingClaims = guestClaims.filter(
      (c) => c.claimStatus === 'PENDING' && c.ownerUserId === user.userId
    );
    const unclaimedGuests = this.#cloudClient
      .guestsMeta()
      .filter((g) => g.linkedUserId === null);

    let guestClaimConflictHtml = '';
    if (this.#guestClaimConflictState !== null) {
      const cf = this.#guestClaimConflictState;
      const itemsHtml = cf.conflictSessions
        .map(
          (s) =>
            `<li data-conflict-session-id="${this.escapeHtml(s.gameSessionId)}"><span class="num">${this.escapeHtml(s.gameDate)}</span>（ID: <span class="num">${this.escapeHtml(s.gameSessionId)}</span> / ゲスト枠 #<span class="num">${this.escapeHtml(s.guestSlotNo)}</span>・既存参加枠 #<span class="num">${this.escapeHtml(s.existingUserSlotNo)}</span>）</li>`
        )
        .join('');
      guestClaimConflictHtml = `
        <div class="banner banner-error account-conflict-box" role="alert" data-guest-claim-conflict-box>
          <div class="account-conflict-body">
            <strong>重複参加のため一括引き継ぎを停止しました</strong>
            <p>${this.escapeHtml(cf.message)}</p>
            <ul class="account-conflict-session-list">${itemsHtml}</ul>
          </div>
          <button type="button" class="btn" data-action="dismiss-guest-claim-conflict">閉じる</button>
        </div>
      `;
    }

    const incomingClaimsHtml =
      incomingClaims.length > 0
        ? `
          <div class="account-subsection" data-guest-claim-incoming-list>
            <h3 class="section-subtitle">承認待ちの引き継ぎ申請（<span class="num">${incomingClaims.length}</span>件）</h3>
            <div class="flat-list">
              ${incomingClaims
                .map(
                  (c) => `
                    <div class="flat-row account-social-row" data-guest-claim-incoming-row="${this.escapeHtml(c.claimRequestId)}">
                      <div class="account-item-info">
                        <span class="flat-row-name ellipsis-text" title="${this.escapeHtml(c.ownerDisplayName)} のゲスト「${this.escapeHtml(c.guestPlayerName)}」">${this.escapeHtml(c.ownerDisplayName)} のゲスト「${this.escapeHtml(c.guestPlayerName)}」</span>
                      </div>
                      <div class="flat-row-actions">
                        <button type="button" class="btn" data-action="approve-guest-claim" data-claim-id="${this.escapeHtml(c.claimRequestId)}" data-lock-version="${c.lockVersion}" ${busyAttr}>承認</button>
                        <button type="button" class="btn" data-action="reject-guest-claim" data-claim-id="${this.escapeHtml(c.claimRequestId)}" data-lock-version="${c.lockVersion}" ${busyAttr}>拒否</button>
                      </div>
                    </div>
                  `
                )
                .join('')}
            </div>
          </div>
        `
        : '';

    const outgoingClaimsHtml =
      outgoingClaims.length > 0
        ? `
          <div class="account-subsection" data-guest-claim-outgoing-list>
            <h3 class="section-subtitle">送信中の引き継ぎ申請（<span class="num">${outgoingClaims.length}</span>件）</h3>
            <div class="flat-list">
              ${outgoingClaims
                .map(
                  (c) => `
                    <div class="flat-row account-social-row" data-guest-claim-outgoing-row="${this.escapeHtml(c.claimRequestId)}">
                      <div class="account-item-info">
                        <span class="flat-row-name ellipsis-text" title="「${this.escapeHtml(c.guestPlayerName)}」→ ${this.escapeHtml(c.targetDisplayName)}">「${this.escapeHtml(c.guestPlayerName)}」→ ${this.escapeHtml(c.targetDisplayName)}</span>
                      </div>
                      <div class="flat-row-actions">
                        <button type="button" class="btn" data-action="cancel-guest-claim" data-claim-id="${this.escapeHtml(c.claimRequestId)}" data-lock-version="${c.lockVersion}" ${busyAttr}>申請取消</button>
                      </div>
                    </div>
                  `
                )
                .join('')}
            </div>
          </div>
        `
        : '';

    const canCreateGuestClaim = unclaimedGuests.length > 0 && acceptedFriends.length > 0;
    const createGuestClaimActionHtml = canCreateGuestClaim
      ? `
        <div class="account-action-row">
          <button type="button" class="btn" data-action="open-guest-claim-modal" ${busyAttr}>過去ゲストを引き継ぐ</button>
        </div>
      `
      : '<p class="muted account-empty-note">未引き継ぎのゲストとフレンド登録済みの相手がいる場合に申請できます。</p>';

    return `
      <div role="tabpanel" id="ledger-panel-account" aria-labelledby="ledger-tab-account" data-ledger-panel="account" class="account-section-stack">
        ${pendingInitialSyncHtml}
        <section class="card" data-account-profile-card>
          <h2 class="card-title">アカウント情報</h2>
          <div class="account-meta-row">
            <span>フレンドコード</span>
            <div class="account-friend-code-group">
              <span class="friend-code-value num" data-account-friend-code>${this.escapeHtml(user.friendCode)}</span>
              <button type="button" class="btn" data-action="copy-friend-code">コピー</button>
              <button type="button" class="btn" data-action="open-friend-code-qr">QR表示</button>
            </div>
          </div>
          ${pendingNoticeHtml}
          <form data-form="account-update-display-name" class="form-grid">
            <div class="field">
              <label for="account-display-name" class="field-label">表示名</label>
              <div class="account-inline-form">
                <input
                  id="account-display-name"
                  name="displayName"
                  type="text"
                  maxlength="16"
                  value="${this.escapeHtml(displayNameValue)}"
                  required
                />
                <button type="submit" class="btn btn-primary" ${busyAttr}>保存</button>
              </div>
            </div>
          </form>
          <div class="account-action-row">
            <button type="button" class="btn" data-action="account-refresh-bootstrap" ${busyAttr}>最新情報を再取得</button>
            <button type="button" class="btn" data-action="account-logout" ${busyAttr}>ログアウト</button>
          </div>
        </section>

        <section class="card" data-account-friends-card>
          <h2 class="card-title">フレンド</h2>
          <form data-form="account-friend-search" class="form-grid">
            <div class="field">
              <label for="friend-search-code" class="field-label">フレンドコード検索</label>
              <div class="account-inline-form">
                <input
                  id="friend-search-code"
                  name="friendCode"
                  type="text"
                  maxlength="8"
                  autocomplete="off"
                  value="${this.escapeHtml(this.#friendSearchQuery)}"
                  placeholder="8文字のフレンドコード"
                  required
                />
                <button type="submit" class="btn" ${busyAttr}>検索</button>
              </div>
            </div>
          </form>
          ${friendSearchResultHtml}
          ${incomingFriendRowsHtml}
          ${outgoingFriendRowsHtml}
          ${blockedFriendRowsHtml}
        </section>

        <section class="card" data-account-guest-claims-card>
          <h2 class="card-title">過去ゲスト一括引き継ぎ</h2>
          ${guestClaimConflictHtml}
          ${incomingClaimsHtml}
          ${createGuestClaimActionHtml}
          ${outgoingClaimsHtml}
        </section>

        <section class="card" data-account-auth-providers-card>
          <h2 class="card-title">連携済みの認証手段</h2>
          <div class="flat-list">${providerRowsHtml}</div>
          ${linkEmailSectionHtml}
          ${linkAppleSectionHtml}
        </section>

        <section class="card" data-account-danger-card>
          <h2 class="card-title">アカウント削除</h2>
          <div class="account-action-row">
            <button type="button" class="btn btn-danger" data-action="open-delete-account-modal" ${busyAttr}>アカウントを削除</button>
          </div>
        </section>
      </div>
    `;
  }

  /**
   * 初回ログイン時に既存ローカルデータが存在する場合に表示する統合選択モーダル HTML を組み立てる。
   * 端末データのアップロード統合とクラウド側データのみ読み込み（上書き確認ステップ付き）の2択を提供する（`RULE-CLD-003`）。
   * @param {{ step: 'choose'|'confirmOverwrite', errorMessage?: string|null }} modal 初回統合モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderCloudInitialSyncModalContent(modal) {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-cloud-sync-modal-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';

    const localSummary = this.#cloudClient.summarizeLocalData(this.#store);
    const playerCount = localSummary.playerCount;
    const ruleCount = localSummary.ruleCount + (localSummary.freeRuleCount ?? 0);
    const sessionCount = localSummary.totalSessionCount;
    const cloudSummary = this.#pendingCloudSyncSummary;
    const cloudSessionCount = cloudSummary
      ? (cloudSummary.totalSessionCount ?? cloudSummary.sessionCount)
      : null;
    const cloudGuestCount = cloudSummary ? cloudSummary.guestCount : null;
    const cloudRuleCount = cloudSummary
      ? cloudSummary.ruleCount + (cloudSummary.freeRuleCount ?? 0)
      : null;

    const summaryHtml = `
      <div class="initial-sync-summary" data-initial-sync-summary>
        <div class="initial-sync-summary-row" data-initial-sync-local-summary>
          <span class="initial-sync-summary-label">端末内</span>
          <span class="initial-sync-summary-val num">対局 <strong>${sessionCount}</strong>件・プレイヤー ${playerCount}人・計算ルール ${ruleCount}件</span>
        </div>
        ${
          cloudSummary !== null
            ? `
              <div class="initial-sync-summary-row" data-initial-sync-cloud-summary>
                <span class="initial-sync-summary-label">クラウド</span>
                <span class="initial-sync-summary-val num">対局 <strong>${cloudSessionCount}</strong>件・ゲスト ${cloudGuestCount}人・計算ルール ${cloudRuleCount}件</span>
              </div>
            `
            : ''
        }
      </div>
    `;

    const isCloudEmptyRisk = cloudSummary !== null && cloudSessionCount === 0 && sessionCount > 0;
    const emptyCloudWarningHtml = isCloudEmptyRisk
      ? `
        <div class="banner banner-error" role="alert" data-initial-sync-cloud-empty-warning>
          <span>クラウド側の対局データは 0件 です。クラウド側のデータで上書きすると、端末内の対局 ${sessionCount}件 が消去されます。</span>
        </div>
      `
      : '';

    if (modal.step === 'confirmOverwrite') {
      return `
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">クラウドデータで上書き確認</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        ${errorHtml}
        ${summaryHtml}
        ${emptyCloudWarningHtml}
        <p class="modal-message">現在の端末内ローカルデータ（プレイヤー・計算ルール・対局記録）はクラウドへアップロードされず、クラウド側の最新データで上書きされます。よろしいですか？</p>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="cloud-initial-sync-back" ${busyAttr}>戻る</button>
          <button type="button" class="btn btn-danger" data-action="cloud-initial-download-execute" ${busyAttr}>クラウド側のデータで上書きする</button>
        </div>
      `;
    }

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">初回クラウド同期の選択</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
      </div>
      ${errorHtml}
      <p class="modal-message">端末内にローカルデータが存在します。件数を確認のうえ同期方式を選択してください。</p>
      ${summaryHtml}
      ${emptyCloudWarningHtml}
      <div class="initial-sync-actions">
        <button type="button" class="btn btn-primary" data-action="cloud-initial-upload" ${busyAttr}>現在の端末データをクラウドへアップロードして統合する</button>
        <button type="button" class="btn" data-action="cloud-initial-download-confirm" ${busyAttr}>クラウド側のデータのみ読み込む</button>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" data-action="close-modal" ${busyAttr}>閉じる</button>
      </div>
    `;
  }

  /**
   * 4段階アカウント削除確認モーダル HTML を組み立てる。
   * 削除処理4段階の影響を明示し、同意チェックボックスの選択後のみ削除実行ボタンを活性化する（`RULE-CLD-004`）。
   * @param {{ agreed: boolean, errorMessage?: string|null }} modal アカウント削除モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderDeleteAccountModalContent(modal) {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const deleteDisabledAttr = !modal.agreed || this.#isSubmitting ? 'disabled' : '';
    const deleteBusyAttr = this.#isSubmitting ? ' aria-busy="true"' : '';
    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-delete-account-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">アカウントを削除</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
      </div>
      ${errorHtml}
      <p class="modal-message">アカウントを削除すると、次の4段階の処理が実行され、元に戻すことはできません。</p>
      <ol class="account-delete-steps" data-delete-account-steps>
        <li>共有対局内の本人枠および所有未引き継ぎゲスト枠は、他参加者の過去成績整合性を維持するため参加時点の表示名のみ残し退会済み（匿名化）へ変換します。</li>
        <li>単独参加の非共有対局をすべて完全に削除します。</li>
        <li>過去ゲスト引き継ぎ申請の取消・削除を実行します。</li>
        <li>所有ゲスト台帳・計算ルール・認証情報（Sign in with Apple 連携の失効を含む）・フレンド関係・ワンタイムコードを即時削除し、アカウントを退会完了状態へ変更します。</li>
      </ol>
      <label class="checkbox-confirm-row" for="delete-account-confirm-check">
        <input
          id="delete-account-confirm-check"
          type="checkbox"
          data-action="toggle-delete-account-agree"
          ${modal.agreed ? 'checked' : ''}
          ${busyAttr}
        />
        <span>上記4段階の削除内容を確認し、アカウント削除に同意します</span>
      </label>
      <div class="modal-footer">
        <button type="button" class="btn" data-action="close-modal" ${busyAttr}>キャンセル</button>
        <button type="button" class="btn btn-danger" data-action="execute-delete-account" ${deleteDisabledAttr}${deleteBusyAttr}>アカウントを完全に削除する</button>
      </div>
    `;
  }

  /**
   * 成立済みフレンドの詳細・管理モーダル HTML を組み立てる（`RULE-00400-001`・`RULE-CLD-005`）。
   * `設定 > プレイヤー` タブのフレンド行タップから起動し、表示名・アカウント名・フレンドコード・自分専用別名の設定/解除フォーム・`フレンドを解除`・`ブロック` を1箇所へ集約する。
   * @param {{
   *   userId: string,
   *   accountDisplayName: string,
   *   friendCode: string,
   *   currentAlias: string|null,
   *   draftAlias: string,
   *   lockVersion: number,
   *   errorMessage?: string|null
   * }} modal フレンド詳細モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderFriendDetailModalContent(modal) {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const latestFriend =
      this.#cloudClient
        .friends()
        .find(
          (f) =>
            f.friendStatus === 'ACCEPTED' &&
            f.counterpartUser &&
            f.counterpartUser.userId === modal.userId
        ) ?? null;
    const accountDisplayName = latestFriend
      ? latestFriend.counterpartUser.displayName
      : modal.accountDisplayName;
    const friendCode = latestFriend
      ? latestFriend.counterpartUser.friendCode
      : modal.friendCode;
    const lockVersion = latestFriend ? latestFriend.lockVersion : modal.lockVersion;
    const currentAlias = latestFriend
      ? typeof latestFriend.counterpartAliasName === 'string' &&
        latestFriend.counterpartAliasName.trim().length > 0
        ? latestFriend.counterpartAliasName.trim()
        : null
      : modal.currentAlias;
    const effectiveDisplayName = currentAlias ?? accountDisplayName;
    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-friend-detail-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">フレンド詳細</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
      </div>
      ${errorHtml}
      <div class="friend-detail-meta" data-friend-detail-meta>
        <div class="friend-detail-meta-row">
          <span class="muted">表示名</span>
          <span class="friend-detail-meta-value ellipsis-text" data-friend-detail-display-name title="${this.escapeHtml(effectiveDisplayName)}">${this.escapeHtml(effectiveDisplayName)}</span>
        </div>
        <div class="friend-detail-meta-row">
          <span class="muted">アカウント名</span>
          <span class="friend-detail-meta-value ellipsis-text" data-friend-detail-account-name title="${this.escapeHtml(accountDisplayName)}">${this.escapeHtml(accountDisplayName)}</span>
        </div>
        <div class="friend-detail-meta-row">
          <span class="muted">フレンドコード</span>
          <span class="friend-detail-meta-value num account-sub-code" data-friend-detail-friend-code>${this.escapeHtml(friendCode)}</span>
        </div>
      </div>
      <form data-modal-form="friend-detail-alias" class="form-grid">
        <p class="muted friend-detail-note" data-friend-alias-note>自分の画面にのみ表示される別名です。相手や他メンバーには表示されません。</p>
        <div class="field">
          <label for="friend-alias-input" class="field-label">自分専用の別名</label>
          <input
            id="friend-alias-input"
            name="aliasName"
            type="text"
            maxlength="16"
            value="${this.escapeHtml(modal.draftAlias ?? '')}"
            placeholder="未設定（空欄保存で解除）"
            autocomplete="off"
            data-friend-alias-input
            ${busyAttr}
          />
        </div>
        <div class="friend-detail-alias-actions">
          <button type="submit" class="btn btn-primary" ${busyAttr}>保存</button>
          ${
            currentAlias !== null
              ? `<button type="button" class="btn" data-action="clear-friend-alias" ${busyAttr}>別名を解除</button>`
              : ''
          }
        </div>
      </form>
      <div class="friend-detail-danger-actions" data-friend-detail-actions>
        <button type="button" class="btn" data-action="friend-detail-remove" data-user-id="${this.escapeHtml(modal.userId)}" data-display-name="${this.escapeHtml(effectiveDisplayName)}" data-lock-version="${lockVersion}" ${busyAttr}>フレンドを解除</button>
        <button type="button" class="btn btn-danger" data-action="friend-detail-block" data-user-id="${this.escapeHtml(modal.userId)}" data-display-name="${this.escapeHtml(effectiveDisplayName)}" data-lock-version="${lockVersion}" ${busyAttr}>ブロック</button>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" data-action="close-modal" ${busyAttr}>閉じる</button>
      </div>
    `;
  }

  /**
   * 自分のフレンドコード QR 表示モーダル HTML を組み立てる（`RULE-CLD-005`）。
   * 外部依存ゼロの `QrCodeSvg` によりインライン SVG を描画する。
   * @param {{ friendCode: string, displayName: string }} modal フレンドコード QR モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderFriendCodeQrModalContent(modal) {
    const qrSvg = new QrCodeSvg(modal.friendCode, {
      size: 220,
      ariaLabel: `フレンドコード ${modal.friendCode} のQRコード`,
    }).toSvgString();
    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">フレンドコード QR</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
      </div>
      <div class="qr-modal-body" data-friend-code-qr-body>
        <div class="qr-code-frame">${qrSvg}</div>
        <div class="qr-code-meta">
          <div class="friend-code-value num" data-qr-friend-code>${this.escapeHtml(modal.friendCode)}</div>
          <div class="muted">${this.escapeHtml(modal.displayName)}</div>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-primary" data-action="copy-friend-code">コードをコピー</button>
        <button type="button" class="btn" data-action="close-modal">閉じる</button>
      </div>
    `;
  }

  /**
   * `409 Conflict` 競合確認モーダル HTML を組み立てる（`RULE-CLD-009`）。
   * 自動上書きを行わず、「最新を取り込む」または「自分の変更で上書き」の2択を提供する。
   * @param {{ errorMessage?: string|null }} modal 競合確認モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderSyncConflictModalContent(modal) {
    const conflict = this.#pendingMutationQueue.conflict();
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    if (!conflict) {
      return `
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">同期の競合</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <p class="modal-message">未解決の競合はありません。</p>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal">閉じる</button>
        </div>
      `;
    }

    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-sync-conflict-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';
    const commandLabel = this.formatMutationCommandLabel(conflict.mutation.commandType);
    const isFreeConflict = conflict.targetType === 'free-session';
    const latestSnap = isFreeConflict
      ? (conflict.latestFreeSession ?? conflict.latestSession)
      : conflict.latestSession;
    const latestHalfGameCount = isFreeConflict
      ? Array.isArray(latestSnap.games)
        ? latestSnap.games.length
        : 0
      : Array.isArray(latestSnap.halfGames)
        ? latestSnap.halfGames.length
        : 0;

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">同期の競合が発生しました</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
      </div>
      ${errorHtml}
      <div class="banner banner-warning" role="status" data-sync-conflict-summary>
        <span>他の端末で対局が更新されているため、自動上書きを停止しました。解決方法を選択してください。</span>
      </div>
      <div class="conflict-meta-list">
        <div class="kv-pair"><span class="muted">対象対局日</span><span class="num">${this.escapeHtml(latestSnap.gameDate)}</span></div>
        <div class="kv-pair"><span class="muted">未送信の操作</span><span>${this.escapeHtml(commandLabel)}</span></div>
        <div class="kv-pair"><span class="muted">バージョン</span><span class="num" data-conflict-server-version="${conflict.serverVersion}">端末 v${conflict.mutation.baseVersion} → サーバー最新 v${conflict.serverVersion}</span></div>
        <div class="kv-pair"><span class="muted">サーバー最新半荘数</span><span class="num">${latestHalfGameCount}半荘</span></div>
      </div>
      <div class="initial-sync-actions" data-conflict-actions>
        <button type="button" class="btn btn-primary" data-action="resolve-conflict-accept-server" ${busyAttr}>最新を取り込む（自分の未送信変更を破棄）</button>
        <button type="button" class="btn btn-danger" data-action="resolve-conflict-overwrite" ${busyAttr}>自分の変更で上書きする</button>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" data-action="close-modal" ${busyAttr}>後で解決</button>
      </div>
    `;
  }

  /**
   * 対局共有（URL・QR）管理モーダルの HTML を組み立てる（`RULE-CLD-011`・`RULE-CLD-012`・`AUTH-CLD-011`）。
   * `PRIVATE`・`SHARED` 双方のクラウド対局を対象とし、公開 `ON`/`OFF` 切替、未引き継ぎゲスト枠がある場合の `ゲスト枠の参加（引き継ぎ）を許可` `ON`/`OFF` 切替、
   * 共有 URL 表示・URL コピー・`QrCodeSvg` QR 表示・確認ステップ付き URL 再発行を提供する。
   * @param {{ sessionId: string, confirmRotate?: boolean, errorMessage?: string|null, noticeMessage?: string|null }} modal 対局共有モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderPublicShareModalContent(modal) {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const meta = this.#cloudClient.sessionMeta(modal.sessionId);
    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-public-share-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';
    const noticeHtml = modal.noticeMessage
      ? `<div class="banner banner-success" role="status" data-public-share-notice><span>${this.escapeHtml(modal.noticeMessage)}</span></div>`
      : '';

    if (!meta) {
      return `
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">閲覧・参加用URL（QR）</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <p class="modal-message">この対局のクラウド情報が見つかりません。</p>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal">閉じる</button>
        </div>
      `;
    }

    const publicShare = meta.publicShare;
    const isEnabled = Boolean(publicShare && publicShare.publicEnabled === true);
    const hasGuestSlot = meta.participants.some((p) => p.participantType === 'GUEST');
    const isGuestJoinEnabled = Boolean(isEnabled && publicShare && publicShare.guestJoinEnabled === true);
    const toggleBtnClass = isEnabled ? 'btn' : 'btn btn-primary';
    const toggleBtnLabel = isEnabled ? '公開をOFFにする' : '公開をONにする';

    const guestJoinRowHtml =
      isEnabled && hasGuestSlot
        ? `
          <div class="public-share-status-row" data-public-share-guest-join-row>
            <div class="public-share-status-info">
              <span class="public-share-status-label">ゲスト枠の参加（引き継ぎ）を許可</span>
              <strong class="${isGuestJoinEnabled ? 'public-share-state-on' : 'muted'}" data-public-share-guest-join-status="${isGuestJoinEnabled ? 'on' : 'off'}">${isGuestJoinEnabled ? '許可（ON）' : '不許可（OFF）'}</strong>
            </div>
            <button
              type="button"
              class="btn"
              data-action="toggle-public-share-guest-join"
              data-session-id="${this.escapeHtml(modal.sessionId)}"
              data-next-guest-join="${isGuestJoinEnabled ? 'false' : 'true'}"
              aria-pressed="${isGuestJoinEnabled ? 'true' : 'false'}"
              ${busyAttr}
            >${isGuestJoinEnabled ? '不許可（OFF）にする' : '許可（ON）にする'}</button>
          </div>
        `
        : '';

    let bodyHtml = '';
    if (isEnabled && publicShare) {
      const shareUrl = this.resolvePublicShareUrl(modal.sessionId, publicShare);
      const qrSvg = new QrCodeSvg(shareUrl, {
        size: 200,
        ariaLabel: '対局共有URLのQRコード',
      }).toSvgString();
      const rotatedLabel =
        typeof publicShare.tokenRotatedDatetime === 'string' &&
        !Number.isNaN(Date.parse(publicShare.tokenRotatedDatetime))
          ? this.formatDateTimeLabel(publicShare.tokenRotatedDatetime)
          : null;
      const rotatedMetaHtml = rotatedLabel
        ? `<div class="public-share-meta muted">URL発行日時: <span class="num">${this.escapeHtml(rotatedLabel)}</span></div>`
        : '';

      const rotateConfirmHtml = modal.confirmRotate
        ? `
          <div class="public-share-rotate-confirm" role="alert" data-public-share-rotate-confirm>
            <p class="public-share-rotate-warning">URLを再発行すると、これまで共有していた旧URLは即時に無効になります。よろしいですか？</p>
            <div class="public-share-actions">
              <button type="button" class="btn" data-action="cancel-rotate-public-share" ${busyAttr}>キャンセル</button>
              <button type="button" class="btn btn-danger" data-action="execute-rotate-public-share" data-session-id="${this.escapeHtml(modal.sessionId)}" ${busyAttr}>旧URLを失効して再発行</button>
            </div>
          </div>
        `
        : '';

      bodyHtml = `
        <div class="public-share-body" data-public-share-active>
          <div class="qr-code-frame" data-public-share-qr>${qrSvg}</div>
          <div class="public-share-url-box" data-public-share-url>${this.escapeHtml(shareUrl)}</div>
          ${rotatedMetaHtml}
          <div class="public-share-actions">
            <button type="button" class="btn btn-primary" data-action="copy-public-share-url" data-session-id="${this.escapeHtml(modal.sessionId)}" ${busyAttr}>URLをコピー</button>
            <button type="button" class="btn" data-action="confirm-rotate-public-share" data-session-id="${this.escapeHtml(modal.sessionId)}" ${modal.confirmRotate || this.#isSubmitting ? 'disabled' : ''}${this.#isSubmitting ? ' aria-busy="true"' : ''}>URLを再発行</button>
          </div>
          ${rotateConfirmHtml}
        </div>
      `;
    } else {
      bodyHtml = `
        <p class="modal-message muted" data-public-share-inactive>
          公開をONにすると、ログイン不要でスコア帳と集計を閲覧できる共有URLとQRコードを発行できます。${hasGuestSlot ? '公開ON後はゲスト枠の参加（引き継ぎ）も許可できます。' : ''}
        </p>
      `;
    }

    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">閲覧・参加用URL（QR）</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
      </div>
      ${errorHtml}
      ${noticeHtml}
      <p class="modal-message muted" data-public-share-audience-note>参加中のフレンドの対局一覧には自動共有されます。URL・QRは未フレンドの同卓者やアプリ未導入の方・観戦者向けです。</p>
      <div class="public-share-status-row">
        <div class="public-share-status-info">
          <span class="public-share-status-label">公開状態</span>
          <strong class="${isEnabled ? 'public-share-state-on' : 'muted'}" data-public-share-status="${isEnabled ? 'on' : 'off'}">${isEnabled ? '公開中（ON）' : '非公開（OFF）'}</strong>
        </div>
        <button
          type="button"
          class="${toggleBtnClass}"
          data-action="toggle-public-share"
          data-session-id="${this.escapeHtml(modal.sessionId)}"
          data-next-enabled="${isEnabled ? 'false' : 'true'}"
          aria-pressed="${isEnabled ? 'true' : 'false'}"
          ${busyAttr}
        >${toggleBtnLabel}</button>
      </div>
      ${guestJoinRowHtml}
      ${bodyHtml}
      <div class="modal-footer">
        <button type="button" class="btn" data-action="close-modal" ${busyAttr}>閉じる</button>
      </div>
    `;
  }

  /**
   * 過去ゲスト一括引き継ぎ申請の2段階確認モーダル HTML を組み立てる（`RULE-CLD-010`）。
   * `step: 'select'` で未引き継ぎゲストと引き継ぎ先フレンドを選択し、`step: 'confirm'` で対象ゲスト名とフレンド名を明示した確認文の承認後に申請を送信する。
   * @param {{ step: 'select'|'confirm', guestPlayerId: string, targetUserId: string, errorMessage?: string|null }} modal 過去ゲスト引き継ぎ作成モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderGuestClaimCreateModalContent(modal) {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-guest-claim-modal-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';
    const unclaimedGuests = this.#cloudClient
      .guestsMeta()
      .filter((g) => g.linkedUserId === null);
    const acceptedFriends = this.#cloudClient
      .friends()
      .filter((f) => f.friendStatus === 'ACCEPTED' && f.counterpartUser);
    const formatFriendLabel = (friend) => {
      const aliasName =
        typeof friend.counterpartAliasName === 'string' &&
        friend.counterpartAliasName.trim().length > 0
          ? friend.counterpartAliasName.trim()
          : null;
      return aliasName
        ? `${aliasName}（${friend.counterpartUser.displayName}）`
        : friend.counterpartUser.displayName;
    };

    if (modal.step === 'confirm') {
      const selectedGuest =
        unclaimedGuests.find((g) => g.guestPlayerId === modal.guestPlayerId) ?? null;
      const selectedFriend =
        acceptedFriends.find((f) => f.counterpartUser.userId === modal.targetUserId) ?? null;
      const missingTargetErrorHtml =
        selectedGuest === null || selectedFriend === null
          ? '<div class="banner banner-error" role="alert" data-guest-claim-modal-error><span>選択されたゲストまたはフレンドが見つかりません。戻って選択し直してください。</span></div>'
          : '';
      const confirmMessageHtml =
        selectedGuest !== null && selectedFriend !== null
          ? `<p class="modal-message" data-guest-claim-confirm-message>ゲスト『${this.escapeHtml(selectedGuest.playerName)}』が参加している過去の対局実績を、フレンド『${this.escapeHtml(formatFriendLabel(selectedFriend))}』へ一括引き継ぎ申請します。よろしいですか？</p>`
          : '';
      const submitDisabledAttr =
        this.#isSubmitting || selectedGuest === null || selectedFriend === null
          ? 'disabled'
          : '';
      const submitBusyAttr = this.#isSubmitting ? ' aria-busy="true"' : '';
      return `
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">過去ゲスト一括引き継ぎの確認</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        ${errorHtml || missingTargetErrorHtml}
        ${confirmMessageHtml}
        <div class="modal-footer">
          <button type="button" class="btn" data-action="guest-claim-back" ${busyAttr}>戻る</button>
          <button type="button" class="btn btn-primary" data-action="guest-claim-submit" ${submitDisabledAttr}${submitBusyAttr}>引き継ぎ申請を送信</button>
        </div>
      `;
    }

    return `
      <form data-modal-form="guest-claim-select" class="form-grid">
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">過去ゲストを引き継ぐ</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        ${errorHtml}
        <div class="field">
          <label for="guest-claim-guest-select" class="field-label">未引き継ぎゲスト</label>
          <select id="guest-claim-guest-select" name="guestPlayerId" required ${busyAttr}>
            ${unclaimedGuests
              .map(
                (g) =>
                  `<option value="${this.escapeHtml(g.guestPlayerId)}"${
                    g.guestPlayerId === modal.guestPlayerId ? ' selected' : ''
                  }>${this.escapeHtml(g.playerName)}</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="guest-claim-friend-select" class="field-label">引き継ぎ先フレンド</label>
          <select id="guest-claim-friend-select" name="targetUserId" required ${busyAttr}>
            ${acceptedFriends
              .map(
                (f) =>
                  `<option value="${this.escapeHtml(f.counterpartUser.userId)}"${
                    f.counterpartUser.userId === modal.targetUserId ? ' selected' : ''
                  }>${this.escapeHtml(formatFriendLabel(f))}</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal" ${busyAttr}>キャンセル</button>
          <button type="submit" class="btn btn-primary" ${busyAttr}>確認へ進む</button>
        </div>
      </form>
    `;
  }

  /**
   * 対局一覧画面 `00500` の `共有URL` ボタンから起動する共有 URL／トークン入力モーダル HTML を組み立てる（`RULE-00900-001`・`RULE-CLD-012`）。
   * 未ログイン利用者を含め、`file:` 以外の全利用者が `/s/<publicToken>`・`?share=<publicToken>`・平文トークンからアプリ内閲覧専用画面を開ける。
   * @param {{ rawInput?: string, errorMessage?: string|null }} modal 共有 URL 入力モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderPublicShareOpenModalContent(modal) {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-public-share-open-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';
    return `
      <form data-modal-form="public-share-open" class="form-grid">
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">共有URLを開く</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        ${errorHtml}
        <p class="modal-message muted" data-public-share-open-guide>参加済みのフレンド対局は自動で一覧に表示されます。未フレンドの対局や閲覧用URLを開くときに入力してください。</p>
        <div class="field">
          <label for="modal-public-share-input" class="field-label">共有URLまたは共有トークン</label>
          <input
            id="modal-public-share-input"
            name="shareInput"
            type="text"
            autocomplete="off"
            value="${this.escapeHtml(modal.rawInput ?? '')}"
            placeholder="https://.../s/... または共有トークン"
            required
            ${busyAttr}
          />
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal" ${busyAttr}>キャンセル</button>
          <button type="submit" class="btn btn-primary" ${busyAttr}>開く</button>
        </div>
      </form>
    `;
  }

  /**
   * 新規対局作成時に同日・同一フレンド参加の既存共有対局を検知した際の確認モーダル HTML を組み立てる（`RULE-CLD-006`）。
   * 各候補に対局日・半荘数・参加メンバー名（別名設定済みフレンドは別名優先）と `この対局を開く` ボタンを並べ、
   * フッターに `戻って修正`（親モーダル復帰）と `別対局として新規作成` を配置する。
   * @param {{ parentSessionModal: object, gameDate: string, candidates: Array<object>, errorMessage?: string|null }} modal 重複確認モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderDuplicateSharedSessionModalContent(modal) {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-duplicate-session-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';
    const aliasByUserId = new Map();
    for (const f of this.#cloudClient.friends()) {
      if (f.friendStatus !== 'ACCEPTED' || !f.counterpartUser) continue;
      const aliasName =
        typeof f.counterpartAliasName === 'string' && f.counterpartAliasName.trim().length > 0
          ? f.counterpartAliasName.trim()
          : null;
      if (aliasName !== null) {
        aliasByUserId.set(f.counterpartUser.userId, aliasName);
      }
    }
    const candidates = Array.isArray(modal.candidates) ? modal.candidates : [];
    const openBtnClass =
      candidates.length === 1
        ? 'btn btn-primary duplicate-session-open-btn'
        : 'btn duplicate-session-open-btn';

    const itemsHtml = candidates
      .map((candidate) => {
        const halfGameCount = Array.isArray(candidate.halfGames) ? candidate.halfGames.length : 0;
        const memberNames = (Array.isArray(candidate.participants) ? candidate.participants : [])
          .slice()
          .sort((a, b) => Number(a.slotNo ?? 0) - Number(b.slotNo ?? 0))
          .map((p) => {
            if (p.participantType === 'USER' && typeof p.userId === 'string' && aliasByUserId.has(p.userId)) {
              return aliasByUserId.get(p.userId);
            }
            return String(p.displayName ?? '');
          })
          .filter((name) => name.length > 0);
        return `
          <div class="duplicate-session-item" data-duplicate-session-item="${this.escapeHtml(candidate.gameSessionId)}">
            <div class="duplicate-session-head">
              <strong class="duplicate-session-date num">${this.escapeHtml(candidate.gameDate)}</strong>
              <span class="muted num" data-duplicate-session-halfgames>${halfGameCount}半荘</span>
            </div>
            <div class="duplicate-session-members" data-duplicate-session-members>${this.escapeHtml(memberNames.join('・'))}</div>
            <button
              type="button"
              class="${openBtnClass}"
              data-action="open-duplicate-shared-session"
              data-session-id="${this.escapeHtml(candidate.gameSessionId)}"${busyAttr ? ` ${busyAttr}` : ''}
            >この対局を開く</button>
          </div>
        `;
      })
      .join('');

    return `
      <div class="modal-sticky-form" data-duplicate-shared-session-modal>
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">同じ日の共有対局があります</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        <div class="modal-scroll-body">
          ${errorHtml}
          <p class="modal-message">同じ日付・同じフレンドが参加している共有対局がすでに見つかりました。既存の対局を開くか、別対局として新しく作成するか選択してください。</p>
          <div class="duplicate-session-list" data-duplicate-session-list>
            ${itemsHtml}
          </div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          <button type="button" class="btn" data-action="close-modal" ${busyAttr}>戻って修正</button>
          <button type="button" class="btn" data-action="create-duplicate-shared-session-anyway" ${busyAttr}>別対局として新規作成</button>
        </div>
      </div>
    `;
  }

  /**
   * 共有 URL 閲覧専用画面から起動するゲスト枠選択・参加確認および参加完了後案内モーダル HTML を組み立てる（`RULE-CLD-011`）。
   * 未引き継ぎゲスト枠の選択・確認後に `claimPublicShare` を実行し、完了後はワンタップフレンド申請および過去同ゲスト名一括引き継ぎ案内を表示する。
   * @param {object} modal ゲスト枠参加モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderPublicShareJoinModalContent(modal) {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-public-share-join-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';

    if (modal.step === 'claimed' && modal.claimResult) {
      const cr = modal.claimResult;
      const canSendFriendRequest =
        !modal.friendRequestSent &&
        (cr.friendStatus === 'NONE' || cr.friendStatus === 'REJECTED');
      let friendFollowupHtml = '';
      if (canSendFriendRequest) {
        friendFollowupHtml = `
          <div class="public-share-followup-block" data-public-share-friend-followup>
            <p class="modal-message">記録者（${this.escapeHtml(cr.issuedUser.displayName)}）とまだフレンドではありません。</p>
            <button type="button" class="btn" data-action="public-share-send-friend-request" data-friend-code="${this.escapeHtml(cr.issuedUser.friendCode)}" ${busyAttr}>ワンタップでフレンド申請を送る</button>
          </div>
        `;
      } else if (modal.friendRequestSent || cr.friendStatus === 'PENDING') {
        friendFollowupHtml =
          '<div class="banner banner-success" role="status" data-public-share-friend-sent><span>記録者へのフレンド申請を送信済みです。</span></div>';
      } else if (cr.friendStatus === 'ACCEPTED') {
        friendFollowupHtml =
          '<p class="muted" data-public-share-friend-accepted>記録者とフレンド登録済みです。</p>';
      }

      const pastSessionsHtml =
        cr.unclaimedPastSessionCount > 0
          ? `
            <div class="public-share-followup-block" data-public-share-past-sessions-guide>
              <p class="modal-message">同じゲスト名の未引き継ぎ過去対局が <strong class="num">${cr.unclaimedPastSessionCount}件</strong> あります。フレンド成立後、記録者から「設定 → アカウント → 過去ゲスト一括引き継ぎ」で一括引き継ぎできます。</p>
              <button type="button" class="btn" data-action="public-share-go-account-claims" ${busyAttr}>アカウントタブで確認</button>
            </div>
          `
          : '';

      return `
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">対局への参加が完了しました</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        ${errorHtml}
        <div data-public-share-claimed-panel>
          <div class="banner banner-success" role="status">
            <span>枠 #<span class="num">${cr.claimedSlotNo}</span> を引き継ぎ、共有対局として反映しました。</span>
          </div>
          ${friendFollowupHtml}
          ${pastSessionsHtml}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal" ${busyAttr}>閉じる</button>
          <button type="button" class="btn btn-primary" data-action="open-claimed-public-share-session" data-session-id="${this.escapeHtml(cr.session.gameSessionId)}" ${busyAttr}>参加した対局を開く</button>
        </div>
      `;
    }

    const slots = Array.isArray(modal.claimableGuestSlots) ? modal.claimableGuestSlots : [];
    const slotOptionsHtml = slots
      .map((slot) => {
        const isSelected = Number(modal.selectedSlotNo) === Number(slot.slotNo);
        return `
          <label class="public-share-slot-option${isSelected ? ' is-selected' : ''}" data-public-share-slot-option="${slot.slotNo}">
            <input
              type="radio"
              name="slotNo"
              value="${slot.slotNo}"
              data-action="select-public-share-slot"
              ${isSelected ? 'checked' : ''}
              ${busyAttr}
            />
            <span class="ellipsis-text">枠 #<span class="num">${slot.slotNo}</span>: ${this.escapeHtml(slot.displayName)}</span>
          </label>
        `;
      })
      .join('');

    return `
      <form data-modal-form="public-share-join" class="form-grid">
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">自分の枠として参加</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        ${errorHtml}
        <p class="modal-message">引き継ぐゲスト枠を選択してください。確定すると、この対局が共有対局として自分の対局一覧・成績へ反映されます。</p>
        <div class="public-share-join-slots" role="radiogroup" aria-label="参加するゲスト枠">
          ${slotOptionsHtml}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal" ${busyAttr}>キャンセル</button>
          <button type="submit" class="btn btn-primary" ${slots.length === 0 || this.#isSubmitting ? 'disabled' : ''}${this.#isSubmitting ? ' aria-busy="true"' : ''}>この枠で参加する</button>
        </div>
      </form>
    `;
  }

  /**
   * 登録プレイヤー0人時の初回自分登録モーダル HTML を組み立てる（`RULE-00500-003`）。
   * 未ログインでそのまま開始する自分のプレイヤー名登録およびその場 JSON 取込に加え、非 `file:` 環境では任意選択のアカウントログイン導線（利用可能環境での `Sign in with Apple でログイン` 直接起動および `00400` の `アカウント` タブへ移動する `メールでログイン`、認証後のクラウドデータ読込失敗時は再試行ボタン）を併設する。
   * @param {{ name?: string, errorMessage?: string|null }} modal 初回自分登録モーダル状態
   * @returns {string} モーダル内部 HTML
   */
  renderInitialSelfModalContent(modal) {
    const submitBusyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-initial-self-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';
    const isCloudAvailable = this.#cloudClient.isCloudAvailable();
    const isAuthenticated = this.#cloudClient.isAuthenticated();
    if (isCloudAvailable && isAuthenticated) {
      return `
        <form data-modal-form="initial-self" class="form-grid" data-initial-self-cloud-retry>
          <div class="modal-header">
            <h2 id="janbo-modal-title" class="modal-title">クラウドデータ同期</h2>
            <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${submitBusyAttr}>✕</button>
          </div>
          ${errorHtml}
          <p class="modal-message">認証は完了していますが、クラウドデータの読み込みが完了していません。再試行してください。</p>
          <div class="modal-footer">
            <button type="button" class="btn" data-action="close-modal" ${submitBusyAttr}>閉じる</button>
            <button type="button" class="btn btn-primary" data-action="initial-self-retry-bootstrap" ${submitBusyAttr}>クラウドデータの読込を再試行</button>
          </div>
        </form>
      `;
    }
    let cloudLoginHtml = '';
    if (isCloudAvailable && !isAuthenticated) {
      const appleLoginBtnHtml = this.#cloudClient.hasAppleAuthProvider()
        ? `<button type="button" class="btn" data-action="initial-self-apple-login" ${submitBusyAttr}>Sign in with Apple でログイン</button>`
        : '';
      cloudLoginHtml = `
        <div class="initial-self-cloud-login" data-initial-self-cloud-login>
          <div class="initial-self-section-label">アカウントでログイン</div>
          <div class="initial-self-cloud-actions">
            ${appleLoginBtnHtml}
            <button type="button" class="btn" data-action="initial-self-email-login" ${submitBusyAttr}>メールでログイン</button>
          </div>
        </div>
      `;
    }
    return `
      <form data-modal-form="initial-self" class="form-grid">
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">自分のプレイヤー登録</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${submitBusyAttr}>✕</button>
        </div>
        ${errorHtml}
        ${cloudLoginHtml}
        <div class="field">
          <label for="initial-self-name-input" class="field-label">自分のプレイヤー名</label>
          <input
            id="initial-self-name-input"
            name="name"
            type="text"
            maxlength="16"
            value="${this.escapeHtml(modal.name ?? '')}"
            placeholder="例: 山田"
            autocomplete="off"
          />
        </div>
        <div class="initial-self-restore-row">
          <label class="btn" for="initial-self-json-import" ${this.#isSubmitting ? 'aria-disabled="true" aria-busy="true"' : ''}>JSONデータ取込</label>
          <input id="initial-self-json-import" type="file" accept=".json,application/json" multiple class="sr-only" data-action="import-json-file" ${submitBusyAttr} />
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal" ${submitBusyAttr}>閉じる</button>
          <button type="submit" class="btn btn-primary" ${submitBusyAttr}>登録</button>
        </div>
      </form>
    `;
  }

  /**
   * 通算成績画面の `ユーザ変更` モーダルにおけるプレイヤー候補リストHTMLを生成する。
   * 直近対局参加メンバー優先・名前部分一致検索・20件単位の段階表示により100人以上の登録状態でも高速に選択できるようにする。
   * @param {{ query?: string, limit?: number, currentPlayerId?: string|null }} modal ユーザ変更モーダル状態
   * @returns {string} 候補一覧HTML
   */
  renderCareerUserCandidateListHtml(modal) {
    const query = String(modal.query ?? '');
    const limit = modal.limit ?? 20;
    const result = this.#store.searchPlayerCandidates({ query, limit });
    if (result.players.count() === 0) {
      return `
        <div class="empty-state">
          <p>「${this.escapeHtml(result.query)}」に一致するプレイヤーがいません。</p>
        </div>
      `;
    }
    const rowsHtml = [...result.players]
      .map((player) => {
        const isSelected = player.id() === modal.currentPlayerId;
        const isSelf = this.#store.players().isSelf(player.id());
        return `
          <div class="flat-row-wrap">
            <button
              type="button"
              class="career-user-option${isSelected ? ' is-selected' : ''}"
              data-action="select-career-user"
              data-player-id="${this.escapeHtml(player.id())}"
              aria-pressed="${isSelected ? 'true' : 'false'}"
            >
              ${this.renderPlayerNameWithSelfHtml(player.name(), isSelf)}
              ${isSelected ? '<span class="career-user-selected-tag">選択中</span>' : ''}
            </button>
          </div>
        `;
      })
      .join('');
    const loadMoreHtml =
      result.remainingCount > 0
        ? `<div class="flat-list-footer"><button type="button" class="btn load-more-btn" data-action="load-more-career-users">さらに表示（残り ${result.remainingCount}人）</button></div>`
        : '';
    return `<div class="flat-list">${rowsHtml}</div>${loadMoreHtml}`;
  }

  /**
   * `ユーザ変更` モーダルの件数表示テキストを返す。
   * 検索語空欄時は総人数、絞り込み時は「一致件数 / 総人数」を返す。
   * @param {string} [query] 検索語
   * @returns {string} 件数テキスト
   */
  formatCareerUserCountText(query = '') {
    const totalCount = this.#store.players().count();
    const trimmed = String(query ?? '').trim();
    if (trimmed.length === 0) {
      return `全${totalCount}人`;
    }
    const matched = this.#store.players().filterByName(trimmed).count();
    return `${matched} / ${totalCount}人`;
  }

  /**
   * `ユーザ変更` モーダルの検索絞り込み候補・件数・クリアボタンのみをDOM差分更新する。
   * モーダル全体の再描画を避け、検索入力欄のフォーカスおよびIME入力状態を維持する。
   */
  syncCareerUserModalDom() {
    const modal = this.#activeModal;
    if (!modal || modal.type !== 'careerUser') return;
    const listEl = this.#modalRoot.querySelector('[data-career-user-list]');
    if (listEl) {
      listEl.innerHTML = this.renderCareerUserCandidateListHtml(modal);
    }
    const countEl = this.#modalRoot.querySelector('[data-career-user-count]');
    if (countEl) {
      countEl.textContent = this.formatCareerUserCountText(modal.query);
    }
    const clearBtn = this.#modalRoot.querySelector('[data-action="clear-career-user-search"]');
    if (clearBtn) {
      clearBtn.disabled = String(modal.query ?? '').trim().length === 0;
    }
  }

  /**
   * 通算成績画面（`00600`）の表示対象プレイヤーを切り替える `ユーザ変更` モーダルの内部HTMLを組み立てる。
   * 名前検索と段階表示を備えた100人以上対応の選択一覧を描画する。
   * @param {{ query?: string, limit?: number, currentPlayerId?: string|null }} modal ユーザ変更モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderCareerUserModalContent(modal) {
    const query = String(modal.query ?? '');
    return `
      <div class="modal-sticky-form">
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">ユーザ変更</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <div class="modal-scroll-body">
          <div class="field">
            <div class="card-header">
              <label for="career-user-search" class="field-label">プレイヤー検索</label>
              <span class="muted num" data-career-user-count>${this.escapeHtml(this.formatCareerUserCountText(query))}</span>
            </div>
            <div class="member-picker-search-row">
              <input
                id="career-user-search"
                type="search"
                data-career-user-search
                value="${this.escapeHtml(query)}"
                placeholder="名前で検索"
                autocomplete="off"
              />
              <button
                type="button"
                class="btn"
                data-action="clear-career-user-search"
                ${query.trim().length === 0 ? 'disabled' : ''}
              >クリア</button>
            </div>
          </div>
          <div data-career-user-list>${this.renderCareerUserCandidateListHtml(modal)}</div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          <button type="button" class="btn" data-action="close-modal">キャンセル</button>
        </div>
      </div>
    `;
  }

  /**
   * アクティブな共通モーダルを描画する。
   * 初回自分登録・ユーザ変更・確認ダイアログ・対局作成編集・計算ルール作成複製編集・プレイヤー改名・テキストコピーの各モーダルに対応する。
   */
  renderModal() {
    const modal = this.#activeModal;
    if (!modal) {
      this.#modalRoot.innerHTML = '';
      return;
    }

    const submitBusyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    let innerHtml = '';
    if (modal.type === 'initialSelf') {
      innerHtml = this.renderInitialSelfModalContent(modal);
    } else if (modal.type === 'careerUser') {
      innerHtml = this.renderCareerUserModalContent(modal);
    } else if (modal.type === 'confirm') {
      const warningHtml = modal.warningMessage
        ? `<div class="banner banner-error" role="alert" data-confirm-warning${modal.sharedDeleteWarning ? ' data-shared-delete-warning' : ''}><span>${this.escapeHtml(modal.warningMessage)}</span></div>`
        : '';
      innerHtml = `
        <div class="modal-header">
          <h2 id="janbo-modal-title" class="modal-title">${this.escapeHtml(modal.title)}</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        ${warningHtml}
        <p class="modal-message">${this.escapeHtml(modal.message)}</p>
        <div class="modal-footer">
          <button type="button" class="btn" data-action="close-modal">キャンセル</button>
          <button type="button" class="btn ${modal.danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm-modal-ok" ${submitBusyAttr}>${this.escapeHtml(modal.confirmLabel ?? '実行')}</button>
        </div>
      `;
    } else if (modal.type === 'confirmSessionImport') {
      innerHtml = this.renderSessionImportModalContent(modal);
    } else if (modal.type === 'confirmFreeSessionImport') {
      innerHtml = this.renderFreeSessionImportModalContent(modal);
    } else if (modal.type === 'confirmBatchImport') {
      innerHtml = this.renderBatchImportModalContent(modal);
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
    } else if (modal.type === 'editPlayer') {
      const canDelete =
        !this.#store.sessions().isPlayerReferenced(modal.playerId) &&
        (!this.isCloudSyncActive() || this.isEditableCloudGuest(modal.playerId));
      innerHtml = `
        <form data-modal-form="edit-player" class="form-grid">
          <div class="modal-header">
            <h2 id="janbo-modal-title" class="modal-title">プレイヤー編集</h2>
            <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
          </div>
          <div class="field">
            <label for="edit-player-name-input" class="field-label">プレイヤー名</label>
            <input id="edit-player-name-input" name="name" type="text" maxlength="16" value="${this.escapeHtml(modal.currentName)}" required />
          </div>
          <div class="modal-footer">
            ${
              canDelete
                ? `<button type="button" class="btn btn-danger modal-footer-danger" data-action="confirm-delete-player" data-player-id="${this.escapeHtml(modal.playerId)}" ${submitBusyAttr}>削除</button>`
                : ''
            }
            <button type="button" class="btn" data-action="close-modal">キャンセル</button>
            <button type="submit" class="btn btn-primary" ${submitBusyAttr}>保存</button>
          </div>
        </form>
      `;
    } else if (modal.type === 'session') {
      innerHtml = this.renderSessionModalContent(modal);
    } else if (modal.type === 'freeSessionEdit') {
      innerHtml = this.renderFreeSessionEditModalContent(modal);
    } else if (modal.type === 'sessionRuleAdjust') {
      innerHtml = this.renderSessionRuleAdjustModalContent(modal);
    } else if (modal.type === 'sessionMemberPicker') {
      innerHtml = this.renderSessionMemberPickerModalContent(modal);
    } else if (modal.type === 'sessionListFilter') {
      innerHtml = this.renderSessionListFilterModalContent(modal);
    } else if (modal.type === 'statsFilter') {
      innerHtml = this.renderStatsFilterModalContent(modal);
    } else if (modal.type === 'rule') {
      innerHtml = this.renderRuleModalContent(modal);
    } else if (modal.type === 'freeRule') {
      innerHtml = this.renderFreeRuleModalContent(modal);
    } else if (modal.type === 'halfGame') {
      innerHtml = this.renderHalfGameModalContent(modal);
    } else if (modal.type === 'freeHalfGame') {
      innerHtml = this.renderFreeHalfGameModalContent(modal);
    } else if (modal.type === 'chip') {
      innerHtml = this.renderChipModalContent(modal);
    } else if (modal.type === 'freeChip') {
      innerHtml = this.renderFreeChipModalContent(modal);
    } else if (modal.type === 'fuGuide') {
      innerHtml = this.renderFuGuideModalContent(modal);
    } else if (modal.type === 'yakuGuide') {
      innerHtml = this.renderYakuGuideModalContent(modal);
    } else if (modal.type === 'privacySupport') {
      innerHtml = this.renderPrivacySupportModalContent();
    } else if (modal.type === 'cloudInitialSync') {
      innerHtml = this.renderCloudInitialSyncModalContent(modal);
    } else if (modal.type === 'deleteAccount') {
      innerHtml = this.renderDeleteAccountModalContent(modal);
    } else if (modal.type === 'friendCodeQr') {
      innerHtml = this.renderFriendCodeQrModalContent(modal);
    } else if (modal.type === 'friendDetail') {
      innerHtml = this.renderFriendDetailModalContent(modal);
    } else if (modal.type === 'syncConflict') {
      innerHtml = this.renderSyncConflictModalContent(modal);
    } else if (modal.type === 'publicShare') {
      innerHtml = this.renderPublicShareModalContent(modal);
    } else if (modal.type === 'publicShareOpen') {
      innerHtml = this.renderPublicShareOpenModalContent(modal);
    } else if (modal.type === 'publicShareJoin') {
      innerHtml = this.renderPublicShareJoinModalContent(modal);
    } else if (modal.type === 'guestClaimCreate') {
      innerHtml = this.renderGuestClaimCreateModalContent(modal);
    } else if (modal.type === 'duplicateSharedSession') {
      innerHtml = this.renderDuplicateSharedSessionModalContent(modal);
    }

    const isInputModal =
      modal.type === 'halfGame' ||
      modal.type === 'chip' ||
      modal.type === 'freeHalfGame' ||
      modal.type === 'freeChip';
    const isStickyModal =
      modal.type === 'session' ||
      modal.type === 'freeSessionEdit' ||
      modal.type === 'sessionRuleAdjust' ||
      modal.type === 'sessionMemberPicker' ||
      modal.type === 'sessionListFilter' ||
      modal.type === 'statsFilter' ||
      modal.type === 'rule' ||
      modal.type === 'freeRule' ||
      modal.type === 'careerUser' ||
      modal.type === 'confirmSessionImport' ||
      modal.type === 'confirmFreeSessionImport' ||
      modal.type === 'confirmBatchImport' ||
      modal.type === 'duplicateSharedSession';
    const panelClass = [
      'modal-panel',
      isInputModal ? 'modal-panel-input' : '',
      isStickyModal ? 'modal-panel-sticky' : '',
      modal.type === 'halfGame' || modal.type === 'freeHalfGame' ? 'modal-panel-halfgame' : '',
      modal.type === 'chip' || modal.type === 'freeChip' ? 'modal-panel-chip' : '',
      modal.type === 'fuGuide' || modal.type === 'yakuGuide' ? 'modal-panel-guide' : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (isInputModal) {
      const allowDecimal =
        modal.type === 'freeHalfGame' ||
        (modal.type === 'halfGame' && Boolean(this.#store.currentSession()?.isPointInput()));
      this.#modalRoot.innerHTML = `
        <div class="modal-backdrop modal-backdrop-keypad" data-action="modal-backdrop">
          <div class="modal-keypad-dialog" role="dialog" aria-modal="true" aria-labelledby="janbo-modal-title" data-action="modal-backdrop">
            <div class="${panelClass}" data-modal-card>
              ${innerHtml}
            </div>
            ${this.renderNumericKeypadHtml({ allowDecimal })}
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
    } else if (modal.type === 'freeHalfGame') {
      this.syncFreeHalfGameModalDom();
      const inputEl = this.#modalRoot.querySelector('#free-game-point-input');
      if (inputEl && typeof inputEl.focus === 'function') {
        inputEl.focus({ preventScroll: true });
      }
      this.moveCaretToEnd(inputEl);
    } else if (modal.type === 'chip') {
      this.syncChipModalDom();
      if (this.#keypadActivePlayerId) {
        this.activateKeypadField(this.#keypadActivePlayerId, { triggerAutoFill: false, focusDom: true });
      }
    } else if (modal.type === 'freeChip') {
      this.syncFreeChipModalDom();
      const inputEl = this.#modalRoot.querySelector('#free-chip-delta-input');
      if (inputEl && typeof inputEl.focus === 'function') {
        inputEl.focus({ preventScroll: true });
      }
      this.moveCaretToEnd(inputEl);
    }
  }

  /**
   * モーダル内で再利用する麻雀牌34種のSVG `<symbol>` 定義スプライトHTMLを生成する。
   * 通常画面のDOM肥大化を防ぐため、牌姿図解を表示するガイドモーダル内にのみ1回出力する。
   * @returns {string} 非表示 `<svg><defs>...</defs></svg>` 文字列
   */
  renderMahjongTileSpriteHtml() {
    const symbolsHtml = Array.from(MahjongTile)
      .map((tile) => tile.toSymbolDefHtml())
      .join('');
    return `<svg class="mj-svg-defs" aria-hidden="true" focusable="false" data-mj-sprite><defs>${symbolsHtml}</defs></svg>`;
  }

  /**
   * 符計算・点数早見表モーダルの内部HTMLを組み立てる。
   * 子の点数・親の点数・符の数え方の3タブ構成とし、満貫以上の点数表、符条件別の牌姿図解、および切り上げ計算例を併記する。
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

    let tabBodyHtml = '';
    if (activeTab === 'child' || activeTab === 'dealer') {
      const isDealer = activeTab === 'dealer';
      const rows = isDealer ? DEALER_SCORE_TABLE : CHILD_SCORE_TABLE;
      const rowsHtml = rows
        .map((row) => {
          const cellsHtml = [row.h1, row.h2, row.h3, row.h4]
            .map((cell) =>
              cell
                ? `<td class="guide-score-cell num"><div class="guide-score-ron">${this.escapeHtml(cell.ron)}</div><div class="guide-score-tsumo muted">${this.escapeHtml(cell.tsumo)}</div></td>`
                : '<td class="guide-score-cell muted">—</td>'
            )
            .join('');
          return `
            <tr>
              <th scope="row" class="guide-fu-col num">${this.escapeHtml(row.fu)}</th>
              ${cellsHtml}
            </tr>
          `;
        })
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
      const fuRowsHtml = FU_RULE_ROWS.map((item) => {
        const diagramsHtml =
          item.diagrams.length > 0
            ? `<div class="mj-diagram-list mj-diagram-list-inline">${item.diagrams.map((d) => d.toHtml()).join('')}</div>`
            : '';
        return `
          <div class="flat-row-wrap guide-fu-row" data-fu-rule-item>
            <div class="guide-fu-head">
              <div class="guide-fu-main">
                <span class="guide-fu-cat">${this.escapeHtml(item.category)}</span>
                <span class="guide-fu-cond muted">${this.escapeHtml(item.condition)}</span>
              </div>
              <strong class="guide-fu-val num">${this.escapeHtml(item.fu)}</strong>
            </div>
            ${diagramsHtml}
          </div>
        `;
      }).join('');

      const exampleRowHtml = `
        <div class="flat-row-wrap guide-fu-row" data-fu-calc-example>
          <div class="guide-fu-head">
            <div class="guide-fu-main">
              <span class="guide-fu-cat">${this.escapeHtml(FU_CALC_EXAMPLE.title)}</span>
              <span class="guide-fu-cond muted">${this.escapeHtml(FU_CALC_EXAMPLE.breakdown)}</span>
            </div>
            <strong class="guide-fu-val num">${this.escapeHtml(FU_CALC_EXAMPLE.resultFu)}</strong>
          </div>
          <div class="mj-diagram-list">${FU_CALC_EXAMPLE.diagram.toHtml()}</div>
        </div>
      `;

      tabBodyHtml = `
        ${this.renderMahjongTileSpriteHtml()}
        <p class="guide-note muted">合計符は1の位を切り上げ（例: 34符→40符）。平和ツモは20符、七対子は25符固定。</p>
        <div class="flat-list" data-fu-rule-list>${fuRowsHtml}${exampleRowHtml}</div>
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
   * 飜数フィルタボタンとフラットな水平区切り線一覧で、門前・鳴き区分、成立条件、および手牌構成役の成立牌姿図解を表示する。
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

    const hasDiagrams = items.some((item) => item.diagrams.length > 0);
    const spriteHtml = hasDiagrams ? this.renderMahjongTileSpriteHtml() : '';

    const rowsHtml = items
      .map((item) => {
        const diagramsHtml =
          item.diagrams.length > 0
            ? `<div class="mj-diagram-list">${item.diagrams.map((d) => d.toHtml()).join('')}</div>`
            : '';
        return `
          <div class="flat-row-wrap guide-yaku-row" data-yaku-item>
            <div class="guide-yaku-head">
              <strong class="guide-yaku-name">${this.escapeHtml(item.name)}</strong>
              <span class="guide-yaku-han muted num">${this.escapeHtml(item.hanLabel)}</span>
            </div>
            <div class="guide-yaku-desc muted">${this.escapeHtml(item.desc)}</div>
            ${diagramsHtml}
          </div>
        `;
      })
      .join('');

    return `
      ${spriteHtml}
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
    const cloudMeta = this.isCloudSyncActive() ? this.#cloudClient.sessionMeta(sessionId) : null;
    const isShared = cloudMeta?.shareScopeType === 'SHARED';
    this.closeAllSwipeSessionCards();
    this.openModal({
      type: 'confirm',
      title: isShared ? '共有対局を削除' : '対局セッションを削除',
      warningMessage: isShared
        ? 'この共有対局を削除すると、全参加メンバーの対局一覧・通算成績から削除されます。この操作は元に戻せません。'
        : null,
      sharedDeleteWarning: isShared,
      message: `「${session.date()}」の対局とすべての半荘・集計記録を削除します。よろしいですか？`,
      confirmLabel: isShared ? '共有対局を削除する' : '対局を削除する',
      danger: true,
      onConfirm: () => {
        this.resetSwipeState();
        this.clearSessionShareCaches(sessionId);
        this.#store.removeSession(sessionId);
        if (cloudMeta !== null && this.isCloudSyncActive()) {
          this.enqueueCloudSessionMutation(sessionId, 'DELETE_SESSION', null);
        }
        this.resetInlineDraftForCurrentSession();
        this.setActiveScreen('00500');
        this.showToast('対局セッションを削除しました。');
        this.render();
      },
    });
  }

  /**
   * フリー対局セッション削除の共通確認モーダルを開き、承認時にフリー対局と配下フリー半荘を一括削除して `00500` へ遷移する（`RULE-FREE-003`・`RULE-FREE-006`）。
   * ログイン済みクラウド管理対象のフリー対局は `DELETE_SESSION` を未送信キューへ積載して論理削除同期する（`RULE-FREE-009`）。
   * @param {string} freeSessionId 削除対象のフリー対局セッションID
   */
  openConfirmDeleteFreeSessionModal(freeSessionId) {
    const freeSession = this.#store.freeSessions().getById(freeSessionId);
    const cloudMeta = this.isCloudSyncActive()
      ? this.#cloudClient.freeSessionMeta(freeSessionId)
      : null;
    this.closeAllSwipeSessionCards();
    this.openModal({
      type: 'confirm',
      title: 'フリー対局を削除',
      warningMessage: null,
      sharedDeleteWarning: false,
      message: `「${freeSession.date()}」のフリー対局とすべての半荘記録を削除します。よろしいですか？`,
      confirmLabel: '対局を削除する',
      danger: true,
      onConfirm: () => {
        this.resetSwipeState();
        this.#store.removeFreeSession(freeSessionId);
        if (cloudMeta !== null && this.isCloudSyncActive()) {
          this.enqueueCloudFreeSessionMutation(freeSessionId, 'DELETE_SESSION', null);
        }
        this.setActiveScreen('00500');
        this.showToast('フリー対局を削除しました。');
        this.render();
      },
    });
  }

  /**
   * 対局設定モーダル内の選択済みメンバー固定表示エリアHTMLを生成する。
   * 選択中の参加メンバー（4人セット最大6人・3人セット最大5人）を上部に表示し、タップで選択解除できるようにする。
   * @param {object} modal セッションモーダル状態
   * @returns {string} 選択済みメンバーHTML
   */
  renderSessionSelectedMembersHtml(modal) {
    if (!modal.playerIds || modal.playerIds.length === 0) {
      return '<p class="muted member-picker-empty">未選択です</p>';
    }
    const busyAttr = this.#isSubmitting ? ' disabled aria-busy="true"' : '';
    return `
      <div class="preset-row">
        ${modal.playerIds
          .map((pid) => {
            const p = this.#store.players().getById(pid);
            return `
              <button type="button" class="toggle-pill" data-action="toggle-modal-player" data-player-id="${this.escapeHtml(p.id())}" aria-pressed="true" title="${this.escapeHtml(p.name())}を選択解除"${busyAttr}>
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
        ? `<p class="muted member-picker-empty">${result.isQueryEmpty ? '登録済みのメンバーがいません。上の検索欄に名前を入力して追加してください。' : '一致するメンバーがいません。'}</p>`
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

    let cloudFriendsCandidateHtml = '';
    if (this.isCloudSyncActive()) {
      const qLower = String(modal.memberQuery ?? '').trim().toLowerCase();
      const unaddedFriends = this.#cloudClient
        .friends()
        .filter((f) => f.friendStatus === 'ACCEPTED')
        .map((f) => {
          const cp = f.counterpartUser;
          const aliasName =
            typeof f.counterpartAliasName === 'string' && f.counterpartAliasName.trim().length > 0
              ? f.counterpartAliasName.trim()
              : null;
          return {
            userId: cp.userId,
            displayName: aliasName ?? cp.displayName,
            accountDisplayName: cp.displayName,
          };
        })
        .filter(
          (cp) =>
            !this.#store.players().has(cp.userId) &&
            (qLower.length === 0 ||
              cp.displayName.toLowerCase().includes(qLower) ||
              cp.accountDisplayName.toLowerCase().includes(qLower))
        );
      if (unaddedFriends.length > 0) {
        cloudFriendsCandidateHtml = `
          <div class="member-picker-friends" data-session-friend-candidates>
            <div class="member-picker-hint muted">フレンドから追加</div>
            <div class="preset-row">
              ${unaddedFriends
                .map(
                  (cp) =>
                    `<button type="button" class="toggle-pill" data-action="select-cloud-friend-participant" data-user-id="${this.escapeHtml(cp.userId)}" data-display-name="${this.escapeHtml(cp.displayName)}" aria-pressed="false"><span class="ellipsis-text">＋ ${this.escapeHtml(cp.displayName)}</span></button>`
                )
                .join('')}
            </div>
          </div>
        `;
      }
    }

    return `
      <div class="member-picker-hint muted num">${this.escapeHtml(hintText)}</div>
      ${candidatesHtml}
      ${cloudFriendsCandidateHtml}
    `;
  }

  /**
   * 参加メンバー選択モーダル内の検索語から未登録名の即時登録ボタンHTMLを生成する。
   * 前後空白除去後の検索語が空でなく、かつ既存プレイヤー台帳に完全一致する名前が存在しない場合のみ1タップ追加ボタンを表示する。
   * @param {object} modal 参加メンバー選択モーダル状態
   * @returns {string} 即時登録エリアHTML
   */
  renderSessionQuickAddFromSearchHtml(modal) {
    const trimmed = String(modal.memberQuery ?? '').trim();
    if (trimmed.length === 0) {
      return '';
    }
    if (this.#store.players().findByName(trimmed) !== null) {
      return '';
    }
    return `
      <div class="session-quick-add-row">
        <button
          type="button"
          class="btn session-quick-add-btn"
          data-action="quick-add-member-from-search"
        >＋「${this.escapeHtml(trimmed)}」を新規登録して選択</button>
      </div>
    `;
  }

  /**
   * 対局設定モーダルおよび参加メンバー選択モーダル内の選択済みメンバー・件数・検索候補・即時登録ボタンのみをDOM差分更新する。
   * モーダル全体の再描画を避け、検索入力欄のフォーカスおよび他フォーム項目の入力状態を維持する。
   */
  syncSessionMemberPickerDom() {
    const modal = this.#activeModal;
    if (!modal || (modal.type !== 'session' && modal.type !== 'sessionMemberPicker')) return;

    const countEl = this.#modalRoot.querySelector('[data-session-selected-count]');
    if (countEl) {
      countEl.textContent = `参加メンバー（${modal.playerIds.length}人）`;
    }
    const selectedEl = this.#modalRoot.querySelector('[data-session-selected-list]');
    if (selectedEl) {
      selectedEl.innerHTML = this.renderSessionSelectedMembersHtml(modal);
    }
    if (modal.type === 'sessionMemberPicker') {
      const quickAddEl = this.#modalRoot.querySelector('[data-session-quick-add-area]');
      if (quickAddEl) {
        quickAddEl.innerHTML = this.renderSessionQuickAddFromSearchHtml(modal);
      }
      const candidateEl = this.#modalRoot.querySelector('[data-session-candidate-area]');
      if (candidateEl) {
        candidateEl.innerHTML = this.renderSessionCandidateAreaHtml(modal);
      }
      const clearBtn = this.#modalRoot.querySelector('[data-action="clear-session-member-search"]');
      if (clearBtn) {
        clearBtn.disabled = String(modal.memberQuery ?? '').trim().length === 0;
      }
      const applyBtn = this.#modalRoot.querySelector('[data-picker-apply-btn]');
      if (applyBtn) {
        applyBtn.textContent = `決定（${modal.playerIds.length}人）`;
      }
    }
  }

  /**
   * 対局セッションモーダル内の計算ルール要約行HTML（焼き鳥・飛び賞・同点処理・端数の計算単位）を生成する。
   * ベース計算ルールへ対局別ルール調整を適用した実効設定を1行で表示し、調整あり時は明示ラベルを添える。
   * @param {object} modal セッションモーダル状態
   * @returns {string} ルール要約HTML
   */
  renderSessionRuleSummaryHtml(modal) {
    if (modal.inputMode !== 'raw' || !modal.ruleId || !this.#store.rules().has(modal.ruleId)) {
      return '';
    }
    const baseRule = this.#store.rules().getById(modal.ruleId);
    const adjustment = modal.ruleAdjustment instanceof RuleAdjustment ? modal.ruleAdjustment : null;
    const effectiveRule = adjustment !== null ? adjustment.applyTo(baseRule) : baseRule;
    const summaryText = effectiveRule.formatAdjustmentSummary();
    const adjustedBadgeHtml =
      adjustment !== null
        ? '<span class="rule-adjusted-tag" data-session-rule-adjusted>調整あり</span>'
        : '';
    return `${adjustedBadgeHtml}<span class="muted">${this.escapeHtml(summaryText)}</span>`;
  }

  /**
   * 対局セッション新規作成・設定編集モーダルの内部HTMLを組み立てる。
   * ヘッダーと下部フッター（作成／保存ボタン）を常時固定表示し、ルール調整と参加メンバー検索・新規登録を別モーダルへ分離して1画面へすっきり収める。
   * @param {object} modal セッションモーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderSessionModalContent(modal) {
    const isEdit = modal.mode === 'edit';
    const isFreeCreate = !isEdit && modal.sessionKind === 'free';
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';

    if (isFreeCreate) {
      const freeRules = [...this.#store.freeRules()];
      const selectedFreeRule =
        modal.freeRuleId && this.#store.freeRules().has(modal.freeRuleId)
          ? this.#store.freeRules().getById(modal.freeRuleId)
          : freeRules[0] ?? null;
      const freeRuleOptions = freeRules
        .map(
          (r) =>
            `<option value="${this.escapeHtml(r.id())}" ${selectedFreeRule && r.id() === selectedFreeRule.id() ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
        )
        .join('');
      const freeRuleSummaryText = selectedFreeRule ? selectedFreeRule.formatSummary() : '';

      return `
        <form data-modal-form="session" class="modal-sticky-form" data-session-modal-kind="free">
          <div class="modal-header modal-sticky-header">
            <h2 id="janbo-modal-title" class="modal-title">新規対局</h2>
            <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
          </div>
          <div class="modal-scroll-body">
            <div class="field">
              <span class="field-label">対局形式</span>
              <div class="input-mode-choice-row input-mode-choice-row-3" role="group" aria-label="対局形式" data-session-game-format-group>
                ${[...GameFormat]
                  .map((fmt) => {
                    const code = fmt.code();
                    return `<button
                      type="button"
                      class="btn input-mode-choice-btn"
                      data-action="select-session-game-format"
                      data-game-format="${code}"
                      aria-pressed="false"
                      ${busyAttr}
                    >${this.escapeHtml(fmt.label())}</button>`;
                  })
                  .join('')}
                <button
                  type="button"
                  class="btn input-mode-choice-btn"
                  data-action="select-session-game-format"
                  data-game-format="FREE"
                  aria-pressed="true"
                  ${busyAttr}
                >フリー</button>
              </div>
            </div>
            <div class="field">
              <label for="session-date-input" class="field-label">対局日</label>
              <input id="session-date-input" name="date" type="date" value="${this.escapeHtml(modal.date)}" required${busyAttr ? ` ${busyAttr}` : ''} />
            </div>
            <div class="field" data-session-free-rule-field>
              <label for="session-free-rule-input" class="field-label">フリー用ルール</label>
              <select id="session-free-rule-input" name="freeRuleId" data-action="change-session-free-rule" ${busyAttr}>${freeRuleOptions}</select>
              <div class="session-rule-summary" data-session-free-rule-summary><span class="muted num">${this.escapeHtml(freeRuleSummaryText)}</span></div>
            </div>
            <div class="field">
              <label for="session-memo-input" class="field-label">メモ</label>
              <input id="session-memo-input" name="memo" type="text" placeholder="メモ（任意）" value="${this.escapeHtml(modal.memo)}"${busyAttr ? ` ${busyAttr}` : ''} />
            </div>
          </div>
          <div class="modal-footer modal-sticky-footer">
            <button type="button" class="btn" data-action="close-modal" ${busyAttr}>キャンセル</button>
            <button type="submit" class="btn btn-primary modal-footer-submit" ${busyAttr}>対局を作成</button>
          </div>
        </form>
      `;
    }

    const gameFormat = GameFormat.of(modal.gameFormat);
    const inputMode = modal.inputMode;
    if (inputMode !== 'raw' && inputMode !== 'point') {
      throw new Error(`未定義の入力方式である: ${String(inputMode)}`);
    }
    const modeOrFormatLocked = Boolean(modal.gameFormatLocked || modal.inputModeLocked);
    const inputModeAttrParts = [];
    if (modeOrFormatLocked || this.#isSubmitting) {
      inputModeAttrParts.push('disabled');
    }
    if (modeOrFormatLocked) {
      inputModeAttrParts.push('aria-disabled="true"');
    }
    if (this.#isSubmitting) {
      inputModeAttrParts.push('aria-busy="true"');
    }
    const inputModeDisabledAttr = inputModeAttrParts.join(' ');
    const lockDisabledAttr = inputModeDisabledAttr;

    const ruleOptions = [...this.#store.rules().filterByFormat(gameFormat)]
      .map(
        (r) =>
          `<option value="${this.escapeHtml(r.id())}" ${r.id() === modal.ruleId ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
      )
      .join('');

    const ruleFieldHtml =
      inputMode === 'raw'
        ? `
          <div class="field" data-session-rule-field>
            <label for="session-rule-input" class="field-label">計算ルール</label>
            <div class="session-rule-row">
              <select id="session-rule-input" name="ruleId" data-action="change-session-rule" ${busyAttr}>${ruleOptions}</select>
              <button type="button" class="btn session-rule-adjust-btn" data-action="open-session-rule-adjust" ${busyAttr}>ルール調整</button>
            </div>
            <div class="session-rule-summary" data-session-rule-summary>${this.renderSessionRuleSummaryHtml(modal)}</div>
          </div>
        `
        : '';

    const lockNoteHtml = modeOrFormatLocked
      ? '<p class="field-hint muted" data-input-mode-lock-note>半荘が登録されているため対局形式・入力方式は変更できません</p>'
      : '';

    const freeChoiceBtnHtml = !isEdit
      ? `<button
          type="button"
          class="btn input-mode-choice-btn"
          data-action="select-session-game-format"
          data-game-format="FREE"
          aria-pressed="false"
          ${busyAttr}
        >フリー</button>`
      : '';

    return `
      <form data-modal-form="session" class="modal-sticky-form" data-session-modal-kind="set">
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">${isEdit ? '対局設定' : '新規対局'}</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        <div class="modal-scroll-body">
          <div class="field">
            <span class="field-label">対局形式</span>
            <div class="input-mode-choice-row${!isEdit ? ' input-mode-choice-row-3' : ''}" role="group" aria-label="対局形式" data-session-game-format-group>
              ${[...GameFormat]
                .map((fmt) => {
                  const code = fmt.code();
                  return `<button
                    type="button"
                    class="btn input-mode-choice-btn"
                    data-action="select-session-game-format"
                    data-game-format="${code}"
                    aria-pressed="${gameFormat.equals(fmt) ? 'true' : 'false'}"
                    ${lockDisabledAttr}
                  >${this.escapeHtml(fmt.label())}</button>`;
                })
                .join('')}
              ${freeChoiceBtnHtml}
            </div>
          </div>
          <div class="field">
            <span class="field-label">入力方式</span>
            <div class="input-mode-choice-row" role="group" aria-label="入力方式" data-session-input-mode-group>
              <button
                type="button"
                class="btn input-mode-choice-btn"
                data-action="select-session-input-mode"
                data-input-mode="raw"
                aria-pressed="${inputMode === 'raw' ? 'true' : 'false'}"${inputModeDisabledAttr ? ` ${inputModeDisabledAttr}` : ''}
              >素点入力</button>
              <button
                type="button"
                class="btn input-mode-choice-btn"
                data-action="select-session-input-mode"
                data-input-mode="point"
                aria-pressed="${inputMode === 'point' ? 'true' : 'false'}"${inputModeDisabledAttr ? ` ${inputModeDisabledAttr}` : ''}
              >ポイント入力</button>
            </div>
            ${lockNoteHtml}
          </div>
          <div class="field">
            <label for="session-date-input" class="field-label">対局日</label>
            <input id="session-date-input" name="date" type="date" value="${this.escapeHtml(modal.date)}" required${busyAttr ? ` ${busyAttr}` : ''} />
          </div>
          ${ruleFieldHtml}
          <div class="field">
            <div class="session-member-head-row">
              <span class="field-label" data-session-selected-count>参加メンバー（${modal.playerIds.length}人）</span>
              <button type="button" class="btn flat-row-btn" data-action="open-session-member-picker" ${busyAttr}>変更・追加</button>
            </div>
            <div class="member-picker-selected" data-session-selected-list>
              ${this.renderSessionSelectedMembersHtml(modal)}
            </div>
          </div>
          <div class="field">
            <label for="session-memo-input" class="field-label">メモ</label>
            <input id="session-memo-input" name="memo" type="text" placeholder="メモ（任意）" value="${this.escapeHtml(modal.memo)}"${busyAttr ? ` ${busyAttr}` : ''} />
          </div>
          ${
            isEdit &&
            this.isCloudSyncActive() &&
            this.#cloudClient.sessionMeta(modal.sessionId) !== null
              ? `
                <div class="session-cloud-actions-row" data-session-cloud-actions>
                  <button type="button" class="btn" data-action="open-public-share-modal" data-session-id="${this.escapeHtml(modal.sessionId)}" ${busyAttr}>閲覧・参加用URL（QR）</button>
                  <button type="button" class="btn" data-action="manual-resync-session" data-session-id="${this.escapeHtml(modal.sessionId)}" ${this.#isSubmitting || this.#pendingMutationQueue.isFlushing() ? 'disabled aria-busy="true"' : ''}>再同期</button>
                </div>
              `
              : ''
          }
          ${
            isEdit
              ? `
                <div class="session-export-row">
                  <button type="button" class="btn" data-action="export-session-json" data-session-id="${this.escapeHtml(modal.sessionId)}" ${busyAttr}>この対局データを出力</button>
                </div>
              `
              : ''
          }
        </div>
        <div class="modal-footer modal-sticky-footer">
          ${isEdit ? `<button type="button" class="btn btn-danger modal-footer-danger" data-action="confirm-delete-session" data-session-id="${this.escapeHtml(modal.sessionId)}" ${busyAttr}>対局を削除</button>` : ''}
          <button type="button" class="btn" data-action="close-modal" ${busyAttr}>キャンセル</button>
          <button type="submit" class="btn btn-primary${isEdit ? '' : ' modal-footer-submit'}" ${busyAttr}>${isEdit ? '保存' : '対局を作成'}</button>
        </div>
      </form>
    `;
  }

  /**
   * フリー対局の対局設定モーダル内部HTMLを組み立てる（`RULE-FREE-003`・`RULE-FREE-008`・`RULE-FREE-009`）。
   * 対局日・ルール変更（半荘1件以上時は卓人数が異なるルールを非活性＋理由1行表示）・ゲーム代単価・トップ賞単価・メモ・単一フリー対局JSON出力・削除・ログイン時手動再同期を備え、共有URL欄・参加メンバー欄は非表示とする。
   * @param {object} modal フリー対局設定モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderFreeSessionEditModalContent(modal) {
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const tableSizeLocked = Boolean(modal.tableSizeLocked);
    const hasSelectedInCatalog = this.#store.freeRules().has(modal.freeRuleId);
    const freeRuleOptions = [
      ...(hasSelectedInCatalog
        ? []
        : [
            `<option value="${this.escapeHtml(modal.freeRuleId)}" selected>${this.escapeHtml(modal.appliedRuleName)}（現在の設定）</option>`,
          ]),
      ...[...this.#store.freeRules()].map((r) => {
        const incompatible = tableSizeLocked && r.tablePlayerCount() !== modal.tablePlayerCount;
        return `<option value="${this.escapeHtml(r.id())}" ${r.id() === modal.freeRuleId ? 'selected' : ''} ${incompatible ? 'disabled' : ''}>${this.escapeHtml(r.name())}（${r.tablePlayerCount()}人）</option>`;
      }),
    ].join('');

    const lockNoteHtml = tableSizeLocked
      ? '<p class="field-hint muted" data-free-rule-lock-note>半荘が登録されているため卓人数が異なるルールへは変更できません</p>'
      : '';

    const cloudResyncRowHtml =
      this.isCloudSyncActive() && this.#cloudClient.freeSessionMeta(modal.freeSessionId) !== null
        ? `
          <div class="session-cloud-actions-row" data-free-session-cloud-actions>
            <button type="button" class="btn" data-action="manual-resync-free-session" data-free-session-id="${this.escapeHtml(modal.freeSessionId)}" ${this.#isSubmitting || this.#pendingMutationQueue.isFlushing() ? 'disabled aria-busy="true"' : ''}>再同期</button>
          </div>
        `
        : '';

    return `
      <form data-modal-form="free-session-edit" class="modal-sticky-form" data-free-session-edit-form>
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">対局設定</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        <div class="modal-scroll-body">
          <div class="field">
            <label for="free-session-date-input" class="field-label">対局日</label>
            <input id="free-session-date-input" name="date" type="date" value="${this.escapeHtml(modal.date)}" required${busyAttr ? ` ${busyAttr}` : ''} />
          </div>
          <div class="field">
            <label for="free-session-rule-input" class="field-label">フリー用ルール</label>
            <select id="free-session-rule-input" name="freeRuleId" data-action="change-free-session-edit-rule" ${busyAttr}>${freeRuleOptions}</select>
            ${lockNoteHtml}
          </div>
          <div class="form-grid form-grid-2">
            <div class="field">
              <label for="free-session-game-fee-input" class="field-label">ゲーム代単価 (P/半荘)</label>
              <input id="free-session-game-fee-input" name="gameFee" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${this.escapeHtml(modal.gameFee)}" required${busyAttr ? ` ${busyAttr}` : ''} />
            </div>
            <div class="field">
              <label for="free-session-top-prize-fee-input" class="field-label">トップ賞単価 (P/回)</label>
              <input id="free-session-top-prize-fee-input" name="topPrizeFee" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${this.escapeHtml(modal.topPrizeFee)}" required${busyAttr ? ` ${busyAttr}` : ''} />
            </div>
          </div>
          <div class="field">
            <label for="free-session-memo-input" class="field-label">メモ</label>
            <input id="free-session-memo-input" name="memo" type="text" placeholder="メモ（任意）" value="${this.escapeHtml(modal.memo)}"${busyAttr ? ` ${busyAttr}` : ''} />
          </div>
          ${cloudResyncRowHtml}
          <div class="session-export-row">
            <button type="button" class="btn" data-action="export-free-session-json" data-free-session-id="${this.escapeHtml(modal.freeSessionId)}" ${busyAttr}>この対局データを出力</button>
          </div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          <button type="button" class="btn btn-danger modal-footer-danger" data-action="confirm-delete-free-session" data-free-session-id="${this.escapeHtml(modal.freeSessionId)}" ${busyAttr}>対局を削除</button>
          <button type="button" class="btn" data-action="close-modal" ${busyAttr}>キャンセル</button>
          <button type="submit" class="btn btn-primary" ${busyAttr}>保存</button>
        </div>
      </form>
    `;
  }

  /**
   * 対局別ルール調整サブモーダル（焼き鳥設定・飛び賞・同点処理・何点まで使うか［端数の計算単位］）の内部HTMLを組み立てる。
   * 計算ルール台帳へ新規ルールを増やさず、対象対局専用の調整値のみを設定して親モーダルへ反映する。
   * @param {{ parentSessionModal: object, baseRuleId: string, draft: object }} modal ルール調整サブモーダル状態
   * @returns {string} サブモーダル内部HTML
   */
  renderSessionRuleAdjustModalContent(modal) {
    const baseRule = this.#store.rules().getById(modal.baseRuleId);
    const d = modal.draft;
    const yakiNum = Number(d.yakitoriPenalty);
    const tobiNum = Number(d.tobiBonus);
    const roundingUnits = [
      { value: 100, label: '100点まで（丸めなし）' },
      { value: 500, label: '500点単位' },
      { value: 1000, label: '1,000点単位' },
      { value: 5000, label: '5,000点単位' },
      { value: 10000, label: '10,000点単位' },
    ];
    const roundingMethods = [
      { value: 'goshya', label: '五捨六入' },
      { value: 'round', label: '四捨五入' },
      { value: 'floor', label: '切り捨て' },
      { value: 'ceil', label: '切り上げ' },
    ];

    return `
      <form data-modal-form="session-rule-adjust" class="modal-sticky-form">
        <div class="modal-header modal-sticky-header">
          <div class="modal-title-group">
            <h2 id="janbo-modal-title" class="modal-title">ルール調整</h2>
            <span class="modal-subtitle muted ellipsis-text">${this.escapeHtml(baseRule.name())}</span>
          </div>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="戻る">✕</button>
        </div>
        <div class="modal-scroll-body">
          <div class="field" data-rule-adjust-group="yakitori">
            <span class="field-label">焼き鳥設定</span>
            <div class="adjust-choice-row" role="group" aria-label="焼き鳥設定">
              <button type="button" class="btn adjust-choice-btn" data-action="set-adjust-yakitori" data-yakitori-preset="off" aria-pressed="${!d.yakitoriEnabled ? 'true' : 'false'}">なし</button>
              <button type="button" class="btn adjust-choice-btn" data-action="set-adjust-yakitori" data-yakitori-preset="10" aria-pressed="${d.yakitoriEnabled && yakiNum === 10 ? 'true' : 'false'}">あり (10pt)</button>
              <button type="button" class="btn adjust-choice-btn" data-action="set-adjust-yakitori" data-yakitori-preset="20" aria-pressed="${d.yakitoriEnabled && yakiNum === 20 ? 'true' : 'false'}">あり (20pt)</button>
            </div>
            ${
              d.yakitoriEnabled
                ? `
                  <div class="form-grid form-grid-2 adjust-detail-row">
                    <div class="field">
                      <label for="adjust-yakitori-penalty" class="field-label">ペナルティ (pt)</label>
                      <input id="adjust-yakitori-penalty" name="yakitoriPenalty" type="number" min="0" step="0.1" class="num" value="${this.escapeHtml(d.yakitoriPenalty)}" required />
                    </div>
                    <div class="field">
                      <label for="adjust-yakitori-mode" class="field-label">分配方式</label>
                      <select id="adjust-yakitori-mode" name="yakitoriMode">
                        <option value="top" ${d.yakitoriMode === 'top' ? 'selected' : ''}>トップ総取り</option>
                        <option value="split" ${d.yakitoriMode === 'split' ? 'selected' : ''}>非焼き鳥山分け</option>
                      </select>
                    </div>
                  </div>
                `
                : ''
            }
          </div>
          <div class="field" data-rule-adjust-group="tobi">
            <span class="field-label">飛び賞</span>
            <div class="adjust-choice-row" role="group" aria-label="飛び賞">
              <button type="button" class="btn adjust-choice-btn" data-action="set-adjust-tobi" data-tobi-preset="off" aria-pressed="${!d.tobiEnabled ? 'true' : 'false'}">なし</button>
              <button type="button" class="btn adjust-choice-btn" data-action="set-adjust-tobi" data-tobi-preset="10" aria-pressed="${d.tobiEnabled && tobiNum === 10 ? 'true' : 'false'}">あり (10pt)</button>
              <button type="button" class="btn adjust-choice-btn" data-action="set-adjust-tobi" data-tobi-preset="20" aria-pressed="${d.tobiEnabled && tobiNum === 20 ? 'true' : 'false'}">あり (20pt)</button>
            </div>
            ${
              d.tobiEnabled
                ? `
                  <div class="form-grid form-grid-2 adjust-detail-row">
                    <div class="field">
                      <label for="adjust-tobi-bonus" class="field-label">トビ賞 (pt)</label>
                      <input id="adjust-tobi-bonus" name="tobiBonus" type="number" min="0" step="0.1" class="num" value="${this.escapeHtml(d.tobiBonus)}" required />
                    </div>
                    <div class="field">
                      <label for="adjust-hakoshita" class="field-label">箱下清算</label>
                      <select id="adjust-hakoshita" name="hakoshita">
                        <option value="true" ${d.hakoshita ? 'selected' : ''}>箱下あり</option>
                        <option value="false" ${!d.hakoshita ? 'selected' : ''}>箱下なし（0点止め）</option>
                      </select>
                    </div>
                  </div>
                `
                : ''
            }
          </div>
          <div class="field" data-rule-adjust-group="tie">
            <span class="field-label">同点処理</span>
            <div class="adjust-choice-row adjust-choice-row-2" role="group" aria-label="同点処理">
              <button type="button" class="btn adjust-choice-btn" data-action="set-adjust-tie" data-tie-rule="seat" aria-pressed="${d.tieRule === 'seat' ? 'true' : 'false'}">席順優先</button>
              <button type="button" class="btn adjust-choice-btn" data-action="set-adjust-tie" data-tie-rule="split" aria-pressed="${d.tieRule === 'split' ? 'true' : 'false'}">同点折半</button>
            </div>
          </div>
          <div class="field" data-rule-adjust-group="rounding">
            <span class="field-label">何点まで使うか（端数の計算単位）</span>
            <div class="adjust-choice-wrap" role="group" aria-label="端数の計算単位">
              ${roundingUnits
                .map(
                  (u) =>
                    `<button type="button" class="btn adjust-choice-btn" data-action="set-adjust-rounding-unit" data-rounding-unit="${u.value}" aria-pressed="${Number(d.roundingUnit) === u.value ? 'true' : 'false'}">${u.label}</button>`
                )
                .join('')}
            </div>
            ${
              Number(d.roundingUnit) !== 100
                ? `
                  <div class="field adjust-detail-row">
                    <span class="field-label">端数丸め方式</span>
                    <div class="adjust-choice-row adjust-choice-row-2" role="group" aria-label="端数丸め方式">
                      ${roundingMethods
                        .map(
                          (m) =>
                            `<button type="button" class="btn adjust-choice-btn" data-action="set-adjust-rounding-method" data-rounding-method="${m.value}" aria-pressed="${d.roundingMethod === m.value ? 'true' : 'false'}">${m.label}</button>`
                        )
                        .join('')}
                    </div>
                  </div>
                `
                : ''
            }
          </div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          <button type="button" class="btn modal-footer-danger" data-action="reset-rule-adjust">初期値に戻す</button>
          <button type="button" class="btn" data-action="close-modal">キャンセル</button>
          <button type="submit" class="btn btn-primary">適用</button>
        </div>
      </form>
    `;
  }

  /**
   * 参加メンバー選択・新規登録サブモーダルの内部HTMLを組み立てる。
   * 選択済みメンバー固定表示・検索と未登録名の1タップ新規登録・直近参加メンバー優先候補を備え、下部固定の決定ボタンで親の対局設定モーダルへ戻る。
   * @param {{ parentSessionModal: object, playerIds: string[], memberQuery: string }} modal 参加メンバー選択モーダル状態
   * @returns {string} サブモーダル内部HTML
   */
  renderSessionMemberPickerModalContent(modal) {
    const memberQuery = modal.memberQuery ?? '';
    return `
      <div class="modal-sticky-form">
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">参加メンバー選択</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="戻る">✕</button>
        </div>
        <div class="modal-scroll-body">
          <div class="field">
            <span class="field-label" data-session-selected-count>参加メンバー（${modal.playerIds.length}人）</span>
            <div class="member-picker-selected" data-session-selected-list>
              ${this.renderSessionSelectedMembersHtml(modal)}
            </div>
          </div>
          <div class="field">
            <label for="session-member-search" class="field-label">名前で検索・新規追加</label>
            <div class="member-picker-search-row">
              <input
                id="session-member-search"
                type="search"
                data-session-member-search
                value="${this.escapeHtml(memberQuery)}"
                placeholder="名前を入力（未登録ならその場で追加）"
                maxlength="16"
                autocomplete="off"
              />
              <button type="button" class="btn" data-action="clear-session-member-search" ${memberQuery.trim().length === 0 ? 'disabled' : ''}>クリア</button>
            </div>
          </div>
          <div data-session-quick-add-area>
            ${this.renderSessionQuickAddFromSearchHtml(modal)}
          </div>
          <div class="member-picker-candidates" data-session-candidate-area>
            ${this.renderSessionCandidateAreaHtml(modal)}
          </div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          <button type="button" class="btn" data-action="close-modal">キャンセル</button>
          <button type="button" class="btn btn-primary modal-footer-submit" data-action="apply-session-member-picker" data-picker-apply-btn>決定（${modal.playerIds.length}人）</button>
        </div>
      </div>
    `;
  }

  /**
   * 対局一覧画面（`00500`）のフィルターモーダル内部HTMLを組み立てる。
   * メンバー名検索・日付（期間5区分と期間指定時の開始日／終了日）・計算ルール（特定ルールおよびポイント入力）を固定フッター構成で設定する。
   * @param {{ draft: { memberQuery: string, period: string, startDate: string, endDate: string, ruleId: string } }} modal フィルターモーダル状態
   * @returns {string} フィルターモーダル内部HTML
   */
  renderSessionListFilterModalContent(modal) {
    const d = modal.draft;
    const selectedFormat = d.gameFormat ?? 'all';
    const periods = [
      { id: 'all', label: 'すべて' },
      { id: 'thisMonth', label: '今月' },
      { id: 'lastMonth', label: '先月' },
      { id: 'thisYear', label: '今年' },
      { id: 'custom', label: '期間指定' },
    ];
    const formatOptions = [
      { id: 'all', label: 'すべて' },
      ...[...GameFormat].map((fmt) => ({ id: fmt.code(), label: fmt.label() })),
      { id: 'FREE', label: 'フリー' },
    ];
    let ruleOptionsHtml;
    if (selectedFormat === 'FREE') {
      ruleOptionsHtml = [
        `<option value="" ${d.ruleId === '' ? 'selected' : ''}>すべてのルール</option>`,
        ...[...this.#store.freeRules()].map(
          (r) =>
            `<option value="${this.escapeHtml(r.id())}" ${d.ruleId === r.id() ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
        ),
      ].join('');
    } else if (selectedFormat === 'all') {
      ruleOptionsHtml = [
        `<option value="" ${d.ruleId === '' ? 'selected' : ''}>すべてのルール</option>`,
        ...[...this.#store.rules()].map(
          (r) =>
            `<option value="${this.escapeHtml(r.id())}" ${d.ruleId === r.id() ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
        ),
        `<option value="${GameSession.POINT_INPUT_FILTER_ID}" ${d.ruleId === GameSession.POINT_INPUT_FILTER_ID ? 'selected' : ''}>ポイント入力</option>`,
        ...[...this.#store.freeRules()].map(
          (r) =>
            `<option value="${this.escapeHtml(r.id())}" ${d.ruleId === r.id() ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
        ),
      ].join('');
    } else {
      const visibleRules = this.#store.rules().filterByFormat(selectedFormat);
      ruleOptionsHtml = [
        `<option value="" ${d.ruleId === '' ? 'selected' : ''}>すべてのルール</option>`,
        ...[...visibleRules].map(
          (r) =>
            `<option value="${this.escapeHtml(r.id())}" ${d.ruleId === r.id() ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
        ),
        `<option value="${GameSession.POINT_INPUT_FILTER_ID}" ${d.ruleId === GameSession.POINT_INPUT_FILTER_ID ? 'selected' : ''}>ポイント入力</option>`,
      ].join('');
    }

    const customDatesHtml =
      d.period === 'custom'
        ? `
          <div class="form-grid form-grid-2" data-filter-modal-custom-dates>
            <div class="field">
              <label for="session-filter-start-date" class="field-label">開始日</label>
              <input
                id="session-filter-start-date"
                name="startDate"
                type="date"
                value="${this.escapeHtml(d.startDate)}"
              />
            </div>
            <div class="field">
              <label for="session-filter-end-date" class="field-label">終了日</label>
              <input
                id="session-filter-end-date"
                name="endDate"
                type="date"
                value="${this.escapeHtml(d.endDate)}"
              />
            </div>
          </div>
        `
        : '';

    return `
      <form data-modal-form="session-list-filter" class="modal-sticky-form">
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">フィルター</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <div class="modal-scroll-body">
          <div class="field">
            <label for="session-filter-member-input" class="field-label">メンバーで検索</label>
            <input
              id="session-filter-member-input"
              name="memberQuery"
              type="search"
              value="${this.escapeHtml(d.memberQuery)}"
              placeholder="名前を入力（空白区切りで複数指定）"
              autocomplete="off"
            />
          </div>
          <div class="field">
            <label for="session-filter-period-input" class="field-label">日付</label>
            <select id="session-filter-period-input" name="period" data-action="change-filter-modal-period">
              ${periods
                .map(
                  (p) =>
                    `<option value="${p.id}" ${d.period === p.id ? 'selected' : ''}>${p.label}</option>`
                )
                .join('')}
            </select>
          </div>
          ${customDatesHtml}
          <div class="field">
            <label for="session-filter-game-format-input" class="field-label">対局形式</label>
            <select id="session-filter-game-format-input" name="gameFormat" data-action="change-filter-modal-game-format">
              ${formatOptions
                .map(
                  (opt) =>
                    `<option value="${opt.id}" ${selectedFormat === opt.id ? 'selected' : ''}>${this.escapeHtml(opt.label)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="session-filter-rule-input" class="field-label">計算ルール</label>
            <select id="session-filter-rule-input" name="ruleId">${ruleOptionsHtml}</select>
          </div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          <button type="button" class="btn modal-footer-danger" data-action="reset-session-list-filter-modal">リセット</button>
          <button type="button" class="btn" data-action="close-modal">キャンセル</button>
          <button type="submit" class="btn btn-primary">適用</button>
        </div>
      </form>
    `;
  }

  /**
   * 通算成績画面（`00600`）および対戦相手別成績画面（`00700`）共通の `フィルター` モーダル内部HTMLを組み立てる。
   * 期間5区分・計算ルール・同卓参加メンバー検索選択をヘッダーおよび下部 `適用` ボタン固定のモーダルで提供する。
   * @param {{ draft: object, errorMessage: string|null }} modal 共通フィルターモーダル状態
   * @returns {string} 共通フィルターモーダル内部HTML
   */
  renderStatsFilterModalContent(modal) {
    const d = modal.draft;
    const isFreeStats = this.#statsGameFormat === 'FREE';
    const periods = [
      { id: 'all', label: '全期間' },
      { id: 'thisMonth', label: '今月' },
      { id: 'lastMonth', label: '先月' },
      { id: 'thisYear', label: '今年' },
      { id: 'custom', label: '期間指定' },
    ];
    let ruleOptionsHtml;
    if (isFreeStats) {
      const freeRulesForSize = this.#store
        .freeRules()
        .filterByTablePlayerCount(this.#statsFreeTableSize);
      ruleOptionsHtml = [
        `<option value="" ${d.ruleId === '' ? 'selected' : ''}>すべてのルール</option>`,
        ...[...freeRulesForSize].map(
          (r) =>
            `<option value="${this.escapeHtml(r.id())}" ${d.ruleId === r.id() ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
        ),
      ].join('');
    } else {
      const activeFormat = GameFormat.of(this.#statsGameFormat);
      ruleOptionsHtml = [
        `<option value="" ${d.ruleId === '' ? 'selected' : ''}>すべてのルール</option>`,
        ...[...this.#store.rules().filterByFormat(activeFormat)].map(
          (r) =>
            `<option value="${this.escapeHtml(r.id())}" ${d.ruleId === r.id() ? 'selected' : ''}>${this.escapeHtml(r.name())}</option>`
        ),
        `<option value="${GameSession.POINT_INPUT_FILTER_ID}" ${d.ruleId === GameSession.POINT_INPUT_FILTER_ID ? 'selected' : ''}>ポイント入力</option>`,
      ].join('');
    }

    const customDatesHtml =
      d.period === 'custom'
        ? `
          <div class="form-grid form-grid-2" data-stats-custom-dates>
            <div class="field">
              <label for="stats-filter-start-date" class="field-label">開始日</label>
              <input
                id="stats-filter-start-date"
                name="startDate"
                type="date"
                value="${this.escapeHtml(d.startDate)}"
              />
            </div>
            <div class="field">
              <label for="stats-filter-end-date" class="field-label">終了日</label>
              <input
                id="stats-filter-end-date"
                name="endDate"
                type="date"
                value="${this.escapeHtml(d.endDate)}"
              />
            </div>
          </div>
        `
        : '';

    const selectedCountLabel =
      d.participantIds.length > 0
        ? `同卓参加メンバー（${d.participantIds.length}人指定）`
        : '同卓参加メンバー';

    const memberSectionHtml = isFreeStats
      ? ''
      : `
          <div class="stats-filter-member-box">
            <span class="field-label" data-stats-selected-count>${this.escapeHtml(selectedCountLabel)}</span>
            <div data-stats-selected-list>${this.renderStatsSelectedMembersHtml(d.participantIds)}</div>
            <div class="field">
              <label for="stats-member-search" class="field-label">同卓メンバー検索</label>
              <div class="member-picker-search-row">
                <input
                  id="stats-member-search"
                  name="memberQuery"
                  type="search"
                  data-stats-member-search
                  value="${this.escapeHtml(d.memberQuery)}"
                  placeholder="名前で検索"
                  autocomplete="off"
                />
                <button
                  type="button"
                  class="btn"
                  data-action="clear-stats-member-search"
                  ${d.memberQuery.trim().length === 0 ? 'disabled' : ''}
                >クリア</button>
              </div>
            </div>
            <div data-stats-candidate-area>${this.renderStatsCandidateAreaHtml(d)}</div>
          </div>
        `;

    const errorHtml = modal.errorMessage
      ? `<div class="banner banner-error" role="alert" data-stats-filter-error><span>${this.escapeHtml(modal.errorMessage)}</span></div>`
      : '';

    return `
      <form data-modal-form="stats-filter" class="modal-sticky-form">
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">フィルター</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <div class="modal-scroll-body">
          ${errorHtml}
          <div class="field">
            <label for="stats-filter-period" class="field-label">期間</label>
            <select id="stats-filter-period" name="period">
              ${periods
                .map(
                  (p) =>
                    `<option value="${p.id}" ${d.period === p.id ? 'selected' : ''}>${p.label}</option>`
                )
                .join('')}
            </select>
          </div>
          ${customDatesHtml}
          <div class="field">
            <label for="stats-filter-rule" class="field-label">${isFreeStats ? 'フリー用ルール' : '計算ルール'}</label>
            <select id="stats-filter-rule" name="ruleId">${ruleOptionsHtml}</select>
          </div>
          ${memberSectionHtml}
        </div>
        <div class="modal-footer modal-sticky-footer">
          <button type="button" class="btn modal-footer-danger" data-action="reset-stats-filter-modal">リセット</button>
          <button type="button" class="btn" data-action="close-modal">キャンセル</button>
          <button type="submit" class="btn btn-primary">適用</button>
        </div>
      </form>
    `;
  }

  /**
   * 対局JSONインポートの確認モーダル内部HTMLを組み立てる。
   * 対象対局の概要・既存プレイヤー紐付け一覧・新規追加プレイヤー一覧・計算ルール解決内訳を表示し、同一対局ID重複時は上書きまたは別対局追加の選択ボタンを提供する。
   * @param {{ fileName: string, jsonText: string, plan: import('../domain/SessionImportPlan.js').SessionImportPlan }} modal 対局インポート確認モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderSessionImportModalContent(modal) {
    const plan = modal.plan;
    const submitBusyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const matchedNames = [...plan.matchedPlayerNamesIterable()];
    const newNames = [...plan.newPlayerNamesIterable()];
    const modeLabel =
      plan.inputMode() === 'point'
        ? 'ポイント入力'
        : plan.ruleAction() === 'new'
          ? `${plan.resolvedRuleName()}（新規カスタムルールを追加）`
          : `${plan.resolvedRuleName()}（既存ルールを使用）`;

    const conflictBannerHtml = plan.hasSessionIdConflict()
      ? `
        <div class="banner banner-warning" role="alert" data-session-import-conflict>
          <div>
            <strong>同一対局IDが既に存在します:</strong> ${this.escapeHtml(plan.existingConflictSessionDate())}（${plan.existingConflictGameCount()}半荘）を上書きするか、別対局として追加するかを選択してください。
          </div>
        </div>
      `
      : '';

    const memoRowHtml =
      plan.memo().trim().length > 0
        ? `
          <div class="import-summary-row">
            <span class="import-summary-label">メモ</span>
            <span class="import-summary-value">${this.escapeHtml(plan.memo())}</span>
          </div>
        `
        : '';

    const footerButtonsHtml = plan.hasSessionIdConflict()
      ? `
        <button type="button" class="btn" data-action="close-modal">キャンセル</button>
        <button type="button" class="btn" data-action="confirm-session-import" data-conflict-mode="duplicate" ${submitBusyAttr}>別対局として追加</button>
        <button type="button" class="btn btn-danger" data-action="confirm-session-import" data-conflict-mode="overwrite" ${submitBusyAttr}>既存対局を上書き</button>
      `
      : `
        <button type="button" class="btn" data-action="close-modal">キャンセル</button>
        <button type="button" class="btn btn-primary" data-action="confirm-session-import" data-conflict-mode="add" ${submitBusyAttr}>インポートする</button>
      `;

    return `
      <div class="modal-sticky-form">
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">対局JSONをインポート</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <div class="modal-scroll-body">
          <p class="modal-message">ファイル「${this.escapeHtml(modal.fileName)}」の内容を確認のうえ取り込みます。</p>
          ${conflictBannerHtml}
          <div class="import-summary-list" data-session-import-summary>
            <div class="import-summary-row">
              <span class="import-summary-label">対局日 / 半荘数</span>
              <span class="import-summary-value num">${this.escapeHtml(plan.date())} / ${plan.gameCount()}半荘</span>
            </div>
            <div class="import-summary-row">
              <span class="import-summary-label">入力方式・ルール</span>
              <span class="import-summary-value" data-session-import-rule>${this.escapeHtml(modeLabel)}</span>
            </div>
            ${memoRowHtml}
            <div class="import-summary-row">
              <span class="import-summary-label">既存プレイヤーへ紐付け</span>
              <span class="import-summary-value" data-session-import-matched-players>${matchedNames.length > 0 ? this.escapeHtml(`${matchedNames.join('、')}（${matchedNames.length}人）`) : 'なし'}</span>
            </div>
            <div class="import-summary-row">
              <span class="import-summary-label">新規追加するプレイヤー</span>
              <span class="import-summary-value" data-session-import-new-players>${newNames.length > 0 ? this.escapeHtml(`${newNames.join('、')}（${newNames.length}人）`) : 'なし'}</span>
            </div>
          </div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          ${footerButtonsHtml}
        </div>
      </div>
    `;
  }

  /**
   * 単一フリー対局JSONインポートの確認モーダル内部HTMLを組み立てる（`RULE-FREE-008`）。
   * 対象フリー対局の概要・フリー計算ルール解決内訳・同一ID衝突時の上書き／別対局追加選択を表示する。
   * @param {{ fileName: string, jsonText: string, plan: import('../domain/FreeSessionImportPlan.js').FreeSessionImportPlan }} modal フリー対局インポート確認モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderFreeSessionImportModalContent(modal) {
    const plan = modal.plan;
    const submitBusyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const ruleLabel =
      plan.ruleAction() === 'new'
        ? `${plan.resolvedRuleName()}（新規フリー用ルールを追加）`
        : `${plan.resolvedRuleName()}（既存ルールを使用）`;

    const conflictBannerHtml = plan.hasSessionIdConflict()
      ? `
        <div class="banner banner-warning" role="alert" data-free-session-import-conflict>
          <div>
            <strong>同一フリー対局IDが既に存在します:</strong> ${this.escapeHtml(plan.existingConflictSessionDate())}（${plan.existingConflictGameCount()}半荘）を上書きするか、別対局として追加するかを選択してください。
          </div>
        </div>
      `
      : '';

    const memoRowHtml =
      plan.memo().trim().length > 0
        ? `
          <div class="import-summary-row">
            <span class="import-summary-label">メモ</span>
            <span class="import-summary-value">${this.escapeHtml(plan.memo())}</span>
          </div>
        `
        : '';

    const footerButtonsHtml = plan.hasSessionIdConflict()
      ? `
        <button type="button" class="btn" data-action="close-modal">キャンセル</button>
        <button type="button" class="btn" data-action="confirm-free-session-import" data-conflict-mode="duplicate" ${submitBusyAttr}>別対局として追加</button>
        <button type="button" class="btn btn-danger" data-action="confirm-free-session-import" data-conflict-mode="overwrite" ${submitBusyAttr}>既存対局を上書き</button>
      `
      : `
        <button type="button" class="btn" data-action="close-modal">キャンセル</button>
        <button type="button" class="btn btn-primary" data-action="confirm-free-session-import" data-conflict-mode="add" ${submitBusyAttr}>インポートする</button>
      `;

    return `
      <div class="modal-sticky-form">
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">フリー対局JSONをインポート</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <div class="modal-scroll-body">
          <p class="modal-message">ファイル「${this.escapeHtml(modal.fileName)}」の内容を確認のうえ取り込みます。</p>
          ${conflictBannerHtml}
          <div class="import-summary-list" data-free-session-import-summary>
            <div class="import-summary-row">
              <span class="import-summary-label">対局日 / 半荘数</span>
              <span class="import-summary-value num">${this.escapeHtml(plan.date())} / ${plan.gameCount()}半荘</span>
            </div>
            <div class="import-summary-row">
              <span class="import-summary-label">形式・フリー用ルール</span>
              <span class="import-summary-value" data-free-session-import-rule>${plan.tablePlayerCount()}人フリー / ${this.escapeHtml(ruleLabel)}</span>
            </div>
            ${memoRowHtml}
          </div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          ${footerButtonsHtml}
        </div>
      </div>
    `;
  }

  /**
   * 全バックアップJSONの取込方式選択（既存データへマージ／上書き復元）および複数JSONファイル同時選択による一括マージの確認モーダル内部HTMLを組み立てる。
   * 選択中の衝突解決方式（`skip` / `overwrite` / `duplicate`）に応じて実取込対象の対局数・半荘数・プレイヤー紐付け／新規追加内訳・新規計算ルール内訳を即時連動表示する。
   * @param {{
   *   sourceKind: 'backup'|'files',
   *   fileNames: string[],
   *   jsonTexts: string[],
   *   plan: import('../domain/BatchSessionImportPlan.js').BatchSessionImportPlan,
   *   selectedConflictMode: 'add'|'skip'|'overwrite'|'duplicate'
   * }} modal 一括マージ確認モーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderBatchImportModalContent(modal) {
    const plan = modal.plan;
    const isBackup = modal.sourceKind === 'backup';
    const submitBusyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const conflictMode = plan.hasAnyConflict() ? modal.selectedConflictMode : 'add';
    const resolved = plan.canMerge() ? plan.resolveForMode(conflictMode) : null;

    const titleText = isBackup ? 'JSONバックアップをインポート' : '複数JSONをまとめてインポート';
    const leadMessage = isBackup
      ? `ファイル「${modal.fileNames[0]}」の検証に成功しました。既存データへマージするか、上書き復元するかを選択してください。`
      : `${modal.fileNames.length}件のファイルの検証に成功しました。内容を確認のうえ既存データへまとめてマージします。`;

    const emptySessionsBannerHtml =
      isBackup && !plan.canMerge()
        ? `
          <div class="banner banner-warning" role="alert" data-batch-import-empty-sessions>
            <span>マージ対象の対局が0件のため、上書き復元のみ実行できます。</span>
          </div>
        `
        : '';

    const conflictOptions = [
      { mode: 'skip', label: '重複をスキップ（既存を保持）' },
      { mode: 'overwrite', label: '重複対局を上書き' },
      { mode: 'duplicate', label: '別対局として追加' },
    ];
    const conflictSectionHtml = plan.hasAnyConflict()
      ? `
        <div class="banner banner-warning" role="alert" data-batch-import-conflict>
          <div>
            <strong>同一対局IDが ${plan.conflictSessionCount()}件 存在します:</strong> マージ時の重複対局の扱いを選択してください。
          </div>
        </div>
        <div class="import-conflict-options" role="radiogroup" aria-label="重複対局の扱い">
          ${conflictOptions
            .map((opt) => {
              const isSelected = conflictMode === opt.mode;
              return `
                <button
                  type="button"
                  role="radio"
                  aria-checked="${isSelected ? 'true' : 'false'}"
                  class="btn import-conflict-option${isSelected ? ' is-selected' : ''}"
                  data-action="select-batch-conflict-mode"
                  data-conflict-mode="${opt.mode}"
                  ${submitBusyAttr}
                >${this.escapeHtml(opt.label)}</button>
              `;
            })
            .join('')}
        </div>
      `
      : '';

    let countsText = '0対局 / 0半荘';
    if (resolved !== null) {
      countsText = `${resolved.targetSessionCount}対局 / ${resolved.targetGameCount}半荘`;
      if (plan.hasAnyConflict()) {
        if (resolved.conflictMode === 'skip') {
          countsText += `（重複 ${resolved.skippedCount}対局をスキップ）`;
        } else if (resolved.conflictMode === 'overwrite') {
          countsText += `（新規 ${resolved.addedCount}・上書き ${resolved.overwrittenCount}）`;
        } else if (resolved.conflictMode === 'duplicate') {
          countsText += `（新規 ${resolved.addedCount}・別対局追加 ${resolved.duplicatedCount}）`;
        }
      }
    }

    const matchedNames = resolved ? resolved.matchedPlayerNames : [];
    const newPlayerNames = resolved ? resolved.newPlayerSpecs.map((spec) => spec.name) : [];
    const newRuleNames = resolved
      ? [
          ...resolved.newRuleCandidates.map((rule) => rule.name()),
          ...(resolved.newFreeRuleCandidates ?? []).map((rule) => rule.name()),
        ]
      : [];

    const fileCountRowHtml = !isBackup
      ? `
        <div class="import-summary-row">
          <span class="import-summary-label">対象ファイル数</span>
          <span class="import-summary-value num" data-batch-import-file-count>${plan.fileCount()}件</span>
        </div>
      `
      : '';

    const footerButtonsHtml = isBackup
      ? `
        <button type="button" class="btn" data-action="close-modal">キャンセル</button>
        <button type="button" class="btn btn-danger" data-action="confirm-backup-overwrite" ${submitBusyAttr}>上書き復元する</button>
        <button type="button" class="btn btn-primary" data-action="confirm-batch-merge" ${!plan.canMerge() || this.#isSubmitting ? 'disabled' : ''} ${this.#isSubmitting ? 'aria-busy="true"' : ''}>既存データへマージ</button>
      `
      : `
        <button type="button" class="btn" data-action="close-modal">キャンセル</button>
        <button type="button" class="btn btn-primary" data-action="confirm-batch-merge" ${submitBusyAttr}>まとめてマージする</button>
      `;

    return `
      <div class="modal-sticky-form">
        <div class="modal-header modal-sticky-header">
          <h2 id="janbo-modal-title" class="modal-title">${this.escapeHtml(titleText)}</h2>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <div class="modal-scroll-body">
          <p class="modal-message">${this.escapeHtml(leadMessage)}</p>
          ${emptySessionsBannerHtml}
          ${conflictSectionHtml}
          <div class="import-summary-list" data-batch-import-summary>
            ${fileCountRowHtml}
            <div class="import-summary-row">
              <span class="import-summary-label">マージ対象対局 / 半荘数</span>
              <span class="import-summary-value num" data-batch-import-counts>${this.escapeHtml(countsText)}</span>
            </div>
            <div class="import-summary-row">
              <span class="import-summary-label">既存プレイヤーへ紐付け</span>
              <span class="import-summary-value" data-batch-import-matched-players>${matchedNames.length > 0 ? this.escapeHtml(`${matchedNames.join('、')}（${matchedNames.length}人）`) : 'なし'}</span>
            </div>
            <div class="import-summary-row">
              <span class="import-summary-label">新規追加するプレイヤー</span>
              <span class="import-summary-value" data-batch-import-new-players>${newPlayerNames.length > 0 ? this.escapeHtml(`${newPlayerNames.join('、')}（${newPlayerNames.length}人）`) : 'なし'}</span>
            </div>
            <div class="import-summary-row">
              <span class="import-summary-label">新規追加する計算ルール</span>
              <span class="import-summary-value" data-batch-import-new-rules>${newRuleNames.length > 0 ? this.escapeHtml(`${newRuleNames.join('、')}（${newRuleNames.length}件）`) : 'なし'}</span>
            </div>
          </div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          ${footerButtonsHtml}
        </div>
      </div>
    `;
  }

  /**
   * 計算ルール作成・複製・編集モーダルの内部HTMLを組み立てる。
   * 全モードでサンプル素点によるリアルタイム検算プレビュー領域を設け、編集モードで削除可能（未参照かつ最後の1件でない）なルールに限り削除ボタンを表示する。
   * @param {object} modal ルールモーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderRuleModalContent(modal) {
    const d = modal.data;
    const ruleFormat = GameFormat.of(d.gameFormat);
    const isThreePlayer = ruleFormat.isThreePlayer();
    const titleMap = {
      create: 'カスタム計算ルール作成',
      duplicate: '計算ルール複製',
      edit: '計算ルール編集',
    };
    const umaInputsHtml = isThreePlayer
      ? `
          <div class="field">
            <span class="field-label">ウマ（1位〜3位）</span>
            <div class="form-grid form-grid-3" data-rule-uma-grid="THREE_PLAYER">
              <input name="uma0" type="number" step="0.1" class="num" value="${d.uma[0]}" aria-label="1位ウマ" required />
              <input name="uma1" type="number" step="0.1" class="num" value="${d.uma[1]}" aria-label="2位ウマ" required />
              <input name="uma2" type="number" step="0.1" class="num" value="${d.uma[2]}" aria-label="3位ウマ" required />
            </div>
          </div>
        `
      : `
          <div class="field">
            <span class="field-label">ウマ（1位〜4位）</span>
            <div class="form-grid form-grid-2" data-rule-uma-grid="FOUR_PLAYER">
              <input name="uma0" type="number" step="0.1" class="num" value="${d.uma[0]}" aria-label="1位ウマ" required />
              <input name="uma1" type="number" step="0.1" class="num" value="${d.uma[1]}" aria-label="2位ウマ" required />
              <input name="uma2" type="number" step="0.1" class="num" value="${d.uma[2]}" aria-label="3位ウマ" required />
              <input name="uma3" type="number" step="0.1" class="num" value="${d.uma[3]}" aria-label="4位ウマ" required />
            </div>
          </div>
        `;

    return `
      <form data-modal-form="rule" class="modal-sticky-form" data-rule-modal-format="${this.escapeHtml(ruleFormat.code())}">
        <input type="hidden" name="gameFormat" value="${this.escapeHtml(ruleFormat.code())}" />
        <div class="modal-header modal-sticky-header">
          <div class="modal-title-group">
            <h2 id="janbo-modal-title" class="modal-title">${titleMap[modal.mode]}</h2>
            <span class="modal-subtitle muted" data-rule-modal-format-label>${this.escapeHtml(ruleFormat.ruleTabLabel())}</span>
          </div>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
        </div>
        <div class="modal-scroll-body">
          <div class="field">
            <label for="rule-name-input" class="field-label">ルール名</label>
            <input id="rule-name-input" name="name" type="text" value="${this.escapeHtml(d.name)}" required />
          </div>
          <div class="form-grid form-grid-2">
            <div class="field">
              <label for="rule-start-input" class="field-label">持ち点</label>
              <input id="rule-start-input" name="startPoints" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${d.startPoints}" required />
            </div>
            <div class="field">
              <label for="rule-return-input" class="field-label">返し点</label>
              <input id="rule-return-input" name="returnPoints" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${d.returnPoints}" required />
            </div>
          </div>
          ${umaInputsHtml}
          <div class="form-grid form-grid-2">
            <div class="field">
              <label for="rule-unit-select" class="field-label">端数対象位</label>
              <select id="rule-unit-select" name="roundingUnit">
                ${[100, 500, 1000, 5000, 10000]
                  .map((u) => `<option value="${u}" ${Number(d.roundingUnit) === u ? 'selected' : ''}>${u.toLocaleString('en-US')}点単位</option>`)
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="rule-method-select" class="field-label">端数丸め方式</label>
              <select id="rule-method-select" name="roundingMethod">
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
              <select id="rule-tie-select" name="tieRule">
                <option value="split" ${d.tieRule === 'split' ? 'selected' : ''}>同点折半</option>
                <option value="seat" ${d.tieRule === 'seat' ? 'selected' : ''}>席順優先</option>
              </select>
            </div>
            <div class="field">
              <label for="rule-hako-select" class="field-label">箱下清算</label>
              <select id="rule-hako-select" name="hakoshita">
                <option value="true" ${d.hakoshita ? 'selected' : ''}>箱下あり</option>
                <option value="false" ${!d.hakoshita ? 'selected' : ''}>箱下なし（0点止め）</option>
              </select>
            </div>
          </div>
          <div class="form-grid form-grid-2">
            <div class="field">
              <label for="rule-tobi-select" class="field-label">トビ設定</label>
              <select id="rule-tobi-select" name="tobiEnabled">
                <option value="true" ${d.tobiEnabled ? 'selected' : ''}>ON</option>
                <option value="false" ${!d.tobiEnabled ? 'selected' : ''}>OFF</option>
              </select>
            </div>
            <div class="field">
              <label for="rule-tobi-bonus" class="field-label">トビ賞pt</label>
              <input id="rule-tobi-bonus" name="tobiBonus" type="number" min="0" step="0.1" class="num" value="${d.tobiBonus}" required />
            </div>
          </div>
          <div class="form-grid form-grid-2">
            <div class="field">
              <label for="rule-yaki-select" class="field-label">焼き鳥設定</label>
              <select id="rule-yaki-select" name="yakitoriEnabled">
                <option value="true" ${d.yakitoriEnabled ? 'selected' : ''}>ON</option>
                <option value="false" ${!d.yakitoriEnabled ? 'selected' : ''}>OFF</option>
              </select>
            </div>
            <div class="field">
              <label for="rule-yaki-pen" class="field-label">焼き鳥ペナルティpt</label>
              <input id="rule-yaki-pen" name="yakitoriPenalty" type="number" min="0" step="0.1" class="num" value="${d.yakitoriPenalty}" required />
            </div>
          </div>
          <div class="field">
            <label for="rule-yaki-mode" class="field-label">焼き鳥分配方式</label>
            <select id="rule-yaki-mode" name="yakitoriMode">
              <option value="top" ${d.yakitoriMode === 'top' ? 'selected' : ''}>トップ総取り</option>
              <option value="split" ${d.yakitoriMode === 'split' ? 'selected' : ''}>非焼き鳥山分け</option>
            </select>
          </div>
          <div class="rule-preview-box" data-rule-preview></div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          ${
            modal.mode === 'edit' && this.#store.canRemoveRule(modal.ruleId)
              ? `<button type="button" class="btn btn-danger modal-footer-danger" data-action="confirm-delete-rule" data-rule-id="${this.escapeHtml(modal.ruleId)}" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>削除</button>`
              : ''
          }
          <button type="button" class="btn" data-action="close-modal">閉じる</button>
          <button type="submit" class="btn btn-primary" ${this.#isSubmitting ? 'disabled aria-busy="true"' : ''}>ルールを保存</button>
        </div>
      </form>
    `;
  }

  /**
   * フリー計算ルール作成・複製・編集モーダルの内部HTMLを組み立てる（`RULE-FREE-002`）。
   * 編集モードで未参照かつ2件以上存在するルールに限り削除ボタンを表示する。
   * @param {{ mode: 'create'|'duplicate'|'edit', freeRuleId?: string, data: object }} modal フリー計算ルールモーダル状態
   * @returns {string} モーダル内部HTML
   */
  renderFreeRuleModalContent(modal) {
    const d = modal.data;
    const busyAttr = this.#isSubmitting ? 'disabled aria-busy="true"' : '';
    const titleMap = {
      create: 'フリー計算ルール作成',
      duplicate: 'フリー計算ルール複製',
      edit: 'フリー計算ルール編集',
    };
    const canDelete = modal.mode === 'edit' && this.#store.canRemoveFreeRule(modal.freeRuleId);

    return `
      <form data-modal-form="free-rule" class="modal-sticky-form" data-free-rule-modal>
        <div class="modal-header modal-sticky-header">
          <div class="modal-title-group">
            <h2 id="janbo-modal-title" class="modal-title">${titleMap[modal.mode]}</h2>
            <span class="modal-subtitle muted">フリー用</span>
          </div>
          <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる" ${busyAttr}>✕</button>
        </div>
        <div class="modal-scroll-body">
          <div class="field">
            <label for="free-rule-name-input" class="field-label">ルール名</label>
            <input id="free-rule-name-input" name="name" type="text" value="${this.escapeHtml(d.name)}" placeholder="例: 〇〇雀荘 点5" required${busyAttr ? ` ${busyAttr}` : ''} />
          </div>
          <div class="field">
            <label for="free-rule-table-size" class="field-label">卓人数</label>
            <select id="free-rule-table-size" name="tablePlayerCount" ${busyAttr}>
              <option value="4" ${Number(d.tablePlayerCount) === 4 ? 'selected' : ''}>4人</option>
              <option value="3" ${Number(d.tablePlayerCount) === 3 ? 'selected' : ''}>3人</option>
            </select>
          </div>
          <div class="form-grid form-grid-2">
            <div class="field">
              <label for="free-rule-rate-input" class="field-label">換算 (P/pt)</label>
              <input id="free-rule-rate-input" name="rate" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${this.escapeHtml(String(d.rate))}" required${busyAttr ? ` ${busyAttr}` : ''} />
            </div>
            <div class="field">
              <label for="free-rule-chip-price-input" class="field-label">チップ (P/枚)</label>
              <input id="free-rule-chip-price-input" name="chipPrice" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${this.escapeHtml(String(d.chipPrice))}" required${busyAttr ? ` ${busyAttr}` : ''} />
            </div>
          </div>
          <div class="form-grid form-grid-2">
            <div class="field">
              <label for="free-rule-game-fee-input" class="field-label">ゲーム代 (P/半荘)</label>
              <input id="free-rule-game-fee-input" name="gameFee" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${this.escapeHtml(String(d.gameFee))}" required${busyAttr ? ` ${busyAttr}` : ''} />
            </div>
            <div class="field">
              <label for="free-rule-top-prize-fee-input" class="field-label">トップ賞 (P/回)</label>
              <input id="free-rule-top-prize-fee-input" name="topPrizeFee" type="text" inputmode="numeric" data-numeric-mode="unsigned-int" class="num" value="${this.escapeHtml(String(d.topPrizeFee))}" required${busyAttr ? ` ${busyAttr}` : ''} />
            </div>
          </div>
        </div>
        <div class="modal-footer modal-sticky-footer">
          ${
            canDelete
              ? `<button type="button" class="btn btn-danger modal-footer-danger" data-action="confirm-delete-free-rule" data-free-rule-id="${this.escapeHtml(modal.freeRuleId)}" ${busyAttr}>削除</button>`
              : ''
          }
          <button type="button" class="btn" data-action="close-modal" ${busyAttr}>閉じる</button>
          <button type="submit" class="btn btn-primary" ${busyAttr}>ルールを保存</button>
        </div>
      </form>
    `;
  }

  /**
   * フリー計算ルールモーダルフォームから入力値を厳格パースして返す。
   * 空欄・非整数・範囲外値は暗黙補完せず入力検証エラーを送出する。
   * @param {HTMLFormElement} form フリー計算ルールフォーム要素
   * @returns {{ name: string, tablePlayerCount: 4|3, rate: number, chipPrice: number, gameFee: number, topPrizeFee: number }} 検証済み入力パラメータ
   */
  readFreeRuleFormValues(form) {
    const fd = new FormData(form);
    const name = String(fd.get('name') ?? '').trim();
    const tablePlayerCount = Number(String(fd.get('tablePlayerCount') ?? '').trim());
    const parseNonNegInt = (fieldName, label) => {
      const raw = String(fd.get(fieldName) ?? '').trim();
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
        throw new Error(`${label}は0以上の安全な整数で入力してください。`);
      }
      return Number(raw);
    };
    return {
      name,
      tablePlayerCount,
      rate: parseNonNegInt('rate', '換算'),
      chipPrice: parseNonNegInt('chipPrice', 'チップ換算'),
      gameFee: parseNonNegInt('gameFee', 'ゲーム代単価'),
      topPrizeFee: parseNonNegInt('topPrizeFee', 'トップ賞単価'),
    };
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
      const isThreePlayer = previewRule.gameFormat().isThreePlayer();
      let sampleEntries;
      let sampleLabels;
      if (isThreePlayer) {
        const s1 = base + 17300;
        const s2 = base + 1400;
        const s3 = base * 3 - s1 - s2;
        sampleEntries = [
          { playerId: 'a', seatOrder: 0, rawScore: s1, bustedBy: null, yakitori: false },
          { playerId: 'b', seatOrder: 1, rawScore: s2, bustedBy: null, yakitori: false },
          { playerId: 'c', seatOrder: 2, rawScore: s3, bustedBy: s3 < 0 ? 'a' : null, yakitori: previewRule.yakitoriEnabled() },
        ];
        sampleLabels = [
          { id: 'a', label: '1位' },
          { id: 'b', label: '2位' },
          { id: 'c', label: '3位' },
        ];
      } else {
        const s1 = base + 17300;
        const s2 = base + 3400;
        const s3 = base - 5200;
        const s4 = base * 4 - s1 - s2 - s3;
        sampleEntries = [
          { playerId: 'a', seatOrder: 0, rawScore: s1, bustedBy: null, yakitori: false },
          { playerId: 'b', seatOrder: 1, rawScore: s2, bustedBy: null, yakitori: false },
          { playerId: 'c', seatOrder: 2, rawScore: s3, bustedBy: null, yakitori: false },
          { playerId: 'd', seatOrder: 3, rawScore: s4, bustedBy: s4 < 0 ? 'a' : null, yakitori: previewRule.yakitoriEnabled() },
        ];
        sampleLabels = [
          { id: 'a', label: '1位' },
          { id: 'b', label: '2位' },
          { id: 'c', label: '3位' },
          { id: 'd', label: '4位' },
        ];
      }
      const sampleGame = new HalfGame({
        id: 'preview-game',
        gameNumber: 1,
        gameFormat: previewRule.gameFormat(),
        entries: sampleEntries,
      });
      const calc = sampleGame.calculate(previewRule);
      const summaryLines = sampleLabels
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
    const ruleFormat = GameFormat.of(
      String(fd.get('gameFormat') ?? this.#activeModal?.data?.gameFormat ?? '')
    );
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
    const uma = ruleFormat.isThreePlayer()
      ? [readNum('uma0'), readNum('uma1'), readNum('uma2'), null]
      : [readNum('uma0'), readNum('uma1'), readNum('uma2'), readNum('uma3')];
    return {
      name: String(fd.get('name') ?? ''),
      gameFormat: ruleFormat.code(),
      startPoints: readNum('startPoints'),
      returnPoints: readNum('returnPoints'),
      uma,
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
   * プライバシーポリシー・サポート案内データの必須定義が欠落していないかを検証する。
   * `RULE-00400-008` に従い、案内文言またはサポート連絡先URLの欠落時は空表示へ代替せず例外を送出して停止する。
   * @returns {{ title: string, policyHeading: string, policyItems: ReadonlyArray<string>, supportHeading: string, supportDescription: string, supportUrl: string }} 検証済み案内データ
   */
  validatePrivacySupportGuide() {
    const guide = this.#privacySupportGuide;
    if (!guide || typeof guide !== 'object') {
      throw new Error('プライバシーポリシー・サポート案内の定義が欠落している');
    }
    const {
      title,
      policyHeading,
      policyItems,
      supportHeading,
      supportDescription,
      supportUrl,
    } = guide;
    if (
      typeof title !== 'string' ||
      title.trim().length === 0 ||
      typeof policyHeading !== 'string' ||
      policyHeading.trim().length === 0 ||
      !Array.isArray(policyItems) ||
      policyItems.length === 0 ||
      policyItems.some((item) => typeof item !== 'string' || item.trim().length === 0) ||
      typeof supportHeading !== 'string' ||
      supportHeading.trim().length === 0 ||
      typeof supportDescription !== 'string' ||
      supportDescription.trim().length === 0 ||
      typeof supportUrl !== 'string' ||
      !/^https:\/\/\S+$/.test(supportUrl.trim())
    ) {
      throw new Error('プライバシーポリシー・サポート案内の必須項目が未定義または不正である');
    }
    return {
      title: title.trim(),
      policyHeading: policyHeading.trim(),
      policyItems,
      supportHeading: supportHeading.trim(),
      supportDescription: supportDescription.trim(),
      supportUrl: supportUrl.trim(),
    };
  }

  /**
   * 設定・台帳管理画面（`00400`）から開くオフライン完結のプライバシーポリシー・サポート案内モーダルHTMLを組み立てる。
   * 端末内のみへのデータ保存方針とサポート連絡先URLを外部通信なしで表示する。
   * @returns {string} モーダル内部HTML
   */
  renderPrivacySupportModalContent() {
    const guide = this.validatePrivacySupportGuide();
    const policyListHtml = guide.policyItems
      .map((item) => `<li>${this.escapeHtml(item)}</li>`)
      .join('');
    return `
      <div class="modal-header">
        <h2 id="janbo-modal-title" class="modal-title">${this.escapeHtml(guide.title)}</h2>
        <button type="button" class="btn btn-ghost" data-action="close-modal" aria-label="閉じる">✕</button>
      </div>
      <div class="privacy-policy-section" data-privacy-policy-body>
        <h3 class="section-subtitle">${this.escapeHtml(guide.policyHeading)}</h3>
        <ul class="privacy-policy-list">${policyListHtml}</ul>
      </div>
      <div class="privacy-policy-section" data-privacy-support-contact>
        <h3 class="section-subtitle">${this.escapeHtml(guide.supportHeading)}</h3>
        <p class="modal-message">${this.escapeHtml(guide.supportDescription)}</p>
        <a
          class="privacy-support-link"
          data-support-url
          href="${this.escapeHtml(guide.supportUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >${this.escapeHtml(guide.supportUrl)}</a>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" data-action="close-modal">閉じる</button>
      </div>
    `;
  }

  /**
   * 処理中フラグの変更に合わせてモーダル内の対局エクスポートボタン活性状態のみをDOM同期する。
   * 対局設定モーダル内の編集途中フォーム値を破棄せずに二重送信抑止状態を反映する。
   */
  syncModalExportBusyDom() {
    const targets = [
      this.#modalRoot.querySelector('[data-action="export-session-json"]'),
      this.#modalRoot.querySelector('[data-action="export-free-session-json"]'),
    ];
    for (const btn of targets) {
      if (!btn) continue;
      btn.disabled = this.#isSubmitting;
      if (this.#isSubmitting) {
        btn.setAttribute('aria-busy', 'true');
      } else {
        btn.removeAttribute('aria-busy');
      }
    }
  }

  /**
   * 生成済みJSONデータを `BackupFileExporter` へ環境別出力（Webダウンロードまたはネイティブ共有シート）で委譲する共通実行メソッドである。
   * 二重送信を抑止し、利用者による共有キャンセル（`status === 'canceled'`）のみを正常終了とし、出力失敗・共有起動失敗はエラーバナーとトーストで明示通知する。
   * @param {{
   *   buildPayload: () => { fileName: string, content: string, title: string },
   *   errorPrefix: string
   * }} params 出力ペイロード生成関数とエラー接頭辞
   * @returns {Promise<{ mode?: string, status: 'completed'|'canceled'|'failed', fileName?: string, uri?: string, error?: Error }|null>} 出力結果
   */
  async runJsonFileExport(params) {
    if (this.#isSubmitting) return null;
    this.#isSubmitting = true;
    this.#inlineBannerError = null;
    this.render({ skipModal: true });
    this.syncModalExportBusyDom();
    try {
      const payload = params.buildPayload();
      const result = await this.#backupExporter.exportBackup({
        fileName: payload.fileName,
        content: payload.content,
        title: payload.title,
      });
      this.#isSubmitting = false;
      this.render({ skipModal: true });
      this.syncModalExportBusyDom();
      if (result.status !== 'canceled') {
        this.showToast(`${payload.fileName} を出力しました。`);
      }
      this.applyPendingPwaReloadIfSafe();
      return result;
    } catch (err) {
      this.#isSubmitting = false;
      const reason = err instanceof Error ? err.message : String(err);
      const fullMsg = `${params.errorPrefix}: ${reason}`;
      this.#inlineBannerError = fullMsg;
      this.showToast(fullMsg, { isError: true });
      this.render({ skipModal: true });
      this.syncModalExportBusyDom();
      this.applyPendingPwaReloadIfSafe();
      return {
        status: 'failed',
        error: err instanceof Error ? err : new Error(reason),
      };
    }
  }

  /**
   * 論理データストア一式のバックアップJSONを生成し、`BackupFileExporter` へ環境別出力（Webダウンロードまたはネイティブ共有シート）を委譲する。
   * 二重送信を抑止し、利用者による共有キャンセル（`status === 'canceled'`）のみを正常終了とし、出力失敗・共有起動失敗はエラーバナーとトーストで明示通知する。
   * @returns {Promise<{ mode?: string, status: 'completed'|'canceled'|'failed', fileName?: string, uri?: string, error?: Error }|null>} 出力結果
   */
  async exportBackupJson() {
    return this.runJsonFileExport({
      buildPayload: () => {
        const backup = this.#store.exportBackup(this.#referenceDateResolver());
        return {
          fileName: backup.fileName,
          content: backup.content,
          title: `雀卓 バックアップ (${backup.fileName})`,
        };
      },
      errorPrefix: 'JSONエクスポート失敗',
    });
  }

  /**
   * 指定された単一対局セッションの対局JSONを生成し、`BackupFileExporter` へ環境別出力（Webダウンロードまたはネイティブ共有シート）を委譲する。
   * 対局設定モーダルからの対局単位JSONエクスポートに用い、二重送信抑止・キャンセル正常終了・異常通知を全バックアップ出力と共通基準で処理する。
   * @param {string} sessionId 出力対象の対局セッションID
   * @returns {Promise<{ mode?: string, status: 'completed'|'canceled'|'failed', fileName?: string, uri?: string, error?: Error }|null>} 出力結果
   */
  async exportSessionJson(sessionId) {
    return this.runJsonFileExport({
      buildPayload: () => {
        const exported = this.#store.exportSessionBackup(sessionId);
        return {
          fileName: exported.fileName,
          content: exported.content,
          title: `雀卓 対局データ (${exported.fileName})`,
        };
      },
      errorPrefix: '対局JSONエクスポート失敗',
    });
  }

  /**
   * 指定された単一フリー対局セッションのフリー対局JSONを生成し、`BackupFileExporter` へ環境別出力を委譲する（`RULE-FREE-008`）。
   * @param {string} freeSessionId 出力対象のフリー対局セッションID
   * @returns {Promise<{ mode?: string, status: 'completed'|'canceled'|'failed', fileName?: string, uri?: string, error?: Error }|null>} 出力結果
   */
  async exportFreeSessionJson(freeSessionId) {
    return this.runJsonFileExport({
      buildPayload: () => {
        const exported = this.#store.exportFreeSessionBackup(freeSessionId);
        return {
          fileName: exported.fileName,
          content: exported.content,
          title: `雀卓 フリー対局データ (${exported.fileName})`,
        };
      },
      errorPrefix: 'フリー対局JSONエクスポート失敗',
    });
  }

  /**
   * メイン画面領域のクリックイベントをアクション別に処理する。
   * 換算枠・場代立替枠クリック時のキーパッド起動、タブ切替、ポップアップ起動、集計操作、台帳保守、およびバックアップ操作を委譲する。
   * @param {MouseEvent} event クリックイベント
   */
  handleRootClick(event) {
    const unitPriceKeypad = event.target?.closest?.('[data-unit-price-keypad]');
    if (unitPriceKeypad) {
      const keyBtn = event.target?.closest?.('[data-action="keypad-press"]');
      if (keyBtn && !keyBtn.disabled) {
        this.handleUnitPriceKeypadPress(keyBtn.dataset.keypadKey);
      }
      return;
    }

    const unitPriceBox = event.target?.closest?.('[data-unit-price-box]');
    if (unitPriceBox) {
      if (this.isReadOnlyShareMode()) return;
      const field = unitPriceBox.dataset.unitPriceBox;
      if (field === 'rate' || field === 'chip-price') {
        this.openUnitPriceKeypad(field, { focusDom: true });
      }
      return;
    }

    const feePaidKeypad = event.target?.closest?.('[data-fee-paid-keypad]');
    if (feePaidKeypad) {
      const keyBtn = event.target?.closest?.('[data-action="keypad-press"]');
      if (keyBtn && !keyBtn.disabled) {
        this.handleFeePaidKeypadPress(keyBtn.dataset.keypadKey);
      }
      return;
    }

    const feePaidRow = event.target?.closest?.('[data-fee-paid-row]');
    if (feePaidRow) {
      if (this.isReadOnlyShareMode()) return;
      const pid = feePaidRow.dataset.feePaidRow;
      if (pid) {
        this.openFeePaidKeypad(pid, { focusDom: true });
      }
      return;
    }

    const target = event.target.closest('[data-action]');
    if (this.#unitPriceKeypad !== null) {
      this.closeUnitPriceKeypad();
    }
    if (this.#feePaidKeypad !== null) {
      this.closeFeePaidKeypad();
    }
    if (!target) {
      return;
    }
    const action = target.dataset.action;

    try {
      this.#inlineBannerError = null;

      if (action === 'clear-error') {
        this.render();
      } else if (action === 'clear-notice') {
        this.#inlineBannerNotice = null;
        this.render();
      } else if (action === 'switch-screen') {
        this.setActiveScreen(target.dataset.screen);
        this.render();
      } else if (action === 'switch-ledger-tab') {
        this.setActiveLedgerTab(target.dataset.ledgerTab);
        this.render();
      } else if (action === 'switch-ledger-rule-format') {
        this.setActiveRuleFormat(target.dataset.gameFormat);
        this.render();
      } else if (action === 'set-stats-game-format') {
        this.setStatsGameFormat(target.dataset.gameFormat);
        this.render();
      } else if (action === 'set-stats-free-table-size') {
        this.setStatsFreeTableSize(Number(target.dataset.tableSize));
        this.render();
      } else if (action === 'open-initial-self-modal') {
        this.openInitialSelfModal();
      } else if (action === 'open-stats-filter') {
        this.openModal({
          type: 'statsFilter',
          errorMessage: null,
          draft: {
            period: this.#statsFilter.period,
            startDate: this.#statsFilter.startDate,
            endDate: this.#statsFilter.endDate,
            ruleId: this.#statsFilter.ruleId,
            participantIds: [...this.#statsFilter.participantIds],
            memberQuery: '',
            startDateBadInput: this.#statsFilter.startDateBadInput,
            endDateBadInput: this.#statsFilter.endDateBadInput,
          },
        });
      } else if (action === 'toggle-four-player-stats') {
        this.#fourPlayerStatsOpen = !this.#fourPlayerStatsOpen;
        this.render();
      } else if (action === 'set-career-trend-granularity') {
        const nextGranularity = String(target.dataset.granularity ?? '').trim();
        if (nextGranularity !== 'yearly' && nextGranularity !== 'monthly') {
          throw new Error(`未定義の推移粒度区分である: ${nextGranularity}`);
        }
        this.#careerTrendGranularity = nextGranularity;
        this.#careerTrendSelectedKey = null;
        this.render();
      } else if (action === 'select-career-trend-year' || action === 'select-career-trend-year-from-list') {
        const nextYear = String(target.dataset.year ?? '').trim();
        const detail = this.computeCurrentCareerDetail();
        detail.monthlyStatsForYear(nextYear);
        this.#careerTrendGranularity = 'monthly';
        this.#careerTrendYear = nextYear;
        this.#careerTrendSelectedKey = null;
        this.render();
      } else if (action === 'select-career-trend-point') {
        const pointKey = String(target.dataset.pointKey ?? '').trim();
        this.toggleCareerTrendPointSelection(pointKey);
      } else if (action === 'clear-career-trend-point') {
        this.#careerTrendSelectedKey = null;
        this.render();
      } else if (action === 'open-career-user-modal') {
        const currentTarget = this.#store.resolveCareerTargetPlayer(this.#careerPlayerId);
        this.openModal({
          type: 'careerUser',
          query: '',
          limit: 20,
          currentPlayerId: currentTarget ? currentTarget.id() : null,
        });
      } else if (action === 'open-opponent-stats') {
        const currentTarget = this.#store.resolveCareerTargetPlayer(this.#careerPlayerId);
        if (currentTarget === null) {
          throw new Error('プレイヤー台帳にプレイヤーが登録されていない');
        }
        this.#careerPlayerId = currentTarget.id();
        this.setActiveScreen('00700');
        this.render();
      } else if (action === 'reset-stats-filter') {
        this.#statsFilter = this.createInitialStatsFilter();
        this.resetCareerTrendSelection();
        this.render();
      } else if (action === 'open-session') {
        const sessionId = target.dataset.sessionId;
        const sessionKind = target.dataset.sessionKind === 'free' ? 'free' : 'set';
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
        if (sessionKind === 'free') {
          this.#store.selectFreeSession(sessionId);
          this.#activeSessionKind = 'free';
          this.setActiveScreen('00100');
          this.render();
        } else {
          this.#store.selectSession(sessionId);
          this.#activeSessionKind = 'set';
          this.resetInlineDraftForCurrentSession();
          this.setActiveScreen('00100');
          this.render();
        }
      } else if (action === 'confirm-delete-session') {
        const sessionId = target.dataset.sessionId;
        const sessionKind = target.dataset.sessionKind === 'free' ? 'free' : 'set';
        if (this.#openSwipeSessionId !== sessionId) {
          return;
        }
        if (sessionKind === 'free') {
          this.openConfirmDeleteFreeSessionModal(sessionId);
        } else {
          this.openConfirmDeleteSessionModal(sessionId);
        }
      } else if (action === 'open-session-list-filter') {
        this.openModal({
          type: 'sessionListFilter',
          draft: {
            memberQuery: this.#sessionListFilter.memberQuery,
            period: this.#sessionListFilter.period,
            startDate: this.#sessionListFilter.startDate,
            endDate: this.#sessionListFilter.endDate,
            gameFormat: this.#sessionListFilter.gameFormat,
            ruleId: this.#sessionListFilter.ruleId,
            startDateBadInput: this.#sessionListFilter.startDateBadInput,
            endDateBadInput: this.#sessionListFilter.endDateBadInput,
          },
        });
      } else if (action === 'reset-session-list-filter') {
        this.#sessionListFilter = this.createInitialSessionListFilter();
        this.render();
      } else if (action === 'open-new-session') {
        const refDate = this.#referenceDateResolver();
        const defaultKind = this.#store.defaultNewSessionKind();
        const draft = this.#store.createDefaultSessionDraft(refDate);
        const freeDraft = this.#store.createDefaultFreeSessionDraft(refDate);
        this.openModal({
          type: 'session',
          mode: 'create',
          sessionKind: defaultKind === 'FREE' ? 'free' : 'set',
          sessionId: null,
          gameFormatLocked: false,
          inputModeLocked: false,
          ...draft,
          freeRuleId: freeDraft.freeRuleId,
          ruleId: draft.inputMode === 'raw' ? draft.ruleId : null,
          ruleAdjustment: draft.inputMode === 'raw' ? draft.ruleAdjustment : null,
        });
      } else if (action === 'close-readonly-share') {
        this.exitReadOnlyShareMode();
      } else if (action === 'open-public-share-join-modal') {
        if (
          !this.isReadOnlyShareMode() ||
          !this.isCloudSyncActive() ||
          !this.#readOnlyShareState.publicShare.guestJoinEnabled ||
          this.#readOnlyShareState.claimableGuestSlots.length === 0
        ) {
          throw new Error('参加可能なゲスト枠がありません。');
        }
        const slots = this.#readOnlyShareState.claimableGuestSlots;
        this.openModal({
          type: 'publicShareJoin',
          step: 'select',
          token: this.#readOnlyShareState.token,
          sessionDate: this.#readOnlyShareState.store.currentSession()?.date() ?? '',
          claimableGuestSlots: slots.map((s) => ({ ...s })),
          selectedSlotNo: slots[0].slotNo,
          claimResult: null,
          friendRequestSent: false,
          errorMessage: null,
        });
      } else if (action === 'login-to-join-public-share') {
        if (!this.isReadOnlyShareMode()) return;
        this.#pendingShareToken = this.#readOnlyShareState.token;
        this.#pendingShareClaimAfterLogin = true;
        this.#readOnlyShareState = null;
        if (this.#cloudClient.isAuthenticated() && this.#pendingCloudInitialSync) {
          this.setActiveScreen('00400', { ledgerTab: 'account' });
          this.openModal({
            type: 'cloudInitialSync',
            step: 'choose',
            errorMessage: null,
          });
          this.render({ skipModal: true });
        } else {
          this.setActiveScreen('00400', { ledgerTab: 'account' });
          this.showToast('ログイン後、自動的にこの対局のゲスト枠参加へ戻ります。');
          this.render();
        }
      } else if (action === 'open-edit-session') {
        if (this.isReadOnlyShareMode()) return;
        if (this.isViewingFreeSession()) {
          const fs = this.#store.currentFreeSession();
          if (!fs) return;
          this.openModal({
            type: 'freeSessionEdit',
            freeSessionId: fs.id(),
            date: fs.date(),
            freeRuleId: fs.freeRuleId(),
            appliedRuleName: fs.appliedRuleName(),
            tablePlayerCount: fs.tablePlayerCount(),
            tableSizeLocked: fs.gameCount() > 0,
            gameFee: String(fs.gameFee()),
            topPrizeFee: String(fs.topPrizeFee()),
            memo: fs.memo(),
          });
          return;
        }
        const session = this.#store.currentSession();
        if (!session) return;
        this.openModal({
          type: 'session',
          mode: 'edit',
          sessionKind: 'set',
          sessionId: session.id(),
          date: session.date(),
          gameFormat: session.gameFormatCode(),
          memo: session.memo(),
          inputMode: session.inputMode(),
          gameFormatLocked: !session.canChangeGameFormat(),
          inputModeLocked: !session.canChangeInputMode(),
          ruleId: session.ruleId(),
          ruleAdjustment: session.ruleAdjustment(),
          playerIds: [...session.participantIdsIterable()],
        });
      } else if (action === 'open-new-game-modal') {
        if (this.isReadOnlyShareMode()) return;
        if (this.isViewingFreeSession()) {
          this.openNewFreeHalfGameModal();
        } else {
          this.openNewHalfGameModal();
        }
      } else if (action === 'open-chip-modal') {
        if (this.isReadOnlyShareMode()) return;
        this.openChipModal(target.dataset.playerId || null);
      } else if (action === 'open-free-chip-modal') {
        if (this.isReadOnlyShareMode() || !this.isViewingFreeSession()) return;
        this.openFreeChipModal();
      } else if (action === 'open-fu-guide') {
        this.openModal({ type: 'fuGuide', tab: 'child' });
      } else if (action === 'open-yaku-guide') {
        this.openModal({ type: 'yakuGuide', group: 'all' });
      } else if (action === 'scroll-to-top') {
        this.scrollToTop();
      } else if (action === 'edit-game') {
        if (this.isReadOnlyShareMode()) return;
        this.startInlineEditGame(target.dataset.gameId);
      } else if (action === 'edit-free-game') {
        if (this.isReadOnlyShareMode() || !this.isViewingFreeSession()) return;
        this.startEditFreeGame(target.dataset.freeGameId);
      } else if (action === 'copy-free-settlement-text') {
        const fs = this.#store.currentFreeSession();
        if (!fs) return;
        const text = fs.settle().formatShareText();
        this.copyTextWithFallback(text, 'フリー集計テキスト');
      } else if (action === 'toggle-transfer-settled') {
        if (this.isReadOnlyShareMode()) return;
        const session = this.#store.currentSession();
        const fromId = target.dataset.fromId;
        const toId = target.dataset.toId;
        this.#store.toggleTransferSettled(session.id(), fromId, toId);
        if (this.isCloudSyncActive() && this.#cloudClient.sessionMeta(session.id()) !== null) {
          this.enqueueCloudSessionMutation(session.id(), 'TOGGLE_SETTLED_TRANSFER', {
            fromSlotNo: this.#cloudClient.resolveSlotNoForLocalPlayer(session.id(), fromId),
            toSlotNo: this.#cloudClient.resolveSlotNoForLocalPlayer(session.id(), toId),
          });
        }
        this.render();
      } else if (action === 'copy-settlement-text') {
        const activeStore = this.activeDisplayStore();
        const session = activeStore.currentSession();
        if (!session) return;
        const text = activeStore.settleSession(session.id()).formatShareText(activeStore.players());
        this.copyTextWithFallback(text, '集計テキスト');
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
        if (this.isCloudSyncActive()) {
          throw new Error('ログイン中は自分プレイヤーを切り替えできません。');
        }
        const player = this.#store.players().getById(target.dataset.playerId);
        const nextSelfId = this.#store.toggleSelfPlayer(player.id());
        if (nextSelfId === null) {
          this.#sessionListFilter.selfOnly = false;
        }
        this.syncLedgerPlayerListDom();
        if (nextSelfId === null) {
          this.showToast(`「${player.name()}」の自分設定を解除しました。`);
        } else {
          this.showToast(`「${player.name()}」を自分に設定しました。`);
        }
      } else if (action === 'open-edit-player') {
        const player = this.#store.players().getById(target.dataset.playerId);
        if (this.isCloudSyncActive() && !this.isEditableCloudGuest(player.id())) {
          throw new Error('ログイン中は自己所有の未引き継ぎゲストのみ編集できます。');
        }
        this.openModal({
          type: 'editPlayer',
          playerId: player.id(),
          currentName: player.name(),
        });
      } else if (action === 'open-friend-detail-modal') {
        this.openFriendDetailModal(target.dataset.userId ?? '');
      } else if (action === 'open-new-rule') {
        if (this.#activeRuleFormat === 'FREE') {
          const baseFreeRule = this.#store.freeRules().first();
          this.openModal({
            type: 'freeRule',
            mode: 'create',
            data: { ...baseFreeRule.toRecord(), name: '' },
          });
          return;
        }
        const baseRule = this.#store.rules().firstByFormat(this.#activeRuleFormat);
        this.openModal({
          type: 'rule',
          mode: 'create',
          data: { ...baseRule.toRecord(), name: '' },
        });
      } else if (action === 'open-duplicate-free-rule') {
        const rule = this.#store.freeRules().getById(target.dataset.freeRuleId);
        this.openModal({
          type: 'freeRule',
          mode: 'duplicate',
          sourceFreeRuleId: rule.id(),
          data: { ...rule.toRecord(), name: `${rule.name()}（複製）` },
        });
      } else if (action === 'open-edit-free-rule') {
        const rule = this.#store.freeRules().getById(target.dataset.freeRuleId);
        this.openModal({
          type: 'freeRule',
          mode: 'edit',
          freeRuleId: rule.id(),
          data: rule.toRecord(),
        });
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
      } else if (action === 'export-json') {
        this.#lastExportPromise = this.exportBackupJson();
      } else if (action === 'open-privacy-support') {
        this.validatePrivacySupportGuide();
        this.openModal({ type: 'privacySupport' });
      } else if (action === 'cancel-account-otp-login') {
        this.#accountOtpLoginState = { email: this.#accountOtpLoginState.email, challengeId: null, expiresAt: null };
        this.render();
      } else if (action === 'cancel-account-otp-link') {
        this.#accountOtpLinkState = { email: this.#accountOtpLinkState.email, challengeId: null, expiresAt: null };
        this.render();
      } else if (action === 'account-apple-login') {
        void this.handleAccountAppleAuth({ linkToCurrentUser: false });
      } else if (action === 'account-apple-link') {
        void this.handleAccountAppleAuth({ linkToCurrentUser: true });
      } else if (action === 'copy-friend-code') {
        const user = this.#cloudClient.currentUser();
        if (!user || !user.friendCode) {
          throw new Error('ログイン中のフレンドコードが取得できません。');
        }
        this.copyTextWithFallback(user.friendCode, 'フレンドコード');
      } else if (action === 'open-friend-code-qr') {
        const user = this.#cloudClient.currentUser();
        if (!user || !user.friendCode) {
          throw new Error('ログイン中のフレンドコードが取得できません。');
        }
        this.openModal({
          type: 'friendCodeQr',
          friendCode: user.friendCode,
          displayName: user.displayName,
        });
      } else if (action === 'clear-friend-search') {
        this.#friendSearchQuery = '';
        this.#friendSearchResult = null;
        this.render();
      } else if (action === 'send-friend-request') {
        void this.handleSendFriendRequest(target.dataset.friendCode ?? '', { clearSearch: true });
      } else if (action === 'approve-friend-request') {
        void this.handleRespondFriendRequest(
          target.dataset.requesterId ?? '',
          'APPROVE',
          Number(target.dataset.lockVersion)
        );
      } else if (action === 'reject-friend-request') {
        void this.handleRespondFriendRequest(
          target.dataset.requesterId ?? '',
          'REJECT',
          Number(target.dataset.lockVersion)
        );
      } else if (action === 'cancel-friend-request') {
        void this.handleCancelFriendRequest(
          target.dataset.userId ?? '',
          Number(target.dataset.lockVersion)
        );
      } else if (action === 'block-friend-user') {
        this.openConfirmBlockFriendModal(
          target.dataset.userId ?? '',
          target.dataset.displayName ?? '',
          Number(target.dataset.lockVersion)
        );
      } else if (action === 'unblock-friend-user') {
        void this.handleUnblockFriendUser(
          target.dataset.userId ?? '',
          Number(target.dataset.lockVersion)
        );
      } else if (action === 'open-guest-claim-modal') {
        this.openGuestClaimCreateModal();
      } else if (action === 'approve-guest-claim') {
        void this.handleApproveGuestClaim(
          target.dataset.claimId ?? '',
          Number(target.dataset.lockVersion)
        );
      } else if (action === 'reject-guest-claim') {
        void this.handleRejectGuestClaim(
          target.dataset.claimId ?? '',
          Number(target.dataset.lockVersion)
        );
      } else if (action === 'cancel-guest-claim') {
        void this.handleCancelGuestClaim(
          target.dataset.claimId ?? '',
          Number(target.dataset.lockVersion)
        );
      } else if (action === 'dismiss-guest-claim-conflict') {
        this.#guestClaimConflictState = null;
        this.render();
      } else if (action === 'open-conflict-modal') {
        this.openConflictModal();
      } else if (action === 'discard-session-sync-error') {
        this.handleDiscardSessionSyncError(
          target.dataset.sessionId ?? '',
          target.dataset.sessionKind === 'free' ? 'free' : 'set'
        );
      } else if (action === 'open-public-share-input-modal') {
        if (!this.#cloudClient.isCloudAvailable()) {
          throw new Error('file: 環境では共有 URL を開けません。');
        }
        this.openModal({
          type: 'publicShareOpen',
          rawInput: '',
          errorMessage: null,
        });
      } else if (action === 'account-refresh-bootstrap') {
        void this.handleAccountRefreshBootstrap();
      } else if (action === 'account-logout') {
        void this.handleAccountLogout();
      } else if (action === 'reopen-cloud-initial-sync') {
        if (!this.#cloudClient.isAuthenticated()) {
          throw new Error('初回クラウド同期を選択するにはログインが必要です。');
        }
        this.openModal({
          type: 'cloudInitialSync',
          step: 'choose',
          errorMessage: null,
        });
      } else if (action === 'open-delete-account-modal') {
        if (!this.#cloudClient.isAuthenticated()) {
          throw new Error('アカウント削除を実行するにはログインが必要です。');
        }
        this.openModal({
          type: 'deleteAccount',
          agreed: false,
          errorMessage: null,
        });
      } else if (action === 'copy-broken-storage') {
        const brokenRaw =
          this.#storage && typeof this.#storage.brokenRawData === 'function'
            ? this.#storage.brokenRawData()
            : null;
        const raw =
          brokenRaw !== null
            ? brokenRaw
            : this.#storage
              ? this.#storage.getItem('janbo_auto_state_v1') ?? ''
              : '';
        this.openModal({
          type: 'copyText',
          title: '保存中の生データ',
          description: '復元や調査のため、現在のローカル保存データを退避コピーできます。',
          text: raw,
        });
      } else if (action === 'open-confirm-init') {
        this.openModal({
          type: 'confirm',
          title: '全データ初期化',
          message: 'すべての対局・カスタムルール・登録プレイヤーを削除し、プリセット計算ルール10種（4人用5種・3人用3種・フリー用2種）のみ（プレイヤー0人・対局0件）の状態へ初期化します。よろしいですか？',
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
            this.prepareInitialSelfModalIfEmpty();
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

      if (action === 'toggle-session-list-self-only') {
        if (this.#store.selfPlayer() === null) {
          this.#sessionListFilter.selfOnly = false;
        } else {
          this.#sessionListFilter.selfOnly = Boolean(target.checked);
        }
        this.render();
      } else if (action === 'change-career-trend-year') {
        const nextYear = String(target.value ?? '').trim();
        const detail = this.computeCurrentCareerDetail();
        detail.monthlyStatsForYear(nextYear);
        this.#careerTrendGranularity = 'monthly';
        this.#careerTrendYear = nextYear;
        this.#careerTrendSelectedKey = null;
        this.render();
      } else if (action === 'change-fee-split-mode') {
        if (this.isReadOnlyShareMode()) return;
        if (this.#feePaidKeypad !== null) {
          this.closeFeePaidKeypad();
        }
        const nextMode = target.value;
        this.#store.updateSessionFeeSplitMode(session.id(), nextMode);
        if (this.isCloudSyncActive() && this.#cloudClient.sessionMeta(session.id()) !== null) {
          this.enqueueCloudSessionMutation(session.id(), 'UPDATE_TABLE_FEES', {
            tableFeeSplitType: nextMode,
          });
        }
        this.render();
      } else if (action === 'change-manual-fee') {
        if (this.isReadOnlyShareMode()) return;
        if (this.#feePaidKeypad !== null) {
          this.closeFeePaidKeypad();
        }
        const raw = String(target.value).trim();
        const num = /^\d+$/.test(raw) ? Number(raw) : NaN;
        const pid = target.dataset.playerId;
        this.#store.updateSessionManualFeeShare(session.id(), pid, num);
        if (this.isCloudSyncActive() && this.#cloudClient.sessionMeta(session.id()) !== null) {
          this.enqueueCloudSessionMutation(session.id(), 'UPDATE_TABLE_FEES', {
            participants: [
              {
                slotNo: this.#cloudClient.resolveSlotNoForLocalPlayer(session.id(), pid),
                manualTableFeeAmount: num,
              },
            ],
          });
        }
        this.render();
      } else if (action === 'change-free-manual-total-fee') {
        if (this.isReadOnlyShareMode() || !this.isViewingFreeSession()) return;
        const freeSession = this.#store.currentFreeSession();
        if (!freeSession) return;
        const raw = String(target.value ?? '').trim();
        let nextVal;
        if (raw === '') {
          nextVal = null;
        } else if (/^\d+$/.test(raw) && Number.isSafeInteger(Number(raw))) {
          nextVal = Number(raw);
        } else {
          throw new Error('ゲーム代合計（手動上書き）は0以上の整数または空欄で入力してください。');
        }
        this.#store.updateFreeSessionManualTotalFee(freeSession.id(), nextVal);
        this.enqueueCloudFreeSessionMutation(freeSession.id(), 'UPDATE_MANUAL_TOTAL_FEE', {
          manualTotalFeeAmount: nextVal,
        });
        this.render();
      } else if (action === 'import-json-file') {
        this.handleImportJsonFile(target);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.#inlineBannerError = msg;
      this.showToast(msg, { isError: true });
      this.render();
    }
  }

  /**
   * 選択された単一または複数のJSONファイルを読み込み、種別自動判別（全バックアップJSON／対局JSON／複数ファイル一括マージ）と整合性検証のうえ確認モーダルを開く。
   * 設定画面 `00400` の `データ・案内` タブおよび初回自分登録モーダルでは単一・複数選択とマージ／上書き復元に対応し、起動エラー復旧画面では単一全バックアップJSONによる上書き復元のみを受け付ける。
   * @param {HTMLInputElement} target ファイル入力要素
   */
  handleImportJsonFile(target) {
    if (this.#isSubmitting) return;
    const files = target.files ? Array.from(target.files) : [];
    const isBootRecovery = target.id === 'boot-json-import';
    target.value = '';
    if (files.length === 0) return;
    this.#inlineBannerError = null;
    if (this.#activeModal?.type === 'initialSelf') {
      this.#activeModal.errorMessage = null;
    }
    this.#isSubmitting = true;
    this.render();
    Promise.resolve()
      .then(() => {
        if (isBootRecovery && files.length > 1) {
          throw new Error('起動エラー復旧画面では単一の全バックアップJSONファイルのみ取り込める');
        }
        return Promise.all(files.map((file) => file.text()));
      })
      .then((jsonTexts) => {
        if (isBootRecovery) {
          const jsonText = jsonTexts[0];
          this.#store.importJson(jsonText, { confirmed: false });
          this.#isSubmitting = false;
          this.openModal({
            type: 'confirm',
            title: 'JSONバックアップを上書き復元',
            message: `ファイル「${files[0].name}」の検証に成功しました。現在のローカルデータを上書きして復元しますか？`,
            confirmLabel: '上書き復元する',
            danger: true,
            onConfirm: () => {
              this.executeBackupOverwriteRestore(jsonText);
            },
          });
          this.render({ skipModal: true });
          return;
        }

        if (files.length === 1) {
          const jsonText = jsonTexts[0];
          const jsonType = this.#store.detectImportJsonType(jsonText);
          if (jsonType === 'session') {
            const plan = this.#store.planSessionImport(jsonText, {
              idGenerator: (prefix) => this.generateId(prefix),
            });
            this.#isSubmitting = false;
            this.openModal({
              type: 'confirmSessionImport',
              fileName: files[0].name,
              jsonText,
              plan,
            });
            this.render({ skipModal: true });
            return;
          }
          if (jsonType === 'free-session') {
            const plan = this.#store.planFreeSessionImport(jsonText, {
              idGenerator: (prefix) => this.generateId(prefix),
            });
            this.#isSubmitting = false;
            this.openModal({
              type: 'confirmFreeSessionImport',
              fileName: files[0].name,
              jsonText,
              plan,
            });
            this.render({ skipModal: true });
            return;
          }
          const plan = this.#store.planBatchSessionImport(jsonTexts, {
            sourceKind: 'backup',
            idGenerator: (prefix) => this.generateId(prefix),
          });
          this.#isSubmitting = false;
          this.openModal({
            type: 'confirmBatchImport',
            sourceKind: 'backup',
            fileNames: [files[0].name],
            jsonTexts,
            plan,
            selectedConflictMode: plan.hasAnyConflict() ? 'skip' : 'add',
          });
          this.render({ skipModal: true });
          return;
        }

        const plan = this.#store.planBatchSessionImport(jsonTexts, {
          sourceKind: 'files',
          idGenerator: (prefix) => this.generateId(prefix),
        });
        this.#isSubmitting = false;
        this.openModal({
          type: 'confirmBatchImport',
          sourceKind: 'files',
          fileNames: files.map((file) => file.name),
          jsonTexts,
          plan,
          selectedConflictMode: plan.hasAnyConflict() ? 'skip' : 'add',
        });
        this.render({ skipModal: true });
      })
      .catch((err) => {
        this.#isSubmitting = false;
        const msg = err instanceof Error ? err.message : String(err);
        if (this.#activeModal?.type === 'initialSelf') {
          this.#activeModal.errorMessage = `JSONインポート失敗: ${msg}`;
        } else {
          this.#inlineBannerError = `JSONインポート失敗: ${msg}`;
        }
        this.showToast(`JSONインポート失敗: ${msg}`, { isError: true });
        this.render();
        this.applyPendingPwaReloadIfSafe();
      });
  }

  /**
   * 検証済みの全バックアップJSONで端末内のローカルデータを一括上書き復元し、画面状態と統計絞り込みを初期化する。
   * 起動エラー復旧画面の確認モーダルおよび単一バックアップJSON取込確認モーダルの `上書き復元する` 操作で共用する。
   * @param {string} jsonText 復元対象の全バックアップJSON文字列
   */
  executeBackupOverwriteRestore(jsonText) {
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
    this.prepareInitialSelfModalIfEmpty();
    this.showToast('JSONバックアップを復元しました。');
    this.render();
  }

  /**
   * メイン画面領域のフォーム送信イベント（プレイヤー新規追加・アカウント認証・表示名更新・追加連携）を処理する。
   * 処理中フラグで二重送信を抑止しながらドメインまたはクラウドクライアントへ委譲する。
   * @param {SubmitEvent} event フォーム送信イベント
   */
  handleRootSubmit(event) {
    const form = event.target;
    const formName = form?.dataset?.form;
    if (!formName) return;

    if (formName === 'account-otp-request') {
      event.preventDefault();
      const fd = new FormData(form);
      void this.handleAccountOtpRequest({
        email: String(fd.get('email') ?? ''),
        linkToCurrentUser: false,
      });
      return;
    }

    if (formName === 'account-otp-verify') {
      event.preventDefault();
      const fd = new FormData(form);
      void this.handleAccountOtpVerify({
        code: String(fd.get('code') ?? ''),
        linkToCurrentUser: false,
      });
      return;
    }

    if (formName === 'account-link-otp-request') {
      event.preventDefault();
      const fd = new FormData(form);
      void this.handleAccountOtpRequest({
        email: String(fd.get('email') ?? ''),
        linkToCurrentUser: true,
      });
      return;
    }

    if (formName === 'account-link-otp-verify') {
      event.preventDefault();
      const fd = new FormData(form);
      void this.handleAccountOtpVerify({
        code: String(fd.get('code') ?? ''),
        linkToCurrentUser: true,
      });
      return;
    }

    if (formName === 'account-update-display-name') {
      event.preventDefault();
      const fd = new FormData(form);
      void this.handleAccountDisplayNameUpdate(
        String(fd.get('displayName') ?? '')
      );
      return;
    }

    if (formName === 'account-friend-search') {
      event.preventDefault();
      const fd = new FormData(form);
      void this.handleFriendSearch(String(fd.get('friendCode') ?? ''));
      return;
    }

    if (formName !== 'add-player') return;
    event.preventDefault();
    if (this.isCloudSyncActive()) {
      const fd = new FormData(form);
      void this.handleCloudAddGuest(String(fd.get('name') ?? ''));
      return;
    }
    if (this.#isSubmitting) return;
    this.#isSubmitting = true;
    try {
      const fd = new FormData(form);
      const name = String(fd.get('name') ?? '');
      this.#store.addPlayer({
        id: this.generateId('p'),
        name,
      });
      this.#isSubmitting = false;
      this.showToast(`「${name.trim()}」を台帳へ追加しました。`);
      this.render();
    } catch (err) {
      this.#isSubmitting = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.#inlineBannerError = msg;
      this.showToast(msg, { isError: true });
      this.render();
    } finally {
      this.#isSubmitting = false;
      this.applyPendingPwaReloadIfSafe();
    }
  }

  /**
   * クラウド非同期操作を二重送信抑止（`#isSubmitting`）と統一エラー通知付きで実行する。
   * 処理中は全送信ボタンを非活性・`aria-busy="true"` とし、二重送信要求時は進行中の `#lastCloudActionPromise` を上書きせず `null` を返す。
   * 失敗時はエラーを握り潰さずインラインバナーおよびトーストへ明示通知する。
   * @param {() => Promise<any>} taskFn 実行する非同期処理
   * @param {{ modalErrorTarget?: 'initialSelf'|'cloudInitialSync'|'deleteAccount'|'syncConflict'|'publicShare'|'publicShareOpen'|'publicShareJoin'|'friendDetail'|'guestClaimCreate'|'duplicateSharedSession'|null }} [options] モーダル内エラー表示オプション
   * @returns {Promise<{ ok: boolean, value?: any, error?: Error }>|null} 実行結果 Promise（二重送信抑止時は `null`）
   */
  runCloudAction(taskFn, options = {}) {
    if (this.#isSubmitting) return null;
    const actionPromise = (async () => {
      this.#isSubmitting = true;
      this.#inlineBannerError = null;
      if (
        options.modalErrorTarget &&
        this.#activeModal &&
        this.#activeModal.type === options.modalErrorTarget
      ) {
        this.#activeModal.errorMessage = null;
      }
      this.render();
      try {
        const value = await taskFn();
        this.#isSubmitting = false;
        this.render();
        return { ok: true, value };
      } catch (err) {
        this.#isSubmitting = false;
        const error = err instanceof Error ? err : new Error(String(err));
        const msg = error.message;
        if (
          options.modalErrorTarget &&
          this.#activeModal &&
          this.#activeModal.type === options.modalErrorTarget
        ) {
          this.#activeModal.errorMessage = msg;
        } else {
          this.#inlineBannerError = msg;
        }
        this.showToast(msg, { isError: true });
        this.render();
        return { ok: false, error };
      } finally {
        this.#isSubmitting = false;
        this.applyPendingPwaReloadIfSafe();
      }
    })();
    this.#lastCloudActionPromise = actionPromise;
    return actionPromise;
  }

  /**
   * 自動再取得（`preserveViewState: true`）でストアを更新した後に、
   * 現在のフィルター・通算成績対象プレイヤー・グラフ選択状態のうち消失したルール ID・プレイヤー ID・対象年のみを整合整理する。
   */
  reconcileViewStateAfterBootstrap() {
    if (
      this.#sessionListFilter.ruleId !== '' &&
      this.#sessionListFilter.ruleId !== GameSession.POINT_INPUT_FILTER_ID &&
      !this.#store.rules().has(this.#sessionListFilter.ruleId) &&
      !this.#store.freeRules().has(this.#sessionListFilter.ruleId)
    ) {
      this.#sessionListFilter.ruleId = '';
    }
    if (this.#sessionListFilter.selfOnly && this.#store.selfPlayer() === null) {
      this.#sessionListFilter.selfOnly = false;
    }

    if (this.#statsGameFormat === 'FREE') {
      if (
        this.#statsFilter.ruleId !== '' &&
        (!this.#store.freeRules().has(this.#statsFilter.ruleId) ||
          this.#store.freeRules().getById(this.#statsFilter.ruleId).tablePlayerCount() !==
            this.#statsFreeTableSize)
      ) {
        this.#statsFilter.ruleId = '';
      }
    } else if (
      this.#statsFilter.ruleId !== '' &&
      this.#statsFilter.ruleId !== GameSession.POINT_INPUT_FILTER_ID &&
      !this.#store.rules().has(this.#statsFilter.ruleId)
    ) {
      this.#statsFilter.ruleId = '';
    }
    if (this.#statsFilter.participantIds.length > 0) {
      this.#statsFilter.participantIds = this.#statsFilter.participantIds.filter((pid) =>
        this.#store.players().has(pid)
      );
    }

    if (this.#statsGameFormat === 'FREE') {
      if (this.#careerTrendYear !== null || this.#careerTrendSelectedKey !== null) {
        if (
          this.#statsFilter.period === 'custom' &&
          (this.#statsFilter.startDateBadInput || this.#statsFilter.endDateBadInput)
        ) {
          return;
        }
        const detail = this.#store.freeCareerDetail(this.buildFreeStatsFilterCriteria());
        const yearlyStats = detail.yearlyStats();
        if (yearlyStats.isEmpty()) {
          this.#careerTrendYear = null;
          this.#careerTrendSelectedKey = null;
          return;
        }
        if (this.#careerTrendYear !== null && !yearlyStats.hasYear(this.#careerTrendYear)) {
          this.#careerTrendYear = null;
          this.#careerTrendSelectedKey = null;
          return;
        }
        if (this.#careerTrendSelectedKey !== null) {
          const trendView = this.resolveCareerTrendView(detail);
          const keyStillExists =
            trendView.granularity === 'yearly'
              ? trendView.yearlyStats.hasYear(this.#careerTrendSelectedKey)
              : trendView.activeMonthlyStats !== null &&
                trendView.activeMonthlyStats.findByYearMonth(this.#careerTrendSelectedKey) !== null;
          if (!keyStillExists) {
            this.#careerTrendSelectedKey = null;
          }
        }
      }
      return;
    }

    if (
      this.#careerPlayerId !== null &&
      !this.#store.players().has(this.#careerPlayerId)
    ) {
      this.#careerPlayerId = null;
      this.resetCareerTrendSelection();
      return;
    }

    if (this.#careerTrendYear !== null || this.#careerTrendSelectedKey !== null) {
      const targetPlayer = this.#store.resolveCareerTargetPlayer(this.#careerPlayerId);
      if (targetPlayer === null) {
        this.resetCareerTrendSelection();
        return;
      }
      if (
        this.#statsFilter.period === 'custom' &&
        (this.#statsFilter.startDateBadInput || this.#statsFilter.endDateBadInput)
      ) {
        return;
      }
      const criteria = this.buildStatsFilterCriteria();
      const detail = this.#store.playerCareerDetail({
        ...criteria,
        playerId: targetPlayer.id(),
      });
      const yearlyStats = detail.yearlyStats();
      if (yearlyStats.isEmpty()) {
        this.#careerTrendYear = null;
        this.#careerTrendSelectedKey = null;
        return;
      }
      if (this.#careerTrendYear !== null && !yearlyStats.hasYear(this.#careerTrendYear)) {
        this.#careerTrendYear = null;
        this.#careerTrendSelectedKey = null;
        return;
      }
      if (this.#careerTrendSelectedKey !== null) {
        const trendView = this.resolveCareerTrendView(detail);
        const keyStillExists =
          trendView.granularity === 'yearly'
            ? trendView.yearlyStats.hasYear(this.#careerTrendSelectedKey)
            : trendView.activeMonthlyStats !== null &&
              trendView.activeMonthlyStats.findByYearMonth(this.#careerTrendSelectedKey) !== null;
        if (!keyStillExists) {
          this.#careerTrendSelectedKey = null;
        }
      }
    }
  }

  /**
   * クラウド `bootstrap` 応答をローカルストアへ2段階整合性検証付きで反映し、画面ドラフト・統計状態を同期する。
   * `preserveViewState: true`（自動再取得時）は選択中の対局・検索語・フィルター・通算成績表示状態を維持し、消失した参照 ID のみ整合整理する。
   * @param {object} bootstrap `GET /api/v1/sync/bootstrap` 応答
   * @param {{ preserveViewState?: boolean }} [options] 反映オプション
   */
  applyBootstrapToLocalStore(bootstrap, { preserveViewState = false } = {}) {
    const previousSessionId = preserveViewState ? this.#store.currentSession()?.id() ?? null : null;
    const previousFreeSessionId = preserveViewState
      ? this.#store.currentFreeSession()?.id() ?? null
      : null;
    const previousSessionKind = preserveViewState ? this.#activeSessionKind : 'set';
    if (
      bootstrap &&
      typeof bootstrap === 'object' &&
      Array.isArray(bootstrap.guestClaims) &&
      Number.isSafeInteger(bootstrap.pendingApprovalCount)
    ) {
      this.#cloudClient.applyBootstrapToStore(this.#store, bootstrap, {
        pendingMutationQueue: this.#pendingMutationQueue,
        preserveCurrentSelections: preserveViewState,
      });
    } else {
      const jsonText = this.#cloudClient.buildLocalStoreJsonFromBootstrap(bootstrap);
      this.#store.importJson(jsonText, { confirmed: true });
    }
    this.#bootError = null;
    if (preserveViewState) {
      if (previousSessionId !== null && this.#store.sessions().has(previousSessionId)) {
        this.#store.selectSession(previousSessionId);
      }
      if (
        previousFreeSessionId !== null &&
        this.#store.freeSessions().has(previousFreeSessionId)
      ) {
        this.#store.selectFreeSession(previousFreeSessionId);
      }
      this.#activeSessionKind = previousSessionKind;
      this.reconcileViewStateAfterBootstrap();
    } else {
      this.#playerLedgerQuery = '';
      this.#playerLedgerLimit = 20;
      this.resetAllStatsState();
    }
    this.resetInlineDraftForCurrentSession();
    const user = this.#cloudClient.currentUser();
    this.#accountDisplayNameDraft = user ? user.displayName : null;
  }

  /**
   * ログイン完了直後の初回同期フロー（`RULE-CLD-003`）を実行する。
   * 端末内に既存ローカルデータがある場合は自動上書きせず2択の統合確認モーダルを開き、空の場合は確認モーダルを省略して自動で `bootstrap` を読み込む。
   */
  async completeCloudLoginFlow() {
    this.#accountOtpLoginState = { email: '', challengeId: null, expiresAt: null };
    this.#accountOtpLinkState = { email: '', challengeId: null, expiresAt: null };

    if (this.#cloudClient.hasLocalUserData(this.#store)) {
      const bootstrap = await this.#cloudClient.getBootstrap();
      const user = this.#cloudClient.currentUser();
      this.#accountDisplayNameDraft = user ? user.displayName : null;
      this.#pendingCloudSyncSummary = this.#cloudClient.summarizeBootstrapData(bootstrap);
      this.#pendingCloudInitialSync = true;
      this.showToast('ログインしました。ローカルデータの同期方式を選択してください。');
      this.openModal({
        type: 'cloudInitialSync',
        step: 'choose',
        errorMessage: null,
      });
      return;
    }

    this.#pendingCloudInitialSync = false;
    this.#pendingCloudSyncSummary = null;
    const bootstrap = await this.#cloudClient.getBootstrap();
    this.applyBootstrapToLocalStore(bootstrap);
    if (this.#activeModal?.type === 'initialSelf') {
      this.closeModal({ deferPwaReload: true, force: true });
    }
    this.showToast('ログインし、クラウドデータを読み込みました。');
    if (this.#pendingShareToken !== null) {
      await this.resumePendingShareAfterLogin();
    }
  }

  /**
   * 未ログイン時または初回統合待ちで保留していた共有 URL トークン（`#pendingShareToken`）に対し、
   * ログイン・初回同期完了直後に自動で対局共有表示（既参加なら通常対局画面、未参加＋参加希望ならゲスト枠選択モーダル）へ復帰する（`RULE-CLD-011`）。
   */
  async resumePendingShareAfterLogin() {
    const token = this.#pendingShareToken;
    if (!token) {
      return;
    }
    const openGuestJoinModal = this.#pendingShareClaimAfterLogin;
    this.#pendingShareToken = null;
    this.#pendingShareClaimAfterLogin = false;
    try {
      await this.executeOpenPublicShare(token, { openGuestJoinModal });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.#inlineBannerError = msg;
      this.showToast(msg, { isError: true });
    }
  }

  /**
   * ログアウト・アカウント削除時に Phase 2・Phase 3 の画面一時状態、WebSocket 接続、および未送信キューをすべてクリアする。
   */
  resetPhase2CloudUiState() {
    this.#sessionRoomConnection.disconnect();
    this.#roomConnectBlockedSessionId = null;
    this.#pendingMutationQueue.clear();
    this.#friendSearchQuery = '';
    this.#friendSearchResult = null;
    this.#guestClaimConflictState = null;
    this.#publicShareUrls.clear();
    this.#readOnlyShareState = null;
    this.#pendingShareToken = null;
    this.#pendingShareClaimAfterLogin = false;
    this.#inlineBannerNotice = null;
  }

  /**
   * メールワンタイムコード（OTP）送信リクエストを実行する（未ログイン時ログイン用・ログイン時追加連携用共用）。
   * @param {{ email: string, linkToCurrentUser: boolean }} params 送信パラメータ
   * @returns {Promise<any>} 実行結果
   */
  async handleAccountOtpRequest(params) {
    const trimmedEmail = String(params.email ?? '').trim();
    if (params.linkToCurrentUser) {
      this.#accountOtpLinkState.email = trimmedEmail;
    } else {
      this.#accountOtpLoginState.email = trimmedEmail;
    }
    return this.runCloudAction(async () => {
      const result = await this.#cloudClient.requestOtp(trimmedEmail);
      if (params.linkToCurrentUser) {
        this.#accountOtpLinkState = {
          email: trimmedEmail,
          challengeId: result.challengeId,
          expiresAt: result.expiresAt,
        };
      } else {
        this.#accountOtpLoginState = {
          email: trimmedEmail,
          challengeId: result.challengeId,
          expiresAt: result.expiresAt,
        };
      }
      this.showToast('6桁の認証コードを送信しました。');
      return result;
    });
  }

  /**
   * メールワンタイムコード（OTP）検証を実行し、ログイン完了処理または追加認証連携を確定する。
   * @param {{ code: string, linkToCurrentUser: boolean }} params 検証パラメータ
   * @returns {Promise<any>} 実行結果
   */
  async handleAccountOtpVerify(params) {
    return this.runCloudAction(async () => {
      const state = params.linkToCurrentUser
        ? this.#accountOtpLinkState
        : this.#accountOtpLoginState;
      const selfPlayer = this.#store.selfPlayer();
      const result = await this.#cloudClient.verifyOtp({
        challengeId: state.challengeId ?? '',
        code: params.code,
        displayName: params.linkToCurrentUser ? null : selfPlayer ? selfPlayer.name() : null,
        linkToCurrentUser: params.linkToCurrentUser,
      });

      if (params.linkToCurrentUser) {
        this.#accountOtpLinkState = { email: '', challengeId: null, expiresAt: null };
        await this.#cloudClient.getAccount();
        this.showToast('メールアドレスをアカウントへ追加連携しました。');
        return result;
      }

      await this.completeCloudLoginFlow();
      return result;
    });
  }

  /**
   * 注入された `appleAuthProvider` 経由で Sign in with Apple によるログインまたは追加認証連携を実行する。
   * プロバイダ未提供環境では暗黙補完せず明示エラーを通知する。
   * @param {{ linkToCurrentUser: boolean, modalErrorTarget?: 'initialSelf'|'cloudInitialSync'|'deleteAccount'|'syncConflict'|'publicShare'|'publicShareOpen'|'publicShareJoin'|'friendDetail'|null }} params 実行モードおよびモーダル内エラー表示対象
   * @returns {Promise<any>} 実行結果
   */
  async handleAccountAppleAuth(params) {
    return this.runCloudAction(
      async () => {
        const credentials = await this.#cloudClient.obtainAppleCredentials();
        const selfPlayer = this.#store.selfPlayer();
        const displayName =
          credentials.displayName ?? (!params.linkToCurrentUser && selfPlayer ? selfPlayer.name() : null);
        const result = await this.#cloudClient.authenticateWithApple({
          idToken: credentials.idToken,
          authorizationCode: credentials.authorizationCode,
          displayName,
          linkToCurrentUser: params.linkToCurrentUser,
        });

        if (params.linkToCurrentUser) {
          await this.#cloudClient.getAccount();
          this.showToast('Sign in with Apple をアカウントへ追加連携しました。');
          return result;
        }

        await this.completeCloudLoginFlow();
        return result;
      },
      { modalErrorTarget: params.modalErrorTarget ?? null }
    );
  }

  /**
   * ログイン中アカウントの表示名を楽観ロック付き（`PATCH /api/v1/account`）で更新する。
   * 更新成功時および `409 Conflict` 最新プロフィール同期時はローカルストアの本人表示名も即時同期する（同名衝突時は一意サフィックス付与で並存維持）。
   * @param {string} displayName 更新後の表示名
   * @returns {Promise<any>} 実行結果
   */
  async handleAccountDisplayNameUpdate(displayName) {
    this.#accountDisplayNameDraft = String(displayName ?? '');
    return this.runCloudAction(async () => {
      const currentUser = this.#cloudClient.currentUser();
      if (!currentUser) {
        throw new Error('表示名を更新するにはログインが必要です。');
      }
      const baseVersion = currentUser.lockVersion;
      try {
        const result = await this.#cloudClient.updateDisplayName(displayName, baseVersion);
        this.#accountDisplayNameDraft = result.user.displayName;
        if (this.isCloudSyncActive()) {
          this.syncLocalPlayersWithCloudState();
        }
        this.showToast('表示名を更新しました。');
        return result;
      } catch (err) {
        if (err && err.status === 409) {
          const latestUser = this.#cloudClient.currentUser();
          this.#accountDisplayNameDraft = latestUser ? latestUser.displayName : null;
          if (this.isCloudSyncActive()) {
            this.syncLocalPlayersWithCloudState();
          }
        }
        throw err;
      }
    });
  }

  /**
   * クラウド最新状態（`GET /api/v1/sync/bootstrap`）を再取得してアカウント情報・ローカルストア・承認待ち件数バッジを最新化する。
   * 未送信キューが残存する場合は先に未送信キュー同期を実行し、未解消・競合・永久エラー時は `bootstrap` 上書きを行わず警告または競合解決モーダルで停止する。
   * @returns {Promise<any>} 実行結果
   */
  handleAccountRefreshBootstrap() {
    if (this.#isSubmitting || this.#pendingMutationQueue.isFlushing()) {
      return null;
    }
    const refreshFlow = (async () => {
      if (this.#pendingMutationQueue.hasConflict()) {
        this.openConflictModal();
        const msg = '未解決の同期競合があるため、先に競合を解決してください。';
        this.showToast(msg, { isError: true });
        return { ok: false, status: 'conflict' };
      }
      if (this.#pendingMutationQueue.hasPermanentError()) {
        const permErr = this.#pendingMutationQueue.lastError();
        const msg = `未解決の同期エラーが残っているため最新情報の再取得を停止しました: ${permErr ? permErr.message : ''}`;
        this.#inlineBannerError = msg;
        this.showToast(msg, { isError: true });
        this.render({ skipModal: true });
        return { ok: false, status: 'error', error: permErr };
      }
      if (this.#pendingMutationQueue.count() > 0) {
        if (!this.isNavigatorOnline()) {
          const msg =
            'オフライン状態で未送信の変更が残っているため、オンライン復帰後に再取得してください。';
          this.#inlineBannerError = msg;
          this.showToast(msg, { isError: true });
          this.render({ skipModal: true });
          return { ok: false, status: 'deferred' };
        }
        const flushRes = await this.flushPendingMutations({ userInitiated: true });
        if (
          !flushRes ||
          flushRes.status !== 'completed' ||
          this.#pendingMutationQueue.count() > 0
        ) {
          return { ok: false, ...(flushRes ?? {}) };
        }
      }

      return await this.runCloudAction(async () => {
        const bootstrap = await this.#cloudClient.getBootstrap();
        if (!this.#pendingCloudInitialSync) {
          const alreadySyncedAsCurrentUser =
            typeof bootstrap.account?.user?.userId === 'string' &&
            this.#store.selfPlayerId() === bootstrap.account.user.userId;
          const hasCloudData =
            bootstrap.guests.length > 0 ||
            bootstrap.rules.length > 0 ||
            bootstrap.sessions.length > 0 ||
            (bootstrap.freeRules ?? []).length > 0 ||
            (bootstrap.freeSessions ?? []).length > 0 ||
            bootstrap.friends.some((f) => f.friendStatus === 'ACCEPTED');
          if (
            hasCloudData ||
            alreadySyncedAsCurrentUser ||
            !this.#cloudClient.hasLocalUserData(this.#store)
          ) {
            this.applyBootstrapToLocalStore(bootstrap);
          }
        }
        const user = this.#cloudClient.currentUser();
        this.#accountDisplayNameDraft = user ? user.displayName : null;
        this.showToast('クラウドの最新状態を取得しました。');
        return bootstrap;
      });
    })();
    this.#lastCloudActionPromise = refreshFlow;
    return refreshFlow;
  }

  /**
   * イベント駆動（フォアグラウンド復帰・`00500` 表示・`アカウント` タブ表示）でクールダウン（既定15秒）経過時に最新クラウド状態（`GET /api/v1/sync/bootstrap`）を自動再取得する（`RULE-CLD-008`）。
   * ログイン済み・オンライン・未送信キュー0件・競合/永久エラーなし・モーダル非表示・閲覧専用モード外の安全条件をすべて満たす場合のみ実行し、
   * 応答到達時にモーダル開放やキュー追加が発生していれば安全に上書きをスキップする。
   * 通信一時障害はエラーバナー対象外とし、`401` 認証失効および応答不整合エラーのみ明示通知する。
   * @param {{ force?: boolean }} [options] 自動再取得オプション
   * @returns {Promise<{ status: string, bootstrap?: object, error?: Error }>} 実行結果
   */
  refreshCloudStateIfStale(options = {}) {
    const force = Boolean(options?.force);
    const isSafeToRefresh = () =>
      this.#bootError === null &&
      this.isCloudSyncActive() &&
      this.isNavigatorOnline() &&
      this.#pendingMutationQueue.count() === 0 &&
      !this.#pendingMutationQueue.hasConflict() &&
      !this.#pendingMutationQueue.hasPermanentError() &&
      !this.#pendingMutationQueue.isFlushing() &&
      this.#activeModal === null &&
      this.#unitPriceKeypad === null &&
      this.#feePaidKeypad === null &&
      !this.isReadOnlyShareMode() &&
      !this.#isSubmitting;

    if (!isSafeToRefresh()) {
      const skipped = Promise.resolve({ status: 'skipped-precondition' });
      this.#lastAutoRefreshPromise = skipped;
      return skipped;
    }
    if (this.#autoRefreshPromise !== null) {
      return this.#autoRefreshPromise;
    }
    if (!force) {
      const lastSyncedAt = this.#cloudClient.lastBootstrapSyncedAt();
      if (lastSyncedAt !== null && Date.now() - lastSyncedAt < this.#autoRefreshCooldownMs) {
        const skipped = Promise.resolve({ status: 'skipped-cooldown' });
        this.#lastAutoRefreshPromise = skipped;
        return skipped;
      }
    }

    const task = (async () => {
      try {
        const bootstrap = await this.#cloudClient.getBootstrap();
        if (!isSafeToRefresh()) {
          return { status: 'skipped-unsafe-after-fetch' };
        }
        const alreadySyncedAsCurrentUser =
          typeof bootstrap.account?.user?.userId === 'string' &&
          this.#store.selfPlayerId() === bootstrap.account.user.userId;
        const hasCloudData =
          bootstrap.guests.length > 0 ||
          bootstrap.rules.length > 0 ||
          bootstrap.sessions.length > 0 ||
          (bootstrap.freeRules ?? []).length > 0 ||
          (bootstrap.freeSessions ?? []).length > 0 ||
          bootstrap.friends.some((f) => f.friendStatus === 'ACCEPTED');
        if (
          hasCloudData ||
          alreadySyncedAsCurrentUser ||
          !this.#cloudClient.hasLocalUserData(this.#store)
        ) {
          this.applyBootstrapToLocalStore(bootstrap, { preserveViewState: true });
        }
        const user = this.#cloudClient.currentUser();
        this.#accountDisplayNameDraft = user ? user.displayName : null;
        this.render({ skipModal: true });
        return { status: 'refreshed', bootstrap };
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        const status = err && typeof err.status === 'number' ? err.status : null;
        const code = err && typeof err.code === 'string' ? err.code : '';
        const isTemporaryNetworkFailure =
          code === 'NETWORK_ERROR' ||
          status === 0 ||
          status === 408 ||
          status === 429 ||
          (status !== null && status >= 500);
        if (isTemporaryNetworkFailure) {
          return { status: 'failed-temporary', error };
        }
        if (status === 401) {
          this.#accountOtpLoginState = { email: '', challengeId: null, expiresAt: null };
          this.#accountOtpLinkState = { email: '', challengeId: null, expiresAt: null };
          this.#accountDisplayNameDraft = null;
          this.#pendingCloudInitialSync = false;
          this.#pendingCloudSyncSummary = null;
          this.resetPhase2CloudUiState();
          this.#inlineBannerError = `ログインセッションの有効期限が切れました。再度ログインしてください: ${error.message}`;
        } else {
          this.#inlineBannerError = `クラウド状態の自動同期に失敗しました: ${error.message}`;
        }
        this.showToast(this.#inlineBannerError, { isError: true });
        this.render({ skipModal: true });
        return { status: 'failed', error };
      } finally {
        this.#autoRefreshPromise = null;
      }
    })();

    this.#autoRefreshPromise = task;
    this.#lastAutoRefreshPromise = task;
    return task;
  }

  /**
   * ログアウト（`POST /api/v1/auth/logout`）を実行して認証トークンと同期状態を破棄し、未ログイン状態へ復帰する。
   * @returns {Promise<any>} 実行結果
   */
  async handleAccountLogout() {
    return this.runCloudAction(async () => {
      const result = await this.#cloudClient.logout();
      this.#accountOtpLoginState = { email: '', challengeId: null, expiresAt: null };
      this.#accountOtpLinkState = { email: '', challengeId: null, expiresAt: null };
      this.#accountDisplayNameDraft = null;
      this.#pendingCloudInitialSync = false;
      this.#pendingCloudSyncSummary = null;
      this.resetPhase2CloudUiState();
      this.showToast('ログアウトしました。');
      return result;
    });
  }

  /**
   * 初回ローカルデータ統合選択モーダルで「現在の端末データをクラウドへアップロードして統合する」を実行する（`RULE-CLD-003`）。
   * 通信失敗時は既存ローカルデータを破棄せずモーダル内エラーとして明示通知し、同期を中断する。
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudInitialUpload() {
    return this.runCloudAction(
      async () => {
        const uploaded = await this.#cloudClient.initialUpload(this.#store);
        const bootstrap = await this.#cloudClient.getBootstrap();
        this.applyBootstrapToLocalStore(bootstrap);
        this.#pendingCloudInitialSync = false;
        this.#pendingCloudSyncSummary = null;
        this.closeModal({ deferPwaReload: true, force: true });
        const totalUploadedSessions =
          Number(uploaded.uploaded.sessionCount ?? 0) +
          Number(uploaded.uploaded.freeSessionCount ?? 0);
        this.showToast(
          `ローカルデータをクラウドへ統合しました（対局 ${totalUploadedSessions}件・ゲスト ${uploaded.uploaded.guestCount}人）。`
        );
        if (this.#pendingShareToken !== null) {
          await this.resumePendingShareAfterLogin();
        }
        return uploaded;
      },
      { modalErrorTarget: 'cloudInitialSync' }
    );
  }

  /**
   * 初回ローカルデータ統合選択モーダルで「クラウド側のデータのみ読み込む」の上書き確定を実行する（`RULE-CLD-003`）。
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudInitialDownload() {
    return this.runCloudAction(
      async () => {
        const bootstrap = await this.#cloudClient.getBootstrap();
        this.applyBootstrapToLocalStore(bootstrap);
        this.#pendingCloudInitialSync = false;
        this.#pendingCloudSyncSummary = null;
        this.closeModal({ deferPwaReload: true, force: true });
        this.showToast('クラウド側のデータを読み込みました。');
        if (this.#pendingShareToken !== null) {
          await this.resumePendingShareAfterLogin();
        }
        return bootstrap;
      },
      { modalErrorTarget: 'cloudInitialSync' }
    );
  }

  /**
   * 4段階アカウント削除確認モーダルからの削除確定（`DELETE /api/v1/account`）を実行する（`RULE-CLD-004`）。
   * 同意チェック未選択時は拒否し、削除確定後は認証状態・未送信キューを破棄して未ログイン状態へ復帰する。
   * @returns {Promise<any>} 実行結果
   */
  async handleAccountDeleteExecute() {
    return this.runCloudAction(
      async () => {
        if (!this.#activeModal || this.#activeModal.type !== 'deleteAccount' || !this.#activeModal.agreed) {
          throw new Error('アカウント削除の確認チェックを選択してください。');
        }
        const currentUser = this.#cloudClient.currentUser();
        const baseVersion =
          currentUser && Number.isSafeInteger(currentUser.lockVersion)
            ? currentUser.lockVersion
            : null;
        const result = await this.#cloudClient.deleteAccount(baseVersion);
        this.#accountOtpLoginState = { email: '', challengeId: null, expiresAt: null };
        this.#accountOtpLinkState = { email: '', challengeId: null, expiresAt: null };
        this.#accountDisplayNameDraft = null;
        this.#pendingCloudInitialSync = false;
        this.#pendingCloudSyncSummary = null;
        this.resetPhase2CloudUiState();
        this.closeModal({ deferPwaReload: true, force: true });
        this.showToast('アカウントを削除しました。未ログイン状態へ復帰しました。');
        return result;
      },
      { modalErrorTarget: 'deleteAccount' }
    );
  }

  /**
   * ログイン済みクラウド対局の更新コマンドを `PendingMutationQueue` へ永続積載し、オンライン時は即時 `flushPendingMutations()` を起動する（`RULE-CLD-008`）。
   * @param {string} sessionId 対象対局セッション ID
   * @param {string} commandType 対局更新コマンド区分
   * @param {object|null} payload コマンドペイロード
   * @returns {object|null} キューへ積載したコマンド（対象外時は `null`）
   */
  enqueueCloudSessionMutation(sessionId, commandType, payload) {
    if (!this.isCloudSyncActive()) {
      return null;
    }
    const meta = this.#cloudClient.sessionMeta(sessionId);
    if (!meta) {
      return null;
    }
    const mutationId = this.#cloudClient.generateMutationId();
    const enqueued = this.#pendingMutationQueue.enqueue({
      targetType: 'session',
      mutationId,
      sessionId,
      baseVersion: meta.lockVersion,
      commandType,
      payload,
    });
    if (
      this.isNavigatorOnline() &&
      !this.#pendingMutationQueue.hasConflict() &&
      !this.#pendingMutationQueue.hasPermanentError() &&
      !this.#pendingMutationQueue.isFlushing()
    ) {
      void this.flushPendingMutations();
    }
    return enqueued;
  }

  /**
   * ログイン済みクラウド管理対象フリー対局の更新コマンドを `PendingMutationQueue`（`targetType: 'free-session'`）へ永続積載し、オンライン時は即時 `flushPendingMutations()` を起動する（`RULE-FREE-009`・`RULE-CLD-008`）。
   * @param {string} freeSessionId 対象フリー対局セッション ID
   * @param {string} commandType フリー対局更新コマンド区分
   * @param {object|null} payload コマンドペイロード
   * @returns {object|null} キューへ積載したコマンド（対象外時は `null`）
   */
  enqueueCloudFreeSessionMutation(freeSessionId, commandType, payload) {
    if (!this.isCloudSyncActive()) {
      return null;
    }
    const meta = this.#cloudClient.freeSessionMeta(freeSessionId);
    if (!meta) {
      return null;
    }
    const mutationId = this.#cloudClient.generateMutationId();
    const enqueued = this.#pendingMutationQueue.enqueue({
      targetType: 'free-session',
      mutationId,
      freeSessionId,
      baseVersion: meta.lockVersion,
      commandType,
      payload,
    });
    if (
      this.isNavigatorOnline() &&
      !this.#pendingMutationQueue.hasConflict() &&
      !this.#pendingMutationQueue.hasPermanentError() &&
      !this.#pendingMutationQueue.isFlushing()
    ) {
      void this.flushPendingMutations();
    }
    return enqueued;
  }

  /**
   * 半荘追加・編集（`ADD_HALF_GAME` / `UPDATE_HALF_GAME`）のクラウド更新ペイロードをスロット番号基準で構築し未送信キューへ積載する。
   * @param {import('../domain/GameSession.js').GameSession} session 対象対局セッション
   * @param {'ADD_HALF_GAME'|'UPDATE_HALF_GAME'} commandType コマンド区分
   * @param {string} halfGameId 半荘 ID
   * @param {Array<object>} entries 検証済み半荘明細（4人セット4明細・3人セット3明細）
   */
  enqueueCloudHalfGameMutation(session, commandType, halfGameId, entries) {
    if (!this.isCloudSyncActive() || this.#cloudClient.sessionMeta(session.id()) === null) {
      return;
    }
    const cloudEntries = entries.map((e) => {
      const slotNo = this.#cloudClient.resolveSlotNoForLocalPlayer(session.id(), e.playerId);
      if (session.isPointInput()) {
        return {
          slotNo,
          tiePriorityOrder: e.seatOrder,
          directPointTenth: e.directPoint.tenths(),
          yakitori: false,
        };
      }
      return {
        slotNo,
        tiePriorityOrder: e.seatOrder,
        rawScoreAmount: e.rawScore.value(),
        tobiTargetSlotNo: e.bustedBy
          ? this.#cloudClient.resolveSlotNoForLocalPlayer(session.id(), e.bustedBy)
          : null,
        yakitori: Boolean(e.yakitori),
      };
    });
    this.enqueueCloudSessionMutation(session.id(), commandType, {
      halfGameId,
      entries: cloudEntries,
    });
  }

  /**
   * `PendingMutationQueue` の未送信変更コマンドを FIFO 順でクラウドへ送信し、適用結果・一時障害・`409 Conflict`・永久エラーを UI へ反映する（`RULE-CLD-008`・`009`）。
   * 未送信キューが空の状態で手動再同期（`userInitiated: true`）が実行された場合は現在対局の最新スナップショットを再取得する。
   * @param {{ userInitiated?: boolean }} [options] 実行オプション
   * @returns {Promise<object>} 同期実行結果
   */
  async flushPendingMutations(options = {}) {
    const { userInitiated = false } = options;
    if (!this.isCloudSyncActive()) {
      return { status: 'skipped', flushedCount: 0 };
    }
    if (this.#pendingMutationQueue.isFlushing()) {
      return this.#lastSyncFlushPromise ?? { status: 'busy', flushedCount: 0 };
    }
    if (this.#pendingMutationQueue.hasConflict()) {
      this.openConflictModal();
      return {
        status: 'conflict',
        flushedCount: 0,
        conflict: this.#pendingMutationQueue.conflict(),
      };
    }
    if (this.#pendingMutationQueue.hasPermanentError()) {
      const permErr = this.#pendingMutationQueue.lastError();
      if (userInitiated && permErr) {
        this.#inlineBannerError = `クラウド同期エラー: ${permErr.message}`;
        this.showToast(this.#inlineBannerError, { isError: true });
        this.render({ skipModal: true });
      }
      return { status: 'error', flushedCount: 0, error: permErr };
    }
    if (this.#pendingMutationQueue.count() === 0) {
      if (userInitiated) {
        this.#roomConnectBlockedSessionId = null;
        if (this.isViewingFreeSession()) {
          const currentFree = this.#store.currentFreeSession();
          if (currentFree && this.#cloudClient.freeSessionMeta(currentFree.id()) !== null) {
            const refreshPromise = this.runCloudAction(async () => {
              const res = await this.#cloudClient.getFreeSession(currentFree.id());
              this.#cloudClient.applyFreeSessionSnapshotToStore(this.#store, res.freeSession);
              this.#store.selectFreeSession(res.freeSession.freeSessionId);
              this.#activeSessionKind = 'free';
              this.showToast('クラウドの最新状態と同期しました。');
              return { status: 'refreshed', flushedCount: 0, freeSession: res.freeSession };
            });
            if (refreshPromise) {
              this.#lastSyncFlushPromise = refreshPromise;
              return refreshPromise;
            }
          }
        } else {
          const currentSession = this.#store.currentSession();
          if (currentSession && this.#cloudClient.sessionMeta(currentSession.id()) !== null) {
            const refreshPromise = this.runCloudAction(async () => {
              const res = await this.#cloudClient.getSession(currentSession.id());
              this.#cloudClient.applySessionSnapshotToStore(this.#store, res.session);
              this.resetInlineDraftForCurrentSession();
              this.showToast('クラウドの最新状態と同期しました。');
              return { status: 'refreshed', flushedCount: 0, session: res.session };
            });
            if (refreshPromise) {
              this.#lastSyncFlushPromise = refreshPromise;
              return refreshPromise;
            }
          }
        }
      }
      return { status: 'idle', flushedCount: 0 };
    }

    const flushPromise = (async () => {
      const transportClient = this.createMutationTransportClient();
      const flushTask = this.#pendingMutationQueue.flush(transportClient, {
        onApplied: (outcome, mutation) => {
          if (mutation.targetType === 'free-session') {
            if (outcome && outcome.deleted === true) {
              this.#cloudClient.removeFreeSessionFromStore(this.#store, mutation.sessionId);
              if (
                (this.#activeScreen === '00100' || this.#activeScreen === '00200') &&
                this.#activeSessionKind === 'free' &&
                this.#store.currentFreeSession()?.id() === mutation.sessionId
              ) {
                this.setActiveScreen('00500');
              }
            } else if (
              outcome &&
              outcome.freeSession &&
              this.#pendingMutationQueue.countForFreeSession(mutation.sessionId) === 0
            ) {
              this.#cloudClient.applyFreeSessionSnapshotToStore(this.#store, outcome.freeSession);
            }
            return;
          }
          if (outcome && outcome.deleted === true) {
            this.#cloudClient.removeSessionFromStore(this.#store, mutation.sessionId);
            if (
              (this.#activeScreen === '00100' || this.#activeScreen === '00200') &&
              this.#activeSessionKind === 'set' &&
              this.#store.currentSession()?.id() === mutation.sessionId
            ) {
              this.setActiveScreen('00500');
            }
          } else if (
            outcome &&
            outcome.session &&
            this.#pendingMutationQueue.countForSession(mutation.sessionId, 'session') === 0
          ) {
            this.#cloudClient.applySessionSnapshotToStore(this.#store, outcome.session);
            if (this.#store.currentSession()?.id() === mutation.sessionId) {
              this.resetInlineDraftForCurrentSession();
            }
          }
        },
        onConflict: () => {
          this.showToast('他端末の更新と競合しました。解決方法を選択してください。', {
            isError: true,
          });
        },
        onTemporaryError: (error) => {
          if (userInitiated) {
            this.#inlineBannerError = `同期を一時保留しました（未同期保持）: ${error.message}`;
            this.showToast(this.#inlineBannerError, { isError: true });
          }
        },
        onPermanentError: (error) => {
          this.#inlineBannerError = `クラウド同期エラー: ${error.message}`;
          this.showToast(this.#inlineBannerError, { isError: true });
        },
      });
      this.render({ skipModal: true });
      const result = await flushTask;

      if (result.status === 'conflict') {
        this.openConflictModal();
      } else if (result.status === 'completed' && userInitiated && result.flushedCount > 0) {
        this.showToast(`未同期の変更 ${result.flushedCount}件をクラウドへ同期しました。`);
      }
      this.render({ skipModal: result.status === 'conflict' });
      return result;
    })();

    this.#lastSyncFlushPromise = flushPromise;
    this.#lastCloudActionPromise = flushPromise;
    return flushPromise;
  }

  /**
   * 未解決の `409 Conflict` 競合確認モーダルを開く（`RULE-CLD-009`）。
   */
  openConflictModal() {
    if (!this.#pendingMutationQueue.hasConflict()) {
      return;
    }
    this.openModal({
      type: 'syncConflict',
      errorMessage: null,
    });
  }

  /**
   * `409 Conflict` 競合解決①「最新を取り込む」を実行し、未送信変更を破棄してサーバー最新対局をローカル反映する（`RULE-CLD-009`）。
   */
  handleResolveConflictAcceptServer() {
    const resolved = this.#pendingMutationQueue.resolveConflictByAcceptingServer();
    if (resolved.targetType === 'free-session') {
      const latestFree = resolved.latestFreeSession ?? resolved.latestSession;
      this.#cloudClient.applyFreeSessionSnapshotToStore(this.#store, latestFree);
      if (this.#activeSessionKind === 'free') {
        this.#store.selectFreeSession(latestFree.freeSessionId);
      }
    } else {
      this.#cloudClient.applySessionSnapshotToStore(this.#store, resolved.latestSession);
      this.resetInlineDraftForCurrentSession();
    }
    this.closeModal({ deferPwaReload: true, force: true });
    this.showToast(
      `サーバーの最新状態を取り込みました（未送信 ${resolved.discardedCount}件を破棄）。`
    );
    this.render();
    if (this.#pendingMutationQueue.count() > 0 && this.isNavigatorOnline()) {
      void this.flushPendingMutations();
    }
  }

  /**
   * `409 Conflict` 競合解決②「自分の変更で上書きする」を実行し、最新 `serverVersion` と新規 `mutationId` で再送信する（`RULE-CLD-009`・`RULE-FREE-009`）。
   * @returns {Promise<any>} 上書き再送信結果
   */
  async handleResolveConflictOverwrite() {
    return this.runCloudAction(
      async () => {
        const transportClient = this.createMutationTransportClient();
        const res = await this.#pendingMutationQueue.resolveConflictByOverwriting(
          transportClient,
          {
            onApplied: (outcome, mutation) => {
              if (mutation.targetType === 'free-session') {
                if (outcome && outcome.deleted === true) {
                  this.#cloudClient.removeFreeSessionFromStore(this.#store, mutation.sessionId);
                  if (
                    (this.#activeScreen === '00100' || this.#activeScreen === '00200') &&
                    this.#activeSessionKind === 'free' &&
                    this.#store.currentFreeSession()?.id() === mutation.sessionId
                  ) {
                    this.setActiveScreen('00500');
                  }
                } else if (
                  outcome &&
                  outcome.freeSession &&
                  this.#pendingMutationQueue.countForFreeSession(mutation.sessionId) === 0
                ) {
                  this.#cloudClient.applyFreeSessionSnapshotToStore(
                    this.#store,
                    outcome.freeSession
                  );
                }
                return;
              }
              if (outcome && outcome.deleted === true) {
                this.#cloudClient.removeSessionFromStore(this.#store, mutation.sessionId);
                if (
                  (this.#activeScreen === '00100' || this.#activeScreen === '00200') &&
                  this.#activeSessionKind === 'set' &&
                  this.#store.currentSession()?.id() === mutation.sessionId
                ) {
                  this.setActiveScreen('00500');
                }
              } else if (
                outcome &&
                outcome.session &&
                this.#pendingMutationQueue.countForSession(mutation.sessionId, 'session') === 0
              ) {
                this.#cloudClient.applySessionSnapshotToStore(this.#store, outcome.session);
                if (this.#store.currentSession()?.id() === mutation.sessionId) {
                  this.resetInlineDraftForCurrentSession();
                }
              }
            },
          }
        );

        if (res.status === 'conflict') {
          if (this.#activeModal && this.#activeModal.type === 'syncConflict') {
            this.#activeModal.errorMessage =
              '別の更新と再度競合しました。最新のサーバーバージョンを確認してください。';
          }
          this.showToast('別の更新と再度競合しました。', { isError: true });
          return res;
        }
        if (res.status === 'deferred' || res.status === 'error') {
          throw new Error(res.error?.message || '上書き同期に失敗しました。');
        }

        this.closeModal({ deferPwaReload: true, force: true });
        this.showToast('自分の変更でサーバーを上書き同期しました。');
        if (this.#pendingMutationQueue.count() > 0 && this.isNavigatorOnline()) {
          void this.flushPendingMutations();
        }
        return res;
      },
      { modalErrorTarget: 'syncConflict' }
    );
  }

  /**
   * 永久エラー（`410 Gone` 等）で停止した対象セッション（セットまたはフリー）の未送信キューを明示破棄し、410 削除済み時はローカルからも除去する。
   * @param {string} sessionId 対象対局セッション ID
   * @param {'set'|'free'} [sessionKind='set'] 対象区分
   */
  handleDiscardSessionSyncError(sessionId, sessionKind = 'set') {
    if (!sessionId) return;
    const isFree = sessionKind === 'free';
    const targetType = isFree ? 'free-session' : 'session';
    const lastError = this.#pendingMutationQueue.lastError();
    const isGone =
      lastError !== null &&
      lastError.targetType === targetType &&
      lastError.mutation.sessionId === sessionId &&
      lastError.status === 410;
    const discarded = this.#pendingMutationQueue.discardSession(sessionId, targetType);
    if (!isFree && this.#roomConnectBlockedSessionId === sessionId) {
      this.#roomConnectBlockedSessionId = null;
    }
    if (isGone) {
      if (isFree) {
        this.#cloudClient.removeFreeSessionFromStore(this.#store, sessionId);
      } else {
        this.#cloudClient.removeSessionFromStore(this.#store, sessionId);
      }
      if (this.#activeScreen === '00100' || this.#activeScreen === '00200') {
        this.setActiveScreen('00500');
      }
      this.showToast(`削除済み対局の未送信変更 ${discarded}件を破棄し、一覧から除去しました。`);
    } else {
      this.showToast(`未送信変更 ${discarded}件を破棄しました。`);
    }
    this.render();
  }

  /**
   * 新規クラウド対局作成用（`POST /api/v1/sessions`）の参加者入力配列（`USER` / `GUEST`）を解決する。
   * @param {string[]} playerIds 選択済みローカルプレイヤー ID 配列
   * @returns {Array<object>} クラウド参加者入力配列
   */
  buildCloudParticipantInputsForCreate(playerIds) {
    const currentUser = this.#cloudClient.currentUser();
    if (!currentUser) {
      throw new Error('クラウド対局を作成するにはログインが必要です。');
    }
    const acceptedFriendIds = new Set(
      this.#cloudClient
        .friends()
        .filter((f) => f.friendStatus === 'ACCEPTED')
        .map((f) => f.counterpartUser.userId)
    );
    return playerIds.map((pid) => {
      if (pid === currentUser.userId || acceptedFriendIds.has(pid)) {
        return { participantType: 'USER', userId: pid };
      }
      const guestMeta = this.#cloudClient.guestMeta(pid);
      if (guestMeta !== null && (guestMeta.linkedUserId === null || guestMeta.linkedUserId === undefined)) {
        return {
          participantType: 'GUEST',
          ownerUserId: currentUser.userId,
          guestPlayerId: guestMeta.guestPlayerId,
        };
      }
      throw new Error(
        `クラウド台帳に存在しない参加者は対局へ追加できません: ${this.#store.players().getById(pid).name()}`
      );
    });
  }

  /**
   * 対局設定更新用（`UPDATE_SETTINGS`）の参加者入力配列（既存 `USER`/`GUEST`/`WITHDRAWN` 維持および新規追加）を解決する。
   * @param {string} sessionId 対象対局セッション ID
   * @param {string[]} playerIds 更新後ローカルプレイヤー ID 配列
   * @returns {Array<object>} クラウド参加者入力配列
   */
  buildCloudParticipantInputsForUpdate(sessionId, playerIds) {
    const currentUser = this.#cloudClient.currentUser();
    const meta = this.#cloudClient.sessionMeta(sessionId);
    if (!currentUser || !meta) {
      throw new Error('対象対局のクラウドメタデータが存在しません。');
    }
    const existingByLocalId = new Map(
      meta.participants.map((p) => [p.localPlayerId, p])
    );
    const acceptedFriendIds = new Set(
      this.#cloudClient
        .friends()
        .filter((f) => f.friendStatus === 'ACCEPTED')
        .map((f) => f.counterpartUser.userId)
    );
    return playerIds.map((pid) => {
      const existing = existingByLocalId.get(pid);
      if (existing) {
        if (existing.participantType === 'USER') {
          return { participantType: 'USER', userId: existing.userId };
        }
        if (existing.participantType === 'GUEST') {
          return {
            participantType: 'GUEST',
            ownerUserId: existing.ownerUserId,
            guestPlayerId: existing.guestPlayerId,
          };
        }
        if (existing.participantType === 'WITHDRAWN') {
          return { participantType: 'WITHDRAWN', slotNo: existing.slotNo };
        }
      }
      if (pid === currentUser.userId || acceptedFriendIds.has(pid)) {
        return { participantType: 'USER', userId: pid };
      }
      const guestMeta = this.#cloudClient.guestMeta(pid);
      if (guestMeta !== null && (guestMeta.linkedUserId === null || guestMeta.linkedUserId === undefined)) {
        return {
          participantType: 'GUEST',
          ownerUserId: currentUser.userId,
          guestPlayerId: guestMeta.guestPlayerId,
        };
      }
      throw new Error(
        `クラウド台帳に存在しない参加者は対局へ追加できません: ${this.#store.players().getById(pid).name()}`
      );
    });
  }

  /**
   * ローカルの計算ルールパラメータまたはレコードをクラウド REST API 契約（`gameFormatType` 必須・3人用ウマ第4要素 `null`）のペイロードへ変換する。
   * @param {object} ruleParams ローカル計算ルールレコードまたはフォーム値
   * @param {object} [extra] 追加フィールド（`scoringRuleId`・`baseVersion`・`isPreset` 等）
   * @returns {object} クラウド REST API 送信ペイロード
   */
  buildCloudRulePayload(ruleParams, extra = {}) {
    const format = GameFormat.of(ruleParams.gameFormat ?? ruleParams.gameFormatType);
    const { gameFormat: _omitLocalFormat, gameFormatType: _omitApiFormat, ...rest } = ruleParams;
    return {
      ...rest,
      ...extra,
      gameFormatType: format.code(),
    };
  }

  /**
   * 対局設定変更（`UPDATE_SETTINGS`）コマンドのペイロードを構築する。
   * @param {string} sessionId 対象対局セッション ID
   * @param {{ date: string, gameFormat: 'FOUR_PLAYER'|'THREE_PLAYER', memo: string, inputMode: 'raw'|'point', ruleId: string|null, ruleAdjustment: RuleAdjustment|null, playerIds: string[] }} basePayload ローカル設定変更入力
   * @returns {object} `UPDATE_SETTINGS` コマンドペイロード
   */
  buildCloudUpdateSettingsPayload(sessionId, basePayload) {
    const format = GameFormat.of(basePayload.gameFormat);
    const payload = {
      gameDate: basePayload.date,
      gameFormatType: format.code(),
      memoText: basePayload.memo ?? '',
      inputModeType: basePayload.inputMode,
      participants: this.buildCloudParticipantInputsForUpdate(sessionId, basePayload.playerIds),
    };
    if (basePayload.inputMode === 'raw') {
      payload.scoringRuleId = basePayload.ruleId;
      if (this.#cloudClient.ruleMeta(basePayload.ruleId) === null) {
        payload.baseRule = this.buildCloudRulePayload(
          this.#store.rules().getById(basePayload.ruleId).toRecord()
        );
      }
      if (basePayload.ruleAdjustment instanceof RuleAdjustment) {
        payload.ruleAdjustment = basePayload.ruleAdjustment.toRecord();
      }
    }
    return payload;
  }

  /**
   * ログイン時のゲスト新規追加（`POST /api/v1/guests`）を実行し、確定後にローカル台帳へ反映する。
   * @param {string} rawName 入力ゲスト名
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudAddGuest(rawName) {
    return this.runCloudAction(async () => {
      const trimmedName = String(rawName ?? '').trim();
      if (trimmedName.length === 0 || trimmedName.length > 16) {
        throw new Error('プレイヤー名は1文字以上16文字以下で入力してください。');
      }
      if (this.#store.players().findByName(trimmedName) !== null) {
        throw new Error(`プレイヤー名「${trimmedName}」は既に登録されています。`);
      }
      const guestPlayerId = this.generateId('p');
      const result = await this.#cloudClient.createGuest({
        guestPlayerId,
        playerName: trimmedName,
      });
      this.#store.addPlayer({
        id: result.guest.guestPlayerId,
        name: result.guest.playerName,
      });
      this.showToast(`「${result.guest.playerName}」を台帳へ追加しました。`);
      return result;
    });
  }

  /**
   * ログイン時の参加メンバー選択モーダル検索欄からの新規ゲスト即時追加（`POST /api/v1/guests`）を実行する。
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudQuickAddSessionMember() {
    if (!this.#activeModal || this.#activeModal.type !== 'sessionMemberPicker') return null;
    const rawName = String(this.#activeModal.memberQuery ?? '').trim();
    return this.runCloudAction(async () => {
      if (rawName.length === 0 || rawName.length > 16) {
        throw new Error('プレイヤー名は1文字以上16文字以下で入力してください。');
      }
      if (this.#store.players().findByName(rawName) !== null) {
        throw new Error(`プレイヤー名「${rawName}」は既に登録されています。`);
      }
      const guestPlayerId = this.generateId('p');
      const result = await this.#cloudClient.createGuest({
        guestPlayerId,
        playerName: rawName,
      });
      const added = this.#store.addPlayer({
        id: result.guest.guestPlayerId,
        name: result.guest.playerName,
      });
      if (this.#activeModal && this.#activeModal.type === 'sessionMemberPicker') {
        const format = GameFormat.of(this.#activeModal.parentSessionModal.gameFormat);
        const maxParticipants = format.maxParticipants();
        if (this.#activeModal.playerIds.length < maxParticipants) {
          this.#activeModal.playerIds.push(added.id());
          this.showToast(`「${added.name()}」を追加しました。`);
        } else {
          this.showToast(
            `「${added.name()}」を台帳へ追加しました（参加メンバーは${maxParticipants}人まで選択可能です）。`
          );
        }
        this.#activeModal.memberQuery = '';
      }
      return result;
    });
  }

  /**
   * ログイン時のゲスト改名（`PATCH /api/v1/guests/:guestPlayerId`）を楽観ロック付きで実行し、確定後にローカル台帳へ反映する。
   * @param {string} playerId 対象ゲスト ID
   * @param {string} rawName 変更後ゲスト名
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudRenameGuest(playerId, rawName) {
    return this.runCloudAction(async () => {
      if (!this.isEditableCloudGuest(playerId)) {
        throw new Error('ログイン中は自己所有の未引き継ぎゲストのみ編集できます。');
      }
      const trimmedName = String(rawName ?? '').trim();
      if (trimmedName.length === 0 || trimmedName.length > 16) {
        throw new Error('プレイヤー名は1文字以上16文字以下で入力してください。');
      }
      const duplicate = this.#store.players().findByName(trimmedName);
      if (duplicate !== null && duplicate.id() !== playerId) {
        throw new Error(`プレイヤー名「${trimmedName}」は既に登録されています。`);
      }
      const guestMeta = this.#cloudClient.guestMeta(playerId);
      if (!guestMeta) {
        throw new Error('対象のゲスト情報がクラウド台帳に存在しません。');
      }
      const result = await this.#cloudClient.updateGuest(playerId, {
        playerName: trimmedName,
        baseVersion: guestMeta.lockVersion,
      });
      this.#store.renamePlayer(playerId, result.guest.playerName);
      this.closeModal({ deferPwaReload: true, force: true });
      this.showToast('プレイヤー名を変更しました。');
      return result;
    });
  }

  /**
   * ログイン時のゲスト削除（`DELETE /api/v1/guests/:guestPlayerId`）を実行し、確定後にローカル台帳および統計絞り込みから除去する。
   * @param {string} playerId 削除対象ゲスト ID
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudDeleteGuest(playerId) {
    return this.runCloudAction(async () => {
      if (!this.isEditableCloudGuest(playerId)) {
        throw new Error('ログイン中は自己所有の未引き継ぎゲストのみ削除できます。');
      }
      const player = this.#store.players().getById(playerId);
      const guestMeta = this.#cloudClient.guestMeta(playerId);
      if (!guestMeta) {
        throw new Error('対象のゲスト情報がクラウド台帳に存在しません。');
      }
      const result = await this.#cloudClient.deleteGuest(playerId, guestMeta.lockVersion);
      this.#store.removePlayer(player.id());
      this.#statsFilter.participantIds = this.#statsFilter.participantIds.filter(
        (pid) => pid !== player.id()
      );
      if (this.#careerPlayerId === player.id()) {
        this.#careerPlayerId = null;
        this.resetCareerTrendSelection();
      }
      this.showToast(`「${player.name()}」を削除しました。`);
      return result;
    });
  }

  /**
   * ログイン時の計算ルール作成・複製・更新（`POST / PATCH /api/v1/rules`）を実行し、確定後にローカル台帳へ反映する。
   * @param {{ mode: 'create'|'duplicate'|'edit', ruleId?: string }} modal ルールモーダル状態
   * @param {HTMLFormElement} form ルールフォーム要素
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudSaveRule(modal, form) {
    const params = this.readRuleFormValues(form);
    return this.runCloudAction(async () => {
      if (modal.mode === 'create' || modal.mode === 'duplicate') {
        const newRuleId = this.generateId('rule');
        new ScoringRule({ id: newRuleId, isPreset: false, ...params });
        const result = await this.#cloudClient.createRule(
          this.buildCloudRulePayload(params, {
            scoringRuleId: newRuleId,
            isPreset: false,
          })
        );
        this.#store.addRule({
          id: result.rule.scoringRuleId,
          isPreset: Boolean(result.rule.isPreset),
          ...params,
        });
        this.closeModal({ deferPwaReload: true, force: true });
        this.showToast(
          modal.mode === 'duplicate'
            ? '複製したカスタム計算ルールを保存しました。'
            : 'カスタム計算ルールを作成しました。'
        );
        return result;
      }

      const existingLocal = this.#store.rules().getById(modal.ruleId);
      new ScoringRule({ id: modal.ruleId, isPreset: existingLocal.isPreset(), ...params });
      const ruleMeta = this.#cloudClient.ruleMeta(modal.ruleId);
      if (ruleMeta !== null) {
        const result = await this.#cloudClient.updateRule(
          modal.ruleId,
          this.buildCloudRulePayload(params, {
            isPreset: ruleMeta.isPreset,
            baseVersion: ruleMeta.lockVersion,
          })
        );
        this.#store.updateRule(modal.ruleId, params);
        this.closeModal({ deferPwaReload: true, force: true });
        this.showToast('計算ルールを更新しました。');
        return result;
      }

      this.#store.updateRule(modal.ruleId, params);
      this.closeModal({ deferPwaReload: true, force: true });
      this.showToast('計算ルールを更新しました。');
      return { localOnly: true };
    });
  }

  /**
   * ログイン時の計算ルール削除（`DELETE /api/v1/rules/:scoringRuleId`）を実行し、確定後にローカル台帳および絞り込みから除去する。
   * @param {string} ruleId 削除対象計算ルール ID
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudDeleteRule(ruleId) {
    return this.runCloudAction(async () => {
      const rule = this.#store.rules().getById(ruleId);
      const ruleMeta = this.#cloudClient.ruleMeta(ruleId);
      if (ruleMeta !== null) {
        await this.#cloudClient.deleteRule(ruleId, ruleMeta.lockVersion);
      }
      this.#store.removeRule(rule.id());
      if (this.#statsFilter.ruleId === rule.id()) {
        this.#statsFilter.ruleId = '';
      }
      if (this.#sessionListFilter.ruleId === rule.id()) {
        this.#sessionListFilter.ruleId = '';
      }
      this.showToast(`「${rule.name()}」を削除しました。`);
      return { deleted: true, scoringRuleId: ruleId };
    });
  }

  /**
   * ローカルのフリー計算ルール入力パラメータからクラウド API 用のフリー計算ルールペイロードを構築する。
   * @param {{ name: string, tablePlayerCount: 4|3, rate: number, chipPrice: number, gameFee: number, topPrizeFee: number }} ruleParams フリー計算ルールパラメータ
   * @param {object} [extra] 追加フィールド（`freeRuleId`・`isPreset`・`baseVersion`）
   * @returns {object} クラウド API 用ペイロード
   */
  buildCloudFreeRulePayload(ruleParams, extra = {}) {
    return {
      ruleName: ruleParams.name,
      tablePlayerCount: ruleParams.tablePlayerCount,
      pointRateAmount: ruleParams.rate,
      chipRateAmount: ruleParams.chipPrice,
      gameFeeAmount: ruleParams.gameFee,
      topPrizeFeeAmount: ruleParams.topPrizeFee,
      ...extra,
    };
  }

  /**
   * ログイン時のフリー計算ルール作成・複製・更新（`POST / PATCH /api/v1/free-rules`）を実行し、確定後にローカル台帳へ反映する（`RULE-FREE-002`・`RULE-FREE-009`）。
   * @param {{ mode: 'create'|'duplicate'|'edit', freeRuleId?: string }} modal フリー計算ルールモーダル状態
   * @param {HTMLFormElement} form フリー計算ルールフォーム要素
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudSaveFreeRule(modal, form) {
    return this.runCloudAction(async () => {
      const params = this.readFreeRuleFormValues(form);
      if (modal.mode === 'create' || modal.mode === 'duplicate') {
        const newRuleId = this.generateId('frule');
        new FreeRule({ id: newRuleId, isPreset: false, ...params });
        const result = await this.#cloudClient.createFreeRule(
          this.buildCloudFreeRulePayload(params, {
            freeRuleId: newRuleId,
            isPreset: false,
          })
        );
        this.#store.addFreeRule({
          id: result.freeRule.freeRuleId,
          isPreset: Boolean(result.freeRule.isPreset),
          ...params,
        });
        this.closeModal({ deferPwaReload: true, force: true });
        this.showToast(
          modal.mode === 'duplicate'
            ? '複製したフリー計算ルールを保存しました。'
            : 'フリー計算ルールを作成しました。'
        );
        return result;
      }

      const existingLocal = this.#store.freeRules().getById(modal.freeRuleId);
      new FreeRule({ id: modal.freeRuleId, isPreset: existingLocal.isPreset(), ...params });
      const ruleMeta = this.#cloudClient.freeRuleMeta(modal.freeRuleId);
      if (ruleMeta !== null) {
        const result = await this.#cloudClient.updateFreeRule(
          modal.freeRuleId,
          this.buildCloudFreeRulePayload(params, {
            isPreset: ruleMeta.isPreset,
            baseVersion: ruleMeta.lockVersion,
          })
        );
        this.#store.updateFreeRule(modal.freeRuleId, params);
        this.closeModal({ deferPwaReload: true, force: true });
        this.showToast('フリー計算ルールを更新しました。');
        return result;
      }

      this.#store.updateFreeRule(modal.freeRuleId, params);
      this.closeModal({ deferPwaReload: true, force: true });
      this.showToast('フリー計算ルールを更新しました。');
      return { localOnly: true };
    });
  }

  /**
   * ログイン時のフリー計算ルール削除（`DELETE /api/v1/free-rules/:freeRuleId`）を実行し、確定後にローカル台帳および絞り込みから除去する（`RULE-FREE-002`・`RULE-FREE-009`）。
   * @param {string} freeRuleId 削除対象フリー計算ルール ID
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudDeleteFreeRule(freeRuleId) {
    return this.runCloudAction(async () => {
      const rule = this.#store.freeRules().getById(freeRuleId);
      const ruleMeta = this.#cloudClient.freeRuleMeta(freeRuleId);
      if (ruleMeta !== null) {
        await this.#cloudClient.deleteFreeRule(freeRuleId, ruleMeta.lockVersion);
      }
      this.#store.removeFreeRule(rule.id());
      if (this.#statsFilter.ruleId === rule.id()) {
        this.#statsFilter.ruleId = '';
      }
      if (this.#sessionListFilter.ruleId === rule.id()) {
        this.#sessionListFilter.ruleId = '';
      }
      this.showToast(`「${rule.name()}」を削除しました。`);
      return { deleted: true, freeRuleId };
    });
  }

  /**
   * ログイン時の新規クラウドフリー対局作成（`POST /api/v1/free-sessions`）を実行し、確定スナップショットをローカルストアへ反映して `00100` へ遷移する（`RULE-FREE-003`・`RULE-FREE-009`）。
   * @param {object} modal 新規対局作成モーダル状態（`sessionKind === 'free'`）
   * @returns {Promise<any>} 作成確定結果
   */
  async handleCloudCreateFreeSession(modal) {
    return this.runCloudAction(async () => {
      const freeRule = this.#store.freeRules().getById(modal.freeRuleId);
      const newFreeSessionId = this.generateId('fsess');
      new FreeSession({
        id: newFreeSessionId,
        date: modal.date,
        freeRuleId: freeRule.id(),
        appliedRuleName: freeRule.name(),
        tablePlayerCount: freeRule.tablePlayerCount(),
        rate: freeRule.rate(),
        chipPrice: freeRule.chipPrice(),
        gameFee: freeRule.gameFee(),
        topPrizeFee: freeRule.topPrizeFee(),
        memo: modal.memo,
      });

      const hasCloudRule = this.#cloudClient.freeRuleMeta(freeRule.id()) !== null;
      const command = {
        freeSessionId: newFreeSessionId,
        gameDate: modal.date,
        freeRuleId: freeRule.id(),
        memoText: modal.memo,
        ...(!hasCloudRule
          ? {
              baseRule: this.buildCloudFreeRulePayload(freeRule.toRecord(), {
                freeRuleId: freeRule.id(),
                isPreset: freeRule.isPreset(),
              }),
            }
          : {}),
      };

      const result = await this.#cloudClient.createFreeSession(command);
      this.#cloudClient.applyFreeSessionSnapshotToStore(this.#store, result.freeSession);
      this.#store.selectFreeSession(result.freeSession.freeSessionId);
      this.#activeSessionKind = 'free';
      this.setActiveScreen('00100');
      this.closeModal({ deferPwaReload: true, closeAll: true, force: true });
      this.showToast('新しいフリー対局を作成しました。');
      return result;
    });
  }

  /**
   * ログイン時の新規クラウド対局作成（`POST /api/v1/sessions`）を実行し、サーバー確定スナップショットをローカルストアへ反映する（`RULE-CLD-006`）。
   * 自分以外の成立済フレンドが1人以上含まれ `skipDuplicateCheck !== true` の場合は、`GET /api/v1/sessions` で最新一覧を取得し、
   * 同一対局日・同一フレンド参加の既存 `ACTIVE` かつ `SHARED` 対局があれば重複確認モーダル（`duplicateSharedSession`）を開く。
   * @param {object} modal 新規対局作成モーダル状態
   * @param {{ skipDuplicateCheck?: boolean }} [options] 作成オプション
   * @returns {Promise<any>} 実行結果
   */
  async handleCloudCreateSession(modal, options = {}) {
    const skipDuplicateCheck = options?.skipDuplicateCheck === true;
    const modalErrorTarget = skipDuplicateCheck ? 'duplicateSharedSession' : null;
    return this.runCloudAction(
      async () => {
        const format = GameFormat.of(modal.gameFormat);
        const inputMode = modal.inputMode;
        if (inputMode !== 'raw' && inputMode !== 'point') {
          throw new Error(`未定義の入力方式である: ${String(inputMode)}`);
        }
        if (!modal.date || !/^\d{4}-\d{2}-\d{2}$/.test(String(modal.date))) {
          throw new Error('対局日は YYYY-MM-DD 形式で指定してください。');
        }
        if (!Array.isArray(modal.playerIds)) {
          throw new Error('参加メンバーの指定が不正です。');
        }
        format.validateParticipantCount(modal.playerIds.length);
        const participants = this.buildCloudParticipantInputsForCreate(modal.playerIds);
        let baseRule = null;
        if (inputMode === 'raw') {
          baseRule = this.#store.rules().getById(modal.ruleId);
          if (!baseRule.gameFormat().equals(format)) {
            throw new Error('選択中の対局形式と計算ルールの対局形式が一致しません。');
          }
        }

        const currentUser = this.#cloudClient.currentUser();
        const selectedFriendUserIds = new Set(
          participants
            .filter((p) => p.participantType === 'USER' && p.userId !== currentUser?.userId)
            .map((p) => p.userId)
        );
        if (!skipDuplicateCheck && selectedFriendUserIds.size > 0) {
          const listed = await this.#cloudClient.listSessions({ syncMetadata: false });
          const duplicates = listed.sessions.filter(
            (s) =>
              s &&
              s.sessionStatus === 'ACTIVE' &&
              s.shareScopeType === 'SHARED' &&
              s.gameDate === modal.date &&
              Array.isArray(s.participants) &&
              s.participants.some(
                (p) =>
                  p &&
                  p.participantType === 'USER' &&
                  typeof p.userId === 'string' &&
                  selectedFriendUserIds.has(p.userId)
              )
          );
          if (duplicates.length > 0) {
            this.openModal({
              type: 'duplicateSharedSession',
              parentSessionModal: modal,
              gameDate: modal.date,
              candidates: duplicates,
              errorMessage: null,
            });
            return { duplicateDetected: true, candidates: duplicates };
          }
        }

        const sessionId = this.generateId('sess');
        const command = {
          mutationId: this.#cloudClient.generateMutationId(),
          gameSessionId: sessionId,
          gameDate: modal.date,
          gameFormatType: format.code(),
          memoText: modal.memo ?? '',
          inputModeType: inputMode,
          pointRateAmount: modal.rate,
          chipRateAmount: modal.chipPrice,
          tableFeeSplitType: format.defaultFeeSplitMode(modal.playerIds.length),
          participants,
        };
        if (inputMode === 'raw') {
          command.scoringRuleId = modal.ruleId;
          if (this.#cloudClient.ruleMeta(modal.ruleId) === null) {
            command.baseRule = this.buildCloudRulePayload(baseRule.toRecord());
          }
          if (modal.ruleAdjustment instanceof RuleAdjustment) {
            command.ruleAdjustment = modal.ruleAdjustment.toRecord();
          }
        }

        const created = await this.#cloudClient.createSession(command);
        this.#cloudClient.applySessionSnapshotToStore(this.#store, created.session);
        this.#store.selectSession(created.session.gameSessionId);
        this.#activeSessionKind = 'set';
        this.resetInlineDraftForCurrentSession();
        this.setActiveScreen('00100');
        this.closeModal({ deferPwaReload: true, closeAll: true, force: true });
        this.showToast('新しい対局セッションを作成しました。');
        return created;
      },
      { modalErrorTarget }
    );
  }

  /**
   * 重複確認モーダル（`duplicateSharedSession`）から既存の共有対局を開いてスコア帳画面 `00100` へ遷移する（`RULE-CLD-006`）。
   * 対象セッションに未送信キューが存在しない場合は最新スナップショットをローカルストアへ反映し、未送信キュー保持中は既存ローカル状態を維持する。
   * @param {string} sessionId 開く既存共有対局のセッション ID
   */
  handleOpenDuplicateSharedSession(sessionId) {
    if (this.#isSubmitting) return;
    if (!this.#activeModal || this.#activeModal.type !== 'duplicateSharedSession') return;
    const targetId = String(sessionId ?? '').trim();
    const candidates = Array.isArray(this.#activeModal.candidates) ? this.#activeModal.candidates : [];
    const candidate = candidates.find((s) => s && s.gameSessionId === targetId) ?? null;
    if (candidate === null) {
      throw new Error(`重複候補に対象の共有対局が見つかりません: ${targetId}`);
    }
    if (this.#pendingMutationQueue.countForSession(targetId) === 0) {
      this.#cloudClient.applySessionSnapshotToStore(this.#store, candidate);
    }
    this.#store.selectSession(targetId);
    this.#activeSessionKind = 'set';
    this.resetInlineDraftForCurrentSession();
    this.closeModal({ deferPwaReload: true, closeAll: true, force: true });
    this.setActiveScreen('00100');
    this.render();
  }

  /**
   * フレンドコード完全一致検索（`GET /api/v1/friends?friendCode=...`）を実行する（`RULE-CLD-005`）。
   * @param {string} rawCode 入力されたフレンドコード
   * @returns {Promise<any>} 実行結果
   */
  async handleFriendSearch(rawCode) {
    const trimmed = String(rawCode ?? '').trim().toUpperCase();
    this.#friendSearchQuery = trimmed;
    this.#friendSearchResult = null;
    return this.runCloudAction(async () => {
      const result = await this.#cloudClient.searchUserByFriendCode(trimmed);
      this.#friendSearchResult = result;
      return result;
    });
  }

  /**
   * フレンド申請送信（`POST /api/v1/friends/requests`）を実行する（`RULE-CLD-005`）。
   * @param {string} friendCode 相手フレンドコード
   * @param {{ clearSearch?: boolean, fromPublicShareJoinModal?: boolean }} [options] 実行オプション
   * @returns {Promise<any>} 実行結果
   */
  async handleSendFriendRequest(friendCode, options = {}) {
    return this.runCloudAction(
      async () => {
        const result = await this.#cloudClient.sendFriendRequest(friendCode);
        if (options.clearSearch) {
          this.#friendSearchQuery = '';
          this.#friendSearchResult = null;
        }
        if (
          options.fromPublicShareJoinModal &&
          this.#activeModal &&
          this.#activeModal.type === 'publicShareJoin'
        ) {
          this.#activeModal.friendRequestSent = true;
        }
        this.showToast('フレンド申請を送信しました。');
        return result;
      },
      { modalErrorTarget: options.fromPublicShareJoinModal ? 'publicShareJoin' : null }
    );
  }

  /**
   * 受信フレンド申請の承認または拒否（`POST /api/v1/friends/requests/:requesterId/respond`）を実行する（`RULE-CLD-005`）。
   * 承認成功時はローカル台帳へ成立済フレンドを即時同期する。
   * @param {string} requesterId 申請元ユーザー ID
   * @param {'APPROVE'|'REJECT'} action 応答区分
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<any>} 実行結果
   */
  async handleRespondFriendRequest(requesterId, action, baseVersion) {
    return this.runCloudAction(async () => {
      try {
        const result = await this.#cloudClient.respondFriendRequest(
          requesterId,
          action,
          baseVersion
        );
        if (this.isCloudSyncActive()) {
          this.syncLocalPlayersWithCloudState();
        }
        this.showToast(
          action === 'APPROVE'
            ? 'フレンド申請を承認しました。'
            : 'フレンド申請を拒否しました。'
        );
        return result;
      } catch (err) {
        if (err && err.status === 409 && this.isCloudSyncActive()) {
          this.syncLocalPlayersWithCloudState();
        }
        throw err;
      }
    });
  }

  /**
   * 成立済みフレンドの詳細モーダル（表示名・アカウント名・フレンドコード・別名設定/解除・フレンド解除・ブロック）を開く（`RULE-00400-001`・`RULE-CLD-005`）。
   * 未ログイン時または成立済みフレンド不在時は暗黙補完せず明示エラーを送出する。
   * @param {string} userId 対象フレンドのユーザー ID
   */
  openFriendDetailModal(userId) {
    if (!this.isCloudSyncActive()) {
      throw new Error('フレンド詳細を表示するにはログインが必要です。');
    }
    const targetId = typeof userId === 'string' ? userId.trim() : '';
    if (targetId.length === 0) {
      throw new Error('対象フレンドのユーザー ID が未指定です。');
    }
    const friend =
      this.#cloudClient
        .friends()
        .find(
          (f) =>
            f.friendStatus === 'ACCEPTED' &&
            f.counterpartUser &&
            f.counterpartUser.userId === targetId
        ) ?? null;
    if (friend === null) {
      throw new Error('詳細を表示できる成立済みフレンドが見つかりません。');
    }
    const currentAlias =
      typeof friend.counterpartAliasName === 'string' &&
      friend.counterpartAliasName.trim().length > 0
        ? friend.counterpartAliasName.trim()
        : null;
    this.openModal({
      type: 'friendDetail',
      userId: friend.counterpartUser.userId,
      accountDisplayName: friend.counterpartUser.displayName,
      friendCode: friend.counterpartUser.friendCode,
      currentAlias,
      draftAlias: currentAlias ?? '',
      lockVersion: friend.lockVersion,
      errorMessage: null,
    });
  }

  /**
   * 成立済みフレンドの自分専用別名を設定または解除（`PATCH /api/v1/friends/:userId/alias`）し、ローカルストアへ即時反映する（`RULE-CLD-005`）。
   * 設定時（解除除く）は端末内他プレイヤー名との重複を検証して拒否し、解除時・409 同期時は同名衝突へ一意サフィックス付与で並存維持する。
   * @param {string} userId 対象フレンドのユーザー ID
   * @param {string|null} rawAliasName 設定する別名文字列または解除時の `null`
   * @returns {Promise<any>} 実行結果
   */
  async handleUpdateFriendAlias(userId, rawAliasName) {
    return this.runCloudAction(
      async () => {
        if (!this.isCloudSyncActive()) {
          throw new Error('フレンドの別名を更新するにはログインが必要です。');
        }
        const targetId = typeof userId === 'string' ? userId.trim() : '';
        const friend =
          this.#cloudClient
            .friends()
            .find(
              (f) =>
                f.friendStatus === 'ACCEPTED' &&
                f.counterpartUser &&
                f.counterpartUser.userId === targetId
            ) ?? null;
        if (friend === null) {
          throw new Error('別名を更新できる成立済みフレンドが見つかりません。');
        }

        let resolvedAlias = null;
        if (rawAliasName !== null) {
          const trimmed = String(rawAliasName).trim();
          if (trimmed.length > 0) {
            if (trimmed.length > 16) {
              throw new Error('フレンドの別名は1文字以上16文字以下で入力してください。');
            }
            const duplicate = this.#store.players().findByName(trimmed);
            if (duplicate !== null && duplicate.id() !== targetId) {
              throw new Error(`プレイヤー名「${trimmed}」は既に登録されています。`);
            }
            resolvedAlias = trimmed;
          }
        }

        try {
          const result = await this.#cloudClient.updateFriendAlias(targetId, {
            aliasName: resolvedAlias,
            baseVersion: friend.lockVersion,
          });
          this.syncLocalPlayersWithCloudState();
          this.closeModal({ deferPwaReload: true, force: true });
          this.showToast(
            resolvedAlias === null
              ? 'フレンドの別名を解除しました。'
              : `フレンドの別名を「${resolvedAlias}」に設定しました。`
          );
          return result;
        } catch (err) {
          if (err && err.status === 409) {
            const latestFriend =
              this.#cloudClient
                .friends()
                .find(
                  (f) =>
                    f.friendStatus === 'ACCEPTED' &&
                    f.counterpartUser &&
                    f.counterpartUser.userId === targetId
                ) ?? null;
            if (
              this.#activeModal &&
              this.#activeModal.type === 'friendDetail' &&
              this.#activeModal.userId === targetId &&
              latestFriend !== null
            ) {
              const latestAlias =
                typeof latestFriend.counterpartAliasName === 'string' &&
                latestFriend.counterpartAliasName.trim().length > 0
                  ? latestFriend.counterpartAliasName.trim()
                  : null;
              this.#activeModal.lockVersion = latestFriend.lockVersion;
              this.#activeModal.currentAlias = latestAlias;
              this.#activeModal.draftAlias = latestAlias ?? '';
              this.#activeModal.accountDisplayName = latestFriend.counterpartUser.displayName;
            }
            this.syncLocalPlayersWithCloudState();
          }
          throw err;
        }
      },
      { modalErrorTarget: 'friendDetail' }
    );
  }

  /**
   * 送信済みフレンド申請の取り下げ（`DELETE /api/v1/friends/:userId`）を実行する。
   * @param {string} userId 相手ユーザー ID
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<any>} 実行結果
   */
  async handleCancelFriendRequest(userId, baseVersion) {
    return this.runCloudAction(async () => {
      const result = await this.#cloudClient.removeFriend(
        userId,
        Number.isSafeInteger(baseVersion) && baseVersion >= 1 ? baseVersion : null
      );
      this.showToast('フレンド申請を取り消しました。');
      return result;
    });
  }

  /**
   * フレンド解除の確認モーダルを開き、承認後に `DELETE /api/v1/friends/:userId` を実行してローカル台帳を即時整合する。
   * @param {string} userId 対象ユーザー ID
   * @param {string} displayName 相手表示名
   * @param {number} baseVersion 楽観ロックバージョン
   */
  openConfirmRemoveFriendModal(userId, displayName, baseVersion) {
    const existingFriend =
      this.#cloudClient
        .friends()
        .find((f) => f.counterpartUser && f.counterpartUser.userId === userId) ?? null;
    const originalAccountName = existingFriend?.counterpartUser?.displayName ?? null;
    this.openModal({
      type: 'confirm',
      title: 'フレンドを解除',
      message: `「${displayName || userId}」とのフレンド登録を解除します。よろしいですか？`,
      confirmLabel: 'フレンド解除',
      danger: true,
      onConfirm: () => {
        void this.runCloudAction(async () => {
          const result = await this.#cloudClient.removeFriend(
            userId,
            Number.isSafeInteger(baseVersion) && baseVersion >= 1 ? baseVersion : null
          );
          if (this.isCloudSyncActive()) {
            const overrides =
              originalAccountName !== null ? new Map([[userId, originalAccountName]]) : null;
            this.syncLocalPlayersWithCloudState({ accountNameOverrides: overrides });
          }
          this.showToast(`「${displayName || userId}」のフレンドを解除しました。`);
          return result;
        });
      },
    });
  }

  /**
   * ユーザーブロックの確認モーダルを開き、承認後に `POST /api/v1/friends/:userId/block` を実行してローカル台帳を即時整合する。
   * @param {string} userId ブロック対象ユーザー ID
   * @param {string} displayName 相手表示名
   * @param {number} baseVersion 楽観ロックバージョン
   */
  openConfirmBlockFriendModal(userId, displayName, baseVersion) {
    this.openModal({
      type: 'confirm',
      title: 'ユーザーをブロック',
      message: `「${displayName || userId}」をブロックします。承認待ちの過去ゲスト引き継ぎ申請がある場合は同時に取り消されます。よろしいですか？`,
      confirmLabel: 'ブロックする',
      danger: true,
      onConfirm: () => {
        void this.runCloudAction(async () => {
          const result = await this.#cloudClient.blockUser(userId, baseVersion);
          if (this.isCloudSyncActive()) {
            this.syncLocalPlayersWithCloudState();
          }
          this.showToast(`「${displayName || userId}」をブロックしました。`);
          return result;
        });
      },
    });
  }

  /**
   * ブロック解除（`DELETE /api/v1/friends/:userId/block`）を実行する。
   * @param {string} userId ブロック解除対象ユーザー ID
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<any>} 実行結果
   */
  async handleUnblockFriendUser(userId, baseVersion) {
    return this.runCloudAction(async () => {
      const result = await this.#cloudClient.unblockUser(
        userId,
        Number.isSafeInteger(baseVersion) && baseVersion >= 1 ? baseVersion : null
      );
      if (this.isCloudSyncActive()) {
        this.syncLocalPlayersWithCloudState();
      }
      this.showToast('ブロックを解除しました。');
      return result;
    });
  }

  /**
   * 過去ゲスト一括引き継ぎ申請の2段階確認モーダルを開く（`RULE-CLD-010`）。
   * 未ログイン時・未引き継ぎゲスト不在時・成立済フレンド不在時はエラーを送出する。
   */
  openGuestClaimCreateModal() {
    if (!this.isCloudSyncActive()) {
      throw new Error('過去ゲスト一括引き継ぎ申請にはログインが必要です。');
    }
    const unclaimedGuests = this.#cloudClient
      .guestsMeta()
      .filter((g) => g.linkedUserId === null);
    const acceptedFriends = this.#cloudClient
      .friends()
      .filter((f) => f.friendStatus === 'ACCEPTED' && f.counterpartUser);
    if (unclaimedGuests.length === 0 || acceptedFriends.length === 0) {
      throw new Error('未引き継ぎのゲストとフレンド登録済みの相手がいる場合に申請できます。');
    }
    this.openModal({
      type: 'guestClaimCreate',
      step: 'select',
      guestPlayerId: unclaimedGuests[0].guestPlayerId,
      targetUserId: acceptedFriends[0].counterpartUser.userId,
      errorMessage: null,
    });
  }

  /**
   * 過去ゲスト一括引き継ぎ申請（経路1：`POST /api/v1/guest-claims`）を作成する（`RULE-CLD-010`）。
   * 送信成功時はモーダルを閉じてアカウントタブへ反映し、失敗時はモーダル内エラーバナーおよびトーストで通知する。
   * @param {string} guestPlayerId 未引き継ぎゲスト ID
   * @param {string} targetUserId 引き継ぎ先フレンドユーザー ID
   * @returns {Promise<any>} 実行結果
   */
  async handleCreateGuestClaim(guestPlayerId, targetUserId) {
    return this.runCloudAction(
      async () => {
        const result = await this.#cloudClient.createGuestClaim({
          guestPlayerId,
          targetUserId,
        });
        this.closeModal({ deferPwaReload: true, force: true });
        this.showToast('過去ゲスト一括引き継ぎ申請を送信しました。');
        return result;
      },
      { modalErrorTarget: 'guestClaimCreate' }
    );
  }

  /**
   * 過去ゲスト一括引き継ぎ申請を承認（`POST /api/v1/guest-claims/:claimId/approve`）する（`RULE-CLD-010`）。
   * 重複参加ガード 409（`details.conflictSessions`）検知時は該当対局一覧を明示表示して停止し、承認成功時は `bootstrap` 再取得でローカル成績を即時反映する。
   * @param {string} claimId 引き継ぎ申請 ID
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<any>} 実行結果
   */
  async handleApproveGuestClaim(claimId, baseVersion) {
    this.#guestClaimConflictState = null;
    const claimItem =
      this.#cloudClient.guestClaims().find((c) => c.claimRequestId === claimId) ?? null;
    return this.runCloudAction(async () => {
      try {
        const result = await this.#cloudClient.approveGuestClaim(claimId, { baseVersion });
        const bootstrap = await this.#cloudClient.getBootstrap();
        this.applyBootstrapToLocalStore(bootstrap);
        this.showToast(
          `過去ゲスト一括引き継ぎを承認しました（${result.transferredSlotCount}枠・${result.updatedSessionCount}対局を反映）。`
        );
        return result;
      } catch (err) {
        if (
          err &&
          err.status === 409 &&
          err.details &&
          typeof err.details === 'object' &&
          Array.isArray(err.details.conflictSessions) &&
          err.details.conflictSessions.length > 0
        ) {
          const validatedConflicts = err.details.conflictSessions.map((item) => {
            if (
              !item ||
              typeof item !== 'object' ||
              typeof item.gameSessionId !== 'string' ||
              item.gameSessionId.trim().length === 0 ||
              typeof item.gameDate !== 'string' ||
              item.gameDate.trim().length === 0 ||
              !Number.isSafeInteger(item.guestSlotNo) ||
              item.guestSlotNo < 1 ||
              item.guestSlotNo > 6 ||
              !Number.isSafeInteger(item.existingUserSlotNo) ||
              item.existingUserSlotNo < 1 ||
              item.existingUserSlotNo > 6
            ) {
              throw new Error(
                '重複参加エラーの該当対局一覧（conflictSessions）形式が不正です。'
              );
            }
            return {
              gameSessionId: item.gameSessionId.trim(),
              gameDate: item.gameDate.trim(),
              guestSlotNo: item.guestSlotNo,
              existingUserSlotNo: item.existingUserSlotNo,
            };
          });
          this.#guestClaimConflictState = {
            claimId,
            guestPlayerName: claimItem ? claimItem.guestPlayerName : '',
            ownerDisplayName: claimItem ? claimItem.ownerDisplayName : '',
            message: err.message,
            conflictSessions: validatedConflicts,
          };
        }
        throw err;
      }
    });
  }

  /**
   * 過去ゲスト一括引き継ぎ申請を拒否（`POST /api/v1/guest-claims/:claimId/reject`）する（`RULE-CLD-010`）。
   * @param {string} claimId 引き継ぎ申請 ID
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<any>} 実行結果
   */
  async handleRejectGuestClaim(claimId, baseVersion) {
    return this.runCloudAction(async () => {
      const result = await this.#cloudClient.rejectGuestClaim(claimId, baseVersion);
      if (this.#guestClaimConflictState?.claimId === claimId) {
        this.#guestClaimConflictState = null;
      }
      this.showToast('過去ゲスト一括引き継ぎ申請を拒否しました。');
      return result;
    });
  }

  /**
   * 送信済みの過去ゲスト一括引き継ぎ申請を取り消す（`POST /api/v1/guest-claims/:claimId/cancel`）（`RULE-CLD-010`）。
   * @param {string} claimId 引き継ぎ申請 ID
   * @param {number} baseVersion 楽観ロックバージョン
   * @returns {Promise<any>} 実行結果
   */
  async handleCancelGuestClaim(claimId, baseVersion) {
    return this.runCloudAction(async () => {
      const result = await this.#cloudClient.cancelGuestClaim(claimId, baseVersion);
      this.showToast('過去ゲスト一括引き継ぎ申請を取り消しました。');
      return result;
    });
  }

  /**
   * 対局共有の公開 `ON`/`OFF` 切替（`PUT /api/v1/sessions/:id/public-share`）を実行する（`RULE-CLD-012`）。
   * 既存設定がある場合は `baseVersion` を送信し、`409` 競合時は最新 `publicShare` を反映して通知、`410` 削除済時は削除処理と `00500` 遷移を実行する。
   * @param {string} sessionId 対象対局セッション ID
   * @param {boolean} nextEnabled 切替先の公開状態
   * @returns {Promise<any>} 実行結果
   */
  async handleTogglePublicShare(sessionId, nextEnabled) {
    return this.runCloudAction(
      async () => {
        const meta = this.#cloudClient.sessionMeta(sessionId);
        if (!meta) {
          throw new Error('対局共有を設定できるクラウド対局ではありません。');
        }
        const baseVersion =
          meta.publicShare && Number.isSafeInteger(meta.publicShare.lockVersion)
            ? meta.publicShare.lockVersion
            : null;
        /** @type {{ publicEnabled: boolean, guestJoinEnabled?: boolean, baseVersion: number|null }} */
        const updateOptions = {
          publicEnabled: Boolean(nextEnabled),
          baseVersion,
        };
        if (!nextEnabled) {
          updateOptions.guestJoinEnabled = false;
        }
        try {
          const result = await this.#cloudClient.updatePublicShare(sessionId, updateOptions);
          this.cachePublicShareUrl(
            sessionId,
            result.publicShare.publicToken,
            result.shareUrl
          );
          if (
            this.#activeModal &&
            this.#activeModal.type === 'publicShare' &&
            this.#activeModal.sessionId === sessionId
          ) {
            this.#activeModal.confirmRotate = false;
            this.#activeModal.noticeMessage = null;
          }
          this.showToast(
            result.publicShare.publicEnabled
              ? '対局共有を公開ONにしました。'
              : '対局共有を非公開（OFF）にしました。'
          );
          return result;
        } catch (err) {
          if (err && err.status === 410) {
            this.handleRemoteSessionDeleted(sessionId, {
              message: 'この対局は既に削除されているため、対局一覧へ戻ります。',
            });
            return { deleted: true };
          }
          if (err && err.status === 409) {
            const latestMeta = this.#cloudClient.sessionMeta(sessionId);
            const latestToken = latestMeta?.publicShare?.publicToken ?? null;
            this.pruneStalePublicShareUrls(sessionId, latestToken);
            if (
              this.#activeModal &&
              this.#activeModal.type === 'publicShare' &&
              this.#activeModal.sessionId === sessionId
            ) {
              this.#activeModal.confirmRotate = false;
              this.#activeModal.noticeMessage = null;
            }
          }
          throw err;
        }
      },
      { modalErrorTarget: 'publicShare' }
    );
  }

  /**
   * 対局共有のゲスト枠参加許可 `ON`/`OFF` 切替（`PUT /api/v1/sessions/:id/public-share`）を実行する（`RULE-CLD-011`・`012`）。
   * 公開 ON かつ未引き継ぎゲスト枠が存在する対局を対象とし、`409` 競合時・`410` 削除済時も安全に反映する。
   * @param {string} sessionId 対象対局セッション ID
   * @param {boolean} nextGuestJoinEnabled 切替先のゲスト枠参加許可状態
   * @returns {Promise<any>} 実行結果
   */
  async handleTogglePublicShareGuestJoin(sessionId, nextGuestJoinEnabled) {
    return this.runCloudAction(
      async () => {
        const meta = this.#cloudClient.sessionMeta(sessionId);
        if (!meta || !meta.publicShare || meta.publicShare.publicEnabled !== true) {
          throw new Error('公開ONの対局共有設定が見つかりません。');
        }
        const baseVersion = Number.isSafeInteger(meta.publicShare.lockVersion)
          ? meta.publicShare.lockVersion
          : null;
        try {
          const result = await this.#cloudClient.updatePublicShare(sessionId, {
            publicEnabled: true,
            guestJoinEnabled: Boolean(nextGuestJoinEnabled),
            baseVersion,
          });
          this.cachePublicShareUrl(
            sessionId,
            result.publicShare.publicToken,
            result.shareUrl
          );
          if (
            this.#activeModal &&
            this.#activeModal.type === 'publicShare' &&
            this.#activeModal.sessionId === sessionId
          ) {
            this.#activeModal.confirmRotate = false;
            this.#activeModal.noticeMessage = null;
          }
          this.showToast(
            result.publicShare.guestJoinEnabled
              ? 'ゲスト枠の参加（引き継ぎ）を許可（ON）にしました。'
              : 'ゲスト枠の参加（引き継ぎ）を不許可（OFF）にしました。'
          );
          return result;
        } catch (err) {
          if (err && err.status === 410) {
            this.handleRemoteSessionDeleted(sessionId, {
              message: 'この対局は既に削除されているため、対局一覧へ戻ります。',
            });
            return { deleted: true };
          }
          if (err && err.status === 409) {
            const latestMeta = this.#cloudClient.sessionMeta(sessionId);
            const latestToken = latestMeta?.publicShare?.publicToken ?? null;
            this.pruneStalePublicShareUrls(sessionId, latestToken);
            if (
              this.#activeModal &&
              this.#activeModal.type === 'publicShare' &&
              this.#activeModal.sessionId === sessionId
            ) {
              this.#activeModal.confirmRotate = false;
              this.#activeModal.noticeMessage = null;
            }
          }
          throw err;
        }
      },
      { modalErrorTarget: 'publicShare' }
    );
  }

  /**
   * 対局共有 URL の再発行（`POST /api/v1/sessions/:id/public-share/rotate`）を実行し、旧 URL を即時失効させて新 URL・QR を表示する（`RULE-CLD-012`）。
   * `409` 競合時は最新 `publicShare` を反映して通知、`410` 削除済時は削除処理と `00500` 遷移を実行する。
   * @param {string} sessionId 対象対局セッション ID
   * @returns {Promise<any>} 実行結果
   */
  async handleRotatePublicShare(sessionId) {
    return this.runCloudAction(
      async () => {
        const meta = this.#cloudClient.sessionMeta(sessionId);
        if (
          !meta ||
          !meta.publicShare ||
          !Number.isSafeInteger(meta.publicShare.lockVersion)
        ) {
          throw new Error('再発行対象の対局共有設定が見つかりません。');
        }
        try {
          const result = await this.#cloudClient.rotatePublicShare(
            sessionId,
            meta.publicShare.lockVersion
          );
          this.cachePublicShareUrl(
            sessionId,
            result.publicShare.publicToken,
            result.shareUrl
          );
          if (
            this.#activeModal &&
            this.#activeModal.type === 'publicShare' &&
            this.#activeModal.sessionId === sessionId
          ) {
            this.#activeModal.confirmRotate = false;
            this.#activeModal.noticeMessage =
              '共有URLを再発行しました。旧URLは即時に無効になりました。';
          }
          this.showToast('共有URLを再発行しました。旧URLは無効になりました。');
          return result;
        } catch (err) {
          if (err && err.status === 410) {
            this.handleRemoteSessionDeleted(sessionId, {
              message: 'この対局は既に削除されているため、対局一覧へ戻ります。',
            });
            return { deleted: true };
          }
          if (err && err.status === 409) {
            const latestMeta = this.#cloudClient.sessionMeta(sessionId);
            const latestToken = latestMeta?.publicShare?.publicToken ?? null;
            this.pruneStalePublicShareUrls(sessionId, latestToken);
            if (
              this.#activeModal &&
              this.#activeModal.type === 'publicShare' &&
              this.#activeModal.sessionId === sessionId
            ) {
              this.#activeModal.confirmRotate = false;
              this.#activeModal.noticeMessage = null;
            }
          }
          throw err;
        }
      },
      { modalErrorTarget: 'publicShare' }
    );
  }

  /**
   * 共有トークンに対して `inspectPublicShare` を実行し、既参加対局なら通常編集画面を、未参加（未ログイン含む）ならアプリ内閲覧専用画面を開く本体処理（`RULE-00900-001`・`RULE-CLD-011`）。
   * 既存の `runCloudAction` 内外双方から共用する。
   * @param {string} rawInputOrToken 共有 URL または公開共有トークン
   * @param {{ parseInput?: boolean, openGuestJoinModal?: boolean }} [options] 実行オプション
   * @returns {Promise<{ mode: 'participant'|'readOnly', sessionId: string, inspected: object }>} 開いた結果
   */
  async executeOpenPublicShare(rawInputOrToken, options = {}) {
    const token = options.parseInput
      ? this.extractPublicShareTokenFromInput(rawInputOrToken)
      : String(rawInputOrToken ?? '').trim();
    if (token.length === 0) {
      throw new Error('共有 URL または共有トークンを入力してください。');
    }

    const inspected = await this.#cloudClient.inspectPublicShare(token);
    const sessionId = inspected.session.gameSessionId;

    if (inspected.isParticipant === true && this.#cloudClient.isAuthenticated()) {
      if (this.#pendingCloudInitialSync) {
        this.#pendingShareToken = token;
        this.#pendingShareClaimAfterLogin = Boolean(options.openGuestJoinModal);
        const msg =
          '初回クラウド同期の選択が未完了のため、参加中の対局を開く前に同期方式を選択してください。';
        this.openModal({
          type: 'cloudInitialSync',
          step: 'choose',
          errorMessage: null,
        });
        this.showToast(msg, { isError: true });
        return { mode: 'pendingInitialSync', sessionId, inspected };
      }
      if (!this.isCloudSyncActive()) {
        throw new Error(
          'クラウド同期が有効でないため参加中の対局を開けませんでした。アカウント設定を確認してください。'
        );
      }

      this.#pendingShareToken = null;
      this.#pendingShareClaimAfterLogin = false;
      this.#readOnlyShareState = null;

      if (
        (!this.#store.sessions().has(sessionId) ||
          this.#cloudClient.sessionMeta(sessionId) === null) &&
        this.#pendingMutationQueue.count() === 0
      ) {
        const bootstrap = await this.#cloudClient.getBootstrap();
        this.applyBootstrapToLocalStore(bootstrap);
      }
      if (!this.#store.sessions().has(sessionId)) {
        throw new Error('参加中の対象対局をローカルへ同期できませんでした。未送信の変更を同期してから再度お試しください。');
      }
      this.#store.selectSession(sessionId);
      this.#activeSessionKind = 'set';
      this.resetInlineDraftForCurrentSession();
      if (this.#activeModal !== null) {
        this.closeModal({ deferPwaReload: true, closeAll: true, force: true });
      }
      this.setActiveScreen('00100');
      this.showToast('参加中の対局を開きました。');
      return { mode: 'participant', sessionId, inspected };
    }

    const readOnlyStore = this.#cloudClient.buildReadOnlyStoreFromPublicShare(inspected.session);
    let returnScreen = this.#readOnlyShareState?.returnScreen ?? this.#activeScreen;
    const returnLedgerTab = this.#readOnlyShareState?.returnLedgerTab ?? this.#activeLedgerTab;
    if (
      (returnScreen === '00100' || returnScreen === '00200') &&
      this.#store.currentSession() === null
    ) {
      returnScreen = '00500';
    }

    this.#pendingShareToken = null;
    this.#pendingShareClaimAfterLogin = false;
    this.#readOnlyShareState = {
      token,
      store: readOnlyStore,
      sessionId,
      publicShare: inspected.publicShare,
      claimableGuestSlots: inspected.claimableGuestSlots,
      returnScreen,
      returnLedgerTab,
    };

    if (this.#activeModal !== null) {
      this.closeModal({ deferPwaReload: true, closeAll: true, force: true });
    }
    this.setActiveScreen('00100');

    if (
      options.openGuestJoinModal === true &&
      this.isCloudSyncActive() &&
      inspected.publicShare.guestJoinEnabled === true &&
      inspected.claimableGuestSlots.length > 0
    ) {
      this.openModal({
        type: 'publicShareJoin',
        step: 'select',
        token,
        sessionDate: readOnlyStore.currentSession()?.date() ?? '',
        claimableGuestSlots: inspected.claimableGuestSlots.map((s) => ({ ...s })),
        selectedSlotNo: inspected.claimableGuestSlots[0].slotNo,
        claimResult: null,
        friendRequestSent: false,
        errorMessage: null,
      });
    }

    return { mode: 'readOnly', sessionId, inspected };
  }

  /**
   * 共有 URL または共有トークンから対局を開き（`GET /api/v1/public-shares/:publicToken`）、既参加対局なら通常編集画面を、未参加（未ログイン含む）なら閲覧専用画面を開く（`RULE-00900-001`・`RULE-CLD-011`）。
   * Universal Links・初期 URL・`00500` の `共有URLを開く` モーダルすべてを本メソッドへ一本化する。
   * @param {string} rawInputOrToken 共有 URL または公開共有トークン
   * @param {{ parseInput?: boolean, openGuestJoinModal?: boolean, modalErrorTarget?: 'publicShareOpen'|null }} [options] 実行オプション
   * @returns {Promise<any>} 実行結果
   */
  async openPublicShareByToken(rawInputOrToken, options = {}) {
    const modalErrorTarget =
      options.modalErrorTarget !== undefined
        ? options.modalErrorTarget
        : this.#activeModal?.type === 'publicShareOpen'
          ? 'publicShareOpen'
          : null;
    return this.runCloudAction(
      () => this.executeOpenPublicShare(rawInputOrToken, options),
      { modalErrorTarget }
    );
  }

  /**
   * 閲覧専用画面のゲスト枠参加モーダルで選択したゲスト枠を自分のアカウントへ引き継ぎ確定（`POST /api/v1/public-shares/:publicToken/claim`）し、
   * 通常対局へ取り込んでワンタップフレンド申請・過去一括引き継ぎ案内を表示する（`RULE-CLD-011`）。
   * @returns {Promise<any>} 実行結果
   */
  async handleClaimPublicShare() {
    if (
      !this.#activeModal ||
      this.#activeModal.type !== 'publicShareJoin' ||
      this.#activeModal.step !== 'select'
    ) {
      return null;
    }
    const token = this.#activeModal.token;
    const slotNo = Number(this.#activeModal.selectedSlotNo);
    return this.runCloudAction(
      async () => {
        if (!Number.isSafeInteger(slotNo) || slotNo < 1 || slotNo > 6) {
          throw new Error('引き継ぐゲスト枠を選択してください。');
        }
        const result = await this.#cloudClient.claimPublicShare(token, { slotNo });
        this.#pendingShareToken = null;
        this.#pendingShareClaimAfterLogin = false;
        this.#readOnlyShareState = null;
        this.#cloudClient.applySessionSnapshotToStore(this.#store, result.session);
        this.#store.selectSession(result.session.gameSessionId);
        this.#activeSessionKind = 'set';
        this.resetInlineDraftForCurrentSession();
        this.setActiveScreen('00100');
        this.#activeModal = {
          type: 'publicShareJoin',
          step: 'claimed',
          token,
          sessionDate: result.session.gameDate,
          claimableGuestSlots: [],
          selectedSlotNo: slotNo,
          claimResult: result,
          friendRequestSent: false,
          errorMessage: null,
        };
        this.showToast('ゲスト枠を引き継ぎ、共有対局へ参加しました。');
        return result;
      },
      { modalErrorTarget: 'publicShareJoin' }
    );
  }

  /**
   * 回し対局時（4人セット5〜6人・3人セット4〜5人）のインライン半荘参加メンバートグル操作を処理する。
   * 入力枠の並び順および既定の同点優先順はいずれも常にスコア帳の列順で揃え、5人目を追加しようとした場合は人数超過エラーを通知して拒否する。
   * @param {string} playerId 切替対象のプレイヤーID
   */
  handleInlineParticipantToggle(playerId) {
    const session = this.#store.currentSession();
    const draft = this.#inlineDraft;
    if (!session || !draft) return;
    const tableSize = session.gameFormat().tableSize();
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
      if (selectedSet.size >= tableSize) {
        this.showToast(`半荘の参加メンバーは${tableSize}人までです。先に1人解除してください。`, { isError: true });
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
    const tableSize = session.gameFormat().tableSize();
    if (draft.participantIds.length !== tableSize || draft.seatOrderIds.length !== tableSize) {
      const msg = `参加メンバーを${tableSize}人選択してください。`;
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
      const rule = session.resolveRule(this.#store.rules());
      const entries = draft.seatOrderIds.map((pid, seatOrder) => {
        const e = draft.entriesByPlayer.get(pid);
        if (session.isPointInput()) {
          if (e.hundredsInput === null || e.hundredsInput === '') {
            throw new Error(`参加${tableSize}人全員のポイントを入力してください。`);
          }
          const directPoint = new PointValue(e.hundredsInput, { unit: 'input' });
          return {
            playerId: pid,
            seatOrder,
            rawScore: null,
            directPoint,
            bustedBy: null,
            yakitori: false,
          };
        }
        if (e.hundredsInput === null || e.hundredsInput === '') {
          throw new Error(`参加${tableSize}人全員の素点を入力してください。`);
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
        const targetGameId = this.#editingGameId;
        this.#store.updateHalfGame(session.id(), targetGameId, {
          entries,
        });
        this.enqueueCloudHalfGameMutation(session, 'UPDATE_HALF_GAME', targetGameId, entries);
        this.showToast('半荘スコアを更新しました。');
      } else {
        const newGameId = this.generateId('g');
        this.#store.addHalfGame(session.id(), {
          id: newGameId,
          entries,
        });
        this.enqueueCloudHalfGameMutation(session, 'ADD_HALF_GAME', newGameId, entries);
        this.showToast('半荘スコアを記録しました。');
      }
      this.#isSubmitting = false;
      this.resetInlineDraftForCurrentSession();
      this.closeModal({ deferPwaReload: true });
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
      this.applyPendingPwaReloadIfSafe();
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
      if (this.isCloudSyncActive() && this.#cloudClient.sessionMeta(session.id()) !== null) {
        this.enqueueCloudSessionMutation(session.id(), 'UPDATE_CHIPS', {
          participants: [...session.participantIdsIterable()].map((pid) => ({
            slotNo: this.#cloudClient.resolveSlotNoForLocalPlayer(session.id(), pid),
            chipDeltaCount: chipMap[pid],
          })),
        });
      }
      this.#isSubmitting = false;
      this.closeModal({ deferPwaReload: true });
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
      this.applyPendingPwaReloadIfSafe();
    }
  }

  /**
   * 参加メンバー選択モーダルの検索語から新規メンバーを台帳登録し、選択済みメンバーへ追加する。
   * 未登録名の即時追加ボタン押下および検索欄での `Enter` キー押下の双方から共通実行する。
   */
  quickAddSessionMemberFromSearch() {
    if (!this.#activeModal || this.#activeModal.type !== 'sessionMemberPicker') return;
    if (this.isCloudSyncActive()) {
      void this.handleCloudQuickAddSessionMember();
      return;
    }
    const name = String(this.#activeModal.memberQuery ?? '').trim();
    const added = this.#store.addPlayer({
      id: this.generateId('p'),
      name,
    });
    const format = GameFormat.of(this.#activeModal.parentSessionModal.gameFormat);
    const maxParticipants = format.maxParticipants();
    if (this.#activeModal.playerIds.length < maxParticipants) {
      this.#activeModal.playerIds.push(added.id());
    } else {
      this.showToast(`「${added.name()}」を台帳へ追加しました（参加メンバーは${maxParticipants}人まで選択可能です）。`);
      this.#activeModal.memberQuery = '';
      const searchInput = this.#modalRoot.querySelector('[data-session-member-search]');
      if (searchInput) {
        searchInput.value = '';
      }
      this.syncSessionMemberPickerDom();
      return;
    }
    this.#activeModal.memberQuery = '';
    const searchInput = this.#modalRoot.querySelector('[data-session-member-search]');
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    this.showToast(`「${added.name()}」を追加しました。`);
    this.syncSessionMemberPickerDom();
  }

  /**
   * ベース計算ルールと任意の対局別ルール調整からルール調整サブモーダル用のドラフト状態を生成する。
   * @param {ScoringRule} baseRule ベース計算ルール
   * @param {RuleAdjustment|null} adjustment 現在の対局別ルール調整
   * @returns {object} ルール調整ドラフト
   */
  createRuleAdjustDraft(baseRule, adjustment) {
    const effective = adjustment instanceof RuleAdjustment ? adjustment.applyTo(baseRule) : baseRule;
    return {
      yakitoriEnabled: effective.yakitoriEnabled(),
      yakitoriPenalty: String(effective.yakitoriPenalty().value()),
      yakitoriMode: effective.yakitoriMode(),
      tobiEnabled: effective.tobiEnabled(),
      tobiBonus: String(effective.tobiBonus().value()),
      hakoshita: effective.hakoshita(),
      tieRule: effective.tieRule(),
      roundingUnit: effective.roundingUnit(),
      roundingMethod: effective.roundingMethod(),
    };
  }

  /**
   * 共通モーダル内のクリックイベントを処理する。
   * 確認実行、ユーザ変更選択、背景クリック・閉じるボタン、アプリ内数値キーパッド操作、対局モーダルのメンバー切替・即時追加、およびテキスト全選択コピーを担う。
   * @param {MouseEvent} event クリックイベント
   */
  handleModalClick(event) {
    if (event.target.dataset?.action === 'modal-backdrop') {
      if (this.isCloudModalBusy()) {
        return;
      }
      this.closeModal();
      return;
    }
    const target = event.target.closest('[data-action]');
    if (!target || !this.#activeModal) return;
    const action = target.dataset.action;

    try {
      if (action === 'close-modal') {
        this.closeModal();
      } else if (action === 'clear-career-user-search' && this.#activeModal.type === 'careerUser') {
        this.#activeModal.query = '';
        this.#activeModal.limit = 20;
        const searchInput = this.#modalRoot.querySelector('[data-career-user-search]');
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        this.syncCareerUserModalDom();
      } else if (action === 'load-more-career-users' && this.#activeModal.type === 'careerUser') {
        this.#activeModal.limit = (this.#activeModal.limit ?? 20) + 20;
        this.syncCareerUserModalDom();
      } else if (action === 'select-career-user' && this.#activeModal.type === 'careerUser') {
        const chosen = this.#store.players().getById(target.dataset.playerId);
        this.#careerPlayerId = chosen.id();
        this.resetCareerTrendSelection();
        this.closeModal({ deferPwaReload: true });
        this.render();
        this.applyPendingPwaReloadIfSafe();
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
        this.closeModal({ deferPwaReload: true });
        if (typeof handler === 'function') {
          handler();
        }
        this.applyPendingPwaReloadIfSafe();
      } else if (action === 'confirm-session-import' && this.#activeModal.type === 'confirmSessionImport') {
        if (this.#isSubmitting) return;
        const modal = this.#activeModal;
        const conflictMode = target.dataset.conflictMode;
        const result = this.#store.importSessionJson(modal.jsonText, {
          confirmed: true,
          conflictMode,
          idGenerator: (prefix) => this.generateId(prefix),
        });
        this.resetInlineDraftForCurrentSession();
        this.closeModal({ deferPwaReload: true });
        const toastMsg =
          result.action === 'overwritten'
            ? `${result.plan.date()} の対局を上書きインポートしました。`
            : result.action === 'duplicated'
              ? `${result.plan.date()} の対局を別対局としてインポートしました。`
              : `${result.plan.date()} の対局をインポートしました。`;
        this.showToast(toastMsg);
        this.render();
        this.applyPendingPwaReloadIfSafe();
      } else if (
        action === 'confirm-free-session-import' &&
        this.#activeModal.type === 'confirmFreeSessionImport'
      ) {
        if (this.#isSubmitting) return;
        const modal = this.#activeModal;
        const conflictMode = target.dataset.conflictMode;
        const result = this.#store.importFreeSessionJson(modal.jsonText, {
          confirmed: true,
          conflictMode,
          idGenerator: (prefix) => this.generateId(prefix),
        });
        this.closeModal({ deferPwaReload: true });
        const toastMsg =
          result.action === 'overwritten'
            ? `${result.plan.date()} のフリー対局を上書きインポートしました。`
            : result.action === 'duplicated'
              ? `${result.plan.date()} のフリー対局を別対局としてインポートしました。`
              : `${result.plan.date()} のフリー対局をインポートしました。`;
        this.showToast(toastMsg);
        this.render();
        this.applyPendingPwaReloadIfSafe();
      } else if (action === 'select-batch-conflict-mode' && this.#activeModal.type === 'confirmBatchImport') {
        const nextMode = target.dataset.conflictMode;
        if (!['skip', 'overwrite', 'duplicate'].includes(nextMode)) {
          throw new Error(`未定義の重複対局解決方式である: ${String(nextMode)}`);
        }
        this.#activeModal.selectedConflictMode = nextMode;
        this.renderModal();
      } else if (action === 'confirm-backup-overwrite' && this.#activeModal.type === 'confirmBatchImport') {
        if (this.#isSubmitting) return;
        const jsonText = this.#activeModal.jsonTexts[0];
        this.closeModal({ deferPwaReload: true });
        this.executeBackupOverwriteRestore(jsonText);
        this.applyPendingPwaReloadIfSafe();
      } else if (action === 'confirm-batch-merge' && this.#activeModal.type === 'confirmBatchImport') {
        if (this.#isSubmitting) return;
        const modal = this.#activeModal;
        const conflictMode = modal.plan.hasAnyConflict() ? modal.selectedConflictMode : 'add';
        const result = this.#store.importBatchSessions(modal.jsonTexts, {
          confirmed: true,
          conflictMode,
          sourceKind: modal.sourceKind,
          idGenerator: (prefix) => this.generateId(prefix),
        });
        this.resetInlineDraftForCurrentSession();
        this.closeModal({ deferPwaReload: true });
        this.prepareInitialSelfModalIfEmpty();
        const r = result.resolved;
        let toastMsg;
        if (r.targetSessionCount === 0) {
          toastMsg = `重複する${r.skippedCount}件の対局をスキップしました（新規追加なし）。`;
        } else if (r.skippedCount > 0) {
          toastMsg = `${r.targetSessionCount}件の対局をマージしました（重複${r.skippedCount}件スキップ）。`;
        } else if (r.overwrittenCount > 0) {
          toastMsg = `${r.targetSessionCount}件の対局をマージしました（上書き${r.overwrittenCount}件）。`;
        } else if (r.duplicatedCount > 0) {
          toastMsg = `${r.targetSessionCount}件の対局をマージしました（別対局追加${r.duplicatedCount}件）。`;
        } else {
          toastMsg = `${r.targetSessionCount}件の対局をマージしました。`;
        }
        this.showToast(toastMsg);
        this.render();
        this.applyPendingPwaReloadIfSafe();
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
        } else if (pid) {
          const selector =
            this.#activeModal.type === 'halfGame'
              ? `[data-inline-score="${CSS.escape(pid)}"]`
              : `#modal-chip-${CSS.escape(pid)}`;
          const inputEl = this.#modalRoot.querySelector(selector);
          if (inputEl && document.activeElement !== inputEl && typeof inputEl.focus === 'function') {
            inputEl.focus({ preventScroll: true });
          }
          this.moveCaretToEnd(inputEl);
        }
      } else if (
        action === 'keypad-press' &&
        (this.#activeModal.type === 'halfGame' || this.#activeModal.type === 'chip')
      ) {
        this.handleKeypadPress(target.dataset.keypadKey);
      } else if (action === 'keypad-press' && this.#activeModal.type === 'freeHalfGame') {
        this.handleFreeHalfGameKeypadPress(target.dataset.keypadKey);
      } else if (action === 'keypad-press' && this.#activeModal.type === 'freeChip') {
        this.handleFreeChipKeypadPress(target.dataset.keypadKey);
      } else if (
        action === 'select-free-game-rank' &&
        this.#activeModal.type === 'freeHalfGame'
      ) {
        const nextRank = Number(target.dataset.finishRank);
        if (
          !Number.isSafeInteger(nextRank) ||
          nextRank < 1 ||
          nextRank > this.#activeModal.tablePlayerCount
        ) {
          throw new Error(`着順が卓人数の範囲外である: ${String(target.dataset.finishRank)}`);
        }
        this.#activeModal.finishRank = nextRank;
        this.syncFreeHalfGameModalDom();
      } else if (
        action === 'confirm-delete-free-game' &&
        this.#activeModal.type === 'freeHalfGame'
      ) {
        const freeGameId = target.dataset.freeGameId;
        this.openModal({
          type: 'confirm',
          title: '半荘を削除',
          message: 'この半荘を削除し、残りの半荘番号を1から再採番します。よろしいですか？',
          confirmLabel: '削除する',
          danger: true,
          onConfirm: () => {
            const freeSession = this.#store.currentFreeSession();
            this.#store.removeFreeGame(freeSession.id(), freeGameId);
            this.enqueueCloudFreeSessionMutation(freeSession.id(), 'DELETE_FREE_GAME', {
              freeGameId,
            });
            this.showToast('半荘を削除しました。');
            this.render();
          },
        });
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
            if (this.isCloudSyncActive() && this.#cloudClient.sessionMeta(session.id()) !== null) {
              this.enqueueCloudSessionMutation(session.id(), 'DELETE_HALF_GAME', {
                halfGameId: gameId,
              });
            }
            this.resetInlineDraftForCurrentSession();
            this.showToast('半荘を削除しました。');
            this.render();
          },
        });
      } else if (action === 'select-session-game-format' && this.#activeModal.type === 'session') {
        if (this.#isSubmitting) return;
        if (this.#activeModal.gameFormatLocked || this.#activeModal.inputModeLocked) {
          return;
        }
        const rawFormat = String(target.dataset.gameFormat ?? '').trim();
        if (rawFormat === 'FREE') {
          if (this.#activeModal.mode === 'edit') {
            return;
          }
          if (this.#activeModal.sessionKind === 'free') {
            return;
          }
          this.syncSessionModalFieldsFromDom();
          this.#activeModal.sessionKind = 'free';
          if (
            !this.#activeModal.freeRuleId ||
            !this.#store.freeRules().has(this.#activeModal.freeRuleId)
          ) {
            this.#activeModal.freeRuleId = this.#store.defaultFreeRuleId();
          }
          this.renderModal();
          return;
        }
        const nextFormat = GameFormat.of(rawFormat);
        const wasFree = this.#activeModal.sessionKind === 'free';
        if (!wasFree && this.#activeModal.gameFormat === nextFormat.code()) {
          return;
        }
        this.syncSessionModalFieldsFromDom();
        this.#activeModal.sessionKind = 'set';
        this.#activeModal.gameFormat = nextFormat.code();
        if (this.#activeModal.inputMode === 'raw') {
          const currentRuleMatches =
            this.#activeModal.mode === 'edit' &&
            this.#activeModal.ruleId &&
            this.#store.rules().has(this.#activeModal.ruleId) &&
            this.#store.rules().getById(this.#activeModal.ruleId).gameFormat().equals(nextFormat);
          if (!currentRuleMatches) {
            const candidate = this.#store.defaultRuleCandidateForFormat(nextFormat);
            this.#activeModal.ruleId = candidate.ruleId;
            this.#activeModal.ruleAdjustment = candidate.ruleAdjustment;
          }
        } else {
          this.#activeModal.ruleId = null;
          this.#activeModal.ruleAdjustment = null;
        }
        this.renderModal();
      } else if (action === 'select-session-input-mode' && this.#activeModal.type === 'session') {
        if (this.#isSubmitting) return;
        if (this.#activeModal.inputModeLocked || this.#activeModal.gameFormatLocked) {
          return;
        }
        const nextMode = target.dataset.inputMode;
        if (nextMode !== 'raw' && nextMode !== 'point') {
          throw new Error(`未定義の入力方式である: ${String(nextMode)}`);
        }
        if (this.#activeModal.inputMode === nextMode) {
          return;
        }
        this.syncSessionModalFieldsFromDom();
        this.#activeModal.inputMode = nextMode;
        if (nextMode === 'point') {
          this.#activeModal.ruleAdjustment = null;
        } else {
          const currentFormat = GameFormat.of(this.#activeModal.gameFormat);
          const hasCompatibleRule =
            this.#activeModal.ruleId &&
            this.#store.rules().has(this.#activeModal.ruleId) &&
            this.#store.rules().getById(this.#activeModal.ruleId).gameFormat().equals(currentFormat);
          if (!hasCompatibleRule) {
            const candidate = this.#store.defaultRuleCandidateForFormat(currentFormat);
            this.#activeModal.ruleId = candidate.ruleId;
            this.#activeModal.ruleAdjustment = candidate.ruleAdjustment;
          }
        }
        this.renderModal();
      } else if (action === 'open-session-rule-adjust' && this.#activeModal.type === 'session') {
        if (this.#isSubmitting) return;
        if (this.#activeModal.inputMode !== 'raw') return;
        this.syncSessionModalFieldsFromDom();
        const baseRule = this.#store.rules().getById(this.#activeModal.ruleId);
        const parentSessionModal = this.#activeModal;
        this.#activeModal = {
          type: 'sessionRuleAdjust',
          parentSessionModal,
          baseRuleId: baseRule.id(),
          draft: this.createRuleAdjustDraft(baseRule, parentSessionModal.ruleAdjustment),
        };
        this.renderModal();
      } else if (action === 'open-session-member-picker' && this.#activeModal.type === 'session') {
        if (this.#isSubmitting) return;
        this.syncSessionModalFieldsFromDom();
        const parentSessionModal = this.#activeModal;
        this.#activeModal = {
          type: 'sessionMemberPicker',
          parentSessionModal,
          playerIds: [...parentSessionModal.playerIds],
          memberQuery: '',
        };
        this.renderModal();
      } else if (
        action === 'apply-session-member-picker' &&
        this.#activeModal.type === 'sessionMemberPicker'
      ) {
        const parentSessionModal = this.#activeModal.parentSessionModal;
        parentSessionModal.playerIds = [...this.#activeModal.playerIds];
        this.#activeModal = parentSessionModal;
        this.renderModal();
      } else if (
        action === 'set-adjust-yakitori' &&
        this.#activeModal.type === 'sessionRuleAdjust'
      ) {
        const preset = target.dataset.yakitoriPreset;
        if (preset === 'off') {
          this.#activeModal.draft.yakitoriEnabled = false;
        } else if (preset === '10' || preset === '20') {
          this.#activeModal.draft.yakitoriEnabled = true;
          this.#activeModal.draft.yakitoriPenalty = preset;
        } else {
          throw new Error(`未定義の焼き鳥プリセットである: ${String(preset)}`);
        }
        this.renderModal();
      } else if (
        action === 'set-adjust-tobi' &&
        this.#activeModal.type === 'sessionRuleAdjust'
      ) {
        const preset = target.dataset.tobiPreset;
        if (preset === 'off') {
          this.#activeModal.draft.tobiEnabled = false;
        } else if (preset === '10' || preset === '20') {
          this.#activeModal.draft.tobiEnabled = true;
          this.#activeModal.draft.tobiBonus = preset;
        } else {
          throw new Error(`未定義の飛び賞プリセットである: ${String(preset)}`);
        }
        this.renderModal();
      } else if (
        action === 'set-adjust-tie' &&
        this.#activeModal.type === 'sessionRuleAdjust'
      ) {
        const tieRule = target.dataset.tieRule;
        if (tieRule !== 'seat' && tieRule !== 'split') {
          throw new Error(`未定義の同点処理区分である: ${String(tieRule)}`);
        }
        this.#activeModal.draft.tieRule = tieRule;
        this.renderModal();
      } else if (
        action === 'set-adjust-rounding-unit' &&
        this.#activeModal.type === 'sessionRuleAdjust'
      ) {
        const unit = Number(target.dataset.roundingUnit);
        if (![100, 500, 1000, 5000, 10000].includes(unit)) {
          throw new Error(`未定義の端数対象位である: ${String(target.dataset.roundingUnit)}`);
        }
        this.#activeModal.draft.roundingUnit = unit;
        if (unit === 100) {
          this.#activeModal.draft.roundingMethod = 'none';
        } else if (this.#activeModal.draft.roundingMethod === 'none') {
          this.#activeModal.draft.roundingMethod = 'goshya';
        }
        this.renderModal();
      } else if (
        action === 'set-adjust-rounding-method' &&
        this.#activeModal.type === 'sessionRuleAdjust'
      ) {
        const method = target.dataset.roundingMethod;
        if (!['goshya', 'round', 'floor', 'ceil'].includes(method)) {
          throw new Error(`未定義の端数丸め方式である: ${String(method)}`);
        }
        this.#activeModal.draft.roundingMethod = method;
        this.renderModal();
      } else if (
        action === 'reset-rule-adjust' &&
        this.#activeModal.type === 'sessionRuleAdjust'
      ) {
        const baseRule = this.#store.rules().getById(this.#activeModal.baseRuleId);
        this.#activeModal.draft = this.createRuleAdjustDraft(baseRule, null);
        this.renderModal();
      } else if (
        action === 'clear-session-member-search' &&
        this.#activeModal.type === 'sessionMemberPicker'
      ) {
        this.#activeModal.memberQuery = '';
        const searchInput = this.#modalRoot.querySelector('[data-session-member-search]');
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        this.syncSessionMemberPickerDom();
      } else if (
        action === 'toggle-modal-player' &&
        (this.#activeModal.type === 'session' || this.#activeModal.type === 'sessionMemberPicker')
      ) {
        if (this.#isSubmitting) return;
        const formatSource =
          this.#activeModal.type === 'session'
            ? this.#activeModal.gameFormat
            : this.#activeModal.parentSessionModal.gameFormat;
        const maxParticipants = GameFormat.of(formatSource).maxParticipants();
        const pid = target.dataset.playerId;
        const idx = this.#activeModal.playerIds.indexOf(pid);
        if (idx !== -1) {
          this.#activeModal.playerIds.splice(idx, 1);
        } else {
          if (this.#activeModal.playerIds.length >= maxParticipants) {
            this.showToast(`参加メンバーは${maxParticipants}人まで選択できます。`, { isError: true });
            return;
          }
          this.#activeModal.playerIds.push(pid);
        }
        this.syncSessionMemberPickerDom();
      } else if (
        action === 'quick-add-member-from-search' &&
        this.#activeModal.type === 'sessionMemberPicker'
      ) {
        this.quickAddSessionMemberFromSearch();
      } else if (
        action === 'select-cloud-friend-participant' &&
        this.#activeModal.type === 'sessionMemberPicker'
      ) {
        const friendUserId = String(target.dataset.userId ?? '').trim();
        const friendName = String(target.dataset.displayName ?? '').trim();
        if (!friendUserId || !friendName) return;
        const maxParticipants = GameFormat.of(
          this.#activeModal.parentSessionModal.gameFormat
        ).maxParticipants();
        if (this.#activeModal.playerIds.length >= maxParticipants) {
          this.showToast(`参加メンバーは${maxParticipants}人まで選択できます。`, { isError: true });
          return;
        }
        if (!this.#store.players().has(friendUserId)) {
          let uniqueName = friendName.slice(0, 16);
          if (this.#store.players().findByName(uniqueName) !== null) {
            let suffix = 2;
            while (suffix < 1000) {
              const tag = `(${suffix})`;
              const candidate = `${friendName.slice(0, 16 - tag.length)}${tag}`;
              if (this.#store.players().findByName(candidate) === null) {
                uniqueName = candidate;
                break;
              }
              suffix += 1;
            }
          }
          this.#store.addPlayer({ id: friendUserId, name: uniqueName });
        }
        if (!this.#activeModal.playerIds.includes(friendUserId)) {
          this.#activeModal.playerIds.push(friendUserId);
        }
        this.syncSessionMemberPickerDom();
      } else if (
        action === 'reset-session-list-filter-modal' &&
        this.#activeModal.type === 'sessionListFilter'
      ) {
        this.#activeModal.draft = {
          memberQuery: '',
          period: 'all',
          startDate: '',
          endDate: '',
          gameFormat: 'all',
          ruleId: '',
          startDateBadInput: false,
          endDateBadInput: false,
        };
        this.renderModal();
      } else if (
        action === 'reset-stats-filter-modal' &&
        this.#activeModal.type === 'statsFilter'
      ) {
        this.#activeModal.errorMessage = null;
        this.#activeModal.draft = this.createInitialStatsFilter();
        this.renderModal();
      } else if (
        action === 'clear-stats-member-search' &&
        this.#activeModal.type === 'statsFilter'
      ) {
        this.#activeModal.draft.memberQuery = '';
        const searchInput = this.#modalRoot.querySelector('#stats-member-search');
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        this.syncStatsMemberPickerDom();
      } else if (
        action === 'toggle-stats-participant' &&
        this.#activeModal.type === 'statsFilter'
      ) {
        const pid = String(target.dataset.playerId ?? '').trim();
        if (!pid) return;
        const ids = this.#activeModal.draft.participantIds;
        const idx = ids.indexOf(pid);
        if (idx !== -1) {
          ids.splice(idx, 1);
        } else {
          this.#store.players().getById(pid);
          ids.push(pid);
        }
        this.renderModal();
      } else if (
        action === 'export-session-json' &&
        this.#activeModal.type === 'session' &&
        this.#activeModal.mode === 'edit'
      ) {
        this.#lastExportPromise = this.exportSessionJson(target.dataset.sessionId);
      } else if (
        action === 'export-free-session-json' &&
        this.#activeModal.type === 'freeSessionEdit'
      ) {
        this.#lastExportPromise = this.exportFreeSessionJson(target.dataset.freeSessionId);
      } else if (
        action === 'manual-resync-free-session' &&
        this.#activeModal.type === 'freeSessionEdit'
      ) {
        if (this.#isSubmitting || this.#pendingMutationQueue.isFlushing()) {
          return;
        }
        this.closeModal({ deferPwaReload: true, closeAll: true });
        void this.flushPendingMutations({ userInitiated: true });
      } else if (
        action === 'confirm-delete-free-session' &&
        this.#activeModal.type === 'freeSessionEdit'
      ) {
        this.openConfirmDeleteFreeSessionModal(target.dataset.freeSessionId);
      } else if (
        action === 'confirm-delete-free-rule' &&
        this.#activeModal.type === 'freeRule' &&
        this.#activeModal.mode === 'edit'
      ) {
        this.openConfirmDeleteFreeRuleModal(target.dataset.freeRuleId);
      } else if (
        action === 'open-public-share-modal' &&
        this.#activeModal.type === 'session' &&
        this.#activeModal.mode === 'edit'
      ) {
        const sid = String(target.dataset.sessionId ?? this.#activeModal.sessionId ?? '').trim();
        if (!this.isCloudSyncActive() || !sid || this.#cloudClient.sessionMeta(sid) === null) {
          throw new Error('対局共有を設定できるクラウド対局ではありません。');
        }
        this.openModal({
          type: 'publicShare',
          sessionId: sid,
          confirmRotate: false,
          errorMessage: null,
          noticeMessage: null,
        });
      } else if (
        action === 'manual-resync-session' &&
        this.#activeModal.type === 'session' &&
        this.#activeModal.mode === 'edit'
      ) {
        if (this.#isSubmitting || this.#pendingMutationQueue.isFlushing()) {
          return;
        }
        this.closeModal({ deferPwaReload: true, closeAll: true });
        void this.flushPendingMutations({ userInitiated: true });
      } else if (action === 'confirm-delete-player' && this.#activeModal.type === 'editPlayer') {
        this.openConfirmDeletePlayerModal(target.dataset.playerId);
      } else if (action === 'confirm-delete-rule' && this.#activeModal.type === 'rule' && this.#activeModal.mode === 'edit') {
        this.openConfirmDeleteRuleModal(target.dataset.ruleId);
      } else if (action === 'confirm-delete-session') {
        this.openConfirmDeleteSessionModal(target.dataset.sessionId);
      } else if (action === 'cloud-initial-upload' && this.#activeModal.type === 'cloudInitialSync') {
        void this.handleCloudInitialUpload();
      } else if (action === 'cloud-initial-download-confirm' && this.#activeModal.type === 'cloudInitialSync') {
        this.#activeModal.step = 'confirmOverwrite';
        this.#activeModal.errorMessage = null;
        this.renderModal();
      } else if (action === 'cloud-initial-sync-back' && this.#activeModal.type === 'cloudInitialSync') {
        this.#activeModal.step = 'choose';
        this.#activeModal.errorMessage = null;
        this.renderModal();
      } else if (action === 'cloud-initial-download-execute' && this.#activeModal.type === 'cloudInitialSync') {
        void this.handleCloudInitialDownload();
      } else if (action === 'execute-delete-account' && this.#activeModal.type === 'deleteAccount') {
        void this.handleAccountDeleteExecute();
      } else if (action === 'copy-friend-code' && this.#activeModal.type === 'friendCodeQr') {
        this.copyTextWithFallback(this.#activeModal.friendCode, 'フレンドコード');
      } else if (action === 'clear-friend-alias' && this.#activeModal.type === 'friendDetail') {
        void this.handleUpdateFriendAlias(this.#activeModal.userId, null);
      } else if (action === 'friend-detail-remove' && this.#activeModal.type === 'friendDetail') {
        this.openConfirmRemoveFriendModal(
          target.dataset.userId ?? this.#activeModal.userId,
          target.dataset.displayName ?? '',
          Number(target.dataset.lockVersion)
        );
      } else if (action === 'friend-detail-block' && this.#activeModal.type === 'friendDetail') {
        this.openConfirmBlockFriendModal(
          target.dataset.userId ?? this.#activeModal.userId,
          target.dataset.displayName ?? '',
          Number(target.dataset.lockVersion)
        );
      } else if (
        action === 'resolve-conflict-accept-server' &&
        this.#activeModal.type === 'syncConflict'
      ) {
        this.handleResolveConflictAcceptServer();
      } else if (
        action === 'resolve-conflict-overwrite' &&
        this.#activeModal.type === 'syncConflict'
      ) {
        void this.handleResolveConflictOverwrite();
      } else if (
        action === 'toggle-public-share' &&
        this.#activeModal.type === 'publicShare'
      ) {
        const sid = target.dataset.sessionId ?? this.#activeModal.sessionId;
        const nextEnabled = target.dataset.nextEnabled === 'true';
        void this.handleTogglePublicShare(sid, nextEnabled);
      } else if (
        action === 'toggle-public-share-guest-join' &&
        this.#activeModal.type === 'publicShare'
      ) {
        const sid = target.dataset.sessionId ?? this.#activeModal.sessionId;
        const nextGuestJoin = target.dataset.nextGuestJoin === 'true';
        void this.handleTogglePublicShareGuestJoin(sid, nextGuestJoin);
      } else if (
        action === 'copy-public-share-url' &&
        this.#activeModal.type === 'publicShare'
      ) {
        const sid = target.dataset.sessionId ?? this.#activeModal.sessionId;
        const meta = this.#cloudClient.sessionMeta(sid);
        if (!meta || !meta.publicShare || meta.publicShare.publicEnabled !== true) {
          throw new Error('コピー対象の共有 URL が公開されていません。');
        }
        const shareUrl = this.resolvePublicShareUrl(sid, meta.publicShare);
        this.copyTextWithFallback(shareUrl, '対局共有URL');
      } else if (
        action === 'confirm-rotate-public-share' &&
        this.#activeModal.type === 'publicShare'
      ) {
        const sid = target.dataset.sessionId ?? this.#activeModal.sessionId;
        const currentShare = this.#cloudClient.sessionMeta(sid)?.publicShare ?? null;
        this.#activeModal.confirmRotate = true;
        this.#activeModal.confirmRotateToken = currentShare?.publicToken ?? null;
        this.#activeModal.confirmRotateLockVersion = Number.isSafeInteger(
          currentShare?.lockVersion
        )
          ? currentShare.lockVersion
          : null;
        this.#activeModal.errorMessage = null;
        this.#activeModal.noticeMessage = null;
        this.renderModal();
      } else if (
        action === 'cancel-rotate-public-share' &&
        this.#activeModal.type === 'publicShare'
      ) {
        this.#activeModal.confirmRotate = false;
        this.#activeModal.confirmRotateToken = null;
        this.#activeModal.confirmRotateLockVersion = null;
        this.renderModal();
      } else if (
        action === 'execute-rotate-public-share' &&
        this.#activeModal.type === 'publicShare'
      ) {
        const sid = target.dataset.sessionId ?? this.#activeModal.sessionId;
        void this.handleRotatePublicShare(sid);
      } else if (
        action === 'public-share-send-friend-request' &&
        this.#activeModal.type === 'publicShareJoin'
      ) {
        void this.handleSendFriendRequest(target.dataset.friendCode ?? '', {
          fromPublicShareJoinModal: true,
        });
      } else if (
        action === 'public-share-go-account-claims' &&
        this.#activeModal.type === 'publicShareJoin'
      ) {
        this.closeModal({ deferPwaReload: true });
        this.setActiveScreen('00400', { ledgerTab: 'account' });
        this.render();
      } else if (
        action === 'open-claimed-public-share-session' &&
        this.#activeModal.type === 'publicShareJoin'
      ) {
        const sid = String(target.dataset.sessionId ?? '').trim();
        if (sid && this.#store.sessions().has(sid)) {
          this.#store.selectSession(sid);
          this.#activeSessionKind = 'set';
          this.resetInlineDraftForCurrentSession();
        }
        this.closeModal({ deferPwaReload: true });
        this.setActiveScreen('00100');
        this.render();
      } else if (
        action === 'open-duplicate-shared-session' &&
        this.#activeModal.type === 'duplicateSharedSession'
      ) {
        this.handleOpenDuplicateSharedSession(target.dataset.sessionId ?? '');
      } else if (
        action === 'create-duplicate-shared-session-anyway' &&
        this.#activeModal.type === 'duplicateSharedSession'
      ) {
        void this.handleCloudCreateSession(this.#activeModal.parentSessionModal, {
          skipDuplicateCheck: true,
        });
      } else if (
        action === 'guest-claim-back' &&
        this.#activeModal.type === 'guestClaimCreate'
      ) {
        if (this.#isSubmitting) return;
        this.#activeModal.step = 'select';
        this.#activeModal.errorMessage = null;
        this.renderModal();
      } else if (
        action === 'guest-claim-submit' &&
        this.#activeModal.type === 'guestClaimCreate'
      ) {
        void this.handleCreateGuestClaim(
          this.#activeModal.guestPlayerId,
          this.#activeModal.targetUserId
        );
      } else if (
        action === 'initial-self-apple-login' &&
        this.#activeModal.type === 'initialSelf'
      ) {
        void this.handleAccountAppleAuth({
          linkToCurrentUser: false,
          modalErrorTarget: 'initialSelf',
        });
      } else if (
        action === 'initial-self-retry-bootstrap' &&
        this.#activeModal.type === 'initialSelf'
      ) {
        void this.runCloudAction(() => this.completeCloudLoginFlow(), {
          modalErrorTarget: 'initialSelf',
        });
      } else if (
        action === 'initial-self-email-login' &&
        this.#activeModal.type === 'initialSelf'
      ) {
        if (this.#isSubmitting) return;
        this.closeModal({ deferPwaReload: true });
        this.setActiveScreen('00400');
        this.setActiveLedgerTab('account');
        this.render();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (this.#activeModal === null) {
        this.#inlineBannerError = msg;
        this.render({ skipModal: true });
      }
      this.showToast(msg, { isError: true });
    }
  }

  /**
   * プレイヤー削除の共通確認モーダルを開く。
   * 削除対象プレイヤーの存在を検証し、承認後に台帳からの削除・絞り込み条件からの除外・対象プレイヤー指定のリセットを実行する。
   * @param {string} playerId 削除対象のプレイヤーID
   */
  openConfirmDeletePlayerModal(playerId) {
    const player = this.#store.players().getById(playerId);
    if (this.isCloudSyncActive() && !this.isEditableCloudGuest(player.id())) {
      throw new Error('ログイン中は自己所有の未引き継ぎゲストのみ削除できます。');
    }
    this.openModal({
      type: 'confirm',
      title: 'プレイヤーを削除',
      message: `「${player.name()}」を台帳から削除します。よろしいですか？`,
      confirmLabel: '削除する',
      danger: true,
      onConfirm: () => {
        if (this.isCloudSyncActive()) {
          if (!this.isEditableCloudGuest(player.id())) {
            throw new Error('ログイン中は自己所有の未引き継ぎゲストのみ削除できます。');
          }
          void this.handleCloudDeleteGuest(player.id());
          return;
        }
        this.#store.removePlayer(player.id());
        this.#statsFilter.participantIds = this.#statsFilter.participantIds.filter(
          (pid) => pid !== player.id()
        );
        if (this.#careerPlayerId === player.id()) {
          this.#careerPlayerId = null;
          this.resetCareerTrendSelection();
        }
        if (this.#store.selfPlayer() === null) {
          this.#sessionListFilter.selfOnly = false;
        }
        this.showToast(`「${player.name()}」を削除しました。`);
        this.render();
      },
    });
  }

  /**
   * 計算ルール削除の共通確認モーダルを開く。
   * 削除対象計算ルールの存在を検証し、承認後に台帳からの削除および絞り込み条件からの解除を実行する。
   * @param {string} ruleId 削除対象の計算ルールID
   */
  openConfirmDeleteRuleModal(ruleId) {
    const rule = this.#store.rules().getById(ruleId);
    this.openModal({
      type: 'confirm',
      title: '計算ルールを削除',
      message: `計算ルール「${rule.name()}」を削除します。よろしいですか？`,
      confirmLabel: '削除する',
      danger: true,
      onConfirm: () => {
        if (this.isCloudSyncActive() && this.#cloudClient.ruleMeta(rule.id()) !== null) {
          void this.handleCloudDeleteRule(rule.id());
          return;
        }
        this.#store.removeRule(rule.id());
        if (this.#statsFilter.ruleId === rule.id()) {
          this.#statsFilter.ruleId = '';
        }
        if (this.#sessionListFilter.ruleId === rule.id()) {
          this.#sessionListFilter.ruleId = '';
        }
        this.showToast(`「${rule.name()}」を削除しました。`);
        this.render();
      },
    });
  }

  /**
   * フリー計算ルール削除の共通確認モーダルを開く（`RULE-FREE-002`・`RULE-FREE-009`）。
   * 承認後にローカル台帳（ログイン時はクラウド API 経由）からの削除および絞り込み条件からの解除を実行する。
   * @param {string} freeRuleId 削除対象のフリー計算ルールID
   */
  openConfirmDeleteFreeRuleModal(freeRuleId) {
    const rule = this.#store.freeRules().getById(freeRuleId);
    this.openModal({
      type: 'confirm',
      title: 'フリー計算ルールを削除',
      message: `フリー計算ルール「${rule.name()}」を削除します。よろしいですか？`,
      confirmLabel: '削除する',
      danger: true,
      onConfirm: () => {
        if (this.isCloudSyncActive() && this.#cloudClient.freeRuleMeta(rule.id()) !== null) {
          void this.handleCloudDeleteFreeRule(rule.id());
          return;
        }
        this.#store.removeFreeRule(rule.id());
        if (this.#statsFilter.ruleId === rule.id()) {
          this.#statsFilter.ruleId = '';
        }
        if (this.#sessionListFilter.ruleId === rule.id()) {
          this.#sessionListFilter.ruleId = '';
        }
        this.showToast(`「${rule.name()}」を削除しました。`);
        this.render();
      },
    });
  }

  /**
   * 対局設定モーダル内の現在入力値を再描画前にモーダル状態へ退避する。
   * 日付・計算ルール・フリー用ルール・メモの入力状態を保持する。
   */
  syncSessionModalFieldsFromDom() {
    const form = this.#modalRoot.querySelector('form[data-modal-form="session"]');
    if (!form || !this.#activeModal || this.#activeModal.type !== 'session') return;
    const fd = new FormData(form);
    this.#activeModal.date = String(fd.get('date') ?? '');
    if (form.querySelector('#session-rule-input')) {
      const nextRuleId = String(fd.get('ruleId') ?? '');
      if (nextRuleId !== this.#activeModal.ruleId) {
        this.#activeModal.ruleId = nextRuleId;
        this.#activeModal.ruleAdjustment = null;
      }
    }
    if (form.querySelector('#session-free-rule-input')) {
      const nextFreeRuleId = String(fd.get('freeRuleId') ?? '');
      if (nextFreeRuleId !== '') {
        this.#activeModal.freeRuleId = nextFreeRuleId;
      }
    }
    this.#activeModal.memo = String(fd.get('memo') ?? '');
  }

  /**
   * モーダル内の入力変更時に整数サニタイズ・計算ルール検算プレビュー・半荘ドラフト・チップ差分更新を処理する。
   * 許可外文字を即時除外し、半荘素点およびチップのフォーカス維持差分更新を提供する。
   * @param {Event} event 入力イベント
   */
  handleModalInput(event) {
    const target = event.target;
    if (event.type === 'change' && target?.dataset?.action === 'import-json-file') {
      this.handleImportJsonFile(target);
      return;
    }
    if (
      this.#activeModal?.type === 'deleteAccount' &&
      target?.dataset?.action === 'toggle-delete-account-agree'
    ) {
      this.#activeModal.agreed = Boolean(target.checked);
      this.renderModal();
      return;
    }
    if (this.#activeModal?.type === 'friendDetail' && target?.name === 'aliasName') {
      this.#activeModal.draftAlias = String(target.value ?? '');
      this.#activeModal.errorMessage = null;
      return;
    }
    if (
      this.#activeModal?.type === 'publicShareJoin' &&
      target?.dataset?.action === 'select-public-share-slot'
    ) {
      const nextSlot = Number(target.value);
      if (Number.isSafeInteger(nextSlot) && nextSlot >= 1 && nextSlot <= 6) {
        this.#activeModal.selectedSlotNo = nextSlot;
        this.#activeModal.errorMessage = null;
        this.renderModal();
      }
      return;
    }
    const numericMode = target?.dataset?.numericMode;
    if (numericMode) {
      const sanitized = this.sanitizeIntegerInput(target.value, numericMode);
      if (target.value !== sanitized) {
        target.value = sanitized;
      }
    }
    if (this.#activeModal?.type === 'careerUser' && target?.hasAttribute?.('data-career-user-search')) {
      this.#activeModal.query = String(target.value ?? '');
      this.#activeModal.limit = 20;
      this.syncCareerUserModalDom();
      return;
    }
    if (this.#activeModal?.type === 'session' && target?.dataset?.action === 'change-session-rule') {
      if (this.#isSubmitting) return;
      const nextRuleId = String(target.value ?? '');
      if (nextRuleId !== this.#activeModal.ruleId) {
        this.#activeModal.ruleId = nextRuleId;
        this.#activeModal.ruleAdjustment = null;
        const summaryEl = this.#modalRoot.querySelector('[data-session-rule-summary]');
        if (summaryEl) {
          summaryEl.innerHTML = this.renderSessionRuleSummaryHtml(this.#activeModal);
        }
      }
      return;
    }
    if (
      this.#activeModal?.type === 'session' &&
      target?.dataset?.action === 'change-session-free-rule'
    ) {
      if (this.#isSubmitting) return;
      const nextFreeRuleId = String(target.value ?? '');
      if (this.#store.freeRules().has(nextFreeRuleId)) {
        this.#activeModal.freeRuleId = nextFreeRuleId;
        const summaryEl = this.#modalRoot.querySelector('[data-session-free-rule-summary]');
        if (summaryEl) {
          const rule = this.#store.freeRules().getById(nextFreeRuleId);
          summaryEl.innerHTML = `<span class="muted num">${this.escapeHtml(rule.formatSummary())}</span>`;
        }
      }
      return;
    }
    if (
      this.#activeModal?.type === 'freeSessionEdit' &&
      target?.dataset?.action === 'change-free-session-edit-rule'
    ) {
      if (this.#isSubmitting) return;
      const nextFreeRuleId = String(target.value ?? '');
      if (this.#store.freeRules().has(nextFreeRuleId)) {
        const nextRule = this.#store.freeRules().getById(nextFreeRuleId);
        if (
          this.#activeModal.tableSizeLocked &&
          nextRule.tablePlayerCount() !== this.#activeModal.tablePlayerCount
        ) {
          target.value = this.#activeModal.freeRuleId;
          this.showToast('半荘が登録されているため卓人数が異なるルールへは変更できません。', {
            isError: true,
          });
          return;
        }
        this.#activeModal.freeRuleId = nextFreeRuleId;
        this.#activeModal.gameFee = String(nextRule.gameFee());
        this.#activeModal.topPrizeFee = String(nextRule.topPrizeFee());
        const gameFeeInput = this.#modalRoot.querySelector('#free-session-game-fee-input');
        if (gameFeeInput) {
          gameFeeInput.value = this.#activeModal.gameFee;
        }
        const topPrizeInput = this.#modalRoot.querySelector('#free-session-top-prize-fee-input');
        if (topPrizeInput) {
          topPrizeInput.value = this.#activeModal.topPrizeFee;
        }
      }
      return;
    }
    if (this.#activeModal?.type === 'sessionMemberPicker' && target?.hasAttribute?.('data-session-member-search')) {
      this.#activeModal.memberQuery = String(target.value ?? '');
      this.syncSessionMemberPickerDom();
      return;
    }
    if (this.#activeModal?.type === 'statsFilter') {
      if (target?.hasAttribute?.('data-stats-member-search') || target?.name === 'memberQuery') {
        this.#activeModal.draft.memberQuery = String(target.value ?? '');
        this.syncStatsMemberPickerDom();
      } else if (target?.name === 'period') {
        const nextPeriod = String(target.value ?? '');
        if (!['all', 'thisMonth', 'lastMonth', 'thisYear', 'custom'].includes(nextPeriod)) {
          return;
        }
        this.#activeModal.draft.period = nextPeriod;
        this.#activeModal.errorMessage = null;
        if (nextPeriod !== 'custom') {
          this.#activeModal.draft.startDateBadInput = false;
          this.#activeModal.draft.endDateBadInput = false;
        }
        this.renderModal();
      } else if (target?.name === 'startDate') {
        this.#activeModal.draft.startDateBadInput = Boolean(target.validity && target.validity.badInput);
        this.#activeModal.draft.startDate = String(target.value ?? '').trim();
        this.#activeModal.errorMessage = null;
      } else if (target?.name === 'endDate') {
        this.#activeModal.draft.endDateBadInput = Boolean(target.validity && target.validity.badInput);
        this.#activeModal.draft.endDate = String(target.value ?? '').trim();
        this.#activeModal.errorMessage = null;
      } else if (target?.name === 'ruleId') {
        this.#activeModal.draft.ruleId = String(target.value ?? '').trim();
        this.#activeModal.errorMessage = null;
      }
      return;
    }
    if (this.#activeModal?.type === 'sessionListFilter') {
      if (target?.name === 'memberQuery') {
        this.#activeModal.draft.memberQuery = String(target.value ?? '');
      } else if (target?.name === 'period') {
        const nextPeriod = String(target.value ?? '');
        if (!['all', 'thisMonth', 'lastMonth', 'thisYear', 'custom'].includes(nextPeriod)) {
          return;
        }
        this.#activeModal.draft.period = nextPeriod;
        if (nextPeriod !== 'custom') {
          this.#activeModal.draft.startDateBadInput = false;
          this.#activeModal.draft.endDateBadInput = false;
        }
        this.renderModal();
      } else if (target?.name === 'startDate') {
        this.#activeModal.draft.startDateBadInput = Boolean(target.validity && target.validity.badInput);
        this.#activeModal.draft.startDate = String(target.value ?? '').trim();
      } else if (target?.name === 'endDate') {
        this.#activeModal.draft.endDateBadInput = Boolean(target.validity && target.validity.badInput);
        this.#activeModal.draft.endDate = String(target.value ?? '').trim();
      } else if (target?.name === 'gameFormat') {
        const nextFormatVal = String(target.value ?? '').trim();
        if (nextFormatVal !== 'all' && nextFormatVal !== 'FREE') {
          GameFormat.of(nextFormatVal);
        }
        this.#activeModal.draft.gameFormat = nextFormatVal;
        const currentRuleId = this.#activeModal.draft.ruleId;
        if (currentRuleId !== '') {
          if (nextFormatVal === 'FREE') {
            if (!this.#store.freeRules().has(currentRuleId)) {
              this.#activeModal.draft.ruleId = '';
            }
          } else if (
            nextFormatVal !== 'all' &&
            currentRuleId !== GameSession.POINT_INPUT_FILTER_ID
          ) {
            const targetFmt = GameFormat.of(nextFormatVal);
            const ruleMatches =
              this.#store.rules().has(currentRuleId) &&
              this.#store.rules().getById(currentRuleId).gameFormat().equals(targetFmt);
            if (!ruleMatches) {
              this.#activeModal.draft.ruleId = '';
            }
          }
        }
        this.renderModal();
      } else if (target?.name === 'ruleId') {
        this.#activeModal.draft.ruleId = String(target.value ?? '').trim();
      }
      return;
    }
    if (this.#activeModal?.type === 'sessionRuleAdjust') {
      if (target?.name === 'yakitoriPenalty') {
        this.#activeModal.draft.yakitoriPenalty = String(target.value ?? '');
      } else if (target?.name === 'yakitoriMode') {
        this.#activeModal.draft.yakitoriMode = String(target.value ?? '');
      } else if (target?.name === 'tobiBonus') {
        this.#activeModal.draft.tobiBonus = String(target.value ?? '');
      } else if (target?.name === 'hakoshita') {
        this.#activeModal.draft.hakoshita = String(target.value) === 'true';
      }
      return;
    }
    if (this.#activeModal?.type === 'guestClaimCreate') {
      if (target?.name === 'guestPlayerId') {
        this.#activeModal.guestPlayerId = String(target.value ?? '');
      } else if (target?.name === 'targetUserId') {
        this.#activeModal.targetUserId = String(target.value ?? '');
      }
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
    if (
      this.#activeModal?.type === 'freeHalfGame' &&
      target?.hasAttribute?.('data-free-point-input')
    ) {
      this.#keypadOverwriteNext = false;
      this.#activeModal.pointInput = String(target.value ?? '').trim();
      this.syncFreeHalfGameModalDom();
      return;
    }
    if (
      this.#activeModal?.type === 'freeChip' &&
      target?.hasAttribute?.('data-free-chip-input')
    ) {
      this.#keypadOverwriteNext = false;
      this.#activeModal.draftChipDelta = String(target.value ?? '').trim();
      this.syncFreeChipModalDom();
    }
  }

  /**
   * 共通モーダル内のフォーム送信（初回自分登録・対局作成/編集・ルール作成/複製/編集・プレイヤー改名）を処理する。
   * 処理中フラグで二重送信を抑止し、検証成功時のみモーダルを閉じて再描画する。
   * @param {SubmitEvent} event フォーム送信イベント
   */
  handleModalSubmit(event) {
    const form = event.target;
    const formType = form?.dataset?.modalForm;
    if (!formType || !this.#activeModal) return;
    event.preventDefault();

    if (formType === 'guest-claim-select' && this.#activeModal.type === 'guestClaimCreate') {
      const fd = new FormData(form);
      const guestPlayerId = String(fd.get('guestPlayerId') ?? '').trim();
      const targetUserId = String(fd.get('targetUserId') ?? '').trim();
      const guestExists = this.#cloudClient
        .guestsMeta()
        .some((g) => g.linkedUserId === null && g.guestPlayerId === guestPlayerId);
      const friendExists = this.#cloudClient
        .friends()
        .some(
          (f) =>
            f.friendStatus === 'ACCEPTED' &&
            f.counterpartUser &&
            f.counterpartUser.userId === targetUserId
        );
      if (!guestExists || !friendExists) {
        this.#activeModal.errorMessage =
          '有効な未引き継ぎゲストと引き継ぎ先フレンドを選択してください。';
        this.renderModal();
        return;
      }
      this.#activeModal.guestPlayerId = guestPlayerId;
      this.#activeModal.targetUserId = targetUserId;
      this.#activeModal.step = 'confirm';
      this.#activeModal.errorMessage = null;
      this.renderModal();
      return;
    }

    if (formType === 'public-share-open' && this.#activeModal.type === 'publicShareOpen') {
      const fd = new FormData(form);
      const rawInput = String(fd.get('shareInput') ?? '');
      this.#activeModal.rawInput = rawInput;
      void this.openPublicShareByToken(rawInput, {
        parseInput: true,
        modalErrorTarget: 'publicShareOpen',
      });
      return;
    }

    if (formType === 'public-share-join' && this.#activeModal.type === 'publicShareJoin') {
      const fd = new FormData(form);
      const formSlot = Number(fd.get('slotNo'));
      if (Number.isSafeInteger(formSlot) && formSlot >= 1 && formSlot <= 6) {
        this.#activeModal.selectedSlotNo = formSlot;
      }
      void this.handleClaimPublicShare();
      return;
    }

    if (formType === 'friend-detail-alias' && this.#activeModal.type === 'friendDetail') {
      const fd = new FormData(form);
      const rawAlias = String(fd.get('aliasName') ?? '');
      this.#activeModal.draftAlias = rawAlias;
      const trimmed = rawAlias.trim();
      void this.handleUpdateFriendAlias(
        this.#activeModal.userId,
        trimmed.length === 0 ? null : trimmed
      );
      return;
    }

    if (formType === 'edit-player' && this.isCloudSyncActive()) {
      const targetPlayerId = this.#activeModal.playerId;
      if (!this.isEditableCloudGuest(targetPlayerId)) {
        const msg = 'ログイン中は自己所有の未引き継ぎゲストのみ編集できます。';
        this.#inlineBannerError = msg;
        this.showToast(msg, { isError: true });
        this.render({ skipModal: true });
        return;
      }
      const fd = new FormData(form);
      void this.handleCloudRenameGuest(targetPlayerId, String(fd.get('name') ?? ''));
      return;
    }

    if (
      formType === 'session' &&
      this.#activeModal.mode === 'create' &&
      this.isCloudSyncActive()
    ) {
      if (this.#isSubmitting) return;
      this.syncSessionModalFieldsFromDom();
      if (this.#activeModal.sessionKind === 'free') {
        void this.handleCloudCreateFreeSession(this.#activeModal);
        return;
      }
      void this.handleCloudCreateSession(this.#activeModal);
      return;
    }

    if (formType === 'rule' && this.isCloudSyncActive()) {
      void this.handleCloudSaveRule(this.#activeModal, form);
      return;
    }

    if (formType === 'free-rule' && this.isCloudSyncActive()) {
      void this.handleCloudSaveFreeRule(this.#activeModal, form);
      return;
    }

    if (this.#isSubmitting) return;
    this.#isSubmitting = true;

    try {
      if (formType === 'initial-self') {
        if (this.#cloudClient.isAuthenticated()) {
          throw new Error(
            'ログイン済みのためローカル登録は実行できません。クラウドデータの読込を再試行してください。'
          );
        }
        const fd = new FormData(form);
        const rawName = String(fd.get('name') ?? '');
        this.#activeModal.name = rawName;
        this.#activeModal.errorMessage = null;
        const added = this.#store.registerInitialSelfPlayer({
          id: this.generateId('p'),
          name: rawName,
        });
        this.#isSubmitting = false;
        this.closeModal({ deferPwaReload: true });
        this.showToast(`「${added.name()}」を自分として登録しました。`);
        this.render();
      } else if (formType === 'edit-player') {
        const fd = new FormData(form);
        this.#store.renamePlayer(this.#activeModal.playerId, String(fd.get('name') ?? ''));
        this.#isSubmitting = false;
        this.closeModal({ deferPwaReload: true });
        this.showToast('プレイヤー名を変更しました。');
        this.render();
      } else if (formType === 'session-list-filter' && this.#activeModal.type === 'sessionListFilter') {
        const fd = new FormData(form);
        const period = String(fd.get('period') ?? '').trim();
        if (!['all', 'thisMonth', 'lastMonth', 'thisYear', 'custom'].includes(period)) {
          throw new Error(`未定義の期間区分である: ${period}`);
        }
        const startEl = form.elements.namedItem('startDate');
        const endEl = form.elements.namedItem('endDate');
        const startDateBadInput =
          period === 'custom' && Boolean(startEl?.validity?.badInput || this.#activeModal.draft.startDateBadInput);
        const endDateBadInput =
          period === 'custom' && Boolean(endEl?.validity?.badInput || this.#activeModal.draft.endDateBadInput);
        const rawGameFormat = String(fd.get('gameFormat') ?? 'all').trim();
        if (rawGameFormat !== 'all' && rawGameFormat !== 'FREE') {
          GameFormat.of(rawGameFormat);
        }
        const nextFilter = {
          memberQuery: String(fd.get('memberQuery') ?? ''),
          period,
          startDate: period === 'custom' ? String(fd.get('startDate') ?? '').trim() : '',
          endDate: period === 'custom' ? String(fd.get('endDate') ?? '').trim() : '',
          gameFormat: rawGameFormat,
          ruleId: String(fd.get('ruleId') ?? '').trim(),
          selfOnly: this.#sessionListFilter.selfOnly,
          startDateBadInput,
          endDateBadInput,
        };
        const criteria = this.buildSessionListFilterCriteria(nextFilter);
        this.#store.listMixedSessions(criteria);
        this.#sessionListFilter = nextFilter;
        this.#isSubmitting = false;
        this.closeModal({ deferPwaReload: true });
        this.render();
      } else if (formType === 'stats-filter' && this.#activeModal.type === 'statsFilter') {
        const fd = new FormData(form);
        const period = String(fd.get('period') ?? '').trim();
        if (!['all', 'thisMonth', 'lastMonth', 'thisYear', 'custom'].includes(period)) {
          throw new Error(`未定義の期間区分である: ${period}`);
        }
        const startEl = form.elements.namedItem('startDate');
        const endEl = form.elements.namedItem('endDate');
        const startDateBadInput =
          period === 'custom' && Boolean(startEl?.validity?.badInput || this.#activeModal.draft.startDateBadInput);
        const endDateBadInput =
          period === 'custom' && Boolean(endEl?.validity?.badInput || this.#activeModal.draft.endDateBadInput);
        const ruleId = String(fd.get('ruleId') ?? '').trim();
        if (this.#statsGameFormat === 'FREE') {
          if (ruleId !== '') {
            this.#store.freeRules().getById(ruleId);
          }
        } else if (ruleId !== '' && ruleId !== GameSession.POINT_INPUT_FILTER_ID) {
          this.#store.rules().getById(ruleId);
        }
        const nextFilter = {
          period,
          startDate: period === 'custom' ? String(fd.get('startDate') ?? '').trim() : '',
          endDate: period === 'custom' ? String(fd.get('endDate') ?? '').trim() : '',
          ruleId,
          participantIds:
            this.#statsGameFormat === 'FREE' ? [] : [...this.#activeModal.draft.participantIds],
          memberQuery: '',
          startDateBadInput,
          endDateBadInput,
        };
        try {
          if (this.#statsGameFormat === 'FREE') {
            const freeCriteria = this.buildFreeStatsFilterCriteria(nextFilter);
            this.#store.freeCareerDetail(freeCriteria);
          } else {
            const criteria = this.buildStatsFilterCriteria(nextFilter);
            this.#store.filterSessions(criteria);
          }
        } catch (filterErr) {
          const msg = filterErr instanceof Error ? filterErr.message : String(filterErr);
          this.#activeModal.draft = {
            ...nextFilter,
            memberQuery: this.#activeModal.draft.memberQuery,
          };
          this.#activeModal.errorMessage = msg;
          this.#isSubmitting = false;
          this.renderModal();
          return;
        }
        this.#statsFilter = nextFilter;
        this.resetCareerTrendSelection();
        this.#isSubmitting = false;
        this.closeModal({ deferPwaReload: true });
        this.render();
      } else if (formType === 'session-rule-adjust' && this.#activeModal.type === 'sessionRuleAdjust') {
        const modal = this.#activeModal;
        const baseRule = this.#store.rules().getById(modal.baseRuleId);
        const d = modal.draft;
        const parseAdjustNum = (inputName, fallbackStr) => {
          const el = form.elements.namedItem(inputName);
          if (el) {
            if (el.validity && el.validity.badInput) return NaN;
            const raw = String(el.value ?? '').trim();
            return raw === '' ? NaN : Number(raw);
          }
          const raw = String(fallbackStr ?? '').trim();
          return raw === '' ? NaN : Number(raw);
        };
        const yakitoriPenalty = d.yakitoriEnabled
          ? parseAdjustNum('yakitoriPenalty', d.yakitoriPenalty)
          : baseRule.yakitoriPenalty().value();
        const tobiBonus = d.tobiEnabled
          ? parseAdjustNum('tobiBonus', d.tobiBonus)
          : baseRule.tobiBonus().value();
        const candidateAdjustment = new RuleAdjustment({
          roundingUnit: Number(d.roundingUnit),
          roundingMethod: Number(d.roundingUnit) === 100 ? 'none' : d.roundingMethod,
          tieRule: d.tieRule,
          tobiEnabled: Boolean(d.tobiEnabled),
          tobiBonus,
          hakoshita: d.tobiEnabled ? Boolean(d.hakoshita) : baseRule.hakoshita(),
          yakitoriEnabled: Boolean(d.yakitoriEnabled),
          yakitoriPenalty,
          yakitoriMode: d.yakitoriEnabled ? d.yakitoriMode : baseRule.yakitoriMode(),
        });
        const adjustment = candidateAdjustment.normalizeFor(baseRule);
        modal.parentSessionModal.ruleAdjustment = adjustment;
        this.#isSubmitting = false;
        this.#activeModal = modal.parentSessionModal;
        this.renderModal();
      } else if (formType === 'session') {
        this.syncSessionModalFieldsFromDom();
        const modal = this.#activeModal;
        if (modal.mode === 'create' && modal.sessionKind === 'free') {
          this.#store.createFreeSession({
            id: this.generateId('fsess'),
            date: modal.date,
            freeRuleId: modal.freeRuleId,
            memo: modal.memo,
          });
          this.#isSubmitting = false;
          this.#activeSessionKind = 'free';
          this.setActiveScreen('00100');
          this.closeModal({ deferPwaReload: true, closeAll: true });
          this.showToast('新しいフリー対局を作成しました。');
          this.render();
          return;
        }
        const gameFormat = GameFormat.of(modal.gameFormat).code();
        const inputMode = modal.inputMode;
        if (inputMode !== 'raw' && inputMode !== 'point') {
          throw new Error(`未定義の入力方式である: ${String(inputMode)}`);
        }
        const basePayload = {
          date: modal.date,
          gameFormat,
          memo: modal.memo,
          inputMode,
          ruleId: inputMode === 'point' ? null : modal.ruleId,
          ruleAdjustment: inputMode === 'point' ? null : modal.ruleAdjustment,
          playerIds: [...modal.playerIds],
        };
        if (modal.mode === 'create') {
          this.#store.createSession({
            id: this.generateId('sess'),
            ...basePayload,
            rate: modal.rate,
            chipPrice: modal.chipPrice,
          });
          this.#isSubmitting = false;
          this.#activeSessionKind = 'set';
          this.resetInlineDraftForCurrentSession();
          this.setActiveScreen('00100');
          this.closeModal({ deferPwaReload: true, closeAll: true });
          this.showToast('新しい対局セッションを作成しました。');
          this.render();
        } else {
          const cloudSettingsPayload =
            this.isCloudSyncActive() && this.#cloudClient.sessionMeta(modal.sessionId) !== null
              ? this.buildCloudUpdateSettingsPayload(modal.sessionId, basePayload)
              : null;
          this.#store.updateSessionSettings(modal.sessionId, basePayload);
          if (cloudSettingsPayload !== null) {
            this.enqueueCloudSessionMutation(
              modal.sessionId,
              'UPDATE_SETTINGS',
              cloudSettingsPayload
            );
          }
          this.#isSubmitting = false;
          this.resetInlineDraftForCurrentSession();
          this.closeModal({ deferPwaReload: true, closeAll: true });
          this.showToast('対局設定を更新しました。');
          this.render();
        }
      } else if (formType === 'free-session-edit' && this.#activeModal.type === 'freeSessionEdit') {
        const modal = this.#activeModal;
        const fd = new FormData(form);
        const date = String(fd.get('date') ?? '').trim();
        const freeRuleId = String(fd.get('freeRuleId') ?? '').trim();
        const gameFeeRaw = String(fd.get('gameFee') ?? '').trim();
        const topPrizeFeeRaw = String(fd.get('topPrizeFee') ?? '').trim();
        const memo = String(fd.get('memo') ?? '');
        if (!/^\d+$/.test(gameFeeRaw) || !Number.isSafeInteger(Number(gameFeeRaw))) {
          throw new Error('ゲーム代単価は0以上の安全な整数で入力してください。');
        }
        if (!/^\d+$/.test(topPrizeFeeRaw) || !Number.isSafeInteger(Number(topPrizeFeeRaw))) {
          throw new Error('トップ賞単価は0以上の安全な整数で入力してください。');
        }
        const gameFee = Number(gameFeeRaw);
        const topPrizeFee = Number(topPrizeFeeRaw);
        const currentFs = this.#store.freeSessions().getById(modal.freeSessionId);
        const ruleChanged = freeRuleId !== currentFs.freeRuleId();
        this.#store.updateFreeSessionSettings(modal.freeSessionId, {
          date,
          freeRuleId,
          gameFee,
          topPrizeFee,
          memo,
        });
        if (this.isCloudSyncActive() && this.#cloudClient.freeSessionMeta(modal.freeSessionId) !== null) {
          const cloudPayload = {
            gameDate: date,
            gameFeeAmount: gameFee,
            topPrizeFeeAmount: topPrizeFee,
            memoText: memo,
          };
          if (ruleChanged) {
            cloudPayload.freeRuleId = freeRuleId;
            if (
              this.#cloudClient.freeRuleMeta(freeRuleId) === null &&
              this.#store.freeRules().has(freeRuleId)
            ) {
              const nextRule = this.#store.freeRules().getById(freeRuleId);
              cloudPayload.baseRule = this.buildCloudFreeRulePayload(nextRule.toRecord(), {
                freeRuleId: nextRule.id(),
                isPreset: nextRule.isPreset(),
              });
            }
          }
          this.enqueueCloudFreeSessionMutation(
            modal.freeSessionId,
            'UPDATE_SETTINGS',
            cloudPayload
          );
        }
        this.#isSubmitting = false;
        this.closeModal({ deferPwaReload: true, closeAll: true });
        this.showToast('対局設定を更新しました。');
        this.render();
      } else if (formType === 'rule') {
        const modal = this.#activeModal;
        const params = this.readRuleFormValues(form);
        if (modal.mode === 'create') {
          this.#store.addRule({ id: this.generateId('rule'), ...params });
          this.#isSubmitting = false;
          this.closeModal({ deferPwaReload: true });
          this.showToast('カスタム計算ルールを作成しました。');
          this.render();
        } else if (modal.mode === 'duplicate') {
          this.#store.addRule({ id: this.generateId('rule'), ...params });
          this.#isSubmitting = false;
          this.closeModal({ deferPwaReload: true });
          this.showToast('複製したカスタム計算ルールを保存しました。');
          this.render();
        } else if (modal.mode === 'edit') {
          this.#store.updateRule(modal.ruleId, params);
          this.#isSubmitting = false;
          this.closeModal({ deferPwaReload: true });
          this.showToast('計算ルールを更新しました。');
          this.render();
        }
      } else if (formType === 'free-rule') {
        const modal = this.#activeModal;
        const params = this.readFreeRuleFormValues(form);
        if (modal.mode === 'create') {
          this.#store.addFreeRule({ id: this.generateId('frule'), ...params });
          this.#isSubmitting = false;
          this.closeModal({ deferPwaReload: true });
          this.showToast('フリー計算ルールを作成しました。');
          this.render();
        } else if (modal.mode === 'duplicate') {
          this.#store.addFreeRule({ id: this.generateId('frule'), ...params });
          this.#isSubmitting = false;
          this.closeModal({ deferPwaReload: true });
          this.showToast('複製したフリー計算ルールを保存しました。');
          this.render();
        } else if (modal.mode === 'edit') {
          this.#store.updateFreeRule(modal.freeRuleId, params);
          this.#isSubmitting = false;
          this.closeModal({ deferPwaReload: true });
          this.showToast('フリー計算ルールを更新しました。');
          this.render();
        }
      }
    } catch (err) {
      this.#isSubmitting = false;
      const msg = err instanceof Error ? err.message : String(err);
      if (formType === 'initial-self' && this.#activeModal?.type === 'initialSelf') {
        this.#activeModal.errorMessage = msg;
        this.renderModal();
      }
      this.showToast(msg, { isError: true });
    } finally {
      this.#isSubmitting = false;
      this.applyPendingPwaReloadIfSafe();
    }
  }
}
