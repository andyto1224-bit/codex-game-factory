# 游戏从立项制作到多站发布上线标准作业总纲（Master SOP）

> **权威定稿**：本文档是 `codex-game-factory` 工厂母仓 + `games-pack-*` 游戏分片仓 + Cloudflare 全球分发中心 + `rosgames.com`（及姊妹门户站群）从 **0 立项 → 研发打磨 → 合规封版 → 物理入仓 → GitHub 云端构建 → Cloudflare R2/D1 上线 → 门户采集变现与应急运维** 的唯一标准执行手册。
> 今后每制作、更新或发布任何一款游戏，严格按下方 **9 个顺序步骤** 执行，不跳步、不逆序。

---

## 架构与三仓物理职责边界（铁律）

| 仓库 / 位置 | 角色定位 | 存放内容 | Git 同步规则 |
|---|---|---|---|
| **工厂母仓**<br>`D:\Codex-Game-Development-bot` | 引擎内核、自动化工具链与**本地游戏研发区** | `packages/game-core`、`templates/pixi-ts`、`scripts/`、`services/game-hub-worker`、以及 `apps/<slug>`（**含 2560×1440 设计母图、全套工件与原始带开关代码**） | 母仓 GitHub（`codex-game-factory`）通过 `.gitignore` 忽略 `apps/*`，**绝不上传任何具体游戏代码与母图**；本地 `apps/.git` 独立保存所有游戏原件的本地版本快照。 |
| **游戏分片仓**<br>`D:\games-pack-01`（满 100 款开 `02`、`03`…） | 纯净可发布游戏制品源码仓（约 3 MB/款） | 仅含已通过 Stage 4 正式封版游戏的纯净运行源码、`public/assets`、`promo/*.webp`、`game.meta.json`、`source.json` 及锁定的 `game-core` 快照 | 推送至 GitHub 私有仓 `games-pack-01`；推送 `main` 后自动触发 GitHub Actions 云端增量编译并发布至 Cloudflare。 |
| **云端分发与门户**<br>Cloudflare R2 + D1 + Worker (`rosgames.com/g/*`) | 全球同源边缘网关与多站目录源 | R2 存不可变版本静态包 `games/<slug>/v<ver>/*`；D1 存版本指针、3 套差异化 SEO 简介与 220+ 词原创攻略；Worker 提供同源 `/g/*` 与 `/api/v1/feed` | **只由 GitHub Actions（或授权发布命令）写入**；CloudArcade 等门户站通过 `/api/v1/feed` 自动拉取，100% 第一方同源挂载。 |

```mermaid
flowchart LR
  A["Step 1-4: 母仓研发与封版<br/>(apps/.git 本地快照保护)"] --> B["Step 5: 复制入分片仓<br/>split-game-pack.mjs"]
  B --> C["Step 6: 人工广告开关决策<br/>adsEnabled: true / false<br/>+ audit-release 零违规"]
  C --> D["Step 7: 推送 GitHub 私有分片仓<br/>games-pack-01"]
  D --> E["Step 8: GitHub Actions 云端构建<br/>publish-hub.mjs -> R2 + D1"]
  E --> F["Step 9: rosgames.com & 姊妹站<br/>同源 /g/* 秒开 + 顶层合规变现"]
```

---

## 标准 9 步全流程执行手册

