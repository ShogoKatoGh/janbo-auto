import { GameDate } from './GameDate.js';
import { PointValue } from './PointValue.js';
import { YenAmount } from './YenAmount.js';

/**
 * プレイヤー通算詳細の累積推移折れ線グラフにおける1対局セッション終了時点のデータ点を表す不変結果クラスである。
 * 時系列順番号・対局セッション識別情報・対局日・当該対局および累積の実質収支と合計ptを保持し、推移指標別の数値・書式・文字色トーン取得を担う。
 */
export class CumulativeTrendPoint {
  /** @type {number} */
  #sequenceNumber;
  /** @type {string} */
  #sessionId;
  /** @type {string} */
  #sessionTitle;
  /** @type {GameDate} */
  #date;
  /** @type {number} */
  #gamesPlayed;
  /** @type {YenAmount} */
  #sessionNetProfit;
  /** @type {YenAmount} */
  #cumulativeNetProfit;
  /** @type {PointValue} */
  #sessionPoints;
  /** @type {PointValue} */
  #cumulativePoints;

  /**
   * 1セッション終了時点の累積推移データ点を検証してオブジェクトを生成する。
   * 時系列順番号・実在対局日・参加半荘数・単回および累積の実質収支と合計ptの型・範囲制約を検証する。
   * @param {{
   *   sequenceNumber: number,
   *   sessionId: string,
   *   sessionTitle: string,
   *   date: string|Date|GameDate,
   *   gamesPlayed: number,
   *   sessionNetProfit: number|YenAmount,
   *   cumulativeNetProfit: number|YenAmount,
   *   sessionPoints: number|PointValue,
   *   cumulativePoints: number|PointValue
   * }} params 累積推移データ点の定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('累積推移データ点の定義はオブジェクトである必要がある');
    }
    const {
      sequenceNumber,
      sessionId,
      sessionTitle,
      date,
      gamesPlayed,
      sessionNetProfit,
      cumulativeNetProfit,
      sessionPoints,
      cumulativePoints,
    } = params;

    if (typeof sequenceNumber !== 'number' || !Number.isSafeInteger(sequenceNumber) || sequenceNumber < 1) {
      throw new Error(`累積推移の時系列順番号は1以上の整数である必要がある: ${String(sequenceNumber)}`);
    }
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('累積推移データ点のセッションIDは非空文字列である必要がある');
    }
    if (typeof sessionTitle !== 'string' || sessionTitle.trim().length === 0) {
      throw new Error('累積推移データ点の対局タイトルは非空文字列である必要がある');
    }
    const parsedDate = date instanceof GameDate ? date : new GameDate(date);
    if (typeof gamesPlayed !== 'number' || !Number.isSafeInteger(gamesPlayed) || gamesPlayed < 0) {
      throw new Error(`累積推移データ点の参加半荘数は0以上の整数である必要がある: ${String(gamesPlayed)}`);
    }

    const parsedSessNet =
      sessionNetProfit instanceof YenAmount ? sessionNetProfit : new YenAmount(sessionNetProfit);
    const parsedCumNet =
      cumulativeNetProfit instanceof YenAmount ? cumulativeNetProfit : new YenAmount(cumulativeNetProfit);
    const parsedSessPts =
      sessionPoints instanceof PointValue ? sessionPoints : new PointValue(sessionPoints);
    const parsedCumPts =
      cumulativePoints instanceof PointValue ? cumulativePoints : new PointValue(cumulativePoints);

    this.#sequenceNumber = sequenceNumber;
    this.#sessionId = sessionId.trim();
    this.#sessionTitle = sessionTitle.trim();
    this.#date = parsedDate;
    this.#gamesPlayed = Object.is(gamesPlayed, -0) ? 0 : gamesPlayed;
    this.#sessionNetProfit = parsedSessNet;
    this.#cumulativeNetProfit = parsedCumNet;
    this.#sessionPoints = parsedSessPts;
    this.#cumulativePoints = parsedCumPts;
    Object.freeze(this);
  }

  /**
   * 時系列順の連番（1始まり）を返す。
   * 折れ線グラフ横軸のプロット順番号表示に用いる。
   * @returns {number} 時系列順番号
   */
  sequenceNumber() {
    return this.#sequenceNumber;
  }

  /**
   * 対局セッション識別子を返す。
   * 推移点と対局セッションの紐付け確認に用いる。
   * @returns {string} 対局セッションID
   */
  sessionId() {
    return this.#sessionId;
  }

