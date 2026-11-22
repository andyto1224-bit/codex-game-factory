import { describe, expect, it, vi } from 'vitest';
import { AudioManager, EventBus, InputManager, MockPlatformAdapter, ObjectPool, PortalPlatformAdapter, SeededRNG, StorageManager } from '../index';
import type { StorageBackend } from '../StorageManager';

describe('EventBus', () => {
  it('does not fire once twice if another listener emits reentrantly first', () => {
    const bus = new EventBus<{ tick: number }>();
    const listener = vi.fn();
    bus.on('tick', (value) => { if (value === 1) bus.emit('tick', 2); });
    bus.once('tick', listener);
    bus.emit('tick', 1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(2);
  });
  it('supports on/off/clear and one-shot reentrant dispatch', () => {
    const bus = new EventBus<{ score: number }>();
    const seen: number[] = [];
    const off = bus.on('score', (value) => seen.push(value));
    bus.once('score', (value) => bus.emit('score', value + 1));
    bus.emit('score', 1);
    expect(seen).toEqual([1, 2]);
    off();
    bus.emit('score', 3);
    expect(seen).toEqual([1, 2]);
    bus.on('score', (value) => seen.push(value));
    bus.clear('score');
    bus.emit('score', 4);
    bus.clear();
    expect(seen).toEqual([1, 2]);
  });
});

describe('SeededRNG', () => {
  it('replays across 1000 seeds and never changes shuffle input', () => {
    for (let seed = 0; seed < 1000; seed += 1) {
      const left = new SeededRNG(seed);
      const right = new SeededRNG(seed);
      for (let draw = 0; draw < 20; draw += 1) {
        const value = left.next();
        expect(value).toBe(right.next());
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(1);
      }
    }
    const rng = new SeededRNG(42);
    const items = [1, 2, 3, 4];
    expect(rng.shuffle(items).sort()).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4]);
    expect(rng.pick(['only'])).toBe('only');
    expect(rng.range(2, 2)).toBe(2);
    expect(() => rng.pick([])).toThrow(RangeError);
    expect(() => rng.range(3, 2)).toThrow(RangeError);
    expect(() => new SeededRNG(NaN)).toThrow(RangeError);
  });
});

describe('ObjectPool', () => {
  it('resets, rejects duplicate recycling, and invalidates checked-out objects on clear', () => {
    const disposed = vi.fn();
    const pool = new ObjectPool(() => ({ x: 0 }), (value) => { value.x = 0; }, disposed);
    pool.prewarm(2);
    const first = pool.obtain();
    first.x = 10;
    pool.recycle(first);
    pool.recycle(first);
    expect(pool.size).toBe(2);
    expect(pool.obtain()).toBe(first);
    expect(first.x).toBe(0);
    pool.clear();
    expect(disposed).toHaveBeenCalledTimes(2);
    pool.recycle(first);
    expect(pool.size).toBe(0);
    expect(pool.activeCount).toBe(0);
    expect(() => pool.prewarm(-1)).toThrow(RangeError);
  });
});

describe('StorageManager', () => {
  const isNumber = (value: unknown): value is number => typeof value === 'number';
  it('migrates one version at a time and validates loaded data', () => {
    const records = new Map([['test:score', JSON.stringify({ version: 1, data: 2 })]]);
    const backend: StorageBackend = {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => { records.set(key, value); },
      removeItem: (key) => { records.delete(key); },
    };
    const storage = new StorageManager({ namespace: 'test', version: 3, backend, migrations: {
      2: (data) => isNumber(data) ? data + 1 : 0,
      3: (data) => isNumber(data) ? data * 2 : 0,
    } });
    expect(storage.get('score', 0, isNumber)).toBe(6);
    expect(JSON.parse(records.get('test:score') ?? '{}')).toEqual({ version: 3, data: 6 });
    records.set('test:bad', '{');
    expect(storage.get('bad', 9, isNumber)).toBe(9);
    records.set('test:future', JSON.stringify({ version: 9, data: 99 }));
    expect(storage.get('future', 9, isNumber)).toBe(9);
  });

  it('survives denied storage, cyclic input, failed deletion and wrong schema', () => {
    const backend: StorageBackend = {
      getItem: () => JSON.stringify({ version: 1, data: 3 }),
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('denied'); },
    };
    const storage = new StorageManager({ namespace: 'test', version: 1, backend });
    expect(storage.set('score', 7)).toBe(true);
    expect(storage.get('score', 0, isNumber)).toBe(7);
    storage.remove('score');
    expect(storage.get('score', 0, isNumber)).toBe(0);
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    expect(storage.set('bad', cycle)).toBe(false);
    expect(storage.set('undefined', undefined)).toBe(false);
    const memory = new StorageManager({ namespace: 'memory', version: 1, backend: null });
    memory.set('score', 'wrong');
    expect(memory.get('score', 0, isNumber)).toBe(0);
  });
});

