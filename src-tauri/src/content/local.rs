//! Contenu local d'une instance : mods, packs de ressources, shaders.
use anyhow::Result;
use futures_util::StreamExt;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use super::modrinth::{compatible_loaders, get_projects_bulk, latest_for_hashes, versions_from_hashes};
use super::zip::{with_zip, ZipRead};
use crate::instances::{file_url, game_dir_of, get_config, instance_dir};
use crate::util::{cmp_fr, ensure_dir, key_lock, mtime_ms, now_ms, p, read_json_or, sha1, sha1_file, some_truthy, truthy, vget, vstr, write_json};

type Cache = Map<String, Value>;

fn cache_file(id: &str, kind: &str) -> PathBuf {
    instance_dir(id).join(format!(".lithavo-{kind}.json"))
}

static MEM: LazyLock<Mutex<HashMap<String, Cache>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

async fn load_cache(id: &str, kind: &str) -> Cache {
    let k = format!("{id}/{kind}");
    if let Some(c) = MEM.lock().unwrap().get(&k) {
        return c.clone();
    }
    let c: Cache = read_json_or(&cache_file(id, kind), Map::new()).await;
    MEM.lock().unwrap().insert(k, c.clone());
    c
}

fn store_cache(id: &str, kind: &str, c: &Cache) {
    MEM.lock().unwrap().insert(format!("{id}/{kind}"), c.clone());
}

/// Dossier d'un type de contenu (mods, resourcepacks, shaderpacks) dans le dossier de jeu.
pub fn content_dir(id: &str, kind: &str) -> PathBuf {
    game_dir_of(id).join(kind)
}

fn has_ext(kind: &str, name: &str) -> bool {
    let l = name.to_lowercase();
    let l = l.strip_suffix(".disabled").unwrap_or(&l);
    if kind == "mods" {
        l.ends_with(".jar")
    } else {
        l.ends_with(".zip")
    }
}

/// Nom sans le suffixe « .disabled » (casse ignorée).
pub fn base_name(name: &str) -> String {
    if name.len() >= 9 && name[name.len() - 9..].eq_ignore_ascii_case(".disabled") {
        name[..name.len() - 9].to_string()
    } else {
        name.to_string()
    }
}

fn as_array(v: &Value) -> Vec<Value> {
    match v {
        Value::Array(a) => a.clone(),
        v if truthy(v) => vec![v.clone()],
        _ => vec![],
    }
}

/// `String(x)` de JavaScript.
fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Null => "null".into(),
        Value::Object(_) => "[object Object]".into(),
        v => v.to_string(),
    }
}

/// JSON tolérant : caractères de contrôle remplacés par des espaces, comme la version d'origine.
fn parse_loose(text: &str) -> Option<Value> {
    let mut out = String::with_capacity(text.len());
    let mut in_run = false;
    for c in text.chars() {
        if (c as u32) < 0x20 {
            if !in_run {
                out.push(' ');
            }
            in_run = true;
        } else {
            out.push(c);
            in_run = false;
        }
    }
    serde_json::from_str(&out).ok()
}

/// Champ affecté seulement s'il n'est pas déjà « vrai » (`a ||= b`).
fn set_or(m: &mut Map<String, Value>, k: &str, v: Option<Value>) {
    if !m.get(k).map(truthy).unwrap_or(false) {
        match v.filter(|v| !v.is_null()) {
            Some(v) => {
                m.insert(k.into(), v);
            }
            None => {
                if m.get(k).is_some_and(|x| !truthy(x)) {
                    m.remove(k);
                }
            }
        }
    }
}

fn set(m: &mut Map<String, Value>, k: &str, v: Option<Value>) {
    match v.filter(|v| !v.is_null()) {
        Some(v) => {
            m.insert(k.into(), v);
        }
        None => {
            m.remove(k);
        }
    }
}

fn extract_icon(z: &mut ZipRead, entry: Option<String>, key: &str) -> Option<String> {
    let name = entry?.trim_start_matches('/').to_string();
    if name.is_empty() {
        return None;
    }
    let data = z.read(&name)?;
    if data.len() > 2_000_000 {
        return None;
    }
    let ext = Path::new(&name).extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_else(|| ".png".into());
    let file = p::cache().join("icons").join(format!("{key}{ext}"));
    std::fs::create_dir_all(file.parent()?).ok()?;
    std::fs::write(&file, data).ok()?;
    Some(file.to_string_lossy().into_owned())
}

fn toml_value(text: &str) -> Option<Value> {
    let t: toml::Table = toml::from_str(text).ok()?;
    serde_json::to_value(t).ok()
}

