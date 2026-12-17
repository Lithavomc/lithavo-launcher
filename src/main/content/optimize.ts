// Sélections Lithavo : listes de mods et de packs reconnus (performances, confort, shaders),
// vérifiées en direct auprès de Modrinth pour la version de Minecraft et le loader de l'instance.
// Aucune promesse de gain chiffré ; les dépendances sont installées automatiquement.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { OptimizationSuggestion, SelectionId } from '../../shared/types';
import { gameDirOf, getConfig } from '../instances';
import { compatibleLoaders, getProjectsBulk, getVersions, pickBest } from './modrinth';
import { listContent } from './local';
import { installContent } from './install';

import { tr } from '../i18n';
interface Candidate {
  slug: string;
  type?: 'mod' | 'shader';
  category: OptimizationSuggestion['category'];
  description: string;
  recommended: boolean;
  /** Ne proposer que si ce slug n'est pas compatible (alternative) */
  fallbackFor?: string;
}

const SELECTIONS = (): Record<SelectionId, Candidate[]> => ({
  performance: [
    { slug: 'sodium', category: 'rendu', description: tr("Moteur de rendu moderne : réduit fortement le coût CPU du rendu des chunks."), recommended: true },
    { slug: 'embeddium', category: 'rendu', description: tr("Portage de Sodium pour Forge/NeoForge (anciennes versions)."), recommended: true, fallbackFor: 'sodium' },
    { slug: 'lithium', category: 'logique', description: tr("Optimise la logique du jeu (IA, physique, ticks) sans changer le gameplay."), recommended: true },
    { slug: 'ferrite-core', category: 'mémoire', description: tr("Réduit la consommation de mémoire vive (modèles de blocs, états)."), recommended: true },
    { slug: 'modernfix', category: 'démarrage', description: tr("Accélère le démarrage et réduit la mémoire utilisée, surtout avec beaucoup de mods."), recommended: true },
    { slug: 'entityculling', category: 'rendu', description: tr("Ne dessine pas les entités et blocs-entités cachés derrière les murs."), recommended: true },
    { slug: 'immediatelyfast', category: 'rendu', description: tr("Accélère le rendu immédiat (HUD, texte, entités)."), recommended: true },
    { slug: 'dynamic-fps', category: 'logique', description: tr("Réduit les FPS et la charge quand la fenêtre n’est pas au premier plan."), recommended: true },
    { slug: 'moreculling', category: 'rendu', description: tr("Culling supplémentaire de faces de blocs (feuilles, etc.)."), recommended: false },
  ],
  confort: [
    { slug: 'modmenu', category: 'interface', description: tr("Liste des mods installés et accès direct à leurs réglages depuis le jeu."), recommended: true },
    { slug: 'appleskin', category: 'informations', description: tr("Affiche la saturation et ce que rapporte chaque aliment."), recommended: true },
    { slug: 'jade', category: 'informations', description: tr("Indique le nom et le mod du bloc ou de l’entité visé."), recommended: true },
    { slug: 'mouse-tweaks', category: 'inventaire', description: tr("Déplacement d’objets à la souris : glisser, molette, tri rapide."), recommended: true },
    { slug: 'controlling', category: 'interface', description: tr("Recherche et conflits dans l’écran des touches."), recommended: true },
    { slug: 'zoomify', category: 'interface', description: tr("Zoom fluide réglable sur une touche."), recommended: true },
    { slug: 'shulkerboxtooltip', category: 'inventaire', description: tr("Aperçu du contenu des boîtes de Shulker au survol."), recommended: false },
    { slug: 'chat-heads', category: 'interface', description: tr("Tête du joueur à côté de ses messages dans le chat."), recommended: false },
    { slug: 'jei', category: 'informations', description: tr("Recettes et usages de tous les objets (plus lourd à charger)."), recommended: false },
  ],
  shaders: [
    { slug: 'iris', category: 'shaders', description: tr("Charge les packs de shaders, avec Sodium (installé automatiquement)."), recommended: true },
    { slug: 'oculus', category: 'shaders', description: tr("Portage d’Iris pour Forge (avec Embeddium, installé automatiquement)."), recommended: true, fallbackFor: 'iris' },
    { slug: 'complementary-reimagined', type: 'shader', category: 'pack de shaders', description: tr("Rendu fidèle au style de Minecraft, nombreux réglages. Pour cartes graphiques moyennes et plus."), recommended: true },
    { slug: 'makeup-ultra-fast-shaders', type: 'shader', category: 'pack de shaders', description: tr("Très léger : convient aux PC portables et aux cartes graphiques intégrées."), recommended: false },
    { slug: 'bsl-shaders', type: 'shader', category: 'pack de shaders', description: tr("Lumière chaude et eau soignée. Assez exigeant."), recommended: false },
  ],
});

