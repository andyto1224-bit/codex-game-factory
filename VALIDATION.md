# 母体仓库验收记录

日期：2026-12-10（Asia/Shanghai）。工作目录：`D:/Codex-Game-Development-bot`。
环境：Windows / Node.js v25.2.1 / pnpm 11.25.0。

## PC 门户 UI 尺寸预算、四角 HUD 缩放上限与多尺寸观感验收（v1.6.0 · 2026-12-10）

1. **背景**：`2560×1440` 母图只规定清晰度（@2x），游戏等比铺满窗口后控件占屏比例与母图一致；AI 母图默认手游比例（主按钮约占画面高度 14%），导致笔记本全屏按钮过大。
2. **改动**：
   - `skills/polish/game-ui-ux.md` 新增 PC 门户 UI 尺寸预算表（四角工具按钮直径 44–52px、资源胶囊高 40–48px、主 CTA 高 60–72px、次级按钮 52–64px、文字 16–24px，母图像素 ×2）；`AGENTS.md`、`pipeline/01-03_design_spec.md`（`02_ART_UI_SPEC.md` 模板新增尺寸预算表字段，Codex 强制执行指令新增「生图 prompt 写明控件像素」与「多尺寸观感验收 / 扣除切片透明边」）、`docs/UI_FLOW.md`、`docs/ARCHITECTURE.md` 同步。
   - `templates/pixi-ts`：`GameAppOptions.hudMaxScale`（默认 1.15），`Viewport.hudScale`，CSS 变量 `--hud-scale` / `--hud-counter`；`.hud > .metric / .hud-tools` 贴角锚定并封顶，玩法区与弹窗仍等比铺满。
   - E2E 新增 `06-hud-960x540`、`07-hud-1536x864`、`08-hud-2560x1440` 三档截图，并断言 960×540 下 HUD 0.75x、1536×864 下 HUD 封顶 1.15x、2K 下 48px 暂停按钮屏幕高度 < 60px。
3. **结果**：`typecheck` 通过；单元测试 **19/19 通过**；工具链集成测试 **6/6 通过**；`test:e2e`（Desktop Chromium + Pixel 7）**2/2 通过**，三档截图人工核验：2K 全屏下舞台放大 2x、四角 HUD 封顶 1.15x；`verify-assets --mode whitebox` 违规 **0**；生产构建 17 个文件，JS **724084 bytes**、总产物 **779938 bytes**，`audit-perf` 违规 **0**；`test:production` 子路径验证通过。

## 商业门户全分辨率（1280/1680/2560/4K）高清抗锯齿与防模糊升级验收（v1.5.0 · 2026-12-10）

1. **离线切图引擎与运行时渲染双端高清升级**：
   - `scripts/fit-asset.mjs`：将单步双线性缩图升级为 **预乘 Alpha 精确面积积分重采样（Premultiplied-Alpha Analytic Box/Area Integration）+ 内部微锐化（Unsharp Mask）**，消除 `1024×1024` 原图大幅缩小至小尺寸牌面/图标时的欠采样狗牙锯齿；将 `--remove-bg` 升级为 **2px 连续 Smoothstep 抗锯齿软遮罩 + 边缘背景色彩去污（Color Decontamination）**，剥离描边外缘白色混色且保护内部白色眼高光。
   - `templates/pixi-ts`：`ManifestLoader.ts` 默认开启 **GPU 三线性 Mipmap（`mipmapFilter: 'linear'`）与 `4x` 硬件各向异性过滤（`maxAnisotropy: 4`）**；`GameApp.ts` 将桌面真实显卡物理渲染长边放开至 **`3840px`（4K 超清）**（移动端触屏、软件渲染器与无头自动化保持 `2560px` 保帧率）并将 `safe.x/y` 对齐物理像素网格；`tokens.css` 与 `audit-perf.mjs` 禁止在 `#ui-root` 上使用 `translate3d` / `will-change: transform` 冻结 1x 位图缓存。
   - `scripts/verify-assets.mjs`：`production` 模式下新增 **`>= @2x`（2K 门户标准）物理像素密度硬底线**（像素风 `nearest` 或显式 `allow1x: true` 除外），自动拦截在 `1680`/`2560` 高分屏下会被放大发糊的欠分辨率贴图。
