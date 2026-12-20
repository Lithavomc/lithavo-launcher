//! Appels Windows communs : registre, espace disque, corbeille, identité de l'application (AppUserModelID).
#![allow(dead_code)]
use anyhow::{anyhow, Result};
use std::path::Path;

pub const APP_ID: &str = "com.lithavo.launcher";

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn hkey(root: &str) -> windows::Win32::System::Registry::HKEY {
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    if root == "HKLM" {
        HKEY_LOCAL_MACHINE
    } else {
        HKEY_CURRENT_USER
    }
}

/// Valeur texte du registre (« HKLM » ou « HKCU »).
pub fn reg_str(root: &str, path: &str, name: &str) -> Option<String> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ};
        let (p, n) = (wide(path), wide(name));
        let mut size = 0u32;
        let flags = windows::Win32::System::Registry::REG_ROUTINE_FLAGS(RRF_RT_REG_SZ.0 | RRF_RT_REG_EXPAND_SZ.0);
        unsafe { RegGetValueW(hkey(root), PCWSTR(p.as_ptr()), PCWSTR(n.as_ptr()), flags, None, None, Some(&mut size)) }.ok().ok()?;
        let mut buf = vec![0u16; size as usize / 2 + 1];
        let mut size2 = (buf.len() * 2) as u32;
        unsafe { RegGetValueW(hkey(root), PCWSTR(p.as_ptr()), PCWSTR(n.as_ptr()), flags, None, Some(buf.as_mut_ptr() as *mut _), Some(&mut size2)) }.ok().ok()?;
        let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        return Some(String::from_utf16_lossy(&buf[..len]));
    }
    #[allow(unreachable_code)]
    None
}

/// Écrit une valeur texte sous HKCU (créant la clé au besoin).
pub fn reg_set_str(path: &str, name: &str, value: &str) -> Result<()> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::System::Registry::{RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ};
        let p = wide(path);
        let mut key = HKEY::default();
        unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, PCWSTR(p.as_ptr()), None, PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_WRITE, None, &mut key, None) }.ok()?;
        let n = wide(name);
        let v = wide(value);
        let bytes = unsafe { std::slice::from_raw_parts(v.as_ptr() as *const u8, v.len() * 2) };
        let r = unsafe { RegSetValueExW(key, PCWSTR(n.as_ptr()), None, REG_SZ, Some(bytes)) };
        unsafe {
            let _ = RegCloseKey(key);
        }
        r.ok()?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err(anyhow!("registre indisponible"))
}

/// Supprime une valeur d'une clé de HKCU.
pub fn reg_delete_value(path: &str, name: &str) {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::System::Registry::{RegDeleteKeyValueW, HKEY_CURRENT_USER};
        let (p, n) = (wide(path), wide(name));
        unsafe {
            let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, PCWSTR(p.as_ptr()), PCWSTR(n.as_ptr()));
        }
    }
}

/// Supprime une clé de HKCU et tout ce qu'elle contient.
pub fn reg_delete_tree(path: &str) {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::System::Registry::{RegDeleteTreeW, HKEY_CURRENT_USER};
        let p = wide(path);
        unsafe {
            let _ = RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(p.as_ptr()));
        }
    }
}

/// Espace libre pour l'utilisateur sur le disque d'un dossier (octets).
pub fn disk_free(dir: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let p = wide(&dir.to_string_lossy());
        let mut free = 0u64;
        unsafe { GetDiskFreeSpaceExW(PCWSTR(p.as_ptr()), Some(&mut free), None, None) }.ok()?;
        return Some(free);
    }
    #[allow(unreachable_code)]
    None
}

