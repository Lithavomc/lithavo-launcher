// Tests de l'import depuis d'autres launchers, sur des installations simulées (aucune donnée réelle copiée).
//   LITHAVO_ROOT=<dossier de test> node dist-test/test-import.js
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setRoot } from '../src/main/util';
import { loadSettings } from '../src/main/settings';
import { deleteInstance, gameDirOf, getConfig, loadInstances } from '../src/main/instances';
import { defaultRoots, detectSources, parseCurseForgeLoader, parseVersionId, runImport, scanFolder } from '../src/main/content/importers';
import type { ImportCandidate } from '../src/shared/types';

const root = process.env.LITHAVO_ROOT;
if (!root) throw new Error('LITHAVO_ROOT requis');
setRoot(root);
let failures = 0;
function check(name: string, ok: boolean, info = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${info ? ` — ${info}` : ''}`);
}
const w = async (p: string, data: string | object) => {
  await fsp.mkdir(path.dirname(p), { recursive: true });
  await fsp.writeFile(p, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
};
const hashTree = async (dir: string) => {
  const h = crypto.createHash('sha1');
  const walk = async (d: string) => {
    for (const e of (await fsp.readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else {
        const st = await fsp.stat(p);
        h.update(`${p}|${st.size}|${st.mtimeMs}|`);
        h.update(await fsp.readFile(p));
      }
    }
  };
  await walk(dir);
  return h.digest('hex');
};

function parsing() {
  const v: [string, string | undefined, ReturnType<typeof parseVersionId>][] = [
    ['fabric-loader-0.16.9-1.21.1', undefined, { loader: 'fabric', loaderVersion: '0.16.9', gameVersion: '1.21.1' }],
    ['quilt-loader-0.27.1-1.21.1', undefined, { loader: 'quilt', loaderVersion: '0.27.1', gameVersion: '1.21.1' }],
    ['neoforge-21.1.77', undefined, { loader: 'neoforge', loaderVersion: '21.1.77', gameVersion: '1.21.1' }],
    ['neoforge-21.0.167', undefined, { loader: 'neoforge', loaderVersion: '21.0.167', gameVersion: '1.21' }],
    ['neoforge-20.4.237', '1.20.4', { loader: 'neoforge', loaderVersion: '20.4.237', gameVersion: '1.20.4' }],
    ['1.20.1-forge-47.3.0', undefined, { loader: 'forge', loaderVersion: '47.3.0', gameVersion: '1.20.1' }],
    ['1.12.2-forge1.12.2-14.23.5.2847', undefined, { loader: 'forge', loaderVersion: '14.23.5.2847', gameVersion: '1.12.2' }],
    ['1.12.2-forge-14.23.5.2860', undefined, { loader: 'forge', loaderVersion: '14.23.5.2860', gameVersion: '1.12.2' }],
    ['1.7.10-Forge10.13.4.1614-1.7.10', undefined, { loader: 'forge', loaderVersion: '10.13.4.1614', gameVersion: '1.7.10' }],
    ['1.20.1-OptiFine_HD_U_I6', undefined, { loader: 'vanilla', gameVersion: '1.20.1', optifine: true }],
    ['1.21.1', undefined, { loader: 'vanilla', gameVersion: '1.21.1' }],
    ['24w14a', undefined, { loader: 'vanilla', gameVersion: '24w14a' }],
    ['mon-profil-perso', '1.19.4', { loader: 'vanilla', gameVersion: '1.19.4' }],
  ];
  for (const [id, inh, want] of v) {
    const got = parseVersionId(id, inh);
    check(`version « ${id} »`, JSON.stringify({ ...want }) === JSON.stringify(Object.fromEntries(Object.entries(got).filter(([, x]) => x !== undefined))), JSON.stringify(got));
  }
  const cf: [string, number | undefined, string][] = [
    ['forge-47.3.0', 1, 'forge 47.3.0'],
    ['neoforge-21.1.77', 6, 'neoforge 21.1.77'],
    ['fabric-0.16.9-1.21.1', 4, 'fabric 0.16.9'],
    ['quilt-0.27.1-1.21.1', 5, 'quilt 0.27.1'],
    ['', 4, 'fabric undefined'],
  ];
  for (const [n, t, want] of cf) {
    const r = parseCurseForgeLoader(n, t);
    check(`CurseForge « ${n || '(vide)'} »`, `${r.loader} ${r.loaderVersion}` === want, `${r.loader} ${r.loaderVersion}`);
  }
}

async function fixtures(base: string) {
  // ---------------- launcher officiel
  const mc = path.join(base, 'official', '.minecraft');
  const custom = path.join(base, 'official', 'games', 'fabric');
  await w(path.join(mc, 'launcher_profiles.json'), {
    profiles: {
      a1: { name: 'Mon Fabric', type: 'custom', lastVersionId: 'fabric-loader-0.16.9-1.21.1', gameDir: custom, javaArgs: '-Xmx6G -XX:+UseG1GC', lastUsed: '2026-11-30T18:00:00.000Z' },
      a2: { name: '', type: 'latest-release', lastVersionId: 'latest-release', lastUsed: '2026-11-01T10:00:00.000Z' },
      a3: { name: 'Forge moderne', type: 'custom', lastVersionId: '1.20.1-forge-47.3.0' },
      a4: { name: 'Vieux Forge', type: 'custom', lastVersionId: '1.12.2-forge1.12.2-14.23.5.2847' },
      a5: { name: 'OptiFine', type: 'custom', lastVersionId: '1.20.1-OptiFine_HD_U_I6' },
      a6: { name: 'NeoForge', type: 'custom', lastVersionId: 'neoforge-21.1.77' },
    },
  });
  // Le même profil vu par la version Microsoft Store du launcher : dédoublonné
  await w(path.join(mc, 'launcher_profiles_microsoft_store.json'), {
    profiles: { b1: { name: 'Mon Fabric', type: 'custom', lastVersionId: 'fabric-loader-0.16.9-1.21.1', gameDir: custom } },
  });
  await w(path.join(mc, 'versions', 'neoforge-21.1.77', 'neoforge-21.1.77.json'), { id: 'neoforge-21.1.77', inheritsFrom: '1.21.1' });
  await w(path.join(mc, 'saves', 'Monde partagé', 'level.dat'), 'x'.repeat(2000));
  await w(path.join(mc, 'options.txt'), 'lang:en_us\nfov:0.5\n');
  await w(path.join(custom, 'mods', 'sodium.jar'), 'jar-a');
  await w(path.join(custom, 'mods', 'lithium.jar.disabled'), 'jar-b');
  await w(path.join(custom, 'config', 'sodium-options.json'), '{"quality":{}}');
  await w(path.join(custom, 'saves', 'Survie', 'level.dat'), 'level');
  await w(path.join(custom, 'saves', 'Survie', 'region', 'r.0.0.mca'), 'r'.repeat(5000));
  await w(path.join(custom, 'saves', 'Survie', 'session.lock'), '☃');
  await w(path.join(custom, 'options.txt'), 'lang:de_de\nkey_key.jump:key.keyboard.space\n');
  await w(path.join(custom, 'servers.dat'), 'nbt');
  await w(path.join(custom, 'screenshots', '2026-11-30_18.00.00.png'), 'png');

  // ---------------- Prism Launcher (InstanceDir personnalisé) + instance MultiMC ancienne
  const prism = path.join(base, 'PrismLauncher');
  await w(path.join(prism, 'prismlauncher.cfg'), '[General]\nInstanceDir=mes-instances\nLanguage=fr\n');
  const pi = path.join(prism, 'mes-instances', 'Pack NeoForge');
  await w(path.join(pi, 'instance.cfg'), '[General]\nname=Pack NeoForge\ntotalTimePlayed=7260\nlastLaunchTime=1764525600000\nOverrideMemory=true\nMaxMemAlloc=8192\nInstanceType=OneSix\n');
  await w(path.join(pi, 'mmc-pack.json'), {
    components: [
      { uid: 'org.lwjgl3', version: '3.3.3' },
      { uid: 'net.minecraft', version: '1.21.1' },
      { uid: 'net.neoforged', version: '21.1.77' },
    ],
    formatVersion: 1,
  });
  await w(path.join(pi, 'minecraft', 'mods', 'create.jar'), 'jar-c');
  await w(path.join(pi, 'minecraft', 'kubejs', 'startup_scripts', 'a.js'), '// script');
  const old = path.join(prism, 'mes-instances', 'Vieille 1.8.9');
  await w(path.join(old, 'instance.cfg'), '[General]\nname="Vieille 1.8.9 \\"PvP\\""\nIntendedVersion=1.8.9\n');
  await w(path.join(old, '.minecraft', 'options.txt'), 'lang:fr_FR\n');
  await w(path.join(prism, 'mes-instances', '_LAUNCHER_TEMP', 'instance.cfg'), 'name=temp\nIntendedVersion=1.0\n');

  // ---------------- CurseForge
  const cf = path.join(base, 'curseforge', 'minecraft', 'Instances');
  await w(path.join(cf, 'All the Mods', 'minecraftinstance.json'), {
    name: 'All the Mods 10',
    gameVersion: '1.21.1',
    baseModLoader: { name: 'neoforge-21.1.77', minecraftVersion: '1.21.1', type: 6 },
    lastPlayed: '2026-12-01T20:00:00Z',
    installedModpack: { addonID: 123 },
    allocatedMemory: 10240,
  });
  await w(path.join(cf, 'All the Mods', 'mods', 'atm.jar'), 'jar-d');
  await w(path.join(cf, 'Fabric simple', 'minecraftinstance.json'), { name: 'Fabric simple', gameVersion: '1.21.1', baseModLoader: { name: 'fabric-0.16.9-1.21.1', type: 4 } });
  await w(path.join(cf, 'Dossier quelconque', 'readme.txt'), 'rien');
  return { mc, custom, prism, pi, old, cf };
}

async function main() {
  const mk = process.argv.find((a) => a.startsWith('--make-fixtures='));
  if (mk) {
    const fx = await fixtures(mk.slice('--make-fixtures='.length));
    console.log(JSON.stringify({ official: [fx.mc], prism: [fx.prism], curseforge: [fx.cf] }));
    return;
  }
  await loadSettings();
  await loadInstances();
  console.log('— lecture des versions');
  parsing();
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'lithavo-import-'));
  const created: string[] = [];
  try {
    const fx = await fixtures(base);
    console.log('— détection');
    const sources = await detectSources({ official: [fx.mc], prism: [fx.prism], curseforge: [fx.cf] });
    const by = (s: string) => sources.find((x) => x.source === s)!;
    const off = by('official').candidates;
    const find = (list: ImportCandidate[], name: string) => list.find((c) => c.name === name)!;
    check('officiel : 6 profils, doublon Microsoft Store ignoré', off.length === 6, off.map((c) => c.name).join(', '));
    const fab = find(off, 'Mon Fabric');
    check('officiel : profil Fabric lu', fab?.loader === 'fabric' && fab.loaderVersion === '0.16.9' && fab.gameVersion === '1.21.1' && fab.gameDir === fx.custom);
    check('officiel : mémoire -Xmx6G → 6144 Mo', fab?.memoryMax === 6144);
    check('officiel : éléments mesurés', ['mods', 'config', 'saves', 'options', 'servers', 'screenshots'].every((p) => fab.parts.some((x) => x.id === p)) && fab.parts.find((p) => p.id === 'mods')!.count === 2 && fab.parts.find((p) => p.id === 'saves')!.count === 1, fab.parts.map((p) => `${p.id}:${p.count ?? ''}:${p.size}`).join(' '));
    check('officiel : captures décochées par défaut', fab.parts.find((p) => p.id === 'screenshots')!.defaultOn === false);
    const latest = off.find((c) => c.name.startsWith('Dernière version'));
    check('officiel : « dernière version » résolue via le manifeste', !!latest && /^\d+\.\d+/.test(latest.gameVersion), latest?.gameVersion);
    check('officiel : dossier .minecraft partagé signalé', !!latest?.shared && latest.warnings.some((x) => x.includes('partagé')) && !fab.shared);
    check('officiel : OptiFine signalé, instance vanilla', find(off, 'OptiFine')?.loader === 'vanilla' && find(off, 'OptiFine').warnings.some((x) => x.includes('OptiFine')));
    check('officiel : NeoForge via inheritsFrom', find(off, 'NeoForge')?.gameVersion === '1.21.1' && find(off, 'NeoForge').loaderVersion === '21.1.77');
    check('officiel : Forge 1.12.2 ancien format', find(off, 'Vieux Forge')?.loaderVersion === '14.23.5.2847' && find(off, 'Vieux Forge').gameVersion === '1.12.2');
    check('officiel : profils les plus récents en premier', off[0].name === 'Mon Fabric');

    const pr = by('prism');
    check('Prism : nom du launcher et InstanceDir personnalisé', pr.label === 'Prism Launcher' && pr.candidates.length === 2, pr.candidates.map((c) => c.name).join(', '));
    const neo = find(pr.candidates, 'Pack NeoForge');
    check('Prism : composants mmc-pack (NeoForge 21.1.77, 1.21.1)', neo?.loader === 'neoforge' && neo.loaderVersion === '21.1.77' && neo.gameVersion === '1.21.1');
    check('Prism : temps de jeu (secondes), dernière partie, mémoire', neo.playTime === 7260 && neo.lastPlayed === 1764525600000 && neo.memoryMax === 8192);
    check('Prism : dossier « minecraft » sans point, kubejs dans la configuration', neo.gameDir.endsWith(`${path.sep}minecraft`) && neo.parts.some((p) => p.id === 'config'));
    const old = pr.candidates.find((c) => c.gameVersion === '1.8.9');
    check('MultiMC ancien : IntendedVersion et nom entre guillemets', !!old && old.loader === 'vanilla' && old.name === 'Vieille 1.8.9 "PvP"', old?.name);

    const cf = by('curseforge').candidates;
    check('CurseForge : 2 instances (dossier sans manifeste ignoré)', cf.length === 2, cf.map((c) => c.name).join(', '));
    const atm = find(cf, 'All the Mods 10');
    check('CurseForge : NeoForge, mémoire, avertissement modpack', atm?.loader === 'neoforge' && atm.loaderVersion === '21.1.77' && atm.memoryMax === 10240 && atm.warnings.length === 1);
    check('CurseForge : Fabric', find(cf, 'Fabric simple')?.loader === 'fabric' && find(cf, 'Fabric simple').loaderVersion === '0.16.9');

    console.log('— dossier choisi à la main');
    check('dossier .minecraft reconnu', (await scanFolder(fx.mc))?.source === 'official');
    check('instance Prism seule reconnue', (await scanFolder(fx.pi))?.candidates[0]?.name === 'Pack NeoForge');
    check('dossier d’instances reconnu', (await scanFolder(path.join(fx.prism, 'mes-instances')))?.candidates.length === 2);
    check('instance CurseForge seule reconnue', (await scanFolder(path.join(fx.cf, 'All the Mods')))?.candidates[0]?.name === 'All the Mods 10');
    check('dossier sans rapport : rien', (await scanFolder(path.join(fx.cf, 'Dossier quelconque'))) === null);

    console.log('— import');
    const before = await hashTree(base);
    const r = await runImport([
      { candidate: fab, parts: fab.parts.filter((p) => p.defaultOn).map((p) => p.id) },
      { candidate: neo, parts: neo.parts.map((p) => p.id), name: 'Pack NeoForge importé' },
    ]);
    created.push(...r.created.map((c) => c.id));
    check('2 instances créées sans erreur', r.created.length === 2 && r.errors.length === 0, JSON.stringify(r));
    const a = getConfig(r.created[0].id);
    const gdA = gameDirOf(a.id);
    check('instance Fabric : version, loader, mémoire, origine', a.gameVersion === '1.21.1' && a.loader === 'fabric' && a.loaderVersion === '0.16.9' && a.memoryMax === 6144 && a.importedFrom === fab.key);
    check('mods copiés (désactivés compris)', fs.existsSync(path.join(gdA, 'mods', 'sodium.jar')) && fs.existsSync(path.join(gdA, 'mods', 'lithium.jar.disabled')));
    check('monde copié, session.lock ignoré', fs.existsSync(path.join(gdA, 'saves', 'Survie', 'region', 'r.0.0.mca')) && !fs.existsSync(path.join(gdA, 'saves', 'Survie', 'session.lock')));
    check('options.txt d’origine (remplace le français par défaut)', (await fsp.readFile(path.join(gdA, 'options.txt'), 'utf8')).includes('lang:de_de'));
    check('servers.dat et config copiés', fs.existsSync(path.join(gdA, 'servers.dat')) && fs.existsSync(path.join(gdA, 'config', 'sodium-options.json')));
    check('captures non copiées (décochées)', !fs.existsSync(path.join(gdA, 'screenshots', '2026-11-30_18.00.00.png')));
    const b = getConfig(r.created[1].id);
    check('instance Prism : nom choisi, temps de jeu, dernière partie', b.name === 'Pack NeoForge importé' && b.playTime === 7260 && b.lastPlayed === 1764525600000 && b.loader === 'neoforge');
    check('kubejs copié', fs.existsSync(path.join(gameDirOf(b.id), 'kubejs', 'startup_scripts', 'a.js')));
    check('instances d’origine intactes', (await hashTree(base)) === before);
    const again = await detectSources({ official: [fx.mc], prism: [fx.prism], curseforge: [fx.cf] });
    check('déjà importée signalée', again.find((s) => s.source === 'official')!.candidates.find((c) => c.key === fab.key)?.alreadyImported === a.name);
  } finally {
    for (const id of created) await deleteInstance(id).catch(() => {});
    await fsp.rm(base, { recursive: true, force: true });
  }

  console.log('— launchers réellement installés sur ce PC (lecture seule, nombres seulement)');
  const real = await detectSources(defaultRoots());
  for (const s of real) console.log(`      ${s.label} : ${s.candidates.length} instance(s)`);
  check('détection sur ce PC terminée', true, real.length ? `${real.length} source(s)` : 'aucun launcher aux emplacements habituels');

  console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests sont passés');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
