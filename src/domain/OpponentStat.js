import { AverageRank } from './AverageRank.js';
import { PercentageRate } from './PercentageRate.js';
import { PointValue } from './PointValue.js';

/**
 * プレイヤー通算詳細における同一半荘同卓基準の対戦相手1人分の同卓成績を表す不変結果クラスである。
 * 同卓半荘数・同卓時平均着順・同卓時合計pt・直接pt差・先着回数と先着率の整合検証、および4段階決定論的整列比較を担う。
 */
export class OpponentStat {
  /** @type {string} */
  #opponentId;
  /** @type {string} */
  #opponentName;
  /** @type {boolean} */
  #opponentIsSelf;
  /** @type {number} */
  #registrationIndex;
  /** @type {number} */
  #coGamesPlayed;
  /** @type {AverageRank} */
  #averageRank;
  /** @type {PointValue} */
  #totalPoints;
  /** @type {PointValue} */
  #opponentTotalPoints;
  /** @type {PointValue} */
  #directPointDiff;
  /** @type {number} */
  #aheadCount;
  /** @type {PercentageRate} */
  #aheadRate;

  /**
   * 対戦相手1人分の同卓成績を検証してオブジェクトを生成する。
   * 同卓半荘数1戦以上、先着回数が同卓半荘数以下であること、直接pt差の差分一致、および先着率の導出一致を検証する。
   * @param {{
   *   opponentId: string,
   *   opponentName: string,
   *   opponentIsSelf?: boolean,
   *   registrationIndex: number,
   *   coGamesPlayed: number,
   *   averageRank: number|AverageRank,
   *   totalPoints: number|PointValue,
   *   opponentTotalPoints?: number|PointValue,
   *   directPointDiff?: number|PointValue,
   *   aheadCount: number,
   *   aheadRate?: number|PercentageRate
   * }} params 対戦相手別同卓成績1件の定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('対戦相手別同卓成績の定義はオブジェクトである必要がある');
    }
    const {
      opponentId,
      opponentName,
      opponentIsSelf = false,
      registrationIndex,
      coGamesPlayed,
      averageRank,
      totalPoints,
      opponentTotalPoints,
      directPointDiff,
      aheadCount,
      aheadRate,
    } = params;

    if (typeof opponentId !== 'string' || opponentId.trim().length === 0) {
      throw new Error('対戦相手のプレイヤーIDは非空文字列である必要がある');
    }
    if (typeof opponentName !== 'string' || opponentName.trim().length === 0) {
      throw new Error('対戦相手のプレイヤー名は非空文字列である必要がある');
    }
    if (typeof opponentIsSelf !== 'boolean') {
      throw new Error(`対戦相手の自分プレイヤー該当区分は真偽値である必要がある: ${String(opponentIsSelf)}`);
    }
    if (
      typeof registrationIndex !== 'number' ||
      !Number.isSafeInteger(registrationIndex) ||
      registrationIndex < 0
    ) {
      throw new Error(`対戦相手の台帳登録順インデックスは0以上の整数である必要がある: ${String(registrationIndex)}`);
    }
    if (typeof coGamesPlayed !== 'number' || !Number.isSafeInteger(coGamesPlayed) || coGamesPlayed < 1) {
      throw new Error(`対戦相手別同卓成績の同卓半荘数は1以上の整数である必要がある: ${String(coGamesPlayed)}`);
    }
    if (typeof aheadCount !== 'number' || !Number.isSafeInteger(aheadCount) || aheadCount < 0) {
      throw new Error(`先着回数は0以上の整数である必要がある: ${String(aheadCount)}`);
    }
    if (aheadCount > coGamesPlayed) {
      throw new Error(
        `先着回数が同卓半荘数を超えている: 先着回数=${aheadCount}, 同卓半荘数=${coGamesPlayed}`
      );
    }

    const parsedAverageRank = averageRank instanceof AverageRank ? averageRank : new AverageRank(averageRank);
    const parsedTotalPoints = totalPoints instanceof PointValue ? totalPoints : new PointValue(totalPoints);

    let parsedOpponentPoints;
    let parsedDirectDiff;
    if (opponentTotalPoints !== undefined && directPointDiff !== undefined) {
      parsedOpponentPoints =
        opponentTotalPoints instanceof PointValue ? opponentTotalPoints : new PointValue(opponentTotalPoints);
      parsedDirectDiff =
        directPointDiff instanceof PointValue ? directPointDiff : new PointValue(directPointDiff);
      const expectedDiff = parsedTotalPoints.subtract(parsedOpponentPoints);
      if (!parsedDirectDiff.equals(expectedDiff)) {
        throw new Error(
          `直接pt差が同卓時合計ptの差分と一致しない: 指定=${parsedDirectDiff.value()}, 期待=${expectedDiff.value()}`
        );
      }
    } else if (opponentTotalPoints !== undefined) {
      parsedOpponentPoints =
        opponentTotalPoints instanceof PointValue ? opponentTotalPoints : new PointValue(opponentTotalPoints);
      parsedDirectDiff = parsedTotalPoints.subtract(parsedOpponentPoints);
    } else if (directPointDiff !== undefined) {
      parsedDirectDiff =
        directPointDiff instanceof PointValue ? directPointDiff : new PointValue(directPointDiff);
      parsedOpponentPoints = parsedTotalPoints.subtract(parsedDirectDiff);
    } else {
      throw new Error('相手の同卓時合計ptまたは直接pt差のいずれかが必須である');
    }

    const normalizedAheadCount = Object.is(aheadCount, -0) ? 0 : aheadCount;
    const derivedAheadRate = new PercentageRate({
      numerator: normalizedAheadCount,
      denominator: coGamesPlayed,
    });
    const resolvedAheadRate =
      aheadRate === undefined
        ? derivedAheadRate
        : aheadRate instanceof PercentageRate
          ? aheadRate
          : new PercentageRate(aheadRate);
    if (!resolvedAheadRate.equals(derivedAheadRate)) {
      throw new Error(
        `先着率が先着回数と同卓半荘数と整合しない: 指定=${resolvedAheadRate.format()}, 期待=${derivedAheadRate.format()}`
      );
    }

    this.#opponentId = opponentId.trim();
    this.#opponentName = opponentName.trim();
    this.#opponentIsSelf = opponentIsSelf;
    this.#registrationIndex = registrationIndex;
    this.#coGamesPlayed = coGamesPlayed;
    this.#averageRank = parsedAverageRank;
    this.#totalPoints = parsedTotalPoints;
    this.#opponentTotalPoints = parsedOpponentPoints;
    this.#directPointDiff = parsedDirectDiff;
    this.#aheadCount = normalizedAheadCount;
    this.#aheadRate = resolvedAheadRate;
    Object.freeze(this);
  }

  /**
   * 対戦相手のプレイヤー識別子を返す。
   * 相手行選択による表示対象プレイヤー切替の遷移キーとして用いる。
   * @returns {string} 対戦相手プレイヤーID
   */
  opponentId() {
    return this.#opponentId;
  }

