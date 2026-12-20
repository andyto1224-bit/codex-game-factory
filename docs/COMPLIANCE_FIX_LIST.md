# 全生命周期商业合规规划审核清单 & 存量 14 款游戏整改账本

> **双重定位（重要）**：
> 1. **第一部分（Part A · 永久生效）**：适用于**今后所有新立项制作的每一款游戏**，从 Stage 1 立项命名起前置规划、逐关审核，把商标侵权、广告开关硬编码、隐私违规与低质 SEO 彻底消灭在写第一行代码之前。
> 2. **第二部分（Part B · 存量清零）**：针对母仓现有 **14 款存量游戏**的逐文件合规与 `ADS_ENABLED` 开关化整改账本。
>
> 技术细则参见 [COMPLIANCE_DEV_STANDARD.md](./COMPLIANCE_DEV_STANDARD.md)；上线前多站点部署核验参见 [LAUNCH_CHECKLIST.md](./LAUNCH_CHECKLIST.md)。

---

## 第一部分（Part A）：今后所有新游戏的前期合规规划与四阶段审核门禁（永久强制）

今后每制作一款新游戏，严禁等到开发完准备上架时才事后补救，**必须在 4 个阶段按以下清单前置规划并签字过审**：

### 1. Stage 1 立项与美术契约期（写进 `01_GDD.md` & `02_ART_UI_SPEC.md`，过 `[HUMAN GATE 1]` 前必审）
- [ ] **商标与重名排查（写进 `01_GDD.md`）**：
  - 核对 [COMPLIANCE_DEV_STANDARD.md](./COMPLIANCE_DEV_STANDARD.md) §1 禁用词黑名单，确认游戏名、`slug`、Logo、成就名及多语言词条零注册商标（严禁 `Tetris` / `俄罗斯方块` / `Pac-Man` / `Wordle` / `Candy Crush` 等，一律改用通用玩法词）。
  - 在 Google、Poki、CrazyGames 与商标库（USPTO / WIPO）检索拟定英文名，确认无同名主流商业游戏。
  - 确认标题与简介不含 `for toddlers` / `baby games` / `preschool kids` 等 COPPA 儿童定向高危词。
- [ ] **双模式商业化循环规划（写进 `01_GDD.md`）**：
  - 明确列出本游戏全部广告触发点（如：失败复活、结算双倍奖励、商店免费领金币、自然断点插屏）。
  - **强制规划无广告替代通关闭环**：当门户配置 `adsEnabled: false` 关闭全部广告时，玩家必须能通过局内金币复活、免费重试或合理数值正常通关与解锁皮肤，严禁因关闭广告导致死局或功能残缺。
- [ ] **美术、音频与字体商用授权登记（写进 `02_ART_UI_SPEC.md`）**：
  - 登记主视觉、精灵切片、音效/BGM 来源（自绘 / AI 生成人工精修 / CC0 / Kenney 等可商用授权），严禁扒取商业游戏原图或仿冒受保护角色配色（如经典 7 色俄罗斯方块官方配色+命名）。
  - 登记网页嵌入字体（`.woff2` / `.ttf`）许可证（须为 OFL / Apache-2.0 / MIT 等允许 Web 嵌入商用的字体）。
  - 规划 `512×384`（4:3）与 `512×512`（1:1）两张 `.webp` 门户封面缩略图，确保封面画面文字不含任何禁用商标词。

### 2. Stage 2 技术架构与建项期（写进 `03_TECH_ARCH.md`）
- [ ] **使用合规脚手架建项**：执行 `node scripts/init-project.mjs --name <slug> --template pixi-ts ...`，自动继承 `src/config/ads.ts`（导出编译期开关 `ADS_ENABLED`）、`game.meta.json` 模板以及局部 `AGENTS.md` 合规引用。
- [ ] **防扒包与存储边界确认**：全部资源走相对路径（`base: './'`）；域名白名单仅通过构建环境变量 `VITE_ALLOWED_HOSTS` 注入；本地存档统一走 `@factory/game-core` 的 `StorageManager`，零个人隐私采集。

