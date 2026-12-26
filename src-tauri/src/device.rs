use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    model::{AppError, Result},
    store::Store,
};

pub const WIDGET_SPECS: [(&str, &str, &str, f64, f64); 7] = [
    ("player", "widget", "DMusic · Trình phát", 436.0, 242.0),
    ("compact", "widget-compact", "DMusic · Thanh gọn", 412.0, 92.0),
    ("vinyl", "widget-vinyl", "DMusic · Đĩa nhạc", 224.0, 256.0),
    ("queue", "widget-queue", "DMusic · Hàng đợi", 336.0, 326.0),
    ("sound", "widget-sound", "DMusic · Âm thanh & Hẹn giờ", 352.0, 206.0),
    ("lyrics", "widget-lyrics", "DMusic · Lời bài hát", 436.0, 148.0),
    ("mix", "widget-mix", "DMusic · Mix & Playlist", 326.0, 224.0),
];

pub fn widget_spec(kind: &str) -> Option<(&'static str, &'static str, f64, f64)> {
    WIDGET_SPECS
        .iter()
        .find(|(k, ..)| *k == kind)
        .map(|(_, label, title, w, h)| (*label, *title, *w, *h))
}

pub fn kind_from_label(label: &str) -> Option<&'static str> {
    WIDGET_SPECS
        .iter()
        .find(|(_, l, ..)| *l == label)
        .map(|(k, ..)| *k)
}

#[cfg(target_os = "windows")]
static WIDGET_HWND_DESKTOP_MODE: OnceLock<Mutex<HashMap<isize, bool>>> = OnceLock::new();

#[cfg(target_os = "windows")]
fn hwnd_modes() -> &'static Mutex<HashMap<isize, bool>> {
    WIDGET_HWND_DESKTOP_MODE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyDesktopWidgetPref {
    #[serde(default)]
    pinned: bool,
    #[serde(default = "default_true")]
    desktop_mode: bool,
    #[serde(default)]
    x: Option<i32>,
    #[serde(default)]
    y: Option<i32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SingleWidgetPref {
    #[serde(default)]
    pinned: bool,
    #[serde(default = "default_true")]
    desktop_mode: bool,
    #[serde(default)]
    locked: bool,
    #[serde(default)]
    x: Option<i32>,
    #[serde(default)]
    y: Option<i32>,
}

impl Default for SingleWidgetPref {
    fn default() -> Self {
        Self {
            pinned: false,
            desktop_mode: true,
            locked: false,
            x: None,
            y: None,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopWidgetsStore {
    #[serde(default)]
    items: HashMap<String, SingleWidgetPref>,
}

fn default_true() -> bool {
    true
}

fn load_widgets_store(app: &AppHandle) -> DesktopWidgetsStore {
    if let Some(store) = app.try_state::<Store>() {
        if let Some(v) = store.setting("desktop_widgets_v2").ok().flatten() {
            if let Ok(parsed) = serde_json::from_value::<DesktopWidgetsStore>(v) {
                return parsed;
            }
        }
        // Migrate legacy single-widget prefs into "player" once.
        if let Some(v) = store.setting("desktop_widget_prefs").ok().flatten() {
            if let Ok(legacy) = serde_json::from_value::<LegacyDesktopWidgetPref>(v) {
                let mut migrated = DesktopWidgetsStore::default();
                migrated.items.insert(
                    "player".into(),
                    SingleWidgetPref {
                        pinned: legacy.pinned,
                        desktop_mode: legacy.desktop_mode,
                        locked: false,
                        x: legacy.x,
                        y: legacy.y,
                    },
                );
                save_widgets_store(app, &migrated);
                return migrated;
            }
        }
    }
    DesktopWidgetsStore::default()
}

fn save_widgets_store(app: &AppHandle, prefs: &DesktopWidgetsStore) {
    if let Some(store) = app.try_state::<Store>() {
        if let Ok(val) = serde_json::to_value(prefs) {
            let _ = store.set_setting("desktop_widgets_v2", &val);
        }
    }
}

fn widget_status_payload(app: &AppHandle) -> serde_json::Value {
    let store = load_widgets_store(app);
    let mut pinned = Vec::new();
    let mut locked = serde_json::Map::new();
    let mut desktop_mode = serde_json::Map::new();
    for (kind, label, ..) in WIDGET_SPECS {
        let is_open = app.get_webview_window(label).is_some();
        if is_open {
            pinned.push(kind.to_owned());
        }
        if let Some(pref) = store.items.get(kind) {
            locked.insert(kind.to_owned(), serde_json::Value::Bool(pref.locked));
            desktop_mode.insert(kind.to_owned(), serde_json::Value::Bool(pref.desktop_mode));
        }
    }
    serde_json::json!({
        "pinned": pinned,
        "locked": locked,
        "desktopMode": desktop_mode,
    })
}

fn broadcast_widget_status(app: &AppHandle) {
    let payload = widget_status_payload(app);
    let any_open = payload
        .get("pinned")
        .and_then(|v| v.as_array())
        .is_some_and(|a| !a.is_empty());
    let _ = app.emit_to("main", "widgets-pinned-changed", payload);
    let _ = app.emit_to("main", "widget-pinned-changed", any_open);
}

#[cfg(target_os = "android")]
pub struct Device(pub tauri::plugin::PluginHandle<tauri::Wry>);

pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("device")
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            app.manage(Device(
                _api.register_android_plugin("vn.dmusic.app", "DevicePlugin")?,
            ));
            let _ = app;
            Ok(())
        })
        .build()
}

#[cfg(target_os = "android")]
pub async fn call(
    app: &AppHandle,
    command: &str,
    payload: serde_json::Value,
) -> Result<serde_json::Value> {
    app.state::<Device>()
        .0
        .run_mobile_plugin_async(command, payload)
        .await
        .map_err(|e| {
            let error = e.to_string();
            if error.contains("auth_denied") {
                AppError::AuthDenied
            } else if error.contains("auth_required") {
                AppError::AuthRequired
            } else {
                AppError::MediaUnavailable
            }
        })
}

#[tauri::command]
pub async fn system_insets(app: AppHandle) -> Result<serde_json::Value> {
    #[cfg(target_os = "android")]
    {
        return call(&app, "systemInsets", serde_json::json!({})).await;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(serde_json::json!({ "top": 0.0, "bottom": 0.0 }))
    }
}

#[tauri::command]
pub async fn set_video_fullscreen(
    app: AppHandle,
    enabled: bool,
    manual: Option<bool>,
) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        call(
            &app,
            "setVideoFullscreen",
            serde_json::json!({ "enabled": enabled, "manual": manual.unwrap_or(true) }),
        )
        .await?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, enabled, manual);
        Ok(())
    }
}

