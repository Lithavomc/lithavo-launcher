// Analyse de sécurité des mods et du PC : indicateurs publics du malware « fractureiser » (2023),
// tels que documentés par l'enquête communautaire :
// https://github.com/fractureiser-investigation/fractureiser (docs/tech.md et docs/users.md).
// Seuls des indicateurs documentés sont utilisés ; aucune heuristique ne qualifie un mod de
// « malveillant » sans l'un d'eux. Les éléments simplement inhabituels sont signalés comme tels.
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { P, readJson, writeJson } from '../util';
import { BufferZip, ZipReader, readEntryAsync } from './zipread';

import { tr } from '../i18n';
export type ThreatLevel = 'critical' | 'warning';
export interface Finding {
  level: ThreatLevel;
  title: string;
  detail: string;
  /** Fichier ou élément concerné */
  target: string;
}

const SCAN_VERSION = 1;

/** Empreintes publiées (tableau « affected mods » et fichiers des étapes 1 à 3). */
const KNOWN_HASHES = (): Record<string, string> => ({
  '33677ca0e4c565b1f34baa74a79c09a3b690bf41': tr("Skyblock Core (version infectée)"),
  '2db855a7f40c015f8c9ca7cbab69e1f1aafa210b': tr("Dungeonz (version infectée)"),
  '284a4449e58868036b2bafdfb5a210fd0480ef4a': tr("Haven Elytra (version infectée)"),
  '0c6576bdc6d1b92d581c18f3a150905ad97fa080': tr("Vault Integrations (version infectée)"),
  c55c3e9d6a4355f36b0710ab189d5131a290df26: tr("AutoBroadcast (version infectée)"),
  '32536577d5bb074abd493ad98dc12ccc86f30172': tr("Museum Curator Advanced (version infectée)"),
  // Publiée dans la colonne SHA-1 mais de longueur SHA-256
  '1d1aaccdc13244e980c0c024610ecc77ea2674a33a52129edf1bb4ce3b2cc2fc': tr("Floating Damage (version infectée)"),
  a4b6385d1140c111549d95eab25cb51922eefba2: tr("Display Entity Editor (version infectée)"),
  dc43c4685c3f47808ac207d1667cc1eb915b2d82: tr("fractureiser, étape 1 (dl.jar)"),
  '52d08736543a240b0cbbbf2da03691ae525bb119': tr("fractureiser, étape 2 (lib.jar / libWebGL64.jar)"),
  '6ec85c8112c25abe4a71998eb32480d266408863': tr("fractureiser, étape 2 (première version)"),
  c2d0c87a1fe99e3c44a52c48d8bcf65a67b3e9a5: tr("fractureiser, étape 3 (client.jar)"),
  e299bf5a025f5c3fff45d017c3c2f467fa599915: tr("fractureiser, étape 3 (client.jar)"),
});

/** Serveurs de commande documentés. */
const IOC_HOSTS = ['85.217.144.130', '107.189.3.101', '95.214.27.172', 'files-8ie.pages.dev', 'skyrage.de', 'v2202209151437200088'];
const IOC_BUFS = IOC_HOSTS.map((h) => Buffer.from(h, 'latin1'));
const NEWARRAY_BYTE = Buffer.from([0xbc, 0x08]);
const EXEC_RE = /\.(exe|bat|cmd|ps1|vbs|scr|msi)$/i;

export function knownHash(sha1: string, sha256: string): string | null {
  return KNOWN_HASHES()[sha1.toLowerCase()] || KNOWN_HASHES()[sha256.toLowerCase()] || null;
}

/**
 * Chaînes construites octet par octet dans le bytecode (« new String(new byte[]{...}) ») :
 * motif dup · indice · valeur · bastore répété. C'est ainsi que l'étape 0 cache ses chaînes.
 */
export function byteArrayStrings(code: Buffer): string[] {
  const out: string[] = [];
  let run: number[] = [];
  let lastEnd = -1;
  const flush = () => {
    if (run.length >= 4) out.push(Buffer.from(run).toString('latin1'));
    run = [];
  };
  for (let i = 0; i < code.length - 4; i++) {
    if (code[i] !== 0x59) continue; // dup
    let p = i + 1;
    const ix = code[p];
    if (ix >= 0x03 && ix <= 0x08) p += 1; // iconst_0..5
    else if (ix === 0x10) p += 2; // bipush
    else if (ix === 0x11) p += 3; // sipush
    else continue;
    let value: number;
    const vo = code[p];
    if (vo === 0x10) {
      value = code[p + 1];
      p += 2;
    } else if (vo >= 0x02 && vo <= 0x08) {
      value = (vo - 0x03) & 0xff;
      p += 1;
    } else continue;
    if (code[p] !== 0x54) continue; // bastore
    if (i !== lastEnd) flush();
    run.push(value);
    lastEnd = p + 1;
    i = p;
  }
  flush();
  return out;
}

