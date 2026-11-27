//! Live prices. All network access for market data happens here, never in the web view.
//!
//! Keys name what is wanted: `FX:EUR` and `CRYPTO:BTC` (US-dollar value of one unit),
//! `STOCK:AAPL` (price in its trading currency) and `INDEX:SPX` (level).
//!
//! Sources, in the order they are tried:
//!   currencies   Frankfurter (ECB reference rates) → Coinbase → currency-api
//!   crypto       Coinbase → currency-api
//!   stocks and   the user's keyed provider (Finnhub, Twelve Data or Alpha Vantage), or —
//!   indices      only when the user has switched it on — Yahoo Finance's public chart endpoint
//!
//! Every successful quote is cached on disk. When a refresh fails, the cached value is returned
//! marked `stale`, so a result is never blank and never silently old.

use crate::{secrets, selftest};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};

// ── data ───────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Quote {
    pub price: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub currency: Option<String>,
    /// When the price was taken according to the provider, epoch milliseconds.
    pub ts: u64,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// `open`, `closed`, `delayed`, `24h` or `daily`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub market: Option<String>,
    /// A cached value that could not be refreshed.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stale: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(untagged)]
pub enum QuoteState {
    Quote(Quote),
    Missing { error: &'static str },
}

#[derive(Serialize)]
pub struct QuoteBatch {
    quotes: HashMap<String, QuoteState>,
    /// The network could not be reached at all; everything returned is from the cache.
    offline: bool,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FetchOptions {
    /// `auto`, `finnhub`, `twelvedata` or `alphavantage`.
    #[serde(default)]
    stock_provider: String,
    /// Yahoo Finance's unofficial public endpoint may be used (the default; the user can
    /// switch it off).
    #[serde(default)]
    allow_unofficial: bool,
}

#[derive(Clone, Serialize, Deserialize)]
struct Entry {
    quote: Quote,
    /// When this app fetched it, epoch milliseconds.
    fetched: u64,
}

#[derive(Default)]
struct Store {
    loaded: bool,
    entries: HashMap<String, Entry>,
    /// Symbols a provider said it does not know, with the time it said so.
    unknown: HashMap<String, u64>,
    /// Provider → (do not call before, consecutive rate-limit strikes).
    cooldown: HashMap<&'static str, (u64, u32)>,
    client: Option<reqwest::Client>,
}

#[derive(Default)]
pub struct QuoteStore(Mutex<Store>);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Fx,
    Crypto,
    Stock,
    Index,
}

#[derive(Debug, PartialEq)]
enum Failure {
    /// The request never got an answer.
    Network,
    RateLimited,
    Other,
}

#[derive(Debug, PartialEq)]
enum Outcome {
    Fresh(Quote),
    NotFound,
    /// No provider is configured for this kind of symbol.
    NoSource,
    Failed(Failure),
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn parse_key(key: &str) -> Option<(Kind, &str)> {
    let (kind, symbol) = key.split_once(':')?;
    let ok = !symbol.is_empty()
        && symbol.len() <= 12
        && symbol
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '.');
    if !ok {
        return None;
    }
    let kind = match kind {
        "FX" => Kind::Fx,
        "CRYPTO" => Kind::Crypto,
        "STOCK" => Kind::Stock,
        "INDEX" => Kind::Index,
        _ => return None,
    };
    Some((kind, symbol))
}

/// How long a quote is served from the cache before the provider is asked again.
fn ttl(kind: Kind) -> u64 {
    match kind {
        Kind::Fx => 20 * 60_000,
        Kind::Crypto => 15_000,
        // Once a minute at most: the default source for shares is a public feed that should be
        // asked as little as possible.
        Kind::Stock | Kind::Index => 60_000,
    }
}

/// How long one cached quote stands in for a fresh one. A closed market's last price cannot
/// change, so it is asked about only now and then; a manual refresh shortens the wait but does
/// not remove it.
fn serve_window(kind: Kind, quote: &Quote, force: bool) -> u64 {
    let listed = matches!(kind, Kind::Stock | Kind::Index);
    let closed = listed && quote.market.as_deref() == Some("closed");
    match (force, listed) {
        (true, true) => 10_000,
        (true, false) => 2_000,
        (false, _) if closed => 10 * 60_000,
        (false, _) => ttl(kind),
    }
}

/// How many share or index lookups run at once.
const LOOKUPS_AT_ONCE: usize = 4;

/// Beyond this age a cached quote is shown as out of date until it has been refreshed.
fn too_old(kind: Kind, age: u64) -> bool {
    match kind {
        Kind::Fx => age > 26 * 3_600_000,
        _ => age > 10 * 60_000,
    }
}

// ── small helpers ──────────────────────────────────────────────────────────────────────────

/// Days from 1970-01-01 to a civil date.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `2026-11-26` → epoch milliseconds at the given hour (UTC).
fn date_ms(date: &str, hour: u64) -> Option<u64> {
    let mut parts = date.split('-').map(|p| p.parse::<i64>().ok());
    let (y, m, d) = (parts.next()??, parts.next()??, parts.next()??);
    let days = days_from_civil(y, m, d);
    (days >= 0).then(|| days as u64 * 86_400_000 + hour * 3_600_000)
}

fn encode(symbol: &str) -> String {
    symbol
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'.' | b'-' | b'_' => (b as char).to_string(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

fn number(v: &Value) -> Option<f64> {
    let n = match v {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    (n.is_finite() && n > 0.0).then_some(n)
}

async fn get(
    client: &reqwest::Client,
    url: &str,
    headers: &[(&str, &str)],
) -> Result<(u16, String), Failure> {
    get_within(client, url, headers, None).await
}

async fn get_within(
    client: &reqwest::Client,
    url: &str,
    headers: &[(&str, &str)],
    limit: Option<Duration>,
) -> Result<(u16, String), Failure> {
    let mut request = client.get(url);
    if let Some(limit) = limit {
        request = request.timeout(limit);
    }
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let response = request.send().await.map_err(|_| Failure::Network)?;
    let status = response.status().as_u16();
    let body = response.text().await.map_err(|_| Failure::Network)?;
    if status == 429 {
        return Err(Failure::RateLimited);
    }
    Ok((status, body))
}

// ── currencies and crypto ──────────────────────────────────────────────────────────────────

/// Frankfurter: `{"date":"2026-11-26","rates":{"EUR":0.91116,…}}` with USD as the base.
fn parse_frankfurter(body: &str) -> Option<(u64, HashMap<String, f64>)> {
    let v: Value = serde_json::from_str(body).ok()?;
    // The ECB publishes its reference rates at about 16:00 CET.
    let ts = date_ms(v.get("date")?.as_str()?, 15)?;
    let rates = v.get("rates")?.as_object()?;
    Some((
        ts,
        rates
            .iter()
            .filter_map(|(code, per_usd)| Some((code.clone(), 1.0 / number(per_usd)?)))
            .collect(),
    ))
}

/// Coinbase: `{"data":{"currency":"USD","rates":{"BTC":"0.0000161",…}}}`, units per US dollar.
fn parse_coinbase(body: &str) -> Option<HashMap<String, f64>> {
    let v: Value = serde_json::from_str(body).ok()?;
    let rates = v.get("data")?.get("rates")?.as_object()?;
    Some(
        rates
            .iter()
            .filter_map(|(code, per_usd)| Some((code.clone(), 1.0 / number(per_usd)?)))
            .collect(),
    )
}

/// currency-api: `{"date":"2026-11-26","usd":{"eur":0.911,…}}`, units per US dollar.
fn parse_currency_api(body: &str) -> Option<(u64, HashMap<String, f64>)> {
    let v: Value = serde_json::from_str(body).ok()?;
    let ts = date_ms(v.get("date")?.as_str()?, 0)?;
    let rates = v.get("usd")?.as_object()?;
    Some((
        ts,
        rates
            .iter()
            .filter_map(|(code, per_usd)| Some((code.to_uppercase(), 1.0 / number(per_usd)?)))
            .collect(),
    ))
}

fn rate_quote(price: f64, ts: u64, source: &str, market: &str) -> Quote {
    Quote {
        price,
        currency: None,
        ts,
        source: source.into(),
        name: None,
        market: Some(market.into()),
        stale: false,
    }
}

/// Fetch currency and crypto rates. Each provider is asked at most once per call.
async fn fetch_rates(
    client: &reqwest::Client,
    fiat: &[String],
    crypto: &[String],
    now: u64,
) -> HashMap<String, Outcome> {
    let mut out: HashMap<String, Outcome> = HashMap::new();
    if fiat.is_empty() && crypto.is_empty() {
        return out;
    }
    let mut failure: Option<Failure> = None;
    let mut answered = false;
    let key = |kind: Kind, code: &str| {
        format!("{}:{code}", if kind == Kind::Fx { "FX" } else { "CRYPTO" })
    };
    let missing = |out: &HashMap<String, Outcome>, kind: Kind, codes: &[String]| -> Vec<String> {
        codes
            .iter()
            .filter(|c| !out.contains_key(&key(kind, c)))
            .cloned()
            .collect()
    };

    if !fiat.is_empty() {
        match get(
            client,
            "https://api.frankfurter.dev/v1/latest?base=USD",
            &[],
        )
        .await
        {
            Ok((200, body)) => {
                if let Some((ts, rates)) = parse_frankfurter(&body) {
                    answered = true;
                    for code in fiat {
                        if let Some(price) = rates.get(code) {
                            let quote = rate_quote(*price, ts, "ECB via Frankfurter", "daily");
                            out.insert(key(Kind::Fx, code), Outcome::Fresh(quote));
                        }
                    }
                }
            }
            Ok(_) => failure = Some(Failure::Other),
            Err(f) => failure = Some(f),
        }
    }

    if !missing(&out, Kind::Fx, fiat).is_empty() || !crypto.is_empty() {
        match get(
            client,
            "https://api.coinbase.com/v2/exchange-rates?currency=USD",
            &[],
        )
        .await
        {
            Ok((200, body)) => {
                if let Some(rates) = parse_coinbase(&body) {
                    answered = true;
                    for (kind, codes) in [(Kind::Fx, fiat), (Kind::Crypto, crypto)] {
                        for code in missing(&out, kind, codes) {
                            if let Some(price) = rates.get(&code) {
                                out.insert(
                                    key(kind, &code),
                                    Outcome::Fresh(rate_quote(*price, now, "Coinbase", "24h")),
                                );
                            }
                        }
                    }
                }
            }
            Ok(_) => failure = failure.or(Some(Failure::Other)),
            Err(f) => failure = failure.or(Some(f)),
        }
    }

    if !missing(&out, Kind::Fx, fiat).is_empty() || !missing(&out, Kind::Crypto, crypto).is_empty()
    {
        for url in [
            "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json",
            "https://latest.currency-api.pages.dev/v1/currencies/usd.min.json",
        ] {
            match get(client, url, &[]).await {
                Ok((200, body)) => {
                    let Some((ts, rates)) = parse_currency_api(&body) else { continue };
                    answered = true;
                    for (kind, codes) in [(Kind::Fx, fiat), (Kind::Crypto, crypto)] {
                        for code in missing(&out, kind, codes) {
                            if let Some(price) = rates.get(&code) {
                                let quote = rate_quote(*price, ts, "currency-api", "daily");
                                out.insert(key(kind, &code), Outcome::Fresh(quote));
                            }
                        }
                    }
                    break;
                }
                Ok(_) => failure = failure.or(Some(Failure::Other)),
                Err(f) => failure = failure.or(Some(f)),
            }
        }
    }

    // Whatever is still missing is unknown to every source that answered, or could not be asked.
    for (kind, codes) in [(Kind::Fx, fiat), (Kind::Crypto, crypto)] {
        for code in missing(&out, kind, codes) {
            let outcome = if answered {
                Outcome::NotFound
            } else {
                Outcome::Failed(match failure {
                    Some(Failure::RateLimited) => Failure::RateLimited,
                    Some(Failure::Other) => Failure::Other,
                    _ => Failure::Network,
                })
            };
            out.insert(key(kind, &code), outcome);
        }
    }
    out
}

// ── stocks and indices ─────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Provider {
    Yahoo,
    Finnhub,
    TwelveData,
    AlphaVantage,
}

impl Provider {
    fn id(self) -> &'static str {
        match self {
            Provider::Yahoo => "yahoo",
            Provider::Finnhub => "finnhub",
            Provider::TwelveData => "twelvedata",
            Provider::AlphaVantage => "alphavantage",
        }
    }
}

/// Yahoo's symbols for the indices the engine knows.
fn yahoo_index(id: &str) -> Option<&'static str> {
    Some(match id {
        "SPX" => "^GSPC",
        "NDX" => "^NDX",
        "IXIC" => "^IXIC",
        "DJI" => "^DJI",
        "RUT" => "^RUT",
        "VIX" => "^VIX",
        "FTSE" => "^FTSE",
        "DAX" => "^GDAXI",
        "CAC" => "^FCHI",
        "STOXX50E" => "^STOXX50E",
        "IBEX" => "^IBEX",
        "FTSEMIB" => "FTSEMIB.MI",
        "AEX" => "^AEX",
        "SMI" => "^SSMI",
        "N225" => "^N225",
        "HSI" => "^HSI",
        "SSEC" => "000001.SS",
        "KOSPI" => "^KS11",
        "SENSEX" => "^BSESN",
        "NIFTY" => "^NSEI",
        "TSX" => "^GSPTSE",
        "ASX200" => "^AXJO",
        "BOVESPA" => "^BVSP",
        _ => return None,
    })
}

/// Suffixes that name an exchange (`SHEL.L`); any other one-letter suffix is a share class.
const EXCHANGE_SUFFIXES: [&str; 34] = [
    "L", "TO", "V", "DE", "F", "PA", "AS", "BR", "MI", "MC", "SW", "ST", "OL", "CO", "HE", "IR",
    "LS", "VI", "WA", "AX", "NZ", "HK", "T", "KS", "KQ", "SS", "SZ", "TW", "SI", "NS", "BO", "SA",
    "MX", "JK",
];

fn yahoo_symbol(kind: Kind, symbol: &str) -> Option<String> {
    if kind == Kind::Index {
        return yahoo_index(symbol).map(str::to_string);
    }
    Some(match symbol.split_once('.') {
        // Share classes use a dash at Yahoo: BRK.B → BRK-B.
        Some((base, suffix)) if !EXCHANGE_SUFFIXES.contains(&suffix) => format!("{base}-{suffix}"),
        _ => symbol.to_string(),
    })
}

/// Prices quoted in a hundredth of the currency (London quotes pence) are scaled to the unit.
fn normalise_currency(price: f64, currency: &str) -> (f64, String) {
    match currency {
        "GBp" | "GBX" => (price / 100.0, "GBP".into()),
        "ILA" => (price / 100.0, "ILS".into()),
        "ZAc" => (price / 100.0, "ZAR".into()),
        other => (price, other.to_uppercase()),
    }
}

fn parse_yahoo(body: &str, kind: Kind, now: u64) -> Outcome {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return Outcome::Failed(Failure::Other);
    };
    let chart = &v["chart"];
    if chart["result"].is_null() {
        let code = chart["error"]["code"].as_str().unwrap_or("");
        return if code == "Not Found" {
            Outcome::NotFound
        } else {
            Outcome::Failed(Failure::Other)
        };
    }
    let meta = &chart["result"][0]["meta"];
    let Some(raw) = number(&meta["regularMarketPrice"]) else {
        return Outcome::NotFound;
    };
    let ts = meta["regularMarketTime"].as_u64().map_or(now, |s| s * 1000);
    let (price, currency) = match (kind, meta["currency"].as_str()) {
        (Kind::Stock, Some(code)) => {
            let (price, code) = normalise_currency(raw, code);
            (price, Some(code))
        }
        _ => (raw, None),
    };
    let period = &meta["currentTradingPeriod"]["regular"];
    let market = match (period["start"].as_u64(), period["end"].as_u64()) {
        (Some(start), Some(end)) if now / 1000 >= start && now / 1000 < end => "open",
        _ => "closed",
    };
    let name = meta["longName"]
        .as_str()
        .or(meta["shortName"].as_str())
        .map(str::to_string);
    Outcome::Fresh(Quote {
        price,
        currency,
        ts,
        source: "Yahoo Finance".into(),
        name,
        market: Some(market.into()),
        stale: false,
    })
}

