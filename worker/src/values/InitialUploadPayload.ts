import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';
import { UploadFreeRuleList } from './UploadFreeRuleList.js';
import { UploadFreeSessionList } from './UploadFreeSessionList.js';
import { UploadGameSessionList } from './UploadGameSessionList.js';
import { UploadGuestList } from './UploadGuestList.js';
import { UploadRuleList } from './UploadRuleList.js';
import type { UtcTimestamp } from './UtcTimestamp.js';

/**
 * 初回ローカルデータ一括統合リクエストの全体（mutationId・ゲスト一覧・セットルール/対局一覧・フリールール/対局一覧）を束ねるヘッダ結果クラス。
 */
export class InitialUploadPayload {
  readonly mutationId: string;
  private readonly guests: UploadGuestList;
  private readonly rules: UploadRuleList;
  private readonly sessions: UploadGameSessionList;
  private readonly freeRules: UploadFreeRuleList;
  private readonly freeSessions: UploadFreeSessionList;

  /**
   * JsonRequestBody から全下位一覧クラスを検証・構築する。
   *
   * @param body 入力 JsonRequestBody
   */
  constructor(body: JsonRequestBody) {
    this.mutationId = body.requireString('mutationId');
    this.guests = new UploadGuestList(body);
    this.rules = new UploadRuleList(body);
    this.sessions = new UploadGameSessionList(body, this.guests, this.rules);
    this.freeRules = new UploadFreeRuleList(body);
    this.freeSessions = new UploadFreeSessionList(body);
  }

  /**
   * D1 原子的バッチ登録用の SQL ステートメント一覧を下位一覧クラスへの単方向委譲で構築する。
   *
   * @param ownerUserId ログイン本人ユーザー ID
   * @param now 登録基準 UTC 日時
   * @returns SQL ステートメント一覧
   */
  buildInsertStatements(ownerUserId: string, now: UtcTimestamp): readonly SqlStatementInput[] {
    const nowIso = now.toIsoString();
    const statements: SqlStatementInput[] = [];
    this.guests.appendInsertStatements(ownerUserId, nowIso, statements);
    this.rules.appendInsertStatements(ownerUserId, nowIso, statements);
    this.sessions.appendInsertStatements(ownerUserId, nowIso, statements);
    this.freeRules.appendInsertStatements(ownerUserId, nowIso, statements);
    this.freeSessions.appendInsertStatements(ownerUserId, nowIso, statements);
    return statements;
  }

  /**
   * 検証済みデータ件数サマリを下位一覧クラスへ委譲して集計する。
   *
   * @returns アップロード件数サマリ
   */
  counts(): {
    readonly guestCount: number;
    readonly ruleCount: number;
    readonly sessionCount: number;
    readonly halfGameCount: number;
    readonly freeRuleCount: number;
    readonly freeSessionCount: number;
    readonly freeGameCount: number;
  } {
    return {
      guestCount: this.guests.count(),
      ruleCount: this.rules.count(),
      sessionCount: this.sessions.count(),
      halfGameCount: this.sessions.totalHalfGameCount(),
      freeRuleCount: this.freeRules.count(),
      freeSessionCount: this.freeSessions.count(),
      freeGameCount: this.freeSessions.totalFreeGameCount(),
    };
  }
}
