import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { JavaInstall } from '../../shared/types';
import { cachedJson, getJson } from '../net';
import { P, ensureDir, exists, readJson, writeJson } from '../util';
import { downloadAll, type DlItem, type DlProgress } from './downloader';

import { tr } from '../i18n';
const RUNTIME_INDEX =
  'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';

function platformKey() {
  if (process.platform === 'win32') return process.arch === 'arm64' ? 'windows-arm64' : process.arch === 'ia32' ? 'windows-x86' : 'windows-x64';
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'mac-os-arm64' : 'mac-os';
  return process.arch === 'ia32' ? 'linux-i386' : 'linux';
}

export const COMPONENT_MAJOR: Record<string, number> = {
  'jre-legacy': 8,
  'java-runtime-alpha': 16,
  'java-runtime-beta': 17,
  'java-runtime-gamma': 17,
  'java-runtime-gamma-snapshot': 17,
  'java-runtime-delta': 21,
  'java-runtime-epsilon': 25,
};

export function javaExe(home: string, console = false) {
  if (process.platform === 'win32') return path.join(home, 'bin', console ? 'java.exe' : 'javaw.exe');
  return path.join(home, 'bin', 'java');
}

export function runtimeDir(component: string) {
  return path.join(P.runtimes, component);
}

/**
 * Installe (ou vérifie) un runtime Java officiel distribué par Mojang, identique à celui
 * du launcher officiel. Renvoie le dossier JAVA_HOME.
 */
export async function ensureRuntime(
  component: string,
  opts: { signal?: AbortSignal; onProgress?: (p: DlProgress) => void; verify?: 'size' | 'hash' } = {},
): Promise<string> {
  const dir = runtimeDir(component);
  const marker = path.join(dir, '.lithavo-runtime.json');
  const index = await cachedJson<any>(RUNTIME_INDEX, 6 * 3600 * 1000);
  let entries = index?.[platformKey()]?.[component];
  if ((!entries || !entries.length) && platformKey() === 'windows-arm64') entries = index?.['windows-x64']?.[component];
  if (!entries || !entries.length) {
    throw new Error(tr("Le runtime Java \"{0}\" n'est pas disponible pour {1}.", component, platformKey()));
  }
  const entry = entries[0];
  const m = await readJson<any>(marker, null);
  if (m && m.sha1 === entry.manifest.sha1 && opts.verify !== 'hash' && (await exists(javaExe(dir)))) return dir;

  const manifest = await getJson<any>(entry.manifest.url);
  const items: DlItem[] = [];
  const dirs: string[] = [];
  for (const [rel, f] of Object.entries<any>(manifest.files)) {
    const target = path.join(dir, rel);
    if (f.type === 'directory') dirs.push(target);
    else if (f.type === 'file' && f.downloads?.raw) {
      items.push({ url: f.downloads.raw.url, path: target, sha1: f.downloads.raw.sha1, size: f.downloads.raw.size });
    }
  }
  for (const d of dirs) await ensureDir(d);
  await downloadAll(items, { signal: opts.signal, onProgress: opts.onProgress, verify: opts.verify });
  await writeJson(marker, { sha1: entry.manifest.sha1, version: entry.version?.name, component });
  return dir;
}

export async function runtimeVersion(component: string): Promise<string | null> {
  const m = await readJson<any>(path.join(runtimeDir(component), '.lithavo-runtime.json'), null);
  return m?.version || null;
}

// ------------------------------------------------------------ détection

export function parseMajor(version: string): number {
  const v = version.replace(/^"|"$/g, '');
  if (v.startsWith('1.')) return parseInt(v.split('.')[1], 10);
  return parseInt(v.split(/[.+_-]/)[0], 10);
}

