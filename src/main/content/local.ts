// Contenu local d'une instance : mods, packs de ressources, shaders.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import type { ContentKind, LocalContent } from '../../shared/types';
import { P, ensureDir, readJson, serialize, sha1File, writeJson, sha1 } from '../util';
import { pool } from '../core/downloader';
import { fileUrl, gameDirOf, getConfig, hooks, instanceDir } from '../instances';
import { withZip, type ZipReader } from './zipread';
import { compatibleLoaders, getProjectsBulk, latestForHashes, versionsFromHashes } from './modrinth';

interface CacheEntry {
  size: number;
  mtime: number;
  sha1: string;
  meta: Partial<LocalContent>;
  iconFile?: string;
  project?: LocalContent['project'] | null;
  checkedAt?: number;
}
type ContentCache = Record<string, CacheEntry>;

const cacheFile = (id: string, kind: ContentKind) => path.join(instanceDir(id), `.lithavo-${kind}.json`);
const memCaches = new Map<string, ContentCache>();

async function loadCache(id: string, kind: ContentKind): Promise<ContentCache> {
  const k = `${id}/${kind}`;
  let c = memCaches.get(k);
  if (!c) {
    c = await readJson<ContentCache>(cacheFile(id, kind), {});
    memCaches.set(k, c);
  }
  return c;
}

export function contentDir(id: string, kind: ContentKind) {
  return path.join(gameDirOf(id), kind);
}

const EXT: Record<ContentKind, RegExp> = {
  mods: /\.jar(\.disabled)?$/i,
  resourcepacks: /\.zip(\.disabled)?$/i,
  shaderpacks: /\.zip(\.disabled)?$/i,
};

function asArray(v: any): any[] {
  return Array.isArray(v) ? v : v ? [v] : [];
}

async function extractIcon(z: ZipReader, entry: string | undefined, key: string): Promise<string | undefined> {
  if (!entry) return undefined;
  const name = entry.replace(/^\/+/, '');
  const data = await z.read(name);
  if (!data || data.length > 2_000_000) return undefined;
  const ext = path.extname(name) || '.png';
  const file = path.join(P.cache, 'icons', `${key}${ext}`);
  await ensureDir(path.dirname(file));
  await fsp.writeFile(file, data);
  return file;
}

/** Lit les métadonnées d'un mod (Fabric, Quilt, Forge, NeoForge, anciens mcmod.info). */
async function readModMeta(file: string, key: string): Promise<{ meta: Partial<LocalContent>; iconFile?: string }> {
  return withZip(file, async (z) => {
    const meta: Partial<LocalContent> = { loaders: [] };
    let icon: string | undefined;
    const fabric = await z.readText('fabric.mod.json');
    if (fabric) {
      try {
        const j = JSON.parse(fabric.replace(/[\u0000-\u001f]+/g, ' '));
        meta.modId = j.id;
        meta.name = j.name || j.id;
        meta.version = j.version;
        meta.description = j.description;
        meta.authors = asArray(j.authors).map((a: any) => (typeof a === 'string' ? a : a.name));
        icon = typeof j.icon === 'string' ? j.icon : j.icon ? j.icon[Object.keys(j.icon).sort((a, b) => Number(b) - Number(a))[0]] : undefined;
        meta.loaders!.push('fabric');
      } catch {
        /* JSON invalide */
      }
    }
    const quilt = await z.readText('quilt.mod.json');
    if (quilt) {
      try {
        const q = JSON.parse(quilt).quilt_loader || {};
        meta.modId ||= q.id;
        meta.name ||= q.metadata?.name || q.id;
        meta.version ||= q.version;
        meta.description ||= q.metadata?.description;
        meta.authors ||= Object.keys(q.metadata?.contributors || {});
        icon ||= typeof q.metadata?.icon === 'string' ? q.metadata.icon : undefined;
        meta.loaders!.push('quilt');
      } catch {
        /* ignoré */
      }
    }
    for (const [tomlName, loader] of [
      ['META-INF/neoforge.mods.toml', 'neoforge'],
      ['META-INF/mods.toml', 'forge'],
    ] as const) {
      const t = await z.readText(tomlName);
      if (!t) continue;
      try {
        const doc: any = parseToml(t);
        const m = asArray(doc.mods)[0] || {};
        let version: string | undefined = m.version;
        if (version?.includes('${file.jarVersion}')) {
          const mf = (await z.readText('META-INF/MANIFEST.MF')) || '';
          version = /Implementation-Version:\s*(.+)/.exec(mf)?.[1]?.trim() || undefined;
        }
        meta.modId ||= m.modId;
        meta.name ||= m.displayName || m.modId;
        meta.version ||= version;
        meta.description ||= typeof m.description === 'string' ? m.description.trim() : undefined;
        meta.authors ||= m.authors ? [String(m.authors)] : doc.authors ? [String(doc.authors)] : undefined;
        icon ||= m.logoFile || doc.logoFile;
        meta.loaders!.push(loader);
      } catch {
        /* TOML invalide */
      }
    }
    if (!meta.name) {
      const info = await z.readText('mcmod.info');
      if (info) {
        try {
          const j = JSON.parse(info.replace(/[\u0000-\u001f]+/g, ' '));
          const m = Array.isArray(j) ? j[0] : j.modList?.[0];
          if (m) {
            meta.modId = m.modid;
            meta.name = m.name;
            meta.version = m.version;
            meta.description = m.description;
            meta.authors = m.authorList || m.authors;
            icon ||= m.logoFile;
            meta.loaders!.push('forge');
          }
        } catch {
          /* ignoré */
        }
      }
    }
    const iconFile = await extractIcon(z, icon, key).catch(() => undefined);
    return { meta, iconFile };
  });
}

