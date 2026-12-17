// Menu Lithavo : fenêtre du launcher affichée par-dessus le jeu (ouverte par le bouton en jeu ou le
// raccourci clavier, via l'agent). Elle couvre la fenêtre du jeu, sans bordure et transparente.
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow, ClipboardItem, clipboard, nativeImage, screen, shell } from 'electron';
import { agentStats, sendToAgent } from './menu/agent';
import { gameInfo, getLogs, isRunning } from './core/game';
import { fileUrl, gameDirOf, getInstance, instanceDir } from './instances';
import { getSettings } from './settings';
import { safeJoin } from './util';

import { tr } from './i18n';
let overlay: BrowserWindow | null = null;
let overlayInstance = '';

export interface OverlayDeps {
  preload: string;
  load: (w: BrowserWindow, hash: string) => void;
}
let deps: OverlayDeps | null = null;
export function initOverlay(d: OverlayDeps) {
  deps = d;
}

export function overlayWindow() {
  return overlay && !overlay.isDestroyed() ? overlay : null;
}

function targetBounds(instanceId: string): Electron.Rectangle {
  const st = agentStats(instanceId);
  const w = st?.win;
  let rect: Electron.Rectangle | null = null;
  if (w && !w.iconified && w.w > 200 && w.h > 150) {
    rect = { x: w.x, y: w.y, width: w.w, height: w.h };
    // GLFW (LWJGL 3) donne des pixels physiques ; Electron travaille en pixels logiques.
    if (process.platform === 'win32' && w.dpiAware) rect = screen.screenToDipRect(null, rect);
  }
  const display = rect ? screen.getDisplayMatching(rect) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.workArea;
  if (!rect) return area;
  // Fenêtre de jeu trop petite pour le menu : on centre une zone confortable sur elle.
  const minW = 900;
  const minH = 600;
  if (rect.width < minW || rect.height < minH) {
    const width = Math.min(Math.max(rect.width, minW), area.width);
    const height = Math.min(Math.max(rect.height, minH), area.height);
    let x = Math.round(rect.x + rect.width / 2 - width / 2);
    let y = Math.round(rect.y + rect.height / 2 - height / 2);
    x = Math.min(Math.max(x, area.x), area.x + area.width - width);
    y = Math.min(Math.max(y, area.y), area.y + area.height - height);
    return { x, y, width, height };
  }
  return rect;
}

export function openOverlay(instanceId: string) {
  if (!deps || !isRunning(instanceId)) return false;
  const existing = overlayWindow();
  if (existing) {
    if (overlayInstance === instanceId) {
      existing.show();
      existing.focus();
      return true;
    }
    existing.close();
  }
  const bounds = targetBounds(instanceId);
  const w = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: tr("Menu Lithavo"),
    webPreferences: { preload: deps.preload, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setMenu(null);
  overlay = w;
  overlayInstance = instanceId;
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.once('ready-to-show', () => {
    w.show();
    w.focus();
  });
  w.on('closed', () => {
    console.log('[menu] fermé');
    if (overlay === w) overlay = null;
    // Rend la main au jeu
    sendToAgent(instanceId, { type: 'focus' });
  });
  deps.load(w, `overlay=${encodeURIComponent(instanceId)}`);
  return true;
}

export function closeOverlay(instanceId?: string) {
  const w = overlayWindow();
  if (w && (!instanceId || instanceId === overlayInstance)) w.close();
}

// ------------------------------------------------------------------ données du Menu Lithavo

let memCache: { pid: number; at: number; mb: number | null } | null = null;

/** Mémoire de travail du processus Java (Mo), via tasklist (sans dépendance native). */
function processMemory(pid: number): Promise<number | null> {
  if (memCache && memCache.pid === pid && Date.now() - memCache.at < 1500) return Promise.resolve(memCache.mb);
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 4000 }, (err, out) => {
      let mb: number | null = null;
      if (!err) {
        const cols = out.trim().split('","');
        const last = cols[cols.length - 1] || '';
        const kb = Number(last.replace(/[^\d]/g, ''));
        if (kb > 0) mb = Math.round(kb / 1024);
      }
      memCache = { pid, at: Date.now(), mb };
      resolve(mb);
    });
  });
}

export async function overlayContext(instanceId: string) {
  const instance = await getInstance(instanceId);
  const g = gameInfo(instanceId);
  const s = getSettings();
  return {
    instance,
    running: !!g,
    startedAt: g?.startedAt ?? null,
    memoryMb: g?.pid ? await processMemory(g.pid) : null,
    stats: agentStats(instanceId),
    hotkey: s.overlayHotkey,
  };
}

const SHOT_RE = /\.(png|jpe?g)$/i;

export async function listScreenshots(instanceId: string) {
  const dir = path.join(gameDirOf(instanceId), 'screenshots');
  let names: string[] = [];
  try {
    names = (await fsp.readdir(dir)).filter((n) => SHOT_RE.test(n));
  } catch {
    return [];
  }
  const out = await Promise.all(
    names.map(async (name) => {
      const p = path.join(dir, name);
      const st = await fsp.stat(p).catch(() => null);
      return st ? { name, path: p, url: fileUrl(p, st.mtimeMs), size: st.size, modified: st.mtimeMs } : null;
    }),
  );
  return out.filter(Boolean).sort((a, b) => b!.modified - a!.modified);
}

function screenshotPath(instanceId: string, name: string) {
  if (!SHOT_RE.test(name)) throw new Error(tr("Fichier refusé"));
  return safeJoin(path.join(gameDirOf(instanceId), 'screenshots'), name);
}

export async function copyScreenshot(instanceId: string, name: string) {
  const img = nativeImage.createFromPath(screenshotPath(instanceId, name));
  if (img.isEmpty()) throw new Error(tr("Image illisible"));
  // API asynchrone du presse-papiers (Electron 45) : l'image est copiée au format PNG.
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })]);
  return true;
}

export async function trashScreenshot(instanceId: string, name: string) {
  await shell.trashItem(screenshotPath(instanceId, name));
  return true;
}

export function showScreenshot(instanceId: string, name: string) {
  shell.showItemInFolder(screenshotPath(instanceId, name));
  return true;
}

/** Messages du chat, lus dans les journaux de la partie en cours. */
export function chatLines(instanceId: string) {
  const out: { t: number; text: string }[] = [];
  for (const l of getLogs(instanceId)) {
    const i = l.text.indexOf('[CHAT] ');
    if (i >= 0) out.push({ t: l.t, text: l.text.slice(i + 7).replace(/§[0-9a-fk-or]/gi, '') });
  }
  return out.slice(-500);
}

const notesFile = (id: string) => path.join(instanceDir(id), 'lithavo-notes.txt');

export async function readNotes(instanceId: string) {
  return fsp.readFile(notesFile(instanceId), 'utf8').catch(() => '');
}

export async function writeNotes(instanceId: string, text: string) {
  if (typeof text !== 'string' || text.length > 200_000) throw new Error(tr("Notes trop longues"));
  await fsp.writeFile(notesFile(instanceId), text, 'utf8');
  return true;
}
