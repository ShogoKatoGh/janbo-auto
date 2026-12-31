import { GameSession } from './GameSession.js';
import { HalfGame } from './HalfGame.js';
import { HalfGameEntry } from './HalfGameEntry.js';
import { ScoringRule } from './ScoringRule.js';
import { TransferItem } from './TransferItem.js';

/**
 * 対局JSONファイル（単一対局セッション）の検証結果と現行台帳への解決計画を保持する結果クラスである。
 * 確認モーダルへ表示するプレイヤー紐付け／新規追加内訳・計算ルール解決内訳・同一対局ID衝突有無の参照、および全ID置換済みの取込用 `GameSession` 再構築を担う。
 */
export class SessionImportPlan {
  /** @type {GameSession} */
  #validatedSourceSession;
  /** @type {Array<{ sourceId: string, resolvedId: string, name: string }>} */
  #matchedPlayers;
  /** @type {Array<{ sourceId: string, resolvedId: string, name: string }>} */
  #newPlayers;
  /** @type {Map<string, string>} */
  #playerIdMap;
  /** @type {'none'|'existing'|'new'} */
  #ruleAction;
  /** @type {string|null} */
  #resolvedRuleId;
  /** @type {string|null} */
  #resolvedRuleName;
  /** @type {ScoringRule|null} */
  #newRuleCandidate;
  /** @type {boolean} */
  #hasSessionIdConflict;
  /** @type {string|null} */
  #existingConflictSessionDate;
  /** @type {number|null} */
  #existingConflictGameCount;

  /**
   * 検証済みの元対局セッションとプレイヤー・計算ルール・重複衝突の解決情報を保持して計画オブジェクトを生成する。
   * 引数の型と整合性を検証し、外部からの不変参照を保証する。
   * @param {{
   *   validatedSourceSession: GameSession,
   *   matchedPlayers: Array<{ sourceId: string, resolvedId: string, name: string }>,
   *   newPlayers: Array<{ sourceId: string, resolvedId: string, name: string }>,
   *   ruleAction: 'none'|'existing'|'new',
   *   resolvedRuleId: string|null,
   *   resolvedRuleName: string|null,
   *   newRuleCandidate: ScoringRule|null,
   *   existingConflictSession?: GameSession|null
   * }} params 解決計画パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('対局インポート計画パラメータが必須である');
    }
    const {
      validatedSourceSession,
      matchedPlayers,
      newPlayers,
      ruleAction,
      resolvedRuleId,
      resolvedRuleName,
      newRuleCandidate,
      existingConflictSession = null,
    } = params;

    if (!(validatedSourceSession instanceof GameSession)) {
      throw new Error('検証済み元対局セッションは GameSession インスタンスである必要がある');
    }
    if (!Array.isArray(matchedPlayers) || !Array.isArray(newPlayers)) {
      throw new Error('プレイヤー解決一覧は配列である必要がある');
    }
    if (!['none', 'existing', 'new'].includes(ruleAction)) {
      throw new Error(`未定義の計算ルール解決区分である: ${String(ruleAction)}`);
    }
    if (ruleAction === 'none') {
      if (resolvedRuleId !== null || resolvedRuleName !== null || newRuleCandidate !== null) {
        throw new Error('ポイント入力の対局インポート計画に計算ルールは設定できない');
      }
    } else {
      if (typeof resolvedRuleId !== 'string' || resolvedRuleId.trim().length === 0) {
        throw new Error('解決先計算ルールIDが必須である');
      }
      if (typeof resolvedRuleName !== 'string' || resolvedRuleName.trim().length === 0) {
        throw new Error('解決先計算ルール名が必須である');
      }
      if (ruleAction === 'new') {
        if (!(newRuleCandidate instanceof ScoringRule)) {
          throw new Error('新規追加する計算ルール候補が必須である');
        }
        if (!newRuleCandidate.gameFormat().equals(validatedSourceSession.gameFormat())) {
          throw new Error('新規追加する計算ルール候補の対局形式が対局セッションと一致しない');
        }
      }
      if (ruleAction === 'existing' && newRuleCandidate !== null) {
        throw new Error('既存ルール紐付け時に新規計算ルール候補は設定できない');
      }
    }
    if (existingConflictSession !== null && !(existingConflictSession instanceof GameSession)) {
      throw new Error('衝突先の既存対局セッションは GameSession または null である必要がある');
    }

    /** @type {Map<string, string>} */
    const playerIdMap = new Map();
    const seenResolvedIds = new Set();
    const copiedMatched = matchedPlayers.map((item) => {
      if (playerIdMap.has(item.sourceId)) {
        throw new Error(`元プレイヤーIDの解決定義が重複している: ${item.sourceId}`);
      }
      if (seenResolvedIds.has(item.resolvedId)) {
        throw new Error(`解決先プレイヤーIDが重複している: ${item.resolvedId}`);
      }
      playerIdMap.set(item.sourceId, item.resolvedId);
      seenResolvedIds.add(item.resolvedId);
      return Object.freeze({
        sourceId: item.sourceId,
        resolvedId: item.resolvedId,
        name: item.name,
      });
    });
    const copiedNew = newPlayers.map((item) => {
      if (playerIdMap.has(item.sourceId)) {
        throw new Error(`元プレイヤーIDの解決定義が重複している: ${item.sourceId}`);
      }
      if (seenResolvedIds.has(item.resolvedId)) {
        throw new Error(`解決先プレイヤーIDが重複している: ${item.resolvedId}`);
      }
      playerIdMap.set(item.sourceId, item.resolvedId);
      seenResolvedIds.add(item.resolvedId);
      return Object.freeze({
        sourceId: item.sourceId,
        resolvedId: item.resolvedId,
        name: item.name,
      });
    });

