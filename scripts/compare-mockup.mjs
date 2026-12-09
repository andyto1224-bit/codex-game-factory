import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { deflateSync, inflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { ROOT, cli, exists, isMain, parseArgs, projectPath, readJson, safePath } from './lib/common.mjs';

const REGION_NAMES = [
  ['top-left', 'top-center', 'top-right'],
  ['mid-left', 'center', 'mid-right'],
  ['bottom-left', 'bottom-center', 'bottom-right'],
];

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

/** 纯 Node 编码 8-bit RGBA PNG，用于输出洋葱皮叠图与三联差异检查图。 */
export function encodeRgbaPng(width, height, rgba) {
  if (rgba.length !== width * height * 4) throw new Error('RGBA buffer length mismatch');
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const rowBytes = width * 4;
  const stride = 1 + rowBytes;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * rowBytes, rowBytes).copy(raw, y * stride + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** 纯 Node 解码常见 8-bit 非隔行 PNG（RGB/RGBA/调色板/灰度），无需启动浏览器即可完成 PNG 比对。 */
export function tryDecodePng(buffer) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (buffer.length < 33 || sig.some((byte, idx) => buffer[idx] !== byte)) return null;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idatParts = [];
  while (offset + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buffer.length) return null;
    const chunk = buffer.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === 'PLTE') palette = chunk;
    else if (type === 'tRNS') trns = chunk;
    else if (type === 'IDAT') idatParts.push(chunk);
    else if (type === 'IEND') break;
    offset = dataEnd + 4;
  }
  if (!width || !height || interlace !== 0 || bitDepth !== 8) return null;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels || (colorType === 3 && !palette)) return null;
  const bpp = channels;
  const rowBytes = width * bpp;
  const raw = inflateSync(Buffer.concat(idatParts));
  if (raw.length < height * (1 + rowBytes)) return null;
  const recon = new Uint8Array(height * rowBytes);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (1 + rowBytes)];
    const srcOff = y * (1 + rowBytes) + 1;
    const dstOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;
    for (let i = 0; i < rowBytes; i += 1) {
      const x = raw[srcOff + i];
      const a = i >= bpp ? recon[dstOff + i - bpp] : 0;
      const b = y > 0 ? recon[prevOff + i] : 0;
      const c = (i >= bpp && y > 0) ? recon[prevOff + i - bpp] : 0;
      let val = x;
      if (filter === 1) val = (x + a) & 0xff;
      else if (filter === 2) val = (x + b) & 0xff;
      else if (filter === 3) val = (x + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (x + paeth(a, b, c)) & 0xff;
      else if (filter !== 0) return null;
      recon[dstOff + i] = val;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p += 1) {
    const out = p * 4;
    if (colorType === 6) {
      rgba[out] = recon[p * 4];
      rgba[out + 1] = recon[p * 4 + 1];
      rgba[out + 2] = recon[p * 4 + 2];
      rgba[out + 3] = recon[p * 4 + 3];
    } else if (colorType === 2) {
      rgba[out] = recon[p * 3];
      rgba[out + 1] = recon[p * 3 + 1];
      rgba[out + 2] = recon[p * 3 + 2];
      rgba[out + 3] = 255;
    } else if (colorType === 3) {
      const idx = recon[p];
      rgba[out] = palette[idx * 3] ?? 0;
      rgba[out + 1] = palette[idx * 3 + 1] ?? 0;
      rgba[out + 2] = palette[idx * 3 + 2] ?? 0;
      rgba[out + 3] = trns && idx < trns.length ? trns[idx] : 255;
    } else if (colorType === 0) {
      rgba[out] = recon[p];
      rgba[out + 1] = recon[p];
      rgba[out + 2] = recon[p];
      rgba[out + 3] = 255;
    } else if (colorType === 4) {
      rgba[out] = recon[p * 2];
      rgba[out + 1] = recon[p * 2];
      rgba[out + 2] = recon[p * 2];
      rgba[out + 3] = recon[p * 2 + 1];
    }
  }
  return { width, height, rgba };
}

/** 双线性缩放 RGBA 缓冲区至统一比较分辨率（如 2560×1440 母图缩放至 1280×720）。 */
export function resizeRgba(src, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) return src;
  const dst = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(srcH - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const wy = sy - y0;
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(srcW - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const wx = sx - x0;
      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const out = (y * dstW + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const top = src[i00 + c] * (1 - wx) + src[i10 + c] * wx;
        const bot = src[i01 + c] * (1 - wx) + src[i11 + c] * wx;
        dst[out + c] = Math.round(top * (1 - wy) + bot * wy);
      }
    }
  }
  return dst;
}

