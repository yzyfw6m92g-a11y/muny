//! Self-test mode: drive a real build of the app from the command line and collect evidence.
//!
//! With `APP_SELFTEST_DIR=<dir>` set, the app keeps its settings, cache and sheets inside
//! `<dir>` (never touching the user's data), and the UI reads `<dir>/plan.json`: a list of
//! steps such as "open this sheet", "wait for prices", "write every line's result to a file",
//! "snapshot the window". Results land in `<dir>/out`. CI uses the same mode on Windows and
//! macOS runners; `scripts/selftest.mjs` wraps it.
//!
//! Without the variable every command here refuses to do anything.

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewWindow};

pub const ENV: &str = "APP_SELFTEST_DIR";

pub fn dir() -> Option<PathBuf> {
    std::env::var_os(ENV)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

fn out_file(name: &str) -> Result<PathBuf, String> {
    let dir = dir().ok_or("Not in self-test mode")?;
    let plain = !name.is_empty()
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if !plain {
        return Err(format!("Bad output name: {name}"));
    }
    let out = dir.join("out");
    fs::create_dir_all(&out).map_err(|e| e.to_string())?;
    Ok(out.join(name))
}

#[tauri::command]
pub fn selftest_plan() -> Option<Value> {
    let text = fs::read_to_string(dir()?.join("plan.json")).ok()?;
    serde_json::from_str(&text).ok()
}

#[tauri::command]
pub fn selftest_write(name: String, text: String) -> Result<(), String> {
    fs::write(out_file(&name)?, text).map_err(|e| e.to_string())
}

/// Save a PNG of the window's web view. Returns false where this is not implemented.
#[tauri::command]
pub async fn selftest_snapshot(window: WebviewWindow, name: String) -> Result<bool, String> {
    let path = out_file(&name)?;
    match snapshot_png(&window)? {
        Some(png) => {
            fs::write(path, png).map_err(|e| e.to_string())?;
            Ok(true)
        }
        None => Ok(false),
    }
}

/// Where the native window controls sit, so their placement can be checked without a screenshot.
#[tauri::command]
pub async fn selftest_chrome(window: WebviewWindow) -> Result<Value, String> {
    dir().ok_or("Not in self-test mode")?;
    native_chrome(&window)
}

/// Wait on the Rust side. A web view that is not visible (a locked screen, a CI runner without a
/// display) throttles its own timers to a crawl, which would stall the plan.
#[tauri::command]
pub async fn selftest_sleep(ms: u64) {
    if dir().is_some() {
        tokio::time::sleep(std::time::Duration::from_millis(ms.min(60_000))).await;
    }
}

/// What exists outside the main window: the tray icon, the menu bar, launch at login.
#[tauri::command]
pub async fn selftest_shell(app: AppHandle) -> Result<Value, String> {
    use tauri_plugin_autostart::ManagerExt as _;
    dir().ok_or("Not in self-test mode")?;
    let menus = app.menu().map(|menu| {
        menu.items()
            .unwrap_or_default()
            .iter()
            .filter_map(|item| item.as_submenu().and_then(|sub| sub.text().ok()))
            .collect::<Vec<_>>()
    });
    Ok(json!({
        // Steps that change the machine itself (launch at login) only run on CI runners.
        "ci": std::env::var_os("CI").is_some(),
        "tray": app.tray_by_id("main").is_some(),
        "menus": menus,
        "launchAtLogin": app.autolaunch().is_enabled().ok(),
        "mainVisible": app
            .get_webview_window("main")
            .map(|w| w.is_visible().unwrap_or(false)),
        "quickVisible": app
            .get_webview_window("quick")
            .map(|w| w.is_visible().unwrap_or(false)),
    }))
}

async fn wait_until(mut done: impl FnMut() -> bool, ms: u64) -> bool {
    let end = std::time::Instant::now() + Duration::from_millis(ms);
    while !done() {
        if std::time::Instant::now() >= end {
            return false;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    true
}

/// Use quick entry the way a person does: bring it up, type a calculation, press Enter, and
/// check that the answer is on the clipboard and the window has gone away again.
///
/// Whatever text was on the clipboard before is put back afterwards.
#[tauri::command]
pub async fn selftest_quick(
    app: AppHandle,
    text: String,
    file: String,
    screen: Option<String>,
) -> Result<Value, String> {
    use tauri_plugin_clipboard_manager::ClipboardExt as _;
    let state_file = out_file("quick-state.json")?;
    let picture = out_file(&file)?;
    let _ = fs::remove_file(&state_file);

    crate::desktop::toggle_quick(&app);
    let visible = |app: &AppHandle| {
        app.get_webview_window("quick")
            .is_some_and(|w| w.is_visible().unwrap_or(false))
    };
    let shown = wait_until(|| visible(&app), 10_000).await;
    let window = app
        .get_webview_window("quick")
        .ok_or("The quick-entry window was not created")?;

    // Type into the field, wait for an answer, and write down what the window shows.
    let script = format!(
        r#"(async () => {{
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const input = document.querySelector(".quick-input");
  const out = document.querySelector(".quick-result");
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, {text});
  input.dispatchEvent(new Event("input", {{ bubbles: true }}));
  for (let i = 0; i < 100 && (!out.textContent || out.classList.contains("is-muted")); i++)
    await invoke("selftest_sleep", {{ ms: 100 }});
  await invoke("selftest_write", {{
    name: "quick-state.json",
    text: JSON.stringify({{
      input: input.value,
      result: out.textContent,
      muted: out.classList.contains("is-muted"),
      focused: document.activeElement === input,
      size: [innerWidth, innerHeight],
    }}),
  }});
}})();"#,
        text = serde_json::to_string(&text).map_err(|e| e.to_string())?
    );
    window.eval(script).map_err(|e| e.to_string())?;
    let answered = wait_until(|| state_file.exists(), 15_000).await;
    tokio::time::sleep(Duration::from_millis(150)).await;
    let state: Value = fs::read_to_string(&state_file)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null);
    let pictured = match snapshot_png(&window) {
        Ok(Some(png)) => fs::write(&picture, png).is_ok(),
        _ => false,
    };
    // The whole screen too, to see the pop-up where a user would: over whatever is behind it.
    let on_screen = match screen {
        Some(name) => selftest_screen(name).await.unwrap_or(false),
        None => false,
    };

    // Enter copies the answer and puts the window away.
    let before = app.clipboard().read_text().ok();
    window
        .eval(
            r#"document.querySelector(".quick-input").dispatchEvent(
  new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));"#,
        )
        .map_err(|e| e.to_string())?;
    let hidden = wait_until(|| !visible(&app), 5_000).await;
    let copied = app.clipboard().read_text().ok();
    if let Some(previous) = before {
        let _ = app.clipboard().write_text(previous);
    }
    Ok(json!({
        "shown": shown,
        "answered": answered,
        "state": state,
        "snapshot": pictured,
        "screen": on_screen,
        "copied": copied,
        "hiddenAfterEnter": hidden,
    }))
}

