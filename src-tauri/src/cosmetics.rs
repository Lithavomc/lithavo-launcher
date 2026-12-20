//! Cosmétiques Lithavo : textures dessinées par le launcher (aucune image externe), et configuration du mod Lithavo
//! Companion, qui les affiche dans le jeu.
//!
//! Autres joueurs Lithavo : le jeu reçoit leur tenue de l'API sous forme de noms et de couleurs, puis demande au
//! launcher de la dessiner (fichier « <instance>.ask.json »). Le launcher répond par un fichier par tenue, dans
//! companion/looks. Par le même fichier, le jeu annonce les émotes lancées, que le launcher transmet à l'API.
pub mod art;
pub mod groups;
pub mod paint;

use anyhow::{anyhow, Result};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use crate::core::downloader::{download_all, DlItem, DlOptions};
use crate::core::install::{InstallOptions, ResolvedLib};
use crate::img::{encode_png, Image};
use crate::tr;
use crate::util::{exists, maven_path, now_ms, p, sha1, truthy, write_text_atomic};
use groups::{cosmetic_groups, has_cosmetics, model_of, texture_size};
use paint::{fill, hex, op};

/// Pack de ressources lu par le jeu : une texture ajoutée en cours de partie y est trouvée sans rechargement.
fn pack_dir() -> PathBuf {
    p::root().join("cosmetics").join("pack")
}
const NAMESPACE: &str = "lithavo_look";
fn tex_dir() -> PathBuf {
    pack_dir().join("assets").join(NAMESPACE).join("textures")
}
/// À augmenter quand un dessin change : les textures déjà écrites sont refaites.
const ART_VERSION: u32 = 3;

// ------------------------------------------------------------------ textures

fn draw(key: &str, spec: &Value) -> Image {
    if let Some(m) = model_of(key, spec["style"].as_str()) {
        return paint::paint_model(m, spec["color"].as_str().unwrap_or(""));
    }
    match key {
        "cape" => art::cape_texture(spec),
        "wings" => art::wings_texture(spec),
        "halo" => art::halo_texture(spec),
        "hat" => art::hat_texture(spec),
        _ => art::companion_texture(spec),
    }
}

/// Écrit (si besoin) les textures des cosmétiques équipés ; renvoie le chemin de chacune.
pub async fn write_textures(c: &Value) -> Result<Vec<(String, PathBuf)>> {
    let mut jobs: Vec<(&str, &Value)> = vec![];
    for key in ["cape", "wings"] {
        if c[key].is_object() {
            jobs.push((key, &c[key]));
        }
    }
    for key in ["halo", "hat", "companion", "back", "face"] {
        let v = &c[key];
        if !v.is_object() {
            continue;
        }
        // dos et visage n'existent que décrits par des données
        if model_of(key, v["style"].as_str()).is_some() || matches!(key, "halo" | "hat" | "companion") {
            jobs.push((key, v));
        }
    }
    let dir = tex_dir();
    tokio::fs::create_dir_all(&dir).await?;
    let mut out = vec![];
    for (key, spec) in jobs {
        let id = serde_json::to_string(&json!({ "v": ART_VERSION, "spec": spec }))?;
        let file = dir.join(format!("{key}-{}.png", &sha1(id.as_bytes())[..12]));
        if !exists(&file).await {
            let (k, s) = (key.to_string(), spec.clone());
            let png = tokio::task::spawn_blocking(move || encode_png(&draw(&k, &s))).await?;
            write_text_atomic(&file, &png).await?;
        }
        out.push((key.to_string(), file));
    }
    Ok(out)
}

/// Textures d'un aperçu (configuration en cours d'édition), en adresses locales pour la page Cosmétiques.
pub async fn preview_textures(c: &Value) -> Result<Value> {
    let mut out = Map::new();
    for (k, f) in write_textures(c).await? {
        out.insert(k, json!(crate::instances::file_url(&f, None)));
    }
    Ok(Value::Object(out))
}

// ------------------------------------------------------------------ mod Lithavo Companion

static INDEX: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("../../resources/companion/index.json")).unwrap_or(Value::Null));

fn companion_version() -> &'static str {
    INDEX["version"].as_str().unwrap_or("")
}

fn companion_dir() -> PathBuf {
    crate::util::resources().join("companion")
}

/// 26.1 et plus : le même jar sert aux versions suivantes.
static NEW: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(2[6-9]|[3-9]\d)\.[1-9]\d*(\.\d+)?$").unwrap());
static OLD_FORGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^1\.([7-9]|1[0-2])(\.|$)").unwrap());

