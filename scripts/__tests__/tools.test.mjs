import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, appPath, contained, exists } from '../lib/common.mjs';
import { initProject } from '../init-project.mjs';
import { generateAssets } from '../gen-placeholder-assets.mjs';
import { auditProject } from '../audit-perf.mjs';
import { compareMockup, encodeRgbaPng, tryDecodePng } from '../compare-mockup.mjs';
import { fitAsset } from '../fit-asset.mjs';
import { parseWebpHeader, verifyAssets } from '../verify-assets.mjs';
import os from 'node:os';
import { auditSingleRelease } from '../audit-release.mjs';
import { splitGamePack } from '../split-game-pack.mjs';

const names = [];
let sequence = 0;
async function fixture() {
  const name = `_tools-${process.pid}-${sequence++}`;
  names.push(name);
  const directory = await appPath(name);
  await mkdir(directory, { recursive: true });
  return { name, directory };
}
after(async () => {
  for (const name of names) {
    const directory = await appPath(name);
    await rm(contained(path.join(ROOT, 'apps'), directory), { recursive: true, force: true });
  }
});

test('scaffold preserves approved artifacts, changes package name and skips caches', async () => {
  const { name, directory } = await fixture();
  await mkdir(path.join(directory, '_artifacts'));
  await writeFile(path.join(directory, '_artifacts', '01_GDD.md'), '# approved');
  await initProject({ name, skills: 'puzzle,roguelike,arcade-action,io-arena,tower-defense,physics-puzzle,procedural-level-design,pixel-art-assets' });
  assert.equal(JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8')).name, `@factory/${name}`);
  assert.equal(await readFile(path.join(directory, '_artifacts', '01_GDD.md'), 'utf8'), '# approved');
  const localAgents = await readFile(path.join(directory, 'AGENTS.md'), 'utf8');
  assert.match(localAgents, /\.\.\/\.\.\/skills\/polish\/master-mockup-fidelity\.md/);
  assert.match(localAgents, /\.\.\/\.\.\/skills\/genres\/puzzle\.md/);
  assert.match(localAgents, /\.\.\/\.\.\/skills\/genres\/arcade-action\.md/);
  assert.match(localAgents, /\.\.\/\.\.\/skills\/genres\/tower-defense\.md/);
  assert.match(localAgents, /\.\.\/\.\.\/skills\/genres\/procedural-level-design\.md/);
  assert.match(localAgents, /\.\.\/\.\.\/skills\/genres\/pixel-art-assets\.md/);
  assert.equal(await exists(path.join(directory, 'node_modules')), false);
  assert.equal(await exists(path.join(directory, 'dist')), false);
  await assert.rejects(initProject({ name }), /refusing to overwrite/);
  await assert.rejects(initProject({ name: '../escape' }), /slug/);
  await assert.rejects(initProject({ name: '_unused', skills: '../escape' }), /Unknown genre/);
  await assert.rejects(initProject({ name: '_unused', template: 'threejs-ts' }), /Only/);
});

test('scaffold creates artifacts even if the destination was an empty directory', async () => {
  const { name, directory } = await fixture();
  await initProject({ name });
  assert.equal(await exists(path.join(directory, '_artifacts')), true);
});

test('asset generator defaults to transparent WebP, supports SVG/PNG, escapes XML, preserves replacements and rejects traversal', async () => {
  const { name, directory } = await fixture();
  const webpSprite = { id: 'orb', path: 'assets/orb.webp', width: 90, height: 90, anchor: [0.5, 0.5], textureScale: 2, color: '#ffcc4d' };
  const webpBg = { id: 'background', path: 'assets/bg.webp', width: 1280, height: 720, anchor: [0.5, 0.5], bleed: true, color: '#d9efff' };
  const svgAsset = { id: 'icon', path: 'assets/icon.svg', width: 80, height: 120, anchor: [0.5, 0.5], label: '<safe & sound>' };
  const pngAsset = { id: 'hero', path: 'assets/hero.png', width: 64, height: 96, anchor: [0.5, 0.5], scaleMode: 'linear', textureScale: 2, color: '#4285f4' };
  const save = (assets) => writeFile(path.join(directory, 'assets.manifest.json'), JSON.stringify({ version: 1, assets }));
  await save([webpSprite, webpBg, svgAsset, pngAsset]);
  assert.equal(await generateAssets({ app: name }), 4);
  const webpFile = path.join(directory, 'public', 'assets', 'orb.webp');
  const webpBgFile = path.join(directory, 'public', 'assets', 'bg.webp');
  const svgFile = path.join(directory, 'public', 'assets', 'icon.svg');
  const pngFile = path.join(directory, 'public', 'assets', 'hero.png');
  const webp = await readFile(webpFile);
  assert.equal(webp.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(webp.subarray(8, 16).toString('ascii'), 'WEBPVP8L');
  assert.equal(webp[20], 0x2f);
  const vp8lHeader = webp.readUInt32LE(21);
  assert.equal((vp8lHeader & 0x3fff) + 1, 180); // 90 * textureScale(2)
  assert.equal(((vp8lHeader >>> 14) & 0x3fff) + 1, 180);
  assert.equal((vp8lHeader >>> 28) & 1, 1); // alpha_is_used = 1 (transparent WebP)
  const bgBytes = await readFile(webpBgFile);
  assert.equal((bgBytes.readUInt32LE(21) >>> 28) & 1, 0); // full-bleed opaque WebP
  const svg = await readFile(svgFile, 'utf8');
  assert.match(svg, /width="80" height="120"/);
  assert.match(svg, /&lt;safe &amp; sound&gt;/);
  const png = await readFile(pngFile);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 128);
  assert.equal(png.readUInt32BE(20), 192);
  await writeFile(webpFile, 'production-webp');
  await writeFile(svgFile, 'production-art');
  await writeFile(pngFile, 'production-png');
  assert.equal(await generateAssets({ app: name }), 0);
  assert.equal(await readFile(webpFile, 'utf8'), 'production-webp');
  assert.equal(await readFile(svgFile, 'utf8'), 'production-art');
  assert.equal(await readFile(pngFile, 'utf8'), 'production-png');
  await save([{ ...webpSprite, path: 'assets/../../escape.webp' }]);
  await assert.rejects(generateAssets({ app: name }), /Invalid relative/);
  await save([{ ...webpSprite, path: 'assets/./orb.webp' }]);
  await assert.rejects(generateAssets({ app: name }), /Invalid relative/);
  await save([webpSprite, { ...webpSprite, id: 'other' }]);
  await assert.rejects(generateAssets({ app: name }), /Duplicate asset path/);
  await save([{ ...webpSprite, width: 0 }]);
  await assert.rejects(generateAssets({ app: name }), /dimensions/);
  assert.deepEqual((await readdir(path.join(directory, 'public', 'assets'))).sort(), ['bg.webp', 'hero.png', 'icon.svg', 'orb.webp']);
});

test('audit fails on transitive state violations, absolute paths, debug residue and byte budgets without false positives on slash text', async () => {
  const { name, directory } = await fixture();
  const state = path.join(directory, 'src', 'gameplay', 'state');
  await mkdir(state, { recursive: true });
  await mkdir(path.join(directory, 'dist'));
  await writeFile(path.join(directory, 'vite.config.ts'), "export default { base: './' };");
  await writeFile(path.join(directory, 'index.html'), '<script src="./src/main.ts"></script>');
  await writeFile(path.join(directory, 'dist', 'index.html'), '<script src="./main.js"></script>');
  await writeFile(path.join(directory, 'dist', 'main.js'), 'console.log("ok")');
  await writeFile(path.join(state, 'logic.ts'), "export const score: number = 0; export const sep = '/'; export const ratio = '/ 10';");
  const result = await auditProject({ app: name });
  assert.equal(result.violations.length, 0);
  await writeFile(path.join(directory, 'src', 'net.ts'), "export const run = () => fetch('/api/score');");
  await assert.rejects(auditProject({ app: name }), /audit failed/);
  await rm(path.join(directory, 'src', 'net.ts'));
  await writeFile(path.join(state, 'logic.ts'), "export { value } from '../../helper';");
  await writeFile(path.join(directory, 'src', 'helper.ts'), "import { Sprite } from 'pixi.js'; export const value = document.title;");
  await assert.rejects(auditProject({ app: name }), /audit failed/);
  await rm(path.join(directory, 'src', 'helper.ts'));
  await writeFile(path.join(state, 'logic.ts'), 'export const bad: any = "/assets/orb.svg";');
  await assert.rejects(auditProject({ app: name }), /audit failed/);
  await writeFile(path.join(state, 'logic.ts'), 'export const score = 0;');
  await writeFile(path.join(directory, 'dist', 'main.js'), 'window.__GAME_TEST__ = {};');
  await assert.rejects(auditProject({ app: name }), /audit failed/);
  await writeFile(path.join(directory, 'dist', 'main.js'), 'console.log("ok")');
  await writeFile(path.join(directory, 'src', 'blur.css'), '#ui-root { transform: translate3d(0, 0, 0) scale(1.5); }');
  await assert.rejects(auditProject({ app: name }), /audit failed/);
  await rm(path.join(directory, 'src', 'blur.css'));
  await assert.rejects(auditProject({ app: name, 'max-js-bytes': '1' }), /audit failed/);
  await assert.rejects(auditProject({ app: name, 'max-total-bytes': '1' }), /audit failed/);
});

test('mockup comparator localizes regional drift, writes onion/heatmap PNGs, enforces max-diff and rejects traversal', async () => {
  const { name, directory } = await fixture();
  await mkdir(path.join(directory, 'visual'), { recursive: true });
  await mkdir(path.join(directory, '_artifacts', '_screenshots', 'chromium'), { recursive: true });

  // 240x135 母图 vs 120x68 实机截图（验证跨分辨率缩放对齐 + 右下角局部色块偏差定位）
  const mockW = 240;
  const mockH = 135;
  const mockRgba = new Uint8Array(mockW * mockH * 4);
  for (let i = 0; i < mockW * mockH; i += 1) {
    mockRgba[i * 4] = 220;
    mockRgba[i * 4 + 1] = 240;
    mockRgba[i * 4 + 2] = 255;
    mockRgba[i * 4 + 3] = 255;
  }
  const actW = 120;
  const actH = 68;
  const actRgba = new Uint8Array(actW * actH * 4);
  for (let y = 0; y < actH; y += 1) {
    for (let x = 0; x < actW; x += 1) {
      const idx = (y * actW + x) * 4;
      const inBottomRight = x >= 90 && y >= 48;
      actRgba[idx] = inBottomRight ? 255 : 220;
      actRgba[idx + 1] = inBottomRight ? 40 : 240;
      actRgba[idx + 2] = inBottomRight ? 60 : 255;
      actRgba[idx + 3] = 255;
    }
  }
  await writeFile(path.join(directory, 'visual', 'P2_start.png'), encodeRgbaPng(mockW, mockH, mockRgba));
  await writeFile(path.join(directory, '_artifacts', '_screenshots', 'chromium', '01-start.png'), encodeRgbaPng(actW, actH, actRgba));

  const single = await compareMockup({
    app: name,
    mockup: 'visual/P2_start.png',
    actual: '_artifacts/_screenshots/chromium/01-start.png',
    width: '120',
    height: '68',
    'max-diff': '0.15',
  });
  assert.equal(single.compared, 1);
  assert.equal(single.violations.length, 0);
  assert.equal(single.results[0].worstRegions[0].region, 'bottom-right');
  assert.ok(single.results[0].worstRegions[0].diffRatio > 0.4);
  const onionDecoded = tryDecodePng(await readFile(path.join(directory, single.results[0].onionImage)));
  const stripDecoded = tryDecodePng(await readFile(path.join(directory, single.results[0].compareImage)));
  assert.equal(onionDecoded.width, 120);
  assert.equal(onionDecoded.height, 68);
  assert.equal(stripDecoded.width, 120 * 3 + 16);
  assert.equal(stripDecoded.height, 68);

  await writeFile(path.join(directory, 'visual', 'pairs.json'), JSON.stringify({
    width: 120,
    height: 68,
    pairs: [{ id: 'start', mockup: 'visual/P2_start.png', actual: '_artifacts/_screenshots/chromium/01-start.png', maxDiff: 0.01 }],
  }));
  await assert.rejects(compareMockup({ app: name, pairs: 'visual/pairs.json' }), /exceeded maxDiff/);
  await assert.rejects(compareMockup({
    app: name,
    mockup: '../escape.png',
    actual: '_artifacts/_screenshots/chromium/01-start.png',
  }), /child of/);
});

test('fit-asset removes corner background while preserving inner highlights, aligns groups and passes verify-assets gate', async () => {
  const { name, directory } = await fixture();
  await mkdir(path.join(directory, 'visual', 'raw'), { recursive: true });
  await writeFile(path.join(directory, 'assets.manifest.json'), JSON.stringify({
    version: 1,
    assets: [
      { id: 'background', path: 'assets/bg.png', width: 160, height: 90, textureScale: 2, anchor: [0.5, 0.5], bleed: true, color: '#d9efff' },
      { id: 'hero_a', path: 'assets/hero_a.png', width: 48, height: 48, textureScale: 2, anchor: [0.5, 0.5], color: '#ffcc4d' },
      { id: 'hero_b', path: 'assets/hero_b.png', width: 48, height: 48, sourceWidth: 96, sourceHeight: 96, anchor: [0.5, 0.5], color: '#3b8cff' },
    ],
  }));

  // 1. 生成白盒占位图：whitebox 模式通过，但 production 模式必须拦截未替换占位图
  await generateAssets({ app: name });
  const wbReport = await verifyAssets({ app: name, mode: 'whitebox', 'headers-only': 'true' });
  assert.equal(wbReport.violations.length, 0);
  await assert.rejects(verifyAssets({ app: name, mode: 'production', 'headers-only': 'true' }), /Asset verification failed/);

  // 2. 构造带纯白未抠底背景 + 海军蓝闭合描边 + 内部纯白高光眼点的 200x200 原图（模拟 AI 原图尺寸不对且带白底）
  const makeRawSprite = (bodyR, bodyG, bodyB, extraTop = 0) => {
    const w = 200;
    const h = 200;
    const buf = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const inBox = x >= 50 && x <= 150 && y >= (50 - extraTop) && y <= 150;
        const onOutline = inBox && (x <= 54 || x >= 146 || y <= (54 - extraTop) || y >= 146);
        const inEyeHighlight = x >= 92 && x <= 108 && y >= 92 && y <= 108;
        if (!inBox || inEyeHighlight) {
          buf[idx] = 255; buf[idx + 1] = 255; buf[idx + 2] = 255; buf[idx + 3] = 255;
        } else if (onOutline) {
          buf[idx] = 31; buf[idx + 1] = 45; buf[idx + 2] = 79; buf[idx + 3] = 255;
        } else {
          buf[idx] = bodyR; buf[idx + 1] = bodyG; buf[idx + 2] = bodyB; buf[idx + 3] = 255;
        }
      }
    }
    return encodeRgbaPng(w, h, buf);
  };
  await writeFile(path.join(directory, 'visual', 'raw', 'hero_a.png'), makeRawSprite(255, 180, 60, 0));
  await writeFile(path.join(directory, 'visual', 'raw', 'hero_b.png'), makeRawSprite(80, 180, 255, 20));

  // 构造 300x200 背景原图并按 --id 自动 cover 裁切为 160x90
  const rawBg = new Uint8Array(300 * 200 * 4);
  for (let i = 0; i < 300 * 200; i += 1) {
    rawBg[i * 4] = 190; rawBg[i * 4 + 1] = 230; rawBg[i * 4 + 2] = 255; rawBg[i * 4 + 3] = 255;
  }
  await writeFile(path.join(directory, 'visual', 'raw', 'bg.png'), encodeRgbaPng(300, 200, rawBg));
  await fitAsset({ app: name, id: 'background', in: 'visual/raw/bg.png' });

  // 同组联合包围盒定寸 + corner 泛洪去白底，输出精确 96x96
  await writeFile(path.join(directory, 'visual', 'raw', 'group.json'), JSON.stringify({
    padding: 0.1,
    removeBg: 'corner',
    items: [
      { id: 'hero_a', in: 'visual/raw/hero_a.png' },
      { id: 'hero_b', in: 'visual/raw/hero_b.png' },
    ],
  }));
  const grpResult = await fitAsset({ app: name, group: 'visual/raw/group.json' });
  assert.equal(grpResult.unionAligned, true);

  // 验证外圈白底已被抠成 Alpha=0，而闭合描边内部的纯白高光眼点（中心 48,48 附近）仍保持不透明 Alpha=255
  const heroADecoded = tryDecodePng(await readFile(path.join(directory, 'public', 'assets', 'hero_a.png')));
  assert.equal(heroADecoded.width, 96);
  assert.equal(heroADecoded.height, 96);
  assert.equal(heroADecoded.rgba[3], 0); // 左上角 (0,0) Alpha = 0
  const centerIdx = (51 * 96 + 48) * 4;
  assert.equal(heroADecoded.rgba[centerIdx], 255);
  assert.equal(heroADecoded.rgba[centerIdx + 3], 255); // 内部眼白未被误删

  // 3. 正式资产全部就位后，production 验收零违规通过
  const prodReport = await verifyAssets({ app: name, mode: 'production' });
  assert.equal(prodReport.violations.length, 0);

  // 3b. 验证 < @2x 欠分辨率贴图（如 48x48 逻辑只给 60x60 = 1.25x）在 production 模式下被拦截
  await writeFile(path.join(directory, 'assets.manifest.json'), JSON.stringify({
    version: 1,
    assets: [
      { id: 'background', path: 'assets/bg.png', width: 160, height: 90, textureScale: 2, anchor: [0.5, 0.5], bleed: true, color: '#d9efff' },
      { id: 'hero_a', path: 'assets/hero_a.png', width: 48, height: 48, sourceWidth: 60, sourceHeight: 60, anchor: [0.5, 0.5], color: '#ffcc4d' },
      { id: 'hero_b', path: 'assets/hero_b.png', width: 48, height: 48, sourceWidth: 96, sourceHeight: 96, anchor: [0.5, 0.5], color: '#3b8cff' },
    ],
  }));
  await fitAsset({ app: name, id: 'hero_a', in: 'visual/raw/hero_a.png', 'remove-bg': 'corner' });
  await assert.rejects(verifyAssets({ app: name, mode: 'production' }), /Asset verification failed/);

  // 恢复 @2x 清单继续后续负向断言
  await writeFile(path.join(directory, 'assets.manifest.json'), JSON.stringify({
    version: 1,
    assets: [
      { id: 'background', path: 'assets/bg.png', width: 160, height: 90, textureScale: 2, anchor: [0.5, 0.5], bleed: true, color: '#d9efff' },
      { id: 'hero_a', path: 'assets/hero_a.png', width: 48, height: 48, textureScale: 2, anchor: [0.5, 0.5], color: '#ffcc4d' },
      { id: 'hero_b', path: 'assets/hero_b.png', width: 48, height: 48, sourceWidth: 96, sourceHeight: 96, anchor: [0.5, 0.5], color: '#3b8cff' },
    ],
  }));

  // 4. 负向拦截断言：孤儿文件、错尺寸、贴边裁切、缺文件、VP8X 头解析
  const orphan = path.join(directory, 'public', 'assets', 'orphan.png');
  await writeFile(orphan, encodeRgbaPng(16, 16, new Uint8Array(16 * 16 * 4)));
  await assert.rejects(verifyAssets({ app: name, mode: 'production' }), /Asset verification failed/);
  await rm(orphan);

  // 写入满屏不透明贴边图触发假透明/裁边拦截，以及错尺寸拦截
  await writeFile(path.join(directory, 'public', 'assets', 'hero_a.png'), encodeRgbaPng(100, 100, new Uint8Array(100 * 100 * 4).fill(200)));
  await assert.rejects(verifyAssets({ app: name, mode: 'production' }), /Asset verification failed/);

  // 校验 VP8X 扩展 WebP 二进制头解析（1200x460 + Alpha bit 0x10）
  const vp8xBuf = Buffer.alloc(30);
  vp8xBuf.write('RIFF', 0, 'ascii');
  vp8xBuf.writeUInt32LE(22, 4);
  vp8xBuf.write('WEBP', 8, 'ascii');
  vp8xBuf.write('VP8X', 12, 'ascii');
  vp8xBuf.writeUInt32LE(10, 16);
  vp8xBuf[20] = 0x10; // Alpha flag
  vp8xBuf.writeUIntLE(1200 - 1, 24, 3);
  vp8xBuf.writeUIntLE(460 - 1, 27, 3);
  const parsedVp8x = parseWebpHeader(vp8xBuf);
  assert.deepEqual(parsedVp8x, { format: 'webp', chunkType: 'VP8X', width: 1200, height: 460, hasAlpha: true });
});