### 3. Stage 3 编码与白盒/打磨期（过 `[HUMAN GATE 2]` 及视觉验收期必审）
- [ ] **100% 广告开关包裹（AST 强制约束）**：
  - 所有看广告按钮（如 `data-action="revive-ad"` / `double-victory-coins` / `free-coins-ad` 及带视频角标的 UI）必须包裹在 `ADS_ENABLED ? ... : ''` 中。
  - 所有 `platform.showRewardedAd(...)` 与 `platform.showInterstitial(...)` 调用必须受 `if (!ADS_ENABLED) return;` 或 `if (ADS_ENABLED)` 保护。
  - 严禁在游戏包内硬编码 `adsbygoogle`、`googlesyndication`、`imasdk` 或 `ca-pub-xxxx`；严禁残留“模拟激励视频”等占位文案。
- [ ] **广告体验符合 Google H5 规范**：
  - 接入 `onAdStart` / `onAdEnd` 播广告期间自动暂停并临时静音，结束后恢复原音量与焦点。
  - 广告按钮与“继续/重开”常规按钮保持安全间距防误触；插屏仅在关卡结算后自然断点触发（首局首次操作前严禁弹插屏，冷却 ≥ 90 秒）；广告超时或被 AdBlock 拦截时优雅回退不卡死。

### 4. Stage 4 封版与入仓发布期（正式封版硬门禁）
- [ ] **补齐高质量 `game.meta.json` 与双尺寸 `.webp` 缩略图**：
  - 填写真实差异化的 3 套 `seoVariants`（两两相似度 < 72%）、不少于 220 词的原创 `portalArticle`（玩法概述、操作说明、≥3 条技巧、≥3 组 FAQ）及多语言 `locales`。
  - 母仓原件 `game.meta.json` 默认保持 `"adsEnabled": true`。
- [ ] **双模式构建与自动化合规强检（零违规方可写“正式封版”）**：
  - 执行 `node scripts/deploy-static.mjs --app <slug> --platform rosgames`（自动注入 `VITE_ADS_ENABLED` 并跑通 `audit-perf` + `audit-release`）。
  - 分别验证 `adsEnabled: true` 与 `adsEnabled: false` 打包产物：确认无广告模式下 `dist/` 中零广告按钮、零广告调用残留且全流程可玩。
- [ ] **拆入 `games-pack-*` 分发仓时的人工广告决策门禁**：
  - 执行 `node scripts/split-game-pack.mjs --pack games-pack-01 --app <slug>` 复制进分片仓（母仓原件保留不动）。
  - **必问负责人该分片仓/目标站点是否开启游戏内广告**：直接在**分片仓**的 `apps/<slug>/game.meta.json` 中设置 `"adsEnabled": true` 或 `false`，无需删改任何业务源码，复跑 `node scripts/audit-release.mjs --app <slug>` 零违规后推送 GitHub。

---

## 第二部分（Part B）：母仓存量 14 款游戏一次性合规与开关化整改清单

> 以下位置由脚本扫描母仓原件生成（2026-12-19）。行号会随修改变化，以函数名和 placement 名为准。
> 扫描只能识别常见写法的按钮。**请以广告调用所在的函数为线索，把触发它的按钮一起找出来包进 `ADS_ENABLED`**（如 `blockrain-pro`、`jelly-match`、`jelly-sort`、`monster-wants-candy` 扫不到标准属性名按钮，但有广告调用，UI 入口一定存在）。

### 存量游戏每款的 6 步整改动作

1. **商标**：清除禁用词（目前只有 `blockrain-pro` 有 11 处），改成通用词，如 `Quad Clear` / `4 行同时消除`。
2. **广告开关**：新建 `src/config/ads.ts`（可直接复制 `templates/pixi-ts/src/config/ads.ts`）；把下面列出的每一处广告调用和对应按钮包进 `ADS_ENABLED`；确认关闭广告后游戏仍可玩（有金币复活等替代路径）。
3. **元数据**：从 `D:/games-pack-01/apps/<slug>/game.meta.json` 拷回母仓作为起点（内容已写好），母仓里把 `adsEnabled` 设为 `true`（母仓原件默认带完整广告能力，分仓再按网站决定开或关）。
4. **缩略图**：缺 `promo/` 的 5 款，从 `D:/games-pack-01/apps/<slug>/promo/` 拷回母仓。
5. **自检**：`node scripts/audit-release.mjs --app <slug>` 零违规（一旦创建 `src/config/ads.ts`，审计脚本会自动用 AST 检查是否还有漏包 `ADS_ENABLED` 的广告调用或按钮）；`pnpm --filter @factory/<slug> run typecheck` 通过。
6. **双模式构建验收**：执行 `node scripts/deploy-static.mjs --app <slug> --platform rosgames`，并临时将 `adsEnabled` 切为 `false` 再跑一次构建审计，确认 `dist/` 产物彻底剔除广告按钮且游戏可正常通关，验证完毕恢复母仓 `adsEnabled: true`。

