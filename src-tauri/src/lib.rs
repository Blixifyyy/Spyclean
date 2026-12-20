//! Spyclean's native side: Spotify sign-in (Authorization Code + PKCE through a
//! loopback redirect), token refresh, secure token storage, media keys and
//! launch-at-startup. The interface itself lives in ../renderer.

mod eq;
mod local;
mod spotify_bg;
mod updater;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::PathBuf,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State};
#[cfg(desktop)]
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_opener::OpenerExt as _;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::Mutex,
};

const REDIRECT_PORT: u16 = 8898;
/// Desktop: Spotify sends the browser back to a tiny local web server.
#[cfg(desktop)]
const REDIRECT_URI: &str = "http://127.0.0.1:8898/callback";
/// iPhone: Safari opens Spyclean again through its own link.
#[cfg(mobile)]
const REDIRECT_URI: &str = "spyclean://callback";
const KEYRING_SERVICE: &str = "Spyclean";
const KEYRING_USER: &str = "spotify-refresh-token";
const SCOPES: &str = "streaming user-read-email user-read-private user-read-playback-state \
user-modify-playback-state user-read-currently-playing user-read-recently-played user-top-read \
user-library-read user-library-modify playlist-read-private playlist-read-collaborative";

struct Access {
    token: String,
    expires_at: Instant,
}

#[derive(Default)]
struct AppState {
    access: Mutex<Option<Access>>,
    /// On mobile, the sign-in waiting for its spyclean://callback link.
    #[cfg(mobile)]
    pending_link: Mutex<Option<tokio::sync::oneshot::Sender<String>>>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Store {
    #[serde(default)]
    client_id: String,
    /// Only used when the OS credential store is unavailable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    refresh_fallback: Option<String>,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
}

// ---------------- persistent store ----------------

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("store.json"))
}

fn read_store(app: &AppHandle) -> Store {
    store_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn write_store(app: &AppHandle, store: &Store) -> Result<(), String> {
    let json = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    fs::write(store_path(app)?, json).map_err(|e| e.to_string())
}

fn keyring_entry() -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()
}

/// Saves the refresh token in Windows Credential Manager (or the OS keychain).
fn save_refresh_token(app: &AppHandle, token: Option<&str>) -> Result<(), String> {
    let mut store = read_store(app);
    match token {
        Some(t) => {
            let saved = keyring_entry().map(|e| e.set_password(t).is_ok()).unwrap_or(false);
            store.refresh_fallback = if saved { None } else { Some(t.to_string()) };
        }
        None => {
            if let Some(e) = keyring_entry() {
                let _ = e.delete_credential();
            }
            store.refresh_fallback = None;
        }
    }
    write_store(app, &store)
}

fn load_refresh_token(app: &AppHandle) -> Option<String> {
    keyring_entry()
        .and_then(|e| e.get_password().ok())
        .or_else(|| read_store(app).refresh_fallback)
}

// ---------------- OAuth ----------------

fn random_b64(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

async fn token_request(
    app: &AppHandle,
    state: &AppState,
    params: &[(&str, &str)],
) -> Result<String, String> {
    let res = reqwest::Client::new()
        .post("https://accounts.spotify.com/api/token")
        .form(params)
        .send()
        .await
        .map_err(|e| format!("Could not reach Spotify: {e}"))?;
    if !res.status().is_success() {
        let status = res.status();
        let body: serde_json::Value = res.json().await.unwrap_or_default();
        let msg = body["error_description"]
            .as_str()
            .or(body["error"].as_str())
            .map(str::to_string)
            .unwrap_or_else(|| format!("Token request failed ({status})"));
        return Err(msg);
    }
    let body: TokenResponse = res.json().await.map_err(|e| e.to_string())?;
    if let Some(r) = &body.refresh_token {
        save_refresh_token(app, Some(r))?;
    }
    let expires_at = Instant::now() + Duration::from_secs(body.expires_in.saturating_sub(60));
    *state.access.lock().await = Some(Access { token: body.access_token.clone(), expires_at });
    Ok(body.access_token)
}

/// Waits for Spotify to redirect the browser back to 127.0.0.1 with a code.
async fn wait_for_callback(listener: TcpListener, expected_state: &str) -> Result<String, String> {
    loop {
        let (mut sock, _) = listener.accept().await.map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; 8192];
        let n = sock.read(&mut buf).await.unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]);
        let target = req.split_whitespace().nth(1).unwrap_or("/");
        let url = match url::Url::parse(&format!("http://127.0.0.1{target}")) {
            Ok(u) if u.path() == "/callback" => u,
            _ => {
                let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n").await;
                continue; // e.g. favicon requests
            }
        };
        let q = |k: &str| url.query_pairs().find(|(key, _)| key == k).map(|(_, v)| v.into_owned());
        let code = q("code");
        let ok = code.is_some() && q("state").as_deref() == Some(expected_state);
        let err = q("error").unwrap_or_else(|| "State mismatch".into());
        let (title, text) = if ok {
            ("Signed in to Spyclean", "You can close this tab and go back to the app.".to_string())
        } else {
            ("Sign-in failed", html_escape(&err))
        };
        let page = format!(
            "<!doctype html><body style=\"font-family:system-ui;background:#141416;color:#eee;\
             display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\">\
             <h2>{title}</h2><p>{text}</p></div></body>"
        );
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}",
            page.len()
        );
        let _ = sock.write_all(resp.as_bytes()).await;
        return if ok { Ok(code.unwrap()) } else { Err(err) };
    }
}

