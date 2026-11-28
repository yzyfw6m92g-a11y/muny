//! LLM assist: turn a line of plain language into one of the app's own expressions.
//!
//! The model is a translator, never a calculator. It is sent one line plus the *names* of the
//! variables and functions on the sheet, and answers with an expression in the app's syntax (or
//! says it cannot). The engine in the UI then checks that the expression uses only numbers the
//! user wrote, and does the arithmetic itself.
//!
//! Three places can do the translating: the built-in model on this computer (`local_ai`), a
//! local server such as LM Studio or Ollama, or Anthropic's API with the person's own key. The
//! key is read from the keychain here and never reaches the web view. Without a key, a local
//! server or the built-in model, nothing is sent anywhere.

use crate::{docs, local_ai, secrets, selftest};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use tokio::sync::oneshot;

/// The instructions the model works from. Kept in its own file and never assembled at run time,
/// so that the bytes are identical on every request and the provider's prompt cache applies.
const SYSTEM_PROMPT: &str = include_str!("llm-system-prompt.txt");

const DEFAULT_MODEL: &str = "claude-opus-5-5";
const MODELS: [&str; 3] = [DEFAULT_MODEL, "claude-sonnet-5-5", "claude-haiku-5-5"];

/// Room for the model's brief thinking plus a one-line answer.
const MAX_TOKENS: u32 = 4096;
/// A line longer than this is not a calculation someone typed.
const MAX_LINE: usize = 400;
const MAX_NAMES: usize = 80;
/// How long a translation may take before the line is left alone.
const DEADLINE: Duration = Duration::from_secs(20);
/// A model on this computer may first have to be loaded from disk.
const LOCAL_DEADLINE: Duration = Duration::from_secs(60);
const MEMO_SIZE: usize = 400;

// ── what the UI asks and is told ───────────────────────────────────────────────────────────

#[derive(Deserialize, Clone)]
pub struct Ask {
    /// Chosen by the UI, so that it can cancel this request when the line is edited.
    #[serde(default)]
    pub id: u64,
    pub line: String,
    /// Names only: values never leave the machine.
    #[serde(default)]
    pub variables: Vec<String>,
    #[serde(default)]
    pub functions: Vec<String>,
    #[serde(default)]
    pub model: String,
    /// `builtin`, `server` (LM Studio, Ollama, …) or `anthropic` (the default).
    #[serde(default)]
    pub provider: String,
    /// For `server`: its OpenAI-compatible base address, such as `http://127.0.0.1:1234/v1`.
    #[serde(default)]
    pub endpoint: String,
    /// Skip the saved answers and ask again (used when measuring latency).
    #[serde(default)]
    pub fresh: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(untagged)]
pub enum Outcome {
    Translated {
        ok: bool,
        expression: String,
        note: String,
        /// Round trip in milliseconds; zero when the answer was already saved.
        ms: u64,
        cached: bool,
    },
    Not {
        ok: bool,
        reason: &'static str,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
        /// Seconds until it is worth asking again.
        #[serde(rename = "retryIn", skip_serializing_if = "Option::is_none")]
        retry_in: Option<u64>,
    },
}

fn not(reason: &'static str) -> Outcome {
    Outcome::Not {
        ok: false,
        reason,
        message: None,
        retry_in: None,
    }
}

fn failed(message: impl Into<String>) -> Outcome {
    Outcome::Not {
        ok: false,
        reason: "error",
        message: Some(message.into()),
        retry_in: None,
    }
}

// ── providers ──────────────────────────────────────────────────────────────────────────────

