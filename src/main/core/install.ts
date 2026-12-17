import fsp from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { getJson } from '../net';
import { P, ensureDir, exists, mavenPath, readJson, sha1, statSafe, writeJson } from '../util';
import { downloadAll, type DlItem, type DlProgress } from './downloader';
import { ensureRuntime } from './java';
import { ARCH, OS_NAME, isForeignNative, resolveVersion, rulesAllow, versionJarPath, type Library, type VersionJson } from './versions';

import { tr } from '../i18n';
export interface ResolvedLib {
  name: string;
  path: string;
  url: string;
  sha1?: string;
  size?: number;
  /** classpath : bibliothèque Java ; native : archive de natives à extraire (ancien format) */
  kind: 'classpath' | 'native';
  extractExclude?: string[];
}

const DEFAULT_LIB_REPO = 'https://libraries.minecraft.net/';

export function computeLibraries(json: VersionJson): ResolvedLib[] {
  const out: ResolvedLib[] = [];
  const seen = new Set<string>();
  const push = (l: ResolvedLib) => {
    const k = l.path.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(l);
  };
  for (const lib of json.libraries as Library[]) {
    if (!rulesAllow(lib.rules)) continue;
    if (lib.clientreq === false) continue;
    if (isForeignNative(lib.name)) continue;
    const cls = lib.name.split('@')[0].split(':')[3];
    const isNewNative = !!cls && cls.startsWith('natives-');
    if (lib.downloads?.artifact) {
      const a = lib.downloads.artifact;
      const rel = a.path || mavenPath(lib.name);
      push({
        name: lib.name,
        path: path.join(P.libraries, rel),
        url: a.url,
        sha1: a.sha1,
        size: a.size,
        kind: 'classpath',
      });
      if (isNewNative) {
        // Format 1.19+ : la même archive est aussi extraite dans le dossier des natives.
        out.push({ name: lib.name, path: path.join(P.libraries, rel), url: '', kind: 'native', extractExclude: lib.extract?.exclude });
      }
    } else if (!lib.natives) {
      const rel = mavenPath(lib.name);
      let base = lib.url ?? DEFAULT_LIB_REPO;
      if (base && !base.endsWith('/')) base += '/';
      push({
        name: lib.name,
        path: path.join(P.libraries, rel),
        url: base ? base + rel : '',
        sha1: lib.sha1,
        size: lib.size,
        kind: 'classpath',
      });
    }
    if (lib.natives) {
      const key = lib.natives[OS_NAME];
      if (!key) continue;
      const classifier = key.replace('${arch}', ARCH === 'ia32' ? '32' : '64');
      const c = lib.downloads?.classifiers?.[classifier];
      const rel = c?.path || mavenPath(`${lib.name}:${classifier}`);
      let base = lib.url ?? DEFAULT_LIB_REPO;
      if (base && !base.endsWith('/')) base += '/';
      push({
        name: `${lib.name}:${classifier}`,
        path: path.join(P.libraries, rel),
        url: c?.url ?? base + rel,
        sha1: c?.sha1,
        size: c?.size,
        kind: 'native',
        extractExclude: lib.extract?.exclude,
      });
    }
  }
  return out;
}

export interface InstallOptions {
  signal?: AbortSignal;
  verify?: 'size' | 'hash';
  onStage?: (label: string) => void;
  onProgress?: (p: DlProgress) => void;
}

export interface InstalledVersion {
  json: VersionJson;
  chain: string[];
  vanillaId: string;
  javaHome: string | null;
  javaMajor: number;
  libs: ResolvedLib[];
}

/**
 * Installe tout ce qui est nécessaire pour lancer une version : JSON, jar client,
 * bibliothèques, assets, configuration de logs et runtime Java.
 */
