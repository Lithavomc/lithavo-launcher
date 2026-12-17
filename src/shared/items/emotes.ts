// Émotes Lithavo décrites par des fonctions du temps : chaque posture est échantillonnée en images clés, lues à
// l'identique par l'aperçu du launcher et par le mod. Toutes ces animations sont originales.
//
// Repères (voir ../emotes.ts) : bras droit x < 0 vers l'avant (−90 horizontal, −180 vers le haut), z > 0 écarté,
// y < 0 vers l'intérieur ; jambes x < 0 vers l'avant ; torse et tête x > 0 vers l'avant/le bas ; racine y < 0 en haut.
import type { EmoteDef, EmoteKey, EmotePart } from '../emotes';

type V = number[];
interface Posture {
  head?: V;
  /** inclinaison du torse autour des hanches (degrés) : tête et épaules suivent */
  bend?: number;
  /** rotations y et z du torse */
  turn?: [number, number];
  rArm?: V;
  lArm?: V;
  /** les deux bras, en miroir */
  arms?: V;
  rLeg?: V;
  lLeg?: V;
  legs?: V;
  /** rotation x, y, z puis déplacement x, y, z de tout le joueur */
  root?: V;
  /** accroupissement (pixels) : jambes pliées vers l'avant, pieds au sol */
  squat?: number;
}

const TAU = Math.PI * 2;
const sin = (u: number) => Math.sin(u * TAU);
const cos = (u: number) => Math.cos(u * TAU);
const clamp = (u: number) => Math.max(0, Math.min(1, u));
const ease = (u: number) => {
  const v = clamp(u);
  return v * v * (3 - 2 * v);
};
/** progression de 0 à 1 entre deux instants */
const ramp = (t: number, a: number, b: number) => ease((t - a) / (b - a));
/** monte entre a et b, redescend entre c et d */
const hold = (t: number, a: number, b: number, c: number, d: number) => ramp(t, a, b) * (1 - ramp(t, c, d));
const mir = (v: V): V => [v[0] || 0, -(v[1] || 0), -(v[2] || 0), -(v[3] || 0), v[4] || 0, v[5] || 0];
const add = (a: V, b: V): V => [0, 1, 2, 3, 4, 5].map((i) => (a[i] || 0) + (b[i] || 0));
const lerp = (a: V, b: V, k: number): V => [0, 1, 2, 3, 4, 5].map((i) => (a[i] || 0) + ((b[i] || 0) - (a[i] || 0)) * k);
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** Rotation autour du centre du joueur (c pixels au-dessus des pieds) au lieu des pieds. */
const aroundX = (deg: number, c = 15): V => {
  const r = (deg / 360) * TAU;
  return [deg, 0, 0, 0, -c + c * Math.cos(r), c * Math.sin(r)];
};
const aroundZ = (deg: number, c = 15): V => {
  const r = (deg / 360) * TAU;
  return [0, 0, deg, -c * Math.sin(r), -c + c * Math.cos(r), 0];
};

/**
 * Construit une émote en échantillonnant `f` (temps en secondes). Avec `soft`, la posture s'installe et se relâche en
 * douceur (durée en secondes) ; la racine n'est pas concernée.
 */
