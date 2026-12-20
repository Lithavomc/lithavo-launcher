//! Requêtes HTTP : délai d'expiration, nouvelles tentatives (erreurs réseau, 5xx, 429), User-Agent, cache JSON en
//! mémoire et sur disque (dernière copie renvoyée hors ligne).
use anyhow::{anyhow, Result};
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

use crate::tr;
use crate::util::{cancelled, now_ms, p, read_json, sha1, sleep_ms, write_json};

pub const APP_VERSION: &str = env!("LITHAVO_VERSION");

pub fn user_agent() -> String {
    format!("LithavoLauncher/{APP_VERSION} (Minecraft launcher; Tauri)")
}

pub static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .user_agent(user_agent())
        .connect_timeout(Duration::from_secs(20))
        .pool_idle_timeout(Duration::from_secs(60))
        .build()
        .expect("client HTTP")
});

/// Réponse HTTP en erreur (code, adresse et début du corps), comme `HttpError`.
#[derive(Debug)]
pub struct HttpError {
    pub status: u16,
    pub url: String,
    pub body: String,
}

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let host = url::Url::parse(&self.url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
        let body = if self.body.is_empty() { String::new() } else { format!(" : {}", self.body.chars().take(300).collect::<String>()) };
        f.write_str(&tr!("HTTP {0} sur {1}{2}", self.status, host, body))
    }
}
impl std::error::Error for HttpError {}

pub fn http_status(e: &anyhow::Error) -> Option<u16> {
    e.downcast_ref::<HttpError>().map(|h| h.status)
}

#[derive(Clone, Default)]
pub struct Opts {
    pub method: Option<String>,
    pub headers: Vec<(String, String)>,
    pub body: Option<Value>,
    pub raw_body: Option<Vec<u8>>,
    pub form: Option<Vec<(String, String)>>,
    pub retries: Option<u32>,
    pub timeout_ms: Option<u64>,
    pub cancel: Option<CancellationToken>,
}

impl Opts {
    pub fn header(mut self, k: &str, v: impl Into<String>) -> Self {
        self.headers.push((k.to_string(), v.into()));
        self
    }
    pub fn timeout(mut self, ms: u64) -> Self {
        self.timeout_ms = Some(ms);
        self
    }
    pub fn retries(mut self, n: u32) -> Self {
        self.retries = Some(n);
        self
    }
    pub fn body(mut self, v: Value) -> Self {
        self.body = Some(v);
        self
    }
    pub fn cancel(mut self, t: &CancellationToken) -> Self {
        self.cancel = Some(t.clone());
        self
    }
    pub fn method(mut self, m: &str) -> Self {
        self.method = Some(m.to_string());
        self
    }
}

fn host_of(url: &str) -> String {
    url::Url::parse(url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default()
}

/// Requête avec délai, nouvelles tentatives et annulation. La réponse est renvoyée telle quelle (même en 4xx).
pub async fn request(url: &str, opts: &Opts) -> Result<reqwest::Response> {
    let retries = opts.retries.unwrap_or(3);
    let mut last_err = String::new();
    for attempt in 0..=retries {
        let has_body = opts.form.is_some() || opts.body.is_some() || opts.raw_body.is_some();
        let method = opts.method.clone().unwrap_or_else(|| if has_body { "POST".into() } else { "GET".into() });
        let mut req = CLIENT.request(reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET), url);
        req = req.timeout(Duration::from_millis(opts.timeout_ms.unwrap_or(30000)));
        let mut has_accept = false;
        for (k, v) in &opts.headers {
            if k.eq_ignore_ascii_case("accept") {
                has_accept = true;
            }
            req = req.header(k, v);
        }
        if let Some(form) = &opts.form {
            let body = form.iter().map(|(k, v)| format!("{}={}", urlencode(k), urlencode(v))).collect::<Vec<_>>().join("&");
            req = req.header("Content-Type", "application/x-www-form-urlencoded").body(body);
        } else if let Some(b) = &opts.body {
            req = req.header("Content-Type", "application/json").body(serde_json::to_vec(b)?);
            if !has_accept {
                req = req.header("Accept", "application/json");
            }
        } else if let Some(raw) = &opts.raw_body {
            req = req.body(raw.clone());
        }
        let fut = req.send();
        let res = match &opts.cancel {
            Some(t) => tokio::select! {
                r = fut => r,
                _ = t.cancelled() => return Err(cancelled()),
            },
            None => fut.await,
        };
        match res {
            Ok(r) => {
                let st = r.status().as_u16();
                if (st >= 500 || st == 429) && attempt < retries {
                    let ra: f64 = r.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|s| s.parse().ok()).unwrap_or(0.0);
                    let wait = if ra > 0.0 { (ra * 1000.0).min(10000.0) as u64 } else { 600 * 2u64.pow(attempt) };
                    sleep_ms(wait).await;
                    continue;
                }
                return Ok(r);
            }
            Err(e) => {
                last_err = if e.is_timeout() { tr!("Délai réseau dépassé") } else { e.to_string() };
                if opts.cancel.as_ref().map(|t| t.is_cancelled()).unwrap_or(false) {
                    return Err(cancelled());
                }
                if attempt < retries {
                    sleep_ms(500 * 2u64.pow(attempt)).await;
                }
            }
        }
    }
    Err(anyhow!(tr!("Réseau indisponible ({0}) : {1}", host_of(url), last_err)))
}

