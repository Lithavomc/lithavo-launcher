// Générateur procédural du panorama de l'écran titre (6 faces d'un cube, comme le panorama vanilla).
// Tout est calculé à partir de la direction 3D de chaque pixel : les arêtes des faces se raccordent
// donc sans couture. Aucun asset tiers : le rendu est entièrement original.
import { createImage, encodePNG, type Image } from './png';

export type PanoramaTheme = 'aurora' | 'night' | 'dusk';

export interface PanoramaOptions {
  theme: PanoramaTheme;
  /** Couleur d'accent du launcher (#rrggbb) */
  accent: string;
  /** Taille d'une face en pixels */
  size: number;
  seed?: number;
}

// Coins des faces, dans l'ordre des UV (0,0) (0,1) (1,1) (1,0) — identique au rendu vanilla (CubeMap).
// Le haut visuel correspond à -y (le jeu retourne le cube de 180° autour de X).
const FACES: number[][][] = [
  [[-1, -1, 1], [-1, 1, 1], [1, 1, 1], [1, -1, 1]],
  [[1, -1, 1], [1, 1, 1], [1, 1, -1], [1, -1, -1]],
  [[1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, -1]],
  [[-1, -1, -1], [-1, 1, -1], [-1, 1, 1], [-1, -1, 1]],
  [[-1, -1, -1], [-1, -1, 1], [1, -1, 1], [1, -1, -1]],
  [[-1, 1, 1], [-1, 1, -1], [1, 1, -1], [1, 1, 1]],
];

