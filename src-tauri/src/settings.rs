//! Réglages du launcher (settings.json), au même format que la version Electron. Gardés en `serde_json::Value`
//! pour ne jamais perdre un champ, même inconnu de cette version.
use anyhow::Result;
use serde_json::{json, Map, Value};
use std::sync::{LazyLock, RwLock};

use crate::data;
use crate::util::{bus, p, read_json_or, write_json};

/// Révision du format des réglages (reprise des réglages des versions précédentes).
const SETTINGS_REV: u64 = 3;

pub fn defaults() -> Value {
    json!({
        "theme": "dark",
        "accent": "#2fd9c7",
        "reduceMotion": false,
        "memoryMax": 0,
        "memoryMin": 512,
        "jvmProfile": "balanced",
        "jvmArgs": "",
        "javaPath": "",
        "resolution": { "width": 1280, "height": 720, "fullscreen": false },
        "launcherBehavior": "minimize",
        "concurrentDownloads": 16,
        "showSnapshots": false,
        "msClientId": "",
        "curseforgeApiKey": "",
        "instanceView": "grid",
        "instanceSort": "lastPlayed",
        "firstRunDone": false,
        "seenVersion": "new",
        "menuEnabled": true,
        "menuTheme": "aurora",
        "menuButtons": true,
        "menuSplashes": true,
        "menuLogo": false,
        "menuLayout": "lithavo",
        "language": "auto",
        "cosmetics": { "cape": null, "wings": null, "halo": null, "hat": null, "companion": null, "back": null, "face": null },
        "emotes": { "wheel": ["emote:wave"], "key": "B", "camera": true },
        "overlayEnabled": true,
        "overlayHotkey": "F9",
        "modChecks": true,
        "fpsOverlay": "off",
        "badge": true,
        "shareLook": true,
        "showOthers": true,
        "friendsFor": [],
        "friendsShow": "server",
        "companionVanilla": true,
        "partnerServers": true,
        "discordRpc": true,
        "discordClientId": "",
        "discordDetails": true,
        "autoBackup": true,
        "autoBackupKeep": 5,
        "notifications": true,
        "breakReminder": 0,
        "homePanorama": true,
        "updateFeedUrl": "",
        "autoUpdateCheck": true,
        "betaChannel": false,
        "experiments": {},
        "settingsRev": SETTINGS_REV,
    })
}

static CURRENT: LazyLock<RwLock<Value>> = LazyLock::new(|| RwLock::new(defaults()));

fn file() -> std::path::PathBuf {
    p::root().join("settings.json")
}

/// Fusion superficielle `{ ...a, ...b }`.
pub fn merge(a: &Value, b: &Value) -> Value {
    let mut out = a.as_object().cloned().unwrap_or_default();
    if let Some(bm) = b.as_object() {
        for (k, v) in bm {
            out.insert(k.clone(), v.clone());
        }
    }
    Value::Object(out)
}

pub async fn load() -> Value {
    let mut saved: Map<String, Value> = read_json_or(&file(), Value::Object(Map::new())).await.as_object().cloned().unwrap_or_default();
    let rev = saved.get("settingsRev").and_then(|v| v.as_u64()).unwrap_or(1);
    // Avant la révision 2, le statut Discord ne pouvait pas être activé sans identifiant saisi à la main.
    if rev < 2 && saved.get("discordClientId").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
        saved.remove("discordRpc");
    }
    // Révision 3 : l'accent d'origine (améthyste) n'était pas un choix : il suit la nouvelle teinte.
    if rev < 3 && saved.get("accent").and_then(|v| v.as_str()).unwrap_or("").to_lowercase() == "#7c6cff" {
        saved.remove("accent");
    }
    let had_any = !saved.is_empty();
    let d = defaults();
    let s = Value::Object(saved.clone());
    let mut cur = merge(&d, &s);
    cur["resolution"] = merge(&d["resolution"], saved.get("resolution").unwrap_or(&Value::Null));
    cur["cosmetics"] = merge(&d["cosmetics"], saved.get("cosmetics").unwrap_or(&Value::Null));
    cur["emotes"] = clean_emotes(saved.get("emotes"));
    cur["experiments"] = clean_experiments(saved.get("experiments"));
    // réglages d'une version qui ne notait pas les nouveautés vues : c'est une mise à jour, pas une première installation
    cur["seenVersion"] = saved.get("seenVersion").cloned().unwrap_or_else(|| json!(if had_any { "" } else { "new" }));
    cur["settingsRev"] = json!(SETTINGS_REV);
    crate::core::downloader::set_default_concurrency(cur["concurrentDownloads"].as_u64().unwrap_or(16) as usize);
    *CURRENT.write().unwrap() = cur.clone();
    cur
}

