// Vérifie l'écriture .zip en flux et les sauvegardes automatiques, sans lancer le jeu :
//   LITHAVO_ROOT=<dossier de test> node dist-test/test-autobackup.js
// Crée une instance jetable, un monde avec des fichiers binaires, puis vérifie : archive lisible
// et identique octet pour octet, session.lock exclu, pas de doublon au premier lancement, nouvelle
// copie seulement si le monde a changé, rotation à N copies, sauvegardes manuelles préservées.
import path from 'node:path';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import { setRoot } from '../src/main/util';
import { loadSettings, setSettings } from '../src/main/settings';
import { createInstance, deleteInstance, gameDirOf, loadInstances, updateInstance } from '../src/main/instances';
import { autoBackupWorlds } from '../src/main/content/autobackup';
import { backupsDir, listBackups } from '../src/main/content/worlds';
import { zipDirectory } from '../src/main/content/zipwrite';

const root = process.env.LITHAVO_ROOT;
if (!root) throw new Error('LITHAVO_ROOT requis (ne pas tester sur les données réelles)');
setRoot(root);
let failures = 0;
function check(name: string, ok: boolean, info = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${info ? ` — ${info}` : ''}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await loadSettings();
  await loadInstances();
  await setSettings({ autoBackup: true, autoBackupKeep: 3 });
  const inst = await createInstance({ name: `Test sauvegarde ${Date.now()}`, gameVersion: '1.21.1', loader: 'vanilla', install: false } as any);
  const id = inst.id;
  try {
    const world = path.join(gameDirOf(id), 'saves', 'Mon monde é');
    await fsp.mkdir(path.join(world, 'region'), { recursive: true });
    await fsp.mkdir(path.join(world, 'vide'), { recursive: true });
    const files: Record<string, Buffer> = {
      'level.dat': crypto.randomBytes(1500),
      'region/r.0.0.mca': Buffer.concat([crypto.randomBytes(300_000), Buffer.alloc(700_000, 7)]),
      'region/r.-1.0.mca': Buffer.alloc(0),
      'icon.png': crypto.randomBytes(5000),
    };
    for (const [f, b] of Object.entries(files)) await fsp.writeFile(path.join(world, f), b);
    await fsp.writeFile(path.join(world, 'session.lock'), '☃');

    // 1) zipDirectory seul : contenu identique
    const z = path.join(root!, 'zipwrite-test.zip');
    const r = await zipDirectory(world, z, { root: 'Mon monde é' });
    const zip = new AdmZip(z);
    let same = true;
    for (const [f, b] of Object.entries(files)) {
      const e = zip.getEntry(`Mon monde é/${f}`);
      if (!e || !e.getData().equals(b)) {
        same = false;
        console.log('   différent :', f);
      }
    }
    check('zip en flux lisible et identique', same, `${r.files} fichiers, ${r.size} octets`);
    check('dossier vide conservé', !!zip.getEntry('Mon monde é/vide/'));
    check('nom accentué en UTF-8', zip.getEntries().some((e) => e.entryName.startsWith('Mon monde é/')));
    await fsp.rm(z);

    // 2) premier lancement : une copie, sans session.lock
    const a = await autoBackupWorlds(id, 'first-launch');
    check('premier lancement : 1 monde sauvegardé', a.saved.length === 1, a.saved.join(', '));
    const first = new AdmZip(path.join(backupsDir(id), a.saved[0]));
    check('session.lock exclu', !first.getEntry('Mon monde é/session.lock'));
    check('level.dat présent', !!first.getEntry('Mon monde é/level.dat'));
    const b = await autoBackupWorlds(id, 'first-launch');
    check('premier lancement suivant : rien à refaire', b.saved.length === 0);

    // 3) après une partie sans modification : rien
    const c = await autoBackupWorlds(id, 'after-session');
    check('monde inchangé : pas de nouvelle copie', c.saved.length === 0);

    // 4) sauvegarde manuelle (ne doit jamais être supprimée par la rotation)
    await fsp.writeFile(path.join(backupsDir(id), 'Mon monde é_manuelle.zip'), 'x');

    // 5) modifications successives → rotation à 3
    for (let i = 0; i < 5; i++) {
      await sleep(1100); // horodatage à la seconde dans le nom
      await fsp.writeFile(path.join(world, 'level.dat'), crypto.randomBytes(1500));
      const d = await autoBackupWorlds(id, 'after-session');
      if (d.saved.length !== 1) check(`modification ${i + 1} sauvegardée`, false, JSON.stringify(d));
    }
    const list = await listBackups(id);
    const autos = list.filter((x: any) => x.auto);
    check('rotation : 3 sauvegardes automatiques gardées', autos.length === 3, autos.map((x: any) => x.file).join(', '));
    check('sauvegarde manuelle préservée', list.some((x: any) => x.file === 'Mon monde é_manuelle.zip' && !x.auto));

    // 6) désactivé pour l'instance → rien
    await updateInstance(id, { autoBackup: false });
    await sleep(1100);
    await fsp.writeFile(path.join(world, 'level.dat'), crypto.randomBytes(1500));
    const e = await autoBackupWorlds(id, 'after-session');
    check('désactivé par instance : aucune copie', e.saved.length === 0);

    // 7) appels simultanés → une seule exécution
    await updateInstance(id, { autoBackup: true });
    const [p1, p2] = [autoBackupWorlds(id, 'after-session'), autoBackupWorlds(id, 'after-session')];
    check('appels simultanés dédupliqués', p1 === p2 && (await p1).saved.length === 1);
  } finally {
    await deleteInstance(id).catch(() => {});
    await fsp.rm(backupsDir(id), { recursive: true, force: true });
    await setSettings({ autoBackupKeep: 5 });
  }
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
