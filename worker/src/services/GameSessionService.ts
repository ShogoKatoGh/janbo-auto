import type { SettledTransferKey } from '../domain/CloudSessionDomainModel.js';
import type { Clock } from '../clock/Clock.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { GameSessionRepository } from '../repositories/GameSessionRepository.js';
import type { GuestPlayerRepository } from '../repositories/GuestPlayerRepository.js';
import type { ScoringRuleRepository } from '../repositories/ScoringRuleRepository.js';
import type { UserRecord } from '../repositories/UserRepository.js';
import type { IdempotencyStore } from '../security/IdempotencyStore.js';
import { GameDate } from '../values/GameDate.js';
import type {
  AppliedRuleItem,
  BootstrapSessionItem,
  GameSessionSnapshot,
  SettledTransferItem,
} from '../values/GameSessionSnapshot.js';
import type { GuestPlayerItem } from '../values/GuestPlayerRecord.js';
import { RuleAdjustmentSpec } from '../values/RuleAdjustmentSpec.js';
import { ScoringRuleSpec } from '../values/ScoringRuleSpec.js';
import { SessionCreateCommand } from '../values/SessionCreateCommand.js';
import {
  SessionMutationCommand,
  type SessionMutationCommandType,
} from '../values/SessionMutationCommand.js';
import { SessionMutationPlan } from '../values/SessionMutationPlan.js';
import {
  SessionParticipantInputList,
  type UpdateParticipantResolution,
} from '../values/SessionParticipantInputList.js';

const ALLOWED_INPUT_MODES = new Set<'raw' | 'point'>(['raw', 'point']);

/**
 * POST /api/v1/sessions の応答データ構造。
 */
export interface CreateSessionOutcome {
  readonly mutationId: string;
  readonly session: BootstrapSessionItem;
}

/**
 * POST /api/v1/sessions/:id/mutations（通常更新）の応答データ構造。
 */
export interface SessionUpdatedOutcome {
  readonly mutationId: string;
  readonly commandType: Exclude<SessionMutationCommandType, 'DELETE_SESSION' | 'RESTORE_SESSION'>;
  readonly lockVersion: number;
  readonly session: BootstrapSessionItem;
}

/**
 * POST /api/v1/sessions/:id/mutations（DELETE_SESSION）の応答データ構造。
 */
export interface SessionDeletedOutcome {
  readonly mutationId: string;
  readonly commandType: 'DELETE_SESSION';
  readonly deleted: true;
  readonly gameSessionId: string;
  readonly sessionStatus: 'DELETED';
  readonly lockVersion: number;
  readonly deletedDatetime: string;
}

/**
 * POST /api/v1/sessions/:id/mutations の応答データ構造。
 */
export type SessionMutationOutcome = SessionUpdatedOutcome | SessionDeletedOutcome;

/**
 * クラウド対局 CRUD（一覧・詳細・作成）および全9コマンドの楽観排他・冪等更新を担うプログラムクラス。
 */
export class GameSessionService {
  private readonly gameSessionRepository: GameSessionRepository;
  private readonly guestPlayerRepository: GuestPlayerRepository;
  private readonly scoringRuleRepository: ScoringRuleRepository;
  private readonly idempotencyStore: IdempotencyStore;
  private readonly clock: Clock;

  /**
   * 対局リポジトリ・台帳リポジトリ・冪等ストア・時計を保持するサービスを生成する。
   *
   * @param dependencies 依存リポジトリ・冪等ストア・時計
   */
  constructor(dependencies: {
    readonly gameSessionRepository: GameSessionRepository;
    readonly guestPlayerRepository: GuestPlayerRepository;
    readonly scoringRuleRepository: ScoringRuleRepository;
    readonly idempotencyStore: IdempotencyStore;
    readonly clock: Clock;
  }) {
    this.gameSessionRepository = dependencies.gameSessionRepository;
    this.guestPlayerRepository = dependencies.guestPlayerRepository;
    this.scoringRuleRepository = dependencies.scoringRuleRepository;
    this.idempotencyStore = dependencies.idempotencyStore;
    this.clock = dependencies.clock;
  }

