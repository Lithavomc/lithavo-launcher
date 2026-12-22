//! Pendant une partie : repère les mods qui n'arrivent pas à modifier le jeu ou un autre mod (erreur Mixin qui ne fait
//! pas planter le jeu) et le dit au joueur, avec le nom et la version des mods en cause.
//!
//! Exemple réel : Flashback Extras 1.3.3 avec Flashback 0.50.0 (Minecraft 26.3). Flashback Extras modifie une fonction
//! que Flashback 0.50.0 a changée ; à l'ouverture d'un replay, Flashback abandonne et revient à l'écran titre sans
//! aucun message. Le joueur ne pouvait pas deviner quel mod était en cause.
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use super::game::{is_running, push_lines};
use super::launch::LogLine;
use crate::content::classfile::missing_member;
use crate::content::modcheck::{read_mod_info_sync, ModInfo};
use crate::content::repair;
use crate::content::zip::ZipRead;
use crate::tr;
use crate::util::bus;

struct Watch {
    game_dir: PathBuf,
    /// mods déjà signalés pendant cette partie (un seul message par mod)
    seen: HashSet<String>,
}

static WATCH: LazyLock<Mutex<HashMap<String, Watch>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// « Mixin apply for mod flashbackextras failed flashbackextras.mixins.json:EditorStateMixin from mod flashbackextras
/// -> com.moulberry.flashback.state.EditorState: … » (Fabric et Quilt)
static FAILURE: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"Mixin apply for mod (\S+) failed .*?-> ([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+)").unwrap());

pub fn start(id: &str, game_dir: &Path) {
    WATCH.lock().unwrap().insert(id.to_string(), Watch { game_dir: game_dir.to_path_buf(), seen: HashSet::new() });
}

pub fn stop(id: &str) {
    WATCH.lock().unwrap().remove(id);
}

/// Mod en cause et classe qu'il n'a pas pu modifier.
pub fn parse_failure(text: &str) -> Option<(String, String)> {
    FAILURE.captures(text).map(|c| (c[1].to_string(), c[2].to_string()))
}

/// Lignes du journal reçues pendant la partie.
pub fn scan(id: &str, lines: &[LogLine]) {
    for l in lines {
        if l.level != "ERROR" && l.level != "FATAL" {
            continue;
        }
        let Some((mod_id, class)) = parse_failure(&l.text) else { continue };
        let game_dir = {
            let mut all = WATCH.lock().unwrap();
            let Some(w) = all.get_mut(id) else { continue };
            if !w.seen.insert(mod_id.clone()) {
                continue;
            }
            w.game_dir.clone()
        };
        let (id, text) = (id.to_string(), l.text.clone());
        tauri::async_runtime::spawn(async move { report(id, game_dir, mod_id, class, text).await });
    }
}

/// Mod installé : nom, version et fichier.
#[derive(Debug, PartialEq)]
pub struct ModRef {
    pub name: String,
    pub version: Option<String>,
    pub file: String,
}

impl From<ModInfo> for ModRef {
    fn from(i: ModInfo) -> ModRef {
        ModRef { file: repair::file_of(&i.file), name: i.name, version: i.version }
    }
}

/// Propriétaire de la classe que le mod n'a pas pu modifier.
#[derive(Debug, PartialEq)]
pub enum Owner {
    Minecraft,
    Mod(ModRef),
    Unknown,
}

fn mod_jars(game_dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(game_dir.join("mods"))
        .map(|rd| rd.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().map(|x| x.eq_ignore_ascii_case("jar")).unwrap_or(false)).collect())
        .unwrap_or_default();
    v.sort();
    v
}

fn has_id(info: &ModInfo, mod_id: &str) -> bool {
    info.ids.iter().chain(info.provides.iter()).any(|x| x == mod_id)
}

