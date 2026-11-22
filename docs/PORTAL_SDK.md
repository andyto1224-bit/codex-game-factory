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
2. **通道 B：标准 `window.postMessage` 门户协议（支持跨域 CDN 与增强 UI 联动）**
   - 即使将来你把游戏静态资源托管到独立 CDN 子域名（如 `cdn.rosgames.com`），游戏依然会向父窗口发送标准消息，由下方的主站 `<script>` 统一接收处理。

---

## 三、 CloudArcade 主题播放页 `<iframe>` 接收代码示例

在你的 CloudArcade 当前激活主题目录（例如 `content/themes/<your-theme>/game.php`）中，游戏通常渲染在 `<iframe id="game-area">` 内。在页面底部加入以下轻量桥接脚本，即可打通全套门户能力：

```html
<script>
(function () {
  // CloudArcade 默认游戏 iframe 选择器（按需匹配你主题的实际 id）
  const iframe = document.getElementById('game-area') || document.querySelector('iframe.game-iframe');
  if (!iframe) return;

  // 1. 向游戏下发控制指令的辅助函数（可供网站播放框下方的自定义工具栏按钮调用）
  window.rosPortalControl = {
    setMuted(muted) {
      iframe.contentWindow?.postMessage({ source: 'rosgames-portal', type: 'mute', payload: { muted: Boolean(muted) } }, '*');
    },
    pause() {
      iframe.contentWindow?.postMessage({ source: 'rosgames-portal', type: 'pause' }, '*');
    },
    resume() {
      iframe.contentWindow?.postMessage({ source: 'rosgames-portal', type: 'resume' }, '*');
      iframe.focus();
    }
  };

  // 2. 接收来自游戏内 PortalPlatformAdapter 的标准消息
  window.addEventListener('message', function (event) {
    if (event.source !== iframe.contentWindow) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;

    // 兼容通用精简分数消息与工厂标准协议
    if (msg.source !== 'rosgames-game') return;

    const { type, payload } = msg;
    switch (type) {
      case 'loading_progress':
        // 可选：同步外层加载进度条 (0..1)
        break;

      case 'ready':
        // 游戏全部核心资源预加载完毕并进入可交互 Start 首页，可隐藏外层遮罩并自动聚焦画布
        iframe.focus();
        break;

      case 'gameplay_start':
        // 玩家正在实时操作（对齐 Poki gameplayStart，可用于统计有效游玩时长）
        document.body.dataset.gameplayActive = 'true';
        break;

      case 'gameplay_stop':
        // 玩家处于菜单/暂停/结算页
        document.body.dataset.gameplayActive = 'false';
        break;

      case 'submit_score':
        // 跨域托管或父页面挂载了 CloudArcade ca_api 时，代为提交排行榜分数
        if (window.ca_api && typeof window.ca_api.submit_score === 'function' && typeof payload?.score === 'number') {
          window.ca_api.submit_score(payload.score);
        }
        break;

      case 'ad_request':
        // 试玩阶段若未开启真实广告，直接通知游戏发放激励奖励；
        // 未来接入 Google AdSense for Games (IMA) 时，在此等待广告播放完毕后再回调 rewarded: true/false
        if (payload?.kind === 'rewarded' && payload?.requestId) {
          iframe.contentWindow?.postMessage({
            source: 'rosgames-portal',
            type: 'ad_result',
            payload: { requestId: payload.requestId, rewarded: true }
          }, '*');
        }
        break;

      case 'track':
        // 可转发至 Google Analytics (gtag) 或自建统计
        if (typeof window.gtag === 'function' && payload?.event) {
          window.gtag('event', payload.event, payload.data || {});
        }
        break;
    }
  });
})();
</script>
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
