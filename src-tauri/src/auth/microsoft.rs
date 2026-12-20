//! Authentification Microsoft officielle (OAuth 2.0 « device code »), puis Xbox Live → XSTS → Minecraft Services.
//! Le mot de passe n'est jamais saisi dans le launcher : le joueur se connecte sur la page officielle de Microsoft.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use crate::net::{request, Opts};
use crate::tr;
use crate::util::{now_ms, sleep_ms, vstr};

const AUTHORITY: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const SCOPE: &str = "XboxLive.signin offline_access";

#[derive(Clone, Debug)]
pub struct MsTokens {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: u64,
}

pub struct McSession {
    pub access_token: String,
    pub expires_at: u64,
    pub xuid: Option<String>,
    pub profile: Value,
}

/// Erreur qui demande de reconnecter le compte.
#[derive(Debug)]
pub struct Reauth(pub String);
impl std::fmt::Display for Reauth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Reauth {}

async fn form(url: &str, data: &[(&str, &str)]) -> Result<(bool, u16, Value)> {
    let o = Opts { method: Some("POST".into()), form: Some(data.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()), retries: Some(2), ..Default::default() };
    let res = request(url, &o).await?;
    let (ok, status) = (res.status().is_success(), res.status().as_u16());
    let j = res.json::<Value>().await.unwrap_or(json!({}));
    Ok((ok, status, j))
}

pub async fn start_device_code(client_id: &str) -> Result<Value> {
    let (ok, status, j) = form(&format!("{AUTHORITY}/devicecode"), &[("client_id", client_id), ("scope", SCOPE)]).await?;
    if !ok {
        let desc = j["error_description"].as_str().or(j["error"].as_str()).map(String::from).unwrap_or_else(|| tr!("HTTP {0}", status));
        if regex::Regex::new(r"(?i)AADSTS700016|application.*not found").unwrap().is_match(&desc) {
            return Err(anyhow!(tr!("Microsoft ne trouve pas l’application de connexion de Lithavo pour les comptes personnels (AADSTS700016). Son inscription Azure doit accepter les « Comptes Microsoft personnels » ; sinon, l’ID d’application est erroné ou l’application a été supprimée.")));
        }
        if regex::Regex::new(r"(?i)AADSTS7000218|client_assertion|public client").unwrap().is_match(&desc) {
            return Err(anyhow!(tr!("L’application Microsoft de Lithavo refuse la connexion par code : activez « Autoriser les flux de clients publics » dans son inscription Azure.")));
        }
        return Err(anyhow!(tr!("Microsoft a refusé la demande : {0}", desc.split('\n').next().unwrap_or(""))));
    }
    Ok(j)
}

pub async fn poll_device_code(client_id: &str, device_code: &str, interval: u64, expires_in: u64, cancel: &CancellationToken) -> Result<MsTokens> {
    let deadline = now_ms() + expires_in * 1000;
    let mut wait = interval.max(2) * 1000;
    while now_ms() < deadline {
        tokio::select! {
            _ = sleep_ms(wait) => {},
            _ = cancel.cancelled() => return Err(anyhow!(tr!("Connexion annulée"))),
        }
        let (ok, status, j) = form(&format!("{AUTHORITY}/token"), &[("grant_type", "urn:ietf:params:oauth:grant-type:device_code"), ("client_id", client_id), ("device_code", device_code)]).await?;
        if ok {
            return Ok(MsTokens { access_token: vstr(&j["access_token"]), refresh_token: vstr(&j["refresh_token"]), expires_at: now_ms() + j["expires_in"].as_u64().unwrap_or(3600) * 1000 });
        }
        match j["error"].as_str().unwrap_or("") {
            "authorization_pending" => continue,
            "slow_down" => {
                wait += 5000;
                continue;
            }
            "authorization_declined" => return Err(anyhow!(tr!("Connexion refusée sur la page Microsoft."))),
            "expired_token" => return Err(anyhow!(tr!("Le code a expiré. Recommencez la connexion."))),
            e => {
                let d = j["error_description"].as_str().map(String::from).unwrap_or_else(|| if e.is_empty() { status.to_string() } else { e.to_string() });
                return Err(anyhow!(tr!("Erreur Microsoft : {0}", d)));
            }
        }
    }
    Err(anyhow!(tr!("Le code a expiré. Recommencez la connexion.")))
}

pub async fn refresh_ms_token(client_id: &str, refresh_token: &str) -> Result<MsTokens> {
    let (ok, status, j) = form(&format!("{AUTHORITY}/token"), &[("grant_type", "refresh_token"), ("client_id", client_id), ("refresh_token", refresh_token), ("scope", SCOPE)]).await?;
    if !ok {
        let e = j["error"].as_str().map(String::from).unwrap_or_else(|| status.to_string());
        return Err(Reauth(tr!("Session Microsoft expirée, reconnectez-vous ({0}).", e)).into());
    }
    Ok(MsTokens {
        access_token: vstr(&j["access_token"]),
        refresh_token: j["refresh_token"].as_str().map(String::from).unwrap_or_else(|| refresh_token.to_string()),
        expires_at: now_ms() + j["expires_in"].as_u64().unwrap_or(3600) * 1000,
    })
}

