//! Vérification des mods avant lancement : doublons, mauvais loader, mauvaise version de Minecraft, dépendances
//! manquantes ou trop anciennes, incompatibilités déclarées, version du loader, et analyse de sécurité (indicateurs
//! fractureiser). Lit uniquement les métadonnées des jars.
use anyhow::Result;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

use crate::content::security::scan_jars;
use crate::content::versionrange::{is_release_version, satisfies_fabric, satisfies_maven};
use crate::content::zip::ZipRead;
use crate::instances::{game_dir_of, get_config};
use crate::tr;
use crate::util::*;

#[derive(Clone, Debug)]
pub struct Dep {
    pub id: String,
    pub spec: Vec<String>,
    pub maven: bool,
}

#[derive(Clone, Debug, Default)]
pub struct ModInfo {
    pub file: String,
    pub name: String,
    pub version: Option<String>,
    pub kinds: Vec<&'static str>,
    pub ids: Vec<String>,
    pub provides: Vec<String>,
    pub depends: Vec<Dep>,
    pub breaks: Vec<Dep>,
    pub minecraft: Option<Dep>,
    pub loader: Option<Dep>,
    /// jar sans métadonnées de mod (bibliothèque, ressource)
    pub unknown: bool,
}

/// Identifiants fournis par le jeu ou le loader lui-même.
const BUILTIN: [&str; 12] = ["minecraft", "java", "fabricloader", "fabric-loader", "quilt_loader", "forge", "neoforge", "fml", "javafml", "lowcodefml", "mcp", "quilt_base"];

fn as_array(v: &Value) -> Vec<Value> {
    match v {
        Value::Array(a) => a.clone(),
        Value::Null => vec![],
        x => vec![x.clone()],
    }
}

fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "*".into(),
        x => x.to_string(),
    }
}

fn fabric_deps(obj: &Value) -> Vec<Dep> {
    let Some(o) = obj.as_object() else { return vec![] };
    o.iter()
        .map(|(id, spec)| Dep {
            id: id.clone(),
            spec: match spec {
                Value::Array(a) => a.iter().map(js_string).collect(),
                x => vec![js_string(x)],
            },
            maven: false,
        })
        .collect()
}

fn quilt_deps(list: &Value) -> Vec<Dep> {
    let mut out = vec![];
    for d in as_array(list) {
        if let Some(s) = d.as_str() {
            out.push(Dep { id: s.rsplit(':').next().unwrap_or(s).to_string(), spec: vec!["*".into()], maven: false });
        } else if let Some(id) = d["id"].as_str() {
            if truthy(&d["optional"]) || truthy(&d["unless"]) {
                continue;
            }
            let spec = match &d["versions"] {
                Value::String(s) => vec![s.clone()],
                Value::Array(a) => a.iter().map(js_string).collect(),
                _ => vec!["*".into()],
            };
            out.push(Dep { id: id.rsplit(':').next().unwrap_or(id).to_string(), spec, maven: false });
        }
    }
    out
}

fn clean_json(s: &str) -> String {
    let re = regex::Regex::new(r"[\x00-\x1f]+").unwrap();
    re.replace_all(s, " ").into_owned()
}

/// Identifiants fournis par les jars imbriqués (Fabric « jars », Forge « jarjar »).
fn nested_ids(z: &mut ZipRead, depth: u32) -> Vec<String> {
    if depth > 1 {
        return vec![];
    }
    let re = regex::Regex::new(r"(?i)^META-INF/(jars|jarjar)/.+\.jar$").unwrap();
    let mut ids = vec![];
    for n in z.names().into_iter().filter(|n| re.is_match(n)) {
        let Some(buf) = z.read_max(&n, 256 * 1024 * 1024) else { continue };
        let Ok(mut inner) = ZipRead::from_bytes(buf) else { continue };
        let info = read_meta(&mut inner, &n, depth + 1);
        ids.extend(info.ids);
        ids.extend(info.provides);
    }
    ids
}

