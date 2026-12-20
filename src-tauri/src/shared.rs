//! Fonctions communes à l'interface et au moteur (portées de src/shared) : boutique, tenue partagée, versions.
use serde_json::{json, Map, Value};
use std::collections::HashSet;

use crate::data::{item_by_id, SHOP};

// ------------------------------------------------------------------ boutique

pub const SHOP_SLOTS: [&str; 7] = ["cape", "wings", "halo", "hat", "companion", "back", "face"];

pub fn catalog() -> Vec<Value> {
    SHOP["CATALOG"].as_array().cloned().unwrap_or_default()
}

pub fn role_items_all() -> Vec<Value> {
    SHOP["ROLE_ITEMS"].as_array().cloned().unwrap_or_default()
}

/// Objets débloqués par un rôle : ceux du rôle, ou tous pour un administrateur.
pub fn role_items(role: &str) -> Vec<Value> {
    role_items_all().into_iter().filter(|i| role == "admin" || (!role.is_empty() && i["role"] == role)).collect()
}

/// Nom de l'émote (« wave ») d'un objet « emote:wave ».
pub fn emote_id_of(item_id: &str) -> Option<&str> {
    item_id.strip_prefix("emote:")
}

pub fn price_of(i: &Value) -> i64 {
    if crate::util::truthy(&i["free"]) {
        return 0;
    }
    SHOP["RARITY_PRICE"][i["rarity"].as_str().unwrap_or("")].as_i64().unwrap_or(0)
}

/// Objet correspondant à ce qui est équipé dans un emplacement.
pub fn item_id_of(slot: &str, v: &Value) -> Option<String> {
    if v.is_null() || v == &Value::Bool(false) {
        return None;
    }
    let style = v["style"].as_str().map(String::from).unwrap_or_else(|| if slot == "companion" { "cube".into() } else { String::new() });
    Some(if style.is_empty() { slot.to_string() } else { format!("{slot}:{style}") })
}

/// Retire ce qui n'est pas possédé (le jeu n'affiche que les objets débloqués).
pub fn filter_owned(c: &Value, owned: &HashSet<String>) -> Value {
    let mut out = c.as_object().cloned().unwrap_or_default();
    let keys: Vec<String> = out.keys().cloned().collect();
    for slot in keys {
        if let Some(id) = item_id_of(&slot, &out[&slot]) {
            if !owned.contains(&id) {
                out.insert(slot, Value::Null);
            }
        }
    }
    Value::Object(out)
}

pub fn economy(k: &str) -> f64 {
    SHOP["ECONOMY"][k].as_f64().unwrap_or(0.0)
}

pub fn daily_bonus(streak: i64) -> i64 {
    (economy("bonusBase") + economy("bonusStep") * ((streak - 1).max(0) as f64).min(economy("bonusMaxSteps"))) as i64
}

pub fn featured_price(i: &Value) -> i64 {
    ((price_of(i) as f64 * (1.0 - economy("featuredDiscount"))) / 10.0).round() as i64 * 10
}

fn imul(a: u32, b: u32) -> u32 {
    a.wrapping_mul(b)
}

/// Tirage déterministe de la vitrine du jour parmi les objets encore à débloquer.
pub fn pick_featured(day: &str, candidates: &[Value]) -> Vec<Value> {
    let score = |id: &str| -> u32 {
        let mut h: u32 = 2166136261;
        // charCodeAt : unités UTF-16, comme en JavaScript
        for ch in format!("{day}|{id}").encode_utf16() {
            h = imul(h ^ ch as u32, 16777619);
        }
        h = imul(h ^ (h >> 15), 2246822507);
        h = imul(h ^ (h >> 13), 3266489909);
        h ^ (h >> 16)
    };
    let mut v: Vec<(u32, Value)> = candidates.iter().map(|it| (score(it["id"].as_str().unwrap_or("")), it.clone())).collect();
    v.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1["id"].as_str().unwrap_or("").cmp(b.1["id"].as_str().unwrap_or(""))));
    v.into_iter().take(economy("featuredCount") as usize).map(|x| x.1).collect()
}

// ------------------------------------------------------------------ tenue partagée

fn hex6(s: &str) -> bool {
    s.len() == 6 && s.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
}

/// Tenue transmise aux autres joueurs : « cape=strates,7c6cff,1a1230;wings=ange,ffffff ».
pub fn encode_look(c: &Value) -> String {
    let mut out = vec![];
    for slot in SHOP_SLOTS {
        let v = &c[slot];
        if v.is_null() || !v.is_object() {
            continue;
        }
        if item_id_of(slot, v).and_then(|id| item_by_id(&id)).is_none() {
            continue;
        }
        let mut colors = vec![v["color"].as_str().unwrap_or("").chars().skip(1).collect::<String>().to_lowercase()];
        if let Some(c2) = v["color2"].as_str().filter(|s| !s.is_empty()) {
            colors.push(c2.chars().skip(1).collect::<String>().to_lowercase());
        }
        if colors.iter().all(|x| hex6(x)) {
            out.push(format!("{slot}={},{}", v["style"].as_str().unwrap_or(""), colors.join(",")));
        }
    }
    out.join(";")
}

