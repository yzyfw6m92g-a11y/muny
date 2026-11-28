//! Built-in AI: a small language model, and the llama.cpp server that runs it, downloaded once
//! into the app's data folder and run on this computer. Lines never leave the machine.
//!
//! Both downloads come from fixed addresses and are checked against SHA-256 digests written
//! here, so what runs is exactly what was reviewed. The server listens only on 127.0.0.1, on a
//! port chosen at start, with a key made at start, and with network access switched off. It is
//! started on the first translation and stopped after a while without use, so the model's memory
//! is given back.

use crate::selftest;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

struct Asset {
    url: &'static str,
    sha256: &'static str,
    size: u64,
}

/// The llama.cpp release the engine comes from.
const ENGINE_BUILD: &str = "b12833";

fn engine_asset() -> Option<Asset> {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some(Asset {
            url: "https://github.com/ggml-org/llama.cpp/releases/download/b12833/llama-b12833-bin-macos-arm64.tar.gz",
            sha256: "af115e29003ba98a20b51500628dea215919b9614416abd5fd604795ef8d225c",
            size: 16_931_259,
        })
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        Some(Asset {
            url: "https://github.com/ggml-org/llama.cpp/releases/download/b12833/llama-b12833-bin-macos-x64.tar.gz",
            sha256: "499a00cf196b443e510effe2844ea96d64c95566417b00232c27e15c7ed31da7",
            size: 12_658_003,
        })
    } else if cfg!(target_os = "windows") {
        // The x64 build also runs on Windows on ARM, under emulation.
        Some(Asset {
            url: "https://github.com/ggml-org/llama.cpp/releases/download/b12833/llama-b12833-bin-win-cpu-x64.zip",
            sha256: "9db4a5c0d5996e8ca4cfdcea1599d8864a2cfabfba7282577bdb74b96d284322",
            size: 25_370_864,
        })
    } else {
        None
    }
}

/// Qwen3 1.7B (Apache 2.0), quantised to 4 bits: about 1.1 GB, under 2 GB of memory in use.
/// Picked by measuring plain-English lines against Muny's engine; see the README.
const MODEL: Asset = Asset {
    url: "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/Qwen3-1.7B-Q4_K_M.gguf",
    sha256: "b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897",
    size: 1_107_409_472,
};
const MODEL_FILE: &str = "Qwen3-1.7B-Q4_K_M.gguf";
/// The name sent as `model`; the built-in server has only the one.
pub const MODEL_NAME: &str = "qwen3-1.7b";

/// Stop the server after this long without a translation.
const IDLE: Duration = Duration::from_secs(10 * 60);
/// Loading the model from disk can take a while on a slow machine.
const START_DEADLINE: Duration = Duration::from_secs(90);

fn server_file() -> &'static str {
    if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    }
}

// ── where things live ──────────────────────────────────────────────────────────────────────

fn base_dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = match selftest::dir() {
        Some(test) => test.join("local-ai"),
        None => app.path().app_data_dir().ok()?.join("local-ai"),
    };
    Some(dir)
}

fn engine_dir(base: &Path) -> PathBuf {
    base.join(format!("llama-{ENGINE_BUILD}"))
}

fn model_path(base: &Path) -> PathBuf {
    base.join("models").join(MODEL_FILE)
}

