// Objets réservés à un rôle Lithavo : cinq pour les partenaires (or, le « L » doré) et cinq pour les bêta-testeurs
// (vert, l'atelier de test). Ils ne s'achètent pas : le launcher les débloque quand l'API confirme le rôle, et l'API
// retire de la tenue publiée ceux que le joueur n'a pas le droit de porter. Toutes ces formes sont originales.
import { B, M, MM, sprite, type ModelBox, type ModelDef, type ModelGroup } from '../models';
import type { CosmeticAnim, Vec3 } from '../cosmetics';

// ------------------------------------------------------------------ petits outils (mêmes repères que les autres objets)

const RING = (tone: string, r: number, o: Parameters<typeof B>[7] = {}): ModelBox[] => [
  B(tone, -r, -0.5, -r, 2 * r, 1, 1, o),
  B(tone, -r, -0.5, r - 1, 2 * r, 1, 1, o),
  B(tone, -r, -0.5, 1 - r, 1, 1, 2 * r - 2, o),
  B(tone, r - 1, -0.5, 1 - r, 1, 1, 2 * r - 2, o),
];
const around = (n: number, r: number, make: (x: number, z: number, i: number) => ModelBox[]) =>
  Array.from({ length: n }, (_, i) => make(Math.round(Math.cos((i / n) * 2 * Math.PI) * r * 100) / 100, Math.round(Math.sin((i / n) * 2 * Math.PI) * r * 100) / 100, i)).flat();

/** compagnon : flotte près de l'épaule droite, comme les autres */
const AT: Vec3 = [-10.5, -3.5, 4];
const pet = (parts: Array<{ at?: Vec3; rot?: Vec3; anim?: CosmeticAnim; glow?: boolean; boxes: ModelBox[] }>, scale: number, float: { amp: number; period: number }): ModelDef => ({
  attach: 'body',
  groups: parts.map(
    ({ at = [0, 0, 0], anim, ...g }): ModelGroup => ({ pivot: [AT[0] + at[0] * scale, AT[1] + at[1] * scale, AT[2] + at[2] * scale], scale, anim: { bob: float, ...anim }, ...g }),
  ),
  view: { yaw: 24, pitch: -10 },
});
const back = (groups: ModelGroup[]): ModelDef => ({ attach: 'body', hideWith: 'chest', groups, view: { yaw: 152, pitch: -10 } });
const FACE_VIEW = { yaw: 28, pitch: -8 };

/** Le « L » de Lithavo en relief : jambage, pied, et l'éclat du haut. */
const L_ROWS = ['y.', 'aa', 'aa', 'aa', 'aa', 'aa', 'aaaaa', 'ddddd'];

// ------------------------------------------------------------------ partenaires : l'or du « L »

export const PARTNER_MODELS: Record<string, ModelDef> = {
  /** auréole d'or où quatre « L » montent la garde */
  'halo:partenaire': {
    attach: 'head',
    view: { yaw: -20, pitch: -30 },
    groups: [
      {
        pivot: [0, -11, 0],
        glow: true,
        anim: { spin: { period: 12 }, bob: { amp: 0.4, period: 3.2 } },
        boxes: [...RING('a', 5, { i: -0.1, p: 'metal' }), ...around(4, 5, (x, z) => sprite(['a.', 'a.', 'aa'], { a: 'a+35' }, x - 1, -3.5, z - 0.5))],
      },
      { pivot: [0, -11, 0], glow: true, anim: { spin: { period: -18 } }, boxes: around(8, 6.4, (x, z) => [B('glow', x - 0.5, -0.5, z - 0.5, 1, 1, 1, { i: -0.3 })]) },
    ],
  },
  /** un « L » d'or qui flotte et tourne sur lui-même, des éclats autour */
  'companion:partenaire': pet(
    [
      {
        anim: { spin: { period: 7 } },
        boxes: [
          B('a+30', -2, -6, -1, 2, 1, 2, { p: 'gem' }),
          B('a', -2, -5, -1, 2, 7, 2, { p: 'gem' }),
          B('a-8', 0, 0, -1, 4, 2, 2, { p: 'gem' }),
          B('a-30', -2, 2, -1, 6, 1, 2, { i: -0.2 }),
          B('white', -1.6, -6.6, -0.6, 1, 1, 1, { i: -0.25 }),
        ],
      },
      { glow: true, anim: { spin: { period: -4 } }, boxes: around(3, 4.6, (x, z) => [B('glow', x - 0.5, -1, z - 0.5, 1, 1, 1, { i: -0.3 })]) },
    ],
    0.72,
    { amp: 1, period: 2.8 },
  ),
  /** étendard de partenaire : hampe d'or, bannière sombre frappée du « L » */
  'back:partenaire': back([
    { boxes: [B('#3a2a1c', -0.5, -13, 2.6, 1, 22, 1, { p: 'wood', i: 0.05 }), B('a', -1, -15, 2.1, 2, 2, 2, { i: 0.1, p: 'metal' }), B('a-10', -4.5, -12, 2.6, 9, 1, 1, { p: 'metal' })] },
    {
      pivot: [0, -11, 3.6],
      anim: { sway: { axis: 'x', amp: 4, period: 2.8 } },
      boxes: [
        B('#241a2e', -4, 0, 0, 8, 12, 1, {
          i: -0.1,
          open: ['bottom', 'left', 'right'],
          art: {
            back: ['aaaaaaaa', 'a......a', 'a.y....a', 'a.la...a', 'a.la...a', 'a.la...a', 'a.la...a', 'a.laaaaa', 'a.ddddda', 'a......a', '.a....a.', '..aaaa..'],
            front: ['aaaaaaaa', 'a......a', 'a....y.a', 'a...al.a', 'a...al.a', 'a...al.a', 'a...al.a', 'aaaaaal.', 'addddd.a', 'a......a', '.a....a.', '..aaaa..'],
          },
          pal: { a: 'a', l: 'a+30', d: 'a-30', y: '#fff3c9' },
        }),
      ],
    },
  ]),
};

