import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { RuleAdjustmentSpec } from './RuleAdjustmentSpec.js';
import { TenthPoint } from './TenthPoint.js';

const ALLOWED_ROUNDING_UNITS = new Set([100, 500, 1000, 5000, 10000]);
const ALLOWED_ROUNDING_METHODS = new Set(['none', 'goshya', 'round', 'floor', 'ceil']);
const ALLOWED_TIE_RULES = new Set(['split', 'seat']);
const ALLOWED_YAKITORI_MODES = new Set(['top', 'split']);

/**
 * 計算ルール仕様（4人麻雀）の検証・対局別調整適用・D1 永続化 SQL 生成を担う物クラス。
 */
export class ScoringRuleSpec {
  readonly scoringRuleId: string;
  readonly ruleName: string;
  readonly isPreset: boolean;
  readonly startScoreAmount: number;
  readonly returnScoreAmount: number;
  readonly uma1stTenth: number;
  readonly uma2ndTenth: number;
  readonly uma3rdTenth: number;
  readonly uma4thTenth: number;
  readonly roundingUnitAmount: number;
  readonly roundingMethodType: 'none' | 'goshya' | 'round' | 'floor' | 'ceil';
  readonly tieRuleType: 'split' | 'seat';
  readonly tobiEnabled: boolean;
  readonly tobiBonusTenth: number;
  readonly hakoshita: boolean;
  readonly yakitoriEnabled: boolean;
  readonly yakitoriPenaltyTenth: number;
  readonly yakitoriModeType: 'top' | 'split';
  readonly displayOrder: number;

  /**
   * JsonRequestBody または既存値から計算ルール仕様を検証して生成する。
   *
   * @param source 入力 JsonRequestBody または検証済み属性セット
   * @param displayOrder 表示順（JsonRequestBody 指定時に使用）
   */
  constructor(
    source:
      | JsonRequestBody
      | {
          readonly scoringRuleId: string;
          readonly ruleName: string;
          readonly isPreset: boolean;
          readonly startScoreAmount: number;
          readonly returnScoreAmount: number;
          readonly uma1stTenth: number;
          readonly uma2ndTenth: number;
          readonly uma3rdTenth: number;
          readonly uma4thTenth: number;
          readonly roundingUnitAmount: number;
          readonly roundingMethodType: 'none' | 'goshya' | 'round' | 'floor' | 'ceil';
          readonly tieRuleType: 'split' | 'seat';
          readonly tobiEnabled: boolean;
          readonly tobiBonusTenth: number;
          readonly hakoshita: boolean;
          readonly yakitoriEnabled: boolean;
          readonly yakitoriPenaltyTenth: number;
          readonly yakitoriModeType: 'top' | 'split';
          readonly displayOrder: number;
        },
    displayOrder: number = 0,
  ) {
    if ('requireString' in source) {
      const ruleId = source.requireString('id');
      const ruleName = source.requireString('name');
      const isPreset = source.requireBoolean('isPreset');
      const startPoints = source.requireInteger('startPoints');
      const returnPoints = source.requireInteger('returnPoints');
      if (startPoints <= 0 || startPoints % 1000 !== 0) {
        throw new ApiError(400, 'INVALID_RULES', '持ち点は 1000 点単位の正の整数で指定してください。');
      }
      if (returnPoints < startPoints || returnPoints % 1000 !== 0) {
        throw new ApiError(
          400,
          'INVALID_RULES',
          '返し点は持ち点以上の 1000 点単位の整数で指定してください。',
        );
      }
      const umaTuple = source.requireNumberTuple('uma', 4);
      const u1 = new TenthPoint(umaTuple[0]!, 'ウマ1位').toTenthInteger();
      const u2 = new TenthPoint(umaTuple[1]!, 'ウマ2位').toTenthInteger();
      const u3 = new TenthPoint(umaTuple[2]!, 'ウマ3位').toTenthInteger();
      const u4 = new TenthPoint(umaTuple[3]!, 'ウマ4位').toTenthInteger();
      if (!(u1 >= u2 && u2 >= u3 && u3 >= u4) || u1 + u2 + u3 + u4 !== 0) {
        throw new ApiError(
          400,
          'INVALID_RULES',
          'ウマは1位>=2位>=3位>=4位かつ4順位合計が0である必要があります。',
        );
      }
      const roundingUnit = source.requireInteger('roundingUnit');
      const roundingMethod = source.requireString('roundingMethod');
      if (!ALLOWED_ROUNDING_UNITS.has(roundingUnit)) {
        throw new ApiError(400, 'INVALID_RULES', '端数対象位が不正です。');
      }
      if (!ALLOWED_ROUNDING_METHODS.has(roundingMethod)) {
        throw new ApiError(400, 'INVALID_RULES', '端数丸め方式が不正です。');
      }
      if (
        (roundingUnit === 100 && roundingMethod !== 'none') ||
        (roundingUnit !== 100 && roundingMethod === 'none')
      ) {
        throw new ApiError(400, 'INVALID_RULES', '端数対象位と端数丸め方式の組み合わせが不正です。');
      }
      const tieRule = source.requireString('tieRule');
      if (!ALLOWED_TIE_RULES.has(tieRule)) {
        throw new ApiError(400, 'INVALID_RULES', '同点処理方式が不正です。');
      }
      const tobiEnabled = source.requireBoolean('tobiEnabled');
      const tobiBonusTenth = new TenthPoint(
        source.requireNumber('tobiBonus'),
        'トビ賞',
      ).toTenthInteger();
      const hakoshita = source.requireBoolean('hakoshita');
      const yakitoriEnabled = source.requireBoolean('yakitoriEnabled');
      const yakitoriPenaltyTenth = new TenthPoint(
        source.requireNumber('yakitoriPenalty'),
        '焼き鳥ペナルティ',
      ).toTenthInteger();
      if (tobiBonusTenth < 0 || yakitoriPenaltyTenth < 0) {
        throw new ApiError(
          400,
          'INVALID_RULES',
          'トビ賞および焼き鳥ペナルティは 0 以上で指定してください。',
        );
      }
      const yakitoriMode = source.requireString('yakitoriMode');
      if (!ALLOWED_YAKITORI_MODES.has(yakitoriMode)) {
        throw new ApiError(400, 'INVALID_RULES', '焼き鳥分配方式が不正です。');
      }

      this.scoringRuleId = ruleId;
      this.ruleName = ruleName;
      this.isPreset = isPreset;
      this.startScoreAmount = startPoints;
      this.returnScoreAmount = returnPoints;
      this.uma1stTenth = u1;
      this.uma2ndTenth = u2;
      this.uma3rdTenth = u3;
      this.uma4thTenth = u4;
      this.roundingUnitAmount = roundingUnit;
      this.roundingMethodType = roundingMethod as ScoringRuleSpec['roundingMethodType'];
      this.tieRuleType = tieRule as ScoringRuleSpec['tieRuleType'];
      this.tobiEnabled = tobiEnabled;
      this.tobiBonusTenth = tobiBonusTenth;
      this.hakoshita = hakoshita;
      this.yakitoriEnabled = yakitoriEnabled;
      this.yakitoriPenaltyTenth = yakitoriPenaltyTenth;
      this.yakitoriModeType = yakitoriMode as ScoringRuleSpec['yakitoriModeType'];
      this.displayOrder = displayOrder;
      return;
    }

    this.scoringRuleId = source.scoringRuleId;
    this.ruleName = source.ruleName;
    this.isPreset = source.isPreset;
    this.startScoreAmount = source.startScoreAmount;
    this.returnScoreAmount = source.returnScoreAmount;
    this.uma1stTenth = source.uma1stTenth;
    this.uma2ndTenth = source.uma2ndTenth;
    this.uma3rdTenth = source.uma3rdTenth;
    this.uma4thTenth = source.uma4thTenth;
    this.roundingUnitAmount = source.roundingUnitAmount;
    this.roundingMethodType = source.roundingMethodType;
    this.tieRuleType = source.tieRuleType;
    this.tobiEnabled = source.tobiEnabled;
    this.tobiBonusTenth = source.tobiBonusTenth;
    this.hakoshita = source.hakoshita;
    this.yakitoriEnabled = source.yakitoriEnabled;
    this.yakitoriPenaltyTenth = source.yakitoriPenaltyTenth;
    this.yakitoriModeType = source.yakitoriModeType;
    this.displayOrder = source.displayOrder;
  }

