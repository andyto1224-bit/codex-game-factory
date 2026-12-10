import { Application, Container } from 'pixi.js';
import type { Ticker } from 'pixi.js';
import { SceneManager } from './SceneManager';
import type { Viewport } from './SceneManager';

export interface GameAppOptions {
  /** 设计安全区宽度，PC 门户默认 1280（16:9 横屏）；竖屏项目可传 360。 */
  designWidth?: number;
  /** 设计安全区高度，PC 门户默认 720（16:9 横屏）；竖屏项目可传 640。 */
  designHeight?: number;
  /**
   * 四角 HUD（资源栏、工具按钮、暂停）的最大缩放倍率，默认 1.15。
   * 玩法区与主视觉仍按 safe.scale 等比铺满；HUD 超过此倍率后不再放大，避免笔记本全屏 / 2K 屏按钮像砖头。
   */
  hudMaxScale?: number;
}

/** Pixi 薄壳：默认 1280×720 横屏安全区 + 背景延展层，集中管理 resize、全屏、坐标换算与失焦暂停。 */
export class GameApp {
  readonly pixi = new Application();
  readonly world = new Container();
  readonly background = new Container();
  readonly scenes: SceneManager;
  readonly designWidth: number;
  readonly designHeight: number;
  readonly hudMaxScale: number;
  private currentViewport: Viewport;
  private initialized = false;
  private destroyed = false;
  private paused = false;
  private hidden = document.hidden;
  private contextLost = false;
  private capAt2K = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onHidden: (reason: 'background' | 'blur' | 'contextlost') => void,
    options: GameAppOptions = {},
  ) {
    this.designWidth = options.designWidth ?? 1280;
    this.designHeight = options.designHeight ?? 720;
    this.hudMaxScale = Math.max(0.5, options.hudMaxScale ?? 1.15);
    this.currentViewport = this.measure();
    this.syncStageCssVars(this.currentViewport);
    this.scenes = new SceneManager({ world: this.world, background: this.background, viewport: this.currentViewport });
  }

  get viewport(): Viewport { return this.currentViewport; }
  get isFullscreen(): boolean { return Boolean(document.fullscreenElement); }

  /** v8 必须等待异步 init，再进入首个场景；DPR 上限 2 兼顾 PC Retina 屏清晰度与帧率。 */
  async init(): Promise<void> {
    await this.pixi.init({
      canvas: this.canvas, antialias: true, autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      backgroundColor: '#edf7ff', preference: 'webgl', autoStart: false,
    });
    this.capAt2K = this.shouldCapAt2K();
    this.initialized = true;
    if (this.destroyed) { this.pixi.destroy(false, { children: true }); return; }
    this.pixi.stage.addChild(this.background, this.world);
    this.pixi.ticker.add(this.tick);
    window.addEventListener('resize', this.resize);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.visibility);
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.resize();
    this.syncTicker();
  }

  /** 将浏览器客户端坐标（clientX/clientY）精确转换为安全区设计坐标（如 1280×720）。 */
  screenToWorld = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    const { safe } = this.currentViewport;
    return {
      x: (clientX - rect.left - safe.x) / safe.scale,
      y: (clientY - rect.top - safe.y) / safe.scale,
    };
  };

  /** 切换游戏外壳全屏状态；iframe 未授权或浏览器拒绝时安全返回 false。 */
  async toggleFullscreen(): Promise<boolean> {
    try {
      const host = this.canvas.parentElement ?? this.canvas;
      if (!document.fullscreenElement) {
        await host.requestFullscreen();
        return true;
      }
      await document.exitFullscreen();
      return false;
    } catch {
      return Boolean(document.fullscreenElement);
    }
  }

  /** 业务主动暂停与页面隐藏共同决定 Ticker，不会在前台自动覆盖用户暂停。 */
  setPaused(paused: boolean): void { this.paused = paused; this.syncTicker(); }
  private readonly tick = (ticker: Ticker): void => { this.scenes.update(Math.min(ticker.deltaMS / 1000, 0.05)); };
  private readonly onBlur = (): void => { this.onHidden('blur'); };
  private readonly visibility = (): void => {
    this.hidden = document.hidden;
    if (this.hidden) this.onHidden('background'); // 进入暂停屏，返回前台后仍由 UI 显式继续。
    this.syncTicker();
  };
  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.onHidden('contextlost');
    this.syncTicker();
  };
  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    this.resize();
    this.syncTicker();
  };
  private syncTicker(): void {
    if (!this.initialized || this.destroyed) return;
    if (this.paused || this.hidden || this.contextLost) this.pixi.stop();
    else this.pixi.start();
    if (!this.contextLost) this.pixi.render();
  }
  private shouldCapAt2K(): boolean {
    if (typeof navigator !== 'undefined' && navigator.webdriver) return true;
    if (
      typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(pointer: coarse)').matches
      && !window.matchMedia('(pointer: fine)').matches
    ) {
      return true;
    }
    try {
      const gl = this.canvas.getContext('webgl2') ?? this.canvas.getContext('webgl');
      if (!gl) return false;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
      return /swiftshader|llvmpipe|software|basic render driver/i.test(renderer);
    } catch {
      return false;
    }
  }
  private measure(): Viewport {
    // autoDensity 会写入画布内联尺寸；测量外层 shell，避免旧尺寸反向污染布局。
    const { width, height } = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    const style = getComputedStyle(document.documentElement);
    const inset = (side: string): number => Math.max(0, parseFloat(style.getPropertyValue(`--safe-${side}`)) || 0);
    const left = inset('left'); const right = inset('right');
    const top = inset('top'); const bottom = inset('bottom');
    const usableWidth = Math.max(1, width - left - right);
    const usableHeight = Math.max(1, height - top - bottom);
    const scale = Math.min(usableWidth / this.designWidth, usableHeight / this.designHeight);
    const cssWidth = Math.max(1, width);
    const cssHeight = Math.max(1, height);
    const rawDpr = Math.min(window.devicePixelRatio || 1, 2);
    // 桌面真实显卡放开至 3840px（4K 原生超清，解决 1680/2560 高缩放屏 DPR 被压回 1 发糊）；移动端/软件渲染/无头测试封顶 2560px 保帧率。
    const maxPhysicalSide = this.capAt2K ? 2560 : 3840;
    const dpr = Math.max(1, Math.min(rawDpr, maxPhysicalSide / Math.max(cssWidth, cssHeight)));
    const snap = (value: number): number => Math.round(value * dpr) / dpr;
    return {
      width: cssWidth,
      height: cssHeight,
      dpr,
      safe: {
        x: snap(left + (usableWidth - this.designWidth * scale) / 2),
        y: snap(top + (usableHeight - this.designHeight * scale) / 2),
        width: this.designWidth,
        height: this.designHeight,
        scale,
      },
      hudScale: Math.min(scale, this.hudMaxScale),
    };
  }
  private syncStageCssVars(viewport: Viewport): void {
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--stage-width', `${viewport.safe.width}px`);
    rootStyle.setProperty('--stage-height', `${viewport.safe.height}px`);
    rootStyle.setProperty('--stage-x', `${viewport.safe.x.toFixed(2)}px`);
    rootStyle.setProperty('--stage-y', `${viewport.safe.y.toFixed(2)}px`);
    rootStyle.setProperty('--stage-scale', viewport.safe.scale.toFixed(4));
    // HUD 在已被 --stage-scale 放大的 #ui-root 内部，再乘以反向系数，最终屏幕倍率 = --hud-scale。
    const hudScale = viewport.hudScale ?? viewport.safe.scale;
    rootStyle.setProperty('--hud-scale', hudScale.toFixed(4));
    rootStyle.setProperty('--hud-counter', (hudScale / viewport.safe.scale).toFixed(4));
  }
  private readonly resize = (): void => {
    if (!this.initialized || this.destroyed) return;
    const viewport = this.measure();
    this.currentViewport = viewport;
    this.syncStageCssVars(viewport);
    this.pixi.renderer.resize(viewport.width, viewport.height, viewport.dpr);
    this.world.position.set(viewport.safe.x, viewport.safe.y);
    this.world.scale.set(viewport.safe.scale);
    this.scenes.resize(viewport);
    this.pixi.render();
  };
  /** 先等待场景清理，再移除 Ticker 和 Pixi 对象；监听绑定与移除必须成对。 */
  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.visibility);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    await this.scenes.destroy();
    if (this.initialized) {
      this.pixi.ticker.remove(this.tick);
      this.pixi.destroy(false, { children: true });
    }
  }
}
