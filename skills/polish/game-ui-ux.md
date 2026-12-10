# 明亮休闲游戏 UI / UX

- 商业标准视口架构（**100% 视口全出血背景 + `1280×720` 安全区等比缩放**）：`#game-shell` 与 `#game-canvas` 铺满 `100dvw × 100dvh`，背景图（推荐 `2560×1440` 无边框全出血底图，清单标记 `"bleed": true`）按 `cover` 铺满全视口，不将重要目标放在边缘裁切区；严禁把外层容器锁死为带留白的固定小框。
- DOM `#ui-root` 叠在 Canvas `#game-canvas` 上，固定为 `1280×720` 逻辑尺寸并通过 `left: var(--stage-x); top: var(--stage-y); transform: scale(var(--stage-scale))`（`transform-origin: 0 0`，坐标按物理设备像素取整）与 Canvas `world` 安全区像素级重合等比缩放，避免 21:9 超宽屏下左右 HUD 扯散到屏幕边缘；**严禁在 `#ui-root` 上使用 `translate3d`、`translateZ` 或 `will-change: transform`**（会触发浏览器冻结 1x 位图合成缓存，导致 1680/2560 高分屏下文字与 `@2x` 图片被拉伸发糊，由 `audit-perf.mjs` 静态拦截）；根节点 `pointer-events: none`，按钮/面板局部 `pointer-events: auto`，需要全视口半透明遮罩的弹窗可用 `box-shadow: 0 0 0 100vmax` 外扩覆盖全出血区。
- 明亮 tokens 基线：背景 `#edf7ff`、面板 `#ffffff`、主色 `#4285f4`、强调 `#ffcc4d`、正文 `#203552`、次级 `#60748b`、圆角 20px；通过 CSS 变量管理，正文对比度需可读。
- 3D 按钮用底部 5px 阴影，具备清晰的 PC 鼠标 `:hover` 高亮反馈，按下位移并缩短阴影；触控目标至少 44px，键盘焦点清晰，提供标准 PC 快捷键（如 `Space`/`Enter` 确认、`Esc`/`P` 暂停、`R` 重开、`M` 静音、`F` 全屏），GSAP 动画尊重 `prefers-reduced-motion`。
- 数字统一 `font-variant-numeric: tabular-nums`。顶栏 HUD 最多三组信息（如核心分数 + 右上静音/全屏/暂停工具组），避免密集图标；svg 图标集中封装并有 accessible label。
- 标准界面与弹窗闭环：`Loading（首屏 0ms 挂载真实资源预加载进度条 0%→100% + 失败重试按钮，杜绝白屏）` → `Start（商业开始首页：主视觉标题、最高纪录/目标展示、右上静音/设置/全屏工具组与醒目 3D 开始主按钮，点击同步解锁 WebAudio）` + `Settings（独立设置弹窗：含通过 StorageManager 持久化的 BGM 音乐开关、SFX 音效开关、全屏切换与 PC 快捷键速查，支持 Esc 关闭）` → `HUD` → `Pause（商业三出口暂停弹窗：内置 BGM/SFX 快捷开关 + 继续游戏 / 重新开始 / 返回首页三按钮，失焦或切后台自动唤起且恢复保留本局）` / `Revive（仅激励广告成功回调才恢复）` → `GameOver（结算分与最高分 + 再来一局主按钮 / 返回首页次按钮）`；屏幕与弹窗切换同步焦点、`aria-checked` 和 ARIA 状态。
- 前 5 秒无字/极简视觉 FTUE：光圈/键帽/鼠标提示动画 → 用户完成一次动作 → 即时正反馈 → 引导永久退出本局。禁止靠大段说明遮挡第一步，兼顾 PC 键鼠与触屏直觉。
- **UI 分层出图、透明 WebP 优先与母图 1:1 还原契约**（完整细则见 `skills/polish/master-mockup-fidelity.md`）：严禁把弹窗或按钮连带动态文字整张切成死图，但**同样严禁把带玻璃折射、多层倒角、金属/果冻高光的美术组件（如玩法晶块/棋子、能量仪表底座、完整主视觉插画、标题缎带头）降级成简陋几何代码线框**。规则圆角面板、3D 胶囊按钮、拨动开关走四层立体 CSS Design Tokens（粗外描边 + `inset` 亮内圈/高光 + 底部实心深色唇边 + 外投影，标题字配 `paint-order: stroke fill` 厚描边）；主标题 `title_logo.webp`、结算徽章、模式卡插画、能量槽底座及所有玩法精灵一律按母图 `2560×1440 ÷ 2` 坐标表与固定不裁边画布框输出 `@2x` Alpha 透明通道 **`.webp`**（全出血底图 `P0` 用 `2560×1440` `.webp` 并锁定四角 HUD 净空区，纯几何工具小图标用内联 `.svg` 且占圆钮直径 `52%–56%`）。清单 `width`/`height` 由 `ManifestLoader` 锁定逻辑宽高并开启 Mipmap（像素风设 `"nearest"`）；组装后须用 `node scripts/compare-mockup.mjs` 做洋葱皮叠图验收。

验收：320px 窄屏、横屏、200% 字体、键盘操作、减弱动画、无障碍命名；全部屏幕与设置/暂停弹窗无 HUD 重叠、裁切或输入穿透误触。
