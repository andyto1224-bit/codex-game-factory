/**
 * ROSGames / Multi-Site Game Distribution Hub Worker
 *
 * 双核心职责：
 * 1. 同源静态游戏网关 (`GET /g/:slug/*` 与 `GET /g/portal-bridge.js`)：
 *    - 挂载在 `rosgames.com/g/*`（及旗下任意分站 `siteB.com/g/*`），浏览器识别为 100% 第一方同源，彻底根治 iOS Safari 7 天清档与站群关联脚印；
 *    - 支持不可变版本号路径 `/g/:slug/v1.1.0/*`（1 年 immutable 边缘强缓存，节省 >99% R2 Class B 读取）与动态指针路径 `/g/:slug/*`（1 秒全网无损回滚）；
 *    - 支持 `ENABLE_HOTFIX_INJECT=true` 时通过流式 HTMLRewriter 为上万款老游戏免重编注入 `/g/hotfix.js` 热补丁。
 * 2. 多站点目录增量同步与版本管理 API (`/api/v1/*`)：
 *    - `GET /api/v1/feed`：兼容 CloudArcade Custom JSON Feed 自动采集，按请求站点动态返回本站同源 URL、哈希分配的差异化 SEO 简介、300+ 词原创详情页攻略文章与 Drip-Feed 分页游标；
 *    - `POST /api/v1/admin/upsert-game` & `POST /api/v1/admin/rollback`：Bearer Token 鉴权的原子发布与 1 秒版本回滚接口。
 */

export interface R2ObjectBodyLike {
  readonly body: ReadableStream<Uint8Array>;
  readonly httpEtag: string;
  readonly size: number;
  writeHttpMetadata(headers: Headers): void;
}

export interface R2BucketLike {
  get(key: string): Promise<R2ObjectBodyLike | null>;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
}

export interface HTMLRewriterElementLike {
  append(content: string, options?: { html?: boolean }): void;
}

export interface HTMLRewriterLike {
  on(selector: string, handlers: { element(el: HTMLRewriterElementLike): void }): HTMLRewriterLike;
  transform(response: Response): Response;
}

declare const HTMLRewriter: { new (): HTMLRewriterLike } | undefined;

export interface Env {
  GAMES_BUCKET: R2BucketLike;
  CATALOG_DB: D1DatabaseLike;
  DEFAULT_PORTAL_ORIGIN?: string;
  ALLOWED_FRAME_ANCESTORS?: string;
  ENABLE_HOTFIX_INJECT?: string;
  ADMIN_API_TOKEN?: string;
  FEED_API_TOKEN?: string;
}

interface GameRow {
  slug: string;
  title: string;
  category: string;
  tags_json: string;
  width: number;
  height: number;
  orientation: string;
  active_version: string;
  seo_variants_json: string;
  portal_article_json: string;
  locales_json: string;
  status: string;
  created_at: string;
  updated_at: string;
}

interface PortalArticle {
  overview?: string;
  controls?: string;
  tips?: string[];
  faq?: { question: string; answer: string }[];
}

