import { GameFormat } from '../../../src/domain/GameFormat.js';
import { ApiError } from '../errors/ApiError.js';
import { GameFormatType } from '../values/GameFormatType.js';

/**
 * HTTP リクエストの JSON オブジェクトボディを保持し、型安全な項目抽出と検証を担うクラス。
 */
export class JsonRequestBody {
  private readonly fields: Record<string, unknown>;

  /**
   * 解析済み JSON 値がオブジェクトであることを検証して保持する。
   *
   * @param parsed JSON.parse 済みの値
   */
  constructor(parsed: unknown) {
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_BODY',
        'リクエストボディは JSON オブジェクトで指定してください。',
      );
    }
    this.fields = parsed as Record<string, unknown>;
  }

  /**
   * 保持するキー名一覧を返す。
   *
   * @returns キー名配列のコピー
   */
  keys(): readonly string[] {
    return Object.keys(this.fields);
  }

  /**
   * 保持するフィールドの浅いコピーをプレーンオブジェクトとして返す（DO 内部転送シリアライズ用）。
   *
   * @returns フィールドコピー
   */
  toPlainObject(): Record<string, unknown> {
    return { ...this.fields };
  }

  /**
   * 指定キーがオブジェクト自身のプロパティとして存在するかを返す（値が undefined でも true）。
   *
   * @param fieldName 項目物理名
   * @returns キーが存在すれば true
   */
  hasOwn(fieldName: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.fields, fieldName);
  }

  /**
   * 指定キーが undefined 以外の値を持つかを返す。
   *
   * @param fieldName 項目物理名
   * @returns undefined でなければ true
   */
  hasDefined(fieldName: string): boolean {
    return this.fields[fieldName] !== undefined;
  }

  /**
   * 指定キーが undefined でも null でもない値を持つかを返す。
   *
   * @param fieldName 項目物理名
   * @returns 非 null・非 undefined なら true
   */
  hasNonNull(fieldName: string): boolean {
    const raw = this.fields[fieldName];
    return raw !== undefined && raw !== null;
  }

  /**
   * 許可された文字列値集合のいずれかに厳格一致する項目を取得する。
   * 文字列以外または集合外の値の場合は指定エラーコードで 400 ApiError を送出する。
   *
   * @param fieldName 項目物理名
   * @param allowedValues 許可文字列集合
   * @param errorCode 送出するエラーコード
   * @param errorMessage 送出するエラーメッセージ
   * @returns 検証済み文字列値
   */
  requireAllowedString<T extends string>(
    fieldName: string,
    allowedValues: ReadonlySet<T>,
    errorCode: string,
    errorMessage: string,
  ): T {
    const raw = this.fields[fieldName];
    if (typeof raw !== 'string' || !allowedValues.has(raw as T)) {
      throw new ApiError(400, errorCode, errorMessage, { field: fieldName });
    }
    return raw as T;
  }

  /**
   * 必須の非空文字列項目を取得する。
   *
   * @param fieldName 項目物理名
   * @returns 前後空白除去済みの非空文字列
   */
  requireString(fieldName: string): string {
    const raw = this.fields[fieldName];
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', `項目 ${fieldName} は必須です。`, {
        field: fieldName,
      });
    }
    return raw.trim();
  }

  /**
   * 必須キーかつ null 許容の非空文字列項目を取得する。
   * キー未定義・非文字列かつ非 null・空文字（前後空白のみ含む）は 400 で拒否する。
   *
   * @param fieldName 項目物理名
   * @returns 前後空白除去済みの文字列または null
   */
  requireNullableString(fieldName: string): string | null {
    const raw = this.fields[fieldName];
    if (raw === undefined) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', `項目 ${fieldName} は必須です。`, {
        field: fieldName,
      });
    }
    if (raw === null) {
      return null;
    }
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        `項目 ${fieldName} は空でない文字列または null で指定してください。`,
        { field: fieldName },
      );
    }
    return raw.trim();
  }

  /**
   * 空文字を許容する任意文字列項目を取得する（未定義は空文字、非文字列は 400）。
   *
   * @param fieldName 項目物理名
   * @returns 文字列値
   */
  optionalTextAllowEmpty(fieldName: string): string {
    const raw = this.fields[fieldName];
    if (raw === undefined) {
      return '';
    }
    if (typeof raw !== 'string') {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        `項目 ${fieldName} は文字列で指定してください。`,
        { field: fieldName },
      );
    }
    return raw;
  }

  /**
   * 任意の非空文字列項目を取得する。未定義または null は null を返し、文字列以外または空白のみは拒否する。
   *
   * @param fieldName 項目物理名
   * @returns 前後空白除去済みの文字列または null
   */
  optionalString(fieldName: string): string | null {
    const raw = this.fields[fieldName];
    if (raw === undefined || raw === null) {
      return null;
    }
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', `項目 ${fieldName} の形式が不正です。`, {
        field: fieldName,
      });
    }
    return raw.trim();
  }

  /**
   * 必須の安全整数項目を取得する。
   *
   * @param fieldName 項目物理名
   * @param minValue 最小許容値（省略時は下限なし）
   * @returns 検証済み整数
   */
  requireInteger(fieldName: string, minValue?: number): number {
    const raw = this.fields[fieldName];
    if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', `項目 ${fieldName} は整数で指定してください。`, {
        field: fieldName,
      });
    }
    if (minValue !== undefined && raw < minValue) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        `項目 ${fieldName} は ${minValue} 以上で指定してください。`,
        { field: fieldName },
      );
    }
    return raw;
  }

  /**
   * 任意の安全整数項目を取得する。未定義または null は null を返す。
   *
   * @param fieldName 項目物理名
   * @param minValue 最小許容値（省略時は下限なし）
   * @returns 検証済み整数または null
   */
  optionalInteger(fieldName: string, minValue?: number): number | null {
    const raw = this.fields[fieldName];
    if (raw === undefined || raw === null) {
      return null;
    }
    return this.requireInteger(fieldName, minValue);
  }

  /**
   * 必須の有限数値項目を取得する。
   *
   * @param fieldName 項目物理名
   * @returns 検証済み有限数値
   */
  requireNumber(fieldName: string): number {
    const raw = this.fields[fieldName];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', `項目 ${fieldName} は数値で指定してください。`, {
        field: fieldName,
      });
    }
    return raw;
  }

  /**
   * 必須の真偽値項目を取得する。
   *
   * @param fieldName 項目物理名
   * @returns 検証済み真偽値
   */
  requireBoolean(fieldName: string): boolean {
    const raw = this.fields[fieldName];
    if (typeof raw !== 'boolean') {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        `項目 ${fieldName} は真偽値で指定してください。`,
        { field: fieldName },
      );
    }
    return raw;
  }

  /**
   * 任意の真偽値項目を取得する。未定義時は指定既定値を返す。
   *
   * @param fieldName 項目物理名
   * @param fallback 未定義時の値
   * @returns 検証済み真偽値
   */
  optionalBoolean(fieldName: string, fallback: boolean): boolean {
    const raw = this.fields[fieldName];
    if (raw === undefined) {
      return fallback;
    }
    return this.requireBoolean(fieldName);
  }

  /**
   * 必須の子 JSON オブジェクト項目を JsonRequestBody として取得する。
   *
   * @param fieldName 項目物理名
   * @returns 子 JsonRequestBody
   */
  requireObject(fieldName: string): JsonRequestBody {
    const raw = this.fields[fieldName];
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        `項目 ${fieldName} はオブジェクトで指定してください。`,
        { field: fieldName },
      );
    }
    return new JsonRequestBody(raw);
  }

  /**
   * 任意の子 JSON オブジェクト項目を取得する。未定義または null 時は null を返す。
   *
   * @param fieldName 項目物理名
   * @returns 子 JsonRequestBody または null
   */
  optionalObject(fieldName: string): JsonRequestBody | null {
    const raw = this.fields[fieldName];
    if (raw === undefined || raw === null) {
      return null;
    }
    return this.requireObject(fieldName);
  }

  /**
   * 必須の配列項目を取得し、要素ごとのコールバックで変換した読み取り専用配列を返す。
   *
   * @param fieldName 項目物理名
   * @param mapper 要素変換器
   * @returns 変換済み配列
   */
  requireMappedArray<T>(
    fieldName: string,
    mapper: (item: unknown, index: number) => T,
  ): readonly T[] {
    const raw = this.fields[fieldName];
    if (!Array.isArray(raw)) {
      throw new ApiError(400, 'INVALID_REQUEST_FIELD', `項目 ${fieldName} は配列で指定してください。`, {
        field: fieldName,
      });
    }
    const result: T[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      result.push(mapper(raw[i], i));
    }
    return result;
  }

  /**
   * 任意の配列項目を取得する。未定義時は空配列を返し、配列以外は 400 で拒否する。
   *
   * @param fieldName 項目物理名
   * @param mapper 要素変換器
   * @returns 変換済み配列
   */
  optionalMappedArray<T>(
    fieldName: string,
    mapper: (item: unknown, index: number) => T,
  ): readonly T[] {
    const raw = this.fields[fieldName];
    if (raw === undefined) {
      return [];
    }
    return this.requireMappedArray(fieldName, mapper);
  }

  /**
   * 必須の対局形式種別項目（FOUR_PLAYER または THREE_PLAYER）を検証し、共有ドメインの GameFormat 区分へ解決して返す。
   * 未指定・未定義区分・null・予約区分（FREE_SOLO 等）は補完せず 400 UNSUPPORTED_GAME_FORMAT で拒否する。
   *
   * @param fieldName 項目物理名
   * @returns 解決された対局形式区分
   */
  requireGameFormat(fieldName: string): GameFormat {
    return new GameFormatType(this.fields[fieldName], fieldName).toDomainFormat();
  }

  /**
   * 旧ローカルデータ互換基準（RULE-CMN-001）に従い対局形式項目を解決して返す。
   * キー自体が存在しない場合のみ FOUR_PLAYER を返し、明示的に指定された undefined・null・予約区分（FREE_SOLO 等）・未定義値は 400 UNSUPPORTED_GAME_FORMAT で拒否する。
   *
   * @param fieldName 項目物理名
   * @returns 解決された対局形式区分
   */
  resolveCompatibleGameFormat(fieldName: string): GameFormat {
    if (!this.hasOwn(fieldName)) {
      return GameFormat.FOUR_PLAYER;
    }
    return new GameFormatType(this.fields[fieldName], fieldName).toDomainFormat();
  }

  /**
   * 必須の固定長配列項目を取得する（要素ごとの型検証は呼び出し側のドメイン制約に委ねる）。
   *
   * @param fieldName 項目物理名
   * @param expectedLength 必須要素数
   * @returns 生要素の読み取り専用配列コピー
   */
  requireRawArray(fieldName: string, expectedLength: number): readonly unknown[] {
    const raw = this.fields[fieldName];
    if (!Array.isArray(raw) || raw.length !== expectedLength) {
      throw new ApiError(
        400,
        'INVALID_REQUEST_FIELD',
        `項目 ${fieldName} は ${expectedLength} 件の配列で指定してください。`,
        { field: fieldName },
      );
    }
    return [...raw];
  }
}
