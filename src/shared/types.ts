// Types partagés entre le processus principal (Node) et l'interface (React).

import type { WeeklyChallenge } from './weekly';

export type Loader = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge';
export type JvmProfile = 'balanced' | 'lowmem' | 'performance' | 'none';
export type LauncherBehavior = 'keep' | 'minimize' | 'hide';
export type ContentKind = 'mods' | 'resourcepacks' | 'shaderpacks';

export interface ModpackLink {
  source: 'modrinth' | 'curseforge' | 'file';
  projectId?: string;
  versionId?: string;
  name?: string;
  versionNumber?: string;
  iconUrl?: string;
  /** Fichiers installés par le modpack (chemin relatif -> sha1) pour des mises à jour non destructives. */
  files?: Record<string, string>;
}

export interface InstanceConfig {
  id: string;
  name: string;
  /** "preset:<nom>" ou "file" (icon.png dans le dossier de l'instance) */
  icon?: string;
  gameVersion: string;
  loader: Loader;
  loaderVersion?: string;
  created: number;
  lastPlayed?: number;
  playTime: number;
  launchCount: number;
  favorite?: boolean;
  /** Identifiant de version installée (ex: fabric-loader-0.16.9-1.21.1) */
  versionId?: string;
  installed?: boolean;
  // Surcharges des paramètres globaux
  memoryMax?: number;
  memoryMin?: number;
  javaPath?: string;
  jvmArgs?: string;
  jvmProfile?: JvmProfile;
  gameArgs?: string;
  resolution?: { width: number; height: number; fullscreen?: boolean };
  modpack?: ModpackLink;
  /** Écran titre personnalisé (undefined = réglage global) */
  menuPack?: boolean;
  /** Menu Lithavo en jeu (undefined = réglage global) */
  lithavoOverlay?: boolean;
  /** Sauvegardes automatiques des mondes (undefined = réglage global) */
  autoBackup?: boolean;
  /** Origine d'une instance importée depuis un autre launcher (clé de détection) */
  importedFrom?: string;
  /** Instance créée par le bouton « Rejoindre » d'un partenaire (key : version, loader et modpack de sa fiche) */
  partner?: { slug: string; key: string };
}

/** Un signalement envoyé par le joueur, et ce que l'équipe en a fait. */
export interface MyReport {
  id: number;
  created: number;
  excerpt: string;
  /** 0 nouveau, 1 vu, 2 corrigé, 3 rejeté */
  status: 0 | 1 | 2 | 3;
  statusAt: number;
}

export type MenuTheme = 'aurora' | 'night' | 'dusk' | 'vanilla';

/** État de l'agent Lithavo injecté dans une partie en cours */
export interface AgentStats {
  connected: boolean;
  /** Instance Minecraft trouvée par l'agent */
  ready: boolean;
  /** Raccourci clavier opérationnel */
  hotkey: boolean;
  /** Dernier écran où le bouton « Menu Lithavo » a été ajouté */
  button: 'title' | 'pause' | null;
  fps: number;
  fpsHistory: number[];
  /** Écran affiché : title, pause, other (autre menu) ou game (en jeu) */
  screen: string | null;
  /** Fenêtre du jeu (coordonnées écran) */
  win: { x: number; y: number; w: number; h: number; fullscreen: boolean; focused: boolean; iconified: boolean; dpiAware: boolean } | null;
}
export type OverlayHotkey = 'F6' | 'F7' | 'F8' | 'F9' | 'F10';
export type FpsCorner = 'off' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** Vérification des mods avant lancement */
export interface ModCheckIssue {
  /** critical : malware connu ; error : le jeu plantera très probablement ; warning : à vérifier */
  severity: 'critical' | 'error' | 'warning';
  kind: 'malware' | 'suspicious' | 'duplicate' | 'loader' | 'game-version' | 'loader-version' | 'missing-dep' | 'dep-version' | 'breaks';
  title: string;
  detail: string;
  /** Noms de fichiers dans le dossier mods */
  files: string[];
  /** Identifiant de la dépendance concernée */
  dependency?: string;
}
export interface ModCheckReport {
  instanceId: string;
  checkedAt: number;
  mods: number;
  scanned: number;
  issues: ModCheckIssue[];
  durationMs: number;
}
/** Import depuis d'autres launchers */
export type ImportPart = 'mods' | 'config' | 'saves' | 'resourcepacks' | 'shaderpacks' | 'options' | 'servers' | 'screenshots';
export interface ImportCandidate {
  key: string;
  source: 'official' | 'prism' | 'multimc' | 'curseforge';
  sourceLabel: string;
  name: string;
  gameVersion: string;
  loader: Loader;
  loaderVersion?: string;
  gameDir: string;
  /** Dossier de jeu partagé par plusieurs profils (launcher officiel) */
  shared: boolean;
  lastPlayed?: number;
  /** Temps de jeu en secondes */
  playTime?: number;
  memoryMax?: number;
  parts: { id: ImportPart; label: string; size: number; count?: number; defaultOn: boolean }[];
  warnings: string[];
  /** Nom de l'instance Lithavo déjà importée depuis cette source */
  alreadyImported?: string;
}
export interface ImportSourceInfo {
  source: ImportCandidate['source'];
  label: string;
  root: string;
  candidates: ImportCandidate[];
}
/** Profil de mods (ensemble nommé de mods activés) */
export interface ModProfile {
  name: string;
  created: number;
  updated: number;
  /** Mods activés / connus du profil */
  enabled: number;
  total: number;
  /** L'état actuel du dossier mods correspond exactement au profil */
  matches: boolean;
  /** Mods présents dont l'état diffère du profil */
  differs: number;
  /** Mods présents inconnus du profil (ajoutés depuis) */
  unknown: number;
  /** Mods activés dans le profil mais absents du dossier */
  missing: number;
  /** Dernier profil appliqué ou enregistré */
  active: boolean;
}
export interface ModProfilesState {
  profiles: ModProfile[];
}
/** Résultat d'un lancement : bloqué si la vérification des mods a trouvé un problème */
export interface LaunchResult {
  blocked?: ModCheckReport;
}
export interface SecurityFinding {
  level: 'critical' | 'warning';
  title: string;
  detail: string;
  target: string;
}

