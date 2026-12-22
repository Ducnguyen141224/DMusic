use std::{
    collections::{HashMap, VecDeque},
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    sync::{
        atomic::{AtomicU8, Ordering},
        Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::model::{safe_artwork, valid_id};

// ───────────────────────── IPv4 / IPv6 switching ─────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IpFamily {
    Auto,
    Ipv4,
    Ipv6,
}

impl IpFamily {
    fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::Ipv4,
            2 => Self::Ipv6,
            _ => Self::Auto,
        }
    }

    fn to_u8(self) -> u8 {
        match self {
            Self::Auto => 0,
            Self::Ipv4 => 1,
            Self::Ipv6 => 2,
        }
    }
}

static IP_FAMILY: AtomicU8 = AtomicU8::new(0);
static IP_SWITCHED: AtomicU8 = AtomicU8::new(0);

pub fn current_ip_family() -> IpFamily {
    IpFamily::from_u8(IP_FAMILY.load(Ordering::Relaxed))
}

pub fn set_ip_family(family: IpFamily) {
    IP_FAMILY.store(family.to_u8(), Ordering::Relaxed);
    IP_SWITCHED.store(0, Ordering::Relaxed);
}

/// Switches IP family once per session when YouTube triggers a bot-check.
/// Returns `Some(new_family)` if switched, or `None` if already tried both.
pub fn switch_ip_family_for_bot_check() -> Option<IpFamily> {
    if IP_SWITCHED.load(Ordering::Relaxed) >= 2 {
        return None;
    }
    let current = current_ip_family();
    let next = match current {
        IpFamily::Auto => IpFamily::Ipv4,
        IpFamily::Ipv4 => IpFamily::Ipv6,
        IpFamily::Ipv6 => IpFamily::Ipv4,
    };
    IP_FAMILY.store(next.to_u8(), Ordering::Relaxed);
    IP_SWITCHED.fetch_add(1, Ordering::Relaxed);
    Some(next)
}

pub fn is_bot_check_error(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("not a bot")
        || lower.contains("sign in to confirm")
        || lower.contains("confirm you're not")
        || lower.contains("confirm you\u{2019}re not")
}

