// Discord Rich Presence : affiche « Joue à … » sur le profil Discord pendant une partie.
// Utilise l'IPC local officiel du client Discord (tube nommé discord-ipc-N), avec l'identifiant de
// l'application Discord « Lithavo Launcher » de celui qui distribue le launcher (intégré à la construction :
// lithavo.config.json › discordClientId, ou variable LITHAVO_DISCORD_CLIENT_ID). Cet identifiant est public :
// il désigne l'application, pas un compte. Un identifiant saisi dans les paramètres (usage avancé) le remplace.
// Aucune donnée ne quitte la machine autrement que par le client Discord lui-même.
import crypto from 'node:crypto';
import net from 'node:net';
import { getConfig } from './instances';
import { gameInfo, runningIds } from './core/game';
import { getSettings } from './settings';
import { bus } from './util';
import type { DiscordStatus } from '../shared/types';

import { tr } from './i18n';
const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const LOADERS: Record<string, string> = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };

export const validClientId = (id: string) => /^\d{17,21}$/.test(id.trim());

declare const __LITHAVO_DISCORD_CLIENT_ID__: string;
const BUILT_IN = typeof __LITHAVO_DISCORD_CLIENT_ID__ === 'string' ? __LITHAVO_DISCORD_CLIENT_ID__.trim() : '';
const overrideId = () => getSettings().discordClientId.trim() || (process.env.LITHAVO_DISCORD_CLIENT_ID || '').trim();

/** Identifiant d'application utilisé : celui saisi dans les paramètres, sinon celui intégré à cette version. */
export function discordClientId(): string {
  return overrideId() || BUILT_IN;
}

export function discordStatus(): DiscordStatus {
  const id = discordClientId();
  return { available: validClientId(id), builtIn: validClientId(BUILT_IN), overridden: !!overrideId() };
}

