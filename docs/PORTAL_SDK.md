# ROSGames（CloudArcade）PC 门户对接指南

官方网站：[ROSGames](https://www.rosgames.com/) · 平台内核：[CloudArcade CMS](https://cloudarcade.net/) · [返回 README](../README.md)

本手册说明如何将 `codex-game-factory` 产出的 HTML5 游戏无缝部署到基于 **CloudArcade** 的 **ROSGames** 门户，并实现排行榜分数提交、活跃状态同步、静音/全屏联动与广告位预留。

---

## 一、 游戏打包与上传 CloudArcade 后台

1. 在仓库根目录执行静态打包（自动注入 `VITE_PLATFORM=rosgames` 并通过 AST 与体积审计）：
   ```text
   node scripts/deploy-static.mjs --app <slug> --platform rosgames
   ```
2. 将 `apps/<slug>/dist/` 目录内的**全部文件**（确保 `index.html` 位于压缩包顶层，不要多包一层父文件夹）压缩为 `<slug>.zip`。
3. 登录 CloudArcade 管理后台：
   - 进入 **Manage Games → Add Game → Upload Game (Self-hosted)**；
   - 上传 `<slug>.zip`，设置游戏尺寸为 **`1280` × `720`**（16:9 横屏）；
   - 如需开启单局排行榜，勾选对应游戏的排行榜/计分配置并保存发布。

> **为什么不在游戏 `index.html` 硬编码 `<script src="/js/api.js">`？**
> 硬编码根路径脚本会违反工厂“全相对路径”红线，且在本地开发、子目录托管和独立测试时引发 404 错误。`@factory/game-core` 内置的 `PortalPlatformAdapter` 已实现**同源父窗口自动探测 + `postMessage` 双通道桥接**，无需修改 `index.html` 即可兼容 CloudArcade。

---

## 二、 双通道自动对接机制

游戏内统一调用 `PortalPlatformAdapter`（实现 `IPlatformAdapter`）：

1. **通道 A：同源直连 CloudArcade `ca_api`（零配置即用）**
   - 当游戏上传至 `rosgames.com/games/<slug>/` 并嵌入同源播放页时，适配器会自动检测 `window.ca_api` 或 `window.parent.ca_api`：
     - 结算调用 `platform.submitScore(score)` → 自动执行 `ca_api.submit_score(score)` 写入 CloudArcade `scores` 数据表；
     - 广告调用 `platform.showRewardedAd()` / `showInterstitial()` → 自动触发 `ca_api.show_ad('ima')` / `ca_api.show_ad()`（配合 CloudArcade **Ads Manager** 插件生效）。
2. **通道 B：标准 `window.postMessage` 两段式门户协议（支持 Cloudflare R2 多站分发与 Google 合规广告）**
   - 当你把游戏静态资源统一托管在 Cloudflare R2 / CDN 分发给 `rosgames.com` 及旗下多个分站时，**游戏包内部零 Google AdSense / AdX 账号代码**；
   - 门户父页面只需引入仓库内置的零依赖桥接脚本 `packages/game-core/portal/portal-bridge.js`，即可实现两段式广告握手（`ad_request` → `ad_started` → `ad_result`）：
     - **`500ms` 极速握手探测**：若游戏运行在本地调试环境或未挂载桥接脚本的测试框中，`500ms` 自动回退到 Mock 模式不卡死；
     - **`65s` 真实视频广告等待与临时静音保护**：一旦父页面通过 `ad_started` 确认接管广告，游戏自动临时静音（不污染玩家本地持久化的音频开关）并等待 15～30 秒的 Google 激励视频或插屏播放结束，收到 `ad_result` 后再恢复音频、归还焦点并结算奖励。

---

## 三、 门户播放页一键接入 `portal-bridge.js`（支持多站不同 AdSense / AdX 账号）

将 `packages/game-core/portal/portal-bridge.js` 上传至你的门户主题目录（例如 `content/themes/<your-theme>/js/portal-bridge.js`）或公共 CDN，并在 `game.php` 播放页底部引入：

### 方式 1：接入 Google 官方 H5 Games Ads（AdSense / AdX Ad Placement API，最推荐）

每个门户网站在自己的顶层 HTML `<head>` 中加载**该网站自己已过审**的 `ca-pub-xxxx` 脚本并声明 `window.adBreak`，`portal-bridge.js` 会自动探测并接管插屏与激励视频：

```html
<!-- 1. 放在各门户站自己的 <head> 中（不同网站填各自的 ca-pub-XXXX，游戏包完全共用无需重编） -->
<script async
  data-ad-frequency-hint="90s"
  src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-XXXXXXXXXXXXXXXX"
  crossorigin="anonymous">
</script>
<script>
  window.adsbygoogle = window.adsbygoogle || [];
  window.adBreak = window.adConfig = function (o) { adsbygoogle.push(o); };
  window.adConfig({ preloadAdBreaks: 'on', sound: 'on' });
</script>

<!-- 2. 放在播放页 </body> 前：自动修补 iframe 全屏/音频权限、对接 adBreak / CloudArcade ca_api / GA4 -->
<script>
  window.ROS_PORTAL_CONFIG = {
    // 可选：Google 无广告填充时是否免费放行激励奖励（正式商业变现建议保持 false）
    rewardOnNoFill: false,
    // 可选：尚未挂载任何广告 SDK 的新站试运营阶段是否默认发放奖励
    rewardWhenNoSdk: true
  };
</script>
<script src="/content/themes/default/js/portal-bridge.js"></script>
```

### 方式 2：对接自建 Google IMA HTML5 视频遮罩层或第三方 AdX 播放器

如果你的某个分站使用自定义 IMA Vast Tag 或 Prebid 视频播放器，只需在 `ROS_PORTAL_CONFIG.adProvider` 中注入异步钩子，`portal-bridge.js` 会自动完成 `ad_started` 静音握手、并发防重与焦点归还：

```html
<script>
  window.ROS_PORTAL_CONFIG = {
    adProvider: {
      async showRewarded(placement) {
        // 调用父网页自己的 IMA 遮罩播放器，返回 { rewarded: true/false }
        const completed = await window.myPortalImaPlayer.playRewardedVideo(placement);
        return { rewarded: Boolean(completed) };
      },
      async showInterstitial(placement) {
        await window.myPortalImaPlayer.playInterstitial(placement);
        return true;
      }
    }
  };
</script>
<script src="/content/themes/default/js/portal-bridge.js"></script>
```

### 外层工具栏主动控制 API

`portal-bridge.js` 加载后会自动在 `window.rosPortalControl` 上暴露控制句柄，供播放框下方的网站工具栏按钮直接调用：

```js
window.rosPortalControl.setMuted(true); // 静音/恢复游戏内总音量
window.rosPortalControl.pause();        // 暂停游戏
window.rosPortalControl.resume();       // 恢复游戏并自动将键盘焦点归还给画布
```

---

## 四、 PC 门户播放框推荐 HTML 属性与适配说明

游戏内置 **「100% 视口全出血背景 + `1280×720` 安全区等比缩放」** 商业适配机制：无论外层门户将 `<iframe>` 设为 `1280×720`、响应式百分比宽高（如 `width: 100%; aspect-ratio: 16/9`），还是玩家点击全屏进入 `1920×1080` / `2560×1440` / `21:9` 超宽屏，背景都会 100% 铺满无黑边，核心画布与 DOM UI 始终在 `1280×720` 安全区内等比居中。

为保证一键全屏（`F` 键或全屏按钮）、自动音频恢复与焦点不丢失，建议主题中的 `<iframe>` 包含以下属性：

```html
<iframe
  id="game-area"
  src="<?php echo $game->url; ?>"
  width="1280"
  height="720"
  allow="autoplay; fullscreen; gamepad; clipboard-write"
  allowfullscreen
  scrolling="no"
  frameborder="0">
</iframe>
```
