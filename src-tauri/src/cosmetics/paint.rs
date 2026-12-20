//! Peinture des cosmétiques : couleurs, bruit, zones de texture et matières des modèles décrits par des données
//! (src/shared/items, exportés tout placés dans gen/model-defs.json). Mêmes calculs que la version TypeScript, pixel
//! pour pixel : une tenue dessinée ici est identique à celle de l'aperçu.
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::LazyLock;

use crate::img::Image;

pub type Rgb = [i32; 3];
pub type Rgba = [u8; 4];

pub const WHITE: Rgb = [255, 255, 255];
pub const BLACK: Rgb = [0, 0, 0];

/// Arrondi de JavaScript (Math.round : la moitié va vers +∞).
#[inline]
pub fn jround(x: f64) -> i32 {
    (x + 0.5).floor() as i32
}

pub fn hex(h: &str) -> Rgb {
    let s = h.strip_prefix('#').unwrap_or(h);
    let n = if s.len() == 6 && s.chars().all(|c| c.is_ascii_hexdigit()) { u32::from_str_radix(s, 16).unwrap_or(0x2fd9c7) } else { 0x2fd9c7 };
    [((n >> 16) & 255) as i32, ((n >> 8) & 255) as i32, (n & 255) as i32]
}

pub fn mix(a: Rgb, b: Rgb, t: f64) -> Rgb {
    let t = t.clamp(0.0, 1.0);
    [0, 1, 2].map(|i| jround(a[i] as f64 + (b[i] - a[i]) as f64 * t))
}

pub fn op(c: Rgb) -> Rgba {
    [c[0].clamp(0, 255) as u8, c[1].clamp(0, 255) as u8, c[2].clamp(0, 255) as u8, 255]
}

pub fn complement(c: Rgb) -> Rgb {
    let max = c[0].max(c[1]).max(c[2]);
    let min = c[0].min(c[1]).min(c[2]);
    c.map(|v| max + min - v)
}

/// Bruit déterministe (même suite que Math.imul en JavaScript).
pub fn noise(x: i32, y: i32, seed: i32) -> f64 {
    let sum = x as i64 * 374761393 + y as i64 * 668265263 + seed as i64 * 2246822519;
    let h = ((sum as i32) ^ 0x5bd1e995) as u32;
    let m = (h ^ (h >> 13)).wrapping_mul(1274126177);
    (m ^ (m >> 16)) as f64 / 4294967295.0
}

pub fn grain(c: Rgb, x: i32, y: i32, amt: f64, seed: i32) -> Rgb {
    let n = (noise(x, y, seed) - 0.5) * amt * 2.0;
    c.map(|v| jround(v as f64 + n).clamp(0, 255))
}

pub fn set(img: &mut Image, x: i32, y: i32, c: Rgba) {
    if x < 0 || y < 0 || x >= img.width as i32 || y >= img.height as i32 {
        return;
    }
    img.set(x as u32, y as u32, c);
}

pub fn fill(img: &mut Image, x0: i32, y0: i32, w: i32, h: i32, mut f: impl FnMut(i32, i32) -> Option<Rgba>) {
    for y in 0..h {
        for x in 0..w {
            if let Some(c) = f(x, y) {
                set(img, x0 + x, y0 + y, c);
            }
        }
    }
}

/// Zones de texture d'une boîte (disposition standard de Minecraft) : [x, y, largeur, hauteur].
#[derive(Clone, Copy, Debug)]
pub struct Regions {
    pub top: [i32; 4],
    pub bottom: [i32; 4],
    pub right: [i32; 4],
    pub front: [i32; 4],
    pub left: [i32; 4],
    pub back: [i32; 4],
}

impl Regions {
    pub fn face(&self, f: &str) -> [i32; 4] {
        match f {
            "top" => self.top,
            "bottom" => self.bottom,
            "right" => self.right,
            "front" => self.front,
            "left" => self.left,
            _ => self.back,
        }
    }
}

pub fn regions(u: i32, v: i32, w: i32, h: i32, d: i32) -> Regions {
    Regions { top: [u + d, v, w, d], bottom: [u + d + w, v, w, d], right: [u, v + d, d, h], front: [u + d, v + d, w, h], left: [u + d + w, v + d, d, h], back: [u + 2 * d + w, v + d, w, h] }
}

pub const SIDES: [&str; 4] = ["right", "front", "left", "back"];

/// Matière sur les quatre côtés d'une boîte.
pub fn sides(img: &mut Image, u: i32, v: i32, w: i32, h: i32, d: i32, mut f: impl FnMut(i32, i32, &str) -> Option<Rgba>) {
    let r = regions(u, v, w, h, d);
    for face in SIDES {
        let [x0, y0, fw, fh] = r.face(face);
        fill(img, x0, y0, fw, fh, |x, y| f(x, y, face));
    }
}

// ------------------------------------------------------------------ modèles décrits par des données

