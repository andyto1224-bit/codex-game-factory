# 多站点云端分发与商业化上线硬门禁清单（Pre-Launch Gate）

相关文档：[门户对接指南](PORTAL_SDK.md) · [Stage 4 验收发布流水线](../pipeline/09-11_qa_perf_deploy.md) · [返回 README](../README.md)

本清单用于在**单款游戏发布上架前**以及**新门户站点（如 `rosgames.com` 及旗下分站）开站变现前**执行逐项严格核查，确保不触发 Google AdSense / AdX 封号扣量、不触碰注册商标 DMCA 投诉、不踩 iOS 清档与多站 SEO 沙盒惩罚。

> **执行铁律**：凡标记 `[自动脚本拦截]` 的条目，在发布流水线落地时必须由 Node.js 审计脚本强制校验（未通过直接非零退出阻断发布）；凡标记 `[上线人工核验]` 的门户站点级条目，开站前须逐项实测打勾并归档记录。

---

## 一、 单款游戏出厂与入仓硬门禁（拆入 `games-pack-*` 前必检）

### 0. 【必问人审门禁】游戏内广告开关决策（严禁未经询问擅自入仓）
在完成基础合规改造后、正式拆入 `games-pack-*` 游戏仓库之前，**必须向负责人明确询问确认本款（或本批）游戏是否添加游戏内广告**，并在 `game.meta.json` 中显式写入 `"adsEnabled": true | false`：
- [ ] **分支 A — 选择「添加游戏内广告 (`"adsEnabled": true`)」**：必须严格按照 Google H5 Games Ads (`adBreak` / IMA) 官方规范执行下方第 2 节全部要求（清除一切“模拟广告”占位字样、激励按钮明确标示视频/广告图标、插屏仅绑定结算过渡按钮防误触、播广告期间强制临时静音、仅 `rewarded === true` 发奖）。
- [ ] **分支 B — 选择「不添加游戏内广告 (`"adsEnabled": false`)」**：**必须彻底关闭并隐藏游戏中一切“看广告获得奖励”的 UI 入口与广告调用代码**（包括看视频复活按钮/复活广告页、商店看视频领金币、结算看视频双倍奖励及过关 `showInterstitial` 插屏调用），确保游戏内无任何虚假或无效的广告按钮，走 100% 纯净无广告游玩与结算闭环。

### 1. 商标与版权防雷（防 DMCA 下架与 AdSense 连坐冻结）
- [ ] **`[自动脚本拦截]` 全球高危游戏商标黑名单零命中**：游戏的 `slug`、显示标题、Logo 文字、简介与标签中，严禁直接包含重度维权注册商标词（包括但不限于：`Tetris`、`Mario`、`Pokemon`、`Pikachu`、`Nintendo`、`Minecraft`、`Disney`、`Marvel`、`Sonic`、`Pac-Man`、`Wordle`、`Flappy Bird`、`Candy Crush`、`Roblox`、`Angry Birds`、` Plants vs Zombies`、`GTA`、`UNO` 等）。
- [ ] **`[上线人工核验]` 美术与音频原创/合规**：`.webp` 精灵、主视觉母图与 `.ogg/.mp3` 音效不含直接扒自商业游戏的受版权保护原图或原声。

### 2. Google 广告触发时机与静音合规（防 `Accidental Clicks` 恶意诱导点击封号）
- [ ] **`[自动脚本拦截]` 游戏包内零广告账号硬编码**：`src/` 与 `dist/` 内严禁出现 `adsbygoogle`、`ca-pub-`、`googlesyndication`、`imasdk.googleapis.com` 等外部广告脚本或账号 ID，所有广告请求必须 100% 经由 `PlatformAdapter` 发起。
- [ ] **`[上线人工核验]` 严禁局内无预警突然弹插屏**：玩家正在高频点击/按键操作时（如倒计时归零瞬间、连击途中），**绝不能**毫无过渡直接弹出插屏广告；插屏广告仅允许绑定在玩家主动点击的过渡按钮（如结算页「再玩一次 / 下一关 / 返回首页」）之后触发，且遵守 ≥ `90s` 冷却间隔。
- [ ] **`[上线人工核验]` 激励视频明确标识与真实结算**：复活、双倍奖励等激励入口按钮必须带有明确的视频/广告提示图标或文案；仅当 `showRewardedAd()` 返回 `rewarded === true` 时才发放奖励，中途关闭（`cancelled`）或无填充（`unavailable`）严禁误发。
- [ ] **`[自动脚本拦截 / 单测覆盖]` 播广告期间背景强制临时静音**：收到外层门户 `ad_started` 时必须自动静音游戏 BGM 与 SFX（不篡改玩家持久化的 `localStorage` 音频开关），收到 `ad_result` 或超时后精准恢复广告前音量。

