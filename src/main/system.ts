import os from 'node:os';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { DiagnosticCheck, NewsItem, Stats, SystemInfo } from '../shared/types';
import { APP_VERSION, cachedJson, request } from './net';
import { P, dirSize, exists, formatBytes } from './util';
import { getSettings, recommendMemory } from './settings';
import { listInstances } from './instances';
import { detectJava } from './core/java';
import { encryptionAvailable, listAccounts } from './auth/accounts';
import { msAppStatus } from './auth/msapp';

import { tr } from './i18n';
export function getSystemInfo(): SystemInfo {
  const cpus = os.cpus();
  return {
    totalMemMB: Math.round(os.totalmem() / 1048576),
    freeMemMB: Math.round(os.freemem() / 1048576),
    cpus: cpus.length,
    cpuModel: cpus[0]?.model?.trim() || 'inconnu',
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    appVersion: APP_VERSION,
    electron: process.versions.electron || '',
    chrome: process.versions.chrome || '',
    node: process.versions.node,
    dataDir: P.root,
    recommendedMemory: recommendMemory(),
  };
}

async function ping(url: string): Promise<{ ok: boolean; ms: number; status?: number; err?: string }> {
  const t = Date.now();
  try {
    const res = await request(url, { method: 'GET', retries: 0, timeout: 8000 });
    await res.body?.cancel().catch(() => {});
    return { ok: res.status < 500, ms: Date.now() - t, status: res.status };
  } catch (e) {
    return { ok: false, ms: Date.now() - t, err: (e as Error).message };
  }
}

