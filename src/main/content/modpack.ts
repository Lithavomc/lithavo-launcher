// Modpacks : import/export Modrinth (.mrpack), import CurseForge (.zip), sauvegardes Lithavo (.zip),
// et mise à jour non destructive des modpacks Modrinth.
import fsp from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { InstanceView, Loader, ModpackLink } from '../../shared/types';
import { runTask, type Task } from '../tasks';
import { downloadAll, type DlItem } from '../core/downloader';
import { P, ensureDir, exists, readJson, safeJoin, sha1File, writeJson, formatBytes } from '../util';
import { createInstance, gameDirOf, getConfig, getInstance, installInstance, instanceDir, loadInstances, updateInstance, writeInstanceIcon } from '../instances';
import { bus } from '../util';
import { request } from '../net';
import { isRunning } from '../core/game';
import * as modrinth from './modrinth';
import * as curseforge from './curseforge';
import { withZip } from './zipread';
import { autoBackupWorlds } from './autobackup';

import { tr } from '../i18n';
import { LEGACY_BACKUP_ENTRY } from '../legacy';
interface MrIndex {
  formatVersion: number;
  game: string;
  versionId: string;
  name: string;
  summary?: string;
  files: { path: string; hashes: { sha1: string; sha512?: string }; env?: { client?: string; server?: string }; downloads: string[]; fileSize?: number }[];
  dependencies: Record<string, string>;
}

function loaderFromDeps(deps: Record<string, string>): { loader: Loader; loaderVersion?: string } {
  if (deps['fabric-loader']) return { loader: 'fabric', loaderVersion: deps['fabric-loader'] };
  if (deps['quilt-loader']) return { loader: 'quilt', loaderVersion: deps['quilt-loader'] };
  if (deps.neoforge) return { loader: 'neoforge', loaderVersion: deps.neoforge };
  if (deps.forge) {
    const v = deps.forge;
    return { loader: 'forge', loaderVersion: v.includes('-') ? v : `${deps.minecraft}-${v}` };
  }
  return { loader: 'vanilla' };
}

function progress(task: Task, label: string) {
  return (p: { done: number; total: number; bytes: number; totalBytes: number; speed: number }) =>
    task.update({
      progress: p.totalBytes ? p.bytes / p.totalBytes : p.total ? p.done / p.total : -1,
      speed: p.speed,
      detail: tr("{0} — {1}/{2} fichiers · {3}", label, p.done, p.total, formatBytes(p.bytes)),
    });
}

/** Extrait un dossier d'overrides de l'archive dans le dossier de jeu. Renvoie les fichiers écrits. */
async function extractOverrides(zip: AdmZip, prefix: string, gameDir: string, skip?: (rel: string) => Promise<boolean>): Promise<string[]> {
  const written: string[] = [];
  for (const e of zip.getEntries()) {
    if (e.isDirectory || !e.entryName.startsWith(`${prefix}/`)) continue;
    const rel = e.entryName.slice(prefix.length + 1);
    if (!rel) continue;
    const target = safeJoin(gameDir, rel);
    if (skip && (await skip(rel))) continue;
    await ensureDir(path.dirname(target));
    await fsp.writeFile(target, e.getData());
    written.push(rel);
  }
  return written;
}

async function downloadIcon(id: string, url?: string) {
  if (!url) return;
  try {
    const res = await request(url, { retries: 1 });
    if (res.ok) await writeInstanceIcon(id, Buffer.from(await res.arrayBuffer()));
  } catch {
    /* icône facultative */
  }
}

function packFileItems(index: MrIndex, gameDir: string): { items: DlItem[]; record: Record<string, string> } {
  const items: DlItem[] = [];
  const record: Record<string, string> = {};
  for (const f of index.files) {
    if (f.env?.client === 'unsupported') continue;
    const target = safeJoin(gameDir, f.path);
    const [url, ...fallback] = f.downloads;
    if (!url) continue;
    items.push({ url, fallback, path: target, sha1: f.hashes.sha1, size: f.fileSize });
    record[f.path.replace(/\\/g, '/')] = f.hashes.sha1;
  }
  return { items, record };
}

