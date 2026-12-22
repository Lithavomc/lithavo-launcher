//! Réparer un mod incompatible repéré pendant une partie (voir core/modwatch.rs) : le désactiver, ou installer une
//! version qui va avec l'autre mod.
//!
//! Le choix d'une version repose sur deux faits vérifiables : la date (un mod est écrit contre la version de l'autre
//! mod qui existait alors) et le contenu du fichier (la fonction que le mod cherche s'y trouve-t-elle ?). Exemple
//! réel : Flashback Extras 1.3.3 (16/11/2026) avec Flashback 0.50.0 (28/11/2026) → Flashback 0.43.6 (21/09/2026).
//!
//! Le jeu garde ses mods ouverts : pendant une partie, la réparation choisie attend la fermeture du jeu.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

use super::classfile::{declares, Member};
use super::install::replace_content;
use super::local::{base_name, content_dir, list_content, toggle_content};
use super::modrinth::{compatible_loaders, get_version, get_versions, parse_date_ms, pick_best};
use super::remotezip::read_entry;
use crate::core::game::is_running;
use crate::instances::{get_config, instance_dir};
use crate::tr;
use crate::util::{bus, exists, key_lock, now_ms, read_json_or, truthy, vget, vstr, write_json};

/// Versions d'un mod examinées au plus.
const MAX_CHECKS: usize = 6;

fn store(id: &str) -> PathBuf {
    instance_dir(id).join(".lithavo-incompatibles.json")
}

async fn load(id: &str) -> Value {
    let mut v = read_json_or::<Value>(&store(id), json!({})).await;
    if !v["issues"].is_array() {
        v["issues"] = json!([]);
    }
    if !v["holds"].is_array() {
        v["holds"] = json!([]);
    }
    v
}

fn issues_of(v: &Value) -> Vec<Value> {
    v["issues"].as_array().cloned().unwrap_or_default()
}

/// L'interface relit la liste des problèmes.
pub fn changed(id: &str) {
    bus::send("mod-issues", json!({ "instanceId": id }));
}

fn cfg_str(id: &str, k: &str) -> String {
    get_config(id).ok().and_then(|c| c.get(k).and_then(|v| v.as_str()).map(String::from)).unwrap_or_default()
}

/// Même problème, avec les mêmes fichiers.
fn same_issue(a: &Value, b: &Value) -> bool {
    ["modId", "file"].iter().all(|k| a[*k] == b[*k]) && a["owner"]["file"] == b["owner"]["file"]
}

/// Enregistre un problème (champs : modId, name, version, file, class, member?, owner). Renvoie faux si le joueur a
/// demandé de l'ignorer.
pub async fn record(id: &str, mut issue: Value) -> bool {
    let lock = key_lock(&format!("incompatibles:{id}"));
    let _g = lock.lock().await;
    let mut st = load(id).await;
    let mut list = issues_of(&st);
    issue["at"] = json!(now_ms());
    issue["gameVersion"] = json!(cfg_str(id, "gameVersion"));
    let mut ignored = false;
    if let Some(old) = list.iter().find(|i| same_issue(i, &issue)) {
        ignored = truthy(&old["ignored"]);
        issue["ignored"] = old["ignored"].clone();
        issue["pending"] = old["pending"].clone();
    }
    list.retain(|i| i["modId"] != issue["modId"]);
    list.push(issue);
    st["issues"] = json!(list);
    if let Err(e) = write_json(&store(id), &st, true).await {
        eprintln!("[incompatibles] {e:#}");
    }
    drop(_g);
    changed(id);
    !ignored
}

/// Le problème existe-t-il toujours ? Non dès qu'un des deux mods a été désactivé, retiré ou changé de version.
async fn still_there(id: &str, issue: &Value) -> bool {
    let dir = content_dir(id, "mods");
    let present = |f: &str| {
        let p = dir.join(f);
        let ok = !f.is_empty() && !f.contains(['/', '\\']);
        async move { ok && exists(&p).await }
    };
    if vget(issue, "gameVersion") != cfg_str(id, "gameVersion") || !present(vget(issue, "file")).await {
        return false;
    }
    vget(&issue["owner"], "kind") != "mod" || present(vget(&issue["owner"], "file")).await
}

