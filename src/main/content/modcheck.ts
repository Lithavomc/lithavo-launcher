// Vérification des mods avant lancement : doublons, mauvais loader, mauvaise version de Minecraft,
// dépendances manquantes ou trop anciennes, incompatibilités déclarées, version du loader, et
// analyse de sécurité (indicateurs fractureiser). Lit uniquement les métadonnées des jars.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import type { InstanceConfig, ModCheckIssue, ModCheckReport } from '../../shared/types';
import { gameDirOf, getConfig } from '../instances';
import { BufferZip, ZipReader } from './zipread';
import { isReleaseVersion, satisfiesFabric, satisfiesMaven } from './versionrange';
import { scanJars } from './security';

import { tr } from '../i18n';
type Kind = 'fabric' | 'quilt' | 'forge' | 'neoforge' | 'legacy';
interface Dep {
  id: string;
  spec: string | string[];
  format: 'fabric' | 'maven';
}
export interface ModInfo {
  file: string;
  name: string;
  version?: string;
  kinds: Kind[];
  ids: string[];
  provides: string[];
  depends: Dep[];
  breaks: Dep[];
  /** Prédicats sur la version de Minecraft / du loader */
  minecraft?: Dep;
  loader?: Dep;
  /** Jar sans métadonnées de mod (bibliothèque, ressource) */
  unknown: boolean;
}

/** Identifiants fournis par le jeu ou le loader lui-même. */
const BUILTIN = new Set(['minecraft', 'java', 'fabricloader', 'fabric-loader', 'quilt_loader', 'forge', 'neoforge', 'fml', 'javafml', 'lowcodefml', 'mcp', 'quilt_base']);

type ZipLike = { has(n: string): boolean; names(): string[]; readText(n: string): Promise<string | null>; read(n: string): Promise<Buffer | null> };

const asArray = (v: any): any[] => (Array.isArray(v) ? v : v == null ? [] : [v]);

function fabricDeps(obj: any): Dep[] {
  if (!obj || typeof obj !== 'object') return [];
  return Object.entries(obj).map(([id, spec]) => ({ id, spec: Array.isArray(spec) ? spec.map(String) : String(spec ?? '*'), format: 'fabric' as const }));
}

function quiltDeps(list: any): Dep[] {
  const out: Dep[] = [];
  for (const d of asArray(list)) {
    if (typeof d === 'string') out.push({ id: d.split(':').pop()!, spec: '*', format: 'fabric' });
    else if (d && typeof d === 'object' && typeof d.id === 'string' && !d.optional && !d.unless) {
      const v = d.versions;
      const spec = typeof v === 'string' ? v : Array.isArray(v) ? v.map(String) : '*';
      out.push({ id: d.id.split(':').pop()!, spec, format: 'fabric' });
    }
  }
  return out;
}

/** Identifiants fournis par les jars imbriqués (Fabric « jars », Forge « jarjar »). */
async function nestedIds(z: ZipLike, depth: number): Promise<string[]> {
  if (depth > 1) return [];
  const ids: string[] = [];
  const nested = z.names().filter((n) => /^META-INF\/(jars|jarjar)\/.+\.jar$/i.test(n));
  for (const n of nested) {
    const buf = await z.read(n).catch(() => null);
    if (!buf) continue;
    try {
      const info = await readMeta(new BufferZip(buf), n, depth + 1);
      ids.push(...info.ids, ...info.provides);
    } catch {
      /* ignoré */
    }
  }
  return ids;
}

