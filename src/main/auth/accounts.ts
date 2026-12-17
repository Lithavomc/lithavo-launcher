import path from 'node:path';
import { app } from 'electron';
import crypto from 'node:crypto';
import type { Account, MsLoginStart } from '../../shared/types';
import { P, bus, errMsg, readJson, uuidFromOfflineName, writeJson } from '../util';
import { getSettings, setSettings } from '../settings';
import type { LaunchAuth } from '../core/launch';
import { minecraftLogin, pollDeviceCode, refreshMsToken, startDeviceCode } from './microsoft';
import { msClientId } from './msapp';

import { tr } from '../i18n';
interface Secret {
  /** clientId : application Microsoft qui a émis le jeton de renouvellement (il ne vaut que pour elle). */
  ms?: { accessToken: string; refreshToken: string; expiresAt: number; clientId?: string };
  mc?: { accessToken: string; expiresAt: number; xuid?: string };
}

interface Store {
  accounts: Account[];
  secrets: Record<string, string>;
}

/** Chiffrement fourni par Electron (DPAPI sous Windows). */
let cipher: { encrypt(s: string): Promise<string>; decrypt(s: string): Promise<string>; available: boolean } = {
  encrypt: async (s) => `plain:${Buffer.from(s).toString('base64')}`,
  decrypt: async (s) => Buffer.from(s.replace(/^plain:/, ''), 'base64').toString(),
  available: false,
};
export function setCipher(c: typeof cipher) {
  cipher = c;
}

const file = () => path.join(P.root, 'accounts.json');
let store: Store = { accounts: [], secrets: {} };

export async function loadAccounts() {
  store = await readJson<Store>(file(), { accounts: [], secrets: {} });
  store.accounts ||= [];
  store.secrets ||= {};
}

async function save() {
  await writeJson(file(), store);
  bus.emit('accounts', listAccounts());
}

export function listAccounts(): Account[] {
  return store.accounts.map((a) => ({ ...a }));
}

async function getSecret(id: string): Promise<Secret> {
  const enc = store.secrets[id];
  if (!enc) return {};
  try {
    return JSON.parse(await cipher.decrypt(enc));
  } catch {
    return {};
  }
}

async function setSecret(id: string, s: Secret) {
  store.secrets[id] = await cipher.encrypt(JSON.stringify(s));
}

/** Jeton de l'API Lithavo (amis et codes d'instance), chiffré comme les autres ; il ne donne accès à rien d'autre. */
export const socialToken = {
  async get(id: string): Promise<string> {
    const enc = store.secrets[`lithavo:${id}`];
    return enc ? cipher.decrypt(enc).catch(() => '') : '';
  },
  async set(id: string, token: string) {
    if (!store.accounts.some((a) => a.id === id)) return;
    store.secrets[`lithavo:${id}`] = await cipher.encrypt(token);
    await writeJson(file(), store);
  },
};

/**
 * Conditions d'utilisation de Minecraft : un launcher doit vérifier que le joueur possède le jeu avant de le laisser
 * jouer. Un profil hors-ligne n'est donc permis qu'une fois connecté un compte Microsoft qui possède Minecraft: Java
 * Edition (un compte « msa » n'est enregistré que si son profil Minecraft existe, voir minecraftLogin).
 * Exception réservée au développement : application non empaquetée ET variable LITHAVO_DEV_OFFLINE=1.
 */
export function offlineAllowed(): boolean {
  if (store.accounts.some((a) => a.type === 'msa')) return true;
  return !app?.isPackaged && process.env.LITHAVO_DEV_OFFLINE === '1';
}

