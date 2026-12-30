import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

/**
 * 外部画像ライブラリを使わず `node:zlib` のみで `icon.svg` 準拠の非透過24-bit RGB (`colorType === 2`) iOSアセットPNGを生成・検証するジェネレータである。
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
      throw new Error(`未対応のSVGカラー形式である: ${trimmed}`);
    }
    const num = Number.parseInt(match[1], 16);
    return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
  }

  /**
   * 正本 `icon.svg` を読み込み、`viewBox` 寸法と全描画プリミティブ（`rect`・`circle`・`line`）を抽出する。
   * ファイル不在や未知要素・必須属性欠落がある場合は暗黙補完せず例外を送出する。
   * @returns {{
   *   viewWidth: number,
   *   viewHeight: number,
   *   backgroundColor: [number, number, number],
   *   shapes: Array<
   *     | { kind: 'rect', x: number, y: number, width: number, height: number, rx: number, color: [number, number, number] }
   *     | { kind: 'circle', cx: number, cy: number, r: number, color: [number, number, number] }
   *   >
   * }} パース済みベクター図形定義
   */
  loadIconVectorSpec() {
    const svgPath = resolve(this.#rootDir, 'icon.svg');
    if (!existsSync(svgPath)) {
      throw new Error(`正本アイコンファイルが存在しない: ${svgPath}`);
    }
    const svgText = readFileSync(svgPath, 'utf8');
    const viewBoxMatch = svgText.match(/viewBox="\s*0\s+0\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*"/);
    if (!viewBoxMatch) {
      throw new Error('icon.svg に有効な viewBox="0 0 W H" が定義されていない');
    }
    const viewWidth = Number(viewBoxMatch[1]);
    const viewHeight = Number(viewBoxMatch[2]);
    if (!(viewWidth > 0 && viewHeight > 0)) {
      throw new Error('icon.svg の viewBox 寸法が不正である');
    }

    const shapes = [];
    const elementRegex = /<(rect|circle|line)\b([^>]*)\/>/g;
    let match;
    while ((match = elementRegex.exec(svgText)) !== null) {
      const tag = match[1];
      const rawAttrs = match[2];
      /** @type {Record<string, string>} */
      const attrs = {};
      const attrRegex = /([a-zA-Z0-9-]+)\s*=\s*"([^"]*)"/g;
      let attrMatch;
      while ((attrMatch = attrRegex.exec(rawAttrs)) !== null) {
        attrs[attrMatch[1]] = attrMatch[2];
      }

      if (tag === 'rect') {
        const x = attrs.x !== undefined ? Number(attrs.x) : 0;
        const y = attrs.y !== undefined ? Number(attrs.y) : 0;
        const width = Number(attrs.width);
        const height = Number(attrs.height);
        const rx = attrs.rx !== undefined ? Number(attrs.rx) : 0;
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
          throw new Error('icon.svg の rect 寸法が不正である');
        }
        shapes.push({
          kind: 'rect',
          x,
          y,
          width,
          height,
          rx: Math.max(0, rx),
          color: this.parseHexColor(attrs.fill),
        });
      } else if (tag === 'circle') {
        const cx = Number(attrs.cx);
        const cy = Number(attrs.cy);
        const r = Number(attrs.r);
        if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
          throw new Error('icon.svg の circle 属性が不正である');
        }
        shapes.push({
          kind: 'circle',
          cx,
          cy,
          r,
          color: this.parseHexColor(attrs.fill),
        });
      } else if (tag === 'line') {
        const x1 = Number(attrs.x1);
        const y1 = Number(attrs.y1);
        const x2 = Number(attrs.x2);
        const y2 = Number(attrs.y2);
        const strokeWidth = Number(attrs['stroke-width']);
        if (
          !Number.isFinite(x1) ||
          !Number.isFinite(y1) ||
          !Number.isFinite(x2) ||
          !Number.isFinite(y2) ||
          !Number.isFinite(strokeWidth) ||
          strokeWidth <= 0
        ) {
          throw new Error('icon.svg の line 属性が不正である');
        }
        const half = strokeWidth / 2;
        const minX = Math.min(x1, x2) - (y1 === y2 ? 0 : half);
        const maxX = Math.max(x1, x2) + (y1 === y2 ? 0 : half);
        const minY = Math.min(y1, y2) - (x1 === x2 ? 0 : half);
        const maxY = Math.max(y1, y2) + (x1 === x2 ? 0 : half);
        shapes.push({
          kind: 'rect',
          x: minX,
          y: minY,
          width: maxX - minX,
          height: maxY - minY,
          rx: 0,
          color: this.parseHexColor(attrs.stroke),
        });
      }
    }

    if (shapes.length === 0 || shapes[0].kind !== 'rect') {
      throw new Error('icon.svg に背景矩形を含む有効な図形定義が存在しない');
    }

    return {
      viewWidth,
      viewHeight,
      backgroundColor: shapes[0].color,
      shapes,
    };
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
   * 指定座標 `(sx, sy)` が図形（角丸矩形または円）の内側に含まれるかを厳密判定する。
   * 同一境界を持つ重ね塗り図形（カード本体とヘッダー帯）で下層の白縁が透けないよう、前面優先のサブピクセル判定に用いる。
   * @param {number} sx X座標（キャンバスpx）
   * @param {number} sy Y座標（キャンバスpx）
   * @param {{ kind: 'rect', x: number, y: number, width: number, height: number, rx: number, color: [number, number, number] } | { kind: 'circle', cx: number, cy: number, r: number, color: [number, number, number] }} shape 判定対象図形
   * @returns {boolean} 図形内側であれば `true`
   */
  hitTestScaledShape(sx, sy, shape) {
    if (shape.kind === 'circle') {
      const dx = sx - shape.cx;
      const dy = sy - shape.cy;
      return dx * dx + dy * dy <= shape.r * shape.r;
    }
    if (sx < shape.x || sx > shape.x + shape.width || sy < shape.y || sy > shape.y + shape.height) {
      return false;
    }
    if (shape.rx <= 0) {
      return true;
    }
    const hx = shape.width / 2;
    const hy = shape.height / 2;
    const r = Math.min(shape.rx, hx, hy);
    const qx = Math.abs(sx - (shape.x + hx)) - (hx - r);
    const qy = Math.abs(sy - (shape.y + hy)) - (hy - r);
    if (qx <= 0 || qy <= 0) {
      return true;
    }
    return qx * qx + qy * qy <= r * r;
  }

  /**
   * 抽出した `icon.svg` の図形リストを指定位置・指定倍率でRGBキャンバスへ前面優先4×4スーパーサンプリング描画する。
   * 重なり合う同一角丸境界での下層色のにじみを防ぎ、透過チャンネルなしの24-bit RGB上で滑らかなアンチエイリアスを得る。
   * @param {Buffer} canvas 描画先RGBバッファ
   * @param {number} canvasWidth キャンバス幅（px）
   * @param {number} canvasHeight キャンバス高さ（px）
   * @param {ReturnType<IosAssetGenerator['loadIconVectorSpec']>} spec アイコン図形定義
   * @param {{ offsetX: number, offsetY: number, scale: number, skipOuterRect: boolean, baseColor: [number, number, number] }} transform 配置変換条件
   */
  renderIconShapes(canvas, canvasWidth, canvasHeight, spec, transform) {
    const startIndex = transform.skipOuterRect ? 1 : 0;
    const scaledShapes = [];
    let minBoxX = canvasWidth;
    let minBoxY = canvasHeight;
    let maxBoxX = 0;
    let maxBoxY = 0;

    for (let i = startIndex; i < spec.shapes.length; i += 1) {
      const s = spec.shapes[i];
      if (s.kind === 'rect') {
        const x = transform.offsetX + s.x * transform.scale;
        const y = transform.offsetY + s.y * transform.scale;
        const width = s.width * transform.scale;
        const height = s.height * transform.scale;
        const rx = s.rx * transform.scale;
        scaledShapes.push({ kind: 'rect', x, y, width, height, rx, color: s.color });
        minBoxX = Math.min(minBoxX, Math.floor(x - 1));
        minBoxY = Math.min(minBoxY, Math.floor(y - 1));
        maxBoxX = Math.max(maxBoxX, Math.ceil(x + width + 1));
        maxBoxY = Math.max(maxBoxY, Math.ceil(y + height + 1));
      } else if (s.kind === 'circle') {
        const cx = transform.offsetX + s.cx * transform.scale;
        const cy = transform.offsetY + s.cy * transform.scale;
        const r = s.r * transform.scale;
        scaledShapes.push({ kind: 'circle', cx, cy, r, color: s.color });
        minBoxX = Math.min(minBoxX, Math.floor(cx - r - 1));
        minBoxY = Math.min(minBoxY, Math.floor(cy - r - 1));
        maxBoxX = Math.max(maxBoxX, Math.ceil(cx + r + 1));
        maxBoxY = Math.max(maxBoxY, Math.ceil(cy + r + 1));
      }
    }

    const startPx = Math.max(0, minBoxX);
    const endPx = Math.min(canvasWidth - 1, maxBoxX);
    const startPy = Math.max(0, minBoxY);
    const endPy = Math.min(canvasHeight - 1, maxBoxY);
    const [bgR, bgG, bgB] = transform.baseColor;
    const grid = 4;
    const invSamples = 1 / (grid * grid);

    for (let py = startPy; py <= endPy; py += 1) {
      const rowShapes = [];
      for (let i = scaledShapes.length - 1; i >= 0; i -= 1) {
        const sh = scaledShapes[i];
        const top = sh.kind === 'circle' ? sh.cy - sh.r : sh.y;
        const bottom = sh.kind === 'circle' ? sh.cy + sh.r : sh.y + sh.height;
        if (py + 1 >= top && py <= bottom) {
          rowShapes.push(sh);
        }
      }
      if (rowShapes.length === 0) continue;

      const rowOffset = py * canvasWidth * 3;
      for (let px = startPx; px <= endPx; px += 1) {
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        for (let gy = 0; gy < grid; gy += 1) {
          const sy = py + (gy + 0.5) / grid;
          for (let gx = 0; gx < grid; gx += 1) {
            const sx = px + (gx + 0.5) / grid;
            let hitColor = null;
            for (let k = 0; k < rowShapes.length; k += 1) {
              if (this.hitTestScaledShape(sx, sy, rowShapes[k])) {
                hitColor = rowShapes[k].color;
                break;
              }
            }
            if (hitColor !== null) {
              sumR += hitColor[0];
              sumG += hitColor[1];
              sumB += hitColor[2];
            } else {
              sumR += bgR;
              sumG += bgG;
              sumB += bgB;
            }
          }
        }
        const idx = rowOffset + px * 3;
        canvas[idx] = Math.round(sumR * invSamples);
        canvas[idx + 1] = Math.round(sumG * invSamples);
        canvas[idx + 2] = Math.round(sumB * invSamples);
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
   * `1024x1024` の非透過アプリアイコンPNGバッファを `icon.svg` から生成してバイナリ検証する。
   * iOSマスク角の外側にも透過や白縁が生じないよう、全面を `#14171c` 背景色で満たした上に `2x` スケールで帳簿モチーフを描画する。
   * @returns {Buffer} 検証済みの `1024x1024` PNGバッファ
   */
  buildAppIconPngBuffer() {
    const spec = this.loadIconVectorSpec();
    const size = 1024;
    const canvas = this.createSolidRgbCanvas(size, size, spec.backgroundColor);
    this.renderIconShapes(canvas, size, size, spec, {
      offsetX: 0,
      offsetY: 0,
      scale: size / spec.viewWidth,
      skipOuterRect: true,
      baseColor: spec.backgroundColor,
    });
    const png = this.encodeRgb24Png(size, size, canvas);
    const meta = this.inspectPng(png);
    if (meta.width !== 1024 || meta.height !== 1024) {
      throw new Error('生成されたアプリアイコン寸法が 1024x1024 ではない');
    }
    return png;
  }

  /**
   * `2732x2732` の非透過スプラッシュ画面PNGバッファを `icon.svg` から生成してバイナリ検証する。
   * 縦横いずれの `scaleAspectFill` トリミングでも見切れない中央セーフ領域に `icon.svg` エンブレムを配置する。
   * @returns {Buffer} 検証済みの `2732x2732` PNGバッファ
   */
  buildSplashPngBuffer() {
    const spec = this.loadIconVectorSpec();
    const size = 2732;
    const splashBg = this.parseHexColor('#f5f6f8');
    const canvas = this.createSolidRgbCanvas(size, size, splashBg);
    const emblemSize = 512;
    const offset = Math.round((size - emblemSize) / 2);
    this.renderIconShapes(canvas, size, size, spec, {
      offsetX: offset,
      offsetY: offset,
      scale: emblemSize / spec.viewWidth,
      skipOuterRect: false,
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
