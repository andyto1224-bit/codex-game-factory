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
商业合规与商标前置排查（必做！核对 docs/COMPLIANCE_DEV_STANDARD.md §1 商标黑名单，记录 Google/Poki/CrazyGames/商标库检索词与结论，确认零禁用词、零 COPPA 儿童定向诱导词）：
一句话玩法 / 输入 / 胜利 / 失败：
核心循环（3–5 分钟）：
前 5 秒无字引导（触发、手势、反馈、退出条件）：
难度函数 / 正负反馈 / 防死局：
广告位规划与无广告降级路径（所有激励/插屏入口清单，以及 ADS_ENABLED=false 纯无广告模式下的金币/免费替代通关闭环，严禁因关广告卡关）：
数值验收（目标胜率、局长、种子集合）：
待确认项 / HUMAN GATE 1 确认记录：
```
输出 `_artifacts/02_ART_UI_SPEC.md` 模板（若另拆分独立 `02A_CODEX_UI_DESIGN.md` 任务书交给 Codex 单独执行，**必须同样原样嵌入下方「Codex 出图与 1:1 还原强制执行指令」章节**，并将 `<slug>` 替换为当前项目名）：
```md
# ART / UI SPEC
明亮 Design Tokens（背景、面板、四层立体边框/内圈/唇边/高光、主色、强调、圆体字双层硬描边参数）：
视口适配标准（100% 视口全出血背景 cover 零黑边 + 1280×720 安全区 Canvas/DOM 同步等比缩放；P0 底图锁定四角 HUD 净空区）：
Loading（0%→100% 真实预加载进度与失败重试）/ Start（含最高纪录、主标题视觉与设置入口的开始首页）/ Settings（BGM 与 SFX 独立开关持久化、全屏切换、快捷键提示弹窗）/ HUD / Pause（BGM 与 SFX 开关 + 继续游戏 / 重新开始 / 返回首页三出口弹窗）/ Revive / GameOver（结算 + 再来一局 / 返回首页）界面布局与 2560×1440 ÷ 2 精确像素坐标表：
HUD 信息（最多三组）/ 无字 FTUE：
PC 门户 UI 尺寸预算表（必须逐项填写并与 skills/polish/game-ui-ux.md 预算对齐：四角工具按钮直径 44–52px、资源胶囊高 40–48px、主 CTA 高 60–72px、次级按钮高 52–64px、正文 16–20px、按钮文字 18–24px、Logo 高 ≤ 140px，母图像素 ×2；超标须写理由；hudMaxScale 取值，默认 1.15）：
美术与字体商用授权账本（必做！记录主视觉/切片来源［自绘 / AI 人工定稿 / CC0 / Kenney 等］、网页嵌入字体名称与许可证［OFL/Apache 等］，以及 T1 512×512 / T2 512×384 门户双封面无禁用商标核验结论）：
UI 分层出图清单（Phase A 母图定稿后逐页扫描全部视觉零件做三分类清点［CSS 四层立体容器 / icons.ts 纯单色线性 SVG / assets.manifest.json 彩色透明 WebP］，严禁提前拍板漏列彩色图标/花环角花/地图底图，高质感棋子/能量槽底座/完整主视觉严禁降级为代码线框；每项列出 id、相对 .webp 路径、逻辑 width/height、textureScale 或 sourceWidth/sourceHeight 物理像素、bleed、allowEdgeBleed、scaleMode、anchor、用途）：
音效 / 动效 / reduced-motion：

## Codex 出图、自动定寸与 1:1 还原强制执行指令（Codex 必读并严格按序执行）
1. **严禁提前封死切片表，且母图必须按 PC 尺寸预算绘制**：每条 Phase A 生图 prompt 必须写明控件像素（2560×1440 画布上：四角圆形工具按钮直径 88–104px、资源胶囊高 80–96px、主 CTA 按钮高 120–144px、次级按钮高 104–128px、按钮文字 36–48px，禁止手游大拇指比例）。先产出 `2560×1440` `P0` 空镜底图（四角留净空）并以同一 `P0` 合成各页母图；交付母图前逐页量取上述控件像素，超标即重生成。待人工确认 Phase A 母图后，逐页清点全部彩色图标、花环角花、主视觉、棋子与底座一次性写入 `apps/<slug>/assets.manifest.json`（必填 `textureScale` 或 `sourceWidth`/`sourceHeight`），以此 JSON 为唯一施工账本。
2. **生图与像素定寸强制解耦（禁止把 1024×1024 模型原图直接改名交差或非等比硬拉）**：AI 原图暂存 `apps/<slug>/visual/raw/` 后，必须在仓库根目录调用工厂定寸脚本输出精确像素 `.webp`：
   - 单张自动泛洪抠底（保闭合描边内白色高光）+ 等比居中留 8% 透明安全边：
     `node scripts/fit-asset.mjs --app <slug> --id <assetId> --in visual/raw/<rawFile> --remove-bg corner`
   - 同组多皮肤 / 多状态底座 / 角色多表情（共享联合包围盒，保证叠图 100% 逐像素对位）：
     `node scripts/fit-asset.mjs --app <slug> --group visual/raw/<group>.json`
3. **素材交付二进制硬门禁（未跑通禁止停止任务交单）**：全部素材写入 `public/assets/` 后，必须在仓库根目录执行：
   `node scripts/verify-assets.mjs --app <slug>`
   必须确保输出 `"violations": []` 且退出码为 `0`（零缺文件、零未登记孤儿文件、零白盒占位残留、物理像素 1px 不差、真 RGBA Alpha 透明无白底/假棋盘格、无贴边裁切）。若有任一违规，必须在当前会话内当场补图或用 `fit-asset.mjs` 重切直至清零。
4. **代码组装后母图 1:1 洋葱皮叠图门禁**：按 `2560×1440` 母图像素框 `÷ 2` 组装界面并跑出 `1280×720` Playwright 截图后，必须在仓库根目录执行：
   `node scripts/compare-mockup.mjs --app <slug> --mockup <母图路径> --actual <实机截图路径>`（或 `--pairs visual/mockup-pairs.json`）
   直接读取生成的 `_artifacts/_screenshots/mockup-diff/*-compare.png`（母图｜50% 洋葱皮｜差异热力图）与 `worstRegions` 九宫格报告，将错位坐标、缩水字号或降级线框校准至与母图版式轮廓重合后方可结项。
5. **多尺寸观感验收**：E2E 必须产出 `960×540`（门户内嵌）、`1536×864`（笔记本全屏）、`2560×1440`（2K 全屏）三档 HUD 截图；CSS 盒子尺寸须扣除切片透明安全边（容器尺寸 = 实体尺寸 ÷ (1 − 2 × padding)），四角 HUD 放在 `.hud > .metric / .hud-tools` 下以继承 `--hud-scale` 封顶，2K 全屏下 48px 工具按钮屏幕高度必须 < 60px。
```
**[HUMAN GATE 1] STOP 等待人工确认**，不建玩法、不跨到 Stage 2。

## 商业合规前置（命名与商标）
立项命名前必读 [COMPLIANCE_DEV_STANDARD.md](../docs/COMPLIANCE_DEV_STANDARD.md) §1：游戏名、slug、Logo、各语言文案、主视觉与缩略图上的文字一律不得出现注册商标（Tetris / 俄罗斯方块 / Pac-Man / Candy Crush 等），经典玩法用通用词描述。在 `01_GDD.md` 增加“商标排查”小节，写明搜索过的名称与结论；在 `02_ART_UI_SPEC.md` 注明素材与字体的来源和授权。
