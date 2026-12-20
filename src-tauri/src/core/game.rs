//! Parties en cours : processus Java, journaux en direct, arrêt, rapport de plantage et diagnostic.
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use tokio::io::AsyncReadExt;

use super::launch::{LogLine, LogParser};
use crate::tr;
use crate::util::{bus, now_ms};

struct Running {
    pid: Option<u32>,
    started_at: u64,
    killed: Arc<Mutex<bool>>,
}

static RUNNING: LazyLock<Mutex<HashMap<String, Running>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static LOGS: LazyLock<Mutex<HashMap<String, Vec<LogLine>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
const MAX_LINES: usize = 6000;

pub fn is_running(id: &str) -> bool {
    RUNNING.lock().unwrap().contains_key(id)
}

/// PID et heure de démarrage d'une partie en cours
pub fn game_info(id: &str) -> Option<(Option<u32>, u64)> {
    RUNNING.lock().unwrap().get(id).map(|r| (r.pid, r.started_at))
}

pub fn running_ids() -> Vec<String> {
    RUNNING.lock().unwrap().keys().cloned().collect()
}

pub fn get_logs(id: &str) -> Vec<LogLine> {
    LOGS.lock().unwrap().get(id).cloned().unwrap_or_default()
}

pub fn clear_logs(id: &str) {
    LOGS.lock().unwrap().insert(id.to_string(), vec![]);
}

pub fn push_lines(id: &str, lines: Vec<LogLine>) {
    if lines.is_empty() {
        return;
    }
    {
        let mut all = LOGS.lock().unwrap();
        let buf = all.entry(id.to_string()).or_default();
        buf.extend(lines.iter().cloned());
        if buf.len() > MAX_LINES {
            let n = buf.len() - MAX_LINES;
            buf.drain(0..n);
        }
    }
    bus::emit("game-log", json!({ "instanceId": id, "lines": lines }));
}

pub struct ExitInfo {
    pub code: Option<i32>,
    pub play_time: u64,
    pub crashed: bool,
    pub diagnosis: Vec<String>,
    pub crash_report: Option<PathBuf>,
}

pub struct StartOptions {
    pub instance_id: String,
    pub java: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub java_major: u32,
    pub header: Vec<String>,
    pub on_exit: Box<dyn FnOnce(ExitInfo) + Send>,
}

async fn pump<R: tokio::io::AsyncRead + Unpin>(mut r: R, id: String, is_err: bool, parser: Arc<Mutex<LogParser>>) {
    let mut buf = vec![0u8; 16384];
    let mut pending: Vec<u8> = vec![];
    loop {
        let n = match r.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        pending.extend_from_slice(&buf[..n]);
        // n'envoie que de l'UTF-8 complet (un caractère peut être coupé entre deux lectures)
        let valid = match std::str::from_utf8(&pending) {
            Ok(_) => pending.len(),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => pending.len(),
        };
        let text = String::from_utf8_lossy(&pending[..valid]).to_string();
        pending.drain(..valid);
        let lines = parser.lock().unwrap().feed(&text, is_err);
        super::modwatch::scan(&id, &lines);
        push_lines(&id, lines);
    }
}

