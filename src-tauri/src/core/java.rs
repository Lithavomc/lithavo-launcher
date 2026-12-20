//! Java : runtimes officiels distribués par Mojang (identiques à ceux du launcher officiel) et détection des
//! installations présentes sur le PC.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::downloader::{download_all, DlItem, DlOptions, Verify};
use crate::net::{cached_json, get_value, Opts};
use crate::tr;
use crate::util::{ensure_dir, exists, p, read_json, write_json};

const RUNTIME_INDEX: &str = "https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";

fn platform_key() -> &'static str {
    match super::versions::arch() {
        "arm64" => "windows-arm64",
        "ia32" => "windows-x86",
        _ => "windows-x64",
    }
}

pub fn component_major(c: &str) -> Option<u32> {
    Some(match c {
        "jre-legacy" => 8,
        "java-runtime-alpha" => 16,
        "java-runtime-beta" | "java-runtime-gamma" | "java-runtime-gamma-snapshot" => 17,
        "java-runtime-delta" => 21,
        "java-runtime-epsilon" => 25,
        _ => return None,
    })
}

pub fn java_exe(home: &Path, console: bool) -> PathBuf {
    home.join("bin").join(if console { "java.exe" } else { "javaw.exe" })
}

pub fn runtime_dir(component: &str) -> PathBuf {
    p::runtimes().join(component)
}

/// Installe (ou vérifie) un runtime Java officiel de Mojang. Renvoie le dossier JAVA_HOME.
pub async fn ensure_runtime(component: &str, opts: &DlOptions) -> Result<PathBuf> {
    let dir = runtime_dir(component);
    let marker = dir.join(".lithavo-runtime.json");
    let index = cached_json(RUNTIME_INDEX, 6 * 3600 * 1000, &Opts::default(), true).await?;
    let mut entries = index[platform_key()][component].as_array().cloned().unwrap_or_default();
    if entries.is_empty() && platform_key() == "windows-arm64" {
        entries = index["windows-x64"][component].as_array().cloned().unwrap_or_default();
    }
    let Some(entry) = entries.first().cloned() else {
        return Err(anyhow!(tr!("Le runtime Java \"{0}\" n'est pas disponible pour {1}.", component, platform_key())));
    };
    let m: Value = read_json(&marker).await.unwrap_or(Value::Null);
    if !m.is_null() && m["sha1"] == entry["manifest"]["sha1"] && opts.verify != Verify::Hash && exists(&java_exe(&dir, false)).await {
        return Ok(dir);
    }
    let manifest = get_value(entry["manifest"]["url"].as_str().unwrap_or(""), &Opts::default()).await?;
    let mut items = vec![];
    if let Some(files) = manifest["files"].as_object() {
        for (rel, f) in files {
            let target = dir.join(rel);
            match f["type"].as_str() {
                Some("directory") => ensure_dir(&target).await?,
                Some("file") => {
                    let raw = &f["downloads"]["raw"];
                    if raw.is_object() {
                        items.push(DlItem::new(raw["url"].as_str().unwrap_or(""), target, raw["sha1"].as_str().map(String::from), raw["size"].as_u64()));
                    }
                }
                _ => {}
            }
        }
    }
    download_all(items, opts).await?;
    write_json(&marker, &json!({ "sha1": entry["manifest"]["sha1"], "version": entry["version"]["name"], "component": component }), true).await?;
    Ok(dir)
}

pub async fn runtime_version(component: &str) -> Option<String> {
    let m: Value = read_json(&runtime_dir(component).join(".lithavo-runtime.json")).await.ok()?;
    m["version"].as_str().map(String::from)
}

// ------------------------------------------------------------ détection

pub fn parse_major(version: &str) -> u32 {
    let v = version.trim_matches('"');
    let num = |s: &str| s.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse::<u32>().unwrap_or(0);
    if let Some(rest) = v.strip_prefix("1.") {
        return num(rest.split('.').next().unwrap_or(""));
    }
    num(v.split(|c| matches!(c, '.' | '+' | '_' | '-')).next().unwrap_or(""))
}

fn capture(re: &str, text: &str) -> Option<String> {
    regex::Regex::new(re).ok()?.captures(text).map(|c| c[1].to_string())
}

/// Commande sans fenêtre de console.
pub fn hidden_command(exe: &Path) -> tokio::process::Command {
    let mut c = tokio::process::Command::new(exe);
    #[cfg(windows)]
    c.creation_flags(0x0800_0000);
    c
}

