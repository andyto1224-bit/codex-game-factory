import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, assertSlug, cli, exists, isMain, parseArgs, readJson, run, walk } from './lib/common.mjs';
import { auditSingleRelease } from './audit-release.mjs';

export const WORKFLOW_YAML = `name: Sync Games to Cloudflare R2 & D1

on:
  push:
    branches: [main]
    paths:
      - 'apps/**'
      - 'packages/**'
      - 'scripts/**'
  workflow_dispatch:
    inputs:
      sync_all:
        description: 'Sync all games in this pack (true/false)'
        required: false
        default: 'false'
      target_app:
        description: 'Optional single game slug to sync'
        required: false
        default: ''

concurrency:
  group: sync-cloudflare-\${{ github.ref }}
  cancel-in-progress: false

jobs:
  build-audit-and-sync:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout Game Pack Repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Install Dependencies
        run: node ./node_modules/pnpm/bin/pnpm.cjs install --frozen-lockfile || npx --yes pnpm@11.25.0 install

      - name: Detect Changed Games
        id: changes
        run: |
          node -e '
            const { execSync } = require("node:child_process");
            const fs = require("node:fs");
            const syncAll = "\${{ github.event.inputs.sync_all }}" === "true";
            const single = "\${{ github.event.inputs.target_app }}".trim();
            const beforeSha = "\${{ github.event.before }}".trim();
            const headSha = "\${{ github.sha }}".trim();
            const allValidApps = () =>
              fs.readdirSync("apps").filter(n => !n.startsWith(".") && fs.existsSync("apps/" + n + "/package.json")).sort();
            let slugs = [];
            if (single) {
              if (!/^[a-z_][a-z0-9_-]{0,63}$/.test(single) || !fs.existsSync("apps/" + single + "/package.json")) {
                throw new Error("Invalid or missing target_app: " + single);
              }
              slugs = [single];
            } else if (syncAll) {
              slugs = allValidApps();
            } else {
              let diff = "";
              const isZeroSha = !beforeSha || /^0+$/.test(beforeSha);
              try {
                const range = isZeroSha ? "HEAD~1..HEAD" : (beforeSha + ".." + headSha);
                diff = execSync("git diff --name-only " + range, { encoding: "utf8" });
              } catch {
                diff = execSync("git ls-files apps/", { encoding: "utf8" });
              }
              const lines = diff.split(/\\r?\\n/).filter(Boolean);
              const sharedTouched = lines.some(l => l.startsWith("packages/game-core/"));
              if (sharedTouched) {
                slugs = allValidApps();
              } else {
                const set = new Set();
                for (const line of lines) {
                  const m = line.match(/^apps\\/([a-z0-9_-]+)\\//);
                  if (m && fs.existsSync("apps/" + m[1] + "/package.json")) set.add(m[1]);
                }
                slugs = [...set].sort();
              }
            }
            console.log("Detected games:", slugs);
            fs.appendFileSync(process.env.GITHUB_OUTPUT, "apps=" + slugs.join(",") + "\\n");
          '

      - name: Run Strict Typecheck & Commercial Compliance Gate
        if: steps.changes.outputs.apps != ''
        run: |
          npx --yes pnpm@11.25.0 run typecheck
          node scripts/audit-release.mjs --all true

      - name: Build & Sync Changed Games to Cloudflare R2 + D1
        if: steps.changes.outputs.apps != ''
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          R2_BUCKET_NAME: \${{ secrets.R2_BUCKET_NAME || 'rosgames-hub-assets' }}
          HUB_PUBLIC_URL: \${{ secrets.HUB_PUBLIC_URL || 'https://www.rosgames.com' }}
          HUB_ADMIN_API_TOKEN: \${{ secrets.HUB_ADMIN_API_TOKEN }}
          VITE_ALLOWED_HOSTS: \${{ secrets.ALLOWED_HOSTS || 'rosgames.com,*.rosgames.com,localhost,127.0.0.1' }}
        run: |
          node scripts/publish-hub.mjs --apps "\${{ steps.changes.outputs.apps }}"
`;

