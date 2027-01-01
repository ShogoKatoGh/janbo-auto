import { FreeRule as DomainFreeRule } from '../../../src/domain/FreeRule.js';
import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';

/**
 * M_FREE_RULE テーブルのクエリ結果行構造。
 */
export interface RawFreeRuleRow {
  readonly FREE_RULE_ID: string;
  readonly RULE_NAME: string;
  readonly TABLE_PLAYER_COUNT: number;
  readonly PRESET_FLG: number;
  readonly POINT_RATE_AMOUNT: number;
  readonly CHIP_RATE_AMOUNT: number;
  readonly GAME_FEE_AMOUNT: number;
  readonly TOP_PRIZE_FEE_AMOUNT: number;
  readonly DISPLAY_ORDER: number;
  readonly LOCK_VERSION: number;
}

/**
 * フリー計算ルール台帳 API および bootstrap 応答共通のフリー計算ルール1件レコード構造。
 */
export interface FreeRuleItem {
  readonly freeRuleId: string;
  readonly ruleName: string;
  readonly tablePlayerCount: 3 | 4;
  readonly isPreset: boolean;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly gameFeeAmount: number;
  readonly topPrizeFeeAmount: number;
  readonly displayOrder: number;
  readonly lockVersion: number;
}

/**
 * JsonRequestBody から FreeRuleSpec を構築する際の入力形式契約。
 * - `api`: クラウド REST API（`/api/v1/free-rules`・`baseRule`）
 * - `upload`: 初回ローカルアップロード（`FreeRule.toRecord()` 互換キー）
 */
export type FreeRuleInputSource = 'api' | 'upload';

/**
 * JsonRequestBody から FreeRuleSpec を構築する際のパースオプション。
 */
export interface FreeRuleParseOptions {
  readonly inputSource: FreeRuleInputSource;
  readonly displayOrder?: number;
  readonly overrideRuleId?: string;
  readonly defaultIsPreset?: boolean;
}

/**
 * 検証済み属性セットから FreeRuleSpec を構築する際の入力構造。
 */
export interface FreeRuleAttributes {
  readonly freeRuleId: string;
  readonly ruleName: string;
  readonly tablePlayerCount: 3 | 4;
  readonly isPreset: boolean;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly gameFeeAmount: number;
  readonly topPrizeFeeAmount: number;
  readonly displayOrder: number;
  readonly lockVersion?: number;
}

/**
 * フリー計算ルール仕様（4人フリー・3人フリー）の共有ドメイン検証・応答変換・D1 永続化 SQL 生成を担う物クラス。
 */
export class FreeRuleSpec {
  readonly freeRuleId: string;
  readonly ruleName: string;
  readonly tablePlayerCount: 3 | 4;
  readonly isPreset: boolean;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly gameFeeAmount: number;
  readonly topPrizeFeeAmount: number;
  readonly displayOrder: number;
  readonly lockVersion: number;

  /**
   * JsonRequestBody からフリー計算ルール仕様を生成する。
   *
   * @param source 入力 JsonRequestBody
   * @param options 入力形式契約およびパースオプション
   */
  constructor(source: JsonRequestBody, options: FreeRuleParseOptions);
  /**
   * D1 クエリ結果行からフリー計算ルール仕様を生成する。
   *
   * @param source D1 クエリ結果行
   */
  constructor(source: RawFreeRuleRow);
  /**
   * 検証済み属性セットからフリー計算ルール仕様を生成する。
   *
   * @param source 検証済み属性セット
   */
  constructor(source: FreeRuleAttributes);
  constructor(
    source: JsonRequestBody | RawFreeRuleRow | FreeRuleAttributes,
    options?: FreeRuleParseOptions,
  ) {
    if ('requireString' in source) {
      if (options === undefined) {
        throw new ApiError(500, 'INTERNAL_SERVER_ERROR', 'FreeRuleParseOptions が指定されていません。');
      }
      const isUpload = options.inputSource === 'upload';
      const ruleId =
        options.overrideRuleId !== undefined
          ? options.overrideRuleId
          : source.requireString(isUpload ? 'id' : 'freeRuleId');
      const ruleName = source.requireString(isUpload ? 'name' : 'ruleName');
      const rawTablePlayerCount = source.requireInteger('tablePlayerCount');
      if (rawTablePlayerCount !== 3 && rawTablePlayerCount !== 4) {
        throw new ApiError(
          400,
          'INVALID_FREE_RULE',
          'フリー計算ルールの卓人数は 3 または 4 で指定してください。',
          { field: 'tablePlayerCount' },
        );
      }
      const isPreset =
        options.defaultIsPreset !== undefined
          ? source.optionalBoolean('isPreset', options.defaultIsPreset)
          : source.requireBoolean('isPreset');
      const pointRateAmount = source.requireInteger(isUpload ? 'rate' : 'pointRateAmount', 0);
      const chipRateAmount = source.requireInteger(isUpload ? 'chipPrice' : 'chipRateAmount', 0);
      const gameFeeAmount = source.requireInteger(isUpload ? 'gameFee' : 'gameFeeAmount', 0);
      const topPrizeFeeAmount = source.requireInteger(
        isUpload ? 'topPrizeFee' : 'topPrizeFeeAmount',
        0,
      );

      this.freeRuleId = ruleId;
      this.ruleName = ruleName;
      this.tablePlayerCount = rawTablePlayerCount;
      this.isPreset = isPreset;
      this.pointRateAmount = pointRateAmount;
      this.chipRateAmount = chipRateAmount;
      this.gameFeeAmount = gameFeeAmount;
      this.topPrizeFeeAmount = topPrizeFeeAmount;
      this.displayOrder = options.displayOrder ?? 0;
      this.lockVersion = 1;
      this.assertDomainInvariant();
      return;
    }

    if ('FREE_RULE_ID' in source) {
      if (source.TABLE_PLAYER_COUNT !== 3 && source.TABLE_PLAYER_COUNT !== 4) {
        throw new ApiError(
          500,
          'INTERNAL_SERVER_ERROR',
          `DB 上のフリー計算ルール卓人数が不正です: ${source.TABLE_PLAYER_COUNT}`,
        );
      }
      this.freeRuleId = source.FREE_RULE_ID;
      this.ruleName = source.RULE_NAME;
      this.tablePlayerCount = source.TABLE_PLAYER_COUNT;
      this.isPreset = source.PRESET_FLG === 1;
      this.pointRateAmount = source.POINT_RATE_AMOUNT;
      this.chipRateAmount = source.CHIP_RATE_AMOUNT;
      this.gameFeeAmount = source.GAME_FEE_AMOUNT;
      this.topPrizeFeeAmount = source.TOP_PRIZE_FEE_AMOUNT;
      this.displayOrder = source.DISPLAY_ORDER;
      this.lockVersion = source.LOCK_VERSION;
      this.assertDomainInvariant();
      return;
    }

    this.freeRuleId = source.freeRuleId;
    this.ruleName = source.ruleName;
    this.tablePlayerCount = source.tablePlayerCount;
    this.isPreset = source.isPreset;
    this.pointRateAmount = source.pointRateAmount;
    this.chipRateAmount = source.chipRateAmount;
    this.gameFeeAmount = source.gameFeeAmount;
    this.topPrizeFeeAmount = source.topPrizeFeeAmount;
    this.displayOrder = source.displayOrder;
    this.lockVersion = source.lockVersion ?? 1;
    this.assertDomainInvariant();
  }

