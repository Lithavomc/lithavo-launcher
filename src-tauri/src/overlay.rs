//! Menu Lithavo : fenêtre du launcher affichée par-dessus le jeu (ouverte par le bouton en jeu ou le raccourci
//! clavier, via l'agent). Elle couvre la fenêtre du jeu, sans bordure et transparente.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, PhysicalPosition, PhysicalSize};

use crate::core::game::{game_info, get_logs, is_running};
use crate::instances::{file_url, game_dir_of, get_instance, instance_dir};
use crate::menu::agent::{agent_stats, send_to_agent};
use crate::tr;
use crate::util::*;

const LABEL_PREFIX: &str = "overlay-";
static CURRENT: Mutex<Option<(String, String)>> = Mutex::new(None);

pub fn init() {}

pub fn overlay_window() -> Option<tauri::WebviewWindow> {
    let label = CURRENT.lock().unwrap().as_ref().map(|(l, _)| l.clone())?;
    app()?.get_webview_window(&label)
}

pub fn overlay_visible() -> bool {
    overlay_window().map(|w| w.is_visible().unwrap_or(false)).unwrap_or(false)
}

/// Zone à couvrir (pixels physiques de l'écran) : la fenêtre du jeu, ou une zone confortable centrée dessus.
fn target_bounds(instance_id: &str) -> (i32, i32, u32, u32) {
    let app = app().unwrap();
    let st = agent_stats(instance_id);
    let win = st.as_ref().map(|s| s["win"].clone()).filter(|w| w.is_object());
    let mut rect: Option<(f64, f64, f64, f64)> = None;
    if let Some(w) = &win {
        let (x, y, ww, hh) = (w["x"].as_f64().unwrap_or(0.0), w["y"].as_f64().unwrap_or(0.0), w["w"].as_f64().unwrap_or(0.0), w["h"].as_f64().unwrap_or(0.0));
        if !truthy(&w["iconified"]) && ww > 200.0 && hh > 150.0 {
            rect = Some((x, y, ww, hh));
        }
    }
    // écran concerné : celui de la fenêtre du jeu, sinon celui du pointeur
    let (cx, cy) = match rect {
        Some((x, y, w, h)) => (x + w / 2.0, y + h / 2.0),
        None => app.cursor_position().map(|p| (p.x, p.y)).unwrap_or((0.0, 0.0)),
    };
    let monitor = app.monitor_from_point(cx, cy).ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
    let scale = monitor.as_ref().map(|m| m.scale_factor()).unwrap_or(1.0);
    let area = monitor.as_ref().map(|m| {
        let a = m.work_area();
        (a.position.x, a.position.y, a.size.width, a.size.height)
    });
    // GLFW (LWJGL 3) donne des pixels physiques si le jeu gère la mise à l'échelle, sinon des pixels logiques
    if let (Some((x, y, w, h)), Some(wv)) = (rect, &win) {
        if !truthy(&wv["dpiAware"]) {
            rect = Some((x * scale, y * scale, w * scale, h * scale));
        }
    }
    let Some((ax, ay, aw, ah)) = area else {
        return rect.map(|(x, y, w, h)| (x as i32, y as i32, w as u32, h as u32)).unwrap_or((0, 0, 1280, 800));
    };
    let Some((x, y, w, h)) = rect else { return (ax, ay, aw, ah) };
    // Fenêtre de jeu trop petite pour le menu : zone confortable centrée sur elle
    let (min_w, min_h) = (900.0 * scale, 600.0 * scale);
    if w < min_w || h < min_h {
        let width = w.max(min_w).min(aw as f64);
        let height = h.max(min_h).min(ah as f64);
        let nx = (x + w / 2.0 - width / 2.0).round().max(ax as f64).min(ax as f64 + aw as f64 - width);
        let ny = (y + h / 2.0 - height / 2.0).round().max(ay as f64).min(ay as f64 + ah as f64 - height);
        return (nx as i32, ny as i32, width as u32, height as u32);
    }
    (x as i32, y as i32, w as u32, h as u32)
}

pub fn open_overlay(instance_id: &str) -> bool {
    let Some(app) = app() else { return false };
    if !is_running(instance_id) {
        return false;
    }
    if let Some(w) = overlay_window() {
        let same = CURRENT.lock().unwrap().as_ref().map(|(_, i)| i == instance_id).unwrap_or(false);
        if same {
            let _ = w.show();
            let _ = w.set_focus();
            return true;
        }
        let _ = w.close();
    }
    let (x, y, width, height) = target_bounds(instance_id);
    let label = format!("{LABEL_PREFIX}{}", now_ms());
    let hash = format!("overlay={}", crate::net::encode_uri_component(instance_id));
    let built = crate::bridge::window_builder(app, &label, Some(&hash))
        .title(tr!("Menu Lithavo"))
        .decorations(false)
        .transparent(true)
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .shadow(false)
        .visible(false)
        .on_page_load(|w, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                let _ = w.show();
                let _ = w.set_focus();
            }
        })
        .build();
    let w = match built {
        Ok(w) => w,
        Err(e) => {
            eprintln!("[menu] {e}");
            return false;
        }
    };
    let _ = w.set_position(PhysicalPosition::new(x, y));
    let _ = w.set_size(PhysicalSize::new(width, height));
    *CURRENT.lock().unwrap() = Some((label.clone(), instance_id.to_string()));
    let id = instance_id.to_string();
    w.on_window_event(move |e| {
        if matches!(e, tauri::WindowEvent::Destroyed) {
            println!("[menu] fermé");
            let mut cur = CURRENT.lock().unwrap();
            if cur.as_ref().map(|(l, _)| *l == label).unwrap_or(false) {
                *cur = None;
            }
            drop(cur);
            // Rend la main au jeu
            send_to_agent(&id, json!({ "type": "focus" }));
        }
    });
    true
}

