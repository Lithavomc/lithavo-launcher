//! Reprise des données de l'ancien nom du launcher (« Strata », versions 1.2.0 et antérieures). Rien n'est supprimé :
//! le dossier de données est renommé, puis quelques fichiers internes reprennent le nouveau nom.
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

const LEGACY: &str = "strata";
pub const LEGACY_ROOT_NAME: &str = "StrataLauncher";
/// Pack « écran titre » généré par l'ancienne version (dossier et entrée d'options.txt).
pub const LEGACY_PACK_NAME: &str = "Strata Menu";
pub const LEGACY_PACK_MARKER: &str = ".strata-generated.json";
/// Sauvegarde d'instance exportée par l'ancienne version.
pub const LEGACY_BACKUP_ENTRY: &str = "strata-instance.json";

/// Dossier de données à utiliser (l'ancien est renommé s'il est seul ; sinon utilisé tel quel pour cette session).
pub fn choose_root(app_data: &Path, name: &str) -> (PathBuf, String) {
    let root = app_data.join(name);
    let old = app_data.join(LEGACY_ROOT_NAME);
    if root.exists() || !old.exists() {
        return (root, String::new());
    }
    match fs::rename(&old, &root) {
        Ok(()) => (root, format!("Données reprises de {}", old.display())),
        Err(e) => {
            if root.exists() {
                return (root, String::new());
            }
            (old.clone(), format!("Renommage de {} impossible pour l'instant ({e}) : ce dossier est utilisé tel quel.", old.display()))
        }
    }
}

fn rename_if_free(from: &Path, to: &Path) {
    if from.exists() && !to.exists() {
        let _ = fs::rename(from, to);
    }
}

fn dirs(p: &Path) -> Vec<PathBuf> {
    fs::read_dir(p).map(|rd| rd.flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| e.path()).collect()).unwrap_or_default()
}

fn fix_json(file: &Path, fix: impl Fn(&mut serde_json::Map<String, Value>) -> bool) {
    let Ok(text) = fs::read(file) else { return };
    let Ok(Value::Object(mut j)) = serde_json::from_slice::<Value>(&text) else { return };
    if fix(&mut j) {
        let _ = fs::write(file, serde_json::to_string_pretty(&Value::Object(j)).unwrap_or_default());
    }
}

/// Fichiers internes et réglages enregistrés sous l'ancien nom, dans le dossier de données.
pub fn migrate_legacy_files(root: &Path) {
    for rt in dirs(&root.join("runtimes")) {
        rename_if_free(&rt.join(format!(".{LEGACY}-runtime.json")), &rt.join(".lithavo-runtime.json"));
    }
    let re = regex::Regex::new(&format!(r"^(\.?){LEGACY}-(.+)$")).unwrap();
    for inst in dirs(&root.join("instances")) {
        let names: Vec<String> = fs::read_dir(&inst).map(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect()).unwrap_or_default();
        for n in names {
            if let Some(m) = re.captures(&n) {
                rename_if_free(&inst.join(&n), &inst.join(format!("{}lithavo-{}", &m[1], &m[2])));
            }
        }
        fix_json(&inst.join("instance.json"), |j| {
            let key = format!("{LEGACY}Overlay");
            let Some(v) = j.remove(&key) else { return false };
            if !j.contains_key("lithavoOverlay") {
                j.insert("lithavoOverlay".into(), v);
            }
            true
        });
    }
    fix_json(&root.join("settings.json"), |j| {
        if j.get("menuLayout").and_then(|v| v.as_str()) != Some(LEGACY) {
            return false;
        }
        j.insert("menuLayout".into(), Value::String("lithavo".into()));
        true
    });
}

// ------------------------------------------------------------------ préférences gardées par l'interface Electron

/// Texte d'une clé ou d'une valeur du localStorage de Chromium : un octet d'encodage (0 = UTF-16LE, 1 = Latin-1)
/// puis le texte.
fn chromium_string(b: &[u8]) -> Option<String> {
    let (enc, rest) = b.split_first()?;
    match enc {
        0 if rest.len() % 2 == 0 => String::from_utf16(&rest.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()).ok(),
        1 => Some(rest.iter().map(|&c| c as char).collect()),
        _ => None,
    }
}

/// Clé du localStorage de Chromium : « _ » + origine + octet nul + clé encodée.
fn chromium_key(k: &[u8]) -> Option<(String, String)> {
    let rest = k.strip_prefix(b"_")?;
    let nul = rest.iter().position(|&c| c == 0)?;
    Some((String::from_utf8_lossy(&rest[..nul]).into_owned(), chromium_string(&rest[nul + 1..])?))
}

