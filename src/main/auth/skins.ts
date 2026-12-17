// Skins et capes via l'API officielle Minecraft Services (compte Microsoft uniquement), et bibliothèque
// locale de skins (fichiers PNG gardés sur ce PC). Lithavo n'héberge ni ne partage aucun skin.
//   GET    /minecraft/profile                → skins et capes du compte
//   POST   /minecraft/profile/skins          → envoi d'un skin (multipart : variant + file)
//   DELETE /minecraft/profile/skins/active   → skin par défaut
//   PUT    /minecraft/profile/capes/active   → cape équipée ({ capeId })
//   DELETE /minecraft/profile/capes/active   → aucune cape
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { SkinLibraryEntry, SkinProfile, SkinVariant } from '../../shared/types';
import { P, errMsg, readJson, writeJson } from '../util';
import { USER_AGENT, request } from '../net';
import { createImage, decodePNG, encodePNG } from '../menu/png';
import { fileUrl } from '../instances';
import { getAccount, getLaunchAuth, invalidateMcToken, updateAccountProfile } from './accounts';

import { tr } from '../i18n';
/** Adresse de l'API ; remplaçable uniquement par un serveur local pour les tests automatisés. */
function apiBase() {
  const o = process.env.LITHAVO_MC_API;
  if (o && /^http:\/\/127\.0\.0\.1:\d+$/.test(o)) return o;
  return 'https://api.minecraftservices.com';
}

async function session(accountId: string) {
  const known = getAccount(accountId);
  if (!known) throw new Error(tr("Compte introuvable."));
  if (known.type !== 'msa') throw new Error(tr("Les skins et capes se changent avec un compte Microsoft : les profils hors-ligne utilisent le skin par défaut du jeu."));
  const { auth, account } = await getLaunchAuth(accountId);
  if (account.type !== 'msa') throw new Error(tr("Les skins et capes se changent avec un compte Microsoft : les profils hors-ligne utilisent le skin par défaut du jeu."));
  return { token: auth.accessToken, account };
}

function explain(status: number, body: string, action: string): Error {
  let detail = '';
  try {
    const j = JSON.parse(body);
    detail = j.errorMessage || j.error || j.details?.reason || '';
  } catch {
    /* texte brut */
  }
  if (status === 401) return Object.assign(new Error(tr("Session Minecraft refusée : réessayez (elle sera renouvelée) ; si l’erreur persiste, reconnectez le compte dans « Comptes ».")), { reauth: true });
  if (status === 429) return new Error(tr("Trop de changements rapprochés : Minecraft limite les modifications, réessayez dans une minute."));
  if (status === 400) return new Error(tr("{0} refusé par Minecraft{1}.", action, detail ? tr(" : {0}", detail) : tr(" : fichier ou valeur non valide")));
  if (status === 404) return new Error(tr("{0} impossible : élément introuvable sur le compte.", action));
  return new Error(tr("{0} impossible (HTTP {1}){2}.", action, status, detail ? tr(" : {0}", detail) : ''));
}

async function call(accountId: string, method: string, route: string, action: string, body?: { json?: unknown; form?: FormData }) {
  const { token } = await session(accountId);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT, Accept: 'application/json' };
  let payload: BodyInit | undefined;
  if (body?.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body.json);
  } else if (body?.form) payload = body.form;
  let res: Response;
  try {
    // fetch direct : un envoi multipart ne doit pas être rejoué automatiquement
    res = await fetch(`${apiBase()}${route}`, { method, headers, body: payload, signal: AbortSignal.timeout(30000) });
  } catch (e) {
    throw new Error(tr("{0} impossible : {1}", action, errMsg(e)));
  }
  const text = await res.text();
  if (res.status === 401) await invalidateMcToken(accountId);
  if (!res.ok) throw explain(res.status, text, action);
  const profile = text ? JSON.parse(text) : null;
  if (profile?.id) await updateAccountProfile(accountId, profile);
  return profile;
}

function toProfile(p: any): SkinProfile {
  const https = (u?: string) => u?.replace(/^http:/, 'https:');
  return {
    skins: (p?.skins || []).map((s: any) => ({ id: s.id, url: https(s.url), variant: s.variant === 'SLIM' ? 'slim' : 'classic', state: s.state, alias: s.alias })),
    capes: (p?.capes || []).map((c: any) => ({ id: c.id, url: https(c.url), alias: c.alias || tr("Cape"), state: c.state })),
  };
}

