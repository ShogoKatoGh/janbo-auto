/**
 * HTML テキストおよび属性値への安全な埋め込み用に特殊文字をエスケープして保持する不変小粒クラス。
 */
export class HtmlEscapedText {
  private readonly raw: string;

  /**
   * エスケープ対象の生文字列を受け取り不変オブジェクトを生成する。
   *
   * @param raw エスケープ対象の生文字列
   */
  constructor(raw: string) {
    this.raw = raw;
  }

  /**
   * HTML 特殊文字（& < > " '）を文字参照へ変換した安全な文字列を返す。
   *
   * @returns HTML エスケープ済み文字列
   */
  toString(): string {
    return this.raw
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }
}
