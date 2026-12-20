//! Chiffrement des jetons, au même format que `safeStorage` d'Electron sous Windows : une clé AES-256 protégée par
//! DPAPI (fichier « Local State », champ os_crypt.encrypted_key) et des blocs « v10 » + nonce (12 octets) + AES-GCM.
//! Un retour à la version Electron relit donc les mêmes comptes, et inversement.
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use anyhow::{anyhow, Result};
use base64::Engine;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;
static KEY: Mutex<Option<[u8; 32]>> = Mutex::new(None);

fn local_state() -> PathBuf {
    crate::util::p::root().join("electron").join("Local State")
}

#[cfg(windows)]
fn dpapi(data: &[u8], protect: bool) -> Result<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN};
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        if protect {
            CryptProtectData(&input, windows::core::w!(""), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
        } else {
            CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
        }
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData as *mut _)));
        Ok(v)
    }
}

#[cfg(not(windows))]
fn dpapi(_data: &[u8], _protect: bool) -> Result<Vec<u8>> {
    Err(anyhow!("DPAPI indisponible"))
}

/// Clé AES lue dans Local State (créée si absente, comme le ferait Electron).
fn key() -> Result<[u8; 32]> {
    if let Some(k) = *KEY.lock().unwrap() {
        return Ok(k);
    }
    let file = local_state();
    // un fichier présent mais illisible n'est jamais remplacé : la clé qu'il contient protège les comptes existants
    let mut state: Value = match std::fs::read(&file) {
        Ok(b) => serde_json::from_slice(&b).map_err(|_| anyhow!("fichier Local State illisible"))?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => json!({}),
        Err(e) => return Err(e.into()),
    };
    if let Some(enc) = state["os_crypt"]["encrypted_key"].as_str() {
        let raw = B64.decode(enc)?;
        let raw = raw.strip_prefix(b"DPAPI").ok_or_else(|| anyhow!("clé Local State inattendue"))?;
        let plain = dpapi(raw, false)?;
        let k: [u8; 32] = plain.try_into().map_err(|_| anyhow!("clé Local State invalide"))?;
        *KEY.lock().unwrap() = Some(k);
        return Ok(k);
    }
    let mut k = [0u8; 32];
    rand::Rng::fill(&mut rand::rng(), &mut k);
    let mut blob = b"DPAPI".to_vec();
    blob.extend(dpapi(&k, true)?);
    if !state.is_object() {
        state = json!({});
    }
    if !state["os_crypt"].is_object() {
        state["os_crypt"] = json!({});
    }
    state["os_crypt"]["encrypted_key"] = json!(B64.encode(blob));
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(&file, serde_json::to_vec(&state)?)?;
    *KEY.lock().unwrap() = Some(k);
    Ok(k)
}

pub fn available() -> bool {
    cfg!(windows) && key().is_ok()
}

fn encrypt_raw(s: &str) -> Result<Vec<u8>> {
    let k = key()?;
    let cipher = Aes256Gcm::new_from_slice(&k).map_err(|e| anyhow!("{e}"))?;
    let mut nonce = [0u8; 12];
    rand::Rng::fill(&mut rand::rng(), &mut nonce);
    let ct = cipher.encrypt(Nonce::from_slice(&nonce), s.as_bytes()).map_err(|_| anyhow!("chiffrement impossible"))?;
    let mut out = b"v10".to_vec();
    out.extend_from_slice(&nonce);
    out.extend(ct);
    Ok(out)
}

fn decrypt_raw(b: &[u8]) -> Result<String> {
    if let Some(rest) = b.strip_prefix(b"v10").or_else(|| b.strip_prefix(b"v11")) {
        if rest.len() < 12 + 16 {
            return Err(anyhow!("bloc chiffré trop court"));
        }
        let k = key()?;
        let cipher = Aes256Gcm::new_from_slice(&k).map_err(|e| anyhow!("{e}"))?;
        let pt = cipher.decrypt(Nonce::from_slice(&rest[..12]), &rest[12..]).map_err(|_| anyhow!("déchiffrement impossible"))?;
        return Ok(String::from_utf8(pt)?);
    }
    // ancien format : DPAPI seul
    Ok(String::from_utf8(dpapi(b, false)?)?)
}

/// Texte chiffré au format du fichier accounts.json (« dpapi:… », ou « plain:… » si le chiffrement est indisponible).
pub fn encrypt(s: &str) -> String {
    match encrypt_raw(s) {
        Ok(b) => format!("dpapi:{}", B64.encode(b)),
        Err(_) => format!("plain:{}", B64.encode(s.as_bytes())),
    }
}

pub fn decrypt(s: &str) -> Result<String> {
    if let Some(rest) = s.strip_prefix("dpapi:") {
        return decrypt_raw(&B64.decode(rest)?);
    }
    Ok(String::from_utf8(B64.decode(s.strip_prefix("plain:").unwrap_or(s))?)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Relit, sans rien écrire, les comptes chiffrés par la version Electron (LITHAVO_ELECTRON_ROOT = dossier de
    /// données). N'affiche aucun secret : seulement si le déchiffrement réussit et les noms des champs.
    #[test]
    #[ignore]
    fn relit_les_comptes_electron() {
        let Ok(root) = std::env::var("LITHAVO_ELECTRON_ROOT") else { return };
        let root = PathBuf::from(root);
        // garde-fou : key() n'écrit que si la clé manque ; on refuse de continuer dans ce cas
        let state: Value = serde_json::from_slice(&std::fs::read(root.join("electron").join("Local State")).unwrap()).unwrap();
        assert!(state["os_crypt"]["encrypted_key"].is_string(), "pas de clé : test arrêté pour ne rien écrire");
        crate::util::set_root(root.clone());
        assert_eq!(local_state(), root.join("electron").join("Local State"));
        let acc: Value = serde_json::from_slice(&std::fs::read(root.join("accounts.json")).unwrap()).unwrap();
        let secrets = acc["secrets"].as_object().cloned().unwrap_or_default();
        assert!(!secrets.is_empty());
        for (name, enc) in &secrets {
            let plain = decrypt(enc.as_str().unwrap()).expect("déchiffrement");
            let fields: Vec<String> = serde_json::from_str::<Value>(&plain).ok().and_then(|v| v.as_object().map(|o| o.keys().cloned().collect())).unwrap_or_default();
            println!("{} : déchiffré ({} caractères), champs {:?}", if name.starts_with("lithavo:") { "jeton Lithavo" } else { "jetons Microsoft" }, plain.len(), fields);
        }
        // aller-retour en mémoire avec la même clé
        let e = encrypt("essai");
        assert!(e.starts_with("dpapi:"));
        assert_eq!(decrypt(&e).unwrap(), "essai");
    }
}
