// Vérifie le cycle de vie du pack « Lithavo Menu » sans lancer le jeu :
//   node dist-test/test-menu-pack.js <versionMinecraft déjà installée>
// génération → inchangé → désactivation (pack retiré, options.txt nettoyé, options de
// l'utilisateur conservées) → dossier homonyme créé par l'utilisateur jamais modifié.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { setRoot } from '../src/main/util';
import { applyMenuPack, PACK_NAME } from '../src/main/menu/pack';

const root = process.env.LITHAVO_ROOT || path.join(process.env.APPDATA || '.', 'LithavoLauncher');
setRoot(root);
const mc = process.argv[2] || '1.21.1';
let failures = 0;
function check(name: string, ok: boolean, info = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${info ? ` — ${info}` : ''}`);
}

async function main() {
  const gameDir = path.join(root, 'test-instances', `pack-${mc}-${Date.now()}`);
  await fsp.mkdir(gameDir, { recursive: true });
  const opt = path.join(gameDir, 'options.txt');
  await fsp.writeFile(opt, 'version:3955\nfov:0.25\nresourcePacks:["vanilla","file/Mon pack.zip"]\nlang:fr_fr\n');
  const base = { gameDir, vanillaId: mc, theme: 'aurora' as const, accent: '#7c6cff', buttons: true, splashes: true };
  const dir = path.join(gameDir, 'resourcepacks', PACK_NAME);

  const a = await applyMenuPack({ ...base, enabled: true });
  let o = await fsp.readFile(opt, 'utf8');
  check('génération', a.status === 'applied', a.detail);
  // 1.13+ : juste après « vanilla » ; 1.12 et avant : premier de la liste (priorité la plus basse)
  const order = /resourcePacks:\["vanilla","file\/Lithavo Menu","file\/Mon pack\.zip"\]/.test(o) || /resourcePacks:\["Lithavo Menu",/.test(o);
  check("pack sous les packs de l'utilisateur", order, o.match(/resourcePacks:.*/)?.[0]);
  check('autres options conservées', o.includes('fov:0.25') && o.includes('lang:fr_fr'));

  const b = await applyMenuPack({ ...base, enabled: true });
  check('deuxième lancement : rien à refaire', b.status === 'unchanged', b.detail);

  const c = await applyMenuPack({ ...base, enabled: true, theme: 'dusk' });
  check('changement de thème : pack régénéré', c.status === 'applied', c.detail);

  const d = await applyMenuPack({ ...base, enabled: false });
  o = await fsp.readFile(opt, 'utf8');
  const gone = await fsp.stat(dir).then(() => false, () => true);
  check('désactivation : pack retiré', d.status === 'removed' && gone, d.detail);
  check('désactivation : options.txt nettoyé', /resourcePacks:\["vanilla","file\/Mon pack\.zip"\]/.test(o), o.match(/resourcePacks:.*/)?.[0]);

  // Dossier homonyme sans marqueur Lithavo : ne doit jamais être modifié ni supprimé
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'pack.mcmeta'), '{"pack":{"pack_format":1,"description":"à moi"}}');
  const e = await applyMenuPack({ ...base, enabled: true });
  const kept = await fsp.readFile(path.join(dir, 'pack.mcmeta'), 'utf8').catch(() => '');
  check('dossier de l\'utilisateur non modifié (activation)', e.status === 'skipped' && kept.includes('à moi'), e.detail);
  const f = await applyMenuPack({ ...base, enabled: false });
  const kept2 = await fsp.readFile(path.join(dir, 'pack.mcmeta'), 'utf8').catch(() => '');
  check('dossier de l\'utilisateur non supprimé (désactivation)', kept2.includes('à moi'), f.detail);

  await fsp.rm(gameDir, { recursive: true, force: true });
  console.log(failures ? `RESULT ${failures} échec(s)` : 'RESULT tout est bon');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error('RESULT FAIL', e);
  process.exit(1);
});
