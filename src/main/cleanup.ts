// Nettoyage intelligent : ne propose que ce qui se retélécharge automatiquement (versions,
// bibliothèques, ressources et runtimes Java inutilisés, cache) et les vieux journaux.
// Les mondes, mods, captures et configurations ne sont jamais concernés.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CleanupCategoryId, CleanupPlan, CleanupResult } from '../shared/types';
import { P, exists, readJson } from './util';
import { gameDirOf, listInstances } from './instances';
import { runningIds } from './core/game';
import { listTasks, runTask } from './tasks';
import { computeLibraries } from './core/install';
import { versionJsonPath, type VersionJson } from './core/versions';
import { getSettings } from './settings';
import { resetStorageStats } from './system';

import { tr } from './i18n';
const DAY = 86400e3;
const LOG_DAYS = 14;
const CRASH_DAYS = 30;

interface Target {
  path: string;
  size: number;
  dir?: boolean;
}
interface Category {
  id: CleanupCategoryId;
  label: string;
  desc: string;
  defaultOn: boolean;
  targets: Target[];
  examples: string[];
  note?: string;
}

const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();

async function walk(dir: string, fn: (file: string, st: fs.Stats) => void) {
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, fn);
    else if (e.isFile()) {
      const st = await fsp.stat(full).catch(() => null);
      if (st) fn(full, st);
    }
  }
}

async function sizeOf(p: string): Promise<number> {
  const st = await fsp.stat(p).catch(() => null);
  if (!st) return 0;
  if (!st.isDirectory()) return st.size;
  let n = 0;
  await walk(p, (_f, s) => (n += s.size));
  return n;
}

// ------------------------------------------------------------------ versions utilisées

interface LocalVersion {
  id: string;
  json: VersionJson;
  /** loader identifié (fabric/quilt par le nom, forge/neoforge par le marqueur d'installation) */
  loader?: 'fabric' | 'quilt' | 'forge' | 'neoforge';
  loaderVersion?: string;
  marker?: string;
  /** Fichiers installés par l'installateur Forge / NeoForge (chemins relatifs à libraries) */
  files?: string[];
}

async function localVersions(): Promise<Map<string, LocalVersion>> {
  const out = new Map<string, LocalVersion>();
  const markers = new Map<string, { kind: 'forge' | 'neoforge'; version: string; file: string; files?: string[] }>();
  const mdir = path.join(P.meta, 'loaders');
  for (const f of await fsp.readdir(mdir).catch(() => [] as string[])) {
    const m = /^(neoforge|forge)-(.+)\.json$/.exec(f);
    if (!m) continue;
    const j = await readJson<{ id?: string; files?: string[] }>(path.join(mdir, f), {} as any);
    if (j?.id) markers.set(j.id, { kind: m[1] as 'forge' | 'neoforge', version: m[2], file: path.join(mdir, f), files: Array.isArray(j.files) ? j.files : undefined });
  }
  for (const id of await fsp.readdir(P.versions).catch(() => [] as string[])) {
    const json = await readJson<VersionJson | null>(versionJsonPath(id), null);
    if (!json) continue;
    const v: LocalVersion = { id, json };
    const mc = json.inheritsFrom;
    if (mc) {
      for (const k of ['fabric', 'quilt'] as const) {
        const pre = `${k}-loader-`;
        if (id.startsWith(pre) && id.endsWith(`-${mc}`)) {
          v.loader = k;
          v.loaderVersion = id.slice(pre.length, id.length - mc.length - 1);
        }
      }
      const mk = markers.get(id);
      if (mk) {
        v.loader = mk.kind;
        v.loaderVersion = mk.version;
        v.marker = mk.file;
        v.files = mk.files;
      }
    }
    out.set(id, v);
  }
  return out;
}

/** Versions nécessaires aux instances existantes (et leurs parents). Les profils non identifiés sont gardés. */
async function usedVersions(all: Map<string, LocalVersion>) {
  const instances = await listInstances();
  const keep = new Set<string>();
  for (const v of all.values()) {
    // Version réellement installée pour une instance (mémorisée au dernier lancement)
    if (instances.some((i) => i.versionId === v.id)) {
      keep.add(v.id);
      continue;
    }
    const mc = v.json.inheritsFrom;
    if (!mc) {
      if (instances.some((i) => i.gameVersion === v.id)) keep.add(v.id);
      continue;
    }
    if (!v.loader) {
      keep.add(v.id); // profil inconnu (installé à la main ?) : on n'y touche pas
      continue;
    }
    const used = instances.some((i) => i.loader === v.loader && i.gameVersion === mc && (!i.loaderVersion || i.loaderVersion === v.loaderVersion));
    if (used) keep.add(v.id);
  }
  // Parents des versions gardées
  for (const id of [...keep]) {
    let cur = all.get(id)?.json.inheritsFrom;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      keep.add(cur);
      cur = all.get(cur)?.json.inheritsFrom;
    }
  }
  return { keep, instances };
}

