//! Notifications Windows : fin des tâches longues, échecs, plantages, rappel de pause. Pas de notification quand le
//! launcher est déjà au premier plan (un toast interne suffit).
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};

use crate::tr;
use crate::util::*;

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

fn show_toast(title: &str, body: &str) -> bool {
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Data::Xml::Dom::XmlDocument;
        use windows::Foundation::TypedEventHandler;
        use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
        let r: windows::core::Result<()> = (|| {
            let xml = XmlDocument::new()?;
            let text = format!(
                r#"<toast><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual></toast>"#,
                escape_xml(title),
                escape_xml(body)
            );
            xml.LoadXml(&HSTRING::from(text))?;
            let toast = ToastNotification::CreateToastNotification(&xml)?;
            toast.Activated(&TypedEventHandler::new(|_, _| {
                crate::bridge::show_main();
                Ok(())
            }))?;
            ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(crate::win::APP_ID))?.Show(&toast)?;
            Ok(())
        })();
        return r.is_ok();
    }
    #[allow(unreachable_code)]
    false
}

/// Notification Windows ; `force` : même si le launcher est au premier plan.
pub fn notify_with(title: &str, body: &str, force: bool) -> bool {
    if !crate::settings::get_bool("notifications") {
        return false;
    }
    if !force && crate::bridge::main_focused() {
        return false;
    }
    show_toast(title, body)
}

pub fn notify(title: &str, body: &str) -> bool {
    notify_with(title, body, false)
}

/// Tâches dont la réussite mérite une notification (installations, imports, mises à jour…).
static QUIET: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^(Lancement|Sauvegarde automatique|Vérification|Préparation|Launching|Automatic backup|Checking|Preparing)").unwrap());
static NOTIFIED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

pub fn on_task_event(t: &Value) {
    let status = t["status"].as_str().unwrap_or("");
    let id = vstr(&t["id"]);
    if status == "running" {
        return;
    }
    {
        let mut n = NOTIFIED.lock().unwrap();
        if n.contains(&id) {
            return;
        }
        if n.len() > 500 {
            n.clear();
        }
        n.insert(id);
    }
    let started = t["startedAt"].as_f64().unwrap_or(0.0);
    let ended = t["endedAt"].as_f64().unwrap_or(now_ms() as f64);
    let title = vstr(&t["title"]);
    if status == "error" {
        let err = t["error"].as_str().filter(|e| !e.is_empty()).map(String::from).unwrap_or_else(|| tr!("Une erreur est survenue."));
        notify(&tr!("Échec : {0}", title), &err);
    } else if status == "done" && ended - started >= 10_000.0 && !QUIET.is_match(&title) {
        notify(&tr!("Terminé"), &title);
    }
}

// ------------------------------------------------------------------ rappel de pause

static REMINDERS: LazyLock<Mutex<HashMap<String, tokio_util::sync::CancellationToken>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn start_break_reminder(instance_id: &str) {
    stop_break_reminder(instance_id);
    let token = tokio_util::sync::CancellationToken::new();
    REMINDERS.lock().unwrap().insert(instance_id.to_string(), token.clone());
    let id = instance_id.to_string();
    tauri::async_runtime::spawn(async move {
        let mut sent = 0u64;
        let mut iv = tokio::time::interval(std::time::Duration::from_secs(30));
        iv.tick().await;
        loop {
            tokio::select! {
                _ = token.cancelled() => break,
                _ = iv.tick() => {}
            }
            let every = crate::settings::get()["breakReminder"].as_f64().unwrap_or(0.0);
            let Some(g) = crate::core::game::game_info(&id) else {
                stop_break_reminder(&id);
                break;
            };
            if every <= 0.0 {
                continue;
            }
            let started = g.1 as f64;
            let minutes = (now_ms() as f64 - started) / 60000.0;
            let due = (minutes / every).floor() as u64;
            if due > sent {
                sent = due;
                let name = crate::instances::get_config(&id).ok().and_then(|c| c.get("name").and_then(|v| v.as_str()).map(String::from)).unwrap_or_else(|| id.clone());
                let h = (minutes / 60.0).floor() as u64;
                let m = (minutes % 60.0).round() as u64;
                let time = if h > 0 { tr!("{0} h{1}", h, if m > 0 { format!(" {m:02}") } else { String::new() }) } else { tr!("{0} min", m) };
                notify_with(&tr!("Petite pause ?"), &tr!("Tu joues à {0} depuis {1}. Quelques minutes loin de l’écran reposent les yeux et le dos.", name, time), true);
            }
        }
    });
}

pub fn stop_break_reminder(instance_id: &str) {
    if let Some(t) = REMINDERS.lock().unwrap().remove(instance_id) {
        t.cancel();
    }
}
