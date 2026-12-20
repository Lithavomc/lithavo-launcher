//! Écran titre personnalisé, pour toutes les versions depuis la 1.7.2 et tous les loaders. Lithavo génère un pack de
//! ressources « Lithavo Menu » dans le dossier de l'instance (panorama, boutons, messages d'accueil) et l'active dans
//! options.txt, juste au-dessus de « vanilla » : les packs de l'utilisateur et les ressources des mods gardent la
//! priorité. Le logo n'est remplacé (logo Lithavo) que si l'option est activée.
use anyhow::{anyhow, Result};
use futures_util::future::{BoxFuture, FutureExt, Shared};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use super::{logo, panorama};
use crate::content::zip::with_zip;
use crate::img::{decode_png, encode_png, Image};
use crate::legacy::{LEGACY_PACK_MARKER, LEGACY_PACK_NAME};
use crate::tr;
use crate::util::{err_msg, exists, p, sha1, truthy, write_text_atomic};

pub const PACK_NAME: &str = "Lithavo Menu";
/// À incrémenter quand le rendu change : force la régénération des packs existants.
const GEN_VERSION: u32 = 12;
const MARKER: &str = ".lithavo-generated.json";
const PANORAMA_SIZE: u32 = 1024;

// ------------------------------------------------------------------ génération du panorama

type Job = Shared<BoxFuture<'static, Result<PathBuf, String>>>;
static INFLIGHT: LazyLock<Mutex<HashMap<PathBuf, Job>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn theme_key(theme: &str, accent: &str, size: u32) -> String {
    sha1(format!("{GEN_VERSION}|{theme}|{}|{size}", accent.to_lowercase()).as_bytes())[..12].to_string()
}

/// Une seule génération à la fois pour un même fichier : les demandes simultanées attendent la même.
async fn once(key: PathBuf, work: impl std::future::Future<Output = Result<PathBuf>> + Send + 'static) -> Result<PathBuf> {
    let job = {
        let mut m = INFLIGHT.lock().unwrap();
        match m.get(&key) {
            Some(j) => j.clone(),
            None => {
                let k = key.clone();
                let j: Job = async move {
                    let r = work.await.map_err(|e| err_msg(&e));
                    INFLIGHT.lock().unwrap().remove(&k);
                    r
                }
                .boxed()
                .shared();
                m.insert(key, j.clone());
                j
            }
        }
    };
    job.await.map_err(|e| anyhow!(e))
}

fn theme_of(theme: &str) -> &'static str {
    match theme {
        "night" => "night",
        "dusk" => "dusk",
        _ => "aurora",
    }
}

/// Dossier contenant panorama_0..5.png pour ce thème (généré et mis en cache au besoin).
pub async fn ensure_panorama(theme: &str, accent: &str) -> Result<PathBuf> {
    let theme = theme_of(theme);
    let dir = p::cache().join("menu").join(theme_key(theme, accent, PANORAMA_SIZE));
    let (d, accent) = (dir.clone(), accent.to_string());
    once(dir, async move {
        let files: Vec<PathBuf> = (0..6).map(|i| d.join(format!("panorama_{i}.png"))).collect();
        let mut all = true;
        for f in &files {
            all &= exists(f).await;
        }
        if all {
            return Ok(d);
        }
        let faces = tokio::task::spawn_blocking(move || panorama::render_panorama(theme, &accent, PANORAMA_SIZE)).await?;
        let tmp = PathBuf::from(format!("{}.tmp-{}", d.to_string_lossy(), std::process::id()));
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        tokio::fs::create_dir_all(&tmp).await?;
        for (i, b) in faces.iter().enumerate() {
            tokio::fs::write(tmp.join(format!("panorama_{i}.png")), b).await?;
        }
        let _ = tokio::fs::remove_dir_all(&d).await;
        tokio::fs::rename(&tmp, &d).await?;
        Ok(d)
    })
    .await
}

