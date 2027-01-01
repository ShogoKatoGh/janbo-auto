import { GameFormat } from './GameFormat.js';
import { PointAmount } from './PointAmount.js';

/**
 * フリー計算ルール台帳の1件を表す物クラスである。
 * ルール名（店舗名等）、卓人数（4人または3人）、換算（P/pt）、チップ（P/枚）、ゲーム代単価（P/半荘）、およびトップ賞単価（P/回）の制約検証、設定更新、複製、および設定一致判定を担う。
 */
export class FreeRule {
  /** @type {string} */
  #id;
  /** @type {string} */
  #name;
  /** @type {4|3} */
  #tablePlayerCount;
  /** @type {boolean} */
  #isPreset;
  /** @type {PointAmount} */
  #rate;
  /** @type {PointAmount} */
  #chipPrice;
  /** @type {PointAmount} */
  #gameFee;
  /** @type {PointAmount} */
  #topPrizeFee;

  /**
   * フリー計算ルールの全設定値を検証してオブジェクトを生成する。
   * 非空のID・名称、卓人数 `4` または `3`、および0P以上の整数単価群を検証し、制約違反時は入力検証エラーを送出する。
   * @param {{
   *   id: string,
   *   name: string,
   *   tablePlayerCount: 4|3,
   *   isPreset?: boolean,
   *   rate: number|PointAmount,
   *   chipPrice: number|PointAmount,
   *   gameFee: number|PointAmount,
   *   topPrizeFee: number|PointAmount
   * }} params フリー計算ルール定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー計算ルール定義オブジェクトが必須である');
    }
    const {
      id,
      name,
      tablePlayerCount,
      isPreset = false,
      rate,
      chipPrice,
      gameFee,
      topPrizeFee,
    } = params;

    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new Error('フリー計算ルールIDは非空文字列である必要がある');
    }
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new Error('フリー計算ルール名は必須である');
    }
    if (
      typeof tablePlayerCount !== 'number' ||
      !Number.isSafeInteger(tablePlayerCount) ||
      (tablePlayerCount !== 4 && tablePlayerCount !== 3)
    ) {
      throw new Error(`フリー計算ルールの卓人数は4または3である必要がある: ${String(tablePlayerCount)}`);
    }
    if (typeof isPreset !== 'boolean') {
      throw new Error('プリセット区分は真偽値である必要がある');
    }

    const rateAmount =
      rate instanceof PointAmount
        ? new PointAmount(rate.value(), { nonNegative: true, label: '換算' })
        : new PointAmount(rate, { nonNegative: true, label: '換算' });
    const chipPriceAmount =
      chipPrice instanceof PointAmount
        ? new PointAmount(chipPrice.value(), { nonNegative: true, label: 'チップ換算' })
        : new PointAmount(chipPrice, { nonNegative: true, label: 'チップ換算' });
    const gameFeeAmount =
      gameFee instanceof PointAmount
        ? new PointAmount(gameFee.value(), { nonNegative: true, label: 'ゲーム代単価' })
        : new PointAmount(gameFee, { nonNegative: true, label: 'ゲーム代単価' });
    const topPrizeFeeAmount =
      topPrizeFee instanceof PointAmount
        ? new PointAmount(topPrizeFee.value(), { nonNegative: true, label: 'トップ賞単価' })
        : new PointAmount(topPrizeFee, { nonNegative: true, label: 'トップ賞単価' });

    this.#id = id.trim();
    this.#name = name.trim();
    this.#tablePlayerCount = tablePlayerCount;
    this.#isPreset = isPreset;
    this.#rate = rateAmount;
    this.#chipPrice = chipPriceAmount;
    this.#gameFee = gameFeeAmount;
    this.#topPrizeFee = topPrizeFeeAmount;
  }

  /**
   * フリー計算ルール識別子を返す。
   * @returns {string} フリー計算ルールID
   */
  id() {
    return this.#id;
  }

  /**
   * フリー計算ルール名（店舗名等）を返す。
   * @returns {string} フリー計算ルール名
   */
  name() {
    return this.#name;
  }

  /**
   * 卓人数（`4` または `3`）を返す。
   * @returns {4|3} 卓人数
   */
  tablePlayerCount() {
    return this.#tablePlayerCount;
  }

  /**
   * 卓人数に対応する共通対局形式区分（4人=`FOUR_PLAYER`、3人=`THREE_PLAYER`）を返す。
   * 順位範囲・平均着順上限・着順獲得回数などの共有小粒クラス連携に用いる。
   * @returns {GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#tablePlayerCount === 4 ? GameFormat.FOUR_PLAYER : GameFormat.THREE_PLAYER;
  }

  /**
   * 初期生成のプリセット計算ルール由来かを返す。
   * @returns {boolean} 初期プリセット由来であれば `true`
   */
  isPreset() {
    return this.#isPreset;
  }

  /**
   * 1ptあたりの換算値（`P/pt`）を整数で返す。
   * @returns {number} 換算値（P/pt）
   */
  rate() {
    return this.#rate.value();
  }

  /**
   * 1ptあたりの換算値（`P/pt`）のポイント量オブジェクトを返す。
   * @returns {PointAmount} 換算値オブジェクト
   */
  rateAmount() {
    return this.#rate;
  }

  /**
   * チップ1枚あたりの換算値（`P/枚`）を整数で返す。
   * @returns {number} チップ換算値（P/枚）
   */
  chipPrice() {
    return this.#chipPrice.value();
  }

