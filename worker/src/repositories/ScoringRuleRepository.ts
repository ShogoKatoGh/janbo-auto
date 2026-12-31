import type { GameFormatCode } from '../../../src/domain/GameFormat.js';
import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import {
  type RawScoringRuleRow,
  type ScoringRuleItem,
  ScoringRuleSpec,
} from '../values/ScoringRuleSpec.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const SELECT_SCORING_RULE_COLUMNS = `
  SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG,
  START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT,
  UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH,
  ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE,
  TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG,
  YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE,
  DISPLAY_ORDER, LOCK_VERSION`;

/**
 * M_SCORING_RULE テーブルの永続化アクセスと削除保護検査を担うリポジトリクラス。
 */
export class ScoringRuleRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する計算ルール台帳リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 指定ユーザーが所有する計算ルール台帳一覧を表示順で取得する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @returns 計算ルール一覧
   */
  async listByOwner(ownerUserId: string): Promise<ScoringRuleItem[]> {
    const rows = await this.gateway.queryAll<RawScoringRuleRow>(
      `SELECT ${SELECT_SCORING_RULE_COLUMNS}
         FROM M_SCORING_RULE
        WHERE OWNER_USER_ID = ?
        ORDER BY DISPLAY_ORDER ASC, SCORING_RULE_ID ASC`,
      [ownerUserId],
    );
    const items: ScoringRuleItem[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      items.push(new ScoringRuleSpec(rows[i]!).toResponseItem());
    }
    return items;
  }

  /**
   * 所有者ユーザー ID と計算ルール ID の複合主キーで計算ルール仕様を取得する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param scoringRuleId 計算ルール ID
   * @returns 計算ルール仕様（不在時は null）
   */
  async findSpecById(ownerUserId: string, scoringRuleId: string): Promise<ScoringRuleSpec | null> {
    const row = await this.gateway.queryFirst<RawScoringRuleRow>(
      `SELECT ${SELECT_SCORING_RULE_COLUMNS}
         FROM M_SCORING_RULE
        WHERE OWNER_USER_ID = ?
          AND SCORING_RULE_ID = ?`,
      [ownerUserId, scoringRuleId],
    );
    if (row === null) {
      return null;
    }
    return new ScoringRuleSpec(row);
  }

  /**
   * 所有者ユーザー ID と計算ルール ID の複合主キーで1件取得する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param scoringRuleId 計算ルール ID
   * @returns 計算ルールレコード（不在時は null）
   */
  async findById(ownerUserId: string, scoringRuleId: string): Promise<ScoringRuleItem | null> {
    const spec = await this.findSpecById(ownerUserId, scoringRuleId);
    if (spec === null) {
      return null;
    }
    return spec.toResponseItem();
  }

  /**
   * 既存の所有ルール全件の DISPLAY_ORDER を +1 し、新規ルールを先頭（DISPLAY_ORDER = 0）へ原子登録する。
   * ID 重複時はトランザクション全体をロールバックして 409 Conflict を送出する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param spec 検証済み計算ルール仕様（displayOrder = 0）
   * @param now 登録基準 UTC 日時
   * @returns 作成された計算ルールレコード
   */
  async createAtTop(
    ownerUserId: string,
    spec: ScoringRuleSpec,
    now: UtcTimestamp,
  ): Promise<ScoringRuleItem> {
    try {
      await this.gateway.executeBatch([
        {
          sql: `UPDATE M_SCORING_RULE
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
          'RULE_ID_ALREADY_EXISTS',
          '同じ ID の計算ルールが既に登録されています。',
        );
      }
      throw error;
    }
    return spec.toResponseItem();
  }

  /**
   * 楽観ロック（LOCK_VERSION）で計算ルールを更新する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param spec 更新後の検証済み計算ルール仕様
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @param now 更新基準 UTC 日時
   * @returns 更新成功時は true、対象不在またはバージョン不一致時は false
   */
  async updateWithLock(
    ownerUserId: string,
    spec: ScoringRuleSpec,
    baseVersion: number,
    now: UtcTimestamp,
  ): Promise<boolean> {
    const statement = spec.toUpdateStatement(ownerUserId, baseVersion, now.toIsoString());
    const result = await this.gateway.execute(statement.sql, statement.bindings);
    return result.meta.changes === 1;
  }

  /**
   * 指定ユーザーが所有する指定対局形式の計算ルール件数を返す（RULE-00400-004 形式別最後の1件保護用）。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param gameFormatType 対局形式種別
   * @returns 当該対局形式の所有ルール件数
   */
  async countByOwnerAndFormat(
    ownerUserId: string,
    gameFormatType: GameFormatCode,
  ): Promise<number> {
    const row = await this.gateway.queryFirst<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT
         FROM M_SCORING_RULE
        WHERE OWNER_USER_ID = ?
          AND GAME_FORMAT_TYPE = ?`,
      [ownerUserId, gameFormatType],
    );
    return row?.CNT ?? 0;
  }

  /**
   * 本人が参加または作成した ACTIVE 対局において、指定計算ルール ID が参照中であるかを判定する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param scoringRuleId 計算ルール ID
   * @returns 参照中の場合 true
   */
  async isReferencedByActiveSession(
    ownerUserId: string,
    scoringRuleId: string,
  ): Promise<boolean> {
    const row = await this.gateway.queryFirst<{ REFERENCED: number }>(
      `SELECT 1 AS REFERENCED
         FROM T_GAME_SESSION s
        WHERE s.SESSION_STATUS = 'ACTIVE'
          AND s.SCORING_RULE_ID = ?
          AND (
            s.CREATED_USER_ID = ?
            OR EXISTS (
              SELECT 1
                FROM T_GAME_PARTICIPANT p
               WHERE p.GAME_SESSION_ID = s.GAME_SESSION_ID
                 AND p.USER_ID = ?
            )
          )
        LIMIT 1`,
      [scoringRuleId, ownerUserId, ownerUserId],
    );
    return row !== null;
  }

  /**
   * 本人が参加または作成した半荘登録済みの ACTIVE 対局において、指定計算ルール ID が参照中であるかを判定する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param scoringRuleId 計算ルール ID
   * @returns 半荘登録済み ACTIVE 対局から参照中の場合 true
   */
  async isReferencedByActiveSessionWithHalfGames(
    ownerUserId: string,
    scoringRuleId: string,
  ): Promise<boolean> {
    const row = await this.gateway.queryFirst<{ REFERENCED: number }>(
      `SELECT 1 AS REFERENCED
         FROM T_GAME_SESSION s
        WHERE s.SESSION_STATUS = 'ACTIVE'
          AND s.SCORING_RULE_ID = ?
          AND (
            s.CREATED_USER_ID = ?
            OR EXISTS (
              SELECT 1
                FROM T_GAME_PARTICIPANT p
               WHERE p.GAME_SESSION_ID = s.GAME_SESSION_ID
                 AND p.USER_ID = ?
            )
          )
          AND EXISTS (
            SELECT 1
              FROM T_HALF_GAME hg
             WHERE hg.GAME_SESSION_ID = s.GAME_SESSION_ID
          )
        LIMIT 1`,
      [scoringRuleId, ownerUserId, ownerUserId],
    );
    return row !== null;
  }

  /**
   * 楽観ロック・同一対局形式の残件数2件以上・ACTIVE 対局未参照の3条件を単一 SQL で原子検証して削除する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param scoringRuleId 計算ルール ID
   * @param expectedLockVersion 期待する楽観ロックバージョン
   * @returns 削除成功時は true、いずれかの前提条件不成立時は false
   */
  async deleteWithGuard(
    ownerUserId: string,
    scoringRuleId: string,
    expectedLockVersion: number,
  ): Promise<boolean> {
    const result = await this.gateway.execute(
      `DELETE FROM M_SCORING_RULE
        WHERE OWNER_USER_ID = ?
          AND SCORING_RULE_ID = ?
          AND LOCK_VERSION = ?
          AND (
            SELECT COUNT(*)
              FROM M_SCORING_RULE r_same
             WHERE r_same.OWNER_USER_ID = M_SCORING_RULE.OWNER_USER_ID
               AND r_same.GAME_FORMAT_TYPE = M_SCORING_RULE.GAME_FORMAT_TYPE
          ) > 1
          AND NOT EXISTS (
            SELECT 1
              FROM T_GAME_SESSION s
             WHERE s.SESSION_STATUS = 'ACTIVE'
               AND s.SCORING_RULE_ID = M_SCORING_RULE.SCORING_RULE_ID
               AND (
                 s.CREATED_USER_ID = M_SCORING_RULE.OWNER_USER_ID
                 OR EXISTS (
                   SELECT 1
                     FROM T_GAME_PARTICIPANT p
                    WHERE p.GAME_SESSION_ID = s.GAME_SESSION_ID
                      AND p.USER_ID = M_SCORING_RULE.OWNER_USER_ID
                 )
               )
          )`,
      [ownerUserId, scoringRuleId, expectedLockVersion],
    );
    return result.meta.changes === 1;
  }
}