/// Nom et version du mod en cause, et propriétaire de la classe visée (lecture des jars du dossier mods).
pub fn identify(game_dir: &Path, mod_id: &str, class: &str) -> (Option<ModRef>, Owner) {
    let jars = mod_jars(game_dir);
    let culprit = jars.iter().filter_map(|p| read_mod_info_sync(p).ok()).find(|i| has_id(i, mod_id)).map(ModRef::from);
    let owner = if class.starts_with("net.minecraft.") || class.starts_with("com.mojang.") {
        Owner::Minecraft
    } else {
        let entry = format!("{}.class", class.replace('.', "/"));
        jars.iter()
            .find(|p| ZipRead::open(p).map(|z| z.has(&entry)).unwrap_or(false))
            .and_then(|p| read_mod_info_sync(p).ok())
            .filter(|i| !i.unknown && !has_id(i, mod_id))
            .map(|i| Owner::Mod(i.into()))
            .unwrap_or(Owner::Unknown)
    };
    (culprit, owner)
}

fn version_suffix(v: &Option<String>) -> String {
    v.as_deref().filter(|x| !x.is_empty()).map(|x| format!(" {x}")).unwrap_or_default()
}

/// Message pour le joueur.
pub fn message(mod_id: &str, class: &str, culprit: &Option<ModRef>, owner: &Owner) -> String {
    let (name, version) = match culprit {
        Some(m) if !m.name.is_empty() => (m.name.clone(), version_suffix(&m.version)),
        _ => (mod_id.to_string(), String::new()),
    };
    match owner {
        Owner::Mod(other) => tr!(
            "« {0} »{1} n’a pas pu modifier « {2} »{3} : ces deux versions ne sont pas compatibles, et une partie de l’un des deux mods ne marchera pas (par exemple un écran qui ne s’ouvre pas). Cherchez une version de « {0} » faite pour cette version de « {2} », ou désactivez « {0} ».",
            name,
            version,
            other.name,
            version_suffix(&other.version)
        ),
        Owner::Minecraft => tr!(
            "« {0} »{1} n’a pas pu modifier Minecraft : il n’est sans doute pas fait pour cette version du jeu ou du loader, et une partie du mod ne marchera pas. Mettez-le à jour ou désactivez-le.",
            name,
            version
        ),
        Owner::Unknown => tr!("« {0} »{1} n’a pas pu modifier {2} : une partie du mod ne marchera pas. Mettez-le à jour ou désactivez-le.", name, version, class),
    }
}

/// Problème à enregistrer (voir content/repair.rs) et message pour le joueur.
pub fn describe(game_dir: &Path, mod_id: &str, class: &str, text: &str) -> (Value, String) {
    let (culprit, owner) = identify(game_dir, mod_id, class);
    let msg = message(mod_id, class, &culprit, &owner);
    let as_json = |m: &ModRef| json!({ "kind": "mod", "name": m.name, "version": m.version, "file": m.file });
    let issue = json!({
        "modId": mod_id,
        "name": culprit.as_ref().map(|m| m.name.as_str()).filter(|n| !n.is_empty()).unwrap_or(mod_id),
        "version": culprit.as_ref().and_then(|m| m.version.clone()),
        "file": culprit.as_ref().map(|m| m.file.as_str()).unwrap_or(""),
        "class": class,
        "member": missing_member(text).map(|m| json!({ "name": m.name, "desc": m.desc })),
        "owner": match &owner {
            Owner::Mod(m) => as_json(m),
            Owner::Minecraft => json!({ "kind": "minecraft" }),
            Owner::Unknown => json!({ "kind": "unknown" }),
        },
        "message": msg,
    });
    (issue, msg)
}

