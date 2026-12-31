import { PointValue } from './PointValue.js';
import { RawScore } from './RawScore.js';

/**
 * 計算ルール台帳の1件を表す物クラスである。
 * 持ち点・返し点・ウマ・端数設定・同点処理・トビ・箱下・焼き鳥の制約検証、設定更新、複製、およびルール連動判定を担う。
 */
export class ScoringRule {
  /** @type {string} */
  #id;
  /** @type {string} */
  #name;
  /** @type {boolean} */
  #isPreset;
  /** @type {RawScore} */
  #startPoints;
  /** @type {RawScore} */
  #returnPoints;
  /** @type {PointValue[]} */
  #uma;
  /** @type {number} */
  #roundingUnit;
  /** @type {'none'|'goshya'|'round'|'floor'|'ceil'} */
  #roundingMethod;
  /** @type {'split'|'seat'} */
  #tieRule;
  /** @type {boolean} */
  #tobiEnabled;
  /** @type {PointValue} */
  #tobiBonus;
  /** @type {boolean} */
  #hakoshita;
  /** @type {boolean} */
  #yakitoriEnabled;
  /** @type {PointValue} */
  #yakitoriPenalty;
  /** @type {'top'|'split'} */
  #yakitoriMode;

  /**
   * 計算ルールの全設定値を検証して計算ルールオブジェクトを生成する。
   * 持ち点・返し点の1000点単位制約、ウマ降順かつ合計0制約、端数・同点・焼き鳥の区分値制約を検証する。
   * @param {{
   *   id: string,
   *   name: string,
   *   isPreset?: boolean,
   *   startPoints: number|RawScore,
   *   returnPoints: number|RawScore,
   *   uma: Array<number|PointValue>,
   *   roundingUnit: number,
   *   roundingMethod: 'none'|'goshya'|'round'|'floor'|'ceil',
   *   tieRule: 'split'|'seat',
   *   tobiEnabled: boolean,
   *   tobiBonus: number|PointValue,
   *   hakoshita: boolean,
   *   yakitoriEnabled: boolean,
   *   yakitoriPenalty: number|PointValue,
   *   yakitoriMode: 'top'|'split'
   * }} params 計算ルール定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('計算ルール定義オブジェクトが必須である');
    }
    const {
      id,
      name,
      isPreset = false,
      startPoints,
      returnPoints,
      uma,
      roundingUnit,
      roundingMethod,
      tieRule,
      tobiEnabled,
      tobiBonus,
      hakoshita,
      yakitoriEnabled,
      yakitoriPenalty,
      yakitoriMode,
    } = params;

    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new Error('計算ルールIDは非空文字列である必要がある');
    }
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new Error('計算ルール名は必須である');
    }
    if (typeof isPreset !== 'boolean') {
      throw new Error('プリセット区分は真偽値である必要がある');
    }

    const startScore = startPoints instanceof RawScore ? startPoints : new RawScore(startPoints);
    const returnScore = returnPoints instanceof RawScore ? returnPoints : new RawScore(returnPoints);
    if (startScore.value() <= 0 || startScore.value() % 1000 !== 0) {
      throw new Error(`持ち点は1000点単位の正の整数である必要がある: ${startScore.value()}`);
    }
    if (returnScore.value() <= 0 || returnScore.value() % 1000 !== 0) {
      throw new Error(`返し点は1000点単位の正の整数である必要がある: ${returnScore.value()}`);
    }
    if (returnScore.value() < startScore.value()) {
      throw new Error(
        `返し点は持ち点以上である必要がある: 持ち点=${startScore.value()}, 返し点=${returnScore.value()}`
      );
    }

    if (!Array.isArray(uma) || uma.length !== 4) {
      throw new Error('ウマは4順位分の配列である必要がある');
    }
    const umaPoints = uma.map((value) => (value instanceof PointValue ? value : new PointValue(value)));
    if (
      umaPoints[0].compareTo(umaPoints[1]) < 0 ||
      umaPoints[1].compareTo(umaPoints[2]) < 0 ||
      umaPoints[2].compareTo(umaPoints[3]) < 0
    ) {
      throw new Error('ウマは1位 >= 2位 >= 3位 >= 4位の順である必要がある');
    }
    const umaSum = umaPoints.reduce((acc, p) => acc.add(p), new PointValue(0));
    if (!umaSum.isZero()) {
      throw new Error(`ウマの4順位合計は0である必要がある: 合計=${umaSum.value()}`);
    }

    // 端数対象位・丸め方式の区分検証を RawScore.round 1箇所へ委譲する
    new RawScore(0).round(roundingUnit, roundingMethod);

    if (tieRule !== 'split' && tieRule !== 'seat') {
      throw new Error(`未定義の同点処理区分である: ${String(tieRule)}`);
    }
    if (typeof tobiEnabled !== 'boolean') {
      throw new Error('トビ設定は真偽値である必要がある');
    }
    const tobiBonusPoint = tobiBonus instanceof PointValue ? tobiBonus : new PointValue(tobiBonus);
    if (tobiBonusPoint.isNegative()) {
      throw new Error(`トビ賞ptは0以上である必要がある: ${tobiBonusPoint.value()}`);
    }
    if (typeof hakoshita !== 'boolean') {
      throw new Error('箱下清算設定は真偽値である必要がある');
    }
    if (typeof yakitoriEnabled !== 'boolean') {
      throw new Error('焼き鳥設定は真偽値である必要がある');
    }
    const yakitoriPenaltyPoint =
      yakitoriPenalty instanceof PointValue ? yakitoriPenalty : new PointValue(yakitoriPenalty);
    if (yakitoriPenaltyPoint.isNegative()) {
      throw new Error(`焼き鳥ペナルティptは0以上である必要がある: ${yakitoriPenaltyPoint.value()}`);
    }
    if (yakitoriMode !== 'top' && yakitoriMode !== 'split') {
      throw new Error(`未定義の焼き鳥分配方式である: ${String(yakitoriMode)}`);
    }

    this.#id = id.trim();
    this.#name = name.trim();
    this.#isPreset = isPreset;
    this.#startPoints = startScore;
    this.#returnPoints = returnScore;
    this.#uma = umaPoints;
    this.#roundingUnit = roundingUnit;
    this.#roundingMethod = roundingMethod;
    this.#tieRule = tieRule;
    this.#tobiEnabled = tobiEnabled;
    this.#tobiBonus = tobiBonusPoint;
    this.#hakoshita = hakoshita;
    this.#yakitoriEnabled = yakitoriEnabled;
    this.#yakitoriPenalty = yakitoriPenaltyPoint;
    this.#yakitoriMode = yakitoriMode;
  }

  /**
   * 計算ルール識別子を返す。
   * 対局セッションからの参照キーとして用いる。
   * @returns {string} 計算ルールID
   */
  id() {
    return this.#id;
  }

