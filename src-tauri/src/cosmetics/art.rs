//! Dessins des cosmétiques d'origine (capes, ailes, auréole, chapeaux, compagnon) et des objets réservés aux rôles :
//! tout est calculé à partir des couleurs choisies, sans image externe (src/main/cosmetics.ts, capes.ts et
//! exclusifs-peinture.ts).
use serde_json::Value;
use std::f64::consts::PI;

use super::paint::{complement, fill, grain, hex, mix, noise, op, regions, sides, Rgb, BLACK, WHITE};
use crate::img::Image;

type Painter = Box<dyn Fn(i32, i32, Rgb, Rgb) -> Rgb>;
type Extra = &'static [(char, &'static str)];

/// Math.round de JavaScript sur un nombre quelconque.
fn jr(x: f64) -> f64 {
    (x + 0.5).floor()
}

fn row_char(rows: &[&str], x: i32, y: i32) -> char {
    if x < 0 || y < 0 {
        return '.';
    }
    rows.get(y as usize).and_then(|r| r.as_bytes().get(x as usize)).map(|c| *c as char).unwrap_or('.')
}

// ------------------------------------------------------------------ capes

/// Dessin en pixels : « a », « b », puis w (blanc), k (noir), l (a éclaircie), d (a assombrie), c (complémentaire).
fn art(rows: Vec<&'static str>, bg: Painter, extra: Extra) -> Painter {
    Box::new(move |x, y, a, b| match row_char(&rows, x, y) {
        'a' => a,
        'l' => mix(a, WHITE, 0.4),
        'd' => mix(a, BLACK, 0.3),
        'b' => b,
        'w' => [244, 242, 236],
        'k' => [24, 25, 34],
        'c' => complement(a),
        ch => match extra.iter().find(|(k, _)| *k == ch) {
            Some((_, h)) => hex(h),
            None => bg(x, y, a, b),
        },
    })
}

fn plain() -> Painter {
    Box::new(|x, y, _a, b| grain(mix(b, BLACK, y as f64 / 60.0), x, y, 4.0, 3))
}

fn night() -> Painter {
    Box::new(|x, y, a, b| {
        let sky = mix(mix(b, BLACK, 0.45), mix(b, a, 0.18), y as f64 / 15.0);
        if noise(x, y, 31) > 0.94 {
            mix(sky, WHITE, 0.6)
        } else {
            sky
        }
    })
}

/// Bordure d'un pixel autour d'un fond.
fn framed(inner: Painter, tone: fn(Rgb, Rgb) -> Rgb) -> Painter {
    Box::new(move |x, y, a, b| if x == 0 || x == 9 || y == 15 { tone(a, b) } else { inner(x, y, a, b) })
}

