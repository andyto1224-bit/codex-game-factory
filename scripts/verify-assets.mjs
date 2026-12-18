import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { ROOT, cli, exists, isMain, parseArgs, projectPath, readJson, safePath, walk } from './lib/common.mjs';
import { createPlaceholderPng, createPlaceholderWebp } from './gen-placeholder-assets.mjs';
import { tryDecodePng } from './compare-mockup.mjs';

/** 解析 RFC 9649 标准 WebP 二进制头（覆盖 VP8X 扩展头、VP8L 无损、VP8 有损三种格式），提取真实宽高与 Alpha 标志位。 */
export function parseWebpHeader(buffer) {
  if (buffer.length < 20 || buffer.subarray(0, 4).toString('ascii') !== 'RIFF' || buffer.subarray(8, 12).toString('ascii') !== 'WEBP') {
    return null;
  }
  let offset = 12;
  let vp8x = null;
  let hasAlphaChunk = false;
  while (offset + 8 <= buffer.length) {
    const type = buffer.subarray(offset, offset + 4).toString('ascii');
    const size = buffer.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + size;
    if (payloadEnd > buffer.length) break;
    const payload = buffer.subarray(payloadStart, payloadEnd);
    if (type === 'VP8X' && size >= 10) {
      const flags = payload[0];
      const width = (payload[4] | (payload[5] << 8) | (payload[6] << 16)) + 1;
      const height = (payload[7] | (payload[8] << 8) | (payload[9] << 16)) + 1;
      vp8x = { format: 'webp', chunkType: 'VP8X', width, height, hasAlpha: (flags & 0x10) !== 0 };
    } else if (type === 'ALPH') {
      hasAlphaChunk = true;
    } else if (type === 'VP8L' && size >= 5 && payload[0] === 0x2f) {
      const bits = payload.readUInt32LE(1);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >>> 14) & 0x3fff) + 1;
      const hasAlpha = ((bits >>> 28) & 1) === 1;
      return { format: 'webp', chunkType: vp8x ? 'VP8X+VP8L' : 'VP8L', width, height, hasAlpha: Boolean(vp8x?.hasAlpha || hasAlpha) };
    } else if (type === 'VP8 ' && size >= 10 && payload[3] === 0x9d && payload[4] === 0x01 && payload[5] === 0x2a) {
      const width = payload.readUInt16LE(6) & 0x3fff;
      const height = payload.readUInt16LE(8) & 0x3fff;
      return {
        format: 'webp',
        chunkType: vp8x ? 'VP8X+VP8' : 'VP8',
        width: vp8x ? vp8x.width : width,
        height: vp8x ? vp8x.height : height,
        hasAlpha: Boolean(vp8x?.hasAlpha && hasAlphaChunk),
      };
    }
    offset = payloadEnd + (size % 2);
  }
  return vp8x;
}

/** 解析 PNG IHDR 与 tRNS 块，提取真实像素宽高与是否具备透明通道。 */
export function parsePngHeader(buffer) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (buffer.length < 33 || sig.some((b, i) => buffer[i] !== b)) return null;
  if (buffer.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const colorType = buffer[25];
  let hasTrns = false;
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'tRNS') { hasTrns = true; break; }
    if (type === 'IDAT' || type === 'IEND') break;
    offset += 12 + len;
  }
  const hasAlpha = colorType === 4 || colorType === 6 || (colorType === 3 && hasTrns);
  return { format: 'png', width, height, hasAlpha };
}

