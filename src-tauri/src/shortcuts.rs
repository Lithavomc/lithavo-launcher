//! Raccourcis Windows : raccourci de bureau par instance (« --launch=<id> ») et liste de raccourcis de la barre des
//! tâches (clic droit sur l'icône) avec les instances jouées récemment.
use anyhow::{anyhow, Result};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use crate::instances::{get_config, instance_dir, list_instances};
use crate::tr;
use crate::util::*;
use crate::win::{self, ShellLink, APP_ID};

/// Exécutable à lancer.
pub fn launcher_target() -> PathBuf {
    std::env::current_exe().unwrap_or_default()
}

fn desktop() -> PathBuf {
    // essais automatisés : dossier « Bureau » de remplacement (jamais le vrai bureau de l'utilisateur)
    if let Ok(d) = std::env::var("LITHAVO_DESKTOP") {
        if !d.is_empty() {
            return PathBuf::from(d);
        }
    }
    dirs::desktop_dir().unwrap_or_default()
}

/// Icône .ico livrée avec l'application.
pub fn app_icon() -> PathBuf {
    resources().join("icon.ico")
}

pub fn launch_arg(id: &str) -> String {
    format!("--launch={id}")
}

/// Instance demandée par un raccourci (ligne de commande).
pub fn launch_request(argv: &[String]) -> Option<String> {
    let re = regex::Regex::new(r"^--launch=([A-Za-z0-9._-]{1,120})$").unwrap();
    argv.iter().find_map(|a| re.captures(a).map(|m| m[1].to_string()))
}

/// Répare les raccourcis Windows qui portent l'identité de Lithavo mais mènent ailleurs (ancienne installation
/// disparue, dossier temporaire) : ce sont eux qui donnaient une mauvaise icône. Les autres ne sont pas touchés.
pub async fn repair_shortcuts() -> Vec<String> {
    if cfg!(debug_assertions) {
        return vec![];
    }
    tokio::task::spawn_blocking(|| {
        let roaming = dirs::config_dir().unwrap_or_default();
        let dirs = [
            roaming.join("Microsoft").join("Windows").join("Start Menu").join("Programs"),
            roaming.join("Microsoft").join("Internet Explorer").join("Quick Launch").join("User Pinned").join("TaskBar"),
            desktop(),
        ];
        repair_in(&dirs, &launcher_target())
    })
    .await
    .unwrap_or_default()
}

fn repair_in(dirs: &[PathBuf], target: &Path) -> Vec<String> {
    {
        let target = target.to_path_buf();
        let same = |a: &str, b: &Path| normalize(Path::new(a)).to_string_lossy().to_lowercase() == normalize(b).to_string_lossy().to_lowercase();
        let mut done = vec![];
        for dir in dirs {
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if !name.to_lowercase().ends_with(".lnk") {
                    continue;
                }
                let file = e.path();
                let Ok(link) = win::read_shortcut(&file) else { continue };
                if link.app_id != APP_ID {
                    continue;
                }
                if link.args.contains("--launch=") {
                    // raccourci d'instance : corrigé seulement si son programme a disparu (ancienne installation,
                    // version Electron remplacée) ; l'instance et son icône sont gardées
                    if Path::new(&link.target).exists() {
                        continue;
                    }
                    let args: Vec<String> = link.args.split_whitespace().map(String::from).collect();
                    let Some(id) = launch_request(&args) else { continue };
                    let t = target.to_string_lossy().to_string();
                    let icon = if !link.icon.is_empty() && !same(&link.icon, Path::new(&link.target)) && Path::new(&link.icon).exists() { link.icon.clone() } else { t.clone() };
                    let fixed = ShellLink { target: t, args: launch_arg(&id), cwd: target.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(), icon, icon_index: 0, ..link.clone() };
                    if win::write_shortcut(&file, &fixed).is_ok() {
                        done.push(format!("réparé : {name}"));
                    }
                    continue;
                }
                let base = Path::new(&link.target).file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
                let foreign = base == "electron.exe";
                if !foreign && same(&link.target, &target) && !link.icon.is_empty() {
                    continue;
                }
                if foreign && name.eq_ignore_ascii_case("electron.lnk") {
                    // raccourci déposé par Electron lui-même pour une version de développement
                    if win::trash(&file).is_ok() || std::fs::remove_file(&file).is_ok() {
                        done.push(format!("retiré : {name}"));
                    }
                    continue;
                }
                let temp = link.target.to_lowercase().contains("\\temp\\");
                if !foreign && Path::new(&link.target).exists() && !temp {
                    // autre installation de Lithavo toujours présente : seule son icône est précisée
                    if link.icon.is_empty() && win::write_shortcut(&file, &ShellLink { icon: link.target.clone(), icon_index: 0, ..link.clone() }).is_ok() {
                        done.push(format!("icône : {name}"));
                    }
                    continue;
                }
                let t = target.to_string_lossy().to_string();
                let fixed = ShellLink { target: t.clone(), args: String::new(), cwd: target.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(), icon: t, icon_index: 0, ..link.clone() };
                if win::write_shortcut(&file, &fixed).is_ok() {
                    done.push(format!("réparé : {name}"));
                }
            }
        }
        done
    }
}

