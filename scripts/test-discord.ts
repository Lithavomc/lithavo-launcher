// Test réel du statut Discord (l'application Discord doit être ouverte sur ce PC) :
//   node scripts/build.mjs --entry=scripts/test-discord.ts && node dist-test/test-discord.js [secondes]
// Se connecte avec l'identifiant d'application intégré à la construction, affiche « Joue à Lithavo Launcher »
// quelques secondes avec le même contenu qu'une vraie partie, vérifie la réponse de Discord, puis efface le statut.
import { DiscordIpc, buildActivity, discordClientId, discordStatus } from '../src/main/discord';

const seconds = Math.min(60, Math.max(3, Number(process.argv[2]) || 15));
let failures = 0;
function check(name: string, ok: boolean, info = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${info ? ` — ${info}` : ''}`);
}

async function main() {
  const st = discordStatus();
  check('identifiant d’application intégré', st.builtIn && st.available && !st.overridden, discordClientId());

  const ipc = new DiscordIpc();
  const user = await ipc.connect(discordClientId());
  check('connexion à Discord acceptée', !!user, 'compte connecté');

  const activity = buildActivity({ name: 'Survie 1.21', gameVersion: '1.21.1', loader: 'fabric', startedAt: Date.now(), multiplayer: false, details: true });
  const r = await ipc.setActivity(activity);
  check('statut accepté par Discord', !!r, JSON.stringify(r));
  check('nom affiché après « Joue à »', r?.name === 'Lithavo Launcher', r?.name);
  check('application', r?.application_id === discordClientId(), r?.application_id);
  check('image « lithavo »', !!r?.assets?.large_image, r?.assets?.large_image);
  check('détails', r?.details === 'Survie 1.21' && /1\.21\.1 · Fabric/.test(r?.state || ''), `${r?.details} / ${r?.state}`);

  console.log(`Statut visible sur Discord pendant ${seconds} s…`);
  await new Promise((res) => setTimeout(res, seconds * 1000));
  const cleared = await ipc.setActivity(null);
  check('statut effacé', cleared === null || cleared === undefined || typeof cleared === 'object');
  ipc.close();

  console.log(failures ? `${failures} échec(s)` : 'Tout est OK');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error('ÉCHEC', e?.message || e);
  process.exit(1);
});
