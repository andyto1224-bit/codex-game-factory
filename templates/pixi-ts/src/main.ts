import { AudioManager, InputManager, PortalPlatformAdapter, StorageManager } from '@factory/game-core';
import { gsap } from 'gsap';
import manifest from '../assets.manifest.json';
import { GameApp } from './core/GameApp';
import { ADS_ENABLED } from './config/ads';
import { preloadManifest } from './core/ManifestLoader';
import type { AssetsManifest } from './core/ManifestLoader';
import { installTestBridge } from './core/TestBridge';
import { GameSession } from './gameplay/state/GameSession';
import { SampleScene } from './gameplay/SampleScene';
import { icon } from './ui/icons';
import type { IconName } from './ui/icons';
import './ui/tokens.css';

const dictionary = {
  brand: 'ROSGAMES · PC STAGE', title: '星光练习场', intro: '鼠标点击或按空格收集星光（支持 Esc 暂停 / M 静音 / F 全屏）。',
  loading: '正在加载资源…', loadFailed: '资源加载失败，请检查网络后重试。', retryLoad: '重试加载',
  start: '开始游戏', score: '星光', best: '最高纪录', pause: '暂停', paused: '游戏已暂停', resume: '继续游戏',
  restart: '重新开始', home: '返回首页', settings: '设置', closeSettings: '完成',
  bgm: '背景音乐', sfx: '游戏音效', keyHints: '快捷键：Space 收集 · Esc/P 暂停 · R 重开 · M 静音 · F 全屏',
  mute: '静音', unmute: '开启声音', fullscreen: '全屏切换',
  reviveTitle: '再收集一些？', reviveHint: '观看一段短片，立即恢复本局再获一次机会。',
  reviveNoAdHint: '当前为无广告纯净模式，可直接结束本局进入结算。',
  revive: '复活', finish: '结束本局', gameover: '闪耀的一局', retry: '再玩一次', busy: '准备中…',
};

interface AudioPrefs {
  readonly muted: boolean;
  readonly bgmMuted: boolean;
  readonly sfxMuted: boolean;
}
const isAudioPrefs = (val: unknown): val is AudioPrefs =>
  typeof val === 'object' && val !== null
  && typeof (val as AudioPrefs).muted === 'boolean'
  && typeof (val as AudioPrefs).bgmMuted === 'boolean'
  && typeof (val as AudioPrefs).sfxMuted === 'boolean';

const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
const ui = document.querySelector<HTMLDivElement>('#ui-root');
if (!canvas || !ui) throw new Error('Missing #game-canvas or #ui-root');
const root = ui;
const session = new GameSession();
const audio = new AudioManager();
const storage = new StorageManager({ namespace: 'template-pixi-ts', version: 1 });
const isValidScore = (val: unknown): val is number => typeof val === 'number' && Number.isFinite(val) && val >= 0;
let bestScore = storage.get('best-score', 0, isValidScore);
const savedPrefs = storage.get<AudioPrefs>('audio-prefs', { muted: false, bgmMuted: false, sfxMuted: false }, isAudioPrefs);
audio.setMuted(savedPrefs.muted);
audio.setBgmMuted(savedPrefs.bgmMuted);
audio.setSfxMuted(savedPrefs.sfxMuted);

function persistAudioPrefs(): void {
  storage.set<AudioPrefs>('audio-prefs', {
    muted: audio.isMuted,
    bgmMuted: audio.isBgmMuted,
    sfxMuted: audio.isSfxMuted,
  });
}

// 装配 PC 门户适配器（兼容 CloudArcade ca_api 与外框 postMessage，单机运行自动回退到本地模拟）
let mutedBeforeAd: boolean | null = null;
const platform = new PortalPlatformAdapter({
  platform: import.meta.env.VITE_PLATFORM ?? 'rosgames',
  dictionary,
  handlers: {
    onMuteChange: (muted) => { audio.setMuted(muted); persistAudioPrefs(); renderMuteButton(); },
    onPause: () => pause('portal'),
    onResume: () => resume(),
    onAdStart: () => {
      if (mutedBeforeAd === null) mutedBeforeAd = audio.isMuted;
      audio.setMuted(true);
    },
    onAdEnd: () => {
      if (mutedBeforeAd !== null) {
        audio.setMuted(mutedBeforeAd);
        mutedBeforeAd = null;
        renderMuteButton();
      }
      canvas?.focus({ preventScroll: true });
    },
  },
});
const input = new InputManager({ pointerTarget: canvas });
const t = (key: keyof typeof dictionary): string => platform.translate(key);