fn basename(file: &str) -> String {
    Path::new(file).file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| file.to_string())
}

fn read_meta(z: &mut ZipRead, file: &str, depth: u32) -> ModInfo {
    let base = basename(file);
    let mut info = ModInfo { file: file.to_string(), name: base.clone(), unknown: true, ..Default::default() };
    let fabric = z.read_text("fabric.mod.json");
    if let Some(text) = &fabric {
        if let Ok(j) = serde_json::from_str::<Value>(&clean_json(text)) {
            info.kinds.push("fabric");
            if let Some(id) = j["id"].as_str() {
                info.ids.push(id.into());
            }
            info.name = j["name"].as_str().filter(|s| !s.is_empty()).or(j["id"].as_str()).map(String::from).unwrap_or(info.name);
            info.version = j["version"].as_str().map(String::from);
            info.provides.extend(as_array(&j["provides"]).iter().filter_map(|x| x.as_str().map(String::from)));
            for d in fabric_deps(&j["depends"]) {
                match d.id.as_str() {
                    "minecraft" => info.minecraft = Some(d),
                    "fabricloader" | "fabric-loader" => info.loader = Some(d),
                    _ => info.depends.push(d),
                }
            }
            info.breaks.extend(fabric_deps(&j["breaks"]));
        }
    }
    if let Some(text) = z.read_text("quilt.mod.json") {
        if let Ok(j) = serde_json::from_str::<Value>(&text) {
            let q = &j["quilt_loader"];
            info.kinds.push("quilt");
            if let Some(id) = q["id"].as_str() {
                if !info.ids.iter().any(|x| x == id) {
                    info.ids.push(id.into());
                }
            }
            if info.name == base {
                info.name = q["metadata"]["name"].as_str().or(q["id"].as_str()).map(String::from).unwrap_or(info.name);
            }
            if info.version.is_none() {
                info.version = q["version"].as_str().map(String::from);
            }
            for p in as_array(&q["provides"]) {
                if let Some(s) = p.as_str().or(p["id"].as_str()) {
                    info.provides.push(s.into());
                }
            }
            if fabric.is_none() {
                for d in quilt_deps(&q["depends"]) {
                    match d.id.as_str() {
                        "minecraft" => info.minecraft = Some(d),
                        "quilt_loader" => {}
                        _ => info.depends.push(d),
                    }
                }
                info.breaks.extend(quilt_deps(&q["breaks"]));
            }
        }
    }
    for (toml_name, kind) in [("META-INF/neoforge.mods.toml", "neoforge"), ("META-INF/mods.toml", "forge")] {
        let Some(t) = z.read_text(toml_name) else { continue };
        let Ok(doc) = toml::from_str::<Value>(&t) else { continue };
        info.kinds.push(kind);
        let mods = as_array(&doc["mods"]);
        for m in &mods {
            if let Some(id) = m["modId"].as_str() {
                if !info.ids.iter().any(|x| x == id) {
                    info.ids.push(id.into());
                }
            }
        }
        let first = mods.first().cloned().unwrap_or(json!({}));
        if info.name == base {
            info.name = first["displayName"].as_str().or(first["modId"].as_str()).map(String::from).unwrap_or(info.name);
        }
        if info.version.is_none() {
            if let Some(v) = first["version"].as_str().filter(|v| !v.contains("${")) {
                info.version = Some(v.into());
            }
        }
        // Dépendances déclarées pour chaque mod du jar
        if info.depends.is_empty() && info.minecraft.is_none() {
            for m in &mods {
                let Some(mid) = m["modId"].as_str() else { continue };
                for d in as_array(&doc["dependencies"][mid]) {
                    let Some(did) = d["modId"].as_str() else { continue };
                    let side = d["side"].as_str().unwrap_or("BOTH").to_uppercase();
                    if side == "SERVER" {
                        continue;
                    }
                    let ty = d["type"].as_str().unwrap_or("").to_lowercase();
                    let required = d["mandatory"] == true || ty == "required";
                    let dep = Dep { id: did.into(), spec: vec![d["versionRange"].as_str().unwrap_or("").to_string()], maven: true };
                    if ty == "incompatible" {
                        info.breaks.push(dep);
                    } else if !required {
                        continue;
                    } else if did == "minecraft" {
                        info.minecraft = Some(dep);
                    } else if did == "forge" || did == "neoforge" {
                        if info.loader.is_none() {
                            info.loader = Some(dep);
                        }
                    } else {
                        info.depends.push(dep);
                    }
                }
            }
        }
    }
    if info.kinds.is_empty() {
        if let Some(mc) = z.read_text("mcmod.info") {
            if let Ok(j) = serde_json::from_str::<Value>(&clean_json(&mc)) {
                let list = if j.is_array() { j.as_array().cloned().unwrap_or_default() } else { as_array(&j["modList"]) };
                info.kinds.push("legacy");
                for m in &list {
                    if let Some(id) = m["modid"].as_str() {
                        info.ids.push(id.into());
                    }
                }
                if let Some(n) = list.first().and_then(|m| m["name"].as_str()) {
                    info.name = n.into();
                }
                info.version = list.first().and_then(|m| m["version"].as_str()).map(String::from);
            }
        }
    }
    info.unknown = info.kinds.is_empty();
    if !info.unknown {
        let nested = nested_ids(z, depth);
        info.provides.extend(nested);
    }
    info
}

