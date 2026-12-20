// Bêta fermée : une version « x.y.z-beta.N » ne s'utilise qu'avec un compte Microsoft auquel l'équipe Lithavo a donné
// un rôle (bêta-testeur, partenaire ou administrateur). L'accès est relu sur l'API ; sans réseau, un accès vérifié
// il y a moins de sept jours reste valable. Le lancement d'une partie est refusé aussi par le processus principal.
import type { BetaAccess } from '../shared/types';
import { isBeta } from '../shared/version';
import { getAccount } from './auth/accounts';
import { badgeApi } from './badge';
import { socialCall } from './friends';
import { APP_VERSION } from './net';
import { roleOf } from './role-state';
import { rememberMe } from './roles';
import { getSettings } from './settings';
import { tr } from './i18n';

export const BETA_BUILD = isBeta(APP_VERSION);
/** La bêta fermée ne concerne que les versions construites avec une API (celles de Lithavo). */
const gated = () => BETA_BUILD && !!badgeApi();
const GRACE = 7 * 86400_000;
const FRESH = 10 * 60_000;

export async function betaAccess(fresh = false): Promise<BetaAccess> {
  if (!gated()) return { state: 'open' };
  const id = getSettings().activeAccountId ?? '';
  const acc = id ? getAccount(id) : undefined;
  if (!acc || acc.type !== 'msa') return { state: 'signin' };
  const known = roleOf(id);
  if (!fresh && known.role && Date.now() - known.at < FRESH) return { state: 'open', name: acc.username };
  try {
    const r = rememberMe(id, await socialCall('me', {}, acc));
    return r.role ? { state: 'open', name: acc.username } : { state: 'denied', name: acc.username };
  } catch {
    return known.role && Date.now() - known.at < GRACE ? { state: 'open', name: acc.username } : { state: 'offline', name: acc.username };
  }
}

/** Sans appel réseau : la bêta est-elle ouverte pour le compte actif ? (lancement d'une partie) */
export function assertBetaOpen() {
  if (!gated()) return;
  const id = getSettings().activeAccountId ?? '';
  const r = roleOf(id);
  if (getAccount(id)?.type !== 'msa' || !r.role || Date.now() - r.at > GRACE) {
    throw new Error(tr("Cette version bêta est réservée aux comptes inscrits par l’équipe Lithavo."));
  }
}