fn xerr(code: &str) -> Option<String> {
    Some(match code {
        "2148916233" => tr!("Ce compte Microsoft n'a pas de profil Xbox. Connectez-vous une fois sur xbox.com ou minecraft.net pour le créer."),
        "2148916235" => tr!("Xbox Live n'est pas disponible dans le pays de ce compte."),
        "2148916236" | "2148916237" => tr!("Ce compte nécessite une vérification d'âge (Corée du Sud) sur xbox.com."),
        "2148916238" => tr!("Compte enfant : il doit être ajouté à une famille Microsoft par un adulte."),
        _ => return None,
    })
}

async fn json_post(url: &str, body: Value) -> Result<(bool, u16, Value)> {
    let o = Opts { method: Some("POST".into()), body: Some(body), headers: vec![("Accept".into(), "application/json".into())], retries: Some(2), ..Default::default() };
    let res = request(url, &o).await?;
    let (ok, status) = (res.status().is_success(), res.status().as_u16());
    let text = res.text().await.unwrap_or_default();
    let j = if text.is_empty() { json!({}) } else { serde_json::from_str(&text).unwrap_or(json!({ "raw": text })) };
    Ok((ok, status, j))
}

pub async fn minecraft_login(ms_access_token: &str) -> Result<McSession> {
    // 1) Xbox Live
    let (ok, status, xbl) = json_post(
        "https://user.auth.xboxlive.com/user/authenticate",
        json!({ "Properties": { "AuthMethod": "RPS", "SiteName": "user.auth.xboxlive.com", "RpsTicket": format!("d={ms_access_token}") }, "RelyingParty": "http://auth.xboxlive.com", "TokenType": "JWT" }),
    )
    .await?;
    if !ok {
        return Err(anyhow!(tr!("Authentification Xbox Live refusée (HTTP {0}).", status)));
    }
    let uhs = vstr(&xbl["DisplayClaims"]["xui"][0]["uhs"]);
    // 2) XSTS pour Minecraft Services
    let (ok, status, xsts) = json_post(
        "https://xsts.auth.xboxlive.com/xsts/authorize",
        json!({ "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbl["Token"]] }, "RelyingParty": "rp://api.minecraftservices.com/", "TokenType": "JWT" }),
    )
    .await?;
    if !ok {
        let code = match &xsts["XErr"] {
            Value::Number(n) => n.to_string(),
            Value::String(s) => s.clone(),
            _ => String::new(),
        };
        return Err(anyhow!(xerr(&code).unwrap_or_else(|| tr!("Autorisation Xbox refusée (HTTP {0}{1}).", status, if code.is_empty() { String::new() } else { tr!(", XErr {0}", code) }))));
    }
    // XUID pour la télémétrie du jeu (facultatif)
    let xuid = json_post(
        "https://xsts.auth.xboxlive.com/xsts/authorize",
        json!({ "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbl["Token"]] }, "RelyingParty": "http://xboxlive.com", "TokenType": "JWT" }),
    )
    .await
    .ok()
    .and_then(|(_, _, j)| j["DisplayClaims"]["xui"][0]["xid"].as_str().map(String::from));
    // 3) Minecraft
    let (ok, status, mc) = json_post("https://api.minecraftservices.com/authentication/login_with_xbox", json!({ "identityToken": format!("XBL3.0 x={uhs};{}", vstr(&xsts["Token"])) })).await?;
    if !ok {
        if status == 403 && regex::Regex::new(r"(?i)Invalid app registration").unwrap().is_match(&mc.to_string()) {
            return Err(anyhow!(format!(
                "{}{}",
                tr!("Microsoft a accepté votre connexion, mais l’application de Lithavo n’est pas encore autorisée par Microsoft à utiliser l’API Minecraft (« Invalid app registration »). "),
                tr!("Cela ne dépend pas de votre compte : l’éditeur de Lithavo doit faire valider son application (https://aka.ms/mce-reviewappid).")
            )));
        }
        return Err(anyhow!(tr!("Connexion à Minecraft refusée (HTTP {0}).", status)));
    }
    let access_token = vstr(&mc["access_token"]);
    let expires_at = now_ms() + mc["expires_in"].as_u64().filter(|x| *x > 0).unwrap_or(86400) * 1000;
    // 4) Profil (absent si le compte ne possède pas Minecraft Java)
    let pr = request("https://api.minecraftservices.com/minecraft/profile", &Opts::default().header("Authorization", format!("Bearer {access_token}"))).await?;
    if pr.status().as_u16() == 404 {
        return Err(anyhow!(tr!("Ce compte Microsoft ne possède pas Minecraft: Java Edition (ou n'a pas encore créé de pseudo).")));
    }
    if !pr.status().is_success() {
        return Err(anyhow!(tr!("Impossible de lire le profil Minecraft (HTTP {0}).", pr.status().as_u16())));
    }
    let profile = pr.json::<Value>().await?;
    Ok(McSession { access_token, expires_at, xuid, profile })
}
