//! Modpacks : import/export Modrinth (.mrpack), import CurseForge (.zip), sauvegardes Lithavo (.zip), et mise à
//! jour non destructive des modpacks Modrinth.
use anyhow::{anyhow, Result};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use super::zip::{with_zip, ZipRead};
use super::{curseforge, modrinth};
use crate::core::downloader::{download_all, DlItem, DlOptions, DlProgress, ProgressFn, Verify};
use crate::instances::{create_instance, game_dir_of, get_config, get_instance, install_instance, instance_dir, load_instances, update_instance, write_instance_icon, CreateParams};
use crate::legacy::LEGACY_BACKUP_ENTRY;
use crate::net::{request, Opts};
use crate::tasks::{run_task, Task, TaskOpts, Update};
use crate::tr;
use crate::util::{bus, ensure_dir, exists, format_bytes, p, safe_join, sha1, sha1_file, to_json_pretty, truthy, vget, vstr};

const BACKUP_ENTRY: &str = "lithavo-instance.json";

fn loader_from_deps(deps: &Value) -> (String, Option<String>) {
    let s = |k: &str| deps[k].as_str().filter(|v| !v.is_empty()).map(String::from);
    if let Some(v) = s("fabric-loader") {
        return ("fabric".into(), Some(v));
    }
    if let Some(v) = s("quilt-loader") {
        return ("quilt".into(), Some(v));
    }
    if let Some(v) = s("neoforge") {
        return ("neoforge".into(), Some(v));
    }
    if let Some(v) = s("forge") {
        let lv = if v.contains('-') { v } else { format!("{}-{v}", vget(deps, "minecraft")) };
        return ("forge".into(), Some(lv));
    }
    ("vanilla".into(), None)
}

fn progress(task: &Arc<Task>, label: String) -> ProgressFn {
    let t = task.clone();
    Arc::new(move |p: &DlProgress| {
        let frac = if p.total_bytes > 0 { p.bytes as f64 / p.total_bytes as f64 } else if p.total > 0 { p.done as f64 / p.total as f64 } else { -1.0 };
        t.update(Update { progress: Some(frac), speed: Some(Some(p.speed)), detail: Some(tr!("{0} — {1}/{2} fichiers · {3}", label, p.done, p.total, format_bytes(p.bytes.max(0) as u64))), ..Default::default() });
    })
}

fn dl_opts(task: &Arc<Task>, label: String) -> DlOptions {
    DlOptions { cancel: Some(task.token().clone()), on_progress: Some(progress(task, label)), ..Default::default() }
}

fn file_sha1_sync(p: &Path) -> Option<String> {
    std::fs::read(p).ok().map(|b| sha1(&b))
}

/// Extrait un dossier d'overrides de l'archive dans le dossier de jeu ; `skip(rel, chemin)` écarte un fichier.
/// Renvoie les fichiers écrits (chemins relatifs).
fn extract_overrides(z: &mut ZipRead, prefix: &str, game_dir: &Path, skip: &dyn Fn(&str, &Path) -> bool) -> Result<Vec<String>> {
    let mut written = vec![];
    let start = format!("{prefix}/");
    for i in 0..z.len() {
        let Some((name, is_dir, _)) = z.entry_info(i) else { continue };
        if is_dir || !name.starts_with(&start) {
            continue;
        }
        let rel = &name[start.len()..];
        if rel.is_empty() {
            continue;
        }
        let target = safe_join(game_dir, rel)?;
        if skip(rel, &target) {
            continue;
        }
        z.extract_to(&name, &target)?;
        written.push(rel.to_string());
    }
    Ok(written)
}

async fn download_icon(id: &str, url: &str) {
    if url.is_empty() {
        return;
    }
    if let Ok(res) = request(url, &Opts::default().retries(1)).await {
        if res.status().is_success() {
            if let Ok(b) = res.bytes().await {
                let _ = write_instance_icon(id, &b).await;
            }
        }
    }
}

