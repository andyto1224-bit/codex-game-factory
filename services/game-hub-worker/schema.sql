-- ROSGames / Multi-Site Game Distribution Hub (Cloudflare D1 Schema)
-- 支持 1 ~ 100,000+ 款游戏增量同步、不可变版本指针秒级回滚、多站差异化 SEO 文案与多语言扩展

CREATE TABLE IF NOT EXISTS games (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  width INTEGER NOT NULL DEFAULT 1280,
  height INTEGER NOT NULL DEFAULT 720,
  orientation TEXT NOT NULL DEFAULT 'landscape',
  active_version TEXT NOT NULL,
  seo_variants_json TEXT NOT NULL DEFAULT '[]',
  portal_article_json TEXT NOT NULL DEFAULT '{}',
  locales_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'published',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_releases (
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  files_count INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  published_at TEXT NOT NULL,
  PRIMARY KEY (slug, version)
);

CREATE INDEX IF NOT EXISTS idx_games_status_updated ON games (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_games_category_status ON games (category, status, updated_at DESC);
