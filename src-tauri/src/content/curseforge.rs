//! Client de l'API officielle CurseForge (Eternal). Une clé personnelle est requise : elle s'obtient gratuitement
//! sur https://console.curseforge.com et se saisit dans les paramètres. Les fichiers dont l'auteur a interdit la
//! distribution par des tiers ne sont pas téléchargés automatiquement : l'utilisateur est renvoyé vers la page
//! officielle.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::collections::BTreeSet;

use super::modrinth::query_string;
use crate::net::{request, HttpError, Opts};
use crate::tr;
use crate::util::{obj, or, some_val, truthy, vstr};

const API: &str = "https://api.curseforge.com/v1";
const GAME_ID: u32 = 432;

fn class_of(kind: &str) -> u32 {
    match kind {
        "modpack" => 4471,
        "resourcepack" => 12,
        "shader" => 6552,
        _ => 6,
    }
}

pub fn loader_type(loader: &str) -> Option<u32> {
    match loader {
        "forge" => Some(1),
        "fabric" => Some(4),
        "quilt" => Some(5),
        "neoforge" => Some(6),
        _ => None,
    }
}

fn loader_name(n: u64) -> Option<&'static str> {
    match n {
        1 => Some("forge"),
        4 => Some("fabric"),
        5 => Some("quilt"),
        6 => Some("neoforge"),
        _ => None,
    }
}

fn key() -> String {
    crate::settings::get_str("curseforgeApiKey").trim().to_string()
}

pub fn has_key() -> bool {
    !key().is_empty()
}

async fn cf(path_and_query: &str, body: Option<Value>) -> Result<Value> {
    let key = key();
    if key.is_empty() {
        return Err(anyhow!(tr!("CurseForge nécessite une clé API personnelle (Paramètres › Comptes & services).")));
    }
    let url = format!("{API}{path_and_query}");
    let mut o = Opts::default().header("x-api-key", key).header("Accept", "application/json");
    if let Some(b) = body {
        o = o.body(b).method("POST");
    }
    let res = request(&url, &o).await?;
    let status = res.status().as_u16();
    if status == 401 || status == 403 {
        return Err(anyhow!(tr!("Clé API CurseForge refusée : vérifiez-la dans les paramètres.")));
    }
    if !res.status().is_success() {
        let body = res.text().await.unwrap_or_default();
        return Err(HttpError { status, url, body }.into());
    }
    Ok(serde_json::from_slice(&res.bytes().await?)?)
}

fn map_mod(m: &Value, kind: &str) -> Value {
    let icon = or(&m["logo"]["thumbnailUrl"], &m["logo"]["url"]);
    obj(vec![
        ("id", Some(json!(num_str(&m["id"])))),
        ("slug", some_val(&m["slug"])),
        ("title", some_val(&m["name"])),
        ("description", some_val(&m["summary"])),
        ("author", Some(json!(vstr(&m["authors"][0]["name"])))),
        ("iconUrl", some_val(icon)),
        ("downloads", some_val(&m["downloadCount"])),
        ("categories", Some(json!(m["categories"].as_array().into_iter().flatten().map(|c| c["name"].clone()).collect::<Vec<_>>()))),
        ("updated", some_val(&m["dateModified"])),
        ("type", Some(json!(kind))),
        ("source", Some(json!("curseforge"))),
        ("gallery", Some(json!(m["screenshots"].as_array().into_iter().flatten().map(|s| s["url"].clone()).collect::<Vec<_>>()))),
    ])
}

/// `String(x)` pour un identifiant numérique.
fn num_str(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "undefined".into(),
        v => v.to_string(),
    }
}

pub async fn search(p: &Value) -> Result<Value> {
    let kind = p["type"].as_str().unwrap_or("mod");
    let sort_field = match p["sort"].as_str().unwrap_or("") {
        "relevance" => 1,
        "downloads" => 6,
        "follows" => 2,
        "newest" => 11,
        "updated" => 3,
        _ => 2,
    };
    let limit = p["limit"].as_u64().filter(|n| *n > 0).unwrap_or(20).min(50);
    let mut pairs = vec![
        ("gameId", GAME_ID.to_string()),
        ("classId", class_of(kind).to_string()),
        ("searchFilter", vstr(&p["query"])),
        ("sortField", sort_field.to_string()),
        ("sortOrder", "desc".to_string()),
        ("index", p["offset"].as_u64().unwrap_or(0).to_string()),
        ("pageSize", limit.to_string()),
    ];
    if let Some(gv) = p["gameVersion"].as_str().filter(|s| !s.is_empty()) {
        pairs.push(("gameVersion", gv.to_string()));
    }
    if let Some(lt) = p["loader"].as_str().and_then(loader_type).filter(|_| kind == "mod") {
        pairs.push(("modLoaderType", lt.to_string()));
    }
    let r = cf(&format!("/mods/search?{}", query_string(&pairs)), None).await?;
    let hits: Vec<Value> = r["data"].as_array().into_iter().flatten().map(|m| map_mod(m, kind)).collect();
    let total = r["pagination"]["totalCount"].as_u64().unwrap_or(0).min(10000 - 50);
    Ok(json!({ "hits": hits, "total": total, "offset": r["pagination"]["index"] }))
}

