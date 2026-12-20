//! Téléchargements en parallèle : reprise (Range sur le fichier .part), détection de blocage, vérification SHA-1 à
//! la volée, URL de secours, et un même fichier jamais téléchargé deux fois en même temps par deux tâches.
use anyhow::{anyhow, Result};
use futures_util::{stream, StreamExt, TryStreamExt};
use serde::Serialize;
use sha1::Digest;
use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_util::sync::CancellationToken;

use crate::net::{user_agent, CLIENT};
use crate::tr;
use crate::util::{absolute, cancelled, ensure_dir, now_ms, sha1_file, sleep_ms};

static CONCURRENCY: AtomicUsize = AtomicUsize::new(12);

pub fn set_default_concurrency(n: usize) {
    CONCURRENCY.store(n.clamp(1, 64), Ordering::Relaxed);
}

pub fn default_concurrency() -> usize {
    CONCURRENCY.load(Ordering::Relaxed)
}

#[derive(Clone, Debug, Default)]
pub struct DlItem {
    pub url: String,
    pub path: PathBuf,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    /// URL de secours essayées si la principale échoue
    pub fallback: Vec<String>,
}

impl DlItem {
    pub fn new(url: impl Into<String>, path: impl Into<PathBuf>, sha1: Option<String>, size: Option<u64>) -> DlItem {
        DlItem { url: url.into(), path: path.into(), sha1, size, fallback: vec![] }
    }
}

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DlProgress {
    pub done: usize,
    pub total: usize,
    pub bytes: i64,
    pub total_bytes: i64,
    pub speed: f64,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Verify {
    /// vérification rapide (taille)
    #[default]
    Size,
    /// vérification SHA-1 complète (réparation)
    Hash,
}

impl Verify {
    pub fn from_str(s: &str) -> Verify {
        if s == "hash" {
            Verify::Hash
        } else {
            Verify::Size
        }
    }
}

pub type ProgressFn = Arc<dyn Fn(&DlProgress) + Send + Sync>;

#[derive(Clone, Default)]
pub struct DlOptions {
    pub concurrency: Option<usize>,
    pub cancel: Option<CancellationToken>,
    pub verify: Verify,
    pub on_progress: Option<ProgressFn>,
}

/// Erreur HTTP d'un téléchargement (404 et 403 : inutile de réessayer la même adresse).
#[derive(Debug)]
struct DlHttp {
    status: u16,
    file: String,
}
impl std::fmt::Display for DlHttp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&tr!("HTTP {0} pour {1}", self.status, self.file))
    }
}
impl std::error::Error for DlHttp {}

fn file_name(p: &Path) -> String {
    p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
}

pub async fn is_valid(item: &DlItem, mode: Verify) -> bool {
    let Ok(st) = tokio::fs::metadata(&item.path).await else { return false };
    if !st.is_file() {
        return false;
    }
    if let Some(s) = item.size {
        if s > 0 && st.len() != s {
            return false;
        }
    }
    if mode == Verify::Hash {
        if let Some(h) = &item.sha1 {
            return sha1_file(&item.path).await.map(|d| d == h.to_lowercase()).unwrap_or(false);
        }
    }
    if item.size.is_none() && st.len() == 0 {
        return false;
    }
    true
}

/// Exécute `f` sur chaque élément avec une concurrence limitée ; arrêt à la première erreur.
pub async fn pool<T, F, Fut>(items: Vec<T>, concurrency: usize, f: F, cancel: Option<&CancellationToken>) -> Result<()>
where
    F: Fn(T) -> Fut,
    Fut: Future<Output = Result<()>>,
{
    let cancel = cancel.cloned();
    stream::iter(items.into_iter().map(Ok::<T, anyhow::Error>))
        .try_for_each_concurrent(concurrency.max(1), |it| {
            let c = cancel.clone();
            let fut = f(it);
            async move {
                if c.as_ref().map(|t| t.is_cancelled()).unwrap_or(false) {
                    return Err(cancelled());
                }
                fut.await
            }
        })
        .await
}

