//! Compteur d'images par seconde affiché dans un coin de la fenêtre du jeu : petite fenêtre transparente, toujours au
//! premier plan, qui ne prend jamais le focus et laisse passer les clics. Les mesures viennent de l'agent (FPS
//! calculés par le jeu lui-même, chaque seconde).
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use tauri::{Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize};

use crate::core::game::is_running;
use crate::settings;
use crate::tr;
use crate::util::*;

const W: f64 = 118.0;
const H: f64 = 34.0;
const MARGIN: f64 = 10.0;

/// instance → (étiquette de la fenêtre, page chargée)
static HUDS: LazyLock<Mutex<HashMap<String, (String, bool)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static PENDING: LazyLock<Mutex<HashMap<String, Value>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn init() {
    bus::on("agent", |e| {
        if e["type"] == "stats" {
            update(&vstr(&e["instanceId"]), &e["stats"]);
        }
    });
    bus::on("settings", |s| {
        if s["fpsOverlay"] == "off" {
            let ids: Vec<String> = HUDS.lock().unwrap().keys().cloned().collect();
            for id in ids {
                close_hud(Some(&id));
            }
        }
    });
}

fn window_of(id: &str) -> Option<tauri::WebviewWindow> {
    let label = HUDS.lock().unwrap().get(id).map(|(l, _)| l.clone())?;
    app()?.get_webview_window(&label)
}

fn create(instance_id: &str) -> Option<tauri::WebviewWindow> {
    let app = app()?;
    let label = format!("hud-{}", now_ms());
    let hash = format!("hud={}", crate::net::encode_uri_component(instance_id));
    let id = instance_id.to_string();
    let w = crate::bridge::window_builder(app, &label, Some(&hash))
        .title(tr!("Compteur FPS Lithavo"))
        .inner_size(W, H)
        .decorations(false)
        .transparent(true)
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .focusable(false)
        .focused(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .shadow(false)
        .visible(false)
        .on_page_load(move |_, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                if let Some(e) = HUDS.lock().unwrap().get_mut(&id) {
                    e.1 = true;
                }
                if let Some(p) = PENDING.lock().unwrap().remove(&id) {
                    deliver(&id, p);
                }
            }
        })
        .build()
        .ok()?;
    let _ = w.set_ignore_cursor_events(true);
    HUDS.lock().unwrap().insert(instance_id.to_string(), (label, false));
    Some(w)
}

fn deliver(id: &str, payload: Value) {
    let Some(w) = window_of(id) else { return };
    let _ = w.emit_to(EventTarget::AnyLabel { label: w.label().to_string() }, "event", ("hud", payload));
    if !w.is_visible().unwrap_or(true) {
        let _ = w.show();
    }
}

fn update(instance_id: &str, st: &Value) {
    let corner = settings::get_str("fpsOverlay");
    if corner == "off" || corner.is_empty() || !is_running(instance_id) {
        return close_hud(Some(instance_id));
    }
    let win = &st["win"];
    let (x, y, ww, hh) = (win["x"].as_f64().unwrap_or(0.0), win["y"].as_f64().unwrap_or(0.0), win["w"].as_f64().unwrap_or(0.0), win["h"].as_f64().unwrap_or(0.0));
    let fps = st["fps"].as_f64().unwrap_or(-1.0);
    let visible = win.is_object() && truthy(&win["focused"]) && !truthy(&win["iconified"]) && ww > 100.0 && hh > 80.0 && !crate::overlay::overlay_visible() && fps >= 0.0;
    let existing = window_of(instance_id);
    if !visible {
        if let Some(w) = existing {
            if w.is_visible().unwrap_or(false) {
                let _ = w.hide();
            }
        }
        return;
    }
    let Some(w) = existing.or_else(|| create(instance_id)) else { return };
    // position : pixels physiques de l'écran de la fenêtre du jeu
    let scale = app().and_then(|a| a.monitor_from_point(x + ww / 2.0, y + hh / 2.0).ok().flatten()).map(|m| m.scale_factor()).unwrap_or(1.0);
    let k = if truthy(&win["dpiAware"]) { 1.0 } else { scale };
    let (rx, ry, rw, rh) = (x * k, y * k, ww * k, hh * k);
    let (bw, bh, m) = (W * scale, H * scale, MARGIN * scale);
    let right = corner.ends_with("right");
    let bottom = corner.starts_with("bottom");
    let px = if right { rx + rw - bw - m } else { rx + m }.round() as i32;
    let py = if bottom { ry + rh - bh - m } else { ry + m }.round() as i32;
    if w.outer_position().map(|p| p.x != px || p.y != py).unwrap_or(true) {
        let _ = w.set_position(PhysicalPosition::new(px, py));
        let _ = w.set_size(PhysicalSize::new(bw.round() as u32, bh.round() as u32));
    }
    let hist: Vec<Value> = st["fpsHistory"].as_array().map(|a| a.iter().rev().take(10).rev().cloned().collect()).unwrap_or_default();
    let payload = json!({ "fps": fps, "history": hist });
    let loaded = HUDS.lock().unwrap().get(instance_id).map(|(_, l)| *l).unwrap_or(false);
    if loaded {
        deliver(instance_id, payload);
    } else {
        PENDING.lock().unwrap().insert(instance_id.to_string(), payload);
    }
}

pub fn close_hud(instance_id: Option<&str>) {
    let ids: Vec<String> = match instance_id {
        Some(i) => vec![i.to_string()],
        None => HUDS.lock().unwrap().keys().cloned().collect(),
    };
    for id in ids {
        let w = window_of(&id);
        HUDS.lock().unwrap().remove(&id);
        PENDING.lock().unwrap().remove(&id);
        if let Some(w) = w {
            let _ = w.destroy();
        }
    }
}

/// Masque immédiatement les compteurs (ouverture du Menu Lithavo).
pub fn hide_huds() {
    let ids: Vec<String> = HUDS.lock().unwrap().keys().cloned().collect();
    for id in ids {
        if let Some(w) = window_of(&id) {
            let _ = w.hide();
        }
    }
}
