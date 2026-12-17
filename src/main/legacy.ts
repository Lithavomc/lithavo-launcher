// Reprise des données de l'ancien nom du launcher (« Strata », versions 1.2.0 et antérieures).
// Rien n'est supprimé : le dossier de données est renommé, puis quelques fichiers internes reprennent
// le nouveau nom. Chaque étape est sans effet si elle a déjà été faite.
import fs from 'node:fs';
import path from 'node:path';

const LEGACY = 'strata';
export const LEGACY_ROOT_NAME = 'StrataLauncher';

export interface RootChoice {
  root: string;
  /** message à journaliser (migration faite ou impossible), sinon vide */
  note: string;
}

/**
 * Dossier de données à utiliser. Si seul l'ancien dossier existe, il est renommé ; si c'est impossible
 * (fichier ouvert par l'ancienne version, par exemple), l'ancien dossier est utilisé tel quel pour cette
 * session et le renommage sera retenté au prochain démarrage : aucune donnée n'est jamais « perdue de vue ».
 */
export function chooseRoot(appData: string, name: string): RootChoice {
  const root = path.join(appData, name);
  const old = path.join(appData, LEGACY_ROOT_NAME);
  if (fs.existsSync(root) || !fs.existsSync(old)) return { root, note: '' };
  try {
    fs.renameSync(old, root);
    return { root, note: `Données reprises de ${old}` };
  } catch (e) {
    if (fs.existsSync(root)) return { root, note: '' }; // renommé entre-temps par un autre démarrage
    return { root: old, note: `Renommage de ${old} impossible pour l'instant (${(e as Error).message}) : ce dossier est utilisé tel quel.` };
  }
}

function renameIfFree(from: string, to: string) {
  try {
    if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to);
  } catch {
    /* fichier occupé : nouvel essai au prochain démarrage */
  }
}

function dirs(p: string): string[] {
  try {
    return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(p, e.name));
  } catch {
    return [];
  }
}

function fixJson(file: string, fix: (j: any) => boolean) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && typeof j === 'object' && fix(j)) fs.writeFileSync(file, JSON.stringify(j, null, 2));
  } catch {
    /* absent ou illisible : rien à reprendre */
  }
}

/** Fichiers internes et réglages enregistrés sous l'ancien nom, dans le dossier de données. */
export function migrateLegacyFiles(root: string) {
  for (const rt of dirs(path.join(root, 'runtimes'))) renameIfFree(path.join(rt, `.${LEGACY}-runtime.json`), path.join(rt, '.lithavo-runtime.json'));
  for (const inst of dirs(path.join(root, 'instances'))) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(inst);
    } catch {
      /* dossier illisible */
    }
    for (const n of names) {
      const m = new RegExp(`^(\\.?)${LEGACY}-(.+)$`).exec(n);
      if (m) renameIfFree(path.join(inst, n), path.join(inst, `${m[1]}lithavo-${m[2]}`));
    }
    fixJson(path.join(inst, 'instance.json'), (j) => {
      const key = `${LEGACY}Overlay`;
      if (!(key in j)) return false;
      if (j.lithavoOverlay === undefined) j.lithavoOverlay = j[key];
      delete j[key];
      return true;
    });
  }
  fixJson(path.join(root, 'settings.json'), (j) => {
    if (j.menuLayout !== LEGACY) return false;
    j.menuLayout = 'lithavo';
    return true;
  });
}

/** Pack « écran titre » généré par l'ancienne version (dossier et entrée d'options.txt). */
export const LEGACY_PACK = { name: 'Strata Menu', marker: `.${LEGACY}-generated.json` };
/** Sauvegarde d'instance exportée par l'ancienne version. */
export const LEGACY_BACKUP_ENTRY = `${LEGACY}-instance.json`;
