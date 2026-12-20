//! Partage d'une instance par un code court.
//!
//! Le serveur ne garde qu'une liste : version de Minecraft, loader, noms de fichiers et empreintes SHA-1 (30 jours).
//! À la réception, le launcher retrouve lui-même chaque fichier sur Modrinth par son empreinte : un code ne peut
//! donc faire télécharger que des fichiers publiés sur Modrinth, jamais une adresse choisie par celui qui l'a créé.
//! Les réglages des mods, les mondes et les fichiers absents de Modrinth ne voyagent pas (pour cela : « Exporter »).
use anyhow::{anyhow, Result};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, LazyLock};

use super::modpack::install_modrinth_pack;
use super::modrinth;
use crate::core::downloader::{download_all, DlItem, DlOptions, DlProgress, Verify};
use crate::friends::{public_call, social_call};
use crate::instances::{create_instance, game_dir_of, get_config, get_instance, install_instance, update_instance, CreateParams};
use crate::tasks::{run_task, TaskOpts, Update};
use crate::tr;
use crate::util::{bus, exists, format_bytes, obj, safe_join, sha1_file, truthy, vstr};

const DIRS: [&str; 3] = ["mods", "resourcepacks", "shaderpacks"];
static PATH_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)^(mods|resourcepacks|shaderpacks)/[^/\\\x00-\x1f:*?"<>|]{1,180}\.(?:jar|zip)$"#).unwrap());
const LOADERS: [&str; 5] = ["vanilla", "fabric", "quilt", "forge", "neoforge"];

type Entry = (String, String);

#[derive(Clone)]
struct Recipe {
    game: String,
    loader: String,
    loader_version: String,
    files: Vec<Entry>,
    pack: Option<(String, String)>,
}

impl Recipe {
    fn to_json(&self) -> Map<String, Value> {
        let mut m = Map::new();
        m.insert("game".into(), json!(self.game));
        m.insert("loader".into(), json!(self.loader));
        m.insert("loaderVersion".into(), json!(self.loader_version));
        m.insert("files".into(), json!(self.files.iter().map(|(p, s)| json!([p, s])).collect::<Vec<_>>()));
        if let Some((project, version)) = &self.pack {
            m.insert("pack".into(), json!({ "project": project, "version": version }));
        }
        m
    }
}

/// Fichiers actifs de l'instance (mods désactivés exclus) et leur empreinte.
async fn scan(id: &str) -> Result<Vec<Entry>> {
    let gd = game_dir_of(id);
    let mut out = vec![];
    for dir in DIRS {
        let Ok(mut rd) = tokio::fs::read_dir(gd.join(dir)).await else { continue };
        let mut names = vec![];
        while let Ok(Some(e)) = rd.next_entry().await {
            if e.file_type().await.map(|t| t.is_file()).unwrap_or(false) {
                names.push(e.file_name().to_string_lossy().into_owned());
            }
        }
        for n in names {
            let rel = format!("{dir}/{n}");
            if PATH_RE.is_match(&rel) {
                out.push((rel.clone(), sha1_file(&gd.join(&rel)).await?));
            }
        }
    }
    Ok(out)
}

/// Fichiers publiés sur Modrinth, par empreinte : (adresse, taille).
async fn resolve(files: &[Entry]) -> Result<HashMap<String, (String, Option<u64>)>> {
    let mut found = HashMap::new();
    let mut hashes: Vec<String> = vec![];
    for (_, s) in files {
        if !hashes.contains(s) {
            hashes.push(s.clone());
        }
    }
    for chunk in hashes.chunks(300) {
        let known = modrinth::versions_from_hashes(chunk).await?;
        for (sha, v) in known.as_object().into_iter().flatten() {
            let f = v["files"].as_array().and_then(|fs| fs.iter().find(|x| x["hashes"]["sha1"].as_str() == Some(sha.as_str())));
            if let Some(url) = f.and_then(|f| f["url"].as_str()).filter(|u| u.starts_with("https://cdn.modrinth.com/")) {
                found.insert(sha.clone(), (url.to_string(), f.and_then(|f| f["size"].as_u64())));
            }
        }
    }
    Ok(found)
}

fn name(rel: &str) -> String {
    rel.split_once('/').map(|(_, n)| n.to_string()).unwrap_or_else(|| rel.to_string())
}

fn count(files: &[Entry], dir: &str) -> usize {
    files.iter().filter(|f| f.0.starts_with(&format!("{dir}/"))).count()
}

async fn describe(title: &str, r: &Recipe) -> Result<Value> {
    let known = resolve(&r.files).await?;
    // les fichiers apportés par le modpack lui-même (dossier overrides) ne manqueront pas : vérifié après l'installation
    let pack = match &r.pack {
        Some((project, _)) => modrinth::get_project(project).await.ok().map(|p| p["title"].clone()),
        None => None,
    };
    Ok(obj(vec![
        ("title", Some(json!(title))),
        ("gameVersion", Some(json!(r.game))),
        ("loader", Some(json!(r.loader))),
        ("loaderVersion", (!r.loader_version.is_empty()).then(|| json!(r.loader_version))),
        ("mods", Some(json!(count(&r.files, "mods")))),
        ("resourcepacks", Some(json!(count(&r.files, "resourcepacks")))),
        ("shaderpacks", Some(json!(count(&r.files, "shaderpacks")))),
        ("pack", pack.filter(|p| !p.is_null())),
        ("missing", Some(json!(r.files.iter().filter(|f| !known.contains_key(&f.1)).map(|f| name(&f.0)).collect::<Vec<_>>()))),
    ]))
}

async fn recipe_of(id: &str) -> Result<Recipe> {
    let cfg = get_config(id)?;
    let s = |k: &str| cfg.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let link = cfg.get("modpack").cloned().unwrap_or(Value::Null);
    let pack = (link["source"].as_str() == Some("modrinth") && truthy(&link["projectId"]) && truthy(&link["versionId"])).then(|| (vstr(&link["projectId"]), vstr(&link["versionId"])));
    Ok(Recipe { game: s("gameVersion"), loader: s("loader"), loader_version: s("loaderVersion"), files: scan(id).await?, pack })
}

fn instance_name(id: &str) -> Result<String> {
    Ok(get_config(id)?.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string())
}

/// Ce que le code contiendra, montré avant de le créer.
pub async fn share_preview(id: &str) -> Result<Value> {
    describe(&instance_name(id)?, &recipe_of(id).await?).await
}

/// Texte limité à n unités UTF-16, comme `slice(0, n)`.
fn slice_utf16(s: &str, n: usize) -> String {
    let mut out = String::new();
    let mut used = 0;
    for c in s.chars() {
        used += c.len_utf16();
        if used > n {
            break;
        }
        out.push(c);
    }
    out
}

fn num(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => s.trim().parse().unwrap_or(f64::NAN),
        _ => f64::NAN,
    }
}