export async function getSkinProfile(accountId: string): Promise<SkinProfile> {
  const { token } = await session(accountId);
  const res = await request(`${apiBase()}/minecraft/profile`, { headers: { Authorization: `Bearer ${token}` }, retries: 1 });
  const text = await res.text();
  if (res.status === 401) await invalidateMcToken(accountId);
  if (!res.ok) throw explain(res.status, text, tr("Lecture du profil"));
  const p = JSON.parse(text);
  await updateAccountProfile(accountId, p);
  return toProfile(p);
}

// ------------------------------------------------------------------ vérification des fichiers

export interface SkinCheck {
  width: number;
  height: number;
  /** variante probable (bras de 3 pixels → slim) */
  variant: SkinVariant;
}

/** Skin Minecraft valide : PNG 64×64 (ou ancien format 64×32), 24 Ko au plus comme l'exige Minecraft. */
export function checkSkin(buf: Buffer): SkinCheck {
  if (buf.length > 24 * 1024) throw new Error(tr("Fichier trop lourd : un skin pèse au plus 24 Ko."));
  let img;
  try {
    img = decodePNG(buf);
  } catch {
    throw new Error(tr("Ce fichier n’est pas une image PNG lisible."));
  }
  if (img.width !== 64 || (img.height !== 64 && img.height !== 32)) throw new Error(tr("Taille {0}×{1} : un skin doit mesurer 64×64 (ou 64×32, ancien format).", img.width, img.height));
  // Bras slim : la colonne x=54..55 de la face avant du bras droit (y=20..31) est transparente.
  let slim = img.height === 64;
  if (slim) {
    for (let y = 20; y < 32 && slim; y++) for (const x of [54, 55]) if (img.data[(y * 64 + x) * 4 + 3] !== 0) slim = false;
  }
  return { width: img.width, height: img.height, variant: slim ? 'slim' : 'classic' };
}

export async function uploadSkin(accountId: string, file: string, variant: SkinVariant): Promise<SkinProfile> {
  const buf = await fsp.readFile(file);
  checkSkin(buf);
  const form = new FormData();
  form.append('variant', variant === 'slim' ? 'slim' : 'classic');
  form.append('file', new Blob([new Uint8Array(buf)], { type: 'image/png' }), 'skin.png');
  return toProfile(await call(accountId, 'POST', '/minecraft/profile/skins', tr("Changement de skin"), { form }));
}

export async function resetSkin(accountId: string): Promise<SkinProfile> {
  return toProfile(await call(accountId, 'DELETE', '/minecraft/profile/skins/active', tr("Retour au skin par défaut")));
}

export async function setCape(accountId: string, capeId: string | null): Promise<SkinProfile> {
  if (capeId) return toProfile(await call(accountId, 'PUT', '/minecraft/profile/capes/active', tr("Changement de cape"), { json: { capeId } }));
  return toProfile(await call(accountId, 'DELETE', '/minecraft/profile/capes/active', tr("Retrait de la cape")));
}

// ------------------------------------------------------------------ textures pour l'aperçu

/**
 * Prépare un skin pour l'aperçu, comme le fait le jeu : un ancien skin 64×32 est converti en 64×64
 * (bras et jambe gauches = miroirs des droits), et la couche de base est rendue opaque.
 */
export function normalizeSkin(buf: Buffer): Buffer {
  const src = decodePNG(buf);
  if (src.width !== 64 || (src.height !== 64 && src.height !== 32)) throw new Error(tr("Skin de taille inattendue."));
  const img = createImage(64, 64);
  src.data.copy(img.data, 0, 0, Math.min(src.data.length, img.data.length));
  const at = (x: number, y: number) => (y * 64 + x) * 4;
  if (src.height === 32) {
    const copy = (sx: number, sy: number, dx: number, dy: number, w: number, h: number) => {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) img.data.copy(img.data, at(sx + dx + w - 1 - x, sy + dy + y), at(sx + x, sy + y), at(sx + x, sy + y) + 4);
    };
    // mêmes copies (avec miroir horizontal) que le jeu pour les skins d'avant 1.8
    for (const [sx, sy, dx, dy, w, h] of [
      [4, 16, 16, 32, 4, 4], [8, 16, 16, 32, 4, 4], [0, 20, 24, 32, 4, 12], [4, 20, 16, 32, 4, 12], [8, 20, 8, 32, 4, 12], [12, 20, 16, 32, 4, 12],
      [44, 16, -8, 32, 4, 4], [48, 16, -8, 32, 4, 4], [40, 20, 0, 32, 4, 12], [44, 20, -8, 32, 4, 12], [48, 20, -16, 32, 4, 12], [52, 20, -8, 32, 4, 12],
    ])
      copy(sx, sy, dx, dy, w, h);
    // ancien format : un calque de tête entièrement opaque est ignoré par le jeu
    let opaque = true;
    for (let y = 0; y < 16 && opaque; y++) for (let x = 32; x < 64; x++) if (img.data[at(x, y) + 3] < 128) opaque = false;
    if (opaque) for (let y = 0; y < 16; y++) for (let x = 32; x < 64; x++) img.data[at(x, y) + 3] = 0;
  }
  for (const [x0, y0, x1, y1] of [[0, 0, 32, 16], [0, 16, 64, 32], [16, 48, 48, 64]])
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data[at(x, y) + 3] = 255;
  return encodePNG(img);
}