async fn probe_home(home: &Path, source: &str) -> Option<Value> {
    let exe = java_exe(home, false);
    if !exists(&exe).await {
        return None;
    }
    let (mut version, mut vendor, mut arch) = (String::new(), None, None);
    if let Ok(release) = tokio::fs::read_to_string(home.join("release")).await {
        version = capture(r#"JAVA_VERSION="([^"]+)""#, &release).unwrap_or_default();
        vendor = capture(r#"IMPLEMENTOR="([^"]+)""#, &release);
        arch = capture(r#"OS_ARCH="([^"]+)""#, &release);
    }
    if version.is_empty() {
        let mut cmd = hidden_command(&java_exe(home, true));
        cmd.arg("-version").kill_on_drop(true);
        if let Ok(Ok(out)) = tokio::time::timeout(std::time::Duration::from_secs(5), cmd.output()).await {
            let text = format!("{}{}", String::from_utf8_lossy(&out.stderr), String::from_utf8_lossy(&out.stdout));
            version = capture(r#"version "([^"]+)""#, &text).unwrap_or_default();
        }
    }
    if version.is_empty() {
        return None;
    }
    let managed = home.to_string_lossy().starts_with(&*p::runtimes().to_string_lossy());
    let mut v = json!({ "path": exe, "version": version, "major": parse_major(&version), "source": source, "managed": managed });
    if let Some(x) = vendor {
        v["vendor"] = json!(x);
    }
    if let Some(x) = arch {
        v["arch"] = json!(x);
    }
    Some(v)
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir).map(|rd| rd.flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| e.path()).collect()).unwrap_or_default()
}

/// Recherche les installations Java : runtimes gérés, JAVA_HOME, PATH, dossiers usuels.
pub async fn detect_java() -> Vec<Value> {
    let mut candidates: Vec<(PathBuf, String)> = vec![];
    let mut keys: HashMap<String, ()> = HashMap::new();
    let mut add = |home: PathBuf, source: &str| {
        let key = crate::util::absolute(&home).to_string_lossy().to_lowercase();
        if keys.insert(key, ()).is_none() {
            candidates.push((home, source.to_string()));
        }
    };
    for d in subdirs(&p::runtimes()) {
        add(d, "Runtime Lithavo");
    }
    let env = |k: &str| std::env::var(k).unwrap_or_default();
    if !env("JAVA_HOME").is_empty() {
        add(PathBuf::from(env("JAVA_HOME")), "JAVA_HOME");
    }
    let re_java = regex::Regex::new(r"(?i)java|jdk|jre").unwrap();
    let re_bin = regex::Regex::new(r"(?i)bin[\\/]?$").unwrap();
    for part in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        let s = part.to_string_lossy().to_string();
        if re_java.is_match(&s) && re_bin.is_match(&s) {
            if let Some(parent) = part.parent() {
                add(parent.to_path_buf(), "PATH");
            }
        }
    }
    let pf: Vec<String> = [env("ProgramFiles"), env("ProgramFiles(x86)"), env("ProgramW6432")].into_iter().filter(|s| !s.is_empty()).collect();
    let vendors = ["Java", "Eclipse Adoptium", "Eclipse Foundation", "AdoptOpenJDK", "Zulu", "Microsoft", "BellSoft", "Amazon Corretto", "Semeru", "Oracle"];
    for base in &pf {
        for v in vendors {
            for d in subdirs(&Path::new(base).join(v)) {
                add(d, v);
            }
        }
    }
    let (local, appdata) = (env("LOCALAPPDATA"), env("APPDATA"));
    // Runtimes du launcher officiel et d'autres launchers
    let official = [
        Path::new(&local).join("Packages").join("Microsoft.4297127D64EC6_8wekyb3d8bbwe").join("LocalCache").join("Local").join("runtime"),
        Path::new(&appdata).join(".minecraft").join("runtime"),
        Path::new(&env("ProgramFiles(x86)")).join("Minecraft Launcher").join("runtime"),
    ];
    for o in official {
        for comp in subdirs(&o) {
            let name = comp.file_name().map(|s| s.to_os_string()).unwrap_or_default();
            for plat in subdirs(&comp) {
                add(plat.join(&name), "Launcher officiel");
            }
        }
    }
    for d in subdirs(&Path::new(&appdata).join("PrismLauncher").join("java")) {
        add(d, "Prism Launcher");
    }
    for d in subdirs(&Path::new(&env("USERPROFILE")).join(".jdks")) {
        add(d, "IntelliJ");
    }
    let results = futures_util::future::join_all(candidates.iter().map(|(home, src)| probe_home(home, src))).await;
    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<Value> = results.into_iter().flatten().filter(|r| seen.insert(r["path"].as_str().unwrap_or("").to_lowercase())).collect();
    out.sort_by(|a, b| b["major"].as_u64().unwrap_or(0).cmp(&a["major"].as_u64().unwrap_or(0)));
    out
}

/// Vérifie un chemin Java choisi par l'utilisateur.
pub async fn probe_java_path(exe: &str) -> Option<Value> {
    let home = Path::new(exe).parent()?.parent()?.to_path_buf();
    probe_home(&home, &tr!("Personnalisé")).await
}
