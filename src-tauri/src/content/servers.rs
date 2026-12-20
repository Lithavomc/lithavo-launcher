//! Serveurs multijoueur d'une instance : liste du jeu (servers.dat) et état en direct via le protocole public « Server
//! List Ping » (le même que l'écran Multijoueur de Minecraft). Serveurs des partenaires Lithavo en tête de liste.
use anyhow::{anyhow, Result};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::PathBuf;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::content::nbt::{read_nbt, write_nbt, Compound, Tag};
use crate::instances::game_dir_of;
use crate::tr;
use crate::util::*;

fn servers_file(id: &str) -> PathBuf {
    game_dir_of(id).join("servers.dat")
}

async fn load(id: &str) -> Result<(Compound, Vec<Compound>)> {
    let root = match tokio::fs::read(servers_file(id)).await {
        Ok(b) => read_nbt(&b).map_err(|e| anyhow!(tr!("Liste des serveurs illisible : {0}", e)))?.1,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Compound::default(),
        Err(e) => return Err(anyhow!(tr!("Liste des serveurs illisible : {0}", e))),
    };
    let list = match root.get("servers") {
        Some(Tag::List(10, v)) => v.iter().filter_map(|t| if let Tag::Compound(c) = t { Some(c.clone()) } else { None }).collect(),
        _ => vec![],
    };
    Ok((root, list))
}

fn icon_ok(s: &str) -> bool {
    s.len() < 200_000 && !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "+/=\r\n".contains(c))
}

pub async fn list_servers(id: &str) -> Result<Value> {
    let (_, list) = load(id).await?;
    let out: Vec<Value> = list
        .iter()
        .enumerate()
        .map(|(index, c)| {
            let icon = c.str("icon").filter(|i| icon_ok(i)).map(|i| format!("data:image/png;base64,{}", i.chars().filter(|c| !c.is_whitespace()).collect::<String>()));
            json!({
                "index": index,
                "name": c.str("name").filter(|n| !n.is_empty()).map(String::from).unwrap_or_else(|| tr!("Serveur Minecraft")),
                "ip": c.str("ip").unwrap_or(""),
                "icon": icon,
                "hidden": c.int("hidden") == Some(1),
            })
        })
        .collect();
    Ok(json!(out))
}

fn check_address(ip: &str) -> Result<String> {
    let a = ip.trim();
    if a.is_empty() || a.len() > 255 || a.chars().any(char::is_whitespace) {
        return Err(anyhow!(tr!("Adresse de serveur invalide")));
    }
    parse_address(a)?;
    Ok(a.to_string())
}

async fn save(id: &str, mut root: Compound, list: Vec<Compound>) -> Result<()> {
    if crate::core::game::is_running(id) {
        return Err(anyhow!(tr!("Fermez le jeu avant de modifier la liste : Minecraft la réécrit en quittant.")));
    }
    root.set("servers", Tag::List(10, list.into_iter().map(Tag::Compound).collect()));
    let file = servers_file(id);
    let tmp = PathBuf::from(format!("{}.tmp", file.to_string_lossy()));
    ensure_dir(file.parent().unwrap()).await?;
    tokio::fs::write(&tmp, write_nbt(&root, "", false)?).await?;
    // Même convention que le jeu : l'ancienne version est gardée dans servers.dat_old
    let _ = tokio::fs::copy(&file, format!("{}_old", file.to_string_lossy())).await;
    tokio::fs::rename(&tmp, &file).await?;
    Ok(())
}

fn name_of(s: &Value) -> String {
    let n: String = s["name"].as_str().unwrap_or("").trim().chars().take(64).collect();
    if n.is_empty() {
        tr!("Serveur Minecraft")
    } else {
        n
    }
}

pub async fn add_server(id: &str, s: &Value) -> Result<Value> {
    let (root, mut list) = load(id).await?;
    let mut c = Compound::default();
    c.set("name", Tag::String(name_of(s)));
    c.set("ip", Tag::String(check_address(s["ip"].as_str().unwrap_or(""))?));
    list.push(c);
    save(id, root, list).await?;
    list_servers(id).await
}

