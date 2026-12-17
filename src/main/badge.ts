// Badge Lithavo : signale à l'API Lithavo (dossier serveur/, installée chez l'hébergeur de celui qui distribue
// Lithavo) que le joueur est en jeu, pour que les autres joueurs Lithavo voient le logo devant son pseudo, sa tenue
// et ses émotes (si le réglage « Montrer ma tenue et mes émotes » est actif).
//
// Le compte est prouvé comme sur un serveur Minecraft : l'API donne un défi, le launcher le déclare à Mojang
// (« join »), puis l'API vérifie auprès de Mojang (« hasJoined »). Le jeton Minecraft n'est envoyé qu'à Mojang.
// Rien n'est enregistré sur le disque : l'identification ne sert que pendant la partie, et la fin de partie l'efface.
import { app } from 'electron';
import type { BadgeStatus } from '../shared/types';
import type { LaunchAuth } from './core/launch';
import { request } from './net';
import { getSettings } from './settings';
import { canShareEmote, sharedLook } from './look';

declare const __LITHAVO_API_URL__: string;
const dev = () => !app?.isPackaged;
/** adresse de l'API (lithavo.config.json › apiUrl) ; vide : badge visible du joueur seulement */
export const badgeApi = () => ((dev() && process.env.LITHAVO_API_URL) || (typeof __LITHAVO_API_URL__ === 'string' ? __LITHAVO_API_URL__ : '')).trim();
/** serveur de session officiel ; remplaçable uniquement en développement, pour les essais */
const mojang = () => (dev() && process.env.LITHAVO_SESSION_SERVER) || 'https://sessionserver.mojang.com';

interface Session {
  token: string;
  /** tenue connue de l'API */
  look: string;
  games: Set<string>;
  timer?: NodeJS.Timeout;
}
const sessions = new Map<string, Promise<Session | null>>();
let lastError = '';

/** Refus de l'API : `code` est l'un de ses identifiants d'erreur (session_expired, too_many_requests…). */
export class ApiError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export async function apiCall(action: string, body: Record<string, unknown>, retries = 1) {
  const url = badgeApi();
  const res = await request(`${url}${url.includes('?') ? '&' : '?'}a=${action}`, { method: 'POST', body, timeout: 10000, retries });
  const data = (await res.json().catch(() => null)) as Record<string, any> | null;
  if (!res.ok || !data?.ok) throw new ApiError(String(data?.error || `HTTP ${res.status}`));
  return data;
}
const call = apiCall;

/** Prouve le compte auprès de Mojang, comme en rejoignant un serveur ; renvoie le défi à présenter à l'API. */
export async function proveAccount(auth: LaunchAuth): Promise<string> {
  const { serverId } = await call('begin', {});
  if (!/^[0-9a-f]{40}$/.test(String(serverId))) throw new Error('invalid_challenge');
  const uuid = auth.uuid.replace(/-/g, '').toLowerCase();
  const join = await request(`${mojang()}/session/minecraft/join`, { method: 'POST', body: { accessToken: auth.accessToken, selectedProfile: uuid, serverId }, timeout: 10000, retries: 1 });
  if (!join.ok) throw new ApiError(join.status >= 500 || join.status === 429 ? 'mojang_unavailable' : `mojang_${join.status}`);
  return String(serverId);
}

async function open(auth: LaunchAuth): Promise<Session | null> {
  try {
    const serverId = await proveAccount(auth);
    const look = await sharedLook(getSettings());
    const r = await call('verify', { serverId, name: auth.name, look });
    const s: Session = { token: String(r.token), look, games: new Set() };
    const every = Math.max(30, Math.min(240, Number(r.every) || 120)) * 1000;
    s.timer = setInterval(() => void call('ping', { token: s.token }).catch((e) => (lastError = (e as Error).message)), every);
    lastError = '';
    return s;
  } catch (e) {
    // sans conséquence pour la partie : les autres ne verront simplement pas le badge
    lastError = (e as Error).message;
    console.error('[badge]', lastError);
    return null;
  }
}

/** Début de partie. `key` distingue les parties : deux instances lancées avec le même compte partagent la session. */
export async function badgeStart(key: string, auth: LaunchAuth) {
  // essais : compte fictif, connu seulement du faux serveur de session local
  if (dev() && process.env.LITHAVO_DEV_BADGE) auth = JSON.parse(process.env.LITHAVO_DEV_BADGE) as LaunchAuth;
  if (!getSettings().badge || !badgeApi() || auth.userType !== 'msa') return;
  let p = sessions.get(auth.uuid);
  if (!p) sessions.set(auth.uuid, (p = open(auth)));
  const s = await p;
  if (!s) sessions.delete(auth.uuid);
  else s.games.add(key);
}

/** Fin de partie (ou badge désactivé) : le joueur est effacé de l'API. */
export async function badgeStop(key?: string) {
  for (const [uuid, p] of sessions) {
    const s = await p;
    if (!s || (key !== undefined && !s.games.delete(key))) continue;
    if (key !== undefined && s.games.size) continue;
    sessions.delete(uuid);
    clearInterval(s.timer);
    await call('leave', { token: s.token }).catch(() => {});
  }
}

/** Tenue ou réglage de partage modifié pendant une partie : les autres joueurs la voient en une minute environ. */
export async function badgeLookChanged() {
  for (const p of sessions.values()) {
    const s = await p;
    const look = await sharedLook(getSettings());
    if (!s || look === s.look) continue;
    s.look = look;
    // une tenue refusée (API plus ancienne, par exemple) ne gêne pas le badge
    await call('ping', { token: s.token, look }).catch((e) => (lastError = (e as Error).message));
  }
}

/** Émote lancée dans la partie `key` (identifiant vide : fin d'une émote en boucle). */
export async function badgeEmote(key: string, id: string, loop: boolean) {
  if (id && !(await canShareEmote(getSettings(), id))) return;
  for (const p of sessions.values()) {
    const s = await p;
    // sans nouvel essai : une émote en retard n'intéresse plus personne
    if (s?.games.has(key)) await call('emote', { token: s.token, emote: id, loop }, 0).catch((e) => console.error('[badge] émote :', (e as Error).message));
  }
}

/** État affiché dans les paramètres. */
export async function badgeStatus(): Promise<BadgeStatus> {
  const url = badgeApi();
  if (!url) return { configured: false };
  try {
    const res = await request(`${url}${url.includes('?') ? '&' : '?'}a=status`, { timeout: 8000, retries: 0 });
    const d = (await res.json()) as { ok?: boolean; service?: string; online?: number; version?: number; error?: string };
    if (!d.ok || d.service !== 'lithavo') throw new Error(d.error || `HTTP ${res.status}`);
    return { configured: true, online: Number(d.online) || 0, looks: Number(d.version) >= 2, ...(lastError ? { error: lastError } : {}) };
  } catch (e) {
    return { configured: true, error: (e as Error).message };
  }
}
