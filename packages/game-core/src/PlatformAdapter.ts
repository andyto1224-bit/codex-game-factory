export type AnalyticsValue = string | number | boolean | null;
export interface RewardResult { rewarded: boolean; reason: 'completed' | 'cancelled' | 'unavailable' }

/** CloudArcade /js/api.js 暴露的全局接口最小类型声明。 */
export interface CloudArcadeApi {
  submit_score?(score: number): unknown;
  show_ad?(tag?: string): unknown;
  get_current_user?(): Promise<string>;
  get_scoreboard?(conf: { type: string; amount: number }): Promise<string>;
}

/** 宿主门户下发给 iframe 游戏的控制指令。 */
export interface PortalCommandHandlers {
  onMuteChange?: (muted: boolean) => void;
  onPause?: () => void;
  onResume?: () => void;
}

/** 所有广告、排行榜、生命周期埋点和多语言的统一入口。 */
export interface IPlatformAdapter {
  readonly platform: string;
  /** placement 标记广告位；业务仅在结果 rewarded=true 时发放复活/奖励。 */
  showRewardedAd(placement: string): Promise<RewardResult>;
  /** 返回是否展示；冷却、失败和 SDK 生命周期由平台实现管理。 */
  showInterstitial(placement: string): Promise<boolean>;
  /** 向门户平台（如 CloudArcade 排行榜）提交分数；返回是否已投递。 */
  submitScore(score: number): Promise<boolean>;
  /** 上报首屏资源预加载真实进度（0..1），供外层门户同步加载条。 */
  notifyLoadingProgress(progress: number): void;
  /** 首屏核心资源预加载完毕、可交互开始页就绪时通知外层门户。 */
  notifyReady(): void;
  /** 通知门户平台玩家进入/离开实时可操作状态（对齐 Poki/CrazyGames/Portal 标准）。 */
  gameplayStart(): void;
  gameplayStop(): void;
  /** 参数仅接受可序列化标量；调用方不写用户隐私、凭据或原始存档。 */
  track(event: string, data?: Readonly<Record<string, AnalyticsValue>>): void;
  /** 按 key 查文本，并替换 params 中的命名变量。 */
  translate(key: string, params?: Readonly<Record<string, string | number>>): string;
}

export interface MockPlatformOptions {
  platform?: string;
  rewarded?: boolean;
  interstitialCooldownMs?: number;
  now?: () => number;
  dictionary?: Readonly<Record<string, string>>;
}

/** 本地模拟器，无广告或埋点网络请求；platform 名字不代表真实 SDK 已接入。 */
export class MockPlatformAdapter implements IPlatformAdapter {
  readonly platform: string;
  readonly events: { event: string; data: Readonly<Record<string, AnalyticsValue>> }[] = [];
  readonly submittedScores: number[] = [];
  private loadingProgress = 0;
  private readyNotified = false;
  private gameplayActive = false;
  private lastInterstitial = -Infinity;
  private readonly now: () => number;

  constructor(private readonly options: MockPlatformOptions = {}) {
    this.platform = options.platform ?? 'mock';
    this.now = options.now ?? Date.now;
  }

  get lastLoadingProgress(): number { return this.loadingProgress; }
  get isReadyNotified(): boolean { return this.readyNotified; }
  get isGameplayActive(): boolean { return this.gameplayActive; }

  /** 默认立即模拟成功；rewarded=false 模拟用户取消，不发放奖励。 */
  async showRewardedAd(_placement: string): Promise<RewardResult> {
    const rewarded = this.options.rewarded ?? true;
    return { rewarded, reason: rewarded ? 'completed' : 'cancelled' };
  }

  /** 使用可注入时钟模拟插屏冷却，默认 90 秒；不会弹出真实广告。 */
  async showInterstitial(_placement: string): Promise<boolean> {
    const now = this.now();
    if (now - this.lastInterstitial < (this.options.interstitialCooldownMs ?? 90_000)) return false;
    this.lastInterstitial = now;
    return true;
  }

