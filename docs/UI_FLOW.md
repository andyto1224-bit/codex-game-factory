# 页面全流程与 UI 分层出图规范（图文版）

官方网站：[ROSGames](https://www.rosgames.com/) · [返回 README](../README.md) · 关联规范：[game-ui-ux.md](../skills/polish/game-ui-ux.md) · [master-mockup-fidelity.md](../skills/polish/master-mockup-fidelity.md)

本文档以 `templates/pixi-ts` 的 `1280×720` PC 横屏实机渲染截图为基准，完整展示工厂所有游戏的**标准 7 界面/弹窗流转关系、交互与门户 SDK 触发边界、快捷键映射及 UI 分层出图清单**。所有子项目在 Stage 1 编写 `_artifacts/02_ART_UI_SPEC.md` 时均以此为基线。

---

## 一、全局页面状态流转图

```mermaid
flowchart TD
    Boot["浏览器打开页面 (0ms 挂载 DOM 骨架)"] --> Loading["00 · Loading 首屏预加载页 (0% → 100%)"]
    Loading -- "preloadManifest 完成 + notifyReady()" --> Start["01 · Start 商业开始首页"]
    Loading -- "网络/资源异常" --> Retry["显示重试按钮 · 点击重新预加载"]
    Retry --> Loading

    Start -- "点击右上 ⚙ 设置" --> Settings["01b · Settings 独立设置弹窗"]
    Settings -- "完成 / Esc 关闭 (StorageManager 持久化)" --> Start

    Start -- "开始游戏 / Space / Enter (解锁 WebAudio + gameplayStart)" --> HUD["02 · HUD 局内游玩界面 + 前 5 秒无字引导"]

    HUD -- "右上暂停 / Esc / P / 窗口失焦 / 切后台" --> Pause["03 · Pause 商业三出口暂停页"]
    Pause -- "继续游戏 / Esc / P" --> HUD
    Pause -- "重新开始 / R (重置种子新开一局)" --> HUD
    Pause -- "返回首页 (GameSession.home)" --> Start

    HUD -- "首次失败 / 倒计时归零 (本局未复活)" --> Revive["04 · Revive 激励视频挽留页"]
    Revive -- "点击复活且 showRewardedAd 返回 rewarded: true" --> HUD
    Revive -- "点击结束本局 / 广告取消或失败" --> GameOver["05 · GameOver 结算弹窗"]
    HUD -- "二次失败 (本局已用过复活)" --> GameOver

    GameOver -- "submitScore 提交最高分 + 插屏冷却检查" --> GameOverActions{"玩家选择"}
    GameOverActions -- "再玩一次 / Space / Enter / R" --> HUD
    GameOverActions -- "返回首页" --> Start
```

---

## 二、视口适配架构：100% 全出血背景 + `1280×720` 安全区

工厂严禁把游戏外层锁成带黑边的固定小框，也严禁让左右 UI 在 21:9 超宽屏下扯散到屏幕边缘，统一采用双层同心舞台：

```mermaid
flowchart TB
    subgraph Viewport["#game-shell / #game-canvas · 100dvw × 100dvh 全视口"]
        direction TB
        Bleed["全出血背景层 (2560×1440 .webp · bleed: true · cover 无黑边铺满，边缘允许裁切)"]
        subgraph SafeZone["1280×720 逻辑安全区 · Canvas world 与 DOM #ui-root 像素级重合等比居中"]
            World["Canvas 玩法舞台 (精灵、双路 GPU 特效、无字引导光圈)"]
            UIRoot["DOM UI 层 (--stage-scale 等比缩放 · 弹窗用 100vmax 阴影压暗全视口)"]
        end
    end
```

---

## 三、逐屏图文详解与交互契约

### 1. `00 · Loading` 首屏真实资源预加载页

![00 Loading 首屏预加载页](images/ui-flow/00-loading.png)

- **核心职责**：消除首屏白屏与进局后贴图闪烁。`index.html` 内置极简静态骨架（`0ms` 可见），启动后由 `ManifestLoader.preloadManifest(manifest, onProgress)` 批量预加载全部 `.webp` 贴图（若接入 `pixelfx` 像素特效，同步在此阶段完成 GPU 序列帧烘焙）。
- **交互与门户协议**：
  - 实时驱动 `role="progressbar"` 的 `0% → 100%` 宽度与百分比数字（`tabular-nums` 等宽数字防抖动），同步调用 `platform.notifyLoadingProgress(p)`。
  - 全部就绪后调用 `platform.notifyReady()` 自动切入 `Start` 首页；任一资源加载失败时展示「重试加载」按钮，不卡死在半截进度条。

---

### 2. `01 · Start` 商业开始首页

![01 Start 商业开始首页](images/ui-flow/01-start.png)

- **核心职责**：门户玩家第一眼建立品质感的主入口，一眼看懂主题、最高纪录与开局主按钮。
- **界面构成与交互**：
  - **右上工具组**：`⚙ 设置`（打开独立设置弹窗）、`🔊 快速静音`（`M` 键同步）、`⛶ 全屏切换`（`F` 键同步）。
  - **中央主卡片**：门户副标题、游戏主视觉标题（正式项目替换为透明 `title_logo.webp`）、一句话操作提示、本地 `StorageManager` 读取的最高纪录徽章、带 5px 底部厚度的 3D「开始游戏」主按钮。
  - **音频解锁**：首次点击「开始游戏」或按 `Space` / `Enter` 时，同步触发 `audio.unlock()` 解锁浏览器 `AudioContext` 并通知门户 `platform.gameplayStart()`。

---

### 3. `01b · Settings` 独立设置弹窗

![01b Settings 独立设置弹窗](images/ui-flow/01b-settings.png)

- **核心职责**：提供商业门户必备的音频分轨控制与 PC 键位速查，偏好跨刷新持久保存。
- **界面构成与交互**：
  - **背景音乐（BGM）独立开关**：绑定 `audio.setBgmMuted()`，采用无障碍 `role="switch"` + `aria-checked` 拨动开关。
  - **游戏音效（SFX）独立开关**：绑定 `audio.setSfxMuted()`，与 BGM 互不干扰；每次切换即时写入 `StorageManager`（键名 `audio-prefs`）。
  - **PC 快捷键提示卡**：清晰列出核心物理按键（`Space` / `Esc` / `P` / `R` / `M` / `F`）。
  - **全屏切换与关闭**：提供大尺寸「全屏切换」与「完成」主按钮，支持按 `Esc` 键直接关闭返回 `Start` 首页，全出血半透明遮罩阻断底层误触。

---

### 4. `02 · HUD` 局内游玩界面（含前 5 秒无字 FTUE）

![02 HUD 局内游玩界面](images/ui-flow/02-hud.png)

- **核心职责**：最大化留出中央玩法视野，实时反馈核心分数与前 5 秒直觉引导。
- **界面构成与交互**：
  - **极简顶栏（严控 ≤ 3 组信息）**：左上核心计分胶囊（局部更新文本节点，严禁每帧重挂整棵 DOM 树导致掉帧或断焦），右上快捷静音、全屏与「暂停」按钮。
  - **前 5 秒无字视觉引导（FTUE）**：开局首帧在目标周围显示呼吸光圈/键鼠手势提示，玩家完成第一次有效交互后立即触发粒子+音效正反馈并**本局永久隐藏引导**，严禁用长篇说明弹窗挡住第一秒操作。

---

### 5. `03 · Pause` 商业三出口暂停弹窗

![03 Pause 商业三出口暂停页](images/ui-flow/03-pause.png)

- **核心职责**：玩家中途打断、调音量、重开本局或退回主菜单的安全中枢。
- **触发路径**：点击右上「暂停」、按 `Esc` / `P`、浏览器标签页切后台（`visibilitychange`）、窗口失焦（`blur` 清空按住键位防卡键）或门户宿主下发 `pause` 消息。暂停期间同步通知 `platform.gameplayStop()`，回到前台后**保持暂停等待玩家显式点击继续**，不后台偷跑时间。
- **界面构成（两开关 + 三出口）**：
  - **局内音频直调**：内置与首页设置实时同步的 **背景音乐 / 游戏音效** 两个拨动开关，无需退回首页即可调音。
  - **三大标准出口**：
    1. `▶ 继续游戏`（主按钮 / `Esc` / `P`）：无缝恢复原局状态与剩余时间。
    2. `↻ 重新开始`（次按钮 / `R`）：立即以新种子重开一局进入 `HUD`。
    3. `⌂ 返回首页`（次按钮）：调用 `GameSession.home()` 安全清理当局状态回到 `Start`。

---

### 6. `04 · Revive` 激励视频挽留弹窗

![04 Revive 激励视频挽留页](images/ui-flow/04-revive.png)

- **核心职责**：单局首次失败/超时后的商业化变现挽留节点（每局最多触发一次）。
- **广告边界铁律**：
  - 点击「复活」调用 `platform.showRewardedAd('revive')`，期间自动静音游戏音频。
  - **仅当返回 `{ rewarded: true }` 时**才调用 `game.revive()` 恢复局内续玩；若用户中途关闭广告、无填充或加载报错（`rewarded: false`），直接进入 `GameOver` 结算，严禁无条件免费复活。
  - 点击「结束本局」跳过广告直接进入 `GameOver`。

---

### 7. `05 · GameOver` 结算弹窗

![05 GameOver 结算弹窗](images/ui-flow/05-gameover.png)

- **核心职责**：放大当局成就感、对比历史最高纪录、上报门户排行榜并引导快速复玩。
- **界面构成与交互**：
  - **成绩结算**：展示当局最终得分与历史最高分（破纪录时持久更新 `StorageManager` 并通过 `PortalPlatformAdapter.submitScore()` 同步上报 CloudArcade `ca_api` 与父窗口 `postMessage`）。
  - **插屏广告时机**：仅在局末结算向重开/回首页过渡且满足平台冷却间隔（默认 ≥60s）时按需请求 `showInterstitialAd`；绝不在局内操作途中突然弹出插屏。
  - **双出口按钮**：醒目 3D 主按钮 `↻ 再玩一次`（支持 `Space` / `Enter` / `R` 秒开下一局） + 次按钮 `⌂ 返回首页`。

---

## 四、UI 分层出图速查表（CSS Tokens vs 透明 WebP）

为避免「把整个弹窗和文字切成死图导致包体臃肿、多语言爆框、缩放发虚」，所有项目严格执行以下分层契约：

| 视觉元素层级 | 实现方式 | 格式与分辨率要求 | 说明 |
| --- | --- | --- | --- |
| **通用弹窗底板、3D 按钮、拨动开关、进度条、半透明遮罩** | **CSS Design Tokens**（`src/ui/tokens.css`） | 零位图开销（纯 CSS 变量控制圆角/阴影/配色） | 支持任意分辨率无损锐利渲染、多语言自适应伸缩、`:hover`/`:active` 物理按压动效 |
| **纯几何工具小图标**（齿轮、喇叭、全屏、播放、主页、刷新） | **内联 SVG**（`src/ui/icons.ts`） | `viewBox="0 0 24 24"` 矢量路径 | 带 `aria-hidden="true"`，外层按钮配 `aria-label` |
| **UI 视觉焦点图**（首页游戏大标题 `title_logo`、结算皇冠/星章徽章、无字引导手势插画） | **带 Alpha 透明通道位图** | **`.webp`（强制 Alpha 透明通道，`@2x` 像素出图）** | 严禁带纯色矩形底框；登记入 `assets.manifest.json` 锁定逻辑宽高 |
| **玩法核心精灵**（角色、怪物、棋子、弹体、道具、合成物） | **带 Alpha 透明通道位图** | **`.webp`（强制 Alpha 透明通道，`@2x` 像素出图，单图 `≤4096px`）** | 默认 `scaleMode: "linear"` 开启 GPU Mipmap；像素风设 `"nearest"` |
| **全视口场景背景图** | **全出血不透明位图** | **`.webp`（推荐 `2560×1440`，清单设 `"bleed": true`）** | 按 `cover` 铺满 100% 视口零黑边，**顶部与四角 HUD 区域强制预留低对比净空区**，重要视觉元素避开四周边缘 15% 裁切区 |

---

## 五、母图 1:1 像素级还原五条铁律与洋葱皮叠图门禁

针对「Phase A 生成整页 UI 设计母图 → Phase B 切出无字透明素材 → 代码组装后出现线框降级、比例缩水、坐标偏移」的问题，所有子项目强制执行以下闭环（完整规范见 [master-mockup-fidelity.md](../skills/polish/master-mockup-fidelity.md)）：

```mermaid
flowchart LR
    P0["1. 定稿 P0 空镜底图 (锁定四角 HUD 净空区)"] --> PhaseA["2. 基于同一 P0 合成各页 2560×1440 母图"]
    PhaseA --> Inventory["3. 逐页三分类清点锁死 assets.manifest.json 唯一账本"]
    Inventory --> Fit["4. 原图经 fit-asset.mjs 泛洪抠底 + 等比留边/同组对位定寸"]
    Fit --> Verify["5. 跑通 verify-assets.mjs 硬门禁 (零漏项/零错寸/真透明)"]
    Verify --> Assemble["6. 母图 ÷ 2 坐标表 + 四层立体 CSS + Pixi 组装"]
    Assemble --> Diff["7. 跑通 compare-mockup.mjs 洋葱皮叠图与九宫格校准"]
    Diff -- "存在双影错位 / 字号缩水" --> Assemble
    Diff -- "版式轮廓贴合达标" --> Pass["通过 Stage 3c / Stage 4 验收"]
```

1. **母图定稿后再逐页清点，锁死 `assets.manifest.json` 唯一账本（杜绝漏图补单）**：严禁在 Phase A 母图定稿前写死切片表；母图确认后逐张清点全部零件归入 `CSS` / `纯单色 SVG` / `assets.manifest.json 彩色透明 WebP`（包含彩色 Dock 图标、丝带花环、面板角花、地图底图等），显式写明 `textureScale` 或 `sourceWidth`/`sourceHeight`。
2. **严禁高质感美术件降级为简陋代码线框**：凡含玻璃折射、双层果冻高光、圆润倒角、宝石/金属光泽或背光放射层次的组件（首页完整主视觉徽章组合、玩法棋子/晶块贴图、技能/能量仪表空槽底座与高亮填充层、标题缎带头、模式卡主题插画），**一律输出 `@2x` Alpha 透明 `.webp` 贴图**，严禁用单薄 `Graphics` 多边形线框凑数。
3. **`P0` 四角 HUD 净空与全页同底合成**：`P0` 空镜底图四角不得生成遮挡顶栏按钮的高饱和花藤/杂物；`P1..Pn` 母图必须直接以定稿 `P0` 为底合成，静态插画优先从定稿母图同源去字导出。
4. **生图与像素定寸解耦（`fit-asset.mjs`）+ 二进制防漏错寸硬门禁（`verify-assets.mjs`）**：
   ```text
   node scripts/fit-asset.mjs --app <slug> --id <assetId> --in visual/raw/cutout.png --remove-bg corner
   node scripts/verify-assets.mjs --app <slug>
   ```
   AI 原图统一经 `fit-asset.mjs` 泛洪去底、等比居中留 `8%` 透明边（同组皮肤/表情用 `--group` 共享联合包围盒逐像素对位）输出精确目标像素；交付前强制跑通 `verify-assets.mjs`，任何缺文件、孤儿文件、1px 尺寸误差、假棋盘格白底或贴边裁切都会直接报错阻断交单。
5. **像素直除（`÷ 2`）坐标表、CSS 四层立体结构与洋葱皮叠图门禁（`compare-mockup.mjs`）**：
   `2560×1440` 母图像素框直接 `÷ 2` 写入 `1280×720` 安全区，规则面板写满「粗外描边 + `inset` 亮内圈/顶高光 + `0 Npx 0` 实心唇边 + 外投影」与 `paint-order: stroke fill` 厚描边圆体字，最后运行：
   ```text
   node scripts/compare-mockup.mjs --app <slug> --mockup visual/phase-a-en/webp/P2_start.webp --actual _artifacts/_screenshots/chromium/01-start.png
   ```
   自动输出 `*-onion.png`（50% 半透明叠图 + 九宫格坐标线）、`*-compare.png`（左：母图｜中：洋葱皮｜右：差异热力图）与 `worstRegions` 九宫格偏差定位，Codex 必须读图修正直至静态版式轮廓重合。

---

## 六、UI 设计文档内嵌「Codex 强制执行指令块」标准模板

在 Stage 1 编写项目的 `_artifacts/02_ART_UI_SPEC.md`（或单独交给 Codex 独立执行的 `_artifacts/02A_CODEX_UI_DESIGN.md` 任务书）时，**必须将以下章节直接写进该 UI 设计文档内部**（把 `<slug>` 替换为项目目录名）。这样无论把 UI 文档交给哪个 Codex 会话独立执行，文档本身就会锁死工具调用与验收门禁：

```markdown
## Codex 出图、自动定寸与 1:1 还原强制执行指令（Codex 必读并严格按序执行）

> 所有终端命令均在仓库根目录运行；未跑通下方第 3、4 步硬门禁（退出码必须为 0 且 `violations` 为空）前，严禁停止任务交单。

1. **阶段门禁（严禁未看定稿母图就提前写死切片表；母图必须按 PC 尺寸预算绘制）**
   - **尺寸预算**：`2560×1440` 只规定清晰度，不规定按钮大小。每条 Phase A 生图 prompt 必须写明控件像素（画布 `2560×1440` 上：四角圆形工具按钮直径 88–104px、资源胶囊高 80–96px、主 CTA 高 120–144px、次级按钮高 104–128px、按钮文字 36–48px），交付前逐页量取，超标重生成，严禁手游大拇指比例。
   - **Phase A**：先生成 `2560×1440` `P0` 空镜全出血底图（顶部与四角 HUD 区域强制留低对比净空区），再以同一张定稿 `P0` 为底合成 `P1..Pn` 整页母图，停下等待人工确认。
   - **Phase A.5（母图逐页三分类清点）**：Phase A 定稿后，逐页扫描全部视觉零件并 100% 归入 `CSS 四层立体容器` / `src/ui/icons.ts 纯单色线性 SVG` / `apps/<slug>/assets.manifest.json 彩色透明 WebP`（含一切双色以上彩色图标、花环角花、地图底图、完整主视觉、棋子与能量槽底座；对称装饰只出左半张，右半张 CSS `scaleX(-1)` 复用）。在 `assets.manifest.json` 中显式填明 `textureScale`（如 `2`）或精确 `sourceWidth` / `sourceHeight`，以此 JSON 作为唯一施工账本。

2. **Phase B 原图定寸（禁止拿 1024×1024 模型原图直接改名交差，禁止非等比硬拉变形）**
   - AI 模型原生大图暂存至 `apps/<slug>/visual/raw/` 后，统一调用工厂脚本完成四边泛洪抠底（保护闭合描边内眼白/高光）、等比居中留 `8%` 透明安全边并输出精确目标像素 `.webp`：
     ```bash
     # 单张按清单 ID 自动读取目标像素尺寸与 public/assets/ 输出路径
     node scripts/fit-asset.mjs --app <slug> --id <assetId> --in visual/raw/<rawFile> --remove-bg corner

     # 同组多皮肤 / 多状态节点 / 角色多表情（共享联合包围盒，确保叠图 100% 逐像素对位）
     node scripts/fit-asset.mjs --app <slug> --group visual/raw/<group>.json
     ```

3. **Phase B 交付二进制硬体检（不过关禁止结束会话）**
   - 全部素材落盘后立即运行：
     ```bash
     node scripts/verify-assets.mjs --app <slug>
     ```
   - 必须满足输出 `"violations": []` 且退出码为 `0`（零漏项、零孤儿文件、零白盒占位残留、物理像素 1px 不差、真 RGBA Alpha 透明无白底/假棋盘格、四周无贴边一刀切裁边）。凡有报错必须在当前会话当场补齐或重切至清零。

4. **Phase C 代码组装与母图 1:1 洋葱皮叠图校准**
   - 按 `2560×1440` 母图像素框严格 `÷ 2` 写入 `1280×720` 安全区样式，规则面板写满四层立体 CSS + `paint-order: stroke fill` 双层硬描边圆体字；跑出 Playwright `1280×720` 实机截图后立即运行：
     ```bash
     node scripts/compare-mockup.mjs --app <slug> --mockup visual/phase-a-en/webp/P2_start.webp --actual _artifacts/_screenshots/chromium/01-start.png
     ```
   - 必须读取 `_artifacts/_screenshots/mockup-diff/*-compare.png`（母图｜50% 洋葱皮｜差异热力图）与 `worstRegions` 九宫格报告，循环修正偏移坐标、缩水字号或缺失贴图直至静态版式轮廓重合。

5. **多尺寸观感验收**
   - CSS 容器尺寸须扣除切片透明安全边：容器尺寸 = 实体尺寸 ÷ (1 − 2 × padding)，禁止把带透明边的切片直接塞进实体尺寸盒子导致二次缩水。
   - 四角 HUD 放在 `.hud > .metric / .hud-tools` 下继承 `--hud-scale` 封顶（默认 1.15）；E2E 必须产出 `960×540`、`1536×864`、`2560×1440` 三档截图，2K 下 48px 工具按钮屏幕高度 < 60px。
```
