import type { SqliteInputValue } from 'node:sqlite';
import type { Clock } from '../../src/clock/Clock.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { GameSessionRoom } from '../../src/durable/GameSessionRoom.js';
import { LoopbackWebSocket } from './LoopbackWebSocket.js';
import { LoopbackWebSocketUpgradeFactory } from './LoopbackWebSocketUpgradeFactory.js';
import { SqliteDurableObjectStorage } from './SqliteDurableObjectStorage.js';

interface RoomEntry {
  readonly id: DurableObjectId;
  readonly sqliteStorage: SqliteDurableObjectStorage;
  readonly acceptedSockets: Set<LoopbackWebSocket>;
  readonly socketTags: Map<LoopbackWebSocket, readonly string[]>;
  instance: GameSessionRoom | null;
}

/**
 * node:sqlite バックエンドで DurableObjectNamespace・DurableObjectState（ctx.storage.sql + Hibernation API）を再現するテストハーネスクラス。
 */
export class SqliteDurableObjectNamespace implements DurableObjectNamespace {
  private readonly envProvider: () => WorkerEnv;
  private readonly clock: Clock;
  private readonly webSocketFactory: LoopbackWebSocketUpgradeFactory;
  private readonly rooms: Map<string, RoomEntry> = new Map();

  /**
   * Workers 環境取得コールバックと時計を保持するテスト用 DO 名前空間を生成する。
   *
   * @param envProvider WorkerEnv を返す関数
   * @param clock テスト用時計
   */
  constructor(envProvider: () => WorkerEnv, clock: Clock) {
    this.envProvider = envProvider;
    this.clock = clock;
    this.webSocketFactory = new LoopbackWebSocketUpgradeFactory();
  }

  /**
   * 名前（gameSessionId）から決定的な DurableObjectId を生成する。
   *
   * @param name ルーム名（対局セッション ID）
   * @returns DurableObjectId
   */
  idFromName(name: string): DurableObjectId {
    const idValue = `do-room:${name}`;
    return {
      name,
      toString: () => idValue,
      equals: (other: DurableObjectId) => other.toString() === idValue,
    };
  }

  /**
   * 文字列から DurableObjectId を復元する。
   *
   * @param hexId ID 文字列
   * @returns DurableObjectId
   */
  idFromString(hexId: string): DurableObjectId {
    return {
      toString: () => hexId,
      equals: (other: DurableObjectId) => other.toString() === hexId,
    };
  }

  /**
   * 新規一意 DurableObjectId を生成する。
   *
   * @returns DurableObjectId
   */
  newUniqueId(): DurableObjectId {
    return this.idFromString(`do-unique:${crypto.randomUUID()}`);
  }

