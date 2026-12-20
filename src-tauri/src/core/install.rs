//! Installation d'une version : JSON, jar client, bibliothèques, assets, configuration de logs, natives et Java.
use anyhow::{anyhow, Result};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use super::downloader::{download_all, DlItem, DlOptions, Verify};
use super::java::ensure_runtime;
use super::versions::{arch, is_foreign_native, resolve_version, rules_allow, version_jar_path, OS_NAME};
use crate::tr;
use crate::util::{ensure_dir, exists, maven_path, p, read_json, sha1, write_json};

#[derive(Clone, Debug)]
pub struct ResolvedLib {
    pub name: String,
    pub path: PathBuf,
    pub url: String,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    /// bibliothèque Java (classpath) ou archive de natives à extraire (ancien format)
    pub native: bool,
    pub extract_exclude: Vec<String>,
}

const DEFAULT_LIB_REPO: &str = "https://libraries.minecraft.net/";

fn s(v: &Value) -> Option<String> {
    v.as_str().map(String::from)
}

fn excludes(lib: &Value) -> Vec<String> {
    lib["extract"]["exclude"].as_array().map(|a| a.iter().filter_map(|x| s(x)).collect()).unwrap_or_default()
}

pub fn compute_libraries(json: &Value) -> Vec<ResolvedLib> {
    let mut out: Vec<ResolvedLib> = vec![];
    let mut seen = std::collections::HashSet::new();
    let empty = Map::new();
    let mut push = |out: &mut Vec<ResolvedLib>, l: ResolvedLib| {
        if seen.insert(l.path.to_string_lossy().to_lowercase()) {
            out.push(l);
        }
    };
    for lib in json["libraries"].as_array().cloned().unwrap_or_default() {
        if !rules_allow(lib.get("rules"), &empty) {
            continue;
        }
        if lib.get("clientreq") == Some(&Value::Bool(false)) {
            continue;
        }
        let name = lib["name"].as_str().unwrap_or("").to_string();
        if is_foreign_native(&name) {
            continue;
        }
        let cls = name.split('@').next().unwrap_or("").split(':').nth(3).map(String::from);
        let is_new_native = cls.as_deref().map(|c| c.starts_with("natives-")).unwrap_or(false);
        let artifact = &lib["downloads"]["artifact"];
        let has_natives = lib.get("natives").map(|n| !n.is_null()).unwrap_or(false);
        if artifact.is_object() {
            let rel = s(&artifact["path"]).filter(|x| !x.is_empty()).unwrap_or_else(|| maven_path(&name));
            let path = p::libraries().join(&rel);
            push(
                &mut out,
                ResolvedLib { name: name.clone(), path: path.clone(), url: s(&artifact["url"]).unwrap_or_default(), sha1: s(&artifact["sha1"]), size: artifact["size"].as_u64(), native: false, extract_exclude: vec![] },
            );
            if is_new_native {
                // Format 1.19+ : la même archive est aussi extraite dans le dossier des natives.
                out.push(ResolvedLib { name: name.clone(), path, url: String::new(), sha1: None, size: None, native: true, extract_exclude: excludes(&lib) });
            }
        } else if !has_natives {
            let rel = maven_path(&name);
            let mut base = lib.get("url").and_then(|u| u.as_str()).map(String::from).unwrap_or_else(|| DEFAULT_LIB_REPO.into());
            if !base.is_empty() && !base.ends_with('/') {
                base.push('/');
            }
            push(
                &mut out,
                ResolvedLib {
                    name: name.clone(),
                    path: p::libraries().join(&rel),
                    url: if base.is_empty() { String::new() } else { format!("{base}{rel}") },
                    sha1: s(&lib["sha1"]),
                    size: lib["size"].as_u64(),
                    native: false,
                    extract_exclude: vec![],
                },
            );
        }
        if has_natives {
            let Some(key) = lib["natives"][OS_NAME].as_str() else { continue };
            let classifier = key.replace("${arch}", if arch() == "ia32" { "32" } else { "64" });
            let c = &lib["downloads"]["classifiers"][&classifier];
            let rel = s(&c["path"]).filter(|x| !x.is_empty()).unwrap_or_else(|| maven_path(&format!("{name}:{classifier}")));
            let mut base = lib.get("url").and_then(|u| u.as_str()).map(String::from).unwrap_or_else(|| DEFAULT_LIB_REPO.into());
            if !base.is_empty() && !base.ends_with('/') {
                base.push('/');
            }
            push(
                &mut out,
                ResolvedLib {
                    name: format!("{name}:{classifier}"),
                    path: p::libraries().join(&rel),
                    url: s(&c["url"]).unwrap_or_else(|| format!("{base}{rel}")),
                    sha1: s(&c["sha1"]),
                    size: c["size"].as_u64(),
                    native: true,
                    extract_exclude: excludes(&lib),
                },
            );
        }
    }
    out
}

