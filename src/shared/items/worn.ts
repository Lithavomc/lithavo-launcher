// Auréoles, objets de dos et accessoires de visage.
import { B, M, MM, sprite, type ModelBox, type ModelDef, type ModelGroup } from '../models';

type Options = Parameters<typeof B>[7];

// ------------------------------------------------------------------ auréoles (au-dessus de la tête, y = −11)

const RING = (tone: string, r = 5, o: Options = {}): ModelBox[] => [
  B(tone, -r, -0.5, -r, 2 * r, 1, 1, o),
  B(tone, -r, -0.5, r - 1, 2 * r, 1, 1, o),
  B(tone, -r, -0.5, 1 - r, 1, 1, 2 * r - 2, o),
  B(tone, r - 1, -0.5, 1 - r, 1, 1, 2 * r - 2, o),
];
const around = (n: number, r: number, make: (x: number, z: number, i: number) => ModelBox[]) =>
  Array.from({ length: n }, (_, i) => make(Math.round(Math.cos((i / n) * 2 * Math.PI) * r * 100) / 100, Math.round(Math.sin((i / n) * 2 * Math.PI) * r * 100) / 100, i)).flat();
const halo = (...groups: ModelGroup[]): ModelDef => ({ attach: 'head', groups: groups.map((g) => ({ pivot: [0, -11, 0], glow: true, ...g })), view: { yaw: -20, pitch: -34 } });

export const HALOS: Record<string, ModelDef> = {
  double: halo(
    { rot: [10, 0, 8], anim: { spin: { period: 9 } }, boxes: RING('a', 6, { i: -0.2 }) },
    { rot: [-12, 0, -8], anim: { spin: { period: -7 } }, boxes: RING('a+40', 4, { i: -0.15 }) },
  ),
  etoiles: halo({ anim: { spin: { period: 10 }, bob: { amp: 0.5, period: 3 } }, boxes: around(6, 5.5, (x, z) => sprite(['..a..', 'aaaaa', '.aaa.', '.a.a.'], { a: 'a' }, x - 2.5, -2, z - 0.5)) }),
  epines: halo({
    anim: { spin: { period: 16 }, bob: { amp: 0.4, period: 3.4 } },
    boxes: [
      ...RING('a', 5),
      ...around(8, 5.2, (x, z) => [B('a+25', x - 0.5, -3, z - 0.5, 1, 3, 1, { i: -0.12 }), B('a-25', x - 0.5, 0, z - 0.5, 1, 2, 1, { i: -0.2 })]),
    ],
  }),
  brisee: halo(
    { rot: [0, 0, 4], anim: { bob: { amp: 0.5, period: 3.4 } }, boxes: [B('a', -5, -0.5, -5, 7, 1, 1), B('a', -5, -0.5, -4, 1, 1, 6), B('a-15', 1.6, -0.2, -5, 1, 1, 1, { i: -0.1 })] },
    { rot: [0, 14, -9], anim: { bob: { amp: 0.8, period: 2.6, phase: 0.4 } }, boxes: [B('a', -2, -0.5, 4, 7, 1, 1), B('a', 4, -0.5, -1, 1, 1, 5)] },
    { pivot: [4.4, -12.4, -3.8], rot: [20, 30, 24], anim: { bob: { amp: 1, period: 2.1, phase: 0.7 } }, boxes: [B('a+20', -1, -0.5, -0.5, 2, 1, 1)] },
    { pivot: [-4.8, -12, 3.6], rot: [-18, 20, 30], anim: { bob: { amp: 1.1, period: 2.4, phase: 0.2 } }, boxes: [B('a+20', -0.5, -0.5, -0.5, 1, 1, 1)] },
  ),
  cubes: halo({
    anim: { spin: { period: 8 }, bob: { amp: 0.4, period: 2.6 } },
    boxes: around(8, 5.4, (x, z, i) => [B(i % 2 ? 'a' : 'c+10', x - 1, -1 - (i % 2) * 0.8, z - 1, 2, 2, 2, { i: -0.15, p: 'gem' })]),
  }),
  saturne: halo({ rot: [16, 0, 14], anim: { spin: { period: 11 } }, boxes: [...RING('a', 8, { i: -0.1 }), ...RING('a+35', 7, { i: -0.25 })] }),
  flammes: halo({ anim: { spin: { period: 14 } }, boxes: [...RING('a-10', 5), ...around(10, 5, (x, z, i) => [B('a', x - 0.5, -2.6 - (i % 3) * 0.7, z - 0.5, 1, 3, 1, { p: 'fire', t2: 'yellow', i: 0.15 })])] }),
  gemmes: halo({
    anim: { spin: { period: 12 }, bob: { amp: 0.5, period: 3 } },
    boxes: around(6, 5.6, (x, z, i) => [
      B(i % 2 ? 'a' : 'a+25', x - 1, -2, z - 1, 2, 3, 2, { p: 'gem' }),
      B('a+45', x - 0.5, -3, z - 0.5, 1, 1, 1, { i: 0.1 }),
      B('a-20', x - 0.5, 1, z - 0.5, 1, 1, 1, { i: 0.1 }),
    ]),
  }),
  soleil: {
    attach: 'head',
    view: { yaw: -16, pitch: -6 },
    groups: [
      {
        pivot: [0, -4, 6],
        glow: true,
        anim: { bob: { amp: 0.3, period: 4 } },
        boxes: sprite(
          ['......b......', '.b....b....b.', '..b.aaaaa.b..', '...aa...aa...', '..aa.....aa..', '..a.......a..', 'bba.......abb', '..a.......a..', '..aa.....aa..', '...aa...aa...', '..b.aaaaa.b..', '.b....b....b.', '......b......'],
          { a: 'a', b: 'a+40' },
          -6.5,
          -6.5,
          0,
        ),
      },
    ],
  },
  runes: halo(
    {
      anim: { spin: { period: 10 }, bob: { amp: 0.4, period: 3.2 } },
      boxes: [B('a', -6, -2, -6, 12, 3, 12, { open: ['top', 'bottom'], art: { sides: ['x  xxx  xx x', 'xx x x x  xx', 'x  xxx  xx x'] }, pal: { x: 'a+20' } })],
    },
    { anim: { spin: { period: -14 } }, boxes: RING('a+45', 4, { i: -0.25 }) },
  ),
};