let busy = false;
let booting = true;
let settingsOpen = false;
let disposed = false;
let removeBridge = (): void => {};
let pressContext = gsap.context(() => {});
const app = new GameApp(canvas, (reason) => pause(reason));
const scene = new SampleScene(tap);

function button(action: string, label: string, symbol?: IconName, extraClass = ''): string {
  const cls = `button${extraClass ? ` ${extraClass}` : ''}`;
  return `<button type="button" class="${cls}" data-action="${action}"${busy ? ' disabled' : ''}>${symbol ? icon(symbol) : ''}${label}</button>`;
}

function iconButton(action: string, label: string, symbol: IconName): string {
  return `<button type="button" class="button secondary icon-only" data-action="${action}" aria-label="${label}" title="${label}">${icon(symbol)}</button>`;
}

function topUtilityButtons(includeSettings = false): string {
  const settingsBtn = includeSettings ? iconButton('open-settings', t('settings'), 'settings') : '';
  const muteLabel = audio.isMuted ? t('unmute') : t('mute');
  const muteIcon = audio.isMuted ? 'mute' : 'volume';
  return `${settingsBtn}${iconButton('mute', muteLabel, muteIcon)}${iconButton('fullscreen', t('fullscreen'), 'fullscreen')}`;
}

function audioSwitchRows(): string {
  const bgmOn = !audio.isMuted && !audio.isBgmMuted;
  const sfxOn = !audio.isMuted && !audio.isSfxMuted;
  const row = (action: string, label: string, symbol: IconName, on: boolean): string =>
    `<div class="setting-row"><span class="setting-label">${icon(symbol)}${label}</span><button type="button" class="switch" role="switch" data-action="${action}" aria-label="${label}" aria-checked="${on}"><span class="knob"></span></button></div>`;
  return `<div class="settings-list">${row('toggle-bgm', t('bgm'), 'music', bgmOn)}${row('toggle-sfx', t('sfx'), 'volume', sfxOn)}</div>`;
}

/** 首屏 0ms 立即挂载真实 Loading 进度条，彻底消除大图/音频解码期间的白屏等待。 */
function renderLoading(progress: number): void {
  const clamped = Math.max(0, Math.min(1, progress));
  const percent = Math.round(clamped * 100);
  platform.notifyLoadingProgress(clamped);
  if (root.dataset.screen !== 'loading' || !root.querySelector('[role="progressbar"]')) {
    root.dataset.screen = 'loading';
    root.innerHTML = `<section class="screen"><div class="panel"><div class="eyebrow">${t('brand')}</div><h1>${t('title')}</h1><p>${t('loading')}</p><div class="progress-track" role="progressbar" aria-label="${t('loading')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><div class="progress-fill" data-bind="progress-fill" style="width:${percent}%"></div></div><div class="progress-label" data-bind="progress-label">${percent}%</div></div></section>`;
    return;
  }
  const bar = root.querySelector<HTMLElement>('[role="progressbar"]');
  const fill = root.querySelector<HTMLElement>('[data-bind="progress-fill"]');
  const label = root.querySelector<HTMLElement>('[data-bind="progress-label"]');
  bar?.setAttribute('aria-valuenow', String(percent));
  if (fill) fill.style.width = `${percent}%`;
  if (label) label.textContent = `${percent}%`;
}

function renderLoadError(error: unknown): void {
  root.dataset.screen = 'error';
  const detail = error instanceof Error ? error.message : String(error);
  root.innerHTML = `<section class="screen"><div class="panel"><div class="eyebrow">${t('brand')}</div><h1>${t('title')}</h1><p class="error" role="alert"></p>${button('retry-load', t('retryLoad'), 'retry')}</div></section>`;
  const alert = root.querySelector('[role="alert"]');
  if (alert) alert.textContent = `${t('loadFailed')}\n${detail}`;
  root.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
}

