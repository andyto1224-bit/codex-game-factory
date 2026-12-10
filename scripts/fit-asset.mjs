import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { ROOT, cli, exists, isMain, parseArgs, projectPath, readJson, safePath } from './lib/common.mjs';
import { encodeRgbaPng, tryDecodePng } from './compare-mockup.mjs';

function resizeNearestRgba(src, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) return src;
  const dst = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * (srcH / dstH)));
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * (srcW / dstW)));
      const sOff = (sy * srcW + sx) * 4;
      const dOff = (y * dstW + x) * 4;
      dst[dOff] = src[sOff];
      dst[dOff + 1] = src[sOff + 1];
      dst[dOff + 2] = src[sOff + 2];
      dst[dOff + 3] = src[sOff + 3];
    }
  }
  return dst;
}

/**
 * 商业级预乘 Alpha 精确面积积分重采样（Premultiplied-Alpha Analytic Box/Area Integration + Unsharp Mask）：
 * - 彻底解决 1024×1024 大幅缩小至 96px~192px 时普通双线性插值跳过 85%+ 像素导致的阶梯狗牙锯齿；
 * - 全程在 (R*A, G*A, B*A, A) 预乘空间积分，A=0 透明区权重严格为 0，绝不向深色描边渗入白色杂边；
 * - 大幅降采样（>1.8x）后对不透明主体内部施加轻度细节微锐化，保持牌面花纹/文字笔锋锐利且不破坏外缘平滑抗锯齿。
 */
export function resamplePremultipliedRgba(src, srcW, srcH, dstW, dstH, sharpen = true) {
  if (srcW === dstW && srcH === dstH) return new Uint8Array(src);
  const dst = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  if (scaleX <= 1 && scaleY <= 1) {
    // 放大路径：预乘 Alpha 双线性插值，防止透明边界渗色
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
        const idx = [(y0 * srcW + x0) * 4, (y0 * srcW + x1) * 4, (y1 * srcW + x0) * 4, (y1 * srcW + x1) * 4];
        const w = [(1 - wx) * (1 - wy), wx * (1 - wy), (1 - wx) * wy, wx * wy];
        let pr = 0; let pg = 0; let pb = 0; let pa = 0;
        for (let k = 0; k < 4; k += 1) {
          const a = (src[idx[k] + 3] / 255) * w[k];
          pr += src[idx[k]] * a;
          pg += src[idx[k] + 1] * a;
          pb += src[idx[k] + 2] * a;
          pa += a;
        }
        const out = (y * dstW + x) * 4;
        if (pa > 1e-5) {
          dst[out] = Math.min(255, Math.max(0, Math.round(pr / pa)));
          dst[out + 1] = Math.min(255, Math.max(0, Math.round(pg / pa)));
          dst[out + 2] = Math.min(255, Math.max(0, Math.round(pb / pa)));
          dst[out + 3] = Math.min(255, Math.max(0, Math.round(pa * 255)));
        }
      }
    }
    return dst;
  }

  // 降采样路径：精确计算每个目标像素覆盖的源图像矩形面积权重，100% 积分所有源像素能量
  const filterScaleX = Math.max(1, scaleX);
  const filterScaleY = Math.max(1, scaleY);
  for (let y = 0; y < dstH; y += 1) {
    const srcY0 = y * scaleY;
    const srcY1 = srcY0 + filterScaleY;
    const iy0 = Math.max(0, Math.floor(srcY0));
    const iy1 = Math.min(srcH - 1, Math.ceil(srcY1) - 1);
    for (let x = 0; x < dstW; x += 1) {
      const srcX0 = x * scaleX;
      const srcX1 = srcX0 + filterScaleX;
      const ix0 = Math.max(0, Math.floor(srcX0));
      const ix1 = Math.min(srcW - 1, Math.ceil(srcX1) - 1);

      let sumArea = 0;
      let sumAlphaArea = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;

      for (let sy = iy0; sy <= iy1; sy += 1) {
        const wy = Math.min(sy + 1, srcY1) - Math.max(sy, srcY0);
        if (wy <= 0) continue;
        const rowBase = sy * srcW;
        for (let sx = ix0; sx <= ix1; sx += 1) {
          const wx = Math.min(sx + 1, srcX1) - Math.max(sx, srcX0);
          if (wx <= 0) continue;
          const area = wx * wy;
          const off = (rowBase + sx) * 4;
          const aNorm = src[off + 3] / 255;
          const wa = area * aNorm;
          sumArea += area;
          sumAlphaArea += wa;
          sumR += src[off] * wa;
          sumG += src[off + 1] * wa;
          sumB += src[off + 2] * wa;
        }
      }

      const out = (y * dstW + x) * 4;
      if (sumAlphaArea > 1e-5 && sumArea > 0) {
        dst[out] = Math.min(255, Math.max(0, Math.round(sumR / sumAlphaArea)));
        dst[out + 1] = Math.min(255, Math.max(0, Math.round(sumG / sumAlphaArea)));
        dst[out + 2] = Math.min(255, Math.max(0, Math.round(sumB / sumAlphaArea)));
        dst[out + 3] = Math.min(255, Math.max(0, Math.round((sumAlphaArea / sumArea) * 255)));
      }
    }
  }

  // 对 >1.8x 降采样的内部全不透明区域施加轻度 Unsharp Mask（0.16），恢复细线条清晰度且不触碰外缘 Alpha 抗锯齿带
  if (sharpen && Math.max(scaleX, scaleY) > 1.8 && dstW >= 16 && dstH >= 16) {
    const amount = 0.16;
    const sharpened = new Uint8Array(dst);
    for (let y = 1; y < dstH - 1; y += 1) {
      for (let x = 1; x < dstW - 1; x += 1) {
        const c = (y * dstW + x) * 4;
        if (dst[c + 3] < 245) continue;
        const top = ((y - 1) * dstW + x) * 4;
        const bot = ((y + 1) * dstW + x) * 4;
        const lft = (y * dstW + (x - 1)) * 4;
        const rgt = (y * dstW + (x + 1)) * 4;
        if (dst[top + 3] < 220 || dst[bot + 3] < 220 || dst[lft + 3] < 220 || dst[rgt + 3] < 220) continue;
        for (let ch = 0; ch < 3; ch += 1) {
          const avg = (dst[top + ch] + dst[bot + ch] + dst[lft + ch] + dst[rgt + ch]) * 0.25;
          const val = Math.round(dst[c + ch] + (dst[c + ch] - avg) * amount);
          sharpened[c + ch] = val < 0 ? 0 : (val > 255 ? 255 : val);
        }
      }
    }
    return sharpened;
  }
  return dst;
}

