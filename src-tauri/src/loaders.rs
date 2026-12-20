//! Loaders : Fabric, Quilt (profils JSON), Forge et NeoForge (installateur officiel réimplémenté : bibliothèques puis
//! « processors » qui patchent le jeu).
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::core::downloader::{download_all, DlItem, DlOptions, Verify};
use crate::core::install::{install_version, InstallOptions};
use crate::core::java::{hidden_command, java_exe};
use crate::core::versions::{resolve_version, version_jar_path, version_json_path};
use crate::net::{cached, encode_uri_component as enc, get_value, Opts};
use crate::tr;
use crate::util::*;

const FABRIC_META: &str = "https://meta.fabricmc.net/v2";
const QUILT_META: &str = "https://meta.quiltmc.org/v3";
const FORGE_MAVEN: &str = "https://maven.minecraftforge.net";
const NEOFORGE_MAVEN: &str = "https://maven.neoforged.net/releases";
const FORGE_META: &str = "https://files.minecraftforge.net/net/minecraftforge/forge/maven-metadata.json";
const FORGE_PROMOS: &str = "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json";
const NEO_VERSIONS: &str = "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge";
const NEO_FORGE_VERSIONS: &str = "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/forge";

// ------------------------------------------------------------ versions disponibles

#[derive(PartialEq)]
enum Part {
    N(u64),
    S(String),
}

fn parts(v: &str) -> Vec<Part> {
    v.split(|c| matches!(c, '.' | '-' | '+'))
        .map(|x| if !x.is_empty() && x.chars().all(|c| c.is_ascii_digit()) { x.parse().map(Part::N).unwrap_or(Part::S(x.into())) } else { Part::S(x.into()) })
        .collect()
}

pub fn cmp_version(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    let (pa, pb) = (parts(a), parts(b));
    for i in 0..pa.len().max(pb.len()) {
        match (pa.get(i), pb.get(i)) {
            (None, _) => return Less,
            (_, None) => return Greater,
            (Some(Part::N(x)), Some(Part::N(y))) => {
                if x != y {
                    return x.cmp(y);
                }
            }
            (Some(x), Some(y)) => {
                let sx = match x {
                    Part::N(n) => n.to_string(),
                    Part::S(s) => s.clone(),
                };
                let sy = match y {
                    Part::N(n) => n.to_string(),
                    Part::S(s) => s.clone(),
                };
                if sx != sy {
                    return if sx < sy { Less } else { Greater };
                }
            }
        }
    }
    Equal
}

/// Version Minecraft d'une version NeoForge (20.4.x → 1.20.4, 21.0.x → 1.21, 26.1.0.x → 26.1, 26.1.2.x → 26.1.2).
pub fn neoforge_to_mc(v: &str) -> String {
    let nums: Vec<u64> = v.split(|c| c == '.' || c == '-').map(|x| x.parse().unwrap_or(0)).collect();
    let (maj, min, patch) = (nums.first().copied().unwrap_or(0), nums.get(1).copied().unwrap_or(0), nums.get(2).copied().unwrap_or(0));
    if maj >= 26 {
        return if patch > 0 { format!("{maj}.{min}.{patch}") } else { format!("{maj}.{min}") };
    }
    if min == 0 {
        format!("1.{maj}")
    } else {
        format!("1.{maj}.{min}")
    }
}