function computeSobelEdges(rgba, width, height) {
  const lum = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const a = rgba[i * 4 + 3] / 255;
    const r = rgba[i * 4] * a + 255 * (1 - a);
    const g = rgba[i * 4 + 1] * a + 255 * (1 - a);
    const b = rgba[i * 4 + 2] * a + 255 * (1 - a);
    lum[i] = (77 * r + 150 * g + 29 * b) >> 8;
  }
  const edges = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const tl = lum[(y - 1) * width + (x - 1)];
      const tc = lum[(y - 1) * width + x];
      const tr = lum[(y - 1) * width + (x + 1)];
      const ml = lum[y * width + (x - 1)];
      const mr = lum[y * width + (x + 1)];
      const bl = lum[(y + 1) * width + (x - 1)];
      const bc = lum[(y + 1) * width + x];
      const br = lum[(y + 1) * width + (x + 1)];
      const gx = Math.abs(-tl + tr - 2 * ml + 2 * mr - bl + br);
      const gy = Math.abs(-tl - 2 * tc - tr + bl + 2 * bc + br);
      if (gx + gy >= 96) edges[y * width + x] = 1;
    }
  }
  return edges;
}

function hasNeighborEdge(edges, width, height, x, y) {
  for (let dy = -2; dy <= 2; dy += 1) {
    const ny = y + dy;
    if (ny < 0 || ny >= height) continue;
    for (let dx = -2; dx <= 2; dx += 1) {
      const nx = x + dx;
      if (nx >= 0 && nx < width && edges[ny * width + nx]) return true;
    }
  }
  return false;
}

const round4 = (n) => Math.round(n * 10000) / 10000;

/**
 * 对比相同尺寸的母图与实机截图 RGBA 缓冲区：
 * 输出全局色差率、结构轮廓重合度（容忍 2px 抗锯齿的 Sobel 边缘 Dice）、3×3 九宫格区域偏差定位，
 * 以及 50% 洋葱皮叠图（带九宫格辅助线）与三联对比条（母图 | 洋葱皮 | 差异热力图）。
 */
