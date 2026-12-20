//! Analyse de sécurité des mods et du PC : indicateurs publics du malware « fractureiser » (2023), tels que documentés
//! par l'enquête communautaire (github.com/fractureiser-investigation/fractureiser, docs/tech.md et docs/users.md).
//! Seuls des indicateurs documentés sont utilisés ; aucune heuristique ne qualifie un mod de « malveillant » sans l'un
//! d'eux. Les éléments simplement inhabituels sont signalés comme tels.
use anyhow::Result;
use serde_json::{json, Value};
use sha1::Digest;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use tokio_util::sync::CancellationToken;

use crate::content::zip::ZipRead;
use crate::tr;
use crate::util::*;

const SCAN_VERSION: u64 = 1;

fn known_hashes() -> Vec<(&'static str, String)> {
    vec![
        ("33677ca0e4c565b1f34baa74a79c09a3b690bf41", tr!("Skyblock Core (version infectée)")),
        ("2db855a7f40c015f8c9ca7cbab69e1f1aafa210b", tr!("Dungeonz (version infectée)")),
        ("284a4449e58868036b2bafdfb5a210fd0480ef4a", tr!("Haven Elytra (version infectée)")),
        ("0c6576bdc6d1b92d581c18f3a150905ad97fa080", tr!("Vault Integrations (version infectée)")),
        ("c55c3e9d6a4355f36b0710ab189d5131a290df26", tr!("AutoBroadcast (version infectée)")),
        ("32536577d5bb074abd493ad98dc12ccc86f30172", tr!("Museum Curator Advanced (version infectée)")),
        // Publiée dans la colonne SHA-1 mais de longueur SHA-256
        ("1d1aaccdc13244e980c0c024610ecc77ea2674a33a52129edf1bb4ce3b2cc2fc", tr!("Floating Damage (version infectée)")),
        ("a4b6385d1140c111549d95eab25cb51922eefba2", tr!("Display Entity Editor (version infectée)")),
        ("dc43c4685c3f47808ac207d1667cc1eb915b2d82", tr!("fractureiser, étape 1 (dl.jar)")),
        ("52d08736543a240b0cbbbf2da03691ae525bb119", tr!("fractureiser, étape 2 (lib.jar / libWebGL64.jar)")),
        ("6ec85c8112c25abe4a71998eb32480d266408863", tr!("fractureiser, étape 2 (première version)")),
        ("c2d0c87a1fe99e3c44a52c48d8bcf65a67b3e9a5", tr!("fractureiser, étape 3 (client.jar)")),
        ("e299bf5a025f5c3fff45d017c3c2f467fa599915", tr!("fractureiser, étape 3 (client.jar)")),
    ]
}

/// Serveurs de commande documentés.
const IOC_HOSTS: [&str; 6] = ["85.217.144.130", "107.189.3.101", "95.214.27.172", "files-8ie.pages.dev", "skyrage.de", "v2202209151437200088"];
static EXEC_RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?i)\.(exe|bat|cmd|ps1|vbs|scr|msi)$").unwrap());
static NESTED_RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?i)\.jar$").unwrap());

pub fn known_hash(sha1: &str, sha256: &str) -> Option<String> {
    let (a, b) = (sha1.to_lowercase(), sha256.to_lowercase());
    known_hashes().into_iter().find(|(h, _)| *h == a || *h == b).map(|(_, n)| n)
}

fn find(hay: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty() && hay.windows(needle.len()).any(|w| w == needle)
}

/// Chaînes construites octet par octet dans le bytecode (« new String(new byte[]{...}) ») : motif dup · indice ·
/// valeur · bastore répété. C'est ainsi que l'étape 0 cache ses chaînes.
pub fn byte_array_strings(code: &[u8]) -> Vec<String> {
    let mut out = vec![];
    let mut run: Vec<u8> = vec![];
    let mut last_end: isize = -1;
    let flush = |run: &mut Vec<u8>, out: &mut Vec<String>| {
        if run.len() >= 4 {
            out.push(run.iter().map(|b| *b as char).collect());
        }
        run.clear();
    };
    let at = |i: usize| code.get(i).copied().unwrap_or(0);
    let mut i = 0usize;
    while i + 4 < code.len() {
        if code[i] != 0x59 {
            i += 1;
            continue;
        }
        let mut p = i + 1;
        let ix = at(p);
        if (0x03..=0x08).contains(&ix) {
            p += 1;
        } else if ix == 0x10 {
            p += 2;
        } else if ix == 0x11 {
            p += 3;
        } else {
            i += 1;
            continue;
        }
        let vo = at(p);
        let value: u8 = if vo == 0x10 {
            p += 2;
            at(p - 1)
        } else if (0x02..=0x08).contains(&vo) {
            p += 1;
            vo.wrapping_sub(0x03)
        } else {
            i += 1;
            continue;
        };
        if at(p) != 0x54 {
            i += 1;
            continue;
        }
        if i as isize != last_end {
            flush(&mut run, &mut out);
        }
        run.push(value);
        last_end = (p + 1) as isize;
        i = p + 1;
    }
    flush(&mut run, &mut out);
    out
}