pub fn build_http_client(
    connect_timeout: Duration,
    read_timeout: Duration,
    family: IpFamily,
) -> std::result::Result<Client, reqwest::Error> {
    let mut builder = Client::builder()
        .connect_timeout(connect_timeout)
        .read_timeout(read_timeout);
    match family {
        IpFamily::Ipv4 => {
            builder = builder.local_address(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
        }
        IpFamily::Ipv6 => {
            builder = builder.local_address(IpAddr::V6(Ipv6Addr::UNSPECIFIED));
        }
        IpFamily::Auto => {}
    }
    builder.build()
}

// ───────────────────────── Common helpers ─────────────────────────

pub fn sha256_prefix_2(id: &str) -> String {
    let hash = Sha256::digest(id.as_bytes());
    format!("{:02x}{:02x}", hash[0], hash[1])
}

fn valid_video_id(id: &str) -> bool {
    id.len() == 11 && valid_id(id, 11)
}

/// Keeps the existing order while delaying items from a channel that already
/// has `MAX_IN_WINDOW` entries in the last `WINDOW` cards. Nothing is dropped.
pub fn spread_by_channel<T, F>(items: Vec<T>, key_fn: F) -> Vec<T>
where
    F: Fn(&T) -> &str,
{
    const WINDOW: usize = 8;
    const MAX_IN_WINDOW: usize = 2;

    if items.len() <= MAX_IN_WINDOW {
        return items;
    }

    let mut pending: VecDeque<T> = items.into();
    let mut out: Vec<T> = Vec::with_capacity(pending.len());
    while !pending.is_empty() {
        let pick = pending.iter().position(|candidate| {
            let key = key_fn(candidate);
            if key.is_empty() {
                return true;
            }
            out.iter()
                .rev()
                .take(WINDOW)
                .filter(|prev| key_fn(prev) == key)
                .count()
                < MAX_IN_WINDOW
        });
        let next = pending.remove(pick.unwrap_or(0)).expect("non-empty queue");
        out.push(next);
    }
    out
}

// ───────────────────────── SponsorBlock (11 categories + hash prefix) ─────────────────────────

pub const SB_ALL_CATEGORIES: &[&str] = &[
    "sponsor",
    "selfpromo",
    "interaction",
    "intro",
    "outro",
    "preview",
    "hook",
    "music_offtopic",
    "filler",
    "poi_highlight",
    "exclusive_access",
];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SponsorSegment {
    pub start: f64,
    pub end: f64,
    pub category: String,
    #[serde(default = "default_skip_action")]
    pub action: String,
    #[serde(default)]
    pub uuid: String,
}

fn default_skip_action() -> String {
    "skip".to_owned()
}

pub fn parse_sponsor_hash_response(video_id: &str, value: &Value) -> Vec<SponsorSegment> {
    let mut out = Vec::new();
    for entry in value.as_array().into_iter().flatten() {
        if entry.get("videoID").and_then(Value::as_str) != Some(video_id) {
            continue;
        }
        for seg in entry
            .get("segments")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let arr = seg.get("segment").and_then(Value::as_array);
            let (Some(start), Some(end)) = (
                arr.and_then(|a| a.first()).and_then(Value::as_f64),
                arr.and_then(|a| a.get(1)).and_then(Value::as_f64),
            ) else {
                continue;
            };
            let action = seg
                .get("actionType")
                .and_then(Value::as_str)
                .unwrap_or("skip")
                .to_owned();
            // POI highlights can have start == end.
            if !start.is_finite()
                || !end.is_finite()
                || (action != "poi" && action != "full" && end <= start)
            {
                continue;
            }
            let Some(category) = seg.get("category").and_then(Value::as_str) else {
                continue;
            };
            out.push(SponsorSegment {
                start: start.max(0.0),
                end: end.max(start.max(0.0)),
                category: category.to_owned(),
                action,
                uuid: seg
                    .get("UUID")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
            });
        }
    }
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    out
}

pub async fn fetch_sponsor_segments(http: &Client, vid: &str) -> Vec<SponsorSegment> {
    if !valid_video_id(vid) {
        return Vec::new();
    }
    let prefix = sha256_prefix_2(vid);
    let categories_json = serde_json::to_string(SB_ALL_CATEGORIES).unwrap_or_else(|_| {
        r#"["sponsor","selfpromo","interaction","intro","outro"]"#.to_owned()
    });
    let action_types_json = r#"["skip","mute","poi","full"]"#;
    let url = format!("https://sponsor.ajay.app/api/skipSegments/{prefix}");
    let Ok(resp) = tokio::time::timeout(
        Duration::from_secs(6),
        http.get(&url)
            .query(&[
                ("categories", categories_json.as_str()),
                ("actionTypes", action_types_json),
            ])
            .send(),
    )
    .await
    else {
        return Vec::new();
    };
    let Ok(resp) = resp else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    parse_sponsor_hash_response(vid, &json)
}

pub async fn report_sponsor_viewed(http: &Client, uuid: &str) {
    let trimmed = uuid.trim();
    if trimmed.is_empty()
        || trimmed.len() > 128
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return;
    }
    let url = "https://sponsor.ajay.app/api/viewedVideoSponsorTime";
    let _ = tokio::time::timeout(
        Duration::from_secs(4),
        http.post(url).query(&[("UUID", trimmed)]).send(),
    )
    .await;
}

// ───────────────────────── DeArrow ─────────────────────────

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeArrowBranding {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_time: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_url: Option<String>,
}

const DEARROW_CACHE_MAX: usize = 4000;
const DEARROW_TTL: Duration = Duration::from_secs(30 * 60);

