import { ApiError } from '../errors/ApiError.js';

const LOCAL_PART_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_PATTERN = /^[a-z]{2,63}$/;
const APPLE_PRIVATE_RELAY_DOMAIN = 'privaterelay.appleid.com';

/**
 * 小文字正規化済みメールアドレスを表す不変小粒クラス。
 */
export class EmailAddress {
  private readonly normalized: string;

  /**
   * メールアドレスを検証・正規化して生成する。
   *
   * @param raw 入力メールアドレス文字列
   */
  constructor(raw: string) {
    const normalized = raw.trim().toLowerCase();
    if (normalized.length === 0 || normalized.length > 254) {
      throw new ApiError(400, 'INVALID_EMAIL_ADDRESS', 'メールアドレスの形式が不正です。');
    }
    const atIndex = normalized.indexOf('@');
    if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) {
      throw new ApiError(400, 'INVALID_EMAIL_ADDRESS', 'メールアドレスの形式が不正です。');
    }
    const localPart = normalized.slice(0, atIndex);
    const domainPart = normalized.slice(atIndex + 1);
    if (
      localPart.length > 64 ||
      localPart.startsWith('.') ||
      localPart.endsWith('.') ||
      localPart.includes('..') ||
      !LOCAL_PART_PATTERN.test(localPart)
    ) {
      throw new ApiError(400, 'INVALID_EMAIL_ADDRESS', 'メールアドレスのローカル部が不正です。');
    }
    if (domainPart.length === 0 || domainPart.length > 253 || !domainPart.includes('.')) {
      throw new ApiError(400, 'INVALID_EMAIL_ADDRESS', 'メールアドレスのドメイン部が不正です。');
    }
    const labels = domainPart.split('.');
    for (let i = 0; i < labels.length; i += 1) {
      const label = labels[i];
      if (label === undefined || !DOMAIN_LABEL_PATTERN.test(label)) {
        throw new ApiError(400, 'INVALID_EMAIL_ADDRESS', 'メールアドレスのドメイン部が不正です。');
      }
    }
    const tld = labels[labels.length - 1];
    if (tld === undefined || !TLD_PATTERN.test(tld)) {
      throw new ApiError(400, 'INVALID_EMAIL_ADDRESS', 'メールアドレスのドメイン末尾が不正です。');
    }
    this.normalized = normalized;
  }

  /**
   * 正規化済みメールアドレス文字列を返す。
   *
   * @returns メールアドレス文字列
   */
  toString(): string {
    return this.normalized;
  }

  /**
   * ドメイン部を返す。
   *
   * @returns ドメイン部文字列
   */
  domain(): string {
    return this.normalized.slice(this.normalized.indexOf('@') + 1);
  }

  /**
   * Apple 非公開リレーメールアドレスであるかを判定する。
   *
   * @returns Apple 非公開リレードメインの場合 true
   */
  isApplePrivateRelay(): boolean {
    return this.domain() === APPLE_PRIVATE_RELAY_DOMAIN;
  }

  /**
   * 別のメールアドレスと一致するかを判定する。
   *
   * @param other 比較対象
   * @returns 一致する場合 true
   */
  equals(other: EmailAddress): boolean {
    return this.normalized === other.normalized;
  }
}