fn emblem(rows: &[&'static str], top: usize) -> Vec<&'static str> {
    let mut out = vec![".........."; top];
    out.extend_from_slice(rows);
    out
}

fn bg(f: fn(i32, i32, Rgb, Rgb) -> Rgb) -> Painter {
    Box::new(f)
}

fn cape_painter(style: &str) -> Option<Painter> {
    Some(match style {
        // -------------------------------------------------------------- simples
        "rayures" => bg(|x, y, a, b| grain(if x.div_euclid(2) % 2 != 0 { a } else { b }, x, y, 4.0, 1)),
        "diagonales" => bg(|x, y, a, b| grain(if (x + y) % 6 < 3 { a } else { b }, x, y, 4.0, 1)),
        "losanges" => art(
            vec!["....aa....", "...alla...", "..alddla..", ".alddddla.", "..alddla..", "...alla...", "....aa....", "a...bb...a", "....aa....", "...alla...", "..alddla..", ".alddddla.", "..alddla..", "...alla...", "....aa....", "a...bb...a"],
            plain(),
            &[],
        ),
        "degrade" => bg(|x, y, a, b| {
            // tramage : le passage d'une couleur à l'autre reste en pixels francs
            let t = y as f64 / 15.0 + if (x + y) % 2 != 0 { 0.06 } else { -0.06 };
            grain(mix(a, b, jr(t * 6.0) / 6.0), x, y, 3.0, 4)
        }),
        "briques" => bg(|x, y, a, b| {
            if y % 3 == 2 || (x + (y.div_euclid(3) % 2) * 2) % 5 == 0 {
                mix(b, BLACK, 0.15)
            } else {
                grain(a, x, y, 12.0, 6)
            }
        }),
        "coeur" => art(emblem(&["..ll..aa..", ".llaaaaaa.", ".laaaaaad.", ".aaaaaaad.", "..aaaaad..", "...aaad...", "....dd...."], 4), plain(), &[]),
        "etoile" => art(emblem(&["....ll....", "....la....", ".llllaaaa.", "..laaaad..", "...aaad...", "..laaaad..", "..ld..dd..", "..d....d.."], 4), plain(), &[]),
        "smiley" => art(emblem(&["..aaaaaa..", ".laaaaaaa.", ".akaaaaka.", ".akaaaaka.", ".aaaaaaaa.", ".akaaaaka.", ".aakkkkad.", "..aaaadd.."], 3), plain(), &[]),
        "epingle" => framed(art(vec!["..........", "..........", "..........", "...aaaa...", "..a....a..", "..a.aa.a..", "..a.aa.a..", "..a....a..", "...aaaa..."], plain(), &[]), |a, _| a),

        // -------------------------------------------------------------- scènes et emblèmes
        "vagues" => art(
            vec!["..........", "..........", "..........", "...www....", "..wlllw...", ".wlaa.w...", ".wla......", "wllaa...ww", "llaaaaallw", "aaaaaaaaaa", "aadaaaadaa", "lddllaaddl", "ddddddlldd", "dkdddddddd", "ddddkdddkd", "dddddddddd"],
            bg(|x, y, a, b| grain(mix(b, a, y as f64 / 26.0), x, y, 4.0, 8)),
            &[('k', "#12325f")],
        ),
        "montagnes" => bg(|x, y, a, b| {
            let (xf, yf) = (x as f64, y as f64);
            if (xf - 7.0).hypot(yf - 2.5) < 1.8 {
                return mix(a, WHITE, 0.75);
            }
            let far = 7.0 + (((x + 2) % 6 - 3) as f64).abs() * 1.1;
            let near = 10.0 + (((x + 5) % 8 - 4) as f64).abs() * 1.2;
            if yf >= near {
                return grain(mix(b, BLACK, 0.45), x, y, 4.0, 9);
            }
            if yf >= far {
                return if yf - far < 1.2 { [238, 242, 248] } else { grain(mix(a, b, 0.55), x, y, 4.0, 9) };
            }
            mix(mix(b, a, 0.25), mix(a, WHITE, 0.25), yf / 10.0)
        }),
        "foret" => bg(|x, y, a, b| {
            let tree = |cx: f64, top: i32, h: i32, k: f64| -> Option<Rgb> {
                let t = y - top;
                if t < 0 {
                    return None;
                }
                let d = (x as f64 + 0.5 - cx).abs();
                if t >= h {
                    return if d < 0.9 && t < h + 2 { Some([93, 61, 36]) } else { None };
                }
                if d < 0.6 + (t % 4) as f64 * 0.55 + t as f64 * 0.14 {
                    Some(mix(a, BLACK, k + if t % 4 == 3 { 0.15 } else { 0.0 }))
                } else {
                    None
                }
            };
            tree(3.0, 6, 8, 0.05).or_else(|| tree(7.4, 4, 10, 0.25)).or_else(|| tree(0.4, 9, 6, 0.35)).unwrap_or_else(|| {
                if y > 14 {
                    mix(a, BLACK, 0.45)
                } else {
                    mix(mix(b, WHITE, 0.1), mix(b, WHITE, 0.45), y as f64 / 15.0)
                }
            })
        }),
        "crane" => art(emblem(&["..llllll..", ".llllllla.", ".lkkllkka.", ".lkkllkka.", ".lllkklla.", "..llllla..", "..lklkla..", "..d.d.d..."], 3), plain(), &[]),
        "cerisier" => bg(|x, y, a, b| {
            let (xf, yf) = (x as f64, y as f64);
            let branch = (yf - (12.0 - xf * 0.9)).abs() < 0.7 || (x > 3 && x < 8 && (yf - (4.0 + (xf - 3.0) * 0.4)).abs() < 0.6);
            const PTS: [(i32, i32); 7] = [(2, 8), (5, 5), (8, 3), (7, 8), (3, 12), (1, 4), (8, 12)];
            let bloom = PTS.iter().any(|&(cx, cy)| (x - cx).abs() + (y - cy).abs() < 2);
            let heart = PTS.iter().any(|&(cx, cy)| x == cx && y == cy);
            if heart {
                [255, 232, 150]
            } else if bloom {
                grain(a, x, y, 12.0, 10)
            } else if branch {
                [96, 64, 48]
            } else {
                grain(mix(b, WHITE, 0.05 + yf / 60.0), x, y, 3.0, 10)
            }
        }),
        "eclair" => art(emblem(&[".....lla..", "....lla...", "...lla....", "..llaaaa..", "....laa...", "...laa....", "..laa.....", "..la......", "..a......."], 3), night(), &[]),
        "flocons" => art(
            vec!["..........", "..l.......", "l.l.l..w..", ".lwl......", "llwll..l..", ".lwl......", "l.l.l.....", "..l...l...", "....l.l.l.", ".w...lwl..", "....llwll.", ".....lwl..", "..l.l.l.l.", "......l...", ".w......w.", ".........."],
            bg(|x, y, a, b| grain(mix(mix(b, BLACK, 0.25), a, y as f64 / 40.0), x, y, 3.0, 11)),
            &[],
        ),
        "lunes" => art(
            vec!["..........", "....aa....", ".....aa...", ".....aa...", "....aa....", "..........", "...llll...", "..laallll.", "..lalllal.", "..lllaall.", "...llll...", "..........", "....aa....", "...aa.....", "...aa.....", "....aa...."],
            night(),
            &[],
        ),
        "tresor" => bg(|x, y, a, b| {
            let paper = grain(mix(b, [214, 180, 120], 0.15), x, y, 9.0, 12);
            let path = (x == 2 && y > 9) || (y == 9 && x > 1 && x < 6 && x % 2 == 0) || (x == 6 && y > 4 && y < 9 && y % 2 == 0);
            let cross = (x - 7).abs() == (y - 3).abs() && (x - 7).abs() < 2;
            if cross {
                a
            } else if path && y % 2 == 0 {
                mix(a, BLACK, 0.35)
            } else if x == 0 || x == 9 || y == 0 || y == 15 {
                mix(paper, BLACK, 0.22)
            } else {
                paper
            }
        }),
        "ecossais" => bg(|x, y, a, b| {
            let v = x % 5 == 1 || x % 5 == 2;
            let h = y % 6 == 2 || y % 6 == 3;
            let base = if v && h {
                a
            } else if v || h {
                mix(a, b, 0.5)
            } else {
                b
            };
            if x % 5 == 4 || y % 6 == 5 {
                mix(base, WHITE, 0.3)
            } else {
                grain(base, x, y, 4.0, 13)
            }
        }),

        // -------------------------------------------------------------- élaborées
        "circuit" => art(
            vec![".a....a..a", ".a..l.a..a", ".a..a.a..l", ".al.a.aal.", "..a.a.....", "..a.aaal..", "l.a.......", "a.akkkka.l", "aaakwwkaaa", "..akwwka..", "laakkkkaal", "...a..a...", ".l.a..aa..", ".aaa...a.l", ".......a.a", "aaal...aaa"],
            bg(|x, y, _a, b| grain(mix(b, BLACK, 0.25), x, y, 4.0, 14)),
            &[('k', "#0b1a17"), ('w', "#d8fff0")],
        ),
        "vitrail" => bg(|x, y, a, b| {
            const CELLS: [(f64, f64); 9] = [(1.0, 1.0), (6.0, 2.0), (9.0, 5.0), (3.0, 6.0), (7.0, 8.0), (1.0, 10.0), (5.0, 11.0), (9.0, 12.0), (3.0, 15.0)];
            let mut d: Vec<(f64, usize)> = CELLS.iter().enumerate().map(|(i, &(cx, cy))| ((x as f64 - cx).hypot((y as f64 - cy) * 0.9), i)).collect();
            d.sort_by(|p, q| p.0.partial_cmp(&q.0).unwrap_or(std::cmp::Ordering::Equal));
            if d[1].0 - d[0].0 < 0.55 {
                return [30, 30, 40];
            }
            let tones = [a, b, mix(a, WHITE, 0.4), complement(a), mix(b, WHITE, 0.35), mix(a, b, 0.5)];
            grain(tones[d[0].1 % tones.len()], x, y, 8.0, 15)
        }),
        "galaxie" => bg(|x, y, a, b| {
            let dx = x as f64 - 4.5;
            let dy = (y as f64 - 7.5) * 0.85;
            let r = dx.hypot(dy);
            let arm = (dy.atan2(dx) * 2.0 - r * 1.1).cos();
            let sky = mix(b, BLACK, 0.55);
            if r < 1.2 {
                return [255, 246, 220];
            }
            let k = arm.max(0.0) * (1.0 - r / 8.5).max(0.0);
            if noise(x, y, 51) > 0.93 {
                mix(sky, WHITE, 0.7)
            } else {
                mix(sky, mix(a, complement(a), r / 14.0), (k * 1.35).min(1.0))
            }
        }),
        "ecailles" => bg(|x, y, a, b| {
            let row = y.div_euclid(2);
            let cx = (x as f64 + (row % 2) as f64 * 1.5) % 3.0;
            let c = mix(a, b, row as f64 / 8.0);
            if cx < 0.9 {
                mix(c, BLACK, 0.35)
            } else if y % 2 == 0 {
                mix(c, WHITE, 0.22)
            } else {
                grain(c, x, y, 5.0, 16)
            }
        }),
        "lave" => bg(|x, y, a, b| {
            let (xf, yf) = (x as f64, y as f64);
            let crack = (xf * 0.9 + (yf * 0.7).sin() * 1.7).sin().abs() * (yf * 0.55 + xf * 0.35).cos().abs();
            let rock = grain(mix(b, BLACK, 0.2), x, y, 10.0, 17);
            if crack < 0.09 {
                mix(a, WHITE, 0.55)
            } else if crack < 0.22 {
                a
            } else if crack < 0.32 {
                mix(rock, a, 0.4)
            } else {
                rock
            }
        }),
        "couchant" => bg(|x, y, a, b| {
            let (xf, yf) = (x as f64, y as f64);
            let d = (xf - 4.5).hypot(yf - 7.5);
            if d < 3.6 && y < 9 {
                return if y % 2 != 0 && y > 5 { mix(a, b, 0.45) } else { mix([255, 226, 140], a, yf / 12.0) };
            }
            if y >= 9 {
                return if (x + y * 2) % 5 == 0 && (xf - 4.5).abs() < 4.0 { mix(a, WHITE, 0.4) } else { mix(mix(b, BLACK, 0.15), b, (yf - 9.0) / 7.0) };
            }
            mix(b, a, (yf / 9.0).powf(1.4))
        }),
        "royale" => art(
            vec!["wwkwwwwkww", "kwwwkwwwwk", "wwwwwwwwww", "b........b", "b...bb...b", "b.b.bb.b.b", "b.bbbbbb.b", "b.bkbbkb.b", "b.bbbbbb.b", "b........b", "b.b....b.b", "b...bb...b", "b...bb...b", "b.b....b.b", "b........b", "bbbbbbbbbb"],
            bg(|x, y, a, _b| grain(mix(a, BLACK, y as f64 / 70.0), x, y, 5.0, 18)),
            &[('k', "#7c1f2e")],
        ),
        "neon" => art(
            vec!["..w.......", "........w.", "...yyyy...", "..yyyyyy..", ".yyyyyyyy.", "..........", ".oooooooo.", "..........", "aaaaaaaaaa", "k.a.kk.a.k", "aaaaaaaaaa", "ka..kk..ak", "a...kk...a", "aaaaaaaaaa", "...a..a...", "..a....a.."],
            bg(|_x, y, a, b| mix(mix(b, BLACK, 0.55), a, if y > 8 { 0.12 } else { y as f64 / 60.0 })),
            &[('y', "#ffd36b"), ('o', "#ff8f5c"), ('k', "#8a2bd0")],
        ),
        "ancre" => art(
            emblem(&["....ll....", "...l..a...", "....la....", "..aaaaaa..", "....la....", "....la....", ".a..la..a.", ".aa.la.aa.", "..aaaaaa..", "....dd...."], 2),
            framed(plain(), |a, _| mix(a, BLACK, 0.2)),
            &[],
        ),
        "champs" => art(
            vec!["..........", ".yy...ww..", ".yy..wwww.", "..........", "..........", "......lll.", "...lllllll", "lllllaaall", "aaaallaaaa", "aallaaallh", "llaaallaah", "aaadaaaahh", "addaaadahh", "daaaddaahd", "aaddaaadha", "ddaaaddaha"],
            bg(|_x, y, _a, b| mix(mix(b, WHITE, 0.1), WHITE, y as f64 / 14.0)),
            &[('y', "#ffe38a"), ('h', "#e0b458")],
        ),

        // -------------------------------------------------------------- légendaires
        "phenix" => art(
            vec!["..........", "....ll....", "a...ly...a", "aa..ll..aa", "ala.ll.ala", "alaallaala", ".alalyala.", ".aallllaa.", "..aalyaa..", "...alla...", "...ayya...", "..ay.ya...", "..y..y.y..", ".y...y..y.", ".....y....", ".........."],
            bg(|x, y, a, b| grain(mix(mix(b, BLACK, 0.35), a, ((y - 9) as f64 / 22.0).max(0.0)), x, y, 5.0, 20)),
            &[('y', "#ffe27a")],
        ),
        "labradorite" => bg(|x, y, a, b| {
            // facettes de pierre sombre, reflets irisés sur une diagonale
            let k = (x * 2 + y) % 7;
            let f = (x * 2 + y).div_euclid(7) + (y * 2 - x + 20).div_euclid(6);
            let n = noise(f, f * 3, 71);
            let glow = (1.0 - (x as f64 + (15 - y) as f64 * 0.55 - 6.5).abs() / 4.2).max(0.0);
            let hues = [a, mix(a, [63, 134, 232], 0.6), mix(a, [126, 91, 246], 0.75), [255, 197, 107]];
            let hue = hues[((n * 4.0).floor() as usize) % 4];
            let stone = mix(b, BLACK, 0.2 + n * 0.35);
            let c = mix(stone, hue, glow * (0.45 + n * 0.5));
            if k == 0 {
                mix(c, WHITE, 0.12 + glow * 0.3)
            } else {
                c
            }
        }),
        "doree" => bg(|x, y, a, b| {
            let (xf, yf) = (x as f64, y as f64);
            let cx = (xf - 4.5).abs();
            let swirl = (cx * 1.7 + yf * 0.9).sin() * (yf * 0.75 - cx).cos();
            let gold = mix(a, WHITE, 0.15 + 0.35 * ((xf + yf) * 0.6).sin().max(0.0));
            if x == 0 || x == 9 || y == 0 || y == 15 || swirl > 0.28 {
                gold
            } else {
                grain(mix(b, BLACK, 0.1), x, y, 5.0, 22)
            }
        }),
        "portail" => bg(|x, y, a, b| {
            let dx = (x as f64 - 4.5) / 4.2;
            let dy = (y as f64 - 7.8) / 7.0;
            let r = dx.hypot(dy);
            if r > 1.08 {
                return grain(mix(b, BLACK, 0.3), x, y, 9.0, 23);
            }
            if r > 0.86 {
                return mix(a, WHITE, 0.55);
            }
            let s = (dy.atan2(dx) * 3.0 + r * 9.0).sin();
            mix(mix(a, BLACK, 0.55), a, 0.35 + 0.6 * s.max(0.0))
        }),
        _ => return exclusive_cape(style),
    })
}

const GLINT: Rgb = [255, 243, 201];

/// Capes réservées aux rôles. Dessin 10 × 16 : a, l (a éclaircie), d (a assombrie), y (éclat), g (bordure).
fn exclusive_cape(style: &str) -> Option<Painter> {
    let art2 = |rows: Vec<&'static str>, bg: Painter| -> Painter {
        Box::new(move |x, y, a, b| match row_char(&rows, x, y) {
            'a' => a,
            'l' => mix(a, WHITE, 0.4),
            'd' => mix(a, BLACK, 0.35),
            'y' => GLINT,
            'g' => mix(a, WHITE, 0.12 + 0.25 * ((x + y) as f64 * 0.7).sin().max(0.0)),
            _ => bg(x, y, a, b),
        })
    };
    match style {
        // pierre sombre cerclée d'or, le « L » doré au centre, un reflet qui la traverse en biais
        "partenaire" => Some(art2(
            vec!["gggggggggg", "g........g", "g........g", "g..y.....g", "g..la....g", "g..la....g", "g..la....g", "g..la....g", "g..la....g", "g..la....g", "g..laaaa.g", "g..ddddd.g", "g........g", "g........g", "g........g", "gggggggggg"],
            bg(|x, y, a, b| {
                let sheen = (1.0 - (x as f64 - y as f64 * 0.6 - 1.5).abs() / 2.2).max(0.0);
                grain(mix(mix(b, BLACK, 0.15 + y as f64 / 50.0), a, sheen * 0.16), x, y, 4.0, 41)
            }),
        )),
        // carte électronique, pistes et soudures, le « β » au milieu
        "beta" => Some(bg(|x, y, a, b| {
            const GLYPH: [&str; 8] = [".aa..", "a..a.", "a..a.", "aaa..", "a..a.", "a..a.", "aaa..", "a...."];
            let trace = (y == 2 && x > 0 && x < 8) || (x == 8 && y > 1 && y < 13) || (y == 13 && x > 1 && x < 9) || (x == 1 && y > 3 && y < 14) || (y == 14 && x > 4 && x < 8);
            let via = (x == 1 && y == 3) || (x == 8 && y == 13) || (x == 7 && y == 2) || (x == 5 && y == 14);
            let (gx, gy) = (x - 3, y - 4);
            if (0..5).contains(&gx) && (0..8).contains(&gy) && GLYPH[gy as usize].as_bytes()[gx as usize] == b'a' {
                return mix(a, WHITE, 0.25);
            }
            if via {
                return mix(a, WHITE, 0.55);
            }
            if trace {
                return mix(a, BLACK, 0.15);
            }
            let board = mix(b, a, 0.08 + 0.05 * noise(x, y, 17));
            grain(mix(board, BLACK, y as f64 / 70.0), x, y, 3.0, 29)
        })),
        _ => None,
    }
}

fn hypot_near(x: i32, y: i32, x0: f64, y0: f64, x1: f64, y1: f64) -> bool {
    let (xf, yf) = (x as f64, y as f64);
    let t = ((xf - x0) * (x1 - x0) + (yf - y0) * (y1 - y0)) / ((x1 - x0).powi(2) + (y1 - y0).powi(2));
    if t <= 0.0 || t >= 1.0 {
        return false;
    }
    let px = x0 + t * (x1 - x0);
    let py = y0 + t * (y1 - y0);
    (px - xf).hypot(py - yf) < 0.5
}

/// Motifs d'origine de la face visible (10 × 16).
fn cape_front(style: &str, x: i32, y: i32, a: Rgb, b: Rgb) -> Rgb {
    let (xf, yf) = (x as f64, y as f64);
    match style {
        "strates" => {
            // couches ondulées, du haut (couleur 2) vers le bas (couleur 1)
            let wave = yf + 1.4 * (xf * 0.85 + yf * 0.35).sin();
            let band = (wave / 3.4).floor().clamp(0.0, 4.0);
            let line = (wave / 3.4 - jr(wave / 3.4)).abs() < 0.09;
            let col = mix(b, a, band / 4.0);
            grain(if line { mix(col, BLACK, 0.35) } else { col }, x, y, 7.0, 3)
        }
        "constellation" => {
            let sky = mix(mix(b, BLACK, 0.6), mix(b, BLACK, 0.3), yf / 15.0);
            const STARS: [(i32, i32); 7] = [(2, 2), (7, 3), (4, 6), (8, 8), (1, 10), (5, 12), (8, 14)];
            if STARS.iter().any(|&(sx, sy)| sx == x && sy == y) {
                return mix(a, WHITE, 0.45);
            }
            // liaisons discrètes entre quelques étoiles
            if hypot_near(x, y, 2.0, 2.0, 4.0, 6.0) || hypot_near(x, y, 4.0, 6.0, 8.0, 8.0) || hypot_near(x, y, 1.0, 10.0, 5.0, 12.0) {
                return mix(sky, a, 0.45);
            }
            if noise(x, y, 11) > 0.93 {
                mix(sky, WHITE, 0.25)
            } else {
                sky
            }
        }
        "braise" => {
            let col = mix(mix(b, BLACK, 0.3), a, (yf / 15.0).powf(1.3));
            if y > 6 && noise(x, y, 5) > 0.86 {
                return mix(a, WHITE, 0.55);
            }
            grain(col, x, y, 9.0, 9)
        }
        "aurore" => {
            // rideaux lumineux ondulants sur un ciel nocturne, étoiles en bas
            let sky = mix(mix(b, BLACK, 0.55), mix(b, BLACK, 0.15), yf / 15.0);
            let wave = 0.5 + 0.5 * (xf * 1.15 + 2.6 * (yf * 0.38 + 0.7).sin()).sin();
            let fade = (1.0 - yf / 12.5).max(0.0);
            let t = wave.powf(1.8) * fade;
            if t < 0.08 && y > 8 && noise(x, y, 13) > 0.88 {
                return mix(sky, WHITE, 0.55);
            }
            let curtain = mix(a, mix(a, complement(a), 0.35), yf / 15.0);
            grain(mix(sky, mix(curtain, WHITE, 0.25 * t), (t * 1.15).min(1.0)), x, y, 5.0, 13)
        }
        "eclats" => {
            // éclats d'améthyste qui poussent depuis le bas, facette claire à gauche
            let mut col = grain(mix(b, BLACK, 0.2), x, y, 4.0, 17);
            if noise(x, y, 21) > 0.95 {
                col = mix(b, a, 0.45);
            }
            for (cx, top, w) in [(2.0, 5, 1.7), (8.2, 6, 1.5), (5.2, 1, 2.3), (3.4, 10, 1.3), (7.2, 11, 1.2)] {
                if y < top {
                    continue;
                }
                let half = ((y - top + 1) as f64 / (16 - top) as f64) * w + 0.2;
                let dx = xf + 0.5 - cx;
                if dx.abs() > half {
                    continue;
                }
                col = if y == top {
                    mix(a, WHITE, 0.6)
                } else if dx < 0.0 {
                    mix(a, WHITE, 0.3)
                } else {
                    mix(a, BLACK, 0.18)
                };
            }
            col
        }
        "runes" => {
            // pierre gravée de runes lumineuses, liseré ponctué
            let stone = grain(mix(b, BLACK, 0.05), x, y, 9.0, 19);
            if x == 0 || x == 9 {
                return if y % 3 == 1 { mix(a, BLACK, 0.15) } else { mix(b, BLACK, 0.4) };
            }
            if y == 0 || y == 15 {
                return mix(b, BLACK, 0.4);
            }
            const GLYPHS: [(i32, &[&str]); 3] = [(2, &["0110", "1001", "1111", "1001"]), (7, &["1001", "0110", "0110", "1001"]), (12, &["1110", "0100", "0111"])];
            let on = |gx: i32, gy: i32| GLYPHS.iter().any(|(top, rows)| gy >= *top && gy < top + rows.len() as i32 && (3..=6).contains(&gx) && rows[(gy - top) as usize].as_bytes()[(gx - 3) as usize] == b'1');
            if on(x, y) {
                return mix(a, WHITE, 0.3);
            }
            if on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1) {
                return mix(stone, a, 0.3);
            }
            stone
        }
        _ => {
            // damier avec liseré
            if x == 0 || x == 9 || y == 0 || y == 15 {
                return mix(b, BLACK, 0.4);
            }
            if ((x >> 1) + (y >> 1)) % 2 != 0 {
                a
            } else {
                b
            }
        }
    }
}

