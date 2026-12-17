// Lecteur ZIP minimal et économe : ne lit que le répertoire central et les entrées demandées
// (au lieu de charger l'archive entière en mémoire). Utilisé pour analyser des centaines de mods.
import fsp from 'node:fs/promises';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';

import { tr } from '../i18n';
export interface ZipEntryInfo {
  name: string;
  method: number;
  compSize: number;
  size: number;
  offset: number;
}

export class ZipReader {
  private constructor(
    private fh: fsp.FileHandle | null,
    public entries: Map<string, ZipEntryInfo>,
    private fallback?: AdmZip,
  ) {}

  static async open(file: string): Promise<ZipReader> {
    const fh = await fsp.open(file, 'r');
    try {
      const { size } = await fh.stat();
      const tailLen = Math.min(size, 65557);
      const tail = Buffer.alloc(tailLen);
      await fh.read(tail, 0, tailLen, size - tailLen);
      let eocd = -1;
      for (let i = tailLen - 22; i >= 0; i--) {
        if (tail.readUInt32LE(i) === 0x06054b50) {
          eocd = i;
          break;
        }
      }
      if (eocd === -1) throw new Error(tr("Archive ZIP invalide"));
      const cdSize = tail.readUInt32LE(eocd + 12);
      const cdOffset = tail.readUInt32LE(eocd + 16);
      if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
        // ZIP64 : on se rabat sur adm-zip
        await fh.close();
        const z = new AdmZip(file);
        const entries = new Map<string, ZipEntryInfo>();
        for (const e of z.getEntries()) entries.set(e.entryName, { name: e.entryName, method: 0, compSize: 0, size: e.header.size, offset: 0 });
        return new ZipReader(null, entries, z);
      }
      const cd = Buffer.alloc(cdSize);
      await fh.read(cd, 0, cdSize, cdOffset);
      const entries = new Map<string, ZipEntryInfo>();
      let p = 0;
      while (p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50) {
        const method = cd.readUInt16LE(p + 10);
        const compSize = cd.readUInt32LE(p + 20);
        const usize = cd.readUInt32LE(p + 24);
        const nameLen = cd.readUInt16LE(p + 28);
        const extraLen = cd.readUInt16LE(p + 30);
        const commentLen = cd.readUInt16LE(p + 32);
        const offset = cd.readUInt32LE(p + 42);
        const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
        entries.set(name, { name, method, compSize, size: usize, offset });
        p += 46 + nameLen + extraLen + commentLen;
      }
      return new ZipReader(fh, entries);
    } catch (e) {
      await fh.close().catch(() => {});
      throw e;
    }
  }

  has(name: string) {
    return this.entries.has(name);
  }

  names() {
    return [...this.entries.keys()];
  }

  async read(name: string): Promise<Buffer | null> {
    const e = this.entries.get(name);
    if (!e) return null;
    if (this.fallback) return this.fallback.getEntry(name)?.getData() || null;
    if (!this.fh) return null;
    const lh = Buffer.alloc(30);
    await this.fh.read(lh, 0, 30, e.offset);
    if (lh.readUInt32LE(0) !== 0x04034b50) return null;
    const start = e.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    const data = Buffer.alloc(e.compSize);
    await this.fh.read(data, 0, e.compSize, start);
    if (e.method === 0) return data;
    if (e.method === 8) return zlib.inflateRawSync(data);
    return null;
  }

  /** Comme read(), avec une fonction de décompression fournie (asynchrone). */
  async readRaw(name: string, inflate: (b: Buffer) => Promise<Buffer>): Promise<Buffer | null> {
    const e = this.entries.get(name);
    if (!e) return null;
    if (this.fallback || !this.fh) return this.read(name);
    const lh = Buffer.alloc(30);
    await this.fh.read(lh, 0, 30, e.offset);
    if (lh.readUInt32LE(0) !== 0x04034b50) return null;
    const start = e.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    const data = Buffer.alloc(e.compSize);
    await this.fh.read(data, 0, e.compSize, start);
    if (e.method === 0) return data;
    if (e.method === 8) return inflate(data);
    return null;
  }

  async readText(name: string): Promise<string | null> {
    const b = await this.read(name);
    return b ? b.toString('utf8').replace(/^﻿/, '') : null;
  }

  async close() {
    await this.fh?.close().catch(() => {});
    this.fh = null;
  }
}

export async function withZip<T>(file: string, fn: (z: ZipReader) => Promise<T>): Promise<T> {
  const z = await ZipReader.open(file);
  try {
    return await fn(z);
  } finally {
    await z.close();
  }
}

const inflateRaw = (b: Buffer) =>
  new Promise<Buffer>((resolve, reject) => zlib.inflateRaw(b, (e, r) => (e ? reject(e) : resolve(r))));

/** Lecture asynchrone : la décompression se fait dans le pool de threads de Node, pas sur le thread principal. */
export async function readEntryAsync(z: ZipReader, name: string): Promise<Buffer | null> {
  return (z as any).readRaw ? (z as any).readRaw(name, inflateRaw) : z.read(name);
}

/** Archive déjà en mémoire (jar imbriqué dans un autre jar). */
export class BufferZip {
  entries = new Map<string, ZipEntryInfo>();
  constructor(private buf: Buffer) {
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error(tr("Archive ZIP invalide"));
    const cdOffset = buf.readUInt32LE(eocd + 16);
    let p = cdOffset;
    while (p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50) {
      const nameLen = buf.readUInt16LE(p + 28);
      const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
      this.entries.set(name, { name, method: buf.readUInt16LE(p + 10), compSize: buf.readUInt32LE(p + 20), size: buf.readUInt32LE(p + 24), offset: buf.readUInt32LE(p + 42) });
      p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
  }
  names() {
    return [...this.entries.keys()];
  }
  has(name: string) {
    return this.entries.has(name);
  }
  async read(name: string): Promise<Buffer | null> {
    const e = this.entries.get(name);
    if (!e || e.offset + 30 > this.buf.length || this.buf.readUInt32LE(e.offset) !== 0x04034b50) return null;
    const start = e.offset + 30 + this.buf.readUInt16LE(e.offset + 26) + this.buf.readUInt16LE(e.offset + 28);
    const data = this.buf.subarray(start, start + e.compSize);
    if (e.method === 0) return Buffer.from(data);
    if (e.method === 8) return inflateRaw(Buffer.from(data));
    return null;
  }
  async readText(name: string) {
    const b = await this.read(name);
    return b ? b.toString('utf8').replace(/^\uFEFF/, '') : null;
  }
}
