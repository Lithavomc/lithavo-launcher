//! Discord Rich Presence : affiche « Joue à … » sur le profil Discord pendant une partie. Utilise l'IPC local officiel
//! du client Discord (tube nommé discord-ipc-N), avec l'identifiant public de l'application Discord « Lithavo
//! Launcher » (intégré à la construction, ou saisi dans les paramètres). Aucune donnée ne quitte la machine autrement
//! que par le client Discord lui-même.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::oneshot;

use crate::core::game::{game_info, running_ids};
use crate::instances::get_config;
use crate::settings;
use crate::tr;
use crate::util::*;

const OP_HANDSHAKE: i32 = 0;
const OP_FRAME: i32 = 1;
const OP_CLOSE: i32 = 2;
const OP_PING: i32 = 3;
const OP_PONG: i32 = 4;

const BUILT_IN: &str = env!("LITHAVO_DISCORD_CLIENT_ID");

pub fn valid_client_id(id: &str) -> bool {
    let t = id.trim();
    (17..=21).contains(&t.len()) && t.chars().all(|c| c.is_ascii_digit())
}

fn override_id() -> String {
    let s = settings::get_str("discordClientId").trim().to_string();
    if !s.is_empty() {
        return s;
    }
    std::env::var("LITHAVO_DISCORD_CLIENT_ID").unwrap_or_default().trim().to_string()
}

/// Identifiant d'application utilisé : celui saisi dans les paramètres, sinon celui intégré à cette version.
pub fn discord_client_id() -> String {
    let o = override_id();
    if o.is_empty() {
        BUILT_IN.trim().to_string()
    } else {
        o
    }
}

pub fn discord_status() -> Value {
    json!({ "available": valid_client_id(&discord_client_id()), "builtIn": valid_client_id(BUILT_IN), "overridden": !override_id().is_empty() })
}

type Pending = Arc<Mutex<HashMap<String, oneshot::Sender<Result<Value, String>>>>>;
type OnClose = Arc<Option<Box<dyn Fn() + Send + Sync>>>;

/// Connexion IPC au client Discord : une tâche lit les trames, une autre écrit celles mises en file.
pub struct DiscordIpc {
    out: tokio::sync::mpsc::UnboundedSender<Vec<u8>>,
    pending: Pending,
    alive: Arc<AtomicBool>,
    tasks: Vec<tauri::async_runtime::JoinHandle<()>>,
    pub user: Value,
}

fn frame(op: i32, payload: &Value) -> Vec<u8> {
    let body = payload.to_string().into_bytes();
    let mut out = Vec::with_capacity(8 + body.len());
    out.extend_from_slice(&op.to_le_bytes());
    out.extend_from_slice(&(body.len() as i32).to_le_bytes());
    out.extend(body);
    out
}

impl DiscordIpc {
    fn open(i: usize, on_close: OnClose) -> Option<(DiscordIpc, oneshot::Receiver<Result<Value, String>>)> {
        use tokio::net::windows::named_pipe::ClientOptions;
        let pipe = ClientOptions::new().open(format!(r"\\?\pipe\discord-ipc-{i}")).ok()?;
        let (mut r, mut w) = tokio::io::split(pipe);
        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
        let alive = Arc::new(AtomicBool::new(true));
        let (ready_tx, ready_rx) = oneshot::channel();
        pending.lock().unwrap().insert("READY".into(), ready_tx);
        let (out, mut rx) = tokio::sync::mpsc::unbounded_channel::<Vec<u8>>();
        let writer = tauri::async_runtime::spawn(async move {
            while let Some(b) = rx.recv().await {
                if w.write_all(&b).await.is_err() {
                    break;
                }
            }
        });
        let (p2, a2, pong) = (pending.clone(), alive.clone(), out.clone());
        let reader = tauri::async_runtime::spawn(async move {
            let mut head = [0u8; 8];
            let closed = || tr!("Connexion à Discord fermée");
            let err = loop {
                if r.read_exact(&mut head).await.is_err() {
                    break closed();
                }
                let op = i32::from_le_bytes(head[0..4].try_into().unwrap());
                let len = i32::from_le_bytes(head[4..8].try_into().unwrap());
                if !(0..=1 << 20).contains(&len) {
                    break closed();
                }
                let mut body = vec![0u8; len as usize];
                if r.read_exact(&mut body).await.is_err() {
                    break closed();
                }
                let msg: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                match op {
                    OP_PING => {
                        let _ = pong.send(frame(OP_PONG, &msg));
                    }
                    OP_CLOSE => {
                        break if msg["code"] == 4000 {
                            tr!("Identifiant d’application Discord refusé (Client ID invalide).")
                        } else {
                            msg["message"].as_str().map(String::from).unwrap_or_else(|| tr!("Discord a fermé la connexion."))
                        };
                    }
                    OP_FRAME => {
                        let key = if msg["cmd"] == "DISPATCH" && msg["evt"] == "READY" { Some("READY".to_string()) } else { msg["nonce"].as_str().map(String::from) };
                        if let Some(tx) = key.and_then(|k| p2.lock().unwrap().remove(&k)) {
                            let _ = tx.send(if msg["evt"] == "ERROR" { Err(msg["data"]["message"].as_str().map(String::from).unwrap_or_else(|| tr!("Erreur Discord"))) } else { Ok(msg["data"].clone()) });
                        }
                    }
                    _ => {}
                }
            };
            let had = a2.swap(false, Ordering::SeqCst);
            for (_, tx) in p2.lock().unwrap().drain() {
                let _ = tx.send(Err(err.clone()));
            }
            if had {
                if let Some(f) = on_close.as_ref() {
                    f();
                }
            }
        });
        Some((DiscordIpc { out, pending, alive, tasks: vec![writer, reader], user: Value::Null }, ready_rx))
    }

