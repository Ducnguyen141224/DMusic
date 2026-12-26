use std::{
    collections::{hash_map::DefaultHasher, HashMap, HashSet},
    hash::{Hash, Hasher},
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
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
    yt_innertube,
    yt_services,
    yt_tv,
};

pub use crate::yt_innertube::YtCommentPage;
pub use crate::yt_services::{DeArrowBranding, RydVotes, SponsorSegment};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum YtSearchKind {
    Videos,
    Channels,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub continuation: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feed_origin: Option<String>,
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
    #[serde(default)]
    pub live_tab_complete: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum YtChatRun {
    Text { text: String },
    Emoji { url: String, alt: String },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct YtChatBadge {
    pub label: String,
    pub icon_url: String,
    pub kind: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtLiveChatMessage {
    pub id: String,
    pub kind: String,
    pub author_name: String,
    pub author_avatar: String,
    pub badges: Vec<YtChatBadge>,
    pub runs: Vec<YtChatRun>,
    pub amount: Option<String>,
    pub accent_color: Option<String>,
    pub timestamp_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamp_usec: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtLiveChatResponse {
    pub available: bool,
    pub is_replay: bool,
    pub mode: String,
    pub continuation: Option<String>,
    pub top_continuation: Option<String>,
    pub live_continuation: Option<String>,
    pub poll_ms: u32,
    pub messages: Vec<YtLiveChatMessage>,
}

pub struct YouTube {
    client: RustyPipe,
    http: Client,
    gate: Mutex<std::time::Instant>,
    avatar_cache: Arc<tokio::sync::RwLock<Option<HashMap<String, CachedVideoOwner>>>>,
    avatar_cache_epoch: Arc<std::sync::atomic::AtomicU64>,
    avatar_cache_version: Arc<std::sync::atomic::AtomicU64>,
    avatar_cache_persisted_version: Arc<std::sync::atomic::AtomicU64>,
    avatar_inflight: Arc<std::sync::Mutex<HashSet<String>>>,
    app_handle: Arc<std::sync::Mutex<Option<tauri::AppHandle>>>,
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

fn current_unix_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn estimate_published_at(published_text: &str, now_ts: i64) -> Option<i64> {
    let lower = published_text.replace('\u{a0}', " ").to_lowercase();
    let trimmed = lower.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut tokens = trimmed.split_whitespace().peekable();
    let mut number: Option<i64> = None;
    let mut unit_mult: Option<i64> = None;

    while let Some(tok) = tokens.next() {
        let clean_tok = tok.trim_matches(|c: char| !c.is_alphanumeric());
        if let Ok(n) = clean_tok.parse::<i64>() {
            number = Some(n);
            continue;
        }
        let mult = match clean_tok {
            "giây" | "second" | "seconds" | "sec" => Some(1),
            "phút" | "minute" | "minutes" | "min" => Some(60),
            "giờ" | "tiếng" | "hour" | "hours" | "hr" => Some(3_600),
            "ngày" | "hôm" | "day" | "days" => Some(86_400),
            "tuần" | "week" | "weeks" => Some(7 * 86_400),
            "tháng" | "month" | "months" => Some(30 * 86_400),
            "năm" | "year" | "years" => Some(365 * 86_400),
            _ => None,
        };
        if let Some(m) = mult {
            unit_mult = Some(m);
            break;
        }
    }

    if trimmed.contains("hôm qua") || trimmed.contains("yesterday") {
        return Some(now_ts.saturating_sub(86_400));
    }

    let n = number.unwrap_or(1).max(0);
    unit_mult.map(|m| now_ts.saturating_sub(n.saturating_mul(m)))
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
    let published_text = item.publish_date_txt.unwrap_or_default();
    let now_ts = current_unix_ts();
    let published_at = item
        .publish_date
        .map(|d| d.unix_timestamp())
        .or_else(|| if item.is_live { Some(now_ts) } else { None })
        .or_else(|| estimate_published_at(&published_text, now_ts));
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
        published_at,
        published_text,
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

const NEXT_API_URL: &str = "https://www.youtube.com/youtubei/v1/next?prettyPrint=false";
const BROWSE_API_URL: &str = "https://www.youtube.com/youtubei/v1/browse?prettyPrint=false";
const CHANNEL_STREAMS_PARAMS: &str = "EgdzdHJlYW1z8gYECgJ6AA==";
const INNERTUBE_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const LIVE_CHAT_API_URL: &str = "https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?prettyPrint=false";
const LIVE_CHAT_REPLAY_API_URL: &str = "https://www.youtube.com/youtubei/v1/live_chat/get_live_chat_replay?prettyPrint=false";

fn extract_simple_or_runs_text(val: Option<&serde_json::Value>) -> String {
    let Some(v) = val else {
        return String::new();
    };
    if let Some(s) = v.get("simpleText").and_then(serde_json::Value::as_str) {
        return s.trim().to_owned();
    }
    if let Some(runs) = v.get("runs").and_then(serde_json::Value::as_array) {
        let mut out = String::new();
        for r in runs {
            if let Some(t) = r.get("text").and_then(serde_json::Value::as_str) {
                out.push_str(t);
            }
        }
        return out.trim().to_owned();
    }
    String::new()
}

fn parse_chat_runs(val: Option<&serde_json::Value>) -> Vec<YtChatRun> {
    let Some(runs) = val.and_then(|v| v.get("runs")).and_then(serde_json::Value::as_array) else {
        let simple = val
            .and_then(|v| v.get("simpleText"))
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim();
        return if simple.is_empty() {
            Vec::new()
        } else {
            vec![YtChatRun::Text {
                text: simple.to_owned(),
            }]
        };
    };
    let mut out = Vec::new();
    for r in runs {
        if let Some(txt) = r.get("text").and_then(serde_json::Value::as_str) {
            if !txt.is_empty() {
                out.push(YtChatRun::Text {
                    text: txt.to_owned(),
                });
            }
            continue;
        }
        if let Some(emoji) = r.get("emoji") {
            let url = emoji
                .pointer("/image/thumbnails")
                .and_then(serde_json::Value::as_array)
                .map(|list| {
                    list.iter()
                        .rev()
                        .filter_map(|s| s.get("url").and_then(serde_json::Value::as_str))
                        .find(|u| {
                            u.len() <= 2048
                                && (safe_artwork(u)
                                    || u.starts_with("https://fonts.gstatic.com/s/e/")
                                    || u.starts_with("https://www.youtube.com/s/"))
                        })
                        .unwrap_or("")
                        .to_owned()
                })
                .unwrap_or_default();
            let emoji_id = emoji
                .get("emojiId")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("");
            let shortcut = emoji
                .pointer("/shortcuts/0")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("");
            let unicode_fallback = if !emoji_id.is_empty() && !emoji_id.is_ascii() {
                emoji_id
            } else {
                ""
            };
            let alt = if !shortcut.is_empty() {
                shortcut
            } else {
                emoji_id
            }
            .to_owned();
            if !url.is_empty() {
                out.push(YtChatRun::Emoji { url, alt });
            } else if !unicode_fallback.is_empty() {
                out.push(YtChatRun::Text {
                    text: unicode_fallback.to_owned(),
                });
            } else if !alt.is_empty() {
                out.push(YtChatRun::Text { text: alt });
            }
        }
    }
    out
}

fn parse_chat_badges(val: Option<&serde_json::Value>) -> Vec<YtChatBadge> {
    let Some(arr) = val.and_then(serde_json::Value::as_array) else {
        return Vec::new();
    };
    let mut badges = Vec::new();
    for item in arr {
        let Some(b) = item.get("liveChatAuthorBadgeRenderer") else {
            continue;
        };
        let label = b
            .get("tooltip")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim()
            .to_owned();
        let icon_url = best_source_url(
            b.pointer("/customThumbnail/thumbnails")
                .and_then(serde_json::Value::as_array),
        );
        let icon_type = b
            .pointer("/icon/iconType")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("");
        let kind = if icon_type == "OWNER" || label.to_lowercase().contains("chủ kênh") {
            "owner"
        } else if icon_type == "MODERATOR" || label.to_lowercase().contains("kiểm duyệt") {
            "moderator"
        } else if icon_type == "VERIFIED" {
            "verified"
        } else if !icon_url.is_empty() || label.to_lowercase().contains("hội viên") {
            "member"
        } else {
            "other"
        }
        .to_owned();
        if !label.is_empty() || !icon_url.is_empty() || !icon_type.is_empty() {
            badges.push(YtChatBadge {
                label,
                icon_url,
                kind,
            });
        }
    }
    badges
}

fn argb_u64_to_hex(val: Option<&serde_json::Value>) -> Option<String> {
    let num = val?.as_u64()?;
    let rgb = num & 0x00ff_ffff;
    Some(format!("#{rgb:06x}"))
}

fn extract_timestamp_usec(val: &serde_json::Value) -> Option<String> {
    val.get("timestampUsec")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
        .map(str::to_owned)
}

fn extract_continuation_token(val: &serde_json::Value) -> Option<String> {
    val.pointer("/reloadContinuationData/continuation")
        .or_else(|| val.pointer("/invalidationContinuationData/continuation"))
        .or_else(|| val.pointer("/timedContinuationData/continuation"))
        .or_else(|| val.pointer("/liveChatReplayContinuationData/continuation"))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn extract_valid_mode_tokens(lc: &serde_json::Value) -> (Option<String>, Option<String>) {
    let mut top_cont: Option<String> = None;
    let mut live_cont: Option<String> = None;
    let Some(items) = lc
        .pointer("/header/liveChatHeaderRenderer/viewSelector/sortFilterSubMenuRenderer/subMenuItems")
        .and_then(serde_json::Value::as_array)
    else {
        return (None, None);
    };
    for (idx, item) in items.iter().enumerate() {
        let Some(tok) = item
            .get("continuation")
            .and_then(extract_continuation_token)
            .filter(|t| t.len() >= 48)
        else {
            continue;
        };
        let title = item
            .get("title")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_lowercase();
        if title.contains("trực tiếp") || title.contains("live chat") || (live_cont.is_none() && idx == 1) {
            live_cont = Some(tok);
        } else if title.contains("hàng đầu") || title.contains("top chat") || (top_cont.is_none() && idx == 0) {
            top_cont = Some(tok);
        }
    }
    (top_cont, live_cont)
}

pub fn parse_live_chat_payload(
    json: &serde_json::Value,
) -> (Vec<YtLiveChatMessage>, Option<String>, u32, Option<String>, Option<String>) {
    let Some(lc) = json.pointer("/continuationContents/liveChatContinuation") else {
        return (Vec::new(), None, 3000, None, None);
    };

    let (top_cont, live_cont) = extract_valid_mode_tokens(lc);
    let mut messages = Vec::new();
    let mut seq = 0usize;
    if let Some(actions) = lc.get("actions").and_then(serde_json::Value::as_array) {
        for action in actions {
            let item_opt = action
                .pointer("/addChatItemAction/item")
                .or_else(|| {
                    action
                        .pointer("/replayChatItemAction/actions/0/addChatItemAction/item")
                });
            let Some(item) = item_opt else {
                continue;
            };
            seq += 1;
            if let Some(r) = item.get("liveChatTextMessageRenderer") {
                let runs = parse_chat_runs(r.get("message"));
                if runs.is_empty() {
                    continue;
                }
                let id = r
                    .get("id")
                    .and_then(serde_json::Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("msg-{seq}"));
                let author_name = extract_simple_or_runs_text(r.get("authorName"));
                let author_avatar = best_source_url(
                    r.pointer("/authorPhoto/thumbnails")
                        .and_then(serde_json::Value::as_array),
                );
                let badges = parse_chat_badges(r.get("authorBadges"));
                let timestamp_text = extract_simple_or_runs_text(r.get("timestampText"));
                let timestamp_usec = extract_timestamp_usec(r);
                messages.push(YtLiveChatMessage {
                    id,
                    kind: "text".into(),
                    author_name: if author_name.is_empty() {
                        "Người xem".into()
                    } else {
                        author_name
                    },
                    author_avatar,
                    badges,
                    runs,
                    amount: None,
                    accent_color: None,
                    timestamp_text,
                    timestamp_usec,
                });
            } else if let Some(r) = item.get("liveChatPaidMessageRenderer") {
                let id = r
                    .get("id")
                    .and_then(serde_json::Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("sc-{seq}"));
                let author_name = extract_simple_or_runs_text(r.get("authorName"));
                let author_avatar = best_source_url(
                    r.pointer("/authorPhoto/thumbnails")
                        .and_then(serde_json::Value::as_array),
                );
                let badges = parse_chat_badges(r.get("authorBadges"));
                let amount = extract_simple_or_runs_text(r.get("purchaseAmountText"));
                let accent_color = argb_u64_to_hex(r.get("headerBackgroundColor"));
                let runs = parse_chat_runs(r.get("message"));
                let timestamp_text = extract_simple_or_runs_text(r.get("timestampText"));
                let timestamp_usec = extract_timestamp_usec(r);
                messages.push(YtLiveChatMessage {
                    id,
                    kind: "superchat".into(),
                    author_name: if author_name.is_empty() {
                        "Người ủng hộ".into()
                    } else {
                        author_name
                    },
                    author_avatar,
                    badges,
                    runs,
                    amount: (!amount.is_empty()).then_some(amount),
                    accent_color,
                    timestamp_text,
                    timestamp_usec,
                });
            } else if let Some(r) = item.get("liveChatPaidStickerRenderer") {
                let id = r
                    .get("id")
                    .and_then(serde_json::Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("sticker-{seq}"));
                let author_name = extract_simple_or_runs_text(r.get("authorName"));
                let author_avatar = best_source_url(
                    r.pointer("/authorPhoto/thumbnails")
                        .and_then(serde_json::Value::as_array),
                );
                let badges = parse_chat_badges(r.get("authorBadges"));
                let amount = extract_simple_or_runs_text(r.get("purchaseAmountText"));
                let accent_color = argb_u64_to_hex(
                    r.get("backgroundColor")
                        .or_else(|| r.get("moneyChipBackgroundColor")),
                );
                let sticker_url = best_source_url(
                    r.pointer("/sticker/thumbnails")
                        .and_then(serde_json::Value::as_array),
                );
                let sticker_alt = r
                    .pointer("/sticker/accessibility/accessibilityData/label")
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("Super Sticker")
                    .to_owned();
                let runs = if !sticker_url.is_empty() {
                    vec![YtChatRun::Emoji {
                        url: sticker_url,
                        alt: sticker_alt,
                    }]
                } else {
                    vec![YtChatRun::Text { text: sticker_alt }]
                };
                messages.push(YtLiveChatMessage {
                    id,
                    kind: "superchat".into(),
                    author_name: if author_name.is_empty() {
                        "Người ủng hộ".into()
                    } else {
                        author_name
                    },
                    author_avatar,
                    badges,
                    runs,
                    amount: (!amount.is_empty()).then_some(amount),
                    accent_color,
                    timestamp_text: extract_simple_or_runs_text(r.get("timestampText")),
                    timestamp_usec: extract_timestamp_usec(r),
                });
            } else if let Some(r) = item.get("liveChatMembershipItemRenderer") {
                let id = r
                    .get("id")
                    .and_then(serde_json::Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("mem-{seq}"));
                let author_name = extract_simple_or_runs_text(r.get("authorName"));
                let author_avatar = best_source_url(
                    r.pointer("/authorPhoto/thumbnails")
                        .and_then(serde_json::Value::as_array),
                );
                let badges = parse_chat_badges(r.get("authorBadges"));
                let mut runs = parse_chat_runs(r.get("headerSubtext"));
                let msg_runs = parse_chat_runs(r.get("message"));
                if !msg_runs.is_empty() {
                    if !runs.is_empty() {
                        runs.push(YtChatRun::Text {
                            text: " · ".into(),
                        });
                    }
                    runs.extend(msg_runs);
                }
                messages.push(YtLiveChatMessage {
                    id,
                    kind: "membership".into(),
                    author_name: if author_name.is_empty() {
                        "Hội viên".into()
                    } else {
                        author_name
                    },
                    author_avatar,
                    badges,
                    runs,
                    amount: None,
                    accent_color: None,
                    timestamp_text: extract_simple_or_runs_text(r.get("timestampText")),
                    timestamp_usec: extract_timestamp_usec(r),
                });
            } else if let Some(r) = item.get("liveChatSponsorshipsGiftPurchaseAnnouncementRenderer") {
                let Some(hdr) = r.pointer("/header/liveChatSponsorshipsHeaderRenderer") else {
                    continue;
                };
                let runs = parse_chat_runs(hdr.get("primaryText"));
                if runs.is_empty() {
                    continue;
                }
                let id = r
                    .get("id")
                    .and_then(serde_json::Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("gift-{seq}"));
                let author_name = extract_simple_or_runs_text(hdr.get("authorName"));
                let author_avatar = best_source_url(
                    hdr.pointer("/authorPhoto/thumbnails")
                        .and_then(serde_json::Value::as_array),
                );
                let badges = parse_chat_badges(hdr.get("authorBadges"));
                messages.push(YtLiveChatMessage {
                    id,
                    kind: "membership".into(),
                    author_name: if author_name.is_empty() {
                        "Tặng hội viên".into()
                    } else {
                        author_name
                    },
                    author_avatar,
                    badges,
                    runs,
                    amount: None,
                    accent_color: Some("#0f9d58".into()),
                    timestamp_text: String::new(),
                    timestamp_usec: extract_timestamp_usec(r),
                });
            } else if let Some(r) = item.get("liveChatViewerEngagementMessageRenderer") {
                let runs = parse_chat_runs(r.get("message"));
                if !runs.is_empty() {
                    let id = r
                        .get("id")
                        .and_then(serde_json::Value::as_str)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                        .unwrap_or_else(|| format!("sys-{seq}"));
                    messages.push(YtLiveChatMessage {
                        id,
                        kind: "system".into(),
                        author_name: "YouTube".into(),
                        author_avatar: String::new(),
                        badges: Vec::new(),
                        runs,
                        amount: None,
                        accent_color: None,
                        timestamp_text: String::new(),
                        timestamp_usec: extract_timestamp_usec(r),
                    });
                }
            }
        }
    }

    let mut next_cont: Option<String> = None;
    let mut poll_ms: u32 = 2800;
    if let Some(conts) = lc
        .get("continuations")
        .and_then(serde_json::Value::as_array)
    {
        for c in conts {
            if let Some(e) = c.get("invalidationContinuationData") {
                if let Some(tok) = e.get("continuation").and_then(serde_json::Value::as_str) {
                    if !tok.is_empty() {
                        next_cont = Some(tok.to_owned());
                        let ms = e.get("timeoutMs").and_then(serde_json::Value::as_u64).unwrap_or(2800) as u32;
                        poll_ms = ms.clamp(2000, 3500);
                        break;
                    }
                }
            }
            let entry = c
                .get("timedContinuationData")
                .or_else(|| c.get("liveChatReplayContinuationData"))
                .or_else(|| c.get("reloadContinuationData"));
            if let Some(e) = entry {
                if let Some(tok) = e.get("continuation").and_then(serde_json::Value::as_str) {
                    if !tok.is_empty() {
                        next_cont = Some(tok.to_owned());
                        if let Some(ms) = e.get("timeoutMs").and_then(serde_json::Value::as_u64) {
                            poll_ms = (ms as u32).clamp(1500, 6000);
                        }
                        break;
                    }
                }
            }
        }
    }

    (messages, next_cont, poll_ms, top_cont, live_cont)
}

fn parse_clock_duration(raw: &str) -> u32 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 0;
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    if parts.len() != 2 && parts.len() != 3 {
        return 0;
    }
    let mut nums = Vec::with_capacity(parts.len());
    for p in parts {
        let Ok(n) = p.trim().parse::<u64>() else {
            return 0;
        };
        nums.push(n);
    }
    let total = if nums.len() == 3 {
        nums[0]
            .saturating_mul(3600)
            .saturating_add(nums[1].saturating_mul(60))
            .saturating_add(nums[2])
    } else {
        nums[0].saturating_mul(60).saturating_add(nums[1])
    };
    total.min(u32::MAX as u64) as u32
}

fn parse_short_views(raw: &str) -> Option<u64> {
    let cleaned = raw.replace('\u{a0}', " ").trim().to_lowercase();
    if cleaned.is_empty()
        || cleaned.contains("trước")
        || cleaned.contains("ago")
        || cleaned.contains("đang xem")
        || cleaned.contains("watching")
    {
        return None;
    }
    let token = cleaned
        .replace("lượt xem", "")
        .replace("views", "")
        .trim()
        .to_owned();
    if token.is_empty() {
        return None;
    }
    let (num_part, mult): (&str, f64) = if let Some(s) = token.strip_suffix("tr") {
        (s.trim(), 1_000_000.0)
    } else if let Some(s) = token.strip_suffix('m') {
        (s.trim(), 1_000_000.0)
    } else if let Some(s) = token.strip_suffix('n') {
        (s.trim(), 1_000.0)
    } else if let Some(s) = token.strip_suffix('k') {
        (s.trim(), 1_000.0)
    } else if let Some(s) = token.strip_suffix("tỷ") {
        (s.trim(), 1_000_000_000.0)
    } else if let Some(s) = token.strip_suffix('b') {
        (s.trim(), 1_000_000_000.0)
    } else if let Some(s) = token.strip_suffix('t') {
        (s.trim(), 1_000_000_000.0)
    } else {
        let digits: String = token.chars().filter(|c| c.is_ascii_digit()).collect();
        return if digits.is_empty() {
            None
        } else {
            digits.parse::<u64>().ok()
        };
    };
    let normalized = num_part.replace(',', ".");
    let value = normalized.parse::<f64>().ok()?;
    if !value.is_finite() || value < 0.0 {
        return None;
    }
    Some((value * mult).round() as u64)
}

fn best_source_url(sources: Option<&Vec<serde_json::Value>>) -> String {
    let Some(list) = sources else {
        return String::new();
    };
    list.iter()
        .rev()
        .filter_map(|s| s.get("url").and_then(serde_json::Value::as_str))
        .find(|u| u.len() <= 2048 && safe_artwork(u))
        .unwrap_or("")
        .to_owned()
}

fn is_live_badge_style(style: &str) -> bool {
    style.to_ascii_uppercase().contains("LIVE")
}

fn is_live_badge_text(raw: &str) -> bool {
    let lower = raw.replace('\u{a0}', " ").trim().to_lowercase();
    matches!(
        lower.as_str(),
        "live" | "live now" | "trực tiếp" | "đang trực tiếp" | "đang phát trực tiếp"
    )
}

fn extract_text_value(val: &serde_json::Value) -> String {
    if let Some(simple) = val.get("simpleText").and_then(serde_json::Value::as_str) {
        return simple.trim().to_owned();
    }
    if let Some(content) = val.get("content").and_then(serde_json::Value::as_str) {
        return content.trim().to_owned();
    }
    if let Some(runs) = val.get("runs").and_then(serde_json::Value::as_array) {
        let mut out = String::new();
        for run in runs {
            if let Some(t) = run.get("text").and_then(serde_json::Value::as_str) {
                out.push_str(t);
            }
        }
        return out.trim().to_owned();
    }
    String::new()
}

fn parse_live_viewer_count(raw: &str) -> Option<u64> {
    let cleaned = raw.replace('\u{a0}', " ").trim().to_lowercase();
    if cleaned.is_empty() {
        return None;
    }
    let stripped = cleaned
        .replace("người đang xem", "")
        .replace("đang xem", "")
        .replace("watching now", "")
        .replace("watching", "")
        .trim()
        .to_owned();
    if stripped.is_empty() {
        return None;
    }
    parse_short_views(&stripped)
}

fn parse_lockup_video(obj: &serde_json::Value) -> Option<YtVideo> {
    parse_lockup_video_inner(obj, true)
}

fn parse_lockup_video_inner(
    obj: &serde_json::Value,
    filter_short_duration: bool,
) -> Option<YtVideo> {
    let content_type = obj
        .get("contentType")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    if content_type != "LOCKUP_CONTENT_TYPE_VIDEO" {
        return None;
    }
    let id = obj
        .get("contentId")
        .and_then(serde_json::Value::as_str)
        .filter(|s| valid_video_id(s))?
        .to_owned();
    let meta = obj.pointer("/metadata/lockupMetadataViewModel")?;
    let title = meta
        .pointer("/title/content")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("")
        .trim()
        .to_owned();
    if title.is_empty() {
        return None;
    }

    let channel_id = meta
        .pointer("/image/decoratedAvatarViewModel/rendererContext/commandContext/onTap/innertubeCommand/browseEndpoint/browseId")
        .and_then(serde_json::Value::as_str)
        .filter(|c| valid_channel_id(c))
        .unwrap_or("")
        .to_owned();
    let channel_avatar = best_source_url(
        meta.pointer("/image/decoratedAvatarViewModel/avatar/avatarViewModel/image/sources")
            .and_then(serde_json::Value::as_array),
    );

    let mut duration = 0u32;
    let mut is_live = false;
    let mut is_short = false;
    if let Some(overlays) = obj
        .pointer("/contentImage/thumbnailViewModel/overlays")
        .and_then(serde_json::Value::as_array)
    {
        for ov in overlays {
            let badge_lists = [
                ov.pointer("/thumbnailBottomOverlayViewModel/badges")
                    .and_then(serde_json::Value::as_array),
                ov.pointer("/thumbnailOverlayBadgeViewModel/thumbnailBadges")
                    .and_then(serde_json::Value::as_array),
            ];
            for badges in badge_lists.into_iter().flatten() {
                for b in badges {
                    let Some(model) = b.get("thumbnailBadgeViewModel") else {
                        continue;
                    };
                    let style = model
                        .get("badgeStyle")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("");
                    let text = model
                        .get("text")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("")
                        .trim();
                    if style.to_ascii_uppercase().contains("SHORTS")
                        || text.eq_ignore_ascii_case("SHORTS")
                    {
                        is_short = true;
                    } else if is_live_badge_style(style) || is_live_badge_text(text) {
                        is_live = true;
                    } else if duration == 0 {
                        duration = parse_clock_duration(text);
                    }
                }
            }
        }
    }
    if is_short {
        return None;
    }

    let mut channel_name = String::new();
    let mut channel_verified = false;
    let mut view_count: Option<u64> = None;
    let mut published_text = String::new();
    let mut is_upcoming = false;
    if let Some(rows) = meta
        .pointer("/metadata/contentMetadataViewModel/metadataRows")
        .and_then(serde_json::Value::as_array)
    {
        let mut stats_start_row = 0usize;
        if let Some(first_row) = rows.first() {
            if let Some(parts) = first_row
                .get("metadataParts")
                .and_then(serde_json::Value::as_array)
            {
                if parts.len() == 1 {
                    if let Some(part) = parts.first() {
                        let txt = part
                            .pointer("/text/content")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or("")
                            .replace('\u{a0}', " ")
                            .trim()
                            .to_owned();
                        let lower = txt.to_lowercase();
                        let looks_like_stats = lower.contains("đang xem")
                            || lower.contains("watching")
                            || lower.contains("lượt xem")
                            || lower.contains("views")
                            || lower.contains("trước")
                            || lower.contains("ago")
                            || lower.contains("công chiếu")
                            || lower.contains("scheduled")
                            || lower.contains("upcoming")
                            || lower.contains("đã phát")
                            || lower.contains("streamed");
                        if !txt.is_empty() && !looks_like_stats {
                            channel_name = txt;
                            let attach_json = part
                                .pointer("/text/attachmentRuns")
                                .map(|v| v.to_string())
                                .unwrap_or_default();
                            if attach_json.contains("CHECK_CIRCLE")
                                || attach_json.contains("AUDIO_BADGE")
                            {
                                channel_verified = true;
                            }
                            stats_start_row = 1;
                        }
                    }
                }
            }
        }
        for row in rows.iter().skip(stats_start_row) {
            let Some(parts) = row
                .get("metadataParts")
                .and_then(serde_json::Value::as_array)
            else {
                continue;
            };
            for part in parts {
                let Some(txt) = part
                    .pointer("/text/content")
                    .and_then(serde_json::Value::as_str)
                else {
                    continue;
                };
                let cleaned = txt.replace('\u{a0}', " ").trim().to_owned();
                if cleaned.is_empty() {
                    continue;
                }
                let lower = cleaned.to_lowercase();
                if lower.contains("sắp công chiếu")
                    || lower.contains("dự kiến phát")
                    || lower.contains("scheduled for")
                    || lower.contains("premieres ")
                {
                    is_upcoming = true;
                }
                if lower.contains("đang xem") || lower.contains("watching") {
                    is_live = true;
                    if view_count.is_none() {
                        view_count = parse_live_viewer_count(&cleaned);
                    }
                    continue;
                }
                if view_count.is_none() {
                    if let Some(v) = parse_short_views(&cleaned) {
                        view_count = Some(v);
                        continue;
                    }
                }
                if published_text.is_empty()
                    && (lower.contains("trước")
                        || lower.contains("ago")
                        || lower.contains("streamed")
                        || lower.contains("đã phát")
                        || cleaned.contains('/'))
                {
                    published_text = cleaned;
                }
            }
        }
    }
    if is_upcoming {
        return None;
    }
    if channel_name.is_empty() {
        channel_name = "YouTube".to_owned();
    }

    let thumbnail = {
        let found = best_source_url(
            obj.pointer("/contentImage/thumbnailViewModel/image/sources")
                .and_then(serde_json::Value::as_array),
        );
        if found.is_empty() {
            format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")
        } else {
            found
        }
    };

    if filter_short_duration && !is_live && duration > 0 && duration <= 60 {
        return None;
    }

    let now_ts = current_unix_ts();
    let published_at = if is_live {
        Some(now_ts)
    } else {
        estimate_published_at(&published_text, now_ts)
    };

    Some(YtVideo {
        id,
        title,
        channel_id,
        channel_name,
        channel_avatar,
        channel_verified,
        thumbnail,
        duration,
        view_count,
        published_at,
        published_text,
        is_live,
    })
}

fn parse_channel_video_renderer(obj: &serde_json::Value) -> Option<YtVideo> {
    if obj.get("upcomingEventData").is_some() {
        return None;
    }
    let id = obj
        .get("videoId")
        .and_then(serde_json::Value::as_str)
        .filter(|s| valid_video_id(s))?
        .to_owned();
    if let Some(url) = obj
        .pointer("/navigationEndpoint/commandMetadata/webCommandMetadata/url")
        .and_then(serde_json::Value::as_str)
    {
        if url.starts_with("/shorts/") {
            return None;
        }
    }
    let title = obj.get("title").map(extract_text_value).unwrap_or_default();
    if title.is_empty() {
        return None;
    }

    let byline = obj
        .get("shortBylineText")
        .or_else(|| obj.get("longBylineText"))
        .or_else(|| obj.get("ownerText"));
    let channel_name = byline
        .map(extract_text_value)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "YouTube".to_owned());
    let channel_id = byline
        .and_then(|b| b.pointer("/runs/0/navigationEndpoint/browseEndpoint/browseId"))
        .and_then(serde_json::Value::as_str)
        .filter(|c| valid_channel_id(c))
        .unwrap_or("")
        .to_owned();
    let channel_avatar = best_source_url(
        obj.pointer("/channelThumbnailSupportedRenderers/channelThumbnailWithLinkRenderer/thumbnail/thumbnails")
            .or_else(|| obj.pointer("/channelThumbnail/thumbnails"))
            .and_then(serde_json::Value::as_array),
    );
    let channel_verified = obj
        .get("ownerBadges")
        .and_then(serde_json::Value::as_array)
        .is_some_and(|badges| {
            badges.iter().any(|b| {
                let style = b
                    .pointer("/metadataBadgeRenderer/style")
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("");
                style.contains("VERIFIED") || style.contains("ARTIST")
            })
        });

    let thumbnail = {
        let found = best_source_url(
            obj.pointer("/thumbnail/thumbnails")
                .and_then(serde_json::Value::as_array),
        );
        if found.is_empty() {
            format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")
        } else {
            found
        }
    };

    let mut is_live = false;
    let mut is_short = false;
    let mut overlay_duration = 0u32;
    if let Some(badges) = obj.get("badges").and_then(serde_json::Value::as_array) {
        for b in badges {
            let style = b
                .pointer("/metadataBadgeRenderer/style")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("");
            let label = b
                .pointer("/metadataBadgeRenderer/label")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("");
            if is_live_badge_style(style) || is_live_badge_text(label) {
                is_live = true;
            }
        }
    }
    if let Some(overlays) = obj
        .get("thumbnailOverlays")
        .and_then(serde_json::Value::as_array)
    {
        for ov in overlays {
            let Some(ts) = ov.get("thumbnailOverlayTimeStatusRenderer") else {
                continue;
            };
            let style = ts
                .get("style")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("");
            let text = ts.get("text").map(extract_text_value).unwrap_or_default();
            if style.eq_ignore_ascii_case("SHORTS") || text.eq_ignore_ascii_case("SHORTS") {
                is_short = true;
            } else if is_live_badge_style(style) || is_live_badge_text(&text) {
                is_live = true;
            } else if overlay_duration == 0 {
                overlay_duration = parse_clock_duration(&text);
            }
        }
    }
    if is_short {
        return None;
    }

    let length_text = obj
        .get("lengthText")
        .map(extract_text_value)
        .unwrap_or_default();
    let duration = {
        let d = parse_clock_duration(&length_text);
        if d > 0 { d } else { overlay_duration }
    };

    let view_raw = obj
        .get("viewCountText")
        .or_else(|| obj.get("shortViewCountText"))
        .map(extract_text_value)
        .unwrap_or_default();
    let view_lower = view_raw.to_lowercase();
    if view_lower.contains("đang xem") || view_lower.contains("watching") {
        is_live = true;
    }
    let view_count = if is_live {
        parse_live_viewer_count(&view_raw)
    } else {
        parse_short_views(&view_raw)
    };

    let published_text = obj
        .get("publishedTimeText")
        .map(extract_text_value)
        .unwrap_or_default();
    let now_ts = current_unix_ts();
    let published_at = if is_live {
        Some(now_ts)
    } else {
        estimate_published_at(&published_text, now_ts)
    };

    Some(YtVideo {
        id,
        title,
        channel_id,
        channel_name,
        channel_avatar,
        channel_verified,
        thumbnail,
        duration,
        view_count,
        published_at,
        published_text,
        is_live,
    })
}

#[derive(Debug, Default)]
struct ParsedChannelTab {
    videos: Vec<YtVideo>,
    has_live_tab: bool,
    streams_params: Option<String>,
    selected_is_featured: bool,
    live_tab_resolved: bool,
    channel_meta: Option<YtChannel>,
}

fn tab_url_path(tr: &serde_json::Value) -> &str {
    tr.pointer("/endpoint/commandMetadata/webCommandMetadata/url")
        .and_then(serde_json::Value::as_str)
        .map(|u| u.split(['?', '#']).next().unwrap_or(u))
        .unwrap_or("")
}

fn collect_channel_tab_videos(
    node: &serde_json::Value,
    out: &mut Vec<YtVideo>,
    seen: &mut HashSet<String>,
) {
    if let Some(arr) = node.as_array() {
        for item in arr {
            collect_channel_tab_videos(item, out, seen);
        }
        return;
    }
    let Some(map) = node.as_object() else {
        return;
    };
    for key in ["videoRenderer", "gridVideoRenderer", "compactVideoRenderer"] {
        if let Some(v) = map.get(key).and_then(parse_channel_video_renderer) {
            if seen.insert(v.id.clone()) {
                out.push(v);
            }
        }
    }
    if let Some(v) = map
        .get("lockupViewModel")
        .and_then(|obj| parse_lockup_video_inner(obj, false))
    {
        if seen.insert(v.id.clone()) {
            out.push(v);
        }
    }
    for container_key in [
        "richGridRenderer",
        "sectionListRenderer",
        "itemSectionRenderer",
        "shelfRenderer",
        "gridRenderer",
        "expandedShelfContentsRenderer",
        "horizontalListRenderer",
        "richItemRenderer",
    ] {
        if let Some(child) = map.get(container_key) {
            if let Some(contents) = child.get("contents") {
                collect_channel_tab_videos(contents, out, seen);
            }
            if let Some(items) = child.get("items") {
                collect_channel_tab_videos(items, out, seen);
            }
            if let Some(content) = child.get("content") {
                collect_channel_tab_videos(content, out, seen);
            }
        }
    }
}

fn parse_channel_meta_from_browse(
    expected_channel_id: &str,
    json: &serde_json::Value,
) -> Option<YtChannel> {
    let meta = json.pointer("/metadata/channelMetadataRenderer")?;
    let id = meta
        .get("externalId")
        .and_then(serde_json::Value::as_str)
        .filter(|s| valid_channel_id(s) && *s == expected_channel_id)?
        .to_owned();
    let name = meta
        .get("title")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("")
        .trim()
        .to_owned();
    if name.is_empty() {
        return None;
    }
    let description = meta
        .get("description")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("")
        .to_owned();
    let handle = meta
        .get("vanityChannelUrl")
        .and_then(serde_json::Value::as_str)
        .and_then(|u| u.rsplit('/').next())
        .filter(|h| h.starts_with('@'))
        .map(str::to_owned);
    let avatar = best_source_url(
        meta.pointer("/avatar/thumbnails")
            .and_then(serde_json::Value::as_array),
    );
    let banner = best_source_url(
        json.pointer("/header/pageHeaderRenderer/content/pageHeaderViewModel/banner/imageBannerViewModel/image/sources")
            .or_else(|| json.pointer("/header/c4TabbedHeaderRenderer/banner/thumbnails"))
            .and_then(serde_json::Value::as_array),
    );
    let verified = json
        .pointer("/header/pageHeaderRenderer/content/pageHeaderViewModel/title")
        .map(|v| v.to_string())
        .is_some_and(|s| s.contains("CHECK_CIRCLE") || s.contains("AUDIO_BADGE"));
    Some(YtChannel {
        id,
        name,
        handle,
        avatar,
        banner,
        subscriber_count: None,
        video_count: None,
        description,
        verified,
    })
}

fn parse_channel_browse_tab(
    expected_channel_id: &str,
    json: &serde_json::Value,
) -> ParsedChannelTab {
    let mut parsed = ParsedChannelTab {
        channel_meta: parse_channel_meta_from_browse(expected_channel_id, json),
        ..ParsedChannelTab::default()
    };
    let Some(tabs) = json
        .pointer("/contents/twoColumnBrowseResultsRenderer/tabs")
        .and_then(serde_json::Value::as_array)
    else {
        return parsed;
    };

    let mut streams_content: Option<&serde_json::Value> = None;
    let mut selected_known_tab = false;

    for tab in tabs {
        let Some(tr) = tab
            .get("tabRenderer")
            .or_else(|| tab.pointer("/expandableTabRenderer/tabRenderer"))
        else {
            continue;
        };
        let url_path = tab_url_path(tr);
        let is_selected = tr
            .get("selected")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
        let content = tr.get("content").filter(|c| {
            c.get("richGridRenderer").is_some() || c.get("sectionListRenderer").is_some()
        });

        if url_path.ends_with("/streams") {
            parsed.has_live_tab = true;
            if parsed.streams_params.is_none() {
                parsed.streams_params = tr
                    .pointer("/endpoint/browseEndpoint/params")
                    .and_then(serde_json::Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned);
            }
            if content.is_some() {
                streams_content = content;
            }
        }
        if is_selected {
            parsed.selected_is_featured = url_path.ends_with("/featured");
            selected_known_tab = !url_path.is_empty();
        }
    }

    // A known channel page without a Streams tab is not a failed live lookup.
    // An advertised Streams tab without its content is an incomplete response.
    parsed.live_tab_resolved = streams_content.is_some()
        || (!parsed.has_live_tab && parsed.channel_meta.is_some() && selected_known_tab);
    if let Some(content) = streams_content {
        let mut seen = HashSet::new();
        collect_channel_tab_videos(content, &mut parsed.videos, &mut seen);
        sort_feed_videos(&mut parsed.videos);
    }
    parsed
}

fn parse_channel_videos_tab(channel_id: &str, json: &serde_json::Value) -> ParsedChannelTab {
    let mut parsed = ParsedChannelTab {
        channel_meta: parse_channel_meta_from_browse(channel_id, json),
        ..ParsedChannelTab::default()
    };
    let tabs = json
        .pointer("/contents/twoColumnBrowseResultsRenderer/tabs")
        .and_then(serde_json::Value::as_array);
    let Some(tabs) = tabs else {
        return parsed;
    };
    let mut picked: Option<&serde_json::Value> = None;
    let mut fallback: Option<&serde_json::Value> = None;
    for tab in tabs {
        let Some(tr) = tab
            .get("tabRenderer")
            .or_else(|| tab.pointer("/expandableTabRenderer/tabRenderer"))
        else {
            continue;
        };
        let url_path = tab_url_path(tr);
        let is_selected = tr
            .get("selected")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
        let content = tr.get("content").filter(|c| {
            c.get("richGridRenderer").is_some() || c.get("sectionListRenderer").is_some()
        });
        if let Some(c) = content {
            if is_selected
                && (url_path.ends_with("/videos")
                    || url_path.ends_with("/shorts")
                    || url_path.ends_with("/streams"))
            {
                picked = Some(c);
                break;
            }
            if url_path.ends_with("/videos") || url_path.ends_with("/shorts") {
                fallback = fallback.or(Some(c));
            } else if is_selected {
                fallback = fallback.or(Some(c));
            }
        }
    }
    if let Some(content) = picked.or(fallback) {
        let mut seen = HashSet::new();
        collect_channel_tab_videos(content, &mut parsed.videos, &mut seen);
        sort_feed_videos(&mut parsed.videos);
    }
    parsed
}

#[cfg(test)]
fn parse_iso8601_duration(raw: &str) -> u32 {
    let Some(rest) = raw.trim().strip_prefix("PT") else {
        return 0;
    };
    if rest.is_empty() {
        return 0;
    }
    let mut total: u64 = 0;
    let mut num: u64 = 0;
    let mut has_digit = false;
    let mut matched_unit = false;
    for ch in rest.chars() {
        if let Some(d) = ch.to_digit(10) {
            num = num.saturating_mul(10).saturating_add(d as u64);
            has_digit = true;
        } else if has_digit {
            match ch {
                'H' => total = total.saturating_add(num.saturating_mul(3600)),
                'M' => total = total.saturating_add(num.saturating_mul(60)),
                'S' => total = total.saturating_add(num),
                _ => return 0,
            }
            num = 0;
            has_digit = false;
            matched_unit = true;
        } else {
            return 0;
        }
    }
    if !matched_unit || has_digit {
        return 0;
    }
    total.min(u32::MAX as u64) as u32
}

fn home_cache_key(subs: &[Subscription]) -> String {
    let mut ids: Vec<&str> = subs.iter().map(|s| s.channel_id.as_str()).collect();
    ids.sort_unstable();
    ids.truncate(16);
    let mut hasher = DefaultHasher::new();
    ids.hash(&mut hasher);
    format!("yt:home:v4:vn:{:x}", hasher.finish())
}

fn backfill_channel_meta(videos: &mut [YtVideo], ch_id: &str, ch_name: &str, ch_avatar: &str, verified: bool) {
    for v in videos {
        if v.channel_id.is_empty() {
            v.channel_id = ch_id.to_owned();
        }
        if v.channel_name == "YouTube" || v.channel_name.is_empty() {
            v.channel_name = ch_name.to_owned();
        }
        if v.channel_avatar.is_empty() && !ch_avatar.is_empty() {
            v.channel_avatar = ch_avatar.to_owned();
        }
        if !v.channel_verified && verified {
            v.channel_verified = true;
        }
    }
}

fn sort_feed_videos(videos: &mut [YtVideo]) {
    videos.sort_by(|a, b| {
        b.is_live
            .cmp(&a.is_live)
            .then_with(|| {
                if a.is_live && b.is_live {
                    b.view_count.cmp(&a.view_count)
                } else {
                    std::cmp::Ordering::Equal
                }
            })
            .then_with(|| b.published_at.cmp(&a.published_at))
    });
}

fn merge_pair(existing: &mut YtVideo, incoming: YtVideo, prefer_incoming_ts: bool) {
    if incoming.is_live {
        existing.is_live = true;
    }
    if existing.duration == 0 && incoming.duration > 0 {
        existing.duration = incoming.duration;
    }
    if existing.view_count.is_none() && incoming.view_count.is_some() {
        existing.view_count = incoming.view_count;
    }
    if existing.channel_avatar.is_empty() && !incoming.channel_avatar.is_empty() {
        existing.channel_avatar = incoming.channel_avatar;
    }
    if existing.channel_id.is_empty() && !incoming.channel_id.is_empty() {
        existing.channel_id = incoming.channel_id;
    }
    if (existing.channel_name == "YouTube" || existing.channel_name.is_empty())
        && !incoming.channel_name.is_empty()
    {
        existing.channel_name = incoming.channel_name;
    }
    if !existing.channel_verified && incoming.channel_verified {
        existing.channel_verified = true;
    }
    if existing.published_text.is_empty() && !incoming.published_text.is_empty() {
        existing.published_text = incoming.published_text;
    }
    if existing.published_at.is_none() || (prefer_incoming_ts && incoming.published_at.is_some()) {
        existing.published_at = incoming.published_at;
    }
}

pub fn merge_videos_and_streams(videos: Vec<YtVideo>, streams: Vec<YtVideo>) -> Vec<YtVideo> {
    let mut combined: Vec<YtVideo> = Vec::with_capacity(videos.len() + streams.len());
    let mut index: HashMap<String, usize> = HashMap::new();
    for v in videos.into_iter().chain(streams.into_iter()) {
        if let Some(&idx) = index.get(&v.id) {
            merge_pair(&mut combined[idx], v, false);
        } else {
            index.insert(v.id.clone(), combined.len());
            combined.push(v);
        }
    }
    sort_feed_videos(&mut combined);
    combined
}

pub fn merge_subscription_items(
    rss_items: Vec<YtVideo>,
    live_items: Vec<YtVideo>,
    max_total: usize,
) -> Vec<YtVideo> {
    let mut combined: Vec<YtVideo> = Vec::with_capacity(rss_items.len() + live_items.len());
    let mut index: HashMap<String, usize> = HashMap::new();
    for v in rss_items {
        if let Some(&idx) = index.get(&v.id) {
            merge_pair(&mut combined[idx], v, false);
        } else {
            index.insert(v.id.clone(), combined.len());
            combined.push(v);
        }
    }
    for v in live_items {
        if let Some(&idx) = index.get(&v.id) {
            merge_pair(&mut combined[idx], v, false);
        } else {
            index.insert(v.id.clone(), combined.len());
            combined.push(v);
        }
    }

    sort_feed_videos(&mut combined);
    if combined.len() <= max_total {
        return combined;
    }

    // Balanced retention: guarantee at least 2 recent items per distinct channel before filling cap
    let mut out = Vec::with_capacity(max_total);
    let mut overflow = Vec::new();
    let mut channel_counts: HashMap<String, usize> = HashMap::new();
    for v in combined {
        if v.is_live {
            out.push(v);
            continue;
        }
        let count = channel_counts.entry(v.channel_id.clone()).or_insert(0);
        if *count < 2 && out.len() < max_total {
            *count += 1;
            out.push(v);
        } else {
            overflow.push(v);
        }
    }
    for v in overflow {
        if out.len() >= max_total {
            break;
        }
        out.push(v);
    }
    sort_feed_videos(&mut out);
    out.truncate(max_total);
    out
}

fn merge_home_videos(
    recommended: Vec<YtVideo>,
    popular: Vec<YtVideo>,
    excluded_ids: &HashSet<String>,
) -> Vec<YtVideo> {
    let mut rec_iter = recommended.into_iter().peekable();
    let mut pop_iter = popular.into_iter().peekable();
    let mut seen: HashSet<String> = HashSet::new();
    let mut channel_counts: HashMap<String, usize> = HashMap::new();
    let mut out = Vec::new();

    let try_push = |video: YtVideo,
                    out: &mut Vec<YtVideo>,
                    seen: &mut HashSet<String>,
                    channel_counts: &mut HashMap<String, usize>|
     -> bool {
        if out.len() >= 48 || excluded_ids.contains(&video.id) || seen.contains(&video.id) {
            return false;
        }
        if !video.channel_id.is_empty() {
            let count = channel_counts.entry(video.channel_id.clone()).or_insert(0);
            if *count >= 2 {
                return false;
            }
            *count += 1;
        }
        seen.insert(video.id.clone());
        out.push(video);
        true
    };

    while out.len() < 48 && (rec_iter.peek().is_some() || pop_iter.peek().is_some()) {
        let mut added_rec = 0;
        while added_rec < 2 && out.len() < 48 {
            let Some(v) = rec_iter.next() else {
                break;
            };
            if try_push(v, &mut out, &mut seen, &mut channel_counts) {
                added_rec += 1;
            }
        }
        let mut added_pop = 0;
        while added_pop < 1 && out.len() < 48 {
            let Some(v) = pop_iter.next() else {
                break;
            };
            if try_push(v, &mut out, &mut seen, &mut channel_counts) {
                added_pop += 1;
            }
        }
    }

    out
}

fn subs_cache_key(subs: &[Subscription]) -> String {
    let mut ids: Vec<&str> = subs.iter().map(|s| s.channel_id.as_str()).collect();
    ids.sort_unstable();
    let mut hasher = DefaultHasher::new();
    ids.hash(&mut hasher);
    format!("yt:subs:v3:{:x}", hasher.finish())
}

impl YouTube {
    pub fn new(client: RustyPipe) -> reqwest::Result<Self> {
        let http = Client::builder().timeout(Duration::from_secs(5)).build()?;
        Ok(Self {
            client,
            http,
            gate: Mutex::new(std::time::Instant::now()),
            avatar_cache: Arc::new(tokio::sync::RwLock::new(None)),
            avatar_cache_epoch: Arc::new(std::sync::atomic::AtomicU64::new(u64::MAX)),
            avatar_cache_version: Arc::new(std::sync::atomic::AtomicU64::new(0)),
            avatar_cache_persisted_version: Arc::new(std::sync::atomic::AtomicU64::new(0)),
            avatar_inflight: Arc::new(std::sync::Mutex::new(HashSet::new())),
            app_handle: Arc::new(std::sync::Mutex::new(None)),
        })
    }

    pub fn set_app_handle(&self, handle: tauri::AppHandle) {
        if let Ok(mut guard) = self.app_handle.lock() {
            *guard = Some(handle);
        }
    }

    pub async fn clear_avatar_cache(&self) {
        {
            let mut guard = self.avatar_cache.write().await;
            *guard = None;
            self.avatar_cache_epoch
                .store(u64::MAX, std::sync::atomic::Ordering::Release);
            let cur_ver = self
                .avatar_cache_version
                .load(std::sync::atomic::Ordering::Acquire);
            self.avatar_cache_persisted_version
                .store(cur_ver, std::sync::atomic::Ordering::Release);
        }
        if let Ok(mut inflight) = self.avatar_inflight.lock() {
            inflight.clear();
        }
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

    async fn fetch_next_recommendations(&self, seed_id: &str) -> Vec<YtVideo> {
        if !valid_video_id(seed_id) {
            return Vec::new();
        }
        let body = serde_json::json!({
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": "2.20260101.00.00",
                    "hl": "vi",
                    "gl": "VN"
                }
            },
            "videoId": seed_id
        });
        let resp = match self
            .http
            .post(NEXT_API_URL)
            .timeout(Duration::from_secs(8))
            .header("Content-Type", "application/json")
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
            .json(&body)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => return Vec::new(),
        };
        let Ok(json) = resp.json::<serde_json::Value>().await else {
            return Vec::new();
        };
        let Some(results) = json
            .pointer("/contents/twoColumnWatchNextResults/secondaryResults/secondaryResults/results")
            .and_then(serde_json::Value::as_array)
        else {
            return Vec::new();
        };
        let mut seen = HashSet::new();
        let mut videos = Vec::new();
        for item in results {
            if let Some(lockup) = item.get("lockupViewModel") {
                if let Some(v) = parse_lockup_video(lockup) {
                    if seen.insert(v.id.clone()) {
                        videos.push(v);
                    }
                }
            } else if let Some(cv) = item.get("compactVideoRenderer") {
                let Some(id) = cv
                    .get("videoId")
                    .and_then(serde_json::Value::as_str)
                    .filter(|s| valid_video_id(s))
                    .map(str::to_owned)
                else {
                    continue;
                };
                if !seen.insert(id.clone()) {
                    continue;
                }
                let title = cv
                    .pointer("/title/simpleText")
                    .or_else(|| cv.pointer("/title/runs/0/text"))
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_owned();
                if title.is_empty() {
                    continue;
                }
                let channel_name = cv
                    .pointer("/longBylineText/runs/0/text")
                    .or_else(|| cv.pointer("/shortBylineText/runs/0/text"))
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("YouTube")
                    .trim()
                    .to_owned();
                let channel_id = cv
                    .pointer("/longBylineText/runs/0/navigationEndpoint/browseEndpoint/browseId")
                    .and_then(serde_json::Value::as_str)
                    .filter(|c| valid_channel_id(c))
                    .unwrap_or("")
                    .to_owned();
                let channel_avatar = best_source_url(
                    cv.pointer("/channelThumbnail/thumbnails")
                        .and_then(serde_json::Value::as_array),
                );
                let thumbnail = {
                    let found = best_source_url(
                        cv.pointer("/thumbnail/thumbnails")
                            .and_then(serde_json::Value::as_array),
                    );
                    if found.is_empty() {
                        format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")
                    } else {
                        found
                    }
                };
                let duration = cv
                    .pointer("/lengthText/simpleText")
                    .and_then(serde_json::Value::as_str)
                    .map(parse_clock_duration)
                    .unwrap_or(0);
                let view_count = cv
                    .pointer("/viewCountText/simpleText")
                    .or_else(|| cv.pointer("/shortViewCountText/simpleText"))
                    .and_then(serde_json::Value::as_str)
                    .and_then(parse_short_views);
                let published_text = cv
                    .pointer("/publishedTimeText/simpleText")
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                let mut is_live = false;
                if let Some(badges) = cv.get("badges").and_then(serde_json::Value::as_array) {
                    for b in badges {
                        let style = b
                            .pointer("/metadataBadgeRenderer/style")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or("");
                        let label = b
                            .pointer("/metadataBadgeRenderer/label")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or("");
                        if is_live_badge_style(style) || is_live_badge_text(label) {
                            is_live = true;
                        }
                    }
                }
                if !is_live {
                    if let Some(overlays) = cv
                        .get("thumbnailOverlays")
                        .and_then(serde_json::Value::as_array)
                    {
                        for ov in overlays {
                            let style = ov
                                .pointer("/thumbnailOverlayTimeStatusRenderer/style")
                                .and_then(serde_json::Value::as_str)
                                .unwrap_or("");
                            if style.eq_ignore_ascii_case("LIVE") {
                                is_live = true;
                            }
                        }
                    }
                }
                videos.push(YtVideo {
                    id,
                    title,
                    channel_id,
                    channel_name,
                    channel_avatar,
                    channel_verified: false,
                    thumbnail,
                    duration,
                    view_count,
                    published_at: if is_live {
                        Some(current_unix_ts())
                    } else {
                        estimate_published_at(&published_text, current_unix_ts())
                    },
                    published_text,
                    is_live,
                });
            }
        }
        videos
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct CachedVideoOwner {
    #[serde(default)]
    channel_id: String,
    #[serde(default)]
    channel_name: String,
    #[serde(default)]
    channel_avatar: String,
}

const TV_AVATAR_MAP_KEY: &str = "yt:avatar_map";
const TV_AVATAR_MAP_LIMIT: usize = 300;

fn owner_lookup_key(v: &YtVideo) -> String {
    if valid_channel_id(&v.channel_id) {
        format!("c:{}", v.channel_id)
    } else {
        format!("v:{}", v.id)
    }
}

fn apply_cached_owners(
    videos: &mut [YtVideo],
    subs: &[Subscription],
    owner_map: &HashMap<String, CachedVideoOwner>,
) {
    let sub_by_id: HashMap<&str, &Subscription> = subs
        .iter()
        .filter(|s| valid_channel_id(&s.channel_id))
        .map(|s| (s.channel_id.as_str(), s))
        .collect();
    let mut name_counts: HashMap<String, usize> = HashMap::new();
    for s in subs {
        let key = s.name.trim().to_lowercase();
        if !key.is_empty() && key != "youtube" {
            *name_counts.entry(key).or_insert(0) += 1;
        }
    }
    let sub_by_name: HashMap<String, &Subscription> = subs
        .iter()
        .filter_map(|s| {
            let key = s.name.trim().to_lowercase();
            (name_counts.get(&key).copied() == Some(1)).then_some((key, s))
        })
        .collect();

    // Only allow owner_map name fallback when a display name maps uniquely to one channel_id.
    let mut owner_name_ids: HashMap<String, HashSet<String>> = HashMap::new();
    for o in owner_map.values() {
        let name_key = o.channel_name.trim().to_lowercase();
        if !name_key.is_empty() && name_key != "youtube" && valid_channel_id(&o.channel_id) {
            owner_name_ids
                .entry(name_key)
                .or_default()
                .insert(o.channel_id.clone());
        }
    }

    for v in videos {
        // Priority 1: exact canonical channel ID match in subscriptions or owner cache.
        let exact_sub = (!v.channel_id.is_empty() && valid_channel_id(&v.channel_id))
            .then(|| sub_by_id.get(v.channel_id.as_str()).copied())
            .flatten();
        let exact_owner = (!v.channel_id.is_empty() && valid_channel_id(&v.channel_id))
            .then(|| owner_map.get(&format!("c:{}", v.channel_id)))
            .flatten()
            .or_else(|| owner_map.get(&format!("v:{}", v.id)));

        if let Some(sub) = exact_sub {
            if (v.channel_name.is_empty() || v.channel_name == "YouTube") && !sub.name.is_empty() {
                v.channel_name = sub.name.clone();
            }
            if v.channel_avatar.is_empty() && safe_artwork(&sub.avatar) {
                v.channel_avatar = sub.avatar.clone();
            }
        }
        if let Some(o) = exact_owner {
            let compatible_id = v.channel_id.is_empty()
                || o.channel_id.is_empty()
                || v.channel_id == o.channel_id;
            if compatible_id {
                if v.channel_id.is_empty() && valid_channel_id(&o.channel_id) {
                    v.channel_id = o.channel_id.clone();
                }
                if (v.channel_name.is_empty() || v.channel_name == "YouTube")
                    && !o.channel_name.is_empty()
                    && o.channel_name != "YouTube"
                {
                    v.channel_name = o.channel_name.clone();
                }
                if v.channel_avatar.is_empty() && safe_artwork(&o.channel_avatar) {
                    v.channel_avatar = o.channel_avatar.clone();
                }
            }
        }

        // Priority 2: name-only fallback ONLY when no exact video/channel ID match resolved it.
        if v.channel_id.is_empty() {
            let name_key = v.channel_name.trim().to_lowercase();
            if !name_key.is_empty() && name_key != "youtube" {
                if let Some(sub) = sub_by_name.get(&name_key).copied() {
                    if valid_channel_id(&sub.channel_id) {
                        v.channel_id = sub.channel_id.clone();
                    }
                    if (v.channel_name.is_empty() || v.channel_name == "YouTube")
                        && !sub.name.is_empty()
                    {
                        v.channel_name = sub.name.clone();
                    }
                    if v.channel_avatar.is_empty() && safe_artwork(&sub.avatar) {
                        v.channel_avatar = sub.avatar.clone();
                    }
                } else if owner_name_ids
                    .get(&name_key)
                    .is_some_and(|ids| ids.len() == 1)
                {
                    if let Some(o) = owner_map.get(&format!("n:{name_key}")) {
                        if valid_channel_id(&o.channel_id) {
                            v.channel_id = o.channel_id.clone();
                        }
                        if (v.channel_name.is_empty() || v.channel_name == "YouTube")
                            && !o.channel_name.is_empty()
                            && o.channel_name != "YouTube"
                        {
                            v.channel_name = o.channel_name.clone();
                        }
                        if v.channel_avatar.is_empty() && safe_artwork(&o.channel_avatar) {
                            v.channel_avatar = o.channel_avatar.clone();
                        }
                    }
                }
            }
        }
    }
}

fn parse_next_video_owner(json: &serde_json::Value) -> Option<CachedVideoOwner> {
    fn find_owner<'a>(v: &'a serde_json::Value) -> Option<&'a serde_json::Value> {
        match v {
            serde_json::Value::Object(map) => {
                if let Some(o) = map.get("videoOwnerRenderer") {
                    return Some(o);
                }
                for child in map.values() {
                    if let Some(found) = find_owner(child) {
                        return Some(found);
                    }
                }
                None
            }
            serde_json::Value::Array(arr) => {
                for child in arr {
                    if let Some(found) = find_owner(child) {
                        return Some(found);
                    }
                }
                None
            }
            _ => None,
        }
    }
    let owner = find_owner(json)?;
    let channel_name = owner
        .pointer("/title/simpleText")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
        .or_else(|| {
            owner
                .pointer("/title/runs")
                .and_then(serde_json::Value::as_array)
                .map(|runs| {
                    runs.iter()
                        .filter_map(|r| r.get("text").and_then(serde_json::Value::as_str))
                        .collect::<String>()
                })
        })
        .unwrap_or_default()
        .trim()
        .to_owned();
    let channel_id = owner
        .pointer("/navigationEndpoint/browseEndpoint/browseId")
        .and_then(serde_json::Value::as_str)
        .filter(|id| valid_channel_id(id))
        .unwrap_or_default()
        .to_owned();
    let channel_avatar = owner
        .pointer("/thumbnail/thumbnails")
        .and_then(serde_json::Value::as_array)
        .and_then(|arr| {
            arr.iter()
                .filter_map(|t| {
                    let url = t.get("url").and_then(serde_json::Value::as_str)?;
                    let fixed = if url.starts_with("//") {
                        format!("https:{url}")
                    } else {
                        url.to_owned()
                    };
                    if fixed.len() > 2048 || !safe_artwork(&fixed) {
                        return None;
                    }
                    let w = t.get("width").and_then(serde_json::Value::as_u64).unwrap_or(0);
                    Some((w, fixed))
                })
                .max_by_key(|(w, _)| *w)
                .map(|(_, url)| url)
        })
        .unwrap_or_default();
    if channel_id.is_empty() && channel_avatar.is_empty() && channel_name.is_empty() {
        return None;
    }
    Some(CachedVideoOwner {
        channel_id,
        channel_name,
        channel_avatar,
    })
}

impl YouTube {
    async fn seed_avatar_cache(
        &self,
        store: &Store,
        expected_epoch: u64,
    ) -> (HashMap<String, CachedVideoOwner>, u64) {
        {
            let guard = self.avatar_cache.read().await;
            if let Some(m) = guard.as_ref() {
                if self
                    .avatar_cache_epoch
                    .load(std::sync::atomic::Ordering::Acquire)
                    == expected_epoch
                {
                    let ver = self
                        .avatar_cache_version
                        .load(std::sync::atomic::Ordering::Acquire);
                    return (m.clone(), ver);
                }
            }
        }
        let seeded: HashMap<String, CachedVideoOwner> = store
            .cache_get(TV_AVATAR_MAP_KEY)
            .ok()
            .flatten()
            .and_then(|(raw, _)| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        if yt_tv::current_session_epoch() != expected_epoch {
            return (HashMap::new(), 0);
        }
        let mut guard = self.avatar_cache.write().await;
        if let Some(existing) = guard.as_ref() {
            if self
                .avatar_cache_epoch
                .load(std::sync::atomic::Ordering::Acquire)
                == expected_epoch
            {
                let ver = self
                    .avatar_cache_version
                    .load(std::sync::atomic::Ordering::Acquire);
                return (existing.clone(), ver);
            }
        }
        if yt_tv::current_session_epoch() != expected_epoch {
            return (HashMap::new(), 0);
        }
        *guard = Some(seeded.clone());
        self.avatar_cache_epoch
            .store(expected_epoch, std::sync::atomic::Ordering::Release);
        let ver = self
            .avatar_cache_version
            .load(std::sync::atomic::Ordering::Acquire);
        self.avatar_cache_persisted_version
            .store(ver, std::sync::atomic::Ordering::Release);
        (seeded, ver)
    }

    fn persist_avatar_snapshot_if_dirty(
        &self,
        store: &Store,
        start_epoch: u64,
        owner_snapshot: &HashMap<String, CachedVideoOwner>,
        snapshot_ver: u64,
    ) {
        let persisted = self
            .avatar_cache_persisted_version
            .load(std::sync::atomic::Ordering::Acquire);
        if snapshot_ver > persisted && yt_tv::current_session_epoch() == start_epoch {
            if let Ok(raw) = serde_json::to_string(owner_snapshot) {
                if yt_tv::current_session_epoch() == start_epoch
                    && store.cache_put_raw(TV_AVATAR_MAP_KEY, &raw).is_ok()
                {
                    self.avatar_cache_persisted_version
                        .fetch_max(snapshot_ver, std::sync::atomic::Ordering::AcqRel);
                }
            }
        }
    }

    async fn enrich_tv_videos(&self, store: &Store, videos: &mut [YtVideo]) {
        if videos.is_empty() {
            return;
        }
        let start_epoch = yt_tv::current_session_epoch();
        let subs = store.list_subscriptions().unwrap_or_default();
        let (owner_snapshot, snapshot_ver) = self.seed_avatar_cache(store, start_epoch).await;
        if yt_tv::current_session_epoch() != start_epoch {
            return;
        }
        apply_cached_owners(videos, &subs, &owner_snapshot);
        self.persist_avatar_snapshot_if_dirty(store, start_epoch, &owner_snapshot, snapshot_ver);

        // Queue missing avatars in the background with global in-flight dedup so feeds never stall.
        let mut targets: Vec<(String, String)> = Vec::new();
        {
            let Ok(mut inflight) = self.avatar_inflight.lock() else {
                return;
            };
            for v in videos.iter() {
                let needs = v.channel_avatar.is_empty()
                    || v.channel_id.is_empty()
                    || v.channel_name == "YouTube"
                    || v.channel_name.is_empty();
                if !needs || !valid_video_id(&v.id) {
                    continue;
                }
                let key = owner_lookup_key(v);
                if inflight.len() < 48 && inflight.insert(key.clone()) {
                    targets.push((key, v.id.clone()));
                    if targets.len() >= 12 {
                        break;
                    }
                }
            }
        }
        if targets.is_empty() {
            return;
        }

        let http = self.http.clone();
        let cache = self.avatar_cache.clone();
        let cache_epoch = self.avatar_cache_epoch.clone();
        let cache_version = self.avatar_cache_version.clone();
        let inflight = self.avatar_inflight.clone();
        let app_handle = self.app_handle.clone();
        tokio::spawn(async move {
            let sem = Arc::new(Semaphore::new(4));
            let mut set = tokio::task::JoinSet::new();
            for (key, vid) in targets {
                let sem = sem.clone();
                let http = http.clone();
                set.spawn(async move {
                    let Ok(_permit) = sem.acquire_owned().await else {
                        return (key, vid, None);
                    };
                    let body = serde_json::json!({
                        "context": {
                            "client": {
                                "clientName": "WEB",
                                "clientVersion": "2.20260101.00.00",
                                "hl": "vi",
                                "gl": "VN"
                            }
                        },
                        "videoId": vid
                    });
                    let owner = match http
                        .post(NEXT_API_URL)
                        .timeout(Duration::from_secs(3))
                        .header("Content-Type", "application/json")
                        .header("Origin", "https://www.youtube.com")
                        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
                        .json(&body)
                        .send()
                        .await
                    {
                        Ok(r) if r.status().is_success() => r
                            .json::<serde_json::Value>()
                            .await
                            .ok()
                            .and_then(|j| parse_next_video_owner(&j)),
                        _ => None,
                    };
                    (key, vid, owner)
                });
            }

            let mut fetched = Vec::new();
            while let Some(res) = set.join_next().await {
                if let Ok((key, vid, owner)) = res {
                    if let Ok(mut guard) = inflight.lock() {
                        guard.remove(&key);
                    }
                    if let Some(o) = owner {
                        if !o.channel_avatar.is_empty() || !o.channel_id.is_empty() {
                            fetched.push((key, vid, o));
                        }
                    }
                }
            }
            if yt_tv::current_session_epoch() != start_epoch {
                return;
            }
            if !fetched.is_empty() {
                let mut patches = Vec::with_capacity(fetched.len());
                {
                    let mut guard = cache.write().await;
                    if yt_tv::current_session_epoch() != start_epoch {
                        return;
                    }
                    let map = guard.get_or_insert_with(HashMap::new);
                    for (key, vid, owner) in fetched {
                        patches.push(serde_json::json!({
                            "videoId": vid,
                            "channelId": owner.channel_id,
                            "channelName": owner.channel_name,
                            "channelAvatar": owner.channel_avatar,
                        }));
                        if valid_channel_id(&owner.channel_id) {
                            map.insert(format!("c:{}", owner.channel_id), owner.clone());
                        }
                        if !owner.channel_name.is_empty()
                            && owner.channel_name != "YouTube"
                            && valid_channel_id(&owner.channel_id)
                        {
                            let name_key = format!("n:{}", owner.channel_name.trim().to_lowercase());
                            let collides = map.get(&name_key).is_some_and(|existing| {
                                !existing.channel_id.is_empty()
                                    && existing.channel_id != owner.channel_id
                            });
                            if !collides {
                                map.insert(name_key, owner.clone());
                            } else {
                                map.remove(&name_key);
                            }
                        }
                        map.insert(key, owner.clone());
                        map.insert(format!("v:{vid}"), owner);
                    }
                    if map.len() > TV_AVATAR_MAP_LIMIT {
                        let excess = map.len() - TV_AVATAR_MAP_LIMIT;
                        let drop_keys: Vec<String> = map.keys().take(excess).cloned().collect();
                        for k in drop_keys {
                            map.remove(&k);
                        }
                    }
                    cache_epoch.store(start_epoch, std::sync::atomic::Ordering::Release);
                    cache_version.fetch_add(1, std::sync::atomic::Ordering::Release);
                }
                if yt_tv::current_session_epoch() != start_epoch {
                    return;
                }
                if let Ok(guard) = app_handle.lock() {
                    if let Some(ref handle) = *guard {
                        use tauri::Emitter;
                        let _ = handle.emit("dmusic-yt-avatars-updated", &patches);
                    }
                }
            }
        });
    }

    async fn apply_cached_owners_only(&self, store: &Store, videos: &mut [YtVideo]) {
        if videos.is_empty() {
            return;
        }
        let start_epoch = yt_tv::current_session_epoch();
        let subs = store.list_subscriptions().unwrap_or_default();
        let (owner_snapshot, snapshot_ver) = self.seed_avatar_cache(store, start_epoch).await;
        if yt_tv::current_session_epoch() != start_epoch {
            return;
        }
        apply_cached_owners(videos, &subs, &owner_snapshot);
        self.persist_avatar_snapshot_if_dirty(store, start_epoch, &owner_snapshot, snapshot_ver);
    }

    pub async fn home_feed(&self, store: &Store, refresh: bool) -> Result<YtFeedResult> {
        let tv_connected = yt_tv::is_connected(store);
        if tv_connected {
            let start_epoch = yt_tv::current_session_epoch();
            let scope = yt_tv::session_cache_scope(store);
            let tv_key = format!("yt:home:tv:v4:{scope}");
            let tv_cache = cached::<YtFeedResult>(store, &tv_key)?;
            if let Some((mut cached, true)) = tv_cache
                .as_ref()
                .filter(|(c, _)| !refresh && !c.videos.is_empty())
                .cloned()
            {
                self.apply_cached_owners_only(store, &mut cached.videos).await;
                cached.source = CacheSource::Cache;
                return Ok(cached);
            }
            match yt_tv::tv_home(&self.http, store, None).await {
                Ok(mut res) if !res.videos.is_empty() => {
                    if yt_tv::current_session_epoch() != start_epoch {
                        return Err(AppError::AuthRequired);
                    }
                    self.enrich_tv_videos(store, &mut res.videos).await;
                    if yt_tv::current_session_epoch() != start_epoch {
                        return Err(AppError::AuthRequired);
                    }
                    let _ = store.cache_put_raw(
                        &tv_key,
                        &serde_json::to_string(&res).map_err(|_| AppError::Storage)?,
                    );
                    return Ok(res);
                }
                Ok(_) => {}
                Err(err) => {
                    eprintln!("[youtube] TV home feed fallback: {err:?}");
                }
            }
            if yt_tv::current_session_epoch() != start_epoch {
                return Err(AppError::AuthRequired);
            }
            if let Some((mut stale, _)) = tv_cache.filter(|(c, _)| !c.videos.is_empty()) {
                stale.source = CacheSource::StaleCache;
                return Ok(stale);
            }
        }

        let subs = store.list_subscriptions()?;
        let key = home_cache_key(&subs);
        let cache = cached::<YtFeedResult>(store, &key)?;
        if let Some((mut cached, true)) = cache
            .as_ref()
            .filter(|(c, _)| !refresh && !c.videos.is_empty())
            .cloned()
        {
            self.apply_cached_owners_only(store, &mut cached.videos).await;
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        // Source A: Vietnam YouTube Trending.
        let mut popular: Vec<YtVideo> = Vec::new();
        if let Ok(trending_res) = self.trending(store, refresh).await {
            let mut seen_pop: HashSet<String> = HashSet::new();
            for v in trending_res.videos {
                if seen_pop.insert(v.id.clone()) {
                    popular.push(v);
                }
            }
        }

        // Source B: Personalized YouTube recommendations from /next seeded by subscribed channels,
        // plus active subscribed livestreams.
        let mut excluded_ids: HashSet<String> = HashSet::new();
        let mut recommended: Vec<YtVideo> = Vec::new();
        let mut subs_live: Vec<YtVideo> = Vec::new();
        if !subs.is_empty() {
            let mut seed_ids: Vec<String> = Vec::new();
            let mut seen_channels: HashSet<String> = HashSet::new();
            if let Ok(Some((subs_cached, _))) = cached::<YtFeedResult>(store, &subs_cache_key(&subs))
            {
                for v in subs_cached.videos {
                    if v.is_live {
                        if subs_live.len() < 3 {
                            subs_live.push(v.clone());
                        }
                    } else {
                        excluded_ids.insert(v.id.clone());
                    }
                    if seed_ids.len() < 5
                        && !v.channel_id.is_empty()
                        && seen_channels.insert(v.channel_id.clone())
                    {
                        seed_ids.push(v.id);
                    }
                }
            }
            if seed_ids.is_empty() {
                let mut rss_set = tokio::task::JoinSet::new();
                let step = (subs.len() / 4).max(1);
                for sub in subs.iter().step_by(step).take(4) {
                    let client = self.client.clone();
                    let ch_id = sub.channel_id.clone();
                    rss_set.spawn(async move {
                        let q = client.query().lang(Language::Vi).country(Country::Vn);
                        tokio::time::timeout(Duration::from_secs(6), q.channel_rss(&ch_id))
                            .await
                            .ok()
                            .and_then(|res| res.ok())
                    });
                }
                while let Some(joined) = rss_set.join_next().await {
                    if let Ok(Some(feed)) = joined {
                        let mut picked = false;
                        for v in feed.videos {
                            if valid_video_id(&v.id) {
                                excluded_ids.insert(v.id.clone());
                                if !picked && seed_ids.len() < 4 {
                                    seed_ids.push(v.id);
                                    picked = true;
                                }
                            }
                        }
                    }
                }
            }

            if !seed_ids.is_empty() {
                let mut rec_set = tokio::task::JoinSet::new();
                for seed_id in seed_ids {
                    let client = self.client.clone();
                    let http = self.http.clone();
                    rec_set.spawn(async move {
                        let tmp_yt = YouTube {
                            client: client.clone(),
                            http,
                            gate: Mutex::new(std::time::Instant::now()),
                            avatar_cache: Arc::new(tokio::sync::RwLock::new(None)),
                            avatar_cache_epoch: Arc::new(std::sync::atomic::AtomicU64::new(u64::MAX)),
                            avatar_cache_version: Arc::new(std::sync::atomic::AtomicU64::new(0)),
                            avatar_cache_persisted_version: Arc::new(std::sync::atomic::AtomicU64::new(0)),
                            avatar_inflight: Arc::new(std::sync::Mutex::new(HashSet::new())),
                            app_handle: Arc::new(std::sync::Mutex::new(None)),
                        };
                        let rich = tmp_yt.fetch_next_recommendations(&seed_id).await;
                        if !rich.is_empty() {
                            return rich;
                        }
                        let q = client.query().lang(Language::Vi).country(Country::Vn);
                        tokio::time::timeout(Duration::from_secs(8), q.video_details(&seed_id))
                            .await
                            .ok()
                            .and_then(|res| res.ok())
                            .map(|details| map_videos(details.recommended.items))
                            .unwrap_or_default()
                    });
                }
                let mut batches: Vec<Vec<YtVideo>> = Vec::new();
                while let Some(joined) = rec_set.join_next().await {
                    if let Ok(items) = joined {
                        if !items.is_empty() {
                            batches.push(items);
                        }
                    }
                }
                let max_len = batches.iter().map(Vec::len).max().unwrap_or(0);
                for i in 0..max_len {
                    for batch in &batches {
                        if let Some(v) = batch.get(i) {
                            recommended.push(v.clone());
                        }
                    }
                }
            }
            if !subs_live.is_empty() {
                let mut combined_rec = subs_live;
                combined_rec.extend(recommended);
                recommended = combined_rec;
            }
        }

        let mut videos = yt_services::spread_by_channel(
            merge_home_videos(recommended, popular.clone(), &excluded_ids),
            |v| {
                if !v.channel_id.is_empty() {
                    v.channel_id.as_str()
                } else {
                    v.channel_name.as_str()
                }
            },
        );
        // Backfill missing channel avatars from local subscriptions.
        let sub_avatars: HashMap<String, String> = subs
            .iter()
            .filter(|s| !s.avatar.is_empty() && safe_artwork(&s.avatar))
            .map(|s| (s.channel_id.clone(), s.avatar.clone()))
            .collect();
        for v in &mut videos {
            if v.channel_avatar.is_empty() && !v.channel_id.is_empty() {
                if let Some(av) = sub_avatars.get(&v.channel_id) {
                    v.channel_avatar = av.clone();
                }
            }
        }
        if videos.is_empty() {
            if let Some((mut cached, _)) = cache.filter(|(c, _)| !c.videos.is_empty()) {
                cached.source = CacheSource::StaleCache;
                return Ok(cached);
            }
            if !popular.is_empty() {
                let empty = HashSet::new();
                let fallback = merge_home_videos(Vec::new(), popular, &empty);
                let result = YtFeedResult {
                    videos: fallback,
                    channels: Vec::new(),
                    source: CacheSource::Live,
                    ..Default::default()
                };
                return Ok(result);
            }
            return Err(AppError::ProviderUnavailable);
        }

        let result = YtFeedResult {
            videos,
            channels: Vec::new(),
            source: CacheSource::Live,
            feed_origin: Some("fallback".to_owned()),
            ..Default::default()
        };
        store.cache_put_raw(
            &key,
            &serde_json::to_string(&result).map_err(|_| AppError::Storage)?,
        )?;
        Ok(result)
    }

    pub async fn trending(&self, store: &Store, refresh: bool) -> Result<YtFeedResult> {
        let key = "yt:trending:vn";
        let cache = cached::<YtFeedResult>(store, key)?;
        if let Some((mut cached, true)) = cache
            .as_ref()
            .filter(|(c, _)| !refresh && !c.videos.is_empty())
            .cloned()
        {
            self.apply_cached_owners_only(store, &mut cached.videos).await;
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
                    ..Default::default()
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
}

fn prioritize_live_candidates(
    mut subs: Vec<Subscription>,
    channel_latest_rss: &HashMap<String, i64>,
    limit: usize,
) -> Vec<Subscription> {
    subs.sort_by_key(|s| {
        let name_lower = s.name.to_lowercase();
        let stream_hint = name_lower.contains("live")
            || name_lower.contains("stream")
            || name_lower.contains("gam")
            || name_lower.contains("bô")
            || name_lower.contains("bo");
        let missing_rss = !channel_latest_rss.contains_key(&s.channel_id);
        let latest_ts = channel_latest_rss.get(&s.channel_id).copied().unwrap_or(0);
        (!missing_rss, !stream_hint, std::cmp::Reverse(latest_ts))
    });
    subs.truncate(limit);
    subs
}

fn should_cache_channel(live_failed: bool) -> bool {
    !live_failed
}

fn should_cache_subs_live(candidates_len: usize, live_ok: usize) -> bool {
    candidates_len == live_ok
}

fn require_resolved_live_tab(tab: ParsedChannelTab) -> Result<ParsedChannelTab> {
    if tab.live_tab_resolved {
        Ok(tab)
    } else {
        Err(AppError::ProviderUnavailable)
    }
}

async fn fetch_channel_browse_json_http(
    http: &Client,
    channel_id: &str,
    params: &str,
    timeout: Duration,
) -> Result<serde_json::Value> {
    let body = serde_json::json!({
        "context": {
            "client": {
                "clientName": "WEB",
                "clientVersion": "2.20260101.00.00",
                "hl": "vi",
                "gl": "VN"
            }
        },
        "browseId": channel_id,
        "params": params
    });
    let resp = http
        .post(BROWSE_API_URL)
        .timeout(timeout)
        .header("Content-Type", "application/json")
        .header("User-Agent", INNERTUBE_USER_AGENT)
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                AppError::Timeout
            } else {
                AppError::ProviderUnavailable
            }
        })?;
    if resp.status().as_u16() == 429 {
        return Err(AppError::RateLimited);
    }
    if !resp.status().is_success() {
        return Err(AppError::ProviderUnavailable);
    }
    resp.json::<serde_json::Value>()
        .await
        .map_err(|_| AppError::ProviderUnavailable)
}

async fn fetch_channel_live_tab_http(
    http: &Client,
    channel_id: &str,
    timeout: Duration,
) -> Result<ParsedChannelTab> {
    if !valid_channel_id(channel_id) {
        return Err(AppError::InvalidInput);
    }
    let json =
        fetch_channel_browse_json_http(http, channel_id, CHANNEL_STREAMS_PARAMS, timeout).await?;
    let parsed = parse_channel_browse_tab(channel_id, &json);
    if parsed.selected_is_featured {
        if let Some(dynamic_params) = parsed
            .streams_params
            .as_deref()
            .filter(|p| *p != CHANNEL_STREAMS_PARAMS)
        {
            let retry_json =
                fetch_channel_browse_json_http(http, channel_id, dynamic_params, timeout).await?;
            return require_resolved_live_tab(parse_channel_browse_tab(channel_id, &retry_json));
        }
    }
    require_resolved_live_tab(parsed)
}

impl YouTube {
    pub async fn subscriptions_feed(
        &self,
        store: &Store,
        refresh: bool,
        include_shorts: bool,
    ) -> Result<YtFeedResult> {
        if yt_tv::is_connected(store) {
            let start_epoch = yt_tv::current_session_epoch();
            let scope = yt_tv::session_cache_scope(store);
            let tv_key = format!("yt:subs:tv:v3:{scope}");
            let tv_cache = cached::<YtFeedResult>(store, &tv_key)?;
            if let Some((mut cached, true)) = tv_cache
                .as_ref()
                .filter(|(c, _)| !refresh && !c.videos.is_empty())
                .cloned()
            {
                self.apply_cached_owners_only(store, &mut cached.videos).await;
                cached.source = CacheSource::Cache;
                return Ok(cached);
            }
            match yt_tv::tv_subscriptions(&self.http, store, None, 4).await {
                Ok(mut res) if !res.videos.is_empty() => {
                    if yt_tv::current_session_epoch() != start_epoch {
                        return Err(AppError::AuthRequired);
                    }
                    self.enrich_tv_videos(store, &mut res.videos).await;
                    if yt_tv::current_session_epoch() != start_epoch {
                        return Err(AppError::AuthRequired);
                    }
                    let _ = store.cache_put_raw(
                        &tv_key,
                        &serde_json::to_string(&res).map_err(|_| AppError::Storage)?,
                    );
                    return Ok(res);
                }
                Ok(_) => {}
                Err(err) => {
                    eprintln!("[youtube] TV subscriptions feed fallback: {err:?}");
                }
            }
            if yt_tv::current_session_epoch() != start_epoch {
                return Err(AppError::AuthRequired);
            }
            if let Some((mut stale, _)) = tv_cache.filter(|(c, _)| !c.videos.is_empty()) {
                stale.source = CacheSource::StaleCache;
                return Ok(stale);
            }
        }

        let subs = store.list_subscriptions()?;
        if subs.is_empty() {
            return Ok(YtFeedResult::default());
        }
        let base_key = subs_cache_key(&subs);
        let key = if include_shorts {
            format!("{base_key}:shorts")
        } else {
            base_key
        };
        let cache = cached::<YtFeedResult>(store, &key)?;
        if let Some((mut cached, true)) = cache
            .as_ref()
            .filter(|(c, _)| !refresh && !c.videos.is_empty())
            .cloned()
        {
            self.apply_cached_owners_only(store, &mut cached.videos).await;
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        let sub_list: Vec<Subscription> = subs.into_iter().take(120).collect();
        let sub_map: HashMap<String, Subscription> = sub_list
            .iter()
            .map(|s| (s.channel_id.clone(), s.clone()))
            .collect();
        let rss_sem = Arc::new(Semaphore::new(12));
        let mut rss_set = tokio::task::JoinSet::new();

        for sub in &sub_list {
            let client = self.client.clone();
            let http = self.http.clone();
            let permit_sem = rss_sem.clone();
            let ch_id = sub.channel_id.clone();
            rss_set.spawn(async move {
                let Ok(_permit) = permit_sem.acquire_owned().await else {
                    return (ch_id, None, None, Vec::new());
                };
                // Scan VIDEOS_TAB via InnerTube for ALL subscribed channels (up to 120),
                // falling back to RSS only when a channel fails or returns empty.
                let videos_tab = fetch_channel_browse_json_http(
                    &http,
                    &ch_id,
                    yt_innertube::VIDEOS_TAB_PARAMS,
                    Duration::from_secs(6),
                )
                .await
                .ok()
                .map(|json| parse_channel_videos_tab(&ch_id, &json))
                .filter(|tab| !tab.videos.is_empty());

                let mut shorts = Vec::new();
                if include_shorts {
                    if let Ok(json) = fetch_channel_browse_json_http(
                        &http,
                        &ch_id,
                        yt_innertube::SHORTS_TAB_PARAMS,
                        Duration::from_secs(5),
                    )
                    .await
                    {
                        let parsed = parse_channel_videos_tab(&ch_id, &json);
                        let now_ts = current_unix_ts();
                        for mut v in parsed.videos.into_iter().take(4) {
                            if v.published_at.is_none() {
                                v.published_at = Some(now_ts - 7 * 86_400);
                            }
                            shorts.push(v);
                        }
                    }
                }

                if videos_tab.is_some() {
                    return (ch_id, videos_tab, None, shorts);
                }
                let q = client.query().lang(Language::Vi).country(Country::Vn);
                let rss = tokio::time::timeout(Duration::from_secs(8), q.channel_rss(&ch_id))
                    .await
                    .ok()
                    .and_then(|res| res.ok());
                (ch_id, None, rss, shorts)
            });
        }

        let mut rss_items = Vec::new();
        let mut channel_latest_rss: HashMap<String, i64> = HashMap::new();
        let mut had_success = false;
        let rss_deadline = tokio::time::Instant::now() + Duration::from_secs(25);
        loop {
            let joined = match tokio::time::timeout_at(rss_deadline, rss_set.join_next()).await {
                Ok(Some(res)) => res,
                Ok(None) => break,
                Err(_) => {
                    rss_set.abort_all();
                    break;
                }
            };
            let Ok((ch_id, videos_tab, rss_opt, mut shorts)) = joined else {
                continue;
            };
            if !shorts.is_empty() {
                had_success = true;
                let sub_meta = sub_map.get(&ch_id);
                let ch_name = sub_meta.map(|s| s.name.clone()).unwrap_or_default();
                let ch_avatar = sub_meta.map(|s| s.avatar.clone()).unwrap_or_default();
                backfill_channel_meta(&mut shorts, &ch_id, &ch_name, &ch_avatar, false);
                rss_items.extend(shorts);
            }
            if let Some(tab) = videos_tab {
                had_success = true;
                let sub_meta = sub_map.get(&ch_id);
                let meta_fallback = tab.channel_meta.as_ref();
                let ch_name = sub_meta
                    .map(|s| s.name.clone())
                    .filter(|n| !n.is_empty())
                    .or_else(|| meta_fallback.map(|m| m.name.clone()))
                    .unwrap_or_default();
                let ch_avatar = sub_meta
                    .map(|s| s.avatar.clone())
                    .filter(|a| !a.is_empty())
                    .or_else(|| meta_fallback.map(|m| m.avatar.clone()))
                    .unwrap_or_default();
                let verified = meta_fallback.is_some_and(|m| m.verified);
                let mut vids: Vec<YtVideo> = tab.videos.into_iter().take(12).collect();
                backfill_channel_meta(&mut vids, &ch_id, &ch_name, &ch_avatar, verified);
                for v in &vids {
                    if let Some(ts) = v.published_at {
                        channel_latest_rss
                            .entry(ch_id.clone())
                            .and_modify(|prev| {
                                if ts > *prev {
                                    *prev = ts;
                                }
                            })
                            .or_insert(ts);
                    }
                }
                rss_items.extend(vids);
                continue;
            }
            if let Some(feed) = rss_opt {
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
                    channel_latest_rss
                        .entry(feed.id.clone())
                        .and_modify(|prev| {
                            if ts > *prev {
                                *prev = ts;
                            }
                        })
                        .or_insert(ts);
                    let date_txt = format!(
                        "{:02}/{:02}/{}",
                        v.publish_date.day(),
                        u8::from(v.publish_date.month()),
                        v.publish_date.year()
                    );
                    rss_items.push(YtVideo {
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

        // Phase 2: Direct Innertube /browse live-tab enrichment so livestreams & stream VODs
        // (often excluded from RSS) appear cleanly even with rustypipe 0.11.4.
        let live_candidates = prioritize_live_candidates(sub_list, &channel_latest_rss, 120);
        let live_candidates_len = live_candidates.len();
        let live_sem = Arc::new(Semaphore::new(12));
        let mut live_set = tokio::task::JoinSet::new();
        for sub in live_candidates {
            let http = self.http.clone();
            let permit_sem = live_sem.clone();
            let ch_id = sub.channel_id;
            live_set.spawn(async move {
                let Ok(_permit) = permit_sem.acquire_owned().await else {
                    return (ch_id, Err(AppError::ProviderUnavailable));
                };
                let res = fetch_channel_live_tab_http(&http, &ch_id, Duration::from_secs(6)).await;
                (ch_id, res)
            });
        }

        let mut live_items = Vec::new();
        let mut live_ok = 0usize;
        let mut live_failures = 0usize;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
        while let Ok(Some(joined)) = tokio::time::timeout_at(deadline, live_set.join_next()).await {
            match joined {
                Ok((ch_id, Ok(tab))) => {
                    had_success = true;
                    live_ok += 1;
                    let sub_meta = sub_map.get(&ch_id);
                    let meta_fallback = tab.channel_meta.as_ref();
                    let ch_name = sub_meta
                        .map(|s| s.name.clone())
                        .filter(|n| !n.is_empty())
                        .or_else(|| meta_fallback.map(|m| m.name.clone()))
                        .unwrap_or_default();
                    let ch_avatar = sub_meta
                        .map(|s| s.avatar.clone())
                        .filter(|a| !a.is_empty())
                        .or_else(|| meta_fallback.map(|m| m.avatar.clone()))
                        .unwrap_or_default();
                    let verified = meta_fallback.is_some_and(|m| m.verified);
                    let mut vids: Vec<YtVideo> = tab.videos.into_iter().take(6).collect();
                    backfill_channel_meta(&mut vids, &ch_id, &ch_name, &ch_avatar, verified);
                    live_items.extend(vids);
                }
                Ok((ch_id, Err(err))) => {
                    live_failures += 1;
                    eprintln!("[youtube] subs live tab failed for {ch_id}: {err:?}");
                }
                Err(_) => {
                    live_failures += 1;
                }
            }
        }
        let live_aborted = live_candidates_len.saturating_sub(live_ok + live_failures);
        if live_aborted > 0 || live_failures > 0 {
            eprintln!(
                "[youtube] subs live enrichment incomplete: ok={live_ok}, failed={live_failures}, aborted={live_aborted}"
            );
        }
        live_set.abort_all();

        if !had_success && live_items.is_empty() {
            if let Some((mut cached, _)) = cache {
                cached.source = CacheSource::StaleCache;
                return Ok(cached);
            }
            return Err(AppError::ProviderUnavailable);
        }

        let merged = merge_subscription_items(rss_items, live_items, 160);

        let result = YtFeedResult {
            videos: merged,
            channels: Vec::new(),
            source: CacheSource::Live,
            feed_origin: Some("fallback".to_owned()),
            ..Default::default()
        };
        if !result.videos.is_empty()
            && should_cache_subs_live(live_candidates_len, live_ok)
        {
            store.cache_put_raw(
                &key,
                &serde_json::to_string(&result).map_err(|_| AppError::Storage)?,
            )?;
        }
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

        if let Ok(direct) = yt_innertube::search_web(&self.http, &text, kind).await {
            let has_items = match kind {
                YtSearchKind::Videos => !direct.videos.is_empty(),
                YtSearchKind::Channels => !direct.channels.is_empty(),
            };
            if has_items {
                store.cache_put_raw(
                    &key,
                    &serde_json::to_string(&direct).map_err(|_| AppError::Storage)?,
                )?;
                return Ok(direct);
            }
        }

        let q = self.client.query().lang(Language::Vi).country(Country::Vn);
        let fetched = match kind {
            YtSearchKind::Videos => self.request(q.search::<VideoItem, _>(&text)).await.map(|r| {
                YtFeedResult {
                    videos: map_videos(r.items.items),
                    channels: Vec::new(),
                    source: CacheSource::Live,
                    ..Default::default()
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
                        ..Default::default()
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

        let key = format!("yt:channel:v3:{channel_id}");
        let cache = cached::<YtChannelPage>(store, &key)?;
        if let Some((mut cached, true)) = cache.as_ref().filter(|_| !refresh).cloned() {
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        let direct_fut = yt_innertube::channel_web(&self.http, &channel_id);
        let live_fut =
            fetch_channel_live_tab_http(&self.http, &channel_id, Duration::from_secs(10));
        let (direct_res, live_res) = tokio::join!(direct_fut, live_fut);
        let live_failed = match &live_res {
            Ok(_) => false,
            Err(err) => {
                eprintln!("[youtube] channel live tab failed for {channel_id}: {err:?}");
                true
            }
        };
        let live_tab = live_res.ok();
        if let Ok(mut direct_page) = direct_res {
            if !direct_page.videos.is_empty() {
                let avatar = direct_page.channel.avatar.clone();
                let verified = direct_page.channel.verified;
                let mut live_videos = live_tab.as_ref().map(|t| t.videos.clone()).unwrap_or_default();
                backfill_channel_meta(
                    &mut live_videos,
                    &direct_page.channel.id,
                    &direct_page.channel.name,
                    &avatar,
                    verified,
                );
                direct_page.videos = merge_videos_and_streams(direct_page.videos, live_videos);
                direct_page.live_tab_complete = !live_failed;
                if should_cache_channel(live_failed) {
                    store.cache_put_raw(
                        &key,
                        &serde_json::to_string(&direct_page).map_err(|_| AppError::Storage)?,
                    )?;
                }
                return Ok(direct_page);
            }
        }

        let videos_res = tokio::time::timeout(
            Duration::from_secs(10),
            q.channel_videos(&channel_id),
        )
        .await;
        let videos_ch = videos_res.ok().and_then(|r| r.ok());

        let channel_opt = videos_ch
            .as_ref()
            .map(|meta_ch| YtChannel {
                id: meta_ch.id.clone(),
                name: meta_ch.name.clone(),
                handle: meta_ch.handle.clone(),
                avatar: best_thumb(&meta_ch.avatar),
                banner: best_thumb(&meta_ch.banner),
                subscriber_count: meta_ch.subscriber_count,
                video_count: meta_ch.video_count,
                description: meta_ch.description.clone(),
                verified: meta_ch.verification.verified(),
            })
            .or_else(|| live_tab.as_ref().and_then(|t| t.channel_meta.clone()));

        if let Some(channel) = channel_opt {
            let avatar = channel.avatar.clone();
            let verified = channel.verified;
            let mut reg_videos = videos_ch
                .map(|c| map_videos(c.content.items))
                .unwrap_or_default();
            let mut live_videos = live_tab.map(|t| t.videos).unwrap_or_default();
            backfill_channel_meta(&mut reg_videos, &channel.id, &channel.name, &avatar, verified);
            backfill_channel_meta(&mut live_videos, &channel.id, &channel.name, &avatar, verified);

            let page = YtChannelPage {
                channel,
                videos: merge_videos_and_streams(reg_videos, live_videos),
                source: CacheSource::Live,
                live_tab_complete: !live_failed,
            };
            if should_cache_channel(live_failed) {
                store.cache_put_raw(
                    &key,
                    &serde_json::to_string(&page).map_err(|_| AppError::Storage)?,
                )?;
            }
            Ok(page)
        } else {
            if let Some((mut cached, _)) = cache {
                cached.source = CacheSource::StaleCache;
                return Ok(cached);
            }
            Err(AppError::ProviderUnavailable)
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

        let direct_watch = yt_innertube::watch_web(&self.http, vid).await;
        if let Ok(mut detail) = direct_watch {
            let needs_rp = detail.channel_avatar.is_empty()
                || detail.channel_subscribers.is_none()
                || detail.like_count.is_none()
                || detail.description.is_empty()
                || detail.recommended.is_empty();
            if needs_rp {
                let q = self.client.query().lang(Language::Vi).country(Country::Vn);
                if let Ok(rp) = self.request(q.video_details(vid)).await {
                    if detail.channel_avatar.is_empty() {
                        detail.channel_avatar = best_thumb(&rp.channel.avatar);
                    }
                    if detail.channel_subscribers.is_none() {
                        detail.channel_subscribers = rp.channel.subscriber_count;
                    }
                    if detail.like_count.is_none() {
                        detail.like_count = rp.like_count;
                    }
                    if detail.description.is_empty() {
                        detail.description = rp.description.to_plaintext();
                    }
                    if detail.recommended.is_empty() {
                        detail.recommended = map_videos(rp.recommended.items.clone())
                            .into_iter()
                            .take(18)
                            .collect();
                    }
                }
            }
            store.cache_put_raw(
                &key,
                &serde_json::to_string(&detail).map_err(|_| AppError::Storage)?,
            )?;
            return Ok(detail);
        }

        let q = self.client.query().lang(Language::Vi).country(Country::Vn);
        let rp_watch = self.request(q.video_details(vid)).await;
        match rp_watch {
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
                    recommended: {
                        let mut recs: Vec<YtVideo> = map_videos(details.recommended.items)
                            .into_iter()
                            .take(18)
                            .collect();
                        let missing_meta = recs
                            .iter()
                            .filter(|v| v.channel_avatar.is_empty() || v.channel_name == "YouTube")
                            .count();
                        if recs.is_empty() || missing_meta * 2 >= recs.len() {
                            let rich = self.fetch_next_recommendations(vid).await;
                            if !rich.is_empty() {
                                recs = rich.into_iter().take(18).collect();
                            }
                        }
                        recs
                    },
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

    pub fn http_client(&self) -> &Client {
        &self.http
    }

    pub async fn feed_continue(
        &self,
        store: &Store,
        kind: &str,
        token: &str,
    ) -> Result<YtFeedResult> {
        let tok = token.trim();
        if tok.is_empty() || tok.len() > 2048 {
            return Err(AppError::InvalidInput);
        }
        let mut res = match kind {
            "home" => yt_tv::tv_home(&self.http, store, Some(tok)).await,
            "subscriptions" => yt_tv::tv_subscriptions(&self.http, store, Some(tok), 1).await,
            "history" => yt_tv::tv_history(&self.http, store, Some(tok)).await,
            "music" => yt_tv::tv_music(&self.http, store, Some(tok)).await,
            _ => return Err(AppError::InvalidInput),
        }?;
        self.enrich_tv_videos(store, &mut res.videos).await;
        Ok(res)
    }

    pub async fn history_feed(&self, store: &Store, refresh: bool) -> Result<YtFeedResult> {
        if yt_tv::is_connected(store) {
            let start_epoch = yt_tv::current_session_epoch();
            let scope = yt_tv::session_cache_scope(store);
            let tv_key = format!("yt:history:tv:v4:{scope}");
            let tv_cache = cached::<YtFeedResult>(store, &tv_key)?;
            if let Some((mut cached, true)) = tv_cache
                .as_ref()
                .filter(|_| !refresh)
                .cloned()
            {
                self.apply_cached_owners_only(store, &mut cached.videos).await;
                cached.source = CacheSource::Cache;
                return Ok(cached);
            }
            match yt_tv::tv_history(&self.http, store, None).await {
                Ok(mut res) => {
                    if yt_tv::current_session_epoch() != start_epoch {
                        return Err(AppError::AuthRequired);
                    }
                    if !res.videos.is_empty() {
                        self.enrich_tv_videos(store, &mut res.videos).await;
                    }
                    if yt_tv::current_session_epoch() != start_epoch {
                        return Err(AppError::AuthRequired);
                    }
                    // Always replace cache even when empty so deleted cloud history cannot resurrect!
                    let _ = store.cache_put_raw(
                        &tv_key,
                        &serde_json::to_string(&res).map_err(|_| AppError::Storage)?,
                    );
                    return Ok(res);
                }
                Err(err) => {
                    if yt_tv::current_session_epoch() != start_epoch {
                        return Err(AppError::AuthRequired);
                    }
                    eprintln!("[youtube] TV history error: {err:?}");
                    if matches!(err, AppError::AuthRequired) {
                        return Err(err);
                    }
                    if let Some((mut stale, _)) = tv_cache {
                        stale.source = CacheSource::StaleCache;
                        return Ok(stale);
                    }
                    return Err(err);
                }
            }
        }
        let local = store.list_yt_watch_history(100)?;
        Ok(YtFeedResult {
            videos: local.into_iter().map(|item| item.video).collect(),
            channels: Vec::new(),
            source: CacheSource::Live,
            continuation: None,
            feed_origin: Some("local".to_owned()),
        })
    }

    pub async fn category_feed(
        &self,
        store: &Store,
        category: &str,
        refresh: bool,
    ) -> Result<YtFeedResult> {
        let cat = category.trim().to_lowercase();
        if cat.is_empty() || cat == "all" {
            return self.home_feed(store, refresh).await;
        }
        let tv_connected = yt_tv::is_connected(store);
        let start_epoch = yt_tv::current_session_epoch();
        let scope = if tv_connected {
            yt_tv::session_cache_scope(store)
        } else {
            "web".to_owned()
        };
        let key = format!("yt:cat:v3:{cat}:{scope}");
        let cache = cached::<YtFeedResult>(store, &key)?;
        if let Some((mut cached, true)) = cache
            .as_ref()
            .filter(|(c, _)| !refresh && !c.videos.is_empty())
            .cloned()
        {
            self.apply_cached_owners_only(store, &mut cached.videos).await;
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }

        let res: Result<YtFeedResult> = match cat.as_str() {
            "recent" => {
                let mut combined = self.home_feed(store, refresh).await?.videos;
                let mut seen: HashSet<String> = combined.iter().map(|v| v.id.clone()).collect();
                if let Ok(subs) = self.subscriptions_feed(store, false, false).await {
                    for v in subs.videos {
                        if seen.insert(v.id.clone()) {
                            combined.push(v);
                        }
                    }
                }
                sort_feed_videos(&mut combined);
                Ok(YtFeedResult {
                    videos: combined,
                    channels: Vec::new(),
                    source: CacheSource::Live,
                    continuation: None,
                    feed_origin: Some("category_recent".to_owned()),
                })
            }
            "live" => {
                let mut live_items = Vec::new();
                let mut seen = HashSet::new();
                if let Ok(home) = self.home_feed(store, false).await {
                    for v in home.videos {
                        if v.is_live && seen.insert(v.id.clone()) {
                            live_items.push(v);
                        }
                    }
                }
                if let Ok(subs) = self.subscriptions_feed(store, false, false).await {
                    for v in subs.videos {
                        if v.is_live && seen.insert(v.id.clone()) {
                            live_items.push(v);
                        }
                    }
                }
                if live_items.len() < 12 {
                    if let Ok(found) = self
                        .search(
                            store,
                            "trực tiếp livestream Việt Nam".to_owned(),
                            YtSearchKind::Videos,
                            refresh,
                        )
                        .await
                    {
                        for v in found.videos {
                            if v.is_live && seen.insert(v.id.clone()) {
                                live_items.push(v);
                            }
                        }
                    }
                }
                Ok(YtFeedResult {
                    videos: live_items,
                    channels: Vec::new(),
                    source: CacheSource::Live,
                    continuation: None,
                    feed_origin: Some("category_live".to_owned()),
                })
            }
            "music" => {
                if tv_connected {
                    self.music_feed(store, refresh).await
                } else {
                    self.search(
                        store,
                        "nhạc Việt mới nhất MV".to_owned(),
                        YtSearchKind::Videos,
                        refresh,
                    )
                    .await
                }
            }
            "gaming" => {
                if tv_connected {
                    if let Ok(mut r) =
                        yt_tv::tv_topic_feed(&self.http, store, "FEtopics_gaming", None).await
                    {
                        if !r.videos.is_empty() {
                            self.enrich_tv_videos(store, &mut r.videos).await;
                            Ok(r)
                        } else {
                            self.search(store, "gaming Việt Nam mới nhất".to_owned(), YtSearchKind::Videos, refresh).await
                        }
                    } else {
                        self.search(store, "gaming Việt Nam mới nhất".to_owned(), YtSearchKind::Videos, refresh).await
                    }
                } else {
                    self.search(store, "gaming Việt Nam mới nhất".to_owned(), YtSearchKind::Videos, refresh).await
                }
            }
            "news" => {
                if tv_connected {
                    if let Ok(mut r) =
                        yt_tv::tv_topic_feed(&self.http, store, "FEtopics_news", None).await
                    {
                        if !r.videos.is_empty() {
                            self.enrich_tv_videos(store, &mut r.videos).await;
                            Ok(r)
                        } else {
                            self.search(store, "tin tức thời sự Việt Nam hôm nay".to_owned(), YtSearchKind::Videos, refresh).await
                        }
                    } else {
                        self.search(store, "tin tức thời sự Việt Nam hôm nay".to_owned(), YtSearchKind::Videos, refresh).await
                    }
                } else {
                    self.search(store, "tin tức thời sự Việt Nam hôm nay".to_owned(), YtSearchKind::Videos, refresh).await
                }
            }
            "sports" => {
                if tv_connected {
                    if let Ok(mut r) =
                        yt_tv::tv_topic_feed(&self.http, store, "FEtopics_sports", None).await
                    {
                        if !r.videos.is_empty() {
                            self.enrich_tv_videos(store, &mut r.videos).await;
                            Ok(r)
                        } else {
                            self.search(store, "thể thao bóng đá highlight".to_owned(), YtSearchKind::Videos, refresh).await
                        }
                    } else {
                        self.search(store, "thể thao bóng đá highlight".to_owned(), YtSearchKind::Videos, refresh).await
                    }
                } else {
                    self.search(store, "thể thao bóng đá highlight".to_owned(), YtSearchKind::Videos, refresh).await
                }
            }
            "learning" => {
                self.search(
                    store,
                    "kiến thức học tập công nghệ khoa học".to_owned(),
                    YtSearchKind::Videos,
                    refresh,
                )
                .await
            }
            _ => self.home_feed(store, refresh).await,
        };

        match res {
            Ok(data) if !data.videos.is_empty() => {
                if tv_connected && yt_tv::current_session_epoch() != start_epoch {
                    return Err(AppError::AuthRequired);
                }
                let _ = store.cache_put_raw(
                    &key,
                    &serde_json::to_string(&data).map_err(|_| AppError::Storage)?,
                );
                Ok(data)
            }
            Ok(data) => Ok(data),
            Err(err) => {
                if tv_connected && yt_tv::current_session_epoch() != start_epoch {
                    return Err(AppError::AuthRequired);
                }
                if let Some((mut stale, _)) = cache.filter(|(c, _)| !c.videos.is_empty()) {
                    stale.source = CacheSource::StaleCache;
                    return Ok(stale);
                }
                Err(err)
            }
        }
    }

    pub async fn music_feed(&self, store: &Store, refresh: bool) -> Result<YtFeedResult> {
        let start_epoch = yt_tv::current_session_epoch();
        let scope = yt_tv::session_cache_scope(store);
        let key = format!("yt:music:tv:v4:{scope}");
        let cache = cached::<YtFeedResult>(store, &key)?;
        if let Some((mut cached, true)) = cache
            .as_ref()
            .filter(|(c, _)| !refresh && !c.videos.is_empty())
            .cloned()
        {
            self.apply_cached_owners_only(store, &mut cached.videos).await;
            cached.source = CacheSource::Cache;
            return Ok(cached);
        }
        match yt_tv::tv_music(&self.http, store, None).await {
            Ok(mut res) if !res.videos.is_empty() => {
                if yt_tv::current_session_epoch() != start_epoch {
                    return Err(AppError::AuthRequired);
                }
                self.enrich_tv_videos(store, &mut res.videos).await;
                if yt_tv::current_session_epoch() != start_epoch {
                    return Err(AppError::AuthRequired);
                }
                let _ = store.cache_put_raw(
                    &key,
                    &serde_json::to_string(&res).map_err(|_| AppError::Storage)?,
                );
                Ok(res)
            }
            Ok(res) => Ok(res),
            Err(err) => {
                if yt_tv::current_session_epoch() != start_epoch {
                    return Err(AppError::AuthRequired);
                }
                if let Some((mut stale, _)) = cache.filter(|(c, _)| !c.videos.is_empty()) {
                    stale.source = CacheSource::StaleCache;
                    return Ok(stale);
                }
                Err(err)
            }
        }
    }

    pub async fn comments(
        &self,
        vid: &str,
        continuation: Option<String>,
        sort: Option<String>,
    ) -> Result<YtCommentPage> {
        let sort_mode = match sort.as_deref() {
            Some("newest") => "newest",
            _ => "top",
        };
        yt_innertube::comments_web(&self.http, vid, continuation.as_deref(), sort_mode).await
    }

    pub async fn sponsor_segments(&self, vid: &str) -> Vec<SponsorSegment> {
        yt_services::fetch_sponsor_segments(&self.http, vid).await
    }

    pub async fn sponsor_viewed(&self, uuid: &str) {
        yt_services::report_sponsor_viewed(&self.http, uuid).await;
    }

    pub async fn dearrow_batch(&self, ids: Vec<String>) -> HashMap<String, DeArrowBranding> {
        yt_services::fetch_dearrow_batch(&self.http, &ids).await
    }

    pub async fn ryd_votes(&self, vid: &str) -> Option<RydVotes> {
        yt_services::fetch_ryd_votes(&self.http, vid).await
    }

    pub async fn live_chat(
        &self,
        vid: &str,
        continuation: Option<String>,
        mode: Option<String>,
    ) -> Result<YtLiveChatResponse> {
        if !valid_video_id(vid) {
            return Err(AppError::InvalidInput);
        }
        let requested_mode = match mode.as_deref() {
            Some("live") => "live",
            _ => "top",
        };
        let mut is_replay = false;

        let had_explicit_continuation = continuation
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());

        let active_cont = if let Some(c) = continuation.filter(|s| !s.trim().is_empty()) {
            c
        } else {
            let next_body = serde_json::json!({
                "context": {
                    "client": {
                        "clientName": "WEB",
                        "clientVersion": "2.20260101.00.00",
                        "hl": "vi",
                        "gl": "VN"
                    }
                },
                "videoId": vid
            });
            let Ok(resp) = self
                .http
                .post(NEXT_API_URL)
                .timeout(Duration::from_secs(8))
                .header("Content-Type", "application/json")
                .header(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                )
                .json(&next_body)
                .send()
                .await
            else {
                return Err(AppError::ProviderUnavailable);
            };
            if !resp.status().is_success() {
                return Err(AppError::ProviderUnavailable);
            }
            let Ok(next_json) = resp.json::<serde_json::Value>().await else {
                return Err(AppError::ProviderUnavailable);
            };
            let Some(lc_renderer) = next_json
                .pointer("/contents/twoColumnWatchNextResults/conversationBar/liveChatRenderer")
            else {
                return Ok(YtLiveChatResponse {
                    available: false,
                    is_replay: false,
                    mode: requested_mode.into(),
                    continuation: None,
                    top_continuation: None,
                    live_continuation: None,
                    poll_ms: 4000,
                    messages: Vec::new(),
                });
            };
            is_replay = lc_renderer
                .get("isReplay")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            // CRITICAL: Read ONLY the real bootstrap continuation in lc.continuations (e.g. ~192+ chars).
            // Never read lc.header.sortFilterSubMenuRenderer from /next because /next embeds 24-char stub tokens that return HTTP 400!
            let default_cont = lc_renderer
                .get("continuations")
                .and_then(serde_json::Value::as_array)
                .and_then(|arr| arr.iter().find_map(extract_continuation_token));
            let Some(tok) = default_cont else {
                return Ok(YtLiveChatResponse {
                    available: false,
                    is_replay,
                    mode: requested_mode.into(),
                    continuation: None,
                    top_continuation: None,
                    live_continuation: None,
                    poll_ms: 3000,
                    messages: Vec::new(),
                });
            };
            tok
        };

        let endpoint = if is_replay {
            LIVE_CHAT_REPLAY_API_URL
        } else {
            LIVE_CHAT_API_URL
        };
        let fetch_chat_page = |tok: &str| {
            let body = serde_json::json!({
                "context": {
                    "client": {
                        "clientName": "WEB",
                        "clientVersion": "2.20260101.00.00",
                        "hl": "vi",
                        "gl": "VN"
                    }
                },
                "continuation": tok
            });
            let http = self.http.clone();
            async move {
                let Ok(chat_resp) = http
                    .post(endpoint)
                    .timeout(Duration::from_secs(8))
                    .header("Content-Type", "application/json")
                    .header(
                        "User-Agent",
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                    )
                    .json(&body)
                    .send()
                    .await
                else {
                    return Err(AppError::ProviderUnavailable);
                };
                if !chat_resp.status().is_success() {
                    return Err(AppError::ProviderUnavailable);
                }
                chat_resp
                    .json::<serde_json::Value>()
                    .await
                    .map_err(|_| AppError::ProviderUnavailable)
            }
        };

        let chat_json = fetch_chat_page(&active_cont).await?;
        let (mut messages, mut next_continuation, mut poll_ms, mut top_cont, mut live_cont) =
            parse_live_chat_payload(&chat_json);

        // Real mode tokens (>= 48 chars) come from get_live_chat's header; when initializing in "live" mode,
        // immediately follow the real live_cont token so "Tất cả" returns authentic uncurated messages right away.
        if !had_explicit_continuation && requested_mode == "live" {
            if let Some(ref live_tok) = live_cont {
                if live_tok != &active_cont {
                    if let Ok(live_json) = fetch_chat_page(live_tok).await {
                        let (m2, nc2, pm2, tc2, lc2) = parse_live_chat_payload(&live_json);
                        messages = m2;
                        next_continuation = nc2;
                        poll_ms = pm2;
                        if tc2.is_some() {
                            top_cont = tc2;
                        }
                        if lc2.is_some() {
                            live_cont = lc2;
                        }
                    }
                }
            }
        }

        Ok(YtLiveChatResponse {
            available: true,
            is_replay,
            mode: requested_mode.into(),
            continuation: next_continuation,
            top_continuation: top_cont,
            live_continuation: live_cont,
            poll_ms,
            messages,
        })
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

    fn test_video(id: &str, channel_id: &str) -> YtVideo {
        YtVideo {
            id: id.to_owned(),
            title: id.to_owned(),
            channel_id: channel_id.to_owned(),
            channel_name: channel_id.to_owned(),
            channel_avatar: String::new(),
            channel_verified: false,
            thumbnail: String::new(),
            duration: 180,
            view_count: Some(1000),
            published_at: None,
            published_text: String::new(),
            is_live: false,
        }
    }

    #[test]
    fn parses_iso8601_durations() {
        assert_eq!(parse_iso8601_duration("PT1H2M3S"), 3723);
        assert_eq!(parse_iso8601_duration("PT4M15S"), 255);
        assert_eq!(parse_iso8601_duration("PT59S"), 59);
        assert_eq!(parse_iso8601_duration("PT10M"), 600);
        assert_eq!(parse_iso8601_duration(""), 0);
        assert_eq!(parse_iso8601_duration("invalid"), 0);
    }

    #[test]
    fn merges_home_feed_without_subscription_duplicates() {
        let recommended = vec![
            test_video("subvid00001", "UCsub"),
            test_video("rec00000001", "UCa"),
            test_video("rec00000002", "UCa"),
            test_video("rec00000003", "UCa"), // capped out (>2 for UCa)
            test_video("rec00000004", "UCb"),
        ];
        let popular = vec![
            test_video("rec00000002", "UCa"), // duplicate
            test_video("pop00000001", "UCp"),
            test_video("subvid00002", "UCsub2"), // excluded
            test_video("pop00000002", "UCq"),
        ];
        let excluded: HashSet<String> = ["subvid00001", "subvid00002"]
            .into_iter()
            .map(str::to_owned)
            .collect();

        let merged = merge_home_videos(recommended, popular, &excluded);
        let ids: Vec<&str> = merged.iter().map(|v| v.id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["rec00000001", "rec00000002", "pop00000001", "rec00000004", "pop00000002"]
        );
    }

    #[test]
    fn parses_clock_durations_and_short_views() {
        assert_eq!(parse_clock_duration("1:04:53"), 3893);
        assert_eq!(parse_clock_duration("49:58"), 2998);
        assert_eq!(parse_clock_duration("0:45"), 45);
        assert_eq!(parse_clock_duration(""), 0);
        assert_eq!(parse_clock_duration("LIVE"), 0);

        assert_eq!(parse_short_views("1,6\u{a0}Tr"), Some(1_600_000));
        assert_eq!(parse_short_views("87\u{a0}N"), Some(87_000));
        assert_eq!(parse_short_views("2.3M views"), Some(2_300_000));
        assert_eq!(parse_short_views("500K"), Some(500_000));
        assert_eq!(parse_short_views("1 ngày trước"), None);
    }

    #[test]
    fn parses_next_lockup_view_model_with_avatar_and_channel() {
        let obj = serde_json::json!({
            "contentId": "yWbtYiYU0og",
            "contentType": "LOCKUP_CONTENT_TYPE_VIDEO",
            "contentImage": {
                "thumbnailViewModel": {
                    "image": {
                        "sources": [
                            { "url": "https://i.ytimg.com/vi/yWbtYiYU0og/hqdefault.jpg" }
                        ]
                    },
                    "overlays": [{
                        "thumbnailBottomOverlayViewModel": {
                            "badges": [{
                                "thumbnailBadgeViewModel": {
                                    "text": "1:04:53",
                                    "badgeStyle": "THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT"
                                }
                            }]
                        }
                    }]
                }
            },
            "metadata": {
                "lockupMetadataViewModel": {
                    "title": { "content": "Người Cuối Cùng Rời Khỏi Hồ Bơi" },
                    "image": {
                        "decoratedAvatarViewModel": {
                            "avatar": {
                                "avatarViewModel": {
                                    "image": {
                                        "sources": [
                                            { "url": "https://yt3.ggpht.com/abc=s68" }
                                        ]
                                    }
                                }
                            },
                            "rendererContext": {
                                "commandContext": {
                                    "onTap": {
                                        "innertubeCommand": {
                                            "browseEndpoint": { "browseId": "UConnM5zwOP9vG_LPTYbRsAg" }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    "metadata": {
                        "contentMetadataViewModel": {
                            "metadataRows": [
                                { "metadataParts": [{ "text": { "content": "Lâm Vlog" } }] },
                                { "metadataParts": [
                                    { "text": { "content": "1,6\u{a0}Tr" } },
                                    { "text": { "content": "1 ngày trước" } }
                                ]}
                            ]
                        }
                    }
                }
            }
        });
        let v = parse_lockup_video(&obj).expect("should parse lockup video");
        assert_eq!(v.id, "yWbtYiYU0og");
        assert_eq!(v.channel_id, "UConnM5zwOP9vG_LPTYbRsAg");
        assert_eq!(v.channel_name, "Lâm Vlog");
        assert_eq!(v.channel_avatar, "https://yt3.ggpht.com/abc=s68");
        assert_eq!(v.duration, 3893);
        assert_eq!(v.view_count, Some(1_600_000));
        assert_eq!(v.published_text, "1 ngày trước");
    }

    #[test]
    fn estimates_vietnamese_and_english_relative_dates() {
        let now = 1_700_000_000i64;
        assert_eq!(
            estimate_published_at("Phát trực tiếp 2 ngày trước", now),
            Some(now - 2 * 86_400)
        );
        assert_eq!(
            estimate_published_at("5 giờ trước", now),
            Some(now - 5 * 3_600)
        );
        assert_eq!(
            estimate_published_at("Streamed 3 weeks ago", now),
            Some(now - 21 * 86_400)
        );
        assert_eq!(estimate_published_at("", now), None);
    }

    #[test]
    fn merges_channel_videos_and_livestreams_with_live_first() {
        let mut vid1 = test_video("vid00000001", "UCbo");
        vid1.published_at = Some(200);
        let mut stream_old = test_video("live0000001", "UCbo");
        stream_old.published_at = Some(150);
        let mut stream_now = test_video("live0000002", "UCbo");
        stream_now.is_live = true;
        stream_now.published_at = Some(100);

        let merged = merge_videos_and_streams(vec![vid1], vec![stream_old, stream_now]);
        let ids: Vec<&str> = merged.iter().map(|v| v.id.as_str()).collect();
        assert_eq!(ids, vec!["live0000002", "vid00000001", "live0000001"]);
    }

    #[test]
    fn merges_subscription_rss_and_live_tab_preserving_timestamps_and_live_badge() {
        let mut rss = test_video("stream00001", "UCbo");
        rss.duration = 0;
        rss.published_at = Some(500);
        rss.published_text = "19/12/2026".into();

        let mut live_tab_same = test_video("stream00001", "UCbo");
        live_tab_same.duration = 7200;
        live_tab_same.is_live = true;
        live_tab_same.published_at = Some(100);
        live_tab_same.channel_avatar = "https://yt3.ggpht.com/bo".into();

        let mut live_only = test_video("stream00002", "UCbo");
        live_only.published_at = Some(600);
        live_only.duration = 3600;

        let merged = merge_subscription_items(vec![rss], vec![live_tab_same, live_only], 160);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].id, "stream00001");
        assert!(merged[0].is_live);
        assert_eq!(merged[0].duration, 7200);
        assert_eq!(merged[0].published_at, Some(500));
        assert_eq!(merged[0].channel_avatar, "https://yt3.ggpht.com/bo");
        assert_eq!(merged[1].id, "stream00002");
    }

    #[test]
    fn enriches_tv_videos_from_subscriptions_and_owner_cache() {
        let subs = vec![
            Subscription {
                channel_id: "UCW286kAYFB3vJU_zdjGUKMw".into(),
                name: "Dev Nguyen".into(),
                avatar: "https://yt3.ggpht.com/dev=s88".into(),
                handle: "@dev".into(),
                subscribed_at: 1,
            },
            Subscription {
                channel_id: "UC_DUP_1_000000000000000".into(),
                name: "DupName".into(),
                avatar: "https://yt3.ggpht.com/dup1=s88".into(),
                handle: "".into(),
                subscribed_at: 1,
            },
            Subscription {
                channel_id: "UC_DUP_2_000000000000000".into(),
                name: "DupName".into(),
                avatar: "https://yt3.ggpht.com/dup2=s88".into(),
                handle: "".into(),
                subscribed_at: 1,
            },
        ];
        let mut owner_map = HashMap::new();
        owner_map.insert(
            "n:min official".to_owned(),
            CachedVideoOwner {
                channel_id: "UCLFOZcEUPlwdc02FHkOpqkA".into(),
                channel_name: "MIN OFFICIAL".into(),
                channel_avatar: "https://yt3.ggpht.com/min=s88".into(),
            },
        );
        owner_map.insert(
            "v:aFeoi-wtGiE".to_owned(),
            CachedVideoOwner {
                channel_id: "UCFF85Rdo1MqYCFxfmByBOdw".into(),
                channel_name: "Đỗ Kim Phúc".into(),
                channel_avatar: "https://yt3.ggpht.com/dkp=s88".into(),
            },
        );
        let mut v_sub = test_video("57sUPKFm6YU", "");
        v_sub.channel_name = "dev nguyen".into();
        let mut v_dup = test_video("dup00000001", "");
        v_dup.channel_name = "DupName".into();
        let mut v_cached_name = test_video("s0OMNH-N5D8", "");
        v_cached_name.channel_name = "MIN OFFICIAL".into();
        let mut v_generic = test_video("aFeoi-wtGiE", "");
        v_generic.channel_name = "YouTube".into();

        let mut list = vec![v_sub, v_dup, v_cached_name, v_generic];
        apply_cached_owners(&mut list, &subs, &owner_map);

        assert_eq!(list[0].channel_id, "UCW286kAYFB3vJU_zdjGUKMw");
        assert_eq!(list[0].channel_avatar, "https://yt3.ggpht.com/dev=s88");
        assert!(list[1].channel_avatar.is_empty());
        assert_eq!(list[2].channel_id, "UCLFOZcEUPlwdc02FHkOpqkA");
        assert_eq!(list[2].channel_avatar, "https://yt3.ggpht.com/min=s88");
        assert_eq!(list[3].channel_id, "UCFF85Rdo1MqYCFxfmByBOdw");
        assert_eq!(list[3].channel_name, "Đỗ Kim Phúc");
        assert_eq!(list[3].channel_avatar, "https://yt3.ggpht.com/dkp=s88");
    }

    #[test]
    fn parses_live_chat_messages_emojis_badges_and_superchat() {
        let payload = serde_json::json!({
            "continuationContents": {
                "liveChatContinuation": {
                    "actions": [
                        {
                            "addChatItemAction": {
                                "item": {
                                    "liveChatTextMessageRenderer": {
                                        "id": "m1",
                                        "authorName": { "simpleText": "@TuiTenBo" },
                                        "authorPhoto": { "thumbnails": [{ "url": "https://yt3.ggpht.com/av1" }] },
                                        "authorBadges": [
                                            { "liveChatAuthorBadgeRenderer": { "tooltip": "Chủ kênh", "icon": { "iconType": "OWNER" } } }
                                        ],
                                        "message": {
                                            "runs": [
                                                { "text": "Chào cả nhà " },
                                                { "emoji": { "emojiId": "uc123/bo", "shortcuts": [":bo:"], "image": { "thumbnails": [{ "url": "https://yt3.ggpht.com/em1" }] } } }
                                            ]
                                        },
                                        "timestampText": { "simpleText": "20:30" }
                                    }
                                }
                            }
                        },
                        {
                            "addChatItemAction": {
                                "item": {
                                    "liveChatPaidMessageRenderer": {
                                        "id": "sc1",
                                        "authorName": { "simpleText": "@FanCung" },
                                        "purchaseAmountText": { "simpleText": "50.000 ₫" },
                                        "headerBackgroundColor": 0xffe6_5100u64,
                                        "message": { "runs": [{ "text": "Quá hay anh ơi" }] }
                                    }
                                }
                            }
                        }
                    ],
                    "continuations": [
                        { "invalidationContinuationData": { "continuation": "next-tok-1", "timeoutMs": 2500 } }
                    ]
                }
            }
        });
        let (msgs, cont, poll_ms, top_c, live_c) = parse_live_chat_payload(&payload);
        assert_eq!(cont.as_deref(), Some("next-tok-1"));
        assert_eq!(poll_ms, 2500);
        assert!(top_c.is_none());
        assert!(live_c.is_none());
        assert_eq!(msgs.len(), 2);
        assert_eq!(msgs[0].kind, "text");
        assert_eq!(msgs[0].badges[0].kind, "owner");
        assert_eq!(msgs[0].runs.len(), 2);
        assert!(matches!(&msgs[0].runs[1], YtChatRun::Emoji { alt, .. } if alt == ":bo:"));
        assert_eq!(msgs[1].kind, "superchat");
        assert_eq!(msgs[1].amount.as_deref(), Some("50.000 ₫"));
        assert_eq!(msgs[1].accent_color.as_deref(), Some("#e65100"));
    }

    #[test]
    fn rejects_short_stub_mode_tokens_and_clamps_invalidation_poll() {
        let short_stub = "0ofMyAMWGgAwAYIBDAgEGAAg"; // 24 chars from /next
        let real_top = "0ofMyAOvAwomQ2lrcUp3b1lWVU5wWmxkQ1R6aElWakJKUzFoc2VHZDVSV1ZpVWpoM0VndE1hSFprYmxCRFJWSlJTUm9UNnFqZHVRRU5DZ3RNYUhaa2JsQkRSVkpSU1NBQk1BQSUzRDAB";
        let real_live = "0ofMyAOvAwomQ2lrcUp3b1lWVU5wWmxkQ1R6aElWakJKUzFoc2VHZDVSV1ZpVWpoM0VndE1hSFprYmxCRFJWSlJTUm9UNnFqZHVRRU5DZ3RNYUhaa2JsQkRSVkpSU1NBQk1BRSUzRDAB";

        let stub_payload = serde_json::json!({
            "continuationContents": {
                "liveChatContinuation": {
                    "header": {
                        "liveChatHeaderRenderer": {
                            "viewSelector": {
                                "sortFilterSubMenuRenderer": {
                                    "subMenuItems": [
                                        { "title": "Tin nhắn hàng đầu", "continuation": { "reloadContinuationData": { "continuation": short_stub } } },
                                        { "title": "Trò chuyện trực tiếp", "continuation": { "reloadContinuationData": { "continuation": short_stub } } }
                                    ]
                                }
                            }
                        }
                    },
                    "continuations": [
                        { "invalidationContinuationData": { "continuation": "inv-next", "timeoutMs": 10000 } }
                    ]
                }
            }
        });
        let (_m, _nc, poll_stub, t1, l1) = parse_live_chat_payload(&stub_payload);
        assert!(t1.is_none());
        assert!(l1.is_none());
        assert_eq!(poll_stub, 3500);

        let real_payload = serde_json::json!({
            "continuationContents": {
                "liveChatContinuation": {
                    "header": {
                        "liveChatHeaderRenderer": {
                            "viewSelector": {
                                "sortFilterSubMenuRenderer": {
                                    "subMenuItems": [
                                        { "title": "Tin nhắn hàng đầu", "continuation": { "reloadContinuationData": { "continuation": real_top } } },
                                        { "title": "Trò chuyện trực tiếp", "continuation": { "reloadContinuationData": { "continuation": real_live } } }
                                    ]
                                }
                            }
                        }
                    },
                    "actions": [
                        {
                            "addChatItemAction": {
                                "item": {
                                    "liveChatTextMessageRenderer": {
                                        "id": "m_usec",
                                        "authorName": { "simpleText": "@Boz" },
                                        "timestampUsec": "1797861994671878",
                                        "message": { "runs": [{ "text": "Alo 123" }] }
                                    }
                                }
                            }
                        },
                        {
                            "addChatItemAction": {
                                "item": {
                                    "liveChatPaidStickerRenderer": {
                                        "id": "stk1",
                                        "authorName": { "simpleText": "@Sup" },
                                        "purchaseAmountText": { "simpleText": "20.000 ₫" },
                                        "backgroundColor": 0xff1e88e5u64,
                                        "sticker": { "accessibility": { "accessibilityData": { "label": "Fire" } } }
                                    }
                                }
                            }
                        }
                    ],
                    "continuations": []
                }
            }
        });
        let (msgs, _nc, _pm, t2, l2) = parse_live_chat_payload(&real_payload);
        assert_eq!(t2.as_deref(), Some(real_top));
        assert_eq!(l2.as_deref(), Some(real_live));
        assert_eq!(msgs.len(), 2);
        assert_eq!(msgs[0].timestamp_usec.as_deref(), Some("1797861994671878"));
        assert_eq!(msgs[1].kind, "superchat");
        assert_eq!(msgs[1].accent_color.as_deref(), Some("#1e88e5"));
    }

    #[tokio::test]
    #[ignore = "calls live YouTube network endpoints manually"]
    async fn live_chat_fetches_real_messages_and_mode_tokens() {
        let yt = YouTube::new(RustyPipe::new()).expect("youtube client");
        // Find an active live stream on YouTube VN via RustyPipe search
        let search_res = yt
            .client
            .query()
            .search::<VideoItem, _>("trực tiếp")
            .await
            .expect("search live");
        let vid = search_res
            .items
            .items
            .iter()
            .find(|v| v.is_live)
            .map(|v| v.id.clone())
            .expect("at least one active live video");
        let top = yt
            .live_chat(&vid, None, Some("top".to_owned()))
            .await
            .expect("top live chat");
        assert!(top.available, "live chat should be available on live video {vid}");
        assert!(
            top.top_continuation.as_deref().is_some_and(|s| s.len() >= 48),
            "expected valid top_continuation >= 48 chars"
        );
        assert!(
            top.live_continuation.as_deref().is_some_and(|s| s.len() >= 48),
            "expected valid live_continuation >= 48 chars"
        );
        let live = yt
            .live_chat(&vid, top.live_continuation.clone(), Some("live".to_owned()))
            .await
            .expect("live mode chat");
        assert!(live.available);
        assert!(
            !top.messages.is_empty() || !live.messages.is_empty(),
            "expected real live chat messages from {vid}"
        );
    }

    #[test]
    fn live_badge_text_supports_unicode_vietnamese() {
        assert!(is_live_badge_text("LIVE"));
        assert!(is_live_badge_text("Live now"));
        assert!(is_live_badge_text("Trực tiếp"));
        assert!(is_live_badge_text("TRỰC TIẾP"));
        assert!(is_live_badge_text("Đang phát trực tiếp"));
        assert!(!is_live_badge_text("12:34"));
        assert!(!is_live_badge_text("SHORTS"));
        assert!(is_live_badge_style("BADGE_STYLE_TYPE_LIVE_NOW"));
        assert_eq!(parse_live_viewer_count("1.234 người đang xem"), Some(1234));
        assert_eq!(parse_live_viewer_count("1,2 N người đang xem"), Some(1200));
        assert_eq!(parse_live_viewer_count("2.5K watching"), Some(2500));
    }

    #[test]
    fn parse_channel_browse_tab_parses_live_video_renderer_and_ignores_unselected_featured() {
        let ch_id = "UC1234567890123456789012";
        let payload = serde_json::json!({
            "metadata": {
                "channelMetadataRenderer": {
                    "externalId": ch_id,
                    "title": "Kênh Test Live",
                    "description": "Mô tả",
                    "vanityChannelUrl": "http://www.youtube.com/@kenhtestlive",
                    "avatar": { "thumbnails": [{ "url": "https://yt3.ggpht.com/avatar.jpg" }] }
                }
            },
            "contents": {
                "twoColumnBrowseResultsRenderer": {
                    "tabs": [
                        {
                            "tabRenderer": {
                                "selected": false,
                                "endpoint": { "commandMetadata": { "webCommandMetadata": { "url": "/@kenhtestlive/featured" } } },
                                "content": {
                                    "sectionListRenderer": { "contents": [] }
                                }
                            }
                        },
                        {
                            "tabRenderer": {
                                "selected": true,
                                "endpoint": {
                                    "commandMetadata": { "webCommandMetadata": { "url": "/@kenhtestlive/streams?view=0" } },
                                    "browseEndpoint": { "params": "EgdzdHJlYW1z8gYECgJ6AA==" }
                                },
                                "content": {
                                    "richGridRenderer": {
                                        "contents": [
                                            {
                                                "richItemRenderer": {
                                                    "content": {
                                                        "videoRenderer": {
                                                            "videoId": "liveVid0001",
                                                            "title": { "runs": [{ "text": "Đang phát game buổi tối" }] },
                                                            "badges": [{
                                                                "metadataBadgeRenderer": {
                                                                    "style": "BADGE_STYLE_TYPE_LIVE_NOW",
                                                                    "label": "Trực tiếp"
                                                                }
                                                            }],
                                                            "viewCountText": {
                                                                "runs": [{ "text": "1.234" }, { "text": " người đang xem" }]
                                                            },
                                                            "thumbnail": { "thumbnails": [{ "url": "https://i.ytimg.com/vi/liveVid0001/hqdefault.jpg" }] }
                                                        }
                                                    }
                                                }
                                            },
                                            {
                                                "richItemRenderer": {
                                                    "content": {
                                                        "videoRenderer": {
                                                            "videoId": "upcomVid002",
                                                            "title": { "simpleText": "Live sắp phát" },
                                                            "upcomingEventData": { "startTime": "1800000000" }
                                                        }
                                                    }
                                                }
                                            },
                                            {
                                                "richItemRenderer": {
                                                    "content": {
                                                        "videoRenderer": {
                                                            "videoId": "vodVid00003",
                                                            "title": { "simpleText": "Stream cũ hôm qua" },
                                                            "lengthText": { "simpleText": "1:23:45" },
                                                            "viewCountText": { "simpleText": "5,6 N lượt xem" },
                                                            "publishedTimeText": { "simpleText": "Đã phát trực tiếp 2 ngày trước" }
                                                        }
                                                    }
                                                }
                                            }
                                        ]
                                    }
                                }
                            }
                        }
                    ]
                }
            }
        });
        let parsed = parse_channel_browse_tab(ch_id, &payload);
        assert!(parsed.has_live_tab);
        assert!(!parsed.selected_is_featured);
        assert_eq!(parsed.streams_params.as_deref(), Some("EgdzdHJlYW1z8gYECgJ6AA=="));
        assert_eq!(parsed.channel_meta.as_ref().map(|c| c.name.as_str()), Some("Kênh Test Live"));
        assert_eq!(parsed.videos.len(), 2);
        assert_eq!(parsed.videos[0].id, "liveVid0001");
        assert!(parsed.videos[0].is_live);
        assert_eq!(parsed.videos[0].view_count, Some(1234));
        assert!(parsed.videos[0].published_at.is_some());
        assert_eq!(parsed.videos[1].id, "vodVid00003");
        assert!(!parsed.videos[1].is_live);
        assert_eq!(parsed.videos[1].duration, 5025);
    }

    #[test]
    fn parse_channel_browse_tab_parses_lockup_live_and_short_vod() {
        let ch_id = "UC1234567890123456789012";
        let payload = serde_json::json!({
            "contents": {
                "twoColumnBrowseResultsRenderer": {
                    "tabs": [
                        {
                            "tabRenderer": {
                                "selected": true,
                                "endpoint": { "commandMetadata": { "webCommandMetadata": { "url": "/channel/UC1234567890123456789012/streams" } } },
                                "content": {
                                    "richGridRenderer": {
                                        "contents": [
                                            {
                                                "richItemRenderer": {
                                                    "content": {
                                                        "lockupViewModel": {
                                                            "contentType": "LOCKUP_CONTENT_TYPE_VIDEO",
                                                            "contentId": "lockLive001",
                                                            "metadata": {
                                                                "lockupMetadataViewModel": {
                                                                    "title": { "content": "Phiên live Lockup" },
                                                                    "metadata": {
                                                                        "contentMetadataViewModel": {
                                                                            "metadataRows": [
                                                                                { "metadataParts": [{ "text": { "content": "1,2 N người đang xem" } }] }
                                                                            ]
                                                                        }
                                                                    }
                                                                }
                                                            },
                                                            "contentImage": {
                                                                "thumbnailViewModel": {
                                                                    "image": { "sources": [{ "url": "https://i.ytimg.com/vi/lockLive001/hqdefault.jpg" }] },
                                                                    "overlays": [{
                                                                        "thumbnailOverlayBadgeViewModel": {
                                                                            "thumbnailBadges": [{
                                                                                "thumbnailBadgeViewModel": {
                                                                                    "text": "Trực tiếp",
                                                                                    "badgeStyle": "THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE"
                                                                                }
                                                                            }]
                                                                        }
                                                                    }]
                                                                }
                                                            }
                                                        }
                                                    }
                                                }
                                            },
                                            {
                                                "richItemRenderer": {
                                                    "content": {
                                                        "lockupViewModel": {
                                                            "contentType": "LOCKUP_CONTENT_TYPE_VIDEO",
                                                            "contentId": "lockVod0002",
                                                            "metadata": {
                                                                "lockupMetadataViewModel": {
                                                                    "title": { "content": "Clip ngắn live 45s" },
                                                                    "metadata": {
                                                                        "contentMetadataViewModel": {
                                                                            "metadataRows": [
                                                                                { "metadataParts": [{ "text": { "content": "2 N lượt xem" } }, { "text": { "content": "3 giờ trước" } }] }
                                                                            ]
                                                                        }
                                                                    }
                                                                }
                                                            },
                                                            "contentImage": {
                                                                "thumbnailViewModel": {
                                                                    "overlays": [{
                                                                        "thumbnailBottomOverlayViewModel": {
                                                                            "badges": [{
                                                                                "thumbnailBadgeViewModel": { "text": "0:45" }
                                                                            }]
                                                                        }
                                                                    }]
                                                                }
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        ]
                                    }
                                }
                            }
                        }
                    ]
                }
            }
        });
        let parsed = parse_channel_browse_tab(ch_id, &payload);
        assert_eq!(parsed.videos.len(), 2);
        assert_eq!(parsed.videos[0].id, "lockLive001");
        assert!(parsed.videos[0].is_live);
        assert_eq!(parsed.videos[0].channel_name, "YouTube");
        assert_eq!(parsed.videos[0].view_count, Some(1200));
        assert!(parsed.videos[0].published_at.is_some());
        assert_eq!(parsed.videos[1].id, "lockVod0002");
        assert_eq!(parsed.videos[1].duration, 45);
        assert!(!parsed.videos[1].is_live);
    }

    #[test]
    fn parse_channel_browse_tab_detects_featured_fallback_with_dynamic_params() {
        let ch_id = "UC1234567890123456789012";
        let payload = serde_json::json!({
            "contents": {
                "twoColumnBrowseResultsRenderer": {
                    "tabs": [
                        {
                            "tabRenderer": {
                                "selected": true,
                                "endpoint": { "commandMetadata": { "webCommandMetadata": { "url": "/@demo/featured" } } },
                                "content": {
                                    "sectionListRenderer": {
                                        "contents": [{
                                            "videoRenderer": {
                                                "videoId": "featVid0001",
                                                "title": { "simpleText": "Video trang chủ không phải tab live" }
                                            }
                                        }]
                                    }
                                }
                            }
                        },
                        {
                            "tabRenderer": {
                                "selected": false,
                                "endpoint": {
                                    "commandMetadata": { "webCommandMetadata": { "url": "/@demo/streams" } },
                                    "browseEndpoint": { "params": "CUSTOM_STREAMS_PARAMS==" }
                                }
                            }
                        }
                    ]
                }
            }
        });
        let parsed = parse_channel_browse_tab(ch_id, &payload);
        assert!(parsed.selected_is_featured);
        assert!(parsed.has_live_tab);
        assert_eq!(parsed.streams_params.as_deref(), Some("CUSTOM_STREAMS_PARAMS=="));
        assert!(parsed.videos.is_empty());
        assert!(require_resolved_live_tab(parsed).is_err());
    }

    #[test]
    fn resolves_empty_streams_and_channels_without_streams_but_not_unknown_payloads() {
        let id = "UC1234567890123456789012";
        let mut response = serde_json::json!({
            "metadata": { "channelMetadataRenderer": { "externalId": id, "title": "Kênh" } },
            "contents": { "twoColumnBrowseResultsRenderer": { "tabs": [{
                "tabRenderer": {
                    "selected": true,
                    "endpoint": { "commandMetadata": { "webCommandMetadata": { "url": "/@test/featured" } } },
                    "content": { "sectionListRenderer": { "contents": [] } }
                }
            }] } }
        });
        let no_streams = require_resolved_live_tab(parse_channel_browse_tab(id, &response)).unwrap();
        assert!(no_streams.videos.is_empty());
        response["contents"]["twoColumnBrowseResultsRenderer"]["tabs"][0]["tabRenderer"]["endpoint"]
            ["commandMetadata"]["webCommandMetadata"]["url"] = serde_json::json!("/@test/streams");
        let empty_streams = require_resolved_live_tab(parse_channel_browse_tab(id, &response)).unwrap();
        assert!(empty_streams.videos.is_empty());
        assert!(require_resolved_live_tab(parse_channel_browse_tab(id, &serde_json::json!({}))).is_err());
    }

    #[test]
    fn prioritize_live_candidates_orders_recent_rss_first() {
        let mk = |id: &str, name: &str| Subscription {
            channel_id: id.to_owned(),
            name: name.to_owned(),
            avatar: String::new(),
            handle: String::new(),
            subscribed_at: 0,
        };
        let subs = vec![
            mk("old", "Kênh Cũ"),
            mk("new", "Kênh Mới"),
            mk("hint", "Kênh Stream"),
            mk("miss", "Kênh Không RSS"),
        ];
        let mut latest = HashMap::new();
        latest.insert("old".to_owned(), 100);
        latest.insert("new".to_owned(), 999);
        latest.insert("hint".to_owned(), 50);

        let ordered: Vec<String> = prioritize_live_candidates(subs, &latest, 3)
            .into_iter()
            .map(|s| s.channel_id)
            .collect();
        assert_eq!(ordered, vec!["miss", "hint", "new"]);
    }

    #[test]
    fn cache_guards_skip_incomplete_live_results() {
        assert!(should_cache_channel(false));
        assert!(!should_cache_channel(true));
        assert!(should_cache_subs_live(0, 0));
        assert!(should_cache_subs_live(10, 10));
        assert!(!should_cache_subs_live(10, 8)); // failures or deadline cancellation
        assert!(!should_cache_subs_live(10, 1));
        assert!(!should_cache_subs_live(10, 0));
    }

    #[test]
    fn parse_channel_videos_tab_extracts_videos_and_shorts() {
        let id = "UC_x5XG1OV2P6uZZ5FSM9Ttw";
        for path in ["/@test/videos", "/@test/shorts"] {
            let response = serde_json::json!({
                "contents": { "twoColumnBrowseResultsRenderer": { "tabs": [{
                    "tabRenderer": {
                        "selected": true,
                        "endpoint": { "commandMetadata": { "webCommandMetadata": { "url": path } } },
                        "content": { "richGridRenderer": { "contents": [{
                            "richItemRenderer": { "content": { "videoRenderer": {
                                "videoId": "dQw4w9WgXcQ",
                                "title": { "simpleText": "Clip Tab Test" },
                                "lengthText": { "simpleText": "2:00" },
                                "viewCountText": { "simpleText": "1.500 lượt xem" }
                            }}}
                        }]}}
                    }
                }]}}
            });
            let parsed = parse_channel_videos_tab(id, &response);
            assert_eq!(parsed.videos.len(), 1, "expected video from {path}");
            assert_eq!(parsed.videos[0].id, "dQw4w9WgXcQ");
        }
    }

    #[test]
    fn c02_duplicate_channel_names_never_cross_contaminate_owner_or_avatar() {
        let mut owner_map: HashMap<String, CachedVideoOwner> = HashMap::new();
        owner_map.insert(
            "c:UCaaaaaaaaaaaaaaaaaaaaaa".to_owned(),
            CachedVideoOwner {
                channel_id: "UCaaaaaaaaaaaaaaaaaaaaaa".to_owned(),
                channel_name: "Same Name".to_owned(),
                channel_avatar: "https://yt3.ggpht.com/a=s88".to_owned(),
            },
        );
        owner_map.insert(
            "c:UCbbbbbbbbbbbbbbbbbbbbbb".to_owned(),
            CachedVideoOwner {
                channel_id: "UCbbbbbbbbbbbbbbbbbbbbbb".to_owned(),
                channel_name: "Same Name".to_owned(),
                channel_avatar: "https://yt3.ggpht.com/b=s88".to_owned(),
            },
        );
        owner_map.insert(
            "n:same name".to_owned(),
            CachedVideoOwner {
                channel_id: "UCaaaaaaaaaaaaaaaaaaaaaa".to_owned(),
                channel_name: "Same Name".to_owned(),
                channel_avatar: "https://yt3.ggpht.com/a=s88".to_owned(),
            },
        );

        let mut videos = vec![
            YtVideo {
                id: "vid00000001".to_owned(),
                title: "A".to_owned(),
                channel_id: "UCbbbbbbbbbbbbbbbbbbbbbb".to_owned(),
                channel_name: "Same Name".to_owned(),
                channel_avatar: String::new(),
                channel_verified: false,
                thumbnail: String::new(),
                duration: 60,
                view_count: None,
                published_at: None,
                published_text: String::new(),
                is_live: false,
            },
            YtVideo {
                id: "vid00000002".to_owned(),
                title: "Unknown ID".to_owned(),
                channel_id: String::new(),
                channel_name: "Same Name".to_owned(),
                channel_avatar: String::new(),
                channel_verified: false,
                thumbnail: String::new(),
                duration: 60,
                view_count: None,
                published_at: None,
                published_text: String::new(),
                is_live: false,
            },
        ];

        assert_ne!(owner_lookup_key(&videos[0]), owner_lookup_key(&videos[1]));
        apply_cached_owners(&mut videos, &[], &owner_map);
        assert_eq!(videos[0].channel_avatar, "https://yt3.ggpht.com/b=s88");
        assert!(videos[1].channel_avatar.is_empty());
        assert!(videos[1].channel_id.is_empty());
    }

    #[tokio::test]
    async fn c01_joinset_continues_draining_after_none_or_error() {
        let mut set: tokio::task::JoinSet<Option<&'static str>> = tokio::task::JoinSet::new();
        set.spawn(async { None });
        set.spawn(async { Some("first_ok") });
        set.spawn(async { Some("second_ok") });
        let mut collected = Vec::new();
        while let Some(res) = set.join_next().await {
            if let Ok(Some(val)) = res {
                collected.push(val);
            }
        }
        collected.sort();
        assert_eq!(collected, vec!["first_ok", "second_ok"]);
    }

    #[test]
    fn d04_exact_video_owner_cache_beats_duplicate_subscription_name() {
        let sub_x = Subscription {
            channel_id: "UCxxxxxxxxxxxxxxxxxxxxxx".to_owned(),
            name: "Duplicate Channel".to_owned(),
            avatar: "https://yt3.ggpht.com/sub-x=s88".to_owned(),
            handle: "@duplicatename".to_owned(),
            subscribed_at: 0,
        };
        let mut owner_map = HashMap::new();
        owner_map.insert(
            "v:vidY0000001".to_owned(),
            CachedVideoOwner {
                channel_id: "UCyyyyyyyyyyyyyyyyyyyyyy".to_owned(),
                channel_name: "Duplicate Channel".to_owned(),
                channel_avatar: "https://yt3.ggpht.com/exact-y=s88".to_owned(),
            },
        );
        let mut videos = vec![YtVideo {
            id: "vidY0000001".to_owned(),
            title: "Video Y".to_owned(),
            channel_id: String::new(),
            channel_name: "Duplicate Channel".to_owned(),
            channel_avatar: String::new(),
            channel_verified: false,
            thumbnail: String::new(),
            duration: 60,
            view_count: None,
            published_at: None,
            published_text: String::new(),
            is_live: false,
        }];
        apply_cached_owners(&mut videos, &[sub_x], &owner_map);
        assert_eq!(videos[0].channel_id, "UCyyyyyyyyyyyyyyyyyyyyyy");
        assert_eq!(videos[0].channel_avatar, "https://yt3.ggpht.com/exact-y=s88");
    }

    #[tokio::test]
    async fn restart_cache_hit_seeds_avatar_map_from_sqlite_and_logout_clears_ram() {
        let dir = std::env::temp_dir().join(format!("dmusic-yt-avatar-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("dmusic.sqlite3")).unwrap();

        let mut persisted = HashMap::new();
        persisted.insert(
            "c:UC1234567890abcdef1234".to_owned(),
            CachedVideoOwner {
                channel_id: "UC1234567890abcdef1234".to_owned(),
                channel_name: "Channel One".to_owned(),
                channel_avatar: "https://yt3.ggpht.com/chan1=s88".to_owned(),
            },
        );
        store
            .cache_put_raw(TV_AVATAR_MAP_KEY, &serde_json::to_string(&persisted).unwrap())
            .unwrap();

        let yt = YouTube::new(RustyPipe::builder().storage_dir(&dir).build().unwrap()).unwrap();
        assert!(yt.avatar_cache.read().await.is_none());

        // Fresh restart: RAM map is None, apply_cached_owners_only MUST seed from SQLite and patch both videos of same channel!
        let mut videos = vec![
            YtVideo {
                id: "vidAAAAAAA1".to_owned(),
                title: "A".to_owned(),
                channel_id: "UC1234567890abcdef1234".to_owned(),
                channel_name: "YouTube".to_owned(),
                channel_avatar: String::new(),
                channel_verified: false,
                thumbnail: String::new(),
                duration: 60,
                view_count: None,
                published_at: None,
                published_text: String::new(),
                is_live: false,
            },
            YtVideo {
                id: "vidBBBBBBB2".to_owned(),
                title: "B".to_owned(),
                channel_id: "UC1234567890abcdef1234".to_owned(),
                channel_name: "YouTube".to_owned(),
                channel_avatar: String::new(),
                channel_verified: false,
                thumbnail: String::new(),
                duration: 90,
                view_count: None,
                published_at: None,
                published_text: String::new(),
                is_live: false,
            },
        ];
        yt.apply_cached_owners_only(&store, &mut videos).await;
        assert_eq!(videos[0].channel_avatar, "https://yt3.ggpht.com/chan1=s88");
        assert_eq!(videos[1].channel_avatar, "https://yt3.ggpht.com/chan1=s88");
        assert_eq!(videos[0].channel_name, "Channel One");
        assert!(yt.avatar_cache.read().await.is_some());

        // Stale epoch seed must never populate RAM cache.
        yt.clear_avatar_cache().await;
        let stale_epoch = yt_tv::current_session_epoch().wrapping_sub(1);
        let (seeded_stale, _) = yt.seed_avatar_cache(&store, stale_epoch).await;
        assert!(seeded_stale.is_empty());
        assert!(yt.avatar_cache.read().await.is_none());

        // Versioned dirty tracking: persisting v1 must NOT clear a newer v2 enrichment!
        let cur_epoch = yt_tv::current_session_epoch();
        let v1 = yt
            .avatar_cache_version
            .fetch_add(1, std::sync::atomic::Ordering::Release)
            + 1;
        let v2 = yt
            .avatar_cache_version
            .fetch_add(1, std::sync::atomic::Ordering::Release)
            + 1;
        yt.persist_avatar_snapshot_if_dirty(&store, cur_epoch, &persisted, v1);
        assert_eq!(
            yt.avatar_cache_persisted_version
                .load(std::sync::atomic::Ordering::Acquire),
            v1
        );
        assert!(
            yt.avatar_cache_version
                .load(std::sync::atomic::Ordering::Acquire)
                > yt.avatar_cache_persisted_version
                    .load(std::sync::atomic::Ordering::Acquire),
            "v2 must remain dirty after v1 persist"
        );
        assert_eq!(v2, v1 + 1);

        // Logout clears RAM map, syncs persisted_version, and empties inflight set.
        yt.avatar_inflight.lock().unwrap().insert("c:UC1234567890abcdef1234".to_owned());
        *yt.avatar_cache.write().await = Some(persisted);
        yt.clear_avatar_cache().await;
        assert!(yt.avatar_cache.read().await.is_none());
        assert_eq!(
            yt.avatar_cache_persisted_version
                .load(std::sync::atomic::Ordering::Acquire),
            yt.avatar_cache_version
                .load(std::sync::atomic::Ordering::Acquire)
        );
        assert!(yt.avatar_inflight.lock().unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
