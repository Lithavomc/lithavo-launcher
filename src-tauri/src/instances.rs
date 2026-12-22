//! Instances : création, modification, installation, lancement. La configuration de chaque instance
//! (instance.json) est gardée telle quelle (objet JSON) : les champs inconnus de cette version sont conservés.
use anyhow::{anyhow, Result};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};

use crate::core::downloader::{DlOptions, DlProgress, Verify};
use crate::core::game::{is_running, start_game, ExitInfo, StartOptions};
use crate::core::install::{install_version, InstallOptions, InstalledVersion};
use crate::core::java::{detect_java, java_exe, probe_java_path};
use crate::core::launch::{build_launch_command, split_args, LaunchSpec, Resolution};
use crate::net::APP_VERSION;
use crate::settings;
use crate::tasks::{run_task, Task, TaskOpts, Update};
use crate::tr;
use crate::util::*;

static CACHE: LazyLock<Mutex<HashMap<String, Map<String, Value>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
/// ordre de lecture (pour une liste stable)
static ORDER: LazyLock<Mutex<Vec<String>>> = LazyLock::new(|| Mutex::new(vec![]));

pub fn instance_dir(id: &str) -> PathBuf {
    p::instances().join(id)
}

pub fn game_dir_of(id: &str) -> PathBuf {
    p::instances().join(id).join(".minecraft")
}

/// Adresse servie par le protocole interne pour un fichier du dossier de données.
pub fn file_url(abs: &Path, bust: Option<f64>) -> String {
    let rel = abs.strip_prefix(p::root()).unwrap_or(abs);
    let parts: Vec<String> = rel.components().map(|c| crate::net::encode_uri_component(&c.as_os_str().to_string_lossy())).collect();
    let q = bust.map(|b| format!("?v={}", b.round() as i64)).unwrap_or_default();
    format!("{}{}{q}", crate::bridge::FILE_URL_PREFIX, parts.join("/"))
}

fn s<'a>(c: &'a Map<String, Value>, k: &str) -> &'a str {
    c.get(k).and_then(|v| v.as_str()).unwrap_or("")
}

fn n(c: &Map<String, Value>, k: &str) -> f64 {
    c.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0)
}

pub async fn to_view(cfg: &Map<String, Value>) -> Value {
    let id = s(cfg, "id").to_string();
    let dir = instance_dir(&id);
    let mut v = cfg.clone();
    let icon = s(cfg, "icon");
    let mut icon_url = None;
    if icon == "file" {
        if let Ok(m) = tokio::fs::metadata(dir.join("icon.png")).await {
            icon_url = Some(file_url(&dir.join("icon.png"), Some(mtime_ms(&m))));
        }
    } else if icon.starts_with("https://") {
        icon_url = Some(icon.to_string());
    }
    v.insert("path".into(), json!(dir));
    v.insert("gameDir".into(), json!(game_dir_of(&id)));
    if let Some(u) = icon_url {
        v.insert("iconUrl".into(), json!(u));
    }
    v.insert("running".into(), json!(is_running(&id)));
    Value::Object(v)
}

pub async fn load_instances() -> Result<()> {
    let mut found = vec![];
    ensure_dir(&p::instances()).await?;
    let mut rd = tokio::fs::read_dir(p::instances()).await?;
    while let Some(e) = rd.next_entry().await? {
        if !e.file_type().await.map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let name = e.file_name().to_string_lossy().to_string();
        let Ok(Value::Object(mut cfg)) = read_json::<Value>(&e.path().join("instance.json")).await else { continue };
        if s(&cfg, "gameVersion").is_empty() {
            continue;
        }
        cfg.insert("id".into(), json!(name));
        if n(&cfg, "playTime") == 0.0 {
            cfg.insert("playTime".into(), json!(0));
        }
        if n(&cfg, "launchCount") == 0.0 {
            cfg.insert("launchCount".into(), json!(0));
        }
        found.push((name, cfg));
    }
    found.sort_by(|a, b| a.0.cmp(&b.0));
    let mut cache = CACHE.lock().unwrap();
    let mut order = ORDER.lock().unwrap();
    cache.clear();
    order.clear();
    for (k, v) in found {
        order.push(k.clone());
        cache.insert(k, v);
    }
    Ok(())
}