fn dearrow_cache() -> &'static Mutex<HashMap<String, (Option<DeArrowBranding>, Instant)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (Option<DeArrowBranding>, Instant)>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn dearrow_thumbnail_time(entry: &Value) -> Option<f64> {
    let mut ranked: Vec<&Value> = entry
        .get("thumbnails")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().collect())
        .unwrap_or_default();
    let locked = |x: &Value| x.get("locked").and_then(Value::as_bool).unwrap_or(false);
    let votes = |x: &Value| x.get("votes").and_then(Value::as_i64).unwrap_or(0);
    ranked.retain(|x| votes(x) >= 0 || locked(x));
    ranked.sort_by_key(|x| (std::cmp::Reverse(locked(x)), std::cmp::Reverse(votes(x))));

    if let Some(best) = ranked.first() {
        if best.get("original").and_then(Value::as_bool).unwrap_or(false) {
            return None;
        }
    }
    let usable = |t: f64| t.is_finite() && t >= 1.0;
    if let Some(t) = ranked
        .iter()
        .filter(|x| !x.get("original").and_then(Value::as_bool).unwrap_or(false))
        .filter_map(|x| x.get("timestamp").and_then(Value::as_f64))
        .find(|t| usable(*t))
    {
        return Some(t);
    }
    let random = entry.get("randomTime").and_then(Value::as_f64)?;
    let duration = entry.get("videoDuration").and_then(Value::as_f64)?;
    Some(random * duration).filter(|t| usable(*t))
}

pub fn parse_dearrow_entry(video_id: &str, entry: &Value) -> Option<DeArrowBranding> {
    let title = entry
        .get("titles")
        .and_then(Value::as_array)
        .and_then(|titles| {
            let mut candidates: Vec<&Value> = titles
                .iter()
                .filter(|x| {
                    !x.get("original").and_then(Value::as_bool).unwrap_or(false)
                        && (x.get("locked").and_then(Value::as_bool).unwrap_or(false)
                            || x.get("votes").and_then(Value::as_i64).unwrap_or(0) >= 0)
                })
                .collect();
            candidates.sort_by_key(|x| {
                (
                    std::cmp::Reverse(x.get("locked").and_then(Value::as_bool).unwrap_or(false)),
                    std::cmp::Reverse(x.get("votes").and_then(Value::as_i64).unwrap_or(0)),
                )
            });
            candidates
                .first()
                .and_then(|x| x.get("title").and_then(Value::as_str))
        })
        .map(|t| t.replace('>', "").trim().to_owned())
        .filter(|t| !t.is_empty());

    let thumbnail_time = dearrow_thumbnail_time(entry);
    let thumbnail_url = thumbnail_time
        .map(|t| format!("https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID={video_id}&time={t}"))
        .filter(|u| safe_artwork(u));

    if title.is_none() && thumbnail_url.is_none() {
        return None;
    }
    Some(DeArrowBranding {
        title,
        thumbnail_time,
        thumbnail_url,
    })
}