### 3. 上架图文完备度与多站 SEO 防重复（防 AdSense `Low Value Content` 拒审）
- [ ] **`[自动脚本拦截]` 播放页原创长文本达标（300～600 字）**：每款游戏元数据必须附带结构化的原创玩法背景、PC/移动端操作键位说明、高分技巧（Tips）及至少 3 条常见问答（FAQ），杜绝“只有一个 `<iframe>` 空壳页”导致 AdSense 判定低价值内容。
- [ ] **`[自动脚本拦截]` 多站点差异化简介变体就绪**：为分站群提供至少 2～3 套不同切入点与措辞的 `description` 变体，确保不同分站拉取同一款游戏时展示差异化文案，避免 Google 判定重复采集页面。
- [ ] **`[自动脚本拦截]` 门户缩略图与安全区尺寸合规**：门户列表缩略图清晰无贴边裁切，游戏默认声明 `1280×720`（16:9 横屏全出血 + 安全区等比缩放），`verify-assets.mjs` 与 `audit-perf.mjs` 零违规通过。

### 4. 版本隔离与防扒包保护
- [ ] **`[自动脚本拦截]` 不可变版本号目录发布**：静态产物必须上传至 `/games/<slug>/v<version>/` 独立版本路径，严禁直接覆盖线上正在运行的旧版本目录，确保 1 秒可回滚。
- [ ] **`[自动脚本拦截]` 生产环境剥离调试桥与压缩保护**：`dist/` 产物已彻底剔除 `window.__GAME_TEST__`，生产 JS 完成压缩混淆，并按配置启用授权宿主域名/握手校验（被盗扒至陌生域名时提示正版入口导流回主站）。

---

## 二、 门户网站与 Cloudflare 分发中心上线硬门禁（每个新站开站必检）

### 1. Cloudflare 边缘基建、缓存账单与中国大陆连通性
- [ ] **`[上线人工核验]` R2 存储桶亚太位置与自定义域名**：R2 存储桶创建时指定 `APAC`（亚太位置提示）以降低国内及亚太首次回源延迟；**严禁直接使用 `*.pages.dev` 或 `*.r2.dev` 默认后缀**（国内易受阻断），必须通过自有域名提供服务。
- [ ] **`[自动脚本拦截]` 1 年边缘强缓存头防 R2 Class B 账单超标**：带版本号的游戏静态资源（`.js` / `.css` / `.webp` / `.ogg` / `.mp3`）响应头必须包含 `Cache-Control: public, max-age=31536000, s-maxage=31536000, immutable`，确保边缘缓存命中率 >99%。
- [ ] **`[上线人工核验]` 静态游戏路径关闭 Cloudflare 真人质询盾**：WAF / Security Rules 中已对 `/g/*`（或静态分发子域名）配置跳过 `Managed Challenge` / `Bot Fight Mode`，防止国内或弱网玩家在 `<iframe>` 内因弹不出五秒盾而黑屏卡死。
- [ ] **`[上线人工核验]` 防盗链白名单与 API 保护**：游戏响应头已配置 `Content-Security-Policy: frame-ancestors 'self' https://*.rosgames.com ...` 仅允许自有及授权站点嵌入；目录同步 Feed API 已启用 Token 鉴权与 Cloudflare Rate Limiting 速率限制。
- [ ] **`[上线人工核验]` 同源路径映射防 iOS Safari 7 天清档**：托管在 Cloudflare 下的自有门户站均已挂载 `本站域名/g/*` Worker 路由直出 R2 游戏，使浏览器将游戏识别为 **100% 第一方同源存储**，彻底规避 Apple ITP 第三方存储清档并消除多站共用私有 CDN 域名的 SEO 关联脚印。

