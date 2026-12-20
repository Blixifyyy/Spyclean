//! Local music: folders the user adds, scanned for audio files with their tags.
//!
//! Files play in the interface through Tauri's asset protocol. Its scope starts
//! empty: only folders the user adds, and files they open or drop, are allowed,
//! so the page can't read anything else on the disk.

use base64::{engine::general_purpose::STANDARD, Engine};
use lofty::prelude::*;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const AUDIO_EXTS: [&str; 10] = ["mp3", "flac", "wav", "m4a", "aac", "ogg", "oga", "opus", "wma", "alac"];
/// Formats the Windows web engine can't decode.
const UNSUPPORTED_EXTS: [&str; 2] = ["wma", "alac"];
const MAX_DEPTH: usize = 16;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LocalTrack {
    path: String,
    title: String,
    artist: String,
    album: String,
    album_artist: String,
    track_no: u32,
    disc_no: u32,
    duration_ms: u64,
    ext: String,
    /// Read from the file, for the quality badge (0 when unknown; missing in older caches).
    #[serde(default)]
    sample_rate: u32,
    #[serde(default)]
    bit_depth: u8,
    #[serde(default)]
    bitrate_kbps: u32,
    /// False for files the player can't decode (WMA, Apple Lossless).
    supported: bool,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Library {
    folders: Vec<String>,
    tracks: Vec<LocalTrack>,
}

fn library_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("local_library.json"))
}

fn load(app: &AppHandle) -> Library {
    library_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save(app: &AppHandle, lib: &Library) -> Result<(), String> {
    fs::write(library_path(app)?, serde_json::to_string(lib).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXTS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Lets the interface read files in this folder (and below) through the asset protocol.
fn allow_dir(app: &AppHandle, dir: &Path) {
    let _ = app.asset_protocol_scope().allow_directory(dir, true);
}
fn allow_file(app: &AppHandle, file: &Path) {
    let _ = app.asset_protocol_scope().allow_file(file);
}

/// Called at startup: re-allow the folders saved last time.
pub fn restore_scope(app: &AppHandle) {
    for f in load(app).folders {
        allow_dir(app, Path::new(&f));
    }
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > MAX_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue; // avoid loops
        }
        if ft.is_dir() {
            walk(&path, depth + 1, out);
        } else if ft.is_file() && is_audio(&path) {
            out.push(path);
        }
    }
}

fn file_stem(path: &Path) -> String {
    path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Reads tags; falls back to the file and folder names when there are none.
fn read_track(path: &Path) -> LocalTrack {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let folder = path.parent().and_then(|p| p.file_name()).map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let mut t = LocalTrack {
        path: path.display().to_string(),
        title: file_stem(path),
        artist: String::new(),
        album: folder,
        album_artist: String::new(),
        track_no: 0,
        disc_no: 0,
        duration_ms: 0,
        supported: !UNSUPPORTED_EXTS.contains(&ext.as_str()),
        ext: ext.clone(),
        sample_rate: 0,
        bit_depth: 0,
        bitrate_kbps: 0,
    };
    let Ok(tagged) = lofty::read_from_path(path) else { return t };
    let props = tagged.properties();
    t.duration_ms = props.duration().as_millis() as u64;
    t.sample_rate = props.sample_rate().unwrap_or(0);
    t.bit_depth = props.bit_depth().unwrap_or(0);
    t.bitrate_kbps = props.audio_bitrate().unwrap_or(0);
    if ext == "m4a" && is_alac(path) {
        t.supported = false;
    }
    if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
        if let Some(v) = tag.title().filter(|v| !v.trim().is_empty()) { t.title = v.into_owned(); }
        if let Some(v) = tag.artist() { t.artist = v.into_owned(); }
        if let Some(v) = tag.album().filter(|v| !v.trim().is_empty()) { t.album = v.into_owned(); }
        if let Some(v) = tag.get_string(ItemKey::AlbumArtist) { t.album_artist = v.to_string(); }
        t.track_no = tag.track().unwrap_or(0);
        t.disc_no = tag.disk().unwrap_or(0);
    }
    t
}

/// Apple Lossless lives in .m4a files too; the web engine can't play it.
fn is_alac(path: &Path) -> bool {
    use lofty::config::ParseOptions;
    use lofty::mp4::{Mp4Codec, Mp4File};
    let Ok(mut f) = fs::File::open(path) else { return false };
    Mp4File::read_from(&mut f, ParseOptions::new().read_tags(false))
        .map(|m| matches!(m.properties().codec(), Some(Mp4Codec::ALAC)))
        .unwrap_or(false)
}

fn scan_paths(paths: &[PathBuf]) -> Vec<LocalTrack> {
    let mut files = Vec::new();
    for p in paths {
        if p.is_dir() {
            walk(p, 0, &mut files);
        } else if p.is_file() && is_audio(p) {
            files.push(p.clone());
        }
    }
    files.sort();
    files.dedup();
    files.iter().map(|f| read_track(f)).collect()
}

// ---------------- commands ----------------

#[tauri::command]
pub fn local_library(app: AppHandle) -> serde_json::Value {
    let lib = load(&app);
    serde_json::json!({ "folders": lib.folders, "tracks": lib.tracks })
}

/// Opens a folder picker; returns the folder added, or null if cancelled.
#[tauri::command]
pub async fn local_add_folder(app: AppHandle) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Add a music folder").blocking_pick_folder();
    let Some(folder) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let folder_s = folder.display().to_string();
    let mut lib = load(&app);
    if !lib.folders.contains(&folder_s) {
        lib.folders.push(folder_s.clone());
        save(&app, &lib)?;
    }
    allow_dir(&app, &folder);
    Ok(Some(folder_s))
}

