//! Générateur procédural du panorama de l'écran titre (6 faces d'un cube, comme le panorama vanilla). Tout est
//! calculé à partir de la direction 3D de chaque pixel : les arêtes des faces se raccordent donc sans couture.
//! Aucun asset tiers : le rendu est entièrement original (src/main/menu/panorama.ts).
use std::f64::consts::PI;

use crate::img::{encode_png, Image};

type Rgb = [f64; 3];

/// Coins des faces, dans l'ordre des UV (0,0) (0,1) (1,1) (1,0) : identique au rendu vanilla (CubeMap).
const FACES: [[[f64; 3]; 4]; 6] = [
    [[-1.0, -1.0, 1.0], [-1.0, 1.0, 1.0], [1.0, 1.0, 1.0], [1.0, -1.0, 1.0]],
    [[1.0, -1.0, 1.0], [1.0, 1.0, 1.0], [1.0, 1.0, -1.0], [1.0, -1.0, -1.0]],
    [[1.0, -1.0, -1.0], [1.0, 1.0, -1.0], [-1.0, 1.0, -1.0], [-1.0, -1.0, -1.0]],
    [[-1.0, -1.0, -1.0], [-1.0, 1.0, -1.0], [-1.0, 1.0, 1.0], [-1.0, -1.0, 1.0]],
    [[-1.0, -1.0, -1.0], [-1.0, -1.0, 1.0], [1.0, -1.0, 1.0], [1.0, -1.0, -1.0]],
    [[-1.0, 1.0, 1.0], [-1.0, 1.0, -1.0], [1.0, 1.0, -1.0], [1.0, 1.0, 1.0]],
];

// ------------------------------------------------------------------ utilitaires

fn hex_to_rgb(hex: &str) -> Rgb {
    let s = hex.trim();
    let s = s.strip_prefix('#').unwrap_or(s);
    let n = if s.len() == 6 && s.chars().all(|c| c.is_ascii_hexdigit()) { u32::from_str_radix(s, 16).unwrap_or(0x2fd9c7) } else { 0x2fd9c7 };
    [((n >> 16) & 255) as f64 / 255.0, ((n >> 8) & 255) as f64 / 255.0, (n & 255) as f64 / 255.0]
}

fn rgb_to_hsl([r, g, b]: Rgb) -> Rgb {
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    if max == min {
        return [0.0, 0.0, l];
    }
    let d = max - min;
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if max == r {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    [h * 60.0, s, l]
}

fn hsl(h: f64, s: f64, l: f64) -> Rgb {
    let h = (((h % 360.0) + 360.0) % 360.0) / 360.0;
    let f = |n: f64| {
        let k = (n + h * 12.0) % 12.0;
        let a = s * l.min(1.0 - l);
        l - a * (-1.0f64).max((k - 3.0).min(9.0 - k).min(1.0))
    };
    [f(0.0), f(8.0), f(4.0)]
}

#[inline]
fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}
#[inline]
fn clamp01(x: f64) -> f64 {
    if x < 0.0 {
        0.0
    } else if x > 1.0 {
        1.0
    } else {
        x
    }
}
#[inline]
fn smooth(e0: f64, e1: f64, x: f64) -> f64 {
    let t = clamp01((x - e0) / (e1 - e0));
    t * t * (3.0 - 2.0 * t)
}

/// Générateur pseudo-aléatoire déterministe (mulberry32).
struct Rng(u32);
impl Rng {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }
}

/// Hachage entier 3D → [0, 1).
#[inline]
fn hash3(x: i32, y: i32, z: i32, s: i32) -> f64 {
    let mut h = (x as u32).wrapping_mul(374761393) ^ (y as u32).wrapping_mul(668265263) ^ (z as u32).wrapping_mul(2147483647) ^ (s as u32).wrapping_mul(1274126177);
    h = (h ^ (h >> 13)).wrapping_mul(1274126177);
    h ^= h >> 16;
    h as f64 / 4294967296.0
}

/// Conversion en entier 32 bits comme les opérations binaires de JavaScript.
#[inline]
fn i32_of(x: f64) -> i32 {
    if !x.is_finite() {
        return 0;
    }
    (x.trunc() as i64) as i32
}