pub fn all_configs() -> Vec<Map<String, Value>> {
    let cache = CACHE.lock().unwrap();
    ORDER.lock().unwrap().iter().filter_map(|k| cache.get(k).cloned()).collect()
}

pub async fn list_instances() -> Vec<Value> {
    let mut out = vec![];
    for c in all_configs() {
        out.push(to_view(&c).await);
    }
    out
}

pub fn get_config(id: &str) -> Result<Map<String, Value>> {
    CACHE.lock().unwrap().get(id).cloned().ok_or_else(|| anyhow!(tr!("Instance introuvable")))
}

pub fn has(id: &str) -> bool {
    CACHE.lock().unwrap().contains_key(id)
}

pub async fn get_instance(id: &str) -> Result<Value> {
    Ok(to_view(&get_config(id)?).await)
}

pub async fn save(cfg: Map<String, Value>) -> Result<()> {
    let id = s(&cfg, "id").to_string();
    {
        let mut cache = CACHE.lock().unwrap();
        if !cache.contains_key(&id) {
            ORDER.lock().unwrap().push(id.clone());
        }
        cache.insert(id.clone(), cfg.clone());
    }
    write_json(&instance_dir(&id).join("instance.json"), &Value::Object(cfg.clone()), true).await?;
    bus::emit("instance", to_view(&cfg).await);
    Ok(())
}

/// Enregistre quelques champs dans la configuration la plus récente de l'instance (une installation ou un lancement
/// travaille sur la copie lue au départ). Avec same_version, rien n'est enregistré si la version ou le loader ont
/// changé depuis.
pub async fn commit(cfg: &Map<String, Value>, fields: Map<String, Value>, same_version: bool) -> Result<()> {
    let id = s(cfg, "id");
    let Some(mut cur) = CACHE.lock().unwrap().get(id).cloned() else { return Ok(()) };
    if same_version && ["gameVersion", "loader", "loaderVersion"].iter().any(|k| cur.get(*k) != cfg.get(*k)) {
        return Ok(());
    }
    for (k, v) in fields {
        if v.is_null() {
            cur.remove(&k);
        } else {
            cur.insert(k, v);
        }
    }
    save(cur).await
}

/// Modifie la configuration la plus récente d'une instance.
pub async fn patch(id: &str, f: impl FnOnce(&mut Map<String, Value>)) -> Result<Value> {
    let mut cfg = get_config(id)?;
    f(&mut cfg);
    save(cfg.clone()).await?;
    Ok(to_view(&cfg).await)
}

async fn unique_id(name: &str) -> String {
    let base = slugify(name);
    let mut id = base.clone();
    let mut k = 2;
    while has(&id) || exists(&instance_dir(&id)).await {
        id = format!("{base}-{k}");
        k += 1;
    }
    id
}

/// Nom d'affichage unique : « Nom », « Nom (2) », « Nom (3) »…
pub fn unique_name(base: &str) -> String {
    let taken: std::collections::HashSet<String> = all_configs().iter().map(|c| s(c, "name").to_lowercase()).collect();
    if !taken.contains(&base.to_lowercase()) {
        return base.to_string();
    }
    let mut k = 2;
    loop {
        let candidate = format!("{base} ({k})");
        if !taken.contains(&candidate.to_lowercase()) {
            return candidate;
        }
        k += 1;
    }
}

pub struct CreateParams {
    pub name: String,
    pub game_version: String,
    pub loader: String,
    pub loader_version: Option<String>,
    pub icon: Option<String>,
    pub modpack: Option<Value>,
    pub install: bool,
    pub extra: Map<String, Value>,
}

impl CreateParams {
    pub fn from_value(v: &Value) -> CreateParams {
        CreateParams {
            name: vstr(&v["name"]),
            game_version: vstr(&v["gameVersion"]),
            loader: v["loader"].as_str().unwrap_or("vanilla").to_string(),
            loader_version: v["loaderVersion"].as_str().filter(|x| !x.is_empty()).map(String::from),
            icon: v["icon"].as_str().map(String::from),
            modpack: v.get("modpack").filter(|m| !m.is_null()).cloned(),
            install: v.get("install") != Some(&Value::Bool(false)),
            extra: Map::new(),
        }
    }
}

