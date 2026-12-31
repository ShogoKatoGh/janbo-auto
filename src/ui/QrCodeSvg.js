/**
 * ISO/IEC 18004 誤り訂正レベル M（Version 1〜10）の仕様テーブルである。
 * 各要素は version・総データコード語数・ブロック当たりの誤り訂正コード語数・Group1/Group2 ブロック構成・
 * アライメントパターン中心座標・余りビット数・Byte モード最大バイト数を保持する。
 * @type {ReadonlyArray<{
 *   version: number,
 *   moduleCount: number,
 *   totalDataCodewords: number,
 *   ecCodewordsPerBlock: number,
 *   group1Blocks: number,
 *   group1DataCodewords: number,
 *   group2Blocks: number,
 *   group2DataCodewords: number,
 *   countBits: number,
 *   maxByteLength: number,
 *   remainderBits: number,
 *   alignmentCoords: readonly number[]
 * }>}
 */
const QR_CODE_SVG_VERSION_SPECS = Object.freeze([
  Object.freeze({
    version: 1,
    moduleCount: 21,
    totalDataCodewords: 16,
    ecCodewordsPerBlock: 10,
    group1Blocks: 1,
    group1DataCodewords: 16,
    group2Blocks: 0,
    group2DataCodewords: 0,
    countBits: 8,
    maxByteLength: 14,
    remainderBits: 0,
    alignmentCoords: Object.freeze([]),
  }),
  Object.freeze({
    version: 2,
    moduleCount: 25,
    totalDataCodewords: 28,
    ecCodewordsPerBlock: 16,
    group1Blocks: 1,
    group1DataCodewords: 28,
    group2Blocks: 0,
    group2DataCodewords: 0,
    countBits: 8,
    maxByteLength: 26,
    remainderBits: 7,
    alignmentCoords: Object.freeze([6, 18]),
  }),
  Object.freeze({
    version: 3,
    moduleCount: 29,
    totalDataCodewords: 44,
    ecCodewordsPerBlock: 26,
    group1Blocks: 1,
    group1DataCodewords: 44,
    group2Blocks: 0,
    group2DataCodewords: 0,
    countBits: 8,
    maxByteLength: 42,
    remainderBits: 7,
    alignmentCoords: Object.freeze([6, 22]),
  }),
  Object.freeze({
    version: 4,
    moduleCount: 33,
    totalDataCodewords: 64,
    ecCodewordsPerBlock: 18,
    group1Blocks: 2,
    group1DataCodewords: 32,
    group2Blocks: 0,
    group2DataCodewords: 0,
    countBits: 8,
    maxByteLength: 62,
    remainderBits: 7,
    alignmentCoords: Object.freeze([6, 26]),
  }),
  Object.freeze({
    version: 5,
    moduleCount: 37,
    totalDataCodewords: 86,
    ecCodewordsPerBlock: 24,
    group1Blocks: 2,
    group1DataCodewords: 43,
    group2Blocks: 0,
    group2DataCodewords: 0,
    countBits: 8,
    maxByteLength: 84,
    remainderBits: 7,
    alignmentCoords: Object.freeze([6, 30]),
  }),
  Object.freeze({
    version: 6,
    moduleCount: 41,
    totalDataCodewords: 108,
    ecCodewordsPerBlock: 16,
    group1Blocks: 4,
    group1DataCodewords: 27,
    group2Blocks: 0,
    group2DataCodewords: 0,
    countBits: 8,
    maxByteLength: 106,
    remainderBits: 7,
    alignmentCoords: Object.freeze([6, 34]),
  }),
  Object.freeze({
    version: 7,
    moduleCount: 45,
    totalDataCodewords: 124,
    ecCodewordsPerBlock: 18,
    group1Blocks: 4,
    group1DataCodewords: 31,
    group2Blocks: 0,
    group2DataCodewords: 0,
    countBits: 8,
    maxByteLength: 122,
    remainderBits: 0,
    alignmentCoords: Object.freeze([6, 22, 38]),
  }),
  Object.freeze({
    version: 8,
    moduleCount: 49,
    totalDataCodewords: 154,
    ecCodewordsPerBlock: 22,
    group1Blocks: 2,
    group1DataCodewords: 38,
    group2Blocks: 2,
    group2DataCodewords: 39,
    countBits: 8,
    maxByteLength: 152,
    remainderBits: 0,
    alignmentCoords: Object.freeze([6, 24, 42]),
  }),
  Object.freeze({
    version: 9,
    moduleCount: 53,
    totalDataCodewords: 182,
    ecCodewordsPerBlock: 22,
    group1Blocks: 3,
    group1DataCodewords: 36,
    group2Blocks: 2,
    group2DataCodewords: 37,
    countBits: 8,
    maxByteLength: 180,
    remainderBits: 0,
    alignmentCoords: Object.freeze([6, 26, 46]),
  }),
  Object.freeze({
    version: 10,
    moduleCount: 57,
    totalDataCodewords: 216,
    ecCodewordsPerBlock: 26,
    group1Blocks: 4,
    group1DataCodewords: 43,
    group2Blocks: 1,
    group2DataCodewords: 44,
    countBits: 16,
    maxByteLength: 213,
    remainderBits: 0,
    alignmentCoords: Object.freeze([6, 28, 50]),
  }),
]);

