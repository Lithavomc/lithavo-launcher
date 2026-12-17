import { readJoinLink } from './partner-join';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, safeStorage, shell } from 'electron';
import { P, bus, errMsg, safeJoin, setRoot, CancelledError } from './util';
import { getSettings, loadSettings } from './settings';
import { hooks, loadInstances, getConfig, launchInstance, allConfigs } from './instances';
import { badgeLookChanged, badgeStop } from './badge';
import { friendsFocus, initFriends } from './friends';
import { myRole, onGameServer } from './roles';
import { refreshCompanionConfigs, setCompanionDir } from './cosmetics';
import { runningIds } from './core/game';
import { loadAccounts, setCipher } from './auth/accounts';
import { importArchive } from './content/modpack';
import { buildApi } from './api';
import { setAgentJar } from './menu/agent';
import { ensurePanorama } from './menu/pack';
import { closeOverlay, initOverlay, openOverlay } from './overlay';
import { closeHud, hideHuds, initHud } from './hud';
import { discordGameStarted, discordGameStopped } from './discord';
import { APP_ID, appIcon, describeWindow, initShortcuts, launchRequest, scheduleJumpList } from './shortcuts';
import { initNotify, notify, notifyIcon, onTaskEvent, startBreakReminder, stopBreakReminder } from './notify';
import { scheduleUpdateChecks, onUpdateSettingsChanged } from './updater';
import { chooseRoot, migrateLegacyFiles } from './legacy';
import type { Settings } from '../shared/types';

import { tr, uiLang } from './i18n';
import { setPngTranslator } from './menu/png';
setPngTranslator((fr) => tr(fr));

// ------------------------------------------------------------ erreurs non interceptées
// Défaut connu de undici (le client HTTP de Node) : quand un serveur ferme la connexion alors que la lecture de la
// réponse est en pause (fichier écrit sur un disque lent), une assertion interne est levée hors de toute promesse.
// Sans gestionnaire, Electron affiche une boîte d'erreur qui bloque le launcher pendant une installation. Le
// téléchargement concerné, privé de données, est abandonné puis relancé par le téléchargeur (détection de blocage,
// nouvelles tentatives) : l'erreur est seulement journalisée. Toute autre erreur garde la boîte d'erreur habituelle.
const undiciGlitch = (e: unknown) => e instanceof Error && (e as NodeJS.ErrnoException).code === 'ERR_ASSERTION' && /internal[\\/]deps[\\/]undici/.test(e.stack || '');
process.on('uncaughtException', (e) => {
  if (undiciGlitch(e)) {
    console.warn('[réseau] incident interne de undici ignoré (le téléchargement sera relancé) :', e.message.split('\n')[0]);
    return;
  }
  console.error('[erreur non interceptée]', e);
  dialog.showErrorBox(tr("Une erreur JavaScript est survenue dans le processus principal"), `${tr("Exception non interceptée :")}\n${e instanceof Error ? e.stack || e.message : String(e)}`);
});

// ------------------------------------------------------------ dossier de données
// (les données de l'ancien nom, « StrataLauncher », sont reprises au premier démarrage : voir legacy.ts)
/** essais automatiques (jamais dans l'application installée) : fenêtre gardée invisible */
const HIDDEN_TEST = !app.isPackaged && process.env.LITHAVO_HIDDEN === '1';
const rootChoice = process.env.LITHAVO_ROOT ? { root: process.env.LITHAVO_ROOT, note: '' } : chooseRoot(app.getPath('appData'), 'LithavoLauncher');
const root = rootChoice.root;
if (rootChoice.note) console.log(`[données] ${rootChoice.note}`);
setRoot(root);
app.setPath('userData', path.join(root, 'electron'));
app.setAppUserModelId(APP_ID);
// Tests automatisés : dossier « Bureau » de remplacement (jamais le vrai bureau de l'utilisateur)
if (process.env.LITHAVO_DESKTOP) app.setPath('desktop', process.env.LITHAVO_DESKTOP);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
migrateLegacyFiles(root);

// Pas de fonctionnalités Chromium inutiles pour un launcher : démarrage et mémoire plus légers.
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService,SpareRendererForSitePerProcess');

