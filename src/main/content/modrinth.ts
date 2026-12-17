// Client de l'API publique Modrinth v2 (aucune clé requise pour la lecture et le téléchargement).
import type { Loader, ProjectDetails, ProjectVersion, SearchHit, SearchParams, SearchResult } from '../../shared/types';
import { cachedJson, getJson, postJson } from '../net';

import { tr } from '../i18n';
const API = 'https://api.modrinth.com/v2';

/** Loaders acceptés pour une instance (Quilt charge aussi les mods Fabric). */
export function compatibleLoaders(loader: Loader, type: SearchParams['type'] = 'mod', gameVersion?: string): string[] {
  if (type === 'resourcepack') return ['minecraft'];
  if (type === 'shader') return ['iris', 'optifine', 'canvas', 'vanilla'];
  switch (loader) {
    case 'quilt':
      return ['quilt', 'fabric'];
    case 'neoforge':
      return gameVersion === '1.20.1' ? ['neoforge', 'forge'] : ['neoforge'];
    case 'vanilla':
      return [];
    default:
      return [loader];
  }
}

function mapHit(h: any): SearchHit {
  return {
    id: h.project_id,
    slug: h.slug,
    title: h.title,
    description: h.description,
    author: h.author,
    iconUrl: h.icon_url || undefined,
    downloads: h.downloads,
    follows: h.follows,
    categories: h.display_categories || h.categories || [],
    versions: h.versions,
    updated: h.date_modified,
    type: h.project_type === 'shader' ? 'shader' : h.project_type,
    source: 'modrinth',
    gallery: h.gallery,
    color: h.color,
  };
}

export async function search(p: SearchParams): Promise<SearchResult> {
  const facets: string[][] = [[`project_type:${p.type}`]];
  if (p.gameVersion) facets.push([`versions:${p.gameVersion}`]);
  if (p.loader && p.loader !== 'vanilla' && (p.type === 'mod' || p.type === 'modpack')) {
    facets.push(compatibleLoaders(p.loader, p.type, p.gameVersion).map((l) => `categories:${l}`));
  }
  for (const c of p.categories || []) facets.push([`categories:${c}`]);
  const qs = new URLSearchParams({
    query: p.query || '',
    facets: JSON.stringify(facets),
    index: p.sort === 'updated' ? 'updated' : p.sort,
    offset: String(p.offset || 0),
    limit: String(p.limit || 20),
  });
  const r = await cachedJson<any>(`${API}/search?${qs}`, 2 * 60 * 1000, { disk: false });
  return { hits: r.hits.map(mapHit), total: r.total_hits, offset: r.offset };
}

export async function getProject(idOrSlug: string): Promise<ProjectDetails> {
  const p = await cachedJson<any>(`${API}/project/${encodeURIComponent(idOrSlug)}`, 5 * 60 * 1000, { disk: false });
  let author = '';
  try {
    const members = await cachedJson<any[]>(`${API}/project/${p.id}/members`, 30 * 60 * 1000, { disk: false });
    author = (members.find((m) => m.role === 'Owner') || members[0])?.user?.username || '';
  } catch {
    /* facultatif */
  }
  const links: { label: string; url: string }[] = [{ label: tr("Page Modrinth"), url: `https://modrinth.com/${p.project_type}/${p.slug}` }];
  if (p.source_url) links.push({ label: tr("Code source"), url: p.source_url });
  if (p.issues_url) links.push({ label: tr("Signaler un bug"), url: p.issues_url });
  if (p.wiki_url) links.push({ label: tr("Wiki"), url: p.wiki_url });
  if (p.discord_url) links.push({ label: tr("Discord"), url: p.discord_url });
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    description: p.description,
    author,
    iconUrl: p.icon_url || undefined,
    downloads: p.downloads,
    follows: p.followers,
    categories: [...(p.categories || []), ...(p.additional_categories || [])],
    updated: p.updated,
    published: p.published,
    type: p.project_type,
    source: 'modrinth',
    gallery: (p.gallery || []).sort((a: any, b: any) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0)).map((g: any) => g.url),
    body: p.body || '',
    bodyFormat: 'markdown',
    links,
    license: p.license?.name || p.license?.id,
    gameVersions: p.game_versions || [],
    loaders: p.loaders || [],
    clientSide: p.client_side,
    color: p.color,
  };
}

export function mapVersion(v: any): ProjectVersion {
  return {
    id: v.id,
    name: v.name,
    versionNumber: v.version_number,
    type: v.version_type,
    gameVersions: v.game_versions,
    loaders: v.loaders,
    published: v.date_published,
    downloads: v.downloads,
    files: (v.files || []).map((f: any) => ({ fileName: f.filename, url: f.url, size: f.size, primary: f.primary, sha1: f.hashes?.sha1 })),
    dependencies: (v.dependencies || []).map((d: any) => ({ projectId: d.project_id || undefined, versionId: d.version_id || undefined, type: d.dependency_type })),
    changelog: v.changelog,
  };
}

export async function getVersions(projectId: string, filter: { loaders?: string[]; gameVersions?: string[] } = {}): Promise<ProjectVersion[]> {
  const qs = new URLSearchParams();
  if (filter.loaders?.length) qs.set('loaders', JSON.stringify(filter.loaders));
  if (filter.gameVersions?.length) qs.set('game_versions', JSON.stringify(filter.gameVersions));
  const list = await cachedJson<any[]>(`${API}/project/${encodeURIComponent(projectId)}/version?${qs}`, 2 * 60 * 1000, { disk: false });
  return list.map(mapVersion);
}

export async function getVersion(versionId: string): Promise<ProjectVersion & { projectId: string }> {
  const v = await cachedJson<any>(`${API}/version/${versionId}`, 10 * 60 * 1000, { disk: false });
  return { ...mapVersion(v), projectId: v.project_id };
}

export async function getProjectsBulk(ids: string[]): Promise<any[]> {
  if (!ids.length) return [];
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    out.push(...(await getJson<any[]>(`${API}/projects?ids=${encodeURIComponent(JSON.stringify(chunk))}`)));
  }
  return out;
}

/** Identifie des fichiers locaux par leur SHA-1. */
export async function versionsFromHashes(hashes: string[]): Promise<Record<string, any>> {
  if (!hashes.length) return {};
  return postJson<Record<string, any>>(`${API}/version_files`, { hashes, algorithm: 'sha1' });
}

/** Dernière version compatible pour chaque fichier (mise à jour). */
export async function latestForHashes(hashes: string[], loaders: string[], gameVersions: string[]): Promise<Record<string, any>> {
  if (!hashes.length) return {};
  return postJson<Record<string, any>>(`${API}/version_files/update`, { hashes, algorithm: 'sha1', loaders, game_versions: gameVersions });
}

export async function getCategories(): Promise<{ name: string; project_type: string; header: string; icon: string }[]> {
  return cachedJson<any[]>(`${API}/tag/category`, 24 * 3600 * 1000);
}

/** Choisit la meilleure version compatible (release > beta > alpha, puis la plus récente). */
export function pickBest(versions: ProjectVersion[]): ProjectVersion | undefined {
  const rank = { release: 0, beta: 1, alpha: 2 } as const;
  return [...versions].sort((a, b) => rank[a.type] - rank[b.type] || Date.parse(b.published) - Date.parse(a.published))[0];
}