/// Bruit de valeur 3D lissé.
fn vnoise(x: f64, y: f64, z: f64, s: i32) -> f64 {
    let (xi, yi, zi) = (x.floor(), y.floor(), z.floor());
    let (xf, yf, zf) = (x - xi, y - yi, z - zi);
    let u = xf * xf * (3.0 - 2.0 * xf);
    let v = yf * yf * (3.0 - 2.0 * yf);
    let w = zf * zf * (3.0 - 2.0 * zf);
    let (xi, yi, zi) = (i32_of(xi), i32_of(yi), i32_of(zi));
    let c000 = hash3(xi, yi, zi, s);
    let c100 = hash3(xi.wrapping_add(1), yi, zi, s);
    let c010 = hash3(xi, yi.wrapping_add(1), zi, s);
    let c110 = hash3(xi.wrapping_add(1), yi.wrapping_add(1), zi, s);
    let c001 = hash3(xi, yi, zi.wrapping_add(1), s);
    let c101 = hash3(xi.wrapping_add(1), yi, zi.wrapping_add(1), s);
    let c011 = hash3(xi, yi.wrapping_add(1), zi.wrapping_add(1), s);
    let c111 = hash3(xi.wrapping_add(1), yi.wrapping_add(1), zi.wrapping_add(1), s);
    let x00 = mix(c000, c100, u);
    let x10 = mix(c010, c110, u);
    let x01 = mix(c001, c101, u);
    let x11 = mix(c011, c111, u);
    mix(mix(x00, x10, v), mix(x01, x11, v), w)
}

fn fbm(x: f64, y: f64, z: f64, s: i32, oct: i32) -> f64 {
    let (mut a, mut f, mut sum, mut norm) = (0.5, 1.0, 0.0, 0.0);
    for i in 0..oct {
        sum += a * vnoise(x * f, y * f, z * f, s + i * 17);
        norm += a;
        a *= 0.5;
        f *= 2.03;
    }
    sum / norm
}

const LUT: usize = 16384;

/// Fonction périodique de l'azimut tabulée (interpolation linéaire), en simple précision comme l'original.
struct Table(Vec<f32>);
impl Table {
    fn new(f: impl Fn(f64) -> f64) -> Table {
        Table((0..=LUT).map(|i| f((i as f64 / LUT as f64) * 2.0 * PI - PI) as f32).collect())
    }
    #[inline]
    fn at(&self, theta: f64) -> f64 {
        let n = LUT as f64;
        let mut x = ((theta + PI) / (2.0 * PI)) * n;
        x = ((x % n) + n) % n;
        let i = x as usize;
        let (a, b) = (self.0[i] as f64, self.0[(i + 1).min(LUT)] as f64);
        a + (b - a) * (x - i as f64)
    }
}

fn terms(rand: &mut Rng, list: &[(f64, f64)]) -> (Vec<(f64, f64, f64)>, f64) {
    let l: Vec<(f64, f64, f64)> = list.iter().map(|&(k, amp)| (k, amp, rand.next() * PI * 2.0)).collect();
    let norm = l.iter().map(|t| t.1).sum();
    (l, norm)
}

/// Somme de sinus périodique sur l'azimut (aucune couture à ±180°), dans [-1, 1].
fn periodic(rand: &mut Rng, list: &[(f64, f64)]) -> Table {
    let (l, norm) = terms(rand, list);
    Table::new(|theta| l.iter().map(|&(k, amp, p)| amp * (k * theta + p).sin()).sum::<f64>() / norm)
}

/// Profil de crête « arêtes vives » (1 - |sin|), périodique, dans [0, 1].
fn ridged(rand: &mut Rng, list: &[(f64, f64)]) -> Table {
    let (l, norm) = terms(rand, list);
    Table::new(|theta| l.iter().map(|&(k, amp, p)| amp * (1.0 - ((k * theta) / 2.0 + p).sin().abs())).sum::<f64>() / norm)
}

// ------------------------------------------------------------------ scène

const DEG: f64 = PI / 180.0;

#[derive(Clone, Copy, PartialEq)]
enum Theme {
    Aurora,
    Night,
    Dusk,
}

struct Layer {
    prof: Table,
    base: f64,
    amp: f64,
}

struct Ribbon {
    path: Table,
    presence: Table,
    rays: Table,
    base: f64,
    swing: f64,
    height: f64,
    gain: f64,
}

struct Scene {
    theme: Theme,
    sky_top: Rgb,
    sky_horizon: Rgb,
    aurora_low: Rgb,
    aurora_high: Rgb,
    shore: f64,
    layers: Vec<Layer>,
    layer_colors: Vec<Rgb>,
    lithavo_noise: Table,
    rim_c: Rgb,
    water: Rgb,
    warm: Rgb,
    sky_mid: Rgb,
    nebula: Rgb,
    ribbons: Vec<Ribbon>,
    mw: [f64; 3],
    sun_dir: [f64; 3],
}

