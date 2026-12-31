import { ScoringRule } from './ScoringRule.js';

/**
 * 計算ルール台帳ストアのコレクションを封入する一覧クラスである。
 * プリセット5種の初期生成、新規計算ルールの先頭追加、全ルールの更新・複製・削除、および台帳最後の1件の削除保護を担う。
 */
export class ScoringRuleList {
  /** @type {ScoringRule[]} */
  #rules;

  /**
   * 計算ルール一覧オブジェクトを生成する。
   * 初期ルール配列が渡された場合は全件を検証し、ID重複がないことを確認して保存順を維持したまま登録する。
   * @param {Array<ScoringRule|object>} [initialRules] 初期計算ルール一覧
   */
  constructor(initialRules = []) {
    if (!Array.isArray(initialRules)) {
      throw new Error('計算ルール一覧の初期データは配列である必要がある');
    }
    this.#rules = [];
    for (const item of initialRules) {
      const rule = item instanceof ScoringRule ? item : new ScoringRule(item);
      if (this.has(rule.id())) {
        throw new Error(`計算ルールIDが重複している: ${rule.id()}`);
      }
      this.#rules.push(rule);
    }
  }

  /**
   * 登録順で計算ルールを走査する反復子を返す。
   * 画面のルール選択肢描画やJSONシリアライズに用いる。
   * @returns {Iterator<ScoringRule>} 計算ルール反復子
   */
  [Symbol.iterator]() {
    return this.#rules[Symbol.iterator]();
  }

  /**
   * 登録済み計算ルール数を返す。
   * 台帳件数の確認に用いる。
   * @returns {number} ルール数
   */
  count() {
    return this.#rules.length;
  }

  /**
   * 指定IDの計算ルールが存在するかを判定する。
   * 参照整合性チェックに用いる。
   * @param {string} ruleId 計算ルールID
   * @returns {boolean} 存在すれば `true`
   */
  has(ruleId) {
    return this.#rules.some((rule) => rule.id() === ruleId);
  }

  /**
   * 指定IDの計算ルールを取得する。
   * 該当ルールが存在しない場合は対象不在エラーを送出する。
   * @param {string} ruleId 計算ルールID
   * @returns {ScoringRule} 該当計算ルール
   */
  getById(ruleId) {
    const found = this.#rules.find((rule) => rule.id() === ruleId);
    if (!found) {
      throw new Error(`指定された計算ルールが存在しない: ${String(ruleId)}`);
    }
    return found;
  }

