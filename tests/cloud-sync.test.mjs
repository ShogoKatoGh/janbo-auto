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
    openInvites: [],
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

describe('CloudSyncClient: Phase 2 全28 API契約・メタデータ・スロット解決・ローカル反映・401/file:検証', () => {
  it('台帳(8)・対局(4)・フレンド(7)・引き継ぎ(5)・招待(4)の全28 APIが Worker 契約と一致しメタデータを整合更新する', async () => {
    const requests = [];
    const sampleSession = buildSampleCloudSession();
    const claimedSession = buildSampleCloudSession({
      lockVersion: 6,
      shareScopeType: 'SHARED',
      participants: [
        ...sampleSession.participants.slice(0, 2),
        {
          slotNo: 3,
          participantType: 'USER',
          userId: 'u-invited',
          ownerUserId: null,
          guestPlayerId: null,
          displayName: '招待受取人',
          chipDeltaCount: 0,
          tableFeePaidAmount: 0,
          manualTableFeeAmount: 0,
        },
        sampleSession.participants[3],
      ],
    });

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
          revokedInviteCount: 0,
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

      // 対局招待
      if (init.method === 'POST' && url === '/api/v1/sessions/sess-100/invites') {
        return createJsonResponse(201, {
          invite: {
            gameSessionId: 'sess-100',
            slotNo: body.slotNo,
            issuedUserId: 'u-self',
            inviteStatus: 'OPEN',
            expiresDatetime: '2026-07-06T10:00:00.000Z',
            lockVersion: 1,
            inviteToken: 'tok-abc-123',
            inviteUrl: 'https://janbo.example.com/invite/tok-abc-123',
            guestDisplayName: '自ゲスト鈴木',
          },
        });
      }
      if (init.method === 'DELETE' && url === '/api/v1/sessions/sess-100/invites/3') {
        return createJsonResponse(200, {
          revoked: true,
          gameSessionId: 'sess-100',
          slotNo: 3,
          inviteStatus: 'REVOKED',
          lockVersion: 2,
        });
      }
      if (init.method === 'GET' && url === '/api/v1/invites/tok-abc-123/claim') {
        return createJsonResponse(200, {
          invite: {
            gameSessionId: 'sess-100',
            gameDate: '2026-07-05',
            slotNo: 3,
            guestDisplayName: '自ゲスト鈴木',
            guestOwnerUserId: 'u-self',
            guestPlayerId: 'g-own-1',
            issuedUser: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分太郎' },
            inviteStatus: 'OPEN',
            expiresDatetime: '2026-07-06T10:00:00.000Z',
            lockVersion: 1,
            alreadyParticipating: false,
            friendStatus: 'NONE',
            unclaimedPastSessionCount: 3,
          },
        });
      }
      if (init.method === 'POST' && url === '/api/v1/invites/tok-abc-123/claim') {
        return createJsonResponse(200, {
          mutationId: body.mutationId,
          claimedSlotNo: 3,
          inviteStatus: 'CLAIMED',
          claimedDatetime: '2026-07-05T11:00:00.000Z',
          session: claimedSession,
          issuedUser: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分太郎' },
          friendStatus: 'NONE',
          unclaimedPastSessionCount: 3,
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

    // 4. 対局招待 発行・取消・確認・受取
    const issued = await client.issueSessionInvite('sess-100', 3);
    assert.equal(issued.invite.inviteToken, 'tok-abc-123');
    assert.equal(client.sessionMeta('sess-100').openInvites.length, 1);
    await client.revokeSessionInvite('sess-100', 3, 1);
    assert.equal(client.sessionMeta('sess-100').openInvites.length, 0);
    const preview = await client.previewSessionInvite('tok-abc-123');
    assert.equal(preview.invite.unclaimedPastSessionCount, 3);
    const claimed = await client.claimSessionInvite('tok-abc-123');
    assert.equal(claimed.claimedSlotNo, 3);
    assert.equal(client.resolveLocalPlayerIdForSlot('sess-100', 3), 'u-invited');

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
    assert.ok(requests.length >= 28);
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
    await assert.rejects(() => fileClient.issueSessionInvite('s1', 2), /file: 環境ではオフライン専用/);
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

describe('単一HTMLビルド統合: QrCodeSvg・PendingMutationQueue・CloudSyncClient のバンドル整合検証', () => {
  it('SingleFileHtmlBuilder が QrCodeSvg と PendingMutationQueue を含めて構文正常な単一HTMLを生成する', () => {
    const builder = new SingleFileHtmlBuilder(rootDir);
    const bundleScript = builder.buildBundleScript();
    assert.ok(bundleScript.includes('// --- src/ui/QrCodeSvg.js ---'));
    assert.ok(bundleScript.includes('// --- src/ui/PendingMutationQueue.js ---'));
    assert.ok(bundleScript.includes('// --- src/ui/CloudSyncClient.js ---'));
    // バンドルが構文エラーなくパース可能であることを vm.Script で検証
    assert.doesNotThrow(() => new vm.Script(bundleScript));
    const html = builder.buildHtmlString();
    assert.ok(html.includes('<script id="janbo-app-bundle">'));
  });
});
