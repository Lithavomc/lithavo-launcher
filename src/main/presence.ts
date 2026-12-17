// Serveur sur lequel se trouve chaque partie en cours, lu dans le journal du jeu : toutes les versions de Minecraft y
// écrivent « Connecting to <adresse>, <port> ». Sert aux amis (« sur quel serveur ») et aux statistiques.
import type { AgentStats, GameState, LogLine } from '../shared/types';
import { bus } from './util';

const games = new Map<string, { server: string; first: string }>();

const CONNECT = /^Connecting to ([^\s,]+), (\d{1,5})\.?$/;
const LEFT = /^(?:Client disconnected with reason|Starting integrated minecraft server|Connection (?:lost|refused)|Couldn't connect to server)/;

/** « exemple.fr » ou « exemple.fr:25570 » (port habituel omis). */
export const serverLabel = (host: string, port: number) => (port === 25565 ? host : `${host}:${port}`);

/** Adresse que personne d'autre ne peut rejoindre (ce PC, réseau local) : jamais montrée aux amis. */
export function isPrivateAddress(address: string): boolean {
  const host = address.replace(/:\d+$/, '').toLowerCase();
  return /^(?:localhost|.*\.(?:local|lan|home|internal)|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(?:1[6-9]|2\d|3[01])\..*|0\.0\.0\.0|\[.*|.*:.*)$/.test(host) || !host.includes('.');
}

function set(id: string, server: string) {
  const g = games.get(id);
  if (!g || g.server === server) return;
  g.server = server;
  if (server && !g.first) g.first = server;
  bus.emit('game-server', { instanceId: id, server });
}

bus.on('game-state', (g: GameState) => {
  // le résultat est gardé jusqu'à la partie suivante : les statistiques le lisent à la fermeture du jeu
  if (g.running) games.set(g.instanceId, { server: '', first: '' });
});
bus.on('game-log', ({ instanceId, lines }: { instanceId: string; lines: LogLine[] }) => {
  for (const l of lines) {
    const m = CONNECT.exec(l.text.trim());
    if (m) set(instanceId, serverLabel(m[1].replace(/\.$/, ''), Number(m[2])));
    else if (LEFT.test(l.text)) set(instanceId, '');
  }
});
// retour à l'écran titre (signalé par l'agent Java) : la partie n'est plus sur un serveur
bus.on('agent', ({ instanceId, stats }: { instanceId: string; stats: AgentStats }) => {
  if (stats.screen === 'title') set(instanceId, '');
});

/** Serveur de la partie en cours ; vide en solo ou dans les menus. */
export const currentServer = (id: string) => games.get(id)?.server || '';
/** Premier serveur rejoint pendant la dernière partie. */
export const visitedServer = (id: string) => games.get(id)?.first || undefined;
