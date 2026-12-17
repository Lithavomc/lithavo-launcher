// Logo de Lithavo : un « L » gravé dans la pierre. Deux cristaux taillés en biseau se rejoignent à l'angle : l'un pointe
// vers le haut (le jambage), l'autre vers la droite (le pied). Les facettes prennent les reflets de la labradorite,
// une pierre sombre qui s'illumine en turquoise, azur et iris selon l'angle, avec un éclat doré à la pointe.
// Source unique du logo : interface (LogoMark), icône de l'application et bannières (scripts/make-icon.cjs),
// icône du pack d'écran titre et badge des joueurs en jeu (main/menu/pack.ts, main/badge.ts).

export type Pt = [number, number];
export type LogoPalette = 'color' | 'light' | 'ink';

/** Grille de dessin du logo : 64 × 64. */
export const LOGO_GRID = 64;

export interface LogoFacet {
  id: string;
  pts: Pt[];
  /** dégradé : départ et arrivée (grille), puis couleurs */
  from: Pt;
  to: Pt;
  colors: [string, string];
}

/** Facettes de la pierre, dans l'ordre de dessin. */
export const LOGO_FACETS: LogoFacet[] = [
  { id: 'a', pts: [[21, 3], [11, 15], [11, 59], [21, 49]], from: [11, 12], to: [19, 59], colors: ['#c9fff3', '#2cc9c4'] },
  { id: 'b', pts: [[21, 3], [31, 15], [31, 39], [21, 49]], from: [26, 6], to: [26, 49], colors: ['#23b7c9', '#1f57c9'] },
  { id: 'c', pts: [[21, 49], [31, 39], [49, 39], [61, 49]], from: [24, 42], to: [60, 48], colors: ['#79ecff', '#5b86ff'] },
  { id: 'd', pts: [[21, 49], [61, 49], [49, 59], [11, 59]], from: [14, 58], to: [60, 50], colors: ['#2a4fd6', '#6a3fd8'] },
];
/** Éclat doré à la pointe du jambage. */
export const LOGO_GLINT: { pts: Pt[]; color: string } = { pts: [[21, 3], [31, 15], [21, 19]], color: '#ffc56b' };
/** Contour extérieur du L. */
export const LOGO_OUTLINE: Pt[] = [[21, 3], [31, 15], [31, 39], [49, 39], [61, 49], [49, 59], [11, 59], [11, 15]];
/** Reflet de taille (trait clair) sur l'arête centrale. */
const RIDGE: Pt[] = [[21, 3], [21, 49], [61, 49]];

/** Dégradé signature (bannières, interface). */
export const FLASH = ['#36e2cf', '#3f9bff', '#7a5cff'] as const;
export const INK = '#0a0d14';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Place la grille du logo dans la boîte (centrée sur le contour réel, sans déformation). */
export function logoProjection(box: Box) {
  const xs = LOGO_OUTLINE.map((p) => p[0]);
  const ys = LOGO_OUTLINE.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const w = Math.max(...xs) - minX;
  const h = Math.max(...ys) - minY;
  const s = Math.min(box.w / w, box.h / h);
  const ox = box.x + (box.w - w * s) / 2 - minX * s;
  const oy = box.y + (box.h - h * s) / 2 - minY * s;
  const project = ([x, y]: Pt): Pt => [ox + x * s, oy + y * s];
  return { s, project };
}

