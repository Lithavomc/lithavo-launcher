//! Outils communs : chemins du dossier de données, fichiers (JSON atomique), bus d'événements, erreurs.
use anyhow::{anyhow, Result};
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

use crate::tr;

// ---------------------------------------------------------------- chemins

static ROOT: OnceLock<PathBuf> = OnceLock::new();
static APP: OnceLock<AppHandle> = OnceLock::new();
static RESOURCES: OnceLock<PathBuf> = OnceLock::new();

pub fn set_root(r: PathBuf) {
    let _ = ROOT.set(r);
}
pub fn set_app(app: AppHandle) {
    let _ = APP.set(app);
}
pub fn app() -> Option<&'static AppHandle> {
    APP.get()
}
pub fn set_resources(dir: PathBuf) {
    let _ = RESOURCES.set(dir);
}
/// Dossier des ressources livrées avec l'application (agent Java, mod Companion, icône).
pub fn resources() -> PathBuf {
    RESOURCES.get().cloned().unwrap_or_default()
}

/// Chemins du dossier de données (mêmes noms que dans la version Electron).
pub mod p {
    use super::ROOT;
    use std::path::PathBuf;
    pub fn root() -> PathBuf {
        ROOT.get().cloned().unwrap_or_default()
    }
    pub fn instances() -> PathBuf {
        root().join("instances")
    }
    pub fn meta() -> PathBuf {
        root().join("meta")
    }
    pub fn versions() -> PathBuf {
        meta().join("versions")
    }
    pub fn libraries() -> PathBuf {
        meta().join("libraries")
    }
    pub fn assets() -> PathBuf {
        meta().join("assets")
    }
    pub fn natives() -> PathBuf {
        meta().join("natives")
    }
    pub fn runtimes() -> PathBuf {
        root().join("runtimes")
    }
    pub fn cache() -> PathBuf {
        root().join("cache")
    }
    pub fn backups() -> PathBuf {
        root().join("backups")
    }
    pub fn logs() -> PathBuf {
        root().join("logs")
    }
}

// ---------------------------------------------------------------- erreurs

/// Opération annulée par le joueur (renvoyée à l'interface avec « cancelled »).
#[derive(Debug)]
pub struct Cancelled;
impl std::fmt::Display for Cancelled {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&tr!("Opération annulée"))
    }
}
impl std::error::Error for Cancelled {}

pub fn is_cancelled(e: &anyhow::Error) -> bool {
    e.downcast_ref::<Cancelled>().is_some()
}

pub fn cancelled() -> anyhow::Error {
    anyhow::Error::new(Cancelled)
}

/// Message d'une erreur, sans la chaîne de causes (comme `e.message` en JavaScript).
pub fn err_msg(e: &anyhow::Error) -> String {
    e.to_string()
}

/// Erreur avec un message pour le joueur.
#[macro_export]
macro_rules! fail {
    ($($t:tt)*) => { return Err(anyhow::anyhow!($($t)*)) };
}

// ---------------------------------------------------------------- bus d'événements

type Listener = Arc<dyn Fn(&Value) + Send + Sync>;
static LISTENERS: LazyLock<Mutex<HashMap<String, Vec<Listener>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
/// Canaux internes au moteur, jamais envoyés à l'interface.
const INTERNAL: &[&str] = &["game-server", "agent-open"];

pub mod bus {
    use super::*;
    /// Abonnement interne au moteur (équivalent de `bus.on`).
    pub fn on(channel: &str, f: impl Fn(&Value) + Send + Sync + 'static) {
        LISTENERS.lock().unwrap().entry(channel.to_string()).or_default().push(Arc::new(f));
    }
    /// Événement : abonnés internes, puis toutes les fenêtres (launcher, Menu Lithavo, HUD).
    pub fn emit(channel: &str, payload: Value) {
        let list = LISTENERS.lock().unwrap().get(channel).cloned().unwrap_or_default();
        for f in list {
            f(&payload);
        }
        if !INTERNAL.contains(&channel) {
            send(channel, payload);
        }
    }
    /// Message pour l'interface seulement.
    pub fn send(channel: &str, payload: Value) {
        if let Some(app) = super::app() {
            let _ = app.emit("event", (channel, payload));
        }
    }
}

// ---------------------------------------------------------------- fichiers

pub async fn ensure_dir(dir: &Path) -> Result<()> {
    tokio::fs::create_dir_all(dir).await?;
    Ok(())
}

pub async fn exists(p: &Path) -> bool {
    tokio::fs::metadata(p).await.is_ok()
}

pub async fn read_json<T: DeserializeOwned>(p: &Path) -> Result<T> {
    let text = tokio::fs::read(p).await?;
    Ok(serde_json::from_slice(strip_bom(&text))?)
}

