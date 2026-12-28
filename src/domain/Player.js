/**
 * プレイヤー台帳の1件を表す物クラスである。
 * プレイヤー識別子、前後空白除去後1〜16文字の名称、およびグラフ描画用6色パレット識別色番号0〜5を保持・検証する。
 */
export class Player {
  /** @type {string} */
  #id;
  /** @type {string} */
  #name;
  /** @type {number} */
  #colorIdx;

  /**
   * プレイヤー情報を検証してプレイヤーオブジェクトを生成する。
   * 識別子の非空性、名称の前後空白除去後1〜16文字制約、および識別色番号0〜5の整数制約を検証する。
   * @param {{ id: string, name: string, colorIdx: number }} params プレイヤー定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('プレイヤー定義オブジェクトが必須である');
    }
    const { id, name, colorIdx } = params;
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new Error('プレイヤーIDは非空文字列である必要がある');
    }
    if (typeof name !== 'string') {
      throw new Error('プレイヤー名は文字列である必要がある');
    }
    const trimmed = name.trim();
    const charLength = Array.from(trimmed).length;
    if (charLength < 1 || charLength > 16) {
      throw new Error(`プレイヤー名は1文字以上16文字以下である必要がある: ${trimmed}`);
    }
    if (typeof colorIdx !== 'number' || !Number.isSafeInteger(colorIdx) || colorIdx < 0 || colorIdx > 5) {
      throw new Error(`グラフ識別色番号は0〜5の整数である必要がある: ${String(colorIdx)}`);
    }
    this.#id = id.trim();
    this.#name = trimmed;
    this.#colorIdx = colorIdx;
  }

  /**
   * プレイヤー識別子を返す。
   * セッション参加者や半荘明細からの参照キーとして用いる。
   * @returns {string} プレイヤーID
   */
  id() {
    return this.#id;
  }

  /**
   * プレイヤー名を返す。
   * スコア帳見出し、精算テキスト、および累計成績ランキングの表示に用いる。
   * @returns {string} プレイヤー名
   */
  name() {
    return this.#name;
  }

  /**
   * グラフ描画用6色パレットの識別色番号（0〜5）を返す。
   * 累計ポイント推移グラフの折れ線・凡例ピルおよびメンバー選択色識別に用いる。
   * @returns {number} 識別色番号
   */
  colorIdx() {
    return this.#colorIdx;
  }

  /**
   * プレイヤー名を変更する。
   * 前後空白を除去した上で1文字以上16文字以下の制約を検証して更新する。
   * @param {string} newName 新しいプレイヤー名
   */
  rename(newName) {
    if (typeof newName !== 'string') {
      throw new Error('プレイヤー名は文字列である必要がある');
    }
    const trimmed = newName.trim();
    const charLength = Array.from(trimmed).length;
    if (charLength < 1 || charLength > 16) {
      throw new Error(`プレイヤー名は1文字以上16文字以下である必要がある: ${trimmed}`);
    }
    this.#name = trimmed;
  }

  /**
   * グラフ描画用の識別色番号を変更する。
   * 0〜5の整数であることを検証して更新する。
   * @param {number} newColorIdx 新しい識別色番号（0〜5）
   */
  changeColor(newColorIdx) {
    if (
      typeof newColorIdx !== 'number' ||
      !Number.isSafeInteger(newColorIdx) ||
      newColorIdx < 0 ||
      newColorIdx > 5
    ) {
      throw new Error(`グラフ識別色番号は0〜5の整数である必要がある: ${String(newColorIdx)}`);
    }
    this.#colorIdx = newColorIdx;
  }

  /**
   * 指定された名称が前後空白除去後に自身のプレイヤー名と一致するかを判定する。
   * 台帳内の同名重複チェックに用いる。
   * @param {string} candidateName 判定対象のプレイヤー名
   * @returns {boolean} 同名であれば `true`
   */
  hasSameName(candidateName) {
    return typeof candidateName === 'string' && this.#name === candidateName.trim();
  }

  /**
   * 永続化およびJSON出力用のプレーンレコードへ変換する。
   * プレイヤー台帳ストアの1レコード構造を返す。
   * @returns {{ id: string, name: string, colorIdx: number }} プレイヤーレコード
   */
  toRecord() {
    return {
      id: this.#id,
      name: this.#name,
      colorIdx: this.#colorIdx,
    };
  }
}
