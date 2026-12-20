use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    model::{AppError, Result},
    store::Store,
};

static WIDGET_DESKTOP_MODE: AtomicBool = AtomicBool::new(true);

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopWidgetPrefs {
    #[serde(default)]
    pinned: bool,
    #[serde(default = "default_true")]
    desktop_mode: bool,
    #[serde(default)]
    x: Option<i32>,
    #[serde(default)]
    y: Option<i32>,
}

fn default_true() -> bool {
    true
}

impl Default for DesktopWidgetPrefs {
    fn default() -> Self {
        Self {
            pinned: false,
            desktop_mode: true,
            x: None,
            y: None,
        }
    }
}

fn load_widget_prefs(app: &AppHandle) -> DesktopWidgetPrefs {
    app.try_state::<Store>()
        .and_then(|s| s.setting("desktop_widget_prefs").ok().flatten())
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

fn save_widget_prefs(app: &AppHandle, prefs: &DesktopWidgetPrefs) {
    if let Some(store) = app.try_state::<Store>() {
        if let Ok(val) = serde_json::to_value(prefs) {
            let _ = store.set_setting("desktop_widget_prefs", &val);
        }
    }
}

#[cfg(target_os = "android")]
pub struct Device(pub tauri::plugin::PluginHandle<tauri::Wry>);

pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("device")
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            app.manage(Device(_api.register_android_plugin("vn.dmusic.app", "DevicePlugin")?));
            let _ = app;
            Ok(())
        }).build()
}

#[cfg(target_os = "android")]
pub async fn call(app: &AppHandle, command: &str, payload: serde_json::Value) -> Result<serde_json::Value> {
    app.state::<Device>().0.run_mobile_plugin_async(command, payload).await.map_err(|e| {
        let error = e.to_string();
        if error.contains("auth_denied") { AppError::AuthDenied }
        else if error.contains("auth_required") { AppError::AuthRequired }
        else { AppError::MediaUnavailable }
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
pub async fn set_video_fullscreen(app: AppHandle, enabled: bool) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        call(&app, "setVideoFullscreen", serde_json::json!({ "enabled": enabled })).await?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, enabled);
        Ok(())
    }
}

#[tauri::command]
pub fn widget_pinned(app: AppHandle) -> bool {
    #[cfg(desktop)]
    {
        app.get_webview_window("widget").is_some()
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        false
    }
}

#[cfg(target_os = "windows")]
fn apply_widget_zorder(window: &tauri::WebviewWindow, desktop_mode: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_BOTTOM, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };
    let Ok(handle) = window.hwnd() else { return };
    unsafe {
        let after = if desktop_mode { HWND_BOTTOM } else { HWND_TOPMOST };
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
    let x = wa.position.x + wa.size.width as i32 - width - 24;
    let y = wa.position.y + wa.size.height as i32 - height - 24;
    Some((x.max(wa.position.x), y.max(wa.position.y)))
}

