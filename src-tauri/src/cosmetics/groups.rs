//! Géométrie des cosmétiques envoyée au mod Lithavo Companion (src/shared/cosmetics.ts, cosmeticGroups) : la même
//! que celle de l'aperçu 3D du launcher.
//!
//! Repère du modèle de joueur de Minecraft, en pixels de skin : origine à la base du cou, y vers le bas, avant du
//! joueur vers −z, côté droit du joueur vers −x.
use serde_json::{json, Map, Value};

use crate::data::MODEL_DEFS;

/// Nombre écrit comme en JavaScript : entier sans « .0 ».
pub fn n(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 9.0e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

fn v3(a: f64, b: f64, c: f64) -> Value {
    json!([n(a), n(b), n(c)])
}

/// Dimensions des textures (TEXTURE_SIZE).
pub fn texture_size(key: &str) -> (u32, u32) {
    match key {
        "cape" => (64, 32),
        "halo" => (32, 32),
        "hat" => (64, 32),
        "companion" => (32, 16),
        _ => (64, 64),
    }
}

pub const SLOTS: [&str; 7] = ["cape", "wings", "halo", "hat", "companion", "back", "face"];

/// Modèle décrit par des données (src/shared/items), ou None pour les objets d'origine dessinés à la main.
pub fn model_of(slot: &str, style: Option<&str>) -> Option<&'static Value> {
    let style = style.filter(|s| !s.is_empty())?;
    MODEL_DEFS.get(format!("{slot}:{style}")).filter(|m| m.is_object())
}

fn style_of<'a>(c: &'a Value, slot: &str) -> Option<&'a str> {
    c[slot]["style"].as_str()
}

fn worn(c: &Value, slot: &str) -> bool {
    c[slot].is_object()
}

/// Groupes affichés d'un modèle ; `lift` décale le tout vers le haut (auréole sur un chapeau).
fn model_groups(m: &Value, texture: &str, lift: f64) -> Vec<Value> {
    let def = &m["def"];
    let pack = &m["pack"];
    let f = |v: &Value| v.as_f64().unwrap_or(0.0);
    def["groups"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(i, g)| {
            let p = &g["pivot"];
            let mut o = Map::new();
            o.insert("id".into(), json!(format!("{texture}_{i}")));
            o.insert("attach".into(), def["attach"].clone());
            o.insert("texture".into(), json!(texture));
            o.insert("size".into(), pack["size"].clone());
            o.insert("pivot".into(), if p.is_array() { v3(f(&p[0]), f(&p[1]) - lift, f(&p[2])) } else { v3(0.0, 0.0 - lift, 0.0) });
            if !g["rot"].is_null() {
                o.insert("rotation".into(), g["rot"].clone());
            }
            if f(&g["scale"]) != 0.0 {
                o.insert("scale".into(), g["scale"].clone());
            }
            if !g["anim"].is_null() {
                o.insert("anim".into(), g["anim"].clone());
            }
            if g["glow"].as_bool() == Some(true) {
                o.insert("glow".into(), json!(true));
            }
            if let Some(h) = def["hideWith"].as_str().filter(|h| !h.is_empty()) {
                o.insert("hideWith".into(), json!(h));
            }
            let boxes: Vec<Value> = g["boxes"]
                .as_array()
                .into_iter()
                .flatten()
                .enumerate()
                .map(|(k, b)| {
                    let mut bx = Map::new();
                    bx.insert("uv".into(), pack["uv"][i][k].clone());
                    bx.insert("from".into(), b["from"].clone());
                    bx.insert("size".into(), b["size"].clone());
                    if f(&b["inflate"]) != 0.0 {
                        bx.insert("inflate".into(), b["inflate"].clone());
                    }
                    Value::Object(bx)
                })
                .collect();
            o.insert("boxes".into(), Value::Array(boxes));
            Value::Object(o)
        })
        .collect()
}

/// Hauteur de l'auréole au-dessus de chaque chapeau d'origine.
fn halo_over_hat(style: &str) -> Option<f64> {
    match style {
        "bonnet" | "couronne" => Some(-14.4),
        "haut-de-forme" => Some(-18.2),
        "sorcier" => Some(-21.0),
        "cornes" => Some(-15.0),
        _ => None,
    }
}

