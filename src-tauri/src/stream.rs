use std::{
    collections::{HashMap, HashSet, VecDeque},
    fmt::Write as _,
    sync::{
        atomic::{AtomicU8, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue, RANGE},
    Client, StatusCode,
};
use rustypipe::{
    client::RustyPipe,
    model::{AudioStream, VideoFormat, VideoStream},
};
use serde::Serialize;
use serde_json::Value;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    process::Command,
    sync::Mutex,
};

use crate::jsc;
use crate::live_hls::LiveHlsTokens;
use crate::model::{soundcloud_id, valid_id, AppError, Result};
use crate::soundcloud::SoundCloud;
use crate::yt_innertube::{self, YtStoryboard};
use crate::yt_services;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StreamBackendMode {
    Auto,
    YtdlpFirst,
    InnertubeFirst,
}

impl StreamBackendMode {
    fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::YtdlpFirst,
            2 => Self::InnertubeFirst,
            _ => Self::Auto,
        }
    }
    fn to_u8(self) -> u8 {
        match self {
            Self::Auto => 0,
            Self::YtdlpFirst => 1,
            Self::InnertubeFirst => 2,
        }
    }
}

static STREAM_BACKEND_MODE: AtomicU8 = AtomicU8::new(2);

pub fn current_stream_backend_mode() -> StreamBackendMode {
    StreamBackendMode::from_u8(STREAM_BACKEND_MODE.load(Ordering::Relaxed))
}

pub fn set_stream_backend_mode(mode: StreamBackendMode) {
    STREAM_BACKEND_MODE.store(mode.to_u8(), Ordering::Relaxed);
}

const STREAM_TTL: Duration = Duration::from_secs(3 * 60 * 60);
const SC_STREAM_TTL: Duration = Duration::from_secs(45 * 60);
const VIDEO_TTL: Duration = Duration::from_secs(2 * 60 * 60);
const VISITOR_DATA_TTL: Duration = Duration::from_secs(30 * 60);
const DEFAULT_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const VISIONOS_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const VISIONOS_CLIENT_VERSION: &str = "1.02";
const ANDROID_VR_UA: &str = "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
const ANDROID_VR_VERSION: &str = "1.65.10";
const IOS_UA: &str = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
const IOS_VERSION: &str = "20.10.4";
const TV_PLAYER_UA: &str = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/25.lts.30.1034943-gold (unlike Gecko), Unknown_TV_Unknown_0/Unknown (Unknown, Unknown)";
const TV_PLAYER_VERSION: &str = "7.20251120.13.00";

#[derive(Clone)]
struct CachedStream {
    url: String,
    headers: Vec<(String, String)>,
    mime_type: String,
    expires_at: Instant,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSubtitle {
    pub lang: String,
    pub label: String,
    pub url: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoPlayback {
    pub kind: String,
    pub url: String,
    pub subtitles: Vec<VideoSubtitle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loudness_db: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub storyboard: Option<YtStoryboard>,
}

#[derive(Clone)]
enum VideoSource {
    Hls {
        master_url: String,
        headers: Vec<(String, String)>,
    },
    Dash {
        mpd_xml: String,
        tracks: HashMap<u32, CachedStream>,
    },
    Direct {
        stream: CachedStream,
    },
}

#[derive(Clone)]
struct CachedVideo {
    source: VideoSource,
    subtitles: Vec<VideoSubtitle>,
    loudness_db: Option<f64>,
    storyboard: Option<YtStoryboard>,
    expires_at: Instant,
}

struct TokenVault {
    next_id: u64,
    order: VecDeque<String>,
    map: HashMap<String, (String, Vec<(String, String)>)>,
    reverse: HashMap<(String, Vec<(String, String)>), String>,
    live: LiveHlsTokens,
}

impl TokenVault {
    fn new() -> Self {
        Self {
            next_id: 1,
            order: VecDeque::new(),
            map: HashMap::new(),
            reverse: HashMap::new(),
            live: LiveHlsTokens::default(),
        }
    }

    fn insert(&mut self, url: String, headers: Vec<(String, String)>) -> String {
        let key = (url, headers);
        if let Some(existing) = self.reverse.get(&key) {
            return existing.clone();
        }
        let id = format!("t{}", self.next_id);
        self.next_id = self.next_id.wrapping_add(1);
        self.order.push_back(id.clone());
        self.reverse.insert(key.clone(), id.clone());
        self.map.insert(id.clone(), key);
        while self.order.len() > 48_000 {
            if let Some(old) = self.order.pop_front() {
                if let Some(removed) = self.map.remove(&old) {
                    if self.reverse.get(&removed).is_some_and(|t| t == &old) {
                        self.reverse.remove(&removed);
                    }
                }
            }
        }
        id
    }

    fn get(&self, token: &str) -> Option<(String, Vec<(String, String)>)> {
        self.map.get(token).cloned()
    }
}

#[derive(Clone)]
struct ProxyState {
    port: u16,
    http: Client,
    family_http: Arc<Mutex<Option<(yt_services::IpFamily, Client)>>>,
    yt: RustyPipe,
    sc: Arc<SoundCloud>,
    cache: Arc<Mutex<HashMap<String, CachedStream>>>,
    sc_cache: Arc<Mutex<HashMap<String, CachedStream>>>,
    video_cache: Arc<Mutex<HashMap<String, CachedVideo>>>,
    prefetch_inflight: Arc<Mutex<HashSet<String>>>,
    visitor_data: Arc<Mutex<Option<(String, Instant)>>>,
    tokens: Arc<Mutex<TokenVault>>,
}

pub struct StreamProxy {
    port: u16,
    state: ProxyState,
}

impl StreamProxy {
    #[cfg(target_os = "android")]
    pub fn owns_video_url(&self, vid: &str, kind: &str, url: &str) -> bool {
        let path = match kind {
            "hls" => format!("/video-hls/{vid}/master.m3u8"),
            "dash" => format!("/video-dash/{vid}.mpd"),
            "direct" => format!("/video-direct/{vid}"),
            _ => return false,
        };
        url == format!("http://127.0.0.1:{}{path}", self.port)
    }
    pub fn start(yt: RustyPipe, sc: Arc<SoundCloud>) -> std::io::Result<Self> {
        let std_listener = std::net::TcpListener::bind("127.0.0.1:0")?;
        std_listener.set_nonblocking(true)?;
        let port = std_listener.local_addr()?.port();

        let http = Client::builder()
            .connect_timeout(Duration::from_secs(12))
            .read_timeout(Duration::from_secs(25))
            .build()
            .map_err(std::io::Error::other)?;

        let state = ProxyState {
            port,
            http,
            family_http: Arc::new(Mutex::new(None)),
            yt,
            sc,
            cache: Arc::new(Mutex::new(HashMap::new())),
            sc_cache: Arc::new(Mutex::new(HashMap::new())),
            video_cache: Arc::new(Mutex::new(HashMap::new())),
            prefetch_inflight: Arc::new(Mutex::new(HashSet::new())),
            visitor_data: Arc::new(Mutex::new(None)),
            tokens: Arc::new(Mutex::new(TokenVault::new())),
        };

        let task_state = state.clone();
        tauri::async_runtime::spawn(async move {
            let Ok(listener) = TcpListener::from_std(std_listener) else {
                return;
            };
            loop {
                let Ok((socket, _)) = listener.accept().await else {
                    continue;
                };
                let conn_state = task_state.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = handle_connection(socket, conn_state).await;
                });
            }
        });

        Ok(Self { port, state })
    }

    pub async fn resolve_and_url(&self, vid: &str) -> Result<String> {
        resolve_stream(&self.state, vid, false).await?;
        Ok(format!("http://127.0.0.1:{}/stream/{vid}", self.port))
    }

    #[cfg(target_os = "android")]
    pub fn lazy_audio_url(&self, vid: &str) -> String {
        format!("http://127.0.0.1:{}/stream/{vid}", self.port)
    }

    pub async fn resolve_soundcloud_hls_url(&self, sc_id: &str) -> Result<String> {
        resolve_sc_stream(&self.state, sc_id, false).await?;
        Ok(format!(
            "http://127.0.0.1:{}/sc-hls/{sc_id}/master.m3u8",
            self.port
        ))
    }

    #[cfg(target_os = "android")]
    pub fn lazy_soundcloud_url(&self, sc_id: &str) -> String {
        format!("http://127.0.0.1:{}/sc-hls/{sc_id}/master.m3u8", self.port)
    }

    pub async fn resolve_video_playback(&self, vid: &str, live: bool, refresh: bool) -> Result<VideoPlayback> {
        if vid.len() != 11 || !valid_id(vid, 11) {
            return Err(AppError::InvalidInput);
        }
        if live {
            self.state.tokens.lock().await.live.mark_live(vid);
        }
        let resolved = resolve_video(&self.state, vid, refresh).await?;
        let (kind, url) = match &resolved.source {
            VideoSource::Hls { .. } => (
                "hls".to_owned(),
                format!("http://127.0.0.1:{}/video-hls/{vid}/master.m3u8", self.port),
            ),
            VideoSource::Dash { .. } => (
                "dash".to_owned(),
                format!("http://127.0.0.1:{}/video-dash/{vid}.mpd", self.port),
            ),
            VideoSource::Direct { .. } => (
                "direct".to_owned(),
                format!("http://127.0.0.1:{}/video-direct/{vid}", self.port),
            ),
        };
        Ok(VideoPlayback {
            kind,
            url,
            subtitles: resolved.subtitles,
            loudness_db: resolved.loudness_db,
            storyboard: resolved.storyboard,
        })
    }

    pub async fn prefetch_video(&self, vid: &str, live: bool) {
        if vid.len() != 11 || !valid_id(vid, 11) {
            return;
        }
        {
            let guard = self.state.video_cache.lock().await;
            if guard.get(vid).is_some_and(|e| e.expires_at > Instant::now()) {
                return;
            }
        }
        {
            let mut inflight = self.state.prefetch_inflight.lock().await;
            if !inflight.insert(vid.to_owned()) {
                return;
            }
        }
        let state = self.state.clone();
        let vid_owned = vid.to_owned();
        if live {
            state.tokens.lock().await.live.mark_live(&vid_owned);
        }
        tauri::async_runtime::spawn(async move {
            let _ = resolve_video(&state, &vid_owned, false).await;
            state.prefetch_inflight.lock().await.remove(&vid_owned);
        });
    }

    pub async fn reset_family_http(&self) {
        *self.state.family_http.lock().await = None;
    }
}

async fn active_http(state: &ProxyState) -> Client {
    let family = yt_services::current_ip_family();
    if family == yt_services::IpFamily::Auto {
        return state.http.clone();
    }
    let mut guard = state.family_http.lock().await;
    if let Some((f, ref c)) = *guard {
        if f == family {
            return c.clone();
        }
    }
    if let Ok(client) = yt_services::build_http_client(
        Duration::from_secs(12),
        Duration::from_secs(25),
        family,
    ) {
        *guard = Some((family, client.clone()));
        return client;
    }
    state.http.clone()
}

fn guess_mime(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "m4a" | "mp4" => "audio/mp4",
        "webm" => "audio/webm",
        "opus" | "ogg" => "audio/ogg",
        "mp3" => "audio/mpeg",
        _ => "audio/mp4",
    }
}

fn parse_headers(obj: Option<&serde_json::Map<String, Value>>) -> Vec<(String, String)> {
    let mut headers = Vec::new();
    if let Some(map) = obj {
        for (k, v) in map {
            if let Some(val) = v.as_str() {
                headers.push((k.clone(), val.to_owned()));
            }
        }
    }
    if headers.is_empty() {
        headers.push(("User-Agent".to_owned(), DEFAULT_UA.to_owned()));
    }
    headers
}

fn build_header_map(list: &[(String, String)], range_header: Option<&str>) -> HeaderMap {
    let mut headers = HeaderMap::new();
    for (k, v) in list {
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            headers.insert(name, val);
        }
    }
    if let Some(range) = range_header {
        if let Ok(val) = HeaderValue::from_str(range) {
            headers.insert(RANGE, val);
        }
    }
    headers
}