/**
 * ISO/IEC 18004 準拠の Byte モード QR コード（誤り訂正レベル M、Version 1〜10 対応）を生成し、
 * 外部依存ゼロのインライン `<svg>` 文字列およびモジュール行列を保持する結果クラスである。
 * 8文字フレンドコードから 120文字超の対局招待・閲覧共有 URL（最大 213 UTF-8 バイト）まで収容し、
 * 空文字・非文字列・容量超過・不正オプションは暗黙補完せず明示エラーを送出する。
 */
export class QrCodeSvg {
  /** @type {string} */
  #text;
  /** @type {Uint8Array} */
  #utf8Bytes;
  /** @type {(typeof QR_CODE_SVG_VERSION_SPECS)[number]} */
  #spec;
  /** @type {number} */
  #quietZone;
  /** @type {string} */
  #darkColor;
  /** @type {string} */
  #lightColor;
  /** @type {string} */
  #ariaLabel;
  /** @type {number|null} */
  #pixelSize;
  /** @type {Uint8Array} */
  #gfExp;
  /** @type {Uint8Array} */
  #gfLog;
  /** @type {Uint8Array} */
  #matrix;
  /** @type {Uint8Array} */
  #isFunction;
  /** @type {number} */
  #maskPattern;

  /**
   * 符号化対象文字列と描画オプションを受け取り、ISO/IEC 18004 準拠の QR コードマトリクスを構築する。
   * 非文字列・空文字・Version 10 EC M 容量（213 UTF-8 バイト）超過・不正オプション時は即座に例外を送出する。
   * @param {string} text 符号化対象の非空文字列
   * @param {{
   *   quietZone?: number,
   *   darkColor?: string,
   *   lightColor?: string,
   *   ariaLabel?: string,
   *   size?: number|null
   * }} [options] SVG 描画オプション
   */
  constructor(text, options = {}) {
    if (typeof text !== 'string' || text.length === 0) {
      throw new Error('QRコードの符号化対象は1文字以上の文字列である必要があります。');
    }
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('QrCodeSvg のオプションはオブジェクトである必要があります。');
    }

    const {
      quietZone = 4,
      darkColor = '#111111',
      lightColor = '#ffffff',
      ariaLabel = 'QRコード',
      size = null,
    } = options;

    if (!Number.isSafeInteger(quietZone) || quietZone < 0 || quietZone > 16) {
      throw new Error(`quietZone は 0 以上 16 以下の整数である必要があります: ${String(quietZone)}`);
    }
    if (typeof darkColor !== 'string' || darkColor.trim().length === 0) {
      throw new Error('darkColor は非空文字列である必要があります。');
    }
    if (typeof lightColor !== 'string' || lightColor.trim().length === 0) {
      throw new Error('lightColor は非空文字列である必要があります。');
    }
    if (typeof ariaLabel !== 'string' || ariaLabel.trim().length === 0) {
      throw new Error('ariaLabel は非空文字列である必要があります。');
    }
    if (size !== null && (!Number.isSafeInteger(size) || size < 32 || size > 4096)) {
      throw new Error(`size は null または 32 以上 4096 以下の整数である必要があります: ${String(size)}`);
    }