export async function addOffline(username: string): Promise<Account> {
  if (!offlineAllowed()) throw new Error(tr("Les profils hors-ligne sont réservés aux possesseurs de Minecraft: Java Edition : connectez d’abord, dans « Comptes », un compte Microsoft qui possède le jeu."));
  const name = username.trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error(tr("Pseudo invalide : 3 à 16 caractères (lettres, chiffres, _)."));
  const uuid = uuidFromOfflineName(name);
  const existing = store.accounts.find((a) => a.type === 'offline' && a.username.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  const acc: Account = { id: crypto.randomUUID(), type: 'offline', username: name, uuid, addedAt: Date.now() };
  store.accounts.push(acc);
  await save();
  if (!getSettings().activeAccountId) await setSettings({ activeAccountId: acc.id });
  return acc;
}

export async function removeAccount(id: string) {
  store.accounts = store.accounts.filter((a) => a.id !== id);
  delete store.secrets[id];
  delete store.secrets[`lithavo:${id}`];
  await save();
  if (getSettings().activeAccountId === id) await setSettings({ activeAccountId: store.accounts[0]?.id });
}

export async function setActive(id: string) {
  if (!store.accounts.some((a) => a.id === id)) throw new Error(tr("Compte introuvable"));
  await setSettings({ activeAccountId: id });
}

function applyProfile(acc: Account, profile: any) {
  acc.username = profile.name;
  acc.uuid = profile.id;
  const skin = (profile.skins || []).find((s: any) => s.state === 'ACTIVE') || profile.skins?.[0];
  acc.skinUrl = skin?.url?.replace(/^http:/, 'https:');
  acc.skinVariant = skin?.variant === 'SLIM' ? 'slim' : 'classic';
  const cape = (profile.capes || []).find((c: any) => c.state === 'ACTIVE');
  acc.capeUrl = cape?.url?.replace(/^http:/, 'https:');
  acc.needsReauth = false;
}

/** Profil Minecraft relu après un changement de skin ou de cape (réponse de l'API officielle). */
export async function updateAccountProfile(id: string, profile: any) {
  const acc = store.accounts.find((a) => a.id === id);
  if (!acc || acc.type !== 'msa' || !profile?.id) return;
  if (profile.id !== acc.uuid) throw new Error(tr("Profil Minecraft inattendu pour ce compte."));
  applyProfile(acc, profile);
  await save();
}

/** Jeton Minecraft refusé par l'API (révoqué) : on l'oublie pour forcer un renouvellement au prochain appel. */
export async function invalidateMcToken(id: string) {
  const secret = await getSecret(id);
  if (!secret.mc) return;
  delete secret.mc;
  await setSecret(id, secret);
  await save();
}

export function getAccount(id: string): Account | undefined {
  const a = store.accounts.find((x) => x.id === id);
  return a && { ...a };
}

// ------------------------------------------------------------ connexion Microsoft

let pending: AbortController | null = null;

export async function startMicrosoftLogin(): Promise<MsLoginStart> {
  const clientId = msClientId();
  if (!clientId) throw new Error(tr("La connexion Microsoft n’est pas activée dans cette version de Lithavo."));
  pending?.abort();
  const ctrl = new AbortController();
  pending = ctrl;
  const dc = await startDeviceCode(clientId);
  (async () => {
    try {
      const ms = await pollDeviceCode(clientId, dc.device_code, dc.interval, dc.expires_in, ctrl.signal);
      bus.emit('ms-login', { status: 'progress', message: tr("Connexion à Xbox Live et Minecraft…") });
      const mc = await minecraftLogin(ms.accessToken);
      let acc = store.accounts.find((a) => a.type === 'msa' && a.uuid === mc.profile.id);
      // compte déjà connecté : le navigateur a réutilisé la même session Microsoft (l'interface l'explique)
      const known = !!acc && !acc.needsReauth;
      if (!acc) {
        acc = { id: crypto.randomUUID(), type: 'msa', username: mc.profile.name, uuid: mc.profile.id, addedAt: Date.now() };
        store.accounts.push(acc);
      }
      applyProfile(acc, mc.profile);
      await setSecret(acc.id, { ms: { ...ms, clientId }, mc: { accessToken: mc.accessToken, expiresAt: mc.expiresAt, xuid: mc.xuid } });
      await save();
      await setSettings({ activeAccountId: acc.id });
      bus.emit('ms-login', { status: 'success', account: acc, known });
    } catch (e) {
      if (!ctrl.signal.aborted) bus.emit('ms-login', { status: 'error', message: errMsg(e) });
    } finally {
      if (pending === ctrl) pending = null;
    }
  })();
  return { userCode: dc.user_code, verificationUri: dc.verification_uri, expiresIn: dc.expires_in, message: dc.message };
}

export function cancelMicrosoftLogin() {
  pending?.abort();
  pending = null;
}

/** Renvoie des identifiants valides pour lancer le jeu (renouvelle les jetons si besoin). */
export async function getLaunchAuth(accountId?: string): Promise<{ auth: LaunchAuth; account: Account }> {
  const id = accountId || getSettings().activeAccountId;
  const acc = store.accounts.find((a) => a.id === id) || store.accounts[0];
  if (!acc) throw new Error(tr("Aucun compte : connectez dans « Comptes » le compte Microsoft qui possède Minecraft: Java Edition."));
  if (acc.type === 'offline') {
    if (!offlineAllowed()) throw new Error(tr("Les profils hors-ligne sont réservés aux possesseurs de Minecraft: Java Edition : connectez d’abord, dans « Comptes », un compte Microsoft qui possède le jeu."));
    return { account: acc, auth: { name: acc.username, uuid: acc.uuid, accessToken: '0', userType: 'legacy' } };
  }
  const secret = await getSecret(acc.id);
  if (secret.mc && secret.mc.expiresAt - Date.now() > 10 * 60 * 1000) {
    return { account: acc, auth: { name: acc.username, uuid: acc.uuid, accessToken: secret.mc.accessToken, userType: 'msa', xuid: secret.mc.xuid } };
  }
  const clientId = secret.ms?.clientId || msClientId();
  if (!secret.ms?.refreshToken || !clientId) {
    acc.needsReauth = true;
    await save();
    throw new Error(tr("La session de {0} a expiré : reconnectez le compte dans « Comptes ».", acc.username));
  }
  try {
    const ms = await refreshMsToken(clientId, secret.ms.refreshToken);
    const mc = await minecraftLogin(ms.accessToken);
    applyProfile(acc, mc.profile);
    await setSecret(acc.id, { ms: { ...ms, clientId }, mc: { accessToken: mc.accessToken, expiresAt: mc.expiresAt, xuid: mc.xuid } });
    await save();
    return { account: acc, auth: { name: acc.username, uuid: acc.uuid, accessToken: mc.accessToken, userType: 'msa', xuid: mc.xuid } };
  } catch (e) {
    if ((e as any).reauth) {
      acc.needsReauth = true;
      await save();
    }
    throw e;
  }
}

export async function refreshAccount(id: string) {
  const { account } = await getLaunchAuth(id);
  return account;
}

export function encryptionAvailable() {
  return cipher.available;
}