#[tauri::command]
pub async fn set_keep_screen_on(app: AppHandle, enabled: bool) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        call(
            &app,
            "setKeepScreenOn",
            serde_json::json!({ "enabled": enabled }),
        )
        .await?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, enabled);
        Ok(())
    }
}

#[tauri::command]
pub async fn set_pip_state(
    app: AppHandle,
    active: bool,
    playing: bool,
    aspect_width: u32,
    aspect_height: u32,
    video_id: Option<String>,
) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        call(
            &app,
            "setPipState",
            serde_json::json!({
                "active": active,
                "playing": playing,
                "aspectWidth": aspect_width,
                "aspectHeight": aspect_height,
                "videoId": video_id.unwrap_or_default(),
            }),
        )
        .await?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, active, playing, aspect_width, aspect_height, video_id);
        Ok(())
    }
}

#[tauri::command]
pub async fn enter_pip(app: AppHandle) -> Result<bool> {
    #[cfg(target_os = "android")]
    {
        let value = call(&app, "enterPip", serde_json::json!({})).await?;
        Ok(value
            .get("entered")
            .and_then(|v| v.as_bool())
            .unwrap_or(false))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(false)
    }
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeVideoSurfacePayload {
    pub visible: bool,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub width: f64,
    #[serde(default)]
    pub height: f64,
    #[serde(default)]
    pub stage_x: f64,
    #[serde(default)]
    pub stage_y: f64,
    #[serde(default)]
    pub stage_width: f64,
    #[serde(default)]
    pub stage_height: f64,
    #[serde(default)]
    pub viewport_width: f64,
    #[serde(default)]
    pub viewport_height: f64,
    #[serde(default)]
    pub corner_radius: f64,
    #[serde(default = "default_surface_zoom")]
    pub zoom_scale: f64,
    #[serde(default)]
    pub fill_zoom: bool,
    #[serde(default)]
    pub mini_mode: bool,
    #[serde(default)]
    pub mini_corner: String,
    #[serde(default)]
    pub safe_top_dp: f64,
    #[serde(default)]
    pub safe_bottom_dp: f64,
}

fn default_surface_zoom() -> f64 {
    1.0
}

#[tauri::command]
pub async fn set_video_surface(app: AppHandle, surface: NativeVideoSurfacePayload) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        call(
            &app,
            "setVideoSurface",
            serde_json::to_value(surface).unwrap_or_default(),
        )
        .await?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, surface);
        Ok(())
    }
}

#[tauri::command]
pub fn widget_pinned(app: AppHandle) -> bool {
    #[cfg(desktop)]
    {
        WIDGET_SPECS
            .iter()
            .any(|(_, label, ..)| app.get_webview_window(label).is_some())
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        false
    }
}

#[tauri::command]
pub fn get_pinned_widgets(app: AppHandle) -> serde_json::Value {
    #[cfg(desktop)]
    {
        widget_status_payload(&app)
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        serde_json::json!({ "pinned": [], "locked": {}, "desktopMode": {} })
    }
}

