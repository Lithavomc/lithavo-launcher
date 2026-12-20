//! Rôle Lithavo de chaque compte (administrateur, partenaire, bêta-testeur), tel que l'API l'a donné la dernière
//! fois (roles.json). Gardé sur ce PC pour que les objets réservés restent portés hors ligne.
use serde_json::{json, Map, Value};
use std::sync::{LazyLock, Mutex};

use crate::util::{bus, now_ms, p};

#[derive(Clone, Debug, Default)]
pub struct RoleInfo {
    pub role: String,
    pub partner: String,
    pub redeemed: bool,
    pub at: u64,
}

impl RoleInfo {
    pub fn to_json(&self) -> Value {
        json!({ "role": self.role, "partner": self.partner, "redeemed": self.redeemed, "at": self.at })
    }
}

static SAVED: LazyLock<Mutex<Option<Map<String, Value>>>> = LazyLock::new(|| Mutex::new(None));

fn file() -> std::path::PathBuf {
    p::root().join("roles.json")
}

fn with_saved<R>(f: impl FnOnce(&mut Map<String, Value>) -> R) -> R {
    let mut g = SAVED.lock().unwrap();
    if g.is_none() {
        let m = std::fs::read(file()).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default();
        *g = Some(m);
    }
    f(g.as_mut().unwrap())
}

/// Rôle connu d'un compte (le compte actif par défaut).
pub fn role_of(account_id: Option<&str>) -> RoleInfo {
    let id = account_id.map(String::from).unwrap_or_else(crate::settings::active_account_id);
    if id.is_empty() {
        return RoleInfo::default();
    }
    with_saved(|m| match m.get(&id) {
        Some(r) => {
            let role = r["role"].as_str().unwrap_or("");
            if !["admin", "partner", "beta", ""].contains(&role) {
                return RoleInfo::default();
            }
            RoleInfo {
                role: role.to_string(),
                partner: r["partner"].as_str().unwrap_or("").to_string(),
                redeemed: r["redeemed"].as_bool().unwrap_or(false),
                at: r["at"].as_f64().unwrap_or(0.0) as u64,
            }
        }
        None => RoleInfo::default(),
    })
}

/// Enregistre ce que l'API vient de dire ; prévient l'interface si le rôle a changé.
pub fn remember_role(account_id: &str, role: &str, partner: &str, redeemed: bool) {
    let before = role_of(Some(account_id));
    with_saved(|m| {
        m.insert(account_id.to_string(), json!({ "role": role, "partner": partner, "redeemed": redeemed, "at": now_ms() }));
        // dossier en lecture seule : le rôle reste connu jusqu'à la fermeture
        let _ = std::fs::write(file(), serde_json::to_string(&Value::Object(m.clone())).unwrap_or_default());
    });
    if before.role != role || before.partner != partner || before.redeemed != redeemed {
        bus::emit("role", role_of(Some(account_id)).to_json());
    }
}
