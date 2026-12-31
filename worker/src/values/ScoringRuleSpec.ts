import type { GameFormat, GameFormatCode } from '../../../src/domain/GameFormat.js';
import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import { GameFormatType } from './GameFormatType.js';
import type { AppliedRuleItem } from './GameSessionSnapshot.js';
import type { RuleAdjustmentSpec } from './RuleAdjustmentSpec.js';
import { TenthPoint } from './TenthPoint.js';

const ALLOWED_ROUNDING_UNITS = new Set([100, 500, 1000, 5000, 10000]);
const ALLOWED_ROUNDING_METHODS = new Set(['none', 'goshya', 'round', 'floor', 'ceil']);
const ALLOWED_TIE_RULES = new Set(['split', 'seat']);
const ALLOWED_YAKITORI_MODES = new Set(['top', 'split']);

/**
 * M_SCORING_RULE テーブルのクエリ結果行構造。
 */
export interface RawScoringRuleRow {
  readonly SCORING_RULE_ID: string;
  readonly RULE_NAME: string;
  readonly GAME_FORMAT_TYPE: string;
  readonly PRESET_FLG: number;
  readonly START_SCORE_AMOUNT: number;
  readonly RETURN_SCORE_AMOUNT: number;
  readonly UMA_1ST_TENTH: number;
  readonly UMA_2ND_TENTH: number;
  readonly UMA_3RD_TENTH: number;
  readonly UMA_4TH_TENTH: number | null;
  readonly ROUNDING_UNIT_AMOUNT: number;
  readonly ROUNDING_METHOD_TYPE: string;
  readonly TIE_RULE_TYPE: string;
  readonly TOBI_ENABLED_FLG: number;
  readonly TOBI_BONUS_TENTH: number;
  readonly HAKOSHITA_FLG: number;
  readonly YAKITORI_ENABLED_FLG: number;
  readonly YAKITORI_PENALTY_TENTH: number;
  readonly YAKITORI_MODE_TYPE: string;
  readonly DISPLAY_ORDER: number;
  readonly LOCK_VERSION: number;
}

/**
 * 計算ルール台帳 API および bootstrap 応答共通の計算ルール1件レコード構造。
 */
export interface ScoringRuleItem {
  readonly scoringRuleId: string;
  readonly ruleName: string;
  readonly gameFormatType: GameFormatCode;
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
 * JsonRequestBody から ScoringRuleSpec を構築する際の対局形式解決契約。
 * - `apiRequired`: クラウド REST API 新規作成・baseRule 用（`gameFormatType` 必須）
 * - `apiKeepExisting`: クラウド REST API 更新用（`gameFormatType` 省略時は既存形式維持）
 * - `uploadCompatible`: 初回ローカルアップロード用（ローカル項目 `gameFormat`、キー不在時のみ `FOUR_PLAYER` 互換）
 */
export type ScoringRuleFormatSource = 'apiRequired' | 'apiKeepExisting' | 'uploadCompatible';

/**
 * JsonRequestBody から ScoringRuleSpec を構築する際の追加指定オプション。
 */
export interface ScoringRuleParseOptions {
  readonly displayOrder?: number;
  readonly overrideRuleId?: string;
  readonly defaultIsPreset?: boolean;
  readonly formatSource: ScoringRuleFormatSource;
  readonly existingGameFormat?: GameFormat;
}

/**
 * ScoringRuleSpec を検証済み属性セットから構築する際の入力構造。
 */
export interface ScoringRuleAttributes {
  readonly scoringRuleId: string;
  readonly ruleName: string;
  readonly gameFormatType: GameFormatCode;
  readonly isPreset: boolean;
  readonly startScoreAmount: number;
  readonly returnScoreAmount: number;
  readonly uma1stTenth: number;
  readonly uma2ndTenth: number;
  readonly uma3rdTenth: number;
  readonly uma4thTenth: number | null;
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
  readonly lockVersion?: number;
}

/**
 * 計算ルール仕様（4人麻雀セット・3人麻雀セット）の検証・対局別調整適用・応答変換・D1 永続化 SQL 生成を担う物クラス。
 */
export class ScoringRuleSpec {
  readonly scoringRuleId: string;
  readonly ruleName: string;
  readonly gameFormat: GameFormat;
  readonly gameFormatType: GameFormatCode;
  readonly isPreset: boolean;
  readonly startScoreAmount: number;
  readonly returnScoreAmount: number;
  readonly uma1stTenth: number;
  readonly uma2ndTenth: number;
  readonly uma3rdTenth: number;
  readonly uma4thTenth: number | null;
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
  readonly lockVersion: number;