### Step 1：Stage 1 立项策划、商标前置排雷与视觉契约（新会话 1）
1. **必读规范**：读取 [AGENTS.md](../AGENTS.md)、[01-03_design_spec.md](../pipeline/01-03_design_spec.md) 与 [COMPLIANCE_DEV_STANDARD.md](./COMPLIANCE_DEV_STANDARD.md) §1。
2. **前置合规三件事（写第一行代码前完成）**：
   - **商标与重名排查**：核对禁用商标黑名单（严禁 `Tetris / 俄罗斯方块 / Mario / Pokemon / Pac-Man / Wordle / Candy Crush / GTA / UNO` 等），在 Google / Poki / CrazyGames / 商标库检索确认无重名，标题不含 `for toddlers / baby games` 等 COPPA 儿童定向词，结论写入 `_artifacts/01_GDD.md`。
   - **双模式循环规划**：在 `01_GDD.md` 明确列出所有广告位（复活/双倍/商店领币/自然断点插屏），**同时规划 `ADS_ENABLED=false` 纯无广告模式下的金币/免费替代通关闭环**，确保关掉广告绝不卡关。
   - **美术与字体授权账本**：在 `_artifacts/02_ART_UI_SPEC.md` 填写 PC 门户 UI 尺寸预算表（母图 `2560×1440 ÷ 2`），登记所有贴图、音频与网页嵌入字体（须为 OFL / CC0 / MIT 等可商用许可）来源，并规划 `512×384` 与 `512×512` 双封面 `.webp`。
3. **⛔ 停在 `[HUMAN GATE 1]`**：等待负责人审批确认并记录确认时间，严禁自行跨入 Stage 2。

---

### Step 2：Stage 2 技术路由与合规脚手架建项（新会话 2）
1. 读取已批准的 `01_GDD.md`、`02_ART_UI_SPEC.md` 与 [04-06_tech_routing.md](../pipeline/04-06_tech_routing.md)，编写 `_artifacts/03_TECH_ARCH.md`。
2. 在母仓根目录执行建项脚本：
   ```bash
   node scripts/init-project.mjs --name <slug> --template pixi-ts --skills <适用技能逗号分隔>
   node ./node_modules/pnpm/bin/pnpm.cjs install --prefer-offline
   node ./node_modules/pnpm/bin/pnpm.cjs --filter @factory/<slug> run typecheck
   ```
   > 脚手架会自动生成 `src/config/ads.ts`（导出 `ADS_ENABLED`）、标准 `game.meta.json` 骨架以及包含合规必读引用的局部 `AGENTS.md`。

---

### Step 3：Stage 3 核心逻辑、白盒试玩、广告开关包裹与 1:1 视觉打磨（新会话 3）
1. **Step 3a（纯逻辑与千局验证）**：在 `src/gameplay/state/` 编写零 DOM/零引擎依赖的纯 TS 状态机与 Vitest 单测（随机/策略类跑 1,000 固定种子 Monte Carlo 断言胜率与死局率）。
2. **Step 3b（白盒闭环）**：生成 `.webp` 占位资产并通过 `--mode whitebox` 校验，打通 `Loading → Start / Settings → HUD → Pause → Revive → GameOver` 全链路。
   - **⛔ 停在 `[HUMAN GATE 2]`**：交由负责人白盒试玩，确认核心手感后再继续 Step 3c。
3. **Step 3c（正式美术 1:1 还原与广告开关 100% 包裹）**：
   - 使用 `fit-asset.mjs` 定寸抠底，跑通 `node scripts/verify-assets.mjs --app <slug>` 零违规；若有 Phase A 母图，跑通 `compare-mockup.mjs` 洋葱皮叠图校准。
   - **强制广告开关规范**：所有看广告 DOM 按钮、Canvas 视频角标贴图（如 `icon_video_clapper.webp`）、`showRewardedAd()` 与 `showInterstitial()` 调用，**100% 用 `src/config/ads.ts` 的 `ADS_ENABLED` 包裹**；接入 `onAdStart` / `onAdEnd` 播广告临时静音；严禁硬编码 `adsbygoogle` / `ca-pub-`。

---

### Step 4：Stage 4 全量测试、双模式合规强检与母仓正式封版（新会话 4）
1. **补齐上架元数据与封面**：
   - 生成精确尺寸的 `promo/promo-512x384.webp`（4:3）与 `promo/promo-512x512.webp`（1:1）。
   - 完善母仓 `apps/<slug>/game.meta.json`：填写标题、分类、标签、**3 套措辞低相似度（<72%）的 `seoVariants`**、**≥220 词原创 `portalArticle`（概述 + 键位说明 + ≥3 条技巧 + ≥3 组 FAQ）** 及 `locales`。母仓原件默认设 `"adsEnabled": true`。
