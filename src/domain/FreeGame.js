import { GameFormat } from './GameFormat.js';
import { PointValue } from './PointValue.js';

/**
 * フリー雀荘モードの1半荘記録を表す結果クラスである。
 * 半荘順番号、卓人数（4人または3人）に応じた着順範囲検証、および0.1pt単位の直接入力スコアを保持する。
 */
export class FreeGame {
  /** @type {string} */
  #id;
  /** @type {number} */
  #gameNumber;
  /** @type {4|3} */
  #tablePlayerCount;
  /** @type {number} */
  #finishRank;
  /** @type {PointValue} */
  #point;

  /**
   * フリー半荘の識別子・半荘順番号・卓人数・着順・スコアを検証してオブジェクトを生成する。
   * 4人フリーは着順 `1〜4`、3人フリーは着順 `1〜3` の整数のみ許可し、スコアは `0.1pt` 単位（`-0` 正規化）を検証する。
   * @param {{
   *   id: string,
   *   gameNumber: number,
   *   tablePlayerCount: 4|3,
   *   finishRank: number,
   *   point: number|PointValue
   * }} params フリー半荘定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー半荘定義オブジェクトが必須である');
    }
    const { id, gameNumber, tablePlayerCount, finishRank, point } = params;

    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new Error('フリー半荘IDは非空文字列である必要がある');
    }
    if (typeof gameNumber !== 'number' || !Number.isSafeInteger(gameNumber) || gameNumber < 1) {
      throw new Error(`半荘順番号は1以上の整数である必要がある: ${String(gameNumber)}`);
    }
    if (
      typeof tablePlayerCount !== 'number' ||
      !Number.isSafeInteger(tablePlayerCount) ||
      (tablePlayerCount !== 4 && tablePlayerCount !== 3)
    ) {
      throw new Error(`フリー半荘の卓人数は4または3である必要がある: ${String(tablePlayerCount)}`);
    }

    const format = tablePlayerCount === 4 ? GameFormat.FOUR_PLAYER : GameFormat.THREE_PLAYER;
    format.validateRank(finishRank);
    const parsedPoint = point instanceof PointValue ? point : new PointValue(point);

    this.#id = id.trim();
    this.#gameNumber = gameNumber;
    this.#tablePlayerCount = tablePlayerCount;
    this.#finishRank = finishRank;
    this.#point = parsedPoint;
  }

  /**
   * フリー半荘識別子を返す。
   * @returns {string} フリー半荘ID
   */
  id() {
    return this.#id;
  }

  /**
   * セッション内の半荘順番号（1始まり）を返す。
   * @returns {number} 半荘順番号
   */
  gameNumber() {
    return this.#gameNumber;
  }

  /**
   * 所属フリー対局の卓人数（`4` または `3`）を返す。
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
    return this.#tablePlayerCount === 4 ? GameFormat.FOUR_PLAYER : GameFormat.THREE_PLAYER;
  }

  /**
   * 半荘の着順（4人フリー `1〜4`・3人フリー `1〜3`）を返す。
   * @returns {number} 着順
   */
  finishRank() {
    return this.#finishRank;
  }

  /**
   * 半荘のスコア（`0.1pt` 単位）オブジェクトを返す。
   * @returns {PointValue} 半荘スコア
   */
  point() {
    return this.#point;
  }

  /**
   * 半荘順番号を新しい1以上の整数へ再採番する。
   * 半荘削除後の昇順連番再採番に用いる。
   * @param {number} newGameNumber 新しい半荘順番号
   */
  renumber(newGameNumber) {
    if (typeof newGameNumber !== 'number' || !Number.isSafeInteger(newGameNumber) || newGameNumber < 1) {
      throw new Error(`再採番する半荘順番号は1以上の整数である必要がある: ${String(newGameNumber)}`);
    }
    this.#gameNumber = newGameNumber;
  }

  /**
   * 半荘の着順とスコアを検証のうえ更新する。
   * @param {{ finishRank: number, point: number|PointValue }} params 更新パラメータ
   */
  update(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー半荘更新パラメータが必須である');
    }
    const validated = new FreeGame({
      id: this.#id,
      gameNumber: this.#gameNumber,
      tablePlayerCount: this.#tablePlayerCount,
      finishRank: params.finishRank,
      point: params.point,
    });
    this.#finishRank = validated.finishRank();
    this.#point = validated.point();
  }

  /**
   * 永続化およびJSON出力用のフリー半荘レコードへ変換する。
   * @param {string} freeSessionId 所属するフリー対局セッションID
   * @returns {{
   *   id: string,
   *   freeSessionId: string,
   *   gameNumber: number,
   *   finishRank: number,
   *   point: number
   * }} フリー半荘レコード
   */
  toRecord(freeSessionId) {
    if (typeof freeSessionId !== 'string' || freeSessionId.trim().length === 0) {
      throw new Error('フリー半荘レコード生成には非空のフリー対局セッションIDが必須である');
    }
    return {
      id: this.#id,
      freeSessionId: freeSessionId.trim(),
      gameNumber: this.#gameNumber,
      finishRank: this.#finishRank,
      point: this.#point.value(),
    };
  }
}