/// Run a PowerShell script without a console window of its own: in a release build one would
/// open in front of the very window being photographed.
#[cfg(target_os = "windows")]
fn quiet_powershell(script: &str) -> std::io::Result<std::process::ExitStatus> {
    use std::os::windows::process::CommandExt as _;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
}

/// Photograph the whole screen, where the system allows it (CI runners do; a Mac that has not
/// granted Screen Recording does not). Returns whether a picture was written.
#[tauri::command]
pub async fn selftest_screen(name: String) -> Result<bool, String> {
    let path = out_file(&name)?;
    let _ = fs::remove_file(&path);
    let target = path.to_string_lossy().to_string();
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("/usr/sbin/screencapture")
        .args(["-x", &target])
        .status();
    #[cfg(target_os = "windows")]
    let status = {
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; \
             $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; \
             $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; \
             $g = [System.Drawing.Graphics]::FromImage($bmp); \
             $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size); \
             $bmp.Save('{}', [System.Drawing.Imaging.ImageFormat]::Png)",
            target.replace('\'', "''")
        );
        quiet_powershell(&script)
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let status: std::io::Result<std::process::ExitStatus> =
        Err(std::io::Error::other("not supported here"));
    let _ = status;
    Ok(fs::metadata(&path).map(|m| m.len() > 0).unwrap_or(false))
}

/// Press a key combination as the keyboard would, to prove that the global shortcut reaches
/// the app from outside it. Windows only: elsewhere synthetic keys need special permission.
#[tauri::command]
pub async fn selftest_press(keys: String) -> Result<bool, String> {
    dir().ok_or("Not in self-test mode")?;
    #[cfg(target_os = "windows")]
    {
        // `keys` is in SendKeys notation, e.g. "^%+{F9}" for Ctrl+Alt+Shift+F9.
        let allowed = keys
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "^%+{}".contains(c));
        if !allowed {
            return Err("Unsupported keys".into());
        }
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms; \
             [System.Windows.Forms.SendKeys]::SendWait('{keys}')"
        );
        let ok = quiet_powershell(&script)
            .map(|s| s.success())
            .unwrap_or(false);
        Ok(ok)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = keys;
        Ok(false)
    }
}