fn find_jar(loader: &str, v: &str) -> Option<&'static str> {
    let jars = &INDEX["jars"][loader];
    jars[v].as_str().or_else(|| if NEW.is_match(v) { jars["26+"].as_str() } else { None })
}

/// Forge 1.7 à 1.12 : mod chargé autrement, en solo comme en ligne.
pub fn is_old_forge(v: &str) -> bool {
    OLD_FORGE.is_match(v)
}

/// Loader qui charge le mod pour cette instance. Quilt lit les mods Fabric ; une instance sans loader est lancée avec
/// Fabric Loader, ou avec Forge pour les versions qui n'ont que lui (1.7 à 1.12).
pub fn companion_loader(loader: &str, game_version: &str) -> Option<&'static str> {
    if loader == "forge" || loader == "neoforge" {
        let l: &'static str = if loader == "forge" { "forge" } else { "neoforge" };
        return find_jar(l, game_version).map(|_| l);
    }
    if find_jar("fabric", game_version).is_some() {
        return Some("fabric");
    }
    (loader == "vanilla" && find_jar("forge", game_version).is_some() && is_old_forge(game_version)).then_some("forge")
}

pub fn companion_jar(loader: &str, game_version: &str) -> Option<&'static str> {
    companion_loader(loader, game_version).and_then(|l| find_jar(l, game_version))
}

fn role_letter(role: &str) -> &'static str {
    match role {
        "admin" => "a",
        "partner" => "p",
        "beta" => "b",
        _ => "",
    }
}

/// Image de la police du badge : quatre logos de 9 × 9 pixels côte à côte (Lithavo, administrateur, partenaire,
/// bêta-testeur), un caractère chacun ; et sa description.
fn role_badge_font() -> (Vec<u8>, String) {
    let rb = &*crate::data::ROLE_BADGES;
    let logo = &*crate::data::LOGO;
    let order: Vec<&str> = rb["BADGE_ORDER"].as_array().map(|a| a.iter().filter_map(|v| v.as_str()).collect()).unwrap_or_default();
    const SIZE: i32 = 9;
    let mut img = Image::new((SIZE as usize * order.len()) as u32, SIZE as u32);
    for (i, role) in order.iter().enumerate() {
        let colors = if *role == "member" { &logo["LOGO_PIXEL_COLORS"] } else { &rb["ROLE_PIXEL_COLORS"][*role] };
        for (y, row) in logo["LOGO_PIXELS"].as_array().into_iter().flatten().enumerate() {
            for (x, ch) in row.as_str().unwrap_or("").chars().enumerate() {
                if let Some(h) = colors[ch.to_string().as_str()].as_str().filter(|h| !h.is_empty()) {
                    let c = op(hex(h));
                    fill(&mut img, i as i32 * SIZE + x as i32, y as i32, 1, 1, |_, _| Some(c));
                }
            }
        }
    }
    let chars: String = order.iter().map(|r| rb["BADGE_GLYPHS"][*r].as_str().unwrap_or("")).collect();
    let text = json!({ "providers": [{ "type": "bitmap", "file": "lithavo_companion:font/badge.png", "ascent": 8, "height": 9, "chars": [chars] }] }).to_string();
    (encode_png(&img), text)
}

/// Police du badge, à côté des textures des cosmétiques.
async fn write_badge_font() -> Result<()> {
    let font = pack_dir().join("assets").join("lithavo_companion");
    let json_file = font.join("font").join("badge.json");
    let single = p::root().join("cosmetics").join("pack-police").join("assets").join("minecraft").join("font").join("default.json");
    let (png, text) = role_badge_font();
    let same = |f: PathBuf| {
        let text = text.clone();
        async move { tokio::fs::read_to_string(&f).await.map(|t| t == text).unwrap_or(false) }
    };
    if same(json_file.clone()).await && same(single.clone()).await {
        return Ok(());
    }
    write_text_atomic(&font.join("textures").join("font").join("badge.png"), &png).await?;
    // jusqu'à la 1.15, le jeu n'a qu'une police : le logo lui est ajouté, dans un pack à part
    write_text_atomic(&single, text.as_bytes()).await?;
    write_text_atomic(&json_file, text.as_bytes()).await?;
    Ok(())
}

