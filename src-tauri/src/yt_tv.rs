use std::{
    collections::HashSet,
    sync::{
        atomic::{AtomicU64, Ordering},
        OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use base64::Engine as _;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::sync::RwLock;

use crate::{
    catalog::CacheSource,
    model::{safe_artwork, valid_channel_id, valid_id, AppError, Result, Subscription},
    store::Store,
    youtube::{YtFeedResult, YtVideo},
    yt_services,
};

// Public YouTube TV OAuth client (same device-code flow used by SmartTube & Stream Tube).
const TV_CLIENT_ID: &str =
    "861556708454-d6dlm3lh05idd8npek18k6be8ba3oc68.apps.googleusercontent.com";
const TV_CLIENT_SECRET: &str = "SboVhoG9s0rNafixCSGGKXAT";
const TV_SCOPE: &str =
    "http://gdata.youtube.com https://www.googleapis.com/auth/youtube-paid-content";
const TV_VERSION: &str = "7.20251120.13.00";
const TV_UA: &str = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/25.lts.30.1034943-gold (unlike Gecko), Unknown_TV_Unknown_0/Unknown (Unknown, Unknown)";
const WEB_VERSION: &str = "2.20251120.00.00";
const WEB_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ACTIVATE_URL: &str = "https://www.youtube.com/activate";
const DEVICE_CODE_URL: &str = "https://www.youtube.com/o/oauth2/device/code";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const ACCESS_TOKEN_TTL: Duration = Duration::from_secs(45 * 60);
const SESSION_SETTING_KEY: &str = "yt_tv_session";
const ACCOUNT_SETTING_KEY: &str = "yt_tv_account";
const SYNCED_SETTING_KEY: &str = "yt_tv_last_sync";

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TvAccount {
    pub name: String,
    #[serde(default)]
    pub handle: String,
    #[serde(default)]
    pub avatar: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TvStatus {
    pub connected: bool,
    pub account: Option<TvAccount>,
    pub last_synced_at: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TvDeviceCode {
    pub device_code: String,
    pub user_code: String,
    pub verification_url: String,
    pub interval: u64,
    pub expires_in: u64,
    #[serde(default)]
    pub login_epoch: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TvPollResult {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<TvAccount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub committed: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct StoredTvSession {
    refresh_token: String,
    #[serde(default)]
    account: Option<TvAccount>,
}

static TV_TOKEN_CACHE: OnceLock<RwLock<Option<(String, Instant, Duration, u64)>>> = OnceLock::new();
static ACCOUNT_PROBE_BACKOFF: OnceLock<RwLock<Option<Instant>>> = OnceLock::new();
static ACCOUNT_PROBE_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
static TV_SESSION_EPOCH: AtomicU64 = AtomicU64::new(1);
static TV_LOGIN_GLOBAL_EPOCH: AtomicU64 = AtomicU64::new(1);
static TV_LOGIN_ATTEMPT_SEQ: AtomicU64 = AtomicU64::new(1);
static TV_CANCELLED_ATTEMPTS: OnceLock<std::sync::Mutex<HashSet<u64>>> = OnceLock::new();
static TV_LOGIN_COMMIT_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

pub fn current_session_epoch() -> u64 {
    TV_SESSION_EPOCH.load(Ordering::Acquire)
}

pub fn current_login_global_epoch() -> u64 {
    TV_LOGIN_GLOBAL_EPOCH.load(Ordering::Acquire)
}

fn cancelled_attempts() -> &'static std::sync::Mutex<HashSet<u64>> {
    TV_CANCELLED_ATTEMPTS.get_or_init(|| std::sync::Mutex::new(HashSet::new()))
}

fn login_commit_lock() -> &'static tokio::sync::Mutex<()> {
    TV_LOGIN_COMMIT_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

pub fn begin_login_attempt() -> u64 {
    TV_LOGIN_ATTEMPT_SEQ.fetch_add(1, Ordering::AcqRel)
}

pub fn cancel_login(attempt_id: Option<u64>) -> u64 {
    match attempt_id {
        Some(id) if id > 0 => {
            if let Ok(mut set) = cancelled_attempts().lock() {
                if set.len() >= 128 {
                    let drop_keys: Vec<u64> = set.iter().copied().take(64).collect();
                    for k in drop_keys {
                        set.remove(&k);
                    }
                }
                set.insert(id);
            }
            current_login_global_epoch()
        }
        _ => {
            if let Ok(mut set) = cancelled_attempts().lock() {
                set.clear();
            }
            TV_LOGIN_GLOBAL_EPOCH.fetch_add(1, Ordering::AcqRel) + 1
        }
    }
}

fn login_attempt_active(attempt_id: Option<u64>, global_epoch: u64) -> bool {
    if current_login_global_epoch() != global_epoch {
        return false;
    }
    match attempt_id {
        Some(id) if id > 0 => cancelled_attempts()
            .lock()
            .map(|set| !set.contains(&id))
            .unwrap_or(false),
        _ => true,
    }
}

pub fn session_cache_scope(store: &Store) -> String {
    let Some(session) = load_session(store) else {
        return "none".to_owned();
    };
    let hash = Sha256::digest(session.refresh_token.as_bytes());
    hash.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

fn account_probe_lock() -> &'static tokio::sync::Mutex<()> {
    ACCOUNT_PROBE_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn account_probe_backoff() -> &'static RwLock<Option<Instant>> {
    ACCOUNT_PROBE_BACKOFF.get_or_init(|| RwLock::new(None))
}

async fn clear_account_probe_backoff() {
    *account_probe_backoff().write().await = None;
}

fn tv_token_cache() -> &'static RwLock<Option<(String, Instant, Duration, u64)>> {
    TV_TOKEN_CACHE.get_or_init(|| RwLock::new(None))
}

async fn cache_token_locked(token: &str, expires_in_secs: Option<u64>, expected_epoch: u64) {
    if token.is_empty() || current_session_epoch() != expected_epoch {
        return;
    }
    let ttl = expires_in_secs
        .map(|s| s.saturating_sub(120).clamp(60, 3300))
        .map(Duration::from_secs)
        .unwrap_or(ACCESS_TOKEN_TTL);
    *tv_token_cache().write().await = Some((token.to_owned(), Instant::now(), ttl, expected_epoch));
}

async fn clear_token_cache_locked() {
    *tv_token_cache().write().await = None;
}

async fn clear_token_cache_if_epoch(expected_epoch: u64) {
    let _commit_guard = login_commit_lock().lock().await;
    if current_session_epoch() == expected_epoch {
        clear_token_cache_locked().await;
    }
}

#[cfg(target_os = "windows")]
fn tv_credential() -> Result<keyring::Entry> {
    keyring::Entry::new("vn.dmusic.app", "youtube-tv-device").map_err(|_| AppError::Storage)
}

fn load_session(store: &Store) -> Option<StoredTvSession> {
    #[cfg(all(target_os = "windows", not(test)))]
    {
        if let Ok(entry) = tv_credential() {
            if let Ok(raw) = entry.get_password() {
                if let Ok(parsed) = serde_json::from_str::<StoredTvSession>(&raw) {
                    if !parsed.refresh_token.is_empty() {
                        return Some(parsed);
                    }
                }
            }
        }
    }
    store
        .setting(SESSION_SETTING_KEY)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value::<StoredTvSession>(v).ok())
        .filter(|s| !s.refresh_token.is_empty())
}

fn clear_tv_feed_cache(store: &Store) {
    for prefix in [
        "yt:home:tv",
        "yt:subs:tv",
        "yt:music:tv",
        "yt:history:tv",
        "yt:cat:",
    ] {
        let _ = store.cache_delete_prefix(prefix);
    }
    let _ = store.cache_delete("yt:avatar_map");
}

fn clean_account_text(raw: &str, max_chars: usize) -> String {
    raw.chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(max_chars)
        .collect()
}

fn valid_account(acct: TvAccount) -> Option<TvAccount> {
    let name = clean_account_text(&acct.name, 80);
    let handle = clean_account_text(&acct.handle, 120);
    let avatar = if acct.avatar.len() <= 2048 && safe_artwork(&acct.avatar) {
        acct.avatar
    } else {
        String::new()
    };
    (!name.is_empty() || !avatar.is_empty()).then_some(TvAccount {
        name,
        handle,
        avatar,
    })
}

fn update_stored_account_locked(store: &Store, account: &TvAccount, expected_epoch: u64) {
    if current_session_epoch() != expected_epoch {
        return;
    }
    let Some(clean) = valid_account(account.clone()) else {
        return;
    };
    if let Ok(val) = serde_json::to_value(&clean) {
        let _ = store.set_setting(ACCOUNT_SETTING_KEY, &val);
    }
    #[cfg(all(target_os = "windows", not(test)))]
    {
        if let Some(mut session) = load_session(store) {
            if current_session_epoch() != expected_epoch {
                return;
            }
            session.account = Some(clean);
            if let (Ok(raw), Ok(entry)) = (serde_json::to_string(&session), tv_credential()) {
                if entry.set_password(&raw).is_ok() {
                    let _ = store.set_setting(SESSION_SETTING_KEY, &Value::Null);
                }
            }
        }
    }
    #[cfg(any(not(target_os = "windows"), test))]
    {
        if let Some(mut session) = load_session(store) {
            if current_session_epoch() != expected_epoch {
                return;
            }
            session.account = Some(clean);
            if let Ok(val) = serde_json::to_value(&session) {
                let _ = store.set_setting(SESSION_SETTING_KEY, &val);
            }
        }
    }
}

async fn update_stored_account_checked(store: &Store, account: &TvAccount, expected_epoch: u64) {
    let _commit_guard = login_commit_lock().lock().await;
    update_stored_account_locked(store, account, expected_epoch);
}

fn save_session(store: &Store, session: &StoredTvSession) -> Result<()> {
    TV_SESSION_EPOCH.fetch_add(1, Ordering::AcqRel);
    #[cfg(all(target_os = "windows", not(test)))]
    {
        let raw = serde_json::to_string(session).map_err(|_| AppError::Storage)?;
        let entry = tv_credential().map_err(|_| AppError::Storage)?;
        entry.set_password(&raw).map_err(|_| AppError::Storage)?;
        let _ = store.set_setting(SESSION_SETTING_KEY, &Value::Null);
        match session.account.clone().and_then(valid_account) {
            Some(ref acct) => {
                if let Ok(val) = serde_json::to_value(acct) {
                    let _ = store.set_setting(ACCOUNT_SETTING_KEY, &val);
                }
            }
            None => {
                let _ = store.set_setting(ACCOUNT_SETTING_KEY, &Value::Null);
            }
        }
        clear_tv_feed_cache(store);
        return Ok(());
    }
    #[cfg(any(not(target_os = "windows"), test))]
    {
        let val = serde_json::to_value(session).map_err(|_| AppError::Storage)?;
        store.set_setting(SESSION_SETTING_KEY, &val)?;
        match session.account.clone().and_then(valid_account) {
            Some(ref acct) => {
                if let Ok(val) = serde_json::to_value(acct) {
                    let _ = store.set_setting(ACCOUNT_SETTING_KEY, &val);
                }
            }
            None => {
                let _ = store.set_setting(ACCOUNT_SETTING_KEY, &Value::Null);
            }
        }
        clear_tv_feed_cache(store);
        Ok(())
    }
}

fn delete_session(store: &Store) -> Result<()> {
    TV_SESSION_EPOCH.fetch_add(1, Ordering::AcqRel);
    #[cfg(all(target_os = "windows", not(test)))]
    {
        match tv_credential()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => (),
            Err(_) => return Err(AppError::Storage),
        }
    }
    clear_tv_feed_cache(store);
    store.set_setting(SESSION_SETTING_KEY, &Value::Null)?;
    store.set_setting(ACCOUNT_SETTING_KEY, &Value::Null)?;
    store.set_setting(SYNCED_SETTING_KEY, &Value::Null)?;
    Ok(())
}

fn load_account(store: &Store) -> Option<TvAccount> {
    store
        .setting(ACCOUNT_SETTING_KEY)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value::<TvAccount>(v).ok())
        .and_then(valid_account)
}

pub fn status(store: &Store) -> TvStatus {
    let session = load_session(store);
    let last_synced_at = if session.is_some() {
        store
            .setting(SYNCED_SETTING_KEY)
            .ok()
            .flatten()
            .and_then(|v| v.as_u64())
    } else {
        None
    };
    let account = session
        .as_ref()
        .and_then(|s| s.account.clone())
        .and_then(valid_account)
        .or_else(|| if session.is_some() { load_account(store) } else { None });
    TvStatus {
        connected: session.is_some(),
        account,
        last_synced_at,
    }
}

pub async fn status_with_profile(http: &Client, store: &Store) -> TvStatus {
    let start_epoch = current_session_epoch();
    let mut st = status(store);
    if st.connected {
        let needs_profile = st
            .account
            .as_ref()
            .is_none_or(|a| a.avatar.is_empty() || a.name.is_empty());
        if needs_profile {
            let _probe_guard = account_probe_lock().lock().await;
            if current_session_epoch() != start_epoch {
                return status(store);
            }
            st = status(store);
            let still_needs = st
                .account
                .as_ref()
                .is_none_or(|a| a.avatar.is_empty() || a.name.is_empty());
            let cooling_down = account_probe_backoff()
                .read()
                .await
                .is_some_and(|at| at.elapsed() < Duration::from_secs(60));
            if still_needs && !cooling_down {
                if let Some((tok, tok_epoch)) = current_access_token_with_epoch(http, store).await {
                    if current_session_epoch() != start_epoch {
                        return status(store);
                    }
                    if let Some(acct) = fetch_account_info(http, &tok, tok_epoch).await {
                        if current_session_epoch() != start_epoch {
                            return status(store);
                        }
                        update_stored_account_checked(store, &acct, start_epoch).await;
                        if !acct.name.is_empty() && !acct.avatar.is_empty() {
                            clear_account_probe_backoff().await;
                        } else {
                            *account_probe_backoff().write().await = Some(Instant::now());
                        }
                        st.account = Some(acct);
                    } else if current_session_epoch() != start_epoch {
                        return status(store);
                    } else {
                        *account_probe_backoff().write().await = Some(Instant::now());
                    }
                } else if current_session_epoch() != start_epoch {
                    return status(store);
                }
            }
        }
    }
    st
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyOAuthStatus {
    pub present: bool,
}

#[cfg(target_os = "windows")]
fn legacy_google_credential() -> Option<keyring::Entry> {
    keyring::Entry::new("vn.dmusic.app", "google-youtube").ok()
}

pub fn legacy_oauth_status(store: &Store) -> LegacyOAuthStatus {
    let has_setting = ["google_oauth", "google_connected", "google_profile"]
        .iter()
        .any(|k| {
            store
                .setting(k)
                .ok()
                .flatten()
                .is_some_and(|v| !v.is_null() && v != Value::Bool(false))
        });
    #[cfg(target_os = "windows")]
    let has_keyring = legacy_google_credential()
        .and_then(|e| e.get_password().ok())
        .is_some_and(|s| !s.is_empty());
    #[cfg(not(target_os = "windows"))]
    let has_keyring = false;
    LegacyOAuthStatus {
        present: has_setting || has_keyring,
    }
}

pub async fn disconnect_legacy_oauth(store: &Store) -> Result<()> {
    #[cfg(target_os = "windows")]
    {
        if let Some(entry) = legacy_google_credential() {
            if let Ok(raw) = entry.get_password() {
                if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                    if let Some(rt) = parsed
                        .get("refresh_token")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        if let Ok(http) = build_client() {
                            let _ = tokio::time::timeout(
                                Duration::from_secs(6),
                                http.post(REVOKE_URL).form(&[("token", rt)]).send(),
                            )
                            .await;
                        }
                    }
                }
            }
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => (),
                Err(_) => return Err(AppError::Storage),
            }
        }
    }
    for key in [
        "google_oauth",
        "google_connected",
        "google_profile",
        "google_last_sync",
        "google_subscription_ids",
    ] {
        store.set_setting(key, &Value::Null)?;
    }
    Ok(())
}