/// Met un fichier ou un dossier à la corbeille (comme l'Explorateur).
pub fn trash(path: &Path) -> Result<()> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW};
        // liste terminée par deux zéros
        let mut from: Vec<u16> = crate::util::absolute(path).to_string_lossy().encode_utf16().collect();
        from.push(0);
        from.push(0);
        let mut op = SHFILEOPSTRUCTW {
            wFunc: FO_DELETE,
            pFrom: PCWSTR(from.as_ptr()),
            fFlags: (FOF_ALLOWUNDO.0 | FOF_NOCONFIRMATION.0 | FOF_NOERRORUI.0 | FOF_SILENT.0) as u16,
            ..Default::default()
        };
        let r = unsafe { SHFileOperationW(&mut op) };
        if r != 0 || op.fAnyOperationsAborted.as_bool() {
            return Err(anyhow!("corbeille indisponible ({r})"));
        }
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err(anyhow!("corbeille indisponible"))
}

/// Identité de l'application pour Windows (barre des tâches, notifications, liste de raccourcis).
pub fn set_app_user_model_id() {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
        let id = wide(APP_ID);
        unsafe {
            let _ = SetCurrentProcessExplicitAppUserModelID(PCWSTR(id.as_ptr()));
        }
        // notifications d'une application non empaquetée : nom et icône déclarés pour cet identifiant
        let key = format!("Software\\Classes\\AppUserModelId\\{APP_ID}");
        let _ = reg_set_str(&key, "DisplayName", "Lithavo Launcher");
        let icon = crate::util::resources().join("icon.ico");
        if icon.exists() {
            let _ = reg_set_str(&key, "IconUri", &icon.to_string_lossy());
        }
    }
}

// ---------------------------------------------------------------- raccourcis (.lnk) et liste de raccourcis

/// Raccourci Windows (fichier .lnk ou élément de la liste de raccourcis de la barre des tâches).
#[derive(Clone, Debug, Default)]
pub struct ShellLink {
    pub target: String,
    pub args: String,
    pub cwd: String,
    pub description: String,
    pub icon: String,
    pub icon_index: i32,
    pub app_id: String,
    /// titre affiché dans la liste de raccourcis
    pub title: String,
}