  /** 记录有效非负分数到内存列表，便于单测与白盒断言。 */
  async submitScore(score: number): Promise<boolean> {
    if (!Number.isFinite(score) || score < 0) return false;
    this.submittedScores.push(Math.floor(score));
    return true;
  }

  notifyLoadingProgress(progress: number): void {
    if (!Number.isFinite(progress)) return;
    this.loadingProgress = Math.max(0, Math.min(1, progress));
  }

  notifyReady(): void {
    this.loadingProgress = 1;
    this.readyNotified = true;
  }

  gameplayStart(): void { this.gameplayActive = true; }
  gameplayStop(): void { this.gameplayActive = false; }

  /** 只记录内存事件副本，保留最近 1000 条，便于白盒检查。 */
  track(event: string, data: Readonly<Record<string, AnalyticsValue>> = {}): void {
    this.events.push({ event, data: { ...data } });
    if (this.events.length > 1000) this.events.shift();
  }

  /** 缺失翻译时返回 key；已知变量插值，未知占位符原样保留。 */
  translate(key: string, params: Readonly<Record<string, string | number>> = {}): string {
    return (this.options.dictionary?.[key] ?? key).replace(/\{(\w+)\}/g, (token: string, name: string) => String(params[name] ?? token));
  }
}

export interface PortalPlatformOptions extends MockPlatformOptions {
  /** 允许通信的父窗口 origin，默认 '*'（门户公开嵌入）；私有场景可指定如 'https://www.rosgames.com'。 */
  targetOrigin?: string;
  /** 等待外层门户广告响应的超时毫秒数，超时自动回退到本地默认行为防止卡死游戏。 */
  adTimeoutMs?: number;
  /** 接收外层门户控制指令（静音/暂停/恢复）。 */
  handlers?: PortalCommandHandlers;
}

/**
 * 自建 PC 门户（ROSGames / CloudArcade）适配器：
 * - 自动探测本窗口或同源父窗口的 CloudArcade `ca_api`（submit_score / show_ad），无需硬编码绝对路径脚本；
 * - 同步通过 window.parent.postMessage 发送标准门户生命周期与分数消息；
 * - 独立运行或本地开发无外层宿主时自动回退到 Mock 行为，零网络报错。
 */
export class PortalPlatformAdapter extends MockPlatformAdapter {
  private readonly targetOrigin: string;
  private readonly adTimeoutMs: number;
  private readonly handlers: PortalCommandHandlers | undefined;
  private readonly pendingAds = new Map<string, (result: RewardResult) => void>();
  private requestCounter = 0;
  private destroyed = false;

  constructor(options: PortalPlatformOptions = {}) {
    super({ ...options, platform: options.platform ?? 'rosgames' });
    this.targetOrigin = options.targetOrigin ?? '*';
    this.adTimeoutMs = options.adTimeoutMs ?? 400;
    this.handlers = options.handlers;
    if (typeof window !== 'undefined') {
      window.addEventListener('message', this.onMessage);
      this.postToPortal('boot', { platform: this.platform });
    }
  }

  override notifyLoadingProgress(progress: number): void {
    super.notifyLoadingProgress(progress);
    this.postToPortal('loading_progress', { progress: this.lastLoadingProgress });
  }

  override notifyReady(): void {
    if (this.isReadyNotified) return;
    super.notifyReady();
    this.postToPortal('ready', { platform: this.platform });
  }

  override gameplayStart(): void {
    if (this.isGameplayActive) return;
    super.gameplayStart();
    this.postToPortal('gameplay_start', {});
  }

  override gameplayStop(): void {
    if (!this.isGameplayActive) return;
    super.gameplayStop();
    this.postToPortal('gameplay_stop', {});
  }