pub fn start_game(o: StartOptions) -> std::io::Result<Option<u32>> {
    let id = o.instance_id.clone();
    LOGS.lock().unwrap().insert(id.clone(), vec![]);
    super::modwatch::start(&id, &o.cwd);
    push_lines(&id, o.header.iter().map(|t| LogLine::new("INFO", Some("Lithavo"), t.clone())).collect());
    // javaw.exe n'ouvre pas de console : on le préfère même si un java.exe a été choisi.
    let mut java = o.java.clone();
    if java.file_name().map(|n| n.to_string_lossy().eq_ignore_ascii_case("java.exe")).unwrap_or(false) {
        let w = java.with_file_name("javaw.exe");
        if w.exists() {
            java = w;
        }
    }
    // Pas de fenêtre masquée : LWJGL 2 (1.12.2 et avant) reprendrait la consigne « masqué » pour la fenêtre du jeu.
    let mut cmd = tokio::process::Command::new(&java);
    cmd.args(&o.args)
        .current_dir(&o.cwd)
        .env_remove("JAVA_TOOL_OPTIONS")
        .env_remove("_JAVA_OPTIONS")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let started_at = now_ms();
    let killed = Arc::new(Mutex::new(false));
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            super::modwatch::stop(&id);
            push_lines(&id, vec![LogLine::new("ERROR", Some("Lithavo"), tr!("Impossible de démarrer Java : {0}", e))]);
            let diagnosis = diagnose(&get_logs(&id), "", None, o.java_major);
            bus::emit("game-state", json!({ "instanceId": id, "running": false, "exitCode": null, "crashed": true, "diagnosis": diagnosis }));
            (o.on_exit)(ExitInfo { code: None, play_time: 0, crashed: true, diagnosis, crash_report: None });
            return Err(e);
        }
    };
    let pid = child.id();
    RUNNING.lock().unwrap().insert(id.clone(), Running { pid, started_at, killed: killed.clone() });
    let out_parser = Arc::new(Mutex::new(LogParser::default()));
    let err_parser = Arc::new(Mutex::new(LogParser::default()));
    let t_out = child.stdout.take().map(|s| tauri::async_runtime::spawn(pump(s, id.clone(), false, out_parser.clone())));
    let t_err = child.stderr.take().map(|s| tauri::async_runtime::spawn(pump(s, id.clone(), true, err_parser.clone())));
    bus::emit("game-state", json!({ "instanceId": id, "running": true, "pid": pid, "startedAt": started_at }));

    let cwd = o.cwd.clone();
    let java_major = o.java_major;
    let on_exit = o.on_exit;
    tauri::async_runtime::spawn(async move {
        let status = child.wait().await;
        if let Some(t) = t_out {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), t).await;
        }
        if let Some(t) = t_err {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), t).await;
        }
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        let mut rest = out_parser.lock().unwrap().flush();
        rest.extend(err_parser.lock().unwrap().flush());
        push_lines(&id, rest);
        let code = status.as_ref().ok().and_then(|s| s.code());
        if let Err(e) = &status {
            push_lines(&id, vec![LogLine::new("ERROR", Some("Lithavo"), tr!("Impossible de démarrer Java : {0}", e))]);
        }
        RUNNING.lock().unwrap().remove(&id);
        super::modwatch::stop(&id);
        let was_killed = *killed.lock().unwrap();
        let play_time = (now_ms().saturating_sub(started_at) + 500) / 1000;
        let crashed = !was_killed && (status.is_err() || code.map(|c| c != 0).unwrap_or(false));
        let mut diagnosis = vec![];
        let mut crash_report = None;
        if crashed {
            crash_report = find_crash_report(&cwd, started_at).await;
            let report = match &crash_report {
                Some(p) => tokio::fs::read(p).await.map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default(),
                None => String::new(),
            };
            diagnosis = diagnose(&get_logs(&id), &report, code, java_major);
        }
        let text = if was_killed {
            tr!("Jeu arrêté par l'utilisateur.")
        } else {
            tr!("Le jeu s'est fermé (code {0}) après {1} min.", code.map(|c| c.to_string()).unwrap_or_else(|| "—".into()), (play_time as f64 / 60.0).round())
        };
        push_lines(&id, vec![LogLine::new(if crashed { "ERROR" } else { "INFO" }, Some("Lithavo"), text)]);
        bus::emit(
            "game-state",
            json!({ "instanceId": id, "running": false, "exitCode": code, "crashed": crashed, "crashReport": crash_report, "diagnosis": diagnosis }),
        );
        on_exit(ExitInfo { code, play_time, crashed, diagnosis, crash_report });
    });
    Ok(pid)
}

pub fn kill_game(id: &str) -> bool {
    let all = RUNNING.lock().unwrap();
    let Some(r) = all.get(id) else { return false };
    *r.killed.lock().unwrap() = true;
    if let Some(pid) = r.pid {
        // Tue l'arbre de processus (le jeu peut lancer des sous-processus)
        let mut c = std::process::Command::new("taskkill");
        c.args(["/pid", &pid.to_string(), "/T", "/F"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
        let _ = c.spawn();
    }
    true
}

async fn find_crash_report(game_dir: &Path, since: u64) -> Option<PathBuf> {
    let dir = game_dir.join("crash-reports");
    let mut best: Option<(PathBuf, u64)> = None;
    if let Ok(mut rd) = tokio::fs::read_dir(&dir).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            if let Ok(m) = e.metadata().await {
                let t = crate::util::mtime_ms(&m) as u64;
                if t + 2000 >= since && best.as_ref().map(|b| t > b.1).unwrap_or(true) {
                    best = Some((e.path(), t));
                }
            }
        }
    }
    if let Some((p, _)) = best {
        return Some(p);
    }
    // Plantage natif de la JVM
    let re = regex::Regex::new(r"^hs_err_pid\d+\.log$").unwrap();
    if let Ok(mut rd) = tokio::fs::read_dir(game_dir).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            if !re.is_match(&e.file_name().to_string_lossy()) {
                continue;
            }
            if let Ok(m) = e.metadata().await {
                if crate::util::mtime_ms(&m) as u64 + 2000 >= since {
                    return Some(e.path());
                }
            }
        }
    }
    None
}

