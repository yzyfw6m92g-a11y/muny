//! Sheets are plain UTF-8 `.txt` files in one folder, so that any sync service can carry them.

use crate::shell::{self, AppState};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const EXTENSION: &str = "txt";
/// Which sheets are pinned. Kept beside the sheets so that it syncs with them.
const META_FILE: &str = ".sheets.json";

#[derive(Serialize)]
pub struct DocMeta {
    name: String,
    /// Last modified, epoch milliseconds.
    modified: u64,
    pinned: bool,
}

#[derive(Serialize)]
pub struct SearchHit {
    name: String,
    line: usize,
    text: String,
}

#[derive(Serialize, Deserialize, Default)]
struct Meta {
    #[serde(default)]
    pinned: Vec<String>,
}

type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// The folder sheets live in: the user's choice, or `<home>/<app name>`.
pub fn folder(app: &AppHandle) -> PathBuf {
    if let Some(test) = crate::selftest::dir() {
        return test.join("sheets");
    }
    if let Some(custom) = app
        .state::<AppState>()
        .config
        .lock()
        .unwrap()
        .docs_folder
        .clone()
    {
        return PathBuf::from(custom);
    }
    let home = app.path().home_dir().unwrap_or_else(|_| PathBuf::from("."));
    home.join(shell::app_name(app))
}

fn ensure_folder(app: &AppHandle) -> CmdResult<PathBuf> {
    let dir = folder(app);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Can't use the sheets folder {}: {e}", dir.display()))?;
    Ok(dir)
}

/// A sheet name is a file name: nothing that could leave the folder or upset a file system.
fn check_name(name: &str) -> CmdResult<()> {
    const RESERVED: [&str; 22] = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    let bad_char = |c: char| {
        matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control()
    };
    if name.trim().is_empty()
        || name != name.trim()
        || name.chars().count() > 120
        || name.starts_with('.')
        || name.ends_with('.')
        || name.chars().any(bad_char)
        || RESERVED.contains(&name.to_ascii_uppercase().as_str())
    {
        return Err(format!("“{name}” can't be used as a sheet name"));
    }
    Ok(())
}

fn path_of(dir: &Path, name: &str) -> CmdResult<PathBuf> {
    check_name(name)?;
    Ok(dir.join(format!("{name}.{EXTENSION}")))
}

fn read_meta(dir: &Path) -> Meta {
    fs::read_to_string(dir.join(META_FILE))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_meta(dir: &Path, meta: &Meta) -> CmdResult<()> {
    write_atomic(
        &dir.join(META_FILE),
        &serde_json::to_string_pretty(meta).map_err(err)?,
    )
}

/// Write through a temporary file so that a crash never leaves half a sheet behind.
pub fn write_atomic(path: &Path, text: &str) -> CmdResult<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, text).map_err(err)?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        err(e)
    })
}

fn sheet_names(dir: &Path) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_sheet = path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case(EXTENSION));
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if !is_sheet || stem.starts_with('.') || !path.is_file() {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as u64);
        out.push((stem.to_string(), modified));
    }
    out
}

#[tauri::command]
pub fn docs_folder(app: AppHandle) -> String {
    folder(&app).to_string_lossy().into_owned()
}

/// Ask for a new sheets folder. Existing sheets stay where they are; the app simply looks elsewhere.
#[tauri::command]
pub async fn docs_choose_folder(app: AppHandle) -> CmdResult<Option<String>> {
    let start = folder(&app);
    let picked = app
        .dialog()
        .file()
        .set_title("Choose a folder for your sheets")
        .set_directory(start)
        .blocking_pick_folder();
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err)?;
    let text = path.to_string_lossy().into_owned();
    {
        let state = app.state::<AppState>();
        let mut config = state.config.lock().unwrap();
        config.docs_folder = Some(text.clone());
        shell::save_config(&app, &config)?;
    }
    Ok(Some(text))
}

#[tauri::command]
pub fn docs_list(app: AppHandle) -> CmdResult<Vec<DocMeta>> {
    let dir = ensure_folder(&app)?;
    let meta = read_meta(&dir);
    Ok(sheet_names(&dir)
        .into_iter()
        .map(|(name, modified)| DocMeta {
            pinned: meta.pinned.contains(&name),
            name,
            modified,
        })
        .collect())
}

