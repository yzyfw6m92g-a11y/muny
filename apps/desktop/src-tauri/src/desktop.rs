//! The parts of the app that live outside its main window: the menu-bar / tray icon, the
//! macOS menu bar, the quick-entry window and its global shortcut, launch at login, and updates.

use crate::shell::{self, AppState};
use serde::Serialize;
use serde_json::json;
use std::sync::atomic::Ordering;
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::TrayIconBuilder;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::GlobalShortcutExt as _;
use tauri_plugin_updater::UpdaterExt as _;

type CmdResult<T> = Result<T, String>;

const QUICK_WIDTH: f64 = 640.0;
const QUICK_HEIGHT: f64 = 88.0;

// ── menus ──────────────────────────────────────────────────────────────────────────────────

/// Tell the main window that a menu item was chosen; the UI owns what it means.
fn send_to_main(app: &AppHandle, id: &str) {
    crate::show_main_window(app);
    let _ = app.emit_to("main", "app-event", json!({ "type": "menu", "id": id }));
}

pub fn on_menu_event(app: &AppHandle, id: &str) {
    match id {
        "tray-quick" => toggle_quick(app),
        "tray-open" => crate::show_main_window(app),
        "tray-quit" => app.exit(0),
        "settings" | "about" | "shortcuts" | "new-sheet" | "check-updates" => send_to_main(app, id),
        _ => {}
    }
}

/// The menu-bar icon on macOS, the notification-area icon on Windows.
pub fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let name = shell::app_name(app);
    let quick = MenuItemBuilder::with_id("tray-quick", "Quick Entry").build(app)?;
    let open = MenuItemBuilder::with_id("tray-open", format!("Open {name}")).build(app)?;
    let quit = MenuItemBuilder::with_id("tray-quit", format!("Quit {name}")).build(app)?;
    let menu = MenuBuilder::new(app)
        .item(&quick)
        .item(&open)
        .separator()
        .item(&quit)
        .build()?;

    // macOS tints a monochrome template to suit the menu bar; Windows shows the coloured tile.
    #[cfg(target_os = "macos")]
    let icon = Image::from_bytes(include_bytes!("../icons/tray-template@2x.png"))?;
    #[cfg(not(target_os = "macos"))]
    let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;

    let builder = TrayIconBuilder::with_id("main")
        .icon(icon)
        .tooltip(&name)
        .menu(&menu)
        // A click opens the menu on macOS, as menu-bar items do; on Windows it opens the app.
        .show_menu_on_left_click(cfg!(target_os = "macos"));
    #[cfg(target_os = "macos")]
    let builder = builder.icon_as_template(true);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.on_tray_icon_event(|tray, event| {
        use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
        if let TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } = event
        {
            crate::show_main_window(tray.app_handle());
        }
    });
    builder.build(app)?;
    Ok(())
}

/// macOS expects a menu bar; it also makes the standard editing shortcuts work in the web view.
#[cfg(target_os = "macos")]
pub fn create_app_menu(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::SubmenuBuilder;
    let name = shell::app_name(app);
    let about = MenuItemBuilder::with_id("about", format!("About {name}")).build(app)?;
    let updates = MenuItemBuilder::with_id("check-updates", "Check for Updates…").build(app)?;
    let settings = MenuItemBuilder::with_id("settings", "Settings…")
        .accelerator("CmdOrCtrl+,")
        .build(app)?;
    let new_sheet = MenuItemBuilder::with_id("new-sheet", "New Sheet")
        .accelerator("CmdOrCtrl+N")
        .build(app)?;
    let shortcuts = MenuItemBuilder::with_id("shortcuts", "Keyboard Shortcuts")
        .accelerator("CmdOrCtrl+/")
        .build(app)?;

    let app_menu = SubmenuBuilder::new(app, &name)
        .item(&about)
        .item(&updates)
        .separator()
        .item(&settings)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&new_sheet)
        .separator()
        .close_window()
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, "View").fullscreen().build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .build()?;
    let help = SubmenuBuilder::new(app, "Help").item(&shortcuts).build()?;
    let menu = MenuBuilder::new(app)
        .items(&[&app_menu, &file, &edit, &view, &window, &help])
        .build()?;
    app.set_menu(menu)?;
    Ok(())
}

// ── quick entry ────────────────────────────────────────────────────────────────────────────

fn create_quick_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, "quick", WebviewUrl::App("quick.html".into()))
        .title(format!("{} quick entry", shell::app_name(app)))
        .inner_size(QUICK_WIDTH, QUICK_HEIGHT)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .visible(false)
        .build()?;
    round_corners(&window);
    if crate::selftest::dir().is_some() {
        crate::selftest::keep_page_awake(&window);
    }
    // It is a pop-up: clicking anywhere else puts it away.
    let handle = window.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Focused(false)) && crate::selftest::dir().is_none() {
            hide_quick(handle.app_handle());
        }
    });
    Ok(window)
}