#[tauri::command]
pub fn local_remove_folder(app: AppHandle, folder: String) -> Result<(), String> {
    let mut lib = load(&app);
    lib.folders.retain(|f| f != &folder);
    let prefix = PathBuf::from(&folder);
    lib.tracks.retain(|t| !Path::new(&t.path).starts_with(&prefix));
    let _ = app.asset_protocol_scope().forbid_directory(&prefix, true);
    save(&app, &lib)
}

/// Rescans every saved folder and caches the result.
#[tauri::command]
pub async fn local_scan(app: AppHandle) -> Result<Vec<LocalTrack>, String> {
    let mut lib = load(&app);
    let folders: Vec<PathBuf> = lib.folders.iter().map(PathBuf::from).collect();
    for f in &folders {
        allow_dir(&app, f);
    }
    let tracks = tauri::async_runtime::spawn_blocking(move || scan_paths(&folders))
        .await
        .map_err(|e| e.to_string())?;
    lib.tracks = tracks.clone();
    save(&app, &lib)?;
    Ok(tracks)
}

/// "Open files…": pick audio files to play now (not added to the library).
#[tauri::command]
pub async fn local_open_files(app: AppHandle) -> Result<Vec<LocalTrack>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Open audio files")
        .add_filter("Audio", &AUDIO_EXTS)
        .blocking_pick_files()
        .unwrap_or_default();
    let paths: Vec<PathBuf> = picked.into_iter().filter_map(|p| p.into_path().ok()).collect();
    for p in &paths {
        allow_file(&app, p);
    }
    tauri::async_runtime::spawn_blocking(move || scan_paths(&paths)).await.map_err(|e| e.to_string())
}

/// Files or folders dropped on the window.
#[tauri::command]
pub async fn local_tracks_for_paths(app: AppHandle, paths: Vec<String>) -> Result<Vec<LocalTrack>, String> {
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    for p in &paths {
        if p.is_dir() { allow_dir(&app, p) } else { allow_file(&app, p) }
    }
    tauri::async_runtime::spawn_blocking(move || scan_paths(&paths)).await.map_err(|e| e.to_string())
}

/// The file's embedded cover art as a data: URL, if it has one.
#[tauri::command]
pub async fn local_cover(path: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let tagged = lofty::read_from_path(&path).ok()?;
        let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
        let pic = tag.pictures().first()?;
        let mime = pic.mime_type().map(|m| m.as_str().to_string()).unwrap_or_else(|| "image/jpeg".into());
        Some(format!("data:{mime};base64,{}", STANDARD.encode(pic.data())))
    })
    .await
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn untagged_file_uses_names() {
        let dir = std::env::temp_dir().join(format!("spyclean-local-{}", std::process::id())).join("My Album");
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("01 Song Name.mp3");
        fs::write(&f, b"not really audio").unwrap();
        fs::write(dir.join("cover.jpg"), b"x").unwrap();
        fs::write(dir.join("song.wma"), b"x").unwrap();
        let tracks = scan_paths(&[dir.parent().unwrap().to_path_buf()]);
        assert_eq!(tracks.len(), 2, "cover.jpg is skipped");
        let mp3 = tracks.iter().find(|t| t.ext == "mp3").unwrap();
        assert_eq!(mp3.title, "01 Song Name");
        assert_eq!(mp3.album, "My Album");
        assert!(mp3.supported);
        assert!(!tracks.iter().find(|t| t.ext == "wma").unwrap().supported);
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }
}
