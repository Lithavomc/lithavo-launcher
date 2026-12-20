# Code signing policy / Politique de signature du code

> État : **demande en préparation**. Les installateurs de Lithavo ne sont pas encore signés. Cette page sera complétée
> quand SignPath Foundation aura accepté le projet.
>
> Status: **application in preparation**. Lithavo installers are not signed yet. This page will be completed once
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

Lithavo contacts the services needed for what the user does (Mojang and Microsoft, Modrinth, CurseForge) and, for its
optional online features (badge and outfit visible between players, friends, instance codes, partners), the Lithavo
service. Everything is described in the privacy policy: <https://lithavomc.fr/en/confidentialite>.