pub fn read_mod_info_sync(file: &Path) -> Result<ModInfo> {
    let mut z = ZipRead::open(file)?;
    Ok(read_meta(&mut z, &file.to_string_lossy(), 0))
}

// ------------------------------------------------------------------ règles

fn loader_name(k: &str) -> String {
    match k {
        "fabric" => "Fabric".into(),
        "quilt" => "Quilt".into(),
        "forge" => "Forge".into(),
        "neoforge" => "NeoForge".into(),
        "legacy" => tr!("Forge (ancien format)"),
        x => x.to_string(),
    }
}

fn spec_text(d: &Dep) -> String {
    let s = d.spec.join(" ou ");
    if !s.is_empty() && s != "*" {
        s
    } else {
        tr!("toute version")
    }
}

fn satisfies(version: &str, d: &Dep) -> bool {
    if d.maven {
        satisfies_maven(version, d.spec.first().map(|s| s.as_str()).unwrap_or(""))
    } else {
        satisfies_fabric(version, &d.spec)
    }
}

/// Le mod peut-il être chargé par ce loader ? (accepté, gravité, raison)
fn loader_accepts(loader: &str, game_version: &str, kinds: &[&str], has_connector: bool) -> (bool, &'static str, String) {
    let has = |k: &str| kinds.contains(&k);
    let first = loader_name(kinds.first().copied().unwrap_or(""));
    let nums: Vec<u64> = game_version.split('.').map(|x| x.parse().unwrap_or(0)).collect();
    let (a, b, c) = (nums.first().copied().unwrap_or(0), nums.get(1).copied().unwrap_or(0), nums.get(2).copied().unwrap_or(0));
    let mc_new = a > 1 || b > 20 || (b == 20 && c >= 5);
    match loader {
        "fabric" => {
            if has("fabric") {
                return (true, "", String::new());
            }
            (false, "error", if has("quilt") { tr!("mod Quilt uniquement : Fabric ne peut pas le charger") } else { tr!("mod {0} : Fabric ne peut pas le charger", first) })
        }
        "quilt" => {
            if has("fabric") || has("quilt") {
                return (true, "", String::new());
            }
            (false, "error", tr!("mod {0} : Quilt ne charge que les mods Quilt et Fabric", first))
        }
        "forge" => {
            if has("forge") {
                return (true, "", String::new());
            }
            if has("legacy") {
                return if b <= 12 { (true, "", String::new()) } else { (false, "error", tr!("mod pour une ancienne version de Forge (1.12 ou antérieure)")) };
            }
            if (has("fabric") || has("quilt")) && has_connector {
                return (true, "", String::new());
            }
            (false, "error", tr!("mod {0} : Forge ne peut pas le charger", first))
        }
        "neoforge" => {
            if has("neoforge") {
                return (true, "", String::new());
            }
            if has("forge") {
                return if mc_new { (false, "warning", tr!("mod Forge : depuis Minecraft 1.20.5, NeoForge ne charge plus les mods Forge")) } else { (true, "", String::new()) };
            }
            if (has("fabric") || has("quilt")) && has_connector {
                return (true, "", String::new());
            }
            (false, "error", tr!("mod {0} : NeoForge ne peut pas le charger", first))
        }
        _ => (true, "", String::new()),
    }
}