/// Analyse d'une classe : renvoie la raison si un indicateur est trouvé.
pub fn scan_class(data: &[u8]) -> Option<String> {
    for h in IOC_HOSTS {
        if find(data, h.as_bytes()) {
            return Some(tr!("adresse du serveur de commande « {0} »", h));
        }
    }
    if !find(data, &[0xbc, 0x08]) {
        return None;
    }
    let strs = byte_array_strings(data);
    if strs.is_empty() {
        return None;
    }
    for s in &strs {
        for h in IOC_HOSTS {
            if s.contains(h) {
                return Some(tr!("adresse « {0} » dissimulée dans le code", h));
            }
        }
    }
    // Le chargeur de l'étape 0 : « java.net.URLClassLoader » et « Utility » construits octet par octet
    if strs.iter().any(|s| s.contains("java.net.URLClassLoader")) && strs.iter().any(|s| s == "Utility") {
        return Some(tr!("chargeur de code distant dissimulé (signature de l’étape 0)"));
    }
    None
}

fn hashes(file: &Path) -> Result<(String, String)> {
    let mut f = std::fs::File::open(file)?;
    let mut h1 = sha1::Sha1::new();
    let mut h256 = sha2::Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h1.update(&buf[..n]);
        h256.update(&buf[..n]);
    }
    Ok((hex::encode(h1.finalize()), hex::encode(h256.finalize())))
}

fn scan_zip(z: &mut ZipRead, label: &str, depth: u32, findings: &mut Vec<Value>, classes: &mut u64) {
    for name in z.names() {
        if name.ends_with(".class") {
            let Some(data) = z.read_max(&name, 64 * 1024 * 1024) else { continue };
            *classes += 1;
            if let Some(why) = scan_class(&data) {
                findings.push(json!({ "level": "critical", "title": tr!("Code malveillant connu (fractureiser)"), "detail": format!("{label}{name} : {why}.") }));
            }
        } else if depth == 0 && NESTED_RE.is_match(&name) && (name.starts_with("META-INF/jars/") || name.starts_with("META-INF/jarjar/")) {
            let Some(buf) = z.read_max(&name, 256 * 1024 * 1024) else { continue };
            if let Ok(mut inner) = ZipRead::from_bytes(buf) {
                scan_zip(&mut inner, &format!("{label}{name} → "), depth + 1, findings, classes);
            }
        } else if EXEC_RE.is_match(&name) {
            findings.push(json!({
                "level": "warning", "title": tr!("Programme Windows inclus"),
                "detail": tr!("{0}{1} : inhabituel pour un mod, sans être forcément dangereux. Vérifiez que le mod provient d’une source fiable.", label, name),
            }));
        }
    }
}

/// Analyse complète d'un jar : (constats, classes lues, sha1).
pub fn scan_jar(file: &Path) -> Result<(Vec<Value>, u64, String)> {
    let (sha1, sha256) = hashes(file)?;
    let mut findings = vec![];
    if let Some(k) = known_hash(&sha1, &sha256) {
        findings.push(json!({ "level": "critical", "title": tr!("Fichier malveillant connu"), "detail": tr!("Empreinte identique à : {0}.", k) }));
    }
    let mut classes = 0;
    let mut z = ZipRead::open(file)?;
    scan_zip(&mut z, "", 0, &mut findings, &mut classes);
    Ok((findings, classes, sha1))
}

// ------------------------------------------------------------------ cache global (par empreinte)

fn cache_path() -> PathBuf {
    p::root().join("cache").join("security-scan.json")
}

static CACHE: LazyLock<Mutex<Option<(Value, bool)>>> = LazyLock::new(|| Mutex::new(None));

