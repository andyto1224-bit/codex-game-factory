# Stage 1 · Step 01–03：策划与视觉契约

输入：用户玩法目标、目标设备/横竖屏、`skills/polish/game-design-theory.md`、`skills/polish/game-ui-ux.md`、`skills/polish/master-mockup-fidelity.md`（随机地图/百关生成加读 `skills/genres/procedural-level-design.md`，复古像素风加读 `skills/genres/pixel-art-assets.md`）。

执行：
1. Step 01 写一句话核心体验，确定 3–5 分钟循环、胜负、首局难度及可测数值。
2. Step 02 按「100% 视口全出血背景 + `1280×720` 安全区等比缩放」定义视口与双层舞台（背景无圆角无边框 `cover` 铺满全视口，Canvas `world` 与 DOM `#ui-root` 共用 `1280×720` 安全区等比居中），列明亮风 tokens、界面与弹窗闭环（`Loading` 0%→100% 真实加载页 + 商业化 `Start` 开始首页与 `Settings` 设置弹窗 + `HUD` / 三出口 `Pause` / `Revive` / `GameOver`）、前 5 秒无字 FTUE 与分层出图资产清单（区分 CSS 可伸缩面板与透明 `.webp` UI 视觉图/精灵）。
3. Step 03 逐项对照下列模板，提出待确认决策，登记 STATUS，停止等待人工批准。

输出 `apps/<slug>/_artifacts/01_GDD.md` 模板：
```md
# GDD
版本 / 日期 / 目标用户 / 平台：
一句话玩法 / 输入 / 胜利 / 失败：
核心循环（3–5 分钟）：
前 5 秒无字引导（触发、手势、反馈、退出条件）：
难度函数 / 正负反馈 / 防死局：
激励视频复活位 / 插屏时机和冷却：
数值验收（目标胜率、局长、种子集合）：
待确认项 / HUMAN GATE 1 确认记录：
```
输出 `_artifacts/02_ART_UI_SPEC.md` 模板：
```md
# ART / UI SPEC
明亮 Design Tokens（背景、面板、主色、强调、文字、圆角、阴影）：
视口适配标准（100% 视口全出血背景 cover 零黑边 + 1280×720 安全区 Canvas/DOM 同步等比缩放）：
Loading（0%→100% 真实预加载进度与失败重试）/ Start（含最高纪录、主标题视觉与设置入口的开始首页）/ Settings（BGM 与 SFX 独立开关持久化、全屏切换、快捷键提示弹窗）/ HUD / Pause（BGM 与 SFX 开关 + 继续游戏 / 重新开始 / 返回首页三出口弹窗）/ Revive / GameOver（结算 + 再来一局 / 返回首页）界面布局：
HUD 信息（最多三组）/ 无字 FTUE：
UI 分层出图清单与母图 1:1 坐标表（若采用 Phase A 母图工作流，须在母图定稿后逐页扫描全部视觉零件做三分类清点［CSS / 纯单色 SVG / 彩色透明 WebP］一次性锁死 assets.manifest.json 账本，显式标注 textureScale 或 sourceWidth/sourceHeight 物理像素，杜绝提前拍板漏列彩色图标/花环角花/底图；按 2560×1440 母图 ÷ 2 精确列出 1280×720 区块 x/y/w/h；P0 背景锁定四角 HUD 净空区）：
替换契约（透明 WebP 优先标准：精灵带 Alpha 透明通道 .webp、底图全出血 .webp；ManifestLoader 锁定逻辑宽高并启用 Mipmap，覆盖 @2x 正式图后零代码改动且 1080p/2K 全屏不失真）：
音效 / 动效 / reduced-motion：
```
**[HUMAN GATE 1] STOP 等待人工确认**，不建玩法、不跨到 Stage 2。