/// The server binary inside the unpacked release: at its top level on Windows, one folder
/// down on macOS.
fn find_server(dir: &Path) -> Option<PathBuf> {
    let direct = dir.join(server_file());
    if direct.is_file() {
        return Some(direct);
    }
    for entry in fs::read_dir(dir).ok()?.flatten() {
        let candidate = entry.path().join(server_file());
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

// ── state ──────────────────────────────────────────────────────────────────────────────────

#[derive(Serialize, Clone, Copy, Debug)]
pub struct Progress {
    done: u64,
    total: u64,
}

struct Server {
    child: Child,
    port: u16,
    key: String,
}

#[derive(Default)]
pub struct LocalAi {
    downloading: Mutex<Option<Progress>>,
    cancel: AtomicBool,
    /// Why the last download or start failed, for Settings.
    error: Mutex<Option<String>>,
    server: tokio::sync::Mutex<Option<Server>>,
    last_used: Mutex<Option<Instant>>,
    watching: AtomicBool,
}

#[derive(Serialize)]
pub struct Status {
    /// This system has a build of the engine.
    supported: bool,
    /// Both files are downloaded and checked.
    ready: bool,
    downloading: Option<Progress>,
    /// Bytes still to download.
    remaining: u64,
    running: bool,
    error: Option<String>,
    model: &'static str,
}

fn installed(base: &Path) -> bool {
    model_path(base).is_file() && find_server(&engine_dir(base)).is_some()
}

#[tauri::command]
pub async fn local_ai_status(app: AppHandle, state: State<'_, LocalAi>) -> Result<Status, String> {
    let base = base_dir(&app).ok_or("No data folder")?;
    let engine = engine_asset();
    let mut remaining = 0;
    if let Some(asset) = &engine {
        if find_server(&engine_dir(&base)).is_none() {
            remaining += asset.size;
        }
    }
    if !model_path(&base).is_file() {
        let part = partial(&model_path(&base));
        remaining += MODEL
            .size
            .saturating_sub(part.metadata().map(|m| m.len()).unwrap_or(0));
    }
    let running = state.server.lock().await.is_some();
    Ok(Status {
        supported: engine.is_some(),
        ready: installed(&base),
        downloading: *state.downloading.lock().unwrap(),
        remaining,
        running,
        error: state.error.lock().unwrap().clone(),
        model: "Qwen3 1.7B",
    })
}

// ── downloading ────────────────────────────────────────────────────────────────────────────

fn partial(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".part");
    path.with_file_name(name)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn digest_of(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher).map_err(|e| e.to_string())?;
    Ok(hex(&hasher.finalize()))
}

/// Fetch `asset` to `dest`, resuming a partial download, and check its digest.
async fn fetch(
    app: &AppHandle,
    state: &LocalAi,
    client: &reqwest::Client,
    asset: &Asset,
    dest: &Path,
    offset: u64,
    total: u64,
) -> Result<(), String> {
    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let part = partial(dest);
    let mut have = part.metadata().map(|m| m.len()).unwrap_or(0);
    if have > asset.size {
        let _ = fs::remove_file(&part);
        have = 0;
    }
    if have < asset.size {
        let mut request = client.get(asset.url);
        if have > 0 {
            request = request.header("range", format!("bytes={have}-"));
        }
        let mut response = request
            .send()
            .await
            .map_err(|_| "The download could not be started. Check the connection.".to_string())?;
        let status = response.status().as_u16();
        if status == 200 && have > 0 {
            // The server ignored the range: start again.
            have = 0;
        } else if status != 200 && status != 206 {
            return Err(format!("The download failed ({status})."));
        }
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .append(have > 0)
            .truncate(have == 0)
            .open(&part)
            .map_err(|e| e.to_string())?;
        let mut last = Instant::now();
        loop {
            if state.cancel.load(Ordering::Relaxed) {
                return Err("cancelled".into());
            }
            let chunk = response
                .chunk()
                .await
                .map_err(|_| "The download was interrupted. It will resume where it stopped.")?;
            let Some(chunk) = chunk else { break };
            file.write_all(&chunk).map_err(|e| e.to_string())?;
            have += chunk.len() as u64;
            if last.elapsed() > Duration::from_millis(250) {
                last = Instant::now();
                let progress = Progress {
                    done: offset + have,
                    total,
                };
                *state.downloading.lock().unwrap() = Some(progress);
                let _ = app.emit("local-ai-progress", progress);
            }
        }
        file.flush().map_err(|e| e.to_string())?;
    }
    let digest = digest_of(&part)?;
    if digest != asset.sha256 {
        let _ = fs::remove_file(&part);
        return Err("The downloaded file did not match its checksum, so it was deleted.".into());
    }
    fs::rename(&part, dest).map_err(|e| e.to_string())
}

/// Unpack the engine archive with the system's `tar`, which reads both .tar.gz and, on Windows
/// 10 and later, .zip.
fn unpack(archive: &Path, into: &Path) -> Result<(), String> {
    let staging = into.with_extension("unpacking");
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    let mut tar = Command::new("tar");
    tar.arg("-xf").arg(archive).arg("-C").arg(&staging);
    hide_console(&mut tar);
    let status = tar
        .status()
        .map_err(|e| format!("tar could not run: {e}"))?;
    if !status.success() || find_server(&staging).is_none() {
        let _ = fs::remove_dir_all(&staging);
        return Err("The AI engine could not be unpacked.".into());
    }
    let _ = fs::remove_dir_all(into);
    fs::rename(&staging, into).map_err(|e| e.to_string())
}

async fn download(app: &AppHandle, state: &LocalAi) -> Result<(), String> {
    let base = base_dir(app).ok_or("No data folder")?;
    let engine = engine_asset().ok_or("Built-in AI is not available on this system.")?;
    let client = reqwest::Client::builder()
        .user_agent(format!(
            "{}/{}",
            crate::shell::app_name(app),
            app.package_info().version
        ))
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;

    let need_engine = find_server(&engine_dir(&base)).is_none();
    let model = model_path(&base);
    // Progress counts only what is still to come: a model already in place adds nothing.
    let need_model = !model.is_file();
    let total = if need_engine { engine.size } else { 0 } + if need_model { MODEL.size } else { 0 };
    let mut offset = 0;
    if need_engine {
        let archive = base.join(if cfg!(windows) {
            "engine.zip"
        } else {
            "engine.tar.gz"
        });
        fetch(app, state, &client, &engine, &archive, 0, total).await?;
        unpack(&archive, &engine_dir(&base))?;
        let _ = fs::remove_file(&archive);
        offset = engine.size;
    }
    if need_model {
        fetch(app, state, &client, &MODEL, &model, offset, total).await?;
    }
    Ok(())
}

/// Download the engine and the model in the background. Progress arrives as
/// `local-ai-progress` events, and `local-ai-changed` when it ends either way.
#[tauri::command]
pub fn local_ai_download(app: AppHandle, state: State<'_, LocalAi>) {
    {
        let mut slot = state.downloading.lock().unwrap();
        if slot.is_some() {
            return;
        }
        *slot = Some(Progress { done: 0, total: 0 });
    }
    state.cancel.store(false, Ordering::Relaxed);
    *state.error.lock().unwrap() = None;
    tauri::async_runtime::spawn(async move {
        let state = app.state::<LocalAi>();
        let result = download(&app, &state).await;
        *state.downloading.lock().unwrap() = None;
        if let Err(message) = result {
            if message != "cancelled" {
                *state.error.lock().unwrap() = Some(message);
            }
        }
        let _ = app.emit("local-ai-changed", ());
    });
}

#[tauri::command]
pub fn local_ai_cancel(state: State<'_, LocalAi>) {
    state.cancel.store(true, Ordering::Relaxed);
}

/// Stop the server and delete the engine and the model.
#[tauri::command]
pub async fn local_ai_remove(app: AppHandle, state: State<'_, LocalAi>) -> Result<(), String> {
    stop(&state).await;
    if let Some(base) = base_dir(&app) {
        let _ = fs::remove_dir_all(base);
    }
    *state.error.lock().unwrap() = None;
    let _ = app.emit("local-ai-changed", ());
    Ok(())
}

// ── running ────────────────────────────────────────────────────────────────────────────────

#[cfg(windows)]
fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console(_command: &mut Command) {}

fn free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    Ok(listener.local_addr().map_err(|e| e.to_string())?.port())
}

