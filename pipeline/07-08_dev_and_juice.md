# Stage 3 · Step 07–08：逻辑、白盒与手感

输入：已批准设计、TECH_ARCH、项目 AGENTS、genres 规范。

1. Step 3a / 07：仅在 `src/gameplay/state/` 写可序列化纯 TS 状态机；注入种子和时间，禁止引擎/DOM。Vitest 覆盖合法/非法转移、边界和资源守恒。策略/随机类固定 1000 seeds 跑 1000 完整局并输出胜率、局长、死局率和失败 seed；断言使用 GDD 给出的区间。动作/物理类按固定步长测越界、穿透、暂停恢复、同帧事件次序。
2. Step 3b / 08a：按透明 WebP 优先标准编辑项目 `assets.manifest.json`（位图统一登记 `assets/...webp` 路径并显式标注 `textureScale` 或 `sourceWidth`/`sourceHeight`），执行 `node scripts/gen-placeholder-assets.mjs --app <slug>` 自动生成带透明边界的 `.webp` 占位图，并执行 `node scripts/verify-assets.mjs --app <slug> --mode whitebox` 确认清单零缺漏。接入 `preloadManifest`（首屏 `Loading` 0%→100% 真实预加载进度与失败重试）、SceneManager、GameApp、PlatformAdapter（`notifyLoadingProgress` / `notifyReady`）、TestBridge。白盒必须跑通加载、开始首页、局内、暂停、复活、结算和重开全链路，TestBridge 快照不可直接修改内部状态。输出 `04_WHITEBOX.md` 与截图。
3. **[HUMAN GATE 2] STOP 等待人工白盒试玩**。登记确认者、时间、反馈。未确认不得打磨或继续下阶段；确认后的会话仍只执行 Stage 3 剩余步骤。
4. Step 3c / 08b：读取 `skills/polish/game-feel.md`、`game-ui-ux.md` 与 `master-mockup-fidelity.md`，复用 `src/core/vfx/VfxManager.ts`（像素特效走 `bakePixelFxClip` 预烘焙）实现双路 GPU 粒子/冲击波/序列帧、挤压回弹、Combo 飘字、微震屏/顿帧、音调/SFX 反馈和四层立体可访问 UI。正式原图统一通过 `node scripts/fit-asset.mjs` 等比留边/同组联合对位落盘，执行 **`node scripts/verify-assets.mjs --app <slug>`** 确认零漏文件、零占位残留、物理像素 1px 不差且真 Alpha 无裁边；存在 Phase A 设计母图时必须执行 `node scripts/compare-mockup.mjs --app <slug> ...` 读取洋葱皮叠图与 `worstRegions` 九宫格报告，逐项校准偏移、缩水字号与缺失贴图直至与母图贴合。输出 `05_POLISH.md`。

工件模板：
```md
# WHITEBOX / POLISH
版本、seed、测试命令与统计：
输入 → 状态 → 表现事件映射：
开始/暂停/复活/结算/重开结果：
TestBridge 契约与截图路径：
HUMAN GATE 2 确认记录 / 待解决问题：
动效、音效、输入锁、reduced-motion 验收：
正式资源替换验证：
```
退出前销毁监听、Ticker、Tween、AudioNode、贴图引用；不得出现重复输入或后台计时。

## 广告开关（编码期强制）
按 [COMPLIANCE_DEV_STANDARD.md](../docs/COMPLIANCE_DEV_STANDARD.md) §2：新建 `src/config/ads.ts` 导出 `ADS_ENABLED`，所有看广告按钮、`showRewardedAd`、`showInterstitial` 必须受其保护；关闭广告时提供金币等替代路径保证可玩。开启广告时遵守 Google H5 Games Ads 规范（主动点击、自然断点、静音暂停、失败可继续、禁止硬编码 `adsbygoogle` / `ca-pub`）。
