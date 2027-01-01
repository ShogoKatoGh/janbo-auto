import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { SingleFileHtmlBuilder } from '../scripts/build-index.mjs';
import { JanboStore } from '../src/domain/index.js';
import { CloudSyncClient } from '../src/ui/CloudSyncClient.js';
import { PendingMutationQueue } from '../src/ui/PendingMutationQueue.js';
import { QrCodeSvg } from '../src/ui/QrCodeSvg.js';
import { SessionRoomConnection } from '../src/ui/SessionRoomConnection.js';

const currentDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(currentDir, '..');

/**
 * テスト用のインメモリストレージアダプタクラスである。
 */
class MemoryStorage {
  #map = new Map();
  #failOnSet = false;
  #failOnGet = false;

  /**
   * テスト用に `setItem` または `getItem` の障害を注入する。
   * @param {{ failOnSet?: boolean, failOnGet?: boolean }} options 障害フラグ
   */
  setFailureMode(options = {}) {
    if ('failOnSet' in options) {
      this.#failOnSet = Boolean(options.failOnSet);
    }
    if ('failOnGet' in options) {
      this.#failOnGet = Boolean(options.failOnGet);
    }
  }

  /**
   * 指定キーの保存文字列を取得する。
   * @param {string} key 保存キー
   * @returns {string|null} 保存文字列または `null`
   */
  getItem(key) {
    if (this.#failOnGet) {
      throw new Error('模擬ストレージ読込障害');
    }
    return this.#map.has(key) ? this.#map.get(key) : null;
  }

  /**
   * 指定キーへ文字列を保存する。
   * @param {string} key 保存キー
   * @param {string} value 保存文字列
   */
  setItem(key, value) {
    if (this.#failOnSet) {
      throw new Error('模擬ストレージ書込障害（QuotaExceededError）');
    }
    this.#map.set(key, String(value));
  }

  /**
   * 指定キーを削除する。
   * @param {string} key 保存キー
   */
  removeItem(key) {
    this.#map.delete(key);
  }
}

/**
 * `fetch` モック用の JSON Response を生成する。
 * @param {number} status HTTP ステータス
 * @param {unknown} payload JSON 本文
 * @returns {{ ok: boolean, status: number, text: () => Promise<string> }} 模擬 Response
 */
function createJsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return payload === undefined ? '' : JSON.stringify(payload);
    },
  };
}

/**
 * ISO/IEC 18004 誤り訂正レベル M（Version 1〜10）の独立検証デコーダである。
 * `QrCodeSvg` の出力マトリクスから機能パターン・形式情報・バージョン情報・マスク解除・インターリーブ解除・
 * Reed-Solomon シンドローム全0・Byte モード UTF-8 復号を数学的に検証する。
 */
class IsoQrVerifier {
  static #SPECS = [
    { version: 1, n: 21, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, countBits: 8 },
    { version: 2, n: 25, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, countBits: 8 },
    { version: 3, n: 29, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, countBits: 8 },
    { version: 4, n: 33, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, countBits: 8 },
    { version: 5, n: 37, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, countBits: 8 },
    { version: 6, n: 41, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, countBits: 8 },
    { version: 7, n: 45, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, countBits: 8 },
    { version: 8, n: 49, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, countBits: 8 },
    { version: 9, n: 53, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, countBits: 8 },
    { version: 10, n: 57, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, countBits: 16 },
  ];

  #qr;
  #gfExp;
  #gfLog;

  /**
   * 検証対象 `QrCodeSvg` インスタンスを受け取り検証器を生成する。
   * @param {QrCodeSvg} qr 検証対象 QR コード
   */
  constructor(qr) {
    this.#qr = qr;
    this.#gfExp = new Uint8Array(512);
    this.#gfLog = new Uint8Array(256);
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
      this.#gfExp[i] = x;
      this.#gfLog[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i += 1) {
      this.#gfExp[i] = this.#gfExp[i - 255];
    }
  }

  /**
   * 機能パターン・形式情報・バージョン情報・RS シンドローム・Byte モード復号結果を全検証し、復号文字列を返す。
   * @returns {string} 復号された UTF-8 文字列
   */
  verifyAndDecode() {
    const qr = this.#qr;
    const version = qr.version();
    const spec = IsoQrVerifier.#SPECS[version - 1];
    assert.ok(spec, `未対応バージョン: ${version}`);
    const n = spec.n;
    assert.equal(qr.moduleCount(), n);

    // 1. 3隅の 7x7 ファインダパターン検証
    for (const [br, bc] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
      for (let dr = 0; dr < 7; dr += 1) {
        for (let dc = 0; dc < 7; dc += 1) {
          const expected =
            dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
          assert.equal(qr.isDark(br + dr, bc + dc), expected, `Finder mismatch at (${br + dr},${bc + dc})`);
        }
      }
    }

    // 2. タイミングパターンおよび固定暗モジュール検証
    for (let i = 8; i < n - 8; i += 1) {
      assert.equal(qr.isDark(6, i), i % 2 === 0);
      assert.equal(qr.isDark(i, 6), i % 2 === 0);
    }
    assert.equal(qr.isDark(4 * version + 9, 8), true);

    // 3. 形式情報 2箇所の一致・BCH(15,5) 剰余=0・EC Level M・マスク一致検証
    const copy1Coords = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
      [8, 7], [8, 8], [7, 8],
      [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    let fmt1 = 0;
    for (const [r, c] of copy1Coords) {
      fmt1 = (fmt1 << 1) | (qr.isDark(r, c) ? 1 : 0);
    }
    let fmt2 = 0;
    for (let i = 0; i < 7; i += 1) {
      fmt2 = (fmt2 << 1) | (qr.isDark(n - 1 - i, 8) ? 1 : 0);
    }
    for (let i = 0; i < 8; i += 1) {
      fmt2 = (fmt2 << 1) | (qr.isDark(8, n - 8 + i) ? 1 : 0);
    }
    assert.equal(fmt1, fmt2, '形式情報 2箇所が一致しない');
    const unmaskedFmt = fmt1 ^ 0x5412;
    let bchRem = unmaskedFmt;
    for (let bit = 14; bit >= 10; bit -= 1) {
      if ((bchRem >>> bit) & 1) {
        bchRem ^= 0x537 << (bit - 10);
      }
    }
    assert.equal(bchRem, 0, '形式情報 BCH 剰余が 0 ではない');
    const ecIndicator = (unmaskedFmt >>> 13) & 0x03;
    const maskPattern = (unmaskedFmt >>> 10) & 0x07;
    assert.equal(ecIndicator, 0, 'EC Level M (00) ではない');
    assert.equal(maskPattern, qr.maskPattern());

    // 4. Version 7〜10 のバージョン情報 2箇所一致・Golay(18,6) 剰余=0 検証
    if (version >= 7) {
      let verTopRight = 0;
      let verBottomLeft = 0;
      for (let i = 0; i < 18; i += 1) {
        const a = Math.floor(i / 3);
        const b = n - 11 + (i % 3);
        if (qr.isDark(a, b)) verTopRight |= 1 << i;
        if (qr.isDark(b, a)) verBottomLeft |= 1 << i;
      }
      assert.equal(verTopRight, verBottomLeft, 'バージョン情報 2箇所が一致しない');
      let golayRem = verTopRight;
      for (let bit = 17; bit >= 12; bit -= 1) {
        if ((golayRem >>> bit) & 1) {
          golayRem ^= 0x1f25 << (bit - 12);
        }
      }
      assert.equal(golayRem, 0, 'バージョン情報 Golay 剰余が 0 ではない');
      assert.equal(verTopRight >>> 12, version, 'バージョン情報内のバージョン番号が一致しない');
    }

    // 5. マスク解除＋ジグザグ逆走査で全コード語抽出
    const rawBits = [];
    let upward = true;
    for (let rightCol = n - 1; rightCol >= 1; rightCol -= 2) {
      if (rightCol === 6) rightCol = 5;
      for (let step = 0; step < n; step += 1) {
        const r = upward ? n - 1 - step : step;
        for (let dc = 0; dc < 2; dc += 1) {
          const c = rightCol - dc;
          if (qr.isFunctionModule(r, c)) continue;
          let bit = qr.isDark(r, c) ? 1 : 0;
          if (qr.shouldMaskModule(maskPattern, r, c)) {
            bit ^= 1;
          }
          rawBits.push(bit);
        }
      }
      upward = !upward;
    }

    const totalBlocks = spec.g1Blocks + spec.g2Blocks;
    const totalDataCodewords = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
    const totalCodewords = totalDataCodewords + totalBlocks * spec.ecPerBlock;
    const codewords = new Uint8Array(totalCodewords);
    for (let i = 0; i < totalCodewords; i += 1) {
      let b = 0;
      for (let k = 0; k < 8; k += 1) {
        b = (b << 1) | rawBits[i * 8 + k];
      }
      codewords[i] = b;
    }

    // 6. インターリーブ解除 → 各ブロックの Reed-Solomon シンドローム全0検証
    const dataBlocks = [];
    const ecBlocks = [];
    for (let i = 0; i < spec.g1Blocks; i += 1) {
      dataBlocks.push(new Uint8Array(spec.g1Data));
      ecBlocks.push(new Uint8Array(spec.ecPerBlock));
    }
    for (let i = 0; i < spec.g2Blocks; i += 1) {
      dataBlocks.push(new Uint8Array(spec.g2Data));
      ecBlocks.push(new Uint8Array(spec.ecPerBlock));
    }

    let cursor = 0;
    const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
    for (let col = 0; col < maxDataLen; col += 1) {
      for (let b = 0; b < totalBlocks; b += 1) {
        if (col < dataBlocks[b].length) {
          dataBlocks[b][col] = codewords[cursor];
          cursor += 1;
        }
      }
    }
    for (let col = 0; col < spec.ecPerBlock; col += 1) {
      for (let b = 0; b < totalBlocks; b += 1) {
        ecBlocks[b][col] = codewords[cursor];
        cursor += 1;
      }
    }

    for (let b = 0; b < totalBlocks; b += 1) {
      const fullBlock = new Uint8Array(dataBlocks[b].length + ecBlocks[b].length);
      fullBlock.set(dataBlocks[b], 0);
      fullBlock.set(ecBlocks[b], dataBlocks[b].length);
      // 評価点 α^0, α^1, ..., α^(ecPerBlock-1) の全シンドロームが 0 であること
      for (let s = 0; s < spec.ecPerBlock; s += 1) {
        let evalVal = 0;
        const root = this.#gfExp[s];
        for (let i = 0; i < fullBlock.length; i += 1) {
          const mul =
            evalVal === 0 || root === 0
              ? 0
              : this.#gfExp[this.#gfLog[evalVal] + this.#gfLog[root]];
          evalVal = mul ^ fullBlock[i];
        }
        assert.equal(evalVal, 0, `RS シンドローム不一致: version=${version}, block=${b}, s=${s}`);
      }
    }

    // 7. 復元データバイト列から Byte モード指示子・文字数・UTF-8 文字列を復号
    const dataBits = [];
    for (const block of dataBlocks) {
      for (const byte of block) {
        for (let shift = 7; shift >= 0; shift -= 1) {
          dataBits.push((byte >>> shift) & 1);
        }
      }
    }
    const readBits = (offset, len) => {
      let v = 0;
      for (let i = 0; i < len; i += 1) {
        v = (v << 1) | dataBits[offset + i];
      }
      return v;
    };
    const mode = readBits(0, 4);
    assert.equal(mode, 4, 'Byte モード指示子 (0100) ではない');
    const byteCount = readBits(4, spec.countBits);
    const outBytes = new Uint8Array(byteCount);
    const payloadStart = 4 + spec.countBits;
    for (let i = 0; i < byteCount; i += 1) {
      outBytes[i] = readBits(payloadStart + i * 8, 8);
    }
    return new TextDecoder().decode(outBytes);
  }
}

/**
 * テスト用のクラウド対局スナップショット（`BootstrapSessionItem` 互換）を生成する。
 * @param {object} [overrides] 上書き項目
 * @returns {object} クラウド対局スナップショット
 */
