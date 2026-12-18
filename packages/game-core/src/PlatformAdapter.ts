export type AnalyticsValue = string | number | boolean | null;
export interface RewardResult { rewarded: boolean; reason: 'completed' | 'cancelled' | 'unavailable' }

/** CloudArcade /js/api.js 暴露的全局接口最小类型声明。 */
export interface CloudArcadeApi {
  submit_score?(score: number): unknown;
  show_ad?(tag?: string): unknown;
  get_current_user?(): Promise<string>;
  get_scoreboard?(conf: { type: string; amount: number }): Promise<string>;
}

/** 宿主门户下发给 iframe 游戏的控制指令与广告生命周期钩子。 */
export interface PortalCommandHandlers {
  onMuteChange?: (muted: boolean) => void;
  onPause?: () => void;
  onResume?: () => void;
  /** 外层宿主确认开始播放插屏/激励广告时触发（应临时静音游戏音频，不覆盖玩家持久化偏好）。 */
  onAdStart?: () => void;
  /** 外层宿主广告播放结束或关闭时触发（恢复广告前的音频状态）。 */
  onAdEnd?: () => void;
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
  /**
   * 第一阶段握手超时毫秒数（默认 500ms）：
   * 等待外层门户返回 `ad_started` 确认接管广告或直接返回 `ad_result`；
   * 若超时仍无响应（如本地独立调试或外层未挂载广告桥），立即回退到本地 Mock 默认行为，零卡顿。
   */
  adTimeoutMs?: number;
  /**
   * 第二阶段广告播放最长等待毫秒数（默认 65000ms）：
   * 一旦外层门户在握手期内发来 `ad_started`，适配器将耐心等待玩家看完 15~30s 的真实激励/插屏视频；
   * 超出此上限仍未收到 `ad_result` 时安全解锁并返回失败，防止第三方广告 SDK 异常卡死游戏。
   */
  adPlaybackTimeoutMs?: number;
  /** 接收外层门户控制指令（静音/暂停/恢复/广告临时静音钩子）。 */
  handlers?: PortalCommandHandlers;
  /**
   * 防扒包域名白名单（支持精确域名如 'rosgames.com' 或通配子域 '*.rosgames.com'；也可通过构建环境变量 VITE_ALLOWED_HOSTS 逗号分隔注入）。
   * 未配置或处于 localhost / 127.0.0.1 本地调试时默认放行；一旦检测到静态包被盗扒至未授权陌生域名，自动挂载正版导流遮罩。
   */
  allowedHosts?: readonly string[];
  /** 触发防扒包保护时引导玩家跳转的正版门户地址，默认 'https://www.rosgames.com/'。 */
  officialUrl?: string;
}

function parseEnvAllowedHosts(): readonly string[] {
  try {
    const meta = import.meta as unknown as { env?: Readonly<Record<string, unknown>> };
    const raw = meta.env?.VITE_ALLOWED_HOSTS;
    if (typeof raw !== 'string' || !raw.trim()) return [];
    return raw.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
  } catch {
    return [];
  }
}

function matchesHostPattern(hostname: string, pattern: string): boolean {
  const host = hostname.trim().toLowerCase();
  const rule = pattern.trim().toLowerCase();
  if (!host || !rule) return false;
  if (rule.startsWith('*.')) {
    const base = rule.slice(2);
    return host === base || host.endsWith(`.${base}`);
  }
  return host === rule || host === `www.${rule}`;
}

interface PendingAdRequest {
  onStarted: () => void;
  onResult: (payload: Readonly<Record<string, unknown>>) => void;
  cancel: () => void;
}

/**
 * 自建 PC 门户（ROSGames / CloudArcade / 多站点分发中心）适配器：
 * - 自动探测本窗口或同源父窗口的 CloudArcade `ca_api`（submit_score / show_ad），无需硬编码绝对路径脚本；
 * - 支持两段式广告握手协议（`ad_request` -> `ad_started` -> `ad_result`），完美兼容外层 Google H5 Games Ads (`adBreak`) 与 IMA 视频广告；
 * - 同步通过 window.parent.postMessage 发送标准门户生命周期与分数消息；
 * - 独立运行或本地开发无外层宿主时自动回退到 Mock 行为，零网络报错。
 */
export class PortalPlatformAdapter extends MockPlatformAdapter {
  private readonly targetOrigin: string;
  private readonly adTimeoutMs: number;
  private readonly adPlaybackTimeoutMs: number;
  private readonly handlers: PortalCommandHandlers | undefined;
  private readonly allowedHosts: readonly string[];
  private readonly officialUrl: string;
  private readonly hostAuthorized: boolean;
  private readonly pendingAds = new Map<string, PendingAdRequest>();
  private requestCounter = 0;
  private destroyed = false;

  constructor(options: PortalPlatformOptions = {}) {
    super({ ...options, platform: options.platform ?? 'rosgames' });
    this.targetOrigin = options.targetOrigin ?? '*';
    this.adTimeoutMs = options.adTimeoutMs ?? 500;
    this.adPlaybackTimeoutMs = options.adPlaybackTimeoutMs ?? 65_000;
    this.handlers = options.handlers;
    this.allowedHosts = options.allowedHosts ?? parseEnvAllowedHosts();
    this.officialUrl = options.officialUrl ?? 'https://www.rosgames.com/';
    this.hostAuthorized = this.verifyHostAuthorization();
    if (typeof window !== 'undefined') {
      window.addEventListener('message', this.onMessage);
      this.postToPortal('boot', { platform: this.platform });
      if (!this.hostAuthorized) {
        this.mountAntiScrapeOverlay();
      }
    }
  }