/// Finnhub: `{"c":261.74,"h":…,"t":1582641000}`; an unknown symbol comes back as all zeros.
fn parse_finnhub(body: &str, now: u64) -> Outcome {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return Outcome::Failed(Failure::Other);
    };
    if v.get("error").is_some() {
        return Outcome::Failed(Failure::Other);
    }
    let Some(price) = number(&v["c"]) else {
        return Outcome::NotFound;
    };
    let ts = v["t"].as_u64().filter(|t| *t > 0).map_or(now, |s| s * 1000);
    Outcome::Fresh(Quote {
        price,
        currency: Some("USD".into()),
        ts,
        source: "Finnhub".into(),
        name: None,
        market: None,
        stale: false,
    })
}

/// Twelve Data: `{"symbol":"AAPL","name":"Apple Inc","currency":"USD","close":"148.79",…}` or
/// `{"code":404,"message":"…","status":"error"}`.
fn parse_twelvedata(body: &str, kind: Kind, now: u64) -> Outcome {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return Outcome::Failed(Failure::Other);
    };
    if v["status"].as_str() == Some("error") {
        return match v["code"].as_u64() {
            Some(404) | Some(400) => Outcome::NotFound,
            Some(429) => Outcome::Failed(Failure::RateLimited),
            _ => Outcome::Failed(Failure::Other),
        };
    }
    let Some(price) = number(&v["close"]) else {
        return Outcome::NotFound;
    };
    let market = v["is_market_open"]
        .as_bool()
        .map(|open| if open { "open" } else { "closed" }.to_string());
    Outcome::Fresh(Quote {
        price,
        currency: if kind == Kind::Stock {
            v["currency"].as_str().map(str::to_uppercase)
        } else {
            None
        },
        ts: v["timestamp"].as_u64().map_or(now, |s| s * 1000),
        source: "Twelve Data".into(),
        name: v["name"].as_str().map(str::to_string),
        market,
        stale: false,
    })
}

