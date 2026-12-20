//! Amis Lithavo, et compte identifié pour les codes d'instance (API version 3).
//!
//! La liste d'amis est facultative et s'active compte par compte. Chaque demande doit être acceptée par l'autre. Le
//! launcher signale une fois par minute ce que le joueur a choisi de montrer (réglage friendsShow).
//!
//! Le compte est prouvé auprès de Mojang comme pour le badge. L'API rend alors un jeton propre à Lithavo, gardé chiffré
//! sur ce PC : il ne donne accès ni au compte Microsoft, ni à Minecraft.
use anyhow::{anyhow, Result};
use base64::Engine;
use futures_util::future::{BoxFuture, FutureExt, Shared};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

use crate::auth::accounts::{get_account, get_launch_auth, list_accounts, social_token};
use crate::badge::{api_call, badge_api, code_of, prove_account, ApiError, CodedError};
use crate::core::launch::LaunchAuth;
use crate::net::{cached_json, request, Opts};
use crate::presence::{current_server, is_private_address};
use crate::tr;
use crate::util::*;

fn dev() -> bool {
    cfg!(debug_assertions)
}

/// Erreurs de l'API expliquées au joueur.
fn explain(e: anyhow::Error) -> anyhow::Error {
    let Some(api) = e.downcast_ref::<ApiError>() else { return e };
    let code = api.code.clone();
    let text = match code.as_str() {
        "unknown_action" => tr!("Le serveur Lithavo ne propose pas encore cette fonction."),
        "too_many_requests" => tr!("Trop d’essais rapprochés : réessayez dans une minute."),
        "mojang_unavailable" => tr!("Mojang ne répond pas pour le moment : réessayez dans quelques minutes."),
        "not_verified" => tr!("Mojang n’a pas confirmé votre compte : réessayez, ou reconnectez-le dans « Comptes »."),
        "self" => tr!("C’est votre propre pseudo."),
        "too_many_friends" => tr!("Votre liste d’amis est pleine."),
        "too_many_requests_sent" => tr!("Trop de demandes en attente : annulez-en une avant d’en envoyer d’autres."),
        "too_many_codes" => tr!("Vous avez déjà 20 codes actifs : supprimez-en un."),
        "unknown_code" => tr!("Ce code n’existe pas ou a expiré."),
        "too_many_files" => tr!("Cette instance contient trop de fichiers pour être partagée par code : exportez-la plutôt."),
        _ => tr!("Le serveur Lithavo a refusé la demande ({0}).", code),
    };
    CodedError { code, message: text }.into()
}

// ------------------------------------------------------------------ compte identifié

/// Compte Microsoft actif, seul à pouvoir être identifié.
fn active_account() -> Option<Value> {
    let id = crate::settings::active_account_id();
    let acc = (!id.is_empty()).then(|| get_account(&id)).flatten().or_else(|| list_accounts().into_iter().next());
    acc.filter(|a| a["type"] == "msa")
}

async fn auth_of(acc: &Value) -> Result<LaunchAuth> {
    if dev() {
        if let Some(a) = std::env::var("LITHAVO_DEV_BADGE").ok().and_then(|v| serde_json::from_str::<Value>(&v).ok()) {
            return Ok(LaunchAuth { name: vstr(&a["name"]), uuid: vstr(&a["uuid"]), access_token: vstr(&a["accessToken"]), user_type: vstr(&a["userType"]), xuid: None });
        }
    }
    Ok(get_launch_auth(Some(acc["id"].as_str().unwrap_or(""))).await?.0)
}

