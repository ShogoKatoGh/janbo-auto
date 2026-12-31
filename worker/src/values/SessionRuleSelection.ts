import type { GameFormat } from '../../../src/domain/GameFormat.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import { RuleAdjustmentSpec } from './RuleAdjustmentSpec.js';
import { ScoringRuleSpec } from './ScoringRuleSpec.js';

/**
 * 既存対局の凍結ルールを引き継ぐ際の参照コンテキスト（UPDATE_SETTINGS 用）。
 */
export interface CurrentSessionRuleFallback {
  readonly inputModeType: 'raw' | 'point';
  readonly scoringRuleId: string | null;
  readonly appliedRuleSpec: ScoringRuleSpec | null;
}

/**
 * 対局作成・設定更新における計算ルール選択・検証・形式一致照合・対局別調整適用を1箇所へ集約する結果クラス。
 */
export class SessionRuleSelection {
  readonly inputModeType: 'raw' | 'point';
  readonly scoringRuleId: string | null;
  readonly inlineBaseRule: ScoringRuleSpec | null;
  readonly ruleAdjustment: RuleAdjustmentSpec | null;
  private readonly hasScoringRuleIdField: boolean;

  /**
   * リクエストボディと入力方式から計算ルール指定・インライン baseRule・対局別ルール調整の整合を検証して生成する。
   * baseRule 内の gameFormatType は暗黙補完せず必須検証する。
   *
   * @param body 入力 JsonRequestBody
   * @param inputModeType 確定した入力方式（raw / point）
   * @param allowOmitRuleInRaw UPDATE_SETTINGS で既存ルール維持（未指定）を許容する場合 true
   */
  constructor(
    body: JsonRequestBody,
    inputModeType: 'raw' | 'point',
    allowOmitRuleInRaw: boolean,
  ) {
    this.inputModeType = inputModeType;
    this.hasScoringRuleIdField = body.hasDefined('scoringRuleId');

    if (inputModeType === 'point') {
      if (body.hasNonNull('scoringRuleId') || body.hasNonNull('baseRule')) {
        throw new ApiError(
          400,
          'INVALID_RULES',
          'ポイント入力対局に計算ルール ID または baseRule は指定できません。',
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
      this.inlineBaseRule = null;
      this.ruleAdjustment = null;
      return;
    }

    const scoringRuleId = body.optionalString('scoringRuleId');
    const baseRuleBody = body.optionalObject('baseRule');
    const inlineBaseRule =
      baseRuleBody === null
        ? null
        : new ScoringRuleSpec(baseRuleBody, {
            overrideRuleId: scoringRuleId ?? '__inline__',
            defaultIsPreset: false,
            displayOrder: 0,
            formatSource: 'apiRequired',
          });

    if (!allowOmitRuleInRaw && scoringRuleId === null && inlineBaseRule === null) {
      throw new ApiError(
        400,
        'INVALID_RULES',
        '素点入力対局では計算ルール ID または baseRule を指定してください。',
      );
    }
    if (allowOmitRuleInRaw && this.hasScoringRuleIdField && scoringRuleId === null && inlineBaseRule === null) {
      throw new ApiError(
        400,
        'INVALID_RULES',
        '素点入力対局では計算ルール ID または baseRule を指定してください。',
      );
    }

    const adjBody = body.optionalObject('ruleAdjustment');
    this.scoringRuleId = scoringRuleId;
    this.inlineBaseRule = inlineBaseRule;
    this.ruleAdjustment = adjBody === null ? null : new RuleAdjustmentSpec(adjBody);
  }

  /**
   * 本人所有の M_SCORING_RULE からの参照取得が必要かを判定する。
   *
   * @returns M_SCORING_RULE 参照が必要な場合 true
   */
  needsOwnedRuleLookup(): boolean {
    return (
      this.inputModeType === 'raw' &&
      this.inlineBaseRule === null &&
      this.scoringRuleId !== null
    );
  }

  /**
   * 対象対局の対局形式に一致する凍結適用ルール（ruleAdjustment 適用済み）および参照ルール ID を確定して返す。
   * point 時は双方 null を返し、raw 時は対局形式との不一致を 400 RULE_GAME_FORMAT_MISMATCH で拒否する。
   *
   * @param targetFormat 対象対局の確定対局形式区分
   * @param ownedRuleSpec 本人所有の M_SCORING_RULE から取得した計算ルール仕様（不要または不在時は null）
   * @param currentFallback UPDATE_SETTINGS 時の既存凍結ルール参照（新規作成時は省略）
   * @returns 解決済みルール ID および凍結適用ルール仕様
   */
  resolveAppliedRule(
    targetFormat: GameFormat,
    ownedRuleSpec: ScoringRuleSpec | null,
    currentFallback?: CurrentSessionRuleFallback,
  ): {
    readonly scoringRuleId: string | null;
    readonly appliedRuleSpec: ScoringRuleSpec | null;
  } {
    if (this.inputModeType === 'point') {
      return {
        scoringRuleId: null,
        appliedRuleSpec: null,
      };
    }

    let resolvedRuleId = this.scoringRuleId;
    let baseSpec: ScoringRuleSpec | null = null;

    if (this.inlineBaseRule !== null) {
      baseSpec = this.inlineBaseRule;
    } else if (this.scoringRuleId !== null) {
      if (ownedRuleSpec !== null) {
        baseSpec = ownedRuleSpec;
      } else if (
        currentFallback !== undefined &&
        currentFallback.inputModeType === 'raw' &&
        currentFallback.scoringRuleId === this.scoringRuleId &&
        currentFallback.appliedRuleSpec !== null
      ) {
        baseSpec = currentFallback.appliedRuleSpec;
      } else {
        throw new ApiError(
          400,
          'RULE_NOT_FOUND',
          `指定された計算ルールが台帳に存在しません: ${this.scoringRuleId}`,
        );
      }
    } else if (
      currentFallback !== undefined &&
      currentFallback.inputModeType === 'raw' &&
      currentFallback.appliedRuleSpec !== null
    ) {
      resolvedRuleId = currentFallback.scoringRuleId;
      baseSpec = currentFallback.appliedRuleSpec;
    } else {
      throw new ApiError(
        400,
        'INVALID_RULES',
        '素点入力へ変更する場合は計算ルール ID または baseRule を指定してください。',
      );
    }

    if (!baseSpec.gameFormat.equals(targetFormat)) {
      throw new ApiError(
        400,
        'RULE_GAME_FORMAT_MISMATCH',
        '計算ルールの対局形式が対局セッションの対局形式と一致しません。',
      );
    }

    return {
      scoringRuleId: resolvedRuleId,
      appliedRuleSpec:
        this.ruleAdjustment === null
          ? baseSpec
          : baseSpec.applyAdjustment(this.ruleAdjustment),
    };
  }
}
