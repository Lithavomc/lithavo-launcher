//! Versions Minecraft : manifeste, JSON de version, règles (système, architecture), héritage des loaders.
use anyhow::{anyhow, Result};
use serde_json::{json, Map, Value};
use std::path::PathBuf;

use crate::net::{cached_json, get_value, Opts};
use crate::tr;
use crate::util::{exists, lib_key, p, read_json, truthy, write_json};

pub const MANIFEST_URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

pub const OS_NAME: &str = "windows";

pub fn arch() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "arm64"
    } else if cfg!(target_arch = "x86") {
        "ia32"
    } else {
        "x64"
    }
}

/// Version de Windows comme `os.release()` (« 10.0.26100 »).
pub fn os_release() -> String {
    #[cfg(windows)]
    {
        use windows::core::w;
        use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
        let key = w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion");
        let dword = |name: windows::core::PCWSTR| -> Option<u32> {
            let mut d = 0u32;
            let mut s = 4u32;
            unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, key, name, RRF_RT_REG_DWORD, None, Some(&mut d as *mut u32 as *mut _), Some(&mut s)) }.is_ok().then_some(d)
        };
        let mut buf = [0u16; 32];
        let mut size = (buf.len() * 2) as u32;
        let build = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, key, w!("CurrentBuildNumber"), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as *mut _), Some(&mut size)) }
            .is_ok()
            .then(|| String::from_utf16_lossy(&buf[..(size as usize / 2).saturating_sub(1)]))
            .unwrap_or_default();
        let major = dword(w!("CurrentMajorVersionNumber")).unwrap_or(10);
        let minor = dword(w!("CurrentMinorVersionNumber")).unwrap_or(0);
        return format!("{major}.{minor}.{build}");
    }
    #[allow(unreachable_code)]
    String::new()
}

/// Règles d'une bibliothèque ou d'un argument (système, architecture, fonctions demandées).
pub fn rules_allow(rules: Option<&Value>, features: &Map<String, Value>) -> bool {
    let Some(rules) = rules.and_then(|r| r.as_array()) else { return true };
    if rules.is_empty() {
        return true;
    }
    let mut allowed = false;
    for r in rules {
        let mut matched = true;
        if let Some(os) = r.get("os").filter(|o| o.is_object()) {
            if let Some(name) = os.get("name").and_then(|v| v.as_str()) {
                if name != OS_NAME {
                    matched = false;
                }
            }
            if let Some(a) = os.get("arch").and_then(|v| v.as_str()) {
                if a == "x86" && arch() != "ia32" || a == "x64" && arch() != "x64" || a == "arm64" && arch() != "arm64" {
                    matched = false;
                }
            }
            if let Some(v) = os.get("version").and_then(|v| v.as_str()) {
                if let Ok(re) = regex::Regex::new(v) {
                    if !re.is_match(&os_release()) {
                        matched = false;
                    }
                }
            }
        }
        if let Some(f) = r.get("features").and_then(|v| v.as_object()) {
            for (k, v) in f {
                if truthy(features.get(k).unwrap_or(&Value::Null)) != truthy(v) {
                    matched = false;
                }
            }
        }
        if matched {
            allowed = r.get("action").and_then(|v| v.as_str()) == Some("allow");
        }
    }
    allowed
}

/// Classifieur natif « natives-windows[-arm64|-x86] » adapté à l'architecture courante.
pub fn native_classifier_suffix() -> &'static str {
    match arch() {
        "arm64" => "natives-windows-arm64",
        "ia32" => "natives-windows-x86",
        _ => "natives-windows",
    }
}

/// Format 1.19+ : natives d'un autre système ou d'une autre architecture (ignorées).
pub fn is_foreign_native(name: &str) -> bool {
    let base = name.split('@').next().unwrap_or("");
    let Some(cls) = base.split(':').nth(3) else { return false };
    if !cls.starts_with("natives-") {
        return false;
    }
    if !cls.starts_with(&format!("natives-{OS_NAME}")) {
        return true;
    }
    cls != native_classifier_suffix()
}

pub async fn get_manifest(force: bool) -> Result<Value> {
    cached_json(MANIFEST_URL, if force { 0 } else { 10 * 60 * 1000 }, &Opts::default(), true).await
}

pub fn version_json_path(id: &str) -> PathBuf {
    p::versions().join(id).join(format!("{id}.json"))
}

