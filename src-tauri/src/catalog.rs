use std::{
    collections::{HashMap, HashSet},
    path::Path,
    time::{Duration, Instant},
};

use rustypipe::{
    client::RustyPipe,
    model::{
        paginator::Paginator, AlbumItem, ArtistItem, MusicPlaylistItem, Thumbnail, TrackItem,
        VideoItem,
    },
    param::{Country, Language},
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tokio::sync::Mutex;

use crate::{
    model::{safe_artwork, valid_id, video_id, AppError, Result, Track},
    store::Store,
};

const CURSOR_TTL: Duration = Duration::from_secs(600);

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Tracks,
    Videos,
    Albums,
    Artists,
    Playlists,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub image: String,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CacheSource {
    #[default]
    Live,
    Cache,
    StaleCache,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Results {
    pub tracks: Vec<Track>,
    pub entries: Vec<Entry>,
    pub next_cursor: Option<String>,
    pub source: CacheSource,
}

#[derive(Serialize, Deserialize)]
pub struct Detail {
    pub entry: Entry,
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub source: CacheSource,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResult {
    pub synced_lyrics: String,
    pub plain_lyrics: String,
    pub source: Option<String>,
}

#[derive(Clone)]
enum Page {
    Tracks(Paginator<TrackItem>),
    Videos(Paginator<VideoItem>),
    Albums(Paginator<AlbumItem>),
    Artists(Paginator<ArtistItem>),
    Playlists(Paginator<MusicPlaylistItem>),
}

pub struct Catalog {
    client: RustyPipe,
    cursors: Mutex<HashMap<String, (Instant, Page)>>,
    gate: Mutex<Instant>,
    #[cfg(all(debug_assertions, not(any(target_os = "android", target_os = "ios"))))]
    test_connection_failure: bool,
}

fn artwork(items: &[Thumbnail]) -> String {
    items
        .iter()
        .filter(|t| t.url.len() <= 2048 && safe_artwork(&t.url))
        .max_by_key(|t| t.width)
        .map(|t| t.url.clone())
        .unwrap_or_default()
}

fn track(item: TrackItem) -> Option<Track> {
    let id = format!("ytm:{}", item.id);
    video_id(&id)?;
    Some(Track {
        id,
        title: item.name,
        artist: item
            .artists
            .into_iter()
            .map(|a| a.name)
            .collect::<Vec<_>>()
            .join(", "),
        image: artwork(&item.cover),
        duration: item.duration.unwrap_or(0),
        album: item.album.map(|a| a.name).unwrap_or_default(),
    })
}

fn tracks(items: Vec<TrackItem>) -> Vec<Track> {
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter_map(track)
        .filter(|item| seen.insert(item.id.clone()))
        .collect()
}

fn video_track(item: VideoItem) -> Option<Track> {
    if item.is_live || item.is_upcoming {
        return None;
    }
    let id = format!("yt:{}", item.id);
    video_id(&id)?;
    Some(Track {
        id,
        title: item.name,
        artist: item
            .channel
            .map(|c| c.name)
            .unwrap_or_else(|| "YouTube".into()),
        image: artwork(&item.thumbnail),
        duration: item.duration.unwrap_or(0),
        album: "YouTube".into(),
    })
}

fn video_tracks(items: Vec<VideoItem>) -> Vec<Track> {
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter_map(video_track)
        .filter(|item| seen.insert(item.id.clone()))
        .collect()
}

fn map_error(error: rustypipe::error::Error) -> AppError {
    match error {
        rustypipe::error::Error::HttpStatus(429, _) => AppError::RateLimited,
        rustypipe::error::Error::Extraction(rustypipe::error::ExtractionError::NotFound {
            ..
        }) => AppError::NotFound,
        _ => AppError::ProviderUnavailable,
    }
}

fn cached<T: DeserializeOwned>(store: &Store, key: &str) -> Result<Option<(T, bool)>> {
    Ok(store
        .cache_get(key)?
        .and_then(|(json, fresh)| serde_json::from_str(&json).ok().map(|value| (value, fresh))))
}

impl Catalog {
    pub fn raw_client(&self) -> RustyPipe {
        self.client.clone()
    }

    pub fn new(path: &Path) -> Result<Self> {
        let client = RustyPipe::builder()
            .storage_dir(path)
            .no_reporter()
            .n_http_retries(0)
            .build()
            .map_err(map_error)?;
        Ok(Self {
            client,
            cursors: Mutex::new(HashMap::new()),
            gate: Mutex::new(Instant::now()),
            #[cfg(all(debug_assertions, not(any(target_os = "android", target_os = "ios"))))]
            test_connection_failure: std::env::var_os("DMUSIC_TEST_DATA_DIR").is_some()
                && std::env::var_os("DMUSIC_TEST_CATALOG_OFFLINE").as_deref()
                    == Some(std::ffi::OsStr::new("1")),
        })
    }

    async fn request<T>(
        &self,
        operation: impl std::future::Future<Output = std::result::Result<T, rustypipe::error::Error>>,
    ) -> Result<T> {
        #[cfg(all(debug_assertions, not(any(target_os = "android", target_os = "ios"))))]
        if self.test_connection_failure {
            return Err(AppError::ProviderUnavailable);
        }
        let mut next = tokio::time::timeout(Duration::from_secs(3), self.gate.lock())
            .await
            .map_err(|_| AppError::RateLimited)?;
        let wait = next.saturating_duration_since(Instant::now());
        if wait > Duration::from_secs(2) {
            return Err(AppError::RateLimited);
        }
        tokio::time::sleep(wait).await;
        let result = tokio::time::timeout(Duration::from_secs(10), operation)
            .await
            .map_err(|_| AppError::Timeout)
            .and_then(|response| response.map_err(map_error));
        *next = Instant::now()
            + if matches!(result, Err(AppError::RateLimited)) {
                Duration::from_secs(30)
            } else {
                Duration::from_millis(350)
            };
        result
    }

    pub async fn search(
        &self,
        store: &Store,
        text: String,
        kind: Kind,
        refresh: bool,
    ) -> Result<Results> {
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if text.is_empty() || text.chars().count() > 200 || text.chars().any(char::is_control) {
            return Err(AppError::InvalidInput);
        }
        let key = format!("{kind:?}:{}", text.to_lowercase());
        let cache = cached::<Results>(store, &key)?;
        if let Some((cached, true)) = cache.as_ref().filter(|_| !refresh) {
            let mut cached = cached.clone();
            if let Some(cursor) = &cached.next_cursor {
                let cursors = self.cursors.lock().await;
                if !cursors
                    .get(cursor)
                    .is_some_and(|(created, _)| created.elapsed() < CURSOR_TTL)
                {
                    cached.next_cursor = None;
                }
            }
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }
        let query = self.client.query().lang(Language::Vi).country(Country::Vn);
        let response = match kind {
            Kind::Tracks => self
                .request(query.music_search_tracks(&text))
                .await
                .map(|r| Page::Tracks(r.items)),
            Kind::Videos => self
                .request(query.search::<VideoItem, _>(&text))
                .await
                .map(|r| Page::Videos(r.items)),
            Kind::Albums => self
                .request(query.music_search_albums(&text))
                .await
                .map(|r| Page::Albums(r.items)),
            Kind::Artists => self
                .request(query.music_search_artists(&text))
                .await
                .map(|r| Page::Artists(r.items)),
            Kind::Playlists => self
                .request(query.music_search_playlists(&text, true))
                .await
                .map(|r| Page::Playlists(r.items)),
        };
        let result = match response {
            Ok(page) => self.take_page(page).await,
            Err(error) => {
                if let Some((mut cached, _)) = cache {
                    cached.source = CacheSource::StaleCache;
                    cached.next_cursor = None;
                    return Ok(cached);
                }
                return Err(error);
            }
        };
        store.cache_put(
            &key,
            &serde_json::to_string(&result).map_err(|_| AppError::Storage)?,
            &result.tracks,
        )?;
        Ok(result)
    }

    async fn take_page(&self, mut page: Page) -> Results {
        let mut result = Results::default();
        let more = match &mut page {
            Page::Tracks(p) => {
                result.tracks = tracks(std::mem::take(&mut p.items));
                !p.is_exhausted()
            }
            Page::Videos(p) => {
                result.tracks = video_tracks(std::mem::take(&mut p.items));
                !p.is_exhausted()
            }
            Page::Albums(p) => {
                result.entries = std::mem::take(&mut p.items)
                    .into_iter()
                    .map(|a| Entry {
                        id: a.id,
                        title: a.name,
                        subtitle: a
                            .artists
                            .into_iter()
                            .map(|a| a.name)
                            .collect::<Vec<_>>()
                            .join(", "),
                        image: artwork(&a.cover),
                    })
                    .collect();
                !p.is_exhausted()
            }
            Page::Artists(p) => {
                result.entries = std::mem::take(&mut p.items)
                    .into_iter()
                    .map(|a| Entry {
                        id: a.id,
                        title: a.name,
                        subtitle: "Nghệ sĩ".into(),
                        image: artwork(&a.avatar),
                    })
                    .collect();
                !p.is_exhausted()
            }
            Page::Playlists(p) => {
                result.entries = std::mem::take(&mut p.items)
                    .into_iter()
                    .map(|a| Entry {
                        id: a.id,
                        title: a.name,
                        subtitle: "Playlist".into(),
                        image: artwork(&a.thumbnail),
                    })
                    .collect();
                !p.is_exhausted()
            }
        };
        result.entries.retain(|entry| valid_id(&entry.id, 160));
        if more {
            let mut cursors = self.cursors.lock().await;
            cursors.retain(|_, (time, _)| time.elapsed() < CURSOR_TTL);
            if cursors.len() >= 96 {
                if let Some(key) = cursors
                    .iter()
                    .min_by_key(|(_, (time, _))| *time)
                    .map(|(key, _)| key.clone())
                {
                    cursors.remove(&key);
                }
            }
            let id = uuid::Uuid::new_v4().to_string();
            cursors.insert(id.clone(), (Instant::now(), page));
            result.next_cursor = Some(id);
        }
        result
    }

    pub async fn more(&self, store: &Store, cursor: String) -> Result<Results> {
        let (time, mut page) = self
            .cursors
            .lock()
            .await
            .get(&cursor)
            .cloned()
            .ok_or(AppError::NotFound)?;
        if time.elapsed() >= CURSOR_TTL {
            return Err(AppError::NotFound);
        }
        let query = self.client.query().lang(Language::Vi).country(Country::Vn);
        match &mut page {
            Page::Tracks(p) => self.request(p.extend(&query)).await,
            Page::Videos(p) => self.request(p.extend(&query)).await,
            Page::Albums(p) => self.request(p.extend(&query)).await,
            Page::Artists(p) => self.request(p.extend(&query)).await,
            Page::Playlists(p) => self.request(p.extend(&query)).await,
        }?;
        let result = self.take_page(page).await;
        store.cache_put(
            &format!("more:{cursor}"),
            &serde_json::to_string(&result).map_err(|_| AppError::Storage)?,
            &result.tracks,
        )?;
        Ok(result)
    }

    pub async fn detail(
        &self,
        store: &Store,
        id: String,
        kind: Kind,
        refresh: bool,
    ) -> Result<Detail> {
        if !valid_id(&id, 160) || matches!(kind, Kind::Tracks | Kind::Videos) {
            return Err(AppError::InvalidInput);
        }
        let key = format!("detail:{kind:?}:{id}");
        let cache = cached::<Detail>(store, &key)?;
        match (cache, refresh) {
            (Some((mut detail, true)), false) => {
                detail.source = CacheSource::Cache;
                Ok(detail)
            }
            (cache, _) => self.refresh_detail(store, &key, id, kind, cache).await,
        }
    }

    async fn refresh_detail(
        &self,
        store: &Store,
        key: &str,
        id: String,
        kind: Kind,
        cache: Option<(Detail, bool)>,
    ) -> Result<Detail> {
        let detail = match self.load_detail(id, kind).await {
            Ok(detail) => detail,
            Err(error) => {
                if let Some((mut detail, _)) = cache {
                    detail.source = CacheSource::StaleCache;
                    return Ok(detail);
                }
                return Err(error);
            }
        };
        store.cache_put(
            key,
            &serde_json::to_string(&detail).map_err(|_| AppError::Storage)?,
            &detail.tracks,
        )?;
        Ok(detail)
    }

    async fn load_detail(&self, id: String, kind: Kind) -> Result<Detail> {
        let q = self.client.query().lang(Language::Vi).country(Country::Vn);
        let (entry, list) = match kind {
            Kind::Albums => {
                let album = self.request(q.music_album(&id)).await?;
                (
                    Entry {
                        id,
                        title: album.name,
                        subtitle: album
                            .artists
                            .into_iter()
                            .map(|a| a.name)
                            .collect::<Vec<_>>()
                            .join(", "),
                        image: artwork(&album.cover),
                    },
                    album.tracks,
                )
            }
            Kind::Artists => {
                let artist = self.request(q.music_artist(&id, false)).await?;
                (
                    Entry {
                        id,
                        title: artist.name,
                        subtitle: "Nghệ sĩ".into(),
                        image: artwork(&artist.header_image),
                    },
                    artist.tracks,
                )
            }
            Kind::Playlists => {
                let playlist = self.request(q.music_playlist(&id)).await?;
                (
                    Entry {
                        id,
                        title: playlist.name,
                        subtitle: "Playlist".into(),
                        image: artwork(&playlist.thumbnail),
                    },
                    playlist.tracks.items,
                )
            }
            Kind::Tracks | Kind::Videos => return Err(AppError::InvalidInput),
        };
        Ok(Detail {
            entry,
            tracks: tracks(list),
            source: CacheSource::Live,
        })
    }

    pub async fn charts(&self, store: &Store, refresh: bool) -> Result<Results> {
        let key = "charts:vn";
        let cache = cached::<Results>(store, key)?;
        if let Some((mut cached, true)) = cache.as_ref().filter(|(c, _)| !refresh && !c.tracks.is_empty()).cloned() {
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        let query = self.client.query().lang(Language::Vi).country(Country::Vn);
        let charts_res = self.request(query.music_charts(Some(Country::Vn))).await;
        let mut list = Vec::new();
        let mut entries = Vec::new();

        if let Ok(charts) = charts_res {
            list = tracks(charts.trending_tracks);
            if list.is_empty() {
                list = tracks(charts.top_tracks);
            }
            if list.is_empty() {
                let fallback_pl = charts
                    .trending_playlist_id
                    .or(charts.top_playlist_id)
                    .or_else(|| charts.playlists.first().map(|p| p.id.clone()));
                if let Some(pid) = fallback_pl {
                    if let Ok(pl) = self.request(query.music_playlist(&pid)).await {
                        list = tracks(pl.tracks.items);
                    }
                }
            }
            entries = charts
                .playlists
                .into_iter()
                .map(|p| Entry {
                    id: p.id,
                    title: p.name,
                    subtitle: "Bảng xếp hạng".into(),
                    image: artwork(&p.thumbnail),
                })
                .collect();
        }

        if list.is_empty() {
            match self.request(query.music_search_tracks("Nhạc Việt thịnh hành")).await {
                Ok(res) => list = tracks(res.items.items),
                Err(error) => {
                    if let Some((mut cached, _)) = cache.filter(|(c, _)| !c.tracks.is_empty()) {
                        cached.source = CacheSource::StaleCache;
                        return Ok(cached);
                    }
                    return Err(error);
                }
            }
        }

        let result = Results {
            tracks: list.into_iter().take(25).collect(),
            entries,
            next_cursor: None,
            source: CacheSource::Live,
        };
        if !result.tracks.is_empty() {
            store.cache_put(
                key,
                &serde_json::to_string(&result).map_err(|_| AppError::Storage)?,
                &result.tracks,
            )?;
        }
        Ok(result)
    }

    pub async fn radio(&self, store: &Store, vid: &str) -> Result<Vec<Track>> {
        if vid.len() != 11 || !valid_id(vid, 11) {
            return Err(AppError::InvalidInput);
        }
        let query = self.client.query().lang(Language::Vi).country(Country::Vn);
        let page = self.request(query.music_radio_track(vid)).await?;
        let mut list = tracks(page.items);
        list.retain(|t| t.id != format!("ytm:{vid}") && t.id != format!("yt:{vid}"));
        let list: Vec<Track> = list.into_iter().take(20).collect();
        let _ = store.cache_put(&format!("radio:{vid}"), "{}", &list);
        Ok(list)
    }

    pub async fn lyrics(
        &self,
        title: &str,
        artist: &str,
        duration: u32,
        vid: Option<&str>,
    ) -> LyricsResult {
        let clean_title = title
            .split('|')
            .next()
            .unwrap_or(title)
            .split('(')
            .next()
            .unwrap_or(title)
            .split('[')
            .next()
            .unwrap_or(title)
            .trim()
            .to_owned();
        let clean_artist = artist.split(',').next().unwrap_or("").trim().to_owned();

        if let Ok(http) = reqwest::Client::builder()
            .timeout(Duration::from_secs(7))
            .build()
        {
            let mut params = vec![("track_name", clean_title.clone())];
            if !clean_artist.is_empty() {
                params.push(("artist_name", clean_artist.clone()));
            }
            if duration > 0 {
                params.push(("duration", duration.to_string()));
            }
            if let Ok(resp) = http
                .get("https://lrclib.net/api/get")
                .query(&params)
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(val) = resp.json::<serde_json::Value>().await {
                        let synced = val
                            .get("syncedLyrics")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or("")
                            .to_owned();
                        let plain = val
                            .get("plainLyrics")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or("")
                            .to_owned();
                        if !synced.is_empty() || !plain.is_empty() {
                            return LyricsResult {
                                synced_lyrics: synced,
                                plain_lyrics: plain,
                                source: Some("LRCLIB".into()),
                            };
                        }
                    }
                }
            }

            let q = format!("{clean_title} {clean_artist}").trim().to_owned();
            if !q.is_empty() {
                if let Ok(resp) = http
                    .get("https://lrclib.net/api/search")
                    .query(&[("q", q)])
                    .send()
                    .await
                {
                    if resp.status().is_success() {
                        if let Ok(items) = resp.json::<Vec<serde_json::Value>>().await {
                            for val in items {
                                let synced = val
                                    .get("syncedLyrics")
                                    .and_then(serde_json::Value::as_str)
                                    .unwrap_or("")
                                    .to_owned();
                                let plain = val
                                    .get("plainLyrics")
                                    .and_then(serde_json::Value::as_str)
                                    .unwrap_or("")
                                    .to_owned();
                                if !synced.is_empty() || !plain.is_empty() {
                                    return LyricsResult {
                                        synced_lyrics: synced,
                                        plain_lyrics: plain,
                                        source: Some("LRCLIB".into()),
                                    };
                                }
                            }
                        }
                    }
                }
            }
        }

        if let Some(id) = vid {
            let query = self.client.query().lang(Language::Vi).country(Country::Vn);
            if let Ok(details) = self.request(query.music_details(id)).await {
                if let Some(lyrics_id) = details.lyrics_id {
                    if let Ok(lyr) = self.request(query.music_lyrics(lyrics_id)).await {
                        return LyricsResult {
                            synced_lyrics: String::new(),
                            plain_lyrics: lyr.body,
                            source: Some("YouTube Music".into()),
                        };
                    }
                }
            }
        }

        LyricsResult {
            synced_lyrics: String::new(),
            plain_lyrics: String::new(),
            source: None,
        }
    }
}
