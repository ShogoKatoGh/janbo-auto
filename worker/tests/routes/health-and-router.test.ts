import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkerEnv } from '../../src/config/WorkerEnv.js';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { ApiError } from '../../src/errors/ApiError.js';
import workerEntry from '../../src/index.js';
import { FixedClock } from '../fakes/FixedClock.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';
import { SqliteDurableObjectNamespace } from '../harness/SqliteDurableObjectNamespace.js';

describe('D1DatabaseGateway / HealthRoute / WorkerRouter / index.ts 結合テスト', () => {
  let db: SqliteD1Database;
  let roomNamespace: SqliteDurableObjectNamespace;
  let env: WorkerEnv;

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    roomNamespace = new SqliteDurableObjectNamespace(
      () => env,
      new FixedClock('2026-04-04T12:00:00.000Z'),
    );
    env = {
      DB: db,
      GAME_SESSION_ROOM: roomNamespace,
      APP_PUBLIC_BASE_URL: 'https://janbo.example.com',
      ALLOWED_CORS_ORIGINS: 'https://janbo.example.com,http://localhost:8080',
      APPLE_BUNDLE_ID: 'io.github.shogokatogh.tenbako',
      APPLE_SERVICE_ID: 'io.github.shogokatogh.tenbako.web',
      RESEND_FROM_ADDRESS: 'noreply@janbo.example.com',
      JWT_SIGNING_SECRET: '0123456789abcdef0123456789abcdef',
      TOKEN_ENCRYPTION_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
      RESEND_API_KEY: 're_test_key',
      APPLE_TEAM_ID: 'TEAM123456',
      APPLE_KEY_ID: 'KEY1234567',
      APPLE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
    };
  });

  afterEach(() => {
    roomNamespace.close();
    db.close();
  });

  it('D1DatabaseGateway は全クエリで PRAGMA foreign_keys = ON を担保する', async () => {
    // 意図的に外部キーを OFF にした後でもゲートウェイ経由クエリで ON へ復帰することを検証
    await db.exec('PRAGMA foreign_keys = OFF;');
    const gateway = new D1DatabaseGateway(db);
    const pragmaRow = await gateway.queryFirst<{ foreign_keys: number }>('PRAGMA foreign_keys');
    expect(pragmaRow).toEqual({ foreign_keys: 1 });
  });

  it('D1DatabaseGateway.executeBatch は2文目の制約違反時に1文目の INSERT をロールバックする', async () => {
    db.applySql(`
      CREATE TABLE T_BATCH_SAMPLE (
        ID TEXT PRIMARY KEY,
        LABEL TEXT NOT NULL CHECK (length(LABEL) > 0)
      );
    `);
    const gateway = new D1DatabaseGateway(db);

    await expect(
      gateway.executeBatch([
        {
          sql: 'INSERT INTO T_BATCH_SAMPLE (ID, LABEL) VALUES (?, ?)',
          bindings: ['row-1', '有効'],
        },
        {
          sql: 'INSERT INTO T_BATCH_SAMPLE (ID, LABEL) VALUES (?, ?)',
          bindings: ['row-2', ''],
        },
      ]),
    ).rejects.toThrow();

    const remaining = await gateway.queryAll<{ ID: string; LABEL: string }>(
      'SELECT ID, LABEL FROM T_BATCH_SAMPLE',
    );
    expect(remaining).toEqual([]);
  });

  it('D1DatabaseGateway.executeBatch は空配列で INVALID_SQL_BATCH・空 SQL で INVALID_SQL を送出する', async () => {
    const gateway = new D1DatabaseGateway(db);

    await expect(gateway.executeBatch([])).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_SQL_BATCH',
    });
    await expect(gateway.executeBatch([{ sql: '   ' }])).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_SQL',
    });
    await expect(gateway.execute('')).rejects.toBeInstanceOf(ApiError);
  });

  it('SqliteD1PreparedStatement.bind は undefined を null へ暗黙変換せず TypeError で拒否する', () => {
    expect(() => db.prepare('SELECT ? AS val').bind(undefined)).toThrow(TypeError);
  });

  it('GET /api/v1/health は正常時に 200 OK とセキュリティ・許可 CORS ヘッダを返す', async () => {
    const request = new Request('https://janbo.example.com/api/v1/health', {
      method: 'GET',
      headers: {
        Origin: 'https://janbo.example.com',
      },
    });
    const response = await workerEntry.fetch(request, env);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://janbo.example.com');
    expect(response.headers.get('Vary')).toBe('Origin');

    const body = (await response.json()) as {
      status: string;
      checks: { database: string };
      timestamp: string;
    };
    expect(body.status).toBe('ok');
    expect(body.checks).toEqual({ database: 'ok' });
    expect(body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('GET /api/v1/health は D1 障害時に 503 Service Unavailable と統一エラー JSON を返す', async () => {
    db.setSimulatedFailure('D1 connection lost');
    const request = new Request('https://janbo.example.com/api/v1/health', {
      method: 'GET',
    });
    const response = await workerEntry.fetch(request, env);
    expect(response.status).toBe(503);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body).toEqual({
      error: {
        code: 'DB_UNAVAILABLE',
        message: 'データベースに接続できません。',
      },
    });
  });

  it('GET /api/v1/health は DB バインディング欠落時に 500 CONFIG_MISSING を返す', async () => {
    const brokenEnv: WorkerEnv = {
      ...env,
      DB: undefined,
    };
    const response = await workerEntry.fetch(
      new Request('https://janbo.example.com/api/v1/health', { method: 'GET' }),
      brokenEnv,
    );
    expect(response.status).toBe(500);
    const body = (await response.json()) as {
      error: { code: string; message: string; details: { missingKey: string } };
    };
    expect(body.error.code).toBe('CONFIG_MISSING');
    expect(body.error.details).toEqual({ missingKey: 'DB' });
  });

  it('POST /api/v1/health は 405 Method Not Allowed と Allow ヘッダを返す', async () => {
    const response = await workerEntry.fetch(
      new Request('https://janbo.example.com/api/v1/health', { method: 'POST' }),
      env,
    );
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, OPTIONS');
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('METHOD_NOT_ALLOWED');
  });

  it('未知パスは 404 Not Found と統一エラー JSON を返す', async () => {
    const response = await workerEntry.fetch(
      new Request('https://janbo.example.com/api/v1/unknown-path', { method: 'GET' }),
      env,
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.message.length).toBeGreaterThan(0);
  });

  it('CORS プリフライト（OPTIONS）は許可オリジンに 204、未許可オリジンに 403 を返す', async () => {
    const allowedResponse = await workerEntry.fetch(
      new Request('https://janbo.example.com/api/v1/health', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:8080' },
      }),
      env,
    );
    expect(allowedResponse.status).toBe(204);
    expect(allowedResponse.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:8080');

    const forbiddenResponse = await workerEntry.fetch(
      new Request('https://janbo.example.com/api/v1/health', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example.net' },
      }),
      env,
    );
    expect(forbiddenResponse.status).toBe(403);
    expect(forbiddenResponse.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const body = (await forbiddenResponse.json()) as { error: { code: string } };
    expect(body.error.code).toBe('CORS_ORIGIN_FORBIDDEN');
  });

  it('GET /.well-known/apple-app-site-association は Universal Links 用 AASA JSON を返す', async () => {
    const response = await workerEntry.fetch(
      new Request('https://janbo.example.com/.well-known/apple-app-site-association', {
        method: 'GET',
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=3600');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const body = (await response.json()) as {
      applinks: {
        details: Array<{
          appIDs: string[];
          components: Array<{ '/': string; comment: string }>;
        }>;
      };
    };
    expect(body).toEqual({
      applinks: {
        details: [
          {
            appIDs: ['TEAM123456.io.github.shogokatogh.tenbako'],
            components: [
              {
                '/': '/s/*',
                comment: '対局共有リンクを iOS アプリで直接起動する',
              },
            ],
          },
        ],
      },
    });
  });

  it('廃止された旧招待エンドポイント（/api/v1/invites*・/api/v1/sessions/:id/invites*）は 404 NOT_FOUND を返す', async () => {
    const legacyPaths = [
      { method: 'GET', path: '/api/v1/invites/some-token/claim' },
      { method: 'POST', path: '/api/v1/invites/some-token/claim' },
      { method: 'POST', path: '/api/v1/sessions/sess-1/invites' },
      { method: 'DELETE', path: '/api/v1/sessions/sess-1/invites/2' },
    ];
    for (const item of legacyPaths) {
      const response = await workerEntry.fetch(
        new Request(`https://janbo.example.com${item.path}`, { method: item.method }),
        env,
      );
      expect(response.status).toBe(404);
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code).toBe('NOT_FOUND');
    }
  });

  it('POST /.well-known/apple-app-site-association は 405 Method Not Allowed を返す', async () => {
    const response = await workerEntry.fetch(
      new Request('https://janbo.example.com/.well-known/apple-app-site-association', {
        method: 'POST',
      }),
      env,
    );
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, OPTIONS');
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('METHOD_NOT_ALLOWED');
  });

  it('GET /.well-known/apple-app-site-association は APPLE_TEAM_ID または APPLE_BUNDLE_ID 未設定時に 500 CONFIG_MISSING を返す', async () => {
    const missingTeamResponse = await workerEntry.fetch(
      new Request('https://janbo.example.com/.well-known/apple-app-site-association', {
        method: 'GET',
      }),
      { ...env, APPLE_TEAM_ID: undefined },
    );
    expect(missingTeamResponse.status).toBe(500);
    const missingTeamBody = (await missingTeamResponse.json()) as {
      error: { code: string; details: { missingKey: string } };
    };
    expect(missingTeamBody.error.code).toBe('CONFIG_MISSING');
    expect(missingTeamBody.error.details).toEqual({ missingKey: 'APPLE_TEAM_ID' });

    const missingBundleResponse = await workerEntry.fetch(
      new Request('https://janbo.example.com/.well-known/apple-app-site-association', {
        method: 'GET',
      }),
      { ...env, APPLE_BUNDLE_ID: '   ' },
    );
    expect(missingBundleResponse.status).toBe(500);
    const missingBundleBody = (await missingBundleResponse.json()) as {
      error: { code: string; details: { missingKey: string } };
    };
    expect(missingBundleBody.error.code).toBe('CONFIG_MISSING');
    expect(missingBundleBody.error.details).toEqual({ missingKey: 'APPLE_BUNDLE_ID' });
  });
});