/// Métadonnées d'un mod (Fabric, Quilt, Forge, NeoForge, anciens mcmod.info).
fn read_mod_meta(z: &mut ZipRead, key: &str) -> (Map<String, Value>, Option<String>) {
    let mut meta = Map::new();
    let mut loaders: Vec<Value> = vec![];
    let mut icon: Option<String> = None;
    if let Some(j) = z.read_text("fabric.mod.json").and_then(|t| parse_loose(&t)) {
        set(&mut meta, "modId", Some(j["id"].clone()));
        set(&mut meta, "name", Some(if truthy(&j["name"]) { j["name"].clone() } else { j["id"].clone() }));
        set(&mut meta, "version", Some(j["version"].clone()));
        set(&mut meta, "description", Some(j["description"].clone()));
        let authors: Vec<Value> = as_array(&j["authors"]).iter().map(|a| if a.is_string() { a.clone() } else { a["name"].clone() }).collect();
        meta.insert("authors".into(), json!(authors));
        icon = match &j["icon"] {
            Value::String(s) => Some(s.clone()),
            Value::Object(o) if !o.is_empty() => {
                let mut keys: Vec<&String> = o.keys().collect();
                keys.sort_by(|a, b| b.parse::<f64>().unwrap_or(f64::NAN).partial_cmp(&a.parse::<f64>().unwrap_or(f64::NAN)).unwrap_or(std::cmp::Ordering::Equal));
                o[keys[0]].as_str().map(String::from)
            }
            _ => None,
        };
        loaders.push(json!("fabric"));
    }
    if let Some(root) = z.read_text("quilt.mod.json").and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        let q = if truthy(&root["quilt_loader"]) { root["quilt_loader"].clone() } else { json!({}) };
        set_or(&mut meta, "modId", Some(q["id"].clone()));
        set_or(&mut meta, "name", Some(if truthy(&q["metadata"]["name"]) { q["metadata"]["name"].clone() } else { q["id"].clone() }));
        set_or(&mut meta, "version", Some(q["version"].clone()));
        set_or(&mut meta, "description", Some(q["metadata"]["description"].clone()));
        let contributors: Vec<Value> = q["metadata"]["contributors"].as_object().map(|o| o.keys().map(|k| json!(k)).collect()).unwrap_or_default();
        set_or(&mut meta, "authors", Some(json!(contributors)));
        if icon.is_none() {
            icon = q["metadata"]["icon"].as_str().map(String::from);
        }
        loaders.push(json!("quilt"));
    }
    for (toml_name, loader) in [("META-INF/neoforge.mods.toml", "neoforge"), ("META-INF/mods.toml", "forge")] {
        let Some(t) = z.read_text(toml_name) else { continue };
        let Some(doc) = toml_value(&t) else { continue };
        let m = as_array(&doc["mods"]).into_iter().next().unwrap_or(json!({}));
        let mut version = m["version"].as_str().map(String::from);
        if version.as_deref().is_some_and(|v| v.contains("${file.jarVersion}")) {
            let mf = z.read_text("META-INF/MANIFEST.MF").unwrap_or_default();
            version = mf.split('\n').find_map(|l| {
                let i = l.find("Implementation-Version:")?;
                Some(l[i + "Implementation-Version:".len()..].trim().to_string())
            });
            version = version.filter(|v| !v.is_empty());
        }
        set_or(&mut meta, "modId", Some(m["modId"].clone()));
        set_or(&mut meta, "name", Some(if truthy(&m["displayName"]) { m["displayName"].clone() } else { m["modId"].clone() }));
        set_or(&mut meta, "version", version.map(Value::String));
        set_or(&mut meta, "description", m["description"].as_str().map(|s| json!(s.trim())));
        let authors = if truthy(&m["authors"]) {
            Some(json!([js_string(&m["authors"])]))
        } else if truthy(&doc["authors"]) {
            Some(json!([js_string(&doc["authors"])]))
        } else {
            None
        };
        set_or(&mut meta, "authors", authors);
        if icon.as_deref().map(|s| s.is_empty()).unwrap_or(true) {
            icon = m["logoFile"].as_str().filter(|s| !s.is_empty()).or(doc["logoFile"].as_str()).map(String::from);
        }
        loaders.push(json!(loader));
    }
    if !meta.get("name").map(truthy).unwrap_or(false) {
        if let Some(j) = z.read_text("mcmod.info").and_then(|t| parse_loose(&t)) {
            let m = if j.is_array() { j[0].clone() } else { j["modList"][0].clone() };
            if truthy(&m) {
                set(&mut meta, "modId", Some(m["modid"].clone()));
                set(&mut meta, "name", Some(m["name"].clone()));
                set(&mut meta, "version", Some(m["version"].clone()));
                set(&mut meta, "description", Some(m["description"].clone()));
                set(&mut meta, "authors", Some(if truthy(&m["authorList"]) { m["authorList"].clone() } else { m["authors"].clone() }));
                if icon.as_deref().map(|s| s.is_empty()).unwrap_or(true) {
                    icon = m["logoFile"].as_str().map(String::from);
                }
                loaders.push(json!("forge"));
            }
        }
    }
    meta.insert("loaders".into(), json!(loaders));
    let icon_file = extract_icon(z, icon.filter(|s| !s.is_empty()), key);
    (meta, icon_file)
}