#[tauri::command]
pub fn docs_read(app: AppHandle, name: String) -> CmdResult<String> {
    let path = path_of(&folder(&app), &name)?;
    let bytes = fs::read(&path).map_err(|e| format!("Can't read “{name}”: {e}"))?;
    // A sheet edited elsewhere may carry a byte-order mark or Windows line endings.
    let text = String::from_utf8_lossy(&bytes);
    Ok(text.trim_start_matches('\u{feff}').replace("\r\n", "\n"))
}

#[tauri::command]
pub fn docs_write(app: AppHandle, name: String, text: String) -> CmdResult<()> {
    let dir = ensure_folder(&app)?;
    write_atomic(&path_of(&dir, &name)?, &text).map_err(|e| format!("Can't save “{name}”: {e}"))
}

#[tauri::command]
pub fn docs_rename(app: AppHandle, from: String, to: String) -> CmdResult<()> {
    let dir = ensure_folder(&app)?;
    let source = path_of(&dir, &from)?;
    let target = path_of(&dir, &to)?;
    // Renaming only the capitalisation is fine; clobbering another sheet is not.
    if target.exists() && !from.eq_ignore_ascii_case(&to) {
        return Err(format!("A sheet named “{to}” already exists"));
    }
    fs::rename(&source, &target).map_err(|e| format!("Can't rename “{from}”: {e}"))?;
    let mut meta = read_meta(&dir);
    if let Some(slot) = meta.pinned.iter_mut().find(|n| **n == from) {
        *slot = to;
        write_meta(&dir, &meta)?;
    }
    Ok(())
}

/// Deleting moves the file to the system trash, so a slip can be undone.
#[tauri::command]
pub fn docs_delete(app: AppHandle, name: String) -> CmdResult<()> {
    let dir = folder(&app);
    let path = path_of(&dir, &name)?;
    if path.exists() {
        // A self-test's sheets are its own; they do not belong in the user's trash.
        let removed = if crate::selftest::dir().is_some() {
            fs::remove_file(&path).map_err(|e| e.to_string())
        } else {
            trash::delete(&path)
                .map_err(|e| e.to_string())
                .or_else(|_| fs::remove_file(&path).map_err(|e| e.to_string()))
        };
        removed.map_err(|e| format!("Can't delete “{name}”: {e}"))?;
    }
    let mut meta = read_meta(&dir);
    if meta.pinned.contains(&name) {
        meta.pinned.retain(|n| *n != name);
        write_meta(&dir, &meta)?;
    }
    Ok(())
}

#[tauri::command]
pub fn docs_set_pinned(app: AppHandle, name: String, pinned: bool) -> CmdResult<()> {
    check_name(&name)?;
    let dir = ensure_folder(&app)?;
    let mut meta = read_meta(&dir);
    meta.pinned.retain(|n| *n != name);
    if pinned {
        meta.pinned.push(name);
    }
    write_meta(&dir, &meta)
}

/// Case-insensitive search through the text of every sheet.
#[tauri::command]
pub fn docs_search(app: AppHandle, query: String) -> Vec<SearchHit> {
    let needle = query.trim().to_lowercase();
    let mut hits = Vec::new();
    if needle.is_empty() {
        return hits;
    }
    let dir = folder(&app);
    let mut names = sheet_names(&dir);
    names.sort();
    for (name, _) in names {
        let Ok(text) = fs::read_to_string(dir.join(format!("{name}.{EXTENSION}"))) else {
            continue;
        };
        for (line, content) in text.lines().enumerate() {
            if content.to_lowercase().contains(&needle) {
                hits.push(SearchHit {
                    name: name.clone(),
                    line,
                    text: content.chars().take(200).collect(),
                });
                if hits.len() >= 200 {
                    return hits;
                }
            }
        }
    }
    hits
}

#[tauri::command]
pub fn docs_reveal(app: AppHandle) -> CmdResult<()> {
    let dir = ensure_folder(&app)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_cannot_escape_the_folder() {
        for bad in [
            "",
            " ",
            "../x",
            "a/b",
            "a\\b",
            ".hidden",
            "x.",
            "CON",
            "nul",
            "a:b",
            "tab\there",
            " padded ",
        ] {
            assert!(check_name(bad).is_err(), "{bad:?} should be rejected");
        }
        for good in ["Trip to Lisbon", "Budget 2026", "Übersicht", "日本", "a.b"] {
            assert!(check_name(good).is_ok(), "{good:?} should be accepted");
        }
    }

    #[test]
    fn atomic_write_replaces_the_file() {
        let dir = std::env::temp_dir().join(format!("sheets-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.txt");
        write_atomic(&path, "one").unwrap();
        write_atomic(&path, "two").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "two");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }
}
