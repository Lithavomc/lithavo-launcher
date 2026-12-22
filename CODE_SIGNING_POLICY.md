# Code signing policy / Politique de signature du code

> État : **demande envoyée le 20 décembre 2026, en attente de réponse**. Les installateurs de Lithavo ne sont pas encore signés. Cette page sera complétée
> quand SignPath Foundation aura accepté le projet.
>
> Status: **application sent on 20 December 2026, awaiting an answer**. Lithavo installers are not signed yet. This page will be completed once
> SignPath Foundation has accepted the project.

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

## Ce qui est signé / What gets signed

Seuls les installateurs Windows construits par GitHub Actions à partir de ce dépôt public
(`.github/workflows/construction.yml`) sont envoyés à la signature. Aucun fichier construit sur un PC personnel n'est
signé.

Only the Windows installers built by GitHub Actions from this public repository (`.github/workflows/construction.yml`)
are submitted for signing. No file built on a personal computer is signed.

## Équipe / Team

| Rôle / Role | Membres / Members |
|---|---|
| Auteurs / Authors (committers) | [membres de l'organisation Lithavomc](https://github.com/orgs/Lithavomc/people) |
| Relecteurs / Reviewers | les mêmes : toute contribution externe (pull request) est relue par un membre avant d'être fusionnée |
| Approbateurs / Approvers | [propriétaires de l'organisation Lithavomc](https://github.com/orgs/Lithavomc/people?query=role%3Aowner) |

Chaque version signée est approuvée à la main par un approbateur. Tous les membres utilisent l'authentification à deux
facteurs sur GitHub et sur SignPath.

Every signed release is approved manually by an approver. All members use multi-factor authentication on GitHub and
SignPath.

## Confidentialité / Privacy

Lithavo contacte les services nécessaires à ce que fait l'utilisateur (Mojang et Microsoft, Modrinth, CurseForge) et,
pour ses fonctions en ligne facultatives (badge et tenue visibles entre joueurs, amis, codes d'instance, partenaires),
le service de Lithavo. Tout est décrit dans la politique de confidentialité :
<https://lithavomc.fr/confidentialite>.

Pendant l'installation, avant le premier démarrage du launcher, une page « Confidentialité » résume ces envois, donne le
lien vers la politique et propose de couper les deux fonctions actives par défaut : le badge Lithavo (pseudo, tenue et
présence en partie envoyés au service de Lithavo) et le statut Discord. Le choix est appliqué au premier démarrage et
reste modifiable dans les Paramètres (`src-tauri/windows/hooks.nsh`, `settings::apply_installer_choice`). La liste
d'amis est désactivée tant que l'utilisateur ne l'active pas.

Lithavo contacts the services needed for what the user does (Mojang and Microsoft, Modrinth, CurseForge) and, for its
optional online features (badge and outfit visible between players, friends, instance codes, partners), the Lithavo
service. Everything is described in the privacy policy: <https://lithavomc.fr/en/confidentialite>.

During installation, before the launcher first starts, a "Privacy" page sums up what is sent, links to the policy and
offers to turn off the two features that are on by default: the Lithavo badge (name, outfit and in-game presence sent to
the Lithavo service) and the Discord status. The choice is applied on first start and can be changed in Settings. The
friends list stays off until the user turns it on.