2. **自动化测试、浏览器多分辨率 E2E 与静态审计结果**：
   - `typecheck` 通过；单元测试 **19/19 通过**；工具链集成测试 `test:tools` **6/6 通过**（新增 `< @2x` 欠分辨率贴图拦截与 `#ui-root` `translate3d` 模糊陷阱静态审计断言）。
   - `verify-assets --mode whitebox` 通过（违规数 **0**）；生产构建与 `audit-perf.mjs` 通过：17 个 dist 文件，JS 原始总量 **723852 bytes**，总产物 **779482 bytes**，违规数 **0**。
   - `test:e2e`（Desktop Chromium + Pixel 7 移动模拟，覆盖 `1280×720`、`2560×1080`、`2560×1440` 与 `320×568`）**2/2 通过**；`/factory-check/` 子路径生产包验证 `test:production` 通过。

## 零返工素材抠底定寸管线与二进制防漏/错寸硬门禁验收（v1.4.0 · 2026-12-10）

1. **新增自动化定寸工具与二进制验收门禁**：
   - 新增 `scripts/fit-asset.mjs`：解耦「AI 固定画幅生图」与「目标像素定寸」，支持按 `assets.manifest.json` 的 `--id` 自动读取目标物理像素（`sourceWidth/sourceHeight` 或 `width * textureScale`）与输出路径，提供四边 BFS 泛洪抠底 `--remove-bg corner|white|black`（兼容双色灰白假棋盘格且保护闭合描边内部的白色眼高光不被误删）、非透明主体包围盒等比居中留边（`--padding 0.08`）、`bleed` 底图 `cover` 居中裁切，以及 `--group` 同组多皮肤/多表情联合包围盒（Union Bounding Box）逐像素对齐导出。
   - 新增 `scripts/verify-assets.mjs`：纯 Node 解析 RFC 9649 WebP（`VP8X` / `VP8L` / `VP8 `）与 PNG `IHDR`/`tRNS` 二进制头并支持 RGBA 像素检查，一次性拦截**漏文件、未登记孤儿文件、`production` 模式下未替换白盒占位图、物理像素宽高 1px 误差、缺少真 Alpha 透明通道、四角假透明白底/棋盘格、主体贴边一刀切裁边与体积超标**；同步升级 `gen-placeholder-assets.mjs` 为非全出血 PNG 占位图补齐 `tRNS` 透明边距。
   - 同步更新 `skills/polish/master-mockup-fidelity.md`、`AGENTS.md`、`pipeline/01-03_design_spec.md`、`pipeline/07-08_dev_and_juice.md`、`pipeline/09-11_qa_perf_deploy.md`、`templates/pixi-ts/src/core/ManifestLoader.ts`、`docs/TOOLING.md`、`docs/UI_FLOW.md` 与 `README.md`，确立「Phase A 母图定稿后逐页三分类清点锁死 `assets.manifest.json` 唯一账本」规则。
2. **自动化测试与静态审计结果**：
   - `typecheck` 通过；单元测试 **19/19 通过**；工具链集成测试 `test:tools` **6/6 通过**（新增泛洪去白底保内部高光、同组联合对位、白盒占位残留阻断、孤儿文件/错尺寸/假透明拦截及 `VP8X` 二进制头解析测试）。
   - `node scripts/verify-assets.mjs --project templates/pixi-ts --mode whitebox` 通过（违规数 **0**）；生产构建与 `node scripts/audit-perf.mjs --project templates/pixi-ts` 通过：17 个 dist 文件，JS 原始总量 **723173 bytes**，总产物 **778650 bytes**，违规数 **0**。

## 母图 1:1 像素级还原契约与洋葱皮叠图比对工具验收（v1.3.0 · 2026-12-10）

