import os from 'node:os';
import path from 'node:path';
import type { McVersion } from '../../shared/types';
import { cachedJson, getJson } from '../net';
import { P, exists, libKey, readJson, writeJson } from '../util';

import { tr } from '../i18n';
export const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

export interface Rule {
  action: 'allow' | 'disallow';
  os?: { name?: string; arch?: string; version?: string };
  features?: Record<string, boolean>;
}

export interface Library {
  name: string;
  url?: string;
  sha1?: string;
  size?: number;
  rules?: Rule[];
  natives?: Record<string, string>;
  extract?: { exclude?: string[] };
  downloads?: {
    artifact?: { path?: string; url: string; sha1?: string; size?: number };
    classifiers?: Record<string, { path?: string; url: string; sha1?: string; size?: number }>;
  };
  /** Ajouté par certains formats Forge anciens */
  clientreq?: boolean;
  serverreq?: boolean;
}

export type Argument = string | { rules?: Rule[]; value: string | string[] };

export interface VersionJson {
  id: string;
  inheritsFrom?: string;
  jar?: string;
  type?: string;
  mainClass: string;
  minecraftArguments?: string;
  arguments?: { game?: Argument[]; jvm?: Argument[] };
  libraries: Library[];
  assetIndex?: { id: string; url: string; sha1?: string; size?: number; totalSize?: number };
  assets?: string;
  downloads?: Record<string, { url: string; sha1?: string; size?: number }>;
  javaVersion?: { component: string; majorVersion: number };
  logging?: { client?: { argument: string; file: { id: string; url: string; sha1?: string; size?: number }; type?: string } };
  releaseTime?: string;
  complianceLevel?: number;
}

// ------------------------------------------------------------ règles

export const OS_NAME = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
export const ARCH = process.arch; // 'x64' | 'arm64' | 'ia32'

export function rulesAllow(rules: Rule[] | undefined, features: Record<string, boolean> = {}): boolean {
  if (!rules || rules.length === 0) return true;
  let allowed = false;
  for (const r of rules) {
    let match = true;
    if (r.os) {
      if (r.os.name && r.os.name !== OS_NAME) match = false;
      if (r.os.arch) {
        const a = r.os.arch;
        if (a === 'x86' && ARCH !== 'ia32') match = false;
        if (a === 'x64' && ARCH !== 'x64') match = false;
        if (a === 'arm64' && ARCH !== 'arm64') match = false;
      }
      if (r.os.version) {
        try {
          if (!new RegExp(r.os.version).test(os.release())) match = false;
        } catch {
          /* regex invalide : ignorée */
        }
      }
    }
    if (r.features) {
      for (const [k, v] of Object.entries(r.features)) {
        if (!!features[k] !== v) match = false;
      }
    }
    if (match) allowed = r.action === 'allow';
  }
  return allowed;
}

/** Classifieur natif "natives-windows[-arm64|-x86]" adapté à l'architecture courante. */
export function nativeClassifierSuffix(): string {
  if (OS_NAME === 'windows') return ARCH === 'arm64' ? 'natives-windows-arm64' : ARCH === 'ia32' ? 'natives-windows-x86' : 'natives-windows';
  if (OS_NAME === 'osx') return ARCH === 'arm64' ? 'natives-macos-arm64' : 'natives-macos';
  return ARCH === 'arm64' ? 'natives-linux-arm64' : 'natives-linux';
}

/**
 * Pour le format récent (1.19+), les natives sont des bibliothèques dont le nom finit par
 * ":natives-<os>[-arch]". On ne garde que celle de l'architecture courante.
 */
export function isForeignNative(name: string): boolean {
  const cls = name.split('@')[0].split(':')[3];
  if (!cls || !cls.startsWith('natives-')) return false;
  if (!cls.startsWith(`natives-${OS_NAME === 'osx' ? 'mac' : OS_NAME}`)) return true;
  return cls !== nativeClassifierSuffix() && !(OS_NAME === 'osx' && cls === 'natives-osx');
}

// ------------------------------------------------------------ manifeste

export interface Manifest {
  latest: { release: string; snapshot: string };
  versions: McVersion[];
}

export async function getManifest(force = false): Promise<Manifest> {
  return cachedJson<Manifest>(MANIFEST_URL, force ? 0 : 10 * 60 * 1000);
}

export function versionJsonPath(id: string) {
  return path.join(P.versions, id, `${id}.json`);
}
export function versionJarPath(id: string) {
  return path.join(P.versions, id, `${id}.jar`);
}

/** Télécharge (si besoin) le JSON d'une version vanilla. */
export async function ensureVanillaJson(id: string): Promise<VersionJson> {
  const file = versionJsonPath(id);
  if (await exists(file)) {
    try {
      return await readJson<VersionJson>(file);
    } catch {
      /* corrompu : on retélécharge */
    }
  }
  let manifest = await getManifest();
  let entry = manifest.versions.find((v) => v.id === id);
  if (!entry) {
    manifest = await getManifest(true);
    entry = manifest.versions.find((v) => v.id === id);
  }
  if (!entry) throw new Error(tr("Version Minecraft inconnue : {0}", id));
  const json = await getJson<VersionJson>(entry.url);
  await writeJson(file, json, false);
  return json;
}

/** Résout l'héritage (inheritsFrom) : fusionne une version de loader avec sa version vanilla parente. */
export async function resolveVersion(id: string): Promise<{ json: VersionJson; chain: string[] }> {
  const chain: string[] = [];
  const jsons: VersionJson[] = [];
  let cur: string | undefined = id;
  while (cur) {
    if (chain.includes(cur)) throw new Error(tr("Héritage circulaire dans {0}", id));
    chain.push(cur);
    let j: VersionJson;
    if (await exists(versionJsonPath(cur))) j = await readJson<VersionJson>(versionJsonPath(cur));
    else j = await ensureVanillaJson(cur);
    jsons.push(j);
    cur = j.inheritsFrom;
  }
  // Fusion depuis la racine (vanilla) vers l'enfant
  let merged: VersionJson = JSON.parse(JSON.stringify(jsons[jsons.length - 1]));
  for (let i = jsons.length - 2; i >= 0; i--) {
    const child = jsons[i];
    const parentLibs = merged.libraries || [];
    // Forge 1.7.2 répète des bibliothèques du jeu par leur seul nom : l'entrée complète du jeu (système, natives) est gardée
    const childLibs = (child.libraries || []).filter((l) => Object.keys(l).length > 1 || !parentLibs.some((p) => p.name === l.name));
    const childKeys = new Set(childLibs.map((l) => libKey(l.name)));
    merged = {
      ...merged,
      ...child,
      libraries: [...childLibs, ...parentLibs.filter((l) => !childKeys.has(libKey(l.name)))],
      arguments: {
        game: [...(merged.arguments?.game || []), ...(child.arguments?.game || [])],
        jvm: [...(merged.arguments?.jvm || []), ...(child.arguments?.jvm || [])],
      },
      assetIndex: child.assetIndex || merged.assetIndex,
      assets: child.assets || merged.assets,
      downloads: child.downloads || merged.downloads,
      javaVersion: child.javaVersion || merged.javaVersion,
      logging: child.logging || merged.logging,
      minecraftArguments: child.minecraftArguments || merged.minecraftArguments,
    };
    if (!child.arguments && !merged.arguments?.game?.length && !merged.arguments?.jvm?.length) delete merged.arguments;
  }
  merged.id = id;
  delete merged.inheritsFrom;
  return { json: merged, chain };
}