export const PACK_GITIGNORE = [
  'node_modules/',
  'dist/',
  'apps/*/_artifacts/_screenshots/',
  'playwright-report/',
  'test-results/',
  '.env',
  '.env.*.local',
  '*.log',
  '.DS_Store',
  '*.zip',
  'apps/*/visual/',
  'apps/*/_artifacts/_compare/',
  'apps/*/_artifacts/_live_capture/',
  'apps/*/_artifacts/_sim100/',
  'apps/*/_artifacts/visual/',
  'apps/*/_artifacts/masters/',
  '.keep-*/',
  '',
].join('\n');

const ALLOWED_GAME_TOP_ENTRIES = new Set([
  'AGENTS.md',
  'assets.manifest.json',
  'docs',
  'game.meta.json',
  'index.html',
  'package.json',
  'playwright.config.ts',
  'public',
  'scripts',
  'src',
  'tests',
  'tsconfig.json',
  'vite.config.ts',
  'vitest.config.ts',
]);

async function copyCleanGame(srcGameDir, dstGameDir) {
  await mkdir(dstGameDir, { recursive: true });
  const entries = await readdir(srcGameDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!ALLOWED_GAME_TOP_ENTRIES.has(entry.name)) continue;
    await cp(path.join(srcGameDir, entry.name), path.join(dstGameDir, entry.name), {
      recursive: true,
      filter: (source) => !['node_modules', 'dist', 'test-results', 'playwright-report'].includes(path.basename(source)),
    });
  }

  // 仅复制标准 .webp 缩略图（不复制冗余 .png 草稿）
  const promoSrc = path.join(srcGameDir, 'promo');
  if (await exists(promoSrc)) {
    const promoDst = path.join(dstGameDir, 'promo');
    await mkdir(promoDst, { recursive: true });
    for (const file of ['promo-512x384.webp', 'promo-512x512.webp']) {
      if (await exists(path.join(promoSrc, file))) {
        await cp(path.join(promoSrc, file), path.join(promoDst, file));
      }
    }
  }

  // 仅复制轻量级 _artifacts/*.md 策划与验收文档（彻底剥离百 MB 级母图废稿与 .zip）
  const artSrc = path.join(srcGameDir, '_artifacts');
  const artDst = path.join(dstGameDir, '_artifacts');
  await mkdir(artDst, { recursive: true });
  if (await exists(artSrc)) {
    for (const item of await readdir(artSrc, { withFileTypes: true })) {
      if (item.isFile() && item.name.endsWith('.md')) {
        await cp(path.join(artSrc, item.name), path.join(artDst, item.name));
      }
    }
  }
}