pub fn is_connected(store: &Store) -> bool {
    load_session(store).is_some()
}

fn build_client() -> Result<Client> {
    yt_services::build_http_client(
        Duration::from_secs(10),
        Duration::from_secs(20),
        yt_services::current_ip_family(),
    )
    .map_err(|_| AppError::ProviderUnavailable)
}

fn tv_context() -> Value {
    json!({
        "client": {
            "clientName": "TVHTML5",
            "clientVersion": TV_VERSION,
            "hl": "vi",
            "gl": "VN"
        }
    })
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

fn random_device_id() -> String {
    let u1 = uuid::Uuid::new_v4();
    let u2 = uuid::Uuid::new_v4();
    format!("{}{}", u1.simple(), u2.simple())[..32].to_owned()
}

pub async fn start_login(requested_attempt: Option<u64>) -> Result<TvDeviceCode> {
    let attempt_id = requested_attempt
        .filter(|id| *id > 0)
        .unwrap_or_else(begin_login_attempt);
    let start_global = current_login_global_epoch();
    if !login_attempt_active(Some(attempt_id), start_global) {
        return Err(AppError::AuthDenied);
    }
    let http = build_client()?;
    let body = json!({
        "client_id": TV_CLIENT_ID,
        "scope": TV_SCOPE,
        "device_id": random_device_id(),
        "device_model": "ytlr::"
    });
    let resp = http
        .post(DEVICE_CODE_URL)
        .json(&body)
        .send()
        .await
        .map_err(|_| AppError::ProviderUnavailable)?;
    if !login_attempt_active(Some(attempt_id), start_global) {
        return Err(AppError::AuthDenied);
    }
    if !resp.status().is_success() {
        return Err(AppError::ProviderUnavailable);
    }
    let v: Value = resp.json().await.map_err(|_| AppError::ProviderUnavailable)?;
    let device_code = v
        .get("device_code")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or(AppError::ProviderUnavailable)?
        .to_owned();
    let user_code = v
        .get("user_code")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or(AppError::ProviderUnavailable)?
        .to_owned();
    let mut activate = url::Url::parse(ACTIVATE_URL).map_err(|_| AppError::ProviderUnavailable)?;
    activate.query_pairs_mut().append_pair("user_code", &user_code);
    if !login_attempt_active(Some(attempt_id), start_global) {
        return Err(AppError::AuthDenied);
    }
    Ok(TvDeviceCode {
        device_code,
        user_code,
        verification_url: activate.into(),
        interval: v.get("interval").and_then(Value::as_u64).unwrap_or(5).max(3),
        expires_in: v.get("expires_in").and_then(Value::as_u64).unwrap_or(1800),
        login_epoch: attempt_id,
    })
}

fn build_device_poll_body(code: &str) -> Value {
    json!({
        "client_id": TV_CLIENT_ID,
        "client_secret": TV_CLIENT_SECRET,
        "device_code": code,
        "grant_type": "urn:ietf:params:oauth:grant-type:device_code"
    })
}

fn classify_poll_error(err: &str) -> &'static str {
    match err {
        "authorization_pending" => "pending",
        "slow_down" => "slow_down",
        "expired_token" => "expired",
        "access_denied" => "denied",
        _ => "error",
    }
}

