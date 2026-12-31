import { GameFormat, type GameFormatCode } from '../../../src/domain/GameFormat.js';
import { ApiError } from '../errors/ApiError.js';

/**
 * クラウド境界（HTTP JSON・D1 行・属性構築）における対局形式区分（FOUR_PLAYER / THREE_PLAYER）の解決と 400 UNSUPPORTED_GAME_FORMAT 検証を1箇所へ集約する不変小粒クラス。
 */
export class GameFormatType {
  private readonly format: GameFormat;

  /**
   * 任意の入力値から定義済みの対局形式区分を厳格検証して生成する。
   * 予約区分（FREE_SOLO）・未定義文字列・null・undefined は補完せず即座に 400 UNSUPPORTED_GAME_FORMAT を送出する。
   *
   * @param raw 入力値（文字列または GameFormat インスタンス）
   * @param fieldName エラー詳細へ付与する任意項目物理名
   */
  constructor(raw: unknown, fieldName?: string) {
    if (raw instanceof GameFormat) {
      this.format = raw;
      return;
    }
    if (typeof raw === 'string') {
      for (const candidate of GameFormat) {
        if (candidate.code() === raw) {
          this.format = candidate;
          return;
        }
      }
    }
    throw new ApiError(
      400,
      'UNSUPPORTED_GAME_FORMAT',
      '対局形式種別は FOUR_PLAYER または THREE_PLAYER のみ指定可能です。',
      fieldName === undefined ? undefined : { field: fieldName },
    );
  }

  /**
   * 共有ドメイン層の対局形式区分インスタンスを返す。
   *
   * @returns 共有ドメインの GameFormat
   */
  toDomainFormat(): GameFormat {
    return this.format;
  }

  /**
   * 対局形式区分コード（FOUR_PLAYER または THREE_PLAYER）を返す。
   *
   * @returns 対局形式区分コード
   */
  toCode(): GameFormatCode {
    return this.format.code();
  }
}
