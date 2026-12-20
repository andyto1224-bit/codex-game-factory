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
  await expect(page.locator('button[data-action="open-settings"]')).toBeVisible();
  await expect(page.locator('button[data-action="mute"]')).toBeVisible();
  await expect(page.locator('button[data-action="fullscreen"]')).toBeVisible();
  await screenshot('01-start');

  // 验证独立 Settings 设置弹窗（BGM / SFX 双通道独立开关）
  await page.locator('button[data-action="open-settings"]').click();
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'settings');
  const bgmSwitch = page.locator('button[data-action="toggle-bgm"]');
  await expect(bgmSwitch).toHaveAttribute('aria-checked', 'true');
  await bgmSwitch.click();
  await expect(page.locator('button[data-action="toggle-bgm"]')).toHaveAttribute('aria-checked', 'false');
  await screenshot('01b-settings');
  await page.locator('button[data-action="toggle-bgm"]').click();
  await page.getByRole('button', { name: '完成' }).click();
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'start');

  await page.getByRole('button', { name: '开始游戏' }).click();
  const canvas = page.locator('#game-canvas');
  await expect(canvas).toHaveJSProperty('clientWidth', page.viewportSize()?.width);
  await expect(canvas).toHaveJSProperty('clientHeight', page.viewportSize()?.height);
  await canvas.click();
  await expect.poll(() => page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(1);
  await expect(page.locator('.ftue')).toHaveCount(0);
  await screenshot('02-hud');

  // 验证完整版三出口 Pause 暂停页（含 BGM/SFX 开关 + 继续游戏 / 重新开始 / 返回首页）
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'pause');
  await expect(page.getByRole('button', { name: '重新开始' })).toBeVisible();
  await expect(page.getByRole('button', { name: '返回首页' })).toBeVisible();
  await screenshot('03-pause');
  expect(await page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(1);
  await page.getByRole('button', { name: '返回首页' }).click();
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'start');
  await page.getByRole('button', { name: '开始游戏' }).click();
  await canvas.click();
  await expect.poll(() => page.evaluate(() => window.__GAME_TEST__?.getSnapshot().score)).toBe(1);
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await page.getByRole('button', { name: '继续游戏' }).click();
  for (let hit = 1; hit < 10; hit += 1) await canvas.click();
  await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'revive');
  await screenshot('04-revive');
  // 自适应兼容 ADS_ENABLED=true（看广告复活 -> 再打 10 分结算）与 ADS_ENABLED=false（纯无广告直接结束本局结算）两种编译模式
  const reviveAdBtn = page.locator('button[data-action="revive-ad"]');
  if (await reviveAdBtn.count() > 0) {
    await reviveAdBtn.click();
    await expect(page.locator('#ui-root')).toHaveAttribute('data-screen', 'hud');
    for (let hit = 0; hit < 10; hit += 1) await canvas.click();
  } else {
    await page.locator('button[data-action="finish"]').click();
  }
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
  const cssVar = (name: string): Promise<string> => page.evaluate((key) => document.documentElement.style.getPropertyValue(key), name);
  // 门户内嵌窗口（960×540）：舞台与 HUD 同步 0.75x，HUD 不被额外放大
  await page.setViewportSize({ width: 960, height: 540 });
  await expect.poll(() => cssVar('--stage-scale')).toBe('0.7500');
  expect(await cssVar('--hud-scale')).toBe('0.7500');
  await screenshot('06-hud-960x540');
  // 主流笔记本全屏（1536×864，即 1920×1080 @125% 系统缩放）：舞台 1.2x，HUD 封顶 1.15x
  await page.setViewportSize({ width: 1536, height: 864 });
  await expect.poll(() => cssVar('--stage-scale')).toBe('1.2000');
  expect(await cssVar('--hud-scale')).toBe('1.1500');
  await screenshot('07-hud-1536x864');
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
  // HUD 尺寸预算回归：2K 全屏下舞台放大 2x，但 HUD 封顶 1.15x —— 48px 暂停按钮屏幕高度必须 < 60px（未封顶时会膨胀到 96px）
  expect(await cssVar('--hud-scale')).toBe('1.1500');
  const pauseBox = await page.getByRole('button', { name: '暂停', exact: true }).boundingBox();
  expect(pauseBox?.height ?? 999).toBeLessThan(60);
  await screenshot('08-hud-2560x1440');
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
