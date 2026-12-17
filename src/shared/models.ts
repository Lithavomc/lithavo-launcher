// Modèles des cosmétiques Lithavo décrits par des données : des boîtes, une matière et, au besoin, un dessin en
// pixels. La même description donne la géométrie (aperçu du launcher et mod en jeu) et la texture, peinte par le
// processus principal : ajouter un objet ne demande ni image externe ni mise à jour du mod.
import type { CosmeticAnim, CosmeticBox, CosmeticGroup, TextureKey, Vec3 } from './cosmetics';

/**
 * Couleur : « a » (couleur choisie par le joueur), « c » (sa complémentaire), un nom de TONES ou « #rrggbb », suivi
 * au besoin de « +30 » (éclaircie de 30 %) ou « -30 » (assombrie).
 */
export type Tone = string;

export type Pattern =
  | 'knit' | 'wood' | 'metal' | 'fur' | 'gem' | 'stripes' | 'vstripes' | 'diag' | 'check' | 'scales' | 'straw' | 'fire' | 'dots' | 'glass' | 'fade' | 'ribs' | 'leaf' | 'flat';

export type Face = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
type ArtFace = Face | 'sides' | 'all';

export interface ModelBox {
  from: Vec3;
  size: Vec3;
  inflate?: number;
  tone: Tone;
  pattern?: Pattern;
  tone2?: Tone;
  /** dessin par face : « . » garde la matière, espace = vide, sinon une couleur de `pal` */
  art?: Partial<Record<ArtFace, string[]>>;
  pal?: Record<string, Tone>;
  /** faces laissées vides */
  open?: Face[];
}

export interface ModelGroup {
  pivot?: Vec3;
  rot?: Vec3;
  scale?: number;
  anim?: CosmeticAnim;
  glow?: boolean;
  boxes: ModelBox[];
}

export interface ModelDef {
  attach: 'head' | 'body';
  hideWith?: 'helmet' | 'chest';
  groups: ModelGroup[];
  /** orientation de la vignette */
  view?: { yaw: number; pitch: number };
}

// ------------------------------------------------------------------ écriture des modèles

interface BoxOptions {
  i?: number;
  p?: Pattern;
  t2?: Tone;
  art?: ModelBox['art'];
  pal?: ModelBox['pal'];
  open?: Face[];
}

/** Boîte : matière, coin minimal, dimensions entières. */
export const B = (tone: Tone, x: number, y: number, z: number, w: number, h: number, d: number, o: BoxOptions = {}): ModelBox => ({
  from: [x, y, z],
  size: [w, h, d],
  tone,
  ...(o.i ? { inflate: o.i } : {}),
  ...(o.p ? { pattern: o.p } : {}),
  ...(o.t2 ? { tone2: o.t2 } : {}),
  ...(o.art ? { art: o.art } : {}),
  ...(o.pal ? { pal: o.pal } : {}),
  ...(o.open ? { open: o.open } : {}),
});

const flip = (rows: string[]) => rows.map((r) => [...r].reverse().join(''));

/** La boîte et sa symétrique par rapport au plan du milieu. */
export const M = (b: ModelBox): ModelBox[] => [
  b,
  {
    ...b,
    from: [-b.from[0] - b.size[0], b.from[1], b.from[2]],
    ...(b.art
      ? {
          art: Object.fromEntries(
            Object.entries(b.art).map(([f, rows]) => [f === 'left' ? 'right' : f === 'right' ? 'left' : f, flip(rows!)]),
          ),
        }
      : {}),
  },
];
export const MM = (...boxes: ModelBox[]) => boxes.flatMap(M);

/**
 * Dessin en pixels mis en relief (une épaisseur) : les lignes identiques sont regroupées. (x, y) est le coin haut
 * gauche vu de face, z la face avant.
 */
export function sprite(rows: string[], pal: Record<string, Tone>, x: number, y: number, z: number, depth = 1): ModelBox[] {
  const out: ModelBox[] = [];
  const runs = rows.map((r) => {
    const l: Array<[number, number]> = [];
    let s = -1;
    for (let i = 0; i <= r.length; i++) {
      const on = i < r.length && r[i] !== ' ' && r[i] !== '.';
      if (on && s < 0) s = i;
      if (!on && s >= 0) {
        l.push([s, i]);
        s = -1;
      }
    }
    return l;
  });
  const used = rows.map(() => new Set<number>());
  for (let r = 0; r < rows.length; r++)
    for (const [a, b] of runs[r]) {
      if (used[r].has(a)) continue;
      let end = r + 1;
      while (end < rows.length && runs[end].some(([c, d]) => c === a && d === b)) used[end++].add(a);
      const cut = rows.slice(r, end).map((l) => l.slice(a, b));
      const h = end - r;
      const w = b - a;
      const rep = (ch: string, n: number) => ch.repeat(n);
      out.push({
        from: [x + a, y + r, z],
        size: [w, h, depth],
        tone: pal[cut[0][0]],
        pal,
        art: {
          front: cut,
          back: flip(cut),
          right: cut.map((l) => rep(l[0], depth)),
          left: cut.map((l) => rep(l[w - 1], depth)),
          top: Array.from({ length: depth }, () => cut[0]),
          bottom: Array.from({ length: depth }, () => cut[h - 1]),
        },
      });
    }
  return out;
}

