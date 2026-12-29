import { YenAmount } from './YenAmount.js';

/**
 * 対局精算における単一送金精算の1件の送金明細を表す不変結果クラスである。
 * 支払者ID、受取者ID、1円単位の正整数送金額、および精算完了状態を保持し、送金ペア照合・テキスト整形・永続化レコード変換を担う。
 */
export class TransferItem {
  /** @type {string} */
  #fromPlayerId;
  /** @type {string} */
  #toPlayerId;
  /** @type {YenAmount} */
  #amount;
  /** @type {boolean} */
  #settled;

  /**
   * 送金明細の各項目を検証して送金明細オブジェクトを生成する。
   * 支払者と受取者が異なる非空IDであること、送金額が1円以上の正整数であること、および完了状態が真偽値であることを検証する。
   * @param {{
   *   fromPlayerId: string,
   *   toPlayerId: string,
   *   amount: number|YenAmount,
   *   settled?: boolean
   * }} params 送金明細定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('送金明細定義オブジェクトが必須である');
    }
    const { fromPlayerId, toPlayerId, amount, settled = false } = params;
    if (typeof fromPlayerId !== 'string' || fromPlayerId.trim().length === 0) {
      throw new Error('送金明細の支払者IDは非空文字列である必要がある');
    }
    if (typeof toPlayerId !== 'string' || toPlayerId.trim().length === 0) {
      throw new Error('送金明細の受取者IDは非空文字列である必要がある');
    }
    const normalizedFrom = fromPlayerId.trim();
    const normalizedTo = toPlayerId.trim();
    if (normalizedFrom === normalizedTo) {
      throw new Error(`同一プレイヤー間の送金明細は作成できない: ${normalizedFrom}`);
    }
    const yen =
      amount instanceof YenAmount
        ? new YenAmount(amount.value(), { positive: true, label: '送金額' })
        : new YenAmount(amount, { positive: true, label: '送金額' });
    if (typeof settled !== 'boolean') {
      throw new Error(`精算完了状態は真偽値である必要がある: ${String(settled)}`);
    }

    this.#fromPlayerId = normalizedFrom;
    this.#toPlayerId = normalizedTo;
    this.#amount = yen;
    this.#settled = settled;
    Object.freeze(this);
  }

  /**
   * 支払者プレイヤーIDを返す。
   * 最終精算送金リストの送金元表示および完了状態照合に用いる。
   * @returns {string} 支払者ID
   */
  fromPlayerId() {
    return this.#fromPlayerId;
  }

  /**
   * 受取者プレイヤーIDを返す。
   * 最終精算送金リストの送金先表示および完了状態照合に用いる。
   * @returns {string} 受取者ID
   */
  toPlayerId() {
    return this.#toPlayerId;
  }

  /**
   * 送金額（1円単位の正整数）を返す。
   * 最終精算送金リストの金額参照および金額変化検知に用いる。
   * @returns {number} 送金額（円）
   */
  amount() {
    return this.#amount.value();
  }

  /**
   * 送金額の金額小粒オブジェクトを返す。
   * 3桁カンマ区切り書式整形および金額比較に用いる。
   * @returns {YenAmount} 送金額オブジェクト
   */
  yenAmount() {
    return this.#amount;
  }

  /**
   * 当該送金明細が精算完了済みかを返す。
   * 最終精算送金リストの完了チェック状態表示に用いる。
   * @returns {boolean} 完了済みであれば `true`
   */
  isSettled() {
    return this.#settled;
  }

  /**
   * 支払者・受取者の送金ペア識別キーを返す。
   * 同一セッション内の重複送金ペア検証に用いる。
   * @returns {string} 送金ペア識別キー
   */
  pairKey() {
    return `${this.#fromPlayerId}->${this.#toPlayerId}`;
  }

  /**
   * 別の送金明細と送金ペアおよび送金額が完全一致するかを判定する。
   * スコアや精算条件の更新時に精算完了状態を維持できるかの判定に用いる。
   * @param {TransferItem} other 比較対象の送金明細
   * @returns {boolean} 送金ペアと送金額がともに一致すれば `true`
   */
  matches(other) {
    return (
      other instanceof TransferItem &&
      this.#fromPlayerId === other.fromPlayerId() &&
      this.#toPlayerId === other.toPlayerId() &&
      this.#amount.equals(other.yenAmount())
    );
  }

  /**
   * 精算完了状態を変更した新しい送金明細オブジェクトを返す。
   * 送金明細の完了チェック切替反映に用いる。
   * @param {boolean} settled 新しい精算完了状態
   * @returns {TransferItem} 状態更新後の送金明細
   */
  withSettled(settled) {
    return new TransferItem({
      fromPlayerId: this.#fromPlayerId,
      toPlayerId: this.#toPlayerId,
      amount: this.#amount,
      settled,
    });
  }

  /**
   * 精算コピー用テキストの1行送金明細へ整形して返す。
   * プレイヤー台帳から表示名を解決し、`支払者 → 受取者: 金額円`（完了時は末尾に ` [済]`）形式で出力する。
   * @param {import('./PlayerList.js').PlayerList} playerList プレイヤー台帳
   * @returns {string} 整形済み送金明細行テキスト
   */
  formatLine(playerList) {
    const fromName = playerList.getById(this.#fromPlayerId).name();
    const toName = playerList.getById(this.#toPlayerId).name();
    const statusMark = this.#settled ? ' [済]' : '';
    return `${fromName} → ${toName}: ${this.#amount.format({ withUnit: true })}${statusMark}`;
  }

  /**
   * 永続化およびJSON出力用の送金精算ストアレコードへ変換する。
   * 精算区分を持たない単一送金精算の完了レコード構造を返す。
   * @param {string} sessionId 親対局セッションID
   * @returns {{ sessionId: string, fromPlayerId: string, toPlayerId: string, amount: number }} 送金精算レコード
   */
  toSettledRecord(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('対局セッションIDは非空文字列である必要がある');
    }
    return {
      sessionId: sessionId.trim(),
      fromPlayerId: this.#fromPlayerId,
      toPlayerId: this.#toPlayerId,
      amount: this.#amount.value(),
    };
  }
}
