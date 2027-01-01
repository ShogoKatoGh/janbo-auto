import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { UploadFreeSession } from './UploadFreeSession.js';

/**
 * アップロード対象のフリー対局セッション一覧を保持し、ID 一意性検証・半荘集計・一括 SQL 生成を担う一覧クラス。
 */
export class UploadFreeSessionList implements Iterable<UploadFreeSession> {
  private readonly freeSessions: readonly UploadFreeSession[];

  /**
   * ルート JsonRequestBody の任意の freeSessions 配列を検証して一覧クラスを生成する。
   * 未指定（undefined）時のみ空配列とし、null や非配列・不正要素は 400 で拒否する。
   *
   * @param body ルート JsonRequestBody
   */
  constructor(body: JsonRequestBody) {
    const seenSessionIds = new Set<string>();
    const seenFreeGameIds = new Set<string>();

    this.freeSessions = body.optionalMappedArray('freeSessions', (rawSession) => {
      const session = new UploadFreeSession(new JsonRequestBody(rawSession), seenFreeGameIds);
      if (seenSessionIds.has(session.freeSessionId)) {
        throw new ApiError(
          400,
          'DUPLICATE_FREE_SESSION_ID',
          `フリー対局セッション ID が重複しています: ${session.freeSessionId}`,
        );
      }
      seenSessionIds.add(session.freeSessionId);
      return session;
    });
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<UploadFreeSession> {
    return this.freeSessions[Symbol.iterator]();
  }

  /**
   * フリー対局セッション件数を返す。
   *
   * @returns フリー対局件数
   */
  count(): number {
    return this.freeSessions.length;
  }

  /**
   * 全フリー対局セッションに含まれる合計半荘件数を集計して返す。
   *
   * @returns 合計フリー半荘件数
   */
  totalFreeGameCount(): number {
    let total = 0;
    for (let i = 0; i < this.freeSessions.length; i += 1) {
      total += this.freeSessions[i]!.freeGameCount();
    }
    return total;
  }

  /**
   * 全フリー対局セッション一式の登録 SQL 群を指定配列へ追記する。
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
    for (let i = 0; i < this.freeSessions.length; i += 1) {
      this.freeSessions[i]!.appendInsertStatements(ownerUserId, nowIso, target);
    }
  }
}
