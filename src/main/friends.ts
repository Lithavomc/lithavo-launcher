// Amis Lithavo, et compte identifié pour les codes d'instance (dossier serveur/, API version 3).
//
// La liste d'amis est facultative et s'active compte par compte. Chaque demande doit être acceptée par l'autre. Le
// launcher signale une fois par minute ce que le joueur a choisi de montrer (réglage friendsShow) ; ses amis le voient
// donc avec une minute de retard au plus.
//
// Le compte est prouvé auprès de Mojang comme pour le badge. L'API rend alors un jeton propre à Lithavo, gardé chiffré
// sur ce PC : il ne donne accès ni au compte Microsoft, ni à Minecraft.
import { app } from 'electron';
import type { Account, Friend, FriendRequest, FriendsState } from '../shared/types';
import { getAccount, getLaunchAuth, listAccounts, socialToken } from './auth/accounts';
import { ApiError, apiCall, badgeApi, proveAccount } from './badge';
import type { LaunchAuth } from './core/launch';
import { cachedJson, request } from './net';
import { notify } from './notify';
import { currentServer, isPrivateAddress } from './presence';
import { getSettings, setSettings } from './settings';
import { bus, errMsg } from './util';

import { tr } from './i18n';

const dev = () => !app?.isPackaged;

/** Erreurs de l'API expliquées au joueur. */
function explain(e: unknown): Error {
  const code = e instanceof ApiError ? e.code : '';
  const text: Record<string, string> = {
    unknown_action: tr("Le serveur Lithavo ne propose pas encore cette fonction."),
    too_many_requests: tr("Trop d’essais rapprochés : réessayez dans une minute."),
    mojang_unavailable: tr("Mojang ne répond pas pour le moment : réessayez dans quelques minutes."),
    not_verified: tr("Mojang n’a pas confirmé votre compte : réessayez, ou reconnectez-le dans « Comptes »."),
    self: tr("C’est votre propre pseudo."),
    too_many_friends: tr("Votre liste d’amis est pleine."),
    too_many_requests_sent: tr("Trop de demandes en attente : annulez-en une avant d’en envoyer d’autres."),
    too_many_codes: tr("Vous avez déjà 20 codes actifs : supprimez-en un."),
    unknown_code: tr("Ce code n’existe pas ou a expiré."),
    too_many_files: tr("Cette instance contient trop de fichiers pour être partagée par code : exportez-la plutôt."),
  };
  // le code reste joint au message, pour les fonctions qui l'expliquent elles-mêmes (roles.ts)
  return text[code] ? Object.assign(new Error(text[code]), { code }) : e instanceof ApiError ? Object.assign(new Error(tr("Le serveur Lithavo a refusé la demande ({0}).", code)), { code }) : (e as Error);
}

// ------------------------------------------------------------------ compte identifié

/** Compte Microsoft actif, seul à pouvoir être identifié. */
function activeAccount(): Account | undefined {
  const id = getSettings().activeAccountId;
  const acc = (id && getAccount(id)) || listAccounts()[0];
  return acc?.type === 'msa' ? acc : undefined;
}

async function authOf(acc: Account): Promise<LaunchAuth> {
  // essais : compte fictif, connu seulement du faux serveur de session local
  if (dev() && process.env.LITHAVO_DEV_BADGE) return JSON.parse(process.env.LITHAVO_DEV_BADGE) as LaunchAuth;
  return (await getLaunchAuth(acc.id)).auth;
}

const signing = new Map<string, Promise<string>>();
/** Jeton Lithavo du compte, demandé la première fois (ou quand l'ancien n'est plus accepté). */
async function signin(acc: Account, renew: boolean): Promise<string> {
  const saved = renew ? '' : await socialToken.get(acc.id);
  if (saved) return saved;
  let p = signing.get(acc.id);
  if (!p) {
    p = (async () => {
      const auth = await authOf(acc);
      const serverId = await proveAccount(auth);
      const { token } = await apiCall('signin', { serverId, name: auth.name }, 0);
      await socialToken.set(acc.id, String(token));
      return String(token);
    })().finally(() => signing.delete(acc.id));
    signing.set(acc.id, p);
  }
  return p;
}

