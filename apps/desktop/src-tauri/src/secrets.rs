//! API keys live in the operating system's keychain (macOS Keychain, Windows Credential
//! Manager) and never leave the Rust side: the UI can store a key or ask whether one exists,
//! but it cannot read one back.

use tauri::AppHandle;

/// The secrets the app knows about. Anything else is refused.
pub const KNOWN: [&str; 4] = ["anthropic", "finnhub", "twelvedata", "alphavantage"];

fn check(name: &str) -> Result<(), String> {
    if KNOWN.contains(&name) {
        Ok(())
    } else {
        Err(format!("Unknown secret: {name}"))
    }
}

fn entry(app: &AppHandle, name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(&app.config().identifier, name).map_err(|e| e.to_string())
}

/// In self-test mode keys come from the environment, so that tests never touch the real keychain.
fn test_key(name: &str) -> Option<Option<String>> {
    crate::selftest::dir()?;
    let var = format!("APP_SELFTEST_KEY_{}", name.to_ascii_uppercase());
    Some(std::env::var(var).ok().filter(|v| !v.trim().is_empty()))
}

/// The stored key, if any. Only ever called from Rust code that is about to make a request.
pub fn get(app: &AppHandle, name: &str) -> Option<String> {
    check(name).ok()?;
    if let Some(from_env) = test_key(name) {
        return from_env;
    }
    match entry(app, name).ok()?.get_password() {
        Ok(value) if !value.trim().is_empty() => Some(value),
        _ => None,
    }
}

#[tauri::command]
pub fn secret_exists(app: AppHandle, name: String) -> bool {
    get(&app, &name).is_some()
}

/// Store a key, or remove it when `value` is empty.
#[tauri::command]
pub fn secret_set(app: AppHandle, name: String, value: Option<String>) -> Result<(), String> {
    check(&name)?;
    if crate::selftest::dir().is_some() {
        return Err("Keys can't be changed in self-test mode".into());
    }
    let entry = entry(&app, &name)?;
    match value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
    {
        Some(value) => entry
            .set_password(&value)
            .map_err(|e| format!("The key could not be saved: {e}")),
        None => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("The key could not be removed: {e}")),
        },
    }
}