/// Fichiers du pack à télécharger, et empreinte de chacun (chemin relatif → SHA-1).
fn pack_file_items(index: &Value, game_dir: &Path) -> Result<(Vec<DlItem>, Map<String, Value>)> {
    let mut items = vec![];
    let mut record = Map::new();
    for f in index["files"].as_array().into_iter().flatten() {
        if f["env"]["client"].as_str() == Some("unsupported") {
            continue;
        }
        let rel = vstr(&f["path"]);
        let target = safe_join(game_dir, &rel)?;
        let downloads: Vec<String> = f["downloads"].as_array().into_iter().flatten().filter_map(|d| d.as_str().map(String::from)).collect();
        let Some(url) = downloads.first().filter(|u| !u.is_empty()) else { continue };
        let sha = vstr(&f["hashes"]["sha1"]);
        let mut it = DlItem::new(url.clone(), target, Some(sha.clone()).filter(|s| !s.is_empty()), f["fileSize"].as_u64());
        it.fallback = downloads[1..].to_vec();
        items.push(it);
        record.insert(rel.replace('\\', "/"), json!(sha));
    }
    Ok((items, record))
}

fn read_index(z: &mut ZipRead) -> Result<Value> {
    let t = z.read_text("modrinth.index.json").ok_or_else(|| anyhow!(tr!("Fichier .mrpack invalide (modrinth.index.json absent).")))?;
    Ok(serde_json::from_str(&t)?)
}

fn toast(kind: &str, title: String, message: String) {
    bus::send("toast", json!({ "type": kind, "title": title, "message": message }));
}

fn start_install(id: &str) {
    let id = id.to_string();
    tauri::async_runtime::spawn(async move {
        let _ = install_instance(&id, Verify::Size).await;
    });
}

/// Installe un fichier .mrpack dans une nouvelle instance. `link` : lien avec le projet Modrinth d'origine.
pub async fn install_mrpack(file: &Path, link: Option<Value>, name_override: Option<&str>) -> Result<Value> {
    let index = with_zip(file.to_path_buf(), |z| read_index(z)).await?;
    let mc = vstr(&index["dependencies"]["minecraft"]);
    if mc.is_empty() {
        return Err(anyhow!(tr!("Version de Minecraft absente du modpack.")));
    }
    let (loader, loader_version) = loader_from_deps(&index["dependencies"]);
    let link = link.unwrap_or_else(|| json!({}));
    let mut modpack = Map::new();
    modpack.insert("source".into(), json!(if truthy(&link["source"]) { vstr(&link["source"]) } else { "file".into() }));
    for (k, v) in link.as_object().into_iter().flatten() {
        modpack.insert(k.clone(), v.clone());
    }
    modpack.insert("name".into(), if truthy(&link["name"]) { link["name"].clone() } else { index["name"].clone() });
    modpack.insert("versionNumber".into(), if truthy(&link["versionNumber"]) { link["versionNumber"].clone() } else { index["versionId"].clone() });
    let pack_name = vstr(&index["name"]);
    let inst = create_instance(CreateParams {
        name: name_override.filter(|n| !n.is_empty()).map(String::from).unwrap_or_else(|| pack_name.clone()),
        game_version: mc,
        loader,
        loader_version,
        icon: None,
        modpack: Some(Value::Object(modpack)),
        install: false,
        extra: Map::new(),
    })
    .await?;
    let id = vstr(&inst["id"]);
    let (file, id2, icon) = (file.to_path_buf(), id.clone(), vstr(&link["iconUrl"]));
    let r = run_task(&tr!("Installation du modpack {0}", pack_name), TaskOpts { instance_id: Some(id.clone()), ..Default::default() }, move |task| async move {
        let game_dir = game_dir_of(&id2);
        let (items, mut record) = pack_file_items(&index, &game_dir)?;
        download_all(items, &dl_opts(&task, tr!("Mods du modpack"))).await?;
        task.update(Update { detail: Some(tr!("Extraction des fichiers de configuration")), progress: Some(-1.0), ..Default::default() });
        let gd = game_dir.clone();
        let written = with_zip(file, move |z| {
            let mut w = extract_overrides(z, "overrides", &gd, &|_, _| false)?;
            w.extend(extract_overrides(z, "client-overrides", &gd, &|_, _| false)?);
            Ok(w)
        })
        .await?;
        for rel in written {
            let h = sha1_file(&game_dir.join(&rel)).await?;
            record.insert(rel, json!(h));
        }
        let mut mp = get_config(&id2)?.get("modpack").cloned().unwrap_or(json!({}));
        mp["files"] = Value::Object(record);
        let mut patch = Map::new();
        patch.insert("modpack".into(), mp);
        update_instance(&id2, patch).await?;
        if !icon.is_empty() {
            download_icon(&id2, &icon).await;
        }
        Ok(())
    })
    .await;
    if let Err(e) = r {
        toast("error", tr!("Modpack incomplet"), tr!("L'instance « {0} » a été créée mais l'installation a échoué. Utilisez « Réparer » ou supprimez-la.", vget(&inst, "name")));
        return Err(e);
    }
    start_install(&id);
    get_instance(&id).await
}

