use std::{collections::HashMap, sync::OnceLock, time::{Duration, Instant}};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
#[cfg(not(target_os = "android"))]
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    sync::RwLock,
};
use url::Url;

use crate::{
    model::{safe_artwork, valid_channel_id, AppError, Result, Subscription},
    store::Store,
};

const SCOPE: &str = "https://www.googleapis.com/auth/youtube.readonly openid profile email";
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const SUBS_API_URL: &str = "https://www.googleapis.com/youtube/v3/subscriptions";
const CHANNELS_API_URL: &str = "https://www.googleapis.com/youtube/v3/channels";
const USERINFO_URL: &str = "https://www.googleapis.com/oauth2/v3/userinfo";
const ACCESS_TOKEN_TTL: Duration = Duration::from_secs(45 * 60);
include!(concat!(env!("OUT_DIR"), "/oauth_config.rs"));

static TOKEN_CACHE: OnceLock<RwLock<Option<(String, Instant)>>> = OnceLock::new();

fn token_cache() -> &'static RwLock<Option<(String, Instant)>> {
    TOKEN_CACHE.get_or_init(|| RwLock::new(None))
}

async fn cache_access_token(token: &str) {
    if token.is_empty() {
        return;
    }
    let mut guard = token_cache().write().await;
    *guard = Some((token.to_owned(), Instant::now()));
}

async fn clear_cached_access_token() {
    let mut guard = token_cache().write().await;
    *guard = None;
}

