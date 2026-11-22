import { Container } from 'pixi.js';
import type { Sprite } from 'pixi.js';
import { gsap } from 'gsap';
import manifest from '../../assets.manifest.json';
import { loadManifestSprite } from '../core/ManifestLoader';
import type { AssetsManifest, ManifestAssetEntry } from '../core/ManifestLoader';
import type { Scene, SceneContext, Viewport } from '../core/SceneManager';
import { VfxManager } from '../core/vfx';

/** 只负责表现：接入通用 GPU 手感底座 VfxManager，正式 @2x 透明 WebP 替换后零代码改动。 */
export class SampleScene implements Scene {
  private readonly stageLayer = new Container();
  private vfx: VfxManager | undefined;
  private orb: Sprite | undefined;
  private orbBaseScale = { x: 1, y: 1 };
  private backdrop: Sprite | undefined;
  private backdropAsset: ManifestAssetEntry | undefined;
  private elapsed = 0;
  private motionQuery: MediaQueryList | undefined;
  private reducedMotion = false;
  private readonly onMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.reducedMotion && this.orb) {
      gsap.killTweensOf(this.orb.scale);
      this.orb.scale.set(this.orbBaseScale.x, this.orbBaseScale.y);
      this.orb.rotation = 0;
    }
  };

  private readonly onHoverIn = (): void => {
    if (!this.orb || this.reducedMotion) return;
    gsap.to(this.orb.scale, {
      x: this.orbBaseScale.x * 1.05,
      y: this.orbBaseScale.y * 1.05,
      duration: 0.12,
      overwrite: 'auto',
    });
  };
  private readonly onHoverOut = (): void => {
    if (!this.orb || this.reducedMotion) return;
    gsap.to(this.orb.scale, {
      x: this.orbBaseScale.x,
      y: this.orbBaseScale.y,
      duration: 0.14,
      overwrite: 'auto',
    });
  };

  constructor(private readonly onTap: () => void) {}

  async enter(context: SceneContext): Promise<void> {
    this.motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
    this.reducedMotion = this.motionQuery?.matches ?? false;
    this.motionQuery?.addEventListener('change', this.onMotionChange);

    const typedManifest = manifest as AssetsManifest;
    const loadedBg = await loadManifestSprite(typedManifest, 'background');
    this.backdrop = loadedBg.sprite;
    this.backdropAsset = loadedBg.asset;
    context.background.addChild(this.backdrop);

    this.stageLayer.position.set(0, 0);
    context.world.addChild(this.stageLayer);

    const loadedOrb = await loadManifestSprite(typedManifest, 'orb');
    this.orb = loadedOrb.sprite;
    this.orbBaseScale = loadedOrb.baseScale;
    this.orb.position.set(context.viewport.safe.width / 2, context.viewport.safe.height / 2);
    this.orb.eventMode = 'static';
    this.orb.cursor = 'pointer';
    this.orb.on('pointerdown', this.onTap);
    this.orb.on('pointerover', this.onHoverIn);
    this.orb.on('pointerout', this.onHoverOut);
    this.stageLayer.addChild(this.orb);

    this.vfx = new VfxManager({ shakeTarget: this.stageLayer });
    this.vfx.prewarm(32, 6, 4);
    this.stageLayer.addChild(this.vfx.view);
  }
  pulse(comboScore = 1): void {
    if (!this.orb) return;
    const { x, y } = this.orb.position;
    this.vfx?.squash(this.orb, this.orbBaseScale, 0.12, 0.18);
    this.vfx?.shockwave({ x, y, color: 0xffe066, startRadius: 60, endRadius: 155, duration: 0.24, additive: true });
    this.vfx?.burst({ x, y, count: 10, shape: 'spark', colors: [0xffcc4d, 0x67b0ff, 0xffffff], additive: true });
    this.vfx?.floatingText({ x, y: y - 70, text: comboScore > 1 ? `+1 · x${comboScore}` : '+1' });
    this.vfx?.shake(2.5, 0.08);
  }
  update(deltaSeconds: number): void {
    const dt = this.vfx ? this.vfx.update(deltaSeconds) : deltaSeconds;
    this.elapsed += dt;
    if (this.orb && !this.reducedMotion) this.orb.rotation = Math.sin(this.elapsed * 1.4) * 0.04;
  }
  resize(viewport: Viewport): void {
    if (this.orb) this.orb.position.set(viewport.safe.width / 2, viewport.safe.height / 2);
    if (!this.backdrop || !this.backdropAsset) return;
    const cover = Math.max(viewport.width / this.backdropAsset.width, viewport.height / this.backdropAsset.height);
    this.backdrop.width = this.backdropAsset.width * cover;
    this.backdrop.height = this.backdropAsset.height * cover;
    this.backdrop.position.set(viewport.width / 2, viewport.height / 2);
  }
  /** 解除输入与 Tween 后销毁特效池与 Sprite；不销毁 Assets 中其他场景可能复用的贴图。 */
  exit(): void {
    this.motionQuery?.removeEventListener('change', this.onMotionChange);
    this.motionQuery = undefined;
    this.vfx?.destroy();
    this.vfx = undefined;
    if (this.orb) {
      gsap.killTweensOf(this.orb.scale);
      this.orb.off('pointerdown', this.onTap);
      this.orb.off('pointerover', this.onHoverIn);
      this.orb.off('pointerout', this.onHoverOut);
      this.orb.destroy();
      this.orb = undefined;
    }
    this.stageLayer.removeFromParent();
    this.backdrop?.destroy();
    this.backdrop = undefined;
    this.backdropAsset = undefined;
  }
}
