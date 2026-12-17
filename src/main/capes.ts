// Motifs des capes Lithavo (face visible de 10 × 16 pixels), dessinés à partir de deux couleurs.
import { BLACK, WHITE, complement, grain, hex, mix, noise, type RGB } from './paint';

type Painter = (x: number, y: number, a: RGB, b: RGB) => RGB;

/** Dessin en pixels : « a », « b », puis w (blanc), k (noir), l (a éclaircie), d (a assombrie), f (fond). */
function art(rows: string[], bg: Painter, extra: Record<string, string> = {}): Painter {
  return (x, y, a, b) => {
    const ch = rows[y]?.[x] ?? '.';
    switch (ch) {
      case 'a':
        return a;
      case 'l':
        return mix(a, WHITE, 0.4);
      case 'd':
        return mix(a, BLACK, 0.3);
      case 'b':
        return b;
      case 'w':
        return [244, 242, 236];
      case 'k':
        return [24, 25, 34];
      case 'c':
        return complement(a);
      default:
        return extra[ch] ? hex(extra[ch]) : bg(x, y, a, b);
    }
  };
}

const plain: Painter = (x, y, _a, b) => grain(mix(b, BLACK, y / 60), x, y, 4, 3);
const night: Painter = (x, y, a, b) => {
  const sky = mix(mix(b, BLACK, 0.45), mix(b, a, 0.18), y / 15);
  return noise(x, y, 31) > 0.94 ? mix(sky, WHITE, 0.6) : sky;
};
/** bordure d'un pixel autour d'un fond */
const framed =
  (inner: Painter, tone: (a: RGB, b: RGB) => RGB = (a) => a): Painter =>
  (x, y, a, b) =>
    x === 0 || x === 9 || y === 15 ? tone(a, b) : inner(x, y, a, b);

const EMBLEM = (rows: string[], top = 4) => [...Array.from({ length: top }, () => '..........'), ...rows];