pub async fn get_project(id: &str, kind: &str) -> Result<Value> {
    let m = cf(&format!("/mods/{id}"), None).await?["data"].clone();
    let body = match cf(&format!("/mods/{id}/description"), None).await {
        Ok(d) => d["data"].clone(),
        Err(_) => m["summary"].clone(),
    };
    let mut hit = map_mod(&m, kind);
    let mut links = vec![];
    if truthy(&m["links"]["websiteUrl"]) {
        links.push(json!({ "label": tr!("Page CurseForge"), "url": m["links"]["websiteUrl"] }));
    }
    if truthy(&m["links"]["sourceUrl"]) {
        links.push(json!({ "label": tr!("Code source"), "url": m["links"]["sourceUrl"] }));
    }
    if truthy(&m["links"]["issuesUrl"]) {
        links.push(json!({ "label": tr!("Signaler un bug"), "url": m["links"]["issuesUrl"] }));
    }
    // ordre d'apparition conservé (comme un Set JavaScript)
    let (mut gv, mut loaders): (Vec<Value>, Vec<String>) = (vec![], vec![]);
    let mut seen = BTreeSet::new();
    for f in m["latestFilesIndexes"].as_array().into_iter().flatten() {
        let g = f["gameVersion"].clone();
        if seen.insert(g.to_string()) {
            gv.push(g);
        }
        if let Some(l) = f["modLoader"].as_u64().and_then(loader_name) {
            if !loaders.iter().any(|x| x == l) {
                loaders.push(l.to_string());
            }
        }
    }
    hit["body"] = body;
    hit["bodyFormat"] = json!("html");
    hit["links"] = json!(links);
    hit["gameVersions"] = json!(gv);
    hit["loaders"] = json!(loaders);
    Ok(hit)
}

pub fn map_file(f: &Value) -> Value {
    let all: Vec<String> = f["gameVersions"].as_array().into_iter().flatten().filter_map(|v| v.as_str().map(String::from)).collect();
    let game_versions: Vec<&String> = all.iter().filter(|v| v.starts_with(|c: char| c.is_ascii_digit())).collect();
    let loaders: Vec<String> = all.iter().map(|v| v.to_lowercase()).filter(|v| ["forge", "fabric", "quilt", "neoforge"].contains(&v.as_str())).collect();
    let sha1 = f["hashes"].as_array().into_iter().flatten().find(|h| h["algo"].as_u64() == Some(1)).map(|h| h["value"].clone());
    let kind = match f["releaseType"].as_u64() {
        Some(1) => "release",
        Some(2) => "beta",
        _ => "alpha",
    };
    let deps: Vec<Value> = f["dependencies"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|d| {
            let t = match d["relationType"].as_u64() {
                Some(3) => "required",
                Some(2) => "optional",
                Some(5) => "incompatible",
                _ => "embedded",
            };
            json!({ "projectId": num_str(&d["modId"]), "type": t })
        })
        .collect();
    let url = if truthy(&f["downloadUrl"]) { f["downloadUrl"].clone() } else { Value::Null };
    obj(vec![
        ("id", Some(json!(num_str(&f["id"])))),
        ("name", some_val(&f["displayName"])),
        ("versionNumber", some_val(&f["displayName"])),
        ("type", Some(json!(kind))),
        ("gameVersions", Some(json!(game_versions))),
        ("loaders", Some(json!(loaders))),
        ("published", some_val(&f["fileDate"])),
        ("downloads", some_val(&f["downloadCount"])),
        ("files", Some(json!([obj(vec![("fileName", some_val(&f["fileName"])), ("url", Some(url)), ("size", some_val(&f["fileLength"])), ("primary", Some(json!(true))), ("sha1", sha1.filter(|v| !v.is_null()))])]))),
        ("dependencies", Some(json!(deps))),
    ])
}

pub async fn get_files(mod_id: &str, game_version: Option<&str>, loader: Option<&str>) -> Result<Vec<Value>> {
    let mut pairs = vec![("pageSize", "50".to_string())];
    if let Some(g) = game_version.filter(|s| !s.is_empty()) {
        pairs.push(("gameVersion", g.to_string()));
    }
    if let Some(lt) = loader.and_then(loader_type) {
        pairs.push(("modLoaderType", lt.to_string()));
    }
    let r = cf(&format!("/mods/{mod_id}/files?{}", query_string(&pairs)), None).await?;
    Ok(r["data"].as_array().into_iter().flatten().map(map_file).collect())
}

pub async fn get_files_by_ids(file_ids: &[u64]) -> Result<Vec<Value>> {
    let mut out = vec![];
    for chunk in file_ids.chunks(500) {
        let r = cf("/mods/files", Some(json!({ "fileIds": chunk }))).await?;
        out.extend(r["data"].as_array().cloned().unwrap_or_default());
    }
    Ok(out)
}

pub async fn get_mods_by_ids(mod_ids: &[u64]) -> Result<Vec<Value>> {
    if mod_ids.is_empty() {
        return Ok(vec![]);
    }
    Ok(cf("/mods", Some(json!({ "modIds": mod_ids }))).await?["data"].as_array().cloned().unwrap_or_default())
}

/// URL de téléchargement d'un fichier, ou None si l'auteur interdit la distribution tierce.
pub fn file_download_url(f: &Value) -> Option<String> {
    f["downloadUrl"].as_str().filter(|s| !s.is_empty()).map(String::from)
}
