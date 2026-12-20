# codex-game-factory

**ROSGames 官方网站：[https://www.rosgames.com/](https://www.rosgames.com/)**

代码仓库：[andyto1224-bit/codex-game-factory](https://github.com/andyto1224-bit/codex-game-factory) · 问题反馈：[GitHub Issues](https://github.com/andyto1224-bit/codex-game-factory/issues) · 当前封板版本：`v1.6.0`（初始基线：[`v1.0.0`](https://github.com/andyto1224-bit/codex-game-factory/tree/v1.0.0)）

面向 PC 网页游戏门户（ROSGames / CloudArcade，16:9 横屏优先并兼容移动端）的 pnpm Monorepo 工厂母体：共享 TypeScript 内核、PixiJS v8 薄壳、四阶段人审协议及跨平台 Node ESM 工具链。

这是用于创建、开发和验收游戏的工程母体。仓库内提供一个可运行的点击收集示例；官网链接指向 ROSGames 主站。公开代码仓库、npm 发布和网站托管是不同事项：根 `package.json` 的 `private: true` 用于防止误发 npm 包，不限制 GitHub 公开访问；设置官网不会自动把游戏发布到 ROSGames 或 GitHub Pages。

## 文档导航与支持范围

| 内容 | 阅读入口 | 说明 |
| --- | --- | --- |
| 工厂协议与人审门禁 | [AGENTS.md](AGENTS.md) | 四阶段、两个人审门禁、六条红线 |
| 页面全流程与 UI 出图（图文） | [页面流程指南](docs/UI_FLOW.md) | 7 大界面实机截图、状态流转图、母图 1:1 还原与分层出图清单 |
| 模块职责与共享内核 API | [架构说明](docs/ARCHITECTURE.md) | 状态/渲染/UI 分层、生命周期、接口返回值 |
| ROSGames / CloudArcade 对接 | [门户对接指南](docs/PORTAL_SDK.md) | 16:9 横屏打包上传、`ca_api` 与 `portal-bridge.js` 消息桥代码 |
| 云端分发与商业化上线硬门禁 | [上线硬门禁清单](docs/LAUNCH_CHECKLIST.md) | AdSense 防封号、GDPR/COPPA 合规、商标防雷、SEO 节奏与防扒包必检表 |
| 自动化命令与排错 | [工具手册](docs/TOOLING.md) | 资产抠底定寸（`fit-asset`）、防漏错寸硬门禁（`verify-assets`）、母图叠图比对（`compare-mockup`） |
| 贡献与版本维护 | [CONTRIBUTING.md](CONTRIBUTING.md) | 本地验证、注释规范、标签与发布边界 |
| 初始验收证据 | [VALIDATION.md](VALIDATION.md) | v1.0.0 母体的实际运行记录 |

已实现：`@factory/game-core` 七个公共模块（事件、音频 SFX/BGM、存储、对象池、确定性 RNG、键鼠输入、门户/模拟平台适配器）、`pixi-ts` 16:9 横屏薄壳模板（内置 `VfxManager` 通用 GPU 手感底座 + `PixelFxBridge` 双路画风特效适配）、完整商业界面闭环示例（含 `Loading` 真实进度预加载、`Start` 开始首页、`Settings` 独立设置弹窗、三出口 `Pause` 暂停页、`Revive` 与 `GameOver`）、Vitest/Playwright、建项/资产/审计/本地静态打包脚本及 CloudArcade 对接指南。其他三条引擎路线目前只有决策规范；真实第三方广告网络结算、远端自动上传和账号后端由具体游戏或门户插件接入。当前仓库尚未指定开源许可证；使用许可由维护者另行明确。

## 环境与安装

Node.js ≥22.13（推荐当前 LTS）、pnpm 11.25.0。当前模板使用 Vite 8、PixiJS 8、GSAP 3、TypeScript 5.9、Vitest 4、Playwright；精确解析版本锁定于 `pnpm-lock.yaml`。

首次获取仓库：

```text
git clone https://github.com/andyto1224-bit/codex-game-factory.git
cd codex-game-factory
```

以下命令均从克隆后的仓库根目录运行：

```text
pnpm install
pnpm run typecheck
pnpm run test
pnpm run test:tools
pnpm run build
```

所有维护脚本为 `.mjs`，使用 Node 文件 API 与无 Shell 子进程；包含本地 pnpm CLI 依赖，部署脚本不会在 Windows 上尝试执行 `.cmd`。

只预览母体示例时运行 `pnpm --filter @factory/template-pixi-ts run dev`，再打开终端显示的本地 URL。`dev` 是本机开发服务器，需要执行 `build` 和托管 `dist/` 才能供其他人在线访问。

## 开始项目

先读根 `AGENTS.md`，每次游戏会话执行一个阶段，尊重两个人审门禁。可在建项前将批准的设计放入 `apps/<slug>/_artifacts/`，脚手架会原样保留。除该工件目录之外有任何文件的现有项目均拒绝覆盖。

```text
node scripts/init-project.mjs --name star-demo --template pixi-ts --skills arcade-action,roguelike
pnpm install
node scripts/gen-placeholder-assets.mjs --app star-demo
pnpm --filter @factory/star-demo run dev
```

`--skills` 支持 `arcade-action`、`roguelike`、`io-arena`、`tower-defense`、`physics-puzzle`、`puzzle`、`procedural-level-design`、`pixel-art-assets` 自由组合，仅选择适用类型。默认采用商业 Web 游戏标准 **「100% 视口全出血背景 + `1280×720` 安全区等比缩放」** 适配 PC 门户与全屏并兼容移动端。所有命令从仓库根运行。`pixi-matter` / `phaser4-ts` / `threejs-ts` 在路由矩阵中有选择依据，但母体仅交付已实现的 `pixi-ts`，脚手架会拒绝不存在的模板。

### 四阶段与交付物

| 阶段 | 输入/操作 | 主要输出与停止条件 |
| --- | --- | --- |
| Stage 1 · 策划与视觉 | GDD、Design Tokens、无字 FTUE、资产契约 | `01_GDD.md`、`02_ART_UI_SPEC.md`；等待 HUMAN GATE 1 |
| Stage 2 · 技术与建项 | 引擎决策、共享内核边界、脚手架 | `03_TECH_ARCH.md`、可启动项目 |
| Stage 3 · 逻辑与打磨 | 纯 TS 状态、测试、占位图、TestBridge | 白盒试玩等待 HUMAN GATE 2；确认后完成手感打磨 |
| Stage 4 · 验收与产物 | 类型、单测、E2E、体积审计、本地打包 | QA 工件、截图、可托管 `dist/` |

工件保存在 `apps/<slug>/_artifacts/`；进度写入 `STATUS.md`。每次游戏会话只执行一个阶段；门禁的人工批准必须真实记录。具体执行步骤以根协议和对应 `pipeline/` 手册为准。

模板示例为确定性的点击收集器，用来验证商业界面闭环（Loading 真实进度预加载 → Start 开始首页 / Settings 设置弹窗 → HUD → 三出口 Pause / Revive → GameOver）、输入、音频偏好持久化和生命周期；不等于完整 puzzle/roguelike。正式项目的随机玩法须按规范补充 1000 局完整 Monte Carlo。示例动作状态采用确定性边界断言，内核另验证 1000 seeds 的 RNG 重放。

### 标准商业页面全流程预览（图文）

完整交互契约、门户回调时机与分层出图细则详见 **[页面全流程与 UI 分层出图规范（图文版）](docs/UI_FLOW.md)**。

```mermaid
flowchart LR
    Loading["00 · Loading 预加载"] --> Start["01 · Start 首页"]
    Start --> Settings["01b · Settings 设置"]
    Settings --> Start
    Start --> HUD["02 · HUD 局内 + FTUE"]
    HUD --> Pause["03 · Pause 三出口暂停"]
    Pause --> HUD
    Pause --> Start
    HUD --> Revive["04 · Revive 激励复活"]
    Revive --> HUD
    Revive --> GameOver["05 · GameOver 结算"]
    HUD --> GameOver
    GameOver --> HUD
    GameOver --> Start
```

| `00 · Loading` 真实进度预加载（0%→100%） | `01 · Start` 商业开始首页 |
| :---: | :---: |
| ![00 Loading](docs/images/ui-flow/00-loading.png) | ![01 Start](docs/images/ui-flow/01-start.png) |
| **`01b · Settings` 独立设置弹窗（BGM/SFX 持久化）** | **`02 · HUD` 局内游玩与前 5 秒无字引导** |
| ![01b Settings](docs/images/ui-flow/01b-settings.png) | ![02 HUD](docs/images/ui-flow/02-hud.png) |
| **`03 · Pause` 商业三出口暂停页（继续/重开/回首页）** | **`04 · Revive` 激励视频复活挽留页** |
| ![03 Pause](docs/images/ui-flow/03-pause.png) | ![04 Revive](docs/images/ui-flow/04-revive.png) |
| **`05 · GameOver` 结算与排行榜上报页** | **UI 分层出图铁律** |
| ![05 GameOver](docs/images/ui-flow/05-gameover.png) | 规则面板/按钮走**四层立体 CSS Tokens**；带高光/倒角的棋子、能量槽底座、主视觉插画、主标题 `title_logo.webp` 与徽章严禁降级为代码线框，统一按母图 `÷ 2` 坐标表出 **`@2x` Alpha 透明 `.webp`**，并用 `compare-mockup.mjs` 做洋葱皮叠图验收 |

## 资产契约

根项目清单 `apps/<slug>/assets.manifest.json`：

```json
{
  "version": 1,
  "assets": [
    { "id": "orb", "path": "assets/orb.webp", "width": 180, "height": 180,
      "anchor": [0.5, 0.5], "scaleMode": "linear", "textureScale": 2, "color": "#ffcc4d", "label": "CLICK" }
  ]
}
```

统一执行 **透明 WebP 优先与零返工定寸门禁标准**：位图资产默认登记为 `.webp`（精灵/道具/角色强制采用带 Alpha 透明通道的 `.webp`，全出血底图标记 `"bleed": true` 采用 `2560×1440` `.webp`，仅纯单色几何小图标用 `.svg`；工具链向下兼容 `.svg`/`.png`）。清单 `width` / `height` 定义在 `1280×720` 安全区内的**逻辑显示尺寸**，并通过 `textureScale`（如 `2`）或 `sourceWidth`/`sourceHeight` 锁定目标物理像素（单边严守 WebGL `≤4096px` 上限）。白盒阶段占位脚本纯 Node 零依赖自动生成带真实 Alpha 透明边界的 `.webp` 占位图；正式出图阶段通过 `node scripts/fit-asset.mjs` 将 AI 原图自动泛洪抠底、等比居中留边（或 `--group` 同组逐像素对齐）输出精确像素 `.webp`，并强制跑通 `node scripts/verify-assets.mjs`（拦截缺文件、孤儿文件、未替换占位图、1px 尺寸误差、假棋盘格白底与贴边裁切），实现零代码修改与零返工生效。

## 浏览器验收

```text
pnpm --filter @factory/template-pixi-ts exec playwright install chromium
pnpm run test:e2e
pnpm --filter @factory/template-pixi-ts run build
pnpm --filter @factory/template-pixi-ts run test:production
```

项目可用 `pnpm --filter @factory/<slug> run test:e2e` 和构建后的 `run test:production`。桌面与移动 Chromium 测试真实画布输入、完整界面流程（Loading → Start → Settings → HUD → Pause → Revive → GameOver）、音频开关持久化、复活、重开/回首页和多比例 resize，关键帧写入项目 `_artifacts/_screenshots/`。生产检查用纯 Node 静态服务器在 `/factory-check/` 子路径验证实际 dist、真实输入、资源无 404 及调试接口不存在。TestBridge 仅在 dev/test 中可用，生产静态审计要求其字符串完全剔除。初次安装浏览器需要网络。

## 审计与静态产物

```text
pnpm --filter @factory/star-demo run build
node scripts/audit-perf.mjs --app star-demo
node scripts/deploy-static.mjs --app star-demo --platform rosgames
```

审计支持 `--max-js-bytes 1572864 --max-total-bytes 10485760`；默认分别 1.5 MiB 原始 JS 总量和 10 MiB 全部产物。失败退出码非零。扫描源码、state 的本地传递依赖、HTML/CSS/public 与 dist，检测引擎/DOM、显式 any、忽略类型指令、绝对资源路径、Vite base 和生产调试残留。它是保守的静态防线，不能替代 code review，也不保证识别任意字符串拼接/外部包间接副作用。

`--platform rosgames|cloudarcade|mock|web|gd|gm|poki` 注入 `VITE_PLATFORM`，清理并构建本项目 dist，写入 `release.json` 后再审计。`rosgames`/`cloudarcade` 目标使用 `PortalPlatformAdapter`（支持 CloudArcade `ca_api` 与门户 `postMessage` 双通道，本地独立运行自动回退模拟，详见 [PORTAL_SDK.md](docs/PORTAL_SDK.md)）；上线 gd/gm/poki 前需实现对应第三方适配器并完成平台验收。环境变量不含密钥，Vite 的 `VITE_*` 会进入公开 bundle。

模板可用 `--project templates/pixi-ts` 代替 `--app` 运行占位生成/审计。生产资源全部相对路径，支持子目录和 iframe 静态托管；还需真机补充后台恢复、帧率/内存和真实平台测试。

## 审核包与结构

```text
pnpm run review
```

生成根 `review.txt`：包含根 AGENTS、4 份 pipeline、15 份 skills（共 20 份协议文档）和排除依赖/产物的核心目录树。`VALIDATION.md` 记录母体真实验收结果。

`review.txt` 是可重新生成的本地审核包，已加入 `.gitignore`。依赖、构建产物和浏览器截图也不纳入 Git；公开仓库保留源代码、锁文件、协议和验收记录。`v1.0.0` 标签固定首次封板提交，后续说明和注释完善通过 `main` 上的新提交交付。

```text
packages/game-core/     单一共享内核与单元测试（直接导出 TS，无独立 build）
templates/pixi-ts/      可运行的引擎薄壳、五屏示例与测试
apps/                  由脚手架生成的游戏（审核工件留在项目内）
pipeline/              四阶段执行手册
skills/                foundation / polish / genres 分层规范
scripts/               建项、占位图、审计、静态打包、审核导出
docs/                  架构、公共 API 与命令排错说明
```

## 商业合规与全流程标准作业（SOP）
- **[docs/GAME_PRODUCTION_MASTER_SOP.md](docs/GAME_PRODUCTION_MASTER_SOP.md)**：**唯一权威执行总纲**（从 0 立项制作 → 合规封版 → 物理入分片仓 → GitHub 云端构建 → Cloudflare R2/D1 上线 → 多站变现与秒级应急回滚/下架的 9 步标准流程）。
- [docs/COMPLIANCE_DEV_STANDARD.md](docs/COMPLIANCE_DEV_STANDARD.md)：商标防雷、广告开关、防封号、隐私、防扒包、SEO 元数据开发规范（从 Stage 1 起执行）。
- [docs/COMPLIANCE_FIX_LIST.md](docs/COMPLIANCE_FIX_LIST.md)：今后所有新游戏的前期四阶段合规规划审核门禁 & 现有 14 款存量游戏整改账本。
- [docs/LAUNCH_CHECKLIST.md](docs/LAUNCH_CHECKLIST.md)：上线前检查清单。
