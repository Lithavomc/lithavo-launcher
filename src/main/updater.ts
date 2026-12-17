// Mises à jour du launcher avec electron-updater (flux « generic » : un dossier HTTPS contenant latest.yml,
// l'installateur et son .blockmap, produits par `npm run dist` quand une adresse est fournie). Aucune adresse
// n'est intégrée par défaut : celui qui distribue Lithavo la fournit (lithavo.config.json › updateUrl ou variable
// LITHAVO_UPDATE_URL au moment de la construction), ou l'utilisateur dans les paramètres.
// L'intégrité du téléchargement est vérifiée par electron-updater (SHA-512 annoncé dans latest.yml).
import { badgeApi } from './badge';
import { lithavoToken } from './friends';
import { roleOf } from './role-state';
import { BETA_BUILD } from './beta';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { AppUpdater } from 'electron-updater';
import type { UpdateState } from '../shared/types';
import { P, bus, errMsg } from './util';
import { getSettings } from './settings';
import { notify } from './notify';
import { runningIds } from './core/game';

import { tr } from './i18n';
declare const __LITHAVO_UPDATE_URL__: string;
/** Adresse fournie à la construction (`LITHAVO_UPDATE_URL=https://… npm run dist`), vide sinon. */
const BUILT_IN_FEED = typeof __LITHAVO_UPDATE_URL__ === 'string' ? __LITHAVO_UPDATE_URL__ : '';

let state: UpdateState = { status: 'idle', current: app.getVersion() };
let updater: AppUpdater | null = null;
let configured = '';
let timer: NodeJS.Timeout | null = null;

function set(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  bus.emit('update', state);
}

export function feedUrl(): string {
  return (getSettings().updateFeedUrl || process.env.LITHAVO_UPDATE_URL || BUILT_IN_FEED || '').trim();
}

/**
 * Canal bêta : dossier « beta/ » de l'API Lithavo, servi par index.php aux seuls comptes qui ont un rôle (jeton du
 * compte dans l'en-tête X-Lithavo-Token). Toujours suivi par une version bêta ; une version publique le suit si le
 * joueur a un rôle et l'a choisi. Sans rôle ou sans API : canal public.
 */
function betaFeed(): string {
  const api = badgeApi();
  if (!(BETA_BUILD || getSettings().betaChannel) || !roleOf().role || !api) return '';
  return api.replace(/[?#].*$/, '').replace(/[^/]*$/, '') + 'beta/';
}
/** canal public pour cette vérification : la bêta n'avait rien à proposer */
let betaEmpty = false;
// une version bêta n'a pas de canal public (la version publique n'est pas encore téléchargeable)
const currentFeed = () => (BETA_BUILD ? betaFeed() : (!betaEmpty && betaFeed()) || feedUrl());

/** HTTPS obligatoire (sauf adresse locale, pour les essais) : latest.yml porte l'empreinte de l'installateur. */
export function validateFeed(url: string): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return tr("Adresse invalide.");
  }
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return tr("L’adresse doit commencer par https:// (http:// n’est accepté que pour une adresse locale de test).");
  return null;
}

/** Le jeu de tests peut forcer le fonctionnement hors application empaquetée (LITHAVO_FORCE_DEV_UPDATE=1). */
const active = () => app.isPackaged || process.env.LITHAVO_FORCE_DEV_UPDATE === '1';

async function getUpdater(): Promise<AppUpdater | null> {
  const url = currentFeed();
  const invalid = validateFeed(url);
  if (!url || invalid || !active()) {
    set({ status: 'disabled', error: invalid || undefined, feed: url || undefined, disabledReason: !url ? 'no-feed' : invalid ? 'invalid-feed' : 'dev' });
    return null;
  }
  if (!updater) {
    const { autoUpdater } = await import('electron-updater');
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
    // la bêta (1.0.0-beta.N) suit beta.yml ; une version publique ne propose que des versions publiques
    autoUpdater.allowPrerelease = BETA_BUILD;
    if (BETA_BUILD) autoUpdater.channel = 'beta';
    autoUpdater.logger = { info: (m: unknown) => console.log('[maj]', m), warn: (m: unknown) => console.warn('[maj]', m), error: (m: unknown) => console.error('[maj]', m), debug: () => {} };
    if (!app.isPackaged) autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.on('checking-for-update', () => set({ status: 'checking', error: undefined, disabledReason: undefined }));
    autoUpdater.on('update-available', (i) => {
      set({ status: 'available', version: i.version, releaseDate: i.releaseDate, notes: notesOf(i.releaseNotes), checkedAt: Date.now() });
      notify(tr("Lithavo {0} est disponible", i.version), tr("Ouvrez Paramètres › À propos pour la télécharger."));
    });
    autoUpdater.on('update-not-available', () => set({ status: 'not-available', version: undefined, checkedAt: Date.now() }));
    autoUpdater.on('download-progress', (p) => set({ status: 'downloading', progress: p.percent / 100, bytesPerSecond: p.bytesPerSecond }));
    autoUpdater.on('update-downloaded', (i) => {
      set({ status: 'downloaded', version: i.version, progress: 1 });
      notify(tr("Lithavo {0} est prête", i.version), tr("Redémarrez le launcher pour l’installer."), { force: true });
    });
    autoUpdater.on('error', (e) => set({ status: 'error', error: friendly(e) }));
    updater = autoUpdater;
  }
  if (configured !== url) {
    // electron-updater lit aussi ce fichier (dossier de cache, éditeur attendu) : on le génère depuis le réglage.
    const yml = path.join(P.cache, 'app-update.yml');
    await fsp.mkdir(path.dirname(yml), { recursive: true });
    await fsp.writeFile(yml, `provider: generic\nurl: ${JSON.stringify(url)}\nupdaterCacheDirName: lithavo-launcher-updater\n`);
    updater.updateConfigPath = yml;
    updater.setFeedURL({ provider: 'generic', url });
    configured = url;
  }
  const beta = url === betaFeed();
  updater.requestHeaders = beta ? { 'X-Lithavo-Token': await lithavoToken().catch(() => '') } : null;
  // fichiers servis entiers par l'API : pas de téléchargement par morceaux
  updater.disableDifferentialDownload = beta;
  return updater;
}