fn read_pack_meta(z: &mut ZipRead, key: &str) -> (Map<String, Value>, Option<String>) {
    let mut meta = Map::new();
    if let Some(j) = z.read_text("pack.mcmeta").and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        let d = &j["pack"]["description"];
        let desc = match d {
            Value::String(s) => {
                // « §x » : codes de mise en forme retirés
                let mut out = String::new();
                let mut it = s.chars();
                while let Some(c) = it.next() {
                    if c == '§' {
                        it.next();
                    } else {
                        out.push(c);
                    }
                }
                Some(json!(out))
            }
            Value::Array(a) => Some(json!(a.iter().map(|x| if let Some(s) = x.as_str() { s.to_string() } else { x["text"].as_str().unwrap_or("").to_string() }).collect::<String>())),
            Value::Object(_) => Some(d["text"].clone()),
            _ => None,
        };
        set(&mut meta, "description", desc);
    }
    let icon_file = if z.has("pack.png") { extract_icon(z, Some("pack.png".into()), key) } else { None };
    (meta, icon_file)
}

/// Liste du contenu (avec identification Modrinth des fichiers si `identify`).
pub async fn list_content(id: &str, kind: &str, identify: bool) -> Result<Vec<Value>> {
    let lock = key_lock(&format!("content:{id}:{kind}"));
    let _g = lock.lock().await;
    list_content_now(id, kind, identify).await
}

struct Scanned {
    file_name: String,
    full: PathBuf,
    size: u64,
    mtime: f64,
    fresh: Option<Value>,
}

