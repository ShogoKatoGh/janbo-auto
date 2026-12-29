import { YenAmount } from './YenAmount.js';

/**
 * 送金精算の3区分（合計・点数・場代）を表す不変区分クラスである。
 * 各区分の識別コード、画面・共有テキスト見出し、不一致抑止条件、およびメンバー別対象差額の抽出規則を一元定義する。
 */
export class SettlementCategory {
  /** @type {boolean} */
  static #allowConstruct = false;
  /** @type {SettlementCategory} */
  static TOTAL;
  /** @type {SettlementCategory} */
  static SCORE;
  /** @type {SettlementCategory} */
  static FEE;
  /** @type {Map<string, SettlementCategory>} */
  static #BY_CODE;

  /** @type {'total'|'score'|'fee'} */
  #code;
  /** @type {string} */
  #title;
  /** @type {boolean} */
  #requiresChipBalance;
  /** @type {boolean} */
  #requiresFeeBalance;
  /** @type {'settlementNet'|'gameBalance'|'feeSettlement'} */
  #statKey;

  /**
   * 定義済み精算区分インスタンスを初期化する。
   * 外部からの任意生成を禁止し、定義済み3要素のみを生成する。
   * @param {{
   *   code: 'total'|'score'|'fee',
   *   title: string,
   *   requiresChipBalance: boolean,
   *   requiresFeeBalance: boolean,
   *   statKey: 'settlementNet'|'gameBalance'|'feeSettlement'
   * }} params 区分定義パラメータ
   */
  constructor(params) {
    if (!SettlementCategory.#allowConstruct) {
      throw new Error('精算区分は SettlementCategory.of から取得する必要がある');
    }
    this.#code = params.code;
    this.#title = params.title;
    this.#requiresChipBalance = params.requiresChipBalance;
    this.#requiresFeeBalance = params.requiresFeeBalance;
    this.#statKey = params.statKey;
    Object.freeze(this);
  }

