import { YakuKind } from './YakuKind.js';

/**
 * 和了形解釈で成立した1件の役またはドラ種別（表ドラ・裏ドラ・赤ドラ）を表す不変結果クラスである。
 * 表示名称・加算飜数・固有役満倍率・ドラ区分を一貫して保持する（RULE-00100-024）。
 */
export class AppliedYaku {
  /** @type {YakuKind|null} */
  #yakuKind;
  /** @type {string} */
  #code;
  /** @type {string} */
  #name;
  /** @type {number} */
  #han;
  /** @type {number} */
  #yakumanMultiplier;
  /** @type {boolean} */
  #isDora;

  /**
   * 成立した役またはドラ1件を生成する。
   * 通常役・固有役満は `yakuKind` を指定し、ドラ項目は `isDora: true`・`yakuKind: null` で指定する。
   * @param {{
   *   yakuKind?: YakuKind|null,
   *   code: string,
   *   name: string,
   *   han: number,
   *   yakumanMultiplier?: number,
   *   isDora?: boolean
   * }} params 成立役パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('成立役パラメータはオブジェクトである必要がある');
    }
    const {
      yakuKind = null,
      code,
      name,
      han,
      yakumanMultiplier = 0,
      isDora = false,
    } = params;

    if (yakuKind !== null && !(yakuKind instanceof YakuKind)) {
      throw new Error('yakuKind は YakuKind または null である必要がある');
    }
    if (typeof code !== 'string' || code.trim().length === 0) {
      throw new Error(`成立役コードは非空文字列である必要がある: ${String(code)}`);
    }
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new Error(`成立役名称は非空文字列である必要がある: ${String(name)}`);
    }
    if (!Number.isSafeInteger(han) || han < 0) {
      throw new Error(`加算飜数は0以上の整数である必要がある: ${String(han)}`);
    }
    if (!Number.isSafeInteger(yakumanMultiplier) || yakumanMultiplier < 0) {
      throw new Error(`役満倍率は0以上の整数である必要がある: ${String(yakumanMultiplier)}`);
    }
    if (typeof isDora !== 'boolean') {
      throw new Error(`isDora は真偽値である必要がある: ${String(isDora)}`);
    }
    if (isDora && yakumanMultiplier > 0) {
      throw new Error('ドラ項目に固有役満倍率は設定できない');
    }

    this.#yakuKind = yakuKind;
    this.#code = code;
    this.#name = name;
    this.#han = han;
    this.#yakumanMultiplier = yakumanMultiplier;
    this.#isDora = isDora;
    Object.freeze(this);
  }

  /**
   * 紐づく役マスタ区分（ドラ項目時は `null`）を返す。
   * @returns {YakuKind|null} 役区分または `null`
   */
  yakuKind() {
    return this.#yakuKind;
  }

  /**
   * 成立役またはドラ種別の識別コードを返す。
   * @returns {string} 識別コード
   */
  code() {
    return this.#code;
  }

  /**
   * 画面表示用の日本語名称を返す。
   * @returns {string} 名称
   */
  name() {
    return this.#name;
  }

  /**
   * 加算飜数（固有役満項目は `0`）を返す。
   * @returns {number} 飜数
   */
  han() {
    return this.#han;
  }

  /**
   * 固有役満倍率（通常役・ドラ項目は `0`）を返す。
   * @returns {number} 固有役満倍率
   */
  yakumanMultiplier() {
    return this.#yakumanMultiplier;
  }

  /**
   * ドラ項目（表ドラ・裏ドラ・赤ドラ）であるかを判定する。
   * @returns {boolean} ドラ項目であれば `true`
   */
  isDora() {
    return this.#isDora;
  }

  /**
   * 固有役満項目であるかを判定する。
   * @returns {boolean} 固有役満項目であれば `true`
   */
  isNativeYakuman() {
    return this.#yakumanMultiplier > 0;
  }
}
