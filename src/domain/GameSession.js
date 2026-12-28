import { GameDate } from './GameDate.js';
import { HalfGame } from './HalfGame.js';
import { RawScore } from './RawScore.js';
import { ScoringRule } from './ScoringRule.js';
import { SettlementResult } from './SettlementResult.js';
import { TransferItem } from './TransferItem.js';
import { YenAmount } from './YenAmount.js';

/**
 * 1件の対局セッションを表すヘッダ結果クラスである。
 * 参加メンバー4〜6人、設定、チップ・立替場代・手動負担額、半荘一覧、および精算完了状態を保持し、更新制約・自動補完・精算・完了同期を担う。
 */
export class GameSession {
  /** @type {string} */
  #id;
  /** @type {string} */
  #title;
  /** @type {GameDate} */
  #date;
  /** @type {string} */
  #memo;
  /** @type {string} */
  #ruleId;
  /** @type {string[]} */
  #playerIds;
  /** @type {YenAmount} */
  #rate;
  /** @type {YenAmount} */
  #chipPrice;
  /** @type {Map<string, number>} */
  #chips;
  /** @type {Map<string, YenAmount>} */
  #feePayments;
  /** @type {'equal'|'games'|'last'|'top'|'manual'} */
  #feeSplitMode;
  /** @type {Map<string, YenAmount>} */
  #manualFeeShares;
  /** @type {HalfGame[]} */
  #games;
  /** @type {TransferItem[]} */
  #settledTransfers;

  /**
   * 対局セッションの基本情報・参加者・精算条件・半荘を検証してセッションオブジェクトを生成する。
   * 参加人数4〜6人・重複禁止、有効な日付、0円以上の整数単価、参加人数別場代方式初期値、および送金完了ペア重複禁止を適用する。
   * @param {{
   *   id: string,
   *   title?: string,
   *   date: string|Date|GameDate,
   *   memo?: string,
   *   ruleId: string,
   *   playerIds: string[],
   *   rate: number|YenAmount,
   *   chipPrice: number|YenAmount,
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
      title = '',
      date,
      memo = '',
      ruleId,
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
    if (typeof title !== 'string') {
      throw new Error('対局タイトルは文字列である必要がある');
    }
    if (typeof memo !== 'string') {
      throw new Error('対局メモは文字列である必要がある');
    }
    const parsedDate = new GameDate(date);
    if (typeof ruleId !== 'string' || ruleId.trim().length === 0) {
      throw new Error('適用計算ルールIDは非空文字列である必要がある');
    }
    if (!Array.isArray(playerIds) || playerIds.length < 4 || playerIds.length > 6) {
      throw new Error(
        `対局参加メンバーは4人以上6人以下である必要がある: 人数=${Array.isArray(playerIds) ? playerIds.length : '不正'}`
      );
    }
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

    const rateYen =
      rate instanceof YenAmount
        ? new YenAmount(rate.value(), { nonNegative: true, label: 'レート' })
        : new YenAmount(rate, { nonNegative: true, label: 'レート' });
    const chipPriceYen =
      chipPrice instanceof YenAmount
        ? new YenAmount(chipPrice.value(), { nonNegative: true, label: 'チップ単価' })
        : new YenAmount(chipPrice, { nonNegative: true, label: 'チップ単価' });

    const resolvedFeeSplitMode = feeSplitMode ?? (uniquePlayerIds.length === 4 ? 'equal' : 'games');
    if (!['equal', 'games', 'last', 'top', 'manual'].includes(resolvedFeeSplitMode)) {
      throw new Error(`未定義の場代割り勘方式である: ${String(resolvedFeeSplitMode)}`);
    }

    this.#id = id.trim();
    this.#title = title.trim().length > 0 ? title.trim() : '無題の対局';
    this.#date = parsedDate;
    this.#memo = memo;
    this.#ruleId = ruleId.trim();
    this.#playerIds = uniquePlayerIds;
    this.#rate = rateYen;
    this.#chipPrice = chipPriceYen;
    this.#feeSplitMode = resolvedFeeSplitMode;

    this.#chips = new Map();
    this.#feePayments = new Map();
    this.#manualFeeShares = new Map();
    for (const pid of this.#playerIds) {
      const chipVal = chips[pid] ?? 0;
      if (typeof chipVal !== 'number' || !Number.isSafeInteger(chipVal)) {
        throw new Error(`チップ枚数は1枚単位の整数である必要がある: ${pid}=${String(chipVal)}`);
      }
      const feePaidYen = new YenAmount(feePayments[pid] ?? 0, {
        nonNegative: true,
        label: `立替場代支払額(${pid})`,
      });
      const manualShareYen = new YenAmount(manualFeeShares[pid] ?? 0, {
        nonNegative: true,
        label: `手動場代負担額(${pid})`,
      });
      this.#chips.set(pid, Object.is(chipVal, -0) ? 0 : chipVal);
      this.#feePayments.set(pid, feePaidYen);
      this.#manualFeeShares.set(pid, manualShareYen);
    }

    if (!Array.isArray(games)) {
      throw new Error('半荘一覧は配列である必要がある');
    }
    this.#games = [];
    const seenGameIds = new Set();
    for (let idx = 0; idx < games.length; idx += 1) {
      const game = games[idx] instanceof HalfGame ? games[idx] : new HalfGame(games[idx]);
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
      throw new Error('送金精算完了状態一覧は配列である必要がある');
    }
    const seenPairKeys = new Set();
    this.#settledTransfers = settledTransfers.map((item) => {
      const transfer = item instanceof TransferItem ? item.withSettled(true) : new TransferItem({ ...item, settled: true });
      if (!seenPlayers.has(transfer.fromPlayerId()) || !seenPlayers.has(transfer.toPlayerId())) {
        throw new Error(`送金精算完了状態にセッション外のプレイヤーが含まれている: ${transfer.pairKey()}`);
      }
      if (seenPairKeys.has(transfer.pairKey())) {
        throw new Error(`送金精算完了状態の送金ペアが重複している: ${transfer.pairKey()}`);
      }
      seenPairKeys.add(transfer.pairKey());
      return transfer;
    });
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
   * 対局タイトルを返す。
   * ヘッダー表示および精算テキストの見出しに用いる。
   * @returns {string} 対局タイトル
   */
  title() {
    return this.#title;
  }

