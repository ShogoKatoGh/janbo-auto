import { AppliedYakuList } from './AppliedYakuList.js';
import { FuBreakdown } from './FuBreakdown.js';
import { HandDecomposition } from './HandDecomposition.js';
import { HandLocalRule } from './HandLocalRule.js';
import { WinCondition } from './WinCondition.js';

/**
 * 高点法比較および最終出力に用いる1解釈分の和了点算出結果を表す不変結果クラスである。
 * 基本点・満貫区分・100点未満切り上げ支払点・本場・供託加算、および高点法優劣比較を担う（RULE-00100-026）。
 */
export class HandScoreResult {
  /** @type {HandDecomposition} */
  #decomposition;
  /** @type {AppliedYakuList} */
  #yakuList;
  /** @type {FuBreakdown|null} */
  #fuBreakdown;
  /** @type {number} */
  #hanTotal;
  /** @type {number} */
  #yakumanMultiplier;
  /** @type {string|null} */
  #tierLabel;
  /** @type {number} */
  #basePoints;
  /** @type {number|null} */
  #ronPayment;
  /** @type {number|null} */
  #tsumoDealerPayment;
  /** @type {number|null} */
  #tsumoNonDealerPayment;
  /** @type {number} */
  #paymentWithoutBonuses;
  /** @type {number} */
  #honbaBonusPerPayer;
  /** @type {number} */
  #kyotakuBonus;
  /** @type {number} */
  #totalReceivedPoints;

  /**
   * 確定した解釈・成立役一覧・符内訳・対局条件・ローカルルールから和了点算出結果を生成する。
   * 役なし、0点以下、または100点単位不一致となる異常時は整合性エラーを送出して停止する（RULE-00100-026）。
   * @param {{
   *   decomposition: HandDecomposition,
   *   yakuList: AppliedYakuList,
   *   fuBreakdown: FuBreakdown|null,
   *   condition: WinCondition,
   *   localRule: HandLocalRule
   * }} params 算出元パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('和了点算出パラメータはオブジェクトである必要がある');
    }
    const { decomposition, yakuList, fuBreakdown, condition, localRule } = params;
    if (!(decomposition instanceof HandDecomposition)) {
      throw new Error('decomposition は HandDecomposition である必要がある');
    }
    if (!(yakuList instanceof AppliedYakuList)) {
      throw new Error('yakuList は AppliedYakuList である必要がある');
    }
    if (!yakuList.hasValidYaku()) {
      throw new Error('有効な成立役がないため和了点を算出できない');
    }
    if (!(condition instanceof WinCondition)) {
      throw new Error('condition は WinCondition である必要がある');
    }
    if (!(localRule instanceof HandLocalRule)) {
      throw new Error('localRule は HandLocalRule である必要がある');
    }

    const yakumanMultiplier = yakuList.nativeYakumanMultiplier();
    const hanTotal = yakuList.totalHan();
    /** @type {string|null} */
    let tierLabel = null;
    let basePoints = 0;
    /** @type {FuBreakdown|null} */
    let resolvedFuBreakdown = null;

    if (yakumanMultiplier > 0) {
      basePoints = 8000 * yakumanMultiplier;
      tierLabel = yakumanMultiplier === 1 ? '役満' : `${yakumanMultiplier}倍役満`;
      resolvedFuBreakdown = null;
    } else {
      if (!(fuBreakdown instanceof FuBreakdown)) {
        throw new Error('通常和了には FuBreakdown が必須である');
      }
      resolvedFuBreakdown = fuBreakdown;
      const fu = fuBreakdown.roundedFu();
      if (hanTotal >= 13) {
        tierLabel = '数え役満';
        basePoints = 8000;
      } else if (hanTotal >= 11) {
        tierLabel = '三倍満';
        basePoints = 6000;
      } else if (hanTotal >= 8) {
        tierLabel = '倍満';
        basePoints = 4000;
      } else if (hanTotal >= 6) {
        tierLabel = '跳満';
        basePoints = 3000;
      } else {
        const rawBase = fu * Math.pow(2, hanTotal + 2);
        if (hanTotal >= 5 || rawBase >= 2000 || localRule.isKiriageManganHand(hanTotal, fu)) {
          tierLabel = '満貫';
          basePoints = 2000;
        } else {
          tierLabel = null;
          basePoints = rawBase;
        }
      }
    }

    const roundUp100 = (value) => Math.ceil(value / 100) * 100;
    /** @type {number|null} */
    let ronPayment = null;
    /** @type {number|null} */
    let tsumoDealerPayment = null;
    /** @type {number|null} */
    let tsumoNonDealerPayment = null;
    let paymentWithoutBonuses = 0;
    let honbaBonusPerPayer = 0;
    const kyotakuBonus = condition.kyotakuCount() * 1000;
    let totalReceivedPoints = 0;

    if (condition.isRon()) {
      ronPayment = roundUp100(basePoints * (condition.isDealer() ? 6 : 4));
      paymentWithoutBonuses = ronPayment;
      honbaBonusPerPayer = condition.honbaCount() * 300;
      totalReceivedPoints = ronPayment + honbaBonusPerPayer + kyotakuBonus;
    } else if (condition.isDealer()) {
      tsumoNonDealerPayment = roundUp100(basePoints * 2);
      paymentWithoutBonuses = tsumoNonDealerPayment * 3;
      honbaBonusPerPayer = condition.honbaCount() * 100;
      totalReceivedPoints = paymentWithoutBonuses + honbaBonusPerPayer * 3 + kyotakuBonus;
    } else {
      tsumoDealerPayment = roundUp100(basePoints * 2);
      tsumoNonDealerPayment = roundUp100(basePoints);
      paymentWithoutBonuses = tsumoDealerPayment + tsumoNonDealerPayment * 2;
      honbaBonusPerPayer = condition.honbaCount() * 100;
      totalReceivedPoints = paymentWithoutBonuses + honbaBonusPerPayer * 3 + kyotakuBonus;
    }