function make(id: string, duration: number, thumb: number, f: (t: number, u: number) => Posture, o: { loop?: boolean; soft?: number; fps?: number } = {}): EmoteDef {
  const n = Math.max(2, Math.round(duration * (o.fps || 14)));
  const tracks: Partial<Record<EmotePart, EmoteKey[]>> = {};
  const push = (part: EmotePart, t: number, v: V | undefined) => {
    if (!v) return;
    (tracks[part] ??= []).push({ t: r2(t), lin: 1, rot: [r2(v[0] || 0), r2(v[1] || 0), r2(v[2] || 0)], ...(v[3] || v[4] || v[5] ? { pos: [r2(v[3] || 0), r2(v[4] || 0), r2(v[5] || 0)] } : {}) });
  };
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const t = u * duration;
    const p = f(o.loop && i === n ? 0 : t, o.loop && i === n ? 0 : u);
    // une rotation continue de la racine ne doit pas revenir en arrière à la dernière image d'une boucle
    const last = o.loop && i === n ? f(duration, 1) : p;
    const k = o.soft ? Math.min(ease(t / o.soft), ease((duration - t) / o.soft)) : 1;
    const s = (v: V | undefined): V | undefined => v && v.map((x) => x * k);
    const b = (p.bend || 0) * k;
    const rad = (b / 360) * TAU;
    const neck: V = [0, 0, 0, 0, 12 * (1 - Math.cos(rad)), -12 * Math.sin(rad)];
    const shoulder: V = [0, 0, 0, 0, neck[4] + 2 * Math.cos(rad) - 2, neck[5] + 2 * Math.sin(rad)];
    const turn = p.turn ? [p.turn[0] * k, p.turn[1] * k] : [0, 0];
    // torse tourné : les épaules suivent autour de l'axe vertical
    const yaw = (turn[0] / 360) * TAU;
    const sh: V = [0, 0, 0, 5 * (1 - Math.cos(yaw)), 0, 5 * Math.sin(yaw)];
    const bent = p.bend !== undefined || p.turn !== undefined;
    const arms = p.arms;
    const rArm = s(p.rArm || arms);
    const lArm = s(p.lArm || (arms && mir(arms)));
    push('head', t, p.head || bent ? add(s(p.head) || [], neck) : undefined);
    if (bent) push('body', t, [b, turn[0], turn[1], neck[3], neck[4], neck[5]]);
    if (rArm || bent) push('rightArm', t, add(add(rArm || [], shoulder), sh));
    if (lArm || bent) push('leftArm', t, add(add(lArm || [], shoulder), [0, 0, 0, -sh[3], 0, -sh[5]]));
    let rLeg = s(p.rLeg || p.legs);
    let lLeg = s(p.lLeg || (p.legs && mir(p.legs)));
    let root = last.root;
    if (p.squat !== undefined) {
      const d = Math.max(0, p.squat * k);
      const a = (-Math.acos(1 - Math.min(11, d) / 12) * 360) / TAU;
      rLeg = add(rLeg || [], [a, 0, 0]);
      lLeg = add(lLeg || [], [a, 0, 0]);
      root = add(root || [], [0, 0, 0, 0, d, d * 0.7]);
    }
    push('rightLeg', t, rLeg);
    push('leftLeg', t, lLeg);
    push('root', t, root);
  }
  return { id, duration, thumb, ...(o.loop ? { loop: true } : {}), tracks };
}

const loop = (id: string, duration: number, thumb: number, f: (t: number, u: number) => Posture, fps?: number) => make(id, duration, thumb, f, { loop: true, fps });
const once = (id: string, duration: number, thumb: number, f: (t: number, u: number) => Posture, soft = 0.3) => make(id, duration, thumb, f, { soft });