fn strs(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

pub async fn list_loader_versions(loader: &str, mc: &str) -> Result<Vec<Value>> {
    Ok(match loader {
        "fabric" => {
            let list = cached(&format!("{FABRIC_META}/versions/loader/{}", enc(mc)), 30 * 60 * 1000).await?;
            list.as_array().cloned().unwrap_or_default().iter().map(|e| json!({ "version": e["loader"]["version"], "stable": truthy(&e["loader"]["stable"]) })).collect()
        }
        "quilt" => {
            let re = regex::Regex::new(r"(?i)beta|alpha|pre").unwrap();
            let list = cached(&format!("{QUILT_META}/versions/loader/{}", enc(mc)), 30 * 60 * 1000).await?;
            list.as_array().cloned().unwrap_or_default().iter().map(|e| json!({ "version": e["loader"]["version"], "stable": !re.is_match(e["loader"]["version"].as_str().unwrap_or("")) })).collect()
        }
        "forge" => {
            let meta = cached(FORGE_META, 3600 * 1000).await?;
            let promos = cached(FORGE_PROMOS, 3600 * 1000).await.unwrap_or(json!({ "promos": {} }));
            let rec = promos["promos"][format!("{mc}-recommended")].as_str().map(String::from);
            let latest = promos["promos"][format!("{mc}-latest")].as_str().map(String::from);
            let mut list = strs(&meta[mc]);
            list.sort_by(|a, b| cmp_version(b, a));
            list.into_iter()
                .map(|full| {
                    let short = full.split('-').nth(1).map(String::from);
                    let recommended = short.is_some() && short == rec;
                    json!({ "version": full, "recommended": recommended, "stable": recommended || (short.is_some() && short == latest) })
                })
                .collect()
        }
        "neoforge" => {
            if mc == "1.20.1" {
                let r = cached(NEO_FORGE_VERSIONS, 3600 * 1000).await?;
                let mut v: Vec<String> = strs(&r["versions"]).into_iter().filter(|v| v.starts_with("1.20.1-")).collect();
                v.sort_by(|a, b| cmp_version(b, a));
                return Ok(v.into_iter().map(|x| json!({ "version": x, "stable": !x.contains("beta") })).collect());
            }
            let r = cached(NEO_VERSIONS, 3600 * 1000).await?;
            let mut v: Vec<String> = strs(&r["versions"]).into_iter().filter(|v| neoforge_to_mc(v) == mc).collect();
            v.sort_by(|a, b| cmp_version(b, a));
            v.into_iter().map(|x| json!({ "version": x, "stable": !x.contains("beta") && !x.contains("alpha") })).collect()
        }
        _ => vec![],
    })
}

/// Versions de Minecraft prises en charge par un loader (pour filtrer l'interface).
pub async fn loader_game_versions(loader: &str) -> Option<Vec<String>> {
    let r: Result<Vec<String>> = async {
        Ok(match loader {
            "fabric" => cached(&format!("{FABRIC_META}/versions/game"), 3600 * 1000).await?.as_array().cloned().unwrap_or_default().iter().map(|v| vstr(&v["version"])).collect(),
            "quilt" => cached(&format!("{QUILT_META}/versions/game"), 3600 * 1000).await?.as_array().cloned().unwrap_or_default().iter().map(|v| vstr(&v["version"])).collect(),
            "forge" => cached(FORGE_META, 3600 * 1000).await?.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default(),
            "neoforge" => {
                let r = cached(NEO_VERSIONS, 3600 * 1000).await?;
                let mut out = vec!["1.20.1".to_string()];
                for v in strs(&r["versions"]) {
                    let m = neoforge_to_mc(&v);
                    if !out.contains(&m) {
                        out.push(m);
                    }
                }
                out
            }
            _ => return Err(anyhow!("")),
        })
    }
    .await;
    r.ok()
}

fn pick_default(list: &[Value]) -> Option<String> {
    list.iter()
        .find(|v| truthy(&v["recommended"]))
        .or_else(|| list.iter().find(|v| truthy(&v["stable"])))
        .or_else(|| list.first())
        .and_then(|v| v["version"].as_str().map(String::from))
}

pub async fn resolve_default_loader_version(loader: &str, mc: &str) -> Result<Option<String>> {
    if loader == "vanilla" {
        return Ok(None);
    }
    Ok(pick_default(&list_loader_versions(loader, mc).await?))
}

// ------------------------------------------------------------ installation

/// Installe un loader et renvoie l'identifiant de version à lancer.
pub async fn install_loader(loader: &str, mc: &str, loader_version: Option<&str>, opts: &InstallOptions) -> Result<String> {
    if loader == "vanilla" {
        return Ok(mc.to_string());
    }
    let lv = match loader_version.filter(|v| !v.is_empty()) {
        Some(v) => v.to_string(),
        None => {
            let list = list_loader_versions(loader, mc).await?;
            pick_default(&list).ok_or_else(|| anyhow!(tr!("Aucune version de {0} disponible pour Minecraft {1}.", loader, mc)))?
        }
    };
    match loader {
        "fabric" => install_profile_json(&format!("{FABRIC_META}/versions/loader/{}/{}/profile/json", enc(mc), enc(&lv)), opts).await,
        "quilt" => install_profile_json(&format!("{QUILT_META}/versions/loader/{}/{}/profile/json", enc(mc), enc(&lv)), opts).await,
        "forge" | "neoforge" => install_forge_like(loader, mc, &lv, opts).await,
        _ => Err(anyhow!(tr!("Loader inconnu : {0}", loader))),
    }
}

fn stage(opts: &InstallOptions, s: &str) {
    if let Some(f) = &opts.on_stage {
        f(s);
    }
}

async fn install_profile_json(url: &str, opts: &InstallOptions) -> Result<String> {
    stage(opts, &tr!("Profil du loader"));
    let mut json = get_value(url, &Opts::default()).await?;
    // Quilt : la bibliothèque « hashed » n'est plus nécessaire quand intermediary est présent.
    if let Some(libs) = json["libraries"].as_array().cloned() {
        if libs.iter().any(|l| l["name"].as_str().unwrap_or("").starts_with("net.fabricmc:intermediary")) {
            json["libraries"] = Value::Array(libs.into_iter().filter(|l| !l["name"].as_str().unwrap_or("").starts_with("org.quiltmc:hashed")).collect());
        }
    }
    let id = vstr(&json["id"]);
    write_json(&version_json_path(&id), &json, true).await?;
    Ok(id)
}

fn forge_installer_url(kind: &str, version: &str) -> String {
    if kind == "forge" {
        return format!("{FORGE_MAVEN}/net/minecraftforge/forge/{version}/forge-{version}-installer.jar");
    }
    if version.starts_with("1.20.1-") {
        return format!("{NEOFORGE_MAVEN}/net/neoforged/forge/{version}/forge-{version}-installer.jar");
    }
    format!("{NEOFORGE_MAVEN}/net/neoforged/neoforge/{version}/neoforge-{version}-installer.jar")
}

/// Contenu d'une entrée d'archive zip.
pub fn zip_entry(zip: &mut zip::ZipArchive<std::fs::File>, name: &str) -> Option<Vec<u8>> {
    let mut e = zip.by_name(name).ok()?;
    let mut buf = vec![];
    e.read_to_end(&mut buf).ok()?;
    Some(buf)
}

pub fn open_zip(p: &Path) -> Result<zip::ZipArchive<std::fs::File>> {
    Ok(zip::ZipArchive::new(std::fs::File::open(p)?)?)
}

fn read_manifest_main_class(jar: &Path) -> Result<String> {
    let mut z = open_zip(jar)?;
    let text = zip_entry(&mut z, "META-INF/MANIFEST.MF").map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default();
    let re = regex::Regex::new(r"(?m)^Main-Class:\s*(.+)$").unwrap();
    re.captures(&text)
        .map(|c| c[1].trim().to_string())
        .ok_or_else(|| anyhow!(tr!("Main-Class introuvable dans {0}", jar.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default())))
}

async fn run_java(java: &Path, args: &[String], cwd: &Path, cancel: Option<&tokio_util::sync::CancellationToken>) -> Result<String> {
    let mut cmd = hidden_command(java);
    cmd.args(args).current_dir(cwd).stdin(std::process::Stdio::null()).kill_on_drop(true);
    let fut = cmd.output();
    let out = match cancel {
        Some(t) => tokio::select! { o = fut => o?, _ = t.cancelled() => return Err(cancelled()) },
        None => fut.await?,
    };
    let mut text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    if text.len() > 200_000 {
        text = text[text.len() - 100_000..].to_string();
    }
    if out.status.success() {
        return Ok(text);
    }
    let tail: String = text.chars().rev().take(1500).collect::<Vec<_>>().into_iter().rev().collect();
    Err(anyhow!(tr!("Processeur Forge en échec (code {0}) :\n{1}", out.status.code().map(|c| c.to_string()).unwrap_or_else(|| "null".into()), tail)))
}

fn old_launchwrapper(name: &str) -> bool {
    name == "net.minecraft:launchwrapper:1.9" || name == "net.minecraft:launchwrapper:1.10"
}

/// Profil de loader présent et complet (les anciens Forge sans launchwrapper valable sont refaits).
pub async fn profile_ready(id: &str) -> bool {
    if !exists(&version_json_path(id)).await {
        return false;
    }
    let Ok((json, _)) = resolve_version(id).await else { return false };
    json["mainClass"] != "net.minecraft.launchwrapper.Launch"
        || json["libraries"].as_array().map(|a| a.iter().any(|l| {
            let n = l["name"].as_str().unwrap_or("");
            n.starts_with("net.minecraft:launchwrapper:") && !old_launchwrapper(n)
        })).unwrap_or(false)
}

fn rel_to_libs(abs: &Path) -> Option<String> {
    let r = abs.strip_prefix(p::libraries()).ok()?;
    let s = r.to_string_lossy().replace('\\', "/");
    (!s.is_empty()).then_some(s)
}

/// Installateur Forge / NeoForge réimplémenté.
async fn install_forge_like(kind: &str, mc: &str, version: &str, opts: &InstallOptions) -> Result<String> {
    let label = if kind == "forge" { "Forge" } else { "NeoForge" };
    let marker = p::meta().join("loaders").join(format!("{kind}-{version}.json"));
    if let Ok(done) = read_json::<Value>(&marker).await {
        let id = vstr(&done["id"]);
        if !id.is_empty() && opts.dl.verify != Verify::Hash && profile_ready(&id).await {
            return Ok(id);
        }
    }
    stage(opts, &tr!("Téléchargement de l'installateur {0}", label));
    let installer = p::cache().join("installers").join(format!("{kind}-{version}-installer.jar"));
    let simple = DlOptions { cancel: opts.dl.cancel.clone(), ..Default::default() };
    download_all(vec![DlItem::new(forge_installer_url(kind, version), &installer, None, None)], &simple).await?;
    let mut zip = open_zip(&installer)?;
    let profile: Value = serde_json::from_slice(&zip_entry(&mut zip, "install_profile.json").ok_or_else(|| anyhow!(tr!("Installateur {0} invalide", label)))?)?;

    // ---- Ancien format (Forge ≤ 1.12.2)
    if profile["versionInfo"].is_object() && profile["install"].is_object() {
        let mut vjson = profile["versionInfo"].clone();
        let lib = vstr(&profile["install"]["path"]);
        let target = p::libraries().join(maven_path(&lib));
        ensure_dir(target.parent().unwrap()).await?;
        let universal = zip_entry(&mut zip, &vstr(&profile["install"]["filePath"])).ok_or_else(|| anyhow!(tr!("Archive universelle Forge introuvable")))?;
        tokio::fs::write(&target, universal).await?;
        let libs: Vec<Value> = vjson["libraries"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            // « serverreq » seul ne veut pas dire « réservé au serveur » : launchwrapper, qui démarre le jeu, est dans ce cas
            .filter(|l| l.get("clientreq") != Some(&Value::Bool(false)))
            .map(|l| {
                let name = vstr(&l["name"]);
                // launchwrapper 1.9 (Forge 1.7.2) plante avec Java 8 : la 1.12 de Mojang le remplace
                let mut copy = json!({ "name": if old_launchwrapper(&name) { "net.minecraft:launchwrapper:1.12".to_string() } else { name.clone() } });
                if name == lib {
                    copy["url"] = json!("");
                } else if let Some(u) = l["url"].as_str().filter(|u| !u.is_empty()) {
                    copy["url"] = json!(u.replace("http://files.minecraftforge.net/maven/", &format!("{FORGE_MAVEN}/")));
                }
                copy
            })
            .collect();
        vjson["libraries"] = Value::Array(libs);
        if vjson["inheritsFrom"].as_str().unwrap_or("").is_empty() {
            vjson["inheritsFrom"] = json!(mc);
        }
        let id = vstr(&vjson["id"]);
        write_json(&version_json_path(&id), &vjson, true).await?;
        write_json(&marker, &json!({ "id": id, "at": now_ms(), "files": [maven_path(&lib)] }), true).await?;
        return Ok(id);
    }

    // ---- Format moderne (1.13+ et NeoForge)
    let vname = profile["json"].as_str().unwrap_or("/version.json").trim_start_matches('/').to_string();
    let mut vjson: Value = serde_json::from_slice(&zip_entry(&mut zip, &vname).ok_or_else(|| anyhow!(tr!("version.json absent de l'installateur")))?)?;

    // Le jeu vanilla et Java sont nécessaires aux processors.
    stage(opts, &tr!("Préparation de Minecraft {0}", mc));
    let vanilla = install_version(mc, &InstallOptions { dl: opts.dl.clone(), on_stage: None }, true).await?;
    let java_home = vanilla.java_home.ok_or_else(|| anyhow!(tr!("Runtime Java indisponible pour exécuter l'installateur")))?;
    let java = java_exe(&java_home, true);

    stage(opts, &tr!("Bibliothèques {0}", label));
    let mut libs = profile["libraries"].as_array().cloned().unwrap_or_default();
    libs.extend(vjson["libraries"].as_array().cloned().unwrap_or_default());
    let mut items = vec![];
    // Tout ce que l'installateur dépose dans libraries : protégé par le nettoyage tant que la version sert.
    let mut installed: BTreeSet<String> = BTreeSet::new();
    for l in &libs {
        let a = &l["downloads"]["artifact"];
        let rel = a["path"].as_str().filter(|x| !x.is_empty()).map(String::from).unwrap_or_else(|| maven_path(l["name"].as_str().unwrap_or("")));
        installed.insert(rel.clone());
        let dest = p::libraries().join(&rel);
        if let Some(url) = a["url"].as_str().filter(|u| !u.is_empty()) {
            items.push(DlItem::new(url, &dest, a["sha1"].as_str().map(String::from), a["size"].as_u64()));
        } else if let Some(inner) = zip_entry(&mut zip, &format!("maven/{rel}")) {
            if !exists(&dest).await {
                ensure_dir(dest.parent().unwrap()).await?;
                tokio::fs::write(&dest, inner).await?;
            }
        }
    }
    download_all(items, &opts.dl).await?;

    // Données des processors
    let tmp = p::cache().join("forge-tmp").join(format!("{kind}-{version}"));
    ensure_dir(&tmp).await?;
    let lib_path = |coord: &str| p::libraries().join(maven_path(coord));
    let mut data: HashMap<String, String> = HashMap::new();
    if let Some(d) = profile["data"].as_object() {
        for (k, v) in d {
            let Some(val) = v["client"].as_str() else { continue };
            if val.starts_with('[') && val.ends_with(']') && val.len() >= 2 {
                let path = lib_path(&val[1..val.len() - 1]);
                if let Some(r) = rel_to_libs(&path) {
                    installed.insert(r);
                }
                data.insert(k.clone(), path.to_string_lossy().to_string());
            } else if val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2 {
                data.insert(k.clone(), val[1..val.len() - 1].to_string());
            } else if let Some(rest) = val.strip_prefix('/') {
                let out = tmp.join(rest);
                ensure_dir(out.parent().unwrap()).await?;
                if let Some(bytes) = zip_entry(&mut zip, rest) {
                    tokio::fs::write(&out, bytes).await?;
                }
                data.insert(k.clone(), out.to_string_lossy().to_string());
            } else {
                data.insert(k.clone(), val.to_string());
            }
        }
    }
    data.insert("SIDE".into(), "client".into());
    data.insert("MINECRAFT_JAR".into(), version_jar_path(mc).to_string_lossy().to_string());
    data.insert("MINECRAFT_VERSION".into(), mc.into());
    data.insert("ROOT".into(), p::meta().to_string_lossy().to_string());
    data.insert("INSTALLER".into(), installer.to_string_lossy().to_string());
    data.insert("LIBRARY_DIR".into(), p::libraries().to_string_lossy().to_string());
    let re = regex::Regex::new(r"\{([A-Z_0-9]+)\}").unwrap();
    let sub = |a: &str| -> String {
        if a.starts_with('[') && a.ends_with(']') && a.len() >= 2 {
            return lib_path(&a[1..a.len() - 1]).to_string_lossy().to_string();
        }
        re.replace_all(a, |c: &regex::Captures| data.get(&c[1]).cloned().unwrap_or_else(|| c[0].to_string())).to_string()
    };
    drop(zip);

    let processors: Vec<Value> = profile["processors"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|p| p["sides"].as_array().map(|s| s.iter().any(|x| x == "client")).unwrap_or(true))
        .collect();
    let total = processors.len();
    for (i, pr) in processors.iter().enumerate() {
        stage(opts, &tr!("Installation de {0} ({1}/{2})", label, i + 1, total));
        if opts.dl.cancel.as_ref().map(|t| t.is_cancelled()).unwrap_or(false) {
            return Err(cancelled());
        }
        let outputs = pr["outputs"].as_object().cloned().unwrap_or_default();
        // Sorties déjà présentes et valides : on saute le processor.
        if !outputs.is_empty() {
            let mut ok = true;
            for (k, v) in &outputs {
                let file = PathBuf::from(sub(k));
                let expected = sub(v.as_str().unwrap_or("")).replace('\'', "");
                if !exists(&file).await || sha1_file(&file).await.unwrap_or_default() != expected {
                    ok = false;
                    break;
                }
            }
            if ok {
                continue;
            }
        }
        let jar = lib_path(pr["jar"].as_str().unwrap_or(""));
        let main_class = read_manifest_main_class(&jar)?;
        let mut cp = vec![jar.to_string_lossy().to_string()];
        cp.extend(strs(&pr["classpath"]).iter().map(|c| lib_path(c).to_string_lossy().to_string()));
        let mut args = vec!["-cp".to_string(), cp.join(";"), main_class];
        args.extend(strs(&pr["args"]).iter().map(|a| sub(a)));
        run_java(&java, &args, &tmp, opts.dl.cancel.as_ref()).await?;
        for (k, v) in &outputs {
            let file = PathBuf::from(sub(k));
            let expected = sub(v.as_str().unwrap_or("")).replace('\'', "");
            let name = file.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            if !exists(&file).await {
                return Err(anyhow!(tr!("Fichier attendu non généré : {0}", name)));
            }
            if sha1_file(&file).await? != expected {
                return Err(anyhow!(tr!("Somme de contrôle invalide après patch : {0}", name)));
            }
        }
    }
    for pr in &processors {
        if let Some(o) = pr["outputs"].as_object() {
            for k in o.keys() {
                if let Some(r) = rel_to_libs(Path::new(&sub(k))) {
                    installed.insert(r);
                }
            }
        }
    }
    if vjson["inheritsFrom"].as_str().unwrap_or("").is_empty() {
        vjson["inheritsFrom"] = json!(mc);
    }
    let id = vstr(&vjson["id"]);
    write_json(&version_json_path(&id), &vjson, true).await?;
    write_json(&marker, &json!({ "id": id, "at": now_ms(), "files": installed.into_iter().collect::<Vec<_>>() }), true).await?;
    let _ = tokio::fs::remove_dir_all(&tmp).await;
    Ok(id)
}