#[cfg(target_os = "windows")]
fn apply_widget_zorder(window: &tauri::WebviewWindow, desktop_mode: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_BOTTOM, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };
    let Ok(handle) = window.hwnd() else { return };
    if let Ok(mut modes) = hwnd_modes().lock() {
        modes.insert(handle.0 as isize, desktop_mode);
    }
    unsafe {
        let after = if desktop_mode {
            HWND_BOTTOM
        } else {
            HWND_TOPMOST
        };
        SetWindowPos(
            handle.0,
            after,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

#[cfg(desktop)]
fn resolve_widget_position(
    app: &AppHandle,
    kind: &str,
    saved_x: Option<i32>,
    saved_y: Option<i32>,
    width: i32,
    height: i32,
) -> Option<(i32, i32)> {
    let monitors = app.available_monitors().ok()?;
    if let (Some(x), Some(y)) = (saved_x, saved_y) {
        let inside = monitors.iter().any(|m| {
            let p = m.position();
            let s = m.size();
            x >= p.x - 40
                && y >= p.y - 20
                && x < p.x + s.width as i32 - 60
                && y < p.y + s.height as i32 - 40
        });
        if inside {
            return Some((x, y));
        }
    }
    let primary = app
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| monitors.into_iter().next())?;
    let wa = primary.work_area();
    let idx = WIDGET_SPECS
        .iter()
        .position(|(k, ..)| *k == kind)
        .unwrap_or(0) as i32;
    let offset_x = (idx % 3) * 32;
    let offset_y = (idx % 3) * 36;
    let x = wa.position.x + wa.size.width as i32 - width - 24 - offset_x;
    let y = wa.position.y + wa.size.height as i32 - height - 24 - offset_y;
    Some((x.max(wa.position.x), y.max(wa.position.y)))
}

#[cfg(desktop)]
fn spawn_or_show_widget(
    app: &AppHandle,
    kind: &str,
    override_pos: Option<(i32, i32)>,
) -> Result<bool> {
    let Some((label, title, w_logical, h_logical)) = widget_spec(kind) else {
        return Err(AppError::InvalidInput);
    };
    let mut store = load_widgets_store(app);
    let mut pref = store.items.get(kind).cloned().unwrap_or_default();
    if let Some((ox, oy)) = override_pos {
        pref.x = Some(ox);
        pref.y = Some(oy);
    }

    if let Some(window) = app.get_webview_window(label) {
        if let Some((ox, oy)) = override_pos {
            let _ = window.set_position(tauri::PhysicalPosition::new(ox, oy));
        }
        window.show().map_err(|_| AppError::MediaUnavailable)?;
        let _ = window.set_always_on_top(!pref.desktop_mode);
        let _ = window.set_ignore_cursor_events(pref.locked);
        #[cfg(target_os = "windows")]
        apply_widget_zorder(&window, pref.desktop_mode);
    } else {
        let builder = tauri::WebviewWindowBuilder::new(
            app,
            label,
            tauri::WebviewUrl::App(format!("index.html?widget={kind}").into()),
        )
        .title(title)
        .inner_size(w_logical, h_logical)
        .decorations(false)
        .always_on_top(!pref.desktop_mode)
        .skip_taskbar(true)
        .resizable(false)
        .transparent(true)
        .shadow(false)
        .focused(false)
        .theme(Some(tauri::Theme::Dark))
        .background_color(tauri::window::Color(0, 0, 0, 0));
        // WebView2 windows sharing a profile must use identical environment options.
        #[cfg(target_os = "windows")]
        let builder = builder.additional_browser_args("--disable-background-timer-throttling");
        #[cfg(all(debug_assertions, target_os = "windows"))]
        let builder = if let Some(dir) = std::env::var_os("DMUSIC_TEST_DATA_DIR") {
            builder.data_directory(std::path::PathBuf::from(dir).join("webview"))
        } else {
            builder
        };
        let widget = builder.build().map_err(|e| {
            eprintln!("Could not create widget window ({kind}): {e}");
            AppError::MediaUnavailable
        })?;
        let scale = widget.scale_factor().unwrap_or(1.0);
        if let Some((x, y)) = resolve_widget_position(
            app,
            kind,
            pref.x,
            pref.y,
            (w_logical * scale).round() as i32,
            (h_logical * scale).round() as i32,
        ) {
            let _ = widget.set_position(tauri::PhysicalPosition::new(x, y));
        }
        let _ = widget.set_ignore_cursor_events(pref.locked);
        #[cfg(target_os = "windows")]
        {
            let styled = widget.clone();
            let dm = pref.desktop_mode;
            widget
                .run_on_main_thread(move || {
                    if let Ok(handle) = styled.hwnd() {
                        // Subclass installation must run on the window's UI thread.
                        unsafe {
                            windows_sys::Win32::UI::Shell::SetWindowSubclass(
                                handle.0,
                                Some(widget_frame_proc),
                                1,
                                0,
                            );
                        }
                    }
                    shape_widget(&styled);
                    apply_widget_zorder(&styled, dm);
                })
                .map_err(|_| AppError::MediaUnavailable)?;
        }
        let event_win = widget.clone();
        let event_app = app.clone();
        let kind_owned = kind.to_owned();
        widget.on_window_event(move |event| match event {
            #[cfg(target_os = "windows")]
            tauri::WindowEvent::Resized(_)
            | tauri::WindowEvent::ScaleFactorChanged { .. }
            | tauri::WindowEvent::ThemeChanged(_) => {
                shape_widget(&event_win);
            }
            #[cfg(target_os = "windows")]
            tauri::WindowEvent::Focused(_) => {
                shape_widget(&event_win);
                let dm = load_widgets_store(&event_app)
                    .items
                    .get(&kind_owned)
                    .map(|p| p.desktop_mode)
                    .unwrap_or(true);
                apply_widget_zorder(&event_win, dm);
            }
            tauri::WindowEvent::Moved(pos) => {
                let mut s = load_widgets_store(&event_app);
                let entry = s.items.entry(kind_owned.clone()).or_default();
                entry.x = Some(pos.x);
                entry.y = Some(pos.y);
                save_widgets_store(&event_app, &s);
            }
            tauri::WindowEvent::Destroyed => {
                let mut s = load_widgets_store(&event_app);
                if let Some(entry) = s.items.get_mut(&kind_owned) {
                    entry.pinned = false;
                }
                save_widgets_store(&event_app, &s);
                broadcast_widget_status(&event_app);
            }
            _ => {}
        });
    }

    pref.pinned = true;
    store.items.insert(kind.to_owned(), pref);
    save_widgets_store(app, &store);
    emit_state_to_label(app, label);
    broadcast_widget_status(app);
    Ok(true)
}

#[tauri::command]
pub async fn pin_system_widget(app: AppHandle, kind: Option<String>) -> Result<bool> {
    let target_kind = kind.unwrap_or_else(|| "player".into());
    #[cfg(target_os = "android")]
    {
        return Ok(call(
            &app,
            "pinWidget",
            serde_json::json!({ "kind": target_kind }),
        )
        .await?
        .get("supported")
        .and_then(|v| v.as_bool())
        .unwrap_or(false));
    }
    #[cfg(desktop)]
    {
        spawn_or_show_widget(&app, &target_kind, None)
    }
    #[cfg(not(any(desktop, target_os = "android")))]
    {
        let _ = (app, target_kind);
        Ok(false)
    }
}

#[tauri::command]
pub fn unpin_system_widget(app: AppHandle, kind: String) -> Result<()> {
    let Some((label, ..)) = widget_spec(&kind) else {
        return Err(AppError::InvalidInput);
    };
    #[cfg(desktop)]
    {
        let mut store = load_widgets_store(&app);
        if let Some(entry) = store.items.get_mut(&kind) {
            entry.pinned = false;
        }
        save_widgets_store(&app, &store);
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.close();
        }
        broadcast_widget_status(&app);
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, label);
    }
    Ok(())
}