export function compareRgbaBuffers(mockupRgba, actualRgba, width, height, threshold = 32) {
  const totalPixels = width * height;
  if (mockupRgba.length !== totalPixels * 4 || actualRgba.length !== totalPixels * 4) {
    throw new Error('Input RGBA buffers must match width * height * 4');
  }
  const onionRgba = new Uint8Array(totalPixels * 4);
  const heatmapRgba = new Uint8Array(totalPixels * 4);
  const colEdges = [0, Math.floor(width / 3), Math.floor((width * 2) / 3), width];
  const rowEdges = [0, Math.floor(height / 3), Math.floor((height * 2) / 3), height];
  const regionStats = Array.from({ length: 9 }, () => ({ total: 0, diff: 0, channelDiffSum: 0 }));

  let diffPixels = 0;
  let channelDiffSum = 0;

  for (let y = 0; y < height; y += 1) {
    const ry = y < rowEdges[1] ? 0 : (y < rowEdges[2] ? 1 : 2);
    const isGridRow = y === rowEdges[1] || y === rowEdges[2];
    for (let x = 0; x < width; x += 1) {
      const rx = x < colEdges[1] ? 0 : (x < colEdges[2] ? 1 : 2);
      const isGridCol = x === colEdges[1] || x === colEdges[2];
      const idx = (y * width + x) * 4;

      const ma = mockupRgba[idx + 3] / 255;
      const mr = Math.round(mockupRgba[idx] * ma + 255 * (1 - ma));
      const mg = Math.round(mockupRgba[idx + 1] * ma + 255 * (1 - ma));
      const mb = Math.round(mockupRgba[idx + 2] * ma + 255 * (1 - ma));

      const aa = actualRgba[idx + 3] / 255;
      const ar = Math.round(actualRgba[idx] * aa + 255 * (1 - aa));
      const ag = Math.round(actualRgba[idx + 1] * aa + 255 * (1 - aa));
      const ab = Math.round(actualRgba[idx + 2] * aa + 255 * (1 - aa));

      const dr = Math.abs(mr - ar);
      const dg = Math.abs(mg - ag);
      const db = Math.abs(mb - ab);
      const delta = (dr + dg + db) / 3;
      const cell = regionStats[ry * 3 + rx];
      cell.total += 1;
      cell.channelDiffSum += dr + dg + db;
      channelDiffSum += dr + dg + db;

      const isDashedGrid = ((isGridRow && (x & 7) < 4) || (isGridCol && (y & 7) < 4));
      if (isDashedGrid) {
        onionRgba[idx] = 0;
        onionRgba[idx + 1] = 210;
        onionRgba[idx + 2] = 255;
        onionRgba[idx + 3] = 255;
      } else {
        onionRgba[idx] = (mr + ar) >> 1;
        onionRgba[idx + 1] = (mg + ag) >> 1;
        onionRgba[idx + 2] = (mb + ab) >> 1;
        onionRgba[idx + 3] = 255;
      }

      if (delta > threshold) {
        diffPixels += 1;
        cell.diff += 1;
        const severe = delta > 96;
        heatmapRgba[idx] = 255;
        heatmapRgba[idx + 1] = severe ? 32 : 176;
        heatmapRgba[idx + 2] = severe ? 90 : 0;
        heatmapRgba[idx + 3] = 255;
      } else {
        const gray = (77 * ar + 150 * ag + 29 * ab) >> 8;
        const dimmed = Math.round(gray * 0.42 + 24);
        heatmapRgba[idx] = dimmed;
        heatmapRgba[idx + 1] = dimmed;
        heatmapRgba[idx + 2] = Math.min(255, dimmed + 10);
        heatmapRgba[idx + 3] = 255;
      }
    }
  }

  const refEdges = computeSobelEdges(mockupRgba, width, height);
  const actEdges = computeSobelEdges(actualRgba, width, height);
  let refCount = 0;
  let actCount = 0;
  let refMatched = 0;
  let actMatched = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (refEdges[p]) {
        refCount += 1;
        if (hasNeighborEdge(actEdges, width, height, x, y)) refMatched += 1;
      }
      if (actEdges[p]) {
        actCount += 1;
        if (hasNeighborEdge(refEdges, width, height, x, y)) actMatched += 1;
      }
    }
  }
  const edgeSimilarity = (refCount + actCount) === 0 ? 1 : (refMatched + actMatched) / (refCount + actCount);

  const regions = [];
  for (let ry = 0; ry < 3; ry += 1) {
    for (let rx = 0; rx < 3; rx += 1) {
      const cell = regionStats[ry * 3 + rx];
      regions.push({
        region: REGION_NAMES[ry][rx],
        x: colEdges[rx],
        y: rowEdges[ry],
        width: colEdges[rx + 1] - colEdges[rx],
        height: rowEdges[ry + 1] - rowEdges[ry],
        diffRatio: round4(cell.diff / Math.max(1, cell.total)),
        colorSimilarity: round4(1 - cell.channelDiffSum / Math.max(1, cell.total * 3 * 255)),
      });
    }
  }
  const worstRegions = [...regions].sort((a, b) => b.diffRatio - a.diffRatio).slice(0, 3);

  const panelW = width >= 960 ? Math.floor(width / 2) : width;
  const panelH = width >= 960 ? Math.floor(height / 2) : height;
  const gap = 8;
  const stripW = panelW * 3 + gap * 2;
  const stripRgba = new Uint8Array(stripW * panelH * 4);
  for (let i = 0; i < stripW * panelH; i += 1) {
    stripRgba[i * 4] = 31;
    stripRgba[i * 4 + 1] = 45;
    stripRgba[i * 4 + 2] = 79;
    stripRgba[i * 4 + 3] = 255;
  }
  const panels = [
    resizeRgba(mockupRgba, width, height, panelW, panelH),
    resizeRgba(onionRgba, width, height, panelW, panelH),
    resizeRgba(heatmapRgba, width, height, panelW, panelH),
  ];
  for (let p = 0; p < 3; p += 1) {
    const xOffset = p * (panelW + gap);
    const panel = panels[p];
    for (let y = 0; y < panelH; y += 1) {
      for (let x = 0; x < panelW; x += 1) {
        const srcOff = (y * panelW + x) * 4;
        const dstOff = (y * stripW + xOffset + x) * 4;
        stripRgba[dstOff] = panel[srcOff];
        stripRgba[dstOff + 1] = panel[srcOff + 1];
        stripRgba[dstOff + 2] = panel[srcOff + 2];
        stripRgba[dstOff + 3] = 255;
      }
    }
  }

  return {
    width,
    height,
    threshold,
    diffPixels,
    diffRatio: round4(diffPixels / totalPixels),
    colorSimilarity: round4(1 - channelDiffSum / (totalPixels * 3 * 255)),
    edgeSimilarity: round4(edgeSimilarity),
    worstRegions,
    regions,
    onionRgba,
    heatmapRgba,
    stripRgba,
    stripWidth: stripW,
    stripHeight: panelH,
  };
}

