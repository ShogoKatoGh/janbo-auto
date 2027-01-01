import type { Clock } from '../clock/Clock.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { FreeRuleRepository } from '../repositories/FreeRuleRepository.js';
import type { UserRecord } from '../repositories/UserRepository.js';
import { type FreeRuleItem, FreeRuleSpec } from '../values/FreeRuleSpec.js';

/**
 * DELETE /api/v1/free-rules/:freeRuleId の応答データ構造。
 */
export interface FreeRuleDeletionOutcome {
  readonly deleted: true;
  readonly freeRuleId: string;
}

/**
 * フリー計算ルール台帳 CRUD（一覧・先頭配置登録・楽観ロック更新・最終1件および ACTIVE フリー対局参照保護付き削除）を担うプログラムクラス。
 */
export class FreeRuleService {
  private readonly freeRuleRepository: FreeRuleRepository;
  private readonly clock: Clock;

  /**
   * フリー計算ルール台帳リポジトリと時計を保持するサービスを生成する。
   *
   * @param dependencies 依存リポジトリおよび時計
   */
  constructor(dependencies: {
    readonly freeRuleRepository: FreeRuleRepository;
    readonly clock: Clock;
  }) {
    this.freeRuleRepository = dependencies.freeRuleRepository;
    this.clock = dependencies.clock;
  }

  /**
   * ログイン本人が所有するフリー計算ルール台帳一覧を表示順（DISPLAY_ORDER ASC）で返す。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns フリー計算ルール一覧
   */
  async listFreeRules(
    authenticatedUser: UserRecord,
  ): Promise<{ readonly freeRules: readonly FreeRuleItem[] }> {
    const freeRules = await this.freeRuleRepository.listByOwner(authenticatedUser.userId);
    return { freeRules };
  }

  /**
   * フリー計算ルールを検証し、既存行の DISPLAY_ORDER を +1 したうえで先頭（DISPLAY_ORDER = 0）へ登録する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param body 入力 JsonRequestBody
   * @returns 作成されたフリー計算ルール
   */
  async createFreeRule(
    authenticatedUser: UserRecord,
    body: JsonRequestBody,
  ): Promise<{ readonly freeRule: FreeRuleItem }> {
    const freeRuleId = body.optionalString('freeRuleId') ?? crypto.randomUUID();
    const spec = new FreeRuleSpec(body, {
      inputSource: 'api',
      overrideRuleId: freeRuleId,
      defaultIsPreset: false,
      displayOrder: 0,
    });
    const freeRule = await this.freeRuleRepository.createAtTop(
      authenticatedUser.userId,
      spec,
      this.clock.now(),
    );
    return { freeRule };
  }