describe('MockPlatformAdapter', () => {
  it('respects reward cancellation, interstitial cooldown and fallback translations', async () => {
    let clock = 0;
    const platform = new MockPlatformAdapter({ rewarded: false, now: () => clock, dictionary: { score: 'Score {n}' } });
    expect(await platform.showRewardedAd('revive')).toEqual({ rewarded: false, reason: 'cancelled' });
    expect(await platform.showInterstitial('end')).toBe(true);
    expect(await platform.showInterstitial('end')).toBe(false);
    clock = 90_000;
    expect(await platform.showInterstitial('end')).toBe(true);
    expect(platform.translate('score', { n: 12 })).toBe('Score 12');
    expect(platform.translate('missing')).toBe('missing');
    platform.track('game_start', { seed: 42 });
    expect(platform.events[0]?.data).toEqual({ seed: 42 });
    expect(await platform.submitScore(128.9)).toBe(true);
    expect(await platform.submitScore(-5)).toBe(false);
    expect(platform.submittedScores).toEqual([128]);
    platform.gameplayStart();
    expect(platform.isGameplayActive).toBe(true);
    platform.gameplayStop();
    expect(platform.isGameplayActive).toBe(false);
  });
});

describe('PortalPlatformAdapter', () => {
  it('bridges CloudArcade ca_api, parent postMessage events, and portal commands', async () => {
    const posted: unknown[] = [];
    const submitScoreSpy = vi.fn();
    const showAdSpy = vi.fn();
    let messageHandler: ((event: MessageEvent) => void) | undefined;
    const fakeParent = {
      ca_api: { submit_score: submitScoreSpy, show_ad: showAdSpy },
      postMessage: vi.fn((payload: unknown) => { posted.push(payload); }),
    };
    const fakeWindow = {
      parent: fakeParent,
      addEventListener: vi.fn((type: string, listener: (event: MessageEvent) => void) => {
        if (type === 'message') messageHandler = listener;
      }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('window', fakeWindow);
    try {
      const onMuteChange = vi.fn();
      const onPause = vi.fn();
      const portal = new PortalPlatformAdapter({
        platform: 'rosgames',
        adTimeoutMs: 20,
        handlers: { onMuteChange, onPause },
      });
      portal.notifyLoadingProgress(0.5);
      portal.notifyReady();
      portal.gameplayStart();
      expect(await portal.submitScore(950)).toBe(true);
      expect(submitScoreSpy).toHaveBeenCalledWith(950);
      expect(posted).toContainEqual({ source: 'rosgames-game', type: 'loading_progress', payload: { progress: 0.5 } });
      expect(posted).toContainEqual({ source: 'rosgames-game', type: 'ready', payload: { platform: 'rosgames' } });
      expect(posted).toContainEqual({ source: 'rosgames-game', type: 'gameplay_start', payload: {} });
      expect(posted).toContainEqual({ source: 'rosgames-game', type: 'submit_score', payload: { score: 950 } });
      expect(posted).toContainEqual({ type: 'score', score: 950 });

      messageHandler?.({ origin: 'https://www.rosgames.com', data: { source: 'rosgames-portal', type: 'mute', payload: { muted: true } } } as MessageEvent);
      messageHandler?.({ origin: 'https://www.rosgames.com', data: { source: 'rosgames-portal', type: 'pause' } } as MessageEvent);
      expect(onMuteChange).toHaveBeenCalledWith(true);
      expect(onPause).toHaveBeenCalledTimes(1);

      const adPromise = portal.showRewardedAd('revive');
      expect(showAdSpy).toHaveBeenCalledWith('ima');
      const adReq = posted.find((item) => typeof item === 'object' && item !== null && (item as { type?: string }).type === 'ad_request') as { payload: { requestId: string } };
      messageHandler?.({
        origin: 'https://www.rosgames.com',
        data: { source: 'rosgames-portal', type: 'ad_result', payload: { requestId: adReq.payload.requestId, rewarded: true } },
      } as MessageEvent);
      expect(await adPromise).toEqual({ rewarded: true, reason: 'completed' });
      portal.destroy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('InputManager', () => {
  it('tracks physical key codes, normalizes diagonal axes, blocks scroll keys and clears on blur', () => {
    const keyTarget = new EventTarget();
    const pointerTarget = new EventTarget();
    const input = new InputManager({ keyboardTarget: keyTarget, pointerTarget });

    const spaceEvent = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Space', repeat: false });
    keyTarget.dispatchEvent(spaceEvent);
    expect(spaceEvent.defaultPrevented).toBe(true);
    expect(input.isActionDown('primary')).toBe(true);
    expect(input.justPressed('primary')).toBe(true);

    input.endFrame();
    expect(input.isActionDown('primary')).toBe(true);
    expect(input.justPressed('primary')).toBe(false);

    // 中文输入法激活时 event.key 可能是 'Process'，但物理键码 event.code 仍是 'KeyW' / 'KeyD'
    keyTarget.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW', key: 'Process', repeat: false }));
    keyTarget.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyD', key: 'Process', repeat: false }));
    const axis = input.getMoveAxis();
    expect(Math.hypot(axis.x, axis.y)).toBeCloseTo(1, 5);

    const wheelEvent = Object.assign(new Event('wheel', { cancelable: true }), { deltaY: 120 });
    pointerTarget.dispatchEvent(wheelEvent);
    expect(wheelEvent.defaultPrevented).toBe(true);
    expect(input.wheel).toBe(120);

    const menuEvent = new Event('contextmenu', { cancelable: true });
    pointerTarget.dispatchEvent(menuEvent);
    expect(menuEvent.defaultPrevented).toBe(true);

    pointerTarget.dispatchEvent(Object.assign(new Event('pointerdown'), { clientX: 640, clientY: 360, button: 0, pointerType: 'mouse' }));
    expect(input.getWorldPointer((x, y) => ({ x: x * 2, y: y * 2 }))).toEqual({ x: 1280, y: 720 });

    // 窗口失焦清空所有按键，防止切回后角色卡键乱跑
    keyTarget.dispatchEvent(new Event('blur'));
    expect(input.isActionDown('up')).toBe(false);
    expect(input.pointer.isDown).toBe(false);

    input.destroy();
  });
});

describe('AudioManager', () => {
  it('can be created and disposed outside the browser', async () => {
    const audio = new AudioManager();
    expect(await audio.unlock()).toBe(false);
    audio.setMuted(true);
    expect(audio.isMuted).toBe(true);
    expect(audio.playTone()).toBe(false);
    await audio.destroy();
    expect(await audio.unlock()).toBe(false);
  });

  it('unlocks on gestures, mutes on visibility changes and removes listeners', async () => {
    const target = new EventTarget();
    let hidden = false;
    Object.defineProperty(target, 'hidden', { get: () => hidden });
    const gains: { gain: { setValueAtTime: ReturnType<typeof vi.fn> }; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume = vi.fn(async () => {});
      close = vi.fn(async () => {});
      createGain() {
        const gain = { gain: { setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
        gains.push(gain);
        return gain;
      }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);
    try {
      const audio = new AudioManager(target as Document);
      target.dispatchEvent(new Event('pointerdown'));
      await Promise.resolve();
      // master + sfxBus + bgmBus
      expect(gains).toHaveLength(3);
      hidden = true;
      target.dispatchEvent(new Event('visibilitychange'));
      expect(gains[0]?.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
      audio.setMuted(true);
      hidden = false;
      target.dispatchEvent(new Event('visibilitychange'));
      expect(gains[0]?.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
      audio.setMuted(false);
      expect(gains[0]?.gain.setValueAtTime).toHaveBeenLastCalledWith(1, 0);
      audio.setSfxMuted(true);
      expect(audio.isSfxMuted).toBe(true);
      expect(gains[1]?.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
      audio.setBgmMuted(true);
      expect(audio.isBgmMuted).toBe(true);
      expect(gains[2]?.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
      await audio.destroy();
      target.dispatchEvent(new Event('touchstart'));
      expect(gains).toHaveLength(3);
    } finally { vi.unstubAllGlobals(); }
  });

  it('loads audio buffers, plays SFX and looping BGM, and cleans up on stop/destroy', async () => {
    const sources: { buffer: unknown; loop: boolean; playbackRate: { value: number }; onended: (() => void) | null; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume = vi.fn(async () => {});
      close = vi.fn(async () => {});
      decodeAudioData = vi.fn(async () => ({ duration: 1.5 }));
      createGain() {
        return { gain: { setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
      }
      createBufferSource() {
        const source = {
          buffer: null as unknown,
          loop: false,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        sources.push(source);
        return source;
      }
    }
    const fetchMock = vi.fn(async (url: string) => ({
      ok: url !== 'assets/missing.mp3',
      arrayBuffer: async () => new ArrayBuffer(8),
    }));
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('fetch', fetchMock);
    try {
      const audio = new AudioManager();
      await audio.unlock();
      expect(await audio.loadSound('missing', 'assets/missing.mp3')).toBe(false);
      // 并发重复加载同一 id 只发起一次 fetch
      const [first, second] = await Promise.all([
        audio.loadSound('hit', 'assets/hit.mp3'),
        audio.loadSound('hit', 'assets/hit.mp3'),
      ]);
      expect(first).toBe(true);
      expect(second).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(audio.playSfx('hit', { volume: 0.8, rate: 1.2 })).toBe(true);
      expect(sources).toHaveLength(1);
      expect(sources[0]?.playbackRate.value).toBe(1.2);
      expect(audio.playBgm('hit', { volume: 0.5, loop: true })).toBe(true);
      expect(audio.currentBgm).toBe('hit');
      expect(sources[1]?.loop).toBe(true);
      audio.stopBgm();
      expect(audio.currentBgm).toBeUndefined();
      expect(sources[1]?.stop).toHaveBeenCalledTimes(1);
      audio.setSfxMuted(true);
      expect(audio.playSfx('hit')).toBe(false);
      await audio.destroy();
      expect(audio.playBgm('hit')).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
});
