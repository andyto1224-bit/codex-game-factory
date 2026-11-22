import { ObjectPool, SeededRNG } from '@factory/game-core';
import { Container, Sprite, Text, Texture } from 'pixi.js';
import type { BLEND_MODES } from 'pixi.js';
import { gsap } from 'gsap';
import type { VfxSpriteClip } from './PixelFxBridge';

export type BuiltinParticleShape = 'glow' | 'spark' | 'ring' | 'confetti';

export interface BurstOptions {
  readonly x: number;
  readonly y: number;
  readonly count?: number;
  readonly shape?: BuiltinParticleShape;
  readonly colors?: readonly number[];
  readonly minSpeed?: number;
  readonly maxSpeed?: number;
  readonly gravity?: number;
  readonly drag?: number;
  readonly minScale?: number;
  readonly maxScale?: number;
  readonly duration?: number;
  readonly spreadRadians?: number;
  readonly angleRadians?: number;
  readonly additive?: boolean;
}

export interface ShockwaveOptions {
  readonly x: number;
  readonly y: number;
  readonly color?: number;
  readonly startRadius?: number;
  readonly endRadius?: number;
  readonly duration?: number;
  readonly alpha?: number;
  readonly additive?: boolean;
}

export interface FloatingTextOptions {
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly color?: number;
  readonly fontSize?: number;
  readonly riseDistance?: number;
  readonly duration?: number;
}

export interface PlayClipOptions {
  readonly x: number;
  readonly y: number;
  readonly scale?: number;
  readonly rotation?: number;
  readonly tint?: number;
  readonly alpha?: number;
  readonly additive?: boolean;
}

interface ActiveParticle {
  sprite: Sprite;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  vr: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
}

interface ActiveText {
  node: Text;
  startY: number;
  rise: number;
  age: number;
  life: number;
}

interface ActiveClip {
  sprite: Sprite;
  clip: VfxSpriteClip;
  elapsed: number;
}

export interface VfxManagerOptions {
  /** 震屏作用的表现容器（通常传 GameApp.world 的子场景根容器，绝不震动碰撞逻辑或外层安全区）。 */
  readonly shakeTarget?: Container;
  readonly maxParticles?: number;
  readonly maxFloatingTexts?: number;
  readonly maxActiveClips?: number;
  readonly seed?: number;
}

function createProceduralTextures(): Record<BuiltinParticleShape, Texture> {
  if (typeof document === 'undefined') {
    return {
      glow: Texture.WHITE,
      spark: Texture.WHITE,
      ring: Texture.WHITE,
      confetti: Texture.WHITE,
    };
  }
  const make = (size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): Texture => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) draw(ctx, size);
    const tex = Texture.from(canvas);
    tex.source.scaleMode = 'linear';
    tex.source.autoGenerateMipmaps = true;
    return tex;
  };

  const glow = make(64, (ctx, s) => {
    const half = s / 2;
    const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.38, 'rgba(255,255,255,0.65)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);
  });

  const spark = make(64, (ctx, s) => {
    const half = s / 2;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    const outer = half - 2;
    const inner = half * 0.24;
    for (let i = 0; i < 8; i += 1) {
      const angle = (i * Math.PI) / 4;
      const r = i % 2 === 0 ? outer : inner;
      const px = half + Math.cos(angle) * r;
      const py = half + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  });

  const ring = make(128, (ctx, s) => {
    const half = s / 2;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(half, half, half - 8, 0, Math.PI * 2);
    ctx.stroke();
  });

  const confetti = make(32, (ctx, s) => {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(4, 8, s - 8, s - 16, 4);
    ctx.fill();
  });

  return { glow, spark, ring, confetti };
}

/**
 * 通用 WebGL GPU 手感与特效底座（双路画风统一调度器）：
 * - 高清平滑路（HD Casual）：内置柔光/星芒/冲击波环/彩带 GPU 贴图 + ObjectPool 粒子喷发、飘字池、挤压回弹、镜头微震屏与顿帧；
 * - 像素/序列帧路（PixelFX / Spritesheet）：通过 registerClip 注册烘焙好的序列帧（nearest 或 linear），共享 GPU 对象池零分配播放。
 */
export class VfxManager {
  readonly view = new Container();
  private readonly rng: SeededRNG;
  private readonly maxParticles: number;
  private readonly maxFloatingTexts: number;
  private readonly maxActiveClips: number;
  private readonly shakeTarget: Container | undefined;
  private readonly textures: Record<BuiltinParticleShape, Texture>;
  private readonly ownsTextures: boolean;
  private readonly clips = new Map<string, VfxSpriteClip>();
  private readonly ownedClipTextures = new Set<Texture>();

