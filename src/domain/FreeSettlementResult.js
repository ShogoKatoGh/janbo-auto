import { AverageRank } from './AverageRank.js';
import { EffectiveRank } from './EffectiveRank.js';
import { FreeGame } from './FreeGame.js';
import { GameDate } from './GameDate.js';
import { GameFormat } from './GameFormat.js';
import { PointAmount } from './PointAmount.js';
import { PointValue } from './PointValue.js';
import { RankCounts } from './RankCounts.js';

/**
 * 1件のフリー対局セッションにおける個人収支集計結果を表す不変結果クラスである。
 * 半荘数・着順回数・平均着順・合計pt・スコア換算分・チップ換算分・自動計算ゲーム代合計・適用ゲーム代合計・純収支の算出、整合性検証、およびフリー用集計テキスト出力を担う。
 */
export class FreeSettlementResult {
  /** @type {string} */
  #sessionId;
  /** @type {string} */
  #sessionDate;
  /** @type {string} */
  #appliedRuleName;
  /** @type {4|3} */
  #tablePlayerCount;
  /** @type {GameFormat} */
  #gameFormat;
  /** @type {number} */
  #gameCount;
  /** @type {RankCounts} */
  #rankCounts;
  /** @type {EffectiveRank} */
  #effectiveRankSum;
  /** @type {AverageRank|null} */
  #averageRank;
  /** @type {string} */
  #averageRankText;
  /** @type {PointValue} */
  #totalPoints;
  /** @type {PointAmount} */
  #rate;
  /** @type {PointAmount} */
  #scoreAmount;
  /** @type {number} */
  #chipDelta;
  /** @type {PointAmount} */
  #chipPrice;
  /** @type {PointAmount} */
  #chipAmount;
  /** @type {PointAmount} */
  #gameFee;
  /** @type {PointAmount} */
  #topPrizeFee;
  /** @type {PointAmount} */
  #autoTotalFee;
  /** @type {PointAmount|null} */
  #manualTotalFee;
  /** @type {PointAmount} */
  #appliedTotalFee;
  /** @type {PointAmount} */
  #netBalance;

