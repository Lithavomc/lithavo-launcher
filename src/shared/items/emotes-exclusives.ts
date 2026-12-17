// Émotes réservées aux rôles Lithavo : cinq pour les partenaires, cinq pour les bêta-testeurs. Mêmes repères et
// mêmes outils que les autres émotes (emotes.ts) ; toutes ces animations sont originales.
import type { EmoteDef } from '../emotes';
import { EMOTE_KIT } from './emotes';

const { once, loop, ramp, hold, sin, lerp, add, clamp } = EMOTE_KIT;

/** pseudo-hasard stable (même image à chaque lecture), entre −1 et 1 */
const jitter = (step: number, k: number) => {
  const x = Math.sin(step * 12.9898 + k * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};

export const PARTNER_EMOTES: EmoteDef[] = [
  /** révérence de cour : main sur le cœur, pas en arrière, puis le bras s'ouvre pendant le salut */
  once('royal-bow', 3, 1.45, (t) => {
    const hand = hold(t, 0.15, 0.6, 2.2, 2.7);
    const bow = hold(t, 0.6, 1.15, 1.9, 2.5);
    return {
      rArm: add([-58 * hand, -52 * hand, 0], [6 * bow, 64 * bow, 34 * bow]),
      lArm: [14 * bow, 0, -36 * bow],
      rLeg: [-8 * bow, 0, 2],
      lLeg: [26 * bow, 0, -4],
      bend: 46 * bow,
      head: [14 * bow, 0, 0],
    };
  }),
  /** victoire : petit élan, saut bras en V, deux poings levés à la réception */
  once('victory', 2.4, 0.62, (t) => {
    const jump = Math.max(0, Math.sin(clamp((t - 0.28) / 0.5) * Math.PI));
    const pump = hold(t, 0.95, 1.08, 1.14, 1.28) + hold(t, 1.42, 1.55, 1.61, 1.75);
    const crouch = hold(t, 0, 0.18, 0.22, 0.3) + hold(t, 0.76, 0.84, 0.88, 0.98);
    return { arms: [-12, 0, 148 - 26 * pump], head: [-22, 0, 0], bend: -8, legs: [-24 * jump, 0, 6], squat: 3 * crouch, root: [0, 0, 0, 0, -8 * jump, 0] };
  }, 0.15),
  /** bienvenue : bras grands ouverts, léger salut, puis la main droite invite à entrer */
  once('welcome', 2.8, 1.75, (t) => {
    const open = hold(t, 0.1, 0.6, 2.2, 2.7);
    const nod = hold(t, 0.45, 0.8, 0.95, 1.25);
    const invite = ramp(t, 1.15, 1.6) * (1 - ramp(t, 2.05, 2.45));
    return {
      rArm: add([-30 * open, 0, 66 * open], [-44 * invite, -46 * invite, -34 * invite]),
      lArm: [-30 * open, 0, -66 * open],
      bend: 12 * nod,
      head: [-8 * open + 14 * nod, -18 * invite, 0],
      turn: [-14 * invite, 0],
    };
  }),
  /** sous les projecteurs : main sur la hanche, l'autre vers le ciel, un tour lent sur soi */
  loop('spotlight', 4, 0.12, (_, u) => ({
    rArm: [-168 + 6 * sin(u * 2), -8, 12],
    lArm: [-18, 42, -52],
    head: [-18, 0, 0],
    rLeg: [0, 0, 4],
    lLeg: [-10, 0, -8],
    root: [0, 360 * u, 0, 0, -0.6 * Math.abs(sin(u * 4)), 0],
  }), 10),
  /** spectacle : mains frémissantes, pas chassés d'un côté à l'autre */
  loop('showtime', 1.6, 0.25, (_, u) => ({
    arms: [-122 + 10 * sin(u * 8), -30, 40 + 8 * sin(u * 8)],
    turn: [16 * sin(u), 0],
    rLeg: [-22 * Math.max(0, sin(u)), 0, 10],
    lLeg: [-22 * Math.max(0, -sin(u)), 0, -10],
    head: [-6, -14 * sin(u), 0],
    root: [0, 0, 0, 2.4 * sin(u), -Math.abs(sin(u * 2)), 0],
  }), 20),
];

export const BETA_EMOTES: EmoteDef[] = [
  /** bogue d'affichage : la posture saute d'une image à l'autre, le corps se décale par à-coups */
  loop('glitch', 1.6, 0.4, (_, u) => {
    const step = Math.floor(u * 16);
    const r = (k: number) => jitter(step, k);
    const calm = step % 5 === 0 ? 0 : 1;
    return {
      head: [18 * r(1) * calm, 40 * r(2) * calm, 14 * r(3) * calm],
      rArm: [-60 + 50 * r(4), 0, 22 * r(5)],
      lArm: [-60 + 50 * r(6), 0, -22 * r(7)],
      turn: [18 * r(8) * calm, 0],
      root: [0, 0, 0, 1.4 * r(9) * calm, 0, 0],
    };
  }, 16),
  /** débogage : on tape au clavier, on s'arrête, on se gratte la tête, on reprend */
  loop('debug', 3, 0.3, (t, u) => {
    const scratch = hold(t, 1.8, 2, 2.55, 2.8);
    const type = 1 - scratch;
    return {
      rArm: lerp([-52 - 12 * Math.max(0, sin(u * 12)), -20, 0], [-150, -40, 22 + 10 * sin(u * 18)], scratch),
      lArm: [(-52 - 12 * Math.max(0, -sin(u * 12))) * type - 8 * scratch, 20 * type, 0],
      bend: 14 * type,
      head: [22 * type - 6 * scratch, 0, 10 * scratch],
    };
  }, 18),
  /** eurêka : la main au menton, puis l'index levé et un bond */
  once('eureka', 2.6, 1.55, (t) => {
    const think = hold(t, 0.1, 0.4, 1.1, 1.25);
    const idea = hold(t, 1.15, 1.35, 2.1, 2.5);
    const jump = Math.max(0, Math.sin(clamp((t - 1.2) / 0.42) * Math.PI));
    return {
      rArm: add([-122 * think, -32 * think, 0], [-176 * idea, -6 * idea, 8 * idea]),
      lArm: [-58 * think, 62 * think, 0],
      head: [8 * think - 18 * idea, 14 * think, 7 * think],
      root: [0, 0, 0, 0, -4 * jump, 0],
    };
  }, 0.2),
  /** balayage : bras tendu comme un scanner, le buste et la tête suivent lentement */
  loop('scan', 3, 0.25, (_, u) => ({ rArm: [-90, -30 * sin(u), 0], lArm: [-28, 20, -10], turn: [-30 * sin(u), 0], head: [6, -22 * sin(u), 0], bend: 6 }), 12),
  /** redémarrage : on s'éteint, affaissé, deux sursauts, puis on se relève et on s'étire */
  once('reboot', 3.6, 1.2, (t) => {
    const off = hold(t, 0.2, 0.7, 1.7, 2.5);
    const kick = hold(t, 1.75, 1.82, 1.86, 1.95) + hold(t, 2.05, 2.12, 2.16, 2.25);
    const stretch = hold(t, 2.6, 2.85, 3.05, 3.4);
    return {
      arms: [8 * off, 0, 4 * off + 160 * stretch],
      bend: 50 * off - 18 * kick,
      head: [40 * off - 16 * kick - 10 * stretch, 0, 0],
      squat: 3 * off,
      root: [0, 0, 0, 0, -1.4 * kick, 0],
    };
  }, 0.2),
];