async fn list_content_now(id: &str, kind: &str, identify: bool) -> Result<Vec<Value>> {
    let dir = content_dir(id, kind);
    ensure_dir(&dir).await?;
    let mut cache = load_cache(id, kind).await;
    let mut files = vec![];
    let mut folders = vec![];
    let mut rd = tokio::fs::read_dir(&dir).await?;
    while let Some(e) = rd.next_entry().await? {
        let name = e.file_name().to_string_lossy().into_owned();
        let ft = e.file_type().await?;
        if ft.is_file() && has_ext(kind, &name) {
            files.push(name);
        } else if ft.is_dir() && kind == "shaderpacks" {
            folders.push(name);
        }
    }
    let snapshot = cache.clone();
    let scanned: Vec<Result<Scanned>> = futures_util::stream::iter(files.clone())
        .map(|file_name| {
            let (dir, snapshot) = (dir.clone(), &snapshot);
            let kind = kind.to_string();
            async move {
                let full = dir.join(&file_name);
                let st = tokio::fs::metadata(&full).await?;
                let mtime = mtime_ms(&st);
                let base = base_name(&file_name);
                let entry = snapshot.get(&base);
                let stale = match entry {
                    None => true,
                    Some(e) => e["size"].as_u64() != Some(st.len()) || (e["mtime"].as_f64().unwrap_or(0.0) - mtime).abs() > 1.0,
                };
                let mut fresh = None;
                if stale {
                    let hash = sha1_file(&full).await?;
                    let key = hash[..16].to_string();
                    let (meta, icon) = if kind == "mods" || kind == "resourcepacks" {
                        let k = kind.clone();
                        with_zip(full.clone(), move |z| Ok(if k == "mods" { read_mod_meta(z, &key) } else { read_pack_meta(z, &key) })).await.unwrap_or_default()
                    } else {
                        (Map::new(), None)
                    };
                    let mut e = Map::new();
                    e.insert("size".into(), json!(st.len()));
                    e.insert("mtime".into(), json!(mtime));
                    e.insert("sha1".into(), json!(hash));
                    e.insert("meta".into(), Value::Object(meta));
                    if let Some(i) = icon {
                        e.insert("iconFile".into(), json!(i));
                    }
                    // l'identification Modrinth est gardée si le contenu n'a pas changé
                    if let Some(old) = entry.filter(|o| o["sha1"].as_str() == Some(hash.as_str())) {
                        if let Some(p) = old.get("project") {
                            e.insert("project".into(), p.clone());
                        }
                        if let Some(c) = old.get("checkedAt") {
                            e.insert("checkedAt".into(), c.clone());
                        }
                    }
                    fresh = Some(Value::Object(e));
                }
                Ok(Scanned { file_name, full, size: st.len(), mtime, fresh })
            }
        })
        .buffer_unordered(4)
        .collect()
        .await;
    let mut dirty = false;
    let mut out: Vec<Value> = vec![];
    for s in scanned {
        let s = s?;
        let base = base_name(&s.file_name);
        if let Some(e) = s.fresh {
            cache.insert(base.clone(), e);
            dirty = true;
        }
        let e = &cache[&base];
        let meta = &e["meta"];
        let name = if truthy(&meta["name"]) { vstr(&meta["name"]) } else { strip_archive_ext(&base) };
        let mut item = Map::new();
        item.insert("file".into(), json!(s.full.to_string_lossy()));
        item.insert("fileName".into(), json!(s.file_name));
        item.insert("enabled".into(), json!(base == s.file_name));
        item.insert("size".into(), json!(s.size));
        item.insert("modified".into(), json!(s.mtime));
        item.insert("sha1".into(), e["sha1"].clone());
        item.insert("name".into(), json!(name));
        for k in ["version", "description", "authors", "modId", "loaders"] {
            if let Some(v) = meta.get(k).filter(|v| !v.is_null()) {
                item.insert(k.into(), v.clone());
            }
        }
        if let Some(f) = e["iconFile"].as_str() {
            item.insert("iconUrl".into(), json!(file_url(Path::new(f), None)));
        }
        if let Some(p) = some_truthy(&e["project"]) {
            item.insert("project".into(), p);
        }
        out.push(Value::Object(item));
    }
    for f in &folders {
        let full = dir.join(f);
        let st = tokio::fs::metadata(&full).await?;
        out.push(json!({ "file": full.to_string_lossy(), "fileName": f, "enabled": true, "size": 0, "modified": mtime_ms(&st), "name": f }));
    }
    // nettoyage des entrées de cache obsolètes
    let present: HashSet<String> = files.iter().map(|f| base_name(f)).collect();
    let before = cache.len();
    cache.retain(|k, _| present.contains(k));
    dirty |= cache.len() != before;

    if identify {
        let now = now_ms() as f64;
        let unknown: Vec<String> = cache
            .iter()
            .filter(|(_, e)| match e.get("project") {
                None => true,
                Some(Value::Null) => now - e["checkedAt"].as_f64().unwrap_or(0.0) > 24.0 * 3600e3,
                _ => false,
            })
            .map(|(k, _)| k.clone())
            .collect();
        if !unknown.is_empty() {
            let identified: Result<()> = async {
                let hashes: Vec<String> = unknown.iter().map(|k| vstr(&cache[k]["sha1"])).collect();
                let res = versions_from_hashes(&hashes).await?;
                let mut ids: Vec<String> = vec![];
                for v in res.as_object().into_iter().flat_map(|o| o.values()) {
                    let pid = vstr(&v["project_id"]);
                    if !ids.contains(&pid) {
                        ids.push(pid);
                    }
                }
                let projects: HashMap<String, Value> = get_projects_bulk(&ids).await?.into_iter().map(|p| (vstr(&p["id"]), p)).collect();
                for k in &unknown {
                    let e = cache.get_mut(k).and_then(|e| e.as_object_mut()).unwrap();
                    let sha = e.get("sha1").and_then(|s| s.as_str()).unwrap_or("").to_string();
                    let v = &res[sha.as_str()];
                    let proj = v.get("project_id").and_then(|pid| pid.as_str()).and_then(|pid| projects.get(pid));
                    let project = match proj {
                        Some(p) => {
                            let mut o = Map::new();
                            o.insert("id".into(), p["id"].clone());
                            o.insert("slug".into(), p["slug"].clone());
                            o.insert("title".into(), p["title"].clone());
                            if let Some(i) = some_truthy(&p["icon_url"]) {
                                o.insert("iconUrl".into(), i);
                            }
                            o.insert("versionId".into(), v["id"].clone());
                            Value::Object(o)
                        }
                        None => Value::Null,
                    };
                    e.insert("project".into(), project);
                    e.insert("checkedAt".into(), json!(now_ms()));
                }
                Ok(())
            }
            .await;
            if identified.is_ok() {
                dirty = true;
                for item in out.iter_mut() {
                    let base = base_name(vget(item, "fileName"));
                    if let Some(p) = cache.get(&base).and_then(|e| some_truthy(&e["project"])) {
                        item["project"] = p.clone();
                        if !truthy(&item["iconUrl"]) && truthy(&p["iconUrl"]) {
                            item["iconUrl"] = p["iconUrl"].clone();
                        }
                    }
                }
            }
            // hors ligne : on réessaiera
        } else {
            for item in out.iter_mut() {
                if !truthy(&item["iconUrl"]) && truthy(&item["project"]["iconUrl"]) {
                    item["iconUrl"] = item["project"]["iconUrl"].clone();
                }
            }
        }
    }
    store_cache(id, kind, &cache);
    if dirty {
        write_json(&cache_file(id, kind), &Value::Object(cache), false).await?;
    }
    out.sort_by(|a, b| cmp_fr(vget(a, "name"), vget(b, "name")));
    Ok(out)
}

