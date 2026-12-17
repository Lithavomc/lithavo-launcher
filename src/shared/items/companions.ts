// Compagnons : flottent près de l'épaule droite. Chaque modèle est centré sur l'origine de ses groupes, regard vers −z.
import { B, M, MM, sprite, type ModelBox, type ModelDef, type ModelGroup } from '../models';
import type { CosmeticAnim, Vec3 } from '../cosmetics';

const AT: Vec3 = [-10.5, -3.5, 4];
const FLOAT = { amp: 1, period: 3 };

/** Parties d'un compagnon : même flottement, pivots relatifs à son centre. */
const pet = (
  parts: Array<{ at?: Vec3; rot?: Vec3; anim?: CosmeticAnim; glow?: boolean; boxes: ModelBox[] }>,
  scale = 0.7,
  float = FLOAT,
  view?: ModelDef['view'],
): ModelDef => ({
  attach: 'body',
  groups: parts.map(
    ({ at = [0, 0, 0], anim, ...g }): ModelGroup => ({
      pivot: [AT[0] + at[0] * scale, AT[1] + at[1] * scale, AT[2] + at[2] * scale],
      scale,
      anim: { bob: float, ...anim },
      ...g,
    }),
  ),
  ...(view ? { view } : {}),
});
const FRONT = { yaw: 24, pitch: -10 };
const flap = (period: number, amp: number, dir: 1 | -1): CosmeticAnim => ({ flap: { amp, period, dir } });
const tilt = (period: number, amp: number, phase = 0): CosmeticAnim => ({ sway: { axis: 'z', amp, period, phase } });

