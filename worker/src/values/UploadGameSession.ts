import { GameFormat } from '../../../src/domain/GameFormat.js';
import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { GameDate } from './GameDate.js';
import { RuleAdjustmentSpec } from './RuleAdjustmentSpec.js';
import type { ScoringRuleSpec } from './ScoringRuleSpec.js';
import type { UploadGuestList } from './UploadGuestList.js';
import { UploadHalfGame } from './UploadHalfGame.js';
import type { UploadRuleList } from './UploadRuleList.js';

const ALLOWED_FEE_SPLIT_MODES = new Set(['equal', 'games', 'last', 'top', 'manual']);

interface ValidatedParticipant {
  readonly slotNo: number;
  readonly participantType: 'USER' | 'GUEST';
  readonly guestPlayerId: string | null;
  readonly displayName: string;
  readonly chipDeltaCount: number;
  readonly tableFeePaidAmount: number;
  readonly manualTableFeeAmount: number;
}

interface ValidatedTransfer {
  readonly fromSlotNo: number;
  readonly toSlotNo: number;
  readonly transferAmount: number;
}

/**
 * アップロード対象の1対局セッション（4人セット: 4〜6人 / 3人セット: 3〜5人・凍結実効ルール・半荘群・移動完了）を検証・保持し、SQL 生成を担うヘッダ結果クラス。
 */
export class UploadGameSession {
  readonly gameSessionId: string;
  private readonly gameDate: string;
  private readonly gameFormat: GameFormat;
  private readonly inputModeType: 'raw' | 'point';
  private readonly scoringRuleId: string | null;
  private readonly appliedRule: ScoringRuleSpec | null;
  private readonly pointRateAmount: number;
  private readonly chipRateAmount: number;
  private readonly tableFeeSplitType: 'equal' | 'games' | 'last' | 'top' | 'manual';
  private readonly memoText: string;
  private readonly participants: readonly ValidatedParticipant[];
  private readonly halfGames: readonly UploadHalfGame[];
  private readonly settledTransfers: readonly ValidatedTransfer[];