/**
 * 从画布四边发起 BFS 泛洪抠底 + 2px 连续 Smoothstep 抗锯齿软遮罩 + 边缘背景色去污（Color Decontamination）：
 * - 保护角色闭合描边内部的白色高光/眼白不被误删；
 * - 彻底剥离描边外缘混入的白色/浅色背景成分，消除一刀切阶梯锯齿与白毛边。
 */
export function removeCornerBackground(rgba, width, height, mode = 'corner', tolerance = 28) {
  const out = new Uint8Array(rgba);
  if (!mode || mode === 'none') return out;

  const seeds = [];
  if (mode === 'white') seeds.push([255, 255, 255]);
  else if (mode === 'black') seeds.push([0, 0, 0]);
  else if (mode === 'corner') {
    const sampleCoords = [
      [0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1],
      [Math.min(width - 1, 4), 0], [0, Math.min(height - 1, 4)],
    ];
    for (const [sx, sy] of sampleCoords) {
      const off = (sy * width + sx) * 4;
      if (out[off + 3] <= 16) continue;
      const candidate = [out[off], out[off + 1], out[off + 2]];
      if (!seeds.some((s) => Math.max(Math.abs(s[0] - candidate[0]), Math.abs(s[1] - candidate[1]), Math.abs(s[2] - candidate[2])) <= 12)) {
        seeds.push(candidate);
      }
    }
    if (seeds.length === 0) return out;
  } else {
    throw new Error(`Invalid --remove-bg mode: ${mode} (expected none, corner, white, black)`);
  }

  const nearestSeedAndDist = (off) => {
    const r = out[off];
    const g = out[off + 1];
    const b = out[off + 2];
    let bestSeed = seeds[0];
    let bestDist = Infinity;
    for (const s of seeds) {
      const d = Math.max(Math.abs(r - s[0]), Math.abs(g - s[1]), Math.abs(b - s[2]));
      if (d < bestDist) {
        bestDist = d;
        bestSeed = s;
      }
    }
    return { seed: bestSeed, dist: bestDist };
  };

  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const tryEnqueue = (x, y) => {
    const idx = y * width + x;
    if (visited[idx]) return;
    const off = idx * 4;
    if (out[off + 3] <= 16 || nearestSeedAndDist(off).dist <= tolerance) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x += 1) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const off = idx * 4;
    out[off] = 0;
    out[off + 1] = 0;
    out[off + 2] = 0;
    out[off + 3] = 0;
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) tryEnqueue(x - 1, y);
    if (x + 1 < width) tryEnqueue(x + 1, y);
    if (y > 0) tryEnqueue(x, y - 1);
    if (y + 1 < height) tryEnqueue(x, y + 1);
  }

  // 对紧邻背景外缘的 2px 抗锯齿过渡带计算连续 Smoothstep Alpha 并执行前景色彩去污（剥离白底混色）
  const rampMax = Math.max(tolerance + 18, Math.round(tolerance * 2.5));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (visited[idx]) continue;
      let minBgDist = 3;
      for (let dy = -2; dy <= 2; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width || !visited[ny * width + nx]) continue;
          const cheb = Math.max(Math.abs(dx), Math.abs(dy));
          if (cheb < minBgDist) minBgDist = cheb;
        }
      }
      if (minBgDist > 2) continue;
      const off = idx * 4;
      const { seed, dist } = nearestSeedAndDist(off);
      if (dist >= rampMax) continue;
      const rawT = Math.max(0, Math.min(1, (dist - tolerance) / Math.max(1, rampMax - tolerance)));
      const smoothT = rawT * rawT * (3 - 2 * rawT);
      const distFloor = minBgDist === 2 ? Math.max(smoothT, 0.55) : smoothT;
      const newAlpha = Math.round(out[off + 3] * distFloor);
      out[off + 3] = newAlpha;
      if (newAlpha > 0 && newAlpha < 248) {
        const aFactor = Math.max(0.2, newAlpha / 255);
        for (let ch = 0; ch < 3; ch += 1) {
          const decontam = Math.round((out[off + ch] - seed[ch] * (1 - aFactor)) / aFactor);
          out[off + ch] = decontam < 0 ? 0 : (decontam > 255 ? 255 : decontam);
        }
      }
    }
  }
  return out;
}