// ------------------------------------------------------------------ bêta-testeurs : l'atelier de test

const BETA = ['.aa..', 'a..a.', 'a..a.', 'aaa..', 'a..a.', 'a..a.', 'aaa..', 'a....'];

export const BETA_MODELS: Record<string, ModelDef> = {
  /** casquette d'atelier, visière relevée, « β » brodé et petite lampe témoin */
  'hat:beta': {
    attach: 'head',
    hideWith: 'helmet',
    groups: [
      {
        boxes: [
          B('a', -4, -10, -4, 8, 4, 8, { i: 0.65, art: { front: ['..wwww..', '..w..w..', '..www...', '..w.....'] }, pal: { w: 'white' } }),
          B('dark', -4, -7, -9, 8, 1, 5, { i: 0.25 }),
          B('iron', 3.4, -10.6, -1, 1, 2, 2, { i: 0.1 }),
        ],
      },
      { pivot: [4.6, -10.2, 0], glow: true, anim: { bob: { amp: 0.15, period: 1.2 } }, boxes: [B('#5dffb0', -0.4, -0.5, -0.5, 1, 1, 1, { i: 0.05 })] },
    ],
  },
  /** visière de diagnostic : un trait de balayage lumineux passe devant les yeux */
  'face:beta': {
    attach: 'head',
    hideWith: 'helmet',
    view: FACE_VIEW,
    groups: [
      { boxes: [B('dark', -4, -6.6, -5.2, 8, 3, 1, { i: 0.4, art: { front: ['k.kkkk.k', 'k......k', 'kkkkkkkk'] }, pal: { k: 'black' } }), ...M(B('dark', -4.95, -5.8, -4.6, 1, 1, 6, { i: -0.2 }))] },
      { glow: true, anim: { flap: { amp: 20, period: 1.6, dir: 1 } }, pivot: [0, -5.1, 0], boxes: [B('a', -3.5, -0.5, -6.1, 7, 1, 1, { p: 'flat', i: -0.3 })] },
    ],
  },
  /** « bogue », petit robot scarabée qui traque les bugs : antennes, yeux lumineux, élytres qui s'entrouvrent */
  'companion:beta': pet(
    [
      {
        boxes: [
          B('dark', -2.5, -2, -3, 5, 3, 6, { p: 'metal' }),
          B('a', -2, -4, -4.5, 4, 3, 3, { p: 'metal', art: { front: ['....', 'g..g', '.kk.'] }, pal: { g: '#5dffb0', k: 'black' } }),
          ...MM(B('iron', -2.9, 1, -2.4, 1, 1, 1), B('iron', -2.9, 1, 0.2, 1, 1, 1), B('iron', -2.9, 1, 2.6, 1, 1, 1)),
          ...MM(B('iron', -1.8, -6.6, -4.5, 1, 3, 1, { i: -0.2 })),
        ],
      },
      { at: [-1.3, -6.9, -4.2], glow: true, boxes: [B('#5dffb0', -0.5, -0.5, -0.5, 1, 1, 1, { i: -0.1 })] },
      { at: [1.3, -6.9, -4.2], glow: true, boxes: [B('#5dffb0', -0.5, -0.5, -0.5, 1, 1, 1, { i: -0.1 })] },
      { at: [-0.2, -2.2, -2.6], rot: [0, 0, 6], anim: { sway: { axis: 'z', amp: 10, period: 2.4 } }, boxes: [B('a', -3, -0.6, 0, 3, 1, 6, { p: 'gem', i: -0.15 })] },
      { at: [0.2, -2.2, -2.6], rot: [0, 0, -6], anim: { sway: { axis: 'z', amp: 10, period: 2.4, phase: 0.5 } }, boxes: [B('a', 0, -0.6, 0, 3, 1, 6, { p: 'gem', i: -0.15 })] },
    ],
    0.7,
    { amp: 0.9, period: 2 },
  ),
  /** sac de diagnostic : écran qui affiche une courbe, antenne à témoin clignotant */
  'back:beta': back([
    {
      boxes: [
        B('dark', -4, -11, 2, 8, 10, 3, { p: 'metal' }),
        B('black', -3, -10, 4.6, 6, 4, 1, { art: { back: ['......', '.g..g.', 'g.gg.g', '......'] }, pal: { g: '#5dffb0' } }),
        B('a', -3, -5, 4.6, 6, 3, 1, { art: { back: ['k.k.k.', '......', 'kkkkkk'] }, pal: { k: 'a-35' } }),
        B('iron', 2.4, -16, 3, 1, 5, 1, { i: -0.1 }),
        ...M(B('a-25', -3.6, -11.6, 0.4, 1, 10, 2, { i: -0.1 })),
      ],
    },
    { pivot: [2.9, -16.6, 3.5], glow: true, anim: { bob: { amp: 0.2, period: 0.9 } }, boxes: [B('#5dffb0', -0.5, -0.5, -0.5, 1, 1, 1, { i: 0.1 })] },
  ]),
};

export { BETA as BETA_GLYPH, L_ROWS };