// ------------------------------------------------------------------ dos (le dos du torse est à z = 2)

const back = (groups: ModelGroup[], view?: ModelDef['view']): ModelDef => ({ attach: 'body', hideWith: 'chest', groups, view: view || { yaw: 152, pitch: -10 } });
const SWORD = ['...w...', ...Array.from({ length: 11 }, () => '..wsw..'), 'ggggggg', '...l...', '...l...', '..ggg..'];
const FLAG = ['gggggggg', 'g......g', 'g..ww..g', 'g.wwww.g', 'g.wwww.g', 'g..ww..g', 'g......g', 'g......g', 'g..gg..g', '.g.gg.g.', ' .g..g. ', '  .gg.  '];

export const BACKS: Record<string, ModelDef> = {
  sac: back([
    {
      boxes: [
        B('a', -3.5, 1, 2.4, 7, 9, 4, { i: 0.1 }),
        B('a+12', -3.5, 0.2, 2.4, 7, 3, 5, { i: 0.15 }),
        B('a-12', -2.5, 5.4, 6.2, 5, 4, 1, { art: { back: ['bbbbb', '..g..', '.....', '.....'] }, pal: { b: 'a-30', g: 'gold' } }),
        ...M(B('a-16', -5, 5.4, 3, 2, 4, 3, { i: -0.1 })),
        B('leather', -4, -1.4, 3.4, 8, 2, 2, { p: 'vstripes', t2: 'leather+14' }),
        ...M(B('leather-10', -3.2, 0, -2.6, 1, 9, 1, { i: -0.1 })),
      ],
    },
  ]),
  epee: back([{ pivot: [0, 5, 3.2], rot: [0, 0, 142], boxes: sprite(SWORD, { w: 'steel+20', s: 'a', g: 'gold', l: 'leather' }, -3.5, -9, -0.5) }]),
  katanas: back(
    ([[40, 3, 'a'], [-40, 4.6, 'a-10']] as const).map(([rz, z, tone]) => ({
      pivot: [0, 5.5, z],
      rot: [0, 0, rz],
      boxes: [B(tone, -0.5, -9, -0.5, 1, 14, 2), B('gold', -1, -10, -1, 2, 1, 3), B('black', -0.5, -14, -0.5, 1, 4, 2, { p: 'diag', t2: 'a+20' })],
    })),
  ),
  bouclier: back([
    {
      pivot: [0, 5, 2.8],
      boxes: [
        B('a', -5, -6, 0, 10, 9, 1, {
          art: { back: ['ssssssssss', 's...gg...s', 's...gg...s', 's...gg...s', 's.gggggg.s', 's.gggggg.s', 's...gg...s', 's...gg...s', 's...gg...s'] },
          pal: { s: 'steel', g: 'gold' },
        }),
        B('a', -4, 3, 0, 8, 2, 1, { art: { back: ['s..gg..s', 's..gg..s'] }, pal: { s: 'steel', g: 'gold' } }),
        B('steel', -2, 5, 0, 4, 1, 1),
        B('gold', -1, -2, 0.8, 2, 2, 1),
      ],
    },
  ]),
  guitare: back([
    {
      pivot: [0, 5, 3],
      rot: [0, 0, 38],
      boxes: [
        B('a', -4, 2, 0, 8, 5, 2, { art: { back: ['...ll...', '.wwllww.', '.wwllww.', '..kkkk..', '........'] }, pal: { w: 'a+35', k: 'black', l: 'steel' } }),
        B('a', -3, -2, 0, 6, 4, 2, { art: { back: ['..ll..', '.kllk.', '.kllk.', '..ll..'] }, pal: { k: 'black', l: 'steel' } }),
        B('wood-20', -1, -11, 0.4, 2, 9, 1, { art: { back: ['ll', '..', 'll', '..', 'll', '..', 'll', '..', 'll'] }, pal: { l: 'steel' } }),
        B('wood-35', -1.5, -14, 0.2, 3, 3, 1),
        ...M(B('steel', -2.2, -13.4, 0.2, 1, 1, 1, { i: -0.2 })),
      ],
    },
  ]),
  carquois: back([
    {
      pivot: [1, 4, 3.8],
      rot: [0, 0, 24],
      boxes: [
        B('leather', -2, -5, -1.5, 4, 11, 3, { p: 'wood' }),
        B('a', -2, -5, -1.5, 4, 1, 3, { i: 0.25 }),
        B('a', -2, 3, -1.5, 4, 1, 3, { i: 0.2 }),
        ...([[-1.6, -0.9, 0], [0.4, -1, 1.2], [-0.6, 0.2, 2]] as const).flatMap(([x, z, up]) => [B('wood+20', x, -8 - up, z, 1, 4, 1, { i: -0.25 }), B('a+30', x, -10 - up, z, 1, 3, 1, { i: 0.05 })]),
      ],
    },
  ]),
  jetpack: back([
    {
      boxes: [
        ...MM(B('a', -4, 1, 2.6, 3, 8, 3, { p: 'metal' }), B('a+20', -3.5, -0.4, 3.1, 2, 2, 2, { i: 0.1 }), B('red', -4, 3, 2.6, 3, 1, 3, { i: 0.12 }), B('iron', -3.5, 9, 3.1, 2, 2, 2, { i: 0.1 })),
        B('dark', -1.5, 3, 2.4, 3, 4, 2, { art: { back: ['...', '.g.', '.r.', '...'] }, pal: { g: '#5dffa0', r: 'red' } }),
      ],
    },
    ...([-2.5, 2.5] as const).map((x, i) => ({
      pivot: [x, 11, 4.1] as [number, number, number],
      glow: true,
      anim: { bob: { amp: 0.6, period: 0.3, phase: i * 0.5 } },
      boxes: [B('orange', -1, 0, -1, 2, 4, 2, { p: 'fire', t2: 'yellow', i: -0.1 })],
    })),
  ]),
  carapace: back([
    {
      boxes: [
        B('cream', -4.5, 0, 2.3, 9, 11, 1),
        B('a', -4, 0.5, 3.3, 8, 10, 2, { art: { back: ['dddddddd', 'd..dd..d', 'd..dd..d', 'd.d..d.d', 'dd....dd', 'dd....dd', 'd.d..d.d', 'd..dd..d', 'd..dd..d', 'dddddddd'] }, pal: { d: 'a-30' } }),
        B('a+10', -2.5, 2.5, 5.2, 5, 6, 1, { art: { back: ['ddddd', 'd...d', 'd...d', 'd...d', 'd...d', 'ddddd'] }, pal: { d: 'a-20' } }),
      ],
    },
  ]),
  cristaux: back([
    { pivot: [0, 4, 2.2], glow: true, rot: [-38, 0, 0], boxes: [B('a', -1, -10, 0, 2, 10, 2, { p: 'gem' }), B('a+35', -0.5, -12, 0.5, 1, 2, 1, { i: 0.1 })] },
    { pivot: [-2, 5, 2.2], glow: true, rot: [-34, 0, -34], boxes: [B('a-8', -1, -7, 0, 2, 7, 2, { p: 'gem' }), B('a+25', -0.5, -8.6, 0.5, 1, 2, 1, { i: 0.05 })] },
    { pivot: [2, 5, 2.2], glow: true, rot: [-34, 0, 34], boxes: [B('a+8', -1, -7, 0, 2, 7, 2, { p: 'gem' }), B('a+35', -0.5, -8.6, 0.5, 1, 2, 1, { i: 0.05 })] },
    { pivot: [0, 8, 2.2], glow: true, rot: [-66, 0, 12], boxes: [B('a+14', -1, -5, 0, 2, 5, 2, { p: 'gem' })] },
  ]),
  'queue-renard': back(
    [
      {
        pivot: [0, 10.4, 2],
        rot: [-42, 0, 0],
        anim: { flap: { amp: 16, period: 2.2, dir: 1 } },
        boxes: [B('a', -1, -1, 0, 2, 2, 3, { p: 'fur' }), B('a', -1.5, -1.5, 3, 3, 3, 5, { p: 'fur' }), B('a+5', -2, -2, 6, 4, 4, 4, { p: 'fur', i: -0.1 }), B('cream', -1.5, -1.5, 10, 3, 3, 3, { p: 'fur' })],
      },
    ],
    { yaw: 130, pitch: -10 },
  ),
  'queue-chat': back(
    [
      {
        pivot: [0, 10.6, 2],
        rot: [-24, 0, 0],
        anim: { flap: { amp: 20, period: 2.6, dir: 1 } },
        boxes: [B('a', -0.5, -0.5, 0, 1, 1, 6, { i: 0.2 }), B('a', -0.5, -5.5, 5.4, 1, 6, 1, { p: 'stripes', t2: 'a-20', i: 0.2 }), B('a-20', -0.5, -7, 4.6, 1, 2, 1, { i: 0.2 })],
      },
    ],
    { yaw: 120, pitch: -10 },
  ),
  'queue-dragon': back(
    [
      {
        pivot: [0, 9.4, 2],
        rot: [-28, 0, 0],
        anim: { flap: { amp: 12, period: 2.8, dir: 1 } },
        boxes: [
          B('a', -2, -2, 0, 4, 4, 4, { p: 'scales' }),
          B('a', -1.5, -1.4, 4, 3, 3, 4, { p: 'scales' }),
          B('a', -1, -0.8, 8, 2, 2, 4, { p: 'scales' }),
          B('c', -0.5, -3, 0.6, 1, 1, 3),
          B('c', -0.5, -2.2, 4.8, 1, 1, 2),
          B('c', -2, -0.8, 11.6, 4, 1, 1),
          B('c', -1, -0.6, 12.4, 2, 1, 2),
        ],
      },
    ],
    { yaw: 124, pitch: -8 },
  ),
  parchemin: back([
    {
      pivot: [0, 5, 3.6],
      rot: [0, 0, 30],
      boxes: [B('cream', -7, -1.5, -1, 14, 3, 3, { p: 'straw' }), ...M(B('wood-15', -9, -1, -0.5, 2, 2, 2)), B('a', -1, -1.5, -1, 2, 3, 3, { i: 0.25 }), B('gold', -0.5, -0.5, 2.1, 1, 1, 1, { i: 0.2 })],
    },
  ]),
  hache: back([
    {
      pivot: [0, 5, 3.2],
      rot: [0, 0, -36],
      boxes: [
        B('wood', -0.5, -9, -0.5, 1, 17, 1, { i: 0.15, p: 'wood' }),
        ...sprite(['.assss', 'aassss', 'aassss', 'aassss', '.assss', '..ass.'], { s: 'steel', a: 'a' }, -6, -9, -0.5),
        ...sprite(['sa', 'sa', 'sa'], { s: 'steel', a: 'a' }, 0.6, -7.5, -0.5),
        B('a', -0.5, 7, -0.5, 1, 1, 1, { i: 0.35 }),
      ],
    },
  ]),
  ballon: back(
    [
      {
        pivot: [3, 2, 3],
        anim: { sway: { axis: 'z', amp: 4, period: 3.4 } },
        boxes: [
          B('white', -0.5, -16, -0.5, 1, 16, 1, { i: -0.35 }),
          B('a', -3, -24, -3, 6, 7, 6, { art: { back: ['......', '.ww...', '.w....', '......', '......', '......', '......'] }, pal: { w: 'a+65' } }),
          B('a', -2, -25, -2, 4, 9, 4),
          B('a-15', -1, -16.4, -1, 2, 1, 2, { i: -0.1 }),
        ],
      },
    ],
    { yaw: 160, pitch: -6 },
  ),
  banniere: back([
    { boxes: [B('wood', -0.5, -13, 2.6, 1, 22, 1, { p: 'wood', i: 0.05 }), B('gold', -0.5, -14.4, 2.6, 1, 2, 1, { i: 0.3 }), B('wood-12', -4.5, -12, 2.6, 9, 1, 1)] },
    {
      pivot: [0, -11, 3.6],
      anim: { sway: { axis: 'x', amp: 5, period: 2.6 } },
      boxes: [B('a', -4, 0, 0, 8, 12, 1, { i: -0.1, art: { back: FLAG, front: FLAG }, pal: { g: 'gold', w: 'white' }, open: ['bottom', 'left', 'right'] })],
    },
  ]),
  baguette: back([
    {
      pivot: [0, 5, 3.4],
      rot: [0, 0, 36],
      boxes: [
        B('#d99a4e', -1.5, -10, -1, 3, 18, 3, { art: { back: Array.from({ length: 18 }, (_, i) => ['...', 'w..', '.w.', '..w'][i % 4]) }, pal: { w: '#f7dfae' } }),
        B('#c9873e', -1, -11, -0.5, 2, 20, 2),
        B('a', -1.5, 0, -1, 3, 4, 3, { i: 0.2, p: 'check', t2: 'white' }),
      ],
    },
  ]),
  planche: back([
    {
      pivot: [0, 4, 3],
      rot: [0, 0, 18],
      boxes: [
        B('a', -2, -7, 0, 4, 15, 1, { art: { back: Array.from({ length: 15 }, (_, i) => (i % 5 === 2 ? 'wwww' : '....')) }, pal: { w: 'a+50' } }),
        B('a-8', -1.5, -8, 0.1, 3, 17, 1, { i: -0.1 }),
        ...[-5, 5].flatMap((y) => [B('steel', -1.5, y, 1, 3, 1, 1), ...M(B('white', -2.6, y - 0.5, 1.2, 1, 2, 2, { i: -0.1 }))]),
      ],
    },
  ]),
};

