mod audius;
#[cfg(not(target_os = "android"))]
mod backup_file;
mod device;
mod catalog;
mod jsc;
mod model;
mod recommend;
mod soundcloud;
mod store;
mod stream;
mod live_hls;
mod updater;
mod youtube;
mod yt_innertube;
mod yt_services;
mod yt_tv;

use std::path::{Path, PathBuf};

use audius::{Audius, AudiusResults};
use catalog::{Catalog, Detail, Kind, LyricsResult, Results};
use model::{audius_id, remote_track_id, soundcloud_id, video_id, AppError, Library, Result, Subscription, Track};
use serde::Serialize;
use soundcloud::{
    SoundCloud, SoundCloudHome, SoundCloudPlaylistDetail, SoundCloudResolveResult,
    SoundCloudResults,
};
use std::sync::Arc;
#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
use store::{Backup, LibraryAction, Store};
use stream::{StreamProxy, VideoPlayback};
use tauri::{AppHandle, Manager, State};
#[cfg(desktop)]
use tauri::Emitter;
use youtube::{
    parse_subscriptions_csv, SponsorSegment, YouTube, YtChannelPage, YtFeedResult,
    YtLiveChatResponse, YtSearchKind, YtWatchDetail,
};
use tauri_plugin_dialog::DialogExt;
#[cfg(target_os = "android")]
use tauri_plugin_fs::{FsExt, OpenOptions};
use tauri_plugin_opener::OpenerExt;

fn provider_enabled(store: &Store) -> Result<bool> {
    Ok(store
        .setting("youtube_music")?
        .and_then(|value| value.as_bool())
        .unwrap_or(true))
}

fn require_provider(store: &Store) -> Result<()> {
    if provider_enabled(store)? {
        Ok(())
    } else {
        Err(AppError::ProviderDisabled)
    }
}

#[tauri::command]
async fn list_audius(
    audius: State<'_, Audius>,
    store: State<'_, Store>,
    query: String,
    refresh: bool,
) -> Result<AudiusResults> {
    audius.list(&store, query, refresh).await
}