  /**
   * フリー対局セッションの設定値と半荘一覧から個人収支集計結果を算出してオブジェクトを生成する。
   * `RULE-FREE-005` の計算式に従い、着順回数合計と半荘数の一致および平均着順範囲整合性を検証する。
   * @param {{
   *   sessionId: string,
   *   sessionDate: string|Date|GameDate,
   *   appliedRuleName: string,
   *   tablePlayerCount: 4|3,
   *   rate: number|PointAmount,
   *   chipPrice: number|PointAmount,
   *   gameFee: number|PointAmount,
   *   topPrizeFee: number|PointAmount,
   *   chipDelta: number,
   *   manualTotalFee: number|PointAmount|null,
   *   games: FreeGame[]
   * }} params 集計計算入力
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー対局集計パラメータが必須である');
    }
    const {
      sessionId,
      sessionDate,
      appliedRuleName,
      tablePlayerCount,
      rate,
      chipPrice,
      gameFee,
      topPrizeFee,
      chipDelta,
      manualTotalFee = null,
      games,
    } = params;

    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('フリー対局集計の対象セッションIDは非空文字列である必要がある');
    }
    if (typeof appliedRuleName !== 'string' || appliedRuleName.trim().length === 0) {
      throw new Error('フリー対局集計の適用ルール名は非空文字列である必要がある');
    }
    if (
      typeof tablePlayerCount !== 'number' ||
      !Number.isSafeInteger(tablePlayerCount) ||
      (tablePlayerCount !== 4 && tablePlayerCount !== 3)
    ) {
      throw new Error(`フリー対局集計の卓人数は4または3である必要がある: ${String(tablePlayerCount)}`);
    }
    if (typeof chipDelta !== 'number' || !Number.isSafeInteger(chipDelta)) {
      throw new Error(`チップ増減枚数は1枚単位の整数である必要がある: ${String(chipDelta)}`);
    }
    if (!Array.isArray(games)) {
      throw new Error('フリー対局集計の半荘一覧は配列である必要がある');
    }

    const parsedDate = new GameDate(sessionDate);
    const format = tablePlayerCount === 4 ? GameFormat.FOUR_PLAYER : GameFormat.THREE_PLAYER;
    const rateAmount =
      rate instanceof PointAmount
        ? new PointAmount(rate.value(), { nonNegative: true, label: '換算' })
        : new PointAmount(rate, { nonNegative: true, label: '換算' });
    const chipPriceAmount =
      chipPrice instanceof PointAmount
        ? new PointAmount(chipPrice.value(), { nonNegative: true, label: 'チップ換算' })
        : new PointAmount(chipPrice, { nonNegative: true, label: 'チップ換算' });
    const gameFeeAmount =
      gameFee instanceof PointAmount
        ? new PointAmount(gameFee.value(), { nonNegative: true, label: 'ゲーム代単価' })
        : new PointAmount(gameFee, { nonNegative: true, label: 'ゲーム代単価' });
    const topPrizeFeeAmount =
      topPrizeFee instanceof PointAmount
        ? new PointAmount(topPrizeFee.value(), { nonNegative: true, label: 'トップ賞単価' })
        : new PointAmount(topPrizeFee, { nonNegative: true, label: 'トップ賞単価' });
    const manualFeeAmount =
      manualTotalFee === null || manualTotalFee === undefined
        ? null
        : manualTotalFee instanceof PointAmount
          ? new PointAmount(manualTotalFee.value(), {
              nonNegative: true,
              label: 'ゲーム代合計（手動上書き）',
            })
          : new PointAmount(manualTotalFee, {
              nonNegative: true,
              label: 'ゲーム代合計（手動上書き）',
            });

    let rankCounts = new RankCounts({ gameFormat: format });
    let effectiveRankSum = new EffectiveRank(0);
    let totalPoints = new PointValue(0);

    for (const game of games) {
      if (!(game instanceof FreeGame)) {
        throw new Error('フリー対局集計の半荘要素は FreeGame インスタンスである必要がある');
      }
      if (game.tablePlayerCount() !== tablePlayerCount) {
        throw new Error(
          `フリー半荘の卓人数がセッションと一致しない: 半荘=${game.tablePlayerCount()}, セッション=${tablePlayerCount}`
        );
      }
      rankCounts = rankCounts.addRank(game.finishRank());
      effectiveRankSum = effectiveRankSum.add(
        new EffectiveRank({ startRank: game.finishRank(), endRank: game.finishRank() }, { gameFormat: format })
      );
      totalPoints = totalPoints.add(game.point());
    }

    const gameCount = games.length;
    rankCounts.validateTotalGames(gameCount);

    const averageRank = gameCount >= 1 ? effectiveRankSum.toAverageRank(gameCount, format) : null;
    const normalizedChipDelta = Object.is(chipDelta, -0) ? 0 : chipDelta;
    const scoreAmount = totalPoints.multiplyToPointAmount(rateAmount);
    const chipAmount = chipPriceAmount.multiply(normalizedChipDelta);
    const autoTotalFee = new PointAmount(
      gameFeeAmount.multiply(gameCount).add(topPrizeFeeAmount.multiply(rankCounts.first())).value(),
      { nonNegative: true, label: '自動計算ゲーム代合計' }
    );
    const appliedTotalFee = manualFeeAmount !== null ? manualFeeAmount : autoTotalFee;
    const netBalance = scoreAmount.add(chipAmount).subtract(appliedTotalFee);

    this.#sessionId = sessionId.trim();
    this.#sessionDate = parsedDate.toIsoString();
    this.#appliedRuleName = appliedRuleName.trim();
    this.#tablePlayerCount = tablePlayerCount;
    this.#gameFormat = format;
    this.#gameCount = gameCount;
    this.#rankCounts = rankCounts;
    this.#effectiveRankSum = effectiveRankSum;
    this.#averageRank = averageRank;
    this.#averageRankText = averageRank !== null ? averageRank.format() : '—';
    this.#totalPoints = totalPoints;
    this.#rate = rateAmount;
    this.#scoreAmount = scoreAmount;
    this.#chipDelta = normalizedChipDelta;
    this.#chipPrice = chipPriceAmount;
    this.#chipAmount = chipAmount;
    this.#gameFee = gameFeeAmount;
    this.#topPrizeFee = topPrizeFeeAmount;
    this.#autoTotalFee = autoTotalFee;
    this.#manualTotalFee = manualFeeAmount;
    this.#appliedTotalFee = appliedTotalFee;
    this.#netBalance = netBalance;
    Object.freeze(this);
  }

  /**
   * 集計対象のフリー対局セッションIDを返す。
   * @returns {string} フリー対局セッションID
   */
  sessionId() {
    return this.#sessionId;
  }