fn build_scene(theme: &str, accent: &str, seed: u32) -> Scene {
    let mut rand = Rng(seed);
    let accent = hex_to_rgb(accent);
    let [ah, as_, _] = rgb_to_hsl(accent);
    let sat = 0.45f64.max(0.9f64.min(as_));
    let theme = match theme {
        "dusk" => Theme::Dusk,
        "night" => Theme::Night,
        _ => Theme::Aurora,
    };
    // palette
    let (sky_top, sky_horizon, haze, ridge_dark) = match theme {
        Theme::Dusk => (hsl(ah + 15.0, 0.5, 0.09), hsl(18.0, 0.85, 0.55), hsl(335.0, 0.32, 0.34), hsl(ah + 10.0, 0.35, 0.06)),
        Theme::Night => (hsl(222.0, 0.6, 0.035), hsl(ah - 15.0, 0.45, 0.17), hsl(ah - 10.0, 0.3, 0.2), hsl(225.0, 0.35, 0.045)),
        Theme::Aurora => (hsl(ah + 15.0, 0.55, 0.03), hsl(ah - 25.0, 0.45, 0.13), hsl(ah - 30.0, 0.35, 0.19), hsl(ah - 20.0, 0.35, 0.04)),
    };
    let aurora_low = hsl(162.0, 0.85, 0.55);
    let aurora_high = hsl(ah, sat, 0.62);

    // chaînes de montagnes (« strates ») : du plus lointain au plus proche
    let shore = -1.6 * DEG;
    let l1 = ridged(&mut rand, &[(3.0, 1.0), (5.0, 0.7), (11.0, 0.4), (23.0, 0.2), (47.0, 0.1)]);
    let l2 = ridged(&mut rand, &[(2.0, 1.0), (7.0, 0.6), (13.0, 0.35), (29.0, 0.17), (59.0, 0.08)]);
    let l3 = ridged(&mut rand, &[(4.0, 1.0), (9.0, 0.55), (19.0, 0.3), (41.0, 0.15), (83.0, 0.07)]);
    let layers = vec![Layer { prof: l1, base: 1.5 * DEG, amp: 13.0 * DEG }, Layer { prof: l2, base: 0.2 * DEG, amp: 8.5 * DEG }, Layer { prof: l3, base: -1.2 * DEG, amp: 5.0 * DEG }];
    let layer_colors = [0.3, 0.58, 0.86].iter().map(|&t| [mix(haze[0], ridge_dark[0], t), mix(haze[1], ridge_dark[1], t), mix(haze[2], ridge_dark[2], t)]).collect();
    let lithavo_noise = periodic(&mut rand, &[(6.0, 1.0), (13.0, 0.5), (27.0, 0.25)]);
    let rim_c = match theme {
        Theme::Dusk => hsl(25.0, 0.9, 0.55),
        Theme::Night => hsl(215.0, 0.4, 0.55),
        Theme::Aurora => aurora_low,
    };
    let water = if theme == Theme::Dusk { hsl(ah + 10.0, 0.5, 0.06) } else { hsl(ah - 25.0, 0.45, 0.035) };
    let warm = hsl(28.0, 0.95, 0.6);
    let sky_mid = hsl(338.0, 0.5, 0.33);
    let nebula = hsl(ah + 20.0, 0.35, 0.7);

    // aurores : deux rubans
    let ribbons = (0..2)
        .map(|i| {
            let path = periodic(&mut rand, &[(2.0, 1.0), (3.0, 0.6), (7.0, 0.25)]);
            let presence = periodic(&mut rand, &[(1.0, 1.0), (2.0, 0.5)]);
            let rays = periodic(&mut rand, &[(37.0, 1.0), (61.0, 0.7), (97.0, 0.5), (151.0, 0.3)]);
            Ribbon {
                path,
                presence,
                rays,
                base: if i == 0 { 13.0 } else { 21.0 } * DEG,
                swing: if i == 0 { 5.0 } else { 4.0 } * DEG,
                height: if i == 0 { 13.0 } else { 9.0 } * DEG,
                gain: if i == 0 { 1.0 } else { 0.6 },
            }
        })
        .collect();

    // voie lactée (thème nuit) : grand cercle incliné
    let mw = {
        let t = rand.next() * PI * 2.0;
        let (nx, nz, ny) = (t.cos() * 0.55, t.sin() * 0.55, -0.83);
        let l = (nx * nx + ny * ny + nz * nz).sqrt();
        [nx / l, ny / l, nz / l]
    };
    // lune / soleil
    let sun_az = rand.next() * PI * 2.0;
    let sun_el = if theme == Theme::Dusk { 1.2 * DEG } else { 24.0 * DEG };
    let sun_dir = [sun_az.sin() * sun_el.cos(), -sun_el.sin(), sun_az.cos() * sun_el.cos()];

    Scene { theme, sky_top, sky_horizon, aurora_low, aurora_high, shore, layers, layer_colors, lithavo_noise, rim_c, water, warm, sky_mid, nebula, ribbons, mw, sun_dir }
}