/// Problèmes encore d'actualité (les autres sont oubliés).
pub async fn list(id: &str) -> Vec<Value> {
    let lock = key_lock(&format!("incompatibles:{id}"));
    let _g = lock.lock().await;
    let mut st = load(id).await;
    let all = issues_of(&st);
    let mut out = vec![];
    for i in &all {
        if still_there(id, i).await {
            out.push(i.clone());
        }
    }
    if out.len() != all.len() {
        st["issues"] = json!(out);
        let _ = write_json(&store(id), &st, true).await;
    }
    out
}

async fn find(id: &str, mod_id: &str) -> Result<Value> {
    list(id).await.into_iter().find(|i| vget(i, "modId") == mod_id).ok_or_else(|| anyhow!(tr!("Ce problème est déjà réglé.")))
}

async fn patch(id: &str, mod_id: &str, f: impl FnOnce(&mut Value)) -> Result<()> {
    let lock = key_lock(&format!("incompatibles:{id}"));
    let _g = lock.lock().await;
    let mut st = load(id).await;
    if let Some(i) = st["issues"].as_array_mut().and_then(|l| l.iter_mut().find(|i| vget(i, "modId") == mod_id)) {
        f(i);
    }
    write_json(&store(id), &st, true).await?;
    drop(_g);
    changed(id);
    Ok(())
}

pub async fn ignore(id: &str, mod_id: &str) -> Result<()> {
    patch(id, mod_id, |i| {
        i["ignored"] = json!(true);
        i["pending"] = Value::Null;
    })
    .await
}

pub async fn cancel_pending(id: &str, mod_id: &str) -> Result<()> {
    patch(id, mod_id, |i| i["pending"] = Value::Null).await
}

/// Versions écartées par une réparation, tant que le mod qui en a besoin est installé et activé.
pub async fn holds(id: &str) -> Vec<Value> {
    let dir = content_dir(id, "mods");
    let mut out = vec![];
    for h in load(id).await["holds"].as_array().cloned().unwrap_or_default() {
        let f = vget(&h, "file");
        if !f.is_empty() && !f.contains(['/', '\\']) && exists(&dir.join(f)).await {
            out.push(h);
        }
    }
    out
}

// ------------------------------------------------------------------ solutions

/// Ordre d'essai des versions de l'autre mod : d'abord celles sorties avant le mod (la plus proche en premier), puis
/// les suivantes (la plus proche en premier).
pub fn by_date(versions: &[Value], installed: &str, reference: i64) -> Vec<Value> {
    let at = |v: &Value| parse_date_ms(vget(v, "published"));
    let (mut before, mut after): (Vec<Value>, Vec<Value>) = versions.iter().filter(|v| vget(v, "id") != installed).cloned().partition(|v| at(v) <= reference);
    before.sort_by_key(|v| std::cmp::Reverse(at(v)));
    after.sort_by_key(at);
    before.extend(after);
    before
}

fn primary(v: &Value) -> Option<Value> {
    let files = v["files"].as_array()?;
    files.iter().find(|f| truthy(&f["primary"])).or(files.first()).cloned()
}

/// Cette version contient-elle la classe, et la fonction attendue ? `None` : impossible à dire (fonction inconnue,
/// serveur injoignable). Seul le morceau utile du fichier est lu.
async fn check_version(v: &Value, class: &str, member: Option<&Member>) -> Option<bool> {
    let f = primary(v)?;
    let data = match read_entry(vget(&f, "url"), f["size"].as_u64()?, &format!("{}.class", class.replace('.', "/"))).await {
        Ok(Some(d)) => d,
        Ok(None) => return Some(false),
        Err(e) => {
            eprintln!("[réparation] vérification impossible : {e:#}");
            return None;
        }
    };
    declares(&data, member?)
}

fn option(kind: &str, item: &Value, v: &Value, installed_at: i64, verified: bool) -> Value {
    json!({
        "kind": kind,
        "fileName": item["fileName"],
        "title": if truthy(&item["project"]["title"]) { &item["project"]["title"] } else { &item["name"] },
        "current": item["version"],
        "versionId": v["id"],
        "versionNumber": v["versionNumber"],
        "published": v["published"],
        "older": parse_date_ms(vget(v, "published")) < installed_at,
        "verified": verified,
    })
}

