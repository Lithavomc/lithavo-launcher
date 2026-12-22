// Construit l'installateur de la version Rust (Tauri), sans rien publier : release-rust/lithavomc-1.0.exe pour une
// version publique, release-rust/lithavomc-beta1.0.exe pour la bêta (version « 1.0.0-beta.N » dans package.json).
//
// Mises à jour : même format que electron-builder (latest.yml / beta.yml, SHA-512 en base64), pour que le serveur
// reste tel quel et que les versions Electron déjà installées proposent celle-ci. Une version publique produit
// latest.yml pour l'adresse updateUrl ; la bêta produit beta.yml pour le dossier « beta/ » de l'API Lithavo. Ces
// fichiers, avec l'installateur, sont à déposer à cette adresse (rien n'est envoyé par ce script).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { env, exit } from 'node:process';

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
console.log(`${name}.exe (${pj.version}, version Rust)`);

// données partagées pour le moteur Rust, interface, puis compilation et installateur
const tauri = path.join('node_modules', '@tauri-apps', 'cli', 'tauri.js');
const r = spawnSync(process.execPath, [tauri, 'build', '--bundles', 'nsis'], { stdio: 'inherit', env });
if (r.status !== 0) exit(r.status ?? 1);

const dir = path.join(env.CARGO_TARGET_DIR || path.join('src-tauri', 'target'), 'release', 'bundle', 'nsis');
const built = readdirSync(dir)
  .filter((f) => f.endsWith('-setup.exe') && f.includes(`_${pj.version}_`))
  .map((f) => path.join(dir, f))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
if (!built) {
  console.error(`Installateur introuvable dans ${dir}`);
  exit(1);
}
const out = 'release-rust';
mkdirSync(out, { recursive: true });
const file = `${name}.exe`;
copyFileSync(built, path.join(out, file));
const data = readFileSync(path.join(out, file));
const sha512 = createHash('sha512').update(data).digest('base64');
console.log(`→ ${path.join(out, file)} (${(data.length / 1048576).toFixed(1)} Mo)`);
if (!updateUrl) {
  console.log('Mises à jour : aucune adresse, pas de fichier de mise à jour');
  exit(0);
}
const yml = [
  `version: ${pj.version}`,
  'files:',
  `  - url: ${file}`,
  `    sha512: ${sha512}`,
  `    size: ${data.length}`,
  `path: ${file}`,
  `sha512: ${sha512}`,
  `releaseDate: '${new Date().toISOString()}'`,
  '',
].join('\n');
const ymlName = beta ? 'beta.yml' : 'latest.yml';
writeFileSync(path.join(out, ymlName), yml);
console.log(`→ ${path.join(out, ymlName)} pour ${updateUrl}`);