/// Aperçu à 360° (bande horizontale) pour la page Paramètres et le fond de l'accueil.
pub async fn ensure_preview(theme: &str, accent: &str, size: u32) -> Result<PathBuf> {
    let theme = theme_of(theme);
    let file = p::cache().join("menu").join(format!("preview-{}.png", theme_key(theme, accent, size)));
    let (f, accent) = (file.clone(), accent.to_string());
    once(file, async move {
        if exists(&f).await {
            return Ok(f);
        }
        let png = tokio::task::spawn_blocking(move || panorama::render_preview_strip(theme, &accent, size)).await?;
        write_text_atomic(&f, &png).await?;
        Ok(f)
    })
    .await
}

// ------------------------------------------------------------------ boutons

type Rgb = [f64; 3];

fn hex_to_rgb(hex: &str) -> Rgb {
    let s = hex.trim();
    let s = s.strip_prefix('#').unwrap_or(s);
    let n = if s.len() == 6 && s.chars().all(|c| c.is_ascii_hexdigit()) { u32::from_str_radix(s, 16).unwrap_or(0x2fd9c7) } else { 0x2fd9c7 };
    [((n >> 16) & 255) as f64, ((n >> 8) & 255) as f64, (n & 255) as f64]
}

fn mixc(a: Rgb, b: Rgb, t: f64) -> Rgb {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

fn rgba(c: Rgb, a: f64) -> [f64; 4] {
    [c[0], c[1], c[2], a]
}

#[derive(Clone, Copy, PartialEq)]
pub enum ButtonState {
    Normal,
    Hover,
    Disabled,
}

/// Dessine un bouton plat et translucide (coins arrondis au pixel près) dans une image. `s` : facteur d'échelle des
/// textures HD (1 pour les textures vanilla).
#[allow(clippy::too_many_arguments)]
pub fn draw_button(img: &mut Image, ox: i32, oy: i32, w: i32, h: i32, state: ButtonState, accent_hex: &str, s: i32) {
    let accent = hex_to_rgb(accent_hex);
    let (black, white) = ([0.0; 3], [255.0; 3]);
    let (top, bottom, border) = match state {
        ButtonState::Hover => (rgba(mixc(accent, black, 0.3), 235.0), rgba(mixc(accent, black, 0.5), 240.0), rgba(mixc(accent, white, 0.45), 255.0)),
        ButtonState::Disabled => ([22.0, 22.0, 30.0, 140.0], [16.0, 16.0, 22.0, 150.0], [255.0, 255.0, 255.0, 34.0]),
        ButtonState::Normal => (rgba(mixc([30.0, 28.0, 44.0], accent, 0.1), 200.0), rgba(mixc([16.0, 15.0, 25.0], accent, 0.06), 212.0), rgba(mixc(accent, [150.0, 150.0, 165.0], 0.45), 200.0)),
    };
    let (iw, ih) = (img.width as i32, img.height as i32);
    let mut put = |lx: i32, ly: i32, c: [f64; 4]| {
        for dy in 0..s {
            for dx in 0..s {
                let (x, y) = (ox + lx * s + dx, oy + ly * s + dy);
                if x < 0 || y < 0 || x >= iw || y >= ih {
                    continue;
                }
                img.set(x as u32, y as u32, c.map(|v| (v + 0.5).floor().clamp(0.0, 255.0) as u8));
            }
        }
    };
    for ly in 0..h {
        for lx in 0..w {
            let edge_x = lx == 0 || lx == w - 1;
            let edge_y = ly == 0 || ly == h - 1;
            if edge_x && edge_y {
                put(lx, ly, [0.0; 4]); // coin extérieur transparent
                continue;
            }
            let inner_corner = (lx == 1 || lx == w - 2) && (ly == 1 || ly == h - 2);
            if edge_x || edge_y || inner_corner {
                put(lx, ly, border);
                continue;
            }
            let t = (ly - 1) as f64 / (h - 3).max(1) as f64;
            let mut c: [f64; 4] = [0, 1, 2, 3].map(|i| top[i] + (bottom[i] - top[i]) * t);
            if ly == 1 && state != ButtonState::Disabled {
                // reflet discret sur la première ligne intérieure
                for v in c.iter_mut().take(3) {
                    *v += (255.0 - *v) * 0.12;
                }
            }
            put(lx, ly, c);
        }
    }
}

fn button_image(state: ButtonState, accent: &str) -> Vec<u8> {
    let mut img = Image::new(200, 20);
    draw_button(&mut img, 0, 0, 200, 20, state, accent, 1);
    encode_png(&img)
}

const NINE_SLICE: &str = r#"{"gui":{"scaling":{"type":"nine_slice","width":200,"height":20,"border":3}}}"#;

// ------------------------------------------------------------------ messages d'accueil

fn splashes() -> Vec<String> {
    vec![
        tr!("Propulsé par Lithavo !"),
        tr!("Strate après strate !"),
        tr!("Une couche de plus !"),
        tr!("Bienvenue, aventurier !"),
        tr!("Construis, explore, recommence !"),
        tr!("Une pioche, un rêve !"),
        tr!("Bonne partie !"),
        tr!("N'oublie pas ton lit !"),
        tr!("Aurores boréales incluses !"),
        tr!("Tu as pensé à sauvegarder ?"),
        tr!("Lancé en un clic !"),
        tr!("Mods à volonté !"),
        tr!("Le Nether t'attend !"),
        tr!("Attention aux chutes !"),
        tr!("Plus de blocs, moins de soucis !"),
        tr!("Optimisé, sans promesses folles !"),
        tr!("Tout en français !"),
        tr!("Instance par instance !"),
        tr!("Garde un seau d'eau sur toi !"),
        tr!("Ne creuse jamais tout droit !"),
        tr!("Le monde est carré, et alors ?"),
        tr!("Exploration en cours..."),
        tr!("Fabric, Forge, NeoForge, Quilt !"),
        tr!("Panorama fait maison !"),
        tr!("Allez, encore une nuit !"),
        tr!("Les moutons sont de sortie !"),
        tr!("Vive les crafts !"),
        tr!("À la mine !"),
        tr!("Ici, tout s'empile !"),
        tr!("Les villageois négocient dur !"),
        tr!("Bonne chance contre le Wither !"),
        tr!("Un launcher, mille mondes !"),
        tr!("Creepers, tenez-vous bien !"),
        tr!("Fait avec soin !"),
        tr!("Couches géologiques comprises !"),
        tr!("Le diamant se mérite !"),
        tr!("Torches en stock ?"),
        tr!("Entre deux strates !"),
    ]
}

// ------------------------------------------------------------------ analyse de la version

#[derive(Clone, Copy, PartialEq)]
enum Buttons {
    Sprites,
    Atlas,
    None,
}

#[derive(Clone)]
struct JarInfo {
    /// format du pack de ressources ; None si la version ne gère pas les packs multiples (< 1.7.2)
    format: Option<(u64, Option<u64>)>,
    data_version: Option<u64>,
    buttons: Buttons,
    widgets: Option<Vec<u8>>,
    /// format du logo : 256×64 (1.20+, « modern ») ou 256×256 en deux moitiés (« legacy »)
    logo: Option<&'static str>,
}

static JAR_CACHE: LazyLock<Mutex<HashMap<String, JarInfo>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn fallback_format(id: &str) -> Option<u64> {
    static RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^1\.(\d+)(?:\.(\d+))?").unwrap());
    let m = RE.captures(id)?;
    let minor: u64 = m[1].parse().ok()?;
    let patch: u64 = m.get(2).and_then(|g| g.as_str().parse().ok()).unwrap_or(0);
    if minor < 7 || (minor == 7 && patch < 2) {
        return None;
    }
    match minor {
        0..=8 => Some(1),
        9..=10 => Some(2),
        11..=12 => Some(3),
        13..=14 => Some(4),
        _ => None,
    }
}

async fn inspect_jar(vanilla_id: &str) -> Result<JarInfo> {
    if let Some(i) = JAR_CACHE.lock().unwrap().get(vanilla_id) {
        return Ok(i.clone());
    }
    let id = vanilla_id.to_string();
    let info = with_zip(crate::core::versions::version_jar_path(vanilla_id), move |z| {
        let mut info = JarInfo { format: None, data_version: None, buttons: Buttons::None, widgets: None, logo: None };
        if let Some(v) = z.read("version.json").and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
            let pv = &v["pack_version"];
            if let Some(n) = pv.as_u64() {
                info.format = Some((n, None));
            } else if let Some(n) = pv["resource"].as_u64() {
                info.format = Some((n, None));
            } else if let Some(n) = pv["resource_major"].as_u64() {
                info.format = Some((n, Some(pv["resource_minor"].as_u64().unwrap_or(0))));
            }
            info.data_version = v["world_version"].as_u64();
        }
        if info.format.is_none() {
            info.format = fallback_format(&id).map(|f| (f, None));
        }
        if z.has("assets/minecraft/textures/gui/sprites/widget/button.png") {
            info.buttons = Buttons::Sprites;
        } else if z.has("assets/minecraft/textures/gui/widgets.png") {
            info.buttons = Buttons::Atlas;
            info.widgets = z.read("assets/minecraft/textures/gui/widgets.png");
        }
        if let Some(logo) = z.read("assets/minecraft/textures/gui/title/minecraft.png").filter(|l| l.len() > 24) {
            let be = |o: usize| u32::from_be_bytes([logo[o], logo[o + 1], logo[o + 2], logo[o + 3]]);
            let (w, h) = (be(16), be(20));
            if w == h * 4 {
                info.logo = Some("modern");
            } else if w == h {
                info.logo = Some("legacy");
            }
        }
        Ok(info)
    })
    .await?;
    JAR_CACHE.lock().unwrap().insert(vanilla_id.to_string(), info.clone());
    Ok(info)
}