/// Versions qui peuvent régler le problème, la meilleure en premier (recherche sur Modrinth).
pub async fn options(id: &str, mod_id: &str) -> Result<Value> {
    let issue = find(id, mod_id).await?;
    let (loader, gv) = (cfg_str(id, "loader"), cfg_str(id, "gameVersion"));
    let loaders = compatible_loaders(&loader, "mod", Some(&gv));
    let items = list_content(id, "mods", true).await?;
    let item = |file: &str| items.iter().find(|i| vget(i, "fileName") == file).cloned();
    let culprit = item(vget(&issue, "file")).ok_or_else(|| anyhow!(tr!("Ce problème est déjà réglé.")))?;
    let owner = if vget(&issue["owner"], "kind") == "mod" { item(vget(&issue["owner"], "file")) } else { None };
    if !truthy(&culprit["project"]) {
        // fichier inconnu de Modrinth (CurseForge, mod privé) : sa date de sortie n'est pas connue
        return Ok(json!({ "options": [], "known": false }));
    }
    let gvs = [gv];
    let mine = get_version(vget(&culprit["project"], "versionId")).await?;
    let mine_at = parse_date_ms(vget(&mine, "published"));
    let mut out = vec![];

    // 1. une version plus récente du mod en cause
    let versions = get_versions(vget(&culprit["project"], "id"), &loaders, &gvs).await?;
    let newer: Vec<Value> = versions.into_iter().filter(|v| parse_date_ms(vget(v, "published")) > mine_at).collect();
    let newer = pick_best(&newer);

    // 2. une version de l'autre mod qui contient ce que le mod en cause attend
    let mut owner_at = 0;
    if let Some(o) = owner.filter(|o| truthy(&o["project"])) {
        let current = vstr(&o["project"]["versionId"]);
        owner_at = parse_date_ms(vget(&get_version(&current).await?, "published"));
        let member: Option<Member> = issue["member"]["name"].as_str().map(|n| Member { name: n.into(), desc: issue["member"]["desc"].as_str().map(String::from) });
        let list = by_date(&get_versions(vget(&o["project"], "id"), &loaders, &gvs).await?, &current, mine_at);
        let mut likely = None;
        for v in list.iter().take(MAX_CHECKS) {
            match check_version(v, vget(&issue, "class"), member.as_ref()).await {
                Some(true) => {
                    likely = Some((v, true));
                    break;
                }
                Some(false) => continue,
                None => {
                    if likely.is_none() {
                        likely = Some((v, false));
                    }
                    if member.is_none() {
                        break;
                    }
                }
            }
        }
        if let Some((v, verified)) = likely {
            out.push(option("owner", &o, v, owner_at, verified));
        }
    }
    if let Some(v) = newer {
        let o = option("self", &culprit, &v, mine_at, false);
        // sortie après la version de l'autre mod : sans doute écrite pour elle
        if parse_date_ms(vget(&v, "published")) >= owner_at {
            out.insert(0, o);
        } else {
            out.push(o);
        }
    }
    Ok(json!({ "options": out, "known": true }))
}

// ------------------------------------------------------------------ réparation

/// Vérifie la demande de l'interface : rien d'autre qu'un des deux mods du problème ne peut être changé.
fn clean_action(issue: &Value, action: &Value) -> Result<Value> {
    match vget(action, "type") {
        "disable" => Ok(json!({ "type": "disable" })),
        "replace" => {
            let f = vget(action, "fileName");
            let version = vget(action, "versionId");
            if (f != vget(issue, "file") && f != vget(&issue["owner"], "file")) || f.is_empty() || version.is_empty() || !version.chars().all(|c| c.is_ascii_alphanumeric()) {
                return Err(anyhow!(tr!("Fichier refusé")));
            }
            Ok(json!({ "type": "replace", "fileName": f, "versionId": version, "title": action["title"], "versionNumber": action["versionNumber"] }))
        }
        _ => Err(anyhow!(tr!("Fichier refusé"))),
    }
}

async fn run(id: &str, issue: &Value, action: &Value) -> Result<String> {
    let name = vget(issue, "name");
    if vget(action, "type") == "disable" {
        toggle_content(id, "mods", vget(issue, "file"), false).await.map_err(|e| match e.downcast::<std::io::Error>() {
            Ok(io) => super::history::in_use(io, name),
            Err(e) => e,
        })?;
        return Ok(tr!("« {0} » est désactivé.", name));
    }
    let file = vget(action, "fileName");
    let before = list_content(id, "mods", true).await?.into_iter().find(|i| vget(i, "fileName") == file).ok_or_else(|| anyhow!(tr!("Ce problème est déjà réglé.")))?;
    replace_content(id, "mods", vec![json!({ "fileName": file, "versionId": action["versionId"] })], "repair").await?;
    if file == vget(&issue["owner"], "file") && truthy(&before["project"]) {
        // « Tout mettre à jour » ne doit pas remettre la version qui pose problème
        let lock = key_lock(&format!("incompatibles:{id}"));
        let _g = lock.lock().await;
        let mut st = load(id).await;
        let mut holds = st["holds"].as_array().cloned().unwrap_or_default();
        holds.retain(|h| h["projectId"] != before["project"]["id"]);
        holds.push(json!({ "projectId": before["project"]["id"], "versionId": before["project"]["versionId"], "file": issue["file"], "by": name }));
        st["holds"] = json!(holds);
        write_json(&store(id), &st, true).await?;
    }
    Ok(tr!("« {0} » est maintenant en version {1}.", vget(action, "title"), vget(action, "versionNumber")))
}

