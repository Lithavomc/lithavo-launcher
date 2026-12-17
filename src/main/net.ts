import fsp from 'node:fs/promises';
import path from 'node:path';
import { P, readJson, writeJson, sleep, sha1 } from './util';

import { tr } from './i18n';
declare const __LITHAVO_VERSION__: string;
/** version de package.json, fournie à la construction (scripts/build.mjs) */
export const APP_VERSION = typeof __LITHAVO_VERSION__ === 'string' ? __LITHAVO_VERSION__ : '1.0.0-beta.1';
export const USER_AGENT = `LithavoLauncher/${APP_VERSION} (Minecraft launcher; Electron)`;

export class HttpError extends Error {
  constructor(
    public status: number,
    public url: string,
    public body?: string,
  ) {
    super(tr("HTTP {0} sur {1}{2}", status, new URL(url).host, body ? ` : ${body.slice(0, 300)}` : ''));
  }
}

interface RequestOpts {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  form?: Record<string, string>;
  retries?: number;
  timeout?: number;
  signal?: AbortSignal;
}

/** fetch avec délai d'expiration, nouvelles tentatives (erreurs réseau / 5xx / 429) et User-Agent. */
export async function request(url: string, opts: RequestOpts = {}): Promise<Response> {
  const retries = opts.retries ?? 3;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error(tr("Délai réseau dépassé"))), opts.timeout ?? 30000);
    const onAbort = () => ctrl.abort(opts.signal?.reason);
    opts.signal?.addEventListener('abort', onAbort);
    try {
      const headers: Record<string, string> = { 'User-Agent': USER_AGENT, ...opts.headers };
      let body: any;
      if (opts.form) {
        body = new URLSearchParams(opts.form).toString();
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
      } else if (opts.body !== undefined) {
        body = JSON.stringify(opts.body);
        headers['Content-Type'] = 'application/json';
        headers['Accept'] = headers['Accept'] || 'application/json';
      }
      const res = await fetch(url, { method: opts.method || (body ? 'POST' : 'GET'), headers, body, signal: ctrl.signal });
      if ((res.status >= 500 || res.status === 429) && attempt < retries) {
        const ra = Number(res.headers.get('retry-after'));
        await sleep(ra > 0 ? Math.min(ra * 1000, 10000) : 600 * 2 ** attempt);
        continue;
      }
      return res;
    } catch (e) {
      lastErr = e;
      if (opts.signal?.aborted) throw e;
      if (attempt < retries) await sleep(500 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }
  throw new Error(tr("Réseau indisponible ({0}) : {1}", new URL(url).host, (lastErr as Error)?.message || lastErr));
}

export async function getJson<T = any>(url: string, opts: RequestOpts = {}): Promise<T> {
  const res = await request(url, opts);
  if (!res.ok) throw new HttpError(res.status, url, await res.text().catch(() => ''));
  return (await res.json()) as T;
}

export async function postJson<T = any>(url: string, body: unknown, opts: RequestOpts = {}): Promise<T> {
  return getJson<T>(url, { ...opts, method: 'POST', body });
}

// ------------------------------------------------------------ cache

const memCache = new Map<string, { t: number; v: unknown }>();

/**
 * JSON mis en cache en mémoire et sur disque. En cas de panne réseau, la dernière copie
 * disque est renvoyée : le launcher reste utilisable hors-ligne.
 */
export async function cachedJson<T = any>(url: string, ttlMs: number, opts: RequestOpts & { disk?: boolean } = {}): Promise<T> {
  const key = url + (opts.body ? JSON.stringify(opts.body) : '');
  const m = memCache.get(key);
  if (m && Date.now() - m.t < ttlMs) return m.v as T;
  const file = path.join(P.cache, 'http', `${sha1(key)}.json`);
  if (opts.disk !== false) {
    try {
      const st = await fsp.stat(file);
      if (Date.now() - st.mtimeMs < ttlMs) {
        const v = await readJson<T>(file);
        memCache.set(key, { t: st.mtimeMs, v });
        return v;
      }
    } catch {
      /* pas de cache */
    }
  }
  try {
    const v = await getJson<T>(url, opts);
    memCache.set(key, { t: Date.now(), v });
    if (opts.disk !== false) writeJson(file, v, false).catch(() => {});
    return v;
  } catch (e) {
    if (opts.disk !== false) {
      try {
        const v = await readJson<T>(file);
        return v;
      } catch {
        /* rien en cache */
      }
    }
    throw e;
  }
}

export function clearMemCache() {
  memCache.clear();
}