/// JSON lu, ou la valeur de repli s'il est absent ou illisible.
pub async fn read_json_or<T: DeserializeOwned>(p: &Path, fallback: T) -> T {
    read_json(p).await.unwrap_or(fallback)
}

pub fn read_json_sync<T: DeserializeOwned>(p: &Path) -> Result<T> {
    let text = std::fs::read(p)?;
    Ok(serde_json::from_slice(strip_bom(&text))?)
}

fn strip_bom(b: &[u8]) -> &[u8] {
    b.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(b)
}

static FILE_LOCKS: LazyLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Verrou par clé : les tâches d'une même clé s'exécutent l'une après l'autre (équivalent de `serialize`).
pub fn key_lock(key: &str) -> Arc<tokio::sync::Mutex<()>> {
    FILE_LOCKS.lock().unwrap().entry(key.to_string()).or_default().clone()
}

/// JSON comme `JSON.stringify(data, null, 2)`.
pub fn to_json_pretty(data: &Value) -> String {
    serde_json::to_string_pretty(data).unwrap_or_else(|_| "null".into())
}

/// Écriture atomique (fichier temporaire + renommage), une écriture à la fois par fichier.
pub async fn write_json(p: &Path, data: &Value, pretty: bool) -> Result<()> {
    let text = if pretty { to_json_pretty(data) } else { serde_json::to_string(data)? };
    write_text_atomic(p, text.as_bytes()).await
}

pub async fn write_json_t<T: serde::Serialize>(p: &Path, data: &T, pretty: bool) -> Result<()> {
    write_json(p, &serde_json::to_value(data)?, pretty).await
}

pub async fn write_text_atomic(p: &Path, bytes: &[u8]) -> Result<()> {
    let key = format!("json:{}", absolute(p).to_string_lossy().to_lowercase());
    let lock = key_lock(&key);
    let _g = lock.lock().await;
    if let Some(parent) = p.parent() {
        ensure_dir(parent).await?;
    }
    let tmp = PathBuf::from(format!(
        "{}.{}.{}.{}.tmp",
        p.to_string_lossy(),
        std::process::id(),
        now_ms(),
        &uuid::Uuid::new_v4().simple().to_string()[..6]
    ));
    tokio::fs::write(&tmp, bytes).await?;
    let mut i = 0;
    loop {
        match tokio::fs::rename(&tmp, p).await {
            Ok(()) => return Ok(()),
            Err(e) => {
                // Windows : un antivirus ou un lecteur peut verrouiller brièvement le fichier.
                if i < 5 && matches!(e.kind(), std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::ResourceBusy) {
                    i += 1;
                    tokio::time::sleep(std::time::Duration::from_millis(40 * i)).await;
                    continue;
                }
                let _ = tokio::fs::remove_file(&tmp).await;
                return Err(e.into());
            }
        }
    }
}

pub fn absolute(p: &Path) -> PathBuf {
    std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf())
}

pub async fn sha1_file(p: &Path) -> Result<String> {
    hash_file(p, "sha1").await
}

/// Empreinte d'un fichier (sha1, sha256 ou sha512), en hexadécimal.
pub async fn hash_file(p: &Path, algo: &str) -> Result<String> {
    use sha1::Digest;
    use tokio::io::AsyncReadExt;
    let mut f = tokio::fs::File::open(p).await?;
    let mut buf = vec![0u8; 1 << 16];
    macro_rules! run {
        ($h:expr) => {{
            let mut h = $h;
            loop {
                let n = f.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
            }
            hex::encode(h.finalize())
        }};
    }
    Ok(match algo {
        "sha256" => run!(sha2::Sha256::new()),
        "sha512" => run!(sha2::Sha512::new()),
        "md5" => run!(md5::Md5::new()),
        _ => run!(sha1::Sha1::new()),
    })
}

pub fn sha1(data: &[u8]) -> String {
    use sha1::Digest;
    hex::encode(sha1::Sha1::digest(data))
}

pub fn sha256(data: &[u8]) -> String {
    use sha2::Digest;
    hex::encode(sha2::Sha256::digest(data))
}

/// Taille totale d'un dossier (0 s'il est absent).
pub async fn dir_size(dir: &Path) -> u64 {
    let dir = dir.to_path_buf();
    tokio::task::spawn_blocking(move || dir_size_sync(&dir)).await.unwrap_or(0)
}

pub fn dir_size_sync(dir: &Path) -> u64 {
    let mut total = 0;
    for e in walkdir::WalkDir::new(dir).follow_links(false).into_iter().flatten() {
        if e.file_type().is_file() {
            total += e.metadata().map(|m| m.len()).unwrap_or(0);
        }
    }
    total
}

