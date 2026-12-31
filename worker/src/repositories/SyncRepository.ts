import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { FriendRelationList } from '../values/FriendRelationList.js';
import { GuestClaimList } from '../values/GuestClaimList.js';
import type { InitialUploadPayload } from '../values/InitialUploadPayload.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

const VISIBLE_ACTIVE_SESSION_PREDICATE = `EXISTS (
  SELECT 1
    FROM T_GAME_SESSION s
   WHERE s.GAME_SESSION_ID = child_session_id_placeholder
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
 * bootstrap 応答用のゲスト台帳レコード構造。
 */
export interface BootstrapGuestItem {
  readonly guestPlayerId: string;
  readonly playerName: string;
  readonly linkedUserId: string | null;
  readonly linkedDatetime: string | null;
  readonly lockVersion: number;
}

/**
 * bootstrap 応答用の計算ルール台帳レコード構造。
 */
export interface BootstrapRuleItem {
  readonly scoringRuleId: string;
  readonly ruleName: string;
  readonly gameFormatType: string;
  readonly isPreset: boolean;
  readonly startScoreAmount: number;
  readonly returnScoreAmount: number;
  readonly uma1stTenth: number;
  readonly uma2ndTenth: number;
  readonly uma3rdTenth: number;
  readonly uma4thTenth: number | null;
  readonly roundingUnitAmount: number;
  readonly roundingMethodType: string;
  readonly tieRuleType: string;
  readonly tobiEnabled: boolean;
  readonly tobiBonusTenth: number;
  readonly hakoshita: boolean;
  readonly yakitoriEnabled: boolean;
  readonly yakitoriPenaltyTenth: number;
  readonly yakitoriModeType: string;
  readonly displayOrder: number;
  readonly lockVersion: number;
}

/**
 * bootstrap 応答用の対局一式レコード構造。
 */
export interface BootstrapSessionItem {
  readonly gameSessionId: string;
  readonly gameDate: string;
  readonly gameFormatType: string;
  readonly venueName: string | null;
  readonly inputModeType: 'raw' | 'point';
  readonly scoringRuleId: string | null;
  readonly appliedRule: {
    readonly ruleName: string;
    readonly startScoreAmount: number;
    readonly returnScoreAmount: number;
    readonly uma1stTenth: number;
    readonly uma2ndTenth: number;
    readonly uma3rdTenth: number;
    readonly uma4thTenth: number | null;
    readonly roundingUnitAmount: number;
    readonly roundingMethodType: string;
    readonly tieRuleType: string;
    readonly tobiEnabled: boolean;
    readonly tobiBonusTenth: number;
    readonly hakoshita: boolean;
    readonly yakitoriEnabled: boolean;
    readonly yakitoriPenaltyTenth: number;
    readonly yakitoriModeType: string;
  } | null;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly tableFeeSplitType: string;
  readonly memoText: string;
  readonly shareScopeType: 'PRIVATE' | 'SHARED';
  readonly sessionStatus: 'ACTIVE';
  readonly createdUserId: string;
  readonly lockVersion: number;
  readonly participants: readonly {
    readonly slotNo: number;
    readonly participantType: 'USER' | 'GUEST' | 'WITHDRAWN';
    readonly userId: string | null;
    readonly ownerUserId: string | null;
    readonly guestPlayerId: string | null;
    readonly displayName: string;
    readonly chipDeltaCount: number;
    readonly tableFeePaidAmount: number;
    readonly manualTableFeeAmount: number;
  }[];
  readonly halfGames: readonly {
    readonly halfGameNo: number;
    readonly halfGameId: string;
    readonly lockVersion: number;
    readonly entries: readonly {
      readonly slotNo: number;
      readonly tiePriorityOrder: number;
      readonly rawScoreAmount: number | null;
      readonly directPointTenth: number | null;
      readonly tobiTargetSlotNo: number | null;
      readonly yakitori: boolean;
    }[];
  }[];
  readonly settledTransfers: readonly {
    readonly fromSlotNo: number;
    readonly toSlotNo: number;
    readonly transferAmount: number;
    readonly completedDatetime: string;
  }[];
  readonly publicShare: {
    readonly publicToken: string;
    readonly publicEnabled: boolean;
    readonly tokenRotatedDatetime: string;
    readonly expiresDatetime: string | null;
    readonly lockVersion: number;
  } | null;
  readonly openInvites: readonly {
    readonly slotNo: number;
    readonly issuedUserId: string;
    readonly inviteStatus: string;
    readonly expiresDatetime: string;
    readonly lockVersion: number;
  }[];
}

/**
 * 初回ローカル統合（initial-upload）および初期一括取得（bootstrap）の D1 読み書きを担うリポジトリクラス。
 */
export class SyncRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する同期リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 検証済み初回ローカルデータ一式を単一 D1 バッチトランザクションで一括登録する。
   *
   * @param ownerUserId ログイン本人ユーザー ID
   * @param payload 検証済み初回アップロードペイロード
   * @param now 登録基準 UTC 日時
   */
  async persistInitialUpload(
    ownerUserId: string,
    payload: InitialUploadPayload,
    now: UtcTimestamp,
  ): Promise<void> {
    const statements = payload.buildInsertStatements(ownerUserId, now);
    if (statements.length === 0) {
      return;
    }
    try {
      await this.gateway.executeBatch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
        throw new ApiError(
          409,
          'INITIAL_UPLOAD_CONFLICT',
          '既に登録済みのデータと ID または名前が競合しました。',
        );
      }
      throw error;
    }
  }

  /**
   * 指定ユーザーが所有するゲスト台帳一覧を取得する。
   *
   * @param userId 対象ユーザー ID
   * @returns ゲスト台帳一覧
   */
  async listGuestsByOwner(userId: string): Promise<BootstrapGuestItem[]> {
    const rows = await this.gateway.queryAll<{
      GUEST_PLAYER_ID: string;
      PLAYER_NAME: string;
      LINKED_USER_ID: string | null;
      LINKED_DATETIME: string | null;
      LOCK_VERSION: number;
    }>(
      `SELECT GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION
         FROM M_GUEST_PLAYER
        WHERE OWNER_USER_ID = ?
        ORDER BY SYS_CREATED_DATETIME ASC, GUEST_PLAYER_ID ASC`,
      [userId],
    );
    return rows.map((row) => ({
      guestPlayerId: row.GUEST_PLAYER_ID,
      playerName: row.PLAYER_NAME,
      linkedUserId: row.LINKED_USER_ID,
      linkedDatetime: row.LINKED_DATETIME,
      lockVersion: row.LOCK_VERSION,
    }));
  }

  /**
   * 指定ユーザーが所有する計算ルール台帳一覧を表示順で取得する。
   *
   * @param userId 対象ユーザー ID
   * @returns 計算ルール一覧
   */
  async listRulesByOwner(userId: string): Promise<BootstrapRuleItem[]> {
    const rows = await this.gateway.queryAll<{
      SCORING_RULE_ID: string;
      RULE_NAME: string;
      GAME_FORMAT_TYPE: string;
      PRESET_FLG: number;
      START_SCORE_AMOUNT: number;
      RETURN_SCORE_AMOUNT: number;
      UMA_1ST_TENTH: number;
      UMA_2ND_TENTH: number;
      UMA_3RD_TENTH: number;
      UMA_4TH_TENTH: number | null;
      ROUNDING_UNIT_AMOUNT: number;
      ROUNDING_METHOD_TYPE: string;
      TIE_RULE_TYPE: string;
      TOBI_ENABLED_FLG: number;
      TOBI_BONUS_TENTH: number;
      HAKOSHITA_FLG: number;
      YAKITORI_ENABLED_FLG: number;
      YAKITORI_PENALTY_TENTH: number;
      YAKITORI_MODE_TYPE: string;
      DISPLAY_ORDER: number;
      LOCK_VERSION: number;
    }>(
      `SELECT SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG,
              START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT,
              UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH,
              ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE,
              TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG,
              YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE,
              DISPLAY_ORDER, LOCK_VERSION
         FROM M_SCORING_RULE
        WHERE OWNER_USER_ID = ?
        ORDER BY DISPLAY_ORDER ASC, SCORING_RULE_ID ASC`,
      [userId],
    );
    return rows.map((row) => ({
      scoringRuleId: row.SCORING_RULE_ID,
      ruleName: row.RULE_NAME,
      gameFormatType: row.GAME_FORMAT_TYPE,
      isPreset: row.PRESET_FLG === 1,
      startScoreAmount: row.START_SCORE_AMOUNT,
      returnScoreAmount: row.RETURN_SCORE_AMOUNT,
      uma1stTenth: row.UMA_1ST_TENTH,
      uma2ndTenth: row.UMA_2ND_TENTH,
      uma3rdTenth: row.UMA_3RD_TENTH,
      uma4thTenth: row.UMA_4TH_TENTH,
      roundingUnitAmount: row.ROUNDING_UNIT_AMOUNT,
      roundingMethodType: row.ROUNDING_METHOD_TYPE,
      tieRuleType: row.TIE_RULE_TYPE,
      tobiEnabled: row.TOBI_ENABLED_FLG === 1,
      tobiBonusTenth: row.TOBI_BONUS_TENTH,
      hakoshita: row.HAKOSHITA_FLG === 1,
      yakitoriEnabled: row.YAKITORI_ENABLED_FLG === 1,
      yakitoriPenaltyTenth: row.YAKITORI_PENALTY_TENTH,
      yakitoriModeType: row.YAKITORI_MODE_TYPE,
      displayOrder: row.DISPLAY_ORDER,
      lockVersion: row.LOCK_VERSION,
    }));
  }

  /**
   * 自己参加および自己作成 PRIVATE の全 ACTIVE 対局一式（他者未参加・DELETED 厳格除外）を固定バインド数のサブクエリで取得する。
   *
   * @param userId 対象ユーザー ID
   * @returns 対局一式配列
   */
  async listVisibleActiveSessions(userId: string): Promise<BootstrapSessionItem[]> {
    const sessionRows = await this.gateway.queryAll<{
      GAME_SESSION_ID: string;
      GAME_DATE: string;
      GAME_FORMAT_TYPE: string;
      VENUE_NAME: string | null;
      INPUT_MODE_TYPE: 'raw' | 'point';
      SCORING_RULE_ID: string | null;
      APPLIED_RULE_NAME: string | null;
      APPLIED_START_SCORE_AMOUNT: number | null;
      APPLIED_RETURN_SCORE_AMOUNT: number | null;
      APPLIED_UMA_1ST_TENTH: number | null;
      APPLIED_UMA_2ND_TENTH: number | null;
      APPLIED_UMA_3RD_TENTH: number | null;
      APPLIED_UMA_4TH_TENTH: number | null;
      APPLIED_ROUNDING_UNIT_AMOUNT: number | null;
      APPLIED_ROUNDING_METHOD_TYPE: string | null;
      APPLIED_TIE_RULE_TYPE: string | null;
      APPLIED_TOBI_ENABLED_FLG: number | null;
      APPLIED_TOBI_BONUS_TENTH: number | null;
      APPLIED_HAKOSHITA_FLG: number | null;
      APPLIED_YAKITORI_ENABLED_FLG: number | null;
      APPLIED_YAKITORI_PENALTY_TENTH: number | null;
      APPLIED_YAKITORI_MODE_TYPE: string | null;
      POINT_RATE_AMOUNT: number;
      CHIP_RATE_AMOUNT: number;
      TABLE_FEE_SPLIT_TYPE: string;
      MEMO_TEXT: string;
      SHARE_SCOPE_TYPE: 'PRIVATE' | 'SHARED';
      SESSION_STATUS: 'ACTIVE';
      CREATED_USER_ID: string;
      LOCK_VERSION: number;
    }>(
      `SELECT s.GAME_SESSION_ID, s.GAME_DATE, s.GAME_FORMAT_TYPE, s.VENUE_NAME,
              s.INPUT_MODE_TYPE, s.SCORING_RULE_ID,
              s.APPLIED_RULE_NAME, s.APPLIED_START_SCORE_AMOUNT, s.APPLIED_RETURN_SCORE_AMOUNT,
              s.APPLIED_UMA_1ST_TENTH, s.APPLIED_UMA_2ND_TENTH, s.APPLIED_UMA_3RD_TENTH, s.APPLIED_UMA_4TH_TENTH,
              s.APPLIED_ROUNDING_UNIT_AMOUNT, s.APPLIED_ROUNDING_METHOD_TYPE, s.APPLIED_TIE_RULE_TYPE,
              s.APPLIED_TOBI_ENABLED_FLG, s.APPLIED_TOBI_BONUS_TENTH, s.APPLIED_HAKOSHITA_FLG,
              s.APPLIED_YAKITORI_ENABLED_FLG, s.APPLIED_YAKITORI_PENALTY_TENTH, s.APPLIED_YAKITORI_MODE_TYPE,
              s.POINT_RATE_AMOUNT, s.CHIP_RATE_AMOUNT, s.TABLE_FEE_SPLIT_TYPE, s.MEMO_TEXT,
              s.SHARE_SCOPE_TYPE, s.SESSION_STATUS, s.CREATED_USER_ID, s.LOCK_VERSION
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

    const childPredicate = VISIBLE_ACTIVE_SESSION_PREDICATE.replace(
      'child_session_id_placeholder',
      'c.GAME_SESSION_ID',
    );

    const participantRows = await this.gateway.queryAll<{
      GAME_SESSION_ID: string;
      PARTICIPANT_SLOT_NO: number;
      PARTICIPANT_TYPE: 'USER' | 'GUEST' | 'WITHDRAWN';
      USER_ID: string | null;
      OWNER_USER_ID: string | null;
      GUEST_PLAYER_ID: string | null;
      PARTICIPANT_DISPLAY_NAME: string;
      CHIP_DELTA_COUNT: number;
      TABLE_FEE_PAID_AMOUNT: number;
      MANUAL_TABLE_FEE_AMOUNT: number;
    }>(
      `SELECT c.GAME_SESSION_ID, c.PARTICIPANT_SLOT_NO, c.PARTICIPANT_TYPE,
              c.USER_ID, c.OWNER_USER_ID, c.GUEST_PLAYER_ID,
              c.PARTICIPANT_DISPLAY_NAME, c.CHIP_DELTA_COUNT,
              c.TABLE_FEE_PAID_AMOUNT, c.MANUAL_TABLE_FEE_AMOUNT
         FROM T_GAME_PARTICIPANT c
        WHERE ${childPredicate}
        ORDER BY c.GAME_SESSION_ID ASC, c.PARTICIPANT_SLOT_NO ASC`,
      [userId, userId],
    );

    const halfGameRows = await this.gateway.queryAll<{
      GAME_SESSION_ID: string;
      HALF_GAME_NO: number;
      HALF_GAME_ID: string;
      LOCK_VERSION: number;
    }>(
      `SELECT c.GAME_SESSION_ID, c.HALF_GAME_NO, c.HALF_GAME_ID, c.LOCK_VERSION
         FROM T_HALF_GAME c
        WHERE ${childPredicate}
        ORDER BY c.GAME_SESSION_ID ASC, c.HALF_GAME_NO ASC`,
      [userId, userId],
    );

    const entryRows = await this.gateway.queryAll<{
      GAME_SESSION_ID: string;
      HALF_GAME_NO: number;
      PARTICIPANT_SLOT_NO: number;
      TIE_PRIORITY_ORDER: number;
      RAW_SCORE_AMOUNT: number | null;
      DIRECT_POINT_TENTH: number | null;
      TOBI_TARGET_SLOT_NO: number | null;
      YAKITORI_FLG: number;
    }>(
      `SELECT c.GAME_SESSION_ID, c.HALF_GAME_NO, c.PARTICIPANT_SLOT_NO,
              c.TIE_PRIORITY_ORDER, c.RAW_SCORE_AMOUNT, c.DIRECT_POINT_TENTH,
              c.TOBI_TARGET_SLOT_NO, c.YAKITORI_FLG
         FROM T_HALF_GAME_ENTRY c
        WHERE ${childPredicate}
        ORDER BY c.GAME_SESSION_ID ASC, c.HALF_GAME_NO ASC, c.PARTICIPANT_SLOT_NO ASC`,
      [userId, userId],
    );

    const transferRows = await this.gateway.queryAll<{
      GAME_SESSION_ID: string;
      FROM_SLOT_NO: number;
      TO_SLOT_NO: number;
      TRANSFER_AMOUNT: number;
      COMPLETED_DATETIME: string;
    }>(
      `SELECT c.GAME_SESSION_ID, c.FROM_SLOT_NO, c.TO_SLOT_NO, c.TRANSFER_AMOUNT, c.COMPLETED_DATETIME
         FROM T_SETTLED_TRANSFER c
        WHERE ${childPredicate}
        ORDER BY c.GAME_SESSION_ID ASC, c.FROM_SLOT_NO ASC, c.TO_SLOT_NO ASC`,
      [userId, userId],
    );

    const publicShareRows = await this.gateway.queryAll<{
      GAME_SESSION_ID: string;
      PUBLIC_TOKEN: string;
      PUBLIC_ENABLED_FLG: number;
      TOKEN_ROTATED_DATETIME: string;
      EXPIRES_DATETIME: string | null;
      LOCK_VERSION: number;
    }>(
      `SELECT c.GAME_SESSION_ID, c.PUBLIC_TOKEN, c.PUBLIC_ENABLED_FLG, c.TOKEN_ROTATED_DATETIME, c.EXPIRES_DATETIME, c.LOCK_VERSION
         FROM T_SESSION_PUBLIC_SHARE c
        WHERE ${childPredicate}`,
      [userId, userId],
    );

    const openInviteRows = await this.gateway.queryAll<{
      GAME_SESSION_ID: string;
      PARTICIPANT_SLOT_NO: number;
      ISSUED_USER_ID: string;
      INVITE_STATUS: string;
      EXPIRES_DATETIME: string;
      LOCK_VERSION: number;
    }>(
      `SELECT c.GAME_SESSION_ID, c.PARTICIPANT_SLOT_NO, c.ISSUED_USER_ID, c.INVITE_STATUS, c.EXPIRES_DATETIME, c.LOCK_VERSION
         FROM T_SESSION_INVITE c
        WHERE ${childPredicate}
          AND c.INVITE_STATUS = 'OPEN'
        ORDER BY c.GAME_SESSION_ID ASC, c.PARTICIPANT_SLOT_NO ASC`,
      [userId, userId],
    );

    return sessionRows.map((s) => {
      const participants = participantRows
        .filter((p) => p.GAME_SESSION_ID === s.GAME_SESSION_ID)
        .map((p) => ({
          slotNo: p.PARTICIPANT_SLOT_NO,
          participantType: p.PARTICIPANT_TYPE,
          userId: p.USER_ID,
          ownerUserId: p.OWNER_USER_ID,
          guestPlayerId: p.GUEST_PLAYER_ID,
          displayName: p.PARTICIPANT_DISPLAY_NAME,
          chipDeltaCount: p.CHIP_DELTA_COUNT,
          tableFeePaidAmount: p.TABLE_FEE_PAID_AMOUNT,
          manualTableFeeAmount: p.MANUAL_TABLE_FEE_AMOUNT,
        }));

      const halfGames = halfGameRows
        .filter((hg) => hg.GAME_SESSION_ID === s.GAME_SESSION_ID)
        .map((hg) => ({
          halfGameNo: hg.HALF_GAME_NO,
          halfGameId: hg.HALF_GAME_ID,
          lockVersion: hg.LOCK_VERSION,
          entries: entryRows
            .filter(
              (e) =>
                e.GAME_SESSION_ID === s.GAME_SESSION_ID && e.HALF_GAME_NO === hg.HALF_GAME_NO,
            )
            .map((e) => ({
              slotNo: e.PARTICIPANT_SLOT_NO,
              tiePriorityOrder: e.TIE_PRIORITY_ORDER,
              rawScoreAmount: e.RAW_SCORE_AMOUNT,
              directPointTenth: e.DIRECT_POINT_TENTH,
              tobiTargetSlotNo: e.TOBI_TARGET_SLOT_NO,
              yakitori: e.YAKITORI_FLG === 1,
            })),
        }));

      const settledTransfers = transferRows
        .filter((t) => t.GAME_SESSION_ID === s.GAME_SESSION_ID)
        .map((t) => ({
          fromSlotNo: t.FROM_SLOT_NO,
          toSlotNo: t.TO_SLOT_NO,
          transferAmount: t.TRANSFER_AMOUNT,
          completedDatetime: t.COMPLETED_DATETIME,
        }));

      const shareRow = publicShareRows.find((ps) => ps.GAME_SESSION_ID === s.GAME_SESSION_ID);
      const openInvites = openInviteRows
        .filter((inv) => inv.GAME_SESSION_ID === s.GAME_SESSION_ID)
        .map((inv) => ({
          slotNo: inv.PARTICIPANT_SLOT_NO,
          issuedUserId: inv.ISSUED_USER_ID,
          inviteStatus: inv.INVITE_STATUS,
          expiresDatetime: inv.EXPIRES_DATETIME,
          lockVersion: inv.LOCK_VERSION,
        }));

      return {
        gameSessionId: s.GAME_SESSION_ID,
        gameDate: s.GAME_DATE,
        gameFormatType: s.GAME_FORMAT_TYPE,
        venueName: s.VENUE_NAME,
        inputModeType: s.INPUT_MODE_TYPE,
        scoringRuleId: s.SCORING_RULE_ID,
        appliedRule:
          s.INPUT_MODE_TYPE === 'raw'
            ? {
                ruleName: s.APPLIED_RULE_NAME!,
                startScoreAmount: s.APPLIED_START_SCORE_AMOUNT!,
                returnScoreAmount: s.APPLIED_RETURN_SCORE_AMOUNT!,
                uma1stTenth: s.APPLIED_UMA_1ST_TENTH!,
                uma2ndTenth: s.APPLIED_UMA_2ND_TENTH!,
                uma3rdTenth: s.APPLIED_UMA_3RD_TENTH!,
                uma4thTenth: s.APPLIED_UMA_4TH_TENTH,
                roundingUnitAmount: s.APPLIED_ROUNDING_UNIT_AMOUNT!,
                roundingMethodType: s.APPLIED_ROUNDING_METHOD_TYPE!,
                tieRuleType: s.APPLIED_TIE_RULE_TYPE!,
                tobiEnabled: s.APPLIED_TOBI_ENABLED_FLG === 1,
                tobiBonusTenth: s.APPLIED_TOBI_BONUS_TENTH!,
                hakoshita: s.APPLIED_HAKOSHITA_FLG === 1,
                yakitoriEnabled: s.APPLIED_YAKITORI_ENABLED_FLG === 1,
                yakitoriPenaltyTenth: s.APPLIED_YAKITORI_PENALTY_TENTH!,
                yakitoriModeType: s.APPLIED_YAKITORI_MODE_TYPE!,
              }
            : null,
        pointRateAmount: s.POINT_RATE_AMOUNT,
        chipRateAmount: s.CHIP_RATE_AMOUNT,
        tableFeeSplitType: s.TABLE_FEE_SPLIT_TYPE,
        memoText: s.MEMO_TEXT,
        shareScopeType: s.SHARE_SCOPE_TYPE,
        sessionStatus: s.SESSION_STATUS,
        createdUserId: s.CREATED_USER_ID,
        lockVersion: s.LOCK_VERSION,
        participants,
        halfGames,
        settledTransfers,
        publicShare:
          shareRow === undefined
            ? null
            : {
                publicToken: shareRow.PUBLIC_TOKEN,
                publicEnabled: shareRow.PUBLIC_ENABLED_FLG === 1,
                tokenRotatedDatetime: shareRow.TOKEN_ROTATED_DATETIME,
                expiresDatetime: shareRow.EXPIRES_DATETIME,
                lockVersion: shareRow.LOCK_VERSION,
              },
        openInvites,
      };
    });
  }

  /**
   * 自己が関与するフレンド関係一覧を相手プロフィール結合で取得し、FriendRelationList として返す。
   *
   * @param userId 対象ユーザー ID
   * @returns フレンド関係一覧クラス
   */
  async listFriendsByUser(userId: string): Promise<FriendRelationList> {
    const rows = await this.gateway.queryAll<{
      REQUESTER_USER_ID: string;
      ADDRESSEE_USER_ID: string;
      FRIEND_STATUS: string;
      BLOCKED_BY_USER_ID: string | null;
      REQUESTED_DATETIME: string;
      RESPONDED_DATETIME: string | null;
      LOCK_VERSION: number;
      COUNTERPART_USER_ID: string;
      COUNTERPART_FRIEND_CODE: string;
      COUNTERPART_DISPLAY_NAME: string;
      COUNTERPART_USER_STATUS: string;
    }>(
      `SELECT f.REQUESTER_USER_ID, f.ADDRESSEE_USER_ID, f.FRIEND_STATUS,
              f.BLOCKED_BY_USER_ID, f.REQUESTED_DATETIME, f.RESPONDED_DATETIME, f.LOCK_VERSION,
              u.USER_ID AS COUNTERPART_USER_ID,
              u.FRIEND_CODE AS COUNTERPART_FRIEND_CODE,
              u.DISPLAY_NAME AS COUNTERPART_DISPLAY_NAME,
              u.USER_STATUS AS COUNTERPART_USER_STATUS
         FROM T_FRIEND_RELATION f
        INNER JOIN M_USER u
           ON u.USER_ID = CASE
             WHEN f.REQUESTER_USER_ID = ? THEN f.ADDRESSEE_USER_ID
             ELSE f.REQUESTER_USER_ID
           END
        WHERE f.REQUESTER_USER_ID = ?
           OR f.ADDRESSEE_USER_ID = ?
        ORDER BY f.REQUESTED_DATETIME DESC`,
      [userId, userId, userId],
    );
    return new FriendRelationList(
      rows.map((row) => ({
        requesterUserId: row.REQUESTER_USER_ID,
        addresseeUserId: row.ADDRESSEE_USER_ID,
        friendStatus: row.FRIEND_STATUS,
        blockedByUserId: row.BLOCKED_BY_USER_ID,
        requestedDatetime: row.REQUESTED_DATETIME,
        respondedDatetime: row.RESPONDED_DATETIME,
        lockVersion: row.LOCK_VERSION,
        counterpartUser: {
          userId: row.COUNTERPART_USER_ID,
          friendCode: row.COUNTERPART_FRIEND_CODE,
          displayName: row.COUNTERPART_DISPLAY_NAME,
          userStatus: row.COUNTERPART_USER_STATUS,
        },
      })),
    );
  }

  /**
   * 自己が申請者または承認対象者となる過去ゲスト一括引き継ぎ申請一覧を GuestClaimList として返す。
   *
   * @param userId 対象ユーザー ID
   * @returns 引き継ぎ申請一覧クラス
   */
  async listGuestClaimsByUser(userId: string): Promise<GuestClaimList> {
    const rows = await this.gateway.queryAll<{
      CLAIM_REQUEST_ID: string;
      OWNER_USER_ID: string;
      GUEST_PLAYER_ID: string;
      TARGET_USER_ID: string;
      CLAIM_STATUS: string;
      REQUESTED_DATETIME: string;
      RESPONDED_DATETIME: string | null;
      LOCK_VERSION: number;
    }>(
      `SELECT CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID,
              CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION
         FROM T_GUEST_CLAIM_REQUEST
        WHERE OWNER_USER_ID = ?
           OR TARGET_USER_ID = ?
        ORDER BY REQUESTED_DATETIME DESC, CLAIM_REQUEST_ID ASC`,
      [userId, userId],
    );
    return new GuestClaimList(
      rows.map((row) => ({
        claimRequestId: row.CLAIM_REQUEST_ID,
        ownerUserId: row.OWNER_USER_ID,
        guestPlayerId: row.GUEST_PLAYER_ID,
        targetUserId: row.TARGET_USER_ID,
        claimStatus: row.CLAIM_STATUS,
        requestedDatetime: row.REQUESTED_DATETIME,
        respondedDatetime: row.RESPONDED_DATETIME,
        lockVersion: row.LOCK_VERSION,
      })),
    );
  }
}