/// Télécharge le .mrpack d'une version (la meilleure si `version_id` est absent).
async fn fetch_mrpack_version(project_id: &str, version_id: Option<&str>) -> Result<(Value, Value, PathBuf)> {
    let project = modrinth::get_project(project_id).await?;
    let version = match version_id {
        Some(v) => Some(modrinth::get_version(v).await?),
        None => modrinth::pick_best(&modrinth::get_versions(project_id, &[], &[]).await?),
    };
    let version = version.ok_or_else(|| anyhow!(tr!("Aucune version disponible pour ce modpack.")))?;
    let files = version["files"].as_array().cloned().unwrap_or_default();
    let is_pack = |f: &&Value| vget(f, "fileName").ends_with(".mrpack");
    let f = files.iter().find(|f| truthy(&f["primary"]) && is_pack(f)).or_else(|| files.iter().find(is_pack)).cloned();
    let f = f.filter(|f| truthy(&f["url"])).ok_or_else(|| anyhow!(tr!("Cette version ne contient pas de fichier .mrpack.")))?;
    let local = p::cache().join("modpacks").join(vstr(&f["fileName"]));
    download_all(vec![DlItem::new(vstr(&f["url"]), local.clone(), f["sha1"].as_str().map(String::from), f["size"].as_u64())], &DlOptions::default()).await?;
    Ok((project, version, local))
}

pub async fn install_modrinth_pack(project_id: &str, version_id: &str, name_override: Option<&str>) -> Result<Value> {
    let (pid, vid) = (project_id.to_string(), Some(version_id.to_string()).filter(|v| !v.is_empty()));
    let (project, version, local) = run_task(&tr!("Téléchargement du modpack"), TaskOpts::default(), move |_t| async move { fetch_mrpack_version(&pid, vid.as_deref()).await }).await?;
    let mut link = json!({
        "source": "modrinth",
        "projectId": project["id"],
        "versionId": version["id"],
        "name": project["title"],
        "versionNumber": version["versionNumber"],
    });
    if truthy(&project["iconUrl"]) {
        link["iconUrl"] = project["iconUrl"].clone();
    }
    install_mrpack(&local, Some(link), name_override).await
}

