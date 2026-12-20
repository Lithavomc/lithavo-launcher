//! Client de l'API publique Modrinth v2 (aucune clé requise pour la lecture et le téléchargement).
use anyhow::Result;
use serde_json::{json, Value};

use crate::net::{cached_json, encode_uri_component, get_value, post_json, urlencode, Opts};
use crate::tr;
use crate::util::{obj, or, some_truthy, some_val, truthy, vget, vstr};

const API: &str = "https://api.modrinth.com/v2";

/// Loaders acceptés pour une instance (Quilt charge aussi les mods Fabric).
pub fn compatible_loaders(loader: &str, kind: &str, game_version: Option<&str>) -> Vec<String> {
    let v = |l: &[&str]| l.iter().map(|s| s.to_string()).collect();
    match kind {
        "resourcepack" => return v(&["minecraft"]),
        "shader" => return v(&["iris", "optifine", "canvas", "vanilla"]),
        _ => {}
    }
    match loader {
        "quilt" => v(&["quilt", "fabric"]),
        "neoforge" if game_version == Some("1.20.1") => v(&["neoforge", "forge"]),
        "neoforge" => v(&["neoforge"]),
        "vanilla" => vec![],
        l => vec![l.to_string()],
    }
}

/// Paramètres de requête encodés comme URLSearchParams.
pub fn query_string(pairs: &[(&str, String)]) -> String {
    pairs.iter().map(|(k, v)| format!("{}={}", urlencode(k), urlencode(v))).collect::<Vec<_>>().join("&")
}

fn map_hit(h: &Value) -> Value {
    let ty = vstr(&h["project_type"]);
    obj(vec![
        ("id", some_val(&h["project_id"])),
        ("slug", some_val(&h["slug"])),
        ("title", some_val(&h["title"])),
        ("description", some_val(&h["description"])),
        ("author", some_val(&h["author"])),
        ("iconUrl", some_truthy(&h["icon_url"])),
        ("downloads", some_val(&h["downloads"])),
        ("follows", some_val(&h["follows"])),
        ("categories", Some(or(or(&h["display_categories"], &h["categories"]), &json!([])).clone())),
        ("versions", some_val(&h["versions"])),
        ("updated", some_val(&h["date_modified"])),
        ("type", Some(json!(if ty == "shader" { "shader".to_string() } else { ty }))),
        ("source", Some(json!("modrinth"))),
        ("gallery", some_val(&h["gallery"])),
        ("color", some_val(&h["color"])),
    ])
}

/// Recherche (paramètres de l'interface : type, query, gameVersion, loader, categories, sort, offset, limit).
pub async fn search(p: &Value) -> Result<Value> {
    let ty = p["type"].as_str().unwrap_or("mod");
    let mut facets: Vec<Vec<String>> = vec![vec![format!("project_type:{ty}")]];
    let gv = p["gameVersion"].as_str().filter(|s| !s.is_empty());
    if let Some(g) = gv {
        facets.push(vec![format!("versions:{g}")]);
    }
    let loader = p["loader"].as_str().unwrap_or("");
    if !loader.is_empty() && loader != "vanilla" && (ty == "mod" || ty == "modpack") {
        facets.push(compatible_loaders(loader, ty, gv).into_iter().map(|l| format!("categories:{l}")).collect());
    }
    for c in p["categories"].as_array().into_iter().flatten() {
        facets.push(vec![format!("categories:{}", vstr(c))]);
    }
    let qs = query_string(&[
        ("query", vstr(&p["query"])),
        ("facets", serde_json::to_string(&facets)?),
        ("index", p["sort"].as_str().unwrap_or("relevance").to_string()),
        ("offset", p["offset"].as_u64().unwrap_or(0).to_string()),
        ("limit", p["limit"].as_u64().filter(|n| *n > 0).unwrap_or(20).to_string()),
    ]);
    let r = cached_json(&format!("{API}/search?{qs}"), 2 * 60 * 1000, &Opts::default(), false).await?;
    let hits: Vec<Value> = r["hits"].as_array().into_iter().flatten().map(map_hit).collect();
    Ok(json!({ "hits": hits, "total": r["total_hits"], "offset": r["offset"] }))
}

pub async fn get_project(id_or_slug: &str) -> Result<Value> {
    let p = cached_json(&format!("{API}/project/{}", encode_uri_component(id_or_slug)), 5 * 60 * 1000, &Opts::default(), false).await?;
    let mut author = String::new();
    if let Ok(members) = cached_json(&format!("{API}/project/{}/members", vstr(&p["id"])), 30 * 60 * 1000, &Opts::default(), false).await {
        let list = members.as_array().cloned().unwrap_or_default();
        if let Some(m) = list.iter().find(|m| vget(m, "role") == "Owner").or(list.first()) {
            author = vstr(&m["user"]["username"]);
        }
    }
    let mut links = vec![json!({ "label": tr!("Page Modrinth"), "url": format!("https://modrinth.com/{}/{}", vstr(&p["project_type"]), vstr(&p["slug"])) })];
    for (key, label) in [("source_url", tr!("Code source")), ("issues_url", tr!("Signaler un bug")), ("wiki_url", tr!("Wiki")), ("discord_url", tr!("Discord"))] {
        if truthy(&p[key]) {
            links.push(json!({ "label": label, "url": p[key] }));
        }
    }
    let mut categories: Vec<Value> = p["categories"].as_array().cloned().unwrap_or_default();
    categories.extend(p["additional_categories"].as_array().cloned().unwrap_or_default());
    let mut gallery: Vec<Value> = p["gallery"].as_array().cloned().unwrap_or_default();
    gallery.sort_by_key(|g| if truthy(&g["featured"]) { 0 } else { 1 });
    let license = or(&p["license"]["name"], &p["license"]["id"]);
    Ok(obj(vec![
        ("id", some_val(&p["id"])),
        ("slug", some_val(&p["slug"])),
        ("title", some_val(&p["title"])),
        ("description", some_val(&p["description"])),
        ("author", Some(json!(author))),
        ("iconUrl", some_truthy(&p["icon_url"])),
        ("downloads", some_val(&p["downloads"])),
        ("follows", some_val(&p["followers"])),
        ("categories", Some(json!(categories))),
        ("updated", some_val(&p["updated"])),
        ("published", some_val(&p["published"])),
        ("type", some_val(&p["project_type"])),
        ("source", Some(json!("modrinth"))),
        ("gallery", Some(json!(gallery.iter().map(|g| g["url"].clone()).collect::<Vec<_>>()))),
        ("body", Some(json!(vstr(&p["body"])))),
        ("bodyFormat", Some(json!("markdown"))),
        ("links", Some(json!(links))),
        ("license", some_val(license)),
        ("gameVersions", Some(or(&p["game_versions"], &json!([])).clone())),
        ("loaders", Some(or(&p["loaders"], &json!([])).clone())),
        ("clientSide", some_val(&p["client_side"])),
        ("color", some_val(&p["color"])),
    ]))
}