async function computeGameTreeHash(gameDir) {
  const hash = createHash('sha256');
  const targets = [];
  for (const top of ['index.html', 'assets.manifest.json', 'game.meta.json']) {
    const p = path.join(gameDir, top);
    if (await exists(p)) targets.push(p);
  }
  for (const sub of ['src', 'public', 'promo']) {
    const d = path.join(gameDir, sub);
    if (await exists(d)) targets.push(...(await walk(d, [])));
  }
  targets.sort();
  for (const file of targets) {
    const rel = path.relative(gameDir, file).split(path.sep).join('/');
    hash.update(rel);
    hash.update('\0');
    hash.update(await readFile(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function readGitHeadShort(dir) {
  try {
    const res = spawnSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', shell: false });
    if (res.status === 0 && res.stdout) return res.stdout.trim();
  } catch {
    // ignore
  }
  return null;
}

async function calcDirBytes(dir) {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await calcDirBytes(full);
    else if (entry.isFile()) total += (await stat(full)).size;
  }
  return total;
}

function isGameSealedStage4(statusText) {
  if (/WAITING_FOR_HUMAN_GATE/i.test(statusText)) return false;
  return /(Stage\s*4[^\n]*(正式封[版板]|完成|SEALED|Gold Master))|(正式封[版板]完成)|(RELEASED\s*\()|(Sealed\s*\/\s*商业封版完成)/i.test(
    statusText,
  );
}

/**
 * 第 1 步：把母仓 apps/* 下已 Stage 4 正式封版的游戏，只复制发布所需代码到分片仓库（如 D:\games-pack-01）。
 * 母仓 apps/<slug> 是开发区（原件，含广告代码与母图），本脚本绝不修改、移动或删除。
 * 第 2 步（在分仓副本里做）：商业合规 / 防封号 / 隐私 / 商标防雷 / 防扒包 / SEO（game.meta.json + 缩略图），
 *   然后询问是否加游戏内广告（true：按 Google H5 规范；false：关闭看广告领奖励代码）。
 * 第 3 步：分仓内 audit-release 零违规后才允许提交推送。
 * 分仓自有文件 game.meta.json 与 promo/ 在增量覆盖时保留，不被母仓覆盖。
 */
export async function splitGamePack(args) {
  const packName = args.pack || 'games-pack-01';
  assertSlug(packName);
  const destDir = path.resolve(args.dest || path.join(path.dirname(ROOT), packName));
  const allowUnsealed = args['allow-unsealed'] === 'true';
  const isIncremental = await exists(destDir);

  const appsDir = path.join(ROOT, 'apps');
  const requested = [
    ...(args.app ? [args.app] : []),
    ...(args.apps ? String(args.apps).split(',').map((s) => s.trim()).filter(Boolean) : []),
  ];

  let slugs = [];
  if (requested.length > 0) {
    slugs = [...new Set(requested)].sort();
    for (const slug of slugs) {
      assertSlug(slug);
      if (!(await exists(path.join(appsDir, slug, 'package.json')))) {
        throw new Error(`Requested game not found in mother repo apps/: ${slug}`);
      }
    }
  } else {
    slugs = (await readdir(appsDir, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
  }

  if (slugs.length === 0) {
    throw new Error('No games found in apps/ to sync into game pack');
  }

  // 1. 唯一前置门禁：母仓游戏必须已 Stage 4 正式封版（合规与广告处理在分仓副本里做，不改母仓原件）
  for (const slug of slugs) {
    assertSlug(slug);
    const statusPath = path.join(appsDir, slug, '_artifacts', 'STATUS.md');
    if (!allowUnsealed) {
      if (!(await exists(statusPath))) {
        throw new Error(`Refusing to sync ${slug}: missing _artifacts/STATUS.md (must reach Stage 4 sealed first)`);
      }
      const statusContent = await readFile(statusPath, 'utf8');
      if (!isGameSealedStage4(statusContent)) {
        throw new Error(
          `Refusing to sync ${slug}: game has NOT completed Stage 4 final seal yet (pass --allow-unsealed true only if intentional)`,
        );
      }
    }
  }

  // 2. 初始化或增量更新独立自包含的 games-pack 仓库骨架与共享内核快照
  await mkdir(path.join(destDir, 'apps'), { recursive: true });
  await mkdir(path.join(destDir, 'packages'), { recursive: true });
  await mkdir(path.join(destDir, 'scripts', 'lib'), { recursive: true });
  await mkdir(path.join(destDir, '.github', 'workflows'), { recursive: true });

  for (const rootFile of ['.gitattributes', '.npmrc', 'tsconfig.base.json']) {
    if (await exists(path.join(ROOT, rootFile))) {
      await cp(path.join(ROOT, rootFile), path.join(destDir, rootFile));
    }
  }
  // 分仓专用 .gitignore：绝不能直接照搬母仓 .gitignore 里的 `apps/*` 忽略规则，否则分仓新增的游戏会被 Git 静默忽略！
  await writeFile(path.join(destDir, '.gitignore'), PACK_GITIGNORE);

  await writeFile(path.join(destDir, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n  - 'apps/*'\n");

  const motherPkg = await readJson(path.join(ROOT, 'package.json'));
  const packPkg = {
    name: packName,
    version: '1.0.0',
    description: `ROSGames 合规 H5 游戏分片仓库 (${packName})：推送至 GitHub 后自动增量同步至 Cloudflare R2 + D1`,
    private: true,
    type: 'module',
    packageManager: motherPkg.packageManager,
    engines: motherPkg.engines,
    scripts: {
      typecheck: 'pnpm -r run typecheck',
      test: 'pnpm -r run test',
      build: 'pnpm -r run build',
      'audit:release': 'node scripts/audit-release.mjs --all true',
      'publish:hub': 'node scripts/publish-hub.mjs',
    },
    devDependencies: motherPkg.devDependencies,
  };
  await writeFile(path.join(destDir, 'package.json'), `${JSON.stringify(packPkg, null, 2)}\n`);

  // 同步最新版本的 @factory/game-core 快照，确保新增游戏依赖的新内核 API 零漂移
  await rm(path.join(destDir, 'packages', 'game-core'), { recursive: true, force: true });
  await cp(path.join(ROOT, 'packages', 'game-core'), path.join(destDir, 'packages', 'game-core'), {
    recursive: true,
    filter: (source) => path.basename(source) !== 'node_modules',
  });

  const requiredScripts = [
    'lib/common.mjs',
    'audit-perf.mjs',
    'audit-release.mjs',
    'compare-mockup.mjs',
    'deploy-static.mjs',
    'gen-placeholder-assets.mjs',
    'publish-hub.mjs',
    'verify-assets.mjs',
  ];
  for (const rel of requiredScripts) {
    await cp(path.join(ROOT, 'scripts', rel), path.join(destDir, 'scripts', rel));
  }

  // 每次同步始终更新分仓工作流模板，确保防盗链注入、多提交 diff 与并发锁保持最新
  await writeFile(path.join(destDir, '.github', 'workflows', 'sync-cloudflare.yml'), WORKFLOW_YAML);

  // 3. 逐款拷入（或覆盖升级）游戏代码；分仓自有的 game.meta.json 与 promo/ 原样保留，同时记录 source.json 溯源与版本未递增预警
  const motherFactoryCommit = readGitHeadShort(ROOT);
  const motherAppsCommit = readGitHeadShort(appsDir);
  const versionBumpWarnings = [];

  for (const slug of slugs) {
    const targetGameDir = path.join(destDir, 'apps', slug);
    const keepDir = path.join(destDir, `.keep-${slug}-${process.pid}`);
    let previousSource = null;
    if (await exists(path.join(targetGameDir, 'source.json'))) {
      try {
        previousSource = await readJson(path.join(targetGameDir, 'source.json'));
      } catch {
        previousSource = null;
      }
    }
    if (await exists(targetGameDir)) {
      await mkdir(keepDir, { recursive: true });
      for (const owned of ['game.meta.json', 'promo']) {
        if (await exists(path.join(targetGameDir, owned))) {
          await cp(path.join(targetGameDir, owned), path.join(keepDir, owned), { recursive: true });
        }
      }
      await rm(targetGameDir, { recursive: true, force: true });
    }
    await copyCleanGame(path.join(appsDir, slug), targetGameDir);
    if (await exists(keepDir)) {
      for (const owned of ['game.meta.json', 'promo']) {
        if (await exists(path.join(keepDir, owned))) {
          await rm(path.join(targetGameDir, owned), { recursive: true, force: true });
          await cp(path.join(keepDir, owned), path.join(targetGameDir, owned), { recursive: true });
        }
      }
      await rm(keepDir, { recursive: true, force: true });
    }

    const pkg = await readJson(path.join(targetGameDir, 'package.json'));
    const version = String(pkg.version || '1.0.0').trim();
    const sourceTreeSha256 = await computeGameTreeHash(targetGameDir);
    if (
      previousSource
      && previousSource.sourceTreeSha256
      && previousSource.sourceTreeSha256 !== sourceTreeSha256
      && previousSource.version === version
    ) {
      versionBumpWarnings.push(
        `${slug}: 检测到源码或资源已变更，但 package.json version 仍为 "${version}"（发布到 Cloudflare 1年强缓存 R2 前必须递增版本号，否则 CDN 将命中旧缓存）`,
      );
    }
    const sourceRecord = {
      slug,
      version,
      syncedAt: new Date().toISOString(),
      sourceTreeSha256,
      motherFactoryCommit,
      motherAppsCommit,
      previousVersion: previousSource?.version ?? null,
      previousSourceTreeSha256: previousSource?.sourceTreeSha256 ?? null,
    };
    await writeFile(path.join(targetGameDir, 'source.json'), `${JSON.stringify(sourceRecord, null, 2)}\n`);
  }

  const allPackGames = (await readdir(path.join(destDir, 'apps'), { withFileTypes: true }))
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();

  await writeFile(
    path.join(destDir, 'README.md'),
    `# ${packName}\n\nROSGames H5 游戏矩阵分片仓库（本仓当前收录 ${allPackGames.length} 款已通过 Stage 4 正式封版、商业合规、商标防雷与广告门禁强检的纯净游戏）。\n\n## 日常同步流程\n\n1. 母仓游戏 Stage 4 封版后，复制到本仓：\`node scripts/split-game-pack.mjs --pack ${packName} --app <slug>\`（母仓原件不改）\n2. 在本仓副本里处理商业合规、防封号、隐私、商标防雷、防扒包与 SEO（\`game.meta.json\` + 缩略图），并确认是否加游戏内广告（加：按 Google 规范；不加：关闭看广告领奖励代码）\n3. 在本仓运行校验直至零违规：\`node scripts/audit-release.mjs --all true\`\n4. 推送至 GitHub \`main\` 分支：\`git push\`\n5. GitHub Actions（\`.github/workflows/sync-cloudflare.yml\`）将自动检测发生变动的 \`apps/<slug>\`，在云端编译并按不可变版本号推送到 Cloudflare R2 与 D1 目录数据库。\n`,
  );

  // 4. 若首次建仓则初始化 Git
  if (!(await exists(path.join(destDir, '.git')))) {
    await run('git', ['init', '-b', 'main'], { cwd: destDir });
  }

  // 5. 母仓保持原样：apps/<slug> 是开发区（含母图与全部工件），只复制、绝不移动或删除
  // 6. 在分仓副本上跑合规 + 广告门禁，列出待处理项（不阻断复制；推送前必须清零）
  const complianceTodo = {};
  for (const slug of slugs) {
    const check = await auditSingleRelease(path.join(destDir, 'apps', slug));
    if (!check.passed) complianceTodo[slug] = check.violations;
  }
  const packCleanBytes = await calcDirBytes(destDir);
  const summary = {
    mode: isIncremental ? 'incremental' : 'initial',
    packName,
    destDir,
    versionBumpWarnings,
    complianceTodo,
    nextStep:
      Object.keys(complianceTodo).length > 0
        ? 'In the pack copy: fix compliance/SEO items, ask the user adsEnabled true|false, then re-run audit-release until zero violations before git push.'
        : 'Pack copy passes audit-release. Confirm adsEnabled decision with the user before git push.',
    gamesSyncedNow: slugs.length,
    totalGamesInPack: allPackGames.length,
    slugs,
    cleanRepoSizeMB: Number((packCleanBytes / 1048576).toFixed(2)),
    capacityHint:
      allPackGames.length >= 100
        ? `Pack ${packName} has reached ${allPackGames.length} games (>=100). Start next shard (e.g. games-pack-02) for future batches.`
        : null,
  };
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

if (isMain(import.meta.url)) {
  await cli(() =>
    splitGamePack(parseArgs(process.argv.slice(2), ['pack', 'dest', 'app', 'apps', 'allow-unsealed'])),
  );
}