/** Serveur de la liste multijoueur du jeu (servers.dat) */
export interface ServerEntry {
  index: number;
  name: string;
  ip: string;
  icon?: string;
  hidden?: boolean;
}
export interface MotdPart {
  text: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underlined?: boolean;
  strikethrough?: boolean;
}
export interface ServerStatus {
  online: boolean;
  error?: string;
  latency?: number;
  version?: string;
  protocol?: number;
  players?: { online: number; max: number; sample?: string[] };
  motd?: MotdPart[];
  favicon?: string;
  legacy?: boolean;
}

/** Données affichées par le Menu Lithavo */
export interface OverlayContext {
  instance: InstanceView;
  running: boolean;
  startedAt: number | null;
  memoryMb: number | null;
  stats: AgentStats | null;
  hotkey: OverlayHotkey;
}

export interface ScreenshotInfo {
  name: string;
  path: string;
  url: string;
  size: number;
  modified: number;
}

export interface InstanceView extends InstanceConfig {
  path: string;
  gameDir: string;
  iconUrl?: string;
  running: boolean;
}

export interface EmoteSettings {
  /** émotes de la roue, dans l'ordre (8 au plus) */
  wheel: string[];
  /** touche qui ouvre la roue en jeu (une lettre) */
  key: string;
  /** vue à la troisième personne (de face) pendant une émote lancée en vue subjective */
  camera: boolean;
}