/// Mise à jour d'un modpack Modrinth : les fichiers du pack non modifiés sont remplacés, les fichiers modifiés et
/// les ajouts personnels de l'utilisateur sont conservés.
pub async fn update_modpack(instance_id: &str, version_id: Option<&str>) -> Result<Value> {
    let cfg = get_config(instance_id)?;
    let link = cfg.get("modpack").cloned().unwrap_or(Value::Null);
    if !truthy(&link["projectId"]) || link["source"].as_str() != Some("modrinth") {
        return Err(anyhow!(tr!("Cette instance n'est pas liée à un modpack Modrinth.")));
    }
    let (pid, vid) = (vstr(&link["projectId"]), version_id.map(String::from));
    let (_, version, local) = run_task(&tr!("Téléchargement de la mise à jour"), TaskOpts { instance_id: Some(instance_id.into()), ..Default::default() }, move |_t| async move { fetch_mrpack_version(&pid, vid.as_deref()).await }).await?;
    if version["id"] == link["versionId"] {
        return Ok(json!({ "kept": [], "updated": 0 }));
    }
    if crate::core::game::is_running(instance_id) {
        return Err(anyhow!(tr!("Fermez le jeu avant de mettre à jour le modpack.")));
    }
    // sauvegarde des mondes avant de toucher aux mods (réglage « Sauvegardes automatiques »)
    super::autobackup::auto_backup_worlds(instance_id, "before-update").await?;
    let index = with_zip(local.clone(), |z| read_index(z)).await?;
    let game_dir = game_dir_of(instance_id);
    let name = cfg.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let id = instance_id.to_string();
    let updated = index["files"].as_array().map(|a| a.len()).unwrap_or(0);
    let kept = run_task(&tr!("Mise à jour de {0} vers {1}", name, vget(&version, "versionNumber")), TaskOpts { instance_id: Some(id.clone()), ..Default::default() }, move |task| async move {
        let old: Map<String, Value> = link["files"].as_object().cloned().unwrap_or_default();
        let (items, mut record) = pack_file_items(&index, &game_dir)?;
        let mut kept: Vec<String> = vec![];
        // 1) retirer les anciens fichiers du pack non modifiés par l'utilisateur
        for (rel, sha) in &old {
            let full = safe_join(&game_dir, rel)?;
            if record.get(rel).is_some_and(|r| r == sha) {
                continue;
            }
            if !exists(&full).await {
                // désactivé par l'utilisateur ?
                if exists(&PathBuf::from(format!("{}.disabled", full.to_string_lossy()))).await {
                    kept.push(rel.clone());
                }
                continue;
            }
            if sha1_file(&full).await? == vstr(sha) {
                let _ = tokio::fs::remove_file(&full).await;
            } else {
                kept.push(rel.clone());
            }
        }
        // 2) télécharger les nouveaux fichiers (sauf ceux désactivés par l'utilisateur)
        let mut to_download = vec![];
        for it in items {
            if !exists(&PathBuf::from(format!("{}.disabled", it.path.to_string_lossy()))).await {
                to_download.push(it);
            }
        }
        download_all(to_download, &dl_opts(&task, tr!("Nouveaux fichiers"))).await?;
        // 3) overrides : un fichier de configuration modifié par l'utilisateur n'est pas écrasé
        let (gd, old2) = (game_dir.clone(), old.clone());
        let (written, skipped) = with_zip(local, move |z| {
            let skipped = std::cell::RefCell::new(vec![]);
            let skip = |rel: &str, full: &Path| -> bool {
                if !full.exists() {
                    return false;
                }
                let Some(prev) = old2.get(rel).and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else { return false };
                if file_sha1_sync(full).as_deref() == Some(prev) {
                    return false;
                }
                skipped.borrow_mut().push(rel.to_string());
                true
            };
            let mut w = extract_overrides(z, "overrides", &gd, &skip)?;
            w.extend(extract_overrides(z, "client-overrides", &gd, &skip)?);
            Ok((w, skipped.into_inner()))
        })
        .await?;
        kept.extend(skipped);
        for rel in written {
            let h = sha1_file(&game_dir.join(&rel)).await?;
            record.insert(rel, json!(h));
        }
        let (loader, loader_version) = loader_from_deps(&index["dependencies"]);
        let mut mp = link.clone();
        mp["versionId"] = version["id"].clone();
        mp["versionNumber"] = version["versionNumber"].clone();
        mp["files"] = Value::Object(record);
        let mut patch = Map::new();
        patch.insert("gameVersion".into(), index["dependencies"]["minecraft"].clone());
        patch.insert("loader".into(), json!(loader));
        patch.insert("loaderVersion".into(), loader_version.map(Value::String).unwrap_or(Value::Null));
        patch.insert("modpack".into(), mp);
        update_instance(&id, patch).await?;
        let mut seen = HashSet::new();
        kept.retain(|k| seen.insert(k.clone()));
        Ok(kept)
    })
    .await?;
    start_install(instance_id);
    Ok(json!({ "kept": kept, "updated": updated }))
}

// ------------------------------------------------------------ CurseForge

