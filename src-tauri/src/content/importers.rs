//! Import d'instances depuis d'autres launchers installés sur ce PC :
//! - launcher officiel (launcher_profiles.json, profils et dossiers de jeu personnalisés) ;
//! - Prism Launcher, PolyMC et MultiMC (instance.cfg + mmc-pack.json) ;
//! - application CurseForge (minecraftinstance.json).
//! Les fichiers sont COPIÉS : les instances d'origine ne sont jamais modifiées.
use anyhow::{anyhow, Result};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use super::modrinth::parse_date_ms;
use crate::instances::{create_instance, delete_instance, game_dir_of, list_instances, update_instance, CreateParams};
use crate::tasks::{run_task, TaskOpts, Update};
use crate::tr;
use crate::util::{absolute, dir_size, normalize, obj, truthy, vget, vstr};

// ------------------------------------------------------------------ emplacements par défaut

#[derive(Default)]
pub struct Roots {
    pub official: Vec<PathBuf>,
    pub prism: Vec<PathBuf>,
    pub curseforge: Vec<PathBuf>,
}

pub fn default_roots() -> Roots {
    // tests de bout en bout : emplacements simulés
    if let Ok(t) = std::env::var("LITHAVO_IMPORT_ROOTS") {
        if let Ok(r) = serde_json::from_str::<Value>(&t) {
            let list = |k: &str| r[k].as_array().into_iter().flatten().filter_map(|v| v.as_str().map(PathBuf::from)).collect();
            return Roots { official: list("official"), prism: list("prism"), curseforge: list("curseforge") };
        }
    }
    let home = dirs::home_dir().unwrap_or_default();
    let app_data = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(|| home.join("AppData").join("Roaming"));
    Roots {
        official: vec![app_data.join(".minecraft")],
        prism: vec![app_data.join("PrismLauncher"), app_data.join("PolyMC")],
        curseforge: vec![home.join("curseforge").join("minecraft").join("Instances")],
    }
}

// ------------------------------------------------------------------ éléments copiables

struct Part {
    id: &'static str,
    label: String,
    paths: &'static [&'static str],
    default_on: bool,
    mods_only: bool,
}

fn parts() -> Vec<Part> {
    vec![
        Part { id: "mods", label: tr!("Mods"), paths: &["mods"], default_on: true, mods_only: true },
        Part { id: "config", label: tr!("Configuration des mods"), paths: &["config", "defaultconfigs", "kubejs"], default_on: true, mods_only: true },
        Part { id: "saves", label: tr!("Mondes"), paths: &["saves"], default_on: true, mods_only: false },
        Part { id: "resourcepacks", label: tr!("Packs de ressources"), paths: &["resourcepacks"], default_on: true, mods_only: false },
        Part { id: "shaderpacks", label: tr!("Shaders"), paths: &["shaderpacks"], default_on: true, mods_only: false },
        Part { id: "options", label: tr!("Options du jeu et touches"), paths: &["options.txt", "optionsshaders.txt"], default_on: true, mods_only: false },
        Part { id: "servers", label: tr!("Liste des serveurs"), paths: &["servers.dat"], default_on: true, mods_only: false },
        Part { id: "screenshots", label: tr!("Captures d’écran"), paths: &["screenshots"], default_on: false, mods_only: false },
    ]
}

async fn stat(p: &Path) -> Option<std::fs::Metadata> {
    tokio::fs::metadata(p).await.ok()
}

async fn is_dir(p: &Path) -> bool {
    stat(p).await.is_some_and(|m| m.is_dir())
}

/// Entrées d'un dossier : (nom, dossier, fichier, lien symbolique).
async fn read_dir(p: &Path) -> Vec<(String, bool, bool, bool)> {
    let mut out = vec![];
    let Ok(mut rd) = tokio::fs::read_dir(p).await else { return out };
    while let Ok(Some(e)) = rd.next_entry().await {
        let Ok(ft) = e.file_type().await else { continue };
        out.push((e.file_name().to_string_lossy().into_owned(), ft.is_dir(), ft.is_file(), ft.is_symlink()));
    }
    out
}

