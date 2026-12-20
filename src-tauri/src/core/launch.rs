//! Ligne de commande du jeu (arguments de la version, profils JVM, fichier d'arguments) et lecture des journaux.
use anyhow::Result;
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use super::install::{extract_natives, prepare_legacy_assets, InstalledVersion};
use super::versions::{rules_allow, version_jar_path};
use crate::net::APP_VERSION;
use crate::util::{ensure_dir, now_ms, p};

#[derive(Clone, Debug)]
pub struct LaunchAuth {
    pub name: String,
    pub uuid: String,
    pub access_token: String,
    /// « msa » ou « legacy »
    pub user_type: String,
    pub xuid: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct Resolution {
    pub width: u32,
    pub height: u32,
    pub fullscreen: bool,
}

pub struct LaunchSpec<'a> {
    pub installed: &'a InstalledVersion,
    pub version_id: String,
    pub game_dir: PathBuf,
    pub java_path: PathBuf,
    pub java_major: u32,
    pub auth: LaunchAuth,
    pub memory_min: u64,
    pub memory_max: u64,
    pub jvm_profile: String,
    pub extra_jvm_args: Vec<String>,
    pub extra_game_args: Vec<String>,
    /// bibliothèques à ajouter à celles de la version
    pub extra_classpath: Vec<PathBuf>,
    pub resolution: Option<Resolution>,
    pub server: Option<String>,
}

pub struct LaunchCommand {
    pub java: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub display_args: Vec<String>,
}

