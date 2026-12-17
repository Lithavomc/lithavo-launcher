// Partage d'une instance par un code court.
//
// Le serveur ne garde qu'une liste : version de Minecraft, loader, noms de fichiers et empreintes SHA-1 (30 jours). À la
// réception, le launcher retrouve lui-même chaque fichier sur Modrinth par son empreinte : un code ne peut donc faire
// télécharger que des fichiers publiés sur Modrinth, jamais une adresse choisie par celui qui l'a créé. Les réglages
// des mods, les mondes et les fichiers absents de Modrinth ne voyagent pas (pour cela : « Exporter »).
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { InstanceView, Loader, ShareCode, ShareInfo } from '../../shared/types';
import { createInstance, gameDirOf, getConfig, getInstance, installInstance, updateInstance } from '../instances';
import { downloadAll, type DlItem } from '../core/downloader';
import { publicCall, socialCall } from '../friends';
import { runTask } from '../tasks';
import { bus, exists, formatBytes, safeJoin, sha1File } from '../util';
import { installModrinthPack } from './modpack';
import * as modrinth from './modrinth';

import { tr } from '../i18n';

const DIRS = ['mods', 'resourcepacks', 'shaderpacks'] as const;
const PATH = /^(mods|resourcepacks|shaderpacks)\/[^/\\\x00-\x1f:*?"<>|]{1,180}\.(?:jar|zip)$/i; // eslint-disable-line no-control-regex
const LOADERS: Loader[] = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];

type Entry = [path: string, sha1: string];
interface Recipe {
  game: string;
  loader: Loader;
  loaderVersion: string;
  files: Entry[];
  pack?: { project: string; version: string };
}

/** Fichiers actifs de l'instance (mods désactivés exclus) et leur empreinte. */
async function scan(id: string): Promise<Entry[]> {
  const gd = gameDirOf(id);
  const out: Entry[] = [];
  for (const dir of DIRS) {
    for (const e of await fsp.readdir(path.join(gd, dir), { withFileTypes: true }).catch(() => [])) {
      const rel = `${dir}/${e.name}`;
      if (e.isFile() && PATH.test(rel)) out.push([rel, await sha1File(path.join(gd, rel))]);
    }
  }
  return out;
}