pub fn get() -> Value {
    CURRENT.read().unwrap().clone()
}

pub fn get_str(key: &str) -> String {
    CURRENT.read().unwrap().get(key).and_then(|v| v.as_str()).unwrap_or("").to_string()
}

pub fn get_bool(key: &str) -> bool {
    crate::util::truthy(CURRENT.read().unwrap().get(key).unwrap_or(&Value::Null))
}

pub fn get_f64(key: &str) -> f64 {
    CURRENT.read().unwrap().get(key).and_then(|v| v.as_f64()).unwrap_or(0.0)
}

pub fn active_account_id() -> String {
    get_str("activeAccountId")
}

/// Roue d'émotes valide : identifiants connus, sans doublon, 8 au plus ; touche parmi celles proposées.
fn clean_emotes(e: Option<&Value>) -> Value {
    let d = defaults()["emotes"].clone();
    let e = e.cloned().unwrap_or(Value::Null);
    let wheel = match e.get("wheel").and_then(|w| w.as_array()) {
        Some(list) => {
            let mut seen: Vec<String> = vec![];
            for id in list.iter().filter_map(|x| x.as_str()) {
                if data::item_by_id(id).map(|i| i["slot"] == "emote").unwrap_or(false) && !seen.iter().any(|s| s == id) {
                    seen.push(id.to_string());
                }
            }
            seen.truncate(data::max_wheel());
            json!(seen)
        }
        None => d["wheel"].clone(),
    };
    let key = match e.get("key").and_then(|k| k.as_str()) {
        Some(k) if data::emote_keys().iter().any(|x| x == k) => json!(k),
        _ => d["key"].clone(),
    };
    let camera = e.get("camera").filter(|c| c.is_boolean()).cloned().unwrap_or(d["camera"].clone());
    json!({ "wheel": wheel, "key": key, "camera": camera })
}