  /**
   * セッション JSON・プレイヤー一覧・ルール一覧から全整合性を検証して生成する。
   *
   * @param body 対局セッション JsonRequestBody
   * @param guests アップロードプレイヤー一覧
   * @param rules アップロード計算ルール一覧
   * @param seenHalfGameIds 全セッション横断の半荘 ID 一意性確認集合
   */
  constructor(
    body: JsonRequestBody,
    guests: UploadGuestList,
    rules: UploadRuleList,
    seenHalfGameIds: Set<string>,
  ) {
    this.gameSessionId = body.requireString('id');
    this.gameDate = new GameDate(body.requireString('date')).toString();
    if (body.hasOwn('gameFormatType')) {
      throw new ApiError(
        400,
        'UNSUPPORTED_GAME_FORMAT',
        '初回アップロードの対局セッションでは gameFormatType ではなく gameFormat を指定してください。',
        { field: 'gameFormatType' },
      );
    }
    this.gameFormat = body.resolveCompatibleGameFormat('gameFormat');
    this.memoText = body.optionalTextAllowEmpty('memo');

    const inputMode = body.requireString('inputMode');
    if (inputMode !== 'raw' && inputMode !== 'point') {
      throw new ApiError(400, 'INVALID_INPUT_MODE', `未定義の入力方式です: ${inputMode}`);
    }
    this.inputModeType = inputMode;

    if (inputMode === 'raw') {
      const ruleId = body.requireString('ruleId');
      const baseRule = rules.requireById(ruleId);
      if (!baseRule.gameFormat.equals(this.gameFormat)) {
        throw new ApiError(
          400,
          'RULE_GAME_FORMAT_MISMATCH',
          `対局の計算ルール（${ruleId}）の対局形式が対局セッションと一致しません。`,
        );
      }
      const adjBody = body.optionalObject('ruleAdjustment');
      this.scoringRuleId = ruleId;
      this.appliedRule =
        adjBody === null ? baseRule : baseRule.applyAdjustment(new RuleAdjustmentSpec(adjBody));
    } else {
      if (body.hasNonNull('ruleId')) {
        throw new ApiError(
          400,
          'INVALID_SESSIONS',
          'ポイント入力対局に計算ルール ID は指定できません。',
        );
      }
      if (body.hasNonNull('ruleAdjustment')) {
        throw new ApiError(
          400,
          'INVALID_RULE_ADJUSTMENT',
          'ポイント入力対局に対局別ルール調整は指定できません。',
        );
      }
      this.scoringRuleId = null;
      this.appliedRule = null;
    }

    const slotNoByPlayerId = new Map<string, number>();
    const playerIds = body.requireMappedArray('playerIds', (rawPid, idx) => {
      if (typeof rawPid !== 'string' || rawPid.trim().length === 0) {
        throw new ApiError(400, 'INVALID_PARTICIPANTS', '参加者プレイヤー ID が不正です。');
      }
      const pid = rawPid.trim();
      guests.requireDisplayName(pid);
      if (slotNoByPlayerId.has(pid)) {
        throw new ApiError(400, 'DUPLICATE_PARTICIPANT', `同一対局にプレイヤーが重複しています: ${pid}`);
      }
      slotNoByPlayerId.set(pid, idx + 1);
      return pid;
    });
    if (
      playerIds.length < this.gameFormat.minParticipants() ||
      playerIds.length > this.gameFormat.maxParticipants()
    ) {
      throw new ApiError(
        400,
        'INVALID_PARTICIPANTS',
        `${this.gameFormat.label()}の対局参加者は${this.gameFormat.minParticipants()}人以上${this.gameFormat.maxParticipants()}人以下で指定してください。`,
      );
    }

    this.pointRateAmount = body.requireInteger('rate', 0);
    this.chipRateAmount = body.requireInteger('chipPrice', 0);
    const feeSplitMode = body.requireString('feeSplitMode');
    if (!ALLOWED_FEE_SPLIT_MODES.has(feeSplitMode)) {
      throw new ApiError(400, 'INVALID_SESSIONS', '場代割り勘方式が不正です。');
    }
    this.tableFeeSplitType = feeSplitMode as UploadGameSession['tableFeeSplitType'];

    const chipsBody = body.optionalObject('chips');
    const feePaymentsBody = body.optionalObject('feePayments');
    const manualFeeBody = body.optionalObject('manualFeeShares');

    for (const mapBody of [chipsBody, feePaymentsBody, manualFeeBody]) {
      if (mapBody !== null) {
        const keys = mapBody.keys();
        for (let i = 0; i < keys.length; i += 1) {
          const key = keys[i]!;
          if (!slotNoByPlayerId.has(key)) {
            throw new ApiError(
              400,
              'INVALID_PARTICIPANTS',
              `対局未参加プレイヤーの集計項目が指定されました: ${key}`,
            );
          }
        }
      }
    }

    const participants: ValidatedParticipant[] = [];
    for (let i = 0; i < playerIds.length; i += 1) {
      const pid = playerIds[i]!;
      const chipDelta = chipsBody === null ? 0 : (chipsBody.optionalInteger(pid) ?? 0);
      const feePaid = feePaymentsBody === null ? 0 : (feePaymentsBody.optionalInteger(pid) ?? 0);
      const manualFee = manualFeeBody === null ? 0 : (manualFeeBody.optionalInteger(pid, 0) ?? 0);
      const isSelf = guests.isSelf(pid);
      participants.push({
        slotNo: i + 1,
        participantType: isSelf ? 'USER' : 'GUEST',
        guestPlayerId: isSelf ? null : pid,
        displayName: guests.requireDisplayName(pid),
        chipDeltaCount: chipDelta,
        tableFeePaidAmount: feePaid,
        manualTableFeeAmount: manualFee,
      });
    }
    this.participants = participants;

    const halfGames = body.requireMappedArray('games', (rawGame, gIdx) => {
      const halfGame = new UploadHalfGame(
        new JsonRequestBody(rawGame),
        gIdx + 1,
        this.gameFormat,
        this.inputModeType,
        this.appliedRule === null ? null : this.appliedRule.startScoreAmount,
        slotNoByPlayerId,
      );
      if (seenHalfGameIds.has(halfGame.halfGameId)) {
        throw new ApiError(
          400,
          'DUPLICATE_HALF_GAME_ID',
          `半荘 ID が重複しています: ${halfGame.halfGameId}`,
        );
      }
      seenHalfGameIds.add(halfGame.halfGameId);
      return halfGame;
    });
    this.halfGames = halfGames;

    const seenTransferPairs = new Set<string>();
    const settledTransfers = body.optionalMappedArray('settledTransfers', (rawTransfer) => {
      const tBody = new JsonRequestBody(rawTransfer);
      const fromPid = tBody.requireString('fromPlayerId');
      const toPid = tBody.requireString('toPlayerId');
      const fromSlotNo = slotNoByPlayerId.get(fromPid);
      const toSlotNo = slotNoByPlayerId.get(toPid);
      if (fromSlotNo === undefined || toSlotNo === undefined) {
        throw new ApiError(
          400,
          'INVALID_SETTLED_TRANSFERS',
          '移動完了の参照プレイヤーが対局参加者に存在しません。',
        );
      }
      if (fromSlotNo === toSlotNo) {
        throw new ApiError(
          400,
          'INVALID_SETTLED_TRANSFERS',
          '同一プレイヤー間のポイント移動は登録できません。',
        );
      }
      const pairKey = `${fromSlotNo}:${toSlotNo}`;
      if (seenTransferPairs.has(pairKey)) {
        throw new ApiError(
          400,
          'DUPLICATE_SETTLED_TRANSFER',
          '同一対局内に重複する移動ペアが存在します。',
        );
      }
      seenTransferPairs.add(pairKey);
      return {
        fromSlotNo,
        toSlotNo,
        transferAmount: tBody.requireInteger('amount', 1),
      };
    });
    this.settledTransfers = settledTransfers;
  }