pub async fn create_instance(p: CreateParams) -> Result<Value> {
    let trimmed = p.name.trim();
    let name = unique_name(&if trimmed.is_empty() { tr!("Minecraft {0}", p.game_version) } else { trimmed.to_string() });
    let id = unique_id(&name).await;
    let mut loader_version = p.loader_version.clone();
    if p.loader != "vanilla" && loader_version.is_none() {
        loader_version = crate::loaders::resolve_default_loader_version(&p.loader, &p.game_version).await?;
    }
    let mut cfg = Map::new();
    cfg.insert("id".into(), json!(id));
    cfg.insert("name".into(), json!(name));
    if let Some(i) = &p.icon {
        cfg.insert("icon".into(), json!(i));
    }
    cfg.insert("gameVersion".into(), json!(p.game_version));
    cfg.insert("loader".into(), json!(p.loader));
    if let Some(lv) = &loader_version {
        cfg.insert("loaderVersion".into(), json!(lv));
    }
    cfg.insert("created".into(), json!(now_ms()));
    cfg.insert("playTime".into(), json!(0));
    cfg.insert("launchCount".into(), json!(0));
    if let Some(m) = &p.modpack {
        cfg.insert("modpack".into(), m.clone());
    }
    for (k, v) in p.extra {
        cfg.insert(k, v);
    }
    let gd = game_dir_of(&id);
    ensure_dir(&gd).await?;
    for sub in ["mods", "resourcepacks", "shaderpacks", "saves", "screenshots"] {
        if sub == "mods" && p.loader == "vanilla" {
            continue;
        }
        ensure_dir(&gd.join(sub)).await?;
    }
    // Interface du jeu en français par défaut pour une nouvelle instance
    if p.modpack.is_none() && !exists(&gd.join("options.txt")).await {
        tokio::fs::write(gd.join("options.txt"), "lang:fr_fr\n").await?;
    }
    save(cfg.clone()).await?;
    if p.install {
        let id2 = id.clone();
        tauri::async_runtime::spawn(async move {
            let _ = install_instance(&id2, Verify::Size).await;
        });
    }
    Ok(to_view(&cfg).await)
}

/// Passe le loader de l'instance à sa dernière version stable (installée au prochain lancement).
pub async fn update_loader_to_latest(id: &str) -> Result<Value> {
    let cfg = get_config(id)?;
    if s(&cfg, "loader") == "vanilla" {
        return Err(anyhow!(tr!("Cette instance n’a pas de loader.")));
    }
    let latest = crate::loaders::resolve_default_loader_version(s(&cfg, "loader"), s(&cfg, "gameVersion"))
        .await?
        .ok_or_else(|| anyhow!(tr!("Aucune version du loader trouvée pour cette version de Minecraft.")))?;
    if latest == s(&cfg, "loaderVersion") {
        return Ok(json!({ "version": latest, "changed": false }));
    }
    let mut p = Map::new();
    p.insert("loaderVersion".into(), json!(latest));
    update_instance(id, p).await?;
    Ok(json!({ "version": latest, "changed": true }))
}

pub async fn update_instance(id: &str, patch: Map<String, Value>) -> Result<Value> {
    let cfg = get_config(id)?;
    let changed = |k: &str| patch.get(k).map(|v| !v.is_null() && v.as_str() != Some("") && Some(v) != cfg.get(k)).unwrap_or(false);
    let version_changed = changed("gameVersion") || changed("loader") || (patch.contains_key("loaderVersion") && patch.get("loaderVersion") != cfg.get("loaderVersion"));
    let mut next = cfg.clone();
    for (k, v) in patch {
        if v.is_null() {
            next.remove(&k);
        } else {
            next.insert(k, v);
        }
    }
    next.insert("id".into(), json!(id));
    if version_changed {
        if is_running(id) {
            return Err(anyhow!(tr!("Fermez le jeu avant de changer de version.")));
        }
        next.insert("installed".into(), json!(false));
        next.remove("versionId");
        let loader = s(&next, "loader").to_string();
        if loader != "vanilla" && s(&next, "loaderVersion").is_empty() {
            match crate::loaders::resolve_default_loader_version(&loader, s(&next, "gameVersion")).await? {
                Some(v) => next.insert("loaderVersion".into(), json!(v)),
                None => next.remove("loaderVersion"),
            };
        }
        if loader == "vanilla" {
            next.remove("loaderVersion");
        }
    }
    save(next.clone()).await?;
    Ok(to_view(&next).await)
}