async fn measure_parts(game_dir: &Path, loader: &str) -> Vec<Value> {
    let mut out = vec![];
    for part in parts() {
        if part.mods_only && loader == "vanilla" && part.id == "mods" {
            continue;
        }
        let (mut size, mut count, mut found) = (0u64, 0usize, false);
        for rel in part.paths {
            let p = game_dir.join(rel);
            let Some(st) = stat(&p).await else { continue };
            found = true;
            if st.is_dir() {
                size += dir_size(&p).await;
                let entries = read_dir(&p).await;
                count += match part.id {
                    "saves" => entries.iter().filter(|e| e.1).count(),
                    "mods" => entries
                        .iter()
                        .filter(|e| {
                            let l = e.0.to_lowercase();
                            e.2 && (l.ends_with(".jar") || l.ends_with(".jar.disabled"))
                        })
                        .count(),
                    "resourcepacks" | "shaderpacks" | "screenshots" => entries.len(),
                    _ => 0,
                };
            } else {
                size += st.len();
            }
        }
        if !found {
            continue;
        }
        if ["saves", "mods", "resourcepacks", "shaderpacks", "screenshots"].contains(&part.id) && count == 0 {
            continue;
        }
        out.push(obj(vec![
            ("id", Some(json!(part.id))),
            ("label", Some(json!(part.label))),
            ("size", Some(json!(size))),
            ("count", (count > 0).then(|| json!(count))),
            ("defaultOn", Some(json!(part.default_on && !(part.mods_only && loader == "vanilla")))),
        ]));
    }
    out
}

// ------------------------------------------------------------------ versions

static MC_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d+\.\d+(\.\d+)?$|^\d{2}w\d{2}[a-z]$|^\d+\.\d+(\.\d+)?-(pre|rc)\d+$").unwrap());

pub struct Parsed {
    pub game_version: Option<String>,
    pub loader: &'static str,
    pub loader_version: Option<String>,
    pub optifine: bool,
}

/// Forge : 1.20.1-forge-47.3.0 · 1.12.2-forge1.12.2-14.23.5.2847 · 1.7.10-Forge10.13.4.1614-1.7.10.
fn parse_forge(id: &str) -> Option<(String, String)> {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(\d+\.\d+(?:\.\d+)?)-forge(-?)(.*)$").unwrap());
    static NUM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d[\d.]*$").unwrap());
    let c = RE.captures(id)?;
    let mc = c[1].to_string();
    // le tiret facultatif après « forge » peut aussi appartenir au reste (cas sans tiret)
    let rests: Vec<String> = if c[2].is_empty() { vec![c[3].to_string()] } else { vec![c[3].to_string(), format!("-{}", &c[3])] };
    for rest in rests {
        let with_prefix = rest.strip_prefix(&format!("{mc}-")).map(String::from);
        for r in with_prefix.into_iter().chain(std::iter::once(rest.clone())) {
            let core = r.strip_suffix(&format!("-{mc}")).map(String::from);
            for v in core.into_iter().chain(std::iter::once(r.clone())) {
                if NUM.is_match(&v) {
                    return Some((mc, v));
                }
            }
        }
    }
    None
}

/// Identifiant de version du launcher officiel → version du jeu et loader.
pub fn parse_version_id(id: &str, inherits_from: Option<&str>) -> Parsed {
    static FABRIC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^fabric-loader-([^-]+)-(.+)$").unwrap());
    static QUILT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^quilt-loader-([^-]+)-(.+)$").unwrap());
    static NEO: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^neoforge-(.+)$").unwrap());
    static OPTIFINE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(\d+\.\d+(?:\.\d+)?)-OptiFine").unwrap());
    let inh = inherits_from.filter(|s| !s.is_empty()).map(String::from);
    let mk = |loader, lv: Option<String>, gv: Option<String>, optifine| Parsed { game_version: inh.clone().or(gv), loader, loader_version: lv, optifine };
    if let Some(m) = FABRIC.captures(id) {
        return mk("fabric", Some(m[1].into()), Some(m[2].into()), false);
    }
    if let Some(m) = QUILT.captures(id) {
        return mk("quilt", Some(m[1].into()), Some(m[2].into()), false);
    }
    if let Some(m) = NEO.captures(id) {
        return mk("neoforge", Some(m[1].into()), neoforge_mc(&m[1]), false);
    }
    if let Some((mc, v)) = parse_forge(id) {
        return mk("forge", Some(v), Some(mc), false);
    }
    if let Some(m) = OPTIFINE.captures(id) {
        return mk("vanilla", None, Some(m[1].into()), true);
    }
    if MC_RE.is_match(id) {
        return Parsed { game_version: Some(id.into()), loader: "vanilla", loader_version: None, optifine: false };
    }
    Parsed { game_version: inh, loader: "vanilla", loader_version: None, optifine: false }
}

