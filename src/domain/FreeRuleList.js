import { FreeRule } from './FreeRule.js';

/**
 * フリー計算ルール台帳ストアのコレクションを封入する一覧クラスである。
 * プリセット3種の初期生成、0件時の末尾補充、新規・複製・取込ルールの先頭配置、設定一致による自動紐付け探索、および最後の1件削除保護を担う。
 */
export class FreeRuleList {
  /** @type {FreeRule[]} */
  #rules;

  /**
   * フリー計算ルール一覧オブジェクトを生成する。
   * 初期配列が渡された場合は全件を検証し、ID重複がないことを確認して保存順を維持したまま登録する。
   * @param {Array<FreeRule|object>} [initialRules] 初期フリー計算ルール一覧
   */
  constructor(initialRules = []) {
    if (!Array.isArray(initialRules)) {
      throw new Error('フリー計算ルール一覧の初期データは配列である必要がある');
    }
    this.#rules = [];
    for (const item of initialRules) {
      const rule = item instanceof FreeRule ? item : new FreeRule(item);
      if (this.has(rule.id())) {
        throw new Error(`フリー計算ルールIDが重複している: ${rule.id()}`);
      }
      this.#rules.push(rule);
    }
  }

  /**
   * 登録順でフリー計算ルールを走査する反復子を返す。
   * @returns {Iterator<FreeRule>} フリー計算ルール反復子
   */
  [Symbol.iterator]() {
    return this.#rules[Symbol.iterator]();
  }

  /**
   * 登録済みフリー計算ルール件数を返す。
   * @returns {number} ルール数
   */
  count() {
    return this.#rules.length;
  }

  /**
   * 指定IDのフリー計算ルールが存在するかを判定する。
   * @param {string} ruleId フリー計算ルールID
   * @returns {boolean} 存在すれば `true`
   */
  has(ruleId) {
    return this.#rules.some((rule) => rule.id() === ruleId);
  }

  /**
   * 指定IDのフリー計算ルールを取得する。
   * 該当ルールが存在しない場合は対象不在エラーを送出する。
   * @param {string} ruleId フリー計算ルールID
   * @returns {FreeRule} 該当フリー計算ルール
   */
  getById(ruleId) {
    const found = this.#rules.find((rule) => rule.id() === ruleId);
    if (!found) {
      throw new Error(`指定されたフリー計算ルールが存在しない: ${String(ruleId)}`);
    }
    return found;
  }

  /**
   * 台帳先頭のフリー計算ルールを返す。
   * 台帳が空の場合はエラーを送出する。
   * @returns {FreeRule} 先頭フリー計算ルール
   */
  first() {
    if (this.#rules.length === 0) {
      throw new Error('フリー計算ルール台帳が空である');
    }
    return this.#rules[0];
  }

  /**
   * 指定された卓人数（`4` または `3`）に一致するフリー計算ルールを登録順を維持して抽出した一覧を返す。
   * @param {4|3} tablePlayerCount 卓人数
   * @returns {FreeRuleList} 該当卓人数のフリー計算ルール一覧
   */
  filterByTablePlayerCount(tablePlayerCount) {
    if (
      typeof tablePlayerCount !== 'number' ||
      !Number.isSafeInteger(tablePlayerCount) ||
      (tablePlayerCount !== 4 && tablePlayerCount !== 3)
    ) {
      throw new Error(`フリー計算ルールの卓人数は4または3である必要がある: ${String(tablePlayerCount)}`);
    }
    return new FreeRuleList(
      this.#rules.filter((rule) => rule.tablePlayerCount() === tablePlayerCount)
    );
  }

