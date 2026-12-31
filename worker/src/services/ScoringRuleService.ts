import { GameFormat } from '../../../src/domain/GameFormat.js';
import type { Clock } from '../clock/Clock.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { ScoringRuleRepository } from '../repositories/ScoringRuleRepository.js';
import type { UserRecord } from '../repositories/UserRepository.js';
import { type ScoringRuleItem, ScoringRuleSpec } from '../values/ScoringRuleSpec.js';

/**
 * DELETE /api/v1/rules/:scoringRuleId の応答データ構造。
 */
export interface ScoringRuleDeletionOutcome {
  readonly deleted: true;
  readonly scoringRuleId: string;
}

/**
 * 計算ルール台帳 CRUD（一覧・先頭配置登録・楽観ロック更新・最終1件および ACTIVE 対局参照保護付き削除）を担うプログラムクラス。
 */
export class ScoringRuleService {
  private readonly scoringRuleRepository: ScoringRuleRepository;
  private readonly clock: Clock;

  /**
   * 計算ルール台帳リポジトリと時計を保持するサービスを生成する。
   *
   * @param dependencies 依存リポジトリおよび時計
   */
  constructor(dependencies: {
    readonly scoringRuleRepository: ScoringRuleRepository;
    readonly clock: Clock;
  }) {
    this.scoringRuleRepository = dependencies.scoringRuleRepository;
    this.clock = dependencies.clock;
  }

  /**
   * ログイン本人が所有する計算ルール台帳一覧を表示順で返す。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns 計算ルール一覧
   */
  async listRules(
    authenticatedUser: UserRecord,
  ): Promise<{ readonly rules: readonly ScoringRuleItem[] }> {
    const rules = await this.scoringRuleRepository.listByOwner(authenticatedUser.userId);
    return { rules };
  }

  /**
   * 計算ルールを検証し、既存行の DISPLAY_ORDER を +1 したうえで先頭（DISPLAY_ORDER = 0）へ登録する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param body 入力 JsonRequestBody
   * @returns 作成された計算ルール
   */
  async createRule(
    authenticatedUser: UserRecord,
    body: JsonRequestBody,
  ): Promise<{ readonly rule: ScoringRuleItem }> {
    const scoringRuleId = body.optionalString('scoringRuleId') ?? crypto.randomUUID();
    const spec = new ScoringRuleSpec(body, {
      overrideRuleId: scoringRuleId,
      defaultIsPreset: false,
      displayOrder: 0,
      formatSource: 'apiRequired',
    });
    const rule = await this.scoringRuleRepository.createAtTop(
      authenticatedUser.userId,
      spec,
      this.clock.now(),
    );
    return { rule };
  }

