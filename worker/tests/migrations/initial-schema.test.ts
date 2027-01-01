import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { D1DatabaseGateway } from '../../src/db/D1DatabaseGateway.js';
import { SqliteD1Database } from '../harness/SqliteD1Database.js';

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const INITIAL_MIGRATION_SQL = readFileSync(
  resolve(CURRENT_DIR, '../../migrations/0001_initial.sql'),
  'utf-8',
);
const FRIEND_ALIAS_MIGRATION_SQL = readFileSync(
  resolve(CURRENT_DIR, '../../migrations/0002_friend_alias.sql'),
  'utf-8',
);
const UNIFY_PUBLIC_SHARE_MIGRATION_SQL = readFileSync(
  resolve(CURRENT_DIR, '../../migrations/0003_unify_public_share.sql'),
  'utf-8',
);

const EXPECTED_TABLES = [
  'M_GUEST_PLAYER',
  'M_SCORING_RULE',
  'M_USER',
  'M_USER_AUTH',
  'T_EMAIL_OTP',
  'T_FRIEND_RELATION',
  'T_GAME_PARTICIPANT',
  'T_GAME_SESSION',
  'T_GUEST_CLAIM_REQUEST',
  'T_HALF_GAME',
  'T_HALF_GAME_ENTRY',
  'T_REFRESH_TOKEN',
  'T_SESSION_PUBLIC_SHARE',
  'T_SETTLED_TRANSFER',
];

const EXPECTED_INDEXES = [
  'IDX_M_GUEST_PLAYER_LINKED_USER',
  'IDX_M_SCORING_RULE_OWNER_ORDER',
  'IDX_M_USER_AUTH_USER_ID',
  'IDX_T_EMAIL_OTP_EMAIL_EXPIRES',
  'IDX_T_FRIEND_RELATION_ADDRESSEE',
  'IDX_T_GAME_PARTICIPANT_GUEST_LOOKUP',
  'IDX_T_GAME_PARTICIPANT_USER_SESSION',
  'IDX_T_GAME_SESSION_STATUS_DATE',
  'IDX_T_GUEST_CLAIM_TARGET_STATUS',
  'IDX_T_REFRESH_TOKEN_USER_EXPIRES',
  'IDX_T_SESSION_PUBLIC_SHARE_ACTIVE_TOKEN',
  'UX_T_GAME_PARTICIPANT_SESSION_GUEST',
  'UX_T_GAME_PARTICIPANT_SESSION_USER',
  'UX_T_GUEST_CLAIM_PENDING',
];

const NOW = '2026-04-01T12:00:00.000Z';
const LATER = '2026-04-02T12:00:00.000Z';