type TokenFut = Shared<BoxFuture<'static, Result<String, String>>>;
static SIGNING: LazyLock<Mutex<HashMap<String, TokenFut>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Jeton Lithavo du compte, demandé la première fois (ou quand l'ancien n'est plus accepté).
async fn signin(acc: &Value, renew: bool) -> Result<String> {
    let id = vstr(&acc["id"]);
    if !renew {
        let saved = social_token::get(&id);
        if !saved.is_empty() {
            return Ok(saved);
        }
    }
    let fut = {
        let mut m = SIGNING.lock().unwrap();
        m.entry(id.clone())
            .or_insert_with(|| {
                let acc = acc.clone();
                let id = id.clone();
                async move {
                    let r: Result<String> = async {
                        let auth = auth_of(&acc).await?;
                        let server_id = prove_account(&auth).await?;
                        let r = api_call("signin", json!({ "serverId": server_id, "name": auth.name }), 0).await?;
                        let token = vstr(&r["token"]);
                        social_token::set(&id, &token).await?;
                        Ok(token)
                    }
                    .await;
                    SIGNING.lock().unwrap().remove(&id);
                    // le code de l'API est gardé dans le texte de l'erreur partagée
                    r.map_err(|e| match e.downcast_ref::<ApiError>() {
                        Some(a) => format!("\u{1}{}", a.code),
                        None => e.to_string(),
                    })
                }
                .boxed()
                .shared()
            })
            .clone()
    };
    fut.await.map_err(|s| match s.strip_prefix('\u{1}') {
        Some(code) => ApiError { code: code.to_string() }.into(),
        None => anyhow!(s),
    })
}

/// Appel au nom du compte actif (ou du compte donné).
pub async fn social_call(action: &str, body: Value, acc: Option<Value>) -> Result<Value> {
    if badge_api().is_empty() {
        return Err(anyhow!(tr!("Le serveur Lithavo n’est pas configuré dans cette version.")));
    }
    let Some(acc) = acc.or_else(active_account) else {
        return Err(anyhow!(tr!("Connectez un compte Microsoft : c’est lui qui prouve votre pseudo.")));
    };
    let with_token = |token: String| {
        let mut b = body.as_object().cloned().unwrap_or_default();
        b.insert("token".into(), json!(token));
        Value::Object(b)
    };
    let r: Result<Value> = async {
        let token = signin(&acc, false).await?;
        match api_call(action, with_token(token), 0).await {
            Err(e) if e.downcast_ref::<ApiError>().map(|a| a.code == "session_expired").unwrap_or(false) => api_call(action, with_token(signin(&acc, true).await?), 0).await,
            r => r,
        }
    }
    .await;
    r.map_err(explain)
}

/// Jeton Lithavo du compte actif (fichiers des versions bêta) ; renew : en demander un nouveau.
pub async fn lithavo_token(renew: bool) -> Result<String> {
    match active_account() {
        Some(acc) if !badge_api().is_empty() => signin(&acc, renew).await,
        _ => Ok(String::new()),
    }
}

/// Appel anonyme (lecture d'un code).
pub async fn public_call(action: &str, body: Value) -> Result<Value> {
    if badge_api().is_empty() {
        return Err(anyhow!(tr!("Le serveur Lithavo n’est pas configuré dans cette version.")));
    }
    api_call(action, body, 0).await.map_err(explain)
}

// ------------------------------------------------------------------ liste d'amis

struct GameInfo {
    uuid: String,
    game: String,
    since: u64,
}

static STATE: LazyLock<Mutex<Value>> = LazyLock::new(|| Mutex::new(empty("off", None)));
static EVERY: AtomicU64 = AtomicU64::new(60);
static LAST_POLL: AtomicU64 = AtomicU64::new(0);
static GAMES: LazyLock<Mutex<HashMap<String, GameInfo>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn empty(status: &str, account: Option<Value>) -> Value {
    let mut v = json!({ "status": status, "friends": [], "received": [], "sent": [] });
    if let Some(a) = account {
        v["account"] = a;
    }
    v
}

fn plain(uuid: &str) -> String {
    uuid.replace('-', "").to_lowercase()
}

