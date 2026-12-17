// Défis de la semaine : trois défis (facile, moyen, difficile) tirés chaque lundi, les mêmes pour tous les joueurs,
// et un bonus quand les trois sont réussis. Tout se calcule à partir du journal des parties et des achats.
//
// Le solde est recalculé depuis le début à chaque lecture : les défis d'une semaine passée ne doivent donc jamais
// changer. Pour modifier la liste, AJOUTER un groupe dans POOLS avec sa semaine de départ, sans toucher aux anciens.

export type WeeklyKind = 'hours' | 'days' | 'sessions' | 'instances' | 'longest' | 'servers' | 'weekend' | 'unlock';
/** beta : défi en plus, réservé aux rôles Lithavo (bêta-testeurs, partenaires, administrateur) */
export type WeeklyTier = 'easy' | 'medium' | 'hard' | 'beta';
export interface WeeklyChallenge {
  id: string;
  kind: WeeklyKind;
  tier: WeeklyTier;
  /** heures (hours, longest, weekend), jours (days), nombre (autres) */
  goal: number;
  reward: number;
}

/** lundi de la première semaine avec des défis */
export const WEEKLY_START = '2026-12-14';
export const WEEKLY_BONUS = 250;
const REWARD: Record<WeeklyTier, number> = { easy: 150, medium: 300, hard: 600, beta: 400 };
export const WEEKLY_TIERS: Array<Exclude<WeeklyTier, 'beta'>> = ['easy', 'medium', 'hard'];

/**
 * Défi bêta : il pousse à essayer le launcher dans des situations variées (plusieurs instances, serveurs, longues
 * parties). Tiré à part des trois défis, il ne compte pas pour le bonus de la semaine.
 */
const BETA_GOALS: Goals = [
  ['instances', 3],
  ['servers', 3],
  ['sessions', 6],
  ['longest', 2],
  ['days', 5],
];
export function betaChallenge(week: string): WeeklyChallenge {
  let h = 0;
  for (const ch of week) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  // une autre sorte que les trois défis de la semaine
  const used = new Set(weeklyChallenges(week).map((c) => c.kind));
  const pool = BETA_GOALS.filter(([k]) => !used.has(k));
  const [kind, goal] = pool[h % pool.length];
  return { id: `${week}:beta`, kind, tier: 'beta', goal, reward: REWARD.beta };
}

type Goals = Array<[WeeklyKind, number]>;
const POOLS: Array<{ from: string; goals: Record<Exclude<WeeklyTier, 'beta'>, Goals> }> = [
  {
    from: WEEKLY_START,
    goals: {
      easy: [['days', 2], ['hours', 1], ['sessions', 3], ['unlock', 1], ['weekend', 0.5]],
      medium: [['days', 4], ['hours', 4], ['instances', 2], ['longest', 1.5], ['servers', 2]],
      hard: [['days', 6], ['hours', 10], ['longest', 3], ['weekend', 4]],
    },
  },
];

const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** Lundi (AAAA-MM-JJ, heure locale) de la semaine qui contient cet instant. */
export function weekOf(t: number): string {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return key(d);
}
/** Bornes d'une semaine, justes aussi les semaines de changement d'heure. */
export function weekRange(week: string): { start: number; end: number; days: string[] } {
  const days: string[] = [];
  const d = dateOf(week);
  const start = d.getTime();
  for (let i = 0; i < 7; i++) {
    days.push(key(d));
    d.setDate(d.getDate() + 1);
  }
  return { start, end: d.getTime(), days };
}
/** Semaines avec des défis, de la première (ou de `from`) à celle qui contient `now`. */
export function weeksUntil(now: number, from = WEEKLY_START): string[] {
  const last = weekOf(now);
  const out: string[] = [];
  const d = dateOf(from > WEEKLY_START ? from : WEEKLY_START);
  while (key(d) <= last) {
    out.push(key(d));
    d.setDate(d.getDate() + 7);
  }
  return out;
}

/** Défis de la semaine : tirage déterministe, trois sortes différentes. */
export function weeklyChallenges(week: string): WeeklyChallenge[] {
  const pool = [...POOLS].reverse().find((p) => p.from <= week);
  if (!pool) return [];
  let h = 2166136261;
  for (const ch of week) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const rand = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
  const used = new Set<WeeklyKind>();
  return WEEKLY_TIERS.map((tier) => {
    const choice = pool.goals[tier].filter(([k]) => !used.has(k));
    const [kind, goal] = choice[Math.floor(rand() * choice.length)];
    used.add(kind);
    return { id: `${week}:${tier}`, kind, tier, goal, reward: REWARD[tier] };
  });
}