  /**
   * ログイン本人が参照可能な全 ACTIVE 対局一覧を返す（AUTH-CLD-008）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns 可視 ACTIVE 対局一覧
   */
  async listSessions(
    authenticatedUser: UserRecord,
  ): Promise<{ readonly sessions: readonly BootstrapSessionItem[] }> {
    const sessions = await this.gameSessionRepository.listVisibleActiveSessions(
      authenticatedUser.userId,
    );
    return { sessions };
  }

  /**
   * 単一対局の詳細スナップショットを取得する（AUTH-CLD-008: 未参加 403・不在 404・論理削除済 410）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @returns 対局詳細
   */
  async getSession(
    authenticatedUser: UserRecord,
    gameSessionId: string,
  ): Promise<{ readonly session: BootstrapSessionItem }> {
    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    if (snapshot === null) {
      throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
    }
    if (!snapshot.isAuthorizedUser(authenticatedUser.userId)) {
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局へアクセスする権限がありません。');
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'SESSION_DELETED', 'この対局は既に削除されています。');
    }
    return { session: snapshot.toResponseItem() };
  }

  /**
   * 指定対局セッションが共有対局（SHARE_SCOPE_TYPE = 'SHARED'）かを判定する。不在時は false を返す。
   *
   * @param gameSessionId 対象対局セッション ID
   * @returns 共有対局である場合 true
   */
  async isSharedSession(gameSessionId: string): Promise<boolean> {
    const snapshot = await this.gameSessionRepository.findById(gameSessionId);
    return snapshot !== null && snapshot.shareScopeType === 'SHARED';
  }

  /**
   * 新規対局を mutationId 冪等・参加者検証・適用ルール凍結付きで作成する（STATE-T_GAME_SESSION-001）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param body 入力 JsonRequestBody
   * @returns 作成確定結果
   */
  async createSession(
    authenticatedUser: UserRecord,
    body: JsonRequestBody,
  ): Promise<CreateSessionOutcome> {
    const command = new SessionCreateCommand(body);
    const idempotencyKey = `session-create:${authenticatedUser.userId}:${command.mutationId}`;
    const cached = this.idempotencyStore.get<CreateSessionOutcome>(idempotencyKey);
    if (cached !== null) {
      return cached;
    }

    const ownedRuleSpec =
      command.needsOwnedRuleLookup() && command.scoringRuleId !== null
        ? await this.scoringRuleRepository.findSpecById(
            authenticatedUser.userId,
            command.scoringRuleId,
          )
        : null;
    const appliedRule = command.resolveAppliedRule(ownedRuleSpec);

    const acceptedFriends = await this.gameSessionRepository.findAcceptedFriendsByUser(
      authenticatedUser.userId,
    );
    const ownedGuests = await this.guestPlayerRepository.listByOwner(authenticatedUser.userId);
    const ownedGuestMap = new Map<string, GuestPlayerItem>();
    for (let i = 0; i < ownedGuests.length; i += 1) {
      const guest = ownedGuests[i]!;
      ownedGuestMap.set(guest.guestPlayerId, guest);
    }

    const participantResolution = command.participants.resolveForCreate(
      authenticatedUser,
      acceptedFriends,
      ownedGuestMap,
    );
    const nowIso = this.clock.now().toIsoString();
    const statements = command.buildInsertStatements(
      authenticatedUser.userId,
      participantResolution,
      appliedRule,
      nowIso,
    );
    await this.gameSessionRepository.createSession(statements);

    const created = await this.gameSessionRepository.findById(command.gameSessionId);
    if (created === null || created.isDeleted()) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '作成した対局の読み込みに失敗しました。');
    }

    const outcome: CreateSessionOutcome = {
      mutationId: command.mutationId,
      session: created.toResponseItem(),
    };
    this.idempotencyStore.set(idempotencyKey, outcome);
    return outcome;
  }

  /**
   * 対局更新コマンドを権限・状態遷移・楽観ロック・冪等性・共有ドメイン検証に従って原子実行する（STATE-T_GAME_SESSION-002〜006）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param gameSessionId 対象対局セッション ID
   * @param body 入力 JsonRequestBody
   * @param options DO 内実行時の重複読取・重複解析・重複冪等抑止オプション
   * @returns 更新確定結果
   */
  async mutateSession(
    authenticatedUser: UserRecord,
    gameSessionId: string,
    body: JsonRequestBody,
    options: {
      readonly preloadedSnapshot?: GameSessionSnapshot;
      readonly parsedCommand?: SessionMutationCommand;
      readonly skipIdempotencyStore?: boolean;
    } = {},
  ): Promise<SessionMutationOutcome> {
    const command = options.parsedCommand ?? new SessionMutationCommand(body);
    const current =
      options.preloadedSnapshot ?? (await this.gameSessionRepository.findById(gameSessionId));
    if (current === null) {
      throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
    }
    if (!current.isAuthorizedUser(authenticatedUser.userId)) {
      throw new ApiError(403, 'SESSION_FORBIDDEN', 'この対局を編集する権限がありません。');
    }

    const useIdempotencyStore = options.skipIdempotencyStore !== true;
    const idempotencyKey = `session-mutation:${authenticatedUser.userId}:${gameSessionId}:${command.mutationId}`;
    if (useIdempotencyStore) {
      const cached = this.idempotencyStore.get<SessionMutationOutcome>(idempotencyKey);
      if (cached !== null) {
        return cached;
      }
    }

    if (command.isRestoreRequest()) {
      throw new ApiError(
        403,
        'SESSION_RESTORE_FORBIDDEN',
        'クライアント API から論理削除済み対局を復帰することはできません。',
      );
    }

    if (current.isDeleted()) {
      if (command.isDeleteRequest()) {
        throw new ApiError(409, 'SESSION_ALREADY_DELETED', 'この対局は既に削除されています。');
      }
      throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局は編集できません。');
    }

    if (current.lockVersion !== command.baseVersion) {
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        '対局データが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: current.lockVersion,
          session: current.toResponseItem(),
        },
      );
    }

    const nowIso = this.clock.now().toIsoString();
    const plan = new SessionMutationPlan(gameSessionId, command.baseVersion, nowIso);

    switch (command.commandType) {
      case 'UPDATE_SETTINGS':
        await this.planUpdateSettings(authenticatedUser, current, command.requirePayload(), plan);
        break;
      case 'UPDATE_RATES':
        plan.planUpdateRates(current, command.requirePayload());
        break;
      case 'ADD_HALF_GAME':
        plan.planAddHalfGame(current, command.requirePayload());
        break;
      case 'UPDATE_HALF_GAME':
        plan.planUpdateHalfGame(current, command.requirePayload());
        break;
      case 'DELETE_HALF_GAME':
        plan.planDeleteHalfGame(current, command.requirePayload());
        break;
      case 'UPDATE_CHIPS':
        plan.planUpdateChips(current, command.requirePayload());
        break;
      case 'UPDATE_TABLE_FEES':
        plan.planUpdateTableFees(current, command.requirePayload());
        break;
      case 'TOGGLE_SETTLED_TRANSFER':
        plan.planToggleSettledTransfer(current, command.requirePayload());
        break;
      case 'DELETE_SESSION':
        plan.planDeleteSession(authenticatedUser.userId);
        break;
      default:
        throw new ApiError(400, 'INVALID_COMMAND_TYPE', '未定義の更新コマンド種別です。');
    }

    const committed = await this.gameSessionRepository.executeGuardedMutation(plan.statements());
    if (!committed) {
      const latest = await this.gameSessionRepository.findById(gameSessionId);
      if (latest === null) {
        throw new ApiError(404, 'SESSION_NOT_FOUND', '指定された対局が見つかりません。');
      }
      if (latest.isDeleted()) {
        if (command.isDeleteRequest()) {
          throw new ApiError(409, 'SESSION_ALREADY_DELETED', 'この対局は既に削除されています。');
        }
        throw new ApiError(410, 'SESSION_DELETED', '論理削除済みの対局は編集できません。');
      }
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        '対局データが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: latest.lockVersion,
          session: latest.toResponseItem(),
        },
      );
    }

    if (command.commandType === 'DELETE_SESSION') {
      const deletedOutcome: SessionDeletedOutcome = {
        mutationId: command.mutationId,
        commandType: 'DELETE_SESSION',
        deleted: true,
        gameSessionId,
        sessionStatus: 'DELETED',
        lockVersion: command.baseVersion + 1,
        deletedDatetime: nowIso,
      };
      if (useIdempotencyStore) {
        this.idempotencyStore.set(idempotencyKey, deletedOutcome);
      }
      return deletedOutcome;
    }

    const updated = await this.gameSessionRepository.findById(gameSessionId);
    if (updated === null || updated.isDeleted()) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '更新後の対局読み込みに失敗しました。');
    }

    const updatedOutcome: SessionUpdatedOutcome = {
      mutationId: command.mutationId,
      commandType: command.commandType,
      lockVersion: updated.lockVersion,
      session: updated.toResponseItem(),
    };
    if (useIdempotencyStore) {
      this.idempotencyStore.set(idempotencyKey, updatedOutcome);
    }
    return updatedOutcome;
  }

  /**
   * UPDATE_SETTINGS（入力方式・持ち点変更禁止、実績保持メンバー除外禁止、SHARED 再判定、RULE-00100-015 同期）の更新計画を構築する。
   *
   * @param authenticatedUser 操作実行ユーザー
   * @param current 更新前の対局スナップショット
   * @param payload コマンドペイロード
   * @param plan SQL 追記先の更新計画
   */
  async planUpdateSettings(
    authenticatedUser: UserRecord,
    current: GameSessionSnapshot,
    payload: JsonRequestBody,
    plan: SessionMutationPlan,
  ): Promise<void> {
    const gameDate = new GameDate(payload.requireString('gameDate')).toString();
    const memoText = payload.hasDefined('memoText')
      ? payload.optionalTextAllowEmpty('memoText')
      : current.memoText;
    const nextInputModeType = payload.hasDefined('inputModeType')
      ? payload.requireAllowedString(
          'inputModeType',
          ALLOWED_INPUT_MODES,
          'INVALID_INPUT_MODE',
          '入力方式は raw または point を指定してください。',
        )
      : current.inputModeType;

    if (current.hasHalfGames() && nextInputModeType !== current.inputModeType) {
      throw new ApiError(
        400,
        'INPUT_MODE_CHANGE_FORBIDDEN',
        '半荘が登録されているため入力方式は変更できません。',
      );
    }

    let nextScoringRuleId: string | null = null;
    let nextAppliedRuleSpec: ScoringRuleSpec | null = null;
    let nextAppliedRuleItem: AppliedRuleItem | null = null;

    if (nextInputModeType === 'point') {
      if (payload.hasNonNull('scoringRuleId') || payload.hasNonNull('baseRule')) {
        throw new ApiError(
          400,
          'INVALID_RULES',
          'ポイント入力対局に計算ルール ID または baseRule は指定できません。',
        );
      }
      if (payload.hasNonNull('ruleAdjustment')) {
        throw new ApiError(
          400,
          'INVALID_RULE_ADJUSTMENT',
          'ポイント入力対局に対局別ルール調整は指定できません。',
        );
      }
    } else {
      const baseRuleBody = payload.optionalObject('baseRule');
      const adjBody = payload.optionalObject('ruleAdjustment');
      const adjustment = adjBody === null ? null : new RuleAdjustmentSpec(adjBody);
      const hasScoringRuleIdField = payload.hasDefined('scoringRuleId');
      const requestedScoringRuleId = payload.optionalString('scoringRuleId');

      let baseSpec: ScoringRuleSpec;
      if (baseRuleBody !== null) {
        nextScoringRuleId = requestedScoringRuleId;
        baseSpec = new ScoringRuleSpec(baseRuleBody, {
          overrideRuleId: nextScoringRuleId ?? '__inline__',
          defaultIsPreset: false,
          displayOrder: 0,
        });
      } else if (requestedScoringRuleId !== null) {
        nextScoringRuleId = requestedScoringRuleId;
        const ownedSpec = await this.scoringRuleRepository.findSpecById(
          authenticatedUser.userId,
          requestedScoringRuleId,
        );
        if (ownedSpec !== null) {
          baseSpec = ownedSpec;
        } else if (
          current.inputModeType === 'raw' &&
          current.scoringRuleId === requestedScoringRuleId &&
          current.appliedRule !== null
        ) {
          baseSpec = current.appliedRuleAsSpec()!;
        } else {
          throw new ApiError(
            400,
            'RULE_NOT_FOUND',
            `指定された計算ルールが台帳に存在しません: ${requestedScoringRuleId}`,
          );
        }
      } else {
        if (hasScoringRuleIdField) {
          throw new ApiError(
            400,
            'INVALID_RULES',
            '素点入力対局では計算ルール ID または baseRule を指定してください。',
          );
        }
        if (current.inputModeType === 'raw' && current.appliedRule !== null) {
          nextScoringRuleId = current.scoringRuleId;
          baseSpec = current.appliedRuleAsSpec()!;
        } else {
          throw new ApiError(
            400,
            'INVALID_RULES',
            '素点入力へ変更する場合は計算ルール ID または baseRule を指定してください。',
          );
        }
      }

      nextAppliedRuleSpec = adjustment === null ? baseSpec : baseSpec.applyAdjustment(adjustment);
      if (
        current.hasHalfGames() &&
        current.appliedRule !== null &&
        nextAppliedRuleSpec.startScoreAmount !== current.appliedRule.startScoreAmount
      ) {
        throw new ApiError(
          400,
          'START_SCORE_CHANGE_FORBIDDEN',
          '半荘が登録されているため持ち点が異なる計算ルールへは変更できません。',
        );
      }
      nextAppliedRuleItem = nextAppliedRuleSpec.toAppliedRuleItem();
    }

    let participantResolution: UpdateParticipantResolution;
    if (payload.hasDefined('participants')) {
      const participantInputs = new SessionParticipantInputList(payload, true);
      const acceptedFriends = await this.gameSessionRepository.findAcceptedFriendsByUser(
        authenticatedUser.userId,
      );
      const ownedGuests = await this.guestPlayerRepository.listByOwner(authenticatedUser.userId);
      const ownedGuestMap = new Map<string, GuestPlayerItem>();
      for (let i = 0; i < ownedGuests.length; i += 1) {
        const guest = ownedGuests[i]!;
        ownedGuestMap.set(guest.guestPlayerId, guest);
      }
      participantResolution = participantInputs.resolveForUpdate(
        current,
        authenticatedUser,
        acceptedFriends,
        ownedGuestMap,
      );
    } else {
      participantResolution = {
        nextParticipants: current.participants,
        removedSlotNos: [],
        addedParticipants: [],
        shareScopeType: current.shareScopeType,
      };
    }

    const removedSlotSet = new Set<number>(participantResolution.removedSlotNos);
    const removedSlotTransferKeys: SettledTransferKey[] = [];
    const remainingSettledTransfers: SettledTransferItem[] = [];
    for (let i = 0; i < current.settledTransfers.length; i += 1) {
      const transfer = current.settledTransfers[i]!;
      if (removedSlotSet.has(transfer.fromSlotNo) || removedSlotSet.has(transfer.toSlotNo)) {
        removedSlotTransferKeys.push({
          fromSlotNo: transfer.fromSlotNo,
          toSlotNo: transfer.toSlotNo,
        });
      } else {
        remainingSettledTransfers.push(transfer);
      }
    }

    const domainObsoleteTransfers = current
      .toDomainModel({
        gameDate,
        memoText,
        inputModeType: nextInputModeType,
        scoringRuleId: nextScoringRuleId,
        appliedRule: nextAppliedRuleItem,
        participants: participantResolution.nextParticipants,
        settledTransfers: remainingSettledTransfers,
      })
      .findObsoleteSettledTransfers();

    const allObsoleteTransfers: SettledTransferKey[] = [
      ...removedSlotTransferKeys,
      ...domainObsoleteTransfers,
    ];

    plan.appendObsoleteSettledTransferDeletions(allObsoleteTransfers);
    plan.appendParticipantDiff(
      participantResolution.removedSlotNos,
      participantResolution.addedParticipants,
    );
    plan.appendSettingsHeaderUpdate({
      gameDate,
      memoText,
      inputModeType: nextInputModeType,
      scoringRuleId: nextScoringRuleId,
      appliedRule: nextAppliedRuleSpec,
      shareScopeType: participantResolution.shareScopeType,
    });
  }
}
