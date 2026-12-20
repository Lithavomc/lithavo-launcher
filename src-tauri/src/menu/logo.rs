//! Logo « LITHAVO » optionnel pour l'écran titre, dessiné en pixel art (lettres en blocs avec relief, teinte
//! d'accent), et icône du pack de ressources. Deux formats de texture selon la version du jeu :
//!  - 1.20 et plus : minecraft.png 256×64 (zone affichée 256×44) + edition.png 128×16 ;
//!  - avant : minecraft.png 256×256, logo en deux moitiés de 155×44 (lignes 0 et 45), affiché sur 274 de large.
//! Les textures sont produites en double résolution (le jeu met à l'échelle selon la taille de la texture).
use serde_json::Value;

use crate::img::{encode_png, Image};

type Rgb = [i32; 3];

/// Lettres de 7 lignes ; largeur propre à chaque lettre (le I est plus étroit), une colonne d'espacement.
fn glyph(ch: char) -> &'static [&'static str; 7] {
    match ch {
        'L' => &["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
        'I' => &["###", ".#.", ".#.", ".#.", ".#.", ".#.", "###"],
        'T' => &["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
        'H' => &["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
        'A' => &[".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
        'V' => &["#...#", "#...#", "#...#", "#...#", ".#.#.", ".#.#.", "..#.."],
        _ => &[".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    }
}

const WORD: &str = "LITHAVO";
const ROWS: i32 = 7;
/// taille d'un bloc de lettre, en unités du logo (le logo d'origine fait 44 unités de haut)
const BLOCK: i32 = 6;
const DEPTH: i32 = 1;
/// pixels de texture par unité
const SCALE: i32 = 2;

fn hex_to_rgb(hex: &str) -> Rgb {
    let s = hex.strip_prefix('#').unwrap_or(hex);
    let n = if s.len() == 6 && s.chars().all(|c| c.is_ascii_hexdigit()) { u32::from_str_radix(s, 16).unwrap_or(0x2fd9c7) } else { 0x2fd9c7 };
    [((n >> 16) & 255) as i32, ((n >> 8) & 255) as i32, (n & 255) as i32]
}

fn jround(x: f64) -> i32 {
    (x + 0.5).floor() as i32
}

fn mix(a: Rgb, b: Rgb, t: f64) -> Rgb {
    [0, 1, 2].map(|i| jround(a[i] as f64 + (b[i] - a[i]) as f64 * t))
}

fn clamp(v: f64) -> u8 {
    jround(v).clamp(0, 255) as u8
}

/// Masque des lettres (lignes × colonnes) et nombre de colonnes.
fn mask() -> (Vec<Vec<bool>>, i32) {
    let mut offsets = vec![];
    let mut col = 0;
    for (i, ch) in WORD.chars().enumerate() {
        if i > 0 {
            col += glyph(WORD.chars().nth(i - 1).unwrap())[0].len() as i32 + 1;
        }
        offsets.push((ch, col));
    }
    let cols = col + glyph(WORD.chars().last().unwrap())[0].len() as i32;
    let mut m = vec![vec![false; cols as usize]; ROWS as usize];
    for (ch, off) in offsets {
        for (y, row) in glyph(ch).iter().enumerate() {
            for (x, c) in row.chars().enumerate() {
                m[y][off as usize + x] = c == '#';
            }
        }
    }
    (m, cols)
}

/// Bruit déterministe léger (aspect « pierre taillée »).
fn noise(x: i32, y: i32) -> f64 {
    let sum = x as i64 * 374761393 + y as i64 * 668265263;
    let h = ((sum as i32) ^ 0x5bd1e995) as u32;
    let m = (h ^ (h >> 13)).wrapping_mul(1274126177);
    ((m ^ (m >> 16)) & 255) as f64 / 255.0 - 0.5
}

/// Dessine le mot dans `img` ; (ox, oy) = coin haut-gauche en unités.
fn draw_word(img: &mut Image, ox: i32, oy: i32, accent_hex: &str) {
    let accent = hex_to_rgb(accent_hex);
    let light = mix(accent, [255, 255, 255], 0.55);
    let side = mix(accent, [0, 0, 0], 0.5);
    let outline = mix(accent, [8, 8, 14], 0.82);
    let (m, cols) = mask();
    let filled = |cx: i32, cy: i32| cy >= 0 && cy < ROWS && cx >= 0 && cx < cols && m[cy as usize][cx as usize];
    let (iw, ih) = (img.width as i32, img.height as i32);
    let put = |img: &mut Image, ux: i32, uy: i32, c: [u8; 3]| {
        // une unité = SCALE×SCALE pixels
        for j in 0..SCALE {
            for i in 0..SCALE {
                let (px, py) = (ux * SCALE + i, uy * SCALE + j);
                if px < 0 || py < 0 || px >= iw || py >= ih {
                    continue;
                }
                img.set(px as u32, py as u32, [c[0], c[1], c[2], 255]);
            }
        }
    };
    let rgb8 = |c: Rgb| [c[0] as u8, c[1] as u8, c[2] as u8];
    let w = cols * BLOCK;
    let h = ROWS * BLOCK;
    // 1) contour sombre (lettres épaissies d'une unité, relief compris)
    for uy in -1..h + DEPTH + 1 {
        for ux in -1..w + 1 {
            let mut hit = false;
            'search: for dy in -1..=1 + DEPTH {
                for dx in -1..=1 {
                    let (sx, sy) = (ux + dx, uy - dy);
                    if sx >= 0 && sy >= 0 && filled(sx.div_euclid(BLOCK), sy.div_euclid(BLOCK)) {
                        hit = true;
                        break 'search;
                    }
                }
            }
            if hit {
                put(img, ox + ux, oy + uy, rgb8(outline));
            }
        }
    }
    // 2) relief (tranche visible sous les lettres)
    for d in (1..=DEPTH).rev() {
        for uy in 0..h {
            for ux in 0..w {
                if filled(ux / BLOCK, uy / BLOCK) {
                    put(img, ox + ux, oy + uy + d, rgb8(mix(side, outline, (d - 1) as f64 / DEPTH as f64)));
                }
            }
        }
    }
    // 3) face des lettres : dégradé vertical, biseau par bloc, grain
    for uy in 0..h {
        for ux in 0..w {
            let (cx, cy) = (ux / BLOCK, uy / BLOCK);
            if !filled(cx, cy) {
                continue;
            }
            let mut c = mix(light, accent, uy as f64 / (h - 1) as f64);
            let (lx, ly) = (ux % BLOCK, uy % BLOCK);
            if (ly == 0 && !filled(cx, cy - 1)) || (lx == 0 && !filled(cx - 1, cy)) {
                c = mix(c, [255, 255, 255], 0.35);
            } else if (ly == BLOCK - 1 && !filled(cx, cy + 1)) || (lx == BLOCK - 1 && !filled(cx + 1, cy)) {
                c = mix(c, [0, 0, 0], 0.22);
            }
            let n = noise(ux, uy) * 18.0;
            put(img, ox + ux, oy + uy, [clamp(c[0] as f64 + n), clamp(c[1] as f64 + n), clamp(c[2] as f64 + n)]);
        }
    }
}

/// minecraft.png (et minceraft.png) au format de la version ; edition.png transparent (1.20+), pour ne pas afficher
/// « Java Edition » sous un autre nom.
pub fn render_logo(accent: &str, modern: bool) -> (Vec<u8>, Option<Vec<u8>>) {
    let w = mask().1 * BLOCK;
    if modern {
        let mut img = Image::new((256 * SCALE) as u32, (64 * SCALE) as u32);
        draw_word(&mut img, jround((256 - w) as f64 / 2.0), 1, accent);
        return (encode_png(&img), Some(encode_png(&Image::new((128 * SCALE) as u32, (16 * SCALE) as u32))));
    }
    // ancien format : le logo complet (274 unités, centré à 137), découpé en deux moitiés
    let mut full = Image::new((310 * SCALE) as u32, (44 * SCALE) as u32);
    draw_word(&mut full, jround(137.0 - w as f64 / 2.0), 1, accent);
    let mut img = Image::new((256 * SCALE) as u32, (256 * SCALE) as u32);
    let (fw, iw) = (full.width as usize, img.width as usize);
    for (sx, dy) in [(0usize, 0usize), (155, 45)] {
        for y in 0..(44 * SCALE) as usize {
            let src = (y * fw + sx * SCALE as usize) * 4;
            let dst = ((dy * SCALE as usize + y) * iw) * 4;
            let len = 155 * SCALE as usize * 4;
            img.data[dst..dst + len].copy_from_slice(&full.data[src..src + len]);
        }
    }
    (encode_png(&img), None)
}

// ------------------------------------------------------------------ icône du pack

type Pt = (f64, f64);

fn pt(v: &Value) -> Pt {
    (v[0].as_f64().unwrap_or(0.0), v[1].as_f64().unwrap_or(0.0))
}

fn mixf(a: [f64; 3], b: [f64; 3], t: f64) -> [f64; 3] {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

fn rgbf(h: &str) -> [f64; 3] {
    hex_to_rgb(h).map(|v| v as f64)
}

fn inside(pts: &[Pt], x: f64, y: f64) -> bool {
    let mut hit = false;
    let mut j = pts.len() - 1;
    for i in 0..pts.len() {
        let (xi, yi) = pts[i];
        let (xj, yj) = pts[j];
        if (yi > y) != (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// Icône du pack (64×64) : le logo de Lithavo sur une tuile de pierre sombre.
pub fn pack_icon() -> Vec<u8> {
    const S: usize = 64;
    const SS: usize = 4; // sur-échantillonnage (bords lisses)
    let logo = &*crate::data::LOGO;
    // projection du logo dans la boîte { x: 13, y: 10, w: 38, h: 44 } (shared/logo.ts, logoProjection)
    let outline: Vec<Pt> = logo["LOGO_OUTLINE"].as_array().into_iter().flatten().map(pt).collect();
    let (min_x, max_x) = outline.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p.0), b.max(p.0)));
    let (min_y, max_y) = outline.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p.1), b.max(p.1)));
    let (bx, by, bw, bh) = (13.0, 10.0, 38.0, 44.0);
    let (w, h) = (max_x - min_x, max_y - min_y);
    let s = (bw / w).min(bh / h);
    let ox = bx + (bw - w * s) / 2.0 - min_x * s;
    let oy = by + (bh - h * s) / 2.0 - min_y * s;
    let project = |p: Pt| (ox + p.0 * s, oy + p.1 * s);

    // coins taillés, comme l'icône de l'application
    let cut = 9.0;
    let sf = S as f64;
    let tile: Vec<Pt> = vec![(cut, 1.0), (sf - cut, 1.0), (sf - 1.0, cut), (sf - 1.0, sf - cut), (sf - cut, sf - 1.0), (cut, sf - 1.0), (1.0, sf - cut), (1.0, cut)];
    struct Facet {
        pts: Vec<Pt>,
        a: Pt,
        b: Pt,
        len: f64,
        c: [[f64; 3]; 2],
        flat: bool,
    }
    let mut facets: Vec<Facet> = logo["LOGO_FACETS"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| {
            let (a, b) = (project(pt(&f["from"])), project(pt(&f["to"])));
            Facet {
                pts: f["pts"].as_array().into_iter().flatten().map(|p| project(pt(p))).collect(),
                a,
                b,
                len: (b.0 - a.0).powi(2) + (b.1 - a.1).powi(2),
                c: [rgbf(f["colors"][0].as_str().unwrap_or("")), rgbf(f["colors"][1].as_str().unwrap_or(""))],
                flat: false,
            }
        })
        .collect();
    let glint = rgbf(logo["LOGO_GLINT"]["color"].as_str().unwrap_or(""));
    facets.push(Facet { pts: logo["LOGO_GLINT"]["pts"].as_array().into_iter().flatten().map(|p| project(pt(p))).collect(), a: (0.0, 0.0), b: (0.0, 0.0), len: 1.0, c: [glint, glint], flat: true });

    let mut img = Image::new(S as u32, S as u32);
    for y in 0..S {
        for x in 0..S {
            let mut acc = [0.0f64; 3];
            let mut n = 0usize;
            for sy in 0..SS {
                for sx in 0..SS {
                    let px = x as f64 + (sx as f64 + 0.5) / SS as f64;
                    let py = y as f64 + (sy as f64 + 0.5) / SS as f64;
                    if !inside(&tile, px, py) {
                        continue;
                    }
                    let mut col = mixf([27.0, 38.0, 56.0], [8.0, 10.0, 17.0], (px + py) / (2.0 * sf));
                    col = mixf(col, [47.0, 214.0, 198.0], 0.28 * (1.0 - (px - 16.0).hypot(py - 12.0) / 38.0).max(0.0));
                    col = mixf(col, [109.0, 77.0, 255.0], 0.34 * (1.0 - (px - 56.0).hypot(py - 58.0) / 38.0).max(0.0));
                    for f in &facets {
                        if inside(&f.pts, px, py) {
                            col = if f.flat {
                                f.c[0]
                            } else {
                                let t = (((px - f.a.0) * (f.b.0 - f.a.0) + (py - f.a.1) * (f.b.1 - f.a.1)) / f.len).clamp(0.0, 1.0);
                                mixf(f.c[0], f.c[1], t)
                            };
                        }
                    }
                    for i in 0..3 {
                        acc[i] += col[i];
                    }
                    n += 1;
                }
            }
            if n == 0 {
                continue;
            }
            let o = (y * S + x) * 4;
            for i in 0..3 {
                img.data[o + i] = jround(acc[i] / n as f64) as u8;
            }
            img.data[o + 3] = jround((255 * n) as f64 / (SS * SS) as f64) as u8;
        }
    }
    encode_png(&img)
}