const TEXTURE_RE = /^https:\/\/textures\.minecraft\.net\/texture\/([0-9a-f]{16,128})$/;

function textureKey(url: string): string {
  const m = TEXTURE_RE.exec(url.replace(/^http:\/\//, 'https://'));
  if (!m) throw new Error(tr("Adresse de texture inattendue."));
  return m[1];
}

const texDir = () => path.join(P.cache, 'textures');

/** Fichier d'origine d'une texture officielle, téléchargé une fois puis gardé en cache. */
async function originalTexture(url: string): Promise<Buffer> {
  const key = textureKey(url);
  const file = path.join(texDir(), `${key}.png`);
  try {
    return await fsp.readFile(file);
  } catch {
    /* pas encore en cache */
  }
  const res = await request(`https://textures.minecraft.net/texture/${key}`, { retries: 2 });
  if (!res.ok) throw new Error(tr("Téléchargement de la texture impossible (HTTP {0}).", res.status));
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 512 * 1024) throw new Error(tr("Texture anormalement lourde."));
  decodePNG(buf);
  await fsp.mkdir(texDir(), { recursive: true });
  await fsp.writeFile(file, buf);
  return buf;
}

/** Texture officielle (skin ou cape) gardée en cache sur ce PC : l'aperçu fonctionne aussi hors connexion. */
export async function cachedTexture(url: string, kind: 'skin' | 'cape'): Promise<string> {
  const key = textureKey(url);
  const file = path.join(texDir(), kind === 'skin' ? `${key}-view.png` : `${key}.png`);
  try {
    await fsp.access(file);
    return fileUrl(file);
  } catch {
    /* pas encore prêt */
  }
  const buf = await originalTexture(url);
  if (kind === 'skin') await fsp.writeFile(file, normalizeSkin(buf));
  else {
    const img = decodePNG(buf);
    if (img.width < 64 || img.width !== img.height * 2) throw new Error(tr("Cape de taille inattendue."));
  }
  return fileUrl(file);
}

// ------------------------------------------------------------------ bibliothèque locale

const libDir = () => path.join(P.root, 'skins');
const libFile = () => path.join(libDir(), 'library.json');
const libPng = (id: string) => path.join(libDir(), `${id}.png`);
/** copie normalisée (64×64, base opaque) utilisée par l'aperçu */
const libView = (id: string) => path.join(libDir(), `${id}-view.png`);

async function readLib(): Promise<Omit<SkinLibraryEntry, 'url'>[]> {
  const j = await readJson<{ skins: Omit<SkinLibraryEntry, 'url'>[] }>(libFile(), { skins: [] });
  return Array.isArray(j.skins) ? j.skins.filter((s) => /^[0-9a-f]{12}$/.test(s?.id)) : [];
}

const withUrl = (s: Omit<SkinLibraryEntry, 'url'>): SkinLibraryEntry => ({ ...s, url: fileUrl(libView(s.id)) });

export async function listSkinLibrary(): Promise<SkinLibraryEntry[]> {
  const lib = await readLib();
  // aperçus manquants (dossier copié à la main…) régénérés depuis l'original
  for (const s of lib) {
    try {
      await fsp.access(libView(s.id));
    } catch {
      await fsp.writeFile(libView(s.id), normalizeSkin(await fsp.readFile(libPng(s.id)))).catch(() => {});
    }
  }
  return lib.map(withUrl);
}

async function addBuffer(buf: Buffer, name: string, variant?: SkinVariant, source?: string): Promise<SkinLibraryEntry> {
  const c = checkSkin(buf);
  const lib = await readLib();
  const hash = crypto.createHash('sha1').update(buf).digest('hex');
  const existing = lib.find((s) => s.hash === hash);
  if (existing) return withUrl(existing);
  const entry = { id: hash.slice(0, 12), name: name.trim().slice(0, 40) || tr("Skin"), variant: variant || c.variant, added: Date.now(), hash, legacy: c.height === 32 || undefined, source };
  await fsp.mkdir(libDir(), { recursive: true });
  await fsp.writeFile(libPng(entry.id), buf);
  await fsp.writeFile(libView(entry.id), normalizeSkin(buf));
  await writeJson(libFile(), { skins: [entry, ...lib] });
  return withUrl(entry);
}

export async function addSkinFile(file: string): Promise<SkinLibraryEntry> {
  return addBuffer(await fsp.readFile(file), path.basename(file, path.extname(file)));
}

/** Garde une copie du skin actuel du compte (pour pouvoir y revenir). */
export async function saveCurrentSkin(accountId: string): Promise<SkinLibraryEntry> {
  const p = await getSkinProfile(accountId);
  const active = p.skins.find((s) => s.state === 'ACTIVE') || p.skins[0];
  if (!active?.url) throw new Error(tr("Ce compte utilise le skin par défaut."));
  const account = getAccount(accountId);
  return addBuffer(await originalTexture(active.url), `${account?.username || tr("Skin")} (${new Date().toLocaleDateString('fr-FR')})`, active.variant, 'account');
}

export async function updateSkinEntry(id: string, patch: { name?: string; variant?: SkinVariant }) {
  const lib = await readLib();
  const e = lib.find((s) => s.id === id);
  if (!e) throw new Error(tr("Skin introuvable dans la bibliothèque."));
  if (patch.name !== undefined) e.name = patch.name.trim().slice(0, 40) || e.name;
  if (patch.variant === 'slim' || patch.variant === 'classic') e.variant = patch.variant;
  await writeJson(libFile(), { skins: lib });
  return withUrl(e);
}

/** Retire un skin de la bibliothèque (copies gardées par Lithavo ; le fichier d'origine choisi n'est pas touché). */
export async function removeSkinEntry(id: string) {
  const lib = await readLib();
  if (!lib.some((s) => s.id === id)) throw new Error(tr("Skin introuvable dans la bibliothèque."));
  await fsp.rm(libPng(id), { force: true });
  await fsp.rm(libView(id), { force: true });
  await writeJson(libFile(), { skins: lib.filter((s) => s.id !== id) });
}

// ------------------------------------------------------------------ skins par défaut du jeu

/** Les neuf personnages de Minecraft (depuis la 1.19.3), lus dans le jeu installé sur ce PC : rien n'est redistribué. */
const DEFAULT_SKINS = ['steve', 'alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'sunny', 'zuri'];
const defaultFile = (name: string, variant: SkinVariant) => path.join(texDir(), `default-${name}-${variant}.png`);

async function extractDefaultSkins(): Promise<boolean> {
  const versions = (await fsp.readdir(P.versions).catch(() => [] as string[]))
    .filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const v of versions) {
    const jar = path.join(P.versions, v, `${v}.jar`);
    if (!(await fsp.stat(jar).catch(() => null))) continue;
    try {
      const zip = new AdmZip(jar);
      const found = DEFAULT_SKINS.flatMap((name) =>
        (['classic', 'slim'] as const).flatMap((variant) => {
          const e = zip.getEntry(`assets/minecraft/textures/entity/player/${variant === 'slim' ? 'slim' : 'wide'}/${name}.png`);
          return e ? [{ name, variant, data: e.getData() }] : [];
        }),
      );
      if (found.length < DEFAULT_SKINS.length * 2) continue;
      await fsp.mkdir(texDir(), { recursive: true });
      for (const f of found) await fsp.writeFile(defaultFile(f.name, f.variant), f.data);
      return true;
    } catch (e) {
      console.error('[skins] lecture des skins par défaut', v, errMsg(e));
    }
  }
  return false;
}

/** Skins par défaut disponibles ; liste vide tant qu'aucune version récente du jeu n'est installée. */
export async function listDefaultSkins(): Promise<SkinLibraryEntry[]> {
  const ready = async () => (await Promise.all(DEFAULT_SKINS.flatMap((n) => [fsp.access(defaultFile(n, 'classic')), fsp.access(defaultFile(n, 'slim'))])).then(() => true, () => false));
  if (!(await ready()) && !(await extractDefaultSkins())) return [];
  return DEFAULT_SKINS.flatMap((name) =>
    (['classic', 'slim'] as const).map((variant) => ({ id: `default:${name}:${variant}`, name: name[0].toUpperCase() + name.slice(1), variant, added: 0, hash: '', source: 'default', url: fileUrl(defaultFile(name, variant)) })),
  );
}

export async function applyLibrarySkin(accountId: string, id: string): Promise<SkinProfile> {
  const d = /^default:([a-z]+):(classic|slim)$/.exec(id);
  if (d && DEFAULT_SKINS.includes(d[1])) return uploadSkin(accountId, defaultFile(d[1], d[2] as SkinVariant), d[2] as SkinVariant);
  const e = (await readLib()).find((s) => s.id === id);
  if (!e) throw new Error(tr("Skin introuvable dans la bibliothèque."));
  return uploadSkin(accountId, libPng(e.id), e.variant);
}