async fn run_ytdlp_json(vid: &str, extra_args: &[&str]) -> Option<Value> {
    let watch_url = format!("https://www.youtube.com/watch?v={vid}");
    let js_args = jsc::ytdlp_runtime_args();
    let mut attempt_family = yt_services::current_ip_family();

    for attempt in 0..2 {
        let mut cmd = Command::new("yt-dlp");
        cmd.args(["--no-warnings", "--no-playlist", "--skip-download", "--no-cache-dir"]);
        match attempt_family {
            yt_services::IpFamily::Ipv4 => {
                cmd.arg("--force-ipv4");
            }
            yt_services::IpFamily::Ipv6 => {
                cmd.arg("--force-ipv6");
            }
            yt_services::IpFamily::Auto => {}
        }
        cmd.args(&js_args);
        cmd.args(extra_args);
        cmd.args(["--dump-single-json", &watch_url]);
        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        cmd.kill_on_drop(true);
        let output = tokio::time::timeout(Duration::from_secs(22), cmd.output())
            .await
            .ok()?
            .ok()?;
        if output.status.success() {
            return serde_json::from_slice(&output.stdout).ok();
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        if attempt == 0 && yt_services::is_bot_check_error(&stderr) {
            if let Some(next_family) = yt_services::switch_ip_family_for_bot_check() {
                attempt_family = next_family;
                continue;
            }
        }
        return None;
    }
    None
}

async fn resolve_via_ytdlp(vid: &str) -> Option<CachedStream> {
    let json = run_ytdlp_json(
        vid,
        &["-f", "bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio/best"],
    )
    .await?;
    let mut target_url = json.get("url").and_then(Value::as_str).map(str::to_owned);
    let mut ext = json
        .get("ext")
        .and_then(Value::as_str)
        .unwrap_or("m4a")
        .to_owned();
    let mut headers_obj = json.get("http_headers").and_then(Value::as_object);

    if target_url.is_none() {
        if let Some(formats) = json.get("requested_formats").and_then(Value::as_array) {
            for fmt in formats {
                if fmt.get("acodec").and_then(Value::as_str) != Some("none") {
                    if let Some(u) = fmt.get("url").and_then(Value::as_str) {
                        target_url = Some(u.to_owned());
                        if let Some(e) = fmt.get("ext").and_then(Value::as_str) {
                            ext = e.to_owned();
                        }
                        if let Some(h) = fmt.get("http_headers").and_then(Value::as_object) {
                            headers_obj = Some(h);
                        }
                        break;
                    }
                }
            }
        }
    }

    let url = target_url?;
    Some(CachedStream {
        url,
        headers: parse_headers(headers_obj),
        mime_type: guess_mime(&ext).to_owned(),
        expires_at: Instant::now() + STREAM_TTL,
    })
}

fn score_audio_format(itag: u64, mime_lower: &str, bitrate: u64, audio_prio: u64) -> u64 {
    let lang_bonus = audio_prio.saturating_mul(10_000_000_000u64);
    let codec_bonus = if itag == 251
        || (mime_lower.starts_with("audio/webm") && mime_lower.contains("opus") && bitrate >= 110_000)
    {
        2_000_000_000u64
    } else if itag == 140
        || (mime_lower.starts_with("audio/mp4") && mime_lower.contains("mp4a.40.2") && bitrate >= 100_000)
    {
        1_500_000_000u64
    } else if mime_lower.starts_with("audio/webm") {
        800_000_000u64
    } else if mime_lower.starts_with("audio/mp4") {
        600_000_000u64
    } else {
        0
    };
    lang_bonus + codec_bonus + bitrate
}

fn pick_rustypipe_audio(streams: &[AudioStream]) -> Option<&AudioStream> {
    streams
        .iter()
        .filter(|s| !s.url.is_empty())
        .max_by_key(|s| {
            let lower = s.mime.to_ascii_lowercase();
            score_audio_format(s.itag as u64, &lower, u64::from(s.bitrate), 100)
        })
}

async fn resolve_via_rustypipe(yt: &RustyPipe, vid: &str) -> Option<CachedStream> {
    let player = tokio::time::timeout(Duration::from_secs(12), yt.query().player(vid))
        .await
        .ok()?
        .ok()?;
    let stream = pick_rustypipe_audio(&player.audio_streams)?;
    let mime = if stream.mime.is_empty() {
        "audio/mp4".to_owned()
    } else {
        stream.mime.clone()
    };
    Some(CachedStream {
        url: stream.url.clone(),
        headers: vec![("User-Agent".to_owned(), DEFAULT_UA.to_owned())],
        mime_type: mime,
        expires_at: Instant::now() + STREAM_TTL,
    })
}

fn extract_visitor_data(html: &str) -> Option<String> {
    for marker in [r#""VISITOR_DATA":""#, r#""visitorData":""#] {
        if let Some(start) = html.find(marker) {
            let rest = &html[start + marker.len()..];
            if let Some(end) = rest.find('"') {
                let candidate = &rest[..end];
                if !candidate.is_empty()
                    && candidate.len() <= 512
                    && candidate
                        .bytes()
                        .all(|b| b.is_ascii_graphic() && b != b'"' && b != b'\\')
                {
                    return Some(candidate.to_owned());
                }
            }
        }
    }
    None
}

async fn fetch_watch_visitor_data(http: &Client, vid: &str) -> Option<String> {
    let url = format!("https://www.youtube.com/watch?v={vid}");
    let resp = tokio::time::timeout(
        Duration::from_secs(10),
        http.get(&url)
            .header("User-Agent", DEFAULT_UA)
            .header("Accept-Language", "vi-VN,vi;q=0.9,en-US;q=0.8")
            .send(),
    )
    .await
    .ok()?
    .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let html = tokio::time::timeout(Duration::from_secs(10), resp.text())
        .await
        .ok()?
        .ok()?;
    extract_visitor_data(&html)
}

fn is_valid_visitor_data(candidate: &str) -> bool {
    !candidate.is_empty()
        && candidate.len() <= 512
        && candidate
            .bytes()
            .all(|b| b.is_ascii_graphic() && b != b'"' && b != b'\\')
}

async fn fetch_innertube_visitor_data(http: &Client) -> Option<String> {
    let body = serde_json::json!({
        "context": {
            "client": {
                "clientName": "WEB",
                "clientVersion": "2.20260708.00.00",
                "hl": "vi",
                "gl": "VN"
            }
        }
    });
    let resp = tokio::time::timeout(
        Duration::from_secs(8),
        http.post("https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false")
            .header("Content-Type", "application/json")
            .header("User-Agent", DEFAULT_UA)
            .json(&body)
            .send(),
    )
    .await
    .ok()?
    .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let json = tokio::time::timeout(Duration::from_secs(8), resp.json::<Value>())
        .await
        .ok()?
        .ok()?;
    let vd = json
        .pointer("/responseContext/visitorData")
        .and_then(Value::as_str)?;
    is_valid_visitor_data(vd).then(|| vd.to_owned())
}

async fn get_visitor_data(state: &ProxyState, vid: &str, force_refresh: bool) -> Option<String> {
    if !force_refresh {
        let guard = state.visitor_data.lock().await;
        if let Some((vd, expires_at)) = guard.as_ref() {
            if *expires_at > Instant::now() {
                return Some(vd.clone());
            }
        }
    }
    let http = active_http(state).await;
    let fresh = match fetch_innertube_visitor_data(&http).await {
        Some(vd) => Some(vd),
        None => fetch_watch_visitor_data(&http, vid).await,
    }?;
    let mut guard = state.visitor_data.lock().await;
    *guard = Some((fresh.clone(), Instant::now() + VISITOR_DATA_TTL));
    Some(fresh)
}

fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let trimmed = header_val.trim();
    let (_, total_str) = trimmed.rsplit_once('/')?;
    if total_str == "*" {
        return None;
    }
    total_str.trim().parse::<u64>().ok()
}

async fn probe_seekable_range(
    http: &Client,
    url: &str,
    headers: &[(String, String)],
    known_len: Option<u64>,
) -> bool {
    let hdrs = build_header_map(headers, Some("bytes=0-255"));
    let Ok(Ok(resp)) =
        tokio::time::timeout(Duration::from_secs(6), http.get(url).headers(hdrs).send()).await
    else {
        return false;
    };
    if !resp.status().is_success() && resp.status() != StatusCode::PARTIAL_CONTENT {
        return false;
    }
    let total = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_content_range_total)
        .or(known_len);
    drop(resp);

    // Reject clients (e.g. ANDROID_VR / plain IOS) that allow bytes=0-255
    // but return HTTP 403 Forbidden beyond ~1.0–1.1 MB.
    if let Some(len) = total {
        if len > 2_500_000 {
            let mid = (len / 2).max(2_200_000).min(len.saturating_sub(256));
            let range = format!("bytes={mid}-{}", mid + 255);
            let mid_hdrs = build_header_map(headers, Some(&range));
            let Ok(Ok(mid_resp)) = tokio::time::timeout(
                Duration::from_secs(6),
                http.get(url).headers(mid_hdrs).send(),
            )
            .await
            else {
                return false;
            };
            if !mid_resp.status().is_success() && mid_resp.status() != StatusCode::PARTIAL_CONTENT {
                return false;
            }
        }
    }
    true
}

async fn probe_hls_ok(http: &Client, url: &str, headers: &[(String, String)]) -> bool {
    let hdrs = build_header_map(headers, None);
    let Ok(Ok(resp)) =
        tokio::time::timeout(Duration::from_secs(6), http.get(url).headers(hdrs).send()).await
    else {
        return false;
    };
    if !resp.status().is_success() {
        return false;
    }
    let Ok(Ok(text)) = tokio::time::timeout(Duration::from_secs(6), resp.text()).await else {
        return false;
    };
    text.contains("#EXTM3U")
        && (text.contains("#EXT-X-STREAM-INF:") || text.contains("#EXTINF:"))
}

async fn probe_audio_range(
    http: &Client,
    url: &str,
    headers: &[(String, String)],
    known_len: Option<u64>,
) -> bool {
    probe_seekable_range(http, url, headers, known_len).await
}

fn visionos_headers() -> Vec<(String, String)> {
    vec![
        ("User-Agent".to_owned(), VISIONOS_UA.to_owned()),
        ("Origin".to_owned(), "https://www.youtube.com".to_owned()),
        ("Referer".to_owned(), "https://www.youtube.com/".to_owned()),
    ]
}

fn json_u64(v: &Value) -> Option<u64> {
    v.as_u64()
        .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
}

fn parse_visionos_captions(json: &Value) -> Vec<(String, String, String)> {
    let Some(tracks) = json
        .pointer("/captions/playerCaptionsTracklistRenderer/captionTracks")
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    let mut ranked: Vec<(u8, usize, String, String, String)> = tracks
        .iter()
        .enumerate()
        .filter_map(|(idx, c)| {
            let url = c.get("baseUrl").and_then(Value::as_str)?.trim();
            if url.is_empty() || !url.starts_with("https://") {
                return None;
            }
            let lang = c
                .get("languageCode")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_owned();
            let label = c
                .pointer("/name/simpleText")
                .and_then(Value::as_str)
                .or_else(|| c.pointer("/name/runs/0/text").and_then(Value::as_str))
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(if lang.is_empty() { "Subtitles" } else { &lang })
                .trim()
                .to_owned();
            let lower = lang.to_ascii_lowercase();
            let prio = if lower == "vi" {
                0
            } else if lower.starts_with("vi") {
                1
            } else if lower == "en" {
                2
            } else if lower.starts_with("en") {
                3
            } else {
                4
            };
            Some((prio, idx, url.to_owned(), lang, label))
        })
        .collect();
    ranked.sort_by_key(|(prio, idx, _, _, _)| (*prio, *idx));
    ranked
        .into_iter()
        .take(6)
        .map(|(_, _, url, lang, label)| (url, lang, label))
        .collect()
}

