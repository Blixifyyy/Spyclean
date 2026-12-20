//! Music on the iPhone: Spyclean's own Documents folder ("On My iPhone > Spyclean"
//! in the Files app), scanned for audio files with their tags. Files get there by
//! copying them in with the Files app or Finder, or with Import.
//!
//! Files play in the interface through Tauri's asset protocol, whose scope is only
//! that folder, so the page can't read anything else.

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
/// Formats this device can't decode.
const UNSUPPORTED_EXTS: [&str; 1] = ["wma"];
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

/// Where the music lives: the app's Documents folder on iPhone (shown in the
/// Files app); a "Music" folder in the app's data folder elsewhere (for testing).
fn music_dir(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(mobile)]
    let dir = app.path().document_dir().map_err(|e| e.to_string())?;
    #[cfg(desktop)]
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("Music");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Called at startup: let the interface read the music folder.
pub fn init(app: &AppHandle) {
    if let Ok(dir) = music_dir(app) {
        allow_dir(app, &dir);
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
    // Apple Lossless plays on iPhone (Safari's engine supports it); not in the Windows app.
    if cfg!(desktop) && ext == "m4a" && is_alac(path) {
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
    let folder = music_dir(&app).map(|d| d.display().to_string()).unwrap_or_default();
    serde_json::json!({ "folders": [folder], "tracks": lib.tracks })
}

/// Rescans the music folder and caches the result.
#[tauri::command]
pub async fn local_scan(app: AppHandle) -> Result<Vec<LocalTrack>, String> {
    let dir = music_dir(&app)?;
    allow_dir(&app, &dir);
    let tracks = tauri::async_runtime::spawn_blocking(move || scan_paths(&[dir]))
        .await
        .map_err(|e| e.to_string())?;
    let mut lib = load(&app);
    lib.tracks = tracks.clone();
    save(&app, &lib)?;
    Ok(tracks)
}

/// "Import": pick audio files from anywhere the Files app can reach (iCloud Drive,
/// other apps, …) and copy them into the music folder. Returns how many were added.
#[tauri::command]
pub async fn local_import(app: AppHandle) -> Result<usize, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("Import music")
        .add_filter("Audio", &AUDIO_EXTS)
        .pick_files(move |files| {
            let _ = tx.send(files.unwrap_or_default());
        });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or_default())
        .await
        .map_err(|e| e.to_string())?;
    let dir = music_dir(&app)?;
    let mut added = 0;
    for f in picked {
        let Ok(src) = f.into_path() else { continue };
        if !is_audio(&src) {
            continue;
        }
        let dest = unique_name(&dir, &src);
        if fs::copy(&src, &dest).is_ok() {
            added += 1;
        }
    }
    Ok(added)
}

/// "Song.mp3", then "Song (2).mp3", … so imports never overwrite a file.
fn unique_name(dir: &Path, src: &Path) -> PathBuf {
    let name = src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Imported".into());
    let first = dir.join(&name);
    if !first.exists() {
        return first;
    }
    let stem = file_stem(src);
    let ext = src.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (2..).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap()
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
    fn imports_never_overwrite() {
        let dir = std::env::temp_dir().join(format!("spyclean-import-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let src = Path::new("/somewhere/Song.mp3");
        assert_eq!(unique_name(&dir, src), dir.join("Song.mp3"));
        fs::write(dir.join("Song.mp3"), b"x").unwrap();
        assert_eq!(unique_name(&dir, src), dir.join("Song (2).mp3"));
        fs::write(dir.join("Song (2).mp3"), b"x").unwrap();
        assert_eq!(unique_name(&dir, src), dir.join("Song (3).mp3"));
        fs::remove_dir_all(&dir).unwrap();
    }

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
