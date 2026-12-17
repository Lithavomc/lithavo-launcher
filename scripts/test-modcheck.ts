// Tests de la vérification des mods et de l'analyse de sécurité, sans lancer le jeu.
//   LITHAVO_ROOT=<dossier de test> node dist-test/test-modcheck.js <classes de fixtures> [dossiers de jars réels…]
// Les fixtures sont des classes Java inertes (elles ne font que construire des chaînes) qui
// reproduisent les indicateurs publiés de fractureiser, pour vérifier que le scanner les repère.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { setRoot } from '../src/main/util';
import { loadSettings } from '../src/main/settings';
import { createInstance, deleteInstance, gameDirOf, loadInstances } from '../src/main/instances';
import { compareVersions, satisfiesFabric, satisfiesMaven } from '../src/main/content/versionrange';
import { analyse, blocking, checkInstanceMods, readModInfo } from '../src/main/content/modcheck';
import { knownHash, scanClass, scanJar, scanJars, scanSystem } from '../src/main/content/security';
import type { InstanceConfig, ModCheckIssue } from '../src/shared/types';

const root = process.env.LITHAVO_ROOT;
if (!root) throw new Error('LITHAVO_ROOT requis');
setRoot(root);
const fixtures = process.argv[2];
const realDirs = process.argv.slice(3);
let failures = 0;
function check(name: string, ok: boolean, info = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${info ? ` — ${info}` : ''}`);
}

// ------------------------------------------------------------------ intervalles de versions
function versions() {
  const cmp: [string, string, number][] = [
    ['1.21.10', '1.21.9', 1],
    ['1.0.0-beta.2', '1.0.0', -1],
    ['1.0.0-beta.10', '1.0.0-beta.2', 1],
    ['0.16.9+build.1', '0.16.9', 0],
    ['1.21', '1.21.0', 0],
    ['26.1', '1.21.11', 1],
  ];
  for (const [a, b, want] of cmp) {
    const c = compareVersions(a, b);
    check(`compare ${a} / ${b}`, c !== null && Math.sign(c) === want, String(c));
  }
  const fab: [string, string | string[], boolean][] = [
    ['1.21.1', '>=1.21', true],
    ['1.21.1', '~1.21', true],
    ['1.21.1', '~1.20.1', false],
    ['1.20.6', '~1.20.1', true],
    ['1.21.1', '1.21.x', true],
    ['1.20.4', '1.21.x', false],
    ['1.21.1', '*', true],
    ['1.21.1', '>=1.20 <1.21', false],
    ['1.20.4', '>=1.20 <1.21', true],
    ['1.21.1', ['1.20.1', '1.21.1'], true],
    ['1.21.1', ['1.20.1', '1.20.4'], false],
    ['1.21.1', '^1.20', true],
    ['2.0.0', '^1.20', false],
    ['0.16.9', '>=0.15.0', true],
    ['0.14.21', '>=0.15.0', false],
    ['1.21.1', '>=1.21-alpha.24.10.a', true],
    ['1.20.6', '>=1.21-alpha.24.10.a', false],
    ['1.21.1', 'n’importe quoi', true], // illisible : jamais signalé
  ];
  for (const [v, spec, want] of fab) check(`fabric ${v} ∈ ${JSON.stringify(spec)}`, satisfiesFabric(v, spec) === want);
  const mvn: [string, string, boolean][] = [
    ['1.21.1', '[1.21,1.22)', true],
    ['1.21.1', '[1.20.1,1.21)', false],
    ['47.3.0', '[47,)', true],
    ['46.0.14', '[47,)', false],
    ['1.21.1', '1.21.1', true],
    ['2.0', '(,2.0]', true],
    ['2.0', '(,2.0)', false],
    ['1.21.1', '[1.20,1.20.6],[1.21,1.21.1]', true],
    ['1.20.1', '[1.20.1]', true],
    ['1.20.2', '[1.20.1]', false],
    ['21.1.77', '[21.1.50,)', true],
    ['21.0.10', '[21.1.50,)', false],
  ];
  for (const [v, spec, want] of mvn) check(`maven ${v} ∈ ${spec}`, satisfiesMaven(v, spec) === want);
}

// ------------------------------------------------------------------ jars synthétiques
type Files = Record<string, string | Buffer>;
function jar(dir: string, name: string, files: Files) {
  const z = new AdmZip();
  for (const [n, v] of Object.entries(files)) z.addFile(n, Buffer.isBuffer(v) ? v : Buffer.from(v));
  const p = path.join(dir, name);
  z.writeZip(p);
  return p;
}
const fmj = (o: object) => ({ 'fabric.mod.json': JSON.stringify({ schemaVersion: 1, ...o }) });
const cfgOf = (loader: InstanceConfig['loader'], gameVersion: string, loaderVersion?: string) =>
  ({ id: 't', name: 't', loader, gameVersion, loaderVersion, created: 0, playTime: 0, launchCount: 0 }) as InstanceConfig;
const has = (issues: ModCheckIssue[], kind: ModCheckIssue['kind'], file: string) => issues.some((i) => i.kind === kind && i.files.some((f) => path.basename(f) === file));

async function synthetic(tmp: string) {
  const d = path.join(tmp, 'fabric');
  fs.mkdirSync(d, { recursive: true });
  const nested = (() => {
    const z = new AdmZip();
    z.addFile('fabric.mod.json', Buffer.from(JSON.stringify({ schemaVersion: 1, id: 'nested_lib', version: '1.0.0' })));
    return z.toBuffer();
  })();
  const files = [
    jar(d, 'alpha.jar', fmj({ id: 'alpha', name: 'Alpha', version: '1.0.0', depends: { fabricloader: '>=0.15', minecraft: '~1.21', 'fabric-api': '*', beta: '>=2.0', nested_lib: '*', java: '>=21' } })),
    jar(d, 'beta.jar', fmj({ id: 'beta', name: 'Beta', version: '1.5.0' })),
    jar(d, 'gamma-1.jar', fmj({ id: 'gamma', name: 'Gamma', version: '1.0' })),
    jar(d, 'gamma-2.jar', fmj({ id: 'gamma', name: 'Gamma', version: '1.1' })),
    jar(d, 'delta-neo.jar', { 'META-INF/neoforge.mods.toml': 'modLoader="javafml"\nloaderVersion="[4,)"\n[[mods]]\nmodId="delta"\ndisplayName="Delta"\nversion="1.0"\n' }),
    jar(d, 'epsilon.jar', fmj({ id: 'epsilon', name: 'Epsilon', version: '1', depends: { minecraft: '1.20.1' } })),
    jar(d, 'phi.jar', fmj({ id: 'phi', name: 'Phi', version: '1', depends: { fabricloader: '>=0.17' } })),
    jar(d, 'gee.jar', fmj({ id: 'gee', name: 'Gee', version: '1', breaks: { beta: '*' } })),
    jar(d, 'lib-sans-meta.jar', { 'com/example/A.class': Buffer.from([0xca, 0xfe, 0xba, 0xbe]) }),
    jar(d, 'iota.jar', { ...fmj({ id: 'iota', name: 'Iota', version: '1', jars: [{ file: 'META-INF/jars/nested.jar' }] }), 'META-INF/jars/nested.jar': nested }),
    jar(d, 'quilt-only.jar', { 'quilt.mod.json': JSON.stringify({ schema_version: 1, quilt_loader: { id: 'qonly', version: '1.0', metadata: { name: 'QOnly' } } }) }),
  ];
  const mods = await Promise.all(files.map((f) => readModInfo(f)));
  const fabricIssues = analyse(cfgOf('fabric', '1.21.1', '0.16.9'), mods);
  for (const i of fabricIssues) console.log(`      [${i.severity}] ${i.kind} : ${i.title}`);
  check('fabric : doublon gamma', has(fabricIssues, 'duplicate', 'gamma-1.jar') && has(fabricIssues, 'duplicate', 'gamma-2.jar'));
  check('fabric : mod NeoForge refusé', has(fabricIssues, 'loader', 'delta-neo.jar'));
  check('fabric : mod Quilt seul refusé', has(fabricIssues, 'loader', 'quilt-only.jar'));
  check('fabric : epsilon pour 1.20.1', has(fabricIssues, 'game-version', 'epsilon.jar'));
  check('fabric : phi demande un loader plus récent', has(fabricIssues, 'loader-version', 'phi.jar'));
  check('fabric : fabric-api manquant', fabricIssues.some((i) => i.kind === 'missing-dep' && i.dependency === 'fabric-api'));
  check('fabric : beta trop ancien pour alpha', fabricIssues.some((i) => i.kind === 'dep-version' && i.dependency === 'beta'));
  check('fabric : gee incompatible avec beta', has(fabricIssues, 'breaks', 'gee.jar'));
  check('fabric : jar imbriqué fournit nested_lib', !fabricIssues.some((i) => i.dependency === 'nested_lib'));
  check('fabric : java / minecraft / loader jamais « manquants »', !fabricIssues.some((i) => i.kind === 'missing-dep' && ['java', 'minecraft', 'fabricloader'].includes(i.dependency || '')));
  check('fabric : bibliothèque sans métadonnées ignorée', !fabricIssues.some((i) => i.files.some((f) => f.endsWith('lib-sans-meta.jar'))));
  check('fabric : aucun faux problème sur alpha/beta/iota en version', !has(fabricIssues, 'game-version', 'alpha.jar') && !has(fabricIssues, 'loader-version', 'alpha.jar'));
  check('fabric : nombre total de problèmes', fabricIssues.length === 8, String(fabricIssues.length));

  // MixinExtras est livré avec Fabric Loader depuis la 0.15 (Dynamic FPS le déclare : « Optimisé » était bloqué à tort)
  const mx = await readModInfo(jar(d, 'mixinextras-user.jar', { 'fabric.mod.json': JSON.stringify({ schemaVersion: 1, id: 'mxuser', version: '1.0', depends: { mixinextras: '>=0.3.2' } }) }));
  check('fabric : mixinextras fourni par le loader', analyse(cfgOf('fabric', '1.21.1', '0.20.1'), [mx]).length === 0);
  check('fabric 0.14 : mixinextras réellement manquant', analyse(cfgOf('fabric', '1.21.1', '0.14.25'), [mx]).some((i) => i.dependency === 'mixinextras'));

  const quiltIssues = analyse(cfgOf('quilt', '1.21.1', '0.27.1'), mods);
  check('quilt : accepte Fabric et Quilt', !has(quiltIssues, 'loader', 'quilt-only.jar') && !has(quiltIssues, 'loader', 'alpha.jar'));
  check('quilt : refuse NeoForge', has(quiltIssues, 'loader', 'delta-neo.jar'));
  check('quilt : pas de contrôle de version Fabric Loader', !quiltIssues.some((i) => i.kind === 'loader-version'));

  // Forge 1.20.1 (mods.toml)
  const f = path.join(tmp, 'forge');
  fs.mkdirSync(f, { recursive: true });
  const toml = (id: string, deps: string) => ({ 'META-INF/mods.toml': `modLoader="javafml"\nloaderVersion="[47,)"\nlicense="MIT"\n[[mods]]\nmodId="${id}"\ndisplayName="${id.toUpperCase()}"\nversion="2.0.0"\n${deps}` });
  const dep = (owner: string, id: string, range: string, extra = 'mandatory=true') => `[[dependencies.${owner}]]\nmodId="${id}"\n${extra}\nversionRange="${range}"\nordering="NONE"\nside="BOTH"\n`;
  const forgeFiles = [
    jar(f, 'ok.jar', toml('okmod', dep('okmod', 'forge', '[47,)') + dep('okmod', 'minecraft', '[1.20.1,1.21)'))),
    jar(f, 'needs48.jar', toml('needs48', dep('needs48', 'forge', '[48,)'))),
    jar(f, 'needsjei.jar', toml('needsjei', dep('needsjei', 'jei', '[15,)') + dep('needsjei', 'optlib', '[1,)', 'mandatory=false') + `[[dependencies.needsjei]]\nmodId="serveronly"\nmandatory=true\nversionRange="[1,)"\nside="SERVER"\n`)),
    jar(f, 'mc119.jar', toml('mc119', dep('mc119', 'minecraft', '[1.19.2,1.20)'))),
    jar(f, 'fabric-on-forge.jar', fmj({ id: 'fabby', version: '1' })),
    jar(f, 'legacy.jar', { 'mcmod.info': JSON.stringify([{ modid: 'oldmod', name: 'OldMod', version: '1.0' }]) }),
  ];
  const fmods = await Promise.all(forgeFiles.map((x) => readModInfo(x)));
  const forgeIssues = analyse(cfgOf('forge', '1.20.1', '47.3.0'), fmods);
  for (const i of forgeIssues) console.log(`      [${i.severity}] ${i.kind} : ${i.title}`);
  check('forge : mod correct sans problème', !forgeIssues.some((i) => i.files.some((x) => x.endsWith('ok.jar'))));
  check('forge : Forge 48 requis', has(forgeIssues, 'loader-version', 'needs48.jar'));
  check('forge : jei manquant (obligatoire)', forgeIssues.some((i) => i.dependency === 'jei'));
  check('forge : dépendance facultative ignorée', !forgeIssues.some((i) => i.dependency === 'optlib'));
  check('forge : dépendance côté serveur ignorée', !forgeIssues.some((i) => i.dependency === 'serveronly'));
  check('forge : mod 1.19 refusé', has(forgeIssues, 'game-version', 'mc119.jar'));
  check('forge : mod Fabric refusé sans Connector', has(forgeIssues, 'loader', 'fabric-on-forge.jar'));
  check('forge : mod 1.12 (mcmod.info) refusé en 1.20.1', has(forgeIssues, 'loader', 'legacy.jar'));
  const withConnector = await readModInfo(jar(f, 'connector.jar', toml('connector', '')));
  const ci = analyse(cfgOf('forge', '1.20.1', '47.3.0'), [...fmods, withConnector]);
  check('forge : mod Fabric accepté avec Connector', !has(ci, 'loader', 'fabric-on-forge.jar'));
  const legacyIssues = analyse(cfgOf('forge', '1.12.2', '14.23.5.2860'), [fmods[5]]);
  check('forge 1.12.2 : mcmod.info accepté', legacyIssues.length === 0);

  // NeoForge 1.21.1
  const n = path.join(tmp, 'neo');
  fs.mkdirSync(n, { recursive: true });
  const neoFiles = [
    jar(n, 'neo-ok.jar', { 'META-INF/neoforge.mods.toml': `modLoader="javafml"\nloaderVersion="[4,)"\n[[mods]]\nmodId="neook"\nversion="1.0"\n[[dependencies.neook]]\nmodId="neoforge"\ntype="required"\nversionRange="[21.1.50,)"\n[[dependencies.neook]]\nmodId="minecraft"\ntype="required"\nversionRange="[1.21.1,1.22)"\n[[dependencies.neook]]\nmodId="enemy"\ntype="incompatible"\nversionRange="[1,)"\n` }),
    jar(n, 'enemy.jar', { 'META-INF/neoforge.mods.toml': `modLoader="javafml"\nloaderVersion="[4,)"\n[[mods]]\nmodId="enemy"\nversion="1.2"\n` }),
    jar(n, 'old-forge.jar', toml('oldforge', '')),
  ];
  const nmods = await Promise.all(neoFiles.map((x) => readModInfo(x)));
  const neoIssues = analyse(cfgOf('neoforge', '1.21.1', '21.1.77'), nmods);
  for (const i of neoIssues) console.log(`      [${i.severity}] ${i.kind} : ${i.title}`);
  check('neoforge : version de NeoForge acceptée', !has(neoIssues, 'loader-version', 'neo-ok.jar'));
  check('neoforge : incompatibilité déclarée (type="incompatible")', has(neoIssues, 'breaks', 'neo-ok.jar'));
  check('neoforge : mod Forge signalé en avertissement (1.20.5+)', neoIssues.some((i) => i.kind === 'loader' && i.severity === 'warning' && i.files.some((x) => x.endsWith('old-forge.jar'))));

  // Instance vanilla : avertissement seulement
  const vanilla = analyse(cfgOf('vanilla', '1.21.1'), mods);
  check('vanilla : un seul avertissement « mods ignorés »', vanilla.length === 1 && vanilla[0].severity === 'warning');
}

// ------------------------------------------------------------------ sécurité
async function security(tmp: string) {
  if (!fixtures || !fs.existsSync(fixtures)) {
    check('fixtures compilées présentes', false, String(fixtures));
    return null;
  }
  const cls = (n: string) => fs.readFileSync(path.join(fixtures, 'fx', `${n}.class`));
  const r1 = scanClass(cls('HiddenLoaderStrings'));
  check('classe : chargeur dissimulé (URLClassLoader + Utility)', !!r1 && /étape 0/.test(r1), String(r1));
  const r2 = scanClass(cls('HiddenHost'));
  check('classe : adresse IP dissimulée octet par octet', !!r2 && r2.includes('85.217.144.130'), String(r2));
  const r3 = scanClass(cls('LiteralHost'));
  check('classe : hôte de commande en clair', !!r3 && r3.includes('files-8ie.pages.dev'), String(r3));
  check('classe : URLClassLoader seul non signalé', scanClass(cls('OnlyClassLoaderName')) === null);
  check('classe : tableau d’octets ordinaire non signalé', scanClass(cls('Plain')) === null);
  check('empreinte publiée reconnue', knownHash('DC43C4685C3F47808AC207D1667CC1EB915B2D82', '') !== null && knownHash('0'.repeat(40), '0'.repeat(64)) === null);

  const s = path.join(tmp, 'sec');
  fs.mkdirSync(s, { recursive: true });
  const infected = jar(s, 'infected.jar', { ...fmj({ id: 'victim', version: '1' }), 'dev/victim/Utility.class': cls('HiddenLoaderStrings') });
  const innerJar = (() => {
    const z = new AdmZip();
    z.addFile('fabric.mod.json', Buffer.from(JSON.stringify({ schemaVersion: 1, id: 'inner', version: '1' })));
    z.addFile('x/HiddenHost.class', cls('HiddenHost'));
    return z.toBuffer();
  })();
  const nested = jar(s, 'nested.jar', { ...fmj({ id: 'outer', version: '1' }), 'META-INF/jars/inner.jar': innerJar });
  const withExe = jar(s, 'with-exe.jar', { ...fmj({ id: 'exey', version: '1' }), 'tools/helper.exe': Buffer.from('MZ') });
  const clean = jar(s, 'clean.jar', { ...fmj({ id: 'clean', version: '1' }), 'a/Plain.class': cls('Plain'), 'a/Only.class': cls('OnlyClassLoaderName') });
  const j1 = await scanJar(infected);
  check('jar infecté : critique', j1.findings.some((x) => x.level === 'critical'), j1.findings.map((x) => x.detail).join(' | '));
  const j2 = await scanJar(nested);
  check('jar imbriqué analysé', j2.findings.some((x) => x.level === 'critical' && x.detail.includes('inner.jar →')), j2.findings.map((x) => x.detail).join(' | '));
  const j3 = await scanJar(withExe);
  check('programme .exe : avertissement seulement', j3.findings.length === 1 && j3.findings[0].level === 'warning');
  const j4 = await scanJar(clean);
  check('jar sain : rien', j4.findings.length === 0);
  return { infected, clean };
}

// ------------------------------------------------------------------ bout en bout sur une instance
async function endToEnd(tmp: string, sec: { infected: string; clean: string } | null) {
  const inst = await createInstance({ name: `Test mods ${Date.now()}`, gameVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.9', install: false } as any);
  try {
    const mods = path.join(gameDirOf(inst.id), 'mods');
    await fsp.mkdir(mods, { recursive: true });
    jar(mods, 'fabric-api.jar', fmj({ id: 'fabric-api', name: 'Fabric API', version: '0.116.0+1.21.1', provides: ['fabric'], depends: { fabricloader: '>=0.16.0', minecraft: '>=1.21.1- <1.21.2-' } }));
    jar(mods, 'sodium.jar', fmj({ id: 'sodium', name: 'Sodium', version: '0.6.0', depends: { minecraft: ['1.21', '1.21.1'], 'fabric-api': '*' } }));
    let r = await checkInstanceMods(inst.id);
    check('instance saine : aucun problème', r.issues.length === 0 && !blocking(r), JSON.stringify(r.issues.map((i) => i.title)));
    check('instance saine : 2 mods analysés', r.mods === 2 && r.scanned === 2);
    if (sec) {
      await fsp.copyFile(sec.infected, path.join(mods, 'cool-mod.jar.disabled'));
      r = await checkInstanceMods(inst.id);
      check('mod désactivé infecté : signalé en critique', r.issues[0]?.severity === 'critical' && r.issues[0].files[0] === 'cool-mod.jar.disabled' && blocking(r), r.issues[0]?.title);
      await fsp.rm(path.join(mods, 'cool-mod.jar.disabled'));
    }
    jar(mods, 'sodium-copy.jar', fmj({ id: 'sodium', name: 'Sodium', version: '0.6.1' }));
    r = await checkInstanceMods(inst.id);
    check('doublon bloquant', blocking(r) && r.issues.some((i) => i.kind === 'duplicate'));
    check('noms de fichiers relatifs', r.issues.every((i) => i.files.every((f) => !f.includes(path.sep))));
    const t0 = Date.now();
    await checkInstanceMods(inst.id);
    check('2e vérification (cache)', true, `${Date.now() - t0} ms`);
  } finally {
    await deleteInstance(inst.id).catch(() => {});
  }
}

// ------------------------------------------------------------------ faux positifs sur des jars réels
async function realJars() {
  const files: string[] = [];
  const walk = async (d: string) => {
    for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (/\.jar$/i.test(e.name)) files.push(p);
    }
  };
  for (const d of realDirs) await walk(d);
  if (!files.length) return console.log('      (aucun dossier de jars réels fourni)');
  const size = (await Promise.all(files.map((f) => fsp.stat(f).then((s) => s.size)))).reduce((a, b) => a + b, 0);
  const t0 = Date.now();
  const r = await scanJars(files);
  const ms = Date.now() - t0;
  const crit = r.findings.filter((f) => f.level === 'critical');
  for (const f of r.findings) console.log(`      [${f.level}] ${path.basename(f.target)} : ${f.title} — ${f.detail}`);
  check(`jars réels : aucun faux positif critique (${files.length} jars, ${(size / 1048576).toFixed(0)} Mo, ${r.classes} classes)`, crit.length === 0, `${(ms / 1000).toFixed(1)} s`);
  const t1 = Date.now();
  await scanJars(files);
  check('jars réels : 2e passage servi par le cache', Date.now() - t1 < Math.max(1500, ms / 5), `${Date.now() - t1} ms`);
}

async function main() {
  await loadSettings();
  await loadInstances();
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lithavo-modcheck-'));
  try {
    console.log('— intervalles de versions');
    versions();
    console.log('— analyse des métadonnées');
    await synthetic(tmp);
    console.log('— sécurité (fixtures inertes)');
    const sec = await security(tmp);
    console.log('— bout en bout');
    await endToEnd(tmp, sec);
    console.log('— jars réels');
    await realJars();
    console.log('— traces sur ce PC (lecture seule)');
    const t0 = Date.now();
    const sys = await scanSystem();
    for (const f of sys) console.log(`      [${f.level}] ${f.title} — ${f.target}`);
    check('analyse du PC terminée', true, `${sys.length} élément(s), ${Date.now() - t0} ms`);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
  console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests sont passés');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