    const utf8Bytes = new TextEncoder().encode(text);
    let selectedSpec = null;
    for (let i = 0; i < QR_CODE_SVG_VERSION_SPECS.length; i += 1) {
      if (utf8Bytes.length <= QR_CODE_SVG_VERSION_SPECS[i].maxByteLength) {
        selectedSpec = QR_CODE_SVG_VERSION_SPECS[i];
        break;
      }
    }
    if (selectedSpec === null) {
      const maxBytes = QR_CODE_SVG_VERSION_SPECS[QR_CODE_SVG_VERSION_SPECS.length - 1].maxByteLength;
      throw new Error(
        `QRコードのデータ容量上限（Version 10 / EC M: ${maxBytes} バイト）を超過しています: ${utf8Bytes.length} バイト`
      );
    }

    this.#text = text;
    this.#utf8Bytes = utf8Bytes;
    this.#spec = selectedSpec;
    this.#quietZone = quietZone;
    this.#darkColor = darkColor.trim();
    this.#lightColor = lightColor.trim();
    this.#ariaLabel = ariaLabel.trim();
    this.#pixelSize = size;

    // GF(256) 指数・対数テーブル（原始多項式 x^8 + x^4 + x^3 + x^2 + 1 = 0x11D）を構築する
    const gfExp = new Uint8Array(512);
    const gfLog = new Uint8Array(256);
    let val = 1;
    for (let i = 0; i < 255; i += 1) {
      gfExp[i] = val;
      gfLog[val] = i;
      val <<= 1;
      if (val & 0x100) {
        val ^= 0x11d;
      }
    }
    for (let i = 255; i < 512; i += 1) {
      gfExp[i] = gfExp[i - 255];
    }
    this.#gfExp = gfExp;
    this.#gfLog = gfLog;

    const totalCells = selectedSpec.moduleCount * selectedSpec.moduleCount;
    this.#matrix = new Uint8Array(totalCells);
    this.#isFunction = new Uint8Array(totalCells);
    this.#maskPattern = 0;

