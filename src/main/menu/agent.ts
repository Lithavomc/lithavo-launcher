// Liaison avec l'agent Java injecté dans le jeu (bouton « Menu Lithavo » et raccourci clavier).
// Serveur TCP local (127.0.0.1, port aléatoire) ; chaque lancement reçoit un jeton aléatoire, et
// seules les connexions qui le présentent sont acceptées.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type { AgentStats, OverlayHotkey } from '../../shared/types';
import { P, bus, ensureDir, exists, sha1 } from '../util';
import { uiLang } from '../i18n';

let agentJar = '';
/** Chemin du jar de l'agent fourni avec l'application (défini au démarrage par le processus principal). */
export function setAgentJar(p: string) {
  agentJar = p;
}

interface Session {
  instanceId: string;
  token: string;
  socket?: net.Socket;
  stats: AgentStats;
}

const sessions = new Map<string, Session>();
let server: net.Server | null = null;
let serverPort = 0;

function emptyStats(): AgentStats {
  return { connected: false, ready: false, hotkey: false, button: null, fps: -1, fpsHistory: [], screen: null, win: null };
}

async function ensureServer(): Promise<number> {
  if (server && serverPort) return serverPort;
  server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    socket.setNoDelay(true);
    let buf = '';
    let session: Session | undefined;
    const timer = setTimeout(() => !session && socket.destroy(), 5000);
    socket.on('data', (chunk: string) => {
      buf += chunk;
      if (buf.length > 1 << 16) return socket.destroy();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (!session) {
          // Premier message : authentification par jeton
          const s = msg?.type === 'hello' && typeof msg.token === 'string' ? [...sessions.values()].find((x) => x.token === msg.token) : undefined;
          if (!s) return socket.destroy();
          clearTimeout(timer);
          s.socket?.destroy();
          s.socket = socket;
          s.stats.connected = true;
          session = s;
          bus.emit('agent', { instanceId: s.instanceId, type: 'hello', stats: s.stats });
          continue;
        }
        handle(session, msg);
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer);
      if (session && session.socket === socket) {
        session.socket = undefined;
        session.stats.connected = false;
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject);
    server!.listen(0, '127.0.0.1', () => resolve());
  });
  serverPort = (server.address() as net.AddressInfo).port;
  return serverPort;
}

function handle(s: Session, msg: any) {
  const st = s.stats;
  switch (msg?.type) {
    case 'ready':
      st.ready = true;
      st.hotkey = !!msg.hotkey;
      break;
    case 'button':
      st.button = msg.screen === 'pause' ? 'pause' : 'title';
      break;
    case 'stats': {
      if (typeof msg.fps === 'number' && msg.fps >= 0) {
        st.fps = msg.fps;
        st.fpsHistory.push(msg.fps);
        if (st.fpsHistory.length > 120) st.fpsHistory.shift();
      }
      if (msg.win && typeof msg.win.x === 'number') st.win = msg.win;
      st.screen = typeof msg.screen === 'string' ? msg.screen : null;
      break;
    }
    case 'open':
      bus.emit('agent-open', { instanceId: s.instanceId, source: msg.source === 'hotkey' ? 'hotkey' : 'button' });
      return;
    default:
      return;
  }
  bus.emit('agent', { instanceId: s.instanceId, type: msg.type, stats: st });
}

/** Copie l'agent dans le dossier de données (le dossier de l'application portable est temporaire). */
async function installedJar(): Promise<string | null> {
  if (!agentJar || !(await exists(agentJar))) return null;
  const data = await fsp.readFile(agentJar);
  const dest = path.join(P.root, 'agent', `lithavo-agent-${sha1(data).slice(0, 10)}.jar`);
  if (!(await exists(dest))) {
    await ensureDir(path.dirname(dest));
    await fsp.writeFile(dest, data);
  }
  return dest;
}

/** Prépare une session pour un lancement : renvoie les arguments JVM à ajouter (ou null si indisponible). */
export async function prepareAgent(instanceId: string, hotkey: OverlayHotkey): Promise<string[] | null> {
  const jar = await installedJar();
  if (!jar) return null;
  const port = await ensureServer();
  endSession(instanceId);
  const token = crypto.randomBytes(18).toString('hex');
  sessions.set(instanceId, { instanceId, token, stats: emptyStats() });
  return [`-javaagent:${jar}=${port}:${token}:${hotkey}:${uiLang()}`];
}

export function endSession(instanceId: string) {
  const s = sessions.get(instanceId);
  if (!s) return;
  s.socket?.destroy();
  sessions.delete(instanceId);
}

export function agentStats(instanceId: string): AgentStats | null {
  return sessions.get(instanceId)?.stats ?? null;
}

export function sendToAgent(instanceId: string, msg: Record<string, unknown>) {
  const s = sessions.get(instanceId);
  if (!s?.socket || s.socket.destroyed) return false;
  s.socket.write(JSON.stringify(msg) + '\n');
  return true;
}
