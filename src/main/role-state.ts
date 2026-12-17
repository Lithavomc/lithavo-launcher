// Rôle Lithavo de chaque compte (administrateur, partenaire, bêta-testeur), tel que l'API l'a donné la dernière fois.
// Gardé sur ce PC pour que les objets réservés restent portés hors ligne ; relu sur l'API toutes les dix minutes au
// plus (roles.ts). Un rôle retiré par l'administrateur disparaît à la lecture suivante.
import fs from 'node:fs';
import path from 'node:path';
import type { RoleInfo } from '../shared/role-badges';
export type { RoleInfo };
import { getSettings } from './settings';
import { P, bus } from './util';

const NONE: RoleInfo = { role: '', partner: '', redeemed: false, at: 0 };
const FILE = () => path.join(P.root, 'roles.json');
let saved: Record<string, RoleInfo> | null = null;

function load(): Record<string, RoleInfo> {
  if (!saved) {
    try {
      const j = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
      saved = j && typeof j === 'object' ? j : {};
    } catch {
      saved = {};
    }
  }
  return saved!;
}

/** Rôle connu d'un compte (le compte actif par défaut). */
export function roleOf(accountId = getSettings().activeAccountId): RoleInfo {
  const r = accountId ? load()[accountId] : undefined;
  return r && ['admin', 'partner', 'beta', ''].includes(r.role) ? { ...NONE, ...r } : NONE;
}

/** Enregistre ce que l'API vient de dire ; prévient l'interface si le rôle a changé. */
export function rememberRole(accountId: string, info: Omit<RoleInfo, 'at'>) {
  const before = roleOf(accountId);
  const all = load();
  all[accountId] = { ...info, at: Date.now() };
  try {
    fs.writeFileSync(FILE(), JSON.stringify(all));
  } catch {
    // dossier en lecture seule : le rôle reste connu jusqu'à la fermeture
  }
  if (before.role !== info.role || before.partner !== info.partner || before.redeemed !== info.redeemed) bus.emit('role', roleOf(accountId));
}
