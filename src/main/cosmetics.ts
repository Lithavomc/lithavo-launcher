// Cosmétiques Lithavo : textures dessinées par le launcher (aucune image externe), et configuration du mod
// Lithavo Companion (versions : voir shared/companion.ts), qui les affiche dans le jeu.
//
// Autres joueurs Lithavo : le jeu reçoit leur tenue de l'API sous forme de noms et de couleurs, puis demande au
// launcher de la dessiner (fichier « <instance>.ask.json »). Le launcher répond par un fichier par tenue, dans
// companion/looks. Par le même fichier, le jeu annonce les émotes lancées, que le launcher transmet à l'API.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CosmeticsConfig, InstanceConfig, Settings } from '../shared/types';
import { COMPANION_VERSION, companionJar, companionLoader, isOldForge } from '../shared/companion';
import { TEXTURE_SIZE, WING, cosmeticGroups, hasCosmetics, modelOf, type TextureKey } from '../shared/cosmetics';
import { decodeLook } from '../shared/look';
import { EMOTES, glfwKey, type EmoteDef } from '../shared/emotes';
import { createImage, encodePNG, type Image } from './menu/png';
import { BLACK, WHITE, complement, fill, grain, hex, mix, noise, op, paintModel, regions, type RGB, type RGBA } from './paint';
import { CAPES } from './capes';
import { roleBadgeFont } from './role-badge-font';
import { roleLetter } from '../shared/role-badges';
import { roleOf } from './role-state';
import { EXCLUSIVE_CAPES, EXCLUSIVE_WINGS } from './exclusifs-peinture';
import { P, exists, mavenPath, readJson, sha1 } from './util';
import { downloadAll } from './core/downloader';
import type { ResolvedLib } from './core/install';
import { APP_VERSION } from './net';
import { installLoader, profileReady } from './loaders';
import { fileUrl } from './instances';
import { wornCosmetics, wornEmotes } from './look';

import { itemNames } from '../shared/names';
import { badgeApi, badgeEmote } from './badge';
import { tr } from './i18n';
/** matière sur les quatre côtés d'une boîte */
function sides(img: Image, u: number, v: number, w: number, h: number, d: number, f: (x: number, y: number, face: 'right' | 'front' | 'left' | 'back') => RGBA | null) {
  const r = regions(u, v, w, h, d);
  for (const face of ['right', 'front', 'left', 'back'] as const) {
    const [x0, y0, fw, fh] = r[face];
    fill(img, x0, y0, fw, fh, (x, y) => f(x, y, face));
  }
}

// ------------------------------------------------------------------ cape

function capeTexture(c: NonNullable<CosmeticsConfig['cape']>): Image {
  const img = createImage(64, 32);
  const a = hex(c.color);
  const b = hex(c.color2);
  const edge = mix(b, BLACK, 0.5);
  const inner = mix(b, BLACK, 0.35);
  const r = regions(0, 0, 10, 16, 1);
  const paint = (face: readonly [number, number, number, number], f: (x: number, y: number) => RGB) => fill(img, face[0], face[1], face[2], face[3], (x, y) => op(f(x, y)));
  paint(r.top, () => edge);
  paint(r.bottom, () => edge);
  paint(r.right, () => edge);
  paint(r.left, () => edge);
  paint(r.back, (x, y) => grain(inner, x, y, 5, 7));
  paint(r.front, (x, y) => {
    const painter = CAPES[c.style] ?? EXCLUSIVE_CAPES[c.style];
    if (painter) return painter(x, y, a, b);
    switch (c.style) {
      case 'strates': {
        // couches ondulées, du haut (couleur 2) vers le bas (couleur 1)
        const wave = y + 1.4 * Math.sin(x * 0.85 + y * 0.35);
        const band = Math.max(0, Math.min(4, Math.floor(wave / 3.4)));
        const line = Math.abs(wave / 3.4 - Math.round(wave / 3.4)) < 0.09;
        const col = mix(b, a, band / 4);
        return grain(line ? mix(col, BLACK, 0.35) : col, x, y, 7, 3);
      }
      case 'constellation': {
        const sky = mix(mix(b, BLACK, 0.6), mix(b, BLACK, 0.3), y / 15);
        const stars = [
          [2, 2],
          [7, 3],
          [4, 6],
          [8, 8],
          [1, 10],
          [5, 12],
          [8, 14],
        ];
        if (stars.some(([sx, sy]) => sx === x && sy === y)) return mix(a, WHITE, 0.45);
        // liaisons discrètes entre quelques étoiles
        const near = (x0: number, y0: number, x1: number, y1: number) => {
          const t = ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2);
          if (t <= 0 || t >= 1) return false;
          const px = x0 + t * (x1 - x0);
          const py = y0 + t * (y1 - y0);
          return Math.hypot(px - x, py - y) < 0.5;
        };
        if (near(2, 2, 4, 6) || near(4, 6, 8, 8) || near(1, 10, 5, 12)) return mix(sky, a, 0.45);
        return noise(x, y, 11) > 0.93 ? mix(sky, WHITE, 0.25) : sky;
      }
      case 'braise': {
        const col = mix(mix(b, BLACK, 0.3), a, Math.pow(y / 15, 1.3));
        if (y > 6 && noise(x, y, 5) > 0.86) return mix(a, WHITE, 0.55);
        return grain(col, x, y, 9, 9);
      }
      case 'aurore': {
        // rideaux lumineux ondulants sur un ciel nocturne, étoiles en bas
        const sky = mix(mix(b, BLACK, 0.55), mix(b, BLACK, 0.15), y / 15);
        const wave = 0.5 + 0.5 * Math.sin(x * 1.15 + 2.6 * Math.sin(y * 0.38 + 0.7));
        const fade = Math.max(0, 1 - y / 12.5);
        const t = Math.pow(wave, 1.8) * fade;
        if (t < 0.08 && y > 8 && noise(x, y, 13) > 0.88) return mix(sky, WHITE, 0.55);
        const curtain = mix(a, mix(a, complement(a), 0.35), y / 15);
        return grain(mix(sky, mix(curtain, WHITE, 0.25 * t), Math.min(1, t * 1.15)), x, y, 5, 13);
      }
      case 'eclats': {
        // éclats d'améthyste qui poussent depuis le bas, facette claire à gauche
        let col = grain(mix(b, BLACK, 0.2), x, y, 4, 17);
        if (noise(x, y, 21) > 0.95) col = mix(b, a, 0.45);
        for (const s of [
          { cx: 2, top: 5, w: 1.7 },
          { cx: 8.2, top: 6, w: 1.5 },
          { cx: 5.2, top: 1, w: 2.3 },
          { cx: 3.4, top: 10, w: 1.3 },
          { cx: 7.2, top: 11, w: 1.2 },
        ]) {
          if (y < s.top) continue;
          const half = ((y - s.top + 1) / (16 - s.top)) * s.w + 0.2;
          const dx = x + 0.5 - s.cx;
          if (Math.abs(dx) > half) continue;
          col = y === s.top ? mix(a, WHITE, 0.6) : dx < 0 ? mix(a, WHITE, 0.3) : mix(a, BLACK, 0.18);
        }
        return col;
      }
      case 'runes': {
        // pierre gravée de runes lumineuses, liseré ponctué
        const stone = grain(mix(b, BLACK, 0.05), x, y, 9, 19);
        if (x === 0 || x === 9) return y % 3 === 1 ? mix(a, BLACK, 0.15) : mix(b, BLACK, 0.4);
        if (y === 0 || y === 15) return mix(b, BLACK, 0.4);
        const glyphs: Array<[number, string[]]> = [
          [2, ['0110', '1001', '1111', '1001']],
          [7, ['1001', '0110', '0110', '1001']],
          [12, ['1110', '0100', '0111']],
        ];
        const on = (gx: number, gy: number) =>
          glyphs.some(([top, rows]) => gy >= top && gy < top + rows.length && gx >= 3 && gx <= 6 && rows[gy - top][gx - 3] === '1');
        if (on(x, y)) return mix(a, WHITE, 0.3);
        if (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1)) return mix(stone, a, 0.3);
        return stone;
      }
      default: {
        // damier avec liseré
        if (x === 0 || x === 9 || y === 0 || y === 15) return mix(b, BLACK, 0.4);
        return ((x >> 1) + (y >> 1)) % 2 ? a : b;
      }
    }
  });
  return img;
}

