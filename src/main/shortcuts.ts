// Raccourcis Windows : raccourci de bureau par instance (« --launch=<id> ») et liste de raccourcis
// de la barre des tâches (clic droit sur l'icône) avec les instances jouées récemment.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, nativeImage, shell } from 'electron';
import { getConfig, instanceDir, listInstances } from './instances';
import { request } from './net';
import { bus, exists } from './util';

import { tr } from './i18n';
/** Exécutable à lancer : l'original pour la version portable (elle s'extrait dans un dossier temporaire). */
export function launcherTarget(): { target: string; prefix: string } {
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  if (portable) return { target: portable, prefix: '' };
  if (app.isPackaged) return { target: process.execPath, prefix: '' };
  // Développement : electron.exe <dossier de l'application>
  return { target: process.execPath, prefix: `"${app.getAppPath()}" ` };
}

/**
 * Identité Windows de l'application. Les versions de développement ont la leur : Electron dépose dans le menu Démarrer un
 * raccourci « Electron » portant cet identifiant, et Windows affiche l'icône de ce raccourci dans la barre des tâches
 * pour toutes les applications qui le partagent (Lithavo apparaissait alors avec l'icône d'Electron).
 */
export const APP_ID = app.isPackaged ? 'com.lithavo.launcher' : 'com.lithavo.launcher.dev';

/** Icône .ico livrée à côté de l'application (hors de l'archive asar : Windows doit pouvoir la lire). */
export const appIcon = () => (app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(app.getAppPath(), 'resources', 'icon.ico'));

/** Icône, nom et commande de relance annoncés à la barre des tâches (épinglage compris). */
export function describeWindow(win: Electron.BrowserWindow) {
  if (process.platform !== 'win32') return;
  const { target, prefix } = launcherTarget();
  win.setAppDetails({ appId: APP_ID, appIconPath: appIcon(), appIconIndex: 0, relaunchCommand: `"${target}" ${prefix}`.trim(), relaunchDisplayName: 'Lithavo Launcher' });
}

/**
 * Répare les raccourcis Windows qui portent l'identité de Lithavo mais mènent ailleurs (exécutable d'Electron d'une
 * version de développement, dossier temporaire disparu de la version portable) : ce sont eux qui donnaient une
 * mauvaise icône. Les autres raccourcis ne sont pas touchés.
 */
