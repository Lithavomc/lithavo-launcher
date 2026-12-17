import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { USER_AGENT } from '../net';
import { CancelledError, ensureDir, sha1File, sleep, statSafe } from '../util';

import { tr } from '../i18n';
export interface DlItem {
  url: string;
  path: string;
  sha1?: string;
  size?: number;
  /** URLs de secours essayées si la principale échoue */
  fallback?: string[];
}

export interface DlProgress {
  done: number;
  total: number;
  bytes: number;
  totalBytes: number;
  speed: number;
}

export interface DlOptions {
  concurrency?: number;
  signal?: AbortSignal;
  /** 'size' : vérification rapide (taille) ; 'hash' : vérification SHA-1 complète (réparation) */
  verify?: 'size' | 'hash';
  onProgress?: (p: DlProgress) => void;
}

let defaultConcurrency = 12;
export function setDefaultConcurrency(n: number) {
  defaultConcurrency = Math.max(1, Math.min(64, n | 0));
}

async function isValid(item: DlItem, mode: 'size' | 'hash'): Promise<boolean> {
  const st = await statSafe(item.path);
  if (!st || !st.isFile()) return false;
  if (item.size !== undefined && item.size > 0 && st.size !== item.size) return false;
  if (mode === 'hash' && item.sha1) {
    return (await sha1File(item.path)) === item.sha1.toLowerCase();
  }
  if (item.size === undefined && st.size === 0) return false;
  return true;
}

/** Exécute fn sur chaque élément avec une concurrence limitée. */
export async function pool<T>(items: T[], concurrency: number, fn: (item: T, i: number) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  let failed: unknown = null;
  const worker = async () => {
    while (next < items.length && !failed) {
      if (signal?.aborted) throw new CancelledError();
      const i = next++;
      try {
        await fn(items[i], i);
      } catch (e) {
        failed = failed || e;
        throw e;
      }
    }
  };
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, worker);
  const results = await Promise.allSettled(workers);
  if (failed) throw failed;
  for (const r of results) if (r.status === 'rejected') throw r.reason;
}

/**
 * Télécharge un fichier avec reprise (en-tête Range sur le fichier .part),
 * détection de blocage et vérification SHA-1 à la volée.
 */
async function downloadOne(item: DlItem, url: string, signal: AbortSignal | undefined, onBytes: (n: number) => void) {
  await ensureDir(path.dirname(item.path));
  const part = `${item.path}.part`;
  const hash = crypto.createHash('sha1');
  let start = 0;
  const pst = await statSafe(part);
  if (pst && pst.size > 0 && (!item.size || pst.size < item.size)) {
    start = pst.size;
  } else if (pst) {
    await fsp.rm(part, { force: true });
  }

  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  let stall: NodeJS.Timeout | null = null;
  const armStall = () => {
    if (stall) clearTimeout(stall);
    stall = setTimeout(() => ctrl.abort(new Error(tr("Téléchargement bloqué (aucune donnée reçue)"))), 25000);
  };
  armStall();
  try {
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
    if (start > 0) headers.Range = `bytes=${start}-`;
    const res = await fetch(url, { headers, signal: ctrl.signal, redirect: 'follow' });
    if (res.status === 416) {
      // La partie locale est déjà complète ou invalide : on repart de zéro.
      await fsp.rm(part, { force: true });
      throw new Error(tr("Plage invalide, nouvelle tentative"));
    }
    if (!res.ok || !res.body) throw new Error(tr("HTTP {0} pour {1}", res.status, path.basename(item.path)));
    let append = false;
    if (res.status === 206 && start > 0) {
      append = true;
      // Re-hacher la partie déjà présente
      await new Promise<void>((resolve, reject) => {
        const rs = fs.createReadStream(part);
        rs.on('data', (d) => hash.update(d));
        rs.on('end', resolve);
        rs.on('error', reject);
      });
      onBytes(start);
    }
    const ws = fs.createWriteStream(part, { flags: append ? 'a' : 'w' });
    try {
      for await (const chunk of res.body as any as AsyncIterable<Uint8Array>) {
        armStall();
        hash.update(chunk);
        onBytes(chunk.length);
        if (!ws.write(chunk)) await once(ws, 'drain');
      }
    } finally {
      ws.end();
      await once(ws, 'close').catch(() => {});
    }
    const digest = hash.digest('hex');
    if (item.sha1 && digest !== item.sha1.toLowerCase()) {
      await fsp.rm(part, { force: true });
      throw new Error(tr("Somme de contrôle invalide pour {0}", path.basename(item.path)));
    }
    if (item.size) {
      const st = await fsp.stat(part);
      if (st.size !== item.size) {
        await fsp.rm(part, { force: true });
        throw new Error(tr("Taille inattendue pour {0}", path.basename(item.path)));
      }
    }
    await fsp.rm(item.path, { force: true });
    await fsp.rename(part, item.path);
  } finally {
    if (stall) clearTimeout(stall);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function downloadWithRetry(item: DlItem, signal: AbortSignal | undefined, onBytes: (n: number) => void) {
  const urls = [item.url, ...(item.fallback || [])];
  let lastErr: unknown;
  for (const url of urls) {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (signal?.aborted) throw new CancelledError();
      let received = 0;
      try {
        await downloadOne(item, url, signal, (n) => {
          received += n;
          onBytes(n);
        });
        return;
      } catch (e) {
        lastErr = e;
        onBytes(-received); // on retire les octets comptés d'une tentative ratée
        if (signal?.aborted) throw new CancelledError();
        if (/HTTP 404|HTTP 403/.test(String((e as Error)?.message))) break; // inutile de réessayer cette URL
        await sleep(400 * 2 ** attempt);
      }
    }
  }
  throw new Error(tr("Échec du téléchargement de {0} : {1}", path.basename(item.path), (lastErr as Error)?.message || lastErr));
}

/**
 * Téléchargements en cours, par fichier de destination, partagés entre toutes les tâches : deux
 * installations simultanées (ex. Forge et Quilt sur la même version) écriraient sinon le même
 * fichier .part en même temps et le corrompraient.
 */
const inflight = new Map<string, Promise<void>>();

function untilAbort<T>(p: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(new CancelledError());
  return new Promise<T>((res, rej) => {
    const onAbort = () => rej(new CancelledError());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => (signal.removeEventListener('abort', onAbort), res(v)),
      (e) => (signal.removeEventListener('abort', onAbort), rej(e)),
    );
  });
}

