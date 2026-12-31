import { GameDate } from './GameDate.js';
import { GameFormat } from './GameFormat.js';
import { HalfGame } from './HalfGame.js';
import { PointAmount } from './PointAmount.js';
import { PointValue } from './PointValue.js';
import { RawScore } from './RawScore.js';
import { RuleAdjustment } from './RuleAdjustment.js';
import { ScoringRule } from './ScoringRule.js';
import { SettlementResult } from './SettlementResult.js';
import { TransferItem } from './TransferItem.js';

/**
 * 1件の対局セッションを表すヘッダ結果クラスである。
 * 対局形式（4人セット: 参加4〜6人・1半荘4人 / 3人セット: 参加3〜5人・1半荘3人）、入力方式（素点入力／ポイント入力）、計算ルール、チップ・場代立替・各自の場代負担、半荘一覧、およびポイント移動完了状態を保持し、更新制約・自動補完・集計・完了同期を担う。
 */
export class GameSession {
  /** 通算成績・対戦相手別成績の共通絞り込みでポイント入力セッションを表すフィルタ識別値 */
  static POINT_INPUT_FILTER_ID = '__point__';

  /** @type {string} */
  #id;
  /** @type {GameDate} */
  #date;
  /** @type {GameFormat} */
  #gameFormat;
  /** @type {string} */
  #memo;
  /** @type {'raw'|'point'} */
  #inputMode;
  /** @type {string|null} */
  #ruleId;
  /** @type {RuleAdjustment|null} */
  #ruleAdjustment;
  /** @type {string[]} */
  #playerIds;
  /** @type {PointAmount} */
  #rate;
  /** @type {PointAmount} */
  #chipPrice;
  /** @type {Map<string, number>} */
  #chips;
  /** @type {Map<string, PointAmount>} */
  #feePayments;
  /** @type {'equal'|'games'|'last'|'top'|'manual'} */
  #feeSplitMode;
  /** @type {Map<string, PointAmount>} */
  #manualFeeShares;
  /** @type {HalfGame[]} */
  #games;
  /** @type {TransferItem[]} */
  #settledTransfers;

  /**
   * 対局セッションの基本情報・入力方式・参加者・集計条件・半荘を検証してセッションオブジェクトを生成する。
   * 参加人数4〜6人・重複禁止、有効な日付、入力方式と計算ルールIDおよび半荘明細の整合、0P以上の整数換算値、符号付き整数の場代立替、参加人数別場代方式初期値、および移動完了ペア重複禁止を適用し、旧形式データの余分な項目は無視する。
   * @param {{
   *   id: string,
   *   date: string|Date|GameDate,
   *   memo?: string,
   *   inputMode?: 'raw'|'point',
   *   ruleId?: string|null,
   *   ruleAdjustment?: RuleAdjustment|object|null,
   *   playerIds: string[],
   *   rate: number|PointAmount,
   *   chipPrice: number|PointAmount,
   *   chips?: Record<string, number>,
   *   feePayments?: Record<string, number>,
   *   feeSplitMode?: 'equal'|'games'|'last'|'top'|'manual',
   *   manualFeeShares?: Record<string, number>,
   *   games?: Array<HalfGame|object>,
   *   settledTransfers?: Array<TransferItem|object>
   * }} params 対局セッション定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('対局セッション定義オブジェクトが必須である');
    }
    const {
      id,
      date,
      memo = '',
      inputMode = 'raw',
      ruleId = null,
      ruleAdjustment = null,
      playerIds,
      rate,
      chipPrice,
      chips = {},
      feePayments = {},
      feeSplitMode,
      manualFeeShares = {},
      games = [],
      settledTransfers = [],
    } = params;

    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new Error('対局セッションIDは非空文字列である必要がある');
    }
    if (typeof memo !== 'string') {
      throw new Error('対局メモは文字列である必要がある');
    }
    const parsedDate = new GameDate(date);
    const resolvedGameFormat = GameFormat.resolveCompatibleFrom(params);
    if (inputMode !== 'raw' && inputMode !== 'point') {
      throw new Error(`未定義の入力方式である: ${String(inputMode)}`);
    }
    let resolvedRuleId = null;
    /** @type {RuleAdjustment|null} */
    let resolvedRuleAdjustment = null;
    if (inputMode === 'raw') {
      if (typeof ruleId !== 'string' || ruleId.trim().length === 0) {
        throw new Error('適用計算ルールIDは非空文字列である必要がある');
      }
      resolvedRuleId = ruleId.trim();
      resolvedRuleAdjustment =
        ruleAdjustment === null || ruleAdjustment === undefined
          ? null
          : ruleAdjustment instanceof RuleAdjustment
            ? ruleAdjustment
            : new RuleAdjustment(ruleAdjustment);
    } else {
      if (ruleId !== null && ruleId !== undefined) {
        throw new Error(`ポイント入力の対局セッションに計算ルールIDは指定できない: ${String(ruleId)}`);
      }
      if (ruleAdjustment !== null && ruleAdjustment !== undefined) {
        throw new Error('ポイント入力の対局セッションに対局別ルール調整は指定できない');
      }
    }
    if (!Array.isArray(playerIds)) {
      throw new Error('対局参加メンバーは配列である必要がある');
    }
    resolvedGameFormat.validateParticipantCount(playerIds.length);
    const uniquePlayerIds = [];
    const seenPlayers = new Set();
    for (const pid of playerIds) {
      if (typeof pid !== 'string' || pid.trim().length === 0) {
        throw new Error(`参加メンバーIDが不正である: ${String(pid)}`);
      }
      const trimmedPid = pid.trim();
      if (seenPlayers.has(trimmedPid)) {
        throw new Error(`参加メンバーが重複している: ${trimmedPid}`);
      }
      seenPlayers.add(trimmedPid);
      uniquePlayerIds.push(trimmedPid);
    }

    const rateAmount =
      rate instanceof PointAmount
        ? new PointAmount(rate.value(), { nonNegative: true, label: '換算' })
        : new PointAmount(rate, { nonNegative: true, label: '換算' });
    const chipPriceAmount =
      chipPrice instanceof PointAmount
        ? new PointAmount(chipPrice.value(), { nonNegative: true, label: 'チップ換算' })
        : new PointAmount(chipPrice, { nonNegative: true, label: 'チップ換算' });

    const resolvedFeeSplitMode =
      feeSplitMode ?? resolvedGameFormat.defaultFeeSplitMode(uniquePlayerIds.length);
    if (!['equal', 'games', 'last', 'top', 'manual'].includes(resolvedFeeSplitMode)) {
      throw new Error(`未定義の場代割り勘方法である: ${String(resolvedFeeSplitMode)}`);
    }

    this.#id = id.trim();
    this.#date = parsedDate;
    this.#gameFormat = resolvedGameFormat;
    this.#memo = memo;
    this.#inputMode = inputMode;
    this.#ruleId = resolvedRuleId;
    this.#ruleAdjustment = resolvedRuleAdjustment;
    this.#playerIds = uniquePlayerIds;
    this.#rate = rateAmount;
    this.#chipPrice = chipPriceAmount;
    this.#feeSplitMode = resolvedFeeSplitMode;

    this.#chips = new Map();
    this.#feePayments = new Map();
    this.#manualFeeShares = new Map();
    for (const pid of this.#playerIds) {
      const chipVal = chips[pid] ?? 0;
      if (typeof chipVal !== 'number' || !Number.isSafeInteger(chipVal)) {
        throw new Error(`チップ枚数は1枚単位の整数である必要がある: ${pid}=${String(chipVal)}`);
      }
      const feePaidAmount = new PointAmount(feePayments[pid] ?? 0, {
        label: `場代立替(${pid})`,
      });
      const manualShareAmount = new PointAmount(manualFeeShares[pid] ?? 0, {
        nonNegative: true,
        label: `各自の場代負担(${pid})`,
      });
      this.#chips.set(pid, Object.is(chipVal, -0) ? 0 : chipVal);
      this.#feePayments.set(pid, feePaidAmount);
      this.#manualFeeShares.set(pid, manualShareAmount);
    }