/// Copie récursive ; `filter` reçoit le chemin relatif (séparateurs « / »).
pub async fn copy_dir(src: &Path, dest: &Path, filter: Option<Arc<dyn Fn(&str) -> bool + Send + Sync>>) -> Result<()> {
    let (src, dest) = (src.to_path_buf(), dest.to_path_buf());
    tokio::task::spawn_blocking(move || copy_dir_sync(&src, &dest, filter.as_deref())).await?
}

pub fn copy_dir_sync(src: &Path, dest: &Path, filter: Option<&(dyn Fn(&str) -> bool + Send + Sync)>) -> Result<()> {
    std::fs::create_dir_all(dest)?;
    let mut it = walkdir::WalkDir::new(src).min_depth(1).into_iter();
    while let Some(e) = it.next() {
        let e = e?;
        let rel = e.path().strip_prefix(src).unwrap_or(e.path());
        let rel_s = rel.to_string_lossy().replace('\\', "/");
        if let Some(f) = filter {
            if !f(&rel_s) {
                if e.file_type().is_dir() {
                    it.skip_current_dir();
                }
                continue;
            }
        }
        let d = dest.join(rel);
        if e.file_type().is_dir() {
            std::fs::create_dir_all(&d)?;
        } else if e.file_type().is_file() {
            std::fs::copy(e.path(), &d)?;
        }
    }
    Ok(())
}

/// Chemin relatif (venant d'un modpack, d'une archive…) qui ne doit pas sortir du dossier cible.
pub fn safe_join(base: &Path, rel: &str) -> Result<PathBuf> {
    let root = normalize(&absolute(base));
    let target = normalize(&root.join(rel));
    if target != root && !target.starts_with(&root) {
        return Err(anyhow!(tr!("Chemin refusé (hors du dossier) : {0}", rel)));
    }
    Ok(target)
}

/// Résout « . » et « .. » sans toucher au disque (comme path.resolve).
pub fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

// ---------------------------------------------------------------- maven

/// « group:artifact:version[:classifier][@ext] » → chemin relatif maven.
pub fn maven_path(name: &str) -> String {
    let (coord, ext) = match name.find('@') {
        Some(i) => (&name[..i], &name[i + 1..]),
        None => (name, "jar"),
    };
    let parts: Vec<&str> = coord.split(':').collect();
    let group = parts.first().copied().unwrap_or("");
    let artifact = parts.get(1).copied().unwrap_or("");
    let version = parts.get(2).copied().unwrap_or("");
    let file = match parts.get(3) {
        Some(c) if !c.is_empty() => format!("{artifact}-{version}-{c}.{ext}"),
        _ => format!("{artifact}-{version}.{ext}"),
    };
    let mut segs: Vec<String> = group.split('.').map(String::from).collect();
    segs.extend([artifact.to_string(), version.to_string(), file]);
    segs.join("/")
}

/// Clé de déduplication d'une bibliothèque (sans la version).
pub fn lib_key(name: &str) -> String {
    let base = name.split('@').next().unwrap_or("");
    let parts: Vec<&str> = base.split(':').collect();
    let mut k = format!("{}:{}", parts.first().unwrap_or(&""), parts.get(1).unwrap_or(&""));
    if let Some(c) = parts.get(3) {
        if !c.is_empty() {
            k.push(':');
            k.push_str(c);
        }
    }
    k
}

// ---------------------------------------------------------------- divers

pub async fn sleep_ms(ms: u64) {
    tokio::time::sleep(std::time::Duration::from_millis(ms)).await
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Date de modification d'un fichier, en millisecondes (comme `stat.mtimeMs`).
pub fn mtime_ms(m: &std::fs::Metadata) -> f64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// Nom de dossier sûr, comme `slugify` (accents retirés, 40 caractères au plus).
pub fn slugify(s: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        let base = strip_accent(ch);
        for c in base.chars() {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ' ' | '-') {
                out.push(c);
            }
        }
    }
    let trimmed = out.trim();
    let mut dashed = String::new();
    let mut prev_space = false;
    for c in trimmed.chars() {
        if c.is_whitespace() {
            if !prev_space {
                dashed.push('-');
            }
            prev_space = true;
        } else {
            dashed.push(c);
            prev_space = false;
        }
    }
    let cut: String = dashed.chars().take(40).collect();
    if cut.is_empty() {
        "instance".into()
    } else {
        cut
    }
}

/// Lettre sans accent (décomposition NFD limitée aux lettres latines courantes).
pub fn strip_accent(c: char) -> String {
    const MAP: &[(&str, char)] = &[
        ("ÀÁÂÃÄÅ", 'A'),
        ("àáâãäå", 'a'),
        ("ÈÉÊË", 'E'),
        ("èéêë", 'e'),
        ("ÌÍÎÏ", 'I'),
        ("ìíîï", 'i'),
        ("ÒÓÔÕÖ", 'O'),
        ("òóôõö", 'o'),
        ("ÙÚÛÜ", 'U'),
        ("ùúûü", 'u'),
        ("Ý", 'Y'),
        ("ýÿ", 'y'),
        ("Ç", 'C'),
        ("ç", 'c'),
        ("Ñ", 'N'),
        ("ñ", 'n'),
    ];
    for (set, base) in MAP {
        if set.contains(c) {
            return base.to_string();
        }
    }
    // marques diacritiques combinantes (U+0300 à U+036F) : retirées
    if ('\u{300}'..='\u{36f}').contains(&c) {
        return String::new();
    }
    c.to_string()
}