fn file_stem(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Copie du mod rangée comme dans un dépôt Maven, hors du dossier du launcher (une mise à jour peut le remplacer
/// pendant une partie).
async fn maven_copy(jar: &Path) -> Result<(PathBuf, String, PathBuf)> {
    let bytes = tokio::fs::read(jar).await?;
    let stem = file_stem(jar);
    let version = format!("{stem}-{}-{}", companion_version(), &sha1(&bytes)[..8]);
    let repo = p::root().join("companion").join("maven");
    let base = repo.join("lithavo").join("companion");
    let file = base.join(&version).join(format!("companion-{version}.jar"));
    if !exists(&file).await {
        // les versions précédentes ne servent plus
        if let Ok(mut rd) = tokio::fs::read_dir(&base).await {
            while let Ok(Some(e)) = rd.next_entry().await {
                if e.file_name().to_string_lossy().starts_with(&format!("{stem}-")) {
                    let _ = tokio::fs::remove_dir_all(e.path()).await;
                }
            }
        }
        write_text_atomic(&file, &bytes).await?;
    }
    Ok((repo, version, file))
}

/// Forge jusqu'à la 1.20.2 et NeoForge prennent un mod de plus par ses coordonnées Maven.
async fn maven_args(jar: &Path) -> Result<Vec<String>> {
    let (repo, version, _) = maven_copy(jar).await?;
    Ok(vec!["--fml.mavenRoots".into(), repo.to_string_lossy().into_owned(), "--fml.mods".into(), format!("lithavo:companion:{version}")])
}

/// Forge 1.20.4 et suivants (lanceur « bootstrap » 2) et NeoForge 1.21.10 et suivants (FancyModLoader 10) ignorent
/// ces arguments : un mod placé dans le classpath y est trouvé comme le jar du loader lui-même.
fn mod_on_classpath(libs: &[ResolvedLib]) -> bool {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^net\.(minecraftforge:bootstrap|neoforged\.fancymodloader:loader):(\d+)\.").unwrap());
    libs.iter().any(|l| match RE.captures(&l.name) {
        Some(m) => m[2].parse::<u64>().unwrap_or(0) >= if &m[1] == "minecraftforge:bootstrap" { 2 } else { 10 },
        None => false,
    })
}

async fn version_dirs() -> Vec<String> {
    let mut out = vec![];
    if let Ok(mut rd) = tokio::fs::read_dir(p::versions()).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            out.push(e.file_name().to_string_lossy().into_owned());
        }
    }
    out
}

/// Profil Fabric Loader pour une instance sans loader : le mod a besoin d'un loader pour se charger. Celui déjà
/// installé pour cette version du jeu est réutilisé (aucune connexion nécessaire).
async fn fabric_profile(game_version: &str) -> Result<String> {
    let suffix = format!("-{game_version}");
    let number = |d: &str| -> Option<Vec<f64>> {
        let mid = d.strip_prefix("fabric-loader-")?.strip_suffix(&suffix)?;
        mid.split('.').map(|p| if p.is_empty() { Some(0.0) } else { p.parse::<f64>().ok() }).collect()
    };
    let mut have: Vec<(String, Vec<f64>)> = version_dirs().await.into_iter().filter_map(|d| number(&d).map(|n| (d, n))).collect();
    // la version la plus récente d'abord
    have.sort_by(|(_, a), (_, b)| {
        for (i, x) in b.iter().enumerate() {
            let d = x - a.get(i).copied().unwrap_or(0.0);
            if d != 0.0 {
                return d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal);
            }
        }
        std::cmp::Ordering::Equal
    });
    if let Some((best, _)) = have.into_iter().next() {
        return Ok(best);
    }
    crate::loaders::install_loader("fabric", game_version, None, &InstallOptions::default()).await
}

/// Comparaison « naturelle » (les nombres par valeur), comme localeCompare avec numeric.
fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    fn chunks(s: &str) -> Vec<(bool, String)> {
        let mut out: Vec<(bool, String)> = vec![];
        for c in s.chars() {
            let d = c.is_ascii_digit();
            match out.last_mut() {
                Some((kd, t)) if *kd == d => t.push(c),
                _ => out.push((d, c.to_string())),
            }
        }
        out
    }
    let (ca, cb) = (chunks(a), chunks(b));
    for (x, y) in ca.iter().zip(cb.iter()) {
        let o = if x.0 && y.0 {
            let (nx, ny) = (x.1.trim_start_matches('0'), y.1.trim_start_matches('0'));
            nx.len().cmp(&ny.len()).then_with(|| nx.cmp(ny))
        } else {
            x.1.to_lowercase().cmp(&y.1.to_lowercase())
        };
        if o != std::cmp::Ordering::Equal {
            return o;
        }
    }
    ca.len().cmp(&cb.len())
}

/// Même chose avec Forge, pour les versions où le mod n'existe que pour lui (1.7 à 1.12).
async fn forge_profile(game_version: &str) -> Result<String> {
    let prefix = format!("{game_version}-");
    let mut have: Vec<String> = version_dirs().await.into_iter().filter(|d| d.starts_with(&prefix) && d.to_lowercase().contains("forge")).collect();
    have.sort_by(|a, b| natural_cmp(b, a));
    for id in have {
        if crate::loaders::profile_ready(&id).await {
            return Ok(id);
        }
    }
    crate::loaders::install_loader("forge", game_version, None, &InstallOptions::default()).await
}

