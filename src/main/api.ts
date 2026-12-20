// Surface d'API exposée à l'interface (un seul canal IPC « api », méthodes nommées).
import { betaAccess } from './beta';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { badgeStatus } from './badge';
import * as friends from './friends';
import * as sharecode from './content/sharecode';
import * as roles from './roles';
import { BrowserWindow, dialog, shell } from 'electron';
import type { CleanupCategoryId, ContentKind, Loader, SearchParams, SelectionId, Settings } from '../shared/types';
import { P, safeJoin, dirSize, exists } from './util';
import { getSettings, setSettings, recommendMemory, autoMemory } from './settings';
import { getManifest } from './core/versions';
import { listLoaderVersions, loaderGameVersions } from './loaders';
import * as inst from './instances';
import { getLogs, clearLogs, killGame, runningIds } from './core/game';
import * as local from './content/local';
import { installContent, updateContent, type InstallRequest } from './content/install';
import * as modrinth from './content/modrinth';
import * as curseforge from './content/curseforge';
import * as modpack from './content/modpack';
import { joinState, prepareJoin, takePendingJoin } from './partner-join';
import { installSelection, suggestOptimizations, suggestSelection, type SelectionInstallItem } from './content/optimize';
import * as profiles from './content/profiles';
import * as importers from './content/importers';
import { getPlayStats } from './playstats';
import { planCleanup, runCleanup } from './cleanup';
import { checkForUpdate, downloadUpdate, getUpdateState, installUpdate, onUpdateSettingsChanged, validateFeed } from './updater';
import * as worlds from './content/worlds';
import * as accounts from './auth/accounts';
import { msAppStatus } from './auth/msapp';
import * as skins from './auth/skins';
import { detectJava, probeJavaPath, runtimeVersion, COMPONENT_MAJOR } from './core/java';
import { cancelTask, clearFinishedTasks, listTasks, runTask } from './tasks';
import { checkInstanceMods } from './content/modcheck';
import { scanJars, scanSystem } from './content/security';
import { clearCache, getNews, getPatchNote, getStats, getSystemInfo, runDiagnostics } from './system';
import * as overlay from './overlay';
import { notify } from './notify';
import * as servers from './content/servers';
import { discordStatus, testDiscord } from './discord';
import { hideHuds } from './hud';
import { createDesktopShortcut, jumpListStatus, updateJumpList } from './shortcuts';
import { ensurePreview } from './menu/pack';
import { previewTextures } from './cosmetics';
import { addPartnerBonus, buyItem, shopState } from './shop';
import { renderLogo } from './menu/logo';
import type { CosmeticsConfig, MenuTheme, SkinVariant } from '../shared/types';

import { tr } from './i18n';
type Handler = (...args: any[]) => any;

