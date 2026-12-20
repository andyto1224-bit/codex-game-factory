import { readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ROOT, appPath, assertSlug, cli, exists, isMain, parseArgs, readJson, run, safePath, walk } from './lib/common.mjs';
import { deployStatic } from './deploy-static.mjs';
import { auditSingleRelease } from './audit-release.mjs';

const CF_ACCOUNT_CLI = path.join(os.homedir(), '.gemini', 'cloudflare-accounts', 'cf-account.mjs');
const DEFAULT_BUCKET = 'rosgames-hub-assets';

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

function contentTypeFor(filePath) {
  return MIME_MAP[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

async function runWranglerR2Put({ account, bucket, r2Key, localFile }) {
  const ct = contentTypeFor(localFile);
  const r2Args = [
    'r2',
    'object',
    'put',
    `${bucket}/${r2Key}`,
    '--file',
    localFile,
    '--content-type',
    ct,
    '--remote',
  ];

  // GitHub Actions / 云端 CI 模式：检测到 CLOUDFLARE_API_TOKEN 环境变量时直接调用 wrangler，不依赖任何本机路径
  if (process.env.CLOUDFLARE_API_TOKEN) {
    const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    await run(npxCmd, ['--yes', 'wrangler@4', ...r2Args]);
    return;
  }

  // 本地开发多账号模式：通过全局 cf-account 隔离凭证调用
  if (!await exists(CF_ACCOUNT_CLI)) {
    throw new Error('Missing CLOUDFLARE_API_TOKEN env var (for CI) and local cf-account CLI');
  }
  await run(process.execPath, [CF_ACCOUNT_CLI, 'exec', account, '--', ...r2Args]);
}

export async function rollbackRemoteGame({ slug, targetVersion, hubUrl, adminToken }) {
  assertSlug(slug);
  const ver = String(targetVersion || '').trim();
  if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(ver)) {
    throw new Error(`Invalid semver target version: "${ver}"`);
  }
  const resolvedHubUrl = hubUrl || process.env.HUB_PUBLIC_URL;
  const token = adminToken || process.env.HUB_ADMIN_API_TOKEN;
  if (!resolvedHubUrl || !token) {
    throw new Error('Required HUB_PUBLIC_URL (--hub-url) and HUB_ADMIN_API_TOKEN (--admin-token) to rollback live game');
  }
  const base = resolvedHubUrl.replace(/\/+$/, '');
  const res = await fetch(`${base}/api/v1/admin/rollback`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ slug, targetVersion: ver }),
  });
  if (!res.ok) {
    throw new Error(`Failed to rollback ${slug} to v${ver} (${res.status}): ${await res.text()}`);
  }
  const result = await res.json();
  console.log(JSON.stringify(result, null, 2));
  return result;
}

export async function setRemoteGameStatus({ slug, status, reason, hubUrl, adminToken }) {
  assertSlug(slug);
  if (!['published', 'disabled'].includes(status)) throw new Error(`Invalid status: ${status}`);
  const resolvedHubUrl = hubUrl || process.env.HUB_PUBLIC_URL;
  const token = adminToken || process.env.HUB_ADMIN_API_TOKEN;
  if (!resolvedHubUrl || !token) {
    throw new Error('Required HUB_PUBLIC_URL (--hub-url) and HUB_ADMIN_API_TOKEN (--admin-token) to change live game status');
  }
  const base = resolvedHubUrl.replace(/\/+$/, '');
  const res = await fetch(`${base}/api/v1/admin/set-status`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ slug, status, reason: reason ?? null }),
  });
  if (!res.ok) {
    throw new Error(`Failed to set status=${status} for ${slug} (${res.status}): ${await res.text()}`);
  }
  const result = await res.json();
  console.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * 将通过全部构建审计与商业合规强检的游戏按不可变版本号发布至 Cloudflare R2 + D1 分发中心，并预热边缘缓存。
 *
 * 用法：
 *   云端 GitHub Actions 增量同步：node scripts/publish-hub.mjs --apps game-a,game-b --hub-url https://www.rosgames.com
 *   云端或本地全量同步：node scripts/publish-hub.mjs --all true [--account rosgames] --hub-url https://www.rosgames.com
 *   同步门户桥接脚本：node scripts/publish-hub.mjs --sync-bridge true [--account rosgames]
 *   秒级紧急下架游戏：node scripts/publish-hub.mjs --disable <slug> [--reason "DMCA / hotfix"]
 *   秒级恢复上架游戏：node scripts/publish-hub.mjs --enable <slug>
 */
