import type { Clock } from '../clock/Clock.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { FreeRuleRepository } from '../repositories/FreeRuleRepository.js';
import type { FreeSessionRepository } from '../repositories/FreeSessionRepository.js';
import type { UserRecord } from '../repositories/UserRepository.js';
import type { IdempotencyStore } from '../security/IdempotencyStore.js';
import { FreeRuleSpec } from '../values/FreeRuleSpec.js';
import { FreeSessionCreateCommand } from '../values/FreeSessionCreateCommand.js';
import {
  FreeSessionMutationCommand,
  type FreeSessionMutationCommandType,
} from '../values/FreeSessionMutationCommand.js';
import { FreeSessionMutationPlan } from '../values/FreeSessionMutationPlan.js';
import type {
  BootstrapFreeSessionItem,
  FreeSessionSnapshot,
} from '../values/FreeSessionSnapshot.js';
import { GameDate } from '../values/GameDate.js';

/**
 * POST /api/v1/free-sessions の応答データ構造。
 */
export interface CreateFreeSessionOutcome {
  readonly mutationId: string;
  readonly freeSession: BootstrapFreeSessionItem;
}

/**
 * POST /api/v1/free-sessions/:id/mutations（通常更新）の応答データ構造。
 */
export interface FreeSessionUpdatedOutcome {
  readonly mutationId: string;
  readonly commandType: Exclude<
    FreeSessionMutationCommandType,
    'DELETE_SESSION' | 'RESTORE_SESSION'
  >;
  readonly lockVersion: number;
  readonly freeSession: BootstrapFreeSessionItem;
}

/**
 * POST /api/v1/free-sessions/:id/mutations（DELETE_SESSION）の応答データ構造。
 */
export interface FreeSessionDeletedOutcome {
  readonly mutationId: string;
  readonly commandType: 'DELETE_SESSION';
  readonly deleted: true;
  readonly freeSessionId: string;
  readonly sessionStatus: 'DELETED';
  readonly lockVersion: number;
  readonly deletedDatetime: string;
}

/**
 * POST /api/v1/free-sessions/:id/mutations の応答データ構造。
 */
export type FreeSessionMutationOutcome = FreeSessionUpdatedOutcome | FreeSessionDeletedOutcome;

/**
 * フリー対局 CRUD（一覧・詳細・作成）および全コマンドの D1 楽観排他・Workers 側冪等更新（DO 不使用・PRIVATE 専用）を担うプログラムクラス。
 */
export class FreeSessionService {
  private readonly freeSessionRepository: FreeSessionRepository;
  private readonly freeRuleRepository: FreeRuleRepository;
  private readonly idempotencyStore: IdempotencyStore;
  private readonly clock: Clock;

  /**
   * フリー対局リポジトリ・フリールールリポジトリ・冪等ストア・時計を保持するサービスを生成する。
   *
   * @param dependencies 依存リポジトリ・冪等ストア・時計
   */
  constructor(dependencies: {
    readonly freeSessionRepository: FreeSessionRepository;
    readonly freeRuleRepository: FreeRuleRepository;
    readonly idempotencyStore: IdempotencyStore;
    readonly clock: Clock;
  }) {
    this.freeSessionRepository = dependencies.freeSessionRepository;
    this.freeRuleRepository = dependencies.freeRuleRepository;
    this.idempotencyStore = dependencies.idempotencyStore;
    this.clock = dependencies.clock;
  }

  /**
   * ログイン本人が所有する全 ACTIVE フリー対局一覧を返す（AUTH-CLD-008）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns 所有 ACTIVE フリー対局一覧
   */
  async listFreeSessions(
    authenticatedUser: UserRecord,
  ): Promise<{ readonly freeSessions: readonly BootstrapFreeSessionItem[] }> {
    const freeSessions = await this.freeSessionRepository.listActiveByOwner(
      authenticatedUser.userId,
    );
    return { freeSessions };
  }

