/**
 * 対局日やバックアップ出力・期間絞り込み基準日を表す小粒クラスである。
 * `YYYY-MM-DD` 文字列または `Date` の実在日付検証、ISO書式・年月書式出力、日付比較、期間5区分の閉区間解決と範囲判定、およびバックアップファイル名生成を担う。
 */
export class GameDate {
  /** @type {number} */
  #year;
  /** @type {number} */
  #month;
  /** @type {number} */
  #day;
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
      const checkDate = new Date(2000, 0, 1);
      checkDate.setFullYear(year, month - 1, day);
      const resolvedIso = `${String(checkDate.getFullYear()).padStart(4, '0')}-${String(checkDate.getMonth() + 1).padStart(2, '0')}-${String(checkDate.getDate()).padStart(2, '0')}`;
      if (resolvedIso !== value) {
        throw new Error(`実在する日付ではない: ${value}`);
      }
    } else {
      throw new Error(`日付の入力形式が不正である: ${String(value)}`);
    }

    this.#year = year;
    this.#month = month;
    this.#day = day;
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
   * `YYYY-MM` 形式の対局年月文字列を返す。
   * 通算成績画面 `00600` における月別集計および複合グラフのグルーピングキーに用いる。
   * @returns {string} `YYYY-MM` 文字列
   */
  toYearMonthString() {
    return `${String(this.#year).padStart(4, '0')}-${String(this.#month).padStart(2, '0')}`;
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
   * 当該対局日とセッションIDに基づく対局JSONファイル名（`janbo-auto-session-YYYY-MM-DD-<安全化セッションID>.json`）を返す。
   * 単一対局セッション単位のJSONエクスポート出力ファイル名に用いる。
   * @param {string} sessionId 対局セッションID
   * @returns {string} 対局JSONファイル名
   */
  toSessionExportFileName(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('対局エクスポートファイル名生成には非空のセッションIDが必須である');
    }
    const sanitizedId = sessionId
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (sanitizedId.length === 0) {
      throw new Error(`対局エクスポートファイル名に使用できるセッションID文字が含まれない: ${sessionId}`);
    }
    return `janbo-auto-session-${this.#isoString}-${sanitizedId}.json`;
  }

  /**
   * 当該対局日とフリー対局セッションIDに基づくフリー対局JSONファイル名（`janbo-auto-free-session-YYYY-MM-DD-<安全化セッションID>.json`）を返す。
   * 単一フリー対局セッション単位のJSONエクスポート出力ファイル名に用いる。
   * @param {string} freeSessionId フリー対局セッションID
   * @returns {string} フリー対局JSONファイル名
   */
  toFreeSessionExportFileName(freeSessionId) {
    if (typeof freeSessionId !== 'string' || freeSessionId.trim().length === 0) {
      throw new Error('フリー対局エクスポートファイル名生成には非空のセッションIDが必須である');
    }
    const sanitizedId = freeSessionId
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (sanitizedId.length === 0) {
      throw new Error(
        `フリー対局エクスポートファイル名に使用できるセッションID文字が含まれない: ${freeSessionId}`
      );
    }
    return `janbo-auto-free-session-${this.#isoString}-${sanitizedId}.json`;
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

  /**
   * 自身を端末ローカル基準日として、指定された期間区分に対応する閉区間の開始日・終了日を解決して返す。
   * `全期間`・`今月`・`先月`・`今年`・`期間指定` の5区分を検証し、`期間指定` での開始日と終了日の逆転や不正日付は入力検証エラーを送出する。
   * @param {{
   *   period?: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate?: string|Date|GameDate|null,
   *   endDate?: string|Date|GameDate|null
   * }} [options] 期間条件オプション
   * @returns {{
   *   period: 'all'|'thisMonth'|'lastMonth'|'thisYear'|'custom',
   *   startDate: GameDate|null,
   *   endDate: GameDate|null,
   *   referenceDate: GameDate
   * }} 解決済みの期間境界
   */
  resolvePeriodRange(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('期間条件オプションはオブジェクトである必要がある');
    }
    const { period = 'all', startDate = null, endDate = null } = options;

    if (period === 'all') {
      return Object.freeze({
        period: 'all',
        startDate: null,
        endDate: null,
        referenceDate: this,
      });
    }

    if (period === 'thisMonth') {
      const firstDay = new Date(2000, 0, 1);
      firstDay.setFullYear(this.#year, this.#month - 1, 1);
      const lastDay = new Date(2000, 0, 1);
      lastDay.setFullYear(this.#year, this.#month, 0);
      return Object.freeze({
        period: 'thisMonth',
        startDate: new GameDate(firstDay),
        endDate: new GameDate(lastDay),
        referenceDate: this,
      });
    }

    if (period === 'lastMonth') {
      const prevYear = this.#month === 1 ? this.#year - 1 : this.#year;
      const prevMonth = this.#month === 1 ? 12 : this.#month - 1;
      if (prevYear < 1) {
        throw new Error(`先月の年が許容範囲外である: ${this.#isoString}`);
      }
      const firstDay = new Date(2000, 0, 1);
      firstDay.setFullYear(prevYear, prevMonth - 1, 1);
      const lastDay = new Date(2000, 0, 1);
      lastDay.setFullYear(prevYear, prevMonth, 0);
      return Object.freeze({
        period: 'lastMonth',
        startDate: new GameDate(firstDay),
        endDate: new GameDate(lastDay),
        referenceDate: this,
      });
    }

    if (period === 'thisYear') {
      const yearText = String(this.#year).padStart(4, '0');
      return Object.freeze({
        period: 'thisYear',
        startDate: new GameDate(`${yearText}-01-01`),
        endDate: new GameDate(`${yearText}-12-31`),
        referenceDate: this,
      });
    }

    if (period === 'custom') {
      const hasStart = startDate !== null && startDate !== undefined && startDate !== '';
      const hasEnd = endDate !== null && endDate !== undefined && endDate !== '';
      const resolvedStart = hasStart ? new GameDate(startDate) : null;
      const resolvedEnd = hasEnd ? new GameDate(endDate) : null;
      if (resolvedStart !== null && resolvedEnd !== null && resolvedStart.compareTo(resolvedEnd) > 0) {
        throw new Error(
          `期間指定の開始日が終了日より後になっている: 開始日=${resolvedStart.toIsoString()}, 終了日=${resolvedEnd.toIsoString()}`
        );
      }
      return Object.freeze({
        period: 'custom',
        startDate: resolvedStart,
        endDate: resolvedEnd,
        referenceDate: this,
      });
    }

    throw new Error(`未定義の期間区分である: ${String(period)}`);
  }

  /**
   * 指定された開始日・終了日の閉区間に自身の日付が含まれるかを判定する。
   * 開始日または終了日が `null` の場合はその側の境界なしとして判定し、開始日と終了日が逆転している場合はエラーを送出する。
   * @param {GameDate|null} [startDate] 開始日境界（境界なし時は `null`）
   * @param {GameDate|null} [endDate] 終了日境界（境界なし時は `null`）
   * @returns {boolean} 期間内であれば `true`
   */
  isWithinRange(startDate = null, endDate = null) {
    if (startDate !== null && !(startDate instanceof GameDate)) {
      throw new Error('開始日は GameDate インスタンスまたは null である必要がある');
    }
    if (endDate !== null && !(endDate instanceof GameDate)) {
      throw new Error('終了日は GameDate インスタンスまたは null である必要がある');
    }
    if (startDate !== null && endDate !== null && startDate.compareTo(endDate) > 0) {
      throw new Error(
        `期間指定の開始日が終了日より後になっている: 開始日=${startDate.toIsoString()}, 終了日=${endDate.toIsoString()}`
      );
    }
    if (startDate !== null && this.compareTo(startDate) < 0) {
      return false;
    }
    if (endDate !== null && this.compareTo(endDate) > 0) {
      return false;
    }
    return true;
  }
}