/// Chemin relatif de `to` depuis `from` (comme path.relative sous Windows) ; absolu s'ils sont sur deux disques.
fn relative(from: &Path, to: &Path) -> PathBuf {
    let norm = |c: &Component| c.as_os_str().to_string_lossy().to_lowercase();
    let (fa, ta): (Vec<Component>, Vec<Component>) = (from.components().collect(), to.components().collect());
    if fa.first().map(norm) != ta.first().map(norm) {
        return to.to_path_buf();
    }
    let common = fa.iter().zip(ta.iter()).take_while(|(a, b)| norm(a) == norm(b)).count();
    let mut out = PathBuf::new();
    for _ in common..fa.len() {
        out.push("..");
    }
    for c in &ta[common..] {
        out.push(c.as_os_str());
    }
    out
}

/// Forge 1.7 à 1.12 prend des mods de plus par « --mods », avec des chemins partant du dossier du jeu. Jar sur un
/// autre disque, ou chemin contenant une virgule : il est copié dans un dossier caché de l'instance.
async fn old_forge_args(jar: &Path, game_dir: &Path) -> Result<Vec<String>> {
    let mut rel = relative(game_dir, jar);
    if rel.is_absolute() || rel.to_string_lossy().contains(',') {
        rel = PathBuf::from(".lithavo").join(jar.file_name().unwrap_or_default());
        write_text_atomic(&game_dir.join(&rel), &tokio::fs::read(jar).await?).await?;
    }
    Ok(vec!["--mods".into(), rel.to_string_lossy().replace('\\', "/")])
}

const FORGE_MAVEN: &str = "https://maven.minecraftforge.net/";
const MIXIN: (&str, &str) = ("org.spongepowered:mixin:0.8.2", "1cf212283d26f706fd3074318870bebd14d2a9ed");

/// Modules d'ASM demandés par Mixin, pour la version d'ASM de Forge.
fn asm_modules(asm: &str) -> Option<[(&'static str, &'static str); 2]> {
    match asm {
        "6.2" => Some([("org.ow2.asm:asm-analysis:6.2", "c7d9a90d221cbb977848d2c777eb3aa7637e89df"), ("org.ow2.asm:asm-util:6.2", "a9690730f92cc79eeadc20e400ebb41eccce10b1")]),
        "7.2" => Some([("org.ow2.asm:asm-analysis:7.2", "b6e6abe057f23630113f4167c34bda7086691258"), ("org.ow2.asm:asm-util:7.2", "a3ae34e57fa8a4040e28247291d0cc3d6b8c7bcf")]),
        _ => None,
    }
}

/// Forge fournit Mixin, dont le mod a besoin, depuis la 1.15.2 seulement. Avant, la bibliothèque officielle est
/// ajoutée au lancement, depuis le dépôt de Forge. Rien n'est ajouté si un mod de l'instance s'en charge déjà
/// (MixinBootstrap).
async fn mixin_libraries(libs: &[ResolvedLib], game_dir: &Path) -> Result<Vec<PathBuf>> {
    let has = |prefix: &str| libs.iter().find(|l| l.name.starts_with(prefix));
    let asm = has("org.ow2.asm:asm:").and_then(|l| l.name.split(':').nth(2)).unwrap_or("").to_string();
    if has("org.spongepowered:mixin:").is_some() {
        return Ok(vec![]);
    }
    let Some(modules) = asm_modules(&asm).filter(|_| has("cpw.mods:modlauncher:").is_some()) else {
        return Err(anyhow!(tr!("cette version de Forge n’a pas Mixin")));
    };
    static BOOT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)mixin-?bootstrap.*\.jar$").unwrap());
    if let Ok(mut rd) = tokio::fs::read_dir(game_dir.join("mods")).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            if BOOT.is_match(&e.file_name().to_string_lossy()) {
                return Ok(vec![]);
            }
        }
    }
    let mut wanted = vec![MIXIN];
    for (name, sum) in modules {
        let unversioned = &name[..name.rfind(':').map(|i| i + 1).unwrap_or(0)];
        if has(unversioned).is_none() {
            wanted.push((name, sum));
        }
    }
    let items: Vec<DlItem> = wanted
        .iter()
        .map(|(name, sum)| DlItem { url: format!("{FORGE_MAVEN}{}", maven_path(name)), path: p::libraries().join(maven_path(name)), sha1: Some(sum.to_string()), ..Default::default() })
        .collect();
    let paths = items.iter().map(|i| i.path.clone()).collect();
    download_all(items, &DlOptions::default()).await?;
    Ok(paths)
}