/// Adresses de serveur mémorisées par l'interface Electron (localStorage « server:<instance> »), à reprendre dans la
/// fenêtre Tauri dont le stockage est ailleurs. La base est lue dans une copie temporaire : l'original n'est jamais
/// ouvert en écriture.
pub fn electron_local_storage(root: &Path, tmp: &Path) -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    let src = root.join("electron").join("Local Storage").join("leveldb");
    let Ok(rd) = fs::read_dir(&src) else { return out };
    let _ = fs::remove_dir_all(tmp);
    if fs::create_dir_all(tmp).is_err() {
        return out;
    }
    for e in rd.flatten() {
        let name = e.file_name();
        if name != "LOCK" && e.file_type().map(|t| t.is_file()).unwrap_or(false) {
            let _ = fs::copy(e.path(), tmp.join(&name));
        }
    }
    let read = || -> Option<Vec<(String, String, String)>> {
        let opts = rusty_leveldb::Options { create_if_missing: false, ..Default::default() };
        let mut db = rusty_leveldb::DB::open(tmp, opts).ok()?;
        let mut it = db.new_iter().ok()?;
        let mut found = vec![];
        use rusty_leveldb::LdbIterator;
        while let Some((k, v)) = it.next() {
            let Some((origin, key)) = chromium_key(&k) else { continue };
            if key.starts_with("server:") && key.len() < 200 {
                if let Some(val) = chromium_string(&v).filter(|v| v.len() < 300) {
                    found.push((origin, key, val));
                }
            }
        }
        Some(found)
    };
    let mut found = read().unwrap_or_default();
    let _ = fs::remove_dir_all(tmp);
    // version installée (file://) avant celles de développement
    found.sort_by_key(|(origin, _, _)| origin != "file://");
    for (_, key, val) in found {
        out.entry(key).or_insert(Value::String(val));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cles_du_localstorage() {
        let mut k = b"_file://\x00\x01server:abc".to_vec();
        assert_eq!(chromium_key(&k), Some(("file://".into(), "server:abc".into())));
        k = b"_file://\x00\x00".to_vec();
        k.extend("é:1".encode_utf16().flat_map(|c| c.to_le_bytes()));
        assert_eq!(chromium_key(&k), Some(("file://".into(), "é:1".into())));
        assert_eq!(chromium_string(b"\x01play.exemple.fr"), Some("play.exemple.fr".into()));
        assert_eq!(chromium_key(b"META:file://"), None);
    }

    /// Ouvre une copie de la base de l'interface Electron (LITHAVO_ELECTRON_ROOT) : affiche seulement le nombre de clés
    /// lues par origine, aucune valeur.
    #[test]
    #[ignore]
    fn lit_une_copie_du_localstorage_electron() {
        let Ok(root) = std::env::var("LITHAVO_ELECTRON_ROOT") else { return };
        let tmp = std::env::temp_dir().join(format!("lithavo-ls-{}", std::process::id()));
        let src = Path::new(&root).join("electron").join("Local Storage").join("leveldb");
        fs::create_dir_all(&tmp).unwrap();
        for e in fs::read_dir(&src).unwrap().flatten() {
            if e.file_name() != "LOCK" {
                fs::copy(e.path(), tmp.join(e.file_name())).unwrap();
            }
        }
        let mut db = rusty_leveldb::DB::open(&tmp, rusty_leveldb::Options { create_if_missing: false, ..Default::default() }).unwrap();
        let mut it = db.new_iter().unwrap();
        use rusty_leveldb::LdbIterator;
        let mut origins: std::collections::BTreeMap<String, usize> = Default::default();
        while let Some((k, _)) = it.next() {
            let o = chromium_key(&k).map(|(o, _)| o).unwrap_or_else(|| String::from_utf8_lossy(&k[..k.len().min(5)]).into_owned());
            *origins.entry(o).or_default() += 1;
        }
        drop(it);
        drop(db);
        fs::remove_dir_all(&tmp).unwrap();
        println!("clés lues : {origins:?}");
        assert!(!origins.is_empty());
        let m = electron_local_storage(Path::new(&root), &std::env::temp_dir().join(format!("lithavo-ls2-{}", std::process::id())));
        println!("adresses de serveur reprises : {}", m.len());
    }
}