// ------------------------------------------------------------------ ailes

function wingAlpha(style: 'cristal' | 'plumes', s: number, t: number): number {
  // renvoie 0 (vide) ou une valeur 0..1 de « hauteur » utilisée pour l'ombrage
  if (style === 'cristal') {
    const shards = [
      { t0: 0.16, t1: 0.02, len: 0.98, w: 0.1 },
      { t0: 0.24, t1: 0.3, len: 0.86, w: 0.1 },
      { t0: 0.32, t1: 0.58, len: 0.72, w: 0.09 },
      { t0: 0.4, t1: 0.86, len: 0.56, w: 0.08 },
    ];
    for (const k of shards) {
      if (s > k.len) continue;
      const line = k.t0 + (k.t1 - k.t0) * (s / k.len);
      const hw = k.w * (1 - s / k.len) + 0.02;
      const dist = Math.abs(t - line);
      if (dist < hw) return 1 - dist / hw;
    }
    return 0;
  }
  // plumes : un bras en haut et des plumes pendantes de longueur décroissante
  if (t > 0.05 && t < 0.2 && s < 0.97) return 0.9;
  for (let i = 0; i < 6; i++) {
    const center = 0.1 + i * 0.165;
    const len = 0.95 - i * 0.11;
    const half = 0.075;
    const dx = Math.abs(s - center);
    if (dx < half && t >= 0.12 && t < len) {
      const tip = len - t < half ? Math.sqrt(Math.max(0, half * half - (half - (len - t)) ** 2)) : half;
      if (dx < tip) return 0.45 + 0.55 * (1 - dx / half);
    }
  }
  return 0;
}

/** Couleur d'un point de l'aile (s : 0 au corps, 1 au bout ; t : 0 en haut, 1 en bas), ou null s'il est vide. */
function wingColor(style: string, s: number, t: number, base: RGB): RGB | null {
  const light = mix(base, WHITE, 0.55);
  const dark = mix(base, BLACK, 0.35);
  if (style === 'cristal' || style === 'plumes') {
    const a = wingAlpha(style, s, t);
    if (a <= 0) return null;
    return style === 'cristal' ? mix(dark, light, a * 0.8 + (1 - s) * 0.2) : mix(dark, light, a * 0.7 + (1 - t) * 0.3);
  }
  if (style === 'papillon') {
    // deux lobes, bordure sombre, ocelle et nervures
    const e1 = ((s - 0.52) / 0.5) ** 2 + ((t - 0.3) / 0.31) ** 2;
    const e2 = ((s - 0.36) / 0.35) ** 2 + ((t - 0.75) / 0.25) ** 2;
    const e = Math.min(e1, e2);
    if (e > 1) return null;
    if (e > 0.66) return mix(base, BLACK, 0.6);
    const spot = Math.hypot((s - 0.64) / 0.14, (t - 0.28) / 0.12);
    if (spot < 0.5) return mix(base, WHITE, 0.85);
    if (spot < 1) return mix(base, BLACK, 0.5);
    const ang = Math.atan2(t - 0.5, s + 0.02);
    if (s > 0.12 && Math.abs(Math.sin(ang * 4.5)) < 0.14) return mix(base, BLACK, 0.32);
    return mix(mix(base, WHITE, 0.3), base, Math.min(1, s * 1.4));
  }
  const extra = WINGS[style] ?? EXCLUSIVE_WINGS[style];
  if (extra) return extra(s, t, base);
  // dragon : doigts osseux rayonnant depuis l'épaule, membrane festonnée entre eux
  const dx = s;
  const dy = (t - 0.06) * 1.25;
  const r = Math.hypot(dx, dy);
  const th = (Math.atan2(dy, dx) * 180) / Math.PI;
  const F = [
    { a: -3, L: 1.04 },
    { a: 25, L: 1.02 },
    { a: 50, L: 0.94 },
    { a: 74, L: 0.86 },
  ];
  for (const f of F) {
    const off = Math.abs(th - f.a);
    if (off < 40 && r < f.L && r * Math.sin((off * Math.PI) / 180) < 0.05 + 0.04 * (1 - r)) return mix(mix(base, WHITE, 0.45), base, r * 0.6);
  }
  if (th < F[0].a || th > F[F.length - 1].a) return null;
  const i = F.findIndex((f, k) => k < F.length - 1 && th <= F[k + 1].a);
  const u = (th - F[i].a) / (F[i + 1].a - F[i].a);
  const edge = F[i].L + (F[i + 1].L - F[i].L) * u - 0.24 * Math.sin(Math.PI * u);
  if (r > edge) return null;
  return mix(mix(base, BLACK, 0.5), mix(base, BLACK, 0.15), r / edge);
}