/** Messages d'electron-updater (anglais, techniques) traduits pour l'utilisateur. */
function friendly(e: unknown): string {
  const m = errMsg(e);
  if (/checksum mismatch|sha512/i.test(m)) return tr("Le fichier téléchargé ne correspond pas à l’empreinte annoncée par latest.yml : mise à jour refusée par sécurité.");
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|net::ERR_/i.test(m)) return tr("Serveur de mises à jour injoignable. Vérifiez votre connexion ou l’adresse configurée.");
  if (/\b404\b|Cannot find latest\.yml|Cannot find channel/i.test(m)) return tr("latest.yml est introuvable à l’adresse configurée.");
  return m.split('\n')[0].slice(0, 300);
}

function notesOf(n: unknown): string | undefined {
  if (!n) return undefined;
  if (typeof n === 'string') return n.replace(/<[^>]+>/g, '').trim().slice(0, 4000);
  if (Array.isArray(n)) return n.map((x) => `${x.version} : ${String(x.note || '').replace(/<[^>]+>/g, '')}`).join('\n').slice(0, 4000);
  return undefined;
}

export async function getUpdateState(): Promise<UpdateState> {
  if (state.status === 'idle' || state.status === 'disabled') await getUpdater();
  return { ...state, feed: currentFeed() || undefined, beta: !!betaFeed() };
}

export async function checkForUpdate(): Promise<UpdateState> {
  const u = await getUpdater();
  if (!u) return state;
  if (state.status === 'downloading' || state.status === 'downloaded') return state;
  betaEmpty = false;
  try {
    await u.checkForUpdates();
  } catch (e) {
    const m = errMsg(e);
    if (betaFeed() && /\b401\b|session_expired/.test(m)) {
      // jeton périmé : un nouveau, puis un seul nouvel essai
      await lithavoToken(true).catch(() => '');
      return retry();
    }
    if (!BETA_BUILD && betaFeed() && /\b404\b|unknown_file|Cannot find latest/i.test(m)) {
      // aucune bêta publiée : la version publique est proposée
      betaEmpty = true;
      return retry();
    }
    set({ status: 'error', error: friendly(e) });
  }
  return state;
}

async function retry(): Promise<UpdateState> {
  const u = await getUpdater();
  if (!u) return state;
  try {
    await u.checkForUpdates();
  } catch (e) {
    set({ status: 'error', error: friendly(e) });
  }
  return state;
}

export async function downloadUpdate(): Promise<UpdateState> {
  const u = await getUpdater();
  if (!u) throw new Error(tr("Aucune source de mises à jour configurée."));
  if (state.status !== 'available' && state.status !== 'error') return state;
  set({ status: 'downloading', progress: 0, error: undefined });
  try {
    await u.downloadUpdate();
  } catch (e) {
    set({ status: 'error', error: friendly(e) });
  }
  return state;
}

export async function installUpdate() {
  const u = await getUpdater();
  if (!u || state.status !== 'downloaded') throw new Error(tr("Aucune mise à jour téléchargée."));
  if (runningIds().length) throw new Error(tr("Fermez le jeu avant d’installer la mise à jour : le launcher va redémarrer."));
  // Installateur NSIS en mode assisté, puis relance de Lithavo.
  setImmediate(() => u.quitAndInstall(false, true));
}

/** Vérifications automatiques : peu après le démarrage, puis toutes les 6 heures. */
export function scheduleUpdateChecks() {
  if (timer) clearInterval(timer);
  const run = () => {
    if (getSettings().autoUpdateCheck) checkForUpdate().catch(() => {});
  };
  setTimeout(run, 15_000);
  timer = setInterval(run, 6 * 3600e3);
}

/** Réglage modifié : nouvelle adresse prise en compte immédiatement. */
export function onUpdateSettingsChanged() {
  betaEmpty = false;
  if (currentFeed() !== configured) {
    state = { status: 'idle', current: app.getVersion() };
    getUpdater().catch(() => {});
  }
}
