//! Comptes : Microsoft (jetons chiffrés, jamais de mot de passe) et profils hors-ligne réservés aux possesseurs du jeu.
use anyhow::{anyhow, Result};
use serde_json::{json, Map, Value};
use std::sync::{LazyLock, Mutex};
use tokio_util::sync::CancellationToken;

use super::microsoft::{minecraft_login, poll_device_code, refresh_ms_token, start_device_code, Reauth};
use super::msapp::ms_client_id;
use crate::core::launch::LaunchAuth;
use crate::settings;
use crate::tr;
use crate::util::*;

fn file() -> std::path::PathBuf {
    p::root().join("accounts.json")
}

struct Store {
    accounts: Vec<Map<String, Value>>,
    secrets: Map<String, Value>,
    /// autres champs du fichier, gardés tels quels
    rest: Map<String, Value>,
}

static STORE: LazyLock<Mutex<Store>> = LazyLock::new(|| Mutex::new(Store { accounts: vec![], secrets: Map::new(), rest: Map::new() }));

pub async fn load_accounts() {
    let v: Value = read_json_or(&file(), json!({})).await;
    let mut rest = v.as_object().cloned().unwrap_or_default();
    let accounts = rest.remove("accounts").and_then(|a| a.as_array().cloned()).unwrap_or_default().into_iter().filter_map(|a| a.as_object().cloned()).collect();
    let secrets = rest.remove("secrets").and_then(|s| s.as_object().cloned()).unwrap_or_default();
    *STORE.lock().unwrap() = Store { accounts, secrets, rest };
}

fn snapshot() -> Value {
    let s = STORE.lock().unwrap();
    let mut out = Map::new();
    out.insert("accounts".into(), Value::Array(s.accounts.iter().cloned().map(Value::Object).collect()));
    out.insert("secrets".into(), Value::Object(s.secrets.clone()));
    for (k, v) in &s.rest {
        out.insert(k.clone(), v.clone());
    }
    Value::Object(out)
}

async fn write_store() -> Result<()> {
    write_json(&file(), &snapshot(), true).await
}

async fn save() -> Result<()> {
    write_store().await?;
    bus::emit("accounts", Value::Array(list_accounts()));
    Ok(())
}

pub fn list_accounts() -> Vec<Value> {
    STORE.lock().unwrap().accounts.iter().cloned().map(Value::Object).collect()
}

fn get_secret(id: &str) -> Value {
    let enc = STORE.lock().unwrap().secrets.get(id).and_then(|v| v.as_str()).map(String::from);
    enc.and_then(|e| crate::crypto::decrypt(&e).ok()).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!({}))
}

fn set_secret(id: &str, s: &Value) {
    let enc = crate::crypto::encrypt(&s.to_string());
    STORE.lock().unwrap().secrets.insert(id.to_string(), json!(enc));
}

/// Jeton de l'API Lithavo (amis et codes d'instance), chiffré comme les autres.
pub mod social_token {
    use super::*;
    pub fn get(id: &str) -> String {
        let enc = STORE.lock().unwrap().secrets.get(&format!("lithavo:{id}")).and_then(|v| v.as_str()).map(String::from);
        enc.and_then(|e| crate::crypto::decrypt(&e).ok()).unwrap_or_default()
    }
    pub async fn set(id: &str, token: &str) -> Result<()> {
        {
            let mut s = STORE.lock().unwrap();
            if !s.accounts.iter().any(|a| a.get("id").and_then(|v| v.as_str()) == Some(id)) {
                return Ok(());
            }
            s.secrets.insert(format!("lithavo:{id}"), json!(crate::crypto::encrypt(token)));
        }
        write_store().await
    }
}

fn acc_str(a: &Map<String, Value>, k: &str) -> String {
    a.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string()
}

/// Un profil hors-ligne n'est permis qu'une fois connecté un compte Microsoft qui possède Minecraft: Java Edition.
/// Exception réservée au développement : version de développement ET variable LITHAVO_DEV_OFFLINE=1.
pub fn offline_allowed() -> bool {
    if STORE.lock().unwrap().accounts.iter().any(|a| acc_str(a, "type") == "msa") {
        return true;
    }
    cfg!(debug_assertions) && std::env::var("LITHAVO_DEV_OFFLINE").as_deref() == Ok("1")
}