export async function suggestSelection(instanceId: string, sel: SelectionId): Promise<OptimizationSuggestion[]> {
  const cfg = getConfig(instanceId);
  if (cfg.loader === 'vanilla') return [];
  const list = SELECTIONS()[sel];
  const modLoaders = compatibleLoaders(cfg.loader, 'mod', cfg.gameVersion);
  const [mods, packs] = await Promise.all([listContent(instanceId, 'mods'), sel === 'shaders' ? listContent(instanceId, 'shaderpacks') : Promise.resolve([])]);
  const installed = new Set([...mods, ...packs].map((m) => m.project?.slug).filter(Boolean) as string[]);
  const projects = await getProjectsBulk(list.map((c) => c.slug)).catch(() => []);
  const bySlug = new Map(projects.map((p: any) => [p.slug, p]));
  const checks = await Promise.all(
    list.map(async (c) => {
      const p = bySlug.get(c.slug);
      if (!p) return null;
      const loaders = c.type === 'shader' ? undefined : modLoaders;
      const versions = await getVersions(p.id, { loaders, gameVersions: [cfg.gameVersion] }).catch(() => []);
      return { c, p, best: pickBest(versions) };
    }),
  );
  const compatibleSlugs = new Set(checks.filter((x) => x?.best).map((x) => x!.c.slug));
  // Un élément indisponible est remplacé par son alternative compatible (Sodium → Embeddium, Iris → Oculus)
  const replaced = new Set(checks.filter((x) => x?.best && x.c.fallbackFor && !compatibleSlugs.has(x.c.fallbackFor)).map((x) => x!.c.fallbackFor!));
  const out: OptimizationSuggestion[] = [];
  for (const x of checks) {
    if (!x) continue;
    if (x.c.fallbackFor && (compatibleSlugs.has(x.c.fallbackFor) || !x.best)) continue;
    if (replaced.has(x.c.slug)) continue;
    out.push({
      projectId: x.p.id,
      slug: x.c.slug,
      type: x.c.type || 'mod',
      title: x.p.title,
      description: x.c.description,
      iconUrl: x.p.icon_url || undefined,
      category: x.c.category,
      compatible: !!x.best,
      installed: installed.has(x.c.slug),
      versionId: x.best?.id,
      versionNumber: x.best?.versionNumber,
      recommended: x.c.recommended,
    });
  }
  return out.sort((a, b) => Number(b.compatible) - Number(a.compatible) || Number(b.recommended) - Number(a.recommended));
}

export const suggestOptimizations = (instanceId: string) => suggestSelection(instanceId, 'performance');

/** Fichier de réglages d'Iris (Fabric, Quilt, NeoForge) ou d'Oculus (Forge). */
const shaderConfigFile = (instanceId: string) => path.join(gameDirOf(instanceId), 'config', getConfig(instanceId).loader === 'forge' ? 'oculus.properties' : 'iris.properties');

/**
 * Active le pack indiqué au prochain démarrage, seulement si aucun pack n'est déjà choisi
 * (on ne remplace jamais un choix de l'utilisateur).
 */
export async function preselectShaderPack(instanceId: string, fileName: string): Promise<boolean> {
  const file = shaderConfigFile(instanceId);
  const cur = await fsp.readFile(file, 'utf8').catch(() => '');
  const lines = cur.split(/\r?\n/).filter((l) => l !== '');
  const get = (k: string) => lines.find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1);
  if (get('shaderPack')) return false;
  const set = (k: string, v: string) => {
    const i = lines.findIndex((l) => l.startsWith(`${k}=`));
    // Échappement des propriétés Java pour les caractères spéciaux du nom de fichier
    const val = v.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/=/g, '\\=');
    if (i >= 0) lines[i] = `${k}=${val}`;
    else lines.push(`${k}=${val}`);
  };
  set('shaderPack', fileName);
  set('enableShaders', 'true');
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, `${lines.join('\n')}\n`);
  return true;
}

export interface SelectionInstallItem {
  projectId: string;
  versionId: string;
  title: string;
  type?: 'mod' | 'shader';
}

/** Installe les éléments choisis (mods d'abord, puis packs de shaders). */
export async function installSelection(instanceId: string, items: SelectionInstallItem[]) {
  const installed: string[] = [];
  const failed: { title: string; error: string }[] = [];
  let shaderPack: string | null = null;
  const ordered = [...items].sort((a, b) => Number(a.type === 'shader') - Number(b.type === 'shader'));
  for (const it of ordered) {
    try {
      const r = await installContent({ instanceId, source: 'modrinth', projectId: it.projectId, versionId: it.versionId, type: it.type || 'mod', title: it.title });
      installed.push(...r.installed);
      if (it.type === 'shader' && !shaderPack && r.installed[0]) shaderPack = r.installed[0];
    } catch (e) {
      if ((e as any)?.cancelled) throw e;
      failed.push({ title: it.title, error: (e as Error).message });
    }
  }
  const preselected = shaderPack ? await preselectShaderPack(instanceId, shaderPack).catch(() => false) : false;
  return { installed, failed, preselected: preselected ? shaderPack : null };
}
