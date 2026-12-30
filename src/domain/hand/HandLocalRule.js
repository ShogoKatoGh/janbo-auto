/**
 * 和了点計算モーダルで切替可能なローカルルール3項目を表す不変小粒クラスである。
 * 一般セット標準の既定値（切り上げ満貫OFF・喰いタンON・連風牌雀頭2符）と設定値検証、および適用判定を担う（RULE-00100-022）。
 */
export class HandLocalRule {
  /** @type {boolean} */
  #kiriageMangan;
  /** @type {boolean} */
  #kuitanEnabled;
  /** @type {2|4} */
  #doubleWindPairFu;

  /**
   * ローカルルール設定3項目を検証してオブジェクトを生成する。
   * 未定義の型・選択肢が渡された場合は既定値へフォールバックせず即例外を送出する。
   * @param {{ kiriageMangan?: boolean, kuitanEnabled?: boolean, doubleWindPairFu?: 2|4 }} [params] ローカルルール設定
   */
  constructor(params = {}) {
    if (params === null || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('ローカルルール設定はオブジェクトである必要がある');
    }
    const {
      kiriageMangan = false,
      kuitanEnabled = true,
      doubleWindPairFu = 2,
    } = params;

    if (typeof kiriageMangan !== 'boolean') {
      throw new Error(`切り上げ満貫設定は真偽値である必要がある: ${String(kiriageMangan)}`);
    }
    if (typeof kuitanEnabled !== 'boolean') {
      throw new Error(`喰いタン設定は真偽値である必要がある: ${String(kuitanEnabled)}`);
    }
    if (doubleWindPairFu !== 2 && doubleWindPairFu !== 4) {
      throw new Error(`連風牌の雀頭符は 2 または 4 である必要がある: ${String(doubleWindPairFu)}`);
    }

    this.#kiriageMangan = kiriageMangan;
    this.#kuitanEnabled = kuitanEnabled;
    this.#doubleWindPairFu = doubleWindPairFu;
    Object.freeze(this);
  }

  /**
   * 切り上げ満貫（30符4飜・60符3飜の満貫扱い）が有効かを返す。
   * @returns {boolean} 有効であれば `true`
   */
  isKiriageMangan() {
    return this.#kiriageMangan;
  }

  /**
   * 喰いタン（副露時の断么九成立）が有効かを返す。
   * @returns {boolean} 有効であれば `true`
   */
  isKuitanEnabled() {
    return this.#kuitanEnabled;
  }

  /**
   * 場風と自風が一致する連風牌雀頭の符数（2符または4符）を返す。
   * @returns {2|4} 連風牌雀頭符
   */
  doubleWindPairFu() {
    return this.#doubleWindPairFu;
  }

  /**
   * 指定された飜数・符数の組が切り上げ満貫の対象であるかを判定する（RULE-00100-026）。
   * @param {number} han 合計飜数
   * @param {number} fu 切り上げ後符数
   * @returns {boolean} 切り上げ満貫に該当すれば `true`
   */
  isKiriageManganHand(han, fu) {
    if (!this.#kiriageMangan) {
      return false;
    }
    return (han === 4 && fu === 30) || (han === 3 && fu === 60);
  }
}