pub async fn edit_server(id: &str, index: usize, s: &Value) -> Result<Value> {
    let (root, mut list) = load(id).await?;
    let c = list.get_mut(index).ok_or_else(|| anyhow!(tr!("Serveur introuvable")))?;
    let ip = check_address(s["ip"].as_str().unwrap_or(""))?;
    if Some(ip.as_str()) != c.str("ip") {
        // l'icône appartenait à l'ancienne adresse
        c.remove("icon");
    }
    c.set("name", Tag::String(name_of(s)));
    c.set("ip", Tag::String(ip));
    save(id, root, list).await?;
    list_servers(id).await
}

pub async fn remove_server(id: &str, index: usize) -> Result<Value> {
    let (root, mut list) = load(id).await?;
    if index >= list.len() {
        return Err(anyhow!(tr!("Serveur introuvable")));
    }
    list.remove(index);
    save(id, root, list).await?;
    list_servers(id).await
}

pub async fn move_server(id: &str, from: usize, to: usize) -> Result<Value> {
    let (root, mut list) = load(id).await?;
    if from >= list.len() || to >= list.len() {
        return Err(anyhow!(tr!("Position invalide")));
    }
    let c = list.remove(from);
    list.insert(to, c);
    save(id, root, list).await?;
    list_servers(id).await
}

// ------------------------------------------------------------------ ping

/// (hôte, port, port donné explicitement)
pub fn parse_address(address: &str) -> Result<(String, u16, bool)> {
    let a = address.trim();
    let bad = || anyhow!(tr!("Adresse de serveur invalide"));
    let v6 = regex::Regex::new(r"^\[([^\]]+)\](?::(\d+))?$").unwrap();
    let (host, port, explicit) = if let Some(m) = v6.captures(a) {
        match m.get(2) {
            Some(p) => (m[1].to_string(), p.as_str().parse::<u32>().map_err(|_| bad())?, true),
            None => (m[1].to_string(), 25565, false),
        }
    } else if a.matches(':').count() == 1 {
        let i = a.rfind(':').unwrap();
        (a[..i].to_string(), a[i + 1..].parse::<u32>().map_err(|_| bad())?, true)
    } else {
        (a.to_string(), 25565, false)
    };
    if host.is_empty() || !(1..=65535).contains(&port) {
        return Err(bad());
    }
    Ok((host, port as u16, explicit))
}

fn var_int(n: i32) -> Vec<u8> {
    let mut out = vec![];
    let mut v = n as u32;
    loop {
        let mut b = (v & 0x7f) as u8;
        v >>= 7;
        if v != 0 {
            b |= 0x80;
        }
        out.push(b);
        if v == 0 {
            break;
        }
    }
    out
}

/// (valeur, position suivante) ; None s'il manque des octets.
fn read_var_int(b: &[u8], p: usize) -> Result<Option<(u32, usize)>> {
    let mut v: u32 = 0;
    for i in 0..5 {
        let Some(byte) = b.get(p + i) else { return Ok(None) };
        v |= ((byte & 0x7f) as u32) << (7 * i);
        if byte & 0x80 == 0 {
            return Ok(Some((v, p + i + 1)));
        }
    }
    Err(anyhow!(tr!("Réponse invalide")))
}

fn packet(id: i32, parts: &[&[u8]]) -> Vec<u8> {
    let mut body = var_int(id);
    for p in parts {
        body.extend_from_slice(p);
    }
    let mut out = var_int(body.len() as i32);
    out.extend(body);
    out
}

fn mc_string(s: &str) -> Vec<u8> {
    let mut out = var_int(s.len() as i32);
    out.extend_from_slice(s.as_bytes());
    out
}

// --- texte du MOTD (composants JSON et codes §) → segments colorés

const COLORS: [(&str, &str); 16] = [
    ("black", "#000000"),
    ("dark_blue", "#0000aa"),
    ("dark_green", "#00aa00"),
    ("dark_aqua", "#00aaaa"),
    ("dark_red", "#aa0000"),
    ("dark_purple", "#aa00aa"),
    ("gold", "#ffaa00"),
    ("gray", "#aaaaaa"),
    ("dark_gray", "#555555"),
    ("blue", "#5555ff"),
    ("green", "#55ff55"),
    ("aqua", "#55ffff"),
    ("red", "#ff5555"),
    ("light_purple", "#ff55ff"),
    ("yellow", "#ffff55"),
    ("white", "#ffffff"),
];

fn color_named(n: &str) -> Option<&'static str> {
    COLORS.iter().find(|(k, _)| *k == n).map(|(_, v)| *v)
}