    for (const pid of validatedSourceSession.participantIdsIterable()) {
      if (!playerIdMap.has(pid)) {
        throw new Error(`参加プレイヤーの解決先が未定義である: ${pid}`);
      }
    }

    this.#validatedSourceSession = validatedSourceSession;
    this.#matchedPlayers = copiedMatched;
    this.#newPlayers = copiedNew;
    this.#playerIdMap = playerIdMap;
    this.#ruleAction = ruleAction;
    this.#resolvedRuleId = resolvedRuleId;
    this.#resolvedRuleName = resolvedRuleName;
    this.#newRuleCandidate = newRuleCandidate;
    this.#hasSessionIdConflict = existingConflictSession !== null;
    this.#existingConflictSessionDate = existingConflictSession ? existingConflictSession.date() : null;
    this.#existingConflictGameCount = existingConflictSession ? existingConflictSession.gameCount() : null;
    Object.freeze(this);
  }

  /**
   * 対局JSONに含まれる元の対局セッションIDを返す。
   * 同一対局ID衝突の判定および上書き先の特定に用いる。
   * @returns {string} 元の対局セッションID
   */
  sourceSessionId() {
    return this.#validatedSourceSession.id();
  }

  /**
   * 取り込み対象対局の対局日（`YYYY-MM-DD` 文字列）を返す。
   * 確認モーダルの概要表示および完了トースト文言に用いる。
   * @returns {string} 対局日文字列
   */
  date() {
    return this.#validatedSourceSession.date();
  }

  /**
   * 取り込み対象対局のメモ文字列を返す。
   * 確認モーダルでの概要表示に用いる。
   * @returns {string} メモ文字列
   */
  memo() {
    return this.#validatedSourceSession.memo();
  }

  /**
   * 取り込み対象対局の入力方式（`raw` または `point`）を返す。
   * 確認モーダルでの入力方式表示に用いる。
   * @returns {'raw'|'point'} 入力方式
   */
  inputMode() {
    return this.#validatedSourceSession.inputMode();
  }

  /**
   * 取り込み対象対局の対局形式区分（`FOUR_PLAYER` / `THREE_PLAYER`）を返す。
   * 確認モーダルでの対局形式表示に用いる。
   * @returns {import('./GameFormat.js').GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#validatedSourceSession.gameFormat();
  }

  /**
   * 取り込み対象対局の対局形式区分コード文字列を返す。
   * @returns {'FOUR_PLAYER'|'THREE_PLAYER'} 対局形式区分コード
   */
  gameFormatCode() {
    return this.#validatedSourceSession.gameFormatCode();
  }

  /**
   * 取り込み対象対局に含まれる半荘数を返す。
   * 確認モーダルの概要表示に用いる。
   * @returns {number} 半荘数
   */
  gameCount() {
    return this.#validatedSourceSession.gameCount();
  }

  /**
   * 既存プレイヤー台帳へ名前一致で自動紐付けされる人数を返す。
   * 確認モーダルおよび検証テストでの件数確認に用いる。
   * @returns {number} 既存紐付け人数
   */
  matchedPlayerCount() {
    return this.#matchedPlayers.length;
  }

  /**
   * プレイヤー台帳へ新規追加される人数を返す。
   * 確認モーダルおよび検証テストでの件数確認に用いる。
   * @returns {number} 新規追加人数
   */
  newPlayerCount() {
    return this.#newPlayers.length;
  }

  /**
   * 既存プレイヤーへ自動紐付けされるプレイヤー名を参加順で走査する反復子を返す。
   * 確認モーダルの内訳表示に用いる。
   * @returns {Iterator<string>} 既存紐付けプレイヤー名反復子
   */
  matchedPlayerNamesIterable() {
    return this.#matchedPlayers.map((item) => item.name)[Symbol.iterator]();
  }

  /**
   * 台帳へ新規追加されるプレイヤー名を参加順で走査する反復子を返す。
   * 確認モーダルの内訳表示に用いる。
   * @returns {Iterator<string>} 新規追加プレイヤー名反復子
   */
  newPlayerNamesIterable() {
    return this.#newPlayers.map((item) => item.name)[Symbol.iterator]();
  }

  /**
   * 台帳へ新規追加するプレイヤー定義（`{ id, name }`）を走査する反復子を返す。
   * 統合ストアでの一括登録実行時に用いる。
   * @returns {Iterator<{ id: string, name: string }>} 新規プレイヤー定義反復子
   */
  newPlayerSpecsIterable() {
    return this.#newPlayers
      .map((item) => ({ id: item.resolvedId, name: item.name }))
      [Symbol.iterator]();
  }

  /**
   * 計算ルールの解決区分（`none`: ポイント入力 / `existing`: 既存ルール紐付け / `new`: 新規カスタムルール追加）を返す。
   * 確認モーダルの内訳表示および統合ストアでの台帳追加判定に用いる。
   * @returns {'none'|'existing'|'new'} 計算ルール解決区分
   */
  ruleAction() {
    return this.#ruleAction;
  }

  /**
   * 解決先の計算ルールIDを返す（ポイント入力時は `null`）。
   * 取り込み対局セッションの適用ルールID設定に用いる。
   * @returns {string|null} 解決先計算ルールIDまたは `null`
   */
  resolvedRuleId() {
    return this.#resolvedRuleId;
  }

  /**
   * 解決先の計算ルール名を返す（ポイント入力時は `null`）。
   * 確認モーダルのルール内訳表示に用いる。
   * @returns {string|null} 解決先計算ルール名または `null`
   */
  resolvedRuleName() {
    return this.#resolvedRuleName;
  }

  /**
   * 新規追加予定のカスタム計算ルール候補を返す（新規追加不要時は `null`）。
   * 統合ストアでの計算ルール台帳追加時に用いる。
   * @returns {ScoringRule|null} 新規カスタム計算ルール候補または `null`
   */
  newRuleCandidate() {
    return this.#newRuleCandidate;
  }

  /**
   * 取り込み先の対局セッション一覧に同一対局IDの既存対局が存在するかを返す。
   * 確認モーダルでの上書き／別対局追加の選択表示判定に用いる。
   * @returns {boolean} 同一対局IDが既存にあれば `true`
   */
  hasSessionIdConflict() {
    return this.#hasSessionIdConflict;
  }

  /**
   * 衝突先の既存対局の対局日（`YYYY-MM-DD` 文字列）を返す（衝突なし時は `null`）。
   * 確認モーダルの重複案内表示に用いる。
   * @returns {string|null} 既存衝突対局の対局日または `null`
   */
  existingConflictSessionDate() {
    return this.#existingConflictSessionDate;
  }

  /**
   * 衝突先の既存対局の半荘数を返す（衝突なし時は `null`）。
   * 確認モーダルの重複案内表示に用いる。
   * @returns {number|null} 既存衝突対局の半荘数または `null`
   */
  existingConflictGameCount() {
    return this.#existingConflictGameCount;
  }

  /**
   * 元対局JSONのプレイヤーIDを解決先のプレイヤーIDへ変換して返す。
   * 未定義の元IDが渡された場合は整合性エラーを送出する。
   * @param {string} sourcePlayerId 元対局JSONのプレイヤーID
   * @returns {string} 解決先プレイヤーID
   */
  resolvePlayerId(sourcePlayerId) {
    if (!this.#playerIdMap.has(sourcePlayerId)) {
      throw new Error(`解決先の未定義なプレイヤーIDである: ${String(sourcePlayerId)}`);
    }
    return this.#playerIdMap.get(sourcePlayerId);
  }

  /**
   * 解決済みのプレイヤーID・計算ルールID・対象セッションID・重複回避済み半荘IDをすべて適用した取込用 `GameSession` を再構築して返す。
   * 参加者・チップ・場代立替・各自の場代負担・半荘明細・飛ばし相手（`bustedBy`）・ポイント移動完了状態（`fromPlayerId`/`toPlayerId`）を漏れなく解決先IDへ置換する。
   * @param {{
   *   targetSessionId: string,
   *   allocateHalfGameId: (sourceGameId: string) => string
   * }} options 再構築オプション
   * @returns {GameSession} 取込用の新しい対局セッション
   */
  buildTargetSession(options) {
    if (!options || typeof options !== 'object') {
      throw new Error('取込対局セッションの再構築オプションが必須である');
    }
    const { targetSessionId, allocateHalfGameId } = options;
    if (typeof targetSessionId !== 'string' || targetSessionId.trim().length === 0) {
      throw new Error('取込先対局セッションIDは非空文字列である必要がある');
    }
    if (typeof allocateHalfGameId !== 'function') {
      throw new Error('半荘ID採番関数が必須である');
    }

    const src = this.#validatedSourceSession;
    const srcFormat = src.gameFormat();
    const records = src.toStoreRecords();

    const mappedPlayerIds = [];
    const mappedChips = {};
    const mappedFeePayments = {};
    const mappedManualFeeShares = {};
    for (const part of records.participantRecords) {
      const resolvedPid = this.resolvePlayerId(part.playerId);
      mappedPlayerIds.push(resolvedPid);
      mappedChips[resolvedPid] = part.chips;
      mappedFeePayments[resolvedPid] = part.feePaid;
      mappedManualFeeShares[resolvedPid] = part.manualFeeShare;
    }

    const mappedGames = [];
    for (const game of src.gamesIterable()) {
      const nextGameId = allocateHalfGameId(game.id());
      const mappedEntries = [];
      for (const entry of game) {
        const resolvedPid = this.resolvePlayerId(entry.playerId());
        const resolvedBustedBy =
          entry.bustedBy() !== null ? this.resolvePlayerId(entry.bustedBy()) : null;
        if (src.isPointInput()) {
          mappedEntries.push(
            new HalfGameEntry({
              playerId: resolvedPid,
              seatOrder: entry.seatOrder(),
              gameFormat: srcFormat,
              rawScore: null,
              directPoint: entry.directPoint().value(),
              bustedBy: null,
              yakitori: false,
            })
          );
        } else {
          mappedEntries.push(
            new HalfGameEntry({
              playerId: resolvedPid,
              seatOrder: entry.seatOrder(),
              gameFormat: srcFormat,
              rawScore: entry.rawScore().value(),
              bustedBy: resolvedBustedBy,
              yakitori: entry.yakitori(),
            })
          );
        }
      }
      mappedGames.push(
        new HalfGame({
          id: nextGameId,
          gameNumber: game.gameNumber(),
          gameFormat: srcFormat,
          entries: mappedEntries,
        })
      );
    }

    const mappedTransfers = records.settledTransferRecords.map(
      (tr) =>
        new TransferItem({
          fromPlayerId: this.resolvePlayerId(tr.fromPlayerId),
          toPlayerId: this.resolvePlayerId(tr.toPlayerId),
          amount: tr.amount,
          settled: true,
        })
    );

    return new GameSession({
      id: targetSessionId.trim(),
      date: src.date(),
      gameFormat: srcFormat,
      memo: src.memo(),
      inputMode: src.inputMode(),
      ruleId: this.#resolvedRuleId,
      ruleAdjustment: src.ruleAdjustment(),
      playerIds: mappedPlayerIds,
      rate: src.rate(),
      chipPrice: src.chipPrice(),
      chips: mappedChips,
      feePayments: mappedFeePayments,
      feeSplitMode: src.feeSplitMode(),
      manualFeeShares: mappedManualFeeShares,
      games: mappedGames,
      settledTransfers: mappedTransfers,
    });
  }
}