fn with_cache<R>(f: impl FnOnce(&mut Value, &mut bool) -> R) -> R {
    let mut g = CACHE.lock().unwrap();
    if g.is_none() {
        let c: Option<Value> = read_json_sync(&cache_path()).ok();
        let c = c.filter(|c: &Value| c["version"].as_u64() == Some(SCAN_VERSION)).unwrap_or_else(|| json!({ "version": SCAN_VERSION, "byFile": {}, "bySha1": {} }));
        *g = Some((c, false));
    }
    let (c, dirty) = g.as_mut().unwrap();
    f(c, dirty)
}

pub async fn save_scan_cache() {
    let data = {
        let mut g = CACHE.lock().unwrap();
        match g.as_mut() {
            Some((c, dirty)) if *dirty => {
                *dirty = false;
                Some(c.clone())
            }
            _ => None,
        }
    };
    if let Some(c) = data {
        let _ = write_json(&cache_path(), &c, false).await;
    }
}

/// Analyse (ou résultat en cache) d'un jar : (constats, classes).
pub fn scan_jar_cached(file: &Path) -> Result<(Vec<Value>, u64)> {
    let st = std::fs::metadata(file)?;
    let (size, mtime) = (st.len(), mtime_ms(&st));
    let key = file.to_string_lossy().to_string();
    let hit = with_cache(|c, _| {
        let f = &c["byFile"][&key];
        if f["size"].as_u64() == Some(size) && f["mtime"].as_f64() == Some(mtime) {
            let r = &c["bySha1"][f["sha1"].as_str().unwrap_or("")];
            if r.is_object() {
                return Some((r["findings"].as_array().cloned().unwrap_or_default(), r["classes"].as_u64().unwrap_or(0)));
            }
        }
        None
    });
    if let Some(h) = hit {
        return Ok(h);
    }
    let (findings, classes, sha1) = scan_jar(file)?;
    with_cache(|c, dirty| {
        c["byFile"][&key] = json!({ "size": size, "mtime": mtime, "sha1": sha1 });
        c["bySha1"][&sha1] = json!({ "findings": findings, "classes": classes });
        *dirty = true;
    });
    Ok((findings, classes))
}

pub type ScanProgress = Arc<dyn Fn(usize, usize, &str) + Send + Sync>;

/// Analyse d'une liste de jars (4 en parallèle) : (constats avec leur fichier, classes lues).
pub async fn scan_jars(files: Vec<PathBuf>, on_progress: Option<ScanProgress>, cancel: Option<CancellationToken>) -> (Vec<Value>, u64) {
    let total = files.len();
    let queue = Arc::new(Mutex::new(files.into_iter().collect::<std::collections::VecDeque<_>>()));
    let out = Arc::new(Mutex::new((vec![], 0u64, 0usize)));
    let mut workers = vec![];
    for _ in 0..total.min(4) {
        let (queue, out, on_progress, cancel) = (queue.clone(), out.clone(), on_progress.clone(), cancel.clone());
        workers.push(tokio::task::spawn_blocking(move || loop {
            if cancel.as_ref().map(|c| c.is_cancelled()).unwrap_or(false) {
                return;
            }
            let Some(f) = queue.lock().unwrap().pop_front() else { return };
            let r = scan_jar_cached(&f);
            let done = {
                let mut o = out.lock().unwrap();
                if let Ok((findings, classes)) = r {
                    o.1 += classes;
                    for mut x in findings {
                        x["target"] = json!(f.to_string_lossy());
                        o.0.push(x);
                    }
                }
                o.2 += 1;
                o.2
            };
            if let Some(cb) = &on_progress {
                cb(done, total, &f.to_string_lossy());
            }
        }));
    }
    for w in workers {
        let _ = w.await;
    }
    save_scan_cache().await;
    let o = out.lock().unwrap();
    (o.0.clone(), o.1)
}

// ------------------------------------------------------------------ analyse du PC (Windows)

fn describe_file(p: &Path) -> String {
    if !p.is_file() {
        return String::new();
    }
    match hashes(p).ok().and_then(|(a, b)| known_hash(&a, &b)) {
        Some(k) => tr!(" Empreinte identique à : {0}.", k),
        None => String::new(),
    }
}

fn run_quiet(cmd: &str, args: &[&str]) -> (i32, String) {
    let mut c = std::process::Command::new(cmd);
    c.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    match c.output() {
        Ok(o) => (o.status.code().unwrap_or(1), String::from_utf8_lossy(&o.stdout).to_string()),
        Err(_) => (1, String::new()),
    }
}

