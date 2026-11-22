# Web 游戏架构

- Vite 强制 `base: './'`；所有资源使用 `assets/...` 相对 URL，禁止 `/assets/...`，嵌套部署与平台 iframe 同样适用。
- 业务分 state（纯 TS）、scene（引擎）、ui（DOM）、platform（适配器）。state 不引用渲染、DOM、浏览器存储、音频或副作用；通过命令改变状态并产出表现事件。
- 统一采用商业 Web 游戏标准适配：**「100% 视口全出血背景 + `1280×720` 安全区等比缩放」**。`#game-shell` 与 `#game-canvas` 100% 铺满视口（`100dvw × 100dvh`），背景层 `cover` 全出血延展（零黑边、零外框裁切）；Canvas `world` 与 DOM `#ui-root` 同步绑定 `1280×720` 安全区的 `--stage-x / --stage-y / --stage-scale` 等比缩放居中（严禁将外层容器锁成固定像素小框，或让 `#ui-root` 直接 `inset: 0` 向超宽屏两侧扯散）。
- GameApp 管理单一画布、DPR（上限 2，且物理渲染长边封顶 `2560px` 防止 2K 全屏叠加高 DPR 飙至 5K 掉帧）、resize、全屏切换、`blur` 失焦与 `visibilitychange`；切后台或窗口失焦立即安全暂停，回来由玩家显式继续，不追赶后台时间。
- 键鼠与触控输入统一由 `InputManager` 处理：使用物理键码 `event.code` 免疫中文输入法干扰，阻断 `Space`/方向键/滚轮导致外层门户网页滚动，屏蔽画布右键菜单，提供 `screenToWorld` 精确坐标换算；所有速率与冷却严格基于 `deltaSeconds` 或固定步长，防止 144Hz/240Hz 高刷屏倍速。
- 场景统一 `enter/update/resize/exit`。enter 只绑定一次；exit 释放事件订阅、Ticker、Tween、粒子、物理体、临时 AudioNode，移除显示对象。共享贴图归资源缓存所有，场景不可错误销毁下一场景复用的纹理。
- 异步加载失败显示可重试状态；切场景串行化，旧 enter 未完成不得泄漏；应用销毁时撤销监听与音频解锁监听。
- 安全区缩放计算扣除移动端刘海/底部手势区 CSS `env(safe-area-inset-*)`；世界坐标与客户端坐标互转统一走 `GameApp.screenToWorld()`。
- 持久化只通过 `StorageManager`；随机只通过可注入 `SeededRNG`；通讯通过泛型 EventBus；禁止复制共享内核。

验收：子路径加载、横竖屏切换、三次场景进出、后台停留 10 秒后状态不突跳、销毁后无持续输入/音频。