  /**
   * 対局タイトルを返す。
   * 推移グラフの補助ラベル表示に用いる。
   * @returns {string} 対局タイトル
   */
  sessionTitle() {
    return this.#sessionTitle;
  }

  /**
   * 対局日の日付小粒オブジェクトを返す。
   * 時系列順序検証および日付書式変換に用いる。
   * @returns {GameDate} 対局日オブジェクト
   */
  gameDate() {
    return this.#date;
  }

  /**
   * 対局日の `YYYY-MM-DD` 文字列を返す。
   * 折れ線グラフ横軸の日付ラベル表示に用いる。
   * @returns {string} 対局日文字列
   */
  date() {
    return this.#date.toIsoString();
  }

  /**
   * 当該対局セッションにおける選択プレイヤーの実参加半荘数を返す。
   * 抜け番0戦セッションを含む参加実績の確認に用いる。
   * @returns {number} 当該対局の参加半荘数
   */
  gamesPlayed() {
    return this.#gamesPlayed;
  }

  /**
   * 当該対局セッション単体の実質収支オブジェクトを返す。
   * セッション単体の増減額参照に用いる。
   * @returns {YenAmount} 当該対局の実質収支
   */
  sessionNetProfit() {
    return this.#sessionNetProfit;
  }

  /**
   * 当該対局セッション終了時点の累積実質収支オブジェクトを返す。
   * 累積実質収支グラフの座標算出および金額表示に用いる。
   * @returns {YenAmount} 累積実質収支
   */
  cumulativeNetProfit() {
    return this.#cumulativeNetProfit;
  }

  /**
   * 当該対局セッション単体の合計ポイントオブジェクトを返す。
   * セッション単体のポイント増減参照に用いる。
   * @returns {PointValue} 当該対局の合計pt
   */
  sessionPoints() {
    return this.#sessionPoints;
  }

  /**
   * 当該対局セッション終了時点の累積合計ポイントオブジェクトを返す。
   * 累積合計ptグラフの座標算出およびポイント表示に用いる。
   * @returns {PointValue} 累積合計pt
   */
  cumulativePoints() {
    return this.#cumulativePoints;
  }

  /**
   * 指定された推移グラフ指標区分に対応する累積数値を返す。
   * 折れ線グラフの縦軸座標計算に用い、未定義の指標区分が指定された場合はエラーを送出する。
   * @param {'netProfit'|'totalPoints'} [metric] 推移グラフ指標区分
   * @returns {number} 累積実質収支（円）または累積合計ptの数値
   */
  metricNumericValue(metric = 'netProfit') {
    if (metric === 'netProfit') {
      return this.#cumulativeNetProfit.value();
    }
    if (metric === 'totalPoints') {
      return this.#cumulativePoints.value();
    }
    throw new Error(`未定義の推移グラフ指標区分である: ${String(metric)}`);
  }

  /**
   * 指定された推移グラフ指標区分の累積値を損益符号付き文字列へ整形して返す。
   * 折れ線グラフのラベルおよび現在値表示に用いる。
   * @param {'netProfit'|'totalPoints'} [metric] 推移グラフ指標区分
   * @param {{ withUnit?: boolean }} [options] 単位付与オプション
   * @returns {string} 整形済みの累積指標文字列
   */
  formatMetric(metric = 'netProfit', options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('推移指標の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? true;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    if (metric === 'netProfit') {
      return this.#cumulativeNetProfit.format({ signed: true, withUnit });
    }
    if (metric === 'totalPoints') {
      const text = this.#cumulativePoints.format({ signed: true });
      return withUnit ? `${text}pt` : text;
    }
    throw new Error(`未定義の推移グラフ指標区分である: ${String(metric)}`);
  }

  /**
   * 指定された推移グラフ指標区分の累積値に対する文字色トーン区分を返す。
   * 正負ゼロの増減強調トーン判定に用い、未定義の指標区分はエラーを送出する。
   * @param {'netProfit'|'totalPoints'} [metric] 推移グラフ指標区分
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  metricTone(metric = 'netProfit') {
    if (metric === 'netProfit') {
      return this.#cumulativeNetProfit.displayTone('signed');
    }
    if (metric === 'totalPoints') {
      return this.#cumulativePoints.displayTone('signed');
    }
    throw new Error(`未定義の推移グラフ指標区分である: ${String(metric)}`);
  }
}
