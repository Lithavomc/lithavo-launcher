//! Sélections Lithavo : listes de mods et de packs reconnus (performances, confort, shaders), vérifiées en direct
//! auprès de Modrinth pour la version de Minecraft et le loader de l'instance. Aucune promesse de gain chiffré ; les
//! dépendances sont installées automatiquement.
use anyhow::Result;
use futures_util::future::join_all;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use super::install::install_content;
use super::local::list_content;
use super::modrinth::{compatible_loaders, get_projects_bulk, get_versions, pick_best};
use crate::instances::{game_dir_of, get_config};
use crate::tr;
use crate::util::{err_msg, is_cancelled, obj, some_truthy, truthy, vget, vstr};

struct Candidate {
    slug: &'static str,
    shader: bool,
    category: &'static str,
    description: String,
    recommended: bool,
    /// ne proposer que si ce slug n'est pas compatible (alternative)
    fallback_for: Option<&'static str>,
}

fn c(slug: &'static str, category: &'static str, description: String, recommended: bool) -> Candidate {
    Candidate { slug, shader: false, category, description, recommended, fallback_for: None }
}

fn selection(id: &str) -> Vec<Candidate> {
    match id {
        "confort" => vec![
            c("modmenu", "interface", tr!("Liste des mods installés et accès direct à leurs réglages depuis le jeu."), true),
            c("appleskin", "informations", tr!("Affiche la saturation et ce que rapporte chaque aliment."), true),
            c("jade", "informations", tr!("Indique le nom et le mod du bloc ou de l’entité visé."), true),
            c("mouse-tweaks", "inventaire", tr!("Déplacement d’objets à la souris : glisser, molette, tri rapide."), true),
            c("controlling", "interface", tr!("Recherche et conflits dans l’écran des touches."), true),
            c("zoomify", "interface", tr!("Zoom fluide réglable sur une touche."), true),
            c("shulkerboxtooltip", "inventaire", tr!("Aperçu du contenu des boîtes de Shulker au survol."), false),
            c("chat-heads", "interface", tr!("Tête du joueur à côté de ses messages dans le chat."), false),
            c("jei", "informations", tr!("Recettes et usages de tous les objets (plus lourd à charger)."), false),
        ],
        "shaders" => vec![
            c("iris", "shaders", tr!("Charge les packs de shaders, avec Sodium (installé automatiquement)."), true),
            Candidate { fallback_for: Some("iris"), ..c("oculus", "shaders", tr!("Portage d’Iris pour Forge (avec Embeddium, installé automatiquement)."), true) },
            Candidate { shader: true, ..c("complementary-reimagined", "pack de shaders", tr!("Rendu fidèle au style de Minecraft, nombreux réglages. Pour cartes graphiques moyennes et plus."), true) },
            Candidate { shader: true, ..c("makeup-ultra-fast-shaders", "pack de shaders", tr!("Très léger : convient aux PC portables et aux cartes graphiques intégrées."), false) },
            Candidate { shader: true, ..c("bsl-shaders", "pack de shaders", tr!("Lumière chaude et eau soignée. Assez exigeant."), false) },
        ],
        _ => vec![
            c("sodium", "rendu", tr!("Moteur de rendu moderne : réduit fortement le coût CPU du rendu des chunks."), true),
            Candidate { fallback_for: Some("sodium"), ..c("embeddium", "rendu", tr!("Portage de Sodium pour Forge/NeoForge (anciennes versions)."), true) },
            c("lithium", "logique", tr!("Optimise la logique du jeu (IA, physique, ticks) sans changer le gameplay."), true),
            c("ferrite-core", "mémoire", tr!("Réduit la consommation de mémoire vive (modèles de blocs, états)."), true),
            c("modernfix", "démarrage", tr!("Accélère le démarrage et réduit la mémoire utilisée, surtout avec beaucoup de mods."), true),
            c("entityculling", "rendu", tr!("Ne dessine pas les entités et blocs-entités cachés derrière les murs."), true),
            c("immediatelyfast", "rendu", tr!("Accélère le rendu immédiat (HUD, texte, entités)."), true),
            c("dynamic-fps", "logique", tr!("Réduit les FPS et la charge quand la fenêtre n’est pas au premier plan."), true),
            c("moreculling", "rendu", tr!("Culling supplémentaire de faces de blocs (feuilles, etc.)."), false),
        ],
    }
}

