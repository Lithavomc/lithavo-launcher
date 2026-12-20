//! Lithavo Launcher, moteur Rust (Tauri). Même rôle que src/main/index.ts dans la version Electron.
#![recursion_limit = "1024"]
pub mod i18n;
pub mod util;
pub mod data;
pub mod settings;
pub mod role_state;
pub mod net;
pub mod tasks;
pub mod legacy;
pub mod core;
pub mod api;
pub mod bridge;
pub mod app_hooks;
pub mod auth;
pub mod badge;
pub mod beta;
pub mod cleanup;
pub mod content;
pub mod cosmetics;
pub mod crypto;
pub mod discord;
pub mod friends;
pub mod hud;
pub mod img;
pub mod instances;
pub mod loaders;
pub mod look;
pub mod menu;
pub mod notify;
pub mod overlay;
pub mod partner_join;
pub mod playstats;
pub mod presence;
pub mod roles;
pub mod shared;
pub mod shop;
pub mod shortcuts;
pub mod system;
pub mod updater;
pub mod win;

use serde::Serialize;
use serde_json::Value;
use tauri::Manager;

use crate::util::{err_msg, is_cancelled};

/// Erreur renvoyée à l'interface : `{ error, cancelled }`, comme le pont Electron.
#[derive(Serialize)]
struct ApiError {
    error: String,
    cancelled: bool,
}

/// Seule commande appelée par l'interface : `window.lithavo.invoke(méthode, ...args)`.
#[tauri::command]
async fn api(method: String, args: Vec<Value>) -> Result<Value, ApiError> {
    match api::call(&method, args).await {
        Ok(v) => Ok(v),
        Err(e) => {
            if is_cancelled(&e) {
                return Err(ApiError { error: tr!("Opération annulée"), cancelled: true });
            }
            eprintln!("[api] {method}: {e:#}");
            Err(ApiError { error: err_msg(&e), cancelled: false })
        }
    }
}

pub fn run() {
    // dossier de données : le même que la version Electron (%APPDATA%\LithavoLauncher)
    let app_data = dirs::config_dir().unwrap_or_default();
    let (root, note) = match std::env::var("LITHAVO_ROOT") {
        Ok(r) if !r.is_empty() => (std::path::PathBuf::from(r), String::new()),
        _ => legacy::choose_root(&app_data, "LithavoLauncher"),
    };
    if !note.is_empty() {
        println!("[données] {note}");
    }
    util::set_root(root.clone());
    legacy::migrate_legacy_files(&root);

    win::set_app_user_model_id();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| bridge::second_instance(app, argv)))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // fichiers du dossier de données servis à l'interface (http://lithavo.localhost/file/…)
        .register_asynchronous_uri_scheme_protocol("lithavo", |_ctx, request, responder| bridge::serve_file(request, responder))
        .invoke_handler(tauri::generate_handler![api])
        .setup(|app| {
            util::set_app(app.handle().clone());
            if let Ok(dir) = app.path().resource_dir() {
                util::set_resources(dir);
            }
            tauri::async_runtime::block_on(async {
                let _ = tokio::fs::create_dir_all(util::p::root()).await;
                settings::load().await;
                // choix de la page « Confidentialité » de l'installateur (pas pour un dossier de données d'essai)
                if std::env::var("LITHAVO_ROOT").map(|r| r.is_empty()).unwrap_or(true) {
                    settings::apply_installer_choice().await;
                }
                if let Err(e) = instances::load_instances().await {
                    eprintln!("[instances] {e:#}");
                }
                auth::accounts::load_accounts().await;
            });
            // liens lithavomc:// reçus pendant que le launcher est ouvert (premier lancement : ligne de commande)
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if !cfg!(debug_assertions) {
                    let _ = app.deep_link().register_all();
                }
                app.deep_link().on_open_url(|e| {
                    let urls: Vec<String> = e.urls().iter().map(|u| u.to_string()).collect();
                    bridge::second_instance(util::app().unwrap(), std::iter::once(String::new()).chain(urls).collect());
                });
            }
            app_hooks::init();
            hud::init();
            discord::init();
            bridge::create_main_window(app.handle())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("démarrage du launcher");
}