fn spec_str<'a>(c: &'a Value, k: &str) -> &'a str {
    c[k].as_str().unwrap_or("")
}

pub fn cape_texture(c: &Value) -> Image {
    let mut img = Image::new(64, 32);
    let style = spec_str(c, "style");
    let a = hex(spec_str(c, "color"));
    let b = hex(spec_str(c, "color2"));
    let edge = mix(b, BLACK, 0.5);
    let inner = mix(b, BLACK, 0.35);
    let r = regions(0, 0, 10, 16, 1);
    for face in [r.top, r.bottom, r.right, r.left] {
        fill(&mut img, face[0], face[1], face[2], face[3], |_, _| Some(op(edge)));
    }
    let [x0, y0, w, h] = r.back;
    fill(&mut img, x0, y0, w, h, |x, y| Some(op(grain(inner, x, y, 5.0, 7))));
    let painter = cape_painter(style);
    let [x0, y0, w, h] = r.front;
    fill(&mut img, x0, y0, w, h, |x, y| Some(op(match &painter {
        Some(p) => p(x, y, a, b),
        None => cape_front(style, x, y, a, b),
    })));
    img
}

// ------------------------------------------------------------------ ailes

fn wing_alpha(style: &str, s: f64, t: f64) -> f64 {
    // renvoie 0 (vide) ou une valeur 0..1 de « hauteur » utilisée pour l'ombrage
    if style == "cristal" {
        for (t0, t1, len, w) in [(0.16, 0.02, 0.98, 0.1), (0.24, 0.3, 0.86, 0.1), (0.32, 0.58, 0.72, 0.09), (0.4, 0.86, 0.56, 0.08)] {
            if s > len {
                continue;
            }
            let line = t0 + (t1 - t0) * (s / len);
            let hw = w * (1.0 - s / len) + 0.02;
            let dist = (t - line).abs();
            if dist < hw {
                return 1.0 - dist / hw;
            }
        }
        return 0.0;
    }
    // plumes : un bras en haut et des plumes pendantes de longueur décroissante
    if t > 0.05 && t < 0.2 && s < 0.97 {
        return 0.9;
    }
    for i in 0..6 {
        let center = 0.1 + i as f64 * 0.165;
        let len = 0.95 - i as f64 * 0.11;
        let half = 0.075;
        let dx = (s - center).abs();
        if dx < half && t >= 0.12 && t < len {
            let tip = if len - t < half { (half * half - (half - (len - t)).powi(2)).max(0.0).sqrt() } else { half };
            if dx < tip {
                return 0.45 + 0.55 * (1.0 - dx / half);
            }
        }
    }
    0.0
}