async function probeHome(home: string, source: string): Promise<JavaInstall | null> {
  const exe = javaExe(home);
  if (!(await exists(exe))) return null;
  let version = '';
  let vendor: string | undefined;
  let arch: string | undefined;
  try {
    const release = await fsp.readFile(path.join(home, 'release'), 'utf8');
    version = /JAVA_VERSION="([^"]+)"/.exec(release)?.[1] || '';
    vendor = /IMPLEMENTOR="([^"]+)"/.exec(release)?.[1];
    arch = /OS_ARCH="([^"]+)"/.exec(release)?.[1];
  } catch {
    /* pas de fichier release */
  }
  if (!version) {
    version = await new Promise<string>((resolve) => {
      let out = '';
      try {
        const p = spawn(javaExe(home, true), ['-version'], { windowsHide: true });
        p.stderr.on('data', (d) => (out += d));
        p.stdout.on('data', (d) => (out += d));
        p.on('close', () => resolve(/version "([^"]+)"/.exec(out)?.[1] || ''));
        p.on('error', () => resolve(''));
        setTimeout(() => {
          p.kill();
          resolve('');
        }, 5000);
      } catch {
        resolve('');
      }
    });
  }
  if (!version) return null;
  return { path: exe, version, major: parseMajor(version), vendor, arch, source, managed: home.startsWith(P.runtimes) };
}

async function listSubdirs(dir: string): Promise<string[]> {
  try {
    return (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

/** Recherche les installations Java : runtimes gérés, JAVA_HOME, PATH, dossiers usuels. */
export async function detectJava(): Promise<JavaInstall[]> {
  const candidates = new Map<string, string>();
  const add = (home: string, source: string) => {
    const key = path.resolve(home).toLowerCase();
    if (!candidates.has(key)) candidates.set(key, source);
  };
  for (const d of await listSubdirs(P.runtimes)) add(d, 'Runtime Lithavo');
  if (process.env.JAVA_HOME) add(process.env.JAVA_HOME, 'JAVA_HOME');
  for (const p of (process.env.PATH || '').split(path.delimiter)) {
    if (/java|jdk|jre/i.test(p) && /bin[\\/]?$/i.test(p)) add(path.dirname(p), 'PATH');
  }
  if (process.platform === 'win32') {
    const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432].filter(Boolean) as string[];
    const vendors = ['Java', 'Eclipse Adoptium', 'Eclipse Foundation', 'AdoptOpenJDK', 'Zulu', 'Microsoft', 'BellSoft', 'Amazon Corretto', 'Semeru', 'Oracle'];
    for (const base of pf) for (const v of vendors) for (const d of await listSubdirs(path.join(base, v))) add(d, v);
    const local = process.env.LOCALAPPDATA || '';
    const appdata = process.env.APPDATA || '';
    // Runtimes du launcher officiel et d'autres launchers
    const official = [
      path.join(local, 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe', 'LocalCache', 'Local', 'runtime'),
      path.join(appdata, '.minecraft', 'runtime'),
      path.join(process.env['ProgramFiles(x86)'] || '', 'Minecraft Launcher', 'runtime'),
    ];
    for (const o of official) {
      for (const comp of await listSubdirs(o)) {
        for (const plat of await listSubdirs(comp)) add(path.join(plat, path.basename(comp)), 'Launcher officiel');
      }
    }
    for (const d of await listSubdirs(path.join(appdata, 'PrismLauncher', 'java'))) add(d, 'Prism Launcher');
    for (const d of await listSubdirs(path.join(process.env.USERPROFILE || '', '.jdks'))) add(d, 'IntelliJ');
  } else {
    for (const d of await listSubdirs('/usr/lib/jvm')) add(d, tr("Système"));
    for (const d of await listSubdirs('/Library/Java/JavaVirtualMachines')) add(path.join(d, 'Contents', 'Home'), tr("Système"));
  }
  const results = await Promise.all([...candidates].map(([home, src]) => probeHome(home, src).catch(() => null)));
  const seen = new Set<string>();
  return results
    .filter((r): r is JavaInstall => !!r)
    .filter((r) => (seen.has(r.path.toLowerCase()) ? false : (seen.add(r.path.toLowerCase()), true)))
    .sort((a, b) => b.major - a.major);
}

/** Vérifie un chemin Java choisi par l'utilisateur. */
export async function probeJavaPath(exe: string): Promise<JavaInstall | null> {
  const home = path.dirname(path.dirname(exe));
  return probeHome(home, tr("Personnalisé"));
}