function pipePath(i: number) {
  if (process.platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${i}`;
  const dir = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || '/tmp';
  return `${dir.replace(/\/$/, '')}/discord-ipc-${i}`;
}

/** Connexion IPC au client Discord. */
export class DiscordIpc {
  private sock: net.Socket | null = null;
  private buf = Buffer.alloc(0);
  private pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  user: { username: string; global_name?: string } | null = null;
  onClose?: () => void;

  async connect(clientId: string, timeout = 5000): Promise<{ username: string; global_name?: string }> {
    let lastErr: Error = new Error(tr("Discord n’est pas ouvert sur cet ordinateur."));
    for (let i = 0; i < 10; i++) {
      const sock = await new Promise<net.Socket | null>((resolve) => {
        const s = net.createConnection(pipePath(i));
        s.once('connect', () => resolve(s));
        s.once('error', () => resolve(null));
      });
      if (!sock) continue;
      this.sock = sock;
      sock.on('data', (d: Buffer) => this.sock === sock && this.onData(d));
      sock.on('error', () => {});
      sock.on('close', () => this.sock === sock && this.closed(new Error(tr("Connexion à Discord fermée"))));
      try {
        const ready = new Promise<any>((resolve, reject) => this.pending.set('READY', { resolve, reject }));
        this.send(OP_HANDSHAKE, { v: 1, client_id: clientId.trim() });
        const data = await withTimeout(ready, timeout, tr("Discord ne répond pas."));
        this.user = data?.user ?? { username: 'Discord' };
        return this.user!;
      } catch (e: any) {
        lastErr = e;
        this.close();
        // Identifiant refusé : inutile d'essayer les autres tubes
        if (/identifiant|client id/i.test(e.message)) break;
      }
    }
    throw lastErr;
  }

  get connected() {
    return !!this.sock && !this.sock.destroyed && !!this.user;
  }

  private send(op: number, payload: unknown) {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const head = Buffer.alloc(8);
    head.writeInt32LE(op, 0);
    head.writeInt32LE(body.length, 4);
    this.sock?.write(Buffer.concat([head, body]));
  }

  private onData(d: Buffer) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 8) {
      const op = this.buf.readInt32LE(0);
      const len = this.buf.readInt32LE(4);
      if (len < 0 || len > 1 << 20) return this.close();
      if (this.buf.length < 8 + len) return;
      let msg: any = null;
      try {
        msg = JSON.parse(this.buf.toString('utf8', 8, 8 + len));
      } catch {
        /* trame illisible */
      }
      this.buf = this.buf.subarray(8 + len);
      if (op === OP_PING) this.send(OP_PONG, msg);
      else if (op === OP_CLOSE) {
        const err = new Error(msg?.code === 4000 ? tr("Identifiant d’application Discord refusé (Client ID invalide).") : msg?.message || tr("Discord a fermé la connexion."));
        this.closed(err);
      } else if (op === OP_FRAME && msg) {
        if (msg.cmd === 'DISPATCH' && msg.evt === 'READY') this.settle('READY', null, msg.data);
        else if (msg.nonce) this.settle(msg.nonce, msg.evt === 'ERROR' ? new Error(msg.data?.message || tr("Erreur Discord")) : null, msg.data);
      }
    }
  }

  private settle(key: string, err: Error | null, data?: unknown) {
    const p = this.pending.get(key);
    if (!p) return;
    this.pending.delete(key);
    if (err) p.reject(err);
    else p.resolve(data);
  }

  private closed(err: Error) {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    const s = this.sock;
    this.sock = null;
    s?.destroy();
    const had = !!s;
    this.user = null;
    this.buf = Buffer.alloc(0);
    if (had) this.onClose?.();
  }

  request(cmd: string, args: unknown, timeout = 5000) {
    if (!this.sock) return Promise.reject(new Error(tr("Non connecté à Discord")));
    const nonce = crypto.randomUUID();
    const p = new Promise<any>((resolve, reject) => this.pending.set(nonce, { resolve, reject }));
    this.send(OP_FRAME, { cmd, args, nonce });
    return withTimeout(p, timeout, tr("Discord ne répond pas.")).finally(() => this.pending.delete(nonce));
  }

  setActivity(activity: Record<string, unknown> | null) {
    return this.request('SET_ACTIVITY', { pid: process.pid, activity });
  }

  close() {
    this.closed(new Error(tr("Connexion fermée")));
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(msg)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

// ------------------------------------------------------------------ présence du launcher

let ipc: DiscordIpc | null = null;
let connecting: Promise<void> | null = null;
let current = '';
let retry: NodeJS.Timeout | undefined;
const servers = new Map<string, string>();

/** Contenu du statut pour une partie (le nom « Lithavo Launcher » vient de l'application Discord elle-même). */
export function buildActivity(g: { name: string; gameVersion: string; loader: string; startedAt: number; multiplayer: boolean; details: boolean }): Record<string, unknown> {
  const pad = (t: string) => (t.length < 2 ? `${t} ` : t).slice(0, 128);
  const a: Record<string, unknown> = {
    timestamps: { start: g.startedAt },
    assets: { large_image: 'lithavo', large_text: 'Lithavo Launcher' },
    instance: false,
  };
  if (g.details) {
    a.details = pad(g.name);
    a.state = pad(tr("Minecraft {0} · {1}{2}", g.gameVersion, LOADERS[g.loader] || g.loader, g.multiplayer ? tr(" · Multijoueur") : ''));
  } else {
    a.details = 'Minecraft';
  }
  return a;
}

function activityFor(id: string): Record<string, unknown> | null {
  const g = gameInfo(id);
  if (!g) return null;
  let cfg;
  try {
    cfg = getConfig(id);
  } catch {
    return null;
  }
  return buildActivity({ name: cfg.name, gameVersion: cfg.gameVersion, loader: cfg.loader, startedAt: g.startedAt, multiplayer: servers.has(id), details: getSettings().discordDetails });
}

async function ensureConnected() {
  const s = getSettings();
  const clientId = discordClientId();
  if (!s.discordRpc || !validClientId(clientId)) return false;
  if (ipc?.connected) return true;
  if (!connecting) {
    connecting = (async () => {
      const c = new DiscordIpc();
      await c.connect(clientId);
      c.onClose = () => {
        if (ipc === c) ipc = null;
        scheduleRetry();
      };
      ipc = c;
    })().finally(() => (connecting = null));
  }
  try {
    await connecting;
    return true;
  } catch {
    scheduleRetry();
    return false;
  }
}

/** Discord peut être ouvert après le jeu : nouvel essai toutes les minutes tant qu'une partie tourne. */
function scheduleRetry() {
  clearTimeout(retry);
  if (!runningIds().length || !getSettings().discordRpc) return;
  retry = setTimeout(() => void refreshPresence(), 60_000);
}

export async function refreshPresence() {
  const ids = runningIds();
  const s = getSettings();
  if (!s.discordRpc || !ids.length) {
    current = '';
    clearTimeout(retry);
    if (ipc) {
      await ipc.setActivity(null).catch(() => {});
      ipc.close();
      ipc = null;
    }
    return;
  }
  if (!(await ensureConnected())) return;
  // Partie la plus récente
  const id = ids.map((x) => ({ x, t: gameInfo(x)?.startedAt ?? 0 })).sort((a, b) => b.t - a.t)[0].x;
  current = id;
  await ipc!.setActivity(activityFor(id)).catch(() => {});
}

export function discordGameStarted(id: string, server?: string) {
  if (server) servers.set(id, server);
  else servers.delete(id);
  void refreshPresence();
}

export function discordGameStopped(id: string) {
  servers.delete(id);
  // gameInfo() n'est retiré qu'après l'événement : on attend un instant
  setTimeout(() => void refreshPresence(), 300);
}

/** Vérifie l'identifiant (par défaut celui utilisé) et la présence de Discord, sans rien afficher sur le profil. */
export async function testDiscord(clientId = '') {
  clientId = clientId.trim() || discordClientId();
  if (!validClientId(clientId)) throw new Error(tr("L’identifiant d’application (Application ID) est un nombre de 17 à 21 chiffres."));
  const c = new DiscordIpc();
  try {
    const u = await c.connect(clientId);
    return { user: u.global_name || u.username };
  } finally {
    c.close();
  }
}

let lastKey = '';
bus.on('settings', (s: { discordRpc: boolean; discordDetails: boolean }) => {
  const id = discordClientId();
  const key = `${s.discordRpc}|${id}|${s.discordDetails}`;
  if (key === lastKey) return;
  const idChanged = lastKey.split('|')[1] !== id;
  lastKey = key;
  if (idChanged && ipc) {
    ipc.close();
    ipc = null;
  }
  void refreshPresence();
});

export const presenceInstance = () => current;
