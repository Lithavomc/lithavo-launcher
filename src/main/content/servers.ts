// Serveurs multijoueur d'une instance : liste du jeu (servers.dat) et état en direct via le
// protocole public « Server List Ping » (le même que l'écran Multijoueur de Minecraft).
import dns from 'node:dns/promises';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type { MotdPart, ServerEntry, ServerStatus } from '../../shared/types';
import { isRunning } from '../core/game';
import { gameDirOf } from '../instances';
import { type Compound, type Tag, byte, readNbt, str, writeNbt } from './nbt';
import { emptyMemo, mergePartnerServers, type PartnerMemo, type PartnerServer } from './partner-servers';
import { P, readJson, writeJson } from '../util';

import { tr } from '../i18n';
const serversFile = (id: string) => path.join(gameDirOf(id), 'servers.dat');

async function load(id: string): Promise<{ root: Compound; list: Compound[] }> {
  let root: Compound = new Map();
  try {
    root = readNbt(await fsp.readFile(serversFile(id))).root;
  } catch (e: any) {
    if (e?.code !== 'ENOENT') throw new Error(tr("Liste des serveurs illisible : {0}", e?.message || e));
  }
  const t = root.get('servers');
  const list = t?.t === 9 && t.et === 10 ? (t.v as { t: 10; v: Compound }[]).map((x) => x.v) : [];
  return { root, list };
}

const ICON_RE = /^[A-Za-z0-9+/=\r\n]+$/;

export async function listServers(id: string): Promise<ServerEntry[]> {
  const { list } = await load(id);
  return list.map((c, index) => {
    const icon = str(c, 'icon');
    return {
      index,
      name: str(c, 'name') || tr("Serveur Minecraft"),
      ip: str(c, 'ip') || '',
      icon: icon && icon.length < 200_000 && ICON_RE.test(icon) ? `data:image/png;base64,${icon.replace(/\s/g, '')}` : undefined,
      hidden: byte(c, 'hidden') === 1,
    };
  });
}

function checkAddress(ip: string) {
  const a = ip.trim();
  if (!a || a.length > 255 || /\s/.test(a)) throw new Error(tr("Adresse de serveur invalide"));
  parseAddress(a);
  return a;
}

async function save(id: string, root: Compound, list: Compound[]) {
  if (isRunning(id)) throw new Error(tr("Fermez le jeu avant de modifier la liste : Minecraft la réécrit en quittant."));
  root.set('servers', { t: 9, et: 10, v: list.map((v) => ({ t: 10, v }) as Tag) });
  const file = serversFile(id);
  const tmp = `${file}.tmp`;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(tmp, writeNbt(root));
  // Même convention que le jeu : l'ancienne version est gardée dans servers.dat_old
  await fsp.copyFile(file, `${file}_old`).catch(() => {});
  await fsp.rename(tmp, file);
}

export async function addServer(id: string, s: { name: string; ip: string }) {
  const { root, list } = await load(id);
  const c: Compound = new Map();
  c.set('name', { t: 8, v: s.name.trim().slice(0, 64) || tr("Serveur Minecraft") });
  c.set('ip', { t: 8, v: checkAddress(s.ip) });
  list.push(c);
  await save(id, root, list);
  return listServers(id);
}

export async function editServer(id: string, index: number, s: { name: string; ip: string }) {
  const { root, list } = await load(id);
  const c = list[index];
  if (!c) throw new Error(tr("Serveur introuvable"));
  const ip = checkAddress(s.ip);
  if (ip !== str(c, 'ip')) c.delete('icon'); // l'icône appartenait à l'ancienne adresse
  c.set('name', { t: 8, v: s.name.trim().slice(0, 64) || tr("Serveur Minecraft") });
  c.set('ip', { t: 8, v: ip });
  await save(id, root, list);
  return listServers(id);
}

export async function removeServer(id: string, index: number) {
  const { root, list } = await load(id);
  if (!list[index]) throw new Error(tr("Serveur introuvable"));
  list.splice(index, 1);
  await save(id, root, list);
  return listServers(id);
}

export async function moveServer(id: string, from: number, to: number) {
  const { root, list } = await load(id);
  if (!list[from] || to < 0 || to >= list.length) throw new Error(tr("Position invalide"));
  const [c] = list.splice(from, 1);
  list.splice(to, 0, c);
  await save(id, root, list);
  return listServers(id);
}

