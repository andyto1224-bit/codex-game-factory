import { cp, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, assertSlug, cli, exists, isMain, parseArgs, readJson, run } from './lib/common.mjs';
import { auditSingleRelease } from './audit-release.mjs';

const WORKFLOW_YAML = `name: Sync Games to Cloudflare R2 & D1

on:
  push:
    branches: [main]
    paths:
      - 'apps/**'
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

jobs:
  build-audit-and-sync:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout Game Pack Repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 2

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
            let slugs = [];
            if (single) {
              slugs = [single];
            } else if (syncAll) {
              slugs = fs.readdirSync("apps").filter(n => !n.startsWith(".") && fs.existsSync("apps/" + n + "/package.json"));
            } else {
              let diff = "";
              try { diff = execSync("git diff --name-only HEAD~1 HEAD", { encoding: "utf8" }); }
              catch { diff = execSync("git ls-files apps/", { encoding: "utf8" }); }
              const set = new Set();
              for (const line of diff.split(/\\r?\\n/)) {
                const m = line.match(/^apps\\/([a-z0-9_-]+)\\//);
                if (m && fs.existsSync("apps/" + m[1] + "/package.json")) set.add(m[1]);
              }
              slugs = [...set];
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
        run: |
          node scripts/publish-hub.mjs --apps "\${{ steps.changes.outputs.apps }}"
`;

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
 * 将母仓 apps/* 下已正式封版且 100% 通过商业合规与广告开关门禁的游戏，
 * 初次拆分或增量同步至独立分片仓库（如 D:\games-pack-01），
 * 同时将原始重型母图草稿无损归档至外部备份目录，保持母仓纯净。
 */
export async function splitGamePack(args) {
  const packName = args.pack || 'games-pack-01';
  assertSlug(packName);
  const destDir = path.resolve(args.dest || path.join(path.dirname(ROOT), packName));
  const archiveDir = path.resolve(args.archive || `${destDir}-art-archive`);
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

  // 1. 入仓双门禁铁律：(A) Stage 4 正式封版门禁 + (B) 商业合规、商标防雷与 adsEnabled 门禁
  for (const slug of slugs) {
    assertSlug(slug);
    const statusPath = path.join(appsDir, slug, '_artifacts', 'STATUS.md');
    if (!allowUnsealed) {
      if (!(await exists(statusPath))) {
        throw new Error(`Refusing to sync ${slug}: missing _artifacts/STATUS.md (must reach Stage 4 sealed first)`);
      }
      const statusContent = await (await import('node:fs/promises')).readFile(statusPath, 'utf8');
      if (!isGameSealedStage4(statusContent)) {
        throw new Error(
          `Refusing to sync ${slug}: game has NOT completed Stage 4 final seal yet (pass --allow-unsealed true only if intentional)`,
        );
      }
    }
    const check = await auditSingleRelease(path.join(appsDir, slug));
    if (!check.passed) {
      throw new Error(`Refusing to sync ${slug} before compliance & ad gate passes:\n- ${check.violations.join('\n- ')}`);
    }
  }

  // 2. 初始化或增量更新独立自包含的 games-pack 仓库骨架与共享内核快照
  await mkdir(path.join(destDir, 'apps'), { recursive: true });
  await mkdir(path.join(destDir, 'packages'), { recursive: true });
  await mkdir(path.join(destDir, 'scripts', 'lib'), { recursive: true });
  await mkdir(path.join(destDir, '.github', 'workflows'), { recursive: true });

  for (const rootFile of ['.gitignore', '.gitattributes', '.npmrc', 'tsconfig.base.json']) {
    if (await exists(path.join(ROOT, rootFile))) {
      await cp(path.join(ROOT, rootFile), path.join(destDir, rootFile));
    }
  }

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

  if (!(await exists(path.join(destDir, '.github', 'workflows', 'sync-cloudflare.yml')))) {
    await writeFile(path.join(destDir, '.github', 'workflows', 'sync-cloudflare.yml'), WORKFLOW_YAML);
  }

  // 3. 逐款拷入（或覆盖升级）纯净游戏源码与缩略图
  for (const slug of slugs) {
    const targetGameDir = path.join(destDir, 'apps', slug);
    if (await exists(targetGameDir)) {
      await rm(targetGameDir, { recursive: true, force: true });
    }
    await copyCleanGame(path.join(appsDir, slug), targetGameDir);
  }

  const allPackGames = (await readdir(path.join(destDir, 'apps'), { withFileTypes: true }))
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();

  await writeFile(
    path.join(destDir, 'README.md'),
    `# ${packName}\n\nROSGames H5 游戏矩阵分片仓库（本仓当前收录 ${allPackGames.length} 款已通过 Stage 4 正式封版、商业合规、商标防雷与广告门禁强检的纯净游戏）。\n\n## 日常同步流程\n\n1. 在母仓完成新游戏 Stage 4 封版、合规审查与广告开关确认后运行：\`node scripts/split-game-pack.mjs --pack ${packName} --app <slug>\`\n2. 在本仓运行校验：\`node scripts/audit-release.mjs --all true\`\n3. 推送至 GitHub \`main\` 分支：\`git push\`\n4. GitHub Actions（\`.github/workflows/sync-cloudflare.yml\`）将自动检测发生变动的 \`apps/<slug>\`，在云端编译并按不可变版本号推送到 Cloudflare R2 与 D1 目录数据库。\n`,
  );

  // 4. 若首次建仓则初始化 Git
  if (!(await exists(path.join(destDir, '.git')))) {
    await run('git', ['init', '-b', 'main'], { cwd: destDir });
  }

  // 5. 将母仓原始带重型母图的 apps/<slug> 安全移入外部艺术归档目录，彻底净化母仓 apps/
  await mkdir(archiveDir, { recursive: true });
  for (const slug of slugs) {
    const targetArchive = path.join(archiveDir, slug);
    if (await exists(targetArchive)) {
      await rm(targetArchive, { recursive: true, force: true });
    }
    try {
      await rename(path.join(appsDir, slug), targetArchive);
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EXDEV' || err.code === 'EBUSY')) {
        await cp(path.join(appsDir, slug), targetArchive, {
          recursive: true,
          filter: (src) => path.basename(src) !== 'node_modules',
        });
        await rm(path.join(appsDir, slug), { recursive: true, force: true });
      } else {
        throw err;
      }
    }
  }
  await writeFile(path.join(appsDir, '.gitkeep'), '');

  const packCleanBytes = await calcDirBytes(destDir);
  const summary = {
    mode: isIncremental ? 'incremental' : 'initial',
    packName,
    destDir,
    archiveDir,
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
    splitGamePack(parseArgs(process.argv.slice(2), ['pack', 'dest', 'archive', 'app', 'apps', 'allow-unsealed'])),
  );
}