  /**
   * 候補計算ルールと同一の計算設定を持つ既存ルールを探索して返す。
   * 対局JSONインポート時の自動紐付けに用い、ID一致かつ計算設定一致、次に名称一致かつ計算設定一致の順で探索し、該当なし時は `null` を返す。
   * @param {ScoringRule} candidateRule 照合対象の計算ルール
   * @returns {ScoringRule|null} 一致した既存計算ルールまたは `null`
   */
  findMatchingRule(candidateRule) {
    if (!(candidateRule instanceof ScoringRule)) {
      throw new Error('照合対象の計算ルールは ScoringRule インスタンスである必要がある');
    }
    if (this.has(candidateRule.id())) {
      const byId = this.getById(candidateRule.id());
      if (byId.hasSameSettings(candidateRule)) {
        return byId;
      }
    }
    return (
      this.#rules.find(
        (existing) => existing.name() === candidateRule.name() && existing.hasSameSettings(candidateRule)
      ) ?? null
    );
  }

  /**
   * 台帳先頭の計算ルールを返す。
   * 新規対局作成時の既定ルール選択に用いる。台帳が空の場合はエラーを送出する。
   * @returns {ScoringRule} 先頭計算ルール
   */
  first() {
    if (this.#rules.length === 0) {
      throw new Error('計算ルール台帳が空である');
    }
    return this.#rules[0];
  }

  /**
   * 新規計算ルールを台帳の先頭（1件目）へ追加する。
   * IDが既存ルールと重複している場合は入力検証エラーを送出する。
   * @param {ScoringRule|object} candidate 追加する計算ルール
   * @returns {ScoringRule} 追加された計算ルール
   */
  add(candidate) {
    const rule = candidate instanceof ScoringRule ? candidate : new ScoringRule(candidate);
    if (this.has(rule.id())) {
      throw new Error(`計算ルールIDが重複している: ${rule.id()}`);
    }
    this.#rules.unshift(rule);
    return rule;
  }

  /**
   * 指定IDの計算ルールを更新する。
   * 初期生成プリセットを含むすべての計算ルールを更新対象とし、半荘登録済みセッション参照時の持ち点変更チェックは上位ストアで実施する。
   * @param {string} ruleId 更新対象の計算ルールID
   * @param {object} params 更新パラメータ
   * @returns {ScoringRule} 更新後の計算ルール
   */
  update(ruleId, params) {
    const target = this.getById(ruleId);
    target.update(params);
    return target;
  }

  /**
   * 指定IDの計算ルールを複製し、新しいカスタム計算ルールとして台帳の先頭（1件目）へ追加する。
   * 既存ルールから新しいカスタムルールを派生させる操作に用いる。
   * @param {string} sourceRuleId 複製元の計算ルールID
   * @param {string} newId 新規計算ルールID
   * @param {string} [newName] 新規計算ルール名
   * @returns {ScoringRule} 複製追加された計算ルール
   */
  duplicate(sourceRuleId, newId, newName) {
    const source = this.getById(sourceRuleId);
    const cloned = source.duplicate(newId, newName);
    return this.add(cloned);
  }

  /**
   * 指定IDの計算ルールを台帳から削除する。
   * 存在しないIDまたは台帳に最後の1件として残るルールの削除要求はエラーを送出して拒否する。
   * @param {string} ruleId 削除対象の計算ルールID
   */
  remove(ruleId) {
    const index = this.#rules.findIndex((rule) => rule.id() === ruleId);
    if (index === -1) {
      throw new Error(`削除対象の計算ルールが存在しない: ${String(ruleId)}`);
    }
    if (this.#rules.length <= 1) {
      throw new Error(`計算ルール台帳の最後の1件は削除できない: ${this.#rules[index].name()}`);
    }
    this.#rules.splice(index, 1);
  }

  /**
   * 業務ルール表に定義されたプリセット計算ルール5種で台帳を初期化する。
   * 定番3種（ワンスリー・ワンツー・ゴットー）とMリーグ・セット盛り盛り2種を生成する。
   */
  loadPresets() {
    this.#rules = [
      new ScoringRule({
        id: 'rule-one-three',
        name: '定番ワンスリー (10-30)',
        isPreset: true,
        startPoints: 25000,
        returnPoints: 30000,
        uma: [30, 10, -10, -30],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'split',
        tobiEnabled: true,
        tobiBonus: 10,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenalty: 10,
        yakitoriMode: 'top',
      }),
      new ScoringRule({
        id: 'rule-one-two',
        name: '定番ワンツー (10-20)',
        isPreset: true,
        startPoints: 25000,
        returnPoints: 30000,
        uma: [20, 10, -10, -20],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'split',
        tobiEnabled: true,
        tobiBonus: 10,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenalty: 10,
        yakitoriMode: 'top',
      }),
      new ScoringRule({
        id: 'rule-gotto',
        name: '定番ゴットー (5-10)',
        isPreset: true,
        startPoints: 25000,
        returnPoints: 30000,
        uma: [10, 5, -5, -10],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'seat',
        tobiEnabled: true,
        tobiBonus: 10,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenalty: 10,
        yakitoriMode: 'top',
      }),
      new ScoringRule({
        id: 'rule-mleague',
        name: 'Mリーグルール (0.1pt・トビなし)',
        isPreset: true,
        startPoints: 25000,
        returnPoints: 30000,
        uma: [30, 10, -10, -30],
        roundingUnit: 100,
        roundingMethod: 'none',
        tieRule: 'split',
        tobiEnabled: false,
        tobiBonus: 0,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenalty: 0,
        yakitoriMode: 'top',
      }),
      new ScoringRule({
        id: 'rule-yakitori-set',
        name: 'セット盛り盛り (10-30・トビ・焼鳥)',
        isPreset: true,
        startPoints: 25000,
        returnPoints: 30000,
        uma: [30, 10, -10, -30],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'seat',
        tobiEnabled: true,
        tobiBonus: 10,
        hakoshita: true,
        yakitoriEnabled: true,
        yakitoriPenalty: 10,
        yakitoriMode: 'top',
      }),
    ];
  }

  /**
   * 永続化およびJSON出力用の計算ルールレコード配列へ変換する。
   * 計算ルール台帳ストアの境界電文配列を返す。
   * @returns {Array<object>} 計算ルールレコード配列
   */
  toRecords() {
    return this.#rules.map((rule) => rule.toRecord());
  }
}
