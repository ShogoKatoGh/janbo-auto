import { FreeGame } from './FreeGame.js';
import { FreeRule } from './FreeRule.js';
import { FreeRuleList } from './FreeRuleList.js';
import { FreeSettlementResult } from './FreeSettlementResult.js';
import { GameDate } from './GameDate.js';
import { GameFormat } from './GameFormat.js';
import { PointAmount } from './PointAmount.js';

/**
 * 1件のフリー対局セッションを表すヘッダ結果クラスである。
 * 対局日、適用フリー計算ルールID（参照証跡）、凍結保存したルール名・卓人数・単価群、セッション合計チップ枚数、手動指定ゲーム代合計、メモ、および配下フリー半荘一覧を保持し、更新制約・半荘CRUD・連番再採番・個人収支集計を担う。
 */
export class FreeSession {
  /** @type {string} */
  #id;
  /** @type {GameDate} */
  #date;
  /** @type {string} */
  #freeRuleId;
  /** @type {string} */
  #appliedRuleName;
  /** @type {4|3} */
  #tablePlayerCount;
  /** @type {PointAmount} */
  #rate;
  /** @type {PointAmount} */
  #chipPrice;
  /** @type {PointAmount} */
  #gameFee;
  /** @type {PointAmount} */
  #topPrizeFee;
  /** @type {number} */
  #chipDelta;
  /** @type {PointAmount|null} */
  #manualTotalFee;
  /** @type {string} */
  #memo;
  /** @type {FreeGame[]} */
  #games;

  /**
   * フリー対局セッションの全属性と配下フリー半荘を検証してオブジェクトを生成する。
   * 卓人数（`4` または `3`）、0P以上の整数単価群、符号付き整数のチップ増減枚数、`null` または0P以上整数の手動ゲーム代合計、およびフリー半荘のID一意性・1始まり連番・着順範囲整合性を検証する。
   * @param {{
   *   id: string,
   *   date: string|Date|GameDate,
   *   freeRuleId: string,
   *   appliedRuleName: string,
   *   tablePlayerCount: 4|3,
   *   rate: number|PointAmount,
   *   chipPrice: number|PointAmount,
   *   gameFee: number|PointAmount,
   *   topPrizeFee: number|PointAmount,
   *   chipDelta?: number,
   *   manualTotalFee?: number|PointAmount|null,
   *   memo?: string,
   *   games?: Array<FreeGame|object>
   * }} params フリー対局セッション定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー対局セッション定義オブジェクトが必須である');
    }
    const {
      id,
      date,
      freeRuleId,
      appliedRuleName,
      tablePlayerCount,
      rate,
      chipPrice,
      gameFee,
      topPrizeFee,
      chipDelta = 0,
      manualTotalFee = null,
      memo = '',
      games = [],
    } = params;

    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new Error('フリー対局セッションIDは非空文字列である必要がある');
    }
    const parsedDate = new GameDate(date);
    if (typeof freeRuleId !== 'string' || freeRuleId.trim().length === 0) {
      throw new Error('適用フリー計算ルールIDは非空文字列である必要がある');
    }
    if (typeof appliedRuleName !== 'string' || appliedRuleName.trim().length === 0) {
      throw new Error('適用ルール名は非空文字列である必要がある');
    }
    if (
      typeof tablePlayerCount !== 'number' ||
      !Number.isSafeInteger(tablePlayerCount) ||
      (tablePlayerCount !== 4 && tablePlayerCount !== 3)
    ) {
      throw new Error(`フリー対局の卓人数は4または3である必要がある: ${String(tablePlayerCount)}`);
    }
    if (typeof chipDelta !== 'number' || !Number.isSafeInteger(chipDelta)) {
      throw new Error(`チップ増減枚数は1枚単位の整数である必要がある: ${String(chipDelta)}`);
    }
    if (typeof memo !== 'string') {
      throw new Error('対局メモは文字列である必要がある');
    }
    if (!Array.isArray(games)) {
      throw new Error('フリー半荘一覧は配列である必要がある');
    }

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

    const parsedGames = [];
    const seenGameIds = new Set();
    for (const rawGame of games) {
      let game;
      if (rawGame instanceof FreeGame) {
        if (rawGame.tablePlayerCount() !== tablePlayerCount) {
          throw new Error(
            `フリー半荘の卓人数がセッションと一致しない: 半荘=${rawGame.tablePlayerCount()}, セッション=${tablePlayerCount}`
          );
        }
        game = rawGame;
      } else {
        if (!rawGame || typeof rawGame !== 'object' || Array.isArray(rawGame)) {
          throw new Error('フリー半荘レコードが不正である');
        }
        if (
          rawGame.tablePlayerCount !== undefined &&
          rawGame.tablePlayerCount !== tablePlayerCount
        ) {
          throw new Error(
            `フリー半荘の卓人数がセッションと一致しない: 半荘=${String(rawGame.tablePlayerCount)}, セッション=${tablePlayerCount}`
          );
        }
        game = new FreeGame({ ...rawGame, tablePlayerCount });
      }
      if (seenGameIds.has(game.id())) {
        throw new Error(`フリー半荘IDが重複している: ${game.id()}`);
      }
      seenGameIds.add(game.id());
      parsedGames.push(game);
    }

    parsedGames.sort((a, b) => a.gameNumber() - b.gameNumber());
    for (let idx = 0; idx < parsedGames.length; idx += 1) {
      if (parsedGames[idx].gameNumber() !== idx + 1) {
        throw new Error(
          `フリー半荘順番号が1からの連番になっていない: 期待=${idx + 1}, 実際=${parsedGames[idx].gameNumber()}`
        );
      }
    }

    this.#id = id.trim();
    this.#date = parsedDate;
    this.#freeRuleId = freeRuleId.trim();
    this.#appliedRuleName = appliedRuleName.trim();
    this.#tablePlayerCount = tablePlayerCount;
    this.#rate = rateAmount;
    this.#chipPrice = chipPriceAmount;
    this.#gameFee = gameFeeAmount;
    this.#topPrizeFee = topPrizeFeeAmount;
    this.#chipDelta = Object.is(chipDelta, -0) ? 0 : chipDelta;
    this.#manualTotalFee = manualFeeAmount;
    this.#memo = memo;
    this.#games = parsedGames;
  }

  /**
   * フリー対局セッション識別子を返す。
   * @returns {string} フリー対局セッションID
   */
  id() {
    return this.#id;
  }

