// Versions de Minecraft pour lesquelles le mod Lithavo Companion est compilé, et leur répartition en lots pour GitHub
// Actions (un lot par machine, voir .github/workflows/construction.yml et companion-fusion.mjs).
// Lancé directement, ce fichier écrit les lots en JSON (matrice du workflow) : node scripts/companion-versions.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEGACY, isLegacy } from './companion-legacy.mjs';

/** Versions du jeu compilées une à une (26 : un seul jar pour la 26.1 et plus). */
export const VERSIONS = [
  ...Object.keys(LEGACY),
  '1.14.4', '1.15', '1.15.1', '1.15.2', '1.16', '1.16.1', '1.16.2', '1.16.3', '1.16.4', '1.16.5', '1.17', '1.17.1', '1.18', '1.18.1', '1.18.2', '1.19', '1.19.1', '1.19.2', '1.19.3', '1.19.4',
  '1.20', '1.20.1', '1.20.2', '1.20.3', '1.20.4', '1.20.5', '1.20.6',
  '1.21', '1.21.1', '1.21.2', '1.21.3', '1.21.4', '1.21.5', '1.21.6', '1.21.7', '1.21.8', '1.21.9', '1.21.10', '1.21.11', '26',
];

/**
 * Lots de `size` versions qui se suivent. Forge 1.7 à 1.12 va avec le dernier lot, jamais seul : sa traduction des noms
 * reprend des outils que Fabric Loom télécharge en compilant une autre version (voir build-companion.mjs).
 */
export function lots(size = 5) {
  const modern = VERSIONS.filter((v) => !isLegacy(v));
  const out = [];
  for (let i = 0; i < modern.length; i += size) {
    const group = modern.slice(i, i + size);
    out.push({ lot: out.length + 1, nom: `${group[0]} à ${group.at(-1)}`, versions: group });
  }
  const last = out.at(-1);
  last.nom += ', Forge 1.7 à 1.12';
  last.versions = [...last.versions, ...VERSIONS.filter(isLegacy)];
  return out.map((l) => ({ ...l, versions: l.versions.join(',') }));
}

/** Message visible sur la page de la construction GitHub, sans ouvrir le journal ; rien ailleurs. */
export function annotate(type, title, text) {
  if (!process.env.GITHUB_ACTIONS) return;
  const esc = (s) => s.replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A');
  console.log(`::${type} title=${esc(title).replaceAll(':', '%3A').replaceAll(',', '%2C')}::${esc(text)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(lots()));