  /**
   * 指定 ID の DurableObjectStub を取得する。
   *
   * @param id DurableObjectId
   * @returns DurableObjectStub
   */
  get(id: DurableObjectId): DurableObjectStub {
    const entry = this.getOrCreateRoomEntry(id);
    const stub = {
      id,
      name: id.name,
      fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const request = input instanceof Request ? input : new Request(input, init);
        const room = this.ensureRoomInstance(entry);
        return room.fetch(request);
      },
    };
    return stub as unknown as DurableObjectStub;
  }

  /**
   * 名前から直接 DurableObjectStub を取得する。
   *
   * @param name ルーム名
   * @returns DurableObjectStub
   */
  getByName(name: string): DurableObjectStub {
    return this.get(this.idFromName(name));
  }

  /**
   * jurisdiction 指定互換メソッド（同一名前空間を返す）。
   *
   * @returns 自身の DurableObjectNamespace
   */
  jurisdiction(): DurableObjectNamespace {
    return this;
  }

  /**
   * 指定対局ルームの SQLite ストレージエントリを取得または新規作成する。
   *
   * @param id DurableObjectId
   * @returns ルームエントリ
   */
  getOrCreateRoomEntry(id: DurableObjectId): RoomEntry {
    const key = id.toString();
    let entry = this.rooms.get(key);
    if (entry === undefined) {
      entry = {
        id,
        sqliteStorage: new SqliteDurableObjectStorage(':memory:'),
        acceptedSockets: new Set(),
        socketTags: new Map(),
        instance: null,
      };
      this.rooms.set(key, entry);
    }
    return entry;
  }

  /**
   * ルームエントリに対応する GameSessionRoom インスタンスを返す。破棄済みの場合は同一 SQLite ストレージで再生成する。
   *
   * @param entry ルームエントリ
   * @returns GameSessionRoom インスタンス
   */
  ensureRoomInstance(entry: RoomEntry): GameSessionRoom {
    if (entry.instance !== null) {
      return entry.instance;
    }

    const sqlStorage = entry.sqliteStorage.asSqlStorage();
    const state = {
      id: entry.id,
      props: undefined,
      storage: {
        sql: sqlStorage,
      },
      waitUntil: (promise: Promise<unknown>) => {
        void promise;
      },
      blockConcurrencyWhile: async <T>(callback: () => Promise<T>): Promise<T> => callback(),
      acceptWebSocket: (ws: WebSocket, tags?: string[]) => {
        const loopback = ws as unknown as LoopbackWebSocket;
        entry.acceptedSockets.add(loopback);
        entry.socketTags.set(loopback, tags ?? []);
        loopback.bindServerHooks({
          onMessage: async (serverSocket, payload) => {
            const room = this.ensureRoomInstance(entry);
            await room.webSocketMessage(serverSocket as unknown as WebSocket, payload);
          },
          onClose: async (serverSocket, code, reason, wasClean) => {
            const room = this.ensureRoomInstance(entry);
            await room.webSocketClose(
              serverSocket as unknown as WebSocket,
              code,
              reason,
              wasClean,
            );
          },
          onError: async (serverSocket, error) => {
            const room = this.ensureRoomInstance(entry);
            await room.webSocketError(serverSocket as unknown as WebSocket, error);
          },
          onServerClosed: (serverSocket) => {
            entry.acceptedSockets.delete(serverSocket);
            entry.socketTags.delete(serverSocket);
          },
        });
      },
      getWebSockets: (tag?: string): WebSocket[] => {
        const result: WebSocket[] = [];
        for (const socket of entry.acceptedSockets) {
          if (tag !== undefined) {
            const tags = entry.socketTags.get(socket) ?? [];
            if (!tags.includes(tag)) {
              continue;
            }
          }
          result.push(socket as unknown as WebSocket);
        }
        return result;
      },
      getTags: (ws: WebSocket): string[] => {
        const tags = entry.socketTags.get(ws as unknown as LoopbackWebSocket) ?? [];
        return [...tags];
      },
    };

    entry.instance = new GameSessionRoom(
      state as unknown as DurableObjectState,
      this.envProvider(),
      {
        clock: this.clock,
        webSocketFactory: this.webSocketFactory,
      },
    );
    return entry.instance;
  }

  /**
   * 指定対局ルームの DO インスタンスをメモリから破棄し、再起動・Hibernation 復帰をシミュレートする。
   * 付設 SQLite（processed_mutations / consumed_ws_tickets）および Hibernation ソケット状態は保持される。
   *
   * @param gameSessionId 対象対局セッション ID
   */
  evictRoomInstance(gameSessionId: string): void {
    const entry = this.rooms.get(this.idFromName(gameSessionId).toString());
    if (entry !== undefined) {
      entry.instance = null;
    }
  }

  /**
   * 指定クライアントソケットに対応するサーバー側ソケットで webSocketError イベントを発生させる。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param clientSocket クライアント側 LoopbackWebSocket
   * @param error 発生させるエラーオブジェクト
   */
  async triggerWebSocketError(
    gameSessionId: string,
    clientSocket: LoopbackWebSocket,
    error: unknown,
  ): Promise<void> {
    const entry = this.rooms.get(this.idFromName(gameSessionId).toString());
    const serverSocket = clientSocket.peerSocket();
    if (entry === undefined || serverSocket === null) {
      throw new Error('対象ルームまたはサーバーソケットが見つかりません。');
    }
    const room = this.ensureRoomInstance(entry);
    await room.webSocketError(serverSocket as unknown as WebSocket, error);
  }

  /**
   * テスト検証用に指定対局ルームのローカル SQLite へ直接 SELECT を実行する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param sql SELECT SQL 文
   * @param bindings バインドパラメータ
   * @returns 結果行配列
   */
  queryRoomSql<T>(
    gameSessionId: string,
    sql: string,
    ...bindings: SqliteInputValue[]
  ): T[] {
    const entry = this.rooms.get(this.idFromName(gameSessionId).toString());
    if (entry === undefined) {
      return [];
    }
    return entry.sqliteStorage.queryRows<T>(sql, ...bindings);
  }

  /**
   * テスト検証用に指定対局ルームのローカル SQLite へ直接更新 SQL を実行する。
   *
   * @param gameSessionId 対象対局セッション ID
   * @param sql SQL 文
   * @param bindings バインドパラメータ
   */
  execRoomSql(gameSessionId: string, sql: string, ...bindings: SqliteInputValue[]): void {
    const entry = this.getOrCreateRoomEntry(this.idFromName(gameSessionId));
    entry.sqliteStorage.execSql(sql, ...bindings);
  }

  /**
   * 全ルームの SQLite データベースを閉じる。
   */
  close(): void {
    for (const entry of this.rooms.values()) {
      entry.sqliteStorage.close();
    }
    this.rooms.clear();
  }
}