/** Appel au nom du compte actif. */
export async function socialCall(action: string, body: Record<string, unknown>, acc = activeAccount()): Promise<Record<string, any>> {
  if (!badgeApi()) throw new Error(tr("Le serveur Lithavo n’est pas configuré dans cette version."));
  if (!acc) throw new Error(tr("Connectez un compte Microsoft : c’est lui qui prouve votre pseudo."));
  try {
    const token = await signin(acc, false);
    try {
      return await apiCall(action, { ...body, token }, 0);
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'session_expired') throw e;
      return await apiCall(action, { ...body, token: await signin(acc, true) }, 0);
    }
  } catch (e) {
    throw explain(e);
  }
}
/** Jeton Lithavo du compte actif (fichiers des versions bêta) ; renew : en demander un nouveau. */
export async function lithavoToken(renew = false): Promise<string> {
  const acc = activeAccount();
  if (!badgeApi() || !acc) return '';
  return signin(acc, renew);
}

/** Appel anonyme (lecture d'un code). */
export const publicCall = (action: string, body: Record<string, unknown>) =>
  badgeApi()
    ? apiCall(action, body, 0).catch((e) => {
        throw explain(e);
      })
    : Promise.reject(new Error(tr("Le serveur Lithavo n’est pas configuré dans cette version.")));

// ------------------------------------------------------------------ liste d'amis

const empty = { friends: [] as Friend[], received: [] as FriendRequest[], sent: [] as FriendRequest[] };
let state: FriendsState = { status: 'off', ...empty };
let every = 60;
let timer: NodeJS.Timeout | undefined;
let lastPoll = 0;
/** parties en cours : compte utilisé, version de Minecraft, début (secondes) */
const games = new Map<string, { uuid: string; game: string; since: number }>();
let visible: () => boolean = () => true;

const plain = (uuid: string) => uuid.replace(/-/g, '').toLowerCase();
const enabledFor = (acc: Account) => getSettings().friendsFor.includes(plain(acc.uuid));

function publish(next: FriendsState) {
  state = next;
  bus.emit('friends', state);
}

/** État de départ pour le compte actif, sans appel réseau. */
function base(): FriendsState {
  const acc = activeAccount();
  if (!badgeApi()) return { status: 'unavailable', ...empty };
  if (!acc) return { status: 'no-account', ...empty };
  const account = { uuid: plain(acc.uuid), name: acc.username };
  if (!enabledFor(acc)) return { status: 'off', account, ...empty };
  return state.account?.uuid === account.uuid && (state.status === 'ready' || state.status === 'error') ? state : { status: 'connecting', account, ...empty };
}

/** Ce que le joueur a choisi de montrer. */
function shown(acc: Account): Record<string, unknown> {
  const show = getSettings().friendsShow;
  if (show === 'none') return { state: '' };
  const mine = [...games].filter(([, g]) => g.uuid === plain(acc.uuid)).sort((a, b) => b[1].since - a[1].since)[0];
  if (!mine) return { state: 'online' };
  const server = show === 'server' ? currentServer(mine[0]) : '';
  return { state: 'playing', game: mine[1].game, since: mine[1].since, server: server && !isPrivateAddress(server) ? server : '' };
}