  /**
   * M_FREE_RULE.LOCK_VERSION 楽観ロックでフリー計算ルールを更新する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param freeRuleId 更新対象フリー計算ルール ID
   * @param body 入力 JsonRequestBody（baseVersion 必須）
   * @returns 更新後フリー計算ルール
   */
  async updateFreeRule(
    authenticatedUser: UserRecord,
    freeRuleId: string,
    body: JsonRequestBody,
  ): Promise<{ readonly freeRule: FreeRuleItem }> {
    const baseVersion = body.requireInteger('baseVersion', 1);
    const parsedSpec = new FreeRuleSpec(body, {
      inputSource: 'api',
      overrideRuleId: freeRuleId,
      defaultIsPreset: false,
      displayOrder: 0,
    });

    const existing = await this.freeRuleRepository.findById(
      authenticatedUser.userId,
      freeRuleId,
    );
    if (existing === null) {
      throw new ApiError(404, 'FREE_RULE_NOT_FOUND', '指定されたフリー計算ルールが見つかりません。');
    }
    if (existing.lockVersion !== baseVersion) {
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'フリー計算ルールが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: existing.lockVersion,
          freeRule: existing,
        },
      );
    }

    const effectiveSpec = new FreeRuleSpec({
      freeRuleId,
      ruleName: parsedSpec.ruleName,
      tablePlayerCount: parsedSpec.tablePlayerCount,
      isPreset: body.hasDefined('isPreset') ? parsedSpec.isPreset : existing.isPreset,
      pointRateAmount: parsedSpec.pointRateAmount,
      chipRateAmount: parsedSpec.chipRateAmount,
      gameFeeAmount: parsedSpec.gameFeeAmount,
      topPrizeFeeAmount: parsedSpec.topPrizeFeeAmount,
      displayOrder: existing.displayOrder,
      lockVersion: existing.lockVersion,
    });

    const updated = await this.freeRuleRepository.updateWithLock(
      authenticatedUser.userId,
      effectiveSpec,
      baseVersion,
      this.clock.now(),
    );
    const latest = await this.freeRuleRepository.findById(
      authenticatedUser.userId,
      freeRuleId,
    );
    if (latest === null) {
      throw new ApiError(404, 'FREE_RULE_NOT_FOUND', '指定されたフリー計算ルールが見つかりません。');
    }
    if (!updated) {
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'フリー計算ルールが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: latest.lockVersion,
          freeRule: latest,
        },
      );
    }
    return { freeRule: latest };
  }

  /**
   * 任意 baseVersion 突合・所有台帳最後の1件保護・ACTIVE フリー対局参照保護を経てフリー計算ルールを物理削除する（RULE-FREE-002）。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param freeRuleId 削除対象フリー計算ルール ID
   * @param baseVersion 任意の楽観ロックバージョン
   * @returns 削除確定結果
   */
  async deleteFreeRule(
    authenticatedUser: UserRecord,
    freeRuleId: string,
    baseVersion: number | null,
  ): Promise<FreeRuleDeletionOutcome> {
    const existing = await this.freeRuleRepository.findById(
      authenticatedUser.userId,
      freeRuleId,
    );
    if (existing === null) {
      throw new ApiError(404, 'FREE_RULE_NOT_FOUND', '指定されたフリー計算ルールが見つかりません。');
    }
    if (baseVersion !== null && existing.lockVersion !== baseVersion) {
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'フリー計算ルールが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: existing.lockVersion,
          freeRule: existing,
        },
      );
    }

    const totalCount = await this.freeRuleRepository.countByOwner(authenticatedUser.userId);
    if (totalCount <= 1) {
      throw new ApiError(
        409,
        'LAST_FREE_RULE_CANNOT_BE_DELETED',
        '最後の1件のフリー計算ルールは削除できません。',
      );
    }

    const referenced = await this.freeRuleRepository.isReferencedByActiveFreeSession(
      authenticatedUser.userId,
      freeRuleId,
    );
    if (referenced) {
      throw new ApiError(
        409,
        'FREE_RULE_IN_USE',
        '有効なフリー対局から参照されているフリー計算ルールは削除できません。',
      );
    }

    const deleted = await this.freeRuleRepository.deleteWithGuard(
      authenticatedUser.userId,
      freeRuleId,
      existing.lockVersion,
    );
    if (!deleted) {
      const latest = await this.freeRuleRepository.findById(
        authenticatedUser.userId,
        freeRuleId,
      );
      if (latest === null) {
        throw new ApiError(
          404,
          'FREE_RULE_NOT_FOUND',
          '指定されたフリー計算ルールが見つかりません。',
        );
      }
      if (latest.lockVersion !== existing.lockVersion) {
        throw new ApiError(
          409,
          'VERSION_CONFLICT',
          'フリー計算ルールが他の端末で更新されています。最新状態を確認してください。',
          {
            currentVersion: latest.lockVersion,
            freeRule: latest,
          },
        );
      }
      const afterTotalCount = await this.freeRuleRepository.countByOwner(authenticatedUser.userId);
      if (afterTotalCount <= 1) {
        throw new ApiError(
          409,
          'LAST_FREE_RULE_CANNOT_BE_DELETED',
          '最後の1件のフリー計算ルールは削除できません。',
        );
      }
      throw new ApiError(
        409,
        'FREE_RULE_IN_USE',
        '有効なフリー対局から参照されているフリー計算ルールは削除できません。',
      );
    }

    return {
      deleted: true,
      freeRuleId,
    };
  }
}