fn enabled_for(acc: &Value) -> bool {
    let u = plain(acc["uuid"].as_str().unwrap_or(""));
    crate::settings::get()["friendsFor"].as_array().map(|a| a.iter().any(|x| x == &u)).unwrap_or(false)
}

fn account_of(acc: &Value) -> Value {
    json!({ "uuid": plain(acc["uuid"].as_str().unwrap_or("")), "name": acc["username"] })
}

fn state() -> Value {
    STATE.lock().unwrap().clone()
}

fn publish(next: Value) {
    *STATE.lock().unwrap() = next.clone();
    bus::emit("friends", next);
}

/// État de départ pour le compte actif, sans appel réseau.
fn base() -> Value {
    if badge_api().is_empty() {
        return empty("unavailable", None);
    }
    let Some(acc) = active_account() else { return empty("no-account", None) };
    let account = account_of(&acc);
    if !enabled_for(&acc) {
        return empty("off", Some(account));
    }
    let st = state();
    if st["account"]["uuid"] == account["uuid"] && (st["status"] == "ready" || st["status"] == "error") {
        st
    } else {
        empty("connecting", Some(account))
    }
}

/// Ce que le joueur a choisi de montrer.
fn shown(acc: &Value) -> Value {
    let show = crate::settings::get_str("friendsShow");
    if show == "none" {
        return json!({ "state": "" });
    }
    let u = plain(acc["uuid"].as_str().unwrap_or(""));
    let mine = {
        let g = GAMES.lock().unwrap();
        g.iter().filter(|(_, x)| x.uuid == u).max_by_key(|(_, x)| x.since).map(|(id, x)| (id.clone(), x.game.clone(), x.since))
    };
    let Some((id, game, since)) = mine else { return json!({ "state": "online" }) };
    let server = if show == "server" { current_server(&id) } else { String::new() };
    json!({ "state": "playing", "game": game, "since": since, "server": if !server.is_empty() && !is_private_address(&server) { server } else { String::new() } })
}

static PLAYER_NAME: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^[A-Za-z0-9_]{1,16}$").unwrap());
static SERVER_RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^[0-9A-Za-z._-]{1,90}(?::\d{1,5})?$").unwrap());

fn is_player(x: &Value) -> bool {
    let uuid = x["uuid"].as_str().unwrap_or("");
    uuid.len() == 32 && uuid.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c)) && PLAYER_NAME.is_match(x["name"].as_str().unwrap_or("-"))
}

