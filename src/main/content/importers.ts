// Import d'instances depuis d'autres launchers installés sur ce PC :
// - launcher officiel (launcher_profiles.json, profils et dossiers de jeu personnalisés) ;
// - Prism Launcher, PolyMC et MultiMC (instance.cfg + mmc-pack.json) ;
// - application CurseForge (minecraftinstance.json).
// Les fichiers sont COPIÉS : les instances d'origine ne sont jamais modifiées.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ImportCandidate, ImportPart, ImportSourceInfo, Loader } from '../../shared/types';
import { createInstance, deleteInstance, gameDirOf, listInstances, updateInstance } from '../instances';
import { getManifest } from '../core/versions';
import { runTask } from '../tasks';
import { dirSize } from '../util';

import { tr } from '../i18n';
// ------------------------------------------------------------------ emplacements par défaut

export interface ImportRoots {
  official?: string[];
  prism?: string[];
  curseforge?: string[];
}

export function defaultRoots(): Required<ImportRoots> {
  // Tests de bout en bout : emplacements simulés
  if (process.env.LITHAVO_IMPORT_ROOTS) {
    const r = JSON.parse(process.env.LITHAVO_IMPORT_ROOTS) as ImportRoots;
    return { official: r.official || [], prism: r.prism || [], curseforge: r.curseforge || [] };
  }
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return {
    official: [path.join(appData, '.minecraft')],
    prism: [path.join(appData, 'PrismLauncher'), path.join(appData, 'PolyMC')],
    curseforge: [path.join(os.homedir(), 'curseforge', 'minecraft', 'Instances')],
  };
}

// ------------------------------------------------------------------ éléments copiables

const PARTS = (): { id: ImportPart; label: string; paths: string[]; defaultOn: boolean; modsOnly?: boolean }[] => [
  { id: 'mods', label: tr("Mods"), paths: ['mods'], defaultOn: true, modsOnly: true },
  { id: 'config', label: tr("Configuration des mods"), paths: ['config', 'defaultconfigs', 'kubejs'], defaultOn: true, modsOnly: true },
  { id: 'saves', label: tr("Mondes"), paths: ['saves'], defaultOn: true },
  { id: 'resourcepacks', label: tr("Packs de ressources"), paths: ['resourcepacks'], defaultOn: true },
  { id: 'shaderpacks', label: tr("Shaders"), paths: ['shaderpacks'], defaultOn: true },
  { id: 'options', label: tr("Options du jeu et touches"), paths: ['options.txt', 'optionsshaders.txt'], defaultOn: true },
  { id: 'servers', label: tr("Liste des serveurs"), paths: ['servers.dat'], defaultOn: true },
  { id: 'screenshots', label: tr("Captures d’écran"), paths: ['screenshots'], defaultOn: false },
];

const statSafe = (p: string) => fsp.stat(p).catch(() => null);

async function measureParts(gameDir: string, loader: Loader) {
  const out: ImportCandidate['parts'] = [];
  for (const part of PARTS()) {
    if (part.modsOnly && loader === 'vanilla' && part.id === 'mods') continue;
    let size = 0;
    let count = 0;
    let found = false;
    for (const rel of part.paths) {
      const p = path.join(gameDir, rel);
      const st = await statSafe(p);
      if (!st) continue;
      found = true;
      if (st.isDirectory()) {
        size += await dirSize(p);
        const entries = await fsp.readdir(p, { withFileTypes: true }).catch(() => []);
        if (part.id === 'saves') count += entries.filter((e) => e.isDirectory()).length;
        else if (part.id === 'mods') count += entries.filter((e) => e.isFile() && /\.jar(\.disabled)?$/i.test(e.name)).length;
        else if (part.id === 'resourcepacks' || part.id === 'shaderpacks' || part.id === 'screenshots') count += entries.length;
      } else size += st.size;
    }
    if (!found) continue;
    if ((part.id === 'saves' || part.id === 'mods' || part.id === 'resourcepacks' || part.id === 'shaderpacks' || part.id === 'screenshots') && count === 0) continue;
    out.push({ id: part.id, label: part.label, size, count: count || undefined, defaultOn: part.defaultOn && !(part.modsOnly && loader === 'vanilla') });
  }
  return out;
}

// ------------------------------------------------------------------ versions

const MC_RE = /^\d+\.\d+(\.\d+)?$|^\d{2}w\d{2}[a-z]$|^\d+\.\d+(\.\d+)?-(pre|rc)\d+$/;

