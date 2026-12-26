use std::{
    collections::HashSet,
    io::{self, Write},
    path::Path,
    sync::{Mutex, MutexGuard},
};

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::model::{
    remote_track_id, safe_artwork, valid_channel_id, valid_id, valid_track_id, AppError,
    Library, Playlist, Result, Subscription, Track,
};
use crate::youtube::YtVideo;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct YtHistoryItem {
    #[serde(flatten)]
    pub video: YtVideo,
    pub progress_sec: u32,
    pub watched_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct YtSearchHistoryItem {
    pub query: String,
    pub searched_at: i64,
}

pub struct Store(Mutex<Connection>);

#[cfg(test)]
mod tests;
#[cfg(test)]
mod history_cache_tests;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LibraryAction {
    Favorite {
        id: String,
        enabled: bool,
    },
    Create {
        name: String,
        #[serde(default)]
        tracks: Vec<String>,
    },
    Rename {
        id: String,
        name: String,
    },
    Delete {
        id: String,
    },
    Add {
        playlist: String,
        track: String,
    },
    Remove {
        playlist: String,
        track: String,
    },
    Move {
        playlist: String,
        track: String,
        offset: i32,
    },
}

#[derive(Serialize, Deserialize)]
pub struct Backup {
    version: u32,
    #[serde(flatten)]
    library: Library,
    #[serde(default)]
    subscriptions: Vec<Subscription>,
}

// Raw UTF-8 file size (including whitespace/BOM), shared by native import and export.
const MAX_BACKUP_BYTES: usize = 16 * 1024 * 1024;

impl Backup {
    fn validate(&self) -> Result<()> {
        if self.version != 1
            || self.library.playlists.len() > 500
            || self.library.favorites.len() > 10_000
            || self.library.tracks.len() > 10_000
            || self.subscriptions.len() > 2000
        {
            return Err(AppError::InvalidInput);
        }
        for track in &self.library.tracks {
            if !remote_track_id(&track.id)
                || track.title.trim().is_empty()
                || track.title.len() > 512
                || track.artist.len() > 512
                || track.album.len() > 512
                || track.image.len() > 2048
                || (!track.image.is_empty() && !safe_artwork(&track.image))
            {
                return Err(AppError::InvalidInput);
            }
        }
        for playlist in &self.library.playlists {
            if !valid_id(&playlist.id, 64) || playlist.ids.len() > 10_000 {
                return Err(AppError::InvalidInput);
            }
            validate_name(&playlist.name)?;
        }
        for sub in &self.subscriptions {
            let handle = sub.handle.trim();
            if !valid_channel_id(&sub.channel_id)
                || (!sub.avatar.is_empty() && (sub.avatar.len() > 2048 || !safe_artwork(&sub.avatar)))
                || handle.chars().count() > 80
                || handle.chars().any(char::is_control)
            {
                return Err(AppError::InvalidInput);
            }
            validate_name(&sub.name)?;
        }
        Ok(())
    }

    pub fn document(&self) -> Result<Vec<u8>> {
        // Stop while serializing, not after allocating an arbitrarily large JSON document.
        struct BoundedBytes(Vec<u8>);
        impl Write for BoundedBytes {
            fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
                if bytes.len() > MAX_BACKUP_BYTES - self.0.len() {
                    return Err(io::Error::new(io::ErrorKind::InvalidData, "backup too large"));
                }
                self.0.extend_from_slice(bytes);
                Ok(bytes.len())
            }
            fn flush(&mut self) -> io::Result<()> { Ok(()) }
        }
        let mut out = BoundedBytes(Vec::new());
        serde_json::to_writer_pretty(&mut out, self).map_err(|_| AppError::BackupTooLarge)?;
        Ok(out.0)
    }
}

fn track_row(row: &Row<'_>) -> rusqlite::Result<Track> {
    Ok(Track {
        id: row.get(0)?,
        title: row.get(1)?,
        artist: row.get(2)?,
        image: row.get(3)?,
        duration: row.get(4)?,
        album: row.get(5)?,
    })
}

fn save_track(db: &Connection, track: &Track) -> Result<()> {
    db.execute(
        "INSERT INTO tracks(id,title,artist,image,duration,album) VALUES(?1,?2,?3,?4,?5,?6)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, artist=excluded.artist,
      image=excluded.image,duration=excluded.duration,album=excluded.album",
        params![
            track.id,
            track.title,
            track.artist,
            track.image,
            track.duration,
            track.album
        ],
    )?;
    Ok(())
}

fn snapshot(db: &Connection) -> Result<Library> {
    let mut favorites =
        db.prepare("SELECT track_id FROM favorites ORDER BY created_at DESC, rowid DESC")?;
    let favorites = favorites
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let mut rows = db.prepare("SELECT id, name FROM playlists ORDER BY rowid")?;
    let mut entries =
        db.prepare("SELECT track_id FROM playlist_tracks WHERE playlist_id=?1 ORDER BY position")?;
    let mut playlists = Vec::new();
    for item in rows.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })? {
        let (id, name) = item?;
        let ids = entries
            .query_map([&id], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        playlists.push(Playlist { id, name, ids });
    }
    let mut tracks = db.prepare("SELECT id,title,artist,image,duration,album FROM tracks WHERE local_path IS NOT NULL OR id IN (SELECT track_id FROM favorites UNION SELECT track_id FROM playlist_tracks UNION SELECT track_id FROM history) ORDER BY rowid")?;
    let tracks = tracks
        .query_map([], track_row)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Library {
        favorites,
        playlists,
        tracks,
    })
}