  /**
   * 対局日（`YYYY-MM-DD` 文字列）を返す。
   * @returns {string} 対局日文字列
   */
  date() {
    return this.#date.toIsoString();
  }

  /**
   * 対局日の日付小粒オブジェクトを返す。
   * @returns {GameDate} 対局日オブジェクト
   */
  gameDate() {
    return this.#date;
  }

  /**
   * 参照元のフリー計算ルールID（参照証跡）を返す。
   * @returns {string} フリー計算ルールID
   */
  freeRuleId() {
    return this.#freeRuleId;
  }

  /**
   * 凍結保存された適用ルール名を返す。
   * @returns {string} 適用ルール名
   */
  appliedRuleName() {
    return this.#appliedRuleName;
  }

  /**
   * 凍結保存された卓人数（`4` または `3`）を返す。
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
   * 卓人数に対応する形式バッジ文言（`フリー` または `三麻フリー`）を返す。
   * @returns {'フリー'|'三麻フリー'} 形式バッジ文言
   */
  badgeLabel() {
    return this.#tablePlayerCount === 3 ? '三麻フリー' : 'フリー';
  }

  /**
   * 1ptあたりの換算値（`P/pt`）を整数で返す。
   * @returns {number} 換算値（P/pt）
   */
  rate() {
    return this.#rate.value();
  }

  /**
   * 1ptあたりの換算値（`P/pt`）のポイント量オブジェクトを返す。
   * @returns {PointAmount} 換算値オブジェクト
   */
  rateAmount() {
    return this.#rate;
  }

  /**
   * チップ1枚あたりの換算値（`P/枚`）を整数で返す。
   * @returns {number} チップ換算値（P/枚）
   */
  chipPrice() {
    return this.#chipPrice.value();
  }

  /**
   * チップ1枚あたりの換算値（`P/枚`）のポイント量オブジェクトを返す。
   * @returns {PointAmount} チップ換算値オブジェクト
   */
  chipPriceAmount() {
    return this.#chipPrice;
  }

  /**
   * 1半荘あたりのゲーム代単価（`P/半荘`）を整数で返す。
   * @returns {number} ゲーム代単価（P/半荘）
   */
  gameFee() {
    return this.#gameFee.value();
  }

  /**
   * 1半荘あたりのゲーム代単価（`P/半荘`）のポイント量オブジェクトを返す。
   * @returns {PointAmount} ゲーム代単価オブジェクト
   */
  gameFeeAmount() {
    return this.#gameFee;
  }