/// Applique la solution choisie, tout de suite ou à la fermeture du jeu.
pub async fn apply(id: &str, mod_id: &str, action: &Value) -> Result<Value> {
    let issue = find(id, mod_id).await?;
    let action = clean_action(&issue, action)?;
    if is_running(id) {
        patch(id, mod_id, |i| {
            i["pending"] = action;
            i["ignored"] = Value::Null;
        })
        .await?;
        return Ok(json!({ "pending": true }));
    }
    let lock = key_lock(&format!("reparation:{id}"));
    let _g = lock.lock().await;
    let message = run(id, &issue, &action).await?;
    changed(id);
    Ok(json!({ "pending": false, "message": message }))
}

/// Réparations choisies pendant la partie : à la fermeture du jeu, ou au lancement suivant si le launcher était fermé.
pub async fn apply_pending(id: &str) {
    let lock = key_lock(&format!("reparation:{id}"));
    let _g = lock.lock().await;
    for issue in list(id).await.into_iter().filter(|i| truthy(&i["pending"])) {
        // retirée d'abord : une réparation qui échoue ne doit pas recommencer à chaque lancement
        if patch(id, vget(&issue, "modId"), |i| i["pending"] = Value::Null).await.is_err() {
            continue;
        }
        let name = cfg_str(id, "name");
        match run(id, &issue, &issue["pending"]).await {
            Ok(m) => bus::send("toast", json!({ "type": "success", "title": tr!("Mod réparé dans {0}", name), "message": m })),
            Err(e) => bus::send(
                "toast",
                json!({ "type": "error", "title": tr!("Réparation impossible dans {0}", name), "message": e.to_string(), "action": { "label": tr!("Voir"), "instanceId": id } }),
            ),
        }
        changed(id);
    }
}