// ------------------------------------------------------------------ ping

export function parseAddress(address: string): { host: string; port: number; explicitPort: boolean } {
  const a = address.trim();
  let host = a;
  let port = 25565;
  let explicitPort = false;
  const v6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(a);
  if (v6) {
    host = v6[1];
    if (v6[2]) {
      port = Number(v6[2]);
      explicitPort = true;
    }
  } else if ((a.match(/:/g) || []).length === 1) {
    const i = a.lastIndexOf(':');
    host = a.slice(0, i);
    port = Number(a.slice(i + 1));
    explicitPort = true;
  }
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error(tr("Adresse de serveur invalide"));
  return { host, port, explicitPort };
}

function varInt(n: number) {
  const out: number[] = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}

function readVarInt(b: Buffer, p: number): [number, number] | null {
  let v = 0;
  for (let i = 0; i < 5; i++) {
    if (p + i >= b.length) return null;
    const byte = b[p + i];
    v |= (byte & 0x7f) << (7 * i);
    if (!(byte & 0x80)) return [v, p + i + 1];
  }
  throw new Error(tr("Réponse invalide"));
}

function packet(id: number, ...parts: Buffer[]) {
  const body = Buffer.concat([varInt(id), ...parts]);
  return Buffer.concat([varInt(body.length), body]);
}

function mcString(s: string) {
  const b = Buffer.from(s, 'utf8');
  return Buffer.concat([varInt(b.length), b]);
}

// --- texte du MOTD (composants JSON et codes §) → segments colorés

const COLORS: Record<string, string> = {
  black: '#000000', dark_blue: '#0000aa', dark_green: '#00aa00', dark_aqua: '#00aaaa', dark_red: '#aa0000', dark_purple: '#aa00aa',
  gold: '#ffaa00', gray: '#aaaaaa', dark_gray: '#555555', blue: '#5555ff', green: '#55ff55', aqua: '#55ffff', red: '#ff5555',
  light_purple: '#ff55ff', yellow: '#ffff55', white: '#ffffff',
};
const CODES = '0123456789abcdef';
const CODE_NAMES = Object.keys(COLORS);

type Style = Omit<MotdPart, 'text'>;

function legacyParts(text: string, base: Style, out: MotdPart[]) {
  let style: Style = { ...base };
  const chunks = text.split(/§/);
  if (chunks[0]) out.push({ ...style, text: chunks[0] });
  for (let i = 1; i < chunks.length; i++) {
    const c = chunks[i];
    if (!c) continue;
    const code = c[0].toLowerCase();
    const k = CODES.indexOf(code);
    if (k >= 0) style = { ...base, color: COLORS[CODE_NAMES[k]] };
    else if (code === 'l') style = { ...style, bold: true };
    else if (code === 'o') style = { ...style, italic: true };
    else if (code === 'n') style = { ...style, underlined: true };
    else if (code === 'm') style = { ...style, strikethrough: true };
    else if (code === 'r') style = { ...base };
    if (c.length > 1) out.push({ ...style, text: c.slice(1) });
  }
}

function componentParts(c: any, base: Style, out: MotdPart[], depth = 0) {
  if (depth > 20 || out.length > 200) return;
  if (c == null) return;
  if (typeof c === 'string' || typeof c === 'number') return legacyParts(String(c), base, out);
  if (Array.isArray(c)) {
    for (const x of c) componentParts(x, base, out, depth + 1);
    return;
  }
  if (typeof c !== 'object') return;
  const style: Style = { ...base };
  if (typeof c.color === 'string') style.color = COLORS[c.color] || (/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : style.color);
  for (const k of ['bold', 'italic', 'underlined', 'strikethrough'] as const) if (typeof c[k] === 'boolean') style[k] = c[k];
  const text = typeof c.text === 'string' ? c.text : typeof c.translate === 'string' ? (c.fallback ?? c.translate) : '';
  if (text) legacyParts(text, style, out);
  if (Array.isArray(c.extra)) for (const x of c.extra) componentParts(x, style, out, depth + 1);
}

