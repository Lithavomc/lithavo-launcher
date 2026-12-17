import fsp from 'node:fs/promises';
import { assertBetaOpen } from './beta';
import { syncPartnerServers } from './content/servers';
import { partners } from './roles';
import path from 'node:path';
import type { InstanceConfig, InstanceView, Loader, LaunchResult, ModCheckReport } from '../shared/types';
import { P, bus, copyDir, ensureDir, errMsg, exists, readJson, slugify, statSafe, writeJson, formatBytes, sleep } from './util';
import { runTask, type Task } from './tasks';
import { getSettings, autoMemory } from './settings';
import { installLoader, profileReady, resolveDefaultLoaderVersion } from './loaders';
import { recordSession } from './playstats';
import { announceEarnings, shopSnapshot } from './shop';
import { installVersion, type InstalledVersion } from './core/install';
import { buildLaunchCommand, splitArgs } from './core/launch';
import { detectJava, javaExe, probeJavaPath } from './core/java';
import { isRunning, startGame } from './core/game';
import { getLaunchAuth } from './auth/accounts';
import type { DlProgress } from './core/downloader';
import { APP_VERSION } from './net';
import { applyMenuPack } from './menu/pack';
import { endSession, prepareAgent } from './menu/agent';
import { badgeApi, badgeStart, badgeStop } from './badge';
import { friendsGameStart, friendsGameStop } from './friends';
import { visitedServer } from './presence';
import { prepareCompanion, type CompanionLaunch } from './cosmetics';
import { autoBackupEnabled, autoBackupWorlds, pendingAutoBackup } from './content/autobackup';
import { blocking as blockingIssues, checkInstanceMods } from './content/modcheck';

import { tr } from './i18n';
const cache = new Map<string, InstanceConfig>();

export const hooks = {
  trash: async (p: string) => {
    await fsp.rm(p, { recursive: true, force: true });
  },
  onGameStart: (_id: string, _info: { server?: string }) => {},
  onGameStop: (_id: string, _info: { crashed: boolean; diagnosis: string[]; crashReport?: string }) => {},
};

export const instanceDir = (id: string) => path.join(P.instances, id);
export const gameDirOf = (id: string) => path.join(P.instances, id, '.minecraft');

export function fileUrl(abs: string, bust?: number) {
  const rel = path.relative(P.root, abs).split(path.sep).map(encodeURIComponent).join('/');
  return `lithavo://file/${rel}${bust ? `?v=${Math.round(bust)}` : ''}`;
}

async function toView(cfg: InstanceConfig): Promise<InstanceView> {
  const dir = instanceDir(cfg.id);
  let iconUrl: string | undefined;
  if (cfg.icon === 'file') {
    const st = await statSafe(path.join(dir, 'icon.png'));
    if (st) iconUrl = fileUrl(path.join(dir, 'icon.png'), st.mtimeMs);
  } else if (cfg.icon?.startsWith('https://')) iconUrl = cfg.icon;
  return { ...cfg, path: dir, gameDir: gameDirOf(cfg.id), iconUrl, running: isRunning(cfg.id) };
}

