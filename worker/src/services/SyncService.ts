import type { Clock } from '../clock/Clock.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { FreeRuleRepository } from '../repositories/FreeRuleRepository.js';
import type { FreeSessionRepository } from '../repositories/FreeSessionRepository.js';
import type { FriendRelationRepository } from '../repositories/FriendRelationRepository.js';
import type { GameSessionRepository } from '../repositories/GameSessionRepository.js';
import type { GuestClaimRepository } from '../repositories/GuestClaimRepository.js';
import type { GuestPlayerRepository } from '../repositories/GuestPlayerRepository.js';
import type { ScoringRuleRepository } from '../repositories/ScoringRuleRepository.js';
import type { SyncRepository } from '../repositories/SyncRepository.js';
import type { UserRecord, UserRepository } from '../repositories/UserRepository.js';
import type { IdempotencyStore } from '../security/IdempotencyStore.js';
import {
  type AccountDetailsView,
  AccountProfileSnapshot,
} from '../values/AccountProfileSnapshot.js';
import type { FreeRuleItem } from '../values/FreeRuleSpec.js';
import type { BootstrapFreeSessionItem } from '../values/FreeSessionSnapshot.js';
import type { BootstrapFriendItem } from '../values/FriendRelationList.js';
import type { BootstrapSessionItem } from '../values/GameSessionSnapshot.js';
import type { BootstrapGuestClaimItem } from '../values/GuestClaimList.js';
import type { GuestPlayerItem } from '../values/GuestPlayerRecord.js';
import { InitialUploadPayload } from '../values/InitialUploadPayload.js';
import type { ScoringRuleItem } from '../values/ScoringRuleSpec.js';

/**
 * POST /api/v1/sync/initial-upload の応答データ構造。
 */
export interface InitialUploadOutcome {
  readonly mutationId: string;
  readonly uploaded: {
    readonly guestCount: number;
    readonly ruleCount: number;
    readonly sessionCount: number;
    readonly halfGameCount: number;
    readonly freeRuleCount: number;
    readonly freeSessionCount: number;
    readonly freeGameCount: number;
  };
}

/**
 * GET /api/v1/sync/bootstrap の応答データ構造。
 */
export interface BootstrapOutcome {
  readonly account: AccountDetailsView;
  readonly guests: readonly GuestPlayerItem[];
  readonly rules: readonly ScoringRuleItem[];
  readonly sessions: readonly BootstrapSessionItem[];
  readonly freeRules: readonly FreeRuleItem[];
  readonly freeSessions: readonly BootstrapFreeSessionItem[];
  readonly friends: readonly BootstrapFriendItem[];
  readonly guestClaims: readonly BootstrapGuestClaimItem[];
  readonly pendingApprovalCount: number;
}

/**
 * 初回ローカルデータ一括統合（mutationId 冪等）および初期一括取得を担う同期サービスプログラムクラス。
 */
export class SyncService {
  private readonly userRepository: UserRepository;
  private readonly guestPlayerRepository: GuestPlayerRepository;
  private readonly scoringRuleRepository: ScoringRuleRepository;
  private readonly gameSessionRepository: GameSessionRepository;
  private readonly freeRuleRepository: FreeRuleRepository;
  private readonly freeSessionRepository: FreeSessionRepository;
  private readonly friendRelationRepository: FriendRelationRepository;
  private readonly guestClaimRepository: GuestClaimRepository;
  private readonly syncRepository: SyncRepository;
  private readonly idempotencyStore: IdempotencyStore;
  private readonly clock: Clock;

  /**
   * 同期処理に必要なリポジトリ・冪等ストア・時計を保持するサービスを生成する。
   */
  constructor(dependencies: {
    readonly userRepository: UserRepository;
    readonly guestPlayerRepository: GuestPlayerRepository;
    readonly scoringRuleRepository: ScoringRuleRepository;
    readonly gameSessionRepository: GameSessionRepository;
    readonly freeRuleRepository: FreeRuleRepository;
    readonly freeSessionRepository: FreeSessionRepository;
    readonly friendRelationRepository: FriendRelationRepository;
    readonly guestClaimRepository: GuestClaimRepository;
    readonly syncRepository: SyncRepository;
    readonly idempotencyStore: IdempotencyStore;
    readonly clock: Clock;
  }) {
    this.userRepository = dependencies.userRepository;
    this.guestPlayerRepository = dependencies.guestPlayerRepository;
    this.scoringRuleRepository = dependencies.scoringRuleRepository;
    this.gameSessionRepository = dependencies.gameSessionRepository;
    this.freeRuleRepository = dependencies.freeRuleRepository;
    this.freeSessionRepository = dependencies.freeSessionRepository;
    this.friendRelationRepository = dependencies.friendRelationRepository;
    this.guestClaimRepository = dependencies.guestClaimRepository;
    this.syncRepository = dependencies.syncRepository;
    this.idempotencyStore = dependencies.idempotencyStore;
    this.clock = dependencies.clock;
  }

  /**
   * 初回ローカルデータ一式を検証し、mutationId 冪等性を担保して D1 へ一括登録する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param body 入力 JsonRequestBody
   * @returns 一括アップロード確定結果
   */
  async initialUpload(
    authenticatedUser: UserRecord,
    body: JsonRequestBody,
  ): Promise<InitialUploadOutcome> {
    const payload = new InitialUploadPayload(body);
    const idempotencyKey = `initial-upload:${authenticatedUser.userId}:${payload.mutationId}`;
    const cached = this.idempotencyStore.get<InitialUploadOutcome>(idempotencyKey);
    if (cached !== null) {
      return cached;
    }

    const now = this.clock.now();
    await this.syncRepository.persistInitialUpload(authenticatedUser.userId, payload, now);

    const outcome: InitialUploadOutcome = {
      mutationId: payload.mutationId,
      uploaded: payload.counts(),
    };
    this.idempotencyStore.set(idempotencyKey, outcome);
    return outcome;
  }

  /**
   * ログイン本人のアカウント・ゲスト台帳・計算ルール・可視 ACTIVE 対局・フレンド・引き継ぎ申請および承認待ち件数を一括取得する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns 初期取得結果一式
   */
  async getBootstrap(authenticatedUser: UserRecord): Promise<BootstrapOutcome> {
    const authRecords = await this.userRepository.listAuthByUserId(authenticatedUser.userId);
    const guests = await this.guestPlayerRepository.listByOwner(authenticatedUser.userId);
    const rules = await this.scoringRuleRepository.listByOwner(authenticatedUser.userId);
    const sessions = await this.gameSessionRepository.listVisibleActiveSessions(
      authenticatedUser.userId,
    );
    const freeRules = await this.freeRuleRepository.listByOwner(authenticatedUser.userId);
    const freeSessions = await this.freeSessionRepository.listActiveByOwner(
      authenticatedUser.userId,
    );
    const friends = await this.friendRelationRepository.listByUser(authenticatedUser.userId);
    const guestClaims = await this.guestClaimRepository.listByUser(authenticatedUser.userId);

    return {
      account: new AccountProfileSnapshot(authenticatedUser, authRecords).toAccountDetailsView(),
      guests,
      rules,
      sessions,
      freeRules,
      freeSessions,
      friends: friends.toResponseItems(),
      guestClaims: guestClaims.toResponseItems(),
      pendingApprovalCount:
        friends.pendingIncomingCount(authenticatedUser.userId) +
        guestClaims.pendingIncomingCount(authenticatedUser.userId),
    };
  }
}