/** 扫描非透明主体的紧密像素包围盒 [minX, minY, maxX, maxY]。 */
export function findAlphaBounds(rgba, width, height, alphaThreshold = 16) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    throw new Error('Empty transparent image: no pixels found above alpha threshold');
  }
  return { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * 将源 RGBA 图像确定性地定寸至目标 dstW × dstH 画布：
 * - contain（默认，用于精灵/Logo/图标）：按主体包围盒等比缩放，四周强制保留 padding 透明安全边距，绝不拉伸变形；
 * - cover（用于 bleed 全出血背景）：等比铺满目标画布并居中裁切多余边缘，输出不透明底图。
 */
export function fitRgbaToCanvas(srcRgba, srcW, srcH, {
  dstW,
  dstH,
  mode = 'contain',
  padding = 0.08,
  alphaThreshold = 16,
  scaleMode = 'linear',
  bounds = null,
}) {
  const resizeFn = scaleMode === 'nearest' ? resizeNearestRgba : resamplePremultipliedRgba;
  if (mode === 'cover') {
    const scale = Math.max(dstW / srcW, dstH / srcH);
    const scaledW = Math.max(dstW, Math.round(srcW * scale));
    const scaledH = Math.max(dstH, Math.round(srcH * scale));
    const scaled = resizeFn(srcRgba, srcW, srcH, scaledW, scaledH);
    const cropX = Math.floor((scaledW - dstW) / 2);
    const cropY = Math.floor((scaledH - dstH) / 2);
    const out = new Uint8Array(dstW * dstH * 4);
    for (let y = 0; y < dstH; y += 1) {
      for (let x = 0; x < dstW; x += 1) {
        const sOff = ((y + cropY) * scaledW + (x + cropX)) * 4;
        const dOff = (y * dstW + x) * 4;
        const a = scaled[sOff + 3] / 255;
        out[dOff] = Math.round(scaled[sOff] * a + 255 * (1 - a));
        out[dOff + 1] = Math.round(scaled[sOff + 1] * a + 255 * (1 - a));
        out[dOff + 2] = Math.round(scaled[sOff + 2] * a + 255 * (1 - a));
        out[dOff + 3] = 255;
      }
    }
    return { rgba: out, bounds: { minX: 0, minY: 0, maxX: srcW - 1, maxY: srcH - 1, width: srcW, height: srcH } };
  }

  const box = bounds ?? findAlphaBounds(srcRgba, srcW, srcH, alphaThreshold);
  const cropped = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y += 1) {
    const sy = box.minY + y;
    if (sy < 0 || sy >= srcH) continue;
    for (let x = 0; x < box.width; x += 1) {
      const sx = box.minX + x;
      if (sx < 0 || sx >= srcW) continue;
      const sOff = (sy * srcW + sx) * 4;
      const dOff = (y * box.width + x) * 4;
      cropped[dOff] = srcRgba[sOff];
      cropped[dOff + 1] = srcRgba[sOff + 1];
      cropped[dOff + 2] = srcRgba[sOff + 2];
      cropped[dOff + 3] = srcRgba[sOff + 3];
    }
  }

  const innerW = Math.max(1, Math.round(dstW * (1 - padding * 2)));
  const innerH = Math.max(1, Math.round(dstH * (1 - padding * 2)));
  const scale = Math.min(innerW / box.width, innerH / box.height);
  const scaledW = Math.max(1, Math.min(dstW, Math.round(box.width * scale)));
  const scaledH = Math.max(1, Math.min(dstH, Math.round(box.height * scale)));
  const scaled = resizeFn(cropped, box.width, box.height, scaledW, scaledH);

  const offsetX = Math.floor((dstW - scaledW) / 2);
  const offsetY = Math.floor((dstH - scaledH) / 2);
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < scaledH; y += 1) {
    for (let x = 0; x < scaledW; x += 1) {
      const sOff = (y * scaledW + x) * 4;
      const dOff = ((y + offsetY) * dstW + (x + offsetX)) * 4;
      out[dOff] = scaled[sOff];
      out[dOff + 1] = scaled[sOff + 1];
      out[dOff + 2] = scaled[sOff + 2];
      out[dOff + 3] = scaled[sOff + 3];
    }
  }
  return { rgba: out, bounds: box, placed: { x: offsetX, y: offsetY, width: scaledW, height: scaledH } };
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
  throw new Error('Playwright Chromium is required to decode/encode WebP images; install dependencies first');
}

