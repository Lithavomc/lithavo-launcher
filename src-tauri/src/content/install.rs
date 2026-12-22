//! Installation de contenu (mods, packs de ressources, shaders) dans une instance, avec vérification de
//! compatibilité et résolution des dépendances obligatoires.
use anyhow::{anyhow, Result};
use futures_util::future::{BoxFuture, FutureExt};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use super::history::{Batch, Replacement};
use super::local::{base_name, content_dir, list_content};
use super::{curseforge, modrinth};
use crate::core::downloader::{download_all, DlItem, DlOptions, DlProgress, Verify};
use crate::instances::get_config;
use crate::tasks::{run_task, Task, TaskOpts, Update};
use crate::tr;
use crate::util::{ensure_dir, exists, format_bytes, truthy, vget, vstr};

pub fn kind_for(kind: &str) -> &'static str {
    match kind {
        "resourcepack" => "resourcepacks",
        "shader" => "shaderpacks",
        _ => "mods",
    }
}

fn primary_file(v: &Value) -> Option<Value> {
    let files = v["files"].as_array()?;
    files.iter().find(|f| truthy(&f["primary"])).or(files.first()).cloned()
}

fn dl_item(f: &Value, target: PathBuf) -> DlItem {
    DlItem::new(vstr(&f["url"]), target, f["sha1"].as_str().map(String::from), f["size"].as_u64())
}

async fn download_version_file(task: &Arc<Task>, v: &Value, dir: &Path) -> Result<Option<String>> {
    let f = primary_file(v).ok_or_else(|| anyhow!(tr!("Aucun fichier dans la version {0}", vget(v, "versionNumber"))))?;
    if !truthy(&f["url"]) {
        return Ok(None);
    }
    let file_name = vstr(&f["fileName"]);
    let name = Path::new(&file_name).file_name().map(|n| n.to_os_string()).unwrap_or_default();
    let (t, fname) = (task.clone(), file_name.clone());
    let opts = DlOptions {
        cancel: Some(task.token().clone()),
        on_progress: Some(Arc::new(move |p: &DlProgress| {
            if p.total_bytes > 0 {
                t.update(Update { progress: Some(p.bytes as f64 / p.total_bytes as f64), speed: Some(Some(p.speed)), detail: Some(format!("{fname} · {}", format_bytes(p.bytes.max(0) as u64))), ..Default::default() });
            }
        })),
        ..Default::default()
    };
    download_all(vec![dl_item(&f, dir.join(name))], &opts).await?;
    Ok(Some(file_name))
}

/// Nom affiché d'un élément installé.
fn item_name(it: &Value) -> String {
    [&it["project"]["title"], &it["name"], &it["fileName"]].into_iter().find(|v| truthy(v)).map(vstr).unwrap_or_default()
}

/// Range les autres fichiers du même projet (remplacement de version) : ils peuvent être remis plus tard.
async fn replace_other_versions(c: &Ctx, project_id: &str, keep: &str, new_version: &str) -> Result<()> {
    for it in list_content(&c.instance_id, c.kind, false).await? {
        if it["project"]["id"].as_str() == Some(project_id) && base_name(vget(&it, "fileName")) != keep {
            let r = Replacement { name: item_name(&it), old_file: vstr(&it["fileName"]), old_version: vstr(&it["version"]), new_file: keep.to_string(), new_version: new_version.to_string() };
            if let Err(e) = c.batch.set_aside(r, false).await {
                // l'ancien fichier est bloqué (jeu ouvert) : deux versions du même mod empêcheraient le jeu de démarrer
                let _ = tokio::fs::remove_file(c.dir.join(keep)).await;
                return Err(e);
            }
        }
    }
    Ok(())
}

struct Ctx {
    task: Arc<Task>,
    instance_id: String,
    ty: String,
    kind: &'static str,
    dir: PathBuf,
    loader: String,
    game_version: String,
    loaders: Vec<String>,
    visited: HashSet<String>,
    installed_projects: HashSet<String>,
    installed: Vec<String>,
    skipped: Vec<String>,
    manual: Vec<Value>,
    batch: Batch,
}