export async function installMrpack(file: string, link?: ModpackLink, nameOverride?: string): Promise<InstanceView> {
  const zip = new AdmZip(file);
  const entry = zip.getEntry('modrinth.index.json');
  if (!entry) throw new Error(tr("Fichier .mrpack invalide (modrinth.index.json absent)."));
  const index: MrIndex = JSON.parse(zip.readAsText(entry));
  const mc = index.dependencies.minecraft;
  if (!mc) throw new Error(tr("Version de Minecraft absente du modpack."));
  const { loader, loaderVersion } = loaderFromDeps(index.dependencies);
  const inst = await createInstance({
    name: nameOverride || index.name,
    gameVersion: mc,
    loader,
    loaderVersion,
    install: false,
    modpack: { source: link?.source || 'file', ...link, name: link?.name || index.name, versionNumber: link?.versionNumber || index.versionId },
  });
  try {
    await runTask(tr("Installation du modpack {0}", index.name), { instanceId: inst.id }, async (task) => {
      const gameDir = gameDirOf(inst.id);
      const { items, record } = packFileItems(index, gameDir);
      await downloadAll(items, { signal: task.signal, onProgress: progress(task, tr("Mods du modpack")) });
      task.update({ detail: tr("Extraction des fichiers de configuration"), progress: -1 });
      const written = [...(await extractOverrides(zip, 'overrides', gameDir)), ...(await extractOverrides(zip, 'client-overrides', gameDir))];
      for (const rel of written) record[rel] = await sha1File(path.join(gameDir, rel));
      await updateInstance(inst.id, { modpack: { ...getConfig(inst.id).modpack!, files: record } });
      if (link?.iconUrl) await downloadIcon(inst.id, link.iconUrl);
    });
  } catch (e) {
    bus.emit('toast', { type: 'error', title: tr("Modpack incomplet"), message: tr("L'instance « {0} » a été créée mais l'installation a échoué. Utilisez « Réparer » ou supprimez-la.", inst.name) });
    throw e;
  }
  installInstance(inst.id).catch(() => {});
  return getInstance(inst.id);
}

async function fetchMrpackVersion(projectId: string, versionId?: string) {
  const project = await modrinth.getProject(projectId);
  const version = versionId ? await modrinth.getVersion(versionId) : modrinth.pickBest(await modrinth.getVersions(projectId));
  if (!version) throw new Error(tr("Aucune version disponible pour ce modpack."));
  const f = version.files.find((x) => x.primary && x.fileName.endsWith('.mrpack')) || version.files.find((x) => x.fileName.endsWith('.mrpack'));
  if (!f?.url) throw new Error(tr("Cette version ne contient pas de fichier .mrpack."));
  const local = path.join(P.cache, 'modpacks', f.fileName);
  await downloadAll([{ url: f.url, path: local, sha1: f.sha1, size: f.size }]);
  return { project, version, local };
}

export async function installModrinthPack(projectId: string, versionId?: string, nameOverride?: string): Promise<InstanceView> {
  const { project, version, local } = await runTask(tr("Téléchargement du modpack"), {}, async () => fetchMrpackVersion(projectId, versionId));
  return installMrpack(
    local,
    {
      source: 'modrinth',
      projectId: project.id,
      versionId: version.id,
      name: project.title,
      versionNumber: version.versionNumber,
      iconUrl: project.iconUrl,
    },
    nameOverride,
  );
}

/**
 * Mise à jour d'un modpack Modrinth : les fichiers du pack non modifiés sont remplacés,
 * les fichiers modifiés et les ajouts personnels de l'utilisateur sont conservés.
 */
