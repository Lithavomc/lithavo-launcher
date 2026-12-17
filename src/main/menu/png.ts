// Encodeur / décodeur PNG minimal (RGBA 8 bits), sans dépendance : zlib de Node suffit.
// Utilisé pour générer les textures du menu et pour modifier widgets.png des anciennes versions.
import zlib from 'node:zlib';

// Pas d'import de ../i18n ici : ce module sert aussi au worker du panorama, où Electron (dont dépend i18n) n'existe pas.
// Le processus principal fournit la traduction des messages d'erreur (setPngTranslator).
let translator = (fr: string): string => fr;
export function setPngTranslator(t: (fr: string) => string) {
  translator = t;
}
const tr = (fr: string) => translator(fr);

export interface Image {
  width: number;
  height: number;
  /** Pixels RGBA, 4 octets par pixel, ligne par ligne */
  data: Buffer;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer, crc = 0xffffffff) {
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return crc;
}

function chunk(type: string, body: Buffer) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE((crc32(body, crc32(head.subarray(4))) ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([head, body, crc]);
}

export function createImage(width: number, height: number): Image {
  return { width, height, data: Buffer.alloc(width * height * 4) };
}

/** Encode en PNG RGBA 8 bits ; filtre choisi ligne par ligne (heuristique de la somme minimale). */
export function encodePNG(img: Image, level = 6): Buffer {
  const { width: w, height: h, data } = img;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  const cand = [Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride)];
  for (let y = 0; y < h; y++) {
    const row = y * stride;
    const prev = y > 0 ? row - stride : -1;
    let best = 0;
    let bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const out = cand[f];
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const x = data[row + i];
        const a = i >= 4 ? data[row + i - 4] : 0;
        const b = prev >= 0 ? data[prev + i] : 0;
        const c = i >= 4 && prev >= 0 ? data[prev + i - 4] : 0;
        let v: number;
        if (f === 0) v = x;
        else if (f === 1) v = x - a;
        else if (f === 2) v = x - b;
        else if (f === 3) v = x - ((a + b) >> 1);
        else {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
        v &= 0xff;
        out[i] = v;
        sum += v < 128 ? v : 256 - v;
        if (sum >= bestSum) break;
      }
      if (sum < bestSum) {
        bestSum = sum;
        best = f;
      }
    }
    raw[y * (stride + 1)] = best;
    // Le candidat a pu être interrompu : on le recalcule entièrement pour le filtre retenu.
    const out = cand[best];
    for (let i = 0; i < stride; i++) {
      const x = data[row + i];
      const a = i >= 4 ? data[row + i - 4] : 0;
      const b = prev >= 0 ? data[prev + i] : 0;
      const c = i >= 4 && prev >= 0 ? data[prev + i - 4] : 0;
      let v: number;
      if (best === 0) v = x;
      else if (best === 1) v = x - a;
      else if (best === 2) v = x - b;
      else if (best === 3) v = x - ((a + b) >> 1);
      else {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[i] = v & 0xff;
    }
    out.copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // profondeur
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Décode un PNG non entrelacé (niveaux de gris, RGB, palette, avec ou sans alpha ; 1 à 16 bits)
 * vers du RGBA 8 bits. Lève une erreur pour les formats non gérés (entrelacement Adam7).
 */
export function decodePNG(buf: Buffer): Image {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error(tr("PNG invalide"));
  let p = 8;
  let w = 0;
  let h = 0;
  let depth = 8;
  let ctype = 6;
  let interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const body = buf.subarray(p + 8, p + 8 + len);
    p += 12 + len;
    if (type === 'IHDR') {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      depth = body[8];
      ctype = body[9];
      interlace = body[12];
    } else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
  }
  if (!w || !h) throw new Error(tr("PNG sans en-tête"));
  if (interlace) throw new Error(tr("PNG entrelacé non pris en charge"));
  const channels = ctype === 0 ? 1 : ctype === 2 ? 3 : ctype === 3 ? 1 : ctype === 4 ? 2 : 4;
  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((w * bitsPerPixel) / 8);
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const lines = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i];
      const a = i >= bpp ? lines[dst + i - bpp] : 0;
      const b = y > 0 ? lines[dst - stride + i] : 0;
      const c = i >= bpp && y > 0 ? lines[dst - stride + i - bpp] : 0;
      let v: number;
      switch (f) {
        case 0:
          v = x;
          break;
        case 1:
          v = x + a;
          break;
        case 2:
          v = x + b;
          break;
        case 3:
          v = x + ((a + b) >> 1);
          break;
        case 4: {
          const pp = a + b - c;
          const pa = Math.abs(pp - a);
          const pb = Math.abs(pp - b);
          const pc = Math.abs(pp - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          throw new Error(tr("Filtre PNG inconnu"));
      }
      lines[dst + i] = v & 0xff;
    }
  }
  const out = createImage(w, h);
  const sample = (row: number, idx: number): number => {
    // idx = index de l'échantillon dans la ligne ; renvoie une valeur 0..255
    if (depth === 8) return lines[row * stride + idx];
    if (depth === 16) return lines[row * stride + idx * 2];
    const perByte = 8 / depth;
    const byte = lines[row * stride + Math.floor(idx / perByte)];
    const shift = 8 - depth * ((idx % perByte) + 1);
    return (byte >> shift) & ((1 << depth) - 1);
  };
  const scale = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (ctype === 3) {
        const i = sample(y, x);
        out.data[o] = palette ? palette[i * 3] : 0;
        out.data[o + 1] = palette ? palette[i * 3 + 1] : 0;
        out.data[o + 2] = palette ? palette[i * 3 + 2] : 0;
        out.data[o + 3] = trns && i < trns.length ? trns[i] : 255;
      } else if (ctype === 0 || ctype === 4) {
        const g = Math.round(sample(y, x * channels) * scale);
        out.data[o] = out.data[o + 1] = out.data[o + 2] = g;
        out.data[o + 3] = ctype === 4 ? sample(y, x * 2 + 1) : 255;
        if (ctype === 0 && trns && trns.length >= 2 && depth <= 8 && sample(y, x) === trns.readUInt16BE(0)) out.data[o + 3] = 0;
      } else {
        out.data[o] = sample(y, x * channels);
        out.data[o + 1] = sample(y, x * channels + 1);
        out.data[o + 2] = sample(y, x * channels + 2);
        out.data[o + 3] = ctype === 6 ? sample(y, x * 4 + 3) : 255;
      }
    }
  }
  return out;
}
