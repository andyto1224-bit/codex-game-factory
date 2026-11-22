# 手感打磨与双路 GPU 特效规范

- **通用 GPU 手感底座（`src/core/vfx/VfxManager.ts`）**：所有项目统一复用模板内置的 `VfxManager`，禁止在业务场景散落裸 `new Sprite/Text` 做短生命周期特效。预置能力包含：
  1. **高清平滑路（HD Casual 默认）**：内置程序化 GPU 柔光（`glow`）、四角星芒（`spark`）、抗锯齿扩散冲击波环（`ring`）与圆角彩带（`confetti`）贴图 + `ObjectPool` 粒子喷发 `burst()` / `shockwave()`；适配三消、合成、益智、明亮 Q 版塔防等高清 `.webp` 游戏。
  2. **像素/序列帧路（PixelFX / Spritesheet 双路适配）**：像素风肉鸽幸存者、街机闯关或法术特效可按需引入 MIT 开源库 `patch-gg/pixelfx`（如 `import * as fx from 'pixelfx/fx/...'`），**必须在首屏 `Loading` 阶段调用 `bakePixelFxClip()` 一次性预烘焙为 `scaleMode: 'nearest'` 的 WebGL GPU 序列帧并 `registerClip()`**，局内通过 `playClip()` 走 GPU 对象池零分配播放；严禁在局内渲染帧中对大量实例实时跑 CPU `ImageData` 逐像素合成上传。
- **果冻挤压与按钮按压**：按钮 down `0.94 / 70ms`、up `1 / 140ms`；精灵挤压回弹统一调用 `vfx.squash(sprite, baseScale)`（基于 `ManifestLoader` 的 `baseScale` 计算，兼容任意 `@2x` 正式贴图）；退出场景清理 Tween，开启 `prefers-reduced-motion` 时自动降级或跳过。
- **Combo 飘字与同屏限流**：调用 `vfx.floatingText()` 池化复用描边文本，超出同屏上限自动回收最早条目合并爆发；输入队列绝不依赖 Tween 回调决定玩法胜负。
- **微震屏与打击顿帧（Hitstop）**：微震屏 `vfx.shake(2..5, 0.08..0.14)` 仅作用于场景内部表现层（`stageLayer`），结束后严格归零，绝不移动 DOM `#ui-root` 或改变 `state` 碰撞盒；重击/暴击可调用 `vfx.hitstop(0.03..0.06)` 配合 `const dt = vfx.update(rawDt)` 实现瞬时顿帧打击感。
- **音画同步**：WebAudio 首次交互解锁；视觉爆点同帧触发 `AudioManager`（连击升调 `440Hz × 2^(min(combo,12)/12)` 或 SFX `rate` 变调 + 立体声 `pan`），后台静音，返回前台尊重用户 mute。

验收：连续高频触发无池溢出或帧率骤降、10 次开关场景零悬挂 Tween/GPU 贴图泄漏、像素特效放大无糊边、高清特效无马赛克割裂、`prefers-reduced-motion` 生效。