function chainOf(id: string, all: Map<string, LocalVersion>) {
  const chain: LocalVersion[] = [];
  let cur: string | undefined = id;
  while (cur && !chain.some((c) => c.id === cur)) {
    const v = all.get(cur);
    if (!v) break;
    chain.push(v);
    cur = v.json.inheritsFrom;
  }
  return chain;
}

// ------------------------------------------------------------------ catégories

async function versionsAndLibraries(all: Map<string, LocalVersion>, keep: Set<string>): Promise<Category> {
  const targets: Target[] = [];
  const examples: string[] = [];
  for (const v of all.values()) {
    if (keep.has(v.id)) continue;
    targets.push({ path: path.join(P.versions, v.id), size: await sizeOf(path.join(P.versions, v.id)), dir: true });
    if (v.marker) targets.push({ path: v.marker, size: 0 });
    examples.push(v.id);
  }

  // Bibliothèques encore référencées par les versions gardées
  const keepLibs = new Set<string>();
  const protect: string[] = [];
  // Dossiers de version des loaders gardés : tout artefact « net/minecraftforge/<nom>/<v>/ » ou « net/neoforged/<nom>/<v>/ »
  const loaderDirs = new Set<string>();
  const libRoot = norm(P.libraries) + '/';
  for (const id of keep) {
    for (const v of chainOf(id, all)) {
      for (const l of computeLibraries({ ...v.json, libraries: v.json.libraries || [] })) keepLibs.add(norm(l.path));
      // Chemins cités directement dans les arguments JVM (module path de Forge / NeoForge)
      const jvm = JSON.stringify(v.json.arguments?.jvm || []);
      for (const m of jvm.matchAll(/\$\{library_directory\}\/([^$"\\]+?\.jar)/g)) keepLibs.add(libRoot + m[1].toLowerCase());
      // Fichiers générés par l'installateur Forge / NeoForge (jeu patché) : absents des listes, toujours protégés
      const mc = v.json.inheritsFrom;
      const forgeLike = v.loader === 'forge' || v.loader === 'neoforge' || (!v.loader && /forge/i.test(v.id));
      if (v.json.inheritsFrom && forgeLike) {
        if (mc) protect.push(`${libRoot}net/minecraft/client/${mc.toLowerCase()}-`, `${libRoot}net/minecraft/client/${mc.toLowerCase()}/`);
        // FML charge aussi des bibliothèques absentes du profil (fmlcore, javafmllanguage, mclanguage…) :
        // tout ce qui porte le numéro de version du loader est protégé.
        if (v.loaderVersion) loaderDirs.add(`/${v.loaderVersion.toLowerCase()}/`);
        else protect.push(`${libRoot}net/minecraftforge/`, `${libRoot}net/neoforged/`);
        for (const rel of v.files || []) keepLibs.add(libRoot + norm(rel));
      }
    }
  }
  let libCount = 0;
  await walk(P.libraries, (f, st) => {
    const n = norm(f);
    if (keepLibs.has(n) || protect.some((p) => n.startsWith(p))) return;
    if ((n.startsWith(`${libRoot}net/minecraftforge/`) || n.startsWith(`${libRoot}net/neoforged/`)) && [...loaderDirs].some((d) => n.includes(d))) return;
    targets.push({ path: f, size: st.size });
    libCount++;
  });
  if (libCount) examples.push(tr("{0} bibliothèque(s)", libCount));
  return {
    id: 'versions',
    label: tr("Versions et bibliothèques inutilisées"),
    desc: tr("Versions de Minecraft et de loaders qu’aucune instance n’utilise plus (instances supprimées, loaders mis à jour). Elles seront retéléchargées si besoin."),
    defaultOn: true,
    targets,
    examples,
  };
}

async function assets(all: Map<string, LocalVersion>, keep: Set<string>): Promise<Category> {
  const cat: Category = {
    id: 'assets',
    label: tr("Ressources du jeu inutilisées"),
    desc: tr("Sons, langues et textures des versions qui ne servent plus. Elles seront retéléchargées si besoin."),
    defaultOn: true,
    targets: [],
    examples: [],
  };
  const indexes = new Set<string>();
  for (const id of keep) {
    const idx = chainOf(id, all).find((v) => v.json.assetIndex)?.json.assetIndex?.id;
    if (idx) indexes.add(idx);
  }
  const hashes = new Set<string>();
  for (const idx of indexes) {
    const j = await readJson<any>(path.join(P.assets, 'indexes', `${idx}.json`), null);
    if (!j) {
      cat.note = tr("Index « {0} » absent : analyse des ressources ignorée par prudence.", idx);
      return cat;
    }
    for (const o of Object.values<any>(j.objects || {})) if (typeof o?.hash === 'string') hashes.add(o.hash.toLowerCase());
  }
  for (const f of await fsp.readdir(path.join(P.assets, 'indexes')).catch(() => [] as string[])) {
    if (f.endsWith('.json') && !indexes.has(f.slice(0, -5))) {
      const p = path.join(P.assets, 'indexes', f);
      cat.targets.push({ path: p, size: await sizeOf(p) });
      cat.examples.push(`index ${f.slice(0, -5)}`);
    }
  }
  let n = 0;
  await walk(path.join(P.assets, 'objects'), (f, st) => {
    const h = path.basename(f).toLowerCase();
    if (/^[0-9a-f]{40}$/.test(h) && !hashes.has(h)) {
      cat.targets.push({ path: f, size: st.size });
      n++;
    }
  });
  if (n) cat.examples.push(tr("{0} fichier(s)", n));
  return cat;
}

async function runtimes(all: Map<string, LocalVersion>, keep: Set<string>, instances: { javaPath?: string }[]): Promise<Category> {
  const cat: Category = {
    id: 'runtimes',
    label: tr("Runtimes Java inutilisés"),
    desc: tr("Versions de Java téléchargées par Lithavo dont aucune instance n’a besoin. Elles seront retéléchargées si besoin."),
    defaultOn: true,
    targets: [],
    examples: [],
  };
  const need = new Set<string>();
  for (const id of keep) {
    const chain = chainOf(id, all);
    if (!chain.length || chain.at(-1)!.json.inheritsFrom) {
      cat.note = tr("Version parente de « {0} » absente : runtimes conservés par prudence.", id);
      return cat;
    }
    need.add(chain.find((v) => v.json.javaVersion)?.json.javaVersion?.component || 'jre-legacy');
  }
  const custom = [getSettings().javaPath, ...instances.map((i) => i.javaPath)].filter(Boolean).map((p) => norm(p!));
  for (const comp of await fsp.readdir(P.runtimes).catch(() => [] as string[])) {
    const dir = path.join(P.runtimes, comp);
    if (need.has(comp) || !(await exists(path.join(dir, '.lithavo-runtime.json')))) continue;
    if (custom.some((c) => c.startsWith(norm(dir) + '/'))) continue; // choisi à la main dans les paramètres
    cat.targets.push({ path: dir, size: await sizeOf(dir), dir: true });
    cat.examples.push(comp);
  }
  return cat;
}

async function cache(): Promise<Category> {
  const cat: Category = {
    id: 'cache',
    label: tr("Cache"),
    desc: tr("Réponses d’API, installateurs de loaders, modpacks téléchargés et fichiers temporaires."),
    defaultOn: true,
    targets: [],
    examples: [],
  };
  for (const sub of ['http', 'installers', 'modpacks', 'argfiles', 'forge-tmp']) {
    const p = path.join(P.cache, sub);
    const size = await sizeOf(p);
    if (size || (await exists(p))) {
      cat.targets.push({ path: p, size, dir: true });
      if (size) cat.examples.push(sub);
    }
  }
  if (await exists(P.natives)) cat.targets.push({ path: P.natives, size: await sizeOf(P.natives), dir: true });
  return cat;
}

async function oldFiles(instances: { id: string }[]): Promise<{ logs: Category; crashes: Category }> {
  const now = Date.now();
  const logs: Category = {
    id: 'logs',
    label: tr("Journaux de plus de {0} jours", LOG_DAYS),
    desc: tr("Anciens journaux du jeu (logs/*.log.gz) et du launcher. Le dernier journal de chaque instance est gardé."),
    defaultOn: true,
    targets: [],
    examples: [],
  };
  const crashes: Category = {
    id: 'crashes',
    label: tr("Rapports de plantage de plus de {0} jours", CRASH_DAYS),
    desc: tr("Rapports crash-reports et fichiers hs_err de Java. Utiles pour diagnostiquer un problème : décoché par défaut."),
    defaultOn: false,
    targets: [],
    examples: [],
  };
  for (const inst of instances) {
    const gd = gameDirOf(inst.id);
    for (const f of await fsp.readdir(path.join(gd, 'logs')).catch(() => [] as string[])) {
      if (!/\.log\.gz$/i.test(f)) continue;
      const p = path.join(gd, 'logs', f);
      const st = await fsp.stat(p).catch(() => null);
      if (st?.isFile() && now - st.mtimeMs > LOG_DAYS * DAY) logs.targets.push({ path: p, size: st.size });
    }
    for (const f of await fsp.readdir(path.join(gd, 'crash-reports')).catch(() => [] as string[])) {
      const p = path.join(gd, 'crash-reports', f);
      const st = await fsp.stat(p).catch(() => null);
      if (st?.isFile() && /\.txt$/i.test(f) && now - st.mtimeMs > CRASH_DAYS * DAY) crashes.targets.push({ path: p, size: st.size });
    }
    for (const f of await fsp.readdir(gd).catch(() => [] as string[])) {
      if (!/^(hs_err_pid|replay_pid)\d+\.log$/i.test(f)) continue;
      const p = path.join(gd, f);
      const st = await fsp.stat(p).catch(() => null);
      if (st?.isFile() && now - st.mtimeMs > CRASH_DAYS * DAY) crashes.targets.push({ path: p, size: st.size });
    }
  }
  await walk(P.logs, (f, st) => {
    if (/\.(log|txt|gz)$/i.test(f) && now - st.mtimeMs > LOG_DAYS * DAY) logs.targets.push({ path: f, size: st.size });
  });
  if (logs.targets.length) logs.examples.push(tr("{0} fichier(s)", logs.targets.length));
  if (crashes.targets.length) crashes.examples.push(tr("{0} fichier(s)", crashes.targets.length));
  return { logs, crashes };
}

function busyReason(): string | undefined {
  if (runningIds().length) return tr("Un jeu est en cours d’exécution : fermez-le avant de nettoyer.");
  if (listTasks().some((t) => t.status === 'running')) return tr("Des téléchargements ou installations sont en cours : attendez qu’ils se terminent.");
  return undefined;
}

async function buildCategories(): Promise<Category[]> {
  const all = await localVersions();
  const { keep, instances } = await usedVersions(all);
  const [vl, ast, rt, ca, old] = await Promise.all([versionsAndLibraries(all, keep), assets(all, keep), runtimes(all, keep, instances), cache(), oldFiles(instances)]);
  return [vl, ast, rt, ca, old.logs, old.crashes];
}

export async function planCleanup(): Promise<CleanupPlan> {
  const cats = await buildCategories();
  return {
    blocked: busyReason(),
    categories: cats.map((c) => ({
      id: c.id,
      label: c.label,
      desc: c.desc,
      defaultOn: c.defaultOn,
      size: c.targets.reduce((a, t) => a + t.size, 0),
      count: c.targets.length,
      examples: c.examples.slice(0, 6),
      note: c.note,
    })),
  };
}

/** Supprime les dossiers devenus vides sous `root` (sans supprimer `root`). */
async function pruneEmpty(dir: string, root: string): Promise<boolean> {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => null);
  if (!entries) return false;
  let empty = true;
  for (const e of entries) {
    if (e.isDirectory() && (await pruneEmpty(path.join(dir, e.name), root))) continue;
    empty = false;
  }
  if (empty && dir !== root) {
    await fsp.rmdir(dir).catch(() => {});
    return true;
  }
  return false;
}

/** Recalcule le plan au moment de l'exécution (jamais de chemins venant de l'interface) puis supprime. */
export async function runCleanup(ids: CleanupCategoryId[]): Promise<CleanupResult> {
  const busy = busyReason();
  if (busy) throw new Error(busy);
  return runTask(tr("Nettoyage du disque"), { cancellable: false }, async (task) => {
    task.update({ detail: tr("Analyse…"), progress: -1 });
    const cats = (await buildCategories()).filter((c) => ids.includes(c.id));
    const targets = cats.flatMap((c) => c.targets);
    const roots = [P.root].map(norm);
    let freed = 0;
    let removed = 0;
    const errors: string[] = [];
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      // Garde-fou : uniquement à l'intérieur du dossier de données de Lithavo
      if (!roots.some((r) => norm(t.path).startsWith(r + '/'))) continue;
      try {
        await fsp.rm(t.path, { recursive: !!t.dir, force: true });
        freed += t.size;
        removed++;
      } catch (e) {
        if (errors.length < 5) errors.push(`${path.basename(t.path)} : ${(e as Error).message}`);
      }
      if (i % 50 === 0) task.update({ progress: i / targets.length, detail: tr("{0} élément(s) supprimé(s)", removed) });
    }
    if (ids.includes('versions')) await pruneEmpty(P.libraries, P.libraries);
    if (ids.includes('assets')) await pruneEmpty(path.join(P.assets, 'objects'), path.join(P.assets, 'objects'));
    resetStorageStats();
    return { freed, removed, errors };
  });
}
