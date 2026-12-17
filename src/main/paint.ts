// Peinture des modèles de cosmétiques (src/shared/models.ts) : matières et dessins en pixels, sans image externe.
import type { Face, ModelBox, ModelDef, Tone } from '../shared/models';
import { packModel } from '../shared/models';
import { createImage, type Image } from './menu/png';

export type RGB = [number, number, number];
export type RGBA = [number, number, number, number];

export const WHITE: RGB = [255, 255, 255];
export const BLACK: RGB = [0, 0, 0];
export const hex = (h: string): RGB => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
  const n = m ? parseInt(m[1], 16) : 0x2fd9c7;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * Math.max(0, Math.min(1, t)))) as RGB;
export const op = (c: RGB): RGBA => [c[0], c[1], c[2], 255];
export function complement(c: RGB): RGB {
  const max = Math.max(...c);
  const min = Math.min(...c);
  return c.map((v) => max + min - v) as RGB;
}

export function noise(x: number, y: number, seed = 0) {
  let h = (x * 374761393 + y * 668265263 + seed * 2246822519) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export const grain = (c: RGB, x: number, y: number, amt = 10, seed = 0): RGB => {
  const n = (noise(x, y, seed) - 0.5) * amt * 2;
  return [0, 1, 2].map((i) => Math.max(0, Math.min(255, Math.round(c[i] + n)))) as RGB;
};

export function set(img: Image, x: number, y: number, c: RGBA) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const k = (y * img.width + x) * 4;
  img.data[k] = c[0];
  img.data[k + 1] = c[1];
  img.data[k + 2] = c[2];
  img.data[k + 3] = c[3];
}
export function fill(img: Image, x0: number, y0: number, w: number, h: number, f: (x: number, y: number) => RGBA | null) {
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = f(x, y);
      if (c) set(img, x0 + x, y0 + y, c);
    }
}
/** zones de texture d'une boîte (disposition standard) */
export function regions(u: number, v: number, w: number, h: number, d: number) {
  return {
    top: [u + d, v, w, d],
    bottom: [u + d + w, v, w, d],
    right: [u, v + d, d, h],
    front: [u + d, v + d, w, h],
    left: [u + d + w, v + d, d, h],
    back: [u + 2 * d + w, v + d, w, h],
  } as const;
}

/** Teintes fixes, accordées entre elles. */
const TONES: Record<string, string> = {
  white: '#f5f3ee', black: '#1b1d26', dark: '#2b3040', steel: '#a9b5c6', iron: '#6d7889', gold: '#f2c14b', brass: '#b8862f', wood: '#8d5f37', bark: '#5d3d24',
  leather: '#85512d', straw: '#e2c069', leaf: '#4fa551', moss: '#356f3e', pink: '#ff9dbb', red: '#e2484d', orange: '#f28a35', yellow: '#ffd84f', blue: '#3f86e8',
  violet: '#8a5cf0', cream: '#f6e6c9', bone: '#e9e1cc', glow: '#fff3b8', water: '#57c7ee', clay: '#c06a45',
};