/// Recherche des traces d'infection documentées (étapes 1 à 3) sur ce PC. Lecture seule.
pub async fn scan_system() -> Value {
    tokio::task::spawn_blocking(|| {
        let mut out = vec![];
        let home = dirs::home_dir().unwrap_or_default();
        let local = std::env::var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|_| home.join("AppData").join("Local"));
        let roaming = std::env::var("APPDATA").map(PathBuf::from).unwrap_or_else(|_| home.join("AppData").join("Roaming"));
        let critical = |target: String, title: String, detail: String| json!({ "level": "critical", "title": title, "target": target, "detail": detail });
        // Dossier « Microsoft Edge » avec une espace (le vrai s'appelle MicrosoftEdge ou Microsoft\Edge)
        let edge = local.join("Microsoft Edge");
        if edge.is_dir() {
            let files: Vec<String> = std::fs::read_dir(&edge).map(|r| r.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect()).unwrap_or_default();
            let extra: String = files.iter().filter(|f| f.to_lowercase().ends_with(".jar")).map(|f| describe_file(&edge.join(f))).collect();
            let list = if files.is_empty() { String::new() } else { tr!(" ; contenu : {0}", files.iter().take(8).cloned().collect::<Vec<_>>().join(", ")) };
            out.push(critical(edge.to_string_lossy().to_string(), tr!("Trace d’infection fractureiser"), tr!("Dossier « Microsoft Edge » (avec une espace) dans AppData\\Local, indicateur documenté de l’étape 2{0}.{1}", list, extra)));
        }
        let vm_core = roaming.parent().map(|p| p.join("LocalLow").join("Microsoft").join("Internet Explorer").join("DOMStore").join("microsoft-vm-core"));
        if let Some(vm) = vm_core.filter(|p| p.exists()) {
            out.push(critical(vm.to_string_lossy().to_string(), tr!("Trace d’infection fractureiser"), tr!("Fichier de persistance documenté de l’étape 3b.") + &describe_file(&vm)));
        }
        if run_quiet("schtasks", &["/query", "/tn", "MicrosoftEdgeUpdateTaskMachineVM"]).0 == 0 {
            out.push(critical(tr!("Planificateur de tâches : MicrosoftEdgeUpdateTaskMachineVM"), tr!("Trace d’infection fractureiser"), tr!("Tâche planifiée de persistance documentée (étape 3b).")));
        }
        let re = regex::Regex::new(r"(?i)libWebGL64|\\AppData\\Local\\Microsoft Edge\\").unwrap();
        for line in run_quiet("reg", &["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"]).1.lines() {
            if re.is_match(line) {
                out.push(critical(tr!("Registre : HKCU\\…\\CurrentVersion\\Run"), tr!("Trace d’infection fractureiser"), tr!("Lancement automatique suspect : {0}", line.trim().chars().take(200).collect::<String>())));
            }
        }
        let startup = roaming.join("Microsoft").join("Windows").join("Start Menu").join("Programs").join("Startup");
        let script_re = regex::Regex::new(r"(?i)libWebGL64|lib\.jar|Microsoft Edge\\").unwrap();
        for e in std::fs::read_dir(&startup).map(|r| r.filter_map(|e| e.ok()).collect::<Vec<_>>()).unwrap_or_default() {
            let f = e.file_name().to_string_lossy().to_lowercase();
            let p = e.path();
            if f.ends_with(".jar") {
                out.push(critical(
                    p.to_string_lossy().to_string(),
                    tr!("Programme Java au démarrage de Windows"),
                    tr!("L’étape 1 de fractureiser s’installe dans le dossier Démarrage ; un fichier .jar à cet endroit est très inhabituel.") + &describe_file(&p),
                ));
            } else if [".bat", ".cmd", ".vbs", ".ps1"].iter().any(|x| f.ends_with(x)) {
                let text: String = std::fs::read(&p).map(|b| b.iter().map(|c| *c as char).collect()).unwrap_or_default();
                if script_re.is_match(&text) {
                    out.push(critical(p.to_string_lossy().to_string(), tr!("Trace d’infection fractureiser"), tr!("Script de démarrage qui lance un fichier de l’étape 2.")));
                }
            }
        }
        json!(out)
    })
    .await
    .unwrap_or_else(|_| json!([]))
}