test('audit-release blocks registered trademarks, hardcoded ad scripts, duplicate SEO variants and low-value thin content', async () => {
  const { name, directory } = await fixture();
  await initProject({ name });
  // 刚初始化的项目内置 src/config/ads.ts 与受 ADS_ENABLED 保护的复活入口：无论 adsEnabled=true 还是 false 源码审计均零违规
  const cleanCheck = await auditSingleRelease(directory, { requireThumbnails: false });
  assert.equal(cleanCheck.passed, true);

  const meta = JSON.parse(await readFile(path.join(directory, 'game.meta.json'), 'utf8'));
  meta.adsEnabled = false;
  await writeFile(path.join(directory, 'game.meta.json'), JSON.stringify(meta, null, 2));
  const noAdGuardedCheck = await auditSingleRelease(directory, { requireThumbnails: false });
  assert.equal(noAdGuardedCheck.passed, true);

  // 若开发新功能时漏包 ADS_ENABLED（哪怕 adsEnabled=true），源码 AST 守卫（含 Canvas 视频角标贴图）必须当场拦截
  meta.adsEnabled = true;
  await writeFile(path.join(directory, 'game.meta.json'), JSON.stringify(meta, null, 2));
  await writeFile(
    path.join(directory, 'src', 'unguarded-ad.ts'),
    'export const icon = "assets/ui/icon_video_clapper.webp"; export async function leak(p: { showRewardedAd(s: string): Promise<unknown> }) { return p.showRewardedAd("shop"); }',
  );
  const unguardedCheck = await auditSingleRelease(directory, { requireThumbnails: false });
  assert.equal(unguardedCheck.passed, false);
  assert.equal(unguardedCheck.violations.filter((v) => v.includes('ADS_ENABLED')).length, 2);
  await rm(path.join(directory, 'src', 'unguarded-ad.ts'));

  // 第三方未知嵌入字体若无许可证说明必须拦截；同目录补上 OFL.txt 后立即放行
  await mkdir(path.join(directory, 'public', 'fonts'), { recursive: true });
  await writeFile(path.join(directory, 'public', 'fonts', 'custom-proprietary.woff2'), Buffer.from('font'));
  const fontFail = await auditSingleRelease(directory, { requireThumbnails: false });
  assert.equal(fontFail.passed, false);
  assert.equal(fontFail.violations.some((v) => v.includes('custom-proprietary.woff2')), true);
  await writeFile(path.join(directory, 'public', 'fonts', 'OFL.txt'), 'SIL Open Font License 1.1');
  const fontPass = await auditSingleRelease(directory, { requireThumbnails: false });
  assert.equal(fontPass.passed, true);
  await rm(path.join(directory, 'public', 'fonts'), { recursive: true, force: true });

  // 注入注册商标词 + 硬编码 AdSense ca-pub 账号，必须被同时精准捕获
  await writeFile(
    path.join(directory, 'src', 'bad.ts'),
    'export const label = "Super Tetris Mania"; export const ad = "ca-pub-1234567890123456";',
  );
  const badCheck = await auditSingleRelease(directory, { requireThumbnails: false });
  assert.equal(badCheck.passed, false);
  assert.equal(badCheck.violations.some((v) => v.includes('Tetris')), true);
  assert.equal(badCheck.violations.some((v) => v.includes('ca-pub')), true);
});