/// Alpha Vantage: `{"Global Quote":{"05. price":"133.23","07. latest trading day":"2021-09-16"}}`;
/// a `Note` or `Information` field means the request limit was reached.
fn parse_alphavantage(body: &str, now: u64) -> Outcome {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return Outcome::Failed(Failure::Other);
    };
    if v.get("Note").is_some() || v.get("Information").is_some() {
        return Outcome::Failed(Failure::RateLimited);
    }
    let quote = &v["Global Quote"];
    let Some(price) = number(&quote["05. price"]) else {
        return Outcome::NotFound;
    };
    let ts = quote["07. latest trading day"]
        .as_str()
        .and_then(|d| date_ms(d, 21))
        .map_or(now, |t| t.min(now));
    Outcome::Fresh(Quote {
        price,
        currency: Some("USD".into()),
        ts,
        source: "Alpha Vantage".into(),
        name: None,
        market: Some("delayed".into()),
        stale: false,
    })
}

async fn fetch_symbol(
    client: &reqwest::Client,
    provider: Provider,
    api_key: Option<&str>,
    kind: Kind,
    symbol: &str,
    now: u64,
) -> Outcome {
    let key = api_key.unwrap_or("");
    let reply = match provider {
        Provider::Yahoo => {
            let Some(mapped) = yahoo_symbol(kind, symbol) else {
                return Outcome::NotFound;
            };
            // This endpoint is unofficial and sometimes simply stops answering: give up quickly
            // rather than keep a sheet waiting.
            let path = format!("/v8/finance/chart/{}?interval=1d&range=1d", encode(&mapped));
            let url = format!("https://query1.finance.yahoo.com{path}");
            get_within(client, &url, &[], Some(Duration::from_secs(4))).await
        }
        // The free plans of the keyed providers cover shares, not index levels.
        Provider::Finnhub | Provider::AlphaVantage if kind == Kind::Index => {
            return Outcome::NoSource
        }
        Provider::Finnhub => {
            let url = format!("https://finnhub.io/api/v1/quote?symbol={}", encode(symbol));
            get(client, &url, &[("X-Finnhub-Token", key)]).await
        }
        Provider::TwelveData => {
            let url = format!("https://api.twelvedata.com/quote?symbol={}", encode(symbol));
            get(client, &url, &[("Authorization", &format!("apikey {key}"))]).await
        }
        Provider::AlphaVantage => {
            let url = format!(
                "https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol={}&apikey={}",
                encode(symbol),
                encode(key)
            );
            get(client, &url, &[]).await
        }
    };
    match reply {
        Err(failure) => Outcome::Failed(failure),
        Ok((401 | 403, _)) => Outcome::Failed(Failure::Other),
        Ok((_, body)) => match provider {
            Provider::Yahoo => parse_yahoo(&body, kind, now),
            Provider::Finnhub => parse_finnhub(&body, now),
            Provider::TwelveData => parse_twelvedata(&body, kind, now),
            Provider::AlphaVantage => parse_alphavantage(&body, now),
        },
    }
}