    pub async fn connect(client_id: &str, on_close: Option<Box<dyn Fn() + Send + Sync>>) -> Result<DiscordIpc> {
        let mut last = anyhow!(tr!("Discord n’est pas ouvert sur cet ordinateur."));
        let on_close: OnClose = Arc::new(on_close);
        for i in 0..10 {
            let Some((mut ipc, ready)) = Self::open(i, on_close.clone()) else { continue };
            let _ = ipc.out.send(frame(OP_HANDSHAKE, &json!({ "v": 1, "client_id": client_id.trim() })));
            match tokio::time::timeout(Duration::from_secs(5), ready).await {
                Ok(Ok(Ok(data))) => {
                    ipc.user = if data["user"].is_object() { data["user"].clone() } else { json!({ "username": "Discord" }) };
                    return Ok(ipc);
                }
                Ok(Ok(Err(e))) => {
                    ipc.close();
                    let l = e.to_lowercase();
                    last = anyhow!(e);
                    // identifiant refusé : inutile d'essayer les autres tubes
                    if l.contains("identifiant") || l.contains("client id") {
                        break;
                    }
                }
                _ => {
                    ipc.close();
                    last = anyhow!(tr!("Discord ne répond pas."));
                }
            }
        }
        Err(last)
    }

    pub fn connected(&self) -> bool {
        self.alive.load(Ordering::SeqCst) && !self.user.is_null()
    }

    pub async fn request(&self, cmd: &str, args: Value) -> Result<Value> {
        if !self.alive.load(Ordering::SeqCst) {
            return Err(anyhow!(tr!("Non connecté à Discord")));
        }
        let nonce = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(nonce.clone(), tx);
        let _ = self.out.send(frame(OP_FRAME, &json!({ "cmd": cmd, "args": args, "nonce": nonce })));
        let r = tokio::time::timeout(Duration::from_secs(5), rx).await;
        self.pending.lock().unwrap().remove(&nonce);
        match r {
            Ok(Ok(Ok(v))) => Ok(v),
            Ok(Ok(Err(e))) => Err(anyhow!(e)),
            _ => Err(anyhow!(tr!("Discord ne répond pas."))),
        }
    }

    pub async fn set_activity(&self, activity: Value) -> Result<Value> {
        self.request("SET_ACTIVITY", json!({ "pid": std::process::id(), "activity": activity })).await
    }

    /// Fermeture voulue : pas de nouvel essai.
    pub fn close(&self) {
        self.alive.store(false, Ordering::SeqCst);
        for t in &self.tasks {
            t.abort();
        }
    }
}

impl Drop for DiscordIpc {
    fn drop(&mut self) {
        self.close();
    }
}

// ------------------------------------------------------------------ présence du launcher

static IPC: LazyLock<tokio::sync::Mutex<Option<DiscordIpc>>> = LazyLock::new(|| tokio::sync::Mutex::new(None));
static SERVERS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static CURRENT: Mutex<String> = Mutex::new(String::new());
static RETRY: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn loader_label(l: &str) -> String {
    match l {
        "vanilla" => "Vanilla".into(),
        "fabric" => "Fabric".into(),
        "quilt" => "Quilt".into(),
        "forge" => "Forge".into(),
        "neoforge" => "NeoForge".into(),
        x => x.to_string(),
    }
}

/// Contenu du statut pour une partie (le nom « Lithavo Launcher » vient de l'application Discord elle-même).
pub fn build_activity(name: &str, game_version: &str, loader: &str, started_at: u64, multiplayer: bool, details: bool) -> Value {
    let pad = |t: String| -> String {
        let t = if t.chars().count() < 2 { format!("{t} ") } else { t };
        t.chars().take(128).collect()
    };
    let mut a = json!({ "timestamps": { "start": started_at }, "assets": { "large_image": "lithavo", "large_text": "Lithavo Launcher" }, "instance": false });
    if details {
        a["details"] = json!(pad(name.to_string()));
        a["state"] = json!(pad(tr!("Minecraft {0} · {1}{2}", game_version, loader_label(loader), if multiplayer { tr!(" · Multijoueur") } else { String::new() })));
    } else {
        a["details"] = json!("Minecraft");
    }
    a
}