/// Interrupteurs des fonctions expérimentales : seulement des oui/non, sous des noms courts.
fn clean_experiments(e: Option<&Value>) -> Value {
    let re = regex::Regex::new(r"^[a-z0-9-]{1,40}$").unwrap();
    let mut out = Map::new();
    if let Some(m) = e.and_then(|v| v.as_object()) {
        for (k, v) in m {
            if re.is_match(k) && v.is_boolean() {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    Value::Object(out)
}

/// Fonction expérimentale allumée pour le compte actif (voir shared/experiments.ts).
pub fn experiment_on(id: &str) -> bool {
    let role = crate::role_state::role_of(None).role;
    let exists = data::EXPERIMENTS["EXPERIMENTS"].as_array().map(|a| a.iter().any(|x| x["id"] == id)).unwrap_or(false);
    !role.is_empty() && exists && get()["experiments"][id] == Value::Bool(true)
}

pub async fn set(patch: Value) -> Result<Value> {
    let mut patch = patch.as_object().cloned().unwrap_or_default();
    if let Some(e) = patch.get("emotes").cloned() {
        patch.insert("emotes".into(), clean_emotes(Some(&e)));
    }
    if let Some(e) = patch.get("experiments").cloned() {
        patch.insert("experiments".into(), clean_experiments(Some(&e)));
    }
    let cur = {
        let mut w = CURRENT.write().unwrap();
        let before_res = w["resolution"].clone();
        let mut next = merge(&w, &Value::Object(patch.clone()));
        if let Some(r) = patch.get("resolution").filter(|r| r.is_object()) {
            next["resolution"] = merge(&before_res, r);
        }
        // une valeur nulle retire le réglage (comme `undefined` dans la version Electron)
        if let Some(o) = next.as_object_mut() {
            for (k, v) in &patch {
                if v.is_null() {
                    o.remove(k);
                }
            }
        }
        *w = next.clone();
        next
    };
    crate::core::downloader::set_default_concurrency(cur["concurrentDownloads"].as_u64().unwrap_or(16) as usize);
    write_json(&file(), &cur, true).await?;
    bus::emit("settings", cur.clone());
    Ok(cur)
}

/// Clé de l'application dans le registre (HKCU), celle de l'installateur : « Software\<éditeur>\<produit> ».
const INSTALLER_KEY: &str = r"Software\Lithavo\Lithavo Launcher";

/// Choix laissé par la page « Confidentialité » de l'installateur (badge Lithavo, statut Discord), sous la forme
/// `badge=1;discordRpc=0` : appliqué aux réglages au démarrage suivant puis effacé (gardé si l'écriture échoue).
pub async fn apply_installer_choice() {
    let Some(raw) = crate::win::reg_str("HKCU", INSTALLER_KEY, "ChoixConfidentialite") else { return };
    let patch = parse_installer_choice(&raw);
    if !patch.is_empty() {
        if let Err(e) = set(Value::Object(patch)).await {
            eprintln!("[réglages] choix de l'installateur : {e:#}");
            return;
        }
    }
    crate::win::reg_delete_value(INSTALLER_KEY, "ChoixConfidentialite");
}

/// `badge=1;discordRpc=0` → `{"badge": true, "discordRpc": false}` (autres clés ignorées).
fn parse_installer_choice(raw: &str) -> Map<String, Value> {
    let mut patch = Map::new();
    for part in raw.split(';') {
        if let Some((k, v)) = part.split_once('=') {
            let k = k.trim();
            if matches!(k, "badge" | "discordRpc") {
                patch.insert(k.to_string(), Value::Bool(v.trim() == "1"));
            }
        }
    }
    patch
}

#[cfg(test)]
mod installer_choice_tests {
    use super::*;

    #[test]
    fn lit_le_choix_de_l_installateur() {
        assert_eq!(Value::Object(parse_installer_choice("badge=0;discordRpc=1")), json!({ "badge": false, "discordRpc": true }));
        assert_eq!(Value::Object(parse_installer_choice("badge=1;autre=0;;discordRpc")), json!({ "badge": true }));
        assert!(parse_installer_choice("").is_empty());
    }
}

/// Mémoire totale du PC, en Mo.
pub fn total_mem_mb() -> u64 {
    let Ok(mut s) = sysinfo::System::new() else { return 8192 };
    s.refresh_memory();
    (s.total_memory() as f64 / 1048576.0).round() as u64
}

/// Recommandations de mémoire (Mo) : on laisse toujours de la marge au système et au GPU.
pub fn recommend_memory(total_mb: Option<u64>) -> Value {
    let total = total_mb.unwrap_or_else(total_mem_mb) as i64;
    let round = |n: i64| std::cmp::max(1024, (n as f64 / 512.0).floor() as i64 * 512);
    let (vanilla, modded, heavy, max) = if total <= 4300 {
        (1536, 2048, 2560, total - 1536)
    } else if total <= 8600 {
        (2560, 4096, 5120, total - 2048)
    } else if total <= 16800 {
        (3072, 6144, 8192, total - 3072)
    } else {
        (4096, 8192, 12288, std::cmp::min(total - 4096, 32768))
    };
    let max = round(max);
    json!({ "vanilla": vanilla.min(max), "modded": modded.min(max), "heavy": heavy.min(max), "max": max })
}

pub fn auto_memory(loader: &str, mod_count: usize) -> u64 {
    let r = recommend_memory(None);
    let pick = if loader == "vanilla" {
        "vanilla"
    } else if mod_count > 120 {
        "heavy"
    } else {
        "modded"
    };
    r[pick].as_u64().unwrap_or(2048)
}
