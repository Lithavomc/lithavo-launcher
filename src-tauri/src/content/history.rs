//! Anciennes versions des mods, packs de ressources et shaders : quand Lithavo remplace un fichier (mise à jour,
//! autre version choisie dans le catalogue, réparation), l'ancien est rangé dans l'instance au lieu d'être supprimé.
//! Le joueur peut alors remettre les anciennes versions si le jeu ne marche plus.
//!
//! Rangement : `<instance>/anciennes-versions/historique.json` et un dossier par mise à jour. Seules les dernières
//! mises à jour de chaque type sont gardées, pour ne pas remplir le disque.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

use super::local::{base_name, content_dir};
use crate::core::game::is_running;
use crate::instances::{get_config, instance_dir};
use crate::tasks::{run_task, TaskOpts, Update};
use crate::tr;
use crate::util::{ensure_dir, exists, key_lock, now_ms, read_json_or, vget, vstr, write_json};

/// Mises à jour gardées pour chaque type de contenu.
const KEEP: usize = 3;

fn store_dir(id: &str) -> PathBuf {
    instance_dir(id).join("anciennes-versions")
}

fn journal(id: &str) -> PathBuf {
    store_dir(id).join("historique.json")
}

async fn load(id: &str) -> Vec<Value> {
    read_json_or::<Value>(&journal(id), json!([])).await.as_array().cloned().unwrap_or_default()
}

async fn save(id: &str, batches: Vec<Value>) -> Result<()> {
    write_json(&journal(id), &json!(batches), true).await
}

/// Message clair quand Windows refuse de toucher à un mod ouvert par le jeu.
pub fn in_use(e: std::io::Error, name: &str) -> anyhow::Error {
    // 5 : accès refusé, 32 : fichier utilisé par un autre programme
    if matches!(e.raw_os_error(), Some(5) | Some(32)) {
        anyhow!(tr!("« {0} » est utilisé par un autre programme. Fermez Minecraft, puis recommencez.", name))
    } else {
        e.into()
    }
}

/// Fichier remplacé par une autre version.
pub struct Replacement {
    pub name: String,
    pub old_file: String,
    pub old_version: String,
    pub new_file: String,
    pub new_version: String,
}

/// Une mise à jour (un ou plusieurs fichiers remplacés ensemble).
#[derive(Clone)]
pub struct Batch {
    id: String,
    kind: String,
    key: String,
    reason: &'static str,
    at: u64,
}

impl Batch {
    /// `reason` : « update » (mise à jour), « install » (version choisie dans le catalogue), « repair » (réparation).
    pub fn new(id: &str, kind: &str, reason: &'static str) -> Batch {
        Batch { id: id.into(), kind: kind.into(), key: uuid::Uuid::new_v4().simple().to_string()[..12].to_string(), reason, at: now_ms() }
    }

    fn dir(&self) -> PathBuf {
        store_dir(&self.id).join(&self.key)
    }

    /// Range l'ancien fichier. `keep_in_place` : le laisse aussi à sa place (la nouvelle version a le même nom de
    /// fichier et va l'écraser).
    pub async fn set_aside(&self, r: Replacement, keep_in_place: bool) -> Result<()> {
        let from = content_dir(&self.id, &self.kind).join(&r.old_file);
        let base = base_name(&r.old_file);
        let to = self.dir().join(&base);
        ensure_dir(&self.dir()).await?;
        if keep_in_place {
            tokio::fs::copy(&from, &to).await.map_err(|e| in_use(e, &r.name))?;
        } else {
            tokio::fs::rename(&from, &to).await.map_err(|e| in_use(e, &r.name))?;
        }
        let lock = key_lock(&format!("history:{}", self.id));
        let _g = lock.lock().await;
        let mut all = load(&self.id).await;
        let item = json!({ "name": r.name, "old": base, "oldVersion": r.old_version, "new": base_name(&r.new_file), "newVersion": r.new_version });
        match all.iter_mut().find(|b| vget(b, "key") == self.key) {
            Some(b) => {
                if let Some(items) = b["items"].as_array_mut() {
                    items.push(item);
                }
            }
            None => all.push(json!({ "key": self.key, "kind": self.kind, "reason": self.reason, "at": self.at, "items": [item] })),
        }
        // les plus anciennes mises à jour de ce type sont oubliées
        let mine: Vec<String> = all.iter().filter(|b| vget(b, "kind") == self.kind).map(|b| vstr(&b["key"])).collect();
        for key in mine.iter().take(mine.len().saturating_sub(KEEP)) {
            all.retain(|b| vget(b, "key") != key);
            if is_key(key) {
                let _ = tokio::fs::remove_dir_all(store_dir(&self.id).join(key)).await;
            }
        }
        save(&self.id, all).await
    }
}

/// Identifiant écrit par Lithavo (jamais un chemin, même si le journal a été modifié à la main).
fn is_key(key: &str) -> bool {
    key.len() == 12 && key.chars().all(|c| c.is_ascii_hexdigit())
}

fn plain_name(name: &str) -> bool {
    !name.is_empty() && !name.contains(['/', '\\', ':']) && name != "." && name != ".."
}

