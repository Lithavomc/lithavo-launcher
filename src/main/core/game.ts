import { existsSync } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { GameState, LogLine } from '../../shared/types';
import { bus } from '../util';
import { LogParser } from './launch';

import { tr } from '../i18n';
interface Running {
  proc: ChildProcess;
  startedAt: number;
  killed: boolean;
  javaMajor: number;
  gameDir: string;
}

const running = new Map<string, Running>();
const logs = new Map<string, LogLine[]>();
const MAX_LINES = 6000;

export function isRunning(id: string) {
  return running.has(id);
}
/** PID et heure de démarrage d'une partie en cours */
export function gameInfo(id: string): { pid?: number; startedAt: number } | null {
  const r = running.get(id);
  return r ? { pid: r.proc.pid, startedAt: r.startedAt } : null;
}
export function runningIds() {
  return [...running.keys()];
}
export function getLogs(id: string): LogLine[] {
  return logs.get(id) || [];
}
export function clearLogs(id: string) {
  logs.set(id, []);
}

function pushLines(id: string, lines: LogLine[]) {
  if (!lines.length) return;
  let buf = logs.get(id);
  if (!buf) logs.set(id, (buf = []));
  buf.push(...lines);
  if (buf.length > MAX_LINES) buf.splice(0, buf.length - MAX_LINES);
  bus.emit('game-log', { instanceId: id, lines });
}

export interface StartOptions {
  instanceId: string;
  java: string;
  args: string[];
  cwd: string;
  javaMajor: number;
  header: string[];
  onExit: (info: { code: number | null; playTime: number; crashed: boolean; diagnosis: string[]; crashReport?: string }) => void;
}

export function startGame(o: StartOptions): number | undefined {
  logs.set(o.instanceId, []);
  pushLines(
    o.instanceId,
    o.header.map((text) => ({ t: Date.now(), level: 'INFO' as const, thread: 'Lithavo', text })),
  );
  // javaw.exe n'ouvre pas de console : on le préfère même si un java.exe a été choisi.
  let java = o.java;
  if (process.platform === 'win32' && /^java\.exe$/i.test(path.basename(java))) {
    const w = path.join(path.dirname(java), 'javaw.exe');
    if (existsSync(w)) java = w;
  }
  const proc = spawn(java, o.args, {
    cwd: o.cwd,
    // Surtout pas windowsHide : LWJGL 2 (1.12.2 et avant) affiche sa fenêtre avec SW_SHOWDEFAULT,
    // qui reprendrait alors la consigne « masqué » du processus : le jeu tournerait sans fenêtre.
    windowsHide: false,
    env: { ...process.env, JAVA_TOOL_OPTIONS: undefined, _JAVA_OPTIONS: undefined } as any,
    detached: false,
  });
  const state: Running = { proc, startedAt: Date.now(), killed: false, javaMajor: o.javaMajor, gameDir: o.cwd };
  running.set(o.instanceId, state);
  const parser = new LogParser();
  const errParser = new LogParser();
  proc.stdout?.setEncoding('utf8');
  proc.stderr?.setEncoding('utf8');
  proc.stdout?.on('data', (d: string) => pushLines(o.instanceId, parser.feed(d)));
  proc.stderr?.on('data', (d: string) => pushLines(o.instanceId, errParser.feed(d, true)));
  bus.emit('game-state', { instanceId: o.instanceId, running: true, pid: proc.pid, startedAt: state.startedAt } satisfies GameState);

  let finished = false;
  const finish = async (code: number | null, err?: Error) => {
    if (finished) return;
    finished = true;
    pushLines(o.instanceId, [...parser.flush(), ...errParser.flush()]);
    if (err) pushLines(o.instanceId, [{ t: Date.now(), level: 'ERROR', thread: 'Lithavo', text: tr("Impossible de démarrer Java : {0}", err.message) }]);
    running.delete(o.instanceId);
    const playTime = Math.round((Date.now() - state.startedAt) / 1000);
    const crashed = !state.killed && (!!err || (code !== 0 && code !== null));
    let diagnosis: string[] = [];
    let crashReport: string | undefined;
    if (crashed) {
      crashReport = await findCrashReport(o.cwd, state.startedAt);
      let report = '';
      if (crashReport) report = await fsp.readFile(crashReport, 'utf8').catch(() => '');
      diagnosis = diagnose(getLogs(o.instanceId), report, code, o.javaMajor);
    }
    pushLines(o.instanceId, [
      {
        t: Date.now(),
        level: crashed ? 'ERROR' : 'INFO',
        thread: 'Lithavo',
        text: state.killed ? tr("Jeu arrêté par l'utilisateur.") : tr("Le jeu s'est fermé (code {0}) après {1} min.", code ?? '—', Math.round(playTime / 60)),
      },
    ]);
    bus.emit('game-state', { instanceId: o.instanceId, running: false, exitCode: code, crashed, crashReport, diagnosis } satisfies GameState);
    o.onExit({ code, playTime, crashed, diagnosis, crashReport });
  };
  proc.on('error', (e) => finish(null, e));
  proc.on('exit', (code) => setTimeout(() => finish(code), 150));
  return proc.pid;
}

