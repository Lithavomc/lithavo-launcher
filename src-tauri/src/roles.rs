//! Rôles Lithavo (administrateur, partenaire, bêta-testeur) et programme partenaire, côté launcher (API version 4).
//! Le rôle est donné par l'administrateur dans son logiciel ; le launcher le lit, ne l'envoie jamais. Les compteurs de
//! visites sont anonymes : un partenaire, un jour, une origine (jeu ou page Lithavo), aucun compte.
use anyhow::{anyhow, Result};
use base64::Engine;
use futures_util::future::{BoxFuture, FutureExt, Shared};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use crate::badge::{api_call, badge_api, code_of};
use crate::friends::social_call;
use crate::net::{cached_json, request, Opts};
use crate::role_state::{remember_role, role_of, RoleInfo};
use crate::tr;
use crate::util::*;

static SLUG: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$").unwrap());
static LOGO: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^direct/partenaires/[a-z0-9-]+-[0-9a-f]{10}\.png$").unwrap());
static BANNER: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^direct/partenaires/[a-z0-9-]+-banniere-[0-9a-f]{10}\.(?:jpg|png)$").unwrap());
static CODE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^[A-Z0-9]{3,16}$").unwrap());
static MODRINTH_ID: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^[A-Za-z0-9]{8}$").unwrap());
static GAME_VERSION: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^\d{1,2}\.\d{1,2}(?:\.\d{1,2})?$").unwrap());
static PARTNER_URL: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r#"^https://[0-9A-Za-z.-]{1,100}(?::\d{2,5})?(?:/[^\s<>"'\\]{0,200})?$"#).unwrap());
const LOADERS: [&str; 5] = ["vanilla", "fabric", "quilt", "forge", "neoforge"];
pub const PARTNER_LINK_KINDS: [&str; 7] = ["site", "discord", "youtube", "tiktok", "twitch", "x", "instagram"];

fn link_rule(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "site" => r"^https://",
        "discord" => r"^https://(?:www\.)?(?:discord\.gg|discord\.com/invite)/[A-Za-z0-9-]{2,40}/?$",
        "youtube" => r"^https://(?:www\.|m\.)?(?:youtube\.com|youtu\.be)/",
        "tiktok" => r"^https://(?:www\.)?tiktok\.com/",
        "twitch" => r"^https://(?:www\.)?twitch\.tv/",
        "x" => r"^https://(?:www\.)?(?:x|twitter)\.com/",
        "instagram" => r"^https://(?:www\.)?instagram\.com/",
        _ => return None,
    })
}

/// Adresse d'un lien, vérifiée selon son type (https, et le bon site pour Discord, YouTube…).
pub fn partner_link_ok(kind: &str, url: &str) -> bool {
    PARTNER_URL.is_match(url) && link_rule(kind).map(|r| regex::Regex::new(r).unwrap().is_match(url)).unwrap_or(false)
}

/// Liens d'une fiche, vérifiés un par un (l'ancien champ « website » devient un lien « site »).
pub fn clean_links(p: &Value) -> Vec<Value> {
    let raw: Vec<Value> = match (&p["links"], p["website"].as_str()) {
        (Value::Array(a), _) => a.clone(),
        (_, Some(w)) if !w.is_empty() => vec![json!({ "kind": "site", "url": w })],
        _ => vec![],
    };
    raw.into_iter()
        .filter(|l| {
            let (k, u) = (l["kind"].as_str().unwrap_or(""), l["url"].as_str());
            PARTNER_LINK_KINDS.contains(&k) && u.map(|u| partner_link_ok(k, u)).unwrap_or(false)
        })
        .take(6)
        .map(|l| json!({ "kind": l["kind"], "url": l["url"] }))
        .collect()
}