/** Éléments SVG du logo (sans balise <svg>) dans la boîte ; `id` préfixe les dégradés (unique par page). */
export function logoElements(box: Box, palette: LogoPalette = 'color', id = 'lv'): string {
  const { s, project } = logoProjection(box);
  const pts = (list: Pt[]) => list.map((p) => project(p).map(r2).join(',')).join(' ');
  if (palette !== 'color') {
    // une seule teinte (blanc sur fond coloré, encre sur fond clair) : les facettes restent lisibles par leur opacité
    const c = palette === 'light' ? '#ffffff' : INK;
    const op = [1, 0.62, 0.82, 0.5];
    return LOGO_FACETS.map((f, i) => `<polygon points="${pts(f.pts)}" fill="${c}" fill-opacity="${op[i]}"/>`).join('');
  }
  const grads = LOGO_FACETS.map((f) => {
    const [x1, y1] = project(f.from).map(r2);
    const [x2, y2] = project(f.to).map(r2);
    return `<linearGradient id="${id}-${f.id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${f.colors[0]}"/><stop offset="1" stop-color="${f.colors[1]}"/></linearGradient>`;
  }).join('');
  // un trait de la même couleur ferme les jours d'anticrénelage entre deux facettes voisines
  const faces = LOGO_FACETS.map((f) => `<polygon points="${pts(f.pts)}" fill="url(#${id}-${f.id})" stroke="url(#${id}-${f.id})" stroke-width="${r2(s * 0.25)}" stroke-linejoin="round"/>`).join('');
  const glint = `<polygon points="${pts(LOGO_GLINT.pts)}" fill="${LOGO_GLINT.color}"/>`;
  const ridge = `<polyline points="${pts(RIDGE)}" fill="none" stroke="#ffffff" stroke-opacity=".5" stroke-width="${r2(s * 0.7)}" stroke-linejoin="round" stroke-linecap="round"/>`;
  return `<defs>${grads}</defs>${faces}${glint}${ridge}`;
}

/** Logo seul, fond transparent. */
export function logoSvg(size = 64, palette: LogoPalette = 'color', id = 'lv'): string {
  const pad = size * 0.04;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Lithavo">${logoElements({ x: pad, y: pad, w: size - 2 * pad, h: size - 2 * pad }, palette, id)}</svg>`;
}

/** Tuile de l'icône : carré aux coins taillés en facettes, comme une pierre de dessus. */
function tilePath(x: number, y: number, w: number, cut: number) {
  const a = x + cut;
  const b = x + w - cut;
  const c = y + cut;
  const d = y + w - cut;
  return `M${r2(a)} ${r2(y)}H${r2(b)}L${r2(x + w)} ${r2(c)}V${r2(d)}L${r2(b)} ${r2(y + w)}H${r2(a)}L${r2(x)} ${r2(d)}V${r2(c)}Z`;
}

/** Icône de l'application : pierre sombre aux coins taillés, reflet de labradorite, logo coloré. */
export function appIconSvg(size = 512, id = 'ic'): string {
  const k = size / 512;
  const n = (v: number) => r2(v * k);
  const tile = tilePath(n(14), n(14), n(484), n(70));
  const rim = tilePath(n(19), n(19), n(474), n(67.5));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Lithavo">
  <defs>
    <linearGradient id="${id}-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1b2638"/><stop offset=".55" stop-color="#0d121d"/><stop offset="1" stop-color="#080a11"/></linearGradient>
    <radialGradient id="${id}-g1" cx=".28" cy=".2" r=".62"><stop offset="0" stop-color="#2fd6c6" stop-opacity=".34"/><stop offset="1" stop-color="#2fd6c6" stop-opacity="0"/></radialGradient>
    <radialGradient id="${id}-g2" cx=".86" cy=".9" r=".62"><stop offset="0" stop-color="#6d4dff" stop-opacity=".42"/><stop offset="1" stop-color="#6d4dff" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}-rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8ff5e6" stop-opacity=".75"/><stop offset=".45" stop-color="#ffffff" stop-opacity=".08"/><stop offset="1" stop-color="#9a82ff" stop-opacity=".55"/></linearGradient>
  </defs>
  <g stroke-linejoin="round"><path d="${tile}" fill="url(#${id}-bg)" stroke="#0b0f18" stroke-width="${n(22)}"/><path d="${tile}" fill="url(#${id}-bg)"/></g>
  <path d="${tile}" fill="url(#${id}-g1)"/><path d="${tile}" fill="url(#${id}-g2)"/>
  <path d="${rim}" fill="none" stroke="url(#${id}-rim)" stroke-width="${n(7)}" stroke-linejoin="round"/>
  ${logoElements({ x: n(98), y: n(74), w: n(322), h: n(364) }, 'color', `${id}-m`)}
