// Bouton « Rejoindre » d'un serveur partenaire : l'instance qui correspond à sa fiche (version de Minecraft, loader et,
// s'il y en a un, modpack Modrinth) est retrouvée, ou créée la première fois ; l'interface la lance ensuite sur
// l'adresse du serveur. La fiche est relue depuis la liste publique vérifiée, jamais prise de l'interface.
import type { PartnerGame } from '../shared/role-badges';
import type { InstanceView } from '../shared/types';
import { allConfigs, createInstance, getInstance, updateInstance } from './instances';
import { installModrinthPack } from './content/modpack';
import { partners, type Partner } from './roles';
import { tr } from './i18n';

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** Ce qui distingue deux préparations : une fiche qui change de version ou de modpack donne une autre instance. */
const keyOf = (g: PartnerGame) => [g.version, g.loader, g.pack?.project ?? '', g.pack?.version ?? ''].join('|');

async function partnerOf(slug: string): Promise<Partner> {
  if (!SLUG.test(slug)) throw new Error(tr("Lien de serveur partenaire invalide."));
  const p = (await partners()).partners.find((x) => x.slug === slug);
  if (!p) throw new Error(tr("Ce serveur ne fait pas (ou plus) partie des partenaires Lithavo."));
  return p;
}

/** Instance déjà préparée pour la fiche actuelle d'un partenaire, et ancienne instance s'il a changé de version. */
export async function joinState(slug: string): Promise<{ ready: InstanceView | null; previous: InstanceView | null }> {
  const p = await partnerOf(slug);
  const mine = allConfigs().filter((c) => c.partner?.slug === slug);
  const ready = p.game ? mine.find((c) => c.partner!.key === keyOf(p.game!)) : undefined;
  const previous = ready ? undefined : mine.sort((a, b) => (b.lastPlayed || b.created) - (a.lastPlayed || a.created))[0];
  return { ready: ready ? await getInstance(ready.id) : null, previous: previous ? await getInstance(previous.id) : null };
}

const preparing = new Map<string, Promise<InstanceView>>();

/** Instance prête pour le serveur : retrouvée, ou créée (et le modpack installé) ; un double clic ne crée rien de plus. */
export function prepareJoin(slug: string): Promise<InstanceView> {
  let job = preparing.get(slug);
  if (!job) {
    job = (async () => {
      const p = await partnerOf(slug);
      if (!p.game) throw new Error(tr("Ce serveur n’a pas indiqué sa version : choisissez une de vos instances."));
      const { ready } = await joinState(slug);
      if (ready) return ready;
      const g = p.game;
      const inst = g.pack
        ? await installModrinthPack(g.pack.project, g.pack.version, p.name)
        : await createInstance({ name: p.name, gameVersion: g.version, loader: g.loader });
      return updateInstance(inst.id, { partner: { slug, key: keyOf(g) } });
    })().finally(() => preparing.delete(slug));
    preparing.set(slug, job);
  }
  return job;
}

// Lien « lithavomc://rejoindre/<serveur> » (bouton Rejoindre du site) : le launcher s'ouvre sur la page Partenaires,
// fenêtre de choix ouverte ; rien n'est lancé sans un clic du joueur.
const JOIN_LINK = /^lithavomc:\/\/rejoindre\/([a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)\/?$/i;
let pendingJoin = '';

/** Lit un argument de la ligne de commande ; vrai si c'était un lien Rejoindre. */
export function readJoinLink(arg: string): boolean {
  const m = JOIN_LINK.exec(arg.trim());
  if (m) pendingJoin = m[1].toLowerCase();
  return !!m;
}

/** Serveur demandé par le dernier lien, une seule fois. */
export function takePendingJoin(): string {
  const slug = pendingJoin;
  pendingJoin = '';
  return slug;
}
