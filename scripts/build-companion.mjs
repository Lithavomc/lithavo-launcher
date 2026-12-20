// Compile le mod Lithavo Companion pour chaque version de Minecraft et chaque loader, et range les jars dans
// resources/companion/ avec leur index (index.json : loader → version du jeu → fichier).
// - companion-mod/    Minecraft 1.16 à 1.21.11, une compilation par version ; de chacune sortent un jar Fabric (aussi
//                     lu par Quilt), un jar NeoForge et un jar Forge, selon ce qui existe pour cette version ;
// - companion-mod/legacy Minecraft 1.7 à 1.12 avec Forge, sans Gradle (voir companion-legacy.mjs) ;
// - companion-mod-26/ Minecraft 26.1 et plus : un seul jar par loader ;
// - companion-mod/src/common est commun à tout.
// Prérequis : Gradle 9.x et un JDK 25 ou plus (exigé par Fabric Loom).
// Usage : node scripts/build-companion.mjs --gradle=C:\chemin\gradle\bin\gradle.bat --jdk=C:\chemin\jdk-25 [--only=1.20.1,26] [--home=dossier de Gradle] [--compile]
//         (sans --gradle : « gradle » du PATH ; sans --jdk : JAVA_HOME ; --compile : s'arrête après la compilation)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { javaFor, mcNumber, prepare } from './companion-pre.mjs';
import { LEGACY, compileLegacy, isLegacy } from './companion-legacy.mjs';
import { packageJars, remapTools } from './companion-pack.mjs';

const opt = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gradle = opt('gradle') ? path.resolve(opt('gradle')) : 'gradle';
const jdk = opt('jdk') ? path.resolve(opt('jdk')) : process.env.JAVA_HOME;
const win = process.platform === 'win32';
if (gradle !== 'gradle' && !fs.existsSync(gradle)) throw new Error(`Gradle introuvable : ${gradle}`);
if (!jdk || !fs.existsSync(path.join(jdk, 'bin', win ? 'javac.exe' : 'javac'))) throw new Error(`JDK invalide (javac absent) : ${jdk}`);

/** Versions du jeu compilées une à une (26 : un seul jar pour la 26.1 et plus). */
export const VERSIONS = [
  ...Object.keys(LEGACY),
  '1.14.4', '1.15', '1.15.1', '1.15.2', '1.16', '1.16.1', '1.16.2', '1.16.3', '1.16.4', '1.16.5', '1.17', '1.17.1', '1.18', '1.18.1', '1.18.2', '1.19', '1.19.1', '1.19.2', '1.19.3', '1.19.4',
  '1.20', '1.20.1', '1.20.2', '1.20.3', '1.20.4', '1.20.5', '1.20.6',
  '1.21', '1.21.1', '1.21.2', '1.21.3', '1.21.4', '1.21.5', '1.21.6', '1.21.7', '1.21.8', '1.21.9', '1.21.10', '1.21.11', '26',
];
const only = opt('only')?.split(',');
const home = path.resolve(opt('home') ?? process.env.GRADLE_USER_HOME ?? path.join(os.homedir(), '.gradle'));
const env = { ...process.env, JAVA_HOME: jdk, ...(opt('home') ? { GRADLE_USER_HOME: path.resolve(opt('home')) } : {}) };

function run(dir, props) {
  const args = ['build', '--console=plain', '-q', ...Object.entries(props).map(([k, v]) => `-P${k}=${v}`)];
  // gradle.bat est un script batch : sous Windows il passe par cmd.exe (chemins entre guillemets).
  return win
    ? spawnSync(`"${gradle}" ${args.join(' ')}`, { cwd: dir, encoding: 'utf8', shell: true, env })
    : spawnSync(gradle, args, { cwd: dir, encoding: 'utf8', env });
}

const mod = path.join(root, 'companion-mod');
const modVersion = /^mod_version\s*=\s*(\S+)\s*$/m.exec(fs.readFileSync(path.join(mod, 'gradle.properties'), 'utf8'))[1];
const failed = [];
// Forge 1.7 à 1.12 en dernier : leur traduction des noms reprend des outils que Fabric Loom a mis dans le cache de
// Gradle pendant les autres compilations (sur une machine neuve, ce cache est vide au départ).
for (const v of [...VERSIONS.filter((x) => !isLegacy(x)), ...VERSIONS.filter(isLegacy)]) {
  if (only && !only.includes(v)) continue;
  const t0 = Date.now();
  let r;
  if (isLegacy(v)) {
    const errors = await compileLegacy({ root, jdk, v, tools: remapTools(home), modVersion });
    r = { status: errors ? 1 : 0, stderr: errors };
  } else if (v === '26') {
    const pre = path.join(root, 'companion-mod-26/build/pre/java');
    prepare([path.join(mod, 'src/common/java')], pre, 260100);
    for (const l of ['Forge', 'NeoForge']) fs.copyFileSync(path.join(mod, `src/main/java/lithavo/companion/${l}Entry.java`), path.join(pre, `lithavo/companion/${l}Entry.java`));
    r = run(path.join(root, 'companion-mod-26'), {});
  } else {
    const mc = mcNumber(v);
    const java = javaFor(mc);
    const pre = path.join(mod, 'build/pre', v);
    const files = prepare([path.join(mod, 'src/common/java'), path.join(mod, 'src/main/java'), ...(mc < 11500 ? [path.join(mod, 'src/gl/java')] : [])], path.join(pre, 'java'), mc);
    const mixins = files.map((f) => /^lithavo\/companion\/mixin\/(\w+)\.java$/.exec(f)?.[1]).filter(Boolean).sort();
    fs.mkdirSync(path.join(pre, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(pre, 'resources/lithavo_companion.mixins.json'), JSON.stringify({ required: true, minVersion: '0.8', package: 'lithavo.companion.mixin', compatibilityLevel: `JAVA_${java}`, client: mixins, injectors: { defaultRequire: 0 } }, null, 2));
    r = run(mod, { minecraft_version: v, java_release: java });
  }
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !/^(Note:|\[Incubating\]|warning: \[options\])/.test(l));
  if (r.status !== 0) {
    failed.push(v);
    console.error(`✗ ${v} (${Math.round((Date.now() - t0) / 1000)} s)\n${lines.slice(0, Number(opt('lines') ?? 60)).join('\n')}`);
  } else {
    const warn = lines.filter((l) => /mixin|cannot|unable|not found/i.test(l));
    console.log(`✓ ${v} (${Math.round((Date.now() - t0) / 1000)} s)${warn.length ? `\n${warn.join('\n')}` : ''}`);
  }
}
if (failed.length) {
  console.error(`Échec de la compilation : ${failed.join(', ')}`);
  process.exit(1);
}
if (!process.argv.includes('--compile')) await packageJars({ root, jdk, modVersion, versions: VERSIONS, home });