/** Distance d'un point à un segment (dans le repère de l'aile). */
function segment(s: number, t: number, a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const k = Math.max(0, Math.min(1, ((s - a[0]) * dx + (t - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(s - a[0] - k * dx, t - a[1] - k * dy);
}

/** Formes d'ailes ajoutées au catalogue (s : 0 au corps, 1 au bout ; t : 0 en haut, 1 en bas). */
const WINGS: Record<string, (s: number, t: number, base: RGB) => RGB | null> = {
  // trois rangs de plumes, du duvet clair aux longues rémiges
  ange: (s, t, base) => {
    const arch = 0.2 - 0.16 * Math.sin(s * 2.6);
    if (t < arch) return null;
    for (const [len, k, n] of [[0.3, 0.75, 5], [0.55, 0.45, 5], [0.92, 0.1, 6]] as const) {
      const bottom = arch + len * (1 - s * 0.45) * (0.82 + 0.18 * Math.abs(Math.sin(s * n * Math.PI)));
      if (t < bottom) return bottom - t < 0.05 ? mix(base, BLACK, 0.2) : mix(base, WHITE, k);
    }
    return null;
  },
  'chauve-souris': (s, t, base) => {
    const top = 0.22 - 0.2 * Math.sin(Math.min(1, s * 1.15) * Math.PI) + s * 0.08;
    if (t < top) return null;
    if (t < top + 0.07) return mix(base, WHITE, 0.25);
    const scallop = 0.92 - s * 0.42 - 0.2 * Math.abs(Math.sin(s * 3 * Math.PI));
    if (t > scallop) return null;
    for (const x of [0.34, 0.67, 0.98]) if (Math.abs(s - x * (0.75 + t * 0.32)) < 0.035) return mix(base, WHITE, 0.15);
    return mix(base, BLACK, 0.32 + t * 0.2);
  },
  fee: (s, t, base) => {
    const lobe = (cx: number, cy: number, rx: number, ry: number, tilt: number) => {
      const x = (s - cx) * Math.cos(tilt) + (t - cy) * Math.sin(tilt);
      const y = -(s - cx) * Math.sin(tilt) + (t - cy) * Math.cos(tilt);
      return (x / rx) ** 2 + (y / ry) ** 2;
    };
    const e = Math.min(lobe(0.5, 0.28, 0.54, 0.2, -0.45), lobe(0.38, 0.7, 0.42, 0.15, 0.5));
    if (e > 1) return null;
    if (e > 0.7) return mix(base, WHITE, 0.55);
    return noise(Math.round(s * 16), Math.round(t * 20), 5) > 0.72 ? WHITE : mix(base, WHITE, 0.18 + 0.4 * (1 - s));
  },
  libellule: (s, t, base) => {
    for (const [y0, y1, w] of [[0.3, 0.08, 0.1], [0.46, 0.62, 0.09]] as const) {
      const d = segment(s, t, [0.04, y0], [0.98, y1]);
      const half = w * (0.55 + 0.6 * Math.sin(Math.min(1, s) * 2.4));
      if (d < half) return d > half - 0.045 ? mix(base, BLACK, 0.35) : s > 0.82 && d < half * 0.6 ? mix(base, BLACK, 0.5) : Math.round(s * 16) % 3 === 0 ? mix(base, WHITE, 0.35) : mix(base, WHITE, 0.62);
    }
    return null;
  },
  mecaniques: (s, t, base) => {
    const steel: RGB = [150, 162, 180];
    if (Math.hypot(s - 0.12, (t - 0.2) * 1.25) < 0.13) return Math.hypot(s - 0.12, (t - 0.2) * 1.25) < 0.06 ? mix(base, WHITE, 0.4) : mix(steel, BLACK, 0.3);
    if (segment(s, t, [0.1, 0.2], [0.94, 0.06]) < 0.055) return mix(steel, WHITE, 0.3);
    for (let i = 0; i < 5; i++) {
      const x0 = 0.22 + i * 0.17;
      const len = 0.9 - i * 0.13;
      const d = Math.abs(s - x0 - (t - 0.1) * 0.12);
      if (t > 0.12 && t < len && d < 0.065) return t > len - 0.1 ? base : d < 0.02 ? mix(steel, BLACK, 0.35) : steel;
    }
    return null;
  },
  feuillage: (s, t, base) => {
    if (segment(s, t, [0, 0.3], [0.92, 0.08]) < 0.035) return [104, 72, 42];
    const leaves: Array<[number, number, number, number]> = [[0.24, 0.42, 0.3, 1.25], [0.46, 0.4, 0.32, 1.15], [0.68, 0.32, 0.3, 1], [0.86, 0.2, 0.22, 0.75], [0.2, 0.7, 0.24, 1.4], [0.42, 0.68, 0.22, 1.2]];
    for (const [cx, cy, r, a] of leaves) {
      const x = (s - cx) * Math.cos(a) + (t - cy) * Math.sin(a);
      const y = -(s - cx) * Math.sin(a) + (t - cy) * Math.cos(a);
      const e = (x / r) ** 2 + (y / (r * 0.42)) ** 2;
      if (e < 1) return Math.abs(y) < 0.03 ? mix(base, WHITE, 0.4) : e > 0.72 ? mix(base, BLACK, 0.3) : mix(base, cx > 0.5 ? WHITE : BLACK, 0.1);
    }
    return null;
  },
  flammes: (s, t, base) => {
    const top = 0.26 - 0.2 * Math.sin(Math.min(1, s * 1.1) * Math.PI * 0.8);
    const tongue = 0.97 - s * 0.5 - 0.26 * Math.abs(Math.sin(s * 8.6 + 0.6));
    if (t < top - 0.12 * Math.abs(Math.sin(s * 11)) || t > tongue) return null;
    const k = (t - top) / Math.max(0.1, tongue - top);
    return k < 0.22 ? [255, 244, 190] : k < 0.5 ? mix([255, 214, 84], base, (k - 0.22) / 0.28) : k < 0.8 ? base : mix(base, BLACK, 0.28);
  },
  os: (s, t, base) => {
    const bones: Array<[[number, number], [number, number], number]> = [[[0.02, 0.28], [0.5, 0.06], 0.055], [[0.5, 0.06], [0.97, 0.2], 0.05], [[0.5, 0.08], [0.42, 0.86], 0.035], [[0.64, 0.1], [0.66, 0.74], 0.032], [[0.8, 0.14], [0.88, 0.6], 0.03], [[0.3, 0.16], [0.2, 0.8], 0.035]];
    for (const [a, b, w] of bones) {
      const joint = Math.min(Math.hypot(s - a[0], t - a[1]), Math.hypot(s - b[0], t - b[1]));
      const d = segment(s, t, a, b);
      if (joint < w + 0.025) return mix(base, WHITE, 0.35);
      if (d < w) return d > w * 0.55 ? mix(base, BLACK, 0.2) : base;
    }
    return null;
  },
  neon: (s, t, base) => {
    const pts: Array<[number, number]> = [[0.03, 0.32], [0.42, 0.05], [0.96, 0.1], [0.78, 0.36], [0.9, 0.5], [0.6, 0.58], [0.62, 0.8], [0.34, 0.7], [0.2, 0.94], [0.03, 0.6]];
    let d = 1;
    for (let i = 0; i < pts.length; i++) d = Math.min(d, segment(s, t, pts[i], pts[(i + 1) % pts.length]));
    d = Math.min(d, segment(s, t, [0.1, 0.4], [0.72, 0.2]), segment(s, t, [0.12, 0.52], [0.56, 0.44]));
    return d < 0.03 ? mix(base, WHITE, 0.65) : d < 0.065 ? base : null;
  },
};

function wingsTexture(c: NonNullable<CosmeticsConfig['wings']>): Image {
  const img = createImage(64, 64);
  const base = hex(c.color);
  for (const [v, right] of [
    [0, true],
    [32, false],
  ] as const) {
    const r = regions(0, v, WING.w, WING.h, 1);
    for (const face of ['front', 'back'] as const) {
      const [x0, y0, w, h] = r[face];
      fill(img, x0, y0, w, h, (x, y) => {
        const p = (x + 0.5) / w;
        // texel 0 au bout de l'aile sur la face avant de l'aile droite (voir repère du modèle)
        const s = face === 'front' ? (right ? 1 - p : p) : right ? p : 1 - p;
        const t = (y + 0.5) / h;
        const col = wingColor(c.style, s, t, base);
        return col && op(grain(col, x, y + v, 6, 2));
      });
    }
    // tranches de 1 pixel : transparentes (la forme vient des faces)
  }
  return img;
}

// ------------------------------------------------------------------ halo, chapeaux, compagnon

function haloTexture(c: NonNullable<CosmeticsConfig['halo']>): Image {
  const img = createImage(32, 32);
  const base = hex(c.color);
  fill(img, 0, 0, 32, 32, (x, y) => op(noise(x, y, 4) > 0.8 ? mix(base, WHITE, 0.75) : mix(base, WHITE, 0.3 + 0.2 * noise(x, y, 8))));
  return img;
}

function hatTexture(c: NonNullable<CosmeticsConfig['hat']>): Image {
  const img = createImage(64, 32);
  const base = hex(c.color);
  const gold = hex('#f3c74f');
  if (c.style === 'sorcier') {
    // bord, cône en paliers (plus clair vers la pointe), ruban doré et petites étoiles
    const rb = regions(0, 0, 13, 1, 13);
    fill(img, rb.top[0], rb.top[1], 13, 13, (x, y) => op(grain(base, x, y, 5, 1)));
    fill(img, rb.bottom[0], rb.bottom[1], 13, 13, (x, y) => op(grain(mix(base, BLACK, 0.3), x, y, 5, 2)));
    sides(img, 0, 0, 13, 1, 13, () => op(mix(base, BLACK, 0.2)));
    const tier = (u: number, v: number, w: number, h: number, light: number, band = false) => {
      const col = mix(base, WHITE, light);
      const r = regions(u, v, w, h, w);
      fill(img, r.top[0], r.top[1], w, w, (x, y) => op(grain(col, x, y, 5, 3)));
      sides(img, u, v, w, h, w, (x, y, face) => {
        if (band && y === h - 1) return op(grain(mix(gold, base, 0.15), x, y, 6, 4));
        if (noise(x + u, y + v, face.length) > 0.9) return op(mix(gold, WHITE, 0.25));
        return op(grain(col, x, y, 5, 5));
      });
    };
    tier(0, 14, 8, 3, 0, true);
    tier(32, 14, 6, 3, 0.06);
    tier(32, 23, 4, 2, 0.12);
    tier(48, 23, 2, 2, 0.18);
  } else if (c.style === 'cornes') {
    // de la base (sombre) à la pointe (claire), anneaux marqués
    ([
      [0, 0, 2, 0.4],
      [8, 0, 2, 0.2],
      [16, 0, 1, 0],
      [20, 0, 1, -0.3],
    ] as const).forEach(([u, v, sz, shade], k) => {
      const col = shade >= 0 ? mix(base, BLACK, shade) : mix(base, WHITE, -shade);
      fill(img, u, v, sz * 4, sz * 2, (x, y) => op(grain((y + k) % 2 ? mix(col, BLACK, 0.12) : col, x, y, 6, 7 + k)));
    });
  } else if (c.style === 'bonnet') {
    const knit = (x: number, y: number) => op(grain(x % 2 ? mix(base, BLACK, 0.18) : base, x, y, 6, 1));
    const r = regions(0, 0, 8, 4, 8);
    fill(img, r.top[0], r.top[1], 8, 8, (x, y) => knit(x, y));
    sides(img, 0, 0, 8, 4, 8, (x, y) => knit(x, y));
    const band = mix(base, WHITE, 0.35);
    const rb = regions(0, 12, 8, 2, 8);
    fill(img, rb.top[0], rb.top[1], 8, 8, () => op(band));
    sides(img, 0, 12, 8, 2, 8, (x, y) => op(grain(x % 2 ? mix(band, BLACK, 0.12) : band, x, y, 5, 3)));
    fill(img, 32, 0, 8, 4, (x, y) => op(grain(mix(base, WHITE, 0.75), x, y, 10, 6)));
  } else if (c.style === 'couronne') {
    const gem = complement(base);
    sides(img, 0, 0, 8, 3, 8, (x, y, face) => {
      if ((face === 'front' || face === 'back') && x >= 3 && x <= 4 && y === 1) return op(mix(gem, WHITE, 0.2));
      if ((face === 'left' || face === 'right') && x === 3 && y === 1) return op(gem);
      return op(grain(y === 2 ? mix(base, BLACK, 0.2) : mix(base, WHITE, y === 0 ? 0.35 : 0.1), x, y, 6, 4));
    });
    // dessus et dessous transparents : couronne ouverte
    fill(img, 32, 0, 4, 3, (x, y) => op(mix(base, WHITE, 0.4 - y * 0.1)));
  } else {
    const dark = base;
    const r = regions(0, 0, 12, 1, 12);
    fill(img, r.top[0], r.top[1], 12, 12, (x, y) => op(grain(dark, x, y, 4, 2)));
    fill(img, r.bottom[0], r.bottom[1], 12, 12, (x, y) => op(grain(mix(dark, BLACK, 0.25), x, y, 4, 2)));
    sides(img, 0, 0, 12, 1, 12, () => op(mix(dark, BLACK, 0.2)));
    const rc = regions(0, 13, 8, 7, 8);
    fill(img, rc.top[0], rc.top[1], 8, 8, (x, y) => op(grain(mix(dark, WHITE, 0.06), x, y, 4, 3)));
    sides(img, 0, 13, 8, 7, 8, (x, y) => op(grain(dark, x, y, 4, 5)));
    const band = mix(hex('#c9a227'), base, 0.15);
    const rbd = regions(32, 13, 8, 1, 8);
    fill(img, rbd.top[0], rbd.top[1], 8, 8, () => op(band));
    sides(img, 32, 13, 8, 1, 8, () => op(band));
  }
  return img;
}

function companionTexture(c: NonNullable<CosmeticsConfig['companion']>): Image {
  const img = createImage(32, 16);
  const base = hex(c.color);
  if (c.style === 'cristal') {
    // cœur à facettes (diagonale claire), pointes plus claires
    const rc = regions(0, 0, 4, 4, 4);
    fill(img, rc.top[0], rc.top[1], 4, 4, () => op(mix(base, WHITE, 0.3)));
    fill(img, rc.bottom[0], rc.bottom[1], 4, 4, () => op(mix(base, BLACK, 0.2)));
    sides(img, 0, 0, 4, 4, 4, (x, y) => op(x === 1 && y === 1 ? mix(base, WHITE, 0.75) : x + y < 4 ? mix(base, WHITE, 0.28) : mix(base, BLACK, 0.12)));
    fill(img, 16, 0, 8, 8, (x, y) => op(grain(mix(base, WHITE, 0.4 - (y >= 4 ? 0.15 : 0)), x, y, 6, 3)));
    fill(img, 24, 0, 4, 4, () => op(mix(base, WHITE, 0.65)));
    return img;
  }
  const r = regions(0, 0, 6, 6, 6);
  fill(img, r.top[0], r.top[1], 6, 6, (x, y) => op(grain(mix(base, WHITE, 0.3), x, y, 6, 1)));
  fill(img, r.bottom[0], r.bottom[1], 6, 6, (x, y) => op(grain(mix(base, BLACK, 0.3), x, y, 6, 2)));
  sides(img, 0, 0, 6, 6, 6, (x, y, face) => {
    if (face === 'front') {
      if ((x === 1 || x === 4) && (y === 2 || y === 3)) return op(y === 2 ? WHITE : [24, 24, 32]);
      if (y === 4 && (x === 2 || x === 3)) return op(mix(base, BLACK, 0.55));
    }
    return op(grain(mix(base, BLACK, y / 18), x, y, 6, face.length));
  });
  return img;
}

// ------------------------------------------------------------------ fichiers

/** pack de ressources lu par le jeu : une texture ajoutée en cours de partie y est trouvée sans rechargement */
const packDir = () => path.join(P.root, 'cosmetics', 'pack');
const NAMESPACE = 'lithavo_look';
const dir = () => path.join(packDir(), 'assets', NAMESPACE, 'textures');
/** à augmenter quand un dessin change : les textures déjà écrites sont refaites */
const ART_VERSION = 3;

/** Écriture en une fois : le jeu peut lire le fichier à tout moment. */
async function writeWhole(file: string, data: string | Buffer) {
  const tmp = `${file}.${process.pid}.${sha1(String(Math.random())).slice(0, 6)}.tmp`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}

/** Écrit (si besoin) les textures des cosmétiques équipés ; renvoie le chemin de chacune. */
export async function writeTextures(c: CosmeticsConfig): Promise<Partial<Record<TextureKey, string>>> {
  const out: Partial<Record<TextureKey, string>> = {};
  const jobs: Array<[TextureKey, unknown, () => Image]> = [];
  if (c.cape) jobs.push(['cape', c.cape, () => capeTexture(c.cape!)]);
  if (c.wings) jobs.push(['wings', c.wings, () => wingsTexture(c.wings!)]);
  const drawn: Record<'halo' | 'hat' | 'companion', () => Image> = { halo: () => haloTexture(c.halo!), hat: () => hatTexture(c.hat!), companion: () => companionTexture(c.companion!) };
  for (const key of ['halo', 'hat', 'companion', 'back', 'face'] as const) {
    const v = c[key];
    if (!v) continue;
    const model = modelOf(key, v.style);
    if (model) jobs.push([key, v, () => paintModel(model, v.color)]);
    else if (key in drawn) jobs.push([key, v, drawn[key as keyof typeof drawn]]);
  }
  await fsp.mkdir(dir(), { recursive: true });
  for (const [key, spec, draw] of jobs) {
    const file = path.join(dir(), `${key}-${sha1(JSON.stringify({ v: ART_VERSION, spec })).slice(0, 12)}.png`);
    if (!(await exists(file))) await writeWhole(file, encodePNG(draw(), 9));
    out[key] = file;
  }
  return out;
}

/** Textures d'un aperçu (configuration en cours d'édition), en adresses locales pour la page Cosmétiques. */
export async function previewTextures(c: CosmeticsConfig): Promise<Partial<Record<TextureKey, string>>> {
  const files = await writeTextures(c);
  const out: Partial<Record<TextureKey, string>> = {};
  for (const [k, f] of Object.entries(files)) out[k as TextureKey] = fileUrl(f!);
  return out;
}

// ------------------------------------------------------------------ mod Lithavo Companion

let companionDir = '';
export function setCompanionDir(p: string) {
  companionDir = p;
}

/** Police du badge (logo de 9 × 9 pixels, un seul caractère), à côté des textures des cosmétiques. */
async function writeBadgeFont() {
  const font = path.join(packDir(), 'assets', 'lithavo_companion');
  const json = path.join(font, 'font', 'badge.json');
  const single = path.join(packDir(), '..', 'pack-police', 'assets', 'minecraft', 'font', 'default.json');
  // quatre badges côte à côte : logo Lithavo, administrateur, partenaire, bêta-testeur (role-badge-font.ts)
  const { png, json: text } = roleBadgeFont();
  const same = async (f: string) => (await fsp.readFile(f, 'utf8').catch(() => '')) === text;
  if ((await same(json)) && (await same(single))) return;
  await fsp.mkdir(path.join(font, 'textures', 'font'), { recursive: true });
  await fsp.mkdir(path.dirname(json), { recursive: true });
  await writeWhole(path.join(font, 'textures', 'font', 'badge.png'), png);
  // jusqu'à la 1.15, le jeu n'a qu'une police : le logo lui est ajouté, dans un pack à part
  await fsp.mkdir(path.dirname(single), { recursive: true });
  await writeWhole(single, text);
  await writeWhole(json, text);
}

/**
 * Copie du mod rangée comme dans un dépôt Maven, hors du dossier du launcher (une mise à jour peut le remplacer
 * pendant une partie).
 */
async function mavenCopy(jar: string) {
  const version = `${path.basename(jar, '.jar')}-${COMPANION_VERSION}-${sha1(await fsp.readFile(jar)).slice(0, 8)}`;
  const repo = path.join(P.root, 'companion', 'maven');
  const file = path.join(repo, 'lithavo', 'companion', version, `companion-${version}.jar`);
  if (!(await exists(file))) {
    // les versions précédentes ne servent plus
    for (const old of await fsp.readdir(path.join(repo, 'lithavo', 'companion')).catch(() => [])) if (old.startsWith(path.basename(jar, '.jar') + '-')) await fsp.rm(path.join(repo, 'lithavo', 'companion', old), { recursive: true, force: true }).catch(() => {});
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await writeWhole(file, await fsp.readFile(jar));
  }
  return { repo, version, file };
}

/** Forge jusqu'à la 1.20.2 et NeoForge prennent un mod de plus par ses coordonnées Maven. */
async function mavenArgs(jar: string) {
  const { repo, version } = await mavenCopy(jar);
  return ['--fml.mavenRoots', repo, '--fml.mods', `lithavo:companion:${version}`];
}

/**
 * Forge 1.20.4 et suivants (lanceur « bootstrap » 2) et NeoForge 1.21.10 et suivants (FancyModLoader 10) ignorent ces
 * arguments : un mod placé dans le classpath y est trouvé comme le jar du loader lui-même.
 */
const modOnClasspath = (libs: ResolvedLib[]) =>
  libs.some((l) => {
    const m = /^net\.(minecraftforge:bootstrap|neoforged\.fancymodloader:loader):(\d+)\./.exec(l.name);
    return !!m && Number(m[2]) >= (m[1] === 'minecraftforge:bootstrap' ? 2 : 10);
  });

/**
 * Profil Fabric Loader pour une instance sans loader : le mod a besoin d'un loader pour se charger. Celui déjà
 * installé pour cette version du jeu est réutilisé (aucune connexion nécessaire).
 */
async function fabricProfile(gameVersion: string) {
  const suffix = `-${gameVersion}`;
  const have = (await fsp.readdir(P.versions).catch(() => [] as string[])).filter((d) => d.startsWith('fabric-loader-') && d.endsWith(suffix));
  const number = (d: string) => d.slice('fabric-loader-'.length, -suffix.length).split('.').map(Number);
  const best = have.filter((d) => number(d).every((n) => !Number.isNaN(n))).sort((a, b) => number(b).reduce((r, n, i) => r || n - (number(a)[i] ?? 0), 0))[0];
  return best ?? installLoader('fabric', gameVersion, undefined);
}

/** Même chose avec Forge, pour les versions où le mod n'existe que pour lui (1.7 à 1.12). */
async function forgeProfile(gameVersion: string) {
  const have = (await fsp.readdir(P.versions).catch(() => [] as string[])).filter((d) => d.startsWith(`${gameVersion}-`) && /forge/i.test(d));
  for (const id of have.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) if (await profileReady(id).catch(() => false)) return id;
  return installLoader('forge', gameVersion, undefined);
}

/**
 * Forge 1.7 à 1.12 prend des mods de plus par « --mods », avec des chemins partant du dossier du jeu. Jar sur un autre
 * disque, ou chemin contenant une virgule : il est copié dans un dossier caché de l'instance.
 */
async function oldForgeArgs(jar: string, gameDir: string) {
  let rel = path.relative(gameDir, jar);
  if (path.isAbsolute(rel) || rel.includes(',')) {
    rel = path.join('.lithavo', path.basename(jar));
    await fsp.mkdir(path.join(gameDir, '.lithavo'), { recursive: true });
    await writeWhole(path.join(gameDir, rel), await fsp.readFile(jar));
  }
  return ['--mods', rel.replaceAll('\\', '/')];
}

const FORGE_MAVEN = 'https://maven.minecraftforge.net/';
const MIXIN = { name: 'org.spongepowered:mixin:0.8.2', sha1: '1cf212283d26f706fd3074318870bebd14d2a9ed' };
/** modules d'ASM demandés par Mixin, pour la version d'ASM de Forge */
const ASM: Record<string, { name: string; sha1: string }[]> = {
  '6.2': [
    { name: 'org.ow2.asm:asm-analysis:6.2', sha1: 'c7d9a90d221cbb977848d2c777eb3aa7637e89df' },
    { name: 'org.ow2.asm:asm-util:6.2', sha1: 'a9690730f92cc79eeadc20e400ebb41eccce10b1' },
  ],
  '7.2': [
    { name: 'org.ow2.asm:asm-analysis:7.2', sha1: 'b6e6abe057f23630113f4167c34bda7086691258' },
    { name: 'org.ow2.asm:asm-util:7.2', sha1: 'a3ae34e57fa8a4040e28247291d0cc3d6b8c7bcf' },
  ],
};
/**
 * Forge fournit Mixin, dont le mod a besoin, depuis la 1.15.2 seulement. Avant, la bibliothèque officielle est ajoutée au
 * lancement, depuis le dépôt de Forge. Rien n'est ajouté si un mod de l'instance s'en charge déjà (MixinBootstrap).
 */
async function mixinLibraries(libs: ResolvedLib[], gameDir: string): Promise<string[]> {
  const has = (prefix: string) => libs.find((l) => l.name.startsWith(prefix));
  const asm = has('org.ow2.asm:asm:')?.name.split(':')[2] ?? '';
  if (has('org.spongepowered:mixin:')) return [];
  if (!ASM[asm] || !has('cpw.mods:modlauncher:')) throw new Error(tr("cette version de Forge n’a pas Mixin"));
  if ((await fsp.readdir(path.join(gameDir, 'mods')).catch(() => [] as string[])).some((f) => /mixin-?bootstrap.*\.jar$/i.test(f))) return [];
  const items = [MIXIN, ...ASM[asm].filter((a) => !has(a.name.replace(/[^:]+$/, '')))].map((l) => ({ url: FORGE_MAVEN + mavenPath(l.name), path: path.join(P.libraries, mavenPath(l.name)), sha1: l.sha1 }));
  await downloadAll(items);
  return items.map((i) => i.path);
}

function layoutFor(s: Settings, cfg: InstanceConfig) {
  return (cfg.loader === 'fabric' || cfg.loader === 'quilt') && cfg.gameVersion === '1.21.1' && (cfg.menuPack ?? s.menuEnabled) && s.menuLayout === 'lithavo' ? 'lithavo' : 'vanilla';
}

const companionFiles = () => path.join(P.root, 'companion');
const configPath = (id: string) => path.join(companionFiles(), `${id}.json`);
const askPath = (id: string) => path.join(companionFiles(), `${id}.ask.json`);
const ASK = /^(.+)\.ask\.json$/;
/** tenues des autres joueurs, dessinées par cette version du launcher */
const looksDir = () => path.join(companionFiles(), 'looks', `${APP_VERSION}-${ART_VERSION}`);

/** Définition d'une émote lue par le mod. */
const emoteJson = (e: EmoteDef, name?: string) => ({ id: e.id, ...(name ? { name } : {}), duration: e.duration, loop: !!e.loop, thumb: e.thumb, tracks: e.tracks });

function emotesJson(s: Settings, list: EmoteDef[]) {
  const names = itemNames(tr);
  return {
    key: glfwKey(s.emotes.key),
    camera: s.emotes.camera,
    title: tr("Émotes"),
    // deux lignes courtes : une seule ligne passait sous les notifications du jeu (en haut à droite)
    hint: [tr("Visez une émote et relâchez {0}", s.emotes.key), tr("Clic ou touches 1 à 8 · Échap pour fermer")],
    list: list.map((e) => emoteJson(e, names[`emote:${e.id}`] || e.id)),
  };
}

/** Toutes les émotes du catalogue : le jeu les lit quand un autre joueur en lance une. */
async function writeEmoteCatalog(): Promise<string> {
  const text = JSON.stringify({ list: EMOTES.map((e) => emoteJson(e)) });
  const file = path.join(companionFiles(), `emotes-${sha1(text).slice(0, 10)}.json`);
  if (!(await exists(file))) await writeWhole(file, text);
  return file;
}

/** Objets portés, tels que le mod les lit : textures (dans le pack « lithavo_look ») et groupes de boîtes. */
async function describe(worn: CosmeticsConfig) {
  const textures: Record<string, { id: string; w: number; h: number }> = {};
  const groups = cosmeticGroups(worn);
  for (const [k, f] of Object.entries(await writeTextures(worn))) {
    const [w, h] = groups.find((g) => g.texture === k)?.size || TEXTURE_SIZE[k as TextureKey];
    textures[k] = { id: `${NAMESPACE}:textures/${path.basename(f!)}`, w, h };
  }
  return { textures, groups };
}

// ------------------------------------------------------------------ demandes du jeu (autres joueurs, émotes)

const asked = new Map<string, { looks: Set<string>; emote: number }>();
let watcher: fs.FSWatcher | null = null;

async function answer(id: string) {
  const req = await readJson<{ looks?: unknown; emote?: { n?: unknown; id?: unknown; loop?: unknown } } | null>(askPath(id), null);
  const done = asked.get(id);
  if (!req || !done) return;
  const n = Number(req.emote?.n) || 0;
  if (n > done.emote) {
    done.emote = n;
    if (typeof req.emote?.id === 'string') void badgeEmote(id, req.emote.id, !!req.emote.loop);
  }
  for (const look of Array.isArray(req.looks) ? req.looks.slice(0, 100) : []) {
    if (typeof look !== 'string' || look.length > 400 || done.looks.has(look)) continue;
    done.looks.add(look);
    const file = path.join(looksDir(), `${sha1(look).slice(0, 20)}.json`);
    await fsp.mkdir(looksDir(), { recursive: true });
    await writeWhole(file, JSON.stringify(await describe(decodeLook(look))));
  }
}

/** Surveille les demandes des jeux lancés par ce launcher. */
function listen(id: string) {
  asked.set(id, { looks: new Set(), emote: 0 });
  watcher ??= fs.watch(companionFiles(), (_e, name) => {
    const m = ASK.exec(String(name));
    if (m) answer(m[1]).catch((e) => console.error('[companion]', e));
  }).on('error', () => {
    watcher?.close();
    watcher = null;
  });
}

/** Textures et tenues non utilisées depuis un mois (redessinées au besoin). */
async function purgeLooks() {
  const limit = Date.now() - 30 * 86400_000;
  const looks = path.join(companionFiles(), 'looks');
  for (const v of await fsp.readdir(looks).catch(() => [])) if (v !== path.basename(looksDir())) await fsp.rm(path.join(looks, v), { recursive: true, force: true });
  for (const d of [looksDir(), dir()])
    for (const f of await fsp.readdir(d).catch(() => [])) {
      const st = await fsp.stat(path.join(d, f)).catch(() => null);
      if (st && Math.max(st.mtimeMs, st.atimeMs) < limit) await fsp.rm(path.join(d, f), { force: true });
    }
}

async function writeConfig(s: Settings, cfg: InstanceConfig) {
  const file = configPath(cfg.id);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await writeBadgeFont();
  const badge = s.badge
    ? {
        badge: {
          api: badgeApi(),
          ask: askPath(cfg.id),
          ...(s.showOthers ? { others: { looks: looksDir(), emotes: await writeEmoteCatalog() } } : {}),
          share: s.shareLook,
          // badge du joueur lui-même : celui de son rôle Lithavo (les autres viennent de l'API)
          role: roleLetter(roleOf().role),
        },
      }
    : {};
  const json = { version: 2, accent: s.accent, pack: packDir(), ...badge, layout: layoutFor(s, cfg), cosmetics: await describe(await wornCosmetics(s)), emotes: emotesJson(s, await wornEmotes(s)) };
  await writeWhole(file, JSON.stringify(json, null, 1));
  return file;
}

export interface CompanionLaunch {
  /** arguments pour Java, puis pour le jeu */
  args: string[];
  gameArgs: string[];
  /** bibliothèques à ajouter à celles du jeu */
  classpath?: string[];
  info: string;
  /** instance sans loader : profil Fabric ou Forge à lancer à la place de celui du jeu seul */
  versionId?: string;
}

/**
 * Ce qu'il faut ajouter au lancement pour charger le mod, sans toucher au dossier mods de l'instance ; rien si la version
 * n'est pas prise en charge ou si rien n'est activé.
 */
export async function prepareCompanion(s: Settings, cfg: InstanceConfig, gameDir: string, libs: ResolvedLib[]): Promise<CompanionLaunch> {
  const none = (info: string): CompanionLaunch => ({ args: [], gameArgs: [], info });
  const name = companionJar(cfg);
  if (!name) return none(tr("pas encore disponible pour cette version du jeu et ce loader"));
  const jar = path.join(companionDir, name);
  const dressed = hasCosmetics(await wornCosmetics(s)) || (await wornEmotes(s)).length > 0;
  // sans loader, Fabric Loader n'est ajouté que si le joueur porte quelque chose et garde ce réglage
  if (cfg.loader === 'vanilla' && !s.companionVanilla) return none(tr("désactivé sur les instances sans loader"));
  if (!dressed && (cfg.loader === 'vanilla' || (!s.badge && layoutFor(s, cfg) !== 'lithavo'))) return none(tr("désactivé"));
  if (!(await exists(jar))) return none(tr("indisponible (mod introuvable)"));
  const loader = companionLoader(cfg);
  const old = loader === 'forge' && isOldForge(cfg.gameVersion);
  // Forge lit toujours le dossier mods : s'il en contient, l'instance sans loader reste telle quelle
  if (cfg.loader === 'vanilla' && old && (await fsp.readdir(path.join(gameDir, 'mods')).catch(() => [] as string[])).some((f) => /\.(jar|zip)$/i.test(f))) return none(tr("désactivé : cette instance sans loader contient des mods"));
  const classpath = loader === 'forge' && /^1\.1[45](\.|$)/.test(cfg.gameVersion) ? await mixinLibraries(libs, gameDir) : [];
  const onClasspath = (loader === 'forge' || loader === 'neoforge') && !old && modOnClasspath(libs);
  const versionId = cfg.loader === 'vanilla' ? await (old ? forgeProfile : fabricProfile)(cfg.gameVersion) : undefined;
  await purgeLooks().catch(() => {});
  const file = await writeConfig(s, cfg);
  await fsp.rm(askPath(cfg.id), { force: true });
  listen(cfg.id);
  const args = [`-Dlithavo.companion=${file}`];
  let gameArgs: string[] = [];
  if (old) gameArgs = await oldForgeArgs(jar, gameDir);
  else if (onClasspath) classpath.push((await mavenCopy(jar)).file);
  else if (loader !== 'fabric') gameArgs = await mavenArgs(jar);
  else args.push(`-Dfabric.addMods=${jar}`);
  // Quilt a son propre réglage ; sans loader, les mods d'une ancienne configuration restent ignorés
  if (cfg.loader === 'quilt') args.push(`-Dloader.addMods=${jar}`);
  if (versionId && !old) {
    const empty = path.join(companionFiles(), 'sans-mods');
    await fsp.mkdir(empty, { recursive: true });
    args.push(`-Dfabric.modsFolder=${empty}`);
  }
  return { args, gameArgs, classpath, versionId, info: versionId ? tr("chargé (cosmétiques, émotes et badge), avec {0} ajouté pour cette partie", old ? 'Forge' : 'Fabric Loader') : layoutFor(s, cfg) === 'lithavo' ? tr("chargé (cosmétiques, émotes, badge et écran titre)") : tr("chargé (cosmétiques, émotes et badge)") };
}

/** Réglages modifiés : les jeux déjà lancés relisent leur configuration (cosmétiques appliqués à chaud). */
export async function refreshCompanionConfigs(s: Settings, instances: InstanceConfig[]) {
  for (const cfg of instances) if (await exists(configPath(cfg.id))) await writeConfig(s, cfg).catch(() => {});
}
