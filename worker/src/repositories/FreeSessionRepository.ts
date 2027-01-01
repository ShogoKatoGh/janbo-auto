import type { D1DatabaseGateway, SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import {
  type BootstrapFreeSessionItem,
  FreeSessionSnapshot,
  type RawFreeGameRow,
  type RawFreeSessionRow,
} from '../values/FreeSessionSnapshot.js';

const SELECT_FREE_SESSION_COLUMNS = `
  s.FREE_SESSION_ID, s.OWNER_USER_ID, s.GAME_DATE, s.FREE_RULE_ID,
  s.APPLIED_RULE_NAME, s.APPLIED_TABLE_PLAYER_COUNT,
  s.POINT_RATE_AMOUNT, s.CHIP_RATE_AMOUNT, s.GAME_FEE_AMOUNT, s.TOP_PRIZE_FEE_AMOUNT,
  s.CHIP_DELTA_COUNT, s.MANUAL_TOTAL_FEE_AMOUNT, s.MEMO_TEXT,
  s.SESSION_STATUS, s.DELETED_DATETIME, s.LOCK_VERSION`;

/**
 * フリー対局セッション（T_FREE_SESSION および T_FREE_GAME）の単一読み書き正本を担うリポジトリクラス。
 */
export class FreeSessionRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持するフリー対局セッションリポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 指定ユーザー本人が所有する全 ACTIVE フリー対局一式（bootstrap・GET /api/v1/free-sessions 共通）を固定バインド数で取得する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @returns 所有 ACTIVE フリー対局一式配列
   */
  async listActiveByOwner(ownerUserId: string): Promise<BootstrapFreeSessionItem[]> {
    const sessionRows = await this.gateway.queryAll<RawFreeSessionRow>(
      `SELECT ${SELECT_FREE_SESSION_COLUMNS}
         FROM T_FREE_SESSION s
        WHERE s.OWNER_USER_ID = ?
          AND s.SESSION_STATUS = 'ACTIVE'
        ORDER BY s.GAME_DATE DESC, s.SYS_CREATED_DATETIME DESC, s.FREE_SESSION_ID ASC`,
      [ownerUserId],
    );

    if (sessionRows.length === 0) {
      return [];
    }

    const gameRows = await this.gateway.queryAll<RawFreeGameRow>(
      `SELECT g.FREE_SESSION_ID, g.HALF_GAME_NO, g.FREE_GAME_ID,
              g.FINISH_RANK_NO, g.DIRECT_POINT_TENTH, g.LOCK_VERSION
         FROM T_FREE_GAME g
        WHERE EXISTS (
          SELECT 1
            FROM T_FREE_SESSION s
           WHERE s.FREE_SESSION_ID = g.FREE_SESSION_ID
             AND s.OWNER_USER_ID = ?
             AND s.SESSION_STATUS = 'ACTIVE'
        )
        ORDER BY g.FREE_SESSION_ID ASC, g.HALF_GAME_NO ASC`,
      [ownerUserId],
    );

    const gamesBySession = new Map<string, RawFreeGameRow[]>();
    for (let i = 0; i < gameRows.length; i += 1) {
      const row = gameRows[i]!;
      const list = gamesBySession.get(row.FREE_SESSION_ID) ?? [];
      list.push(row);
      gamesBySession.set(row.FREE_SESSION_ID, list);
    }

    const items: BootstrapFreeSessionItem[] = [];
    for (let i = 0; i < sessionRows.length; i += 1) {
      const s = sessionRows[i]!;
      const snapshot = new FreeSessionSnapshot(s, gamesBySession.get(s.FREE_SESSION_ID) ?? []);
      items.push(snapshot.toResponseItem());
    }
    return items;
  }

  /**
   * フリー対局セッション ID で単一スナップショット（ACTIVE・DELETED 双方、所有者未絞り込み）を取得する。不在時は null を返す。
   *
   * @param freeSessionId フリー対局セッション ID
   * @returns フリー対局スナップショットまたは null
   */
  async findById(freeSessionId: string): Promise<FreeSessionSnapshot | null> {
    const sessionRow = await this.gateway.queryFirst<RawFreeSessionRow>(
      `SELECT ${SELECT_FREE_SESSION_COLUMNS}
         FROM T_FREE_SESSION s
        WHERE s.FREE_SESSION_ID = ?`,
      [freeSessionId],
    );
    if (sessionRow === null) {
      return null;
    }

    const gameRows = await this.gateway.queryAll<RawFreeGameRow>(
      `SELECT FREE_SESSION_ID, HALF_GAME_NO, FREE_GAME_ID,
              FINISH_RANK_NO, DIRECT_POINT_TENTH, LOCK_VERSION
         FROM T_FREE_GAME
        WHERE FREE_SESSION_ID = ?
        ORDER BY HALF_GAME_NO ASC`,
      [freeSessionId],
    );

    return new FreeSessionSnapshot(sessionRow, gameRows);
  }

  /**
   * 新規フリー対局セッションを D1 へ登録する。ID 重複時は 409 Conflict を送出する。
   *
   * @param statement T_FREE_SESSION INSERT ステートメント
   */
  async createSession(statement: SqlStatementInput): Promise<void> {
    try {
      await this.gateway.execute(statement.sql, statement.bindings);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
        throw new ApiError(
          409,
          'FREE_SESSION_ID_ALREADY_EXISTS',
          '同じ ID のフリー対局セッションが既に登録されています。',
        );
      }
      throw error;
    }
  }

  /**
   * 楽観ロックガード付き更新バッチを単一 D1 トランザクションで原子実行し、最終 T_FREE_SESSION 更新の成否を返す。
   *
   * @param statements 楽観ロックガード付き更新 SQL 一覧（末尾が T_FREE_SESSION 更新）
   * @returns 更新確定時 true、楽観ロック競合または非 ACTIVE 時 false
   */
  async executeGuardedMutation(statements: readonly SqlStatementInput[]): Promise<boolean> {
    try {
      const results = await this.gateway.executeBatch(statements);
      const lastResult = results[results.length - 1];
      return lastResult?.meta.changes === 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') && message.includes('FREE_GAME_ID')) {
        throw new ApiError(
          409,
          'FREE_GAME_ID_ALREADY_EXISTS',
          '同じ ID のフリー半荘が既に登録されています。',
        );
      }
      throw error;
    }
  }
}