/** Fichiers publiés sur Modrinth, par empreinte. */
async function resolve(files: Entry[]): Promise<Map<string, { url: string; size?: number }>> {
  const found = new Map<string, { url: string; size?: number }>();
  const hashes = [...new Set(files.map((f) => f[1]))];
  for (let i = 0; i < hashes.length; i += 300) {
    const known = await modrinth.versionsFromHashes(hashes.slice(i, i + 300));
    for (const [sha, v] of Object.entries(known)) {
      const f = (v as any)?.files?.find((x: any) => x.hashes?.sha1 === sha);
      if (typeof f?.url === 'string' && /^https:\/\/cdn\.modrinth\.com\//.test(f.url)) found.set(sha, { url: f.url, size: f.size });
    }
  }
  return found;
}

const name = (rel: string) => rel.slice(rel.indexOf('/') + 1);
const count = (files: Entry[], dir: string) => files.filter((f) => f[0].startsWith(`${dir}/`)).length;

async function describe(title: string, r: Recipe): Promise<ShareInfo> {
  const known = await resolve(r.files);
  // les fichiers apportés par le modpack lui-même (dossier overrides) ne manqueront pas : vérifié après l'installation
  const pack = r.pack && (await modrinth.getProject(r.pack.project).then((p) => p.title, () => undefined));
  return {
    title,
    gameVersion: r.game,
    loader: r.loader,
    loaderVersion: r.loaderVersion || undefined,
    mods: count(r.files, 'mods'),
    resourcepacks: count(r.files, 'resourcepacks'),
    shaderpacks: count(r.files, 'shaderpacks'),
    pack,
    missing: r.files.filter((f) => !known.has(f[1])).map((f) => name(f[0])),
  };
}

async function recipeOf(id: string): Promise<Recipe> {
  const cfg = getConfig(id);
  const link = cfg.modpack;
  return {
    game: cfg.gameVersion,
    loader: cfg.loader,
    loaderVersion: cfg.loaderVersion || '',
    files: await scan(id),
    ...(link?.source === 'modrinth' && link.projectId && link.versionId ? { pack: { project: link.projectId, version: link.versionId } } : {}),
  };
}

/** Ce que le code contiendra, montré avant de le créer. */
export async function sharePreview(id: string): Promise<ShareInfo> {
  return describe(getConfig(id).name, await recipeOf(id));
}

export async function shareCreate(id: string): Promise<ShareCode> {
  const title = getConfig(id).name.slice(0, 80);
  const d = await socialCall('share', { title, ...(await recipeOf(id)) });
  return { code: String(d.code), title, expires: Number(d.expires) * 1000 };
}

export async function shareList(remove?: string): Promise<ShareCode[]> {
  const d = await socialCall('codes', remove ? { remove } : {});
  return (Array.isArray(d.codes) ? d.codes : []).map((c: any) => ({ code: String(c.code), title: String(c.title), expires: Number(c.expires) * 1000 }));
}

/** « abcd-2345 », avec ou sans tiret, espaces ou minuscules. */
const clean = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function read(code: string): Promise<{ recipe: Recipe; title: string; author: string; created: number }> {
  const c = clean(code);
  if (c.length !== 8) throw new Error(tr("Un code contient 8 caractères, par exemple K7RM-4XQP."));
  const d = await publicCall('code', { code: c });
  // le contenu vient d'un autre joueur : tout est vérifié à nouveau ici
  const i = d.instance ?? {};
  const is = (v: unknown, re: RegExp) => typeof v === 'string' && re.test(v);
  const files: Entry[] = (Array.isArray(i.files) ? i.files : []).filter((f: any) => Array.isArray(f) && is(f[0], PATH) && is(f[1], /^[0-9a-f]{40}$/)).slice(0, 1500);
  if (!is(i.game, /^[0-9A-Za-z._-]{1,40}$/) || !LOADERS.includes(i.loader) || !is(i.loaderVersion ?? '', /^[0-9A-Za-z._+-]{0,60}$/)) throw new Error(tr("Le contenu de ce code n’est pas valide."));
  const pack = is(i.pack?.project, /^[0-9A-Za-z]{1,20}$/) && is(i.pack?.version, /^[0-9A-Za-z]{1,20}$/) ? { project: i.pack.project, version: i.pack.version } : undefined;
  return {
    recipe: { game: i.game, loader: i.loader, loaderVersion: String(i.loaderVersion ?? ''), files, pack },
    title: String(d.title || '').slice(0, 80) || tr("Instance partagée"),
    author: /^[A-Za-z0-9_]{1,16}$/.test(String(d.author)) ? String(d.author) : '',
    created: Number(d.created) * 1000,
  };
}

export async function shareRead(code: string): Promise<ShareInfo> {
  const { recipe, title, author, created } = await read(code);
  return { ...(await describe(title, recipe)), author, created };
}

/** Crée l'instance décrite par un code. Renvoie aussi les fichiers qu'il faudra ajouter à la main. */
export async function shareInstall(code: string, wanted?: string): Promise<{ instance: InstanceView; missing: string[] }> {
  const { recipe, title } = await read(code);
  const label = wanted?.trim() || title;
  const loaderVersion = recipe.loaderVersion || undefined;
  let id: string;
  if (recipe.pack) {
    // le modpack d'abord : lui seul apporte ses réglages ; la liste de l'ami est appliquée ensuite
    id = (await installModrinthPack(recipe.pack.project, recipe.pack.version)).id;
    await updateInstance(id, { name: label, gameVersion: recipe.game, loader: recipe.loader, loaderVersion });
  } else id = (await createInstance({ name: label, gameVersion: recipe.game, loader: recipe.loader, loaderVersion, install: false })).id;

  const missing: string[] = [];
  try {
    await runTask(tr("Installation de {0}", label), { instanceId: id }, async (task) => {
      const gd = gameDirOf(id);
      task.update({ detail: tr("Recherche des fichiers sur Modrinth"), progress: -1 });
      const known = await resolve(recipe.files);
      const have = new Map((await scan(id)).map(([p, sha]) => [sha, p]));
      const wantedSha = new Set(recipe.files.map((f) => f[1]));
      // mods du modpack retirés ou désactivés par l'ami
      for (const [sha, p] of have) if (p.startsWith('mods/') && !wantedSha.has(sha)) await fsp.rename(safeJoin(gd, p), safeJoin(gd, `${p}.disabled`)).catch(() => {});
      const items: DlItem[] = [];
      for (const [p, sha] of recipe.files) {
        if (have.has(sha)) continue;
        const f = known.get(sha);
        if (f) items.push({ url: f.url, path: safeJoin(gd, p), sha1: sha, size: f.size });
        else missing.push(name(p));
      }
      await downloadAll(items, {
        signal: task.signal,
        onProgress: (p) => task.update({ progress: p.totalBytes ? p.bytes / p.totalBytes : -1, speed: p.speed, detail: tr("{0} — {1}/{2} fichiers · {3}", tr("Mods et packs"), p.done, p.total, formatBytes(p.bytes)) }),
      });
      for (const it of items) if (!(await exists(it.path))) missing.push(path.basename(it.path));
    });
  } catch (e) {
    bus.emit('toast', { type: 'error', title: tr("Installation incomplète"), message: tr("L'instance « {0} » a été créée, mais des fichiers manquent. Supprimez-la, puis utilisez le code à nouveau.", label) });
    throw e;
  }
  installInstance(id).catch(() => {});
  return { instance: await getInstance(id), missing };
}
