use std::{
    collections::{hash_map::DefaultHasher, HashMap, HashSet},
    hash::{Hash, Hasher},
    sync::Arc,
    time::Duration,
};

use reqwest::Client;
use rustypipe::{
    client::RustyPipe,
    model::{
        richtext::ToPlaintext, ChannelItem, Thumbnail, UrlTarget, VideoItem,
    },
    param::{Country, Language},
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tokio::sync::{Mutex, Semaphore};

use crate::{
    catalog::CacheSource,
    model::{safe_artwork, valid_channel_id, valid_id, AppError, Result, Subscription},
    store::Store,
};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum YtSearchKind {
    Videos,
    Channels,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtVideo {
    pub id: String,
    pub title: String,
    pub channel_id: String,
    pub channel_name: String,
    pub channel_avatar: String,
    pub channel_verified: bool,
    pub thumbnail: String,
    pub duration: u32,
    pub view_count: Option<u64>,
    pub published_at: Option<i64>,
    pub published_text: String,
    pub is_live: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtChannel {
    pub id: String,
    pub name: String,
    pub handle: Option<String>,
    pub avatar: String,
    pub banner: String,
    pub subscriber_count: Option<u64>,
    pub video_count: Option<u64>,
    pub description: String,
    pub verified: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtFeedResult {
    pub videos: Vec<YtVideo>,
    pub channels: Vec<YtChannel>,
    pub source: CacheSource,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtChapter {
    pub name: String,
    pub position: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtWatchDetail {
    pub id: String,
    pub title: String,
    pub description: String,
    pub channel_id: String,
    pub channel_name: String,
    pub channel_avatar: String,
    pub channel_subscribers: Option<u64>,
    pub channel_verified: bool,
    pub view_count: u64,
    pub like_count: Option<u32>,
    pub published_text: String,
    pub is_live: bool,
    pub chapters: Vec<YtChapter>,
    pub recommended: Vec<YtVideo>,
    #[serde(default)]
    pub source: CacheSource,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtChannelPage {
    pub channel: YtChannel,
    pub videos: Vec<YtVideo>,
    #[serde(default)]
    pub source: CacheSource,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SponsorSegment {
    pub start: f64,
    pub end: f64,
    pub category: String,
}

pub struct YouTube {
    client: RustyPipe,
    http: Client,
    gate: Mutex<std::time::Instant>,
}

fn best_thumb(items: &[Thumbnail]) -> String {
    items
        .iter()
        .filter(|t| t.url.len() <= 2048 && safe_artwork(&t.url))
        .max_by_key(|t| t.width)
        .map(|t| t.url.clone())
        .unwrap_or_default()
}

fn valid_video_id(id: &str) -> bool {
    id.len() == 11 && valid_id(id, 11)
}

fn map_video(item: VideoItem) -> Option<YtVideo> {
    if item.is_upcoming || item.is_short || !valid_video_id(&item.id) {
        return None;
    }
    let (channel_id, channel_name, channel_avatar, channel_verified) = match item.channel {
        Some(ch) => (
            ch.id,
            ch.name,
            best_thumb(&ch.avatar),
            ch.verification.verified(),
        ),
        None => (String::new(), "YouTube".to_owned(), String::new(), false),
    };
    let thumbnail = {
        let chosen = best_thumb(&item.thumbnail);
        if chosen.is_empty() {
            format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", item.id)
        } else {
            chosen
        }
    };
    Some(YtVideo {
        id: item.id,
        title: item.name,
        channel_id,
        channel_name,
        channel_avatar,
        channel_verified,
        thumbnail,
        duration: item.duration.unwrap_or(0),
        view_count: item.view_count,
        published_at: item.publish_date.map(|d| d.unix_timestamp()),
        published_text: item.publish_date_txt.unwrap_or_default(),
        is_live: item.is_live,
    })
}

fn map_videos(items: Vec<VideoItem>) -> Vec<YtVideo> {
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter_map(map_video)
        .filter(|v| seen.insert(v.id.clone()))
        .collect()
}

fn map_channel_item(item: ChannelItem) -> Option<YtChannel> {
    if !valid_channel_id(&item.id) {
        return None;
    }
    Some(YtChannel {
        id: item.id,
        name: item.name,
        handle: item.handle,
        avatar: best_thumb(&item.avatar),
        banner: String::new(),
        subscriber_count: item.subscriber_count,
        video_count: None,
        description: item.short_description,
        verified: item.verification.verified(),
    })
}

fn map_rp_error(error: rustypipe::error::Error) -> AppError {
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

fn subs_cache_key(subs: &[Subscription]) -> String {
    let mut ids: Vec<&str> = subs.iter().map(|s| s.channel_id.as_str()).collect();
    ids.sort_unstable();
    let mut hasher = DefaultHasher::new();
    ids.hash(&mut hasher);
    format!("yt:subs:{:x}", hasher.finish())
}

impl YouTube {
    pub fn new(client: RustyPipe) -> reqwest::Result<Self> {
        let http = Client::builder().timeout(Duration::from_secs(5)).build()?;
        Ok(Self {
            client,
            http,
            gate: Mutex::new(std::time::Instant::now()),
        })
    }

    async fn request<T>(
        &self,
        operation: impl std::future::Future<Output = std::result::Result<T, rustypipe::error::Error>>,
    ) -> Result<T> {
        let mut next = tokio::time::timeout(Duration::from_secs(3), self.gate.lock())
            .await
            .map_err(|_| AppError::RateLimited)?;
        let wait = next.saturating_duration_since(std::time::Instant::now());
        if wait > Duration::from_secs(2) {
            return Err(AppError::RateLimited);
        }
        tokio::time::sleep(wait).await;
        let result = tokio::time::timeout(Duration::from_secs(12), operation)
            .await
            .map_err(|_| AppError::Timeout)
            .and_then(|response| response.map_err(map_rp_error));
        *next = std::time::Instant::now()
            + if matches!(result, Err(AppError::RateLimited)) {
                Duration::from_secs(20)
            } else {
                Duration::from_millis(200)
            };
        result
    }

    pub async fn trending(&self, store: &Store, refresh: bool) -> Result<YtFeedResult> {
        let key = "yt:trending:vn";
        let cache = cached::<YtFeedResult>(store, key)?;
        if let Some((mut cached, true)) = cache
            .as_ref()
            .filter(|(c, _)| !refresh && !c.videos.is_empty())
            .cloned()
        {
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        let q = self.client.query().lang(Language::Vi).country(Country::Vn);
        let fetched = match self.request(q.trending()).await {
            Ok(items) => {
                let list = map_videos(items);
                if !list.is_empty() {
                    Ok(list)
                } else {
                    self.request(q.search::<VideoItem, _>("thịnh hành Việt Nam"))
                        .await
                        .map(|r| map_videos(r.items.items))
                }
            }
            Err(_) => self
                .request(q.search::<VideoItem, _>("thịnh hành Việt Nam"))
                .await
                .map(|r| map_videos(r.items.items)),
        };

        match fetched {
            Ok(videos) => {
                let result = YtFeedResult {
                    videos,
                    channels: Vec::new(),
                    source: CacheSource::Live,
                };
                if !result.videos.is_empty() {
                    store.cache_put_raw(
                        key,
                        &serde_json::to_string(&result).map_err(|_| AppError::Storage)?,
                    )?;
                }
                Ok(result)
            }
            Err(error) => {
                if let Some((mut cached, _)) = cache.filter(|(c, _)| !c.videos.is_empty()) {
                    cached.source = CacheSource::StaleCache;
                    return Ok(cached);
                }
                Err(error)
            }
        }
    }

    pub async fn subscriptions_feed(&self, store: &Store, refresh: bool) -> Result<YtFeedResult> {
        let subs = store.list_subscriptions()?;
        if subs.is_empty() {
            return Ok(YtFeedResult::default());
        }
        let key = subs_cache_key(&subs);
        let cache = cached::<YtFeedResult>(store, &key)?;
        if let Some((mut cached, true)) = cache
            .as_ref()
            .filter(|(c, _)| !refresh && !c.videos.is_empty())
            .cloned()
        {
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        let sub_map: HashMap<String, Subscription> = subs
            .iter()
            .map(|s| (s.channel_id.clone(), s.clone()))
            .collect();
        let sem = Arc::new(Semaphore::new(6));
        let mut set = tokio::task::JoinSet::new();

        for sub in subs.into_iter().take(120) {
            let client = self.client.clone();
            let permit_sem = sem.clone();
            set.spawn(async move {
                let Ok(_permit) = permit_sem.acquire_owned().await else {
                    return None;
                };
                let q = client.query().lang(Language::Vi).country(Country::Vn);
                tokio::time::timeout(Duration::from_secs(8), q.channel_rss(&sub.channel_id))
                    .await
                    .ok()
                    .and_then(|res| res.ok())
            });
        }

        let mut merged = Vec::new();
        let mut had_success = false;
        while let Some(joined) = set.join_next().await {
            if let Ok(Some(feed)) = joined {
                had_success = true;
                let sub_meta = sub_map.get(&feed.id);
                let ch_name = sub_meta
                    .map(|s| s.name.clone())
                    .unwrap_or_else(|| feed.name.clone());
                let ch_avatar = sub_meta.map(|s| s.avatar.clone()).unwrap_or_default();
                for v in feed.videos {
                    if !valid_video_id(&v.id) {
                        continue;
                    }
                    let thumb = if !v.thumbnail.url.is_empty() && safe_artwork(&v.thumbnail.url) {
                        v.thumbnail.url
                    } else {
                        format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", v.id)
                    };
                    let ts = v.publish_date.unix_timestamp();
                    let date_txt = format!(
                        "{:02}/{:02}/{}",
                        v.publish_date.day(),
                        u8::from(v.publish_date.month()),
                        v.publish_date.year()
                    );
                    merged.push(YtVideo {
                        id: v.id,
                        title: v.name,
                        channel_id: feed.id.clone(),
                        channel_name: ch_name.clone(),
                        channel_avatar: ch_avatar.clone(),
                        channel_verified: false,
                        thumbnail: thumb,
                        duration: 0,
                        view_count: if v.view_count > 0 {
                            Some(v.view_count)
                        } else {
                            None
                        },
                        published_at: Some(ts),
                        published_text: date_txt,
                        is_live: false,
                    });
                }
            }
        }

        if !had_success {
            if let Some((mut cached, _)) = cache {
                cached.source = CacheSource::StaleCache;
                return Ok(cached);
            }
            return Err(AppError::ProviderUnavailable);
        }

        merged.sort_by(|a, b| b.published_at.cmp(&a.published_at));
        let mut seen = HashSet::new();
        merged.retain(|v| seen.insert(v.id.clone()));
        merged.truncate(90);

        let result = YtFeedResult {
            videos: merged,
            channels: Vec::new(),
            source: CacheSource::Live,
        };
        store.cache_put_raw(
            &key,
            &serde_json::to_string(&result).map_err(|_| AppError::Storage)?,
        )?;
        Ok(result)
    }

    pub async fn search(
        &self,
        store: &Store,
        text: String,
        kind: YtSearchKind,
        refresh: bool,
    ) -> Result<YtFeedResult> {
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if text.is_empty() || text.chars().count() > 200 || text.chars().any(char::is_control) {
            return Err(AppError::InvalidInput);
        }
        let key = format!("yt:search:{kind:?}:{}", text.to_lowercase());
        let cache = cached::<YtFeedResult>(store, &key)?;
        if let Some((mut cached, true)) = cache.as_ref().filter(|_| !refresh).cloned() {
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        let q = self.client.query().lang(Language::Vi).country(Country::Vn);
        let fetched = match kind {
            YtSearchKind::Videos => self.request(q.search::<VideoItem, _>(&text)).await.map(|r| {
                YtFeedResult {
                    videos: map_videos(r.items.items),
                    channels: Vec::new(),
                    source: CacheSource::Live,
                }
            }),
            YtSearchKind::Channels => {
                self.request(q.search::<ChannelItem, _>(&text))
                    .await
                    .map(|r| YtFeedResult {
                        videos: Vec::new(),
                        channels: r
                            .items
                            .items
                            .into_iter()
                            .filter_map(map_channel_item)
                            .collect(),
                        source: CacheSource::Live,
                    })
            }
        };

        match fetched {
            Ok(result) => {
                store.cache_put_raw(
                    &key,
                    &serde_json::to_string(&result).map_err(|_| AppError::Storage)?,
                )?;
                Ok(result)
            }
            Err(error) => {
                if let Some((mut cached, _)) = cache {
                    cached.source = CacheSource::StaleCache;
                    return Ok(cached);
                }
                Err(error)
            }
        }
    }

    pub async fn channel(
        &self,
        store: &Store,
        id_or_url: String,
        refresh: bool,
    ) -> Result<YtChannelPage> {
        let trimmed = id_or_url.trim();
        if trimmed.is_empty() || trimmed.len() > 256 || trimmed.chars().any(char::is_control) {
            return Err(AppError::InvalidInput);
        }
        let q = self.client.query().lang(Language::Vi).country(Country::Vn);
        let channel_id = if valid_channel_id(trimmed) {
            trimmed.to_owned()
        } else {
            let target_url = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
                trimmed.to_owned()
            } else if trimmed.starts_with('@') {
                format!("https://www.youtube.com/{trimmed}")
            } else {
                format!("https://www.youtube.com/@{trimmed}")
            };
            match self.request(q.clone().resolve_url(&target_url, false)).await? {
                UrlTarget::Channel { id } if valid_channel_id(&id) => id,
                _ => return Err(AppError::NotFound),
            }
        };

        let key = format!("yt:channel:{channel_id}");
        let cache = cached::<YtChannelPage>(store, &key)?;
        if let Some((mut cached, true)) = cache.as_ref().filter(|_| !refresh).cloned() {
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        match self.request(q.channel_videos(&channel_id)).await {
            Ok(ch) => {
                let avatar = best_thumb(&ch.avatar);
                let verified = ch.verification.verified();
                let channel = YtChannel {
                    id: ch.id.clone(),
                    name: ch.name.clone(),
                    handle: ch.handle.clone(),
                    avatar: avatar.clone(),
                    banner: best_thumb(&ch.banner),
                    subscriber_count: ch.subscriber_count,
                    video_count: ch.video_count,
                    description: ch.description,
                    verified,
                };
                let mut videos = map_videos(ch.content.items);
                for v in &mut videos {
                    if v.channel_id.is_empty() {
                        v.channel_id = channel.id.clone();
                    }
                    if v.channel_name == "YouTube" || v.channel_name.is_empty() {
                        v.channel_name = channel.name.clone();
                    }
                    if v.channel_avatar.is_empty() {
                        v.channel_avatar = avatar.clone();
                    }
                    if !v.channel_verified {
                        v.channel_verified = verified;
                    }
                }
                let page = YtChannelPage {
                    channel,
                    videos,
                    source: CacheSource::Live,
                };
                store.cache_put_raw(
                    &key,
                    &serde_json::to_string(&page).map_err(|_| AppError::Storage)?,
                )?;
                Ok(page)
            }
            Err(error) => {
                if let Some((mut cached, _)) = cache {
                    cached.source = CacheSource::StaleCache;
                    return Ok(cached);
                }
                Err(error)
            }
        }
    }

    pub async fn watch(&self, store: &Store, vid: &str, refresh: bool) -> Result<YtWatchDetail> {
        if !valid_video_id(vid) {
            return Err(AppError::InvalidInput);
        }
        let key = format!("yt:watch:{vid}");
        let cache = cached::<YtWatchDetail>(store, &key)?;
        if let Some((mut cached, true)) = cache.as_ref().filter(|_| !refresh).cloned() {
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        let q = self.client.query().lang(Language::Vi).country(Country::Vn);
        match self.request(q.video_details(vid)).await {
            Ok(details) => {
                let detail = YtWatchDetail {
                    id: details.id,
                    title: details.name,
                    description: details.description.to_plaintext(),
                    channel_id: details.channel.id,
                    channel_name: details.channel.name,
                    channel_avatar: best_thumb(&details.channel.avatar),
                    channel_subscribers: details.channel.subscriber_count,
                    channel_verified: details.channel.verification.verified(),
                    view_count: details.view_count,
                    like_count: details.like_count,
                    published_text: details.publish_date_txt.unwrap_or_default(),
                    is_live: details.is_live,
                    chapters: details
                        .chapters
                        .into_iter()
                        .map(|c| YtChapter {
                            name: c.name,
                            position: c.position,
                        })
                        .collect(),
                    recommended: map_videos(details.recommended.items)
                        .into_iter()
                        .take(18)
                        .collect(),
                    source: CacheSource::Live,
                };
                store.cache_put_raw(
                    &key,
                    &serde_json::to_string(&detail).map_err(|_| AppError::Storage)?,
                )?;
                Ok(detail)
            }
            Err(error) => {
                if let Some((mut cached, _)) = cache {
                    cached.source = CacheSource::StaleCache;
                    return Ok(cached);
                }
                Err(error)
            }
        }
    }

    pub async fn sponsor_segments(&self, vid: &str) -> Vec<SponsorSegment> {
        if !valid_video_id(vid) {
            return Vec::new();
        }
        #[derive(Deserialize)]
        struct RawSeg {
            segment: [f64; 2],
            category: String,
        }
        let Ok(resp) = self
            .http
            .get("https://sponsor.ajay.app/api/skipSegments")
            .query(&[
                ("videoID", vid),
                (
                    "categories",
                    "[\"sponsor\",\"selfpromo\",\"intro\",\"outro\",\"interaction\"]",
                ),
            ])
            .send()
            .await
        else {
            return Vec::new();
        };
        if !resp.status().is_success() {
            return Vec::new();
        }
        resp.json::<Vec<RawSeg>>()
            .await
            .map(|items| {
                items
                    .into_iter()
                    .filter(|s| s.segment[1] > s.segment[0])
                    .map(|s| SponsorSegment {
                        start: s.segment[0],
                        end: s.segment[1],
                        category: s.category,
                    })
                    .collect()
            })
            .unwrap_or_default()
    }
}

fn parse_csv_row(line: &str) -> Vec<String> {
    let mut cols = Vec::new();
    let mut current = String::new();
    let mut chars = line.chars().peekable();
    let mut in_quotes = false;
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    current.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                current.push(c);
            }
        } else if c == '"' {
            in_quotes = true;
        } else if c == ',' {
            cols.push(current.trim().to_owned());
            current.clear();
        } else {
            current.push(c);
        }
    }
    cols.push(current.trim().to_owned());
    cols
}

pub fn parse_subscriptions_csv(raw: &str) -> Result<Vec<Subscription>> {
    if raw.len() > 2_000_000 {
        return Err(AppError::InvalidInput);
    }
    let clean = raw.trim_start_matches('\u{feff}');
    let mut seen = HashSet::new();
    let mut subs = Vec::new();

    for line in clean.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let cols = parse_csv_row(line);
        if cols.is_empty() {
            continue;
        }
        let id = cols[0].trim();
        if !valid_channel_id(id) || !seen.insert(id.to_owned()) {
            continue;
        }
        let title = cols
            .get(2)
            .or_else(|| cols.get(1))
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(id);
        let name: String = title
            .chars()
            .filter(|c| !c.is_control())
            .take(80)
            .collect();
        if name.is_empty() {
            continue;
        }
        subs.push(Subscription {
            channel_id: id.to_owned(),
            name,
            avatar: String::new(),
            handle: String::new(),
            subscribed_at: 0,
        });
        if subs.len() >= 2000 {
            break;
        }
    }

    if subs.is_empty() {
        return Err(AppError::InvalidInput);
    }
    Ok(subs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_takeout_subscriptions_csv() {
        let csv = "\u{feff}Channel Id,Channel Url,Channel Title\n\
                   UC_x5XG1OV2P6uZZ5FSM9Ttw,http://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw,Google for Developers\n\
                   UCXuqSBlHAE6Xw-yeJA0Tunw,http://www.youtube.com/channel/UCXuqSBlHAE6Xw-yeJA0Tunw,\"Linus, Tech & Tips\"\n\
                   invalid,http://bad,Skip\n";
        let subs = parse_subscriptions_csv(csv).unwrap();
        assert_eq!(subs.len(), 2);
        assert_eq!(subs[0].channel_id, "UC_x5XG1OV2P6uZZ5FSM9Ttw");
        assert_eq!(subs[1].name, "Linus, Tech & Tips");
    }
}
