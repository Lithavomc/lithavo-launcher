// Vérifie la reprise des données de l'ancien nom du launcher, sans toucher aux vraies données :
//   node dist-test/test-legacy.js <dossier de test vide>
// dossier de données renommé → fichiers internes et réglages repris → deuxième passage sans effet →
// pack d'écran titre de l'ancien nom retiré (dossier et options.txt), pack homonyme de l'utilisateur conservé →
// logo LITHAVO rendu (PNG écrit dans le dossier de test).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { chooseRoot, migrateLegacyFiles, LEGACY_PACK } from '../src/main/legacy';
import { setRoot } from '../src/main/util';
import { applyMenuPack, PACK_NAME } from '../src/main/menu/pack';
import { renderLogo } from '../src/main/menu/logo';

const base = path.resolve(process.argv[2] || 'legacy-test');
let failures = 0;
function check(name: string, ok: boolean, info = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${info ? ` — ${info}` : ''}`);
}
const w = (p: string, data: string | Buffer) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};
const json = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));

async function main() {
  fs.rmSync(base, { recursive: true, force: true });
  const appData = path.join(base, 'AppData');
  const old = path.join(appData, 'StrataLauncher');
  const inst = path.join(old, 'instances', 'Mon-monde');
  w(path.join(old, 'settings.json'), JSON.stringify({ menuLayout: 'strata', theme: 'dark' }));
  w(path.join(inst, 'instance.json'), JSON.stringify({ id: 'Mon-monde', name: 'Mon monde', strataOverlay: false }));
  w(path.join(inst, 'strata-notes.txt'), 'mes notes');
  w(path.join(inst, 'strata-profiles.json'), '[]');
  w(path.join(inst, '.strata-mods.json'), '{}');
  w(path.join(inst, '.minecraft', 'saves', 'Monde', 'level.dat'), 'monde');
  w(path.join(old, 'runtimes', 'java-runtime-delta', '.strata-runtime.json'), '{"v":1}');
  w(path.join(old, 'electron', 'Local State'), '{}');

  // 1) dossier de données
  const c = chooseRoot(appData, 'LithavoLauncher');
  const root = path.join(appData, 'LithavoLauncher');
  check('dossier de données renommé', c.root === root && fs.existsSync(root) && !fs.existsSync(old), c.note);
  check('monde conservé', fs.readFileSync(path.join(root, 'instances', 'Mon-monde', '.minecraft', 'saves', 'Monde', 'level.dat'), 'utf8') === 'monde');
  check('clé de chiffrement des comptes conservée (electron/Local State)', fs.existsSync(path.join(root, 'electron', 'Local State')));

  // 2) fichiers internes et réglages
  migrateLegacyFiles(root);
  const ni = path.join(root, 'instances', 'Mon-monde');
  check('notes reprises', fs.readFileSync(path.join(ni, 'lithavo-notes.txt'), 'utf8') === 'mes notes' && !fs.existsSync(path.join(ni, 'strata-notes.txt')));
  check('profils et cache repris', fs.existsSync(path.join(ni, 'lithavo-profiles.json')) && fs.existsSync(path.join(ni, '.lithavo-mods.json')));
  const cfg = json(path.join(ni, 'instance.json'));
  check('réglage d’overlay de l’instance repris', cfg.lithavoOverlay === false && !('strataOverlay' in cfg), JSON.stringify(cfg));
  check('marqueur du Java téléchargé repris', fs.existsSync(path.join(root, 'runtimes', 'java-runtime-delta', '.lithavo-runtime.json')));
  const s = json(path.join(root, 'settings.json'));
  check('disposition d’écran titre reprise', s.menuLayout === 'lithavo' && s.theme === 'dark', JSON.stringify(s));

  // 3) deuxième passage : rien ne bouge, pas d'erreur
  const before = fs.readFileSync(path.join(ni, 'instance.json'), 'utf8');
  migrateLegacyFiles(root);
  const again = chooseRoot(appData, 'LithavoLauncher');
  check('deuxième démarrage sans effet', again.root === root && !again.note && fs.readFileSync(path.join(ni, 'instance.json'), 'utf8') === before);

  // 4) les deux dossiers existent : le nouveau est utilisé, l'ancien n'est pas touché
  w(path.join(old, 'settings.json'), '{}');
  const both = chooseRoot(appData, 'LithavoLauncher');
  check('ancien dossier recréé ensuite : ignoré, intact', both.root === root && fs.existsSync(path.join(old, 'settings.json')));

  // 5) pack d'écran titre généré sous l'ancien nom
  setRoot(root);
  const id = 'fake-1.21.1';
  const jar = new AdmZip();
  jar.addFile('version.json', Buffer.from(JSON.stringify({ pack_version: { resource: 34 }, world_version: 3955 })));
  jar.addFile('assets/minecraft/textures/gui/sprites/widget/button.png', Buffer.from('x'));
  const png = Buffer.alloc(32);
  png.writeUInt32BE(1024, 16);
  png.writeUInt32BE(256, 20);
  jar.addFile('assets/minecraft/textures/gui/title/minecraft.png', png);
  w(path.join(root, 'meta', 'versions', id, `${id}.jar`), jar.toBuffer());

  const gameDir = path.join(ni, '.minecraft');
  const opt = path.join(gameDir, 'options.txt');
  const legacyDir = path.join(gameDir, 'resourcepacks', LEGACY_PACK.name);
  w(path.join(legacyDir, LEGACY_PACK.marker), '{}');
  w(path.join(legacyDir, 'pack.mcmeta'), '{}');
  w(opt, `version:3955\nfov:0.25\nresourcePacks:["vanilla","file/${LEGACY_PACK.name}","file/Mon pack.zip"]\nlang:fr_fr\n`);
  const r = await applyMenuPack({ gameDir, vanillaId: id, enabled: true, theme: 'vanilla', accent: '#7c6cff', buttons: true, splashes: true, logo: true });
  const o = fs.readFileSync(opt, 'utf8');
  check('nouveau pack généré', r.status === 'applied' && fs.existsSync(path.join(gameDir, 'resourcepacks', PACK_NAME)), r.detail);
  check('ancien pack retiré', !fs.existsSync(legacyDir));
  check('options.txt : ancien pack remplacé, autres réglages conservés', o.includes(`resourcePacks:["vanilla","file/${PACK_NAME}","file/Mon pack.zip"]`) && o.includes('fov:0.25') && o.includes('lang:fr_fr'), o.match(/resourcePacks:.*/)?.[0]);
  const meta = json(path.join(gameDir, 'resourcepacks', PACK_NAME, 'pack.mcmeta'));
  check('description du pack au nouveau nom', /Lithavo/.test(meta.pack.description) && !/Strata/.test(meta.pack.description), meta.pack.description);
  const icon = fs.readFileSync(path.join(gameDir, 'resourcepacks', PACK_NAME, 'pack.png'));
  w(path.join(base, 'pack-icon.png'), icon);
  check('icône du pack (logo) : PNG 64×64', icon.readUInt32BE(16) === 64 && icon.readUInt32BE(20) === 64, path.join(base, 'pack-icon.png'));

  // un dossier « Strata Menu » créé par l'utilisateur (sans marqueur) n'est jamais supprimé
  w(path.join(legacyDir, 'pack.mcmeta'), '{"perso":true}');
  await applyMenuPack({ gameDir, vanillaId: id, enabled: false, theme: 'vanilla', accent: '#7c6cff', buttons: true, splashes: true, logo: true });
  check('dossier homonyme de l’utilisateur conservé', fs.existsSync(path.join(legacyDir, 'pack.mcmeta')));

  // 6) logo
  const logo = renderLogo('#7c6cff', 'modern');
  w(path.join(base, 'logo-modern.png'), logo.logo);
  w(path.join(base, 'logo-legacy.png'), renderLogo('#3fb68b', 'legacy').logo);
  check('logo rendu', logo.logo.length > 1000, path.join(base, 'logo-modern.png'));

  console.log(failures ? `${failures} échec(s)` : 'Tout est OK');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
