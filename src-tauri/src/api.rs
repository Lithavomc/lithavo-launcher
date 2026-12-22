//! Surface d'API exposée à l'interface : mêmes noms de méthodes que src/main/api.ts (un seul canal, méthodes
//! nommées). Les arguments arrivent tels que l'interface les envoie (JSON) et sont vérifiés ici.
use anyhow::{anyhow, Result};
use base64::Engine;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::auth::{accounts, msapp, skins};
use crate::content::{curseforge, history, importers, install, local, modcheck, modpack, modrinth, optimize, profiles, repair, security, servers, sharecode, worlds};
use crate::core::downloader::Verify;
use crate::core::{game, java, versions};
use crate::instances as inst;
use crate::tasks::{run_task, TaskOpts, Update};
use crate::tr;
use crate::util::*;
use crate::{badge, beta, cleanup, discord, friends, hud, loaders, menu, notify, overlay, partner_join, playstats, roles, settings, shop, shortcuts, system, tasks, updater};

/// Valeur renvoyée à l'interface.
fn j<T: Serialize>(x: T) -> Value {
    serde_json::to_value(x).unwrap_or(Value::Null)
}

fn path_of(v: &str) -> PathBuf {
    normalize(&absolute(Path::new(v)))
}

fn obj_arg(a: &[Value], i: usize) -> Map<String, Value> {
    a.get(i).and_then(|v| v.as_object()).cloned().unwrap_or_default()
}

fn val(a: &[Value], i: usize) -> Value {
    a.get(i).cloned().unwrap_or(Value::Null)
}

fn opt_str(a: &[Value], i: usize) -> Option<String> {
    a.get(i).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from)
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().map(|x| match x {
        Value::String(s) => s.clone(),
        v => v.to_string(),
    }).collect()
}

fn app() -> Result<&'static tauri::AppHandle> {
    crate::util::app().ok_or_else(|| anyhow!("application non prête"))
}

// ------------------------------------------------------------------ fenêtres de fichiers et liens

/// Ouvre un dossier ou un fichier avec le programme de Windows ; "" si tout va bien (comme shell.openPath).
fn open_path(p: &Path) -> String {
    use tauri_plugin_opener::OpenerExt;
    match app().and_then(|a| a.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(|e| anyhow!(e.to_string()))) {
        Ok(()) => String::new(),
        Err(e) => err_msg(&e),
    }
}

fn show_item(p: &Path) {
    use tauri_plugin_opener::OpenerExt;
    if let Ok(a) = app() {
        let _ = a.opener().reveal_item_in_dir(p);
    }
}

fn open_external(url: &str) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let ok = url.len() > 8 && (url[..7].eq_ignore_ascii_case("http://") || url[..8].eq_ignore_ascii_case("https://"));
    if !ok {
        return Err(anyhow!(tr!("Lien refusé")));
    }
    app()?.opener().open_url(url, None::<&str>).map_err(|e| anyhow!(e.to_string()))
}

fn dialog(opts: &Value) -> Result<tauri_plugin_dialog::FileDialogBuilder<tauri::Wry>> {
    use tauri_plugin_dialog::DialogExt;
    let mut d = app()?.dialog().file();
    if let Some(w) = crate::bridge::main_window() {
        d = d.set_parent(&w);
    }
    if let Some(t) = opts["title"].as_str() {
        d = d.set_title(t);
    }
    for f in opts["filters"].as_array().into_iter().flatten() {
        let exts = strings(&f["extensions"]);
        let refs: Vec<&str> = exts.iter().map(String::as_str).collect();
        d = d.add_filter(vstr(&f["name"]), &refs);
    }
    if let Some(dp) = opts["defaultPath"].as_str().filter(|s| !s.is_empty()) {
        let p = PathBuf::from(dp);
        if p.is_dir() {
            d = d.set_directory(p);
        } else {
            if let Some(dir) = p.parent().filter(|d| !d.as_os_str().is_empty()) {
                d = d.set_directory(dir);
            }
            if let Some(name) = p.file_name() {
                d = d.set_file_name(name.to_string_lossy());
            }
        }
    }
    Ok(d)
}