fn with_text(style: &Map<String, Value>, text: &str) -> Value {
    let mut m = style.clone();
    m.insert("text".into(), json!(text));
    Value::Object(m)
}

fn legacy_parts(text: &str, base: &Map<String, Value>, out: &mut Vec<Value>) {
    let mut style = base.clone();
    let mut chunks = text.split('§');
    if let Some(first) = chunks.next() {
        if !first.is_empty() {
            out.push(with_text(&style, first));
        }
    }
    for c in chunks {
        let mut chars = c.chars();
        let Some(code) = chars.next() else { continue };
        let code = code.to_ascii_lowercase();
        if let Some(k) = "0123456789abcdef".find(code) {
            style = base.clone();
            style.insert("color".into(), json!(COLORS[k].1));
        } else {
            match code {
                'l' => {
                    style.insert("bold".into(), json!(true));
                }
                'o' => {
                    style.insert("italic".into(), json!(true));
                }
                'n' => {
                    style.insert("underlined".into(), json!(true));
                }
                'm' => {
                    style.insert("strikethrough".into(), json!(true));
                }
                'r' => style = base.clone(),
                _ => {}
            }
        }
        let rest = chars.as_str();
        if !rest.is_empty() {
            out.push(with_text(&style, rest));
        }
    }
}

fn component_parts(c: &Value, base: &Map<String, Value>, out: &mut Vec<Value>, depth: u32) {
    if depth > 20 || out.len() > 200 {
        return;
    }
    match c {
        Value::Null | Value::Bool(_) => {}
        Value::String(s) => legacy_parts(s, base, out),
        Value::Number(n) => legacy_parts(&n.to_string(), base, out),
        Value::Array(a) => {
            for x in a {
                component_parts(x, base, out, depth + 1);
            }
        }
        Value::Object(o) => {
            let mut style = base.clone();
            if let Some(col) = o.get("color").and_then(|v| v.as_str()) {
                let hex = regex::Regex::new(r"(?i)^#[0-9a-f]{6}$").unwrap();
                if let Some(v) = color_named(col) {
                    style.insert("color".into(), json!(v));
                } else if hex.is_match(col) {
                    style.insert("color".into(), json!(col));
                }
            }
            for k in ["bold", "italic", "underlined", "strikethrough"] {
                if let Some(b) = o.get(k).and_then(|v| v.as_bool()) {
                    style.insert(k.into(), json!(b));
                }
            }
            let text = o
                .get("text")
                .and_then(|v| v.as_str())
                .map(String::from)
                .or_else(|| o.get("translate").and_then(|v| v.as_str()).map(|t| o.get("fallback").and_then(|f| f.as_str()).unwrap_or(t).to_string()))
                .unwrap_or_default();
            if !text.is_empty() {
                legacy_parts(&text, &style, out);
            }
            if let Some(Value::Array(extra)) = o.get("extra") {
                for x in extra {
                    component_parts(x, &style, out, depth + 1);
                }
            }
        }
    }
}

pub fn motd_parts(description: &Value) -> Vec<Value> {
    let mut out = vec![];
    component_parts(description, &Map::new(), &mut out, 0);
    // fusion des segments consécutifs de même style, longueur bornée
    let mut merged: Vec<Value> = vec![];
    let same = |a: &Value, b: &Value| a["color"] == b["color"] && ["bold", "italic", "underlined", "strikethrough"].iter().all(|k| truthy(&a[*k]) == truthy(&b[*k]));
    for p in out {
        match merged.last_mut() {
            Some(last) if same(last, &p) => {
                let t = format!("{}{}", last["text"].as_str().unwrap_or(""), p["text"].as_str().unwrap_or(""));
                last["text"] = json!(t);
            }
            _ => merged.push(p),
        }
    }
    let mut total = 0;
    merged
        .into_iter()
        .filter(|p| {
            total += p["text"].as_str().map(|t| t.encode_utf16().count()).unwrap_or(0);
            total <= 400
        })
        .collect()
}

fn plain(s: &str) -> String {
    regex::Regex::new(r"§.").unwrap().replace_all(s, "").into_owned()
}