/// Distance d'un point à un segment (dans le repère de l'aile).
fn segment(s: f64, t: f64, a: (f64, f64), b: (f64, f64)) -> f64 {
    let dx = b.0 - a.0;
    let dy = b.1 - a.1;
    let k = (((s - a.0) * dx + (t - a.1) * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
    (s - a.0 - k * dx).hypot(t - a.1 - k * dy)
}

/// Formes d'ailes ajoutées au catalogue, et ailes réservées aux rôles (s : 0 au corps, 1 au bout ; t : 0 en haut).
fn wing_extra(style: &str, s: f64, t: f64, base: Rgb) -> Option<Option<Rgb>> {
    Some(match style {
        // trois rangs de plumes, du duvet clair aux longues rémiges
        "ange" => (|| {
            let arch = 0.2 - 0.16 * (s * 2.6).sin();
            if t < arch {
                return None;
            }
            for (len, k, n) in [(0.3, 0.75, 5.0), (0.55, 0.45, 5.0), (0.92, 0.1, 6.0)] {
                let bottom = arch + len * (1.0 - s * 0.45) * (0.82 + 0.18 * (s * n * PI).sin().abs());
                if t < bottom {
                    return Some(if bottom - t < 0.05 { mix(base, BLACK, 0.2) } else { mix(base, WHITE, k) });
                }
            }
            None
        })(),
        "chauve-souris" => (|| {
            let top = 0.22 - 0.2 * ((s * 1.15).min(1.0) * PI).sin() + s * 0.08;
            if t < top {
                return None;
            }
            if t < top + 0.07 {
                return Some(mix(base, WHITE, 0.25));
            }
            let scallop = 0.92 - s * 0.42 - 0.2 * (s * 3.0 * PI).sin().abs();
            if t > scallop {
                return None;
            }
            for x in [0.34, 0.67, 0.98] {
                if (s - x * (0.75 + t * 0.32)).abs() < 0.035 {
                    return Some(mix(base, WHITE, 0.15));
                }
            }
            Some(mix(base, BLACK, 0.32 + t * 0.2))
        })(),
        "fee" => (|| {
            let lobe = |cx: f64, cy: f64, rx: f64, ry: f64, tilt: f64| {
                let x = (s - cx) * tilt.cos() + (t - cy) * tilt.sin();
                let y = -(s - cx) * tilt.sin() + (t - cy) * tilt.cos();
                (x / rx).powi(2) + (y / ry).powi(2)
            };
            let e = lobe(0.5, 0.28, 0.54, 0.2, -0.45).min(lobe(0.38, 0.7, 0.42, 0.15, 0.5));
            if e > 1.0 {
                return None;
            }
            if e > 0.7 {
                return Some(mix(base, WHITE, 0.55));
            }
            Some(if noise(jr(s * 16.0) as i32, jr(t * 20.0) as i32, 5) > 0.72 { WHITE } else { mix(base, WHITE, 0.18 + 0.4 * (1.0 - s)) })
        })(),
        "libellule" => (|| {
            for (y0, y1, w) in [(0.3, 0.08, 0.1), (0.46, 0.62, 0.09)] {
                let d = segment(s, t, (0.04, y0), (0.98, y1));
                let half = w * (0.55 + 0.6 * (s.min(1.0) * 2.4).sin());
                if d < half {
                    return Some(if d > half - 0.045 {
                        mix(base, BLACK, 0.35)
                    } else if s > 0.82 && d < half * 0.6 {
                        mix(base, BLACK, 0.5)
                    } else if jr(s * 16.0) % 3.0 == 0.0 {
                        mix(base, WHITE, 0.35)
                    } else {
                        mix(base, WHITE, 0.62)
                    });
                }
            }
            None
        })(),
        "mecaniques" => (|| {
            let steel: Rgb = [150, 162, 180];
            let hub = (s - 0.12).hypot((t - 0.2) * 1.25);
            if hub < 0.13 {
                return Some(if hub < 0.06 { mix(base, WHITE, 0.4) } else { mix(steel, BLACK, 0.3) });
            }
            if segment(s, t, (0.1, 0.2), (0.94, 0.06)) < 0.055 {
                return Some(mix(steel, WHITE, 0.3));
            }
            for i in 0..5 {
                let x0 = 0.22 + i as f64 * 0.17;
                let len = 0.9 - i as f64 * 0.13;
                let d = (s - x0 - (t - 0.1) * 0.12).abs();
                if t > 0.12 && t < len && d < 0.065 {
                    return Some(if t > len - 0.1 {
                        base
                    } else if d < 0.02 {
                        mix(steel, BLACK, 0.35)
                    } else {
                        steel
                    });
                }
            }
            None
        })(),
        "feuillage" => (|| {
            if segment(s, t, (0.0, 0.3), (0.92, 0.08)) < 0.035 {
                return Some([104, 72, 42]);
            }
            for (cx, cy, r, a) in [(0.24, 0.42, 0.3, 1.25), (0.46, 0.4, 0.32, 1.15), (0.68, 0.32, 0.3, 1.0), (0.86, 0.2, 0.22, 0.75), (0.2, 0.7, 0.24, 1.4), (0.42, 0.68, 0.22, 1.2)] {
                let x = (s - cx) * f64::cos(a) + (t - cy) * f64::sin(a);
                let y = -(s - cx) * f64::sin(a) + (t - cy) * f64::cos(a);
                let e = (x / r).powi(2) + (y / (r * 0.42)).powi(2);
                if e < 1.0 {
                    return Some(if y.abs() < 0.03 {
                        mix(base, WHITE, 0.4)
                    } else if e > 0.72 {
                        mix(base, BLACK, 0.3)
                    } else {
                        mix(base, if cx > 0.5 { WHITE } else { BLACK }, 0.1)
                    });
                }
            }
            None
        })(),
        "flammes" => (|| {
            let top = 0.26 - 0.2 * ((s * 1.1).min(1.0) * PI * 0.8).sin();
            let tongue = 0.97 - s * 0.5 - 0.26 * (s * 8.6 + 0.6).sin().abs();
            if t < top - 0.12 * (s * 11.0).sin().abs() || t > tongue {
                return None;
            }
            let k = (t - top) / (tongue - top).max(0.1);
            Some(if k < 0.22 {
                [255, 244, 190]
            } else if k < 0.5 {
                mix([255, 214, 84], base, (k - 0.22) / 0.28)
            } else if k < 0.8 {
                base
            } else {
                mix(base, BLACK, 0.28)
            })
        })(),
        "os" => (|| {
            let bones = [((0.02, 0.28), (0.5, 0.06), 0.055), ((0.5, 0.06), (0.97, 0.2), 0.05), ((0.5, 0.08), (0.42, 0.86), 0.035), ((0.64, 0.1), (0.66, 0.74), 0.032), ((0.8, 0.14), (0.88, 0.6), 0.03), ((0.3, 0.16), (0.2, 0.8), 0.035)];
            for (a, b, w) in bones {
                let joint = (s - a.0).hypot(t - a.1).min((s - b.0).hypot(t - b.1));
                let d = segment(s, t, a, b);
                if joint < w + 0.025 {
                    return Some(mix(base, WHITE, 0.35));
                }
                if d < w {
                    return Some(if d > w * 0.55 { mix(base, BLACK, 0.2) } else { base });
                }
            }
            None
        })(),
        "neon" => (|| {
            let pts = [(0.03, 0.32), (0.42, 0.05), (0.96, 0.1), (0.78, 0.36), (0.9, 0.5), (0.6, 0.58), (0.62, 0.8), (0.34, 0.7), (0.2, 0.94), (0.03, 0.6)];
            let mut d: f64 = 1.0;
            for i in 0..pts.len() {
                d = d.min(segment(s, t, pts[i], pts[(i + 1) % pts.len()]));
            }
            d = d.min(segment(s, t, (0.1, 0.4), (0.72, 0.2)).min(segment(s, t, (0.12, 0.52), (0.56, 0.44))));
            if d < 0.03 {
                Some(mix(base, WHITE, 0.65))
            } else if d < 0.065 {
                Some(base)
            } else {
                None
            }
        })(),
        // partenaire : trois rangs de plumes d'or, liseré clair au bord d'attaque, pointes assombries
        "partenaire" => (|| {
            let arch = 0.18 - 0.15 * (s * 2.7).sin();
            if t < arch {
                return None;
            }
            if t < arch + 0.05 {
                return Some(GLINT);
            }
            let feather = (s * 7.0 * PI).sin().abs();
            for (len, k) in [(0.3, 0.45), (0.56, 0.22), (0.9, 0.0)] {
                let bottom = arch + len * (1.0 - s * 0.42) * (0.84 + 0.16 * feather);
                if t < bottom {
                    let edge = bottom - t < 0.05;
                    let c = mix(base, WHITE, k + 0.12 * (1.0 - s));
                    return Some(if edge {
                        mix(base, BLACK, 0.3)
                    } else if feather < 0.12 {
                        mix(c, BLACK, 0.18)
                    } else {
                        c
                    });
                }
            }
            None
        })(),
        _ => return None,
    })
}

/// Couleur d'un point de l'aile (s : 0 au corps, 1 au bout ; t : 0 en haut, 1 en bas), ou None s'il est vide.
fn wing_color(style: &str, s: f64, t: f64, base: Rgb) -> Option<Rgb> {
    let light = mix(base, WHITE, 0.55);
    let dark = mix(base, BLACK, 0.35);
    if style == "cristal" || style == "plumes" {
        let a = wing_alpha(style, s, t);
        if a <= 0.0 {
            return None;
        }
        return Some(if style == "cristal" { mix(dark, light, a * 0.8 + (1.0 - s) * 0.2) } else { mix(dark, light, a * 0.7 + (1.0 - t) * 0.3) });
    }
    if style == "papillon" {
        // deux lobes, bordure sombre, ocelle et nervures
        let e1 = ((s - 0.52) / 0.5).powi(2) + ((t - 0.3) / 0.31).powi(2);
        let e2 = ((s - 0.36) / 0.35).powi(2) + ((t - 0.75) / 0.25).powi(2);
        let e = e1.min(e2);
        if e > 1.0 {
            return None;
        }
        if e > 0.66 {
            return Some(mix(base, BLACK, 0.6));
        }
        let spot = ((s - 0.64) / 0.14).hypot((t - 0.28) / 0.12);
        if spot < 0.5 {
            return Some(mix(base, WHITE, 0.85));
        }
        if spot < 1.0 {
            return Some(mix(base, BLACK, 0.5));
        }
        let ang = (t - 0.5).atan2(s + 0.02);
        if s > 0.12 && (ang * 4.5).sin().abs() < 0.14 {
            return Some(mix(base, BLACK, 0.32));
        }
        return Some(mix(mix(base, WHITE, 0.3), base, (s * 1.4).min(1.0)));
    }
    if let Some(c) = wing_extra(style, s, t, base) {
        return c;
    }
    // dragon : doigts osseux rayonnant depuis l'épaule, membrane festonnée entre eux
    let dx = s;
    let dy = (t - 0.06) * 1.25;
    let r = dx.hypot(dy);
    let th = dy.atan2(dx) * 180.0 / PI;
    const F: [(f64, f64); 4] = [(-3.0, 1.04), (25.0, 1.02), (50.0, 0.94), (74.0, 0.86)];
    for (fa, fl) in F {
        let off = (th - fa).abs();
        if off < 40.0 && r < fl && r * (off * PI / 180.0).sin() < 0.05 + 0.04 * (1.0 - r) {
            return Some(mix(mix(base, WHITE, 0.45), base, r * 0.6));
        }
    }
    if th < F[0].0 || th > F[F.len() - 1].0 {
        return None;
    }
    let i = (0..F.len() - 1).find(|&k| th <= F[k + 1].0)?;
    let u = (th - F[i].0) / (F[i + 1].0 - F[i].0);
    let edge = F[i].1 + (F[i + 1].1 - F[i].1) * u - 0.24 * (PI * u).sin();
    if r > edge {
        return None;
    }
    Some(mix(mix(base, BLACK, 0.5), mix(base, BLACK, 0.15), r / edge))
}

/// Dimensions d'une aile (shared/cosmetics.ts, WING).
pub const WING_W: i32 = 16;
pub const WING_H: i32 = 20;

pub fn wings_texture(c: &Value) -> Image {
    let mut img = Image::new(64, 64);
    let base = hex(spec_str(c, "color"));
    let style = spec_str(c, "style");
    for (v, right) in [(0, true), (32, false)] {
        let r = regions(0, v, WING_W, WING_H, 1);
        for face in ["front", "back"] {
            let [x0, y0, w, h] = r.face(face);
            fill(&mut img, x0, y0, w, h, |x, y| {
                let p = (x as f64 + 0.5) / w as f64;
                // texel 0 au bout de l'aile sur la face avant de l'aile droite (voir repère du modèle)
                let s = if face == "front" {
                    if right {
                        1.0 - p
                    } else {
                        p
                    }
                } else if right {
                    p
                } else {
                    1.0 - p
                };
                let t = (y as f64 + 0.5) / h as f64;
                wing_color(style, s, t, base).map(|col| op(grain(col, x, y + v, 6.0, 2)))
            });
        }
        // tranches de 1 pixel : transparentes (la forme vient des faces)
    }
    img
}

// ------------------------------------------------------------------ auréole, chapeaux, compagnon

pub fn halo_texture(c: &Value) -> Image {
    let mut img = Image::new(32, 32);
    let base = hex(spec_str(c, "color"));
    fill(&mut img, 0, 0, 32, 32, |x, y| Some(op(if noise(x, y, 4) > 0.8 { mix(base, WHITE, 0.75) } else { mix(base, WHITE, 0.3 + 0.2 * noise(x, y, 8)) })));
    img
}

pub fn hat_texture(c: &Value) -> Image {
    let mut img = Image::new(64, 32);
    let base = hex(spec_str(c, "color"));
    let gold = hex("#f3c74f");
    match spec_str(c, "style") {
        "sorcier" => {
            // bord, cône en paliers (plus clair vers la pointe), ruban doré et petites étoiles
            let rb = regions(0, 0, 13, 1, 13);
            fill(&mut img, rb.top[0], rb.top[1], 13, 13, |x, y| Some(op(grain(base, x, y, 5.0, 1))));
            fill(&mut img, rb.bottom[0], rb.bottom[1], 13, 13, |x, y| Some(op(grain(mix(base, BLACK, 0.3), x, y, 5.0, 2))));
            sides(&mut img, 0, 0, 13, 1, 13, |_, _, _| Some(op(mix(base, BLACK, 0.2))));
            let mut tier = |u: i32, v: i32, w: i32, h: i32, light: f64, band: bool| {
                let col = mix(base, WHITE, light);
                let r = regions(u, v, w, h, w);
                fill(&mut img, r.top[0], r.top[1], w, w, |x, y| Some(op(grain(col, x, y, 5.0, 3))));
                sides(&mut img, u, v, w, h, w, |x, y, face| {
                    if band && y == h - 1 {
                        return Some(op(grain(mix(gold, base, 0.15), x, y, 6.0, 4)));
                    }
                    if noise(x + u, y + v, face.len() as i32) > 0.9 {
                        return Some(op(mix(gold, WHITE, 0.25)));
                    }
                    Some(op(grain(col, x, y, 5.0, 5)))
                });
            };
            tier(0, 14, 8, 3, 0.0, true);
            tier(32, 14, 6, 3, 0.06, false);
            tier(32, 23, 4, 2, 0.12, false);
            tier(48, 23, 2, 2, 0.18, false);
        }
        "cornes" => {
            // de la base (sombre) à la pointe (claire), anneaux marqués
            for (k, (u, v, sz, shade)) in [(0, 0, 2, 0.4), (8, 0, 2, 0.2), (16, 0, 1, 0.0), (20, 0, 1, -0.3)].into_iter().enumerate() {
                let k = k as i32;
                let col = if shade >= 0.0 { mix(base, BLACK, shade) } else { mix(base, WHITE, -shade) };
                fill(&mut img, u, v, sz * 4, sz * 2, |x, y| Some(op(grain(if (y + k) % 2 != 0 { mix(col, BLACK, 0.12) } else { col }, x, y, 6.0, 7 + k))));
            }
        }
        "bonnet" => {
            let knit = |x: i32, y: i32| Some(op(grain(if x % 2 != 0 { mix(base, BLACK, 0.18) } else { base }, x, y, 6.0, 1)));
            let r = regions(0, 0, 8, 4, 8);
            fill(&mut img, r.top[0], r.top[1], 8, 8, knit);
            sides(&mut img, 0, 0, 8, 4, 8, |x, y, _| knit(x, y));
            let band = mix(base, WHITE, 0.35);
            let rb = regions(0, 12, 8, 2, 8);
            fill(&mut img, rb.top[0], rb.top[1], 8, 8, |_, _| Some(op(band)));
            sides(&mut img, 0, 12, 8, 2, 8, |x, y, _| Some(op(grain(if x % 2 != 0 { mix(band, BLACK, 0.12) } else { band }, x, y, 5.0, 3))));
            fill(&mut img, 32, 0, 8, 4, |x, y| Some(op(grain(mix(base, WHITE, 0.75), x, y, 10.0, 6))));
        }
        "couronne" => {
            let gem = complement(base);
            sides(&mut img, 0, 0, 8, 3, 8, |x, y, face| {
                if (face == "front" || face == "back") && (3..=4).contains(&x) && y == 1 {
                    return Some(op(mix(gem, WHITE, 0.2)));
                }
                if (face == "left" || face == "right") && x == 3 && y == 1 {
                    return Some(op(gem));
                }
                Some(op(grain(if y == 2 { mix(base, BLACK, 0.2) } else { mix(base, WHITE, if y == 0 { 0.35 } else { 0.1 }) }, x, y, 6.0, 4)))
            });
            // dessus et dessous transparents : couronne ouverte
            fill(&mut img, 32, 0, 4, 3, |_, y| Some(op(mix(base, WHITE, 0.4 - y as f64 * 0.1))));
        }
        _ => {
            let dark = base;
            let r = regions(0, 0, 12, 1, 12);
            fill(&mut img, r.top[0], r.top[1], 12, 12, |x, y| Some(op(grain(dark, x, y, 4.0, 2))));
            fill(&mut img, r.bottom[0], r.bottom[1], 12, 12, |x, y| Some(op(grain(mix(dark, BLACK, 0.25), x, y, 4.0, 2))));
            sides(&mut img, 0, 0, 12, 1, 12, |_, _, _| Some(op(mix(dark, BLACK, 0.2))));
            let rc = regions(0, 13, 8, 7, 8);
            fill(&mut img, rc.top[0], rc.top[1], 8, 8, |x, y| Some(op(grain(mix(dark, WHITE, 0.06), x, y, 4.0, 3))));
            sides(&mut img, 0, 13, 8, 7, 8, |x, y, _| Some(op(grain(dark, x, y, 4.0, 5))));
            let band = mix(hex("#c9a227"), base, 0.15);
            let rbd = regions(32, 13, 8, 1, 8);
            fill(&mut img, rbd.top[0], rbd.top[1], 8, 8, |_, _| Some(op(band)));
            sides(&mut img, 32, 13, 8, 1, 8, |_, _, _| Some(op(band)));
        }
    }
    img
}

pub fn companion_texture(c: &Value) -> Image {
    let mut img = Image::new(32, 16);
    let base = hex(spec_str(c, "color"));
    if spec_str(c, "style") == "cristal" {
        // cœur à facettes (diagonale claire), pointes plus claires
        let rc = regions(0, 0, 4, 4, 4);
        fill(&mut img, rc.top[0], rc.top[1], 4, 4, |_, _| Some(op(mix(base, WHITE, 0.3))));
        fill(&mut img, rc.bottom[0], rc.bottom[1], 4, 4, |_, _| Some(op(mix(base, BLACK, 0.2))));
        sides(&mut img, 0, 0, 4, 4, 4, |x, y, _| {
            Some(op(if x == 1 && y == 1 {
                mix(base, WHITE, 0.75)
            } else if x + y < 4 {
                mix(base, WHITE, 0.28)
            } else {
                mix(base, BLACK, 0.12)
            }))
        });
        fill(&mut img, 16, 0, 8, 8, |x, y| Some(op(grain(mix(base, WHITE, 0.4 - if y >= 4 { 0.15 } else { 0.0 }), x, y, 6.0, 3))));
        fill(&mut img, 24, 0, 4, 4, |_, _| Some(op(mix(base, WHITE, 0.65))));
        return img;
    }
    let r = regions(0, 0, 6, 6, 6);
    fill(&mut img, r.top[0], r.top[1], 6, 6, |x, y| Some(op(grain(mix(base, WHITE, 0.3), x, y, 6.0, 1))));
    fill(&mut img, r.bottom[0], r.bottom[1], 6, 6, |x, y| Some(op(grain(mix(base, BLACK, 0.3), x, y, 6.0, 2))));
    sides(&mut img, 0, 0, 6, 6, 6, |x, y, face| {
        if face == "front" {
            if (x == 1 || x == 4) && (y == 2 || y == 3) {
                return Some(op(if y == 2 { WHITE } else { [24, 24, 32] }));
            }
            if y == 4 && (x == 2 || x == 3) {
                return Some(op(mix(base, BLACK, 0.55)));
            }
        }
        Some(op(grain(mix(base, BLACK, y as f64 / 18.0), x, y, 6.0, face.len() as i32)))
    });
    img
}
