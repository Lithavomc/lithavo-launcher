//! Bouton « Rejoindre » d'un serveur partenaire : l'instance qui correspond à sa fiche (version de Minecraft, loader
//! et, s'il y en a un, modpack Modrinth) est retrouvée, ou créée la première fois ; l'interface la lance ensuite sur
//! l'adresse du serveur. La fiche est relue depuis la liste publique vérifiée, jamais prise de l'interface.
use anyhow::{anyhow, Result};
use futures_util::future::{BoxFuture, FutureExt, Shared};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use crate::instances::{all_configs, create_instance, get_instance, update_instance, CreateParams};
use crate::tr;
use crate::util::*;

fn slug_ok(s: &str) -> bool {
    regex::Regex::new(r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$").unwrap().is_match(s)
}

/// Ce qui distingue deux préparations : une fiche qui change de version ou de modpack donne une autre instance.
fn key_of(g: &Value) -> String {
    [vstr(&g["version"]), vstr(&g["loader"]), vstr(&g["pack"]["project"]), vstr(&g["pack"]["version"])].join("|")
}

async fn partner_of(slug: &str) -> Result<Value> {
    if !slug_ok(slug) {
        return Err(anyhow!(tr!("Lien de serveur partenaire invalide.")));
    }
    let list = crate::roles::partners(false).await?;
    list["partners"]
        .as_array()
        .and_then(|a| a.iter().find(|p| p["slug"] == slug).cloned())
        .ok_or_else(|| anyhow!(tr!("Ce serveur ne fait pas (ou plus) partie des partenaires Lithavo.")))
}

/// Instance déjà préparée pour la fiche actuelle d'un partenaire, et ancienne instance s'il a changé de version.
pub async fn join_state(slug: &str) -> Result<Value> {
    let p = partner_of(slug).await?;
    let mut mine: Vec<Map<String, Value>> = all_configs().into_iter().filter(|c| c.get("partner").map(|x| x["slug"] == slug).unwrap_or(false)).collect();
    let game = p.get("game").filter(|g| g.is_object());
    let ready = game.and_then(|g| mine.iter().find(|c| c["partner"]["key"] == key_of(g)).cloned());
    let previous = if ready.is_some() {
        None
    } else {
        let t = |c: &Map<String, Value>| c.get("lastPlayed").and_then(|v| v.as_f64()).filter(|v| *v > 0.0).or_else(|| c.get("created").and_then(|v| v.as_f64())).unwrap_or(0.0);
        mine.sort_by(|a, b| t(b).partial_cmp(&t(a)).unwrap_or(std::cmp::Ordering::Equal));
        mine.into_iter().next()
    };
    let view = |c: Option<Map<String, Value>>| async move {
        match c {
            Some(c) => get_instance(c.get("id").and_then(|v| v.as_str()).unwrap_or("")).await.unwrap_or(Value::Null),
            None => Value::Null,
        }
    };
    Ok(json!({ "ready": view(ready).await, "previous": view(previous).await }))
}

type Job = Shared<BoxFuture<'static, Result<Value, String>>>;
static PREPARING: LazyLock<Mutex<HashMap<String, Job>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

async fn prepare(slug: String) -> Result<Value> {
    let p = partner_of(&slug).await?;
    let g = p.get("game").filter(|g| g.is_object()).cloned().ok_or_else(|| anyhow!(tr!("Ce serveur n’a pas indiqué sa version : choisissez une de vos instances.")))?;
    let st = join_state(&slug).await?;
    if !st["ready"].is_null() {
        return Ok(st["ready"].clone());
    }
    let name = vstr(&p["name"]);
    let inst = if g["pack"].is_object() {
        crate::content::modpack::install_modrinth_pack(&vstr(&g["pack"]["project"]), &vstr(&g["pack"]["version"]), Some(&name)).await?
    } else {
        create_instance(CreateParams::from_value(&json!({ "name": name, "gameVersion": g["version"], "loader": g["loader"] }))).await?
    };
    let mut patch = Map::new();
    patch.insert("partner".into(), json!({ "slug": slug, "key": key_of(&g) }));
    update_instance(&vstr(&inst["id"]), patch).await
}

/// Instance prête pour le serveur : retrouvée, ou créée (et le modpack installé) ; un double clic ne crée rien de plus.
pub async fn prepare_join(slug: &str) -> Result<Value> {
    let job = {
        let mut map = PREPARING.lock().unwrap();
        map.entry(slug.to_string())
            .or_insert_with(|| {
                let s = slug.to_string();
                async move {
                    let r = prepare(s.clone()).await.map_err(|e| err_msg(&e));
                    PREPARING.lock().unwrap().remove(&s);
                    r
                }
                .boxed()
                .shared()
            })
            .clone()
    };
    job.await.map_err(|e| anyhow!(e))
}

// Lien « lithavomc://rejoindre/<serveur> » (bouton Rejoindre du site) : le launcher s'ouvre sur la page Partenaires,
// fenêtre de choix ouverte ; rien n'est lancé sans un clic du joueur.
static PENDING_JOIN: Mutex<String> = Mutex::new(String::new());

/// Lit un argument de la ligne de commande ; vrai si c'était un lien Rejoindre.
pub fn read_join_link(arg: &str) -> bool {
    let re = regex::Regex::new(r"(?i)^lithavomc://rejoindre/([a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)/?$").unwrap();
    match re.captures(arg.trim()) {
        Some(m) => {
            *PENDING_JOIN.lock().unwrap() = m[1].to_lowercase();
            true
        }
        None => false,
    }
}

/// Serveur demandé par le dernier lien, une seule fois.
pub fn take_pending_join() -> String {
    std::mem::take(&mut *PENDING_JOIN.lock().unwrap())
}