async function readPackMeta(file: string, key: string): Promise<{ meta: Partial<LocalContent>; iconFile?: string }> {
  return withZip(file, async (z) => {
    const meta: Partial<LocalContent> = {};
    const mc = await z.readText('pack.mcmeta');
    if (mc) {
      try {
        const d = JSON.parse(mc).pack?.description;
        meta.description = typeof d === 'string' ? d.replace(/§./g, '') : Array.isArray(d) ? d.map((x: any) => (typeof x === 'string' ? x : x.text || '')).join('') : d?.text;
      } catch {
        /* ignoré */
      }
    }
    const iconFile = z.has('pack.png') ? await extractIcon(z, 'pack.png', key).catch(() => undefined) : undefined;
    return { meta, iconFile };
  });
}

export function listContent(id: string, kind: ContentKind, identify = true): Promise<LocalContent[]> {
  return serialize(`content:${id}:${kind}`, () => listContentNow(id, kind, identify));
}

async function listContentNow(id: string, kind: ContentKind, identify: boolean): Promise<LocalContent[]> {
  const dir = contentDir(id, kind);
  await ensureDir(dir);
  const cache = await loadCache(id, kind);
  const files = (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && EXT[kind].test(e.name)).map((e) => e.name);
  // Les shaders peuvent aussi être des dossiers
  const folders = kind === 'shaderpacks' ? (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name) : [];
  const out: LocalContent[] = [];
  let dirty = false;
  await pool(files, 4, async (fileName) => {
    const full = path.join(dir, fileName);
    const st = await fsp.stat(full);
    const base = fileName.replace(/\.disabled$/i, '');
    let entry = cache[base];
    if (!entry || entry.size !== st.size || Math.abs(entry.mtime - st.mtimeMs) > 1) {
      const hash = await sha1File(full);
      const key = hash.slice(0, 16);
      let parsed: { meta: Partial<LocalContent>; iconFile?: string } = { meta: {} };
      try {
        parsed = kind === 'mods' ? await readModMeta(full, key) : kind === 'resourcepacks' ? await readPackMeta(full, key) : { meta: {} };
      } catch {
        /* archive illisible */
      }
      entry = { size: st.size, mtime: st.mtimeMs, sha1: hash, meta: parsed.meta, iconFile: parsed.iconFile, project: entry?.sha1 === hash ? entry.project : undefined };
      cache[base] = entry;
      dirty = true;
    }
    out.push({
      file: full,
      fileName,
      enabled: !/\.disabled$/i.test(fileName),
      size: st.size,
      modified: st.mtimeMs,
      sha1: entry.sha1,
      name: entry.meta.name || base.replace(/\.(jar|zip)$/i, ''),
      version: entry.meta.version,
      description: entry.meta.description,
      authors: entry.meta.authors,
      modId: entry.meta.modId,
      loaders: entry.meta.loaders,
      iconUrl: entry.iconFile ? fileUrl(entry.iconFile) : undefined,
      project: entry.project || undefined,
    });
  });
  for (const f of folders) {
    const st = await fsp.stat(path.join(dir, f));
    out.push({ file: path.join(dir, f), fileName: f, enabled: true, size: 0, modified: st.mtimeMs, name: f });
  }
  // Nettoyage des entrées de cache obsolètes
  const present = new Set(files.map((f) => f.replace(/\.disabled$/i, '')));
  for (const k of Object.keys(cache)) if (!present.has(k)) {
    delete cache[k];
    dirty = true;
  }

  if (identify) {
    const unknown = Object.entries(cache).filter(([, e]) => e.project === undefined || (e.project === null && Date.now() - (e.checkedAt || 0) > 24 * 3600e3));
    if (unknown.length) {
      try {
        const res = await versionsFromHashes(unknown.map(([, e]) => e.sha1));
        const projectIds = [...new Set(Object.values(res).map((v: any) => v.project_id))];
        const projects = new Map((await getProjectsBulk(projectIds)).map((p: any) => [p.id, p]));
        for (const [, e] of unknown) {
          const v = res[e.sha1];
          const p = v && projects.get(v.project_id);
          e.project = p ? { id: p.id, slug: p.slug, title: p.title, iconUrl: p.icon_url || undefined, versionId: v.id } : null;
          e.checkedAt = Date.now();
        }
        dirty = true;
        for (const item of out) {
          const e = cache[item.fileName.replace(/\.disabled$/i, '')];
          if (e?.project) {
            item.project = e.project;
            if (!item.iconUrl && e.project.iconUrl) item.iconUrl = e.project.iconUrl;
          }
        }
      } catch {
        /* hors-ligne : on réessaiera */
      }
    } else {
      for (const item of out) if (!item.iconUrl && item.project?.iconUrl) item.iconUrl = item.project.iconUrl;
    }
  }
  if (dirty) await writeJson(cacheFile(id, kind), cache, false);
  return out.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
}

