// À partir des jars compilés (noms officiels et noms Fabric), fabrique ceux de chaque loader et leur index :
// - Fabric (et Quilt) : jar produit par Loom ;
// - NeoForge, depuis la 1.20.2 : noms officiels, tels que compilés ;
// - Forge : noms officiels depuis la 1.20.6, noms « SRG » avant (voir companion/SrgRemap.java) ; de la 1.7 à la 1.12, mod
//   écrit à part (voir companion-legacy.mjs).
// Deux versions du jeu qui donnent le même contenu partagent le même fichier.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isLegacy } from './companion-legacy.mjs';
import { mcNumber } from './companion-pre.mjs';

const ID = 'lithavo_companion';
const DESCRIPTION = 'Ajouté par Lithavo Launcher : cosmétiques et émotes créés par Lithavo, visibles entre joueurs Lithavo, et badge devant leur pseudo.';
const DATE = '2026-01-01T00:00:00Z';

const fabricJson = (version, minecraft, java) => JSON.stringify({
  schemaVersion: 1, id: ID, version, name: 'Lithavo Companion', description: DESCRIPTION, authors: ['Lithavo'], license: 'GPL-3.0-only', environment: 'client',
  entrypoints: { client: ['lithavo.companion.FabricEntry'] }, mixins: ['lithavo_companion.mixins.json'],
  depends: { fabricloader: '>=0.12.0', minecraft, java: `>=${java}` },
}, null, 2);

const modsToml = (version, forge) => `modLoader="javafml"
loaderVersion="[1,)"
license="GPL-3.0-only"
${forge ? 'clientSideOnly=true\n' : ''}
[[mods]]
modId="${ID}"
version="${version}"
displayName="Lithavo Companion"
${forge ? 'displayTest="IGNORE_ALL_VERSION"\n' : ''}authors="Lithavo"
description='''${DESCRIPTION}'''

[[mixins]]
config="lithavo_companion.mixins.json"
`;

const mcmodInfo = (version, mcversion) => JSON.stringify([{ modid: ID, name: 'Lithavo Companion', description: DESCRIPTION, version, mcversion, authorList: ['Lithavo'] }], null, 2);

// exigé par Forge, même sans ressources : sinon, avertissement au démarrage du jeu. Depuis la 1.21.9, un pack qui
// accepte aussi les anciens formats doit le dire avec supported_formats, de min_format à max_format (sinon : erreur
// « require a supported_formats field » à chaque chargement des ressources)
const packMeta = (mc) => JSON.stringify({ pack: { description: 'Lithavo Companion', pack_format: 15, ...(mc >= 12109 ? { min_format: 15, max_format: 9999, supported_formats: [15, 9999] } : {}) } }, null, 2);

const sha1 = (b) => createHash('sha1').update(b).digest('hex');

function find(dir, re) {
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const r = find(p, re);
      if (r) return r;
    } else if (re.test(p.replaceAll('\\', '/'))) return p;
  }
  return null;
}

async function download(url, file) {
  if (fs.existsSync(file)) return file;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} : ${r.status}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  return file;
}

/**
 * Range les jars dans `outDir` : un contenu identique n'est écrit qu'une fois, sous le nom de la première version qui le
 * donne (d'où l'importance de l'ordre des appels). Sert à la compilation et à la fusion des lots (companion-fusion.mjs).
 */
export function jarStore(outDir) {
  const index = {};
  const byHash = new Map();
  return {
    index,
    add(loader, v, bytes) {
      const h = sha1(bytes);
      let name = byHash.get(h);
      if (!name) {
        name = `${loader}-${v.replace('+', '')}.jar`;
        byHash.set(h, name);
        fs.writeFileSync(path.join(outDir, name), bytes);
      }
      (index[loader] ??= {})[v] = name;
    },
    /** Écrit index.json (loader → version du jeu → fichier) et affiche le résumé. */
    finish(modVersion) {
      fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ version: modVersion, jars: index }, null, 1));
      const total = [...byHash.values()].reduce((s, f) => s + fs.statSync(path.join(outDir, f)).size, 0);
      for (const [l, m] of Object.entries(index)) console.log(`${l} : ${Object.keys(m).join(', ')}`);
      console.log(`${byHash.size} jars, ${Math.round(total / 1024)} Ko`);
    },
  };
}