  override async submitScore(score: number): Promise<boolean> {
    const valid = await super.submitScore(score);
    if (!valid) return false;
    const normalized = Math.floor(score);
    const ca = this.resolveCloudArcade();
    try { await ca?.submit_score?.(normalized); } catch { /* 忽略宿主异常，继续 postMessage 投递。 */ }
    const posted = this.postToPortal('submit_score', { score: normalized });
    // 同时兼容 CloudArcade 通用 iframe 包装器约定的精简消息结构
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      try { window.parent.postMessage({ type: 'score', score: normalized }, this.targetOrigin); } catch { /* Ignore cross-origin frame errors. */ }
    }
    return Boolean(ca?.submit_score) || posted || valid;
  }

  override async showRewardedAd(placement: string): Promise<RewardResult> {
    const ca = this.resolveCloudArcade();
    if (!this.isEmbedded() && !ca?.show_ad) {
      return super.showRewardedAd(placement);
    }
    try { ca?.show_ad?.('ima'); } catch { /* Fallback to postMessage bridge. */ }
    if (!this.isEmbedded()) {
      return super.showRewardedAd(placement);
    }
    const requestId = `ad-${++this.requestCounter}`;
    return new Promise<RewardResult>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingAds.delete(requestId)) {
          void super.showRewardedAd(placement).then(resolve);
        }
      }, this.adTimeoutMs);
      this.pendingAds.set(requestId, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      this.postToPortal('ad_request', { kind: 'rewarded', placement, requestId });
    });
  }

  override async showInterstitial(placement: string): Promise<boolean> {
    const allowed = await super.showInterstitial(placement);
    if (!allowed) return false;
    const ca = this.resolveCloudArcade();
    try { ca?.show_ad?.(); } catch { /* Ignore host ad error. */ }
    this.postToPortal('ad_request', { kind: 'interstitial', placement });
    return true;
  }

  override track(event: string, data: Readonly<Record<string, AnalyticsValue>> = {}): void {
    super.track(event, data);
    this.postToPortal('track', { event, data });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', this.onMessage);
    }
    for (const resolve of this.pendingAds.values()) {
      resolve({ rewarded: false, reason: 'unavailable' });
    }
    this.pendingAds.clear();
  }

  private isEmbedded(): boolean {
    if (typeof window === 'undefined') return false;
    try { return Boolean(window.parent && window.parent !== window); } catch { return true; }
  }

  private resolveCloudArcade(): CloudArcadeApi | undefined {
    if (typeof window === 'undefined') return undefined;
    const own = (window as Window & { ca_api?: CloudArcadeApi }).ca_api;
    if (own) return own;
    try {
      if (window.parent && window.parent !== window) {
        return (window.parent as Window & { ca_api?: CloudArcadeApi }).ca_api;
      }
    } catch { /* 跨域嵌入时安全忽略，自动走 postMessage。 */ }
    return undefined;
  }

  private postToPortal(type: string, payload: Record<string, unknown>): boolean {
    if (!this.isEmbedded()) return false;
    try {
      window.parent.postMessage({ source: 'rosgames-game', type, payload }, this.targetOrigin);
      return true;
    } catch {
      return false;
    }
  }

  private readonly onMessage = (event: MessageEvent): void => {
    if (this.destroyed || (this.targetOrigin !== '*' && event.origin !== this.targetOrigin)) return;
    const body = event.data as unknown;
    if (typeof body !== 'object' || body === null || !('source' in body) || (body as { source: unknown }).source !== 'rosgames-portal') return;
    const message = body as { type?: unknown; payload?: Record<string, unknown> };
    if (message.type === 'mute' && typeof message.payload?.muted === 'boolean') {
      this.handlers?.onMuteChange?.(message.payload.muted);
    } else if (message.type === 'pause') {
      this.handlers?.onPause?.();
    } else if (message.type === 'resume') {
      this.handlers?.onResume?.();
    } else if (message.type === 'ad_result' && typeof message.payload?.requestId === 'string') {
      const resolver = this.pendingAds.get(message.payload.requestId);
      if (resolver) {
        this.pendingAds.delete(message.payload.requestId);
        const rewarded = Boolean(message.payload.rewarded);
        resolver({ rewarded, reason: rewarded ? 'completed' : 'cancelled' });
      }
    }
  };
}
