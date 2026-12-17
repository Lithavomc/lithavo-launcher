// Émotes Lithavo : animations du joueur décrites par images clés, partagées par l'aperçu 3D du launcher et par
// le mod Lithavo Companion (qui les reçoit dans son fichier de configuration et les joue à l'identique).
//
// Repère du modèle de joueur de Minecraft, en pixels : y vers le bas, avant du joueur vers −z, bras droit du côté −x.
// Rotations en degrés, appliquées dans l'ordre du jeu (Z, Y, X) :
//  - bras droit : x < 0 lève le bras vers l'avant, z > 0 l'écarte sur le côté (90 = horizontal) ;
//  - jambes : x < 0 vers l'avant ; torse : x > 0 penché en avant ; tête : x > 0 regarde vers le bas.
// Chaque piste remplace l'animation du jeu pour sa partie (les autres parties gardent leur mouvement normal) ;
// `pos` décale le pivot de la partie depuis sa position de repos. La piste `root` déplace et tourne tout le joueur
// autour de ses pieds (pos y < 0 : vers le haut).
import type { Vec3 } from './cosmetics';
import { MORE_EMOTES } from './items/emotes';
import { BETA_EMOTES, PARTNER_EMOTES } from './items/emotes-exclusives';

export type EmotePart = 'head' | 'body' | 'rightArm' | 'leftArm' | 'rightLeg' | 'leftLeg' | 'root';
export const EMOTE_PARTS: EmotePart[] = ['head', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg', 'root'];

export interface EmoteKey {
  /** instant, en secondes depuis le début */
  t: number;
  rot?: Vec3;
  pos?: Vec3;
  /** passage linéaire vers l'image suivante (animations échantillonnées), au lieu d'une accélération douce */
  lin?: 1;
}

export interface EmoteDef {
  id: string;
  /** durée (s) ; pour une émote en boucle, durée d'un cycle (première et dernière images identiques) */
  duration: number;
  loop?: boolean;
  /** instant montré sur la vignette */
  thumb: number;
  tracks: Partial<Record<EmotePart, EmoteKey[]>>;
}

/** Fondu avec la posture normale au début et à la fin (s). */
export const EMOTE_BLEND = 0.2;

const k = (t: number, rot?: Vec3, pos?: Vec3): EmoteKey => ({ t, ...(rot ? { rot } : {}), ...(pos ? { pos } : {}) });
/** Même mouvement pour la partie symétrique (bras ou jambe gauche). */
const mirror = (keys: EmoteKey[]): EmoteKey[] =>
  keys.map((x) => ({ t: x.t, ...(x.rot ? { rot: [x.rot[0], -x.rot[1], -x.rot[2]] as Vec3 } : {}), ...(x.pos ? { pos: [-x.pos[0], x.pos[1], x.pos[2]] as Vec3 } : {}) }));

/** Flexion du torse autour des hanches (les pieds restent au sol) : décalage du cou et des épaules. */
function bend(deg: number) {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const neck: Vec3 = [0, 12 * (1 - c), -12 * s];
  const shoulder: Vec3 = [0, neck[1] + 2 * c - 2, neck[2] + 2 * s];
  return { neck, shoulder };
}

const round = (v: Vec3): Vec3 => v.map((n) => Math.round(n * 100) / 100) as Vec3;

function bow(): EmoteDef['tracks'] {
  const steps: Array<[number, number]> = [
    [0, 0],
    [0.7, 45],
    [1.6, 45],
    [2.4, 0],
    [2.6, 0],
  ];
  const tr: EmoteDef['tracks'] = { body: [], head: [], rightArm: [], leftArm: [] };
  for (const [t, a] of steps) {
    const { neck, shoulder } = bend(a);
    const f = a / 45;
    tr.body!.push(k(t, [a, 0, 0], round(neck)));
    tr.head!.push(k(t, [a * 1.12, 0, 0], round(neck)));
    // main droite sur le ventre, bras gauche dans le dos (les bras n'héritent pas de l'inclinaison du torse)
    tr.rightArm!.push(k(t, [12 * f, -30 * f, 0], round(shoulder)));
    tr.leftArm!.push(k(t, [65 * f, -28 * f, -4 * f], round([-shoulder[0], shoulder[1], shoulder[2]])));
  }
  return tr;
}

function clap(): EmoteDef['tracks'] {
  const arm: EmoteKey[] = [k(0, [0, 0, 0]), k(0.25, [-75, -12, 0])];
  for (let i = 0; i < 6; i++) arm.push(k(0.4 + i * 0.22, [-75, -24, 0]), k(0.51 + i * 0.22, [-75, -6, 0]));
  arm.push(k(1.8, [-75, -12, 0]), k(2.1, [0, 0, 0]));
  return { rightArm: arm, leftArm: mirror(arm) };
}

function wave(): EmoteDef['tracks'] {
  const arm: EmoteKey[] = [k(0, [0, 0, 0]), k(0.35, [-10, 0, 150])];
  [125, 158, 125, 158, 125].forEach((z, i) => arm.push(k(0.6 + i * 0.25, [-10, 0, z])));
  arm.push(k(1.85, [-10, 0, 150]), k(2.4, [0, 0, 0]));
  return { rightArm: arm };
}

function cheer(): EmoteDef['tracks'] {
  const arm: EmoteKey[] = [k(0, [0, 0, 0]), k(0.3, [-10, 0, 160])];
  const root: EmoteKey[] = [k(0, [0, 0, 0], [0, 0, 0])];
  for (let i = 0; i < 3; i++) {
    const t = 0.55 + i * 0.5;
    arm.push(k(t, [-10, 0, 140]), k(t + 0.25, [-10, 0, 165]));
    root.push(k(t, [0, 0, 0], [0, 0, 0]), k(t + 0.13, [0, 0, 0], [0, -4, 0]), k(t + 0.25, [0, 0, 0], [0, 0, 0]));
  }
  arm.push(k(2.4, [0, 0, 0]));
  root.push(k(2.4, [0, 0, 0], [0, 0, 0]));
  return {
    rightArm: arm,
    leftArm: mirror(arm),
    root,
    head: [k(0, [0, 0, 0]), k(0.3, [-20, 0, 0]), k(1.8, [-20, 0, 0]), k(2.4, [0, 0, 0])],
  };
}

function spin(): EmoteDef['tracks'] {
  const arm: EmoteKey[] = [k(0, [0, 0, 0]), k(0.25, [0, 0, 85]), k(1.45, [0, 0, 85]), k(1.8, [0, 0, 0])];
  return {
    root: [k(0, [0, 0, 0], [0, 0, 0]), k(0.25, [0, 0, 0], [0, 0, 0]), k(0.85, [0, 180, 0], [0, -2, 0]), k(1.45, [0, 360, 0], [0, 0, 0]), k(1.8, [0, 360, 0], [0, 0, 0])],
    rightArm: arm,
    leftArm: mirror(arm),
    leftLeg: [k(0, [0, 0, 0]), k(0.25, [-25, 0, -8]), k(1.45, [-25, 0, -8]), k(1.8, [0, 0, 0])],
  };
}

function shrug(): EmoteDef['tracks'] {
  const arm: EmoteKey[] = [k(0, [0, 0, 0], [0, 0, 0]), k(0.35, [-35, 0, 30], [0, -1, 0]), k(1.2, [-35, 0, 30], [0, -1, 0]), k(1.8, [0, 0, 0], [0, 0, 0])];
  return { rightArm: arm, leftArm: mirror(arm), head: [k(0, [0, 0, 0]), k(0.35, [0, 0, 12]), k(1.2, [0, 0, 12]), k(1.8, [0, 0, 0])] };
}

function dance(): EmoteDef['tracks'] {
  const up: Vec3 = [-10, 0, 140];
  const across: Vec3 = [-50, -25, 10];
  return {
    rightArm: [k(0, up), k(0.3, across), k(0.6, up), k(0.9, across), k(1.2, up)],
    leftArm: mirror([k(0, across), k(0.3, [-10, 0, 60]), k(0.6, across), k(0.9, [-10, 0, 60]), k(1.2, across)]),
    body: [k(0, [0, 0, -6]), k(0.3, [0, 0, 0]), k(0.6, [0, 0, 6]), k(0.9, [0, 0, 0]), k(1.2, [0, 0, -6])],
    head: [k(0, [0, 0, 5]), k(0.3, [6, 0, 0]), k(0.6, [0, 0, -5]), k(0.9, [6, 0, 0]), k(1.2, [0, 0, 5])],
    rightLeg: [k(0, [-15, 0, 0]), k(0.3, [0, 0, 0]), k(0.6, [10, 0, 0]), k(0.9, [0, 0, 0]), k(1.2, [-15, 0, 0])],
    leftLeg: [k(0, [10, 0, 0]), k(0.3, [0, 0, 0]), k(0.6, [-15, 0, 0]), k(0.9, [0, 0, 0]), k(1.2, [10, 0, 0])],
    root: [k(0, [0, -12, 0]), k(0.6, [0, 12, 0]), k(1.2, [0, -12, 0])],
  };
}

function meditate(): EmoteDef['tracks'] {
  // assis en tailleur, en lévitation légère
  const leg: EmoteKey[] = [k(0, [-90, -20, 0]), k(3, [-90, -20, 0])];
  const arm: EmoteKey[] = [k(0, [-35, 0, 12]), k(1.5, [-32, 0, 14]), k(3, [-35, 0, 12])];
  return {
    root: [k(0, [0, 0, 0], [0, 5, 0]), k(1.5, [0, 0, 0], [0, 3, 0]), k(3, [0, 0, 0], [0, 5, 0])],
    rightLeg: leg,
    leftLeg: mirror(leg),
    rightArm: arm,
    leftArm: mirror(arm),
    head: [k(0, [8, 0, 0]), k(1.5, [5, 0, 0]), k(3, [8, 0, 0])],
    body: [k(0, [0, 0, 0]), k(3, [0, 0, 0])],
  };
}

export const EMOTES: EmoteDef[] = [
  { id: 'wave', duration: 2.4, thumb: 0.6, tracks: wave() },
  { id: 'shrug', duration: 1.8, thumb: 0.8, tracks: shrug() },
  { id: 'clap', duration: 2.1, thumb: 0.4, tracks: clap() },
  { id: 'bow', duration: 2.6, thumb: 1, tracks: bow() },
  { id: 'cheer', duration: 2.4, thumb: 0.68, tracks: cheer() },
  { id: 'spin', duration: 1.8, thumb: 0.32, tracks: spin() },
  { id: 'dance', duration: 1.2, loop: true, thumb: 0, tracks: dance() },
  { id: 'meditate', duration: 3, loop: true, thumb: 0.75, tracks: meditate() },
  ...MORE_EMOTES,
  // réservées aux rôles (boutique : ROLE_ITEMS) ; le jeu doit les connaître pour les jouer chez les autres
  ...PARTNER_EMOTES,
  ...BETA_EMOTES,
];

export const emoteById = (id: string) => EMOTES.find((e) => e.id === id);

// ------------------------------------------------------------------ lecture (même calcul que le mod)

export interface PartPose {
  rot: Vec3;
  pos: Vec3;
}

const smooth = (u: number) => u * u * (3 - 2 * u);
/** Angle ramené dans [−180, 180[ : un tour complet finit à 0 (pas de retour en arrière pendant le fondu). */
export const wrapDeg = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

function sample(keys: EmoteKey[], t: number, field: 'rot' | 'pos'): Vec3 {
  const val = (x: EmoteKey): Vec3 => x[field] || [0, 0, 0];
  if (t <= keys[0].t) return val(keys[0]);
  const last = keys[keys.length - 1];
  if (t >= last.t) return val(last);
  let i = 0;
  while (i < keys.length - 2 && t >= keys[i + 1].t) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const v = (t - a.t) / (b.t - a.t);
  const u = a.lin ? v : smooth(v);
  const va = val(a);
  const vb = val(b);
  return [va[0] + (vb[0] - va[0]) * u, va[1] + (vb[1] - va[1]) * u, va[2] + (vb[2] - va[2]) * u];
}

/** Posture de l'émote après `elapsed` secondes ; `weight` (0..1) est le fondu avec la posture normale. */
export function emotePose(def: EmoteDef, elapsed: number): { parts: Partial<Record<EmotePart, PartPose>>; weight: number; done: boolean } {
  const done = !def.loop && elapsed >= def.duration;
  const t = def.loop ? elapsed % def.duration : Math.min(elapsed, def.duration);
  const wIn = Math.min(1, Math.max(0, elapsed / EMOTE_BLEND));
  const wOut = def.loop ? 1 : Math.min(1, Math.max(0, (def.duration - elapsed) / EMOTE_BLEND));
  const parts: Partial<Record<EmotePart, PartPose>> = {};
  for (const p of EMOTE_PARTS) {
    const keys = def.tracks[p];
    if (!keys?.length) continue;
    const r = sample(keys, t, 'rot');
    parts[p] = { rot: [wrapDeg(r[0]), wrapDeg(r[1]), wrapDeg(r[2])], pos: sample(keys, t, 'pos') };
  }
  return { parts, weight: Math.min(wIn, wOut), done };
}

/** Touches proposées pour la roue des émotes (libres dans les commandes par défaut du jeu) et leur code GLFW. */
export const EMOTE_KEYS = ['B', 'G', 'H', 'J', 'K', 'M', 'N', 'O', 'R', 'U', 'V', 'Y', 'Z'];
export const glfwKey = (k: string) => (/^[A-Z]$/.test(k) ? k.charCodeAt(0) : 66);
export const MAX_WHEEL = 8;
