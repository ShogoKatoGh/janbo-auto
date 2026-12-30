import { PointAmount } from './PointAmount.js';

/**
 * 対局集計における単一のポイント移動リストの1件の移動明細を表す不変結果クラスである。
 * 移動元ID、移動先ID、1P単位の正整数移動ポイント、および移動完了状態を保持し、移動ペア照合・テキスト整形・永続化レコード変換を担う。
 */
export class TransferItem {
  /** @type {string} */
  #fromPlayerId;
  /** @type {string} */
  #toPlayerId;
  /** @type {PointAmount} */
  #amount;
  /** @type {boolean} */
  #settled;

  /**
   * 移動明細の各項目を検証して移動明細オブジェクトを生成する。
   * 移動元と移動先が異なる非空IDであること、移動ポイントが1P以上の正整数であること、および完了状態が真偽値であることを検証する。
   * @param {{
   *   fromPlayerId: string,
   *   toPlayerId: string,
   *   amount: number|PointAmount,
   *   settled?: boolean
   * }} params 移動明細定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('移動明細定義オブジェクトが必須である');
    }
    const { fromPlayerId, toPlayerId, amount, settled = false } = params;
    if (typeof fromPlayerId !== 'string' || fromPlayerId.trim().length === 0) {
      throw new Error('移動明細の移動元IDは非空文字列である必要がある');
    }
    if (typeof toPlayerId !== 'string' || toPlayerId.trim().length === 0) {
      throw new Error('移動明細の移動先IDは非空文字列である必要がある');
    }
    const normalizedFrom = fromPlayerId.trim();
    const normalizedTo = toPlayerId.trim();
    if (normalizedFrom === normalizedTo) {
      throw new Error(`同一プレイヤー間の移動明細は作成できない: ${normalizedFrom}`);
    }
    const pointAmount =
      amount instanceof PointAmount
        ? new PointAmount(amount.value(), { positive: true, label: '移動ポイント' })
        : new PointAmount(amount, { positive: true, label: '移動ポイント' });
    if (typeof settled !== 'boolean') {
      throw new Error(`移動完了状態は真偽値である必要がある: ${String(settled)}`);
    }

    this.#fromPlayerId = normalizedFrom;
    this.#toPlayerId = normalizedTo;
    this.#amount = pointAmount;
    this.#settled = settled;
    Object.freeze(this);
  }

  /**
   * 移動元プレイヤーIDを返す。
   * ポイント移動リストの移動元表示および完了状態照合に用いる。
   * @returns {string} 移動元ID
   */
  fromPlayerId() {
    return this.#fromPlayerId;
  }

  /**
   * 移動先プレイヤーIDを返す。
   * ポイント移動リストの移動先表示および完了状態照合に用いる。
   * @returns {string} 移動先ID
   */
  toPlayerId() {
    return this.#toPlayerId;
  }

  /**
   * 移動ポイント（1P単位の正整数）を返す。
   * ポイント移動リストのポイント参照および移動ポイント変化検知に用いる。
   * @returns {number} 移動ポイント（P）
   */
  amount() {
    return this.#amount.value();
  }

  /**
   * 移動ポイントのポイント量小粒オブジェクトを返す。
   * 3桁カンマ区切り書式整形およびポイント量比較に用いる。
   * @returns {PointAmount} 移動ポイントオブジェクト
   */
  pointAmount() {
    return this.#amount;
  }

  /**
   * 当該移動明細が完了済みかを返す。
   * ポイント移動リストの完了チェック状態表示に用いる。
   * @returns {boolean} 完了済みであれば `true`
   */
  isSettled() {
    return this.#settled;
  }

  /**
   * 移動元・移動先の移動ペア識別キーを返す。
   * 同一セッション内の重複移動ペア検証に用いる。
   * @returns {string} 移動ペア識別キー
   */
  pairKey() {
    return `${this.#fromPlayerId}->${this.#toPlayerId}`;
  }

  /**
   * 別の移動明細と移動ペアおよび移動ポイントが完全一致するかを判定する。
   * スコアや集計条件の更新時に移動完了状態を維持できるかの判定に用いる。
   * @param {TransferItem} other 比較対象の移動明細
   * @returns {boolean} 移動ペアと移動ポイントがともに一致すれば `true`
   */
  matches(other) {
    return (
      other instanceof TransferItem &&
      this.#fromPlayerId === other.fromPlayerId() &&
      this.#toPlayerId === other.toPlayerId() &&
      this.#amount.equals(other.pointAmount())
    );
  }

  /**
   * 移動完了状態を変更した新しい移動明細オブジェクトを返す。
   * 移動明細の完了チェック切替反映に用いる。
   * @param {boolean} settled 新しい移動完了状態
   * @returns {TransferItem} 状態更新後の移動明細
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
   * 集計コピー用テキストの1行移動明細へ整形して返す。
   * プレイヤー台帳から表示名を解決し、`移動元 → 移動先: ポイントP`（完了時は末尾に ` [済]`）形式で出力する。
   * @param {import('./PlayerList.js').PlayerList} playerList プレイヤー台帳
   * @returns {string} 整形済み移動明細行テキスト
   */
  formatLine(playerList) {
    const fromName = playerList.getById(this.#fromPlayerId).name();
    const toName = playerList.getById(this.#toPlayerId).name();
    const statusMark = this.#settled ? ' [済]' : '';
    return `${fromName} → ${toName}: ${this.#amount.format({ withUnit: true })}${statusMark}`;
  }

  /**
   * 永続化およびJSON出力用のポイント移動完了ストアレコードへ変換する。
   * 区分を持たない単一ポイント移動の完了レコード構造を返す。
   * @param {string} sessionId 親対局セッションID
   * @returns {{ sessionId: string, fromPlayerId: string, toPlayerId: string, amount: number }} ポイント移動完了レコード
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
