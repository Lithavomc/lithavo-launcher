// Test de bout en bout de l'écran titre Lithavo et de l'agent (sans interface) :
//   node dist-test/test-menu.js <versionMinecraft|latest> [loader] [loaderVersion]
// Variables : LITHAVO_ROOT (dossier de données), MENU_TOOLS (dossier contenant win.ps1 : capture,
// clic et touche envoyés à la fenêtre du jeu), MENU_SHOTS (dossier des captures).
// Étapes : installation → pack « Lithavo Menu » → lancement avec l'agent → attente du bouton sur
// l'écran titre → capture → clic sur le bouton → touche F9 → bilan.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { setRoot, bus } from '../src/main/util';
import { getManifest } from '../src/main/core/versions';
import { installVersion } from '../src/main/core/install';
import { buildLaunchCommand, LogParser } from '../src/main/core/launch';
import { javaExe } from '../src/main/core/java';
import { installLoader } from '../src/main/loaders';
import { applyMenuPack } from '../src/main/menu/pack';
import { prepareAgent, setAgentJar, agentStats } from '../src/main/menu/agent';
import type { Loader } from '../src/shared/types';

const root = process.env.LITHAVO_ROOT || path.join(process.env.APPDATA || '.', 'LithavoLauncher');
setRoot(root);
setAgentJar(path.join(__dirname, '..', 'resources', 'lithavo-agent.jar'));
const tools = process.env.MENU_TOOLS || '';
const shots = process.env.MENU_SHOTS || path.join(root, 'shots');