export function parseSvgHeader(text) {
  const rootMatch = text.match(/<svg\b[^>]*>/i);
  if (!rootMatch) return null;
  const tag = rootMatch[0];
  const wMatch = tag.match(/\bwidth\s*=\s*["']([0-9.]+)(?:px)?["']/i);
  const hMatch = tag.match(/\bheight\s*=\s*["']([0-9.]+)(?:px)?["']/i);
  if (wMatch && hMatch) {
    return { format: 'svg', width: Math.round(Number(wMatch[1])), height: Math.round(Number(hMatch[1])), hasAlpha: true };
  }
  const vbMatch = tag.match(/\bviewBox\s*=\s*["']\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)\s*["']/i);
  if (vbMatch) {
    return { format: 'svg', width: Math.round(Number(vbMatch[1])), height: Math.round(Number(vbMatch[2])), hasAlpha: true };
  }
  return null;
}

/** 对非全出血精灵的 RGBA 像素执行四角透明（防假棋盘格/白底）、非全空及四边防一刀切裁边检查。 */
export function inspectSpritePixels(rgba, width, height, allowEdgeBleed = false) {
  const issues = [];
  const total = width * height;
  let transparentPixels = 0;
  let subjectPixels = 0;
  for (let i = 0; i < total; i += 1) {
    const a = rgba[i * 4 + 3];
    if (a <= 24) transparentPixels += 1;
    if (a > 32) subjectPixels += 1;
  }
  if (subjectPixels / total < 0.004) {
    issues.push('blank/empty canvas (<0.4% visible pixels)');
    return issues;
  }

  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  let opaqueCorners = 0;
  for (const [cx, cy] of corners) {
    if (rgba[(cy * width + cx) * 4 + 3] > 24) opaqueCorners += 1;
  }
  if (!allowEdgeBleed) {
    if (opaqueCorners >= 2 || transparentPixels / total < 0.03) {
      issues.push('opaque background or fake checkerboard detected at corners (must have true RGBA alpha=0 background)');
      return issues;
    }
    let topOpaque = 0;
    let botOpaque = 0;
    for (let x = 0; x < width; x += 1) {
      if (rgba[x * 4 + 3] > 48) topOpaque += 1;
      if (rgba[((height - 1) * width + x) * 4 + 3] > 48) botOpaque += 1;
    }
    let leftOpaque = 0;
    let rightOpaque = 0;
    for (let y = 0; y < height; y += 1) {
      if (rgba[(y * width) * 4 + 3] > 48) leftOpaque += 1;
      if (rgba[(y * width + (width - 1)) * 4 + 3] > 48) rightOpaque += 1;
    }
    const clippedSides = [];
    if (topOpaque / width > 0.25) clippedSides.push('top');
    if (botOpaque / width > 0.25) clippedSides.push('bottom');
    if (leftOpaque / height > 0.25) clippedSides.push('left');
    if (rightOpaque / height > 0.25) clippedSides.push('right');
    if (clippedSides.length > 0) {
      issues.push(`subject clipped at ${clippedSides.join('/')} canvas edge (>25% opaque border; re-fit with scripts/fit-asset.mjs --padding 0.08)`);
    }
  } else if (transparentPixels / total < 0.03) {
    issues.push('no transparent pixels found (expected RGBA transparent cutout)');
  }
  return issues;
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
    } catch { /* fallback */ }
  }
  return null;
}

/**
 * 资产清单完整性与二进制尺寸/透明边硬门禁：
 * 一次性拦截「漏文件、孤儿文件、白盒占位残留、物理像素尺寸错误、假透明白底/棋盘格、贴边裁切与体积超标」。
 */
export async function verifyAssets(args) {
  const project = await projectPath(args);
  // Phase B task sheets call the complete production gate "final".
  // Normalize the alias before every check, including placeholder and HiDPI checks.
  const mode = args.mode === 'final' ? 'production' : (args.mode ?? 'production');
  if (!['production', 'whitebox'].includes(mode)) {
    throw new Error(`Invalid --mode: ${mode} (expected production, final or whitebox)`);
  }
  const headersOnly = args['headers-only'] === 'true';
  const maxTotalBytes = args['max-total-bytes'] !== undefined ? Number(args['max-total-bytes']) : 8 * 1024 * 1024;
  if (!Number.isFinite(maxTotalBytes) || maxTotalBytes <= 0) throw new Error('Invalid --max-total-bytes');

  const manifestFile = await safePath(project, args.manifest ?? 'assets.manifest.json');
  if (!await exists(manifestFile)) throw new Error('Missing assets.manifest.json');
  const manifest = await readJson(manifestFile);
  if (manifest.version !== 1 || !Array.isArray(manifest.assets)) {
    throw new Error('Expected version 1 assets manifest');
  }

  const publicRoot = await safePath(project, 'public');
  const assetsDir = path.join(publicRoot, 'assets');
  const violations = [];
  const registeredPaths = new Set();
  const webpPixelQueue = [];
  let totalBytes = 0;
  let verifiedCount = 0;

  for (const asset of manifest.assets) {
    if (!asset || typeof asset.id !== 'string' || typeof asset.path !== 'string') {
      violations.push('Manifest contains malformed asset entry without id/path');
      continue;
    }
    const normRel = asset.path.split('\\').join('/');
    registeredPaths.add(normRel.toLowerCase());
    let file;
    try {
      file = await safePath(publicRoot, normRel);
    } catch (err) {
      violations.push(`${asset.id} (${normRel}): ${err.message}`);
      continue;
    }
    if (!await exists(file)) {
      violations.push(`${asset.id} (${normRel}): MISSING file on disk`);
      continue;
    }

    const bytes = await readFile(file);
    if (bytes.length === 0) {
      violations.push(`${asset.id} (${normRel}): empty 0-byte file`);
      continue;
    }
    totalBytes += bytes.length;
    if (asset.maxBytes !== undefined && bytes.length > asset.maxBytes) {
      violations.push(`${asset.id} (${normRel}): size ${bytes.length} bytes exceeds item maxBytes ${asset.maxBytes}`);
    }

    const ext = path.extname(normRel).toLowerCase();
    const fullBleed = asset.bleed === true || asset.id === 'background';
    const hasExplicitPhysical = asset.sourceWidth !== undefined || asset.textureScale !== undefined;
    const texScale = asset.textureScale ?? 1;
    const expectedW = asset.sourceWidth ?? asset.width * texScale;
    const expectedH = asset.sourceHeight ?? asset.height * texScale;

    if (mode === 'production') {
      const color = asset.color ?? '#b3dfff';
      if (ext === '.webp') {
        const ph = createPlaceholderWebp(expectedW, expectedH, color, fullBleed);
        if (bytes.equals(ph)) {
          violations.push(`${asset.id} (${normRel}): unreplaced whitebox placeholder asset`);
          continue;
        }
      } else if (ext === '.png') {
        const ph = createPlaceholderPng(expectedW, expectedH, color, fullBleed);
        if (bytes.equals(ph)) {
          violations.push(`${asset.id} (${normRel}): unreplaced whitebox placeholder asset`);
          continue;
        }
      } else if (ext === '.svg') {
        const txt = bytes.toString('utf8');
        if (txt.includes('dominant-baseline="middle" text-anchor="middle" font-family="sans-serif"') && txt.includes('fill="#203552"')) {
          violations.push(`${asset.id} (${normRel}): unreplaced whitebox SVG placeholder`);
          continue;
        }
      }
    }

    let header = null;
    if (ext === '.webp') header = parseWebpHeader(bytes);
    else if (ext === '.png') header = parsePngHeader(bytes);
    else if (ext === '.svg') header = parseSvgHeader(bytes.toString('utf8'));

    if (!header) {
      violations.push(`${asset.id} (${normRel}): corrupted or unrecognized ${ext} header`);
      continue;
    }
    if (header.width > 4096 || header.height > 4096) {
      violations.push(`${asset.id} (${normRel}): dimensions ${header.width}x${header.height} exceed WebGL 4096px limit`);
    }

    if (ext !== '.svg') {
      if (hasExplicitPhysical) {
        if (header.width !== expectedW || header.height !== expectedH) {
          violations.push(`${asset.id} (${normRel}): dimension mismatch — expected exact ${expectedW}x${expectedH}, got ${header.width}x${header.height}`);
        }
      } else {
        const aspectDiff = Math.abs(header.width * asset.height - header.height * asset.width);
        const aspectTol = Math.max(asset.width, asset.height);
        if (header.width < asset.width || header.height < asset.height || aspectDiff > aspectTol) {
          violations.push(`${asset.id} (${normRel}): dimension/aspect mismatch — logical ${asset.width}x${asset.height} requires matching aspect >=1x (recommend @2x ${asset.width * 2}x${asset.height * 2} with textureScale: 2), got ${header.width}x${header.height}`);
        }
      }

      if (mode === 'production' && asset.scaleMode !== 'nearest' && asset.allow1x !== true) {
        const minHiDpiW = fullBleed ? Math.min(2560, asset.width * 2) : Math.min(4096, asset.width * 2);
        const minHiDpiH = fullBleed ? Math.min(1440, asset.height * 2) : Math.min(4096, asset.height * 2);
        if (header.width < minHiDpiW || header.height < minHiDpiH) {
          violations.push(
            `${asset.id} (${normRel}): under-resolution for 1680/2560 HiDPI screens — logical ${asset.width}x${asset.height} requires >= @2x (${minHiDpiW}x${minHiDpiH}), got ${header.width}x${header.height}`,
          );
        }
      }

      if (!fullBleed) {
        if (!header.hasAlpha) {
          violations.push(`${asset.id} (${normRel}): missing Alpha channel in ${header.format.toUpperCase()} header (opaque background)`);
        } else if (!headersOnly) {
          if (ext === '.png') {
            const decoded = tryDecodePng(bytes);
            if (decoded) {
              for (const issue of inspectSpritePixels(decoded.rgba, decoded.width, decoded.height, asset.allowEdgeBleed === true)) {
                violations.push(`${asset.id} (${normRel}): ${issue}`);
              }
            }
          } else if (ext === '.webp') {
            webpPixelQueue.push({ asset, normRel, bytes, width: header.width, height: header.height });
          }
        }
      }
    }
    verifiedCount += 1;
  }

  if (!headersOnly && webpPixelQueue.length > 0) {
    const chromium = await resolveChromium(project);
    if (!chromium) {
      throw new Error('Playwright Chromium is required for WebP pixel alpha/clipping inspection (or pass --headers-only true)');
    }
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      for (const item of webpPixelQueue) {
        const dataUrl = `data:image/webp;base64,${item.bytes.toString('base64')}`;
        const base64Rgba = await page.evaluate(async ({ url, w, h }) => {
          const img = new Image();
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = () => reject(new Error('WebP decode failed in browser'));
            img.src = url;
          });
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0);
          const { data } = ctx.getImageData(0, 0, w, h);
          let binary = '';
          const chunk = 0x8000;
          for (let i = 0; i < data.length; i += chunk) binary += String.fromCharCode(...data.subarray(i, i + chunk));
          return btoa(binary);
        }, { url: dataUrl, w: item.width, h: item.height });
        const rgba = new Uint8Array(Buffer.from(base64Rgba, 'base64'));
        for (const issue of inspectSpritePixels(rgba, item.width, item.height, item.asset.allowEdgeBleed === true)) {
          violations.push(`${item.asset.id} (${item.normRel}): ${issue}`);
        }
      }
    } finally {
      await browser.close();
    }
  }

  if (await exists(assetsDir)) {
    const diskFiles = await walk(assetsDir, []);
    for (const diskFile of diskFiles) {
      const rel = path.relative(publicRoot, diskFile).split(path.sep).join('/');
      if (!registeredPaths.has(rel.toLowerCase())) {
        violations.push(`Orphan unregistered file on disk: public/${rel} (add to assets.manifest.json or delete)`);
      }
    }
  }

  if (totalBytes > maxTotalBytes) {
    violations.push(`Total assets size ${totalBytes} bytes exceeds budget ${maxTotalBytes} bytes`);
  }

  const report = {
    project: path.basename(project),
    mode,
    manifestCount: manifest.assets.length,
    verifiedCount,
    totalBytes,
    maxTotalBytes,
    violations,
  };
  console.log(JSON.stringify(report, null, 2));
  if (violations.length > 0) {
    throw new Error(`Asset verification failed with ${violations.length} violation(s)`);
  }
  return report;
}

if (isMain(import.meta.url)) {
  await cli(() => verifyAssets(parseArgs(process.argv.slice(2), [
    'app', 'project', 'manifest', 'mode', 'headers-only', 'max-total-bytes',
  ])));
}
