// Chapeaux. Repère : la tête occupe x et z ∈ [−4, 4], y ∈ [−8, 0] ; l'avant est vers −z, le haut vers −y.
import { B, M, MM, mirrored, sprite, type ModelBox, type ModelDef, type ModelGroup } from '../models';

const hat = (boxes: ModelBox[], ...more: ModelGroup[]): ModelDef => ({ attach: 'head', hideWith: 'helmet', groups: [{ boxes }, ...more] });
/** calotte qui enveloppe le haut du crâne */
const dome = (tone: string, o: Parameters<typeof B>[7] = {}) => B(tone, -4, -10, -4, 8, 4, 8, { i: 0.65, ...o });

const ANTLER = ['w...w.', 'w.w.w.', 'www.w.', '..w.ww', '..www.', '...w..', '...w..'];
const FLOWER = (tone: string, x: number, z: number, y = -9.4) => [B(tone, x, y, z, 2, 2, 2, { i: 0.05, art: { top: ['.y', 'y.'] }, pal: { y: 'yellow' } })];

export const HATS: Record<string, ModelDef> = {
  casquette: hat([
    dome('a', { art: { front: ['........', '...ww...', '...ww...', '........'] }, pal: { w: 'white' } }),
    B('a-18', -4, -7, -9, 8, 1, 5, { i: 0.25 }),
    B('a+25', -1, -11.2, -1, 2, 1, 2, { i: -0.15 }),
  ]),
  beret: {
    attach: 'head',
    hideWith: 'helmet',
    groups: [
      {
        rot: [0, 0, 7],
        pivot: [0.6, 0.4, 0],
        boxes: [B('a-22', -4, -8.6, -4, 8, 2, 8, { i: 0.6 }), B('a', -5, -10.6, -4.6, 10, 2, 9, { i: 0.5, p: 'fur' }), B('a-30', -0.5, -12.4, -0.5, 1, 2, 1, { i: -0.1 })],
      },
    ],
  },
  bandeau: hat(
    [B('a', -4, -7, -4, 8, 2, 8, { i: 0.7, open: ['top', 'bottom'], art: { front: ['..www...', '.w...w..'] }, pal: { w: 'a+55' } }), B('a-10', -1, -7, 4.4, 2, 2, 1, { i: 0.1 })],
    { pivot: [-0.9, -5.6, 5], rot: [14, 0, 10], anim: { sway: { axis: 'x', amp: 9, period: 2.2 } }, boxes: [B('a-6', -1, 0, 0, 2, 6, 1, { i: -0.15 })] },
    { pivot: [0.9, -5.6, 5], rot: [20, 0, -12], anim: { sway: { axis: 'x', amp: 11, period: 2.6, phase: 0.3 } }, boxes: [B('a-14', -1, 0, 0, 2, 5, 1, { i: -0.15 })] },
  ),
  paille: hat([
    B('straw', -8, -8.8, -8, 16, 1, 16, { p: 'straw' }),
    B('straw', -4, -12, -4, 8, 4, 8, { i: 0.4, p: 'straw' }),
    B('a', -4, -9.8, -4, 8, 1, 8, { i: 0.62, open: ['top', 'bottom'] }),
  ]),
  fete: hat([
    B('a', -3, -10.6, -3, 6, 3, 6, { p: 'diag', t2: 'c+30' }),
    B('a', -2, -13.6, -2, 4, 3, 4, { p: 'diag', t2: 'c+30' }),
    B('a', -1, -15.6, -1, 2, 2, 2, { p: 'diag', t2: 'c+30' }),
    B('yellow', -1.5, -18, -1.5, 3, 3, 3, { p: 'fur', i: -0.2 }),
  ]),
  chantier: hat([dome('a', { p: 'flat' }), B('a+22', -1, -11.6, -4.5, 2, 2, 9, { i: 0.3 }), B('a-10', -5, -7.2, -7, 10, 1, 12), B('a+10', -1, -8.4, -5.4, 2, 1, 1, { i: 0.2 })]),
  cowboy: hat([
    B('a', -6, -8.8, -7, 12, 1, 14),
    ...MM(B('a-8', -8, -10, -6, 2, 1, 12), B('a-14', -8.8, -11, -4.5, 1, 1, 9, { i: 0.1 })),
    B('a-4', -4, -12.4, -4, 8, 4, 8, { i: 0.35 }),
    ...M(B('a+8', -4, -13.6, -3.6, 3, 1, 7, { i: 0.2 })),
    B('leather-30', -4, -9.8, -4, 8, 1, 8, { i: 0.5, open: ['top', 'bottom'], art: { front: ['...gg...'] }, pal: { g: 'gold' } }),
  ]),
  toque: hat([
    B('a-8', -4, -12, -4, 8, 4, 8, { i: 0.5, p: 'vstripes', t2: 'a-14' }),
    B('a', -5, -15.4, -5, 10, 4, 10, { i: 0.3 }),
    B('a+10', -3.5, -16.8, -3.5, 7, 2, 7),
  ]),
  pirate: hat([
    B('a', -4, -11.4, -4, 8, 4, 8, { i: 0.5 }),
    B('a-12', -6, -12.6, -6.4, 12, 4, 1, {
      art: { front: ['gggggggggggg', '....wwww....', '....wkwk....', '.....ww.....'] },
      pal: { g: 'gold', w: 'white', k: 'black' },
    }),
    ...M(B('a-12', -7, -11.6, -5.4, 1, 3, 10, { art: { sides: ['gggggggggg'] }, pal: { g: 'gold' } })),
    B('a-12', -6, -12.2, 4.8, 12, 4, 1, { art: { back: ['gggggggggggg', '............', '............', '............'] }, pal: { g: 'gold' } }),
    ...sprite(['.rr', 'rrr', 'rr.', 'r..'], { r: 'red' }, 4.5, -16, 2, 1),
  ]),
  viking: hat([
    dome('steel', { p: 'metal' }),
    B('a', -4, -7.4, -4, 8, 1, 8, { i: 0.85, art: { sides: ['.g.g.g.g'] }, pal: { g: 'gold' } }),
    B('a+10', -0.5, -11.4, -4.8, 1, 4, 9, { i: 0.15 }),
    B('steel-20', -0.5, -6.6, -5.1, 1, 3, 1, { i: 0.1 }),
    ...MM(
      B('bone-12', -7, -10.4, -1, 3, 2, 2, { i: 0.1 }),
      B('bone', -8.4, -12.4, -1, 2, 3, 2, { i: -0.05 }),
      B('bone+30', -8.2, -14, -0.5, 1, 2, 1, { i: 0.1 }),
    ),
  ]),
  chevalier: hat(
    [
      B('steel', -4, -8, -4, 8, 8, 8, {
        i: 0.95,
        p: 'metal',
        art: { front: ['........', '...dd...', 'dddddddd', 'kkkddkkk', 'dddddddd', '..kddk..', '...dd...', '..kddk..'] },
        pal: { k: 'black', d: 'steel-25' },
      }),
      B('a', -0.5, -11, -4, 1, 2, 8, { i: 0.35 }),
    ],
    { pivot: [0, -11, 3.6], rot: [-18, 0, 0], anim: { sway: { axis: 'x', amp: 5, period: 2.4 } }, boxes: [B('a-8', -1, -2, 0, 2, 3, 4), B('a', -1, 0, 2.6, 2, 6, 2, { p: 'fur' })] },
  ),
  'casque-audio': hat([
    B('dark', -5, -10, -1, 10, 1, 2, { i: 0.1 }),
    ...MM(B('dark', -5.8, -9.4, -1, 1, 4, 2), B('a', -6.8, -6.2, -2, 2, 4, 4, { i: 0.05, art: { right: ['.ll.', 'l..l', 'l..l', '.ll.'], left: ['....', '....', '....', '....'] }, pal: { l: 'a+60' } }), B('dark+10', -4.95, -5.7, -1.5, 1, 3, 3)),
  ]),
  'oreilles-chat': hat(
    MM(...sprite(['a....', 'aa...', 'apa..', 'appa.', 'apppa'], { a: 'a', p: 'pink' }, -4.6, -12.6, -1)),
  ),
  'oreilles-lapin': hat(
    [B('a-8', -4, -8.9, -1, 8, 1, 2, { i: 0.1 })],
    { pivot: [-2.2, -8.4, 0], rot: [0, 0, -7], anim: { sway: { axis: 'z', amp: 3, period: 3.1 } }, boxes: sprite(['.aa', 'aaa', 'apa', 'apa', 'apa', 'apa', 'apa', 'aaa'], { a: 'a', p: 'pink' }, -1.5, -8, -0.5) },
    { pivot: [2.2, -8.4, 0], rot: [0, 0, 9], anim: { sway: { axis: 'z', amp: 3, period: 2.7, phase: 0.4 } }, boxes: [...sprite(['apa', 'apa', 'apa', 'aaa'], { a: 'a', p: 'pink' }, -1.5, -4, -0.5), ...sprite(['.aaaa', 'aaapa'], { a: 'a', p: 'pink' }, -1.5, -6, -0.5)] },
  ),
  'oreilles-renard': hat(MM(...sprite(['k....', 'ka...', 'awa..', 'awwa.', 'awwwa', 'aaaaa'], { a: 'a', w: 'cream', k: 'black' }, -4.8, -13.4, -1.2, 2))),
  grenouille: hat([
    dome('a', { art: { front: ['........', '........', 'g......g', '.gggggg.'] }, pal: { g: 'a-45' } }),
    ...M(B('a+6', -4.2, -13.2, -4.2, 3, 3, 3, { i: 0.15, art: { front: ['www', 'wkk', 'wkk'] }, pal: { w: 'white', k: 'black' } })),
  ]),
  champignon: hat([
    B('cream', -4, -9.4, -4, 8, 2, 8, { i: 0.35 }),
    B('a', -6, -11.4, -6, 12, 2, 12, { p: 'dots', t2: 'white' }),
    B('a', -5, -13.4, -5, 10, 2, 10, { p: 'dots', t2: 'white' }),
    B('a+6', -3, -14.6, -3, 6, 1, 6, { i: 0.2 }),
  ]),
  citrouille: hat([
    B('a', -4, -8, -4, 8, 8, 8, {
      i: 1,
      p: 'ribs',
      art: { front: ['........', '........', '.yy..yy.', '.yyy.yy.', '....y...', 'y.y..y.y', '.yyyyyy.', '........'] },
      pal: { y: 'glow' },
    }),
    B('moss', -1, -12, -1, 2, 3, 2),
    B('leaf', 0.6, -10.2, -2.6, 3, 1, 3, { i: -0.1, p: 'leaf' }),
  ]),
  pousse: {
    attach: 'head',
    hideWith: 'helmet',
    groups: [
      { pivot: [0, -8, 0], anim: { sway: { axis: 'z', amp: 6, period: 2.8 } }, boxes: [B('leaf-20', -0.5, -4, -0.5, 1, 4, 1), ...sprite(['aa...', 'aaaa.', '.aaaa'], { a: 'a' }, -5, -6, -1, 2), ...sprite(['...bb', '.bbbb', 'bbbb.'], { b: 'a+14' }, 0, -6.8, -1, 2)] },
      { boxes: [B('bark', -1.5, -8.7, -1.5, 3, 1, 3)] },
    ],
  },
  noel: hat(
    [B('white', -4, -9, -4, 8, 2, 8, { i: 0.9, p: 'fur' }), B('a', -4, -11.8, -4, 8, 3, 8, { i: 0.3 }), B('a', -3, -14, -2.4, 6, 3, 6), B('a-6', -2, -15.6, 0, 4, 2, 4)],
    { pivot: [0, -15, 2.6], rot: [-22, 0, 0], anim: { sway: { axis: 'x', amp: 6, period: 2.3 } }, boxes: [B('a-10', -1, -0.6, 0, 2, 2, 4), B('white', -1.5, -0.4, 3.6, 3, 3, 3, { p: 'fur' })] },
  ),
  diplome: hat([
    B('a-10', -4, -10, -4, 8, 3, 8, { i: 0.55 }),
    B('a', -6, -11.8, -6, 12, 1, 12),
    B('gold', -0.5, -12.4, -0.5, 1, 1, 1, { i: 0.2 }),
    B('gold', 0, -12.1, -0.5, 6, 1, 1, { i: -0.3 }),
    B('gold', 5.4, -11.6, -0.5, 1, 4, 1, { i: -0.15 }),
    B('gold-15', 5.4, -8, -0.5, 1, 2, 1, { i: 0.2, p: 'vstripes' }),
  ]),
  bouffon: hat(
    [B('a', -4, -10, -4, 8, 3, 8, { i: 0.75, p: 'check', t2: 'c' }), B('gold', -4, -7.2, -4, 8, 1, 8, { i: 0.95 })],
    { pivot: [-3, -10, 0], anim: { sway: { axis: 'z', amp: 5, period: 1.9 } }, boxes: [B('a', -4, -3, -1.5, 4, 3, 3), B('a-10', -6, -2, -1, 2, 4, 2), B('gold', -6, 2, -1, 2, 2, 2, { i: 0.1 })] },
    { pivot: [3, -10, 0], anim: { sway: { axis: 'z', amp: 5, period: 1.9, phase: 0.5 } }, boxes: [B('c', 0, -3, -1.5, 4, 3, 3), B('c-10', 4, -2, -1, 2, 4, 2), B('gold', 4, 2, -1, 2, 2, 2, { i: 0.1 })] },
  ),
  'couronne-fleurs': hat([
    B('leaf', -4, -8.8, -4, 8, 1, 8, { i: 0.75, p: 'leaf', open: ['top', 'bottom'] }),
    ...[
      ['a', -1, -5.8],
      ['white', -4.4, -5.4],
      ['a+35', 2.4, -5.4],
      ['yellow', -5.9, -2.2],
      ['a', -5.9, 1],
      ['white', 3.9, -2.2],
      ['a+35', 3.9, 1],
      ['a', -3, 3.9],
      ['white', 1, 3.9],
    ].flatMap(([t, x, z]) => FLOWER(t as string, x as number, z as number)),
  ]),
  licorne: hat(
    [
      ...MM(...sprite(['a..', 'ap.', 'apa'], { a: 'a', p: 'pink' }, -4.2, -10.8, 0)),
      B('#ff8fc7', -1, -9.6, 0.5, 2, 2, 4, { i: 0.2 }),
      B('#8fd3ff', -1, -8, 4.2, 2, 4, 1, { i: 0.3 }),
      B('#b79bff', -1, -4.2, 4.2, 2, 4, 1, { i: 0.2 }),
    ],
    { pivot: [0, -8.4, -3], rot: [18, 0, 0], glow: true, boxes: [B('gold+25', -1, -2, -1, 2, 2, 2, { p: 'diag', t2: 'gold' }), B('gold+35', -1, -4, -1, 2, 2, 2, { i: -0.22, p: 'diag', t2: 'gold' }), B('gold+45', -0.5, -6, -0.5, 1, 2, 1), B('white', -0.5, -7.4, -0.5, 1, 2, 1, { i: -0.2 })] },
  ),
  'bois-cerf': hat([...MM(...sprite(ANTLER, { w: 'a' }, -8, -15, -0.5)), B('a-10', -4, -8.7, -0.5, 8, 1, 1, { i: -0.05 })]),
  helice: hat(
    [
      dome('a', { p: 'vstripes', t2: 'a', art: { top: ['rrrryyyy', 'rrrryyyy', 'rrrryyyy', 'rrrryyyy', 'bbbbgggg', 'bbbbgggg', 'bbbbgggg', 'bbbbgggg'], front: ['rrrryyyy', 'rrrryyyy', 'rrrryyyy', 'rrrryyyy'], back: ['ggggbbbb', 'ggggbbbb', 'ggggbbbb', 'ggggbbbb'], right: ['bbbbrrrr', 'bbbbrrrr', 'bbbbrrrr', 'bbbbrrrr'], left: ['yyyygggg', 'yyyygggg', 'yyyygggg', 'yyyygggg'] }, pal: { r: 'red', y: 'yellow', b: 'blue', g: 'leaf' } }),
      B('a', -3, -7, -7, 6, 1, 3, { i: 0.2 }),
      B('steel', -0.5, -13, -0.5, 1, 2, 1, { i: -0.1 }),
    ],
    { pivot: [0, -13.2, 0], anim: { spin: { period: 0.9 } }, boxes: [B('a', -5, -0.5, -0.5, 5, 1, 1, { i: -0.1 }), B('a+30', 0, -0.5, -0.5, 5, 1, 1, { i: -0.1 })] },
  ),
  gateau: hat(
    [
      B('white-10', -5, -8.9, -5, 10, 1, 10),
      B('#f2d2a6', -4, -13, -4, 8, 4, 8, { p: 'stripes', t2: '#e0b07a' }),
      B('a', -4, -14, -4, 8, 3, 8, { i: 0.35, art: { sides: ['........', '.. .... ', ' .  . . '] } }),
      B('white', -0.5, -17, -0.5, 1, 3, 1, { p: 'stripes', t2: 'red' }),
      B('red', -3, -15, -3, 1, 1, 1, { i: 0.25 }),
      B('red', 2, -15, 1.6, 1, 1, 1, { i: 0.25 }),
      B('red', -2.4, -15, 2, 1, 1, 1, { i: 0.25 }),
      B('red', 2, -15, -3, 1, 1, 1, { i: 0.25 }),
    ],
    { pivot: [0, -18.1, 0], glow: true, anim: { bob: { amp: 0.12, period: 0.7 } }, boxes: [B('orange', -0.5, -0.5, -0.5, 1, 2, 1, { i: 0.1, p: 'fire', t2: 'glow' })] },
  ),
  requin: hat([
    B('a', -4, -11, -4, 8, 5, 9, {
      i: 0.85,
      art: { front: ['........', '.k....k.', '........', 'wwwwwwww', 'w w w w '], right: ['.........', '......k..', '.........', 'wwwwwwwww', ' w w w w '], left: ['.........', '..k......', '.........', 'wwwwwwwww', 'w w w w  '] },
      pal: { k: 'black', w: 'white' },
      open: ['bottom'],
    }),
    ...sprite(['..a', '.aa', 'aaa', 'aaa'], { a: 'a-10' }, 0, 0, 0).map((b) => ({ ...b, from: [-0.5, b.from[1] - 15.6, b.from[0] + 0.5] as [number, number, number], size: [1, b.size[1], b.size[0]] as [number, number, number], art: undefined, tone: 'a-12' })),
  ]),
  astronaute: hat([
    B('water+30', -5, -9.4, -5, 10, 10, 10, { p: 'glass', i: 0.2 }),
    B('a', -5, -0.6, -5, 10, 1, 10, { i: 0.5, art: { sides: ['..r....b..'] }, pal: { r: 'red', b: 'blue' }, open: ['top'] }),
    ...M(B('a-12', -6.2, -5.6, -1.5, 1, 4, 3, { i: 0.1 })),
    B('steel', 3.2, -12.6, 2, 1, 3, 1, { i: -0.25 }),
    B('red', 3.2, -13.6, 2, 1, 1, 1, { i: 0.1 }),
  ]),
  laurier: hat([
    ...MM(
      ...[0, 1, 2, 3].map((k) => B(k % 2 ? 'a' : 'a+18', -5.6, -8.6 + (k % 2) * 0.5, -4.4 + k * 2.3, 1, 3, 2, { p: 'leaf', i: -0.05 })),
      B('a+10', -4, -8.2, -5.3, 2, 2, 1, { p: 'leaf' }),
      B('a', -2.2, -8.9, -5.2, 2, 2, 1, { p: 'leaf', i: -0.1 }),
    ),
    B('a-25', -4, -7, 4.4, 8, 1, 1, { i: -0.1 }),
  ]),
  canard: hat([
    B('a', -2.5, -12, -3, 5, 4, 6, { i: 0.1 }),
    B('a+8', -2, -15.6, -4, 4, 4, 4, { art: { front: ['....', 'k..k', '....', '....'] }, pal: { k: 'black' } }),
    B('orange', -1, -13.6, -5.6, 2, 1, 2, { i: 0.1 }),
    ...M(B('a-8', -3.4, -11.4, -1.6, 1, 2, 4)),
    B('a-5', -1, -12.8, 2.6, 2, 2, 1, { i: 0.1 }),
  ]),
  cactus: hat([
    B('clay', -3, -11, -3, 6, 3, 6),
    B('clay+14', -3, -11.8, -3, 6, 1, 6, { i: 0.4 }),
    B('a', -1.5, -17.6, -1.5, 3, 6, 3, { p: 'vstripes', t2: 'a-18' }),
    B('a', -3.4, -15, -0.5, 2, 1, 1),
    B('a', -3.6, -16.6, -0.5, 1, 2, 1),
    B('a', 1.4, -14, -0.5, 2, 1, 1),
    B('a', 2.6, -16.6, -0.5, 1, 3, 1),
    B('pink', -1, -18.6, -1, 2, 1, 2, { i: 0.1 }),
  ]),
  pharaon: hat([
    B('a', -4, -9, -4, 8, 3, 8, { i: 0.75, p: 'stripes', t2: 'gold' }),
    ...M(B('a', -6, -8, -2.5, 2, 9, 6, { p: 'stripes', t2: 'gold', i: 0.1 })),
    B('a', -4, -7, 4, 8, 8, 1, { p: 'stripes', t2: 'gold', i: 0.2 }),
    B('gold', -4, -7, -4.9, 8, 1, 1, { i: 0.1 }),
    B('gold+20', -0.5, -10.4, -5.6, 1, 4, 1, { i: 0.1, art: { front: ['r', '.', '.', '.'] }, pal: { r: 'red' } }),
  ]),
  samourai: hat([
    dome('a', { p: 'metal' }),
    B('a-20', -5, -7.4, -5.4, 10, 1, 10, { i: 0.25 }),
    ...M(B('a-10', -5.8, -6.6, -2, 1, 4, 7, { p: 'stripes', t2: 'red' })),
    B('a-10', -5, -6.6, 4.8, 10, 4, 1, { p: 'stripes', t2: 'red' }),
    ...sprite(['g.......g', 'gg.....gg', '.gg...gg.', '.ggg.ggg.', '..ggggg..', '...ggg...'], { g: 'gold' }, -4.5, -15.6, -5.8),
    B('gold', -1, -11.6, -1, 2, 1, 2),
  ]),
  flammes: {
    attach: 'head',
    hideWith: 'helmet',
    groups: [
      { glow: true, anim: { bob: { amp: 0.18, period: 0.8 } }, boxes: [B('a', -4, -11, -4, 8, 5, 8, { i: 0.6, p: 'fire', t2: 'yellow', open: ['bottom'], art: { sides: ['.  . .. ', '.. . ...'], top: ['. .. .. ', '...... .', '.. .....', ' .......', '....... ', '... ....', '.... ...', '. .. . .'] } })] },
      { glow: true, anim: { bob: { amp: 0.4, period: 0.9, phase: 0.3 } }, boxes: [B('a', -3, -14, -2, 3, 4, 3, { p: 'fire', t2: 'yellow' }), B('a-10', 1, -13, 0, 2, 3, 2, { p: 'fire', t2: 'yellow' })] },
      { glow: true, anim: { bob: { amp: 0.5, period: 0.7, phase: 0.6 } }, boxes: [B('a+10', -1, -16, -1, 2, 5, 2, { p: 'fire', t2: 'yellow' }), B('a', -3, -12.6, 2, 2, 3, 2, { p: 'fire', t2: 'yellow' })] },
    ],
  },
  'couronne-glace': {
    attach: 'head',
    hideWith: 'helmet',
    groups: [
      {
        glow: true,
        boxes: [
          B('a', -4, -9, -4, 8, 2, 8, { i: 0.75, p: 'gem', open: ['top', 'bottom'] }),
          B('a+30', -1, -14, -5, 2, 5, 1, { p: 'gem' }),
          ...MM(B('a+20', -4, -12.4, -5, 2, 3, 1, { p: 'gem' }), B('a+12', -5, -12.8, -2, 1, 4, 2, { p: 'gem' }), B('a+24', -5, -11.6, 1.4, 1, 3, 2, { p: 'gem' }), B('a+10', -3, -12, 4, 2, 3, 1, { p: 'gem' })),
          B('white', -0.5, -15.4, -5, 1, 2, 1, { i: -0.1 }),
        ],
      },
    ],
  },
  diademe: hat([
    B('a', -4, -7.6, -4, 8, 1, 6, { i: 0.7, open: ['top', 'bottom', 'back'], p: 'metal' }),
    ...sprite(['....p....', '...aaa...', 'p..apa..p', 'aa.aaa.aa', 'aaaaaaaaa'], { a: 'a', p: '#ff5fa2' }, -4.5, -11.4, -5),
  ]),
  chouette: hat([
    dome('a', { p: 'scales', art: { front: ['ww....ww', 'wkw..wkw', '.ww.o.ww', '...oo...'] }, pal: { w: 'cream', k: 'black', o: 'orange' } }),
    ...M(B('a-20', -4.6, -12, -1.5, 2, 2, 2)),
  ]),
  'chapeau-melon': hat([dome('a', { i: 0.5 }), B('a+6', -3, -11.6, -3, 6, 2, 6, { i: 0.4 }), B('a-12', -6, -7.4, -6, 12, 1, 12), B('red', -4, -8, -4, 8, 1, 8, { i: 0.7 })]),
  aviateur: hat([
    dome('a', { p: 'fur' }),
    ...M(B('a-6', -5.2, -6.4, -2.4, 1, 6, 5)),
    B('a-6', -4, -6.4, 4.1, 8, 4, 1, { i: 0.1 }),
    ...M(B('brass', -4.2, -9.6, -5.6, 4, 3, 1, { i: 0.1, art: { front: ['....', '.gw.', '.gg.'] }, pal: { g: 'water', w: 'white' } })),
    B('dark', -4, -9, -4, 8, 1, 8, { i: 0.8, open: ['top', 'bottom', 'front'] }),
  ]),
};

/** réutilisé par les vignettes de petites têtes (compagnons) */
export const catEars = (tone: string): ModelBox[] => {
  const right = sprite(['a..', 'aa.'], { a: tone }, -3, -5, -1);
  return [...right, ...mirrored(right)];
};