function win(pid: number, args: string[]) {
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(tools, 'win.ps1'), '-ProcId', String(pid), ...args], { encoding: 'utf8' });
  return (r.stdout || '').trim() || (r.stderr || '').trim();
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  let [mc = 'latest', loader = 'vanilla', loaderVersion] = process.argv.slice(2);
  if (mc === 'latest') mc = (await getManifest()).latest.release;
  const tag = `${mc}-${loader}`;
  console.log(`== Test menu ${tag}`);
  let versionId = mc;
  if (loader !== 'vanilla') versionId = await installLoader(loader as Loader, mc, loaderVersion, { onStage: (s) => console.log('>', s) });
  const inst = await installVersion(versionId, { onStage: (s) => console.log('>', s) });
  const gameDir = path.join(root, 'test-instances', tag);
  await fsp.mkdir(gameDir, { recursive: true });
  const t1 = Date.now();
  const menu = await applyMenuPack({ gameDir, vanillaId: inst.vanillaId, enabled: true, theme: 'aurora', accent: '#7c6cff', buttons: true, splashes: true });
  console.log(`Pack : ${menu.status} — ${menu.detail} (${Date.now() - t1} ms)`);
  // Test automatisé : on saute l'écran d'accessibilité du premier lancement (1.19.4+)
  const opt = path.join(gameDir, 'options.txt');
  const optText = await fsp.readFile(opt, 'utf8').catch(() => '');
  if (!/^onboardAccessibility:/m.test(optText)) {
    const sep = optText && !optText.endsWith('\n') ? '\n' : '';
    await fsp.writeFile(opt, `${optText}${sep}onboardAccessibility:false\n`);
  }
  const agent = await prepareAgent(tag, 'F9');
  console.log('Agent :', agent ? agent[0].replace(/=.*/, '=…') : 'indisponible');
  const cmd = await buildLaunchCommand({
    installed: inst,
    versionId,
    gameDir,
    javaPath: javaExe(inst.javaHome!),
    javaMajor: inst.javaMajor,
    auth: { name: 'LithavoTest', uuid: '0123456789abcdef0123456789abcdef', accessToken: '0', userType: 'legacy' },
    memoryMin: 512,
    memoryMax: 2048,
    jvmProfile: 'balanced',
    extraJvmArgs: agent || [],
    extraGameArgs: [],
    resolution: { width: 854, height: 480 },
  });
  const t0 = Date.now();
  const proc = spawn(cmd.java, cmd.args, { cwd: cmd.cwd, windowsHide: false });
  const parser = new LogParser();
  const result: Record<string, unknown> = { version: tag, pack: menu.status };
  const opens: string[] = [];
  let buttonSeen = false;
  let pauseSeen = false;
  let finished = false;
  const finish = (why: string) => {
    if (finished) return;
    finished = true;
    result.why = why;
    result.stats = { ...agentStats(tag), fpsHistory: undefined };
    console.log('RESULT ' + JSON.stringify(result));
    try {
      proc.kill();
    } catch {}
    setTimeout(() => process.exit(0), 1500);
  };
  const onLines = (lines: any[]) => {
    for (const l of lines) {
      if (/\[Lithavo\]|resource ?pack|Lithavo Menu|incompatible|Exception|Caused by/i.test(l.text) || l.level === 'ERROR') console.log(`  [${l.level}] ${l.text.slice(0, 400)}`);
    }
  };
  proc.stdout.on('data', (d) => onLines(parser.feed(d.toString())));
  proc.stderr.on('data', (d) => onLines(parser.feed(d.toString(), true)));
  proc.on('exit', (code) => finish(`le jeu s'est arrêté (code ${code})`));
  bus.on('agent', (e: any) => {
    if (e.type !== 'stats') console.log(`  <agent ${e.type}> ${JSON.stringify({ ...e.stats, fpsHistory: undefined })}`);
    if (e.type === 'button' && e.stats.button === 'pause') pauseSeen = true;
    // HOTKEY_ONLY=1 : versions sans bouton (1.7.10) : le scénario démarre dès l'écran titre
    const titleReady = process.env.HOTKEY_ONLY ? e.type === 'stats' && e.stats.screen === 'title' : e.type === 'button' && e.stats.button === 'title';
    if (titleReady && !buttonSeen) {
      buttonSeen = true;
      result.buttonAfter = `${((Date.now() - t0) / 1000).toFixed(1)}s`;
      void scenario();
    }
  });
  bus.on('agent-open', (e: any) => {
    console.log(`  <agent-open> ${e.source}`);
    opens.push(e.source);
  });

  async function scenario() {
    if (!tools) return finish('pas d\'outils de fenêtre : test arrêté après l\'ajout du bouton');
    await wait(4000);
    await fsp.mkdir(shots, { recursive: true });
    console.log('  fenêtre', win(proc.pid!, ['-Action', 'info']));
    console.log(' ', win(proc.pid!, ['-Action', 'shot', '-Out', path.join(shots, `${tag}-title.png`)]));
    await wait(2500);
    const info = win(proc.pid!, ['-Action', 'info']).split(',').map(Number);
    console.log('  fenêtre', info.join(','));
    console.log(' ', win(proc.pid!, ['-Action', 'shot', '-Out', path.join(shots, `${tag}-title2.png`)]));
    const [, , w, h] = info;
    let scale = 1;
    while (w / (scale + 1) >= 320 && h / (scale + 1) >= 240) scale++;
    result.guiScale = scale;
    if (!process.env.HOTKEY_ONLY) {
      console.log(' ', win(proc.pid!, ['-Action', 'click', '-X', String(55 * scale), '-Y', String(16 * scale)]));
      await wait(2500);
      result.click = opens.includes('button');
    }
    console.log(' ', win(proc.pid!, ['-Action', 'key', '-Key', 'F9']));
    await wait(2500);
    result.hotkey = opens.includes('hotkey');
    // Option PAUSE_TEST=x,y : « Un joueur » puis clic sur « Créer un nouveau monde » aux coordonnées
    // données (pixels), attente du monde, Échap → bouton du menu Pause, puis clic sur celui-ci.
    const pauseAt = process.env.PAUSE_TEST;
    if (pauseAt) {
      const [cx, cy] = pauseAt.split(',');
      console.log(' ', win(proc.pid!, ['-Action', 'click', '-X', String(Math.round(w / 2)), '-Y', String(Math.round(h / 2 - 4 * scale))]));
      await wait(4000);
      console.log(' ', win(proc.pid!, ['-Action', 'shot', '-Out', path.join(shots, `${tag}-create.png`)]));
      console.log(' ', win(proc.pid!, ['-Action', 'click', '-X', cx, '-Y', cy]));
      const tw = Date.now();
      while (Date.now() - tw < 120000 && agentStats(tag)?.screen !== 'game') await wait(1000);
      result.world = agentStats(tag)?.screen === 'game' ? `${((Date.now() - tw) / 1000).toFixed(1)}s` : false;
      await wait(3000);
      pauseSeen = false;
      console.log(' ', win(proc.pid!, ['-Action', 'key', '-Key', 'Esc']));
      const tp = Date.now();
      while (Date.now() - tp < 8000 && !pauseSeen) await wait(250);
      result.pauseButton = pauseSeen;
      await wait(1500);
      console.log(' ', win(proc.pid!, ['-Action', 'shot', '-Out', path.join(shots, `${tag}-pause.png`)]));
      const before = opens.length;
      console.log(' ', win(proc.pid!, ['-Action', 'click', '-X', String(55 * scale), '-Y', String(16 * scale)]));
      await wait(2500);
      result.pauseClick = opens.length > before && opens[opens.length - 1] === 'button';
    }
    finish('scénario terminé');
  }
  setTimeout(() => finish('délai dépassé'), 300000);
}

main().catch((e) => {
  console.error('RESULT FAIL', e);
  process.exit(1);
});
