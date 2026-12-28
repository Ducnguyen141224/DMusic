use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Mutex;

use crate::{
    catalog::CacheSource,
    model::{safe_artwork, soundcloud_id, AppError, Result, Track},
    store::Store,
};

const API_BASE: &str = "https://api-v2.soundcloud.com";
const DISCOVER_URL: &str = "https://soundcloud.com/discover";
const CLIENT_ID_TTL: Duration = Duration::from_secs(6 * 60 * 60);
const DEFAULT_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

pub fn soundcloud_headers() -> Vec<(String, String)> {
    vec![
        ("User-Agent".to_owned(), DEFAULT_UA.to_owned()),
        ("Origin".to_owned(), "https://soundcloud.com".to_owned()),
        ("Referer".to_owned(), "https://soundcloud.com/".to_owned()),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundCloudPlaylist {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub image: String,
    pub track_count: usize,
    pub permalink_url: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundCloudResults {
    pub tracks: Vec<Track>,
    pub playlists: Vec<SoundCloudPlaylist>,
    pub source: CacheSource,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundCloudSection {
    pub id: String,
    pub title: String,
    pub playlists: Vec<SoundCloudPlaylist>,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundCloudHome {
    pub sections: Vec<SoundCloudSection>,
    pub tracks: Vec<Track>,
    pub source: CacheSource,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundCloudPlaylistDetail {
    pub playlist: SoundCloudPlaylist,
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub source: CacheSource,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SoundCloudResolveResult {
    Track { track: Track },
    Playlist { detail: SoundCloudPlaylistDetail },
}

pub struct SoundCloud {
    http: Client,
    client_id: Mutex<Option<(String, Instant)>>,
    permalinks: Mutex<HashMap<String, String>>,
}

impl SoundCloud {
    pub fn new() -> reqwest::Result<Self> {
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(15))
            .user_agent(DEFAULT_UA)
            .build()?;
        Ok(Self {
            http,
            client_id: Mutex::new(None),
            permalinks: Mutex::new(HashMap::new()),
        })
    }

    async fn get_client_id(&self, force_refresh: bool) -> Result<String> {
        {
            let guard = self.client_id.lock().await;
            if !force_refresh {
                if let Some((ref id, fetched_at)) = *guard {
                    if fetched_at.elapsed() < CLIENT_ID_TTL {
                        return Ok(id.clone());
                    }
                }
            }
        }

        let html = self
            .http
            .get(DISCOVER_URL)
            .send()
            .await
            .map_err(|_| AppError::SoundCloudUnavailable)?
            .text()
            .await
            .map_err(|_| AppError::SoundCloudUnavailable)?;

        let mut scripts = extract_bundle_urls_from_html(&html);
        scripts.reverse();

        for url in scripts.into_iter().take(12) {
            let Ok(resp) = self.http.get(&url).send().await else {
                continue;
            };
            if !resp.status().is_success() {
                continue;
            }
            let Ok(js) = resp.text().await else {
                continue;
            };
            if let Some(cid) = extract_client_id_from_js(&js) {
                *self.client_id.lock().await = Some((cid.clone(), Instant::now()));
                return Ok(cid);
            }
        }

        Err(AppError::SoundCloudUnavailable)
    }

    async fn get_json(&self, path: &str, query: Vec<(&str, String)>) -> Result<Value> {
        for attempt in 0..2 {
            let client_id = self.get_client_id(attempt > 0).await?;
            let url = if path.starts_with("http://") || path.starts_with("https://") {
                path.to_owned()
            } else {
                format!("{API_BASE}{path}")
            };

            let mut params: Vec<(&str, String)> = query.clone();
            params.push(("client_id", client_id));

            let resp = self
                .http
                .get(&url)
                .query(&params)
                .send()
                .await
                .map_err(|_| AppError::SoundCloudUnavailable)?;

            match resp.status() {
                StatusCode::OK => {
                    return resp
                        .json::<Value>()
                        .await
                        .map_err(|_| AppError::SoundCloudUnavailable);
                }
                StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN if attempt == 0 => {
                    *self.client_id.lock().await = None;
                    continue;
                }
                StatusCode::TOO_MANY_REQUESTS => return Err(AppError::RateLimited),
                StatusCode::NOT_FOUND | StatusCode::GONE => return Err(AppError::NotFound),
                _ => return Err(AppError::SoundCloudUnavailable),
            }
        }
        Err(AppError::SoundCloudUnavailable)
    }

    pub async fn search(
        &self,
        store: &Store,
        raw_query: &str,
        refresh: bool,
    ) -> Result<SoundCloudResults> {
        let query = raw_query.split_whitespace().collect::<Vec<_>>().join(" ");
        if query.is_empty() || query.chars().count() > 200 || query.chars().any(char::is_control) {
            return Err(AppError::InvalidInput);
        }

        let key = format!("sc:search:{}", query.to_lowercase());
        let cached = store.cache_get(&key)?.and_then(|(raw, fresh)| {
            serde_json::from_str::<SoundCloudResults>(&raw)
                .ok()
                .map(|v| (v, fresh))
        });

        if !refresh {
            if let Some((mut val, true)) = cached.clone() {
                val.source = CacheSource::Cache;
                return Ok(val);
            }
        }

        let (tracks_res, playlists_res) = tokio::join!(
            self.get_json(
                "/search/tracks",
                vec![("q", query.clone()), ("limit", "24".to_owned())],
            ),
            self.get_json(
                "/search/playlists",
                vec![("q", query.clone()), ("limit", "8".to_owned())],
            ),
        );

        let tracks_json = match tracks_res {
            Ok(v) => v,
            Err(err) => {
                if let Some((mut val, _)) = cached {
                    val.source = CacheSource::StaleCache;
                    return Ok(val);
                }
                return Err(err);
            }
        };

        let mut seen_tracks = HashSet::new();
        let tracks: Vec<Track> = tracks_json
            .get("collection")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(normalize_track)
            .filter(|t| seen_tracks.insert(t.id.clone()))
            .collect();

        let mut seen_pl = HashSet::new();
        let playlists: Vec<SoundCloudPlaylist> = playlists_res
            .ok()
            .and_then(|v| v.get("collection").cloned())
            .and_then(|v| v.as_array().cloned())
            .into_iter()
            .flatten()
            .filter_map(|v| normalize_playlist(&v))
            .filter(|p| seen_pl.insert(p.id.clone()))
            .collect();

        let result = SoundCloudResults {
            tracks,
            playlists,
            source: CacheSource::Live,
        };
        if let Ok(encoded) = serde_json::to_string(&result) {
            let _ = store.cache_put(&key, &encoded, &result.tracks);
        }
        Ok(result)
    }

    pub async fn home(&self, store: &Store, refresh: bool) -> Result<SoundCloudHome> {
        let key = "sc:home:vi";
        let cached = store.cache_get(key)?.and_then(|(raw, fresh)| {
            serde_json::from_str::<SoundCloudHome>(&raw)
                .ok()
                .map(|v| (v, fresh))
        });

        if !refresh {
            if let Some((mut val, true)) = cached.clone() {
                val.source = CacheSource::Cache;
                return Ok(val);
            }
        }

        let (mixed_res, remix_res, lofi_res, vina_res) = tokio::join!(
            self.get_json("/mixed-selections", vec![("limit", "6".to_owned())]),
            self.get_json(
                "/search/tracks",
                vec![("q", "remix việt hot".to_owned()), ("limit", "12".to_owned())],
            ),
            self.get_json(
                "/search/tracks",
                vec![("q", "lofi chill vietnam".to_owned()), ("limit", "10".to_owned())],
            ),
            self.get_json(
                "/search/tracks",
                vec![("q", "vinahouse nonstop".to_owned()), ("limit", "8".to_owned())],
            ),
        );

        let mut sections = Vec::new();
        let mut all_tracks = Vec::new();
        let mut seen_tracks = HashSet::new();

        for (id, title, res) in [
            ("remix-vi", "Remix Việt nổi bật", remix_res),
            ("lofi-vi", "Lofi Chill Việt Nam", lofi_res),
            ("vinahouse", "Vinahouse & Mixset", vina_res),
        ] {
            if let Ok(val) = res {
                let mut sec_tracks = Vec::new();
                for item in val
                    .get("collection")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                {
                    if let Some(track) = normalize_track(item) {
                        if seen_tracks.insert(track.id.clone()) {
                            all_tracks.push(track.clone());
                            sec_tracks.push(track);
                        }
                    }
                }
                if !sec_tracks.is_empty() {
                    sections.push(SoundCloudSection {
                        id: id.to_owned(),
                        title: title.to_owned(),
                        playlists: Vec::new(),
                        tracks: sec_tracks,
                    });
                }
            }
        }

        if let Ok(mixed) = mixed_res {
            for (idx, item) in mixed
                .get("collection")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .enumerate()
            {
                let title = item
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_owned();
                if title.is_empty() {
                    continue;
                }
                let mut playlists = Vec::new();
                let mut sec_tracks = Vec::new();
                for sub in item
                    .pointer("/items/collection")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                {
                    let kind = sub.get("kind").and_then(Value::as_str).unwrap_or("");
                    if kind == "playlist" || kind == "system-playlist" {
                        if let Some(pl) = normalize_playlist(sub) {
                            playlists.push(pl);
                        }
                    } else if kind == "track" {
                        if let Some(track) = normalize_track(sub) {
                            if seen_tracks.insert(track.id.clone()) {
                                all_tracks.push(track.clone());
                            }
                            sec_tracks.push(track);
                        }
                    }
                }
                if !playlists.is_empty() || !sec_tracks.is_empty() {
                    sections.push(SoundCloudSection {
                        id: format!("mixed-{idx}"),
                        title,
                        playlists,
                        tracks: sec_tracks,
                    });
                }
            }
        }

        if sections.is_empty() {
            if let Some((mut val, _)) = cached {
                val.source = CacheSource::StaleCache;
                return Ok(val);
            }
            return Err(AppError::SoundCloudUnavailable);
        }

        let home = SoundCloudHome {
            sections,
            tracks: all_tracks,
            source: CacheSource::Live,
        };
        if let Ok(encoded) = serde_json::to_string(&home) {
            let _ = store.cache_put(key, &encoded, &home.tracks);
        }
        Ok(home)
    }

    async fn hydrate_playlist(&self, raw: &Value) -> Result<SoundCloudPlaylistDetail> {
        let playlist = normalize_playlist(raw).ok_or(AppError::NotFound)?;
        let raw_tracks = raw
            .get("tracks")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        let mut resolved: HashMap<u64, Track> = HashMap::new();
        let mut missing_ids: Vec<u64> = Vec::new();
        let mut order: Vec<u64> = Vec::new();

        for item in &raw_tracks {
            let Some(tid) = item.get("id").and_then(Value::as_u64) else {
                continue;
            };
            order.push(tid);
            if item.get("title").and_then(Value::as_str).is_some() {
                if let Some(t) = normalize_track(item) {
                    resolved.insert(tid, t);
                }
            } else {
                missing_ids.push(tid);
            }
        }

        for chunk in missing_ids.chunks(50) {
            let ids_csv = chunk
                .iter()
                .map(|id| id.to_string())
                .collect::<Vec<_>>()
                .join(",");
            if let Ok(Value::Array(items)) = self
                .get_json("/tracks", vec![("ids", ids_csv)])
                .await
            {
                for item in &items {
                    if let (Some(tid), Some(t)) =
                        (item.get("id").and_then(Value::as_u64), normalize_track(item))
                    {
                        resolved.insert(tid, t);
                    }
                }
            }
        }

        let mut seen = HashSet::new();
        let tracks = order
            .into_iter()
            .filter_map(|tid| resolved.remove(&tid))
            .filter(|t| seen.insert(t.id.clone()))
            .collect();

        Ok(SoundCloudPlaylistDetail {
            playlist,
            tracks,
            source: CacheSource::Live,
        })
    }

    pub async fn playlist_detail(
        &self,
        store: &Store,
        raw_id: &str,
        refresh: bool,
    ) -> Result<SoundCloudPlaylistDetail> {
        let numeric = raw_id.strip_prefix("scpl:").unwrap_or(raw_id);
        if numeric.is_empty() || numeric.len() > 24 || !numeric.bytes().all(|b| b.is_ascii_digit())
        {
            return Err(AppError::InvalidInput);
        }

        let key = format!("sc:playlist:{numeric}");
        let cached = store.cache_get(&key)?.and_then(|(raw, fresh)| {
            serde_json::from_str::<SoundCloudPlaylistDetail>(&raw)
                .ok()
                .map(|v| (v, fresh))
        });
        if !refresh {
            if let Some((mut val, true)) = cached.clone() {
                val.source = CacheSource::Cache;
                return Ok(val);
            }
        }

        let raw = match self.get_json(&format!("/playlists/{numeric}"), Vec::new()).await {
            Ok(v) => v,
            Err(err) => {
                if let Some((mut val, _)) = cached {
                    val.source = CacheSource::StaleCache;
                    return Ok(val);
                }
                return Err(err);
            }
        };

        let detail = self.hydrate_playlist(&raw).await?;
        if let Ok(encoded) = serde_json::to_string(&detail) {
            let _ = store.cache_put(&key, &encoded, &detail.tracks);
        }
        Ok(detail)
    }

    pub async fn resolve_url(
        &self,
        store: &Store,
        raw_url: &str,
    ) -> Result<SoundCloudResolveResult> {
        let clean = raw_url.trim();
        if !is_soundcloud_url(clean) {
            return Err(AppError::InvalidInput);
        }
        let target = if clean.starts_with("http://") || clean.starts_with("https://") {
            clean.to_owned()
        } else {
            format!("https://{clean}")
        };

        let raw = self.get_json("/resolve", vec![("url", target)]).await?;
        let kind = raw.get("kind").and_then(Value::as_str).unwrap_or("");
        match kind {
            "track" => {
                let track = normalize_track(&raw).ok_or(AppError::StreamUnavailable)?;
                if let (Some(sc_id), Some(url)) =
                    (soundcloud_id(&track.id), extract_permalink_url(&raw))
                {
                    self.permalinks.lock().await.insert(sc_id.to_owned(), url);
                }
                persist_resolved_tracks(store, std::slice::from_ref(&track))?;
                Ok(SoundCloudResolveResult::Track { track })
            }
            "playlist" => {
                let detail = self.hydrate_playlist(&raw).await?;
                persist_resolved_tracks(store, &detail.tracks)?;
                Ok(SoundCloudResolveResult::Playlist { detail })
            }
            _ => Err(AppError::NotFound),
        }
    }

    pub async fn related(&self, store: &Store, sc_id: &str) -> Result<Vec<Track>> {
        if sc_id.is_empty() || sc_id.len() > 20 || !sc_id.bytes().all(|b| b.is_ascii_digit()) {
            return Err(AppError::InvalidInput);
        }
        let key = format!("sc:related:v3:{sc_id}");
        if let Some((raw, true)) = store.cache_get(&key)? {
            if let Ok(tracks) = serde_json::from_str::<Vec<Track>>(&raw) {
                return Ok(tracks);
            }
        }
        let raw = self
            .get_json(
                &format!("/tracks/{sc_id}/related"),
                vec![("limit", "40".to_owned())],
            )
            .await?;
        let mut seen = HashSet::new();
        let tracks: Vec<Track> = raw
            .get("collection")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(normalize_track)
            .filter(|t| seen.insert(t.id.clone()))
            .collect();
        if let Ok(encoded) = serde_json::to_string(&tracks) {
            let _ = store.cache_put(&key, &encoded, &tracks);
        }
        Ok(tracks)
    }

    pub async fn track_permalink_url(&self, sc_id: &str) -> Result<String> {
        let full_id = format!("sc:{sc_id}");
        if soundcloud_id(&full_id).is_none() {
            return Err(AppError::InvalidInput);
        }
        if let Some(cached) = self.permalinks.lock().await.get(sc_id).cloned() {
            return Ok(cached);
        }
        let raw = self.get_json(&format!("/tracks/{sc_id}"), Vec::new()).await?;
        let permalink = extract_permalink_url(&raw).ok_or(AppError::NotFound)?;
        let mut cache = self.permalinks.lock().await;
        if cache.len() > 1000 {
            cache.clear();
        }
        cache.insert(sc_id.to_owned(), permalink.clone());
        Ok(permalink)
    }

    pub async fn resolve_hls_url(
        &self,
        sc_id: &str,
    ) -> Result<(String, Vec<(String, String)>)> {
        let full_id = format!("sc:{sc_id}");
        if soundcloud_id(&full_id).is_none() {
            return Err(AppError::InvalidInput);
        }
        let raw = self.get_json(&format!("/tracks/{sc_id}"), Vec::new()).await?;
        if let Some(permalink) = extract_permalink_url(&raw) {
            let mut cache = self.permalinks.lock().await;
            if cache.len() > 1000 {
                cache.clear();
            }
            cache.insert(sc_id.to_owned(), permalink);
        }
        let track_auth = raw
            .get("track_authorization")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);

        let transcodings = raw
            .pointer("/media/transcodings")
            .and_then(Value::as_array)
            .ok_or(AppError::StreamUnavailable)?;

        let candidates = pick_hls_transcodings(transcodings);
        if candidates.is_empty() {
            return Err(AppError::StreamUnavailable);
        }

        for candidate_url in candidates {
            let mut params = Vec::new();
            if let Some(ref auth) = track_auth {
                params.push(("track_authorization", auth.clone()));
            }
            if let Ok(resolved) = self.get_json(&candidate_url, params).await {
                if let Some(m3u8_url) = resolved
                    .get("url")
                    .and_then(Value::as_str)
                    .filter(|s| s.starts_with("https://"))
                {
                    return Ok((m3u8_url.to_owned(), soundcloud_headers()));
                }
            }
        }

        Err(AppError::StreamUnavailable)
    }
}

pub fn extract_permalink_url(raw: &Value) -> Option<String> {
    let candidate = raw.get("permalink_url").and_then(Value::as_str)?.trim();
    if candidate.starts_with("https://") && is_soundcloud_url(candidate) {
        Some(candidate.to_owned())
    } else {
        None
    }
}

fn persist_resolved_tracks(store: &Store, tracks: &[Track]) -> Result<()> {
    if !tracks.is_empty() {
        store.upsert_tracks(tracks)?;
    }
    Ok(())
}

pub fn is_soundcloud_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 512 || trimmed.contains(char::is_whitespace) {
        return false;
    }
    let normalized = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_owned()
    } else if trimmed.starts_with("soundcloud.com/")
        || trimmed.starts_with("www.soundcloud.com/")
        || trimmed.starts_with("m.soundcloud.com/")
        || trimmed.starts_with("on.soundcloud.com/")
    {
        format!("https://{trimmed}")
    } else {
        return false;
    };
    let Ok(parsed) = url::Url::parse(&normalized) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host_ok = matches!(
        host.to_ascii_lowercase().as_str(),
        "soundcloud.com" | "www.soundcloud.com" | "m.soundcloud.com" | "on.soundcloud.com"
    );
    host_ok && parsed.path().len() > 1
}

pub fn extract_bundle_urls_from_html(html: &str) -> Vec<String> {
    let needle = "https://a-v2.sndcdn.com/assets/";
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut offset = 0;
    while let Some(rel) = html[offset..].find(needle) {
        let start = offset + rel;
        let rest = &html[start..];
        let end = rest
            .find(|c: char| matches!(c, '"' | '\'' | ' ' | '\n' | '\r' | '<' | '>' | ')'))
            .unwrap_or(rest.len());
        let candidate = &rest[..end];
        if candidate.ends_with(".js") && seen.insert(candidate.to_owned()) {
            out.push(candidate.to_owned());
        }
        offset = start + needle.len();
    }
    out
}

pub fn extract_client_id_from_js(js: &str) -> Option<String> {
    let needle = "client_id";
    let mut offset = 0;
    while let Some(rel) = js[offset..].find(needle) {
        let pos = offset + rel + needle.len();
        let rest = js[pos..].trim_start();
        let Some(after_sep) = rest.strip_prefix(':').or_else(|| rest.strip_prefix('=')) else {
            offset = pos;
            continue;
        };
        let after_sep = after_sep.trim_start();
        let quote = after_sep.as_bytes().first().copied();
        if matches!(quote, Some(b'"') | Some(b'\'')) {
            let q = quote.unwrap() as char;
            let val_start = &after_sep[1..];
            if let Some(end) = val_start.find(q) {
                let token = &val_start[..end];
                if (20..=40).contains(&token.len())
                    && token.bytes().all(|b| b.is_ascii_alphanumeric())
                {
                    return Some(token.to_owned());
                }
            }
        }
        offset = pos;
    }
    None
}

pub fn upgrade_artwork(url: &str) -> String {
    let candidate = if url.contains("-large.") {
        url.replace("-large.", "-t500x500.")
    } else {
        url.to_owned()
    };
    if candidate.len() <= 2048 && safe_artwork(&candidate) {
        candidate
    } else if url.len() <= 2048 && safe_artwork(url) {
        url.to_owned()
    } else {
        String::new()
    }
}

pub fn pick_hls_transcodings(transcodings: &[Value]) -> Vec<String> {
    let mut scored: Vec<(u8, String)> = Vec::new();
    for tr in transcodings {
        if tr.get("snipped").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        let protocol = tr
            .pointer("/format/protocol")
            .and_then(Value::as_str)
            .unwrap_or("");
        if protocol != "hls" {
            continue;
        }
        let preset = tr.get("preset").and_then(Value::as_str).unwrap_or("");
        if preset == "abr_sq" {
            continue;
        }
        let Some(url) = tr
            .get("url")
            .and_then(Value::as_str)
            .filter(|u| u.starts_with("https://api-v2.soundcloud.com/"))
        else {
            continue;
        };
        let rank = match preset {
            "aac_160k" => 3,
            "aac_96k" => 2,
            _ => 1,
        };
        scored.push((rank, url.to_owned()));
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    scored.into_iter().map(|(_, u)| u).collect()
}

pub fn normalize_track(raw: &Value) -> Option<Track> {
    let id_num = raw.get("id").and_then(Value::as_u64)?;
    let id = format!("sc:{id_num}");
    soundcloud_id(&id)?;

    let policy = raw.get("policy").and_then(Value::as_str).unwrap_or("ALLOW");
    if matches!(policy, "SNIP" | "BLOCK") {
        return None;
    }

    let duration_ms = raw.get("duration").and_then(Value::as_u64).unwrap_or(0);
    let full_duration_ms = raw
        .get("full_duration")
        .and_then(Value::as_u64)
        .unwrap_or(duration_ms);
    if duration_ms == 0 || (full_duration_ms > 0 && duration_ms + 2000 < full_duration_ms) {
        return None;
    }

    let transcodings = raw.pointer("/media/transcodings").and_then(Value::as_array)?;
    if pick_hls_transcodings(transcodings).is_empty() {
        return None;
    }

    let title = raw.get("title").and_then(Value::as_str)?.trim();
    if title.is_empty() {
        return None;
    }

    let artist = raw
        .pointer("/user/username")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("SoundCloud");

    let image = raw
        .get("artwork_url")
        .and_then(Value::as_str)
        .or_else(|| raw.pointer("/user/avatar_url").and_then(Value::as_str))
        .map(upgrade_artwork)
        .unwrap_or_default();

    Some(Track {
        id,
        title: title.to_owned(),
        artist: artist.to_owned(),
        image,
        duration: ((duration_ms + 500) / 1000) as u32,
        album: "SoundCloud".to_owned(),
        genre: raw.get("genre").and_then(Value::as_str).map(str::trim)
            .filter(|g| !g.is_empty() && g.len() <= 128).map(str::to_owned),
    })
}

pub fn normalize_playlist(raw: &Value) -> Option<SoundCloudPlaylist> {
    let id_num = raw.get("id").and_then(Value::as_u64)?;
    let title = raw.get("title").and_then(Value::as_str)?.trim();
    if title.is_empty() {
        return None;
    }
    let author = raw
        .pointer("/user/username")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("SoundCloud");
    let track_count = raw
        .get("track_count")
        .and_then(Value::as_u64)
        .map(|n| n as usize)
        .or_else(|| raw.get("tracks").and_then(Value::as_array).map(Vec::len))
        .unwrap_or(0);
    let permalink_url = raw
        .get("permalink_url")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    let image = raw
        .get("artwork_url")
        .and_then(Value::as_str)
        .or_else(|| {
            raw.get("tracks")
                .and_then(Value::as_array)
                .and_then(|arr| {
                    arr.iter()
                        .find_map(|t| t.get("artwork_url").and_then(Value::as_str))
                })
        })
        .or_else(|| raw.pointer("/user/avatar_url").and_then(Value::as_str))
        .map(upgrade_artwork)
        .unwrap_or_default();
    let subtitle = if track_count > 0 {
        format!("{author} · {track_count} bài")
    } else {
        author.to_owned()
    };

    Some(SoundCloudPlaylist {
        id: format!("scpl:{id_num}"),
        title: title.to_owned(),
        subtitle,
        image,
        track_count,
        permalink_url,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn extracts_bundle_urls_and_client_id_from_js() {
        let html = r#"<script src="https://a-v2.sndcdn.com/assets/0-aaa.js"></script><script src='https://a-v2.sndcdn.com/assets/55-75195bf6.js'></script>"#;
        let urls = extract_bundle_urls_from_html(html);
        assert_eq!(urls.len(), 2);
        assert_eq!(urls[1], "https://a-v2.sndcdn.com/assets/55-75195bf6.js");

        let js = r#"var x={client_id:"AbCdEf0123456789GhIjKlMnOpQrStUv",other:1};"#;
        assert_eq!(
            extract_client_id_from_js(js).as_deref(),
            Some("AbCdEf0123456789GhIjKlMnOpQrStUv")
        );
    }

    #[test]
    fn picks_aac_160k_first_and_skips_snipped_and_abr_sq() {
        let trans = vec![
            json!({
                "url": "https://api-v2.soundcloud.com/media/sc:1/abr",
                "preset": "abr_sq",
                "snipped": false,
                "format": { "protocol": "hls" }
            }),
            json!({
                "url": "https://api-v2.soundcloud.com/media/sc:1/96",
                "preset": "aac_96k",
                "snipped": false,
                "format": { "protocol": "hls" }
            }),
            json!({
                "url": "https://api-v2.soundcloud.com/media/sc:1/160",
                "preset": "aac_160k",
                "snipped": false,
                "format": { "protocol": "hls" }
            }),
            json!({
                "url": "https://api-v2.soundcloud.com/media/sc:1/snip",
                "preset": "aac_160k",
                "snipped": true,
                "format": { "protocol": "hls" }
            }),
        ];
        let urls = pick_hls_transcodings(&trans);
        assert_eq!(
            urls,
            vec![
                "https://api-v2.soundcloud.com/media/sc:1/160",
                "https://api-v2.soundcloud.com/media/sc:1/96",
            ]
        );
    }

    #[test]
    fn normalize_track_filters_go_plus_previews_and_upgrades_art() {
        let full = json!({
            "id": 341606513,
            "genre": "Dance & EDM",
            "title": "Lạc Trôi (Triple D Remix)",
            "user": { "username": "Triple D" },
            "duration": 261000,
            "full_duration": 261000,
            "policy": "ALLOW",
            "artwork_url": "https://i1.sndcdn.com/artworks-abc-large.jpg",
            "media": {
                "transcodings": [
                    {
                        "url": "https://api-v2.soundcloud.com/media/sc:341606513/160",
                        "preset": "aac_160k",
                        "snipped": false,
                        "format": { "protocol": "hls" }
                    }
                ]
            }
        });
        let track = normalize_track(&full).expect("should parse full track");
        assert_eq!(track.id, "sc:341606513");
        assert_eq!(track.duration, 261);
        assert_eq!(track.genre.as_deref(), Some("Dance & EDM"));
        assert_eq!(track.album, "SoundCloud");
        assert_eq!(track.image, "https://i1.sndcdn.com/artworks-abc-t500x500.jpg");

        let mut snip = full.clone();
        snip["policy"] = json!("SNIP");
        assert!(normalize_track(&snip).is_none());

        let mut short_preview = full.clone();
        short_preview["duration"] = json!(30000);
        short_preview["full_duration"] = json!(261000);
        assert!(normalize_track(&short_preview).is_none());
    }

    #[test]
    fn validates_soundcloud_urls_strictly() {
        assert!(is_soundcloud_url("https://soundcloud.com/sontungmtp/lac-troi-remix"));
        assert!(is_soundcloud_url("soundcloud.com/user/sets/chill-mix"));
        assert!(is_soundcloud_url("https://on.soundcloud.com/xyz123"));
        assert!(!is_soundcloud_url("https://soundcloud.com/"));
        assert!(!is_soundcloud_url("https://evil.com/soundcloud.com/track"));
        assert!(!is_soundcloud_url("sơn tùng remix"));
    }

    #[test]
    fn resolved_soundcloud_track_persists_for_favorite_and_history() {
        let dir = std::env::temp_dir().join(format!("dmusic-sc-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("dmusic.sqlite3")).unwrap();
        let track = Track {
            id: "sc:341606513".to_owned(),
            title: "Lạc Trôi (Triple D Remix)".to_owned(),
            artist: "Triple D".to_owned(),
            image: "https://i1.sndcdn.com/artworks-abc-t500x500.jpg".to_owned(),
            duration: 261,
            album: "SoundCloud".to_owned(),
            genre: None,
        };
        persist_resolved_tracks(&store, std::slice::from_ref(&track)).unwrap();
        let lib = store
            .change(crate::store::LibraryAction::Favorite {
                id: track.id.clone(),
                enabled: true,
            })
            .unwrap();
        assert!(lib.favorites.contains(&track.id));
        store.record_play(&track.id).unwrap();
        assert!(store.history().unwrap().contains(&track.id));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn extracts_valid_https_soundcloud_permalink_only() {
        let valid = json!({
            "permalink_url": "https://soundcloud.com/tripled-duongdaiduong/son-tung-mtp-lac-troi-triple-d-remix"
        });
        assert_eq!(
            extract_permalink_url(&valid).as_deref(),
            Some("https://soundcloud.com/tripled-duongdaiduong/son-tung-mtp-lac-troi-triple-d-remix")
        );
        assert_eq!(
            extract_permalink_url(&json!({ "permalink_url": "http://soundcloud.com/user/track" })),
            None
        );
        assert_eq!(
            extract_permalink_url(&json!({ "permalink_url": "https://evil.com/user/track" })),
            None
        );
        assert_eq!(extract_permalink_url(&json!({})), None);
    }
}
