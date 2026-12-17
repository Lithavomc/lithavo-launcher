import os from 'node:os';
import { experimentEnabled } from '../shared/experiments';
import { roleOf } from './role-state';
import path from 'node:path';
import type { EmoteSettings, Loader, Settings } from '../shared/types';
import { EMOTE_KEYS, MAX_WHEEL } from '../shared/emotes';
import { itemById } from '../shared/shop';
import { P, bus, readJson, writeJson } from './util';
import { setDefaultConcurrency } from './core/downloader';

/** Révision du format des réglages (reprise des réglages des versions précédentes). */
const SETTINGS_REV = 3;

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  accent: '#2fd9c7',
  reduceMotion: false,
  memoryMax: 0, // 0 = automatique selon la machine et l'instance
  memoryMin: 512,
  jvmProfile: 'balanced',
  jvmArgs: '',
  javaPath: '',
  resolution: { width: 1280, height: 720, fullscreen: false },
  launcherBehavior: 'minimize',
  concurrentDownloads: 16,
  showSnapshots: false,
  msClientId: '',
  curseforgeApiKey: '',
  instanceView: 'grid',
  instanceSort: 'lastPlayed',
  firstRunDone: false,
  seenVersion: 'new',
  menuEnabled: true,
  menuTheme: 'aurora',
  menuButtons: true,
  menuSplashes: true,
  menuLogo: false,
  menuLayout: 'lithavo',
  language: 'auto',
  cosmetics: { cape: null, wings: null, halo: null, hat: null, companion: null, back: null, face: null },
  emotes: { wheel: ['emote:wave'], key: 'B', camera: true },
  overlayEnabled: true,
  overlayHotkey: 'F9',
  modChecks: true,
  fpsOverlay: 'off',
  badge: true,
  shareLook: true,
  showOthers: true,
  friendsFor: [],
  friendsShow: 'server',
  companionVanilla: true,
  partnerServers: true,
  discordRpc: true,
  discordClientId: '',
  discordDetails: true,
  autoBackup: true,
  autoBackupKeep: 5,
  notifications: true,
  breakReminder: 0,
  homePanorama: true,
  updateFeedUrl: '',
  autoUpdateCheck: true,
  betaChannel: false,
  experiments: {},
  settingsRev: SETTINGS_REV,
};

let current: Settings = { ...DEFAULT_SETTINGS };

const file = () => path.join(P.root, 'settings.json');

export async function loadSettings(): Promise<Settings> {
  const saved = await readJson<Partial<Settings>>(file(), {});
  // Avant la révision 2, le statut Discord ne pouvait pas être activé sans identifiant saisi à la main :
  // un « désactivé » enregistré sans identifiant n'était pas un choix, il prend la nouvelle valeur par défaut.
  if ((saved.settingsRev ?? 1) < 2 && !String(saved.discordClientId ?? '').trim()) delete saved.discordRpc;
  // Révision 3 : nouvelle identité graphique. L'accent d'origine (améthyste) n'était pas un choix : il suit la nouvelle teinte.
  if ((saved.settingsRev ?? 1) < 3 && String(saved.accent ?? '').toLowerCase() === '#7c6cff') delete saved.accent;
  current = {
    ...DEFAULT_SETTINGS,
    ...saved,
    resolution: { ...DEFAULT_SETTINGS.resolution, ...(saved.resolution || {}) },
    cosmetics: { ...DEFAULT_SETTINGS.cosmetics, ...(saved.cosmetics || {}) },
    emotes: cleanEmotes(saved.emotes),
    experiments: cleanExperiments(saved.experiments),
    // réglages d'une version qui ne notait pas les nouveautés vues : c'est une mise à jour, pas une première installation
    seenVersion: saved.seenVersion ?? (Object.keys(saved).length ? '' : 'new'),
    settingsRev: SETTINGS_REV,
  };
  setDefaultConcurrency(current.concurrentDownloads);
  return current;
}

export function getSettings(): Settings {
  return current;
}

/** Roue d'émotes valide : identifiants connus, sans doublon, 8 au plus ; touche parmi celles proposées. */
function cleanEmotes(e: Partial<EmoteSettings> | undefined): EmoteSettings {
  const d = DEFAULT_SETTINGS.emotes;
  const wheel = Array.isArray(e?.wheel) ? [...new Set(e!.wheel.filter((id) => typeof id === 'string' && itemById(id)?.slot === 'emote'))].slice(0, MAX_WHEEL) : d.wheel;
  const key = typeof e?.key === 'string' && EMOTE_KEYS.includes(e.key) ? e.key : d.key;
  return { wheel, key, camera: typeof e?.camera === 'boolean' ? e.camera : d.camera };
}

/** Interrupteurs des fonctions expérimentales : seulement des oui/non, sous des noms courts. */
function cleanExperiments(e: unknown): Record<string, boolean> {
  if (!e || typeof e !== 'object') return {};
  return Object.fromEntries(Object.entries(e as Record<string, unknown>).filter((x): x is [string, boolean] => /^[a-z0-9-]{1,40}$/.test(x[0]) && typeof x[1] === 'boolean'));
}

/** Fonction expérimentale allumée pour le compte actif (voir shared/experiments.ts). */
export function experimentOn(id: string): boolean {
  return experimentEnabled(id, roleOf().role, current.experiments);
}

export async function setSettings(patch: Partial<Settings>): Promise<Settings> {
  if (patch.emotes) patch = { ...patch, emotes: cleanEmotes(patch.emotes) };
  if (patch.experiments) patch = { ...patch, experiments: cleanExperiments(patch.experiments) };
  current = { ...current, ...patch };
  if (patch.resolution) current.resolution = { ...current.resolution, ...patch.resolution };
  setDefaultConcurrency(current.concurrentDownloads);
  await writeJson(file(), current);
  bus.emit('settings', current);
  return current;
}

/** Recommandations de mémoire (Mo) : on laisse toujours de la marge au système et au GPU. */
export function recommendMemory(totalMB = Math.round(os.totalmem() / 1048576)) {
  const round = (n: number) => Math.max(1024, Math.floor(n / 512) * 512);
  let vanilla: number, modded: number, heavy: number, max: number;
  if (totalMB <= 4300) {
    vanilla = 1536;
    modded = 2048;
    heavy = 2560;
    max = totalMB - 1536;
  } else if (totalMB <= 8600) {
    vanilla = 2560;
    modded = 4096;
    heavy = 5120;
    max = totalMB - 2048;
  } else if (totalMB <= 16800) {
    vanilla = 3072;
    modded = 6144;
    heavy = 8192;
    max = totalMB - 3072;
  } else {
    vanilla = 4096;
    modded = 8192;
    heavy = 12288;
    max = Math.min(totalMB - 4096, 32768);
  }
  max = round(max);
  return { vanilla: Math.min(vanilla, max), modded: Math.min(modded, max), heavy: Math.min(heavy, max), max };
}

export function autoMemory(loader: Loader, modCount: number): number {
  const r = recommendMemory();
  if (loader === 'vanilla') return r.vanilla;
  if (modCount > 120) return r.heavy;
  return r.modded;
}
