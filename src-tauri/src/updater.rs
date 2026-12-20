//! Mises à jour du launcher, même protocole que la version Electron (flux « generic » d'electron-updater) : un dossier
//! HTTPS contenant latest.yml (beta.yml pour les versions bêta) et l'installateur. Le fichier téléchargé est vérifié
//! avec l'empreinte SHA-512 annoncée avant d'être lancé. Canal bêta : dossier « beta/ » de l'API Lithavo, servi aux
//! seuls comptes qui ont un rôle (jeton du compte dans l'en-tête X-Lithavo-Token).
use anyhow::{anyhow, Result};
use base64::Engine;
use futures_util::StreamExt;
use serde_json::{json, Map, Value};
use sha2::Digest;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use tokio::io::AsyncWriteExt;

use crate::beta::beta_build;
use crate::net::{self, Opts};
use crate::settings;
use crate::shared::compare_versions;
use crate::tr;
use crate::util::*;

const BUILT_IN_FEED: &str = env!("LITHAVO_UPDATE_URL");

static STATE: LazyLock<Mutex<Value>> = LazyLock::new(|| Mutex::new(json!({ "status": "idle", "current": net::APP_VERSION })));
/// version proposée : (version, fichier, sha512, taille, flux)
static OFFER: Mutex<Option<(String, String, String, u64, String)>> = Mutex::new(None);
static DOWNLOADED: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);
/// canal public pour cette vérification : la bêta n'avait rien à proposer
static BETA_EMPTY: AtomicBool = AtomicBool::new(false);
static CONFIGURED: Mutex<String> = Mutex::new(String::new());
static TIMER: AtomicU64 = AtomicU64::new(0);

fn state() -> Value {
    STATE.lock().unwrap().clone()
}

fn set(patch: Value) {
    let s = {
        let mut st = STATE.lock().unwrap();
        if let (Some(o), Some(p)) = (st.as_object_mut(), patch.as_object()) {
            for (k, v) in p {
                if v.is_null() {
                    o.remove(k);
                } else {
                    o.insert(k.clone(), v.clone());
                }
            }
        }
        st.clone()
    };
    bus::emit("update", s);
}

pub fn feed_url() -> String {
    let s = settings::get_str("updateFeedUrl");
    let e = std::env::var("LITHAVO_UPDATE_URL").unwrap_or_default();
    [s.as_str(), e.as_str(), BUILT_IN_FEED].iter().map(|x| x.trim()).find(|x| !x.is_empty()).unwrap_or("").to_string()
}

/// Canal bêta : toujours suivi par une version bêta ; une version publique le suit si le joueur a un rôle et l'a
/// choisi. Sans rôle ou sans API : canal public.
fn beta_feed() -> String {
    let api = crate::badge::badge_api();
    if !(beta_build() || settings::get_bool("betaChannel")) || crate::role_state::role_of(None).role.is_empty() || api.is_empty() {
        return String::new();
    }
    let base = api.split(['?', '#']).next().unwrap_or("");
    let dir = match base.rfind('/') {
        Some(i) => &base[..=i],
        None => base,
    };
    format!("{dir}beta/")
}

// une version bêta n'a pas de canal public (la version publique n'est pas encore téléchargeable)
fn current_feed() -> String {
    if beta_build() {
        return beta_feed();
    }
    let b = if BETA_EMPTY.load(Ordering::SeqCst) { String::new() } else { beta_feed() };
    if b.is_empty() {
        feed_url()
    } else {
        b
    }
}

/// HTTPS obligatoire (sauf adresse locale, pour les essais) : latest.yml porte l'empreinte de l'installateur.
pub fn validate_feed(url: &str) -> Option<String> {
    if url.is_empty() {
        return None;
    }
    let Ok(u) = url::Url::parse(url) else { return Some(tr!("Adresse invalide.")) };
    let host = u.host_str().unwrap_or("");
    let local = host == "127.0.0.1" || host == "localhost" || host == "[::1]" || host == "::1";
    if u.scheme() != "https" && !(u.scheme() == "http" && local) {
        return Some(tr!("L’adresse doit commencer par https:// (http:// n’est accepté que pour une adresse locale de test)."));
    }
    None
}

/// Les essais peuvent forcer le fonctionnement hors application installée (LITHAVO_FORCE_DEV_UPDATE=1).
fn active() -> bool {
    !cfg!(debug_assertions) || std::env::var("LITHAVO_FORCE_DEV_UPDATE").as_deref() == Ok("1")
}