/** Identifiant de version du launcher officiel → version du jeu et loader. */
export function parseVersionId(id: string, inheritsFrom?: string): { gameVersion?: string; loader: Loader; loaderVersion?: string; optifine?: boolean } {
  let m: RegExpExecArray | null;
  if ((m = /^fabric-loader-([^-]+)-(.+)$/.exec(id))) return { loader: 'fabric', loaderVersion: m[1], gameVersion: inheritsFrom || m[2] };
  if ((m = /^quilt-loader-([^-]+)-(.+)$/.exec(id))) return { loader: 'quilt', loaderVersion: m[1], gameVersion: inheritsFrom || m[2] };
  if ((m = /^neoforge-(.+)$/.exec(id))) return { loader: 'neoforge', loaderVersion: m[1], gameVersion: inheritsFrom || neoforgeMc(m[1]) };
  // 1.20.1-forge-47.3.0 · 1.12.2-forge1.12.2-14.23.5.2847 · 1.7.10-Forge10.13.4.1614-1.7.10
  if ((m = /^(\d+\.\d+(?:\.\d+)?)-forge-?(?:\1-)?(\d[\d.]*)(?:-\1)?$/i.exec(id))) return { loader: 'forge', loaderVersion: m[2], gameVersion: inheritsFrom || m[1] };
  if ((m = /^(\d+\.\d+(?:\.\d+)?)-OptiFine/i.exec(id))) return { loader: 'vanilla', gameVersion: inheritsFrom || m[1], optifine: true };
  if (MC_RE.test(id)) return { loader: 'vanilla', gameVersion: id };
  return { loader: 'vanilla', gameVersion: inheritsFrom };
}

/** NeoForge 21.1.77 → Minecraft 1.21.1 ; 20.4.x → 1.20.4 ; 21.0.x → 1.21. */
function neoforgeMc(v: string) {
  const [a, b] = v.split('.').map(Number);
  if (!a || Number.isNaN(b)) return undefined;
  if (a >= 26) return `${a}.${b}`;
  return b ? `1.${a}.${b}` : `1.${a}`;
}

// ------------------------------------------------------------------ launcher officiel

async function readJsonFile(p: string): Promise<any | null> {
  try {
    return JSON.parse((await fsp.readFile(p, 'utf8')).replace(/^﻿/, ''));
  } catch {
    return null;
  }
}