function renderMuteButton(): void {
  const muteBtn = root.querySelector<HTMLButtonElement>('button[data-action="mute"]');
  if (!muteBtn) return;
  const label = audio.isMuted ? t('unmute') : t('mute');
  muteBtn.setAttribute('aria-label', label);
  muteBtn.setAttribute('title', label);
  muteBtn.innerHTML = icon(audio.isMuted ? 'mute' : 'volume');
}

function syncBestAndSubmit(score: number): void {
  if (score > bestScore) {
    bestScore = score;
    storage.set('best-score', bestScore);
  }
  void platform.submitScore(score);
}

/** 根据纯状态快照呈现标准页面（含独立 Settings 设置弹窗与三出口 Pause 暂停弹窗），同屏 HUD 局部增量更新。 */
function render(): void {
  const state = session.snapshot();
  const activeScreen = settingsOpen && state.screen === 'start' ? 'settings' : state.screen;
  const changed = root.dataset.screen !== activeScreen;
  if (activeScreen === 'hud') platform.gameplayStart();
  else platform.gameplayStop();

  if (!changed && activeScreen === 'hud') {
    const scoreNode = root.querySelector<HTMLElement>('[data-bind="score"]');
    if (scoreNode) scoreNode.textContent = String(state.score);
    if (state.score > 0) root.querySelector('.ftue')?.remove();
    else if (!root.querySelector('.ftue')) {
      const ftue = document.createElement('div');
      ftue.className = 'ftue';
      ftue.setAttribute('aria-hidden', 'true');
      root.appendChild(ftue);
    }
    return;
  }
  root.dataset.screen = activeScreen;
  pressContext.revert();
  const panel = (title: string, body: string): string => `<section class="screen"><div class="panel"><div class="eyebrow">${t('brand')}</div><h1>${title}</h1>${body}</div></section>`;
  if (activeScreen === 'start') {
    root.innerHTML = `<div class="start-shell"><div class="hud hud-end"><div class="hud-tools">${topUtilityButtons(true)}</div></div><div class="panel"><div class="eyebrow">${t('brand')}</div><h1>${t('title')}</h1><p>${t('intro')}</p><div class="record-pill">${t('best')} <span class="number">${bestScore}</span></div><div>${button('start', t('start'), 'play', 'cta')}</div></div></div>`;
  }
  if (activeScreen === 'settings') {
    root.innerHTML = panel(
      t('settings'),
      `${audioSwitchRows()}<div class="key-hints">${t('keyHints')}</div><div class="actions">${button('fullscreen', t('fullscreen'), 'fullscreen', 'secondary')}${button('close-settings', t('closeSettings'))}</div>`,
    );
  }
  if (activeScreen === 'hud') {
    root.innerHTML = `<div class="hud"><div class="metric">${t('score')} <span class="number" data-bind="score" aria-live="polite">${state.score}</span></div><div class="hud-tools">${topUtilityButtons()}${button('pause', t('pause'), 'pause')}</div></div>${state.score === 0 ? '<div class="ftue" aria-hidden="true"></div>' : ''}`;
  }
  if (activeScreen === 'pause') {
    root.innerHTML = panel(
      t('paused'),
      `${audioSwitchRows()}<div class="actions">${button('resume', t('resume'), 'play')}${button('restart', t('restart'), 'retry', 'secondary')}${button('home', t('home'), 'home', 'secondary')}</div>`,
    );
  }
  if (activeScreen === 'revive') {
    root.innerHTML = panel(
      t('reviveTitle'),
      `<p>${ADS_ENABLED ? t('reviveHint') : t('reviveNoAdHint')}</p><div class="actions">${ADS_ENABLED ? button('revive-ad', busy ? t('busy') : t('revive'), 'play') : ''}${button('finish', t('finish'), undefined, ADS_ENABLED ? 'secondary' : 'cta')}</div>`,
    );
  }
  if (activeScreen === 'gameover') {
    root.innerHTML = panel(
      t('gameover'),
      `<p>${t('score')} <span class="number">${state.score}</span></p><p class="best">${t('best')} ${bestScore}</p><div class="actions">${button('start', t('retry'), 'retry', 'cta')}${button('home', t('home'), 'home', 'secondary')}</div>`,
    );
  }
  app.setPaused(activeScreen !== 'hud');
  if (changed && activeScreen !== 'hud') {
    const focusSelector = ADS_ENABLED
      ? 'button[data-action="start"], button[data-action="close-settings"], button[data-action="resume"], button[data-action="revive-ad"], button[data-action="finish"]'
      : 'button[data-action="start"], button[data-action="close-settings"], button[data-action="resume"], button[data-action="finish"]';
    root.querySelector<HTMLButtonElement>(focusSelector)?.focus({ preventScroll: true });
  }
}

