CREATE TABLE IF NOT EXISTS play_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  played_at INTEGER NOT NULL DEFAULT (unixepoch()),
  listened_sec INTEGER NOT NULL DEFAULT 0,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  early_skip INTEGER NOT NULL DEFAULT 0,
  hour_bucket INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_play_events_track ON play_events(track_id, played_at DESC);
CREATE INDEX IF NOT EXISTS idx_play_events_time ON play_events(played_at DESC);
PRAGMA user_version = 3;