/// `Number(x)` de JavaScript pour un texte.
fn js_number(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        0.0
    } else {
        t.parse().unwrap_or(f64::NAN)
    }
}

/// NeoForge 21.1.77 → Minecraft 1.21.1 ; 20.4.x → 1.20.4 ; 21.0.x → 1.21.
fn neoforge_mc(v: &str) -> Option<String> {
    let mut it = v.split('.');
    let a = js_number(it.next().unwrap_or(""));
    let b = it.next().map(js_number).unwrap_or(f64::NAN);
    if a == 0.0 || a.is_nan() || b.is_nan() {
        return None;
    }
    if a >= 26.0 {
        return Some(format!("{a}.{b}"));
    }
    Some(if b != 0.0 { format!("1.{a}.{b}") } else { format!("1.{a}") })
}

// ------------------------------------------------------------------ launcher officiel

async fn read_json_file(p: &Path) -> Option<Value> {
    let t = tokio::fs::read_to_string(p).await.ok()?;
    serde_json::from_str(t.strip_prefix('\u{feff}').unwrap_or(&t)).ok()
}

fn resolve(p: &Path) -> PathBuf {
    normalize(&absolute(p))
}

fn path_str(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

fn date_or_none(v: &Value) -> Option<Value> {
    let ms = parse_date_ms(v.as_str().unwrap_or(""));
    (ms != 0).then(|| json!(ms))
}

async fn scan_official(root: &Path) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut all: Vec<(String, Value)> = vec![];
    for f in ["launcher_profiles.json", "launcher_profiles_microsoft_store.json"] {
        let j = read_json_file(&root.join(f)).await.unwrap_or(Value::Null);
        for (id, p) in j["profiles"].as_object().into_iter().flatten() {
            let key = format!("{}|{}|{}", vstr(&p["lastVersionId"]), vstr(&p["gameDir"]), vstr(&p["name"]));
            if seen.insert(key) {
                all.push((id.clone(), p.clone()));
            }
        }
    }
    let game_dir_of_profile = |p: &Value| resolve(&if truthy(&p["gameDir"]) { PathBuf::from(vstr(&p["gameDir"])) } else { root.to_path_buf() });
    // nombre de profils partageant chaque dossier de jeu
    let mut share: HashMap<String, usize> = HashMap::new();
    for (_, p) in &all {
        *share.entry(path_str(&game_dir_of_profile(p)).to_lowercase()).or_default() += 1;
    }
    let mut latest: Option<Value> = None;
    let mut out = vec![];
    for (id, p) in &all {
        let mut warnings: Vec<String> = vec![];
        let ty = vget(p, "type");
        let mut vid = vstr(&p["lastVersionId"]);
        if ty == "latest-release" || ty == "latest-snapshot" || vid == "latest-release" || vid == "latest-snapshot" {
            if latest.is_none() {
                latest = crate::core::versions::get_manifest(false).await.ok().map(|m| m["latest"].clone());
            }
            let snap = ty == "latest-snapshot" || vid == "latest-snapshot";
            vid = latest.as_ref().map(|l| vstr(&l[if snap { "snapshot" } else { "release" }])).unwrap_or_default();
        }
        if vid.is_empty() {
            continue;
        }
        let vjson = read_json_file(&root.join("versions").join(&vid).join(format!("{vid}.json"))).await.unwrap_or(Value::Null);
        let parsed = parse_version_id(&vid, vjson["inheritsFrom"].as_str());
        let Some(gv) = parsed.game_version.clone() else { continue };
        if parsed.optifine {
            warnings.push(tr!("OptiFine n’est pas importé : utilisez Fabric avec les sélections « Performances » et « Shaders » de Lithavo."));
        }
        let game_dir = game_dir_of_profile(p);
        let shared = share.get(&path_str(&game_dir).to_lowercase()).copied().unwrap_or(0) > 1;
        if shared {
            warnings.push(tr!("Ce dossier de jeu est partagé avec d’autres profils : ses mondes et options seront copiés dans chaque instance importée."));
        }
        let name = if truthy(&p["name"]) {
            vstr(&p["name"])
        } else if ty == "latest-release" {
            tr!("Dernière version (launcher officiel)")
        } else if ty == "latest-snapshot" {
            tr!("Dernier snapshot (launcher officiel)")
        } else {
            tr!("Minecraft {0}", gv)
        };
        static MEM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"-Xmx(\d+)([gGmM])").unwrap());
        let java_args = vstr(&p["javaArgs"]);
        let mem = MEM.captures(&java_args).map(|m| m[1].parse::<f64>().unwrap_or(0.0) * if m[2].eq_ignore_ascii_case("g") { 1024.0 } else { 1.0 });
        out.push(obj(vec![
            ("key", Some(json!(format!("official:{}:{id}", path_str(root))))),
            ("source", Some(json!("official"))),
            ("sourceLabel", Some(json!(tr!("Launcher officiel")))),
            ("name", Some(json!(name))),
            ("gameVersion", Some(json!(gv))),
            ("loader", Some(json!(parsed.loader))),
            ("loaderVersion", parsed.loader_version.map(Value::String)),
            ("gameDir", Some(json!(path_str(&game_dir)))),
            ("shared", Some(json!(shared))),
            ("lastPlayed", date_or_none(&p["lastUsed"])),
            ("memoryMax", mem.map(|m| json!(m as u64))),
            ("parts", Some(json!(measure_parts(&game_dir, parsed.loader).await))),
            ("warnings", Some(json!(warnings))),
        ]));
    }
    out.sort_by(|a, b| b["lastPlayed"].as_f64().unwrap_or(0.0).total_cmp(&a["lastPlayed"].as_f64().unwrap_or(0.0)));
    out
}