pub async fn poll_login(
    store: &Store,
    device_code: &str,
    login_epoch: Option<u64>,
) -> Result<TvPollResult> {
    let code = device_code.trim();
    if code.is_empty() || code.len() > 512 {
        return Err(AppError::InvalidInput);
    }
    let start_global = current_login_global_epoch();
    if !login_attempt_active(login_epoch, start_global) {
        return Ok(TvPollResult {
            status: "cancelled".to_owned(),
            account: None,
            error: None,
            committed: Some(false),
        });
    }
    let http = build_client()?;
    let body = build_device_poll_body(code);
    let resp = http
        .post(TOKEN_URL)
        .json(&body)
        .send()
        .await
        .map_err(|_| AppError::ProviderUnavailable)?;
    if !login_attempt_active(login_epoch, start_global) {
        return Ok(TvPollResult {
            status: "cancelled".to_owned(),
            account: None,
            error: None,
            committed: Some(false),
        });
    }
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or_default();

    let err_opt = v
        .get("error")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    if !status.is_success() || err_opt.is_some() {
        let err = err_opt.unwrap_or("");
        let mapped = classify_poll_error(err);
        let detail = if mapped == "error" && !err.is_empty() {
            Some(err.chars().take(120).collect())
        } else {
            None
        };
        return Ok(TvPollResult {
            status: mapped.to_owned(),
            account: None,
            error: detail,
            committed: None,
        });
    }

    let access_token = v
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or(AppError::AuthRequired)?
        .to_owned();
    let refresh_token = v
        .get("refresh_token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or(AppError::AuthRequired)?
        .to_owned();
    let expires_in = v.get("expires_in").and_then(Value::as_u64);

    // Atomic commit boundary: persist DB session FIRST, then publish token cache under lock.
    // Return immediately after commit so a concurrent cancel cannot race a 3s profile fetch;
    // ytTvStatus/status_with_profile enriches the account metadata right after.
    {
        let _commit_guard = login_commit_lock().lock().await;
        if !login_attempt_active(login_epoch, start_global) {
            return Ok(TvPollResult {
                status: "cancelled".to_owned(),
                account: None,
                error: None,
                committed: Some(false),
            });
        }
        save_session(
            store,
            &StoredTvSession {
                refresh_token,
                account: None,
            },
        )?;
        let committed_epoch = current_session_epoch();
        cache_token_locked(&access_token, expires_in, committed_epoch).await;
        clear_account_probe_backoff().await;
    }

    Ok(TvPollResult {
        status: "approved".to_owned(),
        account: None,
        error: None,
        committed: Some(true),
    })
}

pub async fn disconnect(store: &Store) -> Result<()> {
    // Capture refresh token and wipe local session atomically WITHOUT holding commit lock across revoke HTTP.
    let revoke_token = {
        let _commit_guard = login_commit_lock().lock().await;
        cancel_login(None);
        let rt = load_session(store).map(|s| s.refresh_token);
        clear_token_cache_locked().await;
        clear_account_probe_backoff().await;
        delete_session(store)?;
        rt
    };
    if let Some(rt) = revoke_token {
        if let Ok(http) = build_client() {
            let _ = tokio::time::timeout(
                Duration::from_secs(6),
                http.post(REVOKE_URL)
                    .form(&[("token", rt.as_str())])
                    .send(),
            )
            .await;
        }
    }
    Ok(())
}

fn tv_refresh_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

async fn apply_refresh_outcome_locked(
    store: &Store,
    session_epoch: u64,
    status_ok: bool,
    is_invalid_grant: bool,
    new_token: Option<&str>,
    expires_in: Option<u64>,
) -> Option<(String, u64)> {
    if current_session_epoch() != session_epoch {
        return None;
    }
    if !status_ok {
        if is_invalid_grant {
            clear_token_cache_locked().await;
            clear_account_probe_backoff().await;
            let _ = delete_session(store);
        }
        return None;
    }
    let tok = new_token?.trim();
    if tok.is_empty() {
        return None;
    }
    cache_token_locked(tok, expires_in, session_epoch).await;
    Some((tok.to_owned(), session_epoch))
}

async fn current_access_token_with_epoch(http: &Client, store: &Store) -> Option<(String, u64)> {
    {
        let cur_epoch = current_session_epoch();
        let guard = tv_token_cache().read().await;
        if let Some((tok, created, ttl, cached_epoch)) = guard.as_ref() {
            if *cached_epoch == cur_epoch && created.elapsed() < *ttl && !tok.is_empty() {
                return Some((tok.clone(), *cached_epoch));
            }
        }
    }
    let _refresh_guard = tv_refresh_lock().lock().await;
    {
        let cur_epoch = current_session_epoch();
        let guard = tv_token_cache().read().await;
        if let Some((tok, created, ttl, cached_epoch)) = guard.as_ref() {
            if *cached_epoch == cur_epoch && created.elapsed() < *ttl && !tok.is_empty() {
                return Some((tok.clone(), *cached_epoch));
            }
        }
    }
    // Snapshot epoch + refresh token under unified commit lock, then drop lock before HTTP await.
    let (session_epoch, refresh_token) = {
        let _commit_guard = login_commit_lock().lock().await;
        let epoch = current_session_epoch();
        let session = load_session(store)?;
        (epoch, session.refresh_token)
    };
    let body = json!({
        "client_id": TV_CLIENT_ID,
        "client_secret": TV_CLIENT_SECRET,
        "refresh_token": refresh_token,
        "grant_type": "refresh_token"
    });
    let resp = tokio::time::timeout(
        Duration::from_secs(10),
        http.post(TOKEN_URL).json(&body).send(),
    )
    .await
    .ok()?
    .ok()?;
    let status_ok = resp.status().is_success();
    let v: Value = resp.json().await.unwrap_or_default();
    let is_invalid_grant = v.get("error").and_then(Value::as_str) == Some("invalid_grant");
    let new_token = v.get("access_token").and_then(Value::as_str);
    let expires_in = v.get("expires_in").and_then(Value::as_u64);

    // Re-acquire unified commit lock and recheck epoch before publishing token or deleting session.
    let _commit_guard = login_commit_lock().lock().await;
    apply_refresh_outcome_locked(
        store,
        session_epoch,
        status_ok,
        is_invalid_grant,
        new_token,
        expires_in,
    )
    .await
}

async fn current_access_token(http: &Client, store: &Store) -> Option<String> {
    current_access_token_with_epoch(http, store)
        .await
        .map(|(tok, _)| tok)
}

async fn tv_post(
    http: &Client,
    token: &str,
    token_epoch: u64,
    endpoint: &str,
    mut body: Value,
) -> Result<Value> {
    body["context"] = tv_context();
    let url = format!("https://www.youtube.com/youtubei/v1/{endpoint}?prettyPrint=false");
    let resp = tokio::time::timeout(
        Duration::from_secs(15),
        http.post(&url)
            .header("User-Agent", TV_UA)
            .header("Authorization", format!("Bearer {token}"))
            .header("X-YouTube-Client-Name", "7")
            .header("X-YouTube-Client-Version", TV_VERSION)
            .header("Origin", "https://www.youtube.com")
            .json(&body)
            .send(),
    )
    .await
    .map_err(|_| AppError::Timeout)?
    .map_err(|_| AppError::ProviderUnavailable)?;
    if resp.status().as_u16() == 401 {
        clear_token_cache_if_epoch(token_epoch).await;
        return Err(AppError::AuthRequired);
    }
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

fn ensure_same_session_epoch(initial_epoch: u64, current_epoch: u64) -> Result<()> {
    if current_epoch != initial_epoch {
        return Err(AppError::AuthRequired);
    }
    Ok(())
}

async fn tv_post_authed(http: &Client, store: &Store, endpoint: &str, body: Value) -> Result<Value> {
    let (token, tok_epoch) = current_access_token_with_epoch(http, store)
        .await
        .ok_or(AppError::AuthRequired)?;
    match tv_post(http, &token, tok_epoch, endpoint, body.clone()).await {
        Err(AppError::AuthRequired) => {
            let (fresh, fresh_epoch) = current_access_token_with_epoch(http, store)
                .await
                .ok_or(AppError::AuthRequired)?;
            ensure_same_session_epoch(tok_epoch, fresh_epoch)?;
            tv_post(http, &fresh, fresh_epoch, endpoint, body).await
        }
        other => other,
    }
}

async fn tv_browse_authed(http: &Client, store: &Store, body: Value) -> Result<Value> {
    tv_post_authed(http, store, "browse", body).await
}

async fn tv_post_web(
    http: &Client,
    token: &str,
    token_epoch: u64,
    endpoint: &str,
    mut body: Value,
) -> Result<Value> {
    body["context"] = web_context();
    let url = format!("https://www.youtube.com/youtubei/v1/{endpoint}?prettyPrint=false");
    let resp = tokio::time::timeout(
        Duration::from_secs(15),
        http.post(&url)
            .header("User-Agent", WEB_UA)
            .header("Authorization", format!("Bearer {token}"))
            .header("X-YouTube-Client-Name", "1")
            .header("X-YouTube-Client-Version", WEB_VERSION)
            .header("Origin", "https://www.youtube.com")
            .json(&body)
            .send(),
    )
    .await
    .map_err(|_| AppError::Timeout)?
    .map_err(|_| AppError::ProviderUnavailable)?;
    if resp.status().as_u16() == 401 {
        clear_token_cache_if_epoch(token_epoch).await;
        return Err(AppError::AuthRequired);
    }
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

async fn web_browse_authed(http: &Client, store: &Store, body: Value) -> Result<Value> {
    let (token, tok_epoch) = current_access_token_with_epoch(http, store)
        .await
        .ok_or(AppError::AuthRequired)?;
    match tv_post_web(http, &token, tok_epoch, "browse", body.clone()).await {
        Err(AppError::AuthRequired) => {
            let (fresh, fresh_epoch) = current_access_token_with_epoch(http, store)
                .await
                .ok_or(AppError::AuthRequired)?;
            ensure_same_session_epoch(tok_epoch, fresh_epoch)?;
            tv_post_web(http, &fresh, fresh_epoch, "browse", body).await
        }
        other => other,
    }
}

pub async fn search_suggestions(
    http: &Client,
    store: &Store,
    query: &str,
) -> Result<Vec<String>> {
    let trimmed = query.trim();
    if trimmed.len() > 200 {
        return Err(AppError::InvalidInput);
    }
    let mut url = url::Url::parse("https://suggestqueries-clients6.youtube.com/complete/search")
        .map_err(|_| AppError::ProviderUnavailable)?;
    url.query_pairs_mut()
        .append_pair("client", "youtube-lr")
        .append_pair("ds", "yt")
        .append_pair("xhr", "t")
        .append_pair("hl", "vi")
        .append_pair("q", trimmed);

    let mut req = http
        .get(url)
        .header("User-Agent", TV_UA);
    let tok_epoch = if let Some((tok, epoch)) = current_access_token_with_epoch(http, store).await {
        req = req.header("Authorization", format!("Bearer {tok}"));
        Some(epoch)
    } else {
        None
    };
    let resp = tokio::time::timeout(Duration::from_secs(6), req.send())
        .await
        .map_err(|_| AppError::Timeout)?
        .map_err(|_| AppError::ProviderUnavailable)?;
    if resp.status().as_u16() == 401 {
        if let Some(epoch) = tok_epoch {
            clear_token_cache_if_epoch(epoch).await;
        }
        return Ok(Vec::new());
    }
    if !resp.status().is_success() {
        return Ok(Vec::new());
    }
    let body = resp.text().await.unwrap_or_default();
    Ok(parse_suggest_response(&body))
}

pub fn parse_suggest_response(body: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    if let Some(arr) = v.get(1).and_then(Value::as_array) {
        for item in arr {
            let text = item
                .get(0)
                .or(Some(item))
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if !text.is_empty() && seen.insert(text.to_lowercase()) {
                out.push(text.to_owned());
            }
            if out.len() >= 12 {
                break;
            }
        }
    }
    out
}

pub async fn like_video(
    http: &Client,
    store: &Store,
    video_id: &str,
    kind: &str,
) -> Result<()> {
    if video_id.len() != 11 || !valid_id(video_id, 11) {
        return Err(AppError::InvalidInput);
    }
    let ep = match kind {
        "like" => "like/like",
        "dislike" => "like/dislike",
        "removelike" => "like/removelike",
        _ => return Err(AppError::InvalidInput),
    };
    tv_post_authed(http, store, ep, json!({ "target": { "videoId": video_id } })).await?;
    Ok(())
}

pub async fn subscribe_channel(
    http: &Client,
    store: &Store,
    channel_id: &str,
    on: bool,
) -> Result<()> {
    if !valid_channel_id(channel_id) {
        return Err(AppError::InvalidInput);
    }
    let ep = if on {
        "subscription/subscribe"
    } else {
        "subscription/unsubscribe"
    };
    tv_post_authed(http, store, ep, json!({ "channelIds": [channel_id] })).await?;
    Ok(())
}

pub fn built_chat_params(channel_id: &str, video_id: &str) -> String {
    fn field(out: &mut Vec<u8>, tag: u8, bytes: &[u8]) {
        out.push(tag);
        let mut n = bytes.len();
        while n >= 0x80 {
            out.push((n as u8 & 0x7f) | 0x80);
            n >>= 7;
        }
        out.push(n as u8);
        out.extend_from_slice(bytes);
    }
    let mut ids = Vec::new();
    field(&mut ids, 0x0a, channel_id.as_bytes());
    field(&mut ids, 0x12, video_id.as_bytes());
    let mut inner = Vec::new();
    field(&mut inner, 0x2a, &ids);
    let mut buf = Vec::new();
    field(&mut buf, 0x0a, &inner);
    buf.extend_from_slice(&[0x10, 0x01, 0x18, 0x04]);
    let b64 = base64::engine::general_purpose::STANDARD;
    let first = b64.encode(&buf);
    let encoded: String = url::form_urlencoded::byte_serialize(first.as_bytes()).collect();
    b64.encode(encoded)
}

pub async fn send_live_chat(
    http: &Client,
    store: &Store,
    channel_id: &str,
    video_id: &str,
    message: &str,
) -> Result<()> {
    let text = message.trim();
    if text.is_empty()
        || text.chars().count() > 200
        || video_id.len() != 11
        || !valid_id(video_id, 11)
        || !valid_channel_id(channel_id)
    {
        return Err(AppError::InvalidInput);
    }
    let params = built_chat_params(channel_id, video_id);
    let client_id = format!(
        "dm{:x}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let resp = tv_post_authed(
        http,
        store,
        "live_chat/send_message",
        json!({
            "params": params,
            "clientMessageId": client_id,
            "richMessage": { "textSegments": [{ "text": text }] }
        }),
    )
    .await?;
    if find_first(&resp, "liveChatRestrictedParticipationRenderer").is_some()
        || find_first(&resp, "errorMessage").is_some()
    {
        return Err(AppError::AuthDenied);
    }
    Ok(())
}

fn merge_account_info(merged: &mut TvAccount, next: TvAccount) {
    if merged.name.is_empty() && !next.name.is_empty() {
        merged.name = next.name;
    }
    if merged.handle.is_empty() && !next.handle.is_empty() {
        merged.handle = next.handle;
    }
    if merged.avatar.is_empty() && !next.avatar.is_empty() {
        merged.avatar = next.avatar;
    }
}

async fn probe_account_endpoint(
    http: &Client,
    token: &str,
    token_epoch: u64,
    endpoint: &str,
    is_web: bool,
    mut body: Value,
) -> Option<TvAccount> {
    body["context"] = if is_web { web_context() } else { tv_context() };
    let url = format!("https://www.youtube.com/youtubei/v1/{endpoint}?prettyPrint=false");
    let resp = tokio::time::timeout(
        Duration::from_millis(2500),
        http.post(&url)
            .header("User-Agent", if is_web { WEB_UA } else { TV_UA })
            .header("Authorization", format!("Bearer {token}"))
            .header("X-YouTube-Client-Name", if is_web { "1" } else { "7" })
            .header(
                "X-YouTube-Client-Version",
                if is_web { WEB_VERSION } else { TV_VERSION },
            )
            .header("X-Goog-AuthUser", "0")
            .header("Origin", "https://www.youtube.com")
            .json(&body)
            .send(),
    )
    .await
    .ok()?
    .ok()?;
    let status = resp.status();
    if status.as_u16() == 401 {
        clear_token_cache_if_epoch(token_epoch).await;
        eprintln!("[yt_tv] probe {endpoint} web={is_web} status=401");
        return None;
    }
    if !status.is_success() {
        eprintln!("[yt_tv] probe {endpoint} web={is_web} status={}", status.as_u16());
        return None;
    }
    let v: Value = resp.json().await.ok()?;
    let top_keys: Vec<&str> = v
        .as_object()
        .map(|m| m.keys().map(String::as_str).take(12).collect())
        .unwrap_or_default();
    let parsed = parse_account_info(&v);
    eprintln!(
        "[yt_tv] probe {endpoint} web={is_web} status=200 keys={top_keys:?} hit={}",
        parsed.is_some()
    );
    parsed
}

async fn probe_google_userinfo(http: &Client, token: &str, token_epoch: u64) -> Option<TvAccount> {
    let resp = tokio::time::timeout(
        Duration::from_millis(2500),
        http.get("https://www.googleapis.com/oauth2/v2/userinfo")
            .header("Authorization", format!("Bearer {token}"))
            .send(),
    )
    .await
    .ok()?
    .ok()?;
    let status = resp.status();
    if status.as_u16() == 401 {
        clear_token_cache_if_epoch(token_epoch).await;
        eprintln!("[yt_tv] userinfo status=401");
        return None;
    }
    if !status.is_success() {
        eprintln!("[yt_tv] userinfo status={}", status.as_u16());
        return None;
    }
    let v: Value = resp.json().await.ok()?;
    let name = clean_account_text(v.get("name").and_then(Value::as_str).unwrap_or_default(), 80);
    let handle = clean_account_text(v.get("email").and_then(Value::as_str).unwrap_or_default(), 120);
    let avatar = v
        .get("picture")
        .and_then(Value::as_str)
        .map(|u| {
            if u.starts_with("//") {
                format!("https:{u}")
            } else {
                u.to_owned()
            }
        })
        .filter(|u| u.len() <= 2048 && safe_artwork(u))
        .unwrap_or_default();
    valid_account(TvAccount { name, handle, avatar })
}

async fn fetch_account_info_with_deadline(
    http: &Client,
    token: &str,
    token_epoch: u64,
    deadline: Duration,
) -> Option<TvAccount> {
    let partial = std::sync::Arc::new(std::sync::Mutex::new(TvAccount::default()));
    let partial_ref = partial.clone();
    let merge_into_partial = |found: TvAccount| {
        if let Ok(mut merged) = partial_ref.lock() {
            // Only keep fields from one consistent account hit (never overwrite/mix conflicting identities).
            if merged.name.is_empty() && merged.avatar.is_empty() {
                *merged = found;
            } else if (merged.handle.is_empty() || found.handle.is_empty() || merged.handle == found.handle)
                && (merged.name.is_empty() || found.name.is_empty() || merged.name == found.name)
            {
                merge_account_info(&mut merged, found);
            }
        }
    };
    let inner = async {
        let probes: [(&str, bool, Value); 5] = [
            ("account/accounts_list", false, json!({})),
            ("account/account_menu", false, json!({})),
            ("account/accounts_list", true, json!({})),
            ("account/account_menu", true, json!({})),
            ("browse", true, json!({ "browseId": "FEwhat_to_watch" })),
        ];
        for (endpoint, is_web, body) in probes {
            if let Some(found) = probe_account_endpoint(http, token, token_epoch, endpoint, is_web, body).await {
                merge_into_partial(found);
            }
            if partial_ref
                .lock()
                .is_ok_and(|m| !m.name.is_empty() && !m.avatar.is_empty())
            {
                break;
            }
        }
        let incomplete = partial_ref
            .lock()
            .is_ok_and(|m| m.name.is_empty() || m.avatar.is_empty());
        if incomplete {
            if let Some(found) = probe_google_userinfo(http, token, token_epoch).await {
                merge_into_partial(found);
            }
        }
    };
    let _ = tokio::time::timeout(deadline, inner).await;
    let merged = partial.lock().map(|m| m.clone()).unwrap_or_default();
    let result = valid_account(merged);
    eprintln!(
        "[yt_tv] account_info has_name={} has_avatar={}",
        result.as_ref().is_some_and(|a| !a.name.is_empty()),
        result.as_ref().is_some_and(|a| !a.avatar.is_empty())
    );
    result
}

async fn fetch_account_info(http: &Client, token: &str, token_epoch: u64) -> Option<TvAccount> {
    fetch_account_info_with_deadline(http, token, token_epoch, Duration::from_secs(6)).await
}

fn extract_account_fields(h: &Value) -> Option<TvAccount> {
    let name = clean_account_text(
        &h.get("accountName")
            .or_else(|| h.get("name"))
            .or_else(|| h.get("title"))
            .or_else(|| h.get("displayName"))
            .map(extract_text)
            .unwrap_or_default(),
        80,
    );
    let handle = clean_account_text(
        &h.get("channelHandle")
            .or_else(|| h.get("handle"))
            .or_else(|| h.get("accountByline"))
            .or_else(|| h.get("email"))
            .map(extract_text)
            .unwrap_or_default(),
        120,
    );
    let avatar = h
        .get("accountPhoto")
        .or_else(|| h.get("photo"))
        .or_else(|| h.get("thumbnail"))
        .or_else(|| h.get("avatar"))
        .or_else(|| h.get("image"))
        .and_then(best_json_thumb)
        .unwrap_or_default();
    valid_account(TvAccount { name, handle, avatar })
}

fn parse_account_info(v: &Value) -> Option<TvAccount> {
    // If any accountItem explicitly marks isSelected=true, strictly return that account alone
    // (never borrow avatar/name from unselected sibling accounts!).
    let mut account_items = Vec::new();
    find_all(v, "accountItem", &mut account_items);
    let selected_items: Vec<&Value> = account_items
        .iter()
        .copied()
        .filter(|node| node.get("isSelected").and_then(Value::as_bool) == Some(true))
        .collect();
    if !selected_items.is_empty() {
        for h in selected_items {
            if let Some(found) = extract_account_fields(h) {
                return Some(found);
            }
        }
        return None;
    }

    for key in [
        "activeAccountHeaderRenderer",
        "googleAccountHeaderRenderer",
        "accountItemRenderer",
        "topbarMenuButtonRenderer",
        "profileCardRenderer",
    ] {
        let mut nodes = Vec::new();
        find_all(v, key, &mut nodes);
        for h in nodes {
            if h.get("isSelected").and_then(Value::as_bool) == Some(false) {
                continue;
            }
            if let Some(found) = extract_account_fields(h) {
                return Some(found);
            }
        }
    }

    // Only accept unmarked accountItem entries when no selection flag exists at all.
    for h in account_items {
        if h.get("isSelected").and_then(Value::as_bool) == Some(false) {
            continue;
        }
        if let Some(found) = extract_account_fields(h) {
            return Some(found);
        }
    }
    None
}

// ───────────────────────── Public TV Feeds ─────────────────────────

async fn fetch_tv_pages(
    http: &Client,
    store: &Store,
    initial_body: Value,
    max_pages: usize,
    min_videos: usize,
) -> Result<(Vec<YtVideo>, Option<String>)> {
    let first = tv_browse_authed(http, store, initial_body).await?;
    let (first_videos, mut next_cont) = parse_tv_page(&first);
    let mut seen = HashSet::new();
    let mut used_tokens = HashSet::new();
    let mut all = Vec::new();
    for v in first_videos {
        if seen.insert(v.id.clone()) {
            all.push(v);
        }
    }
    let pages = max_pages.clamp(1, 5);
    for _ in 1..pages {
        if min_videos > 0 && all.len() >= min_videos {
            break;
        }
        let Some(tok) = next_cont.take() else {
            break;
        };
        if !used_tokens.insert(tok.clone()) {
            break;
        }
        let Ok(page) = tv_browse_authed(http, store, json!({ "continuation": tok })).await else {
            next_cont = Some(tok);
            break;
        };
        let (vids, cont) = parse_tv_page(&page);
        let mut added = 0;
        for v in vids {
            if seen.insert(v.id.clone()) {
                all.push(v);
                added += 1;
            }
        }
        next_cont = cont;
        if added == 0 {
            break;
        }
    }
    Ok((all, next_cont))
}

pub async fn tv_home(
    http: &Client,
    store: &Store,
    continuation: Option<&str>,
) -> Result<YtFeedResult> {
    let (body, max_pages, min_videos) = match continuation.filter(|c| !c.is_empty()) {
        Some(tok) => (json!({ "continuation": tok }), 2, 18),
        None => (json!({ "browseId": "FEwhat_to_watch" }), 4, 30),
    };
    let (mut videos, next_cont) = fetch_tv_pages(http, store, body, max_pages, min_videos).await?;
    if continuation.is_none() {
        videos = yt_services::spread_by_channel(videos, |v| {
            if !v.channel_id.is_empty() {
                v.channel_id.as_str()
            } else {
                v.channel_name.as_str()
            }
        });
    }
    Ok(YtFeedResult {
        videos,
        channels: Vec::new(),
        source: CacheSource::Live,
        continuation: next_cont,
        feed_origin: Some("tv".to_owned()),
    })
}

pub async fn tv_subscriptions(
    http: &Client,
    store: &Store,
    continuation: Option<&str>,
    max_pages: usize,
) -> Result<YtFeedResult> {
    let initial_body = match continuation.filter(|c| !c.is_empty()) {
        Some(tok) => json!({ "continuation": tok }),
        None => json!({ "browseId": "FEsubscriptions" }),
    };
    let min_videos = if max_pages > 1 { 36 } else { 18 };
    let (all, next_cont) =
        fetch_tv_pages(http, store, initial_body, max_pages, min_videos).await?;
    Ok(YtFeedResult {
        videos: all,
        channels: Vec::new(),
        source: CacheSource::Live,
        continuation: next_cont,
        feed_origin: Some("tv".to_owned()),
    })
}

pub async fn tv_music(
    http: &Client,
    store: &Store,
    continuation: Option<&str>,
) -> Result<YtFeedResult> {
    tv_topic_feed(http, store, "FEtopics_music", continuation).await
}

pub async fn tv_topic_feed(
    http: &Client,
    store: &Store,
    browse_id: &str,
    continuation: Option<&str>,
) -> Result<YtFeedResult> {
    let (body, max_pages, min_videos) = match continuation.filter(|c| !c.is_empty()) {
        Some(tok) => (json!({ "continuation": tok }), 2, 16),
        None => (json!({ "browseId": browse_id }), 3, 24),
    };
    let (videos, next_cont) = fetch_tv_pages(http, store, body, max_pages, min_videos).await?;
    Ok(YtFeedResult {
        videos,
        channels: Vec::new(),
        source: CacheSource::Live,
        continuation: next_cont,
        feed_origin: Some("tv_topic".to_owned()),
    })
}

fn tag_history_cursor(source: &str, tok: Option<String>) -> Option<String> {
    tok.map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty())
        .map(|t| format!("{source}:{t}"))
}

fn parse_history_cursor(raw: &str) -> Result<(&str, &str)> {
    if let Some(t) = raw.strip_prefix("web:") {
        let trimmed = t.trim();
        if trimmed.is_empty() {
            return Err(AppError::InvalidInput);
        }
        Ok(("web", trimmed))
    } else if let Some(t) = raw.strip_prefix("tv:") {
        let trimmed = t.trim();
        if trimmed.is_empty() {
            return Err(AppError::InvalidInput);
        }
        Ok(("tv", trimmed))
    } else {
        // Reject untagged legacy cursors so an old WEB token is never sent to TVHTML5.
        Err(AppError::InvalidInput)
    }
}

pub async fn tv_history(
    http: &Client,
    store: &Store,
    continuation: Option<&str>,
) -> Result<YtFeedResult> {
    let Some(raw_tok) = continuation.filter(|c| !c.is_empty()) else {
        let mut tv_err: Option<AppError> = None;
        let (mut videos, tv_cont) =
            match fetch_tv_pages(http, store, json!({ "browseId": "FEhistory" }), 2, 24).await {
                Ok(res) => res,
                Err(err) => {
                    eprintln!("[yt_tv] tv_history TVHTML5 error={err:?}");
                    tv_err = Some(err);
                    (Vec::new(), None)
                }
            };
        let mut next_cont = tag_history_cursor("tv", tv_cont);
        let tv_count = videos.len();
        let mut web_count = 0;
        if videos.is_empty() {
            match web_browse_authed(http, store, json!({ "browseId": "FEhistory" })).await {
                Ok(resp) => {
                    let (web_videos, web_cont) = parse_tv_page(&resp);
                    web_count = web_videos.len();
                    videos = web_videos;
                    next_cont = tag_history_cursor("web", web_cont);
                }
                Err(web_err) => {
                    eprintln!("[yt_tv] tv_history WEB fallback error={web_err:?}");
                    if let Some(err) = tv_err {
                        return Err(err);
                    }
                    // TVHTML5 succeeded with an empty list; never fail into stale cache resurrection.
                    next_cont = None;
                }
            }
        }
        eprintln!("[yt_tv] tv_history tv_count={tv_count} web_count={web_count}");
        return Ok(YtFeedResult {
            videos,
            channels: Vec::new(),
            source: CacheSource::Live,
            continuation: next_cont,
            feed_origin: Some("tv_history".to_owned()),
        });
    };

    let (source, tok) = parse_history_cursor(raw_tok)?;
    let resp = if source == "web" {
        web_browse_authed(http, store, json!({ "continuation": tok })).await?
    } else {
        tv_browse_authed(http, store, json!({ "continuation": tok })).await?
    };
    let (videos, next_cont) = parse_tv_page(&resp);
    Ok(YtFeedResult {
        videos,
        channels: Vec::new(),
        source: CacheSource::Live,
        continuation: tag_history_cursor(source, next_cont),
        feed_origin: Some("tv_history".to_owned()),
    })
}

async fn commit_synced_subscriptions(
    store: &Store,
    start_epoch: u64,
    extracted: &[Subscription],
) -> Result<Vec<Subscription>> {
    let _commit_guard = login_commit_lock().lock().await;
    if current_session_epoch() != start_epoch {
        return Err(AppError::AuthRequired);
    }
    if extracted.is_empty() {
        return store.list_subscriptions();
    }
    let result = store.import_subscriptions(extracted)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let _ = store.set_setting(SYNCED_SETTING_KEY, &now.into());
    Ok(result)
}

pub async fn sync_subscriptions(http: &Client, store: &Store) -> Result<Vec<Subscription>> {
    let start_epoch = current_session_epoch();
    let resp = tv_browse_authed(http, store, json!({ "browseId": "FEsubscriptions" })).await?;
    if current_session_epoch() != start_epoch {
        return Err(AppError::AuthRequired);
    }
    let needs_profile = status(store)
        .account
        .as_ref()
        .is_none_or(|a| a.avatar.is_empty() || a.name.is_empty());
    if needs_profile {
        if let Some((tok, tok_epoch)) = current_access_token_with_epoch(http, store).await {
            if let Some(acct) = fetch_account_info(http, &tok, tok_epoch).await {
                update_stored_account_checked(store, &acct, start_epoch).await;
            }
        }
    }
    let extracted = parse_tv_subscribed_channels(&resp);
    commit_synced_subscriptions(store, start_epoch, &extracted).await
}

// ───────────────────────── JSON / Protobuf Parsers ─────────────────────────

pub fn channel_id_from_params(params: &str) -> Option<String> {
    let normalized = params.replace("%3D", "=").replace("%3d", "=");
    let trimmed = normalized.trim_end_matches('=');
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(trimmed)
        .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(trimmed))
        .ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let mut rest = text.as_ref();
    while let Some(idx) = rest.find("UC") {
        let candidate = &rest[idx..];
        let id: String = candidate.chars().take(24).collect();
        if id.len() == 24
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            return Some(id);
        }
        rest = &candidate[2..];
    }
    None
}