fn issue(severity: &str, kind: &str, title: String, detail: String, files: Vec<String>, dependency: Option<&str>) -> Value {
    let mut v = json!({ "severity": severity, "kind": kind, "title": title, "detail": detail, "files": files });
    if let Some(d) = dependency {
        v["dependency"] = json!(d);
    }
    v
}

pub fn analyse(cfg: &Map<String, Value>, mods: &[ModInfo]) -> Vec<Value> {
    let loader = cfg.get("loader").and_then(|v| v.as_str()).unwrap_or("vanilla");
    let game_version = cfg.get("gameVersion").and_then(|v| v.as_str()).unwrap_or("");
    let loader_version = cfg.get("loaderVersion").and_then(|v| v.as_str()).unwrap_or("");
    let mut issues = vec![];
    if loader == "vanilla" {
        let real: Vec<&ModInfo> = mods.iter().filter(|m| !m.unknown).collect();
        if !real.is_empty() {
            issues.push(issue(
                "warning",
                "loader",
                tr!("Mods ignorés"),
                tr!("{0} mod(s) dans le dossier mods, mais cette instance n’a pas de loader : ils ne seront pas chargés.", real.len()),
                real.iter().map(|m| m.file.clone()).collect(),
                None,
            ));
        }
        return issues;
    }
    let loaded: Vec<&ModInfo> = mods.iter().filter(|m| !m.unknown).collect();
    let has_connector = loaded.iter().any(|m| m.ids.iter().any(|i| i == "connector"));
    let mut usable: Vec<&ModInfo> = vec![];
    for m in loaded {
        let (ok, level, why) = loader_accepts(loader, game_version, &m.kinds, has_connector);
        if !ok {
            issues.push(issue(level, "loader", tr!("{0} : mauvais loader", m.name), format!("{why}."), vec![m.file.clone()], None));
        } else {
            usable.push(m);
        }
    }
    // Doublons (même identifiant dans deux fichiers)
    let mut by_id: Vec<(String, Vec<&ModInfo>)> = vec![];
    for m in &usable {
        let unique: HashSet<&String> = m.ids.iter().collect();
        let mut ordered: Vec<&String> = m.ids.iter().filter(|i| unique.contains(i)).collect();
        ordered.dedup();
        for id in ordered {
            match by_id.iter_mut().find(|(k, _)| k == id) {
                Some((_, l)) => {
                    if !l.iter().any(|x| std::ptr::eq(*x, *m)) {
                        l.push(m)
                    }
                }
                None => by_id.push((id.clone(), vec![m])),
            }
        }
    }
    for (id, list) in &by_id {
        if list.len() > 1 {
            issues.push(issue(
                "error",
                "duplicate",
                tr!("{0} est installé {1} fois", list[0].name, list.len()),
                tr!("Plusieurs fichiers déclarent l’identifiant « {0} » : gardez-en un seul (souvent le plus récent).", id),
                list.iter().map(|m| m.file.clone()).collect(),
                None,
            ));
        }
    }
    // Ensemble des identifiants disponibles et de leurs versions
    let mut available: HashMap<String, Option<String>> = HashMap::new();
    for m in &usable {
        for id in &m.ids {
            available.insert(id.clone(), m.version.clone());
        }
        for id in &m.provides {
            available.entry(id.clone()).or_insert(None);
        }
    }
    // MixinExtras est livré avec les loaders eux-mêmes (Fabric Loader depuis la 0.15)
    let old_fabric = loader == "fabric" && !loader_version.is_empty() && !satisfies(loader_version, &Dep { id: "fabricloader".into(), spec: vec![">=0.15.0".into()], maven: false });
    if !old_fabric {
        available.insert("mixinextras".into(), None);
    }
    let mc_ok = is_release_version(game_version);
    for m in &usable {
        if let Some(mc) = &m.minecraft {
            if mc_ok && !satisfies(game_version, mc) {
                issues.push(issue(
                    "error",
                    "game-version",
                    tr!("{0} : prévu pour une autre version de Minecraft", m.name),
                    tr!("Ce mod demande Minecraft {0} ; l’instance est en {1}.", spec_text(mc), game_version),
                    vec![m.file.clone()],
                    None,
                ));
            }
        }
        if let Some(l) = &m.loader {
            let dep_ok = if loader == "fabric" { l.id == "fabricloader" || l.id == "fabric-loader" } else { l.id == loader };
            if dep_ok && !loader_version.is_empty() && !satisfies(loader_version, l) {
                issues.push(issue(
                    "error",
                    "loader-version",
                    tr!("{0} : {1} trop ancien", m.name, loader_name(loader)),
                    tr!(
                        "Ce mod demande {0} {1} ; l’instance utilise la version {2}. Changez la version du loader dans les paramètres de l’instance.",
                        loader_name(loader),
                        spec_text(l),
                        loader_version
                    ),
                    vec![m.file.clone()],
                    None,
                ));
            }
        }
        for d in &m.depends {
            if BUILTIN.contains(&d.id.as_str()) {
                continue;
            }
            match available.get(&d.id) {
                None => issues.push(issue(
                    "error",
                    "missing-dep",
                    tr!("{0} : dépendance manquante", m.name),
                    tr!("Ce mod a besoin de « {0} » ({1}), qui n’est pas installé.", d.id, spec_text(d)),
                    vec![m.file.clone()],
                    Some(&d.id),
                )),
                Some(Some(v)) if !satisfies(v, d) => issues.push(issue(
                    "error",
                    "dep-version",
                    tr!("{0} : version de « {1} » incompatible", m.name, d.id),
                    tr!("Ce mod demande « {0} » {1} ; la version installée est {2}.", d.id, spec_text(d), v),
                    vec![m.file.clone()],
                    Some(&d.id),
                )),
                _ => {}
            }
        }
        for b in &m.breaks {
            let Some(v) = available.get(&b.id) else { continue };
            if BUILTIN.contains(&b.id.as_str()) {
                continue;
            }
            if v.as_ref().map(|v| satisfies(v, b)).unwrap_or(true) {
                let other = usable.iter().find(|x| x.ids.iter().any(|i| *i == b.id));
                let mut files = vec![m.file.clone()];
                if let Some(o) = other {
                    files.push(o.file.clone());
                }
                issues.push(issue(
                    "error",
                    "breaks",
                    tr!("{0} est incompatible avec {1}", m.name, other.map(|o| o.name.clone()).unwrap_or_else(|| b.id.clone())),
                    tr!("Le mod déclare une incompatibilité avec « {0} »{1} : retirez l’un des deux.", b.id, v.as_ref().map(|v| format!(" {v}")).unwrap_or_default()),
                    files,
                    None,
                ));
            }
        }
    }
    // Une même dépendance manquante n'est signalée qu'une fois par mod
    let mut seen = HashSet::new();
    issues.retain(|i| seen.insert(format!("{}|{}|{}", i["kind"].as_str().unwrap_or(""), i["title"].as_str().unwrap_or(""), i["dependency"].as_str().unwrap_or(""))));
    issues
}