2. **跑通四大自动化硬门禁（缺一不可）**：
   ```bash
   node ./node_modules/pnpm/bin/pnpm.cjs --filter @factory/<slug> run typecheck
   node ./node_modules/pnpm/bin/pnpm.cjs --filter @factory/<slug> run test
   node ./node_modules/pnpm/bin/pnpm.cjs --filter @factory/<slug> run test:e2e
   node scripts/verify-assets.mjs --app <slug>
   node scripts/deploy-static.mjs --app <slug> --platform rosgames
   ```
   > `deploy-static.mjs` 会自动注入 `VITE_ADS_ENABLED` 与 `VITE_ALLOWED_HOSTS` 防盗链白名单，并串联执行 `audit-perf.mjs`（体积/相对路径/剥离 `__GAME_TEST__`）与 `audit-release.mjs`（商标/AST 广告开关守卫/字体授权/SEO 图文强检）。
3. **归档封版 & 保存母仓原件快照**：
   - 输出 `_artifacts/06_RELEASE_QA.md`，将 `_artifacts/STATUS.md` 更新为 **`Stage 4 · Step 09–11 正式封版完成`**。
   - 在母仓本地游戏备份库打下原件快照（随时可回滚）：
     ```bash
     git -C apps add <slug>
     git -C apps commit -m "feat(<slug>): seal Stage 4 v1.0.0"
     ```

---

### Step 5：本地物理复制入分片仓（母仓原件不动，只拷纯净发布代码）
在母仓根目录执行增量同步脚本（每满 100 款切换新分片仓，如 `games-pack-02`）：
```bash
node scripts/split-game-pack.mjs --pack games-pack-01 --app <slug>
```
- **自动执行的保护**：
  1. 若 `_artifacts/STATUS.md` 未达 Stage 4 正式封版，脚本直接拒绝入仓。
  2. 只将纯净源码、`public/`、`promo/*.webp`、`game.meta.json` 与轻量 `.md` 文档复制进 `D:\games-pack-01\apps\<slug>`，自动剥离百 MB 级设计母图；**母仓 `apps/<slug>` 原件丝毫不动**。
  3. 若是老游戏在母仓修 Bug 后二次同步：分仓已有的 `game.meta.json` 与 `promo/` 自动保留不被覆盖；自动生成 `source.json` 溯源指纹，若检测到代码变了但 `package.json` 的 `version` 忘了递增，立即发出告警（记得把版本号如 `1.0.0` 升为 `1.0.1`）。

---

### Step 6：【必问人审门禁】分仓广告开关确认与出仓终检
1. **主动询问负责人**：*“本款游戏（`<slug>`）本次上线是否开启游戏内广告？”*
   - **选开启**：确认 `D:\games-pack-01\apps\<slug>\game.meta.json` 中 `"adsEnabled": true`。
   - **选关闭（纯无广告）**：仅将 `D:\games-pack-01\apps\<slug>\game.meta.json` 中 `"adsEnabled"` 设为 `false`（**无需删改任何 TS/UI 代码**，构建时 Vite 会自动将受 `ADS_ENABLED` 保护的广告按钮与调用 100% Tree-shake 剔除）。
2. **分仓终检**：
   ```bash
   node D:/games-pack-01/scripts/audit-release.mjs --app <slug>
   ```
   确认输出 `"passed": true, "violations": []`。

---

### Step 7：GitHub 先行同步（云端唯一可信版本源）
1. 若母仓内核或工具有更新，先推送纯净母仓（不含任何游戏）：
   ```bash
   git push origin main
   ```
2. 在分片仓提交并推送至 GitHub 私有仓库（首次建分片仓先在 GitHub 创建同名空私有仓）：
   ```bash
   git -C D:/games-pack-01 add -A
   git -C D:/games-pack-01 commit -m "release(<slug>): v1.0.0 (adsEnabled=false)"
   git -C D:/games-pack-01 push origin main
   ```

