//! Mondes (sauvegardes) d'une instance : liste, sauvegarde en .zip, restauration.
use anyhow::Result;
use flate2::read::GzDecoder;
use serde_json::{json, Value};
use std::io::Read;
use std::path::PathBuf;

use crate::content::zip::{zip_directory, ZipDirOptions, ZipRead};
use crate::instances::{file_url, game_dir_of, get_config};
use crate::tasks::{run_task, TaskOpts};
use crate::tr;
use crate::util::*;

/// Lecteur NBT minimal : extrait LevelName et GameType de level.dat.
fn read_level_dat(buf: &[u8]) -> (Option<String>, Option<i32>) {
    let mut data = vec![];
    if GzDecoder::new(buf).read_to_end(&mut data).is_err() {
        data = buf.to_vec();
    }
    struct R<'a> {
        d: &'a [u8],
        p: usize,
        name: Option<String>,
        game_type: Option<i32>,
    }
    impl R<'_> {
        fn take(&mut self, n: usize) -> Option<&[u8]> {
            let s = self.d.get(self.p..self.p + n)?;
            self.p += n;
            Some(s)
        }
        fn u8(&mut self) -> Option<u8> {
            self.take(1).map(|b| b[0])
        }
        fn i32(&mut self) -> Option<i32> {
            self.take(4).map(|b| i32::from_be_bytes([b[0], b[1], b[2], b[3]]))
        }
        fn str(&mut self) -> Option<String> {
            let len = self.take(2).map(|b| u16::from_be_bytes([b[0], b[1]]))? as usize;
            self.take(len).map(|b| String::from_utf8_lossy(b).to_string())
        }
        fn skip(&mut self, t: u8, depth: u32, name: &str) -> Option<()> {
            match t {
                1 => self.p += 1,
                2 => self.p += 2,
                3 => {
                    let v = self.i32()?;
                    if name == "GameType" && depth == 2 {
                        self.game_type = Some(v);
                    }
                }
                4 | 6 => self.p += 8,
                5 => self.p += 4,
                7 => {
                    let n = self.i32()?.max(0) as usize;
                    self.p += n;
                }
                8 => {
                    let s = self.str()?;
                    if name == "LevelName" && depth == 2 {
                        self.name = Some(s);
                    }
                }
                9 => {
                    let t = self.u8()?;
                    let n = self.i32()?;
                    for _ in 0..n.max(0) {
                        self.skip(t, depth + 1, "")?;
                    }
                }
                10 => loop {
                    let t = self.u8()?;
                    if t == 0 {
                        break;
                    }
                    let nm = self.str()?;
                    self.skip(t, depth + 1, &nm)?;
                },
                11 => {
                    let n = self.i32()?.max(0) as usize;
                    self.p += 4 * n;
                }
                12 => {
                    let n = self.i32()?.max(0) as usize;
                    self.p += 8 * n;
                }
                _ => return None,
            }
            (self.p <= self.d.len()).then_some(())
        }
    }
    let mut r = R { d: &data, p: 0, name: None, game_type: None };
    // lecture partielle acceptée
    let _ = (|| -> Option<()> {
        let t = r.u8()?;
        r.str()?;
        r.skip(t, 0, "")
    })();
    (r.name, r.game_type)
}

fn modes() -> [String; 4] {
    [tr!("Survie"), tr!("Créatif"), tr!("Aventure"), tr!("Spectateur")]
}

