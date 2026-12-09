import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, appPath, contained, exists } from '../lib/common.mjs';
import { initProject } from '../init-project.mjs';
import { generateAssets } from '../gen-placeholder-assets.mjs';
import { auditProject } from '../audit-perf.mjs';
import { compareMockup, encodeRgbaPng, tryDecodePng } from '../compare-mockup.mjs';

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