export function killGame(id: string) {
  const r = running.get(id);
  if (!r) return false;
  r.killed = true;
  if (process.platform === 'win32' && r.proc.pid) {
    // Tue l'arbre de processus (le jeu peut lancer des sous-processus)
    const tk = spawn('taskkill', ['/pid', String(r.proc.pid), '/T', '/F'], { windowsHide: true });
    // Repli si taskkill est indisponible ou échoue : arrêt direct du processus Java.
    tk.on('error', () => r.proc.kill());
    tk.on('exit', (code) => code !== 0 && r.proc.exitCode === null && r.proc.kill());
  } else r.proc.kill('SIGTERM');
  return true;
}

async function findCrashReport(gameDir: string, since: number): Promise<string | undefined> {
  const dir = path.join(gameDir, 'crash-reports');
  try {
    const files = await fsp.readdir(dir);
    let best: { f: string; t: number } | undefined;
    for (const f of files) {
      const st = await fsp.stat(path.join(dir, f));
      if (st.mtimeMs >= since - 2000 && (!best || st.mtimeMs > best.t)) best = { f, t: st.mtimeMs };
    }
    if (best) return path.join(dir, best.f);
  } catch {
    /* pas de dossier */
  }
  // Plantage natif de la JVM
  try {
    const files = (await fsp.readdir(gameDir)).filter((f) => /^hs_err_pid\d+\.log$/.test(f));
    for (const f of files) {
      const st = await fsp.stat(path.join(gameDir, f));
      if (st.mtimeMs >= since - 2000) return path.join(gameDir, f);
    }
  } catch {
    /* rien */
  }
  return undefined;
}

/** Analyse heuristique des causes de plantage les plus fréquentes. */
export function diagnose(lines: LogLine[], report: string, code: number | null, javaMajor: number): string[] {
  const text = lines.slice(-1500).map((l) => l.text).join('\n') + '\n' + report;
  const out: string[] = [];
  const has = (re: RegExp) => re.test(text);
  if (has(/OutOfMemoryError|Java heap space|GC overhead limit/)) out.push(tr("Mémoire insuffisante : augmentez la RAM allouée à l’instance (Paramètres de l’instance › Java & mémoire)."));
  if (has(/Could not reserve enough space|Invalid maximum heap size|Initial heap size set to a larger value/))
    out.push(tr("La RAM demandée est trop élevée pour cette machine ou pour un Java 32 bits : diminuez-la."));
  if (has(/UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime|requires Java \d+/)) {
    const m = /class file version (\d+)/.exec(text);
    const need = m ? Number(m[1]) - 44 : undefined;
    out.push(tr("Version de Java trop ancienne{0} : laissez Java sur « Automatique ».", need ? tr(" (Java {0} requis, Java {1} utilisé)", need, javaMajor) : ''));
  }
  if (has(/Incompatible mods found|Mod resolution failed|requires (?:version|any version)|Missing or unsupported mandatory dependencies|depends on .* which is missing/i)) {
    const deps = text.match(/(?:- Mod '[^']+' \([^)]+\) [^\n]+requires[^\n]+|Mod ID: '[^']+', Requested by: '[^']+'[^\n]*|requires (?:version|any version)[^\n]+)/gi) || [];
    out.push(tr("Dépendances de mods manquantes ou incompatibles{0}", deps.length ? tr(" :\n{0}", '• ' + [...new Set(deps)].slice(0, 6).join('\n• ')) : '.'));
  }
  if (has(/Mixin apply (?:for mod \S+ )?failed|MixinApplyError|InvalidInjectionException|Mixin transformation of .* failed/)) {
    const mod = /Mixin apply for mod (\S+) failed/.exec(text)?.[1];
    out.push(tr("Conflit de mods (Mixin){0} : retirez ou mettez à jour le mod concerné.", mod ? tr(" impliquant « {0} »", mod) : ''));
  }
  if (has(/contained no existing paths|Missing (?:minecraft|forge|neoforge) jar|libraries[\\/][^\n]*\(The system cannot find the (?:file|path) specified\)|NoSuchFileException: [^\n]*libraries/i))
    out.push(tr("Des fichiers du jeu ou du loader manquent : utilisez « Réparer » (menu ⋯ de l’instance) pour les retélécharger."));
  if (has(/Found duplicate mods|Duplicate mods? found|DuplicateModsFoundException/i)) out.push(tr("Des mods sont présents en double dans le dossier mods."));
  if (has(/NoSuchMethodError|NoClassDefFoundError|ClassNotFoundException/) && !out.length)
    out.push(tr("Un mod semble incompatible avec cette version de Minecraft ou du loader."));
  if (has(/Pixel format not accelerated|WGL: The driver does not appear to support OpenGL|GLFW error 65542|OpenGL 3\.2|Failed to create window|ERROR_INVALID_VERSION_ARB/))
    out.push(tr("Problème de pilote graphique / OpenGL : mettez à jour le pilote de votre carte graphique."));
  if (has(/EXCEPTION_ACCESS_VIOLATION|hs_err_pid/) || code === -1073741819 || code === 3221225477)
    out.push(tr("Plantage natif (pilote graphique, overlay ou mod natif). Désactivez les overlays (Discord, GeForce) et mettez à jour vos pilotes."));
  if (has(/Failed to load shader|ShaderPack/i) && has(/iris|optifine/i)) out.push(tr("Le pack de shaders a échoué : essayez un autre pack ou désactivez les shaders."));
  if (!out.length && code !== 0) out.push(tr("Le jeu s’est arrêté avec le code {0}. Consultez le rapport de plantage et les journaux ci-dessous.", code));
  return out;
}
