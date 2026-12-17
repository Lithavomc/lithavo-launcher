// Client de l'API officielle CurseForge (Eternal). Une clé personnelle est requise :
// elle s'obtient gratuitement sur https://console.curseforge.com et se saisit dans les paramètres.
// Les fichiers dont l'auteur a interdit la distribution par des tiers ne sont pas téléchargés
// automatiquement : l'utilisateur est renvoyé vers la page officielle.
import type { Loader, ProjectDetails, ProjectVersion, SearchHit, SearchParams, SearchResult } from '../../shared/types';
import { request, HttpError } from '../net';
import { getSettings } from '../settings';

import { tr } from '../i18n';
const API = 'https://api.curseforge.com/v1';
const GAME_ID = 432;
const CLASS: Record<SearchParams['type'], number> = { mod: 6, modpack: 4471, resourcepack: 12, shader: 6552 };
const LOADER_TYPE: Partial<Record<Loader, number>> = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };
const LOADER_NAME: Record<number, string> = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' };

export function hasKey() {
  return !!getSettings().curseforgeApiKey.trim();
}

async function cf<T = any>(pathAndQuery: string, body?: unknown): Promise<T> {
  const key = getSettings().curseforgeApiKey.trim();
  if (!key) throw new Error(tr("CurseForge nécessite une clé API personnelle (Paramètres › Comptes & services)."));
  const url = `${API}${pathAndQuery}`;
  const res = await request(url, { method: body ? 'POST' : 'GET', body, headers: { 'x-api-key': key, Accept: 'application/json' } });
  if (res.status === 403 || res.status === 401) throw new Error(tr("Clé API CurseForge refusée : vérifiez-la dans les paramètres."));
  if (!res.ok) throw new HttpError(res.status, url, await res.text().catch(() => ''));
  return (await res.json()) as T;
}

function mapMod(m: any, type: SearchParams['type']): SearchHit {
  return {
    id: String(m.id),
    slug: m.slug,
    title: m.name,
    description: m.summary,
    author: m.authors?.[0]?.name || '',
    iconUrl: m.logo?.thumbnailUrl || m.logo?.url,
    downloads: m.downloadCount,
    categories: (m.categories || []).map((c: any) => c.name),
    updated: m.dateModified,
    type,
    source: 'curseforge',
    gallery: (m.screenshots || []).map((s: any) => s.url),
  };
}

export async function search(p: SearchParams): Promise<SearchResult> {
  const sortField = { relevance: 1, downloads: 6, follows: 2, newest: 11, updated: 3 }[p.sort] || 2;
  const qs = new URLSearchParams({
    gameId: String(GAME_ID),
    classId: String(CLASS[p.type]),
    searchFilter: p.query || '',
    sortField: String(sortField),
    sortOrder: 'desc',
    index: String(p.offset || 0),
    pageSize: String(Math.min(p.limit || 20, 50)),
  });
  if (p.gameVersion) qs.set('gameVersion', p.gameVersion);
  if (p.loader && LOADER_TYPE[p.loader] && p.type === 'mod') qs.set('modLoaderType', String(LOADER_TYPE[p.loader]));
  const r = await cf<any>(`/mods/search?${qs}`);
  return { hits: r.data.map((m: any) => mapMod(m, p.type)), total: Math.min(r.pagination.totalCount, 10000 - 50), offset: r.pagination.index };
}

export async function getProject(id: string, type: SearchParams['type']): Promise<ProjectDetails> {
  const m = (await cf<any>(`/mods/${id}`)).data;
  let body = '';
  try {
    body = (await cf<any>(`/mods/${id}/description`)).data;
  } catch {
    body = m.summary;
  }
  const hit = mapMod(m, type);
  const links = [{ label: tr("Page CurseForge"), url: m.links?.websiteUrl }].filter((l) => l.url);
  if (m.links?.sourceUrl) links.push({ label: tr("Code source"), url: m.links.sourceUrl });
  if (m.links?.issuesUrl) links.push({ label: tr("Signaler un bug"), url: m.links.issuesUrl });
  const gv = new Set<string>();
  const loaders = new Set<string>();
  for (const f of m.latestFilesIndexes || []) {
    gv.add(f.gameVersion);
    if (f.modLoader && LOADER_NAME[f.modLoader]) loaders.add(LOADER_NAME[f.modLoader]);
  }
  return { ...hit, body, bodyFormat: 'html', links, gameVersions: [...gv], loaders: [...loaders] };
}

export function mapFile(f: any): ProjectVersion {
  const gameVersions = (f.gameVersions || []).filter((v: string) => /^\d/.test(v));
  const loaders = (f.gameVersions || []).map((v: string) => v.toLowerCase()).filter((v: string) => ['forge', 'fabric', 'quilt', 'neoforge'].includes(v));
  const sha1 = (f.hashes || []).find((h: any) => h.algo === 1)?.value;
  return {
    id: String(f.id),
    name: f.displayName,
    versionNumber: f.displayName,
    type: f.releaseType === 1 ? 'release' : f.releaseType === 2 ? 'beta' : 'alpha',
    gameVersions,
    loaders,
    published: f.fileDate,
    downloads: f.downloadCount,
    files: [{ fileName: f.fileName, url: f.downloadUrl || null, size: f.fileLength, primary: true, sha1 }],
    dependencies: (f.dependencies || []).map((d: any) => ({
      projectId: String(d.modId),
      type: d.relationType === 3 ? 'required' : d.relationType === 2 ? 'optional' : d.relationType === 5 ? 'incompatible' : 'embedded',
    })),
  };
}

export async function getFiles(modId: string, filter: { gameVersion?: string; loader?: Loader } = {}): Promise<ProjectVersion[]> {
  const qs = new URLSearchParams({ pageSize: '50' });
  if (filter.gameVersion) qs.set('gameVersion', filter.gameVersion);
  if (filter.loader && LOADER_TYPE[filter.loader]) qs.set('modLoaderType', String(LOADER_TYPE[filter.loader]));
  const r = await cf<any>(`/mods/${modId}/files?${qs}`);
  return r.data.map(mapFile);
}

export async function getFilesByIds(fileIds: number[]): Promise<any[]> {
  if (!fileIds.length) return [];
  const out: any[] = [];
  for (let i = 0; i < fileIds.length; i += 500) {
    const r = await cf<any>('/mods/files', { fileIds: fileIds.slice(i, i + 500) });
    out.push(...r.data);
  }
  return out;
}

export async function getModsByIds(modIds: number[]): Promise<any[]> {
  if (!modIds.length) return [];
  const r = await cf<any>('/mods', { modIds });
  return r.data;
}

/** URL de téléchargement d'un fichier, ou null si l'auteur interdit la distribution tierce. */
export function fileDownloadUrl(f: any): string | null {
  return f.downloadUrl || null;
}
