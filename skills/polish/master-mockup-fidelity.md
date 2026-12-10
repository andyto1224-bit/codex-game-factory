# 母图 1:1 像素级还原、零返工定寸与叠图验收规范

当项目采用「Phase A 整页 UI 设计母图 → Phase B 透明素材切片 → 代码组装还原」工作流时，必须严格遵守以下七条硬规则，彻底杜绝**「漏素材多次补单、AI 原图尺寸不对、拉伸变形、假透明白底、线框降级、坐标漂移」**：

1. **母图定稿后再做「逐页三分类清点」，锁死 `assets.manifest.json` 唯一账本（杜绝漏图返工）**
   - **严禁在 Phase A 母图定稿前封死切片表**（防止母图新画出的彩色 Dock 图标、丝带花环、面板角花、地图底图漏列导致多轮补单）。
   - 母图确认后，必须逐张扫描 `P1..Pn` 上每一个视觉零件，100% 归入以下三类且零遗漏：
     1. `CSS Design Tokens`（规则圆角底板、胶囊按钮、拨动开关、动态文本）；
     2. `src/ui/icons.ts`（**仅限纯单色**几何线性工具小图标）；
     3. `assets.manifest.json`（**一切双色以上彩色图标、礼盒/奖杯/商城图标、标题丝带花环、面板角花、海图底图、完整主视觉、玩法棋子/晶块、能量槽底座**；左右对称花环/角花只登记左半张，右半张由 CSS `transform: scaleX(-1)` 镜像复用）。
   - 每项在 `assets.manifest.json` 中显式写明目标物理尺寸（`textureScale: 2` 或精确 `sourceWidth` / `sourceHeight`），**以此 JSON 作为 Phase B 唯一机器账本**，严禁只靠 Markdown 表格人肉对账。

2. **高质感组件强制出贴图，严禁降级为简陋代码几何线框**
   - 凡含玻璃折射、果冻双层高光、圆润倒角、金属/宝石光泽或放射光晕的组件（首页完整主视觉徽章组合、玩法棋子/晶块贴图、技能/能量仪表空槽底座+高亮填充层、标题缎带头、模式卡插画），**必须输出带 Alpha 透明通道的 `.webp` 贴图**，严禁用单薄 Pixi `Graphics` 线框或直角平涂多边形凑数。
   - 静态插画与复杂装饰件优先从定稿 Phase A 母图同源抠切或图生图去字（Inpaint remove text）导出，禁止脱离母图纯靠文字盲抽导致色温与画风漂移。

3. **`P0` 空镜底图四角 HUD 净空锁定与全页面同底合成**
   - `P0` 空镜全出血背景（`2560×1440`）顶部左右角及四周 HUD 锚点区域必须留出干净、低对比度的净空区（严禁在 `P0` 四角额外长出遮挡顶栏按钮的高饱和花藤/杂物）；`P1..Pn` 母图必须直接以定稿 `P0` 为底合成。

4. **解耦「AI 生图」与「像素定寸」：统一通过 `scripts/fit-asset.mjs` 预乘抗锯齿重采样与色彩去污抠底**
   - AI 生图模型仅负责在标准原生画幅（如 `1024×1024`、`1536×1024`）生成高清主体；**严禁直接把模型原图改名落盘**，**严禁非等比硬拉变形**，也**严禁使用单步双线性或硬阈值抠底（会导致严重阶梯锯齿与白毛边）**。
   - 所有原图落盘统一调用 `node scripts/fit-asset.mjs --app <slug> --id <assetId> --in <原图> [--remove-bg corner]`：自动执行 **2px 连续 Smoothstep 软遮罩抠底 + 边缘背景色彩去污（剥离白边且保护描边内白色高光）+ 预乘 Alpha 面积积分降采样 + 内部轻度微锐化**，四周预留 `8%` 透明安全边输出精确像素 `.webp`。
   - **全分辨率（1280/1680/2560/4K）清晰度硬底线**：非像素风位图的物理像素必须达到 **`>= @2x` 逻辑宽高**（即对齐 `2560×1440` 母版；高精细麻将牌面/小徽章推荐 `@2.5x~@3x`），严禁出现 `1.25x` 欠分辨率大图在 2K 屏被放大发糊；`#ui-root` 严禁加 `translate3d` / `will-change: transform`。
   - 同组多皮肤、多状态底座、角色多表情必须使用 `--group <json>` 共享联合包围盒（Union Bounding Box）批量导出，保证叠图逐像素对齐。

5. **母图像素直除（`÷ 2`）坐标表与 CSS 四层立体结构（禁止 AI 目测盲写）**
   - `2560×1440` 母图上的 `(x, y, width, height, border-width, border-radius, font-size)` 必须量取像素框后**严格 `÷ 2`** 写入 `1280×720` 安全区，色值直接从母图像素吸色，圆形工具钮内线性图标统一占圆钮直径 **`52%–56%`**。
   - 规则面板与胶囊按钮写满四层立体 CSS（粗外描边 + `inset` 亮内圈与顶高光 + `0 Npx 0` 实心深色唇边 + 外投影）；大标题与主按钮字配置 `paint-order: stroke fill; -webkit-text-stroke` 双层硬描边。

6. **Phase B / Stage 3c 强制执行 `scripts/verify-assets.mjs` 二进制硬体检（不过关禁止交单）**
   - 素材落盘后必须立即执行 `node scripts/verify-assets.mjs --app <slug>`（白盒阶段用 `--mode whitebox`）：一次性拦截**漏文件、未登记孤儿文件、未替换白盒占位图、物理像素宽高哪怕 1px 偏差、缺少真 Alpha 通道、四角假透明白底/棋盘格、主体过大被画布边缘一刀切裁边、单图/总包体积超标**。
   - 只要退出码非 0，Agent 必须在当前会话内当场补生成或用 `fit-asset.mjs` 重切至 `violations: []` 才准停机交付。

7. **Stage 3c / Stage 4 强制执行 `scripts/compare-mockup.mjs` 洋葱皮叠图门禁**
   - 组装完成后对核心页面运行 `node scripts/compare-mockup.mjs --app <slug> --mockup <母图> --actual <实机截图>`，读取输出的 `*-compare.png`（母图｜50% 洋葱皮｜差异热力图）与 `worstRegions` 九宫格定位，循环校准直至静态版式轮廓重合。

8. **UI 设计文档自包含执行铁律（指令必须写进项目的 `02_ART_UI_SPEC.md` / `02A_CODEX_UI_DESIGN.md`）**
   - 凡在 Stage 1 生成项目的 `_artifacts/02_ART_UI_SPEC.md` 或独立交给 Codex 执行的 `_artifacts/02A_CODEX_UI_DESIGN.md` 时，**必须在文档内原样嵌入 `pipeline/01-03_design_spec.md` 中的「Codex 出图、自动定寸与 1:1 还原强制执行指令」章节（将 `<slug>` 替换为实际项目名）**。
   - 确保即便把该 UI 设计文档单独发给 Codex 独立执行（不额外阅读其他文件），文档自身也明确强制 Codex 调用 `fit-asset.mjs`、`verify-assets.mjs` 与 `compare-mockup.mjs` 三道终端命令，未清零 `violations` 严禁结束任务。
