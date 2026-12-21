# 游戏商业合规开发规范（COMPLIANCE_DEV_STANDARD）

> 适用于母仓 `apps/*` 下的**所有**游戏，从 Stage 1 立项起执行。
> 目标：游戏在母仓开发时就合规，复制到 `games-pack-*` 后**不再需要改代码**，只需维护 `game.meta.json`。
> 机器校验：`node scripts/audit-release.mjs --app <slug>`（规则以 [audit-release.mjs](../scripts/audit-release.mjs) 为准，本文档与其保持同步）。

## 0. 什么时候检查

| 阶段 | 必做 |
|---|---|
| Stage 1 立项 / 命名 | 游戏名、slug、Logo 文案按 §1 做商标排查，写入 `01_GDD.md` |
| Stage 3 编码 | 所有广告入口按 §2 包进 `ADS_ENABLED` 开关；文案/素材按 §1、§3 自查 |
| Stage 4 封版前 | 补齐 §5 元数据；运行 `audit-release` 零违规后才能写“正式封版” |
| 复制入分仓后 | 只改 `game.meta.json`（含 `adsEnabled`），不改代码 |

---

## 1. 商标与知识产权（防 DMCA / 防下架）

### 1.1 禁用词黑名单
以下词在**游戏名、slug、所有语言的 i18n 文案、代码注释里会进成品的字符串、`index.html`、`game.meta.json`、图片里的文字**中一律禁止：

| 权利方 | 禁用词（含各语言写法） |
|---|---|
| The Tetris Company | Tetris、テトリス、Тетрис、俄罗斯方块 |
| Nintendo | Super Mario、Mario Bros、Nintendo |
| Pokémon | Pokemon、Pokémon、Pikachu、宝可梦、皮卡丘 |
| Mojang / Microsoft | Minecraft、我的世界 |
| Disney / Marvel | Disney、Marvel、Spider-Man、Avengers |
| SEGA | Sonic the Hedgehog |
| Bandai Namco | Pac-Man、吃豆人 |
| NYT | Wordle |
| 其他 | Flappy Bird、Candy Crush、Roblox、Angry Birds / 愤怒的小鸟、Plants vs. Zombies / 植物大战僵尸、Grand Theft Auto / GTA、UNO |

> 新增禁用词时，**同时**更新本表和 `audit-release.mjs` 的 `TRADEMARK_RULES`。

### 1.2 经典玩法用通用词描述
玩法本身不受保护，**名字和外观**受保护。用通用描述代替品牌名：

| 不要写 | 改写为 |
|---|---|
| Tetris / 俄罗斯方块 / Tetris clear | Falling Blocks、方块消除、Quad Clear、4 行同时消除 |
| Pac-Man like | Maze Chase、迷宫追逐 |
| Candy Crush style | Match-3、三消 |
| Flappy Bird clone | Tap Flyer、点击飞行 |
| Wordle | Word Guess、猜词 |

> “Mahjong”“Sudoku”“2048”“Solitaire”属于通用玩法名，可以使用。

### 1.3 外观与素材
- 不仿造他人的角色、Logo、配色组合、标志性 UI（如 Tetris 的 7 色方块配色+同名形状命名）。
- 素材只用：自绘 / AI 生成并经人工确认 / CC0 / 明确可商用授权（如 Kenney）。第三方素材在 `_artifacts/` 记录来源与授权。
- 字体必须可商用并允许网页嵌入（OFL 等），授权文件随项目保存。
- 游戏名先在 Google、各大门户站（Poki、CrazyGames）和商标库（USPTO / WIPO）搜一遍，避免与已注册游戏名重名。

---

## 2. 广告开关规范（`ADS_ENABLED`）

**原则：广告代码保留在母仓原件里，但必须全部受同一个编译期开关控制。** 分仓只改 `game.meta.json` 的 `adsEnabled`，打包时开关关闭的广告代码会被整段剔除。

### 2.1 每个游戏新建 `src/config/ads.ts`
```ts
/**
 * 编译期广告开关：由构建脚本根据 game.meta.json 的 adsEnabled 注入 VITE_ADS_ENABLED。
 * 值为 'false' 时，所有受此开关保护的广告按钮与调用会在生产构建中被剔除。
 */
export const ADS_ENABLED: boolean = import.meta.env.VITE_ADS_ENABLED !== 'false';
```

### 2.2 所有广告入口必须包进开关
```ts
// ① 看广告按钮（UI 模板）
${ADS_ENABLED ? button('revive-ad', t('watchAdRevive')) : ''}

// ② 广告调用
async function reviveByAd(): Promise<void> {
  if (!ADS_ENABLED) return;
  const { rewarded } = await platform.showRewardedAd('revive');
  // ...
}

// ③ 插屏
if (ADS_ENABLED) await platform.showInterstitial('between_levels').catch(() => {});
```
- 范围包括：看广告复活、双倍奖励、商店免费金币/宝石、提示道具、插屏、任何带 🎬 / 视频图标的按钮。
- **关闭广告时游戏必须照常可玩**：有金币复活等替代路径，经济数值不因少了广告奖励而卡关。
- 禁止在别处绕过开关直接调用 `platform.showRewardedAd` / `showInterstitial`。

