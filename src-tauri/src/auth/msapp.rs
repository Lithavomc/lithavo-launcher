//! Application Microsoft (Azure) utilisée pour la connexion des joueurs. Son ID est intégré à la construction
//! (lithavo.config.json › msClientId). Ce n'est pas un secret : l'application est « cliente publique » (flux par
//! code d'appareil, sans mot de passe ni clé). Un ID saisi dans les paramètres remplace celui intégré.
use serde_json::{json, Value};

const BUILT_IN: &str = env!("LITHAVO_MS_CLIENT_ID");

fn override_id() -> String {
    let s = crate::settings::get_str("msClientId").trim().to_string();
    if !s.is_empty() {
        return s;
    }
    std::env::var("LITHAVO_MS_CLIENT_ID").unwrap_or_default().trim().to_string()
}

pub fn ms_client_id() -> String {
    let o = override_id();
    if o.is_empty() {
        BUILT_IN.trim().to_string()
    } else {
        o
    }
}

pub fn ms_app_status() -> Value {
    let o = override_id();
    let built_in = !BUILT_IN.trim().is_empty();
    json!({ "available": !o.is_empty() || built_in, "builtIn": built_in, "overridden": !o.is_empty(), "offlineAllowed": super::accounts::offline_allowed() })
}
