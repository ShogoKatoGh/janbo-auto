import { Player } from './Player.js';

/**
 * プレイヤー台帳ストアのコレクションを封入する一覧クラスである。
 * プレイヤーの登録順維持、ID・名称の一意性保証、検索、改名、色変更、削除、および初期メンバー生成を担う。
 */
export class PlayerList {
  /** @type {Player[]} */
  #players;

  /**
   * プレイヤー一覧オブジェクトを生成する。
   * 初期要素が渡された場合は各要素を検証し、IDおよび名称の重複がないことを確認して登録する。
   * @param {Array<Player|{ id: string, name: string, colorIdx: number }>} [initialPlayers] 初期プレイヤー一覧
   */
  constructor(initialPlayers = []) {
    if (!Array.isArray(initialPlayers)) {
      throw new Error('プレイヤー一覧の初期データは配列である必要がある');
    }
    this.#players = [];
    for (const item of initialPlayers) {
      const player = item instanceof Player ? item : new Player(item);
      this.add(player);
    }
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
   * 新規対局作成時の4人以上チェックなどに用いる。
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
   * 新規対局作成時の初期参加メンバー4人の取得に用いる。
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
   * @param {Player|{ id: string, name: string, colorIdx: number }} candidate 追加するプレイヤー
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
   * 指定プレイヤーのメンバー選択識別用の識別色番号を変更する。
   * 対象の存在と0〜5の整数制約を検証して更新する。
   * @param {string} playerId 対象プレイヤーID
   * @param {number} newColorIdx 新しい識別色番号
   * @returns {Player} 更新後のプレイヤー
   */
  changeColor(playerId, newColorIdx) {
    const target = this.getById(playerId);
    target.changeColor(newColorIdx);
    return target;
  }

  /**
   * 指定プレイヤーを台帳から削除する。
   * 対象が存在しない場合は対象不在エラーを送出する。参照整合性チェックは呼び出し元の統合ストアで事前に検証する。
   * @param {string} playerId 削除対象プレイヤーID
   */
  remove(playerId) {
    const index = this.indexOfId(playerId);
    if (index === -1) {
      throw new Error(`削除対象のプレイヤーが存在しない: ${String(playerId)}`);
    }
    this.#players.splice(index, 1);
  }

  /**
   * 初期サンプルデータ用の5人メンバーで台帳を置き換える。
   * 初回起動およびサンプルデータ復元時に用いる。
   */
  loadSampleDefaults() {
    const defaults = [
      new Player({ id: 'p1', name: '田中', colorIdx: 0 }),
      new Player({ id: 'p2', name: '佐藤', colorIdx: 1 }),
      new Player({ id: 'p3', name: '鈴木', colorIdx: 2 }),
      new Player({ id: 'p4', name: '高橋', colorIdx: 3 }),
      new Player({ id: 'p5', name: '渡辺', colorIdx: 4 }),
    ];
    this.#players = defaults;
  }

  /**
   * 全データ初期化用の初期プレイヤー4人で台帳を置き換える。
   * `プレイヤー1`〜`プレイヤー4` の4名を生成する。
   */
  loadEmptyDefaults() {
    const defaults = [
      new Player({ id: 'p1', name: 'プレイヤー1', colorIdx: 0 }),
      new Player({ id: 'p2', name: 'プレイヤー2', colorIdx: 1 }),
      new Player({ id: 'p3', name: 'プレイヤー3', colorIdx: 2 }),
      new Player({ id: 'p4', name: 'プレイヤー4', colorIdx: 3 }),
    ];
    this.#players = defaults;
  }

  /**
   * 永続化およびJSON出力用のプレイヤーレコード配列へ変換する。
   * プレイヤー台帳ストアの境界電文配列を返す。
   * @returns {Array<{ id: string, name: string, colorIdx: number }>} プレイヤーレコード配列
   */
  toRecords() {
    return this.#players.map((player) => player.toRecord());
  }
}