fn accept(acc: &Value, d: &Value) {
    let account = account_of(acc);
    if d["member"] == false {
        // liste effacée du serveur (six mois sans activité, ou désactivée depuis un autre PC)
        let uuid = account["uuid"].clone();
        let list: Vec<Value> = crate::settings::get()["friendsFor"].as_array().cloned().unwrap_or_default().into_iter().filter(|u| *u != uuid).collect();
        tauri::async_runtime::spawn(async move {
            let _ = crate::settings::set(json!({ "friendsFor": list })).await;
        });
        return publish(empty("off", Some(account)));
    }
    if let Some(e) = d["every"].as_f64().filter(|x| *x > 0.0) {
        EVERY.store(e.clamp(30.0, 900.0) as u64, Ordering::Relaxed);
    }
    let list = |x: &Value| -> Vec<Value> { x.as_array().map(|a| a.iter().filter(|p| is_player(p)).cloned().collect()).unwrap_or_default() };
    let order = |s: &str| match s {
        "playing" => 0,
        "online" => 1,
        _ => 2,
    };
    let mut friends: Vec<Value> = list(&d["friends"])
        .into_iter()
        .map(|f| {
            let st = match f["state"].as_str() {
                Some("playing") => "playing",
                Some("online") => "online",
                _ => "offline",
            };
            let mut v = json!({ "uuid": f["uuid"], "name": f["name"], "state": st });
            if st == "playing" {
                v["game"] = json!(f["game"].as_str().map(|g| g.chars().take(40).collect::<String>()).unwrap_or_else(|| f["game"].as_f64().map(|n| n.to_string()).unwrap_or_default()));
                if let Some(s) = f["server"].as_str().filter(|s| SERVER_RE.is_match(s)) {
                    v["server"] = json!(s);
                }
                if let Some(since) = f["since"].as_f64().filter(|x| *x > 0.0) {
                    v["since"] = json!(since * 1000.0);
                }
            }
            v
        })
        .collect();
    friends.sort_by(|a, b| {
        order(a["state"].as_str().unwrap_or("")).cmp(&order(b["state"].as_str().unwrap_or(""))).then_with(|| {
            let (x, y) = (a["name"].as_str().unwrap_or("").to_lowercase(), b["name"].as_str().unwrap_or("").to_lowercase());
            x.cmp(&y)
        })
    });
    let requests = |x: &Value| -> Vec<Value> { list(x).into_iter().map(|r| json!({ "uuid": r["uuid"], "name": r["name"], "at": r["at"].as_f64().unwrap_or(0.0) * 1000.0 })).collect() };
    let received = requests(&d["received"]);
    // nouvelle demande arrivée pendant que le launcher est ouvert
    let st = state();
    if st["status"] == "ready" && st["account"]["uuid"] == account["uuid"] {
        let known: Vec<Value> = st["received"].as_array().cloned().unwrap_or_default();
        for r in &received {
            if known.iter().any(|x| x["uuid"] == r["uuid"]) {
                continue;
            }
            let name = vstr(&r["name"]);
            bus::emit("toast", json!({ "type": "info", "title": tr!("Demande d’ami"), "message": tr!("{0} veut vous ajouter : répondez dans « Amis ».", name) }));
            crate::notify::notify(&tr!("Demande d’ami"), &tr!("{0} veut vous ajouter : répondez dans « Amis ».", name));
        }
    }
    publish(json!({ "status": "ready", "account": account, "friends": friends, "received": received, "sent": requests(&d["sent"]), "checkedAt": now_ms() }));
}

static RUNNING: AtomicBool = AtomicBool::new(false);
static AGAIN: AtomicBool = AtomicBool::new(false);
static REFRESH_LOCK: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(|| tokio::sync::Mutex::new(()));

/// Signale l'état du joueur et relit celui de ses amis.
pub async fn refresh_friends() {
    if RUNNING.swap(true, Ordering::SeqCst) {
        AGAIN.store(true, Ordering::SeqCst);
        // attend la fin de la lecture en cours
        let _g = REFRESH_LOCK.lock().await;
        return;
    }
    let _g = REFRESH_LOCK.lock().await;
    loop {
        AGAIN.store(false, Ordering::SeqCst);
        let acc = active_account();
        let start = base();
        if start != state() {
            publish(start.clone());
        }
        let Some(acc) = acc else { break };
        let status = start["status"].as_str().unwrap_or("");
        if ["off", "unavailable", "no-account"].contains(&status) {
            break;
        }
        LAST_POLL.store(now_ms(), Ordering::Relaxed);
        let r = social_call("friends", shown(&acc), Some(acc.clone())).await;
        let still = active_account().map(|a| a["id"] == acc["id"]).unwrap_or(false);
        if still {
            match r {
                Ok(d) => accept(&acc, &d),
                Err(e) => {
                    // dernière liste connue gardée à l'écran, sans présence devenue fausse
                    let mut st = state();
                    st["status"] = json!("error");
                    st["error"] = json!(e.to_string());
                    let offline: Vec<Value> = st["friends"].as_array().cloned().unwrap_or_default().iter().map(|f| json!({ "uuid": f["uuid"], "name": f["name"], "state": "offline" })).collect();
                    st["friends"] = json!(offline);
                    publish(st);
                }
            }
        }
        if !AGAIN.load(Ordering::SeqCst) {
            break;
        }
    }
    RUNNING.store(false, Ordering::SeqCst);
}