export async function updateModpack(instanceId: string, versionId?: string) {
  const cfg = getConfig(instanceId);
  const link = cfg.modpack;
  if (!link?.projectId || link.source !== 'modrinth') throw new Error(tr("Cette instance n'est pas liée à un modpack Modrinth."));
  const { version, local } = await runTask(tr("Téléchargement de la mise à jour"), { instanceId }, async () => fetchMrpackVersion(link.projectId!, versionId));
  if (version.id === link.versionId) return { kept: [], updated: 0 };
  if (isRunning(instanceId)) throw new Error(tr("Fermez le jeu avant de mettre à jour le modpack."));
  // Sauvegarde des mondes avant de toucher aux mods (réglage « Sauvegardes automatiques »)
  await autoBackupWorlds(instanceId, 'before-update');
  const zip = new AdmZip(local);
  const index: MrIndex = JSON.parse(zip.readAsText(zip.getEntry('modrinth.index.json')!));
  const gameDir = gameDirOf(instanceId);
  const kept: string[] = [];
  await runTask(tr("Mise à jour de {0} vers {1}", cfg.name, version.versionNumber), { instanceId }, async (task) => {
    const old = link.files || {};
    const { items, record } = packFileItems(index, gameDir);
    const newPaths = new Set(Object.keys(record));
    // 1) retirer les anciens fichiers du pack non modifiés par l'utilisateur
    for (const [rel, sha] of Object.entries(old)) {
      const full = safeJoin(gameDir, rel);
      if (newPaths.has(rel) && record[rel] === sha) continue;
      if (!(await exists(full))) {
        // désactivé par l'utilisateur ?
        if (await exists(`${full}.disabled`)) kept.push(rel);
        continue;
      }
      if ((await sha1File(full)) === sha) await fsp.rm(full, { force: true });
      else kept.push(rel);
    }
    // 2) télécharger les nouveaux fichiers (sauf ceux désactivés par l'utilisateur)
    const toDownload: DlItem[] = [];
    for (const it of items) if (!(await exists(`${it.path}.disabled`))) toDownload.push(it);
    await downloadAll(toDownload, { signal: task.signal, onProgress: progress(task, tr("Nouveaux fichiers")) });
    // 3) overrides : on n'écrase pas un fichier de configuration modifié par l'utilisateur
    const skip = async (rel: string) => {
      const full = safeJoin(gameDir, rel);
      if (!(await exists(full))) return false;
      const prev = old[rel];
      if (prev && (await sha1File(full)) === prev) return false;
      if (!prev) return false;
      kept.push(rel);
      return true;
    };
    const written = [...(await extractOverrides(zip, 'overrides', gameDir, skip)), ...(await extractOverrides(zip, 'client-overrides', gameDir, skip))];
    for (const rel of written) record[rel] = await sha1File(path.join(gameDir, rel));
    const { loader, loaderVersion } = loaderFromDeps(index.dependencies);
    await updateInstance(instanceId, {
      gameVersion: index.dependencies.minecraft,
      loader,
      loaderVersion,
      modpack: { ...link, versionId: version.id, versionNumber: version.versionNumber, files: record },
    });
  });
  installInstance(instanceId).catch(() => {});
  return { kept: [...new Set(kept)], updated: index.files.length };
}

// ------------------------------------------------------------ CurseForge

async function installCurseForgeZip(file: string): Promise<InstanceView> {
  if (!curseforge.hasKey()) throw new Error(tr("L'import de modpacks CurseForge nécessite une clé API CurseForge (Paramètres › Comptes & services)."));
  const zip = new AdmZip(file);
  const manifest = JSON.parse(zip.readAsText(zip.getEntry('manifest.json')!));
  const mc = manifest.minecraft?.version;
  const primary = (manifest.minecraft?.modLoaders || []).find((l: any) => l.primary) || manifest.minecraft?.modLoaders?.[0];
  let loader: Loader = 'vanilla';
  let loaderVersion: string | undefined;
  if (primary?.id) {
    const [kind, ...rest] = String(primary.id).split('-');
    const v = rest.join('-');
    if (kind === 'forge') {
      loader = 'forge';
      loaderVersion = `${mc}-${v}`;
    } else if (kind === 'neoforge') {
      loader = 'neoforge';
      loaderVersion = mc === '1.20.1' ? `1.20.1-${v}` : v;
    } else if (kind === 'fabric') {
      loader = 'fabric';
      loaderVersion = v;
    } else if (kind === 'quilt') {
      loader = 'quilt';
      loaderVersion = v;
    }
  }
  const inst = await createInstance({
    name: manifest.name || tr("Modpack CurseForge"),
    gameVersion: mc,
    loader,
    loaderVersion,
    install: false,
    modpack: { source: 'curseforge', name: manifest.name, versionNumber: manifest.version },
  });
  const manual: { title: string; url: string }[] = [];
  await runTask(tr("Installation du modpack {0}", manifest.name), { instanceId: inst.id }, async (task) => {
    const gameDir = gameDirOf(inst.id);
    const fileIds = (manifest.files || []).map((f: any) => Number(f.fileID));
    task.update({ detail: tr("Résolution des fichiers CurseForge") });
    const files = await curseforge.getFilesByIds(fileIds);
    const mods = await curseforge.getModsByIds([...new Set(files.map((f: any) => Number(f.modId)))] as number[]);
    const classOf = new Map(mods.map((m: any) => [m.id, m.classId]));
    const items: DlItem[] = [];
    for (const f of files) {
      const dir = classOf.get(f.modId) === 12 ? 'resourcepacks' : classOf.get(f.modId) === 6552 ? 'shaderpacks' : 'mods';
      const url = curseforge.fileDownloadUrl(f);
      if (!url) {
        const m = mods.find((x: any) => x.id === f.modId);
        manual.push({ title: m?.name || f.fileName, url: `${m?.links?.websiteUrl || 'https://www.curseforge.com'}/files/${f.id}` });
        continue;
      }
      const sha1 = (f.hashes || []).find((h: any) => h.algo === 1)?.value;
      items.push({ url, path: safeJoin(gameDir, `${dir}/${f.fileName}`), sha1, size: f.fileLength });
    }
    await downloadAll(items, { signal: task.signal, onProgress: progress(task, tr("Mods du modpack")) });
    await extractOverrides(zip, manifest.overrides || 'overrides', gameDir);
  });
  if (manual.length) {
    bus.emit('toast', {
      type: 'warning',
      title: tr("{0} fichier(s) à télécharger manuellement", manual.length),
      message: tr("Leurs auteurs interdisent le téléchargement par des launchers tiers. Placez-les dans le dossier mods : {0}", manual.map((m) => m.title).join(', ')),
    });
  }
  installInstance(inst.id).catch(() => {});
  return getInstance(inst.id);
}

