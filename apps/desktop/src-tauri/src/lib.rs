mod desktop;
mod docs;
mod llm;
mod local_ai;
mod quotes;
mod secrets;
mod selftest;
mod shell;

use std::sync::atomic::Ordering;
use std::time::Duration;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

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

/// The window's first size: roomy, but never larger than the screen it opens on.
fn first_size(app: &AppHandle) -> (f64, f64) {
    let (width, height) = (1040.0, 700.0);
    let Some(monitor) = app.primary_monitor().ok().flatten() else {
        return (width, height);
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area().size;
    // Leave room for the window's own frame and a little of the desktop around it.
    let fit_w = area.width as f64 / scale - 24.0;
    let fit_h = area.height as f64 / scale - 56.0;
    (width.min(fit_w).max(520.0), height.min(fit_h).max(360.0))
}

fn create_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let (width, height) = first_size(app);
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title(shell::app_name(app))
        .inner_size(width, height)
        .center()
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
    desktop::handle_main_close(&window);

    // Should the UI never report in, show the window anyway rather than leave nothing on screen.
    // Only then: a window that did appear and was closed to the tray must stay closed.
    app.state::<shell::AppState>()
        .main_presented
        .store(false, Ordering::SeqCst);
    if !shell::started_hidden() {
        let fallback = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(4));
            let state = fallback.state::<shell::AppState>();
            if !state.main_presented.swap(true, Ordering::SeqCst) {
                let _ = fallback.show();
            }
        });
    }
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
    let testing = selftest::dir().is_some();
    let mut builder = tauri::Builder::default();
    // A second launch brings the running app forward instead of starting another copy. A
    // self-test must be able to run beside the user's own copy, so it skips this.
    if !testing {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![shell::HIDDEN_FLAG]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        desktop::toggle_quick(app);
                    }
                })
                .build(),
        )
        .manage(shell::AppState::default())
        .manage(quotes::QuoteStore::default())
        .manage(llm::Assist::default())
        .manage(local_ai::LocalAi::default())
        .invoke_handler(tauri::generate_handler![
            shell::settings_load,
            shell::settings_save,
            shell::copy_text,
            shell::save_file,
            shell::open_external,
            shell::window_ready,
            shell::show_main,
            shell::restart_app,
            desktop::quick_hide,
            desktop::quick_set_hotkey,
            desktop::set_launch_at_login,
            desktop::update_check,
            desktop::update_install,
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
            llm::llm_translate,
            llm::llm_cancel,
            llm::llm_server_models,
            local_ai::local_ai_status,
            local_ai::local_ai_download,
            local_ai::local_ai_cancel,
            local_ai::local_ai_remove,
            selftest::selftest_plan,
            selftest::selftest_write,
            selftest::selftest_snapshot,
            selftest::selftest_chrome,
            selftest::selftest_sleep,
            selftest::selftest_shell,
            selftest::selftest_quick,
            selftest::selftest_clipboard,
            selftest::selftest_screen,
            selftest::selftest_press,
            selftest::selftest_exit,
        ])
        .on_menu_event(|app, event| desktop::on_menu_event(app, event.id().as_ref()))
        .setup(move |app| {
            let handle = app.handle();
            *handle.state::<shell::AppState>().config.lock().unwrap() = shell::load_config(handle);
            // A self-test leaves the user's global shortcut alone.
            desktop::apply_settings(handle, &shell::settings_load(handle.clone()), !testing);
            #[cfg(target_os = "macos")]
            desktop::create_app_menu(handle)?;
            desktop::create_tray(handle)?;
            create_main_window(handle)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the application")
        .run(|app, event| match event {
            // macOS: clicking the Dock icon while every window is hidden.
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => show_main_window(app),
            // Hidden windows are not a reason to quit: the tray icon and the shortcut remain.
            RunEvent::ExitRequested { api, code, .. } => {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
            // The built-in AI engine is a separate process: stop it with the app.
            RunEvent::Exit => local_ai::shutdown(app),
            _ => {}
        });
}