/// Fichier .ico (images PNG intégrées, 16 à 256 px).
fn pngs_to_ico(images: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let mut head = vec![0u8; 6 + images.len() * 16];
    head[2..4].copy_from_slice(&1u16.to_le_bytes());
    head[4..6].copy_from_slice(&(images.len() as u16).to_le_bytes());
    let mut offset = head.len() as u32;
    for (i, (size, png)) in images.iter().enumerate() {
        let e = 6 + i * 16;
        let s = if *size >= 256 { 0 } else { *size as u8 };
        head[e] = s;
        head[e + 1] = s;
        head[e + 4..e + 6].copy_from_slice(&1u16.to_le_bytes());
        head[e + 6..e + 8].copy_from_slice(&32u16.to_le_bytes());
        head[e + 8..e + 12].copy_from_slice(&(png.len() as u32).to_le_bytes());
        head[e + 12..e + 16].copy_from_slice(&offset.to_le_bytes());
        offset += png.len() as u32;
    }
    for (_, png) in images {
        head.extend_from_slice(png);
    }
    head
}

async fn icon_source(id: &str) -> Option<image::DynamicImage> {
    let cfg = get_config(id).ok()?;
    let icon = cfg.get("icon").and_then(|v| v.as_str()).unwrap_or("");
    let bytes = if icon == "file" {
        tokio::fs::read(instance_dir(id).join("icon.png")).await.ok()?
    } else if icon.starts_with("https://") {
        crate::net::get_bytes(icon, &crate::net::Opts::default().timeout(8000)).await.ok()?
    } else {
        return None;
    };
    image::load_from_memory(&bytes).ok()
}

/// Icône .ico de l'instance (régénérée si l'icône a changé). None : icône du launcher.
pub async fn instance_ico(id: &str) -> Option<PathBuf> {
    let cfg = get_config(id).ok()?;
    let icon = cfg.get("icon").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if icon.is_empty() {
        return None;
    }
    let ico = instance_dir(id).join("shortcut.ico");
    let stamp = instance_dir(id).join("shortcut.ico.src");
    let key = if icon == "file" {
        let m = tokio::fs::metadata(instance_dir(id).join("icon.png")).await.ok().map(|m| mtime_ms(&m)).unwrap_or(0.0);
        format!("file:{m}")
    } else {
        icon.clone()
    };
    if exists(&ico).await && tokio::fs::read_to_string(&stamp).await.unwrap_or_default() == key {
        return Some(ico);
    }
    let img = icon_source(id).await?;
    let data = tokio::task::spawn_blocking(move || {
        let (w, h) = (img.width(), img.height());
        // recadrage carré centré
        let side = w.min(h);
        let square = img.crop_imm((w - side) / 2, (h - side) / 2, side, side);
        // icônes en pixel art (petites) : agrandissement sans lissage pour rester net
        let pixel_art = side <= 64;
        let mut images = vec![];
        for size in [16u32, 32, 48, 256] {
            let filter = if pixel_art && size > side { image::imageops::FilterType::Nearest } else { image::imageops::FilterType::Lanczos3 };
            let r = square.resize_exact(size, size, filter);
            let mut png = Vec::new();
            r.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
            images.push((size, png));
        }
        Some(pngs_to_ico(&images))
    })
    .await
    .ok()
    .flatten()?;
    tokio::fs::write(&ico, data).await.ok()?;
    tokio::fs::write(&stamp, key).await.ok()?;
    Some(ico)
}

fn safe_name(s: &str) -> String {
    let cleaned: String = s.chars().filter(|c| !"<>:\"/\\|?*".contains(*c) && (*c as u32) >= 0x20).collect();
    let t: String = cleaned.trim_end_matches(['.', ' ']).trim().chars().take(80).collect();
    if t.is_empty() {
        "Minecraft".into()
    } else {
        t
    }
}

pub async fn create_desktop_shortcut(id: &str) -> Result<String> {
    let cfg = get_config(id)?;
    let g = |k: &str| cfg.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let target = launcher_target();
    let file = desktop().join(format!("{} (Lithavo).lnk", safe_name(&g("name"))));
    let ico = instance_ico(id).await;
    let t = target.to_string_lossy().to_string();
    let link = ShellLink {
        target: t.clone(),
        args: launch_arg(id),
        cwd: target.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
        description: tr!("Lancer {0} (Minecraft {1}) avec Lithavo Launcher", g("name"), g("gameVersion")),
        icon: ico.map(|p| p.to_string_lossy().to_string()).unwrap_or(t),
        icon_index: 0,
        app_id: APP_ID.into(),
        title: String::new(),
    };
    let f = file.clone();
    tokio::task::spawn_blocking(move || win::write_shortcut(&f, &link)).await?.map_err(|_| anyhow!(tr!("Windows a refusé la création du raccourci.")))?;
    Ok(file.to_string_lossy().to_string())
}