export async function repairShortcuts(): Promise<string[]> {
  if (process.platform !== 'win32' || !app.isPackaged) return [];
  const { target } = launcherTarget();
  const roaming = app.getPath('appData');
  const start = path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const done: string[] = [];
  for (const dir of [start, path.join(roaming, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'), app.getPath('desktop')]) {
    for (const name of await fsp.readdir(dir).catch(() => [] as string[])) {
      if (!/\.lnk$/i.test(name)) continue;
      const file = path.join(dir, name);
      let link: Electron.ShortcutDetails;
      try {
        link = shell.readShortcutLink(file);
      } catch {
        continue;
      }
      if (link.appUserModelId !== APP_ID || /--launch=/.test(link.args || '')) continue;
      const foreign = /^electron\.exe$/i.test(path.basename(link.target));
      if (!foreign && path.resolve(link.target).toLowerCase() === path.resolve(target).toLowerCase() && link.icon) continue;
      if (foreign && /^electron\.lnk$/i.test(name)) {
        // raccourci déposé par Electron lui-même pour une version de développement
        await shell.trashItem(file).catch(() => fsp.rm(file, { force: true }));
        done.push(`retiré : ${name}`);
        continue;
      }
      if (!foreign && (await exists(link.target)) && !/[\\/]Temp[\\/]/i.test(link.target)) {
        // autre installation de Lithavo toujours présente : seule son icône est précisée
        if (!link.icon && shell.writeShortcutLink(file, 'update', { ...link, icon: link.target, iconIndex: 0 })) done.push(`icône : ${name}`);
        continue;
      }
      if (shell.writeShortcutLink(file, 'update', { ...link, target, args: '', cwd: path.dirname(target), icon: target, iconIndex: 0 })) done.push(`réparé : ${name}`);
    }
  }
  return done;
}

export const launchArg = (id: string) => `--launch=${id}`;

/** Instance demandée par un raccourci (ligne de commande). */
export function launchRequest(argv: string[]): string | null {
  for (const a of argv) {
    const m = /^--launch=([A-Za-z0-9._-]{1,120})$/.exec(a);
    if (m) return m[1];
  }
  return null;
}

/** Fichier .ico (images PNG intégrées, 16 à 256 px) à partir de l'icône de l'instance. */
function pngsToIco(images: { size: number; png: Buffer }[]) {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach((img, i) => {
    const e = 6 + i * 16;
    head.writeUInt8(img.size >= 256 ? 0 : img.size, e);
    head.writeUInt8(img.size >= 256 ? 0 : img.size, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(img.png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += img.png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

async function iconSource(id: string): Promise<Electron.NativeImage | null> {
  const cfg = getConfig(id);
  let img: Electron.NativeImage | null = null;
  if (cfg.icon === 'file') img = nativeImage.createFromPath(path.join(instanceDir(id), 'icon.png'));
  else if (cfg.icon?.startsWith('https://')) {
    try {
      const r = await request(cfg.icon, { timeout: 8000 });
      img = nativeImage.createFromBuffer(Buffer.from(await r.arrayBuffer()));
    } catch {
      img = null;
    }
  }
  return img && !img.isEmpty() ? img : null;
}

/** Icône .ico de l'instance (régénérée si l'icône a changé). null : icône du launcher. */
export async function instanceIco(id: string): Promise<string | null> {
  const cfg = getConfig(id);
  if (!cfg.icon) return null;
  const ico = path.join(instanceDir(id), 'shortcut.ico');
  const stamp = path.join(instanceDir(id), 'shortcut.ico.src');
  const key = cfg.icon === 'file' ? `file:${(await fsp.stat(path.join(instanceDir(id), 'icon.png')).catch(() => null))?.mtimeMs ?? 0}` : cfg.icon;
  if ((await exists(ico)) && (await fsp.readFile(stamp, 'utf8').catch(() => '')) === key) return ico;
  const img = await iconSource(id);
  if (!img) return null;
  const { width, height } = img.getSize();
  // Recadrage carré centré
  const side = Math.min(width, height);
  const square = width === height ? img : img.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
  // Icônes en pixel art (petites) : agrandissement sans lissage pour rester net
  const pixelArt = side <= 64;
  const images = [16, 32, 48, 256].map((size) => ({ size, png: square.resize({ width: size, height: size, quality: pixelArt && size > side ? 'good' : 'best' }).toPNG() }));
  await fsp.writeFile(ico, pngsToIco(images));
  await fsp.writeFile(stamp, key);
  return ico;
}

const safeName = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/[. ]+$/, '').trim().slice(0, 80) || 'Minecraft';

export async function createDesktopShortcut(id: string): Promise<string> {
  if (process.platform !== 'win32') throw new Error(tr("Disponible uniquement sous Windows"));
  const cfg = getConfig(id);
  const { target, prefix } = launcherTarget();
  const file = path.join(app.getPath('desktop'), `${safeName(cfg.name)} (Lithavo).lnk`);
  const ico = await instanceIco(id).catch(() => null);
  const ok = shell.writeShortcutLink(file, (await exists(file)) ? 'replace' : 'create', {
    target,
    args: `${prefix}${launchArg(id)}`,
    cwd: path.dirname(target),
    description: tr("Lancer {0} (Minecraft {1}) avec Lithavo Launcher", cfg.name, cfg.gameVersion),
    icon: ico || target,
    iconIndex: 0,
    appUserModelId: APP_ID,
  });
  if (!ok) throw new Error(tr("Windows a refusé la création du raccourci."));
  return file;
}

// ------------------------------------------------------------------ liste de raccourcis (barre des tâches)

let timer: NodeJS.Timeout | undefined;
let lastResult = '';

export async function updateJumpList() {
  if (process.platform !== 'win32') return 'unsupported';
  const { target, prefix } = launcherTarget();
  const list = (await listInstances())
    .filter((i) => i.lastPlayed)
    .sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0))
    .slice(0, 6);
  const items: Electron.JumpListItem[] = [];
  for (const i of list) {
    const ico = await instanceIco(i.id).catch(() => null);
    items.push({
      type: 'task',
      title: i.name.slice(0, 60),
      description: tr("Minecraft {0} · lancer avec Lithavo", i.gameVersion),
      program: target,
      args: `${prefix}${launchArg(i.id)}`,
      iconPath: ico || target,
      iconIndex: 0,
    });
  }
  if (!items.length) {
    app.setJumpList(null);
    return (lastResult = 'empty');
  }
  // Catégorie personnalisée ; si Windows la refuse (éléments récents désactivés), tâches simples
  let r: string = app.setJumpList([{ type: 'custom', name: tr("Jouer à"), items }]);
  if (r !== 'ok') {
    app.setJumpList(null);
    r = app.setUserTasks(
      items.map((t) => ({ program: t.program!, arguments: t.args!, title: t.title!, description: t.description!, iconPath: t.iconPath!, iconIndex: 0 })),
    )
      ? 'ok (tâches)'
      : 'error';
  }
  return (lastResult = r);
}

export function scheduleJumpList(delay = 1500) {
  clearTimeout(timer);
  timer = setTimeout(() => void updateJumpList().catch((e) => console.error('[jumplist]', e)), delay);
}

export const jumpListStatus = () => lastResult;

export function initShortcuts() {
  setTimeout(() => void repairShortcuts().then((r) => r.length && console.log(`[raccourcis] ${r.join(' ; ')}`)).catch((e) => console.error('[raccourcis]', e)), 6000);
  scheduleJumpList(4000);
  bus.on('instance', () => scheduleJumpList());
  bus.on('instance-removed', () => scheduleJumpList());
  bus.on('game-state', () => scheduleJumpList());
}