export async function publishSingleGame({ app, account = 'rosgames', bucket = DEFAULT_BUCKET, hubUrl, adminToken, allowOverwriteVersion = false }) {
  assertSlug(app);
  const project = await appPath(app);
  const pkg = await readJson(path.join(project, 'package.json'));
  const version = String(pkg.version || '1.0.0').trim();
  if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) {
    throw new Error(`Invalid semver version "${version}" in apps/${app}/package.json`);
  }

  // 0. 不可变版本防覆盖锁：R2 静态资源配置了 1 年 immutable 强缓存，若线上已发布过相同 v<version>，拒绝覆盖旧版本号，强制要求递增 version！
  const resolvedHubUrl = hubUrl || process.env.HUB_PUBLIC_URL;
  const token = adminToken || process.env.HUB_ADMIN_API_TOKEN;
  if (resolvedHubUrl && token && !allowOverwriteVersion) {
    const base = resolvedHubUrl.replace(/\/+$/, '');
    const infoRes = await fetch(`${base}/api/v1/admin/game-info?slug=${encodeURIComponent(app)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (infoRes.ok) {
      const info = await infoRes.json();
      const alreadyReleased = Array.isArray(info?.releases) && info.releases.some((r) => r?.version === version);
      if (alreadyReleased) {
        throw new Error(
          `Immutable version lock blocked ${app}@v${version}: release v${version} already exists in Cloudflare D1/R2 (1-year immutable CDN cache). Please bump "version" in apps/${app}/package.json (e.g. patch +1) before publishing!`,
        );
      }
    }
  }

  // 1. 强制执行生产打包 + 性能/相对路径审计 + 商标/零内置广告/adsEnabled/SEO 图文合规强检
  await deployStatic({ app, platform: 'rosgames' });
  const compliance = await auditSingleRelease(project);
  if (!compliance.passed) {
    throw new Error(`Compliance gate blocked ${app}:\n- ${compliance.violations.join('\n- ')}`);
  }

  const meta = await readJson(path.join(project, 'game.meta.json'));

  // 2. 按不可变版本目录上传 dist/* 与 promo/*.webp 至 R2
  const distDir = await safePath(project, 'dist');
  const distFiles = await walk(distDir, []);
  let totalBytes = 0;
  for (const file of distFiles) {
    const { size } = await stat(file);
    totalBytes += size;
    const rel = path.relative(distDir, file).split(path.sep).join('/');
    await runWranglerR2Put({
      account,
      bucket,
      r2Key: `games/${app}/v${version}/${rel}`,
      localFile: file,
    });
  }

  const thumb43 = await safePath(project, meta.thumbnails.landscape_4x3);
  const thumb11 = await safePath(project, meta.thumbnails.square_1x1);
  await runWranglerR2Put({ account, bucket, r2Key: `games/${app}/v${version}/promo/promo-512x384.webp`, localFile: thumb43 });
  await runWranglerR2Put({ account, bucket, r2Key: `games/${app}/v${version}/promo/promo-512x512.webp`, localFile: thumb11 });

  // 3. 原子注册/更新 D1 目录版本指针并自动预热首屏缓存
  if (resolvedHubUrl && token) {
    const base = resolvedHubUrl.replace(/\/+$/, '');
    const upsertRes = await fetch(`${base}/api/v1/admin/upsert-game`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        slug: app,
        title: meta.title,
        category: meta.category,
        tags: meta.tags,
        width: meta.width,
        height: meta.height,
        orientation: meta.orientation,
        version,
        seoVariants: meta.seoVariants,
        portalArticle: meta.portalArticle,
        locales: meta.locales ?? {},
        filesCount: distFiles.length + 2,
        totalBytes,
      }),
    });
    if (!upsertRes.ok) {
      throw new Error(`D1 catalog upsert failed (${upsertRes.status}): ${await upsertRes.text()}`);
    }

    await Promise.allSettled([
      fetch(`${base}/g/${app}/index.html`),
      fetch(`${base}/g/${app}/v${version}/index.html`),
      fetch(`${base}/g/${app}/promo-512x384.webp`),
      fetch(`${base}/g/${app}/promo-512x512.webp`),
    ]);
  }

  const summary = {
    app,
    version,
    adsEnabled: meta.adsEnabled,
    filesUploaded: distFiles.length + 2,
    totalBytes,
    catalogSynced: Boolean(resolvedHubUrl && token),
  };
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

export async function publishHub(args) {
  const account = args.account || 'rosgames';
  const bucket = args.bucket || process.env.R2_BUCKET_NAME || DEFAULT_BUCKET;
  const hubUrl = args['hub-url'] || process.env.HUB_PUBLIC_URL;
  const adminToken = args['admin-token'] || process.env.HUB_ADMIN_API_TOKEN;
  const allowOverwriteVersion = args['allow-overwrite-version'] === 'true';

  if (args.rollback) {
    if (!args['to-version']) throw new Error('Required --to-version <semver> when using --rollback <slug>');
    return rollbackRemoteGame({ slug: args.rollback, targetVersion: args['to-version'], hubUrl, adminToken });
  }
  if (args.disable) {
    return setRemoteGameStatus({ slug: args.disable, status: 'disabled', reason: args.reason, hubUrl, adminToken });
  }
  if (args.enable) {
    return setRemoteGameStatus({ slug: args.enable, status: 'published', reason: args.reason, hubUrl, adminToken });
  }

  if (args['sync-bridge'] === 'true') {
    const bridgeFile = path.join(ROOT, 'packages', 'game-core', 'portal', 'portal-bridge.js');
    if (!await exists(bridgeFile)) throw new Error('Missing packages/game-core/portal/portal-bridge.js');
    await runWranglerR2Put({ account, bucket, r2Key: '_runtime/portal-bridge.js', localFile: bridgeFile });
    console.log('Uploaded _runtime/portal-bridge.js to R2');
    if (!args.app && !args.apps && args.all !== 'true') return { bridgeSynced: true };
  }

  if (args.apps) {
    const slugs = [...new Set(args.apps.split(',').map((s) => s.trim()).filter(Boolean))];
    const published = [];
    for (const slug of slugs) {
      if (await exists(path.join(ROOT, 'apps', slug, 'package.json'))) {
        published.push(await publishSingleGame({ app: slug, account, bucket, hubUrl, adminToken, allowOverwriteVersion }));
      }
    }
    return published;
  }

  if (args.all === 'true') {
    const entries = (await readdir(path.join(ROOT, 'apps'), { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    const published = [];
    for (const slug of entries) {
      published.push(await publishSingleGame({ app: slug, account, bucket, hubUrl, adminToken, allowOverwriteVersion }));
    }
    return published;
  }

  if (!args.app) throw new Error('Required: --app <slug> (or --apps a,b / --all true / --sync-bridge true / --disable <slug> / --enable <slug>)');
  return publishSingleGame({ app: args.app, account, bucket, hubUrl, adminToken, allowOverwriteVersion });
}

if (isMain(import.meta.url)) {
  await cli(() =>
    publishHub(
      parseArgs(process.argv.slice(2), [
        'app',
        'apps',
        'all',
        'account',
        'bucket',
        'hub-url',
        'admin-token',
        'sync-bridge',
        'disable',
        'enable',
        'rollback',
        'to-version',
        'reason',
        'allow-overwrite-version',
      ]),
    ),
  );
}
