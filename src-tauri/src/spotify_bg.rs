//! "Run Spotify in the background" (Windows): starts the official Spotify app
//! if needed and hides its window, so Spyclean is the only thing on screen while
//! Spotify itself does the playing (at whatever quality is set in Spotify).
//! Spotify's window is shown again when Spyclean exits, so it never stays hidden.

use std::sync::atomic::{AtomicBool, Ordering};

static HIDDEN_BY_US: AtomicBool = AtomicBool::new(false);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BgStatus {
    supported: bool,
    running: bool,
    /// How Spyclean started it: "already-running", "desktop-app", "store-app" or "not-found".
    started: String,
}

/// The name Spotify Connect shows for this PC's Spotify app.
#[tauri::command]
pub fn computer_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_default()
}

#[cfg(windows)]
mod win {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, BOOL, HWND, LPARAM},
        System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION},
        UI::WindowsAndMessaging::{EnumWindows, GetWindowTextLengthW, GetWindowThreadProcessId, ShowWindow, SW_HIDE, SW_SHOWMINNOACTIVE},
    };

    fn is_spotify_process(pid: u32) -> bool {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return false;
            }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0;
            CloseHandle(h);
            ok && OsString::from_wide(&buf[..len as usize]).to_string_lossy().to_lowercase().ends_with("\\spotify.exe")
        }
    }

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let list = &mut *(lparam as *mut Vec<usize>);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        // Spotify's main window has a title (the song or "Spotify Premium"); helper windows don't.
        if GetWindowTextLengthW(hwnd) > 0 && is_spotify_process(pid) {
            list.push(hwnd as usize);
        }
        1
    }

    /// Top-level Spotify windows (stored as integers so they can cross threads).
    pub fn spotify_windows() -> Vec<usize> {
        let mut list: Vec<usize> = Vec::new();
        unsafe { EnumWindows(Some(collect), &mut list as *mut Vec<usize> as LPARAM) };
        list
    }

    pub fn set_visible(visible: bool) -> usize {
        let wins = spotify_windows();
        for &w in &wins {
            unsafe { ShowWindow(w as HWND, if visible { SW_SHOWMINNOACTIVE } else { SW_HIDE }) };
        }
        wins.len()
    }
}

/// Starts Spotify if it isn't running, then keeps hiding its window for a while
/// (Spotify opens it a few seconds after starting, and again after signing in).
#[tauri::command]
pub fn spotify_bg_start(app: tauri::AppHandle) -> BgStatus {
    #[cfg(windows)]
    {
        use tauri_plugin_opener::OpenerExt;
        let running = !win::spotify_windows().is_empty();
        let started = if running {
            "already-running"
        } else {
            let exe = std::env::var("APPDATA").map(|a| std::path::PathBuf::from(a).join("Spotify").join("Spotify.exe")).ok();
            match exe.filter(|p| p.exists()) {
                Some(p) if std::process::Command::new(&p).arg("--minimized").spawn().is_ok() => "desktop-app",
                _ if app.opener().open_url("spotify:", None::<&str>).is_ok() => "store-app",
                _ => "not-found",
            }
        };
        HIDDEN_BY_US.store(true, Ordering::SeqCst);
        std::thread::spawn(|| {
            for _ in 0..40 {
                if !HIDDEN_BY_US.load(Ordering::SeqCst) {
                    break;
                }
                win::set_visible(false);
                std::thread::sleep(std::time::Duration::from_millis(500));
            }
        });
        BgStatus { supported: true, running, started: started.into() }
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        BgStatus { supported: false, running: false, started: "not-found".into() }
    }
}

/// "Show Spotify": brings the window back (minimized, without stealing focus).
#[tauri::command]
pub fn spotify_bg_show() -> Result<(), String> {
    HIDDEN_BY_US.store(false, Ordering::SeqCst);
    #[cfg(windows)]
    {
        if win::set_visible(true) == 0 {
            return Err("Spotify isn't running".into());
        }
    }
    Ok(())
}

/// Called when Spyclean exits: never leave Spotify invisible.
pub fn restore_on_exit() {
    if HIDDEN_BY_US.swap(false, Ordering::SeqCst) {
        #[cfg(windows)]
        win::set_visible(true);
    }
}