async function readMeta(z: ZipLike, file: string, depth = 0): Promise<ModInfo> {
  const info: ModInfo = { file, name: path.basename(file), kinds: [], ids: [], provides: [], depends: [], breaks: [], unknown: true };
  const fabric = await z.readText('fabric.mod.json');
  if (fabric) {
    try {
      const j = JSON.parse(fabric.replace(/[\u0000-\u001f]+/g, ' '));
      info.kinds.push('fabric');
      if (typeof j.id === 'string') info.ids.push(j.id);
      info.name = j.name || j.id || info.name;
      info.version = j.version;
      info.provides.push(...asArray(j.provides).filter((x) => typeof x === 'string'));
      for (const d of fabricDeps(j.depends)) {
        if (d.id === 'minecraft') info.minecraft = d;
        else if (d.id === 'fabricloader' || d.id === 'fabric-loader') info.loader = d;
        else info.depends.push(d);
      }
      info.breaks.push(...fabricDeps(j.breaks));
    } catch {
      /* JSON invalide */
    }
  }
  const quilt = await z.readText('quilt.mod.json');
  if (quilt) {
    try {
      const q = JSON.parse(quilt).quilt_loader || {};
      info.kinds.push('quilt');
      if (typeof q.id === 'string' && !info.ids.includes(q.id)) info.ids.push(q.id);
      info.name = info.name !== path.basename(file) ? info.name : q.metadata?.name || q.id || info.name;
      info.version ||= q.version;
      for (const p of asArray(q.provides)) info.provides.push(typeof p === 'string' ? p : p?.id);
      if (!fabric) {
        for (const d of quiltDeps(q.depends)) {
          if (d.id === 'minecraft') info.minecraft = d;
          else if (d.id === 'quilt_loader') continue;
          else info.depends.push(d);
        }
        info.breaks.push(...quiltDeps(q.breaks));
      }
    } catch {
      /* ignoré */
    }
  }
  for (const [tomlName, kind] of [
    ['META-INF/neoforge.mods.toml', 'neoforge'],
    ['META-INF/mods.toml', 'forge'],
  ] as const) {
    const t = await z.readText(tomlName);
    if (!t) continue;
    try {
      const doc: any = parseToml(t);
      info.kinds.push(kind);
      const mods = asArray(doc.mods);
      for (const m of mods) if (typeof m.modId === 'string' && !info.ids.includes(m.modId)) info.ids.push(m.modId);
      const first = mods[0] || {};
      if (info.name === path.basename(file)) info.name = first.displayName || first.modId || info.name;
      if (!info.version && typeof first.version === 'string' && !first.version.includes('${')) info.version = first.version;
      // Dépendances déclarées pour chaque mod du jar
      if (!info.depends.length && !info.minecraft) {
        for (const m of mods) {
          for (const d of asArray(doc.dependencies?.[m.modId])) {
            if (!d || typeof d.modId !== 'string') continue;
            const side = String(d.side || 'BOTH').toUpperCase();
            if (side === 'SERVER') continue;
            const type = String(d.type || '').toLowerCase();
            const required = d.mandatory === true || type === 'required';
            const dep: Dep = { id: d.modId, spec: String(d.versionRange || ''), format: 'maven' };
            if (type === 'incompatible') info.breaks.push(dep);
            else if (!required) continue;
            else if (d.modId === 'minecraft') info.minecraft = dep;
            else if (d.modId === 'forge' || d.modId === 'neoforge') info.loader ||= dep;
            else info.depends.push(dep);
          }
        }
      }
    } catch {
      /* TOML invalide */
    }
  }
  if (!info.kinds.length) {
    const mc = await z.readText('mcmod.info');
    if (mc) {
      try {
        const j = JSON.parse(mc.replace(/[\u0000-\u001f]+/g, ' '));
        const list = Array.isArray(j) ? j : asArray(j.modList);
        info.kinds.push('legacy');
        for (const m of list) if (typeof m?.modid === 'string') info.ids.push(m.modid);
        info.name = list[0]?.name || info.name;
        info.version = list[0]?.version;
      } catch {
        /* ignoré */
      }
    }
  }
  info.unknown = !info.kinds.length;
  if (!info.unknown) info.provides.push(...(await nestedIds(z, depth)));
  return info;
}

export async function readModInfo(file: string): Promise<ModInfo> {
  const z = await ZipReader.open(file);
  try {
    return await readMeta(z, file);
  } finally {
    await z.close();
  }
}

// ------------------------------------------------------------------ règles