// ------------------------------------------------------------------ Prism / PolyMC / MultiMC

fn parse_ini(text: &str) -> HashMap<String, String> {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*([^#;=\[\]]+?)\s*=\s*(.*)$").unwrap());
    let mut out = HashMap::new();
    for line in text.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        let Some(m) = RE.captures(line) else { continue };
        let mut v = m[2].trim().to_string();
        if v.len() >= 2 && v.starts_with('"') && v.ends_with('"') {
            v = v[1..v.len() - 1].replace("\\\"", "\"").replace("\\\\", "\\");
        }
        out.insert(m[1].to_string(), v);
    }
    out
}

fn prism_loader(uid: &str) -> Option<&'static str> {
    match uid {
        "net.fabricmc.fabric-loader" => Some("fabric"),
        "org.quiltmc.quilt-loader" => Some("quilt"),
        "net.minecraftforge" => Some("forge"),
        "net.neoforged" => Some("neoforge"),
        _ => None,
    }
}

fn base_name(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Une instance au format MultiMC (dossier contenant instance.cfg).
async fn read_multimc_instance(dir: &Path, label: &str, source: &str) -> Option<Value> {
    let cfg_text = tokio::fs::read_to_string(dir.join("instance.cfg")).await.ok()?;
    let cfg = parse_ini(&cfg_text);
    let pack = read_json_file(&dir.join("mmc-pack.json")).await.unwrap_or(Value::Null);
    let (mut game_version, mut loader, mut loader_version) = (None::<String>, "vanilla", None::<String>);
    let mut warnings: Vec<String> = vec![];
    let ver = |c: &Value| if truthy(&c["version"]) { c["version"].as_str().map(String::from) } else { c["cachedVersion"].as_str().map(String::from) };
    for c in pack["components"].as_array().into_iter().flatten() {
        let uid = vget(c, "uid");
        if uid == "net.minecraft" {
            game_version = ver(c);
        } else if let Some(l) = prism_loader(uid) {
            loader = l;
            loader_version = ver(c);
        } else if uid == "com.mumfrey.liteloader" {
            warnings.push(tr!("LiteLoader n’est pas pris en charge par Lithavo : ses mods ne seront pas chargés."));
        }
    }
    let game_version = game_version.filter(|s| !s.is_empty()).or_else(|| cfg.get("IntendedVersion").cloned().filter(|s| !s.is_empty()))?;
    let game_dir = if is_dir(&dir.join(".minecraft")).await { dir.join(".minecraft") } else { dir.join("minecraft") };
    let num = |k: &str| cfg.get(k).map(|s| js_number(s)).unwrap_or(f64::NAN);
    let played = num("totalTimePlayed");
    let last = num("lastLaunchTime");
    let max_mem = num("MaxMemAlloc");
    let parts = if stat(&game_dir).await.is_some() { measure_parts(&game_dir, loader).await } else { vec![] };
    Some(obj(vec![
        ("key", Some(json!(format!("{source}:{}", path_str(dir))))),
        ("source", Some(json!(source))),
        ("sourceLabel", Some(json!(label))),
        ("name", Some(json!(cfg.get("name").filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| base_name(dir))))),
        ("gameVersion", Some(json!(game_version))),
        ("loader", Some(json!(loader))),
        ("loaderVersion", loader_version.filter(|s| !s.is_empty()).map(Value::String)),
        ("gameDir", Some(json!(path_str(&game_dir)))),
        ("shared", Some(json!(false))),
        ("lastPlayed", (last.is_finite() && last != 0.0).then(|| json!(last))),
        ("playTime", (played > 0.0).then(|| json!(played.round() as u64))),
        ("memoryMax", (cfg.get("OverrideMemory").map(|s| s == "true").unwrap_or(false) && max_mem.is_finite() && max_mem != 0.0).then(|| json!(max_mem))),
        ("parts", Some(json!(parts))),
        ("warnings", Some(json!(warnings))),
    ]))
}