pub fn map_version(v: &Value) -> Value {
    let files: Vec<Value> = v["files"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| obj(vec![("fileName", some_val(&f["filename"])), ("url", some_val(&f["url"])), ("size", some_val(&f["size"])), ("primary", some_val(&f["primary"])), ("sha1", some_val(&f["hashes"]["sha1"]))]))
        .collect();
    let deps: Vec<Value> = v["dependencies"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|d| obj(vec![("projectId", some_truthy(&d["project_id"])), ("versionId", some_truthy(&d["version_id"])), ("type", some_val(&d["dependency_type"]))]))
        .collect();
    obj(vec![
        ("id", some_val(&v["id"])),
        ("name", some_val(&v["name"])),
        ("versionNumber", some_val(&v["version_number"])),
        ("type", some_val(&v["version_type"])),
        ("gameVersions", some_val(&v["game_versions"])),
        ("loaders", some_val(&v["loaders"])),
        ("published", some_val(&v["date_published"])),
        ("downloads", some_val(&v["downloads"])),
        ("files", Some(json!(files))),
        ("dependencies", Some(json!(deps))),
        ("changelog", some_val(&v["changelog"])),
    ])
}

pub async fn get_versions(project_id: &str, loaders: &[String], game_versions: &[String]) -> Result<Vec<Value>> {
    let mut pairs = vec![];
    if !loaders.is_empty() {
        pairs.push(("loaders", serde_json::to_string(loaders)?));
    }
    if !game_versions.is_empty() {
        pairs.push(("game_versions", serde_json::to_string(game_versions)?));
    }
    let url = format!("{API}/project/{}/version?{}", encode_uri_component(project_id), query_string(&pairs));
    let list = cached_json(&url, 2 * 60 * 1000, &Opts::default(), false).await?;
    Ok(list.as_array().into_iter().flatten().map(map_version).collect())
}

/// Version précise, avec l'identifiant de son projet (`projectId`).
pub async fn get_version(version_id: &str) -> Result<Value> {
    let v = cached_json(&format!("{API}/version/{version_id}"), 10 * 60 * 1000, &Opts::default(), false).await?;
    let mut out = map_version(&v);
    out["projectId"] = v["project_id"].clone();
    Ok(out)
}

pub async fn get_projects_bulk(ids: &[String]) -> Result<Vec<Value>> {
    let mut out = vec![];
    for chunk in ids.chunks(100) {
        let url = format!("{API}/projects?ids={}", encode_uri_component(&serde_json::to_string(chunk)?));
        out.extend(get_value(&url, &Opts::default()).await?.as_array().cloned().unwrap_or_default());
    }
    Ok(out)
}

/// Identifie des fichiers locaux par leur SHA-1.
pub async fn versions_from_hashes(hashes: &[String]) -> Result<Value> {
    if hashes.is_empty() {
        return Ok(json!({}));
    }
    post_json(&format!("{API}/version_files"), json!({ "hashes": hashes, "algorithm": "sha1" }), &Opts::default()).await
}

/// Dernière version compatible pour chaque fichier (mise à jour).
pub async fn latest_for_hashes(hashes: &[String], loaders: &[String], game_versions: &[String]) -> Result<Value> {
    if hashes.is_empty() {
        return Ok(json!({}));
    }
    post_json(&format!("{API}/version_files/update"), json!({ "hashes": hashes, "algorithm": "sha1", "loaders": loaders, "game_versions": game_versions }), &Opts::default()).await
}

pub async fn get_categories() -> Result<Value> {
    cached_json(&format!("{API}/tag/category"), 24 * 3600 * 1000, &Opts::default(), true).await
}

fn rank(t: &str) -> i32 {
    match t {
        "release" => 0,
        "beta" => 1,
        "alpha" => 2,
        _ => 3,
    }
}

/// Date ISO en millisecondes (0 si illisible), comme Date.parse pour un tri.
pub fn parse_date_ms(s: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(s).map(|d| d.timestamp_millis()).unwrap_or(0)
}

/// Meilleure version compatible (release > beta > alpha, puis la plus récente).
pub fn pick_best(versions: &[Value]) -> Option<Value> {
    let mut v = versions.to_vec();
    v.sort_by(|a, b| rank(vget(a, "type")).cmp(&rank(vget(b, "type"))).then(parse_date_ms(vget(b, "published")).cmp(&parse_date_ms(vget(a, "published")))));
    v.into_iter().next()
}