fn js_str(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        v => v.to_string(),
    }
}

pub async fn share_create(id: &str) -> Result<Value> {
    let title = slice_utf16(&instance_name(id)?, 80);
    let mut body = recipe_of(id).await?.to_json();
    body.insert("title".into(), json!(title));
    let d = social_call("share", Value::Object(body), None).await?;
    Ok(json!({ "code": js_str(&d["code"]), "title": title, "expires": num(&d["expires"]) * 1000.0 }))
}

pub async fn share_list(remove: Option<&str>) -> Result<Vec<Value>> {
    let body = match remove.filter(|r| !r.is_empty()) {
        Some(r) => json!({ "remove": r }),
        None => json!({}),
    };
    let d = social_call("codes", body, None).await?;
    Ok(d["codes"].as_array().into_iter().flatten().map(|c| json!({ "code": js_str(&c["code"]), "title": js_str(&c["title"]), "expires": num(&c["expires"]) * 1000.0 })).collect())
}

/// « abcd-2345 », avec ou sans tiret, espaces ou minuscules.
fn clean(code: &str) -> String {
    code.to_uppercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect()
}

struct Read {
    recipe: Recipe,
    title: String,
    author: String,
    created: f64,
}

async fn read(code: &str) -> Result<Read> {
    let c = clean(code);
    if c.len() != 8 {
        return Err(anyhow!(tr!("Un code contient 8 caractères, par exemple K7RM-4XQP.")));
    }
    let d = public_call("code", json!({ "code": c })).await?;
    // le contenu vient d'un autre joueur : tout est vérifié à nouveau ici
    let i = if d["instance"].is_null() { json!({}) } else { d["instance"].clone() };
    let is = |v: &Value, re: &str| v.as_str().is_some_and(|s| Regex::new(re).map(|r| r.is_match(s)).unwrap_or(false));
    let files: Vec<Entry> = i["files"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|f| f.is_array() && f[0].as_str().is_some_and(|p| PATH_RE.is_match(p)) && is(&f[1], r"^[0-9a-f]{40}$"))
        .take(1500)
        .map(|f| (vstr(&f[0]), vstr(&f[1])))
        .collect();
    let lv = if i["loaderVersion"].is_null() { json!("") } else { i["loaderVersion"].clone() };
    let loader = i["loader"].as_str().unwrap_or("");
    if !is(&i["game"], r"^[0-9A-Za-z._-]{1,40}$") || !LOADERS.contains(&loader) || !is(&lv, r"^[0-9A-Za-z._+-]{0,60}$") {
        return Err(anyhow!(tr!("Le contenu de ce code n’est pas valide.")));
    }
    let pack = (is(&i["pack"]["project"], r"^[0-9A-Za-z]{1,20}$") && is(&i["pack"]["version"], r"^[0-9A-Za-z]{1,20}$")).then(|| (vstr(&i["pack"]["project"]), vstr(&i["pack"]["version"])));
    let title = slice_utf16(&if truthy(&d["title"]) { js_str(&d["title"]) } else { String::new() }, 80);
    let author = js_str(&d["author"]);
    let author_ok = !author.is_empty() && author.len() <= 16 && author.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    Ok(Read {
        recipe: Recipe { game: vstr(&i["game"]), loader: loader.to_string(), loader_version: js_str(&lv), files, pack },
        title: if title.is_empty() { tr!("Instance partagée") } else { title },
        author: if author_ok { author } else { String::new() },
        created: num(&d["created"]) * 1000.0,
    })
}

