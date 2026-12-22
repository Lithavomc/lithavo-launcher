//! Informations système, diagnostic de connexion, statistiques globales, place occupée, actualités Minecraft.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::sync::Mutex;

use crate::net::{cached_json, request, Opts, APP_VERSION};
use crate::settings::{recommend_memory, total_mem_mb};
use crate::tr;
use crate::util::*;

fn free_mem_mb() -> u64 {
    let Ok(mut s) = sysinfo::System::new() else { return 0 };
    s.refresh_memory();
    (s.available_memory() as f64 / 1048576.0).round() as u64
}

/// Ce qui fait tourner le launcher (page À propos). WebView2 est le composant de Windows qui affiche l'interface.
fn engine() -> String {
    let base = format!("Rust · Tauri {}", tauri::VERSION);
    match tauri::webview_version() {
        Ok(v) => format!("{base} · WebView2 {v}"),
        Err(_) => base,
    }
}

pub fn system_info() -> Value {
    let cpus = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    json!({
        "totalMemMB": total_mem_mb(),
        "freeMemMB": free_mem_mb(),
        "cpus": cpus,
        "cpuModel": crate::win::cpu_model(),
        "platform": "win32",
        "arch": crate::core::versions::arch(),
        "osRelease": crate::core::versions::os_release(),
        "appVersion": APP_VERSION,
        "engine": engine(),
        "dataDir": p::root().to_string_lossy(),
        "recommendedMemory": recommend_memory(None),
    })
}

async fn ping(url: &str) -> (bool, u64, Option<u16>, Option<String>) {
    let t = now_ms();
    match request(url, &Opts::default().method("GET").retries(0).timeout(8000)).await {
        Ok(res) => {
            let st = res.status().as_u16();
            (st < 500, now_ms() - t, Some(st), None)
        }
        Err(e) => (false, now_ms() - t, None, Some(e.to_string())),
    }
}

pub async fn run_diagnostics() -> Value {
    let mut checks = vec![];
    let endpoints: Vec<(&str, String, &str)> = vec![
        ("mojang", tr!("Serveurs Mojang (versions)"), "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"),
        ("assets", tr!("Ressources du jeu"), "https://resources.download.minecraft.net/"),
        ("libraries", tr!("Bibliothèques Minecraft"), "https://libraries.minecraft.net/"),
        ("modrinth", "API Modrinth".into(), "https://api.modrinth.com/v2/tag/loader"),
        ("fabric", "Fabric Meta".into(), "https://meta.fabricmc.net/v2/versions/loader"),
        ("forge", "Maven Forge".into(), "https://maven.minecraftforge.net/"),
        ("neoforge", "Maven NeoForge".into(), "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge"),
        ("microsoft", tr!("Connexion Microsoft"), "https://login.microsoftonline.com/consumers/v2.0/.well-known/openid-configuration"),
    ];
    let results = futures_util::future::join_all(endpoints.iter().map(|(_, _, u)| ping(u))).await;
    for ((id, label, _), (ok, ms, status, err)) in endpoints.iter().zip(results) {
        let detail = if ok {
            tr!("Joignable en {0} ms", ms)
        } else {
            let extra = match (err, status) {
                (Some(e), _) => format!(" : {e}"),
                (None, Some(s)) => tr!(" (HTTP {0})", s),
                _ => String::new(),
            };
            tr!("Injoignable{0}", extra)
        };
        checks.push(json!({ "id": id, "label": label, "status": if ok { if ms > 2500 { "warn" } else { "ok" } } else { "error" }, "detail": detail }));
    }

    // Espace disque
    if let Some(free) = crate::win::disk_free(&p::root()) {
        let gb = 1024u64.pow(3);
        checks.push(json!({
            "id": "disk", "label": tr!("Espace disque libre"),
            "status": if free < 2 * gb { "error" } else if free < 8 * gb { "warn" } else { "ok" },
            "detail": tr!("{0} disponibles sur le disque des données", format_bytes(free)),
        }));
    }

    // Droits d'écriture
    let f = p::root().join(format!(".write-test-{}", now_ms()));
    let root = p::root().to_string_lossy().to_string();
    match tokio::fs::write(&f, "ok").await {
        Ok(_) => {
            let _ = tokio::fs::remove_file(&f).await;
            checks.push(json!({ "id": "write", "label": tr!("Dossier de données"), "status": "ok", "detail": tr!("Accessible en écriture : {0}", root) }));
        }
        Err(e) => checks.push(json!({ "id": "write", "label": tr!("Dossier de données"), "status": "error", "detail": tr!("Écriture impossible : {0}", e) })),
    }

    // Mémoire
    let mem_max = crate::settings::get()["memoryMax"].as_u64().unwrap_or(0);
    let total = total_mem_mb();
    let rec = recommend_memory(Some(total));
    let rec_max = rec["max"].as_u64().unwrap_or(0);
    if mem_max > 0 && mem_max > rec_max {
        checks.push(json!({ "id": "ram", "label": tr!("Mémoire allouée"), "status": "warn", "detail": tr!("{0} Mo alloués pour {1} Mo de RAM : risque de ralentissements. Maximum conseillé : {2} Mo.", mem_max, total, rec_max) }));
    } else {
        let detail = if mem_max > 0 { tr!("{0} Mo (machine : {1} Mo)", mem_max, total) } else { tr!("Automatique ({0} Mo vanilla / {1} Mo moddé)", rec["vanilla"], rec["modded"]) };
        checks.push(json!({ "id": "ram", "label": tr!("Mémoire allouée"), "status": "ok", "detail": detail }));
    }

    // Java
    let javas = crate::core::java::detect_java().await;
    let detail = if javas.is_empty() {
        tr!("Aucune installation détectée : Lithavo télécharge automatiquement le Java adapté à chaque version.")
    } else {
        let list = javas.iter().map(|j| tr!("Java {0}{1}", j["major"], if truthy(&j["managed"]) { tr!(" (géré)") } else { String::new() })).collect::<Vec<_>>().join(", ");
        tr!("{0} installation(s) : {1}", javas.len(), list)
    };
    checks.push(json!({ "id": "java", "label": tr!("Java"), "status": "ok", "detail": detail }));

    // Comptes
    let accounts = crate::auth::accounts::list_accounts();
    let ms = crate::auth::msapp::ms_app_status();
    let enc = if crate::auth::accounts::encryption_available() { tr!("actif (DPAPI)") } else { tr!("indisponible") };
    checks.push(json!({
        "id": "accounts", "label": tr!("Comptes"), "status": if accounts.is_empty() { "warn" } else { "ok" },
        "detail": if accounts.is_empty() { tr!("Aucun compte configuré.") } else { tr!("{0} compte(s) · chiffrement des jetons {1}", accounts.len(), enc) },
    }));
    let detail = if !truthy(&ms["available"]) {
        tr!("Non activée dans cette version : aucun ID d’application Microsoft n’a été intégré à la construction (voir README › Distribuer Lithavo).")
    } else if truthy(&ms["overridden"]) {
        tr!("Activée, avec l’ID d’application saisi dans les paramètres.")
    } else {
        tr!("Activée (ID d’application intégré à cette version).")
    };
    checks.push(json!({ "id": "msclient", "label": tr!("Connexion Microsoft"), "status": if truthy(&ms["available"]) { "ok" } else { "warn" }, "detail": detail }));
    json!(checks)
}