  /**
   * 当該対局に含まれる半荘件数を返す。
   *
   * @returns 半荘件数
   */
  halfGameCount(): number {
    return this.halfGames.length;
  }

  /**
   * 対局セッション・参加者・半荘・半荘明細・移動完了の登録 SQL 群を指定配列へ追記する。
   *
   * @param ownerUserId 作成ユーザー ID
   * @param nowIso 監査日時文字列
   * @param target 追記先ステートメント配列
   */
  appendInsertStatements(
    ownerUserId: string,
    nowIso: string,
    target: SqlStatementInput[],
  ): void {
    const applied = this.appliedRule;
    target.push({
      sql: `INSERT INTO T_GAME_SESSION (
              GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME,
              INPUT_MODE_TYPE, SCORING_RULE_ID,
              APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT,
              APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH,
              APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE,
              APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG,
              APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE,
              POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT,
              SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID,
              DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION,
              SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
            ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PRIVATE', 'ACTIVE', ?, NULL, NULL, 1, ?, ?)`,
      bindings: [
        this.gameSessionId,
        this.gameDate,
        this.gameFormat.code(),
        this.inputModeType,
        this.scoringRuleId,
        applied === null ? null : applied.ruleName,
        applied === null ? null : applied.startScoreAmount,
        applied === null ? null : applied.returnScoreAmount,
        applied === null ? null : applied.uma1stTenth,
        applied === null ? null : applied.uma2ndTenth,
        applied === null ? null : applied.uma3rdTenth,
        applied === null ? null : applied.uma4thTenth,
        applied === null ? null : applied.roundingUnitAmount,
        applied === null ? null : applied.roundingMethodType,
        applied === null ? null : applied.tieRuleType,
        applied === null ? null : applied.tobiEnabled ? 1 : 0,
        applied === null ? null : applied.tobiBonusTenth,
        applied === null ? null : applied.hakoshita ? 1 : 0,
        applied === null ? null : applied.yakitoriEnabled ? 1 : 0,
        applied === null ? null : applied.yakitoriPenaltyTenth,
        applied === null ? null : applied.yakitoriModeType,
        this.pointRateAmount,
        this.chipRateAmount,
        this.tableFeeSplitType,
        this.memoText,
        ownerUserId,
        nowIso,
        nowIso,
      ],
    });

    for (let i = 0; i < this.participants.length; i += 1) {
      const p = this.participants[i]!;
      const isUser = p.participantType === 'USER';
      target.push({
        sql: `INSERT INTO T_GAME_PARTICIPANT (
                GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE,
                USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID,
                PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT,
                TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: [
          this.gameSessionId,
          p.slotNo,
          p.participantType,
          isUser ? ownerUserId : null,
          isUser ? null : ownerUserId,
          isUser ? null : p.guestPlayerId,
          p.displayName,
          p.chipDeltaCount,
          p.tableFeePaidAmount,
          p.manualTableFeeAmount,
          nowIso,
          nowIso,
        ],
      });
    }

    for (let i = 0; i < this.halfGames.length; i += 1) {
      this.halfGames[i]!.appendInsertStatements(this.gameSessionId, nowIso, target);
    }

    for (let i = 0; i < this.settledTransfers.length; i += 1) {
      const t = this.settledTransfers[i]!;
      target.push({
        sql: `INSERT INTO T_SETTLED_TRANSFER (
                GAME_SESSION_ID, FROM_SLOT_NO, TO_SLOT_NO,
                TRANSFER_AMOUNT, COMPLETED_DATETIME,
                SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
              ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        bindings: [
          this.gameSessionId,
          t.fromSlotNo,
          t.toSlotNo,
          t.transferAmount,
          nowIso,
          nowIso,
          nowIso,
        ],
      });
    }
  }
}