/// One HTTP request, described rather than sent, so that its shape can be tested.
#[derive(Debug)]
pub struct Call {
    url: String,
    headers: Vec<(&'static str, String)>,
    body: Value,
}

/// What a provider's response means.
#[derive(Debug, PartialEq)]
pub enum Reply {
    Translated {
        expression: String,
        note: String,
    },
    /// The model read the line and says it is not something the app can express.
    CannotTranslate,
    /// A safety system declined the request.
    Refused,
    BadKey,
    RateLimited {
        retry_after: Option<u64>,
    },
    /// The service is overloaded or broken; worth one more try.
    Busy,
    /// The request was turned down as malformed. `optional` is set when the complaint is about
    /// an optional feature the request can be repeated without.
    Rejected {
        message: String,
        optional: bool,
    },
    Failed {
        message: String,
    },
}

/// A service that can translate a line. Anthropic is the only one today; to add another,
/// implement this and return it from `provider_for`.
pub trait Provider: Sync {
    fn default_model(&self) -> &'static str;
    fn knows(&self, model: &str) -> bool;
    /// The request for one translation. `extras` asks for optional features of the service.
    fn call(&self, key: &str, ask: &Ask, extras: bool) -> Call;
    /// Whether `call` has optional features to offer for this model.
    fn has_extras(&self, model: &str) -> bool;
    fn read(&self, status: u16, retry_after: Option<u64>, body: &str) -> Reply;
}

pub struct Anthropic;

const ANTHROPIC_URL: &str = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION: &str = "2026-10-21";
/// Lets the API re-run a request that a safety classifier declined on the model Anthropic
/// recommends for that case, instead of returning the refusal.
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

/// The line and the names in scope, as the model sees them.
fn user_message(ask: &Ask) -> String {
    let mut text = format!("Line: {}", ask.line.trim());
    let names = |list: &[String]| {
        list.iter()
            .map(|n| n.trim())
            .filter(|n| !n.is_empty())
            .take(MAX_NAMES)
            .collect::<Vec<_>>()
            .join(", ")
    };
    let variables = names(&ask.variables);
    if !variables.is_empty() {
        text.push_str(&format!("\nVariables: {variables}"));
    }
    let functions = names(&ask.functions);
    if !functions.is_empty() {
        text.push_str(&format!("\nFunctions: {functions}"));
    }
    text
}

impl Provider for Anthropic {
    fn default_model(&self) -> &'static str {
        DEFAULT_MODEL
    }

    fn knows(&self, model: &str) -> bool {
        MODELS.contains(&model)
    }

    /// Server-side refusal fallback exists for Opus and Sonnet; Haiku has none.
    fn has_extras(&self, model: &str) -> bool {
        model != "claude-haiku-5-5"
    }

    fn call(&self, key: &str, ask: &Ask, extras: bool) -> Call {
        let mut body = json!({
            "model": ask.model,
            "max_tokens": MAX_TOKENS,
            // The whole prompt is one cacheable block; everything that varies is in the message.
            "system": [{
                "type": "text",
                "text": SYSTEM_PROMPT,
                "cache_control": { "type": "ephemeral" },
            }],
            "output_config": {
                // A translation is a small job; low effort keeps the round trip short.
                "effort": "low",
                // The answer is always this object, never free text.
                "format": { "type": "json_schema", "schema": answer_schema() },
            },
            "messages": [{ "role": "user", "content": user_message(ask) }],
        });
        let mut headers = vec![
            ("x-api-key", key.to_string()),
            ("anthropic-version", ANTHROPIC_VERSION.to_string()),
            ("content-type", "application/json".to_string()),
        ];
        if extras && self.has_extras(&ask.model) {
            body["fallbacks"] = json!("default");
            headers.push(("anthropic-beta", FALLBACK_BETA.to_string()));
        }
        Call {
            url: endpoint(),
            headers,
            body,
        }
    }

    fn read(&self, status: u16, retry_after: Option<u64>, body: &str) -> Reply {
        let parsed: Option<Value> = serde_json::from_str(body).ok();
        let api_message = parsed
            .as_ref()
            .and_then(|v| v.pointer("/error/message"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        match status {
            200 => match parsed {
                Some(message) => read_message(&message),
                None => Reply::Failed {
                    message: "The answer could not be read".into(),
                },
            },
            401 => Reply::BadKey,
            402 => Reply::Failed {
                message: "Anthropic reports a billing problem on this account".into(),
            },
            403 => Reply::Failed {
                message: "This API key is not allowed to make this request".into(),
            },
            404 => Reply::Failed {
                message: "This model is not available to your API key".into(),
            },
            429 => Reply::RateLimited { retry_after },
            400 | 413 | 422 => Reply::Rejected {
                optional: api_message.contains("anthropic-beta")
                    || api_message.contains("fallbacks"),
                message: api_message,
            },
            408 | 409 | 500..=599 => Reply::Busy,
            other => Reply::Failed {
                message: format!("Unexpected response ({other})"),
            },
        }
    }
}

/// The answer's shape, shared by every provider.
fn answer_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "translatable": { "type": "boolean" },
            "expression": { "type": "string" },
            "note": { "type": "string" },
        },
        "required": ["translatable", "expression", "note"],
        "additionalProperties": false,
    })
}

/// A model on this computer, through the OpenAI-compatible chat API that llama.cpp's server,
/// LM Studio and Ollama all offer. `ask.endpoint` is the server's base address.
pub struct Local;

