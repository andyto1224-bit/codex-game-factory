import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalPlatformAdapter } from '../PlatformAdapter';
import { initRosPortalBridge } from '../../portal/portal-bridge.js';
import type { GoogleAdBreakConfig } from '../../portal/portal-bridge.js';

interface FakeCrossOriginRig {
  hostWindow: Record<string, unknown>;
  gameWindow: Record<string, unknown>;
  iframe: Record<string, unknown>;
  attributes: Map<string, string>;
  bodyDataset: Record<string, string>;
  focusSpy: ReturnType<typeof vi.fn>;
}

/**
 * 构建真实的跨域父窗口 (rosgames.com) <-> 子游戏窗口 (cdn.playhubcdn.com) 双端消息沙箱：
 * 子窗口直接访问 window.parent.ca_api 会抛出跨域 SecurityError，验证 100% 纯 postMessage 通信闭环。
 */
function createCrossOriginRig(): FakeCrossOriginRig {
  const hostListeners = new Set<(event: MessageEvent) => void>();
  const gameListeners = new Set<(event: MessageEvent) => void>();
  const attributes = new Map<string, string>([['allow', 'autoplay']]);
  const bodyDataset: Record<string, string> = {};
  const focusSpy = vi.fn();

  const gameWindow: Record<string, unknown> = {
    addEventListener: vi.fn((type: string, fn: (event: MessageEvent) => void) => {
      if (type === 'message') gameListeners.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: (event: MessageEvent) => void) => {
      if (type === 'message') gameListeners.delete(fn);
    }),
    focus: vi.fn(),
    postMessage: vi.fn((data: unknown) => {
      const event = { origin: 'https://www.rosgames.com', source: hostProxyForGame, data } as unknown as MessageEvent;
      for (const listener of [...gameListeners]) listener(event);
    }),
  };

  const hostProxyForGame: Record<string, unknown> = {
    postMessage: vi.fn((data: unknown) => {
      const event = { origin: 'https://cdn.playhubcdn.com', source: gameWindow, data } as unknown as MessageEvent;
      for (const listener of [...hostListeners]) listener(event);
    }),
  };
  // 模拟浏览器真实跨域同源策略拦截：子窗口读取 parent.ca_api 抛 DOMException SecurityError
  Object.defineProperty(hostProxyForGame, 'ca_api', {
    get() {
      throw new Error('SecurityError: Blocked a frame with origin "https://cdn.playhubcdn.com" from accessing a cross-origin frame.');
    },
  });
  gameWindow.parent = hostProxyForGame;

  const iframe: Record<string, unknown> = {
    contentWindow: gameWindow,
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => { attributes.set(name, value); },
    hasAttribute: (name: string) => attributes.has(name),
    focus: focusSpy,
  };

  const hostDocument = {
    readyState: 'complete',
    body: { dataset: bodyDataset },
    querySelector: vi.fn(() => iframe),
  };

  const hostWindow: Record<string, unknown> = {
    document: hostDocument,
    addEventListener: vi.fn((type: string, fn: (event: MessageEvent) => void) => {
      if (type === 'message') hostListeners.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: (event: MessageEvent) => void) => {
      if (type === 'message') hostListeners.delete(fn);
    }),
  };

  return { hostWindow, gameWindow, iframe, attributes, bodyDataset, focusSpy };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Two-stage Ad Handshake & Universal Portal Bridge (portal-bridge.js)', () => {
  it('patches missing iframe permissions, deduplicates cross-origin score submissions, and ignores spoofed frames', async () => {
    const rig = createCrossOriginRig();
    const submitScoreSpy = vi.fn();
    const gtagSpy = vi.fn();
    rig.hostWindow.ca_api = { submit_score: submitScoreSpy };
    rig.hostWindow.gtag = gtagSpy;

    const control = initRosPortalBridge({
      window: rig.hostWindow as unknown as Window & typeof globalThis,
    });
    expect(control).not.toBeNull();
    expect(rig.attributes.get('allow')).toBe('autoplay; fullscreen; gamepad; clipboard-write');
    expect(rig.attributes.has('allowfullscreen')).toBe(true);

    vi.stubGlobal('window', rig.gameWindow);
    const onMuteChange = vi.fn();
    const portal = new PortalPlatformAdapter({
      platform: 'rosgames',
      handlers: { onMuteChange },
    });

    portal.notifyReady();
    expect(rig.bodyDataset.gameReady).toBe('true');
    expect(rig.focusSpy).toHaveBeenCalled();

    portal.gameplayStart();
    expect(rig.bodyDataset.gameplayActive).toBe('true');

    // PortalPlatformAdapter 同时发出 rosgames-game submit_score 与兼容精简 score 消息，桥接层必须去重只记一次分
    expect(await portal.submitScore(2048.7)).toBe(true);
    expect(submitScoreSpy).toHaveBeenCalledTimes(1);
    expect(submitScoreSpy).toHaveBeenCalledWith(2048);

    portal.track('level_clear', { level: 3 });
    expect(gtagSpy).toHaveBeenCalledWith('event', 'level_clear', { level: 3 });

    // 外层门户工具栏下发静音控制
    control?.setMuted(true);
    expect(onMuteChange).toHaveBeenCalledWith(true);

    // 伪造无关第三方广告 iframe 发来的假分数消息，必须被严格丢弃
    const hostMessageListener = (rig.hostWindow.addEventListener as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as (e: MessageEvent) => void;
    hostMessageListener({
      origin: 'https://evil-ad.example',
      source: {} as Window,
      data: { source: 'rosgames-game', type: 'submit_score', payload: { score: 999999 } },
    } as MessageEvent);
    expect(submitScoreSpy).toHaveBeenCalledTimes(1);

    portal.destroy();
    control?.destroy();
  });

  it('waits past adTimeoutMs once ad_started arrives and completes Google H5 Games Ads (adBreak) lifecycle with temporary audio mute', async () => {
    vi.useFakeTimers();
    const rig = createCrossOriginRig();

    // 模拟顶层门户网页上的 Google 官方 H5 Games Ads (Ad Placement API)
    let activeBreak: GoogleAdBreakConfig | undefined;
    rig.hostWindow.adBreak = vi.fn((cfg: GoogleAdBreakConfig) => {
      activeBreak = cfg;
      if (cfg.type === 'reward') {
        // 10ms 后 Google SDK 确认填充并调用 beforeReward -> 触发 ad_started
        setTimeout(() => {
          cfg.beforeReward?.(() => {
            cfg.beforeAd?.();
          });
        }, 10);
      } else {
        setTimeout(() => {
          cfg.beforeAd?.();
        }, 10);
      }
    });

    const control = initRosPortalBridge({
      window: rig.hostWindow as unknown as Window & typeof globalThis,
    });

    vi.stubGlobal('window', rig.gameWindow);
    const onAdStart = vi.fn();
    const onAdEnd = vi.fn();
    const onPause = vi.fn();
    const portal = new PortalPlatformAdapter({
      platform: 'rosgames',
      adTimeoutMs: 50, // 握手期仅 50ms
      adPlaybackTimeoutMs: 60_000, // 真实播放期 60s
      handlers: { onAdStart, onAdEnd, onPause },
    });

    const rewardPromise = portal.showRewardedAd('revive');
    let settledResult: unknown;
    void rewardPromise.then((res) => { settledResult = res; });

    // 推进 15ms：Google adBreak 触发 beforeReward -> portal-bridge 发回 ad_started
    await vi.advanceTimersByTimeAsync(15);
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(onAdStart).toHaveBeenCalledTimes(1);
    expect(onAdEnd).not.toHaveBeenCalled();

    // 模拟玩家正在观看 25 秒长的 Google 激励视频广告（远超 50ms 的握手超时！）
    await vi.advanceTimersByTimeAsync(25_000);
    // 绝不能提前超时溜走或偷发假奖励！
    expect(settledResult).toBeUndefined();

    // 第 25 秒玩家看完视频并关闭广告遮罩
    activeBreak?.adViewed?.();
    activeBreak?.adBreakDone?.({ breakStatus: 'viewed' });
    await vi.advanceTimersByTimeAsync(1);

    expect(await rewardPromise).toEqual({ rewarded: true, reason: 'completed' });
    expect(onAdEnd).toHaveBeenCalledTimes(1);

    // 验证玩家中途强行关闭激励视频 (adDismissed) 时不发奖励，且同样恢复游戏声音
    const dismissedPromise = portal.showRewardedAd('double_coins');
    await vi.advanceTimersByTimeAsync(15);
    expect(onAdStart).toHaveBeenCalledTimes(2);
    activeBreak?.adDismissed?.();
    activeBreak?.adBreakDone?.({ breakStatus: 'dismissed' });
    expect(await dismissedPromise).toEqual({ rewarded: false, reason: 'cancelled' });
    expect(onAdEnd).toHaveBeenCalledTimes(2);

    // 验证插屏广告 (showInterstitial) 同样会等待 Google adBreak 播放完毕再放行进入下一关
    const interstitialPromise = portal.showInterstitial('next_level');
    let interstitialDone = false;
    void interstitialPromise.then(() => { interstitialDone = true; });
    await vi.advanceTimersByTimeAsync(15);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(interstitialDone).toBe(false);
    activeBreak?.afterAd?.();
    activeBreak?.adBreakDone?.({ breakStatus: 'viewed' });
    expect(await interstitialPromise).toBe(true);

    portal.destroy();
    control?.destroy();
  });

  it('handles Google adBreak no-fill immediately and unlocks safely if an external ad SDK hangs past adPlaybackTimeoutMs', async () => {
    vi.useFakeTimers();
    const rig = createCrossOriginRig();

    // 场景 A：Google 广告无填充（不触发 beforeReward/beforeAd，直接进入 adBreakDone）
    rig.hostWindow.adBreak = vi.fn((cfg: GoogleAdBreakConfig) => {
      cfg.adBreakDone?.({ breakStatus: 'noAdPreloaded' });
    });

    const control = initRosPortalBridge({
      window: rig.hostWindow as unknown as Window & typeof globalThis,
      rewardOnNoFill: false,
    });

    vi.stubGlobal('window', rig.gameWindow);
    const onAdStart = vi.fn();
    const onAdEnd = vi.fn();
    const portal = new PortalPlatformAdapter({
      adTimeoutMs: 50,
      adPlaybackTimeoutMs: 1_000,
      handlers: { onAdStart, onAdEnd },
    });

    expect(await portal.showRewardedAd('revive')).toEqual({ rewarded: false, reason: 'unavailable' });
    expect(onAdStart).toHaveBeenCalledTimes(1);
    expect(onAdEnd).toHaveBeenCalledTimes(1);

    // 场景 B：某个外部自定义 IMA 播放器发出 ad_started 后崩溃卡死，永不 resolve
    control?.destroy();
    const hangingControl = initRosPortalBridge({
      window: rig.hostWindow as unknown as Window & typeof globalThis,
      adProvider: {
        showRewarded: () => new Promise<boolean>(() => { /* 模拟第三方 SDK 卡死 */ }),
      },
    });

    const hungPromise = portal.showRewardedAd('revive');
    await vi.advanceTimersByTimeAsync(10);
    expect(onAdStart).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_050);
    expect(await hungPromise).toEqual({ rewarded: false, reason: 'unavailable' });
    // 即使广告 SDK 崩溃超时，onAdEnd 也必须触发以恢复玩家原先的游戏声音
    expect(onAdEnd).toHaveBeenCalledTimes(2);

    portal.destroy();
    hangingControl?.destroy();
  });

  it('prevents AdBlock (uBlock dead adsbygoogle queue) from freezing UI or leaking free Mock rewards', async () => {
    vi.useFakeTimers();
    const rig = createCrossOriginRig();

    // 模拟 uBlock Origin 拦截了 adsbygoogle.js：window.adsbygoogle 只是死数组，push 进去永远无回调
    const deadQueue: unknown[] = [];
    rig.hostWindow.adsbygoogle = deadQueue;
    rig.hostWindow.adBreak = vi.fn((cfg: GoogleAdBreakConfig) => {
      deadQueue.push(cfg);
    });

    const onAdBlocked = vi.fn();
    const control = initRosPortalBridge({
      window: rig.hostWindow as unknown as Window & typeof globalThis,
      adBreakTimeoutMs: 600,
      onAdBlocked,
    });

    vi.stubGlobal('window', rig.gameWindow);
    const onAdStart = vi.fn();
    const onAdEnd = vi.fn();
    const portal = new PortalPlatformAdapter({
      adTimeoutMs: 100, // 游戏侧无宿主探测仅 100ms，验证不会在 100ms 误判为本地无宿主而白送免费复活！
      adPlaybackTimeoutMs: 30_000,
      handlers: { onAdStart, onAdEnd },
    });

    const adPromise = portal.showRewardedAd('revive');
    await vi.advanceTimersByTimeAsync(200);
    expect(onAdBlocked).not.toHaveBeenCalled();

    // 600ms 看门狗触发：识别到 Google adBreak 被拦截无响应，立即拒绝白嫖奖励并恢复音频
    await vi.advanceTimersByTimeAsync(450);
    expect(await adPromise).toEqual({ rewarded: false, reason: 'unavailable' });
    expect(onAdBlocked).toHaveBeenCalledTimes(1);
    expect(onAdEnd).toHaveBeenCalledTimes(1);

    portal.destroy();
    control?.destroy();
  });

  it('activates CSS pseudo-fullscreen on iPhone Safari (no native requestFullscreen), supports unloadGame, and blocks unauthorized scraper domains', async () => {
    const rig = createCrossOriginRig();
    rig.iframe.style = { cssText: 'width:100%' };
    rig.iframe.src = 'https://www.rosgames.com/g/fruit-merge/index.html';

    const control = initRosPortalBridge({
      window: rig.hostWindow as unknown as Window & typeof globalThis,
    });

    vi.stubGlobal('window', rig.gameWindow);
    const portal = new PortalPlatformAdapter({
      allowedHosts: ['rosgames.com', '*.rosgames.com'],
    });
    expect(portal.isHostAuthorized).toBe(true);

    // 游戏请求全屏，宿主的 iframe 无原生 requestFullscreen（模拟 iPhone Safari）-> 自动进入网页级伪全屏
    expect(portal.requestPortalFullscreen('enter')).toBe(true);
    await Promise.resolve();
    expect(control?.isPseudoFullscreen).toBe(true);
    expect(rig.bodyDataset.pseudoFullscreen).toBe('true');

    await control?.exitFullscreen();
    expect(control?.isPseudoFullscreen).toBe(false);

    control?.unloadGame();
    expect(rig.iframe.src).toBe('about:blank');

    portal.destroy();
    control?.destroy();

    // 模拟游戏静态包被盗扒至陌生盗版站 pirate-arcade.xyz
    const pirateOverlayAppended: unknown[] = [];
    vi.stubGlobal('document', {
      createElement: () => ({
        style: { cssText: '' },
        setAttribute: vi.fn(),
        append: vi.fn(),
      }),
      body: {
        appendChild: (node: unknown) => pirateOverlayAppended.push(node),
      },
    });
    vi.stubGlobal('window', {
      ...rig.gameWindow,
      location: { hostname: 'pirate-arcade.xyz' },
    });
    const stolenPortal = new PortalPlatformAdapter({
      allowedHosts: ['rosgames.com', '*.rosgames.com'],
    });
    expect(stolenPortal.isHostAuthorized).toBe(false);
    expect(pirateOverlayAppended).toHaveLength(1);
    stolenPortal.destroy();
  });
});