/** Analyse d'une classe : renvoie la raison si un indicateur est trouvé. */
export function scanClass(data: Buffer): string | null {
  for (let k = 0; k < IOC_BUFS.length; k++) if (data.indexOf(IOC_BUFS[k]) >= 0) return tr("adresse du serveur de commande « {0} »", IOC_HOSTS[k]);
  if (data.indexOf(NEWARRAY_BYTE) < 0) return null;
  const strs = byteArrayStrings(data);
  if (!strs.length) return null;
  for (const s of strs) for (const h of IOC_HOSTS) if (s.includes(h)) return tr("adresse « {0} » dissimulée dans le code", h);
  // Le chargeur de l'étape 0 : « java.net.URLClassLoader » et « Utility » construits octet par octet
  if (strs.some((s) => s.includes('java.net.URLClassLoader')) && strs.some((s) => s === 'Utility')) return tr("chargeur de code distant dissimulé (signature de l’étape 0)");
  return null;
}

async function hashes(file: string) {
  const h1 = crypto.createHash('sha1');
  const h256 = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const s = fs.createReadStream(file, { highWaterMark: 1 << 20 });
    s.on('data', (d) => {
      h1.update(d);
      h256.update(d);
    });
    s.on('end', () => resolve());
    s.on('error', reject);
  });
  return { sha1: h1.digest('hex'), sha256: h256.digest('hex') };
}

interface JarResult {
  findings: { level: ThreatLevel; title: string; detail: string }[];
  classes: number;
}

type ZipLike = { names(): string[]; read(n: string): Promise<Buffer | null> };

async function scanZip(z: ZipLike, label: string, depth: number, res: JarResult) {
  for (const name of z.names()) {
    if (name.endsWith('.class')) {
      const data = await z.read(name).catch(() => null);
      if (!data) continue;
      res.classes++;
      const why = scanClass(data);
      if (why)
        res.findings.push({ level: 'critical', title: tr("Code malveillant connu (fractureiser)"), detail: `${label}${name} : ${why}.` });
    } else if (depth === 0 && /\.jar$/i.test(name) && /^META-INF\/(jars|jarjar)\//.test(name)) {
      const buf = await z.read(name).catch(() => null);
      if (!buf) continue;
      try {
        await scanZip(new BufferZip(buf), `${label}${name} → `, depth + 1, res);
      } catch {
        /* jar imbriqué illisible */
      }
    } else if (EXEC_RE.test(name)) {
      res.findings.push({
        level: 'warning',
        title: tr("Programme Windows inclus"),
        detail: tr("{0}{1} : inhabituel pour un mod, sans être forcément dangereux. Vérifiez que le mod provient d’une source fiable.", label, name),
      });
    }
  }
}

export async function scanJar(file: string): Promise<JarResult & { sha1: string }> {
  const { sha1, sha256 } = await hashes(file);
  const res: JarResult = { findings: [], classes: 0 };
  const known = knownHash(sha1, sha256);
  if (known) res.findings.push({ level: 'critical', title: tr("Fichier malveillant connu"), detail: tr("Empreinte identique à : {0}.", known) });
  const z = await ZipReader.open(file);
  try {
    await scanZip({ names: () => z.names(), read: (n) => readEntryAsync(z, n) }, '', 0, res);
  } finally {
    await z.close();
  }
  return { ...res, sha1 };
}

// ------------------------------------------------------------------ cache global (par empreinte)

interface CacheFile {
  version: number;
  byFile: Record<string, { size: number; mtime: number; sha1: string }>;
  bySha1: Record<string, { findings: JarResult['findings']; classes: number }>;
}
const cachePath = () => path.join(P.root, 'cache', 'security-scan.json');
let cache: CacheFile | null = null;
let dirty = false;

async function loadCache(): Promise<CacheFile> {
  if (cache) return cache;
  const c = await readJson<CacheFile>(cachePath()).catch(() => null);
  cache = c && c.version === SCAN_VERSION ? c : { version: SCAN_VERSION, byFile: {}, bySha1: {} };
  return cache;
}

export async function saveScanCache() {
  if (cache && dirty) {
    dirty = false;
    await writeJson(cachePath(), cache).catch(() => {});
  }
}

/** Analyse (ou résultat en cache) d'un jar. */
export async function scanJarCached(file: string): Promise<JarResult & { cached: boolean }> {
  const c = await loadCache();
  const st = await fsp.stat(file);
  const f = c.byFile[file];
  if (f && f.size === st.size && f.mtime === st.mtimeMs && c.bySha1[f.sha1]) return { ...c.bySha1[f.sha1], cached: true };
  const r = await scanJar(file);
  c.byFile[file] = { size: st.size, mtime: st.mtimeMs, sha1: r.sha1 };
  c.bySha1[r.sha1] = { findings: r.findings, classes: r.classes };
  dirty = true;
  return { findings: r.findings, classes: r.classes, cached: false };
}

