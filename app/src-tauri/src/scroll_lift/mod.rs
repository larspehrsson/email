//! Telling the page when fingers lift from a trackpad or a Magic Mouse.
//!
//! The wheel events a web page gets say nothing of that (a hand held still sends nothing), but
//! the system's own scroll events do. The message list's swipe (`lib/swipe.ts`) acts on it as
//! Mail does: when the fingers let go. Each platform that can say so has a module here with
//! the same two-part contract, and the page needs nothing else:
//!
//! - `watch(app) -> bool` starts watching, for as long as the app runs, and says whether it
//!   could. Called once, on the main thread, at setup.
//! - While watching, it calls `app.emit("scroll-lift", ())` each time the fingers lift from a
//!   scroll gesture (not when its momentum ends: the touch).
//!
//! A platform without a module answers false, and the page falls back to what it can see (the
//! swipe acts when its bar is full). The command `scroll_lift_available` is how it asks.
//!
//! - macOS (`macos.rs`): `NSEvent` scroll phases, through a local event monitor.
//! - Linux (`linux.rs`): GTK's scroll events on the web view, whose last one (`is_stop`) is the
//!   fingers lifting.
//! - Windows: not done. WebView2 gives the page the event, not the touch; the touchpad's own
//!   (WM_POINTER, or Precision Touchpad's input) would need a hook on the window.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::AppHandle;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos as platform;

#[cfg(all(unix, not(target_os = "macos")))]
mod linux;
#[cfg(all(unix, not(target_os = "macos")))]
use linux as platform;

#[cfg(not(unix))]
mod platform {
    pub fn watch(_app: tauri::AppHandle) -> bool {
        false
    }
}

static AVAILABLE: AtomicBool = AtomicBool::new(false);

/// Start watching, where this system can say so (see the module's notes).
pub fn start(app: AppHandle) {
    AVAILABLE.store(platform::watch(app), Ordering::Relaxed);
}

/// Whether `scroll-lift` events will come: the page acts on a swipe's lift only if they do.
#[tauri::command]
pub fn scroll_lift_available() -> bool {
    AVAILABLE.load(Ordering::Relaxed)
}

/// Linux: whether the windows are X11's, not Wayland's. WebKitGTK sizes its scroll steps
/// differently there (`webkitGtkPace` in `lib/swipe.ts`). (Not async: GTK is asked on the main
/// thread.)
#[tauri::command]
pub fn runs_on_x11() -> bool {
    #[cfg(all(unix, not(target_os = "macos")))]
    return gtk::gdk::Display::default().is_some_and(|d| gtk::gdk::prelude::DisplayExtManual::backend(&d).is_x11());
    #[cfg(not(all(unix, not(target_os = "macos"))))]
    false
}