/// Source utilisable, ou état « désactivé » publié.
fn usable_feed() -> Option<String> {
    let url = current_feed();
    let invalid = validate_feed(&url);
    if url.is_empty() || invalid.is_some() || !active() {
        let reason = if url.is_empty() {
            "no-feed"
        } else if invalid.is_some() {
            "invalid-feed"
        } else {
            "dev"
        };
        set(json!({ "status": "disabled", "error": invalid, "feed": if url.is_empty() { Value::Null } else { json!(url) }, "disabledReason": reason }));
        return None;
    }
    *CONFIGURED.lock().unwrap() = url.clone();
    Some(url)
}

// ------------------------------------------------------------------ latest.yml

/// Lecture du sous-ensemble YAML écrit par l'outil de publication (clés simples, liste « files », blocs |).
pub fn parse_yml(text: &str) -> Value {
    fn scalar(s: &str) -> Value {
        let t = s.trim();
        if (t.starts_with('\'') && t.ends_with('\'') && t.len() >= 2) || (t.starts_with('"') && t.ends_with('"') && t.len() >= 2) {
            let inner = &t[1..t.len() - 1];
            if t.starts_with('"') {
                return serde_json::from_str::<String>(t).map(Value::String).unwrap_or_else(|_| json!(inner));
            }
            return json!(inner.replace("''", "'"));
        }
        if let Ok(n) = t.parse::<u64>() {
            return json!(n);
        }
        json!(t)
    }
    let lines: Vec<&str> = text.lines().collect();
    let mut out = Map::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        i += 1;
        if line.trim().is_empty() || line.trim_start().starts_with('#') || line.starts_with(' ') || line.starts_with('-') {
            continue;
        }
        let Some((k, v)) = line.split_once(':') else { continue };
        let v = v.trim();
        if v == "|" || v == ">" || v == "|-" || v == ">-" {
            let mut block = vec![];
            while i < lines.len() && (lines[i].starts_with(' ') || lines[i].trim().is_empty()) {
                block.push(lines[i].trim_start().to_string());
                i += 1;
            }
            let sep = if v.starts_with('>') { " " } else { "\n" };
            out.insert(k.trim().into(), json!(block.join(sep).trim_end()));
        } else if v.is_empty() {
            // liste d'objets (« - url: … ») ou de valeurs
            let mut items: Vec<Value> = vec![];
            while i < lines.len() && (lines[i].starts_with(' ') || lines[i].starts_with('-')) {
                let l = lines[i].trim_start();
                i += 1;
                if let Some(rest) = l.strip_prefix("- ") {
                    match rest.split_once(':') {
                        Some((ik, iv)) if !rest.starts_with('\'') && !rest.starts_with('"') => {
                            let mut m = Map::new();
                            m.insert(ik.trim().into(), scalar(iv));
                            items.push(Value::Object(m));
                        }
                        _ => items.push(scalar(rest)),
                    }
                } else if let (Some(Value::Object(m)), Some((ik, iv))) = (items.last_mut(), l.split_once(':')) {
                    m.insert(ik.trim().into(), scalar(iv));
                }
            }
            out.insert(k.trim().into(), Value::Array(items));
        } else {
            out.insert(k.trim().into(), scalar(v));
        }
    }
    Value::Object(out)
}

fn strip_tags(s: &str) -> String {
    regex::Regex::new(r"<[^>]+>").unwrap().replace_all(s, "").to_string()
}

fn notes_of(n: &Value) -> Option<String> {
    match n {
        Value::String(s) => Some(strip_tags(s).trim().chars().take(4000).collect()),
        Value::Array(a) => Some(a.iter().map(|x| format!("{} : {}", vstr(&x["version"]), strip_tags(&vstr(&x["note"])))).collect::<Vec<_>>().join("\n").chars().take(4000).collect()),
        _ => None,
    }
}

fn friendly(e: &anyhow::Error) -> String {
    let m = err_msg(e);
    if let Some(code) = net::http_status(e) {
        if code == 404 {
            return tr!("latest.yml est introuvable à l’adresse configurée.");
        }
    }
    let l = m.to_lowercase();
    if l.contains("dns") || l.contains("connect") || l.contains("timed out") || l.contains("délai") {
        return tr!("Serveur de mises à jour injoignable. Vérifiez votre connexion ou l’adresse configurée.");
    }
    m.lines().next().unwrap_or("").chars().take(300).collect()
}

async fn feed_opts(url: &str) -> Opts {
    let mut o = Opts::default().timeout(20000).retries(1);
    if url == beta_feed() {
        o = o.header("X-Lithavo-Token", &crate::friends::lithavo_token(false).await.unwrap_or_default());
    }
    o
}