/// Nom de fichier sans dossier ni « .disabled ».
pub fn file_of(path: &str) -> String {
    base_name(&Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::downloader::{download_all, DlItem, DlOptions};

    fn v(id: &str, date: &str) -> Value {
        json!({ "id": id, "published": format!("{date}T12:00:00Z"), "type": "release" })
    }

    #[test]
    fn choisit_par_la_date() {
        // dates réelles de Flashback pour Minecraft 26.3, et de Flashback Extras 1.3.3
        let list = [v("0.50.0", "2026-11-28"), v("0.43.6", "2026-09-21"), v("0.43.5", "2026-09-20"), v("0.43.4", "2026-09-19")];
        let at = |d: &str| parse_date_ms(&format!("{d}T12:00:00Z"));
        let ids = |l: Vec<Value>| l.iter().map(|x| vstr(&x["id"])).collect::<Vec<_>>();
        assert_eq!(ids(by_date(&list, "0.50.0", at("2026-11-16"))), ["0.43.6", "0.43.5", "0.43.4"]);
        // l'inverse : l'autre mod est trop ancien
        assert_eq!(ids(by_date(&list, "0.43.4", at("2026-12-10"))), ["0.50.0", "0.43.6", "0.43.5"]);
        assert_eq!(ids(by_date(&list, "0.43.4", at("2026-09-19"))), ["0.43.5", "0.43.6", "0.50.0"]);
    }

    #[test]
    fn refuse_un_autre_fichier() {
        let issue = json!({ "modId": "a", "file": "a.jar", "owner": { "kind": "mod", "file": "b.jar" } });
        let r = |f: &str, ver: &str| clean_action(&issue, &json!({ "type": "replace", "fileName": f, "versionId": ver })).is_ok();
        assert!(r("a.jar", "cV1pa0YV") && r("b.jar", "cV1pa0YV"));
        assert!(!r("c.jar", "cV1pa0YV") && !r("", "cV1pa0YV") && !r("a.jar", "../x") && !r("a.jar", ""));
        assert!(clean_action(&issue, &json!({ "type": "disable" })).is_ok());
        assert!(clean_action(&issue, &json!({ "type": "autre" })).is_err());
    }

    /// Essai réel, avec les vrais fichiers de Modrinth et sans lancer le jeu :
    /// cargo test --lib essai_flashback -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn essai_flashback() {
        let root = std::env::temp_dir().join(format!("lithavo-essai-repair-{}", std::process::id()));
        crate::util::set_root(root.clone());
        let mods = root.join("instances/essai/.minecraft/mods");
        std::fs::create_dir_all(&mods).unwrap();
        std::fs::write(root.join("instances/essai/instance.json"), r#"{"name":"Essai","gameVersion":"26.3","loader":"fabric"}"#).unwrap();
        crate::instances::load_instances().await.unwrap();
        for id in ["Wket1kdX", "U1mfuj15"] {
            let f = primary(&get_version(id).await.unwrap()).unwrap();
            download_all(vec![DlItem::new(vstr(&f["url"]), mods.join(vget(&f, "fileName")), f["sha1"].as_str().map(String::from), f["size"].as_u64())], &DlOptions::default()).await.unwrap();
        }
        let names = || {
            let mut l: Vec<String> = std::fs::read_dir(&mods).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
            l.sort();
            l
        };
        let start = names();
        println!("installés : {start:?}");
        let line = "Mixin apply for mod flashbackextras failed flashbackextras.mixins.json:EditorStateMixin from mod flashbackextras -> com.moulberry.flashback.state.EditorState: org.spongepowered.asm.mixin.transformer.throwables.InvalidMixinException @Shadow method currentScene()Lcom/moulberry/flashback/state/EditorScene; in flashbackextras.mixins.json:EditorStateMixin from mod flashbackextras was not located in the target class com.moulberry.flashback.state.EditorState.";
        let (mod_id, class) = crate::core::modwatch::parse_failure(line).unwrap();
        let (issue, _) = crate::core::modwatch::describe(&root.join("instances/essai/.minecraft"), &mod_id, &class, line);
        assert!(record("essai", issue).await);
        let found = list("essai").await;
        println!("problème : {}", serde_json::to_string_pretty(&found).unwrap());
        assert_eq!(found.len(), 1);

        let o = options("essai", &mod_id).await.unwrap();
        println!("solutions : {}", serde_json::to_string_pretty(&o).unwrap());
        let best = &o["options"][0];
        assert_eq!((vget(best, "kind"), vget(best, "versionNumber"), &best["verified"], &best["older"]), ("owner", "0.43.6", &json!(true), &json!(true)));

        let r = apply("essai", &mod_id, &json!({ "type": "replace", "fileName": best["fileName"], "versionId": best["versionId"], "title": best["title"], "versionNumber": best["versionNumber"] })).await.unwrap();
        println!("réparation : {r} → {:?}", names());
        assert_eq!(names().len(), 2);
        assert!(names().iter().any(|n| n.contains("0.43.6")) && !names().iter().any(|n| n.contains("0.50.0")));
        assert!(list("essai").await.is_empty());

        // la version écartée n'est pas reproposée tant que Flashback Extras est là
        let up = super::super::local::check_updates("essai", "mods").await.unwrap();
        let fb = up.iter().find(|i| vget(i, "fileName").contains("0.43.6")).unwrap();
        println!("mise à jour retenue : {}", fb["held"]);
        assert!(fb["update"].is_null() && fb["held"]["versionNumber"] == "0.50.0");

        // retour en arrière
        let h = super::super::history::list("essai", "mods").await;
        println!("historique : {}", serde_json::to_string_pretty(&h).unwrap());
        assert_eq!(h.len(), 1);
        let u = super::super::history::undo("essai", "mods", vget(&h[0], "key"), &[]).await.unwrap();
        println!("annulation : {u} → {:?}", names());
        assert_eq!(names(), start);
        assert!(super::super::history::list("essai", "mods").await.is_empty());

        // désactivation
        assert!(record("essai", crate::core::modwatch::describe(&root.join("instances/essai/.minecraft"), &mod_id, &class, line).0).await);
        apply("essai", &mod_id, &json!({ "type": "disable" })).await.unwrap();
        println!("désactivé : {:?}", names());
        assert!(names().iter().any(|n| n.ends_with(".disabled")) && list("essai").await.is_empty());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