#[tauri::command]
pub fn set_widget_locked(app: AppHandle, kind: Option<String>, locked: bool) -> Result<()> {
    #[cfg(desktop)]
    {
        let mut store = load_widgets_store(&app);
        let targets: Vec<(&str, &str)> = if let Some(ref k) = kind {
            let Some((label, ..)) = widget_spec(k) else {
                return Err(AppError::InvalidInput);
            };
            vec![(k.as_str(), label)]
        } else {
            WIDGET_SPECS
                .iter()
                .map(|(k, label, ..)| (*k, *label))
                .collect()
        };
        for (k, label) in targets {
            if kind.is_some() || store.items.contains_key(k) {
                let entry = store.items.entry(k.to_owned()).or_default();
                entry.locked = locked;
            }
            if let Some(win) = app.get_webview_window(label) {
                let _ = win.set_ignore_cursor_events(locked);
            }
        }
        save_widgets_store(&app, &store);
        for (_, label, ..) in WIDGET_SPECS {
            if app.get_webview_window(label).is_some() {
                emit_state_to_label(&app, label);
            }
        }
        broadcast_widget_status(&app);
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, kind, locked);
    }
    Ok(())
}

#[tauri::command]
pub fn apply_widget_pack(app: AppHandle, pack: String) -> Result<Vec<String>> {
    #[cfg(desktop)]
    {
        if !matches!(pack.as_str(), "chill" | "minimal" | "full" | "clear") {
            return Err(AppError::InvalidInput);
        }
        if pack == "clear" {
            let mut store = load_widgets_store(&app);
            for (kind, label, ..) in WIDGET_SPECS {
                if let Some(entry) = store.items.get_mut(kind) {
                    entry.pinned = false;
                }
                if let Some(win) = app.get_webview_window(label) {
                    let _ = win.close();
                }
            }
            save_widgets_store(&app, &store);
            broadcast_widget_status(&app);
            return Ok(Vec::new());
        }

        let Some(primary) = app
            .primary_monitor()
            .ok()
            .flatten()
            .or_else(|| app.available_monitors().ok()?.into_iter().next())
        else {
            return Err(AppError::MediaUnavailable);
        };
        let scale = primary.scale_factor();
        let wa = primary.work_area();
        let right = wa.position.x + wa.size.width as i32;
        let bottom = wa.position.y + wa.size.height as i32;
        let margin = (22.0 * scale).round() as i32;
        let gap = (14.0 * scale).round() as i32;

        let px = |logical: f64| (logical * scale).round() as i32;

        let layout: Vec<(&str, i32, i32)> = match pack.as_str() {
            "chill" => {
                // Player bottom-right; Lyrics above Player; Vinyl to the left of Player.
                let (_, _, pw, ph) = widget_spec("player").unwrap();
                let (_, _, _lw, lh) = widget_spec("lyrics").unwrap();
                let (_, _, vw, vh) = widget_spec("vinyl").unwrap();
                let player_x = right - margin - px(pw);
                let player_y = bottom - margin - px(ph);
                let lyrics_x = player_x;
                let lyrics_y = player_y - gap - px(lh);
                let vinyl_x = player_x - gap - px(vw);
                let vinyl_y = bottom - margin - px(vh);
                vec![
                    ("vinyl", vinyl_x.max(wa.position.x), vinyl_y.max(wa.position.y)),
                    ("player", player_x.max(wa.position.x), player_y.max(wa.position.y)),
                    ("lyrics", lyrics_x.max(wa.position.x), lyrics_y.max(wa.position.y)),
                ]
            }
            "minimal" => {
                let (_, _, cw, ch) = widget_spec("compact").unwrap();
                let (_, _, lw, lh) = widget_spec("lyrics").unwrap();
                let cx = right - margin - px(cw);
                let cy = bottom - margin - px(ch);
                let lx = right - margin - px(lw);
                let ly = cy - gap - px(lh);
                vec![
                    ("compact", cx.max(wa.position.x), cy.max(wa.position.y)),
                    ("lyrics", lx.max(wa.position.x), ly.max(wa.position.y)),
                ]
            }
            "full" => {
                let (_, _, pw, ph) = widget_spec("player").unwrap();
                let (_, _, sw, sh) = widget_spec("sound").unwrap();
                let (_, _, qw, qh) = widget_spec("queue").unwrap();
                let player_x = right - margin - px(pw);
                let player_y = bottom - margin - px(ph);
                let queue_x = right - margin - px(qw);
                let queue_y = player_y - gap - px(qh);
                let sound_x = player_x - gap - px(sw);
                let sound_y = bottom - margin - px(sh);
                vec![
                    ("player", player_x.max(wa.position.x), player_y.max(wa.position.y)),
                    ("queue", queue_x.max(wa.position.x), queue_y.max(wa.position.y)),
                    ("sound", sound_x.max(wa.position.x), sound_y.max(wa.position.y)),
                ]
            }
            _ => Vec::new(),
        };

        // Close only widgets not in the target pack so kept windows are repositioned in place
        // instead of racing async close/destroy against spawn_or_show_widget.
        let mut store = load_widgets_store(&app);
        for (kind, label, ..) in WIDGET_SPECS {
            if layout.iter().any(|(target, ..)| *target == kind) {
                continue;
            }
            if let Some(entry) = store.items.get_mut(kind) {
                entry.pinned = false;
            }
            if let Some(win) = app.get_webview_window(label) {
                let _ = win.close();
            }
        }
        save_widgets_store(&app, &store);

        let mut active = Vec::new();
        for (kind, x, y) in layout {
            if spawn_or_show_widget(&app, kind, Some((x, y)))? {
                active.push(kind.to_owned());
            }
        }
        Ok(active)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, pack);
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn sync_android_widget_config(
    app: AppHandle,
    config: serde_json::Value,
) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        let _ = call(&app, "syncWidgetConfig", config).await?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, config);
    }
    Ok(())
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn widget_frame_proc(
    hwnd: windows_sys::Win32::Foundation::HWND,
    message: u32,
    wparam: usize,
    lparam: isize,
    id: usize,
    _data: usize,
) -> isize {
    use windows_sys::Win32::UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass},
        WindowsAndMessaging::{
            HWND_BOTTOM, PRF_NONCLIENT, SWP_NOZORDER, WINDOWPOS, WM_NCACTIVATE, WM_NCDESTROY,
            WM_NCPAINT, WM_PRINT, WM_WINDOWPOSCHANGING,
        },
    };
    // Keep frameless translucent widget pinned behind app windows when desktop mode is active.
    unsafe {
        match message {
            WM_NCPAINT => 0,
            WM_NCACTIVATE => 1,
            WM_WINDOWPOSCHANGING => {
                let desktop_mode = hwnd_modes()
                    .lock()
                    .ok()
                    .and_then(|m| m.get(&(hwnd as isize)).copied())
                    .unwrap_or(true);
                if desktop_mode && lparam != 0 {
                    let wp = lparam as *mut WINDOWPOS;
                    if ((*wp).flags & SWP_NOZORDER) == 0 {
                        (*wp).hwndInsertAfter = HWND_BOTTOM;
                    }
                }
                DefSubclassProc(hwnd, message, wparam, lparam)
            }
            WM_PRINT => DefSubclassProc(hwnd, message, wparam, lparam & !(PRF_NONCLIENT as isize)),
            WM_NCDESTROY => {
                if let Ok(mut modes) = hwnd_modes().lock() {
                    modes.remove(&(hwnd as isize));
                }
                RemoveWindowSubclass(hwnd, Some(widget_frame_proc), id);
                DefSubclassProc(hwnd, message, wparam, lparam)
            }
            _ => DefSubclassProc(hwnd, message, wparam, lparam),
        }
    }
}