fn join(feed: &str, file: &str) -> String {
    if file.starts_with("https://") || file.starts_with("http://") {
        return file.to_string();
    }
    let base = if feed.ends_with('/') { feed.to_string() } else { format!("{feed}/") };
    format!("{base}{}", file.split('/').map(net::encode_uri_component).collect::<Vec<_>>().join("/"))
}

/// Lit le fichier du canal et publie l'état (disponible ou à jour).
async fn check_once(feed: &str) -> Result<()> {
    set(json!({ "status": "checking", "error": null, "disabledReason": null }));
    // la bêta (1.0.0-beta.N) suit beta.yml ; une version publique ne propose que des versions publiques
    let channel = if beta_build() { "beta.yml" } else { "latest.yml" };
    let text = net::ok_or_http(net::request(&join(feed, channel), &feed_opts(feed).await).await?, channel).await?.text().await?;
    let y = parse_yml(&text);
    let version = vstr(&y["version"]);
    if version.is_empty() {
        return Err(anyhow!(tr!("latest.yml est introuvable à l’adresse configurée.")));
    }
    let prerelease = version.contains('-');
    if compare_versions(&version, net::APP_VERSION) <= 0 || (prerelease && !beta_build() && feed != beta_feed()) {
        set(json!({ "status": "not-available", "version": null, "checkedAt": now_ms() }));
        return Ok(());
    }
    let file = y["files"].as_array().and_then(|f| f.iter().find(|x| vstr(&x["url"]).to_lowercase().ends_with(".exe")).cloned()).unwrap_or(Value::Null);
    let path = if file.is_null() { vstr(&y["path"]) } else { vstr(&file["url"]) };
    let sha = if file.is_null() { vstr(&y["sha512"]) } else { vstr(&file["sha512"]) };
    let size = file["size"].as_u64().unwrap_or(0);
    if path.is_empty() || sha.is_empty() {
        return Err(anyhow!(tr!("latest.yml est introuvable à l’adresse configurée.")));
    }
    *OFFER.lock().unwrap() = Some((version.clone(), path, sha, size, feed.to_string()));
    set(json!({ "status": "available", "version": version, "releaseDate": y["releaseDate"], "notes": notes_of(&y["releaseNotes"]), "checkedAt": now_ms() }));
    crate::notify::notify(&tr!("Lithavo {0} est disponible", version), &tr!("Ouvrez Paramètres › À propos pour la télécharger."));
    Ok(())
}

pub async fn get_update_state() -> Value {
    let st = vstr(&state()["status"]);
    if st == "idle" || st == "disabled" {
        let _ = usable_feed();
    }
    let mut s = state();
    let feed = current_feed();
    s["feed"] = if feed.is_empty() { Value::Null } else { json!(feed) };
    s["beta"] = json!(!beta_feed().is_empty());
    s
}

pub async fn check_for_update() -> Value {
    let Some(feed) = usable_feed() else { return state() };
    let st = vstr(&state()["status"]);
    if st == "downloading" || st == "downloaded" {
        return state();
    }
    BETA_EMPTY.store(false, Ordering::SeqCst);
    if let Err(e) = check_once(&feed).await {
        let m = err_msg(&e);
        let code = net::http_status(&e);
        let is_beta = !beta_feed().is_empty() && feed == beta_feed();
        if is_beta && (code == Some(401) || m.contains("session_expired")) {
            // jeton périmé : un nouveau, puis un seul nouvel essai
            let _ = crate::friends::lithavo_token(true).await;
            return retry().await;
        }
        if !beta_build() && is_beta && (code == Some(404) || m.contains("unknown_file")) {
            // aucune bêta publiée : la version publique est proposée
            BETA_EMPTY.store(true, Ordering::SeqCst);
            return retry().await;
        }
        set(json!({ "status": "error", "error": friendly(&e) }));
    }
    state()
}

async fn retry() -> Value {
    let Some(feed) = usable_feed() else { return state() };
    if let Err(e) = check_once(&feed).await {
        set(json!({ "status": "error", "error": friendly(&e) }));
    }
    state()
}

pub async fn download_update() -> Result<Value> {
    if usable_feed().is_none() {
        return Err(anyhow!(tr!("Aucune source de mises à jour configurée.")));
    }
    let st = vstr(&state()["status"]);
    if st != "available" && st != "error" {
        return Ok(state());
    }
    let Some((version, file, sha, size, feed)) = OFFER.lock().unwrap().clone() else { return Ok(state()) };
    set(json!({ "status": "downloading", "progress": 0, "error": null }));
    match download(&version, &file, &sha, size, &feed).await {
        Ok(p) => {
            *DOWNLOADED.lock().unwrap() = Some(p);
            set(json!({ "status": "downloaded", "version": version, "progress": 1 }));
            crate::notify::notify_with(&tr!("Lithavo {0} est prête", version), &tr!("Redémarrez le launcher pour l’installer."), true);
        }
        Err(e) => set(json!({ "status": "error", "error": friendly(&e) })),
    }
    Ok(state())
}

