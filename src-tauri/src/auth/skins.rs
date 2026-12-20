//! Skins et capes via l'API officielle Minecraft Services (compte Microsoft uniquement), et bibliothèque locale de
//! skins (fichiers PNG gardés sur ce PC). Lithavo n'héberge ni ne partage aucun skin.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

use super::accounts::{get_account, get_launch_auth, invalidate_mc_token, update_account_profile};
use crate::img::{create_image, decode_png, encode_png};
use crate::instances::file_url;
use crate::net::{request, user_agent, Opts, CLIENT};
use crate::tr;
use crate::util::*;

/// Adresse de l'API ; remplaçable uniquement par un serveur local pour les tests automatisés.
fn api_base() -> String {
    if let Ok(o) = std::env::var("LITHAVO_MC_API") {
        if regex::Regex::new(r"^http://127\.0\.0\.1:\d+$").unwrap().is_match(&o) {
            return o;
        }
    }
    "https://api.minecraftservices.com".into()
}

fn msa_only() -> anyhow::Error {
    anyhow!(tr!("Les skins et capes se changent avec un compte Microsoft : les profils hors-ligne utilisent le skin par défaut du jeu."))
}

async fn session(account_id: &str) -> Result<String> {
    let known = get_account(account_id).ok_or_else(|| anyhow!(tr!("Compte introuvable.")))?;
    if known["type"] != "msa" {
        return Err(msa_only());
    }
    let (auth, account) = get_launch_auth(Some(account_id)).await?;
    if account["type"] != "msa" {
        return Err(msa_only());
    }
    Ok(auth.access_token)
}

fn explain(status: u16, body: &str, action: &str) -> anyhow::Error {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|j| j["errorMessage"].as_str().or(j["error"].as_str()).or(j["details"]["reason"].as_str()).map(String::from))
        .unwrap_or_default();
    let d = |fallback: String| if detail.is_empty() { fallback } else { tr!(" : {0}", detail) };
    anyhow!(match status {
        401 => tr!("Session Minecraft refusée : réessayez (elle sera renouvelée) ; si l’erreur persiste, reconnectez le compte dans « Comptes »."),
        429 => tr!("Trop de changements rapprochés : Minecraft limite les modifications, réessayez dans une minute."),
        400 => tr!("{0} refusé par Minecraft{1}.", action, d(tr!(" : fichier ou valeur non valide"))),
        404 => tr!("{0} impossible : élément introuvable sur le compte.", action),
        _ => tr!("{0} impossible (HTTP {1}){2}.", action, status, d(String::new())),
    })
}

enum Body {
    None,
    Json(Value),
    Skin(Vec<u8>, String),
}

async fn call(account_id: &str, method: reqwest::Method, route: &str, action: &str, body: Body) -> Result<Value> {
    let token = session(account_id).await?;
    let mut req = CLIENT
        .request(method, format!("{}{route}", api_base()))
        .header("Authorization", format!("Bearer {token}"))
        .header("User-Agent", user_agent())
        .header("Accept", "application/json")
        .timeout(std::time::Duration::from_secs(30));
    req = match body {
        Body::None => req,
        Body::Json(v) => req.header("Content-Type", "application/json").body(v.to_string()),
        Body::Skin(bytes, variant) => {
            // envoi multipart fait à la main : un envoi ne doit pas être rejoué automatiquement
            let boundary = format!("----lithavo{}", uuid::Uuid::new_v4().simple());
            let mut b = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"variant\"\r\n\r\n{variant}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"skin.png\"\r\nContent-Type: image/png\r\n\r\n").into_bytes();
            b.extend(bytes);
            b.extend(format!("\r\n--{boundary}--\r\n").into_bytes());
            req.header("Content-Type", format!("multipart/form-data; boundary={boundary}")).body(b)
        }
    };
    let res = req.send().await.map_err(|e| anyhow!(tr!("{0} impossible : {1}", action, e)))?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if status == 401 {
        invalidate_mc_token(account_id).await?;
    }
    if !(200..300).contains(&status) {
        return Err(explain(status, &text, action));
    }
    let profile: Value = if text.is_empty() { Value::Null } else { serde_json::from_str(&text)? };
    if profile["id"].as_str().map(|s| !s.is_empty()).unwrap_or(false) {
        update_account_profile(account_id, &profile).await?;
    }
    Ok(profile)
}