export interface Settings {
  theme: 'dark' | 'light' | 'system';
  accent: string;
  reduceMotion: boolean;
  memoryMax: number;
  memoryMin: number;
  jvmProfile: JvmProfile;
  jvmArgs: string;
  javaPath: string;
  resolution: { width: number; height: number; fullscreen: boolean };
  launcherBehavior: LauncherBehavior;
  concurrentDownloads: number;
  showSnapshots: boolean;
  msClientId: string;
  curseforgeApiKey: string;
  activeAccountId?: string;
  instanceView: 'grid' | 'list';
  instanceSort: 'lastPlayed' | 'name' | 'version' | 'created';
  firstRunDone: boolean;
  /** dernière version dont les nouveautés ont été présentées ; vide : inconnue (mise à jour) ; « new » : première installation */
  seenVersion: string;
  /** Personnalisation de l'écran titre du jeu (pack de ressources généré par Lithavo) */
  menuEnabled: boolean;
  menuTheme: MenuTheme;
  menuButtons: boolean;
  menuSplashes: boolean;
  /** Remplacer le logo Minecraft de l'écran titre par le logo Lithavo (pack de ressources) */
  menuLogo: boolean;
  /** Disposition de l'écran titre (Fabric 1.21.1, via le mod Lithavo Companion) */
  menuLayout: 'lithavo' | 'vanilla';
  /** langue de l'interface (« auto » : celle de Windows) */
  language: 'auto' | 'fr' | 'en';
  /** Sur une instance sans loader, ajouter Fabric Loader au lancement pour afficher cosmétiques et émotes */
  companionVanilla: boolean;
  /** Serveurs des partenaires Lithavo en tête de la liste Multijoueur des instances */
  partnerServers: boolean;
  /** Cosmétiques Lithavo, affichés par le mod Lithavo Companion (versions : shared/companion.ts) */
  cosmetics: CosmeticsConfig;
  /** Émotes Lithavo (mêmes versions) : roue en jeu */
  emotes: EmoteSettings;
  /** Menu Lithavo en jeu : bouton sur l'écran titre / pause et raccourci clavier */
  overlayEnabled: boolean;
  overlayHotkey: OverlayHotkey;
  /** Vérification des mods (et analyse de sécurité) avant chaque lancement */
  modChecks: boolean;
  /** Compteur FPS par-dessus le jeu (nécessite l'agent du Menu Lithavo) */
  fpsOverlay: FpsCorner;
  /** Discord Rich Presence (activé par défaut quand un identifiant d'application est intégré à la version) */
  /** badge Lithavo devant les pseudos en jeu, et présence signalée à l'API Lithavo pendant les parties */
  badge: boolean;
  /** montrer sa tenue et ses émotes aux autres joueurs Lithavo (nécessite le badge) */
  shareLook: boolean;
  /** afficher en jeu la tenue et les émotes des autres joueurs Lithavo (nécessite le badge) */
  showOthers: boolean;
  /** comptes (UUID) dont la liste d'amis est activée */
  friendsFor: string[];
  /** ce que les amis voient : en jeu et serveur, en jeu seulement, ou rien (hors ligne) */
  friendsShow: 'server' | 'playing' | 'none';
  discordRpc: boolean;
  /** Identifiant d'une autre application Discord (usage avancé) ; vide = celui intégré à la version */
  discordClientId: string;
  /** Afficher le nom de l'instance et la version (sinon simplement « Minecraft ») */
  discordDetails: boolean;
  /** Révision du format des réglages (interne) */
  settingsRev: number;
  /** Sauvegarde automatique des mondes après chaque partie et avant les mises à jour de modpack */
  autoBackup: boolean;
  /** Nombre de sauvegardes automatiques conservées par monde */
  autoBackupKeep: number;
  /** Notifications Windows (tâches longues, plantages, mises à jour) */
  notifications: boolean;
  /** Rappel de pause après N minutes de jeu continu (0 = désactivé) */
  breakReminder: number;
  /** Panorama animé en fond du bandeau de l'accueil */
  homePanorama: boolean;
  /** Source des mises à jour du launcher (dossier HTTPS « generic » d'electron-updater) ; vide = adresse intégrée ou aucune */
  updateFeedUrl: string;
  /** Vérifier automatiquement les mises à jour du launcher */
  autoUpdateCheck: boolean;
  /** Versions bêta du launcher (rôles Lithavo seulement) : servies par l'API, à la place des versions publiques */
  betaChannel: boolean;
  /** Fonctions expérimentales allumées (rôles Lithavo seulement, voir shared/experiments.ts) */
  experiments: Record<string, boolean>;
}

/** API du badge : absente, joignable (joueurs en jeu) ou en erreur. */
export interface BadgeStatus {
  configured: boolean;
  online?: number;
  /** le serveur transmet aussi les tenues et les émotes (API version 2) */
  looks?: boolean;
  error?: string;
}

/** Cosmétiques équipés (null = emplacement vide). Couleurs au format #rrggbb ; styles : catalogue de shared/shop.ts. */
export interface CosmeticsConfig {
  cape: { style: string; color: string; color2: string } | null;
  wings: { style: string; color: string } | null;
  /** style absent : anneau d'origine */
  halo: { style?: string; color: string } | null;
  hat: { style: string; color: string } | null;
  /** style absent : cube (configurations antérieures à la boutique) */
  companion: { style?: string; color: string } | null;
  /** porté dans le dos (sac, épée, queue…) */
  back: { style: string; color: string } | null;
  /** sur le visage (lunettes, masque…) */
  face: { style: string; color: string } | null;
}