async function downloadShared(item: DlItem, mode: 'size' | 'hash', signal: AbortSignal | undefined, onBytes: (n: number) => void) {
  const key = process.platform === 'win32' ? path.resolve(item.path).toLowerCase() : path.resolve(item.path);
  for (let other = inflight.get(key); other; other = inflight.get(key)) {
    await untilAbort(other.catch(() => undefined), signal);
    if (await isValid(item, mode)) return; // déjà téléchargé par une autre tâche
  }
  const p = downloadWithRetry(item, signal, onBytes);
  inflight.set(key, p);
  try {
    await p;
  } finally {
    if (inflight.get(key) === p) inflight.delete(key);
  }
}

export async function downloadAll(items: DlItem[], opts: DlOptions = {}): Promise<{ downloaded: number; bytes: number }> {
  const mode = opts.verify || 'size';
  // Déduplication par chemin
  const map = new Map<string, DlItem>();
  for (const it of items) if (it.url && it.path) map.set(path.resolve(it.path), it);
  const all = [...map.values()];

  // 1) Vérification des fichiers existants (en parallèle, sans réseau)
  const needed: DlItem[] = [];
  await pool(all, mode === 'hash' ? 8 : 48, async (it) => {
    if (!(await isValid(it, mode))) needed.push(it);
  }, opts.signal);

  const total = needed.length;
  let done = 0;
  let bytes = 0;
  const totalBytes = needed.reduce((s, i) => s + (i.size || 0), 0);
  const samples: { t: number; b: number }[] = [];
  let lastReport = 0;
  const report = (force = false) => {
    const now = Date.now();
    if (!force && now - lastReport < 100) return;
    lastReport = now;
    samples.push({ t: now, b: bytes });
    while (samples.length > 2 && now - samples[0].t > 3000) samples.shift();
    const first = samples[0];
    const speed = now - first.t > 200 ? ((bytes - first.b) * 1000) / (now - first.t) : 0;
    opts.onProgress?.({ done, total, bytes, totalBytes: Math.max(totalBytes, bytes), speed });
  };
  report(true);
  if (!total) return { downloaded: 0, bytes: 0 };

  // Les gros fichiers d'abord : meilleure utilisation de la bande passante en fin de file.
  needed.sort((a, b) => (b.size || 0) - (a.size || 0));
  await pool(
    needed,
    opts.concurrency || defaultConcurrency,
    async (it) => {
      await downloadShared(it, mode, opts.signal, (n) => {
        bytes += n;
        report();
      });
      done++;
      report();
    },
    opts.signal,
  );
  report(true);
  return { downloaded: total, bytes };
}

export async function downloadFile(item: DlItem, opts: DlOptions = {}) {
  return downloadAll([item], opts);
}