pub async fn current_access_token(store: &Store) -> Option<String> {
    {
        let guard = token_cache().read().await;
        if let Some((token, created)) = guard.as_ref() {
            if created.elapsed() < ACCESS_TOKEN_TTL && !token.is_empty() {
                return Some(token.clone());
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        let cfg = load_config(store).ok().flatten()?;
        let saved = saved_session().ok().flatten()?;
        if saved.client_id != cfg.client_id {
            return None;
        }
        let http = Client::builder().timeout(Duration::from_secs(8)).build().ok()?;
        let mut form = vec![
            ("client_id", cfg.client_id.as_str()),
            ("refresh_token", saved.refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ];
        if !cfg.client_secret.is_empty() {
            form.push(("client_secret", cfg.client_secret.as_str()));
        }
        let res = http.post(TOKEN_URL).form(&form).send().await.ok()?;
        if !res.status().is_success() {
            return None;
        }
        let tok = res.json::<TokenResponse>().await.ok()?;
        if tok.access_token.is_empty() {
            return None;
        }
        cache_access_token(&tok.access_token).await;
        return Some(tok.access_token);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = store;
        None
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleOAuthConfig {
    pub client_id: String,
    #[serde(default)]
    pub client_secret: String,
}

fn sha256(data: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(data).into()
}
fn base64url(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleProfile {
    pub name: String,
    pub email: String,
    pub avatar: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthStatus {
    configured: bool,
    connected: bool,
    platform: &'static str,
    last_synced_at: Option<serde_json::Value>,
    profile: Option<GoogleProfile>,
}

#[derive(Serialize, Deserialize)]
struct SavedSession { client_id: String, refresh_token: String }

#[cfg(target_os = "windows")]
fn credential() -> Result<keyring::Entry> {
    keyring::Entry::new("vn.dmusic.app", "google-youtube").map_err(|_| AppError::Storage)
}
#[cfg(target_os = "windows")]
fn saved_session() -> Result<Option<SavedSession>> {
    match credential()?.get_password() {
        Ok(s) => serde_json::from_str(&s).map(Some).map_err(|_| AppError::Storage),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(AppError::Storage),
    }
}
#[cfg(not(target_os = "windows"))]
fn saved_session() -> Result<Option<SavedSession>> { Ok(None) }

fn load_saved_profile(store: &Store) -> Option<GoogleProfile> {
    store
        .setting("google_profile")
        .ok()
        .flatten()
        .and_then(|v| {
            if v.is_null() {
                None
            } else {
                serde_json::from_value::<GoogleProfile>(v).ok()
            }
        })
        .filter(|p| !p.name.is_empty() || !p.email.is_empty() || !p.avatar.is_empty())
}

pub fn status(store: &Store) -> Result<OAuthStatus> {
    Ok(OAuthStatus {
        configured: cfg!(target_os = "android") || load_config(store)?.is_some(),
        connected: if cfg!(target_os = "android") {
            store.setting("google_connected")?.and_then(|v| v.as_bool()).unwrap_or(false)
        } else { saved_session()?.is_some() },
        platform: if cfg!(target_os = "android") { "android" } else { "desktop" },
        last_synced_at: store.setting("google_last_sync")?,
        profile: load_saved_profile(store),
    })
}

pub async fn status_with_profile(store: &Store) -> Result<OAuthStatus> {
    let mut current = status(store)?;
    #[cfg(target_os = "windows")]
    if current.connected && current.profile.as_ref().is_none_or(|p| p.avatar.is_empty() && p.name.is_empty()) {
        if let (Ok(Some(cfg)), Ok(Some(saved))) = (load_config(store), saved_session()) {
            if saved.client_id == cfg.client_id {
                if let Ok(http) = Client::builder().timeout(Duration::from_secs(12)).build() {
                    let mut form = vec![
                        ("client_id", cfg.client_id.as_str()),
                        ("refresh_token", saved.refresh_token.as_str()),
                        ("grant_type", "refresh_token"),
                    ];
                    if !cfg.client_secret.is_empty() {
                        form.push(("client_secret", &cfg.client_secret));
                    }
                    if let Ok(res) = http.post(TOKEN_URL).form(&form).send().await {
                        if res.status().is_success() {
                            if let Ok(tok) = res.json::<TokenResponse>().await {
                                if let Some(profile) = fetch_google_profile(&http, &tok.access_token, None).await {
                                    if let Ok(val) = serde_json::to_value(&profile) {
                                        let _ = store.set_setting("google_profile", &val);
                                    }
                                    current.profile = Some(profile);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(current)
}

pub async fn disconnect(app: &AppHandle, store: &Store) -> Result<()> {
    #[cfg(target_os = "android")]
    crate::device::call(app, "disconnectGoogle", serde_json::json!({})).await?;
    #[cfg(target_os = "windows")]
    {
        if let Some(session) = saved_session()? {
            let response = Client::new().post("https://oauth2.googleapis.com/revoke")
                .timeout(Duration::from_secs(15)).form(&[("token", session.refresh_token)])
                .send().await.map_err(|_| AppError::ProviderUnavailable)?;
            if !response.status().is_success() && response.status().as_u16() != 400 {
                return Err(AppError::ProviderUnavailable);
            }
        }
        match credential()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => (),
            Err(_) => return Err(AppError::Storage),
        }
    }
    let _ = app;
    clear_cached_access_token().await;
    store.set_setting("google_connected", &false.into())?;
    store.set_setting("google_profile", &serde_json::Value::Null)?;
    Ok(())
}

pub fn load_config(store: &Store) -> Result<Option<GoogleOAuthConfig>> {
    let built_id = DMUSIC_GOOGLE_CLIENT_ID;
    let Some(val) = store.setting("google_oauth")? else {
        return Ok((!built_id.is_empty()).then(|| GoogleOAuthConfig {
            client_id: built_id.to_owned(), client_secret: DMUSIC_GOOGLE_CLIENT_SECRET.to_owned(),
        }));
    };
    let mut cfg: GoogleOAuthConfig = serde_json::from_value(val).map_err(|_| AppError::Storage)?;
    if cfg.client_id.trim().is_empty() {
        return Ok(None);
    }
    if cfg.client_secret.trim().is_empty()
        && cfg.client_id.trim() == built_id
        && !DMUSIC_GOOGLE_CLIENT_SECRET.is_empty()
    {
        cfg.client_secret = DMUSIC_GOOGLE_CLIENT_SECRET.to_owned();
    }
    Ok(Some(cfg))
}

pub fn save_config(store: &Store, config: &GoogleOAuthConfig) -> Result<()> {
    let client_id = config.client_id.trim();
    let client_secret = config.client_secret.trim();
    if client_id.is_empty()
        || client_id.len() > 256
        || client_secret.len() > 256
        || client_id.chars().any(char::is_control)
        || client_secret.chars().any(char::is_control)
    {
        return Err(AppError::InvalidInput);
    }
    let cleaned = GoogleOAuthConfig {
        client_id: client_id.to_owned(),
        client_secret: client_secret.to_owned(),
    };
    store.set_setting(
        "google_oauth",
        &serde_json::to_value(cleaned).map_err(|_| AppError::Storage)?,
    )
}

async fn write_callback_html(
    stream: &mut tokio::net::TcpStream,
    ok: bool,
    message: &str,
) -> std::io::Result<()> {
    let title = if ok {
        "Đã kết nối Google"
    } else {
        "Chưa hoàn tất đăng nhập"
    };
    let body = format!(
        "<!doctype html><html lang='vi'><head><meta charset='utf-8'><title>{title}</title>\
         <style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0b10;\
         color:#f4f4f8;font-family:system-ui,sans-serif}}.card{{max-width:420px;padding:28px;\
         border-radius:20px;background:#141620;border:1px solid rgba(255,255,255,.14);text-align:center}}\
         h1{{font-size:20px;margin:0 0 10px}}p{{font-size:14px;color:#b8bdd0;margin:0;line-height:1.5}}</style>\
         </head><body><div class='card'><h1>{title}</h1><p>{message}</p></div></body></html>"
    );
    let status = if ok { "200 OK" } else { "400 Bad Request" };
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(resp.as_bytes()).await
}

async fn wait_for_code(listener: TcpListener, expected_state: &str) -> Result<String> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(180);
    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(AppError::Timeout);
        }
        let Ok(accepted) = tokio::time::timeout(remaining, listener.accept()).await else {
            return Err(AppError::Timeout);
        };
        let Ok((mut socket, _)) = accepted else {
            continue;
        };
        let mut reader = BufReader::new(&mut socket);
        let mut line = String::new();
        if tokio::time::timeout(Duration::from_secs(3), (&mut reader).take(8192).read_line(&mut line))
            .await.ok().and_then(|v| v.ok()).unwrap_or(0) == 0 {
            continue;
        }
        let path = line.split_whitespace().nth(1).unwrap_or("/");
        if path.split('?').next() != Some("/callback") {
            let _ = write_callback_html(&mut socket, false, "Đang chờ xác thực...").await;
            continue;
        }
        let Ok(parsed) = Url::parse(&format!("http://127.0.0.1{path}")) else {
            let _ = write_callback_html(&mut socket, false, "Phản hồi không hợp lệ.").await;
            return Err(AppError::InvalidInput);
        };
        let params: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
        if params.get("state").map(String::as_str) != Some(expected_state) {
            let _ = write_callback_html(&mut socket, false, "Phiên xác thực không khớp.").await;
            continue;
        }
        if params.contains_key("error") {
            let _ = write_callback_html(
                &mut socket,
                false,
                "Bạn đã hủy hoặc Google từ chối cấp quyền. Bạn có thể đóng tab này.",
            )
            .await;
            return Err(AppError::AuthDenied);
        }
        if params.get("state").map(String::as_str) != Some(expected_state) {
            let _ = write_callback_html(&mut socket, false, "Mã xác thực state không khớp.").await;
            return Err(AppError::InvalidInput);
        }
        let Some(code) = params.get("code").filter(|c| !c.is_empty()).cloned() else {
            let _ = write_callback_html(&mut socket, false, "Thiếu mã code từ Google.").await;
            return Err(AppError::InvalidInput);
        };
        let _ = write_callback_html(
            &mut socket,
            true,
            "Đã nhận phản hồi Google. Quay lại DMusic để xem kết quả đồng bộ.",
        )
        .await;
        return Ok(code);
    }
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
}

#[derive(Deserialize)]
struct SubsApiResponse {
    #[serde(default)]
    items: Vec<SubApiItem>,
    #[serde(rename = "nextPageToken")]
    next_page_token: Option<String>,
}

#[derive(Deserialize)]
struct SubApiItem {
    snippet: Option<SubApiSnippet>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubApiSnippet {
    title: Option<String>,
    resource_id: Option<SubResourceId>,
    thumbnails: Option<SubThumbnails>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubResourceId {
    channel_id: Option<String>,
}

#[derive(Deserialize)]
struct SubThumbnails {
    medium: Option<SubThumb>,
    default: Option<SubThumb>,
}

#[derive(Deserialize)]
struct SubThumb {
    url: String,
}

pub async fn sync_youtube_subscriptions(
    app: &AppHandle, store: &Store, config: Option<GoogleOAuthConfig>, switch_account: bool,
) -> Result<Vec<Subscription>> {
    if let Some(c) = config.filter(|c| !c.client_id.trim().is_empty()) { save_config(store, &c)?; }
    let http = Client::builder().timeout(Duration::from_secs(20)).build().map_err(|_| AppError::ProviderUnavailable)?;
    #[cfg(target_os = "android")]
    let (access_token, fallback_email) = {
        let result = crate::device::call(app, "authorizeGoogle", serde_json::json!({"switchAccount": switch_account})).await?;
        let token = result.get("accessToken").and_then(|v| v.as_str()).ok_or(AppError::AuthRequired)?.to_owned();
        let email = result.get("email").and_then(|v| v.as_str()).map(str::to_owned).filter(|s| !s.is_empty());
        (token, email)
    };
    #[cfg(not(target_os = "android"))]
    let (access_token, fallback_email): (String, Option<String>) = {
        let cfg = load_config(store)?.ok_or(AppError::OAuthNotConfigured)?;
        let mut token = None;
        if !switch_account {
            if let Some(saved) = saved_session()?.filter(|s| s.client_id == cfg.client_id) {
                let mut form = vec![("client_id", cfg.client_id.as_str()), ("refresh_token", saved.refresh_token.as_str()), ("grant_type", "refresh_token")];
                if !cfg.client_secret.is_empty() { form.push(("client_secret", &cfg.client_secret)); }
                let res = http.post(TOKEN_URL).form(&form).send().await.map_err(|_| AppError::ProviderUnavailable)?;
                if res.status().is_success() {
                    token = Some(res.json::<TokenResponse>().await.map_err(|_| AppError::ProviderUnavailable)?.access_token);
                } else {
                    let invalid = res.json::<serde_json::Value>().await.unwrap_or_default();
                    if invalid.get("error").and_then(|v| v.as_str()) != Some("invalid_grant") { return Err(AppError::ProviderUnavailable); }
                }
            }
        }
        (match token { Some(t) => t, None => authorize_desktop(app, &cfg, &http).await? }, None)
    };
    cache_access_token(&access_token).await;
    let collected = fetch_subscriptions(&http, &access_token).await?;
    let result = store.replace_google_subscriptions(&collected)?;
    if let Some(profile) = fetch_google_profile(&http, &access_token, fallback_email.as_deref()).await {
        if let Ok(val) = serde_json::to_value(&profile) {
            let _ = store.set_setting("google_profile", &val);
        }
    }
    store.set_setting("google_connected", &true.into())?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
    store.set_setting("google_last_sync", &now.into())?;
    Ok(result)
}

#[cfg(not(target_os = "android"))]
async fn authorize_desktop(app: &AppHandle, cfg: &GoogleOAuthConfig, http: &Client) -> Result<String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| AppError::ProviderUnavailable)?;
    let port = listener
        .local_addr()
        .map_err(|_| AppError::ProviderUnavailable)?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let verifier = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let challenge = base64url(&sha256(verifier.as_bytes()));
    let state = uuid::Uuid::new_v4().simple().to_string();

    let mut auth_url = Url::parse(AUTH_URL).map_err(|_| AppError::InvalidInput)?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", &cfg.client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &state)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent select_account");

    app.opener()
        .open_url(auth_url.as_str(), None::<&str>)
        .map_err(|_| AppError::MediaUnavailable)?;

    let code = wait_for_code(listener, &state).await?;

    let mut form = vec![
        ("code", code.as_str()),
        ("client_id", cfg.client_id.as_str()),
        ("redirect_uri", redirect_uri.as_str()),
        ("grant_type", "authorization_code"),
        ("code_verifier", verifier.as_str()),
    ];
    if !cfg.client_secret.is_empty() {
        form.push(("client_secret", cfg.client_secret.as_str()));
    }

    let token_resp = http
        .post(TOKEN_URL)
        .form(&form)
        .send()
        .await
        .map_err(|_| AppError::ProviderUnavailable)?;
    if !token_resp.status().is_success() { return Err(AppError::AuthRequired); }
    let token: TokenResponse = token_resp
        .json()
        .await
        .map_err(|_| AppError::ProviderUnavailable)?;

    #[cfg(target_os = "windows")]
    {
        let refresh_token = token.refresh_token.ok_or(AppError::AuthRequired)?;
        let session = SavedSession { client_id: cfg.client_id.clone(), refresh_token };
        credential()?.set_password(&serde_json::to_string(&session).map_err(|_| AppError::Storage)?).map_err(|_| AppError::Storage)?;
    }
    Ok(token.access_token)
}

async fn fetch_google_profile(
    http: &Client,
    access_token: &str,
    fallback_email: Option<&str>,
) -> Option<GoogleProfile> {
    let mut name = String::new();
    let mut email = fallback_email.unwrap_or("").trim().to_owned();
    let mut avatar = String::new();

    if let Ok(resp) = http
        .get(USERINFO_URL)
        .bearer_auth(access_token)
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if let Some(n) = val.get("name").and_then(|v| v.as_str()) {
                    name = n.trim().chars().filter(|c| !c.is_control()).take(80).collect();
                }
                if let Some(e) = val.get("email").and_then(|v| v.as_str()) {
                    email = e.trim().chars().filter(|c| !c.is_control()).take(120).collect();
                }
                if let Some(pic) = val.get("picture").and_then(|v| v.as_str()) {
                    if pic.len() <= 2048 && safe_artwork(pic) {
                        avatar = pic.to_owned();
                    }
                }
            }
        }
    }

    if name.is_empty() || avatar.is_empty() {
        if let Ok(resp) = http
            .get(CHANNELS_API_URL)
            .bearer_auth(access_token)
            .query(&[("part", "snippet"), ("mine", "true")])
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(body) = resp.json::<SubsApiResponse>().await {
                    if let Some(snippet) = body.items.into_iter().find_map(|i| i.snippet) {
                        if name.is_empty() {
                            if let Some(t) = snippet.title {
                                name = t.trim().chars().filter(|c| !c.is_control()).take(80).collect();
                            }
                        }
                        if avatar.is_empty() {
                            if let Some(url) = snippet
                                .thumbnails
                                .and_then(|t| t.medium.or(t.default))
                                .map(|t| t.url)
                                .filter(|u| u.len() <= 2048 && safe_artwork(u))
                            {
                                avatar = url;
                            }
                        }
                    }
                }
            }
        }
    }

    if name.is_empty() && email.is_empty() && avatar.is_empty() {
        None
    } else {
        if name.is_empty() && !email.is_empty() {
            name = email.split('@').next().unwrap_or("Google").to_owned();
        }
        Some(GoogleProfile { name, email, avatar })
    }
}

async fn fetch_subscriptions(http: &Client, access_token: &str) -> Result<Vec<Subscription>> {
    let mut collected = Vec::new();
    let mut page_token: Option<String> = None;
    for _ in 0..40 {
        let mut req = http
            .get(SUBS_API_URL)
            .bearer_auth(access_token)
            .query(&[
                ("part", "snippet"),
                ("mine", "true"),
                ("maxResults", "50"),
            ]);
        if let Some(pt) = &page_token {
            req = req.query(&[("pageToken", pt.as_str())]);
        }
        let resp = req
            .send()
            .await
            .map_err(|_| AppError::ProviderUnavailable)?;
        if resp.status().as_u16() == 429 {
            return Err(AppError::RateLimited);
        }
        if resp.status().as_u16() == 401 { return Err(AppError::AuthRequired); }
        if !resp.status().is_success() {
            return Err(AppError::ProviderUnavailable);
        }
        let body: SubsApiResponse = resp
            .json()
            .await
            .map_err(|_| AppError::ProviderUnavailable)?;
        for item in body.items {
            let Some(snippet) = item.snippet else {
                continue;
            };
            let Some(channel_id) = snippet.resource_id.and_then(|r| r.channel_id) else {
                continue;
            };
            if !valid_channel_id(&channel_id) {
                continue;
            }
            let name = snippet
                .title
                .map(|t| t.trim().chars().filter(|c| !c.is_control()).take(80).collect::<String>())
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| channel_id.clone());
            let avatar = snippet
                .thumbnails
                .and_then(|t| t.medium.or(t.default))
                .map(|t| t.url)
                .filter(|u| u.len() <= 2048 && safe_artwork(u))
                .unwrap_or_default();
            collected.push(Subscription {
                channel_id,
                name,
                avatar,
                handle: String::new(),
                subscribed_at: 0,
            });
        }
        match body.next_page_token {
            Some(next) if !next.is_empty() => page_token = Some(next),
            _ => { page_token = None; break; },
        }
    }

    if page_token.is_some() { return Err(AppError::RateLimited); }
    Ok(collected)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_sha256_and_base64url_match_rfc_vectors() {
        let digest = sha256(b"abc");
        let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(
            hex,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            base64url(&sha256(b"dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }
}