fn s_str<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}

fn cfg_str<'a>(cfg: &'a Map<String, Value>, k: &str) -> &'a str {
    cfg.get(k).and_then(|v| v.as_str()).unwrap_or("")
}

fn layout_for(s: &Value, cfg: &Map<String, Value>) -> &'static str {
    let loader = cfg_str(cfg, "loader");
    let menu = match cfg.get("menuPack") {
        Some(v) if !v.is_null() => truthy(v),
        _ => truthy(&s["menuEnabled"]),
    };
    if (loader == "fabric" || loader == "quilt") && cfg_str(cfg, "gameVersion") == "1.21.1" && menu && s_str(s, "menuLayout") == "lithavo" {
        "lithavo"
    } else {
        "vanilla"
    }
}

fn companion_files() -> PathBuf {
    p::root().join("companion")
}
fn config_path(id: &str) -> PathBuf {
    companion_files().join(format!("{id}.json"))
}
fn ask_path(id: &str) -> PathBuf {
    companion_files().join(format!("{id}.ask.json"))
}
/// Tenues des autres joueurs, dessinées par cette version du launcher.
fn looks_dir() -> PathBuf {
    companion_files().join("looks").join(format!("{}-{ART_VERSION}", crate::net::APP_VERSION))
}

/// Définition d'une émote lue par le mod.
fn emote_json(e: &Value, name: Option<&str>) -> Value {
    let mut o = Map::new();
    o.insert("id".into(), e["id"].clone());
    if let Some(n) = name.filter(|n| !n.is_empty()) {
        o.insert("name".into(), json!(n));
    }
    o.insert("duration".into(), e["duration"].clone());
    o.insert("loop".into(), json!(truthy(&e["loop"])));
    if !e["thumb"].is_null() {
        o.insert("thumb".into(), e["thumb"].clone());
    }
    o.insert("tracks".into(), e["tracks"].clone());
    Value::Object(o)
}

/// Code de touche GLFW d'une lettre (B par défaut).
fn glfw_key(k: &str) -> u32 {
    let b = k.as_bytes();
    if b.len() == 1 && b[0].is_ascii_uppercase() {
        b[0] as u32
    } else {
        66
    }
}

fn emotes_json(s: &Value, list: &[Value]) -> Value {
    let key = s["emotes"]["key"].as_str().unwrap_or("");
    json!({
        "key": glfw_key(key),
        "camera": s["emotes"]["camera"],
        "title": tr!("Émotes"),
        // deux lignes courtes : une seule ligne passait sous les notifications du jeu (en haut à droite)
        "hint": [tr!("Visez une émote et relâchez {0}", key), tr!("Clic ou touches 1 à 8 · Échap pour fermer")],
        "list": list.iter().map(|e| {
            let id = s_str(e, "id");
            let name = crate::data::item_name(&format!("emote:{id}"));
            emote_json(e, Some(if name.is_empty() { id } else { &name }))
        }).collect::<Vec<_>>(),
    })
}

/// Toutes les émotes du catalogue : le jeu les lit quand un autre joueur en lance une.
async fn write_emote_catalog() -> Result<PathBuf> {
    let list: Vec<Value> = crate::data::EMOTES["EMOTES"].as_array().into_iter().flatten().map(|e| emote_json(e, None)).collect();
    let text = json!({ "list": list }).to_string();
    let file = companion_files().join(format!("emotes-{}.json", &sha1(text.as_bytes())[..10]));
    if !exists(&file).await {
        write_text_atomic(&file, text.as_bytes()).await?;
    }
    Ok(file)
}

/// Objets portés, tels que le mod les lit : textures (dans le pack « lithavo_look ») et groupes de boîtes.
async fn describe(worn: &Value) -> Result<Value> {
    let groups = cosmetic_groups(worn);
    let mut textures = Map::new();
    for (k, f) in write_textures(worn).await? {
        let (w, h) = groups
            .iter()
            .find(|g| g["texture"] == k.as_str())
            .and_then(|g| g["size"].as_array().map(|s| (s[0].as_u64().unwrap_or(0) as u32, s[1].as_u64().unwrap_or(0) as u32)))
            .filter(|(w, h)| *w > 0 && *h > 0)
            .unwrap_or_else(|| texture_size(&k));
        let name = f.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        textures.insert(k, json!({ "id": format!("{NAMESPACE}:textures/{name}"), "w": w, "h": h }));
    }
    Ok(json!({ "textures": textures, "groups": groups }))
}

// ------------------------------------------------------------------ demandes du jeu (autres joueurs, émotes)

