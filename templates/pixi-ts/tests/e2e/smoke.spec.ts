import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

test('six screens (loading -> start -> hud -> pause -> revive -> gameover), keyboard and HiDPI scaling', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const folder = path.join('_artifacts', '_screenshots', testInfo.project.name);
  await mkdir(folder, { recursive: true });
  const screenshot = async (name: string): Promise<void> => {
    await page.screenshot({ path: path.join(folder, `${name}.png`), animations: 'disabled' });
  };
  // 使用确定性路由门控捕获首屏 Loading 真实进度页（零 waitForTimeout）
  let releaseOrb: (() => void) | undefined;
  const orbGate = new Promise<void>((resolve) => { releaseOrb = resolve; });
  await page.route('**/assets/orb.webp', async (route) => {
    await orbGate;
    await route.continue();
  });
  const navPromise = page.goto('./');
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'loading');
  await expect(page.getByRole('progressbar')).toBeVisible();
  await screenshot('00-loading');
  releaseOrb?.();
  await navPromise;
  await page.unroute('**/assets/orb.webp');

  await page.waitForFunction(() => window.__GAME_TEST__?.ready === true);
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'start');
  await expect(page.locator('button[data-action="mute"]')).toBeVisible();
  await expect(page.locator('button[data-action="fullscreen"]')).toBeVisible();
  await screenshot('01-start');
  await page.getByRole('button', { name: '开始游戏' }).click();
  const canvas = page.locator('#game-canvas');
  await expect(canvas).toHaveJSProperty('clientWidth', page.viewportSize()?.width);
  await expect(canvas).toHaveJSProperty('clientHeight', page.viewportSize()?.height);
  await canvas.click();
  await expect.poll(() => page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(1);
  await expect(page.locator('.ftue')).toHaveCount(0);
  await screenshot('02-hud');
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'pause');
  await screenshot('03-pause');
  expect(await page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(1);
  await page.getByRole('button', { name: '继续游戏' }).click();
  for (let hit = 1; hit < 10; hit += 1) await canvas.click();
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'revive');
  await screenshot('04-revive');
  await page.getByRole('button', { name: '复活', exact: true }).click();
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'hud');
  for (let hit = 0; hit < 10; hit += 1) await canvas.click();
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'gameover');
  await screenshot('05-gameover');
  // PC 键盘快捷键闭环：结算页 R 重开 -> 空格操作 -> Esc 暂停/继续 -> M 静音切换
  await page.keyboard.press('KeyR');
  await expect.poll(() => page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(0);
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'pause');
  await page.keyboard.press('Escape');
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'hud');
  await page.keyboard.press('KeyM');
  await expect(page.locator('button[data-action="mute"]')).toHaveAttribute('aria-label', '开启声音');
  await page.keyboard.press('KeyM');
  await expect(page.locator('button[data-action="mute"]')).toHaveAttribute('aria-label', '静音');
  await page.evaluate(() => window.__GAME_TEST__?.start(123));
  expect(await page.evaluate(() => window.__GAME_TEST__?.getSnapshot().seed)).toBe(123);
  // 21:9 超宽带鱼屏（2560×1080）：100% 视口全出血画布 + 1280×720 安全区按 1.5x 等比居中（x 偏移 320px，UI 不向边缘扯散）
  await page.setViewportSize({ width: 2560, height: 1080 });
  await expect(canvas).toHaveJSProperty('clientWidth', 2560);
  await expect(canvas).toHaveJSProperty('clientHeight', 1080);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--stage-scale'))).toBe('1.5000');
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--stage-x'))).toBe('320.00px');
  // 2K 16:9 全屏视口（2560×1440）缩放检验：--stage-scale 同步为 2.0000，点击中心依然精准命中
  await page.setViewportSize({ width: 2560, height: 1440 });
  await expect(canvas).toHaveJSProperty('clientHeight', 1440);
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--stage-scale'))).toBe('2.0000');
  await canvas.click();
  await expect.poll(() => page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(1);
  // 窄屏/移动端视口（320×568）检验
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(canvas).toHaveJSProperty('clientWidth', 320);
  await canvas.click();
  await expect.poll(() => page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(2);
  // Deterministic visibility injection exercises the real document event handlers.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'pause');
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'pause');
  await page.getByRole('button', { name: '继续游戏' }).click();
  expect(await page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(2);
  expect(errors).toEqual([]);
});