/// Which providers to try for shares and indices, best first.
fn stock_providers(app: &AppHandle, options: &FetchOptions) -> Vec<(Provider, Option<String>)> {
    let keyed = [
        (Provider::Finnhub, "finnhub"),
        (Provider::TwelveData, "twelvedata"),
        (Provider::AlphaVantage, "alphavantage"),
    ];
    let mut out = Vec::new();
    for (provider, name) in keyed {
        let chosen = options.stock_provider == name
            || options.stock_provider.is_empty()
            || options.stock_provider == "auto";
        if chosen {
            if let Some(key) = secrets::get(app, name) {
                out.push((provider, Some(key)));
            }
        }
    }
    if options.allow_unofficial {
        out.push((Provider::Yahoo, None));
    }
    out
}

// ── cache ──────────────────────────────────────────────────────────────────────────────────

fn cache_file(app: &AppHandle) -> Option<PathBuf> {
    let dir = match selftest::dir() {
        Some(test) => test.join("cache"),
        None => app.path().app_cache_dir().ok()?,
    };
    fs::create_dir_all(&dir).ok()?;
    Some(dir.join("quotes.json"))
}

fn load(app: &AppHandle, store: &mut Store) {
    if store.loaded {
        return;
    }
    store.loaded = true;
    let Some(path) = cache_file(app) else { return };
    if let Ok(text) = fs::read_to_string(path) {
        if let Ok(entries) = serde_json::from_str::<HashMap<String, Entry>>(&text) {
            store.entries = entries;
        }
    }
}

