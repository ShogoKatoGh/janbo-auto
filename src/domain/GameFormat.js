/**
 * 対局形式（4人麻雀セット `FOUR_PLAYER` / 3人麻雀セット `THREE_PLAYER`）を表す不変区分クラスである。
 * 1半荘参加人数、対局参加人数範囲、同点優先順（席順）範囲、順位範囲、実効着順合計、平均着順上限、焼き鳥有効人数、場代割り勘初期値、および画面表示ラベルを一箇所に集約する。
 */
export class GameFormat {
  /** @type {boolean} */
  static #allowConstruct = false;
  /** @type {Map<string, GameFormat>} */
  static #BY_CODE;

  /** @type {'FOUR_PLAYER'|'THREE_PLAYER'} */
  #code;
  /** @type {number} */
  #tableSize;
  /** @type {number} */
  #minParticipants;
  /** @type {number} */
  #maxParticipants;
  /** @type {number} */
  #maxSeatOrder;
  /** @type {number} */
  #maxRank;
  /** @type {readonly number[]} */
  #ranks;
  /** @type {number} */
  #expectedEffectiveRankHalves;
  /** @type {number} */
  #maxAverageRankHundredths;
  /** @type {number} */
  #averageRankMidpointHundredths;
  /** @type {string} */
  #label;
  /** @type {string} */
  #ruleTabLabel;
  /** @type {string} */
  #careerCardTitle;
  /** @type {string|null} */
  #badgeLabel;

  /**
   * 定義済みの対局形式区分インスタンスを初期化する。
   * 外部からの任意生成を禁止し、静的初期化ブロックでのみ2種を生成する。
   * @param {{
   *   code: 'FOUR_PLAYER'|'THREE_PLAYER',
   *   tableSize: number,
   *   minParticipants: number,
   *   maxParticipants: number,
   *   expectedEffectiveRankHalves: number,
   *   maxAverageRankHundredths: number,
   *   averageRankMidpointHundredths: number,
   *   label: string,
   *   ruleTabLabel: string,
   *   careerCardTitle: string,
   *   badgeLabel: string|null
   * }} params 対局形式定義
   */
  constructor(params) {
    if (!GameFormat.#allowConstruct) {
      throw new Error('GameFormat は GameFormat.of または静的定数から取得する必要がある');
    }
    this.#code = params.code;
    this.#tableSize = params.tableSize;
    this.#minParticipants = params.minParticipants;
    this.#maxParticipants = params.maxParticipants;
    this.#maxSeatOrder = params.tableSize - 1;
    this.#maxRank = params.tableSize;
    const ranks = [];
    for (let r = 1; r <= params.tableSize; r += 1) {
      ranks.push(r);
    }
    this.#ranks = Object.freeze(ranks);
    this.#expectedEffectiveRankHalves = params.expectedEffectiveRankHalves;
    this.#maxAverageRankHundredths = params.maxAverageRankHundredths;
    this.#averageRankMidpointHundredths = params.averageRankMidpointHundredths;
    this.#label = params.label;
    this.#ruleTabLabel = params.ruleTabLabel;
    this.#careerCardTitle = params.careerCardTitle;
    this.#badgeLabel = params.badgeLabel;
    Object.freeze(this);
  }

  /** 4人麻雀セット（参加4〜6人・1半荘4人） */
  static FOUR_PLAYER;
  /** 3人麻雀セット（参加3〜5人・1半荘3人） */
  static THREE_PLAYER;

