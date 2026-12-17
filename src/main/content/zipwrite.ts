// Écriture d'archives .zip en flux : chaque fichier est lu, compressé et écrit morceau par morceau.
// Contrairement à adm-zip, un monde de plusieurs Go ne passe jamais entièrement en mémoire.
// Format : en-têtes locaux + descripteurs de données (bit 3), noms en UTF-8 (bit 11), sans ZIP64
// (archives limitées à 4 Go et 65 535 fichiers, au-delà une erreur claire est renvoyée).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

import { tr } from '../i18n';
let table: Int32Array | null = null;
function crc32js(buf: Buffer, prev = 0) {
  if (!table) {
    table = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c;
    }
  }
  let c = ~prev;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}
const crc32: (b: Buffer, prev?: number) => number = typeof (zlib as any).crc32 === 'function' ? (b, p = 0) => (zlib as any).crc32(b, p) : crc32js;

function dosDateTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/** Fichiers (chemins relatifs) et dossiers vides (terminés par « / »). */
async function listFiles(dir: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  const entries = await fsp.readdir(path.join(dir, rel), { withFileTypes: true });
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      const sub = await listFiles(dir, r);
      out.push(...(sub.length ? sub : [`${r}/`]));
    } else if (e.isFile()) out.push(r);
  }
  return out;
}

export interface ZipDirOptions {
  /** Dossier racine dans l'archive (ex. nom du monde) */
  root?: string;
  /** Fichiers à exclure (chemin relatif avec des « / ») */
  filter?: (rel: string) => boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

const MAX32 = 0xffffffff;

/** Compresse un dossier dans `target` (écrit d'abord dans `target.part`, puis renommé). */
export async function zipDirectory(src: string, target: string, o: ZipDirOptions = {}) {
  const files = (await listFiles(src)).filter((f) => !o.filter || o.filter(f));
  if (files.length > 65535) throw new Error(tr("Trop de fichiers pour une archive .zip standard (plus de 65 535)."));
  const tmp = `${target}.part`;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const fh = await fsp.open(tmp, 'w');
  const central: Buffer[] = [];
  let offset = 0;
  let bytes = 0;
  const write = async (b: Buffer) => {
    await fh.write(b);
    offset += b.length;
  };
  try {
    for (let i = 0; i < files.length; i++) {
      if (o.signal?.aborted) throw o.signal.reason ?? new Error(tr("Opération annulée"));
      const rel = files[i];
      const abs = path.join(src, ...rel.split('/'));
      const st = await fsp.stat(abs);
      const name = Buffer.from(o.root ? `${o.root}/${rel}` : rel, 'utf8');
      const { time, date } = dosDateTime(st.mtime);
      const headerOffset = offset;
      if (headerOffset > MAX32) throw new Error(tr("Archive trop volumineuse (plus de 4 Go)."));
      if (rel.endsWith('/')) {
        // Dossier vide : entrée sans données
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt16LE(name.length, 26);
        await write(local);
        await write(name);
        const cen = Buffer.alloc(46);
        cen.writeUInt32LE(0x02014b50, 0);
        cen.writeUInt16LE(20, 4);
        cen.writeUInt16LE(20, 6);
        cen.writeUInt16LE(0x0800, 8);
        cen.writeUInt16LE(time, 12);
        cen.writeUInt16LE(date, 14);
        cen.writeUInt16LE(name.length, 28);
        cen.writeUInt32LE(0x10, 38); // attribut MS-DOS « dossier »
        cen.writeUInt32LE(headerOffset, 42);
        central.push(cen, name);
        o.onProgress?.(i + 1, files.length);
        continue;
      }
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4); // version nécessaire
      local.writeUInt16LE(0x0808, 6); // descripteur de données + noms UTF-8
      local.writeUInt16LE(8, 8); // deflate
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(date, 12);
      local.writeUInt16LE(name.length, 26);
      await write(local);
      await write(name);

      let crc = 0;
      let size = 0;
      let csize = 0;
      const rs = fs.createReadStream(abs, { highWaterMark: 1 << 20 });
      const def = zlib.createDeflateRaw({ level: 6 });
      rs.on('data', (c) => {
        const b = c as Buffer;
        crc = crc32(b, crc);
        size += b.length;
      });
      rs.on('error', (e) => def.destroy(e));
      rs.pipe(def);
      for await (const chunk of def) {
        await write(chunk as Buffer);
        csize += (chunk as Buffer).length;
      }
      if (size > MAX32 || csize > MAX32) throw new Error(tr("Fichier trop volumineux pour une archive .zip standard : {0}", rel));
      bytes += size;
      const desc = Buffer.alloc(16);
      desc.writeUInt32LE(0x08074b50, 0);
      desc.writeUInt32LE(crc >>> 0, 4);
      desc.writeUInt32LE(csize, 8);
      desc.writeUInt32LE(size, 12);
      await write(desc);

      const cen = Buffer.alloc(46);
      cen.writeUInt32LE(0x02014b50, 0);
      cen.writeUInt16LE(20, 4); // créé par (FAT, 2.0)
      cen.writeUInt16LE(20, 6);
      cen.writeUInt16LE(0x0808, 8);
      cen.writeUInt16LE(8, 10);
      cen.writeUInt16LE(time, 12);
      cen.writeUInt16LE(date, 14);
      cen.writeUInt32LE(crc >>> 0, 16);
      cen.writeUInt32LE(csize, 20);
      cen.writeUInt32LE(size, 24);
      cen.writeUInt16LE(name.length, 28);
      cen.writeUInt32LE(headerOffset, 42);
      central.push(cen, name);
      o.onProgress?.(i + 1, files.length);
    }
    const cdOffset = offset;
    if (cdOffset > MAX32) throw new Error(tr("Archive trop volumineuse (plus de 4 Go)."));
    let cdSize = 0;
    for (const b of central) {
      await write(b);
      cdSize += b.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(cdSize, 12);
    end.writeUInt32LE(cdOffset, 16);
    await write(end);
    await fh.close();
    await fsp.rename(tmp, target);
    return { files: files.length, bytes, size: offset };
  } catch (e) {
    await fh.close().catch(() => {});
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}