/// Jeu du bouton « Rejoindre », vérifié (sinon : aucun, le joueur choisit son instance).
pub fn clean_game(g: &Value) -> Option<Value> {
    let version = g["version"].as_str().filter(|v| GAME_VERSION.is_match(v))?;
    let loader = g["loader"].as_str().filter(|l| LOADERS.contains(l))?;
    let mut game = json!({ "version": version, "loader": loader });
    let pack = &g["pack"];
    if let (Some(pr), Some(ve), Some(ti)) = (pack["project"].as_str(), pack["version"].as_str(), pack["title"].as_str()) {
        if MODRINTH_ID.is_match(pr) && MODRINTH_ID.is_match(ve) {
            game["pack"] = json!({ "project": pr, "version": ve, "title": ti.chars().take(60).collect::<String>() });
        }
    }
    Some(game)
}

/// Dossier de l'API (sans index.php) : les fichiers « direct » y sont servis sans PHP.
fn api_base() -> String {
    let url = badge_api();
    let no_query = url.split(['?', '#']).next().unwrap_or("").to_string();
    match no_query.rfind('/') {
        Some(i) => no_query[..=i].to_string(),
        None => String::new(),
    }
}

fn text(v: &Value, max: usize) -> Value {
    v.as_str().map(|s| json!(s.chars().take(max).collect::<String>())).unwrap_or(Value::Null)
}

/// Liste publique des partenaires actifs, vérifiée champ par champ. fresh : relue tout de suite (page Partenaires) ;
/// sinon gardée dix minutes (liste Multijoueur du jeu).
pub async fn partners(fresh: bool) -> Result<Value> {
    if badge_api().is_empty() {
        return Ok(json!({ "partners": [], "bonus": 0 }));
    }
    let data = match cached_json(&format!("{}direct/partenaires.json", api_base()), if fresh { 0 } else { 10 * 60_000 }, &Opts::default(), false).await {
        Ok(d) => d,
        // hébergement où ce dossier n'est pas servi : même contenu par l'API
        Err(_) => api_call("partners", json!({}), 1).await?,
    };
    let list: Vec<Value> = data["partners"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter(|p| SLUG.is_match(p["slug"].as_str().unwrap_or("")) && p["name"].is_string() && p["address"].is_string())
        .map(|p| {
            let mut v = json!({
                "slug": p["slug"], "name": text(&p["name"], 48), "address": text(&p["address"], 255),
                "links": clean_links(p),
            });
            for (k, max) in [("version", 40), ("description", 1500)] {
                if p[k].is_string() {
                    v[k] = text(&p[k], max);
                }
            }
            if let Some(g) = clean_game(&p["game"]) {
                v["game"] = g;
            }
            if let Some(c) = p["code"].as_str().filter(|c| CODE.is_match(c)) {
                v["code"] = json!(c);
            }
            if let Some(l) = p["logo"].as_str().filter(|l| LOGO.is_match(l)) {
                v["logo"] = json!(l);
            }
            if let Some(b) = p["banner"].as_str().filter(|b| BANNER.is_match(b)) {
                v["banner"] = json!(b);
            }
            v
        })
        .collect();
    let bonus = data["bonus"].as_f64().unwrap_or(0.0).clamp(0.0, 10_000.0);
    Ok(json!({ "partners": list, "bonus": bonus }))
}

type ImgFut = Shared<BoxFuture<'static, String>>;
static IMAGES: LazyLock<Mutex<HashMap<String, ImgFut>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
const PNG_SIG: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/// Image d'un partenaire en data: (le nom du fichier contient son empreinte : il ne change jamais).
async fn partner_image(path: Option<&str>, banner: bool) -> String {
    let Some(path) = path.filter(|p| if banner { BANNER.is_match(p) } else { LOGO.is_match(p) }) else { return String::new() };
    let key = path.to_string();
    let fut = {
        let mut m = IMAGES.lock().unwrap();
        m.entry(key.clone())
            .or_insert_with(|| {
                let url = format!("{}{}", api_base(), key);
                let key = key.clone();
                async move {
                    let r: Result<String> = async {
                        let res = request(&url, &Opts::default().timeout(if banner { 15000 } else { 10000 }).retries(1)).await?;
                        let ok = res.status().is_success();
                        let b = res.bytes().await?.to_vec();
                        let png = b.starts_with(if banner { &PNG_SIG[..4] } else { &PNG_SIG[..] });
                        let jpeg = banner && b.len() > 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff;
                        let max = if banner { 1_600_000 } else { 300_000 };
                        if ok && b.len() <= max && (png || jpeg) {
                            Ok(format!("data:image/{};base64,{}", if png { "png" } else { "jpeg" }, base64::engine::general_purpose::STANDARD.encode(&b)))
                        } else {
                            Ok(String::new())
                        }
                    }
                    .await;
                    let v = r.unwrap_or_default();
                    if v.is_empty() {
                        IMAGES.lock().unwrap().remove(&key);
                    }
                    v
                }
                .boxed()
                .shared()
            })
            .clone()
    };
    fut.await
}

pub async fn partner_logo(logo: Option<&str>) -> String {
    partner_image(logo, false).await
}

pub async fn partner_banner(banner: Option<&str>) -> String {
    partner_image(banner, true).await
}

/// Liste des partenaires avec leurs logos et bannières, pour l'interface.
pub async fn partners_view(fresh: bool) -> Result<Value> {
    let r = partners(fresh).await?;
    let mut out = vec![];
    for p in r["partners"].as_array().cloned().unwrap_or_default() {
        let mut v = p.clone();
        v["logo"] = json!(partner_logo(p["logo"].as_str()).await);
        v["banner"] = json!(partner_banner(p["banner"].as_str()).await);
        out.push(v);
    }
    Ok(json!({ "bonus": r["bonus"], "partners": out }))
}

/// Fiche d'un partenaire envoyée au serveur : seuls les champs connus, vérifiés comme le fera l'API.
fn sheet_body(sheet: &Value) -> Value {
    let t = |v: &Value, max: usize| v.as_str().map(|s| s.trim().chars().take(max).collect::<String>()).unwrap_or_default();
    let links: Vec<Value> = sheet["links"]
        .as_array()
        .map(|a| a.iter().map(|l| json!({ "kind": t(&l["kind"], 16), "url": t(&l["url"], 320) })).filter(|l| !l["url"].as_str().unwrap_or("").is_empty()).collect())
        .unwrap_or_default();
    json!({
        "name": t(&sheet["name"], 40),
        "address": t(&sheet["address"], 100).to_lowercase(),
        "description": t(&sheet["description"], 1500),
        "version": t(&sheet["version"], 40),
        "links": links,
        "game": if sheet["game"].is_object() { clean_game(&sheet["game"]).unwrap_or(Value::Null) } else { Value::Null },
    })
}

/// Image envoyée par un partenaire : lue sur le disque, taille et format vérifiés avant l'envoi.
async fn image_file(file: &str, max: usize, kinds: &[&str], message: String) -> Result<String> {
    let b = tokio::fs::read(file).await?;
    let kind = if b.starts_with(&PNG_SIG) {
        "png"
    } else if b.len() > 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff {
        "jpeg"
    } else if b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        "webp"
    } else {
        ""
    };
    if b.len() > max || !kinds.contains(&kind) {
        return Err(anyhow!(message));
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(&b))
}