function start(seed = 1): void {
  if (disposed || busy || booting) return;
  settingsOpen = false;
  void audio.unlock();
  session.start(seed);
  platform.track('game_start', { seed });
  render();
  canvas?.focus({ preventScroll: true });
}
function goHome(): void {
  if (disposed || busy || booting) return;
  settingsOpen = false;
  session.home();
  render();
}
function pause(reason = 'user'): void {
  if (session.snapshot().screen !== 'hud') return;
  session.pause();
  platform.track('game_pause', { reason });
  render();
}
function resume(): void {
  if (session.snapshot().screen !== 'pause' || document.hidden) return;
  session.resume();
  platform.track('game_resume');
  render();
  canvas?.focus({ preventScroll: true });
}
function toggleMute(): void {
  audio.setMuted(!audio.isMuted);
  persistAudioPrefs();
  if (root.dataset.screen === 'settings' || root.dataset.screen === 'pause') render();
  else renderMuteButton();
}
function toggleChannel(channel: 'bgm' | 'sfx'): void {
  if (audio.isMuted) audio.setMuted(false);
  if (channel === 'bgm') audio.setBgmMuted(!audio.isBgmMuted);
  else audio.setSfxMuted(!audio.isSfxMuted);
  persistAudioPrefs();
  render();
}
function tap(): void {
  if (!session.tap()) return;
  const state = session.snapshot();
  scene.pulse(state.score);
  audio.playTone({ frequency: 440 * 2 ** (Math.min(state.score, 12) / 12) });
  if (state.screen === 'revive') platform.track('revive_offer', { score: state.score });
  if (state.screen === 'gameover') {
    syncBestAndSubmit(state.score);
    platform.track('game_over', { score: state.score });
  }
  render();
}
/** 广告等待期间锁按钮，按结果复活；受 ADS_ENABLED 编译期开关保护，关闭广告时生产构建自动剔除。 */
async function revive(): Promise<void> {
  if (!ADS_ENABLED) return;
  if (busy || session.snapshot().screen !== 'revive') return;
  busy = true;
  render();
  let rewarded = false;
  try { rewarded = (await platform.showRewardedAd('revive')).rewarded; } catch { /* Continue to settlement. */ }
  if (disposed) return;
  busy = false;
  session.revive(rewarded);
  platform.track('revive_result', { rewarded });
  if (!rewarded) {
    const finalScore = session.snapshot().score;
    syncBestAndSubmit(finalScore);
    platform.track('game_over', { score: finalScore });
  }
  render();
  if (rewarded) canvas?.focus({ preventScroll: true });
}

async function handleFullscreenToggle(): Promise<void> {
  const before = app.isFullscreen;
  const after = await app.toggleFullscreen();
  if (after === before && !document.fullscreenEnabled) {
    platform.requestPortalFullscreen('toggle');
  }
}

