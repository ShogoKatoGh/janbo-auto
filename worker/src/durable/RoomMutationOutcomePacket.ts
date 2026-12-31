import { ApiError } from '../errors/ApiError.js';
import type {
  SessionDeletedOutcome,
  SessionMutationOutcome,
  SessionUpdatedOutcome,
} from '../services/GameSessionService.js';
import type { BootstrapSessionItem } from '../values/GameSessionSnapshot.js';
import type { SessionMutationCommandType } from '../values/SessionMutationCommand.js';

const UPDATED_COMMAND_TYPES = new Set<string>([
  'UPDATE_SETTINGS',
  'UPDATE_RATES',
  'ADD_HALF_GAME',
  'UPDATE_HALF_GAME',
  'DELETE_HALF_GAME',
  'UPDATE_CHIPS',
  'UPDATE_TABLE_FEES',
  'TOGGLE_SETTLED_TRANSFER',
]);

/**
 * Durable Object ローカル SQLite または内部 HTTP 応答から復元した SessionMutationOutcome の構造検証を担う結果クラス。
 */
export class RoomMutationOutcomePacket {
  private readonly outcome: SessionMutationOutcome;

  /**
   * 未検証の JSON 値から SessionMutationOutcome の必須構造・型を厳格検証して保持する。
   * 構造破損時は 500 ROOM_STATE_CORRUPTED を即送出する。
   *
   * @param raw 未検証 JSON 値
   */
  constructor(raw: unknown) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの更新結果データが破損しています。',
      );
    }
    const record = raw as Record<string, unknown>;
    const mutationId = record.mutationId;
    const commandType = record.commandType;
    const lockVersion = record.lockVersion;

    if (
      typeof mutationId !== 'string' ||
      mutationId.trim().length === 0 ||
      typeof commandType !== 'string' ||
      typeof lockVersion !== 'number' ||
      !Number.isSafeInteger(lockVersion) ||
      lockVersion < 1
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの更新結果ヘッダ構造が不正です。',
      );
    }

    if (commandType === 'DELETE_SESSION') {
      const deleted = record.deleted;
      const gameSessionId = record.gameSessionId;
      const sessionStatus = record.sessionStatus;
      const deletedDatetime = record.deletedDatetime;
      if (
        deleted !== true ||
        typeof gameSessionId !== 'string' ||
        gameSessionId.trim().length === 0 ||
        sessionStatus !== 'DELETED' ||
        typeof deletedDatetime !== 'string' ||
        deletedDatetime.trim().length === 0
      ) {
        throw new ApiError(
          500,
          'ROOM_STATE_CORRUPTED',
          '共有対局ルームの削除結果構造が不正です。',
        );
      }
      const deletedOutcome: SessionDeletedOutcome = {
        mutationId,
        commandType: 'DELETE_SESSION',
        deleted: true,
        gameSessionId,
        sessionStatus: 'DELETED',
        lockVersion,
        deletedDatetime,
      };
      this.outcome = deletedOutcome;
      return;
    }

    if (!UPDATED_COMMAND_TYPES.has(commandType)) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの更新結果に未知の commandType が含まれています。',
      );
    }

    const sessionRaw = record.session;
    if (typeof sessionRaw !== 'object' || sessionRaw === null || Array.isArray(sessionRaw)) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの更新結果に正当な session オブジェクトが含まれていません。',
      );
    }
    const sessionRecord = sessionRaw as Record<string, unknown>;
    if (
      typeof sessionRecord.gameSessionId !== 'string' ||
      sessionRecord.gameSessionId.trim().length === 0 ||
      sessionRecord.sessionStatus !== 'ACTIVE' ||
      typeof sessionRecord.lockVersion !== 'number' ||
      !Number.isSafeInteger(sessionRecord.lockVersion) ||
      !Array.isArray(sessionRecord.participants) ||
      !Array.isArray(sessionRecord.halfGames)
    ) {
      throw new ApiError(
        500,
        'ROOM_STATE_CORRUPTED',
        '共有対局ルームの session スナップショット構造が破損しています。',
      );
    }

    const updatedOutcome: SessionUpdatedOutcome = {
      mutationId,
      commandType: commandType as Exclude<
        SessionMutationCommandType,
        'DELETE_SESSION' | 'RESTORE_SESSION'
      >,
      lockVersion,
      session: sessionRaw as BootstrapSessionItem,
    };
    this.outcome = updatedOutcome;
  }

  /**
   * 検証済みの SessionMutationOutcome を返す。
   *
   * @returns 検証済み更新結果
   */
  toOutcome(): SessionMutationOutcome {
    return this.outcome;
  }
}