/** Boutique Lithavo : état du porte-monnaie d'éclats (gagnés uniquement en jouant) et des objets possédés. */
export interface ShopState {
  balance: number;
  /** partner : éclats offerts par un code partenaire */
  earned: { play: number; bonus: number; achievements: number; weekly: number; partner: number; total: number };
  spent: number;
  today: { seconds: number; play: number; cap: number; bonus: number; active: boolean };
  /** jours actifs consécutifs (jusqu'à aujourd'hui, ou hier si la série peut encore continuer aujourd'hui) */
  streak: number;
  /** bonus du jour s'il n'est pas encore obtenu, sinon celui de demain si la série continue */
  nextBonus: number;
  owned: string[];
  purchases: { id: string; price: number; at: number }[];
  /** vitrine du jour (prix réduit) */
  featured: { id: string; price: number }[];
  /** prochaine rotation de la vitrine (minuit, heure locale) */
  featuredUntil: number;
  /** vitrines des deux jours suivants, pour les rôles Lithavo (aperçu des futurs objets) */
  upcoming?: { day: string; items: { id: string; price: number }[] }[];
  achievements: { id: string; progress: number; goal: number; reward: number; done: boolean }[];
  /** défis de la semaine en cours, renouvelés le lundi (heure locale) */
  weekly: { week: string; until: number; items: (WeeklyChallenge & { progress: number; done: boolean })[]; bonus: number; bonusDone: boolean };
  /** première partie comptée */
  since?: number;
}

export type SkinVariant = 'classic' | 'slim';

/** Skins et capes d'un compte Microsoft, tels que renvoyés par l'API Minecraft Services. */
export interface SkinProfile {
  skins: { id: string; url?: string; variant: SkinVariant; state: 'ACTIVE' | 'INACTIVE'; alias?: string }[];
  capes: { id: string; url?: string; alias: string; state: 'ACTIVE' | 'INACTIVE' }[];
}

/** Skin gardé dans la bibliothèque locale de Lithavo (copie PNG sur ce PC). */
export interface SkinLibraryEntry {
  id: string;
  name: string;
  variant: SkinVariant;
  added: number;
  hash: string;
  /** ancien format 64×32 */
  legacy?: boolean;
  source?: string;
  url: string;
}

export interface Account {
  id: string;
  type: 'msa' | 'offline';
  username: string;
  uuid: string;
  skinUrl?: string;
  skinVariant?: 'classic' | 'slim';
  capeUrl?: string;
  addedAt: number;
  /** true si les jetons doivent être renouvelés via une nouvelle connexion */
  needsReauth?: boolean;
}

export interface TaskInfo {
  id: string;
  title: string;
  detail?: string;
  /** 0..1, ou -1 pour indéterminé */
  progress: number;
  status: 'running' | 'done' | 'error' | 'cancelled';
  error?: string;
  instanceId?: string;
  speed?: number;
  startedAt: number;
  endedAt?: number;
  cancellable?: boolean;
}

export interface LogLine {
  t: number;
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG' | 'FATAL' | 'TRACE' | 'RAW';
  thread?: string;
  text: string;
}

export interface GameState {
  instanceId: string;
  running: boolean;
  pid?: number;
  startedAt?: number;
  exitCode?: number | null;
  crashed?: boolean;
  crashReport?: string;
  diagnosis?: string[];
}

export interface Toast {
  id?: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message?: string;
  /** bouton qui ouvre la page de l'instance */
  action?: { label: string; instanceId: string };
}

/** Mod qui n'a pas pu modifier le jeu ou un autre mod pendant une partie */
export interface ModIssue {
  modId: string;
  name: string;
  version?: string | null;
  file: string;
  owner: { kind: 'mod' | 'minecraft' | 'unknown'; name?: string; version?: string | null; file?: string };
  message: string;
  at: number;
  ignored?: boolean | null;
  /** solution choisie pendant la partie, appliquée à la fermeture du jeu */
  pending?: ModFixAction | null;
}

export interface ModFixAction {
  type: 'disable' | 'replace';
  fileName?: string;
  versionId?: string;
  versionNumber?: string;
  title?: string;
}

/** Version qui peut régler un problème : du mod en cause (self) ou de l'autre mod (owner) */
export interface ModFix {
  kind: 'self' | 'owner';
  fileName: string;
  title: string;
  current?: string;
  versionId: string;
  versionNumber: string;
  published: string;
  older: boolean;
  /** la fonction attendue a été trouvée dans le fichier de cette version */
  verified: boolean;
}

/** Fichiers remplacés ensemble, dont l'ancienne version est gardée */
export interface ContentBatch {
  key: string;
  kind: ContentKind;
  reason: 'update' | 'install' | 'repair';
  at: number;
  items: { name: string; old: string; oldVersion?: string; new: string; newVersion?: string }[];
}

