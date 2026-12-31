import type { SqlStatementInput } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import { UploadGameSession } from './UploadGameSession.js';
import type { UploadGuestList } from './UploadGuestList.js';
import type { UploadRuleList } from './UploadRuleList.js';

/**
 * アップロード対象の対局セッション一覧を保持し、ID 一意性検証・半荘集計・一括 SQL 生成を担う一覧クラス。
 */
export class UploadGameSessionList implements Iterable<UploadGameSession> {
  private readonly sessions: readonly UploadGameSession[];

  /**
   * ルート JsonRequestBody の sessions 配列を検証して一覧クラスを生成する。
   *
   * @param body ルート JsonRequestBody
   * @param guests アップロードプレイヤー一覧
   * @param rules アップロード計算ルール一覧
   */
  constructor(body: JsonRequestBody, guests: UploadGuestList, rules: UploadRuleList) {
    const seenSessionIds = new Set<string>();
    const seenHalfGameIds = new Set<string>();

    this.sessions = body.requireMappedArray('sessions', (rawSession) => {
      const session = new UploadGameSession(
        new JsonRequestBody(rawSession),
        guests,
        rules,
        seenHalfGameIds,
      );
      if (seenSessionIds.has(session.gameSessionId)) {
        throw new ApiError(
          400,
          'DUPLICATE_SESSION_ID',
          `対局セッション ID が重複しています: ${session.gameSessionId}`,
        );
      }
      seenSessionIds.add(session.gameSessionId);
      return session;
    });
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<UploadGameSession> {
    return this.sessions[Symbol.iterator]();
  }

  /**
   * 対局セッション件数を返す。
   *
   * @returns セッション件数
   */
  count(): number {
    return this.sessions.length;
  }

  /**
   * 全対局セッションに含まれる合計半荘件数を集計して返す。
   *
   * @returns 合計半荘件数
   */
  totalHalfGameCount(): number {
    let total = 0;
    for (let i = 0; i < this.sessions.length; i += 1) {
      total += this.sessions[i]!.halfGameCount();
    }
    return total;
  }

  /**
   * 全対局セッション一式の登録 SQL 群を指定配列へ追記する。
   *
   * @param ownerUserId 作成ユーザー ID
   * @param nowIso 監査日時文字列
   * @param target 追記先ステートメント配列
   */
  appendInsertStatements(
    ownerUserId: string,
    nowIso: string,
    target: SqlStatementInput[],
  ): void {
    for (let i = 0; i < this.sessions.length; i += 1) {
      this.sessions[i]!.appendInsertStatements(ownerUserId, nowIso, target);
    }
  }
}
