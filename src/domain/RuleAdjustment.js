import { PointValue } from './PointValue.js';
import { RawScore } from './RawScore.js';
import { ScoringRule } from './ScoringRule.js';

const ALLOWED_ADJUSTMENT_KEYS = Object.freeze([
  'roundingUnit',
  'roundingMethod',
  'tieRule',
  'tobiEnabled',
  'tobiBonus',
  'hakoshita',
  'yakitoriEnabled',
  'yakitoriPenalty',
  'yakitoriMode',
]);

/**
 * 対局セッション固有の計算ルール調整（焼き鳥設定・飛び賞・同点処理・端数対象位と丸め方式）を保持する不変小粒クラスである。
 * 計算ルール台帳へ新規ルールを増やさず、ベース計算ルールに対する当該対局専用の差分設定を検証・正規化・適用・シリアライズする。
 */
export class RuleAdjustment {
  /** @type {number|undefined} */
  #roundingUnit;
  /** @type {'none'|'goshya'|'round'|'floor'|'ceil'|undefined} */
  #roundingMethod;
  /** @type {'split'|'seat'|undefined} */
  #tieRule;
  /** @type {boolean|undefined} */
  #tobiEnabled;
  /** @type {PointValue|undefined} */
  #tobiBonus;
  /** @type {boolean|undefined} */
  #hakoshita;
  /** @type {boolean|undefined} */
  #yakitoriEnabled;
  /** @type {PointValue|undefined} */
  #yakitoriPenalty;
  /** @type {'top'|'split'|undefined} */
  #yakitoriMode;

  /**
   * 対局別ルール調整の差分項目を検証して不変オブジェクトを生成する。
   * 許可された4群9項目以外のキー、空オブジェクト、端数単位と丸め方式の片側欠落、および不正値・範囲外値は例外を送出して拒否する。
   * @param {{
   *   roundingUnit?: number,
   *   roundingMethod?: 'none'|'goshya'|'round'|'floor'|'ceil',
   *   tieRule?: 'split'|'seat',
   *   tobiEnabled?: boolean,
   *   tobiBonus?: number|PointValue,
   *   hakoshita?: boolean,
   *   yakitoriEnabled?: boolean,
   *   yakitoriPenalty?: number|PointValue,
   *   yakitoriMode?: 'top'|'split'
   * }} params 対局別ルール調整の差分定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('対局別ルール調整定義はオブジェクトである必要がある');
    }

    const definedKeys = [];
    for (const key of Object.keys(params)) {
      if (!ALLOWED_ADJUSTMENT_KEYS.includes(key)) {
        throw new Error(`対局別ルール調整で許可されていない項目である: ${key}`);
      }
      if (params[key] !== undefined) {
        definedKeys.push(key);
      }
    }
    if (definedKeys.length === 0) {
      throw new Error('対局別ルール調整には1項目以上の差分指定が必要である');
    }

    const hasRoundingUnit = params.roundingUnit !== undefined;
    const hasRoundingMethod = params.roundingMethod !== undefined;
    if (hasRoundingUnit !== hasRoundingMethod) {
      throw new Error('端数対象位と端数丸め方式は両方まとめて指定する必要がある');
    }
    if (hasRoundingUnit && hasRoundingMethod) {
      new RawScore(0).round(params.roundingUnit, params.roundingMethod);
      this.#roundingUnit = params.roundingUnit;
      this.#roundingMethod = params.roundingMethod;
    }

    if (params.tieRule !== undefined) {
      if (params.tieRule !== 'split' && params.tieRule !== 'seat') {
        throw new Error(`未定義の同点処理区分である: ${String(params.tieRule)}`);
      }
      this.#tieRule = params.tieRule;
    }

    if (params.tobiEnabled !== undefined) {
      if (typeof params.tobiEnabled !== 'boolean') {
        throw new Error('トビ設定は真偽値である必要がある');
      }
      this.#tobiEnabled = params.tobiEnabled;
    }
    if (params.tobiBonus !== undefined) {
      const bonus = params.tobiBonus instanceof PointValue ? params.tobiBonus : new PointValue(params.tobiBonus);
      if (bonus.isNegative()) {
        throw new Error(`トビ賞ptは0以上である必要がある: ${bonus.value()}`);
      }
      this.#tobiBonus = bonus;
    }
    if (params.hakoshita !== undefined) {
      if (typeof params.hakoshita !== 'boolean') {
        throw new Error('箱下清算設定は真偽値である必要がある');
      }
      this.#hakoshita = params.hakoshita;
    }

    if (params.yakitoriEnabled !== undefined) {
      if (typeof params.yakitoriEnabled !== 'boolean') {
        throw new Error('焼き鳥設定は真偽値である必要がある');
      }
      this.#yakitoriEnabled = params.yakitoriEnabled;
    }
    if (params.yakitoriPenalty !== undefined) {
      const penalty =
        params.yakitoriPenalty instanceof PointValue
          ? params.yakitoriPenalty
          : new PointValue(params.yakitoriPenalty);
      if (penalty.isNegative()) {
        throw new Error(`焼き鳥ペナルティptは0以上である必要がある: ${penalty.value()}`);
      }
      this.#yakitoriPenalty = penalty;
    }
    if (params.yakitoriMode !== undefined) {
      if (params.yakitoriMode !== 'top' && params.yakitoriMode !== 'split') {
        throw new Error(`未定義の焼き鳥分配方式である: ${String(params.yakitoriMode)}`);
      }
      this.#yakitoriMode = params.yakitoriMode;
    }

    Object.freeze(this);
  }

  /**
   * 指定されたベース計算ルールへ本調整の差分項目を上書き適用した実効 `ScoringRule` を生成して返す。
   * ベース計算ルールのID・名称・持ち点・返し点・ウマは維持しつつ、調整された設定で検証済みルールを構築する。
   * @param {ScoringRule} baseRule ベース計算ルール
   * @returns {ScoringRule} 調整適用後の実効計算ルール
   */
  applyTo(baseRule) {
    if (!(baseRule instanceof ScoringRule)) {
      throw new Error('適用先のベース計算ルールは ScoringRule インスタンスである必要がある');
    }
    return new ScoringRule({
      id: baseRule.id(),
      name: baseRule.name(),
      isPreset: baseRule.isPreset(),
      startPoints: baseRule.startPoints(),
      returnPoints: baseRule.returnPoints(),
      uma: [baseRule.umaAt(0), baseRule.umaAt(1), baseRule.umaAt(2), baseRule.umaAt(3)],
      roundingUnit: this.#roundingUnit ?? baseRule.roundingUnit(),
      roundingMethod: this.#roundingMethod ?? baseRule.roundingMethod(),
      tieRule: this.#tieRule ?? baseRule.tieRule(),
      tobiEnabled: this.#tobiEnabled ?? baseRule.tobiEnabled(),
      tobiBonus: this.#tobiBonus ?? baseRule.tobiBonus(),
      hakoshita: this.#hakoshita ?? baseRule.hakoshita(),
      yakitoriEnabled: this.#yakitoriEnabled ?? baseRule.yakitoriEnabled(),
      yakitoriPenalty: this.#yakitoriPenalty ?? baseRule.yakitoriPenalty(),
      yakitoriMode: this.#yakitoriMode ?? baseRule.yakitoriMode(),
    });
  }