  /**
   * JsonRequestBody から計算ルール仕様を生成する（対局形式解決契約 options をコンパイル時必須とする）。
   *
   * @param source 入力 JsonRequestBody
   * @param options 対局形式解決契約およびパースオプション
   */
  constructor(source: JsonRequestBody, options: ScoringRuleParseOptions);
  /**
   * D1 クエリ結果行から計算ルール仕様を生成する。
   *
   * @param source D1 クエリ結果行
   */
  constructor(source: RawScoringRuleRow);
  /**
   * 検証済み属性セットから計算ルール仕様を生成する。
   *
   * @param source 検証済み属性セット
   */
  constructor(source: ScoringRuleAttributes);
  constructor(
    source: JsonRequestBody | RawScoringRuleRow | ScoringRuleAttributes,
    options?: ScoringRuleParseOptions,
  ) {
    if ('requireString' in source) {
      if (options === undefined) {
        throw new ApiError(500, 'INTERNAL_SERVER_ERROR', 'ScoringRuleParseOptions が指定されていません。');
      }
      const ruleId =
        options.overrideRuleId !== undefined ? options.overrideRuleId : source.requireString('id');
      const ruleName = source.requireString('name');
      let gameFormat: GameFormat;
      if (options.formatSource === 'apiRequired') {
        gameFormat = source.requireGameFormat('gameFormatType');
      } else if (options.formatSource === 'apiKeepExisting') {
        if (source.hasOwn('gameFormatType')) {
          gameFormat = source.requireGameFormat('gameFormatType');
        } else if (options.existingGameFormat !== undefined) {
          gameFormat = options.existingGameFormat;
        } else {
          throw new ApiError(500, 'INTERNAL_SERVER_ERROR', '既存計算ルールの対局形式が未指定です。');
        }
      } else {
        if (source.hasOwn('gameFormatType')) {
          throw new ApiError(
            400,
            'UNSUPPORTED_GAME_FORMAT',
            '初回アップロードの計算ルールでは gameFormatType ではなく gameFormat を指定してください。',
            { field: 'gameFormatType' },
          );
        }
        gameFormat = source.resolveCompatibleGameFormat('gameFormat');
      }
      const isPreset =
        options.defaultIsPreset !== undefined
          ? source.optionalBoolean('isPreset', options.defaultIsPreset)
          : source.requireBoolean('isPreset');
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
      const rawUma = source.requireRawArray('uma', 4);
      const rankCount = gameFormat.tableSize();
      const umaTenths: number[] = [];
      for (let idx = 0; idx < rankCount; idx += 1) {
        const rawVal = rawUma[idx];
        if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) {
          throw new ApiError(
            400,
            'INVALID_RULES',
            `ウマ${idx + 1}位は有限数値で指定してください。`,
          );
        }
        umaTenths.push(new TenthPoint(rawVal, `ウマ${idx + 1}位`).toTenthInteger());
      }
      let u4: number | null;
      if (gameFormat.isThreePlayer()) {
        if (rawUma[3] !== null) {
          throw new ApiError(
            400,
            'INVALID_RULES',
            '3人用計算ルールの4位ウマは null である必要があります。',
          );
        }
        u4 = null;
      } else {
        u4 = umaTenths[3]!;
      }
      const u1 = umaTenths[0]!;
      const u2 = umaTenths[1]!;
      const u3 = umaTenths[2]!;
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
      this.gameFormat = gameFormat;
      this.gameFormatType = gameFormat.code();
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
      this.displayOrder = options.displayOrder ?? 0;
      this.lockVersion = 1;
      this.assertUmaInvariant();
      return;
    }