pub async fn fetch_dearrow_batch(
    http: &Client,
    ids: &[String],
) -> HashMap<String, DeArrowBranding> {
    let mut out = HashMap::new();
    let mut missing_by_prefix: HashMap<String, Vec<String>> = HashMap::new();
    let now = Instant::now();

    {
        let cache = dearrow_cache().lock().unwrap_or_else(|e| e.into_inner());
        for raw_id in ids.iter().take(60) {
            if !valid_video_id(raw_id) {
                continue;
            }
            if let Some((entry, expires)) = cache.get(raw_id) {
                if *expires > now {
                    if let Some(branding) = entry {
                        out.insert(raw_id.clone(), branding.clone());
                    }
                    continue;
                }
            }
            missing_by_prefix
                .entry(sha256_prefix_2(raw_id))
                .or_default()
                .push(raw_id.clone());
        }
    }

    if missing_by_prefix.is_empty() {
        return out;
    }

    let mut set = tokio::task::JoinSet::new();
    for (prefix, group_ids) in missing_by_prefix.into_iter().take(24) {
        let client = http.clone();
        set.spawn(async move {
            let url = format!("https://sponsor.ajay.app/api/branding/{prefix}");
            let json = match tokio::time::timeout(Duration::from_secs(5), client.get(&url).send()).await {
                Ok(Ok(resp)) if resp.status().is_success() => resp.json::<Value>().await.ok(),
                Ok(Ok(resp)) if resp.status().as_u16() == 404 => Some(Value::Object(Default::default())),
                _ => None,
            };
            (group_ids, json)
        });
    }

    let mut new_cache_entries: Vec<(String, Option<DeArrowBranding>)> = Vec::new();
    while let Some(joined) = set.join_next().await {
        let Ok((group_ids, Some(payload))) = joined else {
            continue;
        };
        for vid in group_ids {
            let branding = payload
                .get(&vid)
                .and_then(|entry| parse_dearrow_entry(&vid, entry));
            if let Some(ref b) = branding {
                out.insert(vid.clone(), b.clone());
            }
            new_cache_entries.push((vid, branding));
        }
    }

    if !new_cache_entries.is_empty() {
        let mut cache = dearrow_cache().lock().unwrap_or_else(|e| e.into_inner());
        if cache.len() > DEARROW_CACHE_MAX {
            cache.retain(|_, (_, exp)| *exp > now);
            if cache.len() > DEARROW_CACHE_MAX {
                cache.clear();
            }
        }
        let exp = Instant::now() + DEARROW_TTL;
        for (vid, val) in new_cache_entries {
            cache.insert(vid, (val, exp));
        }
    }

    out
}

// ───────────────────────── Return YouTube Dislike ─────────────────────────

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RydVotes {
    pub likes: u64,
    pub dislikes: u64,
    pub views: u64,
    pub rating: f64,
}

const RYD_TTL: Duration = Duration::from_secs(10 * 60);
const RYD_CACHE_MAX: usize = 1000;

fn ryd_cache() -> &'static Mutex<HashMap<String, (Option<RydVotes>, Instant)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (Option<RydVotes>, Instant)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn parse_ryd_votes(value: &Value) -> Option<RydVotes> {
    let likes = value.get("likes").and_then(Value::as_u64).unwrap_or(0);
    let dislikes = value.get("dislikes").and_then(Value::as_u64).unwrap_or(0);
    let views = value.get("viewCount").and_then(Value::as_u64).unwrap_or(0);
    let rating = value.get("rating").and_then(Value::as_f64).unwrap_or(0.0);
    if likes == 0 && dislikes == 0 && views == 0 {
        return None;
    }
    Some(RydVotes {
        likes,
        dislikes,
        views,
        rating: if rating.is_finite() { rating } else { 0.0 },
    })
}