fn bx(uv: (i32, i32), from: (f64, f64, f64), size: (f64, f64, f64), inflate: Option<f64>) -> Value {
    let mut o = json!({ "uv": [uv.0, uv.1], "from": v3(from.0, from.1, from.2), "size": v3(size.0, size.1, size.2) });
    if let Some(i) = inflate {
        o["inflate"] = n(i);
    }
    o
}

/// Corne droite (côté −x), de la base à la pointe : x, y, z, taille, gonflement, zone de texture.
const HORN: [(f64, f64, f64, f64, f64, (i32, i32)); 4] = [(-5.8, -7.6, -1.6, 2.0, 0.3, (0, 0)), (-6.9, -9.8, -1.4, 2.0, 0.05, (8, 0)), (-7.4, -11.0, -0.9, 1.0, 0.2, (16, 0)), (-6.9, -12.1, -0.9, 1.0, 0.0, (20, 0))];

pub fn cosmetic_groups(c: &Value) -> Vec<Value> {
    let mut out: Vec<Value> = vec![];
    if worn(c, "wings") {
        let anim = |dir: i32| json!({ "flap": { "amp": 12, "period": 2.6, "dir": dir } });
        out.push(json!({ "id": "wing_right", "attach": "body", "texture": "wings", "pivot": v3(-1.5, 2.0, 2.5), "rotation": [0, 28, 0], "anim": anim(1), "hideWith": "chest",
            "boxes": [bx((0, 0), (-16.0, -4.0, 0.0), (16.0, 20.0, 1.0), None)] }));
        out.push(json!({ "id": "wing_left", "attach": "body", "texture": "wings", "pivot": v3(1.5, 2.0, 2.5), "rotation": [0, -28, 0], "anim": anim(-1), "hideWith": "chest",
            "boxes": [bx((0, 32), (0.0, -4.0, 0.0), (16.0, 20.0, 1.0), None)] }));
    }
    // au-dessus du chapeau éventuel
    let hat_model = model_of("hat", style_of(c, "hat"));
    let y = if !worn(c, "hat") {
        -11.0
    } else if let Some(m) = hat_model {
        (-11.0f64).min(m["top"].as_f64().unwrap_or(0.0) - 2.0)
    } else {
        halo_over_hat(style_of(c, "hat").unwrap_or("")).unwrap_or(-14.4)
    };
    if let Some(m) = model_of("halo", style_of(c, "halo")) {
        let lift = if style_of(c, "halo") == Some("soleil") { 0.0 } else { -11.0 - y };
        out.extend(model_groups(m, "halo", lift));
    } else if worn(c, "halo") {
        out.push(json!({ "id": "halo", "attach": "head", "texture": "halo", "pivot": v3(0.0, y, 0.0),
            "anim": { "bob": { "amp": 0.6, "period": 3.2 }, "spin": { "period": 12 } }, "glow": true,
            "boxes": [
                bx((0, 0), (-5.0, -0.5, -5.0), (10.0, 1.0, 1.0), None),
                bx((0, 0), (-5.0, -0.5, 4.0), (10.0, 1.0, 1.0), None),
                bx((0, 0), (-5.0, -0.5, -4.0), (1.0, 1.0, 8.0), None),
                bx((0, 0), (4.0, -0.5, -4.0), (1.0, 1.0, 8.0), None),
            ] }));
    }
    if let Some(m) = hat_model {
        out.extend(model_groups(m, "hat", 0.0));
    } else if worn(c, "hat") {
        let boxes: Vec<Value> = match style_of(c, "hat").unwrap_or("") {
            // bord large, cône en trois paliers et pointe pliée vers l'arrière
            "sorcier" => vec![
                bx((0, 0), (-6.5, -9.0, -6.5), (13.0, 1.0, 13.0), None),
                bx((0, 14), (-4.0, -12.0, -4.0), (8.0, 3.0, 8.0), Some(0.45)),
                bx((32, 14), (-3.0, -15.0, -2.6), (6.0, 3.0, 6.0), None),
                bx((32, 23), (-2.0, -17.0, -1.6), (4.0, 2.0, 4.0), None),
                bx((48, 23), (-1.0, -19.0, -0.2), (2.0, 2.0, 2.0), None),
            ],
            "cornes" => HORN
                .iter()
                .flat_map(|&(x, y, z, s, inflate, uv)| {
                    let h = if s == 1.0 { 1.0 } else { 2.0 };
                    [bx(uv, (x, y, z), (s, h, s), Some(inflate)), bx(uv, (-x - s, y, z), (s, h, s), Some(inflate))]
                })
                .collect(),
            "bonnet" => vec![
                bx((0, 0), (-4.0, -10.0, -4.0), (8.0, 4.0, 8.0), Some(0.75)),
                bx((0, 12), (-4.0, -7.0, -4.0), (8.0, 2.0, 8.0), Some(1.0)),
                bx((32, 0), (-1.0, -12.4, -1.0), (2.0, 2.0, 2.0), Some(0.35)),
            ],
            "couronne" => {
                let mut v = vec![bx((0, 0), (-4.0, -10.0, -4.0), (8.0, 3.0, 8.0), Some(0.7))];
                for (x, z) in [(-4.5, -4.5), (-0.5, -4.5), (3.5, -4.5), (3.5, -0.5), (3.5, 3.5), (-0.5, 3.5), (-4.5, 3.5), (-4.5, -0.5)] {
                    v.push(bx((32, 0), (x, -12.2, z), (1.0, 2.0, 1.0), Some(0.15)));
                }
                v
            }
            _ => vec![
                bx((0, 0), (-6.0, -9.0, -6.0), (12.0, 1.0, 12.0), None),
                bx((0, 13), (-4.0, -16.0, -4.0), (8.0, 7.0, 8.0), Some(0.4)),
                bx((32, 13), (-4.0, -10.0, -4.0), (8.0, 1.0, 8.0), Some(0.55)),
            ],
        };
        out.push(json!({ "id": "hat", "attach": "head", "texture": "hat", "pivot": [0, 0, 0], "hideWith": "helmet", "boxes": boxes }));
    }
    if let Some(m) = model_of("companion", style_of(c, "companion")) {
        out.extend(model_groups(m, "companion", 0.0));
    } else if worn(c, "companion") {
        out.push(if style_of(c, "companion") == Some("cristal") {
            json!({ "id": "companion", "attach": "body", "texture": "companion", "pivot": [-10, -3, 5],
                "anim": { "bob": { "amp": 1.3, "period": 3.4 }, "spin": { "period": 8 } }, "glow": true,
                "boxes": [
                    bx((0, 0), (-2.0, -2.0, -2.0), (4.0, 4.0, 4.0), None),
                    bx((16, 0), (-1.0, -4.0, -1.0), (2.0, 2.0, 2.0), Some(0.2)),
                    bx((16, 4), (-1.0, 2.0, -1.0), (2.0, 2.0, 2.0), Some(0.2)),
                    bx((24, 0), (-0.5, -5.2, -0.5), (1.0, 1.0, 1.0), None),
                    bx((24, 2), (-0.5, 4.2, -0.5), (1.0, 1.0, 1.0), None),
                ] })
        } else {
            json!({ "id": "companion", "attach": "body", "texture": "companion", "pivot": [-10, -3, 5],
                "anim": { "bob": { "amp": 1.1, "period": 2.8 }, "flap": { "amp": 22, "period": 6, "dir": 1 } },
                "boxes": [bx((0, 0), (-3.0, -3.0, -3.0), (6.0, 6.0, 6.0), None)] })
        });
    }
    for slot in ["back", "face"] {
        if let Some(m) = model_of(slot, style_of(c, slot)) {
            out.extend(model_groups(m, slot, 0.0));
        }
    }
    out
}

/// Le joueur porte-t-il quelque chose ?
pub fn has_cosmetics(c: &Value) -> bool {
    c.as_object().map(|o| o.values().any(crate::util::truthy)).unwrap_or(false)
}