    if ('SCORING_RULE_ID' in source) {
      const gameFormat = new GameFormatType(source.GAME_FORMAT_TYPE).toDomainFormat();
      this.scoringRuleId = source.SCORING_RULE_ID;
      this.ruleName = source.RULE_NAME;
      this.gameFormat = gameFormat;
      this.gameFormatType = gameFormat.code();
      this.isPreset = source.PRESET_FLG === 1;
      this.startScoreAmount = source.START_SCORE_AMOUNT;
      this.returnScoreAmount = source.RETURN_SCORE_AMOUNT;
      this.uma1stTenth = source.UMA_1ST_TENTH;
      this.uma2ndTenth = source.UMA_2ND_TENTH;
      this.uma3rdTenth = source.UMA_3RD_TENTH;
      this.uma4thTenth = source.UMA_4TH_TENTH;
      this.roundingUnitAmount = source.ROUNDING_UNIT_AMOUNT;
      this.roundingMethodType = source.ROUNDING_METHOD_TYPE as ScoringRuleSpec['roundingMethodType'];
      this.tieRuleType = source.TIE_RULE_TYPE as ScoringRuleSpec['tieRuleType'];
      this.tobiEnabled = source.TOBI_ENABLED_FLG === 1;
      this.tobiBonusTenth = source.TOBI_BONUS_TENTH;
      this.hakoshita = source.HAKOSHITA_FLG === 1;
      this.yakitoriEnabled = source.YAKITORI_ENABLED_FLG === 1;
      this.yakitoriPenaltyTenth = source.YAKITORI_PENALTY_TENTH;
      this.yakitoriModeType = source.YAKITORI_MODE_TYPE as ScoringRuleSpec['yakitoriModeType'];
      this.displayOrder = source.DISPLAY_ORDER;
      this.lockVersion = source.LOCK_VERSION;
      this.assertUmaInvariant();
      return;
    }

    const gameFormat = new GameFormatType(source.gameFormatType).toDomainFormat();
    this.scoringRuleId = source.scoringRuleId;
    this.ruleName = source.ruleName;
    this.gameFormat = gameFormat;
    this.gameFormatType = gameFormat.code();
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
    this.lockVersion = source.lockVersion ?? 1;
    this.assertUmaInvariant();
  }

