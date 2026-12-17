// Renomme un paquet dans un jar déjà compilé (même principe que jarjar / « relocation » de Shadow) :
// noms des entrées, constantes UTF-8 des fichiers .class (noms de classes, signatures, chaînes) et
// fichiers texte (manifeste, fabric.mod.json, configuration Mixin). Les .class sont ensuite relus en
// entier pour vérifier leur structure.
//   node scripts/relocate-jar.mjs <entrée.jar> <sortie.jar> <ancien> <nouveau>
// Exemple : node scripts/relocate-jar.mjs ancien.jar resources/lithavo-agent.jar strata lithavo
// Les remplacements respectent la casse : ancien → nouveau, Ancien → Nouveau, ANCIEN → NOUVEAU.
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const [input, output, from, to] = process.argv.slice(2);
if (!input || !output || !from || !to) throw new Error('usage : relocate-jar.mjs <entrée.jar> <sortie.jar> <ancien> <nouveau>');

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const pairs = [
  [from.toUpperCase(), to.toUpperCase()],
  [cap(from), cap(to)],
  [from.toLowerCase(), to.toLowerCase()],
].map(([a, b]) => [Buffer.from(a, 'latin1'), Buffer.from(b, 'latin1')]);

/** Remplace des suites d'octets ASCII. Sûr en UTF-8 « modifié » : un caractère multi-octets n'y contient jamais d'octet < 0x80. */
function swapBytes(buf) {
  let out = buf;
  for (const [a, b] of pairs) {
    const parts = [];
    let i = 0;
    let j;
    while ((j = out.indexOf(a, i)) >= 0) {
      parts.push(out.subarray(i, j), b);
      i = j + a.length;
    }
    if (!parts.length) continue;
    parts.push(out.subarray(i));
    out = Buffer.concat(parts);
  }
  return out;
}

/** Parcourt la table des constantes ; renvoie sa fin et, si `rewrite`, la table réécrite. */
function constantPool(buf, rewrite) {
  let p = 10;
  const count = buf.readUInt16BE(8);
  const chunks = [buf.subarray(0, 10)];
  for (let i = 1; i < count; i++) {
    const tag = buf[p];
    if (tag === 1) {
      const len = buf.readUInt16BE(p + 1);
      const data = buf.subarray(p + 3, p + 3 + len);
      if (rewrite) {
        const nd = swapBytes(data);
        if (nd.length > 0xffff) throw new Error('constante trop longue');
        const head = Buffer.alloc(3);
        head[0] = 1;
        head.writeUInt16BE(nd.length, 1);
        chunks.push(head, nd);
      }
      p += 3 + len;
      continue;
    }
    const size = { 3: 5, 4: 5, 5: 9, 6: 9, 7: 3, 8: 3, 9: 5, 10: 5, 11: 5, 12: 5, 15: 4, 16: 3, 17: 5, 18: 5, 19: 3, 20: 3 }[tag];
    if (!size) throw new Error(`étiquette de constante inconnue ${tag} (entrée ${i})`);
    if (rewrite) chunks.push(buf.subarray(p, p + size));
    p += size;
    if (tag === 5 || tag === 6) i++; // long et double occupent deux entrées
  }
  return { end: p, count, pool: rewrite ? Buffer.concat(chunks) : null };
}

/** Relit le fichier .class en entier : il doit se terminer exactement à la fin des attributs. */
function verifyClass(buf, name) {
  if (buf.readUInt32BE(0) !== 0xcafebabe) throw new Error(`${name} : en-tête .class invalide`);
  const { end, count } = constantPool(buf, false);
  let p = end + 6; // access_flags, this_class, super_class
  const u2 = () => {
    const v = buf.readUInt16BE(p);
    p += 2;
    return v;
  };
  const attrs = () => {
    for (let n = u2(); n > 0; n--) {
      const idx = u2();
      if (idx < 1 || idx >= count) throw new Error(`${name} : index d'attribut hors table`);
      const len = buf.readUInt32BE(p);
      p += 4 + len;
    }
  };
  const interfaces = u2();
  p += 2 * interfaces;
  for (let n = u2(); n > 0; n--) (p += 6), attrs(); // champs
  for (let n = u2(); n > 0; n--) (p += 6), attrs(); // méthodes
  attrs();
  if (p !== buf.length) throw new Error(`${name} : structure incohérente (${p} ≠ ${buf.length})`);
  return { constants: count, version: buf.readUInt16BE(6) };
}

const src = new AdmZip(input);
const dst = new AdmZip();
const re = new RegExp(from, 'i');
let classes = 0;
for (const e of src.getEntries()) {
  const name = swapBytes(Buffer.from(e.entryName, 'utf8')).toString('utf8');
  if (e.isDirectory) {
    dst.addFile(name, Buffer.alloc(0));
    continue;
  }
  let data = e.getData();
  if (name.endsWith('.class')) {
    verifyClass(data, e.entryName);
    const { end, pool } = constantPool(data, true);
    data = Buffer.concat([pool, data.subarray(end)]);
    verifyClass(data, name);
    classes++;
  } else if (/\.(MF|json|txt|properties)$/i.test(name)) {
    data = swapBytes(data);
  } else if (re.test(data.toString('latin1'))) {
    throw new Error(`${name} : contient « ${from} » mais son format n'est pas pris en charge`);
  }
  if (re.test(data.toString('latin1'))) throw new Error(`${name} : « ${from} » encore présent après relocalisation`);
  dst.addFile(name, data);
}
dst.writeZip(output);
console.log(`${output} : ${src.getEntries().length} entrées, ${classes} classes relocalisées et vérifiées, aucune trace de « ${from} »`);