#[tauri::command]
async fn soundcloud_search(
    sc: State<'_, Arc<SoundCloud>>,
    store: State<'_, Store>,
    query: String,
    refresh: Option<bool>,
) -> Result<SoundCloudResults> {
    sc.search(&store, &query, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn soundcloud_home(
    sc: State<'_, Arc<SoundCloud>>,
    store: State<'_, Store>,
    refresh: Option<bool>,
) -> Result<SoundCloudHome> {
    sc.home(&store, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn soundcloud_playlist(
    sc: State<'_, Arc<SoundCloud>>,
    store: State<'_, Store>,
    id: String,
    refresh: Option<bool>,
) -> Result<SoundCloudPlaylistDetail> {
    sc.playlist_detail(&store, &id, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn soundcloud_resolve_url(
    sc: State<'_, Arc<SoundCloud>>,
    store: State<'_, Store>,
    url: String,
) -> Result<SoundCloudResolveResult> {
    sc.resolve_url(&store, &url).await
}

#[tauri::command]
async fn search_catalog(
    catalog: State<'_, Catalog>,
    store: State<'_, Store>,
    query: String,
    kind: Kind,
    refresh: bool,
) -> Result<Results> {
    require_provider(&store)?;
    catalog.search(&store, query, kind, refresh).await
}

#[tauri::command]
async fn more_results(
    catalog: State<'_, Catalog>,
    store: State<'_, Store>,
    cursor: String,
) -> Result<Results> {
    require_provider(&store)?;
    catalog.more(&store, cursor).await
}

#[tauri::command]
async fn catalog_detail(
    catalog: State<'_, Catalog>,
    store: State<'_, Store>,
    id: String,
    kind: Kind,
    refresh: Option<bool>,
) -> Result<Detail> {
    require_provider(&store)?;
    catalog
        .detail(&store, id, kind, refresh.unwrap_or(false))
        .await
}

#[tauri::command]
async fn catalog_charts(
    catalog: State<'_, Catalog>,
    store: State<'_, Store>,
    refresh: Option<bool>,
) -> Result<Results> {
    require_provider(&store)?;
    catalog.charts(&store, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn catalog_radio(
    catalog: State<'_, Catalog>,
    audius: State<'_, Audius>,
    sc: State<'_, Arc<SoundCloud>>,
    store: State<'_, Store>,
    id: String,
    title: Option<String>,
    artist: Option<String>,
    exclude_ids: Option<Vec<String>>,
    exclude_titles: Option<Vec<String>>,
) -> Result<Vec<Track>> {
    let enabled = provider_enabled(&store)?;
    recommend::related_tracks(
        &catalog,
        &audius,
        &sc,
        &store,
        &id,
        title.as_deref(),
        artist.as_deref(),
        exclude_ids.as_deref().unwrap_or(&[]),
        exclude_titles.as_deref().unwrap_or(&[]),
        enabled,
    )
    .await
}

#[tauri::command]
async fn get_home_recommendations(
    catalog: State<'_, Catalog>,
    audius: State<'_, Audius>,
    sc: State<'_, Arc<SoundCloud>>,
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    local_hour: u8,
    refresh: Option<bool>,
) -> Result<recommend::HomeRecommendations> {
    let enabled = provider_enabled(&store)?;
    recommend::home_recommendations(
        &catalog,
        &audius,
        &sc,
        &yt,
        &store,
        local_hour,
        enabled,
        refresh.unwrap_or(false),
    )
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn record_play_event(
    store: State<'_, Store>,
    track: Option<Track>,
    id: String,
    listened_sec: u32,
    duration_sec: u32,
    completed: bool,
    early_skip: bool,
    hour_bucket: u8,
    count_play: Option<bool>,
) -> Result<()> {
    store.record_play_event(
        track.as_ref(),
        &id,
        listened_sec,
        duration_sec,
        completed,
        early_skip,
        hour_bucket,
        count_play.unwrap_or(true),
    )
}

#[tauri::command]
async fn get_lyrics(
    catalog: State<'_, Catalog>,
    store: State<'_, Store>,
    title: String,
    artist: String,
    duration: u32,
    id: String,
) -> Result<LyricsResult> {
    let vid = video_id(&id);
    Ok(catalog.lyrics(&store, &title, &artist, duration, vid).await)
}

#[tauri::command]
async fn youtube_trending(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    refresh: Option<bool>,
) -> Result<YtFeedResult> {
    yt.trending(&store, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn youtube_subscriptions_feed(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    refresh: Option<bool>,
    include_shorts: Option<bool>,
) -> Result<YtFeedResult> {
    yt.subscriptions_feed(
        &store,
        refresh.unwrap_or(false),
        include_shorts.unwrap_or(false),
    )
    .await
}

#[tauri::command]
async fn youtube_search(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    query: String,
    kind: YtSearchKind,
    refresh: Option<bool>,
) -> Result<YtFeedResult> {
    yt.search(&store, query, kind, refresh.unwrap_or(false))
        .await
}

#[tauri::command]
async fn youtube_channel(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    id_or_url: String,
    refresh: Option<bool>,
) -> Result<YtChannelPage> {
    yt.channel(&store, id_or_url, refresh.unwrap_or(false))
        .await
}

#[tauri::command]
async fn youtube_watch(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    id: String,
    refresh: Option<bool>,
) -> Result<YtWatchDetail> {
    yt.watch(&store, &id, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn youtube_sponsor_segments(yt: State<'_, YouTube>, id: String) -> Result<Vec<SponsorSegment>> {
    Ok(yt.sponsor_segments(&id).await)
}

#[tauri::command]
async fn youtube_sponsor_viewed(yt: State<'_, YouTube>, uuid: String) -> Result<()> {
    yt.sponsor_viewed(&uuid).await;
    Ok(())
}

#[tauri::command]
async fn youtube_dearrow_batch(
    yt: State<'_, YouTube>,
    ids: Vec<String>,
) -> Result<std::collections::HashMap<String, yt_services::DeArrowBranding>> {
    Ok(yt.dearrow_batch(ids).await)
}

#[tauri::command]
async fn youtube_ryd_votes(
    yt: State<'_, YouTube>,
    id: String,
) -> Result<Option<yt_services::RydVotes>> {
    Ok(yt.ryd_votes(&id).await)
}

#[tauri::command]
async fn youtube_feed_continue(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    kind: String,
    token: String,
) -> Result<YtFeedResult> {
    yt.feed_continue(&store, &kind, &token).await
}

#[tauri::command]
async fn youtube_music_feed(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    refresh: Option<bool>,
) -> Result<YtFeedResult> {
    yt.music_feed(&store, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn youtube_prefetch_stream(
    stream_proxy: State<'_, StreamProxy>,
    id: String,
    live: Option<bool>,
) -> Result<()> {
    stream_proxy.prefetch_video(&id, live.unwrap_or(false)).await;
    Ok(())
}

#[tauri::command]
fn youtube_ip_family_status() -> yt_services::IpFamily {
    yt_services::current_ip_family()
}

#[tauri::command]
async fn youtube_set_ip_family(
    stream_proxy: State<'_, StreamProxy>,
    family: yt_services::IpFamily,
) -> Result<yt_services::IpFamily> {
    yt_services::set_ip_family(family);
    stream_proxy.reset_family_http().await;
    Ok(yt_services::current_ip_family())
}

#[tauri::command]
async fn yt_tv_status(yt: State<'_, YouTube>, store: State<'_, Store>) -> Result<yt_tv::TvStatus> {
    Ok(yt_tv::status_with_profile(yt.http_client(), &store).await)
}

#[tauri::command]
fn yt_tv_begin_login() -> u64 {
    yt_tv::begin_login_attempt()
}

#[tauri::command]
async fn yt_tv_start_login(attempt_id: Option<u64>) -> Result<yt_tv::TvDeviceCode> {
    yt_tv::start_login(attempt_id).await
}

#[tauri::command]
async fn yt_tv_poll_login(
    store: State<'_, Store>,
    device_code: String,
    login_epoch: Option<u64>,
) -> Result<yt_tv::TvPollResult> {
    yt_tv::poll_login(&store, &device_code, login_epoch).await
}

#[tauri::command]
fn yt_tv_cancel_login(attempt_id: Option<u64>) -> u64 {
    yt_tv::cancel_login(attempt_id)
}

#[tauri::command]
async fn yt_tv_disconnect(yt: State<'_, YouTube>, store: State<'_, Store>) -> Result<()> {
    // Clear RAM avatar cache immediately before disconnect (avoid waiting up to 6s on revoke HTTP).
    yt.clear_avatar_cache().await;
    let res = yt_tv::disconnect(&store).await;
    yt.clear_avatar_cache().await;
    res
}

#[tauri::command]
fn yt_toggle_favorite(
    store: State<'_, Store>,
    track: Track,
    enabled: bool,
) -> Result<Library> {
    if crate::model::video_id(&track.id).is_none() || !track.id.starts_with("yt:") {
        return Err(AppError::InvalidInput);
    }
    if enabled {
        store.upsert_tracks(std::slice::from_ref(&track))?;
    }
    store.change(crate::store::LibraryAction::Favorite {
        id: track.id,
        enabled,
    })
}

#[tauri::command]
fn yt_legacy_oauth_status(store: State<'_, Store>) -> Result<yt_tv::LegacyOAuthStatus> {
    Ok(yt_tv::legacy_oauth_status(&store))
}

#[tauri::command]
async fn yt_legacy_oauth_disconnect(store: State<'_, Store>) -> Result<()> {
    yt_tv::disconnect_legacy_oauth(&store).await
}

#[tauri::command]
async fn yt_tv_sync_channels(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
) -> Result<Vec<Subscription>> {
    yt_tv::sync_subscriptions(yt.http_client(), &store).await
}

#[tauri::command]
async fn youtube_comments(
    yt: State<'_, YouTube>,
    id: String,
    continuation: Option<String>,
    sort: Option<String>,
) -> Result<yt_innertube::YtCommentPage> {
    yt.comments(&id, continuation, sort).await
}

#[tauri::command]
async fn youtube_search_suggestions(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    query: String,
) -> Result<Vec<String>> {
    yt_tv::search_suggestions(yt.http_client(), &store, &query).await
}

#[tauri::command]
async fn yt_tv_like_video(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    id: String,
    kind: String,
) -> Result<()> {
    yt_tv::like_video(yt.http_client(), &store, &id, &kind).await
}

#[tauri::command]
async fn yt_tv_subscribe_channel(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    channel_id: String,
    on: bool,
) -> Result<()> {
    yt_tv::subscribe_channel(yt.http_client(), &store, &channel_id, on).await
}

#[tauri::command]
async fn yt_tv_send_live_chat(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    channel_id: String,
    video_id: String,
    message: String,
) -> Result<()> {
    yt_tv::send_live_chat(yt.http_client(), &store, &channel_id, &video_id, &message).await
}

#[tauri::command]
fn youtube_stream_backend_mode() -> stream::StreamBackendMode {
    stream::current_stream_backend_mode()
}

#[tauri::command]
fn youtube_set_stream_backend_mode(mode: stream::StreamBackendMode) -> stream::StreamBackendMode {
    stream::set_stream_backend_mode(mode);
    stream::current_stream_backend_mode()
}

#[tauri::command]
async fn youtube_live_chat(
    yt: State<'_, YouTube>,
    id: String,
    continuation: Option<String>,
    mode: Option<String>,
) -> Result<YtLiveChatResponse> {
    yt.live_chat(&id, continuation, mode).await
}

#[tauri::command]
fn list_subscriptions(store: State<'_, Store>) -> Result<Vec<Subscription>> {
    store.list_subscriptions()
}

#[tauri::command]
fn subscribe_channel(
    store: State<'_, Store>,
    subscription: Subscription,
) -> Result<Vec<Subscription>> {
    store.subscribe(&subscription)
}

#[tauri::command]
fn unsubscribe_channel(store: State<'_, Store>, channel_id: String) -> Result<Vec<Subscription>> {
    store.unsubscribe(&channel_id)
}

#[tauri::command]
fn import_subscriptions_csv(store: State<'_, Store>, csv: String) -> Result<Vec<Subscription>> {
    let subs = parse_subscriptions_csv(&csv)?;
    store.import_subscriptions(&subs)
}

#[tauri::command]
async fn request_video_playback(
    stream_proxy: State<'_, StreamProxy>,
    id: String,
    live: Option<bool>,
    refresh: Option<bool>,
) -> Result<VideoPlayback> {
    stream_proxy.resolve_video_playback(&id, live.unwrap_or(false), refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn youtube_home(yt: State<'_, YouTube>, store: State<'_, Store>, refresh: Option<bool>) -> Result<YtFeedResult> {
    yt.home_feed(&store, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn youtube_history(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    refresh: Option<bool>,
) -> Result<YtFeedResult> {
    yt.history_feed(&store, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn youtube_category_feed(
    yt: State<'_, YouTube>,
    store: State<'_, Store>,
    category: String,
    refresh: Option<bool>,
) -> Result<YtFeedResult> {
    yt.category_feed(&store, &category, refresh.unwrap_or(false)).await
}

#[tauri::command]
fn yt_record_watch_history(
    store: State<'_, Store>,
    video: youtube::YtVideo,
    progress_sec: Option<u32>,
) -> Result<()> {
    store.record_yt_watch(&video, progress_sec.unwrap_or(0))
}

#[tauri::command]
fn yt_local_watch_history(
    store: State<'_, Store>,
    limit: Option<usize>,
) -> Result<Vec<store::YtHistoryItem>> {
    store.list_yt_watch_history(limit.unwrap_or(100))
}

#[tauri::command]
fn yt_remove_watch_history(store: State<'_, Store>, video_id: String) -> Result<()> {
    store.remove_yt_watch_history(&video_id)
}

#[tauri::command]
fn yt_clear_watch_history(store: State<'_, Store>) -> Result<()> {
    store.clear_yt_watch_history()
}

#[tauri::command]
fn yt_record_search_history(store: State<'_, Store>, query: String) -> Result<()> {
    store.record_yt_search(&query)
}

#[tauri::command]
fn yt_search_history(
    store: State<'_, Store>,
    limit: Option<usize>,
) -> Result<Vec<store::YtSearchHistoryItem>> {
    store.list_yt_search_history(limit.unwrap_or(50))
}

#[tauri::command]
fn yt_remove_search_history(store: State<'_, Store>, query: String) -> Result<()> {
    store.remove_yt_search_history(&query)
}

#[tauri::command]
fn yt_clear_search_history(store: State<'_, Store>) -> Result<()> {
    store.clear_yt_search_history()
}

#[tauri::command]
fn yt_history_paused(store: State<'_, Store>) -> Result<bool> {
    store.yt_history_paused()
}

#[tauri::command]
fn yt_set_history_paused(store: State<'_, Store>, paused: bool) -> Result<bool> {
    store.set_yt_history_paused(paused)
}

#[tauri::command]
fn get_library(store: State<'_, Store>) -> Result<Library> {
    store.library()
}

#[tauri::command]
fn change_library(store: State<'_, Store>, action: LibraryAction) -> Result<Library> {
    store.change(action)
}

#[tauri::command]
fn export_library(store: State<'_, Store>) -> Result<Backup> {
    let backup = store.export()?;
    backup.document()?; // Enforce the same byte budget for the legacy object-returning IPC.
    Ok(backup)
}

#[tauri::command]
async fn save_library_backup(app: AppHandle, store: State<'_, Store>) -> Result<bool> {
    let document = store.export()?.document()?;
    let (send, recv) = tokio::sync::oneshot::channel();
    app.dialog().file().set_file_name("dmusic-backup.json").add_filter("JSON", &["json"]).save_file(move |file| { let _ = send.send(file); });
    let Some(file) = recv.await.map_err(|_| AppError::Storage)? else { return Ok(false); };
    #[cfg(target_os = "android")]
    {
        use std::io::Write;
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        app.fs().open(file, options).map_err(|_| AppError::Storage)?.write_all(&document).map_err(|_| AppError::Storage)?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let path = file.into_path().map_err(|_| AppError::Storage)?;
        backup_file::save(&path, &uuid::Uuid::new_v4().to_string(), &document)
            .map_err(|_| AppError::Storage)?;
    }
    Ok(true)
}

#[tauri::command]
fn import_library(store: State<'_, Store>, document: String) -> Result<Library> {
    store.import(&document)
}

#[tauri::command]
fn get_history(store: State<'_, Store>) -> Result<Vec<String>> {
    store.history()
}

#[tauri::command]
fn clear_history(store: State<'_, Store>) -> Result<()> {
    store.clear_history()
}

#[tauri::command]
fn record_play(store: State<'_, Store>, id: String) -> Result<()> {
    if !id.starts_with("local:") && !remote_track_id(&id) {
        return Err(AppError::InvalidInput);
    }
    store.record_play(&id)
}

#[tauri::command]
fn get_provider_enabled(store: State<'_, Store>) -> Result<bool> {
    provider_enabled(&store)
}

#[tauri::command]
fn set_provider_enabled(store: State<'_, Store>, enabled: bool) -> Result<()> {
    store.set_setting("youtube_music", &enabled.into())
}

#[tauri::command]
fn get_close_behavior(store: State<'_, Store>) -> Result<String> {
    let val = store
        .setting("close_behavior")?
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_else(|| "ask".to_owned());
    Ok(normalize_close_behavior(&val).to_owned())
}

fn normalize_close_behavior(raw: &str) -> &'static str {
    match raw.trim() {
        "tray" => "tray",
        "exit" => "exit",
        _ => "ask",
    }
}

fn parse_close_behavior(raw: &str) -> Result<&'static str> {
    match raw.trim() {
        "ask" => Ok("ask"),
        "tray" => Ok("tray"),
        "exit" => Ok("exit"),
        _ => Err(AppError::InvalidInput),
    }
}

#[tauri::command]
fn set_close_behavior(store: State<'_, Store>, behavior: String) -> Result<String> {
    let valid = parse_close_behavior(&behavior)?;
    store.set_setting("close_behavior", &serde_json::Value::String(valid.to_owned()))?;
    Ok(valid.to_owned())
}

#[tauri::command]
fn hide_main_window(app: AppHandle) -> Result<()> {
    #[cfg(desktop)]
    if let Some(window) = app.get_webview_window("main") {
        window.hide().map_err(|_| AppError::MediaUnavailable)?;
        set_main_window_backgrounded(&app, true);
    }
    let _ = app;
    Ok(())
}

#[cfg(desktop)]
#[derive(Default)]
struct MainWindowBackgrounded(AtomicBool);

#[cfg(desktop)]
fn set_main_window_backgrounded(app: &AppHandle, backgrounded: bool) {
    let state = app.state::<MainWindowBackgrounded>();
    if state.0.swap(backgrounded, Ordering::Relaxed) != backgrounded {
        let _ = app.emit_to("main", "main-window-backgrounded", backgrounded);
        #[cfg(windows)]
        if let Some(window) = app.get_webview_window("main") {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows_core::Interface;

            let level = if backgrounded {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            };
            // Tauri runs this callback on the WebView's owning thread.
            let _ = window.with_webview(move |platform| unsafe {
                let controller = platform.controller();
                let _ = controller.SetIsVisible(!backgrounded);
                if let Ok(webview) = controller
                    .CoreWebView2()
                    .and_then(|webview| webview.cast::<ICoreWebView2_19>())
                {
                    let _ = webview.SetMemoryUsageTargetLevel(level);
                }
            });
        }
    }
}

#[cfg(desktop)]
fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        if window.show().is_ok() {
            set_main_window_backgrounded(app, false);
        }
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    #[cfg(desktop)]
    app.exit(0);
    #[cfg(not(desktop))]
    let _ = app;
}

#[tauri::command]
fn get_preferences(store: State<'_, Store>) -> Result<Option<serde_json::Value>> {
    store.setting("preferences")
}

#[tauri::command]
fn set_preferences(store: State<'_, Store>, preferences: serde_json::Value) -> Result<()> {
    if !preferences.is_object() || preferences.to_string().len() > 4096 {
        return Err(AppError::InvalidInput);
    }
    store.set_setting("preferences", &preferences)
}

const AUDIO_EXTENSIONS: &[&str] = &["mp3", "wav", "ogg", "m4a", "flac", "aac", "opus", "webm"];

fn audio_path(path: &Path) -> Result<PathBuf> {
    let path = path
        .canonicalize()
        .map_err(|_| AppError::MediaUnavailable)?;
    if !path.is_file()
        || !path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| AUDIO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
    {
        return Err(AppError::MediaUnavailable);
    }
    Ok(path)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PickLocalResult {
    tracks: Vec<Track>,
    total_selected: usize,
    skipped_cap: usize,
    failed_count: usize,
}

#[tauri::command]
async fn pick_local_files(app: AppHandle) -> Result<PickLocalResult> {
    const MAX_PICK_FILES: usize = 100;
    let (send, recv) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Âm thanh", AUDIO_EXTENSIONS)
        .pick_files(|paths| {
            let _ = send.send(paths.unwrap_or_default());
        });
    let files = recv.await.map_err(|_| AppError::MediaUnavailable)?;
    if files.is_empty() {
        return Ok(PickLocalResult {
            tracks: Vec::new(),
            total_selected: 0,
            skipped_cap: 0,
            failed_count: 0,
        });
    }
    let total_selected = files.len();
    let skipped_cap = total_selected.saturating_sub(MAX_PICK_FILES);
    let state = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = state.state::<Store>();
        let mut tracks = Vec::new();
        let mut failed_count: usize = 0;
        for file in files.into_iter().take(MAX_PICK_FILES) {
            #[cfg(target_os = "android")]
            let track = copy_android_audio(&state, &store, file);
            #[cfg(not(target_os = "android"))]
            let track = file
                .into_path()
                .map_err(|_| AppError::MediaUnavailable)
                .and_then(|path| {
                    let path = audio_path(&path)?;
                    let title = path
                        .file_stem()
                        .and_then(|name| name.to_str())
                        .unwrap_or("Tệp âm thanh");
                    store.register_local(path.to_str().ok_or(AppError::MediaUnavailable)?, title)
                });
            match track {
                Ok(t) => tracks.push(t),
                Err(_) => failed_count += 1,
            }
        }
        if tracks.is_empty() {
            return Err(AppError::MediaUnavailable);
        }
        Ok(PickLocalResult {
            tracks,
            total_selected,
            skipped_cap,
            failed_count,
        })
    })
    .await
    .map_err(|_| AppError::MediaUnavailable)?
}

#[cfg(target_os = "android")]
fn copy_android_audio(
    app: &AppHandle,
    store: &Store,
    file: tauri_plugin_dialog::FilePath,
) -> Result<Track> {
    use std::io::{Read, Write};
    const MAX_BYTES: u64 = 150 * 1024 * 1024;
    let name = file.to_string();
    let name = name.rsplit('/').next().unwrap_or("Audio");
    let decoded = urlencoding::decode(name).map_err(|_| AppError::MediaUnavailable)?;
    let title = Path::new(decoded.as_ref())
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Tệp âm thanh");
    let mut options = OpenOptions::new();
    options.read(true);
    let input = app
        .fs()
        .open(file, options)
        .map_err(|_| AppError::MediaUnavailable)?;
    let mut input = input.take(MAX_BYTES + 1);
    let mut header = Vec::new();
    (&mut input)
        .take(8192)
        .read_to_end(&mut header)
        .map_err(|_| AppError::MediaUnavailable)?;
    let ext = infer::get(&header)
        .filter(|kind| kind.mime_type().starts_with("audio/") || kind.extension() == "ogg")
        .map(|kind| kind.extension())
        .ok_or(AppError::MediaUnavailable)?;
    if !AUDIO_EXTENSIONS.contains(&ext) {
        return Err(AppError::MediaUnavailable);
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| AppError::Storage)?
        .join("audio");
    std::fs::create_dir_all(&dir).map_err(|_| AppError::Storage)?;
    let path = dir.join(format!("{}.{}", uuid::Uuid::new_v4(), ext));
    let result = (|| {
        let mut output = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|_| AppError::Storage)?;
        output.write_all(&header).map_err(|_| AppError::Storage)?;
        let copied = std::io::copy(&mut input, &mut output).map_err(|_| AppError::Storage)?;
        if copied + header.len() as u64 > MAX_BYTES {
            return Err(AppError::InvalidInput);
        }
        drop(output);
        let path = audio_path(&path)?;
        store.register_local(path.to_str().ok_or(AppError::MediaUnavailable)?, title)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&path);
    }
    result
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Playback {
    Local { path: String },
    Stream { url: String },
    Unavailable,
}

#[tauri::command]
async fn request_playback(
    app: AppHandle,
    store: State<'_, Store>,
    audius: State<'_, Audius>,
    stream_proxy: State<'_, StreamProxy>,
    id: String,
) -> Result<Playback> {
    if let Some(id) = audius_id(&id) {
        let url = audius.playback(id).await?;
        return Ok(Playback::Stream { url });
    }
    if let Some(sc_id) = soundcloud_id(&id) {
        let url = stream_proxy.resolve_soundcloud_hls_url(sc_id).await?;
        return Ok(Playback::Stream { url });
    }
    if let Some(vid) = video_id(&id) {
        let url = stream_proxy.resolve_and_url(vid).await?;
        return Ok(Playback::Stream { url });
    }
    if !id.starts_with("local:") {
        return Ok(Playback::Unavailable);
    }
    let saved = store.local_file(&id)?;
    let path = audio_path(Path::new(&saved))?;
    if path != Path::new(&saved) {
        return Err(AppError::MediaUnavailable);
    }
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|_| AppError::MediaUnavailable)?;
    Ok(Playback::Local {
        path: path.to_str().ok_or(AppError::MediaUnavailable)?.to_owned(),
    })
}

#[tauri::command]
async fn open_source(
    app: AppHandle,
    sc: State<'_, Arc<SoundCloud>>,
    id: String,
) -> Result<()> {
    let url = if let Some(vid) = video_id(&id) {
        format!("https://music.youtube.com/watch?v={vid}")
    } else if let Some(sc_id) = soundcloud_id(&id) {
        sc.track_permalink_url(sc_id).await?
    } else if id.len() == 11 && model::valid_id(&id, 11) {
        format!("https://www.youtube.com/watch?v={id}")
    } else {
        return Err(AppError::InvalidInput);
    };
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| AppError::MediaUnavailable)
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<()> {
    let parsed = url::Url::parse(url.trim()).map_err(|_| AppError::InvalidInput)?;
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::InvalidInput);
    }
    let host = parsed.host_str().unwrap_or("");
    let allowed = matches!(
        host,
        "www.google.com" | "google.com" | "accounts.google.com" | "www.youtube.com" | "youtube.com" | "m.youtube.com"
    );
    if !allowed {
        return Err(AppError::InvalidInput);
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|_| AppError::MediaUnavailable)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        .manage(MainWindowBackgrounded::default())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }));
    let builder = builder
        .manage(device::WidgetState::default())
        .plugin(device::init())
        .on_window_event(|window, event| {
            #[cfg(desktop)]
            if window.label() == "main" {
                if matches!(
                    event,
                    tauri::WindowEvent::Focused(_) | tauri::WindowEvent::Resized(_)
                ) {
                    let backgrounded = window.is_minimized().unwrap_or(false)
                        || !window.is_visible().unwrap_or(true);
                    set_main_window_backgrounded(window.app_handle(), backgrounded);
                }
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let behavior = window
                        .app_handle()
                        .try_state::<Store>()
                        .and_then(|s| s.setting("close_behavior").ok().flatten())
                        .and_then(|v| v.as_str().map(str::to_owned))
                        .unwrap_or_else(|| "ask".to_owned());
                    match normalize_close_behavior(&behavior) {
                        "tray" => {
                            let _ = hide_main_window(window.app_handle().clone());
                        }
                        "exit" => {
                            window.app_handle().exit(0);
                        }
                        _ => {
                            show_main_window(window.app_handle());
                            let _ = window.emit("main-close-requested", ());
                        }
                    }
                }
            }
            let _ = (window, event);
        })
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            #[cfg(all(debug_assertions, desktop))]
            let dir = std::env::var_os("DMUSIC_TEST_DATA_DIR")
                .map(PathBuf::from)
                .unwrap_or(dir);
            std::fs::create_dir_all(dir.join("catalog"))?;
            jsc::init_data_dir(dir.join("ejs"));
            let store = Store::open(&dir.join("dmusic.sqlite3")).map_err(|e| {
                std::io::Error::other(format!("Could not open DMusic SQLite: {e:?}"))
            })?;
            let catalog = Catalog::new(&dir.join("catalog")).map_err(|e| {
                std::io::Error::other(format!("Could not initialize catalog: {e:?}"))
            })?;
            let soundcloud = Arc::new(SoundCloud::new()?);
            let stream_proxy = StreamProxy::start(catalog.raw_client(), soundcloud.clone()).map_err(|e| {
                std::io::Error::other(format!("Could not start local stream proxy: {e:?}"))
            })?;
            let youtube = YouTube::new(catalog.raw_client())?;
            youtube.set_app_handle(app.handle().clone());
            app.manage(store);
            app.manage(catalog);
            app.manage(stream_proxy);
            app.manage(youtube);
            app.manage(soundcloud);
            app.manage(Audius::new()?);
            #[cfg(target_os = "android")]
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    updater::cleanup_cached_apks(&handle);
                });
            }
            #[cfg(desktop)]
            device::setup_desktop(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_audius,
            soundcloud_search,
            soundcloud_home,
            soundcloud_playlist,
            soundcloud_resolve_url,
            search_catalog,
            more_results,
            catalog_detail,
            catalog_charts,
            catalog_radio,
            get_home_recommendations,
            record_play_event,
            get_lyrics,
            get_library,
            change_library,
            export_library,
            save_library_backup,
            import_library,
            get_history,
            clear_history,
            record_play,
            get_provider_enabled,
            set_provider_enabled,
            get_preferences,
            set_preferences,
            get_close_behavior,
            set_close_behavior,
            hide_main_window,
            quit_app,
            pick_local_files,
            request_playback,
            open_source,
            open_external_url,
            youtube_trending,
            youtube_subscriptions_feed,
            youtube_search,
            youtube_channel,
            youtube_watch,
            youtube_sponsor_segments,
            youtube_sponsor_viewed,
            youtube_dearrow_batch,
            youtube_ryd_votes,
            youtube_feed_continue,
            youtube_music_feed,
            youtube_prefetch_stream,
            youtube_ip_family_status,
            youtube_set_ip_family,
            yt_tv_status,
            yt_tv_begin_login,
            yt_tv_start_login,
            yt_tv_poll_login,
            yt_tv_cancel_login,
            yt_tv_disconnect,
            yt_toggle_favorite,
            yt_legacy_oauth_status,
            yt_legacy_oauth_disconnect,
            yt_tv_sync_channels,
            youtube_comments,
            youtube_search_suggestions,
            yt_tv_like_video,
            yt_tv_subscribe_channel,
            yt_tv_send_live_chat,
            youtube_stream_backend_mode,
            youtube_set_stream_backend_mode,
            youtube_live_chat,
            list_subscriptions,
            subscribe_channel,
            unsubscribe_channel,
            import_subscriptions_csv,
            request_video_playback,
            youtube_home,
            youtube_history,
            youtube_category_feed,
            yt_record_watch_history,
            yt_local_watch_history,
            yt_remove_watch_history,
            yt_clear_watch_history,
            yt_record_search_history,
            yt_search_history,
            yt_remove_search_history,
            yt_clear_search_history,
            yt_history_paused,
            yt_set_history_paused,
            device::system_insets,
            device::set_video_fullscreen,
            device::set_keep_screen_on,
            device::set_pip_state,
            device::enter_pip,
            device::set_video_surface,
            device::pin_system_widget,
            device::unpin_system_widget,
            device::get_pinned_widgets,
            device::set_widget_locked,
            device::apply_widget_pack,
            device::sync_android_widget_config,
            device::widget_pinned,
            device::publish_widget_state,
            device::widget_state,
            device::widget_action,
            device::widget_seek,
            device::widget_play_track,
            device::widget_remove_track,
            device::widget_set_eq,
            device::widget_set_sleep,
            device::widget_play_playlist,
            device::native_player,
            device::open_youtube_player,
            device::start_native_playback,
            device::start_native_video,
            updater::get_app_version,
            updater::check_app_update,
            updater::install_app_update
        ])
        .build(tauri::generate_context!())
        .expect("failed to build DMusic")
        .run(|app, event| {
            // Android owns process lifetime. Closing the last Activity must not
            // call process::exit and kill Media3 or the loopback media server.
            #[cfg(target_os = "android")]
            match event {
                tauri::RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
                tauri::RunEvent::ActivityRequested { activity_id, activity_name, .. }
                    if activity_name.ends_with("MainActivity") => {
                    if let Some(config) = app.config().app.windows.first() {
                        let result = tauri::WebviewWindowBuilder::from_config(app, config)
                            .and_then(|builder| builder.activity_id(activity_id).build());
                        if let Err(error) = result {
                            eprintln!("Could not restore DMusic activity: {error}");
                        }
                    }
                }
                _ => {}
            }
            #[cfg(not(target_os = "android"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod close_behavior_tests {
    use super::*;

    #[test]
    fn validates_and_persists_close_behavior() {
        assert_eq!(parse_close_behavior("ask").unwrap(), "ask");
        assert_eq!(parse_close_behavior("tray").unwrap(), "tray");
        assert_eq!(parse_close_behavior("exit").unwrap(), "exit");
        assert!(parse_close_behavior("invalid").is_err());
        assert_eq!(normalize_close_behavior("tray"), "tray");
        assert_eq!(normalize_close_behavior("exit"), "exit");
        assert_eq!(normalize_close_behavior("unknown"), "ask");

        let dir = std::env::temp_dir().join(format!("dmusic-close-pref-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("test.sqlite3")).unwrap();
        assert_eq!(store.setting("close_behavior").unwrap(), None);
        store
            .set_setting("close_behavior", &serde_json::Value::String("tray".into()))
            .unwrap();
        assert_eq!(
            store.setting("close_behavior").unwrap().and_then(|v| v.as_str().map(str::to_owned)),
            Some("tray".to_owned())
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