fn audio_track_priority(fmt: &Value) -> u64 {
    let Some(track) = fmt.get("audioTrack") else {
        return 100;
    };
    let is_auto_dub = track
        .get("isAutoDubbed")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let is_default = track
        .get("audioIsDefault")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let id = track.get("id").and_then(Value::as_str).unwrap_or("");
    let name = track
        .get("displayName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_lowercase();
    let is_original = !is_auto_dub
        && (id.ends_with(".4") || name.contains("original") || name.contains("gốc"));
    if is_original {
        300
    } else if is_default && !is_auto_dub {
        250
    } else if !is_auto_dub {
        150
    } else {
        10
    }
}

fn build_visionos_dash_mpd(
    port: u16,
    vid: &str,
    duration_s: u32,
    adaptive_formats: &[Value],
    headers: &[(String, String)],
) -> Option<(String, HashMap<u32, CachedStream>, String, Option<u64>, Option<(String, Option<u64>)>)> {
    struct DashFmt {
        itag: u32,
        url: String,
        codecs: String,
        bitrate: u64,
        audio_prio: u64,
        width: u64,
        height: u64,
        fps: u64,
        content_len: Option<u64>,
        init_start: u64,
        init_end: u64,
        idx_start: u64,
        idx_end: u64,
    }

    let mut mp4_videos = Vec::new();
    let mut webm_videos = Vec::new();
    let mut mp4_audios = Vec::new();
    let mut webm_audios = Vec::new();

    for fmt in adaptive_formats {
        let Some(url) = fmt.get("url").and_then(Value::as_str).filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(itag) = fmt.get("itag").and_then(Value::as_u64).map(|v| v as u32) else {
            continue;
        };
        let Some(mime_raw) = fmt.get("mimeType").and_then(Value::as_str) else {
            continue;
        };
        let Some(init_start) = fmt.pointer("/initRange/start").and_then(json_u64) else {
            continue;
        };
        let Some(init_end) = fmt.pointer("/initRange/end").and_then(json_u64) else {
            continue;
        };
        let Some(idx_start) = fmt.pointer("/indexRange/start").and_then(json_u64) else {
            continue;
        };
        let Some(idx_end) = fmt.pointer("/indexRange/end").and_then(json_u64) else {
            continue;
        };
        let lower = mime_raw.to_ascii_lowercase();
        let bitrate = fmt.get("bitrate").and_then(json_u64).unwrap_or(0);

        if lower.starts_with("video/") {
            let height = fmt.get("height").and_then(json_u64).unwrap_or(0);
            if height == 0 || height > 1440 {
                continue;
            }
            let transfer = fmt
                .pointer("/colorInfo/transferCharacteristics")
                .and_then(Value::as_str)
                .unwrap_or("");
            if transfer.contains("SMPTEST2084") || transfer.contains("ARIB_STD_B67") {
                continue;
            }
            let item = DashFmt {
                itag,
                url: url.to_owned(),
                codecs: extract_codecs(
                    mime_raw,
                    if lower.starts_with("video/mp4") {
                        "avc1.4d401f"
                    } else {
                        "vp9"
                    },
                ),
                bitrate: bitrate.max(100_000),
                audio_prio: 0,
                width: fmt.get("width").and_then(json_u64).unwrap_or(0),
                height,
                fps: fmt.get("fps").and_then(json_u64).unwrap_or(30).max(24),
                content_len: fmt.get("contentLength").and_then(json_u64),
                init_start,
                init_end,
                idx_start,
                idx_end,
            };
            if lower.starts_with("video/mp4") {
                mp4_videos.push(item);
            } else if lower.starts_with("video/webm") {
                webm_videos.push(item);
            }
        } else if lower.starts_with("audio/") {
            let item = DashFmt {
                itag,
                url: url.to_owned(),
                codecs: extract_codecs(
                    mime_raw,
                    if lower.starts_with("audio/mp4") {
                        "mp4a.40.2"
                    } else {
                        "opus"
                    },
                ),
                bitrate: bitrate.max(48_000),
                audio_prio: audio_track_priority(fmt),
                width: 0,
                height: 0,
                fps: 0,
                content_len: fmt.get("contentLength").and_then(json_u64),
                init_start,
                init_end,
                idx_start,
                idx_end,
            };
            if lower.starts_with("audio/mp4") {
                mp4_audios.push(item);
            } else if lower.starts_with("audio/webm") {
                webm_audios.push(item);
            }
        }
    }

    if mp4_videos.is_empty() && webm_videos.is_empty() {
        return None;
    }
    let filter_best_audio = |mut list: Vec<DashFmt>| -> Vec<DashFmt> {
        let Some(max_prio) = list.iter().map(|a| a.audio_prio).max() else {
            return list;
        };
        list.retain(|a| a.audio_prio == max_prio);
        if list.iter().any(|a| a.bitrate >= 100_000) {
            list.retain(|a| a.bitrate >= 80_000);
        }
        list
    };
    mp4_audios = filter_best_audio(mp4_audios);
    webm_audios = filter_best_audio(webm_audios);
    let has_hi_opus = webm_audios.iter().any(|a| a.bitrate >= 110_000);
    let (a_mime, a_list) = if has_hi_opus {
        ("audio/webm", webm_audios)
    } else if !mp4_audios.is_empty() {
        ("audio/mp4", mp4_audios)
    } else if !webm_audios.is_empty() {
        ("audio/webm", webm_audios)
    } else {
        return None;
    };
    let probe_audio_url = a_list.first()?.url.clone();
    let probe_audio_len = a_list.first()?.content_len;
    let probe_video = mp4_videos
        .iter()
        .chain(webm_videos.iter())
        .max_by_key(|v| (v.height, v.bitrate))
        .map(|v| (v.url.clone(), v.content_len));

    let dur = duration_s.max(1);
    let mut tracks = HashMap::new();
    let mut xml = String::new();
    let _ = writeln!(
        xml,
        r#"<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT{dur}S" minBufferTime="PT1.5S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
  <Period id="0" duration="PT{dur}S">"#
    );

    for (set_id, mime_type, list) in [
        (0, "video/mp4", mp4_videos),
        (1, "video/webm", webm_videos),
    ] {
        if list.is_empty() {
            continue;
        }
        let _ = writeln!(
            xml,
            r#"    <AdaptationSet id="{set_id}" contentType="video" mimeType="{mime_type}" subsegmentAlignment="true">"#
        );
        for v in list {
            let codecs = xml_escape(&v.codecs);
            let base = format!("http://127.0.0.1:{port}/video-media/{vid}/{}", v.itag);
            let _ = writeln!(
                xml,
                r#"      <Representation id="{}" bandwidth="{}" width="{}" height="{}" frameRate="{}" codecs="{}">
        <BaseURL>{}</BaseURL>
        <SegmentBase indexRange="{}-{}">
          <Initialization range="{}-{}"/>
        </SegmentBase>
      </Representation>"#,
                v.itag, v.bitrate, v.width, v.height, v.fps, codecs, base,
                v.idx_start, v.idx_end, v.init_start, v.init_end
            );
            tracks.insert(
                v.itag,
                CachedStream {
                    url: v.url,
                    headers: headers.to_vec(),
                    mime_type: mime_type.to_owned(),
                    expires_at: Instant::now() + VIDEO_TTL,
                },
            );
        }
        xml.push_str("    </AdaptationSet>\n");
    }

    let _ = writeln!(
        xml,
        r#"    <AdaptationSet id="2" contentType="audio" mimeType="{a_mime}" subsegmentAlignment="true">"#
    );
    for a in a_list {
        let codecs = xml_escape(&a.codecs);
        let base = format!("http://127.0.0.1:{port}/video-media/{vid}/{}", a.itag);
        let _ = writeln!(
            xml,
            r#"      <Representation id="{}" bandwidth="{}" codecs="{}">
        <BaseURL>{}</BaseURL>
        <SegmentBase indexRange="{}-{}">
          <Initialization range="{}-{}"/>
        </SegmentBase>
      </Representation>"#,
            a.itag, a.bitrate, codecs, base, a.idx_start, a.idx_end, a.init_start, a.init_end
        );
        tracks.insert(
            a.itag,
            CachedStream {
                url: a.url,
                headers: headers.to_vec(),
                mime_type: a_mime.to_owned(),
                expires_at: Instant::now() + VIDEO_TTL,
            },
        );
    }
    xml.push_str("    </AdaptationSet>\n  </Period>\n</MPD>\n");
    Some((xml, tracks, probe_audio_url, probe_audio_len, probe_video))
}

async fn fetch_visionos_player(
    state: &ProxyState,
    vid: &str,
    force_refresh_visitor: bool,
) -> Option<(Value, Vec<(String, String)>)> {
    let visitor_data = get_visitor_data(state, vid, force_refresh_visitor).await;
    let body = serde_json::json!({
        "context": {
            "client": {
                "clientName": "VISIONOS",
                "clientVersion": VISIONOS_CLIENT_VERSION,
                "deviceMake": "Apple",
                "deviceModel": "RealityDevice17,1",
                "osName": "visionOS",
                "osVersion": "26.5.23O471",
                "hl": "vi",
                "gl": "VN"
            }
        },
        "videoId": vid,
        "contentCheckOk": true,
        "racyCheckOk": true
    });

    for attempt in 0..2 {
        let http = active_http(state).await;
        let mut req = http
            .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
            .header("Content-Type", "application/json")
            .header("User-Agent", VISIONOS_UA)
            .header("Origin", "https://www.youtube.com")
            .header("Referer", "https://www.youtube.com/")
            .header("X-YouTube-Client-Name", "101")
            .header("X-YouTube-Client-Version", VISIONOS_CLIENT_VERSION);
        if let Some(ref vd) = visitor_data {
            req = req.header("X-Goog-Visitor-Id", vd);
        }

        let Ok(Ok(resp)) = tokio::time::timeout(Duration::from_secs(10), req.json(&body).send()).await
        else {
            return None;
        };
        if !resp.status().is_success() {
            return None;
        }
        let Ok(Ok(json)) = tokio::time::timeout(Duration::from_secs(10), resp.json::<Value>()).await
        else {
            return None;
        };
        let status = json
            .pointer("/playabilityStatus/status")
            .and_then(Value::as_str)
            .unwrap_or("");
        if status == "OK" {
            return Some((json, visionos_headers()));
        }
        let reason = json
            .pointer("/playabilityStatus/reason")
            .and_then(Value::as_str)
            .unwrap_or("");
        if attempt == 0 && yt_services::is_bot_check_error(reason) {
            if yt_services::switch_ip_family_for_bot_check().is_some() {
                continue;
            }
        }
        *state.visitor_data.lock().await = None;
        return None;
    }
    None
}

fn extract_loudness_db(json: &Value) -> Option<f64> {
    if let Some(lufs) = json
        .pointer("/playerConfig/audioConfig/perceptualLoudnessDb")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite() && (-70.0..=5.0).contains(v))
    {
        return Some(lufs);
    }

    let rel_db = json
        .pointer("/playerConfig/audioConfig/loudnessDb")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite() && (-50.0..=30.0).contains(v))
        .or_else(|| {
            json.pointer("/streamingData/adaptiveFormats")
                .and_then(Value::as_array)
                .and_then(|arr| {
                    arr.iter().find_map(|f| {
                        let mime = f.get("mimeType").and_then(Value::as_str).unwrap_or("");
                        if mime.starts_with("audio/") {
                            f.get("loudnessDb")
                                .and_then(Value::as_f64)
                                .filter(|v| v.is_finite() && (-50.0..=30.0).contains(v))
                        } else {
                            None
                        }
                    })
                })
        })?;

    Some((-14.0 + rel_db).clamp(-70.0, 5.0))
}

async fn resolve_via_visionos(
    state: &ProxyState,
    vid: &str,
    force_refresh_visitor: bool,
) -> Option<CachedStream> {
    for attempt in 0..2 {
        let refresh = force_refresh_visitor || attempt > 0;
        let Some((json, headers)) = fetch_visionos_player(state, vid, refresh).await else {
            continue;
        };

        let Some(formats) = json
            .pointer("/streamingData/adaptiveFormats")
            .and_then(Value::as_array)
        else {
            return None;
        };

        let best = formats
            .iter()
            .filter_map(|fmt| {
                let url = fmt.get("url").and_then(Value::as_str)?;
                if url.is_empty() {
                    return None;
                }
                let mime_raw = fmt.get("mimeType").and_then(Value::as_str)?;
                let lower = mime_raw.to_ascii_lowercase();
                if !lower.starts_with("audio/") {
                    return None;
                }
                let itag = fmt.get("itag").and_then(Value::as_u64).unwrap_or(0);
                let bitrate = fmt.get("bitrate").and_then(Value::as_u64).unwrap_or(0);
                let score = score_audio_format(itag, &lower, bitrate, audio_track_priority(fmt));
                let content_len = fmt.get("contentLength").and_then(json_u64);
                let mime = mime_raw
                    .split(';')
                    .next()
                    .unwrap_or("audio/mp4")
                    .trim()
                    .to_owned();
                Some((score, url.to_owned(), mime, content_len))
            })
            .max_by_key(|(score, _, _, _)| *score);

        let Some((_, url, mime_type, content_len)) = best else {
            return None;
        };
        let http = active_http(state).await;
        if probe_audio_range(&http, &url, &headers, content_len).await {
            return Some(CachedStream {
                url,
                headers,
                mime_type,
                expires_at: Instant::now() + STREAM_TTL,
            });
        }
        if attempt == 0 {
            *state.visitor_data.lock().await = None;
        }
    }
    None
}

async fn resolve_video_via_visionos(
    state: &ProxyState,
    vid: &str,
    force_refresh_visitor: bool,
) -> Option<CachedVideo> {
    for attempt in 0..2 {
        let refresh = force_refresh_visitor || attempt > 0;
        let Some((json, headers)) = fetch_visionos_player(state, vid, refresh).await else {
            continue;
        };

        let loudness_db = extract_loudness_db(&json);
        let storyboard = yt_innertube::extract_storyboard(&json);
        let mut subtitles = Vec::new();
        for (url, lang, label) in parse_visionos_captions(&json) {
            subtitles.push(register_subtitle(state, vid, url, lang, label, headers.clone()).await);
        }

        let http = active_http(state).await;
        if let Some(hls_url) = json
            .pointer("/streamingData/hlsManifestUrl")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            if probe_hls_ok(&http, hls_url, &headers).await {
                return Some(CachedVideo {
                    source: VideoSource::Hls {
                        master_url: hls_url.to_owned(),
                        headers,
                    },
                    subtitles,
                    loudness_db,
                    storyboard,
                    expires_at: Instant::now() + VIDEO_TTL,
                });
            }
        }

        if let Some(adaptive) = json
            .pointer("/streamingData/adaptiveFormats")
            .and_then(Value::as_array)
        {
            let duration_s = json
                .pointer("/videoDetails/lengthSeconds")
                .and_then(json_u64)
                .unwrap_or(0) as u32;
            if let Some((mpd_xml, tracks, probe_audio_url, probe_audio_len, probe_video)) =
                build_visionos_dash_mpd(state.port, vid, duration_s, adaptive, &headers)
            {
                let audio_ok =
                    probe_seekable_range(&http, &probe_audio_url, &headers, probe_audio_len).await;
                let video_ok = match probe_video {
                    Some((ref vu, vlen)) => {
                        probe_seekable_range(&http, vu, &headers, vlen).await
                    }
                    None => true,
                };
                if audio_ok && video_ok {
                    return Some(CachedVideo {
                        source: VideoSource::Dash { mpd_xml, tracks },
                        subtitles,
                        loudness_db,
                        storyboard,
                        expires_at: Instant::now() + VIDEO_TTL,
                    });
                }
            }
        }

        if attempt == 0 {
            *state.visitor_data.lock().await = None;
        }
    }
    None
}

async fn fetch_innertube_player_client(
    state: &ProxyState,
    vid: &str,
    client_kind: &str,
    force_refresh_visitor: bool,
    sts: Option<u64>,
    params: Option<&str>,
) -> Option<(Value, Vec<(String, String)>)> {
    let visitor_data = get_visitor_data(state, vid, force_refresh_visitor).await;
    let (body_client, ua, x_client_name, x_client_ver, headers) = match client_kind {
        "ANDROID_VR" => (
            serde_json::json!({
                "clientName": "ANDROID_VR",
                "clientVersion": ANDROID_VR_VERSION,
                "deviceMake": "Oculus",
                "deviceModel": "Quest 3",
                "osName": "Android",
                "osVersion": "12L",
                "hl": "vi",
                "gl": "VN"
            }),
            ANDROID_VR_UA,
            "28",
            ANDROID_VR_VERSION,
            vec![("User-Agent".to_owned(), ANDROID_VR_UA.to_owned())],
        ),
        "IOS" => (
            serde_json::json!({
                "clientName": "IOS",
                "clientVersion": IOS_VERSION,
                "deviceMake": "Apple",
                "deviceModel": "iPhone16,2",
                "osName": "iPhone",
                "osVersion": "18.3.2.22D82",
                "hl": "vi",
                "gl": "VN"
            }),
            IOS_UA,
            "5",
            IOS_VERSION,
            vec![("User-Agent".to_owned(), IOS_UA.to_owned())],
        ),
        "TVHTML5" => (
            serde_json::json!({
                "clientName": "TVHTML5",
                "clientVersion": TV_PLAYER_VERSION,
                "hl": "vi",
                "gl": "VN"
            }),
            TV_PLAYER_UA,
            "7",
            TV_PLAYER_VERSION,
            vec![
                ("User-Agent".to_owned(), TV_PLAYER_UA.to_owned()),
                ("Origin".to_owned(), "https://www.youtube.com".to_owned()),
                ("Referer".to_owned(), "https://www.youtube.com/".to_owned()),
            ],
        ),
        _ => return None,
    };

    let mut body = serde_json::json!({
        "context": { "client": body_client },
        "videoId": vid,
        "contentCheckOk": true,
        "racyCheckOk": true
    });
    if let Some(sig_ts) = sts {
        body["playbackContext"] = serde_json::json!({
            "contentPlaybackContext": { "signatureTimestamp": sig_ts }
        });
    }
    if let Some(p) = params {
        body["params"] = Value::String(p.to_owned());
    }

    for attempt in 0..2 {
        let http = active_http(state).await;
        let mut req = http
            .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
            .header("Content-Type", "application/json")
            .header("User-Agent", ua)
            .header("Origin", "https://www.youtube.com")
            .header("Referer", "https://www.youtube.com/")
            .header("X-YouTube-Client-Name", x_client_name)
            .header("X-YouTube-Client-Version", x_client_ver);
        if let Some(ref vd) = visitor_data {
            req = req.header("X-Goog-Visitor-Id", vd);
        }
        let Ok(Ok(resp)) =
            tokio::time::timeout(Duration::from_secs(10), req.json(&body).send()).await
        else {
            return None;
        };
        if !resp.status().is_success() {
            return None;
        }
        let Ok(Ok(json)) = tokio::time::timeout(Duration::from_secs(10), resp.json::<Value>()).await
        else {
            return None;
        };
        let status = json
            .pointer("/playabilityStatus/status")
            .and_then(Value::as_str)
            .unwrap_or("");
        if status == "OK" {
            return Some((json, headers));
        }
        let reason = json
            .pointer("/playabilityStatus/reason")
            .and_then(Value::as_str)
            .unwrap_or("");
        if attempt == 0 && yt_services::is_bot_check_error(reason) {
            if yt_services::switch_ip_family_for_bot_check().is_some() {
                continue;
            }
        }
        return None;
    }
    None
}