fn modrinth_one(c: &mut Ctx, project_id: String, version_id: Option<String>, depth: u32) -> BoxFuture<'_, Result<()>> {
    async move {
        if !c.visited.insert(project_id.clone()) {
            return Ok(());
        }
        let v = match &version_id {
            Some(vid) => Some(modrinth::get_version(vid).await?),
            None => {
                let loaders = if c.ty == "mod" { c.loaders.clone() } else { vec![] };
                let list = modrinth::get_versions(&project_id, &loaders, std::slice::from_ref(&c.game_version)).await?;
                modrinth::pick_best(&list)
            }
        };
        let Some(v) = v else {
            if depth == 0 {
                let l = if c.loader != "vanilla" { format!(" ({})", c.loader) } else { String::new() };
                return Err(anyhow!(tr!("Aucune version compatible avec Minecraft {0}{1}.", c.game_version, l)));
            }
            c.skipped.push(project_id);
            return Ok(());
        };
        let vloaders: Vec<String> = v["loaders"].as_array().into_iter().flatten().filter_map(|l| l.as_str().map(String::from)).collect();
        if depth == 0 && c.ty == "mod" && !vloaders.is_empty() && !vloaders.iter().any(|l| c.loaders.contains(l)) {
            return Err(anyhow!(tr!("Cette version est prévue pour {0}, pas pour {1}.", vloaders.join(", "), c.loader)));
        }
        if depth > 0 && c.installed_projects.contains(&project_id) {
            c.skipped.push(project_id);
            return Ok(());
        }
        c.task.detail(if truthy(&v["name"]) { vstr(&v["name"]) } else { vstr(&v["versionNumber"]) });
        if let Some(file_name) = download_version_file(&c.task, &v, &c.dir).await? {
            c.installed.push(file_name.clone());
            replace_other_versions(c, &project_id, &file_name, vget(&v, "versionNumber")).await?;
            c.installed_projects.insert(project_id.clone());
        }
        // dépendances obligatoires
        for d in v["dependencies"].as_array().cloned().unwrap_or_default() {
            if vget(&d, "type") != "required" {
                continue;
            }
            let dep_version = d["versionId"].as_str().map(String::from);
            let mut dep_project = d["projectId"].as_str().map(String::from);
            if dep_project.is_none() {
                if let Some(vid) = &dep_version {
                    dep_project = modrinth::get_version(vid).await?["projectId"].as_str().map(String::from);
                }
            }
            if let Some(p) = dep_project {
                modrinth_one(&mut *c, p, dep_version, depth + 1).await?;
            }
        }
        Ok(())
    }
    .boxed()
}

fn curseforge_one(c: &mut Ctx, mod_id: String, file_id: Option<String>, depth: u32) -> BoxFuture<'_, Result<()>> {
    async move {
        if !c.visited.insert(mod_id.clone()) {
            return Ok(());
        }
        let loader = (c.ty == "mod").then(|| c.loader.clone());
        let files = curseforge::get_files(&mod_id, Some(&c.game_version), loader.as_deref()).await?;
        let v = match &file_id {
            Some(fid) => files.iter().find(|f| vget(f, "id") == fid).cloned(),
            None => modrinth::pick_best(&files),
        };
        let Some(v) = v else {
            if depth == 0 {
                return Err(anyhow!(tr!("Aucun fichier compatible avec Minecraft {0}.", c.game_version)));
            }
            return Ok(());
        };
        let f = v["files"][0].clone();
        let file_name = vstr(&f["fileName"]);
        if !truthy(&f["url"]) {
            let m = curseforge::get_mods_by_ids(&[mod_id.parse().unwrap_or(0)]).await?.into_iter().next().unwrap_or(Value::Null);
            let title = if truthy(&m["name"]) { vstr(&m["name"]) } else { file_name.clone() };
            let site = if truthy(&m["links"]["websiteUrl"]) { vstr(&m["links"]["websiteUrl"]) } else { "https://www.curseforge.com".into() };
            c.manual.push(json!({ "title": title, "url": format!("{site}/files/{}", vget(&v, "id")) }));
            return Ok(());
        }
        if exists(&c.dir.join(&file_name)).await {
            c.skipped.push(file_name);
        } else {
            download_version_file(&c.task, &v, &c.dir).await?;
            c.installed.push(file_name);
        }
        for d in v["dependencies"].as_array().cloned().unwrap_or_default() {
            if vget(&d, "type") == "required" && truthy(&d["projectId"]) {
                curseforge_one(&mut *c, vstr(&d["projectId"]), None, depth + 1).await?;
            }
        }
        Ok(())
    }
    .boxed()
}

