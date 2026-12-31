import type { DatabaseSync, SqliteInputValue } from 'node:sqlite';

const RETURNS_ROWS_PATTERN = /^\s*(SELECT|WITH|EXPLAIN)\b/i;
const PRAGMA_SET_PATTERN = /^\s*PRAGMA\b[^;]*=/i;
const PRAGMA_QUERY_PATTERN = /^\s*PRAGMA\b/i;
const RETURNING_CLAUSE_PATTERN = /\bRETURNING\b/i;

/**
 * node:sqlite（DatabaseSync）を用いて Cloudflare D1 の D1PreparedStatement 契約を再現するテストハーネスクラス。
 */
export class SqliteD1PreparedStatement implements D1PreparedStatement {
  private readonly sqlite: DatabaseSync;
  readonly sql: string;
  private readonly bindings: SqliteInputValue[];
  private readonly checkFailure: () => void;

  /**
   * SQL 文・バインド値・障害注入コールバックを保持するステートメントを生成する。
   *
   * @param sqlite 実 SQLite 接続
   * @param sql SQL 文
   * @param checkFailure 障害注入チェック関数
   * @param bindings バインド済みパラメータ配列
   */
  constructor(
    sqlite: DatabaseSync,
    sql: string,
    checkFailure: () => void,
    bindings: readonly SqliteInputValue[] = [],
  ) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.checkFailure = checkFailure;
    this.bindings = [...bindings];
  }

  /**
   * バインドパラメータを設定した新しいステートメントを返す。
   *
   * @param values バインド値一覧
   * @returns バインド済みステートメント
   */
  bind(...values: unknown[]): D1PreparedStatement {
    const converted: SqliteInputValue[] = [];
    for (let i = 0; i < values.length; i += 1) {
      const value = values[i];
      if (
        value === null ||
        typeof value === 'number' ||
        typeof value === 'bigint' ||
        typeof value === 'string' ||
        value instanceof Uint8Array
      ) {
        converted.push(value);
      } else {
        throw new TypeError(`未対応の SQLite バインド型です: ${typeof value}`);
      }
    }
    return new SqliteD1PreparedStatement(this.sqlite, this.sql, this.checkFailure, converted);
  }

  /**
   * 同期実行して D1Result 互換オブジェクトを返す（batch 内の原子的トランザクション実行用）。
   *
   * @returns D1Result 互換オブジェクト
   */
  executeSync<T = Record<string, unknown>>(): D1Result<T> {
    this.checkFailure();
    const startMs = Date.now();
    const trimmed = this.sql.trim();
    const isPragmaSet = PRAGMA_SET_PATTERN.test(trimmed);
    const returnsRows =
      !isPragmaSet &&
      (RETURNS_ROWS_PATTERN.test(trimmed) ||
        PRAGMA_QUERY_PATTERN.test(trimmed) ||
        RETURNING_CLAUSE_PATTERN.test(trimmed));

    if (isPragmaSet) {
      this.sqlite.exec(trimmed);
      return {
        results: [] as T[],
        success: true,
        meta: {
          duration: Date.now() - startMs,
          size_after: 0,
          rows_read: 0,
          rows_written: 0,
          last_row_id: 0,
          changed_db: false,
          changes: 0,
        },
      };
    }

    const statement = this.sqlite.prepare(trimmed);
    if (returnsRows) {
      const rows = statement.all(...this.bindings) as T[];
      return {
        results: rows,
        success: true,
        meta: {
          duration: Date.now() - startMs,
          size_after: 0,
          rows_read: rows.length,
          rows_written: 0,
          last_row_id: 0,
          changed_db: false,
          changes: 0,
        },
      };
    }

    const info = statement.run(...this.bindings);
    const changes = Number(info.changes);
    const lastRowId = Number(info.lastInsertRowid);
    return {
      results: [] as T[],
      success: true,
      meta: {
        duration: Date.now() - startMs,
        size_after: 0,
        rows_read: 0,
        rows_written: changes,
        last_row_id: lastRowId,
        changed_db: changes > 0,
        changes,
      },
    };
  }

  /**
   * 結果の先頭行または指定カラム値を取得する。
   *
   * @param colName 取得対象カラム名（省略時は行オブジェクト全体）
   * @returns 先頭行またはカラム値（不在時は null）
   */
  async first<T = unknown>(colName: string): Promise<T | null>;
  async first<T = Record<string, unknown>>(): Promise<T | null>;
  async first<T = unknown>(colName?: string): Promise<T | null> {
    const result = this.executeSync<Record<string, unknown>>();
    const firstRow = result.results[0];
    if (firstRow === undefined) {
      return null;
    }
    if (colName !== undefined) {
      if (!(colName in firstRow)) {
        throw new Error(`カラム ${colName} は結果に存在しません。`);
      }
      return (firstRow[colName] ?? null) as T | null;
    }
    return firstRow as T;
  }

  /**
   * SQL を実行して D1Result を返す。
   *
   * @returns 実行結果
   */
  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.executeSync<T>();
  }

  /**
   * 全行を取得して D1Result を返す。
   *
   * @returns 照会結果
   */
  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.executeSync<T>();
  }

  /**
   * 配列形式で全行を取得する。
   *
   * @param options カラム名先頭行付与オプション
   * @returns 行配列
   */
  async raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  async raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<unknown[]> {
    const result = this.executeSync<Record<string, unknown>>();
    const rows = result.results;
    const firstRow = rows[0];
    const columns = firstRow !== undefined ? Object.keys(firstRow) : [];
    const values = rows.map((row) => columns.map((col) => row[col])) as T[];
    if (options?.columnNames === true) {
      return [columns, ...values];
    }
    return values;
  }
}
