//! Lit une seule entrée d'une archive (.jar, .zip) restée sur un serveur, sans télécharger le reste : la table des
//! matières est à la fin du fichier, et le serveur accepte d'envoyer un morceau à la fois. Flashback pèse 200 Mo ;
//! vérifier une de ses classes n'en demande que quelques centaines de Ko.
use anyhow::{anyhow, Result};
use std::io::Read;

use crate::net::{request, Opts};

/// Fin de fichier lue d'abord : l'annonce de fin et, le plus souvent, toute la table des matières.
const TAIL: u64 = 256 * 1024;
/// Table des matières et entrée : au-delà, l'archive n'est pas celle d'un mod ordinaire.
const MAX_PART: u64 = 16 * 1024 * 1024;

async fn range(url: &str, from: u64, len: u64) -> Result<Vec<u8>> {
    if len == 0 || len > MAX_PART {
        return Err(anyhow!("morceau refusé : {len} octets"));
    }
    let o = Opts::default().retries(1).header("Range", format!("bytes={from}-{}", from + len - 1)).header("Accept-Encoding", "identity");
    let res = request(url, &o).await?;
    // 200 : le serveur enverrait tout le fichier
    if res.status().as_u16() != 206 {
        return Err(anyhow!("lecture partielle refusée (HTTP {})", res.status().as_u16()));
    }
    let b = res.bytes().await?.to_vec();
    if b.len() as u64 != len {
        return Err(anyhow!("morceau incomplet : {} octets sur {len}", b.len()));
    }
    Ok(b)
}

fn u16_at(b: &[u8], i: usize) -> Option<u64> {
    Some(u16::from_le_bytes(b.get(i..i + 2)?.try_into().ok()?) as u64)
}

fn u32_at(b: &[u8], i: usize) -> Option<u64> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?) as u64)
}

/// Place de la table des matières (début, taille) d'après la fin du fichier.
fn directory(tail: &[u8]) -> Option<(u64, u64)> {
    let i = tail.windows(4).rposition(|w| w == b"PK\x05\x06")?;
    let (size, start) = (u32_at(tail, i + 12)?, u32_at(tail, i + 16)?);
    // 0xFFFFFFFF : archive de plus de 4 Go (zip64), jamais un mod
    (start != 0xFFFF_FFFF && size != 0xFFFF_FFFF).then_some((start, size))
}

#[derive(Debug, PartialEq)]
struct Entry {
    method: u64,
    packed: u64,
    size: u64,
    offset: u64,
}

/// Cherche une entrée dans la table des matières. `Err` : table illisible ; `Ok(None)` : entrée absente.
fn find(dir: &[u8], name: &str) -> Result<Option<Entry>> {
    let mut i = 0;
    while i < dir.len() {
        let entry = || -> Option<(Entry, &[u8], usize)> {
            if dir.get(i..i + 4)? != b"PK\x01\x02" {
                return None;
            }
            let (n, x, c) = (u16_at(dir, i + 28)? as usize, u16_at(dir, i + 30)? as usize, u16_at(dir, i + 32)? as usize);
            let e = Entry { method: u16_at(dir, i + 10)?, packed: u32_at(dir, i + 20)?, size: u32_at(dir, i + 24)?, offset: u32_at(dir, i + 42)? };
            Some((e, dir.get(i + 46..i + 46 + n)?, 46 + n + x + c))
        };
        let (e, entry_name, len) = entry().ok_or_else(|| anyhow!("table des matières illisible"))?;
        if entry_name == name.as_bytes() {
            return Ok(Some(e));
        }
        i += len;
    }
    Ok(None)
}

fn unpack(e: &Entry, data: &[u8]) -> Result<Vec<u8>> {
    let out = match e.method {
        0 => data.to_vec(),
        8 => {
            let mut out = vec![];
            flate2::read::DeflateDecoder::new(data).take(MAX_PART).read_to_end(&mut out)?;
            out
        }
        m => return Err(anyhow!("compression {m} inconnue")),
    };
    if out.len() as u64 != e.size {
        return Err(anyhow!("entrée abîmée"));
    }
    Ok(out)
}

/// Contenu d'une entrée de l'archive ; `None` si elle n'y est pas. `size` : taille du fichier sur le serveur.
pub async fn read_entry(url: &str, size: u64, name: &str) -> Result<Option<Vec<u8>>> {
    let len = size.min(TAIL);
    let tail_at = size - len;
    let tail = range(url, tail_at, len).await?;
    let (start, dir_len) = directory(&tail).ok_or_else(|| anyhow!("ce n'est pas une archive"))?;
    let dir = if start >= tail_at {
        let from = (start - tail_at) as usize;
        tail.get(from..from + dir_len as usize).ok_or_else(|| anyhow!("table des matières illisible"))?.to_vec()
    } else {
        range(url, start, dir_len).await?
    };
    let Some(e) = find(&dir, name)? else { return Ok(None) };
    // l'en-tête de l'entrée répète le nom, avec des champs dont la taille peut différer de la table des matières
    let head = range(url, e.offset, 30).await?;
    let (Some(n), Some(x)) = (u16_at(&head, 26), u16_at(&head, 28)) else { return Err(anyhow!("entrée illisible")) };
    if e.packed == 0 {
        return Ok(Some(vec![]));
    }
    let data = range(url, e.offset + 30 + n + x, e.packed).await?;
    Ok(Some(unpack(&e, &data)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lit_la_table_des_matieres() {
        let text = "bonjour ".repeat(200).into_bytes();
        let z = crate::content::zip::zip_bytes(&[("a/vide.txt".into(), vec![]), ("com/x/A.class".into(), text.clone())]).unwrap();
        let (start, len) = directory(&z).unwrap();
        let dir = &z[start as usize..(start + len) as usize];
        let e = find(dir, "com/x/A.class").unwrap().unwrap();
        let o = e.offset as usize;
        let from = o + 30 + u16_at(&z, o + 26).unwrap() as usize + u16_at(&z, o + 28).unwrap() as usize;
        assert_eq!(unpack(&e, &z[from..from + e.packed as usize]).unwrap(), text);
        assert_eq!(find(dir, "com/x/B.class").unwrap(), None);
        assert!(find(&dir[1..], "com/x/A.class").is_err());
        assert_eq!(directory(b"pas une archive"), None);
        assert!(unpack(&e, b"abime").is_err());
    }
}