  /**
   * 単一フリー対局の詳細スナップショットを取得する（AUTH-CLD-008: 他者所有 403・不在 404・論理削除済 410）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param freeSessionId 対象フリー対局セッション ID
   * @returns フリー対局詳細
   */
  async getFreeSession(
    authenticatedUser: UserRecord,
    freeSessionId: string,
  ): Promise<{ readonly freeSession: BootstrapFreeSessionItem }> {
    const snapshot = await this.freeSessionRepository.findById(freeSessionId);
    if (snapshot === null) {
      throw new ApiError(404, 'FREE_SESSION_NOT_FOUND', '指定されたフリー対局が見つかりません。');
    }
    if (!snapshot.isOwner(authenticatedUser.userId)) {
      throw new ApiError(
        403,
        'FREE_SESSION_FORBIDDEN',
        'このフリー対局へアクセスする権限がありません。',
      );
    }
    if (snapshot.isDeleted()) {
      throw new ApiError(410, 'FREE_SESSION_DELETED', 'このフリー対局は既に削除されています。');
    }
    return { freeSession: snapshot.toResponseItem() };
  }

  /**
   * 新規フリー対局を mutationId 冪等・適用ルール凍結付きで作成する（STATE-T_FREE_SESSION-001）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param body 入力 JsonRequestBody
   * @returns 作成確定結果
   */
  async createFreeSession(
    authenticatedUser: UserRecord,
    body: JsonRequestBody,
  ): Promise<CreateFreeSessionOutcome> {
    const command = new FreeSessionCreateCommand(body);
    const idempotencyKey = `free-session-create:${authenticatedUser.userId}:${command.mutationId}`;
    const cached = this.idempotencyStore.get<CreateFreeSessionOutcome>(idempotencyKey);
    if (cached !== null) {
      return cached;
    }

    const ownedRuleSpec = command.needsOwnedRuleLookup()
      ? await this.freeRuleRepository.findSpecById(authenticatedUser.userId, command.freeRuleId)
      : null;
    const frozenRule = command.resolveFrozenRule(ownedRuleSpec);

    const nowIso = this.clock.now().toIsoString();
    await this.freeSessionRepository.createSession(
      command.toInsertStatement(authenticatedUser.userId, frozenRule, nowIso),
    );

    const created = await this.freeSessionRepository.findById(command.freeSessionId);
    if (created === null || created.isDeleted()) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '作成したフリー対局の読み込みに失敗しました。');
    }

    const outcome: CreateFreeSessionOutcome = {
      mutationId: command.mutationId,
      freeSession: created.toResponseItem(),
    };
    this.idempotencyStore.set(idempotencyKey, outcome);
    return outcome;
  }

  /**
   * フリー対局更新コマンドを所有者認可・状態遷移・D1 楽観ロック・Workers 側冪等性・共有ドメイン検証に従って原子実行する（STATE-T_FREE_SESSION-002〜006）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param freeSessionId 対象フリー対局セッション ID
   * @param body 入力 JsonRequestBody
   * @returns 更新確定結果
   */
  async mutateFreeSession(
    authenticatedUser: UserRecord,
    freeSessionId: string,
    body: JsonRequestBody,
  ): Promise<FreeSessionMutationOutcome> {
    const command = new FreeSessionMutationCommand(body);
    const current = await this.freeSessionRepository.findById(freeSessionId);
    if (current === null) {
      throw new ApiError(404, 'FREE_SESSION_NOT_FOUND', '指定されたフリー対局が見つかりません。');
    }
    if (!current.isOwner(authenticatedUser.userId)) {
      throw new ApiError(
        403,
        'FREE_SESSION_FORBIDDEN',
        'このフリー対局を編集する権限がありません。',
      );
    }

    const idempotencyKey = `free-session-mutation:${authenticatedUser.userId}:${freeSessionId}:${command.mutationId}`;
    const cached = this.idempotencyStore.get<FreeSessionMutationOutcome>(idempotencyKey);
    if (cached !== null) {
      return cached;
    }

    if (command.isRestoreRequest()) {
      throw new ApiError(
        403,
        'FREE_SESSION_RESTORE_FORBIDDEN',
        'クライアント API から論理削除済みフリー対局を復帰することはできません。',
      );
    }

    if (current.isDeleted()) {
      if (command.isDeleteRequest()) {
        throw new ApiError(
          409,
          'FREE_SESSION_ALREADY_DELETED',
          'このフリー対局は既に削除されています。',
        );
      }
      throw new ApiError(410, 'FREE_SESSION_DELETED', '論理削除済みのフリー対局は編集できません。');
    }

    if (current.lockVersion !== command.baseVersion) {
      const latestItem = current.toResponseItem();
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'フリー対局データが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: current.lockVersion,
          latestSnapshot: latestItem,
          freeSession: latestItem,
        },
      );
    }

    const nowIso = this.clock.now().toIsoString();
    const plan = new FreeSessionMutationPlan(freeSessionId, command.baseVersion, nowIso);

    switch (command.commandType) {
      case 'UPDATE_SETTINGS':
        await this.planUpdateSettings(authenticatedUser, current, command.requirePayload(), plan);
        break;
      case 'UPDATE_RATES':
        plan.planUpdateRates(current, command.requirePayload());
        break;
      case 'UPDATE_CHIPS':
        plan.planUpdateChips(current, command.requirePayload());
        break;
      case 'UPDATE_MANUAL_TOTAL_FEE':
        plan.planUpdateManualTotalFee(current, command.requirePayload());
        break;
      case 'ADD_FREE_GAME':
        plan.planAddFreeGame(current, command.requirePayload());
        break;
      case 'UPDATE_FREE_GAME':
        plan.planUpdateFreeGame(current, command.requirePayload());
        break;
      case 'DELETE_FREE_GAME':
        plan.planDeleteFreeGame(current, command.requirePayload());
        break;
      case 'DELETE_SESSION':
        plan.planDeleteSession();
        break;
      default:
        throw new ApiError(400, 'INVALID_COMMAND_TYPE', '未定義の更新コマンド種別です。');
    }

    const committed = await this.freeSessionRepository.executeGuardedMutation(plan.statements());
    if (!committed) {
      const latest = await this.freeSessionRepository.findById(freeSessionId);
      if (latest === null) {
        throw new ApiError(404, 'FREE_SESSION_NOT_FOUND', '指定されたフリー対局が見つかりません。');
      }
      if (latest.isDeleted()) {
        if (command.isDeleteRequest()) {
          throw new ApiError(
            409,
            'FREE_SESSION_ALREADY_DELETED',
            'このフリー対局は既に削除されています。',
          );
        }
        throw new ApiError(410, 'FREE_SESSION_DELETED', '論理削除済みのフリー対局は編集できません。');
      }
      const latestItem = latest.toResponseItem();
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'フリー対局データが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: latest.lockVersion,
          latestSnapshot: latestItem,
          freeSession: latestItem,
        },
      );
    }

    if (command.commandType === 'DELETE_SESSION') {
      const deletedOutcome: FreeSessionDeletedOutcome = {
        mutationId: command.mutationId,
        commandType: 'DELETE_SESSION',
        deleted: true,
        freeSessionId,
        sessionStatus: 'DELETED',
        lockVersion: command.baseVersion + 1,
        deletedDatetime: nowIso,
      };
      this.idempotencyStore.set(idempotencyKey, deletedOutcome);
      return deletedOutcome;
    }

    const updated = await this.freeSessionRepository.findById(freeSessionId);
    if (updated === null || updated.isDeleted()) {
      throw new ApiError(503, 'DB_UNAVAILABLE', '更新後のフリー対局読み込みに失敗しました。');
    }

    const updatedOutcome: FreeSessionUpdatedOutcome = {
      mutationId: command.mutationId,
      commandType: command.commandType,
      lockVersion: updated.lockVersion,
      freeSession: updated.toResponseItem(),
    };
    this.idempotencyStore.set(idempotencyKey, updatedOutcome);
    return updatedOutcome;
  }

  /**
   * UPDATE_SETTINGS（対局日・ルール変更・ゲーム代単価・トップ賞単価・メモ更新、半荘登録済み時の卓人数変更禁止 400）の更新計画を構築する。
   *
   * @param authenticatedUser 所有ユーザー
   * @param current 更新前のフリー対局スナップショット
   * @param payload コマンドペイロード
   * @param plan SQL 追記先の更新計画
   */
  async planUpdateSettings(
    authenticatedUser: UserRecord,
    current: FreeSessionSnapshot,
    payload: JsonRequestBody,
    plan: FreeSessionMutationPlan,
  ): Promise<void> {
    const gameDate = payload.hasDefined('gameDate')
      ? new GameDate(payload.requireString('gameDate')).toString()
      : current.gameDate;
    const memoText = payload.hasDefined('memoText')
      ? payload.optionalTextAllowEmpty('memoText')
      : current.memoText;

    const requestedRuleId = payload.hasDefined('freeRuleId')
      ? payload.requireString('freeRuleId')
      : null;
    const inlineBaseRuleBody = payload.optionalObject('baseRule');

    let nextFreeRuleId = current.freeRuleId;
    let nextAppliedRuleName = current.appliedRuleName;
    let nextTablePlayerCount = current.appliedTablePlayerCount;
    let nextPointRate = current.pointRateAmount;
    let nextChipRate = current.chipRateAmount;
    let nextGameFee = current.gameFeeAmount;
    let nextTopPrizeFee = current.topPrizeFeeAmount;

    const ruleChanged =
      inlineBaseRuleBody !== null ||
      (requestedRuleId !== null && requestedRuleId !== current.freeRuleId);

    if (ruleChanged) {
      const targetRuleId = requestedRuleId ?? current.freeRuleId;
      let nextRuleSpec: FreeRuleSpec | null;
      if (inlineBaseRuleBody !== null) {
        nextRuleSpec = new FreeRuleSpec(inlineBaseRuleBody, {
          inputSource: 'api',
          overrideRuleId: targetRuleId,
          defaultIsPreset: false,
          displayOrder: 0,
        });
      } else {
        nextRuleSpec = await this.freeRuleRepository.findSpecById(
          authenticatedUser.userId,
          targetRuleId,
        );
      }
      if (nextRuleSpec === null) {
        throw new ApiError(
          400,
          'FREE_RULE_NOT_FOUND',
          `指定されたフリー計算ルールが台帳に存在しません: ${targetRuleId}`,
        );
      }
      if (current.hasGames() && nextRuleSpec.tablePlayerCount !== current.appliedTablePlayerCount) {
        throw new ApiError(
          400,
          'TABLE_PLAYER_COUNT_CHANGE_FORBIDDEN',
          '半荘が登録されているため卓人数が異なるフリー計算ルールへは変更できません。',
        );
      }
      nextFreeRuleId = nextRuleSpec.freeRuleId;
      nextAppliedRuleName = nextRuleSpec.ruleName;
      nextTablePlayerCount = nextRuleSpec.tablePlayerCount;
      nextPointRate = nextRuleSpec.pointRateAmount;
      nextChipRate = nextRuleSpec.chipRateAmount;
      nextGameFee = nextRuleSpec.gameFeeAmount;
      nextTopPrizeFee = nextRuleSpec.topPrizeFeeAmount;
    }

    if (payload.hasDefined('gameFeeAmount')) {
      nextGameFee = payload.requireInteger('gameFeeAmount', 0);
    }
    if (payload.hasDefined('topPrizeFeeAmount')) {
      nextTopPrizeFee = payload.requireInteger('topPrizeFeeAmount', 0);
    }

    current.validateWithDomain({
      gameDate,
      freeRuleId: nextFreeRuleId,
      appliedRuleName: nextAppliedRuleName,
      appliedTablePlayerCount: nextTablePlayerCount,
      pointRateAmount: nextPointRate,
      chipRateAmount: nextChipRate,
      gameFeeAmount: nextGameFee,
      topPrizeFeeAmount: nextTopPrizeFee,
      memoText,
    });

    plan.appendSettingsHeaderUpdate({
      gameDate,
      freeRuleId: nextFreeRuleId,
      appliedRuleName: nextAppliedRuleName,
      appliedTablePlayerCount: nextTablePlayerCount,
      pointRateAmount: nextPointRate,
      chipRateAmount: nextChipRate,
      gameFeeAmount: nextGameFee,
      topPrizeFeeAmount: nextTopPrizeFee,
      memoText,
    });
  }
}
