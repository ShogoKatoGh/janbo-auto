import { AverageRank } from './AverageRank.js';
import { EffectiveRank } from './EffectiveRank.js';
import { Player } from './Player.js';

/**
 * 全対局を通算したプレイヤー1人分の平均着順集計結果を表す結果クラスである。
 * 対象プレイヤー、台帳登録順、1戦以上の通算参加半荘数、通算実効着順合計、および0.01単位の通算平均着順を保持し、一覧整列比較を担う。
 */
export class PlayerAverageRank {
  /** @type {Player} */
  #player;
  /** @type {number} */
  #ledgerIndex;
  /** @type {number} */
  #gamesPlayed;
  /** @type {EffectiveRank} */
  #effectiveRankSum;
  /** @type {AverageRank} */
  #averageRank;

  /**
   * プレイヤー別の通算参加半荘数と通算実効着順合計を検証して集計結果オブジェクトを生成する。
   * 参加半荘数が1戦以上であること、および算出される通算平均着順が `1.00`〜`4.00` の範囲に整合することを検証する。
   * @param {{
   *   player: Player|{ id: string, name: string },
   *   ledgerIndex: number,
   *   gamesPlayed: number,
   *   effectiveRankSum: EffectiveRank|number,
   *   averageRank?: AverageRank|number
   * }} params 通算平均着順集計項目
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('プレイヤー別通算平均着順の定義オブジェクトが必須である');
    }
    const { player, ledgerIndex, gamesPlayed, effectiveRankSum, averageRank } = params;
    const resolvedPlayer = player instanceof Player ? player : new Player(player);

    if (typeof ledgerIndex !== 'number' || !Number.isSafeInteger(ledgerIndex) || ledgerIndex < 0) {
      throw new Error(`プレイヤー台帳の登録順インデックスが不正である: ${String(ledgerIndex)}`);
    }
    if (typeof gamesPlayed !== 'number' || !Number.isSafeInteger(gamesPlayed) || gamesPlayed < 1) {
      throw new Error(`通算平均着順の対象は参加半荘数1戦以上である必要がある: ${String(gamesPlayed)}`);
    }

    const resolvedSum =
      effectiveRankSum instanceof EffectiveRank ? effectiveRankSum : new EffectiveRank(effectiveRankSum);
    const calculatedAverage = resolvedSum.toAverageRank(gamesPlayed);

    if (averageRank !== undefined) {
      const explicitAverage = averageRank instanceof AverageRank ? averageRank : new AverageRank(averageRank);
      if (!explicitAverage.equals(calculatedAverage)) {
        throw new Error(
          `通算平均着順が実効着順合計と参加半荘数からの算出値と一致しない: 指定=${explicitAverage.format()}, 算出=${calculatedAverage.format()}`
        );
      }
    }

    this.#player = resolvedPlayer;
    this.#ledgerIndex = ledgerIndex;
    this.#gamesPlayed = gamesPlayed;
    this.#effectiveRankSum = resolvedSum;
    this.#averageRank = calculatedAverage;
    Object.freeze(this);
  }

  /**
   * 集計対象のプレイヤーオブジェクトを返す。
   * 一覧描画でのプレイヤー情報参照に用いる。
   * @returns {Player} プレイヤーオブジェクト
   */
  player() {
    return this.#player;
  }

  /**
   * 集計対象のプレイヤーIDを返す。
   * 一覧内のプレイヤー検索および重複検証に用いる。
   * @returns {string} プレイヤーID
   */
  playerId() {
    return this.#player.id();
  }

  /**
   * 集計対象のプレイヤー名を返す。
   * 対局一覧画面での1人1行表示に用いる。
   * @returns {string} プレイヤー名
   */
  playerName() {
    return this.#player.name();
  }

  /**
   * プレイヤー台帳ストアにおける0始まりの登録順インデックスを返す。
   * 通算平均着順および通算参加半荘数が同値となった際の第3整列キーとして用いる。
   * @returns {number} 台帳登録順インデックス
   */
  ledgerIndex() {
    return this.#ledgerIndex;
  }

  /**
   * 保存済み全対局を通算した参加半荘数を返す。
   * 対局一覧画面の戦数表示および同平均着順時の降順整列に用いる。
   * @returns {number} 通算参加半荘数
   */
  gamesPlayed() {
    return this.#gamesPlayed;
  }

  /**
   * 保存済み全対局を通算した実効着順合計オブジェクトを返す。
   * 集計値の検算および内訳参照に用いる。
   * @returns {EffectiveRank} 通算実効着順合計
   */
  effectiveRankSum() {
    return this.#effectiveRankSum;
  }

  /**
   * 小数第3位を四捨五入した0.01単位の通算平均着順オブジェクトを返す。
   * 書式出力および0.01単位での昇順比較に用いる。
   * @returns {AverageRank} 通算平均着順
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 先頭符号なしの小数第2位固定表記で通算平均着順文字列を返す。
   * 対局一覧画面の通算平均着順列の表示に用いる。
   * @returns {string} 小数第2位固定の通算平均着順文字列
   */
  formattedAverageRank() {
    return this.#averageRank.format();
  }

  /**
   * 非損益項目の表示規則に従う文字色トーン区分を返す。
   * 平均着順小粒クラスへ表示区分検証とトーン判定を委譲する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'} 標準文字色トーン区分
   */
  displayTone(kind = 'unsigned') {
    return this.#averageRank.displayTone(kind);
  }

  /**
   * 業務ルールの3段階整列条件に従い別のプレイヤー別通算平均着順と並び順を比較する。
   * 0.01単位通算平均着順の昇順、同値時は通算参加半荘数の降順、さらに同値時はプレイヤー台帳の登録順で比較する。
   * @param {PlayerAverageRank} other 比較対象の通算平均着順結果
   * @returns {number} 自身が上位なら負数、同順位なら `0`、下位なら正数
   */
  compareOrderTo(other) {
    if (!(other instanceof PlayerAverageRank)) {
      throw new Error('比較対象は PlayerAverageRank インスタンスである必要がある');
    }
    const rankDiff = this.#averageRank.compareTo(other.averageRank());
    if (rankDiff !== 0) {
      return rankDiff;
    }
    const gamesDiff = other.gamesPlayed() - this.#gamesPlayed;
    if (gamesDiff !== 0) {
      return gamesDiff;
    }
    return this.#ledgerIndex - other.ledgerIndex();
  }
}
