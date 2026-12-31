import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { SqliteD1PreparedStatement } from './SqliteD1PreparedStatement.js';

const PRAGMA_FOREIGN_KEYS_PATTERN = /^\s*PRAGMA\s+foreign_keys\s*=/i;
const DEFAULT_MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../migrations');

/**
 * node:sqlite（DatabaseSync）をラップして Cloudflare D1 の D1Database 契約を再現するテストハーネスクラス。
 */
export class SqliteD1Database implements D1Database {
  private readonly sqlite: DatabaseSync;
  private forcedFailureMessage: string | null = null;

  /**
   * 実 SQLite データベース（既定はインメモリ）を開く。
   *
   * @param location SQLite ファイルパスまたは ':memory:'
   */
  constructor(location: string = ':memory:') {
    this.sqlite = new DatabaseSync(location);
  }

  /**
   * マイグレーション DDL 等の複数 SQL 文を一括適用する。
   *
   * @param sqlText SQL テキスト
   */
  applySql(sqlText: string): void {
    this.sqlite.exec(sqlText);
  }

  /**
   * 指定ディレクトリ（既定は worker/migrations）配下の全 .sql マイグレーションファイルをファイル名昇順で順次適用する。
   *
   * @param migrationsDir マイグレーションディレクトリパス
   * @returns 適用したマイグレーションファイル名配列
   */
  applyMigrationsDirectory(migrationsDir: string = DEFAULT_MIGRATIONS_DIR): readonly string[] {
    const fileNames = readdirSync(migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    if (fileNames.length === 0) {
      throw new Error(`マイグレーション SQL が見つかりません: ${migrationsDir}`);
    }
    for (let i = 0; i < fileNames.length; i += 1) {
      const fileName = fileNames[i]!;
      const sqlText = readFileSync(resolve(migrationsDir, fileName), 'utf-8');
      this.sqlite.exec(sqlText);
    }
    return fileNames;
  }

  /**
   * 障害シミュレーションの有効・無効を設定する。
   *
   * @param errorMessage 送出する障害メッセージ（null で解除）
   */
  setSimulatedFailure(errorMessage: string | null): void {
    this.forcedFailureMessage = errorMessage;
  }

  /**
   * 内部の SQLite 接続を閉じる。
   */
  close(): void {
    this.sqlite.close();
  }

  /**
   * SQL 文から D1 互換プリペアドステートメントを生成する。
   *
   * @param query SQL 文
   * @returns プリペアドステートメント
   */
  prepare(query: string): D1PreparedStatement {
    return new SqliteD1PreparedStatement(this.sqlite, query, () => {
      if (this.forcedFailureMessage !== null) {
        throw new Error(this.forcedFailureMessage);
      }
    });
  }

  /**
   * 複数ステートメントを単一トランザクションとして原子実行する。
   * 先頭に PRAGMA foreign_keys 設定がある場合は SQLite 仕様に従いトランザクション開始前に適用する。
   *
   * @param statements 実行対象ステートメント配列
   * @returns 各ステートメントの実行結果配列
   */
  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    if (this.forcedFailureMessage !== null) {
      throw new Error(this.forcedFailureMessage);
    }
    const typedStatements: SqliteD1PreparedStatement[] = [];
    for (let i = 0; i < statements.length; i += 1) {
      const stmt = statements[i];
      if (!(stmt instanceof SqliteD1PreparedStatement)) {
        throw new TypeError('SqliteD1Database 以外のステートメントは実行できません。');
      }
      typedStatements.push(stmt);
    }

    const results: D1Result<T>[] = [];
    let index = 0;
    while (
      index < typedStatements.length &&
      PRAGMA_FOREIGN_KEYS_PATTERN.test(typedStatements[index]?.sql ?? '')
    ) {
      const pragmaStmt = typedStatements[index];
      if (pragmaStmt !== undefined) {
        results.push(pragmaStmt.executeSync<T>());
      }
      index += 1;
    }

    if (index >= typedStatements.length) {
      return results;
    }

    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      for (let i = index; i < typedStatements.length; i += 1) {
        const stmt = typedStatements[i];
        if (stmt !== undefined) {
          results.push(stmt.executeSync<T>());
        }
      }
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  /**
   * 生 SQL スクリプトを実行する。
   *
   * @param query SQL 文
   * @returns 実行結果サマリ
   */
  async exec(query: string): Promise<D1ExecResult> {
    if (this.forcedFailureMessage !== null) {
      throw new Error(this.forcedFailureMessage);
    }
    const startMs = Date.now();
    this.sqlite.exec(query);
    return {
      count: 1,
      duration: Date.now() - startMs,
    };
  }

  /**
   * D1 セッション互換オブジェクトを返す。
   *
   * @returns D1DatabaseSession 互換オブジェクト
   */
  withSession(): D1DatabaseSession {
    return {
      prepare: (query: string) => this.prepare(query),
      batch: <T = unknown>(statements: D1PreparedStatement[]) => this.batch<T>(statements),
      getBookmark: () => null,
    };
  }

  /**
   * 非推奨の dump メソッド（テストハーネス未対応）。
   */
  async dump(): Promise<ArrayBuffer> {
    throw new Error('dump() は SqliteD1Database ハーネスでは未対応です。');
  }
}