/// A borderless window is square on macOS. Round the content layer so that the pop-up matches
/// the rounded window Windows 11 gives an undecorated window with a shadow.
#[cfg(target_os = "macos")]
fn round_corners(window: &WebviewWindow) {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSColor, NSWindow};
    let _ = window.with_webview(|webview| {
        // SAFETY: `ns_window` is this window's NSWindow, used on the main thread.
        unsafe {
            let ns_window = &*(webview.ns_window() as *const NSWindow);
            ns_window.setOpaque(false);
            ns_window.setBackgroundColor(Some(&NSColor::clearColor()));
            if let Some(content) = ns_window.contentView() {
                content.setWantsLayer(true);
                let layer: *mut AnyObject = msg_send![&*content, layer];
                if !layer.is_null() {
                    let _: () = msg_send![layer, setCornerRadius: 12.0f64];
                    let _: () = msg_send![layer, setMasksToBounds: true];
                }
            }
            ns_window.invalidateShadow();
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn round_corners(_window: &WebviewWindow) {}

/// Put the pop-up in the upper middle of whichever screen the pointer is on, then show it.
pub fn present_quick(window: &WebviewWindow) {
    let app = window.app_handle();
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let area = monitor.size();
        let origin = monitor.position();
        let x = origin.x as f64 + (area.width as f64 - QUICK_WIDTH * scale) / 2.0;
        let y = origin.y as f64 + area.height as f64 * 0.22;
        let _ = window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
    }
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit("app-event", json!({ "type": "quick-shown" }));
}

pub fn hide_quick(app: &AppHandle) {
    let Some(window) = app.get_webview_window("quick") else {
        return;
    };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    let _ = window.hide();
    // With no other window showing, step aside so that the app you were in is in front again.
    #[cfg(target_os = "macos")]
    {
        let main_showing = app
            .get_webview_window("main")
            .is_some_and(|w| w.is_visible().unwrap_or(false));
        if !main_showing {
            let _ = app.hide();
        }
    }
}

pub fn toggle_quick(app: &AppHandle) {
    match app.get_webview_window("quick") {
        Some(window) if window.is_visible().unwrap_or(false) => hide_quick(app),
        Some(window) => present_quick(&window),
        // First use: the page asks to be shown once it has drawn itself (`window_ready`).
        None => {
            let _ = create_quick_window(app);
        }
    }
}

#[tauri::command]
pub fn quick_hide(app: AppHandle) {
    hide_quick(&app);
}

/// Register the global shortcut that opens quick entry. Returns false if another app holds it.
#[tauri::command]
pub fn quick_set_hotkey(app: AppHandle, combo: Option<String>) -> bool {
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();
    match combo
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())
    {
        Some(combo) => shortcuts.register(combo.as_str()).is_ok(),
        None => true,
    }
}

// ── launch at login ────────────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn set_launch_at_login(app: AppHandle, enabled: bool) -> CmdResult<()> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|e| e.to_string())
    } else {
        manager.disable().map_err(|e| e.to_string())
    }
}

// ── updates ────────────────────────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    notes: String,
}

/// Ask GitHub Releases whether a newer version exists. The update is remembered for
/// `update_install`.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> CmdResult<Option<UpdateInfo>> {
    // Self-test runs stay offline unless a test asks for the updater explicitly.
    if crate::selftest::dir().is_some() && std::env::var_os("APP_SELFTEST_UPDATES").is_none() {
        return Ok(None);
    }
    let updater = match rehearsal_endpoint() {
        // A rehearsal: the same updater, the same signature check, another place to look.
        Some(url) => app
            .updater_builder()
            .endpoints(vec![url])
            .map_err(|e| e.to_string())?
            .build(),
        None => app.updater(),
    }
    .map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|e| e.to_string())?;
    let info = found.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        notes: u.body.clone().unwrap_or_default(),
    });
    *app.state::<AppState>().update.lock().unwrap() = found;
    Ok(info)
}

/// In self-test mode only, updates can be looked for somewhere other than the published
/// releases, so that updating can be rehearsed before a version is released. Whatever is found
/// there must still carry a signature made with the app's own key.
fn rehearsal_endpoint() -> Option<tauri::Url> {
    crate::selftest::dir()?;
    let url = std::env::var("APP_SELFTEST_UPDATE_URL").ok()?;
    tauri::Url::parse(url.trim()).ok()
}

/// Download the update found by `update_check`, verify its signature and install it. The new
/// version runs from the next launch.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> CmdResult<()> {
    let pending = app.state::<AppState>().update.lock().unwrap().take();
    let Some(update) = pending else {
        return Err("There is no update to install".into());
    };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())
}

// ── window lifetime ────────────────────────────────────────────────────────────────────────

/// Closing the main window hides it when the app is set to keep running; otherwise it quits.
pub fn handle_main_close(window: &WebviewWindow) {
    let handle = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            let app = handle.app_handle();
            if app.state::<AppState>().keep_running.load(Ordering::Relaxed) {
                api.prevent_close();
                let _ = handle.hide();
            } else {
                app.exit(0);
            }
        }
    });
}

/// Read the shell-relevant parts of the UI's settings: whether to keep running in the tray, and
/// the quick-entry shortcut.
pub fn apply_settings(app: &AppHandle, settings: &serde_json::Value, register_hotkey: bool) {
    let keep = settings
        .get("keepInTray")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    app.state::<AppState>()
        .keep_running
        .store(keep, Ordering::Relaxed);
    if register_hotkey {
        let combo = settings
            .get("quickEntryHotkey")
            .and_then(|v| v.as_str())
            .unwrap_or("Alt+Shift+N")
            .to_string();
        let _ = quick_set_hotkey(app.clone(), Some(combo));
    }
}