  /**
   * 共有ドメイン層（src/domain/FreeRule.js）による不変条件を検証する。
   */
  assertDomainInvariant(): void {
    try {
      new DomainFreeRule({
        id: this.freeRuleId,
        name: this.ruleName,
        tablePlayerCount: this.tablePlayerCount,
        isPreset: this.isPreset,
        rate: this.pointRateAmount,
        chipPrice: this.chipRateAmount,
        gameFee: this.gameFeeAmount,
        topPrizeFee: this.topPrizeFeeAmount,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'フリー計算ルールの設定が不正です。';
      throw new ApiError(400, 'INVALID_FREE_RULE', detail);
    }
  }

  /**
   * フリー計算ルール台帳 API・bootstrap 共通の応答項目オブジェクトを返す。
   *
   * @returns フリー計算ルール1件応答構造
   */
  toResponseItem(): FreeRuleItem {
    return {
      freeRuleId: this.freeRuleId,
      ruleName: this.ruleName,
      tablePlayerCount: this.tablePlayerCount,
      isPreset: this.isPreset,
      pointRateAmount: this.pointRateAmount,
      chipRateAmount: this.chipRateAmount,
      gameFeeAmount: this.gameFeeAmount,
      topPrizeFeeAmount: this.topPrizeFeeAmount,
      displayOrder: this.displayOrder,
      lockVersion: this.lockVersion,
    };
  }

  /**
   * M_FREE_RULE 登録用の SQL ステートメントを生成して返す。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param nowIso 監査日時文字列
   * @returns INSERT ステートメント
   */
  toInsertStatement(ownerUserId: string, nowIso: string): SqlStatementInput {
    return {
      sql: `INSERT INTO M_FREE_RULE (
              OWNER_USER_ID, FREE_RULE_ID, RULE_NAME, TABLE_PLAYER_COUNT, PRESET_FLG,
              POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, GAME_FEE_AMOUNT, TOP_PRIZE_FEE_AMOUNT,
              DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      bindings: [
        ownerUserId,
        this.freeRuleId,
        this.ruleName,
        this.tablePlayerCount,
        this.isPreset ? 1 : 0,
        this.pointRateAmount,
        this.chipRateAmount,
        this.gameFeeAmount,
        this.topPrizeFeeAmount,
        this.displayOrder,
        nowIso,
        nowIso,
      ],
    };
  }

  /**
   * M_FREE_RULE の楽観ロック付き更新用 SQL ステートメントを生成して返す。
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
      sql: `UPDATE M_FREE_RULE
               SET RULE_NAME = ?,
                   TABLE_PLAYER_COUNT = ?,
                   PRESET_FLG = ?,
                   POINT_RATE_AMOUNT = ?,
                   CHIP_RATE_AMOUNT = ?,
                   GAME_FEE_AMOUNT = ?,
                   TOP_PRIZE_FEE_AMOUNT = ?,
                   LOCK_VERSION = LOCK_VERSION + 1,
                   SYS_UPDATED_DATETIME = ?
             WHERE OWNER_USER_ID = ?
               AND FREE_RULE_ID = ?
               AND LOCK_VERSION = ?`,
      bindings: [
        this.ruleName,
        this.tablePlayerCount,
        this.isPreset ? 1 : 0,
        this.pointRateAmount,
        this.chipRateAmount,
        this.gameFeeAmount,
        this.topPrizeFeeAmount,
        nowIso,
        ownerUserId,
        this.freeRuleId,
        baseVersion,
      ],
    };
  }
}