fn activity_for(id: &str) -> Value {
    let Some((_, started)) = game_info(id) else { return Value::Null };
    let Ok(cfg) = get_config(id) else { return Value::Null };
    let g = |k: &str| cfg.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    build_activity(&g("name"), &g("gameVersion"), &g("loader"), started, SERVERS.lock().unwrap().contains_key(id), settings::get_bool("discordDetails"))
}

async fn ensure_connected(slot: &mut Option<DiscordIpc>) -> bool {
    let client_id = discord_client_id();
    if !settings::get_bool("discordRpc") || !valid_client_id(&client_id) {
        return false;
    }
    if slot.as_ref().map(|c| c.connected()).unwrap_or(false) {
        return true;
    }
    let on_close: Box<dyn Fn() + Send + Sync> = Box::new(schedule_retry);
    match DiscordIpc::connect(&client_id, Some(on_close)).await {
        Ok(c) => {
            *slot = Some(c);
            true
        }
        Err(_) => {
            schedule_retry();
            false
        }
    }
}

/// Discord peut être ouvert après le jeu : nouvel essai toutes les minutes tant qu'une partie tourne.
fn schedule_retry() {
    use std::sync::atomic::Ordering;
    let n = RETRY.fetch_add(1, Ordering::SeqCst) + 1;
    if running_ids().is_empty() || !settings::get_bool("discordRpc") {
        return;
    }
    tauri::async_runtime::spawn(async move {
        sleep_ms(60_000).await;
        if RETRY.load(Ordering::SeqCst) == n {
            refresh_presence().await;
        }
    });
}

pub async fn refresh_presence() {
    let ids = running_ids();
    let mut slot = IPC.lock().await;
    if !settings::get_bool("discordRpc") || ids.is_empty() {
        CURRENT.lock().unwrap().clear();
        RETRY.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        if let Some(c) = slot.take() {
            let _ = c.set_activity(Value::Null).await;
            c.close();
        }
        return;
    }
    if !ensure_connected(&mut slot).await {
        return;
    }
    // Partie la plus récente
    let id = ids.iter().max_by_key(|x| game_info(x).map(|g| g.1).unwrap_or(0)).cloned().unwrap_or_default();
    *CURRENT.lock().unwrap() = id.clone();
    if let Some(c) = slot.as_ref() {
        let _ = c.set_activity(activity_for(&id)).await;
    }
}

pub fn game_started(id: &str, server: Option<&str>) {
    match server {
        Some(s) if !s.is_empty() => {
            SERVERS.lock().unwrap().insert(id.to_string(), s.to_string());
        }
        _ => {
            SERVERS.lock().unwrap().remove(id);
        }
    }
    tauri::async_runtime::spawn(refresh_presence());
}

pub fn game_stopped(id: &str) {
    SERVERS.lock().unwrap().remove(id);
    // la partie n'est retirée qu'après l'événement : un instant d'attente
    tauri::async_runtime::spawn(async {
        sleep_ms(300).await;
        refresh_presence().await;
    });
}

/// Vérifie l'identifiant (par défaut celui utilisé) et la présence de Discord, sans rien afficher sur le profil.
pub async fn test_discord(client_id: &str) -> Result<Value> {
    let id = if client_id.trim().is_empty() { discord_client_id() } else { client_id.trim().to_string() };
    if !valid_client_id(&id) {
        return Err(anyhow!(tr!("L’identifiant d’application (Application ID) est un nombre de 17 à 21 chiffres.")));
    }
    let c = DiscordIpc::connect(&id, None).await?;
    let user = c.user["global_name"].as_str().filter(|s| !s.is_empty()).or(c.user["username"].as_str()).unwrap_or("Discord").to_string();
    c.close();
    Ok(json!({ "user": user }))
}

static LAST_KEY: Mutex<String> = Mutex::new(String::new());

pub fn init() {
    bus::on("settings", |s| {
        let id = discord_client_id();
        let key = format!("{}|{}|{}", truthy(&s["discordRpc"]), id, truthy(&s["discordDetails"]));
        let mut last = LAST_KEY.lock().unwrap();
        if *last == key {
            return;
        }
        let id_changed = last.split('|').nth(1).unwrap_or("") != id;
        *last = key;
        drop(last);
        tauri::async_runtime::spawn(async move {
            if id_changed {
                if let Some(c) = IPC.lock().await.take() {
                    c.close();
                }
            }
            refresh_presence().await;
        });
    });
}

pub fn presence_instance() -> String {
    CURRENT.lock().unwrap().clone()
}