/** Miroir d'un ensemble de boîtes (sans garder l'original). */
export const mirrored = (boxes: ModelBox[]) => boxes.map((b) => M(b)[1]);

// ------------------------------------------------------------------ placement des textures

export interface PackedModel {
  size: [number, number];
  /** zone de texture de chaque boîte, groupe par groupe */
  uv: Array<Array<[number, number]>>;
  /** une entrée par zone à peindre */
  regions: Array<{ box: ModelBox; u: number; v: number }>;
}

const packs = new WeakMap<ModelDef, PackedModel>();

/** Range les zones de texture dans la plus petite image possible (largeur et hauteur en puissances de deux). */
export function packModel(m: ModelDef): PackedModel {
  const hit = packs.get(m);
  if (hit) return hit;
  const keyOf = (b: ModelBox) => JSON.stringify([b.size, b.tone, b.pattern, b.tone2, b.art, b.pal, b.open]);
  const uniq = new Map<string, ModelBox>();
  for (const g of m.groups) for (const b of g.boxes) if (!uniq.has(keyOf(b))) uniq.set(keyOf(b), b);
  const list = [...uniq].map(([key, box]) => ({ key, box, w: 2 * (box.size[0] + box.size[2]), h: box.size[1] + box.size[2] })).sort((a, b) => b.h - a.h || b.w - a.w);
  const widest = Math.max(1, ...list.map((l) => l.w));
  for (let W = Math.max(16, 2 ** Math.ceil(Math.log2(widest))); ; W *= 2) {
    const at = new Map<string, [number, number]>();
    let x = 0;
    let y = 0;
    let row = 0;
    for (const l of list) {
      if (x + l.w > W) {
        x = 0;
        y += row;
        row = 0;
      }
      at.set(l.key, [x, y]);
      x += l.w;
      row = Math.max(row, l.h);
    }
    const H = Math.max(16, 2 ** Math.ceil(Math.log2(Math.max(1, y + row))));
    if (H > W * 2 && W < 256) continue;
    const pack: PackedModel = {
      size: [W, H],
      uv: m.groups.map((g) => g.boxes.map((b) => at.get(keyOf(b))!)),
      regions: list.map((l) => ({ box: l.box, u: at.get(l.key)![0], v: at.get(l.key)![1] })),
    };
    packs.set(m, pack);
    return pack;
  }
}

/** Groupes affichés (aperçu et jeu) d'un modèle ; `lift` décale le tout vers le haut (auréole sur un chapeau). */
export function modelGroups(m: ModelDef, texture: TextureKey, lift = 0): CosmeticGroup[] {
  const pack = packModel(m);
  return m.groups.map((g, i) => {
    const p = g.pivot || [0, 0, 0];
    return {
      id: `${texture}_${i}`,
      attach: m.attach,
      texture,
      size: pack.size,
      pivot: [p[0], p[1] - lift, p[2]],
      ...(g.rot ? { rotation: g.rot } : {}),
      ...(g.scale ? { scale: g.scale } : {}),
      ...(g.anim ? { anim: g.anim } : {}),
      ...(g.glow ? { glow: true } : {}),
      ...(m.hideWith ? { hideWith: m.hideWith } : {}),
      boxes: g.boxes.map((b, k): CosmeticBox => ({ uv: pack.uv[i][k], from: b.from, size: b.size, ...(b.inflate ? { inflate: b.inflate } : {}) })),
    };
  });
}

/** Point le plus haut d'un modèle (y négatif : vers le haut), pour poser une auréole au-dessus. */
export function modelTop(m: ModelDef): number {
  let top = 0;
  for (const g of m.groups) for (const b of g.boxes) top = Math.min(top, (g.pivot?.[1] || 0) + (b.from[1] - (b.inflate || 0)) * (g.scale || 1));
  return top;
}
