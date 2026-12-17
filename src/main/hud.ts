// Compteur d'images par seconde affiché dans un coin de la fenêtre du jeu.
// Petite fenêtre transparente, toujours au premier plan, qui ne prend jamais le focus et laisse
// passer les clics. Les mesures viennent de l'agent (FPS calculés par le jeu lui-même, chaque seconde).
import { BrowserWindow, screen } from 'electron';
import type { AgentStats, FpsCorner } from '../shared/types';
import { isRunning } from './core/game';
import { overlayWindow } from './overlay';
import { getSettings } from './settings';
import { bus } from './util';

import { tr } from './i18n';
const W = 118;
const H = 34;
const MARGIN = 10;

let deps: { preload: string; load: (w: BrowserWindow, hash: string) => void } | null = null;
const huds = new Map<string, BrowserWindow>();

export function initHud(d: { preload: string; load: (w: BrowserWindow, hash: string) => void }) {
  deps = d;
  bus.on('agent', (e: { instanceId: string; type: string; stats: AgentStats }) => {
    if (e.type === 'stats') update(e.instanceId, e.stats);
  });
  bus.on('settings', () => {
    if (getSettings().fpsOverlay === 'off') for (const id of [...huds.keys()]) closeHud(id);
  });
}

function create(instanceId: string) {
  const w = new BrowserWindow({
    width: W,
    height: H,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: tr("Compteur FPS Lithavo"),
    webPreferences: { preload: deps!.preload, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false },
  });
  w.setIgnoreMouseEvents(true);
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setMenu(null);
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.on('closed', () => {
    if (huds.get(instanceId) === w) huds.delete(instanceId);
  });
  deps!.load(w, `hud=${encodeURIComponent(instanceId)}`);
  huds.set(instanceId, w);
  return w;
}

function position(corner: FpsCorner, win: NonNullable<AgentStats['win']>) {
  let r: Electron.Rectangle = { x: win.x, y: win.y, width: win.w, height: win.h };
  if (process.platform === 'win32' && win.dpiAware) r = screen.screenToDipRect(null, r);
  const right = corner.endsWith('right');
  const bottom = corner.startsWith('bottom');
  return {
    x: Math.round(right ? r.x + r.width - W - MARGIN : r.x + MARGIN),
    y: Math.round(bottom ? r.y + r.height - H - MARGIN : r.y + MARGIN),
    width: W,
    height: H,
  };
}

function update(instanceId: string, st: AgentStats) {
  const corner = getSettings().fpsOverlay;
  if (!deps || corner === 'off' || !isRunning(instanceId)) return closeHud(instanceId);
  const win = st.win;
  const ov = overlayWindow();
  const visible = !!win && win.focused && !win.iconified && win.w > 100 && win.h > 80 && !(ov && ov.isVisible()) && st.fps >= 0;
  let w = huds.get(instanceId);
  if (!visible) {
    if (w && !w.isDestroyed() && w.isVisible()) w.hide();
    return;
  }
  if (!w || w.isDestroyed()) w = create(instanceId);
  const b = position(corner, win!);
  const cur = w.getBounds();
  if (cur.x !== b.x || cur.y !== b.y) w.setBounds(b);
  const payload = { fps: st.fps, history: st.fpsHistory.slice(-10) };
  const show = () => {
    if (w!.isDestroyed()) return;
    w!.webContents.send('event', 'hud', payload);
    if (!w!.isVisible()) w!.showInactive();
  };
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', show);
  else show();
}

export function closeHud(instanceId: string) {
  const w = huds.get(instanceId);
  huds.delete(instanceId);
  if (w && !w.isDestroyed()) w.destroy();
}

/** Masque immédiatement les compteurs (ouverture du Menu Lithavo). */
export function hideHuds() {
  for (const w of huds.values()) if (!w.isDestroyed()) w.hide();
}
