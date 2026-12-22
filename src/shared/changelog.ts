// Nouveautés de chaque version, affichées une fois après une mise à jour (et à la demande dans Paramètres › À propos).
// Ajouter une entrée en tête à chaque version publiée ; une version sans entrée n'ouvre aucune fenêtre.
// `tr` est la fonction de traduction du processus appelant (les textes restent des littéraux pour i18n-check).

import { compareVersions } from './version';

export type NewsIcon = 'friends' | 'shirt' | 'trophy' | 'share' | 'shield' | 'sparkles' | 'wrench' | 'handshake';
export interface ReleaseNote {
  icon: NewsIcon;
  title: string;
  text: string;
  /** page ouverte par « Voir » */
  link?: 'friends' | 'challenges' | 'wardrobe' | 'instances' | 'sharing' | 'partners';
}
export interface Release {
  version: string;
  /** AAAA-MM-JJ */
  date: string;
  notes: ReleaseNote[];
}

export const releases = (tr: (fr: string) => string): Release[] => [
  {
    version: '1.0.0-beta.5',
    date: '2026-12-22',
    notes: [
      { icon: 'wrench', title: tr("Un mod incompatible se répare en un clic"), text: tr("Quand Lithavo signale un mod qui ne marche pas, il cherche aussi une version compatible, ou le désactive. Si le jeu est ouvert, la réparation attend sa fermeture.") },
      { icon: 'shield', title: tr("Annuler une mise à jour de mods"), text: tr("Les anciennes versions sont gardées pour les 3 derniers changements : le bouton « Versions précédentes » de l’onglet Contenu les remet.") },
      { icon: 'sparkles', title: tr("Vos captures dans le launcher"), text: tr("Chaque instance a un onglet Captures pour voir, copier et supprimer vos images sans lancer le jeu."), link: 'instances' },
    ],
  },
  {
    version: '1.0.0-beta.4',
    date: '2026-12-20',
    notes: [
      { icon: 'wrench', title: tr("Mods incompatibles signalés"), text: tr("Quand un mod n’arrive pas à modifier le jeu ou un autre mod pendant la partie, Lithavo vous dit lequel et avec quel mod, au lieu de laisser une fonction sans effet et sans explication.") },
      { icon: 'shield', title: tr("Confidentialité dès l’installation"), text: tr("L’installateur résume ce que Lithavo envoie sur Internet et vous laisse couper le badge et le statut Discord avant le premier démarrage.") },
      { icon: 'share', title: tr("Code source public"), text: tr("Le code du launcher est maintenant public, sous licence GPL-3.0, sur GitHub : chacun peut vérifier ce qu’il fait.") },
    ],
  },
  {
    version: '1.0.0-beta.3',
    date: '2026-12-18',
    notes: [
      { icon: 'sparkles', title: tr("Lithavo passe à Rust"), text: tr("Le launcher a été réécrit en Rust : son installateur pèse 8 Mo au lieu de 120 Mo. Vos instances, comptes, cosmétiques et réglages sont repris tels quels.") },
      { icon: 'wrench', title: tr("Raccourcis repris"), text: tr("Les raccourcis du bureau, du menu Démarrer et de la barre des tâches qui menaient à l’ancienne version ouvrent maintenant la nouvelle.") },
    ],
  },
  {
    version: '1.0.0-beta.1',
    date: '2026-12-17',
    notes: [
      { icon: 'shield', title: tr("Bêta fermée"), text: tr("Cette version est réservée aux bêta-testeurs et aux partenaires. Un problème ? Le bouton « Signaler un bug » l’envoie à l’équipe en un clic.") },
      { icon: 'handshake', title: tr("Serveurs partenaires"), text: tr("Des serveurs choisis par l’équipe Lithavo, en tête de votre liste Multijoueur. Avec le code d’un partenaire, 500 éclats offerts une fois."), link: 'partners' },
      { icon: 'friends', title: tr("Liste d’amis"), text: tr("Ajoutez un pseudo, l’autre accepte : vous voyez qui joue et sur quel serveur, et vous le rejoignez en un clic. Chacun choisit ce qu’il montre."), link: 'friends' },
      { icon: 'shirt', title: tr("Tenues visibles entre joueurs Lithavo"), text: tr("Les joueurs Lithavo que vous croisez voient vos cosmétiques, et vous voyez les leurs."), link: 'sharing' },
      { icon: 'sparkles', title: tr("Émotes visibles entre joueurs Lithavo"), text: tr("Vos émotes apparaissent chez les autres en une à trois secondes."), link: 'sharing' },
      { icon: 'trophy', title: tr("Défis de la semaine"), text: tr("De nouveaux défis chaque lundi, pour gagner plus d’éclats en jouant."), link: 'challenges' },
      { icon: 'share', title: tr("Une instance, un code"), text: tr("Partagez la liste de vos mods avec un code de huit caractères : votre ami installe les mêmes en un clic."), link: 'instances' },
    ],
  },
];

export { compareVersions };

/**
 * Versions à présenter : toutes celles parues après la dernière vue, jusqu'à la version actuelle. Si la dernière
 * version vue est inconnue (mise à jour depuis une version qui ne l'enregistrait pas), seulement la version actuelle.
 */
export function unseenReleases(list: Release[], seen: string, current: string): Release[] {
  // version vue plus récente que l'actuelle (numérotation reprise à 1.0) : comme une version inconnue
  if (seen && compareVersions(seen, current) > 0) seen = '';
  return list.filter((r) => compareVersions(r.version, current) <= 0 && (seen ? compareVersions(r.version, seen) > 0 : r.version === current));
}