export async function loadInstances() {
  cache.clear();
  await ensureDir(P.instances);
  for (const e of await fsp.readdir(P.instances, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const cfg = await readJson<InstanceConfig>(path.join(P.instances, e.name, 'instance.json'), null as any);
    if (cfg && cfg.gameVersion) {
      cfg.id = e.name;
      cfg.playTime ||= 0;
      cfg.launchCount ||= 0;
      cache.set(e.name, cfg);
    }
  }
}

export async function listInstances(): Promise<InstanceView[]> {
  return Promise.all([...cache.values()].map(toView));
}

export function allConfigs(): InstanceConfig[] {
  return [...cache.values()];
}

export function getConfig(id: string): InstanceConfig {
  const c = cache.get(id);
  if (!c) throw new Error(tr("Instance introuvable"));
  return c;
}

export async function getInstance(id: string) {
  return toView(getConfig(id));
}

async function save(cfg: InstanceConfig) {
  cache.set(cfg.id, cfg);
  await writeJson(path.join(instanceDir(cfg.id), 'instance.json'), cfg);
  bus.emit('instance', await toView(cfg));
}

/**
 * Enregistre quelques champs dans la configuration la plus récente de l'instance. Une installation ou
 * un lancement travaille sur la copie lue au départ : la réenregistrer entière effacerait ce que
 * l'utilisateur a modifié entre-temps (arguments, nom, version…). Avec sameVersion, rien n'est
 * enregistré si la version ou le loader ont changé depuis (le résultat ne correspond plus).
 */
async function commit(cfg: InstanceConfig, fields: Partial<InstanceConfig>, sameVersion = false) {
  Object.assign(cfg, fields);
  const cur = cache.get(cfg.id);
  if (!cur) return; // instance supprimée entre-temps
  if (sameVersion && (cur.gameVersion !== cfg.gameVersion || cur.loader !== cfg.loader || cur.loaderVersion !== cfg.loaderVersion)) return;
  if (cur !== cfg) Object.assign(cur, fields);
  await save(cur);
}

async function uniqueId(name: string) {
  const base = slugify(name);
  let id = base;
  let n = 2;
  while (cache.has(id) || (await exists(instanceDir(id)))) id = `${base}-${n++}`;
  return id;
}

export interface CreateParams {
  name: string;
  gameVersion: string;
  loader: Loader;
  loaderVersion?: string;
  icon?: string;
  modpack?: InstanceConfig['modpack'];
  install?: boolean;
}

/** Nom d'affichage unique : « Nom », « Nom (2) », « Nom (3) »… */
function uniqueName(base: string) {
  const taken = new Set([...cache.values()].map((i) => i.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} (${n})`.toLowerCase())) return `${base} (${n})`;
}

export async function createInstance(p: CreateParams): Promise<InstanceView> {
  const name = uniqueName(p.name.trim() || tr("Minecraft {0}", p.gameVersion));
  const id = await uniqueId(name);
  let loaderVersion = p.loaderVersion;
  if (p.loader !== 'vanilla' && !loaderVersion) loaderVersion = await resolveDefaultLoaderVersion(p.loader, p.gameVersion);
  const cfg: InstanceConfig = {
    id,
    name,
    icon: p.icon,
    gameVersion: p.gameVersion,
    loader: p.loader,
    loaderVersion,
    created: Date.now(),
    playTime: 0,
    launchCount: 0,
    modpack: p.modpack,
  };
  const gd = gameDirOf(id);
  await ensureDir(gd);
  for (const sub of ['mods', 'resourcepacks', 'shaderpacks', 'saves', 'screenshots']) {
    if (sub === 'mods' && p.loader === 'vanilla') continue;
    await ensureDir(path.join(gd, sub));
  }
  // Interface du jeu en français par défaut pour une nouvelle instance
  if (!p.modpack && !(await exists(path.join(gd, 'options.txt')))) await fsp.writeFile(path.join(gd, 'options.txt'), 'lang:fr_fr\n');
  await save(cfg);
  if (p.install !== false) installInstance(id).catch(() => {});
  return toView(cfg);
}

/** Passe le loader de l'instance à sa dernière version stable (installée au prochain lancement). */
export async function updateLoaderToLatest(id: string) {
  const cfg = getConfig(id);
  if (cfg.loader === 'vanilla') throw new Error(tr("Cette instance n’a pas de loader."));
  const latest = await resolveDefaultLoaderVersion(cfg.loader, cfg.gameVersion);
  if (!latest) throw new Error(tr("Aucune version du loader trouvée pour cette version de Minecraft."));
  if (latest === cfg.loaderVersion) return { version: latest, changed: false };
  await updateInstance(id, { loaderVersion: latest });
  return { version: latest, changed: true };
}

export async function updateInstance(id: string, patch: Partial<InstanceConfig>): Promise<InstanceView> {
  const cfg = getConfig(id);
  const versionChanged =
    (patch.gameVersion && patch.gameVersion !== cfg.gameVersion) ||
    (patch.loader && patch.loader !== cfg.loader) ||
    ('loaderVersion' in patch && patch.loaderVersion !== cfg.loaderVersion);
  const next: InstanceConfig = { ...cfg, ...patch, id: cfg.id };
  if (versionChanged) {
    if (isRunning(id)) throw new Error(tr("Fermez le jeu avant de changer de version."));
    next.installed = false;
    next.versionId = undefined;
    if (next.loader !== 'vanilla' && !next.loaderVersion) next.loaderVersion = await resolveDefaultLoaderVersion(next.loader, next.gameVersion);
    if (next.loader === 'vanilla') next.loaderVersion = undefined;
  }
  await save(next);
  return toView(next);
}

export async function deleteInstance(id: string) {
  if (isRunning(id)) throw new Error(tr("Fermez le jeu avant de supprimer l'instance."));
  await hooks.trash(instanceDir(id));
  cache.delete(id);
  bus.emit('instance-removed', id);
}

export async function duplicateInstance(id: string): Promise<InstanceView> {
  const cfg = getConfig(id);
  const copyName = uniqueName(tr("{0} (copie)", cfg.name));
  const nid = await uniqueId(copyName);
  await runTask(tr("Duplication de {0}", cfg.name), { instanceId: id }, async () => {
    await copyDir(instanceDir(id), instanceDir(nid), (rel) => !rel.startsWith('.minecraft/logs') && !rel.startsWith('.minecraft/crash-reports'));
  });
  const copy: InstanceConfig = { ...cfg, id: nid, name: copyName, created: Date.now(), playTime: 0, launchCount: 0, lastPlayed: undefined, favorite: false };
  await save(copy);
  return toView(copy);
}

export async function setInstanceIcon(id: string, source: string | null) {
  const cfg = getConfig(id);
  const target = path.join(instanceDir(id), 'icon.png');
  if (!source) {
    await fsp.rm(target, { force: true });
    cfg.icon = undefined;
  } else if (source.startsWith('preset:') || source.startsWith('https://')) {
    cfg.icon = source;
  } else {
    await fsp.copyFile(source, target);
    cfg.icon = 'file';
  }
  await save(cfg);
  return toView(cfg);
}

/** Écrit une icône (octets) pour une instance (utilisé par l'import de modpacks). */
export async function writeInstanceIcon(id: string, data: Buffer) {
  await fsp.writeFile(path.join(instanceDir(id), 'icon.png'), data);
  const cfg = getConfig(id);
  cfg.icon = 'file';
  await save(cfg);
}

export async function countMods(id: string) {
  try {
    return (await fsp.readdir(path.join(gameDirOf(id), 'mods'))).filter((f) => f.endsWith('.jar')).length;
  } catch {
    return 0;
  }
}

function progressReporter(task: Task) {
  let stage = '';
  return {
    onStage: (s: string) => {
      stage = s;
      task.update({ detail: s, progress: -1 });
    },
    onProgress: (p: DlProgress) => {
      if (!p.total) return;
      const frac = p.totalBytes > 0 ? p.bytes / p.totalBytes : p.done / p.total;
      task.update({
        progress: Math.min(1, frac),
        speed: p.speed,
        detail: tr("{0} — {1}/{2} fichiers{3}", stage, p.done, p.total, p.totalBytes ? ` · ${formatBytes(p.bytes)} / ${formatBytes(p.totalBytes)}` : ''),
      });
    },
  };
}

async function prepare(cfg: InstanceConfig, task: Task, verify: 'size' | 'hash'): Promise<{ versionId: string; installed: InstalledVersion }> {
  const rep = progressReporter(task);
  const opts = { signal: task.signal, verify, ...rep };
  let versionId = cfg.versionId;
  // Profil du loader absent (nettoyage, suppression manuelle) ou incomplet : on le réinstalle au lieu d'échouer.
  const profileMissing = !!versionId && cfg.loader !== 'vanilla' && !(await profileReady(versionId));
  if (!versionId || !cfg.installed || verify === 'hash' || profileMissing) {
    versionId = await installLoader(cfg.loader, cfg.gameVersion, cfg.loaderVersion, opts);
  }
  const installed = await installVersion(versionId, opts);
  if (cfg.versionId !== versionId || !cfg.installed) {
    await commit(cfg, { versionId, installed: true }, true);
  }
  return { versionId, installed };
}

const installing = new Map<string, Promise<void>>();

export function installInstance(id: string, verify: 'size' | 'hash' = 'size'): Promise<void> {
  const cur = installing.get(id);
  if (cur) return cur;
  const cfg = getConfig(id);
  const p = runTask(verify === 'hash' ? tr("Réparation de {0}", cfg.name) : tr("Installation de {0}", cfg.name), { instanceId: id }, async (task) => {
    await prepare(cfg, task, verify);
  }).finally(() => installing.delete(id));
  installing.set(id, p);
  return p;
}

async function resolveJava(cfg: InstanceConfig, installed: InstalledVersion): Promise<{ path: string; major: number }> {
  const custom = cfg.javaPath || getSettings().javaPath;
  if (custom) {
    const j = await probeJavaPath(custom);
    if (!j) throw new Error(tr("Java introuvable : {0}", custom));
    return { path: custom, major: j.major };
  }
  if (installed.javaHome) return { path: javaExe(installed.javaHome), major: installed.javaMajor };
  const need = installed.javaMajor;
  const list = await detectJava();
  const pick = list.find((j) => j.major === need) || (need >= 16 ? list.find((j) => j.major > need) : undefined);
  if (!pick) throw new Error(tr("Java {0} est requis et n'a pas pu être téléchargé. Vérifiez votre connexion ou choisissez un Java dans les paramètres.", need));
  return { path: pick.path, major: pick.major };
}

export async function launchInstance(id: string, opts: { server?: string; accountId?: string; force?: boolean } = {}): Promise<LaunchResult> {
  assertBetaOpen();
  if (isRunning(id)) throw new Error(tr("Cette instance est déjà en cours d'exécution."));
  const cfg = getConfig(id);
  const pendingInstall = installing.get(id);
  return runTask(tr("Lancement de {0}", cfg.name), { instanceId: id }, async (task): Promise<LaunchResult> => {
    if (pendingInstall) {
      task.update({ detail: tr("Attente de la fin de l'installation…") });
      await pendingInstall.catch(() => {});
    }
    // Le jeu ne doit pas écrire dans un monde en cours d'archivage
    const pendingBackup = pendingAutoBackup(id);
    if (pendingBackup) {
      task.update({ detail: tr("Attente de la fin de la sauvegarde automatique…") });
      await pendingBackup.catch(() => {});
    }
    task.update({ detail: tr("Vérification du compte") });
    const { auth, account } = await getLaunchAuth(opts.accountId);
    // avant le démarrage : en jeu, la connexion à un serveur utilise le même mécanisme chez Mojang
    const badge = badgeStart(id, auth);
    task.update({ detail: tr("Vérification des fichiers") });
    let { versionId, installed } = await prepare(cfg, task, 'size');
    task.check();
    const java = await resolveJava(cfg, installed);
    const s = getSettings();
    const memMax = cfg.memoryMax || s.memoryMax || autoMemory(cfg.loader, await countMods(id));
    const memMin = Math.min(cfg.memoryMin || s.memoryMin || 512, memMax);
    const gameDir = gameDirOf(id);

    // Vérification des mods : doublons, dépendances, versions, loader, analyse de sécurité
    let modReport: ModCheckReport | null = null;
    if (s.modChecks && cfg.loader !== 'vanilla') {
      task.update({ detail: tr("Vérification des mods") });
      modReport = await checkInstanceMods(id, { onProgress: (detail) => task.update({ detail }), signal: task.signal }).catch((e) => {
        console.error('[mods]', e);
        return null;
      });
      task.check();
      if (modReport && blockingIssues(modReport) && !opts.force) {
        task.update({ detail: tr("Lancement interrompu : problèmes détectés dans les mods"), progress: 1 });
        return { blocked: modReport };
      }
    }

    // Mondes jamais sauvegardés (instance importée, première utilisation) : une copie avant de jouer
    task.update({ detail: tr("Sauvegarde automatique des mondes") });
    const firstBackup = await autoBackupWorlds(id, 'first-launch').catch(() => null);
    task.check();

    // Serveurs des partenaires Lithavo en tête de la liste Multijoueur (ajoutés une fois ; supprimés, ils ne reviennent pas)
    if (badgeApi()) {
      const list = (await partners().catch(() => ({ partners: [] }))).partners;
      await syncPartnerServers(id, list, s.partnerServers).catch((e) => console.warn('[partenaires]', errMsg(e)));
    }

    // Écran titre Lithavo (pack de ressources généré) et Menu Lithavo (agent Java)
    task.update({ detail: tr("Préparation de l'écran titre") });
    const menu = await applyMenuPack({
      gameDir,
      vanillaId: installed.vanillaId,
      enabled: cfg.menuPack ?? s.menuEnabled,
      theme: s.menuTheme,
      accent: s.accent,
      buttons: s.menuButtons,
      splashes: s.menuSplashes,
      logo: s.menuLogo,
    }).catch((e) => ({ status: 'skipped' as const, detail: tr("Écran titre non personnalisé : {0}", errMsg(e)) }));
    task.check();
    // Mod Lithavo Companion : cosmétiques, émotes, badge et disposition de l'écran titre, chargé sans toucher au
    // dossier mods de l'instance
    const off = (e: unknown): CompanionLaunch => ({ args: [], gameArgs: [], info: tr("indisponible ({0})", errMsg(e)) });
    let companion = await prepareCompanion(s, cfg, gameDir, installed.libs).catch(off);
    if (companion.versionId) {
      // instance sans loader : le jeu est lancé avec Fabric Loader (ou Forge) ; au moindre problème, il démarre sans cosmétiques
      const extra = companion.versionId;
      await installVersion(extra, { signal: task.signal, verify: 'size', ...progressReporter(task) })
        .then((v) => ((versionId = extra), (installed = v)))
        .catch((e) => {
          task.check();
          companion = off(e);
        });
    }
    const agentArgs: string[] = [...companion.args];
    let overlayInfo = tr("désactivé");
    if (cfg.lithavoOverlay ?? s.overlayEnabled) {
      const a = await prepareAgent(id, s.overlayHotkey).catch(() => null);
      if (a) {
        agentArgs.push(...a);
        overlayInfo = tr("activé (bouton sur l'écran titre et le menu pause, touche {0})", s.overlayHotkey);
      } else overlayInfo = tr("indisponible (agent introuvable)");
    }

    const cmd = await buildLaunchCommand({
      installed,
      versionId,
      gameDir,
      javaPath: java.path,
      javaMajor: java.major,
      auth,
      memoryMin: memMin,
      memoryMax: memMax,
      jvmProfile: cfg.jvmProfile || s.jvmProfile,
      extraJvmArgs: [...agentArgs, ...splitArgs(cfg.jvmArgs ?? s.jvmArgs)],
      extraClasspath: companion.classpath,
      extraGameArgs: [...companion.gameArgs, ...splitArgs(cfg.gameArgs)],
      resolution: cfg.resolution || s.resolution,
      server: opts.server,
    });
    task.update({ detail: tr("Démarrage de Minecraft…"), progress: 1 });
    await commit(cfg, { lastPlayed: Date.now(), launchCount: (cache.get(id)?.launchCount || cfg.launchCount || 0) + 1 });
    const header = [
      tr("Lithavo Launcher {0} — {1}", APP_VERSION, cfg.name),
      tr("Minecraft {0}{1} ({2})", cfg.gameVersion, cfg.loader !== 'vanilla' ? ` · ${cfg.loader} ${cfg.loaderVersion}` : '', versionId),
      tr("Java {0} : {1}", java.major, java.path),
      tr("Mémoire : {0} – {1} Mo · profil JVM « {2} »", memMin, memMax, cfg.jvmProfile || s.jvmProfile),
      tr("Compte : {0} ({1})", account.username, account.type === 'msa' ? 'Microsoft' : tr("hors-ligne")),
      tr("Écran titre : {0}", menu.detail),
      tr("Menu Lithavo : {0}", overlayInfo),
      tr("Lithavo Companion : {0}", companion.info),
      tr("Vérification des mods : {0}", !modReport ? (s.modChecks ? tr("non effectuée") : tr("désactivée")) : !modReport.issues.length ? tr("{0} mod(s), aucun problème", modReport.mods) : tr("{0} point(s) à vérifier{1} : {2}", modReport.issues.length, opts.force ? tr(" (lancement forcé)") : '', modReport.issues.slice(0, 5).map((i) => i.title).join(' ; '))),
      tr("Sauvegarde automatique : {0}", !autoBackupEnabled(id) ? tr("désactivée") : firstBackup?.saved.length ? tr("{0} monde(s) sauvegardé(s) avant ce premier lancement", firstBackup.saved.length) : tr("active (mondes modifiés copiés après la partie)")),
      tr("Commande : {0}", cmd.displayArgs.join(' ')),
    ];
    await Promise.race([badge, sleep(4000)]);
    startGame({
      instanceId: id,
      java: cmd.java,
      args: cmd.args,
      cwd: cmd.cwd,
      javaMajor: java.major,
      header,
      onExit: async (info) => {
        endSession(id);
        void badgeStop(id);
        friendsGameStop(id);
        const c = cache.get(id);
        if (c) {
          c.playTime = (c.playTime || 0) + info.playTime;
          await save(c);
          // la partie rapporte des éclats (boutique des cosmétiques) : annoncés une fois enregistrée
          const before = await shopSnapshot();
          recordSession({ instanceId: id, name: c.name, start: Date.now() - info.playTime * 1000, duration: info.playTime, crashed: info.crashed, server: opts.server || visitedServer(id) })
            .then(() => announceEarnings(before))
            .catch((e) => console.error('[stats]', e));
        }
        hooks.onGameStop(id, info);
        // Copie des mondes modifiés pendant la partie (le jeu est fermé : fichiers cohérents)
        autoBackupWorlds(id, 'after-session').catch((e) => console.error('[sauvegarde auto]', e));
      },
    });
    friendsGameStart(id, auth.uuid, cfg.gameVersion);
    hooks.onGameStart(id, { server: opts.server });
    return {};
  });
}