/// Run something that copies to the clipboard and report what it copied. Whatever text was on
/// the clipboard before is put back.
#[tauri::command]
pub async fn selftest_clipboard(app: AppHandle, restore: Option<String>) -> Result<Value, String> {
    use tauri_plugin_clipboard_manager::ClipboardExt as _;
    dir().ok_or("Not in self-test mode")?;
    match restore {
        Some(text) => {
            let _ = app.clipboard().write_text(text);
            Ok(Value::Null)
        }
        None => Ok(json!(app.clipboard().read_text().ok())),
    }
}

#[tauri::command]
pub fn selftest_exit(app: AppHandle, code: i32) {
    if dir().is_some() {
        app.exit(code);
    }
}

/// Keep the page alive when nobody can see it. WebKit suspends pages in windows that are covered
/// or on a locked screen, which would stall a self-test run on an unattended machine.
#[cfg(target_os = "macos")]
pub fn keep_page_awake(window: &WebviewWindow) {
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};
    let _ = window.with_webview(|webview| {
        // SAFETY: the platform web view is an Objective-C object; the selector is only sent
        // when the web view says it understands it.
        unsafe {
            let view = &*(webview.inner() as *const AnyObject);
            let selector = sel!(_setWindowOcclusionDetectionEnabled:);
            let responds: bool = msg_send![view, respondsToSelector: selector];
            if responds {
                let _: () = msg_send![view, _setWindowOcclusionDetectionEnabled: false];
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn keep_page_awake(_window: &WebviewWindow) {}

#[cfg(target_os = "macos")]
fn snapshot_png(window: &WebviewWindow) -> Result<Option<Vec<u8>>, String> {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
    use std::sync::mpsc;

    let (tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();
    window
        .with_webview(move |webview| {
            let Some(mtm) = MainThreadMarker::new() else {
                let _ = tx.send(Err("not on the main thread".into()));
                return;
            };
            let reply = tx.clone();
            let handler = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
                let png = (|| -> Result<Vec<u8>, String> {
                    // SAFETY: WebKit hands the block a valid image or null.
                    let image =
                        unsafe { image.as_ref() }.ok_or("the web view returned no image")?;
                    let tiff = image
                        .TIFFRepresentation()
                        .ok_or("the image has no bitmap data")?;
                    let rep = NSBitmapImageRep::imageRepWithData(&tiff)
                        .ok_or("the bitmap could not be read")?;
                    // SAFETY: an empty property dictionary is valid for PNG output.
                    let data = unsafe {
                        rep.representationUsingType_properties(
                            NSBitmapImageFileType::PNG,
                            &NSDictionary::new(),
                        )
                    }
                    .ok_or("the PNG could not be encoded")?;
                    Ok(data.to_vec())
                })();
                let _ = reply.send(png);
            });
            // SAFETY: on macOS the platform web view is a WKWebView, and this runs on the main thread.
            unsafe {
                let wk = &*(webview.inner() as *const WKWebView);
                let config = WKSnapshotConfiguration::new(mtm);
                config.setAfterScreenUpdates(true);
                wk.takeSnapshotWithConfiguration_completionHandler(Some(&config), &handler);
            }
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(15))
        .map_err(|_| "the snapshot timed out".to_string())?
        .map(Some)
}

#[cfg(not(target_os = "macos"))]
fn snapshot_png(_window: &WebviewWindow) -> Result<Option<Vec<u8>>, String> {
    Ok(None)
}

#[cfg(target_os = "macos")]
fn native_chrome(window: &WebviewWindow) -> Result<Value, String> {
    use objc2_app_kit::{NSWindow, NSWindowButton};
    use std::sync::mpsc;

    let (tx, rx) = mpsc::channel::<Value>();
    window
        .with_webview(move |webview| {
            // SAFETY: `ns_window` is the NSWindow hosting the web view; this runs on the main thread.
            let ns_window = unsafe { &*(webview.ns_window() as *const NSWindow) };
            let frame = ns_window.frame();
            let mut buttons = Vec::new();
            for kind in [
                NSWindowButton::CloseButton,
                NSWindowButton::MiniaturizeButton,
                NSWindowButton::ZoomButton,
            ] {
                if let Some(button) = ns_window.standardWindowButton(kind) {
                    // Window coordinates have their origin at the bottom left.
                    let rect = button.convertRect_toView(button.bounds(), None);
                    buttons.push(json!({
                        "left": rect.origin.x,
                        "top": frame.size.height - rect.origin.y - rect.size.height,
                        "width": rect.size.width,
                        "height": rect.size.height,
                    }));
                }
            }
            let _ = tx.send(json!({
                "window": { "width": frame.size.width, "height": frame.size.height },
                "trafficLights": buttons,
            }));
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(5))
        .map_err(|_| "no reply from the window".to_string())
}

#[cfg(not(target_os = "macos"))]
fn native_chrome(_window: &WebviewWindow) -> Result<Value, String> {
    Ok(Value::Null)
}