  /**
   * 対局別ルール調整を上書き適用した実効計算ルール仕様を返す。
   *
   * @param adjustment 対局別ルール調整
   * @returns 実効計算ルール仕様
   */
  applyAdjustment(adjustment: RuleAdjustmentSpec): ScoringRuleSpec {
    return new ScoringRuleSpec({
      scoringRuleId: this.scoringRuleId,
      ruleName: this.ruleName,
      isPreset: this.isPreset,
      startScoreAmount: this.startScoreAmount,
      returnScoreAmount: this.returnScoreAmount,
      uma1stTenth: this.uma1stTenth,
      uma2ndTenth: this.uma2ndTenth,
      uma3rdTenth: this.uma3rdTenth,
      uma4thTenth: this.uma4thTenth,
      roundingUnitAmount: adjustment.roundingUnitAmount ?? this.roundingUnitAmount,
      roundingMethodType: adjustment.roundingMethodType ?? this.roundingMethodType,
      tieRuleType: adjustment.tieRuleType ?? this.tieRuleType,
      tobiEnabled: adjustment.tobiEnabled ?? this.tobiEnabled,
      tobiBonusTenth: adjustment.tobiBonusTenth ?? this.tobiBonusTenth,
      hakoshita: adjustment.hakoshita ?? this.hakoshita,
      yakitoriEnabled: adjustment.yakitoriEnabled ?? this.yakitoriEnabled,
      yakitoriPenaltyTenth: adjustment.yakitoriPenaltyTenth ?? this.yakitoriPenaltyTenth,
      yakitoriModeType: adjustment.yakitoriModeType ?? this.yakitoriModeType,
      displayOrder: this.displayOrder,
    });
  }

  /**
   * M_SCORING_RULE 登録用の SQL ステートメントを生成して返す。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param nowIso 監査日時文字列
   * @returns INSERT ステートメント
   */
  toInsertStatement(ownerUserId: string, nowIso: string): SqlStatementInput {
    return {
      sql: `INSERT INTO M_SCORING_RULE (
              OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG,
              START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT,
              UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH,
              ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE,
              TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG,
              YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE,
              DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
            ) VALUES (?, ?, ?, 'FOUR_PLAYER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      bindings: [
        ownerUserId,
        this.scoringRuleId,
        this.ruleName,
        this.isPreset ? 1 : 0,
        this.startScoreAmount,
        this.returnScoreAmount,
        this.uma1stTenth,
        this.uma2ndTenth,
        this.uma3rdTenth,
        this.uma4thTenth,
        this.roundingUnitAmount,
        this.roundingMethodType,
        this.tieRuleType,
        this.tobiEnabled ? 1 : 0,
        this.tobiBonusTenth,
        this.hakoshita ? 1 : 0,
        this.yakitoriEnabled ? 1 : 0,
        this.yakitoriPenaltyTenth,
        this.yakitoriModeType,
        this.displayOrder,
        nowIso,
        nowIso,
      ],
    };
  }
}