/// Reads the code out of spyclean://callback?code=…&state=… (mobile sign-in).
#[cfg_attr(desktop, allow(dead_code))]
fn code_from_link(link: &str, expected_state: &str) -> Result<String, String> {
    let url = url::Url::parse(link).map_err(|e| e.to_string())?;
    let q = |k: &str| url.query_pairs().find(|(key, _)| key == k).map(|(_, v)| v.into_owned());
    if let Some(err) = q("error") {
        return Err(if err == "access_denied" { "Sign-in was cancelled".into() } else { err });
    }
    if q("state").as_deref() != Some(expected_state) {
        return Err("Sign-in failed (state mismatch). Please try again.".into());
    }
    q("code").ok_or_else(|| "Sign-in failed (no code returned)".into())
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

// ---------------- commands ----------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    client_id: String,
    logged_in: bool,
    drm: bool,
}

#[tauri::command]
fn auth_status(app: AppHandle) -> Status {
    Status {
        client_id: read_store(&app).client_id,
        logged_in: load_refresh_token(&app).is_some(),
        // The interface checks Widevine itself; this just says "not known to be missing".
        drm: true,
    }
}

#[tauri::command]
fn auth_set_client_id(app: AppHandle, id: String) -> Result<bool, String> {
    let mut store = read_store(&app);
    store.client_id = id.trim().to_string();
    write_store(&app, &store)?;
    Ok(true)
}

#[tauri::command]
async fn auth_login(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    let client_id = read_store(&app).client_id;
    if client_id.is_empty() {
        return Err("Set your Spotify Client ID first".into());
    }
    let verifier = random_b64(64);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let csrf = random_b64(16);

    #[cfg(desktop)]
    let listener = TcpListener::bind(("127.0.0.1", REDIRECT_PORT))
        .await
        .map_err(|e| format!("Could not listen on port {REDIRECT_PORT}: {e}"))?;
    #[cfg(mobile)]
    let link = {
        let (tx, rx) = tokio::sync::oneshot::channel();
        *state.pending_link.lock().await = Some(tx);
        rx
    };

    let mut auth = url::Url::parse("https://accounts.spotify.com/authorize").unwrap();
    auth.query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", REDIRECT_URI)
        .append_pair("code_challenge_method", "S256")
        .append_pair("code_challenge", &challenge)
        .append_pair("scope", SCOPES)
        .append_pair("state", &csrf);
    app.opener().open_url(auth.as_str(), None::<&str>).map_err(|e| e.to_string())?;

    #[cfg(desktop)]
    let code = tokio::time::timeout(Duration::from_secs(300), wait_for_callback(listener, &csrf))
        .await
        .map_err(|_| "Sign-in timed out".to_string())??;
    #[cfg(mobile)]
    let code = {
        let url = tokio::time::timeout(Duration::from_secs(300), link)
            .await
            .map_err(|_| "Sign-in timed out".to_string())?
            .map_err(|_| "Sign-in was cancelled".to_string())?;
        code_from_link(&url, &csrf)?
    };

    token_request(
        &app,
        &state,
        &[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", REDIRECT_URI),
            ("client_id", &client_id),
            ("code_verifier", &verifier),
        ],
    )
    .await?;

    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
    }
    Ok(true)
}

#[tauri::command]
async fn auth_logout(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    *state.access.lock().await = None;
    save_refresh_token(&app, None)?;
    Ok(true)
}

#[tauri::command]
async fn auth_token(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    if let Some(a) = state.access.lock().await.as_ref() {
        if Instant::now() < a.expires_at {
            return Ok(a.token.clone());
        }
    }
    let refresh = load_refresh_token(&app).ok_or("Not signed in")?;
    let client_id = read_store(&app).client_id;
    if client_id.is_empty() {
        return Err("Not signed in".into());
    }
    token_request(
        &app,
        &state,
        &[("grant_type", "refresh_token"), ("refresh_token", &refresh), ("client_id", &client_id)],
    )
    .await
}

