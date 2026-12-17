// Test de bout en bout du moteur (sans interface) :
//   node dist-test/test-launch.js <versionMinecraft|latest> [loader] [loaderVersion]
// Installe la version, lance le jeu en hors-ligne, attend l'écran titre puis ferme le jeu.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { setRoot, P } from '../src/main/util';
import { getManifest } from '../src/main/core/versions';
import { installVersion } from '../src/main/core/install';
import { buildLaunchCommand, LogParser } from '../src/main/core/launch';
import { javaExe } from '../src/main/core/java';
import { installLoader } from '../src/main/loaders';
import type { Loader } from '../src/shared/types';

const root = process.env.LITHAVO_ROOT || path.join(process.env.APPDATA || '.', 'LithavoLauncher');
setRoot(root);

async function main() {
  let [mc = 'latest', loader = 'vanilla', loaderVersion] = process.argv.slice(2);
  if (mc === 'latest') mc = (await getManifest()).latest.release;
  console.log(`== Test ${mc} ${loader} ${loaderVersion || ''}`);
  const t0 = Date.now();
  let lastLog = 0;
  const progress = (p: any) => {
    if (Date.now() - lastLog > 2000) {
      lastLog = Date.now();
      console.log(`  ${p.done}/${p.total} fichiers, ${(p.bytes / 1e6).toFixed(1)}/${(p.totalBytes / 1e6).toFixed(1)} Mo, ${(p.speed / 1e6).toFixed(1)} Mo/s`);
    }
  };
  let versionId = mc;
  if (loader !== 'vanilla') {
    versionId = await installLoader(loader as Loader, mc, loaderVersion, { onStage: (s) => console.log('>', s), onProgress: progress });
  }
  const inst = await installVersion(versionId, { onStage: (s) => console.log('>', s), onProgress: progress });
  console.log(`Installé en ${((Date.now() - t0) / 1000).toFixed(1)}s, java=${inst.javaHome} (${inst.javaMajor}), ${inst.libs.length} libs`);
  const gameDir = path.join(root, 'test-instances', `${mc}-${loader}`);
  await fsp.mkdir(gameDir, { recursive: true });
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
    extraJvmArgs: [],
    extraGameArgs: [],
    resolution: { width: 854, height: 480 },
  });
  console.log('Lancement :', cmd.java, cmd.displayArgs.length, 'arguments');
  const proc = spawn(cmd.java, cmd.args, { cwd: cmd.cwd, windowsHide: true });
  const parser = new LogParser();
  let ready = false;
  let errors = 0;
  const done = (ok: boolean, why: string) => {
    console.log(ok ? `RESULT: OK (${why})` : `RESULT: FAIL (${why})`);
    try {
      proc.kill();
    } catch {}
    setTimeout(() => process.exit(ok ? 0 : 1), 1500);
  };
  const onLines = (lines: any[]) => {
    for (const l of lines) {
      if (l.level === 'ERROR' || l.level === 'FATAL') errors++;
      if (process.env.VERBOSE || l.level !== 'INFO' || /Sound engine|Created:|Setting user|LWJGL|Loading|Backend|Fabric|Forge|NeoForge|Quilt|Mod/.test(l.text)) {
        console.log(`  [${l.level}] ${l.text.slice(0, 300)}`);
      }
      if (!ready && /Sound engine started|OpenAL initialized|Created: \d+x\d+x\d+ minecraft:textures\/atlas|Reloading ResourceManager/.test(l.text)) {
        ready = true;
        setTimeout(() => done(true, `jeu démarré en ${((Date.now() - t0) / 1000).toFixed(1)}s, ${errors} erreurs de log`), 6000);
      }
    }
  };
  proc.stdout.on('data', (d) => onLines(parser.feed(d.toString())));
  proc.stderr.on('data', (d) => onLines(parser.feed(d.toString(), true)));
  proc.on('exit', (code) => {
    onLines(parser.flush());
    if (!ready) done(false, `le jeu s'est arrêté (code ${code})`);
  });
  setTimeout(() => done(false, 'délai dépassé'), 240000);
}

main().catch((e) => {
  console.error('RESULT: FAIL', e);
  process.exit(1);
});