  /**
   * 対局日（`YYYY-MM-DD` 文字列）を返す。
   * 画面表示およびJSON出力に用いる。
   * @returns {string} 対局日文字列
   */
  date() {
    return this.#date.toIsoString();
  }

  /**
   * 対局日の日付小粒オブジェクトを返す。
   * 累計成績集計の期間絞込および日付順整列に用いる。
   * @returns {GameDate} 対局日オブジェクト
   */
  gameDate() {
    return this.#date;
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
   * 適用中の計算ルールIDを返す。
   * 計算ルール台帳からのルール取得および参照整合性チェックに用いる。
   * @returns {string} 計算ルールID
   */
  ruleId() {
    return this.#ruleId;
  }

  /**
   * 1ptあたりレート単価（整数円）を返す。
   * 画面表示および設定参照に用いる。
   * @returns {number} レート単価（円/pt）
   */
  rate() {
    return this.#rate.value();
  }

  /**
   * チップ1枚あたり単価（整数円）を返す。
   * 画面表示および設定参照に用いる。
   * @returns {number} チップ単価（円/枚）
   */
  chipPrice() {
    return this.#chipPrice.value();
  }

  /**
   * 現在の場代割り勘方式を返す。
   * 場代配分計算および精算画面の表示選択状態に用いる。
   * @returns {'equal'|'games'|'last'|'top'|'manual'} 場代割り勘方式
   */
  feeSplitMode() {
    return this.#feeSplitMode;
  }

  /**
   * 参加メンバー人数（4〜6人）を返す。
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
   * 指定プレイヤーのセッション参加登録順インデックスを返す。
   * 同点時の端数調整や送金タイブレークに用いる。不在時は `-1` を返す。
   * @param {string} playerId プレイヤーID
   * @returns {number} 0始まりの参加登録順インデックス
   */
  participantOrderIndex(playerId) {
    return this.#playerIds.indexOf(playerId);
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
   * スコア帳描画および累計成績推移グラフ集計に用いる。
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
   * 指定参加者の立替場代支払額を返す。
   * 非参加者が指定された場合はエラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {number} 立替場代支払額（円）
   */
  feePaidOf(playerId) {
    if (!this.#feePayments.has(playerId)) {
      throw new Error(`セッション外のプレイヤーの立替場代は参照できない: ${String(playerId)}`);
    }
    return this.#feePayments.get(playerId).value();
  }

  /**
   * 指定参加者の手動場代負担額を返す。
   * 非参加者が指定された場合はエラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {number} 手動場代負担額（円）
   */
  manualFeeShareOf(playerId) {
    if (!this.#manualFeeShares.has(playerId)) {
      throw new Error(`セッション外の手動場代負担額は参照できない: ${String(playerId)}`);
    }
    return this.#manualFeeShares.get(playerId).value();
  }

  /**
   * 指定プレイヤーが本セッション内で対局または精算実績を持つかを判定する。
   * 既存半荘への参加、またはチップ・立替場代・手動負担額のいずれかが非ゼロであれば `true` を返す。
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
   * 次に入力する半荘の初期参加4人をプレイヤー一覧として返す。
   * 初回半荘はセッション先頭4人、2戦目以降は直前半荘の参加4人（席順昇順）を初期選択とする。
   * @param {import('./PlayerList.js').PlayerList} playerList プレイヤー台帳
   * @returns {import('./PlayerList.js').PlayerList} 初期参加4人のプレイヤー一覧
   */
  defaultNextParticipants(playerList) {
    if (this.#games.length === 0) {
      return playerList.selectByIds(this.#playerIds.slice(0, 4));
    }
    const lastGame = this.#games[this.#games.length - 1];
    const lastIds = [];
    for (const entry of lastGame) {
      lastIds.push(entry.playerId());
    }
    return playerList.selectByIds(lastIds);
  }

  /**
   * インライン半荘入力行の百点単位素点入力を検証し、3人入力完了時の4人目自動計算・連動再計算および空欄復帰クリアを行う。
   * 手動入力済みが3人の場合は未入力または未編集自動入力の残り1人を算出し、3人未満へ戻った場合は未編集自動入力項目を空欄へクリアする。
   * @param {Array<{
   *   playerId: string,
   *   hundredsInput: string|null,
   *   autoFilled?: boolean,
   *   manuallyEdited?: boolean
   * }>} draftInputs 参加4人分のインライン入力ドラフト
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
    if (!Array.isArray(draftInputs) || draftInputs.length !== 4) {
      throw new Error(
        `半荘参加メンバーは4人選択する必要がある: 選択人数=${Array.isArray(draftInputs) ? draftInputs.length : '不正'}`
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

    if (manualFilled.length === 3 && autoTargetCandidates.length === 1) {
      let threeSum = new RawScore(0);
      for (const item of manualFilled) {
        threeSum = threeSum.add(item.rawScore);
      }
      const fourthScore = expectedSum.subtract(threeSum);
      const target = autoTargetCandidates[0];
      target.rawScore = fourthScore;
      target.hundredsInput = fourthScore.toHundredsString();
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
   * 対象以外の3人が有効な素点入力済みかつ現在の4人合計が `持ち点 × 4` と一致しない場合のみ対象欄を更新し、`-` 入力途中の欄および直前編集欄は上書きしない。
   * @param {Array<{
   *   playerId: string,
   *   hundredsInput: string|null,
   *   autoFilled?: boolean,
   *   manuallyEdited?: boolean
   * }>} draftInputs 参加4人分の入力ドラフト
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
    if (!Array.isArray(draftInputs) || draftInputs.length !== 4) {
      throw new Error(
        `半荘参加メンバーは4人選択する必要がある: 選択人数=${Array.isArray(draftInputs) ? draftInputs.length : '不正'}`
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
      throw new Error(`フォーカス対象プレイヤーが参加4人に含まれない: ${String(targetPlayerId)}`);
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
   * 対局セッションの設定（タイトル・日付・メモ・ルール・参加メンバー・単価）を検証のうえ更新する。
   * 実績保持メンバーの除外禁止および半荘登録済みセッションでの持ち点変更禁止を検証し、更新後に完了状態を同期する。
   * @param {{
   *   title?: string,
   *   date: string|Date|GameDate,
   *   memo?: string,
   *   ruleId: string,
   *   playerIds: string[],
   *   rate: number,
   *   chipPrice: number
   * }} params 更新パラメータ
   * @param {import('./ScoringRuleList.js').ScoringRuleList} ruleList 計算ルール台帳
   * @param {import('./PlayerList.js').PlayerList} playerList プレイヤー台帳
   */
  updateSettings(params, ruleList, playerList) {
    const currentRule = ruleList.getById(this.#ruleId);
    const nextRule = ruleList.getById(params.ruleId);
    if (this.#games.length > 0 && !currentRule.hasSameStartPoints(nextRule)) {
      throw new Error(
        `半荘登録済みセッションでは持ち点が異なる計算ルールへ変更できない: 現在=${currentRule.startPoints().value()}, 変更先=${nextRule.startPoints().value()}`
      );
    }

    if (!Array.isArray(params.playerIds) || params.playerIds.length < 4 || params.playerIds.length > 6) {
      throw new Error('参加メンバーは4人以上6人以下である必要がある');
    }
    playerList.selectByIds(params.playerIds);

    const nextPlayerSet = new Set(params.playerIds);
    for (const existingPid of this.#playerIds) {
      if (!nextPlayerSet.has(existingPid) && this.hasPlayerActivity(existingPid)) {
        throw new Error(`半荘参加または収支実績があるメンバーは除外できない: ${existingPid}`);
      }
    }

    const validated = new GameSession({
      id: this.#id,
      title: params.title ?? '',
      date: params.date,
      memo: params.memo ?? '',
      ruleId: params.ruleId,
      playerIds: params.playerIds,
      rate: params.rate,
      chipPrice: params.chipPrice,
      feeSplitMode: this.#feeSplitMode,
    });

    this.#title = validated.title();
    this.#date = validated.gameDate();
    this.#memo = validated.memo();
    this.#ruleId = validated.ruleId();
    this.#rate = new YenAmount(validated.rate(), { nonNegative: true, label: 'レート' });
    this.#chipPrice = new YenAmount(validated.chipPrice(), { nonNegative: true, label: 'チップ単価' });

    const nextChips = new Map();
    const nextFees = new Map();
    const nextManual = new Map();
    for (const pid of params.playerIds) {
      nextChips.set(pid, this.#chips.get(pid) ?? 0);
      nextFees.set(pid, this.#feePayments.get(pid) ?? new YenAmount(0));
      nextManual.set(pid, this.#manualFeeShares.get(pid) ?? new YenAmount(0));
    }
    this.#playerIds = [...params.playerIds];
    this.#chips = nextChips;
    this.#feePayments = nextFees;
    this.#manualFeeShares = nextManual;

    this.syncSettledTransfers(nextRule);
  }

  /**
   * 対局セッションの適用計算ルールを切り替える。
   * 半荘登録済みセッションで現在と持ち点が異なるルールへの切替を禁止し、切替後に精算完了状態を同期する。
   * @param {string} newRuleId 切替先の計算ルールID
   * @param {import('./ScoringRuleList.js').ScoringRuleList} ruleList 計算ルール台帳
   */
  changeRule(newRuleId, ruleList) {
    const currentRule = ruleList.getById(this.#ruleId);
    const nextRule = ruleList.getById(newRuleId);
    if (this.#games.length > 0 && !currentRule.hasSameStartPoints(nextRule)) {
      throw new Error(
        `半荘登録済みセッションでは持ち点が異なる計算ルールへ切替できない: 現在=${currentRule.startPoints().value()}, 切替先=${nextRule.startPoints().value()}`
      );
    }
    this.#ruleId = nextRule.id();
    this.syncSettledTransfers(nextRule);
  }

  /**
   * レート単価を更新し、送金明細変化に応じて精算完了状態を同期する。
   * 0円以上の整数であることを検証する。
   * @param {number} rate 新しいレート単価（円/pt）
   * @param {ScoringRule} rule 適用計算ルール
   */
  updateRate(rate, rule) {
    this.#rate = new YenAmount(rate, { nonNegative: true, label: 'レート' });
    this.syncSettledTransfers(rule);
  }

  /**
   * チップ単価を更新し、送金明細変化に応じて精算完了状態を同期する。
   * 0円以上の整数であることを検証する。
   * @param {number} chipPrice 新しいチップ単価（円/枚）
   * @param {ScoringRule} rule 適用計算ルール
   */
  updateChipPrice(chipPrice, rule) {
    this.#chipPrice = new YenAmount(chipPrice, { nonNegative: true, label: 'チップ単価' });
    this.syncSettledTransfers(rule);
  }

  /**
   * 指定参加者のチップ増減枚数を更新し、精算完了状態を同期する。
   * 1枚単位の整数であることを検証する。
   * @param {string} playerId 対象プレイヤーID
   * @param {number} chipCount 新しいチップ増減枚数
   * @param {ScoringRule} rule 適用計算ルール
   */
  updateChip(playerId, chipCount, rule) {
    if (!this.hasParticipant(playerId)) {
      throw new Error(`セッション外のプレイヤーのチップは更新できない: ${String(playerId)}`);
    }
    if (typeof chipCount !== 'number' || !Number.isSafeInteger(chipCount)) {
      throw new Error(`チップ枚数は1枚単位の整数である必要がある: ${String(chipCount)}`);
    }
    this.#chips.set(playerId, Object.is(chipCount, -0) ? 0 : chipCount);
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
   * 全参加メンバーのチップ増減枚数を一括検証・更新し、精算完了状態を1回で同期する。
   * 非参加者キー・欠落メンバー・非整数を1件でも検知した場合は既存値を変更せずエラーを送出する。
   * @param {Record<string, number>} chipMap 全参加メンバーのチップ枚数マップ
   * @param {ScoringRule} rule 適用計算ルール
   */
  updateAllChips(chipMap, rule) {
    if (!(rule instanceof ScoringRule)) {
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
   * 指定メンバーのチップ増減枚数を他メンバー合計の逆符号へ調整し、全員合計を0枚にする。
   * チップズレ警告時のワンタップ調整操作に用いる。
   * @param {string} targetPlayerId 調整対象のプレイヤーID
   * @param {ScoringRule} rule 適用計算ルール
   * @returns {number} 調整後のチップ増減枚数
   */
  adjustChipToZero(targetPlayerId, rule) {
    if (!this.hasParticipant(targetPlayerId)) {
      throw new Error(`セッション外のプレイヤーでチップ調整はできない: ${String(targetPlayerId)}`);
    }
    let othersSum = 0;
    for (const pid of this.#playerIds) {
      if (pid !== targetPlayerId) {
        othersSum += this.#chips.get(pid) ?? 0;
      }
    }
    const adjusted = othersSum === 0 ? 0 : -othersSum;
    this.#chips.set(targetPlayerId, adjusted);
    this.syncSettledTransfers(rule);
    return adjusted;
  }

  /**
   * 指定参加者の立替場代支払額を更新し、精算完了状態を同期する。
   * 0円以上の整数であることを検証する。
   * @param {string} playerId 対象プレイヤーID
   * @param {number} amount 新しい立替場代支払額（円）
   * @param {ScoringRule} rule 適用計算ルール
   */
  updateFeePayment(playerId, amount, rule) {
    if (!this.hasParticipant(playerId)) {
      throw new Error(`セッション外のプレイヤーの立替場代は更新できない: ${String(playerId)}`);
    }
    this.#feePayments.set(playerId, new YenAmount(amount, { nonNegative: true, label: '立替場代支払額' }));
    this.syncSettledTransfers(rule);
  }

  /**
   * 場代割り勘方式を変更し、精算完了状態を同期する。
   * 定義済み5区分以外の値が指定された場合は区分値エラーを送出する。
   * @param {'equal'|'games'|'last'|'top'|'manual'} mode 新しい場代割り勘方式
   * @param {ScoringRule} rule 適用計算ルール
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
   * 手動指定時の指定参加者の場代負担額を更新し、精算完了状態を同期する。
   * 0円以上の整数であることを検証する。
   * @param {string} playerId 対象プレイヤーID
   * @param {number} amount 新しい手動場代負担額（円）
   * @param {ScoringRule} rule 適用計算ルール
   */
  updateManualFeeShare(playerId, amount, rule) {
    if (!this.hasParticipant(playerId)) {
      throw new Error(`セッション外の手動場代負担額は更新できない: ${String(playerId)}`);
    }
    this.#manualFeeShares.set(playerId, new YenAmount(amount, { nonNegative: true, label: '手動場代負担額' }));
    this.syncSettledTransfers(rule);
  }

  /**
   * 新しい半荘を検証のうえセッション末尾へ追加し、精算完了状態を同期する。
   * セッション参加者所属検証、素点合計一致、トビ・飛ばし相手整合、およびポイント計算整合性を検証してから追加する。
   * @param {{ id: string, entries: Array<object> }} params 半荘入力
   * @param {ScoringRule} rule 適用計算ルール
   * @returns {HalfGame} 追加された半荘
   */
  addHalfGame(params, rule) {
    if (this.#games.some((existing) => existing.id() === params.id)) {
      throw new Error(`半荘IDが重複している: ${String(params.id)}`);
    }
    const nextGameNumber = this.#games.length + 1;
    const game = new HalfGame({
      id: params.id,
      gameNumber: nextGameNumber,
      entries: params.entries,
    });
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
   * 既存の半荘を検証のうえ更新し、精算完了状態を同期する。
   * 対象半荘IDが存在しない場合は対象不在エラーを送出する。
   * @param {string} gameId 更新対象の半荘ID
   * @param {{ entries: Array<object> }} params 更新パラメータ
   * @param {ScoringRule} rule 適用計算ルール
   * @returns {HalfGame} 更新後の半荘
   */
  updateHalfGame(gameId, params, rule) {
    const index = this.#games.findIndex((game) => game.id() === gameId);
    if (index === -1) {
      throw new Error(`更新対象の半荘が存在しない: ${String(gameId)}`);
    }
    const currentNumber = this.#games[index].gameNumber();
    const updated = new HalfGame({
      id: gameId,
      gameNumber: currentNumber,
      entries: params.entries,
    });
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
   * 指定IDの半荘を削除し、残存半荘の半荘順番号を1から昇順で連番再採番して精算完了状態を同期する。
   * 対象半荘が存在しない場合は対象不在エラーを送出する。
   * @param {string} gameId 削除対象の半荘ID
   * @param {ScoringRule} rule 適用計算ルール
   */
  removeHalfGame(gameId, rule) {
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
   * 適用計算ルールに基づき本セッションの精算結果を算出して返す。
   * メンバー別収支内訳、不一致警告、および最小送金明細を含む精算結果オブジェクトを生成する。
   * @param {ScoringRule} rule 適用計算ルール
   * @returns {SettlementResult} 精算結果オブジェクト
   */
  settle(rule) {
    return new SettlementResult({
      sessionId: this.#id,
      sessionTitle: this.#title,
      sessionDate: this.#date.toIsoString(),
      playerIds: this.#playerIds,
      rate: this.#rate,
      chipPrice: this.#chipPrice,
      chipsByPlayerId: this.#chips,
      feePaymentsByPlayerId: this.#feePayments,
      feeSplitMode: this.#feeSplitMode,
      manualFeeSharesByPlayerId: this.#manualFeeShares,
      games: this.#games,
      settledTransfers: this.#settledTransfers,
      rule,
    });
  }

  /**
   * 最新の精算送金明細と照合し、送金ペアまたは金額が変化した精算完了状態を消去する。
   * 同一送金ペアかつ同一送金金額が維持されている完了明細のみ保持する。
   * @param {ScoringRule} rule 適用計算ルール
   */
  syncSettledTransfers(rule) {
    const result = this.settle(rule);
    if (result.isTransferSuppressed()) {
      this.#settledTransfers = [];
      return;
    }
    this.#settledTransfers = this.#settledTransfers.filter((saved) => result.hasMatchingTransfer(saved));
  }

  /**
   * 指定された送金ペアの精算完了チェック状態を切り替える。
   * 送金抑止中または現在の送金明細に存在しないペアが指定された場合はエラーを送出して操作を抑止する。
   * @param {string} fromPlayerId 支払者ID
   * @param {string} toPlayerId 受取者ID
   * @param {ScoringRule} rule 適用計算ルール
   * @returns {boolean} 切替後の完了状態（完了なら `true`）
   */
  toggleTransferSettled(fromPlayerId, toPlayerId, rule) {
    const result = this.settle(rule);
    if (result.isTransferSuppressed()) {
      throw new Error(`不一致が未解消のため完了チェックを更新できない: ${result.warningMessage()}`);
    }
    const current = result.findTransfer(fromPlayerId, toPlayerId);
    if (!current) {
      throw new Error(`対象の送金明細が存在しない: ${String(fromPlayerId)}->${String(toPlayerId)}`);
    }
    const existingIndex = this.#settledTransfers.findIndex((saved) => saved.matches(current));
    if (existingIndex !== -1) {
      this.#settledTransfers.splice(existingIndex, 1);
      return false;
    }
    this.#settledTransfers.push(current.withSettled(true));
    return true;
  }

  /**
   * 永続化およびJSON出力用に、5つの取引論理データストア形式のレコード束へ変換する。
   * 対局セッション・対局参加者・半荘・半荘明細・送金精算の正規化レコードを返す。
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
      title: this.#title,
      date: this.#date.toIsoString(),
      memo: this.#memo,
      ruleId: this.#ruleId,
      rate: this.#rate.value(),
      chipPrice: this.#chipPrice.value(),
      feeSplitMode: this.#feeSplitMode,
    };
    const participantRecords = this.#playerIds.map((pid, orderIndex) => ({
      sessionId: this.#id,
      playerId: pid,
      orderIndex,
      chips: this.#chips.get(pid) ?? 0,
      feePaid: (this.#feePayments.get(pid) ?? new YenAmount(0)).value(),
      manualFeeShare: (this.#manualFeeShares.get(pid) ?? new YenAmount(0)).value(),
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