async fn resolve_cached_stream_from_player(
    state: &ProxyState,
    json: &Value,
    headers: &[(String, String)],
) -> Option<CachedStream> {
    let formats = json
        .pointer("/streamingData/adaptiveFormats")
        .and_then(Value::as_array)?;
    let http = active_http(state).await;
    let best = formats
        .iter()
        .filter_map(|fmt| {
            let url = fmt.get("url").and_then(Value::as_str)?;
            if url.is_empty() {
                return None;
            }
            let mime_raw = fmt.get("mimeType").and_then(Value::as_str)?;
            let lower = mime_raw.to_ascii_lowercase();
            if !lower.starts_with("audio/") {
                return None;
            }
            let itag = fmt.get("itag").and_then(Value::as_u64).unwrap_or(0);
            let bitrate = fmt.get("bitrate").and_then(Value::as_u64).unwrap_or(0);
            let score = score_audio_format(itag, &lower, bitrate, audio_track_priority(fmt));
            let content_len = fmt.get("contentLength").and_then(json_u64);
            let mime = mime_raw
                .split(';')
                .next()
                .unwrap_or("audio/mp4")
                .trim()
                .to_owned();
            Some((score, url.to_owned(), mime, content_len))
        })
        .max_by_key(|(score, _, _, _)| *score)?;
    let (_, url, mime_type, content_len) = best;
    if probe_audio_range(&http, &url, headers, content_len).await {
        return Some(CachedStream {
            url,
            headers: headers.to_vec(),
            mime_type,
            expires_at: Instant::now() + STREAM_TTL,
        });
    }
    None
}

async fn resolve_cached_video_from_player(
    state: &ProxyState,
    vid: &str,
    json: &Value,
    headers: &[(String, String)],
) -> Option<CachedVideo> {
    let http = active_http(state).await;
    let loudness_db = extract_loudness_db(json);
    let storyboard = yt_innertube::extract_storyboard(json);
    let mut subtitles = Vec::new();
    for (url, lang, label) in parse_visionos_captions(json) {
        subtitles.push(register_subtitle(state, vid, url, lang, label, headers.to_vec()).await);
    }

    if let Some(hls_url) = json
        .pointer("/streamingData/hlsManifestUrl")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        if probe_hls_ok(&http, hls_url, headers).await {
            return Some(CachedVideo {
                source: VideoSource::Hls {
                    master_url: hls_url.to_owned(),
                    headers: headers.to_vec(),
                },
                subtitles,
                loudness_db,
                storyboard,
                expires_at: Instant::now() + VIDEO_TTL,
            });
        }
    }

    if let Some(adaptive) = json
        .pointer("/streamingData/adaptiveFormats")
        .and_then(Value::as_array)
    {
        let duration_s = json
            .pointer("/videoDetails/lengthSeconds")
            .and_then(json_u64)
            .unwrap_or(0) as u32;
        if let Some((mpd_xml, tracks, probe_audio_url, probe_audio_len, probe_video)) =
            build_visionos_dash_mpd(state.port, vid, duration_s, adaptive, headers)
        {
            let audio_ok =
                probe_seekable_range(&http, &probe_audio_url, headers, probe_audio_len).await;
            let video_ok = match probe_video {
                Some((ref vu, vlen)) => probe_seekable_range(&http, vu, headers, vlen).await,
                None => true,
            };
            if audio_ok && video_ok {
                return Some(CachedVideo {
                    source: VideoSource::Dash { mpd_xml, tracks },
                    subtitles,
                    loudness_db,
                    storyboard,
                    expires_at: Instant::now() + VIDEO_TTL,
                });
            }
        }
    }
    None
}

async fn resolve_video_via_tv_jsc(state: &ProxyState, vid: &str) -> Option<CachedVideo> {
    let http = active_http(state).await;
    let player = jsc::fetch_player(&http).await?;
    let (json, headers) =
        fetch_innertube_player_client(state, vid, "TVHTML5", false, player.sts, None).await?;
    let formats = json
        .pointer("/streamingData/adaptiveFormats")
        .and_then(Value::as_array)?;

    let mut n_list = Vec::new();
    let mut sig_list = Vec::new();
    let mut parsed_entries: Vec<(Value, String, Option<(String, String)>)> = Vec::new();

    for fmt in formats {
        let (base_url, cipher_meta) = if let Some(raw) = fmt.get("url").and_then(Value::as_str) {
            (raw.to_owned(), None)
        } else if let Some(cipher) = fmt
            .get("signatureCipher")
            .or_else(|| fmt.get("cipher"))
            .and_then(Value::as_str)
        {
            let Some((u, sp, s)) = jsc::parse_signature_cipher(cipher) else {
                continue;
            };
            if !sig_list.contains(&s) {
                sig_list.push(s.clone());
            }
            (u, Some((sp, s)))
        } else {
            continue;
        };
        if let Ok(u) = url::Url::parse(&base_url) {
            if let Some((_, n_val)) = u.query_pairs().find(|(k, _)| k == "n") {
                let n_str = n_val.into_owned();
                if !n_list.contains(&n_str) {
                    n_list.push(n_str);
                }
            }
        }
        parsed_entries.push((fmt.clone(), base_url, cipher_meta));
    }

    if parsed_entries.is_empty() {
        return None;
    }
    let solved = jsc::solve_challenges(&http, &player, &n_list, &sig_list).await?;

    let mut solved_formats = Vec::new();
    for (mut fmt, base_url, cipher_meta) in parsed_entries {
        let sig_pair = match cipher_meta.as_ref() {
            Some((sp, s)) => {
                let Some(val) = solved.sig.get(s) else {
                    continue;
                };
                Some((sp.as_str(), val.as_str()))
            }
            None => None,
        };
        let Some(final_url) = jsc::apply_solved_url(&base_url, sig_pair, &solved.n) else {
            continue;
        };
        if let Some(obj) = fmt.as_object_mut() {
            obj.insert("url".to_owned(), Value::String(final_url));
        }
        solved_formats.push(fmt);
    }
    if solved_formats.is_empty() {
        return None;
    }

    let mut patched = json.clone();
    if let Some(sd) = patched
        .get_mut("streamingData")
        .and_then(Value::as_object_mut)
    {
        sd.insert("adaptiveFormats".to_owned(), Value::Array(solved_formats));
    }
    resolve_cached_video_from_player(state, vid, &patched, &headers).await
}

async fn resolve_stream(
    state: &ProxyState,
    vid: &str,
    force_refresh: bool,
) -> Result<CachedStream> {
    if !force_refresh {
        let guard = state.cache.lock().await;
        if let Some(entry) = guard.get(vid) {
            if entry.expires_at > Instant::now() {
                return Ok(entry.clone());
            }
        }
    }

    let mut resolved = resolve_via_visionos(state, vid, force_refresh).await;
    if resolved.is_none() {
        if let Some((json, headers)) =
            fetch_innertube_player_client(state, vid, "IOS", force_refresh, None, Some("2AMB"))
                .await
        {
            resolved = resolve_cached_stream_from_player(state, &json, &headers).await;
        }
    }
    if resolved.is_none() {
        if let Some((json, headers)) =
            fetch_innertube_player_client(state, vid, "ANDROID_VR", force_refresh, None, None).await
        {
            resolved = resolve_cached_stream_from_player(state, &json, &headers).await;
        }
    }
    if resolved.is_none() {
        if let Some((json, headers)) =
            fetch_innertube_player_client(state, vid, "IOS", force_refresh, None, None).await
        {
            resolved = resolve_cached_stream_from_player(state, &json, &headers).await;
        }
    }
    #[cfg(not(target_os = "android"))]
    if resolved.is_none() {
        resolved = resolve_via_ytdlp(vid).await;
    }
    if resolved.is_none() {
        resolved = resolve_via_rustypipe(&state.yt, vid).await;
    }
    let resolved = resolved.ok_or(AppError::StreamUnavailable)?;

    let mut guard = state.cache.lock().await;
    if guard.len() > 256 {
        let now = Instant::now();
        guard.retain(|_, v| v.expires_at > now);
    }
    guard.insert(vid.to_owned(), resolved.clone());
    Ok(resolved)
}

fn extract_codecs(mime: &str, fallback: &str) -> String {
    if let Some(rest) = mime.split("codecs=\"").nth(1) {
        if let Some(codecs) = rest.split('"').next() {
            if !codecs.is_empty() {
                return codecs.to_owned();
            }
        }
    }
    fallback.to_owned()
}

fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn build_dash_mpd(
    port: u16,
    vid: &str,
    duration_s: u32,
    videos: &[&VideoStream],
    audios: &[&AudioStream],
) -> (String, HashMap<u32, CachedStream>) {
    let mut tracks = HashMap::new();
    let mut xml = String::new();
    let dur = duration_s.max(1);
    let _ = writeln!(
        xml,
        r#"<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT{dur}S" minBufferTime="PT1.5S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
  <Period id="0" duration="PT{dur}S">"#
    );

    let mp4_videos: Vec<&&VideoStream> = videos
        .iter()
        .filter(|v| v.format == VideoFormat::Mp4)
        .collect();
    let webm_videos: Vec<&&VideoStream> = videos
        .iter()
        .filter(|v| v.format == VideoFormat::Webm)
        .collect();

    for (set_id, mime_type, list, fallback_codec) in [
        (0, "video/mp4", mp4_videos, "avc1.4d401f"),
        (1, "video/webm", webm_videos, "vp9"),
    ] {
        if list.is_empty() {
            continue;
        }
        let _ = writeln!(
            xml,
            r#"    <AdaptationSet id="{set_id}" contentType="video" mimeType="{mime_type}" subsegmentAlignment="true">"#
        );
        for v in list {
            let (Some(init), Some(idx)) = (&v.init_range, &v.index_range) else {
                continue;
            };
            let codecs = xml_escape(&extract_codecs(&v.mime, fallback_codec));
            let base = format!("http://127.0.0.1:{port}/video-media/{vid}/{}", v.itag);
            let _ = writeln!(
                xml,
                r#"      <Representation id="{}" bandwidth="{}" width="{}" height="{}" frameRate="{}" codecs="{}">
        <BaseURL>{}</BaseURL>
        <SegmentBase indexRange="{}-{}">
          <Initialization range="{}-{}"/>
        </SegmentBase>
      </Representation>"#,
                v.itag,
                v.bitrate.max(100_000),
                v.width,
                v.height,
                v.fps.max(24),
                codecs,
                base,
                idx.start,
                idx.end,
                init.start,
                init.end
            );
            tracks.insert(
                v.itag,
                CachedStream {
                    url: v.url.clone(),
                    headers: vec![("User-Agent".to_owned(), DEFAULT_UA.to_owned())],
                    mime_type: mime_type.to_owned(),
                    expires_at: Instant::now() + VIDEO_TTL,
                },
            );
        }
        xml.push_str("    </AdaptationSet>\n");
    }

    let mp4_audios: Vec<&&AudioStream> = audios
        .iter()
        .filter(|a| a.mime.contains("mp4") || a.mime.contains("m4a"))
        .collect();
    let webm_audios: Vec<&&AudioStream> = audios
        .iter()
        .filter(|a| a.mime.contains("webm"))
        .collect();
    let has_hi_opus = webm_audios.iter().any(|a| a.bitrate >= 110_000);
    let (a_mime, mut a_list, a_fallback) = if has_hi_opus {
        ("audio/webm", webm_audios, "opus")
    } else if !mp4_audios.is_empty() {
        ("audio/mp4", mp4_audios, "mp4a.40.2")
    } else {
        ("audio/webm", webm_audios, "opus")
    };
    if a_list.iter().any(|a| a.bitrate >= 100_000) {
        a_list.retain(|a| a.bitrate >= 80_000);
    }
    if !a_list.is_empty() {
        let _ = writeln!(
            xml,
            r#"    <AdaptationSet id="2" contentType="audio" mimeType="{a_mime}" subsegmentAlignment="true">"#
        );
        for a in a_list {
            let (Some(init), Some(idx)) = (&a.init_range, &a.index_range) else {
                continue;
            };
            let codecs = xml_escape(&extract_codecs(&a.mime, a_fallback));
            let base = format!("http://127.0.0.1:{port}/video-media/{vid}/{}", a.itag);
            let _ = writeln!(
                xml,
                r#"      <Representation id="{}" bandwidth="{}" codecs="{}">
        <BaseURL>{}</BaseURL>
        <SegmentBase indexRange="{}-{}">
          <Initialization range="{}-{}"/>
        </SegmentBase>
      </Representation>"#,
                a.itag,
                a.bitrate.max(48_000),
                codecs,
                base,
                idx.start,
                idx.end,
                init.start,
                init.end
            );
            tracks.insert(
                a.itag,
                CachedStream {
                    url: a.url.clone(),
                    headers: vec![("User-Agent".to_owned(), DEFAULT_UA.to_owned())],
                    mime_type: a_mime.to_owned(),
                    expires_at: Instant::now() + VIDEO_TTL,
                },
            );
        }
        xml.push_str("    </AdaptationSet>\n");
    }

    xml.push_str("  </Period>\n</MPD>\n");
    (xml, tracks)
}

async fn probe_ok(http: &Client, url: &str, headers: &[(String, String)], with_range: bool) -> bool {
    if with_range {
        probe_seekable_range(http, url, headers, None).await
    } else {
        probe_hls_ok(http, url, headers).await
    }
}

async fn register_subtitle(
    state: &ProxyState,
    vid: &str,
    url: String,
    lang: String,
    label: String,
    headers: Vec<(String, String)>,
) -> VideoSubtitle {
    let vtt_url = if url.contains("fmt=") {
        url
    } else if url.contains('?') {
        format!("{url}&fmt=vtt")
    } else {
        format!("{url}?fmt=vtt")
    };
    let token = state.tokens.lock().await.insert(vtt_url, headers);
    VideoSubtitle {
        lang,
        label,
        url: format!("http://127.0.0.1:{}/video-sub/{vid}/{token}.vtt", state.port),
    }
}