  /**
   * 1着1回あたりのトップ賞単価（`P/回`）を整数で返す。
   * @returns {number} トップ賞単価（P/回）
   */
  topPrizeFee() {
    return this.#topPrizeFee.value();
  }

  /**
   * 1着1回あたりのトップ賞単価（`P/回`）のポイント量オブジェクトを返す。
   * @returns {PointAmount} トップ賞単価オブジェクト
   */
  topPrizeFeeAmount() {
    return this.#topPrizeFee;
  }

  /**
   * セッション合計のチップ増減枚数を返す。
   * @returns {number} チップ増減枚数
   */
  chipDelta() {
    return this.#chipDelta;
  }

  /**
   * 手動指定ゲーム代合計（`P`）を整数または `null` で返す。
   * @returns {number|null} 手動指定ゲーム代合計または `null`
   */
  manualTotalFee() {
    return this.#manualTotalFee !== null ? this.#manualTotalFee.value() : null;
  }

  /**
   * 手動指定ゲーム代合計のポイント量オブジェクトまたは `null` を返す。
   * @returns {PointAmount|null} 手動指定ゲーム代合計オブジェクトまたは `null`
   */
  manualTotalFeeAmount() {
    return this.#manualTotalFee;
  }

  /**
   * 任意メモ文字列を返す。
   * @returns {string} メモ文字列
   */
  memo() {
    return this.#memo;
  }

  /**
   * 登録済みフリー半荘件数を返す。
   * @returns {number} 半荘数
   */
  gameCount() {
    return this.#games.length;
  }

  /**
   * 半荘順番号の昇順でフリー半荘を走査する反復子を返す。
   * @returns {Iterator<FreeGame>} フリー半荘反復子
   */
  gamesIterable() {
    return this.#games[Symbol.iterator]();
  }

  /**
   * 指定IDのフリー半荘が本セッションに含まれるかを判定する。
   * @param {string} gameId フリー半荘ID
   * @returns {boolean} 含まれていれば `true`
   */
  hasGameId(gameId) {
    return this.#games.some((game) => game.id() === gameId);
  }

  /**
   * 指定IDのフリー半荘を取得する。不在時は対象不在エラーを送出する。
   * @param {string} gameId フリー半荘ID
   * @returns {FreeGame} 該当フリー半荘
   */
  gameById(gameId) {
    const found = this.#games.find((game) => game.id() === gameId);
    if (!found) {
      throw new Error(`指定されたフリー半荘が存在しない: ${String(gameId)}`);
    }
    return found;
  }