pub async fn delete_instance(id: &str) -> Result<()> {
    if is_running(id) {
        return Err(anyhow!(tr!("Fermez le jeu avant de supprimer l'instance.")));
    }
    crate::app_hooks::trash(&instance_dir(id)).await?;
    CACHE.lock().unwrap().remove(id);
    ORDER.lock().unwrap().retain(|k| k != id);
    bus::emit("instance-removed", json!(id));
    Ok(())
}

pub async fn duplicate_instance(id: &str) -> Result<Value> {
    let cfg = get_config(id)?;
    let copy_name = unique_name(&tr!("{0} (copie)", s(&cfg, "name")));
    let nid = unique_id(&copy_name).await;
    let (src, dst) = (instance_dir(id), instance_dir(&nid));
    run_task(&tr!("Duplication de {0}", s(&cfg, "name")), TaskOpts { instance_id: Some(id.into()), ..Default::default() }, |_t| async move {
        copy_dir(&src, &dst, Some(Arc::new(|rel: &str| !rel.starts_with(".minecraft/logs") && !rel.starts_with(".minecraft/crash-reports")))).await
    })
    .await?;
    let mut copy = cfg.clone();
    copy.insert("id".into(), json!(nid));
    copy.insert("name".into(), json!(copy_name));
    copy.insert("created".into(), json!(now_ms()));
    copy.insert("playTime".into(), json!(0));
    copy.insert("launchCount".into(), json!(0));
    copy.remove("lastPlayed");
    copy.insert("favorite".into(), json!(false));
    save(copy.clone()).await?;
    Ok(to_view(&copy).await)
}

pub async fn set_instance_icon(id: &str, source: Option<String>) -> Result<Value> {
    let mut cfg = get_config(id)?;
    let target = instance_dir(id).join("icon.png");
    match source.filter(|s| !s.is_empty()) {
        None => {
            let _ = tokio::fs::remove_file(&target).await;
            cfg.remove("icon");
        }
        Some(src) if src.starts_with("preset:") || src.starts_with("https://") => {
            cfg.insert("icon".into(), json!(src));
        }
        Some(src) => {
            tokio::fs::copy(&src, &target).await?;
            cfg.insert("icon".into(), json!("file"));
        }
    }
    save(cfg.clone()).await?;
    Ok(to_view(&cfg).await)
}

/// Écrit une icône (octets) pour une instance (utilisé par l'import de modpacks).
pub async fn write_instance_icon(id: &str, data: &[u8]) -> Result<()> {
    tokio::fs::write(instance_dir(id).join("icon.png"), data).await?;
    let mut cfg = get_config(id)?;
    cfg.insert("icon".into(), json!("file"));
    save(cfg).await
}

pub async fn count_mods(id: &str) -> usize {
    let Ok(mut rd) = tokio::fs::read_dir(game_dir_of(id).join("mods")).await else { return 0 };
    let mut k = 0;
    while let Ok(Some(e)) = rd.next_entry().await {
        if e.file_name().to_string_lossy().ends_with(".jar") {
            k += 1;
        }
    }
    k
}

/// Options d'installation qui rapportent l'étape et la progression des téléchargements dans la tâche.
pub fn progress_options(task: &Arc<Task>, verify: Verify) -> InstallOptions {
    let stage = Arc::new(Mutex::new(String::new()));
    let (t1, s1) = (task.clone(), stage.clone());
    let (t2, s2) = (task.clone(), stage);
    InstallOptions {
        dl: DlOptions {
            cancel: Some(task.token().clone()),
            verify,
            on_progress: Some(Arc::new(move |p: &DlProgress| {
                if p.total == 0 {
                    return;
                }
                let frac = if p.total_bytes > 0 { p.bytes as f64 / p.total_bytes as f64 } else { p.done as f64 / p.total as f64 };
                let bytes = if p.total_bytes > 0 { format!(" · {} / {}", format_bytes(p.bytes.max(0) as u64), format_bytes(p.total_bytes.max(0) as u64)) } else { String::new() };
                t2.update(Update {
                    progress: Some(frac.min(1.0)),
                    speed: Some(Some(p.speed)),
                    detail: Some(tr!("{0} — {1}/{2} fichiers{3}", s2.lock().unwrap().clone(), p.done, p.total, bytes)),
                    ..Default::default()
                });
            })),
            ..Default::default()
        },
        on_stage: Some(Arc::new(move |st: &str| {
            *s1.lock().unwrap() = st.to_string();
            t1.update(Update { detail: Some(st.to_string()), progress: Some(-1.0), ..Default::default() });
        })),
    }
}

