import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { FreeRuleSpec } from './FreeRuleSpec.js';

/**
 * 初回アップロードのフリー計算ルール一覧を検証・保持し、ID 一意性検証および SQL 生成を担う一覧クラス。
 */
export class UploadFreeRuleList implements Iterable<FreeRuleSpec> {
  private readonly freeRules: readonly FreeRuleSpec[];

  /**
   * ルート JsonRequestBody の任意の freeRules 配列を検証して一覧クラスを生成する。
   * 未指定（undefined）時のみ空配列とし、null や非配列・不正要素は 400 で拒否する。
   *
   * @param body ルート JsonRequestBody
   */
  constructor(body: JsonRequestBody) {
    const seenIds = new Set<string>();
    this.freeRules = body.optionalMappedArray('freeRules', (item, index) => {
      const spec = new FreeRuleSpec(new JsonRequestBody(item), {
        inputSource: 'upload',
        displayOrder: index,
      });
      if (seenIds.has(spec.freeRuleId)) {
        throw new ApiError(
          400,
          'DUPLICATE_FREE_RULE_ID',
          `フリー計算ルール ID が重複しています: ${spec.freeRuleId}`,
        );
      }
      seenIds.add(spec.freeRuleId);
      return spec;
    });
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<FreeRuleSpec> {
    return this.freeRules[Symbol.iterator]();
  }

  /**
   * 登録対象のフリー計算ルール件数を返す。
   *
   * @returns フリー計算ルール件数
   */
  count(): number {
    return this.freeRules.length;
  }

  /**
   * M_FREE_RULE 一括登録用の SQL ステートメント群を指定配列へ追記する。
   *
   * @param ownerUserId 所有ユーザー ID
   * @param nowIso 監査日時文字列
   * @param target 追記先ステートメント配列
   */
  appendInsertStatements(
    ownerUserId: string,
    nowIso: string,
    target: SqlStatementInput[],
  ): void {
    for (let i = 0; i < this.freeRules.length; i += 1) {
      target.push(this.freeRules[i]!.toInsertStatement(ownerUserId, nowIso));
    }
  }
}
