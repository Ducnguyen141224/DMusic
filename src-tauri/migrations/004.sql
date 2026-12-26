CREATE TABLE IF NOT EXISTS yt_watch_history (
  video_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  channel_id TEXT NOT NULL DEFAULT '',
  channel_name TEXT NOT NULL DEFAULT '',
  channel_avatar TEXT NOT NULL DEFAULT '',
  channel_verified INTEGER NOT NULL DEFAULT 0,
  thumbnail TEXT NOT NULL DEFAULT '',
  duration INTEGER NOT NULL DEFAULT 0,
  view_count INTEGER,
  published_text TEXT NOT NULL DEFAULT '',
  is_live INTEGER NOT NULL DEFAULT 0,
  progress_sec INTEGER NOT NULL DEFAULT 0,
  watched_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_yt_watch_history_time ON yt_watch_history(watched_at DESC);

CREATE TABLE IF NOT EXISTS yt_search_history (
  query TEXT PRIMARY KEY,
  searched_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_yt_search_history_time ON yt_search_history(searched_at DESC);

PRAGMA user_version = 4;