function buildSampleCloudSession(overrides = {}) {
  return {
    gameSessionId: 'sess-100',
    gameDate: '2026-07-05',
    gameFormatType: 'FOUR_PLAYER',
    venueName: null,
    inputModeType: 'raw',
    scoringRuleId: 'rule-one-three',
    appliedRule: {
      ruleName: '10-30（標準）',
      startScoreAmount: 25000,
      returnScoreAmount: 30000,
      uma1stTenth: 300,
      uma2ndTenth: 100,
      uma3rdTenth: -100,
      uma4thTenth: -300,
      roundingUnitAmount: 1000,
      roundingMethodType: 'goshya',
      tieRuleType: 'split',
      tobiEnabled: true,
      tobiBonusTenth: 100,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenaltyTenth: 0,
      yakitoriModeType: 'top',
    },
    pointRateAmount: 50,
    chipRateAmount: 100,
    tableFeeSplitType: 'equal',
    memoText: '金曜セット',
    shareScopeType: 'SHARED',
    sessionStatus: 'ACTIVE',
    createdUserId: 'u-self',
    lockVersion: 5,
    participants: [
      {
        slotNo: 1,
        participantType: 'USER',
        userId: 'u-self',
        ownerUserId: null,
        guestPlayerId: null,
        displayName: '自分太郎',
        chipDeltaCount: 2,
        tableFeePaidAmount: 4000,
        manualTableFeeAmount: 0,
      },
      {
        slotNo: 2,
        participantType: 'USER',
        userId: 'u-friend',
        ownerUserId: null,
        guestPlayerId: null,
        displayName: '相手花子',
        chipDeltaCount: -2,
        tableFeePaidAmount: 0,
        manualTableFeeAmount: 0,
      },
      {
        slotNo: 3,
        participantType: 'GUEST',
        userId: null,
        ownerUserId: 'u-self',
        guestPlayerId: 'g-own-1',
        displayName: '自ゲスト鈴木',
        chipDeltaCount: 0,
        tableFeePaidAmount: 0,
        manualTableFeeAmount: 0,
      },
      {
        slotNo: 4,
        participantType: 'GUEST',
        userId: null,
        ownerUserId: 'u-friend',
        guestPlayerId: 'g-own-1',
        displayName: '他ゲスト佐藤',
        chipDeltaCount: 0,
        tableFeePaidAmount: 0,
        manualTableFeeAmount: 0,
      },
    ],
    halfGames: [
      {
        halfGameNo: 1,
        halfGameId: 'hg-1',
        lockVersion: 1,
        entries: [
          { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 42000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
          { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 31000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
          { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 29000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
          { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: -2000, directPointTenth: null, tobiTargetSlotNo: 1, yakitori: false },
        ],
      },
    ],
    settledTransfers: [],
    publicShare: null,
    ...overrides,
  };
}

/**
 * ログイン済みの `CloudSyncClient` テストインスタンスを生成する。
 * @param {(url: string, init: RequestInit) => Promise<any>} fetchHandler モック fetch ハンドラ
 * @param {object} [extraOptions] 追加オプション
 * @returns {Promise<{ client: CloudSyncClient, tokenStorage: MemoryStorage }>} クライアントとストレージ
 */
async function createAuthenticatedClient(fetchHandler, extraOptions = {}) {
  const tokenStorage = new MemoryStorage();
  const client = new CloudSyncClient({
    location: { protocol: 'https:', origin: 'https://janbo.example.com' },
    tokenStorage,
    fetch: async (url, init) => {
      if (url === '/api/v1/auth/otp/verify') {
        return createJsonResponse(200, {
          accessToken: 'at-init',
          accessTokenExpiresAt: '2026-08-01T00:15:00.000Z',
          refreshToken: 'rt-init',
          refreshTokenExpiresAt: '2026-09-01T00:00:00.000Z',
          user: {
            userId: 'u-self',
            friendCode: 'SELF1234',
            displayName: '自分太郎',
            userStatus: 'ACTIVE',
            lockVersion: 1,
          },
        });
      }
      return fetchHandler(url, init);
    },
    ...extraOptions,
  });
  await client.verifyOtp({ challengeId: 'ch-init', code: '123456' });
  return { client, tokenStorage };
}

describe('QrCodeSvg: ISO/IEC 18004 Byteモード(EC M, Version 1〜10) SVG生成と異常系検証', () => {
  it('Version 1（8文字フレンドコード）〜 Version 10（213バイトURL・16bit文字数指示子）まで全ブロックRSシンドローム0かつ完全復号一致する', () => {
    const cases = [
      { label: 'V1 8文字フレンドコード', text: 'AB12CD34', expectedVersion: 1 },
      { label: 'V1 最大14バイト', text: '12345678901234', expectedVersion: 1 },
      { label: 'V2 26バイト', text: 'https://j.ex/i/12345678901', expectedVersion: 2 },
      { label: 'V3 42バイト', text: 'https://janbo.example.com/invite/123456789', expectedVersion: 3 },
      { label: 'V4 62バイト(2ブロック)', text: 'A'.repeat(62), expectedVersion: 4 },
      { label: 'V5 84バイト(2ブロック)', text: 'https://janbo.example.com/invite/' + 'a'.repeat(51), expectedVersion: 5 },
      { label: 'V6 106バイト(4ブロック)', text: 'https://janbo.example.com/invite/' + 'b'.repeat(73), expectedVersion: 6 },
      { label: 'V7 122バイト(VersionInfo有・招待URL)', text: 'https://janbo.example.com/invite/' + 'c'.repeat(89), expectedVersion: 7 },
      { label: 'V8 152バイト(異長Group1+Group2)', text: 'https://janbo.example.com/invite/' + 'd'.repeat(119), expectedVersion: 8 },
      { label: 'V9 UTF-8マルチバイト混在', text: 'https://janbo.example.com/s/雀卓共有トークン_' + 'e'.repeat(120), expectedVersion: 9 },
      { label: 'V10 最大213バイト(16bit文字数指示子)', text: 'https://janbo.example.com/invite/' + 'z'.repeat(180), expectedVersion: 10 },
    ];

    for (const tc of cases) {
      const qr = new QrCodeSvg(tc.text);
      assert.equal(qr.version(), tc.expectedVersion, `${tc.label}: version mismatch`);
      assert.equal(qr.errorCorrectionLevel(), 'M');
      assert.equal(qr.text(), tc.text);

      // 独立 ISO/IEC 18004 検証器で RS シンドローム全0 ＆ 完全逆復号を検証
      const decoded = new IsoQrVerifier(qr).verifyAndDecode();
      assert.equal(decoded, tc.text, `${tc.label}: decoded text mismatch`);

      // SVG 出力検証
      const svg = qr.toSvgString();
      const expectedViewBox = qr.moduleCount() + 8;
      assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
      assert.ok(svg.includes(`viewBox="0 0 ${expectedViewBox} ${expectedViewBox}"`));
      assert.ok(svg.includes(`data-qr-version="${tc.expectedVersion}"`));
      assert.ok(svg.includes('<path d="M'));
      assert.ok(svg.endsWith('</svg>'));
      assert.equal(/<\/script/i.test(svg), false);
    }
  });

  it('描画オプション・属性エスケープ・異常入力（空文字・非文字列・容量超過・不正オプション・範囲外座標）を厳格検証する', () => {
    const customQr = new QrCodeSvg('FRD88888', {
      quietZone: 2,
      darkColor: '#000',
      lightColor: '#fff',
      ariaLabel: '招待 "QR" <script>&test',
      size: 240,
    });
    const customSvg = customQr.toSvgString();
    assert.ok(customSvg.includes('viewBox="0 0 25 25"'));
    assert.ok(customSvg.includes('width="240" height="240"'));
    assert.ok(customSvg.includes('aria-label="招待 &quot;QR&quot; &lt;script&gt;&amp;test"'));
    assert.equal(customSvg.includes('<script>'), false);

    // 異常入力は暗黙補完せず明示エラーを送出
    assert.throws(() => new QrCodeSvg(''), /1文字以上の文字列/);
    assert.throws(() => new QrCodeSvg(null), /1文字以上の文字列/);
    assert.throws(() => new QrCodeSvg(undefined), /1文字以上の文字列/);
    assert.throws(() => new QrCodeSvg(12345), /1文字以上の文字列/);
    assert.throws(() => new QrCodeSvg('a'.repeat(214)), /データ容量上限.*超過/);
    assert.throws(() => new QrCodeSvg('雀'.repeat(72)), /データ容量上限.*超過/); // 72 * 3 = 216 bytes
    assert.throws(() => new QrCodeSvg('AB12CD34', { quietZone: -1 }), /quietZone/);
    assert.throws(() => new QrCodeSvg('AB12CD34', { quietZone: 17 }), /quietZone/);
    assert.throws(() => new QrCodeSvg('AB12CD34', { size: 16 }), /size/);
    assert.throws(() => new QrCodeSvg('AB12CD34', { darkColor: '   ' }), /darkColor/);
    assert.throws(() => customQr.isDark(-1, 0), /範囲外/);
    assert.throws(() => customQr.isDark(0, 21), /範囲外/);
  });
});

describe('PendingMutationQueue: 永続化・FIFO・通信断保持・409自動停止・2択解決・永久エラー検証 (RULE-CLD-008/009)', () => {
  it('永続化・復元・FIFO順序保持・破損データ読込エラー・書込失敗ロールバックを検証する', () => {
    const storage = new MemoryStorage();
    let clockSeq = 0;
    const queue = new PendingMutationQueue({
      storage,
      clock: () => `2026-07-05T10:00:0${clockSeq++}.000Z`,
    });
    assert.equal(queue.count(), 0);
    assert.equal(queue.peek(), null);

    const c1 = queue.enqueue({
      mutationId: 'm-1',
      sessionId: 's-1',
      baseVersion: 1,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 100, chipRateAmount: 200 },
    });
    const c2 = queue.enqueue({
      mutationId: 'm-2',
      sessionId: 's-2',
      baseVersion: 3,
      commandType: 'DELETE_SESSION',
      payload: null,
    });
    assert.equal(c1.enqueuedAt, '2026-07-05T10:00:00.000Z');
    assert.equal(c2.enqueuedAt, '2026-07-05T10:00:01.000Z');
    assert.equal(queue.count(), 2);
    assert.equal(queue.countForSession('s-1'), 1);
    assert.equal(queue.countForSession('s-2'), 1);
    assert.equal(queue.countForSession('s-none'), 0);

    // 端末内永続ストアキーへ保存され、再生成時に FIFO 順で復元される
    const rawStored = storage.getItem('janbo_auto_cloud_pending_mutations_v1');
    assert.ok(rawStored);
    const restored = new PendingMutationQueue({ storage });
    assert.equal(restored.count(), 2);
    assert.deepEqual(
      [...restored].map((m) => m.mutationId),
      ['m-1', 'm-2']
    );

    // 重複 mutationId・不正 commandType・不正 baseVersion は拒否
    assert.throws(
      () =>
        queue.enqueue({
          mutationId: 'm-1',
          sessionId: 's-1',
          baseVersion: 1,
          commandType: 'UPDATE_RATES',
          payload: { pointRateAmount: 50, chipRateAmount: 0 },
        }),
      /既に未送信キューに存在/
    );
    assert.throws(
      () =>
        queue.enqueue({
          mutationId: 'm-bad-cmd',
          sessionId: 's-1',
          baseVersion: 1,
          commandType: 'RESTORE_SESSION',
          payload: {},
        }),
      /commandType が未定義/
    );
    assert.throws(
      () =>
        queue.enqueue({
          mutationId: 'm-bad-ver',
          sessionId: 's-1',
          baseVersion: 0,
          commandType: 'UPDATE_RATES',
          payload: {},
        }),
      /baseVersion が不正/
    );

    // 書込失敗時は例外を握り潰さずメモリ状態もロールバックされる (RULE-CMN-005)
    storage.setFailureMode({ failOnSet: true });
    assert.throws(
      () =>
        queue.enqueue({
          mutationId: 'm-3',
          sessionId: 's-1',
          baseVersion: 1,
          commandType: 'UPDATE_CHIPS',
          payload: { chipsBySlot: [] },
        }),
      /模擬ストレージ書込障害/
    );
    assert.equal(queue.count(), 2);
    storage.setFailureMode({ failOnSet: false });

    // 破損データ読込時は暗黙初期化せず即エラー停止する
    const brokenStorage1 = new MemoryStorage();
    brokenStorage1.setItem('janbo_auto_cloud_pending_mutations_v1', '{broken-json');
    assert.throws(() => new PendingMutationQueue({ storage: brokenStorage1 }), /JSON 構文が破損/);

    const brokenStorage2 = new MemoryStorage();
    brokenStorage2.setItem('janbo_auto_cloud_pending_mutations_v1', '{"not":"array"}');
    assert.throws(() => new PendingMutationQueue({ storage: brokenStorage2 }), /配列ではありません/);

    const brokenStorage3 = new MemoryStorage();
    brokenStorage3.setItem(
      'janbo_auto_cloud_pending_mutations_v1',
      JSON.stringify([
        { mutationId: 'dup', sessionId: 's-1', baseVersion: 1, commandType: 'DELETE_SESSION', payload: null, enqueuedAt: '2026-07-05T10:00:00.000Z' },
        { mutationId: 'dup', sessionId: 's-2', baseVersion: 1, commandType: 'DELETE_SESSION', payload: null, enqueuedAt: '2026-07-05T10:00:01.000Z' },
      ])
    );
    assert.throws(() => new PendingMutationQueue({ storage: brokenStorage3 }), /重複した mutationId/);

    const brokenStorage4 = new MemoryStorage();
    brokenStorage4.setItem('janbo_auto_cloud_pending_mutations_v1', '');
    assert.throws(() => new PendingMutationQueue({ storage: brokenStorage4 }), /破損しています/);
  });

  it('flush: FIFO順次送信・成功分のみ除去・通信断/5xxでの未同期保持・再接続完了を検証する', async () => {
    const storage = new MemoryStorage();
    const queue = new PendingMutationQueue({ storage });
    queue.enqueue({
      mutationId: 'm-1',
      sessionId: 's-1',
      baseVersion: 5,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 100, chipRateAmount: 100 },
    });
    queue.enqueue({
      mutationId: 'm-2',
      sessionId: 's-1',
      baseVersion: 5,
      commandType: 'UPDATE_CHIPS',
      payload: { chipsBySlot: [{ slotNo: 1, chipDeltaCount: 2 }] },
    });
    queue.enqueue({
      mutationId: 'm-3',
      sessionId: 's-2',
      baseVersion: 2,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 50, chipRateAmount: 0 },
    });

    const sentLog = [];
    let attempt = 0;
    const mockClient = {
      async mutateSession(sessionId, cmd) {
        attempt += 1;
        sentLog.push({ sessionId, mutationId: cmd.mutationId, baseVersion: cmd.baseVersion });
        if (attempt === 1) {
          return {
            mutationId: cmd.mutationId,
            commandType: cmd.commandType,
            lockVersion: 6,
            session: buildSampleCloudSession({ gameSessionId: sessionId, lockVersion: 6 }),
          };
        }
        if (attempt === 2) {
          const err = new Error('クラウドサーバーへ接続できませんでした');
          err.status = 0;
          err.code = 'NETWORK_ERROR';
          throw err;
        }
        if (attempt === 3) {
          const err = new Error('一時的なサーバー障害');
          err.status = 503;
          err.code = 'SERVICE_UNAVAILABLE';
          throw err;
        }
        const nextVer = cmd.baseVersion + 1;
        return {
          mutationId: cmd.mutationId,
          commandType: cmd.commandType,
          lockVersion: nextVer,
          session: buildSampleCloudSession({ gameSessionId: sessionId, lockVersion: nextVer }),
        };
      },
    };

    const appliedEvents = [];
    const tempErrors = [];
    // 1回目 flush: m-1 成功、m-2 で NETWORK_ERROR → m-1 のみ除去・m-2 の baseVersion は 6 へ繰り上げ保持
    const res1 = await queue.flush(mockClient, {
      onApplied: (outcome, item) => appliedEvents.push(item.mutationId),
      onTemporaryError: (err, item) => tempErrors.push({ code: err.code, id: item.mutationId }),
    });
    assert.equal(res1.status, 'deferred');
    assert.equal(res1.flushedCount, 1);
    assert.deepEqual(appliedEvents, ['m-1']);
    assert.deepEqual(tempErrors, [{ code: 'NETWORK_ERROR', id: 'm-2' }]);
    assert.equal(queue.count(), 2);
    assert.equal(queue.peek().mutationId, 'm-2');
    assert.equal(queue.peek().baseVersion, 6);
    assert.equal(queue.hasPermanentError(), false);
    assert.equal(queue.lastError().code, 'NETWORK_ERROR');

    // 2回目 flush: 503 一時障害時もコマンドを破棄せず未同期保持
    const res2 = await queue.flush(mockClient);
    assert.equal(res2.status, 'deferred');
    assert.equal(res2.flushedCount, 0);
    assert.equal(queue.count(), 2);
    assert.equal(queue.lastError().status, 503);

    // 3回目 flush: 通信復帰で m-2 (baseVersion=6)・m-3 (baseVersion=2) が順次完了
    const res3 = await queue.flush(mockClient);
    assert.equal(res3.status, 'completed');
    assert.equal(res3.flushedCount, 2);
    assert.equal(queue.count(), 0);
    assert.equal(queue.lastError(), null);
    assert.deepEqual(sentLog, [
      { sessionId: 's-1', mutationId: 'm-1', baseVersion: 5 },
      { sessionId: 's-1', mutationId: 'm-2', baseVersion: 6 },
      { sessionId: 's-1', mutationId: 'm-2', baseVersion: 6 },
      { sessionId: 's-1', mutationId: 'm-2', baseVersion: 6 },
      { sessionId: 's-2', mutationId: 'm-3', baseVersion: 2 },
    ]);
  });

  it('409 Conflict自動停止と2択競合解決（①最新を取り込む／②自分の変更で上書き・再競合）を検証する', async () => {
    const storage = new MemoryStorage();
    const queue = new PendingMutationQueue({ storage });
    queue.enqueue({
      mutationId: 'm-c1',
      sessionId: 'sess-100',
      baseVersion: 5,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 100, chipRateAmount: 200 },
    });
    queue.enqueue({
      mutationId: 'm-c2',
      sessionId: 'sess-100',
      baseVersion: 5,
      commandType: 'UPDATE_CHIPS',
      payload: { chipsBySlot: [{ slotNo: 1, chipDeltaCount: 4 }] },
    });
    queue.enqueue({
      mutationId: 'm-other',
      sessionId: 'sess-200',
      baseVersion: 1,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 50, chipRateAmount: 0 },
    });

    const latestV7 = buildSampleCloudSession({ gameSessionId: 'sess-100', lockVersion: 7, pointRateAmount: 30 });
    const latestV8 = buildSampleCloudSession({ gameSessionId: 'sess-100', lockVersion: 8, pointRateAmount: 20 });

    let mode = 'conflict-7';
    let genSeq = 1;
    let calls = 0;
    const mockClient = {
      generateMutationId() {
        return `m-overwrite-${genSeq++}`;
      },
      async mutateSession(sessionId, cmd) {
        calls += 1;
        if (mode === 'conflict-7') {
          const err = new Error('対局データが他の端末で更新されています。');
          err.status = 409;
          err.code = 'VERSION_CONFLICT';
          err.details = { currentVersion: 7, session: latestV7 };
          throw err;
        }
        if (mode === 'conflict-8') {
          const err = new Error('再度、他の端末で更新されました。');
          err.status = 409;
          err.code = 'VERSION_CONFLICT';
          err.details = { currentVersion: 8, session: latestV8 };
          throw err;
        }
        return {
          mutationId: cmd.mutationId,
          commandType: cmd.commandType,
          lockVersion: cmd.baseVersion + 1,
          session: buildSampleCloudSession({
            gameSessionId: sessionId,
            lockVersion: cmd.baseVersion + 1,
            pointRateAmount: 100,
          }),
        };
      },
    };

    const conflictEvents = [];
    const resConflict = await queue.flush(mockClient, {
      onConflict: (c) => conflictEvents.push(c),
    });
    assert.equal(resConflict.status, 'conflict');
    assert.equal(queue.hasConflict(), true);
    assert.equal(conflictEvents.length, 1);
    assert.equal(queue.conflict().serverVersion, 7);
    assert.equal(queue.conflict().mutation.mutationId, 'm-c1');
    assert.equal(queue.conflict().latestSession.lockVersion, 7);

    // 競合解決前の再 flush は一切送信せず即停止する（自動上書き禁止）
    const callsBefore = calls;
    const resBlocked = await queue.flush(mockClient);
    assert.equal(resBlocked.status, 'conflict');
    assert.equal(calls, callsBefore);

    // 解決②「自分の変更で上書き」→ 再度の 409 で最新競合状態 (serverVersion=8) へ更新される
    mode = 'conflict-8';
    const resReConflict = await queue.resolveConflictByOverwriting(mockClient);
    assert.equal(resReConflict.status, 'conflict');
    assert.equal(queue.hasConflict(), true);
    assert.equal(queue.conflict().serverVersion, 8);
    assert.equal(queue.conflict().mutation.mutationId, 'm-overwrite-1');
    assert.equal(queue.conflict().mutation.baseVersion, 7);
    assert.equal(queue.peek().mutationId, 'm-overwrite-1');

    // 再度「自分の変更で上書き」→ baseVersion=8・新 mutationId='m-overwrite-2' で成功確定
    mode = 'success';
    const resApplied = await queue.resolveConflictByOverwriting(mockClient);
    assert.equal(resApplied.status, 'applied');
    assert.equal(resApplied.updatedMutation.mutationId, 'm-overwrite-2');
    assert.equal(resApplied.updatedMutation.baseVersion, 8);
    assert.equal(resApplied.outcome.lockVersion, 9);
    assert.equal(queue.hasConflict(), false);
    assert.equal(queue.count(), 2);
    // 後続の同一セッションコマンド m-c2 も確定バージョン 9 へ繰り上げられている
    assert.equal(queue.peek().mutationId, 'm-c2');
    assert.equal(queue.peek().baseVersion, 9);

    // 次に m-c2 で 409 を起こし、解決①「最新を取り込む」で対象セッションのみ破棄し他セッション (sess-200) は維持する
    mode = 'conflict-8';
    const resSecondConflict = await queue.flush(mockClient);
    assert.equal(resSecondConflict.status, 'conflict');
    const acceptOutcome = queue.resolveConflictByAcceptingServer();
    assert.equal(acceptOutcome.sessionId, 'sess-100');
    assert.equal(acceptOutcome.discardedCount, 1);
    assert.equal(acceptOutcome.serverVersion, 8);
    assert.equal(acceptOutcome.latestSession.lockVersion, 8);
    assert.equal(queue.hasConflict(), false);
    assert.equal(queue.countForSession('sess-100'), 0);
    assert.equal(queue.countForSession('sess-200'), 1);

    // 競合なし時の解決操作呼び出しは明示エラー
    assert.throws(() => queue.resolveConflictByAcceptingServer(), /競合状態が存在しません/);
    await assert.rejects(() => queue.resolveConflictByOverwriting(mockClient), /競合状態が存在しません/);
  });

  it('410 Gone / 403 Forbidden の永久エラーを握り潰さず保持し、明示破棄まで自動送信を停止する', async () => {
    const storage = new MemoryStorage();
    const queue = new PendingMutationQueue({ storage });
    queue.enqueue({
      mutationId: 'm-gone',
      sessionId: 'sess-deleted',
      baseVersion: 2,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 50, chipRateAmount: 0 },
    });

    let callCount = 0;
    const mockClient = {
      async mutateSession() {
        callCount += 1;
        const err = new Error('論理削除済みの対局は編集できません。');
        err.status = 410;
        err.code = 'SESSION_DELETED';
        throw err;
      },
    };

    const permEvents = [];
    const res = await queue.flush(mockClient, {
      onPermanentError: (err, item) => permEvents.push({ status: err.status, id: item.mutationId }),
    });
    assert.equal(res.status, 'error');
    assert.equal(queue.hasPermanentError(), true);
    assert.equal(queue.lastError().status, 410);
    assert.equal(queue.lastError().code, 'SESSION_DELETED');
    assert.deepEqual(permEvents, [{ status: 410, id: 'm-gone' }]);
    assert.equal(queue.count(), 1);

    // 永久エラー未解消のまま再 flush しても素通り送信しない
    const resAgain = await queue.flush(mockClient);
    assert.equal(resAgain.status, 'error');
    assert.equal(callCount, 1);

    // セッション破棄で明示的に解消できる
    assert.equal(queue.discardSession('sess-deleted'), 1);
    assert.equal(queue.count(), 0);
    assert.equal(queue.hasPermanentError(), false);

    // 403 Forbidden 永久エラー保持・自動停止検証
    queue.enqueue({
      mutationId: 'm-forbidden',
      sessionId: 'sess-other',
      baseVersion: 1,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 50, chipRateAmount: 0 },
    });
    let forbiddenCalls = 0;
    const forbiddenClient = {
      async mutateSession() {
        forbiddenCalls += 1;
        const err = new Error('この対局を編集する権限がありません。');
        err.status = 403;
        err.code = 'SESSION_FORBIDDEN';
        throw err;
      },
    };
    const res403 = await queue.flush(forbiddenClient);
    assert.equal(res403.status, 'error');
    assert.equal(queue.hasPermanentError(), true);
    assert.equal(queue.lastError().status, 403);
    assert.equal(queue.lastError().code, 'SESSION_FORBIDDEN');
    const res403Again = await queue.flush(forbiddenClient);
    assert.equal(res403Again.status, 'error');
    assert.equal(forbiddenCalls, 1);

    // clear() の書込失敗ロールバック検証および正常全クリア検証
    storage.setFailureMode({ failOnSet: true });
    assert.throws(() => queue.clear(), /模擬ストレージ書込障害/);
    assert.equal(queue.count(), 1);
    assert.equal(queue.hasPermanentError(), true);
    storage.setFailureMode({ failOnSet: false });

    queue.clear();
    assert.equal(queue.count(), 0);
    assert.equal(queue.hasConflict(), false);
    assert.equal(queue.hasPermanentError(), false);
    assert.equal(queue.lastError(), null);
    assert.equal(storage.getItem('janbo_auto_cloud_pending_mutations_v1'), '[]');
  });
});

