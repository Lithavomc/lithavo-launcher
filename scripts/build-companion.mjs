// Compile le mod Lithavo Companion pour chaque version de Minecraft et chaque loader, et range les jars dans
// resources/companion/ avec leur index (index.json : loader → version du jeu → fichier).
// - companion-mod/    Minecraft 1.16 à 1.21.11, une compilation par version ; de chacune sortent un jar Fabric (aussi
//                     lu par Quilt), un jar NeoForge et un jar Forge, selon ce qui existe pour cette version ;
// - companion-mod/legacy Minecraft 1.7 à 1.12 avec Forge, sans Gradle (voir companion-legacy.mjs) ;
// - companion-mod-26/ Minecraft 26.1 et plus : un seul jar par loader ;
// - companion-mod/src/common est commun à tout.
// Prérequis : Gradle 9.x et un JDK 25 ou plus (exigé par Fabric Loom).
// Usage : node scripts/build-companion.mjs --gradle=C:\chemin\gradle\bin\gradle.bat --jdk=C:\chemin\jdk-25 [--only=1.20.1,26] [--home=dossier de Gradle] [--compile] [--limite=20]
//         (sans --gradle : « gradle » du PATH ; sans --jdk : JAVA_HOME ; --compile : s'arrête après la compilation ;
//         --limite : minutes accordées à Gradle pour une version, au-delà desquelles tout s'arrête)
// Sur GitHub, le travail est réparti en lots avec --only (companion-versions.mjs), réunis par companion-fusion.mjs.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { javaFor, mcNumber, prepare } from './companion-pre.mjs';
import { compileLegacy, isLegacy } from './companion-legacy.mjs';
import { packageJars, remapTools } from './companion-pack.mjs';
import { VERSIONS, annotate } from './companion-versions.mjs';

const opt = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gradle = opt('gradle') ? path.resolve(opt('gradle')) : 'gradle';
const jdk = opt('jdk') ? path.resolve(opt('jdk')) : process.env.JAVA_HOME;
const win = process.platform === 'win32';
if (gradle !== 'gradle' && !fs.existsSync(gradle)) throw new Error(`Gradle introuvable : ${gradle}`);
if (!jdk || !fs.existsSync(path.join(jdk, 'bin', win ? 'javac.exe' : 'javac'))) throw new Error(`JDK invalide (javac absent) : ${jdk}`);

const only = opt('only')?.split(',');
const home = path.resolve(opt('home') ?? process.env.GRADLE_USER_HOME ?? path.join(os.homedir(), '.gradle'));
const env = { ...process.env, JAVA_HOME: jdk, ...(opt('home') ? { GRADLE_USER_HOME: path.resolve(opt('home')) } : {}) };

const limit = Number(opt('limite') ?? 20);
const journals = path.join(root, 'companion-mod/build/journaux');

/** Ce que font les programmes Java de Gradle à cet instant (pour comprendre une compilation qui n'avance plus). */
function gradleThreads() {
  const tool = (name, args) => spawnSync(path.join(jdk, 'bin', win ? `${name}.exe` : name), args, { encoding: 'utf8', timeout: 30_000 }).stdout ?? '';
  const pids = tool('jps', ['-l']).split(/\r?\n/).filter((l) => /gradle/i.test(l)).map((l) => l.split(' ')[0]);
  return pids.map((p) => tool('jstack', [p])).join('\n');
}

/**
 * Lance Gradle et attend sa fin, `limit` minutes au plus. Sa sortie va dans un fichier et non dans des tubes : le démon
 * Gradle, qui reste en mémoire 3 h après la compilation, peut hériter des tubes, et Node attend alors qu'il les ferme
 * (constructions GitHub restées bloquées jusqu'à leur limite de 150 min).
 */