#[tauri::command]
pub async fn pin_system_widget(app: AppHandle) -> Result<bool> {
    #[cfg(target_os = "android")]
    {
        return Ok(call(&app, "pinWidget", serde_json::json!({}))
            .await?
            .get("supported")
            .and_then(|v| v.as_bool())
            .unwrap_or(false));
    }
    #[cfg(desktop)]
    {
        let mut prefs = load_widget_prefs(&app);
        WIDGET_DESKTOP_MODE.store(prefs.desktop_mode, Ordering::Relaxed);
        if let Some(window) = app.get_webview_window("widget") {
            window.show().map_err(|_| AppError::MediaUnavailable)?;
            #[cfg(target_os = "windows")]
            apply_widget_zorder(&window, prefs.desktop_mode);
        } else {
            let w_logical = 436.0;
            let h_logical = 238.0;
            let builder = tauri::WebviewWindowBuilder::new(
                &app,
                "widget",
                tauri::WebviewUrl::App("index.html?widget=1".into()),
            )
            .title("DMusic Widget")
            .inner_size(w_logical, h_logical)
            .decorations(false)
            .always_on_top(!prefs.desktop_mode)
            .skip_taskbar(true)
            .resizable(false)
            .transparent(true)
            .shadow(false)
            .focused(false)
            .theme(Some(tauri::Theme::Dark))
            .background_color(tauri::window::Color(0, 0, 0, 0));
            // WebView2 windows sharing a profile must use identical environment options.
            #[cfg(target_os = "windows")]
            let builder = builder.additional_browser_args("--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows");
            #[cfg(all(debug_assertions, target_os = "windows"))]
            let builder = if let Some(dir) = std::env::var_os("DMUSIC_TEST_DATA_DIR") {
                builder.data_directory(std::path::PathBuf::from(dir).join("webview"))
            } else {
                builder
            };
            let widget = builder.build().map_err(|e| {
                eprintln!("Could not create widget window: {e}");
                AppError::MediaUnavailable
            })?;
            let scale = widget.scale_factor().unwrap_or(1.0);
            if let Some((x, y)) = resolve_widget_position(
                &app,
                prefs.x,
                prefs.y,
                (w_logical * scale).round() as i32,
                (h_logical * scale).round() as i32,
            ) {
                let _ = widget.set_position(tauri::PhysicalPosition::new(x, y));
            }
            #[cfg(target_os = "windows")]
            {
                let styled = widget.clone();
                let dm = prefs.desktop_mode;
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
                    apply_widget_zorder(&event_win, WIDGET_DESKTOP_MODE.load(Ordering::Relaxed));
                }
                tauri::WindowEvent::Moved(pos) => {
                    let mut p = load_widget_prefs(&event_app);
                    p.x = Some(pos.x);
                    p.y = Some(pos.y);
                    save_widget_prefs(&event_app, &p);
                }
                tauri::WindowEvent::Destroyed => {
                    let mut p = load_widget_prefs(&event_app);
                    p.pinned = false;
                    save_widget_prefs(&event_app, &p);
                    let _ = event_app.emit_to("main", "widget-pinned-changed", false);
                }
                _ => {}
            });
        }
        prefs.pinned = true;
        save_widget_prefs(&app, &prefs);
        let _ = app.emit_to("main", "widget-pinned-changed", true);
        Ok(true)
    }
    #[cfg(not(any(desktop, target_os = "android")))]
    {
        Ok(false)
    }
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
                if WIDGET_DESKTOP_MODE.load(Ordering::Relaxed) && lparam != 0 {
                    let wp = lparam as *mut WINDOWPOS;
                    if ((*wp).flags & SWP_NOZORDER) == 0 {
                        (*wp).hwndInsertAfter = HWND_BOTTOM;
                    }
                }
                DefSubclassProc(hwnd, message, wparam, lparam)
            }
            WM_PRINT => DefSubclassProc(hwnd, message, wparam, lparam & !(PRF_NONCLIENT as isize)),
            WM_NCDESTROY => {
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
        tray::TrayIconBuilder,
    };
    let open = MenuItem::with_id(app, "open", "Mở DMusic", true, None::<&str>)?;
    let widget = MenuItem::with_id(app, "widget", "Ghim widget ra Desktop", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Thoát DMusic", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &widget, &quit])?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("DMusic • Nhạc vẫn phát khi đóng cửa sổ")
        .menu(&menu)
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
                    let _ = pin_system_widget(app).await;
                });
            }
            "quit" => app.exit(0),
            _ => (),
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    let prefs = load_widget_prefs(app);
    WIDGET_DESKTOP_MODE.store(prefs.desktop_mode, Ordering::Relaxed);
    if prefs.pinned {
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            let _ = pin_system_widget(app_handle).await;
        });
    }
    Ok(())
}

#[derive(Default)]
pub struct WidgetState(pub std::sync::Mutex<serde_json::Value>);