  static {
    GameFormat.#allowConstruct = true;
    const fourPlayer = new GameFormat({
      code: 'FOUR_PLAYER',
      tableSize: 4,
      minParticipants: 4,
      maxParticipants: 6,
      expectedEffectiveRankHalves: 20,
      maxAverageRankHundredths: 400,
      averageRankMidpointHundredths: 250,
      label: '4人セット',
      ruleTabLabel: '4人用',
      careerCardTitle: '4人戦成績',
      badgeLabel: null,
    });
    const threePlayer = new GameFormat({
      code: 'THREE_PLAYER',
      tableSize: 3,
      minParticipants: 3,
      maxParticipants: 5,
      expectedEffectiveRankHalves: 12,
      maxAverageRankHundredths: 300,
      averageRankMidpointHundredths: 200,
      label: '3人セット',
      ruleTabLabel: '3人用',
      careerCardTitle: '3人戦成績',
      badgeLabel: '三麻',
    });
    GameFormat.FOUR_PLAYER = fourPlayer;
    GameFormat.THREE_PLAYER = threePlayer;
    GameFormat.#BY_CODE = new Map([
      [fourPlayer.code(), fourPlayer],
      [threePlayer.code(), threePlayer],
    ]);
    GameFormat.#allowConstruct = false;
    Object.freeze(GameFormat);
  }

  /**
   * 定義済みの全対局形式区分を定義順（4人セット → 3人セット）で走査する反復子を返す。
   * 選択肢の列挙や形式別処理の反復に用いる。
   * @returns {Iterator<GameFormat>} 対局形式反復子
   */
  static [Symbol.iterator]() {
    return GameFormat.#BY_CODE.values();
  }

  /**
   * 対局形式コード文字列または既存インスタンスから定義済みの対局形式区分を解決して返す。
   * 未定義区分値・`null`・`undefined`・予約区分（`FREE_SOLO` 等）が渡された場合は既定値へ補完せず即座にエラーを送出する。
   * @param {GameFormat|string} value 対局形式コードまたはインスタンス
   * @returns {GameFormat} 解決された対局形式区分
   */
  static of(value) {
    if (value instanceof GameFormat) {
      return value;
    }
    if (typeof value === 'string' && GameFormat.#BY_CODE.has(value)) {
      return /** @type {GameFormat} */ (GameFormat.#BY_CODE.get(value));
    }
    throw new Error(`未定義の対局形式である: ${String(value)}`);
  }

  /**
   * 旧形式互換基準（`RULE-CMN-001`・`RULE-00400-006`・`RULE-00400-011`）に従い、オブジェクトから対局形式区分を解決して返す。
   * `gameFormat` キーが省略されている場合のみ `FOUR_PLAYER` を返し、明示的に指定された未定義値・`null`・`undefined` は即座にエラーを送出する。
   * @param {object} record 対局形式キーを含む可能性のあるレコードまたはオプションオブジェクト
   * @returns {GameFormat} 解決された対局形式区分
   */
  static resolveCompatibleFrom(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error('対局形式の互換解決対象はオブジェクトである必要がある');
    }
    if (!Object.prototype.hasOwnProperty.call(record, 'gameFormat')) {
      return GameFormat.FOUR_PLAYER;
    }
    return GameFormat.of(record.gameFormat);
  }

  /**
   * 対局形式区分コード（`'FOUR_PLAYER'` または `'THREE_PLAYER'`）を返す。
   * 永続化・JSON出力・クラウド同期境界の区分値として用いる。
   * @returns {'FOUR_PLAYER'|'THREE_PLAYER'} 対局形式区分コード
   */
  code() {
    return this.#code;
  }

  /**
   * 本区分が4人麻雀セットかを判定する。
   * 形式固有の分岐が必要な境界箇所で用いる。
   * @returns {boolean} 4人麻雀セットであれば `true`
   */
  isFourPlayer() {
    return this.#code === 'FOUR_PLAYER';
  }

  /**
   * 本区分が3人麻雀セットかを判定する。
   * 形式固有の分岐が必要な境界箇所で用いる。
   * @returns {boolean} 3人麻雀セットであれば `true`
   */
  isThreePlayer() {
    return this.#code === 'THREE_PLAYER';
  }

  /**
   * 1半荘の参加人数（4人セットは `4`、3人セットは `3`）を返す。
   * 期待素点合計乗数・半荘明細人数・初期選択人数上限・自動計算閾値の基準として用いる。
   * @returns {number} 1半荘参加人数
   */
  tableSize() {
    return this.#tableSize;
  }

  /**
   * 対局セッションの最小参加人数（4人セットは `4`、3人セットは `3`）を返す。
   * 参加メンバー人数の下限検証に用いる。
   * @returns {number} 最小参加人数
   */
  minParticipants() {
    return this.#minParticipants;
  }

  /**
   * 対局セッションの最大参加人数（4人セットは `6`、3人セットは `5`）を返す。
   * 参加メンバー人数の上限検証に用いる。
   * @returns {number} 最大参加人数
   */
  maxParticipants() {
    return this.#maxParticipants;
  }

  /**
   * 0始まりの最大同点優先順（4人セットは `3`、3人セットは `2`）を返す。
   * 半荘明細の席順およびウマ順位インデックスの範囲検証に用いる。
   * @returns {number} 最大席順番号
   */
  maxSeatOrder() {
    return this.#maxSeatOrder;
  }

  /**
   * 最大順位番号（4人セットは `4`、3人セットは `3`）を返す。
   * 順位・着順獲得回数・実効着順の範囲検証に用いる。
   * @returns {number} 最大順位番号
   */
  maxRank() {
    return this.#maxRank;
  }

  /**
   * 本対局形式で有効な順位番号（4人セットは `1..4`、3人セットは `1..3`）を昇順で走査する反復子を返す。
   * 着順獲得回数・構成比の反復算出および描画に用いる。
   * @returns {Iterator<number>} 順位番号反復子
   */
  ranksIterable() {
    return this.#ranks[Symbol.iterator]();
  }

  /**
   * 1半荘あたりの実効着順合計の期待値（4人セットは `10`、3人セットは `6`）を返す。
   * 整合性エラーメッセージおよび検算に用いる。
   * @returns {number} 期待実効着順合計
   */
  expectedEffectiveRankSum() {
    return this.#expectedEffectiveRankHalves / 2;
  }

  /**
   * 1半荘あたりの実効着順合計の0.5単位整数期待値（4人セットは `20`、3人セットは `12`）を返す。
   * 誤差のない整数検証に用いる。
   * @returns {number} 0.5単位整数期待値
   */
  expectedEffectiveRankHalves() {
    return this.#expectedEffectiveRankHalves;
  }

  /**
   * 平均着順の上限0.01単位整数値（4人セットは `400`［4.00］、3人セットは `300`［3.00］）を返す。
   * 平均着順の整合範囲検証に用いる。
   * @returns {number} 平均着順上限の100倍整数値
   */
  maxAverageRankHundredths() {
    return this.#maxAverageRankHundredths;
  }

  /**
   * 平均着順の中央値0.01単位整数値（4人麻雀は `250`［2.50］、3人麻雀は `200`［2.00］）を返す。
   * `RULE-CMN-003` に基づき、平均着順が中央値を下回る（数値が大きい）場合の赤文字判定に用いる。
   * @returns {number} 平均着順中央値の100倍整数値
   */
  averageRankMidpointHundredths() {
    return this.#averageRankMidpointHundredths;
  }

  /**
   * 指定された参加人数に対する場代割り勘方法の初期値（固定人数時は `'equal'`、抜け番ありの回し対局時は `'games'`）を返す。
   * 新規対局作成およびセッション初期化に用いる。
   * @param {number} participantCount 参加メンバー人数
   * @returns {'equal'|'games'} 場代割り勘方法初期値
   */
  defaultFeeSplitMode(participantCount) {
    if (typeof participantCount !== 'number' || !Number.isSafeInteger(participantCount) || participantCount < 0) {
      throw new Error(`参加メンバー人数が不正である: ${String(participantCount)}`);
    }
    return participantCount <= this.#tableSize ? 'equal' : 'games';
  }

  /**
   * 指定された人数が本対局形式の対局セッション参加人数範囲内かを検証する。
   * 範囲外または非整数の場合はエラーを送出する。
   * @param {number} count 参加人数
   */
  validateParticipantCount(count) {
    if (
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < this.#minParticipants ||
      count > this.#maxParticipants
    ) {
      throw new Error(
        `${this.#label}の対局参加メンバーは${this.#minParticipants}人以上${this.#maxParticipants}人以下である必要がある: 人数=${String(count)}`
      );
    }
  }

  /**
   * 指定された人数が本対局形式の1半荘参加人数と一致することを検証する。
   * 不一致または非整数の場合はエラーを送出する。
   * @param {number} count 半荘参加人数
   */
  validateTableEntryCount(count) {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count !== this.#tableSize) {
      throw new Error(
        `${this.#label}の半荘参加人数は厳密に${this.#tableSize}人である必要がある: 件数=${String(count)}`
      );
    }
  }

  /**
   * 指定された席順（同点優先順）が本対局形式の許容範囲（`0`〜`maxSeatOrder`）内かを検証する。
   * 範囲外または非整数の場合はエラーを送出する。
   * @param {number} seatOrder 同点優先順
   */
  validateSeatOrder(seatOrder) {
    if (
      typeof seatOrder !== 'number' ||
      !Number.isSafeInteger(seatOrder) ||
      seatOrder < 0 ||
      seatOrder > this.#maxSeatOrder
    ) {
      throw new Error(`席順は0〜${this.#maxSeatOrder}の整数である必要がある: ${String(seatOrder)}`);
    }
  }

  /**
   * 指定された順位番号が本対局形式の許容範囲（`1`〜`maxRank`）内かを検証する。
   * 範囲外または非整数の場合はエラーを送出する。
   * @param {number} rank 順位番号
   */
  validateRank(rank) {
    if (typeof rank !== 'number' || !Number.isSafeInteger(rank) || rank < 1 || rank > this.#maxRank) {
      throw new Error(`順位番号は1〜${this.#maxRank}の整数である必要がある: ${String(rank)}`);
    }
  }

  /**
   * 指定された開始順位〜終了順位の順位枠が本対局形式の許容範囲内かを検証する。
   * 範囲外・逆転・非整数の場合はエラーを送出する。
   * @param {number} startRank 開始順位
   * @param {number} endRank 終了順位
   */
  validateRankRange(startRank, endRank) {
    if (
      typeof startRank !== 'number' ||
      typeof endRank !== 'number' ||
      !Number.isSafeInteger(startRank) ||
      !Number.isSafeInteger(endRank) ||
      startRank < 1 ||
      endRank > this.#maxRank ||
      startRank > endRank
    ) {
      throw new Error(`実効着順の順位枠が不正である: ${String(startRank)}..${String(endRank)}`);
    }
  }

  /**
   * 指定された0始まりウマ順位インデックスが本対局形式の許容範囲内かを検証する。
   * 範囲外または非整数の場合はエラーを送出する。
   * @param {number} rankIndex 0始まり順位位置
   */
  validateUmaIndex(rankIndex) {
    if (
      typeof rankIndex !== 'number' ||
      !Number.isSafeInteger(rankIndex) ||
      rankIndex < 0 ||
      rankIndex > this.#maxSeatOrder
    ) {
      throw new Error(`順位インデックスは0〜${this.#maxSeatOrder}の整数である必要がある: ${String(rankIndex)}`);
    }
  }

  /**
   * 指定された0始まりウマ順位範囲が本対局形式の許容範囲内かを検証する。
   * 範囲外・逆転・非整数の場合はエラーを送出する。
   * @param {number} startIndex 開始順位位置
   * @param {number} endIndex 終了順位位置
   */
  validateUmaRange(startIndex, endIndex) {
    if (
      typeof startIndex !== 'number' ||
      typeof endIndex !== 'number' ||
      !Number.isSafeInteger(startIndex) ||
      !Number.isSafeInteger(endIndex) ||
      startIndex < 0 ||
      endIndex > this.#maxSeatOrder ||
      startIndex > endIndex
    ) {
      throw new Error(`ウマ集計の順位範囲が不正である: ${String(startIndex)}..${String(endIndex)}`);
    }
  }

  /**
   * 焼き鳥該当人数がペナルティ移動発生範囲（1人以上かつ1半荘参加人数未満）かを判定する。
   * 0人または半荘参加全員（4人セットは4人、3人セットは3人）のときは `false` を返す。
   * @param {number} yakitoriCount 焼き鳥該当人数
   * @returns {boolean} ペナルティ移動が発生すれば `true`
   */
  isValidYakitoriActiveCount(yakitoriCount) {
    return (
      typeof yakitoriCount === 'number' &&
      Number.isSafeInteger(yakitoriCount) &&
      yakitoriCount >= 1 &&
      yakitoriCount < this.#tableSize
    );
  }

  /**
   * 画面表示用の対局形式名称（`4人セット` / `3人セット`）を返す。
   * @returns {string} 対局形式名称
   */
  label() {
    return this.#label;
  }

  /**
   * 設定画面の計算ルールタブ表示用名称（`4人用` / `3人用`）を返す。
   * @returns {string} 計算ルールタブ名称
   */
  ruleTabLabel() {
    return this.#ruleTabLabel;
  }

  /**
   * 通算成績画面の成績カード見出し（`4人戦成績` / `3人戦成績`）を返す。
   * @returns {string} 通算成績カード見出し
   */
  careerCardTitle() {
    return this.#careerCardTitle;
  }

  /**
   * 対局一覧カード用の形式バッジ文言（3人セットは `'三麻'`、4人セットは `null`）を返す。
   * @returns {string|null} 形式バッジ文言または `null`
   */
  badgeLabel() {
    return this.#badgeLabel;
  }

  /**
   * 別の対局形式区分と同一かを判定する。
   * @param {unknown} other 比較対象
   * @returns {boolean} 同一区分であれば `true`
   */
  equals(other) {
    return other instanceof GameFormat && this.#code === other.code();
  }

  /**
   * 区分コード文字列を返す。
   * @returns {'FOUR_PLAYER'|'THREE_PLAYER'} 区分コード
   */
  toString() {
    return this.#code;
  }
}