pub type StageFn = Arc<dyn Fn(&str) + Send + Sync>;

#[derive(Clone, Default)]
pub struct InstallOptions {
    pub dl: DlOptions,
    pub on_stage: Option<StageFn>,
}

impl InstallOptions {
    fn stage(&self, s: &str) {
        if let Some(f) = &self.on_stage {
            f(s);
        }
    }
}

pub struct InstalledVersion {
    pub json: Value,
    pub chain: Vec<String>,
    pub vanilla_id: String,
    pub java_home: Option<PathBuf>,
    pub java_major: u32,
    pub libs: Vec<ResolvedLib>,
}

/// Installe tout ce qui est nécessaire pour lancer une version.
pub async fn install_version(version_id: &str, opts: &InstallOptions, want_java: bool) -> Result<InstalledVersion> {
    opts.stage(&tr!("Lecture des métadonnées de version"));
    let (json, chain) = resolve_version(version_id).await?;
    let vanilla_id = chain.last().cloned().unwrap_or_default();
    let mut items: Vec<DlItem> = vec![];

    // Jar client vanilla
    let client = &json["downloads"]["client"];
    let vanilla_jar = version_jar_path(&vanilla_id);
    if client.is_object() {
        items.push(DlItem::new(client["url"].as_str().unwrap_or(""), &vanilla_jar, s(&client["sha1"]), client["size"].as_u64()));
    }
    // Bibliothèques
    let libs = compute_libraries(&json);
    for l in &libs {
        if !l.url.is_empty() {
            items.push(DlItem::new(&l.url, &l.path, l.sha1.clone(), l.size));
        }
    }
    // Assets
    let ai = &json["assetIndex"];
    if ai.is_object() {
        opts.stage(&tr!("Index des ressources"));
        let id = ai["id"].as_str().unwrap_or("legacy");
        let idx_path = p::assets().join("indexes").join(format!("{id}.json"));
        let mut o = opts.dl.clone();
        o.verify = Verify::Hash;
        o.on_progress = None;
        download_all(vec![DlItem::new(ai["url"].as_str().unwrap_or(""), &idx_path, s(&ai["sha1"]), ai["size"].as_u64())], &o).await?;
        let index: Value = read_json(&idx_path).await?;
        if let Some(objs) = index["objects"].as_object() {
            for obj in objs.values() {
                let h = obj["hash"].as_str().unwrap_or("");
                if h.len() < 2 {
                    continue;
                }
                items.push(DlItem::new(
                    format!("https://resources.download.minecraft.net/{}/{h}", &h[..2]),
                    p::assets().join("objects").join(&h[..2]).join(h),
                    Some(h.to_string()),
                    obj["size"].as_u64(),
                ));
            }
        }
    }
    // Configuration log4j (inclut le correctif Log4Shell pour les anciennes versions)
    let log = &json["logging"]["client"]["file"];
    if log.is_object() {
        items.push(DlItem::new(log["url"].as_str().unwrap_or(""), p::assets().join("log_configs").join(log["id"].as_str().unwrap_or("client.xml")), s(&log["sha1"]), log["size"].as_u64()));
    }
    opts.stage(&tr!("Téléchargement des fichiers du jeu"));
    download_all(items, &opts.dl).await?;

    // Fichiers sans URL (générés par l'installateur Forge/NeoForge) : ils doivent exister.
    let mut missing = vec![];
    for l in &libs {
        if l.url.is_empty() && !l.native && !exists(&l.path).await {
            missing.push(l.name.clone());
        }
    }
    if !missing.is_empty() {
        let first: Vec<String> = missing.iter().take(3).cloned().collect();
        return Err(anyhow!(tr!("Fichiers manquants (réinstallez le loader via « Réparer ») : {0}{1}", first.join(", "), if missing.len() > 3 { "…" } else { "" })));
    }

    // Jar de la version (lien du jar vanilla, comme le launcher officiel)
    if version_id != vanilla_id {
        let target = version_jar_path(version_id);
        let st = tokio::fs::metadata(&target).await.ok();
        if let Ok(vst) = tokio::fs::metadata(&vanilla_jar).await {
            if st.map(|s| s.len() != vst.len()).unwrap_or(true) {
                if let Some(parent) = target.parent() {
                    ensure_dir(parent).await?;
                }
                let _ = tokio::fs::remove_file(&target).await;
                if tokio::fs::hard_link(&vanilla_jar, &target).await.is_err() {
                    tokio::fs::copy(&vanilla_jar, &target).await?;
                }
            }
        }
    }

    // Runtime Java
    let mut java_home = None;
    let component = json["javaVersion"]["component"].as_str().unwrap_or("jre-legacy").to_string();
    let java_major = json["javaVersion"]["majorVersion"].as_u64().unwrap_or(8) as u32;
    if want_java {
        opts.stage(&tr!("Runtime Java {0}", java_major));
        match ensure_runtime(&component, &opts.dl).await {
            Ok(h) => java_home = Some(h),
            Err(e) => {
                if opts.dl.cancel.as_ref().map(|t| t.is_cancelled()).unwrap_or(false) {
                    return Err(e);
                }
                // on tentera une installation Java détectée
            }
        }
    }
    Ok(InstalledVersion { json, chain, vanilla_id, java_home, java_major, libs })
}