export interface McVersion {
  id: string;
  type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha';
  releaseTime: string;
  url: string;
  sha1?: string;
}

export interface LoaderVersion {
  version: string;
  stable?: boolean;
  recommended?: boolean;
}

export interface JavaInstall {
  path: string;
  version: string;
  major: number;
  arch?: string;
  vendor?: string;
  managed?: boolean;
  source: string;
}

export interface LocalContent {
  file: string;
  fileName: string;
  enabled: boolean;
  size: number;
  modified: number;
  sha1?: string;
  name: string;
  version?: string;
  description?: string;
  authors?: string[];
  iconUrl?: string;
  modId?: string;
  loaders?: string[];
  /** Infos Modrinth si le fichier est reconnu */
  project?: { id: string; slug: string; title: string; iconUrl?: string; versionId: string };
  update?: { versionId: string; versionNumber: string; fileName: string };
  /** version plus récente non proposée : elle ne va pas avec un autre mod installé */
  held?: { versionNumber: string; by: string };
}

export interface WorldInfo {
  folder: string;
  name: string;
  modified: number;
  size?: number;
  iconUrl?: string;
  gameMode?: string;
}

export interface SearchParams {
  source: 'modrinth' | 'curseforge';
  type: 'mod' | 'modpack' | 'resourcepack' | 'shader';
  query: string;
  gameVersion?: string;
  loader?: Loader;
  categories?: string[];
  sort: 'relevance' | 'downloads' | 'follows' | 'newest' | 'updated';
  offset: number;
  limit: number;
}

export interface SearchHit {
  id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl?: string;
  downloads: number;
  follows?: number;
  categories: string[];
  versions?: string[];
  updated?: string;
  type: SearchParams['type'];
  source: 'modrinth' | 'curseforge';
  gallery?: string[];
  color?: number | null;
}

export interface SearchResult {
  hits: SearchHit[];
  total: number;
  offset: number;
}

export interface ProjectDetails extends SearchHit {
  body: string;
  bodyFormat: 'markdown' | 'html';
  links: { label: string; url: string }[];
  license?: string;
  gameVersions: string[];
  loaders: string[];
  published?: string;
  clientSide?: string;
}

export interface ProjectVersion {
  id: string;
  name: string;
  versionNumber: string;
  type: 'release' | 'beta' | 'alpha';
  gameVersions: string[];
  loaders: string[];
  published: string;
  downloads: number;
  files: { fileName: string; url: string | null; size: number; primary: boolean; sha1?: string }[];
  dependencies: { projectId?: string; versionId?: string; type: 'required' | 'optional' | 'incompatible' | 'embedded' }[];
  changelog?: string;
}

/** Sélections Lithavo : performances, confort, shaders */
export type SelectionId = 'performance' | 'confort' | 'shaders';
export interface OptimizationSuggestion {
  projectId: string;
  slug: string;
  /** mod ou pack de shaders */
  type?: 'mod' | 'shader';
  title: string;
  description: string;
  iconUrl?: string;
  category: 'rendu' | 'logique' | 'mémoire' | 'démarrage' | 'shaders' | 'pack de shaders' | 'interface' | 'informations' | 'inventaire';
  compatible: boolean;
  installed: boolean;
  versionId?: string;
  versionNumber?: string;
  recommended: boolean;
}

/** Ami accepté des deux côtés ; l'état est celui qu'il a choisi de montrer. */
export interface Friend {
  uuid: string;
  name: string;
  state: 'playing' | 'online' | 'offline';
  /** version de Minecraft */
  game?: string;
  server?: string;
  /** début de la partie (ms) */
  since?: number;
}
export interface FriendRequest {
  uuid: string;
  name: string;
  at: number;
}
export interface FriendsState {
  /** unavailable : pas d'API dans cette version ; no-account : pas de compte Microsoft actif ; off : liste non activée */
  status: 'unavailable' | 'no-account' | 'off' | 'connecting' | 'ready' | 'error';
  account?: { uuid: string; name: string };
  error?: string;
  friends: Friend[];
  received: FriendRequest[];
  sent: FriendRequest[];
  checkedAt?: number;
}