1. **新增自动化母图比对工具与规范文档**：
   - 新增 `scripts/compare-mockup.mjs`：零新增 npm 依赖（PNG 走纯 Node `node:zlib` 解码，`.webp`/`.jpg`/`.svg` 自动复用 Playwright Chromium `<canvas>` 解码缩放至 `1280×720` 安全区），输出 `<id>-onion.png`（50% 半透明洋葱皮叠图 + 青色九宫格坐标线）、`<id>-compare.png`（母图｜洋葱皮｜双级差异热力三联检查图）及 `report.json`（含 `diffRatio`、`colorSimilarity`、Sobel `edgeSimilarity` 与 `worstRegions` 九宫格漂移定位，支持 `--pairs` 批量校验与 `--max-diff` 门禁阻断）。
   - 新增 `skills/polish/master-mockup-fidelity.md` 并在 `scripts/init-project.mjs`、`AGENTS.md`、`pipeline/01-03_design_spec.md`、`pipeline/07-08_dev_and_juice.md`、`pipeline/09-11_qa_perf_deploy.md`、`skills/polish/game-ui-ux.md`、`docs/UI_FLOW.md`、`docs/TOOLING.md` 与 `README.md` 同步挂载「母图 1:1 还原五条铁律」（高质感组件禁降级线框、`P0` 四角 HUD 净空与全页同底、`2560×1440 ÷ 2` 像素直除坐标表与禁自动裁边、四层立体 CSS 与双层硬描边圆体字、Stage 3c/4 洋葱皮叠图门禁）。
2. **自动化测试与静态审计结果**：
   - `typecheck` 通过；单元测试 **19/19 通过**；工具链集成测试 `test:tools` **5/5 通过**（新增跨分辨率母图缩放、九宫格区域误差定位、洋葱皮/三联热力 PNG 编解码、`--max-diff` 阈值阻断与路径越界拦截断言）；实测 `.webp` 母图与 `1280×720` 实机 `.png` 截图对比条渲染正常。
   - 生产构建与 `node scripts/audit-perf.mjs --project templates/pixi-ts` 通过：17 个 dist 文件，JS 原始总量 **723173 bytes**，总产物 **778650 bytes**，违规数 **0**；`node scripts/export-review.mjs` 已重新导出合并 20 份协议文档的审核包。

## 设置弹窗、商业三出口暂停页与 UI 分层出图契约升级验收（v1.2.0 · 2026-12-07）

1. **模板功能与协议规范同步**：
   - `templates/pixi-ts` 新增独立 **`Settings` 设置弹窗**（由 `Start` 顶栏齿轮按钮唤起，含通过 `StorageManager` 持久化的独立背景音乐 BGM / 游戏音效 SFX 拨动开关、全屏切换、PC 快捷键提示及 `Esc` 关闭）、升级 **`Pause` 商业三出口暂停页**（BGM/SFX 快捷开关 + 继续游戏 / 重新开始 / 返回首页三动作按钮）、为 `GameSession` 新增确定性 `home()` 状态转换并在 `GameOver` 补齐「返回首页」次按钮，所有遮罩弹窗支持全出血半透明压暗背板。
   - 同步更新 `AGENTS.md`、`pipeline/01-03_design_spec.md`、`pipeline/09-11_qa_perf_deploy.md`、`skills/polish/game-ui-ux.md`、`skills/foundation/qa-and-perf.md`、`docs/ARCHITECTURE.md` 与 `README.md`，明确要求 Stage 1 在 `02_ART_UI_SPEC.md` 输出 **UI 分层出图清单**（通用面板/按钮/开关走 CSS Tokens，主标题 `title_logo.webp`、结算徽章及玩法精灵统一走 `@2x` Alpha 透明通道 `.webp`）。
2. **自动化测试、体积审计与关键帧核验**：
   - `typecheck` 通过；单元测试 **19/19 通过**（`@factory/game-core` 12 项 + `@factory/template-pixi-ts` 7 项，含新增 `home()` 会话边界断言）；工具集成测试 `test:tools` **4/4 通过**。
   - 生产构建与 `node scripts/audit-perf.mjs --project templates/pixi-ts` 通过：17 个 dist 文件，JS 原始总量 **723173 bytes**，总产物 **778650 bytes**，违规数 **0**，生产包无 `__GAME_TEST__`。
   - `test:e2e`（Desktop Chromium + Pixel 7 移动模拟）**2/2 通过**，新增 `01b-settings.png` 设置弹窗开关切换与 `aria-checked` 持久化断言及 `03-pause.png` 三出口暂停页断言，已人工核验截图无文字重叠、无裁切；`/factory-check/` 子路径生产包验证 `test:production` 通过；`node scripts/export-review.mjs` 已重新生成 `review.txt`。

## PC 门户优先（ROSGames / CloudArcade 16:9 横屏）升级验收（2026-11-23）

