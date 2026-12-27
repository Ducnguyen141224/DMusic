import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const streamRs = read("src-tauri/src/stream.rs");
const libRs = read("src-tauri/src/lib.rs");
const deviceRs = read("src-tauri/src/device.rs");
const playbackKt = read("src-tauri/gen/android/app/src/main/java/vn/dmusic/app/PlaybackService.kt");
const ytView = read("src/components/YouTubeView.tsx");
const appTsx = read("src/App.tsx");
const backendTs = read("src/backend.ts");
const closeModal = read("src/components/CloseWindowModal.tsx");
const stylesCss = read("src/styles.css");

// 1. Stream proxy fixes: IOS+2AMB, deep-range seekable probe, InnerTube visitor_id, refresh flag, live alias order
assert.match(streamRs, /fetch_innertube_visitor_data/, "Should fetch visitorData via InnerTube /visitor_id");
assert.match(streamRs, /youtubei\/v1\/visitor_id/, "Should call InnerTube visitor_id endpoint");
assert.match(streamRs, /fetch_innertube_player_client\(state, vid, "IOS", force_refresh, None, Some\("2AMB"\)\)/, "Should use IOS client with params=2AMB for VOD & audio");
assert.match(streamRs, /async fn probe_seekable_range/, "Should deep-probe mid-file byte range to reject 1MB-capped clients");
assert.match(streamRs, /async fn probe_hls_ok/, "Should validate HLS playlist contents before caching");
assert.match(streamRs, /resolve_video\(&self\.state, vid, refresh\)\.await\?;/, "resolve_video_playback must honor refresh for VOD");
assert.match(streamRs, /fn map_upstream_error_status/, "Should preserve upstream 403/404/410/429/503 statuses");
assert.match(streamRs, /reverse: HashMap<\(String, Vec<\(String, String\)>\), String>/, "TokenVault should deduplicate repeated URLs");
assert.ok(
  streamRs.indexOf("let rewritten = rewrite_m3u8(&text, &target_url, vid, &state, &headers).await;") <
    streamRs.indexOf(".remember_alias(vid, token, (target_url.clone(), headers.clone()))"),
  "Late live alias must be recorded AFTER rewrite_m3u8 marks the video live",
);
assert.doesNotMatch(
  streamRs,
  /resolve_video\(&self\.state, vid, live && refresh\)/,
  "Old live-only refresh guard must be removed",
);

// 2. Desktop & Android player recovery
assert.match(ytView, /liveMaxLatencyDurationCount:\s*Infinity/, "Keep DVR rewind enabled on live streams");
assert.match(ytView, /fragLoadingMaxRetry:\s*6/, "Increase HLS fragment retries");
assert.match(ytView, /const recoverVod = \(\) =>/, "HLS VOD must support bounded auto-recovery");
assert.match(ytView, /const recoverShaka = \(\) =>/, "Shaka DASH must support bounded auto-recovery");
assert.match(ytView, /stuckSeekSince/, "Live watchdog must detect stuck seeking");
assert.match(ytView, /clearInterval\(playbackWatchdog\);\s*playbackWatchdog = liveRef.current\s*\? setInterval\(checkLiveProgress/, "Switch watchdog when a live playlist is detected");
assert.match(ytView, /setInterval\(checkVodProgress, 4_000\)/, "Must run VOD stall watchdog");
assert.match(ytView, /nativeLiveAutoRetryRef/, "Android native poll must auto-retry live/403/502 errors");
assert.match(ytView, /withCacheBust\(fresh\.url\)/, "Recovery reloads must bust local proxy cache");

// 3. Android ExoPlayer Media3 hardening & startPositionSec forwarding
assert.match(playbackKt, /ERROR_CODE_BEHIND_LIVE_WINDOW/, "ExoPlayer must auto-recover when behind live window");
assert.match(playbackKt, /DefaultHttpDataSource\.Factory\(\)/, "ExoPlayer should configure HTTP timeouts and cross-protocol redirects");
assert.match(playbackKt, /DefaultLoadControl\.Builder\(\)/, "ExoPlayer should configure buffer durations");
assert.match(deviceRs, /start_position_sec:\s*Option<f64>/, "start_native_video must accept start_position_sec");
assert.match(deviceRs, /"startPositionSec":\s*start_pos/, "start_native_video must forward startPositionSec to Android");

// 4. Desktop Close Window dialog, persistent close_behavior, tray click restore
assert.match(libRs, /fn get_close_behavior/, "Backend must expose get_close_behavior");
assert.match(libRs, /fn set_close_behavior/, "Backend must expose set_close_behavior");
assert.match(libRs, /fn hide_main_window/, "Backend must expose hide_main_window");
assert.match(libRs, /fn quit_app/, "Backend must expose quit_app");
assert.match(libRs, /main-close-requested/, "CloseRequested in 'ask' mode must emit main-close-requested");
assert.match(deviceRs, /on_tray_icon_event/, "Tray icon must restore main window on left click");
assert.match(backendTs, /export type CloseBehavior = "ask" \| "tray" \| "exit";/, "backend.ts must export CloseBehavior");
assert.match(closeModal, /Đóng cửa sổ/, "Modal title must match Đóng cửa sổ");
assert.match(closeModal, /Thu nhỏ vào khay/, "Modal must offer Thu nhỏ vào khay");
assert.match(closeModal, /Thoát ứng dụng/, "Modal must offer Thoát ứng dụng");
assert.match(closeModal, /Ghi nhớ lựa chọn của tôi và không hỏi lại/, "Modal must include remember checkbox");
assert.match(closeModal, /event\.key === "Escape"/, "Modal must close on Escape");
assert.match(closeModal, /createPortal\(modal,\s*document\.body\)/, "CloseWindowModal must portal to document.body above YouTube portal host");
assert.match(closeModal, /onCloseRef/, "CloseWindowModal must store onClose in a ref to avoid effect churn");
assert.match(closeModal, /\},\s*\[open\]\);/, "CloseWindowModal effect must depend only on [open]");
assert.doesNotMatch(closeModal, /\},\s*\[open,\s*onClose\]\);/, "CloseWindowModal effect must not depend on inline onClose");
assert.match(appTsx, /listen\("main-close-requested"/, "App must listen to main-close-requested");
assert.match(appTsx, /<CloseWindowModal/, "App must render CloseWindowModal");
assert.match(appTsx, /await backend\.setCloseBehavior\(action\)/, "App must await persisting closeBehavior before quitting");
assert.match(appTsx, /Chạy nền & Đóng cửa sổ/, "Settings must expose close behavior selector");

// 5. Right-panel tab clipping fix & modal stacking
assert.match(stylesCss, /\.right-glass-tabs\s*\{[\s\S]*?flex:\s*1;[\s\S]*?min-width:\s*0;/, "right-glass-tabs must shrink flexibly");
assert.match(stylesCss, /\.close-modal-backdrop\s*\{[\s\S]*?z-index:\s*10200;/, "Close modal backdrop z-index must sit above YouTube overlays (10051)");
assert.match(stylesCss, /\.close-modal-card\s*\{/, "Close modal styles must be defined");

console.log("PASS test-vod-live-close-dialog.mjs (all assertions passed)");
