//! Fenêtres et pont avec l'interface : le script injecté avant la page recrée `window.lithavo` (comme le preload
//! d'Electron), le déplacement de la fenêtre par sa barre de titre et le glisser-déposer de fichiers.
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::{i18n, settings};

const BRIDGE_JS: &str = include_str!("bridge.js");

/// Script d'initialisation d'une fenêtre (langue connue avant le premier rendu).
pub fn init_script() -> String {
    format!("window.__LITHAVO_LANG__ = {:?};\n{}", i18n::ui_lang(), BRIDGE_JS)
}

fn effective_theme() -> &'static str {
    match settings::get_str("theme").as_str() {
        "light" => "light",
        "system" => {
            // thème de Windows (clair ou sombre)
            if crate::bridge::windows_light_theme() {
                "light"
            } else {
                "dark"
            }
        }
        _ => "dark",
    }
}

/// Fond du cadre de l'application (--bg-app dans app.css).
pub fn theme_bg() -> tauri::window::Color {
    if effective_theme() == "light" {
        tauri::window::Color(0xe6, 0xeb, 0xf2, 0xff)
    } else {
        tauri::window::Color(0x07, 0x09, 0x0e, 0xff)
    }
}

/// Adresse des fichiers locaux servis à l'interface (lithavo://file/… dans la version Electron) : sous Windows, un
/// protocole personnalisé de Tauri est servi en http://<nom>.localhost.
pub const FILE_URL_PREFIX: &str = "http://lithavo.localhost/file/";

/// Liens http(s) ouverts dans le navigateur de l'utilisateur, jamais dans la fenêtre du launcher.
pub fn open_external(url: &str) {
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        let _ = tauri_plugin_opener::open_url(url, None::<&str>);
    }
}

/// Pages propres à l'interface : fichiers de l'application, serveur de développement, fichiers locaux.
fn internal_url(u: &tauri::Url) -> bool {
    let s = u.as_str();
    s.starts_with("tauri://") || s.starts_with("http://tauri.localhost") || s.starts_with("https://tauri.localhost") || s.starts_with("http://lithavo.localhost") || (cfg!(debug_assertions) && s.starts_with("http://localhost:5173")) || s.starts_with("about:")
}

/// Fenêtre de l'interface (launcher, Menu Lithavo, HUD) : même page, vue choisie par le fragment (#overlay=…).
pub fn window_builder<'a>(app: &'a AppHandle, label: &str, hash: Option<&str>) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let page = match hash {
        Some(h) => format!("index.html#{h}"),
        None => "index.html".into(),
    };
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .initialization_script(init_script())
        .on_navigation(|u| {
            if internal_url(u) {
                return true;
            }
            open_external(u.as_str());
            false
        })
        .on_new_window(|u, _| {
            open_external(u.as_str());
            tauri::webview::NewWindowResponse::Deny
        })
}

pub fn create_main_window(app: &AppHandle) -> tauri::Result<()> {
    let hidden = cfg!(debug_assertions) && std::env::var("LITHAVO_HIDDEN").as_deref() == Ok("1");
    window_builder(app, "main", None)
        .title(crate::tr!("Lithavo Launcher"))
        .inner_size(1280.0, 800.0)
        .min_inner_size(1000.0, 640.0)
        .decorations(false)
        .shadow(true)
        .visible(false)
        .background_color(theme_bg())
        .on_page_load(move |w, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                if !hidden && !w.is_visible().unwrap_or(false) {
                    let _ = w.show();
                }
                on_main_loaded();
            }
        })
        .build()?;
    Ok(())
}

/// Essais automatiques (jamais dans l'application installée) : fenêtre gardée invisible.
pub fn hidden_test() -> bool {
    cfg!(debug_assertions) && std::env::var("LITHAVO_HIDDEN").as_deref() == Ok("1")
}

pub fn main_window() -> Option<tauri::WebviewWindow> {
    crate::util::app().and_then(|a| a.get_webview_window("main"))
}

/// Fenêtre du launcher visible et non réduite.
pub fn main_visible() -> bool {
    main_window().map(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false)).unwrap_or(false)
}

pub fn main_focused() -> bool {
    main_window().map(|w| w.is_focused().unwrap_or(false)).unwrap_or(false)
}