const LOADER_NAME = (): Record<string, string> => ({ fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', legacy: tr("Forge (ancien format)") });

function specText(d: Dep) {
  const s = Array.isArray(d.spec) ? d.spec.join(' ou ') : d.spec;
  return s && s !== '*' ? s : tr("toute version");
}

function satisfies(version: string, d: Dep) {
  return d.format === 'maven' ? satisfiesMaven(version, String(d.spec)) : satisfiesFabric(version, d.spec);
}

/** Le mod peut-il être chargé par ce loader ? */
function loaderAccepts(cfg: InstanceConfig, kinds: Kind[], hasConnector: boolean): { ok: boolean; level?: 'error' | 'warning'; why?: string } {
  const has = (k: Kind) => kinds.includes(k);
  const mcNew = (() => {
    const [a, b = 0, c = 0] = cfg.gameVersion.split('.').map(Number);
    return a > 1 || b > 20 || (b === 20 && c >= 5);
  })();
  switch (cfg.loader) {
    case 'fabric':
      if (has('fabric')) return { ok: true };
      return { ok: false, level: 'error', why: has('quilt') ? tr("mod Quilt uniquement : Fabric ne peut pas le charger") : tr("mod {0} : Fabric ne peut pas le charger", LOADER_NAME()[kinds[0]]) };
    case 'quilt':
      if (has('fabric') || has('quilt')) return { ok: true };
      return { ok: false, level: 'error', why: tr("mod {0} : Quilt ne charge que les mods Quilt et Fabric", LOADER_NAME()[kinds[0]]) };
    case 'forge':
      if (has('forge')) return { ok: true };
      if (has('legacy')) {
        const legacyOk = Number(cfg.gameVersion.split('.')[1]) <= 12;
        return legacyOk ? { ok: true } : { ok: false, level: 'error', why: tr("mod pour une ancienne version de Forge (1.12 ou antérieure)") };
      }
      if ((has('fabric') || has('quilt')) && hasConnector) return { ok: true };
      return { ok: false, level: 'error', why: tr("mod {0} : Forge ne peut pas le charger", LOADER_NAME()[kinds[0]]) };
    case 'neoforge':
      if (has('neoforge')) return { ok: true };
      if (has('forge')) return mcNew ? { ok: false, level: 'warning', why: tr("mod Forge : depuis Minecraft 1.20.5, NeoForge ne charge plus les mods Forge") } : { ok: true };
      if ((has('fabric') || has('quilt')) && hasConnector) return { ok: true };
      return { ok: false, level: 'error', why: tr("mod {0} : NeoForge ne peut pas le charger", LOADER_NAME()[kinds[0]]) };
    default:
      return { ok: true };
  }
}

export function analyse(cfg: InstanceConfig, mods: ModInfo[]): ModCheckIssue[] {
  const issues: ModCheckIssue[] = [];
  if (cfg.loader === 'vanilla') {
    const real = mods.filter((m) => !m.unknown);
    if (real.length)
      issues.push({ severity: 'warning', kind: 'loader', title: tr("Mods ignorés"), detail: tr("{0} mod(s) dans le dossier mods, mais cette instance n’a pas de loader : ils ne seront pas chargés.", real.length), files: real.map((m) => m.file) });
    return issues;
  }
  const loaded = mods.filter((m) => !m.unknown);
  const hasConnector = loaded.some((m) => m.ids.includes('connector'));
  const usable: ModInfo[] = [];
  for (const m of loaded) {
    const acc = loaderAccepts(cfg, m.kinds, hasConnector);
    if (!acc.ok) issues.push({ severity: acc.level!, kind: 'loader', title: tr("{0} : mauvais loader", m.name), detail: `${acc.why}.`, files: [m.file] });
    else usable.push(m);
  }
  // Doublons (même identifiant dans deux fichiers)
  const byId = new Map<string, ModInfo[]>();
  for (const m of usable) for (const id of new Set(m.ids)) byId.set(id, [...(byId.get(id) || []), m]);
  for (const [id, list] of byId) {
    if (list.length > 1)
      issues.push({ severity: 'error', kind: 'duplicate', title: tr("{0} est installé {1} fois", list[0].name, list.length), detail: tr("Plusieurs fichiers déclarent l’identifiant « {0} » : gardez-en un seul (souvent le plus récent).", id), files: list.map((m) => m.file) });
  }
  // Ensemble des identifiants disponibles et de leurs versions
  const available = new Map<string, string | undefined>();
  for (const m of usable) {
    for (const id of m.ids) available.set(id, m.version);
    for (const id of m.provides) if (!available.has(id)) available.set(id, undefined);
  }
  // MixinExtras est livré avec les loaders eux-mêmes (Fabric Loader depuis la 0.15) : la version exacte n'est pas
  // contrôlée, le loader choisit la plus récente entre la sienne et celles des mods.
  const oldFabric = cfg.loader === 'fabric' && !!cfg.loaderVersion && !satisfies(cfg.loaderVersion, { id: 'fabricloader', spec: '>=0.15.0', format: 'fabric' });
  if (!oldFabric) available.set('mixinextras', undefined);
  const mcOk = isReleaseVersion(cfg.gameVersion);
  for (const m of usable) {
    if (m.minecraft && mcOk && !satisfies(cfg.gameVersion, m.minecraft))
      issues.push({ severity: 'error', kind: 'game-version', title: tr("{0} : prévu pour une autre version de Minecraft", m.name), detail: tr("Ce mod demande Minecraft {0} ; l’instance est en {1}.", specText(m.minecraft), cfg.gameVersion), files: [m.file] });
    const lv = cfg.loaderVersion;
    const loaderDepOk = m.loader && (cfg.loader === 'fabric' ? m.loader.id === 'fabricloader' || m.loader.id === 'fabric-loader' : m.loader.id === cfg.loader);
    if (m.loader && loaderDepOk && lv && !satisfies(lv, m.loader))
      issues.push({ severity: 'error', kind: 'loader-version', title: tr("{0} : {1} trop ancien", m.name, LOADER_NAME()[cfg.loader]), detail: tr("Ce mod demande {0} {1} ; l’instance utilise la version {2}. Changez la version du loader dans les paramètres de l’instance.", LOADER_NAME()[cfg.loader], specText(m.loader), lv), files: [m.file] });
    for (const d of m.depends) {
      if (BUILTIN.has(d.id)) continue;
      if (!available.has(d.id)) {
        issues.push({ severity: 'error', kind: 'missing-dep', title: tr("{0} : dépendance manquante", m.name), detail: tr("Ce mod a besoin de « {0} » ({1}), qui n’est pas installé.", d.id, specText(d)), files: [m.file], dependency: d.id });
        continue;
      }
      const v = available.get(d.id);
      if (v && !satisfies(v, d))
        issues.push({ severity: 'error', kind: 'dep-version', title: tr("{0} : version de « {1} » incompatible", m.name, d.id), detail: tr("Ce mod demande « {0} » {1} ; la version installée est {2}.", d.id, specText(d), v), files: [m.file], dependency: d.id });
    }
    for (const b of m.breaks) {
      if (!available.has(b.id) || BUILTIN.has(b.id)) continue;
      const v = available.get(b.id);
      if (!v || satisfies(v, b)) {
        const other = usable.find((x) => x.ids.includes(b.id));
        issues.push({ severity: 'error', kind: 'breaks', title: tr("{0} est incompatible avec {1}", m.name, other?.name || b.id), detail: tr("Le mod déclare une incompatibilité avec « {0} »{1} : retirez l’un des deux.", b.id, v ? ` ${v}` : ''), files: [m.file, ...(other ? [other.file] : [])] });
      }
    }
  }
  // Une même dépendance manquante n'est signalée qu'une fois par mod
  const seen = new Set<string>();
  return issues.filter((i) => {
    const k = `${i.kind}|${i.title}|${i.dependency || ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ------------------------------------------------------------------ point d'entrée

export async function checkInstanceMods(
  id: string,
  o: { security?: boolean; onProgress?: (detail: string, progress: number) => void; signal?: AbortSignal } = {},
): Promise<ModCheckReport> {
  const t0 = Date.now();
  const cfg = getConfig(id);
  const dir = path.join(gameDirOf(id), 'mods');
  let names: string[] = [];
  try {
    names = (await fsp.readdir(dir)).filter((n) => /\.jar(\.disabled)?$/i.test(n));
  } catch {
    /* pas de dossier mods */
  }
  const enabled = names.filter((n) => /\.jar$/i.test(n));
  const mods: ModInfo[] = [];
  for (const n of enabled) {
    try {
      mods.push(await readModInfo(path.join(dir, n)));
    } catch {
      /* archive illisible */
    }
  }
  const issues = analyse(cfg, mods);
  let scanned = 0;
  if (o.security !== false && names.length) {
    const files = names.map((n) => path.join(dir, n));
    const r = await scanJars(files, (done, total) => o.onProgress?.(tr("Analyse de sécurité des mods ({0}/{1})", done, total), done / total), o.signal);
    scanned = files.length;
    for (const f of r.findings) {
      const disabled = /\.disabled$/i.test(f.target);
      issues.unshift({
        severity: f.level === 'critical' ? 'critical' : 'warning',
        kind: f.level === 'critical' ? 'malware' : 'suspicious',
        title: `${path.basename(f.target)} : ${f.title}${disabled ? tr(" (mod désactivé)") : ''}`,
        detail: f.detail,
        files: [f.target],
      });
    }
  }
  // Chemins relatifs au dossier mods pour l'affichage
  for (const i of issues) i.files = i.files.map((f) => path.basename(f));
  const order = { critical: 0, error: 1, warning: 2 } as const;
  issues.sort((a, b) => order[a.severity] - order[b.severity]);
  return { instanceId: id, checkedAt: Date.now(), mods: enabled.length, scanned, issues, durationMs: Date.now() - t0 };
}

/** Le lancement doit-il être interrompu ? (malware ou erreur bloquante) */
export const blocking = (r: ModCheckReport) => r.issues.some((i) => i.severity === 'critical' || i.severity === 'error');