async fn resolve_video_via_rustypipe(state: &ProxyState, vid: &str) -> Option<CachedVideo> {
    let player = tokio::time::timeout(Duration::from_secs(9), state.yt.query().player(vid))
        .await
        .ok()?
        .ok()?;
    if player.drm.is_some() {
        return None;
    }

    let mut subtitles = Vec::new();
    for sub in player.subtitles.iter().take(6) {
        if !sub.url.is_empty() {
            subtitles.push(
                register_subtitle(
                    state,
                    vid,
                    sub.url.clone(),
                    sub.lang.clone(),
                    sub.lang_name.clone(),
                    vec![("User-Agent".to_owned(), DEFAULT_UA.to_owned())],
                )
                .await,
            );
        }
    }

    let http = active_http(state).await;
    if let Some(hls_url) = player.hls_manifest_url {
        let headers = vec![("User-Agent".to_owned(), DEFAULT_UA.to_owned())];
        if probe_ok(&http, &hls_url, &headers, false).await {
            return Some(CachedVideo {
                source: VideoSource::Hls {
                    master_url: hls_url,
                    headers,
                },
                subtitles,
                loudness_db: None,
                storyboard: None,
                expires_at: Instant::now() + VIDEO_TTL,
            });
        }
    }

    let dash_videos: Vec<&VideoStream> = player
        .video_only_streams
        .iter()
        .filter(|v| {
            !v.url.is_empty()
                && v.init_range.is_some()
                && v.index_range.is_some()
                && !v.hdr
                && v.height <= 1440
                && matches!(v.format, VideoFormat::Mp4 | VideoFormat::Webm)
        })
        .collect();
    let dash_audios: Vec<&AudioStream> = player
        .audio_streams
        .iter()
        .filter(|a| !a.url.is_empty() && a.init_range.is_some() && a.index_range.is_some())
        .collect();

    if let Some(test_audio) = dash_audios.first() {
        let headers = vec![("User-Agent".to_owned(), DEFAULT_UA.to_owned())];
        if !dash_videos.is_empty() && probe_ok(&http, &test_audio.url, &headers, true).await {
            let (mpd_xml, tracks) = build_dash_mpd(
                state.port,
                vid,
                player.details.duration,
                &dash_videos,
                &dash_audios,
            );
            if !tracks.is_empty() {
                return Some(CachedVideo {
                    source: VideoSource::Dash { mpd_xml, tracks },
                    subtitles,
                    loudness_db: None,
                    storyboard: None,
                    expires_at: Instant::now() + VIDEO_TTL,
                });
            }
        }
    }

    if let Some(muxed) = player
        .video_streams
        .iter()
        .filter(|v| !v.url.is_empty() && v.format == VideoFormat::Mp4)
        .max_by_key(|v| (v.height, v.bitrate))
    {
        let headers = vec![("User-Agent".to_owned(), DEFAULT_UA.to_owned())];
        if probe_ok(&http, &muxed.url, &headers, true).await {
            return Some(CachedVideo {
                source: VideoSource::Direct {
                    stream: CachedStream {
                        url: muxed.url.clone(),
                        headers,
                        mime_type: "video/mp4".to_owned(),
                        expires_at: Instant::now() + VIDEO_TTL,
                    },
                },
                subtitles,
                loudness_db: None,
                storyboard: None,
                expires_at: Instant::now() + VIDEO_TTL,
            });
        }
    }

    None
}

async fn resolve_video_via_ytdlp(state: &ProxyState, vid: &str) -> Option<CachedVideo> {
    let json = run_ytdlp_json(vid, &[]).await?;
    let formats = json.get("formats").and_then(Value::as_array)?;

    let mut subtitles = Vec::new();
    if let Some(subs_obj) = json.get("subtitles").and_then(Value::as_object) {
        for (lang, list) in subs_obj {
            if subtitles.len() >= 6 {
                break;
            }
            if let Some(arr) = list.as_array() {
                if let Some(vtt) = arr
                    .iter()
                    .find(|s| s.get("ext").and_then(Value::as_str) == Some("vtt"))
                {
                    if let Some(u) = vtt.get("url").and_then(Value::as_str) {
                        let label = vtt
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or(lang)
                            .to_owned();
                        subtitles.push(
                            register_subtitle(
                                state,
                                vid,
                                u.to_owned(),
                                lang.clone(),
                                label,
                                parse_headers(json.get("http_headers").and_then(Value::as_object)),
                            )
                            .await,
                        );
                    }
                }
            }
        }
    }

    let http = active_http(state).await;
    if let Some(hls_fmt) = formats.iter().find(|f| {
        f.get("manifest_url")
            .and_then(Value::as_str)
            .is_some_and(|u| u.contains("hls_variant") || u.contains(".m3u8"))
    }) {
        let master_url = hls_fmt.get("manifest_url")?.as_str()?.to_owned();
        let headers = parse_headers(
            hls_fmt
                .get("http_headers")
                .and_then(Value::as_object)
                .or_else(|| json.get("http_headers").and_then(Value::as_object)),
        );
        if probe_ok(&http, &master_url, &headers, false).await {
            return Some(CachedVideo {
                source: VideoSource::Hls {
                    master_url,
                    headers,
                },
                subtitles,
                loudness_db: None,
                storyboard: None,
                expires_at: Instant::now() + VIDEO_TTL,
            });
        }
    }

    let muxed = formats
        .iter()
        .filter(|f| {
            f.get("vcodec").and_then(Value::as_str).is_some_and(|v| v != "none")
                && f.get("acodec").and_then(Value::as_str).is_some_and(|a| a != "none")
                && f.get("url").and_then(Value::as_str).is_some()
        })
        .max_by_key(|f| {
            let h = f.get("height").and_then(Value::as_u64).unwrap_or(0);
            let ext_bonus = if f.get("ext").and_then(Value::as_str) == Some("mp4") {
                10_000
            } else {
                0
            };
            ext_bonus + h
        })?;

    // Avoid settling for low-res 360p muxed when InnerTube DASH/HLS can serve 720p/1080p.
    let muxed_height = muxed.get("height").and_then(Value::as_u64).unwrap_or(0);
    if muxed_height < 720 {
        return None;
    }

    let url = muxed.get("url")?.as_str()?.to_owned();
    let headers = parse_headers(
        muxed
            .get("http_headers")
            .and_then(Value::as_object)
            .or_else(|| json.get("http_headers").and_then(Value::as_object)),
    );
    if !probe_ok(&http, &url, &headers, true).await {
        return None;
    }
    let ext = muxed.get("ext").and_then(Value::as_str).unwrap_or("mp4");
    let mime_type = if ext == "webm" {
        "video/webm".to_owned()
    } else {
        "video/mp4".to_owned()
    };

    Some(CachedVideo {
        source: VideoSource::Direct {
            stream: CachedStream {
                url,
                headers,
                mime_type,
                expires_at: Instant::now() + VIDEO_TTL,
            },
        },
        subtitles,
        loudness_db: None,
        storyboard: None,
        expires_at: Instant::now() + VIDEO_TTL,
    })
}

async fn resolve_video(
    state: &ProxyState,
    vid: &str,
    force_refresh: bool,
) -> Result<CachedVideo> {
    if !force_refresh {
        let guard = state.video_cache.lock().await;
        if let Some(entry) = guard.get(vid) {
            if entry.expires_at > Instant::now() {
                return Ok(entry.clone());
            }
        }
    }

    let mode = current_stream_backend_mode();
    let prefer_ytdlp = !cfg!(target_os = "android")
        && matches!(mode, StreamBackendMode::Auto | StreamBackendMode::YtdlpFirst);

    let mut resolved: Option<CachedVideo> = None;
    if prefer_ytdlp {
        #[cfg(not(target_os = "android"))]
        {
            resolved = resolve_video_via_ytdlp(state, vid).await;
            if let Some(ref mut v) = resolved {
                if v.storyboard.is_none() || v.loudness_db.is_none() {
                    if let Some((json, _)) =
                        fetch_innertube_player_client(state, vid, "IOS", false, None, Some("2AMB"))
                            .await
                    {
                        if v.storyboard.is_none() {
                            v.storyboard = yt_innertube::extract_storyboard(&json);
                        }
                        if v.loudness_db.is_none() {
                            v.loudness_db = extract_loudness_db(&json);
                        }
                    }
                }
            }
        }
    }

    if resolved.is_none() {
        resolved = resolve_video_via_visionos(state, vid, force_refresh).await;
    }
    if resolved.is_none() {
        if let Some((json, headers)) =
            fetch_innertube_player_client(state, vid, "IOS", force_refresh, None, Some("2AMB"))
                .await
        {
            resolved = resolve_cached_video_from_player(state, vid, &json, &headers).await;
        }
    }
    if resolved.is_none() {
        if let Some((json, headers)) =
            fetch_innertube_player_client(state, vid, "ANDROID_VR", force_refresh, None, None).await
        {
            resolved = resolve_cached_video_from_player(state, vid, &json, &headers).await;
        }
    }
    if resolved.is_none() {
        if let Some((json, headers)) =
            fetch_innertube_player_client(state, vid, "IOS", force_refresh, None, None).await
        {
            resolved = resolve_cached_video_from_player(state, vid, &json, &headers).await;
        }
    }
    if resolved.is_none() {
        resolved = resolve_video_via_tv_jsc(state, vid).await;
    }
    #[cfg(not(target_os = "android"))]
    if resolved.is_none() && !prefer_ytdlp {
        resolved = resolve_video_via_ytdlp(state, vid).await;
    }
    if resolved.is_none() {
        resolved = resolve_video_via_rustypipe(state, vid).await;
    }
    let resolved = resolved.ok_or(AppError::StreamUnavailable)?;

    let mut guard = state.video_cache.lock().await;
    if guard.len() > 48 {
        let now = Instant::now();
        guard.retain(|_, v| v.expires_at > now);
    }
    guard.insert(vid.to_owned(), resolved.clone());
    Ok(resolved)
}

async fn open_upstream(
    state: &ProxyState,
    vid: &str,
    is_head: bool,
    range_header: Option<&str>,
    force_refresh: bool,
) -> Result<(reqwest::Response, String)> {
    let entry = resolve_stream(state, vid, force_refresh).await?;
    let headers = build_header_map(&entry.headers, range_header);
    let http = active_http(state).await;
    let builder = if is_head {
        http.head(&entry.url)
    } else {
        http.get(&entry.url)
    };
    let resp = builder
        .headers(headers)
        .send()
        .await
        .map_err(|_| AppError::StreamUnavailable)?;
    Ok((resp, entry.mime_type))
}

async fn write_simple_response(
    socket: &mut TcpStream,
    status_line: &str,
    extra_headers: &str,
) -> std::io::Result<()> {
    let payload = format!(
        "HTTP/1.1 {status_line}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
         Access-Control-Allow-Headers: Range\r\n\
         Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n\
         {extra_headers}\
         Connection: close\r\n\r\n"
    );
    socket.write_all(payload.as_bytes()).await
}

async fn write_body_response(
    socket: &mut TcpStream,
    status_line: &str,
    content_type: &str,
    body: &[u8],
    is_head: bool,
) -> std::io::Result<()> {
    let hdrs = format!(
        "Content-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\n",
        body.len()
    );
    write_simple_response(socket, status_line, &hdrs).await?;
    if !is_head {
        socket.write_all(body).await?;
    }
    Ok(())
}

fn map_upstream_error_status(status: StatusCode) -> &'static str {
    match status {
        StatusCode::FORBIDDEN => "403 Forbidden",
        StatusCode::NOT_FOUND => "404 Not Found",
        StatusCode::GONE => "410 Gone",
        StatusCode::TOO_MANY_REQUESTS => "429 Too Many Requests",
        StatusCode::SERVICE_UNAVAILABLE => "503 Service Unavailable",
        _ => "502 Bad Gateway",
    }
}

async fn stream_reqwest_response(
    socket: &mut TcpStream,
    mut resp: reqwest::Response,
    fallback_mime: &str,
    is_head: bool,
) -> std::io::Result<()> {
    if !resp.status().is_success() && resp.status() != StatusCode::PARTIAL_CONTENT {
        return write_simple_response(
            socket,
            map_upstream_error_status(resp.status()),
            "Content-Length: 0\r\n",
        )
        .await;
    }

    let status_line = match resp.status() {
        StatusCode::PARTIAL_CONTENT => "206 Partial Content",
        _ => "200 OK",
    };

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .filter(|ct| !ct.starts_with("application/octet-stream"))
        .unwrap_or(fallback_mime)
        .to_owned();

    let mut hdrs = format!(
        "Content-Type: {content_type}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\n"
    );
    if let Some(len) = resp
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
    {
        hdrs.push_str(&format!("Content-Length: {len}\r\n"));
    }
    if let Some(cr) = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
    {
        hdrs.push_str(&format!("Content-Range: {cr}\r\n"));
    }

    write_simple_response(socket, status_line, &hdrs).await?;
    if is_head {
        return Ok(());
    }

    while let Ok(Some(chunk)) = resp.chunk().await {
        if socket.write_all(&chunk).await.is_err() {
            break;
        }
    }
    Ok(())
}

fn looks_like_m3u8_response(target_url: &str, content_type: Option<&str>) -> bool {
    if let Some(ct) = content_type {
        let lower = ct.to_ascii_lowercase();
        if lower.contains("mpegurl") || lower.contains("m3u8") {
            return true;
        }
        if lower.starts_with("video/") || lower.starts_with("audio/") || lower.contains("mp2t") {
            return false;
        }
    }
    let url_path = target_url.split('?').next().unwrap_or("");
    url_path.ends_with(".m3u8")
}

fn extract_m3u8_attr<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let needle = format!("{key}=");
    let mut rest = line;
    while let Some(pos) = rest.find(&needle) {
        let boundary_ok = pos == 0
            || matches!(
                rest.as_bytes()[pos - 1],
                b':' | b',' | b' ' | b'\t'
            );
        let after = &rest[pos + needle.len()..];
        if boundary_ok {
            if let Some(quoted) = after.strip_prefix('"') {
                return quoted.split('"').next();
            }
            return Some(after.split(',').next().unwrap_or(after));
        }
        rest = after;
    }
    None
}

fn hls_audio_line_score(line: &str) -> u32 {
    let content_id = extract_m3u8_attr(line, "YT-EXT-AUDIO-CONTENT-ID").unwrap_or("");
    let name = extract_m3u8_attr(line, "NAME")
        .unwrap_or("")
        .to_lowercase();
    let lang = extract_m3u8_attr(line, "LANGUAGE")
        .unwrap_or("")
        .to_ascii_lowercase();
    let is_auto_dub = name.contains("dubbed-auto") || content_id.ends_with(".10");
    let is_dubbed = is_auto_dub || name.contains("dubbed");
    let is_original = !is_dubbed
        && (content_id.ends_with(".4") || name.contains("original") || name.contains("gốc"));
    let mut score = 0u32;
    if is_original {
        score += 1000;
    }
    if !is_auto_dub {
        score += 500;
    }
    if !is_dubbed {
        score += 200;
    }
    if !is_dubbed && extract_m3u8_attr(line, "DEFAULT") == Some("YES") {
        score += 100;
    }
    if lang == "vi" || lang.starts_with("vi-") {
        score += 10;
    }
    score
}

fn set_m3u8_bool_attr(line: &str, key: &str, yes: bool) -> String {
    let val = if yes { "YES" } else { "NO" };
    let needle = format!("{key}=");
    let mut offset = 0;
    while let Some(rel) = line[offset..].find(&needle) {
        let pos = offset + rel;
        let boundary_ok = pos == 0
            || matches!(
                line.as_bytes()[pos - 1],
                b':' | b',' | b' ' | b'\t'
            );
        if boundary_ok {
            let val_start = pos + needle.len();
            let val_end = line[val_start..]
                .find(',')
                .map(|e| val_start + e)
                .unwrap_or(line.len());
            let mut out = String::with_capacity(line.len() + 4);
            out.push_str(&line[..val_start]);
            out.push_str(val);
            out.push_str(&line[val_end..]);
            return out;
        }
        offset = pos + needle.len();
    }
    format!("{line},{key}={val}")
}

