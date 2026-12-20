//! Sauvegardes automatiques des mondes.
//! - après chaque partie : les mondes modifiés pendant la session (le jeu est fermé, fichiers cohérents) ;
//! - avant le premier lancement : les mondes jamais sauvegardés (instance importée par exemple) ;
//! - avant une mise à jour de modpack : les mondes modifiés depuis leur dernière sauvegarde.
//! Les archives « <monde>_<date>_auto.zip » rejoignent les sauvegardes manuelles ; seules les N plus récentes de chaque
//! monde sont gardées (les sauvegardes manuelles ne sont jamais supprimées).
use anyhow::Result;
use futures_util::future::{BoxFuture, FutureExt, Shared};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use crate::content::worlds::{backups_dir, stamp};
use crate::content::zip::{zip_directory, ZipDirOptions};
use crate::instances::{game_dir_of, get_config};
use crate::tasks::{run_task, TaskOpts, Update};
use crate::tr;
use crate::util::*;

static AUTO_RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^(.*)_(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})_auto\.zip$").unwrap());
/// Au-delà, l'archive deviendrait très lourde à écrire et à relire : sauvegarde manuelle conseillée.
const MAX_WORLD_BYTES: u64 = 3_758_096_384;

type BackupFut = Shared<BoxFuture<'static, Value>>;
static RUNNING: LazyLock<Mutex<HashMap<String, BackupFut>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn is_auto_backup(file: &str) -> bool {
    AUTO_RE.is_match(file)
}

/// Sauvegarde automatique en cours pour cette instance (le lancement l'attend).
pub fn pending_auto_backup(id: &str) -> Option<BackupFut> {
    RUNNING.lock().unwrap().get(id).cloned()
}

async fn auto_backups_of(id: &str) -> HashMap<String, Vec<(String, f64)>> {
    let mut by_world: HashMap<String, Vec<(String, f64)>> = HashMap::new();
    let Ok(mut rd) = tokio::fs::read_dir(backups_dir(id)).await else { return by_world };
    while let Ok(Some(e)) = rd.next_entry().await {
        let f = e.file_name().to_string_lossy().to_string();
        let Some(m) = AUTO_RE.captures(&f) else { continue };
        let Ok(st) = e.metadata().await else { continue };
        by_world.entry(m[1].to_string()).or_default().push((f.clone(), mtime_ms(&st)));
    }
    for list in by_world.values_mut() {
        list.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    }
    by_world
}

/// Date de dernière modification d'un monde : level.dat est réécrit à chaque sauvegarde du jeu.
async fn world_stamp(dir: &std::path::Path) -> f64 {
    tokio::fs::metadata(dir.join("level.dat")).await.map(|m| mtime_ms(&m)).unwrap_or(0.0)
}

pub fn auto_backup_enabled(id: &str) -> bool {
    match get_config(id).ok().and_then(|c| c.get("autoBackup").and_then(|v| v.as_bool())) {
        Some(b) => b,
        None => crate::settings::get_bool("autoBackup"),
    }
}

/// Résultat : { saved: [fichiers], skipped: [{ world, reason }] }.
pub async fn auto_backup_worlds(id: &str, reason: &str) -> Result<Value> {
    let fut = {
        let mut m = RUNNING.lock().unwrap();
        match m.get(id) {
            Some(f) => f.clone(),
            None => {
                let (id2, reason) = (id.to_string(), reason.to_string());
                let f = async move {
                    let r = run(&id2, &reason).await.unwrap_or_else(|e| json!({ "saved": [], "skipped": [], "error": err_msg(&e) }));
                    RUNNING.lock().unwrap().remove(&id2);
                    r
                }
                .boxed()
                .shared();
                m.insert(id.to_string(), f.clone());
                f
            }
        }
    };
    let r = fut.await;
    match r["error"].as_str() {
        Some(e) => Err(anyhow::anyhow!(e.to_string())),
        None => Ok(r),
    }
}

