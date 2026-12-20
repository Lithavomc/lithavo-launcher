//! Nettoyage intelligent : ne propose que ce qui se retélécharge automatiquement (versions, bibliothèques,
//! ressources et runtimes Java inutilisés, cache) et les vieux journaux. Les mondes, mods, captures et
//! configurations ne sont jamais concernés.
use anyhow::{anyhow, Result};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use crate::core::install::compute_libraries;
use crate::core::versions::version_json_path;
use crate::instances::{game_dir_of, list_instances};
use crate::tasks::{list_tasks, run_task, TaskOpts, Update};
use crate::tr;
use crate::util::{now_ms, obj, p, read_json_sync, vget, vstr};

const DAY: f64 = 86400e3;
const LOG_DAYS: u32 = 14;
const CRASH_DAYS: u32 = 30;

struct Target {
    path: PathBuf,
    size: u64,
    dir: bool,
}

struct Category {
    id: &'static str,
    label: String,
    desc: String,
    default_on: bool,
    targets: Vec<Target>,
    examples: Vec<String>,
    note: Option<String>,
}

impl Category {
    fn new(id: &'static str, label: String, desc: String, default_on: bool) -> Category {
        Category { id, label, desc, default_on, targets: vec![], examples: vec![], note: None }
    }
}

fn norm(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/").to_lowercase()
}

fn mtime(m: &std::fs::Metadata) -> f64 {
    crate::util::mtime_ms(m)
}

fn walk(dir: &Path, f: &mut dyn FnMut(&Path, &std::fs::Metadata)) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let Ok(ft) = e.file_type() else { continue };
        let full = e.path();
        if ft.is_dir() {
            walk(&full, f);
        } else if ft.is_file() {
            if let Ok(st) = std::fs::metadata(&full) {
                f(&full, &st);
            }
        }
    }
}

fn size_of(p: &Path) -> u64 {
    let Ok(st) = std::fs::metadata(p) else { return 0 };
    if !st.is_dir() {
        return st.len();
    }
    let mut n = 0;
    walk(p, &mut |_, s| n += s.len());
    n
}

fn list_names(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir).map(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default()
}

// ------------------------------------------------------------------ versions utilisées

struct LocalVersion {
    id: String,
    json: Value,
    /// loader identifié (fabric/quilt par le nom, forge/neoforge par le marqueur d'installation)
    loader: Option<String>,
    loader_version: Option<String>,
    marker: Option<PathBuf>,
    /// fichiers installés par l'installateur Forge / NeoForge (chemins relatifs à libraries)
    files: Vec<String>,
}

impl LocalVersion {
    fn inherits(&self) -> Option<&str> {
        self.json["inheritsFrom"].as_str().filter(|s| !s.is_empty())
    }
}