/// Taille lisible (« 12 Mo »), comme `formatBytes`.
pub fn format_bytes(n: u64) -> String {
    if n < 1024 {
        return tr!("{0} o", n);
    }
    let units = [tr!("Ko"), tr!("Mo"), tr!("Go"), tr!("To")];
    let mut v = n as f64;
    let mut i = 0usize;
    v /= 1024.0;
    while v >= 1024.0 && i < units.len() - 1 {
        v /= 1024.0;
        i += 1;
    }
    format!("{} {}", js_fixed(v, if v < 10.0 { 1 } else { 0 }), units[i])
}

/// `Number.toFixed` (arrondi au plus proche, comme JavaScript pour ces tailles).
pub fn js_fixed(v: f64, digits: usize) -> String {
    format!("{:.*}", digits, v)
}

/// UUID hors ligne (v3 de « OfflinePlayer:<nom> »), comme le serveur Minecraft.
pub fn uuid_from_offline_name(name: &str) -> String {
    use md5::Digest;
    let mut h: [u8; 16] = md5::Md5::digest(format!("OfflinePlayer:{name}").as_bytes()).into();
    h[6] = (h[6] & 0x0f) | 0x30;
    h[8] = (h[8] & 0x3f) | 0x80;
    hex::encode(h)
}

/// Argument n° i d'un appel de l'interface, converti (valeur par défaut si absent ou null).
pub fn arg<T: DeserializeOwned + Default>(args: &[Value], i: usize) -> T {
    args.get(i).filter(|v| !v.is_null()).and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default()
}

/// Argument obligatoire (erreur claire s'il manque ou n'a pas le bon type).
pub fn arg_req<T: DeserializeOwned>(args: &[Value], i: usize) -> Result<T> {
    let v = args.get(i).cloned().unwrap_or(Value::Null);
    serde_json::from_value(v).map_err(|e| anyhow!("argument {i} : {e}"))
}

/// Texte d'un argument (« String(x) » en JavaScript : null et absent donnent "").
pub fn arg_str(args: &[Value], i: usize) -> String {
    match args.get(i) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(v) => v.to_string(),
    }
}

pub fn arg_bool(args: &[Value], i: usize) -> bool {
    truthy(args.get(i).unwrap_or(&Value::Null))
}

/// Vérité au sens JavaScript (`!!x`).
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// Texte d'une valeur JSON ("" si ce n'est pas une chaîne).
pub fn vstr(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}

/// Champ texte d'un objet JSON ("" s'il est absent).
pub fn vget<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("")
}

/// `a || b` de JavaScript : `a` s'il est « vrai », sinon `b`.
pub fn or<'a>(a: &'a Value, b: &'a Value) -> &'a Value {
    if truthy(a) {
        a
    } else {
        b
    }
}

/// Objet JSON sans les champs « undefined » (None), comme une valeur envoyée à l'interface par Electron.
pub fn obj(fields: Vec<(&str, Option<Value>)>) -> Value {
    let mut m = serde_json::Map::new();
    for (k, v) in fields {
        if let Some(v) = v {
            m.insert(k.to_string(), v);
        }
    }
    Value::Object(m)
}

/// Valeur présente si « vraie » au sens JavaScript (`x || undefined`).
pub fn some_truthy(v: &Value) -> Option<Value> {
    truthy(v).then(|| v.clone())
}

/// Valeur présente si non nulle (`x ?? undefined`).
pub fn some_val(v: &Value) -> Option<Value> {
    (!v.is_null()).then(|| v.clone())
}

/// Comparaison de textes pour un tri à l'écran, comme `localeCompare(b, 'fr', { sensitivity: 'base' })` :
/// sans tenir compte de la casse ni des accents, la ponctuation avant les chiffres et les lettres.
pub fn cmp_fr(a: &str, b: &str) -> std::cmp::Ordering {
    let fold = |s: &str| -> String { s.chars().flat_map(|c| strip_accent(c).chars().collect::<Vec<_>>()).collect::<String>().to_lowercase() };
    let (fa, fb) = (fold(a), fold(b));
    let key = |c: char| (if c.is_alphanumeric() { 1 } else { 0 }, c);
    fa.chars().map(key).cmp(fb.chars().map(key)).then_with(|| a.cmp(b))
}
