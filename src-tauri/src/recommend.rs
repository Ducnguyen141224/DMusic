use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::{
    audius::Audius,
    catalog::{CacheSource, Catalog, Kind},
    model::{remote_track_id, soundcloud_id, video_id, Result, Track},
    soundcloud::SoundCloud,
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

fn has_vietnamese_diacritics(s: &str) -> bool {
    s.chars().any(|c| {
        matches!(
            c,
            'đ' | 'Đ'
                | 'ă'
                | 'Ă'
                | 'ơ'
                | 'Ơ'
                | 'ư'
                | 'Ư'
                | 'ạ'
                | 'Ạ'
                | 'ậ'
                | 'Ậ'
                | 'ặ'
                | 'Ặ'
                | 'ẹ'
                | 'Ẹ'
                | 'ệ'
                | 'Ệ'
                | 'ị'
                | 'Ị'
                | 'ọ'
                | 'Ọ'
                | 'ộ'
                | 'Ộ'
                | 'ợ'
                | 'Ợ'
                | 'ụ'
                | 'Ụ'
                | 'ự'
                | 'Ự'
                | 'ỵ'
                | 'Ỵ'
                | 'ả'
                | 'Ả'
                | 'ẩ'
                | 'Ẩ'
                | 'ẳ'
                | 'Ẳ'
                | 'ẻ'
                | 'Ẻ'
                | 'ể'
                | 'Ể'
                | 'ỉ'
                | 'Ỉ'
                | 'ỏ'
                | 'Ỏ'
                | 'ổ'
                | 'Ổ'
                | 'ở'
                | 'Ở'
                | 'ủ'
                | 'Ủ'
                | 'ử'
                | 'Ử'
                | 'ỷ'
                | 'Ỷ'
                | 'ã'
                | 'Ã'
                | 'ẫ'
                | 'Ẫ'
                | 'ẵ'
                | 'Ẵ'
                | 'ẽ'
                | 'Ẽ'
                | 'ễ'
                | 'Ễ'
                | 'ĩ'
                | 'Ĩ'
                | 'õ'
                | 'Õ'
                | 'ỗ'
                | 'Ỗ'
                | 'ỡ'
                | 'Ỡ'
                | 'ũ'
                | 'Ũ'
                | 'ữ'
                | 'Ữ'
                | 'ỹ'
                | 'Ỹ'
                | 'ầ'
                | 'Ầ'
                | 'ấ'
                | 'Ấ'
                | 'ề'
                | 'Ề'
                | 'ế'
                | 'Ế'
                | 'ồ'
                | 'Ồ'
                | 'ố'
                | 'Ố'
        )
    })
}

const VN_HINT_TOKENS: &[&str] = &[
    "nhạc việt",
    "nhac viet",
    "v-pop",
    "vpop",
    "bolero",
    "sơn tùng",
    "son tung",
    "m-tp",
    "mono",
    "hieuthuhai",
    "tlinh",
    "wren evans",
    "soobin",
    "binz",
    "karik",
    "amee",
    "erik",
    "masew",
    "k-icm",
    "b ray",
    "justatee",
    "rhymastic",
    "low g",
    "obito",
    "mck",
    "grey d",
    "chillies",
    "mr. siro",
    "quan a.p",
    "quân a.p",
    "hoàng dũng",
    "đức phúc",
    "hòa minzy",
    "bích phương",
    "mỹ tâm",
    "tăng duy tân",
    "phương ly",
    "trúc nhân",
    "phan mạnh quỳnh",
    "bùi anh tuấn",
    "noo phước thịnh",
    "khắc việt",
    "lê bảo bình",
    "đạt g",
    "hoàng thùy linh",
    "thùy chi",
    "hương tràm",
    "bảo anh",
    "tóc tiên",
    "trung quân",
    "văn mai hương",
    "anh tú",
    "đức trường",
    "jack - j97",
    "vũ.",
];

fn has_vietnamese_hint(s: &str) -> bool {
    if has_vietnamese_diacritics(s) {
        return true;
    }
    let lower = s.to_lowercase();
    if VN_HINT_TOKENS.iter().any(|tok| lower.contains(tok)) {
        return true;
    }
    // Match standalone short artist names like "min" carefully so English words like "minutes" don't match.
    lower
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| w == "min")
}