describe('全マイグレーション（0001〜0003）全14テーブル・14インデックスと物理制約検証', () => {
  let db: SqliteD1Database;
  let gateway: D1DatabaseGateway;

  beforeEach(() => {
    db = new SqliteD1Database(':memory:');
    const applied = db.applyMigrationsDirectory();
    expect(applied).toEqual([
      '0001_initial.sql',
      '0002_friend_alias.sql',
      '0003_unify_public_share.sql',
    ]);
    gateway = new D1DatabaseGateway(db);
  });

  afterEach(() => {
    db.close();
  });

  it('全14テーブルと全14インデックスが正本 DDL どおり作成される', async () => {
    const tables = await gateway.queryAll<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    );
    expect(tables.map((row) => row.name)).toEqual(EXPECTED_TABLES);
    expect(tables).toHaveLength(14);

    const indexes = await gateway.queryAll<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_autoindex_%' ORDER BY name`,
    );
    expect(indexes.map((row) => row.name)).toEqual(EXPECTED_INDEXES);
    expect(indexes).toHaveLength(14);
  });

  it('M_USER / M_USER_AUTH / T_EMAIL_OTP / T_REFRESH_TOKEN の PK・UK・FK・CHECK 制約を検証する', async () => {
    await gateway.execute(
      `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['u-1', 'ABCD2345', '太郎', 'ACTIVE', NOW, null, 1, NOW, NOW],
    );

    // PK 重複拒否
    await expect(
      gateway.execute(
        `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'EFGH6789', '花子', 'ACTIVE', NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // FRIEND_CODE UK 重複拒否
    await expect(
      gateway.execute(
        `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-2', 'ABCD2345', '花子', 'ACTIVE', NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // M_USER CHECK: ACTIVE なのに DELETED_DATETIME が非 NULL は拒否
    await expect(
      gateway.execute(
        `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-bad1', 'ZZZZ2345', '花子', 'ACTIVE', NOW, LATER, 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // M_USER CHECK: DELETED なのに DELETED_DATETIME が NULL は拒否
    await expect(
      gateway.execute(
        `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-bad2', 'YYYY2345', '花子', 'DELETED', NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // M_USER CHECK: 17文字表示名・7文字フレンドコード・未知状態・LOCK_VERSION=0 は拒否
    await expect(
      gateway.execute(
        `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-bad3', 'XXXX2345', '12345678901234567', 'ACTIVE', NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-bad4', 'SHORT12', '花子', 'ACTIVE', NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-bad5', 'WWWW2345', '花子', 'SUSPENDED', NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-bad6', 'VVVV2345', '花子', 'ACTIVE', NOW, null, 0, NOW, NOW],
      ),
    ).rejects.toThrow();

    // M_USER_AUTH 正常登録・FK違反・EMAIL_OTP時の暗号化トークン禁止
    await gateway.execute(
      `INSERT INTO M_USER_AUTH (AUTH_PROVIDER_TYPE, PROVIDER_SUBJECT_ID, USER_ID, EMAIL_ADDRESS, APPLE_REFRESH_TOKEN_ENC, LINKED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['EMAIL_OTP', 'taro@example.com', 'u-1', 'taro@example.com', null, NOW, NOW, NOW],
    );
    await expect(
      gateway.execute(
        `INSERT INTO M_USER_AUTH (AUTH_PROVIDER_TYPE, PROVIDER_SUBJECT_ID, USER_ID, EMAIL_ADDRESS, APPLE_REFRESH_TOKEN_ENC, LINKED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ['EMAIL_OTP', 'bad@example.com', 'u-1', 'bad@example.com', 'v1:enc', NOW, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_USER_AUTH (AUTH_PROVIDER_TYPE, PROVIDER_SUBJECT_ID, USER_ID, EMAIL_ADDRESS, APPLE_REFRESH_TOKEN_ENC, LINKED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ['APPLE', 'apple-sub-1', 'non-existent', null, 'v1:enc', NOW, NOW, NOW],
      ),
    ).rejects.toThrow();

    // T_EMAIL_OTP 正常登録・試行回数 0..5 範囲外拒否
    await gateway.execute(
      `INSERT INTO T_EMAIL_OTP (OTP_CHALLENGE_ID, EMAIL_ADDRESS, OTP_CODE_HASH, ATTEMPT_COUNT, EXPIRES_DATETIME, CONSUMED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['otp-1', 'taro@example.com', 'salt:hash', 5, LATER, null, NOW, NOW],
    );
    await expect(
      gateway.execute(
        `INSERT INTO T_EMAIL_OTP (OTP_CHALLENGE_ID, EMAIL_ADDRESS, OTP_CODE_HASH, ATTEMPT_COUNT, EXPIRES_DATETIME, CONSUMED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ['otp-2', 'taro@example.com', 'salt:hash', 6, LATER, null, NOW, NOW],
      ),
    ).rejects.toThrow();

    // T_REFRESH_TOKEN 正常登録・FK違反・空端末名拒否
    await gateway.execute(
      `INSERT INTO T_REFRESH_TOKEN (TOKEN_HASH, USER_ID, DEVICE_NAME, EXPIRES_DATETIME, REVOKED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['hash-1', 'u-1', 'iOS App', LATER, null, NOW, NOW],
    );
    await expect(
      gateway.execute(
        `INSERT INTO T_REFRESH_TOKEN (TOKEN_HASH, USER_ID, DEVICE_NAME, EXPIRES_DATETIME, REVOKED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['hash-2', 'u-1', '   ', LATER, null, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO T_REFRESH_TOKEN (TOKEN_HASH, USER_ID, DEVICE_NAME, EXPIRES_DATETIME, REVOKED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['hash-3', 'missing-user', 'Web', LATER, null, NOW, NOW],
      ),
    ).rejects.toThrow();
  });

  it('T_FRIEND_RELATION / M_GUEST_PLAYER / M_SCORING_RULE の制約を検証する', async () => {
    await gateway.executeBatch([
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['u-1', 'AAAA2345', '太郎', 'ACTIVE', NOW, null, 1, NOW, NOW],
      },
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['u-2', 'BBBB2345', '花子', 'ACTIVE', NOW, null, 1, NOW, NOW],
      },
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['u-3', 'CCCC2345', '次郎', 'ACTIVE', NOW, null, 1, NOW, NOW],
      },
    ]);

    // T_FRIEND_RELATION: 自己申請拒否
    await expect(
      gateway.execute(
        `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'u-1', 'PENDING', null, NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // T_FRIEND_RELATION: BLOCKED なのに第三者が BLOCKED_BY_USER_ID は拒否
    await expect(
      gateway.execute(
        `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'u-2', 'BLOCKED', 'u-3', NOW, LATER, 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // T_FRIEND_RELATION: PENDING なのに RESPONDED_DATETIME 非 NULL は拒否
    await expect(
      gateway.execute(
        `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'u-2', 'PENDING', null, NOW, LATER, 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // T_FRIEND_RELATION: 正常な BLOCKED 登録
    await gateway.execute(
      `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['u-1', 'u-2', 'BLOCKED', 'u-2', NOW, LATER, 1, NOW, NOW],
    );

    // M_GUEST_PLAYER: 正常登録・所有者内同名重複拒否・自己連携拒否・片側欠落拒否
    await gateway.execute(
      `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['u-1', 'g-1', '佐藤', null, null, 1, NOW, NOW],
    );
    await expect(
      gateway.execute(
        `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'g-2', '佐藤', null, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'g-3', '鈴木', 'u-1', LATER, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'g-4', '高橋', 'u-2', null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // M_SCORING_RULE: 4人戦正常・3人戦正常・ウマ合計非0拒否・持ち点非1000単位拒否・返し点<持ち点拒否
    await gateway.execute(
      `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['u-1', 'r-1', 'ワンスリー', 'FOUR_PLAYER', 1, 25000, 30000, 300, 100, -100, -300, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 0, 1, NOW, NOW],
    );
    await gateway.execute(
      `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['u-1', 'r-sanma', '三麻', 'THREE_PLAYER', 0, 35000, 40000, 200, 0, -200, null, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 1, 1, NOW, NOW],
    );
    await expect(
      gateway.execute(
        `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'r-bad-uma', '不正ウマ', 'FOUR_PLAYER', 0, 25000, 30000, 300, 100, -100, -200, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 2, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'r-bad-start', '不正持ち点', 'FOUR_PLAYER', 0, 25500, 30000, 300, 100, -100, -300, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 3, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'r-bad-return', '返し点逆転', 'FOUR_PLAYER', 0, 30000, 25000, 300, 100, -100, -300, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 4, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    // THREE_PLAYER の4位ウマ非 NULL・3順位ウマ合計非0・降順違反拒否、および M_SCORING_RULE での FREE_SOLO 拒否
    await expect(
      gateway.execute(
        `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'r-sanma-bad-u4', '三麻4位あり', 'THREE_PLAYER', 0, 35000, 40000, 200, 0, -200, 0, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 5, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'r-sanma-bad-sum', '三麻ウマ合計非0', 'THREE_PLAYER', 0, 35000, 40000, 200, 50, -200, null, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 6, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'r-sanma-bad-order', '三麻ウマ降順違反', 'THREE_PLAYER', 0, 35000, 40000, -100, 200, -100, null, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 7, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO M_SCORING_RULE (OWNER_USER_ID, SCORING_RULE_ID, RULE_NAME, GAME_FORMAT_TYPE, PRESET_FLG, START_SCORE_AMOUNT, RETURN_SCORE_AMOUNT, UMA_1ST_TENTH, UMA_2ND_TENTH, UMA_3RD_TENTH, UMA_4TH_TENTH, ROUNDING_UNIT_AMOUNT, ROUNDING_METHOD_TYPE, TIE_RULE_TYPE, TOBI_ENABLED_FLG, TOBI_BONUS_TENTH, HAKOSHITA_FLG, YAKITORI_ENABLED_FLG, YAKITORI_PENALTY_TENTH, YAKITORI_MODE_TYPE, DISPLAY_ORDER, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['u-1', 'r-free-solo', 'フリー予約拒否', 'FREE_SOLO', 0, 25000, 30000, 300, 100, -100, -300, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 8, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
  });

  it('対局系テーブル・部分一意インデックス3種・ON UPDATE CASCADE を実 SQLite で検証する', async () => {
    await gateway.executeBatch([
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['u-1', 'AAAA2345', '太郎', 'ACTIVE', NOW, null, 1, NOW, NOW],
      },
      {
        sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['u-2', 'BBBB2345', '花子', 'ACTIVE', NOW, null, 1, NOW, NOW],
      },
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['u-1', 'g-1', 'ゲストA', null, null, 1, NOW, NOW],
      },
      {
        sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['u-1', 'g-2', 'ゲストB', null, null, 1, NOW, NOW],
      },
    ]);

    // T_GAME_SESSION: raw 正常・point 正常・raw の APPLIED 欠落拒否・point の APPLIED 非NULL拒否
    await gateway.execute(
      `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT, APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH, APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE, APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG, APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['s-raw', '2026-04-01', 'FOUR_PLAYER', null, 'raw', 'r-1', 'ワンスリー', 25000, 30000, 300, 100, -100, -300, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 50, 100, 'equal', '', 'SHARED', 'ACTIVE', 'u-1', null, null, 1, NOW, NOW],
    );
    await gateway.execute(
      `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT, APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH, APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE, APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG, APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['s-point', '2026-04-01', 'FOUR_PLAYER', null, 'point', null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 50, 100, 'equal', '', 'PRIVATE', 'ACTIVE', 'u-1', null, null, 1, NOW, NOW],
    );
    await expect(
      gateway.execute(
        `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, APPLIED_RULE_NAME, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-bad-raw', '2026-04-01', 'FOUR_PLAYER', null, 'raw', 'r-1', '欠落', 50, 100, 'equal', '', 'PRIVATE', 'ACTIVE', 'u-1', 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-bad-point', '2026-04-01', 'FOUR_PLAYER', null, 'point', 'r-1', 50, 100, 'equal', '', 'PRIVATE', 'ACTIVE', 'u-1', 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // T_GAME_SESSION (0001_initial.sql 正本 DDL): THREE_PLAYER raw/point 登録・未知形式拒否・point 時 APPLIED_UMA_4TH_TENTH 非NULL拒否
    await gateway.execute(
      `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT, APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH, APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE, APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG, APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['s-sanma-raw', '2026-04-01', 'THREE_PLAYER', null, 'raw', 'r-sanma', '三麻定番 (0-20)', 35000, 40000, 200, 0, -200, null, 1000, 'goshya', 'split', 1, 100, 1, 0, 0, 'top', 50, 100, 'equal', '', 'PRIVATE', 'ACTIVE', 'u-1', null, null, 1, NOW, NOW],
    );
    await gateway.execute(
      `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, APPLIED_RULE_NAME, APPLIED_START_SCORE_AMOUNT, APPLIED_RETURN_SCORE_AMOUNT, APPLIED_UMA_1ST_TENTH, APPLIED_UMA_2ND_TENTH, APPLIED_UMA_3RD_TENTH, APPLIED_UMA_4TH_TENTH, APPLIED_ROUNDING_UNIT_AMOUNT, APPLIED_ROUNDING_METHOD_TYPE, APPLIED_TIE_RULE_TYPE, APPLIED_TOBI_ENABLED_FLG, APPLIED_TOBI_BONUS_TENTH, APPLIED_HAKOSHITA_FLG, APPLIED_YAKITORI_ENABLED_FLG, APPLIED_YAKITORI_PENALTY_TENTH, APPLIED_YAKITORI_MODE_TYPE, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['s-sanma-point', '2026-04-01', 'THREE_PLAYER', null, 'point', null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 50, 100, 'equal', '', 'PRIVATE', 'ACTIVE', 'u-1', null, null, 1, NOW, NOW],
    );
    await expect(
      gateway.execute(
        `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-unknown-fmt', '2026-04-01', 'TWO_PLAYER', null, 'point', null, 50, 100, 'equal', '', 'PRIVATE', 'ACTIVE', 'u-1', 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, APPLIED_UMA_4TH_TENTH, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-point-bad-u4', '2026-04-01', 'THREE_PLAYER', null, 'point', null, -200, 50, 100, 'equal', '', 'PRIVATE', 'ACTIVE', 'u-1', 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // T_GAME_PARTICIPANT: 4枠登録（USER 1名 + GUEST 2名 + WITHDRAWN 1名）
    await gateway.executeBatch([
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['s-raw', 1, 'USER', 'u-1', null, null, '太郎', 0, 0, 0, NOW, NOW],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['s-raw', 2, 'GUEST', null, 'u-1', 'g-1', 'ゲストA', 0, 0, 0, NOW, NOW],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['s-raw', 3, 'GUEST', null, 'u-1', 'g-2', 'ゲストB', 0, 0, 0, NOW, NOW],
      },
      {
        sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['s-raw', 4, 'WITHDRAWN', null, null, null, '退会者1', 0, 0, 0, NOW, NOW],
      },
    ]);

    // WITHDRAWN は NULL 同士のため同一対局で2名以上登録可能
    await gateway.execute(
      `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['s-raw', 5, 'WITHDRAWN', null, null, null, '退会者2', 0, 0, 0, NOW, NOW],
    );

    // 部分一意インデックス①: UX_T_GAME_PARTICIPANT_SESSION_USER（同一対局への同一 USER 重複禁止）
    await expect(
      gateway.execute(
        `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-raw', 6, 'USER', 'u-1', null, null, '太郎重複', 0, 0, 0, NOW, NOW],
      ),
    ).rejects.toThrow();

    // 部分一意インデックス②: UX_T_GAME_PARTICIPANT_SESSION_GUEST（同一対局への同一 GUEST 重複禁止）
    await expect(
      gateway.execute(
        `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-raw', 6, 'GUEST', null, 'u-1', 'g-1', 'ゲストA重複', 0, 0, 0, NOW, NOW],
      ),
    ).rejects.toThrow();

    // T_GAME_PARTICIPANT CHECK: 枠番号 7 は拒否、種別と参照カラム不整合は拒否
    await expect(
      gateway.execute(
        `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-raw', 7, 'USER', 'u-2', null, null, '枠超過', 0, 0, 0, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-raw', 6, 'USER', 'u-2', 'u-1', 'g-1', '混在不正', 0, 0, 0, NOW, NOW],
      ),
    ).rejects.toThrow();

    // T_HALF_GAME & T_HALF_GAME_ENTRY: 2半荘登録し、1半荘目削除後の連番再採番（2→1）で ON UPDATE CASCADE を検証
    await gateway.executeBatch([
      {
        sql: `INSERT INTO T_HALF_GAME (GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?)`,
        bindings: ['s-raw', 1, 'hg-1', 1, NOW, NOW],
      },
      {
        sql: `INSERT INTO T_HALF_GAME (GAME_SESSION_ID, HALF_GAME_NO, HALF_GAME_ID, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?)`,
        bindings: ['s-raw', 2, 'hg-2', 1, NOW, NOW],
      },
      {
        sql: `INSERT INTO T_HALF_GAME_ENTRY (GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO, TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH, TOBI_TARGET_SLOT_NO, YAKITORI_FLG, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['s-raw', 2, 1, 0, 45000, null, null, 0, NOW, NOW],
      },
      {
        sql: `INSERT INTO T_HALF_GAME_ENTRY (GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO, TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH, TOBI_TARGET_SLOT_NO, YAKITORI_FLG, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bindings: ['s-raw', 2, 2, 1, -5000, null, 1, 1, NOW, NOW],
      },
    ]);

    // T_HALF_GAME_ENTRY CHECK: 素点と直接入力ポイントの同時指定・自枠トビ・非100点単位拒否
    await expect(
      gateway.execute(
        `INSERT INTO T_HALF_GAME_ENTRY (GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO, TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH, TOBI_TARGET_SLOT_NO, YAKITORI_FLG, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-raw', 2, 3, 2, 30000, 100, null, 0, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO T_HALF_GAME_ENTRY (GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO, TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH, TOBI_TARGET_SLOT_NO, YAKITORI_FLG, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-raw', 2, 3, 2, -1000, null, 3, 0, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO T_HALF_GAME_ENTRY (GAME_SESSION_ID, HALF_GAME_NO, PARTICIPANT_SLOT_NO, TIE_PRIORITY_ORDER, RAW_SCORE_AMOUNT, DIRECT_POINT_TENTH, TOBI_TARGET_SLOT_NO, YAKITORI_FLG, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-raw', 2, 3, 2, 25050, null, null, 0, NOW, NOW],
      ),
    ).rejects.toThrow();

    // ON UPDATE CASCADE: 半荘1を削除して半荘2の HALF_GAME_NO を 1 へ更新すると T_HALF_GAME_ENTRY も 1 へ連動更新される
    await gateway.executeBatch([
      {
        sql: `DELETE FROM T_HALF_GAME WHERE GAME_SESSION_ID = ? AND HALF_GAME_NO = ?`,
        bindings: ['s-raw', 1],
      },
      {
        sql: `UPDATE T_HALF_GAME SET HALF_GAME_NO = 1 WHERE GAME_SESSION_ID = ? AND HALF_GAME_NO = 2`,
        bindings: ['s-raw'],
      },
    ]);
    const cascadedEntries = await gateway.queryAll<{
      HALF_GAME_NO: number;
      PARTICIPANT_SLOT_NO: number;
    }>(
      `SELECT HALF_GAME_NO, PARTICIPANT_SLOT_NO FROM T_HALF_GAME_ENTRY WHERE GAME_SESSION_ID = ? ORDER BY PARTICIPANT_SLOT_NO`,
      ['s-raw'],
    );
    expect(cascadedEntries).toEqual([
      { HALF_GAME_NO: 1, PARTICIPANT_SLOT_NO: 1 },
      { HALF_GAME_NO: 1, PARTICIPANT_SLOT_NO: 2 },
    ]);

    // T_SETTLED_TRANSFER: 正常登録・自枠間移動拒否・0P以下拒否
    await gateway.execute(
      `INSERT INTO T_SETTLED_TRANSFER (GAME_SESSION_ID, FROM_SLOT_NO, TO_SLOT_NO, TRANSFER_AMOUNT, COMPLETED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['s-raw', 2, 1, 1500, NOW, NOW, NOW],
    );
    await expect(
      gateway.execute(
        `INSERT INTO T_SETTLED_TRANSFER (GAME_SESSION_ID, FROM_SLOT_NO, TO_SLOT_NO, TRANSFER_AMOUNT, COMPLETED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['s-raw', 1, 1, 1000, NOW, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO T_SETTLED_TRANSFER (GAME_SESSION_ID, FROM_SLOT_NO, TO_SLOT_NO, TRANSFER_AMOUNT, COMPLETED_DATETIME, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['s-raw', 3, 1, 0, NOW, NOW, NOW],
      ),
    ).rejects.toThrow();

    // 部分一意インデックス③: UX_T_GUEST_CLAIM_PENDING
    await gateway.execute(
      `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['claim-1', 'u-1', 'g-1', 'u-2', 'PENDING', NOW, null, 1, NOW, NOW],
    );
    await expect(
      gateway.execute(
        `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['claim-2', 'u-1', 'g-1', 'u-2', 'PENDING', NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    // REJECTED へ更新すれば再申請（新規 PENDING）を登録可能
    await gateway.execute(
      `UPDATE T_GUEST_CLAIM_REQUEST SET CLAIM_STATUS = 'REJECTED', RESPONDED_DATETIME = ? WHERE CLAIM_REQUEST_ID = ?`,
      [LATER, 'claim-1'],
    );
    await gateway.execute(
      `INSERT INTO T_GUEST_CLAIM_REQUEST (CLAIM_REQUEST_ID, OWNER_USER_ID, GUEST_PLAYER_ID, TARGET_USER_ID, CLAIM_STATUS, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['claim-2', 'u-1', 'g-1', 'u-2', 'PENDING', LATER, null, 1, LATER, LATER],
    );

    // T_SESSION_PUBLIC_SHARE: 正常登録（GUEST_JOIN_ENABLED_FLG 既定 0）・1/0 CHECK 制約・トークン長不足（21文字）拒否・UK 重複拒否
    await gateway.execute(
      `INSERT INTO T_SESSION_PUBLIC_SHARE (GAME_SESSION_ID, PUBLIC_TOKEN, PUBLIC_ENABLED_FLG, TOKEN_ROTATED_DATETIME, EXPIRES_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['s-raw', '0123456789abcdef012345', 1, NOW, null, 1, NOW, NOW],
    );
    const createdShare = await gateway.queryFirst<{ GUEST_JOIN_ENABLED_FLG: number }>(
      `SELECT GUEST_JOIN_ENABLED_FLG FROM T_SESSION_PUBLIC_SHARE WHERE GAME_SESSION_ID = 's-raw'`,
    );
    expect(createdShare?.GUEST_JOIN_ENABLED_FLG).toBe(0);

    await expect(
      gateway.execute(
        `UPDATE T_SESSION_PUBLIC_SHARE SET GUEST_JOIN_ENABLED_FLG = 2 WHERE GAME_SESSION_ID = 's-raw'`,
      ),
    ).rejects.toThrow();

    await expect(
      gateway.execute(
        `INSERT INTO T_SESSION_PUBLIC_SHARE (GAME_SESSION_ID, PUBLIC_TOKEN, PUBLIC_ENABLED_FLG, GUEST_JOIN_ENABLED_FLG, TOKEN_ROTATED_DATETIME, EXPIRES_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-point', '0123456789abcdef01234', 1, 0, NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();
    await expect(
      gateway.execute(
        `INSERT INTO T_SESSION_PUBLIC_SHARE (GAME_SESSION_ID, PUBLIC_TOKEN, PUBLIC_ENABLED_FLG, GUEST_JOIN_ENABLED_FLG, TOKEN_ROTATED_DATETIME, EXPIRES_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['s-point', '0123456789abcdef012345', 1, 1, NOW, null, 1, NOW, NOW],
      ),
    ).rejects.toThrow();

    // FK 保護確認: 子テーブルから参照中の M_USER は削除できない
    await expect(
      gateway.execute(`DELETE FROM M_USER WHERE USER_ID = ?`, ['u-1']),
    ).rejects.toThrow();
  });

  it('0002_friend_alias.sql は既存4状態データを保持して移行し、別名文字数・前後空白・非ACCEPTED時NULLのCHECK制約を強制する', async () => {
    const upgradeDb = new SqliteD1Database(':memory:');
    try {
      upgradeDb.applySql(INITIAL_MIGRATION_SQL);
      const upgradeGateway = new D1DatabaseGateway(upgradeDb);

      await upgradeGateway.executeBatch([
        {
          sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          bindings: ['u-1', 'AAAA2345', '太郎', 'ACTIVE', NOW, null, 1, NOW, NOW],
        },
        {
          sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          bindings: ['u-2', 'BBBB2345', '花子', 'ACTIVE', NOW, null, 1, NOW, NOW],
        },
        {
          sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          bindings: ['u-3', 'CCCC2345', '次郎', 'ACTIVE', NOW, null, 1, NOW, NOW],
        },
        {
          sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          bindings: ['u-4', 'DDDD2345', '三郎', 'ACTIVE', NOW, null, 1, NOW, NOW],
        },
        {
          sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          bindings: ['u-5', 'EEEE2345', '四郎', 'ACTIVE', NOW, null, 1, NOW, NOW],
        },
        {
          sql: `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('u-1', 'u-2', 'ACCEPTED', NULL, ?, ?, 2, ?, ?)`,
          bindings: [NOW, LATER, NOW, LATER],
        },
        {
          sql: `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('u-1', 'u-3', 'PENDING', NULL, ?, NULL, 1, ?, ?)`,
          bindings: [NOW, NOW, NOW],
        },
        {
          sql: `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('u-1', 'u-4', 'REJECTED', NULL, ?, ?, 2, ?, ?)`,
          bindings: [NOW, LATER, NOW, LATER],
        },
        {
          sql: `INSERT INTO T_FRIEND_RELATION (REQUESTER_USER_ID, ADDRESSEE_USER_ID, FRIEND_STATUS, BLOCKED_BY_USER_ID, REQUESTED_DATETIME, RESPONDED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('u-1', 'u-5', 'BLOCKED', 'u-1', ?, ?, 3, ?, ?)`,
          bindings: [NOW, LATER, NOW, LATER],
        },
      ]);

      // 0002_friend_alias.sql 適用後も既存4行とインデックスが維持され、新別名列が NULL で追加される
      upgradeDb.applySql(FRIEND_ALIAS_MIGRATION_SQL);

      const columns = await upgradeGateway.queryAll<{ name: string }>(
        `PRAGMA table_info(T_FRIEND_RELATION)`,
      );
      expect(columns.map((c) => c.name)).toContain('REQUESTER_ALIAS_NAME');
      expect(columns.map((c) => c.name)).toContain('ADDRESSEE_ALIAS_NAME');

      const indexes = await upgradeGateway.queryAll<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'T_FRIEND_RELATION' AND name NOT LIKE 'sqlite_autoindex_%'`,
      );
      expect(indexes.map((idx) => idx.name)).toEqual(['IDX_T_FRIEND_RELATION_ADDRESSEE']);

      const migratedRows = await upgradeGateway.queryAll<{
        ADDRESSEE_USER_ID: string;
        FRIEND_STATUS: string;
        REQUESTER_ALIAS_NAME: string | null;
        ADDRESSEE_ALIAS_NAME: string | null;
        LOCK_VERSION: number;
      }>(
        `SELECT ADDRESSEE_USER_ID, FRIEND_STATUS, REQUESTER_ALIAS_NAME, ADDRESSEE_ALIAS_NAME, LOCK_VERSION
           FROM T_FRIEND_RELATION
          ORDER BY ADDRESSEE_USER_ID`,
      );
      expect(migratedRows).toEqual([
        { ADDRESSEE_USER_ID: 'u-2', FRIEND_STATUS: 'ACCEPTED', REQUESTER_ALIAS_NAME: null, ADDRESSEE_ALIAS_NAME: null, LOCK_VERSION: 2 },
        { ADDRESSEE_USER_ID: 'u-3', FRIEND_STATUS: 'PENDING', REQUESTER_ALIAS_NAME: null, ADDRESSEE_ALIAS_NAME: null, LOCK_VERSION: 1 },
        { ADDRESSEE_USER_ID: 'u-4', FRIEND_STATUS: 'REJECTED', REQUESTER_ALIAS_NAME: null, ADDRESSEE_ALIAS_NAME: null, LOCK_VERSION: 2 },
        { ADDRESSEE_USER_ID: 'u-5', FRIEND_STATUS: 'BLOCKED', REQUESTER_ALIAS_NAME: null, ADDRESSEE_ALIAS_NAME: null, LOCK_VERSION: 3 },
      ]);

      // ACCEPTED 行では 1文字・16文字の双方別名設定が可能
      await upgradeGateway.execute(
        `UPDATE T_FRIEND_RELATION
            SET REQUESTER_ALIAS_NAME = ?, ADDRESSEE_ALIAS_NAME = ?
          WHERE REQUESTER_USER_ID = 'u-1' AND ADDRESSEE_USER_ID = 'u-2'`,
        ['A', 'あいうえおかきくけこさしすせそた'],
      );

      // 空文字・空白のみ・前後空白付き・17文字は CHECK 制約で拒否
      for (const badAlias of ['', '   ', ' 太郎', '太郎 ', '12345678901234567']) {
        await expect(
          upgradeGateway.execute(
            `UPDATE T_FRIEND_RELATION SET REQUESTER_ALIAS_NAME = ? WHERE REQUESTER_USER_ID = 'u-1' AND ADDRESSEE_USER_ID = 'u-2'`,
            [badAlias],
          ),
        ).rejects.toThrow();
        await expect(
          upgradeGateway.execute(
            `UPDATE T_FRIEND_RELATION SET ADDRESSEE_ALIAS_NAME = ? WHERE REQUESTER_USER_ID = 'u-1' AND ADDRESSEE_USER_ID = 'u-2'`,
            [badAlias],
          ),
        ).rejects.toThrow();
      }

      // 非 ACCEPTED（PENDING / REJECTED / BLOCKED）での非 NULL 別名は CHECK 制約で拒否
      for (const addresseeId of ['u-3', 'u-4', 'u-5']) {
        await expect(
          upgradeGateway.execute(
            `UPDATE T_FRIEND_RELATION SET REQUESTER_ALIAS_NAME = '別名' WHERE REQUESTER_USER_ID = 'u-1' AND ADDRESSEE_USER_ID = ?`,
            [addresseeId],
          ),
        ).rejects.toThrow();
        await expect(
          upgradeGateway.execute(
            `UPDATE T_FRIEND_RELATION SET ADDRESSEE_ALIAS_NAME = '別名' WHERE REQUESTER_USER_ID = 'u-1' AND ADDRESSEE_USER_ID = ?`,
            [addresseeId],
          ),
        ).rejects.toThrow();
      }

      // ACCEPTED → BLOCKED 遷移で別名を残すと CHECK 制約で拒否され、双方 NULL クリアすれば成功する
      await expect(
        upgradeGateway.execute(
          `UPDATE T_FRIEND_RELATION
              SET FRIEND_STATUS = 'BLOCKED', BLOCKED_BY_USER_ID = 'u-1', RESPONDED_DATETIME = ?
            WHERE REQUESTER_USER_ID = 'u-1' AND ADDRESSEE_USER_ID = 'u-2'`,
          [LATER],
        ),
      ).rejects.toThrow();

      await upgradeGateway.execute(
        `UPDATE T_FRIEND_RELATION
            SET FRIEND_STATUS = 'BLOCKED',
                BLOCKED_BY_USER_ID = 'u-1',
                RESPONDED_DATETIME = ?,
                REQUESTER_ALIAS_NAME = NULL,
                ADDRESSEE_ALIAS_NAME = NULL
          WHERE REQUESTER_USER_ID = 'u-1' AND ADDRESSEE_USER_ID = 'u-2'`,
        [LATER],
      );
    } finally {
      upgradeDb.close();
    }
  });

  it('0003_unify_public_share.sql は T_SESSION_INVITE を廃止し、既存 T_SESSION_PUBLIC_SHARE 行へ GUEST_JOIN_ENABLED_FLG = 0 を追加して移行する', async () => {
    const upgradeDb = new SqliteD1Database(':memory:');
    try {
      upgradeDb.applySql(INITIAL_MIGRATION_SQL);
      upgradeDb.applySql(FRIEND_ALIAS_MIGRATION_SQL);
      const upgradeGateway = new D1DatabaseGateway(upgradeDb);

      await upgradeGateway.executeBatch([
        {
          sql: `INSERT INTO M_USER (USER_ID, FRIEND_CODE, DISPLAY_NAME, USER_STATUS, REGISTERED_DATETIME, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('u-1', 'AAAA2345', '太郎', 'ACTIVE', ?, NULL, 1, ?, ?)`,
          bindings: [NOW, NOW, NOW],
        },
        {
          sql: `INSERT INTO M_GUEST_PLAYER (OWNER_USER_ID, GUEST_PLAYER_ID, PLAYER_NAME, LINKED_USER_ID, LINKED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('u-1', 'g-1', 'ゲストA', NULL, NULL, 1, ?, ?)`,
          bindings: [NOW, NOW],
        },
        {
          sql: `INSERT INTO T_GAME_SESSION (GAME_SESSION_ID, GAME_DATE, GAME_FORMAT_TYPE, VENUE_NAME, INPUT_MODE_TYPE, SCORING_RULE_ID, POINT_RATE_AMOUNT, CHIP_RATE_AMOUNT, TABLE_FEE_SPLIT_TYPE, MEMO_TEXT, SHARE_SCOPE_TYPE, SESSION_STATUS, CREATED_USER_ID, DELETED_USER_ID, DELETED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('s-mig-3', '2026-04-01', 'FOUR_PLAYER', NULL, 'point', NULL, 50, 100, 'equal', '', 'PRIVATE', 'ACTIVE', 'u-1', NULL, NULL, 1, ?, ?)`,
          bindings: [NOW, NOW],
        },
        {
          sql: `INSERT INTO T_GAME_PARTICIPANT (GAME_SESSION_ID, PARTICIPANT_SLOT_NO, PARTICIPANT_TYPE, USER_ID, OWNER_USER_ID, GUEST_PLAYER_ID, PARTICIPANT_DISPLAY_NAME, CHIP_DELTA_COUNT, TABLE_FEE_PAID_AMOUNT, MANUAL_TABLE_FEE_AMOUNT, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('s-mig-3', 1, 'GUEST', NULL, 'u-1', 'g-1', 'ゲストA', 0, 0, 0, ?, ?)`,
          bindings: [NOW, NOW],
        },
        {
          sql: `INSERT INTO T_SESSION_INVITE (INVITE_TOKEN_HASH, GAME_SESSION_ID, PARTICIPANT_SLOT_NO, ISSUED_USER_ID, INVITE_STATUS, CLAIMED_USER_ID, EXPIRES_DATETIME, CLAIMED_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('legacy-inv-hash', 's-mig-3', 1, 'u-1', 'OPEN', NULL, ?, NULL, 1, ?, ?)`,
          bindings: [LATER, NOW, NOW],
        },
        {
          sql: `INSERT INTO T_SESSION_PUBLIC_SHARE (GAME_SESSION_ID, PUBLIC_TOKEN, PUBLIC_ENABLED_FLG, TOKEN_ROTATED_DATETIME, EXPIRES_DATETIME, LOCK_VERSION, SYS_CREATED_DATETIME, SYS_UPDATED_DATETIME)
                VALUES ('s-mig-3', 'existing_public_token_123456', 1, ?, NULL, 2, ?, ?)`,
          bindings: [NOW, NOW, NOW],
        },
      ]);

      upgradeDb.applySql(UNIFY_PUBLIC_SHARE_MIGRATION_SQL);

      const inviteTable = await upgradeGateway.queryFirst<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'T_SESSION_INVITE'`,
      );
      expect(inviteTable).toBeNull();

      const shareRow = await upgradeGateway.queryFirst<{
        PUBLIC_TOKEN: string;
        PUBLIC_ENABLED_FLG: number;
        GUEST_JOIN_ENABLED_FLG: number;
        LOCK_VERSION: number;
      }>(
        `SELECT PUBLIC_TOKEN, PUBLIC_ENABLED_FLG, GUEST_JOIN_ENABLED_FLG, LOCK_VERSION
           FROM T_SESSION_PUBLIC_SHARE
          WHERE GAME_SESSION_ID = 's-mig-3'`,
      );
      expect(shareRow).toEqual({
        PUBLIC_TOKEN: 'existing_public_token_123456',
        PUBLIC_ENABLED_FLG: 1,
        GUEST_JOIN_ENABLED_FLG: 0,
        LOCK_VERSION: 2,
      });

      await upgradeGateway.execute(
        `UPDATE T_SESSION_PUBLIC_SHARE SET GUEST_JOIN_ENABLED_FLG = 1 WHERE GAME_SESSION_ID = 's-mig-3'`,
      );
      await expect(
        upgradeGateway.execute(
          `UPDATE T_SESSION_PUBLIC_SHARE SET GUEST_JOIN_ENABLED_FLG = -1 WHERE GAME_SESSION_ID = 's-mig-3'`,
        ),
      ).rejects.toThrow();
    } finally {
      upgradeDb.close();
    }
  });
});