// All asynchronous readers in this database share one revision, including other windows/processes.
fn history_revision(db: &Connection) -> Result<i64> {
    Ok(db.query_row(
        "SELECT COALESCE((SELECT CAST(value_json AS INTEGER) FROM settings WHERE key='history_revision'),0)",
        [],
        |row| row.get(0),
    )?)
}

fn validate_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
        return Err(AppError::InvalidInput);
    }
    Ok(name)
}

fn is_demo_track(id: &str) -> bool {
    matches!(id, "demo-1" | "demo-2" | "demo-3" | "demo-4" | "demo-5" | "demo-6")
}

fn check_track(db: &Connection, id: &str) -> Result<()> {
    if !valid_track_id(id) {
        return Err(AppError::InvalidInput);
    }
    if is_demo_track(id) {
        return Ok(());
    }
    let exists: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM tracks WHERE id=?1)",
        [id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::NotFound);
    }
    Ok(())
}

fn append(db: &Connection, playlist: &str, track: &str) -> Result<()> {
    db.execute("INSERT INTO playlist_tracks SELECT ?1, ?2, coalesce(max(position)+1,0) FROM playlist_tracks WHERE playlist_id=?1 ON CONFLICT(playlist_id,track_id) DO NOTHING", params![playlist,track])?;
    Ok(())
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let mut db = Connection::open(path)?;
        db.busy_timeout(std::time::Duration::from_secs(3))?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")?;
        let version: u32 = db.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        match version {
            0 => {
                let tx = db.transaction()?;
                tx.execute_batch(include_str!("../migrations/001.sql"))?;
                tx.execute_batch(include_str!("../migrations/002.sql"))?;
                tx.execute_batch(include_str!("../migrations/003.sql"))?;
                tx.execute_batch(include_str!("../migrations/004.sql"))?;
                tx.commit()?;
            }
            1 => {
                let tx = db.transaction()?;
                tx.execute_batch(include_str!("../migrations/002.sql"))?;
                tx.execute_batch(include_str!("../migrations/003.sql"))?;
                tx.execute_batch(include_str!("../migrations/004.sql"))?;
                tx.commit()?;
            }
            2 => {
                let tx = db.transaction()?;
                tx.execute_batch(include_str!("../migrations/003.sql"))?;
                tx.execute_batch(include_str!("../migrations/004.sql"))?;
                tx.commit()?;
            }
            3 => {
                let tx = db.transaction()?;
                tx.execute_batch(include_str!("../migrations/004.sql"))?;
                tx.commit()?;
            }
            4 => {}
            _ => return Err(AppError::Storage),
        }
        Ok(Self(Mutex::new(db)))
    }

    fn db(&self) -> Result<MutexGuard<'_, Connection>> {
        self.0.lock().map_err(|_| AppError::Storage)
    }

    pub fn library(&self) -> Result<Library> {
        snapshot(&*self.db()?)
    }

    pub fn change(&self, action: LibraryAction) -> Result<Library> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        match action {
            LibraryAction::Favorite { id, enabled } => {
                check_track(&tx, &id)?;
                if enabled {
                    tx.execute(
                        "INSERT OR IGNORE INTO favorites(track_id) VALUES(?1)",
                        [&id],
                    )?;
                } else {
                    tx.execute("DELETE FROM favorites WHERE track_id=?1", [&id])?;
                }
            }
            LibraryAction::Create { name, tracks } => {
                if tracks.len() > 500 {
                    return Err(AppError::InvalidInput);
                }
                let id = uuid::Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO playlists VALUES(?1,?2)",
                    params![id, validate_name(&name)?],
                )?;
                for track in tracks {
                    check_track(&tx, &track)?;
                    append(&tx, &id, &track)?;
                }
            }
            LibraryAction::Rename { id, name } => {
                if tx.execute(
                    "UPDATE playlists SET name=?2 WHERE id=?1",
                    params![id, validate_name(&name)?],
                )? == 0
                {
                    return Err(AppError::NotFound);
                }
            }
            LibraryAction::Delete { id } => {
                if tx.execute("DELETE FROM playlists WHERE id=?1", [id])? == 0 {
                    return Err(AppError::NotFound);
                }
            }
            LibraryAction::Add { playlist, track } => {
                check_track(&tx, &track)?;
                append(&tx, &playlist, &track)?;
            }
            LibraryAction::Remove { playlist, track } => {
                tx.execute(
                    "DELETE FROM playlist_tracks WHERE playlist_id=?1 AND track_id=?2",
                    params![playlist, track],
                )?;
            }
            LibraryAction::Move {
                playlist,
                track,
                offset,
            } => {
                if !matches!(offset, -1 | 1) {
                    return Err(AppError::InvalidInput);
                }
                let pos: i64 = tx
                    .query_row(
                        "SELECT position FROM playlist_tracks WHERE playlist_id=?1 AND track_id=?2",
                        params![playlist, track],
                        |row| row.get(0),
                    )
                    .optional()?
                    .ok_or(AppError::NotFound)?;
                let (order, compare) = if offset < 0 {
                    ("DESC", "<")
                } else {
                    ("ASC", ">")
                };
                let neighbor: Option<(String,i64)> = tx.query_row(&format!("SELECT track_id,position FROM playlist_tracks WHERE playlist_id=?1 AND position {compare} ?2 ORDER BY position {order} LIMIT 1"),params![playlist,pos],|row|Ok((row.get(0)?,row.get(1)?))).optional()?;
                if let Some((other, other_pos)) = neighbor {
                    tx.execute(
                        "DELETE FROM playlist_tracks WHERE playlist_id=?1 AND track_id=?2",
                        params![playlist, track],
                    )?;
                    tx.execute("UPDATE playlist_tracks SET position=?3 WHERE playlist_id=?1 AND track_id=?2",params![playlist,other,pos])?;
                    tx.execute(
                        "INSERT INTO playlist_tracks VALUES(?1,?2,?3)",
                        params![playlist, track, other_pos],
                    )?;
                }
            }
        }
        let state = snapshot(&tx)?;
        tx.commit()?;
        Ok(state)
    }

    pub fn cache_get(&self, key: &str) -> Result<Option<(String, bool)>> {
        Ok(self.db()?.query_row("SELECT payload, saved_at >= unixepoch()-600 FROM search_cache WHERE key=?1 AND saved_at >= unixepoch()-604800", [key], |row| Ok((row.get(0)?,row.get(1)?))).optional()?)
    }

    pub fn cache_put(&self, key: &str, payload: &str, tracks: &[Track]) -> Result<()> {
        self.cache_put_guarded(key, payload, tracks, None).map(|_| ())
    }

    pub fn history_revision(&self) -> Result<i64> {
        history_revision(&*self.db()?)
    }

    pub fn cache_home_if_current(
        &self, revision: i64, key: &str, payload: &str, tracks: &[Track],
    ) -> Result<bool> {
        self.cache_put_guarded(key, payload, tracks, Some(revision))
    }

    fn cache_put_guarded(
        &self, key: &str, payload: &str, tracks: &[Track], revision: Option<i64>,
    ) -> Result<bool> {
        let mut db = self.db()?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some(expected) = revision {
            if history_revision(&tx)? != expected {
                return Ok(false);
            }
        }
        for track in tracks {
            save_track(&tx, track)?;
        }
        tx.execute(
            "INSERT OR REPLACE INTO search_cache VALUES(?1,?2,unixepoch())",
            params![key, payload],
        )?;
        tx.execute(
            "DELETE FROM search_cache WHERE saved_at < unixepoch() - 604800",
            [],
        )?;
        tx.execute("DELETE FROM search_cache WHERE key IN (SELECT key FROM search_cache ORDER BY saved_at DESC, rowid DESC LIMIT -1 OFFSET 120)", [])?;
        tx.execute("DELETE FROM tracks WHERE rowid IN (SELECT rowid FROM tracks WHERE id LIKE 'ytm:%' OR id LIKE 'yt:%' OR id LIKE 'audius:%' OR id LIKE 'sc:%' ORDER BY rowid DESC LIMIT -1 OFFSET 12000) AND local_path IS NULL AND NOT EXISTS(SELECT 1 FROM favorites WHERE track_id=tracks.id) AND NOT EXISTS(SELECT 1 FROM playlist_tracks WHERE track_id=tracks.id) AND NOT EXISTS(SELECT 1 FROM history WHERE track_id=tracks.id) AND NOT EXISTS(SELECT 1 FROM play_events WHERE track_id=tracks.id)", [])?;
        tx.commit()?;
        Ok(true)
    }

    pub fn cache_put_raw(&self, key: &str, payload: &str) -> Result<()> {
        self.cache_put(key, payload, &[])
    }

    pub fn cache_delete(&self, key: &str) -> Result<()> {
        self.db()?
            .execute("DELETE FROM search_cache WHERE key=?1", [key])?;
        Ok(())
    }

    pub fn cache_delete_prefix(&self, prefix: &str) -> Result<()> {
        let pattern = format!("{prefix}%");
        self.db()?
            .execute("DELETE FROM search_cache WHERE key LIKE ?1", [pattern])?;
        Ok(())
    }

    pub fn yt_history_paused(&self) -> Result<bool> {
        Ok(self
            .setting("yt_history_paused")?
            .and_then(|v| v.as_bool())
            .unwrap_or(false))
    }

    pub fn set_yt_history_paused(&self, paused: bool) -> Result<bool> {
        self.set_setting("yt_history_paused", &serde_json::Value::Bool(paused))?;
        Ok(paused)
    }

    pub fn record_yt_watch(&self, video: &YtVideo, progress_sec: u32) -> Result<()> {
        if self.yt_history_paused()? {
            return Ok(());
        }
        if video.id.len() != 11 || !valid_id(&video.id, 11) {
            return Err(AppError::InvalidInput);
        }
        let title = video.title.trim();
        if title.is_empty() || title.chars().count() > 512 {
            return Err(AppError::InvalidInput);
        }
        let thumb = if video.thumbnail.len() <= 2048
            && (video.thumbnail.is_empty() || safe_artwork(&video.thumbnail))
        {
            video.thumbnail.as_str()
        } else {
            ""
        };
        let avatar = if video.channel_avatar.len() <= 2048
            && (video.channel_avatar.is_empty() || safe_artwork(&video.channel_avatar))
        {
            video.channel_avatar.as_str()
        } else {
            ""
        };
        let clean_channel_name: String = video
            .channel_name
            .chars()
            .filter(|c| !c.is_control())
            .collect::<String>()
            .trim()
            .chars()
            .take(160)
            .collect();
        let clean_published: String = video
            .published_text
            .chars()
            .filter(|c| !c.is_control())
            .collect::<String>()
            .trim()
            .chars()
            .take(120)
            .collect();
        let progress = progress_sec.min(86_400) as i64;
        let mut db = self.db()?;
        let tx = db.transaction()?;
        let prev: Option<(String, String, String, String, i64, Option<i64>, String, i64, i64)> = tx
            .query_row(
                "SELECT channel_id, channel_name, channel_avatar, thumbnail, duration, view_count, published_text, progress_sec, channel_verified
                 FROM yt_watch_history WHERE video_id=?1",
                [&video.id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?)),
            )
            .optional()?;
        let (
            eff_channel_id,
            eff_channel_name,
            eff_avatar,
            eff_thumb,
            eff_duration,
            eff_view_count,
            eff_published_text,
            eff_progress,
            eff_verified,
        ) = if let Some((pcid, pcname, pav, pth, pdur, pvc, ppub, pprog, pver)) = prev {
            (
                if !video.channel_id.is_empty() && valid_channel_id(&video.channel_id) { video.channel_id.as_str() } else { &pcid }.to_owned(),
                if !clean_channel_name.is_empty() { clean_channel_name.as_str() } else { &pcname }.to_owned(),
                if !avatar.is_empty() { avatar } else { &pav }.to_owned(),
                if !thumb.is_empty() { thumb } else { &pth }.to_owned(),
                if video.duration > 0 { video.duration as i64 } else { pdur },
                video.view_count.map(|v| v as i64).or(pvc),
                if !clean_published.is_empty() { clean_published.as_str() } else { &ppub }.to_owned(),
                if progress > 0 { progress } else { pprog },
                if video.channel_verified || pver != 0 { 1i64 } else { 0i64 },
            )
        } else {
            (
                if valid_channel_id(&video.channel_id) { video.channel_id.clone() } else { String::new() },
                clean_channel_name,
                avatar.to_owned(),
                thumb.to_owned(),
                video.duration as i64,
                video.view_count.map(|v| v as i64),
                clean_published,
                progress,
                if video.channel_verified { 1i64 } else { 0i64 },
            )
        };
        tx.execute("DELETE FROM yt_watch_history WHERE video_id=?1", [&video.id])?;
        tx.execute(
            "INSERT INTO yt_watch_history (
                video_id, title, channel_id, channel_name, channel_avatar,
                channel_verified, thumbnail, duration, view_count, published_text,
                is_live, progress_sec, watched_at
            ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,unixepoch())",
            params![
                video.id,
                title,
                eff_channel_id,
                eff_channel_name,
                eff_avatar,
                eff_verified,
                eff_thumb,
                eff_duration,
                eff_view_count,
                eff_published_text,
                if video.is_live { 1i64 } else { 0i64 },
                eff_progress,
            ],
        )?;
        tx.execute(
            "DELETE FROM yt_watch_history WHERE video_id NOT IN (SELECT video_id FROM yt_watch_history ORDER BY watched_at DESC, rowid DESC LIMIT 500)",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn list_yt_watch_history(&self, limit: usize) -> Result<Vec<YtHistoryItem>> {
        let clamped = limit.clamp(1, 500) as i64;
        let db = self.db()?;
        let mut stmt = db.prepare(
            "SELECT video_id, title, channel_id, channel_name, channel_avatar, channel_verified,
                    thumbnail, duration, view_count, published_text, is_live, progress_sec, watched_at
             FROM yt_watch_history
             ORDER BY watched_at DESC, rowid DESC
             LIMIT ?1",
        )?;
        let rows = stmt
            .query_map([clamped], |row| {
                let watched_at: i64 = row.get(12)?;
                let is_live: i64 = row.get(10)?;
                let view_count: Option<i64> = row.get(8)?;
                Ok(YtHistoryItem {
                    video: YtVideo {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        channel_id: row.get(2)?,
                        channel_name: row.get(3)?,
                        channel_avatar: row.get(4)?,
                        channel_verified: row.get::<_, i64>(5)? != 0,
                        thumbnail: row.get(6)?,
                        duration: row.get::<_, i64>(7)?.max(0) as u32,
                        view_count: view_count.map(|v| v.max(0) as u64),
                        published_at: Some(watched_at),
                        published_text: row.get(9)?,
                        is_live: is_live != 0,
                    },
                    progress_sec: row.get::<_, i64>(11)?.max(0) as u32,
                    watched_at,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn remove_yt_watch_history(&self, video_id: &str) -> Result<()> {
        if video_id.len() != 11 || !valid_id(video_id, 11) {
            return Err(AppError::InvalidInput);
        }
        self.db()?
            .execute("DELETE FROM yt_watch_history WHERE video_id=?1", [video_id])?;
        Ok(())
    }

    pub fn clear_yt_watch_history(&self) -> Result<()> {
        self.db()?.execute("DELETE FROM yt_watch_history", [])?;
        Ok(())
    }

    pub fn record_yt_search(&self, query: &str) -> Result<()> {
        if self.yt_history_paused()? {
            return Ok(());
        }
        let cleaned = query.split_whitespace().collect::<Vec<_>>().join(" ");
        if cleaned.is_empty() || cleaned.chars().count() > 200 || cleaned.chars().any(char::is_control) {
            return Err(AppError::InvalidInput);
        }
        let mut db = self.db()?;
        let tx = db.transaction()?;
        tx.execute("DELETE FROM yt_search_history WHERE query=?1", [&cleaned])?;
        tx.execute(
            "INSERT INTO yt_search_history(query, searched_at) VALUES(?1, unixepoch())",
            [&cleaned],
        )?;
        tx.execute(
            "DELETE FROM yt_search_history WHERE query NOT IN (SELECT query FROM yt_search_history ORDER BY searched_at DESC, rowid DESC LIMIT 100)",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn list_yt_search_history(&self, limit: usize) -> Result<Vec<YtSearchHistoryItem>> {
        let clamped = limit.clamp(1, 100) as i64;
        let db = self.db()?;
        let mut stmt = db.prepare(
            "SELECT query, searched_at FROM yt_search_history ORDER BY searched_at DESC, rowid DESC LIMIT ?1",
        )?;
        let rows = stmt
            .query_map([clamped], |row| {
                Ok(YtSearchHistoryItem {
                    query: row.get(0)?,
                    searched_at: row.get(1)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn remove_yt_search_history(&self, query: &str) -> Result<()> {
        let cleaned = query.split_whitespace().collect::<Vec<_>>().join(" ");
        if cleaned.is_empty() || cleaned.chars().count() > 200 {
            return Err(AppError::InvalidInput);
        }
        self.db()?
            .execute("DELETE FROM yt_search_history WHERE query=?1", [&cleaned])?;
        Ok(())
    }

    pub fn clear_yt_search_history(&self) -> Result<()> {
        self.db()?.execute("DELETE FROM yt_search_history", [])?;
        Ok(())
    }

    pub fn list_subscriptions(&self) -> Result<Vec<Subscription>> {
        let db = self.db()?;
        let mut stmt = db.prepare(
            "SELECT channel_id, name, avatar, handle, subscribed_at FROM subscriptions ORDER BY subscribed_at DESC, name COLLATE NOCASE ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(Subscription {
                    channel_id: row.get(0)?,
                    name: row.get(1)?,
                    avatar: row.get(2)?,
                    handle: row.get(3)?,
                    subscribed_at: row.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn subscribe(&self, sub: &Subscription) -> Result<Vec<Subscription>> {
        if !valid_channel_id(&sub.channel_id) {
            return Err(AppError::InvalidInput);
        }
        let name = validate_name(&sub.name)?;
        let avatar = if !sub.avatar.is_empty() && sub.avatar.len() <= 2048 && safe_artwork(&sub.avatar)
        {
            sub.avatar.as_str()
        } else {
            ""
        };
        let handle = sub.handle.trim();
        let handle = if handle.chars().count() <= 80 && !handle.chars().any(char::is_control) {
            handle
        } else {
            ""
        };
        self.db()?.execute(
            "INSERT INTO subscriptions(channel_id, name, avatar, handle) VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(channel_id) DO UPDATE SET
               name = excluded.name,
               avatar = CASE WHEN excluded.avatar != '' THEN excluded.avatar ELSE subscriptions.avatar END,
               handle = CASE WHEN excluded.handle != '' THEN excluded.handle ELSE subscriptions.handle END",
            params![sub.channel_id, name, avatar, handle],
        )?;
        self.list_subscriptions()
    }

    pub fn unsubscribe(&self, channel_id: &str) -> Result<Vec<Subscription>> {
        if !valid_channel_id(channel_id) {
            return Err(AppError::InvalidInput);
        }
        self.db()?.execute(
            "DELETE FROM subscriptions WHERE channel_id=?1",
            [channel_id],
        )?;
        self.list_subscriptions()
    }

    pub fn import_subscriptions(&self, subs: &[Subscription]) -> Result<Vec<Subscription>> {
        if subs.len() > 2000 {
            return Err(AppError::InvalidInput);
        }
        {
            let mut db = self.db()?;
            let tx = db.transaction()?;
            for sub in subs {
                if !valid_channel_id(&sub.channel_id) {
                    continue;
                }
                let Ok(name) = validate_name(&sub.name) else {
                    continue;
                };
                let avatar = if !sub.avatar.is_empty()
                    && sub.avatar.len() <= 2048
                    && safe_artwork(&sub.avatar)
                {
                    sub.avatar.as_str()
                } else {
                    ""
                };
                let handle = sub.handle.trim();
                let handle = if handle.chars().count() <= 80 && !handle.chars().any(char::is_control)
                {
                    handle
                } else {
                    ""
                };
                tx.execute(
                    "INSERT INTO subscriptions(channel_id, name, avatar, handle) VALUES(?1, ?2, ?3, ?4)
                     ON CONFLICT(channel_id) DO UPDATE SET
                       name = excluded.name,
                       avatar = CASE WHEN excluded.avatar != '' THEN excluded.avatar ELSE subscriptions.avatar END,
                       handle = CASE WHEN excluded.handle != '' THEN excluded.handle ELSE subscriptions.handle END",
                    params![sub.channel_id, name, avatar, handle],
                )?;
            }
            tx.commit()?;
        }
        self.list_subscriptions()
    }

    pub fn replace_google_subscriptions(&self, subs: &[Subscription]) -> Result<Vec<Subscription>> {
        if subs.len() > 2000 { return Err(AppError::InvalidInput); }
        {
            let mut db = self.db()?;
            let tx = db.transaction()?;
            let previous: Option<String> = tx.query_row("SELECT value_json FROM settings WHERE key='google_subscription_ids'", [], |r| r.get(0)).optional()?;
            let previous: Vec<String> = previous.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
            let incoming: std::collections::HashSet<_> = subs.iter().map(|s| s.channel_id.as_str()).collect();
            for id in &previous {
                if !incoming.contains(id.as_str()) { tx.execute("DELETE FROM subscriptions WHERE channel_id=?1", [id])?; }
            }
            let mut owned = Vec::new();
            for sub in subs {
                if !valid_channel_id(&sub.channel_id) || (!sub.avatar.is_empty() && (sub.avatar.len() > 2048 || !safe_artwork(&sub.avatar))) { return Err(AppError::InvalidInput); }
                let name = validate_name(&sub.name)?;
                let existed: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM subscriptions WHERE channel_id=?1)", [&sub.channel_id], |r| r.get(0))?;
                if !existed || previous.contains(&sub.channel_id) { owned.push(sub.channel_id.clone()); }
                tx.execute("INSERT INTO subscriptions(channel_id,name,avatar,handle) VALUES(?1,?2,?3,'') ON CONFLICT(channel_id) DO UPDATE SET name=excluded.name,avatar=excluded.avatar", params![sub.channel_id,name,sub.avatar])?;
            }
            tx.execute("INSERT OR REPLACE INTO settings VALUES('google_subscription_ids',?1)", [serde_json::to_string(&owned).map_err(|_| AppError::Storage)?])?;
            tx.commit()?;
        }
        self.list_subscriptions()
    }

    pub fn local_file(&self, id: &str) -> Result<String> {
        self.db()?
            .query_row(
                "SELECT local_path FROM tracks WHERE id=?1 AND local_path IS NOT NULL",
                [id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or(AppError::NotFound)
    }

    pub fn register_local(&self, path: &str, title: &str) -> Result<Track> {
        let db = self.db()?;
        let id = format!("local:{}", uuid::Uuid::new_v4());
        db.execute("INSERT INTO tracks VALUES(?1,?2,'Nhạc trên thiết bị','',0,'Tệp cục bộ',?3) ON CONFLICT(local_path) DO NOTHING",params![id,title,path])?;
        Ok(db.query_row(
            "SELECT id,title,artist,image,duration,album FROM tracks WHERE local_path=?1",
            [path],
            track_row,
        )?)
    }

    pub fn setting(&self, key: &str) -> Result<Option<serde_json::Value>> {
        let value: Option<String> = self
            .db()?
            .query_row(
                "SELECT value_json FROM settings WHERE key=?1",
                [key],
                |row| row.get(0),
            )
            .optional()?;
        value
            .map(|v| serde_json::from_str(&v).map_err(|_| AppError::Storage))
            .transpose()
    }

    pub fn set_setting(&self, key: &str, value: &serde_json::Value) -> Result<()> {
        self.db()?.execute(
            "INSERT OR REPLACE INTO settings VALUES(?1,?2)",
            params![key, value.to_string()],
        )?;
        Ok(())
    }

    pub fn record_play(&self, id: &str) -> Result<()> {
        let db = self.db()?;
        check_track(&db, id)?;
        db.execute("INSERT INTO history(track_id) VALUES(?1) ON CONFLICT(track_id) DO UPDATE SET last_played=unixepoch(),play_count=play_count+1",[id])?;
        Ok(())
    }

    pub fn track_by_id(&self, id: &str) -> Result<Option<Track>> {
        Ok(self
            .db()?
            .query_row(
                "SELECT id,title,artist,image,duration,album FROM tracks WHERE id=?1",
                [id],
                track_row,
            )
            .optional()?)
    }

    pub fn upsert_tracks(&self, tracks: &[Track]) -> Result<()> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        for track in tracks {
            if remote_track_id(&track.id)
                && !track.title.trim().is_empty()
                && track.title.len() <= 512
                && track.artist.len() <= 512
                && track.album.len() <= 512
                && track.image.len() <= 2048
                && (track.image.is_empty() || safe_artwork(&track.image))
            {
                save_track(&tx, track)?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_play_event(
        &self,
        track: Option<&Track>,
        track_id: &str,
        listened_sec: u32,
        duration_sec: u32,
        completed: bool,
        early_skip: bool,
        hour_bucket: u8,
        count_play: bool,
    ) -> Result<()> {
        if !valid_track_id(track_id) {
            return Err(AppError::InvalidInput);
        }
        let mut db = self.db()?;
        let tx = db.transaction()?;
        if let Some(t) = track {
            if t.id == track_id
                && remote_track_id(&t.id)
                && !t.title.trim().is_empty()
                && t.title.len() <= 512
                && t.artist.len() <= 512
                && t.album.len() <= 512
                && t.image.len() <= 2048
                && (t.image.is_empty() || safe_artwork(&t.image))
            {
                save_track(&tx, t)?;
            }
        }
        if matches!(
            track_id,
            "demo-1" | "demo-2" | "demo-3" | "demo-4" | "demo-5" | "demo-6"
        ) {
            return Ok(());
        }
        let exists: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM tracks WHERE id=?1)",
            [track_id],
            |row| row.get(0),
        )?;
        if !exists {
            return Ok(());
        }
        let safe_bucket = (hour_bucket.min(23)) as i64;
        let listened = listened_sec.min(86_400) as i64;
        let duration = duration_sec.min(86_400) as i64;
        tx.execute(
            "INSERT INTO play_events(track_id, listened_sec, duration_sec, completed, early_skip, hour_bucket)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                track_id,
                listened,
                duration,
                if completed { 1i64 } else { 0i64 },
                if early_skip { 1i64 } else { 0i64 },
                safe_bucket
            ],
        )?;
        if listened >= 5 || completed {
            if count_play {
                tx.execute(
                    "INSERT INTO history(track_id) VALUES(?1)
                     ON CONFLICT(track_id) DO UPDATE SET last_played=unixepoch(), play_count=play_count+1",
                    [track_id],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO history(track_id) VALUES(?1)
                     ON CONFLICT(track_id) DO UPDATE SET last_played=unixepoch()",
                    [track_id],
                )?;
            }
        }
        tx.execute(
            "DELETE FROM play_events WHERE id NOT IN (SELECT id FROM play_events ORDER BY id DESC LIMIT 2000)",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn early_skipped_ids(&self, limit: usize) -> Result<std::collections::HashSet<String>> {
        let db = self.db()?;
        let mut stmt = db.prepare(
            "SELECT track_id
             FROM play_events
             WHERE played_at >= unixepoch() - 1209600
             GROUP BY track_id
             HAVING SUM(CASE WHEN early_skip = 1 THEN 1 ELSE 0 END) >= 2
                AND SUM(CASE WHEN early_skip = 1 THEN 1 ELSE 0 END) > SUM(CASE WHEN listened_sec >= 30 OR completed = 1 THEN 1 ELSE 0 END)
             LIMIT ?1",
        )?;
        let rows = stmt
            .query_map([limit as i64], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<std::collections::HashSet<_>>>()?;
        Ok(rows)
    }

    pub fn ranked_affinity_tracks(&self, hour_bucket: u8, limit: usize) -> Result<Vec<(Track, f64)>> {
        use std::collections::HashMap;
        let db = self.db()?;
        let now: i64 = db.query_row("SELECT unixepoch()", [], |r| r.get(0))?;
        let mut scores: HashMap<String, f64> = HashMap::new();
        let target_bucket = hour_bucket.min(23) as i64;

        {
            let mut stmt = db.prepare(
                "SELECT track_id, played_at, listened_sec, completed, early_skip, hour_bucket
                 FROM play_events
                 ORDER BY played_at DESC
                 LIMIT 500",
            )?;
            let iter = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, i64>(5)?,
                ))
            })?;
            for item in iter {
                let (id, played_at, listened, completed, early_skip, bucket) = item?;
                let age_days = ((now - played_at).max(0) as f64) / 86_400.0;
                let decay = 0.5_f64.powf(age_days / 14.0);
                let mut delta = 0.2;
                if listened >= 30 {
                    delta += 1.5;
                }
                if completed != 0 {
                    delta += 2.5;
                }
                if early_skip != 0 {
                    delta -= 2.0;
                }
                let diff = (bucket - target_bucket).abs();
                let circ = diff.min(24 - diff);
                if circ <= 2 {
                    delta += 0.6;
                }
                *scores.entry(id).or_insert(0.0) += delta * decay;
            }
        }

        {
            let mut stmt = db.prepare(
                "SELECT track_id, last_played, play_count FROM history ORDER BY last_played DESC LIMIT 200",
            )?;
            let iter = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            })?;
            for item in iter {
                let (id, last_played, count) = item?;
                let age_days = ((now - last_played).max(0) as f64) / 86_400.0;
                let decay = 0.5_f64.powf(age_days / 14.0);
                let bonus = (count.min(10) as f64) * 0.45 * decay;
                *scores.entry(id).or_insert(0.0) += bonus;
            }
        }

        {
            let mut stmt = db.prepare("SELECT track_id FROM favorites")?;
            for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
                *scores.entry(row?).or_insert(0.0) += 3.0;
            }
        }

        let mut ranked: Vec<(String, f64)> = scores
            .into_iter()
            .filter(|(_, score)| *score > 0.0)
            .collect();
        ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

        let mut out = Vec::new();
        for (id, score) in ranked {
            if out.len() >= limit {
                break;
            }
            if let Some(track) = db
                .query_row(
                    "SELECT id,title,artist,image,duration,album FROM tracks WHERE id=?1",
                    [&id],
                    track_row,
                )
                .optional()?
            {
                out.push((track, score));
            }
        }
        Ok(out)
    }

    pub fn top_artists(&self, limit: usize) -> Result<Vec<String>> {
        use std::collections::HashMap;
        let ranked = self.ranked_affinity_tracks(12, 60)?;
        let mut by_artist: HashMap<String, f64> = HashMap::new();
        for (track, score) in ranked {
            let primary = track
                .artist
                .split(',')
                .next()
                .unwrap_or("")
                .trim()
                .to_owned();
            if primary.is_empty()
                || primary.eq_ignore_ascii_case("YouTube")
                || primary.eq_ignore_ascii_case("Nhạc trên thiết bị")
            {
                continue;
            }
            *by_artist.entry(primary).or_insert(0.0) += score;
        }
        let mut items: Vec<(String, f64)> = by_artist.into_iter().collect();
        items.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        Ok(items.into_iter().take(limit).map(|(a, _)| a).collect())
    }

    pub fn history(&self) -> Result<Vec<String>> {
        let db = self.db()?;
        let mut rows = db.prepare(
            "SELECT track_id FROM history ORDER BY last_played DESC, rowid DESC LIMIT 100",
        )?;
        let ids = rows
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(ids)
    }

    pub fn clear_history(&self) -> Result<()> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        tx.execute("DELETE FROM history", [])?;
        tx.execute("DELETE FROM play_events", [])?;
        tx.execute("DELETE FROM search_cache WHERE key GLOB 'home_rec:*'", [])?;
        // Commit the invalidation and the deletes together, or neither on failure.
        tx.execute(
            "INSERT INTO settings(key,value_json) VALUES('history_revision','1') ON CONFLICT(key) DO UPDATE SET value_json=CAST(value_json AS INTEGER)+1",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn export(&self) -> Result<Backup> {
        let mut library = self.library()?;
        library.favorites.retain(|id| !id.starts_with("local:"));
        for playlist in &mut library.playlists {
            playlist.ids.retain(|id| !id.starts_with("local:"));
        }
        // snapshot() also serves the app and includes history-only track metadata.
        // A portable backup contains saved items, not listening history or unrelated titles.
        let saved_ids: HashSet<&str> = library.favorites.iter().chain(
            library.playlists.iter().flat_map(|playlist| &playlist.ids)
        ).map(String::as_str).collect();
        library.tracks.retain(|track| remote_track_id(&track.id) && saved_ids.contains(track.id.as_str()));
        let subscriptions = self.list_subscriptions()?;
        let backup = Backup { version: 1, library, subscriptions };
        backup.validate()?;
        // Standalone exports must restore into an empty library (not just this device).
        let tracks: HashSet<&str> = backup.library.tracks.iter().map(|t| t.id.as_str()).collect();
        for id in backup.library.favorites.iter().chain(backup.library.playlists.iter().flat_map(|p| &p.ids)) {
            if !tracks.contains(id.as_str()) && !is_demo_track(id) {
                return Err(AppError::InvalidInput);
            }
        }
        Ok(backup)
    }

    pub fn import(&self, raw: &str) -> Result<Library> {
        if raw.len() > MAX_BACKUP_BYTES {
            return Err(AppError::BackupTooLarge);
        }
        let backup: Backup = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
            .map_err(|_| AppError::InvalidInput)?;
        backup.validate()?;
        let mut db = self.db()?;
        let tx = db.transaction()?;
        for track in &backup.library.tracks {
            save_track(&tx, track)?;
        }
        // Favorites are exported newest first; inserts order ties by descending rowid.
        for id in backup.library.favorites.iter().rev() {
            check_track(&tx, id)?;
            tx.execute("INSERT OR IGNORE INTO favorites(track_id) VALUES(?1)", [id])?;
        }
        for playlist in &backup.library.playlists {
            tx.execute(
                "INSERT OR IGNORE INTO playlists VALUES(?1,?2)",
                params![playlist.id, playlist.name.trim()],
            )?;
            for id in &playlist.ids {
                check_track(&tx, id)?;
                append(&tx, &playlist.id, id)?;
            }
        }
        for sub in &backup.subscriptions {
            let name = sub.name.trim();
            let handle = sub.handle.trim();
            tx.execute(
                "INSERT OR IGNORE INTO subscriptions(channel_id, name, avatar, handle) VALUES(?1, ?2, ?3, ?4)",
                params![sub.channel_id, name, sub.avatar, handle],
            )?;
        }
        let library = snapshot(&tx)?;
        tx.commit()?;
        Ok(library)
    }
}

#[cfg(test)]
mod play_count_tests {
    use super::*;

    #[test]
    fn p06_play_count_increments_once_per_session_when_followups_pass_count_play_false() {
        let dir = std::env::temp_dir().join(format!("dmusic-playcount-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("dmusic.sqlite3")).unwrap();
        let track = Track {
            id: "ytm:dQw4w9WgXcQ".to_owned(),
            title: "Session Count Song".to_owned(),
            artist: "Tester".to_owned(),
            image: String::new(),
            duration: 210,
            album: "Album".to_owned(),
        };
        store.upsert_tracks(std::slice::from_ref(&track)).unwrap();
        // 5s milestone calls record_play -> play_count = 1
        store.record_play(&track.id).unwrap();
        // 30s milestone & completion flush pass count_play = false -> play_count remains 1
        store
            .record_play_event(Some(&track), &track.id, 30, 210, false, false, 14, false)
            .unwrap();
        store
            .record_play_event(Some(&track), &track.id, 210, 210, true, false, 14, false)
            .unwrap();
        let count: i64 = store
            .db()
            .unwrap()
            .query_row(
                "SELECT play_count FROM history WHERE track_id=?1",
                [&track.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
