//! Données de src/shared exportées en JSON à la construction (scripts/donnees-rust.mjs).
use serde_json::Value;
use std::sync::LazyLock;

macro_rules! gen {
    ($name:ident, $file:literal) => {
        pub static $name: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!(concat!("../gen/", $file))).unwrap_or(Value::Null));
    };
}

gen!(SHOP, "shop.json");
gen!(EMOTES, "emotes.json");
gen!(EXPERIMENTS, "experiments.json");
gen!(WEEKLY, "weekly.json");
gen!(COSMETICS, "cosmetics.json");
gen!(LOGO, "logo.json");
gen!(ROLE_BADGES, "role-badges.json");
gen!(COMPANION, "companion.json");
gen!(NAMES, "names.json");
gen!(CHANGELOG, "changelog.json");
gen!(ROLE_NAMES, "role-names.json");
// modèles des objets (src/shared/items), avec le placement de leurs textures
gen!(MODEL_DEFS, "model-defs.json");

/// Objet de la boutique (catalogue ou objet de rôle) par identifiant.
pub fn item_by_id(id: &str) -> Option<&'static Value> {
    let find = |list: &'static Value| list.as_array().and_then(|a| a.iter().find(|i| i["id"].as_str() == Some(id)));
    find(&SHOP["CATALOG"]).or_else(|| find(&SHOP["ROLE_ITEMS"]))
}

pub fn emote_keys() -> Vec<String> {
    EMOTES["EMOTE_KEYS"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
}

pub fn max_wheel() -> usize {
    EMOTES["MAX_WHEEL"].as_u64().unwrap_or(8) as usize
}

/// Nom d'un objet dans la langue de l'interface.
pub fn item_name(id: &str) -> String {
    let lang = crate::i18n::ui_lang();
    NAMES[lang][id].as_str().or_else(|| NAMES["fr"][id].as_str()).unwrap_or(id).to_string()
}
