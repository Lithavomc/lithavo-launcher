// Motifs peints des objets réservés aux rôles (voir shared/items/exclusifs.ts) : capes et ailes. Même principe que
// capes.ts et les ailes de cosmetics.ts : tout est calculé à partir des deux couleurs, sans image externe.
import { BLACK, WHITE, grain, hex, mix, noise, type RGB } from './paint';

type Painter = (x: number, y: number, a: RGB, b: RGB) => RGB;
type WingPainter = (s: number, t: number, base: RGB) => RGB | null;

const GLINT: RGB = [255, 243, 201];

/** Dessin 10 × 16 : a, l (a éclaircie), d (a assombrie), y (éclat), g (bordure), sinon le fond. */
function art(rows: string[], bg: Painter): Painter {
  return (x, y, a, b) => {
    switch (rows[y]?.[x]) {
      case 'a':
        return a;
      case 'l':
        return mix(a, WHITE, 0.4);
      case 'd':
        return mix(a, BLACK, 0.35);
      case 'y':
        return GLINT;
      case 'g':
        return mix(a, WHITE, 0.12 + 0.25 * Math.max(0, Math.sin((x + y) * 0.7)));
      default:
        return bg(x, y, a, b);
    }
  };
}

export const EXCLUSIVE_CAPES: Record<string, Painter> = {
  /** partenaire : pierre sombre cerclée d'or, le « L » doré au centre, un reflet qui la traverse en biais */
  partenaire: art(
    ['gggggggggg', 'g........g', 'g........g', 'g..y.....g', 'g..la....g', 'g..la....g', 'g..la....g', 'g..la....g', 'g..la....g', 'g..la....g', 'g..laaaa.g', 'g..ddddd.g', 'g........g', 'g........g', 'g........g', 'gggggggggg'],
    (x, y, a, b) => {
      const sheen = Math.max(0, 1 - Math.abs(x - y * 0.6 - 1.5) / 2.2);
      return grain(mix(mix(b, BLACK, 0.15 + y / 50), a, sheen * 0.16), x, y, 4, 41);
    },
  ),
  /** bêta : carte électronique, pistes et soudures, le « β » au milieu */
  beta: (() => {
    const glyph = ['.aa..', 'a..a.', 'a..a.', 'aaa..', 'a..a.', 'a..a.', 'aaa..', 'a....'];
    const trace = (x: number, y: number) =>
      (y === 2 && x > 0 && x < 8) || (x === 8 && y > 1 && y < 13) || (y === 13 && x > 1 && x < 9) || (x === 1 && y > 3 && y < 14) || (y === 14 && x > 4 && x < 8);
    const via = (x: number, y: number) => (x === 1 && y === 3) || (x === 8 && y === 13) || (x === 7 && y === 2) || (x === 5 && y === 14);
    return (x: number, y: number, a: RGB, b: RGB): RGB => {
      const gx = x - 3;
      const gy = y - 4;
      if (gx >= 0 && gx < 5 && gy >= 0 && gy < 8 && glyph[gy][gx] === 'a') return mix(a, WHITE, 0.25);
      if (via(x, y)) return mix(a, WHITE, 0.55);
      if (trace(x, y)) return mix(a, BLACK, 0.15);
      const board = mix(b, a, 0.08 + 0.05 * noise(x, y, 17));
      return grain(mix(board, BLACK, y / 70), x, y, 3, 29);
    };
  })(),
};

export const EXCLUSIVE_WINGS: Record<string, WingPainter> = {
  /** partenaire : trois rangs de plumes d'or, liseré clair au bord d'attaque, pointes assombries */
  partenaire: (s, t, base) => {
    const arch = 0.18 - 0.15 * Math.sin(s * 2.7);
    if (t < arch) return null;
    if (t < arch + 0.05) return GLINT;
    const feather = Math.abs(Math.sin(s * 7 * Math.PI));
    for (const [len, k] of [[0.3, 0.45], [0.56, 0.22], [0.9, 0]] as const) {
      const bottom = arch + len * (1 - s * 0.42) * (0.84 + 0.16 * feather);
      if (t < bottom) {
        const edge = bottom - t < 0.05;
        const c = mix(base, WHITE, k + 0.12 * (1 - s));
        return edge ? mix(base, BLACK, 0.3) : feather < 0.12 ? mix(c, BLACK, 0.18) : c;
      }
    }
    return null;
  },
};

/** couleurs d'origine des objets réservés, pour la vignette et l'essai */
export const GOLD = hex('#e8b84a');
