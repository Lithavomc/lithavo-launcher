//! Archives .zip : écriture en flux d'un dossier (un monde de plusieurs Go ne passe jamais entièrement en mémoire) et
//! lecture des seules entrées demandées (analyse de centaines de mods). Le format ZIP64 est géré des deux côtés.
use anyhow::{anyhow, Result};
use std::fs::File;
use std::io::{Cursor, Read, Seek, Write};
use std::path::{Path, PathBuf};
use tokio_util::sync::CancellationToken;

use crate::tr;

/// Fichiers (chemins relatifs avec des « / ») et dossiers vides (terminés par « / »).
fn list_files(dir: &Path, rel: &str, out: &mut Vec<String>) -> Result<()> {
    let base = if rel.is_empty() { dir.to_path_buf() } else { dir.join(rel) };
    let mut entries: Vec<_> = std::fs::read_dir(&base)?.filter_map(|e| e.ok()).collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name().to_string_lossy().to_string();
        let r = if rel.is_empty() { name } else { format!("{rel}/{name}") };
        let ft = e.file_type()?;
        if ft.is_dir() {
            let before = out.len();
            list_files(dir, &r, out)?;
            if out.len() == before {
                out.push(format!("{r}/"));
            }
        } else if ft.is_file() {
            out.push(r);
        }
    }
    Ok(())
}

pub struct ZipDirOptions {
    /// dossier racine dans l'archive (ex. nom du monde)
    pub root: Option<String>,
    /// fichiers gardés (chemin relatif avec des « / »)
    pub filter: Option<Box<dyn Fn(&str) -> bool + Send>>,
    pub cancel: Option<CancellationToken>,
    pub on_progress: Option<Box<dyn Fn(usize, usize) + Send>>,
}

impl Default for ZipDirOptions {
    fn default() -> Self {
        Self { root: None, filter: None, cancel: None, on_progress: None }
    }
}

fn to_zip_time(t: std::time::SystemTime) -> zip::DateTime {
    use chrono::{Datelike, Timelike};
    let d: chrono::DateTime<chrono::Local> = t.into();
    zip::DateTime::from_date_and_time(d.year().max(1980) as u16, d.month() as u8, d.day() as u8, d.hour() as u8, d.minute() as u8, d.second() as u8).unwrap_or_default()
}

/// Compresse un dossier dans `target` (écrit d'abord dans `target.part`, puis renommé). (fichiers, octets lus, taille)
pub async fn zip_directory(src: PathBuf, target: PathBuf, o: ZipDirOptions) -> Result<(usize, u64, u64)> {
    tokio::task::spawn_blocking(move || zip_directory_sync(&src, &target, o)).await?
}