fn save(app: &AppHandle, entries: &HashMap<String, Entry>) {
    let Some(path) = cache_file(app) else { return };
    if let Ok(text) = serde_json::to_string(entries) {
        let _ = crate::docs::write_atomic(&path, &text);
    }
}

fn client(app: &AppHandle, store: &mut Store) -> Result<reqwest::Client, String> {
    if let Some(client) = &store.client {
        return Ok(client.clone());
    }
    // Say who is asking: the app's name, version and home page.
    let agent = format!(
        "Mozilla/5.0 (compatible; {}/{}; +{})",
        crate::shell::app_name(app),
        app.package_info().version,
        app.config().bundle.homepage.clone().unwrap_or_default()
    );
    let client = reqwest::Client::builder()
        .user_agent(agent)
        .timeout(Duration::from_secs(9))
        .connect_timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;
    store.client = Some(client.clone());
    Ok(client)
}

// ── commands ───────────────────────────────────────────────────────────────────────────────

/// Quotes saved by earlier sessions, so that a sheet has numbers before the network answers.
#[tauri::command]
pub fn quotes_cached(app: AppHandle, state: State<'_, QuoteStore>) -> HashMap<String, Quote> {
    let mut store = state.0.lock().unwrap();
    load(&app, &mut store);
    let now = now_ms();
    store
        .entries
        .iter()
        .filter_map(|(key, entry)| {
            let (kind, _) = parse_key(key)?;
            let mut quote = entry.quote.clone();
            quote.stale = too_old(kind, now.saturating_sub(entry.fetched));
            Some((key.clone(), quote))
        })
        .collect()
}