impl Scene {
    /// Ciel seul (sans relief).
    fn sky(&self, dx: f64, dy: f64, dz: f64, theta: f64, el: f64, out: &mut Rgb) {
        let up = el.max(0.0);
        let t = clamp01(up / (70.0 * DEG)).powf(0.55);
        if self.theme == Theme::Dusk {
            // dégradé à trois teintes : orangé à l'horizon, rose au milieu, indigo en haut
            let k = clamp01(up / (45.0 * DEG)).powf(0.6);
            if k < 0.4 {
                let q = k / 0.4;
                for i in 0..3 {
                    out[i] = mix(self.sky_horizon[i], self.sky_mid[i], q);
                }
            } else {
                let q = (k - 0.4) / 0.6;
                for i in 0..3 {
                    out[i] = mix(self.sky_mid[i], self.sky_top[i], q);
                }
            }
        } else {
            for i in 0..3 {
                out[i] = mix(self.sky_horizon[i], self.sky_top[i], t);
            }
        }
        let sd = self.sun_dir;

        if self.theme == Theme::Dusk {
            // halo du soleil couchant et bandes de nuages éclairées par en dessous
            let cos_sun = dx * sd[0] + dy * sd[1] + dz * sd[2];
            let near = (1.0 - t) * (1.0 - t);
            let glow = clamp01((cos_sun + 1.0) / 2.0).powf(18.0) * 0.9 * (1.0 - t * 0.5) + clamp01((cos_sun + 1.0) / 2.0).powf(4.0) * 0.22 * near;
            for i in 0..3 {
                out[i] += self.warm[i] * glow;
            }
            let disc = smooth(0.99955, 0.99975, cos_sun);
            out[0] = mix(out[0], 1.0, disc);
            out[1] = mix(out[1], 0.86, disc);
            out[2] = mix(out[2], 0.62, disc);
            if el > 2.0 * DEG && el < 30.0 * DEG {
                let band = smooth(2.0 * DEG, 7.0 * DEG, el) * (1.0 - smooth(16.0 * DEG, 30.0 * DEG, el));
                let n = fbm(dx * 2.2, dy * 22.0, dz * 2.2, 91, 4);
                let cloud = smooth(0.52, 0.72, n) * band;
                if cloud > 0.0 {
                    let lit = 0.35 + 0.65 * clamp01((cos_sun + 1.0) / 2.0).powf(3.0);
                    let cc = hsl(mix(320.0, 385.0, lit), 0.65, mix(0.22, 0.6, lit));
                    for i in 0..3 {
                        out[i] = mix(out[i], cc[i], cloud * 0.85);
                    }
                }
            }
        }

        // étoiles (moins nombreuses près de l'horizon et au crépuscule)
        let star_amt = if self.theme == Theme::Dusk { smooth(18.0 * DEG, 50.0 * DEG, el) * 0.6 } else { smooth(DEG, 14.0 * DEG, el) };
        if star_amt > 0.0 {
            const K: f64 = 170.0;
            let (x, y, z) = (dx * K, dy * K, dz * K);
            let (cxf, cyf, czf) = (x.floor(), y.floor(), z.floor());
            let (cx, cy, cz) = (i32_of(cxf), i32_of(cyf), i32_of(czf));
            let mut density = if self.theme == Theme::Night { 0.16 } else { 0.09 };
            let mut mw_boost = 0.0;
            if self.theme == Theme::Night {
                let d = dx * self.mw[0] + dy * self.mw[1] + dz * self.mw[2];
                mw_boost = (-(d * d) / 0.012).exp();
                density += mw_boost * 0.3;
            }
            let r = hash3(cx, cy, cz, 7);
            if r < density {
                let sx = cxf + 0.25 + 0.5 * hash3(cx, cy, cz, 11);
                let sy = cyf + 0.25 + 0.5 * hash3(cx, cy, cz, 13);
                let sz = czf + 0.25 + 0.5 * hash3(cx, cy, cz, 17);
                // distance au point projeté (approximation suffisante à cette échelle)
                let (ddx, ddy, ddz) = (x - sx, y - sy, z - sz);
                let d2 = ddx * ddx + ddy * ddy + ddz * ddz;
                let mag = hash3(cx, cy, cz, 19).powf(3.0);
                let b = (-d2 / 0.03).exp() * (0.25 + 1.2 * mag) * star_amt;
                let tint = hash3(cx, cy, cz, 23);
                out[0] += b * if tint < 0.3 { 1.0 } else { 0.85 };
                out[1] += b * 0.9;
                out[2] += b * if tint > 0.7 { 1.0 } else { 0.85 };
            }
            if self.theme == Theme::Night && mw_boost > 0.02 {
                // nébulosité de la voie lactée
                let n = fbm(dx * 9.0, dy * 9.0, dz * 9.0, 41, 5);
                let neb = mw_boost * smooth(0.35, 0.8, n) * 0.22 * star_amt;
                for i in 0..3 {
                    out[i] += self.nebula[i] * neb;
                }
            }
        }

        if self.theme == Theme::Night {
            // lune et halo
            let c = dx * sd[0] + dy * sd[1] + dz * sd[2];
            let halo = clamp01((c + 1.0) / 2.0).powf(60.0) * 0.35;
            out[0] += 0.7 * halo;
            out[1] += 0.78 * halo;
            out[2] += 0.95 * halo;
            let disc = smooth(0.99962, 0.9998, c);
            if disc > 0.0 {
                let crater = 0.88 + 0.12 * vnoise(dx * 900.0, dy * 900.0, dz * 900.0, 3);
                out[0] = mix(out[0], 0.93 * crater, disc);
                out[1] = mix(out[1], 0.94 * crater, disc);
                out[2] = mix(out[2], 0.9 * crater, disc);
            }
        }

        if self.theme == Theme::Aurora {
            for rb in &self.ribbons {
                let e = rb.base + rb.swing * rb.path.at(theta);
                if el < e - 2.0 * DEG || el > e + rb.height * 1.6 {
                    continue;
                }
                let pres = smooth(-0.35, 0.45, rb.presence.at(theta));
                if pres <= 0.0 {
                    continue;
                }
                let h = el - e;
                // bord inférieur net, extinction progressive vers le haut
                let lower = smooth(-1.4 * DEG, 0.3 * DEG, h);
                let upper = (-h.max(0.0) / (rb.height * 0.45)).exp();
                let rays = 0.55 + 0.45 * (0.5 + 0.5 * rb.rays.at(theta + h * 0.35));
                let k = lower * upper * rays * pres * rb.gain;
                let tt = clamp01(h / rb.height);
                for i in 0..3 {
                    out[i] += mix(self.aurora_low[i], self.aurora_high[i], tt) * k * 0.85;
                }
            }
            // lueur diffuse au-dessus des montagnes
            let glow = (-el.max(0.0) / (9.0 * DEG)).exp() * 0.08;
            for i in 0..3 {
                out[i] += self.aurora_low[i] * glow * 0.6 + self.aurora_high[i] * glow * 0.4;
            }
        }
    }

