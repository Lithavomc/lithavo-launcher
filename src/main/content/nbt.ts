// Lecture et écriture NBT (format de données de Minecraft Java), sans perte : les champs inconnus
// sont relus et réécrits à l'identique. Chaînes en « UTF-8 modifié » (DataOutput.writeUTF de Java).
import zlib from 'node:zlib';

import { tr } from '../i18n';
export type Tag =
  | { t: 1 | 2 | 3 | 5 | 6; v: number }
  | { t: 4; v: bigint }
  | { t: 7; v: Buffer }
  | { t: 8; v: string }
  | { t: 9; et: number; v: Tag[] }
  | { t: 10; v: Map<string, Tag> }
  | { t: 11; v: number[] }
  | { t: 12; v: bigint[] };

export type Compound = Map<string, Tag>;

function decodeMutf8(b: Buffer, start: number, end: number) {
  let out = '';
  let i = start;
  while (i < end) {
    const a = b[i++];
    if (a < 0x80) out += String.fromCharCode(a);
    else if ((a & 0xe0) === 0xc0) out += String.fromCharCode(((a & 0x1f) << 6) | (b[i++] & 0x3f));
    else {
      const c2 = b[i++];
      const c3 = b[i++];
      out += String.fromCharCode(((a & 0x0f) << 12) | ((c2 & 0x3f) << 6) | (c3 & 0x3f));
    }
  }
  return out;
}

function encodeMutf8(s: string) {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 1 && c <= 0x7f) bytes.push(c);
    else if (c <= 0x7ff) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  if (bytes.length > 0xffff) throw new Error(tr("Chaîne NBT trop longue"));
  return Buffer.from(bytes);
}

class Reader {
  p = 0;
  constructor(private b: Buffer) {}
  need(n: number) {
    if (this.p + n > this.b.length) throw new Error(tr("Fichier NBT tronqué"));
  }
  u8() {
    this.need(1);
    return this.b.readUInt8(this.p++);
  }
  str() {
    this.need(2);
    const len = this.b.readUInt16BE(this.p);
    this.p += 2;
    this.need(len);
    const s = decodeMutf8(this.b, this.p, this.p + len);
    this.p += len;
    return s;
  }
  i32() {
    this.need(4);
    const v = this.b.readInt32BE(this.p);
    this.p += 4;
    return v;
  }
  payload(t: number, depth: number): Tag {
    if (depth > 512) throw new Error(tr("NBT trop imbriqué"));
    const b = this.b;
    switch (t) {
      case 1: this.need(1); return { t, v: b.readInt8(this.p++) };
      case 2: { this.need(2); const v = b.readInt16BE(this.p); this.p += 2; return { t, v }; }
      case 3: return { t, v: this.i32() };
      case 4: { this.need(8); const v = b.readBigInt64BE(this.p); this.p += 8; return { t, v }; }
      case 5: { this.need(4); const v = b.readFloatBE(this.p); this.p += 4; return { t, v }; }
      case 6: { this.need(8); const v = b.readDoubleBE(this.p); this.p += 8; return { t, v }; }
      case 7: {
        const n = this.i32();
        if (n < 0) throw new Error(tr("NBT invalide"));
        this.need(n);
        const v = Buffer.from(b.subarray(this.p, this.p + n));
        this.p += n;
        return { t, v };
      }
      case 8: return { t, v: this.str() };
      case 9: {
        const et = this.u8();
        const n = this.i32();
        if (n < 0 || n > 1 << 24) throw new Error(tr("NBT invalide"));
        const v: Tag[] = [];
        for (let i = 0; i < n; i++) v.push(this.payload(et, depth + 1));
        return { t, et, v };
      }
      case 10: {
        const v: Compound = new Map();
        for (;;) {
          const ct = this.u8();
          if (ct === 0) break;
          const name = this.str();
          v.set(name, this.payload(ct, depth + 1));
        }
        return { t, v };
      }
      case 11: {
        const n = this.i32();
        if (n < 0) throw new Error(tr("NBT invalide"));
        this.need(n * 4);
        const v: number[] = [];
        for (let i = 0; i < n; i++, this.p += 4) v.push(b.readInt32BE(this.p));
        return { t, v };
      }
      case 12: {
        const n = this.i32();
        if (n < 0) throw new Error(tr("NBT invalide"));
        this.need(n * 8);
        const v: bigint[] = [];
        for (let i = 0; i < n; i++, this.p += 8) v.push(b.readBigInt64BE(this.p));
        return { t, v };
      }
      default:
        throw new Error(tr("Type NBT inconnu : {0}", t));
    }
  }
}