fn prefer_aac_lc_hls_variants(lines: Vec<String>, limit_live: bool) -> Vec<String> {
    // Prefer AAC-LC, unless that would lose a higher resolution or frame
    // rate in a live stream. Keep the old audio preference for VOD.
    let quality = |line: &str| {
        let height = extract_m3u8_attr(line, "RESOLUTION")
            .and_then(|size| size.split_once(['x', 'X']))
            .and_then(|(_, h)| h.trim().parse::<u32>().ok())
            .unwrap_or(0);
        let fps = extract_m3u8_attr(line, "FRAME-RATE")
            .and_then(|value| value.parse::<f32>().ok())
            .unwrap_or(0.0)
            .round() as u32;
        (height, fps)
    };
    let Some(max_lc) = lines
        .iter()
        .map(|s| s.trim())
        .filter(|s| s.starts_with("#EXT-X-STREAM-INF:") && s.contains("mp4a.40.2"))
        .map(quality)
        .max()
    else {
        return lines;
    };
    let mut kept_audio_groups: HashSet<String> = HashSet::new();
    let mut dropped_audio_groups: HashSet<String> = HashSet::new();
    let mut stage1 = Vec::with_capacity(lines.len());
    let mut skip_next_uri = false;

    for line in lines {
        let trimmed = line.trim();
        if skip_next_uri && !trimmed.is_empty() && !trimmed.starts_with('#') {
            skip_next_uri = false;
            continue;
        }
        if trimmed.starts_with("#EXT-X-STREAM-INF:") {
            let audio_group = extract_m3u8_attr(trimmed, "AUDIO").map(str::to_owned);
            if trimmed.contains("mp4a.40.5")
                && !trimmed.contains("mp4a.40.2")
                && (!limit_live || quality(trimmed) <= max_lc)
            {
                if let Some(g) = audio_group {
                    dropped_audio_groups.insert(g);
                }
                skip_next_uri = true;
                continue;
            }
            if let Some(g) = audio_group {
                kept_audio_groups.insert(g);
            }
        }
        stage1.push(line);
    }

    stage1
        .into_iter()
        .filter(|line| {
            let trimmed = line.trim();
            if trimmed.starts_with("#EXT-X-MEDIA:")
                && extract_m3u8_attr(trimmed, "TYPE") == Some("AUDIO")
            {
                if let Some(gid) = extract_m3u8_attr(trimmed, "GROUP-ID") {
                    if dropped_audio_groups.contains(gid) && !kept_audio_groups.contains(gid) {
                        return false;
                    }
                }
            }
            true
        })
        .collect()
}

fn normalize_hls_audio_lines(raw: &str, limit_live: bool) -> Vec<String> {
    // Remove the entire variant before AAC selection and proxy token creation.
    // Otherwise a 4K AAC-LC variant can displace a playable lower HE-AAC one.
    let mut skip_uri = false;
    let lines = raw.lines().filter(|line| {
        if !limit_live { return true; }
        let tag = line.trim();
        if tag.starts_with("#EXT-X-STREAM-INF:") || tag.starts_with("#EXT-X-I-FRAME-STREAM-INF:") {
            let too_high = extract_m3u8_attr(tag, "RESOLUTION")
                .and_then(|size| size.split_once(['x', 'X']))
                .and_then(|(_, h)| h.trim().parse::<u32>().ok())
                .is_some_and(|height| height > 1440);
            skip_uri = too_high && tag.starts_with("#EXT-X-STREAM-INF:");
            return !too_high;
        }
        if skip_uri && !tag.is_empty() && !tag.starts_with('#') {
            skip_uri = false;
            return false;
        }
        true
    });
    let lines = prefer_aac_lc_hls_variants(lines.map(str::to_owned).collect(), limit_live);
    let mut groups: HashMap<String, Vec<usize>> = HashMap::new();
    for (idx, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        if trimmed.starts_with("#EXT-X-MEDIA:")
            && extract_m3u8_attr(trimmed, "TYPE") == Some("AUDIO")
        {
            if let Some(group_id) = extract_m3u8_attr(trimmed, "GROUP-ID") {
                groups.entry(group_id.to_owned()).or_default().push(idx);
            }
        }
    }

    let mut out = lines;
    for indices in groups.values() {
        if indices.len() < 2 {
            continue;
        }
        let Some(&winner_slot) = indices
            .iter()
            .max_by_key(|&&i| hls_audio_line_score(out[i].trim()))
        else {
            continue;
        };
        let mut reordered: Vec<String> = Vec::with_capacity(indices.len());
        let winner_line = set_m3u8_bool_attr(
            &set_m3u8_bool_attr(out[winner_slot].trim(), "DEFAULT", true),
            "AUTOSELECT",
            true,
        );
        reordered.push(winner_line);
        for &idx in indices {
            if idx == winner_slot {
                continue;
            }
            let other = set_m3u8_bool_attr(
                &set_m3u8_bool_attr(out[idx].trim(), "DEFAULT", false),
                "AUTOSELECT",
                false,
            );
            reordered.push(other);
        }
        for (slot, updated) in indices.iter().zip(reordered.into_iter()) {
            out[*slot] = updated;
        }
    }
    out
}

async fn rewrite_m3u8(
    raw: &str,
    base_url: &str,
    vid: &str,
    state: &ProxyState,
    headers: &[(String, String)],
) -> String {
    let base = url::Url::parse(base_url).ok();
    let resolve = |raw_ref: &str| -> String {
        if raw_ref.starts_with("http://") || raw_ref.starts_with("https://") {
            raw_ref.to_owned()
        } else if let Some(b) = &base {
            b.join(raw_ref).map(|u| u.to_string()).unwrap_or_else(|_| raw_ref.to_owned())
        } else {
            raw_ref.to_owned()
        }
    };

    let mut out = String::with_capacity(raw.len());
    let mut vault = state.tokens.lock().await;
    let media_playlist = raw.lines().any(|line| line.starts_with("#EXTINF:"));
    if media_playlist && !raw.lines().any(|line| line.trim() == "#EXT-X-ENDLIST") {
        vault.live.mark_live(vid);
    }
    let live = vault.live.is_live(vid);
    let normalized = normalize_hls_audio_lines(raw, cfg!(target_os = "windows") && live && !media_playlist);
    for line in &normalized {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out.push('\n');
            continue;
        }
        if trimmed.starts_with('#') {
            if let Some(start) = trimmed.find("URI=\"") {
                let prefix = &trimmed[..start + 5];
                let rest = &trimmed[start + 5..];
                if let Some(end) = rest.find('"') {
                    let uri = &rest[..end];
                    let suffix = &rest[end..];
                    let abs = resolve(uri);
                    let token = if live {
                        vault.live.insert(vid, (abs, headers.to_vec()), !media_playlist)
                    } else {
                        vault.insert(abs, headers.to_vec())
                    };
                    let _ = writeln!(
                        out,
                        "{prefix}http://127.0.0.1:{}/hls/{vid}/{token}{suffix}",
                        state.port
                    );
                    continue;
                }
            }
            out.push_str(trimmed);
            out.push('\n');
        } else {
            let abs = resolve(trimmed);
            let token = if live {
                vault.live.insert(vid, (abs, headers.to_vec()), !media_playlist)
            } else {
                vault.insert(abs, headers.to_vec())
            };
            let _ = writeln!(out, "http://127.0.0.1:{}/hls/{vid}/{token}", state.port);
        }
    }
    out
}

fn is_allowed_proxy_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    if matches!(
        trimmed,
        "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost"
    ) {
        return true;
    }
    let Some(rest) = trimmed
        .strip_prefix("http://127.0.0.1")
        .or_else(|| trimmed.strip_prefix("http://localhost"))
    else {
        return false;
    };
    rest.is_empty()
        || rest
            .strip_prefix(':')
            .is_some_and(|port| !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()))
}