pub async fn fetch_ryd_votes(http: &Client, vid: &str) -> Option<RydVotes> {
    if !valid_video_id(vid) {
        return None;
    }
    let now = Instant::now();
    {
        let cache = ryd_cache().lock().unwrap_or_else(|e| e.into_inner());
        if let Some((entry, exp)) = cache.get(vid) {
            if *exp > now {
                return entry.clone();
            }
        }
    }

    let url = format!("https://returnyoutubedislikeapi.com/votes?videoId={vid}");
    let votes = match tokio::time::timeout(Duration::from_secs(5), http.get(&url).send()).await {
        Ok(Ok(resp)) if resp.status().is_success() => resp
            .json::<Value>()
            .await
            .ok()
            .and_then(|v| parse_ryd_votes(&v)),
        _ => None,
    };

    {
        let mut cache = ryd_cache().lock().unwrap_or_else(|e| e.into_inner());
        if cache.len() > RYD_CACHE_MAX {
            cache.retain(|_, (_, exp)| *exp > now);
            if cache.len() > RYD_CACHE_MAX {
                cache.clear();
            }
        }
        cache.insert(vid.to_owned(), (votes.clone(), Instant::now() + RYD_TTL));
    }
    votes
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn spread_by_channel_limits_cluster_without_dropping() {
        let input = vec![
            ("A", 1),
            ("A", 2),
            ("A", 3),
            ("A", 4),
            ("B", 1),
            ("C", 1),
            ("D", 1),
            ("E", 1),
            ("F", 1),
            ("G", 1),
        ];
        let out = spread_by_channel(input, |x| x.0);
        assert_eq!(out.len(), 10);
        let first_eight_a = out.iter().take(8).filter(|x| x.0 == "A").count();
        assert_eq!(first_eight_a, 2);
        // Remaining A items are preserved at the end rather than dropped.
        assert_eq!(out.iter().filter(|x| x.0 == "A").count(), 4);
    }

    #[test]
    fn sponsor_hash_parser_filters_video_and_keeps_uuid_and_action() {
        let payload = json!([
            {
                "videoID": "other123456",
                "segments": [{ "segment": [0.0, 10.0], "category": "sponsor", "actionType": "skip", "UUID": "x" }]
            },
            {
                "videoID": "abc12345678",
                "segments": [
                    { "segment": [40.0, 55.0], "category": "outro", "actionType": "skip", "UUID": "u2" },
                    { "segment": [5.0, 15.0], "category": "sponsor", "actionType": "skip", "UUID": "u1" },
                    { "segment": [20.0, 20.0], "category": "poi_highlight", "actionType": "poi", "UUID": "u3" },
                    { "segment": [30.0, 25.0], "category": "intro", "actionType": "skip", "UUID": "bad" }
                ]
            }
        ]);
        let segs = parse_sponsor_hash_response("abc12345678", &payload);
        assert_eq!(segs.len(), 3);
        assert_eq!(segs[0].uuid, "u1");
        assert_eq!(segs[1].uuid, "u3");
        assert_eq!(segs[1].action, "poi");
        assert_eq!(segs[2].uuid, "u2");
    }

    #[test]
    fn dearrow_parser_picks_clean_title_and_respects_original_thumb() {
        let entry = json!({
            "titles": [
                { "title": ">Real Title", "original": false, "locked": false, "votes": 2 },
                { "title": "Clickbait", "original": true, "votes": 50 }
            ],
            "thumbnails": [
                { "timestamp": 12.5, "original": false, "locked": false, "votes": 1 },
                { "original": true, "locked": true, "votes": 0 }
            ]
        });
        let b = parse_dearrow_entry("abc12345678", &entry).unwrap();
        assert_eq!(b.title.as_deref(), Some("Real Title"));
        assert!(b.thumbnail_time.is_none());
        assert!(b.thumbnail_url.is_none());

        let entry2 = json!({
            "randomTime": 0.5,
            "videoDuration": 120.0,
            "titles": [],
            "thumbnails": []
        });
        let b2 = parse_dearrow_entry("abc12345678", &entry2).unwrap();
        assert_eq!(b2.thumbnail_time, Some(60.0));
        assert!(b2
            .thumbnail_url
            .as_deref()
            .unwrap()
            .starts_with("https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=abc12345678"));
    }

    #[test]
    fn ryd_parser_rejects_all_zero() {
        assert!(parse_ryd_votes(&json!({ "likes": 0, "dislikes": 0, "viewCount": 0 })).is_none());
        let v = parse_ryd_votes(&json!({ "likes": 120, "dislikes": 15, "viewCount": 5000, "rating": 4.6 })).unwrap();
        assert_eq!(v.likes, 120);
        assert_eq!(v.dislikes, 15);
    }

    #[test]
    fn sha256_prefix_is_4_hex_chars() {
        let p = sha256_prefix_2("dQw4w9WgXcQ");
        assert_eq!(p.len(), 4);
        assert!(p.bytes().all(|b| b.is_ascii_hexdigit()));
    }

    #[test]
    fn bot_check_detector_matches_known_errors() {
        assert!(is_bot_check_error("Sign in to confirm you're not a bot"));
        assert!(is_bot_check_error("Sign in to confirm you\u{2019}re not a bot"));
        assert!(!is_bot_check_error("Video unavailable"));
    }
}