// ------------------------------------------------------------ import générique

export async function importArchive(file: string): Promise<InstanceView> {
  const kind = await withZip(file, async (z) => {
    if (z.has('modrinth.index.json')) return 'mrpack';
    if (z.has('lithavo-instance.json') || z.has(LEGACY_BACKUP_ENTRY)) return 'lithavo';
    if (z.has('manifest.json')) return 'curseforge';
    return null;
  });
  if (kind === 'mrpack') return installMrpack(file);
  if (kind === 'curseforge') return installCurseForgeZip(file);
  if (kind === 'lithavo') return importLithavoBackup(file);
  throw new Error(tr("Format non reconnu : utilisez un .mrpack (Modrinth), un modpack CurseForge (.zip) ou une exportation Lithavo."));
}

async function importLithavoBackup(file: string): Promise<InstanceView> {
  const zip = new AdmZip(file);
  // Les exportations faites sous l'ancien nom du launcher restent importables.
  const entry = zip.getEntry('lithavo-instance.json') ? 'lithavo-instance.json' : LEGACY_BACKUP_ENTRY;
  const legacyPrefix = LEGACY_BACKUP_ENTRY.replace('instance.json', '');
  const cfg = JSON.parse(zip.readAsText(zip.getEntry(entry)!));
  const inst = await createInstance({ name: cfg.name, gameVersion: cfg.gameVersion, loader: cfg.loader, loaderVersion: cfg.loaderVersion, install: false, modpack: cfg.modpack });
  await runTask(tr("Import de {0}", cfg.name), { instanceId: inst.id }, async () => {
    const dir = instanceDir(inst.id);
    for (const e of zip.getEntries()) {
      if (e.isDirectory || e.entryName === entry) continue;
      // fichiers internes de l'ancien nom (ex. notes, profils) : repris sous le nouveau nom
      const name = e.entryName.replace(/^\./, '').startsWith(legacyPrefix) ? e.entryName.replace(legacyPrefix, 'lithavo-') : e.entryName;
      const target = safeJoin(dir, name);
      await ensureDir(path.dirname(target));
      await fsp.writeFile(target, e.getData());
    }
  });
  const keep: any = { ...cfg };
  for (const k of ['id', 'created', 'playTime', 'launchCount', 'lastPlayed', 'installed', 'versionId']) delete keep[k];
  const legacyOverlay = `${legacyPrefix.slice(0, -1)}Overlay`;
  if (legacyOverlay in keep) {
    keep.lithavoOverlay ??= keep[legacyOverlay];
    delete keep[legacyOverlay];
  }
  await updateInstance(inst.id, { ...keep, icon: (await exists(path.join(instanceDir(inst.id), 'icon.png'))) ? 'file' : cfg.icon });
  await loadInstances();
  installInstance(inst.id).catch(() => {});
  return getInstance(inst.id);
}

// ------------------------------------------------------------ export

export interface ExportOptions {
  format: 'mrpack' | 'zip';
  target: string;
  includes: string[];
  versionNumber?: string;
  summary?: string;
}

async function walk(dir: string, base: string, out: string[]) {
  let entries: import('node:fs').Dirent[] = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, base, out);
    else if (e.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
}

