// Boutique Lithavo : le solde d'éclats est recalculé à partir du journal des parties lancées par Lithavo
// (stats/sessions.jsonl) et des défis ; seuls les achats sont enregistrés (shop.json). Rien ne s'achète avec de
// l'argent réel et rien ne quitte ce PC.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ShopState } from '../shared/types';
import { ACHIEVEMENTS, CATALOG, ECONOMY, dailyBonus, featuredPrice, itemById, itemIdOf, pickFeatured, priceOf, roleItems, type AchievementKind, type ShopSlot } from '../shared/shop';
import { WEEKLY_BONUS, betaChallenge, type WeeklyChallenge, weekOf, weekRange, weeklyChallenges, weeksUntil, type WeeklyKind } from '../shared/weekly';
import { P, bus, serialize, writeJson } from './util';
import { getSettings } from './settings';
import { roleOf } from './role-state';
import { dayKey, readSessions, startOfDay, type SessionLine } from './playstats';
import { tr } from './i18n';

interface Purchase {
  id: string;
  price: number;
  at: number;
}
interface ShopFile {
  version: 1;
  created: number;
  /** objets déjà équipés avant l'ouverture de la boutique : ils restent acquis */
  gifts: string[];
  purchases: Purchase[];
  /** éclats offerts hors temps de jeu : code partenaire (une fois par compte, confirmé par l'API Lithavo) */
  extras?: Extra[];
  /** semaines (lundi AAAA-MM-JJ) dont le défi bêta a été réussi avec un rôle Lithavo */
  betaWeeks?: string[];
}
interface Extra {
  kind: 'partner-code';
  amount: number;
  at: number;
  /** nom du partenaire, pour l'historique */
  from: string;
}

const file = () => path.join(P.root, 'shop.json');
let cache: ShopFile | null = null;
let loading: Promise<ShopFile> | null = null;

