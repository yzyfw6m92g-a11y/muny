mod docs;
mod quotes;
mod secrets;
mod selftest;
mod shell;

use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Height of the custom title bar drawn by the UI (the `--titlebar-h` design token).
#[cfg(target_os = "macos")]
const TITLEBAR_HEIGHT: f64 = 44.0;

/// Where to put the traffic lights so that they are vertically centred in the title bar.
///
/// The windowing layer grows the system title-bar strip to `button height + y` and AppKit keeps
/// the buttons a fixed gap above the strip's bottom edge, so the buttons end up `y - gap` from
/// the top. The button size and that gap changed with macOS 26. The self-test's `chrome` step
/// measures the result, and CI checks it on both generations.
#[cfg(target_os = "macos")]
fn traffic_light_inset() -> tauri::LogicalPosition<f64> {
    let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
    let (button_height, bottom_gap) = if version.majorVersion >= 26 {
        (14.0, 9.0)
    } else {
        (16.0, 6.0)
    };
    tauri::LogicalPosition::new(18.0, (TITLEBAR_HEIGHT - button_height) / 2.0 + bottom_gap)
}

fn create_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title(shell::app_name(app))
        .inner_size(1040.0, 700.0)
        .min_inner_size(520.0, 360.0)
        // Shown once the UI reports its first frame, so there is no flash of an empty window.
        .visible(false);

    // macOS keeps its native traffic lights, inset into the custom title bar.
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(traffic_light_inset());

    // Elsewhere the UI draws its own caption buttons; the system still provides the shadow,
    // rounded corners, resize borders and window snapping.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false).shadow(true);

    let window = builder.build()?;
    if selftest::dir().is_some() {
        selftest::keep_page_awake(&window);
    }

    // Should the UI never report in, show the window anyway rather than leave nothing on screen.
    let fallback = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(4));
        if !fallback.is_visible().unwrap_or(true) {
            let _ = fallback.show();
        }
    });
    Ok(window)
}

/// Bring the main window to the front, creating it again if it was closed.
pub fn show_main_window(app: &AppHandle) {
    match app.get_webview_window("main") {
        Some(window) => {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        None => {
            let _ = create_main_window(app);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .manage(shell::AppState::default())
        .manage(quotes::QuoteStore::default())
        .invoke_handler(tauri::generate_handler![
            shell::settings_load,
            shell::settings_save,
            shell::copy_text,
            shell::save_file,
            shell::open_external,
            shell::window_ready,
            shell::show_main,
            shell::restart_app,
            docs::docs_folder,
            docs::docs_choose_folder,
            docs::docs_list,
            docs::docs_read,
            docs::docs_write,
            docs::docs_rename,
            docs::docs_delete,
            docs::docs_set_pinned,
            docs::docs_search,
            docs::docs_reveal,
            quotes::quotes_cached,
            quotes::quotes_fetch,
            secrets::secret_exists,
            secrets::secret_set,
            selftest::selftest_plan,
            selftest::selftest_write,
            selftest::selftest_snapshot,
            selftest::selftest_chrome,
            selftest::selftest_sleep,
            selftest::selftest_exit,
        ])
        .setup(|app| {
            let handle = app.handle();
            *handle.state::<shell::AppState>().config.lock().unwrap() = shell::load_config(handle);
            create_main_window(handle)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the application");
}