fn offline_refused() -> anyhow::Error {
    anyhow!(tr!("Les profils hors-ligne sont réservés aux possesseurs de Minecraft: Java Edition : connectez d’abord, dans « Comptes », un compte Microsoft qui possède le jeu."))
}

pub async fn add_offline(username: &str) -> Result<Value> {
    if !offline_allowed() {
        return Err(offline_refused());
    }
    let name = username.trim().to_string();
    if !regex::Regex::new(r"^[A-Za-z0-9_]{3,16}$").unwrap().is_match(&name) {
        return Err(anyhow!(tr!("Pseudo invalide : 3 à 16 caractères (lettres, chiffres, _).")));
    }
    let existing = STORE.lock().unwrap().accounts.iter().find(|a| acc_str(a, "type") == "offline" && acc_str(a, "username").to_lowercase() == name.to_lowercase()).cloned();
    if let Some(e) = existing {
        return Ok(Value::Object(e));
    }
    let acc = json!({ "id": uuid::Uuid::new_v4().to_string(), "type": "offline", "username": name, "uuid": uuid_from_offline_name(&name), "addedAt": now_ms() });
    STORE.lock().unwrap().accounts.push(acc.as_object().cloned().unwrap());
    save().await?;
    if settings::active_account_id().is_empty() {
        settings::set(json!({ "activeAccountId": acc["id"] })).await?;
    }
    Ok(acc)
}

pub async fn remove_account(id: &str) -> Result<()> {
    let first = {
        let mut s = STORE.lock().unwrap();
        s.accounts.retain(|a| acc_str(a, "id") != id);
        s.secrets.remove(id);
        s.secrets.remove(&format!("lithavo:{id}"));
        s.accounts.first().map(|a| acc_str(a, "id"))
    };
    save().await?;
    if settings::active_account_id() == id {
        settings::set(json!({ "activeAccountId": first })).await?;
    }
    Ok(())
}

pub async fn set_active(id: &str) -> Result<()> {
    if !STORE.lock().unwrap().accounts.iter().any(|a| acc_str(a, "id") == id) {
        return Err(anyhow!(tr!("Compte introuvable")));
    }
    settings::set(json!({ "activeAccountId": id })).await?;
    Ok(())
}

fn https(u: Option<&str>) -> Value {
    match u {
        Some(s) => json!(s.strip_prefix("http:").map(|r| format!("https:{r}")).unwrap_or_else(|| s.to_string())),
        None => Value::Null,
    }
}

fn apply_profile(acc: &mut Map<String, Value>, profile: &Value) {
    acc.insert("username".into(), profile["name"].clone());
    acc.insert("uuid".into(), profile["id"].clone());
    let skins = profile["skins"].as_array().cloned().unwrap_or_default();
    let skin = skins.iter().find(|s| s["state"] == "ACTIVE").or(skins.first());
    let set = |acc: &mut Map<String, Value>, k: &str, v: Value| {
        if v.is_null() {
            acc.remove(k);
        } else {
            acc.insert(k.into(), v);
        }
    };
    set(acc, "skinUrl", https(skin.and_then(|s| s["url"].as_str())));
    acc.insert("skinVariant".into(), json!(if skin.map(|s| s["variant"] == "SLIM").unwrap_or(false) { "slim" } else { "classic" }));
    let capes = profile["capes"].as_array().cloned().unwrap_or_default();
    let cape = capes.iter().find(|c| c["state"] == "ACTIVE");
    set(acc, "capeUrl", https(cape.and_then(|c| c["url"].as_str())));
    acc.insert("needsReauth".into(), json!(false));
}

fn with_account<R>(id: &str, f: impl FnOnce(&mut Map<String, Value>) -> R) -> Option<R> {
    let mut s = STORE.lock().unwrap();
    s.accounts.iter_mut().find(|a| acc_str(a, "id") == id).map(f)
}