  /**
   * 対戦相手のプレイヤー名を返す。
   * 対戦相手別同卓成績一覧の相手名表示に用いる。
   * @returns {string} 対戦相手プレイヤー名
   */
  opponentName() {
    return this.#opponentName;
  }

  /**
   * 対戦相手が「自分」に設定されているプレイヤーかを返す。
   * 他プレイヤーの通算詳細閲覧時における「自分」識別併記の判定に用いる。
   * @returns {boolean} 対戦相手が自分プレイヤーであれば `true`
   */
  opponentIsSelf() {
    return this.#opponentIsSelf;
  }

  /**
   * 対戦相手のプレイヤー台帳登録順インデックス（0始まり）を返す。
   * 全同卓指標が同値となった際の最終タイブレーク判定に用いる。
   * @returns {number} 台帳登録順インデックス
   */
  registrationIndex() {
    return this.#registrationIndex;
  }

  /**
   * 同一半荘で実際に同卓した半荘数（抜け番除外、1戦以上）を返す。
   * 同卓半荘数表示および第1整列キーに用いる。
   * @returns {number} 同卓半荘数
   */
  coGamesPlayed() {
    return this.#coGamesPlayed;
  }

  /**
   * 同卓半荘数に対する非損益文字色トーン区分を返す。
   * 同卓1戦以上のため標準文字色 `positive` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'} 標準文字色トーン区分
   */
  coGamesPlayedTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('同卓半荘数は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#coGamesPlayed > 0 ? 'positive' : 'zero';
  }