pub async fn share_read(code: &str) -> Result<Value> {
    let r = read(code).await?;
    let mut v = describe(&r.title, &r.recipe).await?;
    v["author"] = json!(r.author);
    v["created"] = if r.created.is_finite() { json!(r.created) } else { Value::Null };
    Ok(v)
}

/// Crée l'instance décrite par un code. Renvoie aussi les fichiers qu'il faudra ajouter à la main.
pub async fn share_install(code: &str, wanted: Option<&str>) -> Result<Value> {
    let Read { recipe, title, .. } = read(code).await?;
    let label = wanted.map(str::trim).filter(|w| !w.is_empty()).map(String::from).unwrap_or(title);
    let loader_version = Some(recipe.loader_version.clone()).filter(|v| !v.is_empty());
    let id = if let Some((project, version)) = &recipe.pack {
        // le modpack d'abord : lui seul apporte ses réglages ; la liste de l'ami est appliquée ensuite
        let id = vstr(&install_modrinth_pack(project, version, None).await?["id"]);
        let mut patch = Map::new();
        patch.insert("name".into(), json!(label));
        patch.insert("gameVersion".into(), json!(recipe.game));
        patch.insert("loader".into(), json!(recipe.loader));
        patch.insert("loaderVersion".into(), loader_version.clone().map(Value::String).unwrap_or(Value::Null));
        update_instance(&id, patch).await?;
        id
    } else {
        let inst = create_instance(CreateParams { name: label.clone(), game_version: recipe.game.clone(), loader: recipe.loader.clone(), loader_version, icon: None, modpack: None, install: false, extra: Map::new() }).await?;
        vstr(&inst["id"])
    };
    let (id2, files) = (id.clone(), recipe.files.clone());
    let r = run_task(&tr!("Installation de {0}", label), TaskOpts { instance_id: Some(id.clone()), ..Default::default() }, move |task| async move {
        let gd = game_dir_of(&id2);
        task.update(Update { detail: Some(tr!("Recherche des fichiers sur Modrinth")), progress: Some(-1.0), ..Default::default() });
        let known = resolve(&files).await?;
        let have: HashMap<String, String> = scan(&id2).await?.into_iter().map(|(p, s)| (s, p)).collect();
        let wanted_sha: HashSet<&String> = files.iter().map(|f| &f.1).collect();
        // mods du modpack retirés ou désactivés par l'ami
        for (sha, p) in &have {
            if p.starts_with("mods/") && !wanted_sha.contains(sha) {
                if let (Ok(from), Ok(to)) = (safe_join(&gd, p), safe_join(&gd, &format!("{p}.disabled"))) {
                    let _ = tokio::fs::rename(from, to).await;
                }
            }
        }
        let mut missing: Vec<String> = vec![];
        let mut items = vec![];
        for (p, sha) in &files {
            if have.contains_key(sha) {
                continue;
            }
            match known.get(sha) {
                Some((url, size)) => items.push(DlItem::new(url.clone(), safe_join(&gd, p)?, Some(sha.clone()), *size)),
                None => missing.push(name(p)),
            }
        }
        let paths: Vec<std::path::PathBuf> = items.iter().map(|i| i.path.clone()).collect();
        let t = task.clone();
        let opts = DlOptions {
            cancel: Some(task.token().clone()),
            on_progress: Some(Arc::new(move |p: &DlProgress| {
                t.update(Update {
                    progress: Some(if p.total_bytes > 0 { p.bytes as f64 / p.total_bytes as f64 } else { -1.0 }),
                    speed: Some(Some(p.speed)),
                    detail: Some(tr!("{0} — {1}/{2} fichiers · {3}", tr!("Mods et packs"), p.done, p.total, format_bytes(p.bytes.max(0) as u64))),
                    ..Default::default()
                });
            })),
            ..Default::default()
        };
        download_all(items, &opts).await?;
        for path in paths {
            if !exists(&path).await {
                missing.push(Path::new(&path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
            }
        }
        Ok(missing)
    })
    .await;
    let missing = match r {
        Ok(m) => m,
        Err(e) => {
            bus::send("toast", json!({ "type": "error", "title": tr!("Installation incomplète"), "message": tr!("L'instance « {0} » a été créée, mais des fichiers manquent. Supprimez-la, puis utilisez le code à nouveau.", label) }));
            return Err(e);
        }
    };
    let id3 = id.clone();
    tauri::async_runtime::spawn(async move {
        let _ = install_instance(&id3, Verify::Size).await;
    });
    Ok(json!({ "instance": get_instance(&id).await?, "missing": missing }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chemins_et_codes() {
        assert!(PATH_RE.is_match("mods/sodium-fabric-0.6.0.jar"));
        assert!(PATH_RE.is_match("Shaderpacks/BSL.ZIP"));
        assert!(!PATH_RE.is_match("mods/../evil.jar"));
        assert!(!PATH_RE.is_match("mods/a.jar.disabled"));
        assert!(!PATH_RE.is_match("config/a.jar"));
        assert_eq!(clean("k7rm-4xqp "), "K7RM4XQP");
        assert_eq!(slice_utf16("é".repeat(100).as_str(), 80).chars().count(), 80);
    }
}