/// Profil Minecraft relu après un changement de skin ou de cape (réponse de l'API officielle).
pub async fn update_account_profile(id: &str, profile: &Value) -> Result<()> {
    let r = with_account(id, |acc| {
        if acc_str(acc, "type") != "msa" || profile["id"].as_str().unwrap_or("").is_empty() {
            return Ok(false);
        }
        if profile["id"].as_str() != acc.get("uuid").and_then(|v| v.as_str()) {
            return Err(anyhow!(tr!("Profil Minecraft inattendu pour ce compte.")));
        }
        apply_profile(acc, profile);
        Ok(true)
    });
    if let Some(r) = r {
        if r? {
            save().await?;
        }
    }
    Ok(())
}

/// Jeton Minecraft refusé par l'API (révoqué) : on l'oublie pour forcer un renouvellement au prochain appel.
pub async fn invalidate_mc_token(id: &str) -> Result<()> {
    let mut secret = get_secret(id);
    if secret.get("mc").is_none() {
        return Ok(());
    }
    secret.as_object_mut().unwrap().remove("mc");
    set_secret(id, &secret);
    save().await
}

pub fn get_account(id: &str) -> Option<Value> {
    STORE.lock().unwrap().accounts.iter().find(|a| acc_str(a, "id") == id).cloned().map(Value::Object)
}

// ------------------------------------------------------------ connexion Microsoft

static PENDING: Mutex<Option<(u64, CancellationToken)>> = Mutex::new(None);
static LOGIN_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub async fn start_microsoft_login() -> Result<Value> {
    let client_id = ms_client_id();
    if client_id.is_empty() {
        return Err(anyhow!(tr!("La connexion Microsoft n’est pas activée dans cette version de Lithavo.")));
    }
    let token = CancellationToken::new();
    let seq = LOGIN_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
    if let Some((_, old)) = PENDING.lock().unwrap().replace((seq, token.clone())) {
        old.cancel();
    }
    let dc = start_device_code(&client_id).await?;
    let (device_code, interval, expires_in) = (vstr(&dc["device_code"]), dc["interval"].as_u64().unwrap_or(5), dc["expires_in"].as_u64().unwrap_or(900));
    let t2 = token.clone();
    tauri::async_runtime::spawn(async move {
        let r: Result<()> = async {
            let ms = poll_device_code(&client_id, &device_code, interval, expires_in, &t2).await?;
            bus::emit("ms-login", json!({ "status": "progress", "message": tr!("Connexion à Xbox Live et Minecraft…") }));
            let mc = minecraft_login(&ms.access_token).await?;
            let pid = vstr(&mc.profile["id"]);
            let (acc, known) = {
                let mut s = STORE.lock().unwrap();
                let idx = s.accounts.iter().position(|a| acc_str(a, "type") == "msa" && acc_str(a, "uuid") == pid);
                // compte déjà connecté : le navigateur a réutilisé la même session Microsoft
                let known = idx.map(|i| !truthy(s.accounts[i].get("needsReauth").unwrap_or(&Value::Null))).unwrap_or(false);
                let i = match idx {
                    Some(i) => i,
                    None => {
                        let a = json!({ "id": uuid::Uuid::new_v4().to_string(), "type": "msa", "username": mc.profile["name"], "uuid": pid, "addedAt": now_ms() });
                        s.accounts.push(a.as_object().cloned().unwrap());
                        s.accounts.len() - 1
                    }
                };
                apply_profile(&mut s.accounts[i], &mc.profile);
                (s.accounts[i].clone(), known)
            };
            let id = acc_str(&acc, "id");
            set_secret(
                &id,
                &json!({ "ms": { "accessToken": ms.access_token, "refreshToken": ms.refresh_token, "expiresAt": ms.expires_at, "clientId": client_id }, "mc": { "accessToken": mc.access_token, "expiresAt": mc.expires_at, "xuid": mc.xuid } }),
            );
            save().await?;
            settings::set(json!({ "activeAccountId": id })).await?;
            bus::emit("ms-login", json!({ "status": "success", "account": acc, "known": known }));
            Ok(())
        }
        .await;
        if let Err(e) = r {
            if !t2.is_cancelled() {
                bus::emit("ms-login", json!({ "status": "error", "message": err_msg(&e) }));
            }
        }
        let mut p = PENDING.lock().unwrap();
        if p.as_ref().map(|(s, _)| *s == seq).unwrap_or(false) {
            *p = None;
        }
    });
    Ok(json!({ "userCode": dc["user_code"], "verificationUri": dc["verification_uri"], "expiresIn": dc["expires_in"], "message": dc["message"] }))
}