describe('CloudSyncClient: Phase 2 全24 API契約・メタデータ・スロット解決・ローカル反映・401/file:検証', () => {
  it('台帳(8)・対局(4)・フレンド(7)・引き継ぎ(5)の全24 APIが Worker 契約と一致し旧招待 API および openInvites が廃止されている', async () => {
    const requests = [];
    const sampleSession = buildSampleCloudSession();

    const { client } = await createAuthenticatedClient(async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      requests.push({ method: init.method, url, body, auth: init.headers?.Authorization ?? null });

      // 台帳: ゲスト
      if (init.method === 'GET' && url === '/api/v1/guests') {
        return createJsonResponse(200, {
          guests: [
            { guestPlayerId: 'g-own-1', playerName: '自ゲスト鈴木', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
          ],
        });
      }
      if (init.method === 'POST' && url === '/api/v1/guests') {
        return createJsonResponse(201, {
          guest: { guestPlayerId: body.guestPlayerId ?? 'g-new', playerName: body.playerName, linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        });
      }
      if (init.method === 'PATCH' && url === '/api/v1/guests/g-new') {
        if (body.baseVersion === 99) {
          return createJsonResponse(409, {
            error: {
              code: 'VERSION_CONFLICT',
              message: 'ゲスト競合',
              details: {
                currentVersion: 2,
                guest: { guestPlayerId: 'g-new', playerName: '他端末改名', linkedUserId: null, linkedDatetime: null, lockVersion: 2 },
              },
            },
          });
        }
        return createJsonResponse(200, {
          guest: { guestPlayerId: 'g-new', playerName: body.playerName, linkedUserId: null, linkedDatetime: null, lockVersion: body.baseVersion + 1 },
        });
      }
      if (init.method === 'DELETE' && url === '/api/v1/guests/g-new') {
        return createJsonResponse(200, { deleted: true, guestPlayerId: 'g-new' });
      }

      // 台帳: 計算ルール
      if (init.method === 'GET' && url === '/api/v1/rules') {
        return createJsonResponse(200, {
          rules: [
            {
              scoringRuleId: 'rule-one-three',
              ruleName: '10-30（標準）',
              gameFormatType: 'FOUR_PLAYER',
              isPreset: true,
              startScoreAmount: 25000,
              returnScoreAmount: 30000,
              uma1stTenth: 300,
              uma2ndTenth: 100,
              uma3rdTenth: -100,
              uma4thTenth: -300,
              roundingUnitAmount: 1000,
              roundingMethodType: 'goshya',
              tieRuleType: 'split',
              tobiEnabled: true,
              tobiBonusTenth: 100,
              hakoshita: true,
              yakitoriEnabled: false,
              yakitoriPenaltyTenth: 0,
              yakitoriModeType: 'top',
              displayOrder: 0,
              lockVersion: 1,
            },
          ],
        });
      }
      if (init.method === 'POST' && url === '/api/v1/rules') {
        return createJsonResponse(201, {
          rule: {
            scoringRuleId: body.scoringRuleId ?? 'rule-custom-1',
            ruleName: body.name,
            gameFormatType: 'FOUR_PLAYER',
            isPreset: false,
            startScoreAmount: body.startPoints,
            returnScoreAmount: body.returnPoints,
            uma1stTenth: body.uma[0] * 10,
            uma2ndTenth: body.uma[1] * 10,
            uma3rdTenth: body.uma[2] * 10,
            uma4thTenth: body.uma[3] * 10,
            roundingUnitAmount: body.roundingUnit,
            roundingMethodType: body.roundingMethod,
            tieRuleType: body.tieRule,
            tobiEnabled: body.tobiEnabled,
            tobiBonusTenth: body.tobiBonus * 10,
            hakoshita: body.hakoshita,
            yakitoriEnabled: body.yakitoriEnabled,
            yakitoriPenaltyTenth: body.yakitoriPenalty * 10,
            yakitoriModeType: body.yakitoriMode,
            displayOrder: 0,
            lockVersion: 1,
          },
        });
      }
      if (init.method === 'PATCH' && url === '/api/v1/rules/rule-custom-1') {
        return createJsonResponse(200, {
          rule: {
            scoringRuleId: 'rule-custom-1',
            ruleName: body.name,
            gameFormatType: 'FOUR_PLAYER',
            isPreset: false,
            startScoreAmount: body.startPoints,
            returnScoreAmount: body.returnPoints,
            uma1stTenth: body.uma[0] * 10,
            uma2ndTenth: body.uma[1] * 10,
            uma3rdTenth: body.uma[2] * 10,
            uma4thTenth: body.uma[3] * 10,
            roundingUnitAmount: body.roundingUnit,
            roundingMethodType: body.roundingMethod,
            tieRuleType: body.tieRule,
            tobiEnabled: body.tobiEnabled,
            tobiBonusTenth: body.tobiBonus * 10,
            hakoshita: body.hakoshita,
            yakitoriEnabled: body.yakitoriEnabled,
            yakitoriPenaltyTenth: body.yakitoriPenalty * 10,
            yakitoriModeType: body.yakitoriMode,
            displayOrder: 0,
            lockVersion: body.baseVersion + 1,
          },
        });
      }
      if (init.method === 'DELETE' && url === '/api/v1/rules/rule-custom-1') {
        return createJsonResponse(200, { deleted: true, scoringRuleId: 'rule-custom-1' });
      }

      // 対局
      if (init.method === 'GET' && url === '/api/v1/sessions') {
        return createJsonResponse(200, { sessions: [sampleSession] });
      }
      if (init.method === 'POST' && url === '/api/v1/sessions') {
        return createJsonResponse(201, {
          mutationId: body.mutationId,
          session: buildSampleCloudSession({ gameSessionId: 'sess-created', lockVersion: 1 }),
        });
      }
      if (init.method === 'GET' && url === '/api/v1/sessions/sess-100') {
        return createJsonResponse(200, { session: sampleSession });
      }
      if (init.method === 'POST' && url === '/api/v1/sessions/sess-100/mutations') {
        if (body.baseVersion === 1) {
          return createJsonResponse(409, {
            error: {
              code: 'VERSION_CONFLICT',
              message: '対局競合',
              details: {
                currentVersion: 9,
                session: buildSampleCloudSession({ lockVersion: 9 }),
              },
            },
          });
        }
        if (body.commandType === 'DELETE_SESSION') {
          return createJsonResponse(200, {
            mutationId: body.mutationId,
            commandType: 'DELETE_SESSION',
            deleted: true,
            gameSessionId: 'sess-100',
            sessionStatus: 'DELETED',
            lockVersion: body.baseVersion + 1,
            deletedDatetime: '2026-07-05T12:00:00.000Z',
          });
        }
        return createJsonResponse(200, {
          mutationId: body.mutationId,
          commandType: body.commandType,
          lockVersion: body.baseVersion + 1,
          session: buildSampleCloudSession({ lockVersion: body.baseVersion + 1 }),
        });
      }

      // フレンド
      if (init.method === 'GET' && url === '/api/v1/friends') {
        return createJsonResponse(200, {
          friends: [
            {
              requesterUserId: 'u-friend',
              addresseeUserId: 'u-self',
              friendStatus: 'PENDING',
              blockedByUserId: null,
              requestedDatetime: '2026-07-05T00:00:00.000Z',
              respondedDatetime: null,
              lockVersion: 1,
              counterpartUser: { userId: 'u-friend', friendCode: 'FRND1234', displayName: '相手花子', userStatus: 'ACTIVE' },
            },
          ],
          pendingIncomingCount: 1,
        });
      }
      if (init.method === 'GET' && url === '/api/v1/friends?friendCode=FRND1234') {
        return createJsonResponse(200, {
          user: { userId: 'u-friend', friendCode: 'FRND1234', displayName: '相手花子', userStatus: 'ACTIVE' },
          isSelf: false,
          relationStatus: null,
          relation: null,
        });
      }
      if (init.method === 'POST' && url === '/api/v1/friends/requests') {
        return createJsonResponse(201, {
          friend: {
            requesterUserId: 'u-self',
            addresseeUserId: 'u-third',
            friendStatus: 'PENDING',
            blockedByUserId: null,
            requestedDatetime: '2026-07-05T01:00:00.000Z',
            respondedDatetime: null,
            lockVersion: 1,
            counterpartUser: { userId: 'u-third', friendCode: body.friendCode, displayName: '第三者', userStatus: 'ACTIVE' },
          },
        });
      }
      if (init.method === 'POST' && url === '/api/v1/friends/requests/u-friend/respond') {
        return createJsonResponse(200, {
          friend: {
            requesterUserId: 'u-friend',
            addresseeUserId: 'u-self',
            friendStatus: body.action === 'APPROVE' ? 'ACCEPTED' : 'REJECTED',
            blockedByUserId: null,
            requestedDatetime: '2026-07-05T00:00:00.000Z',
            respondedDatetime: '2026-07-05T02:00:00.000Z',
            lockVersion: body.baseVersion + 1,
            counterpartUser: { userId: 'u-friend', friendCode: 'FRND1234', displayName: '相手花子', userStatus: 'ACTIVE' },
          },
        });
      }
      if (init.method === 'DELETE' && url === '/api/v1/friends/u-third') {
        return createJsonResponse(200, { deleted: true, counterpartUserId: 'u-third' });
      }
      if (init.method === 'POST' && url === '/api/v1/friends/u-friend/block') {
        return createJsonResponse(200, {
          friend: {
            requesterUserId: 'u-friend',
            addresseeUserId: 'u-self',
            friendStatus: 'BLOCKED',
            blockedByUserId: 'u-self',
            requestedDatetime: '2026-07-05T00:00:00.000Z',
            respondedDatetime: '2026-07-05T03:00:00.000Z',
            lockVersion: body.baseVersion + 1,
            counterpartUser: { userId: 'u-friend', friendCode: 'FRND1234', displayName: '相手花子', userStatus: 'ACTIVE' },
          },
          cancelledGuestClaimCount: 1,
        });
      }
      if (init.method === 'DELETE' && url === '/api/v1/friends/u-friend/block') {
        return createJsonResponse(200, {
          friend: {
            requesterUserId: 'u-friend',
            addresseeUserId: 'u-self',
            friendStatus: 'REJECTED',
            blockedByUserId: null,
            requestedDatetime: '2026-07-05T00:00:00.000Z',
            respondedDatetime: '2026-07-05T04:00:00.000Z',
            lockVersion: (body?.baseVersion ?? 3) + 1,
            counterpartUser: { userId: 'u-friend', friendCode: 'FRND1234', displayName: '相手花子', userStatus: 'ACTIVE' },
          },
        });
      }

      // 過去ゲスト引き継ぎ
      if (init.method === 'GET' && url === '/api/v1/guest-claims') {
        return createJsonResponse(200, {
          guestClaims: [
            {
              claimRequestId: 'claim-in-1',
              ownerUserId: 'u-friend',
              guestPlayerId: 'g-f1',
              targetUserId: 'u-self',
              claimStatus: 'PENDING',
              requestedDatetime: '2026-07-05T00:00:00.000Z',
              respondedDatetime: null,
              lockVersion: 1,
              guestPlayerName: '自分太郎(仮)',
              ownerDisplayName: '相手花子',
              targetDisplayName: '自分太郎',
            },
          ],
          pendingIncomingCount: 1,
        });
      }
      if (init.method === 'POST' && url === '/api/v1/guest-claims') {
        return createJsonResponse(201, {
          mutationId: body.mutationId,
          claim: {
            claimRequestId: 'claim-out-1',
            ownerUserId: 'u-self',
            guestPlayerId: body.guestPlayerId,
            targetUserId: body.targetUserId,
            claimStatus: 'PENDING',
            requestedDatetime: '2026-07-05T01:00:00.000Z',
            respondedDatetime: null,
            lockVersion: 1,
            guestPlayerName: '自ゲスト鈴木',
            ownerDisplayName: '自分太郎',
            targetDisplayName: '相手花子',
          },
        });
      }
      if (init.method === 'POST' && url === '/api/v1/guest-claims/claim-in-1/approve') {
        return createJsonResponse(200, {
          mutationId: body.mutationId,
          claim: {
            claimRequestId: 'claim-in-1',
            ownerUserId: 'u-friend',
            guestPlayerId: 'g-f1',
            targetUserId: 'u-self',
            claimStatus: 'APPROVED',
            requestedDatetime: '2026-07-05T00:00:00.000Z',
            respondedDatetime: '2026-07-05T02:00:00.000Z',
            lockVersion: body.baseVersion + 1,
            guestPlayerName: '自分太郎(仮)',
            ownerDisplayName: '相手花子',
            targetDisplayName: '自分太郎',
          },
          transferredSlotCount: 2,
          updatedSessionCount: 2,
          cancelledOtherClaimCount: 0,
        });
      }
      if (init.method === 'POST' && url === '/api/v1/guest-claims/claim-in-2/reject') {
        return createJsonResponse(200, {
          claim: {
            claimRequestId: 'claim-in-2',
            ownerUserId: 'u-friend',
            guestPlayerId: 'g-f2',
            targetUserId: 'u-self',
            claimStatus: 'REJECTED',
            requestedDatetime: '2026-07-05T00:00:00.000Z',
            respondedDatetime: '2026-07-05T02:00:00.000Z',
            lockVersion: body.baseVersion + 1,
            guestPlayerName: '別人',
            ownerDisplayName: '相手花子',
            targetDisplayName: '自分太郎',
          },
        });
      }
      if (init.method === 'POST' && url === '/api/v1/guest-claims/claim-out-1/cancel') {
        return createJsonResponse(200, {
          claim: {
            claimRequestId: 'claim-out-1',
            ownerUserId: 'u-self',
            guestPlayerId: 'g-own-1',
            targetUserId: 'u-friend',
            claimStatus: 'CANCELLED',
            requestedDatetime: '2026-07-05T01:00:00.000Z',
            respondedDatetime: '2026-07-05T02:00:00.000Z',
            lockVersion: body.baseVersion + 1,
            guestPlayerName: '自ゲスト鈴木',
            ownerDisplayName: '自分太郎',
            targetDisplayName: '相手花子',
          },
        });
      }

      throw new Error(`未想定API: ${init.method} ${url}`);
    });

    // 1. 台帳: ゲスト CRUD + 409 最新同期
    await client.listGuests();
    assert.equal(client.guestsMeta().length, 1);
    await client.createGuest({ guestPlayerId: 'g-new', playerName: '新規ゲスト' });
    assert.equal(client.guestMeta('g-new').lockVersion, 1);
    await assert.rejects(
      () => client.updateGuest('g-new', { playerName: '失敗改名', baseVersion: 99 }),
      (err) => err.status === 409
    );
    assert.equal(client.guestMeta('g-new').lockVersion, 2);
    assert.equal(client.guestMeta('g-new').playerName, '他端末改名');
    await client.updateGuest('g-new', { playerName: '確定改名', baseVersion: 2 });
    assert.equal(client.guestMeta('g-new').lockVersion, 3);
    await client.deleteGuest('g-new', 3);
    assert.equal(client.guestMeta('g-new'), null);

    // 2. 台帳: 計算ルール CRUD
    await client.listRules();
    assert.equal(client.rulesMeta().length, 1);
    await client.createRule({
      scoringRuleId: 'rule-custom-1',
      name: 'オリジナル',
      gameFormatType: 'FOUR_PLAYER',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [20, 10, -10, -20],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'split',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });
    assert.deepEqual(
      client.rulesMeta().map((r) => r.scoringRuleId),
      ['rule-custom-1', 'rule-one-three']
    );
    await client.updateRule('rule-custom-1', {
      baseVersion: 1,
      name: 'オリジナル改',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [20, 10, -10, -20],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'split',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });
    assert.equal(client.ruleMeta('rule-custom-1').lockVersion, 2);
    await client.deleteRule('rule-custom-1', 2);
    assert.equal(client.ruleMeta('rule-custom-1'), null);

    // 3. 対局 CRUD・更新・409 非自動上書き・論理削除
    await client.listSessions();
    assert.equal(client.sessionMeta('sess-100').lockVersion, 5);
    await client.createSession({
      gameDate: '2026-07-05',
      gameFormatType: 'FOUR_PLAYER',
      inputModeType: 'point',
      pointRateAmount: 50,
      chipRateAmount: 0,
      participants: [
        { participantType: 'USER', userId: 'u-self' },
        { participantType: 'GUEST', guestPlayerId: 'g-own-1' },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-3' },
      ],
    });
    assert.equal(client.sessionMeta('sess-created').lockVersion, 1);
    await client.getSession('sess-100');

    // 409 時は RULE-CLD-009 に従い sessionsMeta の lockVersion を自動上書きしない
    await assert.rejects(
      () =>
        client.mutateSession('sess-100', {
          baseVersion: 1,
          commandType: 'UPDATE_RATES',
          payload: { pointRateAmount: 50, chipRateAmount: 0 },
        }),
      (err) => err.status === 409 && err.details.currentVersion === 9
    );
    assert.equal(client.sessionMeta('sess-100').lockVersion, 5);

    const updatedOutcome = await client.mutateSession('sess-100', {
      baseVersion: 5,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 100, chipRateAmount: 100 },
    });
    assert.equal(updatedOutcome.lockVersion, 6);
    assert.equal(client.sessionMeta('sess-100').lockVersion, 6);

    // 旧招待 API メソッドおよび #sessionsMeta.openInvites が物理削除されていること
    assert.equal('issueSessionInvite' in client, false);
    assert.equal('revokeSessionInvite' in client, false);
    assert.equal('previewSessionInvite' in client, false);
    assert.equal('claimSessionInvite' in client, false);
    assert.equal('openInvites' in client.sessionMeta('sess-100'), false);

    // 対局削除で sessionsMeta から除去
    await client.mutateSession('sess-100', {
      baseVersion: 6,
      commandType: 'DELETE_SESSION',
    });
    assert.equal(client.sessionMeta('sess-100'), null);

    // 5. フレンド全7操作 ＋ 引き継ぎ全5操作 ＋ 承認待ち件数自動連動
    await client.listFriends();
    assert.equal(client.pendingApprovalCount(), 1);
    const searched = await client.searchUserByFriendCode('FRND1234');
    assert.equal(searched.user.userId, 'u-friend');
    await client.sendFriendRequest('THRD5678');
    await client.removeFriend('u-third', 1);
    await client.respondFriendRequest('u-friend', 'APPROVE', 1);
    assert.equal(client.pendingApprovalCount(), 0);

    await client.listGuestClaims();
    assert.equal(client.pendingApprovalCount(), 1);
    await client.createGuestClaim({ guestPlayerId: 'g-own-1', targetUserId: 'u-friend' });
    await client.rejectGuestClaim('claim-in-2', 1);
    await client.cancelGuestClaim('claim-out-1', 1);
    await client.approveGuestClaim('claim-in-1', { baseVersion: 1 });
    assert.equal(client.pendingApprovalCount(), 0);

    // 再度自己宛て PENDING 引き継ぎがある状態で相手をブロックすると連動 CANCELLED 反映
    await client.listGuestClaims();
    assert.equal(client.pendingApprovalCount(), 1);
    const blocked = await client.blockUser('u-friend', 2);
    assert.equal(blocked.cancelledGuestClaimCount, 1);
    assert.equal(client.pendingApprovalCount(), 0);
    await client.unblockUser('u-friend', 3);

    // 全リクエストに Bearer トークンが付与されている
    assert.ok(requests.length >= 24);
    assert.ok(requests.every((r) => r.auth === 'Bearer at-init'));

    // clearSession で全クラウドメタデータが完全クリアされる
    client.clearSession();
    assert.equal(client.isAuthenticated(), false);
    assert.deepEqual(client.guestsMeta(), []);
    assert.deepEqual(client.rulesMeta(), []);
    assert.deepEqual(client.sessionsMeta(), []);
    assert.deepEqual(client.friends(), []);
    assert.deepEqual(client.guestClaims(), []);
    assert.equal(client.pendingApprovalCount(), 0);
    assert.equal(client.lastBootstrapSyncedAt(), null);
  });

  it('bootstrapメタデータ同期・プレイヤーID⇔スロット双方向解決・単一対局スナップショットローカル反映・削除支援を検証する', async () => {
    const sampleSession = buildSampleCloudSession();
    const bootstrapData = {
      account: {
        user: {
          userId: 'u-self',
          friendCode: 'SELF1234',
          displayName: '自分太郎',
          userStatus: 'ACTIVE',
          lockVersion: 1,
        },
        authProviders: [],
      },
      guests: [
        { guestPlayerId: 'g-own-1', playerName: '自ゲスト鈴木', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
      ],
      rules: [],
      sessions: [sampleSession],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };

    const { client } = await createAuthenticatedClient(async (url) => {
      if (url === '/api/v1/sync/bootstrap') {
        return createJsonResponse(200, bootstrapData);
      }
      throw new Error(`未想定API: ${url}`);
    });

    await client.getBootstrap();

    // 双方向スロット解決（USER・自所有GUEST・他者所有GUEST の衝突回避）
    assert.equal(client.resolveSlotNoForLocalPlayer('sess-100', 'u-self'), 1);
    assert.equal(client.resolveSlotNoForLocalPlayer('sess-100', 'u-friend'), 2);
    assert.equal(client.resolveSlotNoForLocalPlayer('sess-100', 'g-own-1'), 3);
    assert.equal(client.resolveSlotNoForLocalPlayer('sess-100', 'guest_u-friend_g-own-1'), 4);
    assert.equal(client.resolveLocalPlayerIdForSlot('sess-100', 1), 'u-self');
    assert.equal(client.resolveLocalPlayerIdForSlot('sess-100', 3), 'g-own-1');
    assert.equal(client.resolveLocalPlayerIdForSlot('sess-100', 4), 'guest_u-friend_g-own-1');

    // 不在セッション・不在プレイヤー・範囲外スロットは明示エラー
    assert.throws(() => client.resolveSlotNoForLocalPlayer('sess-missing', 'u-self'), /メタデータが存在しません/);
    assert.throws(() => client.resolveSlotNoForLocalPlayer('sess-100', 'unknown-p'), /クラウドスロットが存在しません/);
    assert.throws(() => client.resolveLocalPlayerIdForSlot('sess-100', 5), /スロット番号 5 が存在しません/);
    assert.throws(() => client.resolveLocalPlayerIdForSlot('sess-100', 7), /1〜6/);

    // ローカル JanboStore へ単一対局スナップショットを反映・更新・削除
    const store = new JanboStore({ storage: new MemoryStorage() });
    store.load();
    const applied = client.applySessionSnapshotToStore(store, sampleSession);
    assert.equal(applied.sessionId, 'sess-100');
    assert.equal(applied.lockVersion, 5);
    assert.equal(store.sessions().has('sess-100'), true);
    assert.equal(store.sessions().getById('sess-100').gameCount(), 1);
    assert.equal(store.players().has('guest_u-friend_g-own-1'), true);

    // サーバー最新スナップショット（レート更新＋WITHDRAWN枠変換）でローカル上書き反映
    const updatedSnapshot = buildSampleCloudSession({
      lockVersion: 8,
      pointRateAmount: 100,
      participants: [
        ...sampleSession.participants.slice(0, 3),
        {
          slotNo: 4,
          participantType: 'WITHDRAWN',
          userId: null,
          ownerUserId: null,
          guestPlayerId: null,
          displayName: '退会済み枠',
          chipDeltaCount: 0,
          tableFeePaidAmount: 0,
          manualTableFeeAmount: 0,
        },
      ],
    });
    client.applySessionSnapshotToStore(store, updatedSnapshot);
    assert.equal(store.sessions().getById('sess-100').rate(), 100);
    assert.equal(client.sessionMeta('sess-100').lockVersion, 8);
    assert.equal(client.resolveLocalPlayerIdForSlot('sess-100', 4), 'withdrawn_sess-100_s4');

    // removeSessionFromStore でローカルストアとメタデータ両方から除去
    assert.equal(client.removeSessionFromStore(store, 'sess-100'), true);
    assert.equal(store.sessions().has('sess-100'), false);
    assert.equal(client.sessionMeta('sess-100'), null);
  });

  it('監査強化: guestsMeta部分キャッシュ時の本人所有ゲストID一貫性・非ACTIVE/欠落スナップショット拒否・frozenルール更新一貫性を検証する', async () => {
    const { client } = await createAuthenticatedClient(async () => createJsonResponse(200, {}));

    // 1. #guestsMeta に別ゲスト1件だけ部分キャッシュされている状態でも、キャッシュ未登録の本人所有ゲストが guestPlayerId へ一貫解決される
    client.recordGuestMeta({
      guestPlayerId: 'g-other-cached',
      playerName: '別ゲスト',
      linkedUserId: null,
      linkedDatetime: null,
      lockVersion: 1,
    });
    const ownUncachedGuestPart = {
      slotNo: 3,
      participantType: 'GUEST',
      userId: null,
      ownerUserId: 'u-self',
      guestPlayerId: 'g-own-uncached',
      displayName: '未キャッシュ自ゲスト',
      chipDeltaCount: 0,
      tableFeePaidAmount: 0,
      manualTableFeeAmount: 0,
    };
    assert.equal(
      client.resolveLocalPlayerIdForParticipant('sess-partial', ownUncachedGuestPart),
      'g-own-uncached'
    );
    // 本人 userId と同一 ID のゲスト衝突時のみ接頭辞分離される
    assert.equal(
      client.resolveLocalPlayerIdForParticipant('sess-partial', {
        ...ownUncachedGuestPart,
        guestPlayerId: 'u-self',
      }),
      'guest_u-self_u-self'
    );

    const partialSession = buildSampleCloudSession({
      gameSessionId: 'sess-partial',
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'USER', userId: 'u-friend', ownerUserId: null, guestPlayerId: null, displayName: '相手花子', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        ownUncachedGuestPart,
        { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-friend', guestPlayerId: 'g-own-uncached', displayName: '他者同IDゲスト', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
    });
    const store = new JanboStore({ storage: new MemoryStorage() });
    store.load();
    client.applySessionSnapshotToStore(store, partialSession);
    assert.equal(client.resolveLocalPlayerIdForSlot('sess-partial', 3), 'g-own-uncached');
    assert.equal(client.resolveLocalPlayerIdForSlot('sess-partial', 4), 'guest_u-friend_g-own-uncached');
    assert.equal(store.players().has('g-own-uncached'), true);
    assert.equal(store.players().has('guest_u-friend_g-own-uncached'), true);

    // 2. sessionStatus !== 'ACTIVE' および必須項目欠落（gameDate・gameFormatType・inputModeType・createdUserId）は暗黙補完せず即拒否
    const invalidSnapshots = [
      { label: 'DELETED', data: buildSampleCloudSession({ sessionStatus: 'DELETED' }), pattern: /有効（ACTIVE）以外/ },
      { label: 'sessionStatus欠落', data: buildSampleCloudSession({ sessionStatus: undefined }), pattern: /有効（ACTIVE）以外/ },
      { label: 'gameFormatType欠落', data: buildSampleCloudSession({ gameFormatType: undefined }), pattern: /gameFormatType/ },
      { label: 'gameDate欠落', data: buildSampleCloudSession({ gameDate: '' }), pattern: /gameDate/ },
      { label: 'inputModeType不正', data: buildSampleCloudSession({ inputModeType: undefined }), pattern: /未定義の入力方式/ },
      { label: 'createdUserId欠落', data: buildSampleCloudSession({ createdUserId: '' }), pattern: /createdUserId/ },
    ];
    for (const tc of invalidSnapshots) {
      assert.throws(() => client.recordSessionMeta(tc.data), tc.pattern, `recordSessionMeta: ${tc.label}`);
      assert.throws(
        () => client.applySessionSnapshotToStore(store, tc.data),
        tc.pattern,
        `applySessionSnapshotToStore: ${tc.label}`
      );
    }

    // 3. frozen_${gameSessionId} 更新一貫性: applySessionSnapshotToStore と buildLocalStoreJsonFromBootstrap 双方で既存凍結ルールが重複せず更新される
    const frozenSessionV1 = buildSampleCloudSession({
      gameSessionId: 'sess-frozen',
      scoringRuleId: 'rule-missing-base',
      halfGames: [
        {
          halfGameNo: 1,
          halfGameId: 'hg-frozen-1',
          lockVersion: 1,
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 42000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 31000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 29000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: -2000, directPointTenth: null, tobiTargetSlotNo: 1, yakitori: false },
          ],
        },
      ],
      appliedRule: {
        ruleName: '旧凍結ルール',
        startScoreAmount: 25000,
        returnScoreAmount: 30000,
        uma1stTenth: 200,
        uma2ndTenth: 100,
        uma3rdTenth: -100,
        uma4thTenth: -200,
        roundingUnitAmount: 1000,
        roundingMethodType: 'goshya',
        tieRuleType: 'split',
        tobiEnabled: true,
        tobiBonusTenth: 100,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenaltyTenth: 0,
        yakitoriModeType: 'top',
      },
      lockVersion: 1,
    });
    const frozenSessionV2 = buildSampleCloudSession({
      ...frozenSessionV1,
      appliedRule: {
        ...frozenSessionV1.appliedRule,
        ruleName: '新凍結ルール',
        uma1stTenth: 300,
        uma4thTenth: -300,
      },
      lockVersion: 2,
    });

    client.applySessionSnapshotToStore(store, frozenSessionV1);
    assert.equal(store.rules().getById('frozen_sess-frozen').name(), '旧凍結ルール');
    client.applySessionSnapshotToStore(store, frozenSessionV2);
    assert.equal(store.rules().getById('frozen_sess-frozen').name(), '新凍結ルール');
    assert.deepEqual(store.rules().getById('frozen_sess-frozen').toRecord().uma, [30, 10, -10, -30]);
    assert.equal(
      store.rules().toRecords().filter((r) => r.id === 'frozen_sess-frozen').length,
      1
    );

    // buildLocalStoreJsonFromBootstrap でも同一 frozen_sess-frozen が既存ルールに存在する場合に最新凍結ルールで上書きされる
    const bootstrapWithExistingFrozen = {
      account: {
        user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分太郎', userStatus: 'ACTIVE', lockVersion: 1 },
        authProviders: [],
      },
      guests: [],
      rules: [
        {
          scoringRuleId: 'frozen_sess-frozen',
          ruleName: '旧凍結ルール',
          gameFormatType: 'FOUR_PLAYER',
          isPreset: false,
          startScoreAmount: 25000,
          returnScoreAmount: 30000,
          uma1stTenth: 200,
          uma2ndTenth: 100,
          uma3rdTenth: -100,
          uma4thTenth: -200,
          roundingUnitAmount: 1000,
          roundingMethodType: 'goshya',
          tieRuleType: 'split',
          tobiEnabled: true,
          tobiBonusTenth: 100,
          hakoshita: true,
          yakitoriEnabled: false,
          yakitoriPenaltyTenth: 0,
          yakitoriModeType: 'top',
          displayOrder: 0,
          lockVersion: 1,
        },
      ],
      sessions: [frozenSessionV2],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };
    const rebuilt = JSON.parse(client.buildLocalStoreJsonFromBootstrap(bootstrapWithExistingFrozen));
    const frozenEntries = rebuilt.rules.filter((r) => r.id === 'frozen_sess-frozen');
    assert.equal(frozenEntries.length, 1);
    assert.equal(frozenEntries[0].name, '新凍結ルール');
    assert.deepEqual(frozenEntries[0].uma, [30, 10, -10, -30]);

    // listSessions({ syncMetadata: false }) は既存 #sessionsMeta を一切変更せず厳格検証済みのコピーのみ返却する
    let listResponsePayload = {
      sessions: [
        buildSampleCloudSession({ gameSessionId: 'sess-keep-v2', lockVersion: 5 }),
        buildSampleCloudSession({ gameSessionId: 'sess-remote-only', lockVersion: 3 }),
      ],
    };
    const { client: metaGuardClient } = await createAuthenticatedClient(async (url, init) => {
      if (url === '/api/v1/sessions' && init.method === 'GET') {
        return createJsonResponse(200, listResponsePayload);
      }
      throw new Error(`未想定API: ${init.method} ${url}`);
    });
    metaGuardClient.recordSessionMeta(
      buildSampleCloudSession({ gameSessionId: 'sess-keep-v2', lockVersion: 2 })
    );
    const listedNoSync = await metaGuardClient.listSessions({ syncMetadata: false });
    assert.equal(listedNoSync.sessions.length, 2);
    assert.equal(listedNoSync.sessions[0].lockVersion, 5);
    assert.equal(
      metaGuardClient.sessionMeta('sess-keep-v2').lockVersion,
      2,
      'syncMetadata: false は既存 sessionMeta の lockVersion を上書きしないこと'
    );
    assert.equal(
      metaGuardClient.sessionMeta('sess-remote-only'),
      null,
      'syncMetadata: false は新規セッションを sessionMeta へ追加しないこと'
    );
    // syncMetadata: false でも不正な応答（非 ACTIVE 等）は拒否しつつ既存メタデータを破壊しない
    listResponsePayload = {
      sessions: [
        buildSampleCloudSession({
          gameSessionId: 'sess-bad-deleted',
          sessionStatus: 'DELETED',
          lockVersion: 1,
        }),
      ],
    };
    await assert.rejects(
      () => metaGuardClient.listSessions({ syncMetadata: false }),
      /ACTIVE/
    );
    assert.equal(metaGuardClient.sessionMeta('sess-keep-v2').lockVersion, 2);
  });

  it('file:プロトコル遮断および401時の1回リフレッシュ再試行をPhase 2 APIでも維持する', async () => {
    // 1. file: プロトコルでは一切 fetch を呼ばず即遮断
    let fileFetchCount = 0;
    const fileClient = new CloudSyncClient({
      location: { protocol: 'file:' },
      fetch: async () => {
        fileFetchCount += 1;
        return createJsonResponse(200, {});
      },
    });
    await assert.rejects(() => fileClient.listGuests(), /file: 環境ではオフライン専用/);
    await assert.rejects(() => fileClient.listSessions(), /file: 環境ではオフライン専用/);
    await assert.rejects(() => fileClient.listFriends(), /file: 環境ではオフライン専用/);
    await assert.rejects(() => fileClient.listGuestClaims(), /file: 環境ではオフライン専用/);
    assert.equal(fileFetchCount, 0);

    // 2. Phase 2 API 呼び出しで 401 → 1回 refresh → 新 Access Token で再試行成功
    let listCalls = 0;
    let refreshCalls = 0;
    const { client } = await createAuthenticatedClient(async (url, init) => {
      if (url === '/api/v1/guests') {
        listCalls += 1;
        if (init.headers.Authorization === 'Bearer at-init') {
          return createJsonResponse(401, { error: { code: 'TOKEN_EXPIRED', message: '期限切れ' } });
        }
        assert.equal(init.headers.Authorization, 'Bearer at-refreshed');
        return createJsonResponse(200, { guests: [] });
      }
      if (url === '/api/v1/auth/refresh') {
        refreshCalls += 1;
        return createJsonResponse(200, {
          accessToken: 'at-refreshed',
          accessTokenExpiresAt: '2026-08-01T00:30:00.000Z',
          refreshToken: 'rt-refreshed',
          refreshTokenExpiresAt: '2026-09-01T00:00:00.000Z',
          user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分太郎', userStatus: 'ACTIVE' },
        });
      }
      throw new Error(`未想定API: ${url}`);
    });

    const result = await client.listGuests();
    assert.deepEqual(result.guests, []);
    assert.equal(listCalls, 2);
    assert.equal(refreshCalls, 1);
  });
});

