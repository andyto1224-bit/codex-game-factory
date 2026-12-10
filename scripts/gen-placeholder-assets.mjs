import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { cli, isMain, parseArgs, projectPath, readJson, safePath } from './lib/common.mjs';

const escapeXml = (value) => String(value).replace(/[&<>"']/g, (symbol) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[symbol]);

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = crcTable[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

/** 生成标准调色板 PNG（全出血不透明无框，或非全出血带 tRNS 透明安全边距与白色内框），零外部依赖且极度轻量。 */
export function createPlaceholderPng(width, height, hexColor, fullBleed = false) {
  const r = Number.parseInt(hexColor.slice(1, 3), 16);
  const g = Number.parseInt(hexColor.slice(3, 5), 16);
  const b = Number.parseInt(hexColor.slice(5, 7), 16);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  if (fullBleed) {
    ihdr[8] = 1; // 1-bit indexed opaque
    ihdr[9] = 3;
    const plte = Buffer.from([r, g, b, 255, 255, 255]);
    const stride = 1 + Math.ceil(width / 8);
    const raw = Buffer.alloc(stride * height);
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', ihdr),
      pngChunk('PLTE', plte),
      pngChunk('IDAT', deflateSync(raw)),
      pngChunk('IEND', Buffer.alloc(0)),
    ]);
  }
  ihdr[8] = 2; // 2-bit indexed: 0=transparent, 1=bodyColor, 2=white border
  ihdr[9] = 3;
  const plte = Buffer.from([0, 0, 0, r, g, b, 255, 255, 255]);
  const trns = Buffer.from([0, 255, 255]);
  const minSide = Math.min(width, height);
  const pad = minSide >= 8 ? Math.max(1, Math.min(Math.floor(minSide * 0.06), 24)) : 0;
  const border = Math.min(2, Math.max(1, Math.floor((minSide - pad * 2) / 6)));
  const stride = 1 + Math.ceil(width / 4);
  const raw = Buffer.alloc(stride * height);
  const setPixel = (rowOffset, x, idx) => {
    const shift = (3 - (x & 3)) * 2;
    raw[rowOffset + 1 + (x >> 2)] |= (idx & 3) << shift;
  };
  for (let y = pad; y < height - pad; y += 1) {
    const rowOffset = y * stride;
    for (let x = pad; x < width - pad; x += 1) {
      const isBorder = y < pad + border || y >= height - pad - border || x < pad + border || x >= width - pad - border;
      setPixel(rowOffset, x, isBorder ? 2 : 1);
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('PLTE', plte),
    pngChunk('tRNS', trns),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * 纯 Node 零依赖生成标准 VP8L 无损 WebP：
 * - fullBleed=true：不透明全出血底图（1-symbol 极简编码，2K 大图仅数十字节）；
 * - fullBleed=false：带真实 Alpha=0 透明安全边界、圆角主体与白色高光内环的透明 WebP。
 */
export function createPlaceholderWebp(width, height, hexColor, fullBleed = false) {
  const r = Number.parseInt(hexColor.slice(1, 3), 16);
  const g = Number.parseInt(hexColor.slice(3, 5), 16);
  const b = Number.parseInt(hexColor.slice(5, 7), 16);
  const bytes = [];
  let current = 0;
  let bitCount = 0;
  const writeBits = (value, count) => {
    for (let i = 0; i < count; i += 1) {
      current |= ((value >>> i) & 1) << bitCount;
      bitCount += 1;
      if (bitCount === 8) {
        bytes.push(current);
        current = 0;
        bitCount = 0;
      }
    }
  };
  const writeSimple1 = (sym) => { writeBits(1, 1); writeBits(0, 1); writeBits(1, 1); writeBits(sym, 8); };
  const writeSimple2 = (s0, s1) => { writeBits(1, 1); writeBits(1, 1); writeBits(1, 1); writeBits(s0, 8); writeBits(s1, 8); };
  const writeChannelTree = (c) => {
    if (fullBleed || c === 255) writeSimple1(c);
    else writeSimple2(c, 255);
  };

  writeBits(0, 1); // transform_present = 0
  writeBits(0, 1); // color_cache = 0
  writeBits(0, 1); // meta_prefix_codes = 0
  writeChannelTree(g); // Green
  writeChannelTree(r); // Red
  writeChannelTree(b); // Blue
  if (fullBleed) writeSimple1(255);
  else writeSimple2(0, 255); // Alpha: 0 (transparent padding) or 255 (opaque body)
  writeSimple1(0); // Distance

  if (!fullBleed) {
    const minSide = Math.min(width, height);
    const pad = minSide >= 16 ? Math.max(1, Math.min(Math.floor(minSide * 0.06), 24)) : 0;
    const radius = minSide >= 16 ? minSide * 0.2 : 0;
    const stroke = minSide >= 24 ? Math.max(2, Math.floor(minSide * 0.03)) : 0;
    const cxMid = (width - 1) / 2;
    const cyMid = (height - 1) / 2;
    const innerDotSq = (minSide * 0.16) ** 2;
    const x0 = pad;
    const y0 = pad;
    const x1 = width - 1 - pad;
    const y1 = height - 1 - pad;

    const inRoundedRect = (x, y, left, top, right, bottom, rad) => {
      if (x < left || x > right || y < top || y > bottom) return false;
      if (rad <= 1) return true;
      const cx = x < left + rad ? left + rad : (x > right - rad ? right - rad : x);
      const cy = y < top + rad ? top + rad : (y > bottom - rad ? bottom - rad : y);
      return (x - cx) ** 2 + (y - cy) ** 2 <= rad ** 2;
    };

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const insideOuter = inRoundedRect(x, y, x0, y0, x1, y1, radius);
        if (!insideOuter) {
          if (g !== 255) writeBits(0, 1);
          if (r !== 255) writeBits(0, 1);
          if (b !== 255) writeBits(0, 1);
          writeBits(0, 1); // Alpha = 0 (transparent)
        } else {
          const isBorder = stroke > 0 && !inRoundedRect(x, y, x0 + stroke, y0 + stroke, x1 - stroke, y1 - stroke, Math.max(0, radius - stroke));
          const isCenterHighlight = minSide >= 24 && ((x - cxMid) ** 2 + (y - cyMid) ** 2 <= innerDotSq);
          const whiteBit = (isBorder || isCenterHighlight) ? 1 : 0;
          if (g !== 255) writeBits(whiteBit, 1);
          if (r !== 255) writeBits(whiteBit, 1);
          if (b !== 255) writeBits(whiteBit, 1);
          writeBits(1, 1); // Alpha = 255 (opaque)
        }
      }
    }
  }
  if (bitCount > 0) bytes.push(current);

  const header = Buffer.alloc(5);
  header[0] = 0x2f;
  header.writeUInt32LE((((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14) | ((fullBleed ? 0 : 1) << 28)) >>> 0, 1);
  const vp8l = Buffer.concat([header, Buffer.from(bytes)]);
  const padByte = vp8l.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
  const riff = Buffer.alloc(20);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(4 + 8 + vp8l.length + padByte.length, 4);
  riff.write('WEBP', 8, 'ascii');
  riff.write('VP8L', 12, 'ascii');
  riff.writeUInt32LE(vp8l.length, 16);
  return Buffer.concat([riff, vp8l, padByte]);
}

/** 先校验整份资产清单，再优先生成缺失的透明 WebP（兼容 SVG/PNG）占位图；已有正式图永不覆盖。 */
export async function generateAssets(args) {
  const project = await projectPath(args);
  const manifest = await readJson(await safePath(project, args.manifest ?? 'assets.manifest.json'));
  if (manifest.version !== 1 || !Array.isArray(manifest.assets)) throw new Error('Expected version 1 assets manifest');
  const publicRoot = await safePath(project, 'public');
  const seenIds = new Set();
  const seenPaths = new Set();
  const outputs = [];
  // 一项非法即整体停止，避免前半清单已经写入、后半才发现越界。
  for (const asset of manifest.assets) {
    if (!asset || typeof asset.id !== 'string' || !asset.id || seenIds.has(asset.id)) throw new Error('Asset IDs must be unique non-empty strings');
    if (typeof asset.path !== 'string' || !/^assets\/[a-zA-Z0-9_./-]+\.(?:webp|svg|png)$/i.test(asset.path) || asset.path.split('/').some((segment) => ['', '.', '..'].includes(segment))) throw new Error(`Invalid relative asset path (expected .webp/.svg/.png under assets/): ${asset.path}`);
    if (seenPaths.has(asset.path.toLowerCase())) throw new Error(`Duplicate asset path: ${asset.path}`);
    if (![asset.width, asset.height].every((size) => Number.isInteger(size) && size > 0 && size <= 4096)) throw new Error(`Invalid dimensions: ${asset.id}`);
    if (!Array.isArray(asset.anchor) || asset.anchor.length !== 2 || !asset.anchor.every((value) => typeof value === 'number' && value >= 0 && value <= 1)) throw new Error(`Invalid anchor: ${asset.id}`);
    if (asset.scaleMode !== undefined && !['linear', 'nearest'].includes(asset.scaleMode)) throw new Error(`Invalid scaleMode (expected linear or nearest): ${asset.id}`);
    if (asset.textureScale !== undefined && (!Number.isInteger(asset.textureScale) || asset.textureScale < 1 || asset.textureScale > 4)) throw new Error(`Invalid textureScale (expected integer 1..4): ${asset.id}`);
    if ((asset.sourceWidth !== undefined) !== (asset.sourceHeight !== undefined)) throw new Error(`sourceWidth and sourceHeight must be specified together: ${asset.id}`);
    if (asset.sourceWidth !== undefined && (![asset.sourceWidth, asset.sourceHeight].every((size) => Number.isInteger(size) && size > 0 && size <= 4096))) throw new Error(`Invalid sourceWidth/sourceHeight: ${asset.id}`);
    if (asset.maxBytes !== undefined && (!Number.isInteger(asset.maxBytes) || asset.maxBytes <= 0)) throw new Error(`Invalid maxBytes: ${asset.id}`);
    if (asset.allowEdgeBleed !== undefined && typeof asset.allowEdgeBleed !== 'boolean') throw new Error(`Invalid allowEdgeBleed flag: ${asset.id}`);
    if (asset.allow1x !== undefined && typeof asset.allow1x !== 'boolean') throw new Error(`Invalid allow1x flag: ${asset.id}`);
    const texScale = asset.textureScale ?? 1;
    const targetW = asset.sourceWidth ?? asset.width * texScale;
    const targetH = asset.sourceHeight ?? asset.height * texScale;
    if (targetW > 4096 || targetH > 4096) throw new Error(`Scaled texture dimensions exceed WebGL 4096px limit: ${asset.id}`);
    if (asset.bleed !== undefined && typeof asset.bleed !== 'boolean') throw new Error(`Invalid bleed flag (expected boolean): ${asset.id}`);
    if (asset.color !== undefined && !/^#[0-9a-f]{6}$/i.test(asset.color)) throw new Error(`Invalid color: ${asset.id}`);
    const file = await safePath(publicRoot, asset.path);
    const ext = path.extname(asset.path).toLowerCase();
    seenIds.add(asset.id); seenPaths.add(asset.path.toLowerCase());
    outputs.push({ asset, file, ext, targetW, targetH });
  }
  let count = 0;
  for (const { asset, file, ext, targetW, targetH } of outputs) {
    const { width, height } = asset;
    const color = asset.color ?? '#b3dfff';
    const fullBleed = asset.bleed === true || asset.id === 'background';
    let payload;
    if (ext === '.webp') {
      payload = createPlaceholderWebp(targetW, targetH, color, fullBleed);
    } else if (ext === '.svg') {
      const label = escapeXml(asset.label ?? asset.id);
      if (fullBleed) {
        payload = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect x="0" y="0" width="${width}" height="${height}" fill="${color}"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) * 0.34}" fill="#ffffff" fill-opacity=".28"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="${Math.max(12, Math.min(width, height) / 16)}" fill="#203552" fill-opacity=".35">${label}</text></svg>\n`;
      } else {
        const inset = Math.min(2, width / 4, height / 4);
        payload = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect x="${inset}" y="${inset}" width="${width - inset * 2}" height="${height - inset * 2}" rx="${Math.min(width, height) * 0.2}" fill="${color}" stroke="#ffffff" stroke-width="${inset * 2}"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) * 0.26}" fill="#ffffff" fill-opacity=".22"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="${Math.max(8, Math.min(width, height) / 9)}" fill="#203552">${label}</text></svg>\n`;
      }
    } else {
      payload = createPlaceholderPng(targetW, targetH, color, fullBleed);
    }
    await mkdir(path.dirname(file), { recursive: true });
    try {
      await writeFile(file, payload, { flag: 'wx' }); // 原子地只建新文件，保留已替换的正式美术。
      count += 1;
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  console.log(`Generated ${count} placeholder assets (${outputs.length - count} existing assets preserved).`);
  return count;
}

if (isMain(import.meta.url)) await cli(() => generateAssets(parseArgs(process.argv.slice(2), ['app', 'project', 'manifest'])));