pub async fn suggest_selection(instance_id: &str, sel: &str) -> Result<Vec<Value>> {
    let cfg = get_config(instance_id)?;
    let loader = cfg.get("loader").and_then(|v| v.as_str()).unwrap_or("vanilla").to_string();
    if loader == "vanilla" {
        return Ok(vec![]);
    }
    let gv = cfg.get("gameVersion").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let list = selection(sel);
    let mod_loaders = compatible_loaders(&loader, "mod", Some(&gv));
    let (mods, packs) = tokio::join!(list_content(instance_id, "mods", true), async {
        if sel == "shaders" {
            list_content(instance_id, "shaderpacks", true).await
        } else {
            Ok(vec![])
        }
    });
    let installed: HashSet<String> = mods?.iter().chain(packs?.iter()).filter_map(|m| m["project"]["slug"].as_str().filter(|s| !s.is_empty()).map(String::from)).collect();
    let slugs: Vec<String> = list.iter().map(|c| c.slug.to_string()).collect();
    let projects = get_projects_bulk(&slugs).await.unwrap_or_default();
    let by_slug: HashMap<String, Value> = projects.into_iter().map(|p| (vstr(&p["slug"]), p)).collect();
    let checks: Vec<Option<(&Candidate, Value, Option<Value>)>> = join_all(list.iter().map(|c| {
        let (p, loaders, gv) = (by_slug.get(c.slug).cloned(), if c.shader { vec![] } else { mod_loaders.clone() }, gv.clone());
        async move {
            let p = p?;
            let versions = get_versions(vget(&p, "id"), &loaders, &[gv]).await.unwrap_or_default();
            Some((c, p, pick_best(&versions)))
        }
    }))
    .await;
    let compatible: HashSet<&str> = checks.iter().flatten().filter(|x| x.2.is_some()).map(|x| x.0.slug).collect();
    // un élément indisponible est remplacé par son alternative compatible (Sodium → Embeddium, Iris → Oculus)
    let replaced: HashSet<&str> = checks.iter().flatten().filter(|x| x.2.is_some()).filter_map(|x| x.0.fallback_for.filter(|f| !compatible.contains(f))).collect();
    let mut out = vec![];
    for (c, p, best) in checks.into_iter().flatten() {
        if let Some(f) = c.fallback_for {
            if compatible.contains(f) || best.is_none() {
                continue;
            }
        }
        if replaced.contains(c.slug) {
            continue;
        }
        out.push(obj(vec![
            ("projectId", Some(p["id"].clone())),
            ("slug", Some(json!(c.slug))),
            ("type", Some(json!(if c.shader { "shader" } else { "mod" }))),
            ("title", Some(p["title"].clone())),
            ("description", Some(json!(c.description))),
            ("iconUrl", some_truthy(&p["icon_url"])),
            ("category", Some(json!(c.category))),
            ("compatible", Some(json!(best.is_some()))),
            ("installed", Some(json!(installed.contains(c.slug)))),
            ("versionId", best.as_ref().map(|b| b["id"].clone())),
            ("versionNumber", best.as_ref().map(|b| b["versionNumber"].clone())),
            ("recommended", Some(json!(c.recommended))),
        ]));
    }
    out.sort_by(|a, b| truthy(&b["compatible"]).cmp(&truthy(&a["compatible"])).then(truthy(&b["recommended"]).cmp(&truthy(&a["recommended"]))));
    Ok(out)
}

/// Fichier de réglages d'Iris (Fabric, Quilt, NeoForge) ou d'Oculus (Forge).
fn shader_config_file(instance_id: &str) -> Result<PathBuf> {
    let forge = get_config(instance_id)?.get("loader").and_then(|v| v.as_str()) == Some("forge");
    Ok(game_dir_of(instance_id).join("config").join(if forge { "oculus.properties" } else { "iris.properties" }))
}

/// Active le pack indiqué au prochain démarrage, seulement si aucun pack n'est déjà choisi (un choix de
/// l'utilisateur n'est jamais remplacé).
pub async fn preselect_shader_pack(instance_id: &str, file_name: &str) -> Result<bool> {
    let file = shader_config_file(instance_id)?;
    let cur = tokio::fs::read_to_string(&file).await.unwrap_or_default();
    let mut lines: Vec<String> = cur.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l).to_string()).filter(|l| !l.is_empty()).collect();
    let get = |lines: &[String], k: &str| lines.iter().find_map(|l| l.strip_prefix(&format!("{k}=")).map(String::from));
    if get(&lines, "shaderPack").is_some_and(|v| !v.is_empty()) {
        return Ok(false);
    }
    let set = |lines: &mut Vec<String>, k: &str, v: &str| {
        // échappement des propriétés Java pour les caractères spéciaux du nom de fichier
        let val = v.replace('\\', "\\\\").replace(':', "\\:").replace('=', "\\=");
        match lines.iter().position(|l| l.starts_with(&format!("{k}="))) {
            Some(i) => lines[i] = format!("{k}={val}"),
            None => lines.push(format!("{k}={val}")),
        }
    };
    set(&mut lines, "shaderPack", file_name);
    set(&mut lines, "enableShaders", "true");
    if let Some(d) = file.parent() {
        tokio::fs::create_dir_all(d).await?;
    }
    tokio::fs::write(&file, format!("{}\n", lines.join("\n"))).await?;
    Ok(true)
}

/// Installe les éléments choisis (mods d'abord, puis packs de shaders) : projectId, versionId, title, type?.
pub async fn install_selection(instance_id: &str, items: Vec<Value>) -> Result<Value> {
    let mut installed: Vec<Value> = vec![];
    let mut failed = vec![];
    let mut shader_pack: Option<String> = None;
    let mut ordered = items;
    ordered.sort_by_key(|i| vget(i, "type") == "shader");
    for it in &ordered {
        let ty = if truthy(&it["type"]) { vstr(&it["type"]) } else { "mod".into() };
        let req = json!({ "instanceId": instance_id, "source": "modrinth", "projectId": it["projectId"], "versionId": it["versionId"], "type": ty, "title": it["title"] });
        match install_content(&req).await {
            Ok(r) => {
                let list = r["installed"].as_array().cloned().unwrap_or_default();
                if ty == "shader" && shader_pack.is_none() {
                    shader_pack = list.first().and_then(|f| f.as_str()).map(String::from);
                }
                installed.extend(list);
            }
            Err(e) if is_cancelled(&e) => return Err(e),
            Err(e) => failed.push(json!({ "title": it["title"], "error": err_msg(&e) })),
        }
    }
    let preselected = match &shader_pack {
        Some(p) => preselect_shader_pack(instance_id, p).await.unwrap_or(false),
        None => false,
    };
    Ok(json!({ "installed": installed, "failed": failed, "preselected": if preselected { json!(shader_pack) } else { Value::Null } }))
}
