use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub image: String,
    pub duration: u32,
    pub album: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Library {
    pub favorites: Vec<String>,
    pub playlists: Vec<Playlist>,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Subscription {
    pub channel_id: String,
    pub name: String,
    #[serde(default)]
    pub avatar: String,
    #[serde(default)]
    pub handle: String,
    #[serde(default)]
    pub subscribed_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AppError {
    InvalidInput,
    BackupTooLarge,
    Storage,
    NotFound,
    ProviderDisabled,
    ProviderUnavailable,
    AudiusUnavailable,
    SoundCloudUnavailable,
    StreamUnavailable,
    Timeout,
    RateLimited,
    MediaUnavailable,
    AuthRequired,
    AuthDenied,
    OAuthNotConfigured,
}

impl From<rusqlite::Error> for AppError {
    fn from(error: rusqlite::Error) -> Self {
        eprintln!("SQLite: {error}");
        Self::Storage
    }
}

pub type Result<T> = std::result::Result<T, AppError>;

pub fn valid_id(id: &str, max: usize) -> bool {
    !id.is_empty()
        && id.len() <= max
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

pub fn video_id(id: &str) -> Option<&str> {
    id.strip_prefix("ytm:")
        .or_else(|| id.strip_prefix("yt:"))
        .filter(|id| id.len() == 11 && valid_id(id, 11))
}

pub fn audius_id(id: &str) -> Option<&str> {
    id.strip_prefix("audius:").filter(|id| {
        id.len() <= 24 && !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric())
    })
}

pub fn soundcloud_id(id: &str) -> Option<&str> {
    id.strip_prefix("sc:")
        .filter(|id| !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()))
}

pub fn remote_track_id(id: &str) -> bool {
    video_id(id).is_some() || audius_id(id).is_some() || soundcloud_id(id).is_some()
}

pub fn valid_track_id(id: &str) -> bool {
    remote_track_id(id)
        || id.strip_prefix("local:").is_some_and(|id| valid_id(id, 64))
        || id.strip_prefix("demo-").is_some_and(|id| valid_id(id, 16))
}

pub fn valid_channel_id(id: &str) -> bool {
    id.starts_with("UC") && id.len() >= 10 && id.len() <= 32 && valid_id(id, 32)
}

pub fn safe_artwork(raw: &str) -> bool {
    if raw.chars().any(|c| c.is_control() || c.is_whitespace() || matches!(c, '"' | '\'' | '\\' | '(' | ')')) {
        return false;
    }
    url::Url::parse(raw).is_ok_and(|url| {
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.port().is_none()
            && url.host_str().is_some_and(|host| {
                host == "images.unsplash.com"
                    || [
                        "ytimg.com",
                        "googleusercontent.com",
                        "ggpht.com",
                        "audius.co",
                        "audiusindex.org",
                        "open-audio-validator.com",
                        "monophonic.digital",
                        "theblueprint.xyz",
                        "figment.io",
                        "sndcdn.com",
                        "dearrow-thumb.ajay.app",
                    ]
                    .iter()
                    .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
            })
    })
}