fn strip_archive_ext(base: &str) -> String {
    let l = base.to_lowercase();
    if l.ends_with(".jar") || l.ends_with(".zip") {
        base[..base.len() - 4].to_string()
    } else {
        base.to_string()
    }
}

pub async fn toggle_content(id: &str, kind: &str, file_name: &str, enabled: bool) -> Result<()> {
    let dir = content_dir(id, kind);
    let base = base_name(file_name);
    let from = dir.join(file_name);
    let to = dir.join(if enabled { base } else { format!("{base}.disabled") });
    if from != to {
        tokio::fs::rename(&from, &to).await?;
    }
    Ok(())
}

pub async fn remove_content(id: &str, kind: &str, file_names: &[String]) -> Result<()> {
    let dir = content_dir(id, kind);
    for f in file_names {
        let name = Path::new(f).file_name().map(|n| n.to_os_string()).unwrap_or_default();
        crate::app_hooks::trash(&dir.join(name)).await?;
    }
    Ok(())
}

pub async fn add_content_files(id: &str, kind: &str, paths: &[String]) -> Result<()> {
    let dir = content_dir(id, kind);
    ensure_dir(&dir).await?;
    for f in paths {
        let src = Path::new(f);
        if let Some(name) = src.file_name() {
            tokio::fs::copy(src, dir.join(name)).await?;
        }
    }
    Ok(())
}

/// Mises à jour disponibles sur Modrinth pour les fichiers reconnus.
pub async fn check_updates(id: &str, kind: &str) -> Result<Vec<Value>> {
    let cfg = get_config(id)?;
    let (loader, gv) = (cfg.get("loader").and_then(|v| v.as_str()).unwrap_or("vanilla").to_string(), cfg.get("gameVersion").and_then(|v| v.as_str()).unwrap_or("").to_string());
    let mut items = list_content(id, kind, true).await?;
    let known: Vec<usize> = (0..items.len()).filter(|&i| truthy(&items[i]["project"]) && truthy(&items[i]["sha1"])).collect();
    if known.is_empty() {
        return Ok(items);
    }
    let loaders: Vec<String> = match kind {
        "mods" => compatible_loaders(&loader, "mod", Some(&gv)),
        "resourcepacks" => vec!["minecraft".into()],
        _ => ["iris", "optifine", "canvas", "vanilla"].iter().map(|s| s.to_string()).collect(),
    };
    let hashes: Vec<String> = known.iter().map(|&i| vstr(&items[i]["sha1"])).collect();
    let res = latest_for_hashes(&hashes, &loaders, &[gv]).await?;
    let holds = if kind == "mods" { super::repair::holds(id).await } else { vec![] };
    for i in known {
        let v = &res[vget(&items[i], "sha1")];
        if v.is_object() && v["id"] != items[i]["project"]["versionId"] {
            let files = v["files"].as_array().cloned().unwrap_or_default();
            let f = files.iter().find(|x| truthy(&x["primary"])).or(files.first()).cloned().unwrap_or(Value::Null);
            // version écartée par une réparation : la reproposer casserait de nouveau l'autre mod
            if let Some(h) = holds.iter().find(|h| h["projectId"] == items[i]["project"]["id"] && h["versionId"] == v["id"]) {
                items[i]["held"] = json!({ "versionNumber": v["version_number"], "by": h["by"] });
                continue;
            }
            items[i]["update"] = json!({ "versionId": v["id"], "versionNumber": v["version_number"], "fileName": f["filename"] });
        }
    }
    Ok(items)
}

pub fn content_key(id: &str, kind: &str) -> String {
    sha1(format!("{id}/{kind}").as_bytes())
}

pub fn invalidate_content_cache(id: &str) {
    let prefix = format!("{id}/");
    MEM.lock().unwrap().retain(|k, _| !k.starts_with(&prefix));
}