fn zip_directory_sync(src: &Path, target: &Path, o: ZipDirOptions) -> Result<(usize, u64, u64)> {
    let mut files = vec![];
    list_files(src, "", &mut files)?;
    if let Some(f) = &o.filter {
        files.retain(|x| f(x));
    }
    let tmp = PathBuf::from(format!("{}.part", target.to_string_lossy()));
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let r = (|| -> Result<(usize, u64, u64)> {
        let mut zw = zip::ZipWriter::new(File::create(&tmp)?);
        let mut bytes = 0u64;
        let mut buf = vec![0u8; 1 << 20];
        for (i, rel) in files.iter().enumerate() {
            if o.cancel.as_ref().map(|c| c.is_cancelled()).unwrap_or(false) {
                return Err(crate::util::cancelled());
            }
            let name = match &o.root {
                Some(r) => format!("{r}/{rel}"),
                None => rel.clone(),
            };
            let abs = rel.trim_end_matches('/').split('/').fold(src.to_path_buf(), |p, part| p.join(part));
            let meta = std::fs::metadata(&abs)?;
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated)
                .compression_level(Some(6))
                .last_modified_time(meta.modified().map(to_zip_time).unwrap_or_default())
                .large_file(meta.len() > 0xFFFF_0000);
            if rel.ends_with('/') {
                zw.add_directory(name.trim_end_matches('/'), opts)?;
            } else {
                zw.start_file(name, opts)?;
                let mut f = File::open(&abs)?;
                loop {
                    let n = f.read(&mut buf)?;
                    if n == 0 {
                        break;
                    }
                    zw.write_all(&buf[..n])?;
                    bytes += n as u64;
                }
            }
            if let Some(cb) = &o.on_progress {
                cb(i + 1, files.len());
            }
        }
        let mut out = zw.finish()?;
        let size = out.seek(std::io::SeekFrom::End(0))?;
        out.flush()?;
        drop(out);
        Ok((files.len(), bytes, size))
    })();
    match r {
        Ok(v) => {
            std::fs::rename(&tmp, target)?;
            Ok(v)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// Archive ouverte en lecture (fichier ou mémoire). Les lectures sont synchrones : à utiliser hors du fil principal.
pub enum ZipRead {
    File(zip::ZipArchive<File>),
    Mem(zip::ZipArchive<Cursor<Vec<u8>>>),
}

impl ZipRead {
    pub fn open(path: &Path) -> Result<Self> {
        let f = File::open(path)?;
        Ok(ZipRead::File(zip::ZipArchive::new(f).map_err(|_| anyhow!(tr!("Archive ZIP invalide")))?))
    }

    pub fn from_bytes(b: Vec<u8>) -> Result<Self> {
        Ok(ZipRead::Mem(zip::ZipArchive::new(Cursor::new(b)).map_err(|_| anyhow!(tr!("Archive ZIP invalide")))?))
    }

    pub fn names(&self) -> Vec<String> {
        match self {
            ZipRead::File(z) => z.file_names().filter_map(|n| n.ok().map(|s| s.into_owned())).collect(),
            ZipRead::Mem(z) => z.file_names().filter_map(|n| n.ok().map(|s| s.into_owned())).collect(),
        }
    }

    pub fn has(&self, name: &str) -> bool {
        match self {
            ZipRead::File(z) => z.index_for_name(name).is_some(),
            ZipRead::Mem(z) => z.index_for_name(name).is_some(),
        }
    }

    pub fn len(&self) -> usize {
        match self {
            ZipRead::File(z) => z.len(),
            ZipRead::Mem(z) => z.len(),
        }
    }

    fn read_from<R: Read + Seek>(z: &mut zip::ZipArchive<R>, name: &str, max: u64) -> Option<Vec<u8>> {
        let mut e = z.by_name(name).ok()?;
        if e.size() > max {
            return None;
        }
        let mut out = Vec::with_capacity(e.size() as usize);
        e.read_to_end(&mut out).ok()?;
        Some(out)
    }

    /// Contenu d'une entrée (None si absente, illisible ou plus grande que 512 Mo).
    pub fn read(&mut self, name: &str) -> Option<Vec<u8>> {
        self.read_max(name, 512 * 1024 * 1024)
    }

    pub fn read_max(&mut self, name: &str, max: u64) -> Option<Vec<u8>> {
        match self {
            ZipRead::File(z) => Self::read_from(z, name, max),
            ZipRead::Mem(z) => Self::read_from(z, name, max),
        }
    }

    pub fn read_text(&mut self, name: &str) -> Option<String> {
        let b = self.read(name)?;
        let s = String::from_utf8_lossy(&b).to_string();
        Some(s.strip_prefix('\u{feff}').map(String::from).unwrap_or(s))
    }

    /// Taille décompressée d'une entrée.
    pub fn size_of(&mut self, name: &str) -> Option<u64> {
        match self {
            ZipRead::File(z) => z.by_name(name).ok().map(|e| e.size()),
            ZipRead::Mem(z) => z.by_name(name).ok().map(|e| e.size()),
        }
    }

    /// Entrée par numéro : (nom, est un dossier, taille).
    pub fn entry_info(&mut self, i: usize) -> Option<(String, bool, u64)> {
        match self {
            ZipRead::File(z) => z.by_index_raw(i).ok().and_then(|e| Some((e.name().ok()?.into_owned(), e.is_dir(), e.size()))),
            ZipRead::Mem(z) => z.by_index_raw(i).ok().and_then(|e| Some((e.name().ok()?.into_owned(), e.is_dir(), e.size()))),
        }
    }

    /// Copie une entrée dans un fichier, en flux.
    pub fn extract_to(&mut self, name: &str, dest: &Path) -> Result<()> {
        fn go<R: Read + Seek>(z: &mut zip::ZipArchive<R>, name: &str, dest: &Path) -> Result<()> {
            let mut e = z.by_name(name)?;
            if let Some(p) = dest.parent() {
                std::fs::create_dir_all(p)?;
            }
            let mut f = File::create(dest)?;
            std::io::copy(&mut e, &mut f)?;
            Ok(())
        }
        match self {
            ZipRead::File(z) => go(z, name, dest),
            ZipRead::Mem(z) => go(z, name, dest),
        }
    }
}

/// Ouvre une archive et y applique `f` hors du fil principal.
pub async fn with_zip<T: Send + 'static>(path: PathBuf, f: impl FnOnce(&mut ZipRead) -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(move || {
        let mut z = ZipRead::open(&path)?;
        f(&mut z)
    })
    .await?
}

/// Archive en mémoire, écrite d'un coup (petits fichiers : packs, exports de réglages…).
pub fn zip_bytes(entries: &[(String, Vec<u8>)]) -> Result<Vec<u8>> {
    let mut zw = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, data) in entries {
        if name.ends_with('/') {
            zw.add_directory(name.trim_end_matches('/'), opts)?;
        } else {
            zw.start_file(name.as_str(), opts)?;
            zw.write_all(data)?;
        }
    }
    Ok(zw.finish()?.into_inner())
}
