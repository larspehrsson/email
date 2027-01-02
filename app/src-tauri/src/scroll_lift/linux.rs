//! Linux: a touchpad's scroll ends with an event of its own as the fingers lift (GDK's
//! `is_stop`; from Wayland's `axis_stop`, or a zero step under X11). WebKitGTK keeps it from the
//! page, so this looks at the web view's scroll events on their way to it. A mouse's wheel has
//! none.

use gtk::glib::Propagation;
use gtk::prelude::WidgetExt;
use tauri::{AppHandle, Emitter, Manager};

/// Starts watching the main window's page (the message list is only there), for as long as the
/// app runs.
pub fn watch(app: AppHandle) -> bool {
    let Some(window) = app.get_webview_window("main") else { return false };
    window
        .with_webview(move |page| {
            page.inner().connect_scroll_event(move |_, event| {
                if event.is_stop() {
                    let _ = app.emit("scroll-lift", ());
                }
                // The event goes on to the page as it was.
                Propagation::Proceed
            });
        })
        .is_ok()
}