    this.buildSymbolMatrix();
  }

  /**
   * 符号化した元文字列を返す。
   * @returns {string} 符号化対象文字列
   */
  text() {
    return this.#text;
  }

  /**
   * 選択された QR コード Version（1〜10）を返す。
   * @returns {number} Version 番号
   */
  version() {
    return this.#spec.version;
  }

  /**
   * 誤り訂正レベル記号（固定で `'M'`）を返す。
   * @returns {'M'} 誤り訂正レベル
   */
  errorCorrectionLevel() {
    return 'M';
  }

  /**
   * 1辺のモジュール数（`21 + (version - 1) * 4`）を返す。
   * @returns {number} モジュール幅
   */
  moduleCount() {
    return this.#spec.moduleCount;
  }

  /**
   * 最小ペナルティにより採用されたマスクパターン番号（0〜7）を返す。
   * @returns {number} マスクパターン番号
   */
  maskPattern() {
    return this.#maskPattern;
  }

  /**
   * 指定座標 `(row, col)` のモジュールが暗（黒）であるかを返す。
   * 範囲外の座標が指定された場合は暗黙に `false` を返さず明示エラーを送出する。
   * @param {number} row 行インデックス（0 始まり）
   * @param {number} col 列インデックス（0 始まり）
   * @returns {boolean} 暗モジュールであれば `true`
   */
  isDark(row, col) {
    const n = this.#spec.moduleCount;
    if (!Number.isSafeInteger(row) || !Number.isSafeInteger(col) || row < 0 || row >= n || col < 0 || col >= n) {
      throw new Error(`QRモジュール座標が範囲外です: (${String(row)}, ${String(col)}) / size=${n}`);
    }
    return this.#matrix[row * n + col] === 1;
  }

  /**
   * 指定座標 `(row, col)` が機能パターン領域（データ配置対象外）であるかを返す。
   * @param {number} row 行インデックス（0 始まり）
   * @param {number} col 列インデックス（0 始まり）
   * @returns {boolean} 機能パターンであれば `true`
   */
  isFunctionModule(row, col) {
    const n = this.#spec.moduleCount;
    if (!Number.isSafeInteger(row) || !Number.isSafeInteger(col) || row < 0 || row >= n || col < 0 || col >= n) {
      throw new Error(`QRモジュール座標が範囲外です: (${String(row)}, ${String(col)}) / size=${n}`);
    }
    return this.#isFunction[row * n + col] === 1;
  }

  /**
   * GF(256) 上の乗算 `a * b` を本インスタンスの対数・指数テーブルから算出する。
   * @param {number} a 0〜255 の被乗数
   * @param {number} b 0〜255 の乗数
   * @returns {number} GF(256) 積（0〜255）
   */
  gfMultiply(a, b) {
    if (a === 0 || b === 0) {
      return 0;
    }
    return this.#gfExp[this.#gfLog[a] + this.#gfLog[b]];
  }

  /**
   * 指定データブロックに対する Reed-Solomon 誤り訂正コード語列（`ecCount` バイト）を算出する。
   * @param {Uint8Array} dataBlock ブロックのデータコード語列
   * @param {number} ecCount 誤り訂正コード語数
   * @returns {Uint8Array} 誤り訂正コード語列
   */
  computeReedSolomonEc(dataBlock, ecCount) {
    // 生成多項式 g(x) = Π_{i=0}^{ecCount-1} (x - α^i) の係数（最高次係数 1 を先頭）
    let generator = new Uint8Array([1]);
    for (let i = 0; i < ecCount; i += 1) {
      const next = new Uint8Array(generator.length + 1);
      const root = this.#gfExp[i];
      for (let j = 0; j < generator.length; j += 1) {
        next[j] ^= generator[j];
        next[j + 1] ^= this.gfMultiply(generator[j], root);
      }
      generator = next;
    }

    const remainder = new Uint8Array(ecCount);
    for (let i = 0; i < dataBlock.length; i += 1) {
      const factor = dataBlock[i] ^ remainder[0];
      for (let j = 0; j < ecCount - 1; j += 1) {
        remainder[j] = remainder[j + 1];
      }
      remainder[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j += 1) {
          remainder[j] ^= this.gfMultiply(generator[j + 1], factor);
        }
      }
    }
    return remainder;
  }

  /**
   * 自身の UTF-8 バイト列を Byte モード（0100）の総データコード語列へ符号化する。
   * 終端パターン・バイト境界パディング・パディングコード語（0xEC / 0x11）を ISO/IEC 18004 に従い付加する。
   * @returns {Uint8Array} 総データコード語列
   */
  encodeDataCodewords() {
    const spec = this.#spec;
    const totalBits = spec.totalDataCodewords * 8;
    const bits = [];

    // モード指示子: Byte mode = 0100
    bits.push(0, 1, 0, 0);

    // 文字数指示子（Version 1〜9 は 8bit、Version 10 は 16bit）
    const byteLen = this.#utf8Bytes.length;
    for (let shift = spec.countBits - 1; shift >= 0; shift -= 1) {
      bits.push((byteLen >>> shift) & 1);
    }

    // UTF-8 データバイト列
    for (let i = 0; i < byteLen; i += 1) {
      const b = this.#utf8Bytes[i];
      for (let shift = 7; shift >= 0; shift -= 1) {
        bits.push((b >>> shift) & 1);
      }
    }

    // 終端ビット（最大 4 bit）
    const terminatorLen = Math.min(4, totalBits - bits.length);
    for (let i = 0; i < terminatorLen; i += 1) {
      bits.push(0);
    }

    // バイト境界パディング
    while (bits.length % 8 !== 0) {
      bits.push(0);
    }

    const codewords = new Uint8Array(spec.totalDataCodewords);
    const filledBytes = bits.length / 8;
    for (let i = 0; i < filledBytes; i += 1) {
      let byteVal = 0;
      for (let bit = 0; bit < 8; bit += 1) {
        byteVal = (byteVal << 1) | bits[i * 8 + bit];
      }
      codewords[i] = byteVal;
    }

    const padBytes = [0xec, 0x11];
    for (let i = filledBytes; i < spec.totalDataCodewords; i += 1) {
      codewords[i] = padBytes[(i - filledBytes) % 2];
    }

    return codewords;
  }

  /**
   * 総データコード語列をブロック分割・Reed-Solomon 計算・インターリーブし、最終ビットストリームを生成する。
   * @returns {Uint8Array} 各要素 0 または 1 の最終配置ビット列
   */
  buildInterleavedBitStream() {
    const spec = this.#spec;
    const dataCodewords = this.encodeDataCodewords();

    /** @type {Array<Uint8Array>} */
    const dataBlocks = [];
    /** @type {Array<Uint8Array>} */
    const ecBlocks = [];
    let offset = 0;

    for (let b = 0; b < spec.group1Blocks; b += 1) {
      const block = dataCodewords.slice(offset, offset + spec.group1DataCodewords);
      offset += spec.group1DataCodewords;
      dataBlocks.push(block);
      ecBlocks.push(this.computeReedSolomonEc(block, spec.ecCodewordsPerBlock));
    }
    for (let b = 0; b < spec.group2Blocks; b += 1) {
      const block = dataCodewords.slice(offset, offset + spec.group2DataCodewords);
      offset += spec.group2DataCodewords;
      dataBlocks.push(block);
      ecBlocks.push(this.computeReedSolomonEc(block, spec.ecCodewordsPerBlock));
    }

    const maxDataLen = Math.max(spec.group1DataCodewords, spec.group2DataCodewords);
    const interleaved = [];
    for (let col = 0; col < maxDataLen; col += 1) {
      for (let b = 0; b < dataBlocks.length; b += 1) {
        if (col < dataBlocks[b].length) {
          interleaved.push(dataBlocks[b][col]);
        }
      }
    }
    for (let col = 0; col < spec.ecCodewordsPerBlock; col += 1) {
      for (let b = 0; b < ecBlocks.length; b += 1) {
        interleaved.push(ecBlocks[b][col]);
      }
    }

    const bitStream = new Uint8Array(interleaved.length * 8 + spec.remainderBits);
    let bitPos = 0;
    for (let i = 0; i < interleaved.length; i += 1) {
      const cw = interleaved[i];
      for (let shift = 7; shift >= 0; shift -= 1) {
        bitStream[bitPos] = (cw >>> shift) & 1;
        bitPos += 1;
      }
    }
    return bitStream;
  }

  /**
   * 機能パターン（ファインダ・セパレータ・タイミング・アライメント・暗モジュール・形式/バージョン情報領域）をマトリクスへ配置する。
   */
  placeFunctionPatterns() {
    const n = this.#spec.moduleCount;
    const setFunc = (row, col, dark) => {
      if (row < 0 || row >= n || col < 0 || col >= n) {
        return;
      }
      const idx = row * n + col;
      this.#matrix[idx] = dark ? 1 : 0;
      this.#isFunction[idx] = 1;
    };

    // ファインダパターン（7x7）＋ 周囲セパレータ（1モジュール）を3隅へ配置
    const finderOrigins = [
      [0, 0],
      [0, n - 7],
      [n - 7, 0],
    ];
    for (let f = 0; f < finderOrigins.length; f += 1) {
      const [baseR, baseC] = finderOrigins[f];
      for (let dr = -1; dr <= 7; dr += 1) {
        for (let dc = -1; dc <= 7; dc += 1) {
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(baseR + dr, baseC + dc, inOuter && (isBorder || isCenter));
        }
      }
    }

    // タイミングパターン（row 6 および col 6）
    for (let i = 8; i < n - 8; i += 1) {
      const dark = i % 2 === 0;
      setFunc(6, i, dark);
      setFunc(i, 6, dark);
    }

    // アライメントパターン（5x5）
    const coords = this.#spec.alignmentCoords;
    for (let i = 0; i < coords.length; i += 1) {
      for (let j = 0; j < coords.length; j += 1) {
        const cr = coords[i];
        const cc = coords[j];
        // 3隅のファインダ領域と重なる位置はスキップする
        if ((i === 0 && j === 0) || (i === 0 && j === coords.length - 1) || (i === coords.length - 1 && j === 0)) {
          continue;
        }
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunc(cr + dr, cc + dc, dist === 0 || dist === 2);
          }
        }
      }
    }

    // 固定暗モジュール（4 * version + 9, 8）
    setFunc(4 * this.#spec.version + 9, 8, true);

    // 形式情報領域（15ビット × 2箇所）を予約する（ビット値はマスク適用後に書き込む）
    for (let i = 0; i <= 8; i += 1) {
      if (i !== 6) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
      }
    }
    for (let i = 0; i < 7; i += 1) {
      setFunc(n - 1 - i, 8, false);
    }
    for (let i = 0; i < 8; i += 1) {
      setFunc(8, n - 8 + i, false);
    }

    // Version 7〜10 は Golay(18, 6) バージョン情報（18ビット × 2箇所）を書き込む
    if (this.#spec.version >= 7) {
      let rem = this.#spec.version << 12;
      for (let bit = 17; bit >= 12; bit -= 1) {
        if ((rem >>> bit) & 1) {
          rem ^= 0x1f25 << (bit - 12);
        }
      }
      const versionBits = (this.#spec.version << 12) | rem;
      for (let i = 0; i < 18; i += 1) {
        const dark = ((versionBits >>> i) & 1) === 1;
        const a = Math.floor(i / 3);
        const b = n - 11 + (i % 3);
        setFunc(a, b, dark);
        setFunc(b, a, dark);
      }
    }
  }

  /**
   * 形式情報ビット列（EC Level M = `00`、指定マスク番号 `0..7`、BCH(15,5) + 0x5412 XOR）を対象マトリクスへ書き込む。
   * @param {Uint8Array} targetMatrix 書き込み先マトリクス
   * @param {number} maskPattern マスクパターン番号（0〜7）
   */
  writeFormatInformation(targetMatrix, maskPattern) {
    const n = this.#spec.moduleCount;
    // EC Level M = 00（2bit）+ maskPattern（3bit）
    const data5 = maskPattern & 0x07;
    let rem = data5 << 10;
    for (let bit = 14; bit >= 10; bit -= 1) {
      if ((rem >>> bit) & 1) {
        rem ^= 0x537 << (bit - 10);
      }
    }
    const formatBits = ((data5 << 10) | rem) ^ 0x5412;

    const bitAt = (index) => ((formatBits >>> index) & 1);

    // 1箇所目（左上ファインダ周囲: bit 14 -> 0）
    const copy1Coords = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
      [8, 7], [8, 8], [7, 8],
      [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    for (let i = 0; i < 15; i += 1) {
      const [r, c] = copy1Coords[i];
      targetMatrix[r * n + c] = bitAt(14 - i);
    }

    // 2箇所目（左下・右上ファインダ周囲: bit 14 -> 0）
    for (let i = 0; i < 7; i += 1) {
      targetMatrix[(n - 1 - i) * n + 8] = bitAt(14 - i);
    }
    for (let i = 0; i < 8; i += 1) {
      targetMatrix[8 * n + (n - 8 + i)] = bitAt(7 - i);
    }
  }

  /**
   * マスクパターン番号 `maskPattern`（0〜7）に対して座標 `(row, col)` が反転対象であるかを判定する。
   * 座標が本 QR シンボルのモジュール範囲外の場合は明示エラーを送出する。
   * @param {number} maskPattern マスクパターン番号（0〜7）
   * @param {number} row 行インデックス
   * @param {number} col 列インデックス
   * @returns {boolean} 反転対象であれば `true`
   */
  shouldMaskModule(maskPattern, row, col) {
    const n = this.#spec.moduleCount;
    if (!Number.isSafeInteger(row) || !Number.isSafeInteger(col) || row < 0 || row >= n || col < 0 || col >= n) {
      throw new Error(`QRモジュール座標が範囲外です: (${String(row)}, ${String(col)}) / size=${n}`);
    }
    switch (maskPattern) {
      case 0:
        return (row + col) % 2 === 0;
      case 1:
        return row % 2 === 0;
      case 2:
        return col % 3 === 0;
      case 3:
        return (row + col) % 3 === 0;
      case 4:
        return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
      case 5:
        return ((row * col) % 2) + ((row * col) % 3) === 0;
      case 6:
        return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
      case 7:
        return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
      default:
        throw new Error(`未定義の QR マスクパターンです: ${String(maskPattern)}`);
    }
  }

  /**
   * ISO/IEC 18004 の 4 条件（N1: 同色連続、N2: 2x2 同色ブロック、N3: ファインダ類似列、N4: 暗モジュール比率）による
   * マスク評価ペナルティ合計スコアを算出する。
   * @param {Uint8Array} candidateMatrix 評価対象マトリクス
   * @returns {number} ペナルティスコア合計（小さいほど良好）
   */
  evaluateMaskPenalty(candidateMatrix) {
    const n = this.#spec.moduleCount;
    let penalty = 0;

    // N1: 行・列ごとの同色 5 連続以上（3 + (len - 5)）
    for (let r = 0; r < n; r += 1) {
      let runColor = candidateMatrix[r * n];
      let runLen = 1;
      for (let c = 1; c < n; c += 1) {
        const cur = candidateMatrix[r * n + c];
        if (cur === runColor) {
          runLen += 1;
        } else {
          if (runLen >= 5) {
            penalty += 3 + (runLen - 5);
          }
          runColor = cur;
          runLen = 1;
        }
      }
      if (runLen >= 5) {
        penalty += 3 + (runLen - 5);
      }
    }
    for (let c = 0; c < n; c += 1) {
      let runColor = candidateMatrix[c];
      let runLen = 1;
      for (let r = 1; r < n; r += 1) {
        const cur = candidateMatrix[r * n + c];
        if (cur === runColor) {
          runLen += 1;
        } else {
          if (runLen >= 5) {
            penalty += 3 + (runLen - 5);
          }
          runColor = cur;
          runLen = 1;
        }
      }
      if (runLen >= 5) {
        penalty += 3 + (runLen - 5);
      }
    }

    // N2: 2x2 同色ブロック（各 +3）
    for (let r = 0; r < n - 1; r += 1) {
      for (let c = 0; c < n - 1; c += 1) {
        const v = candidateMatrix[r * n + c];
        if (
          v === candidateMatrix[r * n + c + 1] &&
          v === candidateMatrix[(r + 1) * n + c] &&
          v === candidateMatrix[(r + 1) * n + c + 1]
        ) {
          penalty += 3;
        }
      }
    }

    // N3: 1:1:3:1:1 + 4白 パターン（10111010000 または 00001011101、各 +40）
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c <= n - 11; c += 1) {
        let match1 = true;
        let match2 = true;
        for (let k = 0; k < 11; k += 1) {
          const val = candidateMatrix[r * n + c + k];
          if (val !== p1[k]) match1 = false;
          if (val !== p2[k]) match2 = false;
        }
        if (match1) penalty += 40;
        if (match2) penalty += 40;
      }
    }
    for (let c = 0; c < n; c += 1) {
      for (let r = 0; r <= n - 11; r += 1) {
        let match1 = true;
        let match2 = true;
        for (let k = 0; k < 11; k += 1) {
          const val = candidateMatrix[(r + k) * n + c];
          if (val !== p1[k]) match1 = false;
          if (val !== p2[k]) match2 = false;
        }
        if (match1) penalty += 40;
        if (match2) penalty += 40;
      }
    }

    // N4: 暗モジュール比率と 50% の乖離（5% 刻み × 10）
    let darkCount = 0;
    const total = n * n;
    for (let i = 0; i < total; i += 1) {
      darkCount += candidateMatrix[i];
    }
    const percentDiff = Math.abs(darkCount * 100 - total * 50);
    penalty += Math.floor(percentDiff / (total * 5)) * 10;

    return penalty;
  }

  /**
   * 機能パターン配置・データビットジグザグ配置・8種マスク評価を実行し、最終 QR コードマトリクスを確定する。
   */
  buildSymbolMatrix() {
    this.placeFunctionPatterns();
    const bitStream = this.buildInterleavedBitStream();
    const n = this.#spec.moduleCount;

    // 右下から 2 列ずつジグザグ配置する（col === 6 はタイミング列のためスキップ）
    let bitIndex = 0;
    let upward = true;
    for (let rightCol = n - 1; rightCol >= 1; rightCol -= 2) {
      if (rightCol === 6) {
        rightCol = 5;
      }
      for (let step = 0; step < n; step += 1) {
        const row = upward ? n - 1 - step : step;
        for (let dc = 0; dc < 2; dc += 1) {
          const col = rightCol - dc;
          const idx = row * n + col;
          if (this.#isFunction[idx] === 1) {
            continue;
          }
          this.#matrix[idx] = bitIndex < bitStream.length ? bitStream[bitIndex] : 0;
          bitIndex += 1;
        }
      }
      upward = !upward;
    }

    if (bitIndex !== bitStream.length) {
      throw new Error(
        `QRコードのデータビット配置数が仕様と一致しません: placed=${bitIndex}, expected=${bitStream.length}`
      );
    }

    // マスクパターン 0〜7 の中から最小ペナルティの候補を選択する
    let bestMask = 0;
    let bestPenalty = Number.POSITIVE_INFINITY;
    let bestMatrix = null;

    for (let mask = 0; mask < 8; mask += 1) {
      const candidate = new Uint8Array(this.#matrix);
      for (let r = 0; r < n; r += 1) {
        for (let c = 0; c < n; c += 1) {
          const idx = r * n + c;
          if (this.#isFunction[idx] === 0 && this.shouldMaskModule(mask, r, c)) {
            candidate[idx] ^= 1;
          }
        }
      }
      this.writeFormatInformation(candidate, mask);
      const penalty = this.evaluateMaskPenalty(candidate);
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestMask = mask;
        bestMatrix = candidate;
      }
    }

    this.#matrix = bestMatrix;
    this.#maskPattern = bestMask;
  }

  /**
   * クワイエットゾーン付きの鮮明な `<svg>` 文字列を生成して返す。
   * 全暗モジュールを単一 `<path>`（横連続ラン結合）へ集約し、軽量かつ高精細に描画する。
   * @returns {string} `<svg ...>...</svg>` 文字列
   */
  toSvgString() {
    const n = this.#spec.moduleCount;
    const q = this.#quietZone;
    const totalDim = n + q * 2;
    const segments = [];

    for (let r = 0; r < n; r += 1) {
      let c = 0;
      while (c < n) {
        if (this.#matrix[r * n + c] === 1) {
          const start = c;
          while (c < n && this.#matrix[r * n + c] === 1) {
            c += 1;
          }
          const runLen = c - start;
          segments.push(`M${start + q},${r + q}h${runLen}v1h-${runLen}z`);
        } else {
          c += 1;
        }
      }
    }

    const escapeAttr = (rawText) =>
      String(rawText)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const sizeAttrs =
      this.#pixelSize !== null
        ? ` width="${this.#pixelSize}" height="${this.#pixelSize}"`
        : '';
    const escapedLabel = escapeAttr(this.#ariaLabel);
    const escapedLight = escapeAttr(this.#lightColor);
    const escapedDark = escapeAttr(this.#darkColor);

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalDim} ${totalDim}"${sizeAttrs}` +
      ` role="img" aria-label="${escapedLabel}" shape-rendering="crispEdges"` +
      ` data-qr-version="${this.#spec.version}" data-qr-modules="${n}">` +
      `<rect width="${totalDim}" height="${totalDim}" fill="${escapedLight}"/>` +
      `<path d="${segments.join('')}" fill="${escapedDark}"/>` +
      `</svg>`
    );
  }
}