  /**
   * 対局日（`YYYY-MM-DD` 文字列）を返す。
   * @returns {string} 対局日文字列
   */
  sessionDate() {
    return this.#sessionDate;
  }

  /**
   * 適用ルール名（凍結保存値）を返す。
   * @returns {string} 適用ルール名
   */
  appliedRuleName() {
    return this.#appliedRuleName;
  }

  /**
   * 卓人数（`4` または `3`）を返す。
   * @returns {4|3} 卓人数
   */
  tablePlayerCount() {
    return this.#tablePlayerCount;
  }

  /**
   * 卓人数に対応する共通対局形式区分を返す。
   * @returns {GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#gameFormat;
  }

  /**
   * 卓人数に対応する形式バッジ文言（`フリー` または `三麻フリー`）を返す。
   * @returns {'フリー'|'三麻フリー'} 形式バッジ文言
   */
  badgeLabel() {
    return this.#tablePlayerCount === 3 ? '三麻フリー' : 'フリー';
  }

  /**
   * 半荘数を返す。
   * @returns {number} 半荘数
   */
  gameCount() {
    return this.#gameCount;
  }

  /**
   * 着順獲得回数オブジェクト（4人フリー `1〜4着` / 3人フリー `1〜3着`）を返す。
   * @returns {RankCounts} 着順獲得回数
   */
  rankCounts() {
    return this.#rankCounts;
  }

  /**
   * 実効着順合計オブジェクトを返す。
   * 通算成績集計での正確な平均着順再計算に用いる。
   * @returns {EffectiveRank} 実効着順合計
   */
  effectiveRankSum() {
    return this.#effectiveRankSum;
  }

  /**
   * 平均着順オブジェクトを返す（0戦時は `null`）。
   * @returns {AverageRank|null} 平均着順または `null`
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 平均着順の表示用文字列（小数第2位固定・符号なし、0戦時は `—`）を返す。
   * @returns {string} 平均着順表示文字列
   */
  averageRankText() {
    return this.#averageRankText;
  }

  /**
   * 平均着順の文字色トーン区分を返す。
   * 1回以上は `RULE-CMN-003` に従い中央値超過（4人 `2.51` 以上・3人 `2.01` 以上）を `negative`、それ以下を `positive` とし、0回（`—` 表示）は補助文字色 `zero` を返す。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'negative'|'zero'} 表示トーン区分
   */
  averageRankTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('平均着順は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#averageRank !== null ? this.#averageRank.displayTone('unsigned') : 'zero';
  }

  /**
   * 合計pt（半荘スコア合計）オブジェクトを返す。
   * @returns {PointValue} 合計pt
   */
  totalPoints() {
    return this.#totalPoints;
  }

  /**
   * 適用された換算値（`P/pt`）オブジェクトを返す。
   * @returns {PointAmount} 換算値
   */
  rateAmount() {
    return this.#rate;
  }

  /**
   * スコア換算分（`round(合計pt × 換算)`）オブジェクトを返す。
   * @returns {PointAmount} スコア換算分
   */
  scoreAmount() {
    return this.#scoreAmount;
  }

  /**
   * セッション合計チップ増減枚数を返す。
   * @returns {number} チップ増減枚数
   */
  chipDelta() {
    return this.#chipDelta;
  }