/// Dossier d'un launcher Prism/PolyMC/MultiMC (avec son .cfg) ou directement son dossier instances.
async fn scan_multimc_root(root: &Path) -> Vec<Value> {
    let mut instances_dir = root.join("instances");
    let (mut label, mut source) = ("MultiMC", "multimc");
    for (cfg_name, l, s) in [("prismlauncher.cfg", "Prism Launcher", "prism"), ("polymc.cfg", "PolyMC", "prism"), ("multimc.cfg", "MultiMC", "multimc")] {
        let Ok(t) = tokio::fs::read_to_string(root.join(cfg_name)).await else { continue };
        label = l;
        source = s;
        if let Some(d) = parse_ini(&t).get("InstanceDir").filter(|d| !d.is_empty()) {
            let p = PathBuf::from(d);
            instances_dir = if p.is_absolute() { p } else { root.join(d) };
        }
        break;
    }
    if !is_dir(&instances_dir).await {
        instances_dir = root.to_path_buf();
    }
    let mut out = vec![];
    for (name, dir, _, _) in read_dir(&instances_dir).await {
        if !dir || name.starts_with('.') || name == "_LAUNCHER_TEMP" || name == "_MMC_TEMP" {
            continue;
        }
        if let Some(c) = read_multimc_instance(&instances_dir.join(&name), label, source).await {
            out.push(c);
        }
    }
    out
}

// ------------------------------------------------------------------ CurseForge

/// Loader d'une instance de l'application CurseForge.
pub fn parse_curseforge_loader(name: &str, ty: Option<u64>) -> (&'static str, Option<String>) {
    static NEO: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^neoforge-(.+)$").unwrap());
    static FORGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^forge-(.+)$").unwrap());
    static FABRIC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^fabric-([^-]+)-").unwrap());
    static QUILT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^quilt-([^-]+)-").unwrap());
    for (re, l) in [(&NEO, "neoforge"), (&FORGE, "forge"), (&FABRIC, "fabric"), (&QUILT, "quilt")] {
        if let Some(m) = re.captures(name) {
            return (l, Some(m[1].to_string()));
        }
    }
    let l = match ty {
        Some(1) => "forge",
        Some(4) => "fabric",
        Some(5) => "quilt",
        Some(6) => "neoforge",
        _ => "vanilla",
    };
    (l, None)
}