export const COMPANIONS: Record<string, ModelDef> = {
  dragonnet: pet(
    [
      {
        boxes: [
          B('a', -2, -1, -2, 4, 4, 6, { p: 'scales' }),
          B('cream', -1.5, 0, -2.3, 3, 3, 6),
          B('a+6', -2.5, -5, -6, 5, 4, 5, { art: { front: ['.....', 'yk.ky', '.....', '.....'] }, pal: { y: 'yellow', k: 'black' } }),
          B('a-4', -1.5, -2.6, -7.6, 3, 2, 2, { art: { front: ['k.k', '...'] }, pal: { k: 'a-45' } }),
          ...M(B('bone', -2.2, -6.8, -3, 1, 2, 1)),
          ...M(B('a-12', -2.4, 2.6, -1.4, 1, 2, 2)),
          ...M(B('a-12', -2.4, 2.6, 2, 1, 2, 2)),
          B('c', -0.5, -2, -1, 1, 1, 4),
        ],
      },
      { at: [0, 0.6, 4], anim: flap(2, 16, 1), boxes: [B('a-6', -1, -1, 0, 2, 2, 4, { p: 'scales' }), B('a-14', -0.5, -0.5, 4, 1, 1, 3), B('c', -1, -1, 6.6, 2, 2, 1)] },
      { at: [-2, -0.6, 0], rot: [0, 18, 24], anim: flap(0.9, 26, 1), boxes: sprite(['dddddd.', 'dcccccd', '.dccdcc', '..d..d.'], { d: 'a-25', c: 'c' }, -7, -1, 0) },
      { at: [2, -0.6, 0], rot: [0, -18, -24], anim: flap(0.9, 26, -1), boxes: sprite(['.dddddd', 'dcccccd', 'ccdccd.', '.d..d..'], { d: 'a-25', c: 'c' }, 0, -1, 0) },
    ],
    0.62,
    { amp: 1.2, period: 1.8 },
    FRONT,
  ),
  chouette: pet(
    [
      {
        boxes: [
          B('a', -3, -4, -2, 6, 8, 5, {
            p: 'scales',
            art: { front: ['......', 'wwwwww', 'wkwwkw', 'wwoow.', '.cccc.', 'cccccc', 'c.cc.c', '.cccc.'] },
            pal: { w: 'cream', k: 'black', o: 'orange', c: 'cream-14' },
          }),
          ...M(B('a-18', -3, -5.6, -1, 2, 2, 1)),
          ...M(B('orange', -2, 4, -2, 1, 1, 2)),
        ],
      },
      { at: [-3, -2, 1], rot: [0, 0, 8], anim: flap(1.2, 12, 1), boxes: [B('a-14', -1, 0, -1.5, 1, 5, 4, { p: 'scales' })] },
      { at: [3, -2, 1], rot: [0, 0, -8], anim: flap(1.2, 12, -1), boxes: [B('a-14', 0, 0, -1.5, 1, 5, 4, { p: 'scales' })] },
    ],
    0.75,
    FLOAT,
    FRONT,
  ),
  abeille: pet(
    [
      {
        boxes: [
          B('a', -2.5, -2, -3, 5, 4, 7, {
            art: {
              front: ['.....', 'k...k', '.....', '..k..'],
              right: ['.kk.kk.', '.kk.kk.', '.kk.kk.', '.kk.kk.'],
              left: ['.kk.kk.', '.kk.kk.', '.kk.kk.', '.kk.kk.'],
              top: ['.....', 'kkkkk', 'kkkkk', '.....', 'kkkkk', 'kkkkk', '.....'],
            },
            pal: { k: 'black' },
          }),
          B('black', -0.5, -0.5, 4, 1, 1, 1),
          ...M(B('black', -1.6, -3.6, -3.4, 1, 2, 1, { i: -0.2 })),
        ],
      },
      { at: [-1, -2, 0.5], rot: [0, 0, 28], anim: flap(0.22, 24, 1), boxes: [B('water+45', -5, 0, -1.5, 5, 1, 3, { i: -0.2 })] },
      { at: [1, -2, 0.5], rot: [0, 0, -28], anim: flap(0.22, 24, -1), boxes: [B('water+45', 0, 0, -1.5, 5, 1, 3, { i: -0.2 })] },
    ],
    0.75,
    { amp: 1.4, period: 1.6 },
    FRONT,
  ),
  fantome: pet(
    [
      {
        glow: true,
        boxes: [
          B('a', -3, -4, -2.5, 6, 6, 5, { art: { front: ['......', '.kk.kk', '.kk.kk', '......', '..kk..', '......'] }, pal: { k: 'dark' } }),
          B('a-6', -3, 2, -2.5, 6, 2, 5, { art: { sides: ['......', '. .. .'] }, open: ['top', 'bottom'] }),
          ...M(B('a-4', -4.4, -1, -1, 2, 2, 2, { i: -0.2 })),
        ],
      },
    ],
    0.8,
    { amp: 1.6, period: 3.6 },
    FRONT,
  ),
  lune: pet(
    [
      { glow: true, anim: tilt(4, 8), boxes: sprite(['..aaaa.', '.aabb..', 'aab....', 'aab....', 'aab....', 'aaab..a', '.aaaaa.', '..aaa..'], { a: 'a', b: 'a+45' }, -3.5, -4, -1, 2) },
      { at: [2.6, -2, 0], glow: true, anim: { spin: { period: 5 } }, boxes: sprite(['.s.', 'sss', '.s.'], { s: 'glow' }, -1.5, -1.5, -0.5) },
    ],
    0.85,
  ),
  planete: pet(
    [
      {
        anim: { spin: { period: 14 } },
        boxes: [B('a', -3, -2, -2, 6, 4, 4, { p: 'stripes', t2: 'a+22' }), B('a', -2, -3, -2, 4, 6, 4, { p: 'stripes', t2: 'a+22' }), B('a', -2, -2, -3, 4, 4, 6, { p: 'stripes', t2: 'a+22' })],
      },
      {
        rot: [14, 0, 18],
        anim: { spin: { period: 9 } },
        boxes: [B('c+30', -5, -0.5, -5, 10, 1, 1, { i: -0.2 }), B('c+20', -5, -0.5, 4, 10, 1, 1, { i: -0.2 }), B('c+25', -5, -0.5, -4, 1, 1, 8, { i: -0.2 }), B('c+25', 4, -0.5, -4, 1, 1, 8, { i: -0.2 })],
      },
    ],
    0.8,
  ),
  robot: pet(
    [
      {
        boxes: [
          B('a', -3, -4, -2.5, 6, 5, 5, { p: 'metal', art: { front: ['......', 'kkkkkk', 'kgkkgk', 'kkkkkk', '......'] }, pal: { k: 'black', g: '#5dffd0' } }),
          B('a-18', -2, 1.4, -1.5, 4, 3, 3, { art: { front: ['....', '.ry.', '....'] }, pal: { r: 'red', y: 'yellow' } }),
          B('iron', -0.5, -5.6, -0.5, 1, 2, 1, { i: -0.2 }),
          ...M(B('iron', -3.8, -2.6, -1, 1, 2, 2)),
        ],
      },
      { at: [0, -6.4, 0], glow: true, boxes: [B('red', -0.5, -0.5, -0.5, 1, 1, 1, { i: 0.2 })] },
      { at: [0, 4.6, 0], glow: true, boxes: [B('water', -1, -0.4, -1, 2, 2, 2, { p: 'fire', t2: 'white', i: -0.2 })] },
    ],
    0.72,
    { amp: 0.8, period: 2.2 },
    FRONT,
  ),
  chat: pet(
    [
      {
        boxes: [
          B('a', -2, 0, -1, 4, 4, 4, { p: 'fur' }),
          B('a', -2.5, -4, -3, 5, 4, 4, { art: { front: ['.....', 'g...g', '..p..', '.www.'] }, pal: { g: '#7be36b', p: 'pink', w: 'cream' } }),
          ...MM(...sprite(['a.', 'aa'], { a: 'a-8' }, -2.5, -6, -1.5)),
          ...M(B('cream', -2, 3, -2, 1, 1, 2)),
        ],
      },
      { at: [0, 3.4, 3], anim: flap(2.4, 28, 1), boxes: [B('a-8', -0.5, -0.5, 0, 1, 1, 3), B('a-8', -0.5, -2.4, 2.4, 1, 2, 1)] },
    ],
    0.78,
    FLOAT,
    FRONT,
  ),
  poussin: pet(
    [
      {
        boxes: [
          B('a', -2.5, -2.5, -2.5, 5, 5, 5, { p: 'fur', art: { front: ['.....', 'k...k', '.....', '.....', '.....'] }, pal: { k: 'black' } }),
          B('orange', -1, -0.6, -3.6, 2, 1, 1),
          ...M(B('orange', -1.6, 2.5, -1, 1, 1, 2)),
          B('a+10', -0.5, -3.6, -0.5, 1, 1, 1),
          B('a-10', -1, -1, 2.5, 2, 2, 1),
        ],
      },
      { at: [-2.5, -0.6, 0], anim: tilt(0.6, 22), boxes: [B('a-10', -1, 0, -1, 1, 3, 2)] },
      { at: [2.5, -0.6, 0], anim: tilt(0.6, 22, 0.5), boxes: [B('a-10', 0, 0, -1, 1, 3, 2)] },
    ],
    0.8,
    { amp: 1, period: 1.4 },
    FRONT,
  ),
  meduse: pet(
    [
      {
        glow: true,
        boxes: [B('a', -3, -3, -3, 6, 3, 6, { p: 'fade', t2: 'a+45' }), B('a+20', -2, -4, -2, 4, 1, 4), B('a+45', -3, 0, -3, 6, 1, 6, { art: { sides: ['. .. .'] }, open: ['top', 'bottom'] })],
      },
      ...([[-2, -2], [2, -2], [-2, 2], [2, 2], [0, 0]] as const).map(([x, z], i) => ({
        at: [x, 0, z] as Vec3,
        glow: true,
        anim: { sway: { axis: 'x' as const, amp: 12, period: 2.4, phase: i * 0.2 } },
        boxes: [B('a+25', -0.5, 0, -0.5, 1, 6 - (i % 2), 1, { i: -0.12, p: 'fade', t2: 'a' })],
      })),
    ],
    0.75,
    { amp: 2, period: 3.4 },
  ),
  epee: pet(
    [
      {
        glow: true,
        anim: { spin: { period: 6 } },
        boxes: sprite(['..w..', '..w..', '.wbw.', '.wbw.', '.wbw.', '.wbw.', '.wbw.', '.wbw.', 'ggggg', '..l..', '..l..', '..g..'], { w: 'white', b: 'a', g: 'gold', l: 'leather' }, -2.5, -6, -0.5),
      },
    ],
    0.9,
    { amp: 1.4, period: 3 },
  ),
  livre: pet(
    [
      { rot: [-24, 22, 0], anim: flap(3, 12, 1), boxes: [B('a', -5, -3, 0, 5, 7, 1), B('cream', -4.6, -2.6, -0.8, 4, 6, 1, { art: { front: ['....', '.kk.', '....', 'kkk.', '....', '.kk.'] }, pal: { k: 'iron' } })] },
      { rot: [-24, -22, 0], anim: flap(3, 12, -1), boxes: [B('a', 0, -3, 0, 5, 7, 1), B('cream', 0.6, -2.6, -0.8, 4, 6, 1, { art: { front: ['....', 'kkk.', '....', '.kk.', '....', 'kkk.'] }, pal: { k: 'iron' } })] },
      { at: [0, -5, -2], glow: true, anim: { spin: { period: 5 } }, boxes: [B('gold+20', -2.5, 0, 0, 1, 1, 1), B('a+50', 2, -1.4, 0, 1, 1, 1), B('gold+20', 0, -2.4, 1.6, 1, 1, 1)] },
    ],
    0.8,
    { amp: 1, period: 3.2 },
    { yaw: 20, pitch: -24 },
  ),
  lanterne: pet(
    [
      {
        anim: tilt(2.8, 6),
        boxes: [
          B('iron', -2.5, -4, -2.5, 5, 1, 5),
          B('iron', -1.5, -5, -1.5, 3, 1, 3),
          B('iron', -2.5, 3, -2.5, 5, 1, 5),
          ...([[-2.5, -2.5], [1.5, -2.5], [-2.5, 1.5], [1.5, 1.5]] as const).map(([x, z]) => B('iron-15', x, -3, z, 1, 6, 1, { i: -0.05 })),
          B('iron', -0.5, -7, -0.5, 1, 2, 1, { i: -0.1 }),
        ],
      },
      { glow: true, anim: tilt(2.8, 6), boxes: [B('a', -1.5, -2.6, -1.5, 3, 5, 3, { p: 'fire', t2: 'glow' })] },
    ],
    0.78,
  ),
  etoile: pet(
    [
      {
        glow: true,
        anim: { spin: { period: 5 } },
        boxes: sprite(['....a....', '...aba...', '...aba...', 'aaabbbaaa', '.abkbkba.', '..abbba..', '..abbba..', '.aba.aba.', '.aa...aa.'], { a: 'a', b: 'a+35', k: 'black' }, -4.5, -4.5, -1, 2),
      },
    ],
    0.72,
    { amp: 1.3, period: 2.6 },
  ),
  nuage: pet(
    [
      { boxes: [B('a', -4, -1, -2, 8, 3, 4), B('a+10', -3, -3, -1.6, 4, 2, 3), B('a+4', 0, -2.4, -2.4, 3, 2, 4), B('a-6', -5, 0, -1, 10, 2, 2)] },
      ...([[-2, 3, 0, 0.9, 0], [1.6, 3.4, 0.6, 1.1, 0.4], [0, 3, -0.6, 0.8, 0.7]] as const).map(([x, y, z, period, phase]) => ({
        at: [x, y, z] as Vec3,
        glow: true,
        anim: { bob: { amp: 1.2, period, phase } },
        boxes: [B('water', -0.5, 0, -0.5, 1, 2, 1, { i: -0.15 })],
      })),
    ],
    0.75,
    { amp: 0.8, period: 4 },
  ),
  renard: pet(
    [
      {
        boxes: [
          B('a', -2, 0, -1, 4, 3, 6, { p: 'fur' }),
          B('a', -2.5, -3.4, -4.6, 5, 4, 4, { art: { front: ['.....', 'k...k', 'ww.ww', 'wwwww'] }, pal: { k: 'black', w: 'cream' } }),
          B('cream', -1, -1, -6, 2, 1, 2),
          B('black', -0.5, -1.4, -6.4, 1, 1, 1, { i: -0.1 }),
          ...MM(...sprite(['k.', 'aa'], { a: 'a', k: 'black' }, -2.5, -5.4, -3)),
          ...M(B('black', -1.8, 3, -0.6, 1, 2, 1)),
          ...M(B('black', -1.8, 3, 3.4, 1, 2, 1)),
        ],
      },
      { at: [0, 0.8, 5], rot: [18, 0, 0], anim: flap(1.8, 24, 1), boxes: [B('a-4', -1, -1, 0, 2, 2, 2), B('a', -1.5, -1.5, 2, 3, 3, 3, { p: 'fur' }), B('cream', -1, -1, 5, 2, 2, 2)] },
    ],
    0.68,
    FLOAT,
    { yaw: 42, pitch: -12 },
  ),
  champignon: pet(
    [
      {
        anim: tilt(1.8, 7),
        boxes: [
          B('cream', -2, 0, -2, 4, 4, 4, { art: { front: ['....', 'k..k', '....', '.kk.'] }, pal: { k: 'black' } }),
          B('a', -4, -2, -4, 8, 2, 8, { p: 'dots', t2: 'white' }),
          B('a+4', -3, -4, -3, 6, 2, 6, { p: 'dots', t2: 'white' }),
        ],
      },
    ],
    0.72,
    FLOAT,
    FRONT,
  ),
  poisson: pet(
    [
      {
        boxes: [
          B('a', -1.5, -2.5, -3, 3, 5, 6, {
            p: 'scales',
            art: { right: ['......', '....k.', 'w..w..', 'w..w..', '......'], left: ['......', '.k....', '..w..w', '..w..w', '......'] },
            pal: { k: 'black', w: 'white' },
          }),
          B('a-12', -0.5, -4, -1, 1, 2, 4, { i: -0.1 }),
          B('a-12', -0.5, 2, -1, 1, 2, 3, { i: -0.1 }),
          B('a-6', -1, -1, -4, 2, 2, 1),
        ],
      },
      {
        at: [0, 0, 3],
        anim: flap(0.7, 26, 1),
        boxes: [B('a-16', -0.5, -2, 0, 1, 4, 1, { i: -0.1 }), B('a-16', -0.5, -3, 1, 1, 2, 2, { i: -0.1 }), B('a-16', -0.5, 1, 1, 1, 2, 2, { i: -0.1 })],
      },
    ],
    0.78,
    { amp: 1.2, period: 2 },
    { yaw: 66, pitch: -8 },
  ),
  coeur: pet(
    [{ glow: true, anim: tilt(2.2, 6), boxes: sprite(['.aa.aa.', 'abbaaaa', 'abaaaaa', 'aaaaaaa', '.aaaaa.', '..aaa..', '...a...'], { a: 'a', b: 'a+60' }, -3.5, -3.5, -1, 2) }],
    0.8,
    { amp: 1.2, period: 1.2 },
  ),
  pingouin: pet(
    [
      {
        boxes: [
          B('a', -2.5, -4, -2, 5, 8, 4, { art: { front: ['.....', 'ww.ww', 'wkwkw', '.www.', '.www.', 'wwwww', 'wwwww', '.www.'] }, pal: { w: 'white', k: 'black' } }),
          B('orange', -1, -1, -2.8, 2, 1, 1),
          ...M(B('orange', -2, 4, -2.6, 2, 1, 3)),
          B('red', -2.5, 0, -2, 5, 1, 4, { i: 0.25 }),
        ],
      },
      { at: [-2.5, -0.4, 0], rot: [0, 0, 12], anim: tilt(1.2, 12), boxes: [B('a-12', -1, 0, -1, 1, 4, 2)] },
      { at: [2.5, -0.4, 0], rot: [0, 0, -12], anim: tilt(1.2, 12, 0.5), boxes: [B('a-12', 0, 0, -1, 1, 4, 2)] },
    ],
    0.76,
    FLOAT,
    FRONT,
  ),
  ovni: pet(
    [
      {
        anim: { spin: { period: 4 } },
        boxes: [
          B('steel', -5, 0, -3, 10, 1, 6, { p: 'metal' }),
          B('steel', -3, 0, -5, 6, 1, 10, { p: 'metal' }),
          B('steel-14', -3, 1, -3, 6, 1, 6),
          ...([[-5, -0.5], [4, -0.5], [-0.5, -5], [-0.5, 4]] as const).map(([x, z]) => B('yellow', x, 0.2, z, 1, 1, 1, { i: 0.1 })),
        ],
      },
      { glow: true, boxes: [B('a', -2, -3, -2, 4, 3, 4, { p: 'gem' })] },
      { at: [0, 2, 0], glow: true, boxes: [B('a', -2, 0, -2, 4, 5, 4, { art: { sides: ['x  x', ' x x', 'x x ', ' x  ', 'x  x'] }, pal: { x: 'a+40' }, open: ['top', 'bottom'] })] },
    ],
    0.7,
    { amp: 1.2, period: 2.4 },
  ),
  'boule-cristal': pet(
    [
      { boxes: [B('gold', -2.5, 2.4, -2.5, 5, 1, 5), B('gold-15', -1.5, 3.4, -1.5, 3, 1, 3)] },
      {
        glow: true,
        anim: { spin: { period: 10 } },
        boxes: [B('a', -2, -3, -3, 4, 5, 6, { p: 'gem' }), B('a', -3, -3, -2, 6, 5, 4, { p: 'gem' }), B('a+12', -2, -4, -2, 4, 7, 4, { i: -0.15, p: 'gem' })],
      },
    ],
    0.78,
  ),
};
