// Construit le processus principal et le preload avec esbuild (dépendances intégrées au bundle :
// aucun node_modules n'est embarqué dans l'application finale → démarrage plus rapide, paquet plus léger).
import { build } from 'esbuild';
import { argv, env } from 'node:process';
import { existsSync, readFileSync } from 'node:fs';

const prod = argv.includes('--prod');

// Réglages de distribution (lithavo.config.json, remplaçables par des variables d'environnement) :
// - msClientId : ID d'application Microsoft (Azure) de celui qui distribue Lithavo. Un seul pour tous les
//   joueurs ; ce n'est pas un secret (application « cliente publique », flux par code d'appareil).
// - updateUrl : adresse des mises à jour du launcher (vide : rien n'est publié par Lithavo).
// - discordClientId : « Application ID » de l'application Discord de celui qui distribue Lithavo (statut
//   « Joue à Lithavo Launcher »). Public lui aussi : il désigne l'application, pas un compte.
const config = existsSync('lithavo.config.json') ? JSON.parse(readFileSync('lithavo.config.json', 'utf8')) : {};
const msClientId = String(env.LITHAVO_MS_CLIENT_ID ?? config.msClientId ?? '').trim();
const updateUrl = String(env.LITHAVO_UPDATE_URL ?? config.updateUrl ?? '').trim();
// - apiUrl : adresse de l'API du badge Lithavo (dossier serveur/ installé chez votre hébergeur), par exemple
//   https://votre-site.fr/lithavo/api/index.php. Vide : chacun ne voit que son propre badge.
const apiUrl = String(env.LITHAVO_API_URL ?? config.apiUrl ?? '').trim();
const appVersion = JSON.parse(readFileSync('package.json', 'utf8')).version;
if (apiUrl && !/^https:\/\/[^\s]+$/.test(apiUrl)) {
  console.error(`apiUrl invalide (${apiUrl}) : il faut une adresse en https://.`);
  process.exit(1);
}
const discordClientId = String(env.LITHAVO_DISCORD_CLIENT_ID ?? config.discordClientId ?? '').trim();
if (discordClientId && !/^\d{17,21}$/.test(discordClientId)) {
  console.error(`discordClientId invalide (${discordClientId}) : il faut l'« Application ID » Discord (17 à 21 chiffres).`);
  process.exit(1);
}
if (msClientId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(msClientId)) {
  console.error(`msClientId invalide (${msClientId}) : il faut l'« ID d'application (client) » Azure, au format 00000000-0000-0000-0000-000000000000.`);
  process.exit(1);
}
if (updateUrl && !/^https?:\/\//i.test(updateUrl)) {
  console.error(`updateUrl invalide (${updateUrl}) : adresse http(s) attendue.`);
  process.exit(1);
}
console.log(discordClientId ? `Discord : ID d'application intégré (${discordClientId})` : 'Discord : aucun ID d\'application intégré (discordClientId vide dans lithavo.config.json)');
console.log(apiUrl ? `Badge Lithavo : API ${apiUrl}` : 'Badge Lithavo : aucune API (apiUrl vide dans lithavo.config.json), chacun ne voit que son propre badge');
console.log(msClientId ? `Connexion Microsoft : ID d'application intégré (${msClientId})` : 'Connexion Microsoft : aucun ID d\'application intégré (msClientId vide dans lithavo.config.json)');
const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: prod ? false : 'inline',
  minify: prod,
  legalComments: 'none',
  define: { __LITHAVO_VERSION__: JSON.stringify(appVersion), __LITHAVO_API_URL__: JSON.stringify(apiUrl), __LITHAVO_UPDATE_URL__: JSON.stringify(updateUrl), __LITHAVO_MS_CLIENT_ID__: JSON.stringify(msClientId), __LITHAVO_DISCORD_CLIENT_ID__: JSON.stringify(discordClientId) },
  logLevel: 'info',
};

const entries = argv.filter((a) => a.startsWith('--entry=')).map((a) => a.slice(8));
if (entries.length) {
  // Construction de scripts de test isolés
  for (const e of entries) {
    await build({ ...common, entryPoints: [e], outdir: 'dist-test', sourcemap: 'inline' });
  }
} else {
  await build({ ...common, entryPoints: { main: 'src/main/index.ts' }, outdir: 'dist' });
  await build({ ...common, entryPoints: { preload: 'src/preload/index.ts' }, outdir: 'dist', platform: 'node' });
  // Thread de génération du panorama de l'écran titre (chargé à part par le processus principal)
  await build({ ...common, entryPoints: { 'menu-worker': 'src/main/menu/worker.ts' }, outdir: 'dist' });
}

// Mentions de licence des bibliothèques intégrées au bundle (obligatoire pour MIT/ISC/BSD/Apache/OFL).
if (!entries.length) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const roots = ['react', 'react-dom', 'zustand', 'lucide-react', 'marked', 'dompurify', 'adm-zip', 'smol-toml', '@fontsource-variable/inter', '@fontsource-variable/archivo', 'electron-updater'];
  // Dépendances transitives incluses (ex. electron-updater → semver, js-yaml, fs-extra…)
  const pkgs = [];
  const visit = (name) => {
    if (pkgs.includes(name)) return;
    const pjPath = path.join('node_modules', name, 'package.json');
    if (!fs.existsSync(pjPath)) return;
    pkgs.push(name);
    for (const d of Object.keys(JSON.parse(fs.readFileSync(pjPath, 'utf8')).dependencies || {})) visit(d);
  };
  roots.forEach(visit);
  let out = 'Lithavo Launcher — mentions de licence des composants tiers\n\n';
  for (const name of pkgs) {
    const dir = path.join('node_modules', name);
    if (!fs.existsSync(dir)) continue;
    const pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const lic = fs.readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
    out += `${'='.repeat(72)}\n${name} ${pj.version} — ${pj.license || ''}\n${'='.repeat(72)}\n`;
    out += lic ? fs.readFileSync(path.join(dir, lic), 'utf8').trim() + '\n\n' : '(texte de licence non fourni par le paquet)\n\n';
  }
  fs.mkdirSync('dist', { recursive: true });
  fs.writeFileSync('dist/THIRD_PARTY_NOTICES.txt', out);
}