static SOON: AtomicU64 = AtomicU64::new(0);
/// Regroupe les changements rapprochés (début de partie, connexion à un serveur…).
fn refresh_soon(ms: u64) {
    let n = SOON.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
        if SOON.load(Ordering::SeqCst) == n {
            refresh_friends().await;
        }
    });
}

pub fn friends_state() -> Value {
    let b = base();
    let since = now_ms().saturating_sub(LAST_POLL.load(Ordering::Relaxed));
    if b["status"] == "connecting" || (b["status"] == "ready" && since > 20000) || b["status"] == "error" {
        refresh_soon(100);
    }
    b
}

pub async fn enable_friends(show: &str) -> Result<Value> {
    let acc = active_account();
    crate::settings::set(json!({ "friendsShow": show })).await?;
    let mut body = acc.as_ref().map(shown).unwrap_or(json!({}));
    body["join"] = json!(true);
    let d = social_call("friends", body, acc.clone()).await?;
    let acc = acc.ok_or_else(|| anyhow!(tr!("Connectez un compte Microsoft : c’est lui qui prouve votre pseudo.")))?;
    let uuid = plain(acc["uuid"].as_str().unwrap_or(""));
    let mut list: Vec<Value> = crate::settings::get()["friendsFor"].as_array().cloned().unwrap_or_default();
    if !list.iter().any(|u| u == &uuid) {
        list.push(json!(uuid));
    }
    crate::settings::set(json!({ "friendsFor": list })).await?;
    accept(&acc, &d);
    Ok(state())
}

/// Désactive la liste et efface tout du serveur : amis, demandes et état.
pub async fn disable_friends() -> Result<Value> {
    let Some(acc) = active_account() else { return Ok(base()) };
    social_call("forget", json!({}), Some(acc.clone())).await?;
    let uuid = json!(plain(acc["uuid"].as_str().unwrap_or("")));
    let list: Vec<Value> = crate::settings::get()["friendsFor"].as_array().cloned().unwrap_or_default().into_iter().filter(|u| *u != uuid).collect();
    crate::settings::set(json!({ "friendsFor": list })).await?;
    publish(empty("off", Some(account_of(&acc))));
    Ok(state())
}

/// Identifiant public d'un joueur, d'après son pseudo.
async fn lookup(name: &str) -> Result<(String, String)> {
    if !PLAYER_NAME.is_match(name) {
        return Err(anyhow!(tr!("Un pseudo Minecraft contient 3 à 16 lettres, chiffres ou « _ ».")));
    }
    let bases: Vec<String> = match std::env::var("LITHAVO_SESSION_SERVER").ok().filter(|_| dev()) {
        Some(s) => vec![format!("{s}/users/profiles/minecraft/")],
        None => vec!["https://api.mojang.com/users/profiles/minecraft/".into(), "https://api.minecraftservices.com/minecraft/profile/lookup/name/".into()],
    };
    for b in bases {
        let Ok(res) = request(&format!("{b}{name}"), &Opts::default().timeout(10000).retries(0)).await else { continue };
        let st = res.status().as_u16();
        if st == 404 || st == 204 {
            return Err(anyhow!(tr!("Aucun joueur Minecraft ne s’appelle « {0} ».", name)));
        }
        if res.status().is_success() {
            if let Ok(d) = res.json::<Value>().await {
                if let (Some(id), Some(n)) = (d["id"].as_str(), d["name"].as_str()) {
                    return Ok((plain(id), n.to_string()));
                }
            }
        }
    }
    Err(anyhow!(tr!("Mojang ne répond pas pour le moment : réessayez dans quelques minutes.")))
}

async fn act(what: &str, uuid: &str, name: &str) -> Result<Value> {
    let acc = active_account();
    let d = social_call("friend", json!({ "do": what, "uuid": uuid, "name": name }), acc.clone()).await?;
    if let Some(acc) = acc {
        accept(&acc, &d);
    }
    Ok(state())
}

