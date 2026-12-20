//! The equalizer (via Equalizer APO) was removed in 1.7.0. This only undoes what it
//! added to Equalizer APO: our own `spyclean.txt` and the `Include: spyclean.txt`
//! line in `config.txt`. Nothing else in Equalizer APO's settings is touched.

use std::path::{Path, PathBuf};

const OUR_FILE: &str = "spyclean.txt";
const INCLUDE_LINE: &str = "Include: spyclean.txt";

#[cfg(windows)]
fn config_dir() -> Option<PathBuf> {
    use winreg::{enums::*, RegKey};
    RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey_with_flags("SOFTWARE\\EqualizerAPO", KEY_READ | KEY_WOW64_64KEY)
        .and_then(|k| k.get_value::<String, _>("ConfigPath"))
        .ok()
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("ProgramFiles").map(|p| PathBuf::from(p).join("EqualizerAPO").join("config")))
        .filter(|d| d.is_dir())
}

#[cfg(not(windows))]
fn config_dir() -> Option<PathBuf> {
    None
}

fn clean(dir: &Path) -> std::io::Result<()> {
    let ours = dir.join(OUR_FILE);
    if ours.exists() {
        std::fs::remove_file(ours)?;
    }
    let main = dir.join("config.txt");
    if let Ok(text) = std::fs::read_to_string(&main) {
        if text.lines().any(|l| l.trim().eq_ignore_ascii_case(INCLUDE_LINE)) {
            let kept: Vec<&str> = text.lines().filter(|l| !l.trim().eq_ignore_ascii_case(INCLUDE_LINE)).collect();
            let mut out = kept.join("\n");
            if text.ends_with('\n') && !out.is_empty() {
                out.push('\n');
            }
            std::fs::write(&main, out)?;
        }
    }
    Ok(())
}

/// Best effort; any error (e.g. no permission) is ignored.
pub fn remove_leftovers() {
    if let Some(dir) = config_dir() {
        let _ = clean(&dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_only_what_spyclean_added() {
        let dir = std::env::temp_dir().join(format!("spyclean-eq-clean-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("config.txt"), "Preamp: -2 dB\nInclude: spyclean.txt\nDevice: Speakers\n").unwrap();
        std::fs::write(dir.join(OUR_FILE), "GraphicEQ: 31 3").unwrap();
        clean(&dir).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("config.txt")).unwrap(), "Preamp: -2 dB\nDevice: Speakers\n");
        assert!(!dir.join(OUR_FILE).exists());
        clean(&dir).unwrap(); // running again is harmless
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
