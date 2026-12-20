CREATE TABLE IF NOT EXISTS subscriptions (
  channel_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  handle TEXT NOT NULL DEFAULT '',
  subscribed_at INTEGER NOT NULL DEFAULT (unixepoch())
);
PRAGMA user_version = 2;