  /** 当前运行域名及父层嵌入窗口是否通过防扒包白名单校验。 */
  get isHostAuthorized(): boolean {
    return this.hostAuthorized;
  }

  /**
   * 请求外层门户切换全屏（专门解决 iPhone Safari 不支持 iframe 原生 Fullscreen API 的痛点，由外层 portal-bridge 激活网页伪全屏）。
   */
  requestPortalFullscreen(mode: 'toggle' | 'enter' | 'exit' = 'toggle'): boolean {
    return this.postToPortal('fullscreen_request', { mode });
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
    return this.requestPortalAd<RewardResult>(
      'rewarded',
      placement,
      () => super.showRewardedAd(placement),
      () => ({ rewarded: false, reason: 'unavailable' }),
      (payload) => {
        const rewarded = Boolean(payload.rewarded);
        const reason: RewardResult['reason'] = rewarded
          ? 'completed'
          : (payload.reason === 'unavailable' ? 'unavailable' : 'cancelled');
        return { rewarded, reason };
      },
    );
  }

  override async showInterstitial(placement: string): Promise<boolean> {
    const allowed = await super.showInterstitial(placement);
    if (!allowed) return false;
    const ca = this.resolveCloudArcade();
    try { ca?.show_ad?.(); } catch { /* Ignore host ad error. */ }
    if (!this.isEmbedded()) return true;
    return this.requestPortalAd<boolean>(
      'interstitial',
      placement,
      async () => true,
      () => false,
      (payload) => (typeof payload.shown === 'boolean' ? payload.shown : Boolean(payload.rewarded ?? true)),
    );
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
    for (const pending of this.pendingAds.values()) {
      pending.cancel();
    }
    this.pendingAds.clear();
  }

  private requestPortalAd<T>(
    kind: 'rewarded' | 'interstitial',
    placement: string,
    onHandshakeFallback: () => Promise<T>,
    onPlaybackAbort: () => T,
    mapResult: (payload: Readonly<Record<string, unknown>>) => T,
  ): Promise<T> {
    if (this.destroyed) return Promise.resolve(onPlaybackAbort());
    const requestId = `ad-${++this.requestCounter}`;
    return new Promise<T>((resolve) => {
      let started = false;
      let timer = setTimeout(() => {
        if (this.pendingAds.delete(requestId)) {
          void onHandshakeFallback().then(resolve);
        }
      }, this.adTimeoutMs);

      const finishAd = (value: T): void => {
        clearTimeout(timer);
        if (started) {
          started = false;
          this.handlers?.onAdEnd?.();
        }
        resolve(value);
      };

      this.pendingAds.set(requestId, {
        onStarted: () => {
          if (started) return;
          started = true;
          clearTimeout(timer);
          this.handlers?.onPause?.();
          this.handlers?.onAdStart?.();
          timer = setTimeout(() => {
            if (this.pendingAds.delete(requestId)) {
              finishAd(onPlaybackAbort());
            }
          }, this.adPlaybackTimeoutMs);
        },
        onResult: (payload) => {
          this.pendingAds.delete(requestId);
          finishAd(mapResult(payload));
        },
        cancel: () => {
          finishAd(onPlaybackAbort());
        },
      });

      this.postToPortal('ad_request', { kind, placement, requestId });
    });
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

  private verifyHostAuthorization(): boolean {
    if (this.allowedHosts.length === 0 || typeof window === 'undefined' || !window.location) return true;
    const localNames = new Set(['localhost', '127.0.0.1', '[::1]', '']);
    const selfHost = (window.location.hostname || '').toLowerCase();
    if (localNames.has(selfHost)) return true;
    const isAllowed = (host: string): boolean =>
      localNames.has(host) || this.allowedHosts.some((pattern) => matchesHostPattern(host, pattern));
    if (!isAllowed(selfHost)) return false;
    const ancestors = window.location.ancestorOrigins;
    if (ancestors && ancestors.length > 0) {
      for (let i = 0; i < ancestors.length; i += 1) {
        const origin = ancestors[i];
        if (!origin) continue;
        try {
          const ancestorHost = new URL(origin).hostname.toLowerCase();
          if (!isAllowed(ancestorHost)) return false;
        } catch {
          return false;
        }
      }
    }
    return true;
  }

  private mountAntiScrapeOverlay(): void {
    if (typeof document === 'undefined' || !document.body) return;
    const overlay = document.createElement('div');
    overlay.setAttribute('data-ros-domain-guard', 'true');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(15,23,42,0.96);color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px;';
    const title = document.createElement('h2');
    title.textContent = 'Official Edition Available on ROSGames';
    title.style.cssText = 'margin:0 0 12px;font-size:24px;font-weight:800;';
    const desc = document.createElement('p');
    desc.textContent = 'Play the full authorized version with cloud leaderboards and updates on our official portal.';
    desc.style.cssText = 'margin:0 0 24px;font-size:15px;color:#cbd5e1;max-width:440px;line-height:1.5;';
    const link = document.createElement('a');
    link.href = this.officialUrl;
    link.target = '_top';
    link.rel = 'noopener';
    link.textContent = 'Play Now on Official Site →';
    link.style.cssText = 'display:inline-block;padding:14px 28px;border-radius:999px;background:#38bdf8;color:#0f172a;font-weight:800;text-decoration:none;font-size:16px;';
    overlay.append(title, desc, link);
    document.body.appendChild(overlay);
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
    } else if (message.type === 'ad_started' && typeof message.payload?.requestId === 'string') {
      this.pendingAds.get(message.payload.requestId)?.onStarted();
    } else if (message.type === 'ad_result' && typeof message.payload?.requestId === 'string') {
      this.pendingAds.get(message.payload.requestId)?.onResult(message.payload ?? {});
    }
  };
}
