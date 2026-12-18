# 14 款游戏合规整改清单（母仓）

> 依据 [COMPLIANCE_DEV_STANDARD.md](./COMPLIANCE_DEV_STANDARD.md)。在母仓 `apps/<slug>` 里改，改完一款勾一款。
> 下方位置由脚本扫描母仓原件生成（2026-12-19）。行号会随修改变化，以函数名和 placement 名为准。
> 扫描只能识别常见写法的按钮。**以广告调用所在的函数为线索，把触发它的按钮一起找出来**（如 blockrain-pro、jelly-match、jelly-sort、monster-wants-candy 扫不到按钮，但有广告调用，入口一定存在）。

## 每款的整改步骤

1. **商标**：清除禁用词（目前只有 blockrain-pro 有 11 处），改成通用词，如 Quad Clear / 4 行同时消除。
2. **广告开关**：新建 `src/config/ads.ts`；把下面列出的每一处广告调用和对应按钮包进 `ADS_ENABLED`；确认关闭广告后游戏仍可玩（有金币复活等替代路径）。
3. **元数据**：从 `D:/games-pack-01/apps/<slug>/game.meta.json` 拷回作为起点（内容已写好）。母仓里把 `adsEnabled` 改为 `true`（母仓原件默认带广告，分仓再按网站决定开或关）。
4. **缩略图**：缺 `promo/` 的 5 款，从 `D:/games-pack-01/apps/<slug>/promo/` 拷回。
5. **自检**：`node scripts/audit-release.mjs --app <slug>` 零违规；`pnpm --filter @factory/<slug> run typecheck` 通过。
6. **双模式试玩**：分别用 `VITE_ADS_ENABLED=true` 和 `false` 构建各试一次，确认关闭时看不到任何广告按钮、游戏可正常通关。

> 第 2、5、6 步依赖工具链配套（构建注入 `VITE_ADS_ENABLED`、审计改为检查构建产物），见规范文档附表。工具链未改好之前，第 5 步的 audit 会把受开关保护的广告代码也报出来，属正常现象。

## 总览

| 游戏 | 商标 | 广告调用 | 已识别按钮 | game.meta.json | promo/ | 完成 |
|---|---|---|---|---|---|---|
| blockrain-pro | 11 | 1 | 无 | 缺 | 齐全 | [ ] |
| ceros-garden-snake | 无 | 3 | 3 | 缺 | 缺 | [ ] |
| duck-hunter-dawn-h5 | 无 | 无 | 无 | 缺 | 缺 | [ ] |
| fruit-parfait-2048 | 无 | 2 | 1 | 缺 | 齐全 | [ ] |
| green-mahjong | 无 | 4 | 3 | 缺 | 缺 | [ ] |
| hextris-bloom | 无 | 4 | 3 | 缺 | 齐全 | [ ] |
| isle-of-chrono | 无 | 4 | 1 | 缺 | 齐全 | [ ] |
| jelly-match | 无 | 1 | 无 | 缺 | 齐全 | [ ] |
| jelly-sort | 无 | 3 | 无 | 缺 | 齐全 | [ ] |
| monster-wants-candy | 无 | 1 | 无 | 缺 | 齐全 | [ ] |
| neko-cafe-2048 | 无 | 2 | 2 | 缺 | 齐全 | [ ] |
| pop-pop-win | 无 | 4 | 3 | 缺 | 缺 | [ ] |
| sudoku-atelier | 无 | 5 | 3 | 缺 | 缺 | [ ] |
| tower-of-time | 无 | 4 | 1 | 缺 | 齐全 | [ ] |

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
