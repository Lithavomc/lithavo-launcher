// Serveurs des partenaires Lithavo en tête de la liste Multijoueur (servers.dat) de chaque instance.
// Règles choisies par l'utilisateur : un serveur partenaire est ajouté une seule fois ; si le joueur le supprime dans
// le jeu, il ne revient pas. Un réglage les retire tous. Rien n'est envoyé : la liste vient de direct/partenaires.json.
import type { Compound, Tag } from './nbt';
import { str } from './nbt';

export interface PartnerServer {
  slug: string;
  name: string;
  address: string;
}

/**
 * Mémoire par instance (adresses en minuscules) : serveurs ajoutés par Lithavo (adresse → nom donné), serveurs
 * partenaires que le joueur avait déjà (jamais retirés par Lithavo), et serveurs supprimés par le joueur.
 */
export interface PartnerMemo {
  added: Record<string, string>;
  mine: string[];
  removed: string[];
}

export const emptyMemo = (): PartnerMemo => ({ added: {}, mine: [], removed: [] });

const key = (address: string | undefined) => (address ?? '').trim().toLowerCase();
const snapshot = (list: Compound[]) => list.map((c) => `${str(c, 'ip') ?? ''}\n${str(c, 'name') ?? ''}`).join('\0');

/**
 * Nouvelle liste de serveurs et nouvelle mémoire. `label` donne le nom affiché d'un partenaire (« Aventure MC ·
 * partenaire »). Les serveurs du joueur gardent leur ordre, après ceux des partenaires.
 */
export function mergePartnerServers(list: Compound[], partners: PartnerServer[], memo: PartnerMemo, o: { enabled: boolean; label: (p: PartnerServer) => string }) {
  const before = snapshot(list);
  const next: PartnerMemo = { added: { ...memo.added }, mine: [...memo.mine], removed: [...memo.removed] };
  const present = new Set(list.map((c) => key(str(c, 'ip'))));
  // entrée encore telle que Lithavo l'a ajoutée (même adresse, même nom)
  const ours = (c: Compound) => {
    const address = key(str(c, 'ip'));
    return address in next.added && str(c, 'name') === next.added[address];
  };

  // 1. partenaires supprimés dans le jeu par le joueur : ils ne reviendront pas
  for (const address of [...Object.keys(next.added), ...next.mine]) {
    if (present.has(address)) continue;
    delete next.added[address];
    next.mine = next.mine.filter((a) => a !== address);
    if (!next.removed.includes(address)) next.removed.push(address);
  }

  const wanted = o.enabled ? partners.filter((p) => key(p.address) && !next.removed.includes(key(p.address))) : [];
  const wantedKeys = new Set(wanted.map((p) => key(p.address)));

  // 2. partenaire retiré de la liste, ou réglage désactivé : l'entrée ajoutée par Lithavo part, si elle est restée
  // telle quelle ; un serveur que le joueur avait déjà reste à sa place
  const kept = list.filter((c) => {
    const address = key(str(c, 'ip'));
    if (!(address in next.added) || wantedKeys.has(address)) return true;
    const stay = !ours(c);
    delete next.added[address];
    return stay;
  });

  // 3. en tête, dans l'ordre des partenaires ; une entrée existante est déplacée, pas dupliquée
  const top: Compound[] = [];
  for (const p of wanted) {
    const address = key(p.address);
    const i = kept.findIndex((c) => key(str(c, 'ip')) === address);
    if (i >= 0) {
      const [c] = kept.splice(i, 1);
      if (ours(c)) {
        // nom suivant la langue du launcher
        const name = o.label(p);
        c.set('name', { t: 8, v: name } as Tag);
        next.added[address] = name;
      } else if (!(address in next.added) && !next.mine.includes(address)) next.mine.push(address);
      top.push(c);
    } else {
      const name = o.label(p);
      const c: Compound = new Map();
      c.set('name', { t: 8, v: name } as Tag);
      c.set('ip', { t: 8, v: p.address.trim() } as Tag);
      top.push(c);
      next.added[address] = name;
    }
  }
  const out = [...top, ...kept];
  return { list: out, memo: next, changed: snapshot(out) !== before };
}