pub fn parse_tv_subscribed_channels(value: &Value) -> Vec<Subscription> {
    let mut tabs = Vec::new();
    find_all(value, "tabRenderer", &mut tabs);
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;

    for tab in tabs {
        let Some(ep) = tab
            .pointer("/endpoint/browseEndpoint")
            .or_else(|| find_first(tab, "browseEndpoint"))
        else {
            continue;
        };
        let channel_id = ep
            .get("browseId")
            .and_then(Value::as_str)
            .filter(|b| valid_channel_id(b))
            .map(str::to_owned)
            .or_else(|| {
                ep.get("params")
                    .and_then(Value::as_str)
                    .and_then(channel_id_from_params)
            });
        let Some(channel_id) = channel_id else {
            continue;
        };
        if !seen.insert(channel_id.clone()) {
            continue;
        }
        let name = tab.get("title").map(extract_text).unwrap_or_default();
        if name.trim().is_empty() {
            continue;
        }
        let avatar = tab
            .get("thumbnail")
            .and_then(best_json_thumb)
            .unwrap_or_default();
        out.push(Subscription {
            channel_id,
            name: name.trim().to_owned(),
            avatar,
            handle: String::new(),
            subscribed_at: now,
        });
    }
    out
}

pub fn parse_tv_page(value: &Value) -> (Vec<YtVideo>, Option<String>) {
    let mut videos = Vec::new();
    let mut seen = HashSet::new();
    let mut continuation = None;
    walk_tv(value, &mut videos, &mut seen, &mut continuation);
    (videos, continuation)
}

