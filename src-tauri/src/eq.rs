//! Equalizer via Equalizer APO (free, open-source, system-wide EQ for Windows).
//!
//! Spyclean can't process Spotify's audio itself (it's DRM-protected, and in
//! remote mode it plays in the Spotify app). Equalizer APO filters everything
//! Windows plays, so Spyclean writes its settings to `spyclean.txt` in Equalizer
//! APO's config folder and adds `Include: spyclean.txt` to `config.txt` once.
//! Equalizer APO picks changes up within about a second.

use serde::Serialize;
use std::path::{Path, PathBuf};

pub const BANDS_HZ: [u32; 10] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const OUR_FILE: &str = "spyclean.txt";
const INCLUDE_LINE: &str = "Include: spyclean.txt";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EqStatus {
    supported: bool,
    installed: bool,
    config_dir: Option<String>,
    bands: Vec<u32>,
}

/// The text of spyclean.txt for these settings.
pub fn config_text(enabled: bool, gains: &[f32]) -> String {
    let mut out = String::from("# Written by Spyclean (Settings → Equalizer). Changes here are overwritten.\n");
    if !enabled {
        out.push_str("# Equalizer is off.\n");
        return out;
    }
    let gains: Vec<f32> = BANDS_HZ.iter().enumerate()
        .map(|(i, _)| gains.get(i).copied().unwrap_or(0.0).clamp(-12.0, 12.0))
        .collect();
    // Lower the overall level by the biggest boost so boosted bands don't clip.
    let headroom = gains.iter().cloned().fold(0.0_f32, f32::max);
    let preamp = if headroom > 0.0 { -headroom } else { 0.0 }; // avoid printing "-0.0"
    out.push_str(&format!("Preamp: {preamp:.1} dB\n"));
    let points: Vec<String> = BANDS_HZ.iter().zip(&gains).map(|(hz, g)| format!("{hz} {g:.1}")).collect();
    out.push_str(&format!("GraphicEQ: {}\n", points.join("; ")));
    out
}

#[cfg(windows)]
fn config_dir() -> Option<PathBuf> {
    use winreg::{enums::*, RegKey};
    let from_registry = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey_with_flags("SOFTWARE\\EqualizerAPO", KEY_READ | KEY_WOW64_64KEY)
        .and_then(|k| k.get_value::<String, _>("ConfigPath"))
        .ok()
        .map(PathBuf::from);
    from_registry
        .or_else(|| std::env::var_os("ProgramFiles").map(|p| PathBuf::from(p).join("EqualizerAPO").join("config")))
        .filter(|d| d.is_dir())
}

#[cfg(not(windows))]
fn config_dir() -> Option<PathBuf> {
    None
}

#[tauri::command]
pub fn eq_status() -> EqStatus {
    let dir = config_dir();
    EqStatus {
        supported: cfg!(windows),
        installed: dir.is_some(),
        config_dir: dir.map(|d| d.display().to_string()),
        bands: BANDS_HZ.to_vec(),
    }
}

fn write_config(dir: &Path, enabled: bool, gains: &[f32]) -> std::io::Result<()> {
    std::fs::write(dir.join(OUR_FILE), config_text(enabled, gains))?;
    let main = dir.join("config.txt");
    let current = std::fs::read_to_string(&main).unwrap_or_default();
    if !current.lines().any(|l| l.trim().eq_ignore_ascii_case(INCLUDE_LINE)) {
        let mut updated = current;
        if !updated.is_empty() && !updated.ends_with('\n') {
            updated.push('\n');
        }
        updated.push_str(INCLUDE_LINE);
        updated.push('\n');
        std::fs::write(&main, updated)?;
    }
    Ok(())
}

#[tauri::command]
pub fn eq_apply(enabled: bool, gains: Vec<f32>) -> Result<(), String> {
    let dir = config_dir().ok_or("Equalizer APO isn't installed. Get it free from equalizerapo.com, then restart Spyclean.")?;
    write_config(&dir, enabled, &gains).map_err(|e| {
        if e.kind() == std::io::ErrorKind::PermissionDenied {
            format!("Spyclean isn't allowed to change Equalizer APO's settings in {}. Give your user account \"Modify\" permission on that folder (right-click → Properties → Security), then try again.", dir.display())
        } else {
            format!("Couldn't save the equalizer: {e}")
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_graphic_eq_with_headroom() {
        let t = config_text(true, &[6.0, 4.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 2.0, -3.0]);
        assert!(t.contains("Preamp: -6.0 dB"));
        assert!(t.contains("GraphicEQ: 31 6.0; 62 4.0; 125 0.0;"));
        assert!(t.contains("16000 -3.0"));
    }

    #[test]
    fn clamps_and_handles_off() {
        assert!(config_text(true, &[30.0]).contains("31 12.0"));
        assert!(config_text(true, &[-5.0]).contains("Preamp: 0.0 dB")); // cuts need no headroom
        let off = config_text(false, &[6.0]);
        assert!(!off.contains("GraphicEQ") && !off.contains("Preamp"));
    }

    #[test]
    fn adds_include_once_and_keeps_user_config() {
        let dir = std::env::temp_dir().join(format!("spyclean-eq-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("config.txt"), "Preamp: -2 dB\nDevice: Speakers").unwrap();
        write_config(&dir, true, &[3.0; 10]).unwrap();
        write_config(&dir, true, &[1.0; 10]).unwrap();
        let main = std::fs::read_to_string(dir.join("config.txt")).unwrap();
        assert!(main.starts_with("Preamp: -2 dB\nDevice: Speakers\n"));
        assert_eq!(main.matches(INCLUDE_LINE).count(), 1);
        assert!(std::fs::read_to_string(dir.join(OUR_FILE)).unwrap().contains("31 1.0"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