async fn read_curseforge_instance(dir: &Path) -> Option<Value> {
    let j = read_json_file(&dir.join("minecraftinstance.json")).await?;
    let gv = if truthy(&j["gameVersion"]) { vstr(&j["gameVersion"]) } else { vstr(&j["baseModLoader"]["minecraftVersion"]) };
    if gv.is_empty() {
        return None;
    }
    let (loader, loader_version) = if truthy(&j["baseModLoader"]) { parse_curseforge_loader(vget(&j["baseModLoader"], "name"), j["baseModLoader"]["type"].as_u64()) } else { ("vanilla", None) };
    let mut warnings: Vec<String> = vec![];
    if truthy(&j["installedModpack"]) {
        warnings.push(tr!("Modpack CurseForge : ses mises à jour ne seront pas suivies par Lithavo (le contenu actuel est copié tel quel)."));
    }
    let mem = match &j["allocatedMemory"] {
        Value::Number(n) => n.as_f64().unwrap_or(0.0),
        Value::String(s) => js_number(s),
        _ => 0.0,
    };
    Some(obj(vec![
        ("key", Some(json!(format!("curseforge:{}", path_str(dir))))),
        ("source", Some(json!("curseforge"))),
        ("sourceLabel", Some(json!("CurseForge"))),
        ("name", Some(json!(if truthy(&j["name"]) { vstr(&j["name"]) } else { base_name(dir) }))),
        ("gameVersion", Some(json!(gv))),
        ("loader", Some(json!(loader))),
        ("loaderVersion", loader_version.map(Value::String)),
        ("gameDir", Some(json!(path_str(dir)))),
        ("shared", Some(json!(false))),
        ("lastPlayed", date_or_none(&j["lastPlayed"])),
        ("memoryMax", (mem > 0.0).then(|| json!(mem))),
        ("parts", Some(json!(measure_parts(dir, loader).await))),
        ("warnings", Some(json!(warnings))),
    ]))
}

async fn scan_curseforge_root(root: &Path) -> Vec<Value> {
    if let Some(single) = read_curseforge_instance(root).await {
        return vec![single];
    }
    let mut out = vec![];
    for (name, dir, _, _) in read_dir(root).await {
        if dir {
            if let Some(c) = read_curseforge_instance(&root.join(name)).await {
                out.push(c);
            }
        }
    }
    out
}

// ------------------------------------------------------------------ détection

async fn mark_imported(mut list: Vec<Value>) -> Vec<Value> {
    let mut by: HashMap<String, Value> = HashMap::new();
    for i in list_instances().await {
        if truthy(&i["importedFrom"]) {
            by.insert(vstr(&i["importedFrom"]), i["name"].clone());
        }
    }
    for c in list.iter_mut() {
        if let Some(n) = by.get(vget(c, "key")) {
            c["alreadyImported"] = n.clone();
        }
    }
    list
}

fn source_info(source: &str, label: &str, root: &Path, candidates: Vec<Value>) -> Value {
    json!({ "source": source, "label": label, "root": path_str(root), "candidates": candidates })
}

fn has_profiles(dir: &Path) -> bool {
    dir.join("launcher_profiles.json").exists() || dir.join("launcher_profiles_microsoft_store.json").exists()
}

pub async fn detect_sources(roots: Roots) -> Vec<Value> {
    let mut out = vec![];
    for r in &roots.official {
        if has_profiles(r) {
            out.push(source_info("official", &tr!("Launcher officiel"), r, mark_imported(scan_official(r).await).await));
        }
    }
    for r in &roots.prism {
        if !is_dir(r).await {
            continue;
        }
        let c = scan_multimc_root(r).await;
        let label = c.first().map(|x| vstr(&x["sourceLabel"])).unwrap_or_else(|| base_name(r));
        out.push(source_info("prism", &label, r, mark_imported(c).await));
    }
    for r in &roots.curseforge {
        if is_dir(r).await {
            out.push(source_info("curseforge", "CurseForge", r, mark_imported(scan_curseforge_root(r).await).await));
        }
    }
    out
}

/// Dossier choisi à la main : launcher MultiMC portable, dossier d'instances, instance seule, .minecraft…
pub async fn scan_folder(dir: &Path) -> Result<Option<Value>> {
    if !is_dir(dir).await {
        return Err(anyhow!(tr!("Dossier introuvable.")));
    }
    if has_profiles(dir) {
        return Ok(Some(source_info("official", &tr!("Launcher officiel"), dir, mark_imported(scan_official(dir).await).await)));
    }
    if dir.join("minecraftinstance.json").exists() || !scan_curseforge_root(dir).await.is_empty() {
        return Ok(Some(source_info("curseforge", "CurseForge", dir, mark_imported(scan_curseforge_root(dir).await).await)));
    }
    if dir.join("instance.cfg").exists() {
        let c = read_multimc_instance(dir, "MultiMC / Prism", "multimc").await;
        return Ok(Some(source_info("multimc", &tr!("MultiMC / Prism"), dir, mark_imported(c.into_iter().collect()).await)));
    }
    let c = scan_multimc_root(dir).await;
    if let Some(first) = c.first() {
        let (s, l) = (vstr(&first["source"]), vstr(&first["sourceLabel"]));
        return Ok(Some(source_info(&s, &l, dir, mark_imported(c).await)));
    }
    Ok(None)
}

