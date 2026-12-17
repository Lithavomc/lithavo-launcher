// Construit l'installateur (electron-builder), sans rien publier : lithavomc-1.0.exe pour une version publique,
// lithavomc-beta1.0.exe pour la bêta (version « 1.0.0-beta.N » dans package.json). « --portable » ajoute la version
// portable (lithavomc-1.0-portable.exe).
//
// Mises à jour : une version publique produit latest.yml pour l'adresse updateUrl (lithavo.config.json ou
// LITHAVO_UPDATE_URL) ; la bêta produit beta.yml pour le dossier « beta/ » de l'API Lithavo (apiUrl), qui ne sert ses
// fichiers qu'aux comptes qui ont un rôle. Ces fichiers, avec l'installateur, sont à déposer à cette adresse.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { argv, env, execPath, exit } from 'node:process';

const pj = JSON.parse(readFileSync('package.json', 'utf8'));
const config = existsSync('lithavo.config.json') ? JSON.parse(readFileSync('lithavo.config.json', 'utf8')) : {};
const m = /^(\d+)\.(\d+)\.(\d+)(-beta\.\d+)?$/.exec(pj.version);
if (!m) {
  console.error(`Version « ${pj.version} » : attendu 1.0.0 ou 1.0.0-beta.1`);
  exit(1);
}
const beta = !!m[4];
const base = m[3] === '0' ? `${m[1]}.${m[2]}` : `${m[1]}.${m[2]}.${m[3]}`;
const name = beta ? `lithavomc-beta${base}` : `lithavomc-${base}`;
const apiUrl = String(env.LITHAVO_API_URL ?? config.apiUrl ?? '').trim();
const updateUrl = beta
  ? apiUrl.replace(/[?#].*$/, '').replace(/[^/]*$/, '') + (apiUrl ? 'beta/' : '')
  : String(env.LITHAVO_UPDATE_URL ?? config.updateUrl ?? '').trim();
const portable = argv.includes('--portable') && !beta;
const cli = createRequire(import.meta.url).resolve('electron-builder/cli.js');
const args = [cli, '--win', 'nsis', ...(portable ? ['portable'] : []), '--publish', 'never', `-c.nsis.artifactName=${name}.\${ext}`, `-c.portable.artifactName=${name}-portable.\${ext}`];
if (updateUrl) args.push('-c.publish.provider=generic', `-c.publish.url=${updateUrl}`);
console.log(`${name}.exe (${pj.version})`);
console.log(updateUrl ? `Mises à jour : ${beta ? 'beta.yml' : 'latest.yml'} sera produit pour ${updateUrl}` : 'Mises à jour : aucune adresse, pas de fichier de mise à jour');
const r = spawnSync(execPath, args, { stdio: 'inherit' });
exit(r.status ?? 1);