  /**
   * 同卓半荘における選択プレイヤーの平均着順オブジェクトを返す。
   * 小数第2位固定の同卓時平均着順表示に用いる。
   * @returns {AverageRank} 同卓時平均着順
   */
  averageRank() {
    return this.#averageRank;
  }

  /**
   * 同卓半荘における選択プレイヤーの合計ポイントオブジェクトを返す。
   * 同卓時合計ptの表示および第3整列キーに用いる。
   * @returns {PointValue} 選択プレイヤーの同卓時合計pt
   */
  totalPoints() {
    return this.#totalPoints;
  }

  /**
   * 同卓半荘における対戦相手の合計ポイントオブジェクトを返す。
   * 直接pt差の検算および相手同卓成績の参照に用いる。
   * @returns {PointValue} 対戦相手の同卓時合計pt
   */
  opponentTotalPoints() {
    return this.#opponentTotalPoints;
  }

  /**
   * 相手との直接ポイント差（`選択プレイヤーの同卓時合計pt - 相手の同卓時合計pt`）を返す。
   * 損益符号付きの直接pt差表示および第2整列キーに用いる。
   * @returns {PointValue} 直接pt差
   */
  directPointDiff() {
    return this.#directPointDiff;
  }

  /**
   * 選択プレイヤーの実効着順が相手より小さかった半荘の先着回数を返す。
   * `同点折半` ルールの同点同着は実効着順が同値のため含めない。
   * @returns {number} 先着回数
   */
  aheadCount() {
    return this.#aheadCount;
  }

  /**
   * 非損益項目の表示規則に従い、先着回数を先頭符号なしの文字列へ整形して返す。
   * `withUnit: true` 指定時は末尾に `回` を付与する。
   * @param {{ withUnit?: boolean }} [options] 書式オプション
   * @returns {string} 整形済みの先着回数文字列
   */
  formatAheadCount(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('先着回数の書式オプションはオブジェクトである必要がある');
    }
    const withUnit = options.withUnit ?? false;
    if (typeof withUnit !== 'boolean') {
      throw new Error('withUnit オプションは真偽値である必要がある');
    }
    return `${this.#aheadCount}${withUnit ? '回' : ''}`;
  }

  /**
   * 先着回数に対する非損益文字色トーン区分を返す。
   * 1回以上は標準文字色 `positive`、0回は補助文字色 `zero` を返し、損益区分や未知区分はエラーを送出する。
   * @param {'unsigned'} [kind] 表示区分値
   * @returns {'positive'|'zero'} 表示トーン区分
   */
  aheadCountTone(kind = 'unsigned') {
    if (kind === 'signed') {
      throw new Error('先着回数は非損益項目のため signed 表示区分は指定できない');
    }
    if (kind !== 'unsigned') {
      throw new Error(`未定義の表示区分値である: ${String(kind)}`);
    }
    return this.#aheadCount > 0 ? 'positive' : 'zero';
  }

  /**
   * 先着率（`先着回数 ÷ 同卓半荘数 × 100`）の0.1%単位百分率オブジェクトを返す。
   * 小数第1位固定・標準文字色の先着率表示に用いる。
   * @returns {PercentageRate} 先着率
   */
  aheadRate() {
    return this.#aheadRate;
  }

  /**
   * 決定論的4段階整列規則（同卓半荘数降順 → 直接pt差降順 → 同卓時合計pt降順 → 台帳登録順昇順）で別の相手成績と比較する。
   * 対戦相手別同卓成績一覧の表示順を一意に決定するために用いる。
   * @param {OpponentStat} other 比較対象の対戦相手別同卓成績
   * @returns {number} 整列比較結果
   */
  compareForDisplay(other) {
    if (!(other instanceof OpponentStat)) {
      throw new Error('比較対象は OpponentStat インスタンスである必要がある');
    }
    const gamesDiff = other.coGamesPlayed() - this.#coGamesPlayed;
    if (gamesDiff !== 0) {
      return gamesDiff;
    }
    const directDiff = other.directPointDiff().compareTo(this.#directPointDiff);
    if (directDiff !== 0) {
      return directDiff;
    }
    const totalPtDiff = other.totalPoints().compareTo(this.#totalPoints);
    if (totalPtDiff !== 0) {
      return totalPtDiff;
    }
    return this.#registrationIndex - other.registrationIndex();
  }
}
