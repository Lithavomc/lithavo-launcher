//! Ce que le joueur porte réellement (objets débloqués uniquement) et ce qu'il accepte d'en montrer.
use serde_json::Value;

use crate::data::EMOTES;
use crate::shared::{encode_look, filter_owned};
use crate::shop::owned_items;
use crate::util::truthy;

/// Le jeu n'affiche que les objets débloqués dans la boutique.
pub async fn worn_cosmetics(s: &Value) -> Value {
    filter_owned(&s["cosmetics"], &owned_items().await)
}

/// Émotes de la roue réellement débloquées, dans l'ordre choisi.
pub async fn worn_emotes(s: &Value) -> Vec<Value> {
    let owned = owned_items().await;
    let all = EMOTES["EMOTES"].as_array().cloned().unwrap_or_default();
    s["emotes"]["wheel"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(|v| v.as_str())
        .filter(|id| owned.contains(*id))
        .flat_map(|id| all.iter().filter(|e| format!("emote:{}", e["id"].as_str().unwrap_or("")) == id).cloned().collect::<Vec<_>>())
        .collect()
}

/// Tenue envoyée à l'API Lithavo ; vide si le joueur préfère la garder pour lui.
pub async fn shared_look(s: &Value) -> String {
    if truthy(&s["shareLook"]) {
        encode_look(&worn_cosmetics(s).await)
    } else {
        String::new()
    }
}

/// Cette émote peut-elle être annoncée aux autres ? (réglage, catalogue, objet débloqué)
pub async fn can_share_emote(s: &Value, id: &str) -> bool {
    truthy(&s["shareLook"])
        && EMOTES["EMOTES"].as_array().map(|a| a.iter().any(|e| e["id"] == id)).unwrap_or(false)
        && owned_items().await.contains(&format!("emote:{id}"))
}