impl Provider for Local {
    fn default_model(&self) -> &'static str {
        local_ai::MODEL_NAME
    }

    fn knows(&self, model: &str) -> bool {
        !model.trim().is_empty()
    }

    /// Asking the template not to think: honoured by llama.cpp, but not every server takes it.
    fn has_extras(&self, _model: &str) -> bool {
        true
    }

    fn call(&self, key: &str, ask: &Ask, extras: bool) -> Call {
        let mut content = user_message(ask);
        // Qwen3 models think before answering unless told not to; for one line that only adds
        // seconds, and the answer may not fit.
        if ask.model.to_lowercase().contains("qwen3") {
            content.push_str(" /no_think");
        }
        let mut body = json!({
            "model": ask.model,
            "temperature": 0,
            "max_tokens": 400,
            "stream": false,
            "messages": [
                { "role": "system", "content": SYSTEM_PROMPT },
                { "role": "user", "content": content },
            ],
            "response_format": {
                "type": "json_schema",
                "json_schema": { "name": "translation", "strict": true, "schema": answer_schema() },
            },
        });
        if extras {
            body["chat_template_kwargs"] = json!({ "enable_thinking": false });
            body["cache_prompt"] = json!(true);
        }
        let mut headers = vec![("content-type", "application/json".to_string())];
        if !key.is_empty() {
            headers.push(("authorization", format!("Bearer {key}")));
        }
        Call {
            url: format!("{}/chat/completions", ask.endpoint.trim_end_matches('/')),
            headers,
            body,
        }
    }

    fn read(&self, status: u16, _retry_after: Option<u64>, body: &str) -> Reply {
        let parsed: Option<Value> = serde_json::from_str(body).ok();
        let message = parsed
            .as_ref()
            .and_then(|v| v.pointer("/error/message").or_else(|| v.get("error")))
            .map(|m| {
                m.as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| m.to_string())
            })
            .unwrap_or_default();
        match status {
            200 => {
                let Some(choice) = parsed.as_ref().and_then(|v| v.pointer("/choices/0")) else {
                    return Reply::Failed {
                        message: "The answer could not be read".into(),
                    };
                };
                if choice.get("finish_reason").and_then(Value::as_str) == Some("length") {
                    return Reply::Failed {
                        message: "The answer was cut short".into(),
                    };
                }
                let text = choice
                    .pointer("/message/content")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                read_answer(text)
            }
            401 | 403 => Reply::Failed {
                message: "The local AI server turned the request down".into(),
            },
            404 => Reply::Failed {
                message: "The local AI server does not have this model; choose another in Settings"
                    .into(),
            },
            400 | 422 => Reply::Rejected {
                optional: message.contains("chat_template_kwargs")
                    || message.contains("cache_prompt")
                    || message.contains("unrecognized"),
                message,
            },
            // 503 is llama.cpp's server still loading the model.
            408 | 409 | 429 | 500..=599 => Reply::Busy,
            other => Reply::Failed {
                message: format!("Unexpected response from the local AI server ({other})"),
            },
        }
    }
}

/// The JSON answer in a model's text: some models wrap it in a code fence, or think first.
fn read_answer(text: &str) -> Reply {
    let mut text = text.trim();
    if let Some(end) = text.rfind("</think>") {
        text = text[end + "</think>".len()..].trim();
    }
    let text = text
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    let Ok(answer) = serde_json::from_str::<Value>(text) else {
        return Reply::Failed {
            message: "The answer could not be read".into(),
        };
    };
    let expression = answer
        .get("expression")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let translatable = answer
        .get("translatable")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    // An expression is one line; anything else is not an answer to the question asked.
    if !translatable
        || expression.is_empty()
        || expression.contains('\n')
        || expression.chars().count() > MAX_LINE
    {
        return Reply::CannotTranslate;
    }
    let note: String = answer
        .get("note")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .chars()
        .take(120)
        .collect();
    Reply::Translated {
        expression: expression.to_string(),
        note,
    }
}

/// Read a Messages API response: skip the thinking, find the JSON answer.
fn read_message(message: &Value) -> Reply {
    // A classifier decline arrives as a normal response; its content is not an answer.
    match message.get("stop_reason").and_then(Value::as_str) {
        Some("refusal") => return Reply::Refused,
        Some("max_tokens") => {
            return Reply::Failed {
                message: "The answer was cut short".into(),
            }
        }
        _ => {}
    }
    let text: String = message
        .get("content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|block| block.get("text").and_then(Value::as_str))
        .collect();
    read_answer(&text)
}

/// Where requests go. A self-test may point this at a local stand-in; nothing else can.
fn endpoint() -> String {
    if selftest::dir().is_some() {
        if let Ok(url) = std::env::var("APP_SELFTEST_LLM_URL") {
            if !url.is_empty() {
                return url;
            }
        }
    }
    ANTHROPIC_URL.to_string()
}

fn provider_for(_model: &str) -> &'static dyn Provider {
    &Anthropic
}

// ── saved answers ──────────────────────────────────────────────────────────────────────────