/** Couleur d'une teinte ; `a` est la couleur choisie par le joueur. */
export function toneColor(tone: Tone, a: RGB): RGB {
  const m = /^(#[0-9a-f]{6}|[a-z]+)([+-]\d+)?$/i.exec(tone);
  if (!m) return a;
  const base = m[1] === 'a' ? a : m[1] === 'c' ? complement(a) : hex(TONES[m[1]] || m[1]);
  const k = Number(m[2] || 0) / 100;
  return k > 0 ? mix(base, WHITE, k) : k < 0 ? mix(base, BLACK, -k) : base;
}

const FACE_LIGHT: Record<Face, number> = { top: 0.1, front: 0, back: -0.02, left: -0.07, right: -0.07, bottom: -0.24 };
const shade = (c: RGB, k: number) => (k >= 0 ? mix(c, WHITE, k) : mix(c, BLACK, -k));

function matter(b: ModelBox, a: RGB, face: Face, x: number, y: number, w: number, h: number, seed: number): RGB | null {
  const c = toneColor(b.tone, a);
  const c2 = b.tone2 ? toneColor(b.tone2, a) : mix(c, BLACK, 0.25);
  const flatFace = face === 'top' || face === 'bottom';
  const v = h > 1 ? y / (h - 1) : 0;
  switch (b.pattern) {
    case 'flat':
      return c;
    case 'knit':
      return grain(x % 2 ? mix(c, BLACK, 0.16) : c, x, y, 6, seed);
    case 'wood':
      return grain(noise(flatFace ? x : x, flatFace ? 0 : Math.floor(y / 3), seed) > 0.62 ? mix(c, BLACK, 0.14) : c, x, y, 7, seed);
    case 'metal': {
      const s = x + y;
      const hi = s % 7 === 2 ? 0.28 : s % 7 === 3 ? 0.14 : 0;
      const rim = !flatFace && (y === 0 || x === 0) ? 0.16 : !flatFace && y === h - 1 ? -0.16 : 0;
      return grain(shade(c, Math.max(hi, rim) || rim), x, y, 3, seed);
    }
    case 'fur':
      return grain(noise(x, y, seed + 5) > 0.68 ? mix(c, BLACK, 0.12) : noise(x, y, seed + 9) > 0.8 ? mix(c, WHITE, 0.18) : c, x, y, 7, seed);
    case 'gem':
      return x === 1 && y === 1 && w > 2 && h > 2 ? mix(c, WHITE, 0.75) : x + y < (w + h) / 2 - 0.5 ? mix(c, WHITE, 0.3) : mix(c, BLACK, 0.12);
    case 'stripes':
      return grain(y % 2 ? c2 : c, x, y, 4, seed);
    case 'vstripes':
      return grain(x % 2 ? c2 : c, x, y, 4, seed);
    case 'diag':
      return grain((x + y) % 4 < 2 ? c : c2, x, y, 4, seed);
    case 'check':
      return grain((Math.floor(x / 2) + Math.floor(y / 2)) % 2 ? c2 : c, x, y, 4, seed);
    case 'scales': {
      const k = (x + (y % 2 ? 1 : 0)) % 2;
      return grain(k ? mix(c, BLACK, 0.2) : mix(c, WHITE, 0.08), x, y, 5, seed);
    }
    case 'straw':
      return grain((x + y) % 3 === 0 ? mix(c, BLACK, 0.16) : (x - y + 30) % 4 === 0 ? mix(c, WHITE, 0.18) : c, x, y, 6, seed);
    case 'fire': {
      const t = Math.max(0, Math.min(1, 1 - v + (noise(x, y, seed) - 0.5) * 0.5));
      return t > 0.66 ? c2 : t > 0.33 ? mix(c, c2, 0.45) : mix(c, WHITE, noise(x, y, seed + 3) > 0.6 ? 0.35 : 0.12);
    }
    case 'dots':
      return (x % 4 === 1 || x % 4 === 2) && (y % 4 === 1 || y % 4 === 2) && (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? c2 : grain(c, x, y, 5, seed);
    case 'glass': {
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) return flatFace && face === 'bottom' ? null : c;
      return !flatFace && (x + y === 4 || x + y === 5) && x < 4 ? mix(c, WHITE, 0.6) : null;
    }
    case 'fade':
      return grain(mix(c, c2, v), x, y, 4, seed);
    case 'ribs':
      return grain(x % 3 === 0 ? mix(c, BLACK, 0.2) : x % 3 === 1 ? mix(c, WHITE, 0.08) : c, x, y, 5, seed);
    case 'leaf':
      return grain(x === Math.floor(w / 2) ? mix(c, WHITE, 0.25) : noise(x, y, seed) > 0.7 ? mix(c, BLACK, 0.16) : c, x, y, 5, seed);
    default:
      return grain(c, x, y, 4, seed);
  }
}

/** Texture complète d'un modèle pour une couleur donnée. */
export function paintModel(m: ModelDef, color: string): Image {
  const pack = packModel(m);
  const img = createImage(pack.size[0], pack.size[1]);
  const a = hex(color);
  pack.regions.forEach(({ box, u, v }, n) => {
    const r = regions(u, v, box.size[0], box.size[1], box.size[2]);
    for (const face of ['top', 'bottom', 'right', 'front', 'left', 'back'] as const) {
      if (box.open?.includes(face)) continue;
      const [x0, y0, w, h] = r[face];
      const side = face !== 'top' && face !== 'bottom';
      const art = box.art?.[face] || (side ? box.art?.sides : undefined) || box.art?.all;
      fill(img, x0, y0, w, h, (x, y) => {
        const ch = art?.[y]?.[x];
        if (ch === ' ') return null;
        const c = ch && ch !== '.' ? toneColor(box.pal?.[ch] || 'a', a) : matter(box, a, face, x, y, w, h, n);
        return c && op(shade(c, box.pattern === 'flat' ? 0 : FACE_LIGHT[face]));
      });
    }
  });
  return img;
}
