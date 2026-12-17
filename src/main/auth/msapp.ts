// Application Microsoft (Azure) utilisée pour la connexion des joueurs.
// Elle appartient à celui qui distribue Lithavo, pas aux joueurs : son ID est intégré au moment de la
// construction (lithavo.config.json › msClientId, ou variable LITHAVO_MS_CLIENT_ID), une seule fois pour tous.
// Ce n'est pas un secret : l'application est « cliente publique » (flux par code d'appareil, sans mot de passe
// ni clé). Un ID saisi dans les paramètres (usage avancé : tester sa propre application) remplace celui intégré.
import type { MsAppStatus } from '../../shared/types';
import { getSettings } from '../settings';
import { offlineAllowed } from './accounts';

declare const __LITHAVO_MS_CLIENT_ID__: string;
const BUILT_IN = typeof __LITHAVO_MS_CLIENT_ID__ === 'string' ? __LITHAVO_MS_CLIENT_ID__.trim() : '';

export function msClientId(): string {
  return getSettings().msClientId.trim() || (process.env.LITHAVO_MS_CLIENT_ID || '').trim() || BUILT_IN;
}

export function msAppStatus(): MsAppStatus {
  const override = getSettings().msClientId.trim() || (process.env.LITHAVO_MS_CLIENT_ID || '').trim();
  return { available: !!(override || BUILT_IN), builtIn: !!BUILT_IN, overridden: !!override, offlineAllowed: offlineAllowed() };
}
