// Statistiques de jeu : journal des sessions (une ligne JSON par partie) et statistiques des mondes
// lues dans les fichiers du jeu (saves/<monde>/stats/<uuid>.json). Tout reste sur ce PC.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { PlayStats, WorldStat } from '../shared/types';
import { P } from './util';
import { gameDirOf, listInstances } from './instances';

export interface SessionLine {
  /** instance */
  i: string;
  /** nom de l'instance au moment de la partie */
  n: string;
  /** début (ms) */
  s: number;
  /** durée (s) */
  d: number;
  /** plantage */
  c?: boolean;
  /** serveur rejoint directement */
  v?: string;
}

const sessionsFile = () => path.join(P.root, 'stats', 'sessions.jsonl');

export async function recordSession(s: { instanceId: string; name: string; start: number; duration: number; crashed?: boolean; server?: string }) {
  if (!(s.duration > 0)) return;
  const line: SessionLine = { i: s.instanceId, n: s.name, s: s.start, d: Math.round(s.duration), ...(s.crashed ? { c: true } : {}), ...(s.server ? { v: s.server } : {}) };
  await fsp.mkdir(path.dirname(sessionsFile()), { recursive: true });
  await fsp.appendFile(sessionsFile(), `${JSON.stringify(line)}\n`);
}

