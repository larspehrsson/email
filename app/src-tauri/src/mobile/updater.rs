//! The updater's commands on an iPhone: the app is updated by installing the next one, so it
//! answers that this build doesn't update itself (Settings says so).

use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    supported: bool,
    checking: bool,
    ready: Option<String>,
    checked: Option<i64>,
    error: Option<String>,
    flatpak: bool,
}

const NONE: UpdateStatus = UpdateStatus { supported: false, checking: false, ready: None, checked: None, error: None, flatpak: false };

/// (Never on a phone.)
pub fn in_flatpak() -> bool {
    false
}

#[tauri::command]
pub async fn update_status() -> Result<UpdateStatus, String> {
    Ok(NONE)
}

#[tauri::command]
pub async fn check_for_update() -> Result<UpdateStatus, String> {
    Ok(NONE)
}

#[tauri::command]
pub async fn install_update() -> Result<(), String> {
    Err("Updating from inside the app isn't there on an iPhone: install the next version.".into())
}