// ------------------------------------------------------------------ liste de raccourcis (barre des tâches)

static TIMER: AtomicU64 = AtomicU64::new(0);
static LAST_RESULT: Mutex<String> = Mutex::new(String::new());

pub async fn update_jump_list() -> Result<String> {
    let target = launcher_target();
    let mut list: Vec<Value> = list_instances().await.into_iter().filter(|i| i["lastPlayed"].as_f64().unwrap_or(0.0) > 0.0).collect();
    list.sort_by(|a, b| b["lastPlayed"].as_f64().unwrap_or(0.0).partial_cmp(&a["lastPlayed"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    list.truncate(6);
    let t = target.to_string_lossy().to_string();
    let mut items = vec![];
    for i in &list {
        let id = vstr(&i["id"]);
        let ico = instance_ico(&id).await;
        items.push(ShellLink {
            target: t.clone(),
            args: launch_arg(&id),
            cwd: String::new(),
            description: tr!("Minecraft {0} · lancer avec Lithavo", vstr(&i["gameVersion"])),
            icon: ico.map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|| t.clone()),
            icon_index: 0,
            app_id: String::new(),
            title: vstr(&i["name"]).chars().take(60).collect(),
        });
    }
    let category = tr!("Jouer à");
    let r = tokio::task::spawn_blocking(move || win::set_jump_list(&category, &items)).await??;
    *LAST_RESULT.lock().unwrap() = r.clone();
    Ok(r)
}

pub fn schedule_jump_list(delay: u64) {
    let n = TIMER.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        sleep_ms(delay).await;
        if TIMER.load(Ordering::SeqCst) == n {
            if let Err(e) = update_jump_list().await {
                eprintln!("[jumplist] {e:#}");
                *LAST_RESULT.lock().unwrap() = "error".into();
            }
        }
    });
}

pub fn jump_list_status() -> String {
    LAST_RESULT.lock().unwrap().clone()
}

pub fn init() {
    tauri::async_runtime::spawn(async {
        sleep_ms(6000).await;
        let r = repair_shortcuts().await;
        if !r.is_empty() {
            println!("[raccourcis] {}", r.join(" ; "));
        }
    });
    schedule_jump_list(4000);
    bus::on("instance", |_| schedule_jump_list(1500));
    bus::on("instance-removed", |_| schedule_jump_list(1500));
    bus::on("game-state", |_| schedule_jump_list(1500));
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// Raccourci d'instance de la version Electron dont le programme a disparu : redirigé vers le nouveau,
    /// instance et icône gardées. Un raccourci d'un autre programme n'est pas touché. Dossier temporaire uniquement.
    #[test]
    fn raccourcis_de_la_version_electron() {
        let dir = std::env::temp_dir().join(format!("lithavo-lnk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let icon = dir.join("instance.ico");
        std::fs::write(&icon, b"ico").unwrap();
        let old = dir.join("ancien").join("Lithavo Launcher.exe");
        let new_exe = std::env::current_exe().unwrap();
        let base = ShellLink { target: old.to_string_lossy().into(), args: "--launch=survie-1".into(), cwd: String::new(), description: "Lancer Survie".into(), icon: icon.to_string_lossy().into(), icon_index: 0, app_id: APP_ID.into(), title: String::new() };
        win::write_shortcut(&dir.join("Survie (Lithavo).lnk"), &base).unwrap();
        // raccourci d'un autre programme (autre identité) : jamais modifié
        win::write_shortcut(&dir.join("Autre.lnk"), &ShellLink { app_id: "autre.programme".into(), ..base.clone() }).unwrap();
        // raccourci d'instance dont le programme existe : gardé tel quel
        win::write_shortcut(&dir.join("Valide.lnk"), &ShellLink { target: new_exe.to_string_lossy().into(), args: "--launch=autre".into(), ..base.clone() }).unwrap();

        let done = repair_in(&[dir.clone()], &new_exe);
        assert_eq!(done, vec!["réparé : Survie (Lithavo).lnk".to_string()]);
        let fixed = win::read_shortcut(&dir.join("Survie (Lithavo).lnk")).unwrap();
        assert_eq!(normalize(Path::new(&fixed.target)), normalize(&new_exe));
        assert_eq!(fixed.args, "--launch=survie-1");
        assert_eq!(normalize(Path::new(&fixed.icon)), normalize(&icon));
        assert_eq!(fixed.app_id, APP_ID);
        let other = win::read_shortcut(&dir.join("Autre.lnk")).unwrap();
        assert_eq!(normalize(Path::new(&other.target)), normalize(&old));
        // deuxième passage : plus rien à faire
        assert!(repair_in(&[dir.clone()], &new_exe).is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
