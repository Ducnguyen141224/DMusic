//! Direct InnerTube `WEB` client for YouTube search, channel pages, watch details,
//! comments (Top / Newest) and storyboard preview specs.

use std::{
    collections::HashSet,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{
    catalog::CacheSource,
    model::{safe_artwork, valid_channel_id, valid_id, AppError, Result},
    youtube::{YtChannel, YtChannelPage, YtChapter, YtFeedResult, YtSearchKind, YtVideo, YtWatchDetail},
};

const WEB_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const WEB_VERSION: &str = "2.20260101.00.00";
const SEARCH_URL: &str = "https://www.youtube.com/youtubei/v1/search?prettyPrint=false";
const BROWSE_URL: &str = "https://www.youtube.com/youtubei/v1/browse?prettyPrint=false";
const NEXT_URL: &str = "https://www.youtube.com/youtubei/v1/next?prettyPrint=false";

pub const VIDEOS_TAB_PARAMS: &str = "EgZ2aWRlb3PyBgQKAjoA";
pub const SHORTS_TAB_PARAMS: &str = "EgZzaG9ydHPyBgUKA5oBAA==";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct YtStoryboard {
    pub url_template: String,
    pub width: u32,
    pub height: u32,
    pub count: u32,
    pub cols: u32,
    pub rows: u32,
    pub interval_ms: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct YtComment {
    pub id: String,
    pub author: String,
    pub author_avatar: String,
    pub text: String,
    pub published_text: String,
    pub like_text: String,
    pub reply_count: u32,
    pub is_owner: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtCommentPage {
    pub comments: Vec<YtComment>,
    pub continuation: Option<String>,
    pub total_text: String,
    pub top_token: Option<String>,
    pub newest_token: Option<String>,
}

fn web_context() -> Value {
    json!({
        "client": {
            "clientName": "WEB",
            "clientVersion": WEB_VERSION,
            "hl": "vi",
            "gl": "VN"
        }
    })
}

async fn post_web(http: &Client, url: &str, mut body: Value, timeout_s: u64) -> Result<Value> {
    body["context"] = web_context();
    let resp = tokio::time::timeout(
        Duration::from_secs(timeout_s),
        http.post(url)
            .header("Content-Type", "application/json")
            .header("User-Agent", WEB_UA)
            .header("Accept-Language", "vi-VN,vi;q=0.9,en-US;q=0.8")
            .json(&body)
            .send(),
    )
    .await
    .map_err(|_| AppError::Timeout)?
    .map_err(|_| AppError::ProviderUnavailable)?;
    if resp.status().as_u16() == 429 {
        return Err(AppError::RateLimited);
    }
    if !resp.status().is_success() {
        return Err(AppError::ProviderUnavailable);
    }
    resp.json::<Value>()
        .await
        .map_err(|_| AppError::ProviderUnavailable)
}

pub fn parse_storyboard(spec: &str) -> Option<YtStoryboard> {
    let mut parts = spec.split('|');
    let base = parts.next()?.trim();
    if !base.starts_with("https://") {
        return None;
    }
    let levels: Vec<&str> = parts.collect();
    let (li, lvl) = levels.iter().enumerate().last()?;
    let f: Vec<&str> = lvl.split('#').collect();
    if f.len() < 8 {
        return None;
    }
    let rendered = base.replace("$L", &li.to_string()).replace("$N", f[6]);
    let sep = if rendered.contains('?') { '&' } else { '?' };
    let url_template = format!("{rendered}{sep}sigh={}", f[7]);
    if !safe_artwork(&url_template.replace("$M", "0")) {
        return None;
    }
    let width: u32 = f[0].parse().ok()?;
    let height: u32 = f[1].parse().ok()?;
    let count: u32 = f[2].parse().ok()?;
    let cols: u32 = f[3].parse().ok()?;
    let rows: u32 = f[4].parse().ok()?;
    let interval_ms: u32 = f[5].parse().ok()?;
    if width == 0 || height == 0 || count == 0 || cols == 0 || rows == 0 || interval_ms == 0 {
        return None;
    }
    Some(YtStoryboard {
        url_template,
        width,
        height,
        count,
        cols,
        rows,
        interval_ms,
    })
}

pub fn extract_storyboard(player_json: &Value) -> Option<YtStoryboard> {
    let spec = player_json
        .pointer("/storyboards/playerStoryboardSpecRenderer/spec")
        .and_then(Value::as_str)?;
    parse_storyboard(spec)
}

pub async fn search_web(http: &Client, query: &str, kind: YtSearchKind) -> Result<YtFeedResult> {
    let params = match kind {
        YtSearchKind::Videos => "EgIQAQ%3D%3D",
        YtSearchKind::Channels => "EgIQAg%3D%3D",
    };
    let resp = post_web(http, SEARCH_URL, json!({ "query": query, "params": params }), 10).await?;
    let mut videos = Vec::new();
    let mut channels = Vec::new();
    let mut seen_v = HashSet::new();
    let mut seen_c = HashSet::new();
    let mut cont = None;
    collect_search(&resp, kind, &mut videos, &mut channels, &mut seen_v, &mut seen_c, &mut cont);
    Ok(YtFeedResult {
        videos,
        channels,
        source: CacheSource::Live,
        continuation: cont,
        feed_origin: Some("innertube".to_owned()),
    })
}

pub async fn channel_web(http: &Client, channel_id: &str) -> Result<YtChannelPage> {
    if !valid_channel_id(channel_id) {
        return Err(AppError::InvalidInput);
    }
    let resp = post_web(
        http,
        BROWSE_URL,
        json!({ "browseId": channel_id, "params": VIDEOS_TAB_PARAMS }),
        10,
    )
    .await?;
    let header = resp.get("header");
    let metadata = resp.pointer("/metadata/channelMetadataRenderer");
    let name = metadata
        .and_then(|m| m.get("title"))
        .and_then(Value::as_str)
        .or_else(|| header.and_then(|h| find_first(h, "pageHeaderViewModel")).and_then(|p| p.pointer("/title/dynamicTextViewModel/text/content")).and_then(Value::as_str))
        .unwrap_or("")
        .to_owned();
    if name.is_empty() {
        return Err(AppError::NotFound);
    }
    let description = metadata
        .and_then(|m| m.get("description"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    let avatar = metadata
        .and_then(|m| m.get("avatar"))
        .and_then(best_json_thumb)
        .unwrap_or_default();
    let banner = header
        .and_then(|h| find_first(h, "imageBannerViewModel"))
        .and_then(|b| find_first(b, "image"))
        .and_then(best_json_thumb)
        .or_else(|| {
            header
                .and_then(|h| find_first(h, "c4TabbedHeaderRenderer"))
                .and_then(|c| c.get("banner"))
                .and_then(best_json_thumb)
        })
        .unwrap_or_default();
    let handle = metadata
        .and_then(|m| m.get("vanityChannelUrl"))
        .and_then(Value::as_str)
        .and_then(|u| u.rsplit('/').next())
        .filter(|s| s.starts_with('@'))
        .map(str::to_owned);
    let sub_text = header
        .and_then(|h| find_first(h, "subscriberCountText"))
        .map(extract_text)
        .unwrap_or_default();
    let subscriber_count = parse_compact_count(&sub_text);
    let verified = header.is_some_and(|h| {
        let mut badges = Vec::new();
        find_all(h, "metadataBadgeRenderer", &mut badges);
        badges.iter().any(|b| {
            b.get("style")
                .and_then(Value::as_str)
                .is_some_and(|s| s.contains("VERIFIED"))
        })
    });
    let mut videos = Vec::new();
    let mut seen = HashSet::new();
    walk_videos(&resp, &mut videos, &mut seen);
    for v in &mut videos {
        if v.channel_id.is_empty() {
            v.channel_id = channel_id.to_owned();
        }
        if v.channel_name.is_empty() || v.channel_name == "YouTube" {
            v.channel_name = name.clone();
        }
        if v.channel_avatar.is_empty() {
            v.channel_avatar = avatar.clone();
        }
        if verified {
            v.channel_verified = true;
        }
    }
    Ok(YtChannelPage {
        channel: YtChannel {
            id: channel_id.to_owned(),
            name,
            handle,
            avatar,
            banner,
            subscriber_count,
            video_count: None,
            description,
            verified,
        },
        videos,
        source: CacheSource::Live,
        live_tab_complete: false,
    })
}

pub async fn watch_web(http: &Client, vid: &str) -> Result<YtWatchDetail> {
    if vid.len() != 11 || !valid_id(vid, 11) {
        return Err(AppError::InvalidInput);
    }
    let next = post_web(http, NEXT_URL, json!({ "videoId": vid }), 10).await?;
    Ok(parse_watch_next(vid, &next)?)
}

pub async fn comments_web(
    http: &Client,
    vid: &str,
    continuation: Option<&str>,
    sort: &str,
) -> Result<YtCommentPage> {
    if vid.len() != 11 || !valid_id(vid, 11) {
        return Err(AppError::InvalidInput);
    }
    if let Some(tok) = continuation.filter(|t| !t.trim().is_empty()) {
        let tok = tok.trim();
        if tok.len() > 2048 {
            return Err(AppError::InvalidInput);
        }
        let resp = post_web(http, NEXT_URL, json!({ "continuation": tok }), 10).await?;
        return Ok(parse_comments_payload(&resp));
    }
    let next = post_web(http, NEXT_URL, json!({ "videoId": vid }), 10).await?;
    let initial_token = find_comments_continuation(&next).ok_or(AppError::NotFound)?;
    let first = post_web(http, NEXT_URL, json!({ "continuation": initial_token }), 10).await?;
    let mut page = parse_comments_payload(&first);
    if sort == "newest" {
        if let Some(ref newest_tok) = page.newest_token {
            if let Ok(sorted) = post_web(http, NEXT_URL, json!({ "continuation": newest_tok }), 10).await {
                let mut sp = parse_comments_payload(&sorted);
                if sp.top_token.is_none() {
                    sp.top_token = page.top_token;
                }
                if sp.newest_token.is_none() {
                    sp.newest_token = page.newest_token;
                }
                if sp.total_text.is_empty() {
                    sp.total_text = page.total_text;
                }
                page = sp;
            }
        }
    }
    Ok(page)
}

pub fn parse_watch_next(vid: &str, next: &Value) -> Result<YtWatchDetail> {
    let primary = find_first(next, "videoPrimaryInfoRenderer");
    let secondary = find_first(next, "videoSecondaryInfoRenderer");
    let title = primary
        .and_then(|p| p.get("title"))
        .map(extract_text)
        .unwrap_or_default();
    if title.is_empty() {
        return Err(AppError::NotFound);
    }
    let view_text = primary
        .and_then(|p| p.pointer("/viewCount/videoViewCountRenderer/viewCount"))
        .map(extract_text)
        .unwrap_or_default();
    let view_count = parse_compact_count(&view_text).unwrap_or(0);
    let published_text = primary
        .and_then(|p| p.get("dateText").or_else(|| p.get("relativeDateText")))
        .map(extract_text)
        .unwrap_or_default();
    let is_live = primary.is_some_and(|p| {
        p.pointer("/viewCount/videoViewCountRenderer/isLive")
            .and_then(Value::as_bool)
            .unwrap_or(false)
            || view_text.to_lowercase().contains("đang xem")
            || view_text.to_lowercase().contains("watching")
    });
    let like_count = primary.and_then(|p| {
        find_first(p, "likeButtonViewModel")
            .and_then(|lb| find_first(lb, "title"))
            .and_then(Value::as_str)
            .and_then(parse_compact_count)
            .map(|n| n.min(u32::MAX as u64) as u32)
    });
    let owner = secondary.and_then(|s| s.pointer("/owner/videoOwnerRenderer"));
    let channel_name = owner
        .and_then(|o| o.get("title"))
        .map(extract_text)
        .unwrap_or_default();
    let channel_id = owner
        .and_then(|o| o.pointer("/navigationEndpoint/browseEndpoint/browseId"))
        .and_then(Value::as_str)
        .filter(|id| valid_channel_id(id))
        .unwrap_or_default()
        .to_owned();
    let channel_avatar = owner
        .and_then(|o| o.get("thumbnail"))
        .and_then(best_json_thumb)
        .unwrap_or_default();
    let channel_subscribers = owner
        .and_then(|o| o.get("subscriberCountText"))
        .map(extract_text)
        .and_then(|t| parse_compact_count(&t));
    let channel_verified = owner.is_some_and(|o| {
        let mut badges = Vec::new();
        find_all(o, "metadataBadgeRenderer", &mut badges);
        badges.iter().any(|b| {
            b.get("style")
                .and_then(Value::as_str)
                .is_some_and(|s| s.contains("VERIFIED"))
        })
    });
    let description = secondary
        .and_then(|s| s.get("attributedDescription"))
        .and_then(|d| d.get("content"))
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| {
            secondary
                .and_then(|s| s.get("description"))
                .map(extract_text)
        })
        .unwrap_or_default();

    let mut chapters = Vec::new();
    let mut seen_ch = HashSet::new();
    let mut macro_items = Vec::new();
    find_all(next, "macroMarkersListItemRenderer", &mut macro_items);
    for item in macro_items {
        let name = item.get("title").map(extract_text).unwrap_or_default();
        let time_str = item
            .get("timeDescription")
            .map(extract_text)
            .unwrap_or_default();
        if !name.is_empty() && !time_str.is_empty() {
            let position = parse_duration(&time_str);
            if seen_ch.insert((position, name.clone())) {
                chapters.push(YtChapter { name, position });
            }
        }
    }

    let mut recommended = Vec::new();
    let mut seen = HashSet::new();
    seen.insert(vid.to_owned());
    if let Some(secondary_results) = next.pointer("/contents/twoColumnWatchNextResults/secondaryResults") {
        walk_videos(secondary_results, &mut recommended, &mut seen);
    }
    recommended.truncate(18);

    Ok(YtWatchDetail {
        id: vid.to_owned(),
        title,
        description,
        channel_id,
        channel_name,
        channel_avatar,
        channel_subscribers,
        channel_verified,
        view_count,
        like_count,
        published_text,
        is_live,
        chapters,
        recommended,
        source: CacheSource::Live,
    })
}

pub fn find_comments_continuation(next: &Value) -> Option<String> {
    let mut sections = Vec::new();
    find_all(next, "itemSectionRenderer", &mut sections);
    for sec in sections {
        let target_id = sec
            .get("sectionIdentifier")
            .or_else(|| sec.get("targetId"))
            .and_then(Value::as_str)
            .unwrap_or("");
        if target_id.contains("comment") {
            if let Some(tok) = find_first(sec, "continuationCommand")
                .and_then(|c| c.get("token"))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
            {
                return Some(tok.to_owned());
            }
        }
    }
    None
}

pub fn parse_comments_payload(value: &Value) -> YtCommentPage {
    let mut page = YtCommentPage::default();
    if let Some(hdr) = find_first(value, "commentsHeaderRenderer") {
        page.total_text = hdr
            .get("countText")
            .map(extract_text)
            .unwrap_or_default();
        let mut sort_items = Vec::new();
        find_all(hdr, "subMenuItems", &mut sort_items);
        if let Some(arr) = sort_items.first().copied().and_then(Value::as_array) {
            for (idx, item) in arr.iter().enumerate() {
                let tok = item
                    .pointer("/serviceEndpoint/continuationCommand/token")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                if idx == 0 {
                    page.top_token = tok;
                } else if idx == 1 {
                    page.newest_token = tok;
                }
            }
        }
    }

    // Modern frameworkUpdates entities (`commentEntityPayload`)
    let mut entities = Vec::new();
    find_all(value, "commentEntityPayload", &mut entities);
    let mut seen = HashSet::new();
    for e in entities {
        let id = e
            .pointer("/properties/commentId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let text = e
            .pointer("/properties/content/content")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if text.is_empty() || (!id.is_empty() && !seen.insert(id.clone())) {
            continue;
        }
        let author = e
            .pointer("/author/displayName")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        let author_avatar = e
            .pointer("/author/avatarThumbnailUrl")
            .and_then(Value::as_str)
            .filter(|u| safe_artwork(u))
            .unwrap_or("")
            .to_owned();
        let published_text = e
            .pointer("/properties/publishedTime")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        let like_text = e
            .pointer("/toolbar/likeCountNotliked")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_owned();
        let reply_count = e
            .pointer("/toolbar/replyCount")
            .and_then(Value::as_str)
            .and_then(|s| parse_compact_count(s))
            .unwrap_or(0) as u32;
        let is_owner = e
            .pointer("/author/isCreator")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        page.comments.push(YtComment {
            id: if id.is_empty() {
                format!("c{}", page.comments.len())
            } else {
                id
            },
            author,
            author_avatar,
            text,
            published_text,
            like_text,
            reply_count,
            is_owner,
        });
    }

    // Legacy `commentRenderer` fallback
    if page.comments.is_empty() {
        let mut legacy = Vec::new();
        find_all(value, "commentRenderer", &mut legacy);
        for c in legacy {
            let id = c
                .get("commentId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            let text = c.get("contentText").map(extract_text).unwrap_or_default();
            if text.is_empty() || (!id.is_empty() && !seen.insert(id.clone())) {
                continue;
            }
            page.comments.push(YtComment {
                id: if id.is_empty() {
                    format!("l{}", page.comments.len())
                } else {
                    id
                },
                author: c.get("authorText").map(extract_text).unwrap_or_default(),
                author_avatar: c
                    .get("authorThumbnail")
                    .and_then(best_json_thumb)
                    .unwrap_or_default(),
                text,
                published_text: c
                    .get("publishedTimeText")
                    .map(extract_text)
                    .unwrap_or_default(),
                like_text: c.get("voteCount").map(extract_text).unwrap_or_default(),
                reply_count: c
                    .get("replyCount")
                    .and_then(Value::as_u64)
                    .unwrap_or(0) as u32,
                is_owner: c
                    .get("authorIsChannelOwner")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            });
        }
    }

    // Next continuation token
    let mut conts = Vec::new();
    find_all(value, "continuationItemRenderer", &mut conts);
    for c in conts {
        if let Some(tok) = c
            .pointer("/continuationEndpoint/continuationCommand/token")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            page.continuation = Some(tok.to_owned());
            break;
        }
    }
    page
}

fn collect_search(
    v: &Value,
    kind: YtSearchKind,
    videos: &mut Vec<YtVideo>,
    channels: &mut Vec<YtChannel>,
    seen_v: &mut HashSet<String>,
    seen_c: &mut HashSet<String>,
    cont: &mut Option<String>,
) {
    match v {
        Value::Object(map) => {
            if kind == YtSearchKind::Channels {
                if let Some(ch) = map.get("channelRenderer").and_then(parse_channel_renderer) {
                    if seen_c.insert(ch.id.clone()) {
                        channels.push(ch);
                    }
                    return;
                }
            } else {
                if let Some(vr) = map
                    .get("videoRenderer")
                    .or_else(|| map.get("compactVideoRenderer"))
                {
                    if let Some(video) = parse_video_renderer(vr) {
                        if seen_v.insert(video.id.clone()) {
                            videos.push(video);
                        }
                    }
                    return;
                }
                if let Some(lv) = map.get("lockupViewModel") {
                    if let Some(video) = parse_lockup_video(lv) {
                        if seen_v.insert(video.id.clone()) {
                            videos.push(video);
                        }
                    }
                    return;
                }
            }
            if cont.is_none() {
                if let Some(tok) = map
                    .get("continuationItemRenderer")
                    .and_then(|c| c.pointer("/continuationEndpoint/continuationCommand/token"))
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                {
                    *cont = Some(tok.to_owned());
                }
            }
            for child in map.values() {
                collect_search(child, kind, videos, channels, seen_v, seen_c, cont);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                collect_search(child, kind, videos, channels, seen_v, seen_c, cont);
            }
        }
        _ => {}
    }
}

fn walk_videos(v: &Value, out: &mut Vec<YtVideo>, seen: &mut HashSet<String>) {
    match v {
        Value::Object(map) => {
            if let Some(vr) = map
                .get("videoRenderer")
                .or_else(|| map.get("compactVideoRenderer"))
                .or_else(|| map.get("gridVideoRenderer"))
            {
                if let Some(video) = parse_video_renderer(vr) {
                    if seen.insert(video.id.clone()) {
                        out.push(video);
                    }
                }
                return;
            }
            if let Some(lv) = map.get("lockupViewModel") {
                if let Some(video) = parse_lockup_video(lv) {
                    if seen.insert(video.id.clone()) {
                        out.push(video);
                    }
                }
                return;
            }
            for child in map.values() {
                walk_videos(child, out, seen);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                walk_videos(child, out, seen);
            }
        }
        _ => {}
    }
}

fn parse_channel_renderer(r: &Value) -> Option<YtChannel> {
    let id = r.get("channelId").and_then(Value::as_str)?;
    if !valid_channel_id(id) {
        return None;
    }
    let name = r.get("title").map(extract_text).unwrap_or_default();
    if name.is_empty() {
        return None;
    }
    let avatar = r.get("thumbnail").and_then(best_json_thumb).unwrap_or_default();
    let sub_raw = r
        .get("subscriberCountText")
        .map(extract_text)
        .unwrap_or_default();
    let video_raw = r
        .get("videoCountText")
        .map(extract_text)
        .unwrap_or_default();
    let handle = if sub_raw.starts_with('@') {
        Some(sub_raw.clone())
    } else if video_raw.starts_with('@') {
        Some(video_raw.clone())
    } else {
        None
    };
    let sub_text = if !video_raw.is_empty() && !video_raw.starts_with('@') {
        &video_raw
    } else if !sub_raw.is_empty() && !sub_raw.starts_with('@') {
        &sub_raw
    } else {
        ""
    };
    let subscriber_count = parse_compact_count(sub_text);
    let description = r
        .get("descriptionSnippet")
        .map(extract_text)
        .unwrap_or_default();
    let verified = r
        .get("ownerBadges")
        .and_then(Value::as_array)
        .is_some_and(|arr| {
            arr.iter().any(|b| {
                b.pointer("/metadataBadgeRenderer/style")
                    .and_then(Value::as_str)
                    .is_some_and(|s| s.contains("VERIFIED"))
            })
        });
    Some(YtChannel {
        id: id.to_owned(),
        name,
        handle,
        avatar,
        banner: String::new(),
        subscriber_count,
        video_count: None,
        description,
        verified,
    })
}

fn parse_video_renderer(r: &Value) -> Option<YtVideo> {
    let id = r.get("videoId").and_then(Value::as_str)?;
    if id.len() != 11 || !valid_id(id, 11) {
        return None;
    }
    let title = r.get("title").map(extract_text).unwrap_or_default();
    if title.is_empty() {
        return None;
    }
    let owner = r
        .get("ownerText")
        .or_else(|| r.get("longBylineText"))
        .or_else(|| r.get("shortBylineText"));
    let channel_name = owner
        .map(extract_text)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "YouTube".to_owned());
    let channel_id = owner
        .and_then(|o| o.pointer("/runs/0/navigationEndpoint/browseEndpoint/browseId"))
        .and_then(Value::as_str)
        .filter(|b| b.starts_with("UC"))
        .unwrap_or_default()
        .to_owned();
    let channel_avatar = r
        .pointer("/channelThumbnailSupportedRenderers/channelThumbnailWithLinkRenderer/thumbnail")
        .or_else(|| r.get("channelThumbnail"))
        .and_then(best_json_thumb)
        .unwrap_or_default();
    let channel_verified = r
        .get("ownerBadges")
        .and_then(Value::as_array)
        .is_some_and(|arr| {
            arr.iter().any(|b| {
                b.pointer("/metadataBadgeRenderer/style")
                    .and_then(Value::as_str)
                    .is_some_and(|s| s.contains("VERIFIED"))
            })
        });
    let thumbnail = r
        .get("thumbnail")
        .and_then(best_json_thumb)
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));
    let length_text = r.get("lengthText").map(extract_text).unwrap_or_default();
    let view_text = r
        .get("viewCountText")
        .or_else(|| r.get("shortViewCountText"))
        .map(extract_text)
        .unwrap_or_default();
    let published_text = r
        .get("publishedTimeText")
        .map(extract_text)
        .unwrap_or_default();
    let lower_v = view_text.to_lowercase();
    let lower_l = length_text.to_lowercase();
    let is_live = lower_v.contains("đang xem")
        || lower_v.contains("watching")
        || lower_l == "live"
        || lower_l == "trực tiếp"
        || r.get("badges")
            .and_then(Value::as_array)
            .is_some_and(|badges| {
                badges.iter().any(|b| {
                    b.pointer("/metadataBadgeRenderer/style")
                        .and_then(Value::as_str)
                        .is_some_and(|s| s.contains("LIVE"))
                })
            });
    Some(YtVideo {
        id: id.to_owned(),
        title,
        channel_id,
        channel_name,
        channel_avatar,
        channel_verified,
        thumbnail,
        duration: if is_live {
            0
        } else {
            parse_duration(&length_text)
        },
        view_count: parse_compact_count(&view_text),
        published_at: is_live.then(|| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs() as i64
        }),
        published_text,
        is_live,
    })
}

fn parse_lockup_video(l: &Value) -> Option<YtVideo> {
    let id = l.get("contentId").and_then(Value::as_str)?;
    if id.len() != 11 || !valid_id(id, 11) {
        return None;
    }
    let meta = l.pointer("/metadata/lockupMetadataViewModel")?;
    let title = meta.pointer("/title/content").and_then(Value::as_str)?.trim();
    if title.is_empty() {
        return None;
    }
    let rows = meta
        .pointer("/metadata/contentMetadataViewModel/metadataRows")
        .and_then(Value::as_array);
    let channel_name = rows
        .and_then(|r| r.first())
        .and_then(|r| r.pointer("/metadataParts/0/text/content"))
        .and_then(Value::as_str)
        .unwrap_or("YouTube")
        .to_owned();
    let channel_id = meta
        .pointer("/image/decoratedAvatarViewModel/rendererContext/commandContext/onTap/innertubeCommand/browseEndpoint/browseId")
        .and_then(Value::as_str)
        .filter(|b| b.starts_with("UC"))
        .unwrap_or_default()
        .to_owned();
    let channel_avatar = meta
        .pointer("/image/decoratedAvatarViewModel/avatar/avatarViewModel/image")
        .and_then(best_json_thumb)
        .unwrap_or_default();
    let thumbnail = l
        .pointer("/contentImage/thumbnailViewModel/image")
        .and_then(best_json_thumb)
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));
    let second_parts: Vec<String> = rows
        .and_then(|r| r.get(1))
        .and_then(|r| r.get("metadataParts"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|p| {
            p.pointer("/text/content")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .collect();
    let view_text = second_parts.first().cloned().unwrap_or_default();
    let published_text = second_parts.get(1).cloned().unwrap_or_default();
    let duration_text = find_first(l, "thumbnailBadgeViewModel")
        .and_then(|b| b.get("text"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let lower_v = view_text.to_lowercase();
    let lower_d = duration_text.to_lowercase();
    let is_live = lower_v.contains("đang xem")
        || lower_v.contains("watching")
        || lower_d == "live"
        || lower_d == "trực tiếp";
    Some(YtVideo {
        id: id.to_owned(),
        title: title.to_owned(),
        channel_id,
        channel_name,
        channel_avatar,
        channel_verified: false,
        thumbnail,
        duration: if is_live {
            0
        } else {
            parse_duration(duration_text)
        },
        view_count: parse_compact_count(&view_text),
        published_at: None,
        published_text,
        is_live,
    })
}

fn extract_text(v: &Value) -> String {
    if let Some(s) = v.get("simpleText").and_then(Value::as_str) {
        return s.to_owned();
    }
    if let Some(s) = v.get("content").and_then(Value::as_str) {
        return s.to_owned();
    }
    if let Some(runs) = v.get("runs").and_then(Value::as_array) {
        return runs
            .iter()
            .filter_map(|r| r.get("text").and_then(Value::as_str))
            .collect::<String>();
    }
    v.as_str().unwrap_or_default().to_owned()
}

fn best_json_thumb(v: &Value) -> Option<String> {
    let arr = v
        .get("thumbnails")
        .or_else(|| v.get("sources"))
        .and_then(Value::as_array)?;
    arr.iter()
        .filter_map(|t| {
            let url = t.get("url").and_then(Value::as_str)?;
            let fixed = if url.starts_with("//") {
                format!("https:{url}")
            } else {
                url.to_owned()
            };
            if fixed.len() > 2048 || !safe_artwork(&fixed) {
                return None;
            }
            let width = t.get("width").and_then(Value::as_u64).unwrap_or(0);
            Some((width, fixed))
        })
        .max_by_key(|(w, _)| *w)
        .map(|(_, url)| url)
}

fn parse_duration(raw: &str) -> u32 {
    let parts: Vec<u32> = raw
        .trim()
        .split(':')
        .filter_map(|p| p.trim().parse::<u32>().ok())
        .collect();
    match parts.as_slice() {
        [m, s] => m.saturating_mul(60).saturating_add(*s),
        [h, m, s] => h
            .saturating_mul(3600)
            .saturating_add(m.saturating_mul(60))
            .saturating_add(*s),
        _ => 0,
    }
}

fn parse_compact_count(raw: &str) -> Option<u64> {
    let lower = raw.replace('\u{a0}', " ").to_lowercase();
    if lower.trim().is_empty() {
        return None;
    }
    let start_idx = lower.find(|c: char| c.is_ascii_digit())?;
    let after_start = &lower[start_idx..];
    let num_len = after_start
        .find(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | ',')))
        .unwrap_or(after_start.len());
    let digits = &after_start[..num_len];
    if digits.is_empty() {
        return None;
    }
    let suffix = after_start[num_len..].trim();
    let first_tok = suffix
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim_matches(|c: char| !c.is_alphanumeric());
    let mult = match first_tok {
        "tỷ" | "b" | "bn" | "billion" => 1_000_000_000.0,
        "tr" | "triệu" | "m" | "million" => 1_000_000.0,
        "n" | "nghìn" | "ngàn" | "k" | "thousand" => 1_000.0,
        _ => 1.0,
    };
    let normalized = if mult > 1.0 {
        digits.replace(',', ".")
    } else {
        digits.replace([',', '.'], "")
    };
    normalized
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| (v * mult).round() as u64)
}

fn find_first<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(map) => {
            if let Some(found) = map.get(key) {
                return Some(found);
            }
            for child in map.values() {
                if let Some(found) = find_first(child, key) {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(arr) => arr.iter().find_map(|c| find_first(c, key)),
        _ => None,
    }
}

fn find_all<'a>(v: &'a Value, key: &str, out: &mut Vec<&'a Value>) {
    match v {
        Value::Object(map) => {
            if let Some(found) = map.get(key) {
                out.push(found);
            }
            for child in map.values() {
                find_all(child, key, out);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                find_all(child, key, out);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_storyboard_spec_highest_level() {
        let spec = "https://i.ytimg.com/sb/abc/storyboard3_L$L/$N.jpg?sqp=1|48#27#100#10#10#0#default#rs$A|160#90#25#5#5#5000#M$M#SIG99";
        let sb = parse_storyboard(spec).unwrap();
        assert_eq!(sb.width, 160);
        assert_eq!(sb.height, 90);
        assert_eq!(sb.count, 25);
        assert_eq!(sb.cols, 5);
        assert_eq!(sb.rows, 5);
        assert_eq!(sb.interval_ms, 5000);
        assert!(sb.url_template.contains("storyboard3_L1/M$M.jpg"));
        assert!(sb.url_template.contains("sigh=SIG99"));
    }

    #[test]
    fn parses_modern_comment_entities_and_sort_tokens() {
        let payload = json!({
            "onResponseReceivedEndpoints": [
                {
                    "reloadContinuationItemsCommand": {
                        "continuationItems": [
                            {
                                "commentsHeaderRenderer": {
                                    "countText": { "runs": [{ "text": "123 bình luận" }] },
                                    "sortMenu": {
                                        "sortFilterSubMenuRenderer": {
                                            "subMenuItems": [
                                                { "serviceEndpoint": { "continuationCommand": { "token": "TOP_TOK" } } },
                                                { "serviceEndpoint": { "continuationCommand": { "token": "NEW_TOK" } } }
                                            ]
                                        }
                                    }
                                }
                            },
                            {
                                "continuationItemRenderer": {
                                    "continuationEndpoint": { "continuationCommand": { "token": "MORE_TOK" } }
                                }
                            }
                        ]
                    }
                }
            ],
            "frameworkUpdates": {
                "entityBatchUpdate": {
                    "mutations": [
                        {
                            "payload": {
                                "commentEntityPayload": {
                                    "properties": {
                                        "commentId": "Ugx123",
                                        "content": { "content": "Nhạc hay quá!" },
                                        "publishedTime": "2 giờ trước"
                                    },
                                    "author": {
                                        "displayName": "@tester",
                                        "avatarThumbnailUrl": "https://yt3.ggpht.com/a.jpg",
                                        "isCreator": true
                                    },
                                    "toolbar": {
                                        "likeCountNotliked": "42",
                                        "replyCount": "3"
                                    }
                                }
                            }
                        }
                    ]
                }
            }
        });
        let page = parse_comments_payload(&payload);
        assert_eq!(page.comments.len(), 1);
        assert_eq!(page.comments[0].text, "Nhạc hay quá!");
        assert!(page.comments[0].is_owner);
        assert_eq!(page.comments[0].reply_count, 3);
        assert_eq!(page.top_token.as_deref(), Some("TOP_TOK"));
        assert_eq!(page.newest_token.as_deref(), Some("NEW_TOK"));
        assert_eq!(page.continuation.as_deref(), Some("MORE_TOK"));
    }

    #[test]
    fn parses_watch_next_chapters_and_recommended() {
        let next = json!({
            "contents": {
                "twoColumnWatchNextResults": {
                    "results": {
                        "results": {
                            "contents": [
                                {
                                    "videoPrimaryInfoRenderer": {
                                        "title": { "runs": [{ "text": "Bài test" }] },
                                        "viewCount": { "videoViewCountRenderer": { "viewCount": { "simpleText": "12.500 lượt xem" } } },
                                        "dateText": { "simpleText": "1 ngày trước" }
                                    }
                                },
                                {
                                    "videoSecondaryInfoRenderer": {
                                        "owner": {
                                            "videoOwnerRenderer": {
                                                "title": { "runs": [{ "text": "Kênh Test" }] },
                                                "navigationEndpoint": { "browseEndpoint": { "browseId": "UC_x5XG1OV2P6uZZ5FSM9Ttw" } },
                                                "subscriberCountText": { "simpleText": "1,2 Tr người đăng ký" }
                                            }
                                        },
                                        "attributedDescription": { "content": "Mô tả test" }
                                    }
                                }
                            ]
                        }
                    },
                    "secondaryResults": {
                        "secondaryResults": {
                            "results": [
                                {
                                    "compactVideoRenderer": {
                                        "videoId": "dQw4w9WgXcQ",
                                        "title": { "simpleText": "Clip gợi ý" },
                                        "longBylineText": { "runs": [{ "text": "Other" }] },
                                        "lengthText": { "simpleText": "3:33" }
                                    }
                                }
                            ]
                        }
                    }
                }
            },
            "engagementPanels": [
                {
                    "macroMarkersListItemRenderer": {
                        "title": { "simpleText": "Intro" },
                        "timeDescription": { "simpleText": "0:00" }
                    }
                },
                {
                    "macroMarkersListItemRenderer": {
                        "title": { "simpleText": "Chorus" },
                        "timeDescription": { "simpleText": "1:15" }
                    }
                }
            ]
        });
        let detail = parse_watch_next("7u4g483WTzw", &next).unwrap();
        assert_eq!(detail.title, "Bài test");
        assert_eq!(detail.view_count, 12500);
        assert_eq!(detail.chapters.len(), 2);
        assert_eq!(detail.chapters[1].position, 75);
        assert_eq!(detail.recommended.len(), 1);
        assert_eq!(detail.recommended[0].id, "dQw4w9WgXcQ");
    }

    #[test]
    fn storyboard_uses_valid_separator_and_rejects_zero_or_unsafe_urls() {
        let no_query = "https://i.ytimg.com/sb/abc/storyboard$L_L$M.jpg|160#90#10#5#5#5000#M$M#SIG";
        let sb = parse_storyboard(no_query).expect("valid storyboard without query");
        assert!(sb.url_template.contains("?sigh=SIG"));
        assert!(!sb.url_template.contains("&sigh="));

        let with_query = "https://i.ytimg.com/sb/abc/storyboard$L.jpg?sqp=1|160#90#10#5#5#5000#M$M#SIG2";
        let sb2 = parse_storyboard(with_query).expect("valid storyboard with query");
        assert!(sb2.url_template.contains("&sigh=SIG2"));

        let zero_dim = "https://i.ytimg.com/sb/abc/storyboard$L.jpg|0#90#10#5#5#5000#M$M#SIG";
        assert!(parse_storyboard(zero_dim).is_none());
        let unsafe_url = "https://i.ytimg.com/sb/abc/storyboard$L.jpg|160#90#10#5#5#5000#M$M#SIG\")";
        assert!(parse_storyboard(unsafe_url).is_none());
    }
}
