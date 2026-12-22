// Vérifie les traductions de l'interface : node scripts/i18n-check.mjs
// - liste les textes passés à tr("…") qui n'ont pas d'entrée dans src/shared/i18n-en.ts (ils restent en
//   français en mode anglais : normal pour un nom propre, à traduire sinon) ;
// - signale les placeholders {n} d'une traduction absents du texte français ;
// - liste les traductions qui ne correspondent plus à aucun texte du code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(root, 'package.json'));
const { parseSync } = await import(pathToFileURL(req.resolve('rolldown/utils')).href);

const enSrc = fs.readFileSync(path.join(root, 'src/shared/i18n-en.ts'), 'utf8');
const EN = JSON.parse(enSrc.slice(enSrc.indexOf('{'), enSrc.lastIndexOf('}') + 1).replace(/,\s*}$/, '}'));

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(d, e.name)] : []));
const used = new Map();
for (const f of ['src/renderer/src', 'src/main', 'src/shared'].flatMap((d) => walk(path.join(root, d)))) {
  const src = fs.readFileSync(f, 'utf8');
  const res = parseSync(f, src, { lang: f.endsWith('x') ? 'tsx' : 'ts', sourceType: 'module' });
  const visit = (n) => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'tr') {
      const a = n.arguments[0];
      if (a?.type === 'Literal' && typeof a.value === 'string' && !used.has(a.value)) used.set(a.value, path.relative(root, f).replace(/\\/g, '/'));
    }
    for (const k of Object.keys(n)) {
      const v = n[k];
      if (Array.isArray(v)) v.forEach((c) => c && typeof c === 'object' && visit(c));
      else if (v && typeof v === 'object' && typeof v.type === 'string') visit(v);
    }
  };
  visit(res.program);
}

const holes = (s) => new Set(s.match(/\{\d+\}/g) || []);
const missing = [...used].filter(([fr]) => !(fr in EN) && /[A-Za-zÀ-ÿ]{3}/.test(fr.replace(/\{\d+\}/g, '')));
const badHoles = Object.entries(EN).filter(([fr, en]) => [...holes(en)].some((h) => !holes(fr).has(h)));
const unused = Object.keys(EN).filter((k) => !used.has(k));
console.log(`${used.size} textes, ${Object.keys(EN).length} traductions`);
if (missing.length) console.log(`\nSans traduction (restent en français) :\n${missing.map(([fr, f]) => `  ${f}\t${JSON.stringify(fr)}`).join('\n')}`);
if (unused.length) console.log(`\nTraductions inutilisées :\n${unused.map((k) => '  ' + JSON.stringify(k)).join('\n')}`);
if (badHoles.length) {
  console.log(`\nPlaceholders inconnus :\n${badHoles.map(([fr, en]) => `  ${JSON.stringify(fr)} → ${JSON.stringify(en)}`).join('\n')}`);
  process.exit(1);
}
