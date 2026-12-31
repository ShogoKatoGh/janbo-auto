import type { D1DatabaseGateway } from '../db/D1DatabaseGateway.js';
import { ApiError } from '../errors/ApiError.js';
import type { InitialUploadPayload } from '../values/InitialUploadPayload.js';
import type { UtcTimestamp } from '../values/UtcTimestamp.js';

/**
 * 初回ローカル統合（initial-upload）の D1 一括永続化を担うリポジトリクラス。
 */
export class SyncRepository {
  private readonly gateway: D1DatabaseGateway;

  /**
   * D1 ゲートウェイを保持する同期リポジトリを生成する。
   *
   * @param gateway D1 データベースゲートウェイ
   */
  constructor(gateway: D1DatabaseGateway) {
    this.gateway = gateway;
  }

  /**
   * 検証済み初回ローカルデータ一式を単一 D1 バッチトランザクションで一括登録する。
   *
   * @param ownerUserId ログイン本人ユーザー ID
   * @param payload 検証済み初回アップロードペイロード
   * @param now 登録基準 UTC 日時
   */
  async persistInitialUpload(
    ownerUserId: string,
    payload: InitialUploadPayload,
    now: UtcTimestamp,
  ): Promise<void> {
    const statements = payload.buildInsertStatements(ownerUserId, now);
    if (statements.length === 0) {
      return;
    }
    try {
      await this.gateway.executeBatch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
        throw new ApiError(
          409,
          'INITIAL_UPLOAD_CONFLICT',
          '既に登録済みのデータと ID または名前が競合しました。',
        );
      }
      throw error;
    }
  }
}
