/** frequency 单位为 Hz，duration 为秒，volume 播放时限制到有效增益范围。 */
export interface ToneOptions { frequency?: number; duration?: number; volume?: number }
/** 音效播放参数：volume 限制到 (0, 1]，rate 为播放速率（默认 1），pan 为立体声声像 [-1, 1]。 */
export interface SfxOptions { volume?: number; rate?: number; pan?: number }
/** 背景音乐播放参数：默认循环播放。 */
export interface BgmOptions { volume?: number; loop?: boolean }

/** 延迟创建 WebAudio；支持合成音调与音频文件 SFX/BGM，首次手势解锁，无 document 环境可安全构造。 */
export class AudioManager {
  private context: AudioContext | undefined;
  private master: GainNode | undefined;
  private sfxBus: GainNode | undefined;
  private bgmBus: GainNode | undefined;
  private readonly tones = new Set<OscillatorNode>();
  private readonly activeSfx = new Set<AudioBufferSourceNode>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly pendingLoads = new Map<string, Promise<boolean>>();
  private bgmSource: AudioBufferSourceNode | undefined;
  private bgmGain: GainNode | undefined;
  private bgmId: string | undefined;
  private muted = false;
  private sfxMuted = false;
  private bgmMuted = false;
  private hidden = false;
  private destroyed = false;
  private readonly target: Document | undefined;

  constructor(target?: Document) {
    this.target = target ?? (typeof document === 'undefined' ? undefined : document);
    this.hidden = this.target?.hidden ?? false;
    this.target?.addEventListener('pointerdown', this.onUnlock);
    this.target?.addEventListener('touchstart', this.onUnlock, { passive: true });
    this.target?.addEventListener('visibilitychange', this.onVisibility);
  }

  get isMuted(): boolean { return this.muted; }
  get isSfxMuted(): boolean { return this.sfxMuted; }
  get isBgmMuted(): boolean { return this.bgmMuted; }
  get currentBgm(): string | undefined { return this.bgmId; }

  /** 请求创建/恢复上下文；成功后撤掉手势监听，不支持或被拒绝时返回 false。 */
  async unlock(): Promise<boolean> {
    if (this.destroyed || typeof AudioContext === 'undefined') return false;
    try {
      this.ensureContext();
      if (!this.context) return false;
      await this.context.resume();
      if (this.destroyed) return false;
      const running = this.context.state === 'running';
      if (running) this.detachUnlock();
      return running;
    } catch { return false; }
  }

  /** 设置全局静音偏好；前后台切换只改变实际增益，不覆盖该偏好。 */
  setMuted(value: boolean): void {
    this.muted = value;
    this.updateGain();
  }

  /** 单独控制 SFX 通道静音偏好。 */
  setSfxMuted(value: boolean): void {
    this.sfxMuted = value;
    this.updateGain();
  }

  /** 单独控制 BGM 通道静音偏好。 */
  setBgmMuted(value: boolean): void {
    this.bgmMuted = value;
    this.updateGain();
  }

  /** 异步加载并解码音频文件到内存缓存；重复加载自动去重，失败返回 false 不阻断业务。 */
  async loadSound(id: string, url: string): Promise<boolean> {
    if (this.destroyed || !id || !url || typeof fetch === 'undefined') return false;
    if (this.buffers.has(id)) return true;
    const inflight = this.pendingLoads.get(id);
    if (inflight) return inflight;
    const task = (async (): Promise<boolean> => {
      try {
        this.ensureContext();
        const context = this.context;
        if (!context) return false;
        const response = await fetch(url);
        if (!response.ok || this.destroyed) return false;
        const data = await response.arrayBuffer();
        if (this.destroyed) return false;
        const buffer = await context.decodeAudioData(data);
        if (this.destroyed) return false;
        this.buffers.set(id, buffer);
        return true;
      } catch {
        return false;
      } finally {
        this.pendingLoads.delete(id);
      }
    })();
    this.pendingLoads.set(id, task);
    return task;
  }

  /** 播放已加载的 SFX；未解锁、后台、静音、未加载或并发达 16 路时返回 false。 */
  playSfx(id: string, { volume = 1, rate = 1, pan = 0 }: SfxOptions = {}): boolean {
    const context = this.context;
    const buffer = this.buffers.get(id);
    if (!context || !this.sfxBus || !buffer || context.state !== 'running' || this.muted || this.sfxMuted || this.hidden || this.destroyed) return false;
    if (!Number.isFinite(volume) || volume <= 0 || !Number.isFinite(rate) || rate <= 0 || this.tones.size + this.activeSfx.size >= 16) return false;
    const source = context.createBufferSource();
    const gain = context.createGain();
    const clampedPan = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
    const panner = clampedPan !== 0 && typeof context.createStereoPanner === 'function' ? context.createStereoPanner() : undefined;
    source.buffer = buffer;
    source.playbackRate.value = Math.max(0.25, Math.min(rate, 4));
    gain.gain.setValueAtTime(Math.max(0.0001, Math.min(volume, 1)), context.currentTime);
    if (panner) {
      panner.pan.setValueAtTime(clampedPan, context.currentTime);
      source.connect(gain);
      gain.connect(panner);
      panner.connect(this.sfxBus);
    } else {
      source.connect(gain);
      gain.connect(this.sfxBus);
    }
    this.activeSfx.add(source);
    source.onended = () => {
      this.activeSfx.delete(source);
      source.disconnect();
      gain.disconnect();
      panner?.disconnect();
    };
    source.start(context.currentTime);
    return true;
  }