export async function runDiagnostics(): Promise<DiagnosticCheck[]> {
  const checks: DiagnosticCheck[] = [];
  const endpoints: [string, string, string][] = [
    ['mojang', tr("Serveurs Mojang (versions)"), 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'],
    ['assets', tr("Ressources du jeu"), 'https://resources.download.minecraft.net/'],
    ['libraries', tr("Bibliothèques Minecraft"), 'https://libraries.minecraft.net/'],
    ['modrinth', 'API Modrinth', 'https://api.modrinth.com/v2/tag/loader'],
    ['fabric', 'Fabric Meta', 'https://meta.fabricmc.net/v2/versions/loader'],
    ['forge', 'Maven Forge', 'https://maven.minecraftforge.net/'],
    ['neoforge', 'Maven NeoForge', 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge'],
    ['microsoft', tr("Connexion Microsoft"), 'https://login.microsoftonline.com/consumers/v2.0/.well-known/openid-configuration'],
  ];
  const results = await Promise.all(endpoints.map(([, , url]) => ping(url)));
  endpoints.forEach(([id, label], i) => {
    const r = results[i];
    checks.push({
      id,
      label,
      status: r.ok ? (r.ms > 2500 ? 'warn' : 'ok') : 'error',
      detail: r.ok ? tr("Joignable en {0} ms", r.ms) : tr("Injoignable{0}", r.err ? ` : ${r.err}` : r.status ? tr(" (HTTP {0})", r.status) : ''),
    });
  });

  // Espace disque
  try {
    const st = await fsp.statfs(P.root);
    const free = st.bavail * st.bsize;
    checks.push({
      id: 'disk',
      label: tr("Espace disque libre"),
      status: free < 2 * 1024 ** 3 ? 'error' : free < 8 * 1024 ** 3 ? 'warn' : 'ok',
      detail: tr("{0} disponibles sur le disque des données", formatBytes(free)),
    });
  } catch {
    /* statfs indisponible */
  }

  // Droits d'écriture
  try {
    const f = path.join(P.root, `.write-test-${Date.now()}`);
    await fsp.writeFile(f, 'ok');
    await fsp.rm(f);
    checks.push({ id: 'write', label: tr("Dossier de données"), status: 'ok', detail: tr("Accessible en écriture : {0}", P.root) });
  } catch (e) {
    checks.push({ id: 'write', label: tr("Dossier de données"), status: 'error', detail: tr("Écriture impossible : {0}", (e as Error).message) });
  }

  // Mémoire
  const s = getSettings();
  const total = Math.round(os.totalmem() / 1048576);
  const rec = recommendMemory(total);
  if (s.memoryMax && s.memoryMax > rec.max) {
    checks.push({ id: 'ram', label: tr("Mémoire allouée"), status: 'warn', detail: tr("{0} Mo alloués pour {1} Mo de RAM : risque de ralentissements. Maximum conseillé : {2} Mo.", s.memoryMax, total, rec.max) });
  } else {
    checks.push({ id: 'ram', label: tr("Mémoire allouée"), status: 'ok', detail: s.memoryMax ? tr("{0} Mo (machine : {1} Mo)", s.memoryMax, total) : tr("Automatique ({0} Mo vanilla / {1} Mo moddé)", rec.vanilla, rec.modded) });
  }

  // Java
  const javas = await detectJava().catch(() => []);
  checks.push({
    id: 'java',
    label: tr("Java"),
    status: 'ok',
    detail: javas.length ? tr("{0} installation(s) : {1}", javas.length, javas.map((j) => tr("Java {0}{1}", j.major, j.managed ? tr(" (géré)") : '')).join(', ')) : tr("Aucune installation détectée : Lithavo télécharge automatiquement le Java adapté à chaque version."),
  });

  // Comptes
  const accounts = listAccounts();
  const ms = msAppStatus();
  checks.push({
    id: 'accounts',
    label: tr("Comptes"),
    status: accounts.length ? 'ok' : 'warn',
    detail: accounts.length ? tr("{0} compte(s) · chiffrement des jetons {1}", accounts.length, encryptionAvailable() ? tr("actif (DPAPI)") : tr("indisponible")) : tr("Aucun compte configuré."),
  });
  checks.push({
    id: 'msclient',
    label: tr("Connexion Microsoft"),
    status: ms.available ? 'ok' : 'warn',
    detail: !ms.available
      ? tr("Non activée dans cette version : aucun ID d’application Microsoft n’a été intégré à la construction (voir README › Distribuer Lithavo).")
      : ms.overridden
        ? tr("Activée, avec l’ID d’application saisi dans les paramètres.")
        : tr("Activée (ID d’application intégré à cette version)."),
  });
  return checks;
}

let statsCache: { t: number; v: Stats } | null = null;

export async function getStats(withStorage = false): Promise<Stats> {
  const list = await listInstances();
  const totalPlayTime = list.reduce((s, i) => s + (i.playTime || 0), 0);
  const totalLaunches = list.reduce((s, i) => s + (i.launchCount || 0), 0);
  const most = [...list].sort((a, b) => (b.playTime || 0) - (a.playTime || 0))[0];
  const stats: Stats = {
    totalPlayTime,
    totalLaunches,
    instances: list.length,
    mostPlayed: most && most.playTime ? { id: most.id, name: most.name, playTime: most.playTime } : undefined,
  };
  if (withStorage) {
    if (statsCache && Date.now() - statsCache.t < 60000 && statsCache.v.storage) stats.storage = statsCache.v.storage;
    else {
      const [instances, libraries, assets, runtimes, cache, versions] = await Promise.all([
        dirSize(P.instances),
        dirSize(P.libraries),
        dirSize(P.assets),
        dirSize(P.runtimes),
        dirSize(P.cache),
        dirSize(P.versions),
      ]);
      stats.storage = { instances, libraries: libraries + versions, assets, runtimes, cache, total: instances + libraries + versions + assets + runtimes + cache };
      statsCache = { t: Date.now(), v: stats };
    }
  }
  return stats;
}

export function resetStorageStats() {
  statsCache = null;
}

export async function clearCache() {
  await fsp.rm(path.join(P.cache, 'http'), { recursive: true, force: true });
  await fsp.rm(path.join(P.cache, 'installers'), { recursive: true, force: true });
  await fsp.rm(path.join(P.cache, 'modpacks'), { recursive: true, force: true });
  await fsp.rm(path.join(P.cache, 'argfiles'), { recursive: true, force: true });
  await fsp.rm(path.join(P.cache, 'forge-tmp'), { recursive: true, force: true });
  if (await exists(P.natives)) await fsp.rm(P.natives, { recursive: true, force: true }).catch(() => {});
  statsCache = null;
}

const NEWS_BASE = 'https://launchercontent.mojang.com';

export async function getNews(): Promise<NewsItem[]> {
  const r = await cachedJson<any>(`${NEWS_BASE}/v2/javaPatchNotes.json`, 60 * 60 * 1000);
  return (r.entries || []).slice(0, 12).map((e: any) => ({
    title: e.title,
    version: e.version,
    type: e.type,
    date: e.date,
    image: e.image?.url ? NEWS_BASE + e.image.url : undefined,
    summary: e.shortText,
    url: e.contentPath ? `${NEWS_BASE}/v2/${e.contentPath}` : undefined,
  }));
}

export async function getPatchNote(url: string): Promise<{ title: string; body: string }> {
  if (!url.startsWith(`${NEWS_BASE}/`)) throw new Error(tr("URL refusée"));
  const r = await cachedJson<any>(url, 24 * 3600 * 1000);
  return { title: r.title, body: String(r.body || '').replace(/src="\/(?!\/)/g, `src="${NEWS_BASE}/`) };
}