fn file_paths(list: Vec<tauri_plugin_dialog::FilePath>) -> Vec<String> {
    list.into_iter().filter_map(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect()
}

async fn pick_files(opts: Value) -> Result<Value> {
    let d = dialog(&opts)?;
    let multi = truthy(&opts["multi"]);
    let r = tokio::task::spawn_blocking(move || if multi { d.blocking_pick_files().map(file_paths) } else { d.blocking_pick_file().map(|f| file_paths(vec![f])) }).await?;
    Ok(json!(r.unwrap_or_default()))
}

async fn pick_folder(opts: Value) -> Result<Value> {
    let d = dialog(&opts)?;
    let r = tokio::task::spawn_blocking(move || d.blocking_pick_folder()).await?;
    Ok(r.and_then(|f| f.into_path().ok()).map(|p| json!(p.to_string_lossy())).unwrap_or(Value::Null))
}

async fn save_file(opts: Value) -> Result<Value> {
    let d = dialog(&opts)?;
    let r = tokio::task::spawn_blocking(move || d.blocking_save_file()).await?;
    Ok(r.and_then(|f| f.into_path().ok()).map(|p| json!(p.to_string_lossy())).unwrap_or(Value::Null))
}

/// Contenu d'un fichier choisi dans la fenêtre « Ouvrir » (champ de fichier d'une page) : 32 Mo au plus.
async fn read_file_for_page(p: &str) -> Result<Value> {
    let path = path_of(p);
    let meta = tokio::fs::metadata(&path).await?;
    if !meta.is_file() || meta.len() > 32 * 1024 * 1024 {
        return Err(anyhow!(tr!("Fichier trop volumineux ou illisible.")));
    }
    let data = tokio::fs::read(&path).await?;
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let ty = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "json" => "application/json",
        "zip" | "mrpack" => "application/zip",
        "txt" | "log" => "text/plain",
        _ => "application/octet-stream",
    };
    Ok(json!({ "base64": base64::engine::general_purpose::STANDARD.encode(data), "type": ty }))
}

// ------------------------------------------------------------------ instances : fichiers

async fn log_files(id: &str) -> Value {
    let gd = inst::game_dir_of(id);
    let mut out: Vec<Value> = vec![];
    for (sub, ty) in [("logs", "log"), ("crash-reports", "crash")] {
        let dir = gd.join(sub);
        let Ok(mut rd) = tokio::fs::read_dir(&dir).await else { continue };
        while let Ok(Some(e)) = rd.next_entry().await {
            let f = e.file_name().to_string_lossy().into_owned();
            if !(f.ends_with(".log") || f.ends_with(".txt") || f.ends_with(".gz")) {
                continue;
            }
            let Ok(st) = tokio::fs::metadata(dir.join(&f)).await else { continue };
            out.push(json!({ "rel": format!("{sub}/{f}"), "size": st.len(), "modified": mtime_ms(&st), "type": ty }));
        }
    }
    out.sort_by(|a, b| b["modified"].as_f64().unwrap_or(0.0).total_cmp(&a["modified"].as_f64().unwrap_or(0.0)));
    json!(out)
}

async fn read_log_file(id: &str, rel: &str) -> Result<Value> {
    let file = safe_join(&inst::game_dir_of(id), rel)?;
    let mut buf = tokio::fs::read(&file).await?;
    if file.to_string_lossy().ends_with(".gz") {
        use std::io::Read;
        let mut out = vec![];
        flate2::read::GzDecoder::new(&buf[..]).read_to_end(&mut out)?;
        buf = out;
    }
    let text = String::from_utf8_lossy(&buf).into_owned();
    // 3 millions d'unités UTF-16 au plus, en gardant la fin du journal
    let units: usize = text.chars().map(char::len_utf16).sum();
    if units <= 3_000_000 {
        return Ok(json!(text));
    }
    let mut skip = units - 3_000_000;
    let mut start = 0;
    for (i, c) in text.char_indices() {
        if skip == 0 {
            start = i;
            break;
        }
        skip = skip.saturating_sub(c.len_utf16());
        start = i + c.len_utf8();
    }
    Ok(json!(text[start..]))
}

