import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { ScoringRuleSpec } from './ScoringRuleSpec.js';

/**
 * 初回アップロードの計算ルール一覧を検証・保持し、ID 検索および SQL 生成を担う一覧クラス。
 */
export class UploadRuleList implements Iterable<ScoringRuleSpec> {
  private readonly rules: readonly ScoringRuleSpec[];
  private readonly ruleById: Map<string, ScoringRuleSpec>;

  /**
   * ルート JsonRequestBody の rules 配列を検証して一覧クラスを生成する。
   *
   * @param body ルート JsonRequestBody
   */
  constructor(body: JsonRequestBody) {
    const ruleById = new Map<string, ScoringRuleSpec>();
    const rules = body.requireMappedArray('rules', (item, index) => {
      const spec = new ScoringRuleSpec(new JsonRequestBody(item), {
        displayOrder: index,
        formatSource: 'uploadCompatible',
      });
      if (ruleById.has(spec.scoringRuleId)) {
        throw new ApiError(
          400,
          'DUPLICATE_RULE_ID',
          `計算ルール ID が重複しています: ${spec.scoringRuleId}`,
        );
      }
      ruleById.set(spec.scoringRuleId, spec);
      return spec;
    });

    this.rules = rules;
    this.ruleById = ruleById;
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<ScoringRuleSpec> {
    return this.rules[Symbol.iterator]();
  }

  /**
   * 登録対象の計算ルール件数を返す。
   *
   * @returns 計算ルール件数
   */
  count(): number {
    return this.rules.length;
  }

  /**
   * 計算ルール ID で仕様を取得する。不在時は 400 エラーを送出する。
   *
   * @param ruleId 計算ルール ID
   * @returns 計算ルール仕様
   */
  requireById(ruleId: string): ScoringRuleSpec {
    const found = this.ruleById.get(ruleId);
    if (found === undefined) {
      throw new ApiError(
        400,
        'RULE_NOT_FOUND',
        `対局で指定された計算ルール ID が rules に存在しません: ${ruleId}`,
      );
    }
    return found;
  }

  /**
   * M_SCORING_RULE 一括登録用の SQL ステートメント群を指定配列へ追記する。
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
    for (let i = 0; i < this.rules.length; i += 1) {
      target.push(this.rules[i]!.toInsertStatement(ownerUserId, nowIso));
    }
  }
}