/// Answers already given, kept on disk so that reopening a sheet costs nothing and shows the
/// same reading as before. An empty expression records "cannot be translated".
#[derive(Serialize, Deserialize, Default)]
struct Memo {
    order: Vec<String>,
    entries: HashMap<String, Saved>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Saved {
    expression: String,
    note: String,
}

impl Memo {
    fn put(&mut self, key: String, saved: Saved) {
        if self.entries.insert(key.clone(), saved).is_none() {
            self.order.push(key);
        }
        while self.order.len() > MEMO_SIZE {
            let oldest = self.order.remove(0);
            self.entries.remove(&oldest);
        }
    }
}

/// Identifies a question. The prompt is part of it: a new prompt may read a line differently.
fn memo_key(ask: &Ask) -> String {
    // FNV-1a: stable across runs and platforms, unlike the standard library's hasher.
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in SYSTEM_PROMPT.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!(
        "{hash:016x}\u{1f}{}:{}\u{1f}{}\u{1f}{}\u{1f}{}",
        ask.provider,
        ask.model,
        ask.line.trim(),
        ask.variables.join(","),
        ask.functions.join(",")
    )
}

fn memo_file(app: &AppHandle) -> Option<PathBuf> {
    let dir = match selftest::dir() {
        Some(test) => test.join("cache"),
        None => app.path().app_cache_dir().ok()?,
    };
    fs::create_dir_all(&dir).ok()?;
    Some(dir.join("translations.json"))
}

// ── state ──────────────────────────────────────────────────────────────────────────────────

#[derive(Default)]
pub struct Assist {
    client: Mutex<Option<reqwest::Client>>,
    /// Requests in flight, by the id the UI gave them.
    inflight: Mutex<HashMap<u64, oneshot::Sender<()>>>,
    /// After a rate limit, nothing is sent before this instant.
    quiet_until: Mutex<Option<Instant>>,
    /// The account turned down the optional features once; stop asking for them.
    plain: AtomicBool,
    memo: Mutex<Option<Memo>>,
}

impl Assist {
    fn client(&self, app: &AppHandle) -> Result<reqwest::Client, String> {
        let mut slot = self.client.lock().unwrap();
        if let Some(client) = slot.as_ref() {
            return Ok(client.clone());
        }
        let agent = format!(
            "{}/{}",
            crate::shell::app_name(app),
            app.package_info().version
        );
        let client = reqwest::Client::builder()
            .user_agent(agent)
            .timeout(LOCAL_DEADLINE)
            .connect_timeout(Duration::from_secs(6))
            .build()
            .map_err(|e| e.to_string())?;
        *slot = Some(client.clone());
        Ok(client)
    }

    fn recall(&self, app: &AppHandle, key: &str) -> Option<Saved> {
        let mut memo = self.memo.lock().unwrap();
        let memo = memo.get_or_insert_with(|| {
            memo_file(app)
                .and_then(|path| fs::read_to_string(path).ok())
                .and_then(|text| serde_json::from_str(&text).ok())
                .unwrap_or_default()
        });
        memo.entries.get(key).cloned()
    }

    fn remember(&self, app: &AppHandle, key: String, saved: Saved) {
        let mut slot = self.memo.lock().unwrap();
        let memo = slot.get_or_insert_with(Memo::default);
        memo.put(key, saved);
        if let (Some(path), Ok(text)) = (memo_file(app), serde_json::to_string(memo)) {
            let _ = docs::write_atomic(&path, &text);
        }
    }
}

// ── sending ────────────────────────────────────────────────────────────────────────────────

enum Sent {
    Response(u16, Option<u64>, String),
    Unreachable,
}

async fn post(client: &reqwest::Client, call: &Call) -> Sent {
    let mut request = client.post(&call.url).body(call.body.to_string());
    for (name, value) in &call.headers {
        request = request.header(*name, value);
    }
    let Ok(response) = request.send().await else {
        return Sent::Unreachable;
    };
    let status = response.status().as_u16();
    let retry_after = response
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<u64>().ok());
    match response.text().await {
        Ok(body) => Sent::Response(status, retry_after, body),
        Err(_) => Sent::Unreachable,
    }
}

/// Ask the provider, trying once more when the service is busy or unreachable, and once
/// without the optional features if the account does not have them.
async fn ask_provider(
    provider: &dyn Provider,
    client: &reqwest::Client,
    key: &str,
    ask: &Ask,
    plain: &AtomicBool,
) -> Reply {
    let mut extras = provider.has_extras(&ask.model) && !plain.load(Ordering::Relaxed);
    let mut tries = 0;
    loop {
        tries += 1;
        let call = provider.call(key, ask, extras);
        let reply = match post(client, &call).await {
            Sent::Response(status, retry_after, body) => provider.read(status, retry_after, &body),
            Sent::Unreachable if tries < 2 => Reply::Busy,
            Sent::Unreachable => Reply::Failed {
                message: "The translation service could not be reached".into(),
            },
        };
        match reply {
            Reply::Rejected { optional: true, .. } if extras => {
                plain.store(true, Ordering::Relaxed);
                extras = false;
            }
            Reply::Busy if tries < 2 => tokio::time::sleep(Duration::from_millis(600)).await,
            Reply::Busy => {
                return Reply::Failed {
                    message: "The translation service is busy; try again shortly".into(),
                }
            }
            other => return other,
        }
    }
}