### 2. Google AdSense / AdX 门户页面排版与桥接闭环
- [ ] **`[上线人工核验]` 顶层域名 `ads.txt` 与账号隔离**：各门户站根目录 `/ads.txt` 可正常公网访问且 Publisher ID 与顶层 `<head>` 中的 AdSense / AdX 脚本完全一致。
- [ ] **`[上线人工核验]` 外层横幅广告 ≥ `150px` 物理防误触间距**：门户播放页左右两侧及上下方的常规横幅广告位，距离中间游戏 `<iframe>` 边框至少留出 **`150px` 安全间距**（或清晰独立的卡片容器隔离），移动端播放时禁止横幅广告遮挡或紧贴游戏触控区。
- [ ] **`[上线人工核验]` `portal-bridge.js` 全链路实测通过**：播放页已挂载 `packages/game-core/portal/portal-bridge.js`（或同源 `/g/portal-bridge.js`），实测确认：① `<iframe>` 自动补齐 `allow="autoplay; fullscreen; gamepad; clipboard-write"`；② 激励视频看满发奖、中途关闭不发奖、无填充（`rewardOnNoFill: false`）不卡死；③ **AdBlock / uBlock Origin 死队列看门狗生效**（拦截 `adsbygoogle.js` 时不卡死且绝不漏发免费复活奖励）；④ **iPhone Safari 网页级伪全屏（Pseudo-Fullscreen）与左上角退出悬浮钮正常可用**，同页切游戏调用 `unloadGame()` 置为 `about:blank` 释放 WebGL 显存；⑤ 广告关闭后自动归还键盘焦点；⑥ 结算分数准确写入本站排行榜且不重复记分。

### 3. 欧美高单价流量法规合规（GDPR CMP & COPPA 年龄定位）
- [ ] **`[上线人工核验]` 开启 Google 官方 TCF v2.2 GDPR / US 隐私同意弹窗（CMP）**：已在 AdSense「隐私权和消息」后台开启欧洲 GDPR 与美国州隐私法规消息弹窗（未开启将导致欧洲/英国高单价个性化广告几乎零填充）。
- [ ] **`[上线人工核验]` 规避 `COPPA / Made for Kids` 整站儿童定向误判**：网站 TDK（Title / Description / Keywords）与分类命名采用全年龄泛休闲定位（如 `Free Online Arcade & Casual Puzzle Games`），不使用 `Games for Toddlers / Kids Under 13 / Baby Games` 作为主站定位词，避免被整站限制个性化广告导致单价暴跌 70%+。
- [ ] **`[上线人工核验]` 页脚四大法定合规页面齐全**：网站全局页脚包含真实可访问的 `Privacy Policy`（含 Cookie 与 Google 广告说明）、`Terms of Service`、`Cookie Policy`、`Contact Us / DMCA Takedown`（含有效投诉联系邮箱）。

### 4. SEO 性能评分（Core Web Vitals）、结构化数据与养站节奏
- [ ] **`[上线人工核验]` 播放页启用 `Click-to-Play` 封面启动遮罩**：首次打开游戏详情页先秒开高清缩略图封面与「Play Now」按钮，用户点击后再加载游戏 `<iframe>`（避免数 MB WebGL 引擎阻塞首屏主线程，确保 Google PageSpeed / Core Web Vitals `LCP` 与 `INP` 绿标高分，同时天然解锁浏览器音频上下文）。
- [ ] **`[上线人工核验]` 输出 `Schema.org/VideoGame` JSON-LD 结构化数据**：游戏播放页 `<head>` 输出包含名称、简介、缩略图、分类、评分与运行平台的标准 `VideoGame` 结构化标记。
- [ ] **`[上线人工核验]` 新分站启用平滑定时上架（Drip-Feed）**：新域名切忌第一天一次性导入成百上千款游戏（防 Google Spam 沙盒）；后台 Cron 同步任务须限制每日平滑上架 **5～15 款**。
- [ ] **`[上线人工核验]` 千款/万款规模门户数据库与 Sitemap 防护**：① Sitemap 启用分页分片（单文件不超过 2,000～5,000 条 URL）；② 检查并消除 CloudArcade 主题中的 `ORDER BY RAND()` 全表随机慢查询（改用缓存 ID 随机抽样）；③ 排行榜提交接口具备分数合理上限与提交频率防刷校验。

### 5. 数据运营漏斗监控与灾备冷备就绪
- [ ] **`[上线人工核验]` GA4 (`gtag`) 关键漏斗事件跑通**：在 Google Analytics 实时面板确认能正常收到 `portal-bridge.js` 转发的 `game_start`、`revive_offer`、`revive_result`、`game_over` 等事件，能够正常观测 **「首屏加载流失率」** 与 **「人均单次游玩时长（目标 > 3 分钟）」** 两大核心盈利指标。
- [ ] **`[自动脚本拦截]` 首屏单音频体积门禁与多语言 `locales` 预留**：单音频文件 ≤ `2.5 MiB`（长 BGM 建议进入首页后异步加载），`game.meta.json` 已预留 `locales` 多语言字段，门户开启多语言子目录时须配齐 `<link rel="alternate" hreflang="...">`。
- [ ] **`[上线人工核验]` D1 目录数据库定期离线冷备**：启用每周定时 `wrangler d1 export` 导出 `.sql` 备份归档，且高风险实验新站与主力营收老站保持 AdSense 账号风险隔离。
