//! Updating on Android: as on a desktop (`updater.rs`), a build made by CI with the update key
//! asks the repository's "latest" release for a newer version. But the version is only offered:
//! it's downloaded when the user says so (they may be on mobile data), and Android's installer
//! then asks them. `mail_core::phone_update` downloads and checks it; Android itself also takes
//! only a file signed with the same key as the app installed.

use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use mail_core::phone_update::{self, Release};

/// Where to ask, and the public key versions are signed with (the updater's configuration,
/// which only CI's builds have: see .github/workflows/build.yml).
fn source(config: &tauri::Config) -> Option<(String, String)> {
    let c = config.plugins.0.get("updater")?;
    Some((c["endpoints"][0].as_str()?.to_string(), c["pubkey"].as_str()?.to_string()))
}

pub fn enabled(config: &tauri::Config) -> bool {
    source(config).is_some()
}

/// (Never on a phone.)
pub fn in_flatpak() -> bool {
    false
}

#[derive(Default)]
pub struct UpdateState {
    inner: Mutex<Inner>,
    /// Held while checking or downloading: one at a time.
    busy: tokio::sync::Mutex<()>,
}

#[derive(Default)]
struct Inner {
    offered: Option<Release>,
    /// Its file, once it's downloaded and checked.
    file: Option<(String, std::path::PathBuf)>,
    checked: Option<i64>,
    error: Option<String>,
    checking: bool,
    downloading: Option<u8>,
}

/// As the desktop's, with what only Android has: `offered` and `downloading`.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    supported: bool,
    checking: bool,
    ready: Option<String>,
    checked: Option<i64>,
    error: Option<String>,
    flatpak: bool,
    /// The version there is to download and install.
    offered: Option<String>,
    /// How much of it is downloaded (percent), while that goes on.
    downloading: Option<u8>,
}

fn status(app: &AppHandle) -> UpdateStatus {
    let state = app.try_state::<Arc<UpdateState>>();
    let i = state.as_ref().map(|s| s.inner.lock().unwrap());
    let i = i.as_deref();
    UpdateStatus {
        supported: i.is_some(),
        checking: i.is_some_and(|i| i.checking),
        ready: None,
        checked: i.and_then(|i| i.checked),
        error: i.and_then(|i| i.error.clone()),
        flatpak: false,
        offered: i.and_then(|i| i.offered.as_ref().map(|r| r.version.clone())),
        downloading: i.and_then(|i| i.downloading),
    }
}

fn tell(app: &AppHandle) {
    let _ = app.emit("update-status", status(app));
}

#[tauri::command]
pub async fn update_status(app: AppHandle) -> Result<UpdateStatus, String> {
    Ok(status(&app))
}

/// Ask for a newer version; the status after. While another check or a download runs, its status
/// at once.
#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<UpdateStatus, String> {
    let (Some(state), Some((endpoint, _))) = (app.try_state::<Arc<UpdateState>>().map(|s| s.inner().clone()), source(app.config())) else {
        return Ok(status(&app));
    };
    let Ok(_busy) = state.busy.try_lock() else {
        return Ok(status(&app));
    };
    state.inner.lock().unwrap().checking = true;
    tell(&app);
    let found = phone_update::newer(&endpoint, &app.package_info().version.to_string()).await;
    {
        let mut i = state.inner.lock().unwrap();
        i.checking = false;
        i.checked = Some(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64));
        i.error = None;
        match found {
            Ok(found) => {
                if let Some(r) = &found {
                    tracing::info!(version = r.version, "a new version is out");
                }
                i.offered = found;
            }
            Err(e) => {
                tracing::warn!("update check: {e:#}");
                i.error = Some(format!("{e:#}"));
            }
        }
    }
    tell(&app);
    Ok(status(&app))
}

/// Download the version offered (unless it was already) and hand it to Android's installer,
/// which asks the user, and the first time whether Email may install apps at all.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let (Some(state), Some((endpoint, key))) = (app.try_state::<Arc<UpdateState>>().map(|s| s.inner().clone()), source(app.config())) else {
        return Err("This copy of Email doesn't update itself.".into());
    };
    let Ok(_busy) = state.busy.try_lock() else {
        return Err("The new version is still being looked for or downloaded: try again in a moment.".into());
    };
    let Some(mut release) = state.inner.lock().unwrap().offered.clone() else {
        return Err("There's no new version to install.".into());
    };
    if app.try_state::<Arc<mail_core::Core>>().is_some_and(|c| c.export_status().is_some()) {
        return Err("An export is under way: update when it's done.".into());
    }
    // It may have been offered days ago: a newer one can be out since, and its own file gone then.
    // (Without an answer it's this one: it may be downloaded already.)
    if let Ok(Some(newest)) = phone_update::newer(&endpoint, &app.package_info().version.to_string()).await
        && newest != release
    {
        state.inner.lock().unwrap().offered = Some(newest.clone());
        tell(&app);
        release = newest;
    }
    let have = state.inner.lock().unwrap().file.clone().filter(|(v, path)| *v == release.version && path.exists());
    let path = match have {
        Some((_, path)) => path,
        None => {
            let at = |percent: Option<u8>| {
                state.inner.lock().unwrap().downloading = percent;
                tell(&app);
            };
            tracing::info!(version = release.version, "downloading an update");
            at(Some(0));
            let file = phone_update::download(&release, &key, |p| at(Some(p))).await;
            let saved = file.map_err(|e| format!("{e:#}")).and_then(|f| save(&app, &release.version, &f));
            at(None);
            let path = saved.map_err(|e| {
                tracing::warn!("downloading the update: {e}");
                format!("The new version couldn't be downloaded: {e}")
            })?;
            state.inner.lock().unwrap().file = Some((release.version.clone(), path.clone()));
            path
        }
    };
    tracing::info!(version = release.version, "handing the update to Android's installer");
    crate::phone::install(&app, &path).map_err(|e| {
        tracing::warn!("installing the update: {e}");
        format!("Android's installer didn't open: {e}. Installing apps may be turned off on this phone.")
    })
}

/// In the app's own cache, which only the installer is lent a file from; cleared at the next start.
fn save(app: &AppHandle, version: &str, file: &[u8]) -> Result<std::path::PathBuf, String> {
    let dir = crate::make_opened_attachments_dir(app)?.join("update");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("Email_{version}.apk"));
    std::fs::write(&path, file).map_err(|e| format!("{e} (it needs {} MB free)", file.len() / (1024 * 1024) + 1))?;
    Ok(path)
}