async function scanOfficial(root: string): Promise<ImportCandidate[]> {
  const out: ImportCandidate[] = [];
  const files = ['launcher_profiles.json', 'launcher_profiles_microsoft_store.json'];
  const seen = new Set<string>();
  let latest: { release: string; snapshot: string } | null = null;
  const all: { id: string; p: any }[] = [];
  for (const f of files) {
    const j = await readJsonFile(path.join(root, f));
    for (const [id, p] of Object.entries<any>(j?.profiles || {})) {
      const key = `${p.lastVersionId}|${p.gameDir || ''}|${p.name || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push({ id, p });
    }
  }
  // Nombre de profils partageant chaque dossier de jeu
  const share = new Map<string, number>();
  for (const { p } of all) {
    const gd = path.resolve(p.gameDir || root);
    share.set(gd.toLowerCase(), (share.get(gd.toLowerCase()) || 0) + 1);
  }
  for (const { id, p } of all) {
    const warnings: string[] = [];
    let vid: string = p.lastVersionId || '';
    if (p.type === 'latest-release' || p.type === 'latest-snapshot' || vid === 'latest-release' || vid === 'latest-snapshot') {
      latest ||= (await getManifest().catch(() => null))?.latest || null;
      const snap = p.type === 'latest-snapshot' || vid === 'latest-snapshot';
      vid = (snap ? latest?.snapshot : latest?.release) || '';
    }
    if (!vid) continue;
    const vjson = await readJsonFile(path.join(root, 'versions', vid, `${vid}.json`));
    const parsed = parseVersionId(vid, vjson?.inheritsFrom);
    if (!parsed.gameVersion) continue;
    if (parsed.optifine) warnings.push(tr("OptiFine n’est pas importé : utilisez Fabric avec les sélections « Performances » et « Shaders » de Lithavo."));
    const gameDir = path.resolve(p.gameDir || root);
    const shared = (share.get(gameDir.toLowerCase()) || 0) > 1;
    if (shared) warnings.push(tr("Ce dossier de jeu est partagé avec d’autres profils : ses mondes et options seront copiés dans chaque instance importée."));
    const name =
      p.name ||
      (p.type === 'latest-release' ? tr("Dernière version (launcher officiel)") : p.type === 'latest-snapshot' ? tr("Dernier snapshot (launcher officiel)") : tr("Minecraft {0}", parsed.gameVersion));
    const mem = /-Xmx(\d+)([gGmM])/.exec(p.javaArgs || '');
    out.push({
      key: `official:${root}:${id}`,
      source: 'official',
      sourceLabel: tr("Launcher officiel"),
      name,
      gameVersion: parsed.gameVersion,
      loader: parsed.loader,
      loaderVersion: parsed.loaderVersion,
      gameDir,
      shared,
      lastPlayed: Date.parse(p.lastUsed) || undefined,
      memoryMax: mem ? Number(mem[1]) * (/g/i.test(mem[2]) ? 1024 : 1) : undefined,
      parts: await measureParts(gameDir, parsed.loader),
      warnings,
    });
  }
  return out.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
}

// ------------------------------------------------------------------ Prism / PolyMC / MultiMC

function parseIni(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([^#;=[\]]+?)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    out[m[1]] = v;
  }
  return out;
}

const PRISM_LOADERS: Record<string, Loader> = {
  'net.fabricmc.fabric-loader': 'fabric',
  'org.quiltmc.quilt-loader': 'quilt',
  'net.minecraftforge': 'forge',
  'net.neoforged': 'neoforge',
};

/** Une instance au format MultiMC (dossier contenant instance.cfg). */
async function readMultiMcInstance(dir: string, label: string, source: ImportCandidate['source']): Promise<ImportCandidate | null> {
  const cfgText = await fsp.readFile(path.join(dir, 'instance.cfg'), 'utf8').catch(() => null);
  if (cfgText === null) return null;
  const cfg = parseIni(cfgText);
  const pack = await readJsonFile(path.join(dir, 'mmc-pack.json'));
  let gameVersion: string | undefined;
  let loader: Loader = 'vanilla';
  let loaderVersion: string | undefined;
  const warnings: string[] = [];
  for (const c of pack?.components || []) {
    if (c.uid === 'net.minecraft') gameVersion = c.version || c.cachedVersion;
    else if (PRISM_LOADERS[c.uid]) {
      loader = PRISM_LOADERS[c.uid];
      loaderVersion = c.version || c.cachedVersion;
    } else if (c.uid === 'com.mumfrey.liteloader') warnings.push(tr("LiteLoader n’est pas pris en charge par Lithavo : ses mods ne seront pas chargés."));
  }
  gameVersion ||= cfg.IntendedVersion;
  if (!gameVersion) return null;
  const gameDir = (await statSafe(path.join(dir, '.minecraft')))?.isDirectory() ? path.join(dir, '.minecraft') : path.join(dir, 'minecraft');
  const played = Number(cfg.totalTimePlayed);
  return {
    key: `${source}:${dir}`,
    source,
    sourceLabel: label,
    name: cfg.name || path.basename(dir),
    gameVersion,
    loader,
    loaderVersion,
    gameDir,
    shared: false,
    lastPlayed: Number(cfg.lastLaunchTime) || undefined,
    playTime: played > 0 ? Math.round(played) : undefined,
    memoryMax: cfg.OverrideMemory === 'true' && Number(cfg.MaxMemAlloc) ? Number(cfg.MaxMemAlloc) : undefined,
    parts: (await statSafe(gameDir)) ? await measureParts(gameDir, loader) : [],
    warnings,
  };
}

/** Dossier d'un launcher Prism/PolyMC/MultiMC (avec son .cfg) ou directement son dossier instances. */
async function scanMultiMcRoot(root: string): Promise<ImportCandidate[]> {
  let instancesDir = path.join(root, 'instances');
  let label = 'MultiMC';
  let source: ImportCandidate['source'] = 'multimc';
  for (const [cfgName, l, s] of [
    ['prismlauncher.cfg', 'Prism Launcher', 'prism'],
    ['polymc.cfg', 'PolyMC', 'prism'],
    ['multimc.cfg', 'MultiMC', 'multimc'],
  ] as const) {
    const t = await fsp.readFile(path.join(root, cfgName), 'utf8').catch(() => null);
    if (t === null) continue;
    label = l;
    source = s;
    const dirSetting = parseIni(t).InstanceDir;
    if (dirSetting) instancesDir = path.isAbsolute(dirSetting) ? dirSetting : path.join(root, dirSetting);
    break;
  }
  if (!(await statSafe(instancesDir))?.isDirectory()) instancesDir = root;
  const out: ImportCandidate[] = [];
  for (const e of await fsp.readdir(instancesDir, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === '_LAUNCHER_TEMP' || e.name === '_MMC_TEMP') continue;
    const c = await readMultiMcInstance(path.join(instancesDir, e.name), label, source);
    if (c) out.push(c);
  }
  return out;
}

// ------------------------------------------------------------------ CurseForge

const CF_TYPES: Record<number, Loader> = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' };

export function parseCurseForgeLoader(name: string | undefined, type?: number): { loader: Loader; loaderVersion?: string } {
  const n = name || '';
  let m: RegExpExecArray | null;
  if ((m = /^neoforge-(.+)$/i.exec(n))) return { loader: 'neoforge', loaderVersion: m[1] };
  if ((m = /^forge-(.+)$/i.exec(n))) return { loader: 'forge', loaderVersion: m[1] };
  if ((m = /^fabric-([^-]+)-/i.exec(n))) return { loader: 'fabric', loaderVersion: m[1] };
  if ((m = /^quilt-([^-]+)-/i.exec(n))) return { loader: 'quilt', loaderVersion: m[1] };
  return { loader: (type && CF_TYPES[type]) || 'vanilla' };
}

async function readCurseForgeInstance(dir: string): Promise<ImportCandidate | null> {
  const j = await readJsonFile(path.join(dir, 'minecraftinstance.json'));
  if (!j) return null;
  const gameVersion: string | undefined = j.gameVersion || j.baseModLoader?.minecraftVersion;
  if (!gameVersion) return null;
  const { loader, loaderVersion } = j.baseModLoader ? parseCurseForgeLoader(j.baseModLoader.name, j.baseModLoader.type) : { loader: 'vanilla' as Loader, loaderVersion: undefined };
  const warnings: string[] = [];
  if (j.installedModpack) warnings.push(tr("Modpack CurseForge : ses mises à jour ne seront pas suivies par Lithavo (le contenu actuel est copié tel quel)."));
  return {
    key: `curseforge:${dir}`,
    source: 'curseforge',
    sourceLabel: 'CurseForge',
    name: j.name || path.basename(dir),
    gameVersion,
    loader,
    loaderVersion,
    gameDir: dir,
    shared: false,
    lastPlayed: Date.parse(j.lastPlayed) || undefined,
    memoryMax: Number(j.allocatedMemory) > 0 ? Number(j.allocatedMemory) : undefined,
    parts: await measureParts(dir, loader),
    warnings,
  };
}

async function scanCurseForgeRoot(root: string): Promise<ImportCandidate[]> {
  const single = await readCurseForgeInstance(root);
  if (single) return [single];
  const out: ImportCandidate[] = [];
  for (const e of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory()) continue;
    const c = await readCurseForgeInstance(path.join(root, e.name));
    if (c) out.push(c);
  }
  return out;
}

// ------------------------------------------------------------------ détection

async function markImported(list: ImportCandidate[]) {
  const by = new Map<string, string>();
  for (const i of await listInstances()) if (i.importedFrom) by.set(i.importedFrom, i.name);
  for (const c of list) if (by.has(c.key)) c.alreadyImported = by.get(c.key);
  return list;
}

export async function detectSources(roots: ImportRoots = defaultRoots()): Promise<ImportSourceInfo[]> {
  const out: ImportSourceInfo[] = [];
  for (const r of roots.official || []) {
    if (!fs.existsSync(path.join(r, 'launcher_profiles.json')) && !fs.existsSync(path.join(r, 'launcher_profiles_microsoft_store.json'))) continue;
    out.push({ source: 'official', label: tr("Launcher officiel"), root: r, candidates: await markImported(await scanOfficial(r)) });
  }
  for (const r of roots.prism || []) {
    if (!(await statSafe(r))?.isDirectory()) continue;
    const c = await scanMultiMcRoot(r);
    out.push({ source: 'prism', label: c[0]?.sourceLabel || path.basename(r), root: r, candidates: await markImported(c) });
  }
  for (const r of roots.curseforge || []) {
    if (!(await statSafe(r))?.isDirectory()) continue;
    out.push({ source: 'curseforge', label: 'CurseForge', root: r, candidates: await markImported(await scanCurseForgeRoot(r)) });
  }
  return out;
}

/** Dossier choisi à la main : launcher MultiMC portable, dossier d'instances, instance seule, .minecraft… */
export async function scanFolder(dir: string): Promise<ImportSourceInfo | null> {
  if (!(await statSafe(dir))?.isDirectory()) throw new Error(tr("Dossier introuvable."));
  if (fs.existsSync(path.join(dir, 'launcher_profiles.json')) || fs.existsSync(path.join(dir, 'launcher_profiles_microsoft_store.json')))
    return { source: 'official', label: tr("Launcher officiel"), root: dir, candidates: await markImported(await scanOfficial(dir)) };
  if (fs.existsSync(path.join(dir, 'minecraftinstance.json')) || (await scanCurseForgeRoot(dir)).length) {
    return { source: 'curseforge', label: 'CurseForge', root: dir, candidates: await markImported(await scanCurseForgeRoot(dir)) };
  }
  if (fs.existsSync(path.join(dir, 'instance.cfg'))) {
    const c = await readMultiMcInstance(dir, 'MultiMC / Prism', 'multimc');
    return { source: 'multimc', label: tr("MultiMC / Prism"), root: dir, candidates: await markImported(c ? [c] : []) };
  }
  const c = await scanMultiMcRoot(dir);
  if (c.length) return { source: c[0].source, label: c[0].sourceLabel, root: dir, candidates: await markImported(c) };
  return null;
}

// ------------------------------------------------------------------ copie

async function listFiles(src: string, rel = ''): Promise<{ rel: string; size: number }[]> {
  const st = await statSafe(src);
  if (!st) return [];
  if (st.isFile()) return [{ rel, size: st.size }];
  const out: { rel: string; size: number }[] = [];
  for (const e of await fsp.readdir(src, { withFileTypes: true }).catch(() => [])) {
    if (e.isSymbolicLink()) continue;
    const r = rel ? path.join(rel, e.name) : e.name;
    if (e.isDirectory()) out.push(...(await listFiles(path.join(src, e.name), r)));
    else if (e.isFile()) out.push({ rel: r, size: (await statSafe(path.join(src, e.name)))?.size || 0 });
  }
  return out;
}

export interface ImportRequest {
  candidate: ImportCandidate;
  parts: ImportPart[];
  name?: string;
}

export async function runImport(reqs: ImportRequest[]) {
  if (!reqs.length) return { created: [] as { id: string; name: string }[], errors: [] as string[] };
  return runTask(reqs.length > 1 ? tr("Import de {0} instances", reqs.length) : tr("Import de {0}", reqs[0].name || reqs[0].candidate.name), { cancellable: true }, async (task) => {
    const created: { id: string; name: string }[] = [];
    const errors: string[] = [];
    // Inventaire de tous les fichiers à copier, pour une progression juste
    const plans: { req: ImportRequest; files: { from: string; to: string; size: number }[] }[] = [];
    let total = 0;
    for (const req of reqs) {
      const files: { from: string; to: string; size: number }[] = [];
      for (const part of PARTS().filter((p) => req.parts.includes(p.id))) {
        for (const rel of part.paths) {
          for (const f of await listFiles(path.join(req.candidate.gameDir, rel))) {
            const r = f.rel ? path.join(rel, f.rel) : rel;
            // Les verrous de session d'un monde ouvert ne sont pas utiles
            if (path.basename(r) === 'session.lock') continue;
            files.push({ from: path.join(req.candidate.gameDir, r), to: r, size: f.size });
            total += f.size;
          }
        }
      }
      plans.push({ req, files });
    }
    let done = 0;
    for (const { req, files } of plans) {
      task.check();
      const c = req.candidate;
      task.update({ detail: tr("Création de « {0} »", req.name || c.name) });
      const inst = await createInstance({ name: req.name || c.name, gameVersion: c.gameVersion, loader: c.loader, loaderVersion: c.loaderVersion, install: false });
      await updateInstance(inst.id, {
        importedFrom: c.key,
        playTime: c.playTime || 0,
        lastPlayed: c.lastPlayed,
        ...(c.memoryMax ? { memoryMax: c.memoryMax } : {}),
      });
      const gd = gameDirOf(inst.id);
      let failed = 0;
      try {
        for (const f of files) {
          task.check();
          const to = path.join(gd, f.to);
          try {
            await fsp.mkdir(path.dirname(to), { recursive: true });
            await fsp.copyFile(f.from, to);
          } catch {
            failed++;
          }
          done += f.size;
          task.update({ progress: total ? done / total : 1, detail: `${inst.name} · ${f.to}` });
        }
      } catch (e) {
        // Annulé : l'instance incomplète est retirée (les fichiers d'origine ne sont pas touchés)
        await deleteInstance(inst.id).catch(() => {});
        throw e;
      }
      if (failed) errors.push(tr("{0} : {1} fichier(s) non copié(s) (fichier ouvert par un autre programme ?)", inst.name, failed));
      created.push({ id: inst.id, name: inst.name });
    }
    return { created, errors };
  });
}