  /**
   * 計算ルール名を返す。
   * 画面のルール選択欄および台帳一覧表示に用いる。
   * @returns {string} 計算ルール名
   */
  name() {
    return this.#name;
  }

  /**
   * 初期生成のプリセット計算ルール由来かを返す。
   * 既存保存データ・JSON入出力との互換維持に用いる。
   * @returns {boolean} 初期プリセット由来であれば `true`
   */
  isPreset() {
    return this.#isPreset;
  }

  /**
   * 1人あたりの持ち点素点を返す。
   * 4人合計素点の算出やルール切替時の持ち点一致検証に用いる。
   * @returns {RawScore} 持ち点
   */
  startPoints() {
    return this.#startPoints;
  }

  /**
   * 1人あたりの返し点素点を返す。
   * 非1位参加者の素点換算ポイント算出に用いる。
   * @returns {RawScore} 返し点
   */
  returnPoints() {
    return this.#returnPoints;
  }

  /**
   * 4人対局の期待素点合計（持ち点 × 4）を返す。
   * 半荘素点合計一致検証および4人目自動計算に用いる。
   * @returns {RawScore} 4人分の期待素点合計
   */
  expectedTotalScore() {
    return new RawScore(this.#startPoints.value() * 4);
  }

  /**
   * 指定した順位インデックス（0〜3）のウマポイントを返す。
   * 席順優先時の個別ウマ付与に用いる。
   * @param {number} rankIndex 0始まりの順位位置（0:1位〜3:4位）
   * @returns {PointValue} 該当順位のウマポイント
   */
  umaAt(rankIndex) {
    if (!Number.isSafeInteger(rankIndex) || rankIndex < 0 || rankIndex > 3) {
      throw new Error(`順位インデックスは0〜3の整数である必要がある: ${String(rankIndex)}`);
    }
    return this.#uma[rankIndex];
  }

  /**
   * 指定した順位範囲（両端含む）のウマ合計ポイントを返す。
   * 同点折半時の順位枠ウマ均等配分の元合計算出に用いる。
   * @param {number} startIndex 開始順位位置（0〜3）
   * @param {number} endIndex 終了順位位置（0〜3）
   * @returns {PointValue} 範囲内ウマの合計ポイント
   */
  umaSumInRange(startIndex, endIndex) {
    if (
      !Number.isSafeInteger(startIndex) ||
      !Number.isSafeInteger(endIndex) ||
      startIndex < 0 ||
      endIndex > 3 ||
      startIndex > endIndex
    ) {
      throw new Error(`ウマ集計の順位範囲が不正である: ${String(startIndex)}..${String(endIndex)}`);
    }
    let sum = new PointValue(0);
    for (let idx = startIndex; idx <= endIndex; idx += 1) {
      sum = sum.add(this.#uma[idx]);
    }
    return sum;
  }

  /**
   * 端数対象位（100 / 500 / 1000 / 5000 / 10000）を返す。
   * 素点の丸め計算およびルール表示に用いる。
   * @returns {number} 端数対象位
   */
  roundingUnit() {
    return this.#roundingUnit;
  }

  /**
   * 端数丸め方式を返す。
   * 素点の丸め計算およびルール表示に用いる。
   * @returns {'none'|'goshya'|'round'|'floor'|'ceil'} 丸め方式
   */
  roundingMethod() {
    return this.#roundingMethod;
  }

  /**
   * 計算ルールの同点処理区分（`split`: 同点折半 / `seat`: 席順優先）を返す。
   * 半荘の順位決定および同点優先選択欄の表示判定に用いる。
   * @returns {'split'|'seat'} 同点処理区分
   */
  tieRule() {
    return this.#tieRule;
  }

  /**
   * トビ設定の有効有無を返す。
   * トビ判定およびトビ賞・箱下清算の適用判定に用いる。
   * @returns {boolean} トビ有効であれば `true`
   */
  tobiEnabled() {
    return this.#tobiEnabled;
  }

  /**
   * トビ賞ポイントを返す。
   * トビ発生時の飛ばし相手へのポイント移動算出に用いる。
   * @returns {PointValue} トビ賞ポイント
   */
  tobiBonus() {
    return this.#tobiBonus;
  }

  /**
   * 箱下清算の有無を返す。
   * `true` は箱下あり、`false` は箱下なし（0点止め）を表す。
   * @returns {boolean} 箱下ありであれば `true`
   */
  hakoshita() {
    return this.#hakoshita;
  }

  /**
   * 焼き鳥設定の有効有無を返す。
   * 焼き鳥ペナルティの適用判定に用いる。
   * @returns {boolean} 焼き鳥有効であれば `true`
   */
  yakitoriEnabled() {
    return this.#yakitoriEnabled;
  }

  /**
   * 焼き鳥ペナルティポイントを返す。
   * 焼き鳥該当者からの減点額算出に用いる。
   * @returns {PointValue} 焼き鳥ペナルティポイント
   */
  yakitoriPenalty() {
    return this.#yakitoriPenalty;
  }

  /**
   * 焼き鳥分配方式（`top` または `split`）を返す。
   * 焼き鳥ペナルティの配分先決定に用いる。
   * @returns {'top'|'split'} 焼き鳥分配方式
   */
  yakitoriMode() {
    return this.#yakitoriMode;
  }

  /**
   * 半荘入力時に飛ばし相手選択欄を表示すべきかを判定する。
   * トビ設定がOFFのときは入力欄自体を非表示とする業務ルールに従う。
   * @returns {boolean} 表示する場合は `true`
   */
  showsTobiInput() {
    return this.#tobiEnabled;
  }

  /**
   * 半荘入力時に焼き鳥指定欄を表示すべきかを判定する。
   * 焼き鳥設定がOFFのときは入力欄自体を非表示とする業務ルールに従う。
   * @returns {boolean} 表示する場合は `true`
   */
  showsYakitoriInput() {
    return this.#yakitoriEnabled;
  }

  /**
   * 半荘入力時に席順指定欄を表示すべきかを判定する。
   * 同点処理が席順優先かつ同点発生時のみ表示する業務ルールに従う。
   * @param {boolean} hasTie 同点発生有無
   * @returns {boolean} 表示する場合は `true`
   */
  showsSeatOrderInput(hasTie) {
    return this.#tieRule === 'seat' && Boolean(hasTie);
  }

  /**
   * 計算用素点を本ルールの端数対象位と丸め方式で丸めた素点オブジェクトを返す。
   * 端数丸め計算を素点小粒クラスへ委譲する。
   * @param {RawScore} effectiveRawScore 計算用素点
   * @returns {RawScore} 丸め後素点
   */
  roundScore(effectiveRawScore) {
    if (!(effectiveRawScore instanceof RawScore)) {
      throw new Error('丸め対象は RawScore インスタンスである必要がある');
    }
    return effectiveRawScore.round(this.#roundingUnit, this.#roundingMethod);
  }

  /**
   * 丸め後素点と返し点の差分から非1位参加者用の素点換算ポイントを算出する。
   * `(丸め後素点 - 返し点) / 1000` を0.1pt単位の整数演算で誤差なく算出する。
   * @param {RawScore} roundedRawScore 丸め後素点
   * @returns {PointValue} 素点換算ポイント
   */
  toBasePoint(roundedRawScore) {
    if (!(roundedRawScore instanceof RawScore)) {
      throw new Error('換算対象は RawScore インスタンスである必要がある');
    }
    const diffPoints = roundedRawScore.value() - this.#returnPoints.value();
    return new PointValue(diffPoints / 100, { unit: 'tenths' });
  }

  /**
   * 別の計算ルールと持ち点が同一かを判定する。
   * 半荘登録済みセッションでのルール切替可否判定に用いる。
   * @param {ScoringRule} otherRule 比較対象の計算ルール
   * @returns {boolean} 持ち点が一致すれば `true`
   */
  hasSameStartPoints(otherRule) {
    if (!(otherRule instanceof ScoringRule)) {
      throw new Error('比較対象は ScoringRule インスタンスである必要がある');
    }
    return this.#startPoints.equals(otherRule.startPoints());
  }

  /**
   * 別の計算ルールと計算設定（持ち点・返し点・ウマ・端数設定・同点処理・トビ・箱下・焼き鳥）がすべて一致するかを判定する。
   * 対局JSONインポート時の既存計算ルールへの自動紐付け可否判定に用いる（ID・名称・プリセット区分は比較対象外）。
   * @param {ScoringRule} otherRule 比較対象の計算ルール
   * @returns {boolean} 計算設定がすべて一致すれば `true`
   */
  hasSameSettings(otherRule) {
    if (!(otherRule instanceof ScoringRule)) {
      throw new Error('比較対象は ScoringRule インスタンスである必要がある');
    }
    return (
      this.#startPoints.equals(otherRule.startPoints()) &&
      this.#returnPoints.equals(otherRule.returnPoints()) &&
      this.#uma[0].equals(otherRule.umaAt(0)) &&
      this.#uma[1].equals(otherRule.umaAt(1)) &&
      this.#uma[2].equals(otherRule.umaAt(2)) &&
      this.#uma[3].equals(otherRule.umaAt(3)) &&
      this.#roundingUnit === otherRule.roundingUnit() &&
      this.#roundingMethod === otherRule.roundingMethod() &&
      this.#tieRule === otherRule.tieRule() &&
      this.#tobiEnabled === otherRule.tobiEnabled() &&
      this.#tobiBonus.equals(otherRule.tobiBonus()) &&
      this.#hakoshita === otherRule.hakoshita() &&
      this.#yakitoriEnabled === otherRule.yakitoriEnabled() &&
      this.#yakitoriPenalty.equals(otherRule.yakitoriPenalty()) &&
      this.#yakitoriMode === otherRule.yakitoriMode()
    );
  }

  /**
   * 計算ルールの設定値を検証のうえ更新する。
   * 初期生成プリセットを含むすべての計算ルールを対象とし、検証済み新インスタンスの属性で自身を更新する（初期生成区分 `isPreset` は維持する）。
   * @param {{
   *   name: string,
   *   startPoints: number|RawScore,
   *   returnPoints: number|RawScore,
   *   uma: Array<number|PointValue>,
   *   roundingUnit: number,
   *   roundingMethod: 'none'|'goshya'|'round'|'floor'|'ceil',
   *   tieRule: 'split'|'seat',
   *   tobiEnabled: boolean,
   *   tobiBonus: number|PointValue,
   *   hakoshita: boolean,
   *   yakitoriEnabled: boolean,
   *   yakitoriPenalty: number|PointValue,
   *   yakitoriMode: 'top'|'split'
   * }} params 更新パラメータ
   */
  update(params) {
    const validated = new ScoringRule({
      ...params,
      id: this.#id,
      isPreset: this.#isPreset,
    });
    this.#name = validated.name();
    this.#startPoints = validated.startPoints();
    this.#returnPoints = validated.returnPoints();
    this.#uma = [validated.umaAt(0), validated.umaAt(1), validated.umaAt(2), validated.umaAt(3)];
    this.#roundingUnit = validated.roundingUnit();
    this.#roundingMethod = validated.roundingMethod();
    this.#tieRule = validated.tieRule();
    this.#tobiEnabled = validated.tobiEnabled();
    this.#tobiBonus = validated.tobiBonus();
    this.#hakoshita = validated.hakoshita();
    this.#yakitoriEnabled = validated.yakitoriEnabled();
    this.#yakitoriPenalty = validated.yakitoriPenalty();
    this.#yakitoriMode = validated.yakitoriMode();
  }

  /**
   * 本ルールの設定値を複製した新しいカスタム計算ルールを生成する。
   * プリセットルールを含む任意ルールから編集可能なカスタムルールを作成する用途に用いる。
   * @param {string} newId 新規計算ルールID
   * @param {string} [newName] 新規計算ルール名（省略時は末尾に `（複製）` を付与する）
   * @returns {ScoringRule} 複製されたカスタム計算ルール
   */
  duplicate(newId, newName) {
    const resolvedName = newName === undefined ? `${this.#name}（複製）` : newName;
    return new ScoringRule({
      id: newId,
      name: resolvedName,
      isPreset: false,
      startPoints: this.#startPoints,
      returnPoints: this.#returnPoints,
      uma: [this.#uma[0], this.#uma[1], this.#uma[2], this.#uma[3]],
      roundingUnit: this.#roundingUnit,
      roundingMethod: this.#roundingMethod,
      tieRule: this.#tieRule,
      tobiEnabled: this.#tobiEnabled,
      tobiBonus: this.#tobiBonus,
      hakoshita: this.#hakoshita,
      yakitoriEnabled: this.#yakitoriEnabled,
      yakitoriPenalty: this.#yakitoriPenalty,
      yakitoriMode: this.#yakitoriMode,
    });
  }

  /**
   * 焼き鳥設定・飛び賞（トビ・箱下）・同点処理・端数対象位と丸め方式の4項目を画面要約用の1行文字列へ整形して返す。
   * 新規対局モーダルおよび対局設定モーダルでの適用ルール確認表示に用いる。
   * @returns {string} 4項目の要約文字列
   */
  formatAdjustmentSummary() {
    const methodLabels = {
      none: '丸めなし',
      goshya: '五捨六入',
      round: '四捨五入',
      floor: '切り捨て',
      ceil: '切り上げ',
    };
    const methodLabel = methodLabels[this.#roundingMethod];
    if (!methodLabel) {
      throw new Error(`未定義の端数丸め方式である: ${String(this.#roundingMethod)}`);
    }
    const yakiText = this.#yakitoriEnabled
      ? `${this.#yakitoriPenalty.format({ signed: false })}pt`
      : 'なし';
    const tobiText = this.#tobiEnabled
      ? `${this.#tobiBonus.format({ signed: false })}pt${this.#hakoshita ? '' : '・箱下なし'}`
      : 'なし';
    const tieText = this.#tieRule === 'seat' ? '席順優先' : '同点折半';
    const roundingText =
      this.#roundingUnit === 100
        ? '100点まで'
        : `${this.#roundingUnit.toLocaleString('en-US')}点・${methodLabel}`;
    return `焼鳥:${yakiText} / 飛賞:${tobiText} / 同点:${tieText} / ${roundingText}`;
  }

  /**
   * 永続化およびJSON出力用の計算ルールレコードへ変換する。
   * 計算ルール台帳ストアの1レコード構造を返す。
   * @returns {object} 計算ルールレコード
   */
  toRecord() {
    return {
      id: this.#id,
      name: this.#name,
      isPreset: this.#isPreset,
      startPoints: this.#startPoints.value(),
      returnPoints: this.#returnPoints.value(),
      uma: this.#uma.map((u) => u.value()),
      roundingUnit: this.#roundingUnit,
      roundingMethod: this.#roundingMethod,
      tieRule: this.#tieRule,
      tobiEnabled: this.#tobiEnabled,
      tobiBonus: this.#tobiBonus.value(),
      hakoshita: this.#hakoshita,
      yakitoriEnabled: this.#yakitoriEnabled,
      yakitoriPenalty: this.#yakitoriPenalty.value(),
      yakitoriMode: this.#yakitoriMode,
    };
  }
}