### 2.3 开启广告时必须符合 Google H5 Games Ads 规范
- 所有广告只通过 `PlatformAdapter` 调用；**禁止**在游戏包里写 `adsbygoogle`、`googlesyndication`、`ca-pub-xxxx`（由门户 `portal-bridge.js` 负责）。
- 激励广告必须是**玩家主动点击**、按钮明确写“看广告获得…”，并说明奖励内容。
- 插屏只在**自然断点**（关卡之间、结算后）；首局首次操作前、操作过程中禁止弹出；最小间隔 ≥ 90 秒。
- 广告播放时暂停游戏并静音（`onAdStart` / `onAdEnd`），结束后恢复。
- 广告失败、超时、被 AdBlock 拦截时游戏正常继续，不卡死、不重复请求。
- 不得出现诱导误点：广告按钮不能贴着“继续/开始”按钮，不能伪装成游戏按钮。
- 不残留“模拟激励视频 / mock rewarded ad”等占位文案。

---

## 3. 防封号（AdSense / 门户账号安全）
- 不做虚假“下载”“立即领取”按钮，不做自动跳转、弹窗、强制外链。
- 标题、简介不使用儿童定向词（for toddlers、baby games、preschool kids 等），避免整站被判定为 COPPA 儿童定向。
- 不内嵌任何第三方统计、广告、追踪脚本；埋点只走 `PlatformAdapter`。
- 成品不得包含调试后门（`window.__GAME_TEST__` 只在 DEV/test 存在，见 AGENTS.md 红线 5）。

## 4. 隐私（GDPR / CCPA / COPPA）
- 不收集任何个人信息（姓名、邮箱、设备 ID、定位）；不要求登录。
- 本地存储只通过 `StorageManager`，只存进度和设置。
- Cookie 同意弹窗（CMP）由门户负责，游戏内不做。

## 5. 防扒包
- 资源路径全部相对（`base: './'`，AGENTS.md 红线 3）。
- 生产构建不输出 source map。
- 域名白名单通过构建变量 `VITE_ALLOWED_HOSTS` 注入（由分仓/发布脚本设置），游戏代码不硬编码域名。

## 6. SEO 元数据（Stage 4 封版前补齐）
每个游戏根目录必须有：
- `game.meta.json`：标题、分类、标签、`adsEnabled`、3 套差异化 SEO 简介（相似度低）、≥ 220 词原创 `portalArticle`（玩法介绍 / 操作 / 技巧 / FAQ）、`locales`。模板见 [templates/pixi-ts/game.meta.json](../templates/pixi-ts/game.meta.json)。
- `promo/promo-512x384.webp`、`promo/promo-512x512.webp`：尺寸精确，画面里不得出现禁用词。

## 7. 自检命令
```bash
node scripts/audit-release.mjs --app <slug>
```
必须输出 `"passed": true`、`violations: []`。

---

## 附：工具链配套（已全面就绪）

| 项目 | 说明 | 状态 |
|---|---|---|
| 构建注入 | `deploy-static.mjs` / `publish-hub.mjs` 自动读取 `game.meta.json` 的 `adsEnabled`，打包时注入 `VITE_ADS_ENABLED` | ✅ 已落地 |
| 审计门禁 | `audit-release.mjs` 支持 AST 级识别 `ADS_ENABLED` 守卫（含 `src/config/ads.ts` 的新项目强制要求全部广告按钮与调用受开关保护），并在 `adsEnabled: false` 时对 `dist/` 构建产物校验广告代码与按钮已 100% 剔除 | ✅ 已落地 |
| 脚手架模板 | `templates/pixi-ts` 已内置 `src/config/ads.ts` 与 `ADS_ENABLED` 复活界面双模式示例；`init-project.mjs` 自动将本规范写入新项目 `AGENTS.md` 必读列表 | ✅ 已落地 |


---

## 5. 门户上架分类白名单与详情页八大模块完备规范（Stage 4 封版必检）

1. **严格锁定 26 个官方分类（严禁新增任何新分类）**：
   - `game.meta.json` 的 `category` 字段必须严格取自 `rosgames.com` 现有 26 个分类白名单（`.IO`、`Adventure`、`Agility`、`Art`、`Basketball`、`Battle`、`Boardgames`、`Bubble Shooter`、`Cards`、`Care`、`Casual`、`Cooking`、`Dress-up`、`Educational`、`Football`、`Jigsaw`、`Mahjong & Connect`、`Match-3`、`Merge`、`Puzzle`、`Quiz`、`Racing & Driving`、`Shooter`、`Simulation`、`Sports`、`Strategy`），由 `scripts/audit-release.mjs` 硬门禁强检；
   - 所有自研游戏同步至门户时统一标记 `source = 'self'` 与同源路径 `/g/<slug>/index.html`，自动归入 `our-games` 频道与首页原创精选区。
2. **详情页八大模块与 6 语种结构化档案（`en` / `zh` / `tw` / `ja` / `es` / `ru`）**：
   - `game.meta.json` 的 `portalArticle` 与 `locales.{zh,tw,ja,es,ru}` 须完整提供：**简短摘要 (`summary`/`shortDescription`)、双段式游戏简介 (`description`)、键鼠+触屏操作说明 (`instructions`)、3 条机制型玩法技巧 (`tips`)、游戏帮助 (`help` ≥ 50 字)、支持的设备兼容性说明 (`compatibility`)** 及技术信息（`developer`、`subType`、`supportedLanguages`）；
   - `promo/` 目录除 `promo-512x384.webp` 与 `promo-512x512.webp` 外，须附带 2 张 `1280×720` 实机宣传图 `promo/screen-1.jpg`（首页主视觉）与 `promo/screen-2.jpg`（局内实机画面），供门户详情页「游戏图片」模块自动拉取展示。