/// Fenêtre du launcher au premier plan.
pub fn show_main() {
    if let Some(w) = main_window() {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Fenêtre réaffichée sans prendre le focus (fin de partie).
pub fn reveal_main(focus: bool) {
    if let Some(w) = main_window() {
        if !w.is_visible().unwrap_or(true) {
            let _ = w.show();
        }
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        if focus {
            let _ = w.set_focus();
        }
    }
}

pub fn minimize_main() {
    if let Some(w) = main_window() {
        let _ = w.minimize();
    }
}

pub fn hide_main() {
    if let Some(w) = main_window() {
        let _ = w.hide();
    }
}

// ---------------------------------------------------------------- démarrage : liens, fichiers, raccourcis

static READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static PENDING: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// Interface chargée : les arguments reçus au démarrage sont traités une seule fois (un rechargement de l'interface ne
/// doit ni relancer le jeu ni réimporter un fichier).
fn on_main_loaded() {
    if READY.swap(true, std::sync::atomic::Ordering::SeqCst) {
        crate::app_hooks::flush_args();
        return;
    }
    let argv: Vec<String> = std::env::args().skip(1).collect();
    PENDING.lock().unwrap().extend(argv);
    crate::app_hooks::flush_args();
}

pub fn ui_ready() -> bool {
    READY.load(std::sync::atomic::Ordering::SeqCst)
}

pub fn take_pending_args() -> Vec<String> {
    std::mem::take(&mut *PENDING.lock().unwrap())
}

/// Deuxième lancement de Lithavo (raccourci d'instance, lien lithavomc://, fichier .mrpack) : la fenêtre existante
/// revient au premier plan et traite les arguments.
pub fn second_instance(_app: &AppHandle, argv: Vec<String>) {
    show_main();
    PENDING.lock().unwrap().extend(argv.into_iter().skip(1));
    crate::app_hooks::flush_args();
}

// ---------------------------------------------------------------- fichiers locaux

fn mime_of(p: &std::path::Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("json") => "application/json",
        Some("txt") | Some("log") => "text/plain; charset=utf-8",
        Some("ogg") => "audio/ogg",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        _ => "application/octet-stream",
    }
}

pub fn mime_type(p: &std::path::Path) -> &'static str {
    mime_of(p)
}

/// Fichiers du dossier de données servis via http://lithavo.localhost/file/<chemin relatif> ; jamais en dehors.
pub fn serve_file(request: tauri::http::Request<Vec<u8>>, responder: tauri::UriSchemeResponder) {
    use tauri::http::{header, Response, StatusCode};
    let not_found = || Response::builder().status(StatusCode::NOT_FOUND).body(b"Not found".to_vec()).unwrap();
    let path = request.uri().path().to_string();
    let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).map(String::from);
    tauri::async_runtime::spawn(async move {
        let Some(rel) = path.strip_prefix("/file/") else { return responder.respond(not_found()) };
        let rel = percent_encoding::percent_decode_str(rel).decode_utf8_lossy().to_string();
        let Ok(file) = crate::util::safe_join(&crate::util::p::root(), &rel) else { return responder.respond(not_found()) };
        let Ok(bytes) = tokio::fs::read(&file).await else { return responder.respond(not_found()) };
        let mime = mime_of(&file);
        let total = bytes.len();
        // lecture partielle (vidéos et sons de l'interface)
        if let Some(r) = range.as_deref().and_then(|r| r.strip_prefix("bytes=")) {
            let (a, b) = r.split_once('-').unwrap_or((r, ""));
            let start: usize = a.trim().parse().unwrap_or(0);
            let end: usize = b.trim().parse().unwrap_or(total.saturating_sub(1)).min(total.saturating_sub(1));
            if start <= end && start < total {
                return responder.respond(
                    Response::builder()
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(header::CONTENT_TYPE, mime)
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
                        .body(bytes[start..=end].to_vec())
                        .unwrap(),
                );
            }
        }
        responder.respond(Response::builder().header(header::CONTENT_TYPE, mime).header(header::ACCEPT_RANGES, "bytes").header(header::CACHE_CONTROL, "no-cache").body(bytes).unwrap());
    });
}

/// Windows est-il en thème clair ? (registre : AppsUseLightTheme)
pub fn windows_light_theme() -> bool {
    #[cfg(windows)]
    {
        use windows::core::w;
        use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
        let mut data: u32 = 0;
        let mut size = 4u32;
        let r = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
                w!("AppsUseLightTheme"),
                RRF_RT_REG_DWORD,
                None,
                Some(&mut data as *mut u32 as *mut _),
                Some(&mut size),
            )
        };
        return r.is_ok() && data == 1;
    }
    #[allow(unreachable_code)]
    false
}