pub fn version_jar_path(id: &str) -> PathBuf {
    p::versions().join(id).join(format!("{id}.jar"))
}

fn find_entry(manifest: &Value, id: &str) -> Option<Value> {
    manifest["versions"].as_array()?.iter().find(|v| v["id"] == id).cloned()
}

/// Télécharge (si besoin) le JSON d'une version vanilla.
pub async fn ensure_vanilla_json(id: &str) -> Result<Value> {
    let file = version_json_path(id);
    if exists(&file).await {
        if let Ok(j) = read_json::<Value>(&file).await {
            return Ok(j);
        }
    }
    let mut entry = find_entry(&get_manifest(false).await?, id);
    if entry.is_none() {
        entry = find_entry(&get_manifest(true).await?, id);
    }
    let entry = entry.ok_or_else(|| anyhow!(tr!("Version Minecraft inconnue : {0}", id)))?;
    let json = get_value(entry["url"].as_str().unwrap_or(""), &Opts::default()).await?;
    write_json(&file, &json, false).await?;
    Ok(json)
}

fn or_val(a: &Value, b: &Value) -> Value {
    if truthy(a) {
        a.clone()
    } else {
        b.clone()
    }
}

fn arr(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}

/// Résout l'héritage (inheritsFrom) : fusionne une version de loader avec sa version vanilla parente.
pub async fn resolve_version(id: &str) -> Result<(Value, Vec<String>)> {
    let mut chain: Vec<String> = vec![];
    let mut jsons: Vec<Value> = vec![];
    let mut cur = Some(id.to_string());
    while let Some(c) = cur {
        if chain.contains(&c) {
            return Err(anyhow!(tr!("Héritage circulaire dans {0}", id)));
        }
        chain.push(c.clone());
        let j = if exists(&version_json_path(&c)).await { read_json::<Value>(&version_json_path(&c)).await? } else { ensure_vanilla_json(&c).await? };
        cur = j.get("inheritsFrom").and_then(|v| v.as_str()).map(String::from);
        jsons.push(j);
    }
    let mut merged = jsons.last().cloned().unwrap_or(Value::Null);
    for i in (0..jsons.len().saturating_sub(1)).rev() {
        let child = &jsons[i];
        let parent_libs = arr(&merged["libraries"]);
        // Forge 1.7.2 répète des bibliothèques du jeu par leur seul nom : l'entrée complète du jeu est gardée
        let child_libs: Vec<Value> = arr(&child["libraries"])
            .into_iter()
            .filter(|l| l.as_object().map(|o| o.len() > 1).unwrap_or(false) || !parent_libs.iter().any(|p| p["name"] == l["name"]))
            .collect();
        let child_keys: std::collections::HashSet<String> = child_libs.iter().map(|l| lib_key(l["name"].as_str().unwrap_or(""))).collect();
        let mut libs = child_libs.clone();
        libs.extend(parent_libs.into_iter().filter(|l| !child_keys.contains(&lib_key(l["name"].as_str().unwrap_or("")))));
        let mut game = arr(&merged["arguments"]["game"]);
        game.extend(arr(&child["arguments"]["game"]));
        let mut jvm = arr(&merged["arguments"]["jvm"]);
        jvm.extend(arr(&child["arguments"]["jvm"]));
        let old = merged.clone();
        let mut next = crate::settings::merge(&old, child);
        let o = next.as_object_mut().unwrap();
        o.insert("libraries".into(), Value::Array(libs));
        let empty_args = game.is_empty() && jvm.is_empty();
        o.insert("arguments".into(), json!({ "game": game, "jvm": jvm }));
        for k in ["assetIndex", "assets", "downloads", "javaVersion", "logging", "minecraftArguments"] {
            let v = or_val(child.get(k).unwrap_or(&Value::Null), old.get(k).unwrap_or(&Value::Null));
            if v.is_null() {
                o.remove(k);
            } else {
                o.insert(k.into(), v);
            }
        }
        if child.get("arguments").is_none() && empty_args {
            o.remove("arguments");
        }
        merged = next;
    }
    if let Some(o) = merged.as_object_mut() {
        o.insert("id".into(), json!(id));
        o.remove("inheritsFrom");
    }
    Ok((merged, chain))
}

pub async fn fetch_version_json(url: &str) -> Result<Value> {
    get_value(url, &Opts::default()).await
}
