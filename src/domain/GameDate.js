/**
 * 対局日やバックアップ出力基準日を表す小粒クラスである。
 * `YYYY-MM-DD` 文字列または `Date` の実在日付検証、ISO書式出力、日付比較、およびバックアップファイル名生成を担う。
 */
export class GameDate {
  /** @type {string} */
  #isoString;

  /**
   * `YYYY-MM-DD` 形式の文字列、`Date` インスタンス、または `GameDate` インスタンスから日付オブジェクトを生成する。
   * 未指定、存在しない日付、または書式不正の値が渡された場合は入力検証エラーを送出する。
   * @param {string|Date|GameDate} value 日付表現
   */
  constructor(value) {
    let year;
    let month;
    let day;

    if (value instanceof GameDate) {
      const parts = value.toIsoString().split('-').map(Number);
      [year, month, day] = parts;
    } else if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) {
        throw new Error('無効な Date インスタンスである');
      }
      year = value.getFullYear();
      month = value.getMonth() + 1;
      day = value.getDate();
    } else if (typeof value === 'string') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error(`日付は YYYY-MM-DD 形式である必要がある: ${value}`);
      }
      const parts = value.split('-').map(Number);
      [year, month, day] = parts;
      const checkDate = new Date(year, month - 1, day);
      if (
        checkDate.getFullYear() !== year ||
        checkDate.getMonth() !== month - 1 ||
        checkDate.getDate() !== day
      ) {
        throw new Error(`実在する日付ではない: ${value}`);
      }
    } else {
      throw new Error(`日付の入力形式が不正である: ${String(value)}`);
    }

    this.#isoString = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    Object.freeze(this);
  }

  /**
   * `YYYY-MM-DD` 形式のISO日付文字列を返す。
   * 永続化・JSON出力・画面表示の標準日付表現として用いる。
   * @returns {string} `YYYY-MM-DD` 文字列
   */
  toIsoString() {
    return this.#isoString;
  }

  /**
   * 当該日付に基づくJSONバックアップファイル名（`janbo-auto-backup-YYYY-MM-DD.json`）を返す。
   * ローカル保存データのエクスポート出力ファイル名に用いる。
   * @returns {string} バックアップファイル名
   */
  toBackupFileName() {
    return `janbo-auto-backup-${this.#isoString}.json`;
  }

  /**
   * 別の日付オブジェクトと時系列で大小比較する。
   * 自身が前であれば負数、同日であれば `0`、後であれば正数を返す。
   * @param {GameDate} other 比較対象の日付オブジェクト
   * @returns {number} 比較結果
   */
  compareTo(other) {
    if (!(other instanceof GameDate)) {
      throw new Error('比較対象は GameDate インスタンスである必要がある');
    }
    return this.#isoString.localeCompare(other.toIsoString());
  }

  /**
   * 別の日付オブジェクトと同日かを判定する。
   * 日付一致検証に用いる。
   * @param {GameDate} other 比較対象の日付オブジェクト
   * @returns {boolean} 同日であれば `true`
   */
  equals(other) {
    return other instanceof GameDate && this.#isoString === other.toIsoString();
  }
}