    /// Ciel et relief, sans le lac.
    fn land(&self, dx: f64, dy: f64, dz: f64, theta: f64, el: f64, out: &mut Rgb) {
        self.sky(dx, dy, dz, theta, el, out);
        let pix = 0.09 * DEG; // anticrénelage des crêtes (~1 pixel)
        for (i, l) in self.layers.iter().enumerate() {
            let ridge = l.base + l.amp * l.prof.at(theta).powf(1.5);
            if el > ridge + pix {
                continue;
            }
            let cover = 1.0 - smooth(ridge - pix, ridge + pix, el);
            let c = self.layer_colors[i];
            // strates : fines bandes horizontales dans la roche, déformées par l'azimut
            let bands = 1.0 + 0.11 * ((el - self.shore) * 170.0 + self.lithavo_noise.at(theta) * 3.0 + i as f64 * 1.7).sin();
            // liseré lumineux le long des crêtes (reflet du ciel)
            let rim = (-(ridge - el) / (0.25 * DEG)).exp() * (0.35 - i as f64 * 0.08);
            for k in 0..3 {
                out[k] = mix(out[k], c[k] * bands + self.rim_c[k] * rim * 0.35, cover);
            }
        }
    }

    /// Couleur (linéaire approximative, 0..1) d'une direction.
    fn shade(&self, dx: f64, dy: f64, dz: f64, out: &mut Rgb) {
        let len = (dx * dx + dy * dy + dz * dz).sqrt();
        let (dx, dy, dz) = (dx / len, dy / len, dz / len);
        let el = (-dy).clamp(-1.0, 1.0).asin();
        let theta = dx.atan2(dz);
        if el >= self.shore {
            self.land(dx, dy, dz, theta, el, out);
            return;
        }
        // lac : reflet miroir autour de la rive, légèrement ondulé et assombri avec la profondeur
        let depth = self.shore - el;
        let ripple = (depth * 900.0 + (theta * 23.0).sin() * 2.5).sin() * 0.0045 * smooth(0.0, 8.0 * DEG, depth);
        let rel = (80.0 * DEG).min(self.shore + depth * 1.0);
        let rth = theta + ripple;
        let ce = rel.cos();
        let mut tmp = [0.0; 3];
        self.land(rth.sin() * ce, -rel.sin(), rth.cos() * ce, rth, rel, &mut tmp);
        let fade = 0.62 * (-depth / (35.0 * DEG)).exp() + 0.06;
        for i in 0..3 {
            out[i] = self.water[i] + tmp[i] * fade;
        }
        // ligne de rive légèrement plus claire
        let shore_line = (-depth / (0.45 * DEG)).exp() * 0.05;
        out[0] += shore_line * 0.6;
        out[1] += shore_line * 0.7;
        out[2] += shore_line * 0.8;
    }
}