async fn connect(host: &str, port: u16, timeout: Duration) -> Result<TcpStream> {
    match tokio::time::timeout(timeout, TcpStream::connect((host, port))).await {
        Err(_) => Err(anyhow!(tr!("Délai dépassé"))),
        Ok(Err(e)) => Err(match e.kind() {
            std::io::ErrorKind::ConnectionRefused => anyhow!(tr!("Connexion refusée")),
            _ if e.to_string().contains("11001") || e.to_string().to_lowercase().contains("no such host") || e.kind() == std::io::ErrorKind::NotFound => anyhow!(tr!("Adresse introuvable")),
            _ => anyhow!(e.to_string()),
        }),
        Ok(Ok(s)) => Ok(s),
    }
}

/// Lit les octets reçus jusqu'à ce que `parse` renvoie un résultat.
async fn read_until<T>(sock: &mut TcpStream, timeout: Duration, mut parse: impl FnMut(&[u8]) -> Result<Option<T>>) -> Result<T> {
    let fut = async {
        let mut buf = vec![];
        let mut chunk = [0u8; 8192];
        loop {
            let n = sock.read(&mut chunk).await?;
            if n == 0 {
                return Err(anyhow!(tr!("Connexion fermée par le serveur")));
            }
            buf.extend_from_slice(&chunk[..n]);
            if buf.len() > 1 << 21 {
                return Err(anyhow!(tr!("Réponse trop volumineuse")));
            }
            if let Some(r) = parse(&buf)? {
                return Ok(r);
            }
        }
    };
    tokio::time::timeout(timeout, fut).await.map_err(|_| anyhow!(tr!("Délai dépassé")))?
}

async fn modern_ping(host: &str, port: u16, hs_host: &str, hs_port: u16, timeout: Duration) -> Result<Value> {
    let mut sock = connect(host, port, timeout).await?;
    let mut msg = packet(0x00, &[&var_int(767), &mc_string(hs_host), &hs_port.to_be_bytes(), &var_int(1)]);
    msg.extend(packet(0x00, &[]));
    sock.write_all(&msg).await?;
    let t0 = std::time::Instant::now();
    let text = read_until(&mut sock, timeout, |b| {
        let Some((n, p)) = read_var_int(b, 0)? else { return Ok(None) };
        if b.len() < p + n as usize {
            return Ok(None);
        }
        let id = read_var_int(b, p)?.ok_or_else(|| anyhow!(tr!("Réponse inattendue")))?;
        if id.0 != 0 {
            return Err(anyhow!(tr!("Réponse inattendue")));
        }
        let sl = read_var_int(b, id.1)?.ok_or_else(|| anyhow!(tr!("Réponse invalide")))?;
        let end = (sl.1 + sl.0 as usize).min(b.len());
        Ok(Some(String::from_utf8_lossy(&b[sl.1..end]).to_string()))
    })
    .await?;
    let mut latency = t0.elapsed().as_millis() as u64;
    // Mesure de latence (ping/pong) ; certains serveurs ferment après le statut : la première mesure est gardée
    let stamp = (now_ms() as i64).to_be_bytes();
    let t1 = std::time::Instant::now();
    if sock.write_all(&packet(0x01, &[&stamp])).await.is_ok() {
        let pong = read_until(&mut sock, timeout.min(Duration::from_secs(3)), |b| Ok(read_var_int(b, 0)?.filter(|(n, p)| b.len() >= p + *n as usize).map(|_| ()))).await;
        if pong.is_ok() {
            latency = t1.elapsed().as_millis() as u64;
        }
    }
    let data: Value = serde_json::from_str(&text)?;
    let fav_re = regex::Regex::new(r"^data:image/png;base64,[A-Za-z0-9+/=\r\n]+$").unwrap();
    let favicon = data["favicon"].as_str().filter(|f| fav_re.is_match(f) && f.len() < 200_000).map(|f| f.chars().filter(|c| !c.is_whitespace()).collect::<String>());
    let sample: Option<Vec<String>> = data["players"]["sample"].as_array().map(|a| a.iter().take(12).map(|p| plain(&p["name"].as_str().map(String::from).unwrap_or_default())).filter(|s| !s.is_empty()).collect());
    let mut out = json!({ "online": true, "latency": latency, "motd": motd_parts(&data["description"]) });
    if let Some(v) = data["version"]["name"].as_str() {
        out["version"] = json!(plain(v).chars().take(80).collect::<String>());
    }
    if let Some(p) = data["version"]["protocol"].as_i64() {
        out["protocol"] = json!(p);
    }
    if let Some(online) = data["players"]["online"].as_i64() {
        let mut pl = json!({ "online": online, "max": data["players"]["max"].as_i64().unwrap_or(0) });
        if let Some(s) = sample {
            pl["sample"] = json!(s);
        }
        out["players"] = pl;
    }
    if let Some(f) = favicon {
        out["favicon"] = json!(f);
    }
    Ok(out)
}

