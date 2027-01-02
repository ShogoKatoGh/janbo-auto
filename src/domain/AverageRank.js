import { GameFormat } from './GameFormat.js';

/**
 * 0.01単位の平均着順を表す小粒クラスである。
 * 小数第3位四捨五入後の形式別範囲検証（4人麻雀 `1.00〜4.00` / 3人麻雀 `1.00〜3.00`）、0.01単位での大小比較、符号なし小数第2位固定表記、および形式別中央値（4人 `2.50`・3人 `2.00`）基準の文字色トーン判定を担う。
 */
export class AverageRank {
  /** @type {number} */
  #hundredths;
  /** @type {GameFormat} */
  #gameFormat;

  /**
   * 0.01単位の平均着順数値または100倍整数値から平均着順オブジェクトを生成する。
   * 単位に応じた数値精度および対局形式に応じた整合範囲（4人セット `1.00〜4.00`、3人セット `1.00〜3.00`）を検証し、範囲外や不正形式の場合はエラーを送出する。
   * @param {number} value 平均着順数値または0.01単位の整数
   * @param {{ unit?: 'rank'|'hundredths', gameFormat?: GameFormat|'FOUR_PLAYER'|'THREE_PLAYER' }} [options] 入力単位・対局形式オプション
   */
  constructor(value, options = {}) {
    if (options === null || typeof options !== 'object') {
      throw new Error('平均着順の生成オプションはオブジェクトである必要がある');
    }
    const format = GameFormat.resolveCompatibleFrom(options);
    const unit = options.unit ?? 'rank';
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`平均着順の値が不正である: ${String(value)}`);
    }

    let hundredths;
    if (unit === 'hundredths') {
      if (!Number.isSafeInteger(value)) {
        throw new Error(`0.01単位の平均着順整数値が不正である: ${String(value)}`);
      }
      hundredths = Object.is(value, -0) ? 0 : value;
    } else if (unit === 'rank') {
      const scaled = value * 100;
      const rounded = Math.round(scaled);
      if (Math.abs(scaled - rounded) > 1e-9 || !Number.isSafeInteger(rounded)) {
        throw new Error(`平均着順は0.01単位の数値である必要がある: ${String(value)}`);
      }
      hundredths = Object.is(rounded, -0) ? 0 : rounded;
    } else {
      throw new Error(`未定義の平均着順単位である: ${String(unit)}`);
    }

    const maxHundredths = format.maxAverageRankHundredths();
    if (hundredths < 100 || hundredths > maxHundredths) {
      throw new Error(
        `平均着順が1.00〜${(maxHundredths / 100).toFixed(2)}の許容範囲外である: ${(hundredths / 100).toFixed(2)}`
      );
    }

    this.#hundredths = hundredths;
    this.#gameFormat = format;
    Object.freeze(this);
  }

  /**
   * 検証に用いた対局形式区分を返す。
   * 4人セット・3人セットの上限整合確認に用いる。
   * @returns {GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#gameFormat;
  }

  /**
   * 0.01単位の平均着順数値を返す。
   * 数値比較や検算で0.01刻みの実数値を取得する用途に用いる。
   * @returns {number} 平均着順数値
   */
  value() {
    return this.#hundredths / 100;
  }

  /**
   * 内部保持している0.01単位の整数値（4人セット `100〜400` / 3人セット `100〜300`）を返す。
   * 浮動小数点誤差のない厳密な同値判定および昇順整列に用いる。
   * @returns {number} 0.01単位の整数値
   */
  hundredths() {
    return this.#hundredths;
  }

  /**
   * 別の平均着順オブジェクトと0.01単位で大小比較する。
   * 自身が小さければ負数、同値であれば `0`、大きければ正数を返し、平均着順昇順の整列に用いる。
   * @param {AverageRank} other 比較対象の平均着順オブジェクト
   * @returns {number} 比較結果
   */
  compareTo(other) {
    if (!(other instanceof AverageRank)) {
      throw new Error('比較対象は AverageRank インスタンスである必要がある');
    }
    return this.#hundredths - other.hundredths();
  }

  /**
   * 別の平均着順オブジェクトと0.01単位で同値かを判定する。
   * 平均着順の同値判定やテスト検証に用いる。
   * @param {AverageRank} other 比較対象の平均着順オブジェクト
   * @returns {boolean} 等しければ `true`
   */
  equals(other) {
    return other instanceof AverageRank && this.#hundredths === other.hundredths();
  }

  /**
   * 非損益項目の表示規則に従い、先頭符号なしの小数第2位固定文字列へ整形して返す。
   * 対局集計画面の内訳一覧、集計コピー用テキスト、および対局一覧画面の参加対局別自分成績表示で共用する。
   * @returns {string} 小数第2位固定の平均着順文字列
   */
  format() {
    const whole = Math.floor(this.#hundredths / 100);
    const fraction = String(this.#hundredths % 100).padStart(2, '0');
    return `${whole}.${fraction}`;
  }

  /**
   * 非損益項目の表示区分値を検証し、`RULE-CMN-003` に従って平均着順の文字色トーン区分を返す。
   * 非損益区分 `unsigned` のみを受け付け、対局形式の中央値を超える（4人麻雀 `2.51` 以上・3人麻雀 `2.01` 以上）ときは赤文字の `negative`、それ以下は標準文字色の `positive` を返し、損益区分や未定義区分が指定された場合はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'negative'} 文字色トーン区分
   */
  displayTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('平均着順は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#hundredths > this.#gameFormat.averageRankMidpointHundredths()
      ? 'negative'
      : 'positive';
  }
}