/// Installe un projet (requête de l'interface : instanceId, source, projectId, versionId?, type, title?).
pub async fn install_content(req: &Value) -> Result<Value> {
    let instance_id = vstr(&req["instanceId"]);
    let cfg = get_config(&instance_id)?;
    let ty = req["type"].as_str().unwrap_or("mod").to_string();
    let kind = kind_for(&ty);
    let dir = content_dir(&instance_id, kind);
    ensure_dir(&dir).await?;
    let name = cfg.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let title = if truthy(&req["title"]) { vstr(&req["title"]) } else { "contenu".into() };
    let req = req.clone();
    run_task(&tr!("Installation de {0} dans {1}", title, name), TaskOpts { instance_id: Some(instance_id.clone()), ..Default::default() }, move |task| async move {
        let loader = cfg.get("loader").and_then(|v| v.as_str()).unwrap_or("vanilla").to_string();
        let game_version = cfg.get("gameVersion").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let existing = list_content(&instance_id, kind, true).await?;
        let installed_projects: HashSet<String> = existing.iter().filter_map(|e| e["project"]["id"].as_str().filter(|s| !s.is_empty()).map(String::from)).collect();
        let loaders = modrinth::compatible_loaders(&loader, &ty, Some(&game_version));
        if ty == "mod" && loader == "vanilla" {
            return Err(anyhow!(tr!("Les mods nécessitent un loader (Fabric, Forge, NeoForge ou Quilt). Changez le loader de l'instance dans ses paramètres.")));
        }
        let batch = Batch::new(&instance_id, kind, "install");
        let mut c = Ctx { task, batch, instance_id, ty, kind, dir, loader, game_version, loaders, visited: HashSet::new(), installed_projects, installed: vec![], skipped: vec![], manual: vec![] };
        let project = vstr(&req["projectId"]);
        let version = req["versionId"].as_str().filter(|s| !s.is_empty()).map(String::from);
        if req["source"].as_str() == Some("modrinth") {
            modrinth_one(&mut c, project, version, 0).await?;
        } else {
            curseforge_one(&mut c, project, version, 0).await?;
        }
        Ok(json!({ "installed": c.installed, "skipped": c.skipped, "manual": c.manual }))
    })
    .await
}

/// Met à jour les fichiers indiqués vers la dernière version compatible (Modrinth).
pub async fn update_content(instance_id: &str, kind: &str, updates: Vec<Value>) -> Result<usize> {
    replace_content(instance_id, kind, updates, "update").await
}

/// Remplace des fichiers par la version Modrinth indiquée ; les anciens sont gardés (voir history.rs).
pub async fn replace_content(instance_id: &str, kind: &str, updates: Vec<Value>, reason: &'static str) -> Result<usize> {
    let cfg = get_config(instance_id)?;
    let name = cfg.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let (id, kind) = (instance_id.to_string(), kind.to_string());
    run_task(&tr!("Mise à jour de {0} élément(s) — {1}", updates.len(), name), TaskOpts { instance_id: Some(id.clone()), ..Default::default() }, move |task| async move {
        let dir = content_dir(&id, &kind);
        let total = updates.len();
        let batch = Batch::new(&id, &kind, reason);
        let installed = list_content(&id, &kind, false).await?;
        let mut n = 0;
        for u in &updates {
            let file_name = vstr(&u["fileName"]);
            task.update(Update { progress: Some(n as f64 / total as f64), detail: Some(file_name.clone()), ..Default::default() });
            let v = modrinth::get_version(vget(u, "versionId")).await?;
            let f = primary_file(&v).ok_or_else(|| anyhow!(tr!("Aucun fichier dans la version {0}", vget(&v, "versionNumber"))))?;
            let was_disabled = file_name.ends_with(".disabled");
            let new_name = Path::new(vget(&f, "fileName")).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let new_file = format!("{new_name}{}", if was_disabled { ".disabled" } else { "" });
            let target = dir.join(&new_file);
            let it = installed.iter().find(|i| vget(i, "fileName") == file_name).cloned().unwrap_or_else(|| json!({ "fileName": file_name }));
            let same_file = dir.join(&file_name) == target;
            let r = Replacement { name: item_name(&it), old_file: file_name.clone(), old_version: vstr(&it["version"]), new_file, new_version: vstr(&v["versionNumber"]) };
            // empreinte vérifiée : la nouvelle version peut avoir le même nom et la même taille que l'ancienne
            let opts = DlOptions { cancel: Some(task.token().clone()), verify: Verify::Hash, ..Default::default() };
            if same_file {
                batch.set_aside(r, true).await?;
                download_all(vec![dl_item(&f, target)], &opts).await?;
            } else {
                download_all(vec![dl_item(&f, target.clone())], &opts).await?;
                if let Err(e) = batch.set_aside(r, false).await {
                    let _ = tokio::fs::remove_file(&target).await;
                    return Err(e);
                }
            }
            n += 1;
        }
        Ok(n)
    })
    .await
}