fn random_key() -> Result<String, String> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(hex(&bytes))
}

/// The command line the server runs with. Kept apart so that it can be tested.
fn server_args(model: &Path, port: u16, key: &str) -> Vec<String> {
    let mut args: Vec<String> = vec!["-m".into(), model.to_string_lossy().into_owned()];
    for (flag, value) in [
        ("--host", "127.0.0.1"),
        ("--port", &port.to_string()),
        ("--api-key", key),
        // One line at a time, with room for the instructions and an answer.
        ("--ctx-size", "4096"),
        ("--parallel", "1"),
        // Qwen3 can think before answering; for a one-line translation that only adds seconds.
        ("--reasoning", "off"),
    ] {
        args.push(flag.into());
        args.push(value.into());
    }
    // Never touch the network, and keep quiet.
    args.push("--offline".into());
    args.push("--log-disable".into());
    args
}

async fn healthy(client: &reqwest::Client, port: u16) -> bool {
    match client
        .get(format!("http://127.0.0.1:{port}/health"))
        .send()
        .await
    {
        Ok(response) => response.status().as_u16() == 200,
        Err(_) => false,
    }
}

async fn start(app: &AppHandle, base: &Path) -> Result<Server, String> {
    let program = find_server(&engine_dir(base)).ok_or("not_installed")?;
    let model = model_path(base);
    let port = free_port()?;
    let key = random_key()?;
    let log = File::create(base.join("server.log")).map_err(|e| e.to_string())?;
    let mut command = Command::new(&program);
    command
        .args(server_args(&model, port, &key))
        .current_dir(program.parent().unwrap_or(base))
        .stdin(Stdio::null())
        .stdout(Stdio::from(log.try_clone().map_err(|e| e.to_string())?))
        .stderr(Stdio::from(log));
    hide_console(&mut command);
    let mut child = command
        .spawn()
        .map_err(|e| format!("The AI engine could not start: {e}"))?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .map_err(|e| e.to_string())?;
    let started = Instant::now();
    loop {
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!(
                "The AI engine stopped while starting ({status}). Details are in {}.",
                base.join("server.log").display()
            ));
        }
        if healthy(&client, port).await {
            break;
        }
        if started.elapsed() > START_DEADLINE {
            let _ = child.kill();
            return Err("The AI engine took too long to start.".into());
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let _ = app;
    Ok(Server { child, port, key })
}

