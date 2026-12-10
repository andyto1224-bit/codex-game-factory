import { Assets, Sprite } from 'pixi.js';
import type { SCALE_MODE, Texture } from 'pixi.js';

export interface ManifestAssetEntry {
  readonly id: string;
  readonly path: string;
  /** 在设计安全区（默认 1280×720）内的逻辑显示宽度，与正式图片物理像素解耦。 */
  readonly width: number;
  /** 在设计安全区（默认 1280×720）内的逻辑显示高度，与正式图片物理像素解耦。 */
  readonly height: number;
  readonly anchor: readonly number[];
  /** 平滑风格默认 linear（自动启用 Mipmap 防小窗闪烁）；像素风可设为 nearest 保持全屏颗粒锐利。 */
  readonly scaleMode?: SCALE_MODE;
  readonly textureScale?: number;
  /** 正式位图的目标物理像素宽度（可选；未填时按 width * (textureScale ?? 1) 校验）。 */
  readonly sourceWidth?: number;
  /** 正式位图的目标物理像素高度（可选；未填时按 height * (textureScale ?? 1) 校验）。 */
  readonly sourceHeight?: number;
  /** 单文件字节预算上限（可选，由 verify-assets.mjs 校验）。 */
  readonly maxBytes?: number;
  /** 是否允许主体贴靠画布边缘（如角花装饰、半身贴边立绘；默认 false 要求四周保留透明安全边距）。 */
  readonly allowEdgeBleed?: boolean;
  /** 是否豁免 @2x 高分屏物理像素底线（仅柔光背景雾等低频贴图可设 true；默认 false 强制 >=2x 保证 1680/2560 屏清晰）。 */
  readonly allow1x?: boolean;
  /** 是否为 100% 视口全出血背景图（无圆角边框裁切，按 cover 铺满整个视口）。 */
  readonly bleed?: boolean;
  readonly color?: string;
  readonly label?: string;
}

export interface AssetsManifest {
  readonly version: number;
  readonly assets: readonly ManifestAssetEntry[];
}

export interface LoadedSprite {
  readonly sprite: Sprite;
  readonly asset: ManifestAssetEntry;
  /** 贴图对齐到逻辑宽高后的基准 scale；做 GSAP 缩放动效时应乘以此基准值，兼容任意 @2x/@3x 正式贴图。 */
  readonly baseScale: { readonly x: number; readonly y: number };
}

export type PreloadProgressCallback = (loaded: number, total: number, progress: number) => void;

async function loadAssetTexture(asset: ManifestAssetEntry): Promise<Texture> {
  const src = new URL(asset.path, document.baseURI).href;
  const scaleMode: SCALE_MODE = asset.scaleMode === 'nearest' ? 'nearest' : 'linear';
  const isLinear = scaleMode === 'linear';
  const isSvg = /\.svg(?:[?#].*)?$/i.test(asset.path);
  const maxSide = Math.max(asset.width, asset.height);
  const svgResolution = maxSide <= 1280 ? 2 : 1;
  return Assets.load<Texture>({
    src,
    data: {
      scaleMode,
      mipmapFilter: isLinear ? 'linear' : 'nearest',
      autoGenerateMipmaps: isLinear,
      ...(isLinear ? { maxAnisotropy: 4 } : {}),
      ...(isSvg ? { resolution: svgResolution } : {}),
    },
  });
}

/**
 * 首屏 Loading 阶段批量预加载整份资产清单并回调真实进度（0..1）：
 * 完成后纹理已驻留 Pixi Assets 缓存，进入场景调用 loadManifestSprite 零延迟命中。
 */
export async function preloadManifest(
  manifest: AssetsManifest,
  onProgress?: PreloadProgressCallback,
): Promise<void> {
  const total = manifest.assets.length;
  if (total === 0) {
    onProgress?.(0, 0, 1);
    return;
  }
  let loaded = 0;
  onProgress?.(0, total, 0);
  await Promise.all(
    manifest.assets.map(async (asset) => {
      await loadAssetTexture(asset);
      loaded += 1;
      onProgress?.(loaded, total, loaded / total);
    }),
  );
}

/**
 * 按资产清单加载 Sprite 并强制锁定逻辑尺寸：
 * - 中小尺寸 SVG 自动以 2x 分辨率光栅化（单边已达 2K 的大底图保持 1x，严守 WebGL 4096 纹理上限与显存预算）；
 * - 正式透明 WebP 推荐按 @2x（2560×1440 基准）出图，加载后锁定为 manifest 的逻辑 width/height，不撑爆布局；
 * - linear 模式自动开启 Mipmap，消除 1280×720 最小窗口下的缩小锯齿与摩尔纹。
 */
export async function loadManifestSprite(manifest: AssetsManifest, id: string): Promise<LoadedSprite> {
  const asset = manifest.assets.find((entry) => entry.id === id);
  if (!asset) throw new Error(`Missing asset in manifest: ${id}`);
  const texture = await loadAssetTexture(asset);
  const sprite = new Sprite(texture);
  sprite.anchor.set(asset.anchor[0] ?? 0.5, asset.anchor[1] ?? 0.5);
  sprite.width = asset.width;
  sprite.height = asset.height;
  return {
    sprite,
    asset,
    baseScale: { x: sprite.scale.x, y: sprite.scale.y },
  };
}
