/**
 * ROSGames / CloudArcade 通用门户宿主桥接脚本 (portal-bridge.js)
 *
 * 作用：
 * 1. 部署在门户网站父页面（如 rosgames.com 或旗下分站的 game.php 播放页），游戏本体零广告账号硬编码；
 * 2. 自动为跨域/同源游戏 <iframe> 补齐 autoplay / fullscreen / gamepad 权限并管理键盘焦点归还；
 * 3. 实现两段式合规广告握手（ad_request -> ad_started -> ad_result）与 AdBlock 死队列守卫（防止 uBlock 拦截导致卡死或白嫖奖励）；
 * 4. 内置移动端锁横屏与 iPhone Safari 网页级伪全屏（Pseudo-Fullscreen + 退出悬浮钮）及 about:blank WebGL 显存卸载；
 * 5. 自动桥接排行榜分数（`ca_api.submit_score`）、加载进度、活跃游玩状态与 GA4 (`gtag`) 统计。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    var api = factory();
    root.RosPortalBridge = api;
    root.initRosPortalBridge = api.initRosPortalBridge;
    api.autoBoot(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  var DEFAULT_SELECTOR = '#game-area, iframe.game-iframe, iframe[data-ros-game]';
  var REQUIRED_PERMISSIONS = ['autoplay', 'fullscreen', 'gamepad', 'clipboard-write'];

  function patchIframePermissions(iframe) {
    if (!iframe || typeof iframe.getAttribute !== 'function' || typeof iframe.setAttribute !== 'function') return;
    var rawAllow = iframe.getAttribute('allow') || '';
    var existing = rawAllow
      .split(';')
      .map(function (item) { return item.trim(); })
      .filter(Boolean);
    var lowerSet = existing.map(function (item) { return item.split(/\s+/)[0].toLowerCase(); });
    var changed = false;
    for (var i = 0; i < REQUIRED_PERMISSIONS.length; i += 1) {
      var perm = REQUIRED_PERMISSIONS[i];
      if (lowerSet.indexOf(perm) === -1) {
        existing.push(perm);
        changed = true;
      }
    }
    if (changed) {
      iframe.setAttribute('allow', existing.join('; '));
    }
    if (!iframe.hasAttribute || !iframe.hasAttribute('allowfullscreen')) {
      iframe.setAttribute('allowfullscreen', '');
    }
  }

  function focusIframe(iframe) {
    if (!iframe) return;
    try {
      if (typeof iframe.focus === 'function') {
        iframe.focus({ preventScroll: true });
      }
    } catch (_err) {
      try { iframe.focus(); } catch (_ignore) { /* noop */ }
    }
    try {
      if (iframe.contentWindow && typeof iframe.contentWindow.focus === 'function') {
        iframe.contentWindow.focus();
      }
    } catch (_crossOriginErr) {
      /* 跨域受限时外层 iframe.focus() 已足够激活子窗口按键流 */
    }
  }

  function tryLockLandscape(win) {
    try {
      if (win && win.screen && win.screen.orientation && typeof win.screen.orientation.lock === 'function') {
        Promise.resolve(win.screen.orientation.lock('landscape')).catch(function () { /* ignore */ });
      }
    } catch (_e) { /* ignore */ }
  }

  function tryUnlockOrientation(win) {
    try {
      if (win && win.screen && win.screen.orientation && typeof win.screen.orientation.unlock === 'function') {
        win.screen.orientation.unlock();
      }
    } catch (_e) { /* ignore */ }
  }

  function initRosPortalBridge(userOptions) {
    var options = userOptions || {};
    var win = options.window || (typeof window !== 'undefined' ? window : null);
    if (!win) return null;
    var doc = options.document || win.document;

    var iframe = options.iframe || (doc && typeof doc.querySelector === 'function'
      ? doc.querySelector(options.iframeSelector || DEFAULT_SELECTOR)
      : null);
    if (!iframe) return null;

    if (options.patchPermissions !== false) {
      patchIframePermissions(iframe);
    }

    var targetOrigin = options.targetOrigin || '*';
    var allowedOrigins = Array.isArray(options.allowedGameOrigins) ? options.allowedGameOrigins : null;
    var rewardWhenNoSdk = options.rewardWhenNoSdk !== undefined ? Boolean(options.rewardWhenNoSdk) : true;
    var rewardOnNoFill = Boolean(options.rewardOnNoFill);
    var forwardGtag = options.forwardGtag !== false;
    var adBreakTimeoutMs = typeof options.adBreakTimeoutMs === 'number' && options.adBreakTimeoutMs > 0
      ? options.adBreakTimeoutMs
      : 1500;

    var destroyed = false;
    var adInFlight = false;
    var factoryProtocolSeen = false;
    var pseudoFsActive = false;
    var savedIframeCss = '';
    var savedBodyOverflow = '';
    var exitFsButton = null;

    function postToGame(type, payload) {
      if (destroyed || !iframe.contentWindow || typeof iframe.contentWindow.postMessage !== 'function') {
        return false;
      }
      try {
        iframe.contentWindow.postMessage({
          source: 'rosgames-portal',
          type: type,
          payload: payload || {},
        }, targetOrigin);
        return true;
      } catch (_err) {
        return false;
      }
    }

    function enterPseudoFullscreen() {
      if (pseudoFsActive || !iframe.style) return false;
      pseudoFsActive = true;
      savedIframeCss = iframe.style.cssText || '';
      iframe.style.cssText = savedIframeCss + ';position:fixed !important;inset:0 !important;top:0 !important;left:0 !important;width:100vw !important;height:100dvh !important;z-index:2147483646 !important;background:#000 !important;border:0 !important;margin:0 !important;border-radius:0 !important;';
      if (doc && doc.body) {
        if (doc.body.style) {
          savedBodyOverflow = doc.body.style.overflow || '';
          doc.body.style.overflow = 'hidden';
        }
        if (doc.body.dataset) {
          doc.body.dataset.pseudoFullscreen = 'true';
        }
        if (typeof doc.createElement === 'function' && typeof doc.body.appendChild === 'function') {
          exitFsButton = doc.createElement('button');
          exitFsButton.type = 'button';
          exitFsButton.setAttribute('data-ros-exit-fs', 'true');
          exitFsButton.setAttribute('aria-label', 'Exit Fullscreen');
          exitFsButton.textContent = '✕';
          exitFsButton.style.cssText = 'position:fixed;top:12px;left:12px;z-index:2147483647;width:36px;height:36px;border-radius:999px;border:1.5px solid rgba(255,255,255,0.45);background:rgba(15,23,42,0.62);color:#fff;font-size:16px;font-weight:700;cursor:pointer;line-height:1;backdrop-filter:blur(4px);';
          exitFsButton.addEventListener('click', function () {
            exitFullscreen();
          });
          doc.body.appendChild(exitFsButton);
        }
      }
      focusIframe(iframe);
      return true;
    }

    function exitPseudoFullscreen() {
      if (!pseudoFsActive) return false;
      pseudoFsActive = false;
      if (iframe.style) {
        iframe.style.cssText = savedIframeCss;
      }
      if (doc && doc.body) {
        if (doc.body.style) {
          doc.body.style.overflow = savedBodyOverflow;
        }
        if (doc.body.dataset) {
          delete doc.body.dataset.pseudoFullscreen;
        }
      }
      if (exitFsButton && exitFsButton.parentNode) {
        exitFsButton.parentNode.removeChild(exitFsButton);
      }
      exitFsButton = null;
      focusIframe(iframe);
      return false;
    }

    function enterFullscreen() {
      if (pseudoFsActive || (doc && doc.fullscreenElement)) return Promise.resolve(true);
      var host = options.fullscreenContainer || iframe;
      if (host && typeof host.requestFullscreen === 'function') {
        try {
          return Promise.resolve(host.requestFullscreen())
            .then(function () {
              tryLockLandscape(win);
              focusIframe(iframe);
              return true;
            })
            .catch(function () {
              return enterPseudoFullscreen();
            });
        } catch (_err) {
          return Promise.resolve(enterPseudoFullscreen());
        }
      }
      return Promise.resolve(enterPseudoFullscreen());
    }

    function exitFullscreen() {
      tryUnlockOrientation(win);
      if (pseudoFsActive) {
        return Promise.resolve(exitPseudoFullscreen());
      }
      if (doc && doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
        return Promise.resolve(doc.exitFullscreen())
          .then(function () {
            focusIframe(iframe);
            return false;
          })
          .catch(function () { return false; });
      }
      return Promise.resolve(false);
    }

    function toggleFullscreen() {
      if (pseudoFsActive || (doc && doc.fullscreenElement)) {
        return exitFullscreen();
      }
      return enterFullscreen();
    }

    function submitScoreToHost(rawScore) {
      if (typeof rawScore !== 'number' || !Number.isFinite(rawScore) || rawScore < 0) return;
      var score = Math.floor(rawScore);
      if (win.ca_api && typeof win.ca_api.submit_score === 'function') {
        try { win.ca_api.submit_score(score); } catch (_err) { /* ignore host error */ }
      }
      if (typeof options.onScore === 'function') {
        try { options.onScore(score); } catch (_err) { /* ignore callback error */ }
      }
    }

    function handleAdRequest(payload) {
      var kind = payload && payload.kind === 'rewarded' ? 'rewarded' : 'interstitial';
      var placement = (payload && typeof payload.placement === 'string' && payload.placement) || kind;
      var requestId = payload && typeof payload.requestId === 'string' ? payload.requestId : '';

      if (adInFlight) {
        if (requestId) {
          postToGame('ad_result', { requestId: requestId, rewarded: false, shown: false, reason: 'unavailable' });
        }
        return;
      }

      var settled = false;
      var startedNotified = false;
      var watchdogTimer = null;

      function clearWatchdog() {
        if (watchdogTimer !== null) {
          clearTimeout(watchdogTimer);
          watchdogTimer = null;
        }
      }

      function notifyStarted() {
        if (startedNotified || settled) return;
        startedNotified = true;
        adInFlight = true;
        if (requestId) {
          postToGame('ad_started', { requestId: requestId, kind: kind, placement: placement });
        }
        if (typeof options.onAdStart === 'function') {
          try { options.onAdStart({ kind: kind, placement: placement, requestId: requestId }); } catch (_e) { /* noop */ }
        }
      }

      function settleAd(resultPayload) {
        if (settled) return;
        settled = true;
        adInFlight = false;
        clearWatchdog();
        if (requestId) {
          var out = { requestId: requestId };
          if (resultPayload && typeof resultPayload === 'object') {
            if (resultPayload.rewarded !== undefined) out.rewarded = Boolean(resultPayload.rewarded);
            if (resultPayload.shown !== undefined) out.shown = Boolean(resultPayload.shown);
            if (typeof resultPayload.reason === 'string') out.reason = resultPayload.reason;
            if (resultPayload.adBlocked) out.adBlocked = true;
          }
          postToGame('ad_result', out);
        }
        if (typeof options.onAdEnd === 'function') {
          try { options.onAdEnd({ kind: kind, placement: placement, requestId: requestId, result: resultPayload }); } catch (_e) { /* noop */ }
        }
        focusIframe(iframe);
      }

      // 优先级 1：站点自定义广告适配器（如自建 Google IMA HTML5 遮罩层或 AdX / Prebid 播放器）
      var customProvider = options.adProvider;
      if (customProvider && typeof customProvider === 'object') {
        if (kind === 'rewarded' && typeof customProvider.showRewarded === 'function') {
          notifyStarted();
          Promise.resolve()
            .then(function () { return customProvider.showRewarded(placement); })
            .then(function (res) {
              var ok = typeof res === 'boolean' ? res : Boolean(res && res.rewarded);
              var reason = ok ? 'completed' : ((res && res.reason === 'unavailable') ? 'unavailable' : 'cancelled');
              settleAd({ rewarded: ok, reason: reason });
            })
            .catch(function () {
              settleAd({ rewarded: false, reason: 'unavailable' });
            });
          return;
        }
        if (kind === 'interstitial' && typeof customProvider.showInterstitial === 'function') {
          notifyStarted();
          Promise.resolve()
            .then(function () { return customProvider.showInterstitial(placement); })
            .then(function (shown) {
              settleAd({ shown: shown !== false });
            })
            .catch(function () {
              settleAd({ shown: false });
            });
          return;
        }
      }

      // 优先级 2：Google 官方 H5 Games Ads（AdSense / AdX Ad Placement API: window.adBreak）
      if (typeof win.adBreak === 'function') {
        // AdBlock 死队列快速预检：若页面声明了 adsbygoogle 数组但脚本被 uBlock 拦截未能完成 loaded 初始化
        if (Array.isArray(win.adsbygoogle) && win.adsbygoogle.loaded !== true && options.strictAdsenseCheck === true) {
          if (typeof options.onAdBlocked === 'function') {
            try { options.onAdBlocked({ kind: kind, placement: placement, requestId: requestId }); } catch (_e) { /* noop */ }
          }
          settleAd({ rewarded: false, shown: false, reason: 'unavailable', adBlocked: true });
          return;
        }

        // 立即发出 ad_started 阻止游戏端误判为“本地无门户 500ms Mock 白嫖回退”，同时挂载看门狗防死队列卡死
        var googleCallbackInvoked = false;
        notifyStarted();
        watchdogTimer = setTimeout(function () {
          if (!googleCallbackInvoked && !settled) {
            if (typeof options.onAdBlocked === 'function') {
              try { options.onAdBlocked({ kind: kind, placement: placement, requestId: requestId }); } catch (_e) { /* noop */ }
            }
            settleAd({ rewarded: false, shown: false, reason: 'unavailable', adBlocked: true });
          }
        }, adBreakTimeoutMs);

        try {
          if (kind === 'rewarded') {
            var adViewed = false;
            var adDismissed = false;
            win.adBreak({
              type: 'reward',
              name: placement,
              beforeReward: function (showAdFn) {
                googleCallbackInvoked = true;
                clearWatchdog();
                showAdFn();
              },
              beforeAd: function () {
                googleCallbackInvoked = true;
                clearWatchdog();
              },
              adViewed: function () {
                adViewed = true;
              },
              adDismissed: function () {
                adDismissed = true;
              },
              adBreakDone: function (placementInfo) {
                googleCallbackInvoked = true;
                clearWatchdog();
                var status = placementInfo && placementInfo.breakStatus;
                if (adViewed || status === 'viewed') {
                  settleAd({ rewarded: true, reason: 'completed' });
                } else if (adDismissed || status === 'dismissed') {
                  settleAd({ rewarded: false, reason: 'cancelled' });
                } else {
                  settleAd({
                    rewarded: rewardOnNoFill,
                    reason: rewardOnNoFill ? 'completed' : 'unavailable',
                  });
                }
              },
            });
            return;
          }

          var interstitialShown = false;
          win.adBreak({
            type: placement === 'preroll' || placement === 'start' ? 'preroll' : 'next',
            name: placement,
            beforeAd: function () {
              googleCallbackInvoked = true;
              clearWatchdog();
              interstitialShown = true;
            },
            afterAd: function () {
              /* adBreakDone handles unified cleanup */
            },
            adBreakDone: function () {
              googleCallbackInvoked = true;
              clearWatchdog();
              settleAd({ shown: interstitialShown });
            },
          });
          return;
        } catch (_adBreakErr) {
          settleAd({ rewarded: false, shown: false, reason: 'unavailable' });
          return;
        }
      }

      // 优先级 3：CloudArcade 原生 Ads Manager 插件（window.ca_api.show_ad）
      if (win.ca_api && typeof win.ca_api.show_ad === 'function') {
        notifyStarted();
        Promise.resolve()
          .then(function () {
            return kind === 'rewarded' ? win.ca_api.show_ad('ima') : win.ca_api.show_ad();
          })
          .then(function (res) {
            if (kind === 'rewarded') {
              var granted = res === undefined ? true : Boolean(res);
              settleAd({ rewarded: granted, reason: granted ? 'completed' : 'cancelled' });
            } else {
              settleAd({ shown: res !== false });
            }
          })
          .catch(function () {
            settleAd({ rewarded: false, shown: false, reason: 'unavailable' });
          });
        return;
      }

      // 优先级 4：门户尚未挂载任何真实广告 SDK 时的平滑回退
      if (kind === 'rewarded') {
        settleAd({
          rewarded: rewardWhenNoSdk,
          reason: rewardWhenNoSdk ? 'completed' : 'unavailable',
        });
      } else {
        settleAd({ shown: false });
      }
    }

    function onMessage(event) {
      if (destroyed) return;
      if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
      if (allowedOrigins && allowedOrigins.indexOf(event.origin) === -1) return;

      var msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.source !== 'rosgames-game') {
        if (!factoryProtocolSeen && msg.type === 'score' && typeof msg.score === 'number') {
          submitScoreToHost(msg.score);
        }
        return;
      }

      factoryProtocolSeen = true;
      var type = msg.type;
      var payload = msg.payload || {};

      switch (type) {
        case 'boot':
          if (doc && doc.body && doc.body.dataset) {
            doc.body.dataset.gamePlatform = String(payload.platform || 'rosgames');
          }
          break;

        case 'loading_progress':
          if (typeof options.onLoadingProgress === 'function' && typeof payload.progress === 'number') {
            try { options.onLoadingProgress(payload.progress); } catch (_e) { /* noop */ }
          }
          break;

        case 'ready':
          if (doc && doc.body && doc.body.dataset) {
            doc.body.dataset.gameReady = 'true';
          }
          if (typeof options.onReady === 'function') {
            try { options.onReady(); } catch (_e) { /* noop */ }
          }
          focusIframe(iframe);
          break;

        case 'gameplay_start':
          if (doc && doc.body && doc.body.dataset) {
            doc.body.dataset.gameplayActive = 'true';
          }
          if (typeof options.onGameplayChange === 'function') {
            try { options.onGameplayChange(true); } catch (_e) { /* noop */ }
          }
          break;

        case 'gameplay_stop':
          if (doc && doc.body && doc.body.dataset) {
            doc.body.dataset.gameplayActive = 'false';
          }
          if (typeof options.onGameplayChange === 'function') {
            try { options.onGameplayChange(false); } catch (_e) { /* noop */ }
          }
          break;

        case 'submit_score':
          submitScoreToHost(payload.score);
          break;

        case 'ad_request':
          handleAdRequest(payload);
          break;

        case 'fullscreen_request':
          if (payload.mode === 'enter') void enterFullscreen();
          else if (payload.mode === 'exit') void exitFullscreen();
          else void toggleFullscreen();
          break;

        case 'track':
          if (forwardGtag && typeof win.gtag === 'function' && typeof payload.event === 'string') {
            try { win.gtag('event', payload.event, payload.data || {}); } catch (_e) { /* noop */ }
          }
          if (typeof options.onTrack === 'function' && typeof payload.event === 'string') {
            try { options.onTrack(payload.event, payload.data || {}); } catch (_e) { /* noop */ }
          }
          break;
      }
    }

    win.addEventListener('message', onMessage);

    var control = {
      iframe: iframe,
      get isPseudoFullscreen() {
        return pseudoFsActive;
      },
      setMuted: function (muted) {
        return postToGame('mute', { muted: Boolean(muted) });
      },
      pause: function () {
        return postToGame('pause', {});
      },
      resume: function () {
        var ok = postToGame('resume', {});
        focusIframe(iframe);
        return ok;
      },
      focus: function () {
        focusIframe(iframe);
      },
      enterFullscreen: enterFullscreen,
      exitFullscreen: exitFullscreen,
      toggleFullscreen: toggleFullscreen,
      /**
       * 安全卸载当前游戏并立即触发 iOS Safari / 移动端 WebGL 显存与音频句柄回收。
       */
      unloadGame: function () {
        if (pseudoFsActive) exitPseudoFullscreen();
        try {
          iframe.src = 'about:blank';
        } catch (_e) { /* noop */ }
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        adInFlight = false;
        if (pseudoFsActive) exitPseudoFullscreen();
        win.removeEventListener('message', onMessage);
        if (win.rosPortalControl === control) {
          delete win.rosPortalControl;
        }
      },
    };

    win.rosPortalControl = control;
    return control;
  }

  function autoBoot(root) {
    if (!root || !root.document) return;
    var cfg = root.ROS_PORTAL_CONFIG || {};
    if (cfg.autoInit === false) return;
    var start = function () {
      if (!root.rosPortalControl) {
        initRosPortalBridge(root.ROS_PORTAL_CONFIG || {});
      }
    };
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
  }

  return {
    initRosPortalBridge: initRosPortalBridge,
    patchIframePermissions: patchIframePermissions,
    autoBoot: autoBoot,
  };
});