/// Teintes fixes, accordées entre elles.
static TONES: LazyLock<HashMap<&'static str, &'static str>> = LazyLock::new(|| {
    HashMap::from([
        ("white", "#f5f3ee"), ("black", "#1b1d26"), ("dark", "#2b3040"), ("steel", "#a9b5c6"), ("iron", "#6d7889"), ("gold", "#f2c14b"),
        ("brass", "#b8862f"), ("wood", "#8d5f37"), ("bark", "#5d3d24"), ("leather", "#85512d"), ("straw", "#e2c069"), ("leaf", "#4fa551"),
        ("moss", "#356f3e"), ("pink", "#ff9dbb"), ("red", "#e2484d"), ("orange", "#f28a35"), ("yellow", "#ffd84f"), ("blue", "#3f86e8"),
        ("violet", "#8a5cf0"), ("cream", "#f6e6c9"), ("bone", "#e9e1cc"), ("glow", "#fff3b8"), ("water", "#57c7ee"), ("clay", "#c06a45"),
    ])
});

static TONE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(#[0-9a-f]{6}|[a-z]+)([+-]\d+)?$").unwrap());

/// Couleur d'une teinte ; `a` est la couleur choisie par le joueur.
pub fn tone_color(tone: &str, a: Rgb) -> Rgb {
    let Some(m) = TONE_RE.captures(tone) else { return a };
    let name = &m[1];
    let base = match name {
        "a" => a,
        "c" => complement(a),
        _ => hex(TONES.get(name).copied().unwrap_or(name)),
    };
    let k = m.get(2).and_then(|g| g.as_str().parse::<f64>().ok()).unwrap_or(0.0) / 100.0;
    if k > 0.0 {
        mix(base, WHITE, k)
    } else if k < 0.0 {
        mix(base, BLACK, -k)
    } else {
        base
    }
}

fn face_light(face: &str) -> f64 {
    match face {
        "top" => 0.1,
        "front" => 0.0,
        "back" => -0.02,
        "left" | "right" => -0.07,
        _ => -0.24,
    }
}

pub fn shade(c: Rgb, k: f64) -> Rgb {
    if k >= 0.0 {
        mix(c, WHITE, k)
    } else {
        mix(c, BLACK, -k)
    }
}

#[allow(clippy::too_many_arguments)]
fn matter(b: &Value, a: Rgb, face: &str, x: i32, y: i32, w: i32, h: i32, seed: i32) -> Option<Rgb> {
    let c = tone_color(b["tone"].as_str().unwrap_or("a"), a);
    let c2 = match b["tone2"].as_str() {
        Some(t) if !t.is_empty() => tone_color(t, a),
        _ => mix(c, BLACK, 0.25),
    };
    let flat_face = face == "top" || face == "bottom";
    let v = if h > 1 { y as f64 / (h - 1) as f64 } else { 0.0 };
    Some(match b["pattern"].as_str().unwrap_or("") {
        "flat" => c,
        "knit" => grain(if x % 2 != 0 { mix(c, BLACK, 0.16) } else { c }, x, y, 6.0, seed),
        "wood" => grain(if noise(x, if flat_face { 0 } else { y.div_euclid(3) }, seed) > 0.62 { mix(c, BLACK, 0.14) } else { c }, x, y, 7.0, seed),
        "metal" => {
            let s = x + y;
            let hi: f64 = if s % 7 == 2 {
                0.28
            } else if s % 7 == 3 {
                0.14
            } else {
                0.0
            };
            let rim = if !flat_face && (y == 0 || x == 0) {
                0.16
            } else if !flat_face && y == h - 1 {
                -0.16
            } else {
                0.0
            };
            let m = hi.max(rim);
            grain(shade(c, if m != 0.0 { m } else { rim }), x, y, 3.0, seed)
        }
        "fur" => grain(
            if noise(x, y, seed + 5) > 0.68 {
                mix(c, BLACK, 0.12)
            } else if noise(x, y, seed + 9) > 0.8 {
                mix(c, WHITE, 0.18)
            } else {
                c
            },
            x,
            y,
            7.0,
            seed,
        ),
        "gem" => {
            if x == 1 && y == 1 && w > 2 && h > 2 {
                mix(c, WHITE, 0.75)
            } else if ((x + y) as f64) < (w + h) as f64 / 2.0 - 0.5 {
                mix(c, WHITE, 0.3)
            } else {
                mix(c, BLACK, 0.12)
            }
        }
        "stripes" => grain(if y % 2 != 0 { c2 } else { c }, x, y, 4.0, seed),
        "vstripes" => grain(if x % 2 != 0 { c2 } else { c }, x, y, 4.0, seed),
        "diag" => grain(if (x + y) % 4 < 2 { c } else { c2 }, x, y, 4.0, seed),
        "check" => grain(if (x.div_euclid(2) + y.div_euclid(2)) % 2 != 0 { c2 } else { c }, x, y, 4.0, seed),
        "scales" => {
            let k = (x + if y % 2 != 0 { 1 } else { 0 }) % 2;
            grain(if k != 0 { mix(c, BLACK, 0.2) } else { mix(c, WHITE, 0.08) }, x, y, 5.0, seed)
        }
        "straw" => grain(
            if (x + y) % 3 == 0 {
                mix(c, BLACK, 0.16)
            } else if (x - y + 30) % 4 == 0 {
                mix(c, WHITE, 0.18)
            } else {
                c
            },
            x,
            y,
            6.0,
            seed,
        ),
        "fire" => {
            let t = (1.0 - v + (noise(x, y, seed) - 0.5) * 0.5).clamp(0.0, 1.0);
            if t > 0.66 {
                c2
            } else if t > 0.33 {
                mix(c, c2, 0.45)
            } else {
                mix(c, WHITE, if noise(x, y, seed + 3) > 0.6 { 0.35 } else { 0.12 })
            }
        }
        "dots" => {
            if (x % 4 == 1 || x % 4 == 2) && (y % 4 == 1 || y % 4 == 2) && (x.div_euclid(4) + y.div_euclid(4)) % 2 == 0 {
                c2
            } else {
                grain(c, x, y, 5.0, seed)
            }
        }
        "glass" => {
            if x == 0 || y == 0 || x == w - 1 || y == h - 1 {
                return if flat_face && face == "bottom" { None } else { Some(c) };
            }
            return if !flat_face && (x + y == 4 || x + y == 5) && x < 4 { Some(mix(c, WHITE, 0.6)) } else { None };
        }
        "fade" => grain(mix(c, c2, v), x, y, 4.0, seed),
        "ribs" => grain(
            if x % 3 == 0 {
                mix(c, BLACK, 0.2)
            } else if x % 3 == 1 {
                mix(c, WHITE, 0.08)
            } else {
                c
            },
            x,
            y,
            5.0,
            seed,
        ),
        "leaf" => grain(
            if x == w / 2 {
                mix(c, WHITE, 0.25)
            } else if noise(x, y, seed) > 0.7 {
                mix(c, BLACK, 0.16)
            } else {
                c
            },
            x,
            y,
            5.0,
            seed,
        ),
        _ => grain(c, x, y, 4.0, seed),
    })
}

const FACES: [&str; 6] = ["top", "bottom", "right", "front", "left", "back"];

/// Texture complète d'un modèle (entrée de gen/model-defs.json) pour une couleur donnée.
pub fn paint_model(m: &Value, color: &str) -> Image {
    let pack = &m["pack"];
    let size = |i: usize| pack["size"][i].as_u64().unwrap_or(16) as u32;
    let mut img = Image::new(size(0), size(1));
    let a = hex(color);
    let num = |v: &Value| v.as_f64().unwrap_or(0.0) as i32;
    for (n, region) in pack["regions"].as_array().into_iter().flatten().enumerate() {
        let b = &region["box"];
        let (u, v) = (num(&region["u"]), num(&region["v"]));
        let r = regions(u, v, num(&b["size"][0]), num(&b["size"][1]), num(&b["size"][2]));
        let open: Vec<&str> = b["open"].as_array().map(|o| o.iter().filter_map(|f| f.as_str()).collect()).unwrap_or_default();
        let flat = b["pattern"].as_str() == Some("flat");
        for face in FACES {
            if open.contains(&face) {
                continue;
            }
            let [x0, y0, w, h] = r.face(face);
            let side = face != "top" && face != "bottom";
            let pick = |k: &str| b["art"][k].as_array().filter(|_| true);
            let art = pick(face).or_else(|| if side { pick("sides") } else { None }).or_else(|| pick("all"));
            let rows: Vec<Vec<char>> = art.map(|rows| rows.iter().map(|r| r.as_str().unwrap_or("").chars().collect()).collect()).unwrap_or_default();
            fill(&mut img, x0, y0, w, h, |x, y| {
                let ch = rows.get(y as usize).and_then(|row| row.get(x as usize)).copied();
                if ch == Some(' ') {
                    return None;
                }
                let c = match ch {
                    Some(ch) if ch != '.' => {
                        let key = ch.to_string();
                        Some(tone_color(b["pal"][key.as_str()].as_str().filter(|s| !s.is_empty()).unwrap_or("a"), a))
                    }
                    _ => matter(b, a, face, x, y, w, h, n as i32),
                };
                c.map(|c| op(shade(c, if flat { 0.0 } else { face_light(face) })))
            });
        }
    }
    img
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bruit_identique_a_javascript() {
        // valeurs calculées avec src/main/paint.ts
        assert_eq!(noise(0, 0, 0), 0.46770390157301533);
        assert_eq!(noise(3, 7, 11), 0.08205820435706018);
        assert_eq!(noise(-5, 2, 71), 0.10686147122337983);
        assert_eq!(grain([100, 150, 200], 5, 9, 10.0, 3), [92, 142, 192]);
        assert_eq!(mix([0, 0, 0], [255, 255, 255], 0.3), [77, 77, 77]);
        assert_eq!(tone_color("a+30", [0, 0, 0]), [77, 77, 77]);
        assert_eq!(tone_color("gold-50", [0, 0, 0]), [121, 97, 38]);
    }
}