#[cfg(target_os = "windows")]
fn shape_widget(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_STYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_BORDER, WS_CAPTION, WS_SYSMENU,
        WS_THICKFRAME,
    };
    let Ok(handle) = window.hwnd() else {
        return;
    };
    unsafe {
        let style = GetWindowLongPtrW(handle.0, GWL_STYLE);
        let frameless = style & !((WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_BORDER) as isize);
        if style != frameless {
            SetWindowLongPtrW(handle.0, GWL_STYLE, frameless);
            SetWindowPos(
                handle.0,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
        // Disable DWM non-client frame, rounding, and border so WebView2's alpha corners stay completely clean.
        let ncrp_disabled: u32 = 1; // DWMNCRP_DISABLED
        let corner_do_not_round: u32 = 1; // DWMWCP_DONOTROUND
        let color_none: u32 = 0xFFFFFFFE; // DWMWA_COLOR_NONE
        let sz = std::mem::size_of::<u32>() as u32;
        let _ = DwmSetWindowAttribute(
            handle.0,
            2, // DWMWA_NCRENDERING_POLICY
            &ncrp_disabled as *const u32 as *const core::ffi::c_void,
            sz,
        );
        let _ = DwmSetWindowAttribute(
            handle.0,
            33, // DWMWA_WINDOW_CORNER_PREFERENCE
            &corner_do_not_round as *const u32 as *const core::ffi::c_void,
            sz,
        );
        let _ = DwmSetWindowAttribute(
            handle.0,
            34, // DWMWA_BORDER_COLOR
            &color_none as *const u32 as *const core::ffi::c_void,
            sz,
        );
    }
}

#[tauri::command]
pub async fn open_youtube_player(
    app: AppHandle,
    id: String,
    title: String,
    artist: String,
) -> Result<()> {
    if id.len() != 11
        || !crate::model::valid_id(&id, 11)
        || title.len() > 1000
        || artist.len() > 1000
    {
        return Err(AppError::InvalidInput);
    }
    #[cfg(target_os = "android")]
    {
        call(
            &app,
            "openYouTube",
            serde_json::json!({"id": id, "title": title, "artist": artist}),
        )
        .await?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, title, artist);
        Err(AppError::MediaUnavailable)
    }
}

