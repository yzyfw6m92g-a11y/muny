//! Self-test mode: drive a real build of the app from the command line and collect evidence.
//!
//! With `APP_SELFTEST_DIR=<dir>` set, the app keeps its settings, cache and sheets inside
//! `<dir>` (never touching the user's data), and the UI reads `<dir>/plan.json`: a list of
//! steps such as "open this sheet", "wait for prices", "write every line's result to a file",
//! "snapshot the window". Results land in `<dir>/out`. CI uses the same mode on Windows and
//! macOS runners; `scripts/selftest.mjs` wraps it.
//!
//! Without the variable every command here refuses to do anything.

use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, WebviewWindow};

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
    use std::time::Duration;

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
    use serde_json::json;
    use std::sync::mpsc;
    use std::time::Duration;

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
