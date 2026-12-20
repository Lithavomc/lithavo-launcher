//! Liaison avec l'agent Java injecté dans le jeu (bouton « Menu Lithavo » et raccourci clavier). Serveur TCP local
//! (127.0.0.1, port aléatoire) ; chaque lancement reçoit un jeton aléatoire, et seules les connexions qui le
//! présentent sont acceptées.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::sync::mpsc::UnboundedSender;

use crate::tr;
use crate::util::*;

struct Session {
    token: String,
    /// file d'envoi vers la connexion de l'agent (absente tant qu'il n'est pas connecté)
    out: Option<(u64, UnboundedSender<String>)>,
    stats: Value,
}

static SESSIONS: LazyLock<Mutex<HashMap<String, Session>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static PORT: tokio::sync::OnceCell<u16> = tokio::sync::OnceCell::const_new();
static CONN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn empty_stats() -> Value {
    json!({ "connected": false, "ready": false, "hotkey": false, "button": null, "fps": -1, "fpsHistory": [], "screen": null, "win": null })
}

async fn ensure_server() -> Result<u16> {
    let port = PORT
        .get_or_try_init(|| async {
            let listener = TcpListener::bind("127.0.0.1:0").await?;
            let port = listener.local_addr()?.port();
            tauri::async_runtime::spawn(async move {
                loop {
                    let Ok((sock, _)) = listener.accept().await else { continue };
                    tauri::async_runtime::spawn(handle_conn(sock));
                }
            });
            Ok::<u16, anyhow::Error>(port)
        })
        .await?;
    Ok(*port)
}

async fn handle_conn(sock: tokio::net::TcpStream) {
    let _ = sock.set_nodelay(true);
    let (r, mut w) = sock.into_split();
    let mut lines = BufReader::new(r).lines();
    // Premier message : authentification par jeton, en moins de 5 secondes
    let first = match tokio::time::timeout(std::time::Duration::from_secs(5), lines.next_line()).await {
        Ok(Ok(Some(l))) => l,
        _ => return,
    };
    let Ok(msg) = serde_json::from_str::<Value>(first.trim()) else { return };
    if msg["type"] != "hello" || !msg["token"].is_string() {
        return;
    }
    let token = vstr(&msg["token"]);
    let conn = CONN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let instance_id = {
        let mut map = SESSIONS.lock().unwrap();
        let Some((id, s)) = map.iter_mut().find(|(_, s)| s.token == token) else { return };
        s.out = Some((conn, tx));
        s.stats["connected"] = json!(true);
        let stats = s.stats.clone();
        let id = id.clone();
        drop(map);
        bus::emit("agent", json!({ "instanceId": id, "type": "hello", "stats": stats }));
        id
    };
    // écriture vers l'agent
    let writer = tauri::async_runtime::spawn(async move {
        while let Some(m) = rx.recv().await {
            if w.write_all(m.as_bytes()).await.is_err() {
                break;
            }
        }
    });
    let mut total = 0usize;
    while let Ok(Some(line)) = lines.next_line().await {
        total = total.saturating_add(line.len());
        if line.len() > 1 << 16 {
            break;
        }
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(line) else { continue };
        handle(&instance_id, conn, &msg);
    }
    let _ = total;
    writer.abort();
    let mut map = SESSIONS.lock().unwrap();
    if let Some(s) = map.get_mut(&instance_id) {
        if s.out.as_ref().map(|(c, _)| *c) == Some(conn) {
            s.out = None;
            s.stats["connected"] = json!(false);
        }
    }
}

fn handle(id: &str, conn: u64, msg: &Value) {
    let ty = vstr(&msg["type"]);
    let stats = {
        let mut map = SESSIONS.lock().unwrap();
        let Some(s) = map.get_mut(id) else { return };
        if s.out.as_ref().map(|(c, _)| *c) != Some(conn) {
            return;
        }
        let st = &mut s.stats;
        match ty.as_str() {
            "ready" => {
                st["ready"] = json!(true);
                st["hotkey"] = json!(truthy(&msg["hotkey"]));
            }
            "button" => st["button"] = json!(if msg["screen"] == "pause" { "pause" } else { "title" }),
            "stats" => {
                if let Some(fps) = msg["fps"].as_f64().filter(|f| *f >= 0.0) {
                    st["fps"] = json!(fps);
                    let hist = st["fpsHistory"].as_array_mut().unwrap();
                    hist.push(json!(fps));
                    if hist.len() > 120 {
                        hist.remove(0);
                    }
                }
                if msg["win"]["x"].is_number() {
                    st["win"] = msg["win"].clone();
                }
                st["screen"] = if msg["screen"].is_string() { msg["screen"].clone() } else { Value::Null };
            }
            "open" => {
                drop(map);
                bus::emit("agent-open", json!({ "instanceId": id, "source": if msg["source"] == "hotkey" { "hotkey" } else { "button" } }));
                return;
            }
            _ => return,
        }
        st.clone()
    };
    bus::emit("agent", json!({ "instanceId": id, "type": ty, "stats": stats }));
}

/// Copie l'agent dans le dossier de données (le dossier de l'application peut être mis à jour pendant une partie).
async fn installed_jar() -> Option<std::path::PathBuf> {
    let src = resources().join("lithavo-agent.jar");
    let data = tokio::fs::read(&src).await.ok()?;
    let dest = p::root().join("agent").join(format!("lithavo-agent-{}.jar", &sha1(&data)[..10]));
    if !exists(&dest).await {
        ensure_dir(dest.parent()?).await.ok()?;
        write_text_atomic(&dest, &data).await.ok()?;
    }
    Some(dest)
}

/// Prépare une session pour un lancement : arguments JVM à ajouter.
pub async fn prepare_agent(instance_id: &str, hotkey: &str) -> Result<Vec<String>> {
    let jar = installed_jar().await.ok_or_else(|| anyhow!(tr!("Agent introuvable")))?;
    let port = ensure_server().await?;
    end_session(instance_id);
    let token = hex::encode(rand::random::<[u8; 18]>());
    SESSIONS.lock().unwrap().insert(instance_id.to_string(), Session { token: token.clone(), out: None, stats: empty_stats() });
    Ok(vec![format!("-javaagent:{}={port}:{token}:{hotkey}:{}", jar.to_string_lossy(), crate::i18n::ui_lang())])
}

pub fn end_session(instance_id: &str) {
    // la connexion se ferme quand sa file d'envoi disparaît
    SESSIONS.lock().unwrap().remove(instance_id);
}

pub fn agent_stats(instance_id: &str) -> Option<Value> {
    SESSIONS.lock().unwrap().get(instance_id).map(|s| s.stats.clone())
}

pub fn send_to_agent(instance_id: &str, msg: Value) -> bool {
    let map = SESSIONS.lock().unwrap();
    match map.get(instance_id).and_then(|s| s.out.as_ref()) {
        Some((_, tx)) => tx.send(format!("{msg}\n")).is_ok(),
        None => false,
    }
}