pub fn cancel_microsoft_login() {
    if let Some((_, t)) = PENDING.lock().unwrap().take() {
        t.cancel();
    }
}

/// Identifiants valides pour lancer le jeu (renouvelle les jetons si besoin).
pub async fn get_launch_auth(account_id: Option<&str>) -> Result<(LaunchAuth, Value)> {
    let wanted = account_id.filter(|s| !s.is_empty()).map(String::from).unwrap_or_else(settings::active_account_id);
    let acc = {
        let s = STORE.lock().unwrap();
        s.accounts.iter().find(|a| acc_str(a, "id") == wanted).or(s.accounts.first()).cloned()
    };
    let acc = acc.ok_or_else(|| anyhow!(tr!("Aucun compte : connectez dans « Comptes » le compte Microsoft qui possède Minecraft: Java Edition.")))?;
    let id = acc_str(&acc, "id");
    let auth = |a: &Map<String, Value>, token: &str, user_type: &str, xuid: Option<String>| LaunchAuth {
        name: acc_str(a, "username"),
        uuid: acc_str(a, "uuid"),
        access_token: token.to_string(),
        user_type: user_type.into(),
        xuid,
    };
    if acc_str(&acc, "type") == "offline" {
        if !offline_allowed() {
            return Err(offline_refused());
        }
        return Ok((auth(&acc, "0", "legacy", None), Value::Object(acc)));
    }
    let secret = get_secret(&id);
    let mc = &secret["mc"];
    if mc.is_object() && mc["expiresAt"].as_u64().unwrap_or(0) > now_ms() + 10 * 60 * 1000 {
        return Ok((auth(&acc, mc["accessToken"].as_str().unwrap_or(""), "msa", mc["xuid"].as_str().map(String::from)), Value::Object(acc)));
    }
    let client_id = secret["ms"]["clientId"].as_str().filter(|s| !s.is_empty()).map(String::from).unwrap_or_else(ms_client_id);
    let refresh = secret["ms"]["refreshToken"].as_str().unwrap_or("").to_string();
    if refresh.is_empty() || client_id.is_empty() {
        with_account(&id, |a| a.insert("needsReauth".into(), json!(true)));
        save().await?;
        return Err(anyhow!(tr!("La session de {0} a expiré : reconnectez le compte dans « Comptes ».", acc_str(&acc, "username"))));
    }
    let r: Result<(LaunchAuth, Value)> = async {
        let ms = refresh_ms_token(&client_id, &refresh).await?;
        let mc = minecraft_login(&ms.access_token).await?;
        let updated = with_account(&id, |a| {
            apply_profile(a, &mc.profile);
            a.clone()
        })
        .unwrap_or(acc.clone());
        set_secret(
            &id,
            &json!({ "ms": { "accessToken": ms.access_token, "refreshToken": ms.refresh_token, "expiresAt": ms.expires_at, "clientId": client_id }, "mc": { "accessToken": mc.access_token, "expiresAt": mc.expires_at, "xuid": mc.xuid } }),
        );
        save().await?;
        Ok((auth(&updated, &mc.access_token, "msa", mc.xuid.clone()), Value::Object(updated)))
    }
    .await;
    if let Err(e) = &r {
        if e.downcast_ref::<Reauth>().is_some() {
            with_account(&id, |a| a.insert("needsReauth".into(), json!(true)));
            save().await?;
        }
    }
    r
}

pub async fn refresh_account(id: &str) -> Result<Value> {
    Ok(get_launch_auth(Some(id)).await?.1)
}

pub fn encryption_available() -> bool {
    crate::crypto::available()
}