async fn install_curseforge_zip(file: &Path) -> Result<Value> {
    if !curseforge::has_key() {
        return Err(anyhow!(tr!("L'import de modpacks CurseForge nécessite une clé API CurseForge (Paramètres › Comptes & services).")));
    }
    let manifest: Value = with_zip(file.to_path_buf(), |z| Ok(z.read_text("manifest.json").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null))).await?;
    let mc = vstr(&manifest["minecraft"]["version"]);
    let loaders = manifest["minecraft"]["modLoaders"].as_array().cloned().unwrap_or_default();
    let primary = loaders.iter().find(|l| truthy(&l["primary"])).or(loaders.first()).cloned().unwrap_or(Value::Null);
    let (mut loader, mut loader_version) = ("vanilla".to_string(), None);
    if truthy(&primary["id"]) {
        let id = match &primary["id"] {
            Value::String(s) => s.clone(),
            v => v.to_string(),
        };
        let mut parts = id.splitn(2, '-');
        let kind = parts.next().unwrap_or("");
        let v = parts.next().unwrap_or("").to_string();
        match kind {
            "forge" => {
                loader = "forge".into();
                loader_version = Some(format!("{mc}-{v}"));
            }
            "neoforge" => {
                loader = "neoforge".into();
                loader_version = Some(if mc == "1.20.1" { format!("1.20.1-{v}") } else { v });
            }
            "fabric" | "quilt" => {
                loader = kind.into();
                loader_version = Some(v);
            }
            _ => {}
        }
    }
    let pack_name = vstr(&manifest["name"]);
    let mut modpack = json!({ "source": "curseforge" });
    if !manifest["name"].is_null() {
        modpack["name"] = manifest["name"].clone();
    }
    if !manifest["version"].is_null() {
        modpack["versionNumber"] = manifest["version"].clone();
    }
    let inst = create_instance(CreateParams {
        name: if pack_name.is_empty() { tr!("Modpack CurseForge") } else { pack_name.clone() },
        game_version: mc,
        loader,
        loader_version: loader_version.filter(|v| !v.is_empty()),
        icon: None,
        modpack: Some(modpack),
        install: false,
        extra: Map::new(),
    })
    .await?;
    let id = vstr(&inst["id"]);
    let (file, id2) = (file.to_path_buf(), id.clone());
    let manual = run_task(&tr!("Installation du modpack {0}", pack_name), TaskOpts { instance_id: Some(id.clone()), ..Default::default() }, move |task| async move {
        let game_dir = game_dir_of(&id2);
        let file_ids: Vec<u64> = manifest["files"].as_array().into_iter().flatten().filter_map(|f| f["fileID"].as_u64().or_else(|| f["fileID"].as_str().and_then(|s| s.parse().ok()))).collect();
        task.detail(tr!("Résolution des fichiers CurseForge"));
        let files = curseforge::get_files_by_ids(&file_ids).await?;
        let mut mod_ids: Vec<u64> = vec![];
        for f in &files {
            if let Some(m) = f["modId"].as_u64() {
                if !mod_ids.contains(&m) {
                    mod_ids.push(m);
                }
            }
        }
        let mods = curseforge::get_mods_by_ids(&mod_ids).await?;
        let class_of: HashMap<u64, u64> = mods.iter().filter_map(|m| Some((m["id"].as_u64()?, m["classId"].as_u64().unwrap_or(0)))).collect();
        let mut items = vec![];
        let mut manual: Vec<Value> = vec![];
        for f in &files {
            let mod_id = f["modId"].as_u64().unwrap_or(0);
            let dir = match class_of.get(&mod_id) {
                Some(12) => "resourcepacks",
                Some(6552) => "shaderpacks",
                _ => "mods",
            };
            let Some(url) = curseforge::file_download_url(f) else {
                let m = mods.iter().find(|x| x["id"].as_u64() == Some(mod_id));
                let title = m.map(|m| vstr(&m["name"])).filter(|s| !s.is_empty()).unwrap_or_else(|| vstr(&f["fileName"]));
                let site = m.map(|m| vstr(&m["links"]["websiteUrl"])).filter(|s| !s.is_empty()).unwrap_or_else(|| "https://www.curseforge.com".into());
                manual.push(json!({ "title": title, "url": format!("{site}/files/{}", f["id"]) }));
                continue;
            };
            let sha = f["hashes"].as_array().into_iter().flatten().find(|h| h["algo"].as_u64() == Some(1)).and_then(|h| h["value"].as_str().map(String::from));
            items.push(DlItem::new(url, safe_join(&game_dir, &format!("{dir}/{}", vstr(&f["fileName"])))?, sha, f["fileLength"].as_u64()));
        }
        download_all(items, &dl_opts(&task, tr!("Mods du modpack"))).await?;
        let overrides = if truthy(&manifest["overrides"]) { vstr(&manifest["overrides"]) } else { "overrides".into() };
        with_zip(file, move |z| extract_overrides(z, &overrides, &game_dir, &|_, _| false)).await?;
        Ok(manual)
    })
    .await?;
    if !manual.is_empty() {
        let titles: Vec<String> = manual.iter().map(|m| vstr(&m["title"])).collect();
        toast("warning", tr!("{0} fichier(s) à télécharger manuellement", manual.len()), tr!("Leurs auteurs interdisent le téléchargement par des launchers tiers. Placez-les dans le dossier mods : {0}", titles.join(", ")));
    }
    start_install(&id);
    get_instance(&id).await
}

// ------------------------------------------------------------ import générique