/// Fichier installé par la mise à jour, s'il est toujours là (activé ou désactivé).
async fn current_file(dir: &Path, base: &str) -> Option<PathBuf> {
    for f in [base.to_string(), format!("{base}.disabled")] {
        let p = dir.join(f);
        if exists(&p).await {
            return Some(p);
        }
    }
    None
}

async fn restorable(id: &str, batch: &Value, item: &Value) -> bool {
    let (key, old, new) = (vget(batch, "key"), vget(item, "old"), vget(item, "new"));
    is_key(key)
        && plain_name(old)
        && plain_name(new)
        && exists(&store_dir(id).join(key).join(old)).await
        && current_file(&content_dir(id, vget(batch, "kind")), new).await.is_some()
}

/// Mises à jour qu'on peut encore annuler, de la plus récente à la plus ancienne.
pub async fn list(id: &str, kind: &str) -> Vec<Value> {
    let mut out = vec![];
    for mut b in load(id).await.into_iter().rev() {
        if vget(&b, "kind") != kind {
            continue;
        }
        let mut items = vec![];
        for it in b["items"].as_array().cloned().unwrap_or_default() {
            if restorable(id, &b, &it).await {
                items.push(it);
            }
        }
        if !items.is_empty() {
            b["items"] = json!(items);
            out.push(b);
        }
    }
    out
}

async fn restore_one(id: &str, batch: &Value, item: &Value) -> Result<()> {
    let dir = content_dir(id, vget(batch, "kind"));
    let kept = store_dir(id).join(vget(batch, "key"));
    let (old, new, name) = (vget(item, "old"), vget(item, "new"), vget(item, "name"));
    let cur = current_file(&dir, new).await.ok_or_else(|| anyhow!(tr!("« {0} » a été modifié depuis la mise à jour.", name)))?;
    let disabled = cur.file_name().map(|n| n.to_string_lossy().to_lowercase().ends_with(".disabled")).unwrap_or(false);
    let target = dir.join(if disabled { format!("{old}.disabled") } else { old.to_string() });
    // la nouvelle version sort d'abord du dossier : jamais deux versions du même mod en même temps
    let out = kept.join(format!("{new}.remplace"));
    tokio::fs::rename(&cur, &out).await.map_err(|e| in_use(e, name))?;
    if let Err(e) = tokio::fs::rename(kept.join(old), &target).await {
        let _ = tokio::fs::rename(&out, &cur).await;
        return Err(in_use(e, name));
    }
    // elle est toujours sur Modrinth : inutile de remplir la Corbeille
    let _ = tokio::fs::remove_file(&out).await;
    Ok(())
}

/// Remet les anciennes versions (`files` : noms des anciens fichiers choisis ; vide : tous).
pub async fn undo(id: &str, kind: &str, key: &str, files: &[String]) -> Result<Value> {
    if is_running(id) {
        return Err(anyhow!(tr!("Fermez le jeu avant de changer les versions des mods.")));
    }
    let batch = list(id, kind).await.into_iter().find(|b| vget(b, "key") == key).ok_or_else(|| anyhow!(tr!("Cette mise à jour ne peut plus être annulée.")))?;
    let items: Vec<Value> = batch["items"].as_array().cloned().unwrap_or_default().into_iter().filter(|i| files.is_empty() || files.iter().any(|f| f == vget(i, "old"))).collect();
    let name = get_config(id)?.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let (id, key) = (id.to_string(), key.to_string());
    run_task(&tr!("Retour aux versions précédentes ({0})", name), TaskOpts { instance_id: Some(id.clone()), ..Default::default() }, move |task| async move {
        let total = items.len().max(1);
        let mut done: Vec<String> = vec![];
        let mut failed: Vec<Value> = vec![];
        for (i, it) in items.iter().enumerate() {
            task.update(Update { progress: Some(i as f64 / total as f64), detail: Some(vstr(&it["name"])), ..Default::default() });
            match restore_one(&id, &batch, it).await {
                Ok(()) => done.push(vstr(&it["old"])),
                Err(e) => failed.push(json!({ "name": it["name"], "error": e.to_string() })),
            }
        }
        let lock = key_lock(&format!("history:{id}"));
        let _g = lock.lock().await;
        let mut all = load(&id).await;
        for b in all.iter_mut().filter(|b| vget(b, "key") == key) {
            if let Some(list) = b["items"].as_array_mut() {
                list.retain(|i| !done.iter().any(|d| d == vget(i, "old")));
            }
        }
        if all.iter().any(|b| vget(b, "key") == key && b["items"].as_array().map(|a| a.is_empty()).unwrap_or(true)) {
            all.retain(|b| vget(b, "key") != key);
            let _ = tokio::fs::remove_dir_all(store_dir(&id).join(&key)).await;
        }
        save(&id, all).await?;
        Ok(json!({ "restored": done.len(), "failed": failed }))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noms_du_journal() {
        assert!(is_key("0123456789ab"));
        assert!(!is_key("../../../autre") && !is_key("0123456789zz") && !is_key(""));
        assert!(plain_name("sodium-1.0.jar"));
        assert!(!plain_name("..") && !plain_name("a/b.jar") && !plain_name("C:\\x.jar") && !plain_name(""));
    }
}
