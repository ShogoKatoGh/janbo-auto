import { Player } from './Player.js';

/**
 * プレイヤー台帳ストアのコレクションと「自分」プレイヤー指定を封入する一覧クラスである。
 * プレイヤーの登録順維持、ID・名称の一意性保証、「自分」プレイヤー指定・連動解除、初回自分登録、表示対象解決、検索、改名、および削除を担う。
 */
export class PlayerList {
  /** @type {Player[]} */
  #players;
  /** @type {string|null} */
  #selfPlayerId;

  /**
   * プレイヤー一覧オブジェクトを生成する。
   * 初期要素のID・名称重複を検証して登録し、`selfPlayerId` 指定時は該当プレイヤーが台帳内に存在することを検証する。
   * @param {Array<Player|{ id: string, name: string }>} [initialPlayers] 初期プレイヤー一覧
   * @param {{ selfPlayerId?: string|null }} [options] 自分プレイヤー指定オプション
   */
  constructor(initialPlayers = [], options = {}) {
    if (!Array.isArray(initialPlayers)) {
      throw new Error('プレイヤー一覧の初期データは配列である必要がある');
    }
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('プレイヤー一覧の生成オプションはオブジェクトである必要がある');
    }
    this.#players = [];
    this.#selfPlayerId = null;
    for (const item of initialPlayers) {
      const player = item instanceof Player ? item : new Player(item);
      this.add(player);
    }
    const { selfPlayerId = null } = options;
    this.setSelfPlayerId(selfPlayerId);
  }

  /**
   * 登録順でプレイヤーを走査する反復子を返す。
   * 一覧画面描画や他ドメインオブジェクトとの連携反復に用いる。
   * @returns {Iterator<Player>} プレイヤー反復子
   */
  [Symbol.iterator]() {
    return this.#players[Symbol.iterator]();
  }

  /**
   * 登録済みプレイヤー数を返す。
   * 初回自分登録モーダルの0人判定や一覧件数確認に用いる。
   * @returns {number} 登録人数
   */
  count() {
    return this.#players.length;
  }

  /**
   * 指定IDのプレイヤーが台帳に存在するかを判定する。
   * 参照整合性チェックに用いる。
   * @param {string} playerId プレイヤーID
   * @returns {boolean} 存在すれば `true`
   */
  has(playerId) {
    return this.#players.some((player) => player.id() === playerId);
  }

  /**
   * 指定IDのプレイヤーを取得する。
   * 該当するプレイヤーが存在しない場合は対象不在エラーを送出する。
   * @param {string} playerId プレイヤーID
   * @returns {Player} 該当プレイヤー
   */
  getById(playerId) {
    const found = this.#players.find((player) => player.id() === playerId);
    if (!found) {
      throw new Error(`指定されたプレイヤーが存在しない: ${String(playerId)}`);
    }
    return found;
  }

  /**
   * 前後空白除去後のプレイヤー名が完全一致する既存プレイヤーを返す。
   * 対局JSONインポート時の名前一致による自動紐付けに用い、一致するプレイヤーが存在しない場合は `null` を返す。
   * @param {string} name 検索するプレイヤー名
   * @returns {Player|null} 一致したプレイヤーまたは `null`
   */
  findByName(name) {
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new Error('検索するプレイヤー名は非空文字列である必要がある');
    }
    const trimmed = name.trim();
    return this.#players.find((player) => player.hasSameName(trimmed)) ?? null;
  }

  /**
   * 指定IDのプレイヤーの台帳登録順インデックスを返す。
   * 候補検索の同順時整列および削除位置特定に用いる。存在しない場合は `-1` を返す。
   * @param {string} playerId プレイヤーID
   * @returns {number} 0始まりの登録順インデックス
   */
  indexOfId(playerId) {
    return this.#players.findIndex((player) => player.id() === playerId);
  }

  /**
   * 台帳先頭から指定人数分のプレイヤーを抽出した新しいプレイヤー一覧を返す。
   * 設定画面におけるプレイヤー台帳の段階表示抽出に用いる。
   * @param {number} limit 取得人数
   * @returns {PlayerList} 抽出されたプレイヤー一覧
   */
  takeFirst(limit) {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new Error(`取得人数が不正である: ${String(limit)}`);
    }
    return new PlayerList(this.#players.slice(0, limit));
  }

  /**
   * 指定されたID順でプレイヤーを抽出した新しいプレイヤー一覧を返す。
   * 存在しないIDや重複IDが含まれる場合は入力検証エラーを送出する。
   * @param {string[]} playerIds 抽出対象プレイヤーID配列
   * @returns {PlayerList} 抽出されたプレイヤー一覧
   */
  selectByIds(playerIds) {
    if (!Array.isArray(playerIds)) {
      throw new Error('プレイヤーID一覧は配列である必要がある');
    }
    const seen = new Set();
    const selected = [];
    for (const id of playerIds) {
      if (seen.has(id)) {
        throw new Error(`プレイヤーIDが重複している: ${String(id)}`);
      }
      seen.add(id);
      selected.push(this.getById(id));
    }
    return new PlayerList(selected);
  }

  /**
   * 名前検索語による大文字小文字を区別しない部分一致でプレイヤー一覧を絞り込んで返す。
   * 検索語が空欄または空白のみの場合は登録順の全プレイヤー一覧を返す。設定画面のプレイヤー台帳絞り込みに用いる。
   * @param {string} [query] 検索語
   * @returns {PlayerList} 一致したプレイヤー一覧
   */
  filterByName(query = '') {
    if (query !== undefined && query !== null && typeof query !== 'string') {
      throw new Error('プレイヤー検索語は文字列である必要がある');
    }
    const normalized = String(query ?? '').trim().toLowerCase();
    if (normalized.length === 0) {
      return new PlayerList(this.#players);
    }
    const matched = this.#players.filter((player) => player.name().toLowerCase().includes(normalized));
    return new PlayerList(matched);
  }

  /**
   * 直近参加メンバー優先順位と部分一致検索により、対局メンバー選択用の候補一覧と件数情報を返す。
   * 検索語空欄時は直近参加優先（残りは登録順）で上限8件、検索語あり時は大文字小文字無視の部分一致（直近順優先→登録順）で上限12件を既定とする。
   * @param {{
   *   query?: string,
   *   recentPlayerIds?: string[],
   *   limit?: number
   * }} [options] 検索条件
   * @returns {{
   *   players: PlayerList,
   *   totalMatched: number,
   *   remainingCount: number,
   *   limit: number,
   *   isQueryEmpty: boolean,
   *   query: string
   * }} 候補検索結果
   */
  searchCandidates(options = {}) {
    if (options !== null && typeof options !== 'object') {
      throw new Error('候補検索オプションはオブジェクトである必要がある');
    }
    const { query = '', recentPlayerIds = [], limit } = options ?? {};
    if (typeof query !== 'string') {
      throw new Error('プレイヤー検索語は文字列である必要がある');
    }
    if (!Array.isArray(recentPlayerIds)) {
      throw new Error('直近参加プレイヤーID一覧は配列である必要がある');
    }

    const trimmedQuery = query.trim();
    const normalized = trimmedQuery.toLowerCase();
    const isQueryEmpty = normalized.length === 0;
    const resolvedLimit = limit === undefined ? (isQueryEmpty ? 8 : 12) : limit;
    if (typeof resolvedLimit !== 'number' || !Number.isSafeInteger(resolvedLimit) || resolvedLimit < 0) {
      throw new Error(`候補上限件数は0以上の整数である必要がある: ${String(resolvedLimit)}`);
    }

    /** @type {Map<string, number>} */
    const recentOrder = new Map();
    for (let idx = 0; idx < recentPlayerIds.length; idx += 1) {
      const pid = recentPlayerIds[idx];
      if (typeof pid === 'string' && !recentOrder.has(pid)) {
        recentOrder.set(pid, idx);
      }
    }

    const indexed = [];
    for (let regIdx = 0; regIdx < this.#players.length; regIdx += 1) {
      const player = this.#players[regIdx];
      if (!isQueryEmpty && !player.name().toLowerCase().includes(normalized)) {
        continue;
      }
      indexed.push({
        player,
        regIdx,
        recentIdx: recentOrder.has(player.id()) ? recentOrder.get(player.id()) : Number.POSITIVE_INFINITY,
      });
    }

    indexed.sort((a, b) => {
      if (a.recentIdx !== b.recentIdx) {
        return a.recentIdx - b.recentIdx;
      }
      return a.regIdx - b.regIdx;
    });

    const totalMatched = indexed.length;
    const selectedPlayers = indexed.slice(0, resolvedLimit).map((item) => item.player);
    const remainingCount = Math.max(0, totalMatched - selectedPlayers.length);

    return Object.freeze({
      players: new PlayerList(selectedPlayers),
      totalMatched,
      remainingCount,
      limit: resolvedLimit,
      isQueryEmpty,
      query: trimmedQuery,
    });
  }

  /**
   * プレイヤーを台帳へ新規追加する。
   * ID重複または既存プレイヤーとの同名重複がある場合は入力検証エラーを送出する。
   * @param {Player|{ id: string, name: string }} candidate 追加するプレイヤー
   * @returns {Player} 追加されたプレイヤー
   */
  add(candidate) {
    const player = candidate instanceof Player ? candidate : new Player(candidate);
    if (this.has(player.id())) {
      throw new Error(`プレイヤーIDが重複している: ${player.id()}`);
    }
    if (this.#players.some((existing) => existing.hasSameName(player.name()))) {
      throw new Error(`同名のプレイヤーが既に登録されている: ${player.name()}`);
    }
    this.#players.push(player);
    return player;
  }

  /**
   * 指定プレイヤーの名称を変更する。
   * 対象の存在および他の既存プレイヤーとの同名重複を検証して改名する。
   * @param {string} playerId 対象プレイヤーID
   * @param {string} newName 新しいプレイヤー名
   * @returns {Player} 改名後のプレイヤー
   */
  rename(playerId, newName) {
    const target = this.getById(playerId);
    if (typeof newName !== 'string') {
      throw new Error('プレイヤー名は文字列である必要がある');
    }
    const trimmed = newName.trim();
    if (this.#players.some((existing) => existing.id() !== playerId && existing.hasSameName(trimmed))) {
      throw new Error(`同名のプレイヤーが既に登録されている: ${trimmed}`);
    }
    target.rename(trimmed);
    return target;
  }

  /**
   * 現在「自分」に指定されているプレイヤーIDを返す。
   * 未設定の場合は `null` を返し、`null` 以外の場合は台帳内の実在を検証して返す。
   * @returns {string|null} 自分プレイヤーIDまたは `null`
   */
  selfPlayerId() {
    if (this.#selfPlayerId === null) {
      return null;
    }
    return this.selfPlayer().id();
  }

  /**
   * 現在「自分」に指定されているプレイヤーオブジェクトを返す。
   * 未設定の場合は `null` を返し、指定IDの参照先が台帳に存在しない場合はデータ整合性エラーを送出する。
   * @returns {Player|null} 自分プレイヤーまたは `null`
   */
  selfPlayer() {
    if (this.#selfPlayerId === null) {
      return null;
    }
    if (!this.has(this.#selfPlayerId)) {
      throw new Error(`自分プレイヤーに指定されたプレイヤーが存在しない: ${String(this.#selfPlayerId)}`);
    }
    return this.getById(this.#selfPlayerId);
  }

  /**
   * 指定したプレイヤーIDが現在「自分」に指定されているかを判定する。
   * 設定画面のプレイヤー台帳行における選択状態描画に用いる。
   * @param {string} playerId 判定対象のプレイヤーID
   * @returns {boolean} 自分に指定されていれば `true`
   */
  isSelf(playerId) {
    return typeof playerId === 'string' && this.#selfPlayerId !== null && this.#selfPlayerId === playerId;
  }

  /**
   * 「自分」プレイヤーを指定ID（最大1人）または未設定 `null` へ設定する。
   * `null` 以外のIDが台帳に存在しない場合や型が不正な場合は参照整合性エラーを送出して拒否する。
   * @param {string|null} playerId 設定するプレイヤーIDまたは `null`
   * @returns {Player|null} 設定後の自分プレイヤーまたは `null`
   */
  setSelfPlayerId(playerId) {
    if (playerId === null) {
      this.#selfPlayerId = null;
      return null;
    }
    if (typeof playerId !== 'string' || playerId.trim().length === 0) {
      throw new Error(`自分プレイヤーIDは非空文字列または null である必要がある: ${String(playerId)}`);
    }
    const trimmed = playerId.trim();
    if (!this.has(trimmed)) {
      throw new Error(`自分プレイヤーに指定されたプレイヤーが存在しない: ${trimmed}`);
    }
    const target = this.getById(trimmed);
    this.#selfPlayerId = target.id();
    return target;
  }

  /**
   * 指定プレイヤーの「自分」指定を切り替える。
   * 既に指定中のプレイヤーであれば未設定 `null` へ解除し、別プレイヤーであればその1人へ切り替え、不在ID時はエラーを送出する。
   * @param {string} playerId 切替対象のプレイヤーID
   * @returns {string|null} 切替後の自分プレイヤーIDまたは `null`
   */
  toggleSelfPlayer(playerId) {
    if (typeof playerId !== 'string' || playerId.trim().length === 0 || !this.has(playerId.trim())) {
      throw new Error(`自分プレイヤーに指定されたプレイヤーが存在しない: ${String(playerId)}`);
    }
    const target = this.getById(playerId.trim());
    if (this.#selfPlayerId === target.id()) {
      this.#selfPlayerId = null;
      return null;
    }
    this.#selfPlayerId = target.id();
    return this.#selfPlayerId;
  }

  /**
   * 指定プレイヤーを台帳から削除し、削除対象が「自分」に指定されていた場合は未設定 `null` へ連動解除する。
   * 対象が存在しない場合は対象不在エラーを送出する。参照整合性チェックは呼び出し元の統合ストアで事前に検証する。
   * @param {string} playerId 削除対象プレイヤーID
   */
  remove(playerId) {
    const index = this.indexOfId(playerId);
    if (index === -1) {
      throw new Error(`削除対象のプレイヤーが存在しない: ${String(playerId)}`);
    }
    const removedId = this.#players[index].id();
    this.#players.splice(index, 1);
    if (this.#selfPlayerId === removedId) {
      this.#selfPlayerId = null;
    }
  }

  /**
   * 登録人数が0人のときに新規プレイヤーを台帳へ登録し、同時に「自分」プレイヤーへ設定する。
   * 登録人数0人時の初回自分登録モーダルに用い、既に1人以上登録されている場合はエラーを送出して拒否する。
   * @param {Player|{ id: string, name: string }} candidate 初回登録する自分プレイヤー
   * @returns {Player} 登録され「自分」に設定されたプレイヤー
   */
  registerInitialSelf(candidate) {
    if (this.#players.length > 0) {
      throw new Error('初回自分登録はプレイヤー台帳が0人のときのみ実行できる');
    }
    const added = this.add(candidate);
    this.setSelfPlayerId(added.id());
    return added;
  }

  /**
   * 新規対局作成モーダル用の初期参加メンバー一覧を抽出して返す。
   * 「自分」設定時は「自分」を先頭に含めて残りを登録順で最大指定人数まで抽出し、未設定時は登録順で最大指定人数まで抽出する。
   * @param {number} [maxCount=4] 最大抽出人数（0以上の整数）
   * @returns {PlayerList} 初期選択メンバー一覧
   */
  defaultSessionParticipants(maxCount = 4) {
    if (typeof maxCount !== 'number' || !Number.isSafeInteger(maxCount) || maxCount < 0) {
      throw new Error(`初期選択の最大人数が不正である: ${String(maxCount)}`);
    }
    const self = this.selfPlayer();
    const selected = [];
    if (self !== null && maxCount > 0) {
      selected.push(self);
    }
    for (const player of this.#players) {
      if (selected.length >= maxCount) {
        break;
      }
      if (self !== null && player.id() === self.id()) {
        continue;
      }
      selected.push(player);
    }
    return new PlayerList(selected);
  }

  /**
   * 通算成績画面および対戦相手別成績画面の表示対象プレイヤーを解決して返す。
   * プレイヤーID指定時は台帳内の実在を検証して返し、未指定時は「自分」→台帳先頭→0人時 `null` の順で解決する。
   * @param {string|null} [playerId=null] 指定プレイヤーID（未指定時は `null`）
   * @returns {Player|null} 解決された表示対象プレイヤーまたは0人時の `null`
   */
  resolveCareerTargetPlayer(playerId = null) {
    if (playerId !== null && playerId !== undefined) {
      if (typeof playerId !== 'string' || playerId.trim().length === 0) {
        throw new Error(`表示対象のプレイヤーIDは非空文字列または null である必要がある: ${String(playerId)}`);
      }
      return this.getById(playerId.trim());
    }
    const self = this.selfPlayer();
    if (self !== null) {
      return self;
    }
    return this.#players.length > 0 ? this.#players[0] : null;
  }

  /**
   * 永続化およびJSON出力用のプレイヤーレコード配列へ変換する。
   * プレイヤー台帳ストアの境界電文配列を返す。
   * @returns {Array<{ id: string, name: string }>} プレイヤーレコード配列
   */
  toRecords() {
    return this.#players.map((player) => player.toRecord());
  }
}