async fn stop(state: &LocalAi) {
    if let Some(mut server) = state.server.lock().await.take() {
        let _ = server.child.kill();
        let _ = server.child.wait();
    }
}

/// Stop the server when the app quits.
pub fn shutdown(app: &AppHandle) {
    let state = app.state::<LocalAi>();
    let mut slot = state.server.blocking_lock();
    if let Some(mut server) = slot.take() {
        let _ = server.child.kill();
        let _ = server.child.wait();
    }
}

/// Stops the server once it has been idle for a while; one watcher for the app's lifetime.
fn watch_idle(app: &AppHandle) {
    let state = app.state::<LocalAi>();
    if state.watching.swap(true, Ordering::Relaxed) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            let state = app.state::<LocalAi>();
            let idle = state
                .last_used
                .lock()
                .unwrap()
                .is_some_and(|t| t.elapsed() > IDLE);
            if idle {
                stop(&state).await;
                *state.last_used.lock().unwrap() = None;
            }
        }
    });
}

/// The address and key of the running built-in server, starting it if need be.
pub async fn endpoint(app: &AppHandle) -> Result<(String, String), String> {
    let state = app.state::<LocalAi>();
    let base = base_dir(app).ok_or("No data folder")?;
    if !installed(&base) {
        return Err("not_installed".into());
    }
    let mut slot = state.server.lock().await;
    if let Some(server) = slot.as_mut() {
        if !matches!(server.child.try_wait(), Ok(None)) {
            *slot = None;
        }
    }
    if slot.is_none() {
        match start(app, &base).await {
            Ok(server) => {
                *state.error.lock().unwrap() = None;
                *slot = Some(server);
            }
            Err(message) => {
                *state.error.lock().unwrap() = Some(message.clone());
                return Err(message);
            }
        }
        watch_idle(app);
    }
    *state.last_used.lock().unwrap() = Some(Instant::now());
    let server = slot.as_ref().unwrap();
    Ok((
        format!("http://127.0.0.1:{}/v1", server.port),
        server.key.clone(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_stays_local_and_offline() {
        let args = server_args(Path::new("/m/model.gguf"), 4321, "k3y");
        let value = |flag: &str| {
            args.iter()
                .position(|a| a == flag)
                .map(|i| args[i + 1].as_str())
        };
        assert_eq!(value("-m"), Some("/m/model.gguf"));
        assert_eq!(value("--host"), Some("127.0.0.1"));
        assert_eq!(value("--port"), Some("4321"));
        assert_eq!(value("--api-key"), Some("k3y"));
        assert_eq!(value("--reasoning"), Some("off"));
        assert!(args.contains(&"--offline".to_string()));
    }

    #[test]
    fn downloads_are_pinned_to_digests() {
        for asset in [engine_asset(), Some(MODEL)].into_iter().flatten() {
            assert!(asset.url.starts_with("https://"));
            assert_eq!(asset.sha256.len(), 64);
            assert!(asset.sha256.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(asset.size > 1_000_000);
        }
        // The model is fetched from a fixed commit, never a moving branch.
        assert!(MODEL
            .url
            .contains("/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/"));
    }

    #[test]
    fn a_checksum_mismatch_is_detected() {
        let dir = std::env::temp_dir().join(format!("muny-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("x.bin");
        fs::write(&file, b"abc").unwrap();
        assert_eq!(
            digest_of(&file).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_server_is_found_in_either_layout() {
        let dir = std::env::temp_dir().join(format!("muny-layout-{}", std::process::id()));
        let nested = dir.join("llama-b12833");
        fs::create_dir_all(&nested).unwrap();
        assert!(find_server(&dir).is_none());
        fs::write(nested.join(server_file()), b"").unwrap();
        assert_eq!(find_server(&dir), Some(nested.join(server_file())));
        let _ = fs::remove_dir_all(dir);
    }
}