async function readOrCreate(): Promise<ShopFile> {
  let txt: string | null = null;
  try {
    txt = await fsp.readFile(file(), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  if (txt !== null) {
    try {
      const j = JSON.parse(txt);
      return {
        version: 1,
        created: Number(j.created) || Date.now(),
        gifts: (Array.isArray(j.gifts) ? j.gifts : []).filter((id: unknown) => typeof id === 'string' && itemById(id)),
        purchases: (Array.isArray(j.purchases) ? j.purchases : []).filter(
          (p: any) => p && typeof p.id === 'string' && itemById(p.id) && Number.isFinite(p.price) && p.price >= 0 && Number.isFinite(p.at),
        ),
        extras: (Array.isArray(j.extras) ? j.extras : [])
          .filter((x: any) => x && x.kind === 'partner-code' && Number.isFinite(x.amount) && x.amount >= 0 && x.amount <= 10_000 && Number.isFinite(x.at))
          .map((x: any) => ({ kind: x.kind, amount: x.amount, at: x.at, from: String(x.from ?? '').slice(0, 48) })),
        betaWeeks: (Array.isArray(j.betaWeeks) ? j.betaWeeks : []).filter((w: unknown) => typeof w === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(w)),
      };
    } catch {
      // fichier illisible : gardé à côté pour pouvoir le récupérer, registre recréé
      await fsp.rename(file(), `${file()}.illisible-${Date.now()}`).catch(() => {});
    }
  }
  // ouverture de la boutique : ce qui était déjà équipé reste acquis
  const c = getSettings().cosmetics;
  const gifts = (Object.keys(c) as ShopSlot[])
    .map((slot) => itemIdOf(slot, c[slot]))
    .filter((id): id is string => !!id && !!itemById(id) && !itemById(id)!.free);
  const f: ShopFile = { version: 1, created: Date.now(), gifts, purchases: [] };
  await writeJson(file(), f);
  return f;
}

function load(): Promise<ShopFile> {
  if (cache) return Promise.resolve(cache);
  return (loading ??= readOrCreate()
    .then((f) => (cache = f))
    .finally(() => (loading = null)));
}

/** Objets possédés ; avec ceux du rôle Lithavo du compte actif, sauf pour les succès (qui ne comptent que la boutique). */
function ownedOf(f: ShopFile, withRole = true) {
  return new Set([
    ...CATALOG.filter((i) => i.free).map((i) => i.id),
    ...f.gifts,
    ...f.purchases.map((p) => p.id),
    ...(withRole ? roleItems(roleOf().role).map((i) => i.id) : []),
  ]);
}

/** Objets débloqués (offerts, acquis à l'ouverture de la boutique, achetés). */
export async function ownedItems(): Promise<Set<string>> {
  return ownedOf(await load());
}

// ------------------------------------------------------------------ calcul du solde

/** Temps de jeu compté : parties d'au moins 2 min, chevauchements fusionnés (deux jeux ouverts ne comptent qu'une fois). */
function playIntervals(sessions: SessionLine[], now: number) {
  const iv = sessions
    .map((s) => [s.s, Math.min(now, s.s + s.d * 1000)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of iv) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

function secondsPerDay(iv: Array<[number, number]>) {
  const map = new Map<string, number>();
  for (const [a, b] of iv) {
    let t = a;
    while (t < b) {
      const d = new Date(t);
      d.setHours(24, 0, 0, 0);
      const next = Math.min(b, d.getTime());
      map.set(dayKey(t), (map.get(dayKey(t)) || 0) + (next - t) / 1000);
      t = next;
    }
  }
  return map;
}

const noonOf = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12).getTime();
};

/** Défis d'une semaine et leur avancement. */
function weekState(week: string, counted: SessionLine[], perDay: Map<string, number>, f: ShopFile) {
  const { start, end, days } = weekRange(week);
  const inWeek = counted.filter((s) => s.s >= start && s.s < end);
  const seconds = days.map((d) => perDay.get(d) || 0);
  const progress: Record<WeeklyKind, number> = {
    hours: seconds.reduce((a, b) => a + b, 0) / 3600,
    days: seconds.filter((s) => s >= ECONOMY.activeDay).length,
    sessions: inWeek.filter((s) => s.d >= ECONOMY.activeDay).length,
    instances: new Set(inWeek.map((s) => s.i)).size,
    longest: inWeek.reduce((m, s) => Math.max(m, s.d), 0) / 3600,
    servers: inWeek.filter((s) => s.v && s.d >= ECONOMY.activeDay).length,
    weekend: (seconds[5] + seconds[6]) / 3600,
    unlock: f.purchases.filter((p) => p.at >= start && p.at < end).length,
  };
  const state = (c: WeeklyChallenge) => ({ ...c, progress: Math.min(c.goal, progress[c.kind]), done: progress[c.kind] >= c.goal });
  const regular = weeklyChallenges(week).map(state);
  const bonusDone = regular.length > 0 && regular.every((i) => i.done);
  // Défi bêta en plus : la semaine en cours pour un rôle Lithavo, et les semaines où il a été réussi avec un rôle
  // (gardées dans betaWeeks : un rôle retiré ne reprend pas les éclats gagnés).
  const beta = (week === weekOf(Date.now()) && !!roleOf().role) || !!f.betaWeeks?.includes(week);
  const items = beta ? [...regular, state(betaChallenge(week))] : regular;
  return { week, until: end, items, bonus: WEEKLY_BONUS, bonusDone, earned: items.reduce((a, i) => a + (i.done ? i.reward : 0), 0) + (bonusDone ? WEEKLY_BONUS : 0) };
}

export function compute(sessions: SessionLine[], f: ShopFile, now = Date.now()): ShopState {
  const counted = sessions.filter((s) => s.d >= ECONOMY.minSession && s.s <= now);
  const iv = playIntervals(counted, now);
  const perDay = secondsPerDay(iv);
  const days = [...perDay].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const today = dayKey(now);
  let play = 0;
  let bonus = 0;
  let streak = 0;
  let best = 0;
  let lastActive = NaN;
  let todayInfo: ShopState['today'] = { seconds: 0, play: 0, cap: ECONOMY.dailyCap, bonus: 0, active: false };
  for (const [key, sec] of days) {
    const earn = Math.min(ECONOMY.dailyCap, Math.floor(sec / 60) * ECONOMY.perMinute);
    play += earn;
    let b = 0;
    if (sec >= ECONOMY.activeDay) {
      const noon = noonOf(key);
      streak = Math.round((noon - lastActive) / 86400e3) === 1 ? streak + 1 : 1;
      lastActive = noon;
      best = Math.max(best, streak);
      b = dailyBonus(streak);
      bonus += b;
    }
    if (key === today) todayInfo = { seconds: Math.round(sec), play: earn, cap: ECONOMY.dailyCap, bonus: b, active: b > 0 };
  }
  // série en cours : elle finit aujourd'hui, ou hier (elle peut encore continuer aujourd'hui)
  const gap = Math.round((noonOf(today) - lastActive) / 86400e3);
  const current = gap === 0 || gap === 1 ? streak : 0;

  const owned = ownedOf(f);
  const bought = ownedOf(f, false);
  const totalSeconds = iv.reduce((a, [s, e]) => a + (e - s) / 1000, 0);
  const progress: Record<AchievementKind, number> = {
    sessions: counted.length,
    hours: totalSeconds / 3600,
    streak: best,
    instances: new Set(counted.map((s) => s.i)).size,
    longest: counted.reduce((m, s) => Math.max(m, s.d), 0) / 3600,
    owned: bought.size,
    emotes: [...bought].filter((id) => id.startsWith('emote:')).length,
    days: days.filter(([, sec]) => sec >= ECONOMY.activeDay).length,
  };
  const achievements = ACHIEVEMENTS.map((a) => ({ id: a.id, goal: a.goal, reward: a.reward, progress: Math.min(a.goal, progress[a.kind]), done: progress[a.kind] >= a.goal }));
  const fromAchievements = achievements.reduce((s, a) => s + (a.done ? a.reward : 0), 0);
  const spent = f.purchases.reduce((s, p) => s + p.price, 0);

  // défis de la semaine : chaque semaine passée garde ce qu'elle a rapporté
  const weeks = weeksUntil(now, weekOf(Math.min(counted[0]?.s ?? now, f.purchases[0]?.at ?? now))).map((w) => weekState(w, counted, perDay, f));
  const fromWeekly = weeks.reduce((a, w) => a + w.earned, 0);
  const { earned: _earned, ...weekly } = weeks[weeks.length - 1] ?? weekState(weekOf(now), counted, perDay, f);

  // vitrine du jour : tirée parmi les objets pas encore débloqués au début de la journée (un achat ne la rebat pas)
  const dayStart = startOfDay(now);
  const ownedAtDayStart = new Set([...f.gifts, ...f.purchases.filter((p) => p.at < dayStart).map((p) => p.id)]);
  const featured = pickFeatured(
    today,
    CATALOG.filter((i) => !i.free && !ownedAtDayStart.has(i.id)),
  ).map((i) => ({ id: i.id, price: featuredPrice(i) }));
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  // aperçu pour les rôles : vitrines de demain et d'après-demain, d'après les objets débloqués aujourd'hui
  const ownedNow = new Set([...f.gifts, ...f.purchases.map((p) => p.id)]);
  const upcoming = roleOf().role
    ? [1, 2].map((k) => {
        const d = new Date(now);
        d.setDate(d.getDate() + k);
        const day = dayKey(d.getTime());
        return { day, items: pickFeatured(day, CATALOG.filter((i) => !i.free && !ownedNow.has(i.id))).map((i) => ({ id: i.id, price: featuredPrice(i) })) };
      })
    : undefined;

  const partner = (f.extras ?? []).reduce((a, x) => a + x.amount, 0);
  const total = play + bonus + fromAchievements + fromWeekly + partner;
  return {
    balance: Math.max(0, total - spent),
    earned: { play, bonus, achievements: fromAchievements, weekly: fromWeekly, partner, total },
    spent,
    today: todayInfo,
    streak: current,
    nextBonus: dailyBonus(current + 1),
    owned: [...owned],
    purchases: [...f.purchases],
    featured,
    featuredUntil: midnight.getTime(),
    upcoming,
    achievements,
    weekly,
    since: counted[0]?.s,
  };
}

export async function shopState(): Promise<ShopState> {
  const [f, sessions] = await Promise.all([load(), readSessions()]);
  const st = compute(sessions, f);
  // défi bêta réussi cette semaine : noté, pour que ses éclats restent acquis même si le rôle est retiré
  // (sans attendre : un achat appelle shopState en tenant déjà le verrou de la boutique)
  if (st.weekly.items.some((i) => i.tier === 'beta' && i.done) && !f.betaWeeks?.includes(st.weekly.week)) {
    void serialize('shop:buy', async () => {
      const g = await load();
      if (g.betaWeeks?.includes(st.weekly.week)) return;
      g.betaWeeks = [...(g.betaWeeks ?? []), st.weekly.week];
      await writeJson(file(), g).catch(() => {
        g.betaWeeks = g.betaWeeks!.filter((w) => w !== st.weekly.week);
      });
    }).catch(() => {});
  }
  return st;
}

export function buyItem(id: string): Promise<ShopState> {
  return serialize('shop:buy', async () => {
    const it = itemById(id);
    if (!it) throw new Error(tr("Objet inconnu."));
    const f = await load();
    const st = await shopState();
    if (st.owned.includes(id)) throw new Error(tr("Vous possédez déjà cet objet."));
    if (it.role) throw new Error(tr("Cet objet est réservé à un rôle Lithavo : il ne s’achète pas."));
    const price = st.featured.find((x) => x.id === id)?.price ?? priceOf(it);
    if (st.balance < price) throw new Error(tr("Il vous manque {0} éclats : continuez à jouer pour en gagner.", price - st.balance));
    const p: Purchase = { id, price, at: Date.now() };
    f.purchases.push(p);
    try {
      await writeJson(file(), f);
    } catch (e) {
      f.purchases.splice(f.purchases.indexOf(p), 1);
      throw e;
    }
    return shopState();
  });
}

/** Ajoute les éclats d'un code partenaire, une fois que l'API a confirmé que ce compte ne l'avait jamais utilisé. */
export function addPartnerBonus(amount: number, from: string): Promise<ShopState> {
  return serialize('shop:buy', async () => {
    const f = await load();
    const x: Extra = { kind: 'partner-code', amount: Math.max(0, Math.min(10_000, Math.round(amount))), at: Date.now(), from: from.slice(0, 48) };
    f.extras = [...(f.extras ?? []), x];
    try {
      await writeJson(file(), f);
    } catch (e) {
      f.extras = f.extras.filter((e) => e !== x);
      throw e;
    }
    return shopState();
  });
}

// ------------------------------------------------------------------ après une partie

/** Solde avant la partie, pour annoncer ce qu'elle a rapporté. */
export async function shopSnapshot(): Promise<ShopState | null> {
  return shopState().catch(() => null);
}

export async function announceEarnings(before: ShopState | null) {
  if (!before) return;
  const after = await shopState();
  const gain = after.earned.total - before.earned.total;
  if (gain <= 0) return;
  const done =
    after.achievements.filter((a) => a.done && !before.achievements.find((b) => b.id === a.id)?.done).length +
    after.weekly.items.filter((a) => a.done && !before.weekly.items.find((b) => b.id === a.id)?.done).length;
  bus.emit('toast', {
    type: 'success',
    title: tr("+{0} éclats gagnés", gain),
    message: [done ? (done === 1 ? tr("Défi réussi !") : tr("{0} défis réussis !", done)) : '', tr("Solde : {0} éclats, à dépenser dans la boutique des cosmétiques.", after.balance)].filter(Boolean).join(' '),
  });
}
