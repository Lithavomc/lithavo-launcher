// Authentification Microsoft officielle (OAuth 2.0 « device code » de la plateforme d'identité Microsoft),
// puis Xbox Live -> XSTS -> Minecraft Services. Le mot de passe n'est jamais saisi dans le launcher :
// l'utilisateur se connecte sur la page officielle de Microsoft.
import { request } from '../net';
import { sleep } from '../util';

import { tr } from '../i18n';
const AUTHORITY = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const SCOPE = 'XboxLive.signin offline_access';

export interface MsTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface McSession {
  accessToken: string;
  expiresAt: number;
  xuid?: string;
  profile: { id: string; name: string; skins?: any[]; capes?: any[] };
}

async function form<T = any>(url: string, data: Record<string, string>): Promise<{ ok: boolean; status: number; json: T }> {
  const res = await request(url, { method: 'POST', form: data, retries: 2 });
  const json = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, json };
}

export async function startDeviceCode(clientId: string) {
  const r = await form<any>(`${AUTHORITY}/devicecode`, { client_id: clientId, scope: SCOPE });
  if (!r.ok) {
    const desc: string = r.json?.error_description || r.json?.error || tr("HTTP {0}", r.status);
    if (/AADSTS700016|application.*not found/i.test(desc)) throw new Error(tr("Microsoft ne trouve pas l’application de connexion de Lithavo pour les comptes personnels (AADSTS700016). Son inscription Azure doit accepter les « Comptes Microsoft personnels » ; sinon, l’ID d’application est erroné ou l’application a été supprimée."));
    if (/AADSTS7000218|client_assertion|public client/i.test(desc))
      throw new Error(tr("L’application Microsoft de Lithavo refuse la connexion par code : activez « Autoriser les flux de clients publics » dans son inscription Azure."));
    throw new Error(tr("Microsoft a refusé la demande : {0}", desc.split('\n')[0]));
  }
  return r.json as { device_code: string; user_code: string; verification_uri: string; expires_in: number; interval: number; message: string };
}

export async function pollDeviceCode(clientId: string, deviceCode: string, interval: number, expiresIn: number, signal: AbortSignal): Promise<MsTokens> {
  const deadline = Date.now() + expiresIn * 1000;
  let wait = Math.max(interval, 2) * 1000;
  while (Date.now() < deadline) {
    await sleep(wait);
    if (signal.aborted) throw new Error(tr("Connexion annulée"));
    const r = await form<any>(`${AUTHORITY}/token`, {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      client_id: clientId,
      device_code: deviceCode,
    });
    if (r.ok) {
      return { accessToken: r.json.access_token, refreshToken: r.json.refresh_token, expiresAt: Date.now() + r.json.expires_in * 1000 };
    }
    const err = r.json?.error;
    if (err === 'authorization_pending') continue;
    if (err === 'slow_down') {
      wait += 5000;
      continue;
    }
    if (err === 'authorization_declined') throw new Error(tr("Connexion refusée sur la page Microsoft."));
    if (err === 'expired_token') throw new Error(tr("Le code a expiré. Recommencez la connexion."));
    throw new Error(tr("Erreur Microsoft : {0}", r.json?.error_description || err || r.status));
  }
  throw new Error(tr("Le code a expiré. Recommencez la connexion."));
}

export async function refreshMsToken(clientId: string, refreshToken: string): Promise<MsTokens> {
  const r = await form<any>(`${AUTHORITY}/token`, {
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: refreshToken,
    scope: SCOPE,
  });
  if (!r.ok) {
    const e = new Error(tr("Session Microsoft expirée, reconnectez-vous ({0}).", r.json?.error || r.status));
    (e as any).reauth = true;
    throw e;
  }
  return { accessToken: r.json.access_token, refreshToken: r.json.refresh_token || refreshToken, expiresAt: Date.now() + r.json.expires_in * 1000 };
}

const XERR = (): Record<string, string> => ({
  '2148916233': tr("Ce compte Microsoft n'a pas de profil Xbox. Connectez-vous une fois sur xbox.com ou minecraft.net pour le créer."),
  '2148916235': tr("Xbox Live n'est pas disponible dans le pays de ce compte."),
  '2148916236': tr("Ce compte nécessite une vérification d'âge (Corée du Sud) sur xbox.com."),
  '2148916237': tr("Ce compte nécessite une vérification d'âge (Corée du Sud) sur xbox.com."),
  '2148916238': tr("Compte enfant : il doit être ajouté à une famille Microsoft par un adulte."),
});

async function jsonPost(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await request(url, { method: 'POST', body, headers: { Accept: 'application/json', ...headers }, retries: 2 });
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, json };
}

export async function minecraftLogin(msAccessToken: string): Promise<McSession> {
  // 1) Xbox Live
  const xbl = await jsonPost('https://user.auth.xboxlive.com/user/authenticate', {
    Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${msAccessToken}` },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT',
  });
  if (!xbl.ok) throw new Error(tr("Authentification Xbox Live refusée (HTTP {0}).", xbl.status));
  const uhs: string = xbl.json.DisplayClaims?.xui?.[0]?.uhs;

  // 2) XSTS pour Minecraft Services
  const xsts = await jsonPost('https://xsts.auth.xboxlive.com/xsts/authorize', {
    Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.json.Token] },
    RelyingParty: 'rp://api.minecraftservices.com/',
    TokenType: 'JWT',
  });
  if (!xsts.ok) {
    const code = String(xsts.json?.XErr || '');
    throw new Error(XERR()[code] || tr("Autorisation Xbox refusée (HTTP {0}{1}).", xsts.status, code ? tr(", XErr {0}", code) : ''));
  }
  // XUID pour la télémétrie du jeu (facultatif)
  const xstsXbox = await jsonPost('https://xsts.auth.xboxlive.com/xsts/authorize', {
    Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.json.Token] },
    RelyingParty: 'http://xboxlive.com',
    TokenType: 'JWT',
  }).catch(() => null);
  const xuid: string | undefined = xstsXbox?.json?.DisplayClaims?.xui?.[0]?.xid;

  // 3) Minecraft
  const mc = await jsonPost('https://api.minecraftservices.com/authentication/login_with_xbox', {
    identityToken: `XBL3.0 x=${uhs};${xsts.json.Token}`,
  });
  if (!mc.ok) {
    const msg = JSON.stringify(mc.json);
    if (mc.status === 403 && /Invalid app registration/i.test(msg)) {
      throw new Error(
        tr("Microsoft a accepté votre connexion, mais l’application de Lithavo n’est pas encore autorisée par Microsoft à utiliser l’API Minecraft (« Invalid app registration »). ") +
          tr("Cela ne dépend pas de votre compte : l’éditeur de Lithavo doit faire valider son application (https://aka.ms/mce-reviewappid)."),
      );
    }
    throw new Error(tr("Connexion à Minecraft refusée (HTTP {0}).", mc.status));
  }
  const accessToken: string = mc.json.access_token;
  const expiresAt = Date.now() + (mc.json.expires_in || 86400) * 1000;

  // 4) Profil (absent si le compte ne possède pas Minecraft Java)
  const pr = await request('https://api.minecraftservices.com/minecraft/profile', { headers: { Authorization: `Bearer ${accessToken}` } });
  if (pr.status === 404) throw new Error(tr("Ce compte Microsoft ne possède pas Minecraft: Java Edition (ou n'a pas encore créé de pseudo)."));
  if (!pr.ok) throw new Error(tr("Impossible de lire le profil Minecraft (HTTP {0}).", pr.status));
  const profile = await pr.json();
  return { accessToken, expiresAt, xuid, profile };
}