// ------------------------------------------------------------------ options.txt

/// Active ou retire le pack dans options.txt sans toucher aux autres réglages. Renvoie false si la ligne
/// resourcePacks est illisible (le fichier n'est alors pas modifié).
async fn set_pack_in_options(game_dir: &Path, enable: bool, modern: bool, data_version: Option<u64>) -> Result<bool> {
    let file = game_dir.join("options.txt");
    let entry = if modern { format!("file/{PACK_NAME}") } else { PACK_NAME.to_string() };
    let ours = [format!("file/{PACK_NAME}"), PACK_NAME.to_string(), format!("file/{LEGACY_PACK_NAME}"), LEGACY_PACK_NAME.to_string()];
    let text = tokio::fs::read(&file).await.ok().map(|b| String::from_utf8_lossy(&b).into_owned());
    let Some(text) = text else {
        if !enable {
            return Ok(true);
        }
        let mut lines: Vec<String> = vec![];
        if modern {
            if let Some(dv) = data_version.filter(|d| *d != 0) {
                lines.push(format!("version:{dv}"));
            }
        }
        let list: Vec<String> = if modern { vec!["vanilla".into(), entry] } else { vec![entry] };
        lines.push(format!("resourcePacks:{}", serde_json::to_string(&list)?));
        tokio::fs::create_dir_all(game_dir).await?;
        tokio::fs::write(&file, lines.join("\n") + "\n").await?;
        return Ok(true);
    };
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l).to_string()).collect();
    let idx = lines.iter().position(|l| l.starts_with("resourcePacks:"));
    let mut list: Vec<String> = vec![];
    if let Some(i) = idx {
        match serde_json::from_str::<Value>(&lines[i]["resourcePacks:".len()..]) {
            Ok(Value::Array(a)) => list = a.iter().map(|v| v.as_str().map(String::from).unwrap_or_else(|| v.to_string())).collect(),
            _ => return Ok(false),
        }
    }
    let mut next: Vec<String> = list.iter().filter(|x| !ours.contains(x)).cloned().collect();
    if enable {
        let vi = if modern { next.iter().position(|x| x == "vanilla").map(|i| i as i64).unwrap_or(-1) } else { -1 };
        next.insert((vi + 1) as usize, entry);
    }
    if idx.is_some() && next == list {
        return Ok(true);
    }
    if idx.is_none() && !enable {
        return Ok(true);
    }
    let line = format!("resourcePacks:{}", serde_json::to_string(&next)?);
    match idx {
        Some(i) => lines[i] = line,
        None => {
            // insertion avant la dernière ligne vide éventuelle
            let at = if lines.last().is_some_and(|l| l.is_empty()) { lines.len() - 1 } else { lines.len() };
            lines.insert(at, line);
        }
    }
    tokio::fs::write(&file, lines.join(eol)).await?;
    Ok(true)
}

