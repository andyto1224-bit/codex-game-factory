import { describe, expect, it, vi } from 'vitest';
import { Container, Texture } from 'pixi.js';
import { bakePixelFxClip, VfxManager } from '../vfx';
import type { PixelFxModule, PixelFxRuntime } from '../vfx';

describe('VfxManager + PixelFxBridge dual-track VFX system', () => {
  it('pools HD particles, shockwaves, floating texts, screen shake and hitstop cleanly', () => {
    const stage = new Container();
    stage.position.set(10, 20);
    const vfx = new VfxManager({ shakeTarget: stage, maxParticles: 10, maxFloatingTexts: 2, seed: 7 });
    vfx.prewarm(6, 2, 2);

    expect(vfx.burst({ x: 100, y: 120, count: 8, duration: 0.2 })).toBe(8);
    expect(vfx.shockwave({ x: 100, y: 120, duration: 0.2 })).toBe(true);
    // 剩余容量仅 1（maxParticles=10），超出请求自动截断防爆池
    expect(vfx.burst({ x: 100, y: 120, count: 5, duration: 0.2 })).toBe(1);
    expect(vfx.activeParticleCount).toBe(10);

    vfx.floatingText({ x: 50, y: 60, text: '+1', duration: 0.3 });
    vfx.floatingText({ x: 50, y: 60, text: '+2', duration: 0.3 });
    vfx.floatingText({ x: 50, y: 60, text: '+3', duration: 0.3 });
    expect(vfx.activeTextCount).toBe(2);

    vfx.shake(4, 0.1);
    vfx.hitstop(0.05);
    // 顿帧期间返回 0 逻辑步长，但特效自身仍推进
    expect(vfx.update(0.03)).toBe(0);
    expect(stage.position.x !== 10 || stage.position.y !== 20).toBe(true);
    // 走完剩余 0.02s 顿帧并返回剩余 0.08s 有效逻辑步长，震屏到期精确复位到 (10, 20)
    expect(vfx.update(0.1)).toBeCloseTo(0.08, 5);
    expect(stage.position.x).toBe(10);
    expect(stage.position.y).toBe(20);

    vfx.update(0.25);
    expect(vfx.activeParticleCount).toBe(0);
    expect(vfx.activeTextCount).toBe(0);
    vfx.destroy();
  });

  it('bakes patch-gg/pixelfx dual-buffer effects into nearest-neighbor GPU sprite clips', () => {
    const updates: number[] = [];
    const layers: string[] = [];
    const runtime: PixelFxRuntime<{ cleared: boolean }> = {
      createFrame: () => ({ cleared: false }),
      clearFrame: (frame) => { frame.cleared = true; },
      createFx: () => ({
        update: (dt) => { updates.push(dt); },
        draw: (_frame, layer) => { layers.push(layer ?? 'default'); },
      }),
      composite: (_frame, rgbaOut) => {
        rgbaOut[0] = 255;
        rgbaOut[3] = 255;
      },
    };
    const fireball: PixelFxModule = {
      meta: { name: 'Fireball', size: [48, 32], origin: [24, 24], duration: 0.25, fps: 20, loop: false },
    };
    const makeTex = vi.fn(() => Texture.WHITE);
    const clip = bakePixelFxClip(runtime, fireball, { simHz: 120, textureFromRgba: makeTex });

    // 0.25s * 20fps = 5 帧；首帧不步进，后 4 帧每帧 120/20 = 6 次 120Hz 子步进（共 24 次）
    expect(clip.frames).toHaveLength(5);
    expect(clip.scaleMode).toBe('nearest');
    expect(clip.anchor).toEqual([0.5, 0.75]);
    expect(updates).toHaveLength(24);
    expect(layers.filter((l) => l === 'back')).toHaveLength(5);
    expect(layers.filter((l) => l === 'front')).toHaveLength(5);

    const vfx = new VfxManager();
    vfx.registerClip('fireball', clip);
    expect(vfx.playClip('fireball', { x: 300, y: 200, scale: 2, additive: true })).toBe(true);
    expect(vfx.activeClipCount).toBe(1);
    vfx.update(0.12);
    expect(vfx.activeClipCount).toBe(1);
    vfx.update(0.2);
    expect(vfx.activeClipCount).toBe(0);
    vfx.destroy();
  });
});