1. **内核与工具链扩展**：
   - `@factory/game-core` 新增 `InputManager`（物理键码防中文输入法、防外层网页滚屏、斜向移动归一化、失焦清空状态）与 `PortalPlatformAdapter`（CloudArcade `ca_api` + `window.parent.postMessage` 双通道对接，单机运行自动回退模拟）；`AudioManager` 补齐 `loadSound` / `playSfx` / `playBgm` / `stopBgm` 及 SFX/BGM 独立静音总线。
   - `gen-placeholder-assets.mjs` 升级为 **透明 WebP 优先标准**：纯 Node 零依赖直接编码标准 VP8L 无损透明 `.webp`（精灵自带 Alpha=0 透明安全边界、圆角主体与白色高光内环，全出血底图生成极简不透明 `.webp`），同时向下兼容 `.svg`/`.png`；`audit-perf.mjs` 收窄绝对路径规则避免普通 `'/'` 文本误报，并拦截 `state/` 对 `InputManager` / `PortalPlatformAdapter` 的直接引用。
   - `skills/genres/` 补齐 8 项主力 PC 品类与专长规范（`arcade-action`、`roguelike`、`io-arena`、`tower-defense`、`physics-puzzle`、`puzzle`、`procedural-level-design`、`pixel-art-assets`），新增 `docs/PORTAL_SDK.md` 与 `.github/workflows/ci.yml`。
2. **模板与浏览器实测结果**：
   - `templates/pixi-ts` 升级为商业 Web 游戏标准 **「100% 视口全出血背景 + `1280×720` 安全区等比缩放」**、**标准六屏闭环（`Loading` 0%→100% 真实预加载进度页 → 商业化 `Start` 开始首页 → `HUD` → `Pause` / `Revive` → `GameOver`）**、**透明 WebP 资产示范** 与 **双路 GPU 特效底座**（`src/core/vfx/VfxManager.ts` 高清粒子/冲击波/飘字/震屏/顿帧对象池 + `PixelFxBridge.ts` 将 `patch-gg/pixelfx` 首屏烘焙为 `nearest` WebGL 序列帧），新增 `ManifestLoader.ts`（`preloadManifest` 批量真实进度预加载 + 强制锁定逻辑宽高 + GPU Mipmap + `≤4096px` 纹理上限）、`GameApp` 2K 物理帧缓冲自适应封顶，支持局部 HUD 更新、加载失败一键重试、`webglcontextlost` 恢复、一键全屏、静音开关与键鼠闭环。
   - `pnpm run typecheck` 通过；`pnpm run test` **19/19 通过**（共享内核 12 项 + 模板 7 项）；`pnpm run test:tools` **4/4 通过**。
   - `pnpm run build` + `node scripts/audit-perf.mjs --project templates/pixi-ts` 通过：17 个 dist 文件，JS 原始总量 **720218 bytes**，总产物 **774671 bytes**，违规数 **0**，生产包无 `__GAME_TEST__`。
   - `pnpm run test:e2e`（`1280×720` Desktop Chrome 六屏闭环含 `00-loading` 真实进度捕获、`2560×1080` 21:9 超宽全出血 + `2560×1440` 2K 全屏缩放断言 + Pixel 7 移动兼容）**2/2 通过**，关键帧截图已重新生成并经视觉核验无重叠与裁切；`test:production`（`/factory-check/` 子路径真包验证）通过；`pnpm run review` 已导出合并 19 份协议文档的本地审核包。

## 官网与中文文档维护检查（2026-11-21）

本次补充 README、架构/API 与工具手册、贡献说明及关键模块中文注释；在 README 和 package.json 添加 `https://www.rosgames.com/` 官网入口。业务实现和 v1.0.0 标签保持不变。
`pnpm install --frozen-lockfile`、`pnpm run typecheck`、14 项单测、4 项工具集成测试、`pnpm run build`、模板静态审计及 `git diff --check` 全部通过。新生产 JS 674733 bytes、总产物 679834 bytes，与基线一致；本次未重复浏览器 E2E，以下浏览器结果属于初次母体验收。`pnpm run review` 已重新生成本地审核包。

## 依赖安装

`pnpm install` 成功，已生成 `pnpm-lock.yaml`。安装时 npm/CDN 曾出现连接重试，最终依赖安装完成。关键解析版本：TypeScript 5.9.3、Vitest 4.1.12、Vite 8.3.8、PixiJS 8.23.0、GSAP 3.15.1、Playwright 1.65.1。

## TypeScript 类型检查

`pnpm run typecheck` 通过。共享内核、模板及生成的临时项目均无类型错误。

## 单元测试