function parseNumber(raw, name, min, max, integer = false) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max || (integer && !Number.isInteger(num))) {
    throw new Error(`Invalid --${name}: expected ${integer ? 'integer' : 'number'} in [${min}, ${max}]`);
  }
  return num;
}

/**
 * 确定性素材抠底、等比居中留边与精确像素定寸工具：
 * 支持按清单 --id 自动读取目标像素尺寸与输出路径，或通过 --group 对同组皮肤/表情做联合包围盒逐像素对齐。
 */
export async function fitAsset(args) {
  const project = await projectPath(args);
  if (args.group && (args.in || args.out || args.id)) {
    throw new Error('Use either --group <json> or single asset arguments (--in with --id or --out/--width/--height)');
  }

  const manifestFile = await safePath(project, args.manifest ?? 'assets.manifest.json');
  const manifest = (await exists(manifestFile)) ? await readJson(manifestFile) : null;
  const findManifestEntry = (id) => {
    const entry = manifest?.assets?.find((item) => item.id === id);
    if (!entry) throw new Error(`Asset id not found in manifest: ${id}`);
    return entry;
  };

  const defaultPadding = args.padding !== undefined ? parseNumber(args.padding, 'padding', 0, 0.45) : 0.08;
  const alphaThreshold = args['alpha-threshold'] !== undefined ? parseNumber(args['alpha-threshold'], 'alpha-threshold', 0, 254, true) : 16;
  const removeBg = args['remove-bg'] ?? 'none';
  const bgTolerance = args['bg-tolerance'] !== undefined ? parseNumber(args['bg-tolerance'], 'bg-tolerance', 0, 128, true) : 28;
  const quality = args.quality !== undefined ? parseNumber(args.quality, 'quality', 0.1, 1) : 0.92;

  let tasks = [];
  let lockUnionBounds = false;

  if (args.group) {
    const groupConfig = await readJson(await safePath(project, args.group));
    if (!Array.isArray(groupConfig.items) || groupConfig.items.length === 0) {
      throw new Error('Expected non-empty items array in --group JSON');
    }
    lockUnionBounds = groupConfig.alignUnion !== false;
    const grpPadding = groupConfig.padding !== undefined ? parseNumber(groupConfig.padding, 'padding', 0, 0.45) : defaultPadding;
    const grpRemoveBg = groupConfig.removeBg ?? removeBg;
    for (const item of groupConfig.items) {
      if (!item || typeof item.in !== 'string') throw new Error('Each group item must specify "in" path');
      let dstW;
      let dstH;
      let outRel;
      let mode = item.mode ?? groupConfig.mode ?? 'contain';
      let scaleMode = item.scaleMode ?? groupConfig.scaleMode ?? 'linear';
      if (item.id) {
        const entry = findManifestEntry(item.id);
        const texScale = entry.textureScale ?? 1;
        dstW = entry.sourceWidth ?? entry.width * texScale;
        dstH = entry.sourceHeight ?? entry.height * texScale;
        outRel = item.out ?? path.posix.join('public', entry.path);
        if (entry.bleed === true || entry.id === 'background') mode = 'cover';
        if (entry.scaleMode) scaleMode = entry.scaleMode;
      } else {
        if (!item.out) throw new Error('Group item without "id" must specify "out"');
        dstW = parseNumber(item.width ?? groupConfig.width, 'width', 1, 4096, true);
        dstH = parseNumber(item.height ?? groupConfig.height, 'height', 1, 4096, true);
        outRel = item.out;
      }
      tasks.push({
        id: item.id ?? path.basename(outRel, path.extname(outRel)),
        inFile: await safePath(project, item.in),
        outFile: await safePath(project, outRel),
        outRel,
        dstW,
        dstH,
        mode,
        scaleMode,
        padding: item.padding !== undefined ? parseNumber(item.padding, 'padding', 0, 0.45) : grpPadding,
        removeBg: item.removeBg ?? grpRemoveBg,
      });
    }
  } else {
    if (!args.in) throw new Error('Required: --in <raw-image-path> (or --group <json>)');
    let dstW;
    let dstH;
    let outRel;
    let mode = args.mode ?? 'contain';
    let scaleMode = args['scale-mode'] ?? 'linear';
    if (args.id) {
      const entry = findManifestEntry(args.id);
      const texScale = entry.textureScale ?? 1;
      dstW = args.width ? parseNumber(args.width, 'width', 1, 4096, true) : (entry.sourceWidth ?? entry.width * texScale);
      dstH = args.height ? parseNumber(args.height, 'height', 1, 4096, true) : (entry.sourceHeight ?? entry.height * texScale);
      outRel = args.out ?? path.posix.join('public', entry.path);
      if (!args.mode && (entry.bleed === true || entry.id === 'background')) mode = 'cover';
      if (!args['scale-mode'] && entry.scaleMode) scaleMode = entry.scaleMode;
    } else {
      if (!args.out || !args.width || !args.height) {
        throw new Error('Without --id, you must specify --out, --width and --height');
      }
      dstW = parseNumber(args.width, 'width', 1, 4096, true);
      dstH = parseNumber(args.height, 'height', 1, 4096, true);
      outRel = args.out;
    }
    tasks = [{
      id: args.id ?? path.basename(outRel, path.extname(outRel)),
      inFile: await safePath(project, args.in),
      outFile: await safePath(project, outRel),
      outRel,
      dstW,
      dstH,
      mode,
      scaleMode,
      padding: defaultPadding,
      removeBg,
    }];
  }

  for (const task of tasks) {
    if (!await exists(task.inFile)) throw new Error(`Input image not found: ${path.relative(project, task.inFile)}`);
    const outExt = path.extname(task.outFile).toLowerCase();
    if (!['.webp', '.png'].includes(outExt)) {
      throw new Error(`Unsupported output extension ${outExt} (expected .webp or .png)`);
    }
  }

  const needsBrowser = tasks.some((task) => {
    const inExt = path.extname(task.inFile).toLowerCase();
    const outExt = path.extname(task.outFile).toLowerCase();
    return inExt !== '.png' || outExt === '.webp';
  });

  let browser = null;
  let page = null;
  try {
    const decodedInputs = [];
    for (const task of tasks) {
      const bytes = await readFile(task.inFile);
      let decoded = path.extname(task.inFile).toLowerCase() === '.png' ? tryDecodePng(bytes) : null;
      if (!decoded) {
        if (!page) {
          const chromium = await resolveChromium(project);
          browser = await chromium.launch();
          page = await browser.newPage();
        }
        const ext = path.extname(task.inFile).toLowerCase();
        const mime = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml' }[ext] ?? 'application/octet-stream';
        const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
        const raw = await page.evaluate(async (url) => {
          const img = new Image();
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = () => reject(new Error('Failed to decode raw asset in Chromium'));
            img.src = url;
          });
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const { data } = ctx.getImageData(0, 0, w, h);
          let binary = '';
          const chunk = 0x8000;
          for (let i = 0; i < data.length; i += chunk) binary += String.fromCharCode(...data.subarray(i, i + chunk));
          return { width: w, height: h, base64: btoa(binary) };
        }, dataUrl);
        decoded = { width: raw.width, height: raw.height, rgba: new Uint8Array(Buffer.from(raw.base64, 'base64')) };
      }
      const cleaned = removeCornerBackground(decoded.rgba, decoded.width, decoded.height, task.removeBg, bgTolerance);
      decodedInputs.push({ width: decoded.width, height: decoded.height, rgba: cleaned });
    }

    let sharedBounds = null;
    if (lockUnionBounds && tasks.length > 1 && tasks.every((t) => t.mode === 'contain')) {
      const firstW = decodedInputs[0].width;
      const firstH = decodedInputs[0].height;
      if (decodedInputs.every((d) => d.width === firstW && d.height === firstH)) {
        let minX = firstW;
        let minY = firstH;
        let maxX = -1;
        let maxY = -1;
        for (const item of decodedInputs) {
          const b = findAlphaBounds(item.rgba, item.width, item.height, alphaThreshold);
          if (b.minX < minX) minX = b.minX;
          if (b.minY < minY) minY = b.minY;
          if (b.maxX > maxX) maxX = b.maxX;
          if (b.maxY > maxY) maxY = b.maxY;
        }
        sharedBounds = { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 };
      }
    }

    const outputs = [];
    for (let i = 0; i < tasks.length; i += 1) {
      const task = tasks[i];
      const input = decodedInputs[i];
      const fitted = fitRgbaToCanvas(input.rgba, input.width, input.height, {
        dstW: task.dstW,
        dstH: task.dstH,
        mode: task.mode,
        padding: task.padding,
        alphaThreshold,
        scaleMode: task.scaleMode,
        bounds: sharedBounds,
      });

      const outExt = path.extname(task.outFile).toLowerCase();
      let encoded;
      if (outExt === '.png') {
        encoded = encodeRgbaPng(task.dstW, task.dstH, fitted.rgba);
      } else {
        if (!page) {
          const chromium = await resolveChromium(project);
          browser = await chromium.launch();
          page = await browser.newPage();
        }
        const pngBase64 = encodeRgbaPng(task.dstW, task.dstH, fitted.rgba).toString('base64');
        const webpBase64 = await page.evaluate(async ({ pngUrl, w, h, q }) => {
          const img = new Image();
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = () => reject(new Error('Failed to load intermediate PNG'));
            img.src = pngUrl;
          });
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0);
          const dataUrl = canvas.toDataURL('image/webp', q);
          return dataUrl.slice(dataUrl.indexOf(',') + 1);
        }, { pngUrl: `data:image/png;base64,${pngBase64}`, w: task.dstW, h: task.dstH, q: quality });
        encoded = Buffer.from(webpBase64, 'base64');
      }

      await mkdir(path.dirname(task.outFile), { recursive: true });
      await writeFile(task.outFile, encoded);
      outputs.push({
        id: task.id,
        out: task.outRel.split(path.sep).join('/'),
        width: task.dstW,
        height: task.dstH,
        bytes: encoded.length,
        mode: task.mode,
      });
    }

    const summary = { project: path.basename(project), fitted: outputs.length, unionAligned: Boolean(sharedBounds), outputs };
    console.log(JSON.stringify(summary, null, 2));
    return summary;
  } finally {
    if (needsBrowser || browser) await browser?.close();
  }
}

if (isMain(import.meta.url)) {
  await cli(() => fitAsset(parseArgs(process.argv.slice(2), [
    'app', 'project', 'manifest', 'id', 'in', 'out', 'width', 'height',
    'padding', 'alpha-threshold', 'remove-bg', 'bg-tolerance', 'quality', 'mode', 'scale-mode', 'group',
  ])));
}