---

### Step 8：GitHub Actions → Cloudflare R2 + D1 全自动云端增量构建发布
> **首次启用前一次性底座配置**（仅第 1 次做）：
> 1. 用多账号工具绑定专属 Cloudflare 账号：`node C:\Users\andy\.gemini\cloudflare-accounts\cf-account.mjs login rosgames "ROSGames 游戏门户与分发中心"`
> 2. 创建亚太 R2 桶 `rosgames-hub-assets`（`--location apac`）与 D1 库 `rosgames-hub-catalog`，应用 `services/game-hub-worker/schema.sql`，部署 `rosgames-game-hub` Worker 并挂载 `rosgames.com/g/*`、`www.rosgames.com/g/*`、`www.rosgames.com/api/v1/*` 同源路由，执行 `node scripts/publish-hub.mjs --sync-bridge true --account rosgames` 上传宿主桥接脚本。
> 3. 在 `games-pack-01` 的 GitHub Secrets 配齐：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`R2_BUCKET_NAME`、`HUB_PUBLIC_URL`（`https://www.rosgames.com`）、`HUB_ADMIN_API_TOKEN`、（多站扩展时可选 `ALLOWED_HOSTS`）。

日常 `git push` 后，`.github/workflows/sync-cloudflare.yml` 在云端自动完成：
1. 精确识别本次 push 范围内（`before..sha`）变动的 `apps/<slug>`（若 `packages/game-core` 更新则自动全仓重编）。
2. 执行全量 `typecheck` + `audit-release.mjs` 合规硬门禁。
3. **版本防覆盖检查**：向 Worker 查询 `/api/v1/admin/game-info`，若线上已存在相同 `v<version>` 则拒绝覆盖，保护 1 年 `immutable` CDN 缓存一致性。
4. 按 `VITE_ADS_ENABLED` 与 `VITE_ALLOWED_HOSTS` 编译生产静态包，上传至 R2 `games/<slug>/v<version>/*`，原子更新 D1 目录指针与多站差异化 SEO 文案，并自动预热首屏边缘缓存。

---

### Step 9：门户站点自动采集上架、上线清单核验与日常应急运维
1. **门户上架（`rosgames.com` 及未来姊妹分站）**：
   - CloudArcade 后台通过 Custom JSON Feed 拉取 `https://www.rosgames.com/api/v1/feed?site=<当前站域名>&token=<FEED_API_TOKEN>`（新域名启用 Drip-Feed 定时每日平滑上架 5～15 款）。
   - 门户自动获得本站 **100% 第一方同源游戏地址 `https://<当前站域名>/g/<slug>/index.html`**（防 iOS Safari 7 天清档、零跨站 SEO 关联脚印）、双尺寸缩略图、哈希分配的差异化简介及 220+ 词富文本攻略 HTML。
   - 播放页引入 `<script src="/g/portal-bridge.js"></script>`，启用 `Click-to-Play` 封面遮罩、外层 Banner ≥ `150px` 防误触间距、AdSense GDPR CMP 与 `/ads.txt`。开站前逐项核对 [LAUNCH_CHECKLIST.md](./LAUNCH_CHECKLIST.md)。
2. **线上秒级应急运维命令（1 秒生效，零重编）**：
   - **发现新版 Bug，1 秒无损回滚到旧版**：
     ```bash
     node scripts/publish-hub.mjs --rollback <slug> --to-version 1.0.0 --hub-url https://www.rosgames.com
     ```
   - **突发故障或收到版权投诉，1 秒全网紧急下架（返回 `410 Gone` 并从 Feed 剔除）**：
     ```bash
     node scripts/publish-hub.mjs --disable <slug> --reason "maintenance" --hub-url https://www.rosgames.com
     ```
   - **问题修复后 1 秒恢复上架**：
     ```bash
     node scripts/publish-hub.mjs --enable <slug> --hub-url https://www.rosgames.com
     ```
