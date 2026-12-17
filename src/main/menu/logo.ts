// Logo « LITHAVO » optionnel pour l'écran titre, dessiné en pixel art (lettres en blocs avec relief, teinte
// d'accent). Deux formats de texture selon la version du jeu :
//  - 1.20 et plus : minecraft.png 256×64 (zone affichée 256×44) + edition.png 128×16 ;
//  - avant : minecraft.png 256×256, logo en deux moitiés de 155×44 (lignes 0 et 45), affiché sur 274 de large.
// Les textures sont produites en double résolution (le jeu met à l'échelle selon la taille de la texture).
import { createImage, encodePNG, type Image } from './png';

type RGB = [number, number, number];

// Lettres de 7 lignes ; largeur propre à chaque lettre (le I est plus étroit), une colonne d'espacement.
const GLYPHS: Record<string, string[]> = {
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  I: ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  V: ['#...#', '#...#', '#...#', '#...#', '.#.#.', '.#.#.', '..#..'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
};

const WORD = 'LITHAVO';
/** colonne de départ de chaque lettre */
const OFFSETS = [...WORD].reduce<number[]>((acc, ch, i) => (acc.push(i ? acc[i - 1] + GLYPHS[WORD[i - 1]][0].length + 1 : 0), acc), []);
const COLS = OFFSETS[OFFSETS.length - 1] + GLYPHS[WORD[WORD.length - 1]][0].length;
const ROWS = 7;
/** taille d'un bloc de lettre, en unités du logo (le logo d'origine fait 44 unités de haut) */
const BLOCK = 6;
const DEPTH = 1;
/** pixels de texture par unité */
const SCALE = 2;

function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const n = m ? parseInt(m[1], 16) : 0x2fd9c7;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as RGB;
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

function mask(): boolean[][] {
  const m: boolean[][] = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  [...WORD].forEach((ch, i) => GLYPHS[ch].forEach((row, y) => [...row].forEach((c, x) => (m[y][OFFSETS[i] + x] = c === '#'))));
  return m;
}

/** bruit déterministe léger (aspect « pierre taillée ») */
function noise(x: number, y: number) {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) & 255) / 255 - 0.5;
}

/** Dessine le mot dans `img` ; (ox, oy) = coin haut-gauche en unités. */
function drawWord(img: Image, ox: number, oy: number, accentHex: string) {
  const accent = hexToRgb(accentHex);
  const light = mix(accent, [255, 255, 255], 0.55);
  const side = mix(accent, [0, 0, 0], 0.5);
  const outline = mix(accent, [8, 8, 14], 0.82);
  const m = mask();
  const filled = (cx: number, cy: number) => cy >= 0 && cy < ROWS && cx >= 0 && cx < COLS && m[cy][cx];
  const put = (ux: number, uy: number, c: RGB, a = 255) => {
    // une unité = SCALE×SCALE pixels
    for (let j = 0; j < SCALE; j++)
      for (let i = 0; i < SCALE; i++) {
        const px = Math.round(ux * SCALE) + i;
        const py = Math.round(uy * SCALE) + j;
        if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
        const k = (py * img.width + px) * 4;
        img.data[k] = c[0];
        img.data[k + 1] = c[1];
        img.data[k + 2] = c[2];
        img.data[k + 3] = a;
      }
  };
  const W = COLS * BLOCK;
  const H = ROWS * BLOCK;
  // 1) contour sombre (lettres épaissies d'une unité, relief compris)
  for (let uy = -1; uy < H + DEPTH + 1; uy++)
    for (let ux = -1; ux < W + 1; ux++) {
      let hit = false;
      for (let dy = -1; dy <= 1 + DEPTH && !hit; dy++)
        for (let dx = -1; dx <= 1 && !hit; dx++) {
          const sx = ux + dx;
          const sy = uy - dy;
          if (sx >= 0 && sy >= 0 && filled(Math.floor(sx / BLOCK), Math.floor(sy / BLOCK))) hit = true;
        }
      if (hit) put(ox + ux, oy + uy, outline);
    }
  // 2) relief (tranche visible sous les lettres)
  for (let d = DEPTH; d >= 1; d--)
    for (let uy = 0; uy < H; uy++)
      for (let ux = 0; ux < W; ux++) if (filled(Math.floor(ux / BLOCK), Math.floor(uy / BLOCK))) put(ox + ux, oy + uy + d, mix(side, outline, (d - 1) / DEPTH));
  // 3) face des lettres : dégradé vertical, biseau par bloc, grain
  for (let uy = 0; uy < H; uy++)
    for (let ux = 0; ux < W; ux++) {
      const cx = Math.floor(ux / BLOCK);
      const cy = Math.floor(uy / BLOCK);
      if (!filled(cx, cy)) continue;
      let c = mix(light, accent, uy / (H - 1));
      const lx = ux % BLOCK;
      const ly = uy % BLOCK;
      if ((ly === 0 && !filled(cx, cy - 1)) || (lx === 0 && !filled(cx - 1, cy))) c = mix(c, [255, 255, 255], 0.35);
      else if ((ly === BLOCK - 1 && !filled(cx, cy + 1)) || (lx === BLOCK - 1 && !filled(cx + 1, cy))) c = mix(c, [0, 0, 0], 0.22);
      const n = noise(ux, uy) * 18;
      put(ox + ux, oy + uy, [clamp(c[0] + n), clamp(c[1] + n), clamp(c[2] + n)]);
    }
}

export interface LogoTextures {
  /** minecraft.png (et minceraft.png) au format de la version */
  logo: Buffer;
  /** edition.png transparent (1.20+), pour ne pas afficher « Java Edition » sous un autre nom */
  edition?: Buffer;
}

export function renderLogo(accentHex: string, format: 'modern' | 'legacy'): LogoTextures {
  const W = COLS * BLOCK;
  if (format === 'modern') {
    const img = createImage(256 * SCALE, 64 * SCALE);
    drawWord(img, Math.round((256 - W) / 2), 1, accentHex);
    return { logo: encodePNG(img, 9), edition: encodePNG(createImage(128 * SCALE, 16 * SCALE), 9) };
  }
  // Ancien format : on dessine le logo complet (274 unités, centré à 137) puis on le découpe en deux moitiés.
  const full = createImage(310 * SCALE, 44 * SCALE);
  drawWord(full, Math.round(137 - W / 2), 1, accentHex);
  const img = createImage(256 * SCALE, 256 * SCALE);
  const copy = (sx: number, dy: number) => {
    for (let y = 0; y < 44 * SCALE; y++) {
      const src = (y * full.width + sx * SCALE) * 4;
      full.data.copy(img.data, ((dy * SCALE + y) * img.width) * 4, src, src + 155 * SCALE * 4);
    }
  };
  copy(0, 0);
  copy(155, 45);
  return { logo: encodePNG(img, 9) };
}
