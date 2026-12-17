// « Face de pierre » : la matière graphique de Lithavo. Un maillage de facettes sombres dont certaines s'allument des
// reflets de la labradorite (turquoise, azur, iris, rare éclat doré). Entièrement calculé, donc sans image externe :
// bandeaux de l'interface, bannières, installateur, fond de la fenêtre superposée.
type RGB = [number, number, number];

const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * Math.max(0, Math.min(1, t))) as RGB;
const css = (c: RGB) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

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

export interface FacetOptions {
  width: number;
  height: number;
  seed?: number;
  /** taille moyenne d'une facette, en pixels */
  cell?: number;
  /** couleurs du reflet, du départ à la fin de la veine */
  colors?: readonly string[];
  base?: string;
  /** position de la veine lumineuse (0 à gauche, 1 à droite), son inclinaison et sa largeur */
  vein?: number;
  slope?: number;
  spread?: number;
  /** intensité globale du reflet */
  glow?: number;
  /** part de facettes dorées dans la veine */
  gold?: number;
  light?: boolean;
}

/** Polygones SVG de la face de pierre (sans balise <svg>). */
export function facetPolygons(o: FacetOptions): string {
  const { width: W, height: H, seed = 7, cell = 92, colors = ['#36e2cf', '#3f9bff', '#7a5cff'], vein = 0.72, slope = 0.28, spread = 0.3, glow = 1, gold = 0.035, light = false } = o;
  const base = hex(o.base || (light ? '#e7ecf4' : '#0c111b'));
  const dark = light ? hex('#ffffff') : hex('#06080d');
  const hi = light ? hex('#d3dcea') : hex('#1c2638');
  const rand = rng(seed);
  const cols = Math.ceil(W / cell) + 2;
  const rows = Math.ceil(H / (cell * 0.86)) + 2;
  const P: Array<Array<[number, number]>> = [];
  for (let j = 0; j <= rows; j++) {
    P.push([]);
    for (let i = 0; i <= cols; i++) {
      const x = (i - 0.5 + (j % 2 ? 0.5 : 0) + (rand() - 0.5) * 0.72) * cell - cell * 0.3;
      const y = (j - 0.5 + (rand() - 0.5) * 0.66) * cell * 0.86;
      P[j].push([x, y]);
    }
  }
  const pal = colors.map(hex);
  const hue = (t: number): RGB => {
    const u = Math.max(0, Math.min(0.9999, t)) * (pal.length - 1);
    const k = Math.floor(u);
    return mix(pal[k], pal[k + 1], u - k);
  };
  let out = '';
  const tri = (a: [number, number], b: [number, number], c: [number, number]) => {
    const cx = (a[0] + b[0] + c[0]) / 3 / W;
    const cy = (a[1] + b[1] + c[1]) / 3 / H;
    // orientation simulée de la facette : la plupart restent sombres, quelques-unes accrochent la lumière
    const tilt = rand();
    const d = Math.abs(cx - (vein + (cy - 0.5) * -slope)) / spread;
    const near = Math.max(0, 1 - d * d);
    const lit = near * (0.12 + 0.88 * Math.pow(tilt, 2.1)) * glow;
    let col = mix(mix(base, dark, 0.25 + cy * 0.45), hi, rand() * 0.55 * (1 - cy * 0.5));
    col = mix(col, hue(cy * 0.75 + (cx - vein) * 1.1 + 0.25 + (rand() - 0.5) * 0.25), lit * (light ? 0.55 : 0.92));
    if (tilt > 0.94 && near > 0.4) col = mix(col, [214, 255, 250], 0.22);
    if (rand() < gold * near) col = mix(hex('#ffc56b'), col, 0.12);
    const f = css(col);
    const p = [a, b, c].map(([x, y]) => `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`).join(' ');
    out += `<polygon points="${p}" fill="${f}" stroke="${f}" stroke-width=".8"/>`;
  };
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const a = P[j][i];
      const b = P[j][i + 1];
      const c = P[j + 1][i];
      const d = P[j + 1][i + 1];
      if (j % 2) {
        tri(a, b, d);
        tri(a, d, c);
      } else {
        tri(a, b, c);
        tri(b, d, c);
      }
    }
  return out;
}

export function facetSvg(o: FacetOptions): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.height}" viewBox="0 0 ${o.width} ${o.height}" preserveAspectRatio="xMidYMid slice">${facetPolygons(o)}</svg>`;
}

/** Même dessin en adresse data: (fonds CSS). */
export const facetUrl = (o: FacetOptions) => `data:image/svg+xml,${encodeURIComponent(facetSvg(o))}`;