// ------------------------------------------------------------------ point d'entrée

pub type DetailFn = Arc<dyn Fn(&str) + Send + Sync>;

pub async fn check_instance_mods(id: &str, on_detail: Option<DetailFn>, cancel: Option<CancellationToken>) -> Result<Value> {
    check_instance_mods_with(id, true, on_detail, cancel).await
}

pub async fn check_instance_mods_with(id: &str, security: bool, on_detail: Option<DetailFn>, cancel: Option<CancellationToken>) -> Result<Value> {
    let t0 = now_ms();
    let cfg = get_config(id)?;
    let dir = game_dir_of(id).join("mods");
    let mut names: Vec<String> = vec![];
    if let Ok(mut rd) = tokio::fs::read_dir(&dir).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            let n = e.file_name().to_string_lossy().to_string();
            let l = n.to_lowercase();
            if l.ends_with(".jar") || l.ends_with(".jar.disabled") {
                names.push(n);
            }
        }
    }
    names.sort();
    let enabled: Vec<String> = names.iter().filter(|n| n.to_lowercase().ends_with(".jar")).cloned().collect();
    let files: Vec<PathBuf> = enabled.iter().map(|n| dir.join(n)).collect();
    let mods: Vec<ModInfo> = tokio::task::spawn_blocking(move || files.iter().filter_map(|f| read_mod_info_sync(f).ok()).collect()).await?;
    let mut issues = analyse(&cfg, &mods);
    let mut scanned = 0;
    if security && !names.is_empty() {
        let files: Vec<PathBuf> = names.iter().map(|n| dir.join(n)).collect();
        scanned = files.len();
        let progress: Option<crate::content::security::ScanProgress> = on_detail.clone().map(|cb| {
            let f: crate::content::security::ScanProgress = Arc::new(move |done: usize, total: usize, _: &str| cb(&tr!("Analyse de sécurité des mods ({0}/{1})", done, total)));
            f
        });
        let (findings, _) = scan_jars(files, progress, cancel).await;
        for f in findings {
            let target = vstr(&f["target"]);
            let disabled = target.to_lowercase().ends_with(".disabled");
            let critical = f["level"] == "critical";
            issues.insert(
                0,
                json!({
                    "severity": if critical { "critical" } else { "warning" },
                    "kind": if critical { "malware" } else { "suspicious" },
                    "title": format!("{} : {}{}", basename(&target), f["title"].as_str().unwrap_or(""), if disabled { tr!(" (mod désactivé)") } else { String::new() }),
                    "detail": f["detail"],
                    "files": [target],
                }),
            );
        }
    }
    // Chemins relatifs au dossier mods pour l'affichage
    for i in issues.iter_mut() {
        let files: Vec<Value> = i["files"].as_array().cloned().unwrap_or_default().iter().map(|f| json!(basename(f.as_str().unwrap_or("")))).collect();
        i["files"] = json!(files);
    }
    let order = |s: &str| match s {
        "critical" => 0,
        "error" => 1,
        _ => 2,
    };
    issues.sort_by_key(|i| order(i["severity"].as_str().unwrap_or("")));
    Ok(json!({ "instanceId": id, "checkedAt": now_ms(), "mods": enabled.len(), "scanned": scanned, "issues": issues, "durationMs": now_ms() - t0 }))
}

/// Le lancement doit-il être interrompu ? (malware ou erreur bloquante)
pub fn blocking(r: &Value) -> bool {
    r["issues"].as_array().map(|a| a.iter().any(|i| i["severity"] == "critical" || i["severity"] == "error")).unwrap_or(false)
}
