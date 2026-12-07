CREATE TABLE IF NOT EXISTS short_links (
  slug TEXT PRIMARY KEY,
  long_url TEXT NOT NULL,
  title TEXT,
  clicks INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS click_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  country TEXT,
  referrer TEXT,
  user_agent TEXT,
  clicked_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_click_logs_slug ON click_logs(slug);