async function resolveChromium(project) {
  const candidates = [
    path.join(project, 'package.json'),
    path.join(ROOT, 'templates', 'pixi-ts', 'package.json'),
  ];
  for (const pkg of candidates) {
    if (!await exists(pkg)) continue;
    try {
      const require = createRequire(pkg);
      const loaded = await import(pathToFileURL(require.resolve('@playwright/test')).href);
      return (loaded.default ?? loaded).chromium;
    } catch { /* fallback to template */ }
  }
  throw new Error('Playwright is required to decode WebP/JPEG/SVG mockups; install dependencies first');
}

async function decodeImagesToRgba(project, jobs, targetW, targetH) {
  const results = new Map();
  const browserQueue = [];
  for (const file of jobs) {
    const bytes = await readFile(file);
    if (path.extname(file).toLowerCase() === '.png') {
      const decoded = tryDecodePng(bytes);
      if (decoded) {
        results.set(file, resizeRgba(decoded.rgba, decoded.width, decoded.height, targetW, targetH));
        continue;
      }
    }
    browserQueue.push({ file, bytes });
  }
  if (browserQueue.length === 0) return results;

  const chromium = await resolveChromium(project);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const mimeByExt = {
      '.webp': 'image/webp',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.svg': 'image/svg+xml',
    };
    for (const { file, bytes } of browserQueue) {
      const ext = path.extname(file).toLowerCase();
      const mime = mimeByExt[ext] ?? 'application/octet-stream';
      const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
      const base64Rgba = await page.evaluate(async ({ url, w, h }) => {
        const img = new Image();
        img.decoding = 'async';
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('Failed to decode image in Chromium'));
          img.src = url;
        });
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2D canvas unavailable');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < data.length; i += chunk) {
          binary += String.fromCharCode(...data.subarray(i, i + chunk));
        }
        return btoa(binary);
      }, { url: dataUrl, w: targetW, h: targetH });
      results.set(file, new Uint8Array(Buffer.from(base64Rgba, 'base64')));
    }
  } finally {
    await browser.close();
  }
  return results;
}

function parseNumberOption(raw, name, min, max, integer = false) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max || (integer && !Number.isInteger(num))) {
    throw new Error(`Invalid --${name}: expected ${integer ? 'integer' : 'number'} in [${min}, ${max}]`);
  }
  return num;
}

/**
 * 母图 1:1 视觉还原度比对：
 * 支持单对（--mockup / --actual）或批量配置（--pairs），输出洋葱皮叠图、三联差异热力图与 JSON 报告。
 */