  /**
   * 候補フリー計算ルールと同一の設定値を持つ既存ルールを探索して返す。
   * `RULE-FREE-008` に従い、ID一致かつ設定値一致、次に名称一致かつ設定値一致の順で探索し、該当なし時は `null` を返す。
   * @param {FreeRule} candidateRule 照合対象のフリー計算ルール
   * @returns {FreeRule|null} 一致した既存フリー計算ルールまたは `null`
   */
  findMatchingRule(candidateRule) {
    if (!(candidateRule instanceof FreeRule)) {
      throw new Error('照合対象のフリー計算ルールは FreeRule インスタンスである必要がある');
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
   * 新規フリー計算ルールを台帳の先頭（1件目）へ追加する。
   * IDが既存ルールと重複している場合は入力検証エラーを送出する。
   * @param {FreeRule|object} candidate 追加するフリー計算ルール
   * @returns {FreeRule} 追加されたフリー計算ルール
   */
  add(candidate) {
    const rule = candidate instanceof FreeRule ? candidate : new FreeRule(candidate);
    if (this.has(rule.id())) {
      throw new Error(`フリー計算ルールIDが重複している: ${rule.id()}`);
    }
    this.#rules.unshift(rule);
    return rule;
  }

  /**
   * 指定IDのフリー計算ルールを更新する。
   * @param {string} ruleId 更新対象のフリー計算ルールID
   * @param {object} params 更新パラメータ
   * @returns {FreeRule} 更新後のフリー計算ルール
   */
  update(ruleId, params) {
    const target = this.getById(ruleId);
    target.update(params);
    return target;
  }

  /**
   * 指定IDのフリー計算ルールを複製し、新しいカスタムルールとして台帳の先頭（1件目）へ追加する。
   * @param {string} sourceRuleId 複製元のフリー計算ルールID
   * @param {string} newId 新規フリー計算ルールID
   * @param {string} [newName] 新規フリー計算ルール名
   * @returns {FreeRule} 複製追加されたフリー計算ルール
   */
  duplicate(sourceRuleId, newId, newName) {
    const source = this.getById(sourceRuleId);
    const cloned = source.duplicate(newId, newName);
    return this.add(cloned);
  }

  /**
   * 指定IDのフリー計算ルールを台帳から削除する。
   * 存在しないIDまたは台帳全体が1件以下（最後の1件）の削除要求はエラーを送出して拒否する。
   * @param {string} ruleId 削除対象のフリー計算ルールID
   */
  remove(ruleId) {
    const index = this.#rules.findIndex((rule) => rule.id() === ruleId);
    if (index === -1) {
      throw new Error(`削除対象のフリー計算ルールが存在しない: ${String(ruleId)}`);
    }
    if (this.#rules.length <= 1) {
      throw new Error(`フリー計算ルール台帳の最後の1件は削除できない: ${this.#rules[index].name()}`);
    }
    this.#rules.splice(index, 1);
  }

  /**
   * `RULE-FREE-001` に定義されたフリー用プリセット計算ルール3種で台帳を初期化する。
   */
  loadPresets() {
    this.#rules = [];
    this.appendPresetsIfMissing();
  }

  /**
   * フリー計算ルール台帳が0件の場合のみ、`RULE-FREE-001` のフリー用プリセット3種を台帳の末尾へ補充する。
   * 既に1件以上存在する場合は何も追加せず `false` を返す。
   * @returns {boolean} プリセット3種を補充した場合は `true`、既に存在し補充しなかった場合は `false`
   */
  appendPresetsIfMissing() {
    if (this.#rules.length > 0) {
      return false;
    }
    const presetDefs = [
      {
        id: 'free-rule-4p-ten5',
        name: 'フリー4人 (点5)',
        tablePlayerCount: 4,
        isPreset: true,
        rate: 50,
        chipPrice: 100,
        gameFee: 400,
        topPrizeFee: 200,
      },
      {
        id: 'free-rule-4p-tenpin',
        name: 'フリー4人 (点ピン)',
        tablePlayerCount: 4,
        isPreset: true,
        rate: 100,
        chipPrice: 500,
        gameFee: 600,
        topPrizeFee: 200,
      },
      {
        id: 'free-rule-3p-ten5',
        name: 'フリー3人 (点5)',
        tablePlayerCount: 3,
        isPreset: true,
        rate: 50,
        chipPrice: 200,
        gameFee: 300,
        topPrizeFee: 200,
      },
    ];
    for (const def of presetDefs) {
      let resolvedId = def.id;
      let suffix = 1;
      while (this.has(resolvedId)) {
        resolvedId = `${def.id}-${suffix}`;
        suffix += 1;
      }
      this.#rules.push(new FreeRule({ ...def, id: resolvedId }));
    }
    return true;
  }

  /**
   * 永続化およびJSON出力用のフリー計算ルールレコード配列へ変換する。
   * @returns {Array<object>} フリー計算ルールレコード配列
   */
  toRecords() {
    return this.#rules.map((rule) => rule.toRecord());
  }
}
