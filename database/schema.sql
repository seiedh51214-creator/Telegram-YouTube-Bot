CREATE TABLE IF NOT EXISTS bot_users (
  telegram_user_id TEXT PRIMARY KEY,
  first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS download_jobs (
  id TEXT PRIMARY KEY,
  telegram_user_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_file_id TEXT,
  media_type TEXT NOT NULL,
  status TEXT NOT NULL,
  chat_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_download_jobs_user_created
  ON download_jobs(telegram_user_id, created_at);

CREATE TABLE IF NOT EXISTS bot_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_user_id TEXT,
  event_type TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_bot_events_created
  ON bot_events(created_at);
