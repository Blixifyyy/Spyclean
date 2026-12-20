//! Self-updater: checks this repo's GitHub Releases for a newer build,
//! downloads the installer, verifies its SHA-256 against the release's
//! checksums.txt, runs it silently (no installer window) and restarts Spyclean.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

const LATEST_RELEASE: &str = "https://api.github.com/repos/Blixifyyy/Spyclean/releases/latest";
const USER_AGENT: &str = "Spyclean-Updater";

/// Build number baked in by CI (GitHub run number); 0 for local builds.
fn current_build() -> u64 {
    option_env!("SPYCLEAN_BUILD").and_then(|b| b.parse().ok()).unwrap_or(0)
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    assets: Vec<Asset>,
}

#[derive(Deserialize, Clone)]
struct Asset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    available: bool,
    current: String,
    latest: String,
    release_url: String,
    notes: String,
    size: u64,
    /// True when this copy is the portable .exe, which the installer can't replace.
    portable: bool,
}

/// "v1.2.0-build.17" -> (1.2.0, 17)
fn parse_tag(tag: &str) -> Option<(semver::Version, u64)> {
    let t = tag.trim_start_matches('v');
    let (ver, build) = match t.split_once("-build.") {
        Some((v, b)) => (v, b.parse().unwrap_or(0)),
        None => (t, 0),
    };
    Some((semver::Version::parse(ver).ok()?, build))
}

fn is_portable() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()))
        .map(|n| n.contains("portable"))
        .unwrap_or(false)
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent(USER_AGENT).build().map_err(|e| e.to_string())
}

async fn latest_release() -> Result<Release, String> {
    let res = client()?
        .get(LATEST_RELEASE)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Couldn't reach GitHub: {e}"))?;
    match res.status().as_u16() {
        200 => res.json().await.map_err(|e| e.to_string()),
        404 => Err("No releases found. If the repo is private, updates can't be checked.".into()),
        403 | 429 => Err("GitHub is rate-limiting update checks. Try again in a while.".into()),
        s => Err(format!("Update check failed ({s})")),
    }
}

fn installer_asset(r: &Release) -> Option<&Asset> {
    r.assets.iter().find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = semver::Version::parse(&app.package_info().version.to_string()).map_err(|e| e.to_string())?;
    let r = latest_release().await?;
    let (latest, build) = parse_tag(&r.tag_name).ok_or("Couldn't read the latest release's version")?;
    let newer = (latest.clone(), build) > (current.clone(), current_build());
    let asset = installer_asset(&r);
    Ok(UpdateInfo {
        available: newer && asset.is_some(),
        current: format!("{current} (build {})", current_build()),
        latest: format!("{latest} (build {build})"),
        release_url: r.html_url.clone(),
        notes: r.body.clone().unwrap_or_default(),
        size: asset.map(|a| a.size).unwrap_or(0),
        portable: is_portable(),
    })
}

#[derive(Clone, Serialize)]
struct Progress {
    downloaded: u64,
    total: u64,
}

#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let r = latest_release().await?;
    let asset = installer_asset(&r).cloned().ok_or("The latest release has no installer")?;

    // Expected hash from checksums.txt ("<sha256>  <file name>" per line).
    let checksums = match r.assets.iter().find(|a| a.name == "checksums.txt") {
        Some(c) => client()?
            .get(&c.browser_download_url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .text()
            .await
            .map_err(|e| e.to_string())?,
        None => return Err("The latest release has no checksums.txt, so the download can't be verified".into()),
    };
    let expected = checksums
        .lines()
        .filter_map(|l| l.split_once(char::is_whitespace))
        .find(|(_, name)| name.trim().trim_start_matches('*') == asset.name)
        .map(|(h, _)| h.trim().to_lowercase())
        .ok_or("checksums.txt doesn't list the installer")?;

    // Download with progress.
    let path = std::env::temp_dir().join(&asset.name);
    let mut res = client()?
        .get(&asset.browser_download_url)
        .send()
        .await
        .map_err(|e| format!("Download failed: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Download failed: {e}"))?;
    let total = res.content_length().unwrap_or(asset.size);
    let mut file = tokio::fs::File::create(&path).await.map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    while let Some(chunk) = res.chunk().await.map_err(|e| format!("Download failed: {e}"))? {
        hasher.update(&chunk);
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;
        let _ = app.emit("update-progress", Progress { downloaded, total });
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);

    let actual = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    if actual != expected {
        let _ = std::fs::remove_file(&path);
        return Err("The downloaded update didn't match its checksum, so it wasn't installed.".into());
    }

    launch_installer(&path)?;
    // Give the installer a moment to start, then quit so files can be replaced.
    tokio::time::sleep(std::time::Duration::from_millis(800)).await;
    app.exit(0);
    Ok(())
}

/// Runs the NSIS installer silently (`/S`: no window, no questions),
/// waits for it, then starts the updated Spyclean.
#[cfg(windows)]
fn launch_installer(installer: &std::path::Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let script = format!(
        "Start-Process -FilePath '{}' -ArgumentList '/S' -Wait; Start-Process -FilePath '{}'",
        installer.display().to_string().replace('\'', "''"),
        exe.display().to_string().replace('\'', "''"),
    );
    std::process::Command::new("powershell")
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Couldn't start the installer: {e}"))?;
    Ok(())
}

#[cfg(not(windows))]
fn launch_installer(installer: &std::path::Path) -> Result<(), String> {
    Err(format!("Automatic install is only supported on Windows. The update was saved to {}", installer.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tags() {
        assert_eq!(parse_tag("v1.2.0-build.17"), Some((semver::Version::new(1, 2, 0), 17)));
        assert_eq!(parse_tag("v1.1.0"), Some((semver::Version::new(1, 1, 0), 0)));
        assert_eq!(parse_tag("winui-v1.1.0-build.2"), None);
    }

    #[test]
    fn newer_build_of_same_version_is_an_update() {
        let a = (semver::Version::new(1, 2, 0), 18);
        let b = (semver::Version::new(1, 2, 0), 17);
        assert!(a > b);
        assert!((semver::Version::new(1, 3, 0), 1) > b);
    }
}