/// Fiche du partenaire connecté : lecture, proposition de changements (validés ensuite par l'équipe), annulation.
pub async fn my_sheet(action: &str, sheet: &Value, logo_path: &str, banner_path: &str) -> Result<Value> {
    let mut body = json!({ "do": action });
    if action == "save" {
        body["sheet"] = sheet_body(sheet);
        if !logo_path.is_empty() {
            body["logo"] = json!(image_file(logo_path, 300_000, &["png"], tr!("Le logo doit être une image PNG de 300 Ko au plus.")).await?);
        }
        if !banner_path.is_empty() {
            body["banner"] = json!(image_file(banner_path, 1_500_000, &["png", "jpeg", "webp"], tr!("La bannière doit être une image PNG, JPEG ou WebP de 1,5 Mo au plus.")).await?);
        }
    }
    match social_call("partner", body, None).await {
        Ok(r) => {
            let sheet_of = |x: &Value| -> Value {
                if x.is_null() || x == &Value::Bool(false) {
                    return Value::Null;
                }
                let mut s = sheet_body(x);
                s["game"] = clean_game(&x["game"]).unwrap_or(Value::Null);
                s["links"] = json!(clean_links(x));
                s
            };
            let mut out = r.clone();
            let sh = sheet_of(&r["sheet"]);
            out["sheet"] = if sh.is_null() { sheet_body(&json!({})) } else { sh };
            out["draft"] = sheet_of(&r["draft"]);
            out["published"] = json!(truthy(&r["published"]));
            out["note"] = json!(r["note"].as_str().map(|s| s.chars().take(300).collect::<String>()).unwrap_or_default());
            let site_ok = regex::Regex::new(r"^https?://[0-9A-Za-z.:-]+$").unwrap();
            out["site"] = json!(r["site"].as_str().filter(|s| site_ok.is_match(s)).unwrap_or("https://lithavomc.fr"));
            out["logo"] = json!(partner_logo(r["logo"].as_str()).await);
            out["banner"] = json!(partner_banner(r["banner"].as_str()).await);
            Ok(out)
        }
        Err(e) => {
            let msg = match code_of(&e).as_str() {
                "no_sheet" => tr!("Votre fiche n’existe pas encore : réessayez dans un instant."),
                "no_access" => tr!("Cet espace est réservé aux partenaires Lithavo."),
                "invalid_sheet" => tr!("Vérifiez la fiche : nom de 2 à 40 caractères, adresse du serveur, description de 1 500 caractères au plus."),
                "invalid_link" => tr!("Un lien n’est pas valable : il doit commencer par https:// et correspondre à son type (une invitation discord.gg pour Discord, par exemple)."),
                "invalid_game" => tr!("Le jeu du bouton « Rejoindre » n’est pas valable : choisissez une version et un loader, ou retirez-le."),
                "invalid_logo" => tr!("Le logo doit être une image PNG carrée, de 32 à 1024 pixels de côté."),
                "invalid_banner" => tr!("La bannière doit être large (2 à 5 fois plus large que haute), de 600 à 3000 pixels de large, en PNG, JPEG ou WebP."),
                _ => return Err(e),
            };
            Err(anyhow!(msg))
        }
    }
}