#[tauri::command]
fn auth_redirect_uri() -> &'static str {
    REDIRECT_URI
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    electron: String,
    open_at_login: bool,
    /// "windows", "macos", "linux", "ios" or "android": lets the interface hide desktop-only settings.
    platform: &'static str,
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        // Shown in Settings next to the version; on this build it's the Tauri runtime.
        electron: format!(
            "build {} · Tauri {}",
            option_env!("SPYCLEAN_BUILD").unwrap_or("local"),
            tauri::VERSION
        ),
        #[cfg(desktop)]
        open_at_login: app.autolaunch().is_enabled().unwrap_or(false),
        #[cfg(mobile)]
        open_at_login: false,
        platform: std::env::consts::OS,
    }
}

#[tauri::command]
fn app_set_open_at_login(app: AppHandle, on: bool) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let al = app.autolaunch();
        if on { al.enable() } else { al.disable() }.map_err(|e| e.to_string())?;
        Ok(al.is_enabled().unwrap_or(on))
    }
    #[cfg(mobile)]
    {
        let _ = (app, on);
        Err("Launch at startup isn't available on this device".into())
    }
}

/// Opens a link in the default browser. Only a few known sites are allowed,
/// so page content can't use this to open arbitrary programs or URLs.
#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    const ALLOWED: [&str; 3] = [
        "https://developer.spotify.com/",
        "https://github.com/Blixifyyy/Spyclean/",
        "https://github.com/Blixifyyy/tonearm/", // old name; GitHub redirects it
    ];
    if !ALLOWED.iter().any(|prefix| url.starts_with(prefix)) {
        return Err("That link can't be opened from Spyclean".into());
    }
    app.opener().open_url(&url, None::<&str>).map_err(|e| e.to_string())
}

/// True on Windows 11 (build 22000+), where the window gets the Mica backdrop.
/// The interface then makes its background see-through so Mica shows.
#[tauri::command]
fn mica_supported() -> bool {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
        RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion")
            .and_then(|k| k.get_value::<String, _>("CurrentBuildNumber"))
            .ok()
            .and_then(|b| b.parse::<u32>().ok())
            .map(|b| b >= 22000)
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Keeps the window frame and Mica tint in step with Spyclean's Background setting.
#[tauri::command]
fn set_window_theme(app: AppHandle, theme: String) -> Result<(), String> {
    let t = if theme == "light" { tauri::Theme::Light } else { tauri::Theme::Dark };
    if let Some(w) = app.get_webview_window("main") {
        w.set_theme(Some(t)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Puts the window in (or takes it out of) true full screen, covering the taskbar.
#[tauri::command]
fn set_fullscreen(app: AppHandle, on: bool) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("No window")?;
    w.set_fullscreen(on).map_err(|e| e.to_string())
}

// ---------------- app ----------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .manage(AppState::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // Files dropped on the window are handed to the interface to play.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                let paths: Vec<String> = paths.iter().map(|p| p.display().to_string()).collect();
                let _ = window.emit("local-drop", paths);
            }
        })
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    for (code, action) in media_keys {
                        if shortcut.key == code {
                            let _ = app.emit("media", action);
                        }
                        for (code, action) in media_keys {
                            if shortcut.key == code {
                                let _ = app.emit("media", action);
                            }
                        }
                    })
                    .build(),
            )
            .setup(move |app| {
                for (code, _) in media_keys {
                    // Another app may already own a media key; that's fine.
                    let _ = app.global_shortcut().register(Shortcut::new(None, code));
                }
                Ok(())
            });
    }

    #[cfg(mobile)]
    {
        use tauri_plugin_deep_link::DeepLinkExt;
        builder = builder.plugin(tauri_plugin_deep_link::init()).setup(|app| {
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    if url.scheme() != "spyclean" {
                        continue;
                    }
                })
                .build(),
        )
        .setup(move |app| {
            // Let the interface read the music folders added in earlier sessions.
            local::restore_scope(app.handle());
            // The equalizer was removed in 1.7.0: undo what it added to Equalizer APO.
            eq::remove_leftovers();
            for (code, _) in media_keys {
                // Another app may already own a media key; that's fine.
                let _ = app.global_shortcut().register(Shortcut::new(None, code));
            }
            Ok(())
        });
    }

    builder
        .invoke_handler(tauri::generate_handler![
            auth_status,
            auth_set_client_id,
            auth_login,
            auth_logout,
            auth_token,
            auth_redirect_uri,
            app_info,
            app_set_open_at_login,
            open_external,
            mica_supported,
            set_fullscreen,
            spotify_bg::spotify_bg_start,
            spotify_bg::spotify_bg_show,
            spotify_bg::computer_name,
            set_window_theme,
            local::local_library,
            local::local_add_folder,
            local::local_remove_folder,
            local::local_scan,
            local::local_open_files,
            local::local_tracks_for_paths,
            local::local_cover,
            updater::update_check,
            updater::update_install,
        ])
        .build(tauri::generate_context!())
        .expect("error while running Spyclean")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                spotify_bg::restore_on_exit();
            }
        });
}