export async function readSessions(): Promise<SessionLine[]> {
  const txt = await fsp.readFile(sessionsFile(), 'utf8').catch(() => '');
  const out: SessionLine[] = [];
  for (const l of txt.split('\n')) {
    if (!l.trim()) continue;
    try {
      const j = JSON.parse(l);
      if (typeof j.i === 'string' && typeof j.s === 'number' && typeof j.d === 'number') out.push(j);
    } catch {
      /* ligne abîmée ignorée */
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

export const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Répartit chaque session sur les jours qu'elle couvre (une partie qui passe minuit compte pour les deux jours). */
function perDay(sessions: SessionLine[]) {
  const map = new Map<string, number>();
  for (const s of sessions) {
    let t = s.s;
    const end = s.s + s.d * 1000;
    while (t < end) {
      const next = Math.min(end, startOfDay(t) + 86400e3);
      map.set(dayKey(t), (map.get(dayKey(t)) || 0) + (next - t) / 1000);
      t = next;
    }
  }
  return map;
}

// ------------------------------------------------------------------ mondes

/** Lit un fichier stats/<uuid>.json (format 1.13+ ou ancien format « stat.xxx »). */
export function parseWorldStats(j: any) {
  const custom = j?.stats?.['minecraft:custom'];
  if (custom) {
    let cm = 0;
    for (const [k, v] of Object.entries<any>(custom)) if (/_one_cm$/.test(k) && typeof v === 'number') cm += v;
    const ticks = custom['minecraft:play_time'] ?? custom['minecraft:play_one_minute'] ?? 0;
    const mined = Object.values<any>(j.stats['minecraft:mined'] || {}).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);
    return { ticks, deaths: custom['minecraft:deaths'] || 0, mobKills: custom['minecraft:mob_kills'] || 0, cm, mined };
  }
  let cm = 0;
  let mined = 0;
  for (const [k, v] of Object.entries<any>(j || {})) {
    if (typeof v !== 'number') continue;
    if (/^stat\.\w+OneCm$/.test(k)) cm += v;
    if (k.startsWith('stat.mineBlock.')) mined += v;
  }
  return { ticks: j?.['stat.playOneMinute'] || 0, deaths: j?.['stat.deaths'] || 0, mobKills: j?.['stat.mobKills'] || 0, cm, mined };
}

async function worldStats(): Promise<WorldStat[]> {
  const out: WorldStat[] = [];
  for (const inst of await listInstances()) {
    const saves = path.join(gameDirOf(inst.id), 'saves');
    for (const w of await fsp.readdir(saves, { withFileTypes: true }).catch(() => [])) {
      if (!w.isDirectory()) continue;
      const dir = path.join(saves, w.name);
      const statsDir = path.join(dir, 'stats');
      const files = (await fsp.readdir(statsDir).catch(() => [] as string[])).filter((f) => f.endsWith('.json'));
      if (!files.length) continue;
      const sum = { ticks: 0, deaths: 0, mobKills: 0, cm: 0, mined: 0 };
      for (const f of files) {
        try {
          const s = parseWorldStats(JSON.parse(await fsp.readFile(path.join(statsDir, f), 'utf8')));
          sum.ticks += s.ticks;
          sum.deaths += s.deaths;
          sum.mobKills += s.mobKills;
          sum.cm += s.cm;
          sum.mined += s.mined;
        } catch {
          /* fichier illisible */
        }
      }
      if (!sum.ticks) continue;
      const level = await fsp.stat(path.join(dir, 'level.dat')).catch(() => null);
      out.push({
        instanceId: inst.id,
        instanceName: inst.name,
        world: w.name,
        playTime: Math.round(sum.ticks / 20),
        deaths: sum.deaths,
        mobKills: sum.mobKills,
        distanceKm: Math.round(sum.cm / 1000) / 100,
        blocksMined: sum.mined,
        lastPlayed: level?.mtimeMs,
      });
    }
  }
  return out.sort((a, b) => b.playTime - a.playTime);
}

// ------------------------------------------------------------------ agrégats

export async function getPlayStats(days = 30): Promise<PlayStats> {
  const [sessions, worlds, instances] = await Promise.all([readSessions(), worldStats(), listInstances()]);
  const now = Date.now();
  const from = startOfDay(now) - (days - 1) * 86400e3;
  const byDay = perDay(sessions);
  const daily: PlayStats['daily'] = [];
  for (let i = 0; i < days; i++) {
    const t = from + i * 86400e3 + 3600e3 * 12; // midi : insensible aux changements d'heure
    daily.push({ date: dayKey(t), seconds: Math.round(byDay.get(dayKey(t)) || 0) });
  }
  const recent = sessions.filter((s) => s.s + s.d * 1000 >= from);
  // Série de jours consécutifs avec au moins 5 minutes de jeu, jusqu'à aujourd'hui (ou hier)
  let streak = 0;
  let t = startOfDay(now) + 12 * 3600e3;
  if ((byDay.get(dayKey(t)) || 0) < 300) t -= 86400e3; // pas encore joué aujourd'hui : la série peut finir hier
  while ((byDay.get(dayKey(t)) || 0) >= 300) {
    streak++;
    t -= 86400e3;
  }
  const byHour = new Array(24).fill(0);
  for (const s of recent) byHour[new Date(s.s).getHours()] += s.d;
  return {
    since: sessions[0]?.s,
    totalPlayTime: instances.reduce((a, i) => a + (i.playTime || 0), 0),
    totalLaunches: instances.reduce((a, i) => a + (i.launchCount || 0), 0),
    sessions: sessions.length,
    recentSessions: recent.length,
    recentPlayTime: daily.reduce((a, d) => a + d.seconds, 0),
    averageSession: recent.length ? Math.round(recent.reduce((a, s) => a + s.d, 0) / recent.length) : 0,
    longestSession: sessions.reduce<PlayStats['longestSession']>((best, s) => (!best || s.d > best.seconds ? { seconds: s.d, name: s.n, date: s.s } : best), undefined),
    crashes: recent.filter((s) => s.c).length,
    streak,
    favoriteHour: recent.length ? byHour.indexOf(Math.max(...byHour)) : undefined,
    daily,
    instances: instances
      .filter((i) => i.playTime > 0)
      .sort((a, b) => b.playTime - a.playTime)
      .map((i) => ({ id: i.id, name: i.name, playTime: i.playTime, launches: i.launchCount || 0, lastPlayed: i.lastPlayed, loader: i.loader, gameVersion: i.gameVersion })),
    worlds,
    recent: sessions
      .slice(-12)
      .reverse()
      .map((s) => ({ instanceId: s.i, name: s.n, start: s.s, duration: s.d, crashed: !!s.c, server: s.v })),
  };
}