const MIME_MAP: Readonly<Record<string, string>> = {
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

function guessContentType(key: string): string {
  const lower = key.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return 'application/octet-stream';
  return MIME_MAP[lower.slice(dot)] ?? 'application/octet-stream';
}

function stableHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderRichArticleHtml(article: PortalArticle): string {
  const parts: string[] = [];
  if (article.overview) {
    parts.push(`<h2>About This Game</h2><p>${escapeHtml(article.overview)}</p>`);
  }
  if (article.controls) {
    parts.push(`<h2>How to Play &amp; Controls</h2><p>${escapeHtml(article.controls)}</p>`);
  }
  if (Array.isArray(article.tips) && article.tips.length > 0) {
    parts.push(`<h2>Tips &amp; Strategies</h2><ul>${article.tips.map((tip) => `<li>${escapeHtml(tip)}</li>`).join('')}</ul>`);
  }
  if (Array.isArray(article.faq) && article.faq.length > 0) {
    parts.push(
      `<h2>Frequently Asked Questions</h2>${article.faq
        .map((item) => `<h3>${escapeHtml(item.question)}</h3><p>${escapeHtml(item.answer)}</p>`)
        .join('')}`,
    );
  }
  return parts.join('\n');
}

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(`${JSON.stringify(body, null, 2)}\n`, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function verifyBearerOrQueryToken(request: Request, url: URL, expected: string | undefined): boolean {
  if (!expected) return false;
  const auth = request.headers.get('authorization') ?? '';
  if (auth.startsWith('Bearer ') && auth.slice(7).trim() === expected) return true;
  const queryToken = url.searchParams.get('token');
  return Boolean(queryToken && queryToken === expected);
}

function sanitizeSiteOrigin(rawSite: string | null, fallbackOrigin: string): { siteKey: string; origin: string } {
  if (!rawSite || !rawSite.trim()) {
    const cleanFallback = fallbackOrigin.replace(/\/+$/, '');
    return { siteKey: new URL(cleanFallback).hostname.toLowerCase(), origin: cleanFallback };
  }
  const trimmed = rawSite.trim();
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    return { siteKey: parsed.hostname.replace(/^www\./i, '').toLowerCase(), origin: parsed.origin };
  } catch {
    const cleanFallback = fallbackOrigin.replace(/\/+$/, '');
    return { siteKey: 'default', origin: cleanFallback };
  }
}

async function serveR2Object(
  request: Request,
  env: Env,
  r2Key: string,
  cacheControl: string,
  injectHotfix: boolean,
): Promise<Response> {
  const object = await env.GAMES_BUCKET.get(r2Key);
  if (!object) {
    return new Response('Not Found', { status: 404 });
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has('content-type')) {
    headers.set('content-type', guessContentType(r2Key));
  }
  headers.set('etag', object.httpEtag);
  headers.set('cache-control', cacheControl);
  headers.set('x-content-type-options', 'nosniff');
  if (r2Key.endsWith('.html')) {
    headers.set('x-robots-tag', 'noindex, nofollow');
  }

  const ancestors = env.ALLOWED_FRAME_ANCESTORS?.trim() || "'self' https://rosgames.com https://*.rosgames.com";
  headers.set('content-security-policy', `frame-ancestors ${ancestors};`);

  if (request.headers.get('if-none-match') === object.httpEtag) {
    return new Response(null, { status: 304, headers });
  }

  const response = new Response(object.body, { status: 200, headers });
  if (injectHotfix && r2Key.endsWith('/index.html') && typeof HTMLRewriter !== 'undefined') {
    return new HTMLRewriter()
      .on('head', {
        element(el) {
          el.append('<script src="/g/hotfix.js"></script>', { html: true });
        },
      })
      .transform(response);
  }
  return response;
}

async function handleGameGateway(request: Request, url: URL, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  // 1. 全局共享运行时脚本 (/g/portal-bridge.js 与 /g/hotfix.js)
  if (url.pathname === '/g/portal-bridge.js') {
    return serveR2Object(request, env, '_runtime/portal-bridge.js', 'public, max-age=3600, s-maxage=86400', false);
  }
  if (url.pathname === '/g/hotfix.js') {
    const patch = await env.GAMES_BUCKET.get('_runtime/hotfix.js');
    if (!patch) {
      return new Response('/* no active hotfix */\n', {
        status: 200,
        headers: {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'public, max-age=300, s-maxage=600',
        },
      });
    }
    return serveR2Object(request, env, '_runtime/hotfix.js', 'public, max-age=300, s-maxage=600', false);
  }

  // 2. 解析 /g/:slug/...
  const rest = url.pathname.slice(3); // 去掉 '/g/'
  if (!rest || rest.includes('..')) {
    return new Response('Bad Request', { status: 400 });
  }

  const slashIdx = rest.indexOf('/');
  if (slashIdx === -1) {
    // 访问 /g/<slug> 无尾斜杠时强制 301 到 /g/<slug>/，保证游戏内 ./assets/... 相对路径解析正确
    const redirectUrl = new URL(url.toString());
    redirectUrl.pathname = `/g/${rest}/`;
    return Response.redirect(redirectUrl.toString(), 301);
  }

  const slug = rest.slice(0, slashIdx);
  if (!/^[a-z_][a-z0-9_-]{0,63}$/.test(slug)) {
    return new Response('Invalid Game Slug', { status: 400 });
  }
  const subPath = rest.slice(slashIdx + 1) || 'index.html';

  // 3. 门户缩略图与详情页实机宣传图直出 (/g/:slug/promo-512x384.webp | promo-512x512.webp | screen-1.jpg | screen-2.jpg)
  if (
    subPath === 'promo-512x384.webp' ||
    subPath === 'promo-512x512.webp' ||
    subPath === 'screen-1.jpg' ||
    subPath === 'screen-2.jpg'
  ) {
    const row = await env.CATALOG_DB
      .prepare('SELECT active_version FROM games WHERE slug = ?1 AND status = ?2')
      .bind(slug, 'published')
      .first<{ active_version: string }>();
    if (!row) return new Response('Game Not Found', { status: 404 });
    return serveR2Object(
      request,
      env,
      `games/${slug}/v${row.active_version}/promo/${subPath}`,
      'public, max-age=86400, s-maxage=604800',
      false,
    );
  }

  const injectHotfix = env.ENABLE_HOTFIX_INJECT === 'true';

  // 4. 显式不可变版本路径 (/g/:slug/v1.1.0/...) -> 支持秒级紧急下架拦截；常态下 1 年 immutable 强缓存
  const versionMatch = subPath.match(/^v([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)(?:\/(.*))?$/);
  if (versionMatch) {
    const version = versionMatch[1];
    if (versionMatch[2] === undefined) {
      const redirectUrl = new URL(url.toString());
      redirectUrl.pathname = `/g/${slug}/v${version}/`;
      return Response.redirect(redirectUrl.toString(), 301);
    }
    const innerFile = versionMatch[2] || 'index.html';
    const isHtml = innerFile.endsWith('.html');
    if (isHtml) {
      const statusRow = await env.CATALOG_DB
        .prepare('SELECT status FROM games WHERE slug = ?1')
        .bind(slug)
        .first<{ status: string }>();
      if (statusRow && statusRow.status !== 'published') {
        return new Response('Game Temporarily Unavailable', {
          status: 410,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
        });
      }
    }
    const cacheHeader = isHtml
      ? 'public, max-age=60, s-maxage=300'
      : 'public, max-age=31536000, s-maxage=31536000, immutable';
    return serveR2Object(request, env, `games/${slug}/v${version}/${innerFile}`, cacheHeader, injectHotfix);
  }

  // 5. 动态活跃版本路径 (/g/:slug/index.html 及相对静态资源) -> 支持 D1 改指针 1 秒全网无损回滚与紧急下架
  const statusCheck = await env.CATALOG_DB
    .prepare('SELECT active_version, status FROM games WHERE slug = ?1')
    .bind(slug)
    .first<{ active_version: string; status: string }>();
  if (!statusCheck) {
    return new Response('Game Not Found', { status: 404 });
  }
  if (statusCheck.status !== 'published') {
    return new Response('Game Temporarily Unavailable', {
      status: 410,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  const row = statusCheck;
  const isEntryHtml = subPath.endsWith('.html');
  const cacheHeader = isEntryHtml
    ? 'public, max-age=60, s-maxage=120'
    : 'public, max-age=86400, s-maxage=2592000';
  return serveR2Object(request, env, `games/${slug}/v${row.active_version}/${subPath}`, cacheHeader, injectHotfix);
}

async function handleFeedApi(request: Request, url: URL, env: Env): Promise<Response> {
  if (env.FEED_API_TOKEN && !verifyBearerOrQueryToken(request, url, env.FEED_API_TOKEN)) {
    return jsonResponse({ error: 'Unauthorized feed access' }, 401);
  }

  const defaultOrigin = env.DEFAULT_PORTAL_ORIGIN || 'https://www.rosgames.com';
  const { siteKey, origin } = sanitizeSiteOrigin(url.searchParams.get('site'), defaultOrigin);
  const category = url.searchParams.get('category');
  const updatedAfter = url.searchParams.get('updated_after');
  const locale = url.searchParams.get('locale');
  const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit') ?? '50') || 50));
  const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
  const offset = (page - 1) * limit;
  const rawOrder = (url.searchParams.get('order') ?? '').toLowerCase();
  const orderDir = rawOrder === 'asc' || (rawOrder !== 'desc' && Boolean(updatedAfter)) ? 'ASC' : 'DESC';

  const clauses = ['status = ?1'];
  const params: unknown[] = ['published'];
  if (category) {
    params.push(category);
    clauses.push(`category = ?${params.length}`);
  }
  if (updatedAfter) {
    params.push(updatedAfter);
    clauses.push(`updated_at > ?${params.length}`);
  }
  params.push(limit, offset);

  const sql = `SELECT * FROM games WHERE ${clauses.join(' AND ')} ORDER BY updated_at ${orderDir} LIMIT ?${params.length - 1} OFFSET ?${params.length}`;
  const { results } = await env.CATALOG_DB.prepare(sql).bind(...params).all<GameRow>();

  const games = results.map((row) => {
    let variants: string[] = [];
    let article: PortalArticle = {};
    let tags: string[] = [];
    let locales: Record<string, { title?: string; shortDescription?: string }> = {};
    try { variants = JSON.parse(row.seo_variants_json) as string[]; } catch { /* noop */ }
    try { article = JSON.parse(row.portal_article_json) as PortalArticle; } catch { /* noop */ }
    try { tags = JSON.parse(row.tags_json) as string[]; } catch { /* noop */ }
    try { locales = JSON.parse(row.locales_json) as Record<string, { title?: string; shortDescription?: string }>; } catch { /* noop */ }

    const variantIndex = variants.length > 0 ? stableHash(`${siteKey}:${row.slug}`) % variants.length : 0;
    const localized = locale ? locales[locale] : undefined;
    const chosenSummary = localized?.shortDescription ?? variants[variantIndex] ?? article.overview ?? row.title;
    const chosenTitle = localized?.title ?? row.title;

    // 兼容 CloudArcade Custom JSON Importer 标准字段（含 is_mobile="1" 与 source）及多站富文本攻略
    return {
      id: row.slug,
      slug: row.slug,
      title: chosenTitle,
      description: chosenSummary,
      instructions: article.controls ?? '',
      article_html: renderRichArticleHtml(article),
      portal_article: article,
      category: row.category,
      tags: tags.join(','),
      tag_list: tags,
      width: row.width,
      height: row.height,
      orientation: row.orientation,
      is_mobile: '1',
      source: 'self',
      version: row.active_version,
      // 返回门户站自身的同源 /g/<slug>/ 入口（支持 1 秒无损版本切换与第一方存档）
      url: `${origin}/g/${row.slug}/index.html`,
      versioned_url: `${origin}/g/${row.slug}/v${row.active_version}/index.html`,
      thumb_1: `${origin}/g/${row.slug}/promo-512x384.webp`,
      thumb_2: `${origin}/g/${row.slug}/promo-512x512.webp`,
      screen_1: `${origin}/g/${row.slug}/screen-1.jpg`,
      screen_2: `${origin}/g/${row.slug}/screen-2.jpg`,
      locales,
      updated_at: row.updated_at,
    };
  });

  // ?format=cloudarcade 直接返回顶层 JSON 数组 [...]，100% 零代码兼容 CloudArcade 原生 JSON Importer 插件！
  if ((url.searchParams.get('format') ?? '').toLowerCase() === 'cloudarcade') {
    const richDesc = url.searchParams.get('rich') !== '0';
    const caList = games.map((g) => ({
      ...g,
      description: richDesc && g.article_html ? `${g.description}\n\n${g.article_html}` : g.description,
    }));
    return jsonResponse(caList);
  }

  return jsonResponse({
    site: siteKey,
    origin,
    page,
    limit,
    count: games.length,
    next_updated_after: games.length > 0 ? games[games.length - 1]?.updated_at : updatedAfter ?? null,
    games,
  });
}

interface UpsertGamePayload {
  slug?: unknown;
  title?: unknown;
  category?: unknown;
  tags?: unknown;
  width?: unknown;
  height?: unknown;
  orientation?: unknown;
  version?: unknown;
  seoVariants?: unknown;
  portalArticle?: unknown;
  locales?: unknown;
  filesCount?: unknown;
  totalBytes?: unknown;
}

async function handleAdminUpsert(request: Request, url: URL, env: Env): Promise<Response> {
  if (!verifyBearerOrQueryToken(request, url, env.ADMIN_API_TOKEN)) {
    return jsonResponse({ error: 'Unauthorized admin request' }, 401);
  }
  const body = (await request.json()) as UpsertGamePayload;
  const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const category = typeof body.category === 'string' ? body.category.trim() : 'Casual';
  const version = typeof body.version === 'string' ? body.version.trim() : '';
  if (!/^[a-z_][a-z0-9_-]{0,63}$/.test(slug) || !title || !version) {
    return jsonResponse({ error: 'Invalid slug, title or version' }, 400);
  }

  const now = new Date().toISOString();
  const width = typeof body.width === 'number' && body.width > 0 ? Math.floor(body.width) : 1280;
  const height = typeof body.height === 'number' && body.height > 0 ? Math.floor(body.height) : 720;
  const orientation = body.orientation === 'portrait' ? 'portrait' : 'landscape';
  const tagsJson = JSON.stringify(Array.isArray(body.tags) ? body.tags : []);
  const variantsJson = JSON.stringify(Array.isArray(body.seoVariants) ? body.seoVariants : []);
  const articleJson = JSON.stringify(body.portalArticle && typeof body.portalArticle === 'object' ? body.portalArticle : {});
  const localesJson = JSON.stringify(body.locales && typeof body.locales === 'object' ? body.locales : {});
  const filesCount = typeof body.filesCount === 'number' ? Math.floor(body.filesCount) : 0;
  const totalBytes = typeof body.totalBytes === 'number' ? Math.floor(body.totalBytes) : 0;

  await env.CATALOG_DB.batch([
    env.CATALOG_DB.prepare(
      `INSERT INTO games (slug, title, category, tags_json, width, height, orientation, active_version, seo_variants_json, portal_article_json, locales_json, status, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'published', ?12, ?12)
       ON CONFLICT(slug) DO UPDATE SET
         title = excluded.title,
         category = excluded.category,
         tags_json = excluded.tags_json,
         width = excluded.width,
         height = excluded.height,
         orientation = excluded.orientation,
         active_version = excluded.active_version,
         seo_variants_json = excluded.seo_variants_json,
         portal_article_json = excluded.portal_article_json,
         locales_json = excluded.locales_json,
         status = 'published',
         updated_at = excluded.updated_at`,
    ).bind(slug, title, category, tagsJson, width, height, orientation, version, variantsJson, articleJson, localesJson, now),
    env.CATALOG_DB.prepare(
      `INSERT INTO game_releases (slug, version, files_count, total_bytes, published_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(slug, version) DO UPDATE SET
         files_count = excluded.files_count,
         total_bytes = excluded.total_bytes,
         published_at = excluded.published_at`,
    ).bind(slug, version, filesCount, totalBytes, now),
  ]);

  return jsonResponse({ ok: true, slug, activeVersion: version, updatedAt: now });
}

async function handleAdminRollback(request: Request, url: URL, env: Env): Promise<Response> {
  if (!verifyBearerOrQueryToken(request, url, env.ADMIN_API_TOKEN)) {
    return jsonResponse({ error: 'Unauthorized admin request' }, 401);
  }
  const body = (await request.json()) as { slug?: unknown; targetVersion?: unknown };
  const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  const targetVersion = typeof body.targetVersion === 'string' ? body.targetVersion.trim() : '';
  if (!slug || !targetVersion) {
    return jsonResponse({ error: 'Required: slug and targetVersion' }, 400);
  }
  const existingRelease = await env.CATALOG_DB
    .prepare('SELECT version FROM game_releases WHERE slug = ?1 AND version = ?2')
    .bind(slug, targetVersion)
    .first<{ version: string }>();
  if (!existingRelease) {
    return jsonResponse({ error: `Release v${targetVersion} not found for ${slug}` }, 404);
  }
  const now = new Date().toISOString();
  await env.CATALOG_DB
    .prepare('UPDATE games SET active_version = ?1, updated_at = ?2 WHERE slug = ?3')
    .bind(targetVersion, now, slug)
    .run();
  return jsonResponse({ ok: true, slug, rolledBackTo: targetVersion, updatedAt: now });
}

async function handleAdminGameInfo(request: Request, url: URL, env: Env): Promise<Response> {
  if (!verifyBearerOrQueryToken(request, url, env.ADMIN_API_TOKEN)) {
    return jsonResponse({ error: 'Unauthorized admin request' }, 401);
  }
  const slug = (url.searchParams.get('slug') ?? '').trim();
  if (!slug) {
    return jsonResponse({ error: 'Required query param: slug' }, 400);
  }
  const game = await env.CATALOG_DB
    .prepare('SELECT slug, active_version, status, updated_at FROM games WHERE slug = ?1')
    .bind(slug)
    .first<{ slug: string; active_version: string; status: string; updated_at: string }>();
  const { results: releases } = await env.CATALOG_DB
    .prepare('SELECT version, files_count, total_bytes, published_at FROM game_releases WHERE slug = ?1 ORDER BY published_at DESC')
    .bind(slug)
    .all<{ version: string; files_count: number; total_bytes: number; published_at: string }>();
  return jsonResponse({
    exists: Boolean(game),
    game: game ?? null,
    releases,
  });
}

async function handleAdminSetStatus(request: Request, url: URL, env: Env): Promise<Response> {
  if (!verifyBearerOrQueryToken(request, url, env.ADMIN_API_TOKEN)) {
    return jsonResponse({ error: 'Unauthorized admin request' }, 401);
  }
  const body = (await request.json()) as { slug?: unknown; status?: unknown; reason?: unknown };
  const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  const status = body.status === 'published' || body.status === 'disabled' ? body.status : '';
  if (!slug || !status) {
    return jsonResponse({ error: "Required: slug and status ('published' | 'disabled')" }, 400);
  }
  const existing = await env.CATALOG_DB
    .prepare('SELECT slug FROM games WHERE slug = ?1')
    .bind(slug)
    .first<{ slug: string }>();
  if (!existing) {
    return jsonResponse({ error: `Game not found: ${slug}` }, 404);
  }
  const now = new Date().toISOString();
  await env.CATALOG_DB
    .prepare('UPDATE games SET status = ?1, updated_at = ?2 WHERE slug = ?3')
    .bind(status, now, slug)
    .run();
  return jsonResponse({
    ok: true,
    slug,
    status,
    reason: typeof body.reason === 'string' ? body.reason : null,
    updatedAt: now,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/v1/health') {
      return jsonResponse({ ok: true, service: 'rosgames-game-hub' });
    }
    if (url.pathname === '/api/v1/feed' && request.method === 'GET') {
      return handleFeedApi(request, url, env);
    }
    if (url.pathname === '/api/v1/admin/game-info' && request.method === 'GET') {
      return handleAdminGameInfo(request, url, env);
    }
    if (url.pathname === '/api/v1/admin/upsert-game' && request.method === 'POST') {
      return handleAdminUpsert(request, url, env);
    }
    if (url.pathname === '/api/v1/admin/rollback' && request.method === 'POST') {
      return handleAdminRollback(request, url, env);
    }
    if (url.pathname === '/api/v1/admin/set-status' && request.method === 'POST') {
      return handleAdminSetStatus(request, url, env);
    }
    if (url.pathname === '/g' || url.pathname.startsWith('/g/')) {
      return handleGameGateway(request, url, env);
    }
    return new Response('Not Found', { status: 404 });
  },
};