const click = (event: MouseEvent): void => {
  const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-action]') : null;
  if (!target || target.disabled) return;
  switch (target.dataset.action) {
    case 'retry-load': void boot(); break;
    case 'open-settings': settingsOpen = true; render(); break;
    case 'close-settings': settingsOpen = false; render(); break;
    case 'toggle-bgm': toggleChannel('bgm'); break;
    case 'toggle-sfx': toggleChannel('sfx'); break;
    case 'start': start(); break;
    case 'restart': start(session.snapshot().seed); break;
    case 'home': goHome(); break;
    case 'pause': pause(); break;
    case 'resume': resume(); break;
    case 'mute': toggleMute(); break;
    case 'fullscreen': void handleFullscreenToggle(); break;
    case 'revive-ad':
    case 'revive': void revive(); break;
    case 'finish': {
      session.revive(false);
      const finalScore = session.snapshot().score;
      syncBestAndSubmit(finalScore);
      platform.track('game_over', { score: finalScore });
      render();
      break;
    }
  }
};
const press = (event: PointerEvent): void => {
  const target = event.target instanceof Element ? event.target.closest('button') : null;
  if (!target || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  pressContext.add(() => { gsap.to(target, { scale: event.type === 'pointerdown' ? 0.94 : 1, duration: 0.1, overwrite: true }); });
};
/** PC 桌面全局物理键位快捷键：免疫中文输入法，且避免与聚焦按钮的原生回车/空格重复触发。 */
const onGlobalKeyDown = (event: KeyboardEvent): void => {
  if (disposed || busy || booting || event.repeat) return;
  const onFocusedButton = event.target instanceof HTMLButtonElement;
  const { code } = event;
  const screen = session.snapshot().screen;
  if (settingsOpen && screen === 'start') {
    if (code === 'Escape') { event.preventDefault(); settingsOpen = false; render(); }
    return;
  }
  if (code === 'KeyM') { toggleMute(); return; }
  if (code === 'KeyF') { void handleFullscreenToggle(); return; }
  if (screen === 'hud') {
    if (code === 'Escape' || code === 'KeyP') { event.preventDefault(); pause('keyboard'); return; }
    if (!onFocusedButton && (code === 'Space' || code === 'Enter' || code === 'NumpadEnter')) { event.preventDefault(); tap(); }
  } else if (screen === 'pause') {
    if (code === 'Escape' || code === 'KeyP' || (!onFocusedButton && (code === 'Space' || code === 'Enter' || code === 'NumpadEnter'))) {
      event.preventDefault();
      resume();
    }
  } else if (screen === 'start') {
    if (!onFocusedButton && (code === 'Space' || code === 'Enter' || code === 'NumpadEnter')) { event.preventDefault(); start(); }
  } else if (screen === 'gameover') {
    if (code === 'KeyR' || (!onFocusedButton && (code === 'Space' || code === 'Enter' || code === 'NumpadEnter'))) { event.preventDefault(); start(); }
  }
};

root.addEventListener('click', click);
root.addEventListener('pointerdown', press);
root.addEventListener('pointerup', press);
root.addEventListener('pointercancel', press);
root.addEventListener('pointerout', press);
window.addEventListener('keydown', onGlobalKeyDown);

/** HMR/页面离开共用释放入口；监听、测试桥、Tween、输入、平台桥、音频和场景均成对清理。 */
async function destroy(): Promise<void> {
  if (disposed) return;
  disposed = true;
  removeBridge();
  pressContext.revert();
  input.destroy();
  platform.destroy();
  root.removeEventListener('click', click);
  root.removeEventListener('pointerdown', press);
  root.removeEventListener('pointerup', press);
  root.removeEventListener('pointercancel', press);
  root.removeEventListener('pointerout', press);
  window.removeEventListener('keydown', onGlobalKeyDown);
  window.removeEventListener('pagehide', pagehide);
  await Promise.all([audio.destroy(), app.destroy()]);
}
const pagehide = (event: PageTransitionEvent): void => { if (!event.persisted) void destroy(); };
window.addEventListener('pagehide', pagehide);
if (import.meta.hot) import.meta.hot.dispose(() => { void destroy(); });

let pixiReady = false;
async function boot(): Promise<void> {
  if (disposed) return;
  booting = true;
  renderLoading(0.05);
  try {
    if (!pixiReady) {
      await app.init();
      pixiReady = true;
    }
    if (disposed) return;
    renderLoading(0.2);
    await preloadManifest(manifest as AssetsManifest, (_loaded, _total, ratio) => {
      if (!disposed) renderLoading(0.2 + ratio * 0.7);
    });
    if (disposed) return;
    await app.scenes.change(scene);
    if (disposed) return;
    renderLoading(1);
    booting = false;
    render();
    platform.notifyReady();
    removeBridge = installTestBridge({ ready: true, getSnapshot: () => session.snapshot(), start, pause: () => pause(), resume });
  } catch (error) {
    console.error(error);
    if (!disposed) renderLoadError(error);
  }
}

void boot();
