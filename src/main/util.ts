import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

import { tr } from './i18n';
/** Bus d'événements interne : relayé vers l'interface par le processus principal. */
export const bus = new EventEmitter();
bus.setMaxListeners(50);

// ---------------------------------------------------------------- chemins

let ROOT = '';
export function setRoot(r: string) {
  ROOT = r;
}
export const P = {
  get root() {
    return ROOT;
  },
  get instances() {
    return path.join(ROOT, 'instances');
  },
  get meta() {
    return path.join(ROOT, 'meta');
  },
  get versions() {
    return path.join(ROOT, 'meta', 'versions');
  },
  get libraries() {
    return path.join(ROOT, 'meta', 'libraries');
  },
  get assets() {
    return path.join(ROOT, 'meta', 'assets');
  },
  get natives() {
    return path.join(ROOT, 'meta', 'natives');
  },
  get runtimes() {
    return path.join(ROOT, 'runtimes');
  },
  get cache() {
    return path.join(ROOT, 'cache');
  },
  get backups() {
    return path.join(ROOT, 'backups');
  },
  get logs() {
    return path.join(ROOT, 'logs');
  },
};

// ---------------------------------------------------------------- fichiers

export async function ensureDir(dir: string) {
  await fsp.mkdir(dir, { recursive: true });
}

export async function exists(p: string) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function statSafe(p: string) {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

export async function readJson<T = any>(p: string, fallback?: T): Promise<T> {
  try {
    return JSON.parse(await fsp.readFile(p, 'utf8'));
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw e;
  }
}

/** Écriture atomique (fichier temporaire + renommage) pour ne jamais corrompre un JSON. */
/** Exécute les tâches d'une même clé l'une après l'autre (évite les écritures concurrentes). */
const queues = new Map<string, Promise<unknown>>();
export function serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  queues.set(key, next);
  next.finally(() => queues.get(key) === next && queues.delete(key)).catch(() => {});
  return next;
}

/** Écriture atomique (fichier temporaire + renommage), sérialisée par fichier. */
export function writeJson(p: string, data: unknown, pretty = true) {
  const text = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  return serialize(`json:${path.resolve(p).toLowerCase()}`, async () => {
    await ensureDir(path.dirname(p));
    const tmp = `${p}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fsp.writeFile(tmp, text);
    for (let i = 0; ; i++) {
      try {
        await fsp.rename(tmp, p);
        return;
      } catch (e) {
        // Windows : un antivirus ou un lecteur peut verrouiller brièvement le fichier.
        if (i < 5 && ['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code || '')) {
          await new Promise((r) => setTimeout(r, 40 * (i + 1)));
          continue;
        }
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
    }
  });
}

export function sha1File(p: string, algo = 'sha1'): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo);
    const s = fs.createReadStream(p);
    s.on('error', reject);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

export function sha1(data: string | Buffer) {
  return crypto.createHash('sha1').update(data).digest('hex');
}

export async function dirSize(dir: string): Promise<number> {
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  // Par lots pour limiter le nombre de fichiers ouverts simultanément.
  for (let i = 0; i < entries.length; i += 64) {
    const sizes = await Promise.all(
      entries.slice(i, i + 64).map(async (e) => {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) return dirSize(full);
        if (e.isFile()) return (await statSafe(full))?.size || 0;
        return 0;
      }),
    );
    for (const s of sizes) total += s;
  }
  return total;
}

/** Copie récursive (utilisée pour dupliquer des instances, extraire des overrides…). */
export async function copyDir(src: string, dest: string, filter?: (rel: string) => boolean, base = src) {
  await ensureDir(dest);
  for (const e of await fsp.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    const rel = path.relative(base, s).replace(/\\/g, '/');
    if (filter && !filter(rel)) continue;
    if (e.isDirectory()) await copyDir(s, d, filter, base);
    else if (e.isFile()) await fsp.copyFile(s, d);
  }
}

/** Vérifie qu'un chemin relatif (venant d'un modpack, d'une archive…) ne sort pas du dossier cible. */
export function safeJoin(base: string, rel: string): string {
  const target = path.resolve(base, rel);
  const root = path.resolve(base);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error(tr("Chemin refusé (hors du dossier) : {0}", rel));
  }
  return target;
}

// ---------------------------------------------------------------- maven

/** "group:artifact:version[:classifier][@ext]" -> chemin relatif maven */
export function mavenPath(name: string): string {
  let ext = 'jar';
  let coord = name;
  const at = coord.indexOf('@');
  if (at !== -1) {
    ext = coord.slice(at + 1);
    coord = coord.slice(0, at);
  }
  const parts = coord.split(':');
  const [group, artifact, version] = parts;
  const classifier = parts[3];
  const file = `${artifact}-${version}${classifier ? `-${classifier}` : ''}.${ext}`;
  return [...group.split('.'), artifact, version, file].join('/');
}

/** Clé de déduplication d'une bibliothèque (sans la version). */
export function libKey(name: string): string {
  const parts = name.split('@')[0].split(':');
  return `${parts[0]}:${parts[1]}${parts[3] ? `:${parts[3]}` : ''}`;
}

// ---------------------------------------------------------------- divers

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function slugify(s: string) {
  const base = s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._ -]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 40);
  return base || 'instance';
}

export function formatBytes(n: number) {
  if (n < 1024) return tr("{0} o", n);
  const u = [tr("Ko"), tr("Mo"), tr("Go"), tr("To")];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}

export function uuidFromOfflineName(name: string) {
  // UUID v3 identique à celui utilisé par le serveur pour les joueurs hors-ligne ("OfflinePlayer:<nom>")
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${name}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return hash.toString('hex');
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

export class CancelledError extends Error {
  constructor() {
    super(tr("Opération annulée"));
    this.name = 'CancelledError';
  }
}
