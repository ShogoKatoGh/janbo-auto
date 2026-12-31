import { DatabaseSync, type SqliteInputValue } from 'node:sqlite';

const READ_QUERY_PATTERN = /^\s*(SELECT|PRAGMA|WITH|EXPLAIN)\b/i;

/**
 * node:sqlite（DatabaseSync）をラップして Cloudflare Durable Objects 付設 SqlStorage（ctx.storage.sql）契約を再現するクラス。
 */
export class SqliteDurableObjectStorage {
  private readonly sqlite: DatabaseSync;

  /**
   * 実 SQLite データベース（既定インメモリ）を開く。
   *
   * @param location SQLite パスまたは ':memory:'
   */
  constructor(location: string = ':memory:') {
    this.sqlite = new DatabaseSync(location);
  }

  /**
   * Cloudflare SqlStorage 互換の exec(query, ...bindings) インターフェースを提供する。
   *
   * @returns SqlStorage 互換オブジェクト
   */
  asSqlStorage(): SqlStorage {
    const sqlite = this.sqlite;
    const sqlStorage = {
      exec<T extends Record<string, SqlStorageValue>>(
        query: string,
        ...bindings: unknown[]
      ): SqlStorageCursor<T> {
        const normalizedBindings: SqliteInputValue[] = [];
        for (let i = 0; i < bindings.length; i += 1) {
          const item = bindings[i];
          if (
            item === null ||
            item === undefined ||
            typeof item === 'string' ||
            typeof item === 'number' ||
            typeof item === 'bigint'
          ) {
            normalizedBindings.push(item === undefined ? null : item);
          } else if (item instanceof Uint8Array) {
            normalizedBindings.push(item);
          } else if (item instanceof ArrayBuffer) {
            normalizedBindings.push(new Uint8Array(item));
          } else {
            throw new TypeError(`SqlStorage バインドに未対応の型が渡されました: ${typeof item}`);
          }
        }

        const trimmed = query.trim();
        let rows: T[] = [];
        let rowsRead = 0;
        let rowsWritten = 0;

        if (READ_QUERY_PATTERN.test(trimmed)) {
          const stmt = sqlite.prepare(trimmed);
          rows = stmt.all(...normalizedBindings) as T[];
          rowsRead = rows.length;
        } else if (normalizedBindings.length === 0) {
          sqlite.exec(trimmed);
        } else {
          const stmt = sqlite.prepare(trimmed);
          const result = stmt.run(...normalizedBindings);
          rowsWritten = Number(result.changes);
        }

        const firstRow = rows[0];
        const columnNames = firstRow !== undefined ? Object.keys(firstRow) : [];
        let index = 0;

        const cursor = {
          columnNames,
          get rowsRead(): number {
            return rowsRead;
          },
          get rowsWritten(): number {
            return rowsWritten;
          },
          next(): { done?: false; value: T } | { done: true; value?: never } {
            if (index < rows.length) {
              const value = rows[index]!;
              index += 1;
              return { done: false, value };
            }
            return { done: true };
          },
          toArray(): T[] {
            return [...rows];
          },
          one(): T {
            if (rows.length !== 1) {
              throw new Error(`one() は1行を期待しましたが ${rows.length} 行返却されました。`);
            }
            return rows[0]!;
          },
          *raw<U extends SqlStorageValue[]>(): IterableIterator<U> {
            for (let i = 0; i < rows.length; i += 1) {
              const row = rows[i]!;
              const values = columnNames.map((col) => row[col] as SqlStorageValue);
              yield values as U;
            }
          },
          *[Symbol.iterator](): IterableIterator<T> {
            for (let i = 0; i < rows.length; i += 1) {
              yield rows[i]!;
            }
          },
        };
        return cursor as unknown as SqlStorageCursor<T>;
      },
      get databaseSize(): number {
        return 0;
      },
    };
    return sqlStorage as unknown as SqlStorage;
  }

  /**
   * テスト検証用にローカル SQLite へ直接 SELECT クエリを実行して全行返す。
   *
   * @param query SELECT SQL 文
   * @param bindings バインドパラメータ
   * @returns 結果行配列
   */
  queryRows<T>(query: string, ...bindings: SqliteInputValue[]): T[] {
    const stmt = this.sqlite.prepare(query);
    return stmt.all(...bindings) as T[];
  }

  /**
   * テスト検証用にローカル SQLite へ直接更新 SQL（破損データ注入等）を実行する。
   *
   * @param query SQL 文
   * @param bindings バインドパラメータ
   */
  execSql(query: string, ...bindings: SqliteInputValue[]): void {
    const stmt = this.sqlite.prepare(query);
    stmt.run(...bindings);
  }

  /**
   * 内部 SQLite データベースを閉じる。
   */
  close(): void {
    this.sqlite.close();
  }
}
