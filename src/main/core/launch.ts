import fsp from 'node:fs/promises';
import path from 'node:path';
import type { JvmProfile, LogLine } from '../../shared/types';
import { APP_VERSION } from '../net';
import { P, ensureDir } from '../util';
import { extractNatives, prepareLegacyAssets, type InstalledVersion } from './install';
import { rulesAllow, versionJarPath, type Argument } from './versions';

export interface LaunchAuth {
  name: string;
  uuid: string;
  accessToken: string;
  userType: 'msa' | 'legacy';
  xuid?: string;
}

export interface LaunchSpec {
  installed: InstalledVersion;
  versionId: string;
  gameDir: string;
  javaPath: string;
  javaMajor: number;
  auth: LaunchAuth;
  memoryMin: number;
  memoryMax: number;
  jvmProfile: JvmProfile;
  extraJvmArgs: string[];
  extraGameArgs: string[];
  /** bibliothèques à ajouter à celles de la version */
  extraClasspath?: string[];
  resolution?: { width: number; height: number; fullscreen?: boolean };
  server?: string;
}

/** Découpe une chaîne d'arguments en respectant les guillemets. */
export function splitArgs(s: string | undefined): string[] {
  if (!s) return [];
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function flatten(args: Argument[] | undefined, features: Record<string, boolean>): string[] {
  const out: string[] = [];
  for (const a of args || []) {
    if (typeof a === 'string') out.push(a);
    else if (rulesAllow(a.rules, features)) out.push(...(Array.isArray(a.value) ? a.value : [a.value]));
  }
  return out;
}

/** Profils JVM : flags éprouvés, choisis selon la version de Java (pas de promesse de FPS). */
export function profileFlags(profile: JvmProfile, javaMajor: number, memMax: number): string[] {
  switch (profile) {
    case 'none':
      return [];
    case 'lowmem':
      return ['-XX:+UseG1GC', '-XX:MaxGCPauseMillis=100', '-XX:+UseStringDeduplication', '-XX:+DisableExplicitGC', '-XX:SoftRefLRUPolicyMSPerMB=25'];
    case 'performance':
      if (javaMajor >= 21 && memMax >= 4096) {
        return javaMajor >= 23 ? ['-XX:+UseZGC', '-XX:+DisableExplicitGC'] : ['-XX:+UseZGC', '-XX:+ZGenerational', '-XX:+DisableExplicitGC'];
      }
      return [
        '-XX:+UnlockExperimentalVMOptions',
        '-XX:+UseG1GC',
        '-XX:G1NewSizePercent=30',
        '-XX:G1MaxNewSizePercent=40',
        '-XX:G1HeapRegionSize=8M',
        '-XX:G1ReservePercent=20',
        '-XX:MaxGCPauseMillis=37',
        '-XX:+ParallelRefProcEnabled',
        '-XX:+DisableExplicitGC',
      ];
    case 'balanced':
    default:
      // Base identique au launcher officiel + deux réglages sûrs.
      return [
        '-XX:+UnlockExperimentalVMOptions',
        '-XX:+UseG1GC',
        '-XX:G1NewSizePercent=20',
        '-XX:G1ReservePercent=20',
        '-XX:MaxGCPauseMillis=50',
        '-XX:G1HeapRegionSize=32M',
        '-XX:+ParallelRefProcEnabled',
        '-XX:+DisableExplicitGC',
      ];
  }
}

function argfileQuote(a: string) {
  return `"${a.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export async function buildLaunchCommand(spec: LaunchSpec): Promise<{ java: string; args: string[]; cwd: string; displayArgs: string[] }> {
  const { installed, versionId, gameDir } = spec;
  const json = installed.json;
  await ensureDir(gameDir);

  const nativesDir = await extractNatives(versionId, installed.libs);
  const assetsRoot = await prepareLegacyAssets(json, gameDir);

  const cpEntries: string[] = [];
  const seen = new Set<string>();
  for (const l of installed.libs) {
    if (l.kind !== 'classpath') continue;
    const k = l.path.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    cpEntries.push(l.path);
  }
  cpEntries.push(...(spec.extraClasspath ?? []), versionJarPath(versionId));
  const sep = process.platform === 'win32' ? ';' : ':';
  const classpath = cpEntries.join(sep);

  let server: { host: string; port: string } | undefined;
  if (spec.server) {
    const [host, port] = spec.server.split(':');
    server = { host, port: port || '25565' };
  }
  const hasQuickPlay = JSON.stringify(json.arguments?.game || []).includes('is_quick_play_multiplayer');
  const features: Record<string, boolean> = {
    has_custom_resolution: !!spec.resolution && !spec.resolution.fullscreen,
    is_demo_user: false,
    is_quick_play_multiplayer: !!server && hasQuickPlay,
  };

  const vars: Record<string, string> = {
    auth_player_name: spec.auth.name,
    version_name: versionId,
    game_directory: gameDir,
    assets_root: P.assets,
    game_assets: assetsRoot,
    assets_index_name: json.assetIndex?.id || json.assets || 'legacy',
    auth_uuid: spec.auth.uuid,
    auth_access_token: spec.auth.accessToken,
    auth_session: `token:${spec.auth.accessToken}:${spec.auth.uuid}`,
    auth_xuid: spec.auth.xuid || '0',
    clientid: '0',
    user_type: spec.auth.userType,
    user_properties: '{}',
    version_type: 'Lithavo',
    resolution_width: String(spec.resolution?.width || 854),
    resolution_height: String(spec.resolution?.height || 480),
    natives_directory: nativesDir,
    launcher_name: 'LithavoLauncher',
    launcher_version: APP_VERSION,
    classpath,
    classpath_separator: sep,
    library_directory: P.libraries,
    quickPlayMultiplayer: server ? `${server.host}:${server.port}` : '',
    quickPlayPath: path.join(gameDir, 'quickPlay', 'log.json'),
  };
  const subst = (s: string) => s.replace(/\$\{([a-zA-Z0-9_]+)\}/g, (m, k) => (k in vars ? vars[k] : m));

  let jvm: string[];
  if (json.arguments?.jvm?.length) jvm = flatten(json.arguments.jvm, features);
  else {
    jvm = ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'];
    if (process.platform === 'win32') jvm.unshift('-XX:HeapDumpPath=MojangTricksIntelDriversForPerformance_javaw.exe_minecraft.exe.heapdump');
  }
  // Certaines versions ne passent pas les natives via les arguments : on s'assure qu'ils y sont.
  if (!jvm.some((a) => a.includes('java.library.path'))) jvm.unshift('-Djava.library.path=${natives_directory}');

  let game: string[];
  if (json.arguments?.game?.length) game = flatten(json.arguments.game, features);
  else game = splitArgs(json.minecraftArguments);
  if (!json.arguments?.game?.length && spec.resolution && !spec.resolution.fullscreen) {
    game.push('--width', vars.resolution_width, '--height', vars.resolution_height);
  }
  if (spec.resolution?.fullscreen) game.push('--fullscreen');
  if (server && !hasQuickPlay) game.push('--server', server.host, '--port', server.port);

  const logArg = json.logging?.client;
  const logging: string[] = [];
  if (logArg?.file) {
    const cfg = path.join(P.assets, 'log_configs', logArg.file.id);
    logging.push(logArg.argument.replace('${path}', cfg));
  }

  const mem = [`-Xms${Math.max(256, Math.min(spec.memoryMin, spec.memoryMax))}M`, `-Xmx${spec.memoryMax}M`];
  const userJvm = spec.extraJvmArgs.filter((a) => !/^-Xm[sx]/.test(a));
  const args = [
    ...mem,
    ...profileFlags(spec.jvmProfile, spec.javaMajor, spec.memoryMax),
    ...userJvm,
    ...logging,
    ...jvm.map(subst),
    json.mainClass,
    ...game.map(subst),
    ...spec.extraGameArgs,
  ];

  // Le jeton n'est jamais affiché dans les journaux (le jeton hors-ligne « 0 » n'est pas masqué ailleurs).
  const token = spec.auth.accessToken;
  const displayArgs = args.map((a, i) => (args[i - 1] === '--accessToken' ? '••••••' : token.length >= 16 ? a.split(token).join('••••••') : a));

  // Windows limite la ligne de commande à ~32k caractères : Java 9+ accepte un fichier d'arguments.
  const totalLen = args.reduce((s, a) => s + a.length + 3, spec.javaPath.length);
  if (process.platform === 'win32' && totalLen > 30000 && spec.javaMajor >= 9) {
    const argfile = path.join(P.cache, 'argfiles', `${versionId.replace(/[^\w.-]/g, '_')}-${Date.now()}.txt`);
    await ensureDir(path.dirname(argfile));
    await fsp.writeFile(argfile, args.map(argfileQuote).join('\n'));
    // Java lit ce fichier au démarrage : on le supprime ensuite (il contient le jeton de session).
    setTimeout(() => fsp.rm(argfile, { force: true }).catch(() => {}), 60_000).unref?.();
    return { java: spec.javaPath, args: [`@${argfile}`], cwd: gameDir, displayArgs };
  }
  return { java: spec.javaPath, args, cwd: gameDir, displayArgs };
}

// ------------------------------------------------------------ lecture des logs

const LEVELS = new Set(['INFO', 'WARN', 'ERROR', 'DEBUG', 'FATAL', 'TRACE']);

function unescapeXml(s: string) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/**
 * Analyse la sortie du jeu : événements XML log4j (configuration Mojang) ou texte brut
 * ("[12:00:00] [Render thread/INFO]: ...").
 */
export class LogParser {
  private buf = '';

  feed(chunk: string, isErr = false): LogLine[] {
    this.buf += chunk;
    const out: LogLine[] = [];
    for (;;) {
      const start = this.buf.indexOf('<log4j:Event');
      if (start === -1) {
        const nl = this.buf.lastIndexOf('\n');
        if (nl === -1) break;
        this.plain(this.buf.slice(0, nl), out, isErr);
        this.buf = this.buf.slice(nl + 1);
        break;
      }
      if (start > 0) {
        this.plain(this.buf.slice(0, start), out, isErr);
        this.buf = this.buf.slice(start);
        continue;
      }
      const end = this.buf.indexOf('</log4j:Event>');
      if (end === -1) {
        if (this.buf.length > 2_000_000) {
          this.plain(this.buf, out, isErr);
          this.buf = '';
        }
        break;
      }
      const ev = this.buf.slice(0, end + '</log4j:Event>'.length);
      this.buf = this.buf.slice(end + '</log4j:Event>'.length);
      const level = (/level="([A-Z]+)"/.exec(ev)?.[1] || 'INFO') as LogLine['level'];
      const thread = unescapeXml(/thread="([^"]*)"/.exec(ev)?.[1] || '');
      const ts = Number(/timestamp="(\d+)"/.exec(ev)?.[1]) || Date.now();
      const msg = /<log4j:Message><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Message>/.exec(ev)?.[1] ?? unescapeXml(/<log4j:Message>([\s\S]*?)<\/log4j:Message>/.exec(ev)?.[1] || '');
      const thr = /<log4j:Throwable><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Throwable>/.exec(ev)?.[1];
      out.push({ t: ts, level: LEVELS.has(level) ? level : 'INFO', thread, text: thr ? `${msg}\n${thr.trimEnd()}` : msg });
    }
    return out;
  }

  flush(): LogLine[] {
    const out: LogLine[] = [];
    if (this.buf.trim()) this.plain(this.buf, out, false);
    this.buf = '';
    return out;
  }

  private plain(text: string, out: LogLine[], isErr: boolean) {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trimEnd();
      if (!line.trim()) continue;
      const m = /^\[[^\]]*\]\s*\[([^\]]*?)\/([A-Z]+)\]/.exec(line);
      let level: LogLine['level'] = isErr ? 'ERROR' : 'RAW';
      let thread: string | undefined;
      if (m && LEVELS.has(m[2])) {
        level = m[2] as LogLine['level'];
        thread = m[1];
      } else if (/^\s+at |^Caused by:|Exception|Error:/.test(line) && isErr) level = 'ERROR';
      else if (isErr) level = 'WARN';
      out.push({ t: Date.now(), level, thread, text: line });
    }
  }
}