/// Télécharge un fichier avec reprise, détection de blocage et vérification SHA-1 à la volée.
async fn download_one(item: &DlItem, url: &str, cancel: Option<&CancellationToken>, on_bytes: &(dyn Fn(i64) + Send + Sync)) -> Result<()> {
    if let Some(parent) = item.path.parent() {
        ensure_dir(parent).await?;
    }
    let part = PathBuf::from(format!("{}.part", item.path.to_string_lossy()));
    let mut hash = sha1::Sha1::new();
    let mut start = 0u64;
    if let Ok(pst) = tokio::fs::metadata(&part).await {
        if pst.len() > 0 && item.size.map(|s| s == 0 || pst.len() < s).unwrap_or(true) {
            start = pst.len();
        } else {
            let _ = tokio::fs::remove_file(&part).await;
        }
    }
    let mut req = CLIENT.get(url).header("User-Agent", user_agent());
    if start > 0 {
        req = req.header("Range", format!("bytes={start}-"));
    }
    let send = tokio::time::timeout(Duration::from_secs(25), req.send());
    let res = match cancel {
        Some(t) => tokio::select! { r = send => r, _ = t.cancelled() => return Err(cancelled()) },
        None => send.await,
    };
    let res = res.map_err(|_| anyhow!(tr!("Téléchargement bloqué (aucune donnée reçue)")))??;
    let status = res.status().as_u16();
    if status == 416 {
        // La partie locale est déjà complète ou invalide : on repart de zéro.
        let _ = tokio::fs::remove_file(&part).await;
        return Err(anyhow!(tr!("Plage invalide, nouvelle tentative")));
    }
    if !res.status().is_success() {
        return Err(DlHttp { status, file: file_name(&item.path) }.into());
    }
    let append = status == 206 && start > 0;
    if append {
        // Re-hacher la partie déjà présente
        let mut f = tokio::fs::File::open(&part).await?;
        let mut buf = vec![0u8; 1 << 16];
        loop {
            let n = f.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
        }
        on_bytes(start as i64);
    }
    let file = if append {
        tokio::fs::OpenOptions::new().append(true).open(&part).await?
    } else {
        tokio::fs::File::create(&part).await?
    };
    let mut ws = tokio::io::BufWriter::with_capacity(1 << 17, file);
    let mut body = res.bytes_stream();
    loop {
        let next = tokio::time::timeout(Duration::from_secs(25), body.next());
        let chunk = match cancel {
            Some(t) => tokio::select! { c = next => c, _ = t.cancelled() => return Err(cancelled()) },
            None => next.await,
        };
        let chunk = match chunk {
            Err(_) => return Err(anyhow!(tr!("Téléchargement bloqué (aucune donnée reçue)"))),
            Ok(None) => break,
            Ok(Some(c)) => c?,
        };
        hash.update(&chunk);
        on_bytes(chunk.len() as i64);
        ws.write_all(&chunk).await?;
    }
    ws.flush().await?;
    drop(ws);
    let digest = hex::encode(hash.finalize());
    if let Some(h) = &item.sha1 {
        if digest != h.to_lowercase() {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(anyhow!(tr!("Somme de contrôle invalide pour {0}", file_name(&item.path))));
        }
    }
    if let Some(s) = item.size {
        if s > 0 {
            let len = tokio::fs::metadata(&part).await?.len();
            if len != s {
                let _ = tokio::fs::remove_file(&part).await;
                return Err(anyhow!(tr!("Taille inattendue pour {0}", file_name(&item.path))));
            }
        }
    }
    let _ = tokio::fs::remove_file(&item.path).await;
    tokio::fs::rename(&part, &item.path).await?;
    Ok(())
}

async fn download_with_retry(item: &DlItem, cancel: Option<&CancellationToken>, on_bytes: &(dyn Fn(i64) + Send + Sync)) -> Result<()> {
    let mut urls = vec![item.url.clone()];
    urls.extend(item.fallback.iter().cloned());
    let mut last_err = String::new();
    for url in &urls {
        for attempt in 0..4u32 {
            if cancel.map(|t| t.is_cancelled()).unwrap_or(false) {
                return Err(cancelled());
            }
            let received = Arc::new(Mutex::new(0i64));
            let r2 = received.clone();
            let counted = move |n: i64| {
                *r2.lock().unwrap() += n;
                on_bytes(n);
            };
            match download_one(item, url, cancel, &counted).await {
                Ok(()) => return Ok(()),
                Err(e) => {
                    // on retire les octets comptés d'une tentative ratée
                    on_bytes(-*received.lock().unwrap());
                    if crate::util::is_cancelled(&e) || cancel.map(|t| t.is_cancelled()).unwrap_or(false) {
                        return Err(cancelled());
                    }
                    last_err = e.to_string();
                    if e.downcast_ref::<DlHttp>().map(|h| h.status == 404 || h.status == 403).unwrap_or(false) {
                        break; // inutile de réessayer cette URL
                    }
                    sleep_ms(400 * 2u64.pow(attempt)).await;
                }
            }
        }
    }
    Err(anyhow!(tr!("Échec du téléchargement de {0} : {1}", file_name(&item.path), last_err)))
}

/// Téléchargements en cours, par fichier de destination, partagés entre toutes les tâches.
static INFLIGHT: LazyLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

