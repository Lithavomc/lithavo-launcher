// Sauvegardes automatiques des mondes.
// - après chaque partie : les mondes modifiés pendant la session (le jeu est fermé, donc les
//   fichiers sont cohérents, et le lancement suivant n'attend pas) ;
// - avant le premier lancement : les mondes jamais sauvegardés (instance importée par exemple) ;
// - avant une mise à jour de modpack : les mondes modifiés depuis leur dernière sauvegarde.
// Les archives « <monde>_<date>_auto.zip » rejoignent les sauvegardes manuelles ; seules les N plus
// récentes de chaque monde sont gardées (les sauvegardes manuelles ne sont jamais supprimées).
import fsp from 'node:fs/promises';
import path from 'node:path';
import { dirSize, errMsg, exists, formatBytes } from '../util';
import { gameDirOf, getConfig } from '../instances';
import { getSettings } from '../settings';
import { runTask } from '../tasks';
import { backupsDir } from './worlds';
import { zipDirectory } from './zipwrite';

import { tr } from '../i18n';
export type AutoBackupReason = 'after-session' | 'first-launch' | 'before-update';

const AUTO_RE = /^(.*)_(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})_auto\.zip$/;
/** Au-delà, l'archive dépasserait les limites du format .zip standard. */
const MAX_WORLD_BYTES = 3.5 * 1024 ** 3;

const running = new Map<string, Promise<AutoBackupResult>>();

export interface AutoBackupResult {
  saved: string[];
  skipped: { world: string; reason: string }[];
}

export function isAutoBackup(file: string) {
  return AUTO_RE.test(file);
}

/** Sauvegarde automatique en cours pour cette instance (le lancement l'attend). */
export function pendingAutoBackup(id: string) {
  return running.get(id);
}

async function autoBackupsOf(id: string) {
  const dir = backupsDir(id);
  const byWorld = new Map<string, { file: string; mtime: number }[]>();
  let names: string[] = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return byWorld;
  }
  for (const f of names) {
    const m = AUTO_RE.exec(f);
    if (!m) continue;
    const st = await fsp.stat(path.join(dir, f)).catch(() => null);
    if (!st) continue;
    const list = byWorld.get(m[1]) || [];
    list.push({ file: f, mtime: st.mtimeMs });
    byWorld.set(m[1], list);
  }
  for (const list of byWorld.values()) list.sort((a, b) => b.mtime - a.mtime);
  return byWorld;
}

/** Date de dernière modification d'un monde : level.dat est réécrit à chaque sauvegarde du jeu. */
async function worldStamp(dir: string) {
  const st = await fsp.stat(path.join(dir, 'level.dat')).catch(() => null);
  return st?.mtimeMs ?? 0;
}

export function autoBackupEnabled(id: string) {
  const cfg = getConfig(id);
  return cfg.autoBackup ?? getSettings().autoBackup;
}

export function autoBackupWorlds(id: string, reason: AutoBackupReason): Promise<AutoBackupResult> {
  const cur = running.get(id);
  if (cur) return cur;
  const p = run(id, reason).finally(() => running.delete(id));
  running.set(id, p);
  return p;
}

async function run(id: string, reason: AutoBackupReason): Promise<AutoBackupResult> {
  const result: AutoBackupResult = { saved: [], skipped: [] };
  if (!autoBackupEnabled(id)) return result;
  const cfg = getConfig(id);
  const saves = path.join(gameDirOf(id), 'saves');
  let worlds: string[] = [];
  try {
    for (const e of await fsp.readdir(saves, { withFileTypes: true })) {
      if (e.isDirectory() && (await exists(path.join(saves, e.name, 'level.dat')))) worlds.push(e.name);
    }
  } catch {
    return result;
  }
  const existing = await autoBackupsOf(id);
  // Mondes à sauvegarder selon le moment
  const todo: string[] = [];
  for (const w of worlds) {
    const last = existing.get(w)?.[0];
    if (reason === 'first-launch') {
      if (!last) todo.push(w);
    } else if (!last || (await worldStamp(path.join(saves, w))) > last.mtime) todo.push(w);
  }
  if (!todo.length) return result;
  worlds = todo;
  const keep = Math.max(1, getSettings().autoBackupKeep || 5);
  const label = reason === 'before-update' ? tr("avant la mise à jour") : reason === 'first-launch' ? tr("avant le premier lancement") : tr("après la partie");
  await runTask(tr("Sauvegarde automatique des mondes {0} ({1})", label, cfg.name), { instanceId: id, cancellable: false }, async (task) => {
    for (let i = 0; i < worlds.length; i++) {
      const w = worlds[i];
      const src = path.join(saves, w);
      const size = await dirSize(src);
      if (size > MAX_WORLD_BYTES) {
        result.skipped.push({ world: w, reason: tr("monde trop volumineux ({0}) : utilisez une sauvegarde manuelle de vos fichiers", formatBytes(size)) });
        continue;
      }
      task.update({ detail: `${w} (${i + 1}/${worlds.length}) · ${formatBytes(size)}`, progress: i / worlds.length });
      const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
      const target = path.join(backupsDir(id), `${w}_${stamp}_auto.zip`);
      try {
        await zipDirectory(src, target, { root: w, filter: (f) => !/(^|\/)session\.lock$/.test(f) });
        result.saved.push(path.basename(target));
      } catch (e) {
        result.skipped.push({ world: w, reason: errMsg(e) });
        continue;
      }
      // Rotation : seules les sauvegardes automatiques de ce monde sont concernées
      const list = [{ file: path.basename(target), mtime: Date.now() }, ...(existing.get(w) || [])];
      for (const old of list.slice(keep)) await fsp.rm(path.join(backupsDir(id), old.file), { force: true }).catch(() => {});
    }
    task.update({
      detail: tr("{0} monde{1} sauvegardé{2}{3}", result.saved.length, result.saved.length > 1 ? 's' : '', result.saved.length > 1 ? 's' : '', result.skipped.length ? tr(" · {0} ignoré(s)", result.skipped.length) : ''),
    });
  });
  return result;
}