pub async fn list_worlds(id: &str) -> Result<Value> {
    let saves = game_dir_of(id).join("saves");
    ensure_dir(&saves).await?;
    let mut out = vec![];
    let mut rd = tokio::fs::read_dir(&saves).await?;
    while let Some(e) = rd.next_entry().await? {
        if !e.file_type().await.map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let dir = e.path();
        let dat = dir.join("level.dat");
        let Ok(st) = tokio::fs::metadata(&dat).await else { continue };
        let (name, game_type) = tokio::fs::read(&dat).await.map(|b| read_level_dat(&b)).unwrap_or((None, None));
        let folder = e.file_name().to_string_lossy().to_string();
        let icon = dir.join("icon.png");
        let icon_url = tokio::fs::metadata(&icon).await.ok().map(|m| file_url(&icon, Some(mtime_ms(&m))));
        out.push(json!({
            "folder": folder,
            "name": name.filter(|n| !n.is_empty()).unwrap_or_else(|| folder.clone()),
            "modified": mtime_ms(&st),
            "gameMode": game_type.and_then(|g| modes().get(g as usize).cloned()),
            "iconUrl": icon_url,
        }));
    }
    out.sort_by(|a, b| b["modified"].as_f64().partial_cmp(&a["modified"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
    Ok(json!(out))
}

pub async fn world_size(id: &str, folder: &str) -> Result<u64> {
    Ok(dir_size(&safe_join(&game_dir_of(id).join("saves"), folder)?).await)
}

pub fn backups_dir(id: &str) -> PathBuf {
    p::backups().join(id)
}

/// Horodatage des archives : « 2026-12-18-14-05-09 » (heure universelle, comme toISOString).
pub fn stamp() -> String {
    chrono::Utc::now().format("%Y-%m-%d-%H-%M-%S").to_string()
}

pub async fn backup_world(id: &str, folder: &str) -> Result<String> {
    let cfg = get_config(id)?;
    let src = safe_join(&game_dir_of(id).join("saves"), folder)?;
    let target = backups_dir(id).join(format!("{folder}_{}.zip", stamp()));
    let name = cfg.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let folder = folder.to_string();
    run_task(&tr!("Sauvegarde du monde {0} ({1})", folder, name), TaskOpts { instance_id: Some(id.to_string()), ..Default::default() }, move |task| async move {
        let t2 = task.clone();
        zip_directory(
            src,
            target.clone(),
            ZipDirOptions {
                root: Some(folder),
                filter: Some(Box::new(|f: &str| !f.ends_with("session.lock"))),
                cancel: Some(task.token().clone()),
                on_progress: Some(Box::new(move |d, t| t2.update(crate::tasks::Update { progress: Some(d as f64 / t.max(1) as f64), ..Default::default() }))),
            },
        )
        .await?;
        Ok(target.to_string_lossy().to_string())
    })
    .await
}

pub async fn list_backups(id: &str) -> Value {
    let dir = backups_dir(id);
    let mut out = vec![];
    if let Ok(mut rd) = tokio::fs::read_dir(&dir).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            let f = e.file_name().to_string_lossy().to_string();
            if !f.ends_with(".zip") {
                continue;
            }
            if let Ok(st) = e.metadata().await {
                out.push(json!({ "file": f, "size": st.len(), "created": mtime_ms(&st), "auto": f.ends_with("_auto.zip") }));
            }
        }
    }
    out.sort_by(|a, b| b["created"].as_f64().partial_cmp(&a["created"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
    json!(out)
}

pub async fn restore_backup(id: &str, file: &str) -> Result<String> {
    let zip_path = safe_join(&backups_dir(id), file)?;
    let saves = game_dir_of(id).join("saves");
    run_task(&tr!("Restauration de {0}", file), TaskOpts { instance_id: Some(id.to_string()), ..Default::default() }, move |task| async move {
        let token = task.token().clone();
        tokio::task::spawn_blocking(move || -> Result<String> {
            let mut z = ZipRead::open(&zip_path)?;
            let first = z.entry_info(0).map(|e| e.0).unwrap_or_default();
            let root = first.split('/').next().filter(|s| !s.is_empty()).map(String::from).unwrap_or_else(|| tr!("monde"));
            let mut name = root.clone();
            let mut n = 2;
            while saves.join(&name).exists() {
                name = tr!("{0} (restauré {1})", root, n);
                n += 1;
            }
            let dest = saves.join(&name);
            for i in 0..z.len() {
                if token.is_cancelled() {
                    return Err(cancelled());
                }
                let Some((entry, is_dir, _)) = z.entry_info(i) else { continue };
                if is_dir {
                    continue;
                }
                let rel = entry.split('/').skip(1).collect::<Vec<_>>().join("/");
                if rel.is_empty() {
                    continue;
                }
                let target = safe_join(&dest, &rel)?;
                z.extract_to(&entry, &target)?;
            }
            Ok(name)
        })
        .await?
    })
    .await
}

pub async fn delete_world(id: &str, folder: &str) -> Result<()> {
    crate::app_hooks::trash(&safe_join(&game_dir_of(id).join("saves"), folder)?).await
}
