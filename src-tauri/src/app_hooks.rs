//! Liens entre le moteur et l'application (src/main/index.ts dans la version Electron) : corbeille, début et fin de
//! partie (fenêtre réduite puis réaffichée, rappel de pause, statut Discord), arguments de démarrage (raccourcis
//! d'instance, liens lithavomc://, fichiers .mrpack) et abonnements aux événements.
use anyhow::Result;
use serde_json::{json, Value};
use std::path::Path;

use crate::instances::{get_config, launch_instance, LaunchOpts};
use crate::settings;
use crate::tr;
use crate::util::*;

/// Mise à la corbeille de Windows (récupérable) ; suppression définitive seulement si la corbeille refuse.
pub async fn trash(p: &Path) -> Result<()> {
    if !exists(p).await {
        return Ok(());
    }
    let path = p.to_path_buf();
    let ok = tokio::task::spawn_blocking(move || crate::win::trash(&path)).await.map(|r| r.is_ok()).unwrap_or(false);
    if ok && !exists(p).await {
        return Ok(());
    }
    let meta = tokio::fs::metadata(p).await?;
    if meta.is_dir() {
        tokio::fs::remove_dir_all(p).await?;
    } else {
        tokio::fs::remove_file(p).await?;
    }
    Ok(())
}

pub fn on_game_start(id: &str, server: Option<&str>) {
    crate::notify::start_break_reminder(id);
    crate::discord::game_started(id, server);
    if crate::bridge::hidden_test() {
        return;
    }
    match settings::get_str("launcherBehavior").as_str() {
        "minimize" => crate::bridge::minimize_main(),
        "hide" => crate::bridge::hide_main(),
        _ => {}
    }
}

pub fn on_game_stop(id: &str, crashed: bool, diagnosis: &[String], _crash_report: Option<&Path>) {
    crate::overlay::close_overlay(Some(id));
    crate::hud::close_hud(Some(id));
    crate::notify::stop_break_reminder(id);
    crate::discord::game_stopped(id);
    // Le launcher réapparaît quand le jeu se ferme (et passe au premier plan en cas de plantage).
    if !crate::bridge::hidden_test() && (crashed || settings::get_str("launcherBehavior") != "keep") {
        crate::bridge::reveal_main(crashed);
    }
    if crashed {
        let name = get_config(id).ok().and_then(|c| c.get("name").and_then(|v| v.as_str()).map(String::from)).unwrap_or_else(|| id.to_string());
        let first = diagnosis.first().cloned();
        bus::send(
            "toast",
            json!({ "type": "error", "title": tr!("{0} a planté", name), "message": first.clone().unwrap_or_else(|| tr!("Consultez l'onglet Journaux de l'instance.")) }),
        );
        crate::notify::notify(&tr!("{0} a planté", name), &first.unwrap_or_else(|| tr!("Ouvrez le launcher pour voir le diagnostic.")));
    }
}

// ---------------------------------------------------------------- arguments de démarrage

/// Traite les arguments reçus (démarrage ou deuxième lancement) une fois l'interface prête.
pub fn flush_args() {
    if !crate::bridge::ui_ready() {
        return;
    }
    let args = crate::bridge::take_pending_args();
    let mut join = false;
    let mut files = vec![];
    for a in &args {
        if crate::partner_join::read_join_link(a) {
            join = true;
        } else {
            let l = a.to_lowercase();
            if (l.ends_with(".mrpack") || l.ends_with(".zip")) && Path::new(a).is_file() {
                files.push(a.clone());
            }
        }
    }
    if let Some(id) = crate::shortcuts::launch_request(&args) {
        tauri::async_runtime::spawn(launch_from_shortcut(id));
    }
    // l'interface demande le serveur (partners.takePendingJoin)
    if join {
        bus::send("partners.open", Value::Null);
    }
    for f in files {
        let name = Path::new(&f).file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        bus::send("toast", json!({ "type": "info", "title": tr!("Import en cours"), "message": name }));
        tauri::async_runtime::spawn(async move {
            match crate::content::modpack::import_archive(Path::new(&f)).await {
                Ok(i) => bus::send("toast", json!({ "type": "success", "title": tr!("Instance importée"), "message": i["name"] })),
                Err(e) => bus::send("toast", json!({ "type": "error", "title": tr!("Import impossible"), "message": err_msg(&e) })),
            }
        });
    }
}

/// Raccourci d'instance (bureau ou barre des tâches) : lance directement le jeu.
async fn launch_from_shortcut(id: String) {
    let name = match get_config(&id) {
        Ok(c) => c.get("name").and_then(|v| v.as_str()).unwrap_or(&id).to_string(),
        Err(_) => {
            bus::send(
                "toast",
                json!({ "type": "error", "title": tr!("Raccourci invalide"), "message": tr!("Cette instance n’existe plus. Supprimez le raccourci ou recréez-le depuis l’instance.") }),
            );
            return;
        }
    };
    if crate::core::game::is_running(&id) {
        bus::send("toast", json!({ "type": "info", "title": tr!("{0} est déjà lancé", name) }));
        return;
    }
    match launch_instance(&id, LaunchOpts::default()).await {
        Ok(r) => {
            if let Some(b) = r.get("blocked").filter(|b| !b.is_null()) {
                crate::bridge::show_main();
                bus::send("mod-check", json!({ "report": b, "launch": {} }));
            }
        }
        Err(e) => {
            crate::bridge::show_main();
            bus::send("toast", json!({ "type": "error", "title": tr!("Lancement de {0} impossible", name), "message": err_msg(&e) }));
        }
    }
}

