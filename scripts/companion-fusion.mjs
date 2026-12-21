// Réunit dans resources/companion les lots compilés séparément sur GitHub Actions (un sous-dossier par lot, chacun avec
// ses jars et son index.json partiel, voir companion-versions.mjs) et reconstruit l'index complet, comme si
// build-companion.mjs avait tout compilé d'un coup : même ordre, mêmes noms, un seul fichier par contenu identique.
// S'arrête sans rien écrire s'il manque une version, pour ne jamais construire un installateur incomplet.
// Usage : node scripts/companion-fusion.mjs <dossier des lots> [--sortie=dossier] [--reference=index.json]
//         (référence : l'index publié dans le dépôt, dont tous les couples loader / version doivent être présents)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLegacy } from './companion-legacy.mjs';
import { jarStore } from './companion-pack.mjs';
import { VERSIONS, annotate } from './companion-versions.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opt = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const source = process.argv.slice(2).find((a) => !a.startsWith('--'));
const outDir = path.resolve(opt('sortie') ?? path.join(root, 'resources/companion'));
const reference = JSON.parse(fs.readFileSync(path.resolve(opt('reference') ?? path.join(root, 'resources/companion/index.json')), 'utf8'));
const modVersion = /^mod_version\s*=\s*(\S+)\s*$/m.exec(fs.readFileSync(path.join(root, 'companion-mod/gradle.properties'), 'utf8'))[1];

function stop(problems) {
  console.error(`Fusion impossible :\n${problems.join('\n')}`);
  annotate('error', 'Fusion des mods', problems.join('\n'));
  process.exit(1);
}

if (!source || !fs.existsSync(source)) stop([`dossier des lots introuvable : ${source ?? '(non indiqué)'}`]);

// loader → version du jeu → jar ; tout est lu avant de toucher à outDir
const jars = {};
const problems = [];
for (const lot of fs.readdirSync(source).sort()) {
  const file = path.join(source, lot, 'index.json');
  if (!fs.existsSync(file)) {
    problems.push(`${lot} : index.json absent`);
    continue;
  }
  const part = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (part.version !== modVersion) problems.push(`${lot} : mod ${part.version}, attendu ${modVersion}`);
  for (const [loader, versions] of Object.entries(part.jars)) {
    for (const [v, name] of Object.entries(versions)) {
      const jar = path.join(source, lot, name);
      if (jars[loader]?.[v]) problems.push(`${loader} ${v} : présent dans deux lots`);
      else if (!fs.existsSync(jar)) problems.push(`${loader} ${v} : ${name} absent de ${lot}`);
      else (jars[loader] ??= {})[v] = { name, bytes: fs.readFileSync(jar) };
    }
  }
}

const key = (v) => (v === '26' ? '26+' : v);
for (const v of VERSIONS) {
  const loader = isLegacy(v) ? 'forge' : 'fabric';
  if (!jars[loader]?.[key(v)]) problems.push(`${loader} ${key(v)} : absent de tous les lots`);
}
for (const [loader, versions] of Object.entries(reference.jars)) {
  for (const v of Object.keys(versions)) if (!jars[loader]?.[v]) problems.push(`${loader} ${v} : dans l'index du dépôt, absent de tous les lots`);
}
if (problems.length) stop([...new Set(problems)]);

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const store = jarStore(outDir);
for (const v of VERSIONS.map(key)) {
  // même ordre que packageJars ; un jar repris d'un autre loader (NeoForge 1.20.1 : celui de Forge) passe après lui
  const loaders = ['fabric', 'neoforge', 'forge'].filter((l) => jars[l]?.[v]);
  const own = (l) => jars[l][v].name.startsWith(`${l}-`);
  for (const l of [...loaders.filter(own), ...loaders.filter((x) => !own(x))]) store.add(l, v, jars[l][v].bytes);
}
store.finish(modVersion);
