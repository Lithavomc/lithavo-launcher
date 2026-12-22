import type { PartnerSheet, PartnerSpace, PartnerView, RoleInfo } from '../../../shared/role-badges';
import type {
  ContentBatch,
  LaunchResult,
  ModCheckReport,
  ModFix,
  ModFixAction,
  ModIssue,
  ModProfilesState,
  CleanupCategoryId, CleanupPlan, CleanupResult, PlayStats, UpdateState, SkinProfile, SkinLibraryEntry, SkinVariant, CosmeticsConfig, ShopState,
  ImportCandidate,
  ImportPart,
  ImportSourceInfo,
  SelectionId,
  SecurityFinding,
  ServerEntry,
  ServerStatus,
  Account,
  ContentKind,
  DiagnosticCheck,
  InstanceView,
  JavaInstall,
  LoaderVersion,
  LocalContent,
  LogLine,
  McVersion,
  MsLoginStart,
  MsAppStatus,
  BadgeStatus,
  FriendsState,
  ShareCode,
  ShareInfo,
  DiscordStatus,
  NewsItem,
  OptimizationSuggestion,
  ProjectDetails,
  ProjectVersion,
  SearchParams,
  SearchResult,
  Settings,
  Stats,
  SystemInfo,
  TaskInfo,
  WorldInfo,
  Loader,
  MenuTheme,
  OverlayContext,
  ScreenshotInfo,
  BetaAccess,
  MyReport,
} from '../../../shared/types';

declare global {
  interface Window {
    lithavo: {
      invoke: (method: string, ...args: unknown[]) => Promise<any>;
      on: (channel: string, fn: (payload: any) => void) => () => void;
      pathForFile: (f: File) => string;
      platform: string;
    };
  }
}

const call = <T = any>(method: string, ...args: unknown[]): Promise<T> => window.lithavo.invoke(method, ...args);
export const on = (channel: string, fn: (payload: any) => void) => window.lithavo.on(channel, fn);