/// Tenue reçue ; un objet inconnu est ignoré, le reste est gardé.
pub fn decode_look(look: &str) -> Value {
    let mut out = Map::new();
    for s in SHOP_SLOTS {
        out.insert(s.into(), Value::Null);
    }
    if look.len() > 400 {
        return Value::Object(out);
    }
    let re = regex::Regex::new(r"^([a-z]+)=([a-z0-9-]*),([0-9a-f]{6})(?:,([0-9a-f]{6}))?$").unwrap();
    for part in look.split(';') {
        let Some(m) = re.captures(part) else { continue };
        let slot = &m[1];
        if !SHOP_SLOTS.contains(&slot) || (slot == "cape") != m.get(4).is_some() {
            continue;
        }
        let mut v = Map::new();
        if !m[2].is_empty() {
            v.insert("style".into(), json!(&m[2]));
        }
        v.insert("color".into(), json!(format!("#{}", &m[3])));
        if let Some(c2) = m.get(4) {
            v.insert("color2".into(), json!(format!("#{}", c2.as_str())));
        }
        let v = Value::Object(v);
        if item_id_of(slot, &v).and_then(|id| item_by_id(&id)).is_some() {
            out.insert(slot.into(), v);
        }
    }
    Value::Object(out)
}

// ------------------------------------------------------------------ versions de Lithavo

fn version_re() -> regex::Regex {
    regex::Regex::new(r"^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$").unwrap()
}

pub fn is_beta(v: &str) -> bool {
    regex::Regex::new(r"-beta\.\d+$").unwrap().is_match(v)
}

fn base_of(m: &regex::Captures) -> String {
    if &m[3] == "0" {
        format!("{}.{}", &m[1], &m[2])
    } else {
        format!("{}.{}.{}", &m[1], &m[2], &m[3])
    }
}

/// « 1.0 », « 1.0.2 », « bêta 1.0 », « bêta 1.0 (révision 3) »
pub fn version_label(v: &str) -> String {
    let re = version_re();
    let Some(m) = re.captures(v) else { return v.to_string() };
    let base = base_of(&m);
    let beta = m.get(4).and_then(|x| regex::Regex::new(r"^beta\.(\d+)$").unwrap().captures(x.as_str()).map(|c| c[1].to_string()));
    match beta {
        None => base,
        Some(n) if n.parse::<u64>().unwrap_or(0) > 1 => crate::tr!("bêta {0} (révision {1})", base, n),
        Some(_) => crate::tr!("bêta {0}", base),
    }
}

/// Nom du fichier de l'installateur : lithavomc-1.0.exe, lithavomc-beta1.0.exe
pub fn installer_name(v: &str) -> String {
    let re = version_re();
    let Some(m) = re.captures(v) else { return format!("lithavomc-{v}.exe") };
    let base = base_of(&m);
    if is_beta(v) {
        format!("lithavomc-beta{base}.exe")
    } else {
        format!("lithavomc-{base}.exe")
    }
}

/// Ordre des versions (règles semver). Négatif : a plus ancienne.
pub fn compare_versions(a: &str, b: &str) -> i64 {
    let re = version_re();
    let (Some(pa), Some(pb)) = (re.captures(a), re.captures(b)) else {
        return match a.cmp(b) {
            std::cmp::Ordering::Less => -1,
            std::cmp::Ordering::Equal => 0,
            std::cmp::Ordering::Greater => 1,
        };
    };
    for i in 1..=3 {
        let (x, y): (i64, i64) = (pa[i].parse().unwrap_or(0), pb[i].parse().unwrap_or(0));
        if x != y {
            return x - y;
        }
    }
    match (pa.get(4), pb.get(4)) {
        (None, None) => return 0,
        (Some(_), None) => return -1,
        (None, Some(_)) => return 1,
        _ => {}
    }
    let x: Vec<&str> = pa[4].split('.').collect();
    let y: Vec<&str> = pb[4].split('.').collect();
    for i in 0..x.len().max(y.len()) {
        let (Some(xi), Some(yi)) = (x.get(i), y.get(i)) else { return if x.get(i).is_none() { -1 } else { 1 } };
        let nx = !xi.is_empty() && xi.chars().all(|c| c.is_ascii_digit());
        let ny = !yi.is_empty() && yi.chars().all(|c| c.is_ascii_digit());
        if nx && ny {
            let (a, b): (i64, i64) = (xi.parse().unwrap_or(0), yi.parse().unwrap_or(0));
            if a != b {
                return a - b;
            }
        }
        if nx != ny {
            return if nx { -1 } else { 1 };
        }
        if !nx && xi != yi {
            return if xi < yi { -1 } else { 1 };
        }
    }
    0
}
