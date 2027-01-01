import { describe, expect, it } from 'vitest';
import { ApiError } from '../../src/errors/ApiError.js';
import { LiveAppleIdentityClient } from '../../src/external/LiveAppleIdentityClient.js';
import { ResendEmailSender } from '../../src/external/ResendEmailSender.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import { Base64UrlBytes } from '../../src/values/Base64UrlBytes.js';
import { EmailAddress } from '../../src/values/EmailAddress.js';
import { OtpCode } from '../../src/values/OtpCode.js';
import { UtcTimestamp } from '../../src/values/UtcTimestamp.js';

describe('外部連携クライアント（Resend / Apple JWKS RS256・ES256）およびレート制限検証', () => {
  describe('ResendEmailSender', () => {
    it('Resend API へ Bearer 認証と6桁コード本文を POST し、HTTP 500 や通信失敗時は 503 で停止する', async () => {
      let capturedUrl = '';
      let capturedAuth = '';
      let capturedBody: Record<string, unknown> = {};

      const okFetcher: typeof fetch = async (input, init) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        const headers = new Headers(init?.headers);
        capturedAuth = headers.get('Authorization') ?? '';
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: 'email_123' }), { status: 200 });
      };

      const sender = new ResendEmailSender(
        're_test_api_key',
        new EmailAddress('noreply@mail.jantaku.app'),
        'https://api.resend.com/emails',
        okFetcher,
      );
      await sender.sendOtpEmail(new EmailAddress('taro@example.com'), new OtpCode('482910'), 10);

      expect(capturedUrl).toBe('https://api.resend.com/emails');
      expect(capturedAuth).toBe('Bearer re_test_api_key');
      expect(capturedBody.to).toEqual(['taro@example.com']);
      expect(String(capturedBody.text)).toContain('482910');
      expect(String(capturedBody.text)).toContain('10分');

      const fail500Sender = new ResendEmailSender(
        're_test_api_key',
        new EmailAddress('noreply@mail.jantaku.app'),
        'https://api.resend.com/emails',
        async () => new Response('upstream error', { status: 500 }),
      );
      await expect(
        fail500Sender.sendOtpEmail(new EmailAddress('taro@example.com'), new OtpCode('111111'), 10),
      ).rejects.toMatchObject({ status: 503, code: 'EMAIL_DELIVERY_FAILED' });

      const networkFailSender = new ResendEmailSender(
        're_test_api_key',
        new EmailAddress('noreply@mail.jantaku.app'),
        'https://api.resend.com/emails',
        async () => {
          throw new Error('network down');
        },
      );
      await expect(
        networkFailSender.sendOtpEmail(new EmailAddress('taro@example.com'), new OtpCode('111111'), 10),
      ).rejects.toMatchObject({ status: 503, code: 'EMAIL_DELIVERY_FAILED' });
    });

    it('Cloudflare Workers 互換の this 束縛厳格 fetch を渡しても Illegal invocation を起こさず送信できる', async () => {
      const strictReceiverFetch = async function (this: unknown): Promise<Response> {
        if (this !== undefined && this !== globalThis) {
          throw new TypeError('Illegal invocation');
        }
        return new Response(JSON.stringify({ id: 'email_strict' }), { status: 200 });
      } as typeof fetch;

      const sender = new ResendEmailSender(
        're_test_api_key',
        new EmailAddress('noreply@mail.jantaku.app'),
        'https://api.resend.com/emails',
        strictReceiverFetch,
      );
      await expect(
        sender.sendOtpEmail(new EmailAddress('taro@example.com'), new OtpCode('654321'), 10),
      ).resolves.toBeUndefined();

      const ecPair = (await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify'],
      )) as CryptoKeyPair;
      const pkcs8 = new Uint8Array(
        (await crypto.subtle.exportKey('pkcs8', ecPair.privateKey)) as ArrayBuffer,
      );
      let binary = '';
      for (let i = 0; i < pkcs8.length; i += 1) {
        binary += String.fromCharCode(pkcs8[i]!);
      }
      const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(binary)}\n-----END PRIVATE KEY-----`;

      const strictAppleFetch = async function (this: unknown, input: RequestInfo | URL): Promise<Response> {
        if (this !== undefined && this !== globalThis) {
          throw new TypeError('Illegal invocation');
        }
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/auth/token')) {
          return new Response(JSON.stringify({ refresh_token: 'apple_rt_strict' }), { status: 200 });
        }
        return new Response('', { status: 200 });
      } as typeof fetch;

      const appleClient = new LiveAppleIdentityClient(
        'TEAM123456',
        'KEY1234567',
        pem,
        'https://appleid.apple.com/auth/keys',
        'https://appleid.apple.com/auth/token',
        strictAppleFetch,
        'https://appleid.apple.com/auth/revoke',
      );
      const now = new UtcTimestamp('2026-04-01T12:00:00.000Z');
      await expect(
        appleClient.exchangeAuthorizationCode('auth_code_strict', 'io.github.shogokatogh.tenbako', now),
      ).resolves.toBe('apple_rt_strict');
      await expect(
        appleClient.revokeRefreshToken('apple_rt_strict', 'io.github.shogokatogh.tenbako', now),
      ).resolves.toBeUndefined();
    });
  });

  describe('LiveAppleIdentityClient（実 RS256 鍵ペア署名検証 ＋ 実 ES256 client_secret 交換検証）', () => {
    it('実 RS256 鍵ペアで署名した Apple ID Token を JWKS で検証し、非公開リレーメール・改ざん・期限切れ・aud/iss 不正を正確に判定する', async () => {
      const rsaPair = (await crypto.subtle.generateKey(
        {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['sign', 'verify'],
      )) as CryptoKeyPair;
      const publicJwk = (await crypto.subtle.exportKey('jwk', rsaPair.publicKey)) as JsonWebKey;
      const kid = 'apple-test-kid-1';
      const now = new UtcTimestamp('2026-04-01T12:00:00.000Z');

      const signRs256Jwt = async (
        header: Record<string, unknown>,
        payload: Record<string, unknown>,
      ): Promise<string> => {
        const headerPart = new Base64UrlBytes(
          new TextEncoder().encode(JSON.stringify(header)),
        ).toBase64Url();
        const payloadPart = new Base64UrlBytes(
          new TextEncoder().encode(JSON.stringify(payload)),
        ).toBase64Url();
        const signingInput = new Base64UrlBytes(
          new TextEncoder().encode(`${headerPart}.${payloadPart}`),
        );
        const sig = await crypto.subtle.sign(
          'RSASSA-PKCS1-v1_5',
          rsaPair.privateKey,
          signingInput.toArrayBuffer(),
        );
        return `${headerPart}.${payloadPart}.${new Base64UrlBytes(new Uint8Array(sig)).toBase64Url()}`;
      };

      const jwksFetcher: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            keys: [{ ...publicJwk, kid, alg: 'RS256', use: 'sig' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );

      const client = new LiveAppleIdentityClient(
        'TEAM123456',
        'KEY1234567',
        '-----BEGIN PRIVATE KEY-----\nDUMMY\n-----END PRIVATE KEY-----',
        'https://appleid.apple.com/auth/keys',
        'https://appleid.apple.com/auth/token',
        jwksFetcher,
      );

      // 1. 正常検証（Apple 非公開リレーメール）
      const validToken = await signRs256Jwt(
        { alg: 'RS256', kid, typ: 'JWT' },
        {
          iss: 'https://appleid.apple.com',
          aud: 'io.github.shogokatogh.tenbako',
          sub: 'apple-sub-real-001',
          iat: now.toEpochSeconds(),
          exp: now.toEpochSeconds() + 600,
          email: 'RelayUser123@privaterelay.appleid.com',
          email_verified: 'true',
          is_private_email: 'true',
        },
      );
      const verified = await client.verifyIdToken(
        validToken,
        ['io.github.shogokatogh.tenbako', 'io.github.shogokatogh.tenbako.web'],
        now,
      );
      expect(verified.subjectId).toBe('apple-sub-real-001');
      expect(verified.audience).toBe('io.github.shogokatogh.tenbako');
      expect(verified.email?.toString()).toBe('relayuser123@privaterelay.appleid.com');
      expect(verified.emailVerified).toBe(true);
      expect(verified.isPrivateEmail).toBe(true);

      // 1.5 email_verified が false の場合は未検証（emailVerified: false）として判定される
      const unverifiedToken = await signRs256Jwt(
        { alg: 'RS256', kid, typ: 'JWT' },
        {
          iss: 'https://appleid.apple.com',
          aud: 'io.github.shogokatogh.tenbako',
          sub: 'apple-sub-unverified',
          iat: now.toEpochSeconds(),
          exp: now.toEpochSeconds() + 600,
          email: 'unverified@example.com',
          email_verified: false,
          is_private_email: false,
        },
      );
      const unverified = await client.verifyIdToken(
        unverifiedToken,
        ['io.github.shogokatogh.tenbako'],
        now,
      );
      expect(unverified.email?.toString()).toBe('unverified@example.com');
      expect(unverified.emailVerified).toBe(false);
      expect(unverified.isPrivateEmail).toBe(false);

      // 2. 署名改ざん → 401
      const parts = validToken.split('.');
      const tamperedPayload = new Base64UrlBytes(
        new TextEncoder().encode(
          JSON.stringify({
            iss: 'https://appleid.apple.com',
            aud: 'io.github.shogokatogh.tenbako',
            sub: 'attacker-sub',
            iat: now.toEpochSeconds(),
            exp: now.toEpochSeconds() + 600,
          }),
        ),
      ).toBase64Url();
      await expect(
        client.verifyIdToken(
          `${parts[0]}.${tamperedPayload}.${parts[2]}`,
          ['io.github.shogokatogh.tenbako'],
          now,
        ),
      ).rejects.toMatchObject({ status: 401, code: 'INVALID_APPLE_ID_TOKEN' });

      // 3. 期限切れ → 401
      await expect(
        client.verifyIdToken(
          validToken,
          ['io.github.shogokatogh.tenbako'],
          now.addSeconds(600),
        ),
      ).rejects.toMatchObject({ status: 401, code: 'INVALID_APPLE_ID_TOKEN' });

      // 4. aud 不一致 → 401
      await expect(
        client.verifyIdToken(validToken, ['io.github.other.app'], now),
      ).rejects.toMatchObject({ status: 401, code: 'INVALID_APPLE_ID_TOKEN' });

      // 5. iss 不一致 → 401
      const badIssToken = await signRs256Jwt(
        { alg: 'RS256', kid, typ: 'JWT' },
        {
          iss: 'https://evil.example.com',
          aud: 'io.github.shogokatogh.tenbako',
          sub: 'apple-sub-real-001',
          iat: now.toEpochSeconds(),
          exp: now.toEpochSeconds() + 600,
        },
      );
      await expect(
        client.verifyIdToken(badIssToken, ['io.github.shogokatogh.tenbako'], now),
      ).rejects.toMatchObject({ status: 401, code: 'INVALID_APPLE_ID_TOKEN' });

      // 6. JWKS 障害 → 503
      const brokenJwksClient = new LiveAppleIdentityClient(
        'TEAM123456',
        'KEY1234567',
        '-----BEGIN PRIVATE KEY-----\nDUMMY\n-----END PRIVATE KEY-----',
        'https://appleid.apple.com/auth/keys',
        'https://appleid.apple.com/auth/token',
        async () => new Response('down', { status: 503 }),
      );
      await expect(
        brokenJwksClient.verifyIdToken(validToken, ['io.github.shogokatogh.tenbako'], now),
      ).rejects.toMatchObject({ status: 503, code: 'APPLE_IDENTITY_UNAVAILABLE' });
    });

    it('実 P-256 秘密鍵から ES256 client_secret JWT を署名して認可コードを交換し、400→401・500→503 で停止する', async () => {
      const ecPair = (await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify'],
      )) as CryptoKeyPair;
      const pkcs8Buffer = (await crypto.subtle.exportKey('pkcs8', ecPair.privateKey)) as ArrayBuffer;
      const b64 = new Base64UrlBytes(new Uint8Array(pkcs8Buffer))
        .toBase64Url()
        .replace(/-/g, '+')
        .replace(/_/g, '/');
      const paddedB64 = `${b64}${'='.repeat((4 - (b64.length % 4)) % 4)}`;
      const pem = `-----BEGIN PRIVATE KEY-----\n${paddedB64}\n-----END PRIVATE KEY-----`;

      let receivedClientSecret = '';
      let receivedCode = '';
      let receivedClientId = '';
      const tokenFetcher: typeof fetch = async (_input, init) => {
        const params = new URLSearchParams(String(init?.body ?? ''));
        receivedClientSecret = params.get('client_secret') ?? '';
        receivedCode = params.get('code') ?? '';
        receivedClientId = params.get('client_id') ?? '';
        return new Response(
          JSON.stringify({
            access_token: 'apple_access_dummy',
            refresh_token: 'apple_refresh_real_value',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      };

      const now = new UtcTimestamp('2026-04-01T12:00:00.000Z');
      const client = new LiveAppleIdentityClient(
        'TEAM123456',
        'KEY9876543',
        pem,
        'https://appleid.apple.com/auth/keys',
        'https://appleid.apple.com/auth/token',
        tokenFetcher,
      );

      const refreshToken = await client.exchangeAuthorizationCode(
        'auth_code_xyz',
        'io.github.shogokatogh.tenbako',
        now,
      );
      expect(refreshToken).toBe('apple_refresh_real_value');
      expect(receivedCode).toBe('auth_code_xyz');
      expect(receivedClientId).toBe('io.github.shogokatogh.tenbako');

      // 生成された client_secret JWT を P-256 公開鍵で実検証する
      const [hPart, pPart, sPart] = receivedClientSecret.split('.');
      const header = JSON.parse(new Base64UrlBytes(hPart ?? '').toUtf8String()) as Record<
        string,
        unknown
      >;
      const payload = JSON.parse(new Base64UrlBytes(pPart ?? '').toUtf8String()) as Record<
        string,
        unknown
      >;
      expect(header).toEqual({ alg: 'ES256', kid: 'KEY9876543', typ: 'JWT' });
      expect(payload.iss).toBe('TEAM123456');
      expect(payload.aud).toBe('https://appleid.apple.com');
      expect(payload.sub).toBe('io.github.shogokatogh.tenbako');

      const es256Verified = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        ecPair.publicKey,
        new Base64UrlBytes(sPart ?? '').toArrayBuffer(),
        new Base64UrlBytes(new TextEncoder().encode(`${hPart}.${pPart}`)).toArrayBuffer(),
      );
      expect(es256Verified).toBe(true);

      // 400 (invalid_grant) → 401
      const badCodeClient = new LiveAppleIdentityClient(
        'TEAM123456',
        'KEY9876543',
        pem,
        'https://appleid.apple.com/auth/keys',
        'https://appleid.apple.com/auth/token',
        async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
      );
      await expect(
        badCodeClient.exchangeAuthorizationCode('bad', 'io.github.shogokatogh.tenbako', now),
      ).rejects.toMatchObject({ status: 401, code: 'INVALID_APPLE_AUTH_CODE' });

      // 500 → 503
      const serverErrClient = new LiveAppleIdentityClient(
        'TEAM123456',
        'KEY9876543',
        pem,
        'https://appleid.apple.com/auth/keys',
        'https://appleid.apple.com/auth/token',
        async () => new Response('error', { status: 502 }),
      );
      await expect(
        serverErrClient.exchangeAuthorizationCode('code', 'io.github.shogokatogh.tenbako', now),
      ).rejects.toMatchObject({ status: 503, code: 'APPLE_IDENTITY_UNAVAILABLE' });

      // /auth/revoke 正常呼び出し（ES256 client_secret 署名検証・フォーム項目検証）および 500 障害時 503
      let revokeUrlCalled = '';
      let revokeForm = new URLSearchParams();
      const revokeOkClient = new LiveAppleIdentityClient(
        'TEAM123456',
        'KEY9876543',
        pem,
        'https://appleid.apple.com/auth/keys',
        'https://appleid.apple.com/auth/token',
        async (input, init) => {
          revokeUrlCalled = typeof input === 'string' ? input : input.toString();
          revokeForm = new URLSearchParams(String(init?.body ?? ''));
          return new Response('', { status: 200 });
        },
        'https://appleid.apple.com/auth/revoke',
      );
      await revokeOkClient.revokeRefreshToken(
        'apple_rt_to_revoke',
        'io.github.shogokatogh.tenbako',
        now,
      );
      expect(revokeUrlCalled).toBe('https://appleid.apple.com/auth/revoke');
      expect(revokeForm.get('client_id')).toBe('io.github.shogokatogh.tenbako');
      expect(revokeForm.get('token')).toBe('apple_rt_to_revoke');
      expect(revokeForm.get('token_type_hint')).toBe('refresh_token');
      const [rh, rp, rs] = (revokeForm.get('client_secret') ?? '').split('.');
      const revokeSecretVerified = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        ecPair.publicKey,
        new Base64UrlBytes(rs ?? '').toArrayBuffer(),
        new Base64UrlBytes(new TextEncoder().encode(`${rh}.${rp}`)).toArrayBuffer(),
      );
      expect(revokeSecretVerified).toBe(true);

      const revokeFailClient = new LiveAppleIdentityClient(
        'TEAM123456',
        'KEY9876543',
        pem,
        'https://appleid.apple.com/auth/keys',
        'https://appleid.apple.com/auth/token',
        async () => new Response('revoke error', { status: 500 }),
        'https://appleid.apple.com/auth/revoke',
      );
      await expect(
        revokeFailClient.revokeRefreshToken(
          'apple_rt_to_revoke',
          'io.github.shogokatogh.tenbako',
          now,
        ),
      ).rejects.toMatchObject({ status: 503, code: 'APPLE_REVOKE_FAILED' });
    });
  });

  describe('InMemoryRateLimiter', () => {
    it('ウィンドウ内上限を超過すると 429 を送出し、ウィンドウ経過後は再び許可する', () => {
      const limiter = new InMemoryRateLimiter();
      const base = new UtcTimestamp('2026-04-01T12:00:00.000Z');

      limiter.checkAndConsume('bucket:a', 2, 60, base);
      limiter.checkAndConsume('bucket:a', 2, 60, base.addSeconds(10));

      try {
        limiter.checkAndConsume('bucket:a', 2, 60, base.addSeconds(20));
        expect.unreachable('上限超過で 429 を送出する必要があります。');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(429);
        expect(apiError.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(apiError.details).toEqual({ retryAfterSeconds: 40 });
      }

      expect(() => limiter.checkAndConsume('bucket:a', 2, 60, base.addSeconds(60))).not.toThrow();
    });
  });
});