export function buildApi(getWin: () => BrowserWindow | null): Record<string, Handler> {
  const win = () => getWin() ?? undefined;
  return {
    // ---------------------------------------------------------------- application
    'app.info': () => getSystemInfo(),
    'app.openPath': async (p: string) => {
      const target = path.resolve(p);
      await fsp.mkdir(target, { recursive: true }).catch(() => {});
      return shell.openPath(target);
    },
    'app.showItem': (p: string) => shell.showItemInFolder(path.resolve(p)),
    'app.openExternal': (url: string) => {
      if (!/^https?:\/\//i.test(url)) throw new Error(tr("Lien refusé"));
      return shell.openExternal(url);
    },
    'app.pickFiles': async (opts: { title?: string; filters?: Electron.FileFilter[]; multi?: boolean }) => {
      const r = await dialog.showOpenDialog(win()!, {
        title: opts.title,
        filters: opts.filters,
        properties: opts.multi ? ['openFile', 'multiSelections'] : ['openFile'],
      });
      return r.canceled ? [] : r.filePaths;
    },
    'app.pickFolder': async (opts: { title?: string; defaultPath?: string }) => {
      const r = await dialog.showOpenDialog(win()!, { title: opts.title, defaultPath: opts.defaultPath, properties: ['openDirectory'] });
      return r.canceled ? null : r.filePaths[0];
    },
    'app.saveFile': async (opts: { title?: string; defaultPath?: string; filters?: Electron.FileFilter[] }) => {
      const r = await dialog.showSaveDialog(win()!, { title: opts.title, defaultPath: opts.defaultPath, filters: opts.filters });
      return r.canceled ? null : r.filePath;
    },
    'app.diagnostics': () => runDiagnostics(),
    'app.stats': (withStorage?: boolean) => getStats(!!withStorage),
    'stats.play': () => getPlayStats(),
    'update.state': () => getUpdateState(),
    'update.check': () => checkForUpdate(),
    'update.download': () => downloadUpdate(),
    'update.install': () => installUpdate(),
    'update.setBeta': async (on: boolean) => {
      await setSettings({ betaChannel: !!on });
      onUpdateSettingsChanged();
      return getUpdateState();
    },
    'update.setFeed': async (url: string) => {
      const u = String(url || '').trim();
      const err = validateFeed(u);
      if (err) throw new Error(err);
      await setSettings({ updateFeedUrl: u });
      onUpdateSettingsChanged();
      return getUpdateState();
    },
    'cleanup.plan': () => planCleanup(),
    'cleanup.run': (ids: CleanupCategoryId[]) => runCleanup(ids),
    'app.clearCache': () => clearCache(),
    'app.news': () => getNews(),
    'app.patchNote': (url: string) => getPatchNote(url),
    'app.paths': () => ({ root: P.root, instances: P.instances, backups: P.backups, logs: P.logs }),

    // ---------------------------------------------------------------- paramètres
    'settings.get': () => getSettings(),
    'settings.set': (patch: Partial<Settings>) => setSettings(patch),
    'settings.memory': () => recommendMemory(),

    // ---------------------------------------------------------------- écran titre et Menu Lithavo
    'menu.logoPreview': () => `data:image/png;base64,${renderLogo(getSettings().accent, 'modern').logo.toString('base64')}`,
    'cosmetics.preview': (c: CosmeticsConfig) => previewTextures(c),
    'shop.state': () => shopState(),
    'shop.buy': (id: string) => buyItem(String(id)),
    'menu.preview': async (theme: MenuTheme) => {
      if (theme === 'vanilla') return null;
      return inst.fileUrl(await ensurePreview(theme, getSettings().accent));
    },
    /** Bandeau à 360° de l'accueil : même thème que l'écran titre du jeu (Aurore si le panorama d'origine est gardé). */
    'menu.homeBackground': async () => {
      const s = getSettings();
      if (!s.homePanorama) return null;
      return inst.fileUrl(await ensurePreview(s.menuTheme === 'vanilla' ? 'aurora' : s.menuTheme, s.accent, 320));
    },
    'app.testNotification': () => notify(tr("Notifications Lithavo"), tr("Les notifications fonctionnent : vous serez prévenu à la fin des installations longues et en cas de plantage."), { force: true }),
    'overlay.open': (id: string) => {
      hideHuds();
      return overlay.openOverlay(id);
    },
    'instances.desktopShortcut': (id: string) => createDesktopShortcut(id),
    'app.jumpList': async (refresh?: boolean) => (refresh ? updateJumpList() : jumpListStatus()),
    'servers.list': (id: string) => servers.listServers(id),
    'servers.ping': (addresses: string[]) => servers.pingMany(Array.isArray(addresses) ? addresses.map(String) : []),
    'servers.add': (id: string, s: { name: string; ip: string }) => servers.addServer(id, s),
    'servers.edit': (id: string, index: number, s: { name: string; ip: string }) => servers.editServer(id, index, s),
    'servers.remove': (id: string, index: number) => servers.removeServer(id, index),
    'servers.move': (id: string, from: number, to: number) => servers.moveServer(id, from, to),
    'discord.test': (clientId?: string) => testDiscord(String(clientId || '')),
    'discord.status': () => discordStatus(),
    'badge.status': () => badgeStatus(),
    // ---------------------------------------------------------------- amis et codes d'instance
    'friends.state': () => friends.friendsState(),
    'friends.refresh': () => friends.refreshFriends().then(() => friends.friendsState()),
    'friends.enable': (show: 'server' | 'playing' | 'none') => friends.enableFriends(show === 'none' || show === 'playing' ? show : 'server'),
    'friends.disable': () => friends.disableFriends(),
    'friends.add': (name: string) => friends.addFriend(String(name)),
    'friends.answer': (uuid: string, yes: boolean) => friends.answerFriend(String(uuid), !!yes),
    'friends.remove': (uuid: string) => friends.removeFriend(String(uuid)),
    'friends.skin': (uuid: string) => friends.playerSkin(String(uuid)),
    // ---------------------------------------------------------------- rôles et partenaires
    'roles.me': (fresh?: boolean) => roles.myRole(!!fresh),
    'beta.access': (fresh?: boolean) => betaAccess(!!fresh),
    'partners.list': (fresh?: boolean) => roles.partnersView(!!fresh),
    'partners.redeem': async (code: string) => {
      const r = await roles.redeemCode(String(code));
      return { ...r, shop: await addPartnerBonus(r.bonus, r.partner) };
    },
    'partners.visit': (slug: string) => roles.countVisit(String(slug), 'lithavo'),
    'partners.sheet': (action?: '' | 'save' | 'cancel', sheet?: unknown, logoPath?: string, bannerPath?: string) =>
      roles.mySheet(action === 'save' || action === 'cancel' ? action : '', sheet, typeof logoPath === 'string' ? logoPath : undefined, typeof bannerPath === 'string' ? bannerPath : undefined),
    'partners.joinState': (slug: string) => joinState(String(slug)),
    'partners.prepare': (slug: string) => prepareJoin(String(slug)),
    'partners.takeJoin': () => takePendingJoin(),
    'reports.mine': () => roles.myReports(),
    'report.draft': (instanceId?: string) => roles.reportDraft(instanceId ? String(instanceId) : undefined),
    'report.send': (r: { text: string; log: string; version: string }) => roles.sendReport({ text: String(r?.text ?? ''), log: String(r?.log ?? ''), version: String(r?.version ?? '') }),
    'share.preview': (id: string) => sharecode.sharePreview(id),
    'share.create': (id: string) => sharecode.shareCreate(id),
    'share.list': (remove?: string) => sharecode.shareList(remove),
    'share.read': (code: string) => sharecode.shareRead(String(code)),
    'share.install': (code: string, name?: string) => sharecode.shareInstall(String(code), name),
    'overlay.close': (id?: string) => overlay.closeOverlay(id),
    'overlay.context': (id: string) => overlay.overlayContext(id),
    'overlay.screenshots': (id: string) => overlay.listScreenshots(id),
    'overlay.copyScreenshot': (id: string, name: string) => overlay.copyScreenshot(id, name),
    'overlay.trashScreenshot': (id: string, name: string) => overlay.trashScreenshot(id, name),
    'overlay.showScreenshot': (id: string, name: string) => overlay.showScreenshot(id, name),
    'overlay.chat': (id: string) => overlay.chatLines(id),
    'overlay.notes': (id: string) => overlay.readNotes(id),
    'overlay.saveNotes': (id: string, text: string) => overlay.writeNotes(id, text),

    // ---------------------------------------------------------------- versions
    'versions.minecraft': async (force?: boolean) => (await getManifest(!!force)),
    'versions.loaders': (loader: Loader, mc: string) => listLoaderVersions(loader, mc),
    'versions.loaderGames': (loader: Loader) => loaderGameVersions(loader),

    // ---------------------------------------------------------------- instances
    'instances.list': () => inst.listInstances(),
    'instances.get': (id: string) => inst.getInstance(id),
    'instances.create': (p: inst.CreateParams) => inst.createInstance(p),
    'instances.update': (id: string, patch: any) => inst.updateInstance(id, patch),
    'instances.latestLoader': (id: string) => inst.updateLoaderToLatest(id),
    'instances.delete': (id: string) => inst.deleteInstance(id),
    'instances.duplicate': (id: string) => inst.duplicateInstance(id),
    'instances.setIcon': (id: string, src: string | null) => inst.setInstanceIcon(id, src),
    'instances.install': (id: string, verify?: 'size' | 'hash') => inst.installInstance(id, verify || 'size'),
    'instances.launch': (id: string, opts?: { server?: string; force?: boolean }) => inst.launchInstance(id, { server: opts?.server, force: !!opts?.force }),
    'mods.check': (id: string) =>
      runTask(tr("Vérification des mods ({0})", inst.getConfig(id).name), { instanceId: id, cancellable: true }, (task) =>
        checkInstanceMods(id, { onProgress: (detail, progress) => task.update({ detail, progress }), signal: task.signal }),
      ),
    'security.scanAll': () =>
      runTask(tr("Analyse de sécurité (PC et mods)"), { cancellable: true }, async (task) => {
        const t0 = Date.now();
        task.update({ detail: tr("Recherche de traces d’infection sur le PC") });
        const system = await scanSystem();
        const files: string[] = [];
        const owner = new Map<string, string>();
        for (const i of await inst.listInstances()) {
          const dir = path.join(inst.gameDirOf(i.id), 'mods');
          for (const n of await fsp.readdir(dir).catch(() => [] as string[])) {
            if (!/\.jar(\.disabled)?$/i.test(n)) continue;
            files.push(path.join(dir, n));
            owner.set(path.join(dir, n), i.name);
          }
        }
        const mods = await scanJars(files, (done, total) => task.update({ detail: tr("Analyse des mods ({0}/{1})", done, total), progress: done / Math.max(1, total) }), task.signal);
        task.check();
        const named = mods.findings.map((f) => ({ ...f, target: owner.has(f.target) ? `${owner.get(f.target)} › ${path.basename(f.target)}` : f.target }));
        return { system, mods: named, files: files.length, classes: mods.classes, durationMs: Date.now() - t0 };
      }),
    'instances.kill': (id: string) => killGame(id),
    'instances.running': () => runningIds(),
    'instances.openFolder': async (id: string, sub?: string) => {
      const base = sub === 'root' ? inst.instanceDir(id) : inst.gameDirOf(id);
      const target = sub && sub !== 'root' ? safeJoin(base, sub) : base;
      await fsp.mkdir(target, { recursive: true });
      return shell.openPath(target);
    },
    'instances.logs': (id: string) => getLogs(id),
    'instances.clearLogs': (id: string) => clearLogs(id),
    'instances.logFiles': async (id: string) => {
      const gd = inst.gameDirOf(id);
      const out: { rel: string; size: number; modified: number; type: 'log' | 'crash' }[] = [];
      for (const [sub, type] of [
        ['logs', 'log'],
        ['crash-reports', 'crash'],
      ] as const) {
        const dir = path.join(gd, sub);
        for (const f of await fsp.readdir(dir).catch(() => [] as string[])) {
          if (!/\.(log|txt|gz)$/.test(f)) continue;
          const st = await fsp.stat(path.join(dir, f));
          out.push({ rel: `${sub}/${f}`, size: st.size, modified: st.mtimeMs, type });
        }
      }
      return out.sort((a, b) => b.modified - a.modified);
    },
    'instances.readLogFile': async (id: string, rel: string) => {
      const file = safeJoin(inst.gameDirOf(id), rel);
      let buf = await fsp.readFile(file);
      if (file.endsWith('.gz')) buf = zlib.gunzipSync(buf);
      const text = buf.toString('utf8');
      return text.length > 3_000_000 ? text.slice(-3_000_000) : text;
    },
    'instances.memory': async (id: string) => {
      const cfg = inst.getConfig(id);
      const mods = await inst.countMods(id);
      return { auto: autoMemory(cfg.loader, mods), mods, recommended: recommendMemory() };
    },
    'instances.size': (id: string) => dirSize(inst.instanceDir(id)),
    'instances.exportEntries': (id: string) => modpack.exportableEntries(id),
    'instances.export': (id: string, opts: modpack.ExportOptions) => modpack.exportInstance(id, opts),
    'instances.import': (file: string) => modpack.importArchive(file),

    // ---------------------------------------------------------------- contenu local
    'content.list': (id: string, kind: ContentKind) => local.listContent(id, kind),
    'content.toggle': (id: string, kind: ContentKind, file: string, enabled: boolean) => local.toggleContent(id, kind, file, enabled),
    'content.remove': (id: string, kind: ContentKind, files: string[]) => local.removeContent(id, kind, files),
    'content.add': (id: string, kind: ContentKind, files: string[]) => local.addContentFiles(id, kind, files),
    'content.checkUpdates': (id: string, kind: ContentKind) => local.checkUpdates(id, kind),
    'content.update': (id: string, kind: ContentKind, updates: { fileName: string; versionId: string }[]) => updateContent(id, kind, updates),
    'content.install': (req: InstallRequest) => installContent(req),

    // ---------------------------------------------------------------- découverte
    'discover.search': (p: SearchParams) => (p.source === 'curseforge' ? curseforge.search(p) : modrinth.search(p)),
    'discover.project': (source: string, id: string, type: SearchParams['type']) =>
      source === 'curseforge' ? curseforge.getProject(id, type) : modrinth.getProject(id),
    'discover.versions': (source: string, id: string, filter: { loader?: Loader; gameVersion?: string; type?: SearchParams['type'] }) => {
      if (source === 'curseforge') return curseforge.getFiles(id, { gameVersion: filter.gameVersion, loader: filter.type === 'mod' ? filter.loader : undefined });
      const loaders = filter.loader && filter.type ? modrinth.compatibleLoaders(filter.loader, filter.type, filter.gameVersion) : undefined;
      return modrinth.getVersions(id, { loaders: filter.type === 'mod' || filter.type === 'modpack' ? loaders : undefined, gameVersions: filter.gameVersion ? [filter.gameVersion] : undefined });
    },
    'discover.categories': () => modrinth.getCategories(),
    'discover.hasCurseforge': () => curseforge.hasKey(),

    // ---------------------------------------------------------------- modpacks
    'modpacks.installModrinth': (projectId: string, versionId?: string) => modpack.installModrinthPack(projectId, versionId),
    'modpacks.update': (id: string, versionId?: string) => modpack.updateModpack(id, versionId),
    'modpacks.versions': async (id: string) => {
      const cfg = inst.getConfig(id);
      if (!cfg.modpack?.projectId) return [];
      return modrinth.getVersions(cfg.modpack.projectId);
    },

    // ---------------------------------------------------------------- optimisation
    'optimize.suggest': (id: string) => suggestOptimizations(id),
    'selections.suggest': (id: string, sel: SelectionId) => suggestSelection(id, sel),
    'selections.install': (id: string, items: SelectionInstallItem[]) => installSelection(id, items),

    // ---------------------------------------------------------------- import depuis d'autres launchers
    'import.detect': () => importers.detectSources(),
    'import.scanFolder': (dir: string) => importers.scanFolder(dir),
    'import.run': (reqs: importers.ImportRequest[]) => importers.runImport(reqs),

    // ---------------------------------------------------------------- profils de mods
    'profiles.list': (id: string) => profiles.listProfiles(id),
    'profiles.save': (id: string, name: string) => profiles.saveProfile(id, name),
    'profiles.apply': (id: string, name: string, opts?: { unknown?: 'keep' | 'disable' }) => profiles.applyProfile(id, name, opts),
    'profiles.delete': (id: string, name: string) => profiles.deleteProfile(id, name),
    'profiles.rename': (id: string, from: string, to: string) => profiles.renameProfile(id, from, to),
    'optimize.install': async (id: string, items: { projectId: string; versionId: string; title: string }[]) => {
      const results = [];
      for (const it of items) {
        results.push(await installContent({ instanceId: id, source: 'modrinth', projectId: it.projectId, versionId: it.versionId, type: 'mod', title: it.title }));
      }
      return results;
    },

    // ---------------------------------------------------------------- mondes
    'worlds.list': (id: string) => worlds.listWorlds(id),
    'worlds.size': (id: string, folder: string) => worlds.worldSize(id, folder),
    'worlds.backup': (id: string, folder: string) => worlds.backupWorld(id, folder),
    'worlds.backups': (id: string) => worlds.listBackups(id),
    'worlds.restore': (id: string, file: string) => worlds.restoreBackup(id, file),
    'worlds.delete': (id: string, folder: string) => worlds.deleteWorld(id, folder),
    'worlds.openBackups': async (id: string) => {
      await fsp.mkdir(worlds.backupsDir(id), { recursive: true });
      return shell.openPath(worlds.backupsDir(id));
    },

    // ---------------------------------------------------------------- comptes
    'accounts.list': () => accounts.listAccounts(),
    'accounts.addOffline': (name: string) => accounts.addOffline(name),
    'accounts.remove': (id: string) => accounts.removeAccount(id),
    'accounts.setActive': (id: string) => accounts.setActive(id),
    'accounts.msStatus': () => msAppStatus(),
    'accounts.msStart': () => accounts.startMicrosoftLogin(),
    'accounts.msCancel': () => accounts.cancelMicrosoftLogin(),
    'accounts.refresh': (id: string) => accounts.refreshAccount(id),

    // ---------------------------------------------------------------- skins et capes (API officielle)
    'skins.profile': (accountId: string) => skins.getSkinProfile(accountId),
    'skins.reset': (accountId: string) => skins.resetSkin(accountId),
    'skins.setCape': (accountId: string, capeId: string | null) => skins.setCape(accountId, capeId),
    'skins.texture': (url: string, kind: 'skin' | 'cape') => skins.cachedTexture(url, kind === 'cape' ? 'cape' : 'skin'),
    'skins.library': () => skins.listSkinLibrary(),
    'skins.defaults': () => skins.listDefaultSkins(),
    'skins.addFile': (file: string) => skins.addSkinFile(file),
    'skins.saveCurrent': (accountId: string) => skins.saveCurrentSkin(accountId),
    'skins.update': (id: string, patch: { name?: string; variant?: SkinVariant }) => skins.updateSkinEntry(id, patch),
    'skins.remove': (id: string) => skins.removeSkinEntry(id),
    'skins.apply': (accountId: string, id: string) => skins.applyLibrarySkin(accountId, id),

    // ---------------------------------------------------------------- Java
    'java.detect': () => detectJava(),
    'java.probe': (p: string) => probeJavaPath(p),
    'java.runtimes': async () => {
      const out = [];
      for (const comp of await fsp.readdir(P.runtimes).catch(() => [] as string[])) {
        const dir = path.join(P.runtimes, comp);
        if (!(await exists(path.join(dir, '.lithavo-runtime.json')))) continue;
        out.push({ component: comp, major: COMPONENT_MAJOR[comp], version: await runtimeVersion(comp), size: await dirSize(dir), path: dir });
      }
      return out;
    },
    'java.removeRuntime': async (component: string) => {
      await fsp.rm(safeJoin(P.runtimes, component), { recursive: true, force: true });
    },

    // ---------------------------------------------------------------- tâches
    'tasks.list': () => listTasks(),
    'tasks.cancel': (id: string) => cancelTask(id),
    'tasks.clear': () => clearFinishedTasks(),
  };
}
