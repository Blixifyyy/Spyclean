//! Spyclean for iPhone: a music player for audio files on the device.
//! (The Spotify parts of the desktop app aren't part of this build.)

mod local;

use serde::Serialize;
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    platform: &'static str,
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo { version: app.package_info().version.to_string(), platform: std::env::consts::OS }
}

/// The interface asks for these on every platform; on iPhone they do nothing.
#[tauri::command]
fn set_fullscreen(_on: bool) {}
#[tauri::command]
fn mica_supported() -> bool {
    false
}
#[tauri::command]
fn set_window_theme(_theme: String) {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            local::init(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            set_fullscreen,
            mica_supported,
            set_window_theme,
            local::local_library,
            local::local_scan,
            local::local_import,
            local::local_cover,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Spyclean");
}