/// Découpe une chaîne d'arguments en respectant les guillemets.
pub fn split_args(s: &str) -> Vec<String> {
    let re = regex::Regex::new(r#""([^"]*)"|'([^']*)'|(\S+)"#).unwrap();
    re.captures_iter(s).map(|m| m.get(1).or(m.get(2)).or(m.get(3)).map(|x| x.as_str().to_string()).unwrap_or_default()).collect()
}

fn flatten(args: &Value, features: &Map<String, Value>) -> Vec<String> {
    let mut out = vec![];
    for a in args.as_array().cloned().unwrap_or_default() {
        match &a {
            Value::String(s) => out.push(s.clone()),
            Value::Object(o) => {
                if rules_allow(o.get("rules"), features) {
                    match o.get("value") {
                        Some(Value::String(s)) => out.push(s.clone()),
                        Some(Value::Array(v)) => out.extend(v.iter().filter_map(|x| x.as_str().map(String::from))),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// Profils JVM : flags éprouvés, choisis selon la version de Java (pas de promesse de FPS).
pub fn profile_flags(profile: &str, java_major: u32, mem_max: u64) -> Vec<String> {
    let v: &[&str] = match profile {
        "none" => &[],
        "lowmem" => &["-XX:+UseG1GC", "-XX:MaxGCPauseMillis=100", "-XX:+UseStringDeduplication", "-XX:+DisableExplicitGC", "-XX:SoftRefLRUPolicyMSPerMB=25"],
        "performance" => {
            if java_major >= 21 && mem_max >= 4096 {
                if java_major >= 23 {
                    &["-XX:+UseZGC", "-XX:+DisableExplicitGC"]
                } else {
                    &["-XX:+UseZGC", "-XX:+ZGenerational", "-XX:+DisableExplicitGC"]
                }
            } else {
                &[
                    "-XX:+UnlockExperimentalVMOptions",
                    "-XX:+UseG1GC",
                    "-XX:G1NewSizePercent=30",
                    "-XX:G1MaxNewSizePercent=40",
                    "-XX:G1HeapRegionSize=8M",
                    "-XX:G1ReservePercent=20",
                    "-XX:MaxGCPauseMillis=37",
                    "-XX:+ParallelRefProcEnabled",
                    "-XX:+DisableExplicitGC",
                ]
            }
        }
        // Base identique au launcher officiel + deux réglages sûrs.
        _ => &[
            "-XX:+UnlockExperimentalVMOptions",
            "-XX:+UseG1GC",
            "-XX:G1NewSizePercent=20",
            "-XX:G1ReservePercent=20",
            "-XX:MaxGCPauseMillis=50",
            "-XX:G1HeapRegionSize=32M",
            "-XX:+ParallelRefProcEnabled",
            "-XX:+DisableExplicitGC",
        ],
    };
    v.iter().map(|s| s.to_string()).collect()
}

fn argfile_quote(a: &str) -> String {
    format!("\"{}\"", a.replace('\\', "\\\\").replace('"', "\\\""))
}

pub async fn build_launch_command(spec: &LaunchSpec<'_>) -> Result<LaunchCommand> {
    let installed = spec.installed;
    let json = &installed.json;
    ensure_dir(&spec.game_dir).await?;
    let natives_dir = extract_natives(&spec.version_id, &installed.libs).await?;
    let assets_root = prepare_legacy_assets(json, &spec.game_dir).await;

    let mut cp: Vec<String> = vec![];
    let mut seen = HashSet::new();
    for l in &installed.libs {
        if l.native {
            continue;
        }
        let s = l.path.to_string_lossy().to_string();
        if seen.insert(s.to_lowercase()) {
            cp.push(s);
        }
    }
    cp.extend(spec.extra_classpath.iter().map(|p| p.to_string_lossy().to_string()));
    cp.push(version_jar_path(&spec.version_id).to_string_lossy().to_string());
    let sep = ";";
    let classpath = cp.join(sep);

    let server = spec.server.as_ref().filter(|s| !s.is_empty()).map(|s| {
        let mut it = s.splitn(2, ':');
        let host = it.next().unwrap_or("").to_string();
        let port = it.next().filter(|x| !x.is_empty()).unwrap_or("25565").to_string();
        (host, port)
    });
    let has_quick_play = json["arguments"]["game"].to_string().contains("is_quick_play_multiplayer");
    let mut features = Map::new();
    features.insert("has_custom_resolution".into(), Value::Bool(spec.resolution.as_ref().map(|r| !r.fullscreen).unwrap_or(false)));
    features.insert("is_demo_user".into(), Value::Bool(false));
    features.insert("is_quick_play_multiplayer".into(), Value::Bool(server.is_some() && has_quick_play));

    let res_w = spec.resolution.as_ref().map(|r| r.width).filter(|w| *w > 0).unwrap_or(854).to_string();
    let res_h = spec.resolution.as_ref().map(|r| r.height).filter(|h| *h > 0).unwrap_or(480).to_string();
    let gd = spec.game_dir.to_string_lossy().to_string();
    let mut vars: HashMap<&str, String> = HashMap::new();
    vars.insert("auth_player_name", spec.auth.name.clone());
    vars.insert("version_name", spec.version_id.clone());
    vars.insert("game_directory", gd.clone());
    vars.insert("assets_root", p::assets().to_string_lossy().to_string());
    vars.insert("game_assets", assets_root.to_string_lossy().to_string());
    vars.insert("assets_index_name", json["assetIndex"]["id"].as_str().or_else(|| json["assets"].as_str()).unwrap_or("legacy").to_string());
    vars.insert("auth_uuid", spec.auth.uuid.clone());
    vars.insert("auth_access_token", spec.auth.access_token.clone());
    vars.insert("auth_session", format!("token:{}:{}", spec.auth.access_token, spec.auth.uuid));
    vars.insert("auth_xuid", spec.auth.xuid.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| "0".into()));
    vars.insert("clientid", "0".into());
    vars.insert("user_type", spec.auth.user_type.clone());
    vars.insert("user_properties", "{}".into());
    vars.insert("version_type", "Lithavo".into());
    vars.insert("resolution_width", res_w.clone());
    vars.insert("resolution_height", res_h.clone());
    vars.insert("natives_directory", natives_dir.to_string_lossy().to_string());
    vars.insert("launcher_name", "LithavoLauncher".into());
    vars.insert("launcher_version", APP_VERSION.into());
    vars.insert("classpath", classpath);
    vars.insert("classpath_separator", sep.into());
    vars.insert("library_directory", p::libraries().to_string_lossy().to_string());
    vars.insert("quickPlayMultiplayer", server.as_ref().map(|(h, p)| format!("{h}:{p}")).unwrap_or_default());
    vars.insert("quickPlayPath", spec.game_dir.join("quickPlay").join("log.json").to_string_lossy().to_string());
    let re = regex::Regex::new(r"\$\{([a-zA-Z0-9_]+)\}").unwrap();
    let subst = |s: &str| re.replace_all(s, |c: &regex::Captures| vars.get(&c[1]).cloned().unwrap_or_else(|| c[0].to_string())).to_string();

    let jvm_args = &json["arguments"]["jvm"];
    let mut jvm: Vec<String> = if jvm_args.as_array().map(|a| !a.is_empty()).unwrap_or(false) {
        flatten(jvm_args, &features)
    } else {
        vec![
            "-XX:HeapDumpPath=MojangTricksIntelDriversForPerformance_javaw.exe_minecraft.exe.heapdump".into(),
            "-Djava.library.path=${natives_directory}".into(),
            "-cp".into(),
            "${classpath}".into(),
        ]
    };
    // Certaines versions ne passent pas les natives via les arguments : on s'assure qu'ils y sont.
    if !jvm.iter().any(|a| a.contains("java.library.path")) {
        jvm.insert(0, "-Djava.library.path=${natives_directory}".into());
    }
    let game_args = &json["arguments"]["game"];
    let modern = game_args.as_array().map(|a| !a.is_empty()).unwrap_or(false);
    let mut game: Vec<String> = if modern { flatten(game_args, &features) } else { split_args(json["minecraftArguments"].as_str().unwrap_or("")) };
    if let Some(r) = &spec.resolution {
        if !modern && !r.fullscreen {
            game.extend(["--width".into(), res_w.clone(), "--height".into(), res_h.clone()]);
        }
        if r.fullscreen {
            game.push("--fullscreen".into());
        }
    }
    if let Some((h, port)) = &server {
        if !has_quick_play {
            game.extend(["--server".into(), h.clone(), "--port".into(), port.clone()]);
        }
    }
    let mut logging = vec![];
    let log = &json["logging"]["client"];
    if log["file"].is_object() {
        let cfg = p::assets().join("log_configs").join(log["file"]["id"].as_str().unwrap_or("client.xml"));
        logging.push(log["argument"].as_str().unwrap_or("").replace("${path}", &cfg.to_string_lossy()));
    }
    let xms = spec.memory_min.min(spec.memory_max).max(256);
    let mut args: Vec<String> = vec![format!("-Xms{xms}M"), format!("-Xmx{}M", spec.memory_max)];
    args.extend(profile_flags(&spec.jvm_profile, spec.java_major, spec.memory_max));
    let xm = regex::Regex::new(r"^-Xm[sx]").unwrap();
    args.extend(spec.extra_jvm_args.iter().filter(|a| !xm.is_match(a)).cloned());
    args.extend(logging);
    args.extend(jvm.iter().map(|a| subst(a)));
    args.push(json["mainClass"].as_str().unwrap_or("").to_string());
    args.extend(game.iter().map(|a| subst(a)));
    args.extend(spec.extra_game_args.iter().cloned());

    // Le jeton n'est jamais affiché dans les journaux.
    let token = &spec.auth.access_token;
    let display_args: Vec<String> = args
        .iter()
        .enumerate()
        .map(|(i, a)| {
            if i > 0 && args[i - 1] == "--accessToken" {
                "••••••".to_string()
            } else if token.len() >= 16 {
                a.replace(token.as_str(), "••••••")
            } else {
                a.clone()
            }
        })
        .collect();

    // Windows limite la ligne de commande à ~32k caractères : Java 9+ accepte un fichier d'arguments.
    let total: usize = args.iter().map(|a| a.len() + 3).sum::<usize>() + spec.java_path.to_string_lossy().len();
    if total > 30000 && spec.java_major >= 9 {
        let safe: String = spec.version_id.chars().map(|c| if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' }).collect();
        let argfile = p::cache().join("argfiles").join(format!("{safe}-{}.txt", now_ms()));
        ensure_dir(argfile.parent().unwrap()).await?;
        tokio::fs::write(&argfile, args.iter().map(|a| argfile_quote(a)).collect::<Vec<_>>().join("\n")).await?;
        // Java lit ce fichier au démarrage : on le supprime ensuite (il contient le jeton de session).
        let f = argfile.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
            let _ = tokio::fs::remove_file(f).await;
        });
        return Ok(LaunchCommand { java: spec.java_path.clone(), args: vec![format!("@{}", argfile.to_string_lossy())], cwd: spec.game_dir.clone(), display_args });
    }
    Ok(LaunchCommand { java: spec.java_path.clone(), args, cwd: spec.game_dir.clone(), display_args })
}

// ------------------------------------------------------------ lecture des logs

#[derive(Clone, Debug, Serialize)]
pub struct LogLine {
    pub t: u64,
    pub level: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread: Option<String>,
    pub text: String,
}

impl LogLine {
    pub fn new(level: &str, thread: Option<&str>, text: impl Into<String>) -> LogLine {
        LogLine { t: now_ms(), level: level.into(), thread: thread.map(String::from), text: text.into() }
    }
}

const LEVELS: [&str; 6] = ["INFO", "WARN", "ERROR", "DEBUG", "FATAL", "TRACE"];

fn unescape_xml(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

struct LogRes {
    level: regex::Regex,
    thread: regex::Regex,
    ts: regex::Regex,
    cdata: regex::Regex,
    msg: regex::Regex,
    thr: regex::Regex,
    plain: regex::Regex,
    err: regex::Regex,
}

static RES: std::sync::LazyLock<LogRes> = std::sync::LazyLock::new(|| LogRes {
    level: regex::Regex::new(r#"level="([A-Z]+)""#).unwrap(),
    thread: regex::Regex::new(r#"thread="([^"]*)""#).unwrap(),
    ts: regex::Regex::new(r#"timestamp="(\d+)""#).unwrap(),
    cdata: regex::Regex::new(r"(?s)<log4j:Message><!\[CDATA\[(.*?)\]\]></log4j:Message>").unwrap(),
    msg: regex::Regex::new(r"(?s)<log4j:Message>(.*?)</log4j:Message>").unwrap(),
    thr: regex::Regex::new(r"(?s)<log4j:Throwable><!\[CDATA\[(.*?)\]\]></log4j:Throwable>").unwrap(),
    plain: regex::Regex::new(r"^\[[^\]]*\]\s*\[([^\]]*?)/([A-Z]+)\]").unwrap(),
    err: regex::Regex::new(r"^\s+at |^Caused by:|Exception|Error:").unwrap(),
});

/// Analyse la sortie du jeu : événements XML log4j (configuration Mojang) ou texte brut.
#[derive(Default)]
pub struct LogParser {
    buf: String,
}

const END: &str = "</log4j:Event>";

impl LogParser {
    pub fn feed(&mut self, chunk: &str, is_err: bool) -> Vec<LogLine> {
        self.buf.push_str(chunk);
        let mut out = vec![];
        loop {
            let Some(start) = self.buf.find("<log4j:Event") else {
                if let Some(nl) = self.buf.rfind('\n') {
                    let text = self.buf[..nl].to_string();
                    self.plain(&text, &mut out, is_err);
                    self.buf = self.buf[nl + 1..].to_string();
                }
                break;
            };
            if start > 0 {
                let text = self.buf[..start].to_string();
                self.plain(&text, &mut out, is_err);
                self.buf = self.buf[start..].to_string();
                continue;
            }
            let Some(end) = self.buf.find(END) else {
                if self.buf.len() > 2_000_000 {
                    let text = std::mem::take(&mut self.buf);
                    self.plain(&text, &mut out, is_err);
                }
                break;
            };
            let ev = self.buf[..end + END.len()].to_string();
            self.buf = self.buf[end + END.len()..].to_string();
            let r = &*RES;
            let level = r.level.captures(&ev).map(|c| c[1].to_string()).unwrap_or_else(|| "INFO".into());
            let thread = unescape_xml(&r.thread.captures(&ev).map(|c| c[1].to_string()).unwrap_or_default());
            let ts = r.ts.captures(&ev).and_then(|c| c[1].parse::<u64>().ok()).filter(|t| *t > 0).unwrap_or_else(now_ms);
            let msg = r.cdata.captures(&ev).map(|c| c[1].to_string()).unwrap_or_else(|| unescape_xml(&r.msg.captures(&ev).map(|c| c[1].to_string()).unwrap_or_default()));
            let text = match r.thr.captures(&ev) {
                Some(t) => format!("{msg}\n{}", t[1].trim_end()),
                None => msg,
            };
            out.push(LogLine { t: ts, level: if LEVELS.contains(&level.as_str()) { level } else { "INFO".into() }, thread: Some(thread), text });
        }
        out
    }

    pub fn flush(&mut self) -> Vec<LogLine> {
        let mut out = vec![];
        let text = std::mem::take(&mut self.buf);
        if !text.trim().is_empty() {
            self.plain(&text, &mut out, false);
        }
        out
    }

    fn plain(&self, text: &str, out: &mut Vec<LogLine>, is_err: bool) {
        let r = &*RES;
        for raw in text.split('\n') {
            let line = raw.trim_end();
            if line.trim().is_empty() {
                continue;
            }
            let mut level = if is_err { "ERROR" } else { "RAW" }.to_string();
            let mut thread = None;
            match r.plain.captures(line) {
                Some(m) if LEVELS.contains(&&m[2]) => {
                    level = m[2].to_string();
                    thread = Some(m[1].to_string());
                }
                _ => {
                    if r.err.is_match(line) && is_err {
                        level = "ERROR".into();
                    } else if is_err {
                        level = "WARN".into();
                    }
                }
            }
            out.push(LogLine { t: now_ms(), level, thread, text: line.to_string() });
        }
    }
}