test('split-game-pack copies sealed games only, never touches mother originals, and preserves pack-owned compliance files', async () => {
  const g1 = await fixture();
  const g2 = await fixture();
  await initProject({ name: g1.name });
  await initProject({ name: g2.name });

  const makeWebp = (w, h) => {
    const buf = Buffer.alloc(30);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(22, 4);
    buf.write('WEBP', 8, 'ascii');
    buf.write('VP8X', 12, 'ascii');
    buf.writeUInt32LE(10, 16);
    buf[20] = 0x10;
    buf.writeUIntLE(w - 1, 24, 3);
    buf.writeUIntLE(h - 1, 27, 3);
    return buf;
  };

  const tmpRoot = path.join(os.tmpdir(), `pack-test-${process.pid}-${Date.now()}`);
  const destDir = path.join(tmpRoot, 'games-pack-01');
  const motherMainBefore = await readFile(path.join(g1.directory, 'src', 'main.ts'), 'utf8');

  try {
    // 1. 未封版（Stage 3 WAITING_FOR_HUMAN_GATE_2）必须被自动拦截，禁止误入分片仓
    await writeFile(path.join(g1.directory, '_artifacts', 'STATUS.md'), '# STATUS\n- 当前阶段：Stage 3 · WAITING_FOR_HUMAN_GATE_2\n');
    await assert.rejects(splitGamePack({ pack: 'games-pack-01', app: g1.name, dest: destDir }), /NOT completed Stage 4 final seal/);

    // 2. 封版后复制入仓：母仓未做合规也允许复制，但分仓副本上列出合规待办（缺缩略图等）
    await writeFile(path.join(g1.directory, '_artifacts', 'STATUS.md'), '# STATUS\n- 当前阶段：Stage 4 · Step 09–11 正式封版完成\n');
    const res1 = await splitGamePack({ pack: 'games-pack-01', app: g1.name, dest: destDir });
    assert.equal(res1.mode, 'initial');
    assert.equal(res1.totalGamesInPack, 1);
    assert.ok(Array.isArray(res1.complianceTodo[g1.name]) && res1.complianceTodo[g1.name].length > 0);

    // 3. 模拟在分仓副本里完成合规：补缩略图 + 写入分仓专属 game.meta.json
    const packG1 = path.join(destDir, 'apps', g1.name);
    await mkdir(path.join(packG1, 'promo'), { recursive: true });
    await writeFile(path.join(packG1, 'promo', 'promo-512x384.webp'), makeWebp(512, 384));
    await writeFile(path.join(packG1, 'promo', 'promo-512x512.webp'), makeWebp(512, 512));
    const packMeta = JSON.parse(await readFile(path.join(packG1, 'game.meta.json'), 'utf8'));
    packMeta.title = 'Pack Owned Title Marker';
    await writeFile(path.join(packG1, 'game.meta.json'), JSON.stringify(packMeta, null, 2));

    // 4. 母仓更新 g1（未升 version）后再次同步：代码被更新、source.json 记录溯源，自动发出版本未递增预警，且分仓自有的 game.meta.json 与 promo/ 保留
    await writeFile(path.join(g1.directory, 'src', 'extra.ts'), 'export const v = 2;\n');
    const resReSync = await splitGamePack({ pack: 'games-pack-01', app: g1.name, dest: destDir });
    assert.equal(await exists(path.join(packG1, 'src', 'extra.ts')), true);
    assert.equal(await exists(path.join(packG1, 'source.json')), true);
    assert.equal(resReSync.versionBumpWarnings.length, 1);
    assert.equal(JSON.parse(await readFile(path.join(packG1, 'game.meta.json'), 'utf8')).title, 'Pack Owned Title Marker');
    assert.equal(await exists(path.join(packG1, 'promo', 'promo-512x512.webp')), true);

    // 5. 新游戏 g2 增量入仓，g1 保留；且分仓 .gitignore 绝不能含母仓的 `apps/*` 忽略规则（防止新游戏被 Git 静默吞掉）
    await writeFile(path.join(g2.directory, '_artifacts', 'STATUS.md'), '# STATUS\n- 当前阶段：Stage 4 · Step 09–11 正式封版完成\n');
    const res2 = await splitGamePack({ pack: 'games-pack-01', app: g2.name, dest: destDir });
    assert.equal(res2.mode, 'incremental');
    assert.equal(res2.totalGamesInPack, 2);
    const packIgnore = await readFile(path.join(destDir, '.gitignore'), 'utf8');
    assert.equal(/^apps\/\*$/m.test(packIgnore), false);

    // 6. 母仓原件绝不被修改或移走
    assert.equal(await readFile(path.join(g1.directory, 'src', 'main.ts'), 'utf8'), motherMainBefore);
    assert.equal(await exists(path.join(g1.directory, 'promo')), false);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});