  private readonly particlePool: ObjectPool<ActiveParticle>;
  private readonly textPool: ObjectPool<ActiveText>;
  private readonly clipPool: ObjectPool<ActiveClip>;

  private readonly activeParticles: ActiveParticle[] = [];
  private readonly activeTexts: ActiveText[] = [];
  private readonly activeClips: ActiveClip[] = [];

  private hitstopRemaining = 0;
  private shakeDuration = 0;
  private shakeElapsed = 0;
  private shakeIntensity = 0;
  private shakeOrigin = { x: 0, y: 0 };
  private motionQuery: MediaQueryList | undefined;
  private reducedMotion = false;
  private destroyed = false;

  private readonly onMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.reducedMotion) this.resetShake();
  };

  constructor(options: VfxManagerOptions = {}) {
    this.view.eventMode = 'none';
    this.view.interactiveChildren = false;
    this.rng = new SeededRNG(options.seed ?? 2026);
    this.maxParticles = options.maxParticles ?? 240;
    this.maxFloatingTexts = options.maxFloatingTexts ?? 24;
    this.maxActiveClips = options.maxActiveClips ?? 64;
    this.shakeTarget = options.shakeTarget;
    this.ownsTextures = typeof document !== 'undefined';
    this.textures = createProceduralTextures();

    this.motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
    this.reducedMotion = this.motionQuery?.matches ?? false;
    this.motionQuery?.addEventListener('change', this.onMotionChange);

    this.particlePool = new ObjectPool<ActiveParticle>(
      () => {
        const sprite = new Sprite(this.textures.glow);
        sprite.anchor.set(0.5);
        return { sprite, vx: 0, vy: 0, gravity: 0, drag: 1, vr: 0, age: 0, life: 0.3, startScale: 1, endScale: 0, startAlpha: 1 };
      },
      (item) => {
        item.sprite.removeFromParent();
        item.sprite.blendMode = 'normal';
        item.sprite.tint = 0xffffff;
        item.sprite.alpha = 1;
        item.sprite.rotation = 0;
      },
      (item) => { item.sprite.destroy(); },
    );

    this.textPool = new ObjectPool<ActiveText>(
      () => {
        const node = new Text({
          text: '',
          style: {
            fontFamily: 'ui-rounded, "Microsoft YaHei", system-ui, sans-serif',
            fontSize: 28,
            fontWeight: '800',
            fill: 0xffffff,
            stroke: { color: 0x203552, width: 5 },
          },
        });
        node.anchor.set(0.5);
        return { node, startY: 0, rise: 48, age: 0, life: 0.52 };
      },
      (item) => {
        item.node.removeFromParent();
        item.node.alpha = 1;
        item.node.scale.set(1);
      },
      (item) => { item.node.destroy(); },
    );

    this.clipPool = new ObjectPool<ActiveClip>(
      () => {
        const sprite = new Sprite(Texture.WHITE);
        sprite.anchor.set(0.5);
        return {
          sprite,
          clip: { frames: [Texture.WHITE], fps: 24, loop: false, anchor: [0.5, 0.5], scaleMode: 'nearest' },
          elapsed: 0,
        };
      },
      (item) => {
        item.sprite.removeFromParent();
        item.sprite.blendMode = 'normal';
        item.sprite.tint = 0xffffff;
        item.sprite.alpha = 1;
        item.sprite.rotation = 0;
        item.sprite.scale.set(1);
      },
      (item) => { item.sprite.destroy(); },
    );
  }

  get activeParticleCount(): number { return this.activeParticles.length; }
  get activeTextCount(): number { return this.activeTexts.length; }
  get activeClipCount(): number { return this.activeClips.length; }
  get isReducedMotion(): boolean { return this.reducedMotion; }

  /** 预热对象池（建议在场景 enter 阶段按预估峰值调用）。 */
  prewarm(particles = 48, texts = 8, clips = 8): void {
    if (this.destroyed) return;
    this.particlePool.prewarm(Math.min(particles, this.maxParticles));
    this.textPool.prewarm(Math.min(texts, this.maxFloatingTexts));
    this.clipPool.prewarm(Math.min(clips, this.maxActiveClips));
  }

  /** 注册序列帧剪辑（如 bakePixelFxClip 产出的像素特效或外部 .webp 序列帧）；ownTextures=true 时随 VfxManager 一并销毁贴图。 */
  registerClip(id: string, clip: VfxSpriteClip, ownTextures = false): void {
    if (this.destroyed || clip.frames.length === 0) return;
    this.clips.set(id, clip);
    if (ownTextures) {
      for (const tex of clip.frames) {
        if (tex !== Texture.WHITE) this.ownedClipTextures.add(tex);
      }
    }
  }

  /** 播放已注册的序列帧特效（像素风刀光/爆炸/魔法阵或高清序列帧）。 */
  playClip(id: string, options: PlayClipOptions): boolean {
    if (this.destroyed) return false;
    const clip = this.clips.get(id);
    if (!clip || clip.frames.length === 0 || this.activeClips.length >= this.maxActiveClips) return false;
    const item = this.clipPool.obtain();
    item.clip = clip;
    item.elapsed = 0;
    item.sprite.texture = clip.frames[0]!;
    item.sprite.anchor.set(clip.anchor[0], clip.anchor[1]);
    item.sprite.position.set(options.x, options.y);
    item.sprite.scale.set(options.scale ?? 1);
    item.sprite.rotation = options.rotation ?? 0;
    item.sprite.tint = options.tint ?? 0xffffff;
    item.sprite.alpha = options.alpha ?? 1;
    item.sprite.blendMode = (options.additive ? 'add' : 'normal') as BLEND_MODES;
    this.view.addChild(item.sprite);
    this.activeClips.push(item);
    return true;
  }

  /** 高清 GPU 粒子喷发（自动受同屏上限与 prefers-reduced-motion 约束）。 */
  burst(options: BurstOptions): number {
    if (this.destroyed) return 0;
    const requested = options.count ?? 12;
    const count = this.reducedMotion ? Math.min(4, Math.ceil(requested * 0.25)) : requested;
    const availableSlots = Math.max(0, this.maxParticles - this.activeParticles.length);
    const spawnCount = Math.min(count, availableSlots);
    if (spawnCount <= 0) return 0;

    const shape = options.shape ?? 'spark';
    const tex = this.textures[shape];
    const palette = options.colors && options.colors.length > 0 ? options.colors : [0xffcc4d, 0x67b0ff, 0xffffff];
    const minSpeed = options.minSpeed ?? 90;
    const maxSpeed = options.maxSpeed ?? 260;
    const spread = options.spreadRadians ?? Math.PI * 2;
    const baseAngle = options.angleRadians ?? 0;
    const blend: BLEND_MODES = options.additive ? 'add' : 'normal';

    for (let i = 0; i < spawnCount; i += 1) {
      const item = this.particlePool.obtain();
      const angle = baseAngle - spread / 2 + this.rng.next() * spread;
      const speed = this.rng.range(minSpeed, Math.max(minSpeed, maxSpeed));
      item.sprite.texture = tex;
      item.sprite.position.set(options.x, options.y);
      item.sprite.tint = this.rng.pick(palette);
      item.sprite.blendMode = blend;
      item.vx = Math.cos(angle) * speed;
      item.vy = Math.sin(angle) * speed;
      item.gravity = options.gravity ?? 320;
      item.drag = options.drag ?? 0.94;
      item.vr = this.rng.range(-6, 6);
      item.age = 0;
      item.life = Math.max(0.08, options.duration ?? 0.36);
      item.startScale = this.rng.range(options.minScale ?? 0.28, Math.max(options.minScale ?? 0.28, options.maxScale ?? 0.56));
      item.endScale = 0.04;
      item.startAlpha = 1;
      item.sprite.scale.set(item.startScale);
      item.sprite.alpha = 1;
      this.view.addChild(item.sprite);
      this.activeParticles.push(item);
    }
    return spawnCount;
  }

  /** 扩散冲击波光环（点击反馈、爆炸气浪、合体波纹）。 */
  shockwave(options: ShockwaveOptions): boolean {
    if (this.destroyed || this.reducedMotion || this.activeParticles.length >= this.maxParticles) return false;
    const item = this.particlePool.obtain();
    const tex = this.textures.ring;
    const baseDiameter = Math.max(1, tex.width || 128);
    const startRadius = options.startRadius ?? 24;
    const endRadius = options.endRadius ?? 130;
    item.sprite.texture = tex;
    item.sprite.position.set(options.x, options.y);
    item.sprite.tint = options.color ?? 0xffffff;
    item.sprite.blendMode = (options.additive ? 'add' : 'normal') as BLEND_MODES;
    item.vx = 0;
    item.vy = 0;
    item.gravity = 0;
    item.drag = 1;
    item.vr = 0;
    item.age = 0;
    item.life = Math.max(0.08, options.duration ?? 0.26);
    item.startScale = (startRadius * 2) / baseDiameter;
    item.endScale = (endRadius * 2) / baseDiameter;
    item.startAlpha = options.alpha ?? 0.75;
    item.sprite.scale.set(item.startScale);
    item.sprite.alpha = item.startAlpha;
    this.view.addChild(item.sprite);
    this.activeParticles.push(item);
    return true;
  }

  /** 池化上浮飘字（+1、Combo x5、暴击伤害）；超出同屏上限时复用最早一条防止刷屏卡顿。 */
  floatingText(options: FloatingTextOptions): void {
    if (this.destroyed) return;
    let item: ActiveText;
    if (this.activeTexts.length >= this.maxFloatingTexts) {
      item = this.activeTexts.shift()!;
    } else {
      item = this.textPool.obtain();
    }
    this.activeTexts.push(item);
    item.node.text = options.text;
    item.node.style.fontSize = options.fontSize ?? 28;
    item.node.style.fill = options.color ?? 0xfff3a8;
    item.node.position.set(options.x, options.y);
    item.node.alpha = 1;
    item.node.scale.set(this.reducedMotion ? 1 : 0.75);
    item.startY = options.y;
    item.rise = this.reducedMotion ? 14 : (options.riseDistance ?? 46);
    item.age = 0;
    item.life = Math.max(0.15, options.duration ?? 0.5);
    this.view.addChild(item.node);
  }

  /** 镜头微震屏（默认 3px / 100ms，减弱动画开启时自动禁用，结束严格归零）。 */
  shake(intensity = 3, duration = 0.1): void {
    if (this.destroyed || this.reducedMotion || !this.shakeTarget || intensity <= 0 || duration <= 0) return;
    if (this.shakeDuration <= 0) {
      this.shakeOrigin = { x: this.shakeTarget.position.x, y: this.shakeTarget.position.y };
    }
    this.shakeIntensity = Math.min(16, Math.max(this.shakeIntensity, intensity));
    this.shakeDuration = Math.min(0.4, Math.max(this.shakeDuration - this.shakeElapsed, duration));
    this.shakeElapsed = 0;
  }

  /** 触发打击顿帧（如重击/暴击凝固 0.04s）；减弱动画开启时跳过。 */
  hitstop(durationSeconds = 0.04): void {
    if (this.destroyed || this.reducedMotion || durationSeconds <= 0) return;
    this.hitstopRemaining = Math.min(0.12, Math.max(this.hitstopRemaining, durationSeconds));
  }

  /** 基于 ManifestLoader 返回的 baseScale 执行安全果冻挤压回弹（兼容任意 @2x/@3x 正式贴图）。 */
  squash(target: Sprite, baseScale: { readonly x: number; readonly y: number }, amount = 0.12, duration = 0.18): void {
    if (this.destroyed || this.reducedMotion) return;
    gsap.fromTo(
      target.scale,
      { x: baseScale.x * (1 + amount), y: baseScale.y * (1 - amount) },
      { x: baseScale.x, y: baseScale.y, duration, overwrite: true, ease: 'back.out(2.2)' },
    );
  }

  /**
   * 推进特效帧并返回扣除顿帧（hitstop）后的有效玩法步长时间：
   * 玩法逻辑可使用返回的 effectiveDt 实现重击顿帧，而特效粒子自身在顿帧期间仍保持丝滑渲染。
   */
  update(deltaSeconds: number): number {
    if (this.destroyed || deltaSeconds <= 0) return 0;

    // 1. 更新粒子池
    for (let i = this.activeParticles.length - 1; i >= 0; i -= 1) {
      const p = this.activeParticles[i]!;
      p.age += deltaSeconds;
      if (p.age >= p.life) {
        this.activeParticles.splice(i, 1);
        this.particlePool.recycle(p);
        continue;
      }
      const t = p.age / p.life;
      const damping = Math.pow(p.drag, deltaSeconds * 60);
      p.vx *= damping;
      p.vy = p.vy * damping + p.gravity * deltaSeconds;
      p.sprite.x += p.vx * deltaSeconds;
      p.sprite.y += p.vy * deltaSeconds;
      p.sprite.rotation += p.vr * deltaSeconds;
      const scale = p.startScale + (p.endScale - p.startScale) * t;
      p.sprite.scale.set(scale);
      p.sprite.alpha = p.startAlpha * (1 - t * t);
    }

    // 2. 更新飘字池
    for (let i = this.activeTexts.length - 1; i >= 0; i -= 1) {
      const item = this.activeTexts[i]!;
      item.age += deltaSeconds;
      if (item.age >= item.life) {
        this.activeTexts.splice(i, 1);
        this.textPool.recycle(item);
        continue;
      }
      const t = item.age / item.life;
      const easeOut = 1 - Math.pow(1 - t, 2);
      item.node.y = item.startY - item.rise * easeOut;
      if (!this.reducedMotion && t < 0.22) {
        const pop = 0.75 + (t / 0.22) * 0.33;
        item.node.scale.set(pop);
      } else if (!this.reducedMotion) {
        item.node.scale.set(1.08 - ((t - 0.22) / 0.78) * 0.08);
      }
      item.node.alpha = t > 0.65 ? Math.max(0, 1 - (t - 0.65) / 0.35) : 1;
    }

    // 3. 更新 GPU 序列帧剪辑池（PixelFX / Spritesheet）
    for (let i = this.activeClips.length - 1; i >= 0; i -= 1) {
      const item = this.activeClips[i]!;
      item.elapsed += deltaSeconds;
      const rawFrame = Math.floor(item.elapsed * item.clip.fps);
      const total = item.clip.frames.length;
      if (!item.clip.loop && rawFrame >= total) {
        this.activeClips.splice(i, 1);
        this.clipPool.recycle(item);
        continue;
      }
      const frameIndex = item.clip.loop ? (rawFrame % total) : Math.min(total - 1, rawFrame);
      item.sprite.texture = item.clip.frames[frameIndex]!;
    }

    // 4. 更新阻尼镜头震屏
    if (this.shakeDuration > 0 && this.shakeTarget) {
      this.shakeElapsed += deltaSeconds;
      if (this.shakeElapsed >= this.shakeDuration) {
        this.resetShake();
      } else {
        const decay = 1 - this.shakeElapsed / this.shakeDuration;
        const amp = this.shakeIntensity * decay;
        this.shakeTarget.position.set(
          this.shakeOrigin.x + this.rng.range(-amp, amp),
          this.shakeOrigin.y + this.rng.range(-amp, amp),
        );
      }
    }

    // 5. 计算顿帧后的有效逻辑步长
    if (this.hitstopRemaining > 0) {
      if (deltaSeconds <= this.hitstopRemaining) {
        this.hitstopRemaining -= deltaSeconds;
        return 0;
      }
      const leftover = deltaSeconds - this.hitstopRemaining;
      this.hitstopRemaining = 0;
      return leftover;
    }
    return deltaSeconds;
  }

  /** 回收所有在途特效但保留对象池与贴图缓存（用于本局重开）。 */
  clearActive(): void {
    for (const p of this.activeParticles) this.particlePool.recycle(p);
    this.activeParticles.length = 0;
    for (const txt of this.activeTexts) this.textPool.recycle(txt);
    this.activeTexts.length = 0;
    for (const clip of this.activeClips) this.clipPool.recycle(clip);
    this.activeClips.length = 0;
    this.hitstopRemaining = 0;
    this.resetShake();
  }

  /** 彻底销毁对象池、监听与内部生成的 GPU 贴图（场景 exit 时调用）。 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.motionQuery?.removeEventListener('change', this.onMotionChange);
    this.motionQuery = undefined;
    this.clearActive();
    this.particlePool.clear();
    this.textPool.clear();
    this.clipPool.clear();
    this.clips.clear();
    if (this.ownsTextures) {
      for (const tex of Object.values(this.textures)) {
        if (tex !== Texture.WHITE) tex.destroy(true);
      }
    }
    for (const tex of this.ownedClipTextures) {
      tex.destroy(true);
    }
    this.ownedClipTextures.clear();
    this.view.destroy({ children: true });
  }

  private resetShake(): void {
    if (this.shakeDuration > 0 && this.shakeTarget) {
      this.shakeTarget.position.set(this.shakeOrigin.x, this.shakeOrigin.y);
    }
    this.shakeDuration = 0;
    this.shakeElapsed = 0;
    this.shakeIntensity = 0;
  }
}
