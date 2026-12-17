// Mondes (sauvegardes) d'une instance : liste, sauvegarde en .zip, restauration.
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';
import type { WorldInfo } from '../../shared/types';
import { P, dirSize, ensureDir, exists, safeJoin } from '../util';
import { fileUrl, gameDirOf, getConfig, hooks } from '../instances';
import { runTask } from '../tasks';

import { tr } from '../i18n';
/** Lecteur NBT minimal : extrait LevelName et GameType de level.dat. */
function readLevelDat(buf: Buffer): { name?: string; gameType?: number } {
  let data: Buffer;
  try {
    data = zlib.gunzipSync(buf);
  } catch {
    data = buf;
  }
  let p = 0;
  const out: { name?: string; gameType?: number } = {};
  const u16 = () => {
    const v = data.readUInt16BE(p);
    p += 2;
    return v;
  };
  const str = () => {
    const len = u16();
    const s = data.toString('utf8', p, p + len);
    p += len;
    return s;
  };
  const skip = (type: number, depth: number, name: string): void => {
    switch (type) {
      case 1: p += 1; break;
      case 2: p += 2; break;
      case 3: {
        const v = data.readInt32BE(p);
        if (name === 'GameType' && depth === 2) out.gameType = v;
        p += 4;
        break;
      }
      case 4: p += 8; break;
      case 5: p += 4; break;
      case 6: p += 8; break;
      case 7: p += 4 + data.readInt32BE(p); break;
      case 8: {
        const s = str();
        if (name === 'LevelName' && depth === 2) out.name = s;
        break;
      }
      case 9: {
        const t = data.readUInt8(p);
        p += 1;
        const n = data.readInt32BE(p);
        p += 4;
        for (let i = 0; i < n; i++) skip(t, depth + 1, '');
        break;
      }
      case 10:
        for (;;) {
          const t = data.readUInt8(p);
          p += 1;
          if (t === 0) break;
          const nm = str();
          skip(t, depth + 1, nm);
        }
        break;
      case 11: p += 4 + 4 * data.readInt32BE(p); break;
      case 12: p += 4 + 8 * data.readInt32BE(p); break;
      default: throw new Error(tr("NBT invalide"));
    }
  };
  try {
    const t = data.readUInt8(p);
    p += 1;
    str();
    skip(t, 0, '');
  } catch {
    /* lecture partielle */
  }
  return out;
}

const MODES = () => [tr("Survie"), tr("Créatif"), tr("Aventure"), tr("Spectateur")];

export async function listWorlds(id: string): Promise<WorldInfo[]> {
  const saves = path.join(gameDirOf(id), 'saves');
  await ensureDir(saves);
  const out: WorldInfo[] = [];
  for (const e of await fsp.readdir(saves, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const dir = path.join(saves, e.name);
    const dat = path.join(dir, 'level.dat');
    if (!(await exists(dat))) continue;
    const st = await fsp.stat(dat);
    let info: { name?: string; gameType?: number } = {};
    try {
      info = readLevelDat(await fsp.readFile(dat));
    } catch {
      /* ignoré */
    }
    const icon = path.join(dir, 'icon.png');
    const ist = await fsp.stat(icon).catch(() => null);
    out.push({
      folder: e.name,
      name: info.name || e.name,
      modified: st.mtimeMs,
      gameMode: info.gameType !== undefined ? MODES()[info.gameType] : undefined,
      iconUrl: ist ? fileUrl(icon, ist.mtimeMs) : undefined,
    });
  }
  return out.sort((a, b) => b.modified - a.modified);
}

export async function worldSize(id: string, folder: string) {
  return dirSize(safeJoin(path.join(gameDirOf(id), 'saves'), folder));
}

export function backupsDir(id: string) {
  return path.join(P.backups, id);
}

export async function backupWorld(id: string, folder: string) {
  const cfg = getConfig(id);
  const src = safeJoin(path.join(gameDirOf(id), 'saves'), folder);
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const target = path.join(backupsDir(id), `${folder}_${stamp}.zip`);
  return runTask(tr("Sauvegarde du monde {0} ({1})", folder, cfg.name), { instanceId: id }, async () => {
    await ensureDir(path.dirname(target));
    const zip = new AdmZip();
    await zip.addLocalFolderPromise(src, { zipPath: folder, filter: (f: string) => !/session\.lock$/.test(f) });
    await zip.writeZipPromise(target);
    return target;
  });
}

export async function listBackups(id: string) {
  const dir = backupsDir(id);
  try {
    const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.zip'));
    const out = [];
    for (const f of files) {
      const st = await fsp.stat(path.join(dir, f));
      out.push({ file: f, size: st.size, created: st.mtimeMs, auto: /_auto.zip$/.test(f) });
    }
    return out.sort((a, b) => b.created - a.created);
  } catch {
    return [];
  }
}

export async function restoreBackup(id: string, file: string) {
  const zipPath = safeJoin(backupsDir(id), file);
  const saves = path.join(gameDirOf(id), 'saves');
  return runTask(tr("Restauration de {0}", file), { instanceId: id }, async () => {
    const zip = new AdmZip(zipPath);
    const root = zip.getEntries()[0]?.entryName.split('/')[0] || tr("monde");
    let name = root;
    let n = 2;
    while (await exists(path.join(saves, name))) name = tr("{0} (restauré {1})", root, n++);
    for (const e of zip.getEntries()) {
      if (e.isDirectory) continue;
      const rel = e.entryName.split('/').slice(1).join('/');
      const target = safeJoin(path.join(saves, name), rel);
      await ensureDir(path.dirname(target));
      await fsp.writeFile(target, e.getData());
    }
    return name;
  });
}

export async function deleteWorld(id: string, folder: string) {
  await hooks.trash(safeJoin(path.join(gameDirOf(id), 'saves'), folder));
}
