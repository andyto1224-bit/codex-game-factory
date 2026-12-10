# 架构与共享内核说明

官方网站：[ROSGames](https://www.rosgames.com/) · [返回 README](../README.md)

## 目录与依赖方向

`apps/<slug>` 与 `templates/pixi-ts` 都通过 `@factory/game-core: workspace:*` 使用 `packages/game-core/src/index.ts`；内核直接导出 TS，由使用方的 Vite/TypeScript 处理，不需要单独 build。

| 层 | 所在目录 | 职责与边界 |
| --- | --- | --- |
| 纯逻辑 | `src/gameplay/state/` | 输入命令、确定性状态机、可序列化快照；不引用 DOM、引擎、存储或音频 |
| 场景表现 | `src/gameplay/`、`src/core/` | Pixi 显示对象、资源预加载、通用 GPU 手感特效底座（`core/vfx/`）、尺寸适配、场景进出 |
| DOM UI | `src/ui/`、`src/main.ts` | 标准界面闭环（Loading 真实进度预加载 + Start 开始首页 + Settings 设置弹窗 + HUD + 三出口 Pause/Revive/GameOver）、按钮、音频偏好持久化、输入分发、视觉反馈；状态判断调用逻辑层 |
| 平台服务 | `@factory/game-core` | 事件、音频、存储、对象池、RNG、广告/埋点/i18n 接口 |

示例数据流：用户点击 → `GameSession.tap()` → 新快照 → DOM HUD 更新与 Pixi/音效反馈。广告结果通过 `IPlatformAdapter` 返回，只有 `rewarded: true` 才调用业务复活。TestBridge 复用这些正常命令入口，不提供可写内部对象。

## 共享内核 API

### EventBus

`new EventBus<{ score: number }>()` 用泛型约束事件名与负载。

| 方法 | 契约 |
| --- | --- |
| `on(event, listener)` | 订阅并返回取消函数；相同函数对象不会重复登记 |
| `off(event, listener)` | 移除指定监听，不存在时无副作用 |
| `once(event, listener)` | 返回取消函数；回调前解除订阅，并防止重入重复执行 |
| `emit(event, payload)` | 同步按本轮监听快照派发；本轮新订阅从下次生效；回调异常向上传播 |
| `clear(event?)` | 清空一种或全部事件；已经取得的本轮派发快照仍会继续 |

场景保存订阅返回的取消函数，在 `exit()` 调用；不要每帧重新订阅。

### AudioManager

构造后监听首次 `pointerdown/touchstart`，成功解锁后移除解锁监听。音频上下文按需创建，在无 DOM 的 Node 环境可安全构造；同时支持合成反馈音与真实音频文件（SFX / 循环 BGM）。

| 方法/属性 | 契约 |
| --- | --- |
| `unlock(): Promise<boolean>` | 请求恢复 AudioContext；不支持、被拒绝或已销毁时返回 false |
| `setMuted(boolean)` / `isMuted` | 控制并读取全局静音偏好；不会被前后台切换覆盖 |
| `setSfxMuted(boolean)` / `isSfxMuted` | 单独控制 SFX（含 `playTone`）通道静音 |
| `setBgmMuted(boolean)` / `isBgmMuted` | 单独控制 BGM 通道静音 |
| `loadSound(id, url): Promise<boolean>` | 通过 `fetch` + `decodeAudioData` 异步解码缓存音频；并发同 id 自动去重，失败返回 false |
| `playSfx(id, { volume, rate })` | 播放已加载音效，支持变速（0.25–4x），与 `playTone` 共享最大 16 路并发 |
| `playBgm(id, { volume, loop })` / `stopBgm()` / `currentBgm` | 单轨 BGM 播放（默认循环），切歌自动停旧轨；受全局与 BGM 静音及后台状态控制 |
| `playTone({ frequency, duration, volume })` | frequency 为 Hz、duration 为秒；返回是否实际播放，与 SFX 共享最大 16 路并发 |
| `destroy()` | 停止音调/SFX/BGM、清空解码缓存、移除监听、关闭上下文；此实例之后不可重用 |

后台将主增益设为 0；返回前台后仍尊重用户静音。音频不可用时业务继续运行。

### StorageManager

```ts
import { StorageManager } from '@factory/game-core';

const storage = new StorageManager({ namespace: 'star-demo', version: 1 });
const isScore = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
storage.set('best-score', 12);
const bestScore = storage.get('best-score', 0, isScore);
```

存储键为 `namespace:key`，JSON 信封为 `{ version, data }`。`get` 必须提供类型守卫；损坏 JSON、未来版本、缺少迁移或校验失败均返回给定默认值。`migrations[2]` 表示从版本 1 迁到 2，逐版本执行，成功后回写。

不传 backend 时尝试 localStorage；传 `null` 时只使用内存。当前实例优先读取内存回退值。`set` 无法序列化时返回 false；localStorage 配额/权限异常时仍在当前实例内可用，但不保证刷新后保留。`remove` 保留删除标记，避免后端删除失败后读到旧值。迁移与类型守卫应为同步纯函数。

### ObjectPool

`new ObjectPool(create, reset?, dispose?)` 要求 create 每次创建独立对象，reset 清理借用期间的业务字段、Tween 和监听，dispose 释放底层资源。

`prewarm(n)` 保证可借用区至少有 n 个对象；`obtain()` 借出；`recycle(value)` 重置并回收。未知、重复回收或上次 clear 前借出的对象会被忽略。`size` 为可借用数，`activeCount` 为借出数。

`clear()` 清空池并对当时所有对象调用 dispose，包括尚未归还的对象；调用方应先停止使用这些对象。reset/dispose 应自行保证异常安全；回调错误会向上传播。

### SeededRNG

Mulberry32 以无符号 32 位种子初始化。相同 seed 加相同调用顺序产生相同序列；它用于玩法复现，不用于密码、令牌或安全用途。

- `next()`：返回 `[0, 1)`。
- `range(min, max)`：连续数值区间 `[min, max)`；整数可再 `Math.floor`。端点相等时返回端点，同时推进 RNG。
- `pick(items)`：返回一项，空数组抛 RangeError。
- `shuffle(items)`：Fisher-Yates 洗牌，返回副本，保留原数组。

复现要保存种子和输入/随机调用次序；当前类没有导出/导入内部 RNG 状态的 API。

### PlatformAdapter 与 PortalPlatformAdapter

`IPlatformAdapter` 是广告、排行榜分数（`submitScore`）、首屏加载通知（`notifyLoadingProgress` / `notifyReady`）、活跃态通知（`gameplayStart` / `gameplayStop`）、埋点和翻译的统一边界。

- `MockPlatformAdapter`：纯本地模拟器，无网络请求，用于单元测试与离线验证。
- `PortalPlatformAdapter`：面向 **ROSGames（CloudArcade）** 等 PC 门户的双通道适配器。在同源嵌入时自动调用 `ca_api.submit_score` 与 `ca_api.show_ad`；同时向 `window.parent.postMessage` 投递标准生命周期与排行榜消息，并接收宿主的静音/暂停/恢复指令；单独打开开发预览时自动回退到本地模拟，零报错。详见 [门户对接指南](PORTAL_SDK.md)。

### InputManager

面向 PC 网页门户的统一键鼠/触控采集器（位于表现/入口层，不直接放入纯 `state`）：

- 基于物理键码 `KeyboardEvent.code`（如 `KeyW`、`Space`），免疫中文输入法吞键与大小写差异。
- 自动拦截方向键、空格、画布滚轮与右键菜单的浏览器默认行为，防止门户 iframe 外层网页跟随滚动。
- 提供 `isActionDown`、`justPressed`、`justReleased`、斜向归一化向量 `getMoveAxis()`、指针坐标转换 `getWorldPointer()`；窗口 `blur` 失焦或切后台时自动清空按住状态防止卡键。

## 模板生命周期

`GameApp.init()` 异步初始化 Pixi v8，采用商业 Web 游戏标准 **「100% 视口全出血背景 + `1280×720` 安全区等比缩放」**。DPR 上限为 2，真实硬件显卡下物理渲染长边放开至 **`3840px`（4K 超清，确保 `1680` / `2560` / 高缩放屏满分辨率锐利渲染）**，仅在检测到虚拟软件渲染器（`SwiftShader` / `llvmpipe`）时自动回退至 `2560px` 封顶；`#game-shell` 与 `#game-canvas` 铺满 100% 视口，背景容器 `cover` 全出血无黑边延展，`world` 与 DOM `#ui-root` 同步按 **`1280×720`（可通过 `GameAppOptions` 配置竖屏 `360×640`）** 设计安全区等比缩放居中（坐标对齐物理设备像素网格防半像素发虚，DOM `#ui-root` 采用纯 2D `scale` 触发浏览器原生高分屏重绘，禁止 `translate3d` 冻结 1x 位图缓存），并提供 `screenToWorld` 坐标反算与 `toggleFullscreen` 全屏切换。

**四角 HUD 独立缩放上限**：`GameAppOptions.hudMaxScale`（默认 `1.15`）。每次 resize 同步 `--hud-scale = min(--stage-scale, hudMaxScale)` 与反向系数 `--hud-counter = --hud-scale / --stage-scale`；DOM 中 `.hud > .metric / .hud-tools`（或 `.hud-anchor-start / .hud-anchor-end`）贴角锚定并乘以反向系数，Pixi 场景内的 HUD 读取 `viewport.hudScale`。玩法区、主视觉与弹窗仍随舞台等比铺满，因此 `960×540` 门户内嵌、`1536×864` 笔记本全屏、`2560×1440` 2K 全屏下四角按钮观感一致，不会膨胀成砖头（E2E 断言 2K 下 48px 暂停按钮屏幕高度 < 60px）。

首屏启动通过 `ManifestLoader.ts` 的 `preloadManifest(manifest, onProgress)` 批量预加载整份资产清单并驱动 `0% → 100%` 真实进度条（失败显示一键重试按钮），全部就绪后调用 `platform.notifyReady()` 切入 `Start` 开始首页；场景内再调用 `loadManifestSprite` 直接命中缓存，遵循 **透明 WebP 优先与 `@2x` 高分屏清晰标准**（精灵采用 `>= @2x` Alpha 透明通道 `.webp`，底图采用 `2560×1440` 全出血 `.webp`，向下兼容 `.svg`/`.png`）：将 Sprite 宽高锁定为清单逻辑尺寸，中小尺寸 SVG（`≤1280px`）以 `2x` 分辨率光栅化（大底图保持 `1x`，严守 WebGL `4096px` 纹理上限），`linear` 模式自动开启 **GPU 三线性 Mipmap（`mipmapFilter: 'linear'`）与 `4x` 硬件各向异性过滤（`maxAnisotropy: 4`）**（像素风支持 `scaleMode: 'nearest'`），彻底消除 `1280`、`1290`、`1680`、`2560` 等任意整数/非整数分辨率下的缩小锯齿、斜线闪烁与放大模糊。尺寸从外层 shell 测量，避免 Pixi autoDensity 的内联 canvas 尺寸反向影响布局。CSS 的 `env(safe-area-inset-*)` 与安全区计算配合。

场景遵守 `enter → resize → update → exit`。`SceneManager.change()` 串行切换，上一场景退出完成后才进入下一场景；进入失败尝试 exit 清理。销毁过程中未完成的 enter 不会被激活。场景显示对象归场景清理，共享 Assets 缓存贴图不随单个 Sprite 销毁。

### 双路 GPU 特效与手感系统（`src/core/vfx/`）

模板内置 `VfxManager` 与 `PixelFxBridge`，统一管理粒子、序列帧与打击反馈并自动响应 `prefers-reduced-motion`：

- **高清平滑路（默认）**：`VfxManager` 离屏生成柔光（`glow`）、星芒（`spark`）、冲击波环（`ring`）与彩带（`confetti`）GPU Mipmap 贴图，提供池化的 `burst()`、`shockwave()`、`floatingText()`、`squash()`、`shake()` 与 `hitstop()` 顿帧步长计算。
- **像素/序列帧路（`patch-gg/pixelfx` 桥接）**：像素风或动作肉鸽项目可按需安装 MIT 开源库 `pixelfx` 导入单个特效模块，在首屏 `Loading` 阶段调用 `bakePixelFxClip(runtime, effect)` 将 CPU 双缓冲特效一次性烘焙为 `scaleMode: 'nearest'` 的 WebGL `Texture[]` 序列帧，注册至 `vfx.registerClip()` 后由 `vfx.playClip()` 走 GPU 对象池零分配批处理播放。

GameApp 每帧传入的 dt 最大 0.05 秒；这不是物理固定步长求解器。物理项目需在独立逻辑层增加固定步长与输入重放。后台触发暂停，回到前台由用户显式继续，不追赶后台时间。同时监听画布 `webglcontextlost` / `webglcontextrestored`，上下文丢失时阻止默认行为并暂停，恢复后自动重新适配尺寸。

## 测试与发布边界

TestBridge 只在 `DEV || MODE === 'test'` 的条件分支中挂载。`getSnapshot()` 返回独立快照；生产构建审计要求无调试字符串，生产浏览器检查进一步确认全局接口不存在。

Vitest 覆盖内核、状态边界和场景生命周期；Playwright 覆盖桌面/移动全界面与设置/暂停弹窗、真实输入和多比例缩放。`test:production` 用真实 dist 在子路径检查资源与调试接口。审计只测静态规则和文件字节，不提供真实设备的帧率、GPU 或内存保证。

正式游戏须另行完成 GDD 指标、两个人审门禁、随机玩法 1000 局完整模拟或动作边界测试、真机性能及目标平台验收。