/// Analyse heuristique des causes de plantage les plus fréquentes.
pub fn diagnose(lines: &[LogLine], report: &str, code: Option<i32>, java_major: u32) -> Vec<String> {
    let start = lines.len().saturating_sub(1500);
    let text = format!("{}\n{report}", lines[start..].iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n"));
    let mut out: Vec<String> = vec![];
    let has = |re: &str| regex::Regex::new(re).map(|r| r.is_match(&text)).unwrap_or(false);
    if has(r"OutOfMemoryError|Java heap space|GC overhead limit") {
        out.push(tr!("Mémoire insuffisante : augmentez la RAM allouée à l’instance (Paramètres de l’instance › Java & mémoire)."));
    }
    if has(r"Could not reserve enough space|Invalid maximum heap size|Initial heap size set to a larger value") {
        out.push(tr!("La RAM demandée est trop élevée pour cette machine ou pour un Java 32 bits : diminuez-la."));
    }
    if has(r"UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime|requires Java \d+") {
        let need = regex::Regex::new(r"class file version (\d+)").unwrap().captures(&text).and_then(|c| c[1].parse::<i64>().ok()).map(|n| n - 44);
        let detail = need.map(|n| tr!(" (Java {0} requis, Java {1} utilisé)", n, java_major)).unwrap_or_default();
        out.push(tr!("Version de Java trop ancienne{0} : laissez Java sur « Automatique ».", detail));
    }
    if has(r"(?i)Incompatible mods found|Mod resolution failed|requires (?:version|any version)|Missing or unsupported mandatory dependencies|depends on .* which is missing") {
        let re = regex::Regex::new(r"(?i)(?:- Mod '[^']+' \([^)]+\) [^\n]+requires[^\n]+|Mod ID: '[^']+', Requested by: '[^']+'[^\n]*|requires (?:version|any version)[^\n]+)").unwrap();
        let mut deps: Vec<String> = vec![];
        for m in re.find_iter(&text) {
            if !deps.contains(&m.as_str().to_string()) {
                deps.push(m.as_str().to_string());
            }
        }
        let detail = if deps.is_empty() { ".".to_string() } else { tr!(" :\n{0}", format!("• {}", deps.into_iter().take(6).collect::<Vec<_>>().join("\n• "))) };
        out.push(tr!("Dépendances de mods manquantes ou incompatibles{0}", detail));
    }
    if has(r"Mixin apply (?:for mod \S+ )?failed|MixinApplyError|InvalidInjectionException|Mixin transformation of .* failed") {
        let m = regex::Regex::new(r"Mixin apply for mod (\S+) failed").unwrap().captures(&text).map(|c| c[1].to_string());
        out.push(tr!("Conflit de mods (Mixin){0} : retirez ou mettez à jour le mod concerné.", m.map(|x| tr!(" impliquant « {0} »", x)).unwrap_or_default()));
    }
    if has(r"(?i)contained no existing paths|Missing (?:minecraft|forge|neoforge) jar|libraries[\\/][^\n]*\(The system cannot find the (?:file|path) specified\)|NoSuchFileException: [^\n]*libraries") {
        out.push(tr!("Des fichiers du jeu ou du loader manquent : utilisez « Réparer » (menu ⋯ de l’instance) pour les retélécharger."));
    }
    if has(r"(?i)Found duplicate mods|Duplicate mods? found|DuplicateModsFoundException") {
        out.push(tr!("Des mods sont présents en double dans le dossier mods."));
    }
    if has(r"NoSuchMethodError|NoClassDefFoundError|ClassNotFoundException") && out.is_empty() {
        out.push(tr!("Un mod semble incompatible avec cette version de Minecraft ou du loader."));
    }
    if has(r"Pixel format not accelerated|WGL: The driver does not appear to support OpenGL|GLFW error 65542|OpenGL 3\.2|Failed to create window|ERROR_INVALID_VERSION_ARB") {
        out.push(tr!("Problème de pilote graphique / OpenGL : mettez à jour le pilote de votre carte graphique."));
    }
    // 0xC0000005 : violation d'accès (code -1073741819 signé, 3221225477 non signé)
    if has(r"EXCEPTION_ACCESS_VIOLATION|hs_err_pid") || code == Some(-1073741819) || code.map(|c| c as u32) == Some(3221225477) {
        out.push(tr!("Plantage natif (pilote graphique, overlay ou mod natif). Désactivez les overlays (Discord, GeForce) et mettez à jour vos pilotes."));
    }
    if has(r"(?i)Failed to load shader|ShaderPack") && has(r"(?i)iris|optifine") {
        out.push(tr!("Le pack de shaders a échoué : essayez un autre pack ou désactivez les shaders."));
    }
    if out.is_empty() && code != Some(0) {
        out.push(tr!("Le jeu s’est arrêté avec le code {0}. Consultez le rapport de plantage et les journaux ci-dessous.", code.map(|c| c.to_string()).unwrap_or_else(|| "null".into())));
    }
    out
}
