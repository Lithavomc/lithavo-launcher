//! Bêta fermée : une version « x.y.z-beta.N » ne s'utilise qu'avec un compte Microsoft auquel l'équipe Lithavo a donné
//! un rôle (bêta-testeur, partenaire ou administrateur). L'accès est relu sur l'API ; sans réseau, un accès vérifié il
//! y a moins de sept jours reste valable. Le lancement d'une partie est refusé aussi par le moteur.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};

use crate::auth::accounts::get_account;
use crate::badge::badge_api;
use crate::friends::social_call;
use crate::net::APP_VERSION;
use crate::role_state::role_of;
use crate::roles::remember_me;
use crate::shared::is_beta;
use crate::tr;
use crate::util::now_ms;

const GRACE: u64 = 7 * 86_400_000;
const FRESH: u64 = 10 * 60_000;

pub fn beta_build() -> bool {
    is_beta(APP_VERSION)
}

/// La bêta fermée ne concerne que les versions construites avec une API (celles de Lithavo) : une version construite
/// depuis le code source sans API, ou avec la sienne, s'utilise librement.
fn gated() -> bool {
    beta_build() && !badge_api().is_empty()
}

pub async fn beta_access(fresh: bool) -> Value {
    if !gated() {
        return json!({ "state": "open" });
    }
    let id = crate::settings::active_account_id();
    let acc = (!id.is_empty()).then(|| get_account(&id)).flatten();
    let Some(acc) = acc.filter(|a| a["type"] == "msa") else { return json!({ "state": "signin" }) };
    let name = acc["username"].clone();
    let known = role_of(Some(&id));
    let age = now_ms().saturating_sub(known.at);
    if !fresh && !known.role.is_empty() && age < FRESH {
        return json!({ "state": "open", "name": name });
    }
    match social_call("me", json!({}), Some(acc.clone())).await {
        Ok(r) => {
            let r = remember_me(&id, &r);
            json!({ "state": if r.role.is_empty() { "denied" } else { "open" }, "name": name })
        }
        Err(_) => json!({ "state": if !known.role.is_empty() && age < GRACE { "open" } else { "offline" }, "name": name }),
    }
}

/// Sans appel réseau : la bêta est-elle ouverte pour le compte actif ? (lancement d'une partie)
pub fn assert_beta_open() -> Result<()> {
    if !gated() {
        return Ok(());
    }
    let id = crate::settings::active_account_id();
    let r = role_of(Some(&id));
    let msa = get_account(&id).map(|a| a["type"] == "msa").unwrap_or(false);
    if !msa || r.role.is_empty() || now_ms().saturating_sub(r.at) > GRACE {
        return Err(anyhow!(tr!("Cette version bêta est réservée aux comptes inscrits par l’équipe Lithavo.")));
    }
    Ok(())
}