/// Ancien protocole (serveurs 1.4 à 1.6).
async fn legacy_ping(host: &str, port: u16, timeout: Duration) -> Result<Value> {
    let mut sock = connect(host, port, timeout).await?;
    let t0 = std::time::Instant::now();
    sock.write_all(&[0xfe, 0x01]).await?;
    let text = read_until(&mut sock, timeout, |b| {
        if b.len() < 3 {
            return Ok(None);
        }
        if b[0] != 0xff {
            return Err(anyhow!(tr!("Réponse inattendue")));
        }
        let chars = u16::from_be_bytes([b[1], b[2]]) as usize;
        if b.len() < 3 + chars * 2 {
            return Ok(None);
        }
        let units: Vec<u16> = b[3..3 + chars * 2].chunks(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
        Ok(Some(String::from_utf16_lossy(&units)))
    })
    .await?;
    let latency = t0.elapsed().as_millis() as u64;
    let num = |s: Option<&str>| s.and_then(|x| x.parse::<i64>().ok()).unwrap_or(0);
    if let Some(rest) = text.strip_prefix("§1\0") {
        let parts: Vec<&str> = rest.split('\0').collect();
        return Ok(json!({
            "online": true, "legacy": true, "latency": latency, "protocol": num(parts.first().copied()),
            "version": parts.get(1).copied().unwrap_or(""), "motd": motd_parts(&json!(parts.get(2).copied().unwrap_or(""))),
            "players": { "online": num(parts.get(3).copied()), "max": num(parts.get(4).copied()) },
        }));
    }
    let parts: Vec<&str> = text.split('§').collect();
    Ok(json!({
        "online": true, "legacy": true, "latency": latency, "motd": motd_parts(&json!(parts.first().copied().unwrap_or(""))),
        "players": { "online": num(parts.get(1).copied()), "max": num(parts.get(2).copied()) },
    }))
}

/// Enregistrement SRV « _minecraft._tcp.<hôte> » (le jeu fait de même), le plus prioritaire.
fn resolve_srv(host: &str) -> Option<(String, u16)> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::NetworkManagement::Dns::{DnsFree, DnsFreeRecordList, DnsQuery_W, DNS_QUERY_STANDARD, DNS_RECORDW, DNS_TYPE_SRV};
        let name: Vec<u16> = format!("_minecraft._tcp.{host}").encode_utf16().chain(std::iter::once(0)).collect();
        let mut results: *mut DNS_RECORDW = std::ptr::null_mut();
        let status = unsafe { DnsQuery_W(PCWSTR(name.as_ptr()), DNS_TYPE_SRV, DNS_QUERY_STANDARD, None, (&mut results as *mut *mut DNS_RECORDW).cast(), None) };
        if status.0 != 0 || results.is_null() {
            return None;
        }
        let mut best: Option<(u16, u16, String, u16)> = None;
        let mut cur = results;
        while !cur.is_null() {
            let r = unsafe { &*cur };
            if r.wType == DNS_TYPE_SRV.0 {
                let srv = unsafe { r.Data.SRV };
                let target = unsafe { srv.pNameTarget.to_string() }.unwrap_or_default();
                let better = match &best {
                    None => true,
                    Some((p, w, _, _)) => srv.wPriority < *p || (srv.wPriority == *p && srv.wWeight > *w),
                };
                if better && !target.is_empty() {
                    best = Some((srv.wPriority, srv.wWeight, target, srv.wPort));
                }
            }
            cur = r.pNext;
        }
        unsafe { DnsFree(Some(results as *const _), DnsFreeRecordList) };
        return best.map(|(_, _, t, p)| (t.trim_end_matches('.').to_string(), p));
    }
    #[allow(unreachable_code)]
    None
}

