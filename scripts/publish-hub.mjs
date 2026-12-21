import { readFile, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ROOT, appPath, assertSlug, cli, exists, isMain, parseArgs, readJson, run, safePath, walk } from './lib/common.mjs';
import { deployStatic } from './deploy-static.mjs';
import { auditSingleRelease } from './audit-release.mjs';

const CF_ACCOUNT_DIR = path.join(os.homedir(), '.gemini', 'cloudflare-accounts');
const CF_ACCOUNT_CLI = path.join(CF_ACCOUNT_DIR, 'cf-account.mjs');
const DEFAULT_BUCKET = 'rosgames-hub-assets';
const R2_UPLOAD_CONCURRENCY = 16;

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

async function resolveR2DirectAuth(account) {
  if (process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID) {
    return {
      apiToken: process.env.CLOUDFLARE_API_TOKEN.trim(),
      accountId: process.env.CLOUDFLARE_ACCOUNT_ID.trim(),
    };
  }
  const regPath = path.join(CF_ACCOUNT_DIR, 'registry.json');
  const tokenPath = path.join(CF_ACCOUNT_DIR, 'profiles', account, 'api-token.json');
  if ((await exists(regPath)) && (await exists(tokenPath))) {
    const reg = await readJson(regPath);
    const tokenObj = await readJson(tokenPath);
    const acctId = process.env.CLOUDFLARE_ACCOUNT_ID || reg?.profiles?.[account]?.default_account_id;
    if (tokenObj?.api_token && acctId) {
      return { apiToken: String(tokenObj.api_token).trim(), accountId: String(acctId).trim() };
    }
  }
  return null;
}

async function putR2DirectWithRetry({ accountId, apiToken, bucket, r2Key, localFile, contentType }) {
  const encodedKey = r2Key.split('/').map(encodeURIComponent).join('/');
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/objects/${encodedKey}`;
  const body = await readFile(localFile);
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': contentType,
        },
        body,
      });
      if (res.ok) return;
      const errTxt = await res.text();
      lastErr = new Error(`R2 REST PUT ${r2Key} HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, 300 * attempt));
  }
  throw lastErr;
}

async function runWranglerR2Put({ account, bucket, r2Key, localFile, directAuth }) {
  const ct = contentTypeFor(localFile);
  const auth = directAuth ?? (await resolveR2DirectAuth(account));
  if (auth) {
    await putR2DirectWithRetry({
      accountId: auth.accountId,
      apiToken: auth.apiToken,
      bucket,
      r2Key,
      localFile,
      contentType: ct,
    });
    return;
  }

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

  if (process.env.CLOUDFLARE_API_TOKEN) {
    const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    await run(npxCmd, ['--yes', 'wrangler@4', ...r2Args]);
    return;
  }

  if (!await exists(CF_ACCOUNT_CLI)) {
    throw new Error('Missing CLOUDFLARE_API_TOKEN env var (for CI) and local cf-account CLI');
  }
  await run(process.execPath, [CF_ACCOUNT_CLI, 'exec', account, '--', ...r2Args]);
}

async function runPool(items, concurrency, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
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

  // 2. 按不可变版本目录高并发上传 dist/* 与 promo/*.webp 至 R2
  const directAuth = await resolveR2DirectAuth(account);
  const distDir = await safePath(project, 'dist');
  const distFiles = await walk(distDir, []);
  let totalBytes = 0;
  const uploadTasks = [];
  for (const file of distFiles) {
    const { size } = await stat(file);
    totalBytes += size;
    const rel = path.relative(distDir, file).split(path.sep).join('/');
    uploadTasks.push({ r2Key: `games/${app}/v${version}/${rel}`, localFile: file });
  }

  const thumb43 = await safePath(project, meta.thumbnails.landscape_4x3);
  const thumb11 = await safePath(project, meta.thumbnails.square_1x1);
  uploadTasks.push({ r2Key: `games/${app}/v${version}/promo/promo-512x384.webp`, localFile: thumb43 });
  uploadTasks.push({ r2Key: `games/${app}/v${version}/promo/promo-512x512.webp`, localFile: thumb11 });
  for (const screenName of ['screen-1.jpg', 'screen-2.jpg']) {
    const screenFile = path.join(project, 'promo', screenName);
    if (await exists(screenFile)) {
      uploadTasks.push({ r2Key: `games/${app}/v${version}/promo/${screenName}`, localFile: screenFile });
    }
  }

  const concurrency = directAuth ? R2_UPLOAD_CONCURRENCY : 4;
  await runPool(uploadTasks, concurrency, async (item) => {
    await runWranglerR2Put({
      account,
      bucket,
      r2Key: item.r2Key,
      localFile: item.localFile,
      directAuth,
    });
  });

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