async function run(v, dir, props) {
  const args = ['build', '--console=plain', '-q', ...Object.entries(props).map(([k, p]) => `-P${k}=${p}`)];
  const journal = path.join(journals, `${v}.txt`);
  fs.mkdirSync(journals, { recursive: true });
  const fd = fs.openSync(journal, 'w');
  const options = { cwd: dir, env, stdio: ['ignore', fd, fd] };
  // gradle.bat est un script batch : sous Windows il passe par cmd.exe (chemins entre guillemets).
  const child = win ? spawn(`"${gradle}" ${args.join(' ')}`, { ...options, shell: true }) : spawn(gradle, args, options);
  let timer;
  const status = await Promise.race([
    new Promise((resolve) => {
      child.once('exit', (code) => resolve(code ?? 1));
      child.once('error', (e) => { fs.writeSync(fd, String(e)); resolve(1); });
    }),
    new Promise((resolve) => { timer = setTimeout(() => resolve('bloqué'), limit * 60_000); }),
  ]);
  clearTimeout(timer);
  if (status === 'bloqué') {
    fs.writeSync(fd, `\nGradle n'a pas fini en ${limit} min\n`);
    fs.writeFileSync(path.join(journals, `${v}-java.txt`), gradleThreads());
    // le script Gradle et ses programmes, puis le démon, qui n'est pas dans la même famille de processus
    if (win) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' });
    else child.kill('SIGKILL');
    spawnSync(win ? `"${gradle}" --stop` : gradle, win ? [] : ['--stop'], { cwd: dir, env, stdio: 'ignore', shell: win, timeout: 60_000 });
    child.unref();
  }
  fs.closeSync(fd);
  return { status, stdout: fs.readFileSync(journal, 'utf8') };
}

const mod = path.join(root, 'companion-mod');
const modVersion = /^mod_version\s*=\s*(\S+)\s*$/m.exec(fs.readFileSync(path.join(mod, 'gradle.properties'), 'utf8'))[1];
const failed = [];
const times = [];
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
    r = await run(v, path.join(root, 'companion-mod-26'), {});
  } else {
    const mc = mcNumber(v);
    const java = javaFor(mc);
    const pre = path.join(mod, 'build/pre', v);
    const files = prepare([path.join(mod, 'src/common/java'), path.join(mod, 'src/main/java'), ...(mc < 11500 ? [path.join(mod, 'src/gl/java')] : [])], path.join(pre, 'java'), mc);
    const mixins = files.map((f) => /^lithavo\/companion\/mixin\/(\w+)\.java$/.exec(f)?.[1]).filter(Boolean).sort();
    fs.mkdirSync(path.join(pre, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(pre, 'resources/lithavo_companion.mixins.json'), JSON.stringify({ required: true, minVersion: '0.8', package: 'lithavo.companion.mixin', compatibilityLevel: `JAVA_${java}`, client: mixins, injectors: { defaultRequire: 0 } }, null, 2));
    r = await run(v, mod, { minecraft_version: v, java_release: java });
  }
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !/^(Note:|\[Incubating\]|warning: \[options\])/.test(l));
  const time = `${v} (${Math.round((Date.now() - t0) / 1000)} s)`;
  times.push(time);
  if (r.status !== 0) {
    failed.push(v);
    console.error(`✗ ${time}\n${lines.slice(0, Number(opt('lines') ?? 60)).join('\n')}`);
    annotate('error', `Compilation ${v}`, lines.slice(0, 30).join('\n'));
    if (r.status === 'bloqué') break;
  } else {
    const warn = lines.filter((l) => /mixin|cannot|unable|not found/i.test(l));
    console.log(`✓ ${time}${warn.length ? `\n${warn.join('\n')}` : ''}`);
  }
}
annotate('notice', 'Durées', times.join(', '));
if (failed.length) {
  console.error(`Échec de la compilation : ${failed.join(', ')}`);
  process.exit(1);
}
if (!process.argv.includes('--compile')) await packageJars({ root, jdk, modVersion, versions: VERSIONS, home });