fn https(u: &Value) -> Value {
    match u.as_str() {
        Some(s) => json!(s.strip_prefix("http:").map(|r| format!("https:{r}")).unwrap_or_else(|| s.to_string())),
        None => Value::Null,
    }
}

fn to_profile(p: &Value) -> Value {
    let skins: Vec<Value> = p["skins"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|s| json!({ "id": s["id"], "url": https(&s["url"]), "variant": if s["variant"] == "SLIM" { "slim" } else { "classic" }, "state": s["state"], "alias": s["alias"] }))
        .collect();
    let capes: Vec<Value> = p["capes"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|c| json!({ "id": c["id"], "url": https(&c["url"]), "alias": c["alias"].as_str().map(String::from).unwrap_or_else(|| tr!("Cape")), "state": c["state"] }))
        .collect();
    json!({ "skins": skins, "capes": capes })
}

pub async fn get_skin_profile(account_id: &str) -> Result<Value> {
    let token = session(account_id).await?;
    let res = request(&format!("{}/minecraft/profile", api_base()), &Opts::default().header("Authorization", format!("Bearer {token}")).retries(1)).await?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if status == 401 {
        invalidate_mc_token(account_id).await?;
    }
    if !(200..300).contains(&status) {
        return Err(explain(status, &text, &tr!("Lecture du profil")));
    }
    let p: Value = serde_json::from_str(&text)?;
    update_account_profile(account_id, &p).await?;
    Ok(to_profile(&p))
}

// ------------------------------------------------------------------ vérification des fichiers

/// Skin Minecraft valide : PNG 64×64 (ou ancien format 64×32), 24 Ko au plus. Renvoie (largeur, hauteur, variante).
pub fn check_skin(buf: &[u8]) -> Result<(u32, u32, &'static str)> {
    if buf.len() > 24 * 1024 {
        return Err(anyhow!(tr!("Fichier trop lourd : un skin pèse au plus 24 Ko.")));
    }
    let img = decode_png(buf).map_err(|_| anyhow!(tr!("Ce fichier n’est pas une image PNG lisible.")))?;
    if img.width != 64 || (img.height != 64 && img.height != 32) {
        return Err(anyhow!(tr!("Taille {0}×{1} : un skin doit mesurer 64×64 (ou 64×32, ancien format).", img.width, img.height)));
    }
    // Bras slim : la colonne x=54..55 de la face avant du bras droit (y=20..31) est transparente.
    let mut slim = img.height == 64;
    if slim {
        'outer: for y in 20..32 {
            for x in [54, 55] {
                if img.data[img.at(x, y) + 3] != 0 {
                    slim = false;
                    break 'outer;
                }
            }
        }
    }
    Ok((img.width, img.height, if slim { "slim" } else { "classic" }))
}

pub async fn upload_skin(account_id: &str, file: &Path, variant: &str) -> Result<Value> {
    let buf = tokio::fs::read(file).await?;
    check_skin(&buf)?;
    let v = if variant == "slim" { "slim" } else { "classic" };
    Ok(to_profile(&call(account_id, reqwest::Method::POST, "/minecraft/profile/skins", &tr!("Changement de skin"), Body::Skin(buf, v.into())).await?))
}

pub async fn reset_skin(account_id: &str) -> Result<Value> {
    Ok(to_profile(&call(account_id, reqwest::Method::DELETE, "/minecraft/profile/skins/active", &tr!("Retour au skin par défaut"), Body::None).await?))
}

pub async fn set_cape(account_id: &str, cape_id: Option<String>) -> Result<Value> {
    match cape_id.filter(|c| !c.is_empty()) {
        Some(c) => Ok(to_profile(&call(account_id, reqwest::Method::PUT, "/minecraft/profile/capes/active", &tr!("Changement de cape"), Body::Json(json!({ "capeId": c }))).await?)),
        None => Ok(to_profile(&call(account_id, reqwest::Method::DELETE, "/minecraft/profile/capes/active", &tr!("Retrait de la cape"), Body::None).await?)),
    }
}

// ------------------------------------------------------------------ textures pour l'aperçu