export async function installVersion(versionId: string, opts: InstallOptions = {}, wantJava = true): Promise<InstalledVersion> {
  opts.onStage?.(tr("Lecture des métadonnées de version"));
  const { json, chain } = await resolveVersion(versionId);
  const vanillaId = chain[chain.length - 1];
  const items: DlItem[] = [];

  // Jar client vanilla
  const client = json.downloads?.client;
  const vanillaJar = versionJarPath(vanillaId);
  if (client) items.push({ url: client.url, path: vanillaJar, sha1: client.sha1, size: client.size });

  // Bibliothèques
  const libs = computeLibraries(json);
  for (const l of libs) if (l.url) items.push({ url: l.url, path: l.path, sha1: l.sha1, size: l.size });

  // Assets
  if (json.assetIndex) {
    opts.onStage?.(tr("Index des ressources"));
    const idxPath = path.join(P.assets, 'indexes', `${json.assetIndex.id}.json`);
    await downloadAll([{ url: json.assetIndex.url, path: idxPath, sha1: json.assetIndex.sha1, size: json.assetIndex.size }], {
      signal: opts.signal,
      verify: 'hash',
    });
    const index = await readJson<any>(idxPath);
    for (const obj of Object.values<any>(index.objects || {})) {
      const h: string = obj.hash;
      items.push({
        url: `https://resources.download.minecraft.net/${h.slice(0, 2)}/${h}`,
        path: path.join(P.assets, 'objects', h.slice(0, 2), h),
        sha1: h,
        size: obj.size,
      });
    }
  }

  // Configuration log4j (inclut le correctif Log4Shell pour les anciennes versions)
  const logCfg = json.logging?.client?.file;
  if (logCfg) items.push({ url: logCfg.url, path: path.join(P.assets, 'log_configs', logCfg.id), sha1: logCfg.sha1, size: logCfg.size });

  opts.onStage?.(tr("Téléchargement des fichiers du jeu"));
  await downloadAll(items, { signal: opts.signal, verify: opts.verify, onProgress: opts.onProgress });

  // Fichiers sans URL (générés par l'installateur Forge/NeoForge) : ils doivent exister.
  const missing: string[] = [];
  for (const l of libs) if (!l.url && l.kind === 'classpath' && !(await exists(l.path))) missing.push(l.name);
  if (missing.length) {
    throw new Error(tr("Fichiers manquants (réinstallez le loader via « Réparer ») : {0}{1}", missing.slice(0, 3).join(', '), missing.length > 3 ? '…' : ''));
  }

  // Jar de la version (copie liée du jar vanilla, comme le launcher officiel)
  if (versionId !== vanillaId) {
    const target = versionJarPath(versionId);
    const st = await statSafe(target);
    const vst = await statSafe(vanillaJar);
    if (vst && (!st || st.size !== vst.size)) {
      await ensureDir(path.dirname(target));
      await fsp.rm(target, { force: true });
      try {
        await fsp.link(vanillaJar, target);
      } catch {
        await fsp.copyFile(vanillaJar, target);
      }
    }
  }

  // Runtime Java
  let javaHome: string | null = null;
  const component = json.javaVersion?.component || 'jre-legacy';
  const javaMajor = json.javaVersion?.majorVersion || 8;
  if (wantJava) {
    opts.onStage?.(tr("Runtime Java {0}", javaMajor));
    try {
      javaHome = await ensureRuntime(component, { signal: opts.signal, onProgress: opts.onProgress, verify: opts.verify });
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      javaHome = null; // on tentera une installation Java détectée
    }
  }
  return { json, chain, vanillaId, javaHome, javaMajor, libs };
}

/** Extrait les natives (DLL) dans un dossier dédié à la version. */
export async function extractNatives(versionId: string, libs: ResolvedLib[]): Promise<string> {
  const natives = libs.filter((l) => l.kind === 'native');
  // Nom court : LWJGL crée des sous-dossiers et Windows limite les chemins de DLL à 260 caractères.
  const sig = sha1(`${versionId}|${natives.map((n) => n.path).join('|')}`);
  const dir = path.join(P.natives, sig.slice(0, 10));
  const marker = path.join(dir, '.extracted');
  if (await exists(marker)) return dir;
  await ensureDir(dir);
  for (const n of natives) {
    if (!(await exists(n.path))) continue;
    const zip = new AdmZip(n.path);
    for (const e of zip.getEntries()) {
      if (e.isDirectory) continue;
      const name = e.entryName;
      if (name.startsWith('META-INF/') || (n.extractExclude || []).some((x) => name.startsWith(x))) continue;
      if (!/\.(dll|so|dylib|jnilib)$/i.test(name)) continue;
      // Format récent : les DLL sont rangées par architecture -> on aplatit.
      const target = path.join(dir, path.basename(name));
      try {
        await fsp.writeFile(target, e.getData());
      } catch {
        /* fichier verrouillé par une autre instance en cours : déjà présent */
      }
    }
  }
  await writeJson(marker, { at: Date.now() });
  return dir;
}

/** Prépare les assets pour les très anciennes versions (index "virtual" ou "map_to_resources"). */
export async function prepareLegacyAssets(json: VersionJson, gameDir: string): Promise<string> {
  const id = json.assetIndex?.id || json.assets || 'legacy';
  const idxPath = path.join(P.assets, 'indexes', `${id}.json`);
  const index = await readJson<any>(idxPath, null);
  if (!index) return P.assets;
  const target = index.map_to_resources ? path.join(gameDir, 'resources') : index.virtual ? path.join(P.assets, 'virtual', id) : null;
  if (!target) return P.assets;
  for (const [name, obj] of Object.entries<any>(index.objects || {})) {
    const dest = path.join(target, name);
    if (await exists(dest)) continue;
    await ensureDir(path.dirname(dest));
    await fsp.copyFile(path.join(P.assets, 'objects', obj.hash.slice(0, 2), obj.hash), dest).catch(() => {});
  }
  return target;
}

export async function fetchVersionJson(url: string) {
  return getJson<VersionJson>(url);
}