async fn prepare(cfg: &Map<String, Value>, task: &Arc<Task>, verify: Verify) -> Result<(String, InstalledVersion)> {
    let opts = progress_options(task, verify);
    let mut version_id = s(cfg, "versionId").to_string();
    let loader = s(cfg, "loader");
    // Profil du loader absent ou incomplet : on le réinstalle au lieu d'échouer.
    let profile_missing = !version_id.is_empty() && loader != "vanilla" && !crate::loaders::profile_ready(&version_id).await;
    let installed_flag = cfg.get("installed").map(truthy).unwrap_or(false);
    if version_id.is_empty() || !installed_flag || verify == Verify::Hash || profile_missing {
        let lv = cfg.get("loaderVersion").and_then(|v| v.as_str()).map(String::from);
        version_id = crate::loaders::install_loader(loader, s(cfg, "gameVersion"), lv.as_deref(), &opts).await?;
    }
    let installed = install_version(&version_id, &opts, true).await?;
    if s(cfg, "versionId") != version_id || !installed_flag {
        let mut f = Map::new();
        f.insert("versionId".into(), json!(version_id));
        f.insert("installed".into(), json!(true));
        commit(cfg, f, true).await?;
    }
    Ok((version_id, installed))
}

type Shared = futures_util::future::Shared<futures_util::future::BoxFuture<'static, Result<(), String>>>;
static INSTALLING: LazyLock<Mutex<HashMap<String, Shared>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

pub async fn install_instance(id: &str, verify: Verify) -> Result<()> {
    use futures_util::FutureExt;
    let existing = INSTALLING.lock().unwrap().get(id).cloned();
    let fut = match existing {
        Some(f) => f,
        None => {
            let cfg = get_config(id)?;
            let title = if verify == Verify::Hash { tr!("Réparation de {0}", s(&cfg, "name")) } else { tr!("Installation de {0}", s(&cfg, "name")) };
            let id2 = id.to_string();
            let f: Shared = async move {
                let r = run_task(&title, TaskOpts { instance_id: Some(id2.clone()), ..Default::default() }, |task| async move { prepare(&cfg, &task, verify).await.map(|_| ()) }).await;
                INSTALLING.lock().unwrap().remove(&id2);
                r.map_err(|e| if is_cancelled(&e) { "\u{0}cancel".to_string() } else { err_msg(&e) })
            }
            .boxed()
            .shared();
            INSTALLING.lock().unwrap().insert(id.to_string(), f.clone());
            tauri::async_runtime::spawn(f.clone());
            f
        }
    };
    fut.await.map_err(|e| if e == "\u{0}cancel" { cancelled() } else { anyhow!(e) })
}

fn pending_install(id: &str) -> Option<Shared> {
    INSTALLING.lock().unwrap().get(id).cloned()
}

async fn resolve_java(cfg: &Map<String, Value>, installed: &InstalledVersion) -> Result<(PathBuf, u32)> {
    let custom = if s(cfg, "javaPath").is_empty() { settings::get_str("javaPath") } else { s(cfg, "javaPath").to_string() };
    if !custom.is_empty() {
        let j = probe_java_path(&custom).await.ok_or_else(|| anyhow!(tr!("Java introuvable : {0}", custom)))?;
        return Ok((PathBuf::from(&custom), j["major"].as_u64().unwrap_or(8) as u32));
    }
    if let Some(h) = &installed.java_home {
        return Ok((java_exe(h, false), installed.java_major));
    }
    let need = installed.java_major as u64;
    let list = detect_java().await;
    let pick = list.iter().find(|j| j["major"].as_u64() == Some(need)).or_else(|| if need >= 16 { list.iter().find(|j| j["major"].as_u64().unwrap_or(0) > need) } else { None });
    let pick = pick.ok_or_else(|| anyhow!(tr!("Java {0} est requis et n'a pas pu être téléchargé. Vérifiez votre connexion ou choisissez un Java dans les paramètres.", need)))?;
    Ok((PathBuf::from(vstr(&pick["path"])), pick["major"].as_u64().unwrap_or(8) as u32))
}