#[cfg(windows)]
mod shell {
    use super::{wide, ShellLink};
    use anyhow::Result;
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::Storage::EnhancedStorage::{PKEY_AppUserModel_ID, PKEY_Title};
    use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PropVariantToStringAlloc, PROPVARIANT};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ};
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW, ShellLink as CLSID_ShellLink};

    pub fn com() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        }
    }

    /// Valeur texte pour une propriété, comme InitPropVariantFromString : le texte est copié dans la mémoire COM
    /// (CoTaskMemAlloc) et libéré par PropVariantClear. Un pointeur vers une mémoire de Rust corrompait le tas.
    fn set_prop(store: &IPropertyStore, key: &PROPERTYKEY, value: &str) -> Result<()> {
        let w = wide(value);
        let mut pv = PROPVARIANT::default();
        unsafe {
            let copy = windows::Win32::UI::Shell::SHStrDupW(PCWSTR(w.as_ptr()))?;
            let inner = &mut *pv.Anonymous.Anonymous;
            inner.vt = VT_LPWSTR;
            inner.Anonymous.pwszVal = copy;
            let r = store.SetValue(key, &pv);
            let _ = PropVariantClear(&mut pv);
            r?;
        }
        Ok(())
    }

    fn get_prop(store: &IPropertyStore, key: &PROPERTYKEY) -> String {
        unsafe {
            let Ok(mut pv) = store.GetValue(key) else { return String::new() };
            let s = match PropVariantToStringAlloc(&pv) {
                Ok(p) => {
                    let t = p.to_string().unwrap_or_default();
                    CoTaskMemFree(Some(p.0 as *const _));
                    t
                }
                Err(_) => String::new(),
            };
            let _ = PropVariantClear(&mut pv);
            s
        }
    }

    fn make(l: &ShellLink) -> Result<IShellLinkW> {
        let link: IShellLinkW = unsafe { CoCreateInstance(&CLSID_ShellLink, None, CLSCTX_INPROC_SERVER)? };
        let (t, a, c, d, i) = (wide(&l.target), wide(&l.args), wide(&l.cwd), wide(&l.description), wide(&l.icon));
        unsafe {
            link.SetPath(PCWSTR(t.as_ptr()))?;
            link.SetArguments(PCWSTR(a.as_ptr()))?;
            if !l.cwd.is_empty() {
                link.SetWorkingDirectory(PCWSTR(c.as_ptr()))?;
            }
            if !l.description.is_empty() {
                link.SetDescription(PCWSTR(d.as_ptr()))?;
            }
            if !l.icon.is_empty() {
                link.SetIconLocation(PCWSTR(i.as_ptr()), l.icon_index)?;
            }
        }
        let store: IPropertyStore = link.cast()?;
        if !l.app_id.is_empty() {
            set_prop(&store, &PKEY_AppUserModel_ID, &l.app_id)?;
        }
        if !l.title.is_empty() {
            set_prop(&store, &PKEY_Title, &l.title)?;
        }
        unsafe { store.Commit()? };
        Ok(link)
    }

    pub fn write(file: &std::path::Path, l: &ShellLink) -> Result<()> {
        com();
        let link = make(l)?;
        let pf: IPersistFile = link.cast()?;
        let f = wide(&file.to_string_lossy());
        unsafe { pf.Save(PCWSTR(f.as_ptr()), true)? };
        Ok(())
    }

    fn text(buf: &[u16]) -> String {
        let n = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..n])
    }

    pub fn read(file: &std::path::Path) -> Result<ShellLink> {
        com();
        let link: IShellLinkW = unsafe { CoCreateInstance(&CLSID_ShellLink, None, CLSCTX_INPROC_SERVER)? };
        let pf: IPersistFile = link.cast()?;
        let f = wide(&file.to_string_lossy());
        unsafe { pf.Load(PCWSTR(f.as_ptr()), STGM_READ)? };
        let mut l = ShellLink::default();
        let mut buf = vec![0u16; 2048];
        unsafe {
            if link.GetPath(&mut buf, std::ptr::null_mut(), 0x4).is_ok() {
                l.target = text(&buf);
            }
            buf.fill(0);
            if link.GetArguments(&mut buf).is_ok() {
                l.args = text(&buf);
            }
            buf.fill(0);
            if link.GetWorkingDirectory(&mut buf).is_ok() {
                l.cwd = text(&buf);
            }
            buf.fill(0);
            let mut idx = 0i32;
            if link.GetIconLocation(&mut buf, &mut idx).is_ok() {
                l.icon = text(&buf);
                l.icon_index = idx;
            }
        }
        if let Ok(store) = link.cast::<IPropertyStore>() {
            l.app_id = get_prop(&store, &PKEY_AppUserModel_ID);
        }
        Ok(l)
    }

    /// Liste de raccourcis : catégorie personnalisée, ou tâches simples si Windows la refuse (éléments récents
    /// désactivés). Liste vide : la liste est retirée.
    pub fn jump_list(app_id: &str, category: &str, items: &[ShellLink]) -> Result<String> {
        com();
        let list: ICustomDestinationList = unsafe { CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)? };
        let id = wide(app_id);
        unsafe { list.SetAppID(PCWSTR(id.as_ptr()))? };
        if items.is_empty() {
            unsafe {
                let mut slots = 0u32;
                let _: IObjectArray = list.BeginList(&mut slots)?;
                list.CommitList()?;
            }
            return Ok("empty".into());
        }
        let build = || -> Result<IObjectArray> {
            let col: IObjectCollection = unsafe { CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)? };
            for it in items {
                let l = make(it)?;
                unsafe { col.AddObject(&l)? };
            }
            Ok(col.cast()?)
        };
        let mut slots = 0u32;
        unsafe {
            let _: IObjectArray = list.BeginList(&mut slots)?;
        }
        let cat = wide(category);
        let arr = build()?;
        if unsafe { list.AppendCategory(PCWSTR(cat.as_ptr()), &arr) }.is_ok() && unsafe { list.CommitList() }.is_ok() {
            return Ok("ok".into());
        }
        unsafe {
            let _ = list.AbortList();
            let _: IObjectArray = list.BeginList(&mut slots)?;
            list.AddUserTasks(&build()?)?;
            list.CommitList()?;
        }
        Ok("ok (tâches)".into())
    }
}