protocol.registerSchemesAsPrivileged([{ scheme: 'lithavo', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
/** Types des fichiers locaux servis par lithavo:// quand ils sont lus directement. */
const LOCAL_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain', '.log': 'text/plain', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm' };

let win: BrowserWindow | null = null;
const pendingFiles: string[] = [];

// fond du cadre de l'application (--bg-app dans app.css)
const THEME_BG: Record<string, string> = { dark: '#07090e', light: '#e6ebf2' };

function effectiveTheme(s: Settings) {
  return s.theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : s.theme;
}

function overlayFor(s: Settings) {
  const t = effectiveTheme(s);
  return t === 'dark' ? { color: '#00000000', symbolColor: '#9dabc2', height: 52 } : { color: '#00000000', symbolColor: '#4b5a72', height: 52 };
}

function createWindow() {
  const s = getSettings();
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    title: tr("Lithavo Launcher"),
    backgroundColor: THEME_BG[effectiveTheme(s)],
    titleBarStyle: 'hidden',
    titleBarOverlay: overlayFor(s),
    icon: appIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      v8CacheOptions: 'code',
      ...(HIDDEN_TEST ? { backgroundThrottling: false } : {}),
    },
  });
  describeWindow(win);
  if (!HIDDEN_TEST) win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://') && !url.startsWith(process.env.VITE_DEV_SERVER_URL || '\0')) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  loadRenderer(win);
  win.on('closed', () => {
    win = null;
    closeOverlay();
  });
}

/** Charge l'interface ; le fragment (#overlay=…) sélectionne la vue du Menu Lithavo. */
function loadRenderer(w: BrowserWindow, hash?: string) {
  if (process.env.VITE_DEV_SERVER_URL) w.loadURL(process.env.VITE_DEV_SERVER_URL + (hash ? `#${hash}` : ''));
  else w.loadFile(path.join(__dirname, 'renderer', 'index.html'), hash ? { hash } : undefined);
}

/** Les événements vont à toutes les fenêtres : launcher et Menu Lithavo. */
function send(channel: string, payload: unknown) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('event', channel, payload);
}

/** Pré-calcule le panorama du thème choisi (quelques secondes, dans un thread séparé). */
let panoTimer: NodeJS.Timeout | undefined;
function schedulePanorama(delay: number) {
  clearTimeout(panoTimer);
  panoTimer = setTimeout(() => {
    const s = getSettings();
    if (s.menuEnabled && s.menuTheme !== 'vanilla') ensurePanorama(s.menuTheme, s.accent).catch((e) => console.error('[menu]', e));
  }, delay);
}

const pendingLaunches: string[] = [];
/** Interface chargée (isLoading() reste vrai pendant l'événement did-finish-load) */
let rendererReady = false;

let joinAsked = false;
function handleArgv(argv: string[]) {
  for (const a of argv.slice(1)) {
    if (readJoinLink(a)) joinAsked = true;
    else if (/\.(mrpack|zip)$/i.test(a) && fs.existsSync(a)) pendingFiles.push(a);
  }
  const launch = launchRequest(argv.slice(1));
  if (launch) pendingLaunches.push(launch);
  flushFiles();
}

/** Raccourci d'instance (bureau ou barre des tâches) : lance directement le jeu. */
function flushLaunches() {
  while (pendingLaunches.length) {
    const id = pendingLaunches.shift()!;
    let name = id;
    try {
      name = getConfig(id).name;
    } catch {
      send('toast', { type: 'error', title: tr("Raccourci invalide"), message: tr("Cette instance n’existe plus. Supprimez le raccourci ou recréez-le depuis l’instance.") });
      continue;
    }
    if (runningIds().includes(id)) {
      send('toast', { type: 'info', title: tr("{0} est déjà lancé", name) });
      continue;
    }
    const reveal = () => {
      if (win) {
        if (win.isMinimized()) win.restore();
        win.show();
      }
    };
    launchInstance(id)
      .then((r) => {
        if (!r?.blocked) return;
        reveal();
        send('mod-check', { report: r.blocked, launch: {} });
      })
      .catch((e) => {
        reveal();
        send('toast', { type: 'error', title: tr("Lancement de {0} impossible", name), message: errMsg(e) });
      });
  }
}

