//! Badge Lithavo : signale à l'API Lithavo que le joueur est en jeu, pour que les autres joueurs Lithavo voient le logo
//! devant son pseudo, sa tenue et ses émotes (réglage « Montrer ma tenue et mes émotes »).
//!
//! Le compte est prouvé comme sur un serveur Minecraft : l'API donne un défi, le launcher le déclare à Mojang (« join »),
//! puis l'API vérifie auprès de Mojang (« hasJoined »). Le jeton Minecraft n'est envoyé qu'à Mojang. Rien n'est
//! enregistré sur le disque.
use anyhow::{anyhow, Result};
use futures_util::future::{BoxFuture, FutureExt, Shared};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex};

use crate::core::launch::LaunchAuth;
use crate::look::{can_share_emote, shared_look};
use crate::net::{request, Opts};
use crate::util::*;

fn dev() -> bool {
    cfg!(debug_assertions)
}

/// Adresse de l'API (lithavo.config.json › apiUrl) ; vide : badge visible du joueur seulement.
pub fn badge_api() -> String {
    if dev() {
        if let Ok(v) = std::env::var("LITHAVO_API_URL") {
            if !v.trim().is_empty() {
                return v.trim().to_string();
            }
        }
    }
    env!("LITHAVO_API_URL").trim().to_string()
}

/// Serveur de session officiel ; remplaçable uniquement en développement, pour les essais.
fn mojang() -> String {
    if dev() {
        if let Ok(v) = std::env::var("LITHAVO_SESSION_SERVER") {
            return v;
        }
    }
    "https://sessionserver.mojang.com".into()
}

/// Refus de l'API : `code` est l'un de ses identifiants d'erreur (session_expired, too_many_requests…).
#[derive(Debug, Clone)]
pub struct ApiError {
    pub code: String,
}
impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.code)
    }
}
impl std::error::Error for ApiError {}

/// Message expliqué au joueur, qui garde le code de l'API pour les fonctions qui l'expliquent elles-mêmes.
#[derive(Debug, Clone)]
pub struct CodedError {
    pub code: String,
    pub message: String,
}
impl std::fmt::Display for CodedError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for CodedError {}

/// Code de l'API porté par une erreur.
pub fn code_of(e: &anyhow::Error) -> String {
    if let Some(a) = e.downcast_ref::<ApiError>() {
        return a.code.clone();
    }
    e.downcast_ref::<CodedError>().map(|c| c.code.clone()).unwrap_or_default()
}

pub fn api_url(action: &str) -> String {
    let url = badge_api();
    format!("{url}{}a={action}", if url.contains('?') { '&' } else { '?' })
}

pub async fn api_call(action: &str, body: Value, retries: u32) -> Result<Value> {
    let res = request(&api_url(action), &Opts::default().method("POST").body(body).timeout(10000).retries(retries)).await?;
    let status = res.status();
    let data: Option<Value> = res.json().await.ok();
    match data {
        Some(d) if status.is_success() && truthy(&d["ok"]) => Ok(d),
        d => {
            let code = d.as_ref().and_then(|d| d["error"].as_str()).filter(|s| !s.is_empty()).map(String::from).unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
            Err(ApiError { code }.into())
        }
    }
}

/// Prouve le compte auprès de Mojang, comme en rejoignant un serveur ; renvoie le défi à présenter à l'API.
pub async fn prove_account(auth: &LaunchAuth) -> Result<String> {
    let r = api_call("begin", json!({}), 1).await?;
    let server_id = vstr(&r["serverId"]);
    if server_id.len() != 40 || !server_id.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c)) {
        return Err(anyhow!("invalid_challenge"));
    }
    let uuid = auth.uuid.replace('-', "").to_lowercase();
    let join = request(
        &format!("{}/session/minecraft/join", mojang()),
        &Opts::default().method("POST").body(json!({ "accessToken": auth.access_token, "selectedProfile": uuid, "serverId": server_id })).timeout(10000).retries(1),
    )
    .await?;
    let st = join.status().as_u16();
    if !join.status().is_success() {
        return Err(ApiError { code: if st >= 500 || st == 429 { "mojang_unavailable".into() } else { format!("mojang_{st}") } }.into());
    }
    Ok(server_id)
}

struct Session {
    token: String,
    /// tenue connue de l'API
    look: Mutex<String>,
    games: Mutex<HashSet<String>>,
    timer: tokio_util::sync::CancellationToken,
}

type SessionFut = Shared<BoxFuture<'static, Option<Arc<Session>>>>;
static SESSIONS: LazyLock<Mutex<HashMap<String, SessionFut>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static LAST_ERROR: Mutex<String> = Mutex::new(String::new());

fn set_error(e: impl std::fmt::Display) {
    *LAST_ERROR.lock().unwrap() = e.to_string();
}

