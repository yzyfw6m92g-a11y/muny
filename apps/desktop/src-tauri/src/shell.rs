//! App-wide state and the small commands that do not belong to a feature of their own.

use crate::docs::write_atomic;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Settings the shell itself needs. The UI's own settings are a separate, opaque file.
#[derive(Serialize, Deserialize, Default, Clone)]
pub struct Config {
    #[serde(default)]
    pub docs_folder: Option<String>,
}

#[derive(Default)]
pub struct AppState {
    pub config: Mutex<Config>,
    /// Closing the main window hides it instead of quitting.
    pub keep_running: AtomicBool,
    /// An update that has been found and not yet installed.
    pub update: Mutex<Option<tauri_plugin_updater::Update>>,
    /// The main window's page has reported in (or been given up on) since the window was made.
    pub main_presented: AtomicBool,
}

/// Passed by the login item so that the app starts in the menu bar / tray without a window.
pub const HIDDEN_FLAG: &str = "--hidden";

pub fn started_hidden() -> bool {
    std::env::args().any(|arg| arg == HIDDEN_FLAG)
}

/// The product name from the bundle configuration; the single place the name comes from.
pub fn app_name(app: &AppHandle) -> String {
    app.config()
        .product_name
        .clone()
        .unwrap_or_else(|| app.package_info().name.clone())
}

/// Where settings live. In self-test mode everything stays inside the test folder.
pub fn config_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    let dir = match crate::selftest::dir() {
        Some(test) => test.join("config"),
        None => app.path().app_config_dir().map_err(err)?,
    };
    fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir)
}

pub fn load_config(app: &AppHandle) -> Config {
    config_dir(app)
        .ok()
        .and_then(|dir| fs::read_to_string(dir.join("shell.json")).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn save_config(app: &AppHandle, config: &Config) -> CmdResult<()> {
    let text = serde_json::to_string_pretty(config).map_err(err)?;
    write_atomic(&config_dir(app)?.join("shell.json"), &text)
}

#[tauri::command]
pub fn settings_load(app: AppHandle) -> Value {
    config_dir(&app)
        .ok()
        .and_then(|dir| fs::read_to_string(dir.join("settings.json")).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null)
}

#[tauri::command]
pub fn settings_save(app: AppHandle, settings: Value) -> CmdResult<()> {
    let text = serde_json::to_string_pretty(&settings).map_err(err)?;
    write_atomic(&config_dir(&app)?.join("settings.json"), &text)?;
    crate::desktop::apply_settings(&app, &settings, false);
    Ok(())
}

#[tauri::command]
pub fn copy_text(app: AppHandle, text: String) -> CmdResult<()> {
    app.clipboard().write_text(text).map_err(err)
}

#[derive(Deserialize)]
pub struct SaveFilter {
    name: String,
    extensions: Vec<String>,
}

/// Ask where to save an exported sheet, then write it. Returns false when the user cancels.
#[tauri::command]
pub async fn save_file(
    app: AppHandle,
    suggested_name: String,
    filters: Vec<SaveFilter>,
    text: Option<String>,
    bytes: Option<Vec<u8>>,
) -> CmdResult<bool> {
    let data = match (text, bytes) {
        (Some(text), _) => text.into_bytes(),
        (None, Some(bytes)) => bytes,
        (None, None) => return Err("Nothing to save".into()),
    };
    // A self-test has nobody to answer a dialog: exports go to its output folder.
    if let Some(test) = crate::selftest::dir() {
        let name: String = suggested_name
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let dir = test.join("out").join("exports");
        fs::create_dir_all(&dir).map_err(err)?;
        fs::write(dir.join(name), data).map_err(err)?;
        return Ok(true);
    }
    let mut dialog = app.dialog().file().set_file_name(suggested_name);
    if let Ok(documents) = app.path().document_dir() {
        dialog = dialog.set_directory(documents);
    }
    for filter in &filters {
        let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(&filter.name, &extensions);
    }
    let Some(target) = dialog.blocking_save_file() else {
        return Ok(false);
    };
    let path = target.into_path().map_err(err)?;
    fs::write(&path, data).map_err(|e| format!("Can't save {}: {e}", path.display()))?;
    Ok(true)
}

/// Open a link in the user's browser. Only web and mail links are allowed.
#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> CmdResult<()> {
    let allowed = ["https://", "http://", "mailto:"]
        .iter()
        .any(|scheme| url.starts_with(scheme));
    if !allowed {
        return Err("Only web links can be opened".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(err)
}

/// A window's page has painted its first frame, so it can appear without a flash of nothing.
#[tauri::command]
pub fn window_ready(window: WebviewWindow) {
    match window.label() {
        // Started at login: stay in the menu bar / tray until asked for.
        "main" => {
            let state = window.state::<AppState>();
            state.main_presented.store(true, Ordering::SeqCst);
            // Started at login: stay in the menu bar / tray until asked for.
            if !started_hidden() {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        "quick" => crate::desktop::present_quick(&window),
        _ => {}
    }
}

#[tauri::command]
pub fn show_main(app: AppHandle) {
    crate::show_main_window(&app);
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
}