fn walk_tv(
    v: &Value,
    out: &mut Vec<YtVideo>,
    seen: &mut HashSet<String>,
    cont: &mut Option<String>,
) {
    match v {
        Value::Object(map) => {
            if let Some(r) = map
                .get("videoRenderer")
                .or_else(|| map.get("gridVideoRenderer"))
                .or_else(|| map.get("compactVideoRenderer"))
                .or_else(|| map.get("playlistVideoRenderer"))
            {
                if let Some(video) = parse_video_renderer(r) {
                    if seen.insert(video.id.clone()) {
                        out.push(video);
                    }
                }
                return;
            }
            if let Some(t) = map.get("tileRenderer") {
                if let Some(video) = parse_tile_renderer(t) {
                    if seen.insert(video.id.clone()) {
                        out.push(video);
                    }
                }
                return;
            }
            if let Some(l) = map.get("lockupViewModel") {
                if let Some(video) = parse_lockup_video(l) {
                    if seen.insert(video.id.clone()) {
                        out.push(video);
                    }
                }
                return;
            }
            if cont.is_none() {
                if let Some(tok) = extract_continuation(map) {
                    *cont = Some(tok);
                }
            }
            for child in map.values() {
                walk_tv(child, out, seen, cont);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                walk_tv(child, out, seen, cont);
            }
        }
        _ => {}
    }
}