/** Instance partagée par un code court : liste des fichiers, retrouvés sur Modrinth par leur empreinte. */
export interface ShareInfo {
  title: string;
  gameVersion: string;
  loader: Loader;
  loaderVersion?: string;
  mods: number;
  resourcepacks: number;
  shaderpacks: number;
  /** modpack Modrinth d'origine */
  pack?: string;
  /** fichiers absents de Modrinth : à ajouter à la main */
  missing: string[];
  /** lecture d'un code : qui l'a créé */
  author?: string;
  created?: number;
}
export interface ShareCode {
  code: string;
  title: string;
  /** ms */
  expires: number;
}

export interface SystemInfo {
  totalMemMB: number;
  freeMemMB: number;
  cpus: number;
  cpuModel: string;
  platform: string;
  arch: string;
  osRelease: string;
  appVersion: string;
  /** ce qui fait tourner le launcher, affiché dans À propos (« Rust · Tauri 2.13.1 · WebView2 … ») */
  engine: string;
  dataDir: string;
  recommendedMemory: { vanilla: number; modded: number; heavy: number; max: number };
}

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'error';
  detail: string;
}

/**
 * État de la connexion Microsoft : `builtIn` = ID d'application intégré à la construction, `overridden` = ID saisi
 * dans les paramètres, `offlineAllowed` = un compte qui possède le jeu est connecté (profils hors-ligne permis).
 */
export interface MsAppStatus {
  available: boolean;
  builtIn: boolean;
  overridden: boolean;
  offlineAllowed: boolean;
}

/** Statut Discord : `builtIn` = identifiant d'application intégré à la construction, `overridden` = identifiant saisi dans les paramètres. */
export interface DiscordStatus {
  available: boolean;
  builtIn: boolean;
  overridden: boolean;
}

export interface MsLoginStart {
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  message?: string;
}

export interface Stats {
  totalPlayTime: number;
  totalLaunches: number;
  instances: number;
  mostPlayed?: { id: string; name: string; playTime: number };
  storage?: { total: number; instances: number; libraries: number; assets: number; runtimes: number; cache: number };
}

/** Statistiques d'un monde (fichiers stats du jeu) */
export interface WorldStat {
  instanceId: string;
  instanceName: string;
  world: string;
  /** secondes */
  playTime: number;
  deaths: number;
  mobKills: number;
  distanceKm: number;
  blocksMined: number;
  lastPlayed?: number;
}
/** Page Statistiques */
/** Bêta fermée : ouverte, compte Microsoft à connecter, compte non inscrit, ou vérification impossible */
export type BetaAccess = { state: 'open'; name?: string } | { state: 'signin' } | { state: 'denied'; name: string } | { state: 'offline'; name: string };

export interface UpdateState {
  /** versions bêta : canal choisi et accessible (rôle Lithavo) */
  beta?: boolean;
  status: 'disabled' | 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  current: string;
  version?: string;
  releaseDate?: string;
  notes?: string;
  /** 0 → 1 */
  progress?: number;
  bytesPerSecond?: number;
  error?: string;
  checkedAt?: number;
  feed?: string;
  /** Pourquoi les mises à jour sont désactivées */
  disabledReason?: 'no-feed' | 'invalid-feed' | 'dev';
}

export type CleanupCategoryId = 'versions' | 'assets' | 'runtimes' | 'cache' | 'logs' | 'crashes';

export interface CleanupPlan {
  /** Raison pour laquelle le nettoyage est impossible maintenant (jeu ou téléchargement en cours) */
  blocked?: string;
  categories: {
    id: CleanupCategoryId;
    label: string;
    desc: string;
    defaultOn: boolean;
    size: number;
    count: number;
    examples: string[];
    note?: string;
  }[];
}

export interface CleanupResult {
  freed: number;
  removed: number;
  errors: string[];
}

export interface PlayStats {
  /** Première session enregistrée par Lithavo */
  since?: number;
  totalPlayTime: number;
  totalLaunches: number;
  sessions: number;
  recentSessions: number;
  recentPlayTime: number;
  averageSession: number;
  longestSession?: { seconds: number; name: string; date: number };
  crashes: number;
  /** Jours consécutifs avec au moins 5 min de jeu */
  streak: number;
  favoriteHour?: number;
  daily: { date: string; seconds: number }[];
  instances: { id: string; name: string; playTime: number; launches: number; lastPlayed?: number; loader: Loader; gameVersion: string }[];
  worlds: WorldStat[];
  recent: { instanceId: string; name: string; start: number; duration: number; crashed: boolean; server?: string }[];
}

export interface NewsItem {
  title: string;
  version?: string;
  type?: string;
  date: string;
  image?: string;
  url?: string;
  summary?: string;
}
