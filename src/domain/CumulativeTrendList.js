import { CumulativeTrendPoint } from './CumulativeTrendPoint.js';

/**
 * プレイヤー通算詳細の累積推移データ点群を時系列順で封入する不変一覧クラスである。
 * 推移グラフ指標区分（累積実質収支・累積合計pt）の検証と切替、縦軸最小・最大値集計、および反復走査を担う。
 */
export class CumulativeTrendList {
  /** @type {CumulativeTrendPoint[]} */
  #points;
  /** @type {'netProfit'|'totalPoints'} */
  #metric;

  /**
   * 時系列順の累積推移データ点配列と選択中の推移グラフ指標区分から一覧オブジェクトを生成する。
   * 指標区分・時系列の対局日昇順・セッションID一意性・連番整合を検証し、未定義の指標区分や逆順の日付はエラーを送出する。
   * @param {{
   *   points?: CumulativeTrendPoint[],
   *   metric?: 'netProfit'|'totalPoints'
   * }} [params] 累積推移一覧の定義
   */
  constructor(params = {}) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('累積推移一覧の定義はオブジェクトである必要がある');
    }
    const { points = [], metric = 'netProfit' } = params;
    if (metric !== 'netProfit' && metric !== 'totalPoints') {
      throw new Error(`未定義の推移グラフ指標区分である: ${String(metric)}`);
    }
    if (!Array.isArray(points)) {
      throw new Error('累積推移データ点一覧は配列である必要がある');
    }

    const validated = [];
    const seenSessionIds = new Set();
    for (let idx = 0; idx < points.length; idx += 1) {
      const point = points[idx];
      if (!(point instanceof CumulativeTrendPoint)) {
        throw new Error('累積推移要素は CumulativeTrendPoint インスタンスである必要がある');
      }
      if (point.sequenceNumber() !== idx + 1) {
        throw new Error(
          `累積推移の時系列順番号が1からの連番になっていない: 期待=${idx + 1}, 実際=${point.sequenceNumber()}`
        );
      }
      if (seenSessionIds.has(point.sessionId())) {
        throw new Error(`累積推移のセッションIDが重複している: ${point.sessionId()}`);
      }
      if (idx > 0 && validated[idx - 1].gameDate().compareTo(point.gameDate()) > 0) {
        throw new Error(
          `累積推移の対局日が昇順になっていない: 前=${validated[idx - 1].date()}, 次=${point.date()}`
        );
      }
      seenSessionIds.add(point.sessionId());
      validated.push(point);
    }

    this.#points = validated;
    this.#metric = metric;
    Object.freeze(this);
  }

  /**
   * 対局日昇順・同日登録順昇順で累積推移データ点を走査する反復子を返す。
   * 外部依存ゼロの累積推移折れ線グラフ描画およびテスト検証に用いる。
   * @returns {Iterator<CumulativeTrendPoint>} 累積推移データ点反復子
   */
  [Symbol.iterator]() {
    return this.#points[Symbol.iterator]();
  }

  /**
   * 累積推移のデータ点件数（参加対局セッション数）を返す。
   * プロット点数確認に用いる。
   * @returns {number} データ点件数
   */
  count() {
    return this.#points.length;
  }

  /**
   * 累積推移のデータ点が0件かを判定する。
   * 対象データ0件時のデータなし案内表示判定に用いる。
   * @returns {boolean} 0件であれば `true`
   */
  isEmpty() {
    return this.#points.length === 0;
  }

  /**
   * 現在選択されている推移グラフ指標区分を返す。
   * `累積実質収支`（`netProfit`）または `累積合計pt`（`totalPoints`）の選択状態参照に用いる。
   * @returns {'netProfit'|'totalPoints'} 推移グラフ指標区分
   */
  metric() {
    return this.#metric;
  }

  /**
   * 指定インデックス（0始まり）の累積推移データ点を取得する。
   * 範囲外のインデックスが指定された場合はエラーを送出する。
   * @param {number} index 0始まりのインデックス
   * @returns {CumulativeTrendPoint} 該当データ点
   */
  at(index) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= this.#points.length) {
      throw new Error(`累積推移インデックスが範囲外である: ${String(index)}`);
    }
    return this.#points[index];
  }

  /**
   * 指定または現在選択中の推移グラフ指標における最小値と最大値を集計して返す。
   * 折れ線グラフの縦軸スケール算出に用い、データ点が0件の場合は `null` を返す。
   * @param {'netProfit'|'totalPoints'} [metric] 集計対象の推移グラフ指標区分
   * @returns {{ min: number, max: number }|null} 最小値・最大値ペアまたは `null`
   */
  valueRange(metric = this.#metric) {
    if (metric !== 'netProfit' && metric !== 'totalPoints') {
      throw new Error(`未定義の推移グラフ指標区分である: ${String(metric)}`);
    }
    if (this.#points.length === 0) {
      return null;
    }
    let min = this.#points[0].metricNumericValue(metric);
    let max = min;
    for (let idx = 1; idx < this.#points.length; idx += 1) {
      const val = this.#points[idx].metricNumericValue(metric);
      if (val < min) min = val;
      if (val > max) max = val;
    }
    return Object.freeze({ min, max });
  }

  /**
   * 保持しているデータ点群を維持したまま、推移グラフ指標区分を切り替えた新しい累積推移一覧を返す。
   * プレイヤー通算詳細画面 `00700` のグラフ指標切替に用い、未定義の指標区分はエラーを送出する。
   * @param {'netProfit'|'totalPoints'} nextMetric 切替先の推移グラフ指標区分
   * @returns {CumulativeTrendList} 指標切替後の累積推移一覧
   */
  withMetric(nextMetric) {
    return new CumulativeTrendList({
      points: this.#points,
      metric: nextMetric,
    });
  }
}
