// Réglages de distribution intégrés à la construction, comme scripts/build.mjs pour la version Electron :
// version (package.json), API Lithavo, adresse des mises à jour, ID d'application Microsoft et Discord
// (lithavo.config.json, remplaçables par les variables d'environnement LITHAVO_*).
use std::fs;

fn field(cfg: &str, key: &str) -> String {
    // lecture volontairement simple : "clé": "valeur" sur une ligne
    let pat = format!("\"{key}\"");
    cfg.lines()
        .find(|l| l.contains(&pat))
        .and_then(|l| l.split(':').skip(1).collect::<Vec<_>>().join(":").split('"').nth(1).map(String::from))
        .unwrap_or_default()
}

fn main() {
    println!("cargo:rerun-if-changed=../package.json");
    println!("cargo:rerun-if-changed=../lithavo.config.json");
    for k in ["LITHAVO_MS_CLIENT_ID", "LITHAVO_UPDATE_URL", "LITHAVO_API_URL", "LITHAVO_DISCORD_CLIENT_ID"] {
        println!("cargo:rerun-if-env-changed={k}");
    }
    let pkg = fs::read_to_string("../package.json").unwrap_or_default();
    let version = field(&pkg, "version");
    // Essais seulement : dans une version de développement, LITHAVO_VERSION_ESSAI remplace le numéro (par exemple pour
    // lancer une partie avec un compte hors ligne hors de la bêta fermée). Ignoré par la version optimisée.
    println!("cargo:rerun-if-env-changed=LITHAVO_VERSION_ESSAI");
    let version = match (std::env::var("PROFILE").as_deref(), std::env::var("LITHAVO_VERSION_ESSAI")) {
        (Ok("debug"), Ok(v)) if !v.trim().is_empty() => v.trim().to_string(),
        _ => version,
    };
    let cfg = fs::read_to_string("../lithavo.config.json").unwrap_or_default();
    let get = |env: &str, key: &str| std::env::var(env).unwrap_or_else(|_| field(&cfg, key)).trim().to_string();
    let api = get("LITHAVO_API_URL", "apiUrl");
    if !api.is_empty() && !api.starts_with("https://") {
        panic!("apiUrl invalide ({api}) : il faut une adresse en https://.");
    }
    println!("cargo:rustc-env=LITHAVO_VERSION={version}");
    println!("cargo:rustc-env=LITHAVO_API_URL={api}");
    println!("cargo:rustc-env=LITHAVO_UPDATE_URL={}", get("LITHAVO_UPDATE_URL", "updateUrl"));
    println!("cargo:rustc-env=LITHAVO_MS_CLIENT_ID={}", get("LITHAVO_MS_CLIENT_ID", "msClientId"));
    println!("cargo:rustc-env=LITHAVO_DISCORD_CLIENT_ID={}", get("LITHAVO_DISCORD_CLIENT_ID", "discordClientId"));
    tauri_build::build()
}
