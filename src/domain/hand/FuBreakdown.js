/**
 * 1通りの和了形解釈における符計算の内訳と切り上げ後符数を保持する不変結果クラスである。
 * 副底・和了符・面子符・雀頭符・待ち符の合算整合性と20符未満の異常検知を担う（RULE-00100-025）。
 */
export class FuBreakdown {
  /** @type {number} */
  #baseFu;
  /** @type {number} */
  #winFu;
  /** @type {number} */
  #meldFu;
  /** @type {number} */
  #pairFu;
  /** @type {number} */
  #waitFu;
  /** @type {number} */
  #rawTotalFu;
  /** @type {number} */
  #roundedFu;
  /** @type {boolean} */
  #isFixedSpecial;

  /**
   * 符計算内訳を検証して生成する。
   * 算出符数が20符未満となる場合や非整数指定は計算整合性エラーを送出して停止する。
   * @param {{
   *   baseFu: number,
   *   winFu: number,
   *   meldFu: number,
   *   pairFu: number,
   *   waitFu: number,
   *   rawTotalFu: number,
   *   roundedFu: number,
   *   isFixedSpecial: boolean
   * }} params 符内訳パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('符内訳パラメータはオブジェクトである必要がある');
    }
    const {
      baseFu,
      winFu,
      meldFu,
      pairFu,
      waitFu,
      rawTotalFu,
      roundedFu,
      isFixedSpecial,
    } = params;

    for (const [label, val] of [
      ['baseFu', baseFu],
      ['winFu', winFu],
      ['meldFu', meldFu],
      ['pairFu', pairFu],
      ['waitFu', waitFu],
      ['rawTotalFu', rawTotalFu],
      ['roundedFu', roundedFu],
    ]) {
      if (!Number.isSafeInteger(val) || val < 0) {
        throw new Error(`${label} は0以上の整数である必要がある: ${String(val)}`);
      }
    }
    if (typeof isFixedSpecial !== 'boolean') {
      throw new Error(`isFixedSpecial は真偽値である必要がある: ${String(isFixedSpecial)}`);
    }
    if (roundedFu < 20) {
      throw new Error(`算出符数が20符未満である: ${roundedFu}`);
    }
    if (baseFu + winFu + meldFu + pairFu + waitFu !== rawTotalFu) {
      throw new Error(`符内訳の合計と rawTotalFu が一致しない: ${rawTotalFu}`);
    }

    this.#baseFu = baseFu;
    this.#winFu = winFu;
    this.#meldFu = meldFu;
    this.#pairFu = pairFu;
    this.#waitFu = waitFu;
    this.#rawTotalFu = rawTotalFu;
    this.#roundedFu = roundedFu;
    this.#isFixedSpecial = isFixedSpecial;
    Object.freeze(this);
  }

  /**
   * 副底または七対子固定の基本符を返す。
   * @returns {number} 基本符
   */
  baseFu() {
    return this.#baseFu;
  }

  /**
   * 和了符（門前ロン10符・ツモ2符・平和ツモ0符）を返す。
   * @returns {number} 和了符
   */
  winFu() {
    return this.#winFu;
  }

  /**
   * 面子符の合計を返す。
   * @returns {number} 面子符合計
   */
  meldFu() {
    return this.#meldFu;
  }

  /**
   * 雀頭符を返す。
   * @returns {number} 雀頭符
   */
  pairFu() {
    return this.#pairFu;
  }

  /**
   * 待ち符（単騎・嵌張・辺張2符、両面・双碰0符）を返す。
   * @returns {number} 待ち符
   */
  waitFu() {
    return this.#waitFu;
  }

  /**
   * 切り上げ前の合算符数を返す。
   * @returns {number} 切り上げ前符数
   */
  rawTotalFu() {
    return this.#rawTotalFu;
  }

  /**
   * 最終符数（10符単位切り上げ後、または七対子25符・平和ツモ20符・喰い平和形30符）を返す。
   * @returns {number} 確定符数
   */
  roundedFu() {
    return this.#roundedFu;
  }

  /**
   * 例外形（七対子25符固定・平和ツモ20符固定・喰い平和形30符切り上げ）が適用されたかを返す。
   * @returns {boolean} 例外適用時は `true`
   */
  isFixedSpecial() {
    return this.#isFixedSpecial;
  }
}