pub async fn import_archive(file: &Path) -> Result<Value> {
    let kind = with_zip(file.to_path_buf(), |z| {
        Ok(if z.has("modrinth.index.json") {
            "mrpack"
        } else if z.has(BACKUP_ENTRY) || z.has(LEGACY_BACKUP_ENTRY) {
            "lithavo"
        } else if z.has("manifest.json") {
            "curseforge"
        } else {
            ""
        })
    })
    .await?;
    match kind {
        "mrpack" => install_mrpack(file, None, None).await,
        "curseforge" => install_curseforge_zip(file).await,
        "lithavo" => import_lithavo_backup(file).await,
        _ => Err(anyhow!(tr!("Format non reconnu : utilisez un .mrpack (Modrinth), un modpack CurseForge (.zip) ou une exportation Lithavo."))),
    }
}

async fn import_lithavo_backup(file: &Path) -> Result<Value> {
    // les exportations faites sous l'ancien nom du launcher restent importables
    let (entry, cfg) = with_zip(file.to_path_buf(), |z| {
        let entry = if z.has(BACKUP_ENTRY) { BACKUP_ENTRY } else { LEGACY_BACKUP_ENTRY };
        let cfg: Value = serde_json::from_str(&z.read_text(entry).unwrap_or_default())?;
        Ok((entry, cfg))
    })
    .await?;
    let legacy_prefix = LEGACY_BACKUP_ENTRY.replace("instance.json", "");
    let inst = create_instance(CreateParams {
        name: vstr(&cfg["name"]),
        game_version: vstr(&cfg["gameVersion"]),
        loader: cfg["loader"].as_str().unwrap_or("vanilla").to_string(),
        loader_version: cfg["loaderVersion"].as_str().filter(|s| !s.is_empty()).map(String::from),
        icon: None,
        modpack: cfg.get("modpack").filter(|m| !m.is_null()).cloned(),
        install: false,
        extra: Map::new(),
    })
    .await?;
    let id = vstr(&inst["id"]);
    let (file, id2, lp) = (file.to_path_buf(), id.clone(), legacy_prefix.clone());
    run_task(&tr!("Import de {0}", vget(&cfg, "name")), TaskOpts { instance_id: Some(id.clone()), ..Default::default() }, move |_t| async move {
        let dir = instance_dir(&id2);
        with_zip(file, move |z| {
            for i in 0..z.len() {
                let Some((name, is_dir, _)) = z.entry_info(i) else { continue };
                if is_dir || name == entry {
                    continue;
                }
                // fichiers internes de l'ancien nom (notes, profils…) : repris sous le nouveau nom
                let stripped = name.strip_prefix('.').unwrap_or(&name);
                let target_name = if stripped.starts_with(&lp) { name.replacen(&lp, "lithavo-", 1) } else { name.clone() };
                z.extract_to(&name, &safe_join(&dir, &target_name)?)?;
            }
            Ok(())
        })
        .await
    })
    .await?;
    let mut keep = cfg.as_object().cloned().unwrap_or_default();
    for k in ["id", "created", "playTime", "launchCount", "lastPlayed", "installed", "versionId"] {
        keep.remove(k);
    }
    let legacy_overlay = format!("{}Overlay", &legacy_prefix[..legacy_prefix.len() - 1]);
    if let Some(v) = keep.remove(&legacy_overlay) {
        if keep.get("lithavoOverlay").is_none_or(|x| x.is_null()) {
            keep.insert("lithavoOverlay".into(), v);
        }
    }
    let icon = if exists(&instance_dir(&id).join("icon.png")).await { json!("file") } else { cfg["icon"].clone() };
    keep.insert("icon".into(), icon);
    update_instance(&id, keep).await?;
    load_instances().await?;
    start_install(&id);
    get_instance(&id).await
}

// ------------------------------------------------------------ export

fn walk(dir: &Path, base: &Path, out: &mut Vec<String>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let full = e.path();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            walk(&full, base, out);
        } else if ft.is_file() {
            if let Ok(rel) = full.strip_prefix(base) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
}

