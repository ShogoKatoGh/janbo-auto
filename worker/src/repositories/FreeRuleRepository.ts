import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import {
  type FreeRuleItem,
  FreeRuleSpec,
  type RawFreeRuleRow,
} from '../values/FreeRuleSpec.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const SELECT_FREE_RULE_COLUMNS = `
  FREE_RULE_ID, RULE_NAME, TABLE_PLAYER_COUNT, PRESET_FLG,
  POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT,
  DISPLAY_ORDER, LOCK_VERSION`;

/**
 * M_FREE_RULE テーブルの永続化アクセスと削除保護検査を担うリポジトリクラス。
 */
export class FreeRuleRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持するフリー計算ルール台帳リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 指定ユーザーが所有するフリー計算ルール台帳一覧を表示順（DISPLAY_ORDER ASC）で取得する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @returns フリー計算ルール一覧
   */
  async listByOwner(ownerUserId: string): Promise<FreeRuleItem[]> {
    const rows = await this.gateway.queryAll<RawFreeRuleRow>(
      `SELECT ${SELECT_FREE_RULE_COLUMNS}
         FROM M_FREE_RULE
        WHERE OWNER_USER_ID = ?
        ORDER BY DISPLAY_ORDER ASC, FREE_RULE_ID ASC`,
      [ownerUserId],
    );
    const items: FreeRuleItem[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      items.push(new FreeRuleSpec(rows[i]!).toResponseItem());
    }
    return items;
  }

  /**
   * 所有ユーザー ID とフリー計算ルール ID の複合主キーでフリー計算ルール仕様を取得する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param freeRuleId フリー計算ルール ID
   * @returns フリー計算ルール仕様（不在時は null）
   */
  async findSpecById(ownerUserId: string, freeRuleId: string): Promise<FreeRuleSpec | null> {
    const row = await this.gateway.queryFirst<RawFreeRuleRow>(
      `SELECT ${SELECT_FREE_RULE_COLUMNS}
         FROM M_FREE_RULE
        WHERE OWNER_USER_ID = ?
          AND FREE_RULE_ID = ?`,
      [ownerUserId, freeRuleId],
    );
    if (row === null) {
      return null;
    }
    return new FreeRuleSpec(row);
  }

  /**
   * 所有ユーザー ID とフリー計算ルール ID の複合主キーで1件取得する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param freeRuleId フリー計算ルール ID
   * @returns フリー計算ルールレコード（不在時は null）
   */
  async findById(ownerUserId: string, freeRuleId: string): Promise<FreeRuleItem | null> {
    const spec = await this.findSpecById(ownerUserId, freeRuleId);
    if (spec === null) {
      return null;
    }
    return spec.toResponseItem();
  }

  /**
   * 既存の所有フリー計算ルール全件の DISPLAY_ORDER を +1 し、新規ルールを先頭（DISPLAY_ORDER = 0）へ原子登録する。
   * ID 重複時はトランザクション全体をロールバックして 409 Conflict を送出する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param spec 検証済みフリー計算ルール仕様（displayOrder = 0）
   * @param now 登録基準 UTC 日時
   * @returns 作成されたフリー計算ルールレコード
   */
  async createAtTop(
    ownerUserId: string,
    spec: FreeRuleSpec,
    now: UtcTimestamp,
  ): Promise<FreeRuleItem> {
    try {
      await this.gateway.executeBatch([
        {
          sql: `UPDATE M_FREE_RULE
                   SET DISPLAY_ORDER = DISPLAY_ORDER + 1
                 WHERE OWNER_USER_ID = ?`,
          bindings: [ownerUserId],
        },
        spec.toInsertStatement(ownerUserId, now.toIsoString()),
      ]);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
        throw new ApiError(
          409,
          'FREE_RULE_ID_ALREADY_EXISTS',
          '同じ ID のフリー計算ルールが既に登録されています。',
        );
      }
      throw error;
    }
    return spec.toResponseItem();
  }

  /**
   * 楽観ロック（LOCK_VERSION）でフリー計算ルールを更新する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param spec 更新後の検証済みフリー計算ルール仕様
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @param now 更新基準 UTC 日時
   * @returns 更新成功時は true、対象不在またはバージョン不一致時は false
   */
  async updateWithLock(
    ownerUserId: string,
    spec: FreeRuleSpec,
    baseVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const statement = spec.toUpdateStatement(ownerUserId, baseVersion, now.toIsoString());
    const result = await this.gateway.execute(statement.sql, statement.bindings);
    return result.meta.changes === 1;
  }

  /**
   * 指定ユーザーが所有するフリー計算ルール全体件数を返す（RULE-FREE-002 最後の1件保護用）。
   *
   * @param ownerUserId 所有ユーザー ID
   * @returns 所有フリー計算ルール件数
   */
  async countByOwner(ownerUserId: string): Promise<number> {
    const row = await this.gateway.queryFirst<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT
         FROM M_FREE_RULE
        WHERE OWNER_USER_ID = ?`,
      [ownerUserId],
    );
    return row?.CNT ?? 0;
  }

  /**
   * 本人所有の ACTIVE なフリー対局セッションにおいて、指定フリー計算ルール ID が参照中であるかを判定する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param freeRuleId フリー計算ルール ID
   * @returns 参照中の場合 true
   */
  async isReferencedByActiveFreeSession(
    ownerUserId: string,
    freeRuleId: string,
  ): Promise<boolean> {
    const row = await this.gateway.queryFirst<{ REFERENCED: number }>(
      `SELECT 1 AS REFERENCED
         FROM T_FREE_SESSION s
        WHERE s.OWNER_USER_ID = ?
          AND s.SESSION_STATUS = 'ACTIVE'
          AND s.FREE_RULE_ID = ?
        LIMIT 1`,
      [ownerUserId, freeRuleId],
    );
    return row !== null;
  }

  /**
   * 楽観ロック・所有フリー計算ルール残件数2件以上・ACTIVE フリー対局未参照の3条件を単一 SQL で原子検証して削除する（RULE-FREE-002）。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param freeRuleId フリー計算ルール ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @returns 削除成功時は true、いずれかの前提条件不成立時は false
   */
  async deleteWithGuard(
    ownerUserId: string,
    freeRuleId: string,
    expectedLockVersion: number,
  ): Promise<boolean> {
    const result = await this.gateway.execute(
      `DELETE FROM M_FREE_RULE
        WHERE OWNER_USER_ID = ?
          AND FREE_RULE_ID = ?
          AND LOCK_VERSION = ?
          AND (
            SELECT COUNT(*)
              FROM M_FREE_RULE r_all
             WHERE r_all.OWNER_USER_ID = M_FREE_RULE.OWNER_USER_ID
          ) > 1
          AND NOT EXISTS (
            SELECT 1
              FROM T_FREE_SESSION s
             WHERE s.OWNER_USER_ID = M_FREE_RULE.OWNER_USER_ID
               AND s.SESSION_STATUS = 'ACTIVE'
               AND s.FREE_RULE_ID = M_FREE_RULE.FREE_RULE_ID
          )`,
      [ownerUserId, freeRuleId, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }
}
