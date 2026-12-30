/**
 * プレイヤー台帳の1件を表す物クラスである。
 * プレイヤー識別子および前後空白除去後1〜16文字の名称を保持・検証する。
 */
export class Player {
  /** @type {string} */
  #id;
  /** @type {string} */
  #name;

  /**
   * プレイヤー情報を検証してプレイヤーオブジェクトを生成する。
   * 識別子の非空性および名称の前後空白除去後1〜16文字制約を検証し、旧形式データに残存する余分な項目は無視する。
   * @param {{ id: string, name: string }} params プレイヤー定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('プレイヤー定義オブジェクトが必須である');
    }
    const { id, name } = params;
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
    this.#id = id.trim();
    this.#name = trimmed;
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
   * スコア帳見出し、集計テキスト、およびメンバー選択の表示に用いる。
   * @returns {string} プレイヤー名
   */
  name() {
    return this.#name;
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
   * @returns {{ id: string, name: string }} プレイヤーレコード
   */
  toRecord() {
    return {
      id: this.#id,
      name: this.#name,
    };
  }
}