#[cfg(desktop)]
pub fn setup_desktop(app: &AppHandle) -> tauri::Result<()> {
    use tauri::{
        menu::{Menu, MenuItem},
        tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    };
    let open = MenuItem::with_id(app, "open", "Mở DMusic", true, None::<&str>)?;
    let widget = MenuItem::with_id(app, "widget", "Ghim widget ra Desktop", true, None::<&str>)?;
    let unlock = MenuItem::with_id(
        app,
        "unlock_widgets",
        "Mở khóa tất cả Widget",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Thoát DMusic", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &widget, &unlock, &quit])?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("DMusic • Nhạc vẫn phát khi đóng cửa sổ")
        .menu(&menu)
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => {
                if let Some(w) = tray.app_handle().get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            _ => {}
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
            }
            "widget" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = pin_system_widget(app, Some("player".into())).await;
                });
            }
            "unlock_widgets" => {
                let _ = set_widget_locked(app.clone(), None, false);
            }
            "quit" => app.exit(0),
            _ => (),
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    let store = load_widgets_store(app);
    let to_restore: Vec<String> = WIDGET_SPECS
        .iter()
        .filter(|(kind, ..)| store.items.get(*kind).is_some_and(|p| p.pinned))
        .map(|(kind, ..)| (*kind).to_owned())
        .collect();
    if !to_restore.is_empty() {
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(450)).await;
            for kind in to_restore {
                let _ = spawn_or_show_widget(&app_handle, &kind, None);
            }
        });
    }
    Ok(())
}

#[derive(Default)]
pub struct WidgetState(pub std::sync::Mutex<serde_json::Value>);

fn merged_state_for_label(app: &AppHandle, label: &str) -> serde_json::Value {
    let kind = kind_from_label(label).unwrap_or("player");
    let store = load_widgets_store(app);
    let pref = store.items.get(kind).cloned().unwrap_or_default();
    let mut value = app
        .state::<WidgetState>()
        .0
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| serde_json::json!({}));
    if !value.is_object() {
        value = serde_json::json!({});
    }
    if let Some(obj) = value.as_object_mut() {
        obj.insert("desktopMode".into(), pref.desktop_mode.into());
        obj.insert("locked".into(), pref.locked.into());
    }
    value
}

fn emit_state_to_label(app: &AppHandle, label: &str) {
    let payload = merged_state_for_label(app, label);
    let _ = app.emit_to(label, "player-state", payload);
}