export const MORE_EMOTES: EmoteDef[] = [
  // ---------------------------------------------------------------- gestes
  once('yes', 1.6, 0.5, (t) => ({ head: [10 + 16 * sin(t * 1.9), 0, 0] }), 0.2),
  once('no', 1.7, 0.45, (t) => ({ head: [4, 30 * sin(t * 1.8), 0] }), 0.2),
  once('point', 1.8, 0.9, (t) => ({ rArm: [-88 - 4 * sin(t * 1.5), -6, 0], head: [2, 4, 0], turn: [8, 0] })),
  once('salute', 2, 1, () => ({ rArm: [-146, -30, 12], lArm: [0, 0, -2], head: [-4, 0, 0], legs: [0, 0, 1] }), 0.25),
  once('thanks', 2.4, 1.2, (t) => ({ rArm: [-58, -52, 0], lArm: [4, 0, -6], bend: 20 * hold(t, 0.4, 0.9, 1.5, 2), head: [22 * hold(t, 0.4, 0.9, 1.5, 2), 0, 0] })),
  once('facepalm', 2.2, 1.1, (t) => ({ rArm: [-128, -40, 0], head: [24, 7 * sin(t * 1.6), 0], bend: 8 }), 0.35),
  once('think', 3, 1.4, (t) => ({ rArm: [-122 + 3 * sin(t * 1.2), -32, 0], lArm: [-58, 62, 0], head: [8, 14, 7 + 2 * sin(t / 1.5)] }), 0.4),
  once('crossed', 3, 1.4, (t) => ({ rArm: [-66, -52, 0], lArm: [-74, 54, 0], head: [-8 + 2 * sin(t / 1.5), 0, 0], bend: -4 }), 0.4),
  once('flex', 2.4, 0.95, (t) => ({ arms: [-12, 0, 122 + 18 * Math.abs(sin(t * 0.9))], head: [-6, 34 * sin(t / 2.4), 0], bend: -6, legs: [0, 0, 9] })),
  once('heart', 2.6, 1.3, (t) => ({ arms: [-8, 0, 201], head: [-6, 0, 9 * sin(t / 1.3)], turn: [0, 5 * sin(t / 1.3)] }), 0.4),
  once('kiss', 2, 1.25, (t) => ({ rArm: lerp([-132, -34, 0], [-92, 10, 12], ramp(t, 0.75, 1.15)), head: [lerp([10], [-6], ramp(t, 0.75, 1.15))[0], 0, 8], bend: 10 * hold(t, 0.7, 1.1, 1.4, 1.8) })),
  once('selfie', 2.6, 1.3, (t) => ({ rArm: [-118, 16, 8], lArm: [-30, 0, -138 - 8 * sin(t * 1.2)], head: [-6, -14, 12], turn: [-10, 0] }), 0.35),
  once('yawn', 2.8, 1.2, (t) => ({ rArm: [-124, -34, 0], lArm: [-10, 0, -150 - 10 * sin(t / 1.4)], head: [-24, 0, 6], bend: -8 }), 0.5),
  once('stretch', 3.4, 0.9, (t) => ({ arms: [-4, 0, 186], turn: [0, 18 * sin(t / 2.2)], head: [-8, 0, 12 * sin(t / 2.2)] }), 0.45),
  once('cheers', 2.2, 1, (t) => ({ rArm: [lerp([-70], [-128], ramp(t, 0.9, 1.2))[0], -12, 0], head: [-18 * ramp(t, 0.9, 1.2), 0, 0], bend: -6 * ramp(t, 0.9, 1.2) })),
  once('dab', 1.7, 0.8, () => ({ rArm: [-96, -62, 0], lArm: [-14, 0, -118], head: [34, -38, 0], turn: [-10, 6] }), 0.22),
  once('stomp', 2, 0.5, (t) => ({ arms: [10, 0, 16], rLeg: [-52 * Math.max(0, sin(t * 1.5)), 0, 0], head: [22, 6 * sin(t * 6), 0], bend: 10, root: [0, 0, 0, 0.3 * sin(t * 9), 0, 0] }), 0.2),
  once('laugh', 2.8, 1, (t) => ({ arms: [-44, -40, 0], bend: 14 + 12 * sin(t * 0.7), head: [-14 + 9 * sin(t * 4), 0, 0], root: [0, 0, 0, 0, -0.7 * Math.abs(sin(t * 4)), 0] })),
  once('bravo', 2.2, 1, (t) => ({ arms: [-140 - 6 * sin(t * 3), -20 - 10 * sin(t * 3), 0], head: [-14, 0, 0], root: [0, 0, 0, 0, -1.4 * Math.abs(sin(t * 1.5)), 0] })),

  // ---------------------------------------------------------------- attitudes (en boucle)
  loop('sit', 4, 0.5, (_, u) => ({ legs: [-86, -10, 0], arms: [24, 0, 16], bend: -10 + sin(u), head: [4 + 3 * sin(u), 8 * sin(u), 0], root: [0, 0, 0, 0, 10, 3] }), 5),
  loop('chill', 4, 0.5, (_, u) => ({ arms: [-168, 0, 24], rLeg: [-34, 0, 6], lLeg: [-6 + 3 * sin(u * 2), 0, -4], head: [12, 0, 0], root: [-80, 0, 0, 0, -2, -13] }), 5),
  loop('sleep', 4, 1, (_, u) => ({ arms: [-4, 0, 9 + 2 * sin(u)], legs: [0, 0, 2], head: [0, 24, 0], root: [-90, 0, 0, 0, -2.2 - 0.2 * sin(u), -14] }), 4),
  loop('cry', 2, 0.5, (_, u) => ({ arms: [-128 + 5 * sin(u * 4), -34, 0], bend: 18 + 2 * sin(u * 2), head: [30 + 4 * sin(u * 4), 0, 0] })),
  loop('scared', 1, 0.2, (_, u) => ({ arms: [-118, -38, 0], bend: 14, head: [8, 14 * sin(u), 0], squat: 1.6, root: [0, 0, 0, 0.35 * sin(u * 7), 0, 0] }), 28),
  loop('levitate', 3, 0.75, (_, u) => ({ arms: [8, 0, 34 + 4 * sin(u)], rLeg: [12, 0, 3], lLeg: [-8, 0, -3], head: [-18, 0, 0], root: [0, 0, 0, 0, -9 - 2.2 * sin(u), 0] }), 7),
  loop('tpose', 3, 0.5, (_, u) => ({ arms: [0, 0, 90], head: [0, 0, 0], root: [0, 0, 0, 0, -0.8 - 0.8 * sin(u), 0] }), 5),

  // ---------------------------------------------------------------- sport
  loop('jumpingjack', 0.9, 0.45, (_, u) => {
    const k = (1 - cos(u)) / 2;
    return { arms: [0, 0, 12 + 152 * k], legs: [0, 0, 1 + 22 * k], root: [0, 0, 0, 0, -3.4 * Math.abs(sin(u)), 0] };
  }),
  loop('squat', 1.6, 0.8, (_, u) => {
    const k = (1 - cos(u)) / 2;
    return { arms: [-20 - 68 * k, 0, 0], bend: 22 * k, head: [-6 * k, 0, 0], squat: 6 * k };
  }),
  loop('pushups', 1.4, 0.2, (_, u) => {
    const h = 6.6 + 2.8 * cos(u);
    const a = 90 - (Math.asin(h / 22) * 360) / TAU;
    return { arms: [-a, 0, 26 - 14 * cos(u)], head: [-24, 0, 0], legs: [0, 0, 1], root: [a, 0, 0, 0, -1.6, 11] };
  }),
  loop('run', 0.62, 0.15, (_, u) => ({
    rArm: [58 * sin(u), 0, 4],
    lArm: [-58 * sin(u), 0, -4],
    rLeg: [-52 * sin(u), 0, 0],
    lLeg: [52 * sin(u), 0, 0],
    bend: 12,
    head: [4, 0, 0],
    root: [0, 0, 0, 0, -1.8 * Math.abs(cos(u)), 0],
  }), 22),
  loop('swim', 1.6, 0.3, (_, u) => ({
    rArm: [-360 * u, 0, 8],
    lArm: [-360 * (u + 0.5), 0, -8],
    rLeg: [20 * sin(u * 3), 0, 0],
    lLeg: [-20 * sin(u * 3), 0, 0],
    head: [-34, 26 * sin(u), 0],
    root: [84, 0, 9 * sin(u), 0, -9 - sin(u * 2), 13],
  }), 16),
  loop('boxing', 1, 0.16, (_, u) => {
    const r = Math.max(0, sin(u)) ** 2;
    const l = Math.max(0, sin(u + 0.5)) ** 2;
    return { rArm: lerp([-108, -26, 0], [-92, -8, 0, 0, 0, -4], r), lArm: lerp([-108, 26, 0], [-92, 8, 0, 0, 0, -4], l), turn: [26 * (r - l), 0], bend: 8, rLeg: [14, 0, 3], lLeg: [-14, 0, -3], root: [0, 0, 0, 0, -0.8 * Math.abs(sin(u * 2)), 0] };
  }, 20),
  once('kick', 1.6, 0.8, (t) => {
    const k = hold(t, 0.35, 0.7, 0.95, 1.3);
    return { rLeg: [-104 * k, 0, 6 * k], bend: -20 * k, arms: [-70, -20, 14], head: [10 * k, 0, 0] };
  }, 0.2),
  once('backflip', 1.5, 0.72, (t) => {
    const v = ramp(t, 0.3, 1.1);
    const up = Math.sin(clamp((t - 0.3) / 0.8) * Math.PI);
    const crouch = hold(t, 0, 0.22, 0.26, 0.36) + hold(t, 1.02, 1.14, 1.2, 1.45);
    return { arms: [-150 * up - 30 * crouch, 0, 10], legs: [-74 * up, 0, 0], squat: 4 * crouch, root: add(aroundX(-360 * v), [0, 0, 0, 0, -15 * up, 0]) };
  }, 0.05),
  once('frontflip', 1.5, 0.72, (t) => {
    const v = ramp(t, 0.3, 1.1);
    const up = Math.sin(clamp((t - 0.3) / 0.8) * Math.PI);
    const crouch = hold(t, 0, 0.22, 0.26, 0.36) + hold(t, 1.02, 1.14, 1.2, 1.45);
    return { arms: [-110 * up, 0, 8], legs: [-84 * up, 0, 0], bend: 20 * up, squat: 4 * crouch, root: add(aroundX(360 * v), [0, 0, 0, 0, -15 * up, 0]) };
  }, 0.05),
  once('cartwheel', 2.8, 0.55, (t) => {
    const a = ramp(t, 0.15, 1.2) - ramp(t, 1.55, 2.6);
    return { arms: [0, 0, 168], legs: [0, 0, 26 * Math.abs(Math.sin(a * Math.PI))], root: add(aroundZ(360 * a, 17), [0, 0, 0, 30 * a - 15, 0, 0].map((x, i) => (i === 3 ? x + 15 : x))) };
  }, 0.15),

  // ---------------------------------------------------------------- danses et musique (en boucle)
  loop('disco', 1.2, 0.02, (_, u) => {
    const k = (1 + cos(u)) / 2;
    return { rArm: lerp([-46, -54, 0], [-14, 0, 148], k), lArm: [10, 0, -38], turn: [lerp([14], [-12], k)[0], 6 * cos(u)], head: [0, lerp([18], [-22], k)[0], 0], rLeg: [0, 0, 8], lLeg: [-8 + 8 * cos(u), 0, -6] };
  }),
  loop('robot', 2.4, 0.3, (_, u) => {
    // mouvements saccadés : quatre poses tenues, passages brefs
    const q = Math.floor(u * 4) % 4;
    const k = ease(((u * 4) % 1) * 5);
    const poses: Posture[] = [
      { rArm: [-90, 0, 0], lArm: [0, 0, -8], head: [0, 30, 0] },
      { rArm: [-90, 0, 0], lArm: [-90, 0, 0], head: [0, 0, 0] },
      { rArm: [0, 0, 8], lArm: [-90, 0, 0], head: [0, -30, 0] },
      { rArm: [0, 0, 90], lArm: [0, 0, -90], head: [14, 0, 0] },
    ];
    const a = poses[(q + 3) % 4];
    const b = poses[q];
    return { rArm: lerp(a.rArm!, b.rArm!, k), lArm: lerp(a.lArm!, b.lArm!, k), head: lerp(a.head!, b.head!, k), turn: [lerp([[-8, 8, -8, 8][(q + 3) % 4]], [[-8, 8, -8, 8][q]], k)[0], 0] };
  }, 20),
  loop('twist', 0.9, 0.2, (_, u) => ({ rArm: [-62 + 24 * sin(u), -20, 14], lArm: [-62 - 24 * sin(u), 20, -14], turn: [26 * sin(u), 0], head: [4, -10 * sin(u), 0], legs: [0, 0, 5], squat: 1.6 + 0.8 * cos(u * 2), root: [0, -24 * sin(u), 0] }), 18),
  loop('ola', 1.4, 0.3, (_, u) => ({ rArm: [0, 0, 92 + 34 * sin(u)], lArm: [0, 0, -92 - 34 * sin(u + 0.5)], turn: [0, 8 * sin(u + 0.25)], head: [0, 0, 8 * sin(u + 0.1)], root: [0, 0, 0, 1.4 * sin(u + 0.25), 0, 0] })),
  loop('samba', 0.8, 0.1, (_, u) => ({ rArm: [-38 - 30 * sin(u), -16, 22], lArm: [-38 + 30 * sin(u), 16, -22], turn: [12 * sin(u), 10 * sin(u)], head: [0, 0, -8 * sin(u)], rLeg: [-16 * Math.max(0, sin(u)), 0, 2], lLeg: [-16 * Math.max(0, -sin(u)), 0, -2], root: [0, 14 * sin(u), 0, 1.4 * sin(u), -0.6 * Math.abs(sin(u * 2)), 0] }), 20),
  loop('shuffle', 0.8, 0.1, (_, u) => ({ rArm: [38 * sin(u), 0, 12], lArm: [-38 * sin(u), 0, -12], rLeg: [-38 * sin(u), 0, 3], lLeg: [38 * sin(u), 0, -3], bend: 8, root: [0, 18 * sin(u), 0, 0, -1.6 * Math.abs(sin(u)), 0] }), 20),
  loop('headbang', 0.6, 0.3, (_, u) => ({ head: [14 - 32 * cos(u), 0, 0], bend: 12 - 10 * cos(u), arms: [-58 - 10 * cos(u), -8, 10], legs: [0, 0, 10] }), 22),
  loop('airguitar', 0.8, 0.1, (_, u) => ({ rArm: [-34 + 20 * sin(u * 2), -40, 0], lArm: [-58, -8, -52 + 6 * sin(u)], bend: -14 + 4 * sin(u), head: [16 * Math.abs(sin(u)) - 4, 14, 0], rLeg: [-18, 0, 12], lLeg: [14, 0, -10], root: [0, 14, 0] }), 20),
  loop('drums', 0.8, 0.1, (_, u) => ({ rArm: [-72 - 34 * Math.max(0, sin(u * 2)), -14, 0], lArm: [-72 - 34 * Math.max(0, -sin(u * 2)), 14, 0], head: [8 + 8 * cos(u * 2), 12 * sin(u), 0], bend: 10, squat: 3 }), 22),
  loop('conductor', 1.8, 0.2, (_, u) => ({ rArm: [-98 + 22 * cos(u * 2), -14 + 24 * sin(u), 0], lArm: [-84 + 20 * sin(u * 2), 10 - 18 * sin(u), 0], head: [-4, 10 * sin(u), 0], bend: 4 * sin(u) })),
  loop('moonwalk', 1.4, 0.2, (_, u) => ({ rLeg: [-22 * sin(u), 0, 0, 0, 0, 1.4 * sin(u)], lLeg: [22 * sin(u), 0, 0, 0, 0, -1.4 * sin(u)], rArm: [20 * sin(u), 0, 5], lArm: [-20 * sin(u), 0, -5], bend: 10, head: [12, 0, 0], root: [0, 0, 0, 0, 0, 3 * sin(u + 0.2)] })),
  loop('breakdance', 1.1, 0.3, (_, u) => ({ arms: [0, 0, 118], rLeg: [24 * sin(u), 0, 38], lLeg: [-24 * sin(u), 0, -38], root: [180, 360 * u, 0, 0, -32, 0] }), 12),
  loop('worm', 1.2, 0.3, (_, u) => ({ arms: [-150 + 24 * sin(u), 0, 12], legs: [-18 * sin(u + 0.25), 0, 2], head: [-20 - 14 * sin(u), 0, 0], root: [90 + 11 * sin(u), 0, 0, 0, -2.6 - 1.6 * Math.abs(sin(u)), 14] }), 16),
  once('ballet', 3.2, 1.6, (t) => ({ arms: [-12, 0, 190 * ramp(t, 0.1, 0.8)], lLeg: [-34, 0, -26], head: [-8, 0, 0], root: [0, 720 * ramp(t, 0.5, 2.8), 0, 0, -1.4 * hold(t, 0.4, 0.8, 2.5, 2.9), 0] }), 0.4),

  // ---------------------------------------------------------------- personnages et aventure
  loop('zombie', 2, 0.3, (_, u) => ({ rArm: [-88 + 5 * sin(u), 4, 0], lArm: [-82 - 5 * sin(u), -4, 0], rLeg: [-20 * sin(u), 0, 0], lLeg: [20 * sin(u), 0, 0], bend: 6, head: [6, 0, 18], root: [0, 0, 5 * sin(u)] })),
  loop('chicken', 0.8, 0.12, (_, u) => ({ arms: [-10, 0, 52 + 30 * sin(u * 2)], bend: 20, head: [-18 + 24 * Math.max(0, sin(u)), 0, 0], rLeg: [-30 * Math.max(0, sin(u)), 0, 4], lLeg: [-30 * Math.max(0, -sin(u)), 0, -4], squat: 2, root: [0, 0, 0, 0, -0.8 * Math.abs(sin(u * 2)), 0] }), 22),
  loop('superfly', 3, 0.6, (_, u) => ({ rArm: [-176, 0, 4], lArm: [6, 0, -8], legs: [4, 0, 2], head: [-46, 0, 0], root: [78, 0, 14 * sin(u), 2 * sin(u), -14 - 2 * cos(u), 13] }), 7),
  loop('fishing', 3.6, 0.4, (t) => {
    const k = hold(t, 2.1, 2.35, 2.7, 3.3);
    return { rArm: [-58 - 62 * k, -14, 0], lArm: [-50 - 56 * k, 18, 0], bend: 6 - 18 * k, head: [10 - 12 * k, 0, 0], rLeg: [10 * k, 0, 2], lLeg: [-10 * k, 0, -2] };
  }, 8),
  loop('mining', 1.2, 0.3, (_, u) => {
    const k = u < 0.6 ? ease(u / 0.6) : 1 - ease((u - 0.6) / 0.25);
    return { arms: [-46 - 118 * k, -16, 0], bend: 24 - 30 * k, head: [10 - 18 * k, 0, 0], rLeg: [10, 0, 3], lLeg: [-12, 0, -3] };
  }, 20),
  loop('surf', 2.6, 0.5, (_, u) => ({ rArm: [0, 0, 82 + 14 * sin(u)], lArm: [0, 0, -82 + 14 * sin(u)], legs: [0, 0, 20], bend: 10, head: [0, 62, 0], root: [0, -70, 7 * sin(u), 0, -2 - 2 * sin(u * 2), 0] }), 8),
  loop('tornado', 0.5, 0.06, (_, u) => ({ arms: [0, 0, 90], legs: [0, 0, 3], head: [-6, 0, 0], root: [0, 360 * u, 0, 0, -2 - sin(u), 0] }), 16),
  once('archery', 2.6, 1.2, (t) => {
    const pull = ramp(t, 0.5, 1.1) * (1 - ramp(t, 1.5, 1.6));
    return { lArm: [-90, 4, 0], rArm: [-90, -38 + 62 * pull, 0], head: [0, -6, 0], turn: [20 * pull, 0], rLeg: [12, 0, 4], lLeg: [-12, 0, -4] };
  }),
  once('sword', 1.9, 0.62, (t) => {
    const a = hold(t, 0.15, 0.4, 0.45, 0.62);
    const b = hold(t, 0.7, 0.9, 0.95, 1.12);
    const c = hold(t, 1.15, 1.35, 1.4, 1.58);
    return { rArm: add([-62, -24, 0], [-100 * a - 110 * c, -34 * b, 78 * b]), lArm: [-20, 0, -24], turn: [-18 * a + 30 * b - 10 * c, 0], bend: 12 * (1 - a - c), rLeg: [-16, 0, 2], lLeg: [16, 0, -2] };
  }, 0.2),
  once('spell', 2.8, 1.7, (t) => {
    const gather = hold(t, 0.1, 0.8, 1.2, 1.45);
    const cast = hold(t, 1.2, 1.45, 2.1, 2.6);
    return { arms: add([-60 * gather, -44 * gather, 0], [-94 * cast, -6 * cast, 0]), head: [16 * gather - 8 * cast, 0, 0], bend: 10 * gather - 10 * cast, rLeg: [12 * cast, 0, 0], lLeg: [-10 * cast, 0, 0], root: [0, 0, 0, 0, -5 * hold(t, 0.4, 1.2, 1.9, 2.6), 0] };
  }, 0.15),
  once('ninja', 2.2, 1.3, (t) => {
    const k = ramp(t, 0.6, 0.85);
    return { rArm: lerp([-70, -44, 0], [-94, -4, 0], k), lArm: lerp([-70, 44, 0], [30, 0, -64], k), bend: 16 * k, head: [-4, 0, 0], rLeg: [-30 * k, 0, 4], lLeg: [34 * k, 0, -6], root: [0, 360 * ramp(t, 0.35, 0.85), 0, 0, 3.4 * k - 6 * hold(t, 0.35, 0.55, 0.6, 0.8), 0] };
  }, 0.2),
  once('landing', 2.4, 1, (t) => {
    const down = ramp(t, 0.12, 0.42);
    const pose = hold(t, 0.35, 0.5, 1.5, 2.1);
    return { rArm: [-56 * pose, 0, 4], lArm: [38 * pose, 0, -58 * pose], bend: 40 * pose, head: [(t < 1 ? 22 : 22 - 40 * ramp(t, 1, 1.3)) * pose, 0, 0], rLeg: [-64 * pose, 0, 8 * pose], lLeg: [30 * pose, 0, -8 * pose], root: [0, 0, 0, 0, -42 * (1 - down) * ramp(t, 0, 0.1) + 5.6 * pose, 0] };
  }, 0.05),
  once('rocket', 3.4, 1.7, (t) => {
    const shake = hold(t, 0.4, 0.8, 1.2, 1.4);
    const up = ramp(t, 1.25, 1.9) - ramp(t, 2.2, 3.1);
    return { arms: [0, 0, 6 + 172 * ramp(t, 1.1, 1.4)], squat: 4.5 * hold(t, 0.2, 0.9, 1.1, 1.3), head: [-14 * ramp(t, 1.1, 1.5), 0, 0], root: [0, 540 * 0, 0, 0.5 * shake * sin(t * 12), -34 * up, 0] };
  }, 0.2),
  once('teleport', 2, 0.55, (t) => {
    const k = hold(t, 0.2, 0.8, 1.1, 1.6);
    return { arms: [-20 * k, 0, 150 * k], head: [-16 * k, 0, 0], legs: [0, 0, 2], root: [0, 1080 * ramp(t, 0.2, 1.7), 0, 0, -10 * k, 0] };
  }, 0.15),
];

/** Outils d'écriture des émotes, pour les émotes réservées aux rôles (emotes-exclusives.ts). */
export const EMOTE_KIT = { once, loop, ramp, hold, sin, cos, lerp, add, clamp, ease, aroundX, aroundZ };
export type { Posture };
