import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkerConfig } from '../../src/config/WorkerConfig.js';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { ApiError } from '../../src/errors/ApiError.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';
import { SqliteDurableObjectNamespace } from '../harness/SqliteDurableObjectNamespace.js';

describe('WorkerConfig 設定保持と欠落・不正値検証', () => {
  const openDbs: SqliteD1Database[] = [];
  const openNamespaces: SqliteDurableObjectNamespace[] = [];

  const createCompleteEnv = (): WorkerEnv => {
    const db = new SqliteD1Database(':memory:');
    openDbs.push(db);
    let envRef: WorkerEnv = {};
    const roomNamespace = new SqliteDurableObjectNamespace(
      () => envRef,
      new FixedClock('2026-04-04T12:00:00.000Z'),
    );
    openNamespaces.push(roomNamespace);
    envRef = {
      DB: db,
      GAME_SESSION_ROOM: roomNamespace,
      APP_PUBLIC_BASE_URL: 'https://janbo.example.com',
      ALLOWED_CORS_ORIGINS: 'https://janbo.example.com,http://localhost:8080,capacitor://localhost',
      APPLE_BUNDLE_ID: 'io.github.shogokatogh.tenbako',
      APPLE_SERVICE_ID: 'io.github.shogokatogh.tenbako.web',
      RESEND_FROM_ADDRESS: 'noreply@janbo.example.com',
      JWT_SIGNING_SECRET: '0123456789abcdef0123456789abcdef',
      TOKEN_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      RESEND_API_KEY: 're_test_secret_placeholder',
      APPLE_TEAM_ID: 'TEAM123456',
      APPLE_KEY_ID: 'KEY1234567',
      APPLE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
    };
    return envRef;
  };

  afterEach(() => {
    while (openNamespaces.length > 0) {
      openNamespaces.pop()?.close();
    }
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('全必須公開設定・DB・Secret が揃っている場合は正常に解決できる', () => {
    const env = createCompleteEnv();
    const config = new WorkerConfig(env);

    expect(() => config.validateAllRequired()).not.toThrow();
    expect(config.requireDb()).toBe(env.DB);
    expect(config.requireGameSessionRoomNamespace()).toBe(env.GAME_SESSION_ROOM);
    expect(config.requirePublicBaseUrl()).toBe('https://janbo.example.com');
    expect(config.isOriginAllowed('https://janbo.example.com')).toBe(true);
    expect(config.isOriginAllowed('http://localhost:8080')).toBe(true);
    expect(config.isOriginAllowed('capacitor://localhost')).toBe(true);
    expect(config.isOriginAllowed('https://evil.janbo.example.com')).toBe(false);
    expect(config.requireAppleBundleId()).toBe('io.github.shogokatogh.tenbako');
    expect(config.requireAppleServiceId()).toBe('io.github.shogokatogh.tenbako.web');
    expect(config.requireResendFromAddress().toString()).toBe('noreply@janbo.example.com');
    expect(config.requireJwtSigningSecret()).toBe('0123456789abcdef0123456789abcdef');
    expect(config.requireTokenEncryptionKey()).toBe('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
    expect(config.requireResendApiKey()).toBe('re_test_secret_placeholder');
    expect(config.requireAppleTeamId()).toBe('TEAM123456');
    expect(config.requireAppleKeyId()).toBe('KEY1234567');
    expect(config.requireApplePrivateKey()).toContain('BEGIN PRIVATE KEY');
  });

  it.each([
    'DB',
    'GAME_SESSION_ROOM',
    'APP_PUBLIC_BASE_URL',
    'ALLOWED_CORS_ORIGINS',
    'APPLE_BUNDLE_ID',
    'APPLE_SERVICE_ID',
    'RESEND_FROM_ADDRESS',
    'JWT_SIGNING_SECRET',
    'TOKEN_ENCRYPTION_KEY',
    'RESEND_API_KEY',
    'APPLE_TEAM_ID',
    'APPLE_KEY_ID',
    'APPLE_PRIVATE_KEY',
  ] as const)('必須設定 %s が欠落している場合は既定値補完せず CONFIG_MISSING で停止する', (missingKey) => {
    const env = { ...createCompleteEnv() };
    delete (env as Record<string, unknown>)[missingKey];
    const config = new WorkerConfig(env);

    try {
      config.validateAllRequired();
      expect.unreachable('設定欠落エラーが発生する必要があります。');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(500);
      expect(apiError.code).toBe('CONFIG_MISSING');
      expect(apiError.details).toEqual({ missingKey });
    }
  });

  it('空白のみ・不正 URL・不正オリジン・不正送信元メールを INVALID_CONFIG / CONFIG_MISSING で拒否する', () => {
    const base = createCompleteEnv();

    expect(() => new WorkerConfig({ ...base, JWT_SIGNING_SECRET: '   ' }).requireJwtSigningSecret()).toThrow(
      ApiError,
    );
    expect(() =>
      new WorkerConfig({ ...base, APP_PUBLIC_BASE_URL: 'http://janbo.example.com' }).requirePublicBaseUrl(),
    ).toThrow(ApiError);
    expect(() =>
      new WorkerConfig({ ...base, APP_PUBLIC_BASE_URL: 'https://janbo.example.com/sub' }).requirePublicBaseUrl(),
    ).toThrow(ApiError);
    expect(() =>
      new WorkerConfig({ ...base, ALLOWED_CORS_ORIGINS: 'https://janbo.example.com,' }).isOriginAllowed(
        'https://janbo.example.com',
      ),
    ).toThrow(ApiError);
    expect(() =>
      new WorkerConfig({ ...base, ALLOWED_CORS_ORIGINS: 'not-a-url' }).isOriginAllowed('https://janbo.example.com'),
    ).toThrow(ApiError);
    expect(() =>
      new WorkerConfig({ ...base, RESEND_FROM_ADDRESS: 'invalid-email' }).requireResendFromAddress(),
    ).toThrow(ApiError);
  });

  it('実ファイル wrangler.toml の ALLOWED_CORS_ORIGINS が WorkerConfig 形式制約を満たし GitHub Pages を許可する', () => {
    const wranglerTomlPath = fileURLToPath(new URL('../../wrangler.toml', import.meta.url).href);
    const wranglerToml = readFileSync(wranglerTomlPath, 'utf8');
    const corsMatch = wranglerToml.match(/^ALLOWED_CORS_ORIGINS\s*=\s*"([^"]*)"$/m);
    expect(corsMatch).not.toBeNull();

    const config = new WorkerConfig({
      ...createCompleteEnv(),
      ALLOWED_CORS_ORIGINS: corsMatch?.[1],
    });
    expect(config.isOriginAllowed('https://jantaku.app')).toBe(true);
    expect(config.isOriginAllowed('https://shogokatogh.github.io')).toBe(true);
    expect(config.isOriginAllowed('http://localhost:8080')).toBe(true);
    expect(config.isOriginAllowed('capacitor://localhost')).toBe(true);
    expect(config.isOriginAllowed('ionic://localhost')).toBe(true);
    expect(config.isOriginAllowed('https://shogokatogh.github.io.evil.com')).toBe(false);
  });
});