export async function toggleContent(id: string, kind: ContentKind, fileName: string, enabled: boolean) {
  const dir = contentDir(id, kind);
  const base = fileName.replace(/\.disabled$/i, '');
  const from = path.join(dir, fileName);
  const to = path.join(dir, enabled ? base : `${base}.disabled`);
  if (from !== to) await fsp.rename(from, to);
}

export async function removeContent(id: string, kind: ContentKind, fileNames: string[]) {
  const dir = contentDir(id, kind);
  for (const f of fileNames) await hooks.trash(path.join(dir, path.basename(f)));
}

export async function addContentFiles(id: string, kind: ContentKind, paths: string[]) {
  const dir = contentDir(id, kind);
  await ensureDir(dir);
  for (const p of paths) await fsp.copyFile(p, path.join(dir, path.basename(p)));
}

/** Vérifie les mises à jour disponibles sur Modrinth pour les fichiers reconnus. */
export async function checkUpdates(id: string, kind: ContentKind): Promise<LocalContent[]> {
  const cfg = getConfig(id);
  const items = await listContent(id, kind);
  const known = items.filter((i) => i.project && i.sha1);
  if (!known.length) return items;
  const loaders = kind === 'mods' ? compatibleLoaders(cfg.loader, 'mod', cfg.gameVersion) : kind === 'resourcepacks' ? ['minecraft'] : ['iris', 'optifine', 'canvas', 'vanilla'];
  const res = await latestForHashes(known.map((i) => i.sha1!), loaders, [cfg.gameVersion]);
  for (const i of known) {
    const v = res[i.sha1!];
    if (v && v.id !== i.project!.versionId) {
      const f = v.files.find((x: any) => x.primary) || v.files[0];
      i.update = { versionId: v.id, versionNumber: v.version_number, fileName: f.filename };
    }
  }
  return items;
}

export function contentKey(id: string, kind: ContentKind) {
  return sha1(`${id}/${kind}`);
}

export function invalidateContentCache(id: string) {
  for (const k of [...memCaches.keys()]) if (k.startsWith(`${id}/`)) memCaches.delete(k);
}