// ---------------------------------------------------------------- abonnements

/// Abonnements du moteur, une fois les réglages et les instances chargés.
pub fn init() {
    bus::on("task", crate::notify::on_task_event);
    crate::presence::init();
    crate::friends::init();
    crate::shortcuts::init();
    crate::overlay::init();
    crate::updater::schedule_update_checks();

    bus::on("agent-open", |e| {
        let id = vstr(&e["instanceId"]);
        println!("[menu] ouverture demandée par le jeu ({})", if e["source"] == "hotkey" { "raccourci" } else { "bouton" });
        crate::hud::hide_huds();
        crate::overlay::open_overlay(&id);
    });
    // rôle Lithavo : relu au démarrage et au changement de compte ; un changement met à jour la tenue publiée
    tauri::async_runtime::spawn(async {
        crate::roles::my_role(false).await;
    });
    bus::on("accounts", |_| {
        tauri::async_runtime::spawn(async {
            crate::roles::my_role(false).await;
        });
    });
    bus::on("role", |_| {
        tauri::async_runtime::spawn(crate::badge::badge_look_changed());
        // canal bêta ouvert ou fermé selon le rôle
        crate::updater::on_update_settings_changed();
    });
    bus::on("game-server", |e| {
        let server = vstr(&e["server"]);
        tauri::async_runtime::spawn(async move { crate::roles::on_game_server(&server).await });
    });
    bus::on("settings", on_settings);
    schedule_panorama(8000);
}

static LAST: std::sync::Mutex<Option<(String, String, String)>> = std::sync::Mutex::new(None);
static LOOK_TIMER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static PANO_TIMER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Pré-calcule le panorama du thème choisi (quelques secondes, dans un thread séparé).
fn schedule_panorama(delay: u64) {
    use std::sync::atomic::Ordering;
    let n = PANO_TIMER.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        sleep_ms(delay).await;
        if PANO_TIMER.load(Ordering::SeqCst) != n {
            return;
        }
        let s = settings::get();
        let theme = vstr(&s["menuTheme"]);
        if truthy(&s["menuEnabled"]) && theme != "vanilla" {
            if let Err(e) = crate::menu::pack::ensure_panorama(&theme, &vstr(&s["accent"])).await {
                eprintln!("[menu] {e:#}");
            }
        }
    });
}

fn on_settings(s: &Value) {
    use std::sync::atomic::Ordering;
    let lang = crate::i18n::ui_lang().to_string();
    let companion = serde_json::to_string(&json!([s["cosmetics"], s["emotes"], s["menuLayout"], s["menuEnabled"], s["badge"], s["shareLook"], s["showOthers"]])).unwrap_or_default();
    let menu = format!("{}|{}|{}", s["menuEnabled"], s["menuTheme"], s["accent"]);
    if !truthy(&s["badge"]) {
        tauri::async_runtime::spawn(crate::badge::badge_stop(None));
    }
    let mut last = LAST.lock().unwrap();
    let (last_lang, last_companion, last_menu) = last.clone().unwrap_or_else(|| (lang.clone(), String::new(), String::new()));
    // changement de langue : l'interface est rechargée, les menus Windows reconstruits
    if lang != last_lang {
        if let Some(app) = crate::util::app() {
            use tauri::Manager;
            for w in app.webview_windows().values() {
                let _ = w.reload();
            }
        }
        crate::shortcuts::schedule_jump_list(500);
    }
    // jeux déjà lancés avec Lithavo Companion : nouvelle configuration relue à chaud
    if companion != last_companion && !last_companion.is_empty() {
        let st = s.clone();
        tauri::async_runtime::spawn(async move {
            let _ = crate::cosmetics::refresh_companion_configs(&st, &crate::instances::all_configs()).await;
        });
        // une seule annonce quand plusieurs couleurs ou objets sont essayés à la suite
        let n = LOOK_TIMER.fetch_add(1, Ordering::SeqCst) + 1;
        tauri::async_runtime::spawn(async move {
            sleep_ms(2000).await;
            if LOOK_TIMER.load(Ordering::SeqCst) == n {
                crate::badge::badge_look_changed().await;
            }
        });
    }
    if menu != last_menu {
        schedule_panorama(2500);
    }
    *last = Some((lang, companion, menu));
    drop(last);
    if let Some(w) = crate::bridge::main_window() {
        let _ = w.set_background_color(Some(crate::bridge::theme_bg()));
    }
}