  /**
   * `RULE-FREE-003` に従い、フリー対局設定（対局日・ルール変更・ゲーム代単価・トップ賞単価・メモ）を検証のうえ更新する。
   * ルール変更時は新ルールの名称・卓人数・換算・チップ・ゲーム代単価・トップ賞単価を反映し、半荘が1件以上登録済みの場合は卓人数が異なるルールへの変更を禁止する。
   * @param {{
   *   date?: string|Date|GameDate,
   *   freeRuleId?: string,
   *   gameFee?: number|PointAmount,
   *   topPrizeFee?: number|PointAmount,
   *   memo?: string
   * }} params 更新パラメータ
   * @param {FreeRuleList} freeRuleList 検証用のフリー計算ルール台帳
   */
  updateSettings(params, freeRuleList) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー対局設定更新パラメータが必須である');
    }
    if (!(freeRuleList instanceof FreeRuleList)) {
      throw new Error('フリー計算ルール台帳は FreeRuleList インスタンスである必要がある');
    }

    const nextDate = params.date !== undefined ? new GameDate(params.date) : this.#date;
    const nextMemo = params.memo !== undefined ? params.memo : this.#memo;
    if (typeof nextMemo !== 'string') {
      throw new Error('対局メモは文字列である必要がある');
    }

    let nextFreeRuleId = this.#freeRuleId;
    let nextAppliedRuleName = this.#appliedRuleName;
    let nextTablePlayerCount = this.#tablePlayerCount;
    let nextRate = this.#rate;
    let nextChipPrice = this.#chipPrice;
    let nextGameFee = this.#gameFee;
    let nextTopPrizeFee = this.#topPrizeFee;

    const ruleChanged =
      params.freeRuleId !== undefined &&
      (typeof params.freeRuleId !== 'string' || params.freeRuleId.trim() !== this.#freeRuleId);

    if (ruleChanged) {
      if (typeof params.freeRuleId !== 'string' || params.freeRuleId.trim().length === 0) {
        throw new Error('適用フリー計算ルールIDは非空文字列である必要がある');
      }
      const nextRule = freeRuleList.getById(params.freeRuleId.trim());
      if (this.#games.length > 0 && nextRule.tablePlayerCount() !== this.#tablePlayerCount) {
        throw new Error(
          `半荘が登録されているため卓人数が異なるフリー計算ルールへは変更できない: 現在=${this.#tablePlayerCount}人, 変更先=${nextRule.tablePlayerCount()}人`
        );
      }
      nextFreeRuleId = nextRule.id();
      nextAppliedRuleName = nextRule.name();
      nextTablePlayerCount = nextRule.tablePlayerCount();
      nextRate = nextRule.rateAmount();
      nextChipPrice = nextRule.chipPriceAmount();
      nextGameFee = nextRule.gameFeeAmount();
      nextTopPrizeFee = nextRule.topPrizeFeeAmount();
    }

    if (params.gameFee !== undefined) {
      nextGameFee =
        params.gameFee instanceof PointAmount
          ? new PointAmount(params.gameFee.value(), { nonNegative: true, label: 'ゲーム代単価' })
          : new PointAmount(params.gameFee, { nonNegative: true, label: 'ゲーム代単価' });
    }
    if (params.topPrizeFee !== undefined) {
      nextTopPrizeFee =
        params.topPrizeFee instanceof PointAmount
          ? new PointAmount(params.topPrizeFee.value(), { nonNegative: true, label: 'トップ賞単価' })
          : new PointAmount(params.topPrizeFee, { nonNegative: true, label: 'トップ賞単価' });
    }

    this.#date = nextDate;
    this.#freeRuleId = nextFreeRuleId;
    this.#appliedRuleName = nextAppliedRuleName;
    this.#tablePlayerCount = nextTablePlayerCount;
    this.#rate = nextRate;
    this.#chipPrice = nextChipPrice;
    this.#gameFee = nextGameFee;
    this.#topPrizeFee = nextTopPrizeFee;
    this.#memo = nextMemo;
  }

  /**
   * 換算（`P/pt`）を0P以上の整数で更新する。
   * @param {number|PointAmount} rate 新しい換算値
   */
  updateRate(rate) {
    this.#rate =
      rate instanceof PointAmount
        ? new PointAmount(rate.value(), { nonNegative: true, label: '換算' })
        : new PointAmount(rate, { nonNegative: true, label: '換算' });
  }

  /**
   * チップ換算（`P/枚`）を0P以上の整数で更新する。
   * @param {number|PointAmount} chipPrice 新しいチップ換算値
   */
  updateChipPrice(chipPrice) {
    this.#chipPrice =
      chipPrice instanceof PointAmount
        ? new PointAmount(chipPrice.value(), { nonNegative: true, label: 'チップ換算' })
        : new PointAmount(chipPrice, { nonNegative: true, label: 'チップ換算' });
  }

  /**
   * セッション合計のチップ増減枚数を符号付き整数で更新する。
   * @param {number} chipDelta チップ増減枚数
   */
  updateChipDelta(chipDelta) {
    if (typeof chipDelta !== 'number' || !Number.isSafeInteger(chipDelta)) {
      throw new Error(`チップ増減枚数は1枚単位の整数である必要がある: ${String(chipDelta)}`);
    }
    this.#chipDelta = Object.is(chipDelta, -0) ? 0 : chipDelta;
  }

  /**
   * ゲーム代合計の手動上書き値を `null`（自動計算へ戻す）または0P以上の整数で更新する。
   * @param {number|PointAmount|null} amountOrNull 手動上書きゲーム代合計または `null`
   */
  updateManualTotalFee(amountOrNull) {
    if (amountOrNull === null) {
      this.#manualTotalFee = null;
      return;
    }
    this.#manualTotalFee =
      amountOrNull instanceof PointAmount
        ? new PointAmount(amountOrNull.value(), {
            nonNegative: true,
            label: 'ゲーム代合計（手動上書き）',
          })
        : new PointAmount(amountOrNull, {
            nonNegative: true,
            label: 'ゲーム代合計（手動上書き）',
          });
  }

  /**
   * フリー半荘を末尾へ1件追加し、追加された半荘を返す。
   * ID重複および卓人数に応じた着順・0.1ptスコア制約を検証する。
   * @param {{ id: string, finishRank: number, point: number|import('./PointValue.js').PointValue }} params 半荘入力
   * @returns {FreeGame} 追加されたフリー半荘
   */
  addGame(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('フリー半荘追加パラメータが必須である');
    }
    const game = new FreeGame({
      id: params.id,
      gameNumber: this.#games.length + 1,
      tablePlayerCount: this.#tablePlayerCount,
      finishRank: params.finishRank,
      point: params.point,
    });
    if (this.hasGameId(game.id())) {
      throw new Error(`フリー半荘IDが重複している: ${game.id()}`);
    }
    this.#games.push(game);
    return game;
  }

  /**
   * 既存のフリー半荘の着順・スコアを検証のうえ更新して返す。
   * 存在しないフリー半荘IDが指定された場合は対象不在エラーを送出する。
   * @param {string} gameId 更新対象のフリー半荘ID
   * @param {{ finishRank: number, point: number|import('./PointValue.js').PointValue }} params 更新パラメータ
   * @returns {FreeGame} 更新後のフリー半荘
   */
  updateGame(gameId, params) {
    const target = this.gameById(gameId);
    target.update(params);
    return target;
  }

  /**
   * 指定IDのフリー半荘を削除し、残存半荘の半荘順番号を1から昇順連番で再採番する（`RULE-FREE-004`）。
   * 存在しないフリー半荘IDが指定された場合は対象不在エラーを送出する。
   * @param {string} gameId 削除対象のフリー半荘ID
   */
  removeGame(gameId) {
    const index = this.#games.findIndex((game) => game.id() === gameId);
    if (index === -1) {
      throw new Error(`削除対象のフリー半荘が存在しない: ${String(gameId)}`);
    }
    this.#games.splice(index, 1);
    for (let idx = 0; idx < this.#games.length; idx += 1) {
      this.#games[idx].renumber(idx + 1);
    }
  }

  /**
   * 本フリー対局セッションの個人収支集計結果を算出して返す（`RULE-FREE-005`）。
   * @returns {FreeSettlementResult} フリー対局集計結果
   */
  settle() {
    return new FreeSettlementResult({
      sessionId: this.#id,
      sessionDate: this.#date,
      appliedRuleName: this.#appliedRuleName,
      tablePlayerCount: this.#tablePlayerCount,
      rate: this.#rate,
      chipPrice: this.#chipPrice,
      gameFee: this.#gameFee,
      topPrizeFee: this.#topPrizeFee,
      chipDelta: this.#chipDelta,
      manualTotalFee: this.#manualTotalFee,
      games: this.#games,
    });
  }

  /**
   * 本セッションの凍結ルール属性からスナップショット由来の `FreeRule` を生成して返す。
   * 参照元ルールが台帳から不在となった場合の単一フリー対局JSON出力（`RULE-FREE-008`）に用いる。
   * @returns {FreeRule} 凍結値由来のフリー計算ルール
   */
  toFreeRuleSnapshot() {
    return new FreeRule({
      id: this.#freeRuleId,
      name: this.#appliedRuleName,
      tablePlayerCount: this.#tablePlayerCount,
      isPreset: false,
      rate: this.#rate,
      chipPrice: this.#chipPrice,
      gameFee: this.#gameFee,
      topPrizeFee: this.#topPrizeFee,
    });
  }

  /**
   * 永続化およびJSON出力用の2論理データストア（フリー対局セッション・フリー半荘）レコード束へ変換する。
   * @returns {{
   *   freeSessionRecord: object,
   *   freeGameRecords: Array<object>
   * }} ストアレコード束
   */
  toStoreRecords() {
    return {
      freeSessionRecord: {
        id: this.#id,
        date: this.#date.toIsoString(),
        freeRuleId: this.#freeRuleId,
        appliedRuleName: this.#appliedRuleName,
        tablePlayerCount: this.#tablePlayerCount,
        rate: this.#rate.value(),
        chipPrice: this.#chipPrice.value(),
        gameFee: this.#gameFee.value(),
        topPrizeFee: this.#topPrizeFee.value(),
        chipDelta: this.#chipDelta,
        manualTotalFee: this.#manualTotalFee !== null ? this.#manualTotalFee.value() : null,
        memo: this.#memo,
      },
      freeGameRecords: this.#games.map((game) => game.toRecord(this.#id)),
    };
  }
}
