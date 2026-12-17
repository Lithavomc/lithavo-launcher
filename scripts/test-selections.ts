// Tests : profils de mods (hors-ligne) et sélections Lithavo (Modrinth en direct, téléchargements réels).
//   LITHAVO_ROOT=<dossier de test> node dist-test/test-selections.js [--no-install]
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { setRoot } from '../src/main/util';
import { loadSettings } from '../src/main/settings';
import { createInstance, deleteInstance, gameDirOf, loadInstances, updateLoaderToLatest } from '../src/main/instances';
import { applyProfile, deleteProfile, listProfiles, renameProfile, saveProfile } from '../src/main/content/profiles';
import { installSelection, preselectShaderPack, suggestSelection } from '../src/main/content/optimize';
import { checkInstanceMods } from '../src/main/content/modcheck';
import { listContent } from '../src/main/content/local';
import type { SelectionId } from '../src/shared/types';

const root = process.env.LITHAVO_ROOT;
if (!root) throw new Error('LITHAVO_ROOT requis');
setRoot(root);
const noInstall = process.argv.includes('--no-install');
let failures = 0;
function check(name: string, ok: boolean, info = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${info ? ` — ${info}` : ''}`);
}
const jar = (dir: string, name: string, id: string, version: string) => {
  const z = new AdmZip();
  z.addFile('fabric.mod.json', Buffer.from(JSON.stringify({ schemaVersion: 1, id, version, name: id.toUpperCase() })));
  z.writeZip(path.join(dir, name));
};
const state = async (id: string) => Object.fromEntries((await listContent(id, 'mods', false)).map((m) => [m.fileName.replace(/\.disabled$/, ''), m.enabled]));

async function profiles() {
  const inst = await createInstance({ name: `Test profils ${Date.now()}`, gameVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.9', install: false } as any);
  try {
    const mods = path.join(gameDirOf(inst.id), 'mods');
    await fsp.mkdir(mods, { recursive: true });
    jar(mods, 'alpha-1.0.jar', 'alpha', '1.0');
    jar(mods, 'beta-2.0.jar', 'beta', '2.0');
    jar(mods, 'gamma-3.0.jar', 'gamma', '3.0');
    await saveProfile(inst.id, '  Solo   complet ');
    await fsp.rename(path.join(mods, 'gamma-3.0.jar'), path.join(mods, 'gamma-3.0.jar.disabled'));
    await fsp.rename(path.join(mods, 'beta-2.0.jar'), path.join(mods, 'beta-2.0.jar.disabled'));
    let l = await saveProfile(inst.id, 'PvP');
    check('noms nettoyés', l.profiles.map((p) => p.name).join('|') === 'Solo complet|PvP');
    check('PvP actif et conforme', l.profiles[1].active && l.profiles[1].matches && l.profiles[1].enabled === 1);
    check('Solo : 2 mods à basculer', !l.profiles[0].matches && l.profiles[0].differs === 2);

    let r = await applyProfile(inst.id, 'Solo complet');
    let s = await state(inst.id);
    check('appliquer Solo : tout activé', r.enabled === 2 && r.disabled === 0 && s['alpha-1.0.jar'] && s['beta-2.0.jar'] && s['gamma-3.0.jar'], JSON.stringify(s));
    r = await applyProfile(inst.id, 'PvP');
    s = await state(inst.id);
    check('appliquer PvP : beta et gamma désactivés', r.disabled === 2 && s['alpha-1.0.jar'] && !s['beta-2.0.jar'] && !s['gamma-3.0.jar'], JSON.stringify(s));

    // Mise à jour d'un mod (nouveau nom de fichier, même identifiant) : le profil le reconnaît
    await fsp.rm(path.join(mods, 'alpha-1.0.jar'));
    jar(mods, 'alpha-1.1.jar', 'alpha', '1.1');
    l = await listProfiles(inst.id);
    check('mod mis à jour reconnu par le profil', l.profiles[1].matches, JSON.stringify(l.profiles[1]));

    // Nouveau mod inconnu des profils
    jar(mods, 'delta-1.0.jar', 'delta', '1.0');
    l = await listProfiles(inst.id);
    check('nouveau mod signalé', l.profiles[0].unknown === 1 && !l.profiles[0].matches);
    r = await applyProfile(inst.id, 'Solo complet');
    s = await state(inst.id);
    check('nouveau mod laissé tel quel par défaut', s['delta-1.0.jar'] === true && r.unknown.length === 1);
    r = await applyProfile(inst.id, 'PvP', { unknown: 'disable' });
    s = await state(inst.id);
    check('option : nouveau mod désactivé', s['delta-1.0.jar'] === false && s['alpha-1.1.jar'] === true);

    // Mod supprimé : compté comme absent
    await fsp.rm(path.join(mods, 'beta-2.0.jar.disabled'));
    l = await listProfiles(inst.id);
    check('mod absent compté', l.profiles[0].missing === 1, String(l.profiles[0].missing));

    l = await renameProfile(inst.id, 'PvP', 'Serveur PvP');
    check('renommage (profil actif conservé)', l.profiles[1].name === 'Serveur PvP' && l.profiles[1].active);
    let refused = '';
    await renameProfile(inst.id, 'Serveur PvP', 'solo COMPLET').catch((e) => (refused = e.message));
    check('renommage en doublon refusé', !!refused, refused);
    refused = '';
    await saveProfile(inst.id, '   ').catch((e) => (refused = e.message));
    check('nom vide refusé', !!refused, refused);
    l = await deleteProfile(inst.id, 'Serveur PvP');
    check('suppression', l.profiles.length === 1 && !l.profiles[0].active);
    const files = fs.readdirSync(mods);
    check('aucun fichier supprimé par les profils (hors ceux retirés par le test)', files.length === 3, files.join(', '));
  } finally {
    await deleteInstance(inst.id).catch(() => {});
  }
}

async function iris() {
  const inst = await createInstance({ name: `Test iris ${Date.now()}`, gameVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.9', install: false } as any);
  try {
    const f = path.join(gameDirOf(inst.id), 'config', 'iris.properties');
    check('pack présélectionné si aucun réglage', await preselectShaderPack(inst.id, 'Pack A:1=x.zip'));
    const txt = await fsp.readFile(f, 'utf8');
    check('propriétés échappées', txt.includes('shaderPack=Pack A\\:1\\=x.zip') && txt.includes('enableShaders=true'), JSON.stringify(txt));
    check('choix existant jamais remplacé', !(await preselectShaderPack(inst.id, 'Autre.zip')));
    await fsp.writeFile(f, '#Iris\nmaxShadowRenderDistance=32\nshaderPack=\n');
    check('valeur vide : présélection', await preselectShaderPack(inst.id, 'B.zip'));
    const t2 = await fsp.readFile(f, 'utf8');
    check('autres réglages conservés', t2.includes('maxShadowRenderDistance=32') && t2.includes('#Iris') && /shaderPack=B\.zip/.test(t2), JSON.stringify(t2));
  } finally {
    await deleteInstance(inst.id).catch(() => {});
  }
}

const CASES: { loader: 'fabric' | 'quilt' | 'neoforge' | 'forge'; gameVersion: string; loaderVersion: string }[] = [
  { loader: 'fabric', gameVersion: '1.21.1', loaderVersion: '0.16.9' },
  { loader: 'quilt', gameVersion: '1.21.1', loaderVersion: '0.27.1' },
  { loader: 'neoforge', gameVersion: '1.21.1', loaderVersion: '21.1.77' },
  { loader: 'forge', gameVersion: '1.20.1', loaderVersion: '47.3.0' },
];

async function selections() {
  for (const c of CASES) {
    const inst = await createInstance({ name: `Test sélections ${c.loader} ${Date.now()}`, gameVersion: c.gameVersion, loader: c.loader, loaderVersion: c.loaderVersion, install: false } as any);
    try {
      const res: Record<string, Awaited<ReturnType<typeof suggestSelection>>> = {};
      for (const sel of ['performance', 'confort', 'shaders'] as SelectionId[]) {
        res[sel] = await suggestSelection(inst.id, sel);
        const ok = res[sel].filter((x) => x.compatible);
        console.log(`      ${c.loader} ${c.gameVersion} · ${sel} : ${ok.map((x) => x.slug).join(', ')}${res[sel].length > ok.length ? `  (indisponibles : ${res[sel].filter((x) => !x.compatible).map((x) => x.slug).join(', ')})` : ''}`);
      }
      const expectedCount = { performance: 8, confort: 9, shaders: 4 };
      for (const sel of ['performance', 'confort', 'shaders'] as SelectionId[])
        check(`${c.loader} : sélection ${sel} résolue sur Modrinth`, res[sel].length === expectedCount[sel] && res[sel].some((x) => x.compatible), `${res[sel].length} éléments`);
      const loaderMod = res.shaders.find((x) => x.type === 'mod');
      check(`${c.loader} : chargeur de shaders adapté`, !!loaderMod?.compatible && loaderMod.slug === (c.loader === 'forge' ? 'oculus' : 'iris'), loaderMod?.slug);
      check(`${c.loader} : packs de shaders compatibles`, res.shaders.filter((x) => x.type === 'shader' && x.compatible).length >= 2);

      if (!noInstall && (c.loader === 'fabric' || c.loader === 'forge')) {
        const pick = [...res.confort.filter((x) => x.compatible && x.recommended), ...res.shaders.filter((x) => x.compatible && (x.type === 'mod' || x.slug === 'complementary-reimagined'))];
        const t0 = Date.now();
        const r = await installSelection(
          inst.id,
          pick.map((x) => ({ projectId: x.projectId, versionId: x.versionId!, title: x.title, type: x.type })),
        );
        console.log(`      installés (${((Date.now() - t0) / 1000).toFixed(1)} s) : ${r.installed.join(', ')}`);
        check(`${c.loader} : installation sans échec`, r.failed.length === 0, JSON.stringify(r.failed));
        check(`${c.loader} : pack de shaders présélectionné`, !!r.preselected && r.preselected.toLowerCase().includes('complementary'), String(r.preselected));
        const cfgFile = path.join(gameDirOf(inst.id), 'config', c.loader === 'forge' ? 'oculus.properties' : 'iris.properties');
        check(`${c.loader} : ${path.basename(cfgFile)} écrit`, fs.existsSync(cfgFile));
        const report = await checkInstanceMods(inst.id);
        for (const i of report.issues) console.log(`      [${i.severity}] ${i.title} — ${i.detail}`);
        check(`${c.loader} : dépendances complètes (aucune manquante)`, !report.issues.some((i) => i.kind === 'missing-dep' || i.kind === 'dep-version' || i.kind === 'duplicate' || i.kind === 'loader'), `${report.mods} mods, ${report.durationMs} ms`);
        const blockingLeft = report.issues.filter((i) => i.severity !== 'warning');
        if (blockingLeft.length) {
          check(`${c.loader} : seuls des « loader trop ancien » restent (loader ${c.loaderVersion} volontairement ancien)`, blockingLeft.every((i) => i.kind === 'loader-version'));
          const up = await updateLoaderToLatest(inst.id);
          const after = await checkInstanceMods(inst.id);
          check(`${c.loader} : plus aucune erreur après passage du loader en ${up.version}`, !after.issues.some((i) => i.severity !== 'warning'), after.issues.map((i) => i.title).join(' ; '));
        } else check(`${c.loader} : vérification des mods sans erreur`, true);
        const again = await suggestSelection(inst.id, 'confort');
        check(`${c.loader} : éléments installés marqués « Installé »`, pick.filter((x) => x.type !== 'shader' && res.confort.includes(x)).every((x) => again.find((y) => y.projectId === x.projectId)?.installed));
      }
    } finally {
      await deleteInstance(inst.id).catch(() => {});
    }
  }
}

async function main() {
  await loadSettings();
  await loadInstances();
  console.log('— profils de mods');
  await profiles();
  console.log('— présélection du pack de shaders');
  await iris();
  console.log('— sélections Lithavo (Modrinth)');
  await selections();
  console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests sont passés');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