export function motdParts(description: unknown): MotdPart[] {
  const out: MotdPart[] = [];
  componentParts(description, {}, out);
  // fusion des segments consécutifs de même style, longueur bornée
  const merged: MotdPart[] = [];
  for (const p of out) {
    const last = merged[merged.length - 1];
    if (last && last.color === p.color && !!last.bold === !!p.bold && !!last.italic === !!p.italic && !!last.underlined === !!p.underlined && !!last.strikethrough === !!p.strikethrough)
      last.text += p.text;
    else merged.push({ ...p });
  }
  let total = 0;
  return merged.filter((p) => (total += p.text.length) <= 400);
}

const plain = (s: string) => s.replace(/§./g, '');

function connect(host: string, port: number, timeout: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    const t = setTimeout(() => {
      sock.destroy();
      reject(new Error(tr("Délai dépassé")));
    }, timeout);
    sock.once('connect', () => {
      clearTimeout(t);
      resolve(sock);
    });
    sock.once('error', (e: any) => {
      clearTimeout(t);
      reject(new Error(e?.code === 'ECONNREFUSED' ? tr("Connexion refusée") : e?.code === 'ENOTFOUND' ? tr("Adresse introuvable") : e?.message || String(e)));
    });
  });
}

/** Lit les octets reçus jusqu'à ce que `parse` renvoie un résultat. */
function readUntil<T>(sock: net.Socket, timeout: number, parse: (b: Buffer) => T | null): Promise<T> {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const done = (fn: () => void) => {
      clearTimeout(t);
      sock.off('data', onData);
      sock.off('close', onClose);
      sock.off('error', onError);
      fn();
    };
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length > 1 << 21) return done(() => reject(new Error(tr("Réponse trop volumineuse"))));
      try {
        const r = parse(buf);
        if (r !== null) done(() => resolve(r));
      } catch (e) {
        done(() => reject(e));
      }
    };
    const onClose = () => done(() => reject(new Error(tr("Connexion fermée par le serveur"))));
    const onError = (e: Error) => done(() => reject(e));
    const t = setTimeout(() => done(() => reject(new Error(tr("Délai dépassé")))), timeout);
    sock.on('data', onData);
    sock.once('close', onClose);
    sock.once('error', onError);
  });
}

async function modernPing(target: { host: string; port: number }, handshakeHost: string, handshakePort: number, timeout: number): Promise<ServerStatus> {
  const sock = await connect(target.host, target.port, timeout);
  try {
    const port = Buffer.alloc(2);
    port.writeUInt16BE(handshakePort);
    sock.write(Buffer.concat([packet(0x00, varInt(767), mcString(handshakeHost), port, varInt(1)), packet(0x00)]));
    const t0 = Date.now();
    const json = await readUntil(sock, timeout, (b) => {
      const len = readVarInt(b, 0);
      if (!len) return null;
      const [n, p] = len;
      if (b.length < p + n) return null;
      const id = readVarInt(b, p);
      if (!id || id[0] !== 0x00) throw new Error(tr("Réponse inattendue"));
      const sl = readVarInt(b, id[1]);
      if (!sl) throw new Error(tr("Réponse invalide"));
      return b.toString('utf8', sl[1], sl[1] + sl[0]);
    });
    let latency = Date.now() - t0;
    // Mesure de latence (ping/pong) ; certains serveurs ferment après le statut, on garde alors la première mesure
    try {
      const stamp = Buffer.alloc(8);
      stamp.writeBigInt64BE(BigInt(Date.now()));
      const t1 = Date.now();
      sock.write(packet(0x01, stamp));
      await readUntil(sock, Math.min(timeout, 3000), (b) => {
        const len = readVarInt(b, 0);
        return len && b.length >= len[1] + len[0] ? true : null;
      });
      latency = Date.now() - t1;
    } catch {
      /* pas de pong */
    }
    const data = JSON.parse(json);
    const favicon = typeof data.favicon === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=\r\n]+$/.test(data.favicon) && data.favicon.length < 200_000 ? data.favicon.replace(/\s/g, '') : undefined;
    const sample = Array.isArray(data.players?.sample) ? data.players.sample.slice(0, 12).map((p: any) => plain(String(p?.name ?? ''))).filter(Boolean) : undefined;
    return {
      online: true,
      latency,
      version: typeof data.version?.name === 'string' ? plain(data.version.name).slice(0, 80) : undefined,
      protocol: typeof data.version?.protocol === 'number' ? data.version.protocol : undefined,
      players: data.players && typeof data.players.online === 'number' ? { online: data.players.online, max: Number(data.players.max) || 0, sample } : undefined,
      motd: motdParts(data.description),
      favicon,
    };
  } finally {
    sock.destroy();
  }
}