struct Asked {
    looks: HashSet<String>,
    emote: f64,
    since: u64,
    seen: Option<std::time::SystemTime>,
}

static ASKED: LazyLock<Mutex<HashMap<String, Asked>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static WATCHING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

async fn answer(id: &str) -> Result<()> {
    let req: Value = crate::util::read_json_or(&ask_path(id), Value::Null).await;
    if !req.is_object() {
        return Ok(());
    }
    let mut to_draw: Vec<String> = vec![];
    {
        let mut asked = ASKED.lock().unwrap();
        let Some(done) = asked.get_mut(id) else { return Ok(()) };
        let n = req["emote"]["n"].as_f64().or_else(|| req["emote"]["n"].as_str().and_then(|s| s.trim().parse().ok())).filter(|n| !n.is_nan()).unwrap_or(0.0);
        if n > done.emote {
            done.emote = n;
            if let Some(emote) = req["emote"]["id"].as_str() {
                let (key, emote, looped) = (id.to_string(), emote.to_string(), truthy(&req["emote"]["loop"]));
                tokio::spawn(async move { crate::badge::badge_emote(&key, &emote, looped).await });
            }
        }
        for look in req["looks"].as_array().into_iter().flatten().take(100) {
            let Some(look) = look.as_str() else { continue };
            if look.encode_utf16().count() > 400 || done.looks.contains(look) {
                continue;
            }
            done.looks.insert(look.to_string());
            to_draw.push(look.to_string());
        }
    }
    for look in to_draw {
        let file = looks_dir().join(format!("{}.json", &sha1(look.as_bytes())[..20]));
        let described = describe(&crate::shared::decode_look(&look)).await?;
        write_text_atomic(&file, described.to_string().as_bytes()).await?;
    }
    Ok(())
}

/// Surveille les demandes des jeux lancés par ce launcher (le jeu réécrit son fichier à chaque demande).
fn listen(id: &str) {
    ASKED.lock().unwrap().insert(id.to_string(), Asked { looks: HashSet::new(), emote: 0.0, since: now_ms(), seen: None });
    if WATCHING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    tokio::spawn(async {
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            // jeux en cours, ou lancés il y a peu (le processus démarre après la préparation)
            let ids: Vec<String> = ASKED
                .lock()
                .unwrap()
                .iter()
                .filter(|(id, a)| crate::core::game::is_running(id) || now_ms().saturating_sub(a.since) < 120_000)
                .map(|(id, _)| id.clone())
                .collect();
            for id in ids {
                let Ok(meta) = tokio::fs::metadata(ask_path(&id)).await else { continue };
                let modified = meta.modified().ok();
                let changed = {
                    let mut asked = ASKED.lock().unwrap();
                    match asked.get_mut(&id) {
                        Some(a) if a.seen != modified => {
                            a.seen = modified;
                            true
                        }
                        _ => false,
                    }
                };
                if changed {
                    if let Err(e) = answer(&id).await {
                        eprintln!("[companion] {e}");
                    }
                }
            }
        }
    });
}

/// Textures et tenues non utilisées depuis un mois (redessinées au besoin).
async fn purge_looks() -> Result<()> {
    let limit = std::time::SystemTime::now() - std::time::Duration::from_secs(30 * 86400);
    let looks = companion_files().join("looks");
    let current = looks_dir().file_name().map(|n| n.to_os_string()).unwrap_or_default();
    if let Ok(mut rd) = tokio::fs::read_dir(&looks).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            if e.file_name() != current {
                let _ = tokio::fs::remove_dir_all(e.path()).await;
            }
        }
    }
    for d in [looks_dir(), tex_dir()] {
        let Ok(mut rd) = tokio::fs::read_dir(&d).await else { continue };
        while let Ok(Some(e)) = rd.next_entry().await {
            let Ok(meta) = e.metadata().await else { continue };
            let used = [meta.modified().ok(), meta.accessed().ok()].into_iter().flatten().max();
            if used.is_some_and(|t| t < limit) {
                let _ = tokio::fs::remove_file(e.path()).await;
            }
        }
    }
    Ok(())
}

