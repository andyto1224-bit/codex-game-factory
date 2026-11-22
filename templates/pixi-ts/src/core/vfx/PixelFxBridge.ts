import { Texture } from 'pixi.js';
import type { SCALE_MODE } from 'pixi.js';

/** 对齐开源库 patch-gg/pixelfx 核心运行时的零耦合接口声明（项目可按需安装 github:patch-gg/pixelfx 传入）。 */
export interface PixelFxRuntime<Frame = unknown, Instance = PixelFxInstance> {
  createFrame(width: number, height: number): Frame;
  clearFrame(frame: Frame): void;
  createFx(effect: PixelFxModule, options?: Readonly<Record<string, unknown>>): Instance;
  composite(frame: Frame, rgbaOut: Uint8ClampedArray, background?: unknown): void;
}

export interface PixelFxInstance {
  update(dt: number): void;
  draw(frame: unknown, layer?: 'back' | 'front'): void;
}

export interface PixelFxMeta {
  readonly name?: string;
  readonly size?: readonly [number, number];
  readonly origin?: readonly [number, number];
  readonly duration?: number;
  readonly loop?: boolean;
  readonly fps?: number;
  readonly options?: Readonly<Record<string, unknown>>;
}

export interface PixelFxModule {
  readonly meta?: PixelFxMeta;
  readonly create?: (options: Record<string, unknown>) => unknown;
  readonly draw?: (...args: unknown[]) => void;
}

/** GPU 序列帧特效剪辑（兼容 PixelFX 预烘焙结果与外部 .webp 序列帧）。 */
export interface VfxSpriteClip {
  readonly frames: readonly Texture[];
  readonly fps: number;
  readonly loop: boolean;
  readonly anchor: readonly [number, number];
  readonly scaleMode: SCALE_MODE;
}

export interface BakePixelFxOptions {
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly duration?: number;
  readonly loop?: boolean;
  /** 物理模拟子步频（对齐 pixelfx 推荐的 120Hz 确定性步进）。 */
  readonly simHz?: number;
  /** 传给 createFx 的自定义参数（如 palette 重配色、seed 种子）。 */
  readonly fxOptions?: Readonly<Record<string, unknown>>;
  /** 测试环境可注入自定义 RGBA 转 Texture 工厂；浏览器默认使用离屏 Canvas + nearest 采样。 */
  readonly textureFromRgba?: (rgba: Uint8ClampedArray, width: number, height: number) => Texture;
}

function defaultRgbaToNearestTexture(rgba: Uint8ClampedArray, width: number, height: number): Texture {
  if (typeof document === 'undefined') {
    return Texture.WHITE;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Texture.WHITE;
  const imageData = ctx.createImageData(width, height);
  imageData.data.set(rgba);
  ctx.putImageData(imageData, 0, 0);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  texture.source.autoGenerateMipmaps = false;
  return texture;
}

/**
 * 像素风特效桥接器（Pixel Art 路线）：
 * 在首屏 Loading 阶段将 patch-gg/pixelfx 的 CPU 双缓冲特效一次性烘焙为 WebGL GPU 序列帧（nearest 锐利采样）。
 * 局内播放完全走 GPU Sprite 对象池批处理，彻底消除同屏大量特效时的 CPU 逐像素合成开销。
 */
export function bakePixelFxClip(
  runtime: PixelFxRuntime,
  effect: PixelFxModule,
  options: BakePixelFxOptions = {},
): VfxSpriteClip {
  const meta = effect.meta;
  const width = Math.max(1, Math.min(512, Math.floor(options.width ?? meta?.size?.[0] ?? 64)));
  const height = Math.max(1, Math.min(512, Math.floor(options.height ?? meta?.size?.[1] ?? 64)));
  const fps = Math.max(1, Math.min(60, Math.floor(options.fps ?? meta?.fps ?? 24)));
  const duration = Math.max(1 / fps, Math.min(10, options.duration ?? meta?.duration ?? 0.6));
  const loop = options.loop ?? meta?.loop ?? false;
  const simHz = Math.max(fps, Math.min(240, options.simHz ?? 120));
  const originX = meta?.origin?.[0] ?? width / 2;
  const originY = meta?.origin?.[1] ?? height / 2;
  const anchor: readonly [number, number] = [
    Math.max(0, Math.min(1, originX / width)),
    Math.max(0, Math.min(1, originY / height)),
  ];

  const totalFrames = Math.max(1, Math.min(180, Math.ceil(duration * fps)));
  const frameDt = 1 / fps;
  const subSteps = Math.max(1, Math.round(simHz / fps));
  const subDt = frameDt / subSteps;

  const buffer = runtime.createFrame(width, height);
  const instance = runtime.createFx(effect, {
    x: originX,
    y: originY,
    ...(meta?.options ?? {}),
    ...(options.fxOptions ?? {}),
  });
  const rgba = new Uint8ClampedArray(width * height * 4);
  const toTexture = options.textureFromRgba ?? defaultRgbaToNearestTexture;
  const frames: Texture[] = [];

  for (let i = 0; i < totalFrames; i += 1) {
    if (i > 0) {
      for (let step = 0; step < subSteps; step += 1) {
        instance.update(subDt);
      }
    }
    runtime.clearFrame(buffer);
    instance.draw(buffer, 'back');
    instance.draw(buffer, 'front');
    rgba.fill(0);
    runtime.composite(buffer, rgba, null);
    frames.push(toTexture(rgba, width, height));
  }

  return {
    frames,
    fps,
    loop,
    anchor,
    scaleMode: 'nearest',
  };
}
