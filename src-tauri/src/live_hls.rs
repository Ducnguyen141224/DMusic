//! Live playlists are repeatedly refreshed. Their URLs must outlive the rolling
//! segment cache, and unchanged segments must retain their local identities.
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

type Target = (String, Vec<(String, String)>);
const SEGMENT_IDLE: Duration = Duration::from_secs(10 * 60);
const SESSION_IDLE: Duration = Duration::from_secs(30 * 60);

struct Entry {
    target: Target,
    playlist: bool,
    seen: Instant,
}

#[derive(Default)]
struct Session {
    entries: HashMap<String, Entry>,
    reverse: HashMap<Target, String>,
    aliases: HashMap<String, Target>,
    seen: Option<Instant>,
}

#[derive(Default)]
pub struct LiveHlsTokens {
    sessions: HashMap<String, Session>,
    next_id: u64,
    last_sweep: Option<Instant>,
}

impl LiveHlsTokens {
    pub fn mark_live(&mut self, video: &str) {
        self.sessions.entry(video.to_owned()).or_default().seen = Some(Instant::now());
    }

    pub fn is_live(&self, video: &str) -> bool {
        self.sessions.contains_key(video)
    }

    pub fn insert(&mut self, video: &str, target: Target, playlist: bool) -> String {
        let now = Instant::now();
        if self
            .last_sweep
            .is_none_or(|last| now.duration_since(last) >= Duration::from_secs(60))
        {
            self.sweep(now);
        }
        let session = self.sessions.entry(video.to_owned()).or_default();
        session.seen = Some(now);
        if let Some(token) = session.reverse.get(&target) {
            let entry = session.entries.get_mut(token).expect("live token index");
            entry.seen = now;
            entry.playlist |= playlist;
            return token.clone();
        }
        self.next_id += 1;
        let token = format!("l{}", self.next_id);
        session.reverse.insert(target.clone(), token.clone());
        session.entries.insert(
            token.clone(),
            Entry {
                target,
                playlist,
                seen: now,
            },
        );
        token
    }

    pub fn get(&mut self, video: &str, token: &str) -> Option<Target> {
        let session = self.sessions.get_mut(video)?;
        let now = Instant::now();
        session.seen = Some(now);
        if let Some(target) = session.aliases.get(token) {
            return Some(target.clone());
        }
        let entry = session.entries.get_mut(token)?;
        entry.seen = now;
        Some(entry.target.clone())
    }

    // A feed can miss the live flag. Keep the initial master/variant tokens
    // once its first media playlist has identified the broadcast as live.
    pub fn remember_alias(&mut self, video: &str, token: &str, target: Target) {
        if let Some(session) = self.sessions.get_mut(video) {
            session.aliases.insert(token.to_owned(), target);
        }
    }

    fn sweep(&mut self, now: Instant) {
        self.last_sweep = Some(now);
        self.sessions.retain(|_, session| {
            if session
                .seen
                .is_none_or(|seen| now.duration_since(seen) > SESSION_IDLE)
            {
                return false;
            }
            session.entries.retain(|_, entry| {
                entry.playlist || now.duration_since(entry.seen) <= SEGMENT_IDLE
            });
            session
                .reverse
                .retain(|_, token| session.entries.contains_key(token));
            true
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(path: &str) -> Target {
        (format!("https://example.com/{path}"), vec![])
    }

    #[test]
    fn rolling_live_updates_keep_playlist_and_segment_identities() {
        let mut tokens = LiveHlsTokens::default();
        let playlist = tokens.insert("live", target("index.m3u8"), true);
        let segment = tokens.insert("live", target("segment.ts"), false);
        // More refreshes than the old global FIFO could hold.
        for _ in 0..30_000 {
            assert_eq!(tokens.insert("live", target("index.m3u8"), true), playlist);
            assert_eq!(tokens.insert("live", target("segment.ts"), false), segment);
        }
        assert_eq!(tokens.sessions["live"].entries.len(), 2);
        assert_eq!(tokens.get("live", &playlist), Some(target("index.m3u8")));
        assert!(tokens.get("another-video", &playlist).is_none());
    }

    #[test]
    fn old_segments_expire_without_evicting_an_active_playlist() {
        let mut tokens = LiveHlsTokens::default();
        let playlist = tokens.insert("live", target("index.m3u8"), true);
        let segment = tokens.insert("live", target("old.ts"), false);
        let now = Instant::now();
        tokens
            .sessions
            .get_mut("live")
            .unwrap()
            .entries
            .get_mut(&segment)
            .unwrap()
            .seen = now - SEGMENT_IDLE - Duration::from_secs(1);
        tokens.sweep(now);
        assert!(tokens.get("live", &segment).is_none());
        assert!(tokens.get("live", &playlist).is_some());
        assert_eq!(tokens.sessions["live"].reverse.len(), 1);
        tokens.sessions.get_mut("live").unwrap().seen =
            Some(now - SESSION_IDLE - Duration::from_secs(1));
        tokens.sweep(now);
        assert!(!tokens.is_live("live"));
    }
}
