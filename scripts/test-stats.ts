// Tests des statistiques de jeu et du nettoyage intelligent, sur un dossier de données synthétique.
//   LITHAVO_ROOT=<dossier vide> node dist-test/test-stats.js
import fsp from 'node:fs/promises';
import path from 'node:path';
import { P, setRoot } from '../src/main/util';
import { loadSettings } from '../src/main/settings';
import { gameDirOf, loadInstances } from '../src/main/instances';
import { getPlayStats, parseWorldStats, recordSession } from '../src/main/playstats';
import { planCleanup, runCleanup } from '../src/main/cleanup';

const root = process.env.LITHAVO_ROOT;
if (!root) throw new Error('LITHAVO_ROOT requis');
setRoot(root);
let failures = 0;
function check(name: string, ok: boolean, info = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${info ? ` — ${info}` : ''}`);
}
const w = async (p: string, data: string | object | Buffer, mtime?: number) => {
  await fsp.mkdir(path.dirname(p), { recursive: true });
  await fsp.writeFile(p, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
  if (mtime) await fsp.utimes(p, mtime / 1000, mtime / 1000);
};
const has = async (p: string) => !!(await fsp.stat(p).catch(() => null));
const DAY = 86400e3;
const lib = (rel: string) => path.join(P.libraries, rel);

async function main() {
  for (const e of await fsp.readdir(root!).catch(() => [] as string[])) await fsp.rm(path.join(root!, e), { recursive: true, force: true });
  await loadSettings();

  // ---------------------------------------------------------------- instances
  const inst = (id: string, o: object) => w(path.join(P.instances, id, 'instance.json'), { id, name: id.toUpperCase(), created: Date.now(), playTime: 0, launchCount: 0, ...o });
  await inst('vanilla', { gameVersion: '1.20.1', loader: 'vanilla', playTime: 7200, launchCount: 3 });
  await inst('fab', { gameVersion: '1.20.1', loader: 'fabric', loaderVersion: '0.16.9', playTime: 600, launchCount: 1 });
  await inst('forge', { gameVersion: '1.20.1', loader: 'forge', loaderVersion: '1.20.1-47.4.0' });
  await inst('ancien', { gameVersion: '1.8.9', loader: 'vanilla', playTime: 50, launchCount: 1 });
  await loadInstances();

  // ---------------------------------------------------------------- statistiques
  const mid = new Date();
  mid.setHours(0, 0, 0, 0);
  const today0 = mid.getTime();
  // Partie de 23 h 30 la veille à 0 h 45 aujourd'hui : 30 min hier, 45 min aujourd'hui
  await recordSession({ instanceId: 'vanilla', name: 'VANILLA', start: today0 - 30 * 60e3, duration: 75 * 60 });
  // Deux jours avant : 20 min ; trois jours avant : 2 min (sous le seuil de 5 min de la série)
  await recordSession({ instanceId: 'fab', name: 'FAB', start: today0 - 2 * DAY + 15 * 3600e3, duration: 20 * 60, crashed: true });
  await recordSession({ instanceId: 'fab', name: 'FAB', start: today0 - 3 * DAY + 15 * 3600e3, duration: 120, server: 'play.example.net' });
  // Ancienne partie (hors des 30 jours)
  await recordSession({ instanceId: 'ancien', name: 'ANCIEN', start: today0 - 60 * DAY, duration: 50 });
  await recordSession({ instanceId: 'x', name: 'x', start: today0, duration: 0 }); // ignorée
  await fsp.appendFile(path.join(P.root, 'stats', 'sessions.jsonl'), '{ligne abîmée\n');

  // Mondes : format 1.13+ et ancien format
  await w(path.join(gameDirOf('vanilla'), 'saves', 'Monde A', 'stats', 'u.json'), {
    stats: {
      'minecraft:custom': { 'minecraft:play_time': 72000, 'minecraft:deaths': 3, 'minecraft:mob_kills': 12, 'minecraft:walk_one_cm': 150000, 'minecraft:fly_one_cm': 50000 },
      'minecraft:mined': { 'minecraft:stone': 40, 'minecraft:dirt': 2 },
    },
  });
  await w(path.join(gameDirOf('vanilla'), 'saves', 'Monde A', 'level.dat'), 'x');
  await w(path.join(gameDirOf('vanilla'), 'saves', 'Vide', 'level.dat'), 'x');
  await w(path.join(gameDirOf('ancien'), 'saves', 'Vieux', 'stats', 'u.json'), { 'stat.playOneMinute': 24000, 'stat.deaths': 1, 'stat.walkOneCm': 100000, 'stat.mineBlock.minecraft.stone': 5, 'stat.mobKills': 2 });

  const legacy = parseWorldStats({ 'stat.playOneMinute': 20, 'stat.deaths': 2, 'stat.walkOneCm': 300, 'stat.swimOneCm': 200, 'stat.mineBlock.minecraft.dirt': 4 });
  check('ancien format de stats', legacy.ticks === 20 && legacy.deaths === 2 && legacy.cm === 500 && legacy.mined === 4, JSON.stringify(legacy));
  const modern = parseWorldStats({ stats: { 'minecraft:custom': { 'minecraft:play_one_minute': 40, 'minecraft:boat_one_cm': 10 } } });
  check('format 1.13–1.16 (play_one_minute)', modern.ticks === 40 && modern.cm === 10 && modern.mined === 0, JSON.stringify(modern));

  const s = await getPlayStats();
  const day = (offset: number) => s.daily[s.daily.length - 1 - offset].seconds;
  check('30 jours de données', s.daily.length === 30);
  check('partie à cheval sur minuit répartie', day(0) === 45 * 60 && day(1) === 30 * 60, `${day(0)} / ${day(1)}`);
  check('jours suivants', day(2) === 20 * 60 && day(3) === 120, `${day(2)} / ${day(3)}`);
  check('série (seuil de 5 min)', s.streak === 3, String(s.streak));
  check('sessions (ligne abîmée et durée nulle ignorées)', s.sessions === 4 && s.recentSessions === 3, `${s.sessions} / ${s.recentSessions}`);
  check('temps sur 30 jours', s.recentPlayTime === 75 * 60 + 20 * 60 + 120, String(s.recentPlayTime));
  check('plantages', s.crashes === 1);
  check('plus longue partie', s.longestSession?.seconds === 75 * 60 && s.longestSession.name === 'VANILLA');
  check('heure favorite', s.favoriteHour === 23, String(s.favoriteHour));
  check('classement des instances', s.instances.map((i) => i.id).join(',') === 'vanilla,fab,ancien', s.instances.map((i) => i.id).join(','));
  check('total depuis les instances', s.totalPlayTime === 7850 && s.totalLaunches === 5);
  check('dernières parties (récentes d’abord, serveur)', s.recent[0].instanceId === 'vanilla' && s.recent.find((r) => r.server)?.server === 'play.example.net');
  const wa = s.worlds.find((x) => x.world === 'Monde A');
  check('monde 1.13+', !!wa && wa.playTime === 3600 && wa.deaths === 3 && wa.mobKills === 12 && wa.blocksMined === 42 && wa.distanceKm === 2, JSON.stringify(wa));
  const wv = s.worlds.find((x) => x.world === 'Vieux');
  check('monde ancien format', !!wv && wv.playTime === 1200 && wv.distanceKm === 1 && wv.blocksMined === 5, JSON.stringify(wv));
  check('monde sans statistiques ignoré', !s.worlds.some((x) => x.world === 'Vide'));

  // ---------------------------------------------------------------- nettoyage : données simulées
  const ver = (id: string, j: object) => w(path.join(P.versions, id, `${id}.json`), { id, ...j });
  const L = (name: string, rel: string) => ({ name, downloads: { artifact: { path: rel, url: `https://example.invalid/${rel}`, sha1: '0', size: 3 } } });
  await ver('1.20.1', { assetIndex: { id: '5' }, javaVersion: { component: 'java-runtime-gamma', majorVersion: 17 }, libraries: [L('a:shared:1', 'a/shared/1/shared-1.jar')] });
  await w(path.join(P.versions, '1.20.1', '1.20.1.jar'), Buffer.alloc(1000));
  await ver('1.19.2', { assetIndex: { id: '1.19' }, javaVersion: { component: 'java-runtime-gamma', majorVersion: 17 }, libraries: [L('a:old:1', 'a/old/1/old-1.jar'), L('a:shared:1', 'a/shared/1/shared-1.jar')] });
  await w(path.join(P.versions, '1.19.2', '1.19.2.jar'), Buffer.alloc(2000));
  await ver('1.8.9', { assetIndex: { id: '1.8' }, libraries: [L('a:legacy:1', 'a/legacy/1/legacy-1.jar')] });
  await ver('fabric-loader-0.16.9-1.20.1', { inheritsFrom: '1.20.1', libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.9', url: 'https://maven.fabricmc.net/' }] });
  await ver('fabric-loader-0.15.0-1.20.1', { inheritsFrom: '1.20.1', libraries: [{ name: 'net.fabricmc:fabric-loader:0.15.0', url: 'https://maven.fabricmc.net/' }] });
  await ver('1.20.1-forge-47.4.0', {
    inheritsFrom: '1.20.1',
    libraries: [{ name: 'net.minecraftforge:forge:1.20.1-47.4.0:client', downloads: { artifact: { path: 'net/minecraftforge/forge/1.20.1-47.4.0/forge-1.20.1-47.4.0-client.jar', url: '' } } }],
    arguments: { jvm: ['-p', '${library_directory}/cpw/mods/bootstraplauncher/1.1.2/bootstraplauncher-1.1.2.jar${classpath_separator}${library_directory}/cpw/mods/securejarhandler/2.1.10/securejarhandler-2.1.10.jar'] },
  });
  await w(path.join(P.meta, 'loaders', 'forge-1.20.1-47.4.0.json'), { id: '1.20.1-forge-47.4.0', files: ['net/minecraftforge/installertools/1.4.1/installertools-1.4.1.jar'] });
  await ver('1.20.1-forge-47.2.0', { inheritsFrom: '1.20.1', libraries: [] });
  await w(path.join(P.meta, 'loaders', 'forge-1.20.1-47.2.0.json'), { id: '1.20.1-forge-47.2.0' });
  await ver('profil-maison', { inheritsFrom: '1.19.2', libraries: [] }); // inconnu : gardé, ainsi que son parent
  await fsp.mkdir(path.join(P.versions, 'dossier-sans-json'), { recursive: true });

  const libs: Record<string, boolean> = {
    'a/shared/1/shared-1.jar': true,
    'a/old/1/old-1.jar': true, // gardé : 1.19.2 est le parent du profil inconnu
    'a/legacy/1/legacy-1.jar': true,
    'net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar': true,
    'net/fabricmc/fabric-loader/0.15.0/fabric-loader-0.15.0.jar': false,
    'net/minecraftforge/forge/1.20.1-47.4.0/forge-1.20.1-47.4.0-client.jar': true,
    'net/minecraftforge/forge/1.20.1-47.4.0/forge-1.20.1-47.4.0-universal.jar': true, // protégé (dossier de la version gardée)
    'net/minecraftforge/forge/1.20.1-47.2.0/forge-1.20.1-47.2.0-client.jar': false,
    // Chargés par FML depuis le dossier des bibliothèques, absents du profil de version (cas réel de Forge 1.20.1)
    'net/minecraftforge/fmlcore/1.20.1-47.4.0/fmlcore-1.20.1-47.4.0.jar': true,
    'net/minecraftforge/javafmllanguage/1.20.1-47.4.0/javafmllanguage-1.20.1-47.4.0.jar': true,
    'net/minecraftforge/fmlcore/1.20.1-47.2.0/fmlcore-1.20.1-47.2.0.jar': false,
    'net/minecraftforge/installertools/1.4.1/installertools-1.4.1.jar': true, // listé dans le marqueur de la version gardée
    'net/minecraftforge/installertools/1.3.0/installertools-1.3.0.jar': false,
    'net/minecraft/client/1.20.1-20230612.114412/client-1.20.1-20230612.114412-srg.jar': true, // généré par l'installateur
    'cpw/mods/bootstraplauncher/1.1.2/bootstraplauncher-1.1.2.jar': true, // cité dans les arguments JVM
    'cpw/mods/securejarhandler/2.1.10/securejarhandler-2.1.10.jar': true,
    'de/oceanlabs/mcp/mcp_config/1.19.4/mcp_config-1.19.4.zip': false,
    'orphelin/x/1/x-1.jar': false,
  };
  for (const rel of Object.keys(libs)) await w(lib(rel), 'abc');

  // Ressources : index 5 gardé, 1.8 gardé (instance « ancien »), 1.19 gardé (profil inconnu), 1.16 orphelin
  const hash = (c: string) => c.repeat(40);
  await w(path.join(P.assets, 'indexes', '5.json'), { objects: { a: { hash: hash('a'), size: 1 } } });
  await w(path.join(P.assets, 'indexes', '1.8.json'), { objects: { b: { hash: hash('b'), size: 1 } } });
  await w(path.join(P.assets, 'indexes', '1.19.json'), { objects: { c: { hash: hash('c'), size: 1 } } });
  await w(path.join(P.assets, 'indexes', '1.16.json'), { objects: { d: { hash: hash('d'), size: 1 } } });
  for (const c of 'abcde') await w(path.join(P.assets, 'objects', c + c, hash(c)), 'x'.repeat(100));
  await w(path.join(P.assets, 'log_configs', 'client-1.12.xml'), '<x/>');

  // Runtimes : gamma (1.20.1 et 1.19.2), legacy (1.8.9) gardés ; delta inutilisé ; dossier sans marqueur ignoré
  for (const c of ['java-runtime-gamma', 'jre-legacy', 'java-runtime-delta']) {
    await w(path.join(P.runtimes, c, '.lithavo-runtime.json'), '{}');
    await w(path.join(P.runtimes, c, 'bin', 'java.exe'), Buffer.alloc(500));
  }
  await w(path.join(P.runtimes, 'manuel', 'bin', 'java.exe'), 'x');

  // Cache et journaux
  await w(path.join(P.cache, 'http', 'a.json'), 'x'.repeat(300));
  await w(path.join(P.cache, 'menu', 'garde.png'), 'x');
  await w(path.join(P.natives, 'abc', 'lwjgl.dll'), 'x');
  const old = Date.now() - 40 * DAY;
  const gd = gameDirOf('vanilla');
  await w(path.join(gd, 'logs', '2020-01-01-1.log.gz'), 'x', old);
  await w(path.join(gd, 'logs', 'recent-1.log.gz'), 'x');
  await w(path.join(gd, 'logs', 'latest.log'), 'x', old);
  await w(path.join(gd, 'crash-reports', 'crash-2020.txt'), 'x', old);
  await w(path.join(gd, 'crash-reports', 'crash-recent.txt'), 'x');
  await w(path.join(gd, 'hs_err_pid42.log'), 'x', old);
  await w(path.join(gd, 'saves', 'Monde A', 'vieux.txt'), 'x', old);
  await w(path.join(gd, 'screenshots', 'a.png'), 'x', old);

  const plan = await planCleanup();
  const cat = (id: string) => plan.categories.find((c) => c.id === id)!;
  check('aucun blocage hors partie', !plan.blocked, plan.blocked);
  check('versions inutilisées détectées', ['1.20.1-forge-47.2.0', 'fabric-loader-0.15.0-1.20.1'].every((v) => cat('versions').examples.includes(v)), cat('versions').examples.join(', '));
  check('profil inconnu et son parent gardés', !cat('versions').examples.some((v) => v === 'profil-maison' || v === '1.19.2'), cat('versions').examples.join(', '));
  check('assets : 1 index + 2 objets', cat('assets').count === 3, `${cat('assets').count} ${cat('assets').examples.join(', ')}`);
  check('runtimes : delta seulement', cat('runtimes').examples.join() === 'java-runtime-delta', cat('runtimes').examples.join());
  check('journaux : 1 ancien', cat('logs').count === 1, String(cat('logs').count));
  check('plantages : 2 anciens, décoché par défaut', cat('crashes').count === 2 && !cat('crashes').defaultOn, String(cat('crashes').count));

  const r = await runCleanup(['versions', 'assets', 'runtimes', 'cache', 'logs']);
  check('nettoyage sans erreur', r.errors.length === 0 && r.freed > 0, JSON.stringify(r));
  for (const [rel, keep] of Object.entries(libs)) check(`${keep ? 'gardé  ' : 'retiré '} ${rel}`, (await has(lib(rel))) === keep);
  check('version forge inutilisée retirée avec son marqueur', !(await has(path.join(P.versions, '1.20.1-forge-47.2.0'))) && !(await has(path.join(P.meta, 'loaders', 'forge-1.20.1-47.2.0.json'))));
  check('version forge utilisée et marqueur gardés', (await has(path.join(P.versions, '1.20.1-forge-47.4.0', '1.20.1-forge-47.4.0.json'))) && (await has(path.join(P.meta, 'loaders', 'forge-1.20.1-47.4.0.json'))));
  check('dossier de version incomplet ignoré', await has(path.join(P.versions, 'dossier-sans-json')));
  check('jar vanilla utilisé gardé', await has(path.join(P.versions, '1.20.1', '1.20.1.jar')));
  check('dossiers vides des bibliothèques supprimés', !(await has(lib('orphelin'))) && !(await has(lib('net/fabricmc/fabric-loader/0.15.0'))));
  check('objets gardés', (await has(path.join(P.assets, 'objects', 'aa', hash('a')))) && (await has(path.join(P.assets, 'objects', 'cc', hash('c')))));
  check('objets orphelins retirés', !(await has(path.join(P.assets, 'objects', 'dd', hash('d')))) && !(await has(path.join(P.assets, 'objects', 'ee'))));
  check('configs log4j gardées', await has(path.join(P.assets, 'log_configs', 'client-1.12.xml')));
  check('runtimes utilisés et manuels gardés', (await has(path.join(P.runtimes, 'java-runtime-gamma'))) && (await has(path.join(P.runtimes, 'jre-legacy'))) && (await has(path.join(P.runtimes, 'manuel'))));
  check('runtime inutilisé retiré', !(await has(path.join(P.runtimes, 'java-runtime-delta'))));
  check('cache vidé, panoramas gardés', !(await has(path.join(P.cache, 'http'))) && (await has(path.join(P.cache, 'menu', 'garde.png'))) && !(await has(P.natives)));
  check('vieux journal retiré, récents et latest.log gardés', !(await has(path.join(gd, 'logs', '2020-01-01-1.log.gz'))) && (await has(path.join(gd, 'logs', 'recent-1.log.gz'))) && (await has(path.join(gd, 'logs', 'latest.log'))));
  check('rapports de plantage non sélectionnés gardés', (await has(path.join(gd, 'crash-reports', 'crash-2020.txt'))) && (await has(path.join(gd, 'hs_err_pid42.log'))));
  check('mondes et captures intacts', (await has(path.join(gd, 'saves', 'Monde A', 'vieux.txt'))) && (await has(path.join(gd, 'screenshots', 'a.png'))));

  const again = await planCleanup();
  const left = again.categories.filter((c) => c.id !== 'crashes' && c.id !== 'cache').reduce((a, c) => a + c.count, 0);
  check('seconde analyse : plus rien à retirer', left === 0, again.categories.map((c) => `${c.id}:${c.count}`).join(' '));
  await runCleanup(['crashes']);
  check('rapports de plantage anciens retirés sur demande', !(await has(path.join(gd, 'crash-reports', 'crash-2020.txt'))) && (await has(path.join(gd, 'crash-reports', 'crash-recent.txt'))));

  console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests sont passés.');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