    if (!Array.isArray(games)) {
      throw new Error('半荘一覧は配列である必要がある');
    }
    this.#games = [];
    const seenGameIds = new Set();
    for (let idx = 0; idx < games.length; idx += 1) {
      let game;
      if (games[idx] instanceof HalfGame) {
        game = games[idx];
        if (!game.gameFormat().equals(this.#gameFormat)) {
          throw new Error(
            `半荘の対局形式が対局セッションの対局形式と一致しない: 半荘=${game.gameFormat().code()}, セッション=${this.#gameFormat.code()}`
          );
        }
      } else {
        const rawGame = games[idx];
        if (rawGame && typeof rawGame === 'object' && rawGame.gameFormat !== undefined) {
          const itemFormat = GameFormat.of(rawGame.gameFormat);
          if (!itemFormat.equals(this.#gameFormat)) {
            throw new Error(
              `半荘の対局形式が対局セッションの対局形式と一致しない: 半荘=${itemFormat.code()}, セッション=${this.#gameFormat.code()}`
            );
          }
        }
        game = new HalfGame({ ...rawGame, gameFormat: this.#gameFormat });
      }
      if (game.isPointGame() !== (this.#inputMode === 'point')) {
        throw new Error(`半荘の入力方式が対局セッションの入力方式と一致しない: ${game.id()}`);
      }
      if (seenGameIds.has(game.id())) {
        throw new Error(`半荘IDが重複している: ${game.id()}`);
      }
      for (const entry of game) {
        if (!seenPlayers.has(entry.playerId())) {
          throw new Error(`半荘明細にセッション外のプレイヤーが含まれている: ${entry.playerId()}`);
        }
      }
      seenGameIds.add(game.id());
      this.#games.push(game);
    }
    this.#games.sort((a, b) => a.gameNumber() - b.gameNumber());
    for (let idx = 0; idx < this.#games.length; idx += 1) {
      if (this.#games[idx].gameNumber() !== idx + 1) {
        throw new Error(
          `半荘順番号が1からの連番になっていない: 期待=${idx + 1}, 実際=${this.#games[idx].gameNumber()}`
        );
      }
    }

    if (!Array.isArray(settledTransfers)) {
      throw new Error('ポイント移動完了状態一覧は配列である必要がある');
    }
    this.#settledTransfers = [];
    const stage1Transfers = [];
    for (const item of settledTransfers) {
      stage1Transfers.push(this.validateSettledTransferRecord(item));
    }
    const activeTransfers = stage1Transfers
      .filter((entry) => entry.keep)
      .map((entry) => entry.transfer);
    this.restoreSettledTransfers(activeTransfers);
  }

  /**
   * 対局セッション識別子を返す。
   * 一覧検索・選択中セッション管理・削除連動に用いる。
   * @returns {string} 対局セッションID
   */
  id() {
    return this.#id;
  }

  /**
   * 対局日（`YYYY-MM-DD` 文字列）を返す。
   * 共通ヘッダー・集計テキスト見出し・画面表示およびJSON出力に用いる。
   * @returns {string} 対局日文字列
   */
  date() {
    return this.#date.toIsoString();
  }

  /**
   * 対局日の日付小粒オブジェクトを返す。
   * 直近対局順の比較および日付単位の判定に用いる。
   * @returns {GameDate} 対局日オブジェクト
   */
  gameDate() {
    return this.#date;
  }

  /**
   * 対局セッションの対局形式区分（`FOUR_PLAYER` / `THREE_PLAYER`）を返す。
   * 形式別の計算・集計・表示・絞り込みに用いる。
   * @returns {GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#gameFormat;
  }

  /**
   * 対局セッションの対局形式区分コード文字列を返す。
   * 永続化・UI選択値照合に用いる。
   * @returns {'FOUR_PLAYER'|'THREE_PLAYER'} 対局形式区分コード
   */
  gameFormatCode() {
    return this.#gameFormat.code();
  }

  /**
   * 本対局セッションが3人麻雀セットかを判定する。
   * 対局一覧の「三麻」バッジ表示や形式別制御に用いる。
   * @returns {boolean} 3人麻雀セットであれば `true`
   */
  isThreePlayer() {
    return this.#gameFormat.isThreePlayer();
  }

  /**
   * 本対局セッションが対局形式の変更を許可する状態（登録済み半荘0件）かを判定する。
   * 対局設定モーダルでの対局形式選択欄の活性制御に用いる。
   * @returns {boolean} 対局形式を変更可能であれば `true`
   */
  canChangeGameFormat() {
    return this.#games.length === 0;
  }

  /**
   * 対局メモを返す。
   * 対局設定モーダルでの表示・編集に用いる。
   * @returns {string} メモ文字列
   */
  memo() {
    return this.#memo;
  }

  /**
   * 対局セッションの入力方式（`raw`: 素点入力 / `point`: ポイント入力）を返す。
   * 画面表示・入力ポップアップ構成・計算分岐・JSON出力に用いる。
   * @returns {'raw'|'point'} 入力方式
   */
  inputMode() {
    return this.#inputMode;
  }

  /**
   * 本対局セッションがポイント直接入力方式かを判定する。
   * 計算ルール欄の非表示判定および半荘入力方式の切替に用いる。
   * @returns {boolean} ポイント入力であれば `true`
   */
  isPointInput() {
    return this.#inputMode === 'point';
  }

  /**
   * 本対局セッションが入力方式の変更を許可する状態（登録済み半荘0件）かを判定する。
   * 対局設定モーダルでの入力方式選択欄の活性制御および理由案内表示に用いる。
   * @returns {boolean} 入力方式を変更可能であれば `true`
   */
  canChangeInputMode() {
    return this.#games.length === 0;
  }

  /**
   * 適用中の計算ルールIDを返す。
   * 素点入力時は計算ルールID、ポイント入力時は `null` を返す。
   * @returns {string|null} 計算ルールIDまたは `null`
   */
  ruleId() {
    return this.#ruleId;
  }

  /**
   * 本対局セッション固有のルール調整オブジェクトを返す。
   * ポイント入力時またはベース計算ルールそのままの未調整時は `null` を返す。
   * @returns {RuleAdjustment|null} 対局別ルール調整または `null`
   */
  ruleAdjustment() {
    return this.#ruleAdjustment;
  }

  /**
   * 本対局セッションに対局別ルール調整が設定されているかを判定する。
   * ヘッダーの「（調整あり）」表示および実効ルール解決に用いる。
   * @returns {boolean} 対局別ルール調整があれば `true`
   */
  hasRuleAdjustment() {
    return this.#ruleAdjustment !== null;
  }

  /**
   * 計算ルール台帳から本セッションに適用すべき実効計算ルールを解決して返す。
   * ポイント入力時は `null` を返し、素点入力時は台帳から取得したベースルールの対局形式一致を検証のうえ対局別ルール調整を適用して返す。
   * @param {import('./ScoringRuleList.js').ScoringRuleList} ruleList 計算ルール台帳
   * @returns {ScoringRule|null} 実効計算ルールまたは `null`
   */
  resolveRule(ruleList) {
    if (this.#inputMode === 'point') {
      return null;
    }
    const baseRule = ruleList.getById(this.#ruleId);
    if (!baseRule.gameFormat().equals(this.#gameFormat)) {
      throw new Error(
        `対局セッションと計算ルールの対局形式が一致しない: セッション=${this.#gameFormat.code()}, ルール=${baseRule.gameFormat().code()}`
      );
    }
    return this.#ruleAdjustment !== null ? this.#ruleAdjustment.applyTo(baseRule) : baseRule;
  }

  /**
   * 1ptあたりの換算値（整数P）を返す。
   * 画面表示および設定参照に用いる。
   * @returns {number} 換算値（P/pt）
   */
  rate() {
    return this.#rate.value();
  }

  /**
   * チップ1枚あたりの換算値（整数P）を返す。
   * 画面表示および設定参照に用いる。
   * @returns {number} チップ換算値（P/枚）
   */
  chipPrice() {
    return this.#chipPrice.value();
  }

  /**
   * 現在の場代割り勘方法を返す。
   * 場代配分計算および集計画面の表示選択状態に用いる。
   * @returns {'equal'|'games'|'last'|'top'|'manual'} 場代割り勘方法
   */
  feeSplitMode() {
    return this.#feeSplitMode;
  }

  /**
   * 参加メンバー人数（4人セット `4〜6人` / 3人セット `3〜5人`）を返す。
   * 抜け番有無の判定などに用いる。
   * @returns {number} 参加メンバー数
   */
  participantCount() {
    return this.#playerIds.length;
  }

  /**
   * 登録済み半荘数を返す。
   * 持ち点変更制限判定や集計に用いる。
   * @returns {number} 半荘数
   */
  gameCount() {
    return this.#games.length;
  }

  /**
   * 指定プレイヤーが本セッションの参加メンバーに含まれるかを判定する。
   * プレイヤー台帳の削除保護および入力検証に用いる。
   * @param {string} playerId プレイヤーID
   * @returns {boolean} 参加者であれば `true`
   */
  hasParticipant(playerId) {
    return this.#playerIds.includes(playerId);
  }

  /**
   * 参加メンバーIDを参加登録順で走査する反復子を返す。
   * 描画や集計での安全な反復アクセスに用いる。
   * @returns {Iterator<string>} 参加プレイヤーID反復子
   */
  participantIdsIterable() {
    return this.#playerIds[Symbol.iterator]();
  }

  /**
   * 半荘を半荘順番号昇順で走査する反復子を返す。
   * スコア帳描画および集計計算に用いる。
   * @returns {Iterator<HalfGame>} 半荘反復子
   */
  gamesIterable() {
    return this.#games[Symbol.iterator]();
  }

  /**
   * 指定IDの半荘を取得する。
   * 存在しない半荘IDが指定された場合は対象不在エラーを送出する。
   * @param {string} gameId 半荘ID
   * @returns {HalfGame} 該当半荘
   */
  gameById(gameId) {
    const found = this.#games.find((game) => game.id() === gameId);
    if (!found) {
      throw new Error(`指定された半荘が存在しない: ${String(gameId)}`);
    }
    return found;
  }

  /**
   * 指定IDの半荘を本セッションが保持しているかを判定する。
   * 対局JSONインポート時のセッション横断半荘ID重複回避に用いる。
   * @param {string} gameId 半荘ID
   * @returns {boolean} 保持していれば `true`
   */
  hasGameId(gameId) {
    return this.#games.some((game) => game.id() === gameId);
  }

  /**
   * 指定参加者のチップ増減枚数を返す。
   * 非参加者が指定された場合はエラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {number} チップ増減枚数
   */
  chipOf(playerId) {
    if (!this.#chips.has(playerId)) {
      throw new Error(`セッション外のプレイヤーのチップは参照できない: ${String(playerId)}`);
    }
    return this.#chips.get(playerId);
  }

  /**
   * 指定参加者の場代立替を返す。
   * 非参加者が指定された場合はエラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {number} 場代立替（P）
   */
  feePaidOf(playerId) {
    if (!this.#feePayments.has(playerId)) {
      throw new Error(`セッション外のプレイヤーの場代立替は参照できない: ${String(playerId)}`);
    }
    return this.#feePayments.get(playerId).value();
  }

  /**
   * 指定参加者の各自の場代負担（手動指定）を返す。
   * 非参加者が指定された場合はエラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {number} 各自の場代負担（P）
   */
  manualFeeShareOf(playerId) {
    if (!this.#manualFeeShares.has(playerId)) {
      throw new Error(`セッション外の各自の場代負担は参照できない: ${String(playerId)}`);
    }
    return this.#manualFeeShares.get(playerId).value();
  }

  /**
   * 指定プレイヤーが本セッション内で対局または集計実績を持つかを判定する。
   * 既存半荘への参加、またはチップ・場代立替・各自の場代負担のいずれかが非ゼロであれば `true` を返す。
   * @param {string} playerId プレイヤーID
   * @returns {boolean} 実績を保持していれば `true`
   */
  hasPlayerActivity(playerId) {
    if (this.#games.some((game) => game.hasPlayer(playerId))) {
      return true;
    }
    if ((this.#chips.get(playerId) ?? 0) !== 0) {
      return true;
    }
    const feePaid = this.#feePayments.get(playerId);
    if (feePaid && !feePaid.isZero()) {
      return true;
    }
    const manualShare = this.#manualFeeShares.get(playerId);
    if (manualShare && !manualShare.isZero()) {
      return true;
    }
    return false;
  }

  /**
   * 指定プレイヤーが参加者または半荘明細として本セッションから参照されているかを判定する。
   * プレイヤー台帳の削除保護チェックに用いる。
   * @param {string} playerId プレイヤーID
   * @returns {boolean} 参照されていれば `true`
   */
  referencesPlayer(playerId) {
    return this.hasParticipant(playerId) || this.#games.some((game) => game.hasPlayer(playerId));
  }

  /**
   * 次に入力する半荘の初期参加メンバー（4人セット `4人` / 3人セット `3人`）をセッションの参加登録順（スコア帳列順）で返す。
   * 初回半荘はセッション先頭の所定人数、2戦目以降は直前半荘の参加メンバーをスコア帳列順で初期選択とする。
   * @param {import('./PlayerList.js').PlayerList} playerList プレイヤー台帳
   * @returns {import('./PlayerList.js').PlayerList} 初期参加メンバーのプレイヤー一覧
   */
  defaultNextParticipants(playerList) {
    if (this.#games.length === 0) {
      return playerList.selectByIds(this.#playerIds.slice(0, this.#gameFormat.tableSize()));
    }
    const lastGame = this.#games[this.#games.length - 1];
    const lastIds = this.#playerIds.filter((pid) => lastGame.hasPlayer(pid));
    return playerList.selectByIds(lastIds);
  }

  /**
   * インライン半荘入力行の百点単位素点入力を検証し、最後1人手前（4人セットは3人 / 3人セットは2人）入力完了時の最後1人自動計算・連動再計算および空欄復帰クリアを行う。
   * 手動入力済みが `tableSize - 1` 人の場合は未入力または未編集自動入力の残り1人を算出し、それ未満へ戻った場合は未編集自動入力項目を空欄へクリアする。
   * @param {Array<{
   *   playerId: string,
   *   hundredsInput: string|null,
   *   autoFilled?: boolean,
   *   manuallyEdited?: boolean
   * }>} draftInputs 参加メンバー分のインライン入力ドラフト
   * @param {ScoringRule} rule 適用計算ルール
   * @returns {{
   *   entries: Array<{
   *     playerId: string,
   *     hundredsInput: string|null,
   *     rawScore: RawScore|null,
   *     autoFilled: boolean,
   *     manuallyEdited: boolean
   *   }>,
   *   expectedSum: RawScore,
   *   rawSum: RawScore|null,
   *   diff: number|null,
   *   isReady: boolean
   * }} 再計算後のインラインドラフト結果
   */
  recalculateInlineDraft(draftInputs, rule) {
    if (!(rule instanceof ScoringRule)) {
      throw new Error('適用ルールは ScoringRule インスタンスである必要がある');
    }
    if (!rule.gameFormat().equals(this.#gameFormat)) {
      throw new Error(
        `対局セッションと計算ルールの対局形式が一致しない: セッション=${this.#gameFormat.code()}, ルール=${rule.gameFormat().code()}`
      );
    }
    const tableSize = this.#gameFormat.tableSize();
    if (!Array.isArray(draftInputs) || draftInputs.length !== tableSize) {
      throw new Error(
        `半荘参加メンバーは${tableSize}人選択する必要がある: 選択人数=${Array.isArray(draftInputs) ? draftInputs.length : '不正'}`
      );
    }

    const seen = new Set();
    const items = [];
    for (const draft of draftInputs) {
      if (!this.hasParticipant(draft.playerId)) {
        throw new Error(`セッション外のプレイヤーは半荘へ参加できない: ${String(draft.playerId)}`);
      }
      if (seen.has(draft.playerId)) {
        throw new Error(`半荘参加メンバーが重複している: ${draft.playerId}`);
      }
      seen.add(draft.playerId);

      const autoFilled = Boolean(draft.autoFilled);
      const manuallyEdited = Boolean(draft.manuallyEdited);
      const rawText = draft.hundredsInput === null || draft.hundredsInput === undefined ? '' : String(draft.hundredsInput);
      const hasInput = rawText.length > 0;
      const parsedScore = hasInput ? new RawScore(rawText, { unit: 'hundreds' }) : null;

      items.push({
        playerId: draft.playerId,
        hundredsInput: hasInput ? rawText : null,
        rawScore: parsedScore,
        autoFilled,
        manuallyEdited,
      });
    }

    const expectedSum = rule.expectedTotalScore();
    const manualFilled = items.filter(
      (item) => item.rawScore !== null && (!item.autoFilled || item.manuallyEdited)
    );
    const autoTargetCandidates = items.filter(
      (item) => item.rawScore === null || (item.autoFilled && !item.manuallyEdited)
    );

    if (manualFilled.length === tableSize - 1 && autoTargetCandidates.length === 1) {
      let filledSum = new RawScore(0);
      for (const item of manualFilled) {
        filledSum = filledSum.add(item.rawScore);
      }
      const lastScore = expectedSum.subtract(filledSum);
      const target = autoTargetCandidates[0];
      target.rawScore = lastScore;
      target.hundredsInput = lastScore.toHundredsString();
      target.autoFilled = true;
      target.manuallyEdited = false;
    } else {
      for (const item of items) {
        if (item.autoFilled && !item.manuallyEdited) {
          item.hundredsInput = null;
          item.rawScore = null;
          item.autoFilled = false;
        }
      }
    }

    const allFilled = items.every((item) => item.rawScore !== null);
    let rawSum = null;
    let diff = null;
    if (allFilled) {
      rawSum = items.reduce((acc, item) => acc.add(item.rawScore), new RawScore(0));
      diff = rawSum.subtract(expectedSum).value();
    }

    return {
      entries: items,
      expectedSum,
      rawSum,
      diff,
      isReady: allFilled && diff === 0,
    };
  }

  /**
   * 合計差分が生じている状態で直前編集欄以外の入力欄へフォーカスが入った時点で残り素点を自動計算・自動入力する。
   * 対象以外の全員が有効な素点入力済みかつ現在の合計が所定合計（`持ち点 × tableSize`）と一致しない場合のみ対象欄を更新し、`-` 入力途中の欄および直前編集欄は上書きしない。
   * @param {Array<{
   *   playerId: string,
   *   hundredsInput: string|null,
   *   autoFilled?: boolean,
   *   manuallyEdited?: boolean
   * }>} draftInputs 参加メンバー分の入力ドラフト
   * @param {string} targetPlayerId フォーカスが入ったプレイヤーID
   * @param {ScoringRule} rule 適用計算ルール
   * @param {{ lastEditedPlayerId?: string|null }} [options] 直前編集プレイヤーIDオプション
   * @returns {{
   *   filled: boolean,
   *   entries: Array<{ playerId: string, hundredsInput: string|null, rawScore: RawScore|null, autoFilled: boolean, manuallyEdited: boolean }>,
   *   expectedSum: RawScore,
   *   rawSum: RawScore|null,
   *   diff: number|null,
   *   isReady: boolean
   * }} フォーカス補完後のドラフト計算結果
   */
  fillFocusedDraftSlot(draftInputs, targetPlayerId, rule, options = {}) {
    if (!(rule instanceof ScoringRule)) {
      throw new Error('適用ルールは ScoringRule インスタンスである必要がある');
    }
    if (!rule.gameFormat().equals(this.#gameFormat)) {
      throw new Error(
        `対局セッションと計算ルールの対局形式が一致しない: セッション=${this.#gameFormat.code()}, ルール=${rule.gameFormat().code()}`
      );
    }
    const tableSize = this.#gameFormat.tableSize();
    if (!Array.isArray(draftInputs) || draftInputs.length !== tableSize) {
      throw new Error(
        `半荘参加メンバーは${tableSize}人選択する必要がある: 選択人数=${Array.isArray(draftInputs) ? draftInputs.length : '不正'}`
      );
    }

    const lastEditedPlayerId = options?.lastEditedPlayerId ?? null;
    const seen = new Set();
    const items = [];
    let targetItem = null;
    for (const draft of draftInputs) {
      if (!this.hasParticipant(draft.playerId)) {
        throw new Error(`セッション外のプレイヤーは半荘へ参加できない: ${String(draft.playerId)}`);
      }
      if (seen.has(draft.playerId)) {
        throw new Error(`半荘参加メンバーが重複している: ${draft.playerId}`);
      }
      seen.add(draft.playerId);

      const rawText = draft.hundredsInput === null || draft.hundredsInput === undefined ? '' : String(draft.hundredsInput).trim();
      const hasInput = rawText.length > 0 && rawText !== '-';
      const parsedScore = hasInput ? new RawScore(rawText, { unit: 'hundreds' }) : null;
      const item = {
        playerId: draft.playerId,
        hundredsInput: rawText.length > 0 ? rawText : null,
        rawScore: parsedScore,
        autoFilled: Boolean(draft.autoFilled),
        manuallyEdited: Boolean(draft.manuallyEdited),
      };
      if (draft.playerId === targetPlayerId) {
        targetItem = item;
      }
      items.push(item);
    }

    if (!targetItem) {
      throw new Error(`フォーカス対象プレイヤーが参加${tableSize}人に含まれない: ${String(targetPlayerId)}`);
    }

    const expectedSum = rule.expectedTotalScore();
    const others = items.filter((item) => item.playerId !== targetPlayerId);
    const allOthersValid = others.every((item) => item.rawScore !== null);
    const isTargetSignOnly = targetItem.hundredsInput === '-';
    const isLastEdited = lastEditedPlayerId !== null && targetPlayerId === lastEditedPlayerId;

    let filled = false;
    if (allOthersValid && !isTargetSignOnly && !isLastEdited) {
      const currentAllValid = targetItem.rawScore !== null;
      const currentSum = currentAllValid
        ? items.reduce((acc, item) => acc.add(item.rawScore), new RawScore(0))
        : null;
      const hasDiff = !currentAllValid || !currentSum.equals(expectedSum);

      if (hasDiff) {
        let othersSum = new RawScore(0);
        for (const item of others) {
          othersSum = othersSum.add(item.rawScore);
        }
        const remaining = expectedSum.subtract(othersSum);
        targetItem.rawScore = remaining;
        targetItem.hundredsInput = remaining.toHundredsString();
        targetItem.autoFilled = true;
        targetItem.manuallyEdited = false;
        filled = true;
      }
    }

    const allFilled = items.every((item) => item.rawScore !== null);
    let rawSum = null;
    let diff = null;
    if (allFilled) {
      rawSum = items.reduce((acc, item) => acc.add(item.rawScore), new RawScore(0));
      diff = rawSum.subtract(expectedSum).value();
    }

    return {
      filled,
      entries: items,
      expectedSum,
      rawSum,
      diff,
      isReady: allFilled && diff === 0,
    };
  }

  /**
   * ポイント直接入力の半荘入力ドラフトを検証し、最後1人手前（4人セットは3人 / 3人セットは2人）入力完了時の最後1人自動計算（合計0.0pt）・連動再計算および空欄復帰クリアを行う。
   * 手動入力済みが `tableSize - 1` 人の場合は未入力または未編集自動入力の残り1人へ `- Σ(入力済みポイント)` を算出し、それ未満へ戻った場合は未編集自動入力項目を空欄へクリアする。
   * @param {Array<{
   *   playerId: string,
   *   pointInput: string|null,
   *   autoFilled?: boolean,
   *   manuallyEdited?: boolean
   * }>} draftInputs 参加メンバー分のポイント入力ドラフト
   * @returns {{
   *   entries: Array<{
   *     playerId: string,
   *     pointInput: string|null,
   *     pointValue: PointValue|null,
   *     autoFilled: boolean,
   *     manuallyEdited: boolean
   *   }>,
   *   pointSum: PointValue|null,
   *   isReady: boolean
   * }} 再計算後のポイント入力ドラフト結果
   */
  recalculatePointInlineDraft(draftInputs) {
    const tableSize = this.#gameFormat.tableSize();
    if (!Array.isArray(draftInputs) || draftInputs.length !== tableSize) {
      throw new Error(
        `半荘参加メンバーは${tableSize}人選択する必要がある: 選択人数=${Array.isArray(draftInputs) ? draftInputs.length : '不正'}`
      );
    }

    const seen = new Set();
    const items = [];
    for (const draft of draftInputs) {
      if (!this.hasParticipant(draft.playerId)) {
        throw new Error(`セッション外のプレイヤーは半荘へ参加できない: ${String(draft.playerId)}`);
      }
      if (seen.has(draft.playerId)) {
        throw new Error(`半荘参加メンバーが重複している: ${draft.playerId}`);
      }
      seen.add(draft.playerId);

      const autoFilled = Boolean(draft.autoFilled);
      const manuallyEdited = Boolean(draft.manuallyEdited);
      const rawText = draft.pointInput === null || draft.pointInput === undefined ? '' : String(draft.pointInput);
      const hasInput = rawText.length > 0;
      const parsedPoint = hasInput ? new PointValue(rawText, { unit: 'input' }) : null;

      items.push({
        playerId: draft.playerId,
        pointInput: hasInput ? rawText : null,
        pointValue: parsedPoint,
        autoFilled,
        manuallyEdited,
      });
    }

    const manualFilled = items.filter(
      (item) => item.pointValue !== null && (!item.autoFilled || item.manuallyEdited)
    );
    const autoTargetCandidates = items.filter(
      (item) => item.pointValue === null || (item.autoFilled && !item.manuallyEdited)
    );

    if (manualFilled.length === tableSize - 1 && autoTargetCandidates.length === 1) {
      let filledSum = new PointValue(0);
      for (const item of manualFilled) {
        filledSum = filledSum.add(item.pointValue);
      }
      const lastPoint = filledSum.negate();
      const target = autoTargetCandidates[0];
      target.pointValue = lastPoint;
      target.pointInput = lastPoint.toInputString();
      target.autoFilled = true;
      target.manuallyEdited = false;
    } else {
      for (const item of items) {
        if (item.autoFilled && !item.manuallyEdited) {
          item.pointInput = null;
          item.pointValue = null;
          item.autoFilled = false;
        }
      }
    }

    const allFilled = items.every((item) => item.pointValue !== null);
    let pointSum = null;
    if (allFilled) {
      pointSum = items.reduce((acc, item) => acc.add(item.pointValue), new PointValue(0));
    }

    return {
      entries: items,
      pointSum,
      isReady: allFilled && pointSum.isZero(),
    };
  }

  /**
   * ポイント直接入力で合計差分が生じている状態で直前編集欄以外の入力欄へフォーカスが入った時点で合計0.0ptとなる残りポイントを自動計算・自動入力する。
   * 対象以外の全員が有効な0.1pt入力済みかつ現在の合計が0.0ptと一致しない場合のみ対象欄を更新し、`-` や末尾 `.` 入力途中の欄および直前編集欄は上書きしない。
   * @param {Array<{
   *   playerId: string,
   *   pointInput: string|null,
   *   autoFilled?: boolean,
   *   manuallyEdited?: boolean
   * }>} draftInputs 参加メンバー分のポイント入力ドラフト
   * @param {string} targetPlayerId フォーカスが入ったプレイヤーID
   * @param {{ lastEditedPlayerId?: string|null }} [options] 直前編集プレイヤーIDオプション
   * @returns {{
   *   filled: boolean,
   *   entries: Array<{ playerId: string, pointInput: string|null, pointValue: PointValue|null, autoFilled: boolean, manuallyEdited: boolean }>,
   *   pointSum: PointValue|null,
   *   isReady: boolean
   * }} フォーカス補完後のポイント入力ドラフト結果
   */
  fillFocusedPointDraftSlot(draftInputs, targetPlayerId, options = {}) {
    const tableSize = this.#gameFormat.tableSize();
    if (!Array.isArray(draftInputs) || draftInputs.length !== tableSize) {
      throw new Error(
        `半荘参加メンバーは${tableSize}人選択する必要がある: 選択人数=${Array.isArray(draftInputs) ? draftInputs.length : '不正'}`
      );
    }

    const lastEditedPlayerId = options?.lastEditedPlayerId ?? null;
    const seen = new Set();
    const items = [];
    let targetItem = null;
    for (const draft of draftInputs) {
      if (!this.hasParticipant(draft.playerId)) {
        throw new Error(`セッション外のプレイヤーは半荘へ参加できない: ${String(draft.playerId)}`);
      }
      if (seen.has(draft.playerId)) {
        throw new Error(`半荘参加メンバーが重複している: ${draft.playerId}`);
      }
      seen.add(draft.playerId);

      const rawText = draft.pointInput === null || draft.pointInput === undefined ? '' : String(draft.pointInput).trim();
      const isIncomplete = rawText.length === 0 || rawText === '-' || rawText.endsWith('.');
      const parsedPoint = !isIncomplete ? new PointValue(rawText, { unit: 'input' }) : null;
      const item = {
        playerId: draft.playerId,
        pointInput: rawText.length > 0 ? rawText : null,
        pointValue: parsedPoint,
        autoFilled: Boolean(draft.autoFilled),
        manuallyEdited: Boolean(draft.manuallyEdited),
      };
      if (draft.playerId === targetPlayerId) {
        targetItem = item;
      }
      items.push(item);
    }

    if (!targetItem) {
      throw new Error(`フォーカス対象プレイヤーが参加${tableSize}人に含まれない: ${String(targetPlayerId)}`);
    }

    const others = items.filter((item) => item.playerId !== targetPlayerId);
    const allOthersValid = others.every((item) => item.pointValue !== null);
    const isTargetIncompleteTyping =
      targetItem.pointInput === '-' || (targetItem.pointInput !== null && targetItem.pointInput.endsWith('.'));
    const isLastEdited = lastEditedPlayerId !== null && targetPlayerId === lastEditedPlayerId;

    let filled = false;
    if (allOthersValid && !isTargetIncompleteTyping && !isLastEdited) {
      const currentAllValid = targetItem.pointValue !== null;
      const currentSum = currentAllValid
        ? items.reduce((acc, item) => acc.add(item.pointValue), new PointValue(0))
        : null;
      const hasDiff = !currentAllValid || !currentSum.isZero();

      if (hasDiff) {
        let othersSum = new PointValue(0);
        for (const item of others) {
          othersSum = othersSum.add(item.pointValue);
        }
        const remaining = othersSum.negate();
        targetItem.pointValue = remaining;
        targetItem.pointInput = remaining.toInputString();
        targetItem.autoFilled = true;
        targetItem.manuallyEdited = false;
        filled = true;
      }
    }

    const allFilled = items.every((item) => item.pointValue !== null);
    let pointSum = null;
    if (allFilled) {
      pointSum = items.reduce((acc, item) => acc.add(item.pointValue), new PointValue(0));
    }

    return {
      filled,
      entries: items,
      pointSum,
      isReady: allFilled && pointSum.isZero(),
    };
  }

  /**
   * 半荘入力ドラフトから、適用ルールが `席順優先` のときに同点順位決定が必要な同点グループ一覧を抽出する。
   * 箱下なし（0点止め）による計算用素点の同点および飛ばし相手未指定時のトップ同点を含め、現在の上位順を保持した同点メンバー組のみを返す。
   * @param {Array<{
   *   playerId: string,
   *   rawScore: RawScore|null,
   *   bustedBy?: string|null
   * }>} draftEntries 現在の同点優先順（上位から下位）で並べた1半荘参加人数分（4人または3人）のドラフト明細
   * @param {ScoringRule} rule 適用計算ルール
   * @returns {Array<{ score: RawScore, playerIds: readonly string[] }>} 同点グループ一覧（素点降順）
   */
  detectTieGroups(draftEntries, rule) {
    if (!(rule instanceof ScoringRule)) {
      throw new Error('適用ルールは ScoringRule インスタンスである必要がある');
    }
    if (!rule.gameFormat().equals(this.#gameFormat)) {
      throw new Error(
        `対局セッションと計算ルールの対局形式が一致しない: セッション=${this.#gameFormat.code()}, ルール=${rule.gameFormat().code()}`
      );
    }
    const tableSize = this.#gameFormat.tableSize();
    if (!Array.isArray(draftEntries) || draftEntries.length !== tableSize) {
      throw new Error(
        `同点検出の対象明細は${tableSize}人分である必要がある: 件数=${Array.isArray(draftEntries) ? draftEntries.length : '不正'}`
      );
    }

    const seen = new Set();
    const scored = [];
    for (const entry of draftEntries) {
      if (!entry || typeof entry !== 'object' || !this.hasParticipant(entry.playerId)) {
        throw new Error(`セッション外のプレイヤーが同点検出に含まれている: ${String(entry?.playerId)}`);
      }
      if (seen.has(entry.playerId)) {
        throw new Error(`同点検出の対象プレイヤーが重複している: ${entry.playerId}`);
      }
      seen.add(entry.playerId);
      if (entry.rawScore !== null && entry.rawScore !== undefined) {
        if (!(entry.rawScore instanceof RawScore)) {
          throw new Error(`同点検出の素点は RawScore インスタンスである必要がある: ${entry.playerId}`);
        }
        scored.push({
          playerId: entry.playerId,
          rawScore: entry.rawScore,
          bustedBy: entry.bustedBy ?? null,
        });
      }
    }

    if (!rule.showsSeatOrderInput(true) || scored.length < 2) {
      return [];
    }

    /** @type {Map<string, RawScore>} */
    const effectiveScoreMap = new Map();
    for (const item of scored) {
      effectiveScoreMap.set(item.playerId, item.rawScore);
    }

    let highestRawScore = null;
    /** @type {string[]} */
    let topRawTiedIds = [];
    let hasUnassignedTobi = false;

    if (rule.tobiEnabled() && !rule.hakoshita()) {
      for (const item of scored) {
        if (highestRawScore === null || item.rawScore.compareTo(highestRawScore) > 0) {
          highestRawScore = item.rawScore;
          topRawTiedIds = [item.playerId];
        } else if (item.rawScore.equals(highestRawScore)) {
          topRawTiedIds.push(item.playerId);
        }
      }
      const highestTargetId = topRawTiedIds[0];
      for (const item of scored) {
        if (item.rawScore.isNegative()) {
          effectiveScoreMap.set(item.playerId, new RawScore(0));
          const explicitTarget =
            item.bustedBy !== null &&
            item.bustedBy !== item.playerId &&
            effectiveScoreMap.has(item.bustedBy) &&
            !scored.find((s) => s.playerId === item.bustedBy).rawScore.isNegative()
              ? item.bustedBy
              : null;
          if (explicitTarget === null) {
            hasUnassignedTobi = true;
          }
          const targetId = explicitTarget ?? highestTargetId;
          effectiveScoreMap.set(targetId, effectiveScoreMap.get(targetId).add(item.rawScore));
        }
      }
    }

    /** @type {Map<number, { score: RawScore, playerIds: string[] }>} */
    const byEffectiveScore = new Map();
    for (const item of scored) {
      const eff = effectiveScoreMap.get(item.playerId);
      const key = eff.value();
      let bucket = byEffectiveScore.get(key);
      if (!bucket) {
        bucket = { score: eff, playerIds: [] };
        byEffectiveScore.set(key, bucket);
      }
      bucket.playerIds.push(item.playerId);
    }

    const tieGroups = [...byEffectiveScore.values()]
      .filter((group) => group.playerIds.length >= 2)
      .sort((a, b) => b.score.compareTo(a.score))
      .map((group) =>
        Object.freeze({
          score: group.score,
          playerIds: Object.freeze([...group.playerIds]),
        })
      );

    if (hasUnassignedTobi && topRawTiedIds.length >= 2 && highestRawScore !== null) {
      const alreadyCovered = tieGroups.some((g) => topRawTiedIds.every((id) => g.playerIds.includes(id)));
      if (!alreadyCovered) {
        const filteredGroups = tieGroups.filter((g) => !g.playerIds.every((id) => topRawTiedIds.includes(id)));
        filteredGroups.unshift(
          Object.freeze({
            score: highestRawScore,
            playerIds: Object.freeze([...topRawTiedIds]),
          })
        );
        return filteredGroups;
      }
    }

    return tieGroups;
  }

  /**
   * 1半荘参加人数分（4人または3人）の同点優先順配列に対して、指定された同点グループ内メンバーの上下順のみを差し替えて返す。
   * 同点グループ外メンバーの相対順を維持しつつ、2人同点の1タップ選択および3人以上同点の順位入替を安全に反映する。
   * @param {string[]} seatOrderIds 現在の1半荘参加メンバーの同点優先順ID配列
   * @param {readonly string[]} groupPlayerIds 並び替え対象の同点グループメンバーID配列
   * @param {readonly string[]} nextGroupOrder 変更後の同点グループメンバー上位順ID配列
   * @returns {string[]} 更新後の同点優先順ID配列
   */
  applyTieGroupOrder(seatOrderIds, groupPlayerIds, nextGroupOrder) {
    const tableSize = this.#gameFormat.tableSize();
    if (!Array.isArray(seatOrderIds) || seatOrderIds.length !== tableSize) {
      throw new Error(`同点優先順配列は${tableSize}人分である必要がある`);
    }
    const seatSet = new Set();
    for (const pid of seatOrderIds) {
      if (!this.hasParticipant(pid)) {
        throw new Error(`セッション外のプレイヤーが同点優先順に含まれている: ${String(pid)}`);
      }
      if (seatSet.has(pid)) {
        throw new Error(`同点優先順配列のプレイヤーが重複している: ${pid}`);
      }
      seatSet.add(pid);
    }
    if (!Array.isArray(groupPlayerIds) || groupPlayerIds.length < 2) {
      throw new Error('同点グループは2人以上である必要がある');
    }
    const groupSet = new Set(groupPlayerIds);
    if (groupSet.size !== groupPlayerIds.length) {
      throw new Error('同点グループ内に重複プレイヤーが含まれている');
    }
    for (const pid of groupSet) {
      if (!seatSet.has(pid)) {
        throw new Error(`同点グループ内のプレイヤーが参加${tableSize}人に含まれない: ${String(pid)}`);
      }
    }
    if (!Array.isArray(nextGroupOrder) || nextGroupOrder.length !== groupPlayerIds.length) {
      throw new Error('変更後の同点グループ順は対象グループと同人数である必要がある');
    }
    const nextSet = new Set(nextGroupOrder);
    if (nextSet.size !== groupSet.size || [...nextSet].some((pid) => !groupSet.has(pid))) {
      throw new Error('変更後の同点グループ順は対象グループのメンバー構成と一致する必要がある');
    }

    const positions = [];
    for (let i = 0; i < seatOrderIds.length; i += 1) {
      if (groupSet.has(seatOrderIds[i])) {
        positions.push(i);
      }
    }
    const updated = [...seatOrderIds];
    for (let k = 0; k < positions.length; k += 1) {
      updated[positions[k]] = nextGroupOrder[k];
    }
    return updated;
  }

  /**
   * 対局セッションの設定（日付・メモ・対局形式・入力方式・ルール・参加メンバー）を検証のうえ更新する。
   * 換算（P/pt）・チップ（P/枚）は現在の値を維持し、実績保持メンバーの除外禁止、半荘登録済みセッションでの対局形式変更禁止・入力方式変更禁止および素点入力時の持ち点変更禁止を検証した後に完了状態を同期する。
   * @param {{
   *   date: string|Date|GameDate,
   *   gameFormat?: GameFormat|'FOUR_PLAYER'|'THREE_PLAYER',
   *   memo?: string,
   *   inputMode?: 'raw'|'point',
   *   ruleId?: string|null,
   *   ruleAdjustment?: RuleAdjustment|object|null,
   *   playerIds: string[]
   * }} params 更新パラメータ
   * @param {import('./ScoringRuleList.js').ScoringRuleList} ruleList 計算ルール台帳
   * @param {import('./PlayerList.js').PlayerList} playerList プレイヤー台帳
   */
  updateSettings(params, ruleList, playerList) {
    const nextGameFormat = Object.prototype.hasOwnProperty.call(params, 'gameFormat')
      ? GameFormat.of(params.gameFormat)
      : this.#gameFormat;
    const nextInputMode = params.inputMode === undefined ? this.#inputMode : params.inputMode;
    if (nextInputMode !== 'raw' && nextInputMode !== 'point') {
      throw new Error(`未定義の入力方式である: ${String(nextInputMode)}`);
    }
    if (this.#games.length > 0 && !nextGameFormat.equals(this.#gameFormat)) {
      throw new Error('半荘登録済みセッションでは対局形式を変更できない');
    }
    if (this.#games.length > 0 && nextInputMode !== this.#inputMode) {
      throw new Error('半荘登録済みセッションでは入力方式を変更できない');
    }

    let nextRule = null;
    let nextRuleId = null;
    let nextRuleAdjustment = null;
    if (nextInputMode === 'raw') {
      const nextBaseRule = ruleList.getById(params.ruleId);
      if (!nextBaseRule.gameFormat().equals(nextGameFormat)) {
        throw new Error(
          `選択中の対局形式と計算ルールの対局形式が一致しない: 対局形式=${nextGameFormat.code()}, ルール=${nextBaseRule.gameFormat().code()}`
        );
      }
      nextRuleId = nextBaseRule.id();
      if (this.#games.length > 0) {
        const currentRule = ruleList.getById(this.#ruleId);
        if (!currentRule.hasSameStartPoints(nextBaseRule)) {
          throw new Error(
            `半荘登録済みセッションでは持ち点が異なる計算ルールへ変更できない: 現在=${currentRule.startPoints().value()}, 変更先=${nextBaseRule.startPoints().value()}`
          );
        }
      }
      const rawAdjustment =
        params.ruleAdjustment === undefined
          ? nextRuleId === this.#ruleId
            ? this.#ruleAdjustment
            : null
          : params.ruleAdjustment;
      const candidateAdjustment =
        rawAdjustment === null || rawAdjustment === undefined
          ? null
          : rawAdjustment instanceof RuleAdjustment
            ? rawAdjustment
            : new RuleAdjustment(rawAdjustment);
      nextRuleAdjustment =
        candidateAdjustment !== null ? candidateAdjustment.normalizeFor(nextBaseRule) : null;
      nextRule = nextRuleAdjustment !== null ? nextRuleAdjustment.applyTo(nextBaseRule) : nextBaseRule;
    } else {
      if (params.ruleId !== undefined && params.ruleId !== null) {
        throw new Error(`ポイント入力の対局セッションに計算ルールIDは指定できない: ${String(params.ruleId)}`);
      }
      if (params.ruleAdjustment !== undefined && params.ruleAdjustment !== null) {
        throw new Error('ポイント入力の対局セッションに対局別ルール調整は指定できない');
      }
    }

    if (!Array.isArray(params.playerIds)) {
      throw new Error('参加メンバーは配列である必要がある');
    }
    nextGameFormat.validateParticipantCount(params.playerIds.length);
    playerList.selectByIds(params.playerIds);

    const nextPlayerSet = new Set(params.playerIds);
    for (const existingPid of this.#playerIds) {
      if (!nextPlayerSet.has(existingPid) && this.hasPlayerActivity(existingPid)) {
        throw new Error(`半荘参加または集計実績があるメンバーは除外できない: ${existingPid}`);
      }
    }

    const validated = new GameSession({
      id: this.#id,
      date: params.date,
      gameFormat: nextGameFormat,
      memo: params.memo ?? '',
      inputMode: nextInputMode,
      ruleId: nextRuleId,
      ruleAdjustment: nextRuleAdjustment,
      playerIds: params.playerIds,
      rate: this.#rate,
      chipPrice: this.#chipPrice,
      feeSplitMode: this.#feeSplitMode,
    });

    this.#date = validated.gameDate();
    this.#gameFormat = validated.gameFormat();
    this.#memo = validated.memo();
    this.#inputMode = validated.inputMode();
    this.#ruleId = validated.ruleId();
    this.#ruleAdjustment = validated.ruleAdjustment();

    const nextChips = new Map();
    const nextFees = new Map();
    const nextManual = new Map();
    for (const pid of params.playerIds) {
      nextChips.set(pid, this.#chips.get(pid) ?? 0);
      nextFees.set(pid, this.#feePayments.get(pid) ?? new PointAmount(0));
      nextManual.set(pid, this.#manualFeeShares.get(pid) ?? new PointAmount(0));
    }
    this.#playerIds = [...params.playerIds];
    this.#chips = nextChips;
    this.#feePayments = nextFees;
    this.#manualFeeShares = nextManual;

    this.syncSettledTransfers(nextRule);
  }

  /**
   * 換算（P/pt）を更新し、移動明細変化に応じてポイント移動完了状態を同期する。
   * 0P以上の整数であることを検証する。
   * @param {number} rate 新しい換算値（P/pt）
   * @param {ScoringRule|null} rule 適用計算ルール
   */
  updateRate(rate, rule) {
    this.#rate = new PointAmount(rate, { nonNegative: true, label: '換算' });
    this.syncSettledTransfers(rule);
  }

  /**
   * チップ換算（P/枚）を更新し、移動明細変化に応じてポイント移動完了状態を同期する。
   * 0P以上の整数であることを検証する。
   * @param {number} chipPrice 新しいチップ換算値（P/枚）
   * @param {ScoringRule|null} rule 適用計算ルール
   */
  updateChipPrice(chipPrice, rule) {
    this.#chipPrice = new PointAmount(chipPrice, { nonNegative: true, label: 'チップ換算' });
    this.syncSettledTransfers(rule);
  }

  /**
   * チップ入力ポップアップのドラフトに対して、合計が0枚でない状態で別メンバー欄へフォーカスが入った時点で合計0枚となる枚数を自動計算・自動入力する。
   * 他メンバー全員が有効な整数入力済みかつ合計不一致（対象空欄を含む）で、対象が直前編集欄および `-` 入力途中でない場合のみ対象欄を更新する。
   * @param {Record<string, string|number|null>} draftChips 参加メンバー別のチップ入力ドラフト
   * @param {string} targetPlayerId フォーカスが入ったプレイヤーID
   * @param {{ lastEditedPlayerId?: string|null }} [options] 直前編集プレイヤーIDオプション
   * @returns {{
   *   filled: boolean,
   *   chips: Record<string, string>,
   *   value: number|null,
   *   chipSum: number|null,
   *   isBalanced: boolean
   * }} フォーカス補完後のチップドラフト結果
   */
  fillFocusedChipDraftSlot(draftChips, targetPlayerId, options = {}) {
    if (!draftChips || typeof draftChips !== 'object' || Array.isArray(draftChips)) {
      throw new Error('チップ入力ドラフトはオブジェクトである必要がある');
    }
    if (!this.hasParticipant(targetPlayerId)) {
      throw new Error(`セッション外のプレイヤーはチップ補完できない: ${String(targetPlayerId)}`);
    }
    for (const key of Object.keys(draftChips)) {
      if (!this.hasParticipant(key)) {
        throw new Error(`セッション外のプレイヤーがチップドラフトに含まれている: ${String(key)}`);
      }
    }

    const lastEditedPlayerId = options?.lastEditedPlayerId ?? null;
    /** @type {Map<string, string>} */
    const rawMap = new Map();
    /** @type {Map<string, number|null>} */
    const parsedMap = new Map();

    for (const pid of this.#playerIds) {
      const val = draftChips[pid];
      const text = val === null || val === undefined ? '' : String(val).trim();
      rawMap.set(pid, text);
      if (text === '' || text === '-') {
        parsedMap.set(pid, null);
      } else if (/^-?\d+$/.test(text)) {
        const num = Number(text);
        if (!Number.isSafeInteger(num)) {
          throw new Error(`チップ枚数は1枚単位の整数である必要がある: ${pid}=${text}`);
        }
        parsedMap.set(pid, Object.is(num, -0) ? 0 : num);
      } else {
        throw new Error(`チップ枚数の入力が不正である: ${pid}=${text}`);
      }
    }

    const others = this.#playerIds.filter((pid) => pid !== targetPlayerId);
    const allOthersValid = others.every((pid) => parsedMap.get(pid) !== null);
    const isTargetSignOnly = rawMap.get(targetPlayerId) === '-';
    const isLastEdited = lastEditedPlayerId !== null && targetPlayerId === lastEditedPlayerId;

    let filled = false;
    if (allOthersValid && !isTargetSignOnly && !isLastEdited) {
      let othersSum = 0;
      for (const pid of others) {
        othersSum += parsedMap.get(pid);
      }
      const targetVal = parsedMap.get(targetPlayerId);
      const hasDiff = targetVal === null || othersSum + targetVal !== 0;
      if (hasDiff) {
        const autoVal = othersSum === 0 ? 0 : -othersSum;
        parsedMap.set(targetPlayerId, autoVal);
        rawMap.set(targetPlayerId, String(autoVal));
        filled = true;
      }
    }

    /** @type {Record<string, string>} */
    const nextChips = {};
    let allValid = true;
    let totalSum = 0;
    for (const pid of this.#playerIds) {
      nextChips[pid] = rawMap.get(pid);
      const parsed = parsedMap.get(pid);
      if (parsed === null) {
        allValid = false;
      } else {
        totalSum += parsed;
      }
    }

    const chipSum = allValid ? (Object.is(totalSum, -0) ? 0 : totalSum) : null;
    return {
      filled,
      chips: nextChips,
      value: parsedMap.get(targetPlayerId),
      chipSum,
      isBalanced: allValid && chipSum === 0,
    };
  }

  /**
   * 全参加メンバーのチップ増減枚数を一括検証・更新し、ポイント移動完了状態を1回で同期する。
   * 非参加者キー・欠落メンバー・非整数を1件でも検知した場合は既存値を変更せずエラーを送出する。
   * @param {Record<string, number>} chipMap 全参加メンバーのチップ枚数マップ
   * @param {ScoringRule|null} [rule=null] 適用計算ルール（ポイント入力時は `null`）
   */
  updateAllChips(chipMap, rule = null) {
    if (this.#inputMode === 'point') {
      if (rule !== null && rule !== undefined) {
        throw new Error('ポイント入力の対局セッションに計算ルールは指定できない');
      }
    } else if (!(rule instanceof ScoringRule)) {
      throw new Error('適用ルールは ScoringRule インスタンスである必要がある');
    }
    if (!chipMap || typeof chipMap !== 'object' || Array.isArray(chipMap)) {
      throw new Error('チップ一括更新マップはオブジェクトである必要がある');
    }
    for (const key of Object.keys(chipMap)) {
      if (!this.hasParticipant(key)) {
        throw new Error(`セッション外のプレイヤーのチップは更新できない: ${String(key)}`);
      }
    }
    /** @type {Map<string, number>} */
    const validated = new Map();
    for (const pid of this.#playerIds) {
      if (!(pid in chipMap)) {
        throw new Error(`参加メンバーのチップ枚数が不足している: ${pid}`);
      }
      const val = chipMap[pid];
      if (typeof val !== 'number' || !Number.isSafeInteger(val)) {
        throw new Error(`チップ枚数は1枚単位の整数である必要がある: ${pid}=${String(val)}`);
      }
      validated.set(pid, Object.is(val, -0) ? 0 : val);
    }
    for (const [pid, count] of validated.entries()) {
      this.#chips.set(pid, count);
    }
    this.syncSettledTransfers(rule);
  }

  /**
   * 全参加メンバーの場代立替を一括検証・更新し、ポイント移動完了状態を1回で同期する。
   * 非参加者キー・欠落メンバー・非整数を1件でも検知した場合は既存値を変更せずエラーを送出する。
   * @param {Record<string, number>} feePaymentMap 全参加メンバーの場代立替マップ（P、符号付き整数）
   * @param {ScoringRule|null} [rule=null] 適用計算ルール（ポイント入力時は `null`）
   */
  updateAllFeePayments(feePaymentMap, rule = null) {
    if (this.#inputMode === 'point') {
      if (rule !== null && rule !== undefined) {
        throw new Error('ポイント入力の対局セッションに計算ルールは指定できない');
      }
    } else if (!(rule instanceof ScoringRule)) {
      throw new Error('適用ルールは ScoringRule インスタンスである必要がある');
    }
    if (!feePaymentMap || typeof feePaymentMap !== 'object' || Array.isArray(feePaymentMap)) {
      throw new Error('場代立替一括更新マップはオブジェクトである必要がある');
    }
    for (const key of Object.keys(feePaymentMap)) {
      if (!this.hasParticipant(key)) {
        throw new Error(`セッション外のプレイヤーの場代立替は更新できない: ${String(key)}`);
      }
    }
    /** @type {Map<string, PointAmount>} */
    const validated = new Map();
    for (const pid of this.#playerIds) {
      if (!(pid in feePaymentMap)) {
        throw new Error(`参加メンバーの場代立替が不足している: ${pid}`);
      }
      validated.set(pid, new PointAmount(feePaymentMap[pid], { label: `場代立替(${pid})` }));
    }
    for (const [pid, amount] of validated.entries()) {
      this.#feePayments.set(pid, amount);
    }
    this.syncSettledTransfers(rule);
  }

  /**
   * 指定参加者の場代立替を更新し、ポイント移動完了状態を同期する。
   * 飲食注文分の個人負担差引を含め1P単位の符号付き整数であることを検証する。
   * @param {string} playerId 対象プレイヤーID
   * @param {number} amount 新しい場代立替（P、符号付き整数）
   * @param {ScoringRule|null} rule 適用計算ルール
   */
  updateFeePayment(playerId, amount, rule) {
    if (!this.hasParticipant(playerId)) {
      throw new Error(`セッション外のプレイヤーの場代立替は更新できない: ${String(playerId)}`);
    }
    this.#feePayments.set(playerId, new PointAmount(amount, { label: '場代立替' }));
    this.syncSettledTransfers(rule);
  }

  /**
   * 場代割り勘方法を変更し、ポイント移動完了状態を同期する。
   * 定義済み5区分以外の値が指定された場合は区分値エラーを送出する。
   * @param {'equal'|'games'|'last'|'top'|'manual'} mode 新しい場代割り勘方法
   * @param {ScoringRule|null} rule 適用計算ルール
   */
  updateFeeSplitMode(mode, rule) {
    const previousMode = this.#feeSplitMode;
    this.#feeSplitMode = mode;
    try {
      this.syncSettledTransfers(rule);
    } catch (err) {
      this.#feeSplitMode = previousMode;
      throw err;
    }
  }

  /**
   * 手動指定時の指定参加者の各自の場代負担を更新し、ポイント移動完了状態を同期する。
   * 0P以上の整数であることを検証する。
   * @param {string} playerId 対象プレイヤーID
   * @param {number} amount 新しい各自の場代負担（P）
   * @param {ScoringRule|null} rule 適用計算ルール
   */
  updateManualFeeShare(playerId, amount, rule) {
    if (!this.hasParticipant(playerId)) {
      throw new Error(`セッション外の各自の場代負担は更新できない: ${String(playerId)}`);
    }
    this.#manualFeeShares.set(playerId, new PointAmount(amount, { nonNegative: true, label: '各自の場代負担' }));
    this.syncSettledTransfers(rule);
  }

  /**
   * 新しい半荘を検証のうえセッション末尾へ追加し、ポイント移動完了状態を同期する。
   * セッション参加者所属検証、入力方式一致、合計一致、トビ・飛ばし相手整合、およびポイント計算整合性を検証してから追加する。
   * @param {{ id: string, entries: Array<object> }} params 半荘入力
   * @param {ScoringRule|null} [rule=null] 適用計算ルール（ポイント入力時は `null`）
   * @returns {HalfGame} 追加された半荘
   */
  addHalfGame(params, rule = null) {
    if (this.#games.some((existing) => existing.id() === params.id)) {
      throw new Error(`半荘IDが重複している: ${String(params.id)}`);
    }
    if (params.gameFormat !== undefined && !GameFormat.of(params.gameFormat).equals(this.#gameFormat)) {
      throw new Error(
        `半荘の対局形式が対局セッションの対局形式と一致しない: 半荘=${String(params.gameFormat)}, セッション=${this.#gameFormat.code()}`
      );
    }
    const nextGameNumber = this.#games.length + 1;
    const game = new HalfGame({
      id: params.id,
      gameNumber: nextGameNumber,
      gameFormat: this.#gameFormat,
      entries: params.entries,
    });
    if (game.isPointGame() !== this.isPointInput()) {
      throw new Error(`半荘の入力方式が対局セッションの入力方式と一致しない: ${game.id()}`);
    }
    for (const entry of game) {
      if (!this.hasParticipant(entry.playerId())) {
        throw new Error(`セッション外のプレイヤーが半荘に含まれている: ${entry.playerId()}`);
      }
    }
    game.calculate(rule);
    this.#games.push(game);
    this.syncSettledTransfers(rule);
    return game;
  }

  /**
   * 既存の半荘を検証のうえ更新し、ポイント移動完了状態を同期する。
   * 対象半荘IDが存在しない場合は対象不在エラーを送出する。
   * @param {string} gameId 更新対象の半荘ID
   * @param {{ entries: Array<object> }} params 更新パラメータ
   * @param {ScoringRule|null} [rule=null] 適用計算ルール（ポイント入力時は `null`）
   * @returns {HalfGame} 更新後の半荘
   */
  updateHalfGame(gameId, params, rule = null) {
    const index = this.#games.findIndex((game) => game.id() === gameId);
    if (index === -1) {
      throw new Error(`更新対象の半荘が存在しない: ${String(gameId)}`);
    }
    if (params.gameFormat !== undefined && !GameFormat.of(params.gameFormat).equals(this.#gameFormat)) {
      throw new Error(
        `半荘の対局形式が対局セッションの対局形式と一致しない: 半荘=${String(params.gameFormat)}, セッション=${this.#gameFormat.code()}`
      );
    }
    const currentNumber = this.#games[index].gameNumber();
    const updated = new HalfGame({
      id: gameId,
      gameNumber: currentNumber,
      gameFormat: this.#gameFormat,
      entries: params.entries,
    });
    if (updated.isPointGame() !== this.isPointInput()) {
      throw new Error(`半荘の入力方式が対局セッションの入力方式と一致しない: ${updated.id()}`);
    }
    for (const entry of updated) {
      if (!this.hasParticipant(entry.playerId())) {
        throw new Error(`セッション外のプレイヤーが半荘に含まれている: ${entry.playerId()}`);
      }
    }
    updated.calculate(rule);
    this.#games[index] = updated;
    this.syncSettledTransfers(rule);
    return updated;
  }

  /**
   * 指定IDの半荘を削除し、残存半荘の半荘順番号を1から昇順で連番再採番してポイント移動完了状態を同期する。
   * 対象半荘が存在しない場合は対象不在エラーを送出する。
   * @param {string} gameId 削除対象の半荘ID
   * @param {ScoringRule|null} [rule=null] 適用計算ルール（ポイント入力時は `null`）
   */
  removeHalfGame(gameId, rule = null) {
    const index = this.#games.findIndex((game) => game.id() === gameId);
    if (index === -1) {
      throw new Error(`削除対象の半荘が存在しない: ${String(gameId)}`);
    }
    this.#games.splice(index, 1);
    for (let idx = 0; idx < this.#games.length; idx += 1) {
      this.#games[idx].renumber(idx + 1);
    }
    this.syncSettledTransfers(rule);
  }

  /**
   * 適用計算ルールに基づき本セッションの集計結果を算出して返す。
   * メンバー別集計内訳、不一致警告、および最小移動明細を含む集計結果オブジェクトを生成する。
   * @param {ScoringRule|null} [rule=null] 適用計算ルール（ポイント入力時は `null`）
   * @returns {SettlementResult} 集計結果オブジェクト
   */
  settle(rule = null) {
    if (this.#inputMode === 'point') {
      if (rule !== null && rule !== undefined) {
        throw new Error('ポイント入力の対局セッションに計算ルールは指定できない');
      }
    } else {
      if (!(rule instanceof ScoringRule)) {
        throw new Error('集計計算の適用ルールは ScoringRule インスタンスである必要がある');
      }
      if (!rule.gameFormat().equals(this.#gameFormat)) {
        throw new Error(
          `対局セッションと計算ルールの対局形式が一致しない: セッション=${this.#gameFormat.code()}, ルール=${rule.gameFormat().code()}`
        );
      }
    }
    return new SettlementResult({
      sessionId: this.#id,
      sessionDate: this.#date.toIsoString(),
      gameFormat: this.#gameFormat,
      playerIds: this.#playerIds,
      rate: this.#rate,
      chipPrice: this.#chipPrice,
      chipsByPlayerId: this.#chips,
      feePaymentsByPlayerId: this.#feePayments,
      feeSplitMode: this.#feeSplitMode,
      manualFeeSharesByPlayerId: this.#manualFeeShares,
      games: this.#games,
      settledTransfers: this.#settledTransfers,
      rule: this.#inputMode === 'point' ? null : rule,
    });
  }

  /**
   * ポイント移動完了ストアの1レコードまたは移動明細インスタンスの第1段階整合性を本セッションに対して検証する。
   * 必須構造、旧 `category` 項目存在時の許容値（`total` / `score` / `fee`）、台帳存在、正整数移動ポイント、および本セッション参加者所属を検証し、第2段階の保持可否を返す。
   * @param {TransferItem|{
   *   sessionId?: string,
   *   category?: 'total'|'score'|'fee',
   *   fromPlayerId: string,
   *   toPlayerId: string,
   *   amount: number|PointAmount
   * }} record 検証対象のポイント移動完了レコードまたは移動明細
   * @param {import('./PlayerList.js').PlayerList|null} [playerList=null] 台帳存在検証用のプレイヤー一覧
   * @returns {{ keep: boolean, transfer: TransferItem }} 第2段階保持フラグと検証済み移動明細
   */
  validateSettledTransferRecord(record, playerList = null) {
    if (record instanceof TransferItem) {
      const transfer = record.withSettled(true);
      if (playerList !== null && (!playerList.has(transfer.fromPlayerId()) || !playerList.has(transfer.toPlayerId()))) {
        throw new Error('ポイント移動完了レコードが参照するプレイヤーが存在しない');
      }
      if (!this.hasParticipant(transfer.fromPlayerId()) || !this.hasParticipant(transfer.toPlayerId())) {
        throw new Error(`ポイント移動完了状態にセッション外のプレイヤーが含まれている: ${transfer.pairKey()}`);
      }
      return { keep: true, transfer };
    }

    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error('ポイント移動完了レコードが不正である');
    }
    if (
      Object.prototype.hasOwnProperty.call(record, 'sessionId') &&
      record.sessionId !== undefined &&
      (typeof record.sessionId !== 'string' || record.sessionId.trim() !== this.#id)
    ) {
      throw new Error(`ポイント移動完了レコードのセッションIDが一致しない: ${String(record.sessionId)}`);
    }

    let keep = true;
    if (Object.prototype.hasOwnProperty.call(record, 'category')) {
      if (record.category !== 'total' && record.category !== 'score' && record.category !== 'fee') {
        throw new Error(`未定義の旧区分値である: ${String(record.category)}`);
      }
      keep = record.category === 'total';
    }

    if (playerList !== null) {
      if (
        typeof record.fromPlayerId !== 'string' ||
        typeof record.toPlayerId !== 'string' ||
        !playerList.has(record.fromPlayerId.trim()) ||
        !playerList.has(record.toPlayerId.trim())
      ) {
        throw new Error('ポイント移動完了レコードが参照するプレイヤーが存在しない');
      }
    }

    const transfer = new TransferItem({
      fromPlayerId: record.fromPlayerId,
      toPlayerId: record.toPlayerId,
      amount: record.amount,
      settled: true,
    });
    if (!this.hasParticipant(transfer.fromPlayerId()) || !this.hasParticipant(transfer.toPlayerId())) {
      throw new Error(`ポイント移動完了状態にセッション外のプレイヤーが含まれている: ${transfer.pairKey()}`);
    }
    return { keep, transfer };
  }

  /**
   * 廃止区分除外後の完了移動明細一覧について同一セッション内の移動ペア一意性を検証し、本セッションへ反映する。
   * セッション外プレイヤーや同一移動ペアの重複を検知した場合は既存状態を変更せず整合性エラーを送出して停止する。
   * @param {TransferItem[]} transfers 反映対象の完了移動明細配列
   */
  restoreSettledTransfers(transfers) {
    if (!Array.isArray(transfers)) {
      throw new Error('ポイント移動完了状態一覧は配列である必要がある');
    }
    const seenPairKeys = new Set();
    const nextList = [];
    for (const item of transfers) {
      if (!(item instanceof TransferItem)) {
        throw new Error('完了済み移動明細は TransferItem インスタンスである必要がある');
      }
      const transfer = item.withSettled(true);
      if (!this.hasParticipant(transfer.fromPlayerId()) || !this.hasParticipant(transfer.toPlayerId())) {
        throw new Error(`ポイント移動完了状態にセッション外のプレイヤーが含まれている: ${transfer.pairKey()}`);
      }
      if (seenPairKeys.has(transfer.pairKey())) {
        throw new Error(`ポイント移動完了状態の移動ペアが重複している: ${transfer.pairKey()}`);
      }
      seenPairKeys.add(transfer.pairKey());
      nextList.push(transfer);
    }
    this.#settledTransfers = nextList;
  }

  /**
   * 最新のポイント移動リストと照合し、移動ペア・移動ポイントが変化または不一致抑止となった移動完了状態を消去する。
   * 同一移動ペアかつ同一移動ポイントが維持されている完了明細のみ保持する。
   * @param {ScoringRule|null} rule 適用計算ルール
   */
  syncSettledTransfers(rule) {
    const result = this.settle(rule);
    this.#settledTransfers = this.#settledTransfers.filter((saved) => result.hasMatchingTransfer(saved));
  }

  /**
   * 指定された移動ペアの完了チェック状態を切り替える。
   * 不一致による移動抑止中、または現在のポイント移動リストに存在しないペアが指定された場合はエラーを送出して停止する。
   * @param {string} fromPlayerId 移動元ID
   * @param {string} toPlayerId 移動先ID
   * @param {ScoringRule|null} rule 適用計算ルール
   * @returns {boolean} 切替後の完了状態（完了なら `true`）
   */
  toggleTransferSettled(fromPlayerId, toPlayerId, rule) {
    const result = this.settle(rule);
    if (result.isTransferSuppressed()) {
      throw new Error(`不一致が未解消のため完了チェックを更新できない: ${result.warningMessage()}`);
    }
    const current = result.findTransfer(fromPlayerId, toPlayerId);
    if (!current) {
      throw new Error(`対象の移動明細が存在しない: ${String(fromPlayerId)}->${String(toPlayerId)}`);
    }
    const existingIndex = this.#settledTransfers.findIndex((saved) => saved.matches(current));
    if (existingIndex !== -1) {
      this.#settledTransfers.splice(existingIndex, 1);
      return false;
    }
    if (this.#settledTransfers.some((saved) => saved.pairKey() === current.pairKey())) {
      throw new Error(`ポイント移動完了状態の移動ペアが重複している: ${current.pairKey()}`);
    }
    this.#settledTransfers.push(current.withSettled(true));
    return true;
  }

  /**
   * 永続化およびJSON出力用に、5つの取引論理データストア形式のレコード束へ変換する。
   * 対局セッション・対局参加者・半荘・半荘明細・ポイント移動完了の正規化レコードを返す。
   * @returns {{
   *   sessionRecord: object,
   *   participantRecords: Array<object>,
   *   halfGameRecords: Array<object>,
   *   halfGameEntryRecords: Array<object>,
   *   settledTransferRecords: Array<object>
   * }} 正規化ストアレコード束
   */
  toStoreRecords() {
    const sessionRecord = {
      id: this.#id,
      date: this.#date.toIsoString(),
      gameFormat: this.#gameFormat.code(),
      memo: this.#memo,
      inputMode: this.#inputMode,
      ruleId: this.#ruleId,
      ruleAdjustment: this.#ruleAdjustment !== null ? this.#ruleAdjustment.toRecord() : null,
      rate: this.#rate.value(),
      chipPrice: this.#chipPrice.value(),
      feeSplitMode: this.#feeSplitMode,
    };
    const participantRecords = this.#playerIds.map((pid, orderIndex) => ({
      sessionId: this.#id,
      playerId: pid,
      orderIndex,
      chips: this.#chips.get(pid) ?? 0,
      feePaid: (this.#feePayments.get(pid) ?? new PointAmount(0)).value(),
      manualFeeShare: (this.#manualFeeShares.get(pid) ?? new PointAmount(0)).value(),
    }));
    const halfGameRecords = this.#games.map((game) => game.toGameRecord(this.#id));
    const halfGameEntryRecords = [];
    for (const game of this.#games) {
      halfGameEntryRecords.push(...game.toEntryRecords());
    }
    const settledTransferRecords = this.#settledTransfers.map((item) => item.toSettledRecord(this.#id));

    return {
      sessionRecord,
      participantRecords,
      halfGameRecords,
      halfGameEntryRecords,
      settledTransferRecords,
    };
  }
}
