// Installation de contenu (mods, packs de ressources, shaders) dans une instance,
// avec vérification de compatibilité et résolution des dépendances obligatoires.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ContentKind, ProjectVersion, SearchParams } from '../../shared/types';
import { runTask, type Task } from '../tasks';
import { downloadAll } from '../core/downloader';
import { getConfig } from '../instances';
import { exists, formatBytes } from '../util';
import * as modrinth from './modrinth';
import * as curseforge from './curseforge';
import { contentDir, listContent } from './local';

import { tr } from '../i18n';
export function kindFor(type: SearchParams['type']): ContentKind {
  return type === 'resourcepack' ? 'resourcepacks' : type === 'shader' ? 'shaderpacks' : 'mods';
}

export interface InstallRequest {
  instanceId: string;
  source: 'modrinth' | 'curseforge';
  projectId: string;
  versionId?: string;
  type: SearchParams['type'];
  title?: string;
}

export interface InstallResult {
  installed: string[];
  skipped: string[];
  manual: { title: string; url: string }[];
}

async function downloadVersionFile(task: Task, v: ProjectVersion, dir: string) {
  const f = v.files.find((x) => x.primary) || v.files[0];
  if (!f) throw new Error(tr("Aucun fichier dans la version {0}", v.versionNumber));
  if (!f.url) return null;
  const target = path.join(dir, path.basename(f.fileName));
  await downloadAll([{ url: f.url, path: target, sha1: f.sha1, size: f.size }], {
    signal: task.signal,
    onProgress: (p) => p.totalBytes && task.update({ progress: p.bytes / p.totalBytes, speed: p.speed, detail: `${f.fileName} · ${formatBytes(p.bytes)}` }),
  });
  return f.fileName;
}

/** Supprime les autres fichiers du même projet (remplacement de version). */
async function removeOtherVersions(instanceId: string, kind: ContentKind, projectId: string, keep: string) {
  const items = await listContent(instanceId, kind, false);
  for (const it of items) {
    if (it.project?.id === projectId && it.fileName.replace(/\.disabled$/, '') !== keep) {
      await fsp.rm(it.file, { force: true });
    }
  }
}

export async function installContent(req: InstallRequest): Promise<InstallResult> {
  const cfg = getConfig(req.instanceId);
  const kind = kindFor(req.type);
  const dir = contentDir(req.instanceId, kind);
  await fsp.mkdir(dir, { recursive: true });
  const result: InstallResult = { installed: [], skipped: [], manual: [] };

  return runTask(tr("Installation de {0} dans {1}", req.title || 'contenu', cfg.name), { instanceId: req.instanceId }, async (task) => {
    const existing = await listContent(req.instanceId, kind);
    const installedProjects = new Set(existing.map((e) => e.project?.id).filter(Boolean) as string[]);
    const loaders = modrinth.compatibleLoaders(cfg.loader, req.type, cfg.gameVersion);
    if (req.type === 'mod' && cfg.loader === 'vanilla') {
      throw new Error(tr("Les mods nécessitent un loader (Fabric, Forge, NeoForge ou Quilt). Changez le loader de l'instance dans ses paramètres."));
    }

    if (req.source === 'modrinth') {
      const visited = new Set<string>();
      const installOne = async (projectId: string, versionId: string | undefined, depth: number) => {
        if (visited.has(projectId)) return;
        visited.add(projectId);
        let v: ProjectVersion | undefined;
        if (versionId) v = await modrinth.getVersion(versionId);
        else {
          const list = await modrinth.getVersions(projectId, { loaders: req.type === 'mod' ? loaders : undefined, gameVersions: [cfg.gameVersion] });
          v = modrinth.pickBest(list);
        }
        if (!v) {
          if (depth === 0) throw new Error(tr("Aucune version compatible avec Minecraft {0}{1}.", cfg.gameVersion, cfg.loader !== 'vanilla' ? ` (${cfg.loader})` : ''));
          result.skipped.push(projectId);
          return;
        }
        if (depth === 0 && req.type === 'mod' && v.loaders.length && !v.loaders.some((l) => loaders.includes(l))) {
          throw new Error(tr("Cette version est prévue pour {0}, pas pour {1}.", v.loaders.join(', '), cfg.loader));
        }
        if (depth > 0 && installedProjects.has(projectId)) {
          result.skipped.push(projectId);
          return;
        }
        task.update({ detail: `${v.name || v.versionNumber}` });
        const fileName = await downloadVersionFile(task, v, dir);
        if (fileName) {
          result.installed.push(fileName);
          await removeOtherVersions(req.instanceId, kind, projectId, fileName);
          installedProjects.add(projectId);
        }
        // Dépendances obligatoires
        for (const d of v.dependencies.filter((d) => d.type === 'required')) {
          let depProject = d.projectId;
          if (!depProject && d.versionId) depProject = (await modrinth.getVersion(d.versionId)).projectId;
          if (depProject) await installOne(depProject, d.versionId, depth + 1);
        }
      };
      await installOne(req.projectId, req.versionId, 0);
    } else {
      const visited = new Set<string>();
      const installOne = async (modId: string, fileId: string | undefined, depth: number) => {
        if (visited.has(modId)) return;
        visited.add(modId);
        let v: ProjectVersion | undefined;
        const files = await curseforge.getFiles(modId, { gameVersion: cfg.gameVersion, loader: req.type === 'mod' ? cfg.loader : undefined });
        v = fileId ? files.find((f) => f.id === fileId) : modrinth.pickBest(files);
        if (!v) {
          if (depth === 0) throw new Error(tr("Aucun fichier compatible avec Minecraft {0}.", cfg.gameVersion));
          return;
        }
        const f = v.files[0];
        if (!f.url) {
          const mod = (await curseforge.getModsByIds([Number(modId)]))[0];
          result.manual.push({ title: mod?.name || f.fileName, url: `${mod?.links?.websiteUrl || 'https://www.curseforge.com'}/files/${v.id}` });
          return;
        }
        if (await exists(path.join(dir, f.fileName))) {
          result.skipped.push(f.fileName);
        } else {
          await downloadVersionFile(task, v, dir);
          result.installed.push(f.fileName);
        }
        for (const d of v.dependencies.filter((d) => d.type === 'required')) if (d.projectId) await installOne(d.projectId, undefined, depth + 1);
      };
      await installOne(req.projectId, req.versionId, 0);
    }
    return result;
  });
}

/** Met à jour les fichiers indiqués vers la dernière version compatible (Modrinth). */
export async function updateContent(instanceId: string, kind: ContentKind, updates: { fileName: string; versionId: string }[]) {
  const cfg = getConfig(instanceId);
  return runTask(tr("Mise à jour de {0} élément(s) — {1}", updates.length, cfg.name), { instanceId }, async (task) => {
    const dir = contentDir(instanceId, kind);
    let n = 0;
    for (const u of updates) {
      task.update({ progress: n / updates.length, detail: u.fileName });
      const v = await modrinth.getVersion(u.versionId);
      const f = v.files.find((x) => x.primary) || v.files[0];
      const wasDisabled = u.fileName.endsWith('.disabled');
      const target = path.join(dir, f.fileName + (wasDisabled ? '.disabled' : ''));
      await downloadAll([{ url: f.url!, path: target, sha1: f.sha1, size: f.size }], { signal: task.signal });
      if (path.join(dir, u.fileName) !== target) await fsp.rm(path.join(dir, u.fileName), { force: true });
      n++;
    }
    return n;
  });
}