### 存量 14 款总览

| 游戏 | 商标 | 广告调用 | 已识别按钮 | game.meta.json | promo/ | 完成 |
|---|---|---|---|---|---|---|
| blockrain-pro | 0（11 处已排雷） | 1（已包 `ADS_ENABLED`） | 无 | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| ceros-garden-snake | 无 | 3（已包 `ADS_ENABLED`） | 3（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| duck-hunter-dawn-h5 | 无 | 无（已配 `ADS_ENABLED`） | 无 | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| fruit-parfait-2048 | 无 | 2（已包 `ADS_ENABLED`） | 2（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| green-mahjong | 无 | 4（已包 `ADS_ENABLED`） | 3（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [ ] 合规/E2E/双模式构建全绿，待 `[HUMAN GATE 2]` 确认后封版入分仓 |
| hextris-bloom | 无 | 4（已包 `ADS_ENABLED`） | 3（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| isle-of-chrono | 无 | 4（已包 `ADS_ENABLED`） | 2（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| jelly-match | 无 | 1（已包 `ADS_ENABLED`） | 1（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| jelly-sort | 无 | 3（已包 `ADS_ENABLED`） | 1（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| monster-wants-candy | 无 | 1（已包 `ADS_ENABLED`） | 1（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| neko-cafe-2048 | 无 | 2（已包 `ADS_ENABLED`） | 2（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| pop-pop-win | 无 | 4（已包 `ADS_ENABLED`） | 3（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |
| sudoku-atelier | 无 | 5（已包 `ADS_ENABLED`） | 3（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [ ] 合规/E2E/双模式构建全绿，待 `[HUMAN GATE 2]` 确认后封版入分仓 |
| tower-of-time | 无 | 4（已包 `ADS_ENABLED`） | 1（已包 `ADS_ENABLED`） | 已齐 | 齐全 | [x] 已正式封版 · 双模式构建验收 & 已同步分仓 |

## 逐款明细

### blockrain-pro

- 商标命中：11 处
  - `src/i18n/I18nManager.ts:83`
  - `src/i18n/I18nManager.ts:154`
  - `src/i18n/I18nManager.ts:369`
  - `src/i18n/I18nManager.ts:497`
  - `src/i18n/I18nManager.ts:625`
  - `src/i18n/I18nManager.ts:753`
  - `src/i18n/I18nManager.ts:881`
  - `src/i18n/I18nManager.ts:1009`
  - `src/render/PCUIManager.ts:617`
  - `src/render/PCUIManager.ts:618`
  - `src/render/PCUIManager.ts:1729`
- 广告调用：1 处
  - `src/platform/RosBridge.ts:48 showRewardedAd('revive')`
- 看广告按钮：无
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：齐全

### ceros-garden-snake

- 商标命中：无
- 广告调用：3 处
  - `src/main.ts:518 showRewardedAd('honey_rescue')`
  - `src/main.ts:558 showRewardedAd('double_victory_coins')`
  - `src/main.ts:580 showRewardedAd('shop_free_coins')`
- 看广告按钮：3 处
  - `src/ui/screens.ts:623 revive-ad`
  - `src/ui/screens.ts:685 double-victory-coins`
  - `src/ui/screens.ts:1229 free-coins-ad`
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：缺

### duck-hunter-dawn-h5

- 商标命中：无
- 广告调用：无
- 看广告按钮：无
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：缺

### fruit-parfait-2048

- 商标命中：无
- 广告调用：2 处
  - `src/main.ts:2147 showRewardedAd('revive')`
  - `src/main.ts:2180 showRewardedAd('shop_coins')`
- 看广告按钮：1 处
  - `src/main.ts:1793 revive-ad`
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：齐全

### green-mahjong

- 商标命中：无
- 广告调用：4 处
  - `src/main.ts:653 showInterstitial('between_levels')`
  - `src/main.ts:936 showRewardedAd('shop_coins')`
  - `src/main.ts:1052 showRewardedAd('double_coins')`
  - `src/main.ts:1095 showRewardedAd('revive')`