/** Analyse d'une liste de jars (4 en parallèle). */
export async function scanJars(files: string[], onProgress?: (done: number, total: number, file: string) => void, signal?: AbortSignal) {
  const out: Finding[] = [];
  let done = 0;
  let classes = 0;
  const queue = [...files];
  await Promise.all(
    Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let f = queue.shift(); f !== undefined; f = queue.shift()) {
        if (signal?.aborted) return;
        try {
          const r = await scanJarCached(f);
          classes += r.classes;
          for (const x of r.findings) out.push({ ...x, target: f });
        } catch {
          /* archive illisible : ignorée */
        }
        onProgress?.(++done, files.length, f);
      }
    }),
  );
  await saveScanCache();
  return { findings: out, classes };
}

// ------------------------------------------------------------------ analyse du PC (Windows)

function run(cmd: string, args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 10_000 }, (err, stdout) => resolve({ code: err ? ((err as any).code ?? 1) : 0, out: String(stdout || '') }));
  });
}

async function describeFile(p: string) {
  const st = await fsp.stat(p).catch(() => null);
  if (!st?.isFile()) return '';
  const { sha1, sha256 } = await hashes(p).catch(() => ({ sha1: '', sha256: '' }));
  const k = sha1 ? knownHash(sha1, sha256) : null;
  return k ? tr(" Empreinte identique à : {0}.", k) : '';
}

/** Recherche des traces d'infection documentées (étapes 1 à 3) sur ce PC. Lecture seule. */
export async function scanSystem(): Promise<Finding[]> {
  const out: Finding[] = [];
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    // Dossier « Microsoft Edge » avec une espace (le vrai s'appelle MicrosoftEdge ou Microsoft\Edge)
    const edge = path.join(local, 'Microsoft Edge');
    const edgeSt = await fsp.stat(edge).catch(() => null);
    if (edgeSt?.isDirectory()) {
      const files = await fsp.readdir(edge).catch(() => [] as string[]);
      let extra = '';
      for (const f of files) if (/\.jar$/i.test(f)) extra += await describeFile(path.join(edge, f));
      out.push({
        level: 'critical',
        title: tr("Trace d’infection fractureiser"),
        target: edge,
        detail: tr("Dossier « Microsoft Edge » (avec une espace) dans AppData\\Local, indicateur documenté de l’étape 2{0}.{1}", files.length ? tr(" ; contenu : {0}", files.slice(0, 8).join(', ')) : '', extra),
      });
    }
    const vmCore = path.join(roaming, '..', 'LocalLow', 'Microsoft', 'Internet Explorer', 'DOMStore', 'microsoft-vm-core');
    if (await fsp.stat(vmCore).catch(() => null))
      out.push({ level: 'critical', title: tr("Trace d’infection fractureiser"), target: path.resolve(vmCore), detail: tr("Fichier de persistance documenté de l’étape 3b.") + (await describeFile(vmCore)) });
    const task = await run('schtasks', ['/query', '/tn', 'MicrosoftEdgeUpdateTaskMachineVM']);
    if (task.code === 0)
      out.push({ level: 'critical', title: tr("Trace d’infection fractureiser"), target: tr("Planificateur de tâches : MicrosoftEdgeUpdateTaskMachineVM"), detail: tr("Tâche planifiée de persistance documentée (étape 3b).") });
    const reg = await run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run']);
    for (const line of reg.out.split(/\r?\n/)) {
      if (/libWebGL64|\\AppData\\Local\\Microsoft Edge\\/i.test(line))
        out.push({ level: 'critical', title: tr("Trace d’infection fractureiser"), target: tr("Registre : HKCU\\…\\CurrentVersion\\Run"), detail: tr("Lancement automatique suspect : {0}", line.trim().slice(0, 200)) });
    }
    const startup = path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    for (const f of await fsp.readdir(startup).catch(() => [] as string[])) {
      const p = path.join(startup, f);
      if (/\.jar$/i.test(f)) {
        out.push({ level: 'critical', title: tr("Programme Java au démarrage de Windows"), target: p, detail: tr("L’étape 1 de fractureiser s’installe dans le dossier Démarrage ; un fichier .jar à cet endroit est très inhabituel.") + (await describeFile(p)) });
      } else if (/\.(bat|cmd|vbs|ps1)$/i.test(f)) {
        const text = await fsp.readFile(p, 'latin1').catch(() => '');
        if (/libWebGL64|lib\.jar|Microsoft Edge\\/i.test(text))
          out.push({ level: 'critical', title: tr("Trace d’infection fractureiser"), target: p, detail: tr("Script de démarrage qui lance un fichier de l’étape 2.") });
      }
    }
  } else {
    for (const p of ['/etc/systemd/system/systemd-utility.service', path.join(os.homedir(), '.config/systemd/user/systemd-utility.service'), path.join(os.homedir(), '.config/.data/lib.jar'), '/etc/systemd/system/vmd-gnu.service', '/bin/vmd-gnu']) {
      if (await fsp.stat(p).catch(() => null)) out.push({ level: 'critical', title: tr("Trace d’infection fractureiser"), target: p, detail: tr("Fichier documenté des étapes 1 à 3.") + (await describeFile(p)) });
    }
  }
  return out;
}