fn num_or(v: Option<&Value>, d: f64) -> f64 {
    v.and_then(|x| x.as_f64()).filter(|x| *x > 0.0).unwrap_or(d)
}

#[derive(Default, Clone)]
pub struct LaunchOpts {
    pub server: Option<String>,
    pub account_id: Option<String>,
    pub force: bool,
}

pub async fn launch_instance(id: &str, opts: LaunchOpts) -> Result<Value> {
    crate::beta::assert_beta_open()?;
    if is_running(id) {
        return Err(anyhow!(tr!("Cette instance est déjà en cours d'exécution.")));
    }
    let cfg = get_config(id)?;
    let pending = pending_install(id);
    let id = id.to_string();
    run_task(&tr!("Lancement de {0}", s(&cfg, "name")), TaskOpts { instance_id: Some(id.clone()), ..Default::default() }, move |task| async move {
        if let Some(p) = pending {
            task.detail(tr!("Attente de la fin de l'installation…"));
            let _ = p.await;
        }
        // Le jeu ne doit pas écrire dans un monde en cours d'archivage
        if let Some(b) = crate::content::autobackup::pending_auto_backup(&id) {
            task.detail(tr!("Attente de la fin de la sauvegarde automatique…"));
            let _ = b.await;
        }
        // Réparation choisie pendant la partie précédente, si le launcher était fermé à la fin
        crate::content::repair::apply_pending(&id).await;
        task.detail(tr!("Vérification du compte"));
        let (auth, account) = crate::auth::accounts::get_launch_auth(opts.account_id.as_deref()).await?;
        // avant le démarrage : en jeu, la connexion à un serveur utilise le même mécanisme chez Mojang
        let badge = tauri::async_runtime::spawn(crate::badge::badge_start(id.clone(), auth.clone()));
        task.detail(tr!("Vérification des fichiers"));
        let (mut version_id, mut installed) = prepare(&cfg, &task, Verify::Size).await?;
        task.check()?;
        let (java_path, java_major) = resolve_java(&cfg, &installed).await?;
        let st = settings::get();
        let loader = s(&cfg, "loader").to_string();
        let auto = settings::auto_memory(&loader, count_mods(&id).await) as f64;
        let mem_max = num_or(cfg.get("memoryMax"), num_or(st.get("memoryMax"), auto)) as u64;
        let mem_min = (num_or(cfg.get("memoryMin"), num_or(st.get("memoryMin"), 512.0)) as u64).min(mem_max);
        let game_dir = game_dir_of(&id);

        // Vérification des mods : doublons, dépendances, versions, loader, analyse de sécurité
        let mut mod_report: Option<Value> = None;
        if truthy(&st["modChecks"]) && loader != "vanilla" {
            task.detail(tr!("Vérification des mods"));
            let t2 = task.clone();
            mod_report = crate::content::modcheck::check_instance_mods(&id, Some(Arc::new(move |d: &str| t2.detail(d.to_string()))), Some(task.token().clone()))
                .await
                .map_err(|e| eprintln!("[mods] {e:#}"))
                .ok();
            task.check()?;
            if let Some(r) = &mod_report {
                if crate::content::modcheck::blocking(r) && !opts.force {
                    task.update(Update { detail: Some(tr!("Lancement interrompu : problèmes détectés dans les mods")), progress: Some(1.0), ..Default::default() });
                    return Ok(json!({ "blocked": r }));
                }
            }
        }

        // Mondes jamais sauvegardés : une copie avant de jouer
        task.detail(tr!("Sauvegarde automatique des mondes"));
        let first_backup = crate::content::autobackup::auto_backup_worlds(&id, "first-launch").await.ok();
        task.check()?;

        // Serveurs des partenaires Lithavo en tête de la liste Multijoueur
        if !crate::badge::badge_api().is_empty() {
            let list = crate::roles::partners(false).await.map(|p| p["partners"].clone()).unwrap_or(json!([]));
            if let Err(e) = crate::content::servers::sync_partner_servers(&id, &list, truthy(&st["partnerServers"])).await {
                eprintln!("[partenaires] {}", err_msg(&e));
            }
        }

        // Écran titre Lithavo (pack de ressources généré) et Menu Lithavo (agent Java)
        task.detail(tr!("Préparation de l'écran titre"));
        let menu_enabled = cfg.get("menuPack").and_then(|v| v.as_bool()).unwrap_or_else(|| truthy(&st["menuEnabled"]));
        let menu_detail = match crate::menu::pack::apply_menu_pack(&game_dir, &installed.vanilla_id, menu_enabled, &st).await {
            Ok(r) => vstr(&r["detail"]),
            Err(e) => tr!("Écran titre non personnalisé : {0}", err_msg(&e)),
        };
        task.check()?;
        // Mod Lithavo Companion : cosmétiques, émotes, badge et disposition de l'écran titre
        let off = |e: &anyhow::Error| crate::cosmetics::CompanionLaunch { info: tr!("indisponible ({0})", err_msg(e)), ..Default::default() };
        let mut companion = match crate::cosmetics::prepare_companion(&st, &cfg, &game_dir, &installed.libs).await {
            Ok(c) => c,
            Err(e) => off(&e),
        };
        if let Some(extra) = companion.version_id.clone() {
            // instance sans loader : le jeu est lancé avec Fabric Loader (ou Forge) ; au moindre problème, il démarre sans cosmétiques
            match install_version(&extra, &progress_options(&task, Verify::Size), true).await {
                Ok(v) => {
                    version_id = extra;
                    installed = v;
                }
                Err(e) => {
                    task.check()?;
                    companion = off(&e);
                }
            }
        }
        let mut agent_args: Vec<String> = companion.args.clone();
        let mut overlay_info = tr!("désactivé");
        let overlay_on = cfg.get("lithavoOverlay").and_then(|v| v.as_bool()).unwrap_or_else(|| truthy(&st["overlayEnabled"]));
        if overlay_on {
            let hotkey = vstr(&st["overlayHotkey"]);
            match crate::menu::agent::prepare_agent(&id, &hotkey).await {
                Ok(a) => {
                    agent_args.extend(a);
                    overlay_info = tr!("activé (bouton sur l'écran titre et le menu pause, touche {0})", hotkey);
                }
                Err(_) => overlay_info = tr!("indisponible (agent introuvable)"),
            }
        }
        let jvm_profile = if s(&cfg, "jvmProfile").is_empty() { vstr(&st["jvmProfile"]) } else { s(&cfg, "jvmProfile").to_string() };
        let jvm_args_text = cfg.get("jvmArgs").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| vstr(&st["jvmArgs"]));
        let mut extra_jvm = agent_args.clone();
        extra_jvm.extend(split_args(&jvm_args_text));
        let mut extra_game = companion.game_args.clone();
        extra_game.extend(split_args(s(&cfg, "gameArgs")));
        let res_v = cfg.get("resolution").filter(|r| r.is_object()).cloned().or_else(|| st.get("resolution").filter(|r| r.is_object()).cloned());
        let resolution = res_v.map(|r| Resolution { width: r["width"].as_u64().unwrap_or(0) as u32, height: r["height"].as_u64().unwrap_or(0) as u32, fullscreen: truthy(&r["fullscreen"]) });
        let cmd = build_launch_command(&LaunchSpec {
            installed: &installed,
            version_id: version_id.clone(),
            game_dir: game_dir.clone(),
            java_path: java_path.clone(),
            java_major,
            auth: auth.clone(),
            memory_min: mem_min,
            memory_max: mem_max,
            jvm_profile: jvm_profile.clone(),
            extra_jvm_args: extra_jvm,
            extra_game_args: extra_game,
            extra_classpath: companion.classpath.clone(),
            resolution,
            server: opts.server.clone(),
        })
        .await?;
        task.update(Update { detail: Some(tr!("Démarrage de Minecraft…")), progress: Some(1.0), ..Default::default() });
        let count = get_config(&id).map(|c| n(&c, "launchCount")).unwrap_or(n(&cfg, "launchCount")) as u64 + 1;
        let mut f = Map::new();
        f.insert("lastPlayed".into(), json!(now_ms()));
        f.insert("launchCount".into(), json!(count));
        commit(&cfg, f, false).await?;
        let loader_txt = if loader != "vanilla" { format!(" · {loader} {}", s(&cfg, "loaderVersion")) } else { String::new() };
        let mods_txt = match &mod_report {
            None => {
                if truthy(&st["modChecks"]) {
                    tr!("non effectuée")
                } else {
                    tr!("désactivée")
                }
            }
            Some(r) => {
                let issues = r["issues"].as_array().cloned().unwrap_or_default();
                if issues.is_empty() {
                    tr!("{0} mod(s), aucun problème", r["mods"].as_u64().unwrap_or(0))
                } else {
                    let titles: Vec<String> = issues.iter().take(5).map(|i| vstr(&i["title"])).collect();
                    tr!("{0} point(s) à vérifier{1} : {2}", issues.len(), if opts.force { tr!(" (lancement forcé)") } else { String::new() }, titles.join(" ; "))
                }
            }
        };
        let backup_txt = if !crate::content::autobackup::auto_backup_enabled(&id) {
            tr!("désactivée")
        } else {
            match first_backup.as_ref().map(|b| b["saved"].as_array().map(|a| a.len()).unwrap_or(0)).unwrap_or(0) {
                0 => tr!("active (mondes modifiés copiés après la partie)"),
                k => tr!("{0} monde(s) sauvegardé(s) avant ce premier lancement", k),
            }
        };
        let header = vec![
            tr!("Lithavo Launcher {0} — {1}", APP_VERSION, s(&cfg, "name")),
            tr!("Minecraft {0}{1} ({2})", s(&cfg, "gameVersion"), loader_txt, version_id),
            tr!("Java {0} : {1}", java_major, java_path.display()),
            tr!("Mémoire : {0} – {1} Mo · profil JVM « {2} »", mem_min, mem_max, jvm_profile),
            tr!("Compte : {0} ({1})", vstr(&account["username"]), if account["type"] == "msa" { "Microsoft".to_string() } else { tr!("hors-ligne") }),
            tr!("Écran titre : {0}", menu_detail),
            tr!("Menu Lithavo : {0}", overlay_info),
            tr!("Lithavo Companion : {0}", companion.info),
            tr!("Vérification des mods : {0}", mods_txt),
            tr!("Sauvegarde automatique : {0}", backup_txt),
            tr!("Commande : {0}", cmd.display_args.join(" ")),
        ];
        let _ = tokio::time::timeout(std::time::Duration::from_secs(4), badge).await;
        let (id2, server2) = (id.clone(), opts.server.clone());
        start_game(StartOptions {
            instance_id: id.clone(),
            java: cmd.java,
            args: cmd.args,
            cwd: cmd.cwd,
            java_major,
            header,
            on_exit: Box::new(move |info: ExitInfo| {
                tauri::async_runtime::spawn(on_game_exit(id2, server2, info));
            }),
        })
        .map_err(|e| anyhow!(tr!("Impossible de démarrer Java : {0}", e)))?;
        crate::friends::friends_game_start(&id, &auth.uuid, s(&cfg, "gameVersion"));
        crate::app_hooks::on_game_start(&id, opts.server.as_deref());
        Ok(json!({}))
    })
    .await
}

