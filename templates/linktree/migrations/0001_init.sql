CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY,
  handle TEXT,
  title TEXT,
  bio TEXT,
  avatar_path TEXT,
  theme TEXT
);

CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  icon TEXT,
  position INTEGER NOT NULL,
  is_active INTEGER DEFAULT 1,
  clicks INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS click_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER NOT NULL,
  referrer TEXT,
  country TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_links_position ON links(position);
CREATE INDEX IF NOT EXISTS idx_click_events_link_id ON click_events(link_id);