async fn download(version: &str, file: &str, sha: &str, size: u64, feed: &str) -> Result<std::path::PathBuf> {
    let dir = p::cache().join("lithavo-launcher-updater");
    ensure_dir(&dir).await?;
    let name = file.rsplit('/').next().unwrap_or("installer.exe");
    let safe: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "._- ".contains(*c)).collect();
    let dest = dir.join(if safe.to_lowercase().ends_with(".exe") { safe } else { format!("Lithavo-Setup-{version}.exe") });
    let part = dir.join("installer.part");
    let res = net::ok_or_http(net::request(&join(feed, file), &feed_opts(feed).await.timeout(600_000).retries(2)).await?, file).await?;
    let total = res.content_length().unwrap_or(size).max(1);
    let mut out = tokio::fs::File::create(&part).await?;
    let mut hasher = sha2::Sha512::new();
    let mut done: u64 = 0;
    let started = std::time::Instant::now();
    let mut last = 0u128;
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        hasher.update(&chunk);
        out.write_all(&chunk).await?;
        done += chunk.len() as u64;
        let ms = started.elapsed().as_millis();
        if ms - last > 250 {
            last = ms;
            let speed = done as f64 / (ms as f64 / 1000.0).max(0.001);
            set(json!({ "status": "downloading", "progress": (done as f64 / total as f64).min(1.0), "bytesPerSecond": speed }));
        }
    }
    out.flush().await?;
    drop(out);
    let got = base64::engine::general_purpose::STANDARD.encode(hasher.finalize());
    if got != sha.trim() {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(anyhow!(tr!("Le fichier téléchargé ne correspond pas à l’empreinte annoncée par latest.yml : mise à jour refusée par sécurité.")));
    }
    let _ = tokio::fs::remove_file(&dest).await;
    tokio::fs::rename(&part, &dest).await?;
    Ok(dest)
}

pub async fn install_update() -> Result<()> {
    let file = DOWNLOADED.lock().unwrap().clone();
    let Some(file) = file.filter(|_| state()["status"] == "downloaded") else { return Err(anyhow!(tr!("Aucune mise à jour téléchargée."))) };
    if !crate::core::game::running_ids().is_empty() {
        return Err(anyhow!(tr!("Fermez le jeu avant d’installer la mise à jour : le launcher va redémarrer.")));
    }
    // installateur en mode assisté (barre de progression), qui relance Lithavo à la fin
    std::process::Command::new(&file).args(["/P", "/R"]).spawn().map_err(|e| anyhow!(tr!("Impossible de lancer l’installateur : {0}", e)))?;
    if let Some(app) = crate::util::app() {
        app.exit(0);
    }
    Ok(())
}

/// Vérifications automatiques : peu après le démarrage, puis toutes les 6 heures.
pub fn schedule_update_checks() {
    let n = TIMER.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        sleep_ms(15_000).await;
        loop {
            if TIMER.load(Ordering::SeqCst) != n {
                return;
            }
            if settings::get_bool("autoUpdateCheck") {
                check_for_update().await;
            }
            sleep_ms(6 * 3600 * 1000).await;
        }
    });
}

/// Réglage modifié : nouvelle adresse prise en compte immédiatement.
pub fn on_update_settings_changed() {
    BETA_EMPTY.store(false, Ordering::SeqCst);
    if current_feed() != *CONFIGURED.lock().unwrap() {
        *STATE.lock().unwrap() = json!({ "status": "idle", "current": net::APP_VERSION });
        let _ = usable_feed();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn yml() {
        let y = parse_yml("version: 1.0.0-beta.3\nfiles:\n  - url: Lithavo-Setup.exe\n    sha512: abc==\n    size: 1234\npath: Lithavo-Setup.exe\nsha512: abc==\nreleaseDate: '2026-12-18T10:00:00.000Z'\nreleaseNotes: |\n  Ligne 1\n  Ligne 2\n");
        assert_eq!(y["version"], "1.0.0-beta.3");
        assert_eq!(y["files"][0]["url"], "Lithavo-Setup.exe");
        assert_eq!(y["files"][0]["size"], 1234);
        assert_eq!(y["releaseDate"], "2026-12-18T10:00:00.000Z");
        assert_eq!(y["releaseNotes"], "Ligne 1\nLigne 2");
    }
}