async fn handle_connection(mut socket: TcpStream, state: ProxyState) -> std::io::Result<()> {
    let mut reader = BufReader::new(&mut socket);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).await? == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return Ok(());
    }
    let method = parts[0];
    let path = parts[1].split('?').next().unwrap_or("");

    let mut range_header: Option<String> = None;
    let mut origin_header: Option<String> = None;
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).await?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim();
            if key.eq_ignore_ascii_case("range") {
                range_header = Some(v.trim().to_owned());
            } else if key.eq_ignore_ascii_case("origin") {
                origin_header = Some(v.trim().to_owned());
            }
        }
    }

    let socket = reader.into_inner();

    if origin_header
        .as_deref()
        .is_some_and(|origin| !is_allowed_proxy_origin(origin))
    {
        return socket
            .write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await;
    }

    if method.eq_ignore_ascii_case("OPTIONS") {
        return write_simple_response(socket, "204 No Content", "Content-Length: 0\r\n").await;
    }

    let is_head = method.eq_ignore_ascii_case("HEAD");
    if !method.eq_ignore_ascii_case("GET") && !is_head {
        return write_simple_response(socket, "405 Method Not Allowed", "Content-Length: 0\r\n")
            .await;
    }

    // 1. Audio stream endpoint: /stream/<vid>
    if let Some(vid) = path.strip_prefix("/stream/") {
        if vid.len() != 11 || !valid_id(vid, 11) {
            return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n").await;
        }
        let mut upstream =
            match open_upstream(&state, vid, is_head, range_header.as_deref(), false).await {
                Ok(res) => res,
                Err(_) => {
                    return write_simple_response(
                        socket,
                        "502 Bad Gateway",
                        "Content-Length: 0\r\n",
                    )
                    .await;
                }
            };
        if matches!(upstream.0.status(), StatusCode::FORBIDDEN | StatusCode::GONE) {
            state.cache.lock().await.remove(vid);
            *state.visitor_data.lock().await = None;
            if let Ok(retried) =
                open_upstream(&state, vid, is_head, range_header.as_deref(), true).await
            {
                upstream = retried;
            }
        }
        return stream_reqwest_response(socket, upstream.0, &upstream.1, is_head).await;
    }

    // 2. Video HLS master manifest: /video-hls/<vid>/master.m3u8
    if let Some(rest) = path.strip_prefix("/video-hls/") {
        if let Some(vid) = rest.strip_suffix("/master.m3u8") {
            if vid.len() != 11 || !valid_id(vid, 11) {
                return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n")
                    .await;
            }
            let Ok(video) = resolve_video(&state, vid, false).await else {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            };
            let VideoSource::Hls { master_url, headers } = video.source else {
                return write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n")
                    .await;
            };
            let http = active_http(&state).await;
            let hdrs = build_header_map(&headers, None);
            let Ok(mut resp) = http.get(&master_url).headers(hdrs).send().await else {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            };
            let mut active_url = master_url;
            let mut active_headers = headers;
            if matches!(resp.status(), StatusCode::FORBIDDEN | StatusCode::GONE) {
                state.video_cache.lock().await.remove(vid);
                *state.visitor_data.lock().await = None;
                if let Ok(fresh) = resolve_video(&state, vid, true).await {
                    if let VideoSource::Hls {
                        master_url: fresh_url,
                        headers: fresh_headers,
                    } = fresh.source
                    {
                        let retry_hdrs = build_header_map(&fresh_headers, None);
                        if let Ok(retried) = http.get(&fresh_url).headers(retry_hdrs).send().await {
                            resp = retried;
                            active_url = fresh_url;
                            active_headers = fresh_headers;
                        }
                    }
                }
            }
            if !resp.status().is_success() {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            }
            let Ok(text) = resp.text().await else {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            };
            let rewritten = rewrite_m3u8(&text, &active_url, vid, &state, &active_headers).await;
            return write_body_response(
                socket,
                "200 OK",
                "application/vnd.apple.mpegurl",
                rewritten.as_bytes(),
                is_head,
            )
            .await;
        }
    }

    // 3. HLS nested playlist or segment proxy: /hls/<vid>/<token>
    if let Some(rest) = path.strip_prefix("/hls/") {
        if let Some((vid, token)) = rest.split_once('/') {
            if vid.len() != 11 || !valid_id(vid, 11) {
                return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n")
                    .await;
            }
            let target = {
                let mut vault = state.tokens.lock().await;
                let target = vault.live.get(vid, token).or_else(|| vault.get(token));
                if token.starts_with('t') {
                    if let Some(ref target) = target {
                        vault.live.remember_alias(vid, token, target.clone());
                    }
                }
                target
            };
            let Some((target_url, headers)) = target else {
                return write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n")
                    .await;
            };
            let http = active_http(&state).await;
            let send_hls_req = || {
                let hdrs = build_header_map(&headers, range_header.as_deref());
                let builder = if is_head {
                    http.head(&target_url)
                } else {
                    http.get(&target_url)
                };
                builder.headers(hdrs).send()
            };
            let resp = match send_hls_req().await {
                Ok(r) => r,
                Err(_) => match send_hls_req().await {
                    Ok(r) => r,
                    Err(_) => {
                        return write_simple_response(
                            socket,
                            "502 Bad Gateway",
                            "Content-Length: 0\r\n",
                        )
                        .await;
                    }
                },
            };
            let ct = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            let is_m3u8 = !is_head && looks_like_m3u8_response(&target_url, ct.as_deref());
            if matches!(resp.status(), StatusCode::FORBIDDEN | StatusCode::GONE) && is_m3u8 {
                state.video_cache.lock().await.remove(vid);
                *state.visitor_data.lock().await = None;
            }
            if is_m3u8 && resp.status().is_success() {
                let Ok(text) = resp.text().await else {
                    return write_simple_response(
                        socket,
                        "502 Bad Gateway",
                        "Content-Length: 0\r\n",
                    )
                    .await;
                };
                let rewritten = rewrite_m3u8(&text, &target_url, vid, &state, &headers).await;
                // Record alias after rewrite_m3u8 in case the first media playlist
                // just revealed this broadcast is live.
                if token.starts_with('t') {
                    let mut vault = state.tokens.lock().await;
                    vault
                        .live
                        .remember_alias(vid, token, (target_url.clone(), headers.clone()));
                }
                return write_body_response(
                    socket,
                    "200 OK",
                    "application/vnd.apple.mpegurl",
                    rewritten.as_bytes(),
                    false,
                )
                .await;
            }
            let fallback = if target_url.contains(".ts") {
                "video/mp2t"
            } else {
                "video/mp4"
            };
            return stream_reqwest_response(socket, resp, fallback, is_head).await;
        }
    }

    // 4. DASH MPD manifest: /video-dash/<vid>.mpd
    if let Some(vid) = path
        .strip_prefix("/video-dash/")
        .and_then(|s| s.strip_suffix(".mpd"))
    {
        if vid.len() != 11 || !valid_id(vid, 11) {
            return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n").await;
        }
        let Ok(video) = resolve_video(&state, vid, false).await else {
            return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n").await;
        };
        let VideoSource::Dash { mpd_xml, .. } = video.source else {
            return write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n").await;
        };
        return write_body_response(
            socket,
            "200 OK",
            "application/dash+xml",
            mpd_xml.as_bytes(),
            is_head,
        )
        .await;
    }

    // 5. DASH representation media: /video-media/<vid>/<itag>
    if let Some(rest) = path.strip_prefix("/video-media/") {
        if let Some((vid, itag_str)) = rest.split_once('/') {
            let Ok(itag) = itag_str.parse::<u32>() else {
                return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n")
                    .await;
            };
            if vid.len() != 11 || !valid_id(vid, 11) {
                return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n")
                    .await;
            }
            let mut video = match resolve_video(&state, vid, false).await {
                Ok(v) => v,
                Err(_) => {
                    return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                        .await;
                }
            };
            let entry = match &video.source {
                VideoSource::Dash { tracks, .. } => tracks.get(&itag).cloned(),
                _ => return write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n").await,
            };
            let Some(mut entry) = entry else {
                return write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n")
                    .await;
            };
            let http = active_http(&state).await;
            let send_dash_req = |u: CachedStream| {
                let hdrs = build_header_map(&u.headers, range_header.as_deref());
                let builder = if is_head {
                    http.head(&u.url)
                } else {
                    http.get(&u.url)
                };
                builder.headers(hdrs).send()
            };
            let Ok(mut resp) = send_dash_req(entry.clone()).await else {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            };
            if matches!(resp.status(), StatusCode::FORBIDDEN | StatusCode::GONE) {
                state.video_cache.lock().await.remove(vid);
                *state.visitor_data.lock().await = None;
                if let Ok(fresh) = resolve_video(&state, vid, true).await {
                    video = fresh;
                    if let VideoSource::Dash { tracks, .. } = &video.source {
                        if let Some(fresh_entry) = tracks.get(&itag) {
                            entry = fresh_entry.clone();
                            if let Ok(retried) = send_dash_req(entry.clone()).await {
                                resp = retried;
                            }
                        }
                    }
                }
            }
            return stream_reqwest_response(socket, resp, &entry.mime_type, is_head).await;
        }
    }

    // 6. Direct muxed fallback: /video-direct/<vid>
    if let Some(vid) = path.strip_prefix("/video-direct/") {
        if vid.len() != 11 || !valid_id(vid, 11) {
            return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n").await;
        }
        let mut video = match resolve_video(&state, vid, false).await {
            Ok(v) => v,
            Err(_) => {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            }
        };
        let VideoSource::Direct { mut stream } = video.source else {
            return write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n").await;
        };
        let http = active_http(&state).await;
        let send_direct_req = |u: CachedStream| {
            let hdrs = build_header_map(&u.headers, range_header.as_deref());
            let builder = if is_head {
                http.head(&u.url)
            } else {
                http.get(&u.url)
            };
            builder.headers(hdrs).send()
        };
        let Ok(mut resp) = send_direct_req(stream.clone()).await else {
            return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n").await;
        };
        if matches!(resp.status(), StatusCode::FORBIDDEN | StatusCode::GONE) {
            state.video_cache.lock().await.remove(vid);
            if let Ok(fresh) = resolve_video(&state, vid, true).await {
                video = fresh;
                if let VideoSource::Direct { stream: fresh_stream } = video.source {
                    stream = fresh_stream;
                    if let Ok(retried) = send_direct_req(stream.clone()).await {
                        resp = retried;
                    }
                }
            }
        }
        return stream_reqwest_response(socket, resp, &stream.mime_type, is_head).await;
    }

    // 7. VTT Subtitle proxy: /video-sub/<vid>/<token>.vtt
    if let Some(rest) = path.strip_prefix("/video-sub/") {
        if let Some((vid, token_vtt)) = rest.split_once('/') {
            let Some(token) = token_vtt.strip_suffix(".vtt") else {
                return write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n")
                    .await;
            };
            if vid.len() != 11 || !valid_id(vid, 11) {
                return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n")
                    .await;
            }
            let Some((url, headers)) = state.tokens.lock().await.get(token) else {
                return write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n")
                    .await;
            };
            let http = active_http(&state).await;
            let hdrs = build_header_map(&headers, None);
            let Ok(resp) = http.get(&url).headers(hdrs).send().await else {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            };
            return stream_reqwest_response(socket, resp, "text/vtt; charset=utf-8", is_head).await;
        }
    }

    // 8. SoundCloud HLS master playlist: /sc-hls/<sc_id>/master.m3u8
    if let Some(rest) = path.strip_prefix("/sc-hls/") {
        if let Some(sc_id) = rest.strip_suffix("/master.m3u8") {
            let full_id = format!("sc:{sc_id}");
            if soundcloud_id(&full_id).is_none() {
                return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n")
                    .await;
            }
            let Ok(entry) = resolve_sc_stream(&state, sc_id, false).await else {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            };
            let hdrs = build_header_map(&entry.headers, None);
            let Ok(mut resp) = state.http.get(&entry.url).headers(hdrs).send().await else {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            };
            let mut active_url = entry.url;
            let mut active_headers = entry.headers;
            if matches!(
                resp.status(),
                StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN | StatusCode::GONE
            ) {
                state.sc_cache.lock().await.remove(sc_id);
                if let Ok(fresh) = resolve_sc_stream(&state, sc_id, true).await {
                    let retry_hdrs = build_header_map(&fresh.headers, None);
                    if let Ok(retried) =
                        state.http.get(&fresh.url).headers(retry_hdrs).send().await
                    {
                        resp = retried;
                        active_url = fresh.url;
                        active_headers = fresh.headers;
                    }
                }
            }
            if !resp.status().is_success() {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            }
            let Ok(text) = resp.text().await else {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            };
            let rewritten =
                rewrite_sc_m3u8(&text, &active_url, sc_id, &state, &active_headers).await;
            return write_body_response(
                socket,
                "200 OK",
                "application/vnd.apple.mpegurl",
                rewritten.as_bytes(),
                is_head,
            )
            .await;
        }
    }

    // 9. SoundCloud HLS init/media segment proxy: /sc-seg/<sc_id>/<token>
    if let Some(rest) = path.strip_prefix("/sc-seg/") {
        if let Some((sc_id, token)) = rest.split_once('/') {
            let full_id = format!("sc:{sc_id}");
            if soundcloud_id(&full_id).is_none() {
                return write_simple_response(socket, "400 Bad Request", "Content-Length: 0\r\n")
                    .await;
            }
            let Some((target_url, headers)) = state.tokens.lock().await.get(token) else {
                return write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n")
                    .await;
            };
            let http = active_http(&state).await;
            let hdrs = build_header_map(&headers, range_header.as_deref());
            let builder = if is_head {
                http.head(&target_url)
            } else {
                http.get(&target_url)
            };
            let Ok(resp) = builder.headers(hdrs).send().await else {
                return write_simple_response(socket, "502 Bad Gateway", "Content-Length: 0\r\n")
                    .await;
            };
            let ct = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            if !is_head
                && looks_like_m3u8_response(&target_url, ct.as_deref())
                && resp.status().is_success()
            {
                let Ok(text) = resp.text().await else {
                    return write_simple_response(
                        socket,
                        "502 Bad Gateway",
                        "Content-Length: 0\r\n",
                    )
                    .await;
                };
                let rewritten =
                    rewrite_sc_m3u8(&text, &target_url, sc_id, &state, &headers).await;
                return write_body_response(
                    socket,
                    "200 OK",
                    "application/vnd.apple.mpegurl",
                    rewritten.as_bytes(),
                    false,
                )
                .await;
            }
            let url_path = target_url.split('?').next().unwrap_or("");
            let fallback = if url_path.ends_with(".mp3") {
                "audio/mpeg"
            } else if url_path.ends_with(".ts") {
                "video/mp2t"
            } else {
                "audio/mp4"
            };
            return stream_reqwest_response(socket, resp, fallback, is_head).await;
        }
    }

    write_simple_response(socket, "404 Not Found", "Content-Length: 0\r\n").await
}

async fn resolve_sc_stream(
    state: &ProxyState,
    sc_id: &str,
    force_refresh: bool,
) -> Result<CachedStream> {
    let full_id = format!("sc:{sc_id}");
    if soundcloud_id(&full_id).is_none() {
        return Err(AppError::InvalidInput);
    }
    if !force_refresh {
        if let Some(entry) = state.sc_cache.lock().await.get(sc_id).cloned() {
            if entry.expires_at > Instant::now() {
                return Ok(entry);
            }
        }
    }
    let (url, headers) = state.sc.resolve_hls_url(sc_id).await?;
    let cached = CachedStream {
        url,
        headers,
        mime_type: "application/vnd.apple.mpegurl".to_owned(),
        expires_at: Instant::now() + SC_STREAM_TTL,
    };
    let mut cache = state.sc_cache.lock().await;
    cache.retain(|_, v| v.expires_at > Instant::now());
    cache.insert(sc_id.to_owned(), cached.clone());
    Ok(cached)
}