/// Prépare un skin pour l'aperçu, comme le fait le jeu : un ancien skin 64×32 est converti en 64×64 (bras et jambe
/// gauches = miroirs des droits), et la couche de base est rendue opaque.
pub fn normalize_skin(buf: &[u8]) -> Result<Vec<u8>> {
    let src = decode_png(buf)?;
    if src.width != 64 || (src.height != 64 && src.height != 32) {
        return Err(anyhow!(tr!("Skin de taille inattendue.")));
    }
    let mut img = create_image(64, 64);
    let n = src.data.len().min(img.data.len());
    img.data[..n].copy_from_slice(&src.data[..n]);
    let at = |x: i32, y: i32| ((y * 64 + x) * 4) as usize;
    if src.height == 32 {
        let copies: [[i32; 6]; 12] = [
            [4, 16, 16, 32, 4, 4], [8, 16, 16, 32, 4, 4], [0, 20, 24, 32, 4, 12], [4, 20, 16, 32, 4, 12], [8, 20, 8, 32, 4, 12], [12, 20, 16, 32, 4, 12],
            [44, 16, -8, 32, 4, 4], [48, 16, -8, 32, 4, 4], [40, 20, 0, 32, 4, 12], [44, 20, -8, 32, 4, 12], [48, 20, -16, 32, 4, 12], [52, 20, -8, 32, 4, 12],
        ];
        // mêmes copies (avec miroir horizontal) que le jeu pour les skins d'avant 1.8
        for [sx, sy, dx, dy, w, h] in copies {
            for y in 0..h {
                for x in 0..w {
                    let (s, d) = (at(sx + x, sy + y), at(sx + dx + w - 1 - x, sy + dy + y));
                    let px: [u8; 4] = img.data[s..s + 4].try_into().unwrap();
                    img.data[d..d + 4].copy_from_slice(&px);
                }
            }
        }
        // ancien format : un calque de tête entièrement opaque est ignoré par le jeu
        let opaque = (0..16).all(|y| (32..64).all(|x| img.data[at(x, y) + 3] >= 128));
        if opaque {
            for y in 0..16 {
                for x in 32..64 {
                    img.data[at(x, y) + 3] = 0;
                }
            }
        }
    }
    for [x0, y0, x1, y1] in [[0, 0, 32, 16], [0, 16, 64, 32], [16, 48, 48, 64]] {
        for y in y0..y1 {
            for x in x0..x1 {
                img.data[at(x, y) + 3] = 255;
            }
        }
    }
    Ok(encode_png(&img))
}

fn texture_key(url: &str) -> Result<String> {
    let u = url.strip_prefix("http://").map(|r| format!("https://{r}")).unwrap_or_else(|| url.to_string());
    regex::Regex::new(r"^https://textures\.minecraft\.net/texture/([0-9a-f]{16,128})$")
        .unwrap()
        .captures(&u)
        .map(|c| c[1].to_string())
        .ok_or_else(|| anyhow!(tr!("Adresse de texture inattendue.")))
}

fn tex_dir() -> PathBuf {
    p::cache().join("textures")
}

/// Fichier d'origine d'une texture officielle, téléchargé une fois puis gardé en cache.
async fn original_texture(url: &str) -> Result<Vec<u8>> {
    let key = texture_key(url)?;
    let file = tex_dir().join(format!("{key}.png"));
    if let Ok(b) = tokio::fs::read(&file).await {
        return Ok(b);
    }
    let res = request(&format!("https://textures.minecraft.net/texture/{key}"), &Opts::default().retries(2)).await?;
    if !res.status().is_success() {
        return Err(anyhow!(tr!("Téléchargement de la texture impossible (HTTP {0}).", res.status().as_u16())));
    }
    let buf = res.bytes().await?.to_vec();
    if buf.len() > 512 * 1024 {
        return Err(anyhow!(tr!("Texture anormalement lourde.")));
    }
    decode_png(&buf)?;
    ensure_dir(&tex_dir()).await?;
    tokio::fs::write(&file, &buf).await?;
    Ok(buf)
}

/// Texture officielle (skin ou cape) gardée en cache sur ce PC : l'aperçu fonctionne aussi hors connexion.
pub async fn cached_texture(url: &str, kind: &str) -> Result<String> {
    let key = texture_key(url)?;
    let file = tex_dir().join(if kind == "skin" { format!("{key}-view.png") } else { format!("{key}.png") });
    if exists(&file).await {
        return Ok(file_url(&file, None));
    }
    let buf = original_texture(url).await?;
    if kind == "skin" {
        tokio::fs::write(&file, normalize_skin(&buf)?).await?;
    } else {
        let img = decode_png(&buf)?;
        if img.width < 64 || img.width != img.height * 2 {
            return Err(anyhow!(tr!("Cape de taille inattendue.")));
        }
    }
    Ok(file_url(&file, None))
}