  /**
   * 保持する対局形式区分とウマ4列（4人用は4順位降順合計0・4位必須、3人用は3順位降順合計0・4位 null）の整合を検証する。
   */
  assertUmaInvariant(): void {
    if (this.gameFormat.isThreePlayer()) {
      if (this.uma4thTenth !== null) {
        throw new ApiError(
          400,
          'INVALID_RULES',
          '3人用計算ルールの4位ウマは null である必要があります。',
        );
      }
      if (
        !(this.uma1stTenth >= this.uma2ndTenth && this.uma2ndTenth >= this.uma3rdTenth) ||
        this.uma1stTenth + this.uma2ndTenth + this.uma3rdTenth !== 0
      ) {
        throw new ApiError(
          400,
          'INVALID_RULES',
          'ウマは1位>=2位>=3位かつ3順位合計が0である必要があります。',
        );
      }
      return;
    }

    if (this.uma4thTenth === null) {
      throw new ApiError(
        400,
        'INVALID_RULES',
        '4人用計算ルールの4位ウマは必須です。',
      );
    }
    if (
      !(
        this.uma1stTenth >= this.uma2ndTenth &&
        this.uma2ndTenth >= this.uma3rdTenth &&
        this.uma3rdTenth >= this.uma4thTenth
      ) ||
      this.uma1stTenth + this.uma2ndTenth + this.uma3rdTenth + this.uma4thTenth !== 0
    ) {
      throw new ApiError(
        400,
        'INVALID_RULES',
        'ウマは1位>=2位>=3位>=4位かつ4順位合計が0である必要があります。',
      );
    }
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
      gameFormatType: this.gameFormatType,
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
      lockVersion: this.lockVersion,
    });
  }

  /**
   * 対局セッション応答・ドメイン連携用の凍結ルールスナップショット構造へ変換して返す。
   *
   * @returns 凍結適用ルール項目構造
   */
  toAppliedRuleItem(): AppliedRuleItem {
    return {
      ruleName: this.ruleName,
      startScoreAmount: this.startScoreAmount,
      returnScoreAmount: this.returnScoreAmount,
      uma1stTenth: this.uma1stTenth,
      uma2ndTenth: this.uma2ndTenth,
      uma3rdTenth: this.uma3rdTenth,
      uma4thTenth: this.uma4thTenth,
      roundingUnitAmount: this.roundingUnitAmount,
      roundingMethodType: this.roundingMethodType,
      tieRuleType: this.tieRuleType,
      tobiEnabled: this.tobiEnabled,
      tobiBonusTenth: this.tobiBonusTenth,
      hakoshita: this.hakoshita,
      yakitoriEnabled: this.yakitoriEnabled,
      yakitoriPenaltyTenth: this.yakitoriPenaltyTenth,
      yakitoriModeType: this.yakitoriModeType,
    };
  }

  /**
   * 計算ルール台帳 API・bootstrap 共通の応答項目オブジェクトを返す。
   *
   * @returns 計算ルール1件応答構造
   */
  toResponseItem(): ScoringRuleItem {
    return {
      scoringRuleId: this.scoringRuleId,
      ruleName: this.ruleName,
      gameFormatType: this.gameFormatType,
      isPreset: this.isPreset,
      startScoreAmount: this.startScoreAmount,
      returnScoreAmount: this.returnScoreAmount,
      uma1stTenth: this.uma1stTenth,
      uma2ndTenth: this.uma2ndTenth,
      uma3rdTenth: this.uma3rdTenth,
      uma4thTenth: this.uma4thTenth,
      roundingUnitAmount: this.roundingUnitAmount,
      roundingMethodType: this.roundingMethodType,
      tieRuleType: this.tieRuleType,
      tobiEnabled: this.tobiEnabled,
      tobiBonusTenth: this.tobiBonusTenth,
      hakoshita: this.hakoshita,
      yakitoriEnabled: this.yakitoriEnabled,
      yakitoriPenaltyTenth: this.yakitoriPenaltyTenth,
      yakitoriModeType: this.yakitoriModeType,
      displayOrder: this.displayOrder,
      lockVersion: this.lockVersion,
    };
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
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      bindings: [
        ownerUserId,
        this.scoringRuleId,
        this.ruleName,
        this.gameFormatType,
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

  /**
   * M_SCORING_RULE の楽観ロックおよび半荘登録済み ACTIVE 対局参照時の持ち点不変ガード付き更新用 SQL ステートメントを生成して返す。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @param nowIso 監査日時文字列
   * @returns UPDATE ステートメント
   */
  toUpdateStatement(
    ownerUserId: string,
    baseVersion: number,
    nowIso: string,
  ): SqlStatementInput {
    return {
      sql: `UPDATE M_SCORING_RULE
               SET RULE_NAME = ?,
                   PRESET_FLG = ?,
                   START_SCORE_AMOUNT = ?,
                   RETURN_SCORE_AMOUNT = ?,
                   UMA_1ST_TENTH = ?,
                   UMA_2ND_TENTH = ?,
                   UMA_3RD_TENTH = ?,
                   UMA_4TH_TENTH = ?,
                   ROUNDING_UNIT_AMOUNT = ?,
                   ROUNDING_METHOD_TYPE = ?,
                   TIE_RULE_TYPE = ?,
                   TOBI_ENABLED_FLG = ?,
                   TOBI_BONUS_TENTH = ?,
                   HAKOSHITA_FLG = ?,
                   YAKITORI_ENABLED_FLG = ?,
                   YAKITORI_PENALTY_TENTH = ?,
                   YAKITORI_MODE_TYPE = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE OWNER_USER_ID = ?
               AND SCORING_RULE_ID = ?
               AND GAME_FORMAT_TYPE = ?
               AND LOCK_VERSION = ?
               AND (
                 START_SCORE_AMOUNT = ?
                 OR NOT EXISTS (
                   SELECT 1
                     FROM T_GAME_SESSION s
                    WHERE s.SESSION_STATUS = 'ACTIVE'
                      AND s.SCORING_RULE_ID = M_SCORING_RULE.SCORING_RULE_ID
                      AND (
                        s.CREATED_USER_ID = M_SCORING_RULE.OWNER_USER_ID
                        OR EXISTS (
                          SELECT 1
                            FROM T_GAME_PARTICIPANT p
                           WHERE p.GAME_SESSION_ID = s.GAME_SESSION_ID
                             AND p.USER_ID = M_SCORING_RULE.OWNER_USER_ID
                        )
                      )
                      AND EXISTS (
                        SELECT 1
                          FROM T_HALF_GAME hg
                         WHERE hg.GAME_SESSION_ID = s.GAME_SESSION_ID
                      )
                 )
               )`,
      bindings: [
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
        nowIso,
        ownerUserId,
        this.scoringRuleId,
        this.gameFormatType,
        baseVersion,
        this.startScoreAmount,
      ],
    };
  }
}