async fn rewrite_sc_m3u8(
    raw: &str,
    base_url: &str,
    sc_id: &str,
    state: &ProxyState,
    headers: &[(String, String)],
) -> String {
    let base = url::Url::parse(base_url).ok();
    let resolve = |raw_ref: &str| -> String {
        if raw_ref.starts_with("http://") || raw_ref.starts_with("https://") {
            raw_ref.to_owned()
        } else if let Some(b) = &base {
            b.join(raw_ref)
                .map(|u| u.to_string())
                .unwrap_or_else(|_| raw_ref.to_owned())
        } else {
            raw_ref.to_owned()
        }
    };

    let mut out = String::with_capacity(raw.len());
    let mut vault = state.tokens.lock().await;
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out.push('\n');
            continue;
        }
        if trimmed.starts_with('#') {
            if let Some(start) = trimmed.find("URI=\"") {
                let prefix = &trimmed[..start + 5];
                let rest = &trimmed[start + 5..];
                if let Some(end) = rest.find('"') {
                    let uri = &rest[..end];
                    let suffix = &rest[end..];
                    let abs = resolve(uri);
                    let token = vault.insert(abs, headers.to_vec());
                    let _ = writeln!(
                        out,
                        "{prefix}http://127.0.0.1:{}/sc-seg/{sc_id}/{token}{suffix}",
                        state.port
                    );
                    continue;
                }
            }
            out.push_str(trimmed);
            out.push('\n');
        } else {
            let abs = resolve(trimmed);
            let token = vault.insert(abs, headers.to_vec());
            let _ = writeln!(out, "http://127.0.0.1:{}/sc-seg/{sc_id}/{token}", state.port);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::video_id;

    #[test]
    fn live_playlists_survive_normal_video_cache_churn_and_late_live_detection() {
        let mut vault = TokenVault::new();
        let target = ("https://example.com/live/index.m3u8".to_owned(), vec![]);
        let initial = vault.insert(target.0.clone(), target.1.clone());
        vault.live.mark_live("broadcast");
        vault.live.remember_alias("broadcast", &initial, target.clone());
        let stable = vault.live.insert("broadcast", target.clone(), true);
        for index in 0..48_010 {
            vault.insert(format!("https://example.com/vod/{index}.ts"), vec![]);
        }
        assert!(vault.get(&initial).is_none()); // Ordinary FIFO behavior is unchanged.
        assert_eq!(vault.live.get("broadcast", &initial), Some(target.clone()));
        assert_eq!(vault.live.get("broadcast", &stable), Some(target));
        assert!(vault.live.get("other", &stable).is_none());
    }

    #[test]
    fn supports_ytm_and_yt_prefixes_and_mime_mapping() {
        assert_eq!(video_id("ytm:7u4g483WTzw"), Some("7u4g483WTzw"));
        assert_eq!(video_id("yt:zoEtcR5EW08"), Some("zoEtcR5EW08"));
        assert_eq!(video_id("ytm:short"), None);
        assert_eq!(guess_mime("m4a"), "audio/mp4");
        assert_eq!(guess_mime("webm"), "audio/webm");
        assert_eq!(guess_mime("opus"), "audio/ogg");
    }

    #[test]
    fn extracts_codecs_from_mime_string() {
        assert_eq!(
            extract_codecs(r#"video/mp4; codecs="avc1.640028""#, "avc1"),
            "avc1.640028"
        );
        assert_eq!(extract_codecs("audio/webm", "opus"), "opus");
    }

    #[test]
    fn distinguishes_m3u8_playlists_from_ts_segment_urls() {
        assert!(looks_like_m3u8_response(
            "https://manifest.googlevideo.com/api/manifest/hls_playlist/id/abc/playlist/index.m3u8",
            None
        ));
        assert!(looks_like_m3u8_response(
            "https://example.com/hls/abc",
            Some("application/vnd.apple.mpegurl")
        ));
        assert!(!looks_like_m3u8_response(
            "https://rr5.googlevideo.com/videoplayback/id/abc/playlist/index.m3u8/govp/slices=0-100/file/seg.ts",
            Some("video/MP2T")
        ));
        assert!(!looks_like_m3u8_response(
            "https://rr5.googlevideo.com/videoplayback/id/abc/playlist/index.m3u8/govp/slices=0-100/file/seg.ts",
            None
        ));
    }

    #[test]
    fn extracts_visitor_data_from_watch_html() {
        let html = r#"<script>ytcfg.set({"VISITOR_DATA":"Cgt1234_abc-XYZ%3D%3D","HL":"en"});</script>"#;
        assert_eq!(
            extract_visitor_data(html).as_deref(),
            Some("Cgt1234_abc-XYZ%3D%3D")
        );
        let fallback = r#"{"responseContext":{"visitorData":"Cgtabc987"}}"#;
        assert_eq!(extract_visitor_data(fallback).as_deref(), Some("Cgtabc987"));
        assert_eq!(extract_visitor_data(r#"{"VISITOR_DATA":""}"#), None);
        assert_eq!(extract_visitor_data("no visitor data here"), None);
    }

    #[test]
    fn parses_visionos_captions_prioritizing_vi_and_en() {
        let json = serde_json::json!({
            "captions": {
                "playerCaptionsTracklistRenderer": {
                    "captionTracks": [
                        { "baseUrl": "https://www.youtube.com/api/timedtext?lang=ja", "languageCode": "ja", "name": { "simpleText": "日本語" } },
                        { "baseUrl": "https://www.youtube.com/api/timedtext?lang=en", "languageCode": "en", "name": { "runs": [{ "text": "English" }] } },
                        { "baseUrl": "https://www.youtube.com/api/timedtext?lang=vi", "languageCode": "vi", "name": { "simpleText": "Tiếng Việt" } },
                        { "baseUrl": "http://insecure.example/sub", "languageCode": "fr" }
                    ]
                }
            }
        });
        let caps = parse_visionos_captions(&json);
        assert_eq!(caps.len(), 3);
        assert_eq!(caps[0].1, "vi");
        assert_eq!(caps[0].2, "Tiếng Việt");
        assert_eq!(caps[1].1, "en");
        assert_eq!(caps[1].2, "English");
        assert_eq!(caps[2].1, "ja");
    }

    #[test]
    fn builds_visionos_dash_mpd_xml() {
        let adaptive = vec![
            serde_json::json!({
                "itag": 137,
                "url": "https://rr1.googlevideo.com/v1080",
                "mimeType": "video/mp4; codecs=\"avc1.640028\"",
                "bitrate": 2_400_000,
                "width": 1920,
                "height": 1080,
                "fps": 30,
                "initRange": { "start": "0", "end": "740" },
                "indexRange": { "start": "741", "end": "1400" }
            }),
            serde_json::json!({
                "itag": 337,
                "url": "https://rr1.googlevideo.com/hdr",
                "mimeType": "video/webm; codecs=\"vp9.2\"",
                "bitrate": 9_000_000,
                "width": 3840,
                "height": 2160,
                "colorInfo": { "transferCharacteristics": "COLOR_TRANSFER_CHARACTERISTICS_SMPTEST2084" },
                "initRange": { "start": "0", "end": "200" },
                "indexRange": { "start": "201", "end": "500" }
            }),
            serde_json::json!({
                "itag": 140,
                "url": "https://rr1.googlevideo.com/a140",
                "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                "bitrate": 128_000,
                "initRange": { "start": "0", "end": "630" },
                "indexRange": { "start": "631", "end": "980" }
            })
        ];
        let (xml, tracks, probe, _probe_len, probe_video) =
            build_visionos_dash_mpd(49152, "7u4g483WTzw", 302, &adaptive, &visionos_headers())
                .expect("should build mpd");
        assert!(xml.contains("mediaPresentationDuration=\"PT302S\""));
        assert!(xml.contains("http://127.0.0.1:49152/video-media/7u4g483WTzw/137"));
        assert!(xml.contains("http://127.0.0.1:49152/video-media/7u4g483WTzw/140"));
        assert!(!xml.contains("337"));
        assert_eq!(tracks.len(), 2);
        assert_eq!(probe, "https://rr1.googlevideo.com/a140");
        assert_eq!(
            probe_video,
            Some(("https://rr1.googlevideo.com/v1080".to_owned(), None))
        );
    }

    #[test]
    fn rewrites_hls_master_to_prefer_original_audio_over_auto_dub() {
        let manifest = r#"#EXTM3U
#EXT-X-MEDIA:URI="https://example.com/en.m3u8",TYPE=AUDIO,GROUP-ID="234",LANGUAGE="en-US",NAME="American English - dubbed-auto",YT-EXT-AUDIO-CONTENT-ID="en-US.10",DEFAULT=NO,AUTOSELECT=YES
#EXT-X-MEDIA:URI="https://example.com/vi.m3u8",TYPE=AUDIO,GROUP-ID="234",LANGUAGE="vi",NAME="Tiếng Việt - original",YT-EXT-AUDIO-CONTENT-ID="vi.4",DEFAULT=NO,AUTOSELECT=YES
#EXT-X-STREAM-INF:BANDWIDTH=1000000,AUDIO="234"
https://example.com/v.m3u8
"#;
        let out = normalize_hls_audio_lines(manifest, false);
        assert!(out[1].contains(r#"YT-EXT-AUDIO-CONTENT-ID="vi.4""#));
        assert!(out[1].contains("DEFAULT=YES"));
        assert!(out[1].contains("AUTOSELECT=YES"));
        assert!(out[2].contains(r#"YT-EXT-AUDIO-CONTENT-ID="en-US.10""#));
        assert!(out[2].contains("DEFAULT=NO"));
        assert!(out[2].contains("AUTOSELECT=NO"));
    }

    #[test]
    fn visionos_dash_prefers_original_audio_over_auto_dub() {
        let adaptive = vec![
            serde_json::json!({
                "itag": 137,
                "url": "https://rr1.googlevideo.com/v1080",
                "mimeType": "video/mp4; codecs=\"avc1.640028\"",
                "bitrate": 2_400_000,
                "width": 1920,
                "height": 1080,
                "fps": 30,
                "initRange": { "start": "0", "end": "740" },
                "indexRange": { "start": "741", "end": "1400" }
            }),
            serde_json::json!({
                "itag": 140,
                "url": "https://rr1.googlevideo.com/a_en_dub",
                "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                "bitrate": 192_000,
                "audioTrack": { "displayName": "English", "id": "en-US.10", "audioIsDefault": false, "isAutoDubbed": true },
                "initRange": { "start": "0", "end": "630" },
                "indexRange": { "start": "631", "end": "980" }
            }),
            serde_json::json!({
                "itag": 141,
                "url": "https://rr1.googlevideo.com/a_vi_orig",
                "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                "bitrate": 128_000,
                "audioTrack": { "displayName": "Tiếng Việt gốc", "id": "vi.4", "audioIsDefault": true },
                "initRange": { "start": "0", "end": "630" },
                "indexRange": { "start": "631", "end": "980" }
            })
        ];
        let (xml, tracks, probe, _probe_len, _probe_video) =
            build_visionos_dash_mpd(49152, "UyUGlnNPa9U", 205, &adaptive, &visionos_headers())
                .expect("should build mpd");
        assert!(xml.contains("/141"));
        assert!(!xml.contains("/140"));
        assert_eq!(tracks.len(), 2);
        assert_eq!(probe, "https://rr1.googlevideo.com/a_vi_orig");
    }

    #[test]
    fn audio_scoring_prefers_opus_251_over_aac_140_and_low_he_aac() {
        let he_aac = score_audio_format(139, "audio/mp4; codecs=\"mp4a.40.5\"", 50_161, 100);
        let aac_lc = score_audio_format(140, "audio/mp4; codecs=\"mp4a.40.2\"", 130_618, 100);
        let opus_hi = score_audio_format(251, "audio/webm; codecs=\"opus\"", 168_287, 100);
        let dubbed_opus = score_audio_format(251, "audio/webm; codecs=\"opus\"", 168_287, 10);
        assert!(opus_hi > aac_lc);
        assert!(aac_lc > he_aac);
        assert!(aac_lc > dubbed_opus);
    }

    #[test]
    fn hls_master_drops_he_aac_233_when_aac_lc_234_is_present() {
        let manifest = r#"#EXTM3U
#EXT-X-MEDIA:URI="https://example.com/a233.m3u8",TYPE=AUDIO,GROUP-ID="233",NAME="Default",DEFAULT=YES,AUTOSELECT=YES
#EXT-X-MEDIA:URI="https://example.com/a234.m3u8",TYPE=AUDIO,GROUP-ID="234",NAME="Default",DEFAULT=YES,AUTOSELECT=YES
#EXT-X-STREAM-INF:BANDWIDTH=247672,CODECS="avc1.4D400D,mp4a.40.5",RESOLUTION=426x224,AUDIO="233"
https://example.com/v224_lowaudio.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=729331,CODECS="avc1.4D401E,mp4a.40.2",RESOLUTION=854x450,AUDIO="234"
https://example.com/v450_aaclc.m3u8
"#;
        let out = normalize_hls_audio_lines(manifest, false).join("\n");
        assert!(!out.contains(r#"GROUP-ID="233""#));
        assert!(!out.contains("v224_lowaudio.m3u8"));
        assert!(out.contains(r#"GROUP-ID="234""#));
        assert!(out.contains("v450_aaclc.m3u8"));
    }

    #[test]
    fn extracts_perceptual_loudness_directly() {
        let json = serde_json::json!({
            "playerConfig": {
                "audioConfig": {
                    "perceptualLoudnessDb": -16.5,
                    "loudnessDb": 2.5
                }
            }
        });
        assert_eq!(extract_loudness_db(&json), Some(-16.5));
    }

    #[test]
    fn converts_relative_audio_config_loudness_to_lufs() {
        let json = serde_json::json!({
            "playerConfig": {
                "audioConfig": {
                    "loudnessDb": 3.5
                }
            }
        });
        assert_eq!(extract_loudness_db(&json), Some(-10.5));
    }

    #[test]
    fn converts_relative_adaptive_format_loudness_to_lufs() {
        let json = serde_json::json!({
            "streamingData": {
                "adaptiveFormats": [
                    { "mimeType": "video/mp4; codecs=\"avc1.640028\"" },
                    { "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "loudnessDb": -4.0 }
                ]
            }
        });
        assert_eq!(extract_loudness_db(&json), Some(-18.0));
    }

    #[test]
    fn returns_none_when_loudness_missing() {
        let json = serde_json::json!({
            "playerConfig": {},
            "streamingData": { "adaptiveFormats": [] }
        });
        assert_eq!(extract_loudness_db(&json), None);
    }

    #[test]
    fn allows_only_local_and_tauri_proxy_origins() {
        assert!(is_allowed_proxy_origin("tauri://localhost"));
        assert!(is_allowed_proxy_origin("http://tauri.localhost"));
        assert!(is_allowed_proxy_origin("https://tauri.localhost"));
        assert!(is_allowed_proxy_origin("http://127.0.0.1:1420"));
        assert!(is_allowed_proxy_origin("http://localhost:1420"));
        assert!(!is_allowed_proxy_origin("https://evil.example"));
        assert!(!is_allowed_proxy_origin("http://127.0.0.1.evil.example"));
        assert!(!is_allowed_proxy_origin("http://localhost:abc"));
    }

    #[test]
    fn parses_content_range_totals() {
        assert_eq!(parse_content_range_total("bytes 0-255/12345678"), Some(12345678));
        assert_eq!(parse_content_range_total("bytes 0-255/*"), None);
        assert_eq!(parse_content_range_total("invalid"), None);
    }

    #[test]
    fn token_vault_deduplicates_repeated_urls_and_evicts_reverse_index() {
        let mut vault = TokenVault::new();
        let headers = vec![("User-Agent".to_owned(), "UA".to_owned())];
        let t1 = vault.insert("https://example.com/a.m3u8".to_owned(), headers.clone());
        let t2 = vault.insert("https://example.com/a.m3u8".to_owned(), headers.clone());
        assert_eq!(t1, t2);
        assert_eq!(vault.map.len(), 1);
        assert_eq!(vault.reverse.len(), 1);
        for i in 0..48_005 {
            vault.insert(format!("https://example.com/seg/{i}.ts"), vec![]);
        }
        assert!(vault.get(&t1).is_none());
        assert!(vault
            .reverse
            .get(&("https://example.com/a.m3u8".to_owned(), headers))
            .is_none());
        assert_eq!(vault.map.len(), 48_000);
        assert_eq!(vault.reverse.len(), 48_000);
    }

    #[test]
    fn live_keeps_higher_he_aac_rendition_until_lc_is_available() {
        let master = r#"#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="he",URI="he.m3u8"
#EXT-X-STREAM-INF:RESOLUTION=1920x1080,CODECS="avc1,mp4a.40.2"
hd.m3u8
#EXT-X-STREAM-INF:RESOLUTION=2560x1440,CODECS="avc1,mp4a.40.5",AUDIO="he"
# comment

qhd.m3u8"#;
        let live = normalize_hls_audio_lines(master, true).join("\n");
        assert!(live.contains("qhd.m3u8") && live.contains("he.m3u8") && live.contains("hd.m3u8"));
        assert!(!normalize_hls_audio_lines(master, false).join("\n").contains("qhd.m3u8"));
        let both = format!("{master}\n#EXT-X-STREAM-INF:RESOLUTION=2560x1440,CODECS=\"avc1,mp4a.40.2\"\nlc.m3u8");
        let high_fps = both.replace("AUDIO=\"he\"", "AUDIO=\"he\",FRAME-RATE=59.94");
        assert!(normalize_hls_audio_lines(&high_fps, true).join("\n").contains("qhd.m3u8"));
        let live = normalize_hls_audio_lines(&both, true).join("\n");
        assert!(live.contains("lc.m3u8") && !live.contains("qhd.m3u8") && !live.contains("he.m3u8"));
    }

    #[test]
    fn live_master_caps_video_before_audio_selection_and_keeps_vod() {
        let master = "#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=3840x2160,CODECS=\"mp4a.40.2\"\n# comment\n\n4k.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=2560x1440,CODECS=\"mp4a.40.5\"\n2k.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080\nhd.m3u8";
        let live = normalize_hls_audio_lines(master, true).join("\n");
        assert!(!live.contains("2160") && !live.contains("4k.m3u8"));
        assert!(live.contains("2k.m3u8") && live.contains("hd.m3u8"));
        assert!(normalize_hls_audio_lines(master, false).join("\n").contains("4k.m3u8"));
    }

    #[test]
    fn late_live_detection_preserves_initial_variant_alias_after_rewrite() {
        let mut vault = TokenVault::new();
        let variant_url = "https://example.com/live/variant.m3u8".to_owned();
        let variant_headers = vec![("User-Agent".to_owned(), "UA".to_owned())];
        let token = vault.insert(variant_url.clone(), variant_headers.clone());
        // Simulate rewrite_m3u8 detecting a live media playlist (no #EXT-X-ENDLIST)
        vault.live.mark_live("livevid1234");
        vault
            .live
            .remember_alias("livevid1234", &token, (variant_url.clone(), variant_headers.clone()));
        for i in 0..48_010 {
            vault.insert(format!("https://example.com/vod/{i}.ts"), vec![]);
        }
        assert!(vault.get(&token).is_none());
        assert_eq!(
            vault.live.get("livevid1234", &token),
            Some((variant_url, variant_headers))
        );
    }

    #[test]
    fn upstream_error_status_mapping_preserves_specific_codes() {
        assert_eq!(map_upstream_error_status(StatusCode::FORBIDDEN), "403 Forbidden");
        assert_eq!(map_upstream_error_status(StatusCode::NOT_FOUND), "404 Not Found");
        assert_eq!(map_upstream_error_status(StatusCode::GONE), "410 Gone");
        assert_eq!(
            map_upstream_error_status(StatusCode::TOO_MANY_REQUESTS),
            "429 Too Many Requests"
        );
        assert_eq!(
            map_upstream_error_status(StatusCode::SERVICE_UNAVAILABLE),
            "503 Service Unavailable"
        );
        assert_eq!(
            map_upstream_error_status(StatusCode::INTERNAL_SERVER_ERROR),
            "502 Bad Gateway"
        );
    }
}
