use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::{
    audius::Audius,
    catalog::{CacheSource, Catalog, Kind},
    model::{remote_track_id, video_id, Result, Track},
    store::Store,
    youtube::YouTube,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeRecommendations {
    pub greeting: String,
    pub subtitle: String,
    pub shortcuts: Vec<Track>,
    pub discover: Vec<Track>,
    pub new_releases: Vec<Track>,
    pub source: CacheSource,
}

const NOISE_WORDS: &[&str] = &[
    "official",
    "music",
    "video",
    "mv",
    "lyrics",
    "lyric",
    "audio",
    "visualizer",
    "remix",
    "cover",
    "live",
    "acoustic",
    "ver",
    "version",
    "feat",
    "ft",
    "hd",
    "4k",
    "karaoke",
    "instrumental",
    "lofi",
    "slowed",
    "reverb",
    "sped",
    "up",
];

pub fn normalize_title_key(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    let mut paren_depth = 0u32;
    let mut bracket_depth = 0u32;
    for ch in raw.chars() {
        match ch {
            '|' => break,
            '(' => {
                paren_depth += 1;
                continue;
            }
            ')' => {
                paren_depth = paren_depth.saturating_sub(1);
                continue;
            }
            '[' => {
                bracket_depth += 1;
                continue;
            }
            ']' => {
                bracket_depth = bracket_depth.saturating_sub(1);
                continue;
            }
            _ => {}
        }
        if paren_depth == 0 && bracket_depth == 0 {
            cleaned.push(ch);
        }
    }

    let head = cleaned.split(" - ").next().unwrap_or(&cleaned);
    let tokens: Vec<String> = head
        .split(|c: char| !c.is_alphanumeric())
        .filter(|tok| !tok.is_empty())
        .map(|tok| tok.to_lowercase())
        .filter(|tok| !NOISE_WORDS.contains(&tok.as_str()))
        .collect();
    if tokens.is_empty() {
        raw.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(|c| c.to_lowercase())
            .collect()
    } else {
        tokens.join(" ")
    }
}

fn primary_artist(artist: &str) -> String {
    artist
        .split([',', '&', '×'])
        .next()
        .unwrap_or(artist)
        .trim()
        .to_lowercase()
}

pub fn filter_and_diversify_radio(
    candidates: Vec<Track>,
    seed_title_key: Option<&str>,
    exclude_ids: &HashSet<String>,
    max_items: usize,
) -> Vec<Track> {
    let mut seen_ids = HashSet::new();
    let mut seen_titles = HashSet::new();
    if let Some(key) = seed_title_key {
        if !key.is_empty() {
            seen_titles.insert(key.to_owned());
        }
    }

    let mut filtered = Vec::new();
    for track in candidates {
        if exclude_ids.contains(&track.id) || !seen_ids.insert(track.id.clone()) {
            continue;
        }
        let title_key = normalize_title_key(&track.title);
        if !title_key.is_empty() && !seen_titles.insert(title_key) {
            continue;
        }
        filtered.push(track);
    }

    let mut remaining = filtered;
    let mut result = Vec::with_capacity(max_items.min(remaining.len()));
    let mut artist_counts: HashMap<String, usize> = HashMap::new();
    let mut last_artist = String::new();

    while result.len() < max_items && !remaining.is_empty() {
        let pick_idx = remaining
            .iter()
            .position(|t| {
                let a = primary_artist(&t.artist);
                artist_counts.get(&a).copied().unwrap_or(0) < 2 && (a.is_empty() || a != last_artist)
            })
            .or_else(|| {
                remaining.iter().position(|t| {
                    let a = primary_artist(&t.artist);
                    artist_counts.get(&a).copied().unwrap_or(0) < 2
                })
            })
            .or_else(|| Some(0));
        let Some(idx) = pick_idx else { break };
        let item = remaining.remove(idx);
        let a = primary_artist(&item.artist);
        if !a.is_empty() {
            *artist_counts.entry(a.clone()).or_insert(0) += 1;
            last_artist = a;
        }
        result.push(item);
    }
    result
}

pub fn greeting_for_hour(hour: u8) -> (&'static str, &'static str) {
    match hour {
        5..=11 => (
            "Chào buổi sáng",
            "Giai điệu nhẹ nhàng đánh thức năng lượng đầu ngày.",
        ),
        12..=17 => (
            "Chào buổi chiều",
            "Chọn một bản nhạc hợp tâm trạng cho giờ làm việc.",
        ),
        18..=22 => (
            "Chào buổi tối",
            "Thư giãn với những giai điệu dành riêng cho bạn.",
        ),
        _ => (
            "Đêm muộn cùng DMusic",
            "Không gian âm nhạc lắng đọng dẫn lối đêm nay.",
        ),
    }
}

pub async fn related_tracks(
    catalog: &Catalog,
    audius: &Audius,
    store: &Store,
    seed_id: &str,
    seed_title: Option<&str>,
    seed_artist: Option<&str>,
    exclude_ids: &[String],
    provider_enabled: bool,
) -> Result<Vec<Track>> {
    let mut excluded: HashSet<String> = exclude_ids.iter().cloned().collect();
    excluded.insert(seed_id.to_owned());
    if let Ok(skipped) = store.early_skipped_ids(200) {
        excluded.extend(skipped);
    }

    let saved_track = store.track_by_id(seed_id).ok().flatten();
    let title = seed_title
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
        .or_else(|| saved_track.as_ref().map(|t| t.title.clone()))
        .unwrap_or_default();
    let artist = seed_artist
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
        .or_else(|| saved_track.as_ref().map(|t| t.artist.clone()))
        .unwrap_or_default();
    let title_key = (!title.trim().is_empty()).then(|| normalize_title_key(&title));

    let mut pool = Vec::new();
    if provider_enabled {
        if let Some(vid) = video_id(seed_id) {
            if let Ok(radio) = catalog.radio(store, vid).await {
                pool.extend(radio);
            }
        } else if !title.trim().is_empty() {
            let query = format!("{title} {artist}").trim().to_owned();
            if let Ok(found) = catalog.search(store, query, Kind::Tracks, false).await {
                if let Some(match_vid) = found.tracks.iter().find_map(|t| video_id(&t.id)) {
                    if let Ok(radio) = catalog.radio(store, match_vid).await {
                        pool.extend(radio);
                    }
                }
            }
        }
    }

    let mut diversified =
        filter_and_diversify_radio(pool, title_key.as_deref(), &excluded, 20);

    if diversified.len() < 8 {
        let mut fallback = Vec::new();
        let primary = artist.split(',').next().unwrap_or("").trim().to_owned();
        if let Ok(audius_res) = audius.list(store, primary, false).await {
            fallback.extend(audius_res.tracks);
        }
        if fallback.len() < 8 {
            if let Ok(audius_trend) = audius.list(store, String::new(), false).await {
                fallback.extend(audius_trend.tracks);
            }
        }
        if provider_enabled && fallback.len() < 12 {
            if let Ok(charts) = catalog.charts(store, false).await {
                fallback.extend(charts.tracks);
            }
        }
        let mut combined = diversified;
        combined.extend(fallback);
        diversified = filter_and_diversify_radio(combined, title_key.as_deref(), &excluded, 20);
    }

    let _ = store.upsert_tracks(&diversified);
    Ok(diversified)
}

pub async fn home_recommendations(
    catalog: &Catalog,
    audius: &Audius,
    yt: &YouTube,
    store: &Store,
    local_hour: u8,
    provider_enabled: bool,
    refresh: bool,
) -> Result<HomeRecommendations> {
    let hour = local_hour.min(23);
    let cache_key = format!("home_rec:{hour}");
    if !refresh {
        if let Ok(Some((json, true))) = store.cache_get(&cache_key) {
            if let Ok(mut cached) = serde_json::from_str::<HomeRecommendations>(&json) {
                cached.source = CacheSource::Cache;
                return Ok(cached);
            }
        }
    }

    let (greeting, subtitle) = greeting_for_hour(hour);
    let skipped = store.early_skipped_ids(200).unwrap_or_default();
    let affinity = store.ranked_affinity_tracks(hour, 16).unwrap_or_default();

    let mut charts_tracks = Vec::new();
    if provider_enabled {
        if let Ok(res) = catalog.charts(store, refresh).await {
            charts_tracks = res.tracks;
        }
    }
    let audius_tracks = audius
        .list(store, String::new(), false)
        .await
        .map(|r| r.tracks)
        .unwrap_or_default();

    // 1. Shortcuts (Nghe lại nhanh): top affinity tracks, padded with charts/audius on cold start
    let mut shortcuts = Vec::new();
    let mut shortcut_seen = HashSet::new();
    let mut shortcut_titles = HashSet::new();
    for (track, _) in &affinity {
        if shortcuts.len() >= 8 {
            break;
        }
        if skipped.contains(&track.id) {
            continue;
        }
        let tk = normalize_title_key(&track.title);
        if shortcut_seen.insert(track.id.clone()) && (tk.is_empty() || shortcut_titles.insert(tk)) {
            shortcuts.push(track.clone());
        }
    }
    for track in charts_tracks.iter().chain(audius_tracks.iter()) {
        if shortcuts.len() >= 8 {
            break;
        }
        if skipped.contains(&track.id) {
            continue;
        }
        let tk = normalize_title_key(&track.title);
        if shortcut_seen.insert(track.id.clone()) && (tk.is_empty() || shortcut_titles.insert(tk)) {
            shortcuts.push(track.clone());
        }
    }

    // 2. Discover Mix (BaRT-inspired ~75% radio from top seeds + ~25% exploration)
    let seeds: Vec<Track> = affinity
        .iter()
        .map(|(t, _)| t.clone())
        .filter(|t| remote_track_id(&t.id) && !skipped.contains(&t.id))
        .take(3)
        .collect();

    let mut exploit_pool = Vec::new();
    let mut seed_excludes: Vec<String> = seeds.iter().map(|t| t.id.clone()).collect();
    seed_excludes.extend(skipped.iter().cloned());

    for seed in &seeds {
        if let Ok(rel) = related_tracks(
            catalog,
            audius,
            store,
            &seed.id,
            Some(&seed.title),
            Some(&seed.artist),
            &seed_excludes,
            provider_enabled,
        )
        .await
        {
            for item in rel.into_iter().take(5) {
                seed_excludes.push(item.id.clone());
                exploit_pool.push(item);
            }
        }
    }

    let mut explore_pool = Vec::new();
    let mut seen_discover_ids: HashSet<String> = skipped.clone();
    for s in &seeds {
        seen_discover_ids.insert(s.id.clone());
    }
    for t in audius_tracks.iter().chain(charts_tracks.iter()) {
        if !seen_discover_ids.contains(&t.id) && !shortcut_seen.contains(&t.id) {
            explore_pool.push(t.clone());
        }
    }

    // Interleave 3 exploit : 1 explore
    let mut combined_discover = Vec::new();
    let mut ei = 0;
    let mut xi = 0;
    while combined_discover.len() < 24 && (ei < exploit_pool.len() || xi < explore_pool.len()) {
        for _ in 0..3 {
            if ei < exploit_pool.len() {
                combined_discover.push(exploit_pool[ei].clone());
                ei += 1;
            }
        }
        if xi < explore_pool.len() {
            combined_discover.push(explore_pool[xi].clone());
            xi += 1;
        }
    }
    let discover = filter_and_diversify_radio(combined_discover, None, &seen_discover_ids, 16);

    // 3. New Releases (from subscribed channels within 28 days, padded with top artists/charts)
    let mut new_releases = Vec::new();
    let mut nr_seen = HashSet::new();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let cutoff = now - 28 * 86_400;

    if let Ok(subs) = store.list_subscriptions() {
        if !subs.is_empty() {
            if let Ok(feed) = yt.subscriptions_feed(store, false).await {
                let mut music_vids = Vec::new();
                for v in feed.videos {
                    if v.is_live || v.duration < 60 || v.duration > 600 {
                        continue;
                    }
                    if let Some(pub_at) = v.published_at {
                        if pub_at < cutoff {
                            continue;
                        }
                    }
                    let id = format!("yt:{}", v.id);
                    if skipped.contains(&id) || !nr_seen.insert(id.clone()) {
                        continue;
                    }
                    music_vids.push(Track {
                        id,
                        title: v.title,
                        artist: v.channel_name,
                        image: v.thumbnail,
                        duration: v.duration,
                        album: "Mới phát hành".into(),
                    });
                    if music_vids.len() >= 8 {
                        break;
                    }
                }
                let _ = store.upsert_tracks(&music_vids);
                new_releases.extend(music_vids);
            }
        }
    }

    if new_releases.len() < 6 && provider_enabled {
        let top_artists = store.top_artists(2).unwrap_or_default();
        for artist in top_artists {
            if new_releases.len() >= 10 {
                break;
            }
            if let Ok(found) = catalog.search(store, artist, Kind::Tracks, false).await {
                for t in found.tracks.into_iter().take(4) {
                    if !skipped.contains(&t.id) && nr_seen.insert(t.id.clone()) {
                        new_releases.push(t);
                    }
                }
            }
        }
    }
    if new_releases.len() < 6 {
        for t in charts_tracks.iter() {
            if new_releases.len() >= 8 {
                break;
            }
            if !skipped.contains(&t.id) && !shortcut_seen.contains(&t.id) && nr_seen.insert(t.id.clone()) {
                new_releases.push(t.clone());
            }
        }
    }

    let result = HomeRecommendations {
        greeting: greeting.into(),
        subtitle: subtitle.into(),
        shortcuts,
        discover,
        new_releases,
        source: CacheSource::Live,
    };

    let mut to_save = Vec::new();
    to_save.extend(result.shortcuts.iter().cloned());
    to_save.extend(result.discover.iter().cloned());
    to_save.extend(result.new_releases.iter().cloned());
    if let Ok(json) = serde_json::to_string(&result) {
        let _ = store.cache_put(&cache_key, &json, &to_save);
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk(id: &str, title: &str, artist: &str) -> Track {
        Track {
            id: id.into(),
            title: title.into(),
            artist: artist.into(),
            image: String::new(),
            duration: 200,
            album: String::new(),
        }
    }

    #[test]
    fn normalize_title_matches_variants_and_separates_different_songs() {
        let base = normalize_title_key("Nơi Này Có Anh");
        assert_eq!(base, normalize_title_key("Nơi Này Có Anh (Official MV)"));
        assert_eq!(base, normalize_title_key("Nơi Này Có Anh - Lofi Cover"));
        assert_eq!(base, normalize_title_key("Nơi Này Có Anh [Lyrics Video]"));
        assert_ne!(base, normalize_title_key("Lạc Trôi"));
    }

    #[test]
    fn radio_filter_drops_same_title_skips_and_interleaves_artists() {
        let candidates = vec![
            mk("ytm:1", "Nơi Này Có Anh (Remix)", "Artist A"),
            mk("ytm:2", "Song Two", "Artist B"),
            mk("ytm:3", "Song Three", "Artist B"),
            mk("ytm:4", "Song Four", "Artist B"),
            mk("ytm:5", "Song Five", "Artist C"),
            mk("ytm:6", "Skipped Track", "Artist D"),
        ];
        let mut exclude = HashSet::new();
        exclude.insert("ytm:6".to_string());
        let seed_key = normalize_title_key("Nơi Này Có Anh");
        let out = filter_and_diversify_radio(candidates, Some(&seed_key), &exclude, 10);
        assert!(!out.iter().any(|t| t.id == "ytm:1"));
        assert!(!out.iter().any(|t| t.id == "ytm:6"));
        // Artist B should not appear back-to-back before Artist C
        assert_eq!(out[0].artist, "Artist B");
        assert_eq!(out[1].artist, "Artist C");
    }
}