async fn write_config(s: &Value, cfg: &Map<String, Value>) -> Result<PathBuf> {
    let id = cfg_str(cfg, "id");
    let file = config_path(id);
    write_badge_font().await?;
    let mut json = Map::new();
    json.insert("version".into(), json!(2));
    json.insert("accent".into(), s["accent"].clone());
    json.insert("pack".into(), json!(pack_dir().to_string_lossy()));
    if truthy(&s["badge"]) {
        let mut badge = Map::new();
        badge.insert("api".into(), json!(crate::badge::badge_api()));
        badge.insert("ask".into(), json!(ask_path(id).to_string_lossy()));
        if truthy(&s["showOthers"]) {
            badge.insert("others".into(), json!({ "looks": looks_dir().to_string_lossy(), "emotes": write_emote_catalog().await?.to_string_lossy() }));
        }
        badge.insert("share".into(), s["shareLook"].clone());
        // badge du joueur lui-même : celui de son rôle Lithavo (les autres viennent de l'API)
        badge.insert("role".into(), json!(role_letter(&crate::role_state::role_of(None).role)));
        json.insert("badge".into(), Value::Object(badge));
    }
    json.insert("layout".into(), json!(layout_for(s, cfg)));
    json.insert("cosmetics".into(), describe(&crate::look::worn_cosmetics(s).await).await?);
    json.insert("emotes".into(), emotes_json(s, &crate::look::worn_emotes(s).await));
    let mut buf = Vec::new();
    let mut ser = serde_json::Serializer::with_formatter(&mut buf, serde_json::ser::PrettyFormatter::with_indent(b" "));
    serde::Serialize::serialize(&Value::Object(json), &mut ser)?;
    write_text_atomic(&file, &buf).await?;
    Ok(file)
}

#[derive(Default, Clone, Debug)]
pub struct CompanionLaunch {
    /// arguments pour Java, puis pour le jeu
    pub args: Vec<String>,
    pub game_args: Vec<String>,
    /// bibliothèques à ajouter à celles du jeu
    pub classpath: Vec<PathBuf>,
    /// instance sans loader : profil Fabric ou Forge à lancer à la place de celui du jeu seul
    pub version_id: Option<String>,
    pub info: String,
}

/// Ce qu'il faut ajouter au lancement pour charger le mod, sans toucher au dossier mods de l'instance ; rien si la
/// version n'est pas prise en charge ou si rien n'est activé.
pub async fn prepare_companion(s: &Value, cfg: &Map<String, Value>, game_dir: &Path, libs: &[ResolvedLib]) -> Result<CompanionLaunch> {
    let none = |info: String| Ok(CompanionLaunch { info, ..Default::default() });
    let (loader_cfg, gv) = (cfg_str(cfg, "loader"), cfg_str(cfg, "gameVersion"));
    let Some(name) = companion_jar(loader_cfg, gv) else {
        return none(tr!("pas encore disponible pour cette version du jeu et ce loader"));
    };
    let jar = companion_dir().join(name);
    let dressed = has_cosmetics(&crate::look::worn_cosmetics(s).await) || !crate::look::worn_emotes(s).await.is_empty();
    // sans loader, Fabric Loader n'est ajouté que si le joueur porte quelque chose et garde ce réglage
    if loader_cfg == "vanilla" && !truthy(&s["companionVanilla"]) {
        return none(tr!("désactivé sur les instances sans loader"));
    }
    if !dressed && (loader_cfg == "vanilla" || (!truthy(&s["badge"]) && layout_for(s, cfg) != "lithavo")) {
        return none(tr!("désactivé"));
    }
    if !exists(&jar).await {
        return none(tr!("indisponible (mod introuvable)"));
    }
    let loader = companion_loader(loader_cfg, gv).unwrap_or("");
    let old = loader == "forge" && is_old_forge(gv);
    // Forge lit toujours le dossier mods : s'il en contient, l'instance sans loader reste telle quelle
    if loader_cfg == "vanilla" && old {
        if let Ok(mut rd) = tokio::fs::read_dir(game_dir.join("mods")).await {
            while let Ok(Some(e)) = rd.next_entry().await {
                let n = e.file_name().to_string_lossy().to_lowercase();
                if n.ends_with(".jar") || n.ends_with(".zip") {
                    return none(tr!("désactivé : cette instance sans loader contient des mods"));
                }
            }
        }
    }
    static V114: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^1\.1[45](\.|$)").unwrap());
    let mut classpath = if loader == "forge" && V114.is_match(gv) { mixin_libraries(libs, game_dir).await? } else { vec![] };
    let on_classpath = (loader == "forge" || loader == "neoforge") && !old && mod_on_classpath(libs);
    let version_id = if loader_cfg == "vanilla" { Some(if old { forge_profile(gv).await? } else { fabric_profile(gv).await? }) } else { None };
    let _ = purge_looks().await;
    let file = write_config(s, cfg).await?;
    let _ = tokio::fs::remove_file(ask_path(cfg_str(cfg, "id"))).await;
    listen(cfg_str(cfg, "id"));
    let jar_s = jar.to_string_lossy().into_owned();
    let mut args = vec![format!("-Dlithavo.companion={}", file.to_string_lossy())];
    let mut game_args: Vec<String> = vec![];
    if old {
        game_args = old_forge_args(&jar, game_dir).await?;
    } else if on_classpath {
        classpath.push(maven_copy(&jar).await?.2);
    } else if loader != "fabric" {
        game_args = maven_args(&jar).await?;
    } else {
        args.push(format!("-Dfabric.addMods={jar_s}"));
    }
    // Quilt a son propre réglage ; sans loader, les mods d'une ancienne configuration restent ignorés
    if loader_cfg == "quilt" {
        args.push(format!("-Dloader.addMods={jar_s}"));
    }
    if version_id.is_some() && !old {
        let empty = companion_files().join("sans-mods");
        tokio::fs::create_dir_all(&empty).await?;
        args.push(format!("-Dfabric.modsFolder={}", empty.to_string_lossy()));
    }
    let info = if version_id.is_some() {
        tr!("chargé (cosmétiques, émotes et badge), avec {0} ajouté pour cette partie", if old { "Forge" } else { "Fabric Loader" })
    } else if layout_for(s, cfg) == "lithavo" {
        tr!("chargé (cosmétiques, émotes, badge et écran titre)")
    } else {
        tr!("chargé (cosmétiques, émotes et badge)")
    };
    Ok(CompanionLaunch { args, game_args, classpath, version_id, info })
}