/** Outils de traduction des noms, pris dans le cache de Gradle (dépendances de Fabric Loom). */
export function remapTools(home) {
  const modules = path.join(home, 'caches/modules-2/files-2.1');
  const tools = ['net.fabricmc/tiny-remapper', 'net.fabricmc/mapping-io', 'org.ow2.asm/asm', 'org.ow2.asm/asm-analysis', 'org.ow2.asm/asm-commons', 'org.ow2.asm/asm-tree', 'org.ow2.asm/asm-util']
    .map((m) => find(path.join(modules, m), /\/[a-z-]+-[\d.]+\.jar$/));
  if (tools.some((t) => !t)) throw new Error('outils de traduction absents du cache de Gradle');
  return tools;
}

/** Une compilation par version du jeu (sorties de build-companion.mjs) → jars par loader. */
export async function packageJars({ root, jdk, modVersion, versions, home }) {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const jar = path.join(jdk, 'bin', `jar${exe}`);
  const mod = path.join(root, 'companion-mod');
  const work = path.join(mod, 'build/pack');
  const cache = path.join(mod, 'build/mappings');
  const outDir = path.join(root, 'resources/companion');
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const { loadForgeVersions } = await import('./companion-loaders.mjs');
  const supported = await loadForgeVersions();
  const loom = path.join(home, 'caches/fabric-loom');
  const tools = remapTools(home);

  const store = jarStore(outDir);
  const { index } = store;
  const make = (loader, v, source, files, drop) => {
    const dir = path.join(work, `${loader}-${v}`);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.statSync(source).isDirectory()) fs.cpSync(source, dir, { recursive: true });
    else execFileSync(jar, ['xf', source], { cwd: dir });
    for (const d of ['META-INF', 'fabric.mod.json', ...drop]) fs.rmSync(path.join(dir, d), { recursive: true, force: true });
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), text);
    }
    const manifest = path.join(work, 'MANIFEST.MF');
    fs.writeFileSync(manifest, `${isLegacy(v) ? '' : 'MixinConfigs: lithavo_companion.mixins.json\n'}Implementation-Version: ${modVersion}\n`);
    const tmp = path.join(work, 'out.jar');
    execFileSync(jar, ['--create', '--file', tmp, '--manifest', manifest, `--date=${DATE}`, '-C', dir, '.']);
    store.add(loader, v, fs.readFileSync(tmp));
  };
  const entry = (n) => `lithavo/companion/${n}Entry.class`;
  for (const v of versions) {
    if (v === '26') {
      const f = path.join(root, 'companion-mod-26/build/libs', `lithavo-companion-26-${modVersion}.jar`);
      if (!fs.existsSync(f)) continue;
      // jeu non brouillé : les trois loaders utilisent les noms officiels
      make('fabric', '26+', f, { 'fabric.mod.json': fabricJson(modVersion, '>=26.1-', 25) }, [entry('Forge'), entry('NeoForge')]);
      make('neoforge', '26+', f, { 'META-INF/neoforge.mods.toml': modsToml(modVersion, false), 'pack.mcmeta': packMeta(260100) }, [entry('Forge'), entry('Fabric')]);
      make('forge', '26+', f, { 'META-INF/mods.toml': modsToml(modVersion, true), 'pack.mcmeta': packMeta(260100) }, [entry('NeoForge'), entry('Fabric')]);
      continue;
    }
    if (isLegacy(v)) {
      const classes = path.join(mod, 'build/legacy', v, 'classes');
      if (fs.existsSync(classes)) make('forge', v, classes, { 'mcmod.info': mcmodInfo(modVersion, v) }, []);
      else console.log(`  ${v} : non compilée, ignorée`);
      continue;
    }
    const build = path.join(mod, 'build/out', v);
    const named = path.join(build, 'devlibs', `lithavo-companion-${modVersion}-dev.jar`);
    if (!fs.existsSync(named)) {
      console.log(`  ${v} : non compilée, ignorée`);
      continue;
    }
    const mc = mcNumber(v);
    const java = JSON.parse(fs.readFileSync(path.join(mod, 'build/pre', v, 'resources/lithavo_companion.mixins.json'), 'utf8')).compatibilityLevel.slice(5);
    make('fabric', v, path.join(build, 'libs', `lithavo-companion-${modVersion}.jar`), { 'fabric.mod.json': fabricJson(modVersion, '*', java) }, [entry('Forge'), entry('NeoForge')]);
    if (supported.neoforge.has(v) && mc >= 12002) {
      const toml = mc >= 12005 ? 'META-INF/neoforge.mods.toml' : 'META-INF/mods.toml';
      make('neoforge', v, named, { [toml]: modsToml(modVersion, false), 'pack.mcmeta': packMeta(mc) }, [entry('Forge'), entry('Fabric')]);
    }
    if (supported.forge.has(v)) {
      let source = named;
      if (mc < 12005) {
        // premiers NeoForge (1.20.1) : le même jar que Forge
        const zip = await download(`https://maven.minecraftforge.net/de/oceanlabs/mcp/mcp_config/${v}/mcp_config-${v}.zip`, path.join(cache, `mcp_config-${v}.zip`));
        const dir = path.join(cache, v);
        fs.mkdirSync(dir, { recursive: true });
        execFileSync(jar, ['xf', zip, 'config/joined.tsrg'], { cwd: dir });
        const tag = v.replaceAll('.', '_');
        const tiny = find(path.join(loom, v), /\/mappings\.tiny$/);
        const game = find(path.join(loom, 'minecraftMaven/net/minecraft/minecraft-merged'), new RegExp(`/minecraft-merged-${v.replaceAll('.', '\\.')}-loom\\.mappings\\.${tag}\\.[^/]*-v2\\.jar$`));
        if (!tiny || !game) throw new Error(`${v} : jeu ou correspondances absents du cache de Loom`);
        source = path.join(work, `srg-${v}.jar`);
        const log = execFileSync(path.join(jdk, 'bin', `java${exe}`), ['-cp', tools.join(path.delimiter), path.join(root, 'scripts/companion/SrgRemap.java'), named, source, game, tiny, path.join(dir, 'config/joined.tsrg'), mc >= 11700 ? 'named' : 'srg'], { encoding: 'utf8' });
        const bad = log.split('\n').filter((l) => l.trim() && !l.startsWith('SRG :'));
        if (bad.length) console.log(`  forge ${v} :\n${bad.slice(0, 20).join('\n')}`);
      }
      // Forge 1.20.6 fournit Mixin 0.8.5, qui ne connaît pas JAVA_21 (refus au démarrage) : JAVA_17 couvre tout ce que
      // les mixins du mod utilisent, et Mixin ne compare pas la version des classes à ce niveau
      const mixins = mc >= 12005 && mc < 12100 ? { 'lithavo_companion.mixins.json': JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(mod, 'build/pre', v, 'resources/lithavo_companion.mixins.json'), 'utf8')), compatibilityLevel: 'JAVA_17' }, null, 2) } : {};
      make('forge', v, source, { 'META-INF/mods.toml': modsToml(modVersion, true), 'pack.mcmeta': packMeta(mc), ...mixins }, [entry('NeoForge'), entry('Fabric')]);
      if (v === '1.20.1') (index.neoforge ??= {})[v] = index.forge[v];
    }
  }
  fs.rmSync(work, { recursive: true, force: true });
  store.finish(modVersion);
}