/// Éléments de premier niveau du dossier de jeu (pour choisir quoi exporter).
pub async fn exportable_entries(id: &str) -> Vec<Value> {
    let gd = game_dir_of(id);
    const SKIP: &[&str] = &["logs", "crash-reports", ".fabric", ".mixin.out", "natives", "quickPlay", "debug", "downloads", ".cache"];
    const DEFAULT: &[&str] = &["mods", "config", "resourcepacks", "shaderpacks", "options.txt", "kubejs", "defaultconfigs"];
    let mut out = vec![];
    let Ok(mut rd) = tokio::fs::read_dir(&gd).await else { return out };
    while let Ok(Some(e)) = rd.next_entry().await {
        let name = e.file_name().to_string_lossy().into_owned();
        if SKIP.contains(&name.as_str()) || name.ends_with(".log") {
            continue;
        }
        let dir = e.file_type().await.map(|t| t.is_dir()).unwrap_or(false);
        out.push(json!({ "name": name, "dir": dir, "default": DEFAULT.contains(&name.as_str()) }));
    }
    out
}

/// Archive écrite en flux, entrée par entrée.
struct ZipOut {
    w: zip::ZipWriter<std::fs::File>,
}

impl ZipOut {
    fn create(path: &Path) -> Result<ZipOut> {
        if let Some(d) = path.parent() {
            std::fs::create_dir_all(d)?;
        }
        Ok(ZipOut { w: zip::ZipWriter::new(std::fs::File::create(path)?) })
    }
    fn opts(size: u64) -> zip::write::SimpleFileOptions {
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(size >= u32::MAX as u64)
    }
    fn add_bytes(&mut self, name: &str, data: &[u8]) -> Result<()> {
        self.w.start_file(name, Self::opts(data.len() as u64))?;
        self.w.write_all(data)?;
        Ok(())
    }
    fn add_file(&mut self, name: &str, src: &Path) -> Result<()> {
        let mut f = std::fs::File::open(src)?;
        let size = f.metadata()?.len();
        self.w.start_file(name, Self::opts(size))?;
        std::io::copy(&mut f, &mut self.w)?;
        Ok(())
    }
    fn finish(self) -> Result<()> {
        self.w.finish()?;
        Ok(())
    }
}

