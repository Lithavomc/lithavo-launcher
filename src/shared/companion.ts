// Versions de Minecraft et loaders pour lesquels le mod Lithavo Companion existe (cosmétiques, émotes, badge).
// La liste est écrite par scripts/build-companion.mjs, avec les jars (resources/companion).
import index from '../../resources/companion/index.json';

export interface Target {
  loader: string;
  gameVersion: string;
}

export const COMPANION_VERSION: string = index.version;
const JARS = index.jars as Record<string, Record<string, string>>;
/** 26.1 et plus : le même jar sert aux versions suivantes */
const NEW = /^(2[6-9]|[3-9]\d)\.[1-9]\d*(\.\d+)?$/;

const find = (loader: string, v: string) => JARS[loader]?.[v] ?? (NEW.test(v) ? JARS[loader]?.['26+'] : undefined);

/**
 * Loader qui charge le mod pour cette instance. Quilt lit les mods Fabric ; une instance sans loader est lancée avec Fabric
 * Loader, ou avec Forge pour les versions qui n'ont que lui (1.7 à 1.12).
 */
export function companionLoader(i: Target): 'fabric' | 'forge' | 'neoforge' | undefined {
  if (i.loader === 'forge' || i.loader === 'neoforge') return find(i.loader, i.gameVersion) ? i.loader : undefined;
  if (find('fabric', i.gameVersion)) return 'fabric';
  return i.loader === 'vanilla' && find('forge', i.gameVersion) && isOldForge(i.gameVersion) ? 'forge' : undefined;
}

/** Nom du jar pour cette instance. */
export function companionJar(i: Target): string | undefined {
  const l = companionLoader(i);
  return l && find(l, i.gameVersion);
}

/** Forge 1.7 à 1.12 : mod chargé autrement, en solo comme en ligne. */
export const isOldForge = (v: string) => /^1\.([7-9]|1[0-2])(\.|$)/.test(v);

export const companionSupports = (i: Target) => !!companionJar(i);
