# 自动化工具与排错手册

官方网站：[ROSGames](https://www.rosgames.com/) · [返回 README](../README.md)

## 调用约定

以下命令均在仓库根运行，维护脚本均为 Node ESM `.mjs`。参数使用 `--key value` 形式；不支持短参数、`--key=value` 或重复参数，未知参数会报错。成功退出码为 0，失败为非零；尚无通用 `--help`，请以本手册为参数参考。

`slug` 为最长 64 位的小写名称，首位是字母或 `_`，其余可含数字、`_`、`-`。路径必须位于工作区的预期子目录；脚本拒绝越界和符号链接路径，避免误写其他目录。

## init-project.mjs · 建项

```text
node scripts/init-project.mjs --name star-demo --template pixi-ts --skills puzzle,roguelike
pnpm install
```

| 参数 | 默认/要求 |
| --- | --- |
| `--name` | 必填，目标为 `apps/<slug>`，包名为 `@factory/<slug>` |
| `--template` | 默认 pixi-ts，目前只有此模板已实现 |
| `--skills` | 可省略；支持 `arcade-action`、`roguelike`、`io-arena`、`tower-defense`、`physics-puzzle`、`puzzle`、`procedural-level-design`、`pixel-art-assets`，以逗号分隔 |

复制时跳过 node_modules、dist、截图/报告工件和旧局部 AGENTS；新局部 AGENTS 指向根规范库。先写暂存目录再迁入；已有目标仅允许为空或仅含 `_artifacts/`，已有工件原地保留。有源文件的项目一律拒绝覆盖。

报“Project already exists”时，使用新 slug，或人工确认目录的真实用途后处理；不要为重试而盲目清空已有游戏。建项后必须再 `pnpm install` 以加入 workspace 链接。

## gen-placeholder-assets.mjs · 生成占位图

```text
node scripts/gen-placeholder-assets.mjs --app star-demo
node scripts/gen-placeholder-assets.mjs --project templates/pixi-ts
```

`--app` 与 `--project` 二选一；`--project` 用于相对仓库路径。`--manifest` 可指定相对项目路径的清单，默认 `assets.manifest.json`。

清单 version 必须为 1；遵循 **透明 WebP 优先标准**，assets 为数组，每项包含唯一 id、`assets/...` 下 `.webp`（默认推荐；亦向下兼容 `.svg`/`.png`）相对路径、1–4096 的整数逻辑 width/height、两项 `[0,1]` 范围的 anchor，可选 `bleed`（布尔值，为 `true` 或 `id` 为 `background` 时生成无圆角无边框的 100% 全出血不透明背景图；否则生成带真实 Alpha=0 透明安全边界、圆角主体与白色高光内环的透明 WebP）、`scaleMode`（`linear`|`nearest`）、`textureScale`（整数 `1`–`4`，用于生成 `@2x` 等倍物理像素占位图，且 `width * textureScale` 严守 WebGL `≤4096px` 上限）、六位十六进制 color 与 label。路径不可含空段、`.`、`..`，不同大小写的相同文件路径视作重复。先校验整份清单，再由纯 Node 零依赖原子创建缺失的 `.webp`/`.svg`/`.png` 占位图，已有正式美术文件永不覆盖。

输出位于项目 `public/assets/`，只创建缺失文件。显示“0 generated”通常是已有占位图或正式美术被正确保留。需要改变尺寸时先人工处理对应旧占位文件；正式替换保持路径、格式、尺寸、锚点与透明边界，重新构建即可。

## fit-asset.mjs · 原图自动抠底、等比居中留边与精确像素定寸

用于解决 AI 生图模型固定画幅（如 `1024×1024`）无法直出任意目标像素、直接缩放变形或贴边裁切的问题：

```text
# 按 assets.manifest.json 中的 id 自动读取目标像素尺寸（sourceWidth/sourceHeight 或 width * textureScale）与输出路径
node scripts/fit-asset.mjs --app star-demo --id orb --in visual/raw/orb_1024.png --remove-bg corner

# 同组多皮肤/多表情共享联合包围盒（Union Bounding Box）批量导出，保证叠图 100% 逐像素对位
node scripts/fit-asset.mjs --app star-demo --group visual/raw/cores-group.json
```

| 参数 | 默认/要求 |
| --- | --- |
| `--app` / `--project` | 二选一，定位目标项目 |
| `--id` | 推荐：直接传 `assets.manifest.json` 中的 `id`，自动推导目标像素宽高、`public/assets/...` 输出路径、`cover`/`contain` 模式及 `scaleMode` |
| `--in` | 单张模式的源图片路径（支持 `.png` / `.webp` / `.jpg` / `.svg`） |
| `--out` / `--width` / `--height` | 未传 `--id` 时必填，显式指定目标输出路径（`.webp` 或 `.png`）与精确像素尺寸 |
| `--remove-bg` | 默认 `none`；可选 `corner`（从画布四边发起 BFS 泛洪抠底 + **2px Smoothstep 抗锯齿软遮罩 + 边缘背景色彩去污**，彻底消除白毛边与阶梯狗牙，且**绝不误删闭合描边内部的白色眼高光**）、`white`、`black` |
| `--padding` | `contain` 模式四周强制预留的透明安全边距比例（`0–0.45`，默认 `0.08` 即四周各留 8% 纯透明边）；缩图内核采用**预乘 Alpha 面积积分（Premultiplied Area Integration）+ 内部微锐化**，将 `1024px` 缩至 `96px` 小图也零欠采样锯齿 |
| `--group` | 批量同组对位配置 JSON（`{ padding?, removeBg?, items: [{ id, in }] }`），对同尺寸画布原图取联合包围盒与同一缩放倍率导出 |

## verify-assets.mjs · 资产防漏、精确像素尺寸与真透明边硬门禁

Codex 在交付素材前必须跑通此命令（退出码非 0 禁止停机交单），一次性消灭缺件与错寸返工：

```text
node scripts/verify-assets.mjs --app star-demo
node scripts/verify-assets.mjs --app star-demo --mode whitebox
```

| 参数 | 默认/要求 |
| --- | --- |
| `--app` / `--project` | 二选一，定位目标项目 |
| `--mode` | 默认 `production`（**强制拦截未替换的白盒占位图**）；白盒阶段传 `whitebox` 允许占位图通过 |
| `--headers-only` | 默认 `false`（执行完整 RGBA 四角透明、防假棋盘格与防贴边裁切像素检查）；传 `true` 仅做纯 Node 二进制文件头极速校验 |
| `--max-total-bytes` | `public/assets/` 资源总字节上限，默认 `8388608`（8 MiB） |

逐项执行 6 道二进制与像素硬核验：
1. **双向防漏检**：`assets.manifest.json` 登记项缺文件报错；`public/assets/` 下存在未登记孤儿文件同样报错（防止文件名拼写错位）；
2. **零占位残留**：`production` 模式下精确识别并拦截未替换的白盒占位图；
3. **像素宽高 1px 不差 + `@2x` 高清底线**：直接解析 RFC 9649 WebP（`VP8X` / `VP8L` / `VP8 `）与 PNG `IHDR` 二进制头，物理像素必须严格等于 `sourceWidth × sourceHeight` 或 `width * textureScale × height * textureScale`，且 `production` 模式下非像素风贴图物理尺寸必须 **`>= @2x` 逻辑宽高**（防止 `1.25x` 欠采样大图在 `1680`/`2560` 高分屏放大发糊；低频柔光图可设 `"allow1x": true` 豁免）；
4. **真 Alpha 透明与假透明底拦截**：非 `bleed` 位图头必须含 Alpha 标志位，且四角像素透明（揪出忘记抠底的白底图与灰白假棋盘格）；
5. **防一刀切裁边与防空图**：非 `bleed`（且未设 `allowEdgeBleed: true`）精灵最外圈 `1px` 四边若超过 25% 不透明则判定为贴边裁切，提示用 `fit-asset.mjs` 重切；可见像素 `<0.4%` 判定为空白废图；
6. **体积与 `≤4096px` 硬件上限校验**。

## audit-perf.mjs · 静态与体积审计

```text
pnpm --filter @factory/star-demo run build
node scripts/audit-perf.mjs --app star-demo --max-js-bytes 1572864 --max-total-bytes 10485760
```

支持 `--app` 或 `--project`。要求已存在 `src/`、`vite.config.ts` 和 `dist/index.html`；两个预算可省略，默认原始 JS 总量 1.5 MiB、全部 dist 文件 10 MiB，单位为字节而非 gzip 大小。

输出 JSON 字段：project、jsBytes、totalBytes、maxJs、maxTotal、files、violations。无违规才成功退出。检查源码中的绝对资源/模块路径（精确匹配资源目录前缀、文件扩展名及 import/fetch/URL/load 上下文，避免误报普通 `'/'` 分隔符）、显式宽泛类型/忽略类型指令、state 本地传递依赖中的浏览器/引擎引用、Vite 相对 base、产物资源 URL 和生产 TestBridge 残留。

报缺少 dist 时先 build；报体积超标时先核对真实资源与依赖，预算调整要有 TECH_ARCH 依据。工具测试里输出的故意违规 fixture 不等于实际模板审计失败。静态扫描无法完整理解任意动态拼接或外部包副作用，仍需代码审查与生产浏览器验证。

## deploy-static.mjs · 本地静态打包

```text
node scripts/deploy-static.mjs --app star-demo --platform web
```

`--app` 必填；`--platform` 默认 `rosgames`，可选 `rosgames`/`cloudarcade`/`mock`/`web`/`gd`/`gm`/`poki`。脚本注入 `NODE_ENV=production`、`VITE_PLATFORM`，通过本地 pnpm CLI 执行该项目 build，生成 `dist/release.json` 后对最终目录审计。

当目标为 `rosgames` 或 `cloudarcade` 时，`release.json` 标记 `adapter: "portal-cloudarcade"`；直接将 `dist/` 内容打包为 ZIP 即可上传至 CloudArcade 后台（详见 [PORTAL_SDK.md](PORTAL_SDK.md)）。审计失败时，残留的 dist 应视为未验收产物。

## verify-static.mjs · 生产子路径验收

```text
pnpm --filter @factory/star-demo run test:production
node scripts/verify-static.mjs --project templates/pixi-ts
```

先构建并安装 Playwright Chromium。包内调用时根据当前目录定位项目；从根直接调用时用 `--app` 或 `--project`。服务器仅监听本机随机端口，在 `/factory-check/` 下托管真实 dist；自动检查启动、点击加分、无错误/404 与生产无 TestBridge，并保存 `_artifacts/_screenshots/production/subpath-hud.png`，结束后关闭浏览器与服务器。

此脚本针对母体示例的按钮和计分流程编写；创建了不同玩法后，须同步调整业务断言，不能把示例选择器当成所有游戏的通用验收器。

## compare-mockup.mjs · 母图 1:1 叠图与差异热力比对

```text
node scripts/compare-mockup.mjs --app star-demo --mockup visual/phase-a-en/webp/P2_start.webp --actual _artifacts/_screenshots/chromium/01-start.png
node scripts/compare-mockup.mjs --app star-demo --pairs visual/mockup-pairs.json --max-diff 0.20
```

| 参数 | 默认/要求 |
| --- | --- |
| `--app` / `--project` | 二选一，定位 `apps/<slug>` 或受控相对路径（如 `templates/pixi-ts`） |
| `--mockup` / `--actual` | 单对模式必填（相对项目目录的母图与实机截图路径，支持 `.webp` / `.png` / `.jpg` / `.svg`） |
| `--pairs` | 批量模式 JSON 路径（与 `--mockup`/`--actual` 互斥），含 `pairs: [{ id, mockup, actual, maxDiff? }]` |
| `--width` / `--height` | 默认 `1280` / `720`，自动将 `2560×1440` 母图高质量缩放至与逻辑安全区一致后逐像素对齐 |
| `--threshold` | 单像素 RGB 平均色差容忍阈值（`0–255`，默认 `32`，过滤字体抗锯齿与 WebP 压缩微差） |
| `--max-diff` | 可选门禁上限（`0–1`）；任一页面 `diffRatio > maxDiff` 时输出差异图后以非零码退出 |
| `--out` | 输出目录，默认 `_artifacts/_screenshots/mockup-diff`（已由 `.gitignore` 排除） |

脚本对纯 PNG 输入走纯 Node 零浏览器极速解码，对 `.webp`/`.jpg`/`.svg` 自动复用 Playwright Chromium `<canvas>` 解码。每组比对生成三份工件：
1. `<id>-onion.png`：`1280×720` 全尺寸 **50% 洋葱皮半透明叠图 + 青色九宫格辅助线**（按钮错位、字号缩水、边框变薄会立即呈现双影）；
2. `<id>-compare.png`：**三联检查条（左：母图｜中：50% 洋葱皮｜右：暗化背景 + 橙/品红双级差异热力图）**；
3. `report.json`（并打印至终端）：含 `diffRatio`、`colorSimilarity`、`edgeSimilarity`（容忍 2px 抗锯齿的 Sobel 结构轮廓重合度）以及按偏差排序的 `worstRegions`（精准定位 `top-left`、`bottom-center` 等九宫格漂移区域）。

## 审核包与临时项目

`pnpm run review` 运行 `export-review.mjs`，输出根 `review.txt`，包含根 AGENTS、pipeline、skills 和排除依赖/构建/截图的目录树。审核包不跟踪到 Git；增改规范后可重新生成。

`node scripts/cleanup-smoke.mjs` 只清理固定的 `apps/_smoke-test`，且先核对包名和共享内核依赖。它不接受任意删除路径，也不用于清理正式游戏。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| workspace 依赖无法解析 | 在根目录 `pnpm install`，确认项目在 apps 下且名字合法 |
| Playwright 找不到浏览器 | 运行 `pnpm --filter @factory/template-pixi-ts exec playwright install chromium`；只需默认无头测试时可使用 `install --only-shell chromium` |
| 浏览器下载断开 | 检查代理/网络后重试官方安装命令，不绕过 TLS 验证 |
| 本地服务器端口 4173 被占用 | 停止冲突进程后再运行 E2E；配置使用 strictPort，不会悄悄换端口 |
| 子目录访问资源 404 | 核对 `base: './'`、清单相对路径，并执行 audit 与 test:production |
| 广告总是立即成功 | 默认 Mock 行为；不是实际广告播放或平台收益记录 |
| GitHub Pages URL 404 | 本仓库的源码备份不等于已配置 Pages；官网入口是 ROSGames 主站 |
| GitHub 仓库链接无法打开 | 核对 owner/name 和当前可见性；公开仓库通常无需登录，私有仓库要求有权限账号 |
