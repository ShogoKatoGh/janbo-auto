import { GameFormat } from './GameFormat.js';
import { ScoringRule } from './ScoringRule.js';

/**
 * 計算ルール台帳ストアのコレクションを封入する一覧クラスである。
 * プリセット8種（4人用5種・3人用3種）の初期生成、3人用ルール0件時の末尾補充、対局形式別の抽出・先頭取得、新規計算ルールの先頭追加、全ルールの更新・複製・削除、および各対局形式の最後の1件削除保護を担う。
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
   * 指定された対局形式に一致する計算ルールのみを登録順を維持して抽出した一覧を返す。
   * 設定画面の `4人用` / `3人用` 切替表示および対局作成・設定モーダルの形式別候補表示に用いる。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} gameFormat 対局形式区分
   * @returns {ScoringRuleList} 該当形式の計算ルール一覧
   */
  filterByFormat(gameFormat) {
    const format = GameFormat.of(gameFormat);
    return new ScoringRuleList(this.#rules.filter((rule) => rule.gameFormat().equals(format)));
  }

  /**
   * 指定された対局形式に一致する計算ルール件数を返す。
   * 各形式の最後の1件削除保護および3人用ルール0件時の補充判定に用いる。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} gameFormat 対局形式区分
   * @returns {number} 該当形式のルール数
   */
  countByFormat(gameFormat) {
    const format = GameFormat.of(gameFormat);
    let total = 0;
    for (const rule of this.#rules) {
      if (rule.gameFormat().equals(format)) {
        total += 1;
      }
    }
    return total;
  }

  /**
   * 指定された対局形式の先頭計算ルールを返す。
   * 当該対局形式の過去素点対局がないときの初期候補ルール選択に用い、0件の場合はエラーを送出する。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} gameFormat 対局形式区分
   * @returns {ScoringRule} 該当形式の先頭計算ルール
   */
  firstByFormat(gameFormat) {
    const format = GameFormat.of(gameFormat);
    const found = this.#rules.find((rule) => rule.gameFormat().equals(format));
    if (!found) {
      throw new Error(`${format.ruleTabLabel()}計算ルール台帳が空である`);
    }
    return found;
  }

  /**
   * 台帳先頭（または指定対局形式の先頭）の計算ルールを返す。
   * 対局形式省略時は台帳全体の先頭ルール、対局形式指定時は当該形式の先頭ルールを返し、該当が空の場合はエラーを送出する。
   * @param {GameFormat|'FOUR_PLAYER'|'THREE_PLAYER'} [gameFormat] 対局形式区分
   * @returns {ScoringRule} 先頭計算ルール
   */
  first(gameFormat) {
    if (gameFormat !== undefined) {
      return this.firstByFormat(gameFormat);
    }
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
   * 存在しないIDまたは当該対局形式の最後の1件として残るルールの削除要求はエラーを送出して拒否する。
   * @param {string} ruleId 削除対象の計算ルールID
   */
  remove(ruleId) {
    const index = this.#rules.findIndex((rule) => rule.id() === ruleId);
    if (index === -1) {
      throw new Error(`削除対象の計算ルールが存在しない: ${String(ruleId)}`);
    }
    const target = this.#rules[index];
    if (this.countByFormat(target.gameFormat()) <= 1) {
      throw new Error(
        `${target.gameFormat().ruleTabLabel()}計算ルール台帳の最後の1件は削除できない: ${target.name()}`
      );
    }
    this.#rules.splice(index, 1);
  }

  /**
   * 業務ルール表に定義されたプリセット計算ルール8種（4人用5種・3人用3種）で台帳を初期化する。
   * 4人用5種（`4麻10-30(トビあり・焼鳥なし)`・`4麻10-20(トビあり・焼鳥なし)`・`4麻5-10(トビあり・焼鳥なし)`・`Mリーグルール (0.1pt・トビなし)`・`4麻10-30(トビあり・焼鳥あり)`）、および3人用3種（`3麻0-20(トビあり・焼鳥なし)`・`3麻0-30(トビあり・焼鳥なし)`・`3麻ウマなし(トビなし・焼鳥なし)`）を生成する。
   */
  loadPresets() {
    this.#rules = [
      new ScoringRule({
        id: 'rule-one-three',
        name: '4麻10-30(トビあり・焼鳥なし)',
        gameFormat: GameFormat.FOUR_PLAYER,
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
        name: '4麻10-20(トビあり・焼鳥なし)',
        gameFormat: GameFormat.FOUR_PLAYER,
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
        name: '4麻5-10(トビあり・焼鳥なし)',
        gameFormat: GameFormat.FOUR_PLAYER,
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
        gameFormat: GameFormat.FOUR_PLAYER,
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
        name: '4麻10-30(トビあり・焼鳥あり)',
        gameFormat: GameFormat.FOUR_PLAYER,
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
    this.appendThreePlayerPresetsIfMissing();
  }

  /**
   * 計算ルール台帳内に3人用（`THREE_PLAYER`）の計算ルールが0件の場合のみ、`RULE-00400-013` の三麻プリセット3種を台帳の末尾へ補充する。
   * 既に1件以上の3人用ルールが存在する場合は何も追加せず `false` を返す。既存ルールとIDが衝突する場合は末尾連番で回避する。
   * @returns {boolean} 三麻プリセット3種を補充した場合は `true`、既に存在し補充しなかった場合は `false`
   */
  appendThreePlayerPresetsIfMissing() {
    if (this.countByFormat(GameFormat.THREE_PLAYER) > 0) {
      return false;
    }
    const presetDefs = [
      {
        id: 'rule-sanma-0-20',
        name: '3麻0-20(トビあり・焼鳥なし)',
        gameFormat: GameFormat.THREE_PLAYER,
        isPreset: true,
        startPoints: 35000,
        returnPoints: 40000,
        uma: [20, 0, -20, null],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'split',
        tobiEnabled: true,
        tobiBonus: 10,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenalty: 0,
        yakitoriMode: 'top',
      },
      {
        id: 'rule-sanma-0-30',
        name: '3麻0-30(トビあり・焼鳥なし)',
        gameFormat: GameFormat.THREE_PLAYER,
        isPreset: true,
        startPoints: 35000,
        returnPoints: 40000,
        uma: [30, 0, -30, null],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'split',
        tobiEnabled: true,
        tobiBonus: 10,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenalty: 0,
        yakitoriMode: 'top',
      },
      {
        id: 'rule-sanma-simple',
        name: '3麻ウマなし(トビなし・焼鳥なし)',
        gameFormat: GameFormat.THREE_PLAYER,
        isPreset: true,
        startPoints: 35000,
        returnPoints: 35000,
        uma: [0, 0, 0, null],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'split',
        tobiEnabled: false,
        tobiBonus: 0,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenalty: 0,
        yakitoriMode: 'top',
      },
    ];
    for (const def of presetDefs) {
      let resolvedId = def.id;
      let suffix = 1;
      while (this.has(resolvedId)) {
        resolvedId = `${def.id}-${suffix}`;
        suffix += 1;
      }
      this.#rules.push(new ScoringRule({ ...def, id: resolvedId }));
    }
    return true;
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