function flushFiles() {
  if (!win || !rendererReady) return;
  flushLaunches();
  // l'interface demande le serveur (takePendingJoin) : elle peut aussi n'être pas encore prête à écouter
  if (joinAsked) send('partners.open', null);
  joinAsked = false;
  while (pendingFiles.length) {
    const f = pendingFiles.shift()!;
    send('toast', { type: 'info', title: tr("Import en cours"), message: path.basename(f) });
    importArchive(f)
      .then((i) => send('toast', { type: 'success', title: tr("Instance importée"), message: i.name }))
      .catch((e) => send('toast', { type: 'error', title: tr("Import impossible"), message: errMsg(e) }));
  }
}

app.on('second-instance', (_e, argv) => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  handleArgv(argv);
});

app.whenReady().then(async () => {
  // liens lithavomc:// du site (l'installateur les déclare aussi) ; pas en développement, où ce serait electron.exe
  if (app.isPackaged && !app.isDefaultProtocolClient('lithavomc')) app.setAsDefaultProtocolClient('lithavomc');
  // Fichiers locaux servis via lithavo://file/<chemin relatif au dossier de données>
  protocol.handle('lithavo', async (req) => {
    let file: string;
    try {
      const u = new URL(req.url);
      file = safeJoin(P.root, decodeURIComponent(u.pathname.replace(/^\/+/, '')));
    } catch {
      return new Response('Not found', { status: 404 });
    }
    try {
      return await net.fetch(pathToFileURL(file).toString());
    } catch {
      // le chargeur de fichiers de Chromium échoue au-delà de 260 caractères (dossier de données très profond) :
      // lecture directe, que Node gère pour les chemins longs
      try {
        const type = LOCAL_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
        return new Response(await fs.promises.readFile(file), { headers: { 'content-type': type } });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    }
  });

  // Jetons Microsoft chiffrés par le système (DPAPI sous Windows) via l'API asynchrone d'Electron.
  const encAvailable = await safeStorage.isAsyncEncryptionAvailable().catch(() => false);
  setCipher({
    available: encAvailable,
    encrypt: async (s) => (encAvailable ? `dpapi:${(await safeStorage.encryptStringAsync(s)).toString('base64')}` : `plain:${Buffer.from(s).toString('base64')}`),
    decrypt: async (s) =>
      s.startsWith('dpapi:') ? (await safeStorage.decryptStringAsync(Buffer.from(s.slice(6), 'base64'))).result : Buffer.from(s.replace(/^plain:/, ''), 'base64').toString(),
  });

  await fs.promises.mkdir(P.root, { recursive: true });
  await loadSettings();
  await Promise.all([loadInstances(), loadAccounts()]);

  hooks.trash = async (p: string) => {
    try {
      await shell.trashItem(p);
    } catch {
      await fs.promises.rm(p, { recursive: true, force: true });
    }
  };
  hooks.onGameStart = (id, info) => {
    startBreakReminder(id);
    discordGameStarted(id, info.server);
    const b = getSettings().launcherBehavior;
    if (!win || HIDDEN_TEST) return;
    if (b === 'minimize') win.minimize();
    else if (b === 'hide') win.hide();
  };
  hooks.onGameStop = (id, info) => {
    closeOverlay(id);
    closeHud(id);
    stopBreakReminder(id);
    discordGameStopped(id);
    // Le launcher réapparaît quand le jeu se ferme (et passe au premier plan en cas de plantage).
    if (win && !HIDDEN_TEST && (info.crashed || getSettings().launcherBehavior !== 'keep')) {
      if (!win.isVisible()) win.show();
      if (win.isMinimized()) win.restore();
      if (info.crashed) win.focus();
    }
    if (info.crashed) {
      let name = id;
      try {
        name = getConfig(id).name;
      } catch {
        /* supprimée */
      }
      send('toast', { type: 'error', title: tr("{0} a planté", name), message: info.diagnosis[0] || tr("Consultez l'onglet Journaux de l'instance.") });
      notify(tr("{0} a planté", name), info.diagnosis[0] || tr("Ouvrez le launcher pour voir le diagnostic."));
    }
  };

  initNotify(() => win, notifyIcon(__dirname));
  bus.on('task', onTaskEvent);
  const api = buildApi(() => win);
  // langue de l'interface, demandée de façon synchrone par le preload avant le premier rendu
  ipcMain.on('lithavo:lang', (e) => {
    e.returnValue = uiLang();
  });
  ipcMain.handle('api', async (_e, method: string, args: unknown[]) => {
    const fn = api[method];
    if (!fn) return { ok: false, error: tr("Méthode inconnue : {0}", method) };
    try {
      return { ok: true, data: await fn(...(Array.isArray(args) ? args : [])) };
    } catch (e) {
      if (e instanceof CancelledError) return { ok: false, error: tr("Opération annulée"), cancelled: true };
      console.error(`[api] ${method}:`, e);
      return { ok: false, error: errMsg(e) };
    }
  });

  // Menu Lithavo : agent Java fourni avec l'application, fenêtre superposée au jeu
  setAgentJar(app.isPackaged ? path.join(process.resourcesPath, 'lithavo-agent.jar') : path.join(app.getAppPath(), 'resources', 'lithavo-agent.jar'));
  // Mod Lithavo Companion : cosmétiques, émotes, badge et disposition de l'écran titre
  setCompanionDir(path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources'), 'companion'));
  initOverlay({ preload: path.join(__dirname, 'preload.js'), load: (w, hash) => loadRenderer(w, hash) });
  initHud({ preload: path.join(__dirname, 'preload.js'), load: (w, hash) => loadRenderer(w, hash) });
  bus.on('agent-open', (e: { instanceId: string; source: string }) => {
    console.log(`[menu] ouverture demandée par le jeu (${e.source === 'hotkey' ? 'raccourci' : 'bouton'})`);
    hideHuds();
    openOverlay(e.instanceId);
  });
  schedulePanorama(8000);

  for (const ch of ['task', 'tasks-cleared', 'game-log', 'game-state', 'instance', 'instance-removed', 'accounts', 'ms-login', 'toast', 'agent', 'update', 'friends', 'role']) {
    bus.on(ch, (payload) => send(ch, payload));
  }
  let lastMenuKey = '';
  let lastLang = uiLang();
  let lastCompanionKey = '';
  let lookTimer: NodeJS.Timeout | undefined;
  bus.on('settings', (s: Settings) => {
    send('settings', s);
    // changement de langue : l'interface est rechargée, les menus Windows reconstruits
    const lang = uiLang();
    if (lang !== lastLang) {
      lastLang = lang;
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.reload();
      scheduleJumpList(500);
    }
    // jeux déjà lancés avec Lithavo Companion : nouvelle configuration relue à chaud
    const companionKey = JSON.stringify([s.cosmetics, s.emotes, s.menuLayout, s.menuEnabled, s.badge, s.shareLook, s.showOthers]);
    if (!s.badge) void badgeStop();
    if (companionKey !== lastCompanionKey) {
      if (lastCompanionKey) {
        refreshCompanionConfigs(s, allConfigs()).catch(() => {});
        // une seule annonce quand plusieurs couleurs ou objets sont essayés à la suite
        clearTimeout(lookTimer);
        lookTimer = setTimeout(() => void badgeLookChanged(), 2000);
      }
      lastCompanionKey = companionKey;
    }
    const menuKey = `${s.menuEnabled}|${s.menuTheme}|${s.accent}`;
    if (menuKey !== lastMenuKey) {
      lastMenuKey = menuKey;
      schedulePanorama(2500);
    }
    if (win && process.platform === 'win32') {
      try {
        win.setTitleBarOverlay(overlayFor(s));
        win.setBackgroundColor(THEME_BG[effectiveTheme(s)]);
      } catch {
        /* non pris en charge */
      }
    }
  });
  nativeTheme.on('updated', () => {
    const s = getSettings();
    if (s.theme === 'system') bus.emit('settings', s);
  });

  createWindow();
  scheduleUpdateChecks();
  initFriends(() => !!win && win.isVisible() && !win.isMinimized());
  app.on('browser-window-focus', () => {
    friendsFocus();
    void myRole();
  });
  // rôle Lithavo : relu au démarrage et au changement de compte ; un changement met à jour la tenue publiée
  void myRole();
  bus.on('accounts', () => void myRole());
  bus.on('role', () => {
    void badgeLookChanged();
    // canal bêta ouvert ou fermé selon le rôle
    onUpdateSettingsChanged();
  });
  bus.on('game-server', ({ server }: { server: string }) => void onGameServer(server).catch(() => {}));
  // Une seule fois : un rechargement de l'interface ne doit ni relancer le jeu ni réimporter un fichier
  win!.webContents.once('did-finish-load', () => {
    rendererReady = true;
    handleArgv(process.argv);
  });
  initShortcuts();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