  /**
   * ベース計算ルールと比較して差分のある設定群のみを抽出した正規化済み `RuleAdjustment` を返す。
   * 適用結果の全4群がベース計算ルールと一致する場合は調整なしとして `null` を返し、差分がある群のみベースルール編集後も整合を維持する群単位で保持する。
   * @param {ScoringRule} baseRule 比較対象のベース計算ルール
   * @returns {RuleAdjustment|null} 差分がある場合は正規化済み `RuleAdjustment`、ベースと一致時は `null`
   */
  normalizeFor(baseRule) {
    const candidateRule = this.applyTo(baseRule);
    const diff = {};

    if (
      candidateRule.roundingUnit() !== baseRule.roundingUnit() ||
      candidateRule.roundingMethod() !== baseRule.roundingMethod()
    ) {
      diff.roundingUnit = candidateRule.roundingUnit();
      diff.roundingMethod = candidateRule.roundingMethod();
    }
    if (candidateRule.tieRule() !== baseRule.tieRule()) {
      diff.tieRule = candidateRule.tieRule();
    }
    if (
      candidateRule.tobiEnabled() !== baseRule.tobiEnabled() ||
      !candidateRule.tobiBonus().equals(baseRule.tobiBonus()) ||
      candidateRule.hakoshita() !== baseRule.hakoshita()
    ) {
      diff.tobiEnabled = candidateRule.tobiEnabled();
      diff.tobiBonus = candidateRule.tobiBonus();
      diff.hakoshita = candidateRule.hakoshita();
    }
    if (
      candidateRule.yakitoriEnabled() !== baseRule.yakitoriEnabled() ||
      !candidateRule.yakitoriPenalty().equals(baseRule.yakitoriPenalty()) ||
      candidateRule.yakitoriMode() !== baseRule.yakitoriMode()
    ) {
      diff.yakitoriEnabled = candidateRule.yakitoriEnabled();
      diff.yakitoriPenalty = candidateRule.yakitoriPenalty();
      diff.yakitoriMode = candidateRule.yakitoriMode();
    }

    if (Object.keys(diff).length === 0) {
      return null;
    }
    return new RuleAdjustment(diff);
  }

  /**
   * 別の `RuleAdjustment` と保持する全差分項目が完全一致するかを判定する。
   * @param {RuleAdjustment|null} other 比較対象
   * @returns {boolean} 完全一致すれば `true`
   */
  equals(other) {
    if (!(other instanceof RuleAdjustment)) {
      return false;
    }
    return JSON.stringify(this.toRecord()) === JSON.stringify(other.toRecord());
  }

  /**
   * 永続化およびJSON出力用のプレーンオブジェクトへ変換する。
   * 設定された差分項目のみを出力し、外部からの改変を防ぐ新しいオブジェクトを返す。
   * @returns {object} 差分レコードオブジェクト
   */
  toRecord() {
    const record = {};
    if (this.#roundingUnit !== undefined) {
      record.roundingUnit = this.#roundingUnit;
      record.roundingMethod = this.#roundingMethod;
    }
    if (this.#tieRule !== undefined) {
      record.tieRule = this.#tieRule;
    }
    if (this.#tobiEnabled !== undefined) {
      record.tobiEnabled = this.#tobiEnabled;
    }
    if (this.#tobiBonus !== undefined) {
      record.tobiBonus = this.#tobiBonus.value();
    }
    if (this.#hakoshita !== undefined) {
      record.hakoshita = this.#hakoshita;
    }
    if (this.#yakitoriEnabled !== undefined) {
      record.yakitoriEnabled = this.#yakitoriEnabled;
    }
    if (this.#yakitoriPenalty !== undefined) {
      record.yakitoriPenalty = this.#yakitoriPenalty.value();
    }
    if (this.#yakitoriMode !== undefined) {
      record.yakitoriMode = this.#yakitoriMode;
    }
    return record;
  }
}
