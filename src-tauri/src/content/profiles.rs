//! Profils de mods : ensembles nommés de mods activés / désactivés pour une instance (ex. « Solo complet »,
//! « Serveur PvP », « Léger »). Appliquer un profil renomme seulement les fichiers en .jar / .jar.disabled : rien
//! n'est supprimé ni téléchargé.
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::PathBuf;

use super::local::{base_name, invalidate_content_cache, list_content, toggle_content};
use crate::instances::instance_dir;
use crate::tr;
use crate::util::{now_ms, read_json_or, truthy, vget, write_json_t};

#[derive(Serialize, Deserialize, Clone, Default)]
struct Profile {
    name: String,
    #[serde(default)]
    created: f64,
    #[serde(default)]
    updated: f64,
    #[serde(default)]
    mods: Map<String, Value>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct Stored {
    #[serde(default)]
    profiles: Vec<Profile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    active: Option<String>,
}

fn file(id: &str) -> PathBuf {
    instance_dir(id).join("lithavo-profiles.json")
}

async fn load(id: &str) -> Stored {
    read_json_or(&file(id), Stored::default()).await
}

async fn save(id: &str, s: &Stored) -> Result<()> {
    write_json_t(&file(id), s, true).await
}

/// Clés stables d'un mod, qui survivent aux mises à jour, de la plus fiable à la moins fiable : identifiant
/// déclaré dans le jar, projet Modrinth, nom de fichier sans numéro de version.
pub fn mod_keys(m: &Value) -> Vec<String> {
    let mut keys = vec![];
    if truthy(&m["modId"]) {
        keys.push(format!("id:{}", vget(m, "modId")));
    }
    if truthy(&m["project"]["id"]) {
        keys.push(format!("mr:{}", m["project"]["id"].as_str().unwrap_or("")));
    }
    let mut base = base_name(vget(m, "fileName"));
    if base.to_lowercase().ends_with(".jar") {
        base.truncate(base.len() - 4);
    }
    // « sodium-fabric-0.6.0+mc1.21.1 » → « sodium-fabric »
    let stem = stem_of(&base);
    keys.push(format!("file:{}", if stem.is_empty() { base.clone() } else { stem }.to_lowercase()));
    keys
}

/// Partie avant le premier séparateur suivi d'un numéro (`/[-_+]v?\d.*$/i`).
fn stem_of(base: &str) -> String {
    let b = base.as_bytes();
    for i in 0..b.len() {
        if matches!(b[i], b'-' | b'_' | b'+') {
            let mut j = i + 1;
            if j < b.len() && (b[j] == b'v' || b[j] == b'V') {
                j += 1;
            }
            if j < b.len() && b[j].is_ascii_digit() {
                return base[..i].to_string();
            }
        }
    }
    base.to_string()
}

pub fn mod_key(m: &Value) -> String {
    mod_keys(m).remove(0)
}

/// État voulu par le profil pour ce mod (None : mod inconnu du profil).
fn wanted(mods: &Map<String, Value>, m: &Value) -> Option<bool> {
    mod_keys(m).iter().find_map(|k| mods.get(k).map(truthy))
}

/// Mods activés dans le profil mais absents du dossier.
fn missing_count(p: &Map<String, Value>, mods: &[Value]) -> usize {
    let present: HashSet<String> = mods.iter().flat_map(mod_keys).collect();
    p.iter().filter(|(k, v)| truthy(v) && !present.contains(*k)).count()
}

fn describe(p: &Profile, mods: &[Value], active: Option<&str>) -> Value {
    let (mut differs, mut unknown) = (0, 0);
    for m in mods {
        match wanted(&p.mods, m) {
            None => unknown += 1,
            Some(w) if w != truthy(&m["enabled"]) => differs += 1,
            _ => {}
        }
    }
    json!({
        "name": p.name,
        "created": p.created,
        "updated": p.updated,
        "enabled": p.mods.values().filter(|v| truthy(v)).count(),
        "total": p.mods.len(),
        "matches": differs == 0 && unknown == 0,
        "differs": differs,
        "unknown": unknown,
        "missing": missing_count(&p.mods, mods),
        "active": Some(p.name.as_str()) == active,
    })
}

pub async fn list_profiles(id: &str) -> Result<Value> {
    let (s, mods) = tokio::join!(load(id), list_content(id, "mods", false));
    let mods = mods?;
    Ok(json!({ "profiles": s.profiles.iter().map(|p| describe(p, &mods, s.active.as_deref())).collect::<Vec<_>>() }))
}

fn clean_name(name: &str) -> Result<String> {
    let n: String = name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect();
    if n.is_empty() {
        return Err(anyhow!(tr!("Donnez un nom au profil.")));
    }
    Ok(n)
}

/// Enregistre l'état actuel des mods sous ce nom (remplace un profil du même nom).
pub async fn save_profile(id: &str, name: &str) -> Result<Value> {
    let n = clean_name(name)?;
    let (s, mods) = tokio::join!(load(id), list_content(id, "mods", false));
    let (mut s, mods) = (s, mods?);
    let mut snap = Map::new();
    // deux fichiers pour le même mod : activé si l'un des deux l'est
    for m in &mods {
        let k = mod_key(m);
        let on = truthy(&m["enabled"]) || snap.get(&k).map(truthy).unwrap_or(false);
        snap.insert(k, json!(on));
    }
    let now = now_ms() as f64;
    match s.profiles.iter().position(|p| p.name.to_lowercase() == n.to_lowercase()) {
        Some(i) => {
            let p = &mut s.profiles[i];
            p.name = n.clone();
            p.updated = now;
            p.mods = snap;
        }
        None => {
            if s.profiles.len() >= 30 {
                return Err(anyhow!(tr!("30 profils au maximum par instance.")));
            }
            s.profiles.push(Profile { name: n.clone(), created: now, updated: now, mods: snap });
        }
    }
    s.active = Some(n);
    save(id, &s).await?;
    list_profiles(id).await
}

/// Applique un profil. Les mods ajoutés après sa création (inconnus du profil) gardent leur état, sauf si
/// `unknown` vaut « disable ».
pub async fn apply_profile(id: &str, name: &str, unknown_mode: &str) -> Result<Value> {
    if crate::core::game::is_running(id) {
        return Err(anyhow!(tr!("Fermez le jeu avant de changer de profil : les mods sont chargés au démarrage.")));
    }
    let mut s = load(id).await;
    let p = s.profiles.iter().find(|x| x.name == name).cloned().ok_or_else(|| anyhow!(tr!("Ce profil n’existe plus.")))?;
    let mods = list_content(id, "mods", false).await?;
    let (mut enabled, mut disabled) = (0, 0);
    let mut unknown: Vec<String> = vec![];
    for m in &mods {
        let want = match wanted(&p.mods, m) {
            Some(w) => w,
            None => {
                unknown.push(if truthy(&m["name"]) { vget(m, "name") } else { vget(m, "fileName") }.to_string());
                if unknown_mode != "disable" {
                    continue;
                }
                false
            }
        };
        if want == truthy(&m["enabled"]) {
            continue;
        }
        toggle_content(id, "mods", vget(m, "fileName"), want).await?;
        if want {
            enabled += 1;
        } else {
            disabled += 1;
        }
    }
    invalidate_content_cache(id);
    s.active = Some(p.name.clone());
    save(id, &s).await?;
    Ok(json!({ "enabled": enabled, "disabled": disabled, "unknown": unknown, "missing": missing_count(&p.mods, &mods) }))
}

pub async fn delete_profile(id: &str, name: &str) -> Result<Value> {
    let mut s = load(id).await;
    s.profiles.retain(|p| p.name != name);
    if s.active.as_deref() == Some(name) {
        s.active = None;
    }
    save(id, &s).await?;
    list_profiles(id).await
}

pub async fn rename_profile(id: &str, from: &str, to: &str) -> Result<Value> {
    let n = clean_name(to)?;
    let mut s = load(id).await;
    if s.profiles.iter().any(|p| p.name.to_lowercase() == n.to_lowercase() && p.name != from) {
        return Err(anyhow!(tr!("Un profil porte déjà ce nom.")));
    }
    let p = s.profiles.iter_mut().find(|x| x.name == from).ok_or_else(|| anyhow!(tr!("Ce profil n’existe plus.")))?;
    p.name = n.clone();
    if s.active.as_deref() == Some(from) {
        s.active = Some(n);
    }
    save(id, &s).await?;
    list_profiles(id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cles_de_mod() {
        let m = json!({ "fileName": "sodium-fabric-0.6.0+mc1.21.1.jar.disabled" });
        assert_eq!(mod_keys(&m), vec!["file:sodium-fabric"]);
        let m = json!({ "fileName": "Iris_v1.8.jar", "modId": "iris", "project": { "id": "YL57xq9U" } });
        assert_eq!(mod_keys(&m), vec!["id:iris", "mr:YL57xq9U", "file:iris"]);
        assert_eq!(mod_keys(&json!({ "fileName": "-1.0.jar" })), vec!["file:-1.0"]);
    }
}
