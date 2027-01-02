//! What the app asks of Android itself, through a small plugin in the Android project
//! (`gen/android/…/PhonePlugin.kt`): opening and saving files, an event in the calendar app,
//! installing an update, its clock setting, the default mail app, notifications, and running on
//! while another app is in front.
//! The page can't call it.

use mail_core::invite::{Invite, InviteKind, InviteTime};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::plugin::{PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Wry};

struct Phone(PluginHandle<Wry>);

/// Since when another app is in front. (By the wall clock: the other stops while the phone sleeps.)
static AWAY: Mutex<Option<SystemTime>> = Mutex::new(None);

/// Another app came in front.
pub fn left() {
    *AWAY.lock().unwrap_or_else(|e| e.into_inner()) = Some(SystemTime::now());
}

/// The app is in front again: how long it was away.
pub fn back() -> Option<Duration> {
    AWAY.lock().unwrap_or_else(|e| e.into_inner()).take()?.elapsed().ok()
}

#[derive(Serialize)]
struct NoArgs {}

#[derive(Serialize)]
struct FileArgs<'a> {
    path: &'a str,
}

#[derive(Serialize)]
struct CopyArgs<'a> {
    uri: &'a str,
    dir: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Notice {
    title: String,
    body: String,
    folder_id: i64,
    message_id: Option<i64>,
    sound: bool,
}

#[derive(Serialize)]
struct OnOpened {
    handler: Channel,
}

/// The notification tapped.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Opened {
    folder_id: i64,
    message_id: Option<i64>,
}

pub fn init() -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("phone")
        .setup(|app, api| {
            let handle = api.register_android_plugin("dev.mailclient.desktop", "PhonePlugin")?;
            app.manage(Phone(handle));
            Ok(())
        })
        .build()
}

fn ask<T: serde::de::DeserializeOwned>(app: &AppHandle, what: &str, args: impl Serialize) -> Result<T, String> {
    app.state::<Phone>().0.run_mobile_plugin(what, args).map_err(|e| e.to_string())
}

/// Tell `f` which folder and message a tapped notification is about.
pub fn on_opened(app: &AppHandle, f: impl Fn(i64, Option<i64>) + Send + Sync + 'static) {
    let handler = Channel::new(move |event| {
        if let InvokeResponseBody::Json(json) = event {
            if let Ok(o) = serde_json::from_str::<Opened>(&json) {
                f(o.folder_id, o.message_id);
            }
        }
        Ok(())
    });
    if let Err(e) = ask::<()>(app, "onOpened", OnOpened { handler }) {
        tracing::warn!("listening for tapped notifications: {e}");
    }
}

/// Go on while another app is in front (from here on: with an account to watch, or a sign-in in
/// the browser to wait for). Asks once whether notifications may show.
pub fn keep_running(app: &AppHandle) {
    if let Err(e) = ask::<()>(app, "keepRunning", NoArgs {}) {
        tracing::warn!("running on in the background: {e}");
    }
}

pub fn notify(app: &AppHandle, title: String, body: String, folder_id: i64, message_id: Option<i64>, sound: bool) {
    if let Err(e) = ask::<()>(app, "notify", Notice { title, body, folder_id, message_id, sound }) {
        tracing::warn!("showing a notification: {e}");
    }
}

/// Android's clock setting (Settings › System › Date & time): 24-hour or not. None: no answer.
pub fn is_24_hour(app: &AppHandle) -> Option<bool> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Clock {
        is_24_hour: bool,
    }
    ask::<Clock>(app, "clock", NoArgs {}).map_err(|e| tracing::warn!("asking for the clock setting: {e}")).ok().map(|c| c.is_24_hour)
}

/// The status bar: there, or away (a swipe from the screen's top shows it for a moment).
pub fn show_status_bar(app: &AppHandle, shown: bool) -> Result<(), String> {
    #[derive(Serialize)]
    struct StatusBar {
        shown: bool,
    }
    ask(app, "statusBar", StatusBar { shown })
}

/// Whether Email opens email links.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultMail {
    pub is_default: bool,
    /// The app that does. None: Android asks each time.
    pub other: Option<String>,
    /// Asking, Android offers Always only for another app.
    pub stuck: bool,
}

pub fn default_mail(app: &AppHandle) -> Result<DefaultMail, String> {
    ask(app, "defaultMail", NoArgs {})
}

/// Have Android ask which app opens email links, or, with another one chosen, open its settings.
pub fn make_default_mail(app: &AppHandle) -> Result<(), String> {
    ask(app, "makeDefaultMail", NoArgs {})
}

pub fn open_file(app: &AppHandle, path: &std::path::Path) -> Result<(), String> {
    ask(app, "openFile", FileArgs { path: &path.to_string_lossy() })
}

/// An event of an invitation, for the phone's calendar app: a new one filled in with what it says,
/// to look over and save there; one that's off, or a guest's answer about it, the calendar at its
/// time. (Not its .ics: a calendar app doesn't have to take those, and Google's refuses some.)
/// False: no app on the phone takes it.
pub fn show_event(app: &AppHandle, invite: &Invite) -> Result<bool, String> {
    #[derive(Serialize)]
    struct Event<'a> {
        add: bool,
        title: &'a str,
        start: &'a Option<InviteTime>,
        end: &'a Option<InviteTime>,
        location: &'a Option<String>,
        description: &'a Option<String>,
        rule: Option<&'a str>,
    }
    #[derive(Deserialize)]
    struct Shown {
        shown: bool,
    }
    let event = Event {
        add: matches!(invite.kind, InviteKind::Request | InviteKind::Event),
        title: &invite.summary,
        start: &invite.start,
        end: &invite.end,
        location: &invite.location,
        description: &invite.description,
        rule: invite.rule.as_deref().filter(|_| !invite.one_of_series),
    };
    ask::<Shown>(app, "showEvent", event).map(|s| s.shown)
}

/// Open Android's installer on a new version of the app, its signature checked (`updater`).
pub fn install(app: &AppHandle, path: &std::path::Path) -> Result<(), String> {
    ask(app, "installUpdate", FileArgs { path: &path.to_string_lossy() })
}

/// Save to the phone's Downloads, through a file in the app's cache: what it's called there.
pub fn save_to_downloads(app: &AppHandle, name: &str, data: &[u8]) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Saved {
        name: String,
    }
    let dir = crate::make_opened_attachments_dir(app)?.join("saving");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = crate::write_unique(&dir, name, data)?;
    let saved = ask::<Saved>(app, "saveToDownloads", FileArgs { path: &path.to_string_lossy() });
    let _ = std::fs::remove_file(&path);
    saved.map(|s| format!("Downloads/{}", s.name)).map_err(|e| format!("Couldn't save {name} to Downloads: {e}"))
}

pub fn show_downloads(app: &AppHandle) -> Result<(), String> {
    ask(app, "showDownloads", NoArgs {})
}

/// A file chosen in Android's picker (`content://…`), as a file of the app's own in `dir`.
pub fn copy_in(app: &AppHandle, uri: &str, dir: &std::path::Path) -> Result<std::path::PathBuf, String> {
    #[derive(Deserialize)]
    struct Copied {
        path: std::path::PathBuf,
    }
    ask::<Copied>(app, "copyIn", CopyArgs { uri, dir: &dir.to_string_lossy() }).map(|c| c.path)
}