const PLAYER = (x: any) => typeof x?.uuid === 'string' && /^[0-9a-f]{32}$/.test(x.uuid) && typeof x.name === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(x.name);
function accept(acc: Account, d: Record<string, any>) {
  const account = { uuid: plain(acc.uuid), name: acc.username };
  if (d.member === false) {
    // liste effacée du serveur (six mois sans activité, ou désactivée depuis un autre PC)
    void setSettings({ friendsFor: getSettings().friendsFor.filter((u) => u !== account.uuid) });
    return publish({ status: 'off', account, ...empty });
  }
  if (Number(d.every) > 0) every = Math.max(30, Math.min(900, Number(d.every)));
  const list = (x: unknown) => (Array.isArray(x) ? x.filter(PLAYER) : []);
  const order = { playing: 0, online: 1, offline: 2 };
  const friends: Friend[] = list(d.friends)
    .map((f): Friend => {
      const st = f.state === 'playing' || f.state === 'online' ? f.state : 'offline';
      const server = typeof f.server === 'string' && /^[0-9A-Za-z._-]{1,90}(?::\d{1,5})?$/.test(f.server) ? f.server : undefined;
      return { uuid: f.uuid, name: f.name, state: st, ...(st === 'playing' ? { game: String(f.game || '').slice(0, 40), server, since: Number(f.since) > 0 ? Number(f.since) * 1000 : undefined } : {}) };
    })
    .sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name));
  const requests = (x: unknown): FriendRequest[] => list(x).map((r) => ({ uuid: r.uuid, name: r.name, at: Number(r.at) * 1000 || 0 }));
  const received = requests(d.received);
  // nouvelle demande arrivée pendant que le launcher est ouvert
  if (state.status === 'ready' && state.account?.uuid === account.uuid) {
    for (const r of received) {
      if (state.received.some((x) => x.uuid === r.uuid)) continue;
      bus.emit('toast', { type: 'info', title: tr("Demande d’ami"), message: tr("{0} veut vous ajouter : répondez dans « Amis ».", r.name) });
      notify(tr("Demande d’ami"), tr("{0} veut vous ajouter : répondez dans « Amis ».", r.name));
    }
  }
  publish({ status: 'ready', account, friends, received, sent: requests(d.sent), checkedAt: Date.now() });
}

