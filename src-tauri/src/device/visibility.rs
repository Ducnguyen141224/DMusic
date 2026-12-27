//! Transparent WebView2 windows may stay "visible" even behind another window.
//! Track geometry changes on the UI thread; never suspend the media WebView.
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    ptr::null_mut,
    sync::{LazyLock, Mutex},
};
use tauri::{Manager, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    Graphics::{
        Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
        Gdi::{GetWindowRgnBox, COMPLEXREGION},
    },
    UI::{
        Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
        WindowsAndMessaging::*,
    },
};

#[derive(Default)]
struct Observer {
    widgets: HashMap<HWND, WebviewWindow>,
    hooks: Vec<HWINEVENTHOOK>,
    timer: usize,
}

// Out-of-context WinEvents and the one-shot timer run on the installing thread.
thread_local! { static OBSERVER: RefCell<Observer> = RefCell::default(); }
static COVERED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

pub(super) fn covered(label: &str) -> bool {
    COVERED.lock().is_ok_and(|set| set.contains(label))
}

pub(super) fn watch(widget: WebviewWindow) {
    let Ok(hwnd) = widget.hwnd() else { return };
    OBSERVER.with_borrow_mut(|o| {
        if o.widgets.is_empty() {
            for (first, last) in [
                (EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND),
                (EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND),
                (EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE),
                (EVENT_OBJECT_REORDER, EVENT_OBJECT_REORDER),
                (EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE),
                (EVENT_OBJECT_CLOAKED, EVENT_OBJECT_UNCLOAKED),
            ] {
                let hook = unsafe {
                    SetWinEventHook(
                        first,
                        last,
                        null_mut(),
                        Some(changed),
                        0,
                        0,
                        WINEVENT_OUTOFCONTEXT,
                    )
                };
                if hook.is_null() {
                    // Without reliable wakeups it is safer to leave animations enabled.
                    o.stop();
                    return;
                }
                o.hooks.push(hook);
            }
        }
        o.widgets.insert(hwnd.0, widget);
        o.schedule();
    });
}

pub(super) fn unwatch(hwnd: HWND) {
    OBSERVER.with_borrow_mut(|o| {
        if let Some(widget) = o.widgets.remove(&hwnd) {
            if let Ok(mut set) = COVERED.lock() {
                set.remove(widget.label());
            }
            if o.widgets.is_empty() {
                o.stop();
            }
        }
    });
}

impl Observer {
    fn schedule(&mut self) {
        if self.timer == 0 && !self.widgets.is_empty() {
            self.timer = unsafe { SetTimer(null_mut(), 0, 100, Some(check)) };
        }
    }

    fn stop(&mut self) {
        unsafe {
            for hook in self.hooks.drain(..) {
                UnhookWinEvent(hook);
            }
            if self.timer != 0 {
                KillTimer(null_mut(), self.timer);
                self.timer = 0;
            }
        }
    }
}

unsafe extern "system" fn changed(
    _: HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    object: i32,
    child: i32,
    _: u32,
    _: u32,
) {
    if event >= EVENT_OBJECT_CREATE && (object != OBJID_WINDOW || child != 0) {
        return;
    }
    if !hwnd.is_null() && GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_CHILD != 0 {
        return;
    }
    OBSERVER.with_borrow_mut(Observer::schedule);
}

unsafe extern "system" fn check(_: HWND, _: u32, id: usize, _: u32) {
    let widgets = OBSERVER.with_borrow_mut(|o| {
        if id != o.timer {
            return HashMap::new();
        }
        KillTimer(null_mut(), id);
        o.timer = 0;
        o.widgets.clone()
    });
    for (hwnd, widget) in widgets {
        let hidden = is_covered(hwnd);
        let label = widget.label();
        let changed = COVERED.lock().is_ok_and(|mut set| {
            if hidden {
                set.insert(label.to_owned())
            } else {
                set.remove(label)
            }
        });
        if changed {
            super::emit_state_to_label(widget.app_handle(), label);
        }
    }
}

unsafe fn cloaked(hwnd: HWND) -> bool {
    let mut flags = 0u32;
    DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED as u32,
        (&mut flags as *mut u32).cast(),
        size_of::<u32>() as u32,
    ) == 0
        && flags != 0
}

struct Probe {
    target: HWND,
    bounds: RECT,
    hidden: bool,
}

unsafe fn is_covered(target: HWND) -> bool {
    if IsWindowVisible(target) == 0 || IsIconic(target) != 0 || cloaked(target) {
        return true;
    }
    let mut probe = Probe {
        target,
        bounds: RECT::default(),
        hidden: false,
    };
    if GetWindowRect(target, &mut probe.bounds) != 0 {
        EnumWindows(Some(inspect), (&mut probe as *mut Probe) as isize);
    }
    probe.hidden
}

unsafe extern "system" fn inspect(hwnd: HWND, data: isize) -> i32 {
    // EnumWindows traverses from the top. Only count a single opaque window
    // covering the whole widget; keep partial overlaps and layered windows live.
    let probe = &mut *(data as *mut Probe);
    if hwnd == probe.target {
        return 0;
    }
    if IsWindowVisible(hwnd) == 0
        || IsIconic(hwnd) != 0
        || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & (WS_EX_LAYERED | WS_EX_TRANSPARENT) != 0
    {
        return 1;
    }
    let mut rect = RECT::default();
    if DwmGetWindowAttribute(
        hwnd,
        DWMWA_EXTENDED_FRAME_BOUNDS as u32,
        (&mut rect as *mut RECT).cast(),
        size_of::<RECT>() as u32,
    ) != 0
    {
        return 1;
    }
    let b = &probe.bounds;
    if rect.left <= b.left
        && rect.top <= b.top
        && rect.right >= b.right
        && rect.bottom >= b.bottom
        && !cloaked(hwnd)
        && GetWindowRgnBox(hwnd, &mut rect) != COMPLEXREGION
    {
        probe.hidden = true;
        return 0;
    }
    1
}
