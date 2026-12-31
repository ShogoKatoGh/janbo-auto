import { describe, expect, it } from 'vitest';
import { GameFormat } from '../../../src/domain/GameFormat.js';
import { ApiError } from '../../src/errors/ApiError.js';
import { Base64UrlBytes } from '../../src/values/Base64UrlBytes.js';
import { DisplayName } from '../../src/values/DisplayName.js';
import { EmailAddress } from '../../src/values/EmailAddress.js';
import { FriendCode } from '../../src/values/FriendCode.js';
import { GameFormatType } from '../../src/values/GameFormatType.js';
import { HalfGameEntryList } from '../../src/values/HalfGameEntryList.js';
import { UtcTimestamp } from '../../src/values/UtcTimestamp.js';

describe('小粒クラス境界値検証', () => {
  describe('UtcTimestamp', () => {
    it('ISO 8601 UTC 形式の生成・加算・日付抽出・前後比較が正確に動作する', () => {
      const ts = new UtcTimestamp('2026-04-01T12:34:56.789Z');
      expect(ts.toIsoString()).toBe('2026-04-01T12:34:56.789Z');
      expect(ts.toDateString()).toBe('2026-04-01');
      expect(ts.toEpochSeconds()).toBe(Math.floor(Date.parse('2026-04-01T12:34:56.789Z') / 1000));

      const after10Min = ts.addSeconds(600);
      expect(after10Min.toIsoString()).toBe('2026-04-01T12:44:56.789Z');
      expect(ts.isBefore(after10Min)).toBe(true);
      expect(after10Min.isAfter(ts)).toBe(true);
      expect(after10Min.isAtOrAfter(after10Min)).toBe(true);
      expect(ts.equals(new UtcTimestamp(new Date('2026-04-01T12:34:56.789Z')))).toBe(true);

      const now = new UtcTimestamp();
      expect(now.toIsoString()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    it('形式不正・非存在日付・非整数加算を ApiError(400) で拒否する', () => {
      expect(() => new UtcTimestamp('2026-04-01T12:34:56Z')).toThrow(ApiError);
      expect(() => new UtcTimestamp('2026-04-01T12:34:56.000+09:00')).toThrow(ApiError);
      expect(() => new UtcTimestamp('2026-02-30T00:00:00.000Z')).toThrow(ApiError);
      expect(() => new UtcTimestamp(new Date(Number.NaN))).toThrow(ApiError);
      expect(() => new UtcTimestamp('2026-04-01T00:00:00.000Z').addSeconds(1.5)).toThrow(ApiError);
    });
  });

  describe('EmailAddress', () => {
    it('前後空白除去・小文字正規化・Apple 非公開リレーメール判定が動作する', () => {
      const normal = new EmailAddress('  Taro.Mahjong+Test@Example.COM ');
      expect(normal.toString()).toBe('taro.mahjong+test@example.com');
      expect(normal.domain()).toBe('example.com');
      expect(normal.isApplePrivateRelay()).toBe(false);
      expect(normal.equals(new EmailAddress('taro.mahjong+test@example.com'))).toBe(true);

      const relay = new EmailAddress('abc123xyz@privaterelay.appleid.com');
      expect(relay.isApplePrivateRelay()).toBe(true);

      const boundary254 = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(57)}.com`;
      expect(boundary254.length).toBe(254);
      expect(new EmailAddress(boundary254).toString()).toBe(boundary254);
    });

    it('不正形式および上限超過のメールアドレスを ApiError(400) で拒否する', () => {
      const over254 = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.com`;
      expect(over254.length).toBe(255);
      const invalidCases = [
        '',
        '   ',
        'no-at-symbol.example.com',
        'a@b@example.com',
        '.leading@example.com',
        'trailing.@example.com',
        'double..dot@example.com',
        'space here@example.com',
        'user@localhost',
        'user@-bad.example.com',
        'user@example.c',
        `${'a'.repeat(65)}@example.com`,
        over254,
      ];
      for (const candidate of invalidCases) {
        expect(() => new EmailAddress(candidate)).toThrow(ApiError);
      }
    });
  });

  describe('DisplayName', () => {
    it('前後空白除去後 1〜16 文字（サロゲートペア含む）を受け入れる', () => {
      const min = new DisplayName(' 雀 ');
      expect(min.toString()).toBe('雀');
      expect(min.characterCount()).toBe(1);

      const maxAscii = new DisplayName('1234567890123456');
      expect(maxAscii.characterCount()).toBe(16);

      const maxEmoji = new DisplayName('🀄'.repeat(16));
      expect(maxEmoji.characterCount()).toBe(16);
      expect(maxEmoji.equals(new DisplayName(`  ${'🀄'.repeat(16)}  `))).toBe(true);
    });

    it('空文字・空白のみ・17文字・制御文字を ApiError(400) で拒否する', () => {
      expect(() => new DisplayName('')).toThrow(ApiError);
      expect(() => new DisplayName('   \u3000  ')).toThrow(ApiError);
      expect(() => new DisplayName('12345678901234567')).toThrow(ApiError);
      expect(() => new DisplayName('🀄'.repeat(17))).toThrow(ApiError);
      expect(() => new DisplayName('太郎\n花子')).toThrow(ApiError);
      expect(() => new DisplayName('太郎\t花子')).toThrow(ApiError);
    });
  });

  describe('FriendCode', () => {
    it('自動採番は紛らわしい文字（0, O, 1, I, L）を含まない8文字大文字英数字を生成する', () => {
      const forbidden = /[0O1IL]/;
      for (let i = 0; i < 64; i += 1) {
        const generated = new FriendCode();
        expect(generated.toString()).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
        expect(forbidden.test(generated.toString())).toBe(false);
        expect(generated.formatted()).toBe(
          `${generated.toString().slice(0, 4)}-${generated.toString().slice(4)}`,
        );
      }

      const normalized = new FriendCode('  ab23cd45 ');
      expect(normalized.toString()).toBe('AB23CD45');
      expect(normalized.equals(new FriendCode('AB23CD45'))).toBe(true);
    });

    it('桁数不正・紛らわしい文字・記号含有を ApiError(400) で拒否する', () => {
      const invalidCodes = [
        '',
        'AB23CD4',
        'AB23CD456',
        '0B23CD45',
        'OB23CD45',
        '1B23CD45',
        'IB23CD45',
        'LB23CD45',
        'AB23-CD45',
      ];
      for (const candidate of invalidCodes) {
        expect(() => new FriendCode(candidate)).toThrow(ApiError);
      }
    });
  });

  describe('Base64UrlBytes', () => {
    it('相互変換・定数時間比較・不正エンコード拒否が正確に動作する', () => {
      const source = new Uint8Array([0, 15, 251, 255, 65]);
      const wrapped = new Base64UrlBytes(source);
      const decoded = new Base64UrlBytes(wrapped.toBase64Url());

      expect(decoded.toHex()).toBe('000ffbff41');
      expect(decoded.constantTimeEquals(wrapped)).toBe(true);
      expect(decoded.constantTimeEquals(new Base64UrlBytes(new Uint8Array([0, 15, 251, 255, 66])))).toBe(
        false,
      );
      expect(() => new Base64UrlBytes('invalid+char')).toThrow(ApiError);
      expect(() => new Base64UrlBytes('abc=')).toThrow(ApiError);
      expect(() => new Base64UrlBytes('a')).toThrow(ApiError);
    });
  });

  describe('GameFormatType', () => {
    it('FOUR_PLAYER / THREE_PLAYER を解決し予約区分 FREE_SOLO や未定義値を 400 UNSUPPORTED_GAME_FORMAT で拒否する', () => {
      const four = new GameFormatType('FOUR_PLAYER');
      expect(four.toCode()).toBe('FOUR_PLAYER');
      expect(four.toDomainFormat()).toBe(GameFormat.FOUR_PLAYER);

      const three = new GameFormatType('THREE_PLAYER');
      expect(three.toCode()).toBe('THREE_PLAYER');
      expect(three.toDomainFormat()).toBe(GameFormat.THREE_PLAYER);

      for (const invalid of ['FREE_SOLO', 'UNKNOWN', '', null, undefined, 4]) {
        let caught: unknown = null;
        try {
          new GameFormatType(invalid, 'gameFormatType');
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(ApiError);
        expect((caught as ApiError).status).toBe(400);
        expect((caught as ApiError).code).toBe('UNSUPPORTED_GAME_FORMAT');
      }
    });
  });

  describe('HalfGameEntryList', () => {
    it('raw 入力時に startScoreAmount が不正値（0・負数・非1000点単位・NaN・null相当）であれば暗黙補完せず 500 INTERNAL_SERVER_ERROR を送出する', () => {
      const validEntries = [
        { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 50000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
        { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
        { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
      ];
      for (const invalidStart of [0, -35000, 35500, 35000.5, Number.NaN, null as unknown as number]) {
        let caught: unknown = null;
        try {
          new HalfGameEntryList(validEntries, {
            gameFormat: GameFormat.THREE_PLAYER,
            inputModeType: 'raw',
            startScoreAmount: invalidStart,
            hasParticipantSlot: (slotNo) => slotNo >= 1 && slotNo <= 3,
            seatOrderErrorCode: 'INVALID_TIE_PRIORITY_ORDER',
            seatOrderFieldLabel: 'tiePriorityOrder',
          });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(ApiError);
        expect((caught as ApiError).status).toBe(500);
        expect((caught as ApiError).code).toBe('INTERNAL_SERVER_ERROR');
      }
    });
  });
});