export async function compareMockup(args) {
  const project = await projectPath(args);
  if (args.pairs && (args.mockup || args.actual)) {
    throw new Error('Use either --pairs <json> or --mockup <path> --actual <path>, not both');
  }
  if (!args.pairs && (!args.mockup || !args.actual)) {
    throw new Error('Required: --mockup <path> --actual <path> (or --pairs <json>)');
  }

  let width = args.width ? parseNumberOption(args.width, 'width', 32, 4096, true) : 1280;
  let height = args.height ? parseNumberOption(args.height, 'height', 32, 4096, true) : 720;
  let threshold = args.threshold ? parseNumberOption(args.threshold, 'threshold', 0, 255, true) : 32;
  const cliMaxDiff = args['max-diff'] !== undefined ? parseNumberOption(args['max-diff'], 'max-diff', 0, 1) : null;
  const outDir = await safePath(project, args.out ?? '_artifacts/_screenshots/mockup-diff');

  let pairSpecs = [];
  if (args.pairs) {
    const configFile = await safePath(project, args.pairs);
    const config = await readJson(configFile);
    if (!Array.isArray(config.pairs) || config.pairs.length === 0) {
      throw new Error('Expected non-empty pairs array in --pairs JSON');
    }
    if (!args.width && config.width !== undefined) width = parseNumberOption(config.width, 'width', 32, 4096, true);
    if (!args.height && config.height !== undefined) height = parseNumberOption(config.height, 'height', 32, 4096, true);
    if (!args.threshold && config.threshold !== undefined) threshold = parseNumberOption(config.threshold, 'threshold', 0, 255, true);
    const defaultMax = cliMaxDiff ?? (config.maxDiff !== undefined ? parseNumberOption(config.maxDiff, 'max-diff', 0, 1) : null);
    const seenIds = new Set();
    for (const item of config.pairs) {
      if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) || seenIds.has(item.id)) {
        throw new Error(`Invalid or duplicate pair id: ${item?.id}`);
      }
      seenIds.add(item.id);
      if (typeof item.mockup !== 'string' || typeof item.actual !== 'string') {
        throw new Error(`Pair ${item.id} must specify relative mockup and actual paths`);
      }
      pairSpecs.push({
        id: item.id,
        mockupRel: item.mockup,
        actualRel: item.actual,
        maxDiff: cliMaxDiff ?? (item.maxDiff !== undefined ? parseNumberOption(item.maxDiff, 'max-diff', 0, 1) : defaultMax),
      });
    }
  } else {
    const rawId = path.basename(args.actual, path.extname(args.actual)).replace(/[^a-zA-Z0-9_-]/g, '_') || 'screen';
    pairSpecs = [{
      id: rawId.slice(0, 64),
      mockupRel: args.mockup,
      actualRel: args.actual,
      maxDiff: cliMaxDiff,
    }];
  }

  const uniqueFiles = new Set();
  const resolvedPairs = [];
  for (const spec of pairSpecs) {
    const mockupFile = await safePath(project, spec.mockupRel);
    const actualFile = await safePath(project, spec.actualRel);
    if (!await exists(mockupFile)) throw new Error(`Mockup image not found: ${spec.mockupRel}`);
    if (!await exists(actualFile)) throw new Error(`Actual screenshot not found: ${spec.actualRel}`);
    uniqueFiles.add(mockupFile);
    uniqueFiles.add(actualFile);
    resolvedPairs.push({ ...spec, mockupFile, actualFile });
  }

  const decoded = await decodeImagesToRgba(project, [...uniqueFiles], width, height);
  await mkdir(outDir, { recursive: true });

  const results = [];
  const violations = [];
  for (const pair of resolvedPairs) {
    const metrics = compareRgbaBuffers(
      decoded.get(pair.mockupFile),
      decoded.get(pair.actualFile),
      width,
      height,
      threshold,
    );
    const onionFile = path.join(outDir, `${pair.id}-onion.png`);
    const compareFile = path.join(outDir, `${pair.id}-compare.png`);
    await writeFile(onionFile, encodeRgbaPng(width, height, metrics.onionRgba));
    await writeFile(compareFile, encodeRgbaPng(metrics.stripWidth, metrics.stripHeight, metrics.stripRgba));

    const passed = pair.maxDiff === null || metrics.diffRatio <= pair.maxDiff;
    if (!passed) {
      violations.push(
        `${pair.id}: diffRatio ${metrics.diffRatio} > maxDiff ${pair.maxDiff} (worst: ${metrics.worstRegions.map((r) => `${r.region}=${r.diffRatio}`).join(', ')})`,
      );
    }
    results.push({
      id: pair.id,
      mockup: pair.mockupRel,
      actual: pair.actualRel,
      diffRatio: metrics.diffRatio,
      maxDiff: pair.maxDiff,
      passed,
      colorSimilarity: metrics.colorSimilarity,
      edgeSimilarity: metrics.edgeSimilarity,
      worstRegions: metrics.worstRegions,
      onionImage: path.relative(project, onionFile).split(path.sep).join('/'),
      compareImage: path.relative(project, compareFile).split(path.sep).join('/'),
    });
  }

  const summary = {
    project: path.basename(project),
    width,
    height,
    threshold,
    compared: results.length,
    violations,
    results,
  };
  await writeFile(path.join(outDir, 'report.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
  if (violations.length > 0) {
    throw new Error(`Mockup fidelity check failed (${violations.length} screen(s) exceeded maxDiff)`);
  }
  return summary;
}

if (isMain(import.meta.url)) {
  await cli(() => compareMockup(parseArgs(process.argv.slice(2), [
    'app', 'project', 'mockup', 'actual', 'pairs', 'out', 'threshold', 'max-diff', 'width', 'height',
  ])));
}