#[tauri::command]
pub fn publish_widget_state(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: serde_json::Value,
) -> Result<()> {
    if window.label() != "main" || state.to_string().len() > 16384 {
        return Err(AppError::InvalidInput);
    }
    let mut merged = state;
    if let Some(obj) = merged.as_object_mut() {
        obj.insert(
            "desktopMode".into(),
            WIDGET_DESKTOP_MODE.load(Ordering::Relaxed).into(),
        );
    }
    *app.state::<WidgetState>()
        .0
        .lock()
        .map_err(|_| AppError::Storage)? = merged.clone();
    let _ = app.emit_to("widget", "player-state", merged);
    Ok(())
}

#[tauri::command]
pub fn widget_state(app: AppHandle) -> Result<serde_json::Value> {
    let mut value = app
        .state::<WidgetState>()
        .0
        .lock()
        .map_err(|_| AppError::Storage)?
        .clone();
    if let Some(obj) = value.as_object_mut() {
        obj.insert(
            "desktopMode".into(),
            WIDGET_DESKTOP_MODE.load(Ordering::Relaxed).into(),
        );
    } else {
        value = serde_json::json!({
            "desktopMode": WIDGET_DESKTOP_MODE.load(Ordering::Relaxed)
        });
    }
    Ok(value)
}

#[tauri::command]
pub fn widget_action(
    app: AppHandle,
    window: tauri::WebviewWindow,
    action: String,
) -> Result<()> {
    if window.label() != "widget" {
        return Err(AppError::InvalidInput);
    }
    match action.as_str() {
        "toggle" | "previous" | "next" | "favorite" => app
            .emit_to("main", "player-action", action)
            .map_err(|_| AppError::MediaUnavailable),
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
            let next_desktop_mode = !WIDGET_DESKTOP_MODE.load(Ordering::Relaxed);
            WIDGET_DESKTOP_MODE.store(next_desktop_mode, Ordering::Relaxed);
            let mut prefs = load_widget_prefs(&app);
            prefs.desktop_mode = next_desktop_mode;
            save_widget_prefs(&app, &prefs);
            #[cfg(desktop)]
            {
                let _ = window.set_always_on_top(!next_desktop_mode);
            }
            #[cfg(target_os = "windows")]
            apply_widget_zorder(&window, next_desktop_mode);
            if let Ok(mut state) = app.state::<WidgetState>().0.lock() {
                if let Some(obj) = state.as_object_mut() {
                    obj.insert("desktopMode".into(), next_desktop_mode.into());
                } else {
                    *state = serde_json::json!({ "desktopMode": next_desktop_mode });
                }
                let _ = app.emit_to("widget", "player-state", state.clone());
            }
            Ok(())
        }
        "close" => {
            let mut prefs = load_widget_prefs(&app);
            prefs.pinned = false;
            save_widget_prefs(&app, &prefs);
            let _ = app.emit_to("main", "widget-pinned-changed", false);
            window.close().map_err(|_| AppError::MediaUnavailable)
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
pub fn widget_seek(
    app: AppHandle,
    window: tauri::WebviewWindow,
    position: f64,
) -> Result<()> {
    if window.label() != "widget" || !position.is_finite() || position < 0.0 || position > 86_400.0 {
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
    if window.label() != "widget" || id.is_empty() || id.len() > 256 {
        return Err(AppError::InvalidInput);
    }
    app.emit_to("main", "player-play-track", id)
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
pub async fn start_native_playback(
    app: AppHandle,
    tracks: Vec<crate::model::Track>,
    id: String,
    update: Option<bool>,
) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        use crate::{
            audius::Audius,
            model::{audius_id, video_id},
            store::Store,
            stream::StreamProxy,
        };
        if tracks.is_empty() || tracks.len() > 500 {
            return Err(AppError::InvalidInput);
        }
        let store = app.state::<Store>();
        let proxy = app.state::<StreamProxy>();
        let audius = app.state::<Audius>();
        let mut items = Vec::new();
        for track in tracks {
            let url = if let Some(vid) = video_id(&track.id) {
                proxy.lazy_audio_url(vid)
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
        call(
            &app,
            "startPlayback",
            serde_json::json!({"items": items, "id": id, "update": update.unwrap_or(false)}),
        )
        .await?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, tracks, id, update);
        Err(AppError::MediaUnavailable)
    }
}