async fn report(id: String, game_dir: PathBuf, mod_id: String, class: String, text: String) {
    let Ok((issue, msg)) = tokio::task::spawn_blocking(move || describe(&game_dir, &mod_id, &class, &text)).await else { return };
    let known = issue["file"].as_str().map(|f| !f.is_empty()).unwrap_or(false);
    // enregistré même si le jeu plante : la page de l'instance propose alors de réparer
    if !repair::record(&id, issue).await {
        return;
    }
    // Au démarrage, cette erreur fait souvent planter le jeu : le diagnostic de plantage s'en charge alors.
    tokio::time::sleep(std::time::Duration::from_secs(4)).await;
    if !is_running(&id) {
        return;
    }
    let name = crate::instances::get_config(&id).ok().and_then(|c| c.get("name").and_then(|v| v.as_str()).map(String::from)).unwrap_or_else(|| id.clone());
    let title = tr!("Mod incompatible dans {0}", name);
    push_lines(&id, vec![LogLine::new("WARN", Some("Lithavo"), msg.clone())]);
    let mut toast = json!({ "type": "warning", "title": title, "message": msg });
    if known {
        toast["action"] = json!({ "label": tr!("Réparer"), "instanceId": id });
    }
    bus::send("toast", toast);
    crate::notify::notify(&title, &msg);
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINE: &str = "Mixin apply for mod flashbackextras failed flashbackextras.mixins.json:EditorStateMixin from mod flashbackextras -> com.moulberry.flashback.state.EditorState: org.spongepowered.asm.mixin.transformer.throwables.InvalidMixinException @Shadow method currentScene()Lcom/moulberry/flashback/state/EditorScene; in flashbackextras.mixins.json:EditorStateMixin from mod flashbackextras was not located in the target class com.moulberry.flashback.state.EditorState.";

    #[test]
    fn lit_la_ligne_de_fabric() {
        assert_eq!(parse_failure(LINE), Some(("flashbackextras".into(), "com.moulberry.flashback.state.EditorState".into())));
        assert_eq!(parse_failure("Mixin apply for mod sodium failed sodium.mixins.json:X from mod sodium -> net.minecraft.client.Minecraft: boom"), Some(("sodium".into(), "net.minecraft.client.Minecraft".into())));
        assert_eq!(parse_failure("Loading replay from C:\\replays\\a.zip"), None);
    }

    #[test]
    fn retrouve_les_deux_mods() {
        let dir = std::env::temp_dir().join(format!("lithavo-modwatch-{}", std::process::id()));
        let mods = dir.join("mods");
        std::fs::create_dir_all(&mods).unwrap();
        let fmj = |id: &str, name: &str, v: &str| (String::from("fabric.mod.json"), format!(r#"{{"schemaVersion":1,"id":"{id}","name":"{name}","version":"{v}"}}"#).into_bytes());
        let extras = crate::content::zip::zip_bytes(&[fmj("flashbackextras", "Flashback Extras", "1.3.3")]).unwrap();
        let flashback =
            crate::content::zip::zip_bytes(&[fmj("flashback", "Flashback", "0.50.0"), ("com/moulberry/flashback/state/EditorState.class".into(), vec![0xCA, 0xFE])]).unwrap();
        std::fs::write(mods.join("flashback-extras-1.3.3.jar"), extras).unwrap();
        std::fs::write(mods.join("Flashback-0.50.0.jar"), flashback).unwrap();
        let (culprit, owner) = identify(&dir, "flashbackextras", "com.moulberry.flashback.state.EditorState");
        let mod_ref = |name: &str, version: &str, file: &str| ModRef { name: name.into(), version: Some(version.into()), file: file.into() };
        assert_eq!(culprit, Some(mod_ref("Flashback Extras", "1.3.3", "flashback-extras-1.3.3.jar")));
        assert_eq!(owner, Owner::Mod(mod_ref("Flashback", "0.50.0", "Flashback-0.50.0.jar")));
        let (issue, _) = describe(&dir, "flashbackextras", "com.moulberry.flashback.state.EditorState", LINE);
        assert_eq!((issue["owner"]["file"].as_str(), issue["member"]["name"].as_str()), (Some("Flashback-0.50.0.jar"), Some("currentScene")));
        let msg = message("flashbackextras", "com.moulberry.flashback.state.EditorState", &culprit, &owner);
        assert!(msg.contains("Flashback Extras") && msg.contains("1.3.3") && msg.contains("0.50.0"), "{msg}");
        assert_eq!(identify(&dir, "flashbackextras", "net.minecraft.client.Minecraft").1, Owner::Minecraft);
        assert_eq!(identify(&dir, "inconnu", "org.example.Truc"), (None, Owner::Unknown));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