async fn open(auth: LaunchAuth) -> Option<Arc<Session>> {
    let r: Result<Arc<Session>> = async {
        let server_id = prove_account(&auth).await?;
        let look = shared_look(&crate::settings::get()).await;
        let r = api_call("verify", json!({ "serverId": server_id, "name": auth.name, "look": look }), 1).await?;
        let every = r["every"].as_f64().filter(|x| *x > 0.0).unwrap_or(120.0).clamp(30.0, 240.0);
        let s = Arc::new(Session { token: vstr(&r["token"]), look: Mutex::new(look), games: Mutex::new(HashSet::new()), timer: Default::default() });
        let (token, stop) = (s.token.clone(), s.timer.clone());
        tauri::async_runtime::spawn(async move {
            let mut iv = tokio::time::interval(std::time::Duration::from_secs_f64(every));
            iv.tick().await;
            loop {
                tokio::select! {
                    _ = stop.cancelled() => break,
                    _ = iv.tick() => {
                        if let Err(e) = api_call("ping", json!({ "token": token }), 1).await {
                            set_error(e);
                        }
                    }
                }
            }
        });
        set_error("");
        Ok(s)
    }
    .await;
    match r {
        Ok(s) => Some(s),
        Err(e) => {
            // sans conséquence pour la partie : les autres ne verront simplement pas le badge
            set_error(&e);
            eprintln!("[badge] {e}");
            None
        }
    }
}

/// Début de partie. `key` distingue les parties : deux instances lancées avec le même compte partagent la session.
pub async fn badge_start(key: String, mut auth: LaunchAuth) {
    // essais : compte fictif, connu seulement du faux serveur de session local
    if dev() {
        if let Some(a) = std::env::var("LITHAVO_DEV_BADGE").ok().and_then(|v| serde_json::from_str::<Value>(&v).ok()) {
            auth = LaunchAuth { name: vstr(&a["name"]), uuid: vstr(&a["uuid"]), access_token: vstr(&a["accessToken"]), user_type: vstr(&a["userType"]), xuid: None };
        }
    }
    if !crate::settings::get_bool("badge") || badge_api().is_empty() || auth.user_type != "msa" {
        return;
    }
    let uuid = auth.uuid.clone();
    let fut = {
        let mut m = SESSIONS.lock().unwrap();
        m.entry(uuid.clone()).or_insert_with(|| open(auth).boxed().shared()).clone()
    };
    match fut.await {
        None => {
            SESSIONS.lock().unwrap().remove(&uuid);
        }
        Some(s) => {
            s.games.lock().unwrap().insert(key);
        }
    }
}

/// Fin de partie (ou badge désactivé) : le joueur est effacé de l'API.
pub async fn badge_stop(key: Option<String>) {
    let all: Vec<(String, SessionFut)> = SESSIONS.lock().unwrap().iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    for (uuid, fut) in all {
        let Some(s) = fut.await else { continue };
        if let Some(k) = &key {
            let mut g = s.games.lock().unwrap();
            if !g.remove(k) || !g.is_empty() {
                continue;
            }
        }
        SESSIONS.lock().unwrap().remove(&uuid);
        s.timer.cancel();
        let _ = api_call("leave", json!({ "token": s.token }), 1).await;
    }
}

async fn live_sessions() -> Vec<Arc<Session>> {
    let all: Vec<SessionFut> = SESSIONS.lock().unwrap().values().cloned().collect();
    let mut out = vec![];
    for f in all {
        if let Some(s) = f.await {
            out.push(s);
        }
    }
    out
}

/// Tenue ou réglage de partage modifié pendant une partie : les autres joueurs la voient en une minute environ.
pub async fn badge_look_changed() {
    for s in live_sessions().await {
        let look = shared_look(&crate::settings::get()).await;
        if *s.look.lock().unwrap() == look {
            continue;
        }
        *s.look.lock().unwrap() = look.clone();
        // une tenue refusée (API plus ancienne, par exemple) ne gêne pas le badge
        if let Err(e) = api_call("ping", json!({ "token": s.token, "look": look }), 1).await {
            set_error(e);
        }
    }
}

/// Émote lancée dans la partie `key` (identifiant vide : fin d'une émote en boucle).
pub async fn badge_emote(key: &str, id: &str, looped: bool) {
    if !id.is_empty() && !can_share_emote(&crate::settings::get(), id).await {
        return;
    }
    for s in live_sessions().await {
        if s.games.lock().unwrap().contains(key) {
            // sans nouvel essai : une émote en retard n'intéresse plus personne
            if let Err(e) = api_call("emote", json!({ "token": s.token, "emote": id, "loop": looped }), 0).await {
                eprintln!("[badge] émote : {e}");
            }
        }
    }
}

/// État affiché dans les paramètres.
pub async fn badge_status() -> Value {
    if badge_api().is_empty() {
        return json!({ "configured": false });
    }
    let r: Result<Value> = async {
        let res = request(&api_url("status"), &Opts::default().timeout(8000).retries(0)).await?;
        let status = res.status().as_u16();
        let d: Value = res.json().await?;
        if !truthy(&d["ok"]) || d["service"] != "lithavo" {
            return Err(anyhow!("{}", d["error"].as_str().map(String::from).unwrap_or_else(|| format!("HTTP {status}"))));
        }
        let mut v = json!({ "configured": true, "online": d["online"].as_f64().unwrap_or(0.0), "looks": d["version"].as_f64().unwrap_or(0.0) >= 2.0 });
        let err = LAST_ERROR.lock().unwrap().clone();
        if !err.is_empty() {
            v["error"] = json!(err);
        }
        Ok(v)
    }
    .await;
    r.unwrap_or_else(|e| json!({ "configured": true, "error": e.to_string() }))
}