// ------------------------------------------------------------------ utilitaires

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x2fd9c7;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rgbToHsl([r, g, b]: RGB): RGB {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hsl(h: number, s: number, l: number): RGB {
  h = (((h % 360) + 360) % 360) / 360;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
function smooth(e0: number, e1: number, x: number) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hachage entier 3D → [0, 1). */
function hash3(x: number, y: number, z: number, s: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Bruit de valeur 3D lissé. */
function vnoise(x: number, y: number, z: number, s: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  const c000 = hash3(xi, yi, zi, s);
  const c100 = hash3(xi + 1, yi, zi, s);
  const c010 = hash3(xi, yi + 1, zi, s);
  const c110 = hash3(xi + 1, yi + 1, zi, s);
  const c001 = hash3(xi, yi, zi + 1, s);
  const c101 = hash3(xi + 1, yi, zi + 1, s);
  const c011 = hash3(xi, yi + 1, zi + 1, s);
  const c111 = hash3(xi + 1, yi + 1, zi + 1, s);
  const x00 = mix(c000, c100, u);
  const x10 = mix(c010, c110, u);
  const x01 = mix(c001, c101, u);
  const x11 = mix(c011, c111, u);
  return mix(mix(x00, x10, v), mix(x01, x11, v), w);
}

function fbm(x: number, y: number, z: number, s: number, oct = 4) {
  let a = 0.5;
  let f = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += a * vnoise(x * f, y * f, z * f, s + i * 17);
    norm += a;
    a *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

const LUT = 16384;

/** Tabule une fonction périodique de l'azimut (interpolation linéaire) : bien plus rapide que les sinus. */
function tabulate(fn: (theta: number) => number) {
  const t = new Float32Array(LUT + 1);
  for (let i = 0; i <= LUT; i++) t[i] = fn((i / LUT) * 2 * Math.PI - Math.PI);
  return (theta: number) => {
    let x = ((theta + Math.PI) / (2 * Math.PI)) * LUT;
    x = ((x % LUT) + LUT) % LUT;
    const i = x | 0;
    return t[i] + (t[i + 1] - t[i]) * (x - i);
  };
}

/** Somme de sinus périodique sur l'azimut (aucune couture à ±180°), dans [-1, 1]. */
function periodic(rand: () => number, terms: Array<[number, number]>) {
  const list = terms.map(([k, amp]) => ({ k, amp, p: rand() * Math.PI * 2 }));
  const norm = list.reduce((s, t) => s + t.amp, 0);
  return tabulate((theta) => {
    let v = 0;
    for (const t of list) v += t.amp * Math.sin(t.k * theta + t.p);
    return v / norm;
  });
}

/** Profil de crête « arêtes vives » (1 - |sin|), périodique, dans [0, 1]. */
function ridged(rand: () => number, terms: Array<[number, number]>) {
  const list = terms.map(([k, amp]) => ({ k, amp, p: rand() * Math.PI * 2 }));
  const norm = list.reduce((s, t) => s + t.amp, 0);
  return tabulate((theta) => {
    let v = 0;
    for (const t of list) v += t.amp * (1 - Math.abs(Math.sin((t.k * theta) / 2 + t.p)));
    return v / norm;
  });
}

// ------------------------------------------------------------------ scène

interface Scene {
  /** Écrit la couleur (linéaire approximative, 0..1) d'une direction dans out */
  shade(dx: number, dy: number, dz: number, out: RGB): void;
}

const DEG = Math.PI / 180;

function buildScene(o: PanoramaOptions): Scene {
  const rand = rng(o.seed ?? 0x5713a);
  const accent = hexToRgb(o.accent);
  const [ah, as] = rgbToHsl(accent);
  const sat = Math.max(0.45, Math.min(0.9, as));
  const theme = o.theme;

  // Palette
  let skyTop: RGB, skyHorizon: RGB, haze: RGB, ridgeDark: RGB;
  if (theme === 'dusk') {
    skyTop = hsl(ah + 15, 0.5, 0.09);
    skyHorizon = hsl(18, 0.85, 0.55);
    haze = hsl(335, 0.32, 0.34);
    ridgeDark = hsl(ah + 10, 0.35, 0.06);
  } else if (theme === 'night') {
    skyTop = hsl(222, 0.6, 0.035);
    skyHorizon = hsl(ah - 15, 0.45, 0.17);
    haze = hsl(ah - 10, 0.3, 0.2);
    ridgeDark = hsl(225, 0.35, 0.045);
  } else {
    skyTop = hsl(ah + 15, 0.55, 0.03);
    skyHorizon = hsl(ah - 25, 0.45, 0.13);
    haze = hsl(ah - 30, 0.35, 0.19);
    ridgeDark = hsl(ah - 20, 0.35, 0.04);
  }
  const auroraLow = hsl(162, 0.85, 0.55);
  const auroraHigh = hsl(ah, sat, 0.62);

  // Chaînes de montagnes (« strates ») : du plus lointain au plus proche
  const shore = -1.6 * DEG;
  const layers = [
    { prof: ridged(rand, [[3, 1], [5, 0.7], [11, 0.4], [23, 0.2], [47, 0.1]]), base: 1.5 * DEG, amp: 13 * DEG, tone: 0.3 },
    { prof: ridged(rand, [[2, 1], [7, 0.6], [13, 0.35], [29, 0.17], [59, 0.08]]), base: 0.2 * DEG, amp: 8.5 * DEG, tone: 0.58 },
    { prof: ridged(rand, [[4, 1], [9, 0.55], [19, 0.3], [41, 0.15], [83, 0.07]]), base: -1.2 * DEG, amp: 5 * DEG, tone: 0.86 },
  ];
  const layerColors = layers.map((l) => {
    const c: RGB = [mix(haze[0], ridgeDark[0], l.tone), mix(haze[1], ridgeDark[1], l.tone), mix(haze[2], ridgeDark[2], l.tone)];
    return c;
  });
  const lithavoNoise = periodic(rand, [[6, 1], [13, 0.5], [27, 0.25]]);
  const rimC = theme === 'dusk' ? hsl(25, 0.9, 0.55) : theme === 'night' ? hsl(215, 0.4, 0.55) : auroraLow;
  const water = theme === 'dusk' ? hsl(ah + 10, 0.5, 0.06) : hsl(ah - 25, 0.45, 0.035);
  const warm = hsl(28, 0.95, 0.6);
  const skyMid = hsl(338, 0.5, 0.33);
  const nebula = hsl(ah + 20, 0.35, 0.7);

  // Aurores : deux rubans
  const ribbons = [0, 1].map((i) => ({
    path: periodic(rand, [[2, 1], [3, 0.6], [7, 0.25]]),
    presence: periodic(rand, [[1, 1], [2, 0.5]]),
    rays: periodic(rand, [[37, 1], [61, 0.7], [97, 0.5], [151, 0.3]]),
    base: (i === 0 ? 13 : 21) * DEG,
    swing: (i === 0 ? 5 : 4) * DEG,
    height: (i === 0 ? 13 : 9) * DEG,
    gain: i === 0 ? 1 : 0.6,
  }));

  // Voie lactée (thème nuit) : grand cercle incliné
  const mw = (() => {
    const t = rand() * Math.PI * 2;
    const nx = Math.cos(t) * 0.55;
    const nz = Math.sin(t) * 0.55;
    const ny = -0.83;
    const l = Math.hypot(nx, ny, nz);
    return [nx / l, ny / l, nz / l];
  })();

  // Lune / soleil
  const sunAz = rand() * Math.PI * 2;
  const sunEl = theme === 'dusk' ? 1.2 * DEG : 24 * DEG;
  const sunDir = [Math.sin(sunAz) * Math.cos(sunEl), -Math.sin(sunEl), Math.cos(sunAz) * Math.cos(sunEl)];

  const tmp: RGB = [0, 0, 0];

  /** Ciel seul (sans relief) */
  function sky(dx: number, dy: number, dz: number, theta: number, el: number, out: RGB) {
    const up = Math.max(0, el);
    const t = Math.pow(clamp01(up / (70 * DEG)), 0.55);
    if (theme === 'dusk') {
      // Dégradé à trois teintes : orangé à l'horizon, rose au milieu, indigo en haut
      const k = Math.pow(clamp01(up / (45 * DEG)), 0.6);
      if (k < 0.4) {
        const q = k / 0.4;
        out[0] = mix(skyHorizon[0], skyMid[0], q);
        out[1] = mix(skyHorizon[1], skyMid[1], q);
        out[2] = mix(skyHorizon[2], skyMid[2], q);
      } else {
        const q = (k - 0.4) / 0.6;
        out[0] = mix(skyMid[0], skyTop[0], q);
        out[1] = mix(skyMid[1], skyTop[1], q);
        out[2] = mix(skyMid[2], skyTop[2], q);
      }
    } else {
      out[0] = mix(skyHorizon[0], skyTop[0], t);
      out[1] = mix(skyHorizon[1], skyTop[1], t);
      out[2] = mix(skyHorizon[2], skyTop[2], t);
    }

    if (theme === 'dusk') {
      // Halo du soleil couchant et bandes de nuages éclairées par en dessous
      const cosSun = dx * sunDir[0] + dy * sunDir[1] + dz * sunDir[2];
      const near = (1 - t) * (1 - t);
      const glow = Math.pow(clamp01((cosSun + 1) / 2), 18) * 0.9 * (1 - t * 0.5) + Math.pow(clamp01((cosSun + 1) / 2), 4) * 0.22 * near;
      out[0] += warm[0] * glow;
      out[1] += warm[1] * glow;
      out[2] += warm[2] * glow;
      const disc = smooth(0.99955, 0.99975, cosSun);
      out[0] = mix(out[0], 1.0, disc);
      out[1] = mix(out[1], 0.86, disc);
      out[2] = mix(out[2], 0.62, disc);
      if (el > 2 * DEG && el < 30 * DEG) {
        const band = smooth(2 * DEG, 7 * DEG, el) * (1 - smooth(16 * DEG, 30 * DEG, el));
        const n = fbm(dx * 2.2, dy * 22, dz * 2.2, 91, 4);
        const cloud = smooth(0.52, 0.72, n) * band;
        if (cloud > 0) {
          const lit = 0.35 + 0.65 * Math.pow(clamp01((cosSun + 1) / 2), 3);
          const cc = hsl(mix(320, 385, lit), 0.65, mix(0.22, 0.6, lit));
          out[0] = mix(out[0], cc[0], cloud * 0.85);
          out[1] = mix(out[1], cc[1], cloud * 0.85);
          out[2] = mix(out[2], cc[2], cloud * 0.85);
        }
      }
    }

    // Étoiles (moins nombreuses près de l'horizon et au crépuscule)
    const starAmt = theme === 'dusk' ? smooth(18 * DEG, 50 * DEG, el) * 0.6 : smooth(1 * DEG, 14 * DEG, el);
    if (starAmt > 0) {
      const K = 170;
      const x = dx * K;
      const y = dy * K;
      const z = dz * K;
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      const cz = Math.floor(z);
      let density = theme === 'night' ? 0.16 : 0.09;
      let mwBoost = 0;
      if (theme === 'night') {
        const d = dx * mw[0] + dy * mw[1] + dz * mw[2];
        mwBoost = Math.exp(-(d * d) / 0.012);
        density += mwBoost * 0.3;
      }
      const r = hash3(cx, cy, cz, 7);
      if (r < density) {
        const sx = cx + 0.25 + 0.5 * hash3(cx, cy, cz, 11);
        const sy = cy + 0.25 + 0.5 * hash3(cx, cy, cz, 13);
        const sz = cz + 0.25 + 0.5 * hash3(cx, cy, cz, 17);
        // Distance au point projeté (approximation suffisante à cette échelle)
        const ddx = x - sx;
        const ddy = y - sy;
        const ddz = z - sz;
        const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
        const mag = Math.pow(hash3(cx, cy, cz, 19), 3);
        const b = Math.exp(-d2 / 0.03) * (0.25 + 1.2 * mag) * starAmt;
        const tint = hash3(cx, cy, cz, 23);
        out[0] += b * (tint < 0.3 ? 1 : 0.85);
        out[1] += b * 0.9;
        out[2] += b * (tint > 0.7 ? 1 : 0.85);
      }
      if (theme === 'night' && mwBoost > 0.02) {
        // Nébulosité de la voie lactée
        const n = fbm(dx * 9, dy * 9, dz * 9, 41, 5);
        const neb = mwBoost * smooth(0.35, 0.8, n) * 0.22 * starAmt;
        out[0] += nebula[0] * neb;
        out[1] += nebula[1] * neb;
        out[2] += nebula[2] * neb;
      }
    }

    if (theme === 'night') {
      // Lune et halo
      const c = dx * sunDir[0] + dy * sunDir[1] + dz * sunDir[2];
      const halo = Math.pow(clamp01((c + 1) / 2), 60) * 0.35;
      out[0] += 0.7 * halo;
      out[1] += 0.78 * halo;
      out[2] += 0.95 * halo;
      const disc = smooth(0.99962, 0.9998, c);
      if (disc > 0) {
        const crater = 0.88 + 0.12 * vnoise(dx * 900, dy * 900, dz * 900, 3);
        out[0] = mix(out[0], 0.93 * crater, disc);
        out[1] = mix(out[1], 0.94 * crater, disc);
        out[2] = mix(out[2], 0.9 * crater, disc);
      }
    }

    if (theme === 'aurora') {
      for (const rb of ribbons) {
        const e = rb.base + rb.swing * rb.path(theta);
        if (el < e - 2 * DEG || el > e + rb.height * 1.6) continue;
        const pres = smooth(-0.35, 0.45, rb.presence(theta));
        if (pres <= 0) continue;
        const h = el - e;
        // Bord inférieur net, extinction progressive vers le haut
        const lower = smooth(-1.4 * DEG, 0.3 * DEG, h);
        const upper = Math.exp(-Math.max(0, h) / (rb.height * 0.45));
        const rays = 0.55 + 0.45 * (0.5 + 0.5 * rb.rays(theta + h * 0.35));
        const k = lower * upper * rays * pres * rb.gain;
        const tt = clamp01(h / rb.height);
        const r = mix(auroraLow[0], auroraHigh[0], tt);
        const g = mix(auroraLow[1], auroraHigh[1], tt);
        const b = mix(auroraLow[2], auroraHigh[2], tt);
        out[0] += r * k * 0.85;
        out[1] += g * k * 0.85;
        out[2] += b * k * 0.85;
      }
      // Lueur diffuse au-dessus des montagnes
      const glow = Math.exp(-Math.max(0, el) / (9 * DEG)) * 0.08;
      out[0] += auroraLow[0] * glow * 0.6 + auroraHigh[0] * glow * 0.4;
      out[1] += auroraLow[1] * glow * 0.6 + auroraHigh[1] * glow * 0.4;
      out[2] += auroraLow[2] * glow * 0.6 + auroraHigh[2] * glow * 0.4;
    }
  }

  /** Ciel + relief, sans le lac */
  function land(dx: number, dy: number, dz: number, theta: number, el: number, out: RGB) {
    sky(dx, dy, dz, theta, el, out);
    const pix = 0.09 * DEG; // anticrénelage des crêtes (~1 pixel)
    for (let i = 0; i < layers.length; i++) {
      const L = layers[i];
      const ridge = L.base + L.amp * Math.pow(L.prof(theta), 1.5);
      if (el > ridge + pix) continue;
      const cover = 1 - smooth(ridge - pix, ridge + pix, el);
      const c = layerColors[i];
      // Strates : fines bandes horizontales dans la roche, déformées par l'azimut
      const bands = 1 + 0.11 * Math.sin((el - shore) * 170 + lithavoNoise(theta) * 3 + i * 1.7);
      // Liseré lumineux le long des crêtes (reflet du ciel)
      const rim = Math.exp(-(ridge - el) / (0.25 * DEG)) * (0.35 - i * 0.08);
      const r = c[0] * bands + rimC[0] * rim * 0.35;
      const g = c[1] * bands + rimC[1] * rim * 0.35;
      const b = c[2] * bands + rimC[2] * rim * 0.35;
      out[0] = mix(out[0], r, cover);
      out[1] = mix(out[1], g, cover);
      out[2] = mix(out[2], b, cover);
    }
  }

  return {
    shade(dx, dy, dz, out) {
      const len = Math.hypot(dx, dy, dz);
      dx /= len;
      dy /= len;
      dz /= len;
      const el = Math.asin(Math.max(-1, Math.min(1, -dy)));
      const theta = Math.atan2(dx, dz);
      if (el >= shore) {
        land(dx, dy, dz, theta, el, out);
        return;
      }
      // Lac : reflet miroir autour de la rive, légèrement ondulé et assombri avec la profondeur
      const depth = shore - el;
      const ripple = Math.sin(depth * 900 + Math.sin(theta * 23) * 2.5) * 0.0045 * smooth(0, 8 * DEG, depth);
      const rel = Math.min(80 * DEG, shore + depth * 1.0);
      const rth = theta + ripple;
      const ce = Math.cos(rel);
      land(Math.sin(rth) * ce, -Math.sin(rel), Math.cos(rth) * ce, rth, rel, tmp);
      const fade = 0.62 * Math.exp(-depth / (35 * DEG)) + 0.06;
      out[0] = water[0] + tmp[0] * fade;
      out[1] = water[1] + tmp[1] * fade;
      out[2] = water[2] + tmp[2] * fade;
      // Ligne de rive légèrement plus claire
      const shoreLine = Math.exp(-depth / (0.45 * DEG)) * 0.05;
      out[0] += shoreLine * 0.6;
      out[1] += shoreLine * 0.7;
      out[2] += shoreLine * 0.8;
    },
  };
}

/** Rendu d'une face en RGBA. */
export function renderFace(scene: Scene, face: number, size: number, img: Image = createImage(size, size)) {
  const [c00, c01, c11, c10] = FACES[face];
  const out: RGB = [0, 0, 0];
  const d = img.data;
  for (let j = 0; j < size; j++) {
    const v = (j + 0.5) / size;
    for (let i = 0; i < size; i++) {
      const u = (i + 0.5) / size;
      const w00 = (1 - u) * (1 - v);
      const w01 = (1 - u) * v;
      const w11 = u * v;
      const w10 = u * (1 - v);
      const x = w00 * c00[0] + w01 * c01[0] + w11 * c11[0] + w10 * c10[0];
      const y = w00 * c00[1] + w01 * c01[1] + w11 * c11[1] + w10 * c10[1];
      const z = w00 * c00[2] + w01 * c01[2] + w11 * c11[2] + w10 * c10[2];
      scene.shade(x, y, z, out);
      const o = (j * size + i) * 4;
      // Tramage léger pour éviter les bandes dans les dégradés sombres
      const dither = (hash3(i, j, face, 99) - 0.5) / 255;
      d[o] = Math.round(clamp01(Math.pow(clamp01(out[0]), 1 / 1.12) + dither) * 255);
      d[o + 1] = Math.round(clamp01(Math.pow(clamp01(out[1]), 1 / 1.12) + dither) * 255);
      d[o + 2] = Math.round(clamp01(Math.pow(clamp01(out[2]), 1 / 1.12) + dither) * 255);
      d[o + 3] = 255;
    }
  }
  return img;
}

/** Génère les 6 faces encodées en PNG (panorama_0.png … panorama_5.png). */
export function renderPanorama(o: PanoramaOptions): Buffer[] {
  const scene = buildScene(o);
  const out: Buffer[] = [];
  const img = createImage(o.size, o.size);
  for (let f = 0; f < 6; f++) out.push(encodePNG(renderFace(scene, f, o.size, img), 3));
  return out;
}

/** Bande horizontale à 360° (faces 0 → 3 côte à côte) pour l'aperçu dans les paramètres. */
export function renderPreviewStrip(o: PanoramaOptions): Buffer {
  const scene = buildScene(o);
  const s = o.size;
  const strip = createImage(s * 4, s);
  const face = createImage(s, s);
  for (let f = 0; f < 4; f++) {
    renderFace(scene, f, s, face);
    for (let y = 0; y < s; y++) face.data.copy(strip.data, (y * s * 4 + f * s) * 4, y * s * 4, (y + 1) * s * 4);
  }
  return encodePNG(strip);
}