/** Ancien protocole (serveurs 1.4 à 1.6). */
async function legacyPing(target: { host: string; port: number }, timeout: number): Promise<ServerStatus> {
  const sock = await connect(target.host, target.port, timeout);
  try {
    const t0 = Date.now();
    sock.write(Buffer.from([0xfe, 0x01]));
    const text = await readUntil(sock, timeout, (b) => {
      if (b.length < 3) return null;
      if (b[0] !== 0xff) throw new Error(tr("Réponse inattendue"));
      const chars = b.readUInt16BE(1);
      if (b.length < 3 + chars * 2) return null;
      const be = b.subarray(3, 3 + chars * 2);
      const le = Buffer.alloc(be.length);
      for (let i = 0; i < be.length; i += 2) {
        le[i] = be[i + 1];
        le[i + 1] = be[i];
      }
      return le.toString('utf16le');
    });
    const latency = Date.now() - t0;
    if (text.startsWith('§1\0')) {
      const [, protocol, version, motd, online, max] = text.split('\0');
      return { online: true, legacy: true, latency, protocol: Number(protocol), version, motd: motdParts(motd), players: { online: Number(online) || 0, max: Number(max) || 0 } };
    }
    const [motd, online, max] = text.split('§');
    return { online: true, legacy: true, latency, motd: motdParts(motd), players: { online: Number(online) || 0, max: Number(max) || 0 } };
  } finally {
    sock.destroy();
  }
}

export async function pingServer(address: string, timeout = 5000): Promise<ServerStatus> {
  let a: ReturnType<typeof parseAddress>;
  try {
    a = parseAddress(address);
  } catch (e: any) {
    return { online: false, error: e.message };
  }
  let target = { host: a.host, port: a.port };
  if (!a.explicitPort && !net.isIP(a.host)) {
    try {
      const srv = (await dns.resolveSrv(`_minecraft._tcp.${a.host}`)).sort((x, y) => x.priority - y.priority || y.weight - x.weight)[0];
      if (srv) target = { host: srv.name, port: srv.port };
    } catch {
      /* pas d'enregistrement SRV */
    }
  }
  try {
    return await modernPing(target, a.host, a.port, timeout);
  } catch (e: any) {
    if (/refusée|introuvable|Délai/.test(e?.message || '')) return { online: false, error: e.message };
    try {
      return await legacyPing(target, timeout);
    } catch {
      return { online: false, error: e?.message || String(e) };
    }
  }
}

/** Ping de plusieurs serveurs en parallèle (6 à la fois). */
export async function pingMany(addresses: string[]): Promise<Record<string, ServerStatus>> {
  const out: Record<string, ServerStatus> = {};
  const queue = [...new Set(addresses)].slice(0, 100);
  await Promise.all(
    Array.from({ length: Math.min(6, queue.length) }, async () => {
      for (let a = queue.shift(); a !== undefined; a = queue.shift()) out[a] = await pingServer(a);
    }),
  );
  return out;
}

/**
 * Serveurs des partenaires Lithavo en tête de la liste Multijoueur, juste avant le lancement (règles :
 * partner-servers.ts). La mémoire de chaque instance est gardée dans le dossier du launcher, pas dans celui du jeu.
 */
export async function syncPartnerServers(id: string, partners: PartnerServer[], enabled: boolean) {
  const memoFile = path.join(P.root, 'partenaires', `${id}.json`);
  const memo = { ...emptyMemo(), ...(await readJson<PartnerMemo>(memoFile, emptyMemo())) };
  // sans partenaire ni entrée à retirer, rien à écrire (et servers.dat n'est pas créé pour rien)
  if (!partners.length && !Object.keys(memo.added).length) return;
  const { root, list } = await load(id);
  const r = mergePartnerServers(list, partners, memo, { enabled, label: (p) => tr("{0} · partenaire", p.name) });
  if (r.changed) await save(id, root, r.list);
  await writeJson(memoFile, r.memo);
}