`pnpm run test` 通过。最终保留的工作区共 14 项测试：共享内核 9 项，模板 5 项。临时项目另运行相同 5 项测试并通过。
覆盖事件重入/once、1000 seeds 的 RNG 重放、对象池重复回收与代际失效、存储迁移/异常回退、平台广告结果/冷却/i18n、音频解锁/后台静音、五屏状态边界，以及异步场景切换/异常清理/加载中销毁。
示例属于确定性动作玩法，采用边界断言；没有将 RNG 重放宣称为 1000 局玩法 Monte Carlo。随机类正式游戏按 GDD 补充完整局模拟。

## 工具集成测试

`pnpm run test:tools` 通过，4 项集成测试。覆盖已有设计工件保留、空目标目录、包名替换、缓存目录跳过、拒绝重复建项、SVG 尺寸/XML 转义、正式资产保留、路径越界/别名拒绝，以及审计规则的负向样例。
负向样例故意输出违规 JSON，测试捕获失败并验证；不代表母体审计失败。

## 构建与静态审计

`pnpm run build` 与 `node scripts/audit-perf.mjs --project templates/pixi-ts` 通过。
最终模板：26 个 dist 文件，JS 原始总量 **674733 bytes**，全部产物 **679834 bytes**；预算分别 1572864 / 10485760 bytes；违规数 0。
生产 JS 未包含 `__GAME_TEST__`，Vite base 为相对路径。

## 脚手架与部署

执行过用户指定的命令：
```text
node scripts/init-project.mjs --name _smoke-test --template pixi-ts --skills puzzle
```
生成项目安装、类型检查、5 项单测均通过；`node scripts/gen-placeholder-assets.mjs --app _smoke-test` 正确保留已有资产。
`node scripts/deploy-static.mjs --app _smoke-test --platform web` 成功注入环境变量、构建、生成 release.json 并审计。该产物 JS 674732 bytes、总量 679996 bytes、违规 0。
临时项目验收后使用受限于固定 slug 且校验包身份的 `node scripts/cleanup-smoke.mjs` 清理，apps 仅保留 `.gitkeep`；锁文件不保留临时项目 importer。

## Playwright E2E 与关键帧

`pnpm run test:e2e`：桌面 Chromium 与 Pixel 7 移动模拟 **2/2 通过**。
覆盖 Start → HUD → Pause → Revive → GameOver、真实画布输入、重开、seed、320px resize，以及通过 document.hidden 注入触发真实 visibilitychange 处理器的暂停/显式恢复。未把注入测试宣称为真机后台测试。
关键帧：`templates/pixi-ts/_artifacts/_screenshots/{chromium,mobile-chromium}/01-start.png` 至 `05-gameover.png`，共 10 张；已视觉检查 Start/HUD 的布局。
浏览器下载经历网络重试；完整 Chromium 在本环境缺少 chrome.dll，使用官方 `playwright install --only-shell chromium` 成功安装 Headless Shell 并通过测试。无需改写或绕过浏览器 DLL。
验收发现并修复 Pixi autoDensity 写入画布尺寸导致安全区错位的问题，现从容器测量，并由 E2E 断言画布初始尺寸与 viewport 一致。

## 生产子路径验证

模板与临时项目各执行 `pnpm --filter @factory/<package> run test:production`，均通过。
纯 Node 静态服务器托管真实 dist 于 `/factory-check/`；验证真实画布点击加分、无页面/控制台错误、无资源 404、`window.__GAME_TEST__` 不存在。
模板截图：`templates/pixi-ts/_artifacts/_screenshots/production/subpath-hud.png`。

## 审核导出与交付边界

`pnpm run review` 生成根 `review.txt`，合并根 AGENTS、4 份 pipeline、8 份 skills（共 13 份协议文档）及核心目录树。
母体初次验收时 Git 已初始化 main 分支；之后已封板为 `09e9a9a`，`v1.0.0` 标签固定此首次提交。当前 `main` 的说明和注释维护通过后续提交交付，准确状态以 Git 历史为准。
仅 pixi-ts 薄壳已实现；其他引擎为路由规范。mock/web/gd/gm/poki 都使用默认 MockPlatformAdapter；此处只实际验证 web 打包，不宣称集成真实广告 SDK 或上传上线。性能审计覆盖静态规则与体积，真机帧率/内存、真实广告和平台认证仍需具体项目验证。