/// Réglages modifiés : les jeux déjà lancés relisent leur configuration (cosmétiques appliqués à chaud).
pub async fn refresh_companion_configs(s: &Value, instances: &[Map<String, Value>]) -> Result<()> {
    for cfg in instances {
        if exists(&config_path(cfg_str(cfg, "id"))).await {
            let _ = write_config(s, cfg).await;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chemins_relatifs() {
        assert_eq!(relative(Path::new(r"C:\a\b\jeu"), Path::new(r"C:\a\res\mod.jar")), PathBuf::from(r"..\..\res\mod.jar"));
        assert!(relative(Path::new(r"D:\jeu"), Path::new(r"C:\res\mod.jar")).is_absolute());
        assert_eq!(natural_cmp("1.12.2-forge-14.23.5.2860", "1.12.2-forge-14.23.5.859"), std::cmp::Ordering::Greater);
    }

    /// Compare chaque texture à celle de la version TypeScript (empreintes produites par un script à part :
    /// LITHAVO_TEXTURES_TS=<fichier> cargo test textures_identiques -- --ignored).
    #[test]
    #[ignore]
    fn textures_identiques() {
        use sha1::{Digest, Sha1};
        let file = std::env::var("LITHAVO_TEXTURES_TS").expect("LITHAVO_TEXTURES_TS");
        let expected: Map<String, Value> = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        let mut bad = vec![];
        for (key, want) in &expected {
            let (slot, spec) = key.split_once('|').unwrap();
            let spec: Value = serde_json::from_str(spec).unwrap();
            let img = draw(slot, &spec);
            let got = format!("{}x{}:{}", img.width, img.height, hex::encode(Sha1::digest(&img.data)));
            if &got != want.as_str().unwrap() {
                bad.push(key.clone());
            }
        }
        assert!(bad.is_empty(), "{} textures sur {} diffèrent :\n{}", bad.len(), expected.len(), bad.join("\n"));
    }

    /// Même chose pour la géométrie envoyée au mod (fichier « …-groups.json » à côté).
    #[test]
    #[ignore]
    fn geometrie_identique() {
        let file = std::env::var("LITHAVO_TEXTURES_TS").expect("LITHAVO_TEXTURES_TS").replace(".json", "-groups.json");
        let expected: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        let bad: Vec<String> = expected.iter().filter(|e| Value::Array(cosmetic_groups(&e["config"])) != e["groups"]).map(|e| e["config"].to_string()).collect();
        assert!(bad.is_empty(), "{} tenues sur {} diffèrent, dont :\n{}\nattendu {}\nobtenu {}", bad.len(), expected.len(), bad[..bad.len().min(5)].join("\n"),
            expected.iter().find(|e| Value::Array(cosmetic_groups(&e["config"])) != e["groups"]).map(|e| e["groups"].to_string()).unwrap_or_default(),
            expected.iter().find(|e| Value::Array(cosmetic_groups(&e["config"])) != e["groups"]).map(|e| Value::Array(cosmetic_groups(&e["config"])).to_string()).unwrap_or_default());
    }

    #[test]
    fn mod_disponible() {
        assert_eq!(companion_loader("quilt", "1.21.1"), Some("fabric"));
        assert_eq!(companion_loader("vanilla", "1.12.2"), Some("forge"));
        assert!(companion_jar("forge", "1.7.10").is_some());
    }
}