#[tauri::command]
pub async fn quotes_fetch(
    app: AppHandle,
    state: State<'_, QuoteStore>,
    keys: Vec<String>,
    force: bool,
    options: Option<FetchOptions>,
) -> Result<QuoteBatch, String> {
    let options = options.unwrap_or_default();
    let now = now_ms();
    if std::env::var_os("APP_TRACE").is_some() {
        eprintln!("[quotes] fetch start {keys:?} force={force}");
    }
    let mut quotes: HashMap<String, QuoteState> = HashMap::new();
    let mut wanted: Vec<(String, Kind, String)> = Vec::new();
    let providers = stock_providers(&app, &options);
    let http;
    let cooling: HashSet<&'static str>;
    {
        let mut store = state.0.lock().unwrap();
        load(&app, &mut store);
        http = client(&app, &mut store)?;
        cooling = store
            .cooldown
            .iter()
            .filter(|(_, (until, _))| *until > now)
            .map(|(id, _)| *id)
            .collect();
        let mut seen = HashSet::new();
        for key in keys.into_iter().take(300) {
            if !seen.insert(key.clone()) {
                continue;
            }
            let Some((kind, symbol)) = parse_key(&key) else {
                quotes.insert(key, QuoteState::Missing { error: "not_found" });
                continue;
            };
            // With the built-in feed switched off and no key saved there is no source for shares
            // at all, and saying so takes effect at once: no price is served from the cache.
            if providers.is_empty() && matches!(kind, Kind::Stock | Kind::Index) {
                quotes.insert(key, QuoteState::Missing { error: "no_source" });
                continue;
            }
            if let Some(entry) = store.entries.get(&key) {
                if now.saturating_sub(entry.fetched) < serve_window(kind, &entry.quote, force) {
                    quotes.insert(key, QuoteState::Quote(entry.quote.clone()));
                    continue;
                }
            }
            if store
                .unknown
                .get(&key)
                .is_some_and(|at| now.saturating_sub(*at) < 10 * 60_000)
                && !force
            {
                quotes.insert(key, QuoteState::Missing { error: "not_found" });
                continue;
            }
            wanted.push((key.clone(), kind, symbol.to_string()));
        }
    }

    let codes = |kind: Kind| -> Vec<String> {
        wanted
            .iter()
            .filter(|(_, k, _)| *k == kind)
            .map(|(_, _, s)| s.clone())
            .collect()
    };
    let symbols: Vec<&(String, Kind, String)> = wanted
        .iter()
        .filter(|(_, kind, _)| matches!(kind, Kind::Stock | Kind::Index))
        .collect();

    let fiat = codes(Kind::Fx);
    let crypto = codes(Kind::Crypto);
    let rates = fetch_rates(&http, &fiat, &crypto, now);
    // A few at a time, so that a long sheet does not turn into a burst of requests.
    let lookups = async {
        let mut found = Vec::new();
        for group in symbols.chunks(LOOKUPS_AT_ONCE) {
            let batch = futures::future::join_all(group.iter().map(|(key, kind, symbol)| {
                let providers = &providers;
                let http = &http;
                let cooling = &cooling;
                async move {
                    let mut last = Outcome::NoSource;
                    let mut limited: Vec<&'static str> = Vec::new();
                    let mut unreachable: Vec<&'static str> = Vec::new();
                    for (provider, api_key) in providers {
                        if cooling.contains(provider.id()) {
                            last = Outcome::Failed(Failure::RateLimited);
                            continue;
                        }
                        if std::env::var_os("APP_TRACE").is_some() {
                            eprintln!("[quotes] asking {} for {symbol}", provider.id());
                        }
                        let outcome =
                            fetch_symbol(http, *provider, api_key.as_deref(), *kind, symbol, now)
                                .await;
                        if outcome == Outcome::Failed(Failure::RateLimited) {
                            limited.push(provider.id());
                        }
                        if outcome == Outcome::Failed(Failure::Network) {
                            unreachable.push(provider.id());
                        }
                        // A source that cannot serve this symbol leaves the next one to try.
                        let settled = matches!(outcome, Outcome::Fresh(_));
                        if outcome != Outcome::NoSource {
                            last = outcome;
                        }
                        if settled {
                            break;
                        }
                    }
                    (key.clone(), last, limited, unreachable)
                }
            }));
            found.extend(batch.await);
        }
        found
    };
    let (mut outcomes, looked_up) = futures::future::join(rates, lookups).await;

    let mut limited: HashSet<&'static str> = HashSet::new();
    let mut silent: HashSet<&'static str> = HashSet::new();
    let mut served: HashSet<&'static str> = HashSet::new();
    for (key, outcome, hit_limit, no_answer) in looked_up {
        limited.extend(hit_limit);
        silent.extend(no_answer);
        if matches!(outcome, Outcome::Fresh(_)) {
            served.extend(providers.iter().map(|(p, _)| p.id()));
        }
        outcomes.insert(key, outcome);
    }

    let mut attempts = 0;
    let mut unreachable = 0;
    let snapshot;
    {
        let mut store = state.0.lock().unwrap();
        // Back off from a provider that says "too many requests": 1, 2, 4 … up to 15 minutes.
        for id in &limited {
            let strikes = store.cooldown.get(id).map_or(0, |(_, n)| *n) + 1;
            let wait = (60_000u64 << (strikes - 1).min(4)).min(15 * 60_000);
            store.cooldown.insert(id, (now + wait, strikes));
        }
        // A provider that did not answer at all is not asked again for a minute.
        for id in silent.difference(&served) {
            if !limited.contains(id) {
                store.cooldown.insert(id, (now + 60_000, 0));
            }
        }
        for id in served.difference(&limited) {
            store.cooldown.remove(id);
        }
        let mut changed = false;
        for (key, kind, _) in &wanted {
            attempts += 1;
            let state = match outcomes
                .remove(key)
                .unwrap_or(Outcome::Failed(Failure::Other))
            {
                Outcome::Fresh(quote) => {
                    store.unknown.remove(key);
                    store.entries.insert(
                        key.clone(),
                        Entry {
                            quote: quote.clone(),
                            fetched: now,
                        },
                    );
                    changed = true;
                    QuoteState::Quote(quote)
                }
                Outcome::NotFound => {
                    store.unknown.insert(key.clone(), now);
                    QuoteState::Missing { error: "not_found" }
                }
                Outcome::NoSource => QuoteState::Missing { error: "no_source" },
                Outcome::Failed(failure) => {
                    if failure == Failure::Network {
                        unreachable += 1;
                    }
                    // Fall back to the last good value, marked as out of date.
                    match store.entries.get(key) {
                        Some(entry) => {
                            let mut quote = entry.quote.clone();
                            quote.stale = true;
                            QuoteState::Quote(quote)
                        }
                        None => QuoteState::Missing {
                            error: "unavailable",
                        },
                    }
                }
            };
            let _ = kind;
            quotes.insert(key.clone(), state);
        }
        snapshot = changed.then(|| store.entries.clone());
    }
    if let Some(entries) = snapshot {
        save(&app, &entries);
    }
    if std::env::var_os("APP_TRACE").is_some() {
        eprintln!(
            "[quotes] fetch done in {} ms: {} quotes",
            now_ms() - now,
            quotes.len()
        );
    }
    Ok(QuoteBatch {
        quotes,
        offline: attempts > 0 && unreachable == attempts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_795_791_600_000; // 2026-11-27 15:00 UTC

    fn fixture(name: &str) -> String {
        fs::read_to_string(format!(
            "{}/tests/fixtures/{name}",
            env!("CARGO_MANIFEST_DIR")
        ))
        .unwrap()
    }

    fn fresh(outcome: Outcome) -> Quote {
        match outcome {
            Outcome::Fresh(quote) => quote,
            other => panic!("expected a quote, got {other:?}"),
        }
    }

    #[test]
    fn keys_are_validated() {
        assert_eq!(parse_key("FX:EUR"), Some((Kind::Fx, "EUR")));
        assert_eq!(parse_key("STOCK:BRK.B"), Some((Kind::Stock, "BRK.B")));
        assert_eq!(parse_key("INDEX:SPX"), Some((Kind::Index, "SPX")));
        for bad in [
            "",
            "EUR",
            "FX:",
            "FX:eur",
            "STOCK:AAPL/..",
            "NEWS:AAPL",
            "STOCK:A B",
            "STOCK:TOOLONGSYMBOLX",
        ] {
            assert_eq!(parse_key(bad), None, "{bad:?} should be rejected");
        }
    }

    #[test]
    fn dates_become_timestamps() {
        assert_eq!(date_ms("1970-01-01", 0), Some(0));
        assert_eq!(date_ms("2026-11-27", 15), Some(NOW));
        assert_eq!(date_ms("2024-02-29", 0), Some(1_709_164_800_000));
        assert_eq!(date_ms("nonsense", 0), None);
    }

    #[test]
    fn frankfurter_rates_are_inverted_to_dollar_values() {
        let (ts, rates) = parse_frankfurter(&fixture("frankfurter.json")).unwrap();
        assert_eq!(ts, date_ms("2026-11-26", 15).unwrap());
        // 0.91116 EUR per USD → one euro is worth about 1.0975 dollars.
        assert!((rates["EUR"] - 1.0 / 0.91116).abs() < 1e-12);
        assert!(rates.contains_key("GBP") && rates.contains_key("JPY"));
        assert!(!rates.contains_key("USD"));
        assert!(parse_frankfurter("{}").is_none());
        assert!(parse_frankfurter("<html>").is_none());
    }

    #[test]
    fn coinbase_rates_cover_crypto_and_minor_currencies() {
        let rates = parse_coinbase(&fixture("coinbase.json")).unwrap();
        assert!((rates["BTC"] - 1.0 / 0.0000161878437387).abs() < 1e-3);
        assert!(rates["BTC"] > 10_000.0 && rates["ETH"] > 100.0);
        assert!(rates["VND"] < 0.001 && rates["KWD"] > 1.0);
        assert!(parse_coinbase(r#"{"data":{}}"#).is_none());
    }

    #[test]
    fn currency_api_codes_are_upper_cased() {
        let (ts, rates) = parse_currency_api(&fixture("currency-api.json")).unwrap();
        assert_eq!(ts, date_ms("2026-11-26", 0).unwrap());
        assert!(rates.contains_key("AFN") && rates.contains_key("BTC"));
        assert!((rates["EUR"] - 1.0 / 0.91098563).abs() < 1e-9);
    }

    #[test]
    fn yahoo_stock_quote() {
        let quote = fresh(parse_yahoo(&fixture("yahoo-aapl.json"), Kind::Stock, NOW));
        assert_eq!(quote.price, 355.58);
        assert_eq!(quote.currency.as_deref(), Some("USD"));
        assert_eq!(quote.name.as_deref(), Some("Apple Inc."));
        assert_eq!(quote.ts, 1_795_640_402_000);
        assert_eq!(quote.source, "Yahoo Finance");
        // The fixture's regular session is 14:30–18:00 UTC on the 27th.
        assert_eq!(quote.market.as_deref(), Some("open"));
        let later = fresh(parse_yahoo(
            &fixture("yahoo-aapl.json"),
            Kind::Stock,
            NOW + 6 * 3_600_000,
        ));
        assert_eq!(later.market.as_deref(), Some("closed"));
    }

    #[test]
    fn yahoo_index_has_no_currency() {
        let quote = fresh(parse_yahoo(&fixture("yahoo-gspc.json"), Kind::Index, NOW));
        assert_eq!(quote.price, 7182.78);
        assert_eq!(quote.currency, None);
    }

    #[test]
    fn london_prices_in_pence_become_pounds() {
        let quote = fresh(parse_yahoo(&fixture("yahoo-shel-l.json"), Kind::Stock, NOW));
        assert_eq!(quote.currency.as_deref(), Some("GBP"));
        assert!((quote.price - 36.235).abs() < 1e-9);
    }

    #[test]
    fn yahoo_unknown_symbol() {
        assert_eq!(
            parse_yahoo(&fixture("yahoo-unknown.json"), Kind::Stock, NOW),
            Outcome::NotFound
        );
        assert_eq!(
            parse_yahoo("not json", Kind::Stock, NOW),
            Outcome::Failed(Failure::Other)
        );
    }

    #[test]
    fn yahoo_symbols() {
        assert_eq!(yahoo_symbol(Kind::Stock, "AAPL").as_deref(), Some("AAPL"));
        assert_eq!(yahoo_symbol(Kind::Stock, "BRK.B").as_deref(), Some("BRK-B"));
        assert_eq!(
            yahoo_symbol(Kind::Stock, "SHEL.L").as_deref(),
            Some("SHEL.L")
        );
        assert_eq!(yahoo_symbol(Kind::Index, "SPX").as_deref(), Some("^GSPC"));
        assert_eq!(yahoo_symbol(Kind::Index, "NOPE"), None);
        assert_eq!(encode("^GSPC"), "%5EGSPC");
        assert_eq!(encode("BRK-B"), "BRK-B");
    }

    // The keyed providers are exercised against the response shapes in their documentation.
    #[test]
    fn finnhub_quote() {
        let body = r#"{"c":261.74,"d":1.2,"dp":0.46,"h":263.31,"l":260.68,"o":261.07,"pc":259.45,"t":1582641000}"#;
        let quote = fresh(parse_finnhub(body, NOW));
        assert_eq!((quote.price, quote.ts), (261.74, 1_582_641_000_000));
        assert_eq!(quote.currency.as_deref(), Some("USD"));
        assert_eq!(
            parse_finnhub(
                r#"{"c":0,"d":null,"dp":null,"h":0,"l":0,"o":0,"pc":0,"t":0}"#,
                NOW
            ),
            Outcome::NotFound
        );
        assert_eq!(
            parse_finnhub(r#"{"error":"Invalid API key"}"#, NOW),
            Outcome::Failed(Failure::Other)
        );
    }

    #[test]
    fn twelvedata_quote() {
        let body = r#"{"symbol":"AAPL","name":"Apple Inc","exchange":"NASDAQ","currency":"USD","datetime":"2021-09-16",
            "timestamp":1631772000,"open":"148.44","close":"148.79","is_market_open":false}"#;
        let quote = fresh(parse_twelvedata(body, Kind::Stock, NOW));
        assert_eq!(quote.price, 148.79);
        assert_eq!(quote.name.as_deref(), Some("Apple Inc"));
        assert_eq!(quote.market.as_deref(), Some("closed"));
        let missing = r#"{"code":404,"message":"**symbol** not found","status":"error"}"#;
        assert_eq!(
            parse_twelvedata(missing, Kind::Stock, NOW),
            Outcome::NotFound
        );
        let limited =
            r#"{"code":429,"message":"You have run out of API credits","status":"error"}"#;
        assert_eq!(
            parse_twelvedata(limited, Kind::Stock, NOW),
            Outcome::Failed(Failure::RateLimited)
        );
    }

    #[test]
    fn alphavantage_quote() {
        let body = r#"{"Global Quote":{"01. symbol":"IBM","05. price":"133.2300","07. latest trading day":"2021-09-16"}}"#;
        let quote = fresh(parse_alphavantage(body, NOW));
        assert_eq!(quote.price, 133.23);
        assert_eq!(quote.ts, date_ms("2021-09-16", 21).unwrap());
        assert_eq!(
            parse_alphavantage(r#"{"Global Quote":{}}"#, NOW),
            Outcome::NotFound
        );
        let limited = r#"{"Information":"Thank you for using Alpha Vantage! Our standard API rate limit is 25 requests per day."}"#;
        assert_eq!(
            parse_alphavantage(limited, NOW),
            Outcome::Failed(Failure::RateLimited)
        );
    }

    #[test]
    fn cached_quotes_serialise_the_way_the_ui_expects() {
        let quote = Quote {
            price: 1.5,
            currency: None,
            ts: 1,
            source: "x".into(),
            name: None,
            market: None,
            stale: false,
        };
        assert_eq!(
            serde_json::to_string(&QuoteState::Quote(quote)).unwrap(),
            r#"{"price":1.5,"ts":1,"source":"x"}"#
        );
        let missing = QuoteState::Missing { error: "no_source" };
        assert_eq!(
            serde_json::to_string(&missing).unwrap(),
            r#"{"error":"no_source"}"#
        );
    }

    /// A real request to every keyless source. Not run by default (it needs the network):
    ///   cargo test live_smoke -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_smoke() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let client = reqwest::Client::builder()
                .user_agent("Mozilla/5.0 (compatible; Muny-smoke-test/1.0)")
                .timeout(Duration::from_secs(9))
                .connect_timeout(Duration::from_secs(5))
                .build()
                .unwrap();
            let now = now_ms();
            let started = std::time::Instant::now();
            let rates =
                fetch_rates(&client, &["EUR".into(), "VND".into()], &["BTC".into()], now).await;
            println!("rates in {:?}:", started.elapsed());
            for (key, outcome) in &rates {
                println!("  {key}: {outcome:?}");
            }
            assert!(matches!(rates["FX:EUR"], Outcome::Fresh(_)));
            assert!(matches!(rates["CRYPTO:BTC"], Outcome::Fresh(_)));
            for (kind, symbol) in [
                (Kind::Stock, "AAPL"),
                (Kind::Index, "SPX"),
                (Kind::Stock, "ZZZZQQ"),
            ] {
                let started = std::time::Instant::now();
                let outcome = fetch_symbol(&client, Provider::Yahoo, None, kind, symbol, now).await;
                println!("yahoo {symbol} in {:?}: {outcome:?}", started.elapsed());
            }
        });
    }

    #[test]
    fn freshness_windows() {
        assert!(ttl(Kind::Fx) > ttl(Kind::Stock));
        // Shares: a minute while the market is open, ten once it has closed, and even a manual
        // refresh waits ten seconds.
        let quote = |market: &str| Quote {
            price: 1.0,
            currency: None,
            ts: NOW,
            source: "test".into(),
            name: None,
            market: Some(market.into()),
            stale: false,
        };
        assert_eq!(serve_window(Kind::Stock, &quote("open"), false), 60_000);
        assert_eq!(serve_window(Kind::Stock, &quote("closed"), false), 600_000);
        assert_eq!(serve_window(Kind::Index, &quote("closed"), true), 10_000);
        assert_eq!(serve_window(Kind::Crypto, &quote("24h"), false), 15_000);
        assert_eq!(serve_window(Kind::Fx, &quote("daily"), true), 2_000);
        assert!(!too_old(Kind::Fx, 20 * 3_600_000));
        assert!(too_old(Kind::Fx, 30 * 3_600_000));
        assert!(too_old(Kind::Stock, 11 * 60_000));
    }
}