pub fn close_overlay(instance_id: Option<&str>) {
    let cur = CURRENT.lock().unwrap().clone();
    if let Some((_, id)) = cur {
        if instance_id.map(|i| i == id).unwrap_or(true) {
            if let Some(w) = overlay_window() {
                let _ = w.close();
            }
        }
    }
}

// ------------------------------------------------------------------ données du Menu Lithavo

/// Mémoire de travail du processus Java (Mo).
fn process_memory(pid: u32) -> Option<u64> {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
    let mut sys = System::new().ok()?;
    let p = Pid::from_u32(pid);
    sys.refresh_processes_specifics(ProcessesToUpdate::Some(&[p]), true, ProcessRefreshKind::nothing().with_memory());
    sys.process(p).map(|x| x.memory() / (1024 * 1024))
}

pub async fn overlay_context(instance_id: &str) -> Result<Value> {
    let instance = get_instance(instance_id).await?;
    let g = game_info(instance_id);
    let mem = match g.and_then(|(pid, _)| pid) {
        Some(pid) => tokio::task::spawn_blocking(move || process_memory(pid)).await.ok().flatten(),
        None => None,
    };
    Ok(json!({
        "instance": instance,
        "running": g.is_some(),
        "startedAt": g.map(|(_, t)| t),
        "memoryMb": mem,
        "stats": agent_stats(instance_id),
        "hotkey": crate::settings::get_str("overlayHotkey"),
    }))
}

fn shot_ok(name: &str) -> bool {
    let l = name.to_lowercase();
    l.ends_with(".png") || l.ends_with(".jpg") || l.ends_with(".jpeg")
}

pub async fn list_screenshots(instance_id: &str) -> Value {
    let dir = game_dir_of(instance_id).join("screenshots");
    let mut out = vec![];
    if let Ok(mut rd) = tokio::fs::read_dir(&dir).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            let name = e.file_name().to_string_lossy().to_string();
            if !shot_ok(&name) {
                continue;
            }
            let Ok(m) = e.metadata().await else { continue };
            let p = e.path();
            let mt = mtime_ms(&m);
            out.push(json!({ "name": name, "path": p, "url": file_url(&p, Some(mt)), "size": m.len(), "modified": mt }));
        }
    }
    out.sort_by(|a, b| b["modified"].as_f64().unwrap_or(0.0).partial_cmp(&a["modified"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    json!(out)
}

fn screenshot_path(instance_id: &str, name: &str) -> Result<PathBuf> {
    if !shot_ok(name) {
        return Err(anyhow!(tr!("Fichier refusé")));
    }
    safe_join(&game_dir_of(instance_id).join("screenshots"), name)
}

pub async fn copy_screenshot(instance_id: &str, name: &str) -> Result<bool> {
    let p = screenshot_path(instance_id, name)?;
    let data = tokio::fs::read(&p).await?;
    tokio::task::spawn_blocking(move || crate::win::copy_image_to_clipboard(&data)).await??;
    Ok(true)
}

pub async fn trash_screenshot(instance_id: &str, name: &str) -> Result<bool> {
    crate::app_hooks::trash(&screenshot_path(instance_id, name)?).await?;
    Ok(true)
}

pub fn show_screenshot(instance_id: &str, name: &str) -> Result<bool> {
    let _ = tauri_plugin_opener::reveal_item_in_dir(screenshot_path(instance_id, name)?);
    Ok(true)
}

/// Messages du chat, lus dans les journaux de la partie en cours.
pub fn chat_lines(instance_id: &str) -> Value {
    let re = regex::Regex::new(r"(?i)§[0-9a-fk-or]").unwrap();
    let mut out: Vec<Value> = get_logs(instance_id)
        .iter()
        .filter_map(|l| l.text.find("[CHAT] ").map(|i| json!({ "t": l.t, "text": re.replace_all(&l.text[i + 7..], "").to_string() })))
        .collect();
    let n = out.len();
    if n > 500 {
        out.drain(..n - 500);
    }
    json!(out)
}

fn notes_file(id: &str) -> PathBuf {
    instance_dir(id).join("lithavo-notes.txt")
}

pub async fn read_notes(instance_id: &str) -> String {
    tokio::fs::read_to_string(notes_file(instance_id)).await.unwrap_or_default()
}

pub async fn write_notes(instance_id: &str, text: &str) -> Result<bool> {
    if text.len() > 200_000 {
        return Err(anyhow!(tr!("Notes trop longues")));
    }
    tokio::fs::write(notes_file(instance_id), text).await?;
    Ok(true)
}