describe('CloudSyncClient: Phase 3 対局共有 URL／QR・アプリ内閲覧・ゲスト枠参加・WebSocket・同期時刻検証 (RULE-CLD-007/008/011/012 / RULE-00900-001)', () => {
  it('updatePublicShare・rotatePublicShare(guestJoinEnabled対応)・issueWsTicket の全契約と #sessionsMeta 同期・409同期・入力/応答検証を検証する', async () => {
    const sampleSession = buildSampleCloudSession({ gameSessionId: 'sess-p3', lockVersion: 5 });
    const requests = [];
    let rotateConflictMode = false;
    let updateConflictMode = false;
    let shareVersion = 1;
    let currentGuestJoinEnabled = false;

    const { client } = await createAuthenticatedClient(async (url, init) => {
      const parsedBody = init && init.body ? JSON.parse(init.body) : null;
      requests.push({
        method: init.method,
        url,
        auth: init.headers.Authorization ?? null,
        body: parsedBody,
      });

      if (url === '/api/v1/sessions/sess-p3/public-share' && init.method === 'PUT') {
        if (updateConflictMode) {
          return createJsonResponse(409, {
            error: {
              code: 'VERSION_CONFLICT',
              message: '閲覧共有設定が更新されています。',
              details: {
                currentVersion: 4,
                publicShare: {
                  publicToken: 'tok-server-v4-123456789012',
                  publicEnabled: true,
                  guestJoinEnabled: true,
                  tokenRotatedDatetime: '2026-07-06T01:00:00.000Z',
                  expiresDatetime: null,
                  lockVersion: 4,
                },
              },
            },
          });
        }
        if (Object.prototype.hasOwnProperty.call(parsedBody, 'guestJoinEnabled')) {
          currentGuestJoinEnabled = parsedBody.guestJoinEnabled;
        }
        const nextShare = {
          publicToken: 'tok-initial-1234567890123456',
          publicEnabled: parsedBody.publicEnabled,
          guestJoinEnabled: currentGuestJoinEnabled,
          tokenRotatedDatetime: '2026-07-06T00:00:00.000Z',
          expiresDatetime: Object.prototype.hasOwnProperty.call(parsedBody, 'expiresDatetime')
            ? parsedBody.expiresDatetime
            : '2026-07-10T00:00:00.000Z',
          lockVersion: shareVersion,
        };
        shareVersion += 1;
        return createJsonResponse(200, {
          publicShare: nextShare,
          shareUrl: `https://janbo.example.com/s/${nextShare.publicToken}`,
        });
      }

      if (url === '/api/v1/sessions/sess-p3/public-share/rotate' && init.method === 'POST') {
        if (rotateConflictMode) {
          return createJsonResponse(409, {
            error: {
              code: 'VERSION_CONFLICT',
              message: '再発行競合',
              details: {
                currentVersion: 6,
                publicShare: {
                  publicToken: 'tok-server-v6-123456789012',
                  publicEnabled: true,
                  guestJoinEnabled: true,
                  tokenRotatedDatetime: '2026-07-06T03:00:00.000Z',
                  expiresDatetime: null,
                  lockVersion: 6,
                },
              },
            },
          });
        }
        const rotatedShare = {
          publicToken: 'tok-rotated-9876543210987654',
          publicEnabled: true,
          guestJoinEnabled: true,
          tokenRotatedDatetime: '2026-07-06T02:00:00.000Z',
          expiresDatetime: null,
          lockVersion: parsedBody.baseVersion + 1,
        };
        return createJsonResponse(200, {
          publicShare: rotatedShare,
          shareUrl: `https://janbo.example.com/s/${rotatedShare.publicToken}`,
        });
      }

      if (url === '/api/v1/sessions/sess-p3/ws-ticket' && init.method === 'POST') {
        return createJsonResponse(200, {
          ticket: 'ws-ticket-abc.123',
          gameSessionId: 'sess-p3',
          expiresAt: '2026-07-06T00:01:00.000Z',
          expiresInSeconds: 60,
        });
      }

      throw new Error(`未想定API: ${init.method} ${url}`);
    });

    // 事前に対局メタデータを保持させる
    client.applyRemoteSessionSnapshot(sampleSession);
    assert.equal(client.sessionMeta('sess-p3').publicShare, null);

    // 1. updatePublicShare 初回作成（baseVersion・guestJoinEnabled・expiresDatetime 未指定→JSON に含めない）
    const created = await client.updatePublicShare('sess-p3', { publicEnabled: true });
    assert.equal(created.publicShare.publicEnabled, true);
    assert.equal(created.publicShare.guestJoinEnabled, false);
    assert.equal(created.publicShare.lockVersion, 1);
    assert.equal(created.shareUrl, 'https://janbo.example.com/s/tok-initial-1234567890123456');
    assert.deepEqual(requests[0].body, { publicEnabled: true });
    assert.equal('guestJoinEnabled' in requests[0].body, false);
    assert.equal('baseVersion' in requests[0].body, false);
    assert.equal('expiresDatetime' in requests[0].body, false);
    assert.equal(client.sessionMeta('sess-p3').publicShare.lockVersion, 1);
    assert.equal(client.sessionMeta('sess-p3').publicShare.guestJoinEnabled, false);

    // 2. updatePublicShare guestJoinEnabled: true ＋有効期限設定あり＋baseVersion 指定
    const withGuestJoin = await client.updatePublicShare('sess-p3', {
      publicEnabled: true,
      guestJoinEnabled: true,
      baseVersion: 1,
      expiresDatetime: '2026-08-01T12:00:00.000Z',
    });
    assert.equal(withGuestJoin.publicShare.guestJoinEnabled, true);
    assert.equal(withGuestJoin.publicShare.expiresDatetime, '2026-08-01T12:00:00.000Z');
    assert.deepEqual(requests[1].body, {
      publicEnabled: true,
      guestJoinEnabled: true,
      baseVersion: 1,
      expiresDatetime: '2026-08-01T12:00:00.000Z',
    });
    assert.equal(client.sessionMeta('sess-p3').publicShare.guestJoinEnabled, true);

    // 3. updatePublicShare guestJoinEnabled: false ＋有効期限解除（expiresDatetime: null）＋公開 OFF
    const clearedExpires = await client.updatePublicShare('sess-p3', {
      publicEnabled: false,
      guestJoinEnabled: false,
      baseVersion: 2,
      expiresDatetime: null,
    });
    assert.equal(clearedExpires.publicShare.publicEnabled, false);
    assert.equal(clearedExpires.publicShare.guestJoinEnabled, false);
    assert.equal(clearedExpires.publicShare.expiresDatetime, null);
    assert.deepEqual(requests[2].body, {
      publicEnabled: false,
      guestJoinEnabled: false,
      baseVersion: 2,
      expiresDatetime: null,
    });
    assert.equal(client.sessionMeta('sess-p3').publicShare.publicEnabled, false);
    assert.equal(client.sessionMeta('sess-p3').publicShare.guestJoinEnabled, false);

    // 4. updatePublicShare 409 競合時に #sessionsMeta.publicShare（guestJoinEnabled 含む）を最新へ同期しつつエラー送出
    updateConflictMode = true;
    await assert.rejects(
      () => client.updatePublicShare('sess-p3', { publicEnabled: true, baseVersion: 2 }),
      (err) => err.status === 409 && err.code === 'VERSION_CONFLICT'
    );
    assert.equal(client.sessionMeta('sess-p3').publicShare.lockVersion, 4);
    assert.equal(client.sessionMeta('sess-p3').publicShare.guestJoinEnabled, true);
    updateConflictMode = false;

    // 5. rotatePublicShare 正常再発行で guestJoinEnabled を含む応答を保持・#sessionsMeta.publicShare 更新
    const rotated = await client.rotatePublicShare('sess-p3', 4);
    assert.equal(rotated.publicShare.publicToken, 'tok-rotated-9876543210987654');
    assert.equal(rotated.publicShare.guestJoinEnabled, true);
    assert.equal(rotated.publicShare.lockVersion, 5);
    assert.equal(rotated.shareUrl, 'https://janbo.example.com/s/tok-rotated-9876543210987654');
    assert.equal(client.sessionMeta('sess-p3').publicShare.publicToken, 'tok-rotated-9876543210987654');
    assert.equal(client.sessionMeta('sess-p3').publicShare.guestJoinEnabled, true);

    // 6. rotatePublicShare 409 競合時も #sessionsMeta.publicShare 同期＋エラー送出
    rotateConflictMode = true;
    await assert.rejects(
      () => client.rotatePublicShare('sess-p3', 4),
      (err) => err.status === 409 && err.code === 'VERSION_CONFLICT'
    );
    assert.equal(client.sessionMeta('sess-p3').publicShare.lockVersion, 6);
    assert.equal(client.sessionMeta('sess-p3').publicShare.guestJoinEnabled, true);
    rotateConflictMode = false;

    // 7. issueWsTicket 正常発行（{ ticket, expiresAt, gameSessionId } のみ返却）
    const ticketRes = await client.issueWsTicket('sess-p3');
    assert.deepEqual(ticketRes, {
      ticket: 'ws-ticket-abc.123',
      expiresAt: '2026-07-06T00:01:00.000Z',
      gameSessionId: 'sess-p3',
    });

    // 8. 入力検証エラー（不正引数はいずれも通信前に即拒否）
    await assert.rejects(() => client.updatePublicShare('', { publicEnabled: true }), /gameSessionId/);
    await assert.rejects(() => client.updatePublicShare('sess-p3', null), /オブジェクト/);
    await assert.rejects(() => client.updatePublicShare('sess-p3', { publicEnabled: 'yes' }), /真偽値/);
    await assert.rejects(() => client.updatePublicShare('sess-p3', { publicEnabled: true, guestJoinEnabled: 'yes' }), /guestJoinEnabled/);
    await assert.rejects(() => client.updatePublicShare('sess-p3', { publicEnabled: true, guestJoinEnabled: 1 }), /guestJoinEnabled/);
    await assert.rejects(() => client.updatePublicShare('sess-p3', { publicEnabled: true, guestJoinEnabled: null }), /guestJoinEnabled/);
    await assert.rejects(() => client.updatePublicShare('sess-p3', { publicEnabled: true, baseVersion: 0 }), /baseVersion/);
    await assert.rejects(() => client.updatePublicShare('sess-p3', { publicEnabled: true, baseVersion: 1.5 }), /baseVersion/);
    await assert.rejects(() => client.updatePublicShare('sess-p3', { publicEnabled: true, expiresDatetime: 'not-a-date' }), /expiresDatetime/);
    await assert.rejects(() => client.updatePublicShare('sess-p3', { publicEnabled: true, expiresDatetime: 12345 }), /expiresDatetime/);

    await assert.rejects(() => client.rotatePublicShare('', 1), /gameSessionId/);
    await assert.rejects(() => client.rotatePublicShare('sess-p3', null), /baseVersion/);
    await assert.rejects(() => client.rotatePublicShare('sess-p3', 0), /baseVersion/);
    await assert.rejects(() => client.rotatePublicShare('sess-p3', -2), /baseVersion/);
    await assert.rejects(() => client.rotatePublicShare('sess-p3', 1.2), /baseVersion/);

    await assert.rejects(() => client.issueWsTicket(''), /gameSessionId/);
    await assert.rejects(() => client.issueWsTicket('   '), /gameSessionId/);

    // 9. removeSessionMeta による除去と不在時 false
    assert.equal(client.removeSessionMeta('sess-p3'), true);
    assert.equal(client.sessionMeta('sess-p3'), null);
    assert.equal(client.removeSessionMeta('sess-p3'), false);
    assert.throws(() => client.removeSessionMeta(''), /gameSessionId/);
    assert.throws(() => client.applyRemoteSessionSnapshot(buildSampleCloudSession({ sessionStatus: 'DELETED' })), /ACTIVE/);
  });

  it('Phase 3 API の不正応答検証(guestJoinEnabled欠落含む)・401 1回リフレッシュ再試行・file: プロトコル遮断・WebSocket URL 構築を検証する', async () => {
    // 1. 不正応答の厳格拒否
    let scenario = 'bad-share';
    const { client: badClient } = await createAuthenticatedClient(async (url) => {
      if (scenario === 'bad-share') {
        return createJsonResponse(200, { publicShare: { publicEnabled: true }, shareUrl: 'https://x/s/a' });
      }
      if (scenario === 'missing-guest-join') {
        return createJsonResponse(200, {
          publicShare: {
            publicToken: 'tok-valid-123456789012345678',
            publicEnabled: true,
            tokenRotatedDatetime: '2026-07-06T00:00:00.000Z',
            expiresDatetime: null,
            lockVersion: 1,
          },
          shareUrl: 'https://janbo.example.com/s/tok-valid-123456789012345678',
        });
      }
      if (scenario === 'missing-url') {
        return createJsonResponse(200, {
          publicShare: {
            publicToken: 'tok-valid-123456789012345678',
            publicEnabled: true,
            guestJoinEnabled: false,
            tokenRotatedDatetime: '2026-07-06T00:00:00.000Z',
            expiresDatetime: null,
            lockVersion: 1,
          },
          shareUrl: '',
        });
      }
      if (scenario === 'bad-ticket-session') {
        return createJsonResponse(200, {
          ticket: 't1',
          expiresAt: '2026-07-06T00:01:00.000Z',
          gameSessionId: 'other-session',
        });
      }
      if (scenario === 'bad-ticket-expires') {
        return createJsonResponse(200, {
          ticket: 't1',
          expiresAt: 'invalid-date',
          gameSessionId: 'sess-1',
        });
      }
      throw new Error(`未想定: ${url}`);
    });
    await assert.rejects(() => badClient.updatePublicShare('sess-1', { publicEnabled: true }), /publicShare/);
    scenario = 'missing-guest-join';
    await assert.rejects(() => badClient.updatePublicShare('sess-1', { publicEnabled: true }), /publicShare/);
    await assert.rejects(() => badClient.rotatePublicShare('sess-1', 1), /publicShare/);
    scenario = 'missing-url';
    await assert.rejects(() => badClient.rotatePublicShare('sess-1', 1), /shareUrl/);
    scenario = 'bad-ticket-session';
    await assert.rejects(() => badClient.issueWsTicket('sess-1'), /チケット応答/);
    scenario = 'bad-ticket-expires';
    await assert.rejects(() => badClient.issueWsTicket('sess-1'), /チケット応答/);

    // 2. issueWsTicket 401 → 1回リフレッシュ再試行成功
    let ticketCalls = 0;
    const { client: retryClient } = await createAuthenticatedClient(async (url, init) => {
      if (url === '/api/v1/sessions/sess-1/ws-ticket') {
        ticketCalls += 1;
        if (init.headers.Authorization === 'Bearer at-init') {
          return createJsonResponse(401, { error: { code: 'TOKEN_EXPIRED', message: '期限切れ' } });
        }
        assert.equal(init.headers.Authorization, 'Bearer at-refreshed-p3');
        return createJsonResponse(200, {
          ticket: 'ticket-after-refresh',
          expiresAt: '2026-07-06T00:05:00.000Z',
          gameSessionId: 'sess-1',
        });
      }
      if (url === '/api/v1/auth/refresh') {
        return createJsonResponse(200, {
          accessToken: 'at-refreshed-p3',
          accessTokenExpiresAt: '2026-08-01T00:30:00.000Z',
          refreshToken: 'rt-refreshed-p3',
          refreshTokenExpiresAt: '2026-09-01T00:00:00.000Z',
          user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分太郎', userStatus: 'ACTIVE' },
        });
      }
      throw new Error(`未想定API: ${url}`);
    });
    const refreshedTicket = await retryClient.issueWsTicket('sess-1');
    assert.equal(refreshedTicket.ticket, 'ticket-after-refresh');
    assert.equal(ticketCalls, 2);

    // 3. buildSessionWebSocketUrl のスキーム変換・エンコード・エラー検証
    const httpsBaseClient = new CloudSyncClient({
      apiBaseUrl: 'https://api.janbo.example.com/edge/',
      location: { protocol: 'https:', origin: 'https://app.janbo.example.com' },
      fetch: async () => createJsonResponse(200, {}),
    });
    assert.equal(
      httpsBaseClient.buildSessionWebSocketUrl('sess/1+a', 'tk=1&2'),
      'wss://api.janbo.example.com/edge/api/v1/sessions/sess%2F1%2Ba/ws?ticket=tk%3D1%262'
    );

    const httpOriginClient = new CloudSyncClient({
      apiBaseUrl: '',
      location: { protocol: 'http:', origin: 'http://localhost:8787' },
      fetch: async () => createJsonResponse(200, {}),
    });
    assert.equal(
      httpOriginClient.buildSessionWebSocketUrl('sess-local', 'tk-local'),
      'ws://localhost:8787/api/v1/sessions/sess-local/ws?ticket=tk-local'
    );

    const httpsOriginClient = new CloudSyncClient({
      apiBaseUrl: '',
      location: { protocol: 'https:', origin: 'https://janbo.example.com' },
      fetch: async () => createJsonResponse(200, {}),
    });
    assert.equal(
      httpsOriginClient.buildSessionWebSocketUrl('sess-prod', 'tk-prod'),
      'wss://janbo.example.com/api/v1/sessions/sess-prod/ws?ticket=tk-prod'
    );

    // 空引数・不正スキーム・origin null の拒否
    assert.throws(() => httpsOriginClient.buildSessionWebSocketUrl('', 'tk'), /gameSessionId/);
    assert.throws(() => httpsOriginClient.buildSessionWebSocketUrl('sess-1', ''), /チケット/);
    const badSchemeClient = new CloudSyncClient({
      apiBaseUrl: '',
      location: { protocol: 'https:', origin: 'ftp://example.com' },
      fetch: async () => createJsonResponse(200, {}),
    });
    assert.throws(() => badSchemeClient.buildSessionWebSocketUrl('sess-1', 'tk'), /対応していない URL スキーム/);
    const nullOriginClient = new CloudSyncClient({
      apiBaseUrl: '',
      location: { protocol: 'https:', origin: 'null' },
      fetch: async () => createJsonResponse(200, {}),
    });
    assert.throws(() => nullOriginClient.buildSessionWebSocketUrl('sess-1', 'tk'), /オリジンを解決できません/);

    // 4. file: プロトコルでは Phase 3 API および WS URL 構築を一切実行せず遮断
    let fileFetchCount = 0;
    const fileClient = new CloudSyncClient({
      location: { protocol: 'file:', origin: 'null' },
      fetch: async () => {
        fileFetchCount += 1;
        return createJsonResponse(200, {});
      },
    });
    await assert.rejects(() => fileClient.updatePublicShare('s1', { publicEnabled: true }), /file: 環境ではオフライン専用/);
    await assert.rejects(() => fileClient.rotatePublicShare('s1', 1), /file: 環境ではオフライン専用/);
    await assert.rejects(() => fileClient.inspectPublicShare('tok-1234567890123456789012'), /file: 環境ではオフライン専用/);
    await assert.rejects(() => fileClient.claimPublicShare('tok-1234567890123456789012', { slotNo: 3 }), /file: 環境ではオフライン専用/);
    await assert.rejects(() => fileClient.issueWsTicket('s1'), /file: 環境ではオフライン専用/);
    assert.throws(() => fileClient.buildSessionWebSocketUrl('s1', 'tk'), /file: 環境ではオフライン専用/);
    assert.equal(fileFetchCount, 0);
  });

  it('inspectPublicShare の未認証呼び出し・任意 Bearer 付与・401 1回リフレッシュ再試行・厳格応答検証を検証する', async () => {
    const publicSession = {
      gameSessionId: 'sess-pub-1',
      gameDate: '2026-07-05',
      gameFormatType: 'FOUR_PLAYER',
      venueName: null,
      inputModeType: 'raw',
      appliedRule: {
        ruleName: '10-30（標準）',
        startScoreAmount: 25000,
        returnScoreAmount: 30000,
        uma1stTenth: 300,
        uma2ndTenth: 100,
        uma3rdTenth: -100,
        uma4thTenth: -300,
        roundingUnitAmount: 1000,
        roundingMethodType: 'goshya',
        tieRuleType: 'split',
        tobiEnabled: true,
        tobiBonusTenth: 100,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenaltyTenth: 0,
        yakitoriModeType: 'top',
      },
      pointRateAmount: 50,
      chipRateAmount: 100,
      tableFeeSplitType: 'equal',
      memoText: '公開閲覧メモ',
      shareScopeType: 'PRIVATE',
      lockVersion: 3,
      participants: [
        { slotNo: 1, participantType: 'USER', displayName: '太郎', chipDeltaCount: 2, tableFeePaidAmount: 4000, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'GUEST', displayName: '花子', chipDeltaCount: -2, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', displayName: 'ゲスト次郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'WITHDRAWN', displayName: '退会済三郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
      halfGames: [
        {
          halfGameNo: 1,
          halfGameId: 'hg-pub-1',
          lockVersion: 1,
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 42000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 31000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 29000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: -2000, directPointTenth: null, tobiTargetSlotNo: 1, yakitori: false },
          ],
        },
      ],
      settledTransfers: [],
    };

    // 1. 未ログイン時: Authorization ヘッダなしで GET /api/v1/public-shares/:publicToken が成功し #sessionsMeta を変更しない
    const anonHeaders = [];
    const anonClient = new CloudSyncClient({
      location: { protocol: 'https:', origin: 'https://janbo.example.com' },
      fetch: async (url, init) => {
        anonHeaders.push({ url, method: init.method, auth: init.headers?.Authorization ?? null });
        assert.equal(url, '/api/v1/public-shares/tok_pub_valid_123456789012');
        assert.equal(init.method, 'GET');
        return createJsonResponse(200, {
          publicShare: {
            publicEnabled: true,
            guestJoinEnabled: true,
            expiresDatetime: null,
          },
          session: publicSession,
          claimableGuestSlots: [
            { slotNo: 2, displayName: '花子' },
            { slotNo: 3, displayName: 'ゲスト次郎' },
          ],
          isParticipant: false,
          alreadyParticipating: false,
          participantSlotNo: null,
        });
      },
    });
    const anonRes = await anonClient.inspectPublicShare('tok_pub_valid_123456789012');
    assert.equal(anonHeaders[0].auth, null);
    assert.equal(anonRes.publicShare.publicEnabled, true);
    assert.equal(anonRes.publicShare.guestJoinEnabled, true);
    assert.equal(anonRes.session.gameSessionId, 'sess-pub-1');
    assert.equal(anonRes.claimableGuestSlots.length, 2);
    assert.equal(anonRes.isParticipant, false);
    assert.equal(anonRes.alreadyParticipating, false);
    assert.equal(anonRes.participantSlotNo, null);
    assert.equal(anonClient.sessionMeta('sess-pub-1'), null);

    // 入力検証エラー
    await assert.rejects(() => anonClient.inspectPublicShare(''), /公開共有トークン/);
    await assert.rejects(() => anonClient.inspectPublicShare('   '), /公開共有トークン/);
    await assert.rejects(() => anonClient.inspectPublicShare(null), /公開共有トークン/);

    // 2. ログイン済み（accessToken 保有）時: Authorization: Bearer を任意付与し、401 時は1回リフレッシュ再試行して成功する
    let inspectCalls = 0;
    let refreshCalls = 0;
    const { client: authedClient } = await createAuthenticatedClient(async (url, init) => {
      if (url === '/api/v1/public-shares/tok_pub_valid_123456789012') {
        inspectCalls += 1;
        if (init.headers.Authorization === 'Bearer at-init') {
          return createJsonResponse(401, { error: { code: 'TOKEN_EXPIRED', message: '期限切れ' } });
        }
        assert.equal(init.headers.Authorization, 'Bearer at-inspect-refreshed');
        return createJsonResponse(200, {
          publicShare: {
            publicEnabled: true,
            guestJoinEnabled: false,
            expiresDatetime: '2026-08-01T00:00:00.000Z',
          },
          session: publicSession,
          claimableGuestSlots: [],
          isParticipant: true,
          alreadyParticipating: true,
          participantSlotNo: 1,
        });
      }
      if (url === '/api/v1/auth/refresh') {
        refreshCalls += 1;
        return createJsonResponse(200, {
          accessToken: 'at-inspect-refreshed',
          accessTokenExpiresAt: '2026-08-01T00:30:00.000Z',
          refreshToken: 'rt-inspect-refreshed',
          refreshTokenExpiresAt: '2026-09-01T00:00:00.000Z',
          user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分太郎', userStatus: 'ACTIVE' },
        });
      }
      throw new Error(`未想定API: ${url}`);
    });
    const authedRes = await authedClient.inspectPublicShare('tok_pub_valid_123456789012');
    assert.equal(inspectCalls, 2);
    assert.equal(refreshCalls, 1);
    assert.equal(authedRes.isParticipant, true);
    assert.equal(authedRes.alreadyParticipating, true);
    assert.equal(authedRes.participantSlotNo, 1);
    assert.deepEqual(authedRes.claimableGuestSlots, []);

    // 3. 厳格応答検証: 不正フィールドや矛盾する応答は暗黙補完せずすべて例外送出
    const baseValid = {
      publicShare: { publicEnabled: true, guestJoinEnabled: true, expiresDatetime: null },
      session: publicSession,
      claimableGuestSlots: [{ slotNo: 2, displayName: '花子' }],
      isParticipant: false,
      alreadyParticipating: false,
      participantSlotNo: null,
    };
    const invalidPayloads = [
      { label: 'publicEnabled=false', body: { ...baseValid, publicShare: { publicEnabled: false, guestJoinEnabled: true, expiresDatetime: null } }, pattern: /publicShare/ },
      { label: 'guestJoinEnabled欠落', body: { ...baseValid, publicShare: { publicEnabled: true, expiresDatetime: null } }, pattern: /publicShare/ },
      { label: 'guestJoinEnabled=falseなのにclaimable非空', body: { ...baseValid, publicShare: { publicEnabled: true, guestJoinEnabled: false, expiresDatetime: null } }, pattern: /claimableGuestSlots/ },
      { label: 'claimableがUSER枠を指す', body: { ...baseValid, claimableGuestSlots: [{ slotNo: 1, displayName: '太郎' }] }, pattern: /未引き継ぎ GUEST 枠/ },
      { label: 'alreadyParticipating=trueでslotNo=null', body: { ...baseValid, isParticipant: true, alreadyParticipating: true, participantSlotNo: null }, pattern: /不整合/ },
      { label: 'alreadyParticipating=falseでslotNo有', body: { ...baseValid, isParticipant: false, alreadyParticipating: false, participantSlotNo: 1 }, pattern: /未参加応答/ },
      { label: 'alreadyParticipating=trueでisParticipant=false', body: { ...baseValid, isParticipant: false, alreadyParticipating: true, participantSlotNo: 1 }, pattern: /不整合/ },
      { label: 'session欠落', body: { ...baseValid, session: null }, pattern: /対局スナップショット/ },
    ];
    for (const tc of invalidPayloads) {
      const invalidClient = new CloudSyncClient({
        location: { protocol: 'https:', origin: 'https://janbo.example.com' },
        fetch: async () => createJsonResponse(200, tc.body),
      });
      await assert.rejects(
        () => invalidClient.inspectPublicShare('tok_pub_valid_123456789012'),
        tc.pattern,
        `inspectPublicShare invalid: ${tc.label}`
      );
    }
  });

  it('claimPublicShare の Bearer 必須・応答厳格検証・#sessionsMeta 更新・異常系非汚染を検証する', async () => {
    const claimedSession = buildSampleCloudSession({
      gameSessionId: 'sess-claim-1',
      lockVersion: 6,
      shareScopeType: 'SHARED',
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-issuer', ownerUserId: null, guestPlayerId: null, displayName: '発行者', chipDeltaCount: 2, tableFeePaidAmount: 4000, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'USER', userId: 'u-friend', ownerUserId: null, guestPlayerId: null, displayName: '相手花子', chipDeltaCount: -2, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-issuer', guestPlayerId: 'g-4', displayName: '他ゲスト', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
    });

    const sentRequests = [];
    let responseOverride = null;
    const { client } = await createAuthenticatedClient(async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      sentRequests.push({ method: init.method, url, auth: init.headers?.Authorization ?? null, body });
      if (responseOverride !== null) {
        return responseOverride;
      }
      assert.equal(init.method, 'POST');
      assert.equal(url, '/api/v1/public-shares/tok_claim_1234567890123456/claim');
      return createJsonResponse(200, {
        mutationId: body.mutationId,
        claimedSlotNo: body.slotNo,
        claimedDatetime: '2026-07-06T10:00:00.000Z',
        session: claimedSession,
        issuedUser: {
          userId: 'u-issuer',
          friendCode: 'ISSR1234',
          displayName: '発行者',
        },
        friendStatus: 'NONE',
        unclaimedPastSessionCount: 2,
      });
    });

    // 1. 正常系: mutationId 明示指定で成功し #sessionsMeta が更新される
    const outcome = await client.claimPublicShare('tok_claim_1234567890123456', {
      slotNo: 3,
      mutationId: 'mut-claim-explicit-1',
    });
    assert.equal(sentRequests[0].auth, 'Bearer at-init');
    assert.deepEqual(sentRequests[0].body, {
      slotNo: 3,
      mutationId: 'mut-claim-explicit-1',
    });
    assert.equal(outcome.mutationId, 'mut-claim-explicit-1');
    assert.equal(outcome.claimedSlotNo, 3);
    assert.equal(outcome.claimedDatetime, '2026-07-06T10:00:00.000Z');
    assert.equal(outcome.session.gameSessionId, 'sess-claim-1');
    assert.equal(outcome.issuedUser.friendCode, 'ISSR1234');
    assert.equal(outcome.friendStatus, 'NONE');
    assert.equal(outcome.unclaimedPastSessionCount, 2);
    assert.equal(client.sessionMeta('sess-claim-1').lockVersion, 6);
    assert.equal(client.resolveLocalPlayerIdForSlot('sess-claim-1', 3), 'u-self');

    // 2. mutationId 省略時は自動採番される
    const autoOutcome = await client.claimPublicShare('tok_claim_1234567890123456', { slotNo: 3 });
    assert.ok(typeof autoOutcome.mutationId === 'string' && autoOutcome.mutationId.length > 0);

    // 3. 入力検証エラー
    await assert.rejects(() => client.claimPublicShare('', { slotNo: 3 }), /公開共有トークン/);
    await assert.rejects(() => client.claimPublicShare('tok_claim_1234567890123456', null), /オブジェクト/);
    await assert.rejects(() => client.claimPublicShare('tok_claim_1234567890123456', { slotNo: 0 }), /1〜6/);
    await assert.rejects(() => client.claimPublicShare('tok_claim_1234567890123456', { slotNo: 7 }), /1〜6/);
    await assert.rejects(() => client.claimPublicShare('tok_claim_1234567890123456', { slotNo: 3, mutationId: '' }), /mutationId/);

    // 4. 未ログイン時は Bearer 必須のため fetch せず 401 UNAUTHORIZED
    let unauthFetchCount = 0;
    const unauthClient = new CloudSyncClient({
      location: { protocol: 'https:', origin: 'https://janbo.example.com' },
      fetch: async () => {
        unauthFetchCount += 1;
        return createJsonResponse(200, {});
      },
    });
    await assert.rejects(
      () => unauthClient.claimPublicShare('tok_claim_1234567890123456', { slotNo: 3 }),
      (err) => err.status === 401 && err.code === 'UNAUTHORIZED'
    );
    assert.equal(unauthFetchCount, 0);

    // 5. 応答検証失敗時は #sessionsMeta を汚染せず例外送出する
    const validClaimResponse = {
      mutationId: 'mut-bad',
      claimedSlotNo: 3,
      claimedDatetime: '2026-07-06T10:00:00.000Z',
      session: buildSampleCloudSession({ gameSessionId: 'sess-unpolluted', lockVersion: 2 }),
      issuedUser: { userId: 'u-issuer', friendCode: 'ISSR1234', displayName: '発行者' },
      friendStatus: 'NONE',
      unclaimedPastSessionCount: 0,
    };
    const badClaimCases = [
      { label: 'claimedSlotNo不一致', body: { ...validClaimResponse, claimedSlotNo: 2 }, pattern: /claimedSlotNo/ },
      { label: 'claimedDatetime不正', body: { ...validClaimResponse, claimedDatetime: 'not-date' }, pattern: /claimedDatetime/ },
      { label: 'issuedUser欠落', body: { ...validClaimResponse, issuedUser: { userId: 'u-issuer' } }, pattern: /issuedUser/ },
      { label: 'friendStatus未定義', body: { ...validClaimResponse, friendStatus: 'STRANGER' }, pattern: /friendStatus/ },
      { label: 'unclaimedPastSessionCount負数', body: { ...validClaimResponse, unclaimedPastSessionCount: -1 }, pattern: /unclaimedPastSessionCount/ },
    ];
    for (const tc of badClaimCases) {
      responseOverride = createJsonResponse(200, tc.body);
      await assert.rejects(
        () => client.claimPublicShare('tok_claim_1234567890123456', { slotNo: 3, mutationId: 'mut-bad' }),
        tc.pattern,
        `claimPublicShare invalid: ${tc.label}`
      );
      assert.equal(client.sessionMeta('sess-unpolluted'), null);
    }

    // 6. 403 GUEST_JOIN_DISABLED / 409 ALREADY_PARTICIPATING エラー伝播
    responseOverride = createJsonResponse(403, {
      error: { code: 'GUEST_JOIN_DISABLED', message: 'ゲスト枠からの参加は許可されていません。' },
    });
    await assert.rejects(
      () => client.claimPublicShare('tok_claim_1234567890123456', { slotNo: 3 }),
      (err) => err.status === 403 && err.code === 'GUEST_JOIN_DISABLED'
    );
  });

  it('buildReadOnlyStoreFromPublicShare が素点入力・ポイント入力双方の閲覧専用一時 JanboStore(storage: null)を構築しローカル保存を汚染しない', () => {
    const tokenStorage = new MemoryStorage();
    const client = new CloudSyncClient({
      location: { protocol: 'https:', origin: 'https://janbo.example.com' },
      tokenStorage,
      fetch: async () => createJsonResponse(200, {}),
    });

    // 1. 素点入力（同名参加者重複・トビ対象・チップ・場代立替・移動完了含む）
    const rawPublicSession = {
      gameSessionId: 'sess-ro-raw',
      gameDate: '2026-07-05',
      gameFormatType: 'FOUR_PLAYER',
      venueName: null,
      inputModeType: 'raw',
      appliedRule: {
        ruleName: '10-30（標準）',
        startScoreAmount: 25000,
        returnScoreAmount: 30000,
        uma1stTenth: 300,
        uma2ndTenth: 100,
        uma3rdTenth: -100,
        uma4thTenth: -300,
        roundingUnitAmount: 1000,
        roundingMethodType: 'goshya',
        tieRuleType: 'split',
        tobiEnabled: true,
        tobiBonusTenth: 100,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenaltyTenth: 0,
        yakitoriModeType: 'top',
      },
      pointRateAmount: 50,
      chipRateAmount: 100,
      tableFeeSplitType: 'equal',
      memoText: '閲覧専用テスト',
      shareScopeType: 'SHARED',
      lockVersion: 4,
      participants: [
        { slotNo: 1, participantType: 'USER', displayName: '佐藤', chipDeltaCount: 2, tableFeePaidAmount: 4000, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'USER', displayName: '佐藤', chipDeltaCount: -2, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', displayName: '鈴木', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'WITHDRAWN', displayName: '退会太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
      halfGames: [
        {
          halfGameNo: 1,
          halfGameId: 'hg-ro-1',
          lockVersion: 1,
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 42000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 31000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 29000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: -2000, directPointTenth: null, tobiTargetSlotNo: 1, yakitori: false },
          ],
        },
      ],
      settledTransfers: [],
    };

    const rawStore = client.buildReadOnlyStoreFromPublicShare(rawPublicSession);
    assert.ok(rawStore instanceof JanboStore);
    assert.equal(rawStore.currentSessionId(), 'sess-ro-raw');
    assert.equal(rawStore.selfPlayerId(), null);
    assert.equal(rawStore.sessions().count(), 1);
    assert.equal(rawStore.currentSession().gameCount(), 1);
    assert.equal(rawStore.players().getById('public_sess-ro-raw_s1').name(), '佐藤');
    assert.equal(rawStore.players().getById('public_sess-ro-raw_s2').name(), '佐藤(2)');
    assert.equal(rawStore.players().getById('public_sess-ro-raw_s3').name(), '鈴木');
    assert.equal(rawStore.players().getById('public_sess-ro-raw_s4').name(), '退会太郎');
    assert.equal(rawStore.rules().getById('frozen_sess-ro-raw').name(), '10-30（標準）');
    const rawSettlement = rawStore.settleSession('sess-ro-raw');
    assert.equal(rawSettlement.transferCount() > 0, true);
    assert.equal(client.sessionMeta('sess-ro-raw'), null);
    assert.equal(tokenStorage.getItem('janbo_auto_state_v1'), null);

    // 移動完了済み（settledTransfers）を含む公開対局も完了状態が復元される
    const firstTransfer = rawSettlement.transferAt(0);
    const fromSlot = Number(firstTransfer.fromPlayerId().split('_s').pop());
    const toSlot = Number(firstTransfer.toPlayerId().split('_s').pop());
    const settledStore = client.buildReadOnlyStoreFromPublicShare({
      ...rawPublicSession,
      settledTransfers: [
        {
          fromSlotNo: fromSlot,
          toSlotNo: toSlot,
          transferAmount: firstTransfer.amount(),
          completedDatetime: '2026-07-05T15:00:00.000Z',
        },
      ],
    });
    const settledTransfer = settledStore
      .settleSession('sess-ro-raw')
      .findTransfer(firstTransfer.fromPlayerId(), firstTransfer.toPlayerId());
    assert.equal(settledTransfer.isSettled(), true);

    // 2. ポイント入力（appliedRule: null）
    const pointPublicSession = {
      gameSessionId: 'sess-ro-point',
      gameDate: '2026-07-06',
      gameFormatType: 'FOUR_PLAYER',
      venueName: null,
      inputModeType: 'point',
      appliedRule: null,
      pointRateAmount: 100,
      chipRateAmount: 0,
      tableFeeSplitType: 'equal',
      memoText: '',
      shareScopeType: 'PRIVATE',
      lockVersion: 1,
      participants: [
        { slotNo: 1, participantType: 'USER', displayName: 'A', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'GUEST', displayName: 'B', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', displayName: 'C', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'GUEST', displayName: 'D', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
      halfGames: [
        {
          halfGameNo: 1,
          halfGameId: 'hg-ro-p1',
          lockVersion: 1,
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: null, directPointTenth: 355, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: null, directPointTenth: 55, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: null, directPointTenth: -110, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: null, directPointTenth: -300, tobiTargetSlotNo: null, yakitori: false },
          ],
        },
      ],
      settledTransfers: [],
    };

    const pointStore = client.buildReadOnlyStoreFromPublicShare(pointPublicSession);
    assert.equal(pointStore.currentSession().isPointInput(), true);
    assert.equal(pointStore.currentSession().ruleId(), null);
    assert.equal(pointStore.rules().count(), 8);
    const pointSettlement = pointStore.settleSession('sess-ro-point');
    assert.equal(pointSettlement.memberStat('public_sess-ro-point_s1').totalPoints.value(), 35.5);

    // 2.5. 3人麻雀セット（THREE_PLAYER・素点入力・uma4thTenth=null・3人参加・1半荘3人）の一時閲覧専用ストア構築と異常系遮断
    const sanmaRawPublicSession = {
      gameSessionId: 'sess-ro-sanma',
      gameDate: '2026-04-06',
      gameFormatType: 'THREE_PLAYER',
      venueName: null,
      inputModeType: 'raw',
      appliedRule: {
        ruleName: '三麻定番 (0-20)',
        startScoreAmount: 35000,
        returnScoreAmount: 40000,
        uma1stTenth: 200,
        uma2ndTenth: 0,
        uma3rdTenth: -200,
        uma4thTenth: null,
        roundingUnitAmount: 1000,
        roundingMethodType: 'goshya',
        tieRuleType: 'split',
        tobiEnabled: true,
        tobiBonusTenth: 100,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenaltyTenth: 0,
        yakitoriModeType: 'top',
      },
      pointRateAmount: 100,
      chipRateAmount: 0,
      tableFeeSplitType: 'equal',
      memoText: '三麻閲覧共有',
      shareScopeType: 'SHARED',
      lockVersion: 2,
      participants: [
        { slotNo: 1, participantType: 'USER', displayName: '三麻太郎', chipDeltaCount: 0, tableFeePaidAmount: 3000, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'GUEST', displayName: '三麻花子', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', displayName: '三麻次郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
      halfGames: [
        {
          halfGameNo: 1,
          halfGameId: 'hg-ro-sanma-1',
          lockVersion: 1,
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 50000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
          ],
        },
      ],
      settledTransfers: [],
    };
    const sanmaStore = client.buildReadOnlyStoreFromPublicShare(sanmaRawPublicSession);
    assert.equal(sanmaStore.currentSession().gameFormat().code(), 'THREE_PLAYER');
    assert.equal(sanmaStore.players().count(), 3);
    assert.equal(sanmaStore.currentSession().gameCount(), 1);
    const sanmaSettlement = sanmaStore.settleSession('sess-ro-sanma');
    assert.equal(sanmaSettlement.memberStat('public_sess-ro-sanma_s1').totalPoints.value(), 45);
    assert.equal(sanmaSettlement.memberStat('public_sess-ro-sanma_s2').totalPoints.value(), -5);
    assert.equal(sanmaSettlement.memberStat('public_sess-ro-sanma_s3').totalPoints.value(), -40);
    assert.throws(
      () =>
        client.buildReadOnlyStoreFromPublicShare({
          ...sanmaRawPublicSession,
          appliedRule: { ...sanmaRawPublicSession.appliedRule, uma4thTenth: -100 },
        }),
      /appliedRule/
    );
    assert.throws(
      () =>
        client.buildReadOnlyStoreFromPublicShare({
          ...sanmaRawPublicSession,
          participants: sanmaRawPublicSession.participants.slice(0, 2),
        }),
      /participants/
    );

    // 3. 異常系入力は暗黙補完せず例外送出
    assert.throws(() => client.buildReadOnlyStoreFromPublicShare(null), /対局スナップショット/);
    assert.throws(
      () => client.buildReadOnlyStoreFromPublicShare({ ...rawPublicSession, appliedRule: null }),
      /appliedRule/
    );
    assert.throws(
      () => client.buildReadOnlyStoreFromPublicShare({ ...pointPublicSession, appliedRule: rawPublicSession.appliedRule }),
      /appliedRule/
    );
  });

  it('lastBootstrapSyncedAt が初期 null・getBootstrap 成功時にエポック ms 更新・失敗時維持・clearSession で null リセットされる', async () => {
    let shouldFail = false;
    const bootstrapPayload = {
      account: {
        user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分太郎', userStatus: 'ACTIVE', lockVersion: 1 },
        authProviders: [],
      },
      guests: [],
      rules: [],
      sessions: [],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };

    const { client } = await createAuthenticatedClient(async (url) => {
      if (url === '/api/v1/sync/bootstrap') {
        if (shouldFail) {
          return createJsonResponse(503, { error: { code: 'DB_UNAVAILABLE', message: '一時障害' } });
        }
        return createJsonResponse(200, bootstrapPayload);
      }
      throw new Error(`未想定API: ${url}`);
    });

    assert.equal(client.lastBootstrapSyncedAt(), null);

    const beforeMs = Date.now();
    await client.getBootstrap();
    const afterMs = Date.now();
    const firstSyncedAt = client.lastBootstrapSyncedAt();
    assert.equal(Number.isSafeInteger(firstSyncedAt), true);
    assert.ok(firstSyncedAt >= beforeMs && firstSyncedAt <= afterMs);

    // 失敗時は前回の lastBootstrapSyncedAt を破壊・変更しない
    shouldFail = true;
    await assert.rejects(() => client.getBootstrap(), (err) => err.status === 503);
    assert.equal(client.lastBootstrapSyncedAt(), firstSyncedAt);

    // clearSession で null リセットされる
    client.clearSession();
    assert.equal(client.lastBootstrapSyncedAt(), null);
  });

  it('refreshSession 一時障害後も isAuthenticated を維持し、optionalAuth(inspectPublicShare) と requiresAuth(getBootstrap) が復帰後自動リフレッシュで回復し、401 では未ログイン化する', async () => {
    let refreshMode = '503';
    let refreshCallCount = 0;
    let inspectAuthHeaders = [];
    let bootstrapCallCount = 0;

    const publicSharePayload = {
      publicShare: {
        publicEnabled: true,
        guestJoinEnabled: false,
        expiresDatetime: null,
      },
      isParticipant: true,
      alreadyParticipating: true,
      participantSlotNo: 1,
      claimableGuestSlots: [],
      session: {
        gameSessionId: 'cs-rec-1',
        gameDate: '2026-04-01',
        gameFormatType: 'FOUR_PLAYER',
        venueName: null,
        inputModeType: 'point',
        appliedRule: null,
        pointRateAmount: 50,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        memoText: '復帰確認対局',
        shareScopeType: 'SHARED',
        lockVersion: 1,
        participants: [
          { slotNo: 1, participantType: 'USER', displayName: '自分太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          { slotNo: 2, participantType: 'GUEST', displayName: '二郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          { slotNo: 3, participantType: 'GUEST', displayName: '三郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          { slotNo: 4, participantType: 'GUEST', displayName: '四郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        ],
        halfGames: [],
        settledTransfers: [],
      },
    };
    const bootstrapPayload = {
      account: {
        user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分太郎', userStatus: 'ACTIVE', lockVersion: 1 },
        authProviders: [],
      },
      guests: [],
      rules: [],
      sessions: [],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };

    const { client } = await createAuthenticatedClient(async (url, init) => {
      if (url === '/api/v1/auth/refresh') {
        refreshCallCount += 1;
        if (refreshMode === '503') {
          return createJsonResponse(503, { error: { code: 'SERVICE_UNAVAILABLE', message: '一時障害' } });
        }
        if (refreshMode === 'network') {
          throw new TypeError('Failed to fetch');
        }
        if (refreshMode === '401') {
          return createJsonResponse(401, { error: { code: 'REFRESH_REVOKED', message: 'トークン失効' } });
        }
        return createJsonResponse(200, {
          accessToken: `at-refreshed-${refreshCallCount}`,
          accessTokenExpiresAt: '2026-04-02T00:00:00Z',
          refreshToken: `rt-refreshed-${refreshCallCount}`,
          refreshTokenExpiresAt: '2026-05-02T00:00:00Z',
          user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分太郎', userStatus: 'ACTIVE', lockVersion: 1 },
        });
      }
      if (url === '/api/v1/public-shares/tok-recover') {
        inspectAuthHeaders.push(init?.headers?.Authorization ?? null);
        return createJsonResponse(200, publicSharePayload);
      }
      if (url === '/api/v1/sync/bootstrap') {
        bootstrapCallCount += 1;
        return createJsonResponse(200, bootstrapPayload);
      }
      throw new Error(`未想定API: ${url}`);
    });

    // 1. 503 一時障害で refreshSession 失敗 → Access Token は失効するが isAuthenticated() は true を維持
    await assert.rejects(() => client.refreshSession(), (err) => err.status === 503);
    assert.equal(client.accessToken(), null);
    assert.equal(client.hasStoredRefreshToken(), true);
    assert.equal(client.isAuthenticated(), true);

    // 2. サーバー復帰後に optionalAuth: true の inspectPublicShare を呼ぶ → 先に refreshSession が1回走り認証ヘッダ付きで成功
    refreshMode = 'ok';
    const inspected = await client.inspectPublicShare('tok-recover');
    assert.equal(inspected.isParticipant, true);
    assert.equal(inspectAuthHeaders.length, 1);
    assert.match(inspectAuthHeaders[0], /^Bearer at-refreshed-/);
    assert.equal(client.isAuthenticated(), true);

    // 3. ネットワーク一時障害で refreshSession 失敗 → optionalAuth 経路もエラーを握り潰さず送出しログイン継続状態を維持
    refreshMode = 'network';
    await assert.rejects(() => client.refreshSession(), (err) => err.code === 'NETWORK_ERROR');
    assert.equal(client.accessToken(), null);
    assert.equal(client.isAuthenticated(), true);
    await assert.rejects(() => client.inspectPublicShare('tok-recover'), (err) => err.code === 'NETWORK_ERROR');
    assert.equal(client.isAuthenticated(), true);

    // 4. サーバー復帰後に requiresAuth: true の getBootstrap が自動リフレッシュ経由で回復する
    refreshMode = 'ok';
    const boot = await client.getBootstrap();
    assert.equal(boot.account.user.userId, 'u-self');
    assert.equal(bootstrapCallCount, 1);
    assert.ok(client.accessToken());

    // 5. 401 失効時は clearSession され isAuthenticated() も false になる
    refreshMode = '401';
    await assert.rejects(() => client.refreshSession(), (err) => err.status === 401);
    assert.equal(client.isAuthenticated(), false);
    assert.equal(client.hasStoredRefreshToken(), false);
    assert.equal(client.accessToken(), null);
  });
});

/**
 * `SessionRoomConnection` 単体テスト用の模擬 WebSocket クラスである。
 */
class MockRoomWebSocket {
  /** @type {string} */
  url;
  /** @type {number} */
  readyState;
  /** @type {Array<string>} */
  sentMessages;
  /** @type {Array<{ code?: number, reason?: string }>} */
  closeCalls;
  /** @type {Map<string, Array<Function>>} */
  #listeners;

  /**
   * 接続 URL を保持する模擬 WebSocket（初期 readyState = 0 CONNECTING）を生成する。
   * @param {string} url 接続先 WebSocket URL
   */
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sentMessages = [];
    this.closeCalls = [];
    this.#listeners = new Map();
  }

  /**
   * イベントリスナを登録する。
   * @param {string} type イベント種別
   * @param {Function} fn リスナ関数
   */
  addEventListener(type, fn) {
    if (!this.#listeners.has(type)) {
      this.#listeners.set(type, []);
    }
    this.#listeners.get(type).push(fn);
  }

  /**
   * テキストフレーム送信を記録する。
   * @param {string} data 送信ペイロード
   */
  send(data) {
    if (this.readyState !== 1) {
      throw new Error('MockRoomWebSocket is not open');
    }
    this.sentMessages.push(String(data));
  }

  /**
   * クライアント側クローズ要求を記録して CLOSED 状態へ遷移させる。
   * @param {number} [code] クローズコード
   * @param {string} [reason] クローズ理由
   */
  close(code = 1000, reason = '') {
    this.closeCalls.push({ code, reason });
    this.readyState = 3;
  }

  /**
   * テストから `open` イベントを発火する。
   */
  emitOpen() {
    this.readyState = 1;
    for (const fn of this.#listeners.get('open') ?? []) {
      fn({});
    }
  }

  /**
   * テストから `message` イベントを発火する。
   * @param {unknown} payload 送信するオブジェクト（文字列以外は JSON 化）または生文字列
   */
  emitMessage(payload) {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    for (const fn of this.#listeners.get('message') ?? []) {
      fn({ data });
    }
  }

  /**
   * テストから生ペイロードのまま `message` イベントを発火する。
   * @param {unknown} rawData 生データ
   */
  emitRawMessage(rawData) {
    for (const fn of this.#listeners.get('message') ?? []) {
      fn({ data: rawData });
    }
  }

  /**
   * テストから `error` イベントを発火する。
   * @param {unknown} event エラーイベント
   */
  emitError(event) {
    for (const fn of this.#listeners.get('error') ?? []) {
      fn(event);
    }
  }

  /**
   * テストから `close` イベントを発火する。
   * @param {number} [code] クローズコード
   * @param {string} [reason] クローズ理由
   */
  emitClose(code = 1006, reason = '') {
    this.readyState = 3;
    for (const fn of this.#listeners.get('close') ?? []) {
      fn({ code, reason });
    }
  }
}

/**
 * `SessionRoomConnection` テスト用の決定論的仮想タイマースケジューラである。
 */
class FakeTimerScheduler {
  #nextId = 1;
  /** @type {Map<number, { fn: Function, ms: number, type: 'timeout'|'interval' }>} */
  #timers = new Map();
  /** @type {Array<{ id: number, ms: number, type: 'timeout'|'interval' }>} */
  scheduledHistory = [];

  /**
   * `setTimeout` 代替関数を返す。
   * @returns {Function} setTimeout 代替
   */
  setTimeoutFn() {
    return (fn, ms) => {
      const id = this.#nextId++;
      this.#timers.set(id, { fn, ms, type: 'timeout' });
      this.scheduledHistory.push({ id, ms, type: 'timeout' });
      return id;
    };
  }

  /**
   * `clearTimeout` 代替関数を返す。
   * @returns {Function} clearTimeout 代替
   */
  clearTimeoutFn() {
    return (id) => {
      this.#timers.delete(id);
    };
  }

  /**
   * `setInterval` 代替関数を返す。
   * @returns {Function} setInterval 代替
   */
  setIntervalFn() {
    return (fn, ms) => {
      const id = this.#nextId++;
      this.#timers.set(id, { fn, ms, type: 'interval' });
      this.scheduledHistory.push({ id, ms, type: 'interval' });
      return id;
    };
  }

  /**
   * `clearInterval` 代替関数を返す。
   * @returns {Function} clearInterval 代替
   */
  clearIntervalFn() {
    return (id) => {
      this.#timers.delete(id);
    };
  }

  /**
   * 現在アクティブな指定種別タイマー一覧を返す。
   * @param {'timeout'|'interval'} [type] フィルタ種別
   * @returns {Array<{ id: number, ms: number, type: string }>} アクティブタイマー一覧
   */
  activeTimers(type) {
    const list = [];
    for (const [id, entry] of this.#timers.entries()) {
      if (!type || entry.type === type) {
        list.push({ id, ms: entry.ms, type: entry.type });
      }
    }
    return list;
  }

  /**
   * 最も古いアクティブな `timeout` タイマーを1件発火する。
   * @returns {number|null} 発火したタイマーの遅延ミリ秒（不在時 `null`）
   */
  runNextTimeout() {
    for (const [id, entry] of this.#timers.entries()) {
      if (entry.type === 'timeout') {
        this.#timers.delete(id);
        entry.fn();
        return entry.ms;
      }
    }
    return null;
  }

  /**
   * すべてのアクティブな `interval` タイマーを1回発火する。
   * @returns {number} 発火件数
   */
  tickIntervals() {
    const entries = [...this.#timers.values()].filter((e) => e.type === 'interval');
    for (const entry of entries) {
      entry.fn();
    }
    return entries.length;
  }
}

describe('SessionRoomConnection: WebSocket 接続・全メッセージ・ハートビート・指数バックオフ再接続・再接続抑止検証 (RULE-CLD-007/009)', () => {
  it('コンストラクタ検証・接続確立・ハートビート(ping/pong)・全受信メッセージ(snapshot/session_updated/presence/ack/conflict/error/session_deleted)を網羅検証する', async () => {
    // 1. コンストラクタ異常入力検証
    assert.throws(() => new SessionRoomConnection(null), /オブジェクト/);
    assert.throws(() => new SessionRoomConnection({}), /cloudClient/);
    const dummyClient = {
      issueWsTicket: async () => ({ ticket: 't', expiresAt: '2026-07-06T00:01:00.000Z', gameSessionId: 's1' }),
      buildSessionWebSocketUrl: () => 'wss://example.com/api/v1/sessions/s1/ws?ticket=t',
      applyRemoteSessionSnapshot: () => ({}),
      removeSessionMeta: () => true,
    };
    assert.throws(() => new SessionRoomConnection({ cloudClient: dummyClient, heartbeatIntervalMs: 0 }), /heartbeatIntervalMs/);
    assert.throws(() => new SessionRoomConnection({ cloudClient: dummyClient, reconnectBaseDelayMs: 5000, reconnectMaxDelayMs: 1000 }), /reconnectMaxDelayMs/);
    assert.throws(() => new SessionRoomConnection({ cloudClient: dummyClient, mutationTimeoutMs: -1 }), /mutationTimeoutMs/);
    assert.throws(() => new SessionRoomConnection({ cloudClient: dummyClient, handlers: { onSnapshot: 'not-fn' } }), /handlers\.onSnapshot/);

    // 2. 実 CloudSyncClient ＋ 仮想タイマー ＋ 模擬 WebSocket で全メッセージ検証
    let ticketSeq = 1;
    const { client } = await createAuthenticatedClient(async (url, init) => {
      if (url === '/api/v1/sessions/sess-rt/ws-ticket' && init.method === 'POST') {
        const ticket = `ws-tok-${ticketSeq++}`;
        return createJsonResponse(200, {
          ticket,
          gameSessionId: 'sess-rt',
          expiresAt: '2026-07-06T00:01:00.000Z',
        });
      }
      throw new Error(`未想定API: ${url}`);
    });

    const scheduler = new FakeTimerScheduler();
    const createdSockets = [];
    const events = {
      states: [],
      snapshots: [],
      updates: [],
      presences: [],
      acks: [],
      conflicts: [],
      deletions: [],
      errors: [],
    };

    const conn = new SessionRoomConnection({
      cloudClient: client,
      webSocketFactory: (url) => {
        const ws = new MockRoomWebSocket(url);
        createdSockets.push(ws);
        return ws;
      },
      heartbeatIntervalMs: 25000,
      reconnectBaseDelayMs: 1000,
      reconnectMaxDelayMs: 8000,
      mutationTimeoutMs: 5000,
      setTimeoutFn: scheduler.setTimeoutFn(),
      clearTimeoutFn: scheduler.clearTimeoutFn(),
      setIntervalFn: scheduler.setIntervalFn(),
      clearIntervalFn: scheduler.clearIntervalFn(),
      handlers: {
        onStateChange: (e) => events.states.push(e.state),
        onSnapshot: (e) => events.snapshots.push(e),
        onSessionUpdated: (e) => events.updates.push(e),
        onPresence: (e) => events.presences.push(e),
        onAck: (e) => events.acks.push(e),
        onConflict: (e) => events.conflicts.push(e),
        onSessionDeleted: (e) => events.deletions.push(e),
        onError: (e) => events.errors.push(e),
      },
    });

    assert.equal(conn.isConnected(), false);
    assert.equal(conn.activeSessionId(), null);
    assert.equal(conn.onlineCount(), 0);
    assert.equal(conn.connectionState(), 'disconnected');

    // 未接続での sendMutation は即 reject
    await assert.rejects(
      () =>
        conn.sendMutation({
          mutationId: 'm-before-connect',
          baseVersion: 1,
          commandType: 'UPDATE_RATES',
          payload: { pointRateAmount: 50, chipRateAmount: 0 },
        }),
      (err) => err.code === 'WS_NOT_CONNECTED'
    );

    // connect → チケット取得 → URL 生成 → ソケット OPEN
    await conn.connect('sess-rt');
    assert.equal(conn.connectionState(), 'connecting');
    assert.equal(conn.activeSessionId(), 'sess-rt');
    assert.equal(createdSockets.length, 1);
    assert.equal(createdSockets[0].url, 'wss://janbo.example.com/api/v1/sessions/sess-rt/ws?ticket=ws-tok-1');

    const ws1 = createdSockets[0];
    ws1.emitOpen();
    assert.equal(conn.isConnected(), true);
    assert.equal(conn.connectionState(), 'connected');
    assert.equal(scheduler.activeTimers('interval').length, 1);

    // 同一セッションへの二重 connect はソケットを増やさず維持する
    await conn.connect('sess-rt');
    assert.equal(createdSockets.length, 1);

    // ハートビート ping 定期送信 ＋ pong 受信記録
    assert.equal(scheduler.tickIntervals(), 1);
    assert.deepEqual(JSON.parse(ws1.sentMessages[0]), { type: 'ping' });
    ws1.emitMessage({ type: 'pong', timestamp: '2026-07-06T00:00:25.000Z' });
    assert.equal(conn.lastPongAt(), '2026-07-06T00:00:25.000Z');

    // snapshot 受信: #sessionsMeta 反映 + onlineCount/lockVersion 更新 + onSnapshot
    const snapV5 = buildSampleCloudSession({ gameSessionId: 'sess-rt', lockVersion: 5 });
    ws1.emitMessage({
      type: 'snapshot',
      lockVersion: 5,
      onlineCount: 2,
      session: snapV5,
    });
    assert.equal(conn.onlineCount(), 2);
    assert.equal(conn.lockVersion(), 5);
    assert.equal(client.sessionMeta('sess-rt').lockVersion, 5);
    assert.equal(events.snapshots.length, 1);

    // presence 受信
    ws1.emitMessage({ type: 'presence', onlineCount: 3 });
    assert.equal(conn.onlineCount(), 3);
    assert.equal(events.presences.length, 1);

    // session_updated 受信
    const snapV6 = buildSampleCloudSession({ gameSessionId: 'sess-rt', lockVersion: 6, pointRateAmount: 100 });
    ws1.emitMessage({
      type: 'session_updated',
      lockVersion: 6,
      session: snapV6,
    });
    assert.equal(conn.lockVersion(), 6);
    assert.equal(client.sessionMeta('sess-rt').lockVersion, 6);
    assert.equal(events.updates.length, 1);

    // sendMutation → ack 受信（session 同梱で #sessionsMeta 反映 + Promise 解決 + onAck）
    const mutPromise1 = conn.sendMutation({
      mutationId: 'm-ws-1',
      baseVersion: 6,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 200, chipRateAmount: 100 },
    });
    assert.deepEqual(JSON.parse(ws1.sentMessages[1]), {
      type: 'mutate',
      mutationId: 'm-ws-1',
      baseVersion: 6,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 200, chipRateAmount: 100 },
    });
    // 重複 mutationId 同時送信は拒否
    await assert.rejects(
      () =>
        conn.sendMutation({
          mutationId: 'm-ws-1',
          baseVersion: 6,
          commandType: 'UPDATE_RATES',
          payload: { pointRateAmount: 200, chipRateAmount: 100 },
        }),
      /既に応答待機中/
    );
    const snapV7 = buildSampleCloudSession({ gameSessionId: 'sess-rt', lockVersion: 7, pointRateAmount: 200 });
    ws1.emitMessage({
      type: 'ack',
      mutationId: 'm-ws-1',
      lockVersion: 7,
      session: snapV7,
    });
    const ackRes = await mutPromise1;
    assert.equal(ackRes.mutationId, 'm-ws-1');
    assert.equal(ackRes.lockVersion, 7);
    assert.equal(client.sessionMeta('sess-rt').lockVersion, 7);
    assert.equal(events.acks.length, 1);

    // sendMutation → conflict 受信（409 VERSION_CONFLICT reject + #sessionsMeta 非上書き + onConflict）
    const mutPromise2 = conn.sendMutation({
      mutationId: 'm-ws-conflict',
      baseVersion: 6,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 300, chipRateAmount: 0 },
    });
    const snapV9 = buildSampleCloudSession({ gameSessionId: 'sess-rt', lockVersion: 9, pointRateAmount: 30 });
    ws1.emitMessage({
      type: 'conflict',
      mutationId: 'm-ws-conflict',
      serverVersion: 9,
      latestSnapshot: snapV9,
      error: {
        code: 'VERSION_CONFLICT',
        message: '他端末で更新済みです。',
        details: { currentVersion: 9, session: snapV9 },
      },
    });
    await assert.rejects(
      () => mutPromise2,
      (err) =>
        err.status === 409 &&
        err.code === 'VERSION_CONFLICT' &&
        err.details.currentVersion === 9 &&
        err.details.session.lockVersion === 9
    );
    // RULE-CLD-009: 競合時は #sessionsMeta を自動上書きせず v7 を維持
    assert.equal(client.sessionMeta('sess-rt').lockVersion, 7);
    assert.equal(events.conflicts.length, 1);

    // sendMutation → error 受信（400 バリデーションエラーで reject + onError、401/403/410 ではないので接続維持）
    const mutPromise3 = conn.sendMutation({
      mutationId: 'm-ws-err400',
      baseVersion: 7,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: -1, chipRateAmount: 0 },
    });
    ws1.emitMessage({
      type: 'error',
      mutationId: 'm-ws-err400',
      status: 400,
      code: 'INVALID_RATE',
      message: '換算値が不正です。',
      details: null,
    });
    await assert.rejects(
      () => mutPromise3,
      (err) => err.status === 400 && err.code === 'INVALID_RATE'
    );
    assert.equal(events.errors.length, 1);
    assert.equal(conn.isConnected(), true);

    // タイムアウト検証: 応答が来ずに mutationTimeoutMs 経過で reject
    const timeoutPromise = conn.sendMutation({
      mutationId: 'm-ws-timeout',
      baseVersion: 7,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 50, chipRateAmount: 0 },
    });
    assert.equal(scheduler.runNextTimeout(), 5000);
    await assert.rejects(
      () => timeoutPromise,
      (err) => err.code === 'WS_MUTATION_TIMEOUT'
    );

    // 破損 JSON・非文字列・未知 type は onError へ通知（握り潰さない）
    ws1.emitMessage('{broken');
    ws1.emitRawMessage(new Uint8Array([1, 2, 3]));
    ws1.emitMessage({ type: 'future_unknown' });
    assert.equal(events.errors.length, 4);

    // session_deleted 受信: removeSessionMeta + クローズ + 残存 mutation reject + 再接続抑止 + onSessionDeleted
    const pendingBeforeDelete = conn.sendMutation({
      mutationId: 'm-ws-before-del',
      baseVersion: 7,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 80, chipRateAmount: 0 },
    });
    ws1.emitMessage({
      type: 'session_deleted',
      gameSessionId: 'sess-rt',
      lockVersion: 8,
      deletedDatetime: '2026-07-06T00:10:00.000Z',
    });
    await assert.rejects(
      () => pendingBeforeDelete,
      (err) => err.status === 410 && err.code === 'SESSION_DELETED'
    );
    assert.equal(client.sessionMeta('sess-rt'), null);
    assert.equal(conn.isConnected(), false);
    assert.equal(conn.connectionState(), 'disconnected');
    assert.equal(conn.activeSessionId(), null);
    assert.equal(ws1.closeCalls.length, 1);
    assert.equal(events.deletions.length, 1);
    assert.equal(scheduler.activeTimers().length, 0);

    // session_deleted 後のクローズイベント発火でも自動再接続されない
    ws1.emitClose(1000, 'SESSION_DELETED');
    assert.equal(scheduler.activeTimers('timeout').length, 0);
    assert.equal(createdSockets.length, 1);
  });

  it('一時切断時の指数バックオフ再接続（新規ワンタイムチケット再取得・上限キャップ・成功時リセット）と一時チケット障害再試行を検証する', async () => {
    let ticketSeq = 1;
    let transientTicketFailure = false;
    const { client } = await createAuthenticatedClient(async (url, init) => {
      if (url === '/api/v1/sessions/sess-reconn/ws-ticket' && init.method === 'POST') {
        if (transientTicketFailure) {
          transientTicketFailure = false;
          return createJsonResponse(503, {
            error: { code: 'SERVICE_UNAVAILABLE', message: '一時障害' },
          });
        }
        return createJsonResponse(200, {
          ticket: `one-time-tk-${ticketSeq++}`,
          gameSessionId: 'sess-reconn',
          expiresAt: '2026-07-06T00:01:00.000Z',
        });
      }
      throw new Error(`未想定API: ${url}`);
    });

    const scheduler = new FakeTimerScheduler();
    const sockets = [];
    const errors = [];
    const conn = new SessionRoomConnection({
      cloudClient: client,
      webSocketFactory: (url) => {
        const ws = new MockRoomWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      reconnectBaseDelayMs: 1000,
      reconnectMaxDelayMs: 4000,
      setTimeoutFn: scheduler.setTimeoutFn(),
      clearTimeoutFn: scheduler.clearTimeoutFn(),
      setIntervalFn: scheduler.setIntervalFn(),
      clearIntervalFn: scheduler.clearIntervalFn(),
      handlers: {
        onError: (err) => errors.push(err),
      },
    });

    // 初回接続
    await conn.connect('sess-reconn');
    assert.equal(sockets[0].url.endsWith('ticket=one-time-tk-1'), true);
    sockets[0].emitOpen();
    assert.equal(conn.isConnected(), true);

    // 送信中コマンドが切断で即時 reject され、指数バックオフ 1回目 = 1000ms で再接続予約される
    const inflight = conn.sendMutation({
      mutationId: 'm-inflight',
      baseVersion: 1,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 50, chipRateAmount: 0 },
    });
    sockets[0].emitClose(1006, 'ABNORMAL');
    await assert.rejects(() => inflight, (err) => err.code === 'WS_DISCONNECTED');
    assert.equal(conn.connectionState(), 'reconnecting');

    // 1回目再接続発火（1000ms）→ 新チケット one-time-tk-2 取得 → 確立前に即切断 → 2回目 2000ms
    assert.equal(scheduler.runNextTimeout(), 1000);
    await new Promise((r) => setImmediate(r));
    assert.equal(sockets.length, 2);
    assert.equal(sockets[1].url.endsWith('ticket=one-time-tk-2'), true);
    sockets[1].emitClose(1006, 'DROPPED_AGAIN');

    // 2回目再接続発火（2000ms）→ チケット取得が一時 503 障害 → onError 通知＋3回目 4000ms 上限予約
    transientTicketFailure = true;
    assert.equal(scheduler.runNextTimeout(), 2000);
    await new Promise((r) => setImmediate(r));
    assert.equal(sockets.length, 2);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].status, 503);

    // 3回目再接続発火（4000ms）→ 新チケット one-time-tk-3 取得 → 確立前切断 → 4回目も上限 4000ms キャップ
    assert.equal(scheduler.runNextTimeout(), 4000);
    await new Promise((r) => setImmediate(r));
    assert.equal(sockets.length, 3);
    assert.equal(sockets[2].url.endsWith('ticket=one-time-tk-3'), true);
    sockets[2].emitClose(1006, 'DROPPED_3');

    // 4回目再接続発火（上限キャップ 4000ms）→ 新チケット one-time-tk-4 取得 → OPEN 成功（バックオフリセット）
    assert.equal(scheduler.runNextTimeout(), 4000);
    await new Promise((r) => setImmediate(r));
    assert.equal(sockets.length, 4);
    assert.equal(sockets[3].url.endsWith('ticket=one-time-tk-4'), true);
    sockets[3].emitOpen();
    assert.equal(conn.isConnected(), true);

    // 成功後の再切断は初回遅延 1000ms へリセットされている
    sockets[3].emitClose(1006, 'AFTER_RECOVERY');
    assert.equal(scheduler.activeTimers('timeout')[0].ms, 1000);

    // 明示 disconnect() で予約中の再接続タイマーも全クリアされ自動再接続しない
    conn.disconnect();
    assert.equal(conn.connectionState(), 'disconnected');
    assert.equal(scheduler.activeTimers().length, 0);
  });

  it('再接続抑止条件（明示 disconnect・close 4001・error 401/403/404/410 の即時切断・チケット取得 400/401/403/404/409/410）で一切自動再接続しないことを検証する', async () => {
    // 1. close code 4001 で再接続抑止
    {
      const { client } = await createAuthenticatedClient(async () =>
        createJsonResponse(200, {
          ticket: 'tk-4001',
          gameSessionId: 'sess-4001',
          expiresAt: '2026-07-06T00:01:00.000Z',
        })
      );
      const scheduler = new FakeTimerScheduler();
      const sockets = [];
      const conn = new SessionRoomConnection({
        cloudClient: client,
        webSocketFactory: (url) => {
          const ws = new MockRoomWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        setTimeoutFn: scheduler.setTimeoutFn(),
        clearTimeoutFn: scheduler.clearTimeoutFn(),
        setIntervalFn: scheduler.setIntervalFn(),
        clearIntervalFn: scheduler.clearIntervalFn(),
      });
      await conn.connect('sess-4001');
      sockets[0].emitOpen();
      sockets[0].emitClose(4001, 'ACCOUNT_DELETED');
      assert.equal(conn.connectionState(), 'disconnected');
      assert.equal(scheduler.activeTimers('timeout').length, 0);
      assert.equal(sockets.length, 1);
    }

    // 2. error メッセージの status === 401 / 403 / 404 / 410 で再接続抑止・ソケット明示切断(1000)・ハートビート停止・disconnected 即遷移
    for (const fatalStatus of [401, 403, 404, 410]) {
      const { client } = await createAuthenticatedClient(async () =>
        createJsonResponse(200, {
          ticket: `tk-err-${fatalStatus}`,
          gameSessionId: `sess-err-${fatalStatus}`,
          expiresAt: '2026-07-06T00:01:00.000Z',
        })
      );
      const scheduler = new FakeTimerScheduler();
      const sockets = [];
      const errors = [];
      const conn = new SessionRoomConnection({
        cloudClient: client,
        webSocketFactory: (url) => {
          const ws = new MockRoomWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        setTimeoutFn: scheduler.setTimeoutFn(),
        clearTimeoutFn: scheduler.clearTimeoutFn(),
        setIntervalFn: scheduler.setIntervalFn(),
        clearIntervalFn: scheduler.clearIntervalFn(),
        handlers: { onError: (e) => errors.push(e) },
      });
      await conn.connect(`sess-err-${fatalStatus}`);
      sockets[0].emitOpen();
      assert.equal(scheduler.activeTimers('interval').length, 1);

      const inflight = conn.sendMutation({
        mutationId: `m-fatal-${fatalStatus}`,
        baseVersion: 1,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 50, chipRateAmount: 0 },
      });

      sockets[0].emitMessage({
        type: 'error',
        mutationId: `m-fatal-${fatalStatus}`,
        status: fatalStatus,
        code: `FATAL_${fatalStatus}`,
        message: '致命的エラー',
        details: null,
      });

      await assert.rejects(() => inflight, (err) => err.status === fatalStatus && err.code === `FATAL_${fatalStatus}`);
      // サーバー側 close を待たず即座に close(1000)・ハートビート停止・disconnected 遷移していること
      assert.equal(sockets[0].closeCalls.length, 1);
      assert.equal(sockets[0].closeCalls[0].code, 1000);
      assert.equal(conn.isConnected(), false);
      assert.equal(conn.connectionState(), 'disconnected');
      assert.equal(scheduler.activeTimers().length, 0);
      assert.equal(errors.length, 1);

      // 後続で close イベントが到着しても再接続予約されない
      sockets[0].emitClose(1006, 'CLOSED_AFTER_ERROR');
      assert.equal(scheduler.activeTimers('timeout').length, 0);
      assert.equal(sockets.length, 1);
    }

    // 3. チケット取得の 400 / 401 / 403 / 404 / 409 / 410 で初回・再接続ともに自動再接続抑止
    for (const ticketStatus of [400, 401, 403, 404, 409, 410]) {
      const scheduler = new FakeTimerScheduler();
      const sockets = [];
      const errors = [];
      const mockClient = {
        async issueWsTicket() {
          const err = new Error(`ticket failed ${ticketStatus}`);
          err.status = ticketStatus;
          err.code = `TICKET_${ticketStatus}`;
          throw err;
        },
        buildSessionWebSocketUrl: () => 'wss://janbo.example.com/api/v1/sessions/s/ws?ticket=x',
        applyRemoteSessionSnapshot: () => ({}),
        removeSessionMeta: () => true,
      };
      const conn = new SessionRoomConnection({
        cloudClient: mockClient,
        webSocketFactory: (url) => {
          const ws = new MockRoomWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        setTimeoutFn: scheduler.setTimeoutFn(),
        clearTimeoutFn: scheduler.clearTimeoutFn(),
        setIntervalFn: scheduler.setIntervalFn(),
        clearIntervalFn: scheduler.clearIntervalFn(),
        handlers: { onError: (e) => errors.push(e) },
      });
      await assert.rejects(() => conn.connect('sess-denied'), (err) => err.status === ticketStatus);
      assert.equal(conn.connectionState(), 'disconnected');
      assert.equal(scheduler.activeTimers('timeout').length, 0);
      assert.equal(sockets.length, 0);
      assert.equal(errors.length, 1);
    }

    // 4. 再接続時のチケット取得が 409（PRIVATE 化等）になった場合も再接続抑止して停止
    {
      let attempt = 0;
      const scheduler = new FakeTimerScheduler();
      const sockets = [];
      const errors = [];
      const mockClient = {
        async issueWsTicket(id) {
          attempt += 1;
          if (attempt === 1) {
            return { ticket: 'tk-ok', expiresAt: '2026-07-06T00:01:00.000Z', gameSessionId: id };
          }
          const err = new Error('共有対局ではありません');
          err.status = 409;
          err.code = 'SESSION_NOT_SHARED';
          throw err;
        },
        buildSessionWebSocketUrl: (id, tk) => `wss://janbo.example.com/api/v1/sessions/${id}/ws?ticket=${tk}`,
        applyRemoteSessionSnapshot: () => ({}),
        removeSessionMeta: () => true,
      };
      const conn = new SessionRoomConnection({
        cloudClient: mockClient,
        webSocketFactory: (url) => {
          const ws = new MockRoomWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        reconnectBaseDelayMs: 500,
        setTimeoutFn: scheduler.setTimeoutFn(),
        clearTimeoutFn: scheduler.clearTimeoutFn(),
        setIntervalFn: scheduler.setIntervalFn(),
        clearIntervalFn: scheduler.clearIntervalFn(),
        handlers: { onError: (e) => errors.push(e) },
      });
      await conn.connect('sess-reconn-409');
      sockets[0].emitOpen();
      sockets[0].emitClose(1006, 'TEMP');
      assert.equal(scheduler.runNextTimeout(), 500);
      await new Promise((r) => setImmediate(r));
      assert.equal(conn.connectionState(), 'disconnected');
      assert.equal(scheduler.activeTimers('timeout').length, 0);
      assert.equal(errors.length, 1);
      assert.equal(errors[0].status, 409);
    }

    // 5. 別セッションへ connect 切替時の旧ソケットクローズ＋待機コマンド中断、および DELETE_SESSION ack 処理
    {
      let seq = 1;
      const { client } = await createAuthenticatedClient(async (url) => {
        if (url.endsWith('/ws-ticket')) {
          const id = decodeURIComponent(url.split('/')[4]);
          return createJsonResponse(200, {
            ticket: `sw-tk-${seq++}`,
            gameSessionId: id,
            expiresAt: '2026-07-06T00:01:00.000Z',
          });
        }
        throw new Error(`未想定API: ${url}`);
      });
      client.applyRemoteSessionSnapshot(buildSampleCloudSession({ gameSessionId: 'sess-A', lockVersion: 1 }));
      client.applyRemoteSessionSnapshot(buildSampleCloudSession({ gameSessionId: 'sess-B', lockVersion: 2 }));

      const scheduler = new FakeTimerScheduler();
      const sockets = [];
      const conn = new SessionRoomConnection({
        cloudClient: client,
        webSocketFactory: (url) => {
          const ws = new MockRoomWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        setTimeoutFn: scheduler.setTimeoutFn(),
        clearTimeoutFn: scheduler.clearTimeoutFn(),
        setIntervalFn: scheduler.setIntervalFn(),
        clearIntervalFn: scheduler.clearIntervalFn(),
      });

      await conn.connect('sess-A');
      sockets[0].emitOpen();
      const pendingOnA = conn.sendMutation({
        mutationId: 'm-on-a',
        baseVersion: 1,
        commandType: 'UPDATE_RATES',
        payload: { pointRateAmount: 50, chipRateAmount: 0 },
      });

      // sess-B へ切替 → sess-A のソケットはクローズされ待機コマンドは WS_DISCONNECTED で reject
      await conn.connect('sess-B');
      await assert.rejects(() => pendingOnA, (err) => err.code === 'WS_DISCONNECTED');
      assert.equal(sockets[0].closeCalls.length, 1);
      assert.equal(conn.activeSessionId(), 'sess-B');
      sockets[1].emitOpen();

      // DELETE_SESSION の ack で removeSessionMeta 実行＆Promise 解決
      const delPromise = conn.sendMutation({
        mutationId: 'm-del-b',
        baseVersion: 2,
        commandType: 'DELETE_SESSION',
        payload: null,
      });
      sockets[1].emitMessage({
        type: 'ack',
        mutationId: 'm-del-b',
        deleted: true,
        gameSessionId: 'sess-B',
        lockVersion: 3,
        deletedDatetime: '2026-07-06T01:00:00.000Z',
      });
      const delAck = await delPromise;
      assert.equal(delAck.deleted, true);
      assert.equal(client.sessionMeta('sess-B'), null);

      conn.disconnect();
    }
  });

  it('不正電文(conflict/ack/error/gameSessionId不一致/lockVersion不一致)の厳格拒否と待機コマンド即reject・初回connect 503一時障害のバックグラウンド再接続を検証する', async () => {
    // 1. 不正電文検証（暗黙補完せず INVALID_*_MESSAGE を onError 通知＋対応待機中 sendMutation を即 reject）
    {
      const { client } = await createAuthenticatedClient(async (url) => {
        if (url === '/api/v1/sessions/sess-strict/ws-ticket') {
          return createJsonResponse(200, {
            ticket: 'tk-strict',
            gameSessionId: 'sess-strict',
            expiresAt: '2026-07-06T00:01:00.000Z',
          });
        }
        throw new Error(`未想定API: ${url}`);
      });
      const initialSnap = buildSampleCloudSession({ gameSessionId: 'sess-strict', lockVersion: 5 });
      client.applyRemoteSessionSnapshot(initialSnap);

      const scheduler = new FakeTimerScheduler();
      const sockets = [];
      const errors = [];
      const acks = [];
      const conflicts = [];
      const deletions = [];

      const conn = new SessionRoomConnection({
        cloudClient: client,
        webSocketFactory: (url) => {
          const ws = new MockRoomWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        setTimeoutFn: scheduler.setTimeoutFn(),
        clearTimeoutFn: scheduler.clearTimeoutFn(),
        setIntervalFn: scheduler.setIntervalFn(),
        clearIntervalFn: scheduler.clearIntervalFn(),
        handlers: {
          onError: (e) => errors.push(e),
          onAck: (e) => acks.push(e),
          onConflict: (e) => conflicts.push(e),
          onSessionDeleted: (e) => deletions.push(e),
        },
      });

      await conn.connect('sess-strict');
      const ws = sockets[0];
      ws.emitOpen();

      // (a) 不正 conflict（latestSnapshot 欠落 / gameSessionId 不一致 / lockVersion 不一致 / error.message 欠落）
      const badConflicts = [
        {
          mutationId: 'm-bad-c1',
          msg: { type: 'conflict', mutationId: 'm-bad-c1', serverVersion: 6, latestSnapshot: null, error: { message: '競合' } },
        },
        {
          mutationId: 'm-bad-c2',
          msg: {
            type: 'conflict',
            mutationId: 'm-bad-c2',
            serverVersion: 6,
            latestSnapshot: buildSampleCloudSession({ gameSessionId: 'other-sess', lockVersion: 6 }),
            error: { message: '競合' },
          },
        },
        {
          mutationId: 'm-bad-c3',
          msg: {
            type: 'conflict',
            mutationId: 'm-bad-c3',
            serverVersion: 6,
            latestSnapshot: buildSampleCloudSession({ gameSessionId: 'sess-strict', lockVersion: 9 }),
            error: { message: '競合' },
          },
        },
        {
          mutationId: 'm-bad-c4',
          msg: {
            type: 'conflict',
            mutationId: 'm-bad-c4',
            serverVersion: 6,
            latestSnapshot: buildSampleCloudSession({ gameSessionId: 'sess-strict', lockVersion: 6 }),
            error: { message: '' },
          },
        },
      ];
      for (const tc of badConflicts) {
        const p = conn.sendMutation({
          mutationId: tc.mutationId,
          baseVersion: 5,
          commandType: 'UPDATE_RATES',
          payload: { pointRateAmount: 50, chipRateAmount: 0 },
        });
        ws.emitMessage(tc.msg);
        await assert.rejects(() => p, (err) => err.code === 'INVALID_CONFLICT_MESSAGE');
      }
      assert.equal(conflicts.length, 0);

      // (b) 不正 ack（session・deleted 双方欠落 / gameSessionId 不一致 / lockVersion 不一致 / 削除 ack の gameSessionId 不一致）
      const badAcks = [
        { mutationId: 'm-bad-a1', msg: { type: 'ack', mutationId: 'm-bad-a1', lockVersion: 6 } },
        {
          mutationId: 'm-bad-a2',
          msg: {
            type: 'ack',
            mutationId: 'm-bad-a2',
            lockVersion: 6,
            session: buildSampleCloudSession({ gameSessionId: 'other-sess', lockVersion: 6 }),
          },
        },
        {
          mutationId: 'm-bad-a3',
          msg: {
            type: 'ack',
            mutationId: 'm-bad-a3',
            lockVersion: 6,
            session: buildSampleCloudSession({ gameSessionId: 'sess-strict', lockVersion: 7 }),
          },
        },
        {
          mutationId: 'm-bad-a4',
          msg: {
            type: 'ack',
            mutationId: 'm-bad-a4',
            deleted: true,
            gameSessionId: 'other-sess',
          },
        },
      ];
      for (const tc of badAcks) {
        const p = conn.sendMutation({
          mutationId: tc.mutationId,
          baseVersion: 5,
          commandType: 'UPDATE_RATES',
          payload: { pointRateAmount: 50, chipRateAmount: 0 },
        });
        ws.emitMessage(tc.msg);
        await assert.rejects(() => p, (err) => err.code === 'INVALID_ACK_MESSAGE');
      }
      assert.equal(acks.length, 0);

      // (c) 不正 error（status / code / message 欠落は暗黙補完せず INVALID_ERROR_MESSAGE で拒否）
      const badErrors = [
        { mutationId: 'm-bad-e1', msg: { type: 'error', mutationId: 'm-bad-e1', code: 'E', message: 'msg' } },
        { mutationId: 'm-bad-e2', msg: { type: 'error', mutationId: 'm-bad-e2', status: 400, code: '', message: 'msg' } },
        { mutationId: 'm-bad-e3', msg: { type: 'error', mutationId: 'm-bad-e3', status: 400, code: 'E', message: '  ' } },
      ];
      for (const tc of badErrors) {
        const p = conn.sendMutation({
          mutationId: tc.mutationId,
          baseVersion: 5,
          commandType: 'UPDATE_RATES',
          payload: { pointRateAmount: 50, chipRateAmount: 0 },
        });
        ws.emitMessage(tc.msg);
        await assert.rejects(() => p, (err) => err.code === 'INVALID_ERROR_MESSAGE');
      }

      // (d) snapshot / session_updated / session_deleted の gameSessionId・lockVersion 不一致拒否
      const beforeErrCount = errors.length;
      ws.emitMessage({
        type: 'snapshot',
        lockVersion: 6,
        onlineCount: 2,
        session: buildSampleCloudSession({ gameSessionId: 'other-sess', lockVersion: 6 }),
      });
      ws.emitMessage({
        type: 'snapshot',
        lockVersion: 6,
        onlineCount: 2,
        session: buildSampleCloudSession({ gameSessionId: 'sess-strict', lockVersion: 7 }),
      });
      ws.emitMessage({
        type: 'session_updated',
        lockVersion: 6,
        session: buildSampleCloudSession({ gameSessionId: 'other-sess', lockVersion: 6 }),
      });
      ws.emitMessage({
        type: 'session_updated',
        lockVersion: 6,
        session: buildSampleCloudSession({ gameSessionId: 'sess-strict', lockVersion: 8 }),
      });
      ws.emitMessage({
        type: 'session_deleted',
        gameSessionId: 'other-sess',
        lockVersion: 6,
      });

      const mismatchCodes = errors.slice(beforeErrCount).map((e) => e.code);
      assert.deepEqual(mismatchCodes, [
        'INVALID_SNAPSHOT_MESSAGE',
        'INVALID_SNAPSHOT_MESSAGE',
        'INVALID_SESSION_UPDATED_MESSAGE',
        'INVALID_SESSION_UPDATED_MESSAGE',
        'INVALID_SESSION_DELETED_MESSAGE',
      ]);
      // 不正電文では接続・メタデータともに破壊されていないこと
      assert.equal(conn.isConnected(), true);
      assert.equal(client.sessionMeta('sess-strict').lockVersion, 5);
      assert.equal(deletions.length, 0);

      conn.disconnect();
    }

    // 2. 初回 connect() の 503 一時障害: reject しつつバックグラウンド再接続を予約し復旧成功する
    {
      let attempt = 0;
      const { client } = await createAuthenticatedClient(async (url) => {
        if (url === '/api/v1/sessions/sess-init-503/ws-ticket') {
          attempt += 1;
          if (attempt === 1) {
            return createJsonResponse(503, {
              error: { code: 'SERVICE_UNAVAILABLE', message: '一時障害' },
            });
          }
          return createJsonResponse(200, {
            ticket: 'tk-recovered',
            gameSessionId: 'sess-init-503',
            expiresAt: '2026-07-06T00:02:00.000Z',
          });
        }
        throw new Error(`未想定API: ${url}`);
      });

      const scheduler = new FakeTimerScheduler();
      const sockets = [];
      const errors = [];
      const conn = new SessionRoomConnection({
        cloudClient: client,
        webSocketFactory: (url) => {
          const ws = new MockRoomWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        reconnectBaseDelayMs: 1000,
        setTimeoutFn: scheduler.setTimeoutFn(),
        clearTimeoutFn: scheduler.clearTimeoutFn(),
        setIntervalFn: scheduler.setIntervalFn(),
        clearIntervalFn: scheduler.clearIntervalFn(),
        handlers: { onError: (e) => errors.push(e) },
      });

      await assert.rejects(() => conn.connect('sess-init-503'), (err) => err.status === 503);
      assert.equal(conn.connectionState(), 'reconnecting');
      assert.equal(errors.length, 1);
      assert.equal(sockets.length, 0);

      // 予約された再接続タイマー発火でチケット再取得→ソケット生成→OPEN 成功
      assert.equal(scheduler.runNextTimeout(), 1000);
      await new Promise((r) => setImmediate(r));
      assert.equal(sockets.length, 1);
      assert.equal(sockets[0].url.endsWith('ticket=tk-recovered'), true);
      sockets[0].emitOpen();
      assert.equal(conn.isConnected(), true);
      assert.equal(conn.connectionState(), 'connected');

      conn.disconnect();
    }
  });
});

describe('CloudSyncClient: フレンド別名更新(updateFriendAlias)およびログイン時プレイヤー台帳整合(buildLocalStoreJsonFromBootstrap) (RULE-00400-001 / RULE-CLD-005)', () => {
  it('updateFriendAlias の設定・解除・409詳細同期・入力検証エラー・file:遮断を検証する', async () => {
    const calls = [];
    let conflictOnce = true;
    const { client } = await createAuthenticatedClient(async (url, init = {}) => {
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method, url, body });
      if (url === '/api/v1/friends/u-alice/alias' && method === 'PATCH') {
        if (conflictOnce) {
          conflictOnce = false;
          return createJsonResponse(409, {
            error: {
              code: 'VERSION_CONFLICT',
              message: 'フレンド情報が他の端末で更新されています。',
              details: {
                currentVersion: 3,
                friend: {
                  requesterUserId: 'u-self',
                  addresseeUserId: 'u-alice',
                  friendStatus: 'ACCEPTED',
                  blockedByUserId: null,
                  requestedDatetime: '2026-06-01T00:00:00.000Z',
                  respondedDatetime: '2026-06-01T01:00:00.000Z',
                  counterpartAliasName: '旧端末別名',
                  lockVersion: 3,
                  counterpartUser: {
                    userId: 'u-alice',
                    friendCode: 'ALIC1234',
                    displayName: 'アリス',
                    userStatus: 'ACTIVE',
                  },
                },
              },
            },
          });
        }
        return createJsonResponse(200, {
          friend: {
            requesterUserId: 'u-self',
            addresseeUserId: 'u-alice',
            friendStatus: 'ACCEPTED',
            blockedByUserId: null,
            requestedDatetime: '2026-06-01T00:00:00.000Z',
            respondedDatetime: '2026-06-01T01:00:00.000Z',
            counterpartAliasName: body.aliasName,
            lockVersion: body.baseVersion + 1,
            counterpartUser: {
              userId: 'u-alice',
              friendCode: 'ALIC1234',
              displayName: 'アリス',
              userStatus: 'ACTIVE',
            },
          },
        });
      }
      throw new Error(`未想定API: ${method} ${url}`);
    });

    // 入力検証エラー（fetch は呼ばれない）
    await assert.rejects(() => client.updateFriendAlias('', { aliasName: '別名', baseVersion: 1 }), /userId/);
    await assert.rejects(() => client.updateFriendAlias('u-alice', null), /オブジェクト/);
    await assert.rejects(() => client.updateFriendAlias('u-alice', { aliasName: '', baseVersion: 1 }), /1文字以上16文字以下/);
    await assert.rejects(() => client.updateFriendAlias('u-alice', { aliasName: '   ', baseVersion: 1 }), /1文字以上16文字以下/);
    await assert.rejects(
      () => client.updateFriendAlias('u-alice', { aliasName: 'あいうえおかきくけこさしすせそたち', baseVersion: 1 }),
      /1文字以上16文字以下/
    );
    await assert.rejects(() => client.updateFriendAlias('u-alice', { aliasName: 123, baseVersion: 1 }), /文字列または null/);
    await assert.rejects(() => client.updateFriendAlias('u-alice', { aliasName: '別名', baseVersion: 0 }), /楽観ロックバージョン/);
    await assert.rejects(() => client.updateFriendAlias('u-alice', { aliasName: '別名', baseVersion: 1.5 }), /楽観ロックバージョン/);
    assert.equal(calls.length, 0);

    // 409 Conflict 時は details.friend が #friends へ同期される
    await assert.rejects(
      () => client.updateFriendAlias('u-alice', { aliasName: '  アリちゃん  ', baseVersion: 2 }),
      (err) => err.status === 409 && err.code === 'VERSION_CONFLICT'
    );
    assert.equal(calls[0].body.aliasName, 'アリちゃん');
    assert.equal(client.friends()[0].lockVersion, 3);
    assert.equal(client.friends()[0].counterpartAliasName, '旧端末別名');

    // 最新 lockVersion=3 で別名設定成功
    const setRes = await client.updateFriendAlias('u-alice', { aliasName: '  アリちゃん  ', baseVersion: 3 });
    assert.equal(setRes.friend.counterpartAliasName, 'アリちゃん');
    assert.equal(setRes.friend.lockVersion, 4);
    assert.equal(client.friends()[0].counterpartAliasName, 'アリちゃん');

    // aliasName: null で別名解除成功
    const clearRes = await client.updateFriendAlias('u-alice', { aliasName: null, baseVersion: 4 });
    assert.equal(clearRes.friend.counterpartAliasName, null);
    assert.equal(clearRes.friend.lockVersion, 5);
    assert.equal(client.friends()[0].counterpartAliasName, null);

    // file: 環境では遮断
    const fileClient = new CloudSyncClient({ location: { protocol: 'file:' }, fetch: async () => createJsonResponse(200, {}) });
    await assert.rejects(
      () => fileClient.updateFriendAlias('u-alice', { aliasName: '別名', baseVersion: 1 }),
      /file: 環境ではオフライン専用/
    );
  });

  it('buildLocalStoreJsonFromBootstrap が空アカウント本人固定・成立済フレンド別名優先登録・引継済旧ゲスト除外・同名衝突並存を正しく処理する', () => {
    const client = new CloudSyncClient({ location: { protocol: 'https:' }, fetch: async () => createJsonResponse(200, {}) });

    // 1. 空のクラウドアカウントでも常に accountUser.userId を登録し selfPlayerId 固定
    const emptyJson = client.buildLocalStoreJsonFromBootstrap({
      account: {
        user: { userId: 'u-empty', friendCode: 'EMPT1234', displayName: '新規太郎', userStatus: 'ACTIVE', lockVersion: 1 },
        authProviders: [],
      },
      guests: [],
      rules: [],
      sessions: [],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    });
    const emptyParsed = JSON.parse(emptyJson);
    assert.equal(emptyParsed.selfPlayerId, 'u-empty');
    assert.deepEqual(emptyParsed.players, [{ id: 'u-empty', name: '新規太郎' }]);
    assert.equal(emptyParsed.rules.length, 8);
    const emptyStore = new JanboStore({ storage: new MemoryStorage() });
    emptyStore.importJson(emptyJson, { confirmed: true });
    assert.equal(emptyStore.selfPlayerId(), 'u-empty');

    // 2. 成立済フレンド優先登録（別名あり／なし）・引継済旧ゲスト除外・同名衝突サフィックス並存
    const complexJson = client.buildLocalStoreJsonFromBootstrap({
      account: {
        user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '佐藤', userStatus: 'ACTIVE', lockVersion: 1 },
        authProviders: [],
      },
      friends: [
        {
          requesterUserId: 'u-self',
          addresseeUserId: 'u-fr-alias',
          friendStatus: 'ACCEPTED',
          blockedByUserId: null,
          requestedDatetime: '2026-06-01T00:00:00.000Z',
          respondedDatetime: '2026-06-01T01:00:00.000Z',
          counterpartAliasName: '別名フレンド',
          lockVersion: 2,
          counterpartUser: { userId: 'u-fr-alias', friendCode: 'FR01AAAA', displayName: '佐藤', userStatus: 'ACTIVE' },
        },
        {
          requesterUserId: 'u-self',
          addresseeUserId: 'u-fr-collide',
          friendStatus: 'ACCEPTED',
          blockedByUserId: null,
          requestedDatetime: '2026-06-01T00:00:00.000Z',
          respondedDatetime: '2026-06-01T01:00:00.000Z',
          counterpartAliasName: null,
          lockVersion: 2,
          counterpartUser: { userId: 'u-fr-collide', friendCode: 'FR02BBBB', displayName: '佐藤', userStatus: 'ACTIVE' },
        },
        {
          requesterUserId: 'u-self',
          addresseeUserId: 'u-fr-pending',
          friendStatus: 'PENDING',
          blockedByUserId: null,
          requestedDatetime: '2026-06-01T00:00:00.000Z',
          respondedDatetime: null,
          counterpartAliasName: null,
          lockVersion: 1,
          counterpartUser: { userId: 'u-fr-pending', friendCode: 'FR03CCCC', displayName: '申請中', userStatus: 'ACTIVE' },
        },
      ],
      guests: [
        { guestPlayerId: 'g-linked', playerName: '引継済旧ゲスト', linkedUserId: 'u-fr-alias', linkedDatetime: '2026-06-10T00:00:00.000Z', lockVersion: 2 },
        { guestPlayerId: 'g-unlinked', playerName: '佐藤', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
      ],
      rules: [],
      sessions: [
        {
          gameSessionId: 'sess-mix',
          gameDate: '2026-07-01',
          gameFormatType: 'FOUR_PLAYER',
          inputModeType: 'point',
          scoringRuleId: null,
          appliedRule: null,
          pointRateAmount: 50,
          chipRateAmount: 100,
          tableFeeSplitType: 'equal',
          memoText: '',
          shareScopeType: 'SHARED',
          sessionStatus: 'ACTIVE',
          createdUserId: 'u-self',
          lockVersion: 1,
          participants: [
            { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '佐藤', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 2, participantType: 'USER', userId: 'u-fr-alias', ownerUserId: null, guestPlayerId: null, displayName: '佐藤', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 3, participantType: 'USER', userId: 'u-non-friend', ownerUserId: null, guestPlayerId: null, displayName: '佐藤', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 4, participantType: 'WITHDRAWN', userId: null, ownerUserId: null, guestPlayerId: null, displayName: '退会太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          ],
          halfGames: [],
          settledTransfers: [],
          publicShare: null,
        },
      ],
      guestClaims: [],
      pendingApprovalCount: 0,
    });

    const complexStore = new JanboStore({ storage: new MemoryStorage() });
    complexStore.importJson(complexJson, { confirmed: true });
    assert.equal(complexStore.selfPlayerId(), 'u-self');
    assert.equal(complexStore.players().getById('u-self').name(), '佐藤');
    assert.equal(complexStore.players().getById('u-fr-alias').name(), '別名フレンド');
    assert.equal(complexStore.players().getById('u-fr-collide').name(), '佐藤(2)');
    assert.equal(complexStore.players().getById('g-unlinked').name(), '佐藤(3)');
    assert.equal(complexStore.players().getById('u-non-friend').name(), '佐藤(4)');
    assert.equal(complexStore.players().getById('withdrawn_sess-mix_s4').name(), '退会太郎');
    assert.equal(complexStore.players().has('g-linked'), false, '引き継ぎ済み旧ゲストは players に含めない');
    assert.equal(complexStore.players().has('u-fr-pending'), false, '未成立フレンドは players に含めない');
  });
});

describe('単一HTMLビルド統合: GameFormat・QrCodeSvg・PendingMutationQueue・CloudSyncClient・SessionRoomConnection のバンドル整合検証', () => {
  it('SingleFileHtmlBuilder が GameFormat を依存順で含め、CloudSyncClient 直後・JanboApp 直前に SessionRoomConnection を配置した構文正常な単一HTMLを生成する', () => {
    const builder = new SingleFileHtmlBuilder(rootDir);
    const bundleScript = builder.buildBundleScript();
    const dateIdx = bundleScript.indexOf('// --- src/domain/GameDate.js ---');
    const formatIdx = bundleScript.indexOf('// --- src/domain/GameFormat.js ---');
    const ruleIdx = bundleScript.indexOf('// --- src/domain/ScoringRule.js ---');
    const cloudIdx = bundleScript.indexOf('// --- src/ui/CloudSyncClient.js ---');
    const roomIdx = bundleScript.indexOf('// --- src/ui/SessionRoomConnection.js ---');
    const appIdx = bundleScript.indexOf('// --- src/ui/JanboApp.js ---');
    assert.ok(dateIdx > 0);
    assert.ok(formatIdx > dateIdx);
    assert.ok(ruleIdx > formatIdx);
    assert.ok(bundleScript.includes('// --- src/ui/QrCodeSvg.js ---'));
    assert.ok(bundleScript.includes('// --- src/ui/PendingMutationQueue.js ---'));
    assert.ok(cloudIdx > 0);
    assert.ok(roomIdx > cloudIdx);
    assert.ok(appIdx > roomIdx);
    assert.match(bundleScript, /class GameFormat\b/);
    assert.match(bundleScript, /class SessionRoomConnection\b/);
    // バンドルが構文エラーなくパース可能であることを vm.Script で検証
    assert.doesNotThrow(() => new vm.Script(bundleScript));
    const html = builder.buildHtmlString();
    assert.ok(html.includes('<script id="janbo-app-bundle">'));
  });
});

describe('CloudSyncClient: 3人麻雀セット (THREE_PLAYER) API契約・initial-upload・bootstrap・メタデータ検証 (SCN-MJA-022)', () => {
  it('createRule / createSession / baseRule / UPDATE_SETTINGS が gameFormatType 必須・3人用ウマ [u1,u2,u3,null] を検証し、FREE_SOLO や欠落を即拒否する', async () => {
    const recorded = [];
    const fetchMock = async (url, init = {}) => {
      const path = new URL(url, 'https://api.example.test').pathname;
      const body = init.body ? JSON.parse(init.body) : null;
      recorded.push({ method: init.method ?? 'GET', path, body });
      if (path === '/api/v1/rules' && init.method === 'POST') {
        return createJsonResponse(201, {
          rule: {
            scoringRuleId: body.scoringRuleId,
            ruleName: body.name,
            gameFormatType: body.gameFormatType,
            isPreset: false,
            startScoreAmount: body.startPoints,
            returnScoreAmount: body.returnPoints,
            uma1stTenth: body.uma[0] * 10,
            uma2ndTenth: body.uma[1] * 10,
            uma3rdTenth: body.uma[2] * 10,
            uma4thTenth: body.uma[3] === null ? null : body.uma[3] * 10,
            roundingUnitAmount: body.roundingUnit,
            roundingMethodType: body.roundingMethod,
            tieRuleType: body.tieRule,
            tobiEnabled: body.tobiEnabled,
            tobiBonusTenth: body.tobiBonus * 10,
            hakoshita: body.hakoshita,
            yakitoriEnabled: body.yakitoriEnabled,
            yakitoriPenaltyTenth: body.yakitoriPenalty * 10,
            yakitoriModeType: body.yakitoriMode,
            displayOrder: 0,
            lockVersion: 1,
          },
        });
      }
      if (path.startsWith('/api/v1/rules/') && init.method === 'PATCH') {
        const rid = decodeURIComponent(path.slice('/api/v1/rules/'.length));
        return createJsonResponse(200, {
          rule: {
            scoringRuleId: rid,
            ruleName: body.name,
            gameFormatType: body.gameFormatType ?? 'THREE_PLAYER',
            isPreset: false,
            startScoreAmount: body.startPoints,
            returnScoreAmount: body.returnPoints,
            uma1stTenth: body.uma[0] * 10,
            uma2ndTenth: body.uma[1] * 10,
            uma3rdTenth: body.uma[2] * 10,
            uma4thTenth: body.uma[3] === null ? null : body.uma[3] * 10,
            roundingUnitAmount: body.roundingUnit,
            roundingMethodType: body.roundingMethod,
            tieRuleType: body.tieRule,
            tobiEnabled: body.tobiEnabled,
            tobiBonusTenth: body.tobiBonus * 10,
            hakoshita: body.hakoshita,
            yakitoriEnabled: body.yakitoriEnabled,
            yakitoriPenaltyTenth: body.yakitoriPenalty * 10,
            yakitoriModeType: body.yakitoriMode,
            displayOrder: 0,
            lockVersion: body.baseVersion + 1,
          },
        });
      }
      if (path === '/api/v1/sessions' && init.method === 'POST') {
        return createJsonResponse(201, {
          mutationId: body.mutationId,
          session: {
            gameSessionId: body.gameSessionId ?? 'sess-3p-1',
            gameDate: body.gameDate,
            gameFormatType: body.gameFormatType,
            venueName: null,
            memoText: body.memoText ?? '',
            inputModeType: body.inputModeType,
            scoringRuleId: body.scoringRuleId ?? null,
            appliedRule:
              body.inputModeType === 'raw'
                ? {
                    ruleName: '三麻定番 (0-20)',
                    startScoreAmount: 35000,
                    returnScoreAmount: 40000,
                    uma1stTenth: 200,
                    uma2ndTenth: 0,
                    uma3rdTenth: -200,
                    uma4thTenth: null,
                    roundingUnitAmount: 1000,
                    roundingMethodType: 'goshya',
                    tieRuleType: 'split',
                    tobiEnabled: true,
                    tobiBonusTenth: 100,
                    hakoshita: true,
                    yakitoriEnabled: false,
                    yakitoriPenaltyTenth: 0,
                    yakitoriModeType: 'top',
                  }
                : null,
            pointRateAmount: body.pointRateAmount,
            chipRateAmount: body.chipRateAmount,
            tableFeeSplitType: body.tableFeeSplitType ?? 'equal',
            shareScopeType: 'PRIVATE',
            sessionStatus: 'ACTIVE',
            createdUserId: 'u-self',
            lockVersion: 1,
            participants: [
              { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '山田', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
              { slotNo: 2, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-2', displayName: '佐藤', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
              { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-3', displayName: '鈴木', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            ],
            halfGames: [],
            settledTransfers: [],
            openInvites: [],
            publicShare: null,
          },
        });
      }
      if (path === '/api/v1/sessions/sess-3p-1/mutations' && init.method === 'POST') {
        return createJsonResponse(200, {
          mutationId: body.mutationId,
          commandType: body.commandType,
          lockVersion: 2,
          session: {
            gameSessionId: 'sess-3p-1',
            gameDate: body.payload.gameDate,
            gameFormatType: body.payload.gameFormatType,
            venueName: null,
            memoText: body.payload.memoText ?? '',
            inputModeType: body.payload.inputModeType,
            scoringRuleId: null,
            appliedRule: null,
            pointRateAmount: 50,
            chipRateAmount: 100,
            tableFeeSplitType: 'equal',
            shareScopeType: 'PRIVATE',
            sessionStatus: 'ACTIVE',
            createdUserId: 'u-self',
            lockVersion: 2,
            participants: [
              { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '山田', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
              { slotNo: 2, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-2', displayName: '佐藤', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
              { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-3', displayName: '鈴木', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            ],
            halfGames: [],
            settledTransfers: [],
            openInvites: [],
            publicShare: null,
          },
        });
      }
      throw new Error(`Unexpected request: ${init.method} ${path}`);
    };

    const client = new CloudSyncClient({
      apiBaseUrl: 'https://api.example.test',
      fetch: fetchMock,
      tokenStorage: new MemoryStorage(),
      location: { protocol: 'https:', origin: 'https://app.example.test' },
    });
    client.applyTokenOutcome({
      accessToken: 'at-3p',
      refreshToken: 'rt-3p',
      user: { userId: 'u-self', friendCode: 'AAA11111', displayName: '山田' },
    });

    // 1. gameFormatType 欠落・FREE_SOLO・ウマ要素数不一致・3人用 uma[3] 非null・4人用 uma[3] null は即拒否（通信しない）
    await assert.rejects(
      () => client.createRule({ name: '欠落', startPoints: 35000, returnPoints: 40000, uma: [20, 0, -20, null] }),
      /未定義の対局形式/
    );
    await assert.rejects(
      () => client.createRule({ name: '予約', gameFormatType: 'FREE_SOLO', startPoints: 35000, returnPoints: 40000, uma: [20, 0, -20, null] }),
      /未定義の対局形式/
    );
    await assert.rejects(
      () => client.createRule({ name: '要素不足', gameFormatType: 'THREE_PLAYER', startPoints: 35000, returnPoints: 40000, uma: [20, 0, -20] }),
      /4要素配列/
    );
    await assert.rejects(
      () => client.createRule({ name: '不正ウマ', gameFormatType: 'THREE_PLAYER', startPoints: 35000, returnPoints: 40000, uma: [20, 0, -20, 0] }),
      /null/
    );
    await assert.rejects(
      () => client.createRule({ name: '4人null拒否', gameFormatType: 'FOUR_PLAYER', startPoints: 25000, returnPoints: 30000, uma: [30, 10, -10, null] }),
      /ウマ4位は有限数値/
    );
    await assert.rejects(
      () => client.createSession({ gameDate: '2026-08-01', inputModeType: 'point', pointRateAmount: 50, chipRateAmount: 0, participants: [] }),
      /未定義の対局形式/
    );
    await assert.rejects(
      () => client.createSession({ gameDate: '2026-08-01', gameFormatType: 'THREE_PLAYER', inputModeType: 'raw', baseRule: { name: '欠落base', uma: [20, 0, -20, null] }, pointRateAmount: 50, chipRateAmount: 0, participants: [] }),
      /未定義の対局形式/
    );
    await assert.rejects(
      () => client.createSession({ gameDate: '2026-08-01', gameFormatType: 'FOUR_PLAYER', inputModeType: 'raw', baseRule: { name: '4人nullbase', gameFormatType: 'FOUR_PLAYER', uma: [30, 10, -10, null] }, pointRateAmount: 50, chipRateAmount: 0, participants: [] }),
      /ウマ4位は有限数値/
    );
    await assert.rejects(
      () => client.createSession({ gameDate: '2026-08-01', gameFormatType: 'THREE_PLAYER', inputModeType: 'raw', baseRule: { name: '3要素base', gameFormatType: 'THREE_PLAYER', uma: [20, 0, -20] }, pointRateAmount: 50, chipRateAmount: 0, participants: [] }),
      /4要素配列/
    );
    assert.equal(recorded.length, 0);

    // 2. THREE_PLAYER ルール作成・updateRule 正常更新＆異常拒否（FREE_SOLO / uma[3]!==null / 省略時 #rulesMeta 解決 / 3要素 / 4人用 uma[3]===null）
    const createdRule = await client.createRule({
      scoringRuleId: 'rule-3p-custom',
      name: '三麻カスタム',
      gameFormatType: 'THREE_PLAYER',
      startPoints: 35000,
      returnPoints: 40000,
      uma: [20, 0, -20, null],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'split',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });
    assert.equal(createdRule.rule.gameFormatType, 'THREE_PLAYER');
    assert.equal(createdRule.rule.uma4thTenth, null);
    assert.equal(client.ruleMeta('rule-3p-custom').gameFormatType, 'THREE_PLAYER');

    await assert.rejects(
      () =>
        client.updateRule('rule-3p-custom', {
          baseVersion: 1,
          name: '不正FREE_SOLO',
          gameFormatType: 'FREE_SOLO',
          uma: [20, 0, -20, null],
        }),
      /未定義の対局形式/
    );
    await assert.rejects(
      () =>
        client.updateRule('rule-3p-custom', {
          baseVersion: 1,
          name: '明示3人非null',
          gameFormatType: 'THREE_PLAYER',
          uma: [20, 0, -20, -10],
        }),
      /null/
    );
    await assert.rejects(
      () =>
        client.updateRule('rule-3p-custom', {
          baseVersion: 1,
          name: '省略時メタ解決3人非null',
          uma: [20, 0, -20, 0],
        }),
      /null/
    );
    await assert.rejects(
      () =>
        client.updateRule('rule-3p-custom', {
          baseVersion: 1,
          name: '3要素拒否',
          gameFormatType: 'THREE_PLAYER',
          uma: [20, 0, -20],
        }),
      /4要素配列/
    );
    await assert.rejects(
      () =>
        client.updateRule('rule-3p-custom', {
          baseVersion: 1,
          name: '4人null拒否',
          gameFormatType: 'FOUR_PLAYER',
          uma: [30, 10, -10, null],
        }),
      /ウマ4位は有限数値/
    );

    const updatedRule = await client.updateRule('rule-3p-custom', {
      baseVersion: 1,
      name: '三麻カスタム改',
      gameFormatType: 'THREE_PLAYER',
      startPoints: 35000,
      returnPoints: 40000,
      uma: [30, 0, -30, null],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'split',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });
    assert.equal(updatedRule.rule.lockVersion, 2);
    assert.equal(updatedRule.rule.uma4thTenth, null);
    assert.equal(client.ruleMeta('rule-3p-custom').lockVersion, 2);

    await client.createSession({
      gameSessionId: 'sess-3p-1',
      gameDate: '2026-08-01',
      gameFormatType: 'THREE_PLAYER',
      inputModeType: 'raw',
      scoringRuleId: 'rule-3p-custom',
      pointRateAmount: 50,
      chipRateAmount: 100,
      tableFeeSplitType: 'equal',
      participants: [
        { participantType: 'USER', userId: 'u-self' },
        { participantType: 'GUEST', guestPlayerId: 'g-2' },
        { participantType: 'GUEST', guestPlayerId: 'g-3' },
      ],
    });
    assert.equal(client.sessionMeta('sess-3p-1').gameFormatType, 'THREE_PLAYER');

    await client.mutateSession('sess-3p-1', {
      baseVersion: 1,
      commandType: 'UPDATE_SETTINGS',
      payload: {
        gameDate: '2026-08-02',
        gameFormatType: 'THREE_PLAYER',
        inputModeType: 'point',
        memoText: '三麻ポイント化',
        participants: [
          { participantType: 'USER', userId: 'u-self' },
          { participantType: 'GUEST', ownerUserId: 'u-self', guestPlayerId: 'g-2' },
          { participantType: 'GUEST', ownerUserId: 'u-self', guestPlayerId: 'g-3' },
        ],
      },
    });
    assert.equal(recorded[recorded.length - 1].body.payload.gameFormatType, 'THREE_PLAYER');
    assert.equal(client.sessionMeta('sess-3p-1').lockVersion, 2);

    // 3. initial-upload ペイロードにローカル形式キー gameFormat が含まれ、bootstrap → JanboStore 復元が THREE_PLAYER を整合変換する
    const localStore = new JanboStore({ storage: new MemoryStorage() });
    localStore.initializeEmpty({ confirmed: true });
    localStore.addPlayer({ id: 'p1', name: '山田' });
    localStore.addPlayer({ id: 'p2', name: '佐藤' });
    localStore.addPlayer({ id: 'p3', name: '鈴木' });
    localStore.setSelfPlayer('p1');
    localStore.createSession({
      id: 'sess-local-3p',
      date: '2026-08-03',
      gameFormat: 'THREE_PLAYER',
      ruleId: 'rule-sanma-0-20',
      playerIds: ['p1', 'p2', 'p3'],
      rate: 50,
      chipPrice: 100,
    });
    localStore.addHalfGame('sess-local-3p', {
      id: 'g-3p-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 45000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 25000 },
      ],
    });
    const upload = client.buildInitialUploadPayload(localStore, 'mut-upload-3p');
    assert.equal(upload.rules.length, 8);
    assert.equal(upload.rules.filter((r) => r.gameFormat === 'THREE_PLAYER').length, 3);
    assert.equal(upload.sessions[0].gameFormat, 'THREE_PLAYER');

    const bootstrap3p = {
      account: {
        user: { userId: 'u-self', friendCode: 'AAA11111', displayName: '山田', userStatus: 'ACTIVE', lockVersion: 1 },
        authProviders: [],
      },
      guests: [
        { guestPlayerId: 'g-2', playerName: '佐藤', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-3', playerName: '鈴木', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
      ],
      rules: [
        {
          scoringRuleId: 'rule-sanma-0-20',
          ruleName: '三麻定番 (0-20)',
          gameFormatType: 'THREE_PLAYER',
          isPreset: true,
          startScoreAmount: 35000,
          returnScoreAmount: 40000,
          uma1stTenth: 200,
          uma2ndTenth: 0,
          uma3rdTenth: -200,
          uma4thTenth: null,
          roundingUnitAmount: 1000,
          roundingMethodType: 'goshya',
          tieRuleType: 'split',
          tobiEnabled: true,
          tobiBonusTenth: 100,
          hakoshita: true,
          yakitoriEnabled: false,
          yakitoriPenaltyTenth: 0,
          yakitoriModeType: 'top',
          displayOrder: 0,
          lockVersion: 1,
        },
      ],
      sessions: [
        {
          gameSessionId: 'sess-bs-3p',
          gameDate: '2026-08-05',
          gameFormatType: 'THREE_PLAYER',
          venueName: null,
          memoText: '三麻共有',
          inputModeType: 'raw',
          scoringRuleId: 'rule-sanma-0-20',
          appliedRule: {
            ruleName: '三麻定番 (0-20)',
            startScoreAmount: 35000,
            returnScoreAmount: 40000,
            uma1stTenth: 200,
            uma2ndTenth: 0,
            uma3rdTenth: -200,
            uma4thTenth: null,
            roundingUnitAmount: 1000,
            roundingMethodType: 'goshya',
            tieRuleType: 'split',
            tobiEnabled: true,
            tobiBonusTenth: 100,
            hakoshita: true,
            yakitoriEnabled: false,
            yakitoriPenaltyTenth: 0,
            yakitoriModeType: 'top',
          },
          pointRateAmount: 50,
          chipRateAmount: 100,
          tableFeeSplitType: 'equal',
          shareScopeType: 'PRIVATE',
          sessionStatus: 'ACTIVE',
          createdUserId: 'u-self',
          lockVersion: 1,
          participants: [
            { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '山田', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 2, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-2', displayName: '佐藤', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-3', displayName: '鈴木', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          ],
          halfGames: [
            {
              halfGameId: 'hg-bs-3p-1',
              halfGameNo: 1,
              lockVersion: 1,
              entries: [
                { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 45000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 25000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
              ],
            },
          ],
          settledTransfers: [],
          openInvites: [],
          publicShare: null,
        },
      ],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };

    const restoredJson = client.buildLocalStoreJsonFromBootstrap(bootstrap3p);
    const restoredStore = new JanboStore({ storage: new MemoryStorage() });
    restoredStore.importJson(restoredJson, { confirmed: true });
    assert.equal(restoredStore.sessions().getById('sess-bs-3p').gameFormatCode(), 'THREE_PLAYER');
    assert.deepEqual(restoredStore.rules().getById('rule-sanma-0-20').toRecord().uma, [20, 0, -20, null]);

    // FREE_SOLO・3人用ルール uma4thTenth 非null・3人用凍結ルール appliedRule.uma4thTenth 非null は即エラー
    assert.throws(
      () =>
        client.buildLocalStoreJsonFromBootstrap({
          ...bootstrap3p,
          sessions: [{ ...bootstrap3p.sessions[0], gameFormatType: 'FREE_SOLO' }],
        }),
      /gameFormatType/
    );
    assert.throws(
      () =>
        client.buildLocalStoreJsonFromBootstrap({
          ...bootstrap3p,
          rules: [{ ...bootstrap3p.rules[0], uma4thTenth: 0 }],
        }),
      /null/
    );
    assert.throws(
      () =>
        client.buildLocalStoreJsonFromBootstrap({
          ...bootstrap3p,
          sessions: [
            {
              ...bootstrap3p.sessions[0],
              appliedRule: { ...bootstrap3p.sessions[0].appliedRule, uma4thTenth: -100 },
            },
          ],
        }),
      /3人用凍結ルール ウマ4位は null/
    );
  });
});
