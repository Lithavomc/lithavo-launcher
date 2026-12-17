import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import AdmZip from 'adm-zip';
import type { Loader, LoaderVersion } from '../../shared/types';
import { cachedJson, getJson } from '../net';
import { P, ensureDir, exists, mavenPath, readJson, sha1File, writeJson } from '../util';
import { downloadAll, type DlItem } from '../core/downloader';
import { installVersion, type InstallOptions } from '../core/install';
import { javaExe } from '../core/java';
import { resolveVersion, versionJsonPath, versionJarPath, type VersionJson } from '../core/versions';

import { tr } from '../i18n';
const FABRIC_META = 'https://meta.fabricmc.net/v2';
const QUILT_META = 'https://meta.quiltmc.org/v3';
const FORGE_MAVEN = 'https://maven.minecraftforge.net';
const NEOFORGE_MAVEN = 'https://maven.neoforged.net/releases';

// ------------------------------------------------------------ versions disponibles

function cmpVersion(a: string, b: string) {
  const pa = a.split(/[.\-+]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  const pb = b.split(/[.\-+]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (typeof x === 'number' && typeof y === 'number') {
      if (x !== y) return x - y;
    } else if (String(x) !== String(y)) return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}

/** Version Minecraft correspondant à une version NeoForge (20.4.x -> 1.20.4, 21.0.x -> 1.21, 26.1.0.x -> 26.1, 26.1.2.x -> 26.1.2). */
export function neoforgeToMc(v: string): string {
  const [maj, min, patch] = v.split(/[.-]/).map(Number);
  if (maj >= 26) return patch ? `${maj}.${min}.${patch}` : `${maj}.${min}`;
  return min === 0 ? `1.${maj}` : `1.${maj}.${min}`;
}

export async function listLoaderVersions(loader: Loader, mc: string): Promise<LoaderVersion[]> {
  switch (loader) {
    case 'fabric': {
      const list = await cachedJson<any[]>(`${FABRIC_META}/versions/loader/${encodeURIComponent(mc)}`, 30 * 60 * 1000);
      return list.map((e) => ({ version: e.loader.version, stable: !!e.loader.stable }));
    }
    case 'quilt': {
      const list = await cachedJson<any[]>(`${QUILT_META}/versions/loader/${encodeURIComponent(mc)}`, 30 * 60 * 1000);
      return list.map((e) => ({ version: e.loader.version, stable: !/beta|alpha|pre/i.test(e.loader.version) }));
    }
    case 'forge': {
      const meta = await cachedJson<Record<string, string[]>>(`https://files.minecraftforge.net/net/minecraftforge/forge/maven-metadata.json`, 60 * 60 * 1000);
      const promos = await cachedJson<any>(`https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json`, 60 * 60 * 1000).catch(() => ({ promos: {} }));
      const rec = promos.promos?.[`${mc}-recommended`];
      const latest = promos.promos?.[`${mc}-latest`];
      const list = (meta[mc] || []).slice().sort((a, b) => cmpVersion(b, a));
      return list.map((full) => {
        const short = full.split('-')[1];
        return { version: full, recommended: short === rec, stable: short === rec || short === latest };
      });
    }
    case 'neoforge': {
      if (mc === '1.20.1') {
        const r = await cachedJson<any>(`https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/forge`, 60 * 60 * 1000);
        return (r.versions as string[])
          .filter((v) => v.startsWith('1.20.1-'))
          .sort((a, b) => cmpVersion(b, a))
          .map((v) => ({ version: v, stable: !/beta/.test(v) }));
      }
      const r = await cachedJson<any>(`https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge`, 60 * 60 * 1000);
      return (r.versions as string[])
        .filter((v) => neoforgeToMc(v) === mc)
        .sort((a, b) => cmpVersion(b, a))
        .map((v) => ({ version: v, stable: !/beta|alpha/.test(v) }));
    }
    default:
      return [];
  }
}

/** Versions de Minecraft prises en charge par un loader (pour filtrer l'interface). */
export async function loaderGameVersions(loader: Loader): Promise<string[] | null> {
  try {
    switch (loader) {
      case 'fabric':
        return (await cachedJson<any[]>(`${FABRIC_META}/versions/game`, 60 * 60 * 1000)).map((v) => v.version);
      case 'quilt':
        return (await cachedJson<any[]>(`${QUILT_META}/versions/game`, 60 * 60 * 1000)).map((v) => v.version);
      case 'forge':
        return Object.keys(await cachedJson<Record<string, string[]>>(`https://files.minecraftforge.net/net/minecraftforge/forge/maven-metadata.json`, 60 * 60 * 1000));
      case 'neoforge': {
        const r = await cachedJson<any>(`https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge`, 60 * 60 * 1000);
        const set = new Set<string>(['1.20.1']);
        for (const v of r.versions as string[]) set.add(neoforgeToMc(v));
        return [...set];
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ installation

/** Installe un loader et renvoie l'identifiant de version à lancer. */
export async function installLoader(loader: Loader, mc: string, loaderVersion: string | undefined, opts: InstallOptions = {}): Promise<string> {
  if (loader === 'vanilla') return mc;
  if (!loaderVersion) {
    const list = await listLoaderVersions(loader, mc);
    if (!list.length) throw new Error(tr("Aucune version de {0} disponible pour Minecraft {1}.", loader, mc));
    loaderVersion = (list.find((v) => v.recommended) || list.find((v) => v.stable) || list[0]).version;
  }
  switch (loader) {
    case 'fabric':
      return installProfileJson(`${FABRIC_META}/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(loaderVersion)}/profile/json`, opts);
    case 'quilt':
      return installProfileJson(`${QUILT_META}/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(loaderVersion)}/profile/json`, opts);
    case 'forge':
      return installForgeLike('forge', mc, loaderVersion, opts);
    case 'neoforge':
      return installForgeLike('neoforge', mc, loaderVersion, opts);
  }
  throw new Error(tr("Loader inconnu : {0}", loader));
}

export async function resolveDefaultLoaderVersion(loader: Loader, mc: string): Promise<string | undefined> {
  if (loader === 'vanilla') return undefined;
  const list = await listLoaderVersions(loader, mc);
  return (list.find((v) => v.recommended) || list.find((v) => v.stable) || list[0])?.version;
}

async function installProfileJson(url: string, opts: InstallOptions): Promise<string> {
  opts.onStage?.(tr("Profil du loader"));
  const json = await getJson<VersionJson>(url);
  // Quilt : la bibliothèque "hashed" n'est plus nécessaire quand intermediary est présent.
  if (json.libraries?.some((l) => l.name.startsWith('net.fabricmc:intermediary'))) {
    json.libraries = json.libraries.filter((l) => !l.name.startsWith('org.quiltmc:hashed'));
  }
  await writeJson(versionJsonPath(json.id), json);
  return json.id;
}

function forgeInstallerUrl(kind: 'forge' | 'neoforge', version: string) {
  if (kind === 'forge') return `${FORGE_MAVEN}/net/minecraftforge/forge/${version}/forge-${version}-installer.jar`;
  if (version.startsWith('1.20.1-')) return `${NEOFORGE_MAVEN}/net/neoforged/forge/${version}/forge-${version}-installer.jar`;
  return `${NEOFORGE_MAVEN}/net/neoforged/neoforge/${version}/neoforge-${version}-installer.jar`;
}

function readManifestMainClass(jarPath: string): string {
  const zip = new AdmZip(jarPath);
  const mf = zip.getEntry('META-INF/MANIFEST.MF');
  const text = mf ? zip.readAsText(mf) : '';
  const m = /^Main-Class:\s*(.+)$/m.exec(text);
  if (!m) throw new Error(tr("Main-Class introuvable dans {0}", path.basename(jarPath)));
  return m[1].trim();
}

function runJava(java: string, args: string[], cwd: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(java, args, { cwd, windowsHide: true });
    let out = '';
    const onData = (d: Buffer) => {
      out += d.toString();
      if (out.length > 200_000) out = out.slice(-100_000);
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    const onAbort = () => p.kill();
    signal?.addEventListener('abort', onAbort);
    p.on('error', reject);
    p.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (code === 0) resolve(out);
      else reject(new Error(tr("Processeur Forge en échec (code {0}) :\n{1}", code, out.slice(-1500))));
    });
  });
}

const OLD_LAUNCHWRAPPER = /^net\.minecraft:launchwrapper:1\.(9|10)$/;

/**
 * Profil de loader présent et complet. Jusqu'à la version 1.5.0 du launcher, celui des anciens Forge (avant la 1.12.2) était
 * écrit sans launchwrapper, et le jeu ne démarrait pas ; celui de Forge 1.7.2 gardait un launchwrapper qui plante avec
 * Java 8 : il est alors refait.
 */
export async function profileReady(id: string): Promise<boolean> {
  if (!(await exists(versionJsonPath(id)))) return false;
  const { json } = await resolveVersion(id);
  return json.mainClass !== 'net.minecraft.launchwrapper.Launch' || json.libraries.some((l) => l.name.startsWith('net.minecraft:launchwrapper:') && !OLD_LAUNCHWRAPPER.test(l.name));
}

/**
 * Installateur Forge / NeoForge réimplémenté : télécharge l'installateur officiel, en lit le
 * profil, récupère les bibliothèques puis exécute les « processors » (patch du jeu).
 */
async function installForgeLike(kind: 'forge' | 'neoforge', mc: string, version: string, opts: InstallOptions): Promise<string> {
  const label = kind === 'forge' ? 'Forge' : 'NeoForge';
  const marker = path.join(P.meta, 'loaders', `${kind}-${version}.json`);
  const done = await readJson<{ id: string }>(marker, null as any);
  if (done && opts.verify !== 'hash' && (await profileReady(done.id))) return done.id;

  opts.onStage?.(tr("Téléchargement de l'installateur {0}", label));
  const installer = path.join(P.cache, 'installers', `${kind}-${version}-installer.jar`);
  await downloadAll([{ url: forgeInstallerUrl(kind, version), path: installer }], { signal: opts.signal });
  const zip = new AdmZip(installer);
  const profileEntry = zip.getEntry('install_profile.json');
  if (!profileEntry) throw new Error(tr("Installateur {0} invalide", label));
  const profile = JSON.parse(zip.readAsText(profileEntry));

  // ---- Ancien format (Forge ≤ 1.12.2)
  if (profile.versionInfo && profile.install) {
    const vjson: VersionJson = profile.versionInfo;
    const lib = profile.install.path as string;
    const target = path.join(P.libraries, mavenPath(lib));
    await ensureDir(path.dirname(target));
    const universal = zip.getEntry(profile.install.filePath);
    if (!universal) throw new Error(tr("Archive universelle Forge introuvable"));
    await fsp.writeFile(target, universal.getData());
    vjson.libraries = vjson.libraries
      // « serverreq » seul ne veut pas dire « réservé au serveur » : launchwrapper, qui démarre le jeu, est dans ce cas
      .filter((l: any) => l.clientreq !== false)
      .map((l: any) => {
        // launchwrapper 1.9 (Forge 1.7.2) plante avec Java 8 : la 1.12 de Mojang, celle de Forge 1.7.10, la remplace
        const copy: any = { name: OLD_LAUNCHWRAPPER.test(l.name) ? 'net.minecraft:launchwrapper:1.12' : l.name };
        if (l.name === lib) copy.url = '';
        else if (l.url) copy.url = l.url.replace('http://files.minecraftforge.net/maven/', `${FORGE_MAVEN}/`);
        return copy;
      });
    vjson.inheritsFrom = vjson.inheritsFrom || mc;
    await writeJson(versionJsonPath(vjson.id), vjson);
    await writeJson(marker, { id: vjson.id, at: Date.now(), files: [mavenPath(lib)] });
    return vjson.id;
  }

  // ---- Format moderne (1.13+ et NeoForge)
  const vEntry = zip.getEntry((profile.json || '/version.json').replace(/^\//, ''));
  if (!vEntry) throw new Error(tr("version.json absent de l'installateur"));
  const vjson: VersionJson = JSON.parse(zip.readAsText(vEntry));

  // Le jeu vanilla et Java sont nécessaires aux processors.
  opts.onStage?.(tr("Préparation de Minecraft {0}", mc));
  const vanilla = await installVersion(mc, { ...opts, onStage: undefined });
  if (!vanilla.javaHome) throw new Error(tr("Runtime Java indisponible pour exécuter l'installateur"));
  const java = javaExe(vanilla.javaHome, true);

  opts.onStage?.(tr("Bibliothèques {0}", label));
  const libs = [...(profile.libraries || []), ...(vjson.libraries || [])];
  const items: DlItem[] = [];
  /** Tout ce que l'installateur dépose dans libraries : protégé par le nettoyage tant que la version sert. */
  const installed = new Set<string>();
  const relLib = (abs: string) => {
    const r = path.relative(P.libraries, abs);
    if (r && !r.startsWith('..') && !path.isAbsolute(r)) installed.add(r.split(path.sep).join('/'));
  };
  for (const l of libs) {
    const a = l.downloads?.artifact;
    const rel = a?.path || mavenPath(l.name);
    installed.add(rel);
    const dest = path.join(P.libraries, rel);
    if (a?.url) items.push({ url: a.url, path: dest, sha1: a.sha1, size: a.size });
    else {
      const inner = zip.getEntry(`maven/${rel}`);
      if (inner && !(await exists(dest))) {
        await ensureDir(path.dirname(dest));
        await fsp.writeFile(dest, inner.getData());
      }
    }
  }
  await downloadAll(items, { signal: opts.signal, onProgress: opts.onProgress, verify: opts.verify });

  // Données des processors
  const tmp = path.join(P.cache, 'forge-tmp', `${kind}-${version}`);
  await ensureDir(tmp);
  const libPath = (coord: string) => path.join(P.libraries, mavenPath(coord));
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries<any>(profile.data || {})) {
    const val: string = v.client;
    if (val === undefined) continue;
    if (val.startsWith('[') && val.endsWith(']')) {
      data[k] = libPath(val.slice(1, -1));
      relLib(data[k]);
    } else if (val.startsWith("'") && val.endsWith("'")) data[k] = val.slice(1, -1);
    else if (val.startsWith('/')) {
      const e = zip.getEntry(val.slice(1));
      const out = path.join(tmp, val.slice(1));
      await ensureDir(path.dirname(out));
      if (e) await fsp.writeFile(out, e.getData());
      data[k] = out;
    } else data[k] = val;
  }
  Object.assign(data, {
    SIDE: 'client',
    MINECRAFT_JAR: versionJarPath(mc),
    MINECRAFT_VERSION: mc,
    ROOT: P.meta,
    INSTALLER: installer,
    LIBRARY_DIR: P.libraries,
  });
  const sub = (a: string) => {
    if (a.startsWith('[') && a.endsWith(']')) return libPath(a.slice(1, -1));
    return a.replace(/\{([A-Z_0-9]+)\}/g, (m, k) => (k in data ? data[k] : m));
  };

  const processors = (profile.processors || []).filter((p: any) => !p.sides || p.sides.includes('client'));
  let i = 0;
  for (const p of processors) {
    i++;
    opts.onStage?.(tr("Installation de {0} ({1}/{2})", label, i, processors.length));
    if (opts.signal?.aborted) throw new Error(tr("Opération annulée"));
    // Sorties déjà présentes et valides : on saute le processor.
    if (p.outputs && Object.keys(p.outputs).length) {
      let ok = true;
      for (const [k, v] of Object.entries<string>(p.outputs)) {
        const file = sub(k);
        const expected = sub(v).replace(/'/g, '');
        if (!(await exists(file)) || (await sha1File(file)) !== expected) {
          ok = false;
          break;
        }
      }
      if (ok) continue;
    }
    const jar = libPath(p.jar);
    const mainClass = readManifestMainClass(jar);
    const cp = [jar, ...(p.classpath || []).map(libPath)].join(path.delimiter);
    const args = (p.args || []).map(sub);
    await runJava(java, ['-cp', cp, mainClass, ...args], tmp, opts.signal);
    if (p.outputs) {
      for (const [k, v] of Object.entries<string>(p.outputs)) {
        const file = sub(k);
        const expected = sub(v).replace(/'/g, '');
        if (!(await exists(file))) throw new Error(tr("Fichier attendu non généré : {0}", path.basename(file)));
        if ((await sha1File(file)) !== expected) throw new Error(tr("Somme de contrôle invalide après patch : {0}", path.basename(file)));
      }
    }
  }

  for (const p of processors) for (const k of Object.keys(p.outputs || {})) relLib(sub(k));
  vjson.inheritsFrom = vjson.inheritsFrom || mc;
  await writeJson(versionJsonPath(vjson.id), vjson);
  await writeJson(marker, { id: vjson.id, at: Date.now(), files: [...installed].sort() });
  await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  return vjson.id;
}