async fn security_scan_all() -> Result<Value> {
    run_task(&tr!("Analyse de sécurité (PC et mods)"), TaskOpts { cancellable: Some(true), ..Default::default() }, |task| async move {
        let t0 = now_ms();
        task.detail(tr!("Recherche de traces d’infection sur le PC"));
        let system = security::scan_system().await;
        let mut files: Vec<PathBuf> = vec![];
        let mut owner: std::collections::HashMap<PathBuf, String> = std::collections::HashMap::new();
        for i in inst::list_instances().await {
            let dir = inst::game_dir_of(vget(&i, "id")).join("mods");
            let Ok(mut rd) = tokio::fs::read_dir(&dir).await else { continue };
            while let Ok(Some(e)) = rd.next_entry().await {
                let n = e.file_name().to_string_lossy().to_lowercase();
                if n.ends_with(".jar") || n.ends_with(".jar.disabled") {
                    let full = dir.join(e.file_name());
                    owner.insert(full.clone(), vstr(&i["name"]));
                    files.push(full);
                }
            }
        }
        let t = task.clone();
        let progress: security::ScanProgress = Arc::new(move |done: usize, total: usize, _f: &str| {
            t.update(Update { detail: Some(tr!("Analyse des mods ({0}/{1})", done, total)), progress: Some(done as f64 / total.max(1) as f64), ..Default::default() });
        });
        let count = files.len();
        let (findings, classes) = security::scan_jars(files, Some(progress), Some(task.token().clone())).await;
        task.check()?;
        let named: Vec<Value> = findings
            .into_iter()
            .map(|mut f| {
                let target = PathBuf::from(vstr(&f["target"]));
                if let Some(o) = owner.get(&target) {
                    f["target"] = json!(format!("{o} › {}", target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()));
                }
                f
            })
            .collect();
        Ok(json!({ "system": system, "mods": named, "files": count, "classes": classes, "durationMs": now_ms() - t0 }))
    })
    .await
}

async fn check_mods(id: &str) -> Result<Value> {
    let name = inst::get_config(id)?.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let id = id.to_string();
    run_task(&tr!("Vérification des mods ({0})", name), TaskOpts { instance_id: Some(id.clone()), cancellable: Some(true) }, move |task| async move {
        let t = task.clone();
        let on_detail: modcheck::DetailFn = Arc::new(move |d: &str| t.detail(d.to_string()));
        modcheck::check_instance_mods(&id, Some(on_detail), Some(task.token().clone())).await
    })
    .await
}

async fn java_runtimes() -> Value {
    let mut out = vec![];
    let Ok(mut rd) = tokio::fs::read_dir(p::runtimes()).await else { return json!(out) };
    let mut comps = vec![];
    while let Ok(Some(e)) = rd.next_entry().await {
        comps.push(e.file_name().to_string_lossy().into_owned());
    }
    comps.sort();
    for comp in comps {
        let dir = p::runtimes().join(&comp);
        if !exists(&dir.join(".lithavo-runtime.json")).await {
            continue;
        }
        out.push(obj(vec![
            ("component", Some(json!(comp))),
            ("major", java::component_major(&comp).map(|m| json!(m))),
            ("version", java::runtime_version(&comp).await.map(Value::String)),
            ("size", Some(json!(dir_size(&dir).await))),
            ("path", Some(json!(dir.to_string_lossy()))),
        ]));
    }
    json!(out)
}

fn accent() -> String {
    settings::get_str("accent")
}