// ------------------------------------------------------------------ visage (la face du skin est à z = −4,5 au plus)

const VIEW = { yaw: 28, pitch: -8 };
const face = (boxes: ModelBox[], ...more: ModelGroup[]): ModelDef => ({ attach: 'head', hideWith: 'helmet', groups: [{ boxes }, ...more], view: VIEW });
const Z = -5.2;
/** branches de lunettes */
const ARMS = (tone: string) => M(B(tone, -4.95, -4.8, -4.6, 1, 1, 6, { i: -0.2 }));
const HEART = ['ba.ab', 'aaaaa', '.aaa.', '..a..'];

export const FACES: Record<string, ModelDef> = {
  lunettes: face([...sprite(['.aa..aa.', 'a..aa..a', 'a..aa..a', '.aa..aa.'], { a: 'a' }, -4, -6, Z), ...ARMS('a')]),
  soleil: face([...sprite(['aaaaaaaa', 'kwkaakwk', 'kkk..kkk', '.k....k.'], { a: 'a', k: 'black', w: 'iron' }, -4, -5.6, Z), ...ARMS('a')]),
  'lunettes-coeur': face([...sprite(HEART, { a: 'a', b: 'a+55' }, -5, -6, Z), ...sprite(HEART, { a: 'a', b: 'a+55' }, 0, -6, Z), ...ARMS('a-20')]),
  'lunettes-3d': face([...sprite(['wwwwwwww', 'wrrwwbbw', 'wrrwwbbw', 'www..www'], { w: 'a', r: 'red', b: 'water' }, -4, -5.8, Z), ...ARMS('a-8')]),
  monocle: face([...sprite(['.aaa.', 'a...a', 'a...a', '.aaa.'], { a: 'a' }, 0, -6, Z), B('a-10', 4.2, -3.6, Z, 1, 5, 1, { i: -0.3 })]),
  moustache: face([...sprite(['.aaaaaa.', 'aaa..aaa', 'a......a'], { a: 'a' }, -4, -2.6, Z)]),
  barbe: face([
    B('a', -4, -2, -5, 8, 3, 2, { i: 0.15, p: 'fur', art: { front: ['..mmmm..', '........', '........'] }, pal: { m: 'a-35' } }),
    B('a', -3, 1, -5, 6, 2, 2, { i: 0.1, p: 'fur' }),
    B('a', -2, 3, -4.8, 4, 2, 1, { i: 0.1, p: 'fur' }),
    ...M(B('a', -4.8, -4, -3.6, 1, 4, 2, { p: 'fur' })),
  ]),
  'nez-rouge': face([B('a', -1, -4, -6, 2, 2, 2, { i: 0.15, art: { front: ['w.', '..'] }, pal: { w: 'a+60' } })]),
  'cache-oeil': face([B('a', 0.6, -5.4, -5, 3, 3, 1, { i: 0.05 }), B('a-12', -4, -6, -4, 8, 1, 8, { i: 0.62, open: ['top', 'bottom'] })]),
  loup: face([...sprite(['g........g', 'agaaaaaaga', 'aa..aa..aa', 'aa..aa..aa', '.aaag.aaa.'], { a: 'a', g: 'gold' }, -5, -6.6, Z), ...M(B('gold', -5.6, -8.4, Z, 1, 3, 1, { i: -0.1 }))]),
  foulard: face([
    B('a', -4, -3, -4, 8, 3, 8, { i: 0.75, open: ['top', 'bottom'], art: { front: ['........', '.w..w..w', '........'] }, pal: { w: 'white' } }),
    B('a-6', -2.5, 0, -4.9, 5, 2, 1, { art: { front: ['..w..', ' ... '] }, pal: { w: 'white' } }),
  ]),
  visiere: {
    attach: 'head',
    hideWith: 'helmet',
    view: VIEW,
    groups: [{ boxes: [B('dark', -4, -6.4, -4, 8, 3, 6, { i: 0.75, open: ['top', 'bottom', 'back'] })] }, { glow: true, boxes: [B('a+10', -4, -5.6, -5.2, 8, 1, 1, { p: 'flat' })] }],
  },
  renard: face([
    B('white', -4, -8, -5.4, 8, 7, 1, { i: 0.1, art: { front: ['.a....a.', '..a..a..', '...aa...', 'akk..kka', '........', 'aa....aa', '.aa..aa.'] }, pal: { a: 'a', k: 'black' } }),
    B('white', -1.5, -3.6, -6.8, 3, 2, 2, { art: { front: ['.k.', '...'] }, pal: { k: 'black' } }),
    ...MM(...sprite(['w..', 'ww.', 'waw'], { w: 'white', a: 'a' }, -4.2, -11, -5.2)),
  ]),
  oni: face([
    B('a', -4, -8, -5.4, 8, 8, 1, {
      i: 0.15,
      art: { front: ['........', 'kk....kk', '.kk..kk.', '.yk..ky.', '...dd...', '.kkkkkk.', '.wkwwkw.', '..w..w..'] },
      pal: { k: 'black', y: 'yellow', w: 'white', d: 'a-25' },
    }),
    ...MM(B('bone', -3.4, -10.4, -5.6, 2, 3, 2, { i: -0.1 }), B('bone+25', -3, -12, -5.2, 1, 2, 1, { i: 0.05 })),
  ]),
  bulle: {
    attach: 'head',
    view: { yaw: 34, pitch: -8 },
    groups: [{ pivot: [0, -1.4, -6], anim: { bob: { amp: 0.25, period: 1.8 } }, boxes: [B('a', -2, -2, -3, 4, 4, 4, { p: 'gem' }), B('a+8', -1.5, -1.5, -3.6, 3, 3, 5, { i: 0.1 })] }],
  },
  plongee: face([
    B('a', -4, -6.6, -5.6, 8, 5, 2, { i: 0.2, art: { front: ['........', '.wbbbbb.', '.bbbbbb.', '.bb..bb.', '........'] }, pal: { b: 'water', w: 'white' } }),
    B('a-20', -4, -5.4, -4, 8, 1, 8, { i: 0.7, open: ['top', 'bottom', 'front'] }),
    B('a-10', -5.8, -10, -2, 1, 9, 1, { i: 0.1 }),
    B('orange', -5.8, -11.4, -2, 1, 2, 1, { i: 0.15 }),
  ]),
  crane: face([
    B('a', -4, -8, -5.4, 8, 6, 1, { i: 0.15, art: { front: ['........', '........', '.kk..kk.', '.kk..kk.', '...kk...', '........'] }, pal: { k: 'black' } }),
    B('a-8', -3, -2, -5.4, 6, 2, 1, { i: 0.1, art: { front: ['k.kk.k', '.k..k.'] }, pal: { k: 'black' } }),
  ]),
};
