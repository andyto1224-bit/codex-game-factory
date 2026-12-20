import { describe, expect, it } from 'vitest';
import worker from '../index';
import type { D1DatabaseLike, D1PreparedStatementLike, Env, R2BucketLike, R2ObjectBodyLike } from '../index';

function createMemoryHubEnv(): { env: Env; putR2: (key: string, text: string) => void } {
  const r2Store = new Map<string, string>();
  const gamesTable = new Map<string, Record<string, unknown>>();
  const releasesTable = new Map<string, Record<string, unknown>>();

  const bucket: R2BucketLike = {
    async get(key: string): Promise<R2ObjectBodyLike | null> {
      const content = r2Store.get(key);
      if (content === undefined) return null;
      const bytes = new TextEncoder().encode(content);
      return {
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
        httpEtag: `"etag-${key}"`,
        size: bytes.byteLength,
        writeHttpMetadata() { /* noop */ },
      };
    },
  };

  function makeStmt(sql: string, bound: unknown[] = []): D1PreparedStatementLike {
    return {
      bind(...values: unknown[]) {
        return makeStmt(sql, values);
      },
      async first<T>() {
        if (sql.includes('SELECT active_version, status FROM games')) {
          const slug = String(bound[0]);
          const row = gamesTable.get(slug);
          return (row ? ({ active_version: row.active_version, status: row.status } as T) : null);
        }
        if (sql.includes('SELECT slug, active_version, status, updated_at FROM games')) {
          const slug = String(bound[0]);
          const row = gamesTable.get(slug);
          return (row
            ? ({
                slug: row.slug,
                active_version: row.active_version,
                status: row.status,
                updated_at: row.updated_at,
              } as T)
            : null);
        }
        if (sql.includes('SELECT status FROM games')) {
          const slug = String(bound[0]);
          const row = gamesTable.get(slug);
          return (row ? ({ status: row.status } as T) : null);
        }
        if (sql.includes('SELECT slug FROM games')) {
          const slug = String(bound[0]);
          const row = gamesTable.get(slug);
          return (row ? ({ slug: row.slug } as T) : null);
        }
        if (sql.includes('SELECT active_version FROM games')) {
          const slug = String(bound[0]);
          const row = gamesTable.get(slug);
          return (row && row.status === 'published' ? ({ active_version: row.active_version } as T) : null);
        }
        if (sql.includes('SELECT version FROM game_releases')) {
          const key = `${String(bound[0])}@${String(bound[1])}`;
          const rel = releasesTable.get(key);
          return (rel ? ({ version: rel.version } as T) : null);
        }
        return null;
      },
      async all<T>() {
        if (sql.includes('FROM game_releases')) {
          const slug = String(bound[0]);
          const rows = [...releasesTable.values()].filter((r) => r.slug === slug);
          return { results: rows as T[] };
        }
        const rows = [...gamesTable.values()].filter((r) => r.status === 'published');
        return { results: rows as T[] };
      },
      async run() {
        if (sql.includes('INSERT INTO games')) {
          const slug = String(bound[0]);
          gamesTable.set(slug, {
            slug,
            title: bound[1],
            category: bound[2],
            tags_json: bound[3],
            width: bound[4],
            height: bound[5],
            orientation: bound[6],
            active_version: bound[7],
            seo_variants_json: bound[8],
            portal_article_json: bound[9],
            locales_json: bound[10],
            status: 'published',
            created_at: bound[11],
            updated_at: bound[11],
          });
        } else if (sql.includes('INSERT INTO game_releases')) {
          const key = `${String(bound[0])}@${String(bound[1])}`;
          releasesTable.set(key, {
            slug: bound[0],
            version: bound[1],
            files_count: bound[2],
            total_bytes: bound[3],
            published_at: bound[4],
          });
        } else if (sql.includes('UPDATE games SET active_version')) {
          const existing = gamesTable.get(String(bound[2]));
          if (existing) {
            existing.active_version = bound[0];
            existing.updated_at = bound[1];
          }
        } else if (sql.includes('UPDATE games SET status')) {
          const existing = gamesTable.get(String(bound[2]));
          if (existing) {
            existing.status = bound[0];
            existing.updated_at = bound[1];
          }
        }
        return { success: true };
      },
    };
  }

  const db: D1DatabaseLike = {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch(statements: D1PreparedStatementLike[]) {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };

  return {
    env: {
      GAMES_BUCKET: bucket,
      CATALOG_DB: db,
      DEFAULT_PORTAL_ORIGIN: 'https://www.rosgames.com',
      ALLOWED_FRAME_ANCESTORS: "'self' https://rosgames.com https://*.rosgames.com",
      ADMIN_API_TOKEN: 'secret-admin-token',
      FEED_API_TOKEN: 'secret-feed-token',
    },
    putR2(key: string, text: string) {
      r2Store.set(key, text);
    },
  };
}

describe('Game Hub Cloudflare Worker', () => {
  it('upserts releases, serves same-origin /g/:slug/* with immutable caching & CSP, differentiates multi-site SEO feeds, and rolls back in 1 step', async () => {
    const { env, putR2 } = createMemoryHubEnv();
    putR2('games/fruit-parfait-2048/v1.0.0/index.html', '<html><body>v1.0.0</body></html>');
    putR2('games/fruit-parfait-2048/v1.1.0/index.html', '<html><body>v1.1.0</body></html>');
    putR2('games/fruit-parfait-2048/v1.1.0/assets/app.js', 'console.log("v1.1.0")');

    // 未授权管理请求必须 401 拒绝
    const unauth = await worker.fetch(new Request('https://www.rosgames.com/api/v1/admin/upsert-game', { method: 'POST', body: '{}' }), env);
    expect(unauth.status).toBe(401);

    // 注册 v1.0.0 再升级至 v1.1.0
    for (const ver of ['1.0.0', '1.1.0']) {
      const res = await worker.fetch(
        new Request('https://www.rosgames.com/api/v1/admin/upsert-game', {
          method: 'POST',
          headers: { authorization: 'Bearer secret-admin-token', 'content-type': 'application/json' },
          body: JSON.stringify({
            slug: 'fruit-parfait-2048',
            title: 'Fruit Parfait 2048',
            category: 'Puzzle',
            tags: ['2048', 'fruit', 'puzzle'],
            version: ver,
            seoVariants: [
              'Variant Alpha description exclusively hashed for portal one.',
              'Variant Beta description crafted differently for portal two.',
              'Variant Gamma description tailored uniquely for portal three.',
            ],
            portalArticle: {
              overview: 'Rich overview text.',
              controls: 'Mouse or Spacebar.',
              tips: ['Tip one', 'Tip two', 'Tip three'],
              faq: [{ question: 'Free?', answer: 'Yes, free in browser.' }],
            },
          }),
        }),
        env,
      );
      expect(res.status).toBe(200);
    }

    // 无尾斜杠访问 /g/fruit-parfait-2048 与版本化 /g/fruit-parfait-2048/v1.1.0 均必须 301 重定向补齐尾斜杠以保护相对资源路径
    const redirectRes = await worker.fetch(new Request('https://www.rosgames.com/g/fruit-parfait-2048'), env);
    expect(redirectRes.status).toBe(301);
    expect(redirectRes.headers.get('location')).toBe('https://www.rosgames.com/g/fruit-parfait-2048/');
    const verRedirectRes = await worker.fetch(new Request('https://www.rosgames.com/g/fruit-parfait-2048/v1.1.0'), env);
    expect(verRedirectRes.status).toBe(301);
    expect(verRedirectRes.headers.get('location')).toBe('https://www.rosgames.com/g/fruit-parfait-2048/v1.1.0/');

    // 动态指针路径返回当前活跃版本 v1.1.0 并附带 CSP frame-ancestors
    const liveHtml = await worker.fetch(new Request('https://www.rosgames.com/g/fruit-parfait-2048/index.html'), env);
    expect(liveHtml.status).toBe(200);
    expect(await liveHtml.text()).toContain('v1.1.0');
    expect(liveHtml.headers.get('content-security-policy')).toContain('frame-ancestors');

    // 显式版本化静态资源返回 1 年 immutable 强缓存头
    const versionedJs = await worker.fetch(new Request('https://www.rosgames.com/g/fruit-parfait-2048/v1.1.0/assets/app.js'), env);
    expect(versionedJs.status).toBe(200);
    expect(versionedJs.headers.get('cache-control')).toContain('immutable');

    // 不同站点拉取 Feed API：自动拼装各自同源 /g/ URL 且包含富文本攻略 HTML
    const feedRos = await (await worker.fetch(new Request('https://www.rosgames.com/api/v1/feed?site=https://www.rosgames.com&token=secret-feed-token'), env)).json() as { games: { url: string; article_html: string }[] };
    const feedSub = await (await worker.fetch(new Request('https://www.rosgames.com/api/v1/feed?site=https://www.puzzlearcade.com&token=secret-feed-token'), env)).json() as { games: { url: string }[] };
    expect(feedRos.games[0]?.url).toBe('https://www.rosgames.com/g/fruit-parfait-2048/index.html');
    expect(feedSub.games[0]?.url).toBe('https://www.puzzlearcade.com/g/fruit-parfait-2048/index.html');
    expect(feedRos.games[0]?.article_html).toContain('<h2>Frequently Asked Questions</h2>');

    // 秒级无损回滚至 v1.0.0：门户无需改 URL，立刻读到 v1.0.0
    const rbRes = await worker.fetch(
      new Request('https://www.rosgames.com/api/v1/admin/rollback', {
        method: 'POST',
        headers: { authorization: 'Bearer secret-admin-token', 'content-type': 'application/json' },
        body: JSON.stringify({ slug: 'fruit-parfait-2048', targetVersion: '1.0.0' }),
      }),
      env,
    );
    expect(rbRes.status).toBe(200);
    const afterRollback = await worker.fetch(new Request('https://www.rosgames.com/g/fruit-parfait-2048/index.html'), env);
    expect(await afterRollback.text()).toContain('v1.0.0');

    // 查询线上已发布版本列表（供 publish-hub 不可变版本防覆盖锁使用）
    const infoRes = await (
      await worker.fetch(
        new Request('https://www.rosgames.com/api/v1/admin/game-info?slug=fruit-parfait-2048', {
          headers: { authorization: 'Bearer secret-admin-token' },
        }),
        env,
      )
    ).json() as { exists: boolean; releases: { version: string }[] };
    expect(infoRes.exists).toBe(true);
    expect(infoRes.releases.map((r) => r.version).sort()).toEqual(['1.0.0', '1.1.0']);

    // 秒级紧急下架（DMCA / 严重故障应急开关）：Feed 自动剔除，/g/:slug/index.html 与版本化 HTML 立即返回 410 Gone
    const disableRes = await worker.fetch(
      new Request('https://www.rosgames.com/api/v1/admin/set-status', {
        method: 'POST',
        headers: { authorization: 'Bearer secret-admin-token', 'content-type': 'application/json' },
        body: JSON.stringify({ slug: 'fruit-parfait-2048', status: 'disabled', reason: 'emergency-maintenance' }),
      }),
      env,
    );
    expect(disableRes.status).toBe(200);
    const blockedLive = await worker.fetch(new Request('https://www.rosgames.com/g/fruit-parfait-2048/index.html'), env);
    expect(blockedLive.status).toBe(410);
    const blockedVerHtml = await worker.fetch(new Request('https://www.rosgames.com/g/fruit-parfait-2048/v1.1.0/index.html'), env);
    expect(blockedVerHtml.status).toBe(410);
    const feedAfterDisable = await (await worker.fetch(new Request('https://www.rosgames.com/api/v1/feed?token=secret-feed-token'), env)).json() as { count: number };
    expect(feedAfterDisable.count).toBe(0);

    // 秒级恢复上架
    const enableRes = await worker.fetch(
      new Request('https://www.rosgames.com/api/v1/admin/set-status', {
        method: 'POST',
        headers: { authorization: 'Bearer secret-admin-token', 'content-type': 'application/json' },
        body: JSON.stringify({ slug: 'fruit-parfait-2048', status: 'published' }),
      }),
      env,
    );
    expect(enableRes.status).toBe(200);
    const restoredLive = await worker.fetch(new Request('https://www.rosgames.com/g/fruit-parfait-2048/index.html'), env);
    expect(restoredLive.status).toBe(200);
  });
});
