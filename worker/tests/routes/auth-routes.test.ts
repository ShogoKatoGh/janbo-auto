import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { LiveAppleIdentityClient } from '../../src/external/LiveAppleIdentityClient.js';
import { WorkerRouter } from '../../src/router/WorkerRouter.js';
import { AesGcmCipher } from '../../src/security/AesGcmCipher.js';
import { InMemoryRateLimiter } from '../../src/security/InMemoryRateLimiter.js';
import { AppleRefreshCredential } from '../../src/values/AppleRefreshCredential.js';
import { Base64UrlBytes } from '../../src/values/Base64UrlBytes.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { RecordingEmailSender } from '../fakes/RecordingEmailSender.js';
import { StubAppleIdentityClient } from '../fakes/StubAppleIdentityClient.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';
import { SqliteDurableObjectNamespace } from '../harness/SqliteDurableObjectNamespace.js';

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

describe('認証 API 5エンドポイント実 SQLite 結合テスト', () => {
  let db: SqliteD1Database;
  let gateway: D1DatabaseGateway;
  let clock: FixedClock;
  let emailSender: RecordingEmailSender;
  let appleClient: StubAppleIdentityClient;
  let rateLimiter: InMemoryRateLimiter;
  let roomNamespace: SqliteDurableObjectNamespace;
  let env: WorkerEnv;
  let router: WorkerRouter;

  const postJson = async (
    path: string,
    payload: unknown,
    headers: Record<string, string> = {},
    targetRouter: WorkerRouter = router,
  ): Promise<Response> => {
    return targetRouter.handle(
      new Request(`https://jantaku.app${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.10',
          ...headers,
        },
        body: JSON.stringify(payload),
      }),
    );
  };

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    db.applyMigrationsDirectory();
    gateway = new D1DatabaseGateway(db);
    clock = new FixedClock('2026-04-01T12:00:00.000Z');
    emailSender = new RecordingEmailSender();
    appleClient = new StubAppleIdentityClient();
    rateLimiter = new InMemoryRateLimiter();
    roomNamespace = new SqliteDurableObjectNamespace(() => env, clock);
    env = {
      DB: db,
      GAME_SESSION_ROOM: roomNamespace,
      APP_PUBLIC_BASE_URL: 'https://jantaku.app',
      ALLOWED_CORS_ORIGINS: 'https://jantaku.app,http://localhost:8080',
      APPLE_BUNDLE_ID: 'io.github.shogokatogh.tenbako',
      APPLE_SERVICE_ID: 'io.github.shogokatogh.tenbako.web',
      RESEND_FROM_ADDRESS: 'noreply@mail.jantaku.app',
      JWT_SIGNING_SECRET: 'jwt-signing-secret-must-be-at-least-32-bytes',
      TOKEN_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      RESEND_API_KEY: 're_test_key',
      APPLE_TEAM_ID: 'TEAM123456',
      APPLE_KEY_ID: 'KEY1234567',
      APPLE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
    };
    router = new WorkerRouter(new WorkerConfig(env), {
      emailSender,
      appleIdentityClient: appleClient,
      rateLimiter,
      clock,
    });
  });

  afterEach(() => {
    roomNamespace.close();
    db.close();
  });

  it('メール OTP 発行・初回登録ログイン・再ログイン・使用済拒否が一貫して動作する', async () => {
    const reqRes = await postJson('/api/v1/auth/otp/request', {
      email: '  Taro@Example.COM  ',
    });
    expect(reqRes.status).toBe(202);
    const reqBody = (await reqRes.json()) as { challengeId: string; expiresAt: string };
    expect(reqBody.expiresAt).toBe('2026-04-01T12:10:00.000Z');

    const sent = emailSender.lastSent();
    expect(sent).not.toBeNull();
    expect(sent?.recipient).toBe('taro@example.com');
    expect(sent?.otpCode).toMatch(/^\d{6}$/);

    // D1 へ平文ではなくソルト付き SHA-256 ハッシュのみ保存されていること
    const storedOtp = await gateway.queryFirst<{
      OTP_CODE_HASH: string;
      ATTEMPT_COUNT: number;
      CONSUMED_DATETIME: string | null;
    }>(`SELECT OTP_CODE_HASH, ATTEMPT_COUNT, CONSUMED_DATETIME FROM T_EMAIL_OTP WHERE OTP_CHALLENGE_ID = ?`, [
      reqBody.challengeId,
    ]);
    expect(storedOtp?.OTP_CODE_HASH).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/);
    expect(storedOtp?.OTP_CODE_HASH).not.toContain(sent?.otpCode ?? '');
    expect(storedOtp?.ATTEMPT_COUNT).toBe(0);
    expect(storedOtp?.CONSUMED_DATETIME).toBeNull();

    // 不正 displayName（17文字）は OTP 消費前に 400 拒否され、CONSUMED_DATETIME が NULL のまま正しい表示名で再試行成功する
    const badDisplayNameRes = await postJson('/api/v1/auth/otp/verify', {
      challengeId: reqBody.challengeId,
      code: sent?.otpCode,
      deviceName: 'iPhone / Safari',
      displayName: '12345678901234567',
    });
    expect(badDisplayNameRes.status).toBe(400);
    expect(((await badDisplayNameRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_DISPLAY_NAME',
    );
    const otpAfterBadName = await gateway.queryFirst<{ CONSUMED_DATETIME: string | null }>(
      `SELECT CONSUMED_DATETIME FROM T_EMAIL_OTP WHERE OTP_CHALLENGE_ID = ?`,
      [reqBody.challengeId],
    );
    expect(otpAfterBadName?.CONSUMED_DATETIME).toBeNull();

    // 初回ログイン成功（新規アカウント作成）
    const verifyRes = await postJson('/api/v1/auth/otp/verify', {
      challengeId: reqBody.challengeId,
      code: sent?.otpCode,
      deviceName: 'iPhone / Safari',
      displayName: '麻雀太郎',
    });
    expect(verifyRes.status).toBe(200);
    const verifyBody = (await verifyRes.json()) as {
      accessToken: string;
      accessTokenExpiresAt: string;
      refreshToken: string;
      refreshTokenExpiresAt: string;
      isNewUser: boolean;
      user: { userId: string; friendCode: string; displayName: string; userStatus: string };
    };
    expect(verifyBody.isNewUser).toBe(true);
    expect(verifyBody.user.displayName).toBe('麻雀太郎');
    expect(verifyBody.user.userStatus).toBe('ACTIVE');
    expect(verifyBody.user.friendCode).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(verifyBody.accessTokenExpiresAt).toBe('2026-04-01T12:15:00.000Z');
    expect(verifyBody.refreshTokenExpiresAt).toBe('2026-05-01T12:00:00.000Z');

    // T_REFRESH_TOKEN に平文トークンが保存されていないこと
    const storedRefresh = await gateway.queryFirst<{ TOKEN_HASH: string }>(
      `SELECT TOKEN_HASH FROM T_REFRESH_TOKEN WHERE USER_ID = ?`,
      [verifyBody.user.userId],
    );
    expect(storedRefresh?.TOKEN_HASH).toMatch(/^[0-9a-f]{64}$/);
    expect(storedRefresh?.TOKEN_HASH).not.toBe(verifyBody.refreshToken);

    // 同一 OTP の再利用は 401 OTP_ALREADY_USED
    const reuseRes = await postJson('/api/v1/auth/otp/verify', {
      challengeId: reqBody.challengeId,
      code: sent?.otpCode,
      deviceName: 'iPhone / Safari',
    });
    expect(reuseRes.status).toBe(401);
    expect(((await reuseRes.json()) as { error: { code: string } }).error.code).toBe('OTP_ALREADY_USED');

    // 61秒後に再発行して既存ユーザー再ログイン（同一 USER_ID、isNewUser=false）
    clock.advanceSeconds(61);
    const req2 = await postJson('/api/v1/auth/otp/request', { email: 'taro@example.com' });
    expect(req2.status).toBe(202);
    const req2Body = (await req2.json()) as { challengeId: string };
    const verify2 = await postJson('/api/v1/auth/otp/verify', {
      challengeId: req2Body.challengeId,
      code: emailSender.lastSent()?.otpCode,
      deviceName: 'iPad / Safari',
    });
    expect(verify2.status).toBe(200);
    const verify2Body = (await verify2.json()) as {
      isNewUser: boolean;
      user: { userId: string };
    };
    expect(verify2Body.isNewUser).toBe(false);
    expect(verify2Body.user.userId).toBe(verifyBody.user.userId);
  });

  it('OTP 発行のレート制限（メールクールダウン・IP上限）および Resend 送信失敗時エラー停止を検証する', async () => {
    const first = await postJson('/api/v1/auth/otp/request', { email: 'a@example.com' });
    expect(first.status).toBe(202);

    // 60秒未満の再送は 429
    const cooldownHit = await postJson('/api/v1/auth/otp/request', { email: 'a@example.com' });
    expect(cooldownHit.status).toBe(429);
    expect(((await cooldownHit.json()) as { error: { code: string } }).error.code).toBe('RATE_LIMIT_EXCEEDED');

    // 同一 IP で別メールアドレスへ連続送信し 11回目で IP レート制限 429
    for (let i = 2; i <= 10; i += 1) {
      const res = await postJson('/api/v1/auth/otp/request', { email: `user${i}@example.com` });
      expect(res.status).toBe(202);
    }
    const ipLimitHit = await postJson('/api/v1/auth/otp/request', { email: 'user11@example.com' });
    expect(ipLimitHit.status).toBe(429);

    // Resend 送信失敗時は 503 で停止し、未送信 OTP レコードを残さない
    emailSender.setFail(true);
    const failRes = await postJson(
      '/api/v1/auth/otp/request',
      { email: 'fail@example.com' },
      { 'CF-Connecting-IP': '198.51.100.7' },
    );
    expect(failRes.status).toBe(503);
    expect(((await failRes.json()) as { error: { code: string } }).error.code).toBe('EMAIL_DELIVERY_FAILED');
    const leftover = await gateway.queryFirst<{ OTP_CHALLENGE_ID: string }>(
      `SELECT OTP_CHALLENGE_ID FROM T_EMAIL_OTP WHERE EMAIL_ADDRESS = ?`,
      ['fail@example.com'],
    );
    expect(leftover).toBeNull();
  });

  it('OTP 検証の試行上限5回・有効期限10分超過・DELETED ユーザー拒否を検証する', async () => {
    const req1 = await postJson('/api/v1/auth/otp/request', { email: 'limit@example.com' });
    const { challengeId: c1 } = (await req1.json()) as { challengeId: string };
    const correctCode = emailSender.lastSent()?.otpCode ?? '000000';
    const wrongCode = correctCode === '000000' ? '999999' : '000000';

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await postJson('/api/v1/auth/otp/verify', {
        challengeId: c1,
        code: wrongCode,
        deviceName: 'Web',
      });
      expect(res.status).toBe(401);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('INVALID_OTP');
    }

    // 6回目は正解コードを送っても 401 OTP_ATTEMPTS_EXCEEDED
    const lockedRes = await postJson('/api/v1/auth/otp/verify', {
      challengeId: c1,
      code: correctCode,
      deviceName: 'Web',
    });
    expect(lockedRes.status).toBe(401);
    expect(((await lockedRes.json()) as { error: { code: string } }).error.code).toBe(
      'OTP_ATTEMPTS_EXCEEDED',
    );

    // 10分超過の期限切れ → 401 OTP_EXPIRED
    const req2 = await postJson('/api/v1/auth/otp/request', { email: 'expire@example.com' });
    const { challengeId: c2 } = (await req2.json()) as { challengeId: string };
    const c2Code = emailSender.lastSent()?.otpCode ?? '000000';
    clock.advanceSeconds(600);
    const expiredRes = await postJson('/api/v1/auth/otp/verify', {
      challengeId: c2,
      code: c2Code,
      deviceName: 'Web',
    });
    expect(expiredRes.status).toBe(401);
    expect(((await expiredRes.json()) as { error: { code: string } }).error.code).toBe('OTP_EXPIRED');

    // DELETED ユーザーの OTP 再ログインは 401 ACCOUNT_DELETED
    const req3 = await postJson('/api/v1/auth/otp/request', { email: 'deleted@example.com' });
    const { challengeId: c3 } = (await req3.json()) as { challengeId: string };
    const createdRes = await postJson('/api/v1/auth/otp/verify', {
      challengeId: c3,
      code: emailSender.lastSent()?.otpCode,
      deviceName: 'Web',
    });
    const created = (await createdRes.json()) as { user: { userId: string } };
    await gateway.execute(
      `UPDATE M_USER SET USER_STATUS = 'DELETED', DELETED_DATETIME = ? WHERE USER_ID = ?`,
      [clock.now().toIsoString(), created.user.userId],
    );
    clock.advanceSeconds(61);
    const req4 = await postJson('/api/v1/auth/otp/request', { email: 'deleted@example.com' });
    const { challengeId: c4 } = (await req4.json()) as { challengeId: string };
    const deletedLoginRes = await postJson('/api/v1/auth/otp/verify', {
      challengeId: c4,
      code: emailSender.lastSent()?.otpCode,
      deviceName: 'Web',
    });
    expect(deletedLoginRes.status).toBe(401);
    expect(((await deletedLoginRes.json()) as { error: { code: string } }).error.code).toBe(
      'ACCOUNT_DELETED',
    );
  });

  it('Sign in with Apple は実 RS256 署名検証と AES-GCM 暗号化保存を行い、検証済み同一メール自動統合・非公開/未検証の分離・明示追加連携・409 競合を制御する', async () => {
    // 本物の RS256 鍵ペアで Apple ID Token を署名し LiveAppleIdentityClient 経由で結合検証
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
    const ecPair = (await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const pkcs8 = (await crypto.subtle.exportKey('pkcs8', ecPair.privateKey)) as ArrayBuffer;
    const b64 = new Base64UrlBytes(new Uint8Array(pkcs8))
      .toBase64Url()
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    const pem = `-----BEGIN PRIVATE KEY-----\n${b64}${'='.repeat((4 - (b64.length % 4)) % 4)}\n-----END PRIVATE KEY-----`;

    const signAppleIdToken = async (payload: Record<string, unknown>): Promise<string> => {
      const headerPart = new Base64UrlBytes(
        new TextEncoder().encode(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })),
      ).toBase64Url();
      const payloadPart = new Base64UrlBytes(
        new TextEncoder().encode(JSON.stringify(payload)),
      ).toBase64Url();
      const sigBuf = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        rsaPair.privateKey,
        new Base64UrlBytes(new TextEncoder().encode(`${headerPart}.${payloadPart}`)).toArrayBuffer(),
      );
      return `${headerPart}.${payloadPart}.${new Base64UrlBytes(new Uint8Array(sigBuf)).toBase64Url()}`;
    };

    const realAppleIdToken = await signAppleIdToken({
      iss: 'https://appleid.apple.com',
      aud: 'io.github.shogokatogh.tenbako',
      sub: 'apple-sub-001',
      iat: clock.now().toEpochSeconds(),
      exp: clock.now().toEpochSeconds() + 600,
      email: 'shared@example.com',
      email_verified: true,
      is_private_email: false,
    });
    const privateAppleIdToken = await signAppleIdToken({
      iss: 'https://appleid.apple.com',
      aud: 'io.github.shogokatogh.tenbako',
      sub: 'apple-sub-private',
      iat: clock.now().toEpochSeconds(),
      exp: clock.now().toEpochSeconds() + 600,
      email: 'relay999@privaterelay.appleid.com',
      email_verified: true,
      is_private_email: true,
    });
    const unverifiedAppleIdToken = await signAppleIdToken({
      iss: 'https://appleid.apple.com',
      aud: 'io.github.shogokatogh.tenbako',
      sub: 'apple-sub-unverified',
      iat: clock.now().toEpochSeconds(),
      exp: clock.now().toEpochSeconds() + 600,
      email: 'unverified@example.com',
      email_verified: false,
      is_private_email: false,
    });
    const reverseAppleIdToken = await signAppleIdToken({
      iss: 'https://appleid.apple.com',
      aud: 'io.github.shogokatogh.tenbako',
      sub: 'apple-sub-reverse',
      iat: clock.now().toEpochSeconds(),
      exp: clock.now().toEpochSeconds() + 600,
      email: 'reverse@example.com',
      email_verified: true,
      is_private_email: false,
    });

    const liveAppleClient = new LiveAppleIdentityClient(
      'TEAM123456',
      'KEY1234567',
      pem,
      'https://appleid.apple.com/auth/keys',
      'https://appleid.apple.com/auth/token',
      async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/auth/keys')) {
          return new Response(JSON.stringify({ keys: [{ ...publicJwk, kid: 'k1', alg: 'RS256' }] }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ refresh_token: 'apple_rt_secret_plain_001' }), {
          status: 200,
        });
      },
    );

    const liveRouter = new WorkerRouter(new WorkerConfig(env), {
      emailSender,
      appleIdentityClient: liveAppleClient,
      rateLimiter,
      clock,
    });

    // 1. まず EMAIL_OTP で shared@example.com のユーザーAを作成
    const otpReqA = await postJson('/api/v1/auth/otp/request', { email: 'shared@example.com' }, {}, liveRouter);
    const { challengeId: cA } = (await otpReqA.json()) as { challengeId: string };
    const otpVerifyA = await postJson(
      '/api/v1/auth/otp/verify',
      { challengeId: cA, code: emailSender.lastSent()?.otpCode, deviceName: 'Web', displayName: 'ユーザーA' },
      {},
      liveRouter,
    );
    expect(otpVerifyA.status).toBe(200);
    const userA = (await otpVerifyA.json()) as { accessToken: string; user: { userId: string } };

    // 1.5 不正 displayName（17文字）は Apple 認可コード交換前に 400 で拒否されること
    const badAppleName = await postJson(
      '/api/v1/auth/apple',
      {
        idToken: realAppleIdToken,
        authorizationCode: 'apple_auth_code_not_used',
        deviceName: 'iOS App',
        displayName: '12345678901234567',
      },
      {},
      liveRouter,
    );
    expect(badAppleName.status).toBe(400);
    expect(((await badAppleName.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_DISPLAY_NAME',
    );

    // 2. 未ログインで検証済み同一実メール shared@example.com の Apple ログイン → ユーザーAへ自動統合されること
    const appleAutoLinked = await postJson(
      '/api/v1/auth/apple',
      {
        idToken: realAppleIdToken,
        authorizationCode: 'apple_auth_code_1',
        deviceName: 'iOS App',
        displayName: 'ユーザーB',
      },
      {},
      liveRouter,
    );
    expect(appleAutoLinked.status).toBe(200);
    const linkedBody = (await appleAutoLinked.json()) as {
      accessToken: string;
      isNewUser: boolean;
      user: { userId: string };
    };
    expect(linkedBody.isNewUser).toBe(false);
    expect(linkedBody.user.userId).toBe(userA.user.userId);

    // M_USER_AUTH.APPLE_REFRESH_TOKEN_ENC が AES-GCM 暗号化保存され復号可能であること
    const storedAppleAuth = await gateway.queryFirst<{ APPLE_REFRESH_TOKEN_ENC: string }>(
      `SELECT APPLE_REFRESH_TOKEN_ENC FROM M_USER_AUTH WHERE AUTH_PROVIDER_TYPE = 'APPLE' AND PROVIDER_SUBJECT_ID = ?`,
      ['apple-sub-001'],
    );
    expect(storedAppleAuth?.APPLE_REFRESH_TOKEN_ENC).toMatch(/^v1:/);
    expect(storedAppleAuth?.APPLE_REFRESH_TOKEN_ENC).not.toContain('apple_rt_secret_plain_001');
    const decrypted = await new AesGcmCipher(TEST_ENCRYPTION_KEY).decrypt(
      storedAppleAuth?.APPLE_REFRESH_TOKEN_ENC ?? '',
    );
    const credential = new AppleRefreshCredential(decrypted);
    expect(credential.clientId).toBe('io.github.shogokatogh.tenbako');
    expect(credential.refreshToken).toBe('apple_rt_secret_plain_001');

    // 2.5 非公開リレーメールは自動統合されず別ユーザーBとして作成されること
    const applePrivateLogin = await postJson(
      '/api/v1/auth/apple',
      {
        idToken: privateAppleIdToken,
        authorizationCode: 'apple_auth_code_private',
        deviceName: 'iOS Private',
        displayName: '非公開ユーザー',
      },
      {},
      liveRouter,
    );
    expect(applePrivateLogin.status).toBe(200);
    const userB = (await applePrivateLogin.json()) as {
      accessToken: string;
      isNewUser: boolean;
      user: { userId: string };
    };
    expect(userB.isNewUser).toBe(true);
    expect(userB.user.userId).not.toBe(userA.user.userId);

    // 2.6 email_verified: false の Apple トークンは同一メールの既存 EMAIL_OTP ユーザーへ自動統合されないこと
    const otpReqUnv = await postJson('/api/v1/auth/otp/request', { email: 'unverified@example.com' }, {}, liveRouter);
    const { challengeId: cUnv } = (await otpReqUnv.json()) as { challengeId: string };
    const otpVerifyUnv = await postJson(
      '/api/v1/auth/otp/verify',
      { challengeId: cUnv, code: emailSender.lastSent()?.otpCode, deviceName: 'Web' },
      {},
      liveRouter,
    );
    const userUnv = (await otpVerifyUnv.json()) as { user: { userId: string } };
    const appleUnvRes = await postJson(
      '/api/v1/auth/apple',
      {
        idToken: unverifiedAppleIdToken,
        authorizationCode: 'apple_auth_code_unv',
        deviceName: 'iOS Unv',
      },
      {},
      liveRouter,
    );
    expect(appleUnvRes.status).toBe(200);
    const appleUnvBody = (await appleUnvRes.json()) as { isNewUser: boolean; user: { userId: string } };
    expect(appleUnvBody.isNewUser).toBe(true);
    expect(appleUnvBody.user.userId).not.toBe(userUnv.user.userId);

    // 2.7 逆方向: 先に Apple（メール共有）で作成 → 後から同一メールで EMAIL_OTP ログインすると自動統合されること
    const appleRevRes = await postJson(
      '/api/v1/auth/apple',
      {
        idToken: reverseAppleIdToken,
        authorizationCode: 'apple_auth_code_rev',
        deviceName: 'iOS Rev',
        displayName: '逆順ユーザー',
      },
      {},
      liveRouter,
    );
    expect(appleRevRes.status).toBe(200);
    const appleRevBody = (await appleRevRes.json()) as { isNewUser: boolean; user: { userId: string } };
    expect(appleRevBody.isNewUser).toBe(true);
    const otpReqRev = await postJson('/api/v1/auth/otp/request', { email: 'reverse@example.com' }, {}, liveRouter);
    const { challengeId: cRev } = (await otpReqRev.json()) as { challengeId: string };
    const otpVerifyRev = await postJson(
      '/api/v1/auth/otp/verify',
      { challengeId: cRev, code: emailSender.lastSent()?.otpCode, deviceName: 'Web Rev' },
      {},
      liveRouter,
    );
    expect(otpVerifyRev.status).toBe(200);
    const otpRevBody = (await otpVerifyRev.json()) as { isNewUser: boolean; user: { userId: string } };
    expect(otpRevBody.isNewUser).toBe(false);
    expect(otpRevBody.user.userId).toBe(appleRevBody.user.userId);

    // 3. ユーザーB（Bearer 付）が既にユーザーAへ紐づく apple-sub-001 を追加連携しようとすると 409 Conflict
    const conflictLink = await postJson(
      '/api/v1/auth/apple',
      { idToken: realAppleIdToken, authorizationCode: 'apple_auth_code_2' },
      { Authorization: `Bearer ${userB.accessToken}` },
      liveRouter,
    );
    expect(conflictLink.status).toBe(409);
    expect(((await conflictLink.json()) as { error: { code: string } }).error.code).toBe(
      'AUTH_PROVIDER_ALREADY_LINKED',
    );

    // 4. ユーザーB（Bearer 付）が未登録メール extra@example.com を OTP で明示的追加連携 → 200 OK
    const otpReqLink = await postJson('/api/v1/auth/otp/request', { email: 'extra@example.com' }, {}, liveRouter);
    const { challengeId: cLink } = (await otpReqLink.json()) as { challengeId: string };
    const linkEmailRes = await postJson(
      '/api/v1/auth/otp/verify',
      { challengeId: cLink, code: emailSender.lastSent()?.otpCode },
      { Authorization: `Bearer ${userB.accessToken}` },
      liveRouter,
    );
    expect(linkEmailRes.status).toBe(200);
    const linkBody = (await linkEmailRes.json()) as {
      linked: boolean;
      provider: string;
      user: { userId: string };
    };
    expect(linkBody.linked).toBe(true);
    expect(linkBody.provider).toBe('EMAIL_OTP');
    expect(linkBody.user.userId).toBe(userB.user.userId);

    // 5. ユーザーB（Bearer 付）がユーザーAの既紐づけメール shared@example.com を追加連携 → 409 Conflict
    clock.advanceSeconds(61);
    const otpReqConflict = await postJson(
      '/api/v1/auth/otp/request',
      { email: 'shared@example.com' },
      {},
      liveRouter,
    );
    const { challengeId: cConflict } = (await otpReqConflict.json()) as { challengeId: string };
    const conflictEmailLink = await postJson(
      '/api/v1/auth/otp/verify',
      { challengeId: cConflict, code: emailSender.lastSent()?.otpCode },
      { Authorization: `Bearer ${userB.accessToken}` },
      liveRouter,
    );
    expect(conflictEmailLink.status).toBe(409);
    expect(((await conflictEmailLink.json()) as { error: { code: string } }).error.code).toBe(
      'AUTH_PROVIDER_ALREADY_LINKED',
    );
  });

  it('Refresh Token ローテーション・失効済再利用検知による全端末即時失効・DELETED ユーザー 401 を検証する', async () => {
    appleClient.register({
      idToken: 'stub-apple-token-1',
      subjectId: 'apple-sub-rot',
      audience: 'io.github.shogokatogh.tenbako',
      email: 'rot@privaterelay.appleid.com',
      isPrivateEmail: true,
      refreshToken: 'apple_rt_rot',
    });

    // 端末1・端末2の2セッションを確立
    const login1Res = await postJson('/api/v1/auth/apple', {
      idToken: 'stub-apple-token-1',
      authorizationCode: 'code:apple-sub-rot',
      deviceName: 'iPhone 1',
    });
    expect(login1Res.status).toBe(200);
    const session1 = (await login1Res.json()) as {
      accessToken: string;
      refreshToken: string;
      user: { userId: string };
    };

    const login2Res = await postJson('/api/v1/auth/apple', {
      idToken: 'stub-apple-token-1',
      authorizationCode: 'code:apple-sub-rot',
      deviceName: 'iPad 2',
    });
    expect(login2Res.status).toBe(200);
    const session2 = (await login2Res.json()) as { refreshToken: string };

    // 端末1の Refresh Token をローテーション
    clock.advanceSeconds(300);
    const rotRes = await postJson('/api/v1/auth/refresh', {
      refreshToken: session1.refreshToken,
    });
    expect(rotRes.status).toBe(200);
    const rotated = (await rotRes.json()) as {
      accessToken: string;
      refreshToken: string;
    };
    expect(rotated.refreshToken).not.toBe(session1.refreshToken);

    // 失効済みの旧トークン（session1.refreshToken）を再利用 → 401 REFRESH_TOKEN_REUSED かつ全端末の有効トークンが即時失効
    const reuseRes = await postJson('/api/v1/auth/refresh', {
      refreshToken: session1.refreshToken,
    });
    expect(reuseRes.status).toBe(401);
    expect(((await reuseRes.json()) as { error: { code: string } }).error.code).toBe(
      'REFRESH_TOKEN_REUSED',
    );

    const activeCount = await gateway.queryFirst<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM T_REFRESH_TOKEN WHERE USER_ID = ? AND REVOKED_DATETIME IS NULL`,
      [session1.user.userId],
    );
    expect(activeCount?.cnt).toBe(0);

    // 端末2のトークンも巻き込まれて失効済みのため 401
    const device2AfterRevoke = await postJson('/api/v1/auth/refresh', {
      refreshToken: session2.refreshToken,
    });
    expect(device2AfterRevoke.status).toBe(401);

    // DELETED ユーザーのトークン更新・Bearer 認証は 401 ACCOUNT_DELETED
    const login3Res = await postJson('/api/v1/auth/apple', {
      idToken: 'stub-apple-token-1',
      authorizationCode: 'code:apple-sub-rot',
      deviceName: 'iPhone 3',
    });
    const session3 = (await login3Res.json()) as { accessToken: string; refreshToken: string };
    await gateway.execute(
      `UPDATE M_USER SET USER_STATUS = 'DELETED', DELETED_DATETIME = ? WHERE USER_ID = ?`,
      [clock.now().toIsoString(), session1.user.userId],
    );
    const deletedRefresh = await postJson('/api/v1/auth/refresh', {
      refreshToken: session3.refreshToken,
    });
    expect(deletedRefresh.status).toBe(401);
    expect(((await deletedRefresh.json()) as { error: { code: string } }).error.code).toBe(
      'ACCOUNT_DELETED',
    );

    // 有効期限内の Access Token でも DELETED ユーザーの保護 API 呼出は 401 ACCOUNT_DELETED（STATE-M_USER-003）
    const deletedBearerCall = await postJson(
      '/api/v1/auth/logout',
      { refreshToken: session3.refreshToken },
      { Authorization: `Bearer ${session3.accessToken}` },
    );
    expect(deletedBearerCall.status).toBe(401);
    expect(((await deletedBearerCall.json()) as { error: { code: string } }).error.code).toBe(
      'ACCOUNT_DELETED',
    );
  });

  it('ログアウトは Bearer 必須・本人所有トークンのみ失効・他者トークン 403・未認証 401 を厳格制御する', async () => {
    appleClient.register({
      idToken: 'apple-u1',
      subjectId: 'sub-u1',
      audience: 'io.github.shogokatogh.tenbako',
      email: 'u1@example.com',
      isPrivateEmail: false,
      refreshToken: 'rt-u1',
    });
    appleClient.register({
      idToken: 'apple-u2',
      subjectId: 'sub-u2',
      audience: 'io.github.shogokatogh.tenbako',
      email: 'u2@example.com',
      isPrivateEmail: false,
      refreshToken: 'rt-u2',
    });

    const u1 = (await (
      await postJson('/api/v1/auth/apple', {
        idToken: 'apple-u1',
        authorizationCode: 'code:sub-u1',
        deviceName: 'iPhone U1',
      })
    ).json()) as { accessToken: string; refreshToken: string };

    const u2 = (await (
      await postJson('/api/v1/auth/apple', {
        idToken: 'apple-u2',
        authorizationCode: 'code:sub-u2',
        deviceName: 'iPhone U2',
      })
    ).json()) as { accessToken: string; refreshToken: string };

    // 未認証 → 401
    const unauthRes = await postJson('/api/v1/auth/logout', { refreshToken: u1.refreshToken });
    expect(unauthRes.status).toBe(401);

    // 他者トークン指定 → 403 Forbidden（他者トークンは維持されること）
    const forbiddenRes = await postJson(
      '/api/v1/auth/logout',
      { refreshToken: u2.refreshToken },
      { Authorization: `Bearer ${u1.accessToken}` },
    );
    expect(forbiddenRes.status).toBe(403);
    expect(((await forbiddenRes.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');

    // 本人所有トークン指定 → 200 OK
    const logoutRes = await postJson(
      '/api/v1/auth/logout',
      { refreshToken: u1.refreshToken },
      { Authorization: `Bearer ${u1.accessToken}` },
    );
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ loggedOut: true });

    // 失効した u1 トークンでの refresh は 401、他者 u2 トークンは引き続き有効で 200
    const u1AfterLogout = await postJson('/api/v1/auth/refresh', { refreshToken: u1.refreshToken });
    expect(u1AfterLogout.status).toBe(401);

    const u2StillValid = await postJson('/api/v1/auth/refresh', { refreshToken: u2.refreshToken });
    expect(u2StillValid.status).toBe(200);
    const u2Rotated = (await u2StillValid.json()) as { refreshToken: string };

    // 30日経過後の Refresh Token は 401 REFRESH_TOKEN_EXPIRED
    clock.advanceSeconds(30 * 24 * 60 * 60);
    const expiredRefresh = await postJson('/api/v1/auth/refresh', {
      refreshToken: u2Rotated.refreshToken,
    });
    expect(expiredRefresh.status).toBe(401);
    expect(((await expiredRefresh.json()) as { error: { code: string } }).error.code).toBe(
      'REFRESH_TOKEN_EXPIRED',
    );
  });

  it('HTTP メソッド不正（405）・JSON 構文不正（400）・不正 Bearer 付与時の素通り禁止（401）を検証する', async () => {
    const methodRes = await router.handle(
      new Request('https://jantaku.app/api/v1/auth/otp/request', { method: 'GET' }),
    );
    expect(methodRes.status).toBe(405);
    expect(methodRes.headers.get('Allow')).toBe('POST, OPTIONS');

    const badJsonRes = await router.handle(
      new Request('https://jantaku.app/api/v1/auth/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      }),
    );
    expect(badJsonRes.status).toBe(400);
    expect(((await badJsonRes.json()) as { error: { code: string } }).error.code).toBe('INVALID_JSON');

    const badBearerOtpRes = await postJson(
      '/api/v1/auth/otp/verify',
      { challengeId: 'c1', code: '123456', deviceName: 'Web' },
      { Authorization: 'Bearer invalid.jwt.token' },
    );
    expect(badBearerOtpRes.status).toBe(401);

    const badBearerAppleRes = await postJson(
      '/api/v1/auth/apple',
      { idToken: 'x', authorizationCode: 'y', deviceName: 'Web' },
      { Authorization: 'Bearer invalid.jwt.token' },
    );
    expect(badBearerAppleRes.status).toBe(401);
  });
});