  /**
   * チップ増減枚数を損益表示規則に従い文字列整形して返す。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みチップ枚数文字列
   */
  formatChipDelta(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('チップ枚数の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? true;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    const suffix = withUnit ? '枚' : '';
    if (this.#chipDelta === 0) return `0${suffix}`;
    if (this.#chipDelta > 0) return `+${this.#chipDelta}${suffix}`;
    return `${this.#chipDelta}${suffix}`;
  }

  /**
   * チップ増減枚数の文字色トーン区分を返す。
   * @param {'signed'|'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'|'negative'} 表示トーン区分
   */
  chipDeltaTone(kind = 'signed') {
    if (kind !== 'signed' && kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    if (this.#chipDelta > 0) return 'positive';
    if (this.#chipDelta < 0) return 'negative';
    return 'zero';
  }

  /**
   * 適用されたチップ単価（`P/枚`）オブジェクトを返す。
   * @returns {PointAmount} チップ単価
   */
  chipPriceAmount() {
    return this.#chipPrice;
  }

  /**
   * チップ換算分（`チップ枚数 × チップ単価`）オブジェクトを返す。
   * @returns {PointAmount} チップ換算分
   */
  chipAmount() {
    return this.#chipAmount;
  }

  /**
   * 自動計算ゲーム代合計（`ゲーム代単価 × 半荘数 + トップ賞単価 × 1着回数`）オブジェクトを返す。
   * @returns {PointAmount} 自動計算ゲーム代合計
   */
  autoTotalFee() {
    return this.#autoTotalFee;
  }

  /**
   * ゲーム代合計手動上書き値オブジェクトを返す（未入力時は `null`）。
   * @returns {PointAmount|null} 手動上書きゲーム代合計または `null`
   */
  manualTotalFee() {
    return this.#manualTotalFee;
  }

  /**
   * 適用ゲーム代合計（手動上書き指定時は手動値、未指定時は自動計算値）オブジェクトを返す。
   * @returns {PointAmount} 適用ゲーム代合計
   */
  appliedTotalFee() {
    return this.#appliedTotalFee;
  }

  /**
   * 適用ゲーム代合計の表示トーン区分を返す（非損益・0Pは補助文字色・正の値は標準文字色）。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  appliedTotalFeeTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('ゲーム代合計は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#appliedTotalFee.isPositive() ? 'positive' : 'zero';
  }

  /**
   * ゲーム代合計に手動上書き値が適用されているかを返す。
   * @returns {boolean} 手動上書き適用中であれば `true`
   */
  isManualTotalFeeApplied() {
    return this.#manualTotalFee !== null;
  }

  /**
   * 純収支（`スコア換算分 + チップ換算分 - 適用ゲーム代合計`）オブジェクトを返す。
   * @returns {PointAmount} 純収支
   */
  netBalance() {
    return this.#netBalance;
  }

  /**
   * `RULE-FREE-005` に従い、フリー対局の個人収支サマリーを整形した集計テキストを返す。
   * 対局日・適用ルール名・卓人数・半荘数・平均着順・着順内訳・合計pt・スコア換算分・チップ枚数およびチップ換算分・適用ゲーム代合計・純収支を含める。
   * @returns {string} 整形済みフリー集計テキスト
   */
  formatShareText() {
    const rankParts = [];
    for (const rank of this.#gameFormat.ranksIterable()) {
      rankParts.push(`${rank}着:${this.#rankCounts.countOf(rank)}`);
    }
    const feeSuffix = this.#manualTotalFee !== null ? '（手動指定）' : '';
    const lines = [
      `【雀卓 フリー集計】${this.#sessionDate}`,
      `ルール: ${this.#appliedRuleName}（${this.#tablePlayerCount}人フリー）`,
      `半荘数: ${this.#gameCount}戦 / 平均着順: ${this.#averageRankText}（${rankParts.join(' / ')}）`,
      `合計pt: ${this.#totalPoints.format({ signed: true })}pt（スコア換算: ${this.#scoreAmount.format({ signed: true, withUnit: true })}）`,
      `チップ: ${this.formatChipDelta({ withUnit: true })}（${this.#chipAmount.format({ signed: true, withUnit: true })}）`,
      `ゲーム代合計: ${this.#appliedTotalFee.format({ signed: false, withUnit: true })}${feeSuffix}`,
      `純収支: ${this.#netBalance.format({ signed: true, withUnit: true })}`,
    ];
    return lines.join('\n');
  }
}