pub async fn call(method: &str, args: Vec<Value>) -> Result<Value> {
    let a = &args[..];
    let s = |i: usize| arg_str(a, i);
    Ok(match method {
        // ---------------------------------------------------------------- application
        "app.info" => system::system_info(),
        "app.openPath" => {
            let target = path_of(&s(0));
            let _ = tokio::fs::create_dir_all(&target).await;
            json!(open_path(&target))
        }
        "app.showItem" => {
            show_item(&path_of(&s(0)));
            Value::Null
        }
        "app.openExternal" => {
            open_external(&s(0))?;
            Value::Null
        }
        "app.pickFiles" => pick_files(val(a, 0)).await?,
        "app.pickFolder" => pick_folder(val(a, 0)).await?,
        "app.saveFile" => save_file(val(a, 0)).await?,
        "app.readFileForPage" => read_file_for_page(&s(0)).await?,
        "app.diagnostics" => system::run_diagnostics().await,
        "app.stats" => system::get_stats(arg_bool(a, 0)).await,
        "stats.play" => playstats::get_play_stats(30).await,
        "update.state" => updater::get_update_state().await,
        "update.check" => updater::check_for_update().await,
        "update.download" => updater::download_update().await?,
        "update.install" => {
            updater::install_update().await?;
            Value::Null
        }
        "update.setBeta" => {
            settings::set(json!({ "betaChannel": arg_bool(a, 0) })).await?;
            updater::on_update_settings_changed();
            updater::get_update_state().await
        }
        "update.setFeed" => {
            let u = s(0).trim().to_string();
            if let Some(err) = updater::validate_feed(&u) {
                return Err(anyhow!(err));
            }
            settings::set(json!({ "updateFeedUrl": u })).await?;
            updater::on_update_settings_changed();
            updater::get_update_state().await
        }
        "cleanup.plan" => cleanup::plan_cleanup().await?,
        "cleanup.run" => cleanup::run_cleanup(strings(&val(a, 0))).await?,
        "app.clearCache" => {
            system::clear_cache().await?;
            Value::Null
        }
        "app.news" => system::get_news().await?,
        "app.patchNote" => system::get_patch_note(&s(0)).await?,
        "app.paths" => json!({ "root": p::root(), "instances": p::instances(), "backups": p::backups(), "logs": p::logs() }),
        // préférences de l'interface Electron à reprendre (une seule fois, à la première ouverture de la version Tauri)
        "app.legacyStorage" => {
            let root = p::root();
            let tmp = p::cache().join("reprise-interface");
            Value::Object(tokio::task::spawn_blocking(move || crate::legacy::electron_local_storage(&root, &tmp)).await?)
        }

        // ---------------------------------------------------------------- paramètres
        "settings.get" => settings::get(),
        "settings.set" => settings::set(val(a, 0)).await?,
        "settings.memory" => settings::recommend_memory(None),

        // ---------------------------------------------------------------- écran titre et Menu Lithavo
        "menu.logoPreview" => {
            let (png, _) = menu::logo::render_logo(&accent(), true);
            json!(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
        }
        "cosmetics.preview" => crate::cosmetics::preview_textures(&val(a, 0)).await?,
        "shop.state" => shop::shop_state().await?,
        "shop.buy" => shop::buy_item(&s(0)).await?,
        "menu.preview" => {
            let theme = s(0);
            if theme == "vanilla" {
                Value::Null
            } else {
                json!(inst::file_url(&menu::pack::ensure_preview(&theme, &accent(), 160).await?, None))
            }
        }
        // bandeau à 360° de l'accueil : même thème que l'écran titre du jeu (Aurore si le panorama d'origine est gardé)
        "menu.homeBackground" => {
            let st = settings::get();
            if !truthy(&st["homePanorama"]) {
                Value::Null
            } else {
                let theme = match vget(&st, "menuTheme") {
                    "vanilla" | "" => "aurora".to_string(),
                    t => t.to_string(),
                };
                json!(inst::file_url(&menu::pack::ensure_preview(&theme, vget(&st, "accent"), 320).await?, None))
            }
        }
        "app.testNotification" => json!(notify::notify_with(
            &tr!("Notifications Lithavo"),
            &tr!("Les notifications fonctionnent : vous serez prévenu à la fin des installations longues et en cas de plantage."),
            true
        )),
        "overlay.open" => {
            hud::hide_huds();
            json!(overlay::open_overlay(&s(0)))
        }
        "instances.desktopShortcut" => json!(shortcuts::create_desktop_shortcut(&s(0)).await?),
        "app.jumpList" => json!(if arg_bool(a, 0) { shortcuts::update_jump_list().await? } else { shortcuts::jump_list_status() }),
        "servers.list" => servers::list_servers(&s(0)).await?,
        "servers.ping" => servers::ping_many(strings(&val(a, 0))).await,
        "servers.add" => servers::add_server(&s(0), &val(a, 1)).await?,
        "servers.edit" => servers::edit_server(&s(0), arg::<usize>(a, 1), &val(a, 2)).await?,
        "servers.remove" => servers::remove_server(&s(0), arg::<usize>(a, 1)).await?,
        "servers.move" => servers::move_server(&s(0), arg::<usize>(a, 1), arg::<usize>(a, 2)).await?,
        "discord.test" => discord::test_discord(&s(0)).await?,
        "discord.status" => discord::discord_status(),
        "badge.status" => badge::badge_status().await,

        // ---------------------------------------------------------------- amis et codes d'instance
        "friends.state" => friends::friends_state(),
        "friends.refresh" => {
            friends::refresh_friends().await;
            friends::friends_state()
        }
        "friends.enable" => {
            let show = match s(0).as_str() {
                "none" => "none",
                "playing" => "playing",
                _ => "server",
            };
            friends::enable_friends(show).await?
        }
        "friends.disable" => friends::disable_friends().await?,
        "friends.add" => friends::add_friend(&s(0)).await?,
        "friends.answer" => friends::answer_friend(&s(0), arg_bool(a, 1)).await?,
        "friends.remove" => friends::remove_friend(&s(0)).await?,
        "friends.skin" => j(friends::player_skin(&s(0)).await),

        // ---------------------------------------------------------------- rôles et partenaires
        "roles.me" => roles::my_role(arg_bool(a, 0)).await.to_json(),
        "beta.access" => beta::beta_access(arg_bool(a, 0)).await,
        "partners.list" => roles::partners_view(arg_bool(a, 0)).await?,
        "partners.redeem" => {
            let (bonus, partner) = roles::redeem_code(&s(0)).await?;
            let shop = shop::add_partner_bonus(bonus, &partner).await?;
            json!({ "bonus": bonus, "partner": partner, "shop": shop })
        }
        "partners.visit" => {
            roles::count_visit(&s(0), "lithavo").await;
            Value::Null
        }
        "partners.sheet" => {
            let action = match s(0).as_str() {
                "save" => "save",
                "cancel" => "cancel",
                _ => "",
            };
            roles::my_sheet(action, &val(a, 1), a.get(2).and_then(|v| v.as_str()).unwrap_or(""), a.get(3).and_then(|v| v.as_str()).unwrap_or("")).await?
        }
        "partners.joinState" => partner_join::join_state(&s(0)).await?,
        "partners.prepare" => partner_join::prepare_join(&s(0)).await?,
        "partners.takeJoin" => json!(partner_join::take_pending_join()),
        "reports.mine" => roles::my_reports().await?,
        "report.draft" => roles::report_draft(&s(0)).await,
        "report.send" => {
            let r = val(a, 0);
            let f = |k: &str| match &r[k] {
                Value::Null => String::new(),
                Value::String(x) => x.clone(),
                v => v.to_string(),
            };
            roles::send_report(&json!({ "text": f("text"), "log": f("log"), "version": f("version") })).await?;
            Value::Null
        }
        "share.preview" => sharecode::share_preview(&s(0)).await?,
        "share.create" => sharecode::share_create(&s(0)).await?,
        "share.list" => json!(sharecode::share_list(opt_str(a, 0).as_deref()).await?),
        "share.read" => sharecode::share_read(&s(0)).await?,
        "share.install" => sharecode::share_install(&s(0), opt_str(a, 1).as_deref()).await?,
        "overlay.close" => {
            overlay::close_overlay(opt_str(a, 0).as_deref());
            Value::Null
        }
        "overlay.context" => overlay::overlay_context(&s(0)).await?,
        "overlay.screenshots" => overlay::list_screenshots(&s(0)).await,
        "overlay.copyScreenshot" => json!(overlay::copy_screenshot(&s(0), &s(1)).await?),
        "overlay.trashScreenshot" => json!(overlay::trash_screenshot(&s(0), &s(1)).await?),
        "overlay.showScreenshot" => json!(overlay::show_screenshot(&s(0), &s(1))?),
        "overlay.chat" => overlay::chat_lines(&s(0)),
        "overlay.notes" => json!(overlay::read_notes(&s(0)).await),
        "overlay.saveNotes" => json!(overlay::write_notes(&s(0), &s(1)).await?),

        // ---------------------------------------------------------------- versions
        "versions.minecraft" => versions::get_manifest(arg_bool(a, 0)).await?,
        "versions.loaders" => json!(loaders::list_loader_versions(&s(0), &s(1)).await?),
        "versions.loaderGames" => j(loaders::loader_game_versions(&s(0)).await),

        // ---------------------------------------------------------------- instances
        "instances.list" => json!(inst::list_instances().await),
        "instances.get" => inst::get_instance(&s(0)).await?,
        "instances.create" => inst::create_instance(inst::CreateParams::from_value(&val(a, 0))).await?,
        "instances.update" => inst::update_instance(&s(0), obj_arg(a, 1)).await?,
        "instances.latestLoader" => inst::update_loader_to_latest(&s(0)).await?,
        "instances.delete" => {
            inst::delete_instance(&s(0)).await?;
            Value::Null
        }
        "instances.duplicate" => inst::duplicate_instance(&s(0)).await?,
        "instances.setIcon" => inst::set_instance_icon(&s(0), opt_str(a, 1)).await?,
        "instances.install" => {
            inst::install_instance(&s(0), Verify::from_str(&s(1))).await?;
            Value::Null
        }
        "instances.launch" => {
            let o = val(a, 1);
            let server = o["server"].as_str().filter(|x| !x.is_empty()).map(String::from);
            inst::launch_instance(&s(0), inst::LaunchOpts { server, account_id: None, force: truthy(&o["force"]) }).await?
        }
        "mods.check" => check_mods(&s(0)).await?,
        "mods.issues" => json!(repair::list(&s(0)).await),
        "mods.fixes" => repair::options(&s(0), &s(1)).await?,
        "mods.fix" => repair::apply(&s(0), &s(1), &val(a, 2)).await?,
        "mods.cancelFix" => {
            repair::cancel_pending(&s(0), &s(1)).await?;
            Value::Null
        }
        "mods.ignoreIssue" => {
            repair::ignore(&s(0), &s(1)).await?;
            Value::Null
        }
        "security.scanAll" => security_scan_all().await?,
        "instances.kill" => json!(game::kill_game(&s(0))),
        "instances.running" => json!(game::running_ids()),
        "instances.openFolder" => {
            let (id, sub) = (s(0), s(1));
            let base = if sub == "root" { inst::instance_dir(&id) } else { inst::game_dir_of(&id) };
            let target = if !sub.is_empty() && sub != "root" { safe_join(&base, &sub)? } else { base };
            tokio::fs::create_dir_all(&target).await?;
            json!(open_path(&target))
        }
        "instances.logs" => j(game::get_logs(&s(0))),
        "instances.clearLogs" => {
            game::clear_logs(&s(0));
            Value::Null
        }
        "instances.logFiles" => log_files(&s(0)).await,
        "instances.readLogFile" => read_log_file(&s(0), &s(1)).await?,
        "instances.memory" => {
            let id = s(0);
            let cfg = inst::get_config(&id)?;
            let mods = inst::count_mods(&id).await;
            let loader = cfg.get("loader").and_then(|v| v.as_str()).unwrap_or("vanilla");
            json!({ "auto": settings::auto_memory(loader, mods), "mods": mods, "recommended": settings::recommend_memory(None) })
        }
        "instances.size" => json!(dir_size(&inst::instance_dir(&s(0))).await),
        "instances.exportEntries" => json!(modpack::exportable_entries(&s(0)).await),
        "instances.export" => json!(modpack::export_instance(&s(0), &val(a, 1)).await?),
        "instances.import" => modpack::import_archive(&path_of(&s(0))).await?,

        // ---------------------------------------------------------------- contenu local
        "content.list" => json!(local::list_content(&s(0), &content_kind(&s(1))?, true).await?),
        "content.toggle" => {
            local::toggle_content(&s(0), &content_kind(&s(1))?, &file_name_arg(&s(2))?, arg_bool(a, 3)).await?;
            repair::changed(&s(0));
            Value::Null
        }
        "content.remove" => {
            local::remove_content(&s(0), &content_kind(&s(1))?, &strings(&val(a, 2))).await?;
            repair::changed(&s(0));
            Value::Null
        }
        "content.add" => {
            local::add_content_files(&s(0), &content_kind(&s(1))?, &strings(&val(a, 2))).await?;
            Value::Null
        }
        "content.checkUpdates" => json!(local::check_updates(&s(0), &content_kind(&s(1))?).await?),
        "content.update" => {
            let updates: Vec<Value> = val(a, 2).as_array().cloned().unwrap_or_default();
            for u in &updates {
                file_name_arg(vget(u, "fileName"))?;
            }
            let n = install::update_content(&s(0), &content_kind(&s(1))?, updates).await?;
            repair::changed(&s(0));
            json!(n)
        }
        "content.install" => install::install_content(&val(a, 0)).await?,
        "content.history" => json!(history::list(&s(0), &content_kind(&s(1))?).await),
        "content.undo" => {
            let r = history::undo(&s(0), &content_kind(&s(1))?, &s(2), &strings(&val(a, 3))).await?;
            repair::changed(&s(0));
            r
        }

        // ---------------------------------------------------------------- découverte
        "discover.search" => {
            let p = val(a, 0);
            if p["source"].as_str() == Some("curseforge") {
                curseforge::search(&p).await?
            } else {
                modrinth::search(&p).await?
            }
        }
        "discover.project" => {
            if s(0) == "curseforge" {
                curseforge::get_project(&s(1), &s(2)).await?
            } else {
                modrinth::get_project(&s(1)).await?
            }
        }
        "discover.versions" => {
            let (source, id, f) = (s(0), s(1), val(a, 2));
            let (loader, gv, ty) = (vget(&f, "loader"), vget(&f, "gameVersion"), vget(&f, "type"));
            if source == "curseforge" {
                json!(curseforge::get_files(&id, Some(gv).filter(|g| !g.is_empty()), Some(loader).filter(|l| !l.is_empty() && ty == "mod")).await?)
            } else {
                let loaders = if !loader.is_empty() && !ty.is_empty() && (ty == "mod" || ty == "modpack") { modrinth::compatible_loaders(loader, ty, Some(gv).filter(|g| !g.is_empty())) } else { vec![] };
                let gvs: Vec<String> = if gv.is_empty() { vec![] } else { vec![gv.to_string()] };
                json!(modrinth::get_versions(&id, &loaders, &gvs).await?)
            }
        }
        "discover.categories" => modrinth::get_categories().await?,
        "discover.hasCurseforge" => json!(curseforge::has_key()),

        // ---------------------------------------------------------------- modpacks
        "modpacks.installModrinth" => modpack::install_modrinth_pack(&s(0), &s(1), None).await?,
        "modpacks.update" => modpack::update_modpack(&s(0), opt_str(a, 1).as_deref()).await?,
        "modpacks.versions" => {
            let cfg = inst::get_config(&s(0))?;
            match cfg.get("modpack").and_then(|m| m["projectId"].as_str()).filter(|p| !p.is_empty()) {
                Some(pid) => json!(modrinth::get_versions(pid, &[], &[]).await?),
                None => json!([]),
            }
        }

        // ---------------------------------------------------------------- optimisation
        "optimize.suggest" => json!(optimize::suggest_selection(&s(0), "performance").await?),
        "selections.suggest" => json!(optimize::suggest_selection(&s(0), &s(1)).await?),
        "selections.install" => optimize::install_selection(&s(0), val(a, 1).as_array().cloned().unwrap_or_default()).await?,
        "optimize.install" => {
            let mut results = vec![];
            for it in val(a, 1).as_array().cloned().unwrap_or_default() {
                let req = json!({ "instanceId": s(0), "source": "modrinth", "projectId": it["projectId"], "versionId": it["versionId"], "type": "mod", "title": it["title"] });
                results.push(install::install_content(&req).await?);
            }
            json!(results)
        }

        // ---------------------------------------------------------------- import depuis d'autres launchers
        "import.detect" => json!(importers::detect_sources(importers::default_roots()).await),
        "import.scanFolder" => j(importers::scan_folder(&path_of(&s(0))).await?),
        "import.run" => importers::run_import(val(a, 0).as_array().cloned().unwrap_or_default()).await?,

        // ---------------------------------------------------------------- profils de mods
        "profiles.list" => profiles::list_profiles(&s(0)).await?,
        "profiles.save" => profiles::save_profile(&s(0), &s(1)).await?,
        "profiles.apply" => profiles::apply_profile(&s(0), &s(1), vget(&val(a, 2), "unknown")).await?,
        "profiles.delete" => profiles::delete_profile(&s(0), &s(1)).await?,
        "profiles.rename" => profiles::rename_profile(&s(0), &s(1), &s(2)).await?,

        // ---------------------------------------------------------------- mondes
        "worlds.list" => worlds::list_worlds(&s(0)).await?,
        "worlds.size" => json!(worlds::world_size(&s(0), &s(1)).await?),
        "worlds.backup" => json!(worlds::backup_world(&s(0), &s(1)).await?),
        "worlds.backups" => worlds::list_backups(&s(0)).await,
        "worlds.restore" => json!(worlds::restore_backup(&s(0), &s(1)).await?),
        "worlds.delete" => {
            worlds::delete_world(&s(0), &s(1)).await?;
            Value::Null
        }
        "worlds.openBackups" => {
            let dir = worlds::backups_dir(&s(0));
            tokio::fs::create_dir_all(&dir).await?;
            json!(open_path(&dir))
        }

        // ---------------------------------------------------------------- comptes
        "accounts.list" => json!(accounts::list_accounts()),
        "accounts.addOffline" => accounts::add_offline(&s(0)).await?,
        "accounts.remove" => {
            accounts::remove_account(&s(0)).await?;
            Value::Null
        }
        "accounts.setActive" => {
            accounts::set_active(&s(0)).await?;
            Value::Null
        }
        "accounts.msStatus" => msapp::ms_app_status(),
        "accounts.msStart" => accounts::start_microsoft_login().await?,
        "accounts.msCancel" => {
            accounts::cancel_microsoft_login();
            Value::Null
        }
        "accounts.refresh" => accounts::refresh_account(&s(0)).await?,

        // ---------------------------------------------------------------- skins et capes (API officielle)
        "skins.profile" => skins::get_skin_profile(&s(0)).await?,
        "skins.reset" => skins::reset_skin(&s(0)).await?,
        "skins.setCape" => skins::set_cape(&s(0), opt_str(a, 1)).await?,
        "skins.texture" => json!(skins::cached_texture(&s(0), if s(1) == "cape" { "cape" } else { "skin" }).await?),
        "skins.library" => json!(skins::list_skin_library().await),
        "skins.defaults" => json!(skins::list_default_skins().await),
        "skins.addFile" => skins::add_skin_file(&s(0)).await?,
        "skins.saveCurrent" => skins::save_current_skin(&s(0)).await?,
        "skins.update" => skins::update_skin_entry(&s(0), &val(a, 1)).await?,
        "skins.remove" => {
            skins::remove_skin_entry(&s(0)).await?;
            Value::Null
        }
        "skins.apply" => skins::apply_library_skin(&s(0), &s(1)).await?,

        // ---------------------------------------------------------------- Java
        "java.detect" => json!(java::detect_java().await),
        "java.probe" => j(java::probe_java_path(&s(0)).await),
        "java.runtimes" => java_runtimes().await,
        "java.removeRuntime" => {
            let dir = safe_join(&p::runtimes(), &s(0))?;
            if dir != normalize(&absolute(&p::runtimes())) {
                match tokio::fs::remove_dir_all(&dir).await {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                    _ => {}
                }
            }
            Value::Null
        }

        // ---------------------------------------------------------------- tâches
        "tasks.list" => j(tasks::list_tasks()),
        "tasks.cancel" => {
            tasks::cancel_task(&s(0));
            Value::Null
        }
        "tasks.clear" => {
            tasks::clear_finished_tasks();
            Value::Null
        }
        _ => return Err(anyhow!(tr!("Méthode inconnue : {0}", method))),
    })
}

/// Type de contenu accepté depuis l'interface.
fn content_kind(k: &str) -> Result<String> {
    match k {
        "mods" | "resourcepacks" | "shaderpacks" => Ok(k.to_string()),
        _ => Err(anyhow!(tr!("Type de contenu inconnu : {0}", k))),
    }
}

/// Nom de fichier simple (aucun dossier) venant de l'interface.
fn file_name_arg(f: &str) -> Result<String> {
    if f.is_empty() || f.contains('/') || f.contains('\\') || f == "." || f == ".." {
        return Err(anyhow!(tr!("Chemin refusé (hors du dossier) : {0}", f)));
    }
    Ok(f.to_string())
}