pub fn urlencode(s: &str) -> String {
    // comme URLSearchParams : espaces en « + », le reste en %XX
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Comme encodeURIComponent.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub async fn ok_or_http(res: reqwest::Response, url: &str) -> Result<reqwest::Response> {
    if res.status().is_success() {
        return Ok(res);
    }
    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    Err(HttpError { status, url: url.to_string(), body }.into())
}

pub async fn get_json<T: DeserializeOwned>(url: &str, opts: &Opts) -> Result<T> {
    let res = ok_or_http(request(url, opts).await?, url).await?;
    let bytes = res.bytes().await?;
    Ok(serde_json::from_slice(&bytes)?)
}

pub async fn get_value(url: &str, opts: &Opts) -> Result<Value> {
    get_json(url, opts).await
}

pub async fn post_json(url: &str, body: Value, opts: &Opts) -> Result<Value> {
    let mut o = opts.clone();
    o.method = Some("POST".into());
    o.body = Some(body);
    get_json(url, &o).await
}

pub async fn get_text(url: &str, opts: &Opts) -> Result<String> {
    let res = ok_or_http(request(url, opts).await?, url).await?;
    Ok(res.text().await?)
}

pub async fn get_bytes(url: &str, opts: &Opts) -> Result<Vec<u8>> {
    let res = ok_or_http(request(url, opts).await?, url).await?;
    Ok(res.bytes().await?.to_vec())
}

// ------------------------------------------------------------ cache

static MEM: LazyLock<Mutex<HashMap<String, (u64, Value)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// JSON mis en cache en mémoire et sur disque ; en cas de panne réseau, la dernière copie disque est renvoyée.
pub async fn cached_json(url: &str, ttl_ms: u64, opts: &Opts, disk: bool) -> Result<Value> {
    let key = format!("{url}{}", opts.body.as_ref().map(|b| b.to_string()).unwrap_or_default());
    if let Some((t, v)) = MEM.lock().unwrap().get(&key) {
        if now_ms().saturating_sub(*t) < ttl_ms {
            return Ok(v.clone());
        }
    }
    let file = p::cache().join("http").join(format!("{}.json", sha1(key.as_bytes())));
    if disk && ttl_ms > 0 {
        if let Ok(m) = std::fs::metadata(&file) {
            let mt = crate::util::mtime_ms(&m) as u64;
            if now_ms().saturating_sub(mt) < ttl_ms {
                if let Ok(v) = read_json::<Value>(&file).await {
                    MEM.lock().unwrap().insert(key.clone(), (mt, v.clone()));
                    return Ok(v);
                }
            }
        }
    }
    match get_value(url, opts).await {
        Ok(v) => {
            MEM.lock().unwrap().insert(key, (now_ms(), v.clone()));
            if disk {
                let (f, v2) = (file.clone(), v.clone());
                tokio::spawn(async move {
                    let _ = write_json(&f, &v2, false).await;
                });
            }
            Ok(v)
        }
        Err(e) => {
            if disk {
                if let Ok(v) = read_json::<Value>(&file).await {
                    return Ok(v);
                }
            }
            Err(e)
        }
    }
}

pub fn clear_mem_cache() {
    MEM.lock().unwrap().clear();
}

/// `cached_json` avec les options par défaut (cache disque compris).
pub async fn cached(url: &str, ttl_ms: u64) -> Result<Value> {
    cached_json(url, ttl_ms, &Opts::default(), true).await
}