</svg>`;
}

// ------------------------------------------------------------------ nom dessiné

/**
 * « LITHAVO » taillé dans la même pierre que le logo : lettres droites de 72 de haut, traits de 15, extrémités en
 * biseau ; le A n'a pas de barre (il répond au V). Chaque lettre est une liste de polygones.
 */
const T = 15;
const WORD: Array<{ w: number; polys: Pt[][] }> = [
  { w: 46, polys: [[[0, 8], [T, 0], [T, 72 - T], [46, 72 - T], [38, 72], [0, 72]]] },
  { w: T, polys: [[[0, 8], [T, 0], [T, 64], [0, 72]]] },
  { w: 56, polys: [[[8, 0], [56, 0], [48, T], [35.5, T], [35.5, 64], [20.5, 72], [20.5, T], [0, T]]] },
  { w: 56, polys: [[[0, 8], [T, 0], [T, 28.5], [41, 28.5], [41, 8], [56, 0], [56, 64], [41, 72], [41, 43.5], [T, 43.5], [T, 64], [0, 72]]] },
  { w: 66, polys: [[[25, 0], [41, 0], [66, 72], [49.5, 72], [33, 22], [16.5, 72], [0, 72]]] },
  { w: 66, polys: [[[0, 0], [16.5, 0], [33, 50], [49.5, 0], [66, 0], [41, 72], [25, 72]]] },
  { w: 62, polys: [[[16, 0], [46, 0], [62, 16], [62, 56], [46, 72], [16, 72], [0, 56], [0, 16]]] },
];
/** Creux du O (dessiné en évidement). */
const O_HOLE: Pt[] = [[22, T], [T, 22], [T, 50], [22, 72 - T], [40, 72 - T], [47, 50], [47, 22], [40, T]];
/** espace après chaque lettre (A et V se rapprochent) */
const GAPS = [13, 15, 13, 12, -6, 9, 0];

export const WORDMARK_WIDTH = WORD.reduce((a, l, i) => a + l.w + GAPS[i], 0);
export const WORDMARK_HEIGHT = 72;

/** Tracé du nom (hauteur 72, origine en haut à gauche). */
export function wordmarkPath(): string {
  let x = 0;
  let d = '';
  WORD.forEach((l, i) => {
    for (const p of l.polys) d += `M${p.map(([a, b]) => `${r2(a + x)} ${r2(b)}`).join('L')}Z`;
    if (i === WORD.length - 1) d += `M${O_HOLE.map(([a, b]) => `${r2(a + x)} ${r2(b)}`).join('L')}Z`;
    x += l.w + GAPS[i];
  });
  return d;
}

/** Nom seul, à la hauteur voulue ; `fill` : couleur ou url(#dégradé). */
export function wordmarkSvg(height = 24, fill = 'currentColor'): string {
  const w = r2((WORDMARK_WIDTH / WORDMARK_HEIGHT) * height);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${height}" viewBox="0 0 ${WORDMARK_WIDTH} ${WORDMARK_HEIGHT}" role="img" aria-label="Lithavo"><path d="${wordmarkPath()}" fill="${fill}" fill-rule="evenodd"/></svg>`;
}

// ------------------------------------------------------------------ version pixel (badge des joueurs en jeu)

/** Le logo en 9 × 9 pixels : a–d = facettes, g = éclat, espace = vide. Même dessin dans l'interface et en jeu. */
export const LOGO_PIXELS = [
  '  g      ',
  ' agb     ',
  ' aab     ',
  ' aab     ',
  ' aab     ',
  ' aabccc  ',
  ' aaccccc ',
  ' ddddddd ',
  ' dddddd  ',
];
export const LOGO_PIXEL_COLORS: Record<string, string> = { a: '#7ff3e2', b: '#2a8fd8', c: '#74c4ff', d: '#5a50dc', g: '#ffc56b' };