fn local_versions() -> HashMap<String, LocalVersion> {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(neoforge|forge)-(.+)\.json$").unwrap());
    let mut markers: HashMap<String, (String, String, PathBuf, Vec<String>)> = HashMap::new();
    let mdir = p::meta().join("loaders");
    for f in list_names(&mdir) {
        let Some(m) = RE.captures(&f) else { continue };
        let file = mdir.join(&f);
        let j: Value = read_json_sync(&file).unwrap_or(Value::Null);
        if let Some(id) = j["id"].as_str().filter(|s| !s.is_empty()) {
            let files = j["files"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            markers.insert(id.to_string(), (m[1].to_string(), m[2].to_string(), file, files));
        }
    }
    let mut out = HashMap::new();
    for id in list_names(&p::versions()) {
        let Ok(json) = read_json_sync::<Value>(&version_json_path(&id)) else { continue };
        if !json.is_object() {
            continue;
        }
        let mut v = LocalVersion { id: id.clone(), json, loader: None, loader_version: None, marker: None, files: vec![] };
        if let Some(mc) = v.inherits().map(String::from) {
            for k in ["fabric", "quilt"] {
                let pre = format!("{k}-loader-");
                let suf = format!("-{mc}");
                if id.starts_with(&pre) && id.ends_with(&suf) && id.len() >= pre.len() + suf.len() {
                    v.loader = Some(k.into());
                    v.loader_version = Some(id[pre.len()..id.len() - suf.len()].to_string());
                }
            }
            if let Some((kind, version, file, files)) = markers.get(&id) {
                v.loader = Some(kind.clone());
                v.loader_version = Some(version.clone());
                v.marker = Some(file.clone());
                v.files = files.clone();
            }
        }
        out.insert(id, v);
    }
    out
}

/// Versions nécessaires aux instances existantes (et leurs parents). Les profils non identifiés sont gardés.
fn used_versions(all: &HashMap<String, LocalVersion>, instances: &[Value]) -> HashSet<String> {
    let mut keep = HashSet::new();
    for v in all.values() {
        // version réellement installée pour une instance (mémorisée au dernier lancement)
        if instances.iter().any(|i| vget(i, "versionId") == v.id) {
            keep.insert(v.id.clone());
            continue;
        }
        let Some(mc) = v.inherits() else {
            if instances.iter().any(|i| vget(i, "gameVersion") == v.id) {
                keep.insert(v.id.clone());
            }
            continue;
        };
        let Some(loader) = &v.loader else {
            keep.insert(v.id.clone()); // profil inconnu (installé à la main ?) : on n'y touche pas
            continue;
        };
        let used = instances.iter().any(|i| vget(i, "loader") == loader && vget(i, "gameVersion") == mc && (vget(i, "loaderVersion").is_empty() || Some(vget(i, "loaderVersion")) == v.loader_version.as_deref()));
        if used {
            keep.insert(v.id.clone());
        }
    }
    // parents des versions gardées
    for id in keep.clone() {
        let mut cur = all.get(&id).and_then(|v| v.inherits()).map(String::from);
        let mut seen = HashSet::new();
        while let Some(c) = cur {
            if !seen.insert(c.clone()) {
                break;
            }
            keep.insert(c.clone());
            cur = all.get(&c).and_then(|v| v.inherits()).map(String::from);
        }
    }
    keep
}

fn chain_of<'a>(id: &str, all: &'a HashMap<String, LocalVersion>) -> Vec<&'a LocalVersion> {
    let mut chain: Vec<&LocalVersion> = vec![];
    let mut cur = Some(id.to_string());
    while let Some(c) = cur {
        if chain.iter().any(|v| v.id == c) {
            break;
        }
        let Some(v) = all.get(&c) else { break };
        chain.push(v);
        cur = v.inherits().map(String::from);
    }
    chain
}

// ------------------------------------------------------------------ catégories