export const api = {
  update: {
    state: () => call<UpdateState>('update.state'),
    check: () => call<UpdateState>('update.check'),
    download: () => call<UpdateState>('update.download'),
    install: () => call<void>('update.install'),
    setBeta: (on: boolean) => call<UpdateState>('update.setBeta', on),
    setFeed: (url: string) => call<UpdateState>('update.setFeed', url),
  },
  app: {
    info: () => call<SystemInfo>('app.info'),
    openPath: (p: string) => call('app.openPath', p),
    showItem: (p: string) => call('app.showItem', p),
    openExternal: (url: string) => call('app.openExternal', url),
    pickFiles: (opts: { title?: string; filters?: { name: string; extensions: string[] }[]; multi?: boolean }) => call<string[]>('app.pickFiles', opts),
    pickFolder: (opts: { title?: string; defaultPath?: string }) => call<string | null>('app.pickFolder', opts),
    saveFile: (opts: { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }) => call<string | null>('app.saveFile', opts),
    diagnostics: () => call<DiagnosticCheck[]>('app.diagnostics'),
    stats: (withStorage = false) => call<Stats>('app.stats', withStorage),
    playStats: () => call<PlayStats>('stats.play'),
    clearCache: () => call('app.clearCache'),
    cleanupPlan: () => call<CleanupPlan>('cleanup.plan'),
    cleanupRun: (ids: CleanupCategoryId[]) => call<CleanupResult>('cleanup.run', ids),
    news: () => call<NewsItem[]>('app.news'),
    patchNote: (url: string) => call<{ title: string; body: string }>('app.patchNote', url),
    testNotification: () => call<boolean>('app.testNotification'),
    paths: () => call<{ root: string; instances: string; backups: string; logs: string }>('app.paths'),
  },
  settings: {
    get: () => call<Settings>('settings.get'),
    set: (patch: Partial<Settings>) => call<Settings>('settings.set', patch),
    memory: () => call<{ vanilla: number; modded: number; heavy: number; max: number }>('settings.memory'),
  },
  versions: {
    minecraft: (force = false) => call<{ latest: { release: string; snapshot: string }; versions: McVersion[] }>('versions.minecraft', force),
    loaders: (loader: Loader, mc: string) => call<LoaderVersion[]>('versions.loaders', loader, mc),
    loaderGames: (loader: Loader) => call<string[] | null>('versions.loaderGames', loader),
  },
  instances: {
    list: () => call<InstanceView[]>('instances.list'),
    get: (id: string) => call<InstanceView>('instances.get', id),
    create: (p: { name: string; gameVersion: string; loader: Loader; loaderVersion?: string; icon?: string }) => call<InstanceView>('instances.create', p),
    update: (id: string, patch: Partial<InstanceView>) => call<InstanceView>('instances.update', id, patch),
    latestLoader: (id: string) => call<{ version: string; changed: boolean }>('instances.latestLoader', id),
    delete: (id: string) => call('instances.delete', id),
    duplicate: (id: string) => call<InstanceView>('instances.duplicate', id),
    setIcon: (id: string, src: string | null) => call<InstanceView>('instances.setIcon', id, src),
    install: (id: string, verify?: 'size' | 'hash') => call('instances.install', id, verify),
    launch: (id: string, opts?: { server?: string; force?: boolean }) => call<LaunchResult>('instances.launch', id, opts),
    desktopShortcut: (id: string) => call<string>('instances.desktopShortcut', id),
    kill: (id: string) => call('instances.kill', id),
    running: () => call<string[]>('instances.running'),
    openFolder: (id: string, sub?: string) => call('instances.openFolder', id, sub),
    logs: (id: string) => call<LogLine[]>('instances.logs', id),
    clearLogs: (id: string) => call('instances.clearLogs', id),
    logFiles: (id: string) => call<{ rel: string; size: number; modified: number; type: 'log' | 'crash' }[]>('instances.logFiles', id),
    readLogFile: (id: string, rel: string) => call<string>('instances.readLogFile', id, rel),
    memory: (id: string) => call<{ auto: number; mods: number; recommended: { vanilla: number; modded: number; heavy: number; max: number } }>('instances.memory', id),
    size: (id: string) => call<number>('instances.size', id),
    exportEntries: (id: string) => call<{ name: string; dir: boolean; default: boolean }[]>('instances.exportEntries', id),
    export: (id: string, opts: { format: 'mrpack' | 'zip'; target: string; includes: string[]; versionNumber?: string; summary?: string }) =>
      call<string>('instances.export', id, opts),
    import: (file: string) => call<InstanceView>('instances.import', file),
  },
  mods: {
    check: (id: string) => call<ModCheckReport>('mods.check', id),
    issues: (id: string) => call<ModIssue[]>('mods.issues', id),
    fixes: (id: string, modId: string) => call<{ options: ModFix[]; known: boolean }>('mods.fixes', id, modId),
    fix: (id: string, modId: string, action: ModFixAction) => call<{ pending: boolean; message?: string }>('mods.fix', id, modId, action),
    cancelFix: (id: string, modId: string) => call('mods.cancelFix', id, modId),
    ignoreIssue: (id: string, modId: string) => call('mods.ignoreIssue', id, modId),
  },
  security: {
    scanAll: () => call<{ system: SecurityFinding[]; mods: SecurityFinding[]; files: number; classes: number; durationMs: number }>('security.scanAll'),
  },
  content: {
    list: (id: string, kind: ContentKind) => call<LocalContent[]>('content.list', id, kind),
    toggle: (id: string, kind: ContentKind, file: string, enabled: boolean) => call('content.toggle', id, kind, file, enabled),
    remove: (id: string, kind: ContentKind, files: string[]) => call('content.remove', id, kind, files),
    add: (id: string, kind: ContentKind, files: string[]) => call('content.add', id, kind, files),
    checkUpdates: (id: string, kind: ContentKind) => call<LocalContent[]>('content.checkUpdates', id, kind),
    update: (id: string, kind: ContentKind, updates: { fileName: string; versionId: string }[]) => call<number>('content.update', id, kind, updates),
    history: (id: string, kind: ContentKind) => call<ContentBatch[]>('content.history', id, kind),
    undo: (id: string, kind: ContentKind, key: string, files: string[]) =>
      call<{ restored: number; failed: { name: string; error: string }[] }>('content.undo', id, kind, key, files),
    install: (req: { instanceId: string; source: 'modrinth' | 'curseforge'; projectId: string; versionId?: string; type: SearchParams['type']; title?: string }) =>
      call<{ installed: string[]; skipped: string[]; manual: { title: string; url: string }[] }>('content.install', req),
  },
  discover: {
    search: (p: SearchParams) => call<SearchResult>('discover.search', p),
    project: (source: string, id: string, type: SearchParams['type']) => call<ProjectDetails>('discover.project', source, id, type),
    versions: (source: string, id: string, filter: { loader?: Loader; gameVersion?: string; type?: SearchParams['type'] }) =>
      call<ProjectVersion[]>('discover.versions', source, id, filter),
    categories: () => call<{ name: string; project_type: string; header: string; icon: string }[]>('discover.categories'),
    hasCurseforge: () => call<boolean>('discover.hasCurseforge'),
  },
  modpacks: {
    installModrinth: (projectId: string, versionId?: string) => call<InstanceView>('modpacks.installModrinth', projectId, versionId),
    update: (id: string, versionId?: string) => call<{ kept: string[]; updated: number }>('modpacks.update', id, versionId),
    versions: (id: string) => call<ProjectVersion[]>('modpacks.versions', id),
  },
  selections: {
    suggest: (id: string, sel: SelectionId) => call<OptimizationSuggestion[]>('selections.suggest', id, sel),
    install: (id: string, items: { projectId: string; versionId: string; title: string; type?: 'mod' | 'shader' }[]) =>
      call<{ installed: string[]; failed: { title: string; error: string }[]; preselected: string | null }>('selections.install', id, items),
  },
  importers: {
    detect: () => call<ImportSourceInfo[]>('import.detect'),
    scanFolder: (dir: string) => call<ImportSourceInfo | null>('import.scanFolder', dir),
    run: (reqs: { candidate: ImportCandidate; parts: ImportPart[]; name?: string }[]) =>
      call<{ created: { id: string; name: string }[]; errors: string[] }>('import.run', reqs),
  },
  profiles: {
    list: (id: string) => call<ModProfilesState>('profiles.list', id),
    save: (id: string, name: string) => call<ModProfilesState>('profiles.save', id, name),
    apply: (id: string, name: string, opts?: { unknown?: 'keep' | 'disable' }) =>
      call<{ enabled: number; disabled: number; unknown: string[]; missing: number }>('profiles.apply', id, name, opts),
    remove: (id: string, name: string) => call<ModProfilesState>('profiles.delete', id, name),
    rename: (id: string, from: string, to: string) => call<ModProfilesState>('profiles.rename', id, from, to),
  },
  optimize: {
    suggest: (id: string) => call<OptimizationSuggestion[]>('optimize.suggest', id),
    install: (id: string, items: { projectId: string; versionId: string; title: string }[]) => call('optimize.install', id, items),
  },
  worlds: {
    list: (id: string) => call<WorldInfo[]>('worlds.list', id),
    size: (id: string, folder: string) => call<number>('worlds.size', id, folder),
    backup: (id: string, folder: string) => call<string>('worlds.backup', id, folder),
    backups: (id: string) => call<{ file: string; size: number; created: number; auto?: boolean }[]>('worlds.backups', id),
    restore: (id: string, file: string) => call<string>('worlds.restore', id, file),
    delete: (id: string, folder: string) => call('worlds.delete', id, folder),
    openBackups: (id: string) => call('worlds.openBackups', id),
  },
  accounts: {
    list: () => call<Account[]>('accounts.list'),
    addOffline: (name: string) => call<Account>('accounts.addOffline', name),
    remove: (id: string) => call('accounts.remove', id),
    setActive: (id: string) => call('accounts.setActive', id),
    msStatus: () => call<MsAppStatus>('accounts.msStatus'),
    msStart: () => call<MsLoginStart>('accounts.msStart'),
    msCancel: () => call('accounts.msCancel'),
    refresh: (id: string) => call<Account>('accounts.refresh', id),
  },
  skins: {
    profile: (accountId: string) => call<SkinProfile>('skins.profile', accountId),
    reset: (accountId: string) => call<SkinProfile>('skins.reset', accountId),
    setCape: (accountId: string, capeId: string | null) => call<SkinProfile>('skins.setCape', accountId, capeId),
    texture: (url: string, kind: 'skin' | 'cape') => call<string>('skins.texture', url, kind),
    library: () => call<SkinLibraryEntry[]>('skins.library'),
    defaults: () => call<SkinLibraryEntry[]>('skins.defaults'),
    addFile: (file: string) => call<SkinLibraryEntry>('skins.addFile', file),
    saveCurrent: (accountId: string) => call<SkinLibraryEntry>('skins.saveCurrent', accountId),
    update: (id: string, patch: { name?: string; variant?: SkinVariant }) => call<SkinLibraryEntry>('skins.update', id, patch),
    remove: (id: string) => call('skins.remove', id),
    apply: (accountId: string, id: string) => call<SkinProfile>('skins.apply', accountId, id),
  },
  java: {
    detect: () => call<JavaInstall[]>('java.detect'),
    probe: (p: string) => call<JavaInstall | null>('java.probe', p),
    runtimes: () => call<{ component: string; major: number; version: string | null; size: number; path: string }[]>('java.runtimes'),
    removeRuntime: (c: string) => call('java.removeRuntime', c),
  },
  menu: {
    preview: (theme: MenuTheme) => call<string | null>('menu.preview', theme),
    homeBackground: () => call<string | null>('menu.homeBackground'),
    logoPreview: () => call<string>('menu.logoPreview'),
  },
  cosmetics: {
    preview: (c: CosmeticsConfig) => call<Partial<Record<keyof CosmeticsConfig, string>>>('cosmetics.preview', c),
  },
  shop: {
    state: () => call<ShopState>('shop.state'),
    buy: (id: string) => call<ShopState>('shop.buy', id),
  },
  overlay: {
    open: (id: string) => call<boolean>('overlay.open', id),
    close: (id?: string) => call('overlay.close', id),
    context: (id: string) => call<OverlayContext>('overlay.context', id),
    screenshots: (id: string) => call<ScreenshotInfo[]>('overlay.screenshots', id),
    copyScreenshot: (id: string, name: string) => call('overlay.copyScreenshot', id, name),
    trashScreenshot: (id: string, name: string) => call('overlay.trashScreenshot', id, name),
    showScreenshot: (id: string, name: string) => call('overlay.showScreenshot', id, name),
    chat: (id: string) => call<{ t: number; text: string }[]>('overlay.chat', id),
    notes: (id: string) => call<string>('overlay.notes', id),
    saveNotes: (id: string, text: string) => call('overlay.saveNotes', id, text),
  },
  servers: {
    list: (id: string) => call<ServerEntry[]>('servers.list', id),
    ping: (addresses: string[]) => call<Record<string, ServerStatus>>('servers.ping', addresses),
    add: (id: string, s: { name: string; ip: string }) => call<ServerEntry[]>('servers.add', id, s),
    edit: (id: string, index: number, s: { name: string; ip: string }) => call<ServerEntry[]>('servers.edit', id, index, s),
    remove: (id: string, index: number) => call<ServerEntry[]>('servers.remove', id, index),
    move: (id: string, from: number, to: number) => call<ServerEntry[]>('servers.move', id, from, to),
  },
  badge: {
    status: () => call<BadgeStatus>('badge.status'),
  },
  friends: {
    state: () => call<FriendsState>('friends.state'),
    refresh: () => call<FriendsState>('friends.refresh'),
    enable: (show: Settings['friendsShow']) => call<FriendsState>('friends.enable', show),
    disable: () => call<FriendsState>('friends.disable'),
    add: (name: string) => call<{ name: string; already: boolean; friend: boolean }>('friends.add', name),
    answer: (uuid: string, yes: boolean) => call<FriendsState>('friends.answer', uuid, yes),
    remove: (uuid: string) => call<FriendsState>('friends.remove', uuid),
    skin: (uuid: string) => call<string | null>('friends.skin', uuid),
  },
  beta: {
    access: (fresh?: boolean) => call<BetaAccess>('beta.access', fresh),
  },
  roles: {
    me: (fresh?: boolean) => call<RoleInfo>('roles.me', fresh),
  },
  partners: {
    list: (fresh?: boolean) => call<{ bonus: number; partners: PartnerView[] }>('partners.list', fresh),
    redeem: (code: string) => call<{ bonus: number; partner: string; shop: ShopState }>('partners.redeem', code),
    visit: (slug: string) => call<void>('partners.visit', slug),
    sheet: (action?: '' | 'save' | 'cancel', sheet?: PartnerSheet, logoPath?: string, bannerPath?: string) => call<PartnerSpace>('partners.sheet', action, sheet, logoPath, bannerPath),
    /** instance déjà préparée pour la fiche actuelle du serveur (ready), ou celle d'une version précédente */
    joinState: (slug: string) => call<{ ready: InstanceView | null; previous: InstanceView | null }>('partners.joinState', slug),
    /** retrouve ou crée l'instance du serveur (version, loader, modpack de sa fiche) */
    prepare: (slug: string) => call<InstanceView>('partners.prepare', slug),
    /** serveur demandé par un lien lithavomc://rejoindre/… (une seule fois) */
    takeJoin: () => call<string>('partners.takeJoin'),
  },
  reports: {
    mine: () => call<MyReport[]>('reports.mine'),
  },
  report: {
    draft: (instanceId?: string) => call<{ version: string; system: string; log: string }>('report.draft', instanceId),
    send: (r: { text: string; log: string; version: string }) => call<void>('report.send', r),
  },
  share: {
    preview: (id: string) => call<ShareInfo>('share.preview', id),
    create: (id: string) => call<ShareCode>('share.create', id),
    list: (remove?: string) => call<ShareCode[]>('share.list', remove),
    read: (code: string) => call<ShareInfo>('share.read', code),
    install: (code: string, name?: string) => call<{ instance: InstanceView; missing: string[] }>('share.install', code, name),
  },
  discord: {
    test: (clientId = '') => call<{ user: string }>('discord.test', clientId),
    status: () => call<DiscordStatus>('discord.status'),
  },
  tasks: {
    list: () => call<TaskInfo[]>('tasks.list'),
    cancel: (id: string) => call('tasks.cancel', id),
    clear: () => call('tasks.clear'),
  },
};