pub fn is_vietnamese_track(title: &str, artist: &str, _id: &str) -> bool {
    has_vietnamese_hint(title) || has_vietnamese_hint(artist)
}

fn diversify_tier(candidates: Vec<Track>, max_items: usize) -> Vec<Track> {
    let mut remaining = candidates;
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
            .or(Some(0));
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

pub fn filter_and_diversify_radio(
    candidates: Vec<Track>,
    seed_title_key: Option<&str>,
    exclude_ids: &HashSet<String>,
    max_items: usize,
) -> Vec<Track> {
    filter_and_diversify_radio_with_lang(candidates, seed_title_key, exclude_ids, max_items, false)
}

pub fn filter_and_diversify_radio_with_lang(
    candidates: Vec<Track>,
    seed_title_key: Option<&str>,
    exclude_ids: &HashSet<String>,
    max_items: usize,
    prefer_vietnamese: bool,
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

    if !prefer_vietnamese {
        return diversify_tier(filtered, max_items);
    }

    let mut vn_tier = Vec::new();
    let mut yt_other = Vec::new();
    let mut aud_other = Vec::new();
    for t in filtered {
        if is_vietnamese_track(&t.title, &t.artist, &t.id) {
            vn_tier.push(t);
        } else if t.id.starts_with("aud:") {
            aud_other.push(t);
        } else {
            yt_other.push(t);
        }
    }

    let vn_out = diversify_tier(vn_tier, max_items);
    if !vn_out.is_empty() {
        return vn_out;
    }

    let mut other_tier = yt_other;
    other_tier.extend(aud_other);
    diversify_tier(other_tier, max_items)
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
    soundcloud: &SoundCloud,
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

    let seed_is_vn = is_vietnamese_track(&title, &artist, seed_id);
    let mut pool = Vec::new();
    if let Some(sc_id) = soundcloud_id(seed_id) {
        if let Ok(related) = soundcloud.related(store, sc_id).await {
            pool.extend(related);
        }
    }
    if provider_enabled && pool.len() < 8 {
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

    let mut diversified = filter_and_diversify_radio_with_lang(
        pool.clone(),
        title_key.as_deref(),
        &excluded,
        20,
        seed_is_vn,
    );

    if diversified.len() < 8 {
        let mut fallback = Vec::new();
        let primary = artist.split([',', '&', '×']).next().unwrap_or("").trim().to_owned();
        if provider_enabled {
            if !primary.is_empty() {
                let q = if seed_is_vn {
                    format!("{primary} nhạc Việt")
                } else {
                    primary.clone()
                };
                if let Ok(found) = catalog.search(store, q, Kind::Tracks, false).await {
                    fallback.extend(found.tracks);
                }
            }
            if diversified.len() + fallback.len() < 12 {
                if let Ok(charts) = catalog.charts(store, false).await {
                    fallback.extend(charts.tracks);
                }
            }
            if seed_is_vn {
                let vn_count = diversified
                    .iter()
                    .chain(fallback.iter())
                    .filter(|t| is_vietnamese_track(&t.title, &t.artist, &t.id))
                    .count();
                if vn_count < 8 {
                    if let Ok(vpop) = catalog
                        .search(store, "V-Pop thịnh hành".into(), Kind::Tracks, false)
                        .await
                    {
                        fallback.extend(vpop.tracks);
                    }
                }
            }
        }

        if !provider_enabled || diversified.len() + fallback.len() < 4 {
            if !primary.is_empty() {
                if let Ok(audius_res) = audius.list(store, primary, false).await {
                    fallback.extend(audius_res.tracks);
                }
            }
            if !(seed_is_vn && provider_enabled) && diversified.len() + fallback.len() < 8 {
                if let Ok(audius_trend) = audius.list(store, String::new(), false).await {
                    fallback.extend(audius_trend.tracks);
                }
            }
        }

        let mut combined_raw = pool;
        combined_raw.extend(fallback);
        diversified = filter_and_diversify_radio_with_lang(
            combined_raw.clone(),
            title_key.as_deref(),
            &excluded,
            20,
            seed_is_vn,
        );
        if diversified.is_empty() && !combined_raw.is_empty() {
            diversified = filter_and_diversify_radio_with_lang(
                combined_raw,
                title_key.as_deref(),
                &excluded,
                20,
                false,
            );
        }
    }

    let _ = store.upsert_tracks(&diversified);
    Ok(diversified)
}

pub async fn home_recommendations(
    catalog: &Catalog,
    audius: &Audius,
    soundcloud: &SoundCloud,
    yt: &YouTube,
    store: &Store,
    local_hour: u8,
    provider_enabled: bool,
    refresh: bool,
) -> Result<HomeRecommendations> {
    let hour = local_hour.min(23);
    let revision = store.history_revision()?;
    // v2 may contain a stale snapshot written by an earlier app after clearing history.
    let cache_key = format!("home_rec:v3:{revision}:{hour}");
    if !refresh {
        if let Ok(Some((json, true))) = store.cache_get(&cache_key) {
            if let Ok(mut cached) = serde_json::from_str::<HomeRecommendations>(&json) {
                if store.history_revision()? == revision {
                    cached.source = CacheSource::Cache;
                    return Ok(cached);
                }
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
            soundcloud,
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
    let user_prefers_vn = seeds.is_empty()
        || seeds
            .iter()
            .filter(|s| is_vietnamese_track(&s.title, &s.artist, &s.id))
            .count()
            * 2
            >= seeds.len();
    let explore_source: Vec<Track> = if !charts_tracks.is_empty() {
        charts_tracks.clone()
    } else {
        audius_tracks.clone()
    };
    for t in &explore_source {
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
    let mut discover = filter_and_diversify_radio_with_lang(
        combined_discover.clone(),
        None,
        &seen_discover_ids,
        16,
        user_prefers_vn,
    );
    if user_prefers_vn && discover.len() < 6 {
        discover = filter_and_diversify_radio_with_lang(
            combined_discover,
            None,
            &seen_discover_ids,
            16,
            false,
        );
    }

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
            if let Ok(feed) = yt.subscriptions_feed(store, false, false).await {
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

    let mut result = HomeRecommendations {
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
    // A clear may have completed during any await above. Validate inside the
    // same write transaction as the cache insert, never with a check-then-write.
    let stored = serde_json::to_string(&result).ok().and_then(|json| {
        store.cache_home_if_current(revision, &cache_key, &json, &to_save).ok()
    });
    let current = match stored {
        Some(current) => current,
        None => store.history_revision()? == revision, // caching remains best effort
    };
    if !current {
        result.shortcuts.clear();
        result.discover.clear();
        result.new_releases.clear();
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

    #[test]
    fn detects_vietnamese_tracks_including_english_titled_vpop() {
        assert!(is_vietnamese_track("Nàng Thơ", "Hoàng Dũng", "ytm:1"));
        assert!(is_vietnamese_track("SUPERCAR", "Sơn Tùng M-TP", "ytm:2"));
        assert!(is_vietnamese_track("Waiting For You", "MONO", "ytm:3"));
        assert!(!is_vietnamese_track("Blinding Lights", "The Weeknd", "ytm:4"));
        assert!(!is_vietnamese_track("Str8 MissiLLz Mix", "@iLLPeTiLL", "aud:5"));
    }

    #[test]
    fn vietnamese_seed_drops_english_drift_tracks() {
        let mut candidates = Vec::new();
        for i in 1..=9 {
            candidates.push(mk(
                &format!("ytm:vn{i}"),
                &format!("Bản Tình Ca Số {i}"),
                &format!("Ca Sĩ {i}"),
            ));
        }
        candidates.push(mk("ytm:en1", "Midnight City", "M83"));
        candidates.push(mk("aud:en2", "Str8 MissiLLz Mix", "@iLLPeTiLL"));
        candidates.push(mk("ytm:en3", "Coldplay Viva", "Coldplay"));

        let out = filter_and_diversify_radio_with_lang(
            candidates,
            None,
            &HashSet::new(),
            20,
            true,
        );
        assert_eq!(out.len(), 9);
        assert!(out
            .iter()
            .all(|t| is_vietnamese_track(&t.title, &t.artist, &t.id)));
    }

    #[test]
    fn english_seed_preserves_english_tracks() {
        let candidates = vec![
            mk("ytm:en1", "Blinding Lights", "The Weeknd"),
            mk("ytm:en2", "Levitating", "Dua Lipa"),
            mk("ytm:vn1", "Nàng Thơ", "Hoàng Dũng"),
        ];
        let out = filter_and_diversify_radio_with_lang(
            candidates,
            None,
            &HashSet::new(),
            10,
            false,
        );
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].id, "ytm:en1");
    }
}
