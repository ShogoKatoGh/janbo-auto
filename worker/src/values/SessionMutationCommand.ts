import { ApiError } from '../errors/ApiError.js';
import type { JsonRequestBody } from '../http/JsonRequestBody.js';

/**
 * POST /api/v1/sessions/:id/mutations で受け付けるコマンド種別区分値。
 */
export type SessionMutationCommandType =
  | 'UPDATE_SETTINGS'
  | 'UPDATE_RATES'
  | 'ADD_HALF_GAME'
  | 'UPDATE_HALF_GAME'
  | 'DELETE_HALF_GAME'
  | 'UPDATE_CHIPS'
  | 'UPDATE_TABLE_FEES'
  | 'TOGGLE_SETTLED_TRANSFER'
  | 'DELETE_SESSION'
  | 'RESTORE_SESSION';

const ALLOWED_COMMAND_TYPES = new Set<SessionMutationCommandType>([
  'UPDATE_SETTINGS',
  'UPDATE_RATES',
  'ADD_HALF_GAME',
  'UPDATE_HALF_GAME',
  'DELETE_HALF_GAME',
  'UPDATE_CHIPS',
  'UPDATE_TABLE_FEES',
  'TOGGLE_SETTLED_TRANSFER',
  'DELETE_SESSION',
  'RESTORE_SESSION',
]);

/**
 * POST /api/v1/sessions/:id/mutations の共通ヘッダ（mutationId・baseVersion・commandType・payload）を検証・保持するコマンド結果クラス。
 */
export class SessionMutationCommand {
  readonly mutationId: string;
  readonly baseVersion: number;
  readonly commandType: SessionMutationCommandType;
  private readonly payload: JsonRequestBody | null;

  /**
   * 対局更新リクエストボディの共通項目を検証して生成する。
   *
   * @param body 入力 JsonRequestBody
   */
  constructor(body: JsonRequestBody) {
    this.mutationId = body.requireString('mutationId');
    this.baseVersion = body.requireInteger('baseVersion', 1);
    this.commandType = body.requireAllowedString(
      'commandType',
      ALLOWED_COMMAND_TYPES,
      'INVALID_COMMAND_TYPE',
      '未定義の更新コマンド種別です。',
    );
    this.payload = body.optionalObject('payload');
  }

  /**
   * 論理削除済み対局の ACTIVE 復帰要求（STATE-T_GAME_SESSION-006 禁止操作）かを判定する。
   *
   * @returns RESTORE_SESSION の場合 true
   */
  isRestoreRequest(): boolean {
    return this.commandType === 'RESTORE_SESSION';
  }

  /**
   * 対局論理削除要求（DELETE_SESSION）かを判定する。
   *
   * @returns DELETE_SESSION の場合 true
   */
  isDeleteRequest(): boolean {
    return this.commandType === 'DELETE_SESSION';
  }

  /**
   * コマンド固有の payload オブジェクトを必須取得する。未指定時は 400 ApiError を送出する。
   *
   * @returns payload の JsonRequestBody
   */
  requirePayload(): JsonRequestBody {
    if (this.payload === null) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        '項目 payload はオブジェクトで指定してください。',
        { field: 'payload' },
      );
    }
    return this.payload;
  }
}