/** Liste des éléments de premier niveau du dossier de jeu (pour choisir quoi exporter). */
export async function exportableEntries(id: string) {
  const gd = gameDirOf(id);
  const entries = await fsp.readdir(gd, { withFileTypes: true }).catch(() => []);
  const skip = new Set(['logs', 'crash-reports', '.fabric', '.mixin.out', 'natives', 'quickPlay', 'debug', 'downloads', '.cache']);
  return entries
    .filter((e) => !skip.has(e.name) && !e.name.endsWith('.log'))
    .map((e) => ({ name: e.name, dir: e.isDirectory(), default: ['mods', 'config', 'resourcepacks', 'shaderpacks', 'options.txt', 'kubejs', 'defaultconfigs'].includes(e.name) }));
}

export async function exportInstance(id: string, opts: ExportOptions) {
  const cfg = getConfig(id);
  const gd = gameDirOf(id);
  return runTask(tr("Exportation de {0}", cfg.name), { instanceId: id }, async (task) => {
    const files: string[] = [];
    for (const inc of opts.includes) {
      const full = safeJoin(gd, inc);
      const st = await fsp.stat(full).catch(() => null);
      if (!st) continue;
      if (st.isDirectory()) await walk(full, gd, files);
      else files.push(inc);
    }
    const zip = new AdmZip();
    if (opts.format === 'zip') {
      zip.addFile('lithavo-instance.json', Buffer.from(JSON.stringify(cfg, null, 2)));
      if (await exists(path.join(instanceDir(id), 'icon.png'))) zip.addLocalFile(path.join(instanceDir(id), 'icon.png'));
      let n = 0;
      for (const rel of files) {
        if (n++ % 50 === 0) task.update({ progress: n / files.length, detail: rel });
        zip.addLocalFile(path.join(gd, rel), path.posix.dirname(`.minecraft/${rel}`), path.posix.basename(rel));
      }
    } else {
      // .mrpack : les fichiers connus de Modrinth sont référencés, le reste va dans overrides/
      task.update({ detail: tr("Identification des fichiers sur Modrinth") });
      const candidates = files.filter((f) => /^(mods|resourcepacks|shaderpacks)\/[^/]+\.(jar|zip)$/i.test(f));
      const hashes = new Map<string, string>();
      for (const f of candidates) hashes.set(f, await sha1File(path.join(gd, f)));
      const known = await modrinth.versionsFromHashes([...hashes.values()]).catch(() => ({}) as Record<string, any>);
      const indexFiles: MrIndex['files'] = [];
      let n = 0;
      for (const rel of files) {
        if (n++ % 50 === 0) task.update({ progress: n / files.length, detail: rel });
        const sha = hashes.get(rel);
        const v = sha ? known[sha] : undefined;
        const vf = v?.files?.find((x: any) => x.hashes?.sha1 === sha);
        if (vf) {
          indexFiles.push({
            path: rel,
            hashes: { sha1: sha!, sha512: vf.hashes.sha512 },
            env: { client: 'required', server: 'required' },
            downloads: [vf.url],
            fileSize: vf.size,
          });
        } else {
          zip.addLocalFile(path.join(gd, rel), path.posix.dirname(`overrides/${rel}`), path.posix.basename(rel));
        }
      }
      const deps: Record<string, string> = { minecraft: cfg.gameVersion };
      if (cfg.loader === 'fabric') deps['fabric-loader'] = cfg.loaderVersion!;
      if (cfg.loader === 'quilt') deps['quilt-loader'] = cfg.loaderVersion!;
      if (cfg.loader === 'forge') deps.forge = cfg.loaderVersion!.replace(`${cfg.gameVersion}-`, '');
      if (cfg.loader === 'neoforge') deps.neoforge = cfg.loaderVersion!;
      const index: MrIndex = {
        formatVersion: 1,
        game: 'minecraft',
        versionId: opts.versionNumber || '1.0.0',
        name: cfg.name,
        summary: opts.summary,
        files: indexFiles,
        dependencies: deps,
      };
      zip.addFile('modrinth.index.json', Buffer.from(JSON.stringify(index, null, 2)));
    }
    task.update({ detail: tr("Écriture de l'archive"), progress: -1 });
    await ensureDir(path.dirname(opts.target));
    await zip.writeZipPromise(opts.target);
    return opts.target;
  });
}

export async function readMrpackInfo(file: string) {
  return withZip(file, async (z) => {
    const t = await z.readText('modrinth.index.json');
    return t ? (JSON.parse(t) as MrIndex) : null;
  });
}

export { readJson, writeJson };
