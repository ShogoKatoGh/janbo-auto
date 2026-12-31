import { ApiError } from '../errors/ApiError.js';
import { UtcTimestamp } from '../values/UtcTimestamp.js';

const PRAGMA_FOREIGN_KEYS_ON = 'PRAGMA foreign_keys = ON';

/**
 * D1 へのバッチ実行 SQL 入力構造。
 */
export interface SqlStatementInput {
  readonly sql: string;
  readonly bindings?: readonly unknown[];
}

/**
 * D1 疎通確認の正常結果構造。
 */
export interface DatabaseHealthResult {
  readonly database: 'ok';
  readonly checkedAt: UtcTimestamp;
}

/**
 * Cloudflare D1 へのクエリ・バッチ実行および PRAGMA foreign_keys = ON 担保・死活監視を担う外部DB接続先クラス。
 */
export class D1DatabaseGateway {
  private readonly db: D1Database;

  /**
   * D1 バインディングを保持するゲートウェイを生成する。
   *
   * @param db Cloudflare D1 バインディング
   */
  constructor(db: D1Database) {
    this.db = db;
  }

  /**
   * PRAGMA foreign_keys = ON および SELECT 1 により D1 の疎通を検証する。
   * 障害時は 503 Service Unavailable の ApiError を送出する。
   *
   * @returns データベース疎通結果
   */
  async checkHealth(): Promise<DatabaseHealthResult> {
    try {
      const results = await this.db.batch([
        this.db.prepare(PRAGMA_FOREIGN_KEYS_ON),
        this.db.prepare('SELECT 1 AS ok'),
      ]);
      const probeResult = results[1] as D1Result<{ ok: number }> | undefined;
      const firstRow = probeResult?.results?.[0];
      if (!probeResult?.success || firstRow?.ok !== 1) {
        throw new ApiError(503, 'DB_UNAVAILABLE', 'データベースの疎通確認に失敗しました。');
      }
      return {
        database: 'ok',
        checkedAt: new UtcTimestamp(),
      };
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      throw new ApiError(503, 'DB_UNAVAILABLE', 'データベースに接続できません。');
    }
  }

  /**
   * PRAGMA foreign_keys = ON を担保して単一行照会を実行する。
   *
   * @param sql SQL 文
   * @param bindings バインドパラメータ一覧
   * @returns 先頭行（該当なしの場合は null）
   */
  async queryFirst<T>(sql: string, bindings: readonly unknown[] = []): Promise<T | null> {
    const results = await this.executeBatch([{ sql, bindings }]);
    const firstResult = results[0] as D1Result<T> | undefined;
    const row = firstResult?.results?.[0];
    return row === undefined ? null : row;
  }

  /**
   * PRAGMA foreign_keys = ON を担保して複数行照会を実行する。
   *
   * @param sql SQL 文
   * @param bindings バインドパラメータ一覧
   * @returns 照会結果行配列
   */
  async queryAll<T>(sql: string, bindings: readonly unknown[] = []): Promise<T[]> {
    const results = await this.executeBatch([{ sql, bindings }]);
    const firstResult = results[0] as D1Result<T> | undefined;
    return firstResult?.results ?? [];
  }

  /**
   * PRAGMA foreign_keys = ON を担保して単一更新 SQL を実行する。
   *
   * @param sql SQL 文
   * @param bindings バインドパラメータ一覧
   * @returns 実行結果
   */
  async execute(sql: string, bindings: readonly unknown[] = []): Promise<D1Result> {
    const results = await this.executeBatch([{ sql, bindings }]);
    const firstResult = results[0];
    if (firstResult === undefined) {
      throw new ApiError(503, 'DB_UNAVAILABLE', 'データベースの実行結果を取得できませんでした。');
    }
    return firstResult;
  }

  /**
   * 先頭に PRAGMA foreign_keys = ON を付加して複数 SQL を D1 バッチトランザクションで原子実行する。
   *
   * @param statements 実行対象の SQL 一覧（1件以上必須）
   * @returns 各 SQL の実行結果（PRAGMA 分を除く）
   */
  async executeBatch(statements: readonly SqlStatementInput[]): Promise<D1Result[]> {
    if (statements.length === 0) {
      throw new ApiError(400, 'INVALID_SQL_BATCH', '実行する SQL ステートメントが空です。');
    }
    const preparedStatements: D1PreparedStatement[] = [
      this.db.prepare(PRAGMA_FOREIGN_KEYS_ON),
    ];
    for (let i = 0; i < statements.length; i += 1) {
      const statement = statements[i];
      if (statement === undefined || statement.sql.trim().length === 0) {
        throw new ApiError(400, 'INVALID_SQL', '空の SQL ステートメントは実行できません。');
      }
      const prepared = this.db.prepare(statement.sql);
      const bound =
        statement.bindings !== undefined && statement.bindings.length > 0
          ? prepared.bind(...statement.bindings)
          : prepared;
      preparedStatements.push(bound);
    }
    const batchResults = await this.db.batch(preparedStatements);
    return batchResults.slice(1);
  }
}