static STATS_CACHE: Mutex<Option<(u64, Value)>> = Mutex::new(None);

pub async fn get_stats(with_storage: bool) -> Value {
    let list = crate::instances::list_instances().await;
    let num = |v: &Value| v.as_f64().unwrap_or(0.0);
    let total_play: f64 = list.iter().map(|i| num(&i["playTime"])).sum();
    let total_launches: f64 = list.iter().map(|i| num(&i["launchCount"])).sum();
    let most = list.iter().max_by(|a, b| num(&a["playTime"]).partial_cmp(&num(&b["playTime"])).unwrap_or(std::cmp::Ordering::Equal));
    let mut stats = json!({ "totalPlayTime": total_play, "totalLaunches": total_launches, "instances": list.len() });
    if let Some(m) = most.filter(|m| num(&m["playTime"]) > 0.0) {
        stats["mostPlayed"] = json!({ "id": m["id"], "name": m["name"], "playTime": m["playTime"] });
    }
    if with_storage {
        let cached = STATS_CACHE.lock().unwrap().clone().filter(|(t, v)| now_ms() - t < 60000 && v.get("storage").is_some());
        if let Some((_, v)) = cached {
            stats["storage"] = v["storage"].clone();
        } else {
            let dirs = [p::instances(), p::libraries(), p::assets(), p::runtimes(), p::cache(), p::versions()];
            let (instances, libraries, assets, runtimes, cache, versions) =
                tokio::join!(dir_size(&dirs[0]), dir_size(&dirs[1]), dir_size(&dirs[2]), dir_size(&dirs[3]), dir_size(&dirs[4]), dir_size(&dirs[5]));
            stats["storage"] = json!({
                "instances": instances, "libraries": libraries + versions, "assets": assets, "runtimes": runtimes, "cache": cache,
                "total": instances + libraries + versions + assets + runtimes + cache,
            });
            *STATS_CACHE.lock().unwrap() = Some((now_ms(), stats.clone()));
        }
    }
    stats
}

pub fn reset_storage_stats() {
    *STATS_CACHE.lock().unwrap() = None;
}

pub async fn clear_cache() -> Result<()> {
    for d in ["http", "installers", "modpacks", "argfiles", "forge-tmp"] {
        let dir = p::cache().join(d);
        if exists(&dir).await {
            tokio::fs::remove_dir_all(&dir).await?;
        }
    }
    if exists(&p::natives()).await {
        let _ = tokio::fs::remove_dir_all(p::natives()).await;
    }
    crate::net::clear_mem_cache();
    reset_storage_stats();
    Ok(())
}

const NEWS_BASE: &str = "https://launchercontent.mojang.com";

pub async fn get_news() -> Result<Value> {
    let r = cached_json(&format!("{NEWS_BASE}/v2/javaPatchNotes.json"), 3600 * 1000, &Opts::default(), true).await?;
    let items: Vec<Value> = r["entries"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .take(12)
        .map(|e| {
            json!({
                "title": e["title"], "version": e["version"], "type": e["type"], "date": e["date"],
                "image": e["image"]["url"].as_str().map(|u| format!("{NEWS_BASE}{u}")),
                "summary": e["shortText"],
                "url": e["contentPath"].as_str().map(|p| format!("{NEWS_BASE}/v2/{p}")),
            })
        })
        .collect();
    Ok(json!(items))
}

pub async fn get_patch_note(url: &str) -> Result<Value> {
    if !url.starts_with(&format!("{NEWS_BASE}/")) {
        return Err(anyhow!(tr!("URL refusée")));
    }
    let r = cached_json(url, 24 * 3600 * 1000, &Opts::default(), true).await?;
    let body = r["body"].as_str().unwrap_or("");
    // src="/…" (pas src="//…") : adresse relative au site des actualités
    let re = regex::Regex::new(r#"src="/([^/])"#).unwrap();
    let body = re.replace_all(body, format!(r#"src="{NEWS_BASE}/$1"#).as_str()).into_owned();
    Ok(json!({ "title": r["title"], "body": body }))
}