async fn download_shared(item: &DlItem, mode: Verify, cancel: Option<&CancellationToken>, on_bytes: &(dyn Fn(i64) + Send + Sync)) -> Result<()> {
    let key = absolute(&item.path).to_string_lossy().to_lowercase();
    let lock = INFLIGHT.lock().unwrap().entry(key.clone()).or_default().clone();
    let guard = match cancel {
        Some(t) => tokio::select! { g = lock.lock() => g, _ = t.cancelled() => return Err(cancelled()) },
        None => lock.lock().await,
    };
    // déjà téléchargé par une autre tâche pendant l'attente
    let r = if is_valid(item, mode).await { Ok(()) } else { download_with_retry(item, cancel, on_bytes).await };
    drop(guard);
    if Arc::strong_count(&lock) <= 2 {
        INFLIGHT.lock().unwrap().remove(&key);
    }
    r
}

struct ProgressState {
    done: usize,
    bytes: i64,
    samples: Vec<(u64, i64)>,
    last: u64,
}

pub async fn download_all(items: Vec<DlItem>, opts: &DlOptions) -> Result<(usize, i64)> {
    let mode = opts.verify;
    // Déduplication par chemin
    let mut map: HashMap<String, DlItem> = HashMap::new();
    let mut order: Vec<String> = vec![];
    for it in items {
        if it.url.is_empty() || it.path.as_os_str().is_empty() {
            continue;
        }
        let k = absolute(&it.path).to_string_lossy().to_string();
        if !map.contains_key(&k) {
            order.push(k.clone());
        }
        map.insert(k, it);
    }
    let all: Vec<DlItem> = order.into_iter().filter_map(|k| map.remove(&k)).collect();

    // 1) Vérification des fichiers existants (en parallèle, sans réseau)
    let needed = Arc::new(Mutex::new(Vec::<DlItem>::new()));
    {
        let needed = needed.clone();
        pool(
            all,
            if mode == Verify::Hash { 8 } else { 48 },
            move |it| {
                let needed = needed.clone();
                async move {
                    if !is_valid(&it, mode).await {
                        needed.lock().unwrap().push(it);
                    }
                    Ok(())
                }
            },
            opts.cancel.as_ref(),
        )
        .await?;
    }
    let mut needed = std::mem::take(&mut *needed.lock().unwrap());
    let total = needed.len();
    let total_bytes: i64 = needed.iter().map(|i| i.size.unwrap_or(0) as i64).sum();
    let state = Arc::new(Mutex::new(ProgressState { done: 0, bytes: 0, samples: vec![], last: 0 }));
    let cb = opts.on_progress.clone();
    let report = {
        let state = state.clone();
        Arc::new(move |force: bool| {
            let mut s = state.lock().unwrap();
            let now = now_ms();
            if !force && now.saturating_sub(s.last) < 100 {
                return;
            }
            s.last = now;
            let b = s.bytes;
            s.samples.push((now, b));
            while s.samples.len() > 2 && now - s.samples[0].0 > 3000 {
                s.samples.remove(0);
            }
            let first = s.samples[0];
            let speed = if now - first.0 > 200 { ((b - first.1) as f64 * 1000.0) / (now - first.0) as f64 } else { 0.0 };
            let p = DlProgress { done: s.done, total, bytes: b, total_bytes: total_bytes.max(b), speed };
            drop(s);
            if let Some(cb) = &cb {
                cb(&p);
            }
        })
    };
    report(true);
    if total == 0 {
        return Ok((0, 0));
    }
    // Les gros fichiers d'abord : meilleure utilisation de la bande passante en fin de file.
    needed.sort_by(|a, b| b.size.unwrap_or(0).cmp(&a.size.unwrap_or(0)));
    let conc = opts.concurrency.unwrap_or_else(default_concurrency);
    {
        let cancel = opts.cancel.clone();
        let state = state.clone();
        let report = report.clone();
        pool(
            needed,
            conc,
            move |it| {
                let cancel = cancel.clone();
                let state = state.clone();
                let report = report.clone();
                async move {
                    let st2 = state.clone();
                    let rep2 = report.clone();
                    let on_bytes = move |n: i64| {
                        st2.lock().unwrap().bytes += n;
                        rep2(false);
                    };
                    download_shared(&it, mode, cancel.as_ref(), &on_bytes).await?;
                    state.lock().unwrap().done += 1;
                    report(false);
                    Ok(())
                }
            },
            opts.cancel.as_ref(),
        )
        .await?;
    }
    report(true);
    let bytes = state.lock().unwrap().bytes;
    Ok((total, bytes))
}

pub async fn download_file(item: DlItem, opts: &DlOptions) -> Result<(usize, i64)> {
    download_all(vec![item], opts).await
}
