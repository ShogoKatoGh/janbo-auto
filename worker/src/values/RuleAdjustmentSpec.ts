import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import { TenthPoint } from './TenthPoint.js';

const ALLOWED_ROUNDING_UNITS = new Set([100, 500, 1000, 5000, 10000]);
const ALLOWED_ROUNDING_METHODS = new Set(['none', 'goshya', 'round', 'floor', 'ceil']);
const ALLOWED_TIE_RULES = new Set(['split', 'seat']);
const ALLOWED_YAKITORI_MODES = new Set(['top', 'split']);
const ALLOWED_ADJUSTMENT_KEYS = new Set([
  'roundingUnit',
  'roundingMethod',
  'tieRule',
  'tobiEnabled',
  'tobiBonus',
  'hakoshita',
  'yakitoriEnabled',
  'yakitoriPenalty',
  'yakitoriMode',
]);

/**
 * 対局別計算ルール調整（RULE-00100-001 の4群9項目）を検証・保持する不変小粒クラス。
 */
export class RuleAdjustmentSpec {
  readonly roundingUnitAmount: number | undefined;
  readonly roundingMethodType: 'none' | 'goshya' | 'round' | 'floor' | 'ceil' | undefined;
  readonly tieRuleType: 'split' | 'seat' | undefined;
  readonly tobiEnabled: boolean | undefined;
  readonly tobiBonusTenth: number | undefined;
  readonly hakoshita: boolean | undefined;
  readonly yakitoriEnabled: boolean | undefined;
  readonly yakitoriPenaltyTenth: number | undefined;
  readonly yakitoriModeType: 'top' | 'split' | undefined;

  /**
   * 対局別ルール調整の JsonRequestBody を全業務制約に基づき検証して生成する。
   *
   * @param body 調整オブジェクト
   */
  constructor(body: JsonRequestBody) {
    const keys = body.keys();
    if (keys.length === 0) {
      throw new ApiError(400, 'INVALID_RULE_ADJUSTMENT', '対局別ルール調整が空です。');
    }
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      if (!ALLOWED_ADJUSTMENT_KEYS.has(key)) {
        throw new ApiError(
          400,
          'INVALID_RULE_ADJUSTMENT',
          `対局別ルール調整で許可されていない項目です: ${key}`,
        );
      }
    }

    const hasUnit = body.hasDefined('roundingUnit');
    const hasMethod = body.hasDefined('roundingMethod');
    if (hasUnit !== hasMethod) {
      throw new ApiError(
        400,
        'INVALID_RULE_ADJUSTMENT',
        '端数対象位と端数丸め方式は両方まとめて指定してください。',
      );
    }
    if (hasUnit && hasMethod) {
      const unit = body.requireInteger('roundingUnit');
      const method = body.requireString('roundingMethod');
      if (!ALLOWED_ROUNDING_UNITS.has(unit)) {
        throw new ApiError(400, 'INVALID_RULE_ADJUSTMENT', '調整後の端数対象位が不正です。');
      }
      if (!ALLOWED_ROUNDING_METHODS.has(method)) {
        throw new ApiError(400, 'INVALID_RULE_ADJUSTMENT', '調整後の端数丸め方式が不正です。');
      }
      if ((unit === 100 && method !== 'none') || (unit !== 100 && method === 'none')) {
        throw new ApiError(
          400,
          'INVALID_RULE_ADJUSTMENT',
          '調整後の端数対象位と丸め方式の組み合わせが不正です。',
        );
      }
      this.roundingUnitAmount = unit;
      this.roundingMethodType = method as RuleAdjustmentSpec['roundingMethodType'];
    }

    if (body.hasDefined('tieRule')) {
      const tieRule = body.requireString('tieRule');
      if (!ALLOWED_TIE_RULES.has(tieRule)) {
        throw new ApiError(400, 'INVALID_RULE_ADJUSTMENT', '調整後の同点処理方式が不正です。');
      }
      this.tieRuleType = tieRule as 'split' | 'seat';
    }

    if (body.hasDefined('tobiEnabled')) {
      this.tobiEnabled = body.requireBoolean('tobiEnabled');
    }
    if (body.hasDefined('tobiBonus')) {
      const bonus = new TenthPoint(body.requireNumber('tobiBonus'), '調整後トビ賞').toTenthInteger();
      if (bonus < 0) {
        throw new ApiError(400, 'INVALID_RULE_ADJUSTMENT', '調整後のトビ賞は 0 以上で指定してください。');
      }
      this.tobiBonusTenth = bonus;
    }
    if (body.hasDefined('hakoshita')) {
      this.hakoshita = body.requireBoolean('hakoshita');
    }

    if (body.hasDefined('yakitoriEnabled')) {
      this.yakitoriEnabled = body.requireBoolean('yakitoriEnabled');
    }
    if (body.hasDefined('yakitoriPenalty')) {
      const penalty = new TenthPoint(
        body.requireNumber('yakitoriPenalty'),
        '調整後焼き鳥ペナルティ',
      ).toTenthInteger();
      if (penalty < 0) {
        throw new ApiError(
          400,
          'INVALID_RULE_ADJUSTMENT',
          '調整後の焼き鳥ペナルティは 0 以上で指定してください。',
        );
      }
      this.yakitoriPenaltyTenth = penalty;
    }
    if (body.hasDefined('yakitoriMode')) {
      const mode = body.requireString('yakitoriMode');
      if (!ALLOWED_YAKITORI_MODES.has(mode)) {
        throw new ApiError(400, 'INVALID_RULE_ADJUSTMENT', '調整後の焼き鳥分配方式が不正です。');
      }
      this.yakitoriModeType = mode as 'top' | 'split';
    }
  }
}