// ------------------------------------------------------------------ bibliothèque locale

fn lib_dir() -> PathBuf {
    p::root().join("skins")
}
fn lib_file() -> PathBuf {
    lib_dir().join("library.json")
}
fn lib_png(id: &str) -> PathBuf {
    lib_dir().join(format!("{id}.png"))
}
/// copie normalisée (64×64, base opaque) utilisée par l'aperçu
fn lib_view(id: &str) -> PathBuf {
    lib_dir().join(format!("{id}-view.png"))
}

async fn read_lib() -> Vec<Value> {
    let j: Value = read_json_or(&lib_file(), json!({ "skins": [] })).await;
    let re = regex::Regex::new(r"^[0-9a-f]{12}$").unwrap();
    j["skins"].as_array().cloned().unwrap_or_default().into_iter().filter(|s| re.is_match(s["id"].as_str().unwrap_or(""))).collect()
}

fn with_url(s: &Value) -> Value {
    let mut v = s.clone();
    v["url"] = json!(file_url(&lib_view(s["id"].as_str().unwrap_or("")), None));
    v
}

pub async fn list_skin_library() -> Vec<Value> {
    let lib = read_lib().await;
    // aperçus manquants (dossier copié à la main…) régénérés depuis l'original
    for s in &lib {
        let id = s["id"].as_str().unwrap_or("");
        if !exists(&lib_view(id)).await {
            if let Ok(b) = tokio::fs::read(lib_png(id)).await {
                if let Ok(v) = normalize_skin(&b) {
                    let _ = tokio::fs::write(lib_view(id), v).await;
                }
            }
        }
    }
    lib.iter().map(with_url).collect()
}

async fn add_buffer(buf: Vec<u8>, name: &str, variant: Option<&str>, source: Option<&str>) -> Result<Value> {
    let (_, h, v) = check_skin(&buf)?;
    let lib = read_lib().await;
    let hash = sha1(&buf);
    if let Some(e) = lib.iter().find(|s| s["hash"] == hash.as_str()) {
        return Ok(with_url(e));
    }
    let trimmed: String = name.trim().chars().take(40).collect();
    let mut entry = json!({
        "id": &hash[..12], "name": if trimmed.is_empty() { tr!("Skin") } else { trimmed },
        "variant": variant.unwrap_or(v), "added": now_ms(), "hash": hash,
    });
    if h == 32 {
        entry["legacy"] = json!(true);
    }
    if let Some(s) = source {
        entry["source"] = json!(s);
    }
    let id = hash[..12].to_string();
    ensure_dir(&lib_dir()).await?;
    tokio::fs::write(lib_png(&id), &buf).await?;
    tokio::fs::write(lib_view(&id), normalize_skin(&buf)?).await?;
    let mut all = vec![entry.clone()];
    all.extend(lib);
    write_json(&lib_file(), &json!({ "skins": all }), true).await?;
    Ok(with_url(&entry))
}

pub async fn add_skin_file(file: &str) -> Result<Value> {
    let p = Path::new(file);
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    add_buffer(tokio::fs::read(p).await?, &stem, None, None).await
}

/// Garde une copie du skin actuel du compte (pour pouvoir y revenir).
pub async fn save_current_skin(account_id: &str) -> Result<Value> {
    let p = get_skin_profile(account_id).await?;
    let skins = p["skins"].as_array().cloned().unwrap_or_default();
    let active = skins.iter().find(|s| s["state"] == "ACTIVE").or(skins.first()).cloned();
    let Some(active) = active.filter(|a| a["url"].is_string()) else { return Err(anyhow!(tr!("Ce compte utilise le skin par défaut."))) };
    let user = get_account(account_id).map(|a| vstr(&a["username"])).filter(|s| !s.is_empty()).unwrap_or_else(|| tr!("Skin"));
    let date = chrono::Local::now().format("%d/%m/%Y").to_string();
    add_buffer(original_texture(active["url"].as_str().unwrap_or("")).await?, &format!("{user} ({date})"), active["variant"].as_str(), Some("account")).await
}

