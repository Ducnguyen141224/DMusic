CREATE TABLE tracks (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL,
  image TEXT NOT NULL, duration INTEGER NOT NULL, album TEXT NOT NULL,
  local_path TEXT UNIQUE
);
CREATE TABLE favorites (
  track_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE playlist_tracks (
  playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL, position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY(playlist_id, track_id), UNIQUE(playlist_id, position)
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
CREATE TABLE search_cache (key TEXT PRIMARY KEY, payload TEXT NOT NULL, saved_at INTEGER NOT NULL);
CREATE TABLE history (
  track_id TEXT PRIMARY KEY, last_played INTEGER NOT NULL DEFAULT (unixepoch()),
  play_count INTEGER NOT NULL DEFAULT 1
);
PRAGMA user_version = 1;