  /** 平滑调整当前播放中的 BGM 音量（用于暂停压低、爆炸/胜利动态闪避 Ducking）。 */
  setBgmVolume(volume: number, rampSec = 0.16): void {
    const context = this.context;
    const gain = this.bgmGain;
    if (!context || !gain || this.destroyed || !Number.isFinite(volume)) return;
    const target = Math.max(0.0001, Math.min(1, volume));
    const now = context.currentTime;
    try {
      gain.gain.cancelScheduledValues?.(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      if (rampSec > 0.005 && typeof gain.gain.linearRampToValueAtTime === 'function') {
        gain.gain.linearRampToValueAtTime(target, now + rampSec);
      } else {
        gain.gain.setValueAtTime(target, now);
      }
    } catch {
      gain.gain.setValueAtTime(target, now);
    }
  }

  /** 播放单轨 BGM（默认循环）；切换曲目会自动停止上一首。 */
  playBgm(id: string, { volume = 0.6, loop = true }: BgmOptions = {}): boolean {
    const context = this.context;
    const buffer = this.buffers.get(id);
    if (!context || !this.bgmBus || !buffer || context.state !== 'running' || this.destroyed) return false;
    if (!Number.isFinite(volume) || volume <= 0) return false;
    this.stopBgm();
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = loop;
    gain.gain.setValueAtTime(Math.max(0.0001, Math.min(volume, 1)), context.currentTime);
    source.connect(gain);
    gain.connect(this.bgmBus);
    source.onended = () => {
      if (this.bgmSource === source) {
        this.bgmSource = undefined;
        this.bgmGain = undefined;
        this.bgmId = undefined;
      }
      source.disconnect();
      gain.disconnect();
    };
    this.bgmSource = source;
    this.bgmGain = gain;
    this.bgmId = id;
    source.start(context.currentTime);
    return true;
  }

  /** 停止当前 BGM 并释放播放节点。 */
  stopBgm(): void {
    if (!this.bgmSource) return;
    const source = this.bgmSource;
    const gain = this.bgmGain;
    this.bgmSource = undefined;
    this.bgmGain = undefined;
    this.bgmId = undefined;
    source.onended = null;
    try { source.stop(); } catch { /* 已自然结束时忽略。 */ }
    source.disconnect();
    gain?.disconnect();
  }

  /** 播放轻量反馈音；未解锁、后台、静音、参数非法或并发达到 16 时返回 false。 */
  playTone({ frequency = 440, duration = 0.12, volume = 0.12 }: ToneOptions = {}): boolean {
    const context = this.context;
    if (!context || !this.sfxBus || context.state !== 'running' || this.muted || this.sfxMuted || this.hidden || this.destroyed) return false;
    if (!Number.isFinite(frequency) || frequency <= 0 || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(volume) || this.tones.size + this.activeSfx.size >= 16) return false;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const now = context.currentTime;
    oscillator.frequency.value = Math.min(frequency, context.sampleRate / 2);
    gain.gain.setValueAtTime(Math.max(0.0001, Math.min(volume, 1)), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain);
    gain.connect(this.sfxBus);
    this.tones.add(oscillator);
    oscillator.onended = () => {
      this.tones.delete(oscillator);
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(now);
    oscillator.stop(now + duration);
    return true;
  }

  /** 停止音调/SFX/BGM、清空解码缓存、撤销监听并关闭上下文；销毁后的实例不可再次解锁。 */
  async destroy(): Promise<void> {
    this.destroyed = true;
    this.detachUnlock();
    this.target?.removeEventListener('visibilitychange', this.onVisibility);
    this.stopBgm();
    for (const oscillator of this.tones) {
      oscillator.onended = null;
      oscillator.stop();
      oscillator.disconnect();
    }
    this.tones.clear();
    for (const source of this.activeSfx) {
      source.onended = null;
      try { source.stop(); } catch { /* 已结束时忽略。 */ }
      source.disconnect();
    }
    this.activeSfx.clear();
    this.buffers.clear();
    this.pendingLoads.clear();
    this.sfxBus?.disconnect();
    this.bgmBus?.disconnect();
    this.master?.disconnect();
    try { await this.context?.close(); } catch { /* 上下文已关闭或平台不支持时仍完成本地释放。 */ }
    this.context = undefined;
    this.master = undefined;
    this.sfxBus = undefined;
    this.bgmBus = undefined;
  }

  private ensureContext(): void {
    if (this.context || typeof AudioContext === 'undefined') return;
    this.context = new AudioContext();
    this.master = this.context.createGain();
    this.sfxBus = this.context.createGain();
    this.bgmBus = this.context.createGain();
    this.sfxBus.connect(this.master);
    this.bgmBus.connect(this.master);
    this.master.connect(this.context.destination);
    this.updateGain();
  }

  private readonly onUnlock = (): void => { void this.unlock(); };
  private readonly onVisibility = (): void => {
    this.hidden = this.target?.hidden ?? false;
    this.updateGain();
  };
  private detachUnlock(): void {
    this.target?.removeEventListener('pointerdown', this.onUnlock);
    this.target?.removeEventListener('touchstart', this.onUnlock);
  }
  private updateGain(): void {
    if (!this.context || !this.master) return;
    const now = this.context.currentTime;
    this.master.gain.setValueAtTime(this.muted || this.hidden ? 0 : 1, now);
    this.sfxBus?.gain.setValueAtTime(this.sfxMuted ? 0 : 1, now);
    this.bgmBus?.gain.setValueAtTime(this.bgmMuted ? 0 : 1, now);
  }
}