/// Exporte une instance (options de l'interface : format « mrpack » ou « zip », target, includes,
/// versionNumber?, summary?).
pub async fn export_instance(id: &str, opts: &Value) -> Result<String> {
    let cfg = get_config(id)?;
    let gd = game_dir_of(id);
    let name = cfg.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let (id, opts) = (id.to_string(), opts.clone());
    run_task(&tr!("Exportation de {0}", name), TaskOpts { instance_id: Some(id.clone()), ..Default::default() }, move |task| async move {
        let target = PathBuf::from(vstr(&opts["target"]));
        let mut files: Vec<String> = vec![];
        for inc in opts["includes"].as_array().into_iter().flatten().filter_map(|v| v.as_str()) {
            let full = safe_join(&gd, inc)?;
            let Ok(st) = tokio::fs::metadata(&full).await else { continue };
            if st.is_dir() {
                let (f2, gd2) = (full.clone(), gd.clone());
                files.extend(tokio::task::spawn_blocking(move || {
                    let mut v = vec![];
                    walk(&f2, &gd2, &mut v);
                    v
                })
                .await?);
            } else {
                files.push(inc.to_string());
            }
        }
        let tmp = PathBuf::from(format!("{}.tmp-{}", target.to_string_lossy(), std::process::id()));
        if opts["format"].as_str() == Some("zip") {
            let icon = instance_dir(&id).join("icon.png");
            let has_icon = exists(&icon).await;
            let cfg_json = to_json_pretty(&Value::Object(cfg));
            let (t, gd2, tmp2) = (task.clone(), gd.clone(), tmp.clone());
            tokio::task::spawn_blocking(move || -> Result<()> {
                let mut z = ZipOut::create(&tmp2)?;
                z.add_bytes(BACKUP_ENTRY, cfg_json.as_bytes())?;
                if has_icon {
                    z.add_file("icon.png", &icon)?;
                }
                for (n, rel) in files.iter().enumerate() {
                    t.check()?;
                    if n % 50 == 0 {
                        t.update(Update { progress: Some((n + 1) as f64 / files.len() as f64), detail: Some(rel.clone()), ..Default::default() });
                    }
                    z.add_file(&format!(".minecraft/{rel}"), &gd2.join(rel))?;
                }
                t.update(Update { detail: Some(tr!("Écriture de l'archive")), progress: Some(-1.0), ..Default::default() });
                z.finish()
            })
            .await?
            .map_err(|e| {
                let _ = std::fs::remove_file(&tmp);
                e
            })?;
        } else {
            // .mrpack : les fichiers connus de Modrinth sont référencés, le reste va dans overrides/
            task.detail(tr!("Identification des fichiers sur Modrinth"));
            let mut hashes: HashMap<String, String> = HashMap::new();
            for f in &files {
                let parts: Vec<&str> = f.split('/').collect();
                let l = f.to_lowercase();
                if parts.len() == 2 && ["mods", "resourcepacks", "shaderpacks"].contains(&parts[0]) && (l.ends_with(".jar") || l.ends_with(".zip")) {
                    hashes.insert(f.clone(), sha1_file(&gd.join(f)).await?);
                }
            }
            let mut unique: Vec<String> = hashes.values().cloned().collect();
            unique.sort();
            unique.dedup();
            let known = modrinth::versions_from_hashes(&unique).await.unwrap_or(json!({}));
            let mut index_files = vec![];
            let mut overrides = vec![];
            for rel in &files {
                let sha = hashes.get(rel);
                let vf = sha.and_then(|s| known[s.as_str()]["files"].as_array().and_then(|fs| fs.iter().find(|x| x["hashes"]["sha1"].as_str() == Some(s.as_str())).cloned()));
                match (sha, vf) {
                    (Some(s), Some(vf)) => {
                        let mut entry = json!({
                            "path": rel,
                            "hashes": { "sha1": s },
                            "env": { "client": "required", "server": "required" },
                            "downloads": [vf["url"]],
                        });
                        if !vf["hashes"]["sha512"].is_null() {
                            entry["hashes"]["sha512"] = vf["hashes"]["sha512"].clone();
                        }
                        if !vf["size"].is_null() {
                            entry["fileSize"] = vf["size"].clone();
                        }
                        index_files.push(entry);
                    }
                    _ => overrides.push(rel.clone()),
                }
            }
            let s = |k: &str| cfg.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let (gv, loader, lv) = (s("gameVersion"), s("loader"), s("loaderVersion"));
            let mut deps = Map::new();
            deps.insert("minecraft".into(), json!(gv));
            match loader.as_str() {
                "fabric" => deps.insert("fabric-loader".into(), json!(lv)),
                "quilt" => deps.insert("quilt-loader".into(), json!(lv)),
                "forge" => deps.insert("forge".into(), json!(lv.replacen(&format!("{gv}-"), "", 1))),
                "neoforge" => deps.insert("neoforge".into(), json!(lv)),
                _ => None,
            };
            let mut index = json!({
                "formatVersion": 1,
                "game": "minecraft",
                "versionId": if truthy(&opts["versionNumber"]) { vstr(&opts["versionNumber"]) } else { "1.0.0".into() },
                "name": name,
            });
            if !opts["summary"].is_null() {
                index["summary"] = opts["summary"].clone();
            }
            index["files"] = json!(index_files);
            index["dependencies"] = Value::Object(deps);
            let (t, gd2, tmp2) = (task.clone(), gd.clone(), tmp.clone());
            let total = files.len();
            tokio::task::spawn_blocking(move || -> Result<()> {
                let mut z = ZipOut::create(&tmp2)?;
                for (n, rel) in overrides.iter().enumerate() {
                    t.check()?;
                    if n % 50 == 0 {
                        t.update(Update { progress: Some((n + 1) as f64 / total.max(1) as f64), detail: Some(rel.clone()), ..Default::default() });
                    }
                    z.add_file(&format!("overrides/{rel}"), &gd2.join(rel))?;
                }
                z.add_bytes("modrinth.index.json", to_json_pretty(&index).as_bytes())?;
                t.update(Update { detail: Some(tr!("Écriture de l'archive")), progress: Some(-1.0), ..Default::default() });
                z.finish()
            })
            .await?
            .map_err(|e| {
                let _ = std::fs::remove_file(&tmp);
                e
            })?;
        }
        if let Some(d) = target.parent() {
            ensure_dir(d).await?;
        }
        let _ = tokio::fs::remove_file(&target).await;
        if let Err(e) = tokio::fs::rename(&tmp, &target).await {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(e.into());
        }
        Ok(target.to_string_lossy().into_owned())
    })
    .await
}

/// Contenu de modrinth.index.json d'un .mrpack (None s'il est absent).
pub async fn read_mrpack_info(file: &Path) -> Result<Option<Value>> {
    with_zip(file.to_path_buf(), |z| Ok(z.read_text("modrinth.index.json").and_then(|t| serde_json::from_str(&t).ok()))).await
}