  /**
   * チップ1枚あたりの換算値（`P/枚`）のポイント量オブジェクトを返す。
   * @returns {PointAmount} チップ換算値オブジェクト
   */
  chipPriceAmount() {
    return this.#chipPrice;
  }

  /**
   * 1半荘あたりのゲーム代単価（`P/半荘`）を整数で返す。
   * @returns {number} ゲーム代単価（P/半荘）
   */
  gameFee() {
    return this.#gameFee.value();
  }

  /**
   * 1半荘あたりのゲーム代単価（`P/半荘`）のポイント量オブジェクトを返す。
   * @returns {PointAmount} ゲーム代単価オブジェクト
   */
  gameFeeAmount() {
    return this.#gameFee;
  }

  /**
   * 1着1回あたりのトップ賞単価（`P/回`）を整数で返す。
   * @returns {number} トップ賞単価（P/回）
   */
  topPrizeFee() {
    return this.#topPrizeFee.value();
  }

  /**
   * 1着1回あたりのトップ賞単価（`P/回`）のポイント量オブジェクトを返す。
   * @returns {PointAmount} トップ賞単価オブジェクト
   */
  topPrizeFeeAmount() {
    return this.#topPrizeFee;
  }

  /**
   * 卓人数に対応するフリー対局バッジ文言（4人=`フリー`、3人=`三麻フリー`）を返す。
   * @returns {'フリー'|'三麻フリー'} 形式バッジ文言
   */
  badgeLabel() {
    return this.#tablePlayerCount === 3 ? '三麻フリー' : 'フリー';
  }

  /**
   * 別のフリー計算ルールと設定値（卓人数・換算・チップ・ゲーム代単価・トップ賞単価）がすべて一致するかを判定する。
   * フリー対局JSONインポート時の自動紐付け判定に用いる（ID・名称・プリセット区分は比較対象外）。
   * @param {FreeRule} otherRule 比較対象のフリー計算ルール
   * @returns {boolean} 設定値がすべて一致すれば `true`
   */
  hasSameSettings(otherRule) {
    if (!(otherRule instanceof FreeRule)) {
      throw new Error('比較対象は FreeRule インスタンスである必要がある');
    }
    return (
      this.#tablePlayerCount === otherRule.tablePlayerCount() &&
      this.#rate.equals(otherRule.rateAmount()) &&
      this.#chipPrice.equals(otherRule.chipPriceAmount()) &&
      this.#gameFee.equals(otherRule.gameFeeAmount()) &&
      this.#topPrizeFee.equals(otherRule.topPrizeFeeAmount())
    );
  }

  /**
   * フリー計算ルールの設定値を検証のうえ更新する。
   * 初期生成プリセットを含むすべてのフリー計算ルールを対象とし、初期生成区分 `isPreset` は維持する。
   * @param {{
   *   name: string,
   *   tablePlayerCount: 4|3,
   *   rate: number|PointAmount,
   *   chipPrice: number|PointAmount,
   *   gameFee: number|PointAmount,
   *   topPrizeFee: number|PointAmount
   * }} params 更新パラメータ
   */
  update(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー計算ルール更新パラメータが必須である');
    }
    const validated = new FreeRule({
      ...params,
      id: this.#id,
      isPreset: this.#isPreset,
    });
    this.#name = validated.name();
    this.#tablePlayerCount = validated.tablePlayerCount();
    this.#rate = validated.rateAmount();
    this.#chipPrice = validated.chipPriceAmount();
    this.#gameFee = validated.gameFeeAmount();
    this.#topPrizeFee = validated.topPrizeFeeAmount();
  }

  /**
   * 本ルールの設定値を複製した新しいカスタムのフリー計算ルールを生成する。
   * @param {string} newId 新規フリー計算ルールID
   * @param {string} [newName] 新規フリー計算ルール名（省略時は末尾に `（複製）` を付与する）
   * @returns {FreeRule} 複製されたフリー計算ルール
   */
  duplicate(newId, newName) {
    const resolvedName = newName === undefined ? `${this.#name}（複製）` : newName;
    return new FreeRule({
      ...this.toRecord(),
      id: newId,
      name: resolvedName,
      isPreset: false,
    });
  }

  /**
   * 卓人数・換算・チップ・ゲーム代・トップ賞を画面要約用の1行文字列へ整形して返す。
   * 新規対局作成モーダルでの選択中フリー用ルール確認表示に用いる。
   * @returns {string} 1行要約文字列
   */
  formatSummary() {
    return `${this.#tablePlayerCount}人 / 換算:${this.#rate.format({ withUnit: true })}/pt / チップ:${this.#chipPrice.format({ withUnit: true })}/枚 / ゲーム代:${this.#gameFee.format({ withUnit: true })} / トップ賞:${this.#topPrizeFee.format({ withUnit: true })}`;
  }

  /**
   * 永続化およびJSON出力用のフリー計算ルールレコードへ変換する。
   * @returns {{
   *   id: string,
   *   name: string,
   *   tablePlayerCount: 4|3,
   *   isPreset: boolean,
   *   rate: number,
   *   chipPrice: number,
   *   gameFee: number,
   *   topPrizeFee: number
   * }} フリー計算ルールレコード
   */
  toRecord() {
    return {
      id: this.#id,
      name: this.#name,
      tablePlayerCount: this.#tablePlayerCount,
      isPreset: this.#isPreset,
      rate: this.#rate.value(),
      chipPrice: this.#chipPrice.value(),
      gameFee: this.#gameFee.value(),
      topPrizeFee: this.#topPrizeFee.value(),
    };
  }
}
