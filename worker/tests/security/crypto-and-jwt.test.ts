import { describe, expect, it } from 'vitest';
import { ApiError } from '../../src/errors/ApiError.js';
import { AesGcmCipher } from '../../src/security/AesGcmCipher.js';
import { JwtTokenSigner } from '../../src/security/JwtTokenSigner.js';
import { SecretHasher } from '../../src/security/SecretHasher.js';
import { Base64UrlBytes } from '../../src/values/Base64UrlBytes.js';
import { UtcTimestamp } from '../../src/values/UtcTimestamp.js';

describe('暗号・ハッシュ・JWT 基盤検証', () => {
  describe('SecretHasher', () => {
    const hasher = new SecretHasher('pepper-secret-0123456789abcdef');

    it('トークンハッシュは決定的64桁hexで定数時間照合できる', async () => {
      const hash1 = await hasher.hashToken('refresh-token-sample-value');
      const hash2 = await hasher.hashToken('refresh-token-sample-value');
      expect(hash1).toMatch(/^[0-9a-f]{64}$/);
      expect(hash1).toBe(hash2);
      expect(await hasher.verifyTokenHash('refresh-token-sample-value', hash1)).toBe(true);
      expect(await hasher.verifyTokenHash('refresh-token-other', hash1)).toBe(false);
    });

    it('6桁 OTP ハッシュはランダムソルト付きで毎回異なり、challengeId とコード一致時のみ照合成功する', async () => {
      const otpHash1 = await hasher.hashOtpCode('123456', 'challenge-1');
      const otpHash2 = await hasher.hashOtpCode('123456', 'challenge-1');
      expect(otpHash1).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/);
      expect(otpHash1).not.toBe(otpHash2);

      expect(await hasher.verifyOtpCode('123456', 'challenge-1', otpHash1)).toBe(true);
      expect(await hasher.verifyOtpCode('654321', 'challenge-1', otpHash1)).toBe(false);
      expect(await hasher.verifyOtpCode('123456', 'challenge-2', otpHash1)).toBe(false);
      expect(await hasher.verifyOtpCode('12345', 'challenge-1', otpHash1)).toBe(false);
    });

    it('短すぎるペッパー・不正 OTP・破損ハッシュ形式を拒否する', async () => {
      expect(() => new SecretHasher('too-short')).toThrow(ApiError);
      await expect(hasher.hashToken('   ')).rejects.toThrow(ApiError);
      await expect(hasher.hashOtpCode('12345a', 'challenge-1')).rejects.toThrow(ApiError);
      await expect(hasher.verifyOtpCode('123456', 'challenge-1', 'corrupted')).rejects.toThrow(ApiError);
      await expect(hasher.verifyTokenHash('abc', 'not-sha256')).rejects.toThrow(ApiError);
    });
  });

  describe('AesGcmCipher', () => {
    const key1 = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY='; // 32 bytes base64
    const key2 = 'ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA='; // 32 bytes base64

    it('暗号化・復号のラウンドトリップが成立し、同一平文でも毎回異なる IV で暗号化される', async () => {
      const cipher = new AesGcmCipher(key1);
      const plaintext = 'apple_refresh_token_例_0123456789';

      const enc1 = await cipher.encrypt(plaintext);
      const enc2 = await cipher.encrypt(plaintext);
      expect(enc1).toMatch(/^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
      expect(enc1).not.toBe(enc2);
      expect(await cipher.decrypt(enc1)).toBe(plaintext);
      expect(await cipher.decrypt(enc2)).toBe(plaintext);
    });

    it('別鍵での復号・暗号文改ざん・不正鍵長を ApiError で拒否する', async () => {
      const cipher1 = new AesGcmCipher(key1);
      const cipher2 = new AesGcmCipher(key2);
      const encrypted = await cipher1.encrypt('secret-apple-token');

      await expect(cipher2.decrypt(encrypted)).rejects.toThrow(ApiError);

      const parts = encrypted.split(':');
      const cipherBytes = new Base64UrlBytes(parts[2] ?? '').toBytes();
      cipherBytes[0] = (cipherBytes[0] ?? 0) ^ 0x01;
      const tampered = `${parts[0]}:${parts[1]}:${new Base64UrlBytes(cipherBytes).toBase64Url()}`;
      await expect(cipher1.decrypt(tampered)).rejects.toThrow(ApiError);

      expect(() => new AesGcmCipher('short-key')).toThrow(ApiError);
      await expect(cipher1.encrypt('')).rejects.toThrow(ApiError);
      await expect(cipher1.decrypt('v2:abc:def')).rejects.toThrow(ApiError);
    });
  });

  describe('JwtTokenSigner', () => {
    const secret = 'jwt-signing-secret-must-be-at-least-32-bytes';
    const issuer = 'https://janbo.example.com';

    it('15分有効期限の Access Token を署名・検証できる', async () => {
      const signer = new JwtTokenSigner(secret, issuer);
      const issuedAt = new UtcTimestamp('2026-04-01T12:00:00.000Z');
      const signed = await signer.signAccessToken('user-123', issuedAt);

      expect(signed.expiresAt.toIsoString()).toBe('2026-04-01T12:15:00.000Z');

      const verified = await signer.verifyAccessToken(
        signed.token,
        new UtcTimestamp('2026-04-01T12:14:59.000Z'),
      );
      expect(verified.userId).toBe('user-123');
      expect(verified.issuer).toBe(issuer);
      expect(verified.jti).toBe(signed.jti);
      expect(verified.issuedAt.toIsoString()).toBe('2026-04-01T12:00:00.000Z');
      expect(verified.expiresAt.toIsoString()).toBe('2026-04-01T12:15:00.000Z');
    });

    it('期限切れ・署名改ざん・alg=none・発行者不一致を 401 ApiError で拒否する', async () => {
      const signer = new JwtTokenSigner(secret, issuer);
      const issuedAt = new UtcTimestamp('2026-04-01T12:00:00.000Z');
      const signed = await signer.signAccessToken('user-123', issuedAt);

      // ちょうど15分後（exp == now）で期限切れ
      await expect(
        signer.verifyAccessToken(signed.token, new UtcTimestamp('2026-04-01T12:15:00.000Z')),
      ).rejects.toMatchObject({ status: 401, code: 'ACCESS_TOKEN_EXPIRED' });

      // ペイロード改ざん
      const [h, p, s] = signed.token.split('.');
      const tamperedPayload = new Base64UrlBytes(
        new TextEncoder().encode(
          JSON.stringify({
            sub: 'admin-999',
            iss: issuer,
            iat: issuedAt.toEpochSeconds(),
            exp: issuedAt.toEpochSeconds() + 900,
            jti: signed.jti,
          }),
        ),
      ).toBase64Url();
      await expect(signer.verifyAccessToken(`${h}.${tamperedPayload}.${s}`, issuedAt)).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_ACCESS_TOKEN',
      });

      // alg: none 攻撃
      const algNoneHeader = new Base64UrlBytes(
        new TextEncoder().encode(JSON.stringify({ alg: 'none', typ: 'JWT' })),
      ).toBase64Url();
      await expect(signer.verifyAccessToken(`${algNoneHeader}.${p}.`, issuedAt)).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_ACCESS_TOKEN',
      });

      // 別発行者で検証
      const otherIssuerSigner = new JwtTokenSigner(secret, 'https://other.example.com');
      await expect(otherIssuerSigner.verifyAccessToken(signed.token, issuedAt)).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_ACCESS_TOKEN',
      });

      // 秘密鍵長不足は 500
      expect(() => new JwtTokenSigner('short-secret', issuer)).toThrow(ApiError);
    });
  });
});