/** Lit un fichier NBT (compressé gzip ou non). Renvoie le compound racine et son nom. */
export function readNbt(buf: Buffer): { name: string; root: Compound; gzip: boolean } {
  let data = buf;
  let gzip = false;
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    data = zlib.gunzipSync(buf);
    gzip = true;
  }
  const r = new Reader(data);
  const t = r.u8();
  if (t !== 10) throw new Error(tr("Fichier NBT invalide (racine attendue)"));
  const name = r.str();
  const root = r.payload(10, 0) as { t: 10; v: Compound };
  return { name, root: root.v, gzip };
}

function writePayload(tag: Tag, out: Buffer[]) {
  const num = (n: number, size: number, fn: (b: Buffer) => void) => {
    const b = Buffer.alloc(size);
    fn(b);
    out.push(b);
  };
  switch (tag.t) {
    case 1: return num(tag.v, 1, (b) => b.writeInt8(tag.v));
    case 2: return num(tag.v, 2, (b) => b.writeInt16BE(tag.v));
    case 3: return num(tag.v, 4, (b) => b.writeInt32BE(tag.v));
    case 4: return num(0, 8, (b) => b.writeBigInt64BE(tag.v));
    case 5: return num(tag.v, 4, (b) => b.writeFloatBE(tag.v));
    case 6: return num(tag.v, 8, (b) => b.writeDoubleBE(tag.v));
    case 7:
      num(0, 4, (b) => b.writeInt32BE(tag.v.length));
      out.push(tag.v);
      return;
    case 8: {
      const s = encodeMutf8(tag.v);
      num(0, 2, (b) => b.writeUInt16BE(s.length));
      out.push(s);
      return;
    }
    case 9:
      num(0, 5, (b) => {
        b.writeUInt8(tag.et, 0);
        b.writeInt32BE(tag.v.length, 1);
      });
      for (const e of tag.v) writePayload(e, out);
      return;
    case 10:
      for (const [name, child] of tag.v) {
        out.push(Buffer.from([child.t]));
        const s = encodeMutf8(name);
        num(0, 2, (b) => b.writeUInt16BE(s.length));
        out.push(s);
        writePayload(child, out);
      }
      out.push(Buffer.from([0]));
      return;
    case 11:
      num(0, 4 + tag.v.length * 4, (b) => {
        b.writeInt32BE(tag.v.length, 0);
        tag.v.forEach((x, i) => b.writeInt32BE(x, 4 + i * 4));
      });
      return;
    case 12:
      num(0, 4 + tag.v.length * 8, (b) => {
        b.writeInt32BE(tag.v.length, 0);
        tag.v.forEach((x, i) => b.writeBigInt64BE(x, 4 + i * 8));
      });
      return;
  }
}

export function writeNbt(root: Compound, o: { name?: string; gzip?: boolean } = {}): Buffer {
  const out: Buffer[] = [Buffer.from([10])];
  const n = encodeMutf8(o.name ?? '');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(n.length);
  out.push(len, n);
  writePayload({ t: 10, v: root }, out);
  const data = Buffer.concat(out);
  return o.gzip ? zlib.gzipSync(data) : data;
}

// Raccourcis
export const str = (c: Compound, k: string) => {
  const t = c.get(k);
  return t?.t === 8 ? t.v : undefined;
};
export const byte = (c: Compound, k: string) => {
  const t = c.get(k);
  return t && (t.t === 1 || t.t === 2 || t.t === 3) ? t.v : undefined;
};
