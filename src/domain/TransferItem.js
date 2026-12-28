import { YenAmount } from './YenAmount.js';

/**
 * 対局精算における1件の送金明細を表す結果クラスである。
 * 支払者ID、受取者ID、1円単位の正整数送金額、および精算完了状態を保持し、同一送金照合とテキスト整形を担う。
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
   * 支払者と受取者が異なる非空IDであること、送金額が正の整数円であること、および完了状態が真偽値であることを検証する。
   * @param {{ fromPlayerId: string, toPlayerId: string, amount: number|YenAmount, settled?: boolean }} params 送金明細定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('送金明細定義オブジェクトが必須である');
    }
    const { fromPlayerId, toPlayerId, amount, settled = false } = params;
    if (typeof fromPlayerId !== 'string' || fromPlayerId.trim().length === 0) {
      throw new Error('送金明細の支払者IDは非空文字列である必要がある');
    }
    if (typeof toPlayerId !== 'string' || toPlayerId.trim().length === 0) {
      throw new Error('送金明細の受取者IDは非空文字列である必要がある');
    }
    if (fromPlayerId.trim() === toPlayerId.trim()) {
      throw new Error(`同一プレイヤー間の送金明細は作成できない: ${fromPlayerId}`);
    }
    const yen =
      amount instanceof YenAmount
        ? new YenAmount(amount.value(), { positive: true, label: '送金額' })
        : new YenAmount(amount, { positive: true, label: '送金額' });
    if (typeof settled !== 'boolean') {
      throw new Error(`精算完了状態は真偽値である必要がある: ${String(settled)}`);
    }

    this.#fromPlayerId = fromPlayerId.trim();
    this.#toPlayerId = toPlayerId.trim();
    this.#amount = yen;
    this.#settled = settled;
    Object.freeze(this);
  }

  /**
   * 支払者プレイヤーIDを返す。
   * 送金元の表示および完了状態照合に用いる。
   * @returns {string} 支払者ID
   */
  fromPlayerId() {
    return this.#fromPlayerId;
  }

  /**
   * 受取者プレイヤーIDを返す。
   * 送金先の表示および完了状態照合に用いる。
   * @returns {string} 受取者ID
   */
  toPlayerId() {
    return this.#toPlayerId;
  }

  /**
   * 送金額（1円単位の正整数）を返す。
   * 精算リスト表示および金額変化検知に用いる。
   * @returns {number} 送金額（円）
   */
  amount() {
    return this.#amount.value();
  }

  /**
   * 送金額の金額小粒オブジェクトを返す。
   * 書式整形および金額演算の連携に用いる。
   * @returns {YenAmount} 送金額オブジェクト
   */
  yenAmount() {
    return this.#amount;
  }

  /**
   * 当該送金明細が精算完了済みかを返す。
   * 送金リストの完了チェック表示に用いる。
   * @returns {boolean} 完了済みであれば `true`
   */
  isSettled() {
    return this.#settled;
  }

  /**
   * 支払者と受取者のペア識別キーを返す。
   * 送金ペア単位の照合に用いる。
   * @returns {string} ペア識別キー
   */
  pairKey() {
    return `${this.#fromPlayerId}->${this.#toPlayerId}`;
  }

  /**
   * 別の送金明細と送金ペアおよび送金額が完全一致するかを判定する。
   * 条件変更時の精算完了状態保持可否判定に用いる。
   * @param {TransferItem} other 比較対象の送金明細
   * @returns {boolean} ペアと金額が一致すれば `true`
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
   * 完了チェックのトグル反映に用いる。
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
   * 共有・コピー用の1行送金テキストへ整形する。
   * プレイヤー台帳から表示名を解決し、`支払者 → 受取者: 金額円` 形式で返す。
   * @param {import('./PlayerList.js').PlayerList} playerList プレイヤー台帳
   * @returns {string} 整形済み送金行テキスト
   */
  formatLine(playerList) {
    const fromName = playerList.getById(this.#fromPlayerId).name();
    const toName = playerList.getById(this.#toPlayerId).name();
    const statusMark = this.#settled ? ' [済]' : '';
    return `${fromName} → ${toName}: ${this.#amount.format({ withUnit: true })}${statusMark}`;
  }

  /**
   * 永続化およびJSON出力用の送金精算ストアレコードへ変換する。
   * 精算完了済み明細の保存に用いる。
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