- 看广告按钮：3 处
  - `src/ui/screens.ts:1139 watch-shop-ad`
  - `src/ui/screens.ts:1290 double-victory-coins`
  - `src/ui/screens.ts:1360 rescue-ad`
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：缺

### hextris-bloom

- 商标命中：无
- 广告调用：4 处
  - `src/main.ts:578 showInterstitial('between_runs')`
  - `src/main.ts:767 showRewardedAd('revive')`
  - `src/main.ts:973 showRewardedAd('shop_free_gems')`
  - `src/main.ts:1137 showRewardedAd('settle_double_gems')`
- 看广告按钮：3 处
  - `src/ui/screens.ts:799 revive-ad`
  - `src/ui/screens.ts:1205 double-gems`
  - `src/ui/screens.ts:1623 shop-free-gems`
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：齐全

### isle-of-chrono

- 商标命中：无
- 广告调用：4 处
  - `src/main.ts:853 showRewardedAd('hint_booster')`
  - `src/main.ts:909 showRewardedAd('revive_stalled')`
  - `src/main.ts:1120 showRewardedAd('shop_free_shells')`
  - `src/main.ts:1300 showRewardedAd('leap_booster')`
- 看广告按钮：1 处
  - `src/ui/screens.ts:1154 ad-shells`
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：齐全

### jelly-match

- 商标命中：无
- 广告调用：1 处
  - `src/main.ts:2380 showRewardedAd('revive')`
- 看广告按钮：无
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：齐全

### jelly-sort

- 商标命中：无
- 广告调用：3 处
  - `src/scenes/GameScene.ts:2208 showRewardedAd('deadlock_clear_3')`
  - `src/scenes/GameScene.ts:2363 showInterstitial('next_level')`
  - `src/scenes/GameScene.ts:2491 showRewardedAd('rescue_plus_5_moves')`
- 看广告按钮：无
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：齐全

### monster-wants-candy

- 商标命中：无
- 广告调用：1 处
  - `src/main.ts:1501 showRewardedAd('revive')`
- 看广告按钮：无
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：齐全

### neko-cafe-2048

- 商标命中：无
- 广告调用：2 处
  - `src/main.ts:1046 showRewardedAd('revive')`
  - `src/main.ts:1219 showRewardedAd('shop_coins')`
- 看广告按钮：2 处
  - `src/main.ts:593 revive-ad`
  - `src/ui/modalsView.ts:559 free-shop-coins`
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：齐全

### pop-pop-win

- 商标命中：无
- 广告调用：4 处
  - `src/main.ts:444 showInterstitial('round_transition')`
  - `src/main.ts:758 showRewardedAd('revive')`
  - `src/main.ts:794 showRewardedAd('double_coins')`
  - `src/main.ts:846 showRewardedAd('shop_free_coins')`
- 看广告按钮：3 处
  - `src/ui/screens.ts:679 revive-watch`
  - `src/ui/screens.ts:780 double-victory-coins`
  - `src/ui/screens.ts:867 shop-free-coins`
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：缺

### sudoku-atelier

- 商标命中：无
- 广告调用：5 处
  - `src/main.ts:166 showInterstitial('transition')`
  - `src/main.ts:511 showRewardedAd('shop_coins')`
  - `src/main.ts:637 showRewardedAd('victory_double')`
  - `src/main.ts:650 showRewardedAd('mistake_rescue')`
  - `src/main.ts:730 showRewardedAd('smart_hint')`
- 看广告按钮：3 处
  - `src/ui/screens.ts:1089 watch-shop-ad`
  - `src/ui/screens.ts:1154 double-victory-coins`
  - `src/ui/screens.ts:1190 rescue-ad`
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：缺

### tower-of-time

- 商标命中：无
- 广告调用：4 处
  - `src/main.ts:2838 showInterstitial`
  - `src/main.ts:2945 showRewardedAd('emergency_rescue')`
  - `src/main.ts:2983 showRewardedAd('victory_double')`
  - `src/main.ts:3005 showRewardedAd('workshop_coins')`
- 看广告按钮：1 处
  - `src/main.ts:2524 rescue-ad`
- `game.meta.json`：缺（分仓已有，可拷回作为起点）；缩略图 `promo/`：齐全