#[tauri::command]
pub fn publish_widget_state(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: serde_json::Value,
) -> Result<()> {
    if window.label() != "main" || state.to_string().len() > 65536 {
        return Err(AppError::InvalidInput);
    }
    *app.state::<WidgetState>()
        .0
        .lock()
        .map_err(|_| AppError::Storage)? = state;
    for (_, label, ..) in WIDGET_SPECS {
        if app.get_webview_window(label).is_some() {
            emit_state_to_label(&app, label);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn widget_state(app: AppHandle, window: tauri::WebviewWindow) -> Result<serde_json::Value> {
    if window.label() != "main" && kind_from_label(window.label()).is_none() {
        return Err(AppError::InvalidInput);
    }
    Ok(merged_state_for_label(&app, window.label()))
}

#[tauri::command]
pub fn widget_action(
    app: AppHandle,
    window: tauri::WebviewWindow,
    action: String,
) -> Result<()> {
    let Some(kind) = kind_from_label(window.label()) else {
        return Err(AppError::InvalidInput);
    };
    match action.as_str() {
        "toggle" | "previous" | "next" | "favorite" | "play_mix" | "play_favorites" => app
            .emit_to("main", "player-action", action)
            .map_err(|_| AppError::MediaUnavailable),
        "open_lyrics" => {
            #[cfg(desktop)]
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            app.emit_to("main", "player-action", "open_lyrics")
                .map_err(|_| AppError::MediaUnavailable)
        }
        "drag" => {
            #[cfg(desktop)]
            {
                window
                    .start_dragging()
                    .map_err(|_| AppError::MediaUnavailable)
            }
            #[cfg(not(desktop))]
            {
                Err(AppError::MediaUnavailable)
            }
        }
        "toggle_pin" => {
            let mut store = load_widgets_store(&app);
            let entry = store.items.entry(kind.to_owned()).or_default();
            entry.desktop_mode = !entry.desktop_mode;
            let next_desktop_mode = entry.desktop_mode;
            save_widgets_store(&app, &store);
            #[cfg(desktop)]
            {
                let _ = window.set_always_on_top(!next_desktop_mode);
            }
            #[cfg(target_os = "windows")]
            apply_widget_zorder(&window, next_desktop_mode);
            emit_state_to_label(&app, window.label());
            broadcast_widget_status(&app);
            Ok(())
        }
        "toggle_lock" => {
            let mut store = load_widgets_store(&app);
            let entry = store.items.entry(kind.to_owned()).or_default();
            entry.locked = !entry.locked;
            let next_locked = entry.locked;
            save_widgets_store(&app, &store);
            #[cfg(desktop)]
            {
                let _ = window.set_ignore_cursor_events(next_locked);
            }
            emit_state_to_label(&app, window.label());
            broadcast_widget_status(&app);
            Ok(())
        }
        "close" => {
            let mut store = load_widgets_store(&app);
            if let Some(entry) = store.items.get_mut(kind) {
                entry.pinned = false;
            }
            save_widgets_store(&app, &store);
            let res = window.close().map_err(|_| AppError::MediaUnavailable);
            broadcast_widget_status(&app);
            res
        }
        "open" => {
            #[cfg(desktop)]
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            Ok(())
        }
        _ => Err(AppError::InvalidInput),
    }
}

#[tauri::command]
pub fn widget_seek(app: AppHandle, window: tauri::WebviewWindow, position: f64) -> Result<()> {
    if kind_from_label(window.label()).is_none()
        || !position.is_finite()
        || position < 0.0
        || position > 86_400.0
    {
        return Err(AppError::InvalidInput);
    }
    app.emit_to("main", "player-seek", position)
        .map_err(|_| AppError::MediaUnavailable)
}

#[tauri::command]
pub fn widget_play_track(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> Result<()> {
    if kind_from_label(window.label()).is_none() || id.is_empty() || id.len() > 256 {
        return Err(AppError::InvalidInput);
    }
    app.emit_to("main", "player-play-track", id)
        .map_err(|_| AppError::MediaUnavailable)
}

#[tauri::command]
pub fn widget_remove_track(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    index: usize,
) -> Result<()> {
    if kind_from_label(window.label()).is_none() || id.is_empty() || id.len() > 256 {
        return Err(AppError::InvalidInput);
    }
    app.emit_to(
        "main",
        "player-remove-track",
        serde_json::json!({ "id": id, "index": index }),
    )
    .map_err(|_| AppError::MediaUnavailable)
}

#[tauri::command]
pub fn widget_set_eq(app: AppHandle, window: tauri::WebviewWindow, preset: String) -> Result<()> {
    if kind_from_label(window.label()).is_none()
        || !matches!(preset.as_str(), "original" | "bass" | "vocal" | "night")
    {
        return Err(AppError::InvalidInput);
    }
    app.emit_to("main", "player-set-eq", preset)
        .map_err(|_| AppError::MediaUnavailable)
}

#[tauri::command]
pub fn widget_set_sleep(
    app: AppHandle,
    window: tauri::WebviewWindow,
    minutes: Option<u32>,
) -> Result<()> {
    if kind_from_label(window.label()).is_none()
        || minutes.is_some_and(|m| !matches!(m, 15 | 30 | 60))
    {
        return Err(AppError::InvalidInput);
    }
    app.emit_to("main", "player-set-sleep", minutes)
        .map_err(|_| AppError::MediaUnavailable)
}

#[tauri::command]
pub fn widget_play_playlist(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> Result<()> {
    if kind_from_label(window.label()).is_none() || id.is_empty() || id.len() > 128 {
        return Err(AppError::InvalidInput);
    }
    app.emit_to("main", "player-play-playlist", id)
        .map_err(|_| AppError::MediaUnavailable)
}

#[tauri::command]
pub async fn native_player(
    app: AppHandle,
    action: String,
    payload: Option<serde_json::Value>,
) -> Result<serde_json::Value> {
    if ![
        "state",
        "play",
        "pause",
        "seek",
        "next",
        "previous",
        "volume",
        "options",
        "sleep",
        "equalizer",
        "video_control",
    ]
    .contains(&action.as_str())
    {
        return Err(AppError::InvalidInput);
    }
    #[cfg(target_os = "android")]
    {
        call(
            &app,
            "player",
            serde_json::json!({"action": action, "payload": payload.unwrap_or_default()}),
        )
        .await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, payload);
        Err(AppError::MediaUnavailable)
    }
}

#[tauri::command]
pub async fn start_native_video(
    app: AppHandle,
    track: crate::model::Track,
    url: String,
    kind: String,
    live: bool,
    show: Option<bool>,
    sleep_epoch: u64,
    start_position_sec: Option<f64>,
) -> Result<serde_json::Value> {
    #[cfg(target_os = "android")]
    {
        let vid = crate::model::video_id(&track.id).ok_or(AppError::InvalidInput)?;
        if !app.state::<crate::stream::StreamProxy>().owns_video_url(vid, &kind, &url)
            || track.title.len() > 512 || track.artist.len() > 512
            || (!track.image.is_empty() && !crate::model::safe_artwork(&track.image))
        {
            return Err(AppError::InvalidInput);
        }
        let start_pos = start_position_sec
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(0.0);
        app.state::<crate::store::Store>().upsert_tracks(std::slice::from_ref(&track))?;
        call(&app, "startVideo", serde_json::json!({
            "id": track.id, "title": track.title, "artist": track.artist,
            "image": track.image, "url": url, "kind": kind, "live": live,
            "show": show.unwrap_or(true), "sleepEpoch": sleep_epoch,
            "startPositionSec": start_pos,
        })).await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, track, url, kind, live, show, sleep_epoch, start_position_sec);
        Err(AppError::MediaUnavailable)
    }
}

#[cfg(any(target_os = "android", test))]
fn window_native_queue(tracks: &[crate::model::Track], target_id: &str, max_len: usize) -> Vec<crate::model::Track> {
    if tracks.len() <= max_len {
        return tracks.to_vec();
    }
    let idx = tracks.iter().position(|t| t.id == target_id).unwrap_or(0);
    let half = max_len / 2;
    let start = if idx + half >= tracks.len() {
        tracks.len().saturating_sub(max_len)
    } else {
        idx.saturating_sub(half)
    };
    let end = (start + max_len).min(tracks.len());
    tracks[start..end].to_vec()
}

#[tauri::command]
pub async fn start_native_playback(
    app: AppHandle,
    tracks: Vec<crate::model::Track>,
    id: String,
    update: Option<bool>,
    sleep_epoch: Option<u64>,
    volume: Option<f64>,
) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        use crate::{
            audius::Audius,
            model::{audius_id, soundcloud_id, video_id},
            store::Store,
            stream::StreamProxy,
        };
        if tracks.is_empty() {
            return Err(AppError::InvalidInput);
        }
        let windowed = window_native_queue(&tracks, &id, 500);
        let store = app.state::<Store>();
        let proxy = app.state::<StreamProxy>();
        let audius = app.state::<Audius>();
        let mut items = Vec::new();
        for track in windowed {
            let url = if let Some(vid) = video_id(&track.id) {
                proxy.lazy_audio_url(vid)
            } else if let Some(sc_id) = soundcloud_id(&track.id) {
                proxy.lazy_soundcloud_url(sc_id)
            } else if track.id.starts_with("local:") {
                url::Url::from_file_path(store.local_file(&track.id)?)
                    .map_err(|_| AppError::MediaUnavailable)?
                    .to_string()
            } else if let Some(aid) = audius_id(&track.id) {
                audius.playback(aid).await?
            } else {
                continue;
            };
            items.push(serde_json::json!({"id": track.id, "url": url, "title": track.title, "artist": track.artist, "image": track.image}));
        }
        if !items.iter().any(|t| t["id"] == id) {
            return Err(AppError::InvalidInput);
        }
        let mut payload = serde_json::json!({
            "items": items,
            "id": id,
            "update": update.unwrap_or(false),
        });
        if let Some(ep) = sleep_epoch {
            payload["sleepEpoch"] = serde_json::json!(ep);
        }
        if let Some(vol) = volume.filter(|v| v.is_finite()) {
            payload["volume"] = serde_json::json!(vol.clamp(0.0, 1.0));
        }
        call(&app, "startPlayback", payload).await?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, tracks, id, update, sleep_epoch, volume);
        Err(AppError::MediaUnavailable)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn p03_window_native_queue_keeps_target_beyond_500() {
        let tracks: Vec<crate::model::Track> = (0..1200)
            .map(|i| crate::model::Track {
                id: format!("ytm:{i:011}"),
                title: format!("T{i}"),
                artist: "A".into(),
                image: String::new(),
                duration: 180,
                album: String::new(),
            })
            .collect();
        let target = "ytm:00000000750";
        let w = window_native_queue(&tracks, target, 500);
        assert_eq!(w.len(), 500);
        assert!(w.iter().any(|t| t.id == target));
        assert_eq!(w.first().unwrap().id, "ytm:00000000500");
        assert_eq!(w.last().unwrap().id, "ytm:00000000999");

        let tail_target = "ytm:00000001199";
        let w_tail = window_native_queue(&tracks, tail_target, 500);
        assert_eq!(w_tail.len(), 500);
        assert!(w_tail.iter().any(|t| t.id == tail_target));
    }
}
