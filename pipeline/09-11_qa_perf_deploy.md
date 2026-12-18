# Stage 4 · Step 09–11：验收、审计与发布

输入：所有设计/技术/白盒/打磨工件、两个人审记录、固定 seed 和关键帧列表。

1. Step 09：运行 `pnpm run typecheck`、`pnpm run test`，随机玩法补齐 1000 局报告。首次环境执行 `pnpm --filter @factory/<slug> exec playwright install chromium`，再执行 `pnpm --filter @factory/<slug> run test:e2e`。E2E 依赖明确状态，禁止任意睡眠；截图写 `_artifacts/_screenshots/`。覆盖 Loading/Start/Settings（设置弹窗）/HUD/Pause（三出口暂停页）/Revive/GameOver 全部关键界面、重开与回首页、尺寸变化、页面报错、移动端触控、后台恢复；若项目含 Phase A 设计母图，同步执行 `node scripts/compare-mockup.mjs` 复核关键帧与母图的叠图还原度并归档报告。
2. Step 10：`node scripts/verify-assets.mjs --app <slug>`（核验正式素材零缺漏、零白盒占位残留、物理像素与透明边界合规），`pnpm --filter @factory/<slug> run build`，再 `node scripts/audit-perf.mjs --app <slug>`。记录 JS 原始体积、总资源体积、违规源路径、生产 TestBridge 是否剔除。默认预算 JS 1.5 MiB、总资源 10 MiB；修改必须有 TECH_ARCH 依据，参数见 README。
3. Step 11：`node scripts/deploy-static.mjs --app <slug> --platform rosgames`；支持 `rosgames`/`cloudarcade`/`mock`/`web`/`gd`/`gm`/`poki`。产生本地 `dist/` 并自动再审计；正式拆入 `games-pack-*` 游戏分片仓或发布上线前，**必须按严格先后顺序执行**：
   - ① 先对照 **[多站点云端分发与商业化上线硬门禁清单](../docs/LAUNCH_CHECKLIST.md)** 完成商业合规、防封号、隐私法规、商标防雷、防扒包与 SEO 元数据（`game.meta.json` + 缩略图）处理；
   - ② **【必问广告门禁】主动询问负责人本款游戏是否添加游戏内广告**：若添加（`adsEnabled: true`），严格按 Google 规范接入防误触与播广告临时静音；若不添加（`adsEnabled: false`），彻底关闭并隐藏游戏中看广告获奖励的一切按钮与广告调用代码；
   - ③ 全部检验通过后，才允许拆入 `games-pack-*` 仓库并同步至 GitHub。

输出 `_artifacts/06_RELEASE_QA.md` 模板：
```md
# RELEASE QA
版本 / 平台 / 时间 / 审批引用：
typecheck / 单测 / Monte Carlo / E2E 命令、退出码、统计：
关键帧路径 / 浏览器 / viewport / seed：
内存/帧率采样方法、设备与结果：
ObjectPool 清单 / 退出释放验证：
audit JS bytes / total bytes / budgets：
商业合规门禁核验（docs/LAUNCH_CHECKLIST.md 商标黑名单 / 广告防误触与静音 / 原创文案变体）：
dist 相对入口 / 平台 SDK 就绪情况 / 已知限制 / 回滚方式：
```
性能审计只覆盖静态规则与体积，不替代真实设备帧率、GPU 和内存测试。

## 合规规范引用
封版前对照 [COMPLIANCE_DEV_STANDARD.md](../docs/COMPLIANCE_DEV_STANDARD.md) 自查，并运行 `node scripts/audit-release.mjs --app <slug>` 零违规。复制进 `games-pack-*` 后只改 `game.meta.json`（含 `adsEnabled`），不改代码。