async fn translate(app: &AppHandle, state: &Assist, mut ask: Ask) -> Outcome {
    let line = ask.line.trim().to_string();
    if line.is_empty() || line.chars().count() > MAX_LINE {
        return not("cannot_translate");
    }
    let provider: &dyn Provider = match ask.provider.as_str() {
        "builtin" | "server" => &Local,
        _ => provider_for(&ask.model),
    };
    if ask.provider == "builtin" || !provider.knows(&ask.model) {
        ask.model = provider.default_model().to_string();
    }
    let deadline = if ask.provider == "builtin" || ask.provider == "server" {
        LOCAL_DEADLINE
    } else {
        DEADLINE
    };
    let key = match ask.provider.as_str() {
        "server" if ask.endpoint.trim().is_empty() => return not("no_server"),
        "server" => String::new(),
        "builtin" => match local_ai::endpoint(app).await {
            Ok((url, key)) => {
                ask.endpoint = url;
                key
            }
            Err(message) if message == "not_installed" => return not("no_local_ai"),
            Err(message) => return failed(message),
        },
        _ => match secrets::get(app, "anthropic") {
            Some(key) => key,
            None => return not("no_key"),
        },
    };

    let memo_key = memo_key(&ask);
    if !ask.fresh {
        if let Some(saved) = state.recall(app, &memo_key) {
            return if saved.expression.is_empty() {
                not("cannot_translate")
            } else {
                Outcome::Translated {
                    ok: true,
                    expression: saved.expression,
                    note: saved.note,
                    ms: 0,
                    cached: true,
                }
            };
        }
    }

    if let Some(until) = *state.quiet_until.lock().unwrap() {
        let now = Instant::now();
        if until > now {
            return Outcome::Not {
                ok: false,
                reason: "rate_limited",
                message: None,
                retry_in: Some((until - now).as_secs() + 1),
            };
        }
    }

    let client = match state.client(app) {
        Ok(client) => client,
        Err(message) => return failed(message),
    };
    let (cancel, cancelled) = oneshot::channel::<()>();
    state.inflight.lock().unwrap().insert(ask.id, cancel);
    let started = Instant::now();
    let reply = tokio::select! {
        reply = ask_provider(provider, &client, &key, &ask, &state.plain) => Some(reply),
        // The line was edited: dropping the request closes the connection.
        _ = cancelled => None,
        _ = tokio::time::sleep(deadline) => Some(Reply::Failed { message: String::new() }),
    };
    state.inflight.lock().unwrap().remove(&ask.id);
    let ms = started.elapsed().as_millis() as u64;

    match reply {
        None => not("cancelled"),
        Some(Reply::Translated { expression, note }) => {
            let saved = Saved {
                expression: expression.clone(),
                note: note.clone(),
            };
            state.remember(app, memo_key, saved);
            Outcome::Translated {
                ok: true,
                expression,
                note,
                ms,
                cached: false,
            }
        }
        Some(Reply::CannotTranslate) => {
            let saved = Saved {
                expression: String::new(),
                note: String::new(),
            };
            state.remember(app, memo_key, saved);
            not("cannot_translate")
        }
        Some(Reply::Refused) => not("refused"),
        Some(Reply::BadKey) => not("bad_key"),
        Some(Reply::RateLimited { retry_after }) => {
            // Without a hint from the service, give it half a minute.
            let wait = retry_after.unwrap_or(30).clamp(1, 600);
            *state.quiet_until.lock().unwrap() = Some(Instant::now() + Duration::from_secs(wait));
            Outcome::Not {
                ok: false,
                reason: "rate_limited",
                message: None,
                retry_in: Some(wait),
            }
        }
        Some(Reply::Failed { message }) if message.is_empty() => not("timeout"),
        Some(Reply::Failed { message }) | Some(Reply::Rejected { message, .. }) => failed(message),
        Some(Reply::Busy) => failed("The translation service is busy; try again shortly"),
    }
}

/// Translate one line. Never fails loudly: every problem comes back as a reason the UI can
/// handle quietly.
#[tauri::command]
pub async fn llm_translate(
    app: AppHandle,
    state: State<'_, Assist>,
    request: Ask,
) -> Result<Outcome, String> {
    Ok(translate(&app, &state, request).await)
}