export const CAPES: Record<string, Painter> = {
  // -------------------------------------------------------------- simples
  rayures: (x, y, a, b) => grain(Math.floor(x / 2) % 2 ? a : b, x, y, 4, 1),
  diagonales: (x, y, a, b) => grain((x + y) % 6 < 3 ? a : b, x, y, 4, 1),
  losanges: art(
    ['....aa....', '...alla...', '..alddla..', '.alddddla.', '..alddla..', '...alla...', '....aa....', 'a...bb...a', '....aa....', '...alla...', '..alddla..', '.alddddla.', '..alddla..', '...alla...', '....aa....', 'a...bb...a'],
    plain,
  ),
  degrade: (x, y, a, b) => {
    // tramage : le passage d'une couleur à l'autre reste en pixels francs
    const t = y / 15 + ((x + y) % 2 ? 0.06 : -0.06);
    return grain(mix(a, b, Math.round(t * 6) / 6), x, y, 3, 4);
  },
  briques: (x, y, a, b) => ((y % 3 === 2 || (x + (Math.floor(y / 3) % 2) * 2) % 5 === 0) ? mix(b, BLACK, 0.15) : grain(a, x, y, 12, 6)),
  coeur: art(EMBLEM(['..ll..aa..', '.llaaaaaa.', '.laaaaaad.', '.aaaaaaad.', '..aaaaad..', '...aaad...', '....dd....']), plain),
  etoile: art(EMBLEM(['....ll....', '....la....', '.llllaaaa.', '..laaaad..', '...aaad...', '..laaaad..', '..ld..dd..', '..d....d..']), plain),
  smiley: art(EMBLEM(['..aaaaaa..', '.laaaaaaa.', '.akaaaaka.', '.akaaaaka.', '.aaaaaaaa.', '.akaaaaka.', '.aakkkkad.', '..aaaadd..'], 3), plain),
  epingle: framed(
    art(['..........', '..........', '..........', '...aaaa...', '..a....a..', '..a.aa.a..', '..a.aa.a..', '..a....a..', '...aaaa...'], plain),
  ),

  // -------------------------------------------------------------- scènes et emblèmes
  vagues: art(
    ['..........', '..........', '..........', '...www....', '..wlllw...', '.wlaa.w...', '.wla......', 'wllaa...ww', 'llaaaaallw', 'aaaaaaaaaa', 'aadaaaadaa', 'lddllaaddl', 'ddddddlldd', 'dkdddddddd', 'ddddkdddkd', 'dddddddddd'],
    (x, y, a, b) => grain(mix(b, a, y / 26), x, y, 4, 8),
    { k: '#12325f' },
  ),
  montagnes: (x, y, a, b) => {
    if (Math.hypot(x - 7, y - 2.5) < 1.8) return mix(a, WHITE, 0.75);
    const far = 7 + Math.abs(((x + 2) % 6) - 3) * 1.1;
    const near = 10 + Math.abs(((x + 5) % 8) - 4) * 1.2;
    if (y >= near) return grain(mix(b, BLACK, 0.45), x, y, 4, 9);
    if (y >= far) return y - far < 1.2 ? [238, 242, 248] : grain(mix(a, b, 0.55), x, y, 4, 9);
    return mix(mix(b, a, 0.25), mix(a, WHITE, 0.25), y / 10);
  },
  foret: (x, y, a, b) => {
    const tree = (cx: number, top: number, h: number, k: number): RGB | null => {
      const t = y - top;
      if (t < 0) return null;
      if (t >= h) return Math.abs(x + 0.5 - cx) < 0.9 && t < h + 2 ? [93, 61, 36] : null;
      return Math.abs(x + 0.5 - cx) < 0.6 + (t % 4) * 0.55 + t * 0.14 ? mix(a, BLACK, k + (t % 4 === 3 ? 0.15 : 0)) : null;
    };
    return tree(3, 6, 8, 0.05) || tree(7.4, 4, 10, 0.25) || tree(0.4, 9, 6, 0.35) || (y > 14 ? mix(a, BLACK, 0.45) : mix(mix(b, WHITE, 0.1), mix(b, WHITE, 0.45), y / 15));
  },
  crane: art(EMBLEM(['..llllll..', '.llllllla.', '.lkkllkka.', '.lkkllkka.', '.lllkklla.', '..llllla..', '..lklkla..', '..d.d.d...'], 3), plain),
  cerisier: (x, y, a, b) => {
    const branch = Math.abs(y - (12 - x * 0.9)) < 0.7 || (x > 3 && x < 8 && Math.abs(y - (4 + (x - 3) * 0.4)) < 0.6);
    const bloom = [[2, 8], [5, 5], [8, 3], [7, 8], [3, 12], [1, 4], [8, 12]].some(([cx, cy]) => Math.abs(x - cx) + Math.abs(y - cy) < 2);
    const heart = [[2, 8], [5, 5], [8, 3], [7, 8], [3, 12], [1, 4], [8, 12]].some(([cx, cy]) => x === cx && y === cy);
    return heart ? [255, 232, 150] : bloom ? grain(a, x, y, 12, 10) : branch ? [96, 64, 48] : grain(mix(b, WHITE, 0.05 + y / 60), x, y, 3, 10);
  },
  eclair: art(EMBLEM(['.....lla..', '....lla...', '...lla....', '..llaaaa..', '....laa...', '...laa....', '..laa.....', '..la......', '..a.......'], 3), night),
  flocons: art(
    ['..........', '..l.......', 'l.l.l..w..', '.lwl......', 'llwll..l..', '.lwl......', 'l.l.l.....', '..l...l...', '....l.l.l.', '.w...lwl..', '....llwll.', '.....lwl..', '..l.l.l.l.', '......l...', '.w......w.', '..........'],
    (x, y, a, b) => grain(mix(mix(b, BLACK, 0.25), a, y / 40), x, y, 3, 11),
  ),
  lunes: art(
    ['..........', '....aa....', '.....aa...', '.....aa...', '....aa....', '..........', '...llll...', '..laallll.', '..lalllal.', '..lllaall.', '...llll...', '..........', '....aa....', '...aa.....', '...aa.....', '....aa....'],
    night,
  ),
  tresor: (x, y, a, b) => {
    const paper = grain(mix(b, [214, 180, 120], 0.15), x, y, 9, 12);
    const path = (x === 2 && y > 9) || (y === 9 && x > 1 && x < 6 && x % 2 === 0) || (x === 6 && y > 4 && y < 9 && y % 2 === 0);
    const cross = Math.abs(x - 7) === Math.abs(y - 3) && Math.abs(x - 7) < 2;
    return cross ? a : path && y % 2 === 0 ? mix(a, BLACK, 0.35) : x === 0 || x === 9 || y === 0 || y === 15 ? mix(paper, BLACK, 0.22) : paper;
  },
  ecossais: (x, y, a, b) => {
    const v = x % 5 === 1 || x % 5 === 2;
    const h = y % 6 === 2 || y % 6 === 3;
    const base = v && h ? a : v || h ? mix(a, b, 0.5) : b;
    return x % 5 === 4 || y % 6 === 5 ? mix(base, WHITE, 0.3) : grain(base, x, y, 4, 13);
  },

  // -------------------------------------------------------------- élaborées
  circuit: art(
    ['.a....a..a', '.a..l.a..a', '.a..a.a..l', '.al.a.aal.', '..a.a.....', '..a.aaal..', 'l.a.......', 'a.akkkka.l', 'aaakwwkaaa', '..akwwka..', 'laakkkkaal', '...a..a...', '.l.a..aa..', '.aaa...a.l', '.......a.a', 'aaal...aaa'],
    (x, y, _a, b) => grain(mix(b, BLACK, 0.25), x, y, 4, 14),
    { k: '#0b1a17', w: '#d8fff0' },
  ),
  vitrail: (x, y, a, b) => {
    const cells: Array<[number, number]> = [[1, 1], [6, 2], [9, 5], [3, 6], [7, 8], [1, 10], [5, 11], [9, 12], [3, 15]];
    const d = cells.map(([cx, cy], i) => [Math.hypot(x - cx, (y - cy) * 0.9), i]).sort((p, q) => p[0] - q[0]);
    if (d[1][0] - d[0][0] < 0.55) return [30, 30, 40];
    const tones = [a, b, mix(a, WHITE, 0.4), complement(a), mix(b, WHITE, 0.35), mix(a, b, 0.5)];
    return grain(tones[d[0][1] % tones.length], x, y, 8, 15);
  },
  galaxie: (x, y, a, b) => {
    const dx = x - 4.5;
    const dy = (y - 7.5) * 0.85;
    const r = Math.hypot(dx, dy);
    const arm = Math.cos(Math.atan2(dy, dx) * 2 - r * 1.1);
    const sky = mix(b, BLACK, 0.55);
    if (r < 1.2) return [255, 246, 220];
    const k = Math.max(0, arm) * Math.max(0, 1 - r / 8.5);
    return noise(x, y, 51) > 0.93 ? mix(sky, WHITE, 0.7) : mix(sky, mix(a, complement(a), r / 14), Math.min(1, k * 1.35));
  },
  ecailles: (x, y, a, b) => {
    const row = Math.floor(y / 2);
    const cx = (x + (row % 2) * 1.5) % 3;
    const t = row / 8;
    const c = mix(a, b, t);
    return cx < 0.9 ? mix(c, BLACK, 0.35) : y % 2 === 0 ? mix(c, WHITE, 0.22) : grain(c, x, y, 5, 16);
  },
  lave: (x, y, a, b) => {
    const crack = Math.abs(Math.sin(x * 0.9 + Math.sin(y * 0.7) * 1.7)) * Math.abs(Math.cos(y * 0.55 + x * 0.35));
    const rock = grain(mix(b, BLACK, 0.2), x, y, 10, 17);
    return crack < 0.09 ? mix(a, WHITE, 0.55) : crack < 0.22 ? a : crack < 0.32 ? mix(rock, a, 0.4) : rock;
  },
  couchant: (x, y, a, b) => {
    const d = Math.hypot(x - 4.5, y - 7.5);
    if (d < 3.6 && y < 9) return y % 2 && y > 5 ? mix(a, b, 0.45) : mix([255, 226, 140], a, y / 12);
    if (y >= 9) return (x + y * 2) % 5 === 0 && Math.abs(x - 4.5) < 4 ? mix(a, WHITE, 0.4) : mix(mix(b, BLACK, 0.15), b, (y - 9) / 7);
    return mix(b, a, Math.pow(y / 9, 1.4));
  },
  royale: art(
    ['wwkwwwwkww', 'kwwwkwwwwk', 'wwwwwwwwww', 'b........b', 'b...bb...b', 'b.b.bb.b.b', 'b.bbbbbb.b', 'b.bkbbkb.b', 'b.bbbbbb.b', 'b........b', 'b.b....b.b', 'b...bb...b', 'b...bb...b', 'b.b....b.b', 'b........b', 'bbbbbbbbbb'],
    (x, y, a) => grain(mix(a, BLACK, y / 70), x, y, 5, 18),
    { k: '#7c1f2e' },
  ),
  neon: art(
    ['..w.......', '........w.', '...yyyy...', '..yyyyyy..', '.yyyyyyyy.', '..........', '.oooooooo.', '..........', 'aaaaaaaaaa', 'k.a.kk.a.k', 'aaaaaaaaaa', 'ka..kk..ak', 'a...kk...a', 'aaaaaaaaaa', '...a..a...', '..a....a..'],
    (_x, y, a, b) => mix(mix(b, BLACK, 0.55), a, y > 8 ? 0.12 : y / 60),
    { y: '#ffd36b', o: '#ff8f5c', k: '#8a2bd0' },
  ),
  ancre: art(EMBLEM(['....ll....', '...l..a...', '....la....', '..aaaaaa..', '....la....', '....la....', '.a..la..a.', '.aa.la.aa.', '..aaaaaa..', '....dd....'], 2), framed(plain, (a) => mix(a, BLACK, 0.2))),
  champs: art(
    ['..........', '.yy...ww..', '.yy..wwww.', '..........', '..........', '......lll.', '...lllllll', 'lllllaaall', 'aaaallaaaa', 'aallaaallh', 'llaaallaah', 'aaadaaaahh', 'addaaadahh', 'daaaddaahd', 'aaddaaadha', 'ddaaaddaha'],
    (_x, y, _a, b) => mix(mix(b, WHITE, 0.1), WHITE, y / 14),
    { y: '#ffe38a', h: '#e0b458' },
  ),

  // -------------------------------------------------------------- légendaires
  phenix: art(
    ['..........', '....ll....', 'a...ly...a', 'aa..ll..aa', 'ala.ll.ala', 'alaallaala', '.alalyala.', '.aallllaa.', '..aalyaa..', '...alla...', '...ayya...', '..ay.ya...', '..y..y.y..', '.y...y..y.', '.....y....', '..........'],
    (x, y, a, b) => grain(mix(mix(b, BLACK, 0.35), a, Math.max(0, (y - 9) / 22)), x, y, 5, 20),
    { y: '#ffe27a' },
  ),
  labradorite: (x, y, a, b) => {
    // facettes de pierre sombre, reflets irisés sur une diagonale
    const k = (x * 2 + y) % 7;
    const f = Math.floor((x * 2 + y) / 7) + Math.floor((y * 2 - x + 20) / 6);
    const n = noise(f, f * 3, 71);
    const glow = Math.max(0, 1 - Math.abs(x + (15 - y) * 0.55 - 6.5) / 4.2);
    const hue = [a, mix(a, [63, 134, 232], 0.6), mix(a, [126, 91, 246], 0.75), [255, 197, 107] as RGB][Math.floor(n * 4) % 4];
    const stone = mix(b, BLACK, 0.2 + n * 0.35);
    const c = mix(stone, hue, glow * (0.45 + n * 0.5));
    return k === 0 ? mix(c, WHITE, 0.12 + glow * 0.3) : c;
  },
  doree: (x, y, a, b) => {
    const cx = Math.abs(x - 4.5);
    const swirl = Math.sin(cx * 1.7 + y * 0.9) * Math.cos(y * 0.75 - cx);
    const gold = mix(a, WHITE, 0.15 + 0.35 * Math.max(0, Math.sin((x + y) * 0.6)));
    return x === 0 || x === 9 || y === 0 || y === 15 ? gold : swirl > 0.28 ? gold : grain(mix(b, BLACK, 0.1), x, y, 5, 22);
  },
  portail: (x, y, a, b) => {
    const dx = (x - 4.5) / 4.2;
    const dy = (y - 7.8) / 7;
    const r = Math.hypot(dx, dy);
    if (r > 1.08) return grain(mix(b, BLACK, 0.3), x, y, 9, 23);
    if (r > 0.86) return mix(a, WHITE, 0.55);
    const s = Math.sin(Math.atan2(dy, dx) * 3 + r * 9);
    return mix(mix(a, BLACK, 0.55), a, 0.35 + 0.6 * Math.max(0, s));
  },
};