async fn run(id: &str, reason: &str) -> Result<Value> {
    let mut saved: Vec<String> = vec![];
    let mut skipped: Vec<Value> = vec![];
    if !auto_backup_enabled(id) {
        return Ok(json!({ "saved": saved, "skipped": skipped }));
    }
    let cfg = get_config(id)?;
    let saves = game_dir_of(id).join("saves");
    let mut worlds: Vec<String> = vec![];
    let Ok(mut rd) = tokio::fs::read_dir(&saves).await else { return Ok(json!({ "saved": saved, "skipped": skipped })) };
    while let Ok(Some(e)) = rd.next_entry().await {
        if e.file_type().await.map(|t| t.is_dir()).unwrap_or(false) && exists(&e.path().join("level.dat")).await {
            worlds.push(e.file_name().to_string_lossy().to_string());
        }
    }
    worlds.sort();
    let existing = auto_backups_of(id).await;
    // Mondes à sauvegarder selon le moment
    let mut todo = vec![];
    for w in worlds {
        let last = existing.get(&w).and_then(|l| l.first());
        let needed = match last {
            None => true,
            Some(_) if reason == "first-launch" => false,
            Some(l) => world_stamp(&saves.join(&w)).await > l.1,
        };
        if needed {
            todo.push(w);
        }
    }
    if todo.is_empty() {
        return Ok(json!({ "saved": saved, "skipped": skipped }));
    }
    let keep = crate::settings::get()["autoBackupKeep"].as_u64().filter(|k| *k > 0).unwrap_or(5).max(1) as usize;
    let label = match reason {
        "before-update" => tr!("avant la mise à jour"),
        "first-launch" => tr!("avant le premier lancement"),
        _ => tr!("après la partie"),
    };
    let name = cfg.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let id2 = id.to_string();
    let (saved, skipped) = run_task(&tr!("Sauvegarde automatique des mondes {0} ({1})", label, name), TaskOpts { instance_id: Some(id.to_string()), cancellable: Some(false) }, move |task| async move {
        let total = todo.len();
        for (i, w) in todo.iter().enumerate() {
            let src = saves.join(w);
            let size = dir_size(&src).await;
            if size > MAX_WORLD_BYTES {
                skipped.push(json!({ "world": w, "reason": tr!("monde trop volumineux ({0}) : utilisez une sauvegarde manuelle de vos fichiers", format_bytes(size)) }));
                continue;
            }
            task.update(Update { detail: Some(format!("{w} ({}/{total}) · {}", i + 1, format_bytes(size))), progress: Some(i as f64 / total as f64), ..Default::default() });
            let file = format!("{w}_{}_auto.zip", stamp());
            let target = backups_dir(&id2).join(&file);
            let r = zip_directory(src, target, ZipDirOptions { root: Some(w.clone()), filter: Some(Box::new(|f: &str| f != "session.lock" && !f.ends_with("/session.lock"))), ..Default::default() }).await;
            if let Err(e) = r {
                skipped.push(json!({ "world": w, "reason": err_msg(&e) }));
                continue;
            }
            saved.push(file.clone());
            // Rotation : seules les sauvegardes automatiques de ce monde sont concernées
            let mut list = vec![file];
            list.extend(existing.get(w).map(|l| l.iter().map(|x| x.0.clone()).collect::<Vec<_>>()).unwrap_or_default());
            for old in list.iter().skip(keep) {
                let _ = tokio::fs::remove_file(backups_dir(&id2).join(old)).await;
            }
        }
        let n = saved.len();
        let s = if n > 1 { "s" } else { "" };
        let ign = if skipped.is_empty() { String::new() } else { tr!(" · {0} ignoré(s)", skipped.len()) };
        task.detail(tr!("{0} monde{1} sauvegardé{2}{3}", n, s, s, ign));
        Ok((saved, skipped))
    })
    .await?;
    Ok(json!({ "saved": saved, "skipped": skipped }))
}