// ------------------------------------------------------------------ application

fn result(status: &str, detail: String) -> Value {
    json!({ "status": status, "detail": detail })
}

async fn is_ours(dir: &Path) -> bool {
    exists(&dir.join(MARKER)).await
}

/// Pack généré sous l'ancien nom du launcher : retiré (il est remplacé par « Lithavo Menu »).
async fn remove_legacy_pack(game_dir: &Path) {
    let dir = game_dir.join("resourcepacks").join(LEGACY_PACK_NAME);
    if exists(&dir.join(LEGACY_PACK_MARKER)).await {
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}

async fn remove_pack(game_dir: &Path, info: Option<&JarInfo>) -> Result<Value> {
    let dir = game_dir.join("resourcepacks").join(PACK_NAME);
    let modern = info.and_then(|i| i.format).map(|f| f.0 >= 4).unwrap_or(true);
    set_pack_in_options(game_dir, false, modern, None).await?;
    if is_ours(&dir).await {
        let _ = tokio::fs::remove_dir_all(&dir).await;
        return Ok(result("removed", tr!("Écran titre d'origine rétabli.")));
    }
    Ok(result("skipped", tr!("Écran titre d'origine.")))
}

/// Crée, met à jour ou retire le pack « Lithavo Menu » d'une instance selon les réglages. Renvoie { status, detail }.
pub async fn apply_menu_pack(game_dir: &Path, vanilla_id: &str, enabled: bool, st: &Value) -> Result<Value> {
    let theme = st["menuTheme"].as_str().unwrap_or("aurora").to_string();
    let accent = st["accent"].as_str().unwrap_or("").to_string();
    let (buttons, splashes_on, logo_on) = (truthy(&st["menuButtons"]), truthy(&st["menuSplashes"]), truthy(&st["menuLogo"]));
    let info = match inspect_jar(vanilla_id).await {
        Ok(i) => i,
        Err(e) => return Ok(result("skipped", tr!("Jar du jeu illisible : {0}", err_msg(&e)))),
    };
    remove_legacy_pack(game_dir).await;
    let nothing = theme == "vanilla" && !buttons && !splashes_on && !logo_on;
    if !enabled || nothing {
        return remove_pack(game_dir, Some(&info)).await;
    }
    let Some(format) = info.format else {
        return Ok(result("skipped", tr!("Version trop ancienne : la personnalisation de l'écran titre demande Minecraft 1.7.2 ou plus récent.")));
    };
    let modern = format.0 >= 4;
    let dir = game_dir.join("resourcepacks").join(PACK_NAME);
    if exists(&dir).await && !is_ours(&dir).await {
        return Ok(result("skipped", tr!("Un dossier « {0} » qui n'a pas été créé par Lithavo existe déjà : il n'est pas modifié.", PACK_NAME)));
    }

    // même signature que la version précédente du launcher : un pack déjà à jour n'est pas refait
    let logo_kind = if logo_on { info.logo } else { None };
    let format_json = match format.1 {
        Some(minor) => json!({ "major": format.0, "minor": minor }),
        None => json!({ "major": format.0 }),
    };
    let mut sig = Map::new();
    sig.insert("v".into(), json!(GEN_VERSION));
    sig.insert("theme".into(), st["menuTheme"].clone());
    sig.insert("accent".into(), json!(accent.to_lowercase()));
    sig.insert("buttons".into(), st["menuButtons"].clone());
    sig.insert("splashes".into(), if splashes_on { json!(crate::i18n::ui_lang()) } else { st["menuSplashes"].clone() });
    sig.insert("logo".into(), logo_kind.map(|l| json!(l)).unwrap_or(json!(false)));
    sig.insert("format".into(), format_json);
    sig.insert("mode".into(), json!(match info.buttons {
        Buttons::Sprites => "sprites",
        Buttons::Atlas => "atlas",
        Buttons::None => "none",
    }));
    sig.insert("size".into(), json!(PANORAMA_SIZE));
    let signature = sha1(Value::Object(sig).to_string().as_bytes());
    let marker: Value = crate::util::read_json_or(&dir.join(MARKER), Value::Null).await;
    let mut status = "unchanged";
    if marker["signature"].as_str() != Some(signature.as_str()) {
        let mut files: Vec<(String, Vec<u8>)> = vec![];
        let mut pack = Map::new();
        pack.insert("description".into(), json!(tr!("Menu Lithavo — généré par Lithavo Launcher")));
        if format.0 >= 65 {
            let f = match format.1.filter(|m| *m != 0) {
                Some(minor) => json!([format.0, minor]),
                None => json!(format.0),
            };
            pack.insert("min_format".into(), f.clone());
            pack.insert("max_format".into(), f);
        } else {
            pack.insert("pack_format".into(), json!(format.0));
        }
        files.push(("pack.mcmeta".into(), serde_json::to_vec_pretty(&json!({ "pack": pack }))?));
        files.push(("pack.png".into(), tokio::task::spawn_blocking(logo::pack_icon).await?));

        let a = "assets/minecraft/";
        if theme != "vanilla" {
            let pano = ensure_panorama(&theme, &accent).await?;
            for i in 0..6 {
                files.push((format!("{a}textures/gui/title/background/panorama_{i}.png"), tokio::fs::read(pano.join(format!("panorama_{i}.png"))).await?));
            }
        }
        if splashes_on {
            files.push((format!("{a}texts/splashes.txt"), (splashes().join("\n") + "\n").into_bytes()));
        }
        if let Some(kind) = logo_kind {
            let (l, edition) = logo::render_logo(&accent, kind == "modern");
            files.push((format!("{a}textures/gui/title/minecraft.png"), l.clone()));
            if kind == "modern" {
                files.push((format!("{a}textures/gui/title/minceraft.png"), l));
            }
            if let Some(e) = edition {
                files.push((format!("{a}textures/gui/title/edition.png"), e));
            }
        }
        if buttons {
            match info.buttons {
                Buttons::Sprites => {
                    for (name, state) in [("button", ButtonState::Normal), ("button_highlighted", ButtonState::Hover), ("button_disabled", ButtonState::Disabled)] {
                        files.push((format!("{a}textures/gui/sprites/widget/{name}.png"), button_image(state, &accent)));
                        files.push((format!("{a}textures/gui/sprites/widget/{name}.png.mcmeta"), NINE_SLICE.as_bytes().to_vec()));
                    }
                }
                Buttons::Atlas => {
                    // on repart de la texture d'origine du jeu (barre d'inventaire, etc.) et on ne remplace que les boutons
                    if let Some(mut img) = info.widgets.as_deref().and_then(|w| decode_png(w).ok()) {
                        let s = ((img.width as f64 / 256.0 + 0.5).floor() as i32).max(1);
                        for (y, state) in [(46, ButtonState::Disabled), (66, ButtonState::Normal), (86, ButtonState::Hover)] {
                            draw_button(&mut img, 0, y * s, 200, 20, state, &accent, s);
                        }
                        files.push((format!("{a}textures/gui/widgets.png"), encode_png(&img)));
                    }
                    // format PNG inattendu : les boutons d'origine sont gardés
                }
                Buttons::None => {}
            }
        }

        let tmp = game_dir.join("resourcepacks").join(format!(".lithavo-menu-{}.tmp", std::process::id()));
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        for (rel, data) in &files {
            let f = tmp.join(rel);
            if let Some(parent) = f.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            tokio::fs::write(&f, data).await?;
        }
        let marker = json!({ "signature": signature, "generator": "Lithavo Launcher", "theme": theme });
        tokio::fs::write(tmp.join(MARKER), serde_json::to_vec_pretty(&marker)?).await?;
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::rename(&tmp, &dir).await?;
        status = "applied";
    }
    if !set_pack_in_options(game_dir, true, modern, info.data_version).await? {
        return Ok(result("skipped", tr!("options.txt illisible : le pack « Lithavo Menu » a été créé mais doit être activé à la main.")));
    }
    Ok(result(status, if status == "applied" { tr!("Écran titre Lithavo généré.") } else { tr!("Écran titre Lithavo à jour.") }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn options_txt() {
        let dir = std::env::temp_dir().join(format!("lithavo-test-options-{}", std::process::id()));
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::create_dir_all(&dir).await.unwrap();
        let f = dir.join("options.txt");
        tokio::fs::write(&f, "version:3700\r\nresourcePacks:[\"vanilla\",\"file/Mon pack\",\"file/Strata Menu\"]\r\nlang:fr_fr\r\n").await.unwrap();
        assert!(set_pack_in_options(&dir, true, true, None).await.unwrap());
        let t = tokio::fs::read_to_string(&f).await.unwrap();
        assert_eq!(t, "version:3700\r\nresourcePacks:[\"vanilla\",\"file/Lithavo Menu\",\"file/Mon pack\"]\r\nlang:fr_fr\r\n");
        assert!(set_pack_in_options(&dir, false, true, None).await.unwrap());
        assert_eq!(tokio::fs::read_to_string(&f).await.unwrap(), "version:3700\r\nresourcePacks:[\"vanilla\",\"file/Mon pack\"]\r\nlang:fr_fr\r\n");
        tokio::fs::write(&f, "resourcePacks:pas du json\n").await.unwrap();
        assert!(!set_pack_in_options(&dir, true, true, None).await.unwrap());
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}

/// Compare le rendu à celui de la version TypeScript (pixels exportés par un script à part :
/// LITHAVO_MENU_TS=<fichier> cargo test menu_identique -- --ignored --nocapture).
#[cfg(test)]
mod comparaison {
    use super::*;
    use base64::Engine;

    fn diff(name: &str, want: &[u8], got: &[u8]) -> (usize, u8) {
        assert_eq!(want.len(), got.len(), "{name} : tailles différentes");
        let n = want.iter().zip(got).filter(|(a, b)| a != b).count();
        let max = want.iter().zip(got).map(|(a, b)| a.abs_diff(*b)).max().unwrap_or(0);
        println!("{name} : {n} octets différents sur {}, écart maximal {max}", want.len());
        (n, max)
    }

    #[test]
    #[ignore]
    fn menu_identique() {
        let file = std::env::var("LITHAVO_MENU_TS").expect("LITHAVO_MENU_TS");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        let d = |s: &Value| base64::engine::general_purpose::STANDARD.decode(s.as_str().unwrap()).unwrap();
        // dessins exacts : logo, icône, boutons
        for (kind, modern) in [("modern", true), ("legacy", false)] {
            let got = decode_png(&logo::render_logo("#2fd9c7", modern).0).unwrap().data;
            assert_eq!(diff(&format!("logo {kind}"), &d(&v["logo"][kind]), &got).0, 0);
        }
        assert_eq!(diff("icône", &d(&v["icon"]), &decode_png(&logo::pack_icon()).unwrap().data).0, 0);
        for (name, state) in [("normal", ButtonState::Normal), ("hover", ButtonState::Hover), ("disabled", ButtonState::Disabled)] {
            let mut img = Image::new(200, 20);
            draw_button(&mut img, 0, 0, 200, 20, state, "#e2484d", 1);
            assert_eq!(diff(&format!("bouton {name}"), &d(&v["buttons"][name]), &img.data).0, 0);
        }
        // panorama : calculs trigonométriques, un écart d'une unité est toléré sur de rares pixels
        for theme in ["aurora", "night", "dusk"] {
            for f in 0..6 {
                let got = panorama::face_pixels(theme, "#7a5cff", f, 96);
                let (n, max) = diff(&format!("panorama {theme} {f}"), &d(&v["faces"][theme][f]), &got);
                assert!(max <= 1 && n * 1000 < got.len(), "panorama {theme} {f} trop différent");
            }
        }
    }
}