/// Rendu d'une face en RGBA.
fn render_face(scene: &Scene, face: usize, size: u32) -> Image {
    let mut img = Image::new(size, size);
    let [c00, c01, c11, c10] = FACES[face];
    let mut out: Rgb = [0.0; 3];
    let n = size as f64;
    let gamma = 1.0 / 1.12;
    for j in 0..size {
        let v = (j as f64 + 0.5) / n;
        for i in 0..size {
            let u = (i as f64 + 0.5) / n;
            let (w00, w01, w11, w10) = ((1.0 - u) * (1.0 - v), (1.0 - u) * v, u * v, u * (1.0 - v));
            let p = |k: usize| w00 * c00[k] + w01 * c01[k] + w11 * c11[k] + w10 * c10[k];
            scene.shade(p(0), p(1), p(2), &mut out);
            let o = ((j * size + i) * 4) as usize;
            // tramage léger pour éviter les bandes dans les dégradés sombres
            let dither = (hash3(i as i32, j as i32, face as i32, 99) - 0.5) / 255.0;
            for k in 0..3 {
                img.data[o + k] = ((clamp01(clamp01(out[k]).powf(gamma) + dither) * 255.0 + 0.5).floor()) as u8;
            }
            img.data[o + 3] = 255;
        }
    }
    img
}

const SEED: u32 = 0x5713a;

/// Les 6 faces encodées en PNG (panorama_0.png … panorama_5.png), calculées en parallèle.
pub fn render_panorama(theme: &str, accent: &str, size: u32) -> Vec<Vec<u8>> {
    let scene = build_scene(theme, accent, SEED);
    std::thread::scope(|s| {
        let jobs: Vec<_> = (0..6).map(|f| s.spawn({ let scene = &scene; move || encode_png(&render_face(scene, f, size)) })).collect();
        jobs.into_iter().map(|j| j.join().unwrap_or_default()).collect()
    })
}

/// Bande horizontale à 360° (faces 0 → 3 côte à côte) pour l'aperçu dans les paramètres.
pub fn render_preview_strip(theme: &str, accent: &str, size: u32) -> Vec<u8> {
    let scene = build_scene(theme, accent, SEED);
    let s = size as usize;
    let mut strip = Image::new(size * 4, size);
    for f in 0..4 {
        let face = render_face(&scene, f, size);
        for y in 0..s {
            let dst = (y * s * 4 + f * s) * 4;
            strip.data[dst..dst + s * 4].copy_from_slice(&face.data[y * s * 4..(y + 1) * s * 4]);
        }
    }
    encode_png(&strip)
}

/// Pixels bruts d'une face (comparaison avec la version TypeScript dans les tests).
#[cfg(test)]
pub fn face_pixels(theme: &str, accent: &str, face: usize, size: u32) -> Vec<u8> {
    render_face(&build_scene(theme, accent, SEED), face, size).data
}
