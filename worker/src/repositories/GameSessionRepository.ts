import type { D1DatabaseGateway, SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import {
  type BootstrapSessionItem,
  GameSessionSnapshot,
  type RawGameParticipantRow,
  type RawGameSessionRow,
  type RawHalfGameEntryRow,
  type RawHalfGameRow,
  type RawSessionInviteRow,
  type RawSessionPublicShareRow,
  type RawSettledTransferRow,
} from '../values/GameSessionSnapshot.js';
import type { UserRecord, UserStatus } from './UserRepository.js';

const SELECT_SESSION_COLUMNS = `
  s.GAME_SESSION_ID, s.GAME_DATE, s.GAME_FORMAT_TYPE, s.VENUE_NAME,
  s.INPUT_MODE_TYPE, s.SCORING_RULE_ID,
  s.APPLIED_RULE_NAME, s.APPLIED_START_SCORE_AMOUNT, s.APPLIED_RETURN_SCORE_AMOUNT,
  s.APPLIED_UMA_1ST_TENTH, s.APPLIED_UMA_2ND_TENTH, s.APPLIED_UMA_3RD_TENTH, s.APPLIED_UMA_4TH_TENTH,
  s.APPLIED_ROUNDING_UNIT_AMOUNT, s.APPLIED_ROUNDING_METHOD_TYPE, s.APPLIED_TIE_RULE_TYPE,
  s.APPLIED_TOBI_ENABLED_FLG, s.APPLIED_TOBI_BONUS_TENTH, s.APPLIED_HAKOSHITA_FLG,
  s.APPLIED_YAKITORI_ENABLED_FLG, s.APPLIED_YAKITORI_PENALTY_TENTH, s.APPLIED_YAKITORI_MODE_TYPE,
  s.POINT_RATE_AMOUNT, s.CHIP_RATE_AMOUNT, s.TABLE_FEE_SPLIT_TYPE, s.MEMO_TEXT,
  s.SHARE_SCOPE_TYPE, s.SESSION_STATUS, s.CREATED_USER_ID,
  s.DELETED_USER_ID, s.DELETED_DATETIME, s.LOCK_VERSION`;

const VISIBLE_ACTIVE_SESSION_PREDICATE = `EXISTS (
  SELECT 1
    FROM T_GAME_SESSION s
   WHERE s.GAME_SESSION_ID = c.GAME_SESSION_ID
     AND s.SESSION_STATUS = 'ACTIVE'
     AND (
       EXISTS (
         SELECT 1
           FROM T_GAME_PARTICIPANT vp
          WHERE vp.GAME_SESSION_ID = s.GAME_SESSION_ID
            AND vp.USER_ID = ?
       )
       OR (s.SHARE_SCOPE_TYPE = 'PRIVATE' AND s.CREATED_USER_ID = ?)
     )
)`;

/**
 * 対局セッション（T_GAME_SESSION および子6テーブル）の単一読み書き正本を担うリポジトリクラス。
 */
export class GameSessionRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する対局セッションリポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 自己参加および自己作成 PRIVATE の全 ACTIVE 対局一式（bootstrap・GET /api/v1/sessions 共通）を固定バインド数で取得する。
   *
   * @param userId 対象ユーザー ID
   * @returns 可視 ACTIVE 対局一式配列
   */
  async listVisibleActiveSessions(userId: string): Promise<BootstrapSessionItem[]> {
    const sessionRows = await this.gateway.queryAll<RawGameSessionRow>(
      `SELECT ${SELECT_SESSION_COLUMNS}
         FROM T_GAME_SESSION s
        WHERE s.SESSION_STATUS = 'ACTIVE'
          AND (
            EXISTS (
              SELECT 1
                FROM T_GAME_PARTICIPANT p
               WHERE p.GAME_SESSION_ID = s.GAME_SESSION_ID
                 AND p.USER_ID = ?
            )
            OR (s.SHARE_SCOPE_TYPE = 'PRIVATE' AND s.CREATED_USER_ID = ?)
          )
        ORDER BY s.GAME_DATE DESC, s.SYS_CREATED_DATETIME DESC, s.GAME_SESSION_ID ASC`,
      [userId, userId],
    );

    if (sessionRows.length === 0) {
      return [];
    }

    const participantRows = await this.gateway.queryAll<RawGameParticipantRow>(
      `SELECT c.GAME_SESSION_ID, c.PARTICIPANT_SLOT_NO, c.PARTICIPANT_TYPE,
              c.USER_ID, c.OWNER_USER_ID, c.GUEST_PLAYER_ID,
              c.PARTICIPANT_DISPLAY_NAME, c.CHIP_DELTA_COUNT,
              c.TABLE_FEE_PAID_AMOUNT, c.MANUAL_TABLE_FEE_AMOUNT
         FROM T_GAME_PARTICIPANT c
        WHERE ${VISIBLE_ACTIVE_SESSION_PREDICATE}
        ORDER BY c.GAME_SESSION_ID ASC, c.PARTICIPANT_SLOT_NO ASC`,
      [userId, userId],
    );

    const halfGameRows = await this.gateway.queryAll<RawHalfGameRow>(
      `SELECT c.GAME_SESSION_ID, c.HALF_GAME_NO, c.HALF_GAME_ID, c.LOCK_VERSION
         FROM T_HALF_GAME c
        WHERE ${VISIBLE_ACTIVE_SESSION_PREDICATE}
        ORDER BY c.GAME_SESSION_ID ASC, c.HALF_GAME_NO ASC`,
      [userId, userId],
    );

    const entryRows = await this.gateway.queryAll<RawHalfGameEntryRow>(
      `SELECT c.GAME_SESSION_ID, c.HALF_GAME_NO, c.PARTICIPANT_SLOT_NO,
              c.TIE_PRIORITY_ORDER, c.RAW_SCORE_AMOUNT, c.DIRECT_POINT_TENTH,
              c.TOBI_TARGET_SLOT_NO, c.YAKITORI_FLG
         FROM T_HALF_GAME_ENTRY c
        WHERE ${VISIBLE_ACTIVE_SESSION_PREDICATE}
        ORDER BY c.GAME_SESSION_ID ASC, c.HALF_GAME_NO ASC, c.PARTICIPANT_SLOT_NO ASC`,
      [userId, userId],
    );

    const transferRows = await this.gateway.queryAll<RawSettledTransferRow>(
      `SELECT c.GAME_SESSION_ID, c.FROM_SLOT_NO, c.TO_SLOT_NO, c.TRANSFER_AMOUNT, c.COMPLETED_DATETIME
         FROM T_SETTLED_TRANSFER c
        WHERE ${VISIBLE_ACTIVE_SESSION_PREDICATE}
        ORDER BY c.GAME_SESSION_ID ASC, c.FROM_SLOT_NO ASC, c.TO_SLOT_NO ASC`,
      [userId, userId],
    );

    const publicShareRows = await this.gateway.queryAll<RawSessionPublicShareRow>(
      `SELECT c.GAME_SESSION_ID, c.PUBLIC_TOKEN, c.PUBLIC_ENABLED_FLG,
              c.TOKEN_ROTATED_DATETIME, c.EXPIRES_DATETIME, c.LOCK_VERSION
         FROM T_SESSION_PUBLIC_SHARE c
        WHERE ${VISIBLE_ACTIVE_SESSION_PREDICATE}`,
      [userId, userId],
    );

    const openInviteRows = await this.gateway.queryAll<RawSessionInviteRow>(
      `SELECT c.GAME_SESSION_ID, c.PARTICIPANT_SLOT_NO, c.ISSUED_USER_ID,
              c.INVITE_STATUS, c.EXPIRES_DATETIME, c.LOCK_VERSION
         FROM T_SESSION_INVITE c
        WHERE ${VISIBLE_ACTIVE_SESSION_PREDICATE}
          AND c.INVITE_STATUS = 'OPEN'
        ORDER BY c.GAME_SESSION_ID ASC, c.PARTICIPANT_SLOT_NO ASC`,
      [userId, userId],
    );

    const participantsBySession = new Map<string, RawGameParticipantRow[]>();
    for (let i = 0; i < participantRows.length; i += 1) {
      const row = participantRows[i]!;
      const list = participantsBySession.get(row.GAME_SESSION_ID) ?? [];
      list.push(row);
      participantsBySession.set(row.GAME_SESSION_ID, list);
    }

    const halfGamesBySession = new Map<string, RawHalfGameRow[]>();
    for (let i = 0; i < halfGameRows.length; i += 1) {
      const row = halfGameRows[i]!;
      const list = halfGamesBySession.get(row.GAME_SESSION_ID) ?? [];
      list.push(row);
      halfGamesBySession.set(row.GAME_SESSION_ID, list);
    }

    const entriesBySession = new Map<string, RawHalfGameEntryRow[]>();
    for (let i = 0; i < entryRows.length; i += 1) {
      const row = entryRows[i]!;
      const list = entriesBySession.get(row.GAME_SESSION_ID) ?? [];
      list.push(row);
      entriesBySession.set(row.GAME_SESSION_ID, list);
    }

    const transfersBySession = new Map<string, RawSettledTransferRow[]>();
    for (let i = 0; i < transferRows.length; i += 1) {
      const row = transferRows[i]!;
      const list = transfersBySession.get(row.GAME_SESSION_ID) ?? [];
      list.push(row);
      transfersBySession.set(row.GAME_SESSION_ID, list);
    }

    const shareBySession = new Map<string, RawSessionPublicShareRow>();
    for (let i = 0; i < publicShareRows.length; i += 1) {
      const row = publicShareRows[i]!;
      shareBySession.set(row.GAME_SESSION_ID, row);
    }

    const invitesBySession = new Map<string, RawSessionInviteRow[]>();
    for (let i = 0; i < openInviteRows.length; i += 1) {
      const row = openInviteRows[i]!;
      const list = invitesBySession.get(row.GAME_SESSION_ID) ?? [];
      list.push(row);
      invitesBySession.set(row.GAME_SESSION_ID, list);
    }

    const items: BootstrapSessionItem[] = [];
    for (let i = 0; i < sessionRows.length; i += 1) {
      const s = sessionRows[i]!;
      const snapshot = new GameSessionSnapshot(
        s,
        participantsBySession.get(s.GAME_SESSION_ID) ?? [],
        halfGamesBySession.get(s.GAME_SESSION_ID) ?? [],
        entriesBySession.get(s.GAME_SESSION_ID) ?? [],
        transfersBySession.get(s.GAME_SESSION_ID) ?? [],
        shareBySession.get(s.GAME_SESSION_ID) ?? null,
        invitesBySession.get(s.GAME_SESSION_ID) ?? [],
      );
      items.push(snapshot.toResponseItem());
    }
    return items;
  }

  /**
   * 対局セッション ID で単一対局スナップショット（ACTIVE・DELETED 双方）を取得する。不在時は null を返す。
   *
   * @param gameSessionId 対局セッション ID
   * @returns 対局スナップショットまたは null
   */
  async findById(gameSessionId: string): Promise<GameSessionSnapshot | null> {
    const sessionRow = await this.gateway.queryFirst<RawGameSessionRow>(
      `SELECT ${SELECT_SESSION_COLUMNS}
         FROM T_GAME_SESSION s
        WHERE s.GAME_SESSION_ID = ?`,
      [gameSessionId],
    );
    if (sessionRow === null) {
      return null;
    }

    const participantRows = await this.gateway.queryAll<RawGameParticipantRow>(
      `SELECT GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE,
              USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID,
              PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT,
              TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT
         FROM T_GAME_PARTICIPANT
        WHERE GAME_SESSION_ID = ?
        ORDER BY PARTICIPANT_SLOT_NO ASC`,
      [gameSessionId],
    );

    const halfGameRows = await this.gateway.queryAll<RawHalfGameRow>(
      `SELECT GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION
         FROM T_HALF_GAME
        WHERE GAME_SESSION_ID = ?
        ORDER BY HALF_GAME_NO ASC`,
      [gameSessionId],
    );

    const entryRows = await this.gateway.queryAll<RawHalfGameEntryRow>(
      `SELECT GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO,
              TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH,
              TOBI_TARGET_SLOT_NO, YAKITORI_FLG
         FROM T_HALF_GAME_ENTRY
        WHERE GAME_SESSION_ID = ?
        ORDER BY HALF_GAME_NO ASC, PARTICIPANT_SLOT_NO ASC`,
      [gameSessionId],
    );

    const transferRows = await this.gateway.queryAll<RawSettledTransferRow>(
      `SELECT GAME_SESSION_ID, FROM_SLOT_NO, TO_SLOT_NO, TRANSFER_AMOUNT, COMPLETED_DATETIME
         FROM T_SETTLED_TRANSFER
        WHERE GAME_SESSION_ID = ?
        ORDER BY FROM_SLOT_NO ASC, TO_SLOT_NO ASC`,
      [gameSessionId],
    );

    const publicShareRow = await this.gateway.queryFirst<RawSessionPublicShareRow>(
      `SELECT GAME_SESSION_ID, PUBLIC_TOKEN, PUBLIC_ENABLED_FLG,
              TOKEN_ROTATED_DATETIME, EXPIRES_DATETIME, LOCK_VERSION
         FROM T_SESSION_PUBLIC_SHARE
        WHERE GAME_SESSION_ID = ?`,
      [gameSessionId],
    );

    const openInviteRows = await this.gateway.queryAll<RawSessionInviteRow>(
      `SELECT GAME_SESSION_ID, PARTICIPANT_SLOT_NO, ISSUED_USER_ID,
              INVITE_STATUS, EXPIRES_DATETIME, LOCK_VERSION
         FROM T_SESSION_INVITE
        WHERE GAME_SESSION_ID = ?
          AND INVITE_STATUS = 'OPEN'
        ORDER BY PARTICIPANT_SLOT_NO ASC`,
      [gameSessionId],
    );

    return new GameSessionSnapshot(
      sessionRow,
      participantRows,
      halfGameRows,
      entryRows,
      transferRows,
      publicShareRow,
      openInviteRows,
    );
  }

  /**
   * 指定ユーザーとフレンド承認済み（ACCEPTED）かつ有効（ACTIVE）な相手ユーザー一覧をマップで取得する。
   *
   * @param userId 対象ユーザー ID
   * @returns 相手ユーザー ID → UserRecord マップ
   */
  async findAcceptedFriendsByUser(userId: string): Promise<Map<string, UserRecord>> {
    const rows = await this.gateway.queryAll<{
      USER_ID: string;
      FRIEND_CODE: string;
      DISPLAY_NAME: string;
      USER_STATUS: UserStatus;
      REGISTERED_DATETIME: string;
      DELETED_DATETIME: string | null;
      LOCK_VERSION: number;
    }>(
      `SELECT u.USER_ID, u.FRIEND_CODE, u.DISPLAY_NAME, u.USER_STATUS,
              u.REGISTERED_DATETIME, u.DELETED_DATETIME, u.LOCK_VERSION
         FROM T_FRIEND_RELATION f
        INNER JOIN M_USER u
           ON u.USER_ID = CASE
             WHEN f.REQUESTER_USER_ID = ? THEN f.ADDRESSEE_USER_ID
             ELSE f.REQUESTER_USER_ID
           END
        WHERE (f.REQUESTER_USER_ID = ? OR f.ADDRESSEE_USER_ID = ?)
          AND f.FRIEND_STATUS = 'ACCEPTED'
          AND u.USER_STATUS = 'ACTIVE'`,
      [userId, userId, userId],
    );

    const map = new Map<string, UserRecord>();
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]!;
      map.set(row.USER_ID, {
        userId: row.USER_ID,
        friendCode: row.FRIEND_CODE,
        displayName: row.DISPLAY_NAME,
        userStatus: row.USER_STATUS,
        registeredDatetime: row.REGISTERED_DATETIME,
        deletedDatetime: row.DELETED_DATETIME,
        lockVersion: row.LOCK_VERSION,
      });
    }
    return map;
  }

  /**
   * 新規対局セッションおよび参加者を単一 D1 バッチトランザクションで原子登録する。
   *
   * @param statements 登録 SQL ステートメント一覧
   */
  async createSession(statements: readonly SqlStatementInput[]): Promise<void> {
    try {
      await this.gateway.executeBatch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
        throw new ApiError(
          409,
          'SESSION_ID_ALREADY_EXISTS',
          '同じ ID の対局セッションが既に登録されています。',
        );
      }
      throw error;
    }
  }

  /**
   * 楽観ロックガード付き更新バッチを単一 D1 トランザクションで原子実行し、最終 T_GAME_SESSION 更新の成否を返す。
   *
   * @param statements 楽観ロックガード付き更新 SQL 一覧（末尾が T_GAME_SESSION 更新）
   * @returns 更新確定時 true、楽観ロック競合または非 ACTIVE 時 false
   */
  async executeGuardedMutation(statements: readonly SqlStatementInput[]): Promise<boolean> {
    try {
      const results = await this.gateway.executeBatch(statements);
      const lastResult = results[results.length - 1];
      return lastResult?.meta.changes === 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') && message.includes('HALF_GAME_ID')) {
        throw new ApiError(
          409,
          'HALF_GAME_ID_ALREADY_EXISTS',
          '同じ ID の半荘が既に登録されています。',
        );
      }
      throw error;
    }
  }
}