fn extract_continuation(map: &serde_json::Map<String, Value>) -> Option<String> {
    if let Some(c) = map.get("continuationItemRenderer") {
        if let Some(tok) = c
            .pointer("/continuationEndpoint/continuationCommand/token")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            return Some(tok.to_owned());
        }
    }
    if let Some(next_data) = map.get("nextContinuationData") {
        if let Some(tok) = next_data
            .get("continuation")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            return Some(tok.to_owned());
        }
    }
    if let Some(reload_data) = map.get("continuationCommand") {
        if let Some(tok) = reload_data
            .get("token")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            return Some(tok.to_owned());
        }
    }
    None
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
    let owner = r.get("ownerText").or_else(|| r.get("shortBylineText")).or_else(|| r.get("longBylineText"));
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
                let s = b
                    .pointer("/metadataBadgeRenderer/style")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                s.contains("VERIFIED")
            })
        });
    let thumbnail = r
        .get("thumbnail")
        .and_then(best_json_thumb)
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));
    let length_text = r.get("lengthText").map(extract_text).unwrap_or_default();
    let duration = parse_duration(&length_text);
    let view_text = r
        .get("viewCountText")
        .or_else(|| r.get("shortViewCountText"))
        .map(extract_text)
        .unwrap_or_default();
    let view_count = parse_compact_views(&view_text);
    let published_text = r
        .get("publishedTimeText")
        .map(extract_text)
        .unwrap_or_default();
    let is_live = is_live_node(r, &view_text, &length_text);

    Some(YtVideo {
        id: id.to_owned(),
        title,
        channel_id,
        channel_name,
        channel_avatar,
        channel_verified,
        thumbnail,
        duration: if is_live { 0 } else { duration },
        view_count,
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

fn find_uc_browse_id(v: &Value) -> Option<String> {
    match v {
        Value::Object(map) => {
            if let Some(id) = map
                .get("browseEndpoint")
                .and_then(|ep| ep.get("browseId"))
                .and_then(Value::as_str)
                .filter(|b| valid_channel_id(b))
            {
                return Some(id.to_owned());
            }
            for child in map.values() {
                if let Some(found) = find_uc_browse_id(child) {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(arr) => {
            for child in arr {
                if let Some(found) = find_uc_browse_id(child) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

fn parse_tile_renderer(t: &Value) -> Option<YtVideo> {
    let id = t
        .get("contentId")
        .and_then(Value::as_str)
        .or_else(|| {
            t.pointer("/onSelectCommand/watchEndpoint/videoId")
                .and_then(Value::as_str)
        })?;
    if id.len() != 11 || !valid_id(id, 11) {
        return None;
    }
    let meta = t.pointer("/metadata/tileMetadataRenderer")?;
    let title = meta.get("title").map(extract_text).unwrap_or_default();
    if title.is_empty() {
        return None;
    }
    let line0 = meta
        .pointer("/lines/0/lineRenderer/items")
        .and_then(Value::as_array);
    let line1 = meta
        .pointer("/lines/1/lineRenderer/items")
        .and_then(Value::as_array);
    let channel_name = line0
        .and_then(|items| {
            items.iter().find_map(|i| {
                let s = i
                    .pointer("/lineItemRenderer/text")
                    .or_else(|| i.pointer("/lineItemRenderer/badge/metadataBadgeRenderer/label"))
                    .map(extract_text)
                    .unwrap_or_default();
                let trimmed = s.trim();
                (!trimmed.is_empty()).then(|| trimmed.to_owned())
            })
        })
        .unwrap_or_else(|| "YouTube".to_owned());
    let channel_id = t
        .pointer("/onSelectCommand/browseEndpoint/browseId")
        .and_then(Value::as_str)
        .filter(|b| valid_channel_id(b))
        .map(str::to_owned)
        .or_else(|| t.get("onLongPressCommand").and_then(find_uc_browse_id))
        .or_else(|| t.get("menu").and_then(find_uc_browse_id))
        .or_else(|| t.get("metadata").and_then(find_uc_browse_id))
        .or_else(|| t.get("onSelectCommand").and_then(find_uc_browse_id))
        .unwrap_or_default();
    let channel_avatar = t
        .pointer("/header/tileHeaderRenderer/channelThumbnail")
        .or_else(|| t.pointer("/metadata/tileMetadataRenderer/channelThumbnail"))
        .or_else(|| t.get("channelThumbnail"))
        .or_else(|| t.get("avatar"))
        .and_then(best_json_thumb)
        .unwrap_or_default();
    let stats_line = line1
        .map(|items| {
            items
                .iter()
                .filter_map(|i| i.pointer("/lineItemRenderer/text").map(extract_text))
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" · ")
        })
        .unwrap_or_default();
    let header_thumb = t
        .pointer("/header/tileHeaderRenderer/thumbnail")
        .and_then(best_json_thumb)
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));
    let overlays = t.pointer("/header/tileHeaderRenderer/thumbnailOverlays");
    let length_text = overlays
        .and_then(|o| find_first(o, "thumbnailOverlayTimeStatusRenderer"))
        .and_then(|o| o.get("text"))
        .map(extract_text)
        .unwrap_or_default();
    let duration = parse_duration(&length_text);
    let is_live = is_live_node(t, &stats_line, &length_text);
    let parts: Vec<&str> = stats_line.split('·').map(str::trim).collect();
    let view_count = parts.first().and_then(|p| parse_compact_views(p));
    let published_text = if parts.len() > 1 {
        parts[1..].join(" · ")
    } else if view_count.is_none() {
        stats_line.clone()
    } else {
        String::new()
    };

    Some(YtVideo {
        id: id.to_owned(),
        title,
        channel_id,
        channel_name,
        channel_avatar,
        channel_verified: false,
        thumbnail: header_thumb,
        duration: if is_live { 0 } else { duration },
        view_count,
        published_at: None,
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
        .filter_map(|p| p.pointer("/text/content").and_then(Value::as_str).map(str::to_owned))
        .collect();
    let view_text = second_parts.first().cloned().unwrap_or_default();
    let published_text = second_parts.get(1).cloned().unwrap_or_default();
    let duration_text = find_first(l, "thumbnailBadgeViewModel")
        .and_then(|b| b.get("text"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let is_live = is_live_node(l, &view_text, duration_text);

    Some(YtVideo {
        id: id.to_owned(),
        title: title.to_owned(),
        channel_id,
        channel_name,
        channel_avatar,
        channel_verified: false,
        thumbnail,
        duration: if is_live { 0 } else { parse_duration(duration_text) },
        view_count: parse_compact_views(&view_text),
        published_at: None,
        published_text,
        is_live,
    })
}

fn is_live_node(node: &Value, view_text: &str, length_text: &str) -> bool {
    let lower_v = view_text.to_lowercase();
    let lower_l = length_text.to_lowercase();
    if lower_v.contains("đang xem")
        || lower_v.contains("watching")
        || lower_l == "live"
        || lower_l == "trực tiếp"
    {
        return true;
    }
    if let Some(badges) = node.get("badges").and_then(Value::as_array) {
        if badges.iter().any(|b| {
            let label = b
                .pointer("/metadataBadgeRenderer/label")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_lowercase();
            let style = b
                .pointer("/metadataBadgeRenderer/style")
                .and_then(Value::as_str)
                .unwrap_or("");
            style.contains("LIVE") || label == "live" || label.contains("trực tiếp")
        }) {
            return true;
        }
    }
    false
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

fn parse_compact_views(raw: &str) -> Option<u64> {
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
    fn decodes_channel_id_from_protobuf_params() {
        // Fake protobuf bytes containing a 24-char UC channel ID.
        let raw = b"\x08\x01\x12\x18UC_x5XG1OV2P6uZZ5FSM9Ttw\x18\x02";
        let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw);
        assert_eq!(
            channel_id_from_params(&encoded).as_deref(),
            Some("UC_x5XG1OV2P6uZZ5FSM9Ttw")
        );
    }

    #[test]
    fn parses_tv_subscribed_channels_from_direct_and_params() {
        let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(b"\x12\x18UCpQ7T4P0L8z2wQvU0R2eWQA");
        let payload = json!({
            "contents": [{
                "tabRenderer": {
                    "title": "Kênh Một",
                    "endpoint": { "browseEndpoint": { "browseId": "UC_x5XG1OV2P6uZZ5FSM9Ttw" } },
                    "thumbnail": { "thumbnails": [{ "url": "https://yt3.ggpht.com/a.jpg", "width": 88 }] }
                }
            }, {
                "tabRenderer": {
                    "title": "Kênh Hai",
                    "endpoint": { "browseEndpoint": { "browseId": "FEsubscriptions", "params": encoded } }
                }
            }]
        });
        let subs = parse_tv_subscribed_channels(&payload);
        assert_eq!(subs.len(), 2);
        assert_eq!(subs[0].channel_id, "UC_x5XG1OV2P6uZZ5FSM9Ttw");
        assert_eq!(subs[1].channel_id, "UCpQ7T4P0L8z2wQvU0R2eWQA");
    }

    #[test]
    fn parses_tv_video_renderer_tile_and_continuation() {
        let payload = json!({
            "contents": [
                {
                    "videoRenderer": {
                        "videoId": "dQw4w9WgXcQ",
                        "title": { "runs": [{ "text": "Clip Test" }] },
                        "ownerText": { "runs": [{ "text": "Tester", "navigationEndpoint": { "browseEndpoint": { "browseId": "UC_x5XG1OV2P6uZZ5FSM9Ttw" } } }] },
                        "lengthText": { "simpleText": "3:33" },
                        "viewCountText": { "simpleText": "1.234 lượt xem" },
                        "publishedTimeText": { "simpleText": "2 ngày trước" }
                    }
                },
                {
                    "tileRenderer": {
                        "contentId": "7u4g483WTzw",
                        "metadata": {
                            "tileMetadataRenderer": {
                                "title": { "simpleText": "Tile Live" },
                                "lines": [
                                    { "lineRenderer": { "items": [{ "lineItemRenderer": { "text": { "simpleText": "Streamer" } } }] } },
                                    { "lineRenderer": { "items": [{ "lineItemRenderer": { "text": { "simpleText": "5.200 đang xem" } } }] } }
                                ]
                            }
                        }
                    }
                },
                {
                    "continuationItemRenderer": {
                        "continuationEndpoint": {
                            "continuationCommand": { "token": "NEXT_TOK_123" }
                        }
                    }
                }
            ]
        });
        let (vids, cont) = parse_tv_page(&payload);
        assert_eq!(vids.len(), 2);
        assert_eq!(vids[0].id, "dQw4w9WgXcQ");
        assert_eq!(vids[0].duration, 213);
        assert_eq!(vids[1].id, "7u4g483WTzw");
        assert!(vids[1].is_live);
        assert_eq!(cont.as_deref(), Some("NEXT_TOK_123"));
    }

    #[test]
    fn parses_suggest_and_builds_live_chat_params() {
        let raw = r#"["", [["nhạc lofi", 0], ["tin tức", 0], ["nhạc lofi", 0]]]"#;
        assert_eq!(parse_suggest_response(raw), vec!["nhạc lofi", "tin tức"]);
        let params = built_chat_params("UC_x5XG1OV2P6uZZ5FSM9Ttw", "dQw4w9WgXcQ");
        assert!(!params.is_empty());
        assert!(base64::engine::general_purpose::STANDARD.decode(&params).is_ok());
    }

    #[test]
    fn channel_id_from_params_skips_false_uc_prefix() {
        let raw = "xUC!bad_UC_x5XG1OV2P6uZZ5FSM9Ttw==";
        let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw.as_bytes());
        assert_eq!(
            channel_id_from_params(&encoded).as_deref(),
            Some("UC_x5XG1OV2P6uZZ5FSM9Ttw")
        );
    }

    #[test]
    fn device_poll_uses_rfc8628_grant_and_classifies_errors() {
        let body = build_device_poll_body("dev_code_123");
        assert_eq!(body.get("device_code").and_then(Value::as_str), Some("dev_code_123"));
        assert!(body.get("code").is_none());
        assert_eq!(
            body.get("grant_type").and_then(Value::as_str),
            Some("urn:ietf:params:oauth:grant-type:device_code")
        );
        assert_eq!(classify_poll_error("authorization_pending"), "pending");
        assert_eq!(classify_poll_error("slow_down"), "slow_down");
        assert_eq!(classify_poll_error("expired_token"), "expired");
        assert_eq!(classify_poll_error("access_denied"), "denied");
        assert_eq!(classify_poll_error("unsupported_grant_type"), "error");
        assert_eq!(classify_poll_error("invalid_client"), "error");
    }

    #[test]
    fn tile_renderer_extracts_nested_channel_id_and_avatar() {
        let payload = json!({
            "tileRenderer": {
                "contentId": "s0OMNH-N5D8",
                "header": {
                    "tileHeaderRenderer": {
                        "channelThumbnail": {
                            "thumbnails": [{ "url": "https://yt3.ggpht.com/min=s88", "width": 88 }]
                        }
                    }
                },
                "metadata": {
                    "tileMetadataRenderer": {
                        "title": { "simpleText": "MV Moi" },
                        "lines": [
                            { "lineRenderer": { "items": [{ "lineItemRenderer": { "text": { "simpleText": "MIN OFFICIAL" } } }] } }
                        ]
                    }
                },
                "onSelectCommand": { "watchEndpoint": { "videoId": "s0OMNH-N5D8" } },
                "menu": {
                    "menuRenderer": {
                        "items": [
                            { "menuNavigationItemRenderer": { "navigationEndpoint": { "browseEndpoint": { "browseId": "UCLFOZcEUPlwdc02FHkOpqkA" } } } }
                        ]
                    }
                }
            }
        });
        let (vids, _) = parse_tv_page(&payload);
        assert_eq!(vids.len(), 1);
        assert_eq!(vids[0].channel_id, "UCLFOZcEUPlwdc02FHkOpqkA");
        assert_eq!(vids[0].channel_avatar, "https://yt3.ggpht.com/min=s88");
        assert_eq!(vids[0].channel_name, "MIN OFFICIAL");
    }

    #[test]
    fn parses_account_info_from_fallback_renderers() {
        let payload = json!({
            "actions": [{
                "googleAccountHeaderRenderer": {
                    "name": { "simpleText": "Duc Nguyen" },
                    "email": { "simpleText": "duc@example.com" },
                    "photo": { "thumbnails": [{ "url": "//lh3.googleusercontent.com/a/test", "width": 96 }] }
                }
            }]
        });
        let acct = parse_account_info(&payload).unwrap();
        assert_eq!(acct.name, "Duc Nguyen");
        assert_eq!(acct.handle, "duc@example.com");
        assert_eq!(acct.avatar, "https://lh3.googleusercontent.com/a/test");
    }

    #[test]
    fn parses_topbar_avatar_and_playlist_video_renderer() {
        let acct_payload = json!({
            "topbar": {
                "desktopTopbarRenderer": {
                    "topbarButtons": [{
                        "topbarMenuButtonRenderer": {
                            "avatar": { "thumbnails": [{ "url": "https://yt3.ggpht.com/avatar=s88", "width": 88 }] }
                        }
                    }]
                }
            }
        });
        let acct = parse_account_info(&acct_payload).unwrap();
        assert_eq!(acct.avatar, "https://yt3.ggpht.com/avatar=s88");

        let hist_payload = json!({
            "contents": [{
                "playlistVideoRenderer": {
                    "videoId": "dQw4w9WgXcQ",
                    "title": { "runs": [{ "text": "History Item" }] },
                    "shortBylineText": { "runs": [{ "text": "Channel A" }] },
                    "lengthText": { "simpleText": "4:00" }
                }
            }]
        });
        let (vids, _) = parse_tv_page(&hist_payload);
        assert_eq!(vids.len(), 1);
        assert_eq!(vids[0].id, "dQw4w9WgXcQ");
        assert_eq!(vids[0].title, "History Item");
        assert_eq!(vids[0].duration, 240);
    }

    #[test]
    fn parses_selected_account_item_from_accounts_list() {
        let payload = json!({
            "contents": [{
                "accountItem": {
                    "accountName": { "runs": [{ "text": "Primary" }] },
                    "accountPhoto": { "thumbnails": [{ "url": "https://yt3.ggpht.com/primary=s88", "width": 88 }] },
                    "isSelected": false
                }
            }, {
                "accountItem": {
                    "accountName": { "runs": [{ "text": "Brand Active" }] },
                    "accountByline": { "simpleText": "@brandactive" },
                    "accountPhoto": { "thumbnails": [{ "url": "https://yt3.ggpht.com/brand=s88", "width": 88 }] },
                    "isSelected": true
                }
            }]
        });
        let acct = parse_account_info(&payload).unwrap();
        assert_eq!(acct.name, "Brand Active");
        assert_eq!(acct.handle, "@brandactive");
        assert_eq!(acct.avatar, "https://yt3.ggpht.com/brand=s88");
    }

    #[test]
    fn selected_account_missing_avatar_never_borrows_from_unselected_account() {
        let payload = json!({
            "contents": [{
                "accountItem": {
                    "accountName": { "runs": [{ "text": "Wrong Unselected" }] },
                    "accountPhoto": { "thumbnails": [{ "url": "https://yt3.ggpht.com/wrong=s88", "width": 88 }] },
                    "isSelected": false
                }
            }, {
                "accountItem": {
                    "accountName": { "runs": [{ "text": "Selected No Photo" }] },
                    "isSelected": true
                }
            }]
        });
        let acct = parse_account_info(&payload).unwrap();
        assert_eq!(acct.name, "Selected No Photo");
        assert!(acct.avatar.is_empty());
    }

    #[test]
    fn history_cursor_round_trips_source_tag() {
        assert_eq!(
            tag_history_cursor("web", Some("abc123".to_owned())),
            Some("web:abc123".to_owned())
        );
        assert_eq!(parse_history_cursor("web:abc123").ok(), Some(("web", "abc123")));
        assert_eq!(parse_history_cursor("tv:xyz789").ok(), Some(("tv", "xyz789")));
        assert!(parse_history_cursor("legacy_tok").is_err());
        assert!(parse_history_cursor("web:").is_err());
    }

    #[test]
    fn login_epoch_cancel_invalidates_previous_epoch() {
        let g = current_login_global_epoch();
        let a = begin_login_attempt();
        let b = begin_login_attempt();
        assert!(login_attempt_active(Some(a), g));
        assert!(login_attempt_active(Some(b), g));
        // Cancelling older attempt A must never cancel newer attempt B!
        cancel_login(Some(a));
        assert!(!login_attempt_active(Some(a), g));
        assert!(login_attempt_active(Some(b), g));
        // Global disconnect cancel invalidates everything prior.
        let next_g = cancel_login(None);
        assert!(next_g > g);
        assert!(!login_attempt_active(Some(b), g));
        assert!(login_attempt_active(Some(begin_login_attempt()), next_g));
    }

    // These independent scenarios share the process-wide session epoch. Keep
    // the concurrent requests inside each scenario, but isolate their fixtures.
    static SESSION_TEST_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    #[tokio::test]
    async fn unified_commit_lock_blocks_stale_account_a_after_b_commits() {
        let _scenario = SESSION_TEST_LOCK.lock().await;
        let dir = std::env::temp_dir().join(format!("dmusic-tv-lock-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = std::sync::Arc::new(Store::open(&dir.join("dmusic.sqlite3")).unwrap());
        let barrier = std::sync::Arc::new(tokio::sync::Barrier::new(2));
        let b_done = std::sync::Arc::new(tokio::sync::Notify::new());

        // Commit fake Account A first.
        let epoch_a = {
            let _g = login_commit_lock().lock().await;
            save_session(
                &store,
                &StoredTvSession {
                    refresh_token: "rt_fake_A".to_owned(),
                    account: Some(TvAccount {
                        name: "Fake A".to_owned(),
                        handle: "@fakea".to_owned(),
                        avatar: String::new(),
                    }),
                },
            )
            .unwrap();
            let ep = current_session_epoch();
            cache_token_locked("tok_A", Some(3600), ep).await;
            ep
        };

        let store_a = store.clone();
        let barrier_a = barrier.clone();
        let b_done_a = b_done.clone();
        let task_a = tokio::spawn(async move {
            // A snapshots epoch before waiting outside lock (simulating slow OAuth HTTP).
            barrier_a.wait().await;
            b_done_a.notified().await;
            // All late mutations from A MUST be rejected under unified lock!
            let stale_invalid = {
                let _g = login_commit_lock().lock().await;
                apply_refresh_outcome_locked(&store_a, epoch_a, false, true, None, None).await
            };
            let stale_publish = {
                let _g = login_commit_lock().lock().await;
                apply_refresh_outcome_locked(&store_a, epoch_a, true, false, Some("tok_A_stale"), Some(3600)).await
            };
            clear_token_cache_if_epoch(epoch_a).await;
            update_stored_account_checked(
                &store_a,
                &TvAccount {
                    name: "Stale A Metadata".to_owned(),
                    handle: "@staleA".to_owned(),
                    avatar: String::new(),
                },
                epoch_a,
            )
            .await;
            (stale_invalid, stale_publish)
        });

        // Wait until A has snapshotted epoch_a, then commit fake Account B.
        barrier.wait().await;
        let epoch_b = {
            let _g = login_commit_lock().lock().await;
            save_session(
                &store,
                &StoredTvSession {
                    refresh_token: "rt_fake_B".to_owned(),
                    account: Some(TvAccount {
                        name: "Fake B".to_owned(),
                        handle: "@fakeb".to_owned(),
                        avatar: String::new(),
                    }),
                },
            )
            .unwrap();
            let ep = current_session_epoch();
            cache_token_locked("tok_B", Some(3600), ep).await;
            ep
        };
        assert!(epoch_b > epoch_a);
        b_done.notify_one();

        let (stale_invalid, stale_publish) = task_a.await.unwrap();
        assert!(stale_invalid.is_none());
        assert!(stale_publish.is_none());

        // Account B's session, token, and metadata MUST remain completely intact!
        let st = status(&store);
        assert!(st.connected);
        assert_eq!(st.account.as_ref().map(|a| a.name.as_str()), Some("Fake B"));
        assert_eq!(load_session(&store).unwrap().refresh_token, "rt_fake_B");
        {
            let guard = tv_token_cache().read().await;
            let (tok, _, _, cached_ep) = guard.as_ref().unwrap();
            assert_eq!(tok, "tok_B");
            assert_eq!(*cached_ep, epoch_b);
        }

        // Same-epoch invalid_grant MUST clear the session & token cleanly.
        {
            let _g = login_commit_lock().lock().await;
            let res = apply_refresh_outcome_locked(&store, epoch_b, false, true, None, None).await;
            assert!(res.is_none());
        }
        assert!(!status(&store).connected);
        assert!(tv_token_cache().read().await.is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn yt_toggle_favorite_persists_like_and_unlike_without_schema_change() {
        let dir = std::env::temp_dir().join(format!("dmusic-yt-fav-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("dmusic.sqlite3")).unwrap();
        let track = crate::model::Track {
            id: "yt:dQw4w9WgXcQ".to_owned(),
            title: "Test YT Video".to_owned(),
            artist: "Test Channel".to_owned(),
            image: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg".to_owned(),
            duration: 212,
            album: "YouTube".to_owned(),
            genre: None,
        };
        store.upsert_tracks(std::slice::from_ref(&track)).unwrap();
        let liked = store
            .change(crate::store::LibraryAction::Favorite {
                id: track.id.clone(),
                enabled: true,
            })
            .unwrap();
        assert!(liked.favorites.contains(&track.id));
        let unliked = store
            .change(crate::store::LibraryAction::Favorite {
                id: track.id.clone(),
                enabled: false,
            })
            .unwrap();
        assert!(!unliked.favorites.contains(&track.id));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn o01_retry_aborts_on_cross_account_epoch_change() {
        assert!(ensure_same_session_epoch(7, 7).is_ok());
        assert!(matches!(
            ensure_same_session_epoch(7, 8),
            Err(AppError::AuthRequired)
        ));
    }

    #[tokio::test]
    async fn o04_sync_subscriptions_commit_rejects_stale_epoch_under_lock() {
        let _scenario = SESSION_TEST_LOCK.lock().await;
        let dir = std::env::temp_dir().join(format!("dmusic-sync-epoch-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("dmusic.sqlite3")).unwrap();

        let epoch_a = {
            let _g = login_commit_lock().lock().await;
            save_session(
                &store,
                &StoredTvSession {
                    refresh_token: "rt_a".to_owned(),
                    account: None,
                },
            )
            .unwrap();
            current_session_epoch()
        };
        let epoch_b = {
            let _g = login_commit_lock().lock().await;
            save_session(
                &store,
                &StoredTvSession {
                    refresh_token: "rt_b".to_owned(),
                    account: None,
                },
            )
            .unwrap();
            current_session_epoch()
        };
        assert!(epoch_b > epoch_a);

        let sub_a = Subscription {
            channel_id: "UCaaaaaaaaaaaaaaaaaaaaaa".to_owned(),
            name: "Channel A".to_owned(),
            avatar: String::new(),
            handle: String::new(),
            subscribed_at: 1,
        };
        let res = commit_synced_subscriptions(&store, epoch_a, &[sub_a]).await;
        assert!(matches!(res, Err(AppError::AuthRequired)));
        assert!(store.list_subscriptions().unwrap().is_empty());

        let sub_b = Subscription {
            channel_id: "UCbbbbbbbbbbbbbbbbbbbbbb".to_owned(),
            name: "Channel B".to_owned(),
            avatar: String::new(),
            handle: String::new(),
            subscribed_at: 2,
        };
        let ok = commit_synced_subscriptions(&store, epoch_b, &[sub_b]).await.unwrap();
        assert_eq!(ok.len(), 1);
        assert_eq!(ok[0].channel_id, "UCbbbbbbbbbbbbbbbbbbbbbb");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
