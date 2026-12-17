// Profils de mods : ensembles nommés de mods activés / désactivés pour une instance
// (ex. « Solo complet », « Serveur PvP », « Léger »). Appliquer un profil renomme seulement
// les fichiers en .jar / .jar.disabled : rien n'est supprimé ni téléchargé.
import path from 'node:path';
import type { LocalContent, ModProfile, ModProfilesState } from '../../shared/types';
import { instanceDir } from '../instances';
import { isRunning } from '../core/game';
import { readJson, writeJson } from '../util';
import { invalidateContentCache, listContent, toggleContent } from './local';

import { tr } from '../i18n';
interface Stored {
  profiles: { name: string; created: number; updated: number; mods: Record<string, boolean> }[];
  active?: string;
}

const file = (id: string) => path.join(instanceDir(id), 'lithavo-profiles.json');
const load = (id: string) => readJson<Stored>(file(id), { profiles: [] }).catch(() => ({ profiles: [] }) as Stored);
const save = (id: string, s: Stored) => writeJson(file(id), s);

type KeySource = Pick<LocalContent, 'fileName' | 'modId' | 'project'>;

/**
 * Clés stables d'un mod, qui survivent aux mises à jour, de la plus fiable à la moins fiable :
 * identifiant déclaré dans le jar, projet Modrinth, nom de fichier sans numéro de version.
 */
export function modKeys(m: KeySource): string[] {
  const keys: string[] = [];
  if (m.modId) keys.push(`id:${m.modId}`);
  if (m.project?.id) keys.push(`mr:${m.project.id}`);
  const base = m.fileName.replace(/\.disabled$/i, '').replace(/\.jar$/i, '');
  // « sodium-fabric-0.6.0+mc1.21.1 » → « sodium-fabric »
  const stem = base.replace(/[-_+]v?\d.*$/i, '') || base;
  keys.push(`file:${stem.toLowerCase()}`);
  return keys;
}
export const modKey = (m: KeySource) => modKeys(m)[0];

/** État voulu par le profil pour ce mod (undefined : mod inconnu du profil). */
function wanted(mods: Record<string, boolean>, m: KeySource): boolean | undefined {
  for (const k of modKeys(m)) if (k in mods) return mods[k];
  return undefined;
}

/** Mods activés dans le profil mais absents du dossier. */
function missingCount(p: Record<string, boolean>, mods: KeySource[]) {
  const present = new Set(mods.flatMap(modKeys));
  return Object.keys(p).filter((k) => p[k] && !present.has(k)).length;
}

function describe(p: Stored['profiles'][number], mods: LocalContent[], active?: string): ModProfile {
  let differs = 0;
  let unknown = 0;
  for (const m of mods) {
    const want = wanted(p.mods, m);
    if (want === undefined) unknown++;
    else if (want !== m.enabled) differs++;
  }
  return {
    name: p.name,
    created: p.created,
    updated: p.updated,
    enabled: Object.values(p.mods).filter(Boolean).length,
    total: Object.keys(p.mods).length,
    matches: differs === 0 && unknown === 0,
    differs,
    unknown,
    missing: missingCount(p.mods, mods),
    active: p.name === active,
  };
}

export async function listProfiles(id: string): Promise<ModProfilesState> {
  const [s, mods] = await Promise.all([load(id), listContent(id, 'mods', false)]);
  return { profiles: s.profiles.map((p) => describe(p, mods, s.active)) };
}

const cleanName = (name: string) => {
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!n) throw new Error(tr("Donnez un nom au profil."));
  return n;
};

/** Enregistre l'état actuel des mods sous ce nom (remplace un profil du même nom). */
export async function saveProfile(id: string, name: string) {
  const n = cleanName(name);
  const [s, mods] = await Promise.all([load(id), listContent(id, 'mods', false)]);
  const snap: Record<string, boolean> = {};
  // Deux fichiers pour le même mod : activé si l'un des deux l'est
  for (const m of mods) snap[modKey(m)] = m.enabled || !!snap[modKey(m)];
  const now = Date.now();
  const i = s.profiles.findIndex((p) => p.name.toLowerCase() === n.toLowerCase());
  if (i >= 0) s.profiles[i] = { ...s.profiles[i], name: n, updated: now, mods: snap };
  else {
    if (s.profiles.length >= 30) throw new Error(tr("30 profils au maximum par instance."));
    s.profiles.push({ name: n, created: now, updated: now, mods: snap });
  }
  s.active = n;
  await save(id, s);
  return listProfiles(id);
}

/**
 * Applique un profil. Les mods ajoutés après sa création (inconnus du profil) gardent leur état,
 * sauf si `unknown` vaut 'disable'.
 */
export async function applyProfile(id: string, name: string, opts: { unknown?: 'keep' | 'disable' } = {}) {
  if (isRunning(id)) throw new Error(tr("Fermez le jeu avant de changer de profil : les mods sont chargés au démarrage."));
  const s = await load(id);
  const p = s.profiles.find((x) => x.name === name);
  if (!p) throw new Error(tr("Ce profil n’existe plus."));
  const mods = await listContent(id, 'mods', false);
  let enabled = 0;
  let disabled = 0;
  const unknown: string[] = [];
  for (const m of mods) {
    let want = wanted(p.mods, m);
    if (want === undefined) {
      unknown.push(m.name || m.fileName);
      if (opts.unknown !== 'disable') continue;
      want = false;
    }
    if (want === m.enabled) continue;
    await toggleContent(id, 'mods', m.fileName, want);
    if (want) enabled++;
    else disabled++;
  }
  invalidateContentCache(id);
  s.active = p.name;
  await save(id, s);
  return { enabled, disabled, unknown, missing: missingCount(p.mods, mods) };
}

export async function deleteProfile(id: string, name: string) {
  const s = await load(id);
  s.profiles = s.profiles.filter((p) => p.name !== name);
  if (s.active === name) delete s.active;
  await save(id, s);
  return listProfiles(id);
}

export async function renameProfile(id: string, from: string, to: string) {
  const n = cleanName(to);
  const s = await load(id);
  if (s.profiles.some((p) => p.name.toLowerCase() === n.toLowerCase() && p.name !== from)) throw new Error(tr("Un profil porte déjà ce nom."));
  const p = s.profiles.find((x) => x.name === from);
  if (!p) throw new Error(tr("Ce profil n’existe plus."));
  p.name = n;
  if (s.active === from) s.active = n;
  await save(id, s);
  return listProfiles(id);
}