/// The line behind a request was edited or removed: stop waiting for its answer.
#[tauri::command]
pub fn llm_cancel(state: State<'_, Assist>, id: u64) {
    if let Some(cancel) = state.inflight.lock().unwrap().remove(&id) {
        let _ = cancel.send(());
    }
}

/// The models a local server offers, for Settings. Embedding models are left out: they cannot
/// write an answer.
#[tauri::command]
pub async fn llm_server_models(url: String) -> Result<Vec<String>, String> {
    let base = url.trim().trim_end_matches('/');
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err("The address should start with http://".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(format!("{base}/models"))
        .send()
        .await
        .map_err(|_| "Nothing is answering at this address. Is the server started?".to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "The server answered {}",
            response.status().as_u16()
        ));
    }
    let body: Value = response
        .json()
        .await
        .map_err(|_| "The server's answer could not be read".to_string())?;
    Ok(read_models(&body))
}

fn read_models(body: &Value) -> Vec<String> {
    body.get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|m| m.get("id").and_then(Value::as_str))
        .filter(|id| !id.to_lowercase().contains("embed"))
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(model: &str) -> Ask {
        Ask {
            id: 1,
            line: "  tip 18% on $64.50 split 3 ways ".into(),
            variables: vec!["rent".into(), "price".into()],
            functions: vec!["f(x)".into()],
            model: model.into(),
            provider: String::new(),
            endpoint: String::new(),
            fresh: false,
        }
    }

    fn local_ask(model: &str) -> Ask {
        Ask {
            provider: "server".into(),
            endpoint: "http://127.0.0.1:1234/v1/".into(),
            ..ask(model)
        }
    }

    fn openai(content: &str, finish: &str) -> String {
        json!({
            "choices": [{
                "index": 0,
                "finish_reason": finish,
                "message": { "role": "assistant", "content": content },
            }],
        })
        .to_string()
    }

    #[test]
    fn a_local_request_follows_the_openai_chat_api() {
        let call = Local.call("", &local_ask("qwen3-1.7b"), true);
        assert_eq!(call.url, "http://127.0.0.1:1234/v1/chat/completions");
        assert_eq!(header(&call, "authorization"), None);
        let body = &call.body;
        assert_eq!(body["model"], "qwen3-1.7b");
        assert_eq!(body["temperature"], 0);
        assert_eq!(body["stream"], false);
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][0]["content"], SYSTEM_PROMPT);
        assert_eq!(
            body["messages"][1]["content"],
            "Line: tip 18% on $64.50 split 3 ways\nVariables: rent, price\nFunctions: f(x) /no_think"
        );
        assert_eq!(body["response_format"]["type"], "json_schema");
        assert_eq!(
            body["response_format"]["json_schema"]["schema"],
            answer_schema()
        );
        assert_eq!(body["chat_template_kwargs"]["enable_thinking"], false);

        // The built-in server has a key; other models are not told about thinking.
        let call = Local.call("s3cret", &local_ask("gemma-3-1b-it"), false);
        assert_eq!(header(&call, "authorization"), Some("Bearer s3cret"));
        assert!(!call.body["messages"][1]["content"]
            .as_str()
            .unwrap()
            .contains("/no_think"));
        assert!(call.body.get("chat_template_kwargs").is_none());
    }

    #[test]
    fn a_local_answer_is_read_however_it_is_wrapped() {
        let plain =
            r#"{"translatable": true, "expression": "$240 / 4", "note": "split four ways"}"#;
        let want = Reply::Translated {
            expression: "$240 / 4".into(),
            note: "split four ways".into(),
        };
        assert_eq!(Local.read(200, None, &openai(plain, "stop")), want);
        let thought = format!("<think>\nsplit it\n</think>\n{plain}");
        assert_eq!(Local.read(200, None, &openai(&thought, "stop")), want);
        let fenced = format!("```json\n{plain}\n```");
        assert_eq!(Local.read(200, None, &openai(&fenced, "stop")), want);

        let no = r#"{"translatable": false, "expression": "", "note": ""}"#;
        assert_eq!(
            Local.read(200, None, &openai(no, "stop")),
            Reply::CannotTranslate
        );
        assert!(matches!(
            Local.read(200, None, &openai("{\"translatable\": tr", "length")),
            Reply::Failed { .. }
        ));
        // llama.cpp's server answers 503 while it loads the model.
        assert_eq!(Local.read(503, None, "{}"), Reply::Busy);
        assert!(matches!(Local.read(404, None, "{}"), Reply::Failed { .. }));
    }

    #[test]
    fn server_models_leave_out_embeddings() {
        let body = json!({ "data": [
            { "id": "qwen3-1.7b" },
            { "id": "text-embedding-nomic-embed-text-v1.5" },
            { "id": "google/gemma-3-27b" },
        ]});
        assert_eq!(read_models(&body), vec!["qwen3-1.7b", "google/gemma-3-27b"]);
    }

    fn fixture(name: &str) -> String {
        let path = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
        fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
    }

    fn header<'a>(call: &'a Call, name: &str) -> Option<&'a str> {
        call.headers
            .iter()
            .find(|(n, _)| *n == name)
            .map(|(_, v)| v.as_str())
    }

    #[test]
    fn the_request_follows_the_messages_api() {
        let call = Anthropic.call("sk-test", &ask("claude-opus-5-5"), true);
        assert_eq!(call.url, ANTHROPIC_URL);
        assert_eq!(header(&call, "x-api-key"), Some("sk-test"));
        assert_eq!(header(&call, "anthropic-version"), Some("2026-10-21"));
        assert_eq!(header(&call, "content-type"), Some("application/json"));

        let body = &call.body;
        assert_eq!(body["model"], "claude-opus-5-5");
        assert_eq!(body["output_config"]["effort"], "low");
        assert_eq!(body["output_config"]["format"]["type"], "json_schema");
        let schema = &body["output_config"]["format"]["schema"];
        assert_eq!(schema["additionalProperties"], false);
        assert_eq!(
            schema["required"],
            json!(["translatable", "expression", "note"])
        );
        // These would be rejected by current models, or change what the model does.
        for gone in ["temperature", "top_p", "top_k", "thinking", "tool_choice"] {
            assert!(body.get(gone).is_none(), "{gone} must not be sent");
        }
        // One user turn: the line, then the names. No values, nothing else from the sheet.
        assert_eq!(body["messages"].as_array().unwrap().len(), 1);
        assert_eq!(body["messages"][0]["role"], "user");
        assert_eq!(
            body["messages"][0]["content"],
            "Line: tip 18% on $64.50 split 3 ways\nVariables: rent, price\nFunctions: f(x)"
        );
    }

    #[test]
    fn the_prompt_is_one_cacheable_block_that_never_changes() {
        let a = Anthropic.call("k", &ask("claude-opus-5-5"), true);
        let mut other = ask("claude-opus-5-5");
        other.line = "how much are 12 shares of nvidia in pounds".into();
        other.variables.clear();
        let b = Anthropic.call("k", &other, true);
        assert_eq!(a.body["system"], b.body["system"]);
        let system = a.body["system"].as_array().unwrap();
        assert_eq!(system.len(), 1);
        assert_eq!(system[0]["cache_control"]["type"], "ephemeral");
        assert_eq!(system[0]["text"], SYSTEM_PROMPT);
        // Long enough for the provider to cache (the minimum is 512 tokens), and free of
        // anything that would differ between machines.
        assert!(SYSTEM_PROMPT.len() > 3000);
        assert!(!SYSTEM_PROMPT.contains('\r'));
    }

    #[test]
    fn a_line_without_names_sends_only_the_line() {
        let mut bare = ask("claude-opus-5-5");
        bare.variables.clear();
        bare.functions.clear();
        assert_eq!(user_message(&bare), "Line: tip 18% on $64.50 split 3 ways");
    }

    #[test]
    fn refusal_fallback_is_asked_for_where_it_exists() {
        for model in ["claude-opus-5-5", "claude-sonnet-5-5"] {
            let call = Anthropic.call("k", &ask(model), true);
            assert_eq!(call.body["fallbacks"], "default", "{model}");
            assert_eq!(header(&call, "anthropic-beta"), Some(FALLBACK_BETA));
        }
        // Haiku has no server-side fallback, and an account without the beta does without it.
        let haiku = Anthropic.call("k", &ask("claude-haiku-5-5"), true);
        assert!(haiku.body.get("fallbacks").is_none());
        assert!(header(&haiku, "anthropic-beta").is_none());
        let plain = Anthropic.call("k", &ask("claude-opus-5-5"), false);
        assert!(plain.body.get("fallbacks").is_none());
        assert!(header(&plain, "anthropic-beta").is_none());
    }

    #[test]
    fn answers_are_read_past_the_thinking() {
        assert_eq!(
            Anthropic.read(200, None, &fixture("anthropic-translated.json")),
            Reply::Translated {
                expression: "($64.50 + 18%) / 3".into(),
                note: "bill plus 18% tip, split three ways".into(),
            }
        );
        assert_eq!(
            Anthropic.read(200, None, &fixture("anthropic-cannot-translate.json")),
            Reply::CannotTranslate
        );
        // A fallback model answered after the first one declined: still an answer.
        assert_eq!(
            Anthropic.read(200, None, &fixture("anthropic-fallback-served.json")),
            Reply::Translated {
                expression: "12 NVDA in GBP".into(),
                note: "12 Nvidia shares in pounds".into(),
            }
        );
    }

    #[test]
    fn refusals_and_cut_off_answers_are_not_answers() {
        assert_eq!(
            Anthropic.read(200, None, &fixture("anthropic-refusal.json")),
            Reply::Refused
        );
        assert!(matches!(
            Anthropic.read(200, None, &fixture("anthropic-max-tokens.json")),
            Reply::Failed { .. }
        ));
        assert!(matches!(
            Anthropic.read(200, None, "<html>proxy error</html>"),
            Reply::Failed { .. }
        ));
    }

    #[test]
    fn an_answer_must_be_a_single_expression() {
        let wrap = |answer: Value| {
            json!({
                "stop_reason": "end_turn",
                "content": [{ "type": "text", "text": answer.to_string() }],
            })
        };
        let two_lines =
            wrap(json!({ "translatable": true, "expression": "a = 1\na + 1", "note": "" }));
        assert_eq!(read_message(&two_lines), Reply::CannotTranslate);
        let empty = wrap(json!({ "translatable": true, "expression": "  ", "note": "" }));
        assert_eq!(read_message(&empty), Reply::CannotTranslate);
        let declined = wrap(json!({ "translatable": false, "expression": "1 + 1", "note": "" }));
        assert_eq!(read_message(&declined), Reply::CannotTranslate);
    }

    #[test]
    fn errors_are_sorted_by_what_can_be_done_about_them() {
        let error = |kind: &str, message: &str| {
            json!({ "type": "error", "error": { "type": kind, "message": message } }).to_string()
        };
        assert_eq!(
            Anthropic.read(
                401,
                None,
                &error("authentication_error", "invalid x-api-key")
            ),
            Reply::BadKey
        );
        assert_eq!(
            Anthropic.read(429, Some(12), &error("rate_limit_error", "slow down")),
            Reply::RateLimited {
                retry_after: Some(12)
            }
        );
        for busy in [500, 529, 503, 408] {
            assert_eq!(
                Anthropic.read(busy, None, &error("overloaded_error", "Overloaded")),
                Reply::Busy
            );
        }
        // An account without the fallback beta: the request can be repeated without it.
        let beta = "Unexpected value(s) `server-side-fallback-2026-07-01` for the `anthropic-beta` header.";
        assert_eq!(
            Anthropic.read(400, None, &error("invalid_request_error", beta)),
            Reply::Rejected {
                message: beta.into(),
                optional: true
            }
        );
        assert!(matches!(
            Anthropic.read(
                400,
                None,
                &error("invalid_request_error", "max_tokens: too large")
            ),
            Reply::Rejected {
                optional: false,
                ..
            }
        ));
        assert!(matches!(
            Anthropic.read(
                404,
                None,
                &error("not_found_error", "model: claude-opus-5-5")
            ),
            Reply::Failed { .. }
        ));
    }

    #[test]
    fn saved_answers_are_bounded_and_keyed_by_the_whole_question() {
        let mut memo = Memo::default();
        for i in 0..(MEMO_SIZE + 25) {
            let saved = Saved {
                expression: format!("{i}"),
                note: String::new(),
            };
            memo.put(format!("key{i}"), saved);
        }
        assert_eq!(memo.entries.len(), MEMO_SIZE);
        assert!(!memo.entries.contains_key("key0"));
        assert!(memo.entries.contains_key(&format!("key{}", MEMO_SIZE + 24)));

        let a = ask("claude-opus-5-5");
        let mut other_model = ask("claude-haiku-5-5");
        other_model.id = 9;
        let mut other_names = ask("claude-opus-5-5");
        other_names.variables.push("tax".into());
        assert_ne!(memo_key(&a), memo_key(&other_model));
        assert_ne!(memo_key(&a), memo_key(&other_names));
        let mut again = ask("claude-opus-5-5");
        again.id = 77;
        assert_eq!(memo_key(&a), memo_key(&again));
    }

    #[test]
    fn outcomes_reach_the_ui_in_the_shape_it_expects() {
        let done = Outcome::Translated {
            ok: true,
            expression: "1 + 1".into(),
            note: "sum".into(),
            ms: 420,
            cached: false,
        };
        assert_eq!(
            serde_json::to_value(done).unwrap(),
            json!({ "ok": true, "expression": "1 + 1", "note": "sum", "ms": 420, "cached": false })
        );
        assert_eq!(
            serde_json::to_value(not("no_key")).unwrap(),
            json!({ "ok": false, "reason": "no_key" })
        );
        let limited = Outcome::Not {
            ok: false,
            reason: "rate_limited",
            message: None,
            retry_in: Some(30),
        };
        assert_eq!(
            serde_json::to_value(limited).unwrap(),
            json!({ "ok": false, "reason": "rate_limited", "retryIn": 30 })
        );
    }
}