/// Extrait les natives (DLL) dans un dossier dédié à la version.
pub async fn extract_natives(version_id: &str, libs: &[ResolvedLib]) -> Result<PathBuf> {
    let natives: Vec<ResolvedLib> = libs.iter().filter(|l| l.native).cloned().collect();
    // Nom court : LWJGL crée des sous-dossiers et Windows limite les chemins de DLL à 260 caractères.
    let sig = sha1(format!("{version_id}|{}", natives.iter().map(|n| n.path.to_string_lossy().to_string()).collect::<Vec<_>>().join("|")).as_bytes());
    let dir = p::natives().join(&sig[..10]);
    let marker = dir.join(".extracted");
    if exists(&marker).await {
        return Ok(dir);
    }
    ensure_dir(&dir).await?;
    let d2 = dir.clone();
    tokio::task::spawn_blocking(move || -> Result<()> {
        let re = regex::Regex::new(r"(?i)\.(dll|so|dylib|jnilib)$").unwrap();
        for n in natives {
            let Ok(f) = std::fs::File::open(&n.path) else { continue };
            let mut zip = zip::ZipArchive::new(std::io::BufReader::new(f))?;
            for i in 0..zip.len() {
                let mut e = zip.by_index(i)?;
                if e.is_dir() {
                    continue;
                }
                let name = e.name().map(|n| n.to_string()).unwrap_or_default();
                if name.starts_with("META-INF/") || n.extract_exclude.iter().any(|x| name.starts_with(x.as_str())) || !re.is_match(&name) {
                    continue;
                }
                // Format récent : les DLL sont rangées par architecture → on aplatit.
                let base = name.rsplit('/').next().unwrap_or(&name).to_string();
                let mut data = vec![];
                std::io::Read::read_to_end(&mut e, &mut data)?;
                // fichier verrouillé par une autre instance en cours : déjà présent
                let _ = std::fs::write(d2.join(base), data);
            }
        }
        Ok(())
    })
    .await??;
    write_json(&marker, &json!({ "at": crate::util::now_ms() }), true).await?;
    Ok(dir)
}

/// Prépare les assets pour les très anciennes versions (index « virtual » ou « map_to_resources »).
pub async fn prepare_legacy_assets(json: &Value, game_dir: &Path) -> PathBuf {
    let id = json["assetIndex"]["id"].as_str().or_else(|| json["assets"].as_str()).unwrap_or("legacy").to_string();
    let idx = p::assets().join("indexes").join(format!("{id}.json"));
    let Ok(index) = read_json::<Value>(&idx).await else { return p::assets() };
    let target = if crate::util::truthy(&index["map_to_resources"]) {
        game_dir.join("resources")
    } else if crate::util::truthy(&index["virtual"]) {
        p::assets().join("virtual").join(&id)
    } else {
        return p::assets();
    };
    if let Some(objs) = index["objects"].as_object() {
        for (name, obj) in objs {
            let dest = target.join(name);
            if exists(&dest).await {
                continue;
            }
            if let Some(parent) = dest.parent() {
                let _ = ensure_dir(parent).await;
            }
            let h = obj["hash"].as_str().unwrap_or("");
            if h.len() >= 2 {
                let _ = tokio::fs::copy(p::assets().join("objects").join(&h[..2]).join(h), &dest).await;
            }
        }
    }
    target
}

pub fn missing_err(what: &str) -> anyhow::Error {
    anyhow!(what.to_string())
}
