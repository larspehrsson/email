//! The number on the Dock icon (macOS): the unread mail in the Inboxes, without the accounts muted or
//! left out of it. It's counted here rather than in the page, so it's right while the main window is closed (hidden),
//! when it's needed most.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use mail_core::Core;
use tauri::Manager;

/// Settings › Notifications. Off until the page has said, at startup, so the number
/// doesn't flash up for someone who turned it off.
static ON: AtomicBool = AtomicBool::new(false);

/// The number on the icon now (0: none).
static SHOWN: Mutex<u64> = Mutex::new(0);

pub fn turn(app: &tauri::AppHandle, on: bool) {
    ON.store(on, Ordering::Relaxed);
    if let Some(core) = app.try_state::<Arc<Core>>() {
        refresh(app, &core);
    }
}

/// Count again, after something changed. Not on the caller's thread: it reads the database.
pub fn refresh(app: &tauri::AppHandle, core: &Arc<Core>) {
    let (app, core) = (app.clone(), core.clone());
    tauri::async_runtime::spawn_blocking(move || {
        // One at a time, each counting once it's its turn: the last one is right.
        let mut shown = SHOWN.lock().unwrap_or_else(|e| e.into_inner());
        let n = if ON.load(Ordering::Relaxed) {
            match core.store.unread_in_inboxes() {
                Ok(n) => n,
                Err(e) => return tracing::warn!("counting unread mail for the Dock icon: {e:#}"),
            }
        } else {
            0
        };
        if n == *shown {
            return;
        }
        let Some(window) = app.get_webview_window("main") else { return };
        match window.set_badge_count((n > 0).then_some(n as i64)) {
            Ok(()) => *shown = n,
            Err(e) => tracing::warn!("the number on the Dock icon: {e}"),
        }
    });
}