fn versions_and_libraries(all: &HashMap<String, LocalVersion>, keep: &HashSet<String>) -> Category {
    let mut cat = Category::new(
        "versions",
        tr!("Versions et bibliothèques inutilisées"),
        tr!("Versions de Minecraft et de loaders qu’aucune instance n’utilise plus (instances supprimées, loaders mis à jour). Elles seront retéléchargées si besoin."),
        true,
    );
    let mut ids: Vec<&String> = all.keys().collect();
    ids.sort();
    for id in ids {
        let v = &all[id];
        if keep.contains(&v.id) {
            continue;
        }
        let dir = p::versions().join(&v.id);
        cat.targets.push(Target { size: size_of(&dir), path: dir, dir: true });
        if let Some(m) = &v.marker {
            cat.targets.push(Target { path: m.clone(), size: 0, dir: false });
        }
        cat.examples.push(v.id.clone());
    }
    // bibliothèques encore référencées par les versions gardées
    static LIB_ARG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\$\{library_directory\}/([^$"\\]+?\.jar)"#).unwrap());
    static FORGE_ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)forge").unwrap());
    let mut keep_libs: HashSet<String> = HashSet::new();
    let mut protect: Vec<String> = vec![];
    // dossiers de version des loaders gardés : tout artefact « net/minecraftforge/<nom>/<v>/ » ou « net/neoforged/<nom>/<v>/ »
    let mut loader_dirs: HashSet<String> = HashSet::new();
    let lib_root = format!("{}/", norm(&p::libraries()));
    for id in keep {
        for v in chain_of(id, all) {
            let mut j = v.json.clone();
            if !j["libraries"].is_array() {
                j["libraries"] = json!([]);
            }
            for l in compute_libraries(&j) {
                keep_libs.insert(norm(&l.path));
            }
            // chemins cités directement dans les arguments JVM (module path de Forge / NeoForge)
            let empty = json!([]);
            let jvm = serde_json::to_string(if v.json["arguments"]["jvm"].is_null() { &empty } else { &v.json["arguments"]["jvm"] }).unwrap_or_default();
            for m in LIB_ARG.captures_iter(&jvm) {
                keep_libs.insert(format!("{lib_root}{}", m[1].to_lowercase()));
            }
            // fichiers générés par l'installateur Forge / NeoForge (jeu patché) : absents des listes, toujours protégés
            let forge_like = matches!(v.loader.as_deref(), Some("forge") | Some("neoforge")) || (v.loader.is_none() && FORGE_ID.is_match(&v.id));
            if let Some(mc) = v.inherits() {
                if forge_like {
                    let mc = mc.to_lowercase();
                    protect.push(format!("{lib_root}net/minecraft/client/{mc}-"));
                    protect.push(format!("{lib_root}net/minecraft/client/{mc}/"));
                    // FML charge aussi des bibliothèques absentes du profil (fmlcore, javafmllanguage, mclanguage…) :
                    // tout ce qui porte le numéro de version du loader est protégé.
                    match v.loader_version.as_deref().filter(|s| !s.is_empty()) {
                        Some(lv) => {
                            loader_dirs.insert(format!("/{}/", lv.to_lowercase()));
                        }
                        None => {
                            protect.push(format!("{lib_root}net/minecraftforge/"));
                            protect.push(format!("{lib_root}net/neoforged/"));
                        }
                    }
                    for rel in &v.files {
                        keep_libs.insert(format!("{lib_root}{}", rel.replace('\\', "/").to_lowercase()));
                    }
                }
            }
        }
    }
    let mut lib_count = 0;
    let (forge_root, neo_root) = (format!("{lib_root}net/minecraftforge/"), format!("{lib_root}net/neoforged/"));
    walk(&p::libraries(), &mut |f, st| {
        let n = norm(f);
        if keep_libs.contains(&n) || protect.iter().any(|p| n.starts_with(p)) {
            return;
        }
        if (n.starts_with(&forge_root) || n.starts_with(&neo_root)) && loader_dirs.iter().any(|d| n.contains(d)) {
            return;
        }
        cat.targets.push(Target { path: f.to_path_buf(), size: st.len(), dir: false });
        lib_count += 1;
    });
    if lib_count > 0 {
        cat.examples.push(tr!("{0} bibliothèque(s)", lib_count));
    }
    cat
}

fn assets(all: &HashMap<String, LocalVersion>, keep: &HashSet<String>) -> Category {
    let mut cat = Category::new("assets", tr!("Ressources du jeu inutilisées"), tr!("Sons, langues et textures des versions qui ne servent plus. Elles seront retéléchargées si besoin."), true);
    let mut indexes: HashSet<String> = HashSet::new();
    for id in keep {
        if let Some(idx) = chain_of(id, all).iter().find(|v| !v.json["assetIndex"].is_null()).and_then(|v| v.json["assetIndex"]["id"].as_str()) {
            indexes.insert(idx.to_string());
        }
    }
    let mut hashes: HashSet<String> = HashSet::new();
    let mut sorted: Vec<&String> = indexes.iter().collect();
    sorted.sort();
    for idx in sorted {
        let Ok(j) = read_json_sync::<Value>(&p::assets().join("indexes").join(format!("{idx}.json"))) else {
            cat.note = Some(tr!("Index « {0} » absent : analyse des ressources ignorée par prudence.", idx));
            return cat;
        };
        for o in j["objects"].as_object().into_iter().flat_map(|o| o.values()) {
            if let Some(h) = o["hash"].as_str() {
                hashes.insert(h.to_lowercase());
            }
        }
    }
    let idx_dir = p::assets().join("indexes");
    for f in list_names(&idx_dir) {
        if let Some(name) = f.strip_suffix(".json") {
            if !indexes.contains(name) {
                let path = idx_dir.join(&f);
                cat.targets.push(Target { size: size_of(&path), path, dir: false });
                cat.examples.push(format!("index {name}"));
            }
        }
    }
    let mut n = 0;
    walk(&p::assets().join("objects"), &mut |f, st| {
        let h = f.file_name().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
        if h.len() == 40 && h.chars().all(|c| c.is_ascii_hexdigit()) && !hashes.contains(&h) {
            cat.targets.push(Target { path: f.to_path_buf(), size: st.len(), dir: false });
            n += 1;
        }
    });
    if n > 0 {
        cat.examples.push(tr!("{0} fichier(s)", n));
    }
    cat
}

fn runtimes(all: &HashMap<String, LocalVersion>, keep: &HashSet<String>, custom: &[String]) -> Category {
    let mut cat = Category::new("runtimes", tr!("Runtimes Java inutilisés"), tr!("Versions de Java téléchargées par Lithavo dont aucune instance n’a besoin. Elles seront retéléchargées si besoin."), true);
    let mut need: HashSet<String> = HashSet::new();
    for id in keep {
        let chain = chain_of(id, all);
        if chain.last().is_none_or(|v| v.inherits().is_some()) {
            cat.note = Some(tr!("Version parente de « {0} » absente : runtimes conservés par prudence.", id));
            return cat;
        }
        let comp = chain.iter().find(|v| !v.json["javaVersion"].is_null()).and_then(|v| v.json["javaVersion"]["component"].as_str()).filter(|s| !s.is_empty()).unwrap_or("jre-legacy");
        need.insert(comp.to_string());
    }
    let mut comps = list_names(&p::runtimes());
    comps.sort();
    for comp in comps {
        let dir = p::runtimes().join(&comp);
        if need.contains(&comp) || !dir.join(".lithavo-runtime.json").exists() {
            continue;
        }
        let prefix = format!("{}/", norm(&dir));
        if custom.iter().any(|c| c.starts_with(&prefix)) {
            continue; // choisi à la main dans les paramètres
        }
        cat.targets.push(Target { size: size_of(&dir), path: dir, dir: true });
        cat.examples.push(comp);
    }
    cat
}

fn cache() -> Category {
    let mut cat = Category::new("cache", tr!("Cache"), tr!("Réponses d’API, installateurs de loaders, modpacks téléchargés et fichiers temporaires."), true);
    for sub in ["http", "installers", "modpacks", "argfiles", "forge-tmp"] {
        let path = p::cache().join(sub);
        let size = size_of(&path);
        if size > 0 || path.exists() {
            cat.targets.push(Target { path, size, dir: true });
            if size > 0 {
                cat.examples.push(sub.into());
            }
        }
    }
    if p::natives().exists() {
        cat.targets.push(Target { size: size_of(&p::natives()), path: p::natives(), dir: true });
    }
    cat
}

fn old_files(instance_ids: &[String]) -> (Category, Category) {
    static HS_ERR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(hs_err_pid|replay_pid)\d+\.log$").unwrap());
    let now = now_ms() as f64;
    let mut logs = Category::new(
        "logs",
        tr!("Journaux de plus de {0} jours", LOG_DAYS),
        tr!("Anciens journaux du jeu (logs/*.log.gz) et du launcher. Le dernier journal de chaque instance est gardé."),
        true,
    );
    let mut crashes = Category::new(
        "crashes",
        tr!("Rapports de plantage de plus de {0} jours", CRASH_DAYS),
        tr!("Rapports crash-reports et fichiers hs_err de Java. Utiles pour diagnostiquer un problème : décoché par défaut."),
        false,
    );
    let old = |path: &Path, days: u32| -> Option<u64> {
        let st = std::fs::metadata(path).ok()?;
        (st.is_file() && now - mtime(&st) > days as f64 * DAY).then(|| st.len())
    };
    for id in instance_ids {
        let gd = game_dir_of(id);
        for f in list_names(&gd.join("logs")) {
            if !f.to_lowercase().ends_with(".log.gz") {
                continue;
            }
            let path = gd.join("logs").join(&f);
            if let Some(size) = old(&path, LOG_DAYS) {
                logs.targets.push(Target { path, size, dir: false });
            }
        }
        for f in list_names(&gd.join("crash-reports")) {
            let path = gd.join("crash-reports").join(&f);
            if f.to_lowercase().ends_with(".txt") {
                if let Some(size) = old(&path, CRASH_DAYS) {
                    crashes.targets.push(Target { path, size, dir: false });
                }
            }
        }
        for f in list_names(&gd) {
            if !HS_ERR.is_match(&f) {
                continue;
            }
            let path = gd.join(&f);
            if let Some(size) = old(&path, CRASH_DAYS) {
                crashes.targets.push(Target { path, size, dir: false });
            }
        }
    }
    walk(&p::logs(), &mut |f, st| {
        let l = f.to_string_lossy().to_lowercase();
        if (l.ends_with(".log") || l.ends_with(".txt") || l.ends_with(".gz")) && now - mtime(st) > LOG_DAYS as f64 * DAY {
            logs.targets.push(Target { path: f.to_path_buf(), size: st.len(), dir: false });
        }
    });
    if !logs.targets.is_empty() {
        logs.examples.push(tr!("{0} fichier(s)", logs.targets.len()));
    }
    if !crashes.targets.is_empty() {
        crashes.examples.push(tr!("{0} fichier(s)", crashes.targets.len()));
    }
    (logs, crashes)
}

fn busy_reason() -> Option<String> {
    if !crate::core::game::running_ids().is_empty() {
        return Some(tr!("Un jeu est en cours d’exécution : fermez-le avant de nettoyer."));
    }
    if list_tasks().iter().any(|t| t.status == "running") {
        return Some(tr!("Des téléchargements ou installations sont en cours : attendez qu’ils se terminent."));
    }
    None
}

async fn build_categories() -> Result<Vec<Category>> {
    let instances = list_instances().await;
    let mut custom: Vec<String> = vec![crate::settings::get_str("javaPath")];
    custom.extend(instances.iter().map(|i| vstr(&i["javaPath"])));
    let custom: Vec<String> = custom.into_iter().filter(|c| !c.is_empty()).map(|c| norm(Path::new(&c))).collect();
    let ids: Vec<String> = instances.iter().map(|i| vstr(&i["id"])).collect();
    Ok(tokio::task::spawn_blocking(move || {
        let all = local_versions();
        let keep = used_versions(&all, &instances);
        let (logs, crashes) = old_files(&ids);
        vec![versions_and_libraries(&all, &keep), assets(&all, &keep), runtimes(&all, &keep, &custom), cache(), logs, crashes]
    })
    .await?)
}

pub async fn plan_cleanup() -> Result<Value> {
    let cats = build_categories().await?;
    Ok(obj(vec![
        ("blocked", busy_reason().map(Value::String)),
        (
            "categories",
            Some(json!(cats
                .iter()
                .map(|c| obj(vec![
                    ("id", Some(json!(c.id))),
                    ("label", Some(json!(c.label))),
                    ("desc", Some(json!(c.desc))),
                    ("defaultOn", Some(json!(c.default_on))),
                    ("size", Some(json!(c.targets.iter().map(|t| t.size).sum::<u64>()))),
                    ("count", Some(json!(c.targets.len()))),
                    ("examples", Some(json!(c.examples.iter().take(6).collect::<Vec<_>>()))),
                    ("note", c.note.clone().map(Value::String)),
                ]))
                .collect::<Vec<_>>())),
        ),
    ]))
}

/// Supprime les dossiers devenus vides sous `root` (sans supprimer `root`).
fn prune_empty(dir: &Path, root: &Path) -> bool {
    let Ok(rd) = std::fs::read_dir(dir) else { return false };
    let mut empty = true;
    for e in rd.flatten() {
        let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if is_dir && prune_empty(&e.path(), root) {
            continue;
        }
        empty = false;
    }
    if empty && dir != root {
        let _ = std::fs::remove_dir(dir);
        return true;
    }
    false
}

/// Recalcule le plan au moment de l'exécution (jamais de chemins venant de l'interface) puis supprime.
pub async fn run_cleanup(ids: Vec<String>) -> Result<Value> {
    if let Some(busy) = busy_reason() {
        return Err(anyhow!(busy));
    }
    run_task(&tr!("Nettoyage du disque"), TaskOpts { cancellable: Some(false), ..Default::default() }, move |task| async move {
        task.update(Update { detail: Some(tr!("Analyse…")), progress: Some(-1.0), ..Default::default() });
        let cats: Vec<Category> = build_categories().await?.into_iter().filter(|c| ids.iter().any(|i| i == c.id)).collect();
        let targets: Vec<Target> = cats.into_iter().flat_map(|c| c.targets).collect();
        let root = format!("{}/", norm(&p::root()));
        let ids2 = ids.clone();
        let t = task.clone();
        let (freed, removed, errors) = tokio::task::spawn_blocking(move || {
            let (mut freed, mut removed) = (0u64, 0usize);
            let mut errors: Vec<String> = vec![];
            let total = targets.len();
            for (i, tg) in targets.iter().enumerate() {
                // garde-fou : uniquement à l'intérieur du dossier de données de Lithavo
                if !norm(&tg.path).starts_with(&root) {
                    continue;
                }
                let r = if tg.dir {
                    match std::fs::remove_dir_all(&tg.path) {
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                        r => r,
                    }
                } else {
                    match std::fs::remove_file(&tg.path) {
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                        r => r,
                    }
                };
                match r {
                    Ok(()) => {
                        freed += tg.size;
                        removed += 1;
                    }
                    Err(e) => {
                        if errors.len() < 5 {
                            errors.push(format!("{} : {e}", tg.path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()));
                        }
                    }
                }
                if i % 50 == 0 {
                    t.update(Update { progress: Some(i as f64 / total as f64), detail: Some(tr!("{0} élément(s) supprimé(s)", removed)), ..Default::default() });
                }
            }
            if ids2.iter().any(|i| i == "versions") {
                prune_empty(&p::libraries(), &p::libraries());
            }
            if ids2.iter().any(|i| i == "assets") {
                let objects = p::assets().join("objects");
                prune_empty(&objects, &objects);
            }
            (freed, removed, errors)
        })
        .await?;
        crate::system::reset_storage_stats();
        Ok(json!({ "freed": freed, "removed": removed, "errors": errors }))
    })
    .await
}
