// Rôles Lithavo (administrateur, partenaire, bêta-testeur) et programme partenaire, côté launcher (API version 4).
// Le rôle est donné par l'administrateur dans son logiciel ; le launcher le lit, ne l'envoie jamais.
// Les compteurs de visites sont anonymes : un partenaire, un jour, une origine (jeu ou page Lithavo), aucun compte.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PARTNER_LINK_KINDS, partnerLinkOk, type PartnerGame, type PartnerLink, type Role } from '../shared/role-badges';
import type { MyReport } from '../shared/types';
import { apiCall, badgeApi } from './badge';
import { socialCall } from './friends';
import { getAccount } from './auth/accounts';
import { cachedJson, request } from './net';
import { rememberRole, roleOf, type RoleInfo } from './role-state';
import { getSettings } from './settings';
import { getSystemInfo } from './system';
import { getLogs } from './core/game';
import { P, readJson } from './util';

import { tr } from './i18n';

export interface Partner {
  slug: string;
  name: string;
  address: string;
  version?: string;
  description?: string;
  links: PartnerLink[];
  game?: PartnerGame;
  code?: string;
  /** adresses du logo et de la bannière, relatives à l'API (direct/partenaires/…) */
  logo?: string;
  banner?: string;
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const LOGO = /^direct\/partenaires\/[a-z0-9-]+-[0-9a-f]{10}\.png$/;
const BANNER = /^direct\/partenaires\/[a-z0-9-]+-banniere-[0-9a-f]{10}\.(?:jpg|png)$/;
const CODE = /^[A-Z0-9]{3,16}$/;
const LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
const MODRINTH_ID = /^[A-Za-z0-9]{8}$/;

/** Liens d'une fiche, vérifiés un par un (l'ancien champ « website » devient un lien « site »). */
export function cleanLinks(p: any): PartnerLink[] {
  const raw = Array.isArray(p?.links) ? p.links : typeof p?.website === 'string' && p.website ? [{ kind: 'site', url: p.website }] : [];
  return raw
    .filter((l: any) => l && (PARTNER_LINK_KINDS as readonly string[]).includes(l.kind) && typeof l.url === 'string' && partnerLinkOk(l))
    .slice(0, 6)
    .map((l: any) => ({ kind: l.kind, url: l.url }));
}

/** Jeu du bouton « Rejoindre », vérifié (sinon : aucun, le joueur choisit son instance). */
export function cleanGame(g: any): PartnerGame | undefined {
  if (!g || typeof g.version !== 'string' || !/^\d{1,2}\.\d{1,2}(?:\.\d{1,2})?$/.test(g.version) || !LOADERS.includes(g.loader)) return undefined;
  const game: PartnerGame = { version: g.version, loader: g.loader };
  if (g.pack && MODRINTH_ID.test(g.pack.project) && MODRINTH_ID.test(g.pack.version) && typeof g.pack.title === 'string')
    game.pack = { project: g.pack.project, version: g.pack.version, title: g.pack.title.slice(0, 60) };
  return game;
}

/** Dossier de l'API (sans index.php) : les fichiers « direct » y sont servis sans PHP. */
const apiBase = () => badgeApi().replace(/[?#].*$/, '').replace(/[^/]*$/, '');

/**
 * Liste publique des partenaires actifs, vérifiée champ par champ (rien n'est affiché sans contrôle). fresh : relue tout
 * de suite (page Partenaires) ; sinon gardée dix minutes (liste Multijoueur du jeu).
 */
export async function partners(fresh = false): Promise<{ partners: Partner[]; bonus: number }> {
  if (!badgeApi()) return { partners: [], bonus: 0 };
  let data: any;
  try {
    data = await cachedJson(`${apiBase()}direct/partenaires.json`, fresh ? 0 : 10 * 60_000);
  } catch {
    // hébergement où ce dossier n'est pas servi : même contenu par l'API
    data = await apiCall('partners', {});
  }
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  const list: Partner[] = (Array.isArray(data?.partners) ? data.partners : [])
    .filter((p: any) => p && SLUG.test(p.slug) && typeof p.name === 'string' && typeof p.address === 'string')
    .map((p: any) => ({
      slug: p.slug,
      name: p.name.slice(0, 48),
      address: p.address.slice(0, 255),
      version: text(p.version, 40),
      description: text(p.description, 1500),
      links: cleanLinks(p),
      game: cleanGame(p.game),
      code: typeof p.code === 'string' && CODE.test(p.code) ? p.code : undefined,
      logo: typeof p.logo === 'string' && LOGO.test(p.logo) ? p.logo : undefined,
      banner: typeof p.banner === 'string' && BANNER.test(p.banner) ? p.banner : undefined,
    }));
  return { partners: list, bonus: Math.max(0, Math.min(10_000, Number(data?.bonus) || 0)) };
}

const logos = new Map<string, Promise<string>>();
/** Logo d'un partenaire en data: (le nom du fichier contient son empreinte : il ne change jamais). */
export function partnerLogo(logo: string | undefined): Promise<string> {
  if (!logo || !LOGO.test(logo)) return Promise.resolve('');
  let p = logos.get(logo);
  if (!p) {
    p = request(`${apiBase()}${logo}`, { timeout: 10000, retries: 1 })
      .then(async (r) => {
        const b = Buffer.from(await r.arrayBuffer());
        return r.ok && b.length <= 300_000 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? `data:image/png;base64,${b.toString('base64')}` : '';
      })
      .catch(() => '');
    p.then((v) => v || logos.delete(logo));
    logos.set(logo, p);
  }
  return p;
}

const banners = new Map<string, Promise<string>>();
/** Bannière d'un partenaire en data: (JPEG réenregistré par l'API, ou PNG ; 1,6 Mo au plus). */
export function partnerBanner(banner: string | undefined): Promise<string> {
  if (!banner || !BANNER.test(banner)) return Promise.resolve('');
  let p = banners.get(banner);
  if (!p) {
    p = request(`${apiBase()}${banner}`, { timeout: 15000, retries: 1 })
      .then(async (r) => {
        const b = Buffer.from(await r.arrayBuffer());
        const jpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
        const png = b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        return r.ok && b.length <= 1_600_000 && (jpeg || png) ? `data:image/${png ? 'png' : 'jpeg'};base64,${b.toString('base64')}` : '';
      })
      .catch(() => '');
    p.then((v) => v || banners.delete(banner));
    banners.set(banner, p);
  }
  return p;
}

/** Liste des partenaires avec leurs logos et bannières, pour l'interface. */
export async function partnersView(fresh = false) {
  const { partners: list, bonus } = await partners(fresh);
  return { bonus, partners: await Promise.all(list.map(async (p) => ({ ...p, logo: await partnerLogo(p.logo), banner: await partnerBanner(p.banner) }))) };
}

/** Fiche d'un partenaire envoyée au serveur : seuls les champs connus, vérifiés comme le fera l'API. */
function sheetBody(sheet: any) {
  const t = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  return {
    name: t(sheet?.name, 40),
    address: t(sheet?.address, 100).toLowerCase(),
    description: t(sheet?.description, 1500),
    version: t(sheet?.version, 40),
    links: Array.isArray(sheet?.links) ? sheet.links.map((l: any) => ({ kind: t(l?.kind, 16), url: t(l?.url, 320) })).filter((l: any) => l.url) : [],
    game: sheet?.game ? cleanGame(sheet.game) ?? null : null,
  };
}

/** Image envoyée par un partenaire : lue sur le disque, taille et format vérifiés avant l'envoi. */
async function imageFile(file: string, max: number, kinds: ('png' | 'jpeg' | 'webp')[], message: string) {
  const b = await fsp.readFile(file);
  const kind = b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ? 'png'
    : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
      ? 'jpeg'
      : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'
        ? 'webp'
        : '';
  if (b.length > max || !kinds.includes(kind as any)) throw new Error(message);
  return b.toString('base64');
}

/**
 * Fiche du partenaire connecté : lecture, proposition de changements (validés ensuite par l'équipe, sur Discord ou
 * dans son logiciel), annulation. Une fiche jamais validée n'est visible nulle part.
 */
export async function mySheet(action: '' | 'save' | 'cancel' = '', sheet?: unknown, logoPath?: string, bannerPath?: string) {
  const body: Record<string, unknown> = { do: action };
  if (action === 'save') {
    body.sheet = sheetBody(sheet);
    if (logoPath) body.logo = await imageFile(logoPath, 300_000, ['png'], tr("Le logo doit être une image PNG de 300 Ko au plus."));
    if (bannerPath) body.banner = await imageFile(bannerPath, 1_500_000, ['png', 'jpeg', 'webp'], tr("La bannière doit être une image PNG, JPEG ou WebP de 1,5 Mo au plus."));
  }
  try {
    const r = await socialCall('partner', body);
    const sheetOf = (x: any) => (x ? { ...sheetBody(x), game: cleanGame(x.game) ?? null, links: cleanLinks(x) } : null);
    return {
      ...r,
      sheet: sheetOf(r.sheet) ?? sheetBody({}),
      draft: sheetOf(r.draft),
      published: !!r.published,
      note: typeof r.note === 'string' ? r.note.slice(0, 300) : '',
      site: typeof r.site === 'string' && /^https?:\/\/[0-9A-Za-z.:-]+$/.test(r.site) ? r.site : 'https://lithavomc.fr',
      logo: await partnerLogo(r.logo),
      banner: await partnerBanner(r.banner),
    };
  } catch (e: any) {
    const text: Record<string, string> = {
      no_sheet: tr("Votre fiche n’existe pas encore : réessayez dans un instant."),
      no_access: tr("Cet espace est réservé aux partenaires Lithavo."),
      invalid_sheet: tr("Vérifiez la fiche : nom de 2 à 40 caractères, adresse du serveur, description de 1 500 caractères au plus."),
      invalid_link: tr("Un lien n’est pas valable : il doit commencer par https:// et correspondre à son type (une invitation discord.gg pour Discord, par exemple)."),
      invalid_game: tr("Le jeu du bouton « Rejoindre » n’est pas valable : choisissez une version et un loader, ou retirez-le."),
      invalid_logo: tr("Le logo doit être une image PNG carrée, de 32 à 1024 pixels de côté."),
      invalid_banner: tr("La bannière doit être large (2 à 5 fois plus large que haute), de 600 à 3000 pixels de large, en PNG, JPEG ou WebP."),
    };
    throw text[e?.code] ? new Error(text[e.code]) : e;
  }
}

/** Signalements envoyés par le compte actif, et leur état (nouveau, vu, corrigé, rejeté). */
export async function myReports(): Promise<MyReport[]> {
  const r = await socialCall('reports', {});
  return (Array.isArray(r?.reports) ? r.reports : [])
    .filter((x: any) => Number.isInteger(x?.id))
    .slice(0, 20)
    .map((x: any) => ({
      id: x.id,
      created: Number(x.created) || 0,
      excerpt: typeof x.excerpt === 'string' ? x.excerpt.slice(0, 160) : '',
      status: [0, 1, 2, 3].includes(x.status) ? x.status : 0,
      statusAt: Number(x.statusAt) || 0,
    }));
}

const reading = new Map<string, Promise<RoleInfo>>();
/**
 * Rôle du compte actif. Relu sur l'API au plus toutes les dix minutes (ou tout de suite avec fresh), seulement si le
 * joueur a laissé le badge activé : c'est le même accord pour se faire reconnaître par l'API. Sans réponse, le dernier
 * rôle connu reste valable.
 */
/** Enregistre la réponse « me » de l'API pour un compte. */
export function rememberMe(id: string, r: Record<string, unknown>): RoleInfo {
  const role = ['admin', 'partner', 'beta'].includes(String(r.role)) ? (r.role as Role) : '';
  rememberRole(id, { role, partner: SLUG.test(String(r.partner)) ? String(r.partner) : '', redeemed: !!r.redeemed });
  return roleOf(id);
}

export async function myRole(fresh = false): Promise<RoleInfo> {
  const s = getSettings();
  const id = s.activeAccountId ?? '';
  const known = roleOf(id);
  if (!id || !badgeApi() || !s.badge || getAccount(id)?.type !== 'msa') return known;
  if (!fresh && known.at && Date.now() - known.at < 10 * 60_000) return known;
  let p = reading.get(id);
  if (!p) {
    p = (async () => {
      try {
        rememberMe(id, await socialCall('me', {}));
      } catch {
        // API injoignable, ancienne API, compte non prouvé : on garde ce qu'on savait
      }
      return roleOf(id);
    })().finally(() => reading.delete(id));
    reading.set(id, p);
  }
  return p;
}

/** Code partenaire : renvoie le bonus d'éclats à créditer et le nom du partenaire. */
export async function redeemCode(code: string): Promise<{ bonus: number; partner: string }> {
  const c = code.trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,16}$/.test(c)) throw new Error(tr("Un code partenaire fait de 3 à 16 lettres ou chiffres."));
  try {
    const r = await socialCall('redeem', { code: c });
    void myRole(true);
    return { bonus: Math.max(0, Math.min(10_000, Number(r.bonus) || 0)), partner: String(r.partner || '') };
  } catch (e: any) {
    const text: Record<string, string> = {
      unknown_code: tr("Ce code partenaire n’existe pas."),
      own_code: tr("C’est votre propre code partenaire."),
      already_redeemed: tr("Ce compte a déjà utilisé un code partenaire."),
    };
    throw text[e?.code] ? new Error(text[e.code]) : e;
  }
}

/** Ce qui accompagnera un signalement : le joueur le relit (et peut l'enlever) avant d'envoyer. */
/**
 * Jetons masqués : les anciennes versions du jeu écrivent « (Session ID is token:…) » dans leur journal ; le jeton
 * Minecraft ne doit aller qu'à Mojang.
 */
export function scrubSecrets(s: string): string {
  return s
    .replace(/token:[A-Za-z0-9._-]{8,}/g, 'token:••••••')
    .replace(/(--accessToken[\s=]+)\S+/g, '$1••••••')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g, '••••••')
    .replace(/((?:access|refresh)_?token["':=\s]+)[A-Za-z0-9._-]{12,}/gi, '$1••••••');
}

export async function reportDraft(instanceId?: string): Promise<{ version: string; system: string; log: string }> {
  const sys = getSystemInfo();
  const system = [`Lithavo ${sys.appVersion}`, `${sys.platform} ${sys.osRelease} ${sys.arch}`, `${sys.cpus} cœurs, ${Math.round(sys.totalMemMB / 1024)} Go`].join(' · ');
  let lines = instanceId ? getLogs(instanceId).map((l) => `[${l.level}] ${l.text}`) : [];
  const dir = instanceId ? path.join(P.instances, instanceId) : '';
  if (instanceId && !lines.length && path.dirname(dir) === path.resolve(P.instances) && path.basename(dir) === instanceId) {
    // partie d'avant le redémarrage du launcher : le journal écrit par le jeu
    const file = path.join(dir, '.minecraft', 'logs', 'latest.log');
    const h = await fsp.open(file, 'r').catch(() => null);
    if (h) {
      try {
        const { size } = await h.stat();
        const len = Math.min(size, 256 * 1024);
        const buf = Buffer.alloc(len);
        await h.read(buf, 0, len, size - len);
        lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean);
      } finally {
        await h.close();
      }
    }
  }
  // les 300 dernières lignes, sans le nom du dossier Windows de l'utilisateur (C:\Users\x, C:/Users/x, file:///…)
  const home = new RegExp(
    os
      .homedir()
      .split(/[\\/]+/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '(?: |%20)'))
      .join('[\\\\/]+'),
    'gi',
  );
  const log = lines
    .slice(-300)
    .map((l) => scrubSecrets(l.replace(home, '~')))
    .join('\n')
    .slice(-200_000);
  return { version: sys.appVersion, system, log };
}

/** Signalement de bug : exactement le texte et le journal que le joueur a relus. */
export async function sendReport(r: { text: string; log: string; version: string }) {
  const text = r.text.trim();
  if (text.length < 5) throw new Error(tr("Décrivez le problème en quelques mots."));
  try {
    await socialCall('report', { text: scrubSecrets(text).slice(0, 4000), log: scrubSecrets(r.log).slice(0, 262_144), version: r.version });
  } catch (e: any) {
    if (e?.code === 'too_many_reports') throw new Error(tr("Cinq signalements par jour au plus : réessayez demain."));
    if (e?.code === 'no_access') throw new Error(tr("Le signalement en un clic est réservé aux rôles Lithavo (bêta-testeurs, partenaires)."));
    throw e;
  }
}

// ------------------------------------------------------------------ visites anonymes

const VISITS = () => path.join(P.root, 'partenaires-vus.json');

/**
 * Compte une visite (au plus une par jour, par partenaire et par origine). Seul le jour local est gardé sur ce PC, pour
 * ne pas compter deux fois ; l'API ne reçoit ni pseudo ni identifiant.
 */
export async function countVisit(slug: string, via: 'game' | 'lithavo') {
  if (!badgeApi() || !SLUG.test(slug)) return;
  const day = new Date().toLocaleDateString('sv-SE');
  const seen = await readJson<Record<string, string>>(VISITS(), {});
  const k = `${slug}:${via}`;
  if (seen[k] === day) return;
  await apiCall('visit', { slug, via }, 0).catch(() => {});
  seen[k] = day;
  for (const [key, d] of Object.entries(seen)) if (d !== day) delete seen[key];
  await fsp.writeFile(VISITS(), JSON.stringify(seen)).catch(() => {});
}

/** Partie arrivée sur un serveur : visite « jeu » comptée si c'est celui d'un partenaire. */
export async function onGameServer(server: string) {
  const address = server.trim().toLowerCase();
  if (!address || !badgeApi()) return;
  const p = (await partners().catch(() => ({ partners: [] as Partner[] }))).partners.find((x) => {
    const a = x.address.toLowerCase();
    return a === address || a === `${address}:25565` || `${a}:25565` === address;
  });
  if (p) await countVisit(p.slug, 'game');
}