    if (!Number.isSafeInteger(paymentWithoutBonuses) || paymentWithoutBonuses <= 0 || paymentWithoutBonuses % 100 !== 0) {
      throw new Error(`算出支払点の整合性検証に失敗した: ${String(paymentWithoutBonuses)}`);
    }

    this.#decomposition = decomposition;
    this.#yakuList = yakuList;
    this.#fuBreakdown = resolvedFuBreakdown;
    this.#hanTotal = hanTotal;
    this.#yakumanMultiplier = yakumanMultiplier;
    this.#tierLabel = tierLabel;
    this.#basePoints = basePoints;
    this.#ronPayment = ronPayment;
    this.#tsumoDealerPayment = tsumoDealerPayment;
    this.#tsumoNonDealerPayment = tsumoNonDealerPayment;
    this.#paymentWithoutBonuses = paymentWithoutBonuses;
    this.#honbaBonusPerPayer = honbaBonusPerPayer;
    this.#kyotakuBonus = kyotakuBonus;
    this.#totalReceivedPoints = totalReceivedPoints;
    Object.freeze(this);
  }

  /**
   * 採用された和了形解釈を返す。
   * @returns {HandDecomposition} 和了形解釈
   */
  decomposition() {
    return this.#decomposition;
  }

  /**
   * 成立役・ドラ一覧を返す。
   * @returns {AppliedYakuList} 成立役一覧
   */
  yakuList() {
    return this.#yakuList;
  }

  /**
   * 符計算内訳（固有役満成立時は `null`）を返す。
   * @returns {FuBreakdown|null} 符内訳または `null`
   */
  fuBreakdown() {
    return this.#fuBreakdown;
  }

  /**
   * 確定符数（固有役満成立時は `null`）を返す。
   * @returns {number|null} 符数または `null`
   */
  roundedFu() {
    return this.#fuBreakdown === null ? null : this.#fuBreakdown.roundedFu();
  }

  /**
   * 通常役＋ドラの合計飜数（固有役満成立時は `0`）を返す。
   * @returns {number} 合計飜数
   */
  hanTotal() {
    return this.#hanTotal;
  }

  /**
   * 固有役満の複合倍率（固有役満12種成立時のみ `1` 以上、数え役満を含む通常役時は `0`）を返す。
   * @returns {number} 固有役満倍率
   */
  yakumanMultiplier() {
    return this.#yakumanMultiplier;
  }

  /**
   * 満貫区分ラベル（`満貫`〜`数え役満`/`役満`/`2倍役満` 等、満貫未満は `null`）を返す。
   * @returns {string|null} 満貫区分ラベル
   */
  tierLabel() {
    return this.#tierLabel;
  }

  /**
   * 基本点を返す。
   * @returns {number} 基本点
   */
  basePoints() {
    return this.#basePoints;
  }

  /**
   * ロン時の本場・供託を除く放銃者支払点（ツモ時は `null`）を返す。
   * @returns {number|null} ロン支払点
   */
  ronPayment() {
    return this.#ronPayment;
  }

  /**
   * 子ツモ時の親支払点（本場除く、親ツモ・ロン時は `null`）を返す。
   * @returns {number|null} 子ツモ親支払点
   */
  tsumoDealerPayment() {
    return this.#tsumoDealerPayment;
  }

  /**
   * ツモ時の子1人あたり支払点（本場除く、ロン時は `null`）を返す。
   * @returns {number|null} 子支払点
   */
  tsumoNonDealerPayment() {
    return this.#tsumoNonDealerPayment;
  }

  /**
   * 本場・供託を除いた支払合計点（高点法の第1比較基準）を返す。
   * @returns {number} 本場・供託除外の支払合計点
   */
  paymentWithoutBonuses() {
    return this.#paymentWithoutBonuses;
  }

  /**
   * 1支払者あたりの本場加算点（ロンは `本場×300`、ツモは各自 `本場×100`）を返す。
   * @returns {number} 支払者1人あたり本場加算点
   */
  honbaBonusPerPayer() {
    return this.#honbaBonusPerPayer;
  }

  /**
   * 供託立直棒による加算点（`供託×1000`）を返す。
   * @returns {number} 供託加算点
   */
  kyotakuBonus() {
    return this.#kyotakuBonus;
  }

  /**
   * 本場および供託を含めた和了者の総獲得点を返す。
   * @returns {number} 総獲得点
   */
  totalReceivedPoints() {
    return this.#totalReceivedPoints;
  }

  /**
   * 高点法（本場・供託を除く支払合計点最大 → 固有役満成立優先かつ複合役満倍率最大 → 飜数最大 → 符数最大）で他候補より優れているかを判定する（RULE-00100-026）。
   * @param {HandScoreResult} other 比較対象の算出結果
   * @returns {boolean} 自身が優れていれば `true`
   */
  isHigherThan(other) {
    if (!(other instanceof HandScoreResult)) {
      throw new Error('比較対象は HandScoreResult である必要がある');
    }
    if (this.#paymentWithoutBonuses !== other.paymentWithoutBonuses()) {
      return this.#paymentWithoutBonuses > other.paymentWithoutBonuses();
    }
    if (this.#yakumanMultiplier !== other.yakumanMultiplier()) {
      return this.#yakumanMultiplier > other.yakumanMultiplier();
    }
    if (this.#hanTotal !== other.hanTotal()) {
      return this.#hanTotal > other.hanTotal();
    }
    const selfFu = this.roundedFu() ?? 0;
    const otherFu = other.roundedFu() ?? 0;
    return selfFu > otherFu;
  }
}