  /**
   * M_SCORING_RULE.LOCK_VERSION 楽観ロックで計算ルールを更新する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param scoringRuleId 更新対象計算ルール ID
   * @param body 入力 JsonRequestBody（baseVersion 必須）
   * @returns 更新後計算ルール
   */
  async updateRule(
    authenticatedUser: UserRecord,
    scoringRuleId: string,
    body: JsonRequestBody,
  ): Promise<{ readonly rule: ScoringRuleItem }> {
    const baseVersion = body.requireInteger('baseVersion', 1);
    const requestedFormat = body.hasOwn('gameFormatType')
      ? body.requireGameFormat('gameFormatType')
      : null;

    const existing = await this.scoringRuleRepository.findById(
      authenticatedUser.userId,
      scoringRuleId,
    );
    if (existing === null) {
      throw new ApiError(404, 'RULE_NOT_FOUND', '指定された計算ルールが見つかりません。');
    }
    const existingFormat = GameFormat.of(existing.gameFormatType);
    if (requestedFormat !== null && !requestedFormat.equals(existingFormat)) {
      throw new ApiError(
        400,
        'GAME_FORMAT_CHANGE_FORBIDDEN',
        '既存計算ルールの対局形式は変更できません。',
      );
    }

    const parsedSpec = new ScoringRuleSpec(body, {
      overrideRuleId: scoringRuleId,
      defaultIsPreset: false,
      displayOrder: 0,
      formatSource: 'apiKeepExisting',
      existingGameFormat: existingFormat,
    });
    if (existing.lockVersion !== baseVersion) {
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        '計算ルールが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: existing.lockVersion,
          rule: existing,
        },
      );
    }
    if (parsedSpec.startScoreAmount !== existing.startScoreAmount) {
      const referencedWithHalfGames =
        await this.scoringRuleRepository.isReferencedByActiveSessionWithHalfGames(
          authenticatedUser.userId,
          scoringRuleId,
        );
      if (referencedWithHalfGames) {
        throw new ApiError(
          409,
          'RULE_START_SCORE_IN_USE',
          '半荘登録済みの有効対局から参照されている計算ルールの持ち点は変更できません。',
        );
      }
    }

    const effectiveSpec = new ScoringRuleSpec({
      scoringRuleId,
      ruleName: parsedSpec.ruleName,
      gameFormatType: existing.gameFormatType,
      isPreset: body.hasDefined('isPreset') ? parsedSpec.isPreset : existing.isPreset,
      startScoreAmount: parsedSpec.startScoreAmount,
      returnScoreAmount: parsedSpec.returnScoreAmount,
      uma1stTenth: parsedSpec.uma1stTenth,
      uma2ndTenth: parsedSpec.uma2ndTenth,
      uma3rdTenth: parsedSpec.uma3rdTenth,
      uma4thTenth: parsedSpec.uma4thTenth,
      roundingUnitAmount: parsedSpec.roundingUnitAmount,
      roundingMethodType: parsedSpec.roundingMethodType,
      tieRuleType: parsedSpec.tieRuleType,
      tobiEnabled: parsedSpec.tobiEnabled,
      tobiBonusTenth: parsedSpec.tobiBonusTenth,
      hakoshita: parsedSpec.hakoshita,
      yakitoriEnabled: parsedSpec.yakitoriEnabled,
      yakitoriPenaltyTenth: parsedSpec.yakitoriPenaltyTenth,
      yakitoriModeType: parsedSpec.yakitoriModeType,
      displayOrder: existing.displayOrder,
      lockVersion: existing.lockVersion,
    });

    const updated = await this.scoringRuleRepository.updateWithLock(
      authenticatedUser.userId,
      effectiveSpec,
      baseVersion,
      this.clock.now(),
    );
    const latest = await this.scoringRuleRepository.findById(
      authenticatedUser.userId,
      scoringRuleId,
    );
    if (latest === null) {
      throw new ApiError(404, 'RULE_NOT_FOUND', '指定された計算ルールが見つかりません。');
    }
    if (!updated) {
      if (latest.lockVersion !== baseVersion) {
        throw new ApiError(
          409,
          'VERSION_CONFLICT',
          '計算ルールが他の端末で更新されています。最新状態を確認してください。',
          {
            currentVersion: latest.lockVersion,
            rule: latest,
          },
        );
      }
      throw new ApiError(
        409,
        'RULE_START_SCORE_IN_USE',
        '半荘登録済みの有効対局から参照されている計算ルールの持ち点は変更できません。',
      );
    }
    return { rule: latest };
  }

  /**
   * 任意 baseVersion 突合・台帳最後の1件保護・本人参加/作成 ACTIVE 対局参照保護を経て計算ルールを物理削除する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param scoringRuleId 削除対象計算ルール ID
   * @param baseVersion 任意の楽観ロックバージョン
   * @returns 削除確定結果
   */
  async deleteRule(
    authenticatedUser: UserRecord,
    scoringRuleId: string,
    baseVersion: number | null,
  ): Promise<ScoringRuleDeletionOutcome> {
    const existing = await this.scoringRuleRepository.findById(
      authenticatedUser.userId,
      scoringRuleId,
    );
    if (existing === null) {
      throw new ApiError(404, 'RULE_NOT_FOUND', '指定された計算ルールが見つかりません。');
    }
    if (baseVersion !== null && existing.lockVersion !== baseVersion) {
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        '計算ルールが他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: existing.lockVersion,
          rule: existing,
        },
      );
    }

    const formatCount = await this.scoringRuleRepository.countByOwnerAndFormat(
      authenticatedUser.userId,
      existing.gameFormatType,
    );
    if (formatCount <= 1) {
      throw new ApiError(
        409,
        'LAST_RULE_CANNOT_BE_DELETED',
        '各対局形式の最後の1件の計算ルールは削除できません。',
      );
    }

    const referenced = await this.scoringRuleRepository.isReferencedByActiveSession(
      authenticatedUser.userId,
      scoringRuleId,
    );
    if (referenced) {
      throw new ApiError(
        409,
        'RULE_IN_USE',
        '有効な対局から参照されている計算ルールは削除できません。',
      );
    }

    const deleted = await this.scoringRuleRepository.deleteWithGuard(
      authenticatedUser.userId,
      scoringRuleId,
      existing.lockVersion,
    );
    if (!deleted) {
      const latest = await this.scoringRuleRepository.findById(
        authenticatedUser.userId,
        scoringRuleId,
      );
      if (latest === null) {
        throw new ApiError(404, 'RULE_NOT_FOUND', '指定された計算ルールが見つかりません。');
      }
      if (latest.lockVersion !== existing.lockVersion) {
        throw new ApiError(
          409,
          'VERSION_CONFLICT',
          '計算ルールが他の端末で更新されています。最新状態を確認してください。',
          {
            currentVersion: latest.lockVersion,
            rule: latest,
          },
        );
      }
      const afterFormatCount = await this.scoringRuleRepository.countByOwnerAndFormat(
        authenticatedUser.userId,
        latest.gameFormatType,
      );
      if (afterFormatCount <= 1) {
        throw new ApiError(
          409,
          'LAST_RULE_CANNOT_BE_DELETED',
          '各対局形式の最後の1件の計算ルールは削除できません。',
        );
      }
      throw new ApiError(
        409,
        'RULE_IN_USE',
        '有効な対局から参照されている計算ルールは削除できません。',
      );
    }

    return {
      deleted: true,
      scoringRuleId,
    };
  }
}