pub fn write_shortcut(file: &Path, l: &ShellLink) -> Result<()> {
    #[cfg(windows)]
    return shell::write(file, l);
    #[allow(unreachable_code)]
    Err(anyhow!("indisponible"))
}

pub fn read_shortcut(file: &Path) -> Result<ShellLink> {
    #[cfg(windows)]
    return shell::read(file);
    #[allow(unreachable_code)]
    Err(anyhow!("indisponible"))
}

pub fn set_jump_list(category: &str, items: &[ShellLink]) -> Result<String> {
    #[cfg(windows)]
    return shell::jump_list(APP_ID, category, items);
    #[allow(unreachable_code)]
    Ok("unsupported".into())
}

/// Copie une image (PNG ou JPEG) dans le presse-papiers : bitmap (CF_DIB) pour toutes les applications, et PNG
/// pour celles qui gardent la transparence.
pub fn copy_image_to_clipboard(data: &[u8]) -> Result<()> {
    let img = image::load_from_memory(data)?.to_rgba8();
    let (w, h) = img.dimensions();
    let mut png = Vec::new();
    image::DynamicImage::ImageRgba8(img.clone()).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)?;
    #[cfg(windows)]
    {
        use windows::core::w;
        use windows::Win32::Foundation::{HANDLE, HGLOBAL};
        use windows::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData};
        use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
        use windows::Win32::System::Ole::CF_DIB;
        // BITMAPINFOHEADER (40 octets) puis pixels BGRA, lignes de bas en haut
        let mut dib = Vec::with_capacity(40 + (w * h * 4) as usize);
        dib.extend_from_slice(&40u32.to_le_bytes());
        dib.extend_from_slice(&(w as i32).to_le_bytes());
        dib.extend_from_slice(&(h as i32).to_le_bytes());
        dib.extend_from_slice(&1u16.to_le_bytes());
        dib.extend_from_slice(&32u16.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
        dib.extend_from_slice(&(w * h * 4).to_le_bytes());
        dib.extend_from_slice(&[0u8; 16]);
        for y in (0..h).rev() {
            for x in 0..w {
                let p = img.get_pixel(x, y).0;
                dib.extend_from_slice(&[p[2], p[1], p[0], p[3]]);
            }
        }
        let global = |bytes: &[u8]| -> Result<HGLOBAL> {
            unsafe {
                let h = GlobalAlloc(GMEM_MOVEABLE, bytes.len())?;
                let ptr = GlobalLock(h) as *mut u8;
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
                let _ = GlobalUnlock(h);
                Ok(h)
            }
        };
        unsafe {
            // le presse-papiers peut être occupé un instant par une autre application
            let mut opened = false;
            for _ in 0..10 {
                if OpenClipboard(None).is_ok() {
                    opened = true;
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            if !opened {
                return Err(anyhow!("presse-papiers occupé"));
            }
            let r = (|| -> Result<()> {
                EmptyClipboard()?;
                SetClipboardData(CF_DIB.0 as u32, Some(HANDLE(global(&dib)?.0)))?;
                let fmt = RegisterClipboardFormatW(w!("PNG"));
                if fmt != 0 {
                    let _ = SetClipboardData(fmt, Some(HANDLE(global(&png)?.0)));
                }
                Ok(())
            })();
            let _ = CloseClipboard();
            r?;
        }
        return Ok(());
    }
    #[allow(unreachable_code)]
    {
        let _ = (w, h, png);
        Err(anyhow!("indisponible"))
    }
}

/// Modèle du processeur (registre).
pub fn cpu_model() -> String {
    reg_str("HKLM", "HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0", "ProcessorNameString").map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| "inconnu".into())
}