  static {
    SettlementCategory.#allowConstruct = true;
    SettlementCategory.TOTAL = new SettlementCategory({
      code: 'total',
      title: '合計の精算',
      requiresChipBalance: true,
      requiresFeeBalance: true,
      statKey: 'settlementNet',
    });
    SettlementCategory.SCORE = new SettlementCategory({
      code: 'score',
      title: '点数の精算（点棒＋チップ）',
      requiresChipBalance: true,
      requiresFeeBalance: false,
      statKey: 'gameBalance',
    });
    SettlementCategory.FEE = new SettlementCategory({
      code: 'fee',
      title: '場代の精算',
      requiresChipBalance: false,
      requiresFeeBalance: true,
      statKey: 'feeSettlement',
    });
    SettlementCategory.#allowConstruct = false;
    SettlementCategory.#BY_CODE = new Map([
      ['total', SettlementCategory.TOTAL],
      ['score', SettlementCategory.SCORE],
      ['fee', SettlementCategory.FEE],
    ]);
    Object.freeze(SettlementCategory);
  }

  /**
   * 画面表示順（合計の精算 → 点数の精算 → 場代の精算）で全精算区分を走査する反復子を返す。
   * 3区分の精算算出・カード描画・共有テキスト出力の順序統一に用いる。
   * @returns {Iterator<SettlementCategory>} 精算区分反復子
   */
  static [Symbol.iterator]() {
    return SettlementCategory.#BY_CODE.values();
  }

  /**
   * 区分コード文字列または区分インスタンスから定義済み精算区分を解決して返す。
   * 未定義のコードや不正型が渡された場合は区分値エラーを送出して停止する。
   * @param {SettlementCategory|'total'|'score'|'fee'} value 精算区分コードまたはインスタンス
   * @returns {SettlementCategory} 解決された精算区分
   */
  static of(value) {
    if (value instanceof SettlementCategory) {
      return value;
    }
    if (typeof value === 'string' && SettlementCategory.#BY_CODE.has(value)) {
      return SettlementCategory.#BY_CODE.get(value);
    }
    throw new Error(`未定義の精算区分値である: ${String(value)}`);
  }

  /**
   * 永続化・JSONバックアップの送金精算ストアレコードから精算区分を解決して返す。
   * 旧形式レコードで `category` 項目自体が存在しない場合のみ `total` として互換読込し、未定義値が設定されている場合はエラーで停止する。
   * @param {object} record 送金精算ストアの1レコード
   * @returns {SettlementCategory} 解決された精算区分
   */
  static fromSettledRecord(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error('送金精算レコードが不正である');
    }
    if (!Object.prototype.hasOwnProperty.call(record, 'category')) {
      return SettlementCategory.TOTAL;
    }
    return SettlementCategory.of(record.category);
  }

  /**
   * 永続化およびDOM識別用の精算区分コード（`total` / `score` / `fee`）を返す。
   * 送金精算ストアへの記録およびアクション識別に用いる。
   * @returns {'total'|'score'|'fee'} 精算区分コード
   */
  code() {
    return this.#code;
  }

  /**
   * 画面カード見出しおよび共有テキストに出力する精算区分表示名を返す。
   * UI見出しとコピー出力テキストの名称統一に用いる。
   * @returns {string} 精算区分表示名
   */
  title() {
    return this.#title;
  }

  /**
   * 現在のチップ・手動場代の不一致状態に基づき、本区分の送金算出を抑止すべきかを判定する。
   * チップ不一致時は `score` と `total` を抑止し、手動場代不一致時は `fee` と `total` を抑止する。
   * @param {{ chipMismatch: boolean, manualFeeMismatch: boolean }} mismatchState 不一致状態
   * @returns {boolean} 送金算出を抑止する場合は `true`
   */
  isSuppressed(mismatchState) {
    if (!mismatchState || typeof mismatchState !== 'object') {
      throw new Error('不一致状態オブジェクトが必須である');
    }
    return (
      (this.#requiresChipBalance && Boolean(mismatchState.chipMismatch)) ||
      (this.#requiresFeeBalance && Boolean(mismatchState.manualFeeMismatch))
    );
  }

  /**
   * 現在の不一致メッセージ群から本区分に該当する不一致解消案内文を組み立てて返す。
   * 本区分に関連する不一致が存在しない場合は `null` を返す。
   * @param {{ chipWarning: string|null, manualFeeWarning: string|null }} warnings 不一致メッセージ群
   * @returns {string|null} 本区分の不一致案内文または `null`
   */
  warningMessage(warnings) {
    if (!warnings || typeof warnings !== 'object') {
      throw new Error('不一致メッセージオブジェクトが必須である');
    }
    const parts = [];
    if (this.#requiresChipBalance && warnings.chipWarning) {
      parts.push(warnings.chipWarning);
    }
    if (this.#requiresFeeBalance && warnings.manualFeeWarning) {
      parts.push(warnings.manualFeeWarning);
    }
    return parts.length > 0 ? parts.join(' ') : null;
  }

  /**
   * メンバー別収支集計データから本区分の送金相殺対象となる差額オブジェクトを取り出す。
   * `total` は精算差額、`score` は麻雀収支、`fee` は場代精算差額を返す。
   * @param {object} memberStat メンバー別内部集計データ
   * @returns {YenAmount} 本区分の対象差額
   */
  extractBalance(memberStat) {
    if (!memberStat || typeof memberStat !== 'object') {
      throw new Error('メンバー収支集計データが必須である');
    }
    const amount = memberStat[this.#statKey];
    if (!(amount instanceof YenAmount)) {
      throw new Error(`精算区分 ${this.#code} の対象差額が YenAmount ではない`);
    }
    return amount;
  }

  /**
   * 別の精算区分オブジェクトと同一区分かを判定する。
   * 送金明細の区分一致照合に用いる。
   * @param {SettlementCategory} other 比較対象の精算区分
   * @returns {boolean} 同一区分であれば `true`
   */
  equals(other) {
    return other instanceof SettlementCategory && this.#code === other.code();
  }
}
