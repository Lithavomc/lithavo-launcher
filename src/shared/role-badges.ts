// Badges de rôle : le logo Lithavo de 9 × 9 pixels (LOGO_PIXELS), recoloré pour les administrateurs (rubis), les
// partenaires (« L » doré) et les bêta-testeurs (vert). Mêmes teintes que les logos du logiciel d'administration.
import { LOGO_PIXEL_COLORS } from './logo';

export type Role = 'admin' | 'partner' | 'beta';

/** lettre envoyée par l'API (« roles » de l'action who) */
export const ROLE_LETTERS: Record<string, Role> = { a: 'admin', p: 'partner', b: 'beta' };

/**
 * Caractères de la police du badge : le logo ordinaire, puis un par rôle. Ils se suivent dans une seule image de
 * 36 × 9 pixels, dans cet ordre.
 */
export const BADGE_GLYPHS: Record<'member' | Role, string> = {
  member: '',
  admin: '',
  partner: '',
  beta: '',
};
/** Lettre d'un rôle, comme l'API l'envoie aux jeux (vide : pas de rôle). */
export const roleLetter = (r: Role | ''): string => (r === 'admin' ? 'a' : r === 'partner' ? 'p' : r === 'beta' ? 'b' : '');

export const BADGE_ORDER = ['member', 'admin', 'partner', 'beta'] as const;

/** facettes du logo (clair, côté, reflet, base) et éclat, comme LOGO_PIXEL_COLORS */
export const ROLE_PIXEL_COLORS: Record<Role, Record<string, string>> = {
  partner: { a: '#f8d684', b: '#c4852b', c: '#f8c462', d: '#975c17', g: '#ffffff' },
  beta: { a: '#8defcb', b: '#20a07c', c: '#6ae7b7', d: '#115d59', g: '#d8ff6b' },
  admin: { a: '#ffa2bf', b: '#c03973', c: '#ec7ca9', d: '#641b4d', g: '#ffc56b' },
};

export const badgeColors = (role: 'member' | Role) => (role === 'member' ? LOGO_PIXEL_COLORS : ROLE_PIXEL_COLORS[role]);

/** Nom affiché à côté du badge (infobulle de la liste des joueurs, page Amis) ; `tr` du processus appelant. */
export const roleName = (role: Role, tr: (fr: string) => string) =>
  role === 'admin' ? tr("Administrateur Lithavo") : role === 'partner' ? tr("Partenaire Lithavo") : tr("Bêta-testeur Lithavo");

/** Rôle du compte actif, tel que l'API l'a donné la dernière fois (gardé sur le PC). */
export interface RoleInfo {
  role: Role | '';
  /** fiche du partenaire, s'il en a une */
  partner: string;
  /** code partenaire déjà utilisé par ce compte */
  redeemed: boolean;
  /** dernière lecture sur l'API (0 : jamais) */
  at: number;
}

export const PARTNER_LINK_KINDS = ['site', 'discord', 'youtube', 'tiktok', 'twitch', 'x', 'instagram'] as const;
export type PartnerLinkKind = (typeof PARTNER_LINK_KINDS)[number];
export interface PartnerLink {
  kind: PartnerLinkKind;
  url: string;
}
/** Jeu que le bouton « Rejoindre » installe : version, loader et, au choix, un modpack Modrinth. */
export interface PartnerGame {
  version: string;
  loader: 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge';
  pack?: { project: string; version: string; title: string };
}
/** Adresse d'un lien, vérifiée selon son type (https, et le bon site pour Discord, YouTube…). */
export const PARTNER_LINK_RULES: Record<PartnerLinkKind, RegExp> = {
  site: /^https:\/\//,
  discord: /^https:\/\/(?:www\.)?(?:discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]{2,40}\/?$/,
  youtube: /^https:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//,
  tiktok: /^https:\/\/(?:www\.)?tiktok\.com\//,
  twitch: /^https:\/\/(?:www\.)?twitch\.tv\//,
  x: /^https:\/\/(?:www\.)?(?:x|twitter)\.com\//,
  instagram: /^https:\/\/(?:www\.)?instagram\.com\//,
};
export const PARTNER_URL = /^https:\/\/[0-9A-Za-z.-]{1,100}(?::\d{2,5})?(?:\/[^\s<>"'\\]{0,200})?$/;
export const partnerLinkOk = (l: PartnerLink) => PARTNER_URL.test(l.url) && PARTNER_LINK_RULES[l.kind]?.test(l.url) === true;

/** Serveur partenaire, tel que l'interface l'affiche (logo et bannière en data:, vides s'il n'y en a pas). */
export interface PartnerView {
  slug: string;
  name: string;
  address: string;
  version?: string;
  description?: string;
  links: PartnerLink[];
  game?: PartnerGame;
  code?: string;
  logo: string;
  banner: string;
}

export interface PartnerSheet {
  name: string;
  address: string;
  description: string;
  version: string;
  links: PartnerLink[];
  game: PartnerGame | null;
}

/** Espace du partenaire : sa fiche publiée, ses changements en attente et ses compteurs anonymes (30 jours). */
export interface PartnerSpace {
  slug: string;
  code: string;
  active: boolean;
  /** déjà validée une fois (sinon : fiche à remplir, invisible jusqu'à sa validation) */
  published: boolean;
  bonus: number;
  sheet: PartnerSheet;
  logo: string;
  banner: string;
  draft: PartnerSheet | null;
  draftAt: number;
  /** raison du dernier refus, vide sinon */
  note: string;
  /** adresse du site (page publique : site/partenaires/slug) */
  site: string;
  stats: { day: string; game: number; lithavo: number; codes: number }[];
}