/// Signalements envoyés par le compte actif, et leur état (nouveau, vu, corrigé, rejeté).
pub async fn my_reports() -> Result<Value> {
    let r = social_call("reports", json!({}), None).await?;
    let list: Vec<Value> = r["reports"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter(|x| x["id"].is_i64() || x["id"].is_u64())
        .take(20)
        .map(|x| {
            let st = x["status"].as_i64().filter(|s| (0..=3).contains(s)).unwrap_or(0);
            json!({
                "id": x["id"], "created": x["created"].as_f64().unwrap_or(0.0),
                "excerpt": x["excerpt"].as_str().map(|s| s.chars().take(160).collect::<String>()).unwrap_or_default(),
                "status": st, "statusAt": x["statusAt"].as_f64().unwrap_or(0.0),
            })
        })
        .collect();
    Ok(json!(list))
}

/// Enregistre la réponse « me » de l'API pour un compte.
pub fn remember_me(id: &str, r: &Value) -> RoleInfo {
    let role = r["role"].as_str().filter(|x| ["admin", "partner", "beta"].contains(x)).unwrap_or("");
    let partner = r["partner"].as_str().filter(|p| SLUG.is_match(p)).unwrap_or("");
    remember_role(id, role, partner, truthy(&r["redeemed"]));
    role_of(Some(id))
}

static READING: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(|| tokio::sync::Mutex::new(()));

/// Rôle du compte actif. Relu sur l'API au plus toutes les dix minutes (ou tout de suite avec fresh), seulement si le
/// joueur a laissé le badge activé. Sans réponse, le dernier rôle connu reste valable.
pub async fn my_role(fresh: bool) -> RoleInfo {
    let id = crate::settings::active_account_id();
    let known = role_of(Some(&id));
    let msa = crate::auth::accounts::get_account(&id).map(|a| a["type"] == "msa").unwrap_or(false);
    if id.is_empty() || badge_api().is_empty() || !crate::settings::get_bool("badge") || !msa {
        return known;
    }
    if !fresh && known.at > 0 && now_ms().saturating_sub(known.at) < 10 * 60_000 {
        return known;
    }
    let _g = READING.lock().await;
    // une lecture vient peut-être de se terminer pendant l'attente
    let again = role_of(Some(&id));
    if again.at > known.at {
        return again;
    }
    if let Ok(r) = social_call("me", json!({}), None).await {
        remember_me(&id, &r);
    }
    role_of(Some(&id))
}

/// Code partenaire : renvoie le bonus d'éclats à créditer et le nom du partenaire.
pub async fn redeem_code(code: &str) -> Result<(f64, String)> {
    let c = code.trim().to_uppercase();
    if !regex::Regex::new(r"^[A-Z0-9-]{3,16}$").unwrap().is_match(&c) {
        return Err(anyhow!(tr!("Un code partenaire fait de 3 à 16 lettres ou chiffres.")));
    }
    match social_call("redeem", json!({ "code": c }), None).await {
        Ok(r) => {
            tauri::async_runtime::spawn(async {
                my_role(true).await;
            });
            Ok((r["bonus"].as_f64().unwrap_or(0.0).clamp(0.0, 10_000.0), r["partner"].as_str().unwrap_or("").to_string()))
        }
        Err(e) => {
            let msg = match code_of(&e).as_str() {
                "unknown_code" => tr!("Ce code partenaire n’existe pas."),
                "own_code" => tr!("C’est votre propre code partenaire."),
                "already_redeemed" => tr!("Ce compte a déjà utilisé un code partenaire."),
                _ => return Err(e),
            };
            Err(anyhow!(msg))
        }
    }
}

/// Jetons masqués : les anciennes versions du jeu écrivent « (Session ID is token:…) » dans leur journal ; le jeton
/// Minecraft ne doit aller qu'à Mojang.
pub fn scrub_secrets(s: &str) -> String {
    static RES: LazyLock<Vec<(regex::Regex, &'static str)>> = LazyLock::new(|| {
        vec![
            (regex::Regex::new(r"token:[A-Za-z0-9._-]{8,}").unwrap(), "token:••••••"),
            (regex::Regex::new(r"(--accessToken[\s=]+)\S+").unwrap(), "${1}••••••"),
            (regex::Regex::new(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+").unwrap(), "••••••"),
            (regex::Regex::new(r#"(?i)((?:access|refresh)_?token["':=\s]+)[A-Za-z0-9._-]{12,}"#).unwrap(), "${1}••••••"),
        ]
    });
    let mut out = s.to_string();
    for (re, rep) in RES.iter() {
        out = re.replace_all(&out, *rep).into_owned();
    }
    out
}

/// Ce qui accompagnera un signalement : le joueur le relit (et peut l'enlever) avant d'envoyer.
pub async fn report_draft(instance_id: &str) -> Value {
    let sys = crate::system::system_info();
    let system = format!(
        "Lithavo {} · {} {} {} · {} cœurs, {} Go",
        sys["appVersion"].as_str().unwrap_or(""),
        sys["platform"].as_str().unwrap_or(""),
        sys["osRelease"].as_str().unwrap_or(""),
        sys["arch"].as_str().unwrap_or(""),
        sys["cpus"],
        (sys["totalMemMB"].as_f64().unwrap_or(0.0) / 1024.0).round()
    );
    let mut lines: Vec<String> = if instance_id.is_empty() {
        vec![]
    } else {
        crate::core::game::get_logs(instance_id).iter().map(|l| format!("[{}] {}", l.level, l.text)).collect()
    };
    let valid_id = !instance_id.is_empty() && !instance_id.contains(['/', '\\']) && instance_id != ".." && instance_id != ".";
    if valid_id && lines.is_empty() {
        // partie d'avant le redémarrage du launcher : le journal écrit par le jeu
        let file = p::instances().join(instance_id).join(".minecraft").join("logs").join("latest.log");
        if let Ok(b) = tokio::fs::read(&file).await {
            let start = b.len().saturating_sub(256 * 1024);
            lines = String::from_utf8_lossy(&b[start..]).split('\n').map(|l| l.trim_end_matches('\r').to_string()).filter(|l| !l.is_empty()).collect();
        }
    }
    // les 300 dernières lignes, sans le nom du dossier Windows de l'utilisateur (C:\Users\x, C:/Users/x, file:///…)
    let home = dirs::home_dir().map(|h| h.to_string_lossy().to_string()).unwrap_or_default();
    let pattern = home
        .split(['\\', '/'])
        .filter(|p| !p.is_empty())
        .map(|part| regex::escape(part).replace(' ', "(?: |%20)"))
        .collect::<Vec<_>>()
        .join(r"[\\/]+");
    let home_re = (!pattern.is_empty()).then(|| regex::Regex::new(&format!("(?i){pattern}")).ok()).flatten();
    let start = lines.len().saturating_sub(300);
    let mut log = lines[start..]
        .iter()
        .map(|l| scrub_secrets(&home_re.as_ref().map(|re| re.replace_all(l, "~").into_owned()).unwrap_or_else(|| l.clone())))
        .collect::<Vec<_>>()
        .join("\n");
    if log.len() > 200_000 {
        let mut cut = log.len() - 200_000;
        while !log.is_char_boundary(cut) {
            cut += 1;
        }
        log = log[cut..].to_string();
    }
    json!({ "version": sys["appVersion"], "system": system, "log": log })
}

/// Signalement de bug : exactement le texte et le journal que le joueur a relus.
pub async fn send_report(r: &Value) -> Result<()> {
    let text = r["text"].as_str().unwrap_or("").trim().to_string();
    if text.chars().count() < 5 {
        return Err(anyhow!(tr!("Décrivez le problème en quelques mots.")));
    }
    let clip = |s: String, max: usize| s.chars().take(max).collect::<String>();
    let body = json!({ "text": clip(scrub_secrets(&text), 4000), "log": clip(scrub_secrets(r["log"].as_str().unwrap_or("")), 262_144), "version": r["version"] });
    match social_call("report", body, None).await {
        Ok(_) => Ok(()),
        Err(e) => match code_of(&e).as_str() {
            "too_many_reports" => Err(anyhow!(tr!("Cinq signalements par jour au plus : réessayez demain."))),
            "no_access" => Err(anyhow!(tr!("Le signalement en un clic est réservé aux rôles Lithavo (bêta-testeurs, partenaires)."))),
            _ => Err(e),
        },
    }
}

// ------------------------------------------------------------------ visites anonymes

fn visits() -> std::path::PathBuf {
    p::root().join("partenaires-vus.json")
}

/// Compte une visite (au plus une par jour, par partenaire et par origine). Seul le jour local est gardé sur ce PC ;
/// l'API ne reçoit ni pseudo ni identifiant.
pub async fn count_visit(slug: &str, via: &str) {
    if badge_api().is_empty() || !SLUG.is_match(slug) {
        return;
    }
    let day = crate::playstats::day_key(now_ms() as f64);
    let mut seen: serde_json::Map<String, Value> = read_json_or(&visits(), serde_json::Map::new()).await;
    let k = format!("{slug}:{via}");
    if seen.get(&k).and_then(|v| v.as_str()) == Some(day.as_str()) {
        return;
    }
    let _ = api_call("visit", json!({ "slug": slug, "via": via }), 0).await;
    seen.insert(k, json!(day));
    seen.retain(|_, d| d.as_str() == Some(day.as_str()));
    let _ = tokio::fs::write(visits(), Value::Object(seen).to_string()).await;
}

/// Partie arrivée sur un serveur : visite « jeu » comptée si c'est celui d'un partenaire.
pub async fn on_game_server(server: &str) {
    let address = server.trim().to_lowercase();
    if address.is_empty() || badge_api().is_empty() {
        return;
    }
    let list = partners(false).await.ok().and_then(|r| r["partners"].as_array().cloned()).unwrap_or_default();
    let found = list.iter().find(|x| {
        let a = x["address"].as_str().unwrap_or("").to_lowercase();
        a == address || a == format!("{address}:25565") || format!("{a}:25565") == address
    });
    if let Some(p) = found {
        count_visit(p["slug"].as_str().unwrap_or(""), "game").await;
    }
}