// ------------------------------------------------------------------ copie

/// Fichiers d'un dossier (chemin relatif, taille), liens symboliques exclus ; un fichier seul donne ("", taille).
fn list_files(src: &Path, rel: &Path, out: &mut Vec<(PathBuf, u64)>) {
    let Ok(st) = std::fs::metadata(src) else { return };
    if st.is_file() {
        out.push((rel.to_path_buf(), st.len()));
        return;
    }
    let Ok(rd) = std::fs::read_dir(src) else { return };
    for e in rd.flatten() {
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let r = rel.join(e.file_name());
        if ft.is_dir() {
            list_files(&e.path(), &r, out);
        } else if ft.is_file() {
            out.push((r, e.metadata().map(|m| m.len()).unwrap_or(0)));
        }
    }
}

/// Importe les instances demandées (requêtes de l'interface : candidate, parts, name?).
pub async fn run_import(reqs: Vec<Value>) -> Result<Value> {
    if reqs.is_empty() {
        return Ok(json!({ "created": [], "errors": [] }));
    }
    let title = if reqs.len() > 1 {
        tr!("Import de {0} instances", reqs.len())
    } else {
        let r = &reqs[0];
        tr!("Import de {0}", if truthy(&r["name"]) { vstr(&r["name"]) } else { vstr(&r["candidate"]["name"]) })
    };
    run_task(&title, TaskOpts { cancellable: Some(true), ..Default::default() }, move |task| async move {
        let mut created = vec![];
        let mut errors: Vec<String> = vec![];
        // inventaire de tous les fichiers à copier, pour une progression juste
        let mut plans: Vec<(Value, Vec<(PathBuf, PathBuf, u64)>)> = vec![];
        let mut total = 0u64;
        for req in &reqs {
            let game_dir = PathBuf::from(vstr(&req["candidate"]["gameDir"]));
            let wanted: Vec<String> = req["parts"].as_array().into_iter().flatten().filter_map(|p| p.as_str().map(String::from)).collect();
            let rels: Vec<&str> = parts().iter().filter(|p| wanted.iter().any(|w| w == p.id)).flat_map(|p| p.paths.iter().copied()).collect();
            let gd = game_dir.clone();
            let files = tokio::task::spawn_blocking(move || {
                let mut files = vec![];
                for rel in rels {
                    let mut found = vec![];
                    list_files(&gd.join(rel), Path::new(""), &mut found);
                    for (f, size) in found {
                        let r = if f.as_os_str().is_empty() { PathBuf::from(rel) } else { Path::new(rel).join(f) };
                        // les verrous de session d'un monde ouvert ne sont pas utiles
                        if r.file_name().is_some_and(|n| n == "session.lock") {
                            continue;
                        }
                        files.push((gd.join(&r), r, size));
                    }
                }
                files
            })
            .await?;
            total += files.iter().map(|f| f.2).sum::<u64>();
            plans.push((req.clone(), files));
        }
        let mut done = 0u64;
        for (req, files) in plans {
            task.check()?;
            let c = &req["candidate"];
            let name = if truthy(&req["name"]) { vstr(&req["name"]) } else { vstr(&c["name"]) };
            task.detail(tr!("Création de « {0} »", name));
            let inst = create_instance(CreateParams {
                name,
                game_version: vstr(&c["gameVersion"]),
                loader: c["loader"].as_str().unwrap_or("vanilla").to_string(),
                loader_version: c["loaderVersion"].as_str().filter(|s| !s.is_empty()).map(String::from),
                icon: None,
                modpack: None,
                install: false,
                extra: Map::new(),
            })
            .await?;
            let id = vstr(&inst["id"]);
            let inst_name = vstr(&inst["name"]);
            let mut patch = Map::new();
            patch.insert("importedFrom".into(), c["key"].clone());
            patch.insert("playTime".into(), if truthy(&c["playTime"]) { c["playTime"].clone() } else { json!(0) });
            patch.insert("lastPlayed".into(), c["lastPlayed"].clone());
            if truthy(&c["memoryMax"]) {
                patch.insert("memoryMax".into(), c["memoryMax"].clone());
            }
            update_instance(&id, patch).await?;
            let gd = game_dir_of(&id);
            let mut failed = 0;
            for (from, rel, size) in &files {
                if let Err(e) = task.check() {
                    // annulé : l'instance incomplète est retirée (les fichiers d'origine ne sont pas touchés)
                    let _ = delete_instance(&id).await;
                    return Err(e);
                }
                let to = gd.join(rel);
                let ok = async {
                    if let Some(parent) = to.parent() {
                        tokio::fs::create_dir_all(parent).await?;
                    }
                    tokio::fs::copy(from, &to).await?;
                    anyhow::Ok(())
                }
                .await;
                if ok.is_err() {
                    failed += 1;
                }
                done += size;
                task.update(Update { progress: Some(if total > 0 { done as f64 / total as f64 } else { 1.0 }), detail: Some(format!("{inst_name} · {}", rel.to_string_lossy())), ..Default::default() });
            }
            if failed > 0 {
                errors.push(tr!("{0} : {1} fichier(s) non copié(s) (fichier ouvert par un autre programme ?)", inst_name, failed));
            }
            created.push(json!({ "id": id, "name": inst_name }));
        }
        Ok(json!({ "created": created, "errors": errors }))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifiants_de_version() {
        let p = parse_version_id("1.20.1-forge-47.3.0", None);
        assert_eq!((p.loader, p.loader_version.as_deref(), p.game_version.as_deref()), ("forge", Some("47.3.0"), Some("1.20.1")));
        let p = parse_version_id("1.12.2-forge1.12.2-14.23.5.2847", None);
        assert_eq!((p.loader, p.loader_version.as_deref(), p.game_version.as_deref()), ("forge", Some("14.23.5.2847"), Some("1.12.2")));
        let p = parse_version_id("1.7.10-Forge10.13.4.1614-1.7.10", None);
        assert_eq!((p.loader, p.loader_version.as_deref(), p.game_version.as_deref()), ("forge", Some("10.13.4.1614"), Some("1.7.10")));
        let p = parse_version_id("fabric-loader-0.16.9-1.21.1", None);
        assert_eq!((p.loader, p.loader_version.as_deref(), p.game_version.as_deref()), ("fabric", Some("0.16.9"), Some("1.21.1")));
        let p = parse_version_id("neoforge-21.1.77", None);
        assert_eq!(p.game_version.as_deref(), Some("1.21.1"));
        assert_eq!(parse_version_id("neoforge-21.0.3", None).game_version.as_deref(), Some("1.21"));
        assert_eq!(parse_version_id("neoforge-26.1.0", None).game_version.as_deref(), Some("26.1"));
        let p = parse_version_id("1.20.1-OptiFine_HD_U_I6", None);
        assert!(p.optifine && p.loader == "vanilla");
        assert_eq!(parse_version_id("24w14a", None).game_version.as_deref(), Some("24w14a"));
        assert_eq!(parse_version_id("Mon profil", Some("1.19.4")).game_version.as_deref(), Some("1.19.4"));
        assert_eq!(parse_curseforge_loader("forge-47.2.0", Some(1)), ("forge", Some("47.2.0".into())));
        assert_eq!(parse_curseforge_loader("fabric-0.15.11-1.20.4", None), ("fabric", Some("0.15.11".into())));
        assert_eq!(parse_curseforge_loader("", Some(6)), ("neoforge", None));
    }

    #[test]
    fn fichier_ini() {
        let ini = parse_ini("name=\"Mon \\\"pack\\\"\"\r\nInstanceDir = instances\r\n[General]\r\n# commentaire\r\n");
        assert_eq!(ini.get("name").map(String::as_str), Some("Mon \"pack\""));
        assert_eq!(ini.get("InstanceDir").map(String::as_str), Some("instances"));
    }
}