let running: Promise<void> | null = null;
let again = false;
/** Signale l'état du joueur et relit celui de ses amis. */
export function refreshFriends(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      const acc = activeAccount();
      const start = base();
      if (start !== state) publish(start);
      if (!acc || start.status === 'off' || start.status === 'unavailable' || start.status === 'no-account') return;
      lastPoll = Date.now();
      try {
        const d = await socialCall('friends', shown(acc), acc);
        if (activeAccount()?.id === acc.id) accept(acc, d);
      } catch (e) {
        // dernière liste connue gardée à l'écran, sans présence devenue fausse
        if (activeAccount()?.id === acc.id) publish({ ...state, status: 'error', error: errMsg(e), friends: state.friends.map((f) => ({ uuid: f.uuid, name: f.name, state: 'offline' })) });
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Regroupe les changements rapprochés (début de partie, connexion à un serveur…). */
let soon: NodeJS.Timeout | undefined;
function refreshSoon(ms = 2500) {
  clearTimeout(soon);
  soon = setTimeout(() => void refreshFriends(), ms);
}

export function friendsState(): FriendsState {
  const b = base();
  if (b.status === 'connecting' || (b.status === 'ready' && Date.now() - lastPoll > 20000) || b.status === 'error') refreshSoon(100);
  return b;
}

export async function enableFriends(show: 'server' | 'playing' | 'none') {
  const acc = activeAccount();
  await setSettings({ friendsShow: show });
  const d = await socialCall('friends', { ...(acc ? shown(acc) : {}), join: true }, acc);
  const uuid = plain(acc!.uuid);
  await setSettings({ friendsFor: [...new Set([...getSettings().friendsFor, uuid])] });
  accept(acc!, d);
  return state;
}

/** Désactive la liste et efface tout du serveur : amis, demandes et état. */
export async function disableFriends() {
  const acc = activeAccount();
  if (!acc) return base();
  await socialCall('forget', {}, acc);
  await setSettings({ friendsFor: getSettings().friendsFor.filter((u) => u !== plain(acc.uuid)) });
  publish({ status: 'off', account: { uuid: plain(acc.uuid), name: acc.username }, ...empty });
  return state;
}

/** Identifiant public d'un joueur, d'après son pseudo. */
async function lookup(name: string): Promise<{ uuid: string; name: string }> {
  if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) throw new Error(tr("Un pseudo Minecraft contient 3 à 16 lettres, chiffres ou « _ »."));
  const bases = dev() && process.env.LITHAVO_SESSION_SERVER ? [`${process.env.LITHAVO_SESSION_SERVER}/users/profiles/minecraft/`] : ['https://api.mojang.com/users/profiles/minecraft/', 'https://api.minecraftservices.com/minecraft/profile/lookup/name/'];
  for (const b of bases) {
    const res = await request(b + name, { timeout: 10000, retries: 0 }).catch(() => null);
    if (res?.status === 404 || res?.status === 204) throw new Error(tr("Aucun joueur Minecraft ne s’appelle « {0} ».", name));
    const d = res?.ok ? ((await res.json().catch(() => null)) as { id?: string; name?: string } | null) : null;
    if (d?.id && d.name) return { uuid: plain(d.id), name: d.name };
  }
  throw new Error(tr("Mojang ne répond pas pour le moment : réessayez dans quelques minutes."));
}

async function act(what: 'add' | 'accept' | 'refuse' | 'remove', uuid: string, name = '') {
  const acc = activeAccount();
  const d = await socialCall('friend', { do: what, uuid, name }, acc);
  if (acc) accept(acc, d);
  return state;
}
export async function addFriend(name: string): Promise<{ name: string; already: boolean; friend: boolean }> {
  const p = await lookup(name.trim());
  const already = state.sent.some((x) => x.uuid === p.uuid) || state.friends.some((x) => x.uuid === p.uuid);
  await act('add', p.uuid, p.name);
  return { name: p.name, already, friend: state.friends.some((x) => x.uuid === p.uuid) };
}
export const answerFriend = (uuid: string, yes: boolean) => act(yes ? 'accept' : 'refuse', uuid);
export const removeFriend = (uuid: string) => act('remove', uuid);

/** Skin public d'un joueur (texture officielle), pour afficher sa tête. */
export async function playerSkin(uuid: string): Promise<string | null> {
  if (!/^[0-9a-f]{32}$/.test(uuid)) return null;
  try {
    const d = await cachedJson<{ properties?: { name: string; value: string }[] }>(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`, 24 * 3600e3, { retries: 0, timeout: 8000 });
    const v = d.properties?.find((p) => p.name === 'textures')?.value;
    const url = v && JSON.parse(Buffer.from(v, 'base64').toString('utf8')).textures?.SKIN?.url;
    return typeof url === 'string' && /^https?:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]+$/.test(url) ? url.replace(/^http:/, 'https:') : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ vie du launcher

export function friendsGameStart(id: string, uuid: string, game: string) {
  games.set(id, { uuid: plain(uuid), game, since: Math.floor(Date.now() / 1000) });
  refreshSoon();
}
export function friendsGameStop(id: string) {
  if (games.delete(id)) refreshSoon(500);
}

export function initFriends(isVisible: () => boolean) {
  visible = isVisible;
  let key = '';
  const settingsKey = () => `${getSettings().activeAccountId}|${getSettings().friendsShow}`;
  key = settingsKey();
  bus.on('settings', () => {
    const k = settingsKey();
    if (k === key) return;
    key = k;
    refreshSoon(400);
  });
  bus.on('accounts', () => refreshSoon(800));
  bus.on('game-server', () => refreshSoon());
  // launcher réduit et aucune partie : plus aucun appel, le joueur paraît hors ligne après deux minutes et demie
  timer = setInterval(() => {
    if (Date.now() - lastPoll >= every * 1000 - 2000 && (games.size || visible())) void refreshFriends();
  }, 5000);
  timer.unref?.();
  refreshSoon(3000);
}
/** Fenêtre de nouveau visible : la liste est relue si elle date de plus de 20 secondes. */
export function friendsFocus() {
  if (Date.now() - lastPoll > 20000) refreshSoon(200);
}