pub async fn ping_server(address: &str, timeout_ms: u64) -> Value {
    let (host, port, explicit) = match parse_address(address) {
        Ok(a) => a,
        Err(e) => return json!({ "online": false, "error": e.to_string() }),
    };
    let timeout = Duration::from_millis(timeout_ms);
    let mut target = (host.clone(), port);
    if !explicit && host.parse::<std::net::IpAddr>().is_err() {
        let h = host.clone();
        if let Ok(Some(srv)) = tokio::task::spawn_blocking(move || resolve_srv(&h)).await {
            target = srv;
        }
    }
    match modern_ping(&target.0, target.1, &host, port, timeout).await {
        Ok(v) => v,
        Err(e) => {
            let msg = e.to_string();
            let quick = [tr!("Connexion refusée"), tr!("Adresse introuvable"), tr!("Délai dépassé")];
            if quick.iter().any(|q| msg.contains(q.as_str())) {
                return json!({ "online": false, "error": msg });
            }
            match legacy_ping(&target.0, target.1, timeout).await {
                Ok(v) => v,
                Err(_) => json!({ "online": false, "error": msg }),
            }
        }
    }
}

/// Ping de plusieurs serveurs en parallèle (6 à la fois).
pub async fn ping_many(addresses: Vec<String>) -> Value {
    use futures_util::StreamExt;
    let mut seen = HashSet::new();
    let list: Vec<String> = addresses.into_iter().filter(|a| seen.insert(a.clone())).take(100).collect();
    let results: Vec<(String, Value)> = futures_util::stream::iter(list).map(|a| async move { (a.clone(), ping_server(&a, 5000).await) }).buffer_unordered(6).collect().await;
    let mut out = Map::new();
    for (a, v) in results {
        out.insert(a, v);
    }
    Value::Object(out)
}

// ------------------------------------------------------------------ serveurs partenaires

/// Mémoire par instance (adresses en minuscules) : serveurs ajoutés par Lithavo (adresse → nom donné), serveurs
/// partenaires que le joueur avait déjà (jamais retirés par Lithavo), et serveurs supprimés par le joueur.
#[derive(Clone, Debug, Default)]
pub struct PartnerMemo {
    pub added: Vec<(String, String)>,
    pub mine: Vec<String>,
    pub removed: Vec<String>,
}

impl PartnerMemo {
    fn from_json(v: &Value) -> Self {
        let strs = |k: &str| v[k].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
        PartnerMemo {
            added: v["added"].as_object().map(|o| o.iter().map(|(k, n)| (k.clone(), n.as_str().unwrap_or("").to_string())).collect()).unwrap_or_default(),
            mine: strs("mine"),
            removed: strs("removed"),
        }
    }
    fn to_json(&self) -> Value {
        let added: Map<String, Value> = self.added.iter().map(|(k, n)| (k.clone(), json!(n))).collect();
        json!({ "added": added, "mine": self.mine, "removed": self.removed })
    }
    fn added_name(&self, a: &str) -> Option<&str> {
        self.added.iter().find(|(k, _)| k == a).map(|(_, n)| n.as_str())
    }
    fn remove_added(&mut self, a: &str) {
        self.added.retain(|(k, _)| k != a);
    }
    fn set_added(&mut self, a: &str, name: &str) {
        self.remove_added(a);
        self.added.push((a.to_string(), name.to_string()));
    }
}

fn key(address: Option<&str>) -> String {
    address.unwrap_or("").trim().to_lowercase()
}

fn snapshot(list: &[Compound]) -> String {
    list.iter().map(|c| format!("{}\n{}", c.str("ip").unwrap_or(""), c.str("name").unwrap_or(""))).collect::<Vec<_>>().join("\0")
}

