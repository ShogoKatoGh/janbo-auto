import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

/**
 * 外部画像ライブラリを使わず `node:zlib` のみで正本 `icon.png`（`1024x1024` 非透過24-bit RGB PNG）から
 * iOSアセットPNG（`colorType === 2`）を生成・検証するジェネレータである。
 * App Store審査要件を満たす `1024x1024` アプリアイコンおよび `2732x2732` スプラッシュ画像3枚を決定論的に出力する。
 */
export class IosAssetGenerator {
  /** @type {string} */
  #rootDir;
  /** @type {Uint32Array} */
  #crcTable;
  /** @type {Buffer} */
  #pngSignature;

  /**
   * プロジェクトルートディレクトリを設定し、PNGチャンク用のCRC32テーブルを初期化してジェネレータを生成する。
   * @param {string} rootDir プロジェクトルート絶対パス
   */
  constructor(rootDir) {
    if (typeof rootDir !== 'string' || rootDir.trim().length === 0) {
      throw new Error('プロジェクトルートパスは非空文字列である必要がある');
    }
    this.#rootDir = resolve(rootDir);
    this.#pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    this.#crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      this.#crcTable[n] = c >>> 0;
    }
  }

  /**
   * 指定バイト列のPNG規格CRC32チェックサムを算出する。
   * `IHDR`・`IDAT`・`IEND` チャンクの生成時およびバイナリ検証時の双方で用いる。
   * @param {Buffer} buffer チェックサム算出対象バッファ
   * @returns {number} 符号なし32ビットCRC値
   */
  computeCrc32(buffer) {
    let crc = 0xffffffff;
    for (let i = 0; i < buffer.length; i += 1) {
      crc = this.#crcTable[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /**
   * `#rrggbb` 形式の16進カラーコードを24-bit RGBタプルへ変換する。
   * 未定義または不正なカラー表記は例外を送出して停止する。
   * @param {string} hex 16進カラー文字列
   * @returns {[number, number, number]} `[r, g, b]`（各 `0`〜`255`）
   */
  parseHexColor(hex) {
    const trimmed = String(hex ?? '').trim();
    const match = trimmed.match(/^#([0-9a-fA-F]{6})$/);
    if (!match) {
      throw new Error(`未対応のカラー形式である: ${trimmed}`);
    }
    const num = Number.parseInt(match[1], 16);
    return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
  }

  /**
   * 指定寸法の24-bit RGBピクセルバッファを単一背景色で初期化する。
   * 1行分のパターンを高速コピーして透過チャンネルを含まない3バイト/ピクセル配列を構築する。
   * @param {number} width 画像幅（px）
   * @param {number} height 画像高さ（px）
   * @param {[number, number, number]} rgb 背景RGB値
   * @returns {Buffer} `width * height * 3` バイトのRGBバッファ
   */
  createSolidRgbCanvas(width, height, rgb) {
    const stride = width * 3;
    const canvas = Buffer.allocUnsafe(stride * height);
    const row = Buffer.allocUnsafe(stride);
    const [r, g, b] = rgb;
    for (let x = 0; x < stride; x += 3) {
      row[x] = r;
      row[x + 1] = g;
      row[x + 2] = b;
    }
    for (let y = 0; y < height; y += 1) {
      row.copy(canvas, y * stride);
    }
    return canvas;
  }

  /**
   * PNGのPaeth予測子を計算する（フィルタ種別4の逆変換用）。
   * @param {number} a 左隣接バイト
   * @param {number} b 上隣接バイト
   * @param {number} c 左上隣接バイト
   * @returns {number} 予測値
   */
  paethPredictor(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  }

  /**
   * 検証済み24-bit RGB PNGバッファからフィルタ解除済みの連続RGBピクセル配列（`width * height * 3` バイト）を展開する。
   * @param {Buffer} pngBuffer 検査対象の非透過24-bit RGB PNGバッファ
   * @returns {{ width: number, height: number, rgbPixels: Buffer }} 展開済みRGBデータ
   */
  decodeRgb24Png(pngBuffer) {
    const meta = this.inspectPng(pngBuffer);
    let offset = 8;
    const idatParts = [];
    while (offset < pngBuffer.length) {
      const length = pngBuffer.readUInt32BE(offset);
      const type = pngBuffer.subarray(offset + 4, offset + 8).toString('ascii');
      if (type === 'IDAT') {
        idatParts.push(pngBuffer.subarray(offset + 8, offset + 8 + length));
      } else if (type === 'IEND') {
        break;
      }
      offset += 12 + length;
    }

    const decompressed = inflateSync(Buffer.concat(idatParts));
    const rowBytes = meta.width * 3;
    const scanlineStride = 1 + rowBytes;
    const rgbPixels = Buffer.allocUnsafe(rowBytes * meta.height);
    const bpp = 3;

    for (let y = 0; y < meta.height; y += 1) {
      const srcRow = y * scanlineStride;
      const dstRow = y * rowBytes;
      const prevRow = (y - 1) * rowBytes;
      const filterType = decompressed[srcRow];

      for (let i = 0; i < rowBytes; i += 1) {
        const raw = decompressed[srcRow + 1 + i];
        const a = i >= bpp ? rgbPixels[dstRow + i - bpp] : 0;
        const b = y > 0 ? rgbPixels[prevRow + i] : 0;
        const c = y > 0 && i >= bpp ? rgbPixels[prevRow + i - bpp] : 0;
        let recon;
        if (filterType === 0) {
          recon = raw;
        } else if (filterType === 1) {
          recon = (raw + a) & 0xff;
        } else if (filterType === 2) {
          recon = (raw + b) & 0xff;
        } else if (filterType === 3) {
          recon = (raw + ((a + b) >>> 1)) & 0xff;
        } else if (filterType === 4) {
          recon = (raw + this.paethPredictor(a, b, c)) & 0xff;
        } else {
          throw new Error(`未対応のPNGスキャンラインフィルタ種別である: ${filterType}`);
        }
        rgbPixels[dstRow + i] = recon;
      }
    }

    return {
      width: meta.width,
      height: meta.height,
      rgbPixels,
    };
  }

  /**
   * 正本 `icon.png` を読み込み、非透過24-bit RGB・`1024x1024` であることを検証のうえRGBピクセル配列を返す。
   * ファイル不在や規格・寸法違反がある場合は暗黙補完せず例外を送出する。
   * @returns {{ width: number, height: number, rgbPixels: Buffer }} 検証済みの正本アイコンRGBデータ
   */
  loadSourceIconRgb() {
    const iconPath = resolve(this.#rootDir, 'icon.png');
    if (!existsSync(iconPath)) {
      throw new Error(`正本アイコンファイルが存在しない: ${iconPath}`);
    }
    const decoded = this.decodeRgb24Png(readFileSync(iconPath));
    if (decoded.width !== 1024 || decoded.height !== 1024) {
      throw new Error(
        `正本 icon.png の寸法は 1024x1024 である必要がある: ${decoded.width}x${decoded.height}`
      );
    }
    return decoded;
  }

  /**
   * 指定座標 `(sx, sy)` が角丸矩形の内側に含まれるかを厳密判定する。
   * @param {number} sx X座標（emblemローカルpx）
   * @param {number} sy Y座標（emblemローカルpx）
   * @param {number} size 正方形サイズ（px）
   * @param {number} radius 角丸半径（px）
   * @returns {boolean} 角丸矩形の内側であれば `true`
   */
  isInsideRoundedSquare(sx, sy, size, radius) {
    if (sx < 0 || sx > size || sy < 0 || sy > size) return false;
    const half = size / 2;
    const r = Math.min(radius, half);
    const qx = Math.abs(sx - half) - (half - r);
    const qy = Math.abs(sy - half) - (half - r);
    if (qx <= 0 || qy <= 0) return true;
    return qx * qx + qy * qy <= r * r;
  }

  /**
   * `1024x1024` のRGBアイコンを `512x512` へ2×2エリア平均縮小し、角丸マスクの4×4スーパーサンプリングでキャンバス中央へ合成する。
   * @param {Buffer} canvas 描画先RGBバッファ
   * @param {number} canvasWidth キャンバス幅（px）
   * @param {Buffer} srcRgb `1024x1024` 正本アイコンRGBバッファ
   * @param {{ offsetX: number, offsetY: number, emblemSize: number, cornerRadius: number, baseColor: [number, number, number] }} options 合成設定
   */
  compositeRoundedEmblem(canvas, canvasWidth, srcRgb, options) {
    const { offsetX, offsetY, emblemSize, cornerRadius, baseColor } = options;
    const [bgR, bgG, bgB] = baseColor;
    const srcSize = 1024;
    const scale = srcSize / emblemSize;
    const grid = 4;
    const invSamples = 1 / (grid * grid);

    for (let dy = 0; dy < emblemSize; dy += 1) {
      const sy0 = Math.floor(dy * scale);
      const sy1 = Math.min(srcSize - 1, sy0 + 1);
      const dstRowOffset = (offsetY + dy) * canvasWidth * 3;

      for (let dx = 0; dx < emblemSize; dx += 1) {
        const sx0 = Math.floor(dx * scale);
        const sx1 = Math.min(srcSize - 1, sx0 + 1);

        // 2x2 エリア平均で縮小色を取得
        const p00 = (sy0 * srcSize + sx0) * 3;
        const p10 = (sy0 * srcSize + sx1) * 3;
        const p01 = (sy1 * srcSize + sx0) * 3;
        const p11 = (sy1 * srcSize + sx1) * 3;
        const fgR = (srcRgb[p00] + srcRgb[p10] + srcRgb[p01] + srcRgb[p11]) * 0.25;
        const fgG = (srcRgb[p00 + 1] + srcRgb[p10 + 1] + srcRgb[p01 + 1] + srcRgb[p11 + 1]) * 0.25;
        const fgB = (srcRgb[p00 + 2] + srcRgb[p10 + 2] + srcRgb[p01 + 2] + srcRgb[p11 + 2]) * 0.25;

        // 4x4 スーパーサンプリングで角丸エッジのカバレッジを算出
        let covered = 0;
        for (let gy = 0; gy < grid; gy += 1) {
          const sampleY = dy + (gy + 0.5) / grid;
          for (let gx = 0; gx < grid; gx += 1) {
            const sampleX = dx + (gx + 0.5) / grid;
            if (this.isInsideRoundedSquare(sampleX, sampleY, emblemSize, cornerRadius)) {
              covered += 1;
            }
          }
        }
        const alpha = covered * invSamples;
        const dstIdx = dstRowOffset + (offsetX + dx) * 3;
        canvas[dstIdx] = Math.round(fgR * alpha + bgR * (1 - alpha));
        canvas[dstIdx + 1] = Math.round(fgG * alpha + bgG * (1 - alpha));
        canvas[dstIdx + 2] = Math.round(fgB * alpha + bgB * (1 - alpha));
      }
    }
  }

  /**
   * 単一のPNGチャンク（長さ4B + 種別4B + データ + CRC32 4B）を構築する。
   * @param {string} chunkType 4文字のASCIIチャンク名
   * @param {Buffer} data チャンクデータ本体
   * @returns {Buffer} 完成したPNGチャンクバッファ
   */
  createPngChunk(chunkType, data) {
    const typeBuf = Buffer.from(chunkType, 'ascii');
    if (typeBuf.length !== 4) {
      throw new Error(`PNGチャンク種別は4バイトASCIIである必要がある: ${chunkType}`);
    }
    const chunk = Buffer.allocUnsafe(12 + data.length);
    chunk.writeUInt32BE(data.length, 0);
    typeBuf.copy(chunk, 4);
    data.copy(chunk, 8);
    const crc = this.computeCrc32(chunk.subarray(4, 8 + data.length));
    chunk.writeUInt32BE(crc, 8 + data.length);
    return chunk;
  }

  /**
   * 24-bit RGBピクセル配列を非透過PNG（`bitDepth = 8`, `colorType = 2`, フィルタ種別 `0`）へエンコードする。
   * `tRNS` やアルファチャンネルを一切含めず、`node:zlib` の `deflateSync` のみで圧縮する。
   * @param {number} width 画像幅（px）
   * @param {number} height 画像高さ（px）
   * @param {Buffer} rgbPixels `width * height * 3` バイトのRGB配列
   * @returns {Buffer} PNGバイナリバッファ
   */
  encodeRgb24Png(width, height, rgbPixels) {
    const rowBytes = width * 3;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw new Error(`PNG寸法が不正である: ${String(width)}x${String(height)}`);
    }
    if (rgbPixels.length !== rowBytes * height) {
      throw new Error(`RGBピクセル配列長が寸法と一致しない: actual=${rgbPixels.length}`);
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bitDepth = 8
    ihdr[9] = 2; // colorType = 2 (Truecolor RGB, non-transparent)
    ihdr[10] = 0; // compression = deflate
    ihdr[11] = 0; // filter = adaptive
    ihdr[12] = 0; // interlace = none

    const scanlineStride = 1 + rowBytes;
    const rawScanlines = Buffer.allocUnsafe(scanlineStride * height);
    for (let y = 0; y < height; y += 1) {
      const dstOffset = y * scanlineStride;
      rawScanlines[dstOffset] = 0; // filter type None
      rgbPixels.copy(rawScanlines, dstOffset + 1, y * rowBytes, (y + 1) * rowBytes);
    }

    const compressed = deflateSync(rawScanlines, { level: 6 });
    return Buffer.concat([
      this.#pngSignature,
      this.createPngChunk('IHDR', ihdr),
      this.createPngChunk('IDAT', compressed),
      this.createPngChunk('IEND', Buffer.alloc(0)),
    ]);
  }

  /**
   * PNGバイナリバッファの署名・チャンクCRC32・寸法・非透過24-bit RGB仕様（`colorType === 2`, `tRNS` 不在）・展開データ長を厳密に検査する。
   * 1箇所でも規格違反や透過チャンク混入があれば例外を送出して停止する。
   * @param {Buffer} pngBuffer 検査対象のPNGバッファ
   * @returns {{
   *   width: number,
   *   height: number,
   *   bitDepth: number,
   *   colorType: number,
   *   hasAlpha: boolean,
   *   chunkTypes: string[],
   *   rawByteLength: number
   * }} 検査済みPNGメタデータ
   */
  inspectPng(pngBuffer) {
    if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length < 33) {
      throw new Error('PNGバイナリが短すぎるかBufferではない');
    }
    if (!pngBuffer.subarray(0, 8).equals(this.#pngSignature)) {
      throw new Error('PNGファイル署名が不正である');
    }

    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = -1;
    let sawIhdr = false;
    let sawIend = false;
    const chunkTypes = [];
    const idatParts = [];

    while (offset < pngBuffer.length) {
      if (offset + 12 > pngBuffer.length) {
        throw new Error('PNGチャンクヘッダが途中で切断されている');
      }
      const length = pngBuffer.readUInt32BE(offset);
      const type = pngBuffer.subarray(offset + 4, offset + 8).toString('ascii');
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > pngBuffer.length) {
        throw new Error(`PNGチャンク ${type} のデータ長がファイル末尾を超過している`);
      }
      const expectedCrc = pngBuffer.readUInt32BE(dataEnd);
      const actualCrc = this.computeCrc32(pngBuffer.subarray(offset + 4, dataEnd));
      if (actualCrc !== expectedCrc) {
        throw new Error(`PNGチャンク ${type} のCRC32が一致しない`);
      }

      chunkTypes.push(type);
      const chunkData = pngBuffer.subarray(dataStart, dataEnd);

      if (!sawIhdr) {
        if (type !== 'IHDR' || length !== 13) {
          throw new Error('PNG先頭チャンクが13バイトの IHDR ではない');
        }
        sawIhdr = true;
        width = chunkData.readUInt32BE(0);
        height = chunkData.readUInt32BE(4);
        bitDepth = chunkData[8];
        colorType = chunkData[9];
        if (chunkData[10] !== 0 || chunkData[11] !== 0 || chunkData[12] !== 0) {
          throw new Error('PNG圧縮・フィルタ・インターレース方式が標準外である');
        }
      } else if (type === 'tRNS') {
        throw new Error('非透過要件に反する tRNS チャンクが含まれている');
      } else if (type === 'IDAT') {
        idatParts.push(chunkData);
      } else if (type === 'IEND') {
        if (length !== 0) {
          throw new Error('IEND チャンク長が0ではない');
        }
        sawIend = true;
        offset = dataEnd + 4;
        break;
      }

      offset = dataEnd + 4;
    }

    if (!sawIhdr || !sawIend || offset !== pngBuffer.length) {
      throw new Error('PNG終端チャンク IEND が不正である');
    }
    if (bitDepth !== 8 || colorType !== 2) {
      throw new Error(
        `App Store要件の24-bit非透過RGB (bitDepth=8, colorType=2) ではない: bitDepth=${bitDepth}, colorType=${colorType}`
      );
    }
    if (idatParts.length === 0) {
      throw new Error('IDAT 画像データチャンクが存在しない');
    }

    const decompressed = inflateSync(Buffer.concat(idatParts));
    const expectedRawBytes = height * (1 + width * 3);
    if (decompressed.length !== expectedRawBytes) {
      throw new Error(
        `展開後のRGBスキャンライン長が一致しない: expected=${expectedRawBytes}, actual=${decompressed.length}`
      );
    }

    return {
      width,
      height,
      bitDepth,
      colorType,
      hasAlpha: false,
      chunkTypes,
      rawByteLength: decompressed.length,
    };
  }

  /**
   * `1024x1024` の非透過アプリアイコンPNGバッファを正本 `icon.png` から生成してバイナリ検証する。
   * iOSマスク角の外側にも透過や白縁が生じない全面塗りつぶし非透過24-bit RGB PNGとして出力する。
   * @returns {Buffer} 検証済みの `1024x1024` PNGバッファ
   */
  buildAppIconPngBuffer() {
    const source = this.loadSourceIconRgb();
    const png = this.encodeRgb24Png(source.width, source.height, source.rgbPixels);
    const meta = this.inspectPng(png);
    if (meta.width !== 1024 || meta.height !== 1024) {
      throw new Error('生成されたアプリアイコン寸法が 1024x1024 ではない');
    }
    return png;
  }

  /**
   * `2732x2732` の非透過スプラッシュ画面PNGバッファを正本 `icon.png` から生成してバイナリ検証する。
   * 縦横いずれの `scaleAspectFill` トリミングでも見切れない中央セーフ領域に `icon.png` の角丸エンブレムを配置する。
   * @returns {Buffer} 検証済みの `2732x2732` PNGバッファ
   */
  buildSplashPngBuffer() {
    const source = this.loadSourceIconRgb();
    const size = 2732;
    const splashBg = this.parseHexColor('#f5f6f8');
    const canvas = this.createSolidRgbCanvas(size, size, splashBg);
    const emblemSize = 512;
    const offset = Math.round((size - emblemSize) / 2);
    this.compositeRoundedEmblem(canvas, size, source.rgbPixels, {
      offsetX: offset,
      offsetY: offset,
      emblemSize,
      cornerRadius: 112,
      baseColor: splashBg,
    });
    const png = this.encodeRgb24Png(size, size, canvas);
    const meta = this.inspectPng(png);
    if (meta.width !== 2732 || meta.height !== 2732) {
      throw new Error('生成されたスプラッシュ画像寸法が 2732x2732 ではない');
    }
    return png;
  }

  /**
   * `ios/App/App/Assets.xcassets` 配下へアプリアイコン1枚とスプラッシュPNG 3枚を書き出し、ディスク上の全出力ファイルを再読込してバイナリ検証する。
   * @returns {{
   *   appIconPath: string,
   *   splashPaths: string[],
   *   appIconMeta: ReturnType<IosAssetGenerator['inspectPng']>,
   *   splashMeta: ReturnType<IosAssetGenerator['inspectPng']>
   * }} 生成・検証結果
   */
  generate() {
    const appIconDir = resolve(
      this.#rootDir,
      'ios/App/App/Assets.xcassets/AppIcon.appiconset'
    );
    const splashDir = resolve(
      this.#rootDir,
      'ios/App/App/Assets.xcassets/Splash.imageset'
    );
    mkdirSync(appIconDir, { recursive: true });
    mkdirSync(splashDir, { recursive: true });

    const appIconBuffer = this.buildAppIconPngBuffer();
    const splashBuffer = this.buildSplashPngBuffer();

    const appIconPath = resolve(appIconDir, 'AppIcon-512@2x.png');
    writeFileSync(appIconPath, appIconBuffer);

    const splashFileNames = [
      'splash-2732x2732.png',
      'splash-2732x2732-1.png',
      'splash-2732x2732-2.png',
    ];
    const splashPaths = splashFileNames.map((name) => {
      const fullPath = resolve(splashDir, name);
      writeFileSync(fullPath, splashBuffer);
      return fullPath;
    });

    const appIconMeta = this.inspectPng(readFileSync(appIconPath));
    let splashMeta = null;
    for (const spPath of splashPaths) {
      splashMeta = this.inspectPng(readFileSync(spPath));
    }

    return {
      appIconPath,
      splashPaths,
      appIconMeta,
      splashMeta,
    };
  }
}

const currentFile = fileURLToPath(import.meta.url);
const rootDir = resolve(dirname(currentFile), '..');
if (process.argv[1] && resolve(process.argv[1]) === currentFile) {
  const result = new IosAssetGenerator(rootDir).generate();
  console.log(
    `Generated iOS assets: ${result.appIconPath} (${result.appIconMeta.width}x${result.appIconMeta.height}, colorType=${result.appIconMeta.colorType}) and ${result.splashPaths.length} splash PNGs (${result.splashMeta.width}x${result.splashMeta.height})`
  );
}