pub async fn update_skin_entry(id: &str, patch: &Value) -> Result<Value> {
    let mut lib = read_lib().await;
    let e = lib.iter_mut().find(|s| s["id"] == id).ok_or_else(|| anyhow!(tr!("Skin introuvable dans la bibliothèque.")))?;
    if let Some(n) = patch["name"].as_str() {
        let t: String = n.trim().chars().take(40).collect();
        if !t.is_empty() {
            e["name"] = json!(t);
        }
    }
    if let Some(v) = patch["variant"].as_str().filter(|v| *v == "slim" || *v == "classic") {
        e["variant"] = json!(v);
    }
    let out = with_url(e);
    write_json(&lib_file(), &json!({ "skins": lib }), true).await?;
    Ok(out)
}

/// Retire un skin de la bibliothèque (copies gardées par Lithavo ; le fichier d'origine choisi n'est pas touché).
pub async fn remove_skin_entry(id: &str) -> Result<()> {
    let lib = read_lib().await;
    if !lib.iter().any(|s| s["id"] == id) {
        return Err(anyhow!(tr!("Skin introuvable dans la bibliothèque.")));
    }
    let _ = tokio::fs::remove_file(lib_png(id)).await;
    let _ = tokio::fs::remove_file(lib_view(id)).await;
    let rest: Vec<Value> = lib.into_iter().filter(|s| s["id"] != id).collect();
    write_json(&lib_file(), &json!({ "skins": rest }), true).await
}

// ------------------------------------------------------------------ skins par défaut du jeu

/// Les neuf personnages de Minecraft (depuis la 1.19.3), lus dans le jeu installé sur ce PC : rien n'est redistribué.
const DEFAULT_SKINS: [&str; 9] = ["steve", "alex", "ari", "efe", "kai", "makena", "noor", "sunny", "zuri"];

fn default_file(name: &str, variant: &str) -> PathBuf {
    tex_dir().join(format!("default-{name}-{variant}.png"))
}

fn extract_default_skins() -> bool {
    let re = regex::Regex::new(r"^\d+\.\d+(\.\d+)?$").unwrap();
    let mut versions: Vec<String> = std::fs::read_dir(p::versions())
        .map(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|v| re.is_match(v)).collect())
        .unwrap_or_default();
    versions.sort_by(|a, b| crate::loaders::cmp_version(b, a));
    for v in versions {
        let jar = p::versions().join(&v).join(format!("{v}.jar"));
        let Ok(mut zip) = crate::loaders::open_zip(&jar) else { continue };
        let mut found = vec![];
        for name in DEFAULT_SKINS {
            for variant in ["classic", "slim"] {
                let entry = format!("assets/minecraft/textures/entity/player/{}/{name}.png", if variant == "slim" { "slim" } else { "wide" });
                if let Some(d) = crate::loaders::zip_entry(&mut zip, &entry) {
                    found.push((name, variant, d));
                }
            }
        }
        if found.len() < DEFAULT_SKINS.len() * 2 {
            continue;
        }
        let _ = std::fs::create_dir_all(tex_dir());
        for (n, var, d) in found {
            let _ = std::fs::write(default_file(n, var), d);
        }
        return true;
    }
    false
}

/// Skins par défaut disponibles ; liste vide tant qu'aucune version récente du jeu n'est installée.
pub async fn list_default_skins() -> Vec<Value> {
    let ready = DEFAULT_SKINS.iter().all(|n| default_file(n, "classic").exists() && default_file(n, "slim").exists());
    if !ready && !tokio::task::spawn_blocking(extract_default_skins).await.unwrap_or(false) {
        return vec![];
    }
    let mut out = vec![];
    for name in DEFAULT_SKINS {
        for variant in ["classic", "slim"] {
            let mut cap = name.to_string();
            cap[..1].make_ascii_uppercase();
            out.push(json!({ "id": format!("default:{name}:{variant}"), "name": cap, "variant": variant, "added": 0, "hash": "", "source": "default", "url": file_url(&default_file(name, variant), None) }));
        }
    }
    out
}

pub async fn apply_library_skin(account_id: &str, id: &str) -> Result<Value> {
    if let Some(c) = regex::Regex::new(r"^default:([a-z]+):(classic|slim)$").unwrap().captures(id) {
        if DEFAULT_SKINS.contains(&&c[1]) {
            return upload_skin(account_id, &default_file(&c[1], &c[2]), &c[2]).await;
        }
    }
    let lib = read_lib().await;
    let e = lib.iter().find(|s| s["id"] == id).ok_or_else(|| anyhow!(tr!("Skin introuvable dans la bibliothèque.")))?;
    upload_skin(account_id, &lib_png(id), e["variant"].as_str().unwrap_or("classic")).await
}