async fn on_game_exit(id: String, server: Option<String>, info: ExitInfo) {
    crate::menu::agent::end_session(&id);
    tauri::async_runtime::spawn(crate::badge::badge_stop(Some(id.clone())));
    crate::friends::friends_game_stop(&id);
    if let Ok(mut c) = get_config(&id) {
        let total = n(&c, "playTime") as u64 + info.play_time;
        c.insert("playTime".into(), json!(total));
        let name = s(&c, "name").to_string();
        let _ = save(c).await;
        // la partie rapporte des éclats (boutique des cosmétiques) : annoncés une fois enregistrée
        let before = crate::shop::shop_snapshot().await;
        let session = json!({
            "instanceId": id, "name": name, "start": now_ms().saturating_sub(info.play_time * 1000), "duration": info.play_time,
            "crashed": info.crashed, "server": server.clone().or_else(|| crate::presence::visited_server(&id)),
        });
        match crate::playstats::record_session(session).await {
            Ok(()) => crate::shop::announce_earnings(before).await,
            Err(e) => eprintln!("[stats] {e:#}"),
        }
    }
    crate::app_hooks::on_game_stop(&id, info.crashed, &info.diagnosis, info.crash_report.as_deref());
    // Mods désactivés ou remplacés à la demande du joueur pendant la partie (le jeu les gardait ouverts)
    crate::content::repair::apply_pending(&id).await;
    // Copie des mondes modifiés pendant la partie (le jeu est fermé : fichiers cohérents)
    if let Err(e) = crate::content::autobackup::auto_backup_worlds(&id, "after-session").await {
        eprintln!("[sauvegarde auto] {e:#}");
    }
}