/// Nouvelle liste de serveurs et nouvelle mémoire. Les serveurs du joueur gardent leur ordre, après ceux des partenaires.
/// Règles : un serveur partenaire est ajouté une seule fois ; supprimé dans le jeu, il ne revient pas ; un réglage les
/// retire tous.
pub fn merge_partner_servers(list: Vec<Compound>, partners: &[(String, String)], memo: &PartnerMemo, enabled: bool, label: impl Fn(&str) -> String) -> (Vec<Compound>, PartnerMemo, bool) {
    let before = snapshot(&list);
    let mut next = memo.clone();
    let present: HashSet<String> = list.iter().map(|c| key(c.str("ip"))).collect();

    // 1. partenaires supprimés dans le jeu par le joueur : ils ne reviendront pas
    let known: Vec<String> = next.added.iter().map(|(k, _)| k.clone()).chain(next.mine.iter().cloned()).collect();
    for address in known {
        if present.contains(&address) {
            continue;
        }
        next.remove_added(&address);
        next.mine.retain(|a| *a != address);
        if !next.removed.contains(&address) {
            next.removed.push(address);
        }
    }

    // (nom, adresse) des partenaires voulus
    let wanted: Vec<&(String, String)> = if enabled { partners.iter().filter(|(_, a)| !key(Some(a)).is_empty() && !next.removed.contains(&key(Some(a)))).collect() } else { vec![] };
    let wanted_keys: HashSet<String> = wanted.iter().map(|(_, a)| key(Some(a))).collect();

    // 2. partenaire retiré de la liste, ou réglage désactivé : l'entrée ajoutée par Lithavo part, si elle est restée
    // telle quelle ; un serveur que le joueur avait déjà reste à sa place
    let mut kept: Vec<Compound> = vec![];
    for c in list {
        let address = key(c.str("ip"));
        match next.added_name(&address).map(String::from) {
            Some(name) if !wanted_keys.contains(&address) => {
                let ours = c.str("name") == Some(name.as_str());
                next.remove_added(&address);
                if !ours {
                    kept.push(c);
                }
            }
            _ => kept.push(c),
        }
    }

    // 3. en tête, dans l'ordre des partenaires ; une entrée existante est déplacée, pas dupliquée
    let mut top: Vec<Compound> = vec![];
    for (pname, paddr) in wanted {
        let address = key(Some(paddr));
        if let Some(i) = kept.iter().position(|c| key(c.str("ip")) == address) {
            let mut c = kept.remove(i);
            let ours = next.added_name(&address).map(|n| c.str("name") == Some(n)).unwrap_or(false);
            if ours {
                // nom suivant la langue du launcher
                let name = label(pname);
                c.set("name", Tag::String(name.clone()));
                next.set_added(&address, &name);
            } else if next.added_name(&address).is_none() && !next.mine.contains(&address) {
                next.mine.push(address.clone());
            }
            top.push(c);
        } else {
            let name = label(pname);
            let mut c = Compound::default();
            c.set("name", Tag::String(name.clone()));
            c.set("ip", Tag::String(paddr.trim().to_string()));
            top.push(c);
            next.set_added(&address, &name);
        }
    }
    top.extend(kept);
    let changed = snapshot(&top) != before;
    (top, next, changed)
}

/// Serveurs des partenaires Lithavo en tête de la liste Multijoueur, juste avant le lancement. La mémoire de chaque
/// instance est gardée dans le dossier du launcher, pas dans celui du jeu.
pub async fn sync_partner_servers(id: &str, partners: &Value, enabled: bool) -> Result<()> {
    let memo_file = p::root().join("partenaires").join(format!("{id}.json"));
    let memo = PartnerMemo::from_json(&read_json_or::<Value>(&memo_file, json!({})).await);
    let list: Vec<(String, String)> = partners.as_array().map(|a| a.iter().map(|p| (vstr(&p["name"]), vstr(&p["address"]))).collect()).unwrap_or_default();
    // sans partenaire ni entrée à retirer, rien à écrire (et servers.dat n'est pas créé pour rien)
    if list.is_empty() && memo.added.is_empty() {
        return Ok(());
    }
    let (root, servers) = load(id).await?;
    let (out, next, changed) = merge_partner_servers(servers, &list, &memo, enabled, |name| tr!("{0} · partenaire", name));
    if changed {
        save(id, root, out).await?;
    }
    write_json(&memo_file, &next.to_json(), true).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn server(name: &str, ip: &str) -> Compound {
        let mut c = Compound::default();
        c.set("name", Tag::String(name.into()));
        c.set("ip", Tag::String(ip.into()));
        c
    }
    #[test]
    fn partners_once() {
        let partners = vec![("Aventure".to_string(), "aventure.fr".to_string())];
        let (list, memo, changed) = merge_partner_servers(vec![server("Moi", "moi.fr")], &partners, &PartnerMemo::default(), true, |n| format!("{n} · partenaire"));
        assert!(changed);
        assert_eq!(list[0].str("ip"), Some("aventure.fr"));
        // supprimé par le joueur : ne revient pas
        let (list2, memo2, _) = merge_partner_servers(vec![server("Moi", "moi.fr")], &partners, &memo, true, |n| format!("{n} · partenaire"));
        assert_eq!(list2.len(), 1);
        assert!(memo2.removed.contains(&"aventure.fr".to_string()));
    }
}