pub async fn add_friend(name: &str) -> Result<Value> {
    let (uuid, name) = lookup(name.trim()).await?;
    let has = |k: &str| state()[k].as_array().map(|a| a.iter().any(|x| x["uuid"] == uuid)).unwrap_or(false);
    let already = has("sent") || has("friends");
    act("add", &uuid, &name).await?;
    Ok(json!({ "name": name, "already": already, "friend": has("friends") }))
}

pub async fn answer_friend(uuid: &str, yes: bool) -> Result<Value> {
    act(if yes { "accept" } else { "refuse" }, uuid, "").await
}

pub async fn remove_friend(uuid: &str) -> Result<Value> {
    act("remove", uuid, "").await
}

/// Skin public d'un joueur (texture officielle), pour afficher sa tête.
pub async fn player_skin(uuid: &str) -> Option<String> {
    if uuid.len() != 32 || !uuid.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c)) {
        return None;
    }
    let d = cached_json(&format!("https://sessionserver.mojang.com/session/minecraft/profile/{uuid}"), 24 * 3600 * 1000, &Opts::default().retries(0).timeout(8000), true).await.ok()?;
    let v = d["properties"].as_array()?.iter().find(|p| p["name"] == "textures")?["value"].as_str()?.to_string();
    let j: Value = serde_json::from_slice(&base64::engine::general_purpose::STANDARD.decode(v).ok()?).ok()?;
    let url = j["textures"]["SKIN"]["url"].as_str()?;
    let re = regex::Regex::new(r"^https?://textures\.minecraft\.net/texture/[0-9a-f]+$").unwrap();
    re.is_match(url).then(|| url.replacen("http:", "https:", 1))
}

// ------------------------------------------------------------------ vie du launcher

pub fn friends_game_start(id: &str, uuid: &str, game: &str) {
    GAMES.lock().unwrap().insert(id.to_string(), GameInfo { uuid: plain(uuid), game: game.to_string(), since: now_ms() / 1000 });
    refresh_soon(2500);
}

pub fn friends_game_stop(id: &str) {
    if GAMES.lock().unwrap().remove(id).is_some() {
        refresh_soon(500);
    }
}

pub fn init() {
    let key = || format!("{}|{}", crate::settings::active_account_id(), crate::settings::get_str("friendsShow"));
    let last = Mutex::new(key());
    bus::on("settings", move |_| {
        let k = key();
        let mut l = last.lock().unwrap();
        if *l == k {
            return;
        }
        *l = k;
        refresh_soon(400);
    });
    bus::on("accounts", |_| refresh_soon(800));
    bus::on("game-server", |_| refresh_soon(2500));
    // launcher réduit et aucune partie : plus aucun appel, le joueur paraît hors ligne après deux minutes et demie
    tauri::async_runtime::spawn(async {
        let mut iv = tokio::time::interval(std::time::Duration::from_secs(5));
        loop {
            iv.tick().await;
            let since = now_ms().saturating_sub(LAST_POLL.load(Ordering::Relaxed));
            let busy = !GAMES.lock().unwrap().is_empty();
            if since + 2000 >= EVERY.load(Ordering::Relaxed) * 1000 && (busy || crate::bridge::main_visible()) {
                refresh_friends().await;
            }
        }
    });
    refresh_soon(3000);
}

/// Fenêtre de nouveau visible : la liste est relue si elle date de plus de 20 secondes.
pub fn friends_focus() {
    if now_ms().saturating_sub(LAST_POLL.load(Ordering::Relaxed)) > 20000 {
        refresh_soon(200);
    }
}

/// Garde le code de l'API d'une erreur déjà expliquée (pour roles.rs).
pub fn error_code(e: &anyhow::Error) -> String {
    code_of(e)
}

